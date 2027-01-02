# -*- coding: utf-8 -*-
"""吉客视界 v0.2.0 —— 组装入口：FastAPI 应用、中间件、静态挂载、业务域路由挂载与启动 main()。共享实现见 core/，业务实现见 domains/。"""

from jeekvision.core.launch import _open_app_window
from jeekvision.core.launch import _resolve_listen_port
from jeekvision.core.launch import _warmup_status_cache
from jeekvision.core.launch import _write_runtime_port

import asyncio

from contextlib import asynccontextmanager

import os

from pathlib import Path

import sys

import threading

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile

from fastapi.staticfiles import StaticFiles

from jeekvision import serve_client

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


"""吉客视界 v0.2.0 —— 可视化创作工作台与出片后端。"""


import asyncio
from contextlib import asynccontextmanager
import os
from pathlib import Path
import sys
import threading

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.staticfiles import StaticFiles

from jeekvision import serve_client

# 业务域请求模型：schemas 由 domains/<域>/models.py 维护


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


# ===== P2① 迁移：编译器 / workers / beats / rewrite 已迁至 domains/generation/ =====


# ===== P2 迁移：CLI 旗标编译（cliflags/quantflags）与超分 spec 解析（upspec）已迁至 core/ =====


# pip 镜像兜底列表（对应 env_fix.PIP_MIRRORS）：国内多源轮询，最后回官方 PyPI。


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


# ==============================================================================
# 吉客视界 Self-Updater & Compatible Tela Engine Metadata
# ==============================================================================


# ==============================================================================
# Environment Auto-Fixers (Official CUDA 12 pip/PATH + Portable FFmpeg)
# ==============================================================================


# ffmpeg 必须用带 libx264 的构建：tela 封装视频时固定调用 libx264，
# 而旧镜像 lj1995 那版编译时用了 --disable-libx264，会报 Unknown encoder 后管道破裂。
# 按序尝试：先国内 hf-mirror（单 exe，快），再 GitHub 镜像，最后官方原版兜底
# （gyan.dev 是 ffmpeg.org 官方推荐的 Windows 构建，zip 内含 ffmpeg/ffprobe，带 libx264）。
# .zip 结尾的源会自动解压并提取目标 exe。

# 下载日志：中文/英文一比一，含动态数据的部分只翻固定措辞。


# ==============================================================================
# Smart Dual-Source Model Downloader + Header Completeness Verification
# ==============================================================================


# ==============================================================================
# Local INT4 / NVFP4 Quantizer
# ==============================================================================


# ---- 生成时自动节拍编排（用户只写一段提示词；系统按显存/时长自动拆成递进 || 节拍）----

# 显存档位 → 每段目标秒数。低显存保守优先：宁可多分，也别让低配首次生成就卡死/爆显存/等太久。
# 每项 = (显存上限 GiB, 低比特每段秒, 高精度每段秒)。
# 低比特 = int4 / w4a4 / w4a8 / nvfp4 / auto（引擎会选省显存路径）；高精度 = int8 / bf16 / fp16。
# v0.1.7 B36：8G 档从 5s 放宽到 6s —— 5 秒(124帧≈5.17s)整段直出、15 秒(362帧)分 3 段。
# 段数只由「时长/档位目标」决定，不再用 est/safe 放大（档位表本身已按显存分级，显存影响已体现）。


# ===== Latent 文件：保存后列表 / 独立 tela decode 解码 =====


# ==============================================================================
# Standalone Window Launcher & Entrypoint
# ==============================================================================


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
from jeekvision.domains.system.routes_core import router as system_routes_core_router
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
    system_routes_models_router, system_routes_core_router, generation_routes_router, media_routes_prompts_router, media_routes_router, system_routes_env_router, system_routes_settings_router, system_routes_update_router, system_routes_downloads_router, refmod_routes_router, media_routes_llm_router, media_routes_vision_router, media_routes_promptgen_router,
):
    app.include_router(_domain_router)


if __name__ == "__main__":
    main()
