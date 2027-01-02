# -*- coding: utf-8 -*-
"""超分 spec 解析：链式放大别名、latent 两段放大 spec 与 cmd 落地、独立超分 spec 构建。

编译器（compile_*_plan / compile_upscale_plan）共用的放大参数解析层。"""
from __future__ import annotations

import math
import re
from pathlib import Path
from typing import Any

from jeekvision.core.conflicts import _add_conflict, _add_upscale_conflict
from jeekvision.core.engine import engine_supports
from jeekvision.core.modelscan import _scan_all_model_dirs, abs_model_path
from jeekvision.core.windows import _latent_lift_size
from jeekvision.model_registry import MODEL_CATALOG


def resolve_chain_upscaler_spec(
    raw: str,
    cfg: dict[str, Any] | None,
    doc: dict[str, Any] | None,
    conflicts: list[dict[str, Any]] | None,
) -> str:
    """链式放大别名解析：把 RelayVSR / SeedVR2-3B / SeedVR2-7B 等别名换成已安装模型路径。
    缺模型时记 hard error 并返回空串（不注入 --upscaler，避免引擎显式路径 not found）。
    真实文件路径/未知 name 原样透传，交给引擎判断。"""
    text = str(raw or "").strip()
    if not text or text.lower() in ("off", "none"):
        return ""
    # 旧调用（preview/mock 不传 cfg/doc）无模型目录上下文：原样透传，保持兼容。
    if cfg is None or doc is None:
        return text
    base = text.split(":", 1)[0].strip()
    low = base.lower()
    is_relay = low in ("relayvsr", "relayvsr-x2") or "relayvsr" in low
    is_seed = low in ("seedvr2", "seedvr2-3b", "seedvr2_3b", "seedvr2-7b", "seedvr2_7b", "seedvr2-7b-sharp")
    if Path(base).is_file() or (not is_relay and not is_seed):
        return text
    models_dir = str((cfg or {}).get("models_dir", "") or "")
    scan = _scan_all_model_dirs(models_dir, gpu_cc=int((doc or {}).get("gpu_cc") or 0))
    ups = scan.get("available_upscalers") or []
    # x4 别名（tela 0.5.20）：relayvsr-x4 / relayvsr:x4 / -x4 都要匹配 ×4 底座。
    relay_x4 = is_relay and ("x4" in low or "4x" in low)
    want_var = "7b" if "7b" in low else ("3b" if "3b" in low else "")
    matched: dict[str, Any] | None = None
    for u in ups:
        ufam = str(u.get("family") or "").lower()
        uvar = str(u.get("variant") or "").lower()
        if is_relay and ufam == "relayvsr":
            if relay_x4 and uvar != "x4":
                continue
            if not relay_x4 and uvar == "x4":
                continue
            matched = u
            break
        if is_seed and ufam == "seedvr2" and (not want_var or uvar == want_var):
            matched = u
            break
    fam_label = ("RelayVSR ×4" if relay_x4 else "RelayVSR ×2") if is_relay else (
        "SeedVR2 7B" if want_var == "7b" else ("SeedVR2 3B" if want_var == "3b" else "SeedVR2")
    )
    if not matched:
        if conflicts is not None:
            _add_upscale_conflict(
                conflicts, "upscaler_ckpt_missing", "error",
                f"链式放大已启用，但本地未安装 {fam_label} 放大模型。请到「模型管理 → 高清超分」下载，或将「链式放大」设为「不使用」。",
                hard=True,
            )
        return ""
    resolved = str(matched.get("abs_path") or matched.get("filename") or base).replace("\\", "/")
    return resolved + text[len(base):]


