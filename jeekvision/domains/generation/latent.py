# -*- coding: utf-8 -*-
"""Latent 两段生成与解码：latent 命令改写、sidecar 元数据、解码 worker。

由 app.py P2① 迁移落位；只依赖 core 与域内兄弟模块。"""
from __future__ import annotations

import datetime, json, re, time
from jeekvision.core import state
from jeekvision.core.cliflags import _format_cmd_display
from jeekvision.core.engine import engine_supports
from jeekvision.core.gpuenv import _device_cli_flags
from jeekvision.core.modelscan import _resolve_selected_vae
from jeekvision.core.state import OUTPUT_DIR
from jeekvision.core.tasks import TASKS
from jeekvision.domains.generation.workers_upscale import _write_output_meta
from jeekvision.domains.generation.models import LatentDecodeApiReq
from fastapi import HTTPException
from pathlib import Path
from typing import Any


# ===== v0.1.7 B34：分段视频两阶段 latent 兜底（先采样存 latent，再单独解码）=====
# 官方 two-pass latent handoff：
#   阶段1  -o <latent>.safetensors  → 引擎自动 --decode=off，只采样不解码，落盘完整 latent。
#   阶段2  --canvas <latent>.safetensors --denoise 0.35 --sampler euler --steps 4 -o <out>.mp4
# 注意：阶段2 并非纯 VAE 解码——它重新加载模型+文本编码+DiT 4步重绘+VAE 解码，
#      耗时接近重采样一遍。默认已关闭（latent_twopass=off），仅在用户手动开启时启用。
#      价值仅在于阶段1 采样结果先落盘；阶段2 失败时 latent 仍在，可重试不必重跑采样。
LATENT_DIR = OUTPUT_DIR / "videos"  # Latent 与成品视频同目录，清缓存不会误删


def _latent_dir() -> Path:
    LATENT_DIR.mkdir(parents=True, exist_ok=True)
    return LATENT_DIR


def _latent_paths_for(out_path: Path) -> tuple[Path, Path]:
    """返回 (latent.safetensors, sidecar.json)。文件名与成品同名，便于对应。"""
    stem = re.sub(r"[^A-Za-z0-9_-]", "_", out_path.stem) or "latent"
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    base = _latent_dir() / f"{stem}_{ts}"
    return base.with_suffix(".safetensors"), base.with_suffix(".json")


def _cmd_has_flag(cmd: list[str], *names: str) -> bool:
    return any(n in cmd for n in names)


def _cmd_take_value(cmd: list[str], flag: str) -> str:
    """取 --flag 后的值；不存在返回空串。"""
    try:
        i = cmd.index(flag)
        return str(cmd[i + 1]) if i + 1 < len(cmd) else ""
    except (ValueError, IndexError):
        return ""


def _build_latent_pass_cmd(cmd: list[str], latent_path: Path) -> list[str]:
    """阶段1：把 -o 改指向 .safetensors，并显式 --decode off。
    保留 window / prompt / ref / LoRA / 采样参数等全部采样期配置，只改输出与解码开关。
    """
    c = list(cmd)
    # 精确删除 --decode 及其取值，避免误删别处的 on/off 文本（.safetensors 后缀本就自动 off，显式更稳）。
    while "--decode" in c:
        i = c.index("--decode")
        del c[i : i + 2]
    if "-o" in c:
        i = c.index("-o")
        c[i + 1] = str(latent_path)
    else:
        c += ["-o", str(latent_path)]
    c += ["--decode", "off"]
    return c


