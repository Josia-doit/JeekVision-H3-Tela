"""Environment discovery for first-run onboarding.

Detects ComfyUI installations (portable & desktop), usable Python interpreters,
and the built-in environment. Detection is read-only; configuration is applied
by the existing setup APIs.
"""
from __future__ import annotations

import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

PACKAGE_DIR = Path(__file__).resolve().parent
ROOT_DIR = PACKAGE_DIR.parent
WORKSPACE_DIR = ROOT_DIR.parent


def _probe_python(exe: Path | str) -> dict[str, Any] | None:
    """Run the interpreter once; return version/path when it is Python 3.9+."""
    p = Path(exe)
    if not p.is_file():
        return None
    try:
        r = subprocess.run(
            [str(p), "-c", "import sys;print('%d.%d.%d' % sys.version_info[:3]);print(sys.executable)"],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=8,
        )
        lines = [x.strip() for x in (r.stdout or "").splitlines() if x.strip()]
        if r.returncode != 0 or not lines:
            return None
        ver = lines[0]
        m = re.match(r"^(\d+)\.(\d+)\.(\d+)", ver)
        if not m or (int(m.group(1)), int(m.group(2))) < (3, 9):
            return None
        return {"path": str(p), "version": ver, "real_path": lines[1] if len(lines) > 1 else str(p)}
    except (OSError, subprocess.SubprocessError):
        return None


def _deps_python(py: dict[str, Any] | None) -> dict[str, Any]:
    """Check whether a interpreter already has the UI dependencies installed."""
    if not py:
        return {"ok": False, "missing": [], "checked": False}
    try:
        r = subprocess.run(
            [py["path"], "-c", "import fastapi,uvicorn,multipart,requests;print('OK')"],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10,
        )
        ok = r.returncode == 0 and "OK" in (r.stdout or "")
        return {"ok": ok, "checked": True, "missing": [] if ok else ["fastapi/uvicorn/multipart/requests"]}
    except (OSError, subprocess.SubprocessError):
        return {"ok": False, "checked": True, "missing": ["无法执行探测"]}