# ===== 0.5.24 Latent 两段放大（SelfLift 二采 / TaoMate latent 精修）=====
# 官方 docs/cli.md 10e：这是生成时 two-stage，不是末端像素超分。
#   split : --size <一采WxH> --latent-upscaler <model>:<S1>+<S2>:size=<二采WxH>
#           要求 --steps = S1+S2，且与 --window-frames>0 / denoise<1 / dwd / remake / audio 区间互斥。
#   refine: --latent-upscaler <taomate>:denoise=<d>:steps=<1|2>（TaoMate RefVSR，配合 --canvas）
#   upscale: --latent-upscaler <model>:x<scale>（单次 latent 抬升，可走 window）
_LATENT_UPSCALER_DEFAULT = {
    "split": "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
    "refine": "upsampler.safetensors",
    "upscale": "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
}
# 自动模式下按此顺序探测本机已安装文件（兼容官方 _conv_v1 名与 ComfyUI 社区不带 _conv_v1 的命名）。
_LATENT_UPSCALER_AUTO_CANDIDATES = {
    "split": [
        "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
        "minimax_h3_latent_upscaler_3d_bf16.safetensors",
        "minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors",
        "minimax_h3_latent_upscaler_3d_fp16.safetensors",
        "minimax_h3_latent_upscaler_3d_fp16_V2.safetensors",
        "h3_upscaler_sharpness_2000steps_v0.1_fp32.safetensors",
        "minimax_h3_latent_upscaler_2d_conv_v1_bf16.safetensors",
        "minimax_h3_latent_upscaler_2d_bf16.safetensors",
    ],
    "upscale": [
        "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
        "minimax_h3_latent_upscaler_3d_bf16.safetensors",
        "minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors",
        "minimax_h3_latent_upscaler_3d_fp16.safetensors",
        "minimax_h3_latent_upscaler_3d_fp16_V2.safetensors",
        "h3_upscaler_sharpness_2000steps_v0.1_fp32.safetensors",
    ],
    "refine": ["upsampler.safetensors", "taomate_refvsr_upsampler.safetensors"],
}


