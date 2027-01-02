# -*- coding: utf-8 -*-
"""系统管理 API 路由：引擎管理与下载、环境检测与依赖修复。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from jeekvision.domains.system.models import (
    ApplyEnvReq, EngineArchiveDecision, EngineDownloadReq, EnginePathReq, EnvRepairReq,
)
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from jeekvision import engine_installer
from jeekvision import env_fix
from jeekvision import env_probe
from jeekvision.model_registry import MODEL_CATALOG, _read_safetensors_header, build_bundle_model_ids, flatten_subfolders_with_hardlinks, inspect_safetensors_header, inspect_text_encoder_header, scan_custom_models, scan_models_directory
from pathlib import Path
from typing import Any
import os
import re
import subprocess

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core import state
from jeekvision.core.launch import _webview2_installed
from jeekvision.core.state import (
    APP_VERSION,
    BEST_TELA_VERSION,
    BIN_DIR,
    DEFAULT_MODEL_DIR,
    ROOT_DIR,
    RUNTIME_DIR,
    TELA_CU12_ZIP,
    TELA_LATEST_ZIP,
    TELA_PROXY_ZIP,
    TELA_RELEASES_URL,
    TELA_SM75_URL,
    apply_tela_exe_path,
)
from jeekvision.core.config import (
    load_config,
    path_has_unsafe_chars,
    resolve_python_exe,
    save_config,
    set_persistent_env_models,
)
from jeekvision.core.tools import (
    check_cuda_runtime_details,
    ffmpeg_has_libx264,
    find_tool,
    inject_nvidia_cuda_paths,
)
from jeekvision.core.gpuenv import (
    _engine_subprocess_env,
)
from jeekvision.core.engine import (
    _DOCTOR_CACHE,
    detect_preview_endpoint,
    discover_local_tela_exes,
    effective_download_url,
    engine_profile,
    get_cached_doctor,
    get_engine_capabilities,
    get_tela_version,
    parse_semver,
    run_tela_doctor,
)
# 以下为计划编译 / worker / TASKS 等生成机制（P2 后续阶段迁出）
from jeekvision.core.modelscan import _resolve_comfy_models_dir
from jeekvision.domains.system.envops import (
    _download_file_stream,
    _download_with_fallback,
    _engine_download_all_urls,
    _engine_download_urls,
)

router = APIRouter()


@router.get("/api/env/detect")
def api_env_detect() -> dict[str, Any]:
    """First-run environment discovery: ComfyUI installs + usable Python interpreters."""
    return env_probe.detect()


@router.post("/api/env/onboarding-done")
def api_env_onboarding_done() -> dict[str, Any]:
    """首启信息窗点确认：标记引导已完成（沿用默认模型目录，不再需要选运行环境）。"""
    cfg = load_config()
    cfg["onboarding_done"] = True
    save_config(cfg)
    return {"ok": True, "onboarding_done": True}


@router.get("/api/env/check")
def api_env_check() -> dict[str, Any]:
    """环境管理弹窗：逐项体检，正常 ✅ 缺失 ❎。不写主界面日志条。"""
    cfg = load_config()
    models_dir = str(cfg.get("models_dir") or DEFAULT_MODEL_DIR)
    doc = get_cached_doctor(models_dir, max_age=8.0)
    cuda = check_cuda_runtime_details()
    items = env_fix.check_items(
        tela_exe=str(state.TELA_EXE), models_dir=models_dir,
        python_exe=resolve_python_exe(cfg),
        doctor=doc, cuda=cuda,
        ffmpeg_ok=bool(find_tool("ffmpeg")), ffprobe_ok=bool(find_tool("ffprobe")),
        webview2_ok=_webview2_installed(),
        find_tool=find_tool,
    )
    engine_install = {
        "missing": not state.TELA_EXE.is_file(),
        "install_dir": str(state.TELA_EXE.parent.parent),
        "exe": str(state.TELA_EXE),
        "version": get_tela_version() if state.TELA_EXE.is_file() else "",
        "unsafe_path": path_has_unsafe_chars(state.TELA_EXE),
        "project_unsafe_path": path_has_unsafe_chars(ROOT_DIR),
        "candidates": discover_local_tela_exes(),
        "releases_url": TELA_RELEASES_URL,
        "pinned_version": BEST_TELA_VERSION,  # 下载链接锁定的适配版本（非 latest）
        "direct_url": TELA_LATEST_ZIP,
        "proxy_url": TELA_PROXY_ZIP,
        "cu12_url": TELA_CU12_ZIP,
        "cu134_url": TELA_LATEST_ZIP,
        "sm75_url": TELA_SM75_URL,
    }
    # repair_running 让前端在补齐任务进行中检测时不误弹「环境已准备好」窗口。
    return {"ok": True, "items": items, "engine_install": engine_install,
            "repair_running": bool(env_fix.snapshot().get("running"))}


@router.post("/api/env/repair/start")
def api_env_repair_start(req: EnvRepairReq) -> dict[str, Any]:
    """一键补齐缺失的运行依赖（CUDA / FFmpeg / 下载组件），不下载模型。"""
    cfg = load_config()
    models_dir = str(cfg.get("models_dir") or DEFAULT_MODEL_DIR)
    py_exe = resolve_python_exe(cfg)

    def _download_ffmpeg() -> bool:
        # 已存在但缺 libx264 的 ffmpeg 必须替换，否则 tela 封装时报 Unknown encoder。
        # 注入 env_fix 的双语日志与进度回调，让下载过程/百分比出现在环境日志里。
        need_ffmpeg = not find_tool("ffmpeg") or not ffmpeg_has_libx264(find_tool("ffmpeg"))
        ok = _download_with_fallback("ffmpeg", force=need_ffmpeg, cancel_cb=env_fix.is_cancelled,
                                     log_fn=env_fix.log, progress_fn=env_fix.report_progress)
        if not find_tool("ffprobe") and not env_fix.is_cancelled():
            ok = _download_with_fallback("ffprobe", log_fn=env_fix.log, cancel_cb=env_fix.is_cancelled,
                                         progress_fn=env_fix.report_progress) and ok
        return bool(ok and find_tool("ffmpeg") and ffmpeg_has_libx264(find_tool("ffmpeg"))
                    and find_tool("ffprobe"))

    def _download_webview2() -> bool:
        # 整合包内置 Evergreen 离线安装器时直接静默安装，无需联网；
        # 纯净包没有内置安装器时才下载约 2MB 的引导程序。
        installer = RUNTIME_DIR / "MicrosoftEdgeWebView2RuntimeInstaller-X64.exe"
        bundled = installer.is_file()
        if not bundled:
            url = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
            ok = _download_file_stream(url, installer, installer.name, log_fn=env_fix.log,
                                       progress_fn=env_fix.report_progress, cancel_cb=env_fix.is_cancelled)
            if not ok:
                return False
        try:
            proc = subprocess.Popen([str(installer), "/silent", "/install"],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
            env_fix.ACTIVE["proc"] = proc
            proc.wait(timeout=300)
        except Exception:
            return False
        finally:
            env_fix.ACTIVE["proc"] = None
            if not bundled:
                try:
                    installer.unlink(missing_ok=True)
                except OSError:
                    pass
        return _webview2_installed()

    started = env_fix.start_repair(
        tela_exe=str(state.TELA_EXE), models_dir=models_dir, python_exe=py_exe,
        runtime_dir=str(RUNTIME_DIR), items=req.items,
        download_ffmpeg=_download_ffmpeg, refresh_paths=inject_nvidia_cuda_paths,
        download_webview2=_download_webview2,
    )
    if not started:
        raise HTTPException(status_code=409, detail="已有补齐任务在进行中")
    return {"ok": True}


@router.get("/api/env/repair/status")
def api_env_repair_status(since: int = 0) -> dict[str, Any]:
    return env_fix.snapshot(since=since)


@router.post("/api/env/repair/stop")
def api_env_repair_stop() -> dict[str, Any]:
    env_fix.stop()
    return {"ok": True}


@router.post("/api/env/engine/path")
def api_env_engine_path(req: EnginePathReq) -> dict[str, Any]:
    """锁定 tela.exe 位置；留空恢复项目内默认引擎。"""
    raw = str(req.exe_path or "").strip().strip('"')
    if raw and not raw.lower().endswith((".exe", "tela")):
        raise HTTPException(status_code=400, detail="请选择 tela.exe 可执行文件")
    if raw and not Path(raw).is_file():
        raise HTTPException(status_code=400, detail="文件不存在：" + raw)
    cfg = load_config()
    cfg["tela_exe_path"] = raw
    save_config(cfg)
    exe = apply_tela_exe_path(raw)
    _DOCTOR_CACHE["ts"] = 0.0
    ver = ""
    try:
        proc = subprocess.run([str(exe), "--version"], capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=20, cwd=str(exe.parent),
                              env=_engine_subprocess_env(exe),
                              creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        m = re.search(r"(\d+\.\d+\.\d+)", (proc.stdout or "") + (proc.stderr or ""))
        ver = m.group(1) if m else ""
    except Exception:
        pass
    return {"ok": True, "exe": str(exe), "version": ver,
            "unsafe_path": path_has_unsafe_chars(exe),
            "project_unsafe_path": path_has_unsafe_chars(ROOT_DIR)}


@router.get("/api/env/engine/info")
def api_env_engine_info() -> dict[str, Any]:
    cfg = load_config()
    exe = state.TELA_EXE
    ver = ""
    if exe.is_file():
        try:
            proc = subprocess.run([str(exe), "--version"], capture_output=True, text=True,
                                  encoding="utf-8", errors="replace", timeout=30, cwd=str(exe.parent),
                                  env=_engine_subprocess_env(exe),
                                  creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
            out = (proc.stdout or "") + (proc.stderr or "")
            m = re.search(r"(\d+\.\d+\.\d+)", out)
            ver = m.group(1) if m else ""
        except Exception as exc:
            ver = "ERR:" + type(exc).__name__
    # CUDA 构建变体按引擎目录里的运行库判断：cu134 带 cudart64_13.dll，cu128 带 cudart64_12.dll。
    # 不能用版本号猜——官方每个版本同时发布 cu134/cu128 两个构建，版本号完全相同。
    cuda_variant = ""
    if exe.is_file():
        bin_dir = exe.parent
        if (bin_dir / "cudart64_13.dll").is_file() or (bin_dir / "cublasLt64_13.dll").is_file():
            cuda_variant = "cu134"
        elif (bin_dir / "cudart64_12.dll").is_file() or (bin_dir / "cublasLt64_12.dll").is_file():
            cuda_variant = "cu128"
    return {
        "exe": str(exe), "custom": bool(cfg.get("tela_exe_path")),
        "missing": not exe.is_file(), "version": ver,
        "app_version": APP_VERSION,
        "pinned_version": BEST_TELA_VERSION,
        "cuda_variant": cuda_variant,
        "preview_endpoint": detect_preview_endpoint(exe),
        "engine_profile": engine_profile(),
        "unsafe_path": path_has_unsafe_chars(exe),
        "project_unsafe_path": path_has_unsafe_chars(ROOT_DIR),
        "candidates": discover_local_tela_exes(),
    }


@router.post("/api/env/engine/rescan")
def api_env_engine_rescan() -> dict[str, Any]:
    """手动装好引擎后重新识别：刷新doctor缓存 + 重新扫描项目内 tela.exe。
    不清空用户手动锁定的 exe_path；仅当未锁定时用最新扫描结果。"""
    _DOCTOR_CACHE["ts"] = 0.0
    cfg = load_config()
    custom = str(cfg.get("tela_exe_path") or "").strip()
    exe = state.TELA_EXE
    ver = ""
    if exe.is_file():
        try:
            proc = subprocess.run([str(exe), "--version"], capture_output=True, text=True,
                                  encoding="utf-8", errors="replace", timeout=30, cwd=str(exe.parent),
                                  env=_engine_subprocess_env(exe),
                                  creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
            m = re.search(r"(\d+\.\d+\.\d+)", (proc.stdout or "") + (proc.stderr or ""))
            ver = m.group(1) if m else ""
        except Exception:
            pass
    return {
        "ok": True, "exe": str(exe), "custom": bool(custom),
        "missing": not exe.is_file(), "version": ver,
        "candidates": discover_local_tela_exes(),
    }


@router.post("/api/env/open-install-dir")
def api_env_open_install_dir(req: dict[str, Any] | None = None) -> dict[str, Any]:
    """打开引擎手动安装目录 engines/，并确保目录内有《引擎安装说明.txt》。"""
    install_dir = BIN_DIR.parent
    install_dir.mkdir(parents=True, exist_ok=True)
    variant = str((req or {}).get("variant") or "cu134")
    note = install_dir / "引擎安装说明.txt"
    if not note.exists():
        zip_name = {
            "cu134": "tela-windows-x86_64-cuda13.4.zip",
            "cu12": "tela-windows-x86_64-cuda12.8.zip",
            "sm75": "tela-rtx20xx-sm75-win64-cu134.zip",
        }.get(variant, "tela-windows-x86_64.zip")
        body = (
            "Tela 引擎手动安装说明\n"
            "========================================\n\n"
            "1. 把下载到的引擎压缩包（例如 " + zip_name + "）放到本文件夹内。\n\n"
            "2. 在本文件夹内【直接解压】压缩包，让 bin、assets、lib、include、presets\n"
            "   等文件夹和 tela.exe 出现在【本文件夹里】，而不是再套一层同名子文件夹。\n"
            "   正确：engines\\bin\\tela.exe\n"
            "   错误：engines\\tela-xxx\\bin\\tela.exe（多套了一层）\n\n"
            "3. 嵌套文件夹也能识别：可在环境管理页点「浏览 tela.exe」手动选中引擎主程序。\n"
            "   但目录名/路径【不能含中文、空格或特殊符号】——tela 是 C++ 程序，\n"
            "   在中文目录下可能启动失败或读不到模型，请放在纯英文路径。\n\n"
            "4. 装好后回到环境管理页，点引擎卡片右上角「🔄 刷新版本」自动识别，\n"
            "   再点「🔍 环境检测」确认依赖齐全，即可开始生成。\n"
        )
        try:
            note.write_text(body, encoding="utf-8-sig")
        except OSError:
            pass
    if os.name == "nt":
        try:
            subprocess.Popen(["explorer", str(install_dir)])
        except OSError:
            pass
    return {"ok": True, "install_dir": str(install_dir), "note": str(note)}


@router.get("/api/env/engine/capabilities")
def api_env_engine_capabilities(force: bool = False) -> dict[str, Any]:
    """返回引擎真实支持的采样器/新参数清单，前端据此渲染控件；探测失败回退静态表。"""
    caps = get_engine_capabilities(force=force)
    dev_ver = BEST_TELA_VERSION
    cur = parse_semver(caps.get("version") or "")
    dev = parse_semver(dev_ver)
    caps["behind_dev"] = bool(cur is not None and dev is not None and cur < dev)
    caps["dev_version"] = dev_ver
    prof = engine_profile()
    caps["profile"] = prof
    caps["sm75"] = bool(prof["sm75"])
    # sm75 构建基于 0.6.3，与开发适配版本一致，按探测版本判定即可；
    # 仅当走静态兜底无法确认真实时才保守标记为落后。
    if prof["sm75"] and caps.get("source") == "static_fallback":
        caps["behind_dev"] = True
    return caps


@router.post("/api/env/engine/download/start")
def api_env_engine_download_start(req: EngineDownloadReq | None = None) -> dict[str, Any]:
    """一键下载并解压指定 CUDA 版本的引擎包到项目 engines 目录。"""
    variant = (req.variant if req and req.variant in ("cu134", "cu12", "sm75") else "cu134")
    use_proxy = bool(req and req.use_proxy)
    if variant == "sm75":
        # 20 系引擎走网盘分享页，程序无法直链下载，引导用户手动下载。
        raise HTTPException(
            status_code=400,
            detail="「20 系显卡引擎（sm75）」通过夸克网盘分发，请在网盘页面手动下载压缩包，"
                   "下载后直接解压到 engines/ 目录（环境管理页可一键打开该目录）",
        )
    # 传全部源，下载器会先并行测速按速度排序，慢源/失败源自动切换。
    urls = _engine_download_all_urls(variant)
    started = engine_installer.start(
        install_dir=BIN_DIR.parent,
        urls=urls,
        engine_version=BEST_TELA_VERSION,
        variant=variant,
    )
    if not started:
        raise HTTPException(status_code=409, detail="已有引擎下载任务在进行中")
    return {"ok": True, "variant": variant, "use_proxy": use_proxy, "source_count": len(urls),
            "engine_version": BEST_TELA_VERSION}


@router.get("/api/env/engine/download-url")
def api_env_engine_download_url(variant: str = "cu134", source: str = "github") -> dict[str, Any]:
    """返回指定版本/来源的下载地址，供前端"复制链接"使用（URL 逻辑集中在后端）。"""
    v = variant if variant in ("cu134", "cu12", "sm75") else "cu134"
    direct, proxy = _engine_download_urls(v)
    url = effective_download_url(proxy if source == "proxy" else direct)
    return {"ok": True, "variant": v, "source": source, "url": url}


@router.get("/api/env/engine/download/status")
def api_env_engine_download_status(since: int = 0) -> dict[str, Any]:
    return engine_installer.snapshot(since=since)


@router.post("/api/env/engine/download/stop")
def api_env_engine_download_stop() -> dict[str, Any]:
    engine_installer.stop()
    return {"ok": True}


@router.post("/api/env/engine/download/switch")
def api_env_engine_download_switch() -> dict[str, Any]:
    """手动切换到下一个下载源（中断当前慢源，用下一个源重新下载）。"""
    ok = engine_installer.request_switch()
    if not ok:
        raise HTTPException(status_code=409, detail="当前没有进行中的引擎下载任务")
    return {"ok": True}


@router.post("/api/env/engine/download/archive-decision")
def api_env_engine_archive_decision(req: EngineArchiveDecision) -> dict[str, Any]:
    """引擎安装成功后，用户选择保留或永久删除带版本后缀的压缩包。"""
    return engine_installer.decide_archive(keep=bool(req.keep))


@router.post("/api/env/apply")
def api_env_apply(req: ApplyEnvReq) -> dict[str, Any]:
    """Apply a first-run wizard choice. Config is merged, never replaced."""
    mode = req.mode.strip().lower()
    cfg = load_config()
    result: dict[str, Any] = {"ok": True, "mode": mode}

    if mode == "comfyui":
        if not req.path.strip():
            raise HTTPException(status_code=400, detail="请选择 ComfyUI 目录")
        root = Path(req.path.strip().strip('"'))
        models = _resolve_comfy_models_dir(str(root))
        if not models.is_dir():
            raise HTTPException(status_code=400, detail=f"找不到 ComfyUI 模型目录：{models}")
        for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
            (models / sub).mkdir(parents=True, exist_ok=True)
        linked = flatten_subfolders_with_hardlinks(models)
        set_persistent_env_models(str(models))
        cfg.update({"onboarding_done": True, "user_mode": "comfyui", "models_dir": str(models), "model_dirs": [str(models)]})
        result.update({"linked_count": len(linked)})
        portable_py = root.parent / "python_embeded" / "python.exe"
        if not portable_py.is_file():
            portable_py = root / "python_embeded" / "python.exe"
        if portable_py.is_file():
            cfg["python_path"] = str(portable_py)
            result["python"] = str(portable_py)

    elif mode in ("python", "builtin"):
        models_raw = req.models_dir.strip().strip('"') or str(DEFAULT_MODEL_DIR)
        models = Path(models_raw)
        for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
            models.mkdir(parents=True, exist_ok=True)
            (models / sub).mkdir(parents=True, exist_ok=True)
        set_persistent_env_models(str(models))
        if req.path.strip():
            chosen = Path(req.path.strip().strip('"'))
            if not chosen.is_file():
                raise HTTPException(status_code=400, detail=f"Python 可执行文件不存在：{chosen}")
            cfg["python_path"] = str(chosen)
            result["python"] = str(chosen)
        cfg.update({"onboarding_done": True, "user_mode": mode, "models_dir": str(models), "model_dirs": [str(models)]})

    else:
        raise HTTPException(status_code=400, detail=f"未知环境模式：{mode}")

    save_config(cfg)
    inject_nvidia_cuda_paths()
    doc = run_tela_doctor(cfg["models_dir"])
    models_path = Path(cfg["models_dir"])
    result.update({
        "models_dir": cfg["models_dir"],
        "scan": scan_models_directory(models_path, gpu_cc=doc.get("gpu_cc", 0)),
        "config": {"onboarding_done": True, "user_mode": cfg["user_mode"]},
    })
    return result
