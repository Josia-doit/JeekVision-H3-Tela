# -*- coding: utf-8 -*-
"""吉客视界 v0.2.0 —— 可视化创作工作台与出片后端。"""

from __future__ import annotations

import asyncio
import base64
from collections import deque
from contextlib import asynccontextmanager
import hashlib
import datetime
import importlib
import io
import json
import math
import mimetypes
import os
from pathlib import Path
import platform
import queue
import re
import secrets
import shlex
import shutil
import site
import socket
import subprocess
import sys
import threading
import time
import traceback
from typing import Any
from urllib.parse import quote, urlparse
import uuid
import webbrowser

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
import requests

from jeekvision.i18n import message, request_language
from jeekvision import env_probe
from jeekvision import sysmon
from jeekvision import model_downloader
from jeekvision import prompt_system
from jeekvision import refmod_tool
from jeekvision import env_fix
from jeekvision import engine_installer
from jeekvision import serve_client
from jeekvision import memclean
from jeekvision.model_match import find_sets, scan_extra_models

# 业务域请求模型：schemas 由 domains/<域>/models.py 维护
from jeekvision.domains.generation.models import (
    Tela520Fields, ImageGenReq, VideoGenReq, SwapGenReq, UpscaleReq,
    UpscaleBatchReq, PreviewCmdReq, SwapAlignPreviewReq, LatentDecodeApiReq,
)
from jeekvision.domains.media.models import (
    MediaRemoveReq, MediaClearReq, MediaOrderReq, AnalyzeMediaReq, OpenFolderReq,
    OpenImageReq, RewriteSwapPromptReq, AiWritePromptReq, PolishPromptReq, SystemPromptSaveReq,
    LlmTestReq, LlmModelsReq,
    ComfyParseReq, SaveRecipeReq, WorkflowSaveReq, WorkflowLoadReq,
    WorkflowRenameReq, PromptItemReq, DeleteGalleryReq, MediaFromOutputReq,
)
from jeekvision.domains.system.models import (
    ComfySetupReq, NewbieSetupReq, ApplyEnvReq, DownloadBundleReq, DownloadReq, QuantizeReq,
    SettingsReq, UpdatePrepareReq, UpdateRollbackReq, UpdateSkipReq, EnvRepairReq,
    EnginePathReq, EngineDownloadReq, EngineArchiveDecision, DeleteLogsReq,
    MgrDownloadReq, CacheCleanReq,
)
from jeekvision.domains.refmod.models import (
    RefModBuildReq, RenameRefModReq, DeleteRefModReq,
)

from jeekvision.model_registry import (
    MODEL_CATALOG,
    _read_safetensors_header,
    build_bundle_model_ids,
    flatten_subfolders_with_hardlinks,
    inspect_safetensors_header,
    inspect_text_encoder_header,
    scan_custom_models,
    scan_models_directory,
)
from jeekvision.updater import (
    BACKUP_NAME_RE,
    GITHUB_RELEASES_URL,
    TELA_RELEASES_URL,
    UPDATE_RESTART_EXIT_CODE,
    PLAIN_RESTART_EXIT_CODE,
    apply_pending_update,
    check_remote_release,
    create_backup,
    download_release_archive,
    evaluate_tela_compatibility,
    get_update_paths,
    is_git_repo,
    list_backups,
    load_cached_check,
    mark_last_result_seen,
    normalize_update_mirror,
    read_last_result,
    save_cached_check,
    stage_archive_for_apply,
    validate_update_archive,
)


# ===== P2 迁移：共享实现已迁至 core/（state=config=tools=gpuenv=engine=media=prompts 依赖链）=====
from jeekvision.core import state
from jeekvision.core.state import (
    APP_VERSION,
    RECOMMENDED_TELA_VERSION,
    BEST_TELA_VERSION,
    TELA_RELEASES_URL,
    TELA_VERSION_TAG,
    TELA_LATEST_ZIP,
    TELA_CU12_ZIP,
    TELA_PROXY_ZIP,
    TELA_SM75_URL,
    GH_PROXY_PREFIXES,
    PACKAGE_DIR,
    ROOT_DIR,
    WORKSPACE_DIR,
    _env_path,
    DEFAULT_BIN_DIR,
    DEFAULT_MODELS_DIR,
    RUNTIME_DIR,
    BIN_DIR,
    DEFAULT_MODEL_DIR,
    OUTPUT_DIR,
    CACHE_DIR,
    DEFAULT_SPILL_DIR,
    LOG_DIR,
    RUN_LOG_DIR,
    apply_tela_exe_path,
    _prepend_path,
)
from jeekvision.core.config import (
    CONFIG_FILE,
    load_config,
    save_config,
    resolve_python_exe,
    sync_python_path_config,
    path_has_unsafe_chars,
    set_persistent_env_models,
)
from jeekvision.core.tools import (
    refresh_windows_path,
    find_tool,
    migrate_legacy_tools_to_runtime,
    check_cuda_runtime_details,
    CUDA_DLL_GROUPS,
    inject_nvidia_cuda_paths,
    discover_nvidia_cuda_bin_dirs,
    check_cublas_installed,
    _find_nvidia_smi,
    _parse_compute_cap,
    ffmpeg_has_libx264,
)
from jeekvision.core.gpuenv import (
    enumerate_nvidia_gpus,
    _GPU_LIST_CACHE,
    _GPU_LIST_CACHE_LOCK,
    _query_nvidia_smi_gpus,
    get_active_gpu_device,
    get_host_memory_info,
    _STRAY_ENGINE_ENV_KEYS,
    _engine_subprocess_env,
    _inject_engine_model_env,
    resolve_comfyui_models_root,
    _vae_files_in,
    _build_vae_bridge,
    BRIDGE_CATEGORIES,
    BRIDGE_COPY_CATEGORIES,
    MODEL_BRIDGE_DIR,
    list_windows_drives,
)
from jeekvision.core.engine import (
    tela_version_at_least,
    _probe_tela_doctor_json,
    _DOCTOR_CACHE,
    _DOCTOR_CACHE_LOCK,
    run_tela_doctor,
    get_cached_doctor,
    get_tela_version,
    parse_semver,
    engine_profile,
    _STATIC_CAPABILITIES,
    _cap_probe_key,
    _CAP_PROBE_CACHE,
    parse_engine_help,
    compute_tela_capabilities,
    get_engine_capabilities,
    engine_supports,
    detect_preview_endpoint,
    _PREVIEW_ENDPOINT_CACHE,
    discover_local_tela_exes,
    effective_download_url,
)
from jeekvision.core.media import (
    VIDEO_SIZE_MAP,
    IMAGE_SIZE_MAP,
    _SEG_TMP_RE,
    _probe_image_size,
    probe_media_file,
    seconds_to_h3_frames,
    _image_size_from_header,
    MEDIA_IMAGE_EXTS,
    MEDIA_AUDIO_EXTS,
    MEDIA_VIDEO_EXTS,
    MEDIA_ORDER_FILE,
    _load_media_order,
    _save_media_order,
    _FP_CHUNK,
    _media_fingerprint,
    _media_file_fingerprint,
    _find_duplicate_upload,
    _LEGACY_PREP_NAME,
    _save_prep_upload,
    _cleanup_legacy_prep_uploads,
    _probe_latent_file,
    _probe_video_frames,
    _image_to_data_uri,
    _video_frames_to_data_uri,
    _ensure_upload_path,
    _is_within,
)
from jeekvision.core.prompts import (
    RECIPES_FILE,
    PROMPTS_FILE,
    WORKFLOWS_DIR,
    WORKFLOW_EXT,
    BUILTIN_RECIPES,
    _SESSION_PROMPTS_LOCK,
    _SESSION_PROMPTS,
    _VALID_PROMPT_KINDS,
    _MAX_SESSION_PROMPTS_PER_KIND,
    _MAX_SAVED_PROMPTS,
    _prompt_short_title,
    load_user_recipes,
    save_user_recipes,
    load_saved_prompts,
    save_saved_prompts,
    record_session_prompt,
    list_prompts_payload,
    _workflow_path,
    _REF_VISUAL_ANCHOR_CORE,
    _REF_VISUAL_ANCHOR_RULE,
    _build_h3_video_prompt_rules,
    _clean_model_output,
)

from jeekvision.core.llm import (
    _llm_is_local,
    _llm_configured,
    _llm_chat_url,
    _llm_models_url,
    _llm_preset_models,
    _VISION_NAME_TOKENS,
    _looks_vision_model,
    _norm_llm_base,
    _vision_model_candidates,
    _resolve_vision_model,
    _looks_text_only_model,
    _vision_model_hint,
    _llm_headers,
    _extract_llm_content,
    _parse_llm_json,
    _VISION_MODEL_HINT,
    _vision_error,
)
from jeekvision.core.modelscan import (
    OFFICIAL_VIDEO_VAE_FILES,
    OFFICIAL_VIDEO_VAE_FP16_FILE,
    OFFICIAL_AUDIO_VAE_FILES,
    _vae_scan_dirs,
    _installed_vae_files,
    _installed_vae_names,
    _is_auto_vae_choice,
    _resolve_selected_vae,
    _taeh3_preview_installed,
    _scan_all_model_dirs,
    abs_model_path,
    resolve_text_encoder,
    _custom_lora_entries,
    _effective_catalog,
    _augment_scan_custom_loras,
    _merge_model_scans,
    _normalize_model_dir,
)

from jeekvision.core.conflicts import (
    TRIAL_ALLOWED_CONFLICT_IDS,
    _add_conflict,
    _check_video_vae_requirements,
    _add_upscale_conflict,
)

from jeekvision.core.validate_common import (
    _validate_l0_l2_l3_common,
)

from jeekvision.core.vram import (
    _resolve_ref_size,
    sm75_active,
    _mp_cap_for_repeat,
    align32,
    current_host_ram_gib,
    cmd_decoded_frames_gib,
    protective_ram_budget_flag,
    _format_vram_budget_gb,
    _compute_streaming_budget,
    MAX_SAFE_SINGLE_PASS_SECONDS,
    MAX_RECOMMENDED_WINDOW_FRAMES,
    _SEG_TIER_TABLE,
    _SEG_TIER_ABOVE,
    _segment_target_seconds,
    estimate_tela_single_pass_gb,
    estimate_resident_weight_gb,
    compute_safe_vram_gb,
    tela_host_reserve_gib,
    compute_vram_budget_flags,
    compute_vram_budget_presets,
)