def resolve_latent_upscale_spec(req: Any, cfg: dict[str, Any], doc: dict[str, Any], conflicts: list[dict[str, Any]], *, canvas_size: str = "") -> tuple[str, str]:
    """返回 (latent_upscaler spec, 二采最终尺寸 WxH)。

    画布尺寸即一采（--size 不再改写）；二采尺寸优先用前端三联动算好的 latent_lift_size，
    否则由画布×倍数自动算（32 对齐）。只做解析与冲突自检，不改 cmd。
    """
    mode = str(getattr(req, "latent_mode", "") or "").strip().lower()
    if mode in ("", "off", "none"):
        return "", ""
    tela_ver = str(doc.get("tela_version") or "")
    if not engine_supports("latent_upscaler"):
        _add_conflict(conflicts, cid="latent_requires_0524", layer="L1", severity="error", hard=True,
                      message=f"Latent 两段放大（--latent-upscaler）需 tela 0.5.24+，当前引擎 {tela_ver or '未知'} 不支持。")
        return "", ""

    raw_model = str(getattr(req, "latent_model", "") or "").strip()
    model = raw_model or _LATENT_UPSCALER_DEFAULT.get(mode, "")
    if not model:
        _add_conflict(conflicts, cid="latent_model_empty", layer="L1", severity="error", hard=True,
                      message="Latent 放大未指定模型，请在模型管理下载 SelfLift / TaoMate 上采样器后重试。")
        return "", ""
    # 自动模式（未手选）：按候选顺序探测本机已安装文件，兼容官方 _conv_v1 与社区不带 _conv_v1 的命名；
    # 全部缺装时保留默认裸名，并记一条硬错误提示去下载（不会白跑一趟生成）。
    mpath = ""
    if not raw_model:
        for cand in _LATENT_UPSCALER_AUTO_CANDIDATES.get(mode, []):
            probed = abs_model_path(cand, cfg, "latent_upscale_models", "diffusion_models", "upscale_models")
            if str(probed) != cand and Path(probed).is_file():
                mpath = probed
                model = cand
                break
        if not mpath:
            _add_conflict(conflicts, cid="latent_model_missing", layer="L1", severity="error", hard=True,
                          message=f"本机未检测到 Latent 上采样器模型（已查找 latent_upscale_models/ 下 SelfLift / TaoMate 各命名）。请到「模型管理 → Latent 放大（二采）」下载后重试，或在参数里手选已装模型。")
    else:
        # 手选模式：先解析路径；解析不到（仍是裸名且本机无此文件）也记硬错误，避免引擎报找不到模型。
        mpath = abs_model_path(model, cfg, "latent_upscale_models", "diffusion_models", "upscale_models")
        if str(mpath) == model and not Path(model).is_file():
            _add_conflict(conflicts, cid="latent_model_missing", layer="L1", severity="error", hard=True,
                          message=f"所选 Latent 上采样器「{model}」在本机未找到，请到「模型管理 → Latent 放大（二采）」下载后重试。")
    spec_base = str(mpath).replace("\\", "/")

    lift_size = str(getattr(req, "latent_lift_size", "") or "").strip().lower().replace("*", "x")
    try:
        scale = float(getattr(req, "latent_scale", 2.0) or 2.0)
    except (TypeError, ValueError):
        scale = 2.0

    # 画布尺寸即一采；二采尺寸优先前端三联动算好的，否则由画布×倍数自动算（32 对齐）。
    # 手算兜底只保留两位小数以内的倍数语义，避免 1.45×736 之类出现非 32 对齐。
    if not lift_size and canvas_size:
        lift_size = _latent_lift_size(canvas_size, scale)
    if lift_size:
        # 前端三联动已保证 32 对齐；这里再做一次强制对齐兜底（API 直调场景）。
        try:
            _lw, _lh = [int(x) for x in lift_size.split("x")]
            if _lw > 0 and _lh > 0:
                lift_size = f"{max(64, int(math.floor(_lw / 32 + 0.5)) * 32)}x{max(64, int(math.floor(_lh / 32 + 0.5)) * 32)}"
        except (ValueError, TypeError, IndexError):
            pass

    if mode == "split":
        try:
            s1 = max(1, int(getattr(req, "latent_s1", 6) or 6))
            s2 = max(1, int(getattr(req, "latent_s2", 2) or 2))
        except (TypeError, ValueError):
            s1, s2 = 6, 2
        mods = [f"{s1}+{s2}"]
        if lift_size:
            mods.append(f"size={lift_size}")
        elif scale > 1:
            mods.append(f"x{scale:g}")
        sigma = str(getattr(req, "latent_split_sigma", "") or "").strip()
        if sigma:
            mods.append(f"split={sigma}")
        spec = spec_base + "".join(f":{m}" for m in mods)
        return spec, lift_size

    if mode == "refine":
        mods: list[str] = []
        dn = getattr(req, "latent_denoise", None)
        if dn is not None:
            try:
                mods.append(f"denoise={float(dn):g}")
            except (TypeError, ValueError):
                pass
        try:
            st = int(getattr(req, "latent_refine_steps", 2) or 2)
        except (TypeError, ValueError):
            st = 2
        if st in (1, 2) and st != 2:
            mods.append(f"steps={st}")
        if scale > 1 and abs(scale - 2.0) > 1e-6:
            mods.append(f"x{scale:g}")
        elif scale > 1 and not mods:
            mods.append(f"x{scale:g}")
        spec = spec_base + ("".join(f":{m}" for m in mods) if mods else ":x2")
        return spec, ""

    # upscale：单次 latent 抬升（可走 window）
    spec = spec_base + f":x{scale:g}"
    return spec, ""