def _build_decode_pass_cmd(
    cmd: list[str], latent_path: Path, out_path: Path, denoise: float = 0.35
) -> list[str]:
    """阶段2：从 latent 重新解码出片。
    以原命令为底，只保留"解码所需"的骨架：exe/device/checkpoint/quant/LoRA/尺寸/帧数/
    audio/crf/pix-fmt/seed — 去掉 window(用 latent 的几何，无需二次分窗)、
    ref、采样步数/采样器（解码只需少量 refine 步）、预览、以及阶段1 的 decode off。

    v0.1.7 B41 修复：--prompt 必须保留。tela 0.5.26 的 render 子命令即使走
    --canvas <latent> --denoise <d> 也强制要求 --prompt（用法首行即 --prompt <text|@file>），
    缺了会直接报 "--prompt is missing" 退出码 1。保留原提示词既满足校验，
    也使 4 步 Euler 精修与原采样条件一致。
    """
    c = list(cmd)
    # 删除阶段1 专属与采样期参数（解码阶段不需要，留着反而触发 window 采样）。
    drop_flags = {
        "--decode", "--window-frames", "--window-overlap", "--window-rope",
        "--window-blend", "--prefix-noise-aug", "--prompt-neg",
        "--ref", "--refmod", "--pins", "--keyframe-until", "--first-frame",
        "--last-frame", "--shots", "--dwd-adapter", "--latent-upscaler",
        "--upscaler", "--step-cache", "--step-cache-thresh", "--step-cache-alpha",
        "--preview", "--preview-scale", "--stop-after-step", "--stop-preview",
        "--resume-step", "--remake", "--facefix", "--mask", "--diff-diffusion",
        "--controlnet", "--control", "--dub", "--extend", "--spectral",
        "--guidance", "--slg", "--cfg", "--shift", "--knots", "--sampler",
        "--steps", "--save-request", "--request", "--dry-run", "--explain",
        "--denoise", "--spark-reblock-reuse",
        # 注意：--spark / --spark-topk 等画质参数刻意保留，官方 handoff 阶段2 一样带 spark，
        # 去掉会改变画面风格一致性；只删采样编排与 window 相关参数。
    }
    result: list[str] = []
    i = 0
    while i < len(c):
        tok = c[i]
        if tok in drop_flags:
            # 该 flag 是否带值：这里统一吞掉下一个非 flag token（tela 参数均为 --k v 形式）。
            if i + 1 < len(c) and not str(c[i + 1]).startswith("--"):
                i += 2
            else:
                i += 1
            continue
        if tok == "-o":
            if i + 1 < len(c):
                i += 2
            else:
                i += 1
            continue
        result.append(tok)
        i += 1
    # --canvas 指向阶段1 的 latent；denoise 走官方 handoff 的 0.35；euler + 4 步精修。
    result += [
        "--canvas", str(latent_path),
        "--denoise", f"{denoise:.2f}",
        "--sampler", "euler",
        "--steps", "4",
        "--spark-reblock-reuse", "off",   # 官方建议：windowed/少步 refine 时关闭块复用
        "-o", str(out_path),
    ]
    return result


def _ensure_decode_prompt(cmd: list[str], src_cmd: list[str] | None = None) -> list[str]:
    """v0.1.7 B41：补齐解码命令的 --prompt（兼容 B34 旧 sidecar 缺 prompt 的记录）。

    tela 0.5.26 render 即使 --canvas latent 也强制要求 --prompt；
    旧记录 decode_cmd 里没带，优先从 src_cmd 还原原提示词，避免重跑采样。
    """
    if "--prompt" in cmd:
        return cmd
    prompt_val = _cmd_take_value(src_cmd or [], "--prompt")
    if not prompt_val:
        prompt_val = "consistent video continuation"
    return list(cmd) + ["--prompt", prompt_val]


def _write_latent_sidecar(
    sidecar: Path, *, latent_path: Path, out_path: Path, decode_cmd: list[str],
    src_cmd: list[str], meta: dict[str, Any] | None = None, quiet: bool = False,
) -> None:
    """写 .json 侧车：记录重建解码命令所需信息，供「从 Latent 解码」复用。"""
    payload = {
        "version": 1,
        "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "latent": str(latent_path),
        "out": str(out_path),
        "decode_cmd": decode_cmd,
        "src_cmd": src_cmd,
        "meta": meta or {},
    }
    try:
        sidecar.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    except OSError as exc:
        if not quiet:
            TASKS.log(f"[latent] 侧车写入失败（不影响主流程）: {exc}")