from jeekvision.core.windows import (
    evaluate_vram_and_window,
    compute_window_for_beats,
    count_h3_windows,
    count_prompt_window_beats,
    snap_h3_window_frames,
    snap_h3_window_overlap,
    _ceil_h3_window_frames,
    default_h3_overlap,
    _latent_lift_size,
)

from jeekvision.core.loraopts import (
    PIKA_6STEP_KNOTS,
    VIGGLE_SWAP_KNOTS,
    VIGGLE_EDIT_KNOTS,
    infer_ckpt_precision,
    infer_ckpt_role,
    PIN_SKIP_TOKENS,
    parse_and_validate_pins,
    pins_list_to_csv,
    infer_lora_family,
    _ACCEL_LORA_FAMILIES,
    _DISTILL_LORA_TOKENS,
    is_accel_lora,
    is_distill_accel_lora,
    infer_lora_role,
    validate_knots_csv,
    _accel_lora_speed_rank,
    pick_fastest_accel_lora,
    resolve_auto_checkpoint_and_lora,
    resolve_dwd_adapter,
    _normalize_lora_gate,
    _format_lora_spec,
    _append_extra_loras,
    resolve_effective_sampler_steps,
)

# ===== P2① 迁移：编译器 / workers / beats / rewrite 已迁至 domains/generation/ =====
from jeekvision.domains.generation.prompting import (
    GUIDE_MP_CARTOON,
    _AMBIENT_SOUNDSCAPE_TEXT,
    _COMPLETE_PROMPT_RE,
    _NOSPEECH_GUARD,
    _NOSPEECH_GUARD_MARK,
    _REASONING_LEAK_RE,
    _REWRITE_SECTION_HEADERS_RE,
    _SWAP_WRAP_HEAD,
    _SWAP_WRAP_MID,
    _VERBATIM_DIALOGUE_RE,
    _VOCAL_CUE_RE,
    _build_swap_prompt,
    _enforce_no_dialogue_guard,
    _extract_rewrite_section,
    _has_verbatim_dialogue,
    _is_audio_path,
    _is_complete_prompt,
    _is_video_path,
    _resolve_guide_mp,
    _rewrite_section_valid,
    _strip_reasoning,
    _unwrap_nested_swap_prompt,
    _write_utf8_prompt_file,
)
from jeekvision.domains.generation.beats import (
    _H3_ALL_FIELDS,
    _H3_BODY_FIELDS,
    _H3_FIELD_HEAD_RE,
    _H3_HEAD_FIELDS,
    _H3_TAIL_FIELDS,
    _SHOT_HEAD_RE,
    _dedupe_beat_prompt,
    _ensure_beats_carry_sections,
    _h3_global_blocks,
    _normalize_beats_count,
    _normalize_shots_payload,
    _rule_split_beats,
    _split_h3_sections,
    auto_orchestrate_video_beats,
    predict_auto_beats,
    recommend_long_video_beats,
)
from jeekvision.domains.generation.plans_video import (
    _SHOT_LABEL_RE,
    _WIN_LABEL_RE,
    _detect_requested_window_beats,
    compile_video_plan,
    resolve_video_size,
)
from jeekvision.domains.generation.plans_swap import compile_swap_plan
from jeekvision.domains.generation.plans_image import (
    _snap_aspect,
    _snap_mp,
    compile_image_plan,
    compile_upscale_plan,
)
from jeekvision.domains.generation.plans_workflow import _parse_comfy_workflow_json
from jeekvision.domains.generation.latent import (
    LATENT_DIR,
    _build_decode_pass_cmd,
    _build_latent_decode_cmd,
    _build_latent_pass_cmd,
    _cleanup_latent_files,
    _cmd_has_flag,
    _cmd_take_value,
    _compile_latent_decode_preview,
    _ensure_decode_prompt,
    _latent_dir,
    _latent_output_path,
    _latent_paths_for,
    _list_latent_files,
    _read_latent_header,
    _resolve_latent_file,
    _sanitize_file_stem,
    _save_latent_meta,
    _video_latent_opts,
    _worker_decode_latents,
    _write_latent_sidecar,
)
from jeekvision.domains.generation.serve import (
    _run_serve_generation,
    _serve_enabled,
    _serve_fingerprint,
    _serve_preview_mode,
)
from jeekvision.domains.generation.workers_gen import (
    _run_two_pass_generation,
    _worker_gen_image,
    _worker_gen_video,
    run_generation,
)
from jeekvision.domains.generation.workers_swap import _run_swap_two_pass, _worker_gen_swap
from jeekvision.domains.generation.workers_upscale import (
    _raise_if_plan_blocked,
    _resolve_generation_seed,
    _worker_gen_upscale,
    _worker_gen_upscale_batch,
    _write_output_meta,
    output_name_from_request,
    render_output_name,
)

from jeekvision.core.hud import (
    ANSI_RE, HUD_DOWN_RE, HUD_EL, HUD_HIDE_CURSOR, HUD_SHOW_CURSOR, HUD_UP_RE,
    TelaHudParser, _HUD_BAR_CHARS, _HUD_BLOCKS_LINE_RE, _HUD_ETA_RE, _HUD_MILESTONE_RE,
    _HUD_PHASE_RE, _HUD_SECONDS_RE, _HUD_STEP_LINE_RE, _HUD_STEP_RE,
    _hud_bar_ratio, _hud_line_score, _pick_best_hud_line,
)
from jeekvision.core.runlog import (
    DEBUG_LOG_FILE, _LOG_SECRET_KEYS, _MODEL_BANNER_KEYS, _RUN_PARAM_KEYS,
    _SOURCE_PAGE_LABELS, _collect_system_profile, _ensure_run_log_dir, _format_run_banner,
    _redact_log_value, _reference_diagnostics, _resolve_source_page, _serialize_log_params,
    _write_param_snapshot, fmt_elapsed,
)
from jeekvision.core.tasks import TASKS
from jeekvision.core.gpuenv import _device_cli_flags
from jeekvision.core.prompts import _ref_prompt_only, _ref_size_cap, _ref_spec

# ===== P2 迁移：CLI 旗标编译（cliflags/quantflags）与超分 spec 解析（upspec）已迁至 core/ =====
from jeekvision.core.cliflags import (
    parse_extra_cli_args,
    append_preview_flag,
    with_ram_budget,
    host_ram_headroom_failed,
    append_compat_engine_flags,
    _format_cmd_display,
)
from jeekvision.core.quantflags import (
    select_quant_and_lora_flags,
    _GUARDED_CLI_FLAGS,
    _audit_extra_cli_args,
)
from jeekvision.core.upspec import (
    resolve_chain_upscaler_spec,
    _LATENT_UPSCALER_DEFAULT,
    _LATENT_UPSCALER_AUTO_CANDIDATES,
    resolve_latent_upscale_spec,
    apply_video_latent_two_stage,
    build_upscale_spec,
    build_latent_upscale_spec,
)















# pip 镜像兜底列表（对应 env_fix.PIP_MIRRORS）：国内多源轮询，最后回官方 PyPI。
PIP_MIRRORS: tuple[tuple[str, list[str]], ...] = (
    ("清华镜像", ["-i", "https://pypi.tuna.tsinghua.edu.cn/simple"]),
    ("阿里云镜像", ["-i", "https://mirrors.aliyun.com/pypi/simple/"]),
    ("华为云镜像", ["-i", "https://repo.huaweicloud.com/repository/pypi/simple/"]),
    ("中科大镜像", ["-i", "https://pypi.mirrors.ustc.edu.cn/simple/"]),
    ("豆瓣镜像", ["-i", "https://pypi.doubanio.com/simple/"]),
    ("官方源", []),
)






































REQUIRED_CUDA_DLLS = ("cudart64_12.dll", "cublas64_12.dll", "cublasLt64_12.dll")  # 仅兼容旧引用












def _invalidate_gpu_caches() -> None:
    with _DOCTOR_CACHE_LOCK:
        _DOCTOR_CACHE["ts"] = 0.0
        _DOCTOR_CACHE["data"] = None
    with _GPU_LIST_CACHE_LOCK:
        _GPU_LIST_CACHE["ts"] = 0.0
        _GPU_LIST_CACHE["gpus"] = None




























def inspect_nvidia_driver(device: int | None = None) -> dict[str, Any]:
    res: dict[str, Any] = {
        "has_gpu": False,
        "gpu_name": "",
        "driver_version": "",
        "vram_total_gb": 0.0,
        "gpu_count": 0,
        "driver_ok": True,
        "driver_warn": "",
        "message": "待检测",
    }
    if os.name != "nt":
        return res
    if not _find_nvidia_smi():
        res["driver_ok"] = False
        res["message"] = "未检测到 NVIDIA 显卡驱动（请先安装 NVIDIA 官方驱动 572+）"
        return res
    try:
        gpus = enumerate_nvidia_gpus()
        res["gpu_count"] = len(gpus)
        if gpus:
            idx = get_active_gpu_device(gpus=gpus) if device is None else max(0, min(len(gpus) - 1, int(device)))
            g = gpus[idx]
            res["has_gpu"] = True
            res["gpu_name"] = g["name"]
            res["driver_version"] = g.get("driver_version", "")
            res["vram_total_gb"] = g["vram_total_gb"]
            ver_str = res["driver_version"]
            if ver_str and ver_str.split(".")[0].isdigit():
                major = int(ver_str.split(".")[0])
                if major < 570:
                    res["driver_ok"] = False
                    res["driver_warn"] = f"当前驱动 {ver_str} 低于 CUDA 12.8 要求，请升级至 NVIDIA 572+ 驱动"
                    res["message"] = res["driver_warn"]
                elif major < 572:
                    res["driver_ok"] = True
                    res["driver_warn"] = f"当前驱动 {ver_str} 建议升级至 572+ 以获得完整 CUDA 12.8 支持"
                    res["message"] = f"{g['name']} ({g['vram_total_gb']:.0f}GB) · 驱动 {ver_str}"
                else:
                    res["driver_ok"] = True
                    res["message"] = f"{g['name']} ({g['vram_total_gb']:.0f}GB) · 驱动 {ver_str}"
            else:
                res["message"] = f"{g['name']} ({g['vram_total_gb']:.0f}GB)"
    except Exception as exc:
        res["message"] = f"驱动读取提示: {exc}"
    return res






























