def apply_video_latent_two_stage(
    cmd: list[str],
    req: Any,
    cfg: dict[str, Any],
    doc: dict[str, Any],
    conflicts: list[dict[str, Any]],
    *,
    target_size: str,
    use_window: bool,
) -> dict[str, Any]:
    """把 latent 两段放大落到视频生成命令：改 --size 为一采、注入 --latent-upscaler、处理互斥。

    返回供 effective 展示的信息（mode/spec/low_size/lift_size/split_steps）。
    """
    info: dict[str, Any] = {"mode": "off", "spec": "", "first_size": target_size, "lift_size": "", "split_steps": ""}
    # 画布尺寸即一采：--size 保持 target_size 不改写；二采尺寸由 resolve 按画布×倍数算好写进 spec。
    spec, lift_size = resolve_latent_upscale_spec(req, cfg, doc, conflicts, canvas_size=target_size)
    if not spec:
        return info
    mode = str(getattr(req, "latent_mode", "") or "").strip().lower()

    # split 模式互斥自检：官方明确 window / denoise<1 / dwd / remake / audio 区间 / stop-resume 不能同用。
    if mode == "split":
        blockers: list[str] = []
        if use_window:
            blockers.append("长视频分段 window")
        try:
            dn = getattr(req, "denoise", None)
            if dn is not None and float(dn) < 1.0:
                blockers.append("重绘去噪 denoise<1")
        except (TypeError, ValueError):
            pass
        if str(getattr(req, "dwd_adapter", "") or "").strip().lower() not in ("", "off", "none", "auto_pih3") or bool(getattr(req, "has_dwd", False)):
            blockers.append("DWD 适配器")
        if str(getattr(req, "remake", "") or "").strip() or bool(getattr(req, "remake_mode", "")):
            blockers.append("Viggle 重绘 remake")
        if re.search(r":\d+(?:\.\d+)?-\d+(?:\.\d+)?$", str(getattr(req, "audio_slice", "") or "").strip()):
            blockers.append("音频片段锁 audio START-END")
        if blockers:
            _add_conflict(conflicts, cid="latent_split_mutex", layer="L1", severity="error", hard=True,
                          message=f"Latent 二采（split）与以下能力互斥：{'、'.join(blockers)}。请关闭后再开启二采，或改用「精修 / 纯放大」模式。")
            return info
        # 官方要求 --steps = S1+S2。若用户填了总步数且不等于 S1+S2，记硬错误避免引擎 phase 报错。
        try:
            s1 = max(1, int(getattr(req, "latent_s1", 6) or 6))
            s2 = max(1, int(getattr(req, "latent_s2", 2) or 2))
        except (TypeError, ValueError):
            s1, s2 = 6, 2
        info["split_steps"] = f"{s1}+{s2}"
        req_steps = int(getattr(req, "steps", 0) or 0)
        if req_steps and req_steps != s1 + s2:
            _add_conflict(conflicts, cid="latent_steps_mismatch", layer="L1", severity="error", hard=True,
                          message=f"Latent 二采要求总步数 = 一采步数 + 二采步数 = {s1}+{s2}={s1+s2}，当前总步数为 {req_steps}。请把采样步数设为 {s1+s2}，或调整 S1/S2。",
                          fix_label=f"设为 {s1+s2} 步", fix_patch={"steps": s1 + s2})
        # 画布 --size 即一采，不再改写；二采尺寸由 resolve(spec) 按画布×倍数算好。
        info["lift_size"] = lift_size
    else:
        # refine/upscale：保持画布 --size，仅追加 latent-upscaler；倍率按画布展示预期二采尺寸。
        if not lift_size:
            try:
                _w, _h = [int(x) for x in target_size.lower().replace("*", "x").split("x")]
                _s = float(getattr(req, "latent_scale", 2.0) or 2.0)
                lift_size = _latent_lift_size(target_size, _s)
            except (ValueError, TypeError, IndexError):
                lift_size = ""
        info["lift_size"] = lift_size

    cmd += ["--latent-upscaler", spec]
    info["mode"] = mode
    info["spec"] = spec
    return info