def find_pythons() -> list[dict[str, Any]]:
    """Discover usable Python interpreters, de-duplicated by resolved path."""
    found: dict[str, dict[str, Any]] = {}

    def add(exe: Path | str, source: str) -> None:
        info = _probe_python(exe)
        if not info:
            return
        key = str(Path(info["real_path"]).resolve()).lower()
        if key in found:
            found[key].setdefault("sources", []).append(source)
            return
        info["source"] = source
        info["sources"] = [source]
        info["deps"] = _deps_python(info)
        found[key] = info

    # 1. Built-in embedded Python shipped inside the project directory.
    add(ROOT_DIR / "runtime" / "python_embeded" / "python.exe", "runtime 内置 python_embeded")
    add(ROOT_DIR / "python_embeded" / "python.exe", "项目内置 python_embeded")

    # 2. Windows py.exe launcher (works even when python is not on PATH).
    py_launcher = shutil.which("py.exe")
    if py_launcher:
        try:
            r = subprocess.run([py_launcher, "-3", "-c", "import sys;print(sys.executable)"],
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=8)
            if r.returncode == 0 and (r.stdout or "").strip():
                add((r.stdout or "").strip().splitlines()[0], "系统 py 启动器")
        except (OSError, subprocess.SubprocessError):
            pass

    # 3. PATH.
    for name in ("python.exe", "python3.exe", "python"):
        which = shutil.which(name)
        if which:
            add(which, "系统 PATH")

    # 4. Registry PythonCore (HKCU/HKLM, including WOW6432Node).
    try:
        import winreg  # noqa: PLC0415
        roots = [
            (winreg.HKEY_CURRENT_USER, r"Software\Python\PythonCore"),
            (winreg.HKEY_LOCAL_MACHINE, r"Software\Python\PythonCore"),
            (winreg.HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Python\PythonCore"),
        ]
        for hive, sub in roots:
            try:
                key = winreg.OpenKey(hive, sub)
            except OSError:
                continue
            i = 0
            while True:
                try:
                    vers = winreg.EnumKey(key, i); i += 1
                except OSError:
                    break
                try:
                    install = winreg.OpenKey(key, f"{vers}\\InstallPath")
                    try:
                        exe = winreg.QueryValueEx(install, "ExecutablePath")[0]
                    except OSError:
                        exe = ""
                    if not exe:
                        default = winreg.QueryValueEx(install, "")[0]
                        exe = str(Path(default) / "python.exe")
                    add(exe, f"注册表 PythonCore {vers}")
                except OSError:
                    continue
    except ImportError:
        pass

    # 5. Common user-local and ComfyUI portable locations (shallow only).
    for base in (Path.home(), Path("C:/Users")):
        if base == Path("C:/Users") and not base.is_dir():
            continue
        users = [base] if base != Path("C:/Users") else [p for p in base.iterdir() if p.is_dir()]
        for u in users:
            for pattern in ("AppData/Local/Programs/Python/Python3*/python.exe",
                            "anaconda3/python.exe", "miniconda3/python.exe",
                            "scoop/apps/python/current/python.exe"):
                for exe in sorted(u.glob(pattern), reverse=True)[:3]:
                    add(exe, f"用户目录 {u.name}")
            add(u / ".workbuddy" / "binaries" / "python" / "python.exe", f"WorkBuddy {u.name}")

    return sorted(found.values(), key=lambda x: (not x["deps"]["ok"], x["path"].lower()))


def _from_env_models() -> Path | None:
    """Infer the ComfyUI root from TELA_MODELS / H3_MODELS / COMFYUI_* pointing into .../ComfyUI/models."""
    for key in ("TELA_MODELS", "H3_MODELS", "COMFYUI_MODELS", "COMFYUI_PATH", "COMFYUI_DIR"):
        raw = os.environ.get(key, "").strip().strip('"')
        if not raw:
            continue
        p = Path(raw)
        # .../ComfyUI/models -> .../ComfyUI ; .../ComfyUI -> itself
        for candidate in (p, p.parent if p.name.lower() == "models" else p):
            if (candidate / "extra_model_paths.yaml").is_file() or (candidate / "main.py").is_file():
                return candidate
            if (candidate / "models").is_dir() and (candidate / "ComfyUI").is_dir():
                return candidate / "ComfyUI"
    return None


def _score_comfy(root: Path) -> int:
    """Higher score = more confident this is a real ComfyUI installation."""
    score = 0
    for f in ("main.py", "extra_model_paths.yaml", "execution.py", "nodes.py", "requirements.txt"):
        if (root / f).is_file():
            score += 2
    for d in ("models", "custom_nodes", "user", "input", "output", "web"):
        if (root / d).is_dir():
            score += 1
    if (root / "python_embeded" / "python.exe").is_file():
        score += 3
    if (root.parent / "python_embeded" / "python.exe").is_file():
        score += 3
    return score


def find_comfyui() -> list[dict[str, Any]]:
    """Discover ComfyUI installs. Read-only, shallow; never walks whole disks."""
    found: dict[str, dict[str, Any]] = {}

    def add(root: Path | str, source: str) -> None:
        p = Path(root).resolve()
        if not p.is_dir() or str(p).lower() in found:
            return
        score = _score_comfy(p)
        if score < 4:
            return
        models = p / "models"
        if models.is_dir():
            has_models = any((models / d).is_dir() for d in ("diffusion_models", "text_encoders", "vae", "loras", "checkpoints", "unet"))
        else:
            has_models = False
        portable_py = p.parent / "python_embeded" / "python.exe"
        if not portable_py.is_file():
            portable_py = p / "python_embeded" / "python.exe"
        found[str(p).lower()] = {
            "path": str(p), "source": source, "score": score,
            "models_dir": str(models) if models.is_dir() else "",
            "has_models": has_models,
            "python": _probe_python(portable_py) if portable_py.is_file() else None,
        }

    # 1. Environment variable reverse inference (most reliable on this machine).
    env_root = _from_env_models()
    if env_root:
        add(env_root, "环境变量反推 (TELA_MODELS / COMFYUI_*)")

    # 2. Explicit candidate paths, including sibling workspace of JeekVision.
    candidates = [
        WORKSPACE_DIR / "COMFYUI-TEST" / "ComfyUI",
        ROOT_DIR / "ComfyUI" / "ComfyUI",
        ROOT_DIR / "ComfyUI_windows_portable" / "ComfyUI",
        Path("C:/ComfyUI_windows_portable/ComfyUI"),
        Path("C:/ComfyUI/ComfyUI"),
        Path("E:/ComfyUI_windows_portable/ComfyUI"),
        Path("E:/COMFYUI-TEST/ComfyUI"),
        Path("D:/COMFYUI-TEST/ComfyUI"),
        Path("F:/COMFYUI-TEST/ComfyUI"),
    ]
    for c in candidates:
        add(c, "候选路径")

    # 3. ComfyUI desktop/portable cache breadcrumbs (shallow, no full-disk scan).
    cache_bases = [
        Path(os.environ.get("APPDATA", "")) / "ComfyUI",
        Path(os.environ.get("LOCALAPPDATA", "")) / "ComfyUI",
        Path(os.environ.get("APPDATA", "")) / "comfy",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "ComfyUI",
        Path.home() / ".comfy",
    ]
    for base in cache_bases:
        if not base.is_dir():
            continue
        # Desktop version stores an install marker or config.json with a root path.
        for cfg in list(base.glob("*.json"))[:10]:
            try:
                import json
                data = json.loads(cfg.read_text(encoding="utf-8", errors="replace"))
                for value in ([data] if isinstance(data, dict) else data):
                    if not isinstance(value, dict):
                        continue
                    for k in ("installPath", "comfyui_path", "root", "path", "basePath"):
                        v = value.get(k)
                        if isinstance(v, str) and len(v) > 6:
                            add(Path(v) / "ComfyUI" if not Path(v).name == "ComfyUI" else v, "桌面版缓存反推")
            except (OSError, ValueError):
                continue

    # 4. Shallow drive-root scan for *ComfyUI* directories (top 2 levels only).
    for drive in ("C", "D", "E", "F"):
        base = Path(f"{drive}:/")
        if not base.is_dir():
            continue
        try:
            children = [p for p in base.iterdir() if p.is_dir()]
        except OSError:
            continue
        for child in children:
            if "comfy" not in child.name.lower():
                continue
            add(child, "盘符浅层扫描")
            for sub in list(child.iterdir())[:12]:
                if sub.is_dir() and "comfy" in sub.name.lower():
                    add(sub, "盘符浅层扫描")

    return sorted(found.values(), key=lambda x: (-x["score"], x["path"].lower()))


def detect() -> dict[str, Any]:
    """Full environment snapshot for the first-run wizard."""
    cfg_path = ROOT_DIR / "jeekvision_config.json"
    cfg: dict[str, Any] = {}
    if cfg_path.is_file():
        try:
            import json
            cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            cfg = {}
    pythons = find_pythons()
    comfy = find_comfyui()
    # 当前真正在跑本程序的解释器（绿色版=程序自带 python_embeded，系统版=PATH/注册表）。
    # 绿色版展示本程序路径（ROOT_DIR），系统版展示解释器安装目录（sys.prefix）。
    cur_exe = Path(sys.executable).resolve()
    try:
        cur_exe.relative_to(ROOT_DIR)
        is_portable = True
    except ValueError:
        is_portable = False
    active_python = {
        "path": str(cur_exe),
        "version": platform.python_version(),
        "portable": is_portable,
        "display_path": str(ROOT_DIR) if is_portable else (sys.prefix or str(cur_exe.parent)),
    }
    return {
        "onboarding_done": bool(cfg.get("onboarding_done", False)),
        "user_mode": cfg.get("user_mode", ""),
        "configured_models_dir": cfg.get("models_dir", ""),
        "active_python": active_python,
        "comfyui": comfy,
        "pythons": pythons,
        "recommended": {
            "comfyui": comfy[0]["path"] if comfy else "",
            "python": next((p["path"] for p in pythons if p["deps"]["ok"]), ""),
            "builtin_python": next((p["path"] for p in pythons if "内置" in p.get("source", "")), ""),
        },
        "root_dir": str(ROOT_DIR),
        "workspace_dir": str(WORKSPACE_DIR),
    }
