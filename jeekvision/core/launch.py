# -*- coding: utf-8 -*-
"""进程与窗口生命周期：空闲端口探测、监听端口解析、独立窗口开关、运行端口记录、首屏预热。"""
from __future__ import annotations

from pathlib import Path

from jeekvision.core.state import ROOT_DIR
from jeekvision.core.engine import get_cached_doctor
from jeekvision.core.gpuenv import list_windows_drives
from jeekvision.core.config import load_config
import os

import socket

import subprocess

import sys

import time

import webbrowser


_WV2_HOST_DIR = ROOT_DIR / "jeekvision" / "webview2"
_WV2_PROFILE = ROOT_DIR / "data" / "app-window-profile-wv2"
_WV2_MARKER = "--jv-wv2-host"
_WINDOW_READY_FLAG = ROOT_DIR / "data" / "window_ready.txt"


def _clear_window_ready() -> None:
    """开窗前清除就绪标记，避免启动器 Splash 命中上一次的残留标记。"""
    try:
        _WINDOW_READY_FLAG.unlink(missing_ok=True)
    except OSError:
        pass


def _mark_window_ready() -> None:
    """真实窗口已显示时落标记，供启动器 Splash 精确收尾。"""
    try:
        _WINDOW_READY_FLAG.parent.mkdir(parents=True, exist_ok=True)
        _WINDOW_READY_FLAG.write_text(str(int(time.time())), encoding="ascii")
    except OSError:
        pass


def _webview2_installed() -> bool:
    """只检测 WebView2 Runtime 是否已安装，不触发下载。"""
    if os.name != "nt":
        return False
    import winreg
    subs = (
        r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    )
    for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        for sub in subs:
            try:
                with winreg.OpenKey(root, sub) as h:
                    if winreg.QueryValueEx(h, "pv")[0]:
                        return True
            except OSError:
                pass
    for base in (os.environ.get("ProgramFiles(x86)", ""), os.environ.get("ProgramFiles", "")):
        if base and (Path(base) / r"Microsoft\EdgeWebView\Application\msedgewebview2.exe").is_file():
            return True
    return False


def _webview2_host_ready() -> bool:
    d = _WV2_HOST_DIR
    return all((d / f).is_file() for f in (
        "host.py", "clr.py", "lib/Microsoft.Web.WebView2.Core.dll",
        "lib/Microsoft.Web.WebView2.WinForms.dll", "lib/WebView2Loader.dll",
        "pythonnet/runtime/Python.Runtime.dll",
    ))


def _open_webview2_window(url: str) -> bool:
    try:
        cmd = [
            sys.executable, str(_WV2_HOST_DIR / "host.py"),
            "--url=" + url,
            "--storage=" + str(_WV2_PROFILE),
        ]
        cmd.append(_WV2_MARKER)
        subprocess.Popen(cmd, cwd=str(ROOT_DIR))
        print(f"[吉客视界] 窗口内核: WebView2 薄壳（{_WV2_PROFILE}）")
        return True
    except Exception:
        return False


def _close_webview2_host() -> bool:
    """按宿主标记精确杀宿主及其 WebView2 后代进程树，不碰用户自己的浏览器。"""
    ps = (
        "$rows=@(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine); "
        f"$roots=@($rows | Where-Object {{ $_.CommandLine -like '*{_WV2_MARKER}*' -and $_.Name -like 'python*' }} | ForEach-Object {{ [int]$_.ProcessId }}); "
        "$t=New-Object 'System.Collections.Generic.HashSet[int]'; "
        "foreach($r in $roots){[void]$t.Add($r)}; "
        "$ch=$true; while($ch){$ch=$false; foreach($p in $rows){$i=[int]$p.ProcessId; $par=[int]$p.ParentProcessId; "
        "if(-not $t.Contains($i) -and $t.Contains($par)){[void]$t.Add($i); $ch=$true}}}; "
        "foreach($i in ($t | Sort-Object -Descending)){Stop-Process -Id $i -Force -ErrorAction SilentlyContinue}; "
        "if($t.Count){'closed '+$t.Count}else{'none'}"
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


def _wait_server_ready(url: str, timeout: float = 6.0) -> None:
    """等本地后端真正监听就绪再开窗；替代固定 sleep，正常可省下约 1 秒。"""
    import urllib.request
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with opener.open(url + "/api/status", timeout=0.5) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.08)


def _live_app_window() -> bool:
    """检测本程序前端窗口是否仍在运行，防止重复启动开出第二个窗口。"""
    if os.name != "nt":
        return False
    ps = (
        "$r=@(Get-CimInstance Win32_Process | Where-Object { "
        f"($_.Name -like 'python*' -and $_.CommandLine -like '*{_WV2_MARKER}*') -or "
        "($_.Name -in @('msedge.exe','chrome.exe') -and $_.CommandLine -like '*app-window-profile*')"
        "}); if($r.Count){'yes'}else{'no'}"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
            capture_output=True, text=True, timeout=10,
            creationflags=(subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0),
        )
        return (proc.stdout or "").strip() == "yes"
    except Exception:
        return False


def _open_app_window(url: str) -> None:
    if _live_app_window():
        return
    _clear_window_ready()
    _wait_server_ready(url)
    if os.name == "nt" and _webview2_installed() and _webview2_host_ready():
        if _open_webview2_window(url):
            return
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
                    _mark_window_ready()
                    return
                except Exception:
                    pass
    webbrowser.open(url)
    _mark_window_ready()


def _close_app_window() -> bool:
    """更新重启时关闭本程序自己打开的前端窗口（WebView2 薄壳优先，浏览器兜底）。

    两条路径都按本程序专用标记精确匹配进程树，不碰用户自己的浏览器窗口。
    由后端在进程退出前调用（前端 JS 已拿到响应）。返回是否命中并关闭了窗口。
    """
    if os.name != "nt":
        return False
    if _close_webview2_host():
        return True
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