def build_upscale_spec(
    req: "UpscaleReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    conflicts: list[dict[str, Any]],
) -> tuple[str, str]:
    """Builds a validated `--upscaler <name|path>[:modifiers]` spec and reports the family."""
    raw = (req.upscaler or "off").strip()
    low = raw.lower()
    if not raw or low in ("off", "none"):
        return "", ""
    tela_ver = str(doc.get("tela_version") or "")
    if not engine_supports("upscaler"):
        _add_upscale_conflict(
            conflicts, "upscaler_requires_0519", "error",
            f"内置超分 (--upscaler RelayVSR / SeedVR2) 需 tela 0.5.19+，当前引擎为 {tela_ver or '未知'}，请升级。",
            hard=True,
        )

    # Resolve friendly alias to a concrete file/name from the scanned catalog (if installed).
    models_dir = cfg.get("models_dir", "")
    scan = _scan_all_model_dirs(models_dir, gpu_cc=int(doc.get("gpu_cc") or 0), cfg=cfg)
    ups = scan.get("available_upscalers") or []
    is_relay = low in ("relayvsr", "relayvsr-x2", "relayvsr-x4") or "relayvsr" in low
    # tela 0.5.20：relayvsr-x4 需匹配 ×4 底座（variant=x4），relayvsr/relayvsr-x2 匹配 ×2。
    relay_x4 = is_relay and ("x4" in low or "4x" in low)
    fam = "relayvsr" if is_relay else "seedvr2"
    matched: dict[str, Any] = {}
    if not Path(raw).is_file():
        for u in ups:
            ufam = str(u.get("family") or "").lower()
            uvar = str(u.get("variant") or "").lower()
            fn_low = str(u.get("filename") or "").lower()
            if raw == fn_low or raw == Path(fn_low).name:
                matched = u
                break
            if is_relay and ufam == "relayvsr":
                uv = str(u.get("variant") or "").lower()
                if relay_x4 and uv != "x4":
                    continue
                if not relay_x4 and uv == "x4":
                    continue
                matched = u
                break
            if low in ("seedvr2-3b", "seedvr2_3b") and ufam == "seedvr2" and uvar == "3b":
                matched = u
                break
            if low in ("seedvr2-7b", "seedvr2_7b", "seedvr2-7b-sharp") and ufam == "seedvr2" and uvar == "7b":
                matched = u
                break
        if not matched and low in ("seedvr2", "seedvr2-3b", "seedvr2_7b"):
            for pref in ("3b", "7b"):
                for u in ups:
                    if str(u.get("family") or "").lower() == "seedvr2" and str(u.get("variant") or "").lower() == pref:
                        matched = u
                        break
                if matched:
                    break
        if not matched:
            for u in ups:
                if low != "seedvr2" and low in str(u.get("filename") or "").lower():
                    matched = u
                    break

    has_ckpt = bool(matched) or Path(raw).is_file()
    if engine_supports("upscaler") and not has_ckpt and low in (
        "relayvsr", "relayvsr-x2", "relayvsr-x4", "seedvr2", "seedvr2-3b", "seedvr2-7b"
    ):
        fam_label = ("RelayVSR ×4" if relay_x4 else "RelayVSR ×2") if is_relay else (
            "SeedVR2 7B" if "7b" in low else "SeedVR2 3B"
        )
        _add_upscale_conflict(
            conflicts, "upscaler_ckpt_missing", "error",
            f"未安装 {fam_label} 放大模型，请先在「模型管理」下载后再超分。",
            hard=True,
        )

    if matched:
        base = str(matched.get("abs_path") or abs_model_path(
            str(matched.get("filename") or raw), cfg, "diffusion_models", "upscale_models"
        ) or raw).replace("\\", "/")
    elif Path(raw).is_file():
        base = str(raw).replace("\\", "/")
    else:
        base = low if low in ("relayvsr", "relayvsr-x2", "relayvsr-x4", "seedvr2", "seedvr2-3b", "seedvr2-7b") else raw.replace("\\", "/")

    # tela 0.5.20 官方默认（docs/cli.md 10d + skills/tela/tasks/upscale.md）：
    #   detail=1.0(0..1) / interval=15 / color-fix=lab / batch=0(auto) /
    #   overlap=2 / tile=0(auto) / tile-overlap=64 / noise=1.0 / quant=auto(=INT8-ConvRot)。
    # 旧 UI 用 -1/0/auto 作「交给引擎」哨兵：归位到官方默认，避免注入 detail=-1 等非法值。
    detail = float(req.detail)
    if detail < 0:
        detail = 1.0
    interval = int(req.interval)
    if interval <= 0:
        interval = 15
    noise = float(req.noise)
    if noise < 0:
        noise = 1.0
    overlap = int(req.overlap)
    if overlap <= 0:
        overlap = 2
    tile_ov = int(req.tile_overlap)
    if tile_ov <= 0:
        tile_ov = 64
    color = (req.color_fix or "lab").strip().lower()
    if color == "auto":
        color = "lab"

    # 只注入偏离官方默认的 modifier；detail/interval 仅 RelayVSR 有效，
    # color-fix/batch/overlap/tile/tile-overlap/noise 仅 SeedVR2 有效。
    mods: list[str] = []
    if req.scale and abs(float(req.scale) - 2.0) > 1e-6:
        mods.append(f"x{float(req.scale):g}")
    quant = (req.quant or "auto").strip().lower()
    if quant in ("int8", "bf16"):
        mods.append(f"quant={quant}")
    if fam == "relayvsr":
        if abs(detail - 1.0) > 1e-6:
            mods.append(f"detail={detail:g}")
        if interval != 15:
            mods.append(f"interval={interval}")
    else:
        if color in ("wavelet", "adain", "off"):
            mods.append(f"color-fix={color}")
        if int(req.batch_size) > 0:
            mods.append(f"batch={int(req.batch_size)}")
        if overlap != 2:
            mods.append(f"overlap={overlap}")
        if int(req.tile) > 0:
            mods.append(f"tile={int(req.tile)}")
        if tile_ov != 64:
            mods.append(f"tile-overlap={tile_ov}")
        if abs(noise - 1.0) > 1e-6:
            mods.append(f"noise={noise:g}")
    if int(req.seed) >= 0:
        mods.append(f"seed={int(req.seed)}")

    spec = base + ("".join(f":{m}" for m in mods) if mods else "")
    return spec, fam