@asynccontextmanager
async def _app_lifespan(app):
    """静默浏览器取消悬停预览时主动断开连接产生的无害异常。

    Windows 的 Proactor 事件循环把这类断开上报为 ConnectionResetError，
    默认处理器会当作未捕获异常打到控制台。这里只静默这一类，其余照常输出。
    """
    loop = asyncio.get_running_loop()
    parent = loop.get_exception_handler()

    def _handle(loop, context):
        exc = context.get("exception")
        if isinstance(exc, (ConnectionResetError, BrokenPipeError, ConnectionAbortedError)):
            return
        if parent is not None:
            parent(loop, context)
        else:
            loop.default_exception_handler(context)

    loop.set_exception_handler(_handle)
    # 启动即创建主模型目录（models_dir / model_dirs[0]），避免模型管理页把主目录显示成「不存在」。
    try:
        _cfg = load_config()
        _dirs = [str(p) for p in (_cfg.get("model_dirs") or [_cfg.get("models_dir") or DEFAULT_MODEL_DIR]) if str(p).strip()]
        _primary = Path(_dirs[0] if _dirs else str(DEFAULT_MODEL_DIR))
        _primary.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass
    yield
    # 应用关闭：停掉常驻 serve，避免子进程残留占用显存/内存。
    try:
        mgr = serve_client.get_serve_manager()
        if mgr:
            mgr.stop()
    except Exception:
        pass


app = FastAPI(title="吉客视界", version=APP_VERSION, lifespan=_app_lifespan)


@app.middleware("http")
async def _no_cache_web_assets(request, call_next):
    fv = request.headers.get("x-jeekvision-frontend-version", "").strip()
    if fv:
        state._LAST_FRONTEND_VERSION = fv[:64]
    response = await call_next(request)
    path = request.url.path
    if path == "/" or path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
        response.headers["Pragma"] = "no-cache"
    return response


app.mount("/outputs", StaticFiles(directory=str(OUTPUT_DIR)), name="outputs")
app.mount("/cache", StaticFiles(directory=str(CACHE_DIR)), name="cache")
app.mount("/static", StaticFiles(directory=str(PACKAGE_DIR / "web")), name="static")













# 加速/蒸馏 LoRA 的文件名特征（含 4step/8step turbo）。用于红线拦截：
# 凡是走蒸馏步数的加速 LoRA，都不允许挂在原生 H3-Image（内置 6 步 PDD）上。
# 注意：不把裸 "turbo" 当特征——Z-Image-Turbo 等风格 LoRA 名字里也有 turbo。
# 加速 LoRA 必带 4step/8step，或家族已是 lightx2v/pika，或 turbo 与 h3/fl2v/ref2v 同现。





# 特殊玩法专用模型/适配器跨模式使用：只做友好提醒，允许用户尝试，绝不阻断生成。









# ==============================================================================
# Native Upscaler (RelayVSR / SeedVR2) — standalone upscale task
# ==============================================================================






# ==============================================================================
# Core Routes: Status, Tasks, Logs, Recipes, Settings
# ==============================================================================
@app.get("/", response_class=HTMLResponse)
def index_page() -> FileResponse:
    return FileResponse(
        PACKAGE_DIR / "web" / "index.html",
        headers={"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache"},
    )


@app.get("/api/status")
def api_status() -> dict[str, Any]:
    cfg = load_config()
    models_path = Path(cfg["models_dir"]) if cfg.get("models_dir") else None
    cuda_info = check_cuda_runtime_details()
    gpus = enumerate_nvidia_gpus()
    active_dev = get_active_gpu_device(cfg, gpus=gpus)
    drv_info = inspect_nvidia_driver(device=active_dev)
    ffmpeg_path = find_tool("ffmpeg")
    ffprobe_path = find_tool("ffprobe")
    doctor = get_cached_doctor(cfg.get("models_dir", ""), max_age=8.0, device=active_dev)
    all_dirs = [str(p) for p in (cfg.get("model_dirs") or [cfg.get("models_dir", "")])]
    scan = _merge_model_scans(all_dirs, gpu_cc=doctor.get("gpu_cc", 0))
    # Local single-user app: echo the saved key so the settings form can refill it on next open.
    safe_cfg = dict(cfg)
    safe_cfg["gpu_device"] = active_dev
    safe_cfg["has_llm_key"] = bool((cfg.get("llm_api_key") or "").strip())
    safe_cfg["llm_api_key"] = (cfg.get("llm_api_key") or "").strip()
    return {
        "version": APP_VERSION,
        "config": safe_cfg,
        "llm_enabled": _llm_configured(cfg),
        "video_size_map": VIDEO_SIZE_MAP,
        "image_size_map": {f"{a}|{m}": sz for (a, m), sz in IMAGE_SIZE_MAP.items()},
        "env": {
            "root_dir": str(ROOT_DIR),
            "spill_default_dir": str(DEFAULT_SPILL_DIR),
            "cpu_name": sysmon.cpu_name(),
            "cpu_cores": os.cpu_count() or 0,
            "ram_total_gb": doctor["ram_total_gb"],
            "ram_avail_gb": doctor["ram_avail_gb"],
            "commit_total_gb": doctor["commit_total_gb"],
            "commit_avail_gb": doctor["commit_avail_gb"],
            "pagefile_gb": doctor["pagefile_gb"],
            "tela_exe_ok": state.TELA_EXE.is_file(),
            "cublas_ok": cuda_info["ok"],
            "cuda_missing_dlls": cuda_info["missing_dlls"],
            "driver": drv_info,
            "gpus": gpus,
            "active_gpu_device": active_dev,
            "cuda_visible_devices": os.environ.get("CUDA_VISIBLE_DEVICES", "").strip(),
            "ffmpeg_ok": bool(ffmpeg_path and ffprobe_path),
            "ffmpeg_path": ffmpeg_path,
            "doctor": doctor,
            "vram_presets": compute_vram_budget_presets(
                float(doctor.get("vram_total_gb") or 0.0),
                float(doctor.get("vram_free_gb") or 0.0),
            ),
            "drives": list_windows_drives(),
        },
        "models": scan,
        "update": _build_update_local_meta(cfg, doctor),
        "task": {
            "running": TASKS.running,
            "task_type": TASKS.task_type,
            "title": TASKS.title,
            "progress_text": TASKS.progress_text,
            "progress_pct": TASKS.effective_progress_pct(),
            "elapsed_sec": TASKS.live_elapsed()[0],
            "elapsed_text": TASKS.live_elapsed()[1],
            "phase_label": TASKS.phase_elapsed()[0],
            "phase_elapsed_text": TASKS.phase_elapsed()[1],
            "last_error": TASKS.last_error,
            "last_result": TASKS.last_result,
            "run_meta": TASKS.run_meta,
        },
    }






@app.get("/api/task")
def api_task_state() -> dict[str, Any]:
    elapsed_sec, elapsed_text = TASKS.live_elapsed()
    phase_label, phase_elapsed_text = TASKS.phase_elapsed()
    return {
        "running": TASKS.running,
        "run_seq": TASKS.run_seq,
        "task_type": TASKS.task_type,
        "title": TASKS.title,
        "progress_text": TASKS.progress_text,
        "progress_pct": TASKS.effective_progress_pct(),
        "elapsed_sec": elapsed_sec,
        "elapsed_text": elapsed_text,
        "phase_label": phase_label,
        "phase_elapsed_text": phase_elapsed_text,
        "last_error": TASKS.last_error,
        "last_result": TASKS.last_result,
        "run_meta": TASKS.run_meta,
    }


@app.post("/api/task/cancel")
def api_task_cancel() -> dict[str, Any]:
    TASKS.cancel()
    return {"ok": True}


@app.get("/api/logs/full")
def api_logs_full() -> dict[str, Any]:
    return {"lines": list(TASKS.history), "log_file": str(DEBUG_LOG_FILE)}


@app.get("/api/logs/dir")
def api_logs_dir() -> dict[str, Any]:
    """List persisted per-run logs (newest first) for in-app inspection."""
    _ensure_run_log_dir()
    files: list[dict[str, Any]] = []
    try:
        for p in sorted(RUN_LOG_DIR.glob("*.log"), key=lambda x: x.stat().st_mtime, reverse=True):
            st = p.stat()
            files.append({
                "name": p.name,
                "size": st.st_size,
                "mtime": datetime.datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds"),
            })
    except OSError:
        pass
    return {
        "dir": str(RUN_LOG_DIR),
        "latest": str(TASKS.current_run_log) if TASKS.current_run_log else "",
        "files": files,
    }


@app.get("/api/logs/file")
def api_logs_file(name: str) -> dict[str, Any]:
    """Read one persisted run log by basename (no path traversal)."""
    safe = Path(name).name
    if not safe or safe != name or not safe.endswith(".log"):
        raise HTTPException(status_code=400, detail="无效日志文件名")
    target = RUN_LOG_DIR / safe
    if not target.is_file():
        raise HTTPException(status_code=404, detail="日志文件不存在")
    try:
        content = target.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"读取日志失败：{exc}")
    return {"name": safe, "content": content}


@app.post("/api/logs/open")
def api_logs_open() -> dict[str, Any]:
    """Open the log directory in the OS file explorer."""
    _ensure_run_log_dir()
    try:
        if os.name == "nt":
            subprocess.Popen(["explorer", str(RUN_LOG_DIR)])
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(RUN_LOG_DIR)])
        else:
            subprocess.Popen(["xdg-open", str(RUN_LOG_DIR)])
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"打开日志目录失败：{exc}")
    return {"ok": True, "dir": str(RUN_LOG_DIR)}




