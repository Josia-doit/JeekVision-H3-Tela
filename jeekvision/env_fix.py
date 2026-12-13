# -*- coding: utf-8 -*-
"""吉客视界环境检测与补齐：逐项体检 + 一键补齐缺失依赖，日志留在环境管理弹窗。

只补运行依赖（CUDA 运行库 / FFmpeg / 下载组件），不下载模型。
"""
from __future__ import annotations

import importlib
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable

_STATE: dict[str, Any] = {
    "running": False,
    "phase": "",
    "done_status": "idle",  # idle | running | success | failed | stopped
    "logs": [],
}
_LOCK = threading.Lock()
_CANCEL = threading.Event()
_WORKER: threading.Thread | None = None

# pip 镜像兜底列表：(显示名, pip -i 参数)。空参数＝官方 PyPI。
# 顺序按国内可达率排，华为云靠前（绿色版 Python 也从华为云拉取，同一网络通常可达）。
PIP_MIRRORS: tuple[tuple[str, list[str]], ...] = (
    ("清华镜像", ["-i", "https://pypi.tuna.tsinghua.edu.cn/simple"]),
    ("阿里云镜像", ["-i", "https://mirrors.aliyun.com/pypi/simple/"]),
    ("华为云镜像", ["-i", "https://repo.huaweicloud.com/repository/pypi/simple/"]),
    ("中科大镜像", ["-i", "https://pypi.mirrors.ustc.edu.cn/simple/"]),
    ("豆瓣镜像", ["-i", "https://pypi.doubanio.com/simple/"]),
    ("官方源", []),
)


def log(msg: str, level: str = "INFO") -> None:
    with _LOCK:
        _STATE["logs"].append({"t": time.strftime("%H:%M:%S"), "level": level, "msg": str(msg)})
        if len(_STATE["logs"]) > 800:
            del _STATE["logs"][:400]


def snapshot(since: int = 0) -> dict[str, Any]:
    with _LOCK:
        data = dict(_STATE)
        data["logs"] = _STATE["logs"][since:]
        data["log_cursor"] = len(_STATE["logs"])
    return data


def _set(**kwargs: Any) -> None:
    with _LOCK:
        _STATE.update(kwargs)


def check_items(*, tela_exe: str, models_dir: str, python_exe: str = "",
                doctor: dict[str, Any] | None = None, cuda: dict[str, Any] | None = None,
                ffmpeg_ok: bool = False, ffprobe_ok: bool = False,
                find_tool: Callable[[str], str] | None = None) -> list[dict[str, Any]]:
    """逐项体检；每项 {key,name,ok,detail,fixable}。由 app.py 传入已有探测结果，避免重复起子进程。"""
    doc = doctor or {}
    cuda = cuda or {}
    items: list[dict[str, Any]] = []

    exe = Path(tela_exe)
    install_dir = exe.parent.parent
    ok = exe.is_file()
    items.append({"key": "engine", "name": "tela 引擎主程序",
                  "ok": ok, "detail": str(exe) if ok else f"找不到 {exe}。请下载引擎包解压到 {install_dir}", "fixable": False})

    # 引擎核心库命名随版本变化：0.5.19 及之前为 h3.dll / libh3.so，
    # 0.5.20 起命名空间 h3→tela，改为 tela.dll / libtela.so。新旧任一存在即视为完整。
    lib_names = ("tela.dll", "h3.dll") if os.name == "nt" else ("libtela.so", "libh3.so")
    found_lib = next((exe.parent / n for n in lib_names if (exe.parent / n).is_file()), None)
    ok = found_lib is not None
    items.append({"key": "engine_lib", "name": "引擎核心动态库",
                  "ok": ok, "detail": str(found_lib) if ok else f"找不到 {' / '.join(lib_names)}（引擎包可能没解压完整）", "fixable": False})

    ver = str(doc.get("tela_version") or "")
    items.append({"key": "engine_version", "name": "引擎版本",
                  "ok": bool(ver), "detail": ver or "无法读取版本号", "fixable": False})

    ok = bool(cuda.get("ok"))
    missing = cuda.get("missing_dlls") or []
    items.append({"key": "cuda", "name": "NVIDIA CUDA 运行库",
                  "ok": ok, "detail": "cudart / cublas / cublasLt 已就绪" if ok else "缺少：" + "、".join(missing),
                  "fixable": True})

    items.append({"key": "ffmpeg", "name": "FFmpeg 音视频封装",
                  "ok": ffmpeg_ok, "detail": "已就绪" if ffmpeg_ok else "未在 PATH 或引擎目录找到 ffmpeg.exe", "fixable": True})
    items.append({"key": "ffprobe", "name": "FFprobe 视频探测",
                  "ok": ffprobe_ok, "detail": "已就绪" if ffprobe_ok else "未在 PATH 或引擎目录找到 ffprobe.exe", "fixable": True})

    # 下载组件（模型下载页用；随环境补齐一起装，不下载模型本身）
    miss_sdk: list[str] = []
    for mod in ("modelscope", "huggingface_hub"):
        try:
            importlib.import_module(mod)
        except ImportError:
            miss_sdk.append(mod)
    items.append({"key": "sdk", "name": "模型下载组件",
                  "ok": not miss_sdk, "detail": "已就绪" if not miss_sdk else "缺少：" + "、".join(miss_sdk),
                  "fixable": True})

    gpu_name = str(doc.get("gpu_name") or "")
    ok = bool(gpu_name) and "未检测到" not in gpu_name
    items.append({"key": "gpu", "name": "NVIDIA 显卡",
                  "ok": ok, "detail": gpu_name if ok else "未检测到 NVIDIA GPU（CPU 模式仍可用但极慢）", "fixable": False})

    mp = Path(models_dir)
    ok = mp.is_dir()
    items.append({"key": "models_dir", "name": "模型存放目录",
                  "ok": ok, "detail": str(mp) if ok else f"不存在：{mp}", "fixable": False})

    return items


