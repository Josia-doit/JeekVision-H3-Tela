# -*- coding: utf-8 -*-
"""工具定位层：PATH 注入、ffmpeg/ffprobe 等依赖查找、CUDA/cuBLAS 运行库检查。

（P2 自 app.py 迁出；原实现保持逐字不变。）"""

import os, shutil, site, subprocess, sys
from pathlib import Path
from typing import Any
from jeekvision.core import state
from jeekvision.core.state import BIN_DIR, RUNTIME_DIR
from jeekvision.core.config import load_config


def refresh_windows_path() -> None:
    if os.name != "nt":
        return
    try:
        import winreg  # type: ignore

        parts: list[str] = []
        for root, subkey in (
            (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
            (winreg.HKEY_CURRENT_USER, r"Environment"),
        ):
            try:
                with winreg.OpenKey(root, subkey) as key:
                    val, _ = winreg.QueryValueEx(key, "Path")
                    if val:
                        parts.append(os.path.expandvars(str(val)))
            except OSError:
                pass
        if parts:
            os.environ["PATH"] = str(RUNTIME_DIR) + os.pathsep + str(BIN_DIR) + os.pathsep + os.pathsep.join(parts)
    except Exception:
        pass


def find_tool(name: str) -> str:
    exe_name = f"{name}.exe" if os.name == "nt" else name
    # 先查统一依赖目录 runtime/（新下载落点），再查引擎目录 engines/bin（兼容旧安装），
    # 都不在才回退系统 PATH。换引擎删掉 engines/ 后依赖仍可用。
    for base in (RUNTIME_DIR, BIN_DIR):
        local_bin = base / exe_name
        if local_bin.is_file():
            return str(local_bin)
    found = shutil.which(name)
    if found:
        return found
    refresh_windows_path()
    return shutil.which(name) or ""


def migrate_legacy_tools_to_runtime() -> dict[str, list[str]]:
    """把旧版留在 engines/bin 的 ffmpeg 依赖整套迁到 runtime/，让存量用户换引擎不丢依赖。

    迁移清单 = 两个 exe + ffmpeg 运行所需 DLL（libav* / sw*）。DLL 与 exe 同放 runtime/
    后按 exe 所在目录天然解析，不再依赖 engines/bin 的 PATH。默认"移动"（源删掉），
    使 engines/bin 恢复官方纯净结构；runtime 已有同名文件时只删源副本，不覆盖。
    只在启动时调用（文件未被占用），批量移动很快完成。返回实际处理的文件名。
    """
    migrated: list[str] = []
    tools = [f"{stem}.exe" if os.name == "nt" else stem for stem in ("ffmpeg", "ffprobe")]
    dll_prefixes = ("avcodec-", "avdevice-", "avfilter-", "avformat-", "avutil-", "swresample-", "swscale-")
    names = tools + [p.name for p in BIN_DIR.glob("*.dll")
                     if p.name.lower().startswith(dll_prefixes)] if os.name == "nt" else tools
    for name in names:
        src, dst = BIN_DIR / name, RUNTIME_DIR / name
        try:
            if not src.is_file() or src.resolve() == dst.resolve():
                continue
            if not dst.is_file():
                shutil.move(str(src), str(dst))
            else:
                src.unlink()  # runtime 已有，删 bin 副本即可
            migrated.append(name)
        except OSError:
            pass
    return {"migrated": migrated}


# 引擎自带 CUDA 运行库：cu134/cu128 构建分别带 cudart64_13+cublasLt64_13 / _12。
# 按「cudart 与 cublasLt 各有一个版本」判定即可，不写死单一版本号；引擎目录里自带的就算就绪，
# tela 是 C++ CLI 直接用这些 DLL，不需要 pip 的 nvidia-* Python 轮子（那会白白下载数百 MB）。
CUDA_DLL_GROUPS = (
    ("cudart", ("cudart64_13.dll", "cudart64_12.dll")),
    ("cublasLt", ("cublasLt64_13.dll", "cublasLt64_12.dll")),
)


def discover_nvidia_cuda_bin_dirs() -> list[Path]:
    """Discovers unmodified official NVIDIA CUDA 12 runtime directories (pip packages & CUDA Toolkit)."""
    if os.name != "nt":
        return []
    found: list[Path] = []
    seen: set[str] = set()

    def _add(p: Path) -> None:
        if p.is_dir():
            key = str(p.resolve()).lower()
            if key not in seen:
                seen.add(key)
                found.append(p)

    site_roots: list[Path] = []
    try:
        for sp in site.getsitepackages():
            site_roots.append(Path(sp))
    except Exception:
        pass
    try:
        usp = site.getusersitepackages()
        if usp:
            site_roots.append(Path(usp))
    except Exception:
        pass
    for sp in sys.path:
        if sp:
            site_roots.append(Path(sp))

    cfg_models = load_config().get("models_dir", "")
    if cfg_models:
        mp = Path(cfg_models)
        site_roots.extend([
            mp.parent.parent / "python_embeded" / "Lib" / "site-packages",
            mp.parent / "venv" / "Lib" / "site-packages",
        ])

    for root in site_roots:
        for rel in (
            Path("nvidia") / "cuda_runtime" / "bin",
            Path("nvidia") / "cublas" / "bin",
            Path("torch") / "lib",
        ):
            _add(root / rel)

    cuda_root = Path(r"C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA")
    if cuda_root.is_dir():
        for ver_dir in sorted(cuda_root.glob("v12.*"), reverse=True):
            _add(ver_dir / "bin")

    return found


def inject_nvidia_cuda_paths() -> list[Path]:
    """Prepends discovered official CUDA 12 runtime bin dirs to process PATH (zero DLL copying)."""
    dirs = discover_nvidia_cuda_bin_dirs()
    if not dirs:
        return []
    cur_parts = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p]
    cur_norm = {p.rstrip("\\/").lower() for p in cur_parts}
    to_prepend = [str(d) for d in dirs if str(d).rstrip("\\/").lower() not in cur_norm]
    if to_prepend:
        os.environ["PATH"] = os.pathsep.join(to_prepend + cur_parts)
    return dirs


