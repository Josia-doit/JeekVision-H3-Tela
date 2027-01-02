# -*- coding: utf-8 -*-
"""GPU 探测与引擎子进程环境：nvidia-smi 枚举、tela 子进程环境锁、模型目录桥接（VAE 无路径参数的聚合根）。

（P2 自 app.py 迁出；原实现保持逐字不变。）"""

import json, os, re, shutil, subprocess, threading, time
from jeekvision import sysmon
from pathlib import Path
from typing import Any
from jeekvision.core import state
from jeekvision.core.state import CACHE_DIR, DEFAULT_MODEL_DIR, DEFAULT_SPILL_DIR, ROOT_DIR
from jeekvision.core.config import load_config
from jeekvision.core.tools import _find_nvidia_smi, _parse_compute_cap, check_cublas_installed



def _probe_tela_doctor_json(models_dir: str = "", device: int = 0) -> tuple[dict[str, Any] | None, str]:
    if not (state.TELA_EXE.is_file() and check_cublas_installed()):
        return None, ""
    cmd = [str(state.TELA_EXE), "doctor", "--json", "--device", str(max(0, int(device)))]
    env = dict(os.environ)
    env["NO_COLOR"] = "1"
    # 不传 --models：它会禁用 COMFYUI_MODELS 只读回退目录，附加目录里的模型列不出来。
    _inject_engine_model_env(env)
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(state.TELA_EXE.parent),
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=12,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        raw_out = (proc.stdout or "").strip()
        full_raw = raw_out or (proc.stderr or "").strip()
        s_idx = raw_out.find("{")
        e_idx = raw_out.rfind("}")
        if s_idx != -1 and e_idx > s_idx:
            data = json.loads(raw_out[s_idx : e_idx + 1])
            if isinstance(data, dict):
                return data, full_raw
        return None, full_raw
    except Exception as exc:
        return None, f"doctor --json 调用异常: {exc}"



_GPU_LIST_CACHE_LOCK = threading.Lock()


_GPU_LIST_CACHE: dict[str, Any] = {"ts": 0.0, "cuda_vis": None, "gpus": None}


# ---- 附加目录模型可见性：VAE 智能只读根 ----------------------------------
# tela 只接受两个模型根：TELA_MODELS（主/可写）+ COMFYUI_MODELS（单个只读）。
# 主模型/LoRA/文本编码器/DWD/image-VAE 走绝对路径，能覆盖任意多附加目录；
# 但 video/audio VAE 没有命令行路径参数，只能按固定文件名从模型根里找。
# 粉丝常把 ComfyUI 模型目录加成附加目录（可能多个），这里把"含 VAE 的附加
# 目录"聚合成一个可被 COMFYUI_MODELS 接受的单一根，让任意多目录的 VAE 可见。
MODEL_BRIDGE_DIR = CACHE_DIR / "model_bridge"


# 附加目录里 tela 可能按裸名查找的所有模型类别（VAE 无 CLI 路径参数，必须落在模型根下）。
BRIDGE_CATEGORIES = (
    "vae", "vae_approx", "diffusion_models", "text_encoders", "loras",
    "model_patches", "controlnet", "refmods", "dials", "plato_keys",
    "latent_upscale_models", "upscale_models",
)


# 跨卷时只允许体积较小的 VAE 复制；大模型跨卷只做同卷硬链接，避免隐式复制几十 GB。
BRIDGE_COPY_CATEGORIES = {"vae", "vae_approx"}


def _vae_files_in(directory: str | Path) -> list[Path]:
    """List safetensors files under <directory>/vae/ (including nested subfolders)."""
    try:
        vdir = Path(directory) / "vae"
        if not vdir.is_dir():
            return []
        return [p for p in vdir.rglob("*.safetensors") if p.is_file()]
    except OSError:
        return []