def _pip_install(python_exe: str, pkgs: list[str]) -> bool:
    if not pkgs:
        return True
    py = python_exe or sys.executable
    for label, extra in PIP_MIRRORS:
        if _CANCEL.is_set():
            raise KeyboardInterrupt()
        log(f"→ 通过{label}安装：{' '.join(pkgs)}")
        cmd = [py, "-m", "pip", "install", "--only-binary=:all:", *pkgs, *extra,
               "--retries", "1", "--timeout", "12"]
        try:
            proc = subprocess.run(
                cmd, capture_output=True, text=True, encoding="utf-8", errors="replace",
                creationflags=(subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0),
                timeout=600,
            )
        except Exception as exc:
            log(f"  {label}安装异常：{exc}", "WARN")
            continue
        for line in (proc.stdout or "").splitlines():
            if line.strip():
                log("  " + line.strip()[-200:])
        if proc.returncode == 0:
            return True
        log(f"  {label}安装失败（退出码 {proc.returncode}），尝试下一个源", "WARN")
    return False


def start_repair(*, tela_exe: str, models_dir: str, python_exe: str, bin_dir: str,
                 items: list[dict[str, Any]], download_ffmpeg: Callable[[], bool],
                 refresh_paths: Callable[[], list[Path]]) -> bool:
    """按体检结果补齐缺失项。返回 False 表示已有任务在跑。"""
    with _LOCK:
        if _STATE["running"]:
            return False
        _STATE.update({"running": True, "phase": "准备中", "done_status": "running", "logs": []})
    _CANCEL.clear()

    def run() -> None:
        try:
            bad = {x["key"] for x in items if not x.get("ok") and x.get("fixable")}
            if not bad:
                log("✓ 所有可自动补齐的依赖都已就绪，无需操作。")
                _set(done_status="success")
                return
            log(f"开始补齐 {len(bad)} 项依赖（只装运行环境，不下载模型）")

            if "cuda" in bad:
                _set(phase="补齐 CUDA 运行库")
                pkgs = ["nvidia-cuda-runtime-cu12", "nvidia-cublas-cu12"]
                if not _pip_install(python_exe, pkgs):
                    log("✗ CUDA 运行库安装失败", "ERROR")
                else:
                    paths = refresh_paths()
                    log("✓ CUDA 运行库已安装：" + ("、".join(str(p) for p in paths) or "系统 PATH"))

            if _CANCEL.is_set():
                raise KeyboardInterrupt()

            if "sdk" in bad:
                _set(phase="补齐下载组件")
                if not _pip_install(python_exe, ["modelscope", "huggingface_hub"]):
                    log("✗ 下载组件安装失败", "ERROR")
                else:
                    log("✓ 下载组件 modelscope / huggingface_hub 已安装")

            if _CANCEL.is_set():
                raise KeyboardInterrupt()

            if "ffmpeg" in bad or "ffprobe" in bad:
                _set(phase="补齐 FFmpeg / FFprobe")
                log("→ 下载免安装 FFmpeg（约 120~200 MB，仅首次）…")
                if download_ffmpeg():
                    log("✓ FFmpeg 组件已就位")
                else:
                    log("✗ FFmpeg 自动下载失败，可换网络重试或手动放到引擎目录", "ERROR")

            log("✓ 补齐流程结束，请重新点「环境检测」确认结果。")
            _set(done_status="success")
        except KeyboardInterrupt:
            log("已停止补齐", "WARN")
            _set(done_status="stopped")
        except Exception as exc:
            log(f"补齐异常：{exc}", "ERROR")
            _set(done_status="failed")
        finally:
            _set(running=False, phase="")

    global _WORKER
    _WORKER = threading.Thread(target=run, daemon=True, name="jv-env-repair")
    _WORKER.start()
    return True


def stop() -> None:
    _CANCEL.set()
    log("正在停止…", "WARN")
