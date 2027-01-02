# -*- coding: utf-8 -*-
"""CLI 命令后处理层：附加参数解析、预览/内存/兼容引擎参数注入、命令显示格式化。

编译器（compile_*_plan）共用的 cmd 组装层。TaskManager 日志经 set_task_bridge 注入，
本模块不反向依赖 app。"""
from __future__ import annotations

import re
import shlex
from pathlib import Path
from typing import Any

from jeekvision.core.config import path_has_unsafe_chars
from jeekvision.core.engine import engine_supports
from jeekvision.core.modelscan import _taeh3_preview_installed, abs_model_path
from jeekvision.core.state import CACHE_DIR, OUTPUT_DIR
from jeekvision.core.upspec import resolve_chain_upscaler_spec
from jeekvision.core.vram import (
    cmd_decoded_frames_gib,
    protective_ram_budget_flag,
    tela_host_reserve_gib,
)


# ---------------------------------------------------------------------------
# 生成期日志桥：app 组装时把 TaskManager 实例挂进来；core 层不反向 import app。
# ---------------------------------------------------------------------------
_TASKS_BRIDGE: Any = None


def set_task_bridge(tasks: Any) -> None:
    """由 app.py 在创建 TASKS 后调用，注入 TaskManager 实例（duck-type）。"""
    global _TASKS_BRIDGE
    _TASKS_BRIDGE = tasks


def _task_log(msg: str) -> None:
    log = getattr(_TASKS_BRIDGE, "log", None)
    if log is not None:
        try:
            log(msg)
        except Exception:
            pass


def parse_extra_cli_args(raw: str) -> list[str]:
    if not raw or not raw.strip():
        return []
    try:
        tokens = shlex.split(raw.strip(), posix=False)
    except Exception:
        tokens = raw.strip().split()
    out: list[str] = []
    for tok in tokens:
        if len(tok) >= 2 and ((tok[0] == '"' and tok[-1] == '"') or (tok[0] == "'" and tok[-1] == "'")):
            out.append(tok[1:-1])
        else:
            out.append(tok)
    return out


def append_preview_flag(cmd: list[str], req: Any, cfg: dict[str, Any] | None = None) -> list[str]:
    """注入 --preview 模式（三选一），兼容旧请求只有 preview_enabled 的情况。

    linear = 经典色块预览（0.5.20 老逻辑、零额外下载、最稳）；
    neural = TAEH3 神经预览（0.5.22 新增，需引擎支持且本机已装 9.9MB 解码器）；
    off = 关闭。引擎不支持或缺解码器时降级为 linear，避免下发后引擎联网下载失败报错。
    """
    if "--preview" in cmd:
        return cmd
    mode = str(getattr(req, "preview_mode", "") or "").strip().lower()
    if mode not in ("linear", "neural", "off"):
        # 旧请求体：只有 preview_enabled 布尔值。缺省按线性预览。
        mode = "linear" if bool(getattr(req, "preview_enabled", True)) else "off"
    supports = engine_supports("preview_neural")

    # 0.5.26：--preview <mode>[:fps=<N>] 控制预览解码频率，降低开销。
    # 仅当引擎支持且值合法（1..24）时追加，老引擎/缺省值不下发。
    # 0.6.3 实测：linear 预览不接受 :fps 后缀（报 ":fps is not valid with preview=linear"），
    # fps 限频只随神经预览（vae）下发。
    fps_suffix = ""
    try:
        _fps = int(getattr(req, "preview_fps", 0) or 0)
    except (TypeError, ValueError):
        _fps = 0
    if 1 <= _fps <= 24 and mode == "neural" and engine_supports("preview_fps"):
        fps_suffix = f":fps={_fps}"

    if mode == "off":
        cmd += ["--preview", "off"]
    elif mode == "neural" and supports:
        if _taeh3_preview_installed(cfg):
            cmd += ["--preview", "vae" + fps_suffix]
        else:
            # 缺解码器时引擎会尝试联网下载，国内网络易失败并刷报错；提前降级。
            _task_log("神经预览解码器未安装，已自动降级为线性预览。请在模型管理下载 TAEH3 神经预览解码器。")
            cmd += ["--preview", "linear"]
    else:
        cmd += ["--preview", ("linear" if supports else "on")]
    return cmd


