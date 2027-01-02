# -*- coding: utf-8 -*-
"""生成管线 API 路由：Latent 列表与解码、原生超分、图像生成、对齐预览、批量超分、换人生成、视频生成、预览命令编译。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from jeekvision.domains.generation.models import (
    ImageGenReq, LatentDecodeApiReq, PreviewCmdReq, SwapAlignPreviewReq, SwapGenReq, UpscaleBatchReq, UpscaleReq, VideoGenReq,
)
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from pathlib import Path
from typing import Any
import hashlib
import os
import subprocess

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core.state import (
    CACHE_DIR,
    OUTPUT_DIR,
)
from jeekvision.core.config import (
    load_config,
)
from jeekvision.core.tools import (
    find_tool,
)
from jeekvision.core.engine import (
    engine_supports,
    get_cached_doctor,
    run_tela_doctor,
)
from jeekvision.core.media import (
    _probe_video_frames,
    seconds_to_h3_frames,
)
from jeekvision.core.prompts import (
    record_session_prompt,
)
# 以下为计划编译 / worker / TASKS 等生成机制（P2 后续阶段迁出）
from jeekvision.core.conflicts import _check_video_vae_requirements
from jeekvision.core.tasks import TASKS
from jeekvision.domains.generation.latent import (
    _compile_latent_decode_preview,
    _list_latent_files,
    _worker_decode_latents,
)
from jeekvision.domains.generation.plans_image import compile_image_plan, compile_upscale_plan
from jeekvision.domains.generation.plans_swap import compile_swap_plan
from jeekvision.domains.generation.plans_video import compile_video_plan
from jeekvision.domains.generation.workers_gen import _worker_gen_image, _worker_gen_video
from jeekvision.domains.generation.workers_swap import _worker_gen_swap
from jeekvision.domains.generation.workers_upscale import _worker_gen_upscale, _worker_gen_upscale_batch

router = APIRouter()


@router.post("/api/preview-cmd")
def api_preview_cmd(req: PreviewCmdReq) -> dict[str, Any]:
    """Single source of truth preview + L0-L6 conflict & anti-WDDM VRAM diagnostics."""
    cfg = load_config()
    models_dir = cfg.get("models_dir", "")
    doc = run_tela_doctor(models_dir) if req.fresh else get_cached_doctor(models_dir, max_age=8.0)
    raw = dict(req.params or {})
    task_kind = (req.task or "video").strip().lower()
    if task_kind == "video":
        raw.setdefault("prompt", "")
        vreq = VideoGenReq(**{k: v for k, v in raw.items() if k in VideoGenReq.model_fields})
        plan = compile_video_plan(vreq, cfg, doc, is_preview=True)
    elif task_kind == "swap":
        raw.setdefault("role_image", "<role_image>")
        raw.setdefault("guide_video", "<guide_video>")
        clip_dur = float(raw.pop("clip_duration", 0.0) or 0.0)
        sreq = SwapGenReq(**{k: v for k, v in raw.items() if k in SwapGenReq.model_fields})
        plan = compile_swap_plan(sreq, cfg, doc, clip_dur=clip_dur, is_preview=True)
    elif task_kind == "upscale":
        ureq = UpscaleReq(**{k: v for k, v in raw.items() if k in UpscaleReq.model_fields})
        plan = compile_upscale_plan(ureq, cfg, doc, is_preview=True)
    elif task_kind == "latent_decode":
        lreq = LatentDecodeApiReq(**{k: v for k, v in raw.items() if k in LatentDecodeApiReq.model_fields})
        plan = _compile_latent_decode_preview(lreq, cfg, doc)
    else:
        raw.setdefault("prompt", "")
        ireq = ImageGenReq(**{k: v for k, v in raw.items() if k in ImageGenReq.model_fields})
        plan = compile_image_plan(ireq, cfg, doc, is_preview=True)
    plan.pop("cmd", None)
    return plan


@router.post("/api/swap/align-preview")
def api_swap_align_preview(req: SwapAlignPreviewReq) -> dict[str, Any]:
    """裁出与成品同帧数/同时长的原片预览副本，供人物替换页「对齐时长 / 原片时长」切换。"""
    src = Path(req.guide_video.strip())
    out = OUTPUT_DIR / "videos" / Path(req.out_name.strip()).name
    if not src.is_file() or not out.is_file():
        raise HTTPException(status_code=400, detail="找不到原片或成品视频")
    out_frames, _, out_dur = _probe_video_frames(out)
    src_frames, _, src_dur = _probe_video_frames(src)
    if out_frames <= 0 or src_frames <= 0:
        raise HTTPException(status_code=400, detail="无法读取视频帧数")
    info = {
        "aligned": False, "src_frames": src_frames, "out_frames": out_frames,
        "src_duration": round(src_dur, 2), "out_duration": round(out_dur, 2),
    }
    if out_frames >= src_frames - 1:
        return info
    ffmpeg = find_tool("ffmpeg")
    if not ffmpeg:
        raise HTTPException(status_code=400, detail="未检测到 FFmpeg")
    prev_dir = CACHE_DIR / "swap_preview"
    prev_dir.mkdir(parents=True, exist_ok=True)
    sig = hashlib.sha256(f"{src}|{out.name}|{out_frames}".encode("utf-8")).hexdigest()[:12]
    dst = prev_dir / f"align_{sig}.mp4"
    if not dst.is_file() or dst.stat().st_size < 1024:
        tmp = dst.with_suffix(".tmp.mp4")
        proc = subprocess.run(
            [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(src),
             "-r", "24", "-frames:v", str(out_frames),
             "-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p",
             "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(tmp)],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        if proc.returncode != 0 or not tmp.is_file():
            raise HTTPException(status_code=500, detail=f"裁切对齐预览失败：{(proc.stderr or '')[-200:]}")
        os.replace(tmp, dst)
    info.update({"aligned": True, "url": f"/cache/swap_preview/{dst.name}", "path": str(dst)})
    return info


@router.get("/api/latents")
def api_list_latents() -> dict[str, Any]:
    return {
        "ok": True,
        "items": _list_latent_files(),
        "decode_supported": engine_supports("decode_subcommand"),
    }


@router.post("/api/latents/decode")
def api_decode_latents(req: LatentDecodeApiReq) -> dict[str, Any]:
    cfg = load_config()
    if not engine_supports("decode_subcommand"):
        raise HTTPException(status_code=400, detail="当前引擎不支持 tela decode 子命令，请先把引擎升级到 0.6.0 或以上。")
    if not [x for x in (req.latents or []) if str(x).strip()]:
        raise HTTPException(status_code=400, detail="请先把左侧 Latent 文件添加到右侧任务列表。")
    doc = run_tela_doctor(cfg.get("models_dir", ""))
    TASKS.start_task("latent_decode", f"Latent 解码 ({min(len(req.latents), 64)} 段)", _worker_decode_latents, req, cfg, doc)
    return {"ok": True, "run_seq": TASKS.run_seq}


@router.post("/api/generate/image")
def api_gen_image(req: ImageGenReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先配置模型目录")
    record_session_prompt("image", req.prompt)
    doc = run_tela_doctor(cfg["models_dir"])
    TASKS.start_task("generate", "生成超清图像", _worker_gen_image, req, cfg, doc)
    return {"ok": True}


@router.post("/api/generate/video")
def api_gen_video(req: VideoGenReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先配置模型目录")
    _vae_guard_conflicts: list[dict[str, Any]] = []
    _check_video_vae_requirements(req, cfg, _vae_guard_conflicts)
    _vae_guard_msgs = [
        str(c.get("message") or "") for c in _vae_guard_conflicts
        if c.get("severity") == "error" and c.get("hard")
    ]
    if _vae_guard_msgs:
        raise HTTPException(status_code=400, detail="；".join(_vae_guard_msgs))
    record_session_prompt("video", req.prompt)
    doc = run_tela_doctor(cfg["models_dir"])
    frames = seconds_to_h3_frames(req.seconds)
    TASKS.start_task("generate", f"生成 {req.seconds:g} 秒 ({frames}帧) 有声视频", _worker_gen_video, req, cfg, doc)
    return {"ok": True}


@router.post("/api/generate/swap")
def api_gen_swap(req: SwapGenReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先配置模型目录")
    if (req.custom_prompt or "").strip():
        record_session_prompt("swap", req.custom_prompt)
    doc = run_tela_doctor(cfg["models_dir"])
    eng = (req.swap_engine or "ref2va").strip().lower()
    pane = (req.pane or "swap").strip().lower()
    prefix = "Ref2VA 数字人" if pane == "avatar" else (
        "Viggle 视频编辑" if eng == "viggle_edit" else (
            "Viggle 动作迁移" if pane == "remake" else ("Viggle 人物替换" if eng == "viggle_swap" else "视频人物替换")
        )
    )
    label = f"{prefix} (5秒试片)" if req.duration_mode == "preview_5s" else f"{prefix} (全长输出)"
    TASKS.start_task("generate", label, _worker_gen_swap, req, cfg, doc)
    return {"ok": True, "run_seq": TASKS.run_seq}


@router.post("/api/generate/upscale")
def api_gen_upscale(req: UpscaleReq) -> dict[str, Any]:
    cfg = load_config()
    doc = run_tela_doctor(cfg.get("models_dir", ""))
    _mode_tag = f"latent二采 ({req.latent_upscaler})" if (req.latent_upscaler or "").strip() else (req.upscaler or "relayvsr").strip()
    label = f"超分放大 ({_mode_tag})"
    TASKS.start_task("generate", label, _worker_gen_upscale, req, cfg, doc)
    return {"ok": True}


@router.post("/api/generate/upscale/batch")
def api_gen_upscale_batch(req: UpscaleBatchReq) -> dict[str, Any]:
    cfg = load_config()
    doc = run_tela_doctor(cfg.get("models_dir", ""))
    _mode_tag = f"latent二采 ({req.latent_upscaler})" if (req.latent_upscaler or "").strip() else (req.upscaler or "relayvsr").strip()
    label = f"批量超分放大 ({_mode_tag}) ×{len(req.inputs)}"
    TASKS.start_task("generate", label, _worker_gen_upscale_batch, req, cfg, doc)
    return {"ok": True}