def check_cuda_runtime_details() -> dict[str, Any]:
    if os.name != "nt":
        return {"ok": True, "missing_dlls": []}
    inject_nvidia_cuda_paths()
    path_dirs = [Path(p) for p in os.environ.get("PATH", "").split(os.pathsep) if p]
    search_dirs = [BIN_DIR] + path_dirs
    missing: list[str] = []
    # 每组（cudart / cublasLt）任一个版本在引擎目录或 PATH 里即算就绪。
    for _group, names in CUDA_DLL_GROUPS:
        if not any((d / n).is_file() for d in search_dirs for n in names):
            missing.append(names[0])
    return {"ok": len(missing) == 0, "missing_dlls": missing}


def check_cublas_installed() -> bool:
    return bool(check_cuda_runtime_details()["ok"])


def _find_nvidia_smi() -> str:
    smi = shutil.which("nvidia-smi")
    if not smi and os.name == "nt":
        sys32_smi = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "nvidia-smi.exe"
        if sys32_smi.is_file():
            smi = str(sys32_smi)
    return smi or ""


def _parse_compute_cap(raw: str) -> int:
    s = (raw or "").strip()
    if not s:
        return 0
    try:
        if "." in s:
            maj, minor = s.split(".", 1)
            return int(maj) * 10 + int(minor[:1])
        return int(s)
    except Exception:
        return 0


def ffmpeg_has_libx264(exe_path: str) -> bool:
    """探测 ffmpeg 是否带 libx264 编码器。找不到/无法执行时返回 False。"""
    if not exe_path or not Path(exe_path).is_file():
        return False
    try:
        # 先确认确实是 ffmpeg（ffprobe 的 -encoders 也会列出 libx264，需排除）。
        ver = subprocess.run(
            [exe_path, "-version"], capture_output=True, text=True, timeout=15,
        )
        if "ffmpeg version" not in (ver.stdout or ""):
            return False
        out = subprocess.run(
            [exe_path, "-hide_banner", "-encoders"],
            capture_output=True, text=True, timeout=15,
        )
        return "libx264" in (out.stdout or "")
    except Exception:
        return False