def _build_vae_bridge(vae_dirs: list[str]) -> str:
    """Expose all attached dirs as one read-only root tela can read as COMFYUI_MODELS.

    VAEs (including nested ones) are always bridged, cross-volume via copy; other
    model categories are hardlinked on the same volume so bare-name lookups (refmod,
    dial, controlnet, LoRA, text encoder, ...) also resolve in extra dirs without
    extra disk usage. Returns the bridge root path, or "" if it could not be prepared.
    """
    bridge_root = MODEL_BRIDGE_DIR
    try:
        bridge_root.mkdir(parents=True, exist_ok=True)
    except OSError:
        return ""
    wanted: dict[tuple[str, str], Path] = {}
    for d in vae_dirs:
        for cat in BRIDGE_CATEGORIES:
            cdir = Path(d) / cat
            if not cdir.is_dir():
                continue
            for src in cdir.rglob("*.safetensors"):
                if src.is_file():
                    wanted.setdefault((cat, src.name.lower()), src)
    # Drop stale bridge files whose source is gone (model replaced/removed).
    try:
        for cat in BRIDGE_CATEGORIES:
            dcat = bridge_root / cat
            if not dcat.is_dir():
                continue
            keep = {name for (c, name) in wanted if c == cat}
            for dst in list(dcat.rglob("*.safetensors")):
                if dst.is_file() and dst.name.lower() not in keep:
                    dst.unlink()
    except OSError:
        pass
    for (cat, _name), src in wanted.items():
        dcat = bridge_root / cat
        try:
            dcat.mkdir(parents=True, exist_ok=True)
        except OSError:
            continue
        dst = dcat / src.name
        try:
            if dst.exists() and dst.stat().st_size == src.stat().st_size:
                continue  # already bridged (same file/size)
            if dst.exists():
                dst.unlink()
        except OSError:
            pass
        try:
            os.link(src, dst)  # same volume: hardlink, no extra space
        except OSError:
            if cat in BRIDGE_COPY_CATEGORIES:
                try:
                    shutil.copy2(src, dst)  # cross volume: VAEs are small, safe to copy
                except OSError:
                    pass
    return str(bridge_root)


def resolve_comfyui_models_root(cfg: dict[str, Any] | None = None) -> str:
    """Pick a single directory for tela's COMFYUI_MODELS (read-only fallback root).

    VAE files have no CLI path flag, so they must live under a model root. When
    VAEs are spread over several attached dirs, merge them into a bridge dir.
    With at most one VAE-bearing dir, point straight at it (zero overhead).
    Returns "" when no attached dir should be exposed (caller pops the env var).
    """
    try:
        mc = cfg if isinstance(cfg, dict) else load_config()
    except Exception:
        mc = {}
    dirs = [str(p) for p in (mc.get("model_dirs") or [mc.get("models_dir", "")]) if str(p).strip()]
    if len(dirs) < 2:
        return ""
    try:
        primary = os.path.normcase(os.path.abspath(str(mc.get("models_dir", "") or dirs[0])))
    except Exception:
        primary = str(mc.get("models_dir", "") or dirs[0]).lower()
    extras = [
        p for p in dirs
        if Path(p).is_dir() and os.path.normcase(os.path.abspath(p)) != primary
    ]
    if not extras:
        return ""
    vae_dirs = [d for d in extras if _vae_files_in(d)]
    if len(vae_dirs) <= 1:
        return vae_dirs[0] if vae_dirs else extras[0]
    bridge = _build_vae_bridge(vae_dirs)
    return bridge or vae_dirs[0]


# External env vars that can redirect tela model / cache resolution outside the
# program directory (stale installs on D:, Windows %LOCALAPPDATA%, HF cache, ...).
_STRAY_ENGINE_ENV_KEYS = (
    "TELA_MODELS", "COMFYUI_MODELS", "H3_MODELS", "COMFYUI_PATH", "COMFYUI_DIR",
    "TELA_CACHE", "TELA_SPILL_DIR", "TELA_WORK_DIR", "TELA_ASSETS_DIR",
    "HF_HOME", "HF_HUB_CACHE", "XDG_CACHE_HOME",
)