@app.post("/api/logs/delete")
def api_logs_delete(req: DeleteLogsReq) -> dict[str, Any]:
    """删除归档运行日志：单条 / 一周前 / 全部。正在写入的当前日志会被跳过。"""
    mode = (req.mode or "single").strip().lower()
    if mode not in ("single", "old", "all"):
        raise HTTPException(status_code=400, detail="无效的删除模式")
    cutoff = time.time() - 7 * 24 * 3600

    targets: list[Path] = []
    if mode == "single":
        name = (req.name or "").strip()
        safe = Path(name).name
        if not safe or safe != name or not safe.endswith(".log"):
            raise HTTPException(status_code=400, detail="无效的日志文件名")
        candidate = RUN_LOG_DIR / safe
        if not candidate.is_file():
            raise HTTPException(status_code=404, detail="日志文件不存在")
        targets = [candidate]
    else:
        try:
            for p in RUN_LOG_DIR.glob("*.log"):
                if not p.is_file():
                    continue
                if mode == "old" and p.stat().st_mtime >= cutoff:
                    continue
                targets.append(p)
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"扫描日志失败：{exc}")

    current = TASKS.current_run_log.resolve() if TASKS.current_run_log else None
    deleted: list[str] = []
    skipped: list[str] = []
    freed = 0
    for p in targets:
        # 正在写入的日志跳过，避免删文件后写出错（Windows 上被占用也会失败）。
        if current is not None:
            try:
                if p.resolve() == current:
                    skipped.append(p.name)
                    continue
            except OSError:
                pass
        try:
            freed += p.stat().st_size
            p.unlink()
            deleted.append(p.name)
        except OSError:
            skipped.append(p.name)
    return {"ok": True, "deleted": deleted, "skipped": skipped, "freed_bytes": freed}


@app.get("/api/logs/stream")
async def api_logs_stream() -> StreamingResponse:
    q: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=500)
    # Replay only the latest 450 log lines so live HUD frames/status are never evicted by queue.Full
    for old_line in list(TASKS.history)[-450:]:
        try:
            q.put_nowait({"line": old_line})
        except queue.Full:
            break
    if TASKS.hud_lines:
        try:
            q.put_nowait({"hud_lines": list(TASKS.hud_lines)})
        except queue.Full:
            pass
    if TASKS.hud_status:
        try:
            q.put_nowait({"hud_status": TASKS.hud_status})
        except queue.Full:
            pass
    if TASKS.run_meta:
        try:
            q.put_nowait({"run_meta": TASKS.run_meta})
        except queue.Full:
            pass
    TASKS.subscribers.append(q)

    async def event_gen():
        try:
            while True:
                try:
                    ev = q.get_nowait()
                    yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
                except queue.Empty:
                    yield ": ping\n\n"
                    await asyncio.sleep(0.15)
        finally:
            if q in TASKS.subscribers:
                TASKS.subscribers.remove(q)

    return StreamingResponse(event_gen(), media_type="text/event-stream")








































def _resolve_comfy_models_dir(raw_path: str) -> Path:
    p = Path(raw_path.strip().strip('"'))
    if (p / "diffusion_models").is_dir() or (p / "vae").is_dir() or p.name.lower() == "models":
        return p
    if (p / "models").is_dir():
        return p / "models"
    if (p / "ComfyUI" / "models").is_dir():
        return p / "ComfyUI" / "models"
    return p






























def _engine_download_urls(variant: str) -> tuple[str, str]:
    """返回 (直链, 加速链)。variant: cu134 | cu12 | sm75；sm75 为网盘分享页链接（两值相同）。"""
    v = variant if variant in ("cu134", "cu12", "sm75") else "cu134"
    if v == "sm75":
        return TELA_SM75_URL, TELA_SM75_URL
    direct = TELA_CU12_ZIP if v == "cu12" else TELA_LATEST_ZIP
    proxy = TELA_PROXY_ZIP if v == "cu134" else "https://gh-proxy.com/" + direct
    return direct, proxy


def _engine_download_all_urls(variant: str) -> list[str]:
    """生成全部下载源（4 个国内加速镜像 + GitHub 直连），供下载前并行测速选最快。
    sm75 为网盘分享页链接，加速前缀拼接无意义，只返回网盘链接本身。"""
    direct, _proxy = _engine_download_urls(variant)
    if variant == "sm75":
        return [direct]
    urls = [prefix + direct for prefix in GH_PROXY_PREFIXES]
    urls.append(direct)  # 直连兜底
    return [effective_download_url(u) for u in urls]


















































# ==============================================================================
# 吉客视界 Self-Updater & Compatible Tela Engine Metadata
# ==============================================================================
def _build_update_local_meta(cfg: dict[str, Any], doctor: dict[str, Any] | None = None) -> dict[str, Any]:
    paths = get_update_paths(ROOT_DIR)
    cached = load_cached_check(ROOT_DIR, max_age_sec=0)
    last_res = read_last_result(ROOT_DIR)
    unseen_res = last_res if (last_res and not last_res.get("seen")) else None
    git_managed = is_git_repo(ROOT_DIR)
    supervised = os.environ.get("TELA_SUPERVISED") == "1"
    pending_apply = paths["pending_file"].is_file()
    local_tela = (doctor or {}).get("tela_version") if isinstance(doctor, dict) else get_tela_version()
    tela_exists = (doctor or {}).get("tela_exists") if isinstance(doctor, dict) else state.TELA_EXE.is_file()
    min_tela = (
        str(cached.get("min_tela_version") or RECOMMENDED_TELA_VERSION)
        if (cached and cached.get("update_available"))
        else RECOMMENDED_TELA_VERSION
    )
    best_tela = (
        str(cached.get("best_tela_version") or BEST_TELA_VERSION)
        if (cached and cached.get("update_available"))
        else BEST_TELA_VERSION
    )
    tela_compat = evaluate_tela_compatibility(
        str(local_tela or ""),
        bool(tela_exists),
        min_tela_version=min_tela,
        best_tela_version=best_tela,
    )
    # 本版程序开发时实际使用的引擎版本，固定值，不随 release notes 覆盖。
    tela_compat["dev_version"] = BEST_TELA_VERSION
    return {
        "current_version": APP_VERSION,
        "git_managed": git_managed,
        "supervised": supervised,
        "pending_apply": pending_apply,
        "auto_check_update": cfg.get("auto_check_update", True) is not False,
        "update_mirror": cfg.get("update_mirror", ""),
        "skipped_update_version": cfg.get("skipped_update_version", ""),
        "backups": list_backups(ROOT_DIR),
        "unseen_result": unseen_res,
        "tela_compat": tela_compat,
        "releases_url": GITHUB_RELEASES_URL,
        "tela_releases_url": TELA_RELEASES_URL,
    }


def _enrich_update_check_response(
    raw: dict[str, Any],
    cfg: dict[str, Any],
) -> dict[str, Any]:
    res = dict(raw)
    git_managed = is_git_repo(ROOT_DIR)
    supervised = os.environ.get("TELA_SUPERVISED") == "1"
    skipped_ver = str(cfg.get("skipped_update_version") or "").strip().lstrip("vV")
    latest_ver = str(res.get("latest_version") or "").strip().lstrip("vV")
    update_avail = bool(res.get("update_available"))
    has_sha = bool(res.get("has_verified_sha256"))
    has_asset = bool(res.get("asset_url"))

    local_tela = get_tela_version()
    tela_exists = state.TELA_EXE.is_file()
    min_tela = str(res.get("min_tela_version") or RECOMMENDED_TELA_VERSION)
    best_tela = str(res.get("best_tela_version") or BEST_TELA_VERSION)
    if not update_avail:
        min_tela = RECOMMENDED_TELA_VERSION
        best_tela = BEST_TELA_VERSION

    res["current_version"] = APP_VERSION
    res["git_managed"] = git_managed
    res["supervised"] = supervised
    res["skipped"] = bool(update_avail and skipped_ver and latest_ver == skipped_ver)
    res["can_self_update"] = bool(update_avail and not git_managed and has_sha and has_asset)
    if update_avail and git_managed:
        res["block_reason"] = "检测到当前目录为 Git 仓库，请使用 git pull 更新，避免覆盖本地代码库。"
    elif update_avail and not has_asset:
        res["block_reason"] = "该版本未附带标准 Release 压缩包，请前往 GitHub Releases 手动下载。"
    elif update_avail and not has_sha:
        res["block_reason"] = "缺少官方 SHA-256 校验值，已拒绝自动覆盖，请前往 GitHub Releases 手动核对下载。"
    else:
        res["block_reason"] = ""
    res["pending_apply"] = get_update_paths(ROOT_DIR)["pending_file"].is_file()
    res["backups"] = list_backups(ROOT_DIR)
    res["tela_compat"] = evaluate_tela_compatibility(
        local_tela,
        tela_exists,
        min_tela_version=min_tela,
        best_tela_version=best_tela,
    )
    res["tela_compat"]["dev_version"] = BEST_TELA_VERSION
    return res