def build_latent_upscale_spec(
    req: "UpscaleReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    conflicts: list[dict[str, Any]],
) -> str:
    """0.5.24 latent 二采：构造 --latent-upscaler <name|path>[:x<scale>][:steps=1|2][:split=<sigma>]。

    与像素域 --upscaler 不同，latent 域由 TaoMate-RefVSR 做两段超分（低分辨率打底→高分辨率
    Euler 精修），需 taomate_upsampler + taomate_adapter(rank-128 LoRA) 配套。adapter 若已安装
    会自动以 --lora 注入（官方命令即如此），缺失时给 warning 但允许下发（引擎内嵌检测）。
    """
    raw = (req.latent_upscaler or "").strip()
    low = raw.lower()
    if not raw or low in ("off", "none"):
        return ""
    tela_ver = str(doc.get("tela_version") or "")
    if not engine_supports("latent_upscaler"):
        _add_upscale_conflict(
            conflicts, "latent_upscaler_requires_0524", "error",
            f"Latent 二采（--latent-upscaler TaoMate-RefVSR）需 tela 0.5.24+，当前引擎 {tela_ver or '未知'} 不支持。",
            hard=True,
        )
        return ""

    base = raw
    if low in ("taomate", "taomate-refvsr", "taomate_refvsr", "taomate2k"):
        # 友好别名 → 从 catalog 找 taomate upsampler 的实际路径。
        for item in MODEL_CATALOG:
            if item.get("id") == "taomate_upsampler":
                found = abs_model_path(item["filename"], cfg, "diffusion_models", "upscale_models")
                if found:
                    base = found
                    break
    elif not Path(raw).is_file():
        found = abs_model_path(raw, cfg, "diffusion_models", "upscale_models")
        if found:
            base = found

    mods: list[str] = []
    scale = float(req.scale or 2.0)
    if abs(scale - 2.0) > 1e-6:
        mods.append(f"x{scale:g}")
    steps = int(getattr(req, "latent_steps", 2) or 2)
    if steps in (1, 2) and steps != 2:
        mods.append(f"steps={steps}")
    split = str(getattr(req, "latent_split", "") or "").strip()
    if split:
        mods.append(f"split={split}")
    spec = str(base).replace("\\", "/") + ("".join(f":{m}" for m in mods) if mods else "")
    return spec