def _inject_engine_model_env(env: dict[str, str], cfg: dict[str, Any] | None = None) -> dict[str, str]:
    """Lock every tela subprocess to project-local model and cache roots.

    Models may come from exactly two places: the program's own models dir and
    extra dirs explicitly added in Model Manager. All inherited model/cache
    variables are stripped first, then replaced with paths rooted inside the
    program directory. TELA_OFFLINE=1 prevents the engine from fetching models
    into any Windows cache directory. Never pass --models: tela disables the
    COMFYUI_MODELS fallback root when --models is present.
    """
    for _k in _STRAY_ENGINE_ENV_KEYS:
        env.pop(_k, None)
    try:
        _mc = cfg if isinstance(cfg, dict) else load_config()
        _primary = str(_mc.get("models_dir", "") or "").strip()
        _dirs = [str(p) for p in (_mc.get("model_dirs") or [_primary]) if str(p).strip()]
        if not _dirs:
            _dirs = [str(DEFAULT_MODEL_DIR)]
        env["TELA_MODELS"] = _primary or _dirs[0]
        _comfy_root = resolve_comfyui_models_root(_mc)
        if _comfy_root:
            env["COMFYUI_MODELS"] = _comfy_root
        env["TELA_SPILL_DIR"] = str(_mc.get("spill_dir") or "").strip() or str(DEFAULT_SPILL_DIR)
    except Exception:
        env["TELA_MODELS"] = str(DEFAULT_MODEL_DIR)
        env["TELA_SPILL_DIR"] = str(DEFAULT_SPILL_DIR)
    env["TELA_CACHE"] = str(CACHE_DIR / "tela")
    env["TELA_WORK_DIR"] = str(CACHE_DIR / "serve")
    env["HF_HOME"] = str(CACHE_DIR / "hf")
    env["HF_HUB_CACHE"] = str(CACHE_DIR / "hf" / "hub")
    env["XDG_CACHE_HOME"] = str(CACHE_DIR / "xdg")
    env["TELA_OFFLINE"] = "1"
    return env