def _worker_prepare_update(mirror_override: str | None) -> dict[str, Any]:
    if is_git_repo(ROOT_DIR):
        raise RuntimeError("检测到当前目录为 Git 仓库，请使用 git pull 更新，避免覆盖本地代码库。")

    cfg = load_config()
    mirror = normalize_update_mirror(
        mirror_override if mirror_override is not None else str(cfg.get("update_mirror") or "")
    )
    # 更新进度分阶段：核对 1% → 下载 5~80% → 校验 83% → 备份 88% → 解压 94% → 就绪 100%。
    # 供前端「居中悬浮下载安装进度窗」读取真实百分比。
    TASKS.progress_pct = 1.0
    TASKS.log("→ 正在核对 GitHub 最新正式版元数据与官方 SHA-256 校验值...")
    info = check_remote_release(
        current_version=APP_VERSION,
        default_min_tela=RECOMMENDED_TELA_VERSION,
        default_best_tela=BEST_TELA_VERSION,
        mirror=mirror,
        timeout=12.0,
    )
    if not info.get("ok"):
        # 安装阶段二次核对偶发 TLS 中断时，回退复用「立即检查」刚拿到的缓存结果。
        # 该缓存含 GitHub 官方 SHA-256，且 6 小时内有效；校验仍在下方强制执行，安全不降级。
        cached = load_cached_check(ROOT_DIR)
        can_reuse = bool(
            cached and cached.get("ok")
            and cached.get("current_version") == APP_VERSION
            and cached.get("update_available")
            and cached.get("asset_url")
            and re.fullmatch(r"[0-9a-f]{64}", str(cached.get("expected_sha256") or ""))
        )
        if can_reuse:
            TASKS.log("  ⚠ 实时核对失败，改用刚才检查到的版本信息（含官方 SHA-256），继续下载。")
            info = cached
        else:
            raise RuntimeError(info.get("error") or "暂时无法连接 GitHub 获取更新信息。")
    if not info.get("update_available"):
        TASKS.log(f"✓ 当前已是最新版本 v{APP_VERSION}，无需更新。")
        TASKS.progress_pct = 100.0
        return {
            "kind": "update",
            "ready_to_restart": False,
            "already_latest": True,
            "from_version": APP_VERSION,
            "to_version": info.get("latest_version") or APP_VERSION,
        }
    if not info.get("asset_url") or not info.get("asset_name"):
        raise RuntimeError("最新版本缺少标准 Release 压缩包，请前往 GitHub 手动下载。")
    if not info.get("has_verified_sha256"):
        raise RuntimeError("缺少官方 SHA-256 校验值，已拒绝自动覆盖，请前往 GitHub Releases 手动核对下载。")

    latest_ver = str(info["latest_version"])
    expected_sha = str(info["expected_sha256"])
    paths = get_update_paths(ROOT_DIR)
    archive_path = paths["updates_dir"] / Path(str(info["asset_name"])).name

    def _update_download_progress(pct: int) -> None:
        # 下载映射到 5~80%，给后续校验/备份/解压留出行程。
        TASKS.progress_pct = 5.0 + (max(0, min(100, pct)) / 100.0) * 75.0

    download_release_archive(
        str(info["asset_url"]),
        archive_path,
        mirror=mirror,
        log_cb=TASKS.log,
        cancel_cb=lambda: TASKS.cancel_flag,
        progress_cb=_update_download_progress,
    )

    TASKS.progress_pct = 83.0
    TASKS.log(f"→ 正在校验压缩包 SHA-256 与白名单路径安全 ({expected_sha[:12]}…)...")
    validate_update_archive(archive_path, expected_sha256=expected_sha, require_core_files=True)
    TASKS.log("  ✓ SHA-256 与白名单路径校验通过！")

    TASKS.progress_pct = 88.0
    TASKS.log(f"→ 正在备份当前版本 v{APP_VERSION}（不触碰配置文件、模型与输出作品）...")
    backup_zip = create_backup(ROOT_DIR, APP_VERSION)
    TASKS.log(f"  ✓ 旧版备份已保存：{backup_zip.name}")

    TASKS.progress_pct = 94.0
    TASKS.log("→ 正在安全解压到更新暂存区...")
    pending = stage_archive_for_apply(
        ROOT_DIR,
        archive_path,
        action="apply_update",
        from_version=APP_VERSION,
        to_version=latest_ver,
        backup_zip=backup_zip,
        expected_sha256=expected_sha,
    )
    TASKS.progress_pct = 99.0
    TASKS.log(f"✓ 更新包 v{latest_ver} 已校验并准备就绪，即将安全重启应用更新...")
    return {
        "kind": "update",
        "ready_to_restart": True,
        "from_version": APP_VERSION,
        "to_version": latest_ver,
        "backup_name": backup_zip.name,
        "file_count": pending["file_count"],
        "requirements_changed": pending["requirements_changed"],
        "supervised": os.environ.get("TELA_SUPERVISED") == "1",
    }






def _schedule_server_exit(exit_code: int, delay_sec: float = 0.35, close_window: bool = False) -> None:
    state._EXIT_CODE_OVERRIDE = int(exit_code)

    def _trigger() -> None:
        time.sleep(delay_sec)
        if close_window:
            # 更新重启：精确关闭本程序的前端窗口，重启后由 supervisor 重新拉起。
            # 放在响应返回之后执行，前端已拿到「正在重启」确认。
            try:
                _close_app_window()
            except Exception:
                pass
        srv = state._UVICORN_SERVER
        if srv is not None:
            srv.should_exit = True
            time.sleep(5.0)
        try:
            sys.stdout.flush()
            sys.stderr.flush()
        except Exception:
            pass
        os._exit(int(exit_code))

    threading.Thread(target=_trigger, daemon=True).start()














# ==============================================================================
# Environment Auto-Fixers (Official CUDA 12 pip/PATH + Portable FFmpeg)
# ==============================================================================
def _local_ai_search_roots() -> list[Path]:
    roots: list[Path] = []
    for p in (
        os.environ.get("CONDA_PREFIX", ""),
        str(Path(sys.executable).resolve().parent),
        r"C:\AIGC",
        r"D:\AIGC",
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs"),
        os.path.join(os.environ.get("USERPROFILE", ""), "anaconda3"),
        os.path.join(os.environ.get("USERPROFILE", ""), "miniconda3"),
        r"C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA",
    ):
        if p and Path(p).is_dir():
            roots.append(Path(p))
    return roots


def _try_borrow_ffmpeg_from_paths(extra_roots: list[Path]) -> bool:
    if os.name != "nt":
        return bool(find_tool("ffmpeg") and find_tool("ffprobe"))
    for tool_stem in ("ffmpeg", "ffprobe"):
        if not find_tool(tool_stem):
            exe = f"{tool_stem}.exe"
            for r in extra_roots:
                if r and r.is_dir():
                    try:
                        found_exes = list(r.rglob(exe))
                    except OSError:
                        found_exes = []
                    if found_exes:
                        shutil.copy2(str(found_exes[0]), str(RUNTIME_DIR / exe))
                        break
    return bool(find_tool("ffmpeg") and find_tool("ffprobe"))


def _worker_fix_cublas() -> dict[str, Any]:
    details = check_cuda_runtime_details()
    if details["ok"]:
        TASKS.log("✓ CUDA 核心运行库 (cudart / cublas / cublasLt) 已就绪！")
        return {"ok": True, "source": "already_installed"}

    missing = details["missing_dlls"]
    pkgs: list[str] = []
    if "cudart64_12.dll" in missing:
        pkgs.append("nvidia-cuda-runtime-cu12")
    if "cublas64_12.dll" in missing or "cublasLt64_12.dll" in missing:
        pkgs.append("nvidia-cublas-cu12")

    TASKS.log(f"⬇ 正在通过 pip 安装 NVIDIA 官方 CUDA 运行库包 ({', '.join(pkgs)})...")
    rc = 1
    for label, extra in PIP_MIRRORS:
        TASKS.log(f"→ 通过{label}安装 CUDA 运行库...")
        rc = TASKS.run_cmd([
            sys.executable, "-m", "pip", "install", "--only-binary=:all:",
            *pkgs, *extra, "--retries", "1", "--timeout", "12",
        ])
        if rc == 0:
            break
    if rc != 0:
        raise RuntimeError("自动安装 CUDA 运行库失败：所有镜像源均不可用，请检查网络连接或手动安装 NVIDIA CUDA Toolkit。")

    importlib.invalidate_caches()
    injected = inject_nvidia_cuda_paths()
    if not check_cuda_runtime_details()["ok"]:
        raise RuntimeError("安装已完成但仍未检测到 CUDA 运行库 DLL，请重启程序后重试。")

    TASKS.log(f"✓ CUDA 运行库已就位：{', '.join(str(p) for p in injected)}")
    return {"ok": True, "packages": pkgs, "paths": [str(p) for p in injected]}




# ffmpeg 必须用带 libx264 的构建：tela 封装视频时固定调用 libx264，
# 而旧镜像 lj1995 那版编译时用了 --disable-libx264，会报 Unknown encoder 后管道破裂。
# 按序尝试：先国内 hf-mirror（单 exe，快），再 GitHub 镜像，最后官方原版兜底
# （gyan.dev 是 ffmpeg.org 官方推荐的 Windows 构建，zip 内含 ffmpeg/ffprobe，带 libx264）。
# .zip 结尾的源会自动解压并提取目标 exe。
FFMPEG_SOURCES: dict[str, tuple[str, ...]] = {
    "ffmpeg": (
        "https://hf-mirror.com/nekohacker591/ffmpeg-host/resolve/main/ffmpeg.exe",
        "https://hf-mirror.com/lj1995/VoiceConversionWebUI/resolve/main/ffmpeg.exe",
        "https://github.com/YT-DLP-WIN-BUILD/yt-dlp-win-build/releases/latest/download/ffmpeg.exe",
        "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip",
    ),
    "ffprobe": (
        "https://hf-mirror.com/lj1995/VoiceConversionWebUI/resolve/main/ffprobe.exe",
        "https://github.com/YT-DLP-WIN-BUILD/yt-dlp-win-build/releases/latest/download/ffprobe.exe",
        "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip",
    ),
}

# 下载日志：中文/英文一比一，含动态数据的部分只翻固定措辞。
_DL_MSG = {
    "try": ("→ 尝试源 {i}/{n}：{src}", "→ Trying source {i}/{n}: {src}"),
    "no_x264": ("  ⚠ 该源 ffmpeg 不含 libx264，尝试下一个：{src}", "  ⚠ This ffmpeg lacks libx264, trying next: {src}"),
    "placed": ("  ✓ 组件已就位：{dst}", "  ✓ Component ready: {dst}"),
    "progress": ("  → 正在下载 {label}: {done} MB / {total} MB", "  → Downloading {label}: {done} MB / {total} MB"),
    "progress_unknown": ("  → 正在下载 {label}: {done} MB", "  → Downloading {label}: {done} MB"),
    "zip_extract": ("  → 从压缩包提取 {label}…", "  → Extracting {label} from archive..."),
    "http_fail": ("  ⚠ 镜像直连提示 ({label}): {exc}", "  ⚠ Mirror connection note ({label}): {exc}"),
}


