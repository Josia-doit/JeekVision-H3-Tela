# -*- coding: utf-8 -*-
"""系统管理 API 路由：模型目录与自定义模型。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from jeekvision.model_match import find_sets, scan_extra_models
from jeekvision.model_registry import MODEL_CATALOG, _read_safetensors_header, build_bundle_model_ids, flatten_subfolders_with_hardlinks, inspect_safetensors_header, inspect_text_encoder_header, scan_custom_models, scan_models_directory
from pathlib import Path
from typing import Any
import hashlib
import os
import subprocess

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core.state import (
    DEFAULT_MODEL_DIR,
    ROOT_DIR,
)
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
    OFFICIAL_AUDIO_VAE_FILES,
    OFFICIAL_VIDEO_VAE_FILES,
    _custom_lora_entries,
    _installed_vae_files,
    _merge_model_scans,
    _normalize_model_dir,
    _scan_all_model_dirs,
)

router = APIRouter()


@router.get("/api/models/vaes")
def api_models_vaes() -> dict[str, Any]:
    """视频页「VAE 模型」面板：列出各模型目录 vae/ 下已安装的视频/音频 VAE。"""
    cfg = load_config()
    video: list[dict[str, Any]] = []
    audio: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for p in _installed_vae_files(cfg):
        low = p.name.lower()
        if "audio_vae" in low:
            kind = "audio"
        elif "video_vae" in low:
            kind = "video"
        else:
            continue
        key = (kind, low)
        if key in seen:
            continue
        seen.add(key)
        try:
            size_gb = round(p.stat().st_size / (1024 ** 3), 2)
        except OSError:
            size_gb = 0
        (audio if kind == "audio" else video).append({
            "filename": p.name,
            "path": str(p),
            "size_gb": size_gb,
        })
    video.sort(key=lambda x: str(x.get("filename", "")).lower())
    audio.sort(key=lambda x: str(x.get("filename", "")).lower())
    names = {str(it["filename"]).lower() for it in video + audio}
    return {
        "video": video,
        "audio": audio,
        "has_video": any(n in names for n in OFFICIAL_VIDEO_VAE_FILES),
        "has_audio": any(n in names for n in OFFICIAL_AUDIO_VAE_FILES),
    }


@router.get("/api/model-sets")
def api_model_sets() -> dict[str, Any]:
    """Capability-matched model sets from local files, plus missing/download candidates."""
    cfg = load_config()
    raw = cfg.get("models_dir") or str(DEFAULT_MODEL_DIR)
    models = Path(raw)
    if not models.is_dir():
        return {"sets": [], "best": None, "missing": [], "candidates": [],
                "capabilities": {}, "models_dir": str(models), "exists": False}
    doc = run_tela_doctor(str(models))
    scan = _scan_all_model_dirs(str(models), gpu_cc=doc.get("gpu_cc", 0))
    extra: dict[str, list[dict[str, Any]]] = {}
    for raw in (cfg.get("model_dirs") or [str(models)]):
        p = Path(str(raw).strip().strip('"'))
        if p.is_dir():
            for tag, items in scan_extra_models(p).items():
                extra.setdefault(tag, []).extend(items)
    result = find_sets(scan, extra)
    result.update({"models_dir": str(models), "exists": True})
    return result


@router.get("/api/model-dirs")
def api_model_dirs_list() -> dict[str, Any]:
    cfg = load_config()
    dirs = cfg.get("model_dirs") or [cfg.get("models_dir", "")]
    doc = run_tela_doctor(str(cfg.get("models_dir", "")))
    items: list[dict[str, Any]] = []
    for raw in dirs:
        p = Path(str(raw))
        items.append({
            "path": str(p),
            "name": p.name or str(p),
            "exists": p.is_dir(),
            "is_primary": str(p) == str(cfg.get("models_dir", "")),
            "is_project": str(p.resolve()).startswith(str(ROOT_DIR.resolve())),
        })
    return {"ok": True, "dirs": items, "project_dir": str(DEFAULT_MODEL_DIR)}


@router.post("/api/model-dirs")
def api_model_dirs_add(req: dict[str, Any]) -> dict[str, Any]:
    path = _normalize_model_dir(str(req.get("path") or ""))
    make_if_missing = bool(req.get("create", True))
    if not path.is_dir():
        if not make_if_missing:
            raise HTTPException(status_code=400, detail=f"目录不存在：{path}")
        try:
            for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
                (path / sub).mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise HTTPException(status_code=400, detail=f"无法创建目录 {path}：{exc}") from exc
    cfg = load_config()
    dirs = [str(p) for p in (cfg.get("model_dirs") or [])]
    key = str(path)
    if key not in dirs:
        dirs.append(key)
    cfg["model_dirs"] = dirs
    if req.get("set_primary"):
        set_persistent_env_models(key)
        cfg["models_dir"] = key
        cfg["onboarding_done"] = True
    save_config(cfg)
    return api_model_dirs_list()


@router.delete("/api/model-dirs")
def api_model_dirs_remove(req: dict[str, Any]) -> dict[str, Any]:
    key = str(_normalize_model_dir(str(req.get("path") or "")))
    cfg = load_config()
    dirs = [str(p) for p in (cfg.get("model_dirs") or []) if str(p) != key]
    if not dirs:
        raise HTTPException(status_code=400, detail="至少保留一个模型目录")
    cfg["model_dirs"] = dirs
    if str(cfg.get("models_dir", "")) == key:
        cfg["models_dir"] = dirs[0]
        set_persistent_env_models(dirs[0])
    save_config(cfg)
    return api_model_dirs_list()


@router.get("/api/custom-models")
def api_custom_models() -> dict[str, Any]:
    """Audits all locally installed models by tensor signature for the custom-model tab."""
    cfg = load_config()
    dirs = [str(p) for p in (cfg.get("model_dirs") or [cfg.get("models_dir", "")])]
    doc = get_cached_doctor(cfg.get("models_dir", ""), max_age=8.0)
    return scan_custom_models(dirs, gpu_cc=doc.get("gpu_cc", 0))


@router.get("/api/custom-loras")
def api_custom_loras_get() -> dict[str, Any]:
    return {"ok": True, "items": _custom_lora_entries()}


@router.post("/api/custom-loras")
def api_custom_loras_add(req: dict[str, Any]) -> dict[str, Any]:
    """添加/更新用户自定义 LoRA 下载源（HF / ModelScope 仓库与文件路径）。"""
    fn = str(req.get("filename") or "").strip()
    if not fn or "/" in fn or "\\" in fn or fn in (".", "..") or not fn.lower().endswith(".safetensors"):
        raise HTTPException(status_code=400, detail="文件名必须是纯 .safetensors 文件名，不能含目录")
    ms_repo = str(req.get("ms_repo") or "").strip()
    ms_path = str(req.get("ms_path") or "").strip()
    hf_repo = str(req.get("hf_repo") or "").strip()
    hf_path = str(req.get("hf_path") or "").strip()
    if not ((ms_repo and ms_path) or (hf_repo and hf_path)):
        raise HTTPException(status_code=400, detail="至少填写一组 ModelScope 或 HuggingFace 仓库与文件路径")
    for p in (ms_path, hf_path):
        if p and (".." in p.replace("\\", "/").split("/")):
            raise HTTPException(status_code=400, detail="下载路径不能包含 ..")
    cfg = load_config()
    items = list(cfg.get("custom_loras") or [])
    wanted_id = str(req.get("id") or "").strip()
    auto_id = "custom_lora_" + hashlib.sha1(fn.encode("utf-8")).hexdigest()[:10]
    entry = {
        "id": wanted_id or auto_id,
        "name": str(req.get("name") or Path(fn).stem).strip(),
        "filename": fn,
        "category": "loras",
        "group": "lora",
        "size_gb": float(req.get("size_gb") or 0.5),
        "desc": str(req.get("desc") or "").strip(),
    }
    if ms_repo and ms_path:
        entry["ms_repo"], entry["ms_path"] = ms_repo, ms_path
    if hf_repo and hf_path:
        entry["hf_repo"], entry["hf_path"] = hf_repo, hf_path
    replaced = False
    for i, old in enumerate(items):
        if isinstance(old, dict) and (old.get("id") == entry["id"] or str(old.get("filename") or "").lower() == fn.lower()):
            entry["id"] = str(old.get("id") or entry["id"])
            items[i] = entry
            replaced = True
            break
    if not replaced:
        items.append(entry)
    cfg["custom_loras"] = items
    save_config(cfg)
    return {"ok": True, "items": _custom_lora_entries(cfg)}


@router.post("/api/custom-loras/delete")
def api_custom_loras_delete(req: dict[str, Any]) -> dict[str, Any]:
    target = str(req.get("id") or "").strip()
    cfg = load_config()
    items = [x for x in (cfg.get("custom_loras") or [])
             if not (isinstance(x, dict) and str(x.get("id") or "") == target)]
    cfg["custom_loras"] = items
    save_config(cfg)
    return {"ok": True, "items": _custom_lora_entries(cfg)}


@router.post("/api/model-dirs/primary")
def api_model_dirs_primary(req: dict[str, Any]) -> dict[str, Any]:
    key = str(_normalize_model_dir(str(req.get("path") or "")))
    cfg = load_config()
    dirs = [str(p) for p in (cfg.get("model_dirs") or [])]
    if key not in dirs:
        raise HTTPException(status_code=400, detail="该目录不在模型目录列表中")
    cfg["models_dir"] = key
    cfg["onboarding_done"] = True
    set_persistent_env_models(key)
    save_config(cfg)
    return api_model_dirs_list()


@router.get("/api/model-dirs/scan")
def api_model_dirs_scan() -> dict[str, Any]:
    cfg = load_config()
    dirs = [str(p) for p in (cfg.get("model_dirs") or [cfg.get("models_dir", "")])]
    doc = run_tela_doctor(str(cfg.get("models_dir", "")))
    return _merge_model_scans(dirs, gpu_cc=doc.get("gpu_cc", 0))


@router.post("/api/mgr/open-model-dir")
def api_mgr_open_model_dir(req: dict[str, Any] | None = None) -> dict[str, Any]:
    """打开主模型目录下的指定分类子目录；分类走白名单，避免任意路径穿越。"""
    cfg = load_config()
    root = Path(str(cfg.get("models_dir") or DEFAULT_MODEL_DIR))
    cat = str((req or {}).get("category") or "")
    allowed = {"diffusion_models", "text_encoders", "vae", "loras", "model_patches", "plato_keys", "latent_upscale_models"}
    if cat not in allowed:
        raise HTTPException(status_code=400, detail="非法模型分类")
    target = root / cat
    target.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        try:
            subprocess.Popen(["explorer", str(target)])
        except OSError:
            pass
    return {"ok": True, "path": str(target)}
