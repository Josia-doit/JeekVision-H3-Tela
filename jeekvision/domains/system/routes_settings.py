# -*- coding: utf-8 -*-
"""系统管理 API 路由：初始化向导与设置、系统监控与清理。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from jeekvision.domains.system.models import (
    ComfySetupReq, NewbieSetupReq, SettingsReq,
)
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from jeekvision import memclean
from jeekvision import serve_client
from jeekvision import sysmon
from jeekvision.model_registry import MODEL_CATALOG, _read_safetensors_header, build_bundle_model_ids, flatten_subfolders_with_hardlinks, inspect_safetensors_header, inspect_text_encoder_header, scan_custom_models, scan_models_directory
from jeekvision.updater import BACKUP_NAME_RE, GITHUB_RELEASES_URL, TELA_RELEASES_URL, UPDATE_RESTART_EXIT_CODE, PLAIN_RESTART_EXIT_CODE, apply_pending_update, check_remote_release, create_backup, download_release_archive, evaluate_tela_compatibility, get_update_paths, is_git_repo, list_backups, load_cached_check, mark_last_result_seen, normalize_update_mirror, read_last_result, save_cached_check, stage_archive_for_apply, validate_update_archive
from pathlib import Path
from typing import Any

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core.state import (
    CACHE_DIR,
)
from jeekvision.core.config import (
    load_config,
    path_has_unsafe_chars,
    save_config,
    set_persistent_env_models,
)
from jeekvision.core.tools import (
    inject_nvidia_cuda_paths,
)
from jeekvision.core.engine import (
    run_tela_doctor,
)
# 以下为计划编译 / worker / TASKS 等生成机制（P2 后续阶段迁出）
from jeekvision.core.engine import _invalidate_gpu_caches
from jeekvision.core.modelscan import _resolve_comfy_models_dir
from jeekvision.core.tasks import TASKS

router = APIRouter()


@router.get("/api/sys/monitor")
def api_sys_monitor(disk: str = "") -> dict[str, Any]:
    """Lightweight CPU / RAM / disk / GPU telemetry for the header monitor."""
    return sysmon.snapshot(disk)


@router.post("/api/sys/clean/program")
def api_sys_clean_program() -> dict[str, Any]:
    """清本程序常驻显存/内存：停 tela serve + 清 cache 临时文件 + GC。

    生成中拒绝，避免清掉正在跑的任务依赖的常驻服务/临时文件。
    """
    if TASKS.running:
        raise HTTPException(status_code=409, detail="任务生成中，不能释放常驻资源")
    mgr = serve_client.get_serve_manager()

    def _stop() -> bool:
        if mgr is None or not mgr.alive():
            return False
        mgr.stop()
        return True

    return memclean.purge_program(CACHE_DIR, stop_service=_stop)


@router.post("/api/sys/clean/system")
def api_sys_clean_system() -> dict[str, Any]:
    """系统级内存加速：清空各用户进程工作集（临时效果，可能短暂卡顿）。"""
    return memclean.purge_system()


@router.post("/api/setup-comfyui")
def api_setup_comfyui(req: ComfySetupReq) -> dict[str, Any]:
    if not req.path.strip():
        raise HTTPException(status_code=400, detail="请先选择或输入 ComfyUI 目录路径")
    models_dir = _resolve_comfy_models_dir(req.path)
    if not models_dir.is_dir():
        raise HTTPException(status_code=400, detail=f"找不到目录：{models_dir}")

    for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
        (models_dir / sub).mkdir(parents=True, exist_ok=True)

    linked = flatten_subfolders_with_hardlinks(models_dir)
    set_persistent_env_models(str(models_dir))
    cfg = load_config()
    cfg["onboarding_done"] = True
    cfg["user_mode"] = "comfyui"
    cfg["models_dir"] = str(models_dir)
    save_config(cfg)
    inject_nvidia_cuda_paths()
    doc = run_tela_doctor(str(models_dir))

    return {
        "ok": True,
        "models_dir": str(models_dir),
        "linked_count": len(linked),
        "linked_files": linked[:20],
        "scan": scan_models_directory(models_dir, gpu_cc=doc.get("gpu_cc", 0)),
    }


@router.post("/api/setup-newbie")
def api_setup_newbie(req: NewbieSetupReq) -> dict[str, Any]:
    raw = req.path.strip().strip('"')
    if not raw:
        raise HTTPException(status_code=400, detail="请选择模型存放文件夹路径")
    models_dir = Path(raw)
    try:
        for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
            (models_dir / sub).mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"无法创建目录 {models_dir}：{exc}") from exc

    set_persistent_env_models(str(models_dir))
    cfg = load_config()
    cfg["onboarding_done"] = True
    cfg["user_mode"] = "newbie"
    cfg["models_dir"] = str(models_dir)
    save_config(cfg)
    doc = run_tela_doctor(str(models_dir))
    return {
        "ok": True,
        "models_dir": str(models_dir),
        "scan": scan_models_directory(models_dir, gpu_cc=doc.get("gpu_cc", 0)),
    }


@router.post("/api/settings")
def api_save_settings(req: SettingsReq) -> dict[str, Any]:
    cfg = load_config()
    if req.models_dir is not None and req.models_dir.strip():
        mdir = _resolve_comfy_models_dir(req.models_dir)
        for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
            (mdir / sub).mkdir(parents=True, exist_ok=True)
        flatten_subfolders_with_hardlinks(mdir)
        set_persistent_env_models(str(mdir))
        cfg["models_dir"] = str(mdir)
    if req.gpu_device is not None:
        cfg["gpu_device"] = max(0, int(req.gpu_device))
        _invalidate_gpu_caches()
    if req.vram_policy is not None:
        cfg["vram_policy"] = req.vram_policy
    if req.vram_budget_mode in ("off", "recommended", "low", "high", "custom"):
        cfg["vram_budget_mode"] = req.vram_budget_mode
    if req.vram_budget_custom_gb is not None:
        cfg["vram_budget_custom_gb"] = max(0.0, round(float(req.vram_budget_custom_gb), 1))
    if req.ram_budget_mode in ("off", "auto", "custom"):
        cfg["ram_budget_mode"] = req.ram_budget_mode
        cfg["ram_budget_auto"] = req.ram_budget_mode == "auto"
    elif req.ram_budget_auto is not None:
        # 旧客户端只有布尔开关：false 视为自定义，true 视为自动。
        cfg["ram_budget_mode"] = "auto" if req.ram_budget_auto else "custom"
        cfg["ram_budget_auto"] = bool(req.ram_budget_auto)
    if req.ram_budget_custom_gb is not None:
        cfg["ram_budget_custom_gb"] = max(0.0, round(float(req.ram_budget_custom_gb), 1))
    if req.spill_dir is not None:
        spill_val = str(req.spill_dir).strip()
        # 允许留空（交给引擎默认）；填了则必须是不含中文/空格/特殊符号的纯英文路径。
        if not spill_val or not path_has_unsafe_chars(spill_val):
            cfg["spill_dir"] = spill_val
    if req.engine_mode in ("render", "serve"):
        old_mode = str(cfg.get("engine_mode", "render")).lower()
        cfg["engine_mode"] = req.engine_mode
        # 从 serve 切回 render：关闭常驻进程，释放显存/内存。
        if old_mode == "serve" and req.engine_mode == "render":
            try:
                mgr = serve_client.get_serve_manager()
                if mgr:
                    mgr.stop()
            except Exception:
                pass
    if req.user_ui_mode in ("beginner", "pro"):
        cfg["user_ui_mode"] = req.user_ui_mode
    if req.llm_api_base is not None:
        cfg["llm_api_base"] = req.llm_api_base.strip()
    if req.clear_llm_key:
        cfg["llm_api_key"] = ""
    elif req.llm_api_key is not None and req.llm_api_key.strip():
        cfg["llm_api_key"] = req.llm_api_key.strip()
    if req.llm_model is not None:
        cfg["llm_model"] = req.llm_model.strip()
    if req.llm_auto_analyze is not None:
        cfg["llm_auto_analyze"] = bool(req.llm_auto_analyze)
    if req.llm_provider is not None:
        cfg["llm_provider"] = req.llm_provider.strip()
    if req.llm_provider_default is not None:
        cfg["llm_provider_default"] = req.llm_provider_default.strip()
    if req.llm_media_mode is not None:
        cfg["llm_media_mode"] = req.llm_media_mode.strip() if req.llm_media_mode.strip() in ("off", "compress", "full") else "off"
    if req.llm_system_prompt is not None:
        cfg["llm_system_prompt"] = req.llm_system_prompt.strip()
    if req.llm_custom_system_prompt is not None:
        cfg["llm_custom_system_prompt"] = req.llm_custom_system_prompt
    if req.llm_max_tokens is not None:
        cfg["llm_max_tokens"] = max(512, min(32768, int(req.llm_max_tokens)))
    if req.llm_cached_models is not None:
        cfg["llm_cached_models"] = [str(m).strip() for m in req.llm_cached_models if str(m).strip()][:300]
    if req.auto_check_update is not None:
        cfg["auto_check_update"] = bool(req.auto_check_update)
    if req.update_mirror is not None:
        try:
            cfg["update_mirror"] = normalize_update_mirror(req.update_mirror)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if req.download_prefix is not None:
        raw_prefix = req.download_prefix.strip()
        if raw_prefix:
            try:
                cfg["download_prefix"] = normalize_update_mirror(raw_prefix)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        else:
            cfg["download_prefix"] = "https://gh-proxy.com/"
    if req.download_prefix_enabled is not None:
        cfg["download_prefix_enabled"] = bool(req.download_prefix_enabled)
    if req.skipped_update_version is not None:
        cfg["skipped_update_version"] = req.skipped_update_version.strip().lstrip("vV")[:32]
    save_config(cfg)
    return {"ok": True, "config": cfg}