def _cleanup_latent_files(latent_path: Path) -> None:
    """解码成功后清理临时 latent 与侧车；解码失败时绝不调用，留作兜底。"""
    for p in (latent_path, latent_path.with_suffix(".json")):
        try:
            if p.is_file():
                p.unlink()
        except OSError:
            pass


def _save_latent_meta(out_path: Path, payload: dict[str, Any]) -> None:
    """成品 .meta.json 里追加 latent 路径，前端可显示"可重新解码"。"""
    try:
        meta_path = out_path.with_suffix(".meta.json")
        data: dict[str, Any] = {}
        if meta_path.is_file():
            try:
                data = json.loads(meta_path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                data = {}
        data.update(payload)
        meta_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    except OSError:
        pass


def _video_latent_opts(cfg: dict[str, Any], eff: dict[str, Any], submode: str) -> dict[str, Any] | None:
    """v0.1.7 B42：两阶段 latent 兜底已彻底移除，恒返回 None。

    历史：两阶段第二段的 --canvas --denoise 会重新加载模型+编码+跑 DiT 4 步重绘，
    工作量接近再采样一遍，并非纯 VAE 解码；已按用户要求删除该功能与所有用户入口。
    底层 latent 存盘/解码函数保留，待官方 tela decode 纯 VAE 子命令发布后再接入。
    """
    return None


def _resolve_latent_file(name: str) -> Path:
    """把前端传来的 Latent 文件名解析为 outputs/videos 下的绝对路径，防目录穿越。"""
    raw = str(name or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail="Latent 文件名为空")
    base = _latent_dir().resolve()
    p = Path(raw)
    if not p.is_absolute():
        p = base / p.name
    p = p.resolve()
    if base not in p.parents or p.suffix.lower() != ".safetensors" or not p.is_file():
        raise HTTPException(status_code=404, detail=f"Latent 文件不存在：{Path(raw).name}")
    return p


def _latent_output_path(out_path: Path) -> Path:
    """保存采样 latent 的目标路径：与成品视频同目录同名 <成品名>.safetensors（重名自动加序号）。"""
    stem = re.sub(r"[^A-Za-z0-9_.-]", "_", out_path.stem).strip(" .") or "latent"
    vid_dir = _latent_dir()
    p = vid_dir / f"{stem}.safetensors"
    n = 2
    while p.exists():
        p = vid_dir / f"{stem}_{n}.safetensors"
        n += 1
    return p


def _read_latent_header(path: Path) -> dict[str, Any]:
    """读取 safetensors 头部 __metadata__（不加载张量数据），失败返回空。"""
    out: dict[str, Any] = {}
    try:
        with open(path, "rb") as fh:
            head = fh.read(8)
            if len(head) != 8:
                return out
            n = int.from_bytes(head, "little")
            if not (0 < n < (8 << 20)):
                return out
            hdr = json.loads(fh.read(n).decode("utf-8", errors="replace"))
        meta = hdr.get("__metadata__") if isinstance(hdr, dict) else None
        if isinstance(meta, dict):
            out["format"] = str(meta.get("format") or "")
    except (OSError, ValueError):
        pass
    return out


def _list_latent_files() -> list[dict[str, Any]]:
    """扫描 outputs/videos/*.safetensors，返回可解码的 Latent 文件（按修改时间倒序）。"""
    items: list[dict[str, Any]] = []
    try:
        files = sorted(_latent_dir().glob("*.safetensors"), key=lambda p: p.stat().st_mtime, reverse=True)
    except OSError:
        return items
    for f in files:
        try:
            st = f.stat()
        except OSError:
            continue
        item: dict[str, Any] = {
            "name": f.name,
            "size_mb": round(st.st_size / (1024 * 1024), 1),
            "mtime": datetime.datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds"),
            "format": "",
            "created_at": "",
            "out_name": "",
            "size": "",
            "frames": 0,
            "seconds": 0.0,
            "prompt": "",
        }
        item.update(_read_latent_header(f))
        side = f.with_suffix(".json")
        if side.is_file():
            try:
                data = json.loads(side.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
                    item["created_at"] = str(data.get("created_at") or "")
                    item["out_name"] = Path(str(data.get("out") or "")).name
                    item["size"] = str(meta.get("size") or "")
                    item["frames"] = int(meta.get("frames") or 0)
                    item["seconds"] = float(meta.get("seconds") or 0.0)
                    item["prompt"] = str(meta.get("prompt") or "")
            except (OSError, ValueError, TypeError):
                pass
        if not item["created_at"]:
            item["created_at"] = item["mtime"]
        items.append(item)
    return items


def _sanitize_file_stem(raw: str, fallback: str) -> str:
    stem = re.sub(r'[\\/:*?"<>|\r\n\t]', "_", str(raw or "").strip()).strip(" .")
    return stem or fallback


def _build_latent_decode_cmd(
    latent_path: Path,
    out_path: Path,
    cfg: dict[str, Any],
    doc: dict[str, Any],
    req: "LatentDecodeApiReq | None" = None,
) -> list[str]:
    """构造单段纯 VAE 解码命令：tela decode <latent.safetensors> -o <out.mp4> [选项]。"""
    cmd: list[str] = [str(state.TELA_EXE), "decode", str(latent_path)]
    if req is not None:
        ov = str(getattr(req, "overlap", "") or "").strip().lower()
        if ov == "auto" or (ov.isdigit() and int(ov) >= 0):
            cmd += ["--overlap", ov]
        if req.crf is not None:
            cmd += ["--crf", str(max(0, min(51, int(req.crf))))]
        pf = str(req.pix_fmt or "").strip()
        if pf in ("yuv420p", "yuv444p"):
            cmd += ["--pix-fmt", pf]
        vc = str(req.video_codec or "").strip()
        if vc in ("libx264", "h264_nvenc", "auto"):
            cmd += ["--video-codec", vc]
        vp = str(req.video_preset or "").strip()
        if vp and re.fullmatch(r"[A-Za-z0-9_-]{1,32}", vp):
            cmd += ["--video-preset", vp]
        qv = str(getattr(req, "vae_video_dec_quant", "") or "").strip() or str(getattr(req, "vae_dec_quant", "") or "").strip()
        if qv in ("int8", "int8:bf16", "int4", "fp16"):
            cmd += ["--quant", f"vae-video-dec={qv}"]
        # 视频页显式选择的 VAE 同步带到纯解码阶段（两段式保存 Latent 后 decode 出片）。
        _vv_decode, _ = _resolve_selected_vae(getattr(req, "video_vae", ""), cfg)
        if _vv_decode and Path(_vv_decode).is_file():
            cmd += ["--video-vae-decode", _vv_decode]
        _av_decode, _ = _resolve_selected_vae(getattr(req, "audio_vae", ""), cfg)
        if _av_decode and Path(_av_decode).is_file():
            cmd += ["--audio-vae", _av_decode]
    cmd += ["-o", str(out_path)]
    cmd += _device_cli_flags(doc or {}, cfg or {})
    return cmd


def _compile_latent_decode_preview(req: LatentDecodeApiReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    """给预览窗 CLI 栏用：与真正执行时同一套 decode 命令构造（不含多段逐一循环）。"""
    names = [Path(str(x)).name for x in (req.latents or []) if str(x).strip()][:64]
    stem = _sanitize_file_stem(req.out_name, (Path(names[0]).stem + "_decode") if names else "decoded")
    out_path = OUTPUT_DIR / "videos" / f"{stem}.mp4"
    if names:
        try:
            cmd = _build_latent_decode_cmd(Path(names[0]), out_path, cfg, doc, req)
        except Exception:
            cmd = [str(state.TELA_EXE), "decode", *names, "-o", str(out_path)]
    else:
        cmd = [str(state.TELA_EXE), "decode", "<latent.safetensors>", "-o", str(out_path)]
    return {
        "ok": True,
        "cmd": cmd,
        "cmd_display": _format_cmd_display(cmd),
        "effective": {"latent_count": len(names)},
        "conflicts": [],
        "has_errors": False,
        "has_warnings": False,
    }


def _worker_decode_latents(req: LatentDecodeApiReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    """逐段纯 VAE 解码（tela decode）：每个 Latent 一条循环子任务，日志实时打印。"""
    if not engine_supports("decode_subcommand"):
        raise RuntimeError("当前引擎不支持 tela decode 子命令，请将引擎升级到 0.6.0 及以上。")
    raw_items = [str(x).strip() for x in (req.latents or []) if str(x).strip()][:64]
    if not raw_items:
        raise RuntimeError("没有可解码的 Latent 文件。")
    latents = [_resolve_latent_file(x) for x in raw_items]
    vid_dir = OUTPUT_DIR / "videos"
    vid_dir.mkdir(parents=True, exist_ok=True)
    total = len(latents)
    results: list[dict[str, Any]] = []
    failed: list[dict[str, str]] = []
    for idx, lp in enumerate(latents, 1):
        if TASKS.cancel_flag:
            TASKS.log("⏹ Latent 解码已取消。")
            break
        ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
        if total == 1 and req.out_name.strip():
            stem = _sanitize_file_stem(req.out_name, lp.stem + "_decode")
        else:
            stem = _sanitize_file_stem(lp.stem + "_decode", f"decoded_{ts}")
        out_path = vid_dir / f"{stem}.mp4"
        k = 2
        while out_path.exists():
            out_path = vid_dir / f"{stem}_{k}.mp4"
            k += 1
        TASKS.progress_text = f"Latent 解码 {idx}/{total}：{lp.name}"
        TASKS.progress_pct = round(100.0 * (idx - 1) / total, 1)
        TASKS.set_run_meta({
            "kind": "latent_decode",
            "index": idx,
            "total": total,
            "current": lp.name,
            "out_name": out_path.name,
            "out_size": "",
            "results": list(results),
        })
        TASKS.log(f"▶ [{idx}/{total}] Latent 解码：{lp.name} → {out_path.name}")
        cmd = _build_latent_decode_cmd(lp, out_path, cfg, doc, req)
        started = datetime.datetime.now().isoformat(timespec="seconds")
        t0 = time.monotonic()
        rc = TASKS.run_cmd(
            cmd,
            env={"TELA_PREVIEW_PROTO": "ansi", "TERM": "xterm-256color", "NO_COLOR": ""},
            capture_tela_hud=False,
        )
        if rc != 0 or not out_path.is_file():
            err = TASKS.last_tela_error() or f"退出码 {rc}"
            failed.append({"name": lp.name, "error": err})
            TASKS.log(f"❌ [{idx}/{total}] Latent 解码失败：{lp.name} — {err}")
            continue
        _write_output_meta(out_path, {
            "kind": "video",
            "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
            "started_at": started,
            "elapsed_sec": round(time.monotonic() - t0, 1),
            "source": "latent_decode",
            "latent": str(lp),
            "latent_name": lp.name,
            "params": req.model_dump(),
        })
        results.append({
            "kind": "video",
            "path": str(out_path),
            "url": f"/outputs/videos/{out_path.name}",
            "name": out_path.name,
            "latent": lp.name,
        })
        TASKS.log(f"✅ [{idx}/{total}] Latent 解码完成：{out_path.name}")
    if not results:
        raise RuntimeError(f"Latent 解码全部失败：{failed[0]['error'] if failed else '请查看日志'}")
    last = results[-1]
    TASKS.progress_pct = 100.0
    return {
        "kind": "video",
        "path": last["path"],
        "url": last["url"],
        "name": last["name"],
        "results": results,
        "failed": failed,
        "total": total,
    }
