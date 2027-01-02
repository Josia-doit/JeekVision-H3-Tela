# -*- coding: utf-8 -*-
"""环境修复与下载底层：CUDA/cublas/ffmpeg 修复 worker、多源下载与解压、引擎直链/加速链。"""
from __future__ import annotations

from typing import Any

from jeekvision.core.state import GH_PROXY_PREFIXES
from pathlib import Path

from jeekvision.core.state import RUNTIME_DIR
from jeekvision.core.tasks import TASKS
from jeekvision.core.state import TELA_CU12_ZIP
from jeekvision.core.state import TELA_LATEST_ZIP
from jeekvision.core.state import TELA_PROXY_ZIP
from jeekvision.core.state import TELA_SM75_URL
from jeekvision.core.tools import check_cuda_runtime_details
from jeekvision.core.engine import effective_download_url
from jeekvision.core.tools import ffmpeg_has_libx264
from jeekvision.core.tools import find_tool
import importlib

from jeekvision.core.tools import inject_nvidia_cuda_paths
import os

from jeekvision.core.tools import refresh_windows_path
import requests

import shutil

import sys

import time



PIP_MIRRORS: tuple[tuple[str, list[str]], ...] = (
    ("清华镜像", ["-i", "https://pypi.tuna.tsinghua.edu.cn/simple"]),
    ("阿里云镜像", ["-i", "https://mirrors.aliyun.com/pypi/simple/"]),
    ("华为云镜像", ["-i", "https://repo.huaweicloud.com/repository/pypi/simple/"]),
    ("中科大镜像", ["-i", "https://pypi.mirrors.ustc.edu.cn/simple/"]),
    ("豆瓣镜像", ["-i", "https://pypi.doubanio.com/simple/"]),
    ("官方源", []),
)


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