def _query_nvidia_smi_gpus() -> list[dict[str, Any]]:
    smi = _find_nvidia_smi()
    if not smi:
        return []
    try:
        proc = subprocess.run(
            [smi, "--query-gpu=index,name,driver_version,memory.total,memory.free,compute_cap", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=6,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        gpus: list[dict[str, Any]] = []
        for raw_line in (proc.stdout or "").strip().splitlines():
            parts = [x.strip() for x in raw_line.split(",")]
            if len(parts) < 5:
                continue
            try:
                phys_idx = int(parts[0])
            except ValueError:
                phys_idx = len(gpus)
            cc = _parse_compute_cap(parts[5]) if len(parts) >= 6 else 0
            v_tot = round(float(parts[3]) / 1024.0, 1) if parts[3] else 0.0
            v_free = round(float(parts[4]) / 1024.0, 1) if parts[4] else 0.0
            gpus.append({
                "index": len(gpus),
                "physical_index": phys_idx,
                "name": parts[1],
                "driver_version": parts[2],
                "vram_total_gb": v_tot,
                "vram_free_gb": v_free,
                "gpu_cc": cc,
                "cc_supported": cc == 0 or cc >= 86 or cc == 75,
                "is_blackwell": cc >= 120,
                "recommended_precision": "nvfp4" if cc >= 120 else "int4",
            })
        return gpus
    except Exception:
        return []


def enumerate_nvidia_gpus(force_refresh: bool = False) -> list[dict[str, Any]]:
    """Enumerates all CUDA-visible NVIDIA GPUs aligned to tela `--device N` ordinals."""
    cuda_vis = os.environ.get("CUDA_VISIBLE_DEVICES", "").strip()
    now = time.monotonic()
    if not force_refresh:
        with _GPU_LIST_CACHE_LOCK:
            if (
                _GPU_LIST_CACHE["gpus"] is not None
                and _GPU_LIST_CACHE["cuda_vis"] == cuda_vis
                and (now - _GPU_LIST_CACHE["ts"]) <= 15.0
            ):
                return [dict(g) for g in _GPU_LIST_CACHE["gpus"]]

    smi_gpus = _query_nvidia_smi_gpus()
    drv_ver = smi_gpus[0]["driver_version"] if smi_gpus else ""

    # Respect CUDA_VISIBLE_DEVICES filtering/reordering so ordinal index matches tela `--device N`
    if cuda_vis and smi_gpus:
        tokens = [t.strip() for t in cuda_vis.split(",") if t.strip()]
        if tokens == ["-1"] or tokens == ["NoDevFiles"]:
            visible: list[dict[str, Any]] = []
        elif all(t.isdigit() for t in tokens):
            by_phys = {g["physical_index"]: g for g in smi_gpus}
            visible = []
            for tok in tokens:
                p = int(tok)
                if p in by_phys:
                    rec = dict(by_phys[p])
                    rec["index"] = len(visible)
                    visible.append(rec)
        else:
            visible = smi_gpus[: max(1, len(tokens))]
    else:
        visible = smi_gpus

    # On multi-GPU hosts, reconcile exact CUDA device ordinals & cc via `tela doctor --json --device N`
    if len(visible) > 1 and state.TELA_EXE.is_file() and check_cublas_installed():
        reconciled: list[dict[str, Any]] = []
        for idx in range(len(visible)):
            data, _ = _probe_tela_doctor_json("", device=idx)
            gpu = (data or {}).get("gpu") or {}
            if gpu.get("ok") is False and not gpu.get("name"):
                continue
            base = dict(visible[idx])
            if gpu.get("name"):
                base["name"] = str(gpu["name"])
            if gpu.get("cc") is not None:
                base["gpu_cc"] = int(gpu["cc"])
            if gpu.get("vram_total_mb"):
                base["vram_total_gb"] = round(float(gpu["vram_total_mb"]) / 1024.0, 1)
            if gpu.get("vram_free_mb"):
                base["vram_free_gb"] = round(float(gpu["vram_free_mb"]) / 1024.0, 1)
            cc = int(base.get("gpu_cc") or 0)
            base["index"] = idx
            base["driver_version"] = base.get("driver_version") or drv_ver
            base["cc_supported"] = cc == 0 or cc >= 86 or cc == 75
            base["is_blackwell"] = cc >= 120
            base["recommended_precision"] = "nvfp4" if cc >= 120 else "int4"
            reconciled.append(base)
        if reconciled:
            visible = reconciled
    elif not visible and state.TELA_EXE.is_file() and check_cublas_installed():
        for idx in range(8):
            data, _ = _probe_tela_doctor_json("", device=idx)
            gpu = (data or {}).get("gpu") or {}
            if not gpu.get("name"):
                break
            cc = int(gpu.get("cc") or 0)
            visible.append({
                "index": idx,
                "physical_index": idx,
                "name": str(gpu["name"]),
                "driver_version": drv_ver,
                "vram_total_gb": round(float(gpu.get("vram_total_mb") or 0) / 1024.0, 1),
                "vram_free_gb": round(float(gpu.get("vram_free_mb") or 0) / 1024.0, 1),
                "gpu_cc": cc,
                "cc_supported": cc == 0 or cc >= 86 or cc == 75,
                "is_blackwell": cc >= 120,
                "recommended_precision": "nvfp4" if cc >= 120 else "int4",
            })

    with _GPU_LIST_CACHE_LOCK:
        _GPU_LIST_CACHE["ts"] = time.monotonic()
        _GPU_LIST_CACHE["cuda_vis"] = cuda_vis
        _GPU_LIST_CACHE["gpus"] = [dict(g) for g in visible]
    return visible


def get_active_gpu_device(cfg: dict[str, Any] | None = None, gpus: list[dict[str, Any]] | None = None) -> int:
    conf = cfg if cfg is not None else load_config()
    try:
        dev = max(0, int(conf.get("gpu_device") or 0))
    except (TypeError, ValueError):
        dev = 0
    if gpus is not None and gpus and dev >= len(gpus):
        dev = 0
    return dev


def get_host_memory_info() -> dict[str, float]:
    """Reads real physical RAM AND Windows total/available commit memory (RAM + PageFile)."""
    info = {
        "ram_total_gb": 0.0,
        "ram_avail_gb": 0.0,
        "commit_total_gb": 0.0,
        "commit_avail_gb": 0.0,
        "pagefile_gb": 0.0,
    }
    if os.name == "nt":
        try:
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(stat)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                info["ram_total_gb"] = round(stat.ullTotalPhys / (1024**3), 1)
                info["ram_avail_gb"] = round(stat.ullAvailPhys / (1024**3), 1)
                info["commit_total_gb"] = round(stat.ullTotalPageFile / (1024**3), 1)
                info["commit_avail_gb"] = round(stat.ullAvailPageFile / (1024**3), 1)
                info["pagefile_gb"] = round(max(0.0, (stat.ullTotalPageFile - stat.ullTotalPhys) / (1024**3)), 1)
                return info
        except Exception:
            pass
    else:
        try:
            pages = os.sysconf("SC_PHYS_PAGES")
            page_size = os.sysconf("SC_PAGE_SIZE")
            total = round((pages * page_size) / (1024**3), 1)
            info["ram_total_gb"] = total
            info["commit_total_gb"] = total
        except Exception:
            pass
    return info


def list_windows_drives() -> list[dict[str, Any]]:
    drives: list[dict[str, Any]] = []
    if os.name == "nt":
        media_map = sysmon._probe_media_map()
        for letter in "CDEFGHIJ":
            root = Path(f"{letter}:\\")
            if root.exists():
                try:
                    usage = shutil.disk_usage(str(root))
                    info = media_map.get(letter, {})
                    drives.append({
                        "drive": f"{letter}:",
                        "default_dir": f"{letter}:\\Tela_Models",
                        "free_gb": round(usage.free / (1024**3), 1),
                        "total_gb": round(usage.total / (1024**3), 1),
                        "media": info.get("media", ""),
                        "bus": info.get("bus", ""),
                    })
                except OSError:
                    pass
    else:
        usage = shutil.disk_usage(str(ROOT_DIR))
        drives.append({
            "drive": "/",
            "default_dir": str(ROOT_DIR / "models"),
            "free_gb": round(usage.free / (1024**3), 1),
            "total_gb": round(usage.total / (1024**3), 1),
        })
    return drives


def _engine_subprocess_env(exe: Path) -> dict[str, str]:
    env = dict(os.environ)
    # Git Bash / MSYS launches pass a colon-separated PATH; native tela.exe needs ';'.
    raw = env.get("PATH", "")
    parts = [p for p in raw.split(";") if p]
    if os.name == "nt" and len(parts) <= 1:
        # 从冒号分隔的混合 PATH 中提取盘符路径。Windows 盘符路径自身含冒号，
        # 故以「:盘符\」作为段边界切分，丢弃 POSIX 段（如 /usr/bin）。
        wins: list[str] = []
        for m in re.finditer(r"[A-Za-z]:[/\\][^:]*", raw):
            wins.append(m.group(0).rstrip(":"))
        parts = wins
    bindir = str(exe.parent)
    if bindir.lower() not in [p.lower() for p in parts]:
        parts.insert(0, bindir)
    env["PATH"] = ";".join(parts)
    # Every tela subprocess (version/help/doctor/render/serve) inherits this
    # environment, so lock model and cache roots here once for all callers.
    return _inject_engine_model_env(env)



def _device_cli_flags(doc: dict[str, Any], cfg: dict[str, Any]) -> list[str]:
    dev = int(doc["gpu_device"]) if doc.get("gpu_device") is not None else get_active_gpu_device(cfg)
    cnt = int(doc.get("gpu_count") or 1)
    if dev > 0 or cnt > 1:
        return ["--device", str(max(0, dev))]
    return []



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