def _dl_log(log_fn, key: str, *, level: str = "INFO", **kw) -> None:
    """统一写下载日志：有 env_fix.log 就传 (中文,English) 二元组，否则落 TASKS 中文。"""
    zh_tpl, en_tpl = _DL_MSG[key]
    pair = (zh_tpl.format(**kw), en_tpl.format(**kw))
    if log_fn is not None:
        log_fn(pair, level)
    else:
        TASKS.log(pair[0])




def _download_with_fallback(stem: str, *, force: bool = False,
                            log_fn=None, progress_fn=None, cancel_cb=None) -> bool:
    """按 FFMPEG_SOURCES 顺序下载某个组件；ffmpeg 下载后校验 libx264。

    force=True 时即使本地已存在也重新下载（用于替换无 x264 的旧 ffmpeg）。
    log_fn(msg_pair|str, level) 与 progress_fn(file, done, total, speed) 由环境补齐注入，
    让下载过程与进度出现在环境日志里；不传则沿用 TASKS 默认。
    cancel_cb 由环境补齐注入 env_fix.is_cancelled，点停止时立即中断下载循环。
    """
    dst = RUNTIME_DIR / f"{stem}.exe"
    urls = FFMPEG_SOURCES.get(stem, ())
    for idx, url in enumerate(urls, 1):
        if cancel_cb and cancel_cb():
            return False
        if not force and find_tool(stem):
            return True
        _dl_log(log_fn, "try", i=idx, n=len(urls), src=url.split("/")[2])
        if progress_fn:
            progress_fn(f"{stem}.exe", 0, 0, 0.0)
        if _download_file_stream(url, dst, f"{stem}.exe", log_fn=log_fn,
                                 progress_fn=progress_fn, cancel_cb=cancel_cb):
            if stem == "ffmpeg" and not ffmpeg_has_libx264(str(dst)):
                _dl_log(log_fn, "no_x264", src=url.split("/")[2])
                dst.unlink(missing_ok=True)
                continue
            _dl_log(log_fn, "placed", dst=str(dst))
            return True
    return bool(find_tool(stem) and (stem != "ffmpeg" or ffmpeg_has_libx264(find_tool(stem))))


def _extract_from_zip(zip_path: Path, member_name: str, dst: Path, log_fn=None) -> bool:
    """从官方原版 zip 中提取目标 exe（递归匹配文件名），写入 dst。"""
    import zipfile
    try:
        with zipfile.ZipFile(zip_path) as zf:
            match = next((n for n in zf.namelist()
                          if n.lower().endswith("/" + member_name.lower())
                          or n.lower() == member_name.lower()
                          or n.lower().endswith("\\" + member_name.lower())), None)
            if not match:
                return False
            data = zf.read(match)
            if len(data) < 10 * 1024 * 1024:
                return False
            dst.parent.mkdir(parents=True, exist_ok=True)
            if dst.exists():
                dst.unlink()
            dst.write_bytes(data)
            return True
    except Exception as exc:
        _dl_log(log_fn, "http_fail", label=member_name, exc=exc)
        return False