def with_ram_budget(cmd: list[str], flag: str) -> list[str]:
    """Returns a copy of cmd with `--ram-budget <flag>` injected before --prompt / -o."""
    out = list(cmd)
    for i, tok in enumerate(out):
        if tok == "--ram-budget" and i + 1 < len(out):
            out[i + 1] = flag
            return out
    ins = len(out)
    for i, tok in enumerate(out):
        if tok in ("--prompt", "-o"):
            ins = i
            break
    out[ins:ins] = ["--ram-budget", flag]
    return out


def host_ram_headroom_failed() -> bool:
    """True when tela 0.5.26 aborted on the decoded-frames host RAM precheck."""
    # 日志历史经桥接读取（deque 不支持切片，先转 list 再取尾部窗口）；未注入桥接时视为无失败记录。
    _history = getattr(_TASKS_BRIDGE, "history", None)
    if _history is None:
        return False
    for line in reversed(list(_history)[-40:]):
        if "decoded video frames" in line and "headroom" in line:
            return True
    return False


def append_compat_engine_flags(
    cmd: list[str],
    req: Any,
    *,
    audio_arg: str = "",
    with_audio_slice: bool = False,
    cfg: dict[str, Any] | None = None,
    doc: dict[str, Any] | None = None,
    conflicts: list[dict[str, Any]] | None = None,
    segmented: bool = False,
) -> list[str]:
    """注入 0.5.19 新增引擎参数：swiglu-quant / preview-scale / ram-budget /
    spill-dir / plato-key / upscaler / 音频片段锁。

    每个参数都先过引擎能力探测（engine_supports），老引擎不会收到不认识的参数；
    探测不可用时按静态表（与 BEST_TELA_VERSION 对齐）注入。字段缺失一律跳过，
    保证旧请求体 / 单元测试 mock 不受影响。
    """
    # SwiGLU 量化开关：auto 不注入（跟随引擎默认），on/off 显式下发。
    sq = str(getattr(req, "swiglu_quant", "on") or "on").strip().lower()
    if sq in ("on", "off") and engine_supports("swiglu_quant"):
        cmd += ["--swiglu-quant", sq]

    # 预览缩放：默认 1.0 不注入；0.5..4 之间才生效。
    try:
        ps = float(getattr(req, "preview_scale", 1.0) or 1.0)
    except (TypeError, ValueError):
        ps = 1.0
    if 0.5 <= ps <= 4.0 and abs(ps - 1.0) > 1e-6 and engine_supports("preview_scale"):
        cmd += ["--preview-scale", f"{ps:g}"]

    # 主机内存预算 / spill 目录：仅用户显式指定数值时注入 --ram-budget。
    # 不设置 / auto 一律不注入：引擎按真实物理内存判定 host_pinned/host_pageable/disk，
    # 人为压低上限会截断可用内存并推高换页，实测同参数任务慢约 42%。
    rb = str(getattr(req, "ram_budget", "") or "").strip().lower()
    if not rb and cfg:
        # 全局设置里的「内存预算设置」：自定义档才注入数值；自动/不设置保持不注入。
        _rbm = str(cfg.get("ram_budget_mode") or "off").strip().lower()
        if _rbm == "custom":
            try:
                _rgb = max(4.0, round(float(cfg.get("ram_budget_custom_gb") or 0.0), 1))
            except (TypeError, ValueError):
                _rgb = 0.0
            if _rgb >= 4.0:
                rb = f"{_rgb:g}gb"
        elif _rbm == "auto":
            rb = "auto"
    if rb and rb != "auto" and engine_supports("ram_budget") and re.fullmatch(r"\d+(?:\.\d+)?(gb|mb)", rb):
        cmd += ["--ram-budget", rb]
        _task_log(f"🧠 已按手动设置限定主机内存预算 {rb}（低于物理内存会截断可用内存，可能变慢）。")
    elif (not rb or rb == "auto") and engine_supports("ram_budget"):
        # 0.5.26 解码前硬预检 decoded video frames 的 host RAM headroom：
        # 平时不设预算（最快），仅当启动可用内存已逼近引擎预留 + 解码缓冲时自动降预留兜底。
        _doc = doc or {}
        _total = float(_doc.get("ram_total_gb") or 0.0)
        _avail = float(_doc.get("ram_avail_gb") or 0.0)
        if _total > 0 and _avail > 0:
            _need = cmd_decoded_frames_gib(cmd)
            _reserve = tela_host_reserve_gib(_total)
            if _avail - _reserve < _need + 0.8:
                _flag = protective_ram_budget_flag(_total)
                if _flag:
                    ins = len(cmd)
                    for i, tok in enumerate(cmd):
                        if tok in ("--prompt", "-o"):
                            ins = i
                            break
                    cmd[ins:ins] = ["--ram-budget", _flag]
                    _task_log(
                        f"🧠 内存保护：启动可用 {_avail:.1f}GiB 偏低（引擎预留 {_reserve:.2f}GiB + 解码需 {_need:.2f}GiB），"
                        f"自动注入 --ram-budget {_flag} 降低预留，避免解码阶段被预检中断。"
                    )
    # spill 目录取全局配置优先（设置面板持久化），payload 值仅作旧请求兜底。
    spill = str((cfg or {}).get("spill_dir", "") or "").strip()
    if not spill:
        spill = str(getattr(req, "spill_dir", "") or "").strip()
    if spill and not path_has_unsafe_chars(spill) and engine_supports("spill_dir"):
        cmd += ["--spill-dir", spill]

    # Plato Keys 校准模型：auto 时从所有模型目录的 plato_keys/ 自动挑一个可用校准模型；
    # 指定文件名/绝对路径时按所有模型目录解析，存在才注入。
    pk = str(getattr(req, "plato_key", "") or "").strip()
    if pk.lower() == "auto":
        pk = ""
        # Plato Key 的 source hidden dim 与文本编码器绑定：2B 校准文件 (2048)
        # 注入 32B 编码器 (5120) 会直接报 "PlatoKey source hidden dim 2048 != encoder hidden dim 5120"。
        # 仅当本次选用小型文本编码器（2B/4B）时才自动匹配，32B 一律不注入。
        te_auto = str(getattr(req, "text_encoder", "") or "").strip().lower()
        if re.search(r"(?<![0-9])(?:2b|4b)(?![0-9])", te_auto):
            for raw in ((cfg or {}).get("model_dirs") or [(cfg or {}).get("models_dir", "")]):
                d = Path(str(raw or "").strip().strip('"')) / "plato_keys"
                if not d.is_dir():
                    continue
                found = sorted(p for p in d.glob("*.safetensors") if p.is_file() and p.stat().st_size > 1024)
                if found:
                    pk = str(found[0])
                    break
    if pk and cfg and not Path(pk).is_file():
        pk = abs_model_path(pk, cfg, "plato_keys")
    if pk and Path(pk).is_file() and engine_supports("plato_key"):
        cmd += ["--plato-key", pk]

    # 链式放大：别名解析为已安装模型；缺模型时 helper 记 hard error 并返回空串，不注入。
    up = str(getattr(req, "upscaler", "") or "").strip()
    ui = str(getattr(req, "upscaler_input", "") or "").strip()
    if up and up.lower() != "off" and engine_supports("upscaler"):
        resolved = resolve_chain_upscaler_spec(up, cfg, doc, conflicts)
        if resolved:
            if ui and Path(ui).is_file():
                cmd += ["-i", ui]
            cmd += ["--upscaler", resolved]

    # 音频片段锁：tela 语法是 --audio <path>:<start>-<end>，需改写 cmd 中已有的
    # --audio 值；forced/generate/none 是关键字，不能带片段。老引擎不注入。
    if with_audio_slice and engine_supports("audio_slice"):
        sl = str(getattr(req, "audio_slice", "") or "").strip()
        if re.fullmatch(r"\d+(?:\.\d+)?-\d+(?:\.\d+)?", sl):
            for i in range(len(cmd) - 1):
                if cmd[i] == "--audio" and Path(cmd[i + 1]).is_file():
                    cmd[i + 1] = f"{cmd[i + 1]}:{sl}"
                    break

    # ===== tela 0.5.20 新增能力 =====
    # Spark 注意力重分块复用：显式 on/off 才注入，auto 跟随引擎默认。
    srr = str(getattr(req, "spark_reblock_reuse", "auto") or "auto").strip().lower()
    if srr in ("on", "off") and engine_supports("spark_reblock_reuse"):
        cmd += ["--spark-reblock-reuse", srr]

    # Steering vectors（dial）：training-free 引导向量，可重复，需模型 supports_dials。
    # 值为 none/空 不注入；文件不存在时用裸名（引擎在 dials/ 与 loras/dials/ 搜索）。
    dials = getattr(req, "dials", None)
    if dials and engine_supports("dial"):
        for d in dials[:4] if isinstance(dials, list) else []:
            if not isinstance(d, dict):
                continue
            nm = str(d.get("name", "") or "").strip()
            if not nm or nm.lower() in ("none", "off"):
                continue
            # Dial 向量可能放在任意附加目录；裸名先解析成绝对路径，找不到则保留裸名。
            nm = abs_model_path(nm, cfg or {}, "dials", "loras")
            st = d.get("strength", None)
            hold = bool(d.get("hold", False))
            spec = nm
            if st is not None:
                try:
                    spec += f":{float(st):.2f}"
                except (TypeError, ValueError):
                    pass
                if hold:
                    spec += ":hold"
            elif hold:
                spec += ":1.00:hold"
            cmd += ["--dial", spec]

    # ControlNet（0.5.20）：需 --control 引导媒体；引擎对 canvas/mask/facefix/窗口等
    # 组合会 upfront 拒绝，这里按已知不兼容项记 conflict 并跳过，避免下发必失败的命令。
    cn = str(getattr(req, "controlnet", "") or "").strip()
    ctrl = str(getattr(req, "control_image", "") or "").strip()
    if cn and cn.lower() not in ("off", "none") and engine_supports("controlnet"):
        blocker = None
        if not ctrl or not Path(ctrl).is_file():
            blocker = "ControlNet 需要有效的 --control 引导图/视频（深度、姿态或 Canny）。"
        elif str(getattr(req, "canvas", "") or "").strip():
            blocker = "ControlNet 不支持与画布/局部重绘（--canvas）同时使用。"
        elif str(getattr(req, "mask", "") or "").strip():
            blocker = "ControlNet 不支持与遮罩（--mask）同时使用。"
        elif bool(getattr(req, "facefix", False)):
            blocker = "ControlNet 不支持 facefix。"
        if blocker:
            if conflicts is not None:
                conflicts.append({"field": "controlnet", "severity": "error", "hard": True, "message": blocker})
        else:
            # ControlNet 模型可能在任意附加目录；裸名先解析绝对路径，找不到则保留裸名。
            cn_path = abs_model_path(cn, cfg or {}, "model_patches", "diffusion_models", "controlnet", "vae")
            spec = cn_path
            try:
                cst = float(getattr(req, "controlnet_strength", 1.0) or 1.0)
                spec += f":{cst:.2f}"
                cstart = getattr(req, "controlnet_start", None)
                cend = getattr(req, "controlnet_end", None)
                if cstart is not None or cend is not None:
                    spec += f":{float(cstart or 0.0):.2f}:{float(cend if cend is not None else 1.0):.2f}"
            except (TypeError, ValueError):
                pass
            cmd += ["--controlnet", spec, "--control", ctrl]

    # ===== tela 0.5.21/0.5.22 新增能力 =====
    # 全部遵循「字段存在且合法 + 引擎能力探测通过」才注入，旧请求体/老引擎零影响。
    # guidance：可组合引导（linear/zero-star/apg/tcfg/norm=...）。
    guidance = str(getattr(req, "guidance", "") or "").strip()
    if guidance and guidance.lower() != "off" and engine_supports("guidance"):
        cmd += ["--guidance", guidance]
    # slg：skip-layer guidance（blocks[:scale=...][:range=...][:rescale=...]）。
    slg = str(getattr(req, "slg", "") or "").strip()
    if slg and slg.lower() != "off" and engine_supports("slg"):
        cmd += ["--slg", slg]
    # refiner residency：显存紧张时把文本 refiner 放主机内存（约 1.5GiB RAM）。
    rr = str(getattr(req, "refiner_residency", "") or "").strip().lower()
    if rr in ("auto", "host") and engine_supports("refiner_residency"):
        cmd += ["--refiner-residency", rr]
    # metadata：输出元数据嵌入方式。
    md = str(getattr(req, "metadata", "") or "").strip().lower()
    if md in ("embed", "sidecar", "none") and engine_supports("metadata"):
        cmd += ["--metadata", md]
    # offline：禁止引擎联网下载模型 URL。
    if bool(getattr(req, "offline", False)) and engine_supports("offline"):
        cmd += ["--offline"]

    # ===== tela 0.5.24 新增能力 =====
    # video-codec / video-preset：NVENC 硬件编码走 --video-codec h264_nvenc。
    # 20 系 sm75 老 fork 无此 flag，engine_supports("video_codec") 为 False 时自动跳过。
    # auto 表示跟随引擎默认（0.5.24 默认 libx264），不显式下发。
    vc = str(getattr(req, "video_codec", "auto") or "auto").strip().lower()
    if vc in ("libx264", "h264_nvenc") and engine_supports("video_codec"):
        cmd += ["--video-codec", vc]
        vp = str(getattr(req, "video_preset", "") or "").strip()
        if vp and re.fullmatch(r"[a-z0-9_-]{1,24}", vp):
            cmd += ["--video-preset", vp]

    # spectral：独占提速（off/on/speed）。与 window 分段/guidance/slg/controlnet/canvas/mask/
    # extend/dub/facefix/keyframe-until/denoise<1 互斥。这里做后端兜底自检：命中的互斥项记
    # error conflict 并跳过注入，避免下发引擎必然拒绝的命令；前端另有同样的橙色高亮提示。
    sp = str(getattr(req, "spectral", "off") or "off").strip().lower()
    if sp in ("on", "speed") and engine_supports("spectral"):
        blockers: list[str] = []
        if str(getattr(req, "window_mode", "auto") or "auto") != "off" and int(getattr(req, "window_frames", 0) or 0) > 0 and getattr(req, "window_frames", 0) != 141:
            blockers.append("长视频分段（window）")
        if str(getattr(req, "guidance", "") or "").strip().lower() not in ("", "off"):
            blockers.append("可组合引导 guidance")
        if str(getattr(req, "slg", "") or "").strip().lower() not in ("", "off"):
            blockers.append("跳层引导 slg")
        if str(getattr(req, "controlnet", "") or "").strip().lower() not in ("", "off", "none"):
            blockers.append("ControlNet")
        if str(getattr(req, "canvas", "") or "").strip() or str(getattr(req, "mask", "") or "").strip():
            blockers.append("画布/遮罩重绘")
        if str(getattr(req, "extend", "") or "").strip():
            blockers.append("视频续写 extend")
        if str(getattr(req, "dub", "") or "").strip():
            blockers.append("视频配音 dub")
        if bool(getattr(req, "facefix", False)):
            blockers.append("面部修复 facefix")
        if blockers:
            if conflicts is not None:
                conflicts.append({
                    "field": "spectral", "severity": "error", "hard": True,
                    "message": f"Spectral 提速与以下能力互斥：{'、'.join(blockers)}。请关闭后再开启 Spectral，或改用 TeaCache/liteca 提速。",
                })
        else:
            spec = sp
            d = getattr(req, "spectral_delta", None)
            ms = getattr(req, "spectral_min_scale", None)
            if d is not None and 0 < float(d) <= 1 and ms is not None and 0 < float(ms) <= 1:
                spec = f"{sp}:{float(d):g}:{float(ms):g}"
            elif d is not None and 0 < float(d) <= 1:
                spec = f"{sp}:{float(d):g}"
            cmd += ["--spectral", spec]

    # ===== tela 0.6.0 新增参数 =====
    # 1) --extend 续写锚点：<path>[:<frames>][:at=<idx>][:head|:tail][:no-audio][:soft]
    #    路径可为已有视频，或 tela 无损潜变量 .safetensors（跳过 VAE 编码，无损接续）。
    #    前向续写(before)=取素材开头 N 帧冻结到新视频结尾(:at=-N:head)；
    #    后向续写(after)=取素材结尾 N 帧冻结到新视频开头(:at=0:tail)。
    ex_raw = str(getattr(req, "extend", "") or "").strip().strip('"')
    if ex_raw and ex_raw.lower() not in ("off", "none") and engine_supports("extend"):
        ex_path = Path(ex_raw)
        if not ex_path.is_absolute():
            cand = (OUTPUT_DIR / ex_raw).resolve()
            if cand.is_file():
                ex_path = cand
        ex_ok = ex_path.is_file() and ex_path.suffix.lower() in (".mp4", ".mov", ".mkv", ".webm", ".gif", ".webp", ".safetensors")
        if not ex_ok:
            if conflicts is not None:
                conflicts.append({
                    "id": "extend_file_missing", "field": "extend", "severity": "error", "hard": True,
                    "message": "续写锚点文件不存在或格式不支持（请选择已有视频文件或 .safetensors 潜变量文件）。",
                })
        else:
            ex_spec = str(ex_path).replace("\\", "/")
            try:
                ex_frames = max(0, int(getattr(req, "extend_frames", 0) or 0))
            except (TypeError, ValueError):
                ex_frames = 0
            direction = str(getattr(req, "extend_direction", "after") or "after").strip().lower()
            if direction not in ("before", "after"):
                direction = "after"
            ex_at_raw = getattr(req, "extend_at", None)
            try:
                ex_at = int(ex_at_raw) if ex_at_raw is not None else -1
            except (TypeError, ValueError):
                ex_at = -1
            ex_dir = str(getattr(req, "extend_dir", "") or "").strip().lower()
            if ex_dir not in ("head", "tail"):
                ex_dir = ""
            # 新 UI 只给方向和帧数；显式 at/dir 留给 API 直调兼容，避免前端写死引擎参数。
            if ex_dir == "" and ex_at == -1:
                if direction == "before":
                    ex_dir, ex_at = "head", (-ex_frames if ex_frames > 0 else -39)
                else:
                    ex_dir, ex_at = "tail", 0
            if ex_frames > 0:
                ex_spec += f":{ex_frames}"
            if ex_at != -1:
                ex_spec += f":at={ex_at}"
            # :head/:tail 属于 --extend 同一套语法，按 extend 能力放行（sm75/探测兜底时
            # extend_latent 可能为 False，若按它门禁会让方向与帧数下拉静默失效）。
            if ex_dir in ("head", "tail") and engine_supports("extend"):
                ex_spec += f":{ex_dir}"
            # 音画对齐：引擎要求续写音画锁在 39+51k 帧长、起点被 51 整除；不满足时自动补
            # :no-audio 做纯画面过渡，避免 22 帧等档位与 --audio forced 撞车。
            total_frames = 0
            for i, tok in enumerate(cmd):
                if tok == "--frames" and i + 1 < len(cmd):
                    try:
                        total_frames = int(cmd[i + 1])
                    except (TypeError, ValueError):
                        total_frames = 0
                    break
            start = ex_at if ex_at >= 0 else (total_frames + ex_at)
            av_ok = (ex_frames > 0 and total_frames > 0 and start >= 0
                     and start + ex_frames <= total_frames
                     and (ex_frames - 39) % 51 == 0 and start % 51 == 0)
            if bool(getattr(req, "extend_no_audio", False)) or (ex_frames > 0 and not av_ok):
                ex_spec += ":no-audio"
            if bool(getattr(req, "extend_soft", False)) and engine_supports("extend_latent") and not segmented:
                ex_spec += ":soft"
            cmd += ["--extend", ex_spec]

    # 2) --prefix-noise-aug <0..0.5>：冻结前缀（extend / window-blend pin|warmup）加噪增强。
    #    与 dub / canvas / mask / facefix 互斥（引擎直接拒绝）。
    pna = getattr(req, "prefix_noise_aug", None)
    if pna is not None and engine_supports("prefix_noise_aug"):
        try:
            pna_f = float(pna)
        except (TypeError, ValueError):
            pna_f = 0.0
        if 0 < pna_f <= 0.5:
            pna_block = []
            if str(getattr(req, "dub", "") or "").strip():
                pna_block.append("配音 dub")
            if str(getattr(req, "canvas", "") or "").strip() or str(getattr(req, "mask", "") or "").strip():
                pna_block.append("画布/遮罩")
            if bool(getattr(req, "facefix", False)):
                pna_block.append("facefix")
            if pna_block:
                if conflicts is not None:
                    conflicts.append({
                        "id": "prefix_noise_aug_mutex", "field": "prefix_noise_aug", "severity": "error", "hard": True,
                        "message": f"冻结前缀加噪增强与以下能力互斥：{'、'.join(pna_block)}。",
                    })
            else:
                cmd += ["--prefix-noise-aug", f"{pna_f:g}"]

    # 3) --gpu-limit <10..100[%]|off|auto>：显存占用量百分比上限（不是 --vram-budget 的 GB 预算）。
    gl = str(getattr(req, "gpu_limit", "") or "").strip().lower()
    if gl and engine_supports("gpu_limit"):
        gl_ok = gl in ("off", "auto") or bool(re.fullmatch(r"\d{1,3}%?", gl) and 10 <= int(gl.rstrip("%")) <= 100)
        if gl_ok:
            cmd += ["--gpu-limit", gl]
        elif conflicts is not None:
            conflicts.append({
                "id": "gpu_limit_invalid", "field": "gpu_limit", "severity": "warn", "hard": False,
                "message": "显存占用量上限格式无效（应为 10–100 的百分比、off 或 auto），已忽略该项。",
            })

    # 4) --qkv-chunk auto|off|N：覆盖默认的 auto 分块策略。
    qc = str(getattr(req, "qkv_chunk", "") or "").strip().lower()
    if qc and engine_supports("qkv_chunk") and re.fullmatch(r"auto|off|\d{1,3}", qc):
        if "--qkv-chunk" in cmd:
            qi = cmd.index("--qkv-chunk")
            if qi + 1 < len(cmd):
                cmd[qi + 1] = qc
            else:
                cmd.append(qc)
        else:
            cmd += ["--qkv-chunk", qc]

    # 5) --preload-codecs on|off：把文本编码器/VAE 预载常驻 host RAM（内存不足时引擎自动降级）。
    plc = str(getattr(req, "preload_codecs", "") or "").strip().lower()
    if plc in ("on", "off") and engine_supports("preload_codecs"):
        cmd += ["--preload-codecs", plc]

    # 6) --strict-fastpath on|off：快路径静默回退时直接报错退出（调试/性能审计用）。
    sfp = str(getattr(req, "strict_fastpath", "") or "").strip().lower()
    if sfp in ("on", "off") and engine_supports("strict_fastpath"):
        cmd += ["--strict-fastpath", sfp]

    # 7) --save-request <path.safetensors>：导出可复现请求文件；相对路径落到 cache/requests/。
    srq = str(getattr(req, "save_request", "") or "").strip().strip('"')
    if srq and engine_supports("save_request") and not path_has_unsafe_chars(srq):
        sp = Path(srq)
        if not sp.is_absolute():
            sp = CACHE_DIR / "requests" / sp.name
        if sp.suffix.lower() != ".safetensors":
            sp = sp.with_suffix(".safetensors")
        cmd += ["--save-request", str(sp)]
    return cmd


def _format_cmd_display(cmd: list[str]) -> str:
    return " ".join(f'"{c}"' if (" " in c and not c.startswith('"')) else c for c in cmd)
