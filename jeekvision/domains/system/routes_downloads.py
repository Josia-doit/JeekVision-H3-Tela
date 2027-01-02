# -*- coding: utf-8 -*-
"""系统管理 API 路由：模型下载与量化。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from jeekvision.domains.system.models import (
    CacheCleanReq, DownloadBundleReq, DownloadReq, MgrDownloadReq, QuantizeReq,
)
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from jeekvision import model_downloader
from jeekvision.model_registry import MODEL_CATALOG, _read_safetensors_header, build_bundle_model_ids, flatten_subfolders_with_hardlinks, inspect_safetensors_header, inspect_text_encoder_header, scan_custom_models, scan_models_directory
from pathlib import Path
from typing import Any

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core.config import (
    load_config,
    save_config,
    set_persistent_env_models,
)
from jeekvision.core.engine import (
    get_cached_doctor,
    run_tela_doctor,
)
# 以下为计划编译 / worker / TASKS 等生成机制（P2 后续阶段迁出）
from jeekvision.core.modelscan import (
    _effective_catalog,
    _normalize_model_dir,
)
from jeekvision.core.tasks import TASKS
from jeekvision.domains.system.downloads import (
    _auto_quant_dst_name,
    _is_valid_downloaded_model,
    _partial_cache_dirs,
    _worker_download_models,
    _worker_quantize,
)

router = APIRouter()


@router.post("/api/download-models")
def api_download_models(req: DownloadReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先完成模型存放目录设置")
    mdir = _normalize_model_dir(req.target_dir) if req.target_dir.strip() else Path(cfg["models_dir"])
    for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
        (mdir / sub).mkdir(parents=True, exist_ok=True)
    doc = run_tela_doctor(str(mdir))
    TASKS.start_task(
        "download",
        f"环境自检 + 智能双源下载 ({len(req.model_ids)} 项模型)",
        _worker_download_models,
        req.model_ids,
        mdir,
        doc.get("gpu_cc", 0),
    )
    return {"ok": True, "target_dir": str(mdir)}


@router.post("/api/mgr/download/start")
def api_mgr_download_start(req: MgrDownloadReq) -> dict[str, Any]:
    """模型管理弹窗专用下载：8 线程直链，日志留在弹窗内。"""
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先完成模型存放目录设置")
    mdir = _normalize_model_dir(req.target_dir.strip() or str(cfg["models_dir"]))
    for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
        (mdir / sub).mkdir(parents=True, exist_ok=True)
    doc = get_cached_doctor(str(cfg.get("models_dir", "")), max_age=8.0)
    started = model_downloader.start(
        catalog=_effective_catalog(),
        model_ids=req.model_ids,
        target_dir=mdir,
        gpu_cc=int(doc.get("gpu_cc", 0) or 0),
        mirror=bool(req.mirror),
        verify=_is_valid_downloaded_model,
    )
    if not started:
        raise HTTPException(status_code=409, detail="已有下载任务在进行中")
    return {"ok": True, "target_dir": str(mdir), "count": len(req.model_ids)}


@router.get("/api/mgr/download/status")
def api_mgr_download_status(since: int = 0) -> dict[str, Any]:
    return model_downloader.snapshot(since=since)


@router.post("/api/mgr/download/stop")
def api_mgr_download_stop() -> dict[str, Any]:
    model_downloader.stop()
    return {"ok": True}


@router.post("/api/mgr/download/pause")
def api_mgr_download_pause() -> dict[str, Any]:
    """暂停下载，保留已缓存的分段。"""
    ok = model_downloader.pause()
    return {"ok": ok}


@router.post("/api/mgr/download/resume")
def api_mgr_download_resume() -> dict[str, Any]:
    """从已缓存分段断点续传上次下载任务。"""
    ok = model_downloader.resume()
    if not ok:
        raise HTTPException(status_code=409, detail="没有可恢复的下载任务")
    return {"ok": True}


@router.get("/api/mgr/cache/scan")
def api_mgr_cache_scan() -> dict[str, Any]:
    """扫描模型目录下的中断下载分段缓存，标注哪些可按 catalog 续传。"""
    cfg = load_config()
    items = model_downloader.scan_partial_caches(_partial_cache_dirs(cfg), _effective_catalog())
    total = sum(int(x.get("bytes") or 0) for x in items)
    resumable = sum(1 for x in items if x.get("resumable"))
    return {"ok": True, "items": items, "groups": len(items),
            "resumable": resumable, "total_bytes": total}


@router.post("/api/mgr/cache/clean")
def api_mgr_cache_clean(req: CacheCleanReq) -> dict[str, Any]:
    """按扫描返回的 key 清理缓存分段。"""
    cfg = load_config()
    result = model_downloader.clean_partial_caches(_partial_cache_dirs(cfg), req.keys)
    return {"ok": True, **result}


@router.post("/api/mgr/cache/resume-download")
def api_mgr_cache_resume_download(req: CacheCleanReq) -> dict[str, Any]:
    """从扫描到的可续传缓存直接发起下载：按 model_id 复用已落盘分段。"""
    cfg = load_config()
    items = model_downloader.scan_partial_caches(_partial_cache_dirs(cfg), _effective_catalog())
    wanted = set(req.keys or [])
    ids: list[str] = []
    target = ""
    for it in items:
        if it.get("key") in wanted and it.get("resumable") and it.get("model_id"):
            ids.append(str(it["model_id"]))
            if not target:
                target = str(it.get("dir") or "")
    if not ids:
        raise HTTPException(status_code=409, detail="所选缓存没有可续传的下载任务")
    if not target:
        target = str(cfg.get("models_dir", ""))
    mdir = _normalize_model_dir(target)
    doc = get_cached_doctor(str(cfg.get("models_dir", "")), max_age=8.0)
    started = model_downloader.start(
        catalog=_effective_catalog(), model_ids=ids, target_dir=mdir,
        gpu_cc=int(doc.get("gpu_cc", 0) or 0), mirror=True,
        verify=_is_valid_downloaded_model,
    )
    if not started:
        raise HTTPException(status_code=409, detail="已有下载任务在进行中")
    return {"ok": True, "target_dir": str(mdir), "count": len(ids)}


@router.post("/api/download-bundle")
def api_download_bundle(req: DownloadBundleReq) -> dict[str, Any]:
    cfg = load_config()
    raw = req.path.strip().strip('"') or cfg.get("models_dir", "")
    if not raw:
        raise HTTPException(status_code=400, detail="请先选择模型存放目录")
    models_dir = Path(raw)
    try:
        for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
            (models_dir / sub).mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"无法创建目录 {models_dir}：{exc}") from exc

    set_persistent_env_models(str(models_dir))
    cfg["onboarding_done"] = True
    cfg["models_dir"] = str(models_dir)
    save_config(cfg)

    doc = run_tela_doctor(str(models_dir))
    gpu_cc = doc.get("gpu_cc", 0)
    prec = req.precision
    if prec == "auto":
        prec = doc.get("recommended_precision", "int4")

    target_ids = build_bundle_model_ids(prec, req.playstyles, gpu_cc=gpu_cc)
    scan = scan_models_directory(models_dir, gpu_cc=gpu_cc)
    installed_map = {c["id"]: c["installed"] for c in scan["catalog"]}
    missing_ids = [mid for mid in target_ids if not installed_map.get(mid, False)]

    TASKS.start_task(
        "download",
        f"一键配齐 ({prec.upper()} · {len(missing_ids)} 项待下载)",
        _worker_download_models,
        missing_ids,
        models_dir,
        gpu_cc,
    )
    return {"ok": True, "models_dir": str(models_dir), "precision": prec, "queued_models": len(missing_ids), "model_ids": missing_ids}


@router.post("/api/quantize")
@router.post("/api/quantize-int4")
def api_quantize(req: QuantizeReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="尚未配置模型目录")
    qfmt = "nvfp4" if (req.format or "").lower().strip() == "nvfp4" else "int4"
    doc = run_tela_doctor(cfg["models_dir"])
    if qfmt == "nvfp4" and doc["gpu_cc"] > 0 and doc["gpu_cc"] < 120:
        raise HTTPException(status_code=400, detail=f"NVFP4 仅支持 RTX 50 系 (sm_120+)，当前显卡为 sm_{doc['gpu_cc']}，请选择 INT4。")
    dst_name = req.dst_filename.strip() or _auto_quant_dst_name(req.src_checkpoint, qfmt)
    TASKS.start_task(
        "quantize",
        f"本机压制 {qfmt.upper()} 权重 ({dst_name})",
        _worker_quantize,
        Path(cfg["models_dir"]),
        req.src_checkpoint,
        qfmt,
        dst_name,
        int(doc.get("gpu_device") or 0),
        int(doc.get("gpu_count") or 1),
    )
    return {"ok": True, "dst_filename": dst_name}