def _download_file_stream(url: str, dst: Path, label: str,
                          log_fn=None, progress_fn=None, cancel_cb=None) -> bool:
    is_zip = url.lower().split("?")[0].endswith(".zip")
    tmp = dst.with_suffix(".zip.part" if is_zip else ".exe.part")
    cancelled = cancel_cb if cancel_cb else (lambda: TASKS.cancel_flag)
    try:
        with requests.get(url, stream=True, timeout=30) as resp:
            # 暴露给 env_fix.stop()：点停止时立即 close() 让阻塞的 iter_content 马上返回。
            try:
                import env_fix as _ef
                _ef.ACTIVE["resp"] = resp
            except Exception:
                pass
            if not resp.ok:
                return False
            total_bytes = int(resp.headers.get("content-length") or 0)
            done_bytes = 0
            last_report_mb = -5
            started = time.time()
            with open(tmp, "wb") as f:
                for chunk in resp.iter_content(chunk_size=1024 * 512):
                    if cancelled():
                        raise RuntimeError("任务已取消")
                    if not chunk:
                        continue
                    f.write(chunk)
                    done_bytes += len(chunk)
                    done_mb = int(done_bytes / (1024 * 1024))
                    elapsed = max(0.001, time.time() - started)
                    speed = (done_bytes / elapsed) / (1024 * 1024)
                    if progress_fn:
                        progress_fn(label, done_bytes, total_bytes, speed)
                    if done_mb - last_report_mb >= 10:
                        last_report_mb = done_mb
                        if total_bytes > 0:
                            _dl_log(log_fn, "progress", label=label, done=done_mb,
                                    total=total_bytes // (1024 * 1024))
                        else:
                            _dl_log(log_fn, "progress_unknown", label=label, done=done_mb)
        if is_zip:
            if tmp.is_file() and tmp.stat().st_size > 10 * 1024 * 1024:
                _dl_log(log_fn, "zip_extract", label=label)
                return _extract_from_zip(tmp, label, dst, log_fn=log_fn)
            return False
        if tmp.is_file() and tmp.stat().st_size > 10 * 1024 * 1024:
            if dst.exists():
                dst.unlink()
            tmp.replace(dst)
            return True
    except RuntimeError:
        # 取消（含点停止）走这里：静默删除半截文件，不记镜像错误日志。
        raise
    except Exception as exc:
        if not cancelled():
            _dl_log(log_fn, "http_fail", label=label, exc=exc)
    finally:
        # 立即清掉 env_fix 的 resp 引用，避免 stop() 误关已结束的连接。
        try:
            import env_fix as _ef
            if _ef.ACTIVE.get("resp") is not None:
                _ef.ACTIVE["resp"] = None
        except Exception:
            pass
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass
    return False


def _worker_fix_ffmpeg() -> dict[str, Any]:
    ffmpeg_path = find_tool("ffmpeg")
    if ffmpeg_path and ffmpeg_has_libx264(ffmpeg_path) and find_tool("ffprobe"):
        TASKS.log("✓ FFmpeg 与 FFprobe 音视频组件已就绪！")
        return {"ok": True}

    # 本机有 ffmpeg 但缺 libx264 时不能放行（tela 封装会失败），继续走下载替换。
    if not ffmpeg_path and _try_borrow_ffmpeg_from_paths(_local_ai_search_roots()):
        ffmpeg_path = find_tool("ffmpeg")
        if ffmpeg_path and ffmpeg_has_libx264(ffmpeg_path) and find_tool("ffprobe"):
            TASKS.log("✓ 已从本机现有环境自动关联 FFmpeg 与 FFprobe！")
            return {"ok": True}

    if os.name == "nt":
        need_ffmpeg = not ffmpeg_path or not ffmpeg_has_libx264(ffmpeg_path)
        if need_ffmpeg:
            TASKS.log("⬇ 正在通过 HF-Mirror 拉取带 libx264 的 FFmpeg（约 141 MB，仅首次）...")
        if need_ffmpeg:
            _download_with_fallback("ffmpeg", force=True)
        if not find_tool("ffprobe"):
            TASKS.log("⬇ 正在通过 HF-Mirror 拉取 FFprobe（约 122 MB，仅首次）...")
            _download_with_fallback("ffprobe")

    ffmpeg_path = find_tool("ffmpeg")
    if ffmpeg_path and ffmpeg_has_libx264(ffmpeg_path) and find_tool("ffprobe"):
        return {"ok": True}

    TASKS.log("尝试调用 winget 兜底安装 FFmpeg ...")
    rc = TASKS.run_cmd([
        "winget",
        "install",
        "--id",
        "Gyan.FFmpeg",
        "-e",
        "--accept-source-agreements",
        "--accept-package-agreements",
    ])
    refresh_windows_path()
    ffmpeg_path = find_tool("ffmpeg")
    if not (ffmpeg_path and ffmpeg_has_libx264(ffmpeg_path) and find_tool("ffprobe")):
        raise RuntimeError(
            "自动配置 FFmpeg 未成功，或现有 ffmpeg 缺少 libx264 编码器（会导致视频封装失败）。"
            "请检查网络后重试；也可手动下载带 libx264 的 ffmpeg.exe 放到 runtime 目录。")
    TASKS.log(f"✓ FFmpeg 安装就绪（已确认 libx264 可用）：{ffmpeg_path}")
    return {"ok": True}




def _worker_fix_all_env() -> dict[str, Any]:
    _worker_fix_cublas()
    _worker_fix_ffmpeg()
    return {"ok": True}




# ==============================================================================
# Smart Dual-Source Model Downloader + Header Completeness Verification
# ==============================================================================
def _ensure_download_sdks() -> None:
    missing: list[str] = []
    for mod, pkg in (("modelscope", "modelscope"), ("huggingface_hub", "huggingface_hub")):
        try:
            __import__(mod)
        except ImportError:
            missing.append(pkg)
    if missing:
        TASKS.log(f"正在准备下载引擎 ({', '.join(missing)}) ...")
        rc = 1
        for label, extra in PIP_MIRRORS:
            TASKS.log(f"→ 通过{label}安装下载组件...")
            rc = TASKS.run_cmd([
                sys.executable, "-m", "pip", "install", "-U", *missing,
                *extra, "--retries", "1", "--timeout", "12",
            ])
            if rc == 0:
                break
        if rc != 0:
            raise RuntimeError("安装下载组件失败：所有镜像源均不可用，请检查网络连接。")


def _is_valid_downloaded_model(file_path: Path, category: str, gpu_cc: int = 0) -> bool:
    if not file_path.is_file() or file_path.stat().st_size < 5 * 1024 * 1024:
        return False
    if category == "diffusion_models":
        return bool(inspect_safetensors_header(file_path, gpu_cc=gpu_cc).get("valid"))
    if category == "text_encoders":
        return bool(inspect_text_encoder_header(file_path, gpu_cc=gpu_cc).get("valid"))
    hdr, _ = _read_safetensors_header(file_path)
    return hdr is not None


def _worker_download_models(model_ids: list[str], models_dir: Path, gpu_cc: int = 0) -> dict[str, Any]:
    if not check_cuda_runtime_details()["ok"]:
        TASKS.log("▶ [前置自检 1/2] 检测到缺少 CUDA 运行库，正在自动补齐...")
        _worker_fix_cublas()
    if not (find_tool("ffmpeg") and find_tool("ffprobe")):
        TASKS.log("▶ [前置自检 2/2] 检测到缺少 FFmpeg，正在自动配齐...")
        _worker_fix_ffmpeg()
    if not model_ids:
        TASKS.log("✓ 所选模型已全部齐备！")
        return {"ok": True, "completed": []}
    _ensure_download_sdks()
    catalog_by_id = {m["id"]: m for m in _effective_catalog()}
    targets = [catalog_by_id[mid] for mid in model_ids if mid in catalog_by_id]
    if not targets:
        raise RuntimeError("未选择有效的模型项")

    total = len(targets)
    completed: list[str] = []
    tmp_dl = models_dir / "_jeekvision_dl_tmp"

    for idx, item in enumerate(targets, start=1):
        if TASKS.cancel_flag:
            break
        cat_dir = models_dir / item["category"]
        cat_dir.mkdir(parents=True, exist_ok=True)
        final_dst = cat_dir / item["filename"]

        if _is_valid_downloaded_model(final_dst, item["category"], gpu_cc=gpu_cc):
            TASKS.log(f"[{idx}/{total}] ✓ 校验完整，自动跳过：{item['name']} ({item['filename']})")
            completed.append(item["filename"])
            continue
        elif final_dst.is_file():
            TASKS.log(f"[{idx}/{total}] ⚠ 检测到不完整残缺文件，将重新下载：{item['filename']}")

        TASKS.log(f"[{idx}/{total}] ⬇ 准备下载：{item['name']} (约 {item['size_gb']} GB)")
        downloaded_ok = False

        # Priority 1: ModelScope Domestic Aliyun CDN
        if item.get("ms_repo") and item.get("ms_path"):
            TASKS.log(f"  → 优先连接阿里云 ModelScope 源：{item['ms_repo']} ...")
            ms_script = (
                "import sys, traceback, logging\n"
                "logging.basicConfig(level=logging.INFO, format='%(levelname)s: %(message)s')\n"
                "try:\n"
                "    from modelscope.hub.file_download import model_file_download\n"
                "    p = model_file_download(model_id=sys.argv[1], file_path=sys.argv[2], local_dir=sys.argv[3])\n"
                "    print('MS_DOWNLOADED_PATH=' + str(p), flush=True)\n"
                "except Exception:\n"
                "    traceback.print_exc()\n"
                "    sys.exit(1)"
            )
            stage_dir = models_dir if "/" in item["ms_path"] else cat_dir
            rc = TASKS.run_cmd([
                sys.executable, "-u", "-c", ms_script, item["ms_repo"], item["ms_path"], str(stage_dir)
            ])
            cand_in_stage = stage_dir / item["ms_path"]
            if rc == 0 and _is_valid_downloaded_model(final_dst, item["category"], gpu_cc=gpu_cc):
                downloaded_ok = True
            elif rc == 0 and _is_valid_downloaded_model(cand_in_stage, item["category"], gpu_cc=gpu_cc):
                shutil.move(str(cand_in_stage), str(final_dst))
                downloaded_ok = True
            else:
                TASKS.log("  ⚠ ModelScope 源未完成，切换至 HF-Mirror 国内镜像源兜底...")

        # Priority 2: HF-Mirror with HF_HUB_DISABLE_XET=1
        if not downloaded_ok and item.get("hf_repo") and item.get("hf_path"):
            TASKS.log(f"  → 连接 HF-Mirror 镜像高速直连：{item['hf_repo']} ...")
            tmp_dl.mkdir(parents=True, exist_ok=True)
            hf_script = (
                "import os, sys, traceback\n"
                "os.environ['HF_HUB_DISABLE_XET'] = '1'\n"
                "os.environ['HF_ENDPOINT'] = 'https://hf-mirror.com'\n"
                "try:\n"
                "    from huggingface_hub import hf_hub_download\n"
                "    p = hf_hub_download(repo_id=sys.argv[1], filename=sys.argv[2], local_dir=sys.argv[3],\n"
                "                        repo_type=sys.argv[4] or 'model')\n"
                "    print('HF_DOWNLOADED_PATH=' + str(p), flush=True)\n"
                "except Exception:\n"
                "    traceback.print_exc()\n"
                "    sys.exit(1)"
            )
            rc = TASKS.run_cmd(
                [sys.executable, "-u", "-c", hf_script, item["hf_repo"], item["hf_path"],
                 str(tmp_dl), str(item.get("hf_repo_type") or "model")],
                env={"HF_HUB_DISABLE_XET": "1", "HF_ENDPOINT": "https://hf-mirror.com"},
            )
            staged_file = tmp_dl / item["hf_path"]
            if rc == 0 and _is_valid_downloaded_model(staged_file, item["category"], gpu_cc=gpu_cc):
                if final_dst.exists():
                    final_dst.unlink(missing_ok=True)
                shutil.move(str(staged_file), str(final_dst))
                downloaded_ok = _is_valid_downloaded_model(final_dst, item["category"], gpu_cc=gpu_cc)

        if not downloaded_ok:
            raise RuntimeError(f"下载失败或文件校验未通过：{item['name']} ({item['filename']})，支持重新点击断点续传。")

        TASKS.log(f"  ✓ 下载并校验就位：{final_dst}")
        completed.append(item["filename"])

    # Clean up temporary HF cache only after the whole batch finishes successfully
    if not TASKS.cancel_flag and tmp_dl.is_dir():
        shutil.rmtree(str(tmp_dl), ignore_errors=True)
    flatten_subfolders_with_hardlinks(models_dir)
    return {"ok": True, "completed": completed}


















def _partial_cache_dirs(cfg: dict[str, Any]) -> list[str]:
    return [str(p) for p in (cfg.get("model_dirs") or [cfg.get("models_dir", "")]) if str(p).strip()]
































# ==============================================================================
# Local INT4 / NVFP4 Quantizer
# ==============================================================================
def _auto_quant_dst_name(src_ckpt: str, fmt: str) -> str:
    stem = Path(src_ckpt).stem
    stem = re.sub(r"[_-]?(int8|bf16|convrot|pruned)$", "", stem, flags=re.I)
    return f"{stem}-local-{fmt}.safetensors"


def _worker_quantize(models_dir: Path, src_ckpt: str, fmt: str, dst_name: str, gpu_device: int = 0, gpu_count: int = 1) -> dict[str, Any]:
    src_path = models_dir / "diffusion_models" / src_ckpt
    if not src_path.is_file():
        raise RuntimeError(f"找不到源模型：{src_path}")
    qfmt = "nvfp4" if fmt.lower().strip() == "nvfp4" else "int4"
    final_name = (dst_name or "").strip() or _auto_quant_dst_name(src_ckpt, qfmt)
    if not final_name.endswith(".safetensors"):
        final_name += ".safetensors"
    dst_path = models_dir / "diffusion_models" / final_name
    dev_flags = ["--device", str(max(0, int(gpu_device)))] if (gpu_device > 0 or gpu_count > 1) else []
    cmd = [
        str(state.TELA_EXE),
        "quantize",
        *dev_flags,
        "--models",
        str(models_dir),
        "--in",
        str(src_path),
        "--format",
        qfmt,
        "-o",
        str(dst_path),
    ]
    TASKS.log(f"执行本机 {qfmt.upper()} 权重压制：{src_ckpt} -> {final_name}")
    rc = TASKS.run_cmd(cmd)
    if rc != 0 or not dst_path.is_file():
        raise RuntimeError(f"本机压制 {qfmt.upper()} 未成功：{TASKS.last_tela_error() or '请查看实时日志'}")
    return {"ok": True, "output_model": final_name, "format": qfmt}






def _media_type_for_filename(name: str) -> str:
    ext = Path(name).suffix.lower()
    if ext in MEDIA_VIDEO_EXTS:
        return "video"
    if ext in MEDIA_AUDIO_EXTS:
        return "audio"
    return "image" if ext in MEDIA_IMAGE_EXTS else ""


































































# ---- 生成时自动节拍编排（用户只写一段提示词；系统按显存/时长自动拆成递进 || 节拍）----

# 显存档位 → 每段目标秒数。低显存保守优先：宁可多分，也别让低配首次生成就卡死/爆显存/等太久。
# 每项 = (显存上限 GiB, 低比特每段秒, 高精度每段秒)。
# 低比特 = int4 / w4a4 / w4a8 / nvfp4 / auto（引擎会选省显存路径）；高精度 = int8 / bf16 / fp16。
# v0.1.7 B36：8G 档从 5s 放宽到 6s —— 5 秒(124帧≈5.17s)整段直出、15 秒(362帧)分 3 段。
# 段数只由「时长/档位目标」决定，不再用 est/safe 放大（档位表本身已按显存分级，显存影响已体现）。



_VERBATIM_DIALOGUE_SPAN_RE = re.compile(r"<d\s*>.*?</d\s*>", re.IGNORECASE | re.DOTALL)























# ===== Latent 文件：保存后列表 / 独立 tela decode 解码 =====

























# ==============================================================================
# Standalone Window Launcher & Entrypoint
# ==============================================================================
def _find_free_port(preferred: int = 17890) -> int:
    for port in range(preferred, preferred + 30):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(("127.0.0.1", port)) != 0:
                return port
    return preferred


def _resolve_listen_port() -> int:
    raw = (os.environ.get("TELA_PORT") or "").strip()
    if raw.isdigit():
        pinned = int(raw)
        if 1024 <= pinned <= 65535:
            # During supervised restart, wait briefly for the previous worker socket to close
            deadline = time.monotonic() + 3.5
            while time.monotonic() < deadline:
                with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                    if s.connect_ex(("127.0.0.1", pinned)) != 0:
                        return pinned
                time.sleep(0.15)
            return _find_free_port(pinned)
    return _find_free_port(17890)


def _exe_file_version(exe: Path) -> tuple[int, ...]:
    """读取 Windows 可执行文件的文件版本（主.次.构建.修订）；失败返回空元组。
    纯 ctypes 调用 version.dll，无子进程、无黑框。"""
    if os.name != "nt":
        return ()
    try:
        import ctypes
        path_str = str(exe)
        ver = ctypes.windll.version
        size = ver.GetFileVersionInfoSizeW(path_str, None)
        if not size:
            return ()
        buf = ctypes.create_string_buffer(size)
        if not ver.GetFileVersionInfoW(path_str, None, size, buf):
            return ()
        ffi = ctypes.c_void_p()
        length = ctypes.c_uint()
        if not ver.VerQueryValueW(buf, "\\", ctypes.byref(ffi), ctypes.byref(length)):
            return ()
        # VS_FIXEDFILEINFO: dwSignature(0) dwStrucVersion(4) dwFileVersionMS(8) dwFileVersionLS(12)
        words = ctypes.cast(ffi, ctypes.POINTER(ctypes.c_uint32))
        ms, ls = int(words[2]), int(words[3])
        return ((ms >> 16) & 0xFFFF, ms & 0xFFFF, (ls >> 16) & 0xFFFF, ls & 0xFFFF)
    except Exception:
        return ()


_MIN_BROWSER_MAJOR = 100  # Chromium 内核 100 以下（尤其 EdgeHTML）对新版 CSS/JS 支持不全，窗口易异常


def _open_app_window(url: str) -> None:
    time.sleep(1.2)
    if os.name == "nt":
        browser_candidates = [
            Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / r"Microsoft\Edge\Application\msedge.exe",
            Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / r"Microsoft\Edge\Application\msedge.exe",
            Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / r"Google\Chrome\Application\chrome.exe",
            Path(os.environ.get("LOCALAPPDATA", "")) / r"Google\Chrome\Application\chrome.exe",
        ]
        # 按文件版本降序挑最新的浏览器，避免系统旧版 Edge 排在首位被优先选中导致窗口异常。
        # 版本读取失败（返回空元组）的候选排最后，仍可被选中，只是无法判定新旧。
        existing = [b for b in browser_candidates if b.is_file()]
        existing.sort(key=lambda b: _exe_file_version(b), reverse=True)
        browser_candidates = existing
        top_ver = _exe_file_version(existing[0]) if existing else ()
        if top_ver and top_ver[0] < _MIN_BROWSER_MAJOR:
            # 通过 URL 参数告知前端浏览器过旧，由前端用统一风格 toast 提示（不阻塞启动）。
            sep = "&" if "?" in url else "?"
            url = f"{url}{sep}browser_old={top_ver[0]}"
        # Dedicated profile forces a separate browser instance; otherwise an
        # already-running Edge/Chrome swallows --app/--window-size (single-instance).
        profile_dir = ROOT_DIR / "data" / "app-window-profile"
        try:
            profile_dir.mkdir(parents=True, exist_ok=True)
        except OSError:
            profile_dir = Path(os.environ.get("TEMP", str(ROOT_DIR))) / "jeekvision-app-profile"
            profile_dir.mkdir(parents=True, exist_ok=True)
        # Clear stale HTTP/disk cache so the app window always loads the current
        # HTML/CSS/JS. localStorage (user settings) is intentionally preserved.
        import shutil as _shutil
        _default = profile_dir / "Default"
        for _cache in (
            _default / "Cache",
            _default / "Code Cache",
        ):
            if _cache.is_dir():
                try:
                    _shutil.rmtree(_cache, ignore_errors=True)
                except OSError:
                    pass
        for _fav in (_default / "Favicons", _default / "Favicons-journal"):
            try:
                if _fav.is_file():
                    _fav.unlink()
            except OSError:
                pass
        for b in browser_candidates:
            if b.is_file():
                try:
                    cur_ver = _exe_file_version(b)
                    if cur_ver:
                        print(f"[吉客视界] 窗口内核: {b.name} {'.'.join(map(str, cur_ver))}"
                              + ("（版本偏低，已标记提示）" if cur_ver[0] < _MIN_BROWSER_MAJOR else ""))
                    subprocess.Popen([
                        str(b), f"--app={url}?_t={int(time.time())}",
                        "--window-size=1600,900",
                        "--window-position=0,0",
                        "--new-window",
                        f"--user-data-dir={profile_dir}",
                        "--disk-cache-size=1",
                    ])
                    return
                except Exception:
                    pass
    webbrowser.open(url)


def _close_app_window() -> bool:
    """更新重启时关闭本程序自己打开的前端 --app 窗口。

    按专用 --user-data-dir 路径精确匹配 msedge/chrome 进程，只停这批进程树，
    不碰用户自己的浏览器窗口。由后端在进程退出前调用（前端 JS 已拿到响应）。
    返回是否命中并关闭了窗口。
    """
    if os.name != "nt":
        return False
    profile_dir = ROOT_DIR / "data" / "app-window-profile"
    marker = str(profile_dir).replace("'", "''")
    ps = (
        "$t=Get-CimInstance Win32_Process -Filter \"Name='msedge.exe' OR Name='chrome.exe'\" "
        f"| Where-Object {{ $_.CommandLine -like '*{marker}*' }}; "
        "foreach($p in $t){Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue}; "
        "if($t){'closed '+@($t).Count}else{'none'}"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
            capture_output=True, text=True, timeout=15,
            creationflags=(subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0),
        )
        return (proc.stdout or "").strip().startswith("closed")
    except Exception:
        return False


def _write_runtime_port(port: int) -> None:
    """Persist the live port so the reopen-window launcher can find it."""
    try:
        data_dir = ROOT_DIR / "data"
        data_dir.mkdir(parents=True, exist_ok=True)
        (data_dir / "runtime_port.txt").write_text(str(port), encoding="ascii")
    except OSError:
        pass


def _warmup_status_cache() -> None:
    """首屏前预热慢字段（盘符介质探测 + tela doctor），让载入层不被冷态扫描拖住。"""
    try:
        list_windows_drives()
    except Exception:
        pass
    try:
        cfg = load_config()
        get_cached_doctor(cfg.get("models_dir", ""), max_age=8.0)
    except Exception:
        pass


def _runtime_url() -> str:
    try:
        raw = (ROOT_DIR / "data" / "runtime_port.txt").read_text(encoding="ascii").strip()
        if raw.isdigit():
            return f"http://127.0.0.1:{int(raw)}"
    except OSError:
        pass
    return f"http://127.0.0.1:{_resolve_listen_port()}"


@app.get("/api/ping")
def api_ping() -> dict[str, Any]:
    """Lightweight liveness probe for the standalone window."""
    return {"ok": True, "ts": int(time.time())}


@app.get("/api/reopen-window")
def api_reopen_window() -> dict[str, Any]:
    """Re-open the standalone app window without restarting the service."""
    url = _runtime_url()
    threading.Thread(target=_open_app_window, args=(url,), daemon=True).start()
    return {"ok": True, "url": url}


def main() -> None:
    import uvicorn

    # 启动即校验运行环境：配置里的 python_path 必须指向真实存在的 Python，
    # 失效（换过目录/换过机器/换过部署方式）就改写为当前解释器，避免后续 pip 等调用打错目录。
    try:
        sync_python_path_config()
    except Exception:
        pass
    try:
        saved_exe = str(load_config().get("tela_exe_path") or "")
        if saved_exe:
            apply_tela_exe_path(saved_exe)
    except Exception:
        pass
    # 存量升级：把老位置（engines/bin）的 ffmpeg/ffprobe 复制到统一依赖目录 runtime/，
    # 只复制不删，换引擎清空 engines/ 后依赖仍在。新版下载本来就直接落 runtime/。
    try:
        migrate_legacy_tools_to_runtime()
    except Exception:
        pass
    port = _resolve_listen_port()
    url = f"http://127.0.0.1:{port}"
    _write_runtime_port(port)
    # 首屏前同步预热慢字段（盘符介质 + tela doctor）。此时浏览器窗口尚未打开，
    # 预热完成再监听，避免首屏请求抢跑导致载入层卡住数秒；约 1s 冷态代价。
    _warmup_status_cache()
    print("=====================================================================")
    print(">> 吉客视界已启动，请不要关闭此窗口…")
    print(">> JeekVision is running. Please do not close this window...")
    print(">> 如需在浏览器中打开 / To open the console in your browser")
    print(f">> 请打开 / Please open {url}")
    print("=====================================================================")
    if os.environ.get("TELA_NO_BROWSER") != "1":
        threading.Thread(target=_open_app_window, args=(url,), daemon=True).start()
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    state._UVICORN_SERVER = server
    server.run()
    if state._EXIT_CODE_OVERRIDE:
        sys.exit(state._EXIT_CODE_OVERRIDE)



# 业务域路由：实现在 domains/<域>/ 下，此处统一挂载；app.py 只保留核心路由与共享实现
from jeekvision.domains.system.routes_models import router as system_routes_models_router
from jeekvision.domains.generation.routes import router as generation_routes_router
from jeekvision.domains.media.routes_prompts import router as media_routes_prompts_router
from jeekvision.domains.media.routes import router as media_routes_router
from jeekvision.domains.system.routes_env import router as system_routes_env_router
from jeekvision.domains.system.routes_settings import router as system_routes_settings_router
from jeekvision.domains.system.routes_update import router as system_routes_update_router
from jeekvision.domains.system.routes_downloads import router as system_routes_downloads_router
from jeekvision.domains.refmod.routes import router as refmod_routes_router
from jeekvision.domains.media.routes_llm import router as media_routes_llm_router
from jeekvision.domains.media.routes_vision import router as media_routes_vision_router
from jeekvision.domains.media.routes_promptgen import router as media_routes_promptgen_router

for _domain_router in (
    system_routes_models_router, generation_routes_router, media_routes_prompts_router, media_routes_router, system_routes_env_router, system_routes_settings_router, system_routes_update_router, system_routes_downloads_router, refmod_routes_router, media_routes_llm_router, media_routes_vision_router, media_routes_promptgen_router,
):
    app.include_router(_domain_router)




if __name__ == "__main__":
    main()
