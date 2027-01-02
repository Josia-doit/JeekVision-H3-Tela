# -*- coding: utf-8 -*-
"""吉客视界环境检测与补齐：逐项体检 + 一键补齐缺失依赖，日志留在环境管理弹窗。

只补运行依赖（CUDA 运行库 / FFmpeg / 下载组件），不下载模型。
所有面向用户的文案以 (中文, English) 二元组一比一并列，前后端按当前语言取用；
含路径 / 数字的动态文案只翻固定部分，数据原样保留。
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
    "progress": {"active": False, "file": "", "done": 0, "total": 0, "percent": 0.0, "speed": 0.0},
}
_LOCK = threading.Lock()
_CANCEL = threading.Event()
_WORKER: threading.Thread | None = None
# 活动中的底层句柄：stop() 立即关闭连接 / 杀子进程，不必等下载循环走到检查点。
ACTIVE: dict[str, Any] = {"resp": None, "proc": None}
_RUNTIME_DIR: str = ""

# 一条文案 = (中文, English)，一比一并列，便于逐行交叉核对。
Pair = tuple[str, str]


def L(zh: str, en: str) -> Pair:
    return (zh, en)


def _pick(pair: Pair | str, en: bool) -> str:
    return pair[1] if en and isinstance(pair, tuple) else (pair[0] if isinstance(pair, tuple) else pair)


# pip 镜像兜底列表：(显示名中文, 显示名英文, pip -i 参数)。空参数＝官方 PyPI。
# 顺序按国内可达率排，华为云靠前（绿色版 Python 也从华为云拉取，同一网络通常可达）。
PIP_MIRRORS: tuple[tuple[str, str, list[str]], ...] = (
    ("清华镜像", "Tsinghua", ["-i", "https://pypi.tuna.tsinghua.edu.cn/simple"]),
    ("阿里云镜像", "Aliyun", ["-i", "https://mirrors.aliyun.com/pypi/simple/"]),
    ("华为云镜像", "Huawei Cloud", ["-i", "https://repo.huaweicloud.com/repository/pypi/simple/"]),
    ("中科大镜像", "USTC", ["-i", "https://pypi.mirrors.ustc.edu.cn/simple/"]),
    ("豆瓣镜像", "Douban", ["-i", "https://pypi.doubanio.com/simple/"]),
    ("官方源", "Official PyPI", []),
)


def log(msg: Pair | str, level: str = "INFO", msg_en: str | None = None) -> None:
    """写环境日志。msg 可为 (中文, English) 二元组；也兼容 msg + msg_en=。"""
    if isinstance(msg, tuple):
        zh, en = msg
    else:
        zh, en = str(msg), (msg_en or "")
    with _LOCK:
        _STATE["logs"].append({"t": time.strftime("%H:%M:%S"), "level": level, "msg": zh, "msg_en": en})
        if len(_STATE["logs"]) > 800:
            del _STATE["logs"][:400]


def report_progress(file: str, done: int, total: int, speed: float = 0.0) -> None:
    """由下载回调写入进度，供前端在环境日志区显示下载过程。"""
    pct = min(100.0, (done / total * 100.0)) if total > 0 else 0.0
    with _LOCK:
        _STATE["progress"] = {"active": True, "file": file, "done": int(done),
                              "total": int(total), "percent": round(pct, 1), "speed": round(speed, 2)}


def clear_progress() -> None:
    with _LOCK:
        _STATE["progress"] = {"active": False, "file": "", "done": 0, "total": 0, "percent": 0.0, "speed": 0.0}


def is_cancelled() -> bool:
    """供底层下载循环检查：与 TASKS.cancel_flag 无关的独立取消通道。"""
    return _CANCEL.is_set()


def _abort_active_io() -> None:
    """立即掐断正在进行的 HTTP 连接与 pip 子进程，让阻塞的读取马上返回。"""
    proc = ACTIVE.get("proc")
    if proc is not None:
        try:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except Exception:
                    proc.kill()
        except Exception:
            pass
    resp = ACTIVE.get("resp")
    if resp is not None:
        try:
            resp.close()
        except Exception:
            pass


def _cleanup_partial() -> None:
    """立即删除半截下载文件（ffmpeg/ffprobe 的 .exe.part / .zip.part）。"""
    if not _RUNTIME_DIR:
        return
    base = Path(_RUNTIME_DIR)
    try:
        for pat in ("*.part", "*.part*"):
            for p in base.glob(pat):
                if p.is_file():
                    try:
                        sz = p.stat().st_size / (1024 * 1024)
                        p.unlink()
                        log(L(f"已清理未完成分片：{p.name}（{sz:.1f} MB）",
                              f"Removed partial file: {p.name} ({sz:.1f} MB)"), "WARN")
                    except OSError:
                        pass
    except OSError:
        pass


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
                ffmpeg_ok: bool = False, ffprobe_ok: bool = False, webview2_ok: bool = False,
                find_tool: Callable[[str], str] | None = None) -> list[dict[str, Any]]:
    """逐项体检；每项 {key,name,name_en,ok,detail,detail_en,fixable}。
    由 app.py 传入已有探测结果，避免重复起子进程。"""
    doc = doctor or {}
    cuda = cuda or {}
    items: list[dict[str, Any]] = []

    exe = Path(tela_exe)
    install_dir = exe.parent.parent
    ok = exe.is_file()
    items.append({"key": "engine", "name": L("tela 引擎主程序", "tela engine executable"),
                  "ok": ok, "detail": str(exe) if ok
                  else L(f"找不到 {exe}。请下载引擎包解压到 {install_dir}",
                          f"Not found: {exe}. Download the engine package and extract it to {install_dir}"),
                  "fixable": False})

    # 引擎核心库命名随版本变化：0.5.19 及之前为 h3.dll / libh3.so，
    # 0.5.20 起命名空间 h3→tela，改为 tela.dll / libtela.so。新旧任一存在即视为完整。
    lib_names = ("tela.dll", "h3.dll") if os.name == "nt" else ("libtela.so", "libh3.so")
    found_lib = next((exe.parent / n for n in lib_names if (exe.parent / n).is_file()), None)
    ok = found_lib is not None
    items.append({"key": "engine_lib", "name": L("引擎核心动态库", "Engine core library"),
                  "ok": ok, "detail": str(found_lib) if ok
                  else L(f"找不到 {' / '.join(lib_names)}（引擎包可能没解压完整）",
                          f"Not found: {' / '.join(lib_names)} (engine package may be incomplete)"),
                  "fixable": False})

    ver = str(doc.get("tela_version") or "")
    items.append({"key": "engine_version", "name": L("引擎版本", "Engine version"),
                  "ok": bool(ver), "detail": ver or L("无法读取版本号", "Version unavailable"), "fixable": False})

    ok = bool(cuda.get("ok"))
    missing = cuda.get("missing_dlls") or []
    items.append({"key": "cuda", "name": L("NVIDIA CUDA 运行库", "NVIDIA CUDA runtime"),
                  "ok": ok,
                  "detail": L("cudart / cublas / cublasLt 已就绪", "cudart / cublas / cublasLt ready") if ok
                  else L("缺少：" + "、".join(missing), "Missing: " + ", ".join(missing)),
                  "fixable": True})

    # 就绪时显示可执行文件来源路径，让"未下载却已就绪"可解释：
    # find_tool 会依次查 runtime 依赖目录 / 引擎目录 / 系统 PATH，系统里本就装过即判就绪。
    ff_path = find_tool("ffmpeg") if find_tool else ""
    fp_path = find_tool("ffprobe") if find_tool else ""
    items.append({"key": "ffmpeg", "name": L("FFmpeg 音视频封装", "FFmpeg audio/video muxing"),
                  "ok": ffmpeg_ok,
                  "detail": (f"已就绪：{ff_path or 'PATH'}", f"Ready: {ff_path or 'PATH'}") if ffmpeg_ok
                  else L("未在 PATH 或 runtime 目录找到 ffmpeg.exe", "ffmpeg.exe not found in PATH or runtime folder"),
                  "fixable": True})
    items.append({"key": "ffprobe", "name": L("FFprobe 视频探测", "FFprobe media inspection"),
                  "ok": ffprobe_ok,
                  "detail": (f"已就绪：{fp_path or 'PATH'}", f"Ready: {fp_path or 'PATH'}") if ffprobe_ok
                  else L("未在 PATH 或 runtime 目录找到 ffprobe.exe", "ffprobe.exe not found in PATH or runtime folder"),
                  "fixable": True})

    # 下载组件（模型下载页用；随环境补齐一起装，不下载模型本身）
    miss_sdk: list[str] = []
    for mod in ("modelscope", "huggingface_hub"):
        try:
            importlib.import_module(mod)
        except ImportError:
            miss_sdk.append(mod)
    items.append({"key": "sdk", "name": L("模型下载组件", "Model download libraries"),
                  "ok": not miss_sdk,
                  "detail": L("已就绪", "Ready") if not miss_sdk
                  else L("缺少：" + "、".join(miss_sdk), "Missing: " + ", ".join(miss_sdk)),
                  "fixable": True})

    gpu_name = str(doc.get("gpu_name") or "")
    ok = bool(gpu_name) and "未检测到" not in gpu_name
    items.append({"key": "gpu", "name": L("NVIDIA 显卡", "NVIDIA graphics card"),
                  "ok": ok, "detail": gpu_name if ok
                  else L("未检测到 NVIDIA GPU（CPU 模式仍可用但极慢）",
                          "No NVIDIA GPU detected (CPU mode works but is very slow)"),
                  "fixable": False})

    mp = Path(models_dir)
    ok = mp.is_dir()
    items.append({"key": "models_dir", "name": L("模型存放目录", "Model directory"),
                  "ok": ok, "detail": str(mp) if ok else L(f"不存在：{mp}", f"Does not exist: {mp}"),
                  "fixable": False})

    # 可选依赖：缺失时启动自动回退浏览器窗口，不阻塞首次启动流程。
    items.append({"key": "webview2", "name": L("WebView2 窗口内核（可选）", "WebView2 runtime (optional)"),
                  "ok": bool(webview2_ok),
                  "detail": L("已就绪，启动使用嵌入式窗口", "Ready; embedded window used at startup") if webview2_ok
                  else L("未安装，启动时自动使用浏览器窗口；可按需补齐",
                         "Not installed; browser window is used at startup; optional install available"),
                  "fixable": True, "optional": True})

    # 把 (中文, English) 展开为 name / name_en、detail / detail_en，前端按语言取用。
    for it in items:
        for k in ("name", "detail"):
            v = it[k]
            if isinstance(v, tuple):
                it[k], it[k + "_en"] = v[0], v[1]
            else:
                it[k + "_en"] = v
    return items


def _pip_install(python_exe: str, pkgs: list[str]) -> bool:
    if not pkgs:
        return True
    py = python_exe or sys.executable
    for label_zh, label_en, extra in PIP_MIRRORS:
        if _CANCEL.is_set():
            raise KeyboardInterrupt()
        log(L(f"→ 通过{label_zh}安装：{' '.join(pkgs)}", f"→ Installing via {label_en}: {' '.join(pkgs)}"))
        cmd = [py, "-m", "pip", "install", "--only-binary=:all:", *pkgs, *extra,
               "--retries", "1", "--timeout", "12"]
        try:
            proc = subprocess.Popen(
                cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding="utf-8", errors="replace",
                creationflags=(subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0),
            )
            ACTIVE["proc"] = proc
            # 逐行读，随时响应取消；Popen 不会像 run(timeout=600) 那样阻塞到超时才检查。
            assert proc.stdout is not None
            for line in proc.stdout:
                if _CANCEL.is_set():
                    raise KeyboardInterrupt()
                if line.strip():
                    log("  " + line.strip()[-200:])
            returncode = proc.wait()
            ACTIVE["proc"] = None
        except KeyboardInterrupt:
            raise
        except Exception as exc:
            log(L(f"  {label_zh}安装异常：{exc}", f"  {label_en} install error: {exc}"), "WARN")
            ACTIVE["proc"] = None
            continue
        if returncode == 0:
            return True
        log(L(f"  {label_zh}安装失败（退出码 {returncode}），尝试下一个源",
              f"  {label_en} install failed (exit {returncode}), trying next source"), "WARN")
    return False


def start_repair(*, tela_exe: str, models_dir: str, python_exe: str, runtime_dir: str,
                 items: list[dict[str, Any]], download_ffmpeg: Callable[[], bool],
                 refresh_paths: Callable[[], list[Path]],
                 download_webview2: Callable[[], bool] | None = None) -> bool:
    """按体检结果补齐缺失项。返回 False 表示已有任务在跑。"""
    global _RUNTIME_DIR
    _RUNTIME_DIR = runtime_dir
    with _LOCK:
        if _STATE["running"]:
            return False
        _STATE.update({"running": True, "phase": L("准备中", "Preparing"),
                       "done_status": "running", "logs": []})
    clear_progress()
    _CANCEL.clear()
    ACTIVE["resp"] = None
    ACTIVE["proc"] = None

    def run() -> None:
        try:
            bad = {x["key"] for x in items if not x.get("ok") and x.get("fixable")}
            if not bad:
                log(L("✓ 所有可自动补齐的依赖都已就绪，无需操作。",
                      "All auto-fixable dependencies are ready; nothing to do."))
                _set(done_status="success")
                return
            log(L(f"开始补齐 {len(bad)} 项依赖（只装运行环境，不下载模型）",
                  f"Repairing {len(bad)} dependencies (runtime only, no models)"))

            if "cuda" in bad:
                _set(phase=L("补齐 CUDA 运行库", "Installing CUDA runtime"))
                pkgs = ["nvidia-cuda-runtime-cu12", "nvidia-cublas-cu12"]
                if not _pip_install(python_exe, pkgs):
                    log(L("✗ CUDA 运行库安装失败", "CUDA runtime install failed"), "ERROR")
                else:
                    paths = refresh_paths()
                    log(L("✓ CUDA 运行库已安装：" + ("、".join(str(p) for p in paths) or "系统 PATH"),
                          "CUDA runtime installed: " + ("; ".join(str(p) for p in paths) or "system PATH")))

            if _CANCEL.is_set():
                raise KeyboardInterrupt()

            if "sdk" in bad:
                _set(phase=L("补齐下载组件", "Installing download libraries"))
                if not _pip_install(python_exe, ["modelscope", "huggingface_hub"]):
                    log(L("✗ 下载组件安装失败", "Download libraries install failed"), "ERROR")
                else:
                    log(L("✓ 下载组件 modelscope / huggingface_hub 已安装",
                          "Download libraries modelscope / huggingface_hub installed"))

            if _CANCEL.is_set():
                raise KeyboardInterrupt()

            if "ffmpeg" in bad or "ffprobe" in bad:
                _set(phase=L("补齐 FFmpeg / FFprobe", "Installing FFmpeg / FFprobe"))
                log(L("→ 下载免安装 FFmpeg（约 120~200 MB，仅首次）…",
                      "→ Downloading portable FFmpeg (~120-200 MB, first time only)..."))
                if download_ffmpeg():
                    log(L("✓ FFmpeg 组件已就位", "FFmpeg components ready"))
                elif not _CANCEL.is_set():
                    log(L("✗ FFmpeg 自动下载失败，可换网络重试或手动放到 runtime 目录",
                          "FFmpeg auto-download failed; retry with another network or place files in the runtime folder"), "ERROR")
                else:
                    raise KeyboardInterrupt()

            if _CANCEL.is_set():
                raise KeyboardInterrupt()

            if "webview2" in bad and download_webview2:
                _set(phase=L("补齐 WebView2 运行时（可选）", "Installing WebView2 runtime (optional)"))
                if download_webview2():
                    log(L("✓ WebView2 运行时已安装，重启程序后启用嵌入式窗口",
                          "WebView2 runtime installed; restart the app to use the embedded window"))
                elif not _CANCEL.is_set():
                    log(L("✗ WebView2 运行时安装失败，程序仍可用浏览器窗口启动",
                          "WebView2 install failed; browser window fallback still works"), "WARN")
                else:
                    raise KeyboardInterrupt()

            if _CANCEL.is_set():
                raise KeyboardInterrupt()
            log(L("✓ 补齐流程结束，请重新点「环境检测」确认结果。",
                  "Repair finished. Click Environment Check again to confirm."))
            _set(done_status="success")
        except KeyboardInterrupt:
            log(L("已停止补齐", "Repair stopped"), "WARN")
            _set(done_status="stopped")
        except Exception as exc:
            log(L(f"补齐异常：{exc}", f"Repair error: {exc}"), "ERROR")
            if not _CANCEL.is_set():
                _set(done_status="failed")
        finally:
            clear_progress()
            ACTIVE["resp"] = None
            ACTIVE["proc"] = None
            # stop() 已置 stopped 时不要覆盖；否则仅收尾 running/phase。
            with _LOCK:
                _STATE["running"] = False
                _STATE["phase"] = ""

    global _WORKER
    _WORKER = threading.Thread(target=run, daemon=True, name="jv-env-repair")
    _WORKER.start()
    return True


def stop() -> None:
    """请求停止：立即掐断 HTTP/子进程、删半截文件、翻转状态，不等 worker 走完。"""
    _CANCEL.set()
    _abort_active_io()
    _cleanup_partial()
    clear_progress()
    with _LOCK:
        # 立即置为停止态，前端轮询下一拍就结束，不再显示「正在停止」。
        if _STATE["done_status"] == "running":
            _STATE["done_status"] = "stopped"
        _STATE["running"] = False
        _STATE["phase"] = ""
    log(L("已停止补齐，未完成的下载分片已清理。", "Repair stopped; partial downloads cleaned."), "WARN")
