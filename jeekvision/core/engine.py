# -*- coding: utf-8 -*-
"""引擎探测层：tela doctor 缓存、能力探测（静态表 + help 解析）、版本比较、下载加速。

（P2 自 app.py 迁出；原实现保持逐字不变。）"""

import json, os, re, subprocess, threading, time
from jeekvision.updater import normalize_update_mirror
from pathlib import Path
from typing import Any
from jeekvision.core import state
from jeekvision.core.state import BEST_TELA_VERSION, BIN_DIR, RECOMMENDED_TELA_VERSION, ROOT_DIR, TELA_RELEASES_URL, TELA_SM75_URL, WORKSPACE_DIR
from jeekvision.core.config import load_config
from jeekvision.core.tools import check_cublas_installed
from jeekvision.core.gpuenv import (
    _engine_subprocess_env,
    _inject_engine_model_env,
    _probe_tela_doctor_json,
    enumerate_nvidia_gpus,
    get_active_gpu_device,
    get_host_memory_info,
)

from jeekvision.core.gpuenv import _GPU_LIST_CACHE
from jeekvision.core.gpuenv import _GPU_LIST_CACHE_LOCK


def effective_download_url(url: str) -> str:
    """全局 GitHub 下载加速：开关打开时给 github.com 直链套前缀。"""
    try:
        cfg = load_config()
        if cfg.get("download_prefix_enabled") is True:
            prefix = normalize_update_mirror(str(cfg.get("download_prefix") or ""))
            if prefix and "github.com/" in url:
                return prefix.replace("{url}", url) if "{url}" in prefix else prefix + url
    except Exception:
        pass
    return url


def discover_local_tela_exes() -> list[dict[str, Any]]:
    """扫描项目内、兄弟 engines 目录与常见位置的 tela.exe，供环境管理一键锁定。"""
    seen: set[str] = set()
    out: list[dict[str, Any]] = []
    roots = [ROOT_DIR / "engines", WORKSPACE_DIR / "engines", BIN_DIR.parent]
    for root in roots:
        if not root.is_dir():
            continue
        # 平铺结构 engines/bin/tela.exe（官方发布包直接解压）+ 旧嵌套 engines/*/bin/tela.exe 都兼容。
        candidates = list(root.glob("bin/tela.exe")) + list(root.glob("*/bin/tela.exe"))
        for exe in sorted(set(candidates)):
            key = str(exe).lower()
            if key in seen:
                continue
            seen.add(key)
            ver = ""
            try:
                proc = subprocess.run([str(exe), "--version"], capture_output=True,
                                      text=True, encoding="utf-8", errors="replace",
                                      timeout=15, cwd=str(exe.parent), env=_engine_subprocess_env(exe))
                m = re.search(r"(\d+\.\d+\.\d+)", (proc.stdout or "") + (proc.stderr or ""))
                ver = m.group(1) if m else ""
            except Exception:
                pass
            out.append({"path": str(exe), "version": ver, "in_project": str(exe).lower().startswith(str(ROOT_DIR).lower())})
    return out[:12]


_DOCTOR_CACHE_LOCK = threading.Lock()


_DOCTOR_CACHE: dict[str, Any] = {"ts": 0.0, "models_dir": "", "device": -1, "data": None}


def get_cached_doctor(models_dir: str = "", max_age: float = 8.0, device: int | None = None) -> dict[str, Any]:
    dev = get_active_gpu_device() if device is None else max(0, int(device))
    now = time.monotonic()
    with _DOCTOR_CACHE_LOCK:
        if (
            _DOCTOR_CACHE["data"] is not None
            and _DOCTOR_CACHE["models_dir"] == models_dir
            and _DOCTOR_CACHE["device"] == dev
            and (now - _DOCTOR_CACHE["ts"]) <= max_age
        ):
            return dict(_DOCTOR_CACHE["data"])
    doc = run_tela_doctor(models_dir, device=dev)
    with _DOCTOR_CACHE_LOCK:
        _DOCTOR_CACHE["ts"] = time.monotonic()
        _DOCTOR_CACHE["models_dir"] = models_dir
        _DOCTOR_CACHE["device"] = dev
        _DOCTOR_CACHE["data"] = dict(doc)
    return doc


def get_tela_version() -> str:
    if not state.TELA_EXE.is_file():
        return ""
    try:
        proc = subprocess.run(
            [str(state.TELA_EXE), "--version"],
            cwd=str(state.TELA_EXE.parent),
            env=_engine_subprocess_env(state.TELA_EXE),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=20,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        out = (proc.stdout or proc.stderr or "").strip()
        m = re.search(r"tela\s+([0-9]+\.[0-9]+\.[0-9]+[^\s]*)", out, re.I)
        if not m:
            m = re.search(r"(\d+\.\d+\.\d+)", out)
        return m.group(1) if m else out[:40]
    except Exception:
        return ""


def parse_semver(ver: str) -> tuple[int, int, int] | None:
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", ver or "")
    if not m:
        return None
    return (int(m.group(1)), int(m.group(2)), int(m.group(3)))


def tela_version_at_least(ver: str, min_ver: tuple[int, int, int]) -> bool:
    """Returns True when ver is unknown/absent (preserves unit-test mocks) or >= min_ver."""
    parsed = parse_semver(ver)
    return True if parsed is None else parsed >= min_ver


# --help 文本里出现这些 flag 即视为引擎支持；键是能力名，值是 help 里的确切 token。
_CAP_FLAG_TOKENS: dict[str, str] = {
    "frame_pins": "--pins",  # 0.5.26 写成 --pins <""|f0,none,...>，不再有 <csv>
    "swiglu_quant": "--swiglu-quant",
    "upscaler": "--upscaler",
    "plato_key": "--plato-key",
    "preview_scale": "--preview-scale",
    "ram_budget": "--ram-budget",
    "spill_dir": "--spill-dir",
    "api_key": "--api-key",
    "audio_slice": ":<start>-<end>",
    "ref_window": ":w<range>",
    "canvas_latent": "--canvas",
    "controlnet": "--controlnet",
    "dial": "--dial",
    "spark_reblock_reuse": "--spark-reblock-reuse",
    "prompt_ref": ":prompt keeps a ref",
    "ref_match_max": ":match",
    "guidance": "--guidance",
    "slg": "--slg",
    "extend": "--extend <path>",
    "dub": "--dub <video>",
    "metadata": "--metadata embed|sidecar|none",
    "from_spec": "--from <file",
    "offline": "--offline",
    "refiner_residency": "--refiner-residency",
    "preview_neural": "|linear|vae|path",
    "preview_fps": "[:fps=<N>]",  # 0.5.26 新增 --preview <mode>[:fps=N]；0.6.3 实测 linear 不接受该后缀，仅 vae 可用
    "quant_w4a16": "w4a16",
    "spectral": "--spectral [off|on",
    "video_codec": "--video-codec libx264|h264_nvenc|auto",
    "latent_upscaler": "--latent-upscaler <name|path|",  # 0.5.26 用 none 替代 off，取公共前缀兼容两版
    # 0.6.0 新增
    "extend_latent": "[:head|:tail]",  # --extend 新增 latent.safetensors 与 :head/:tail/:at= 修饰
    "prefix_noise_aug": "--prefix-noise-aug",
    "gpu_limit": "--gpu-limit",
    "qkv_chunk": "--qkv-chunk",
    "preload_codecs": "--preload-codecs",
    "strict_fastpath": "--strict-fastpath",
    "save_request": "--save-request",
    "decode_subcommand": "tela decode <seg1.safetensors>",
    "stop_after_step": "--stop-after-step",
    # 0.6.3 新增
    "lora_gating": "[:sigma=<lo>..<hi>]",
}


def compute_tela_capabilities(ver: str) -> dict[str, Any]:
    parsed = parse_semver(ver)
    rec = parse_semver(RECOMMENDED_TELA_VERSION) or (0, 4, 21)
    return {
        "ref_cache": tela_version_at_least(ver, (0, 4, 9)),
        "attn_fp4": tela_version_at_least(ver, (0, 4, 11)),
        "vae_bf16": tela_version_at_least(ver, (0, 4, 16)),
        "viggle_remake": tela_version_at_least(ver, (0, 4, 19)),
        "recommended_version": RECOMMENDED_TELA_VERSION,
        "best_version": BEST_TELA_VERSION,
        "needs_upgrade": parsed is not None and parsed < rec,
    }


# ---- Tela engine capability probe (dynamic --help parsing + static fallback) ----
# 能力探测：启动时解析 `tela --help`，以引擎实际支持为准渲染 UI / 构造命令。
# 引擎升级后新参数自动出现；探测失败（无 GPU / rc!=0 / 超时）时退回与 BEST 版本
# 对应的静态能力表，保证老环境行为不变。这是"与时俱进、免手工补参数"的核心。
_STATIC_CAPABILITIES: dict[str, Any] = {
    "source": "static",
    "version": BEST_TELA_VERSION,
    "samplers": [
        "lcm", "euler", "piflow", "res_multistep", "res_2s", "er_sde",
        "euler_ancestral", "dpmpp_2m", "dpmpp_2m_sde", "dpmpp_3m_sde",
    ],
    "features": {
        "frame_pins": True,          # --pins 关键帧钉帧（普通参考视频 / Viggle Remake 均可用）
        "swiglu_quant": True,
        "upscaler": True,
        "plato_key": True,
        "preview_scale": True,
        "ram_budget": True,
        "spill_dir": True,
        "api_key": True,
        "audio_slice": True,
        "ref_window": True,
        "canvas_latent": True,
        "shots_dry_run": True,
        "lora_fold": True,
        "lora_branch": True,
        "lora_ref": True,
        # 0.5.20 新增能力（BEST 对齐；老引擎经探测/版本判定后关闭）。
        "controlnet": True,
        "dial": True,
        "spark_reblock_reuse": True,
        "prompt_ref": True,
        "ref_match_max": True,
        # 0.5.21/0.5.22 新增能力（BEST 对齐；老引擎经探测/版本判定后关闭）。
        "guidance": True,
        "slg": True,
        "extend": True,
        "dub": True,
        "metadata": True,
        "from_spec": True,
        "offline": True,
        "refiner_residency": True,
        "preview_neural": True,  # --preview vae/path（神经预览）；linear=色块预览老逻辑
        "quant_w4a16": True,     # text=w4a16 / vae-video-dec=fp16
        # 0.5.24 新增能力（BEST 对齐；老引擎经探测/版本判定后关闭）。
        "spectral": True,          # --spectral off|on|speed 谱追踪粗到细 DCT 扩散
        "video_codec": True,       # --video-codec libx264|h264_nvenc|auto + --video-preset
        "latent_upscaler": True,   # --latent-upscaler TaoMate-RefVSR latent 二采
        # 0.6.0 新增能力
        "extend_latent": True,     # --extend <latent.safetensors>[:head|:tail] 无损潜空间续写
        "prefix_noise_aug": True,  # --prefix-noise-aug <0..0.5> 冻结前缀加噪增强
        "gpu_limit": True,         # --gpu-limit <10..100[%]|off|auto> 显存占用量百分比上限
        "qkv_chunk": True,         # --qkv-chunk auto|off|N
        "preload_codecs": True,    # --preload-codecs on|off
        "strict_fastpath": True,   # --strict-fastpath on|off 快路径契约守卫
        "save_request": True,      # --save-request <path.safetensors> 导出可复现请求
        "decode_subcommand": True, # tela decode <seg1.safetensors> ... -o <out> 独立纯 VAE 解码
        "decode_off": True,        # --decode off（或 -o *.safetensors）只采样不解码，落盘 latent
        # 0.6.3 新增能力（--lora 的 :sigma= / :blocks= 门控）
        "lora_gating": True,
    },
}


_CAP_PROBE_CACHE: dict[str, Any] = {"key": "", "data": None}


def _cap_probe_key(exe: Path) -> str:
    try:
        st = exe.stat()
        return f"{str(exe).lower()}|{st.st_mtime_ns}|{st.st_size}"
    except Exception:
        return str(exe).lower()


_PREVIEW_ENDPOINT_CACHE: dict[str, str] = {}


def detect_preview_endpoint(exe: Path | None = None) -> str:
    """识别引擎二进制里编译进的预览端点类型，供 HTTP 预览后备方案判断。

    official_png = 官方 0.5.26 (GET /v1/videos/{id}/preview 返回 image/png + X-Tela-Preview-Step)；
    none = 老版本无端点。按 exe 的 mtime/size 缓存，分块读取避免整文件入内存。
    """
    target = exe or state.TELA_EXE
    key = _cap_probe_key(target)
    cached = _PREVIEW_ENDPOINT_CACHE.get(key)
    if cached is not None:
        return cached
    result = "none"
    if target.is_file():
        try:
            with open(target, "rb") as fh:
                tail = b""
                while True:
                    chunk = fh.read(1 << 20)
                    if not chunk:
                        break
                    buf = tail + chunk
                    if b"X-Tela-Preview-Step" in buf or b"preview_not_ready" in buf:
                        result = "official_png"
                        break
                    tail = buf[-64:]
        except OSError:
            result = "none"
    _PREVIEW_ENDPOINT_CACHE[key] = result
    return result


def parse_engine_help(help_text: str, version: str = "") -> dict[str, Any]:
    """Parses `tela --help` text into a capability dict. Never raises."""
    text = help_text or ""
    samplers: list[str] = []
    m = re.search(r"--sampler\s*<([^>]+)>", text)
    if m:
        samplers = [s.strip() for s in m.group(1).split("|") if s.strip()]
    if not samplers:
        samplers = list(_STATIC_CAPABILITIES["samplers"])
    features: dict[str, bool] = {}
    for cap, token in _CAP_FLAG_TOKENS.items():
        features[cap] = token in text
    # LoRA 新语法在 help 里写成 file[:s[:fold|branch|ref]]，按该片段整体判定。
    lora_new = "fold|branch|ref" in text or "fold" in text and "branch" in text
    for cap in ("lora_fold", "lora_branch", "lora_ref"):
        features[cap] = bool(lora_new)
    ver = version or ""
    vm = re.search(r"(\d+\.\d+\.\d+)", text)
    if vm:
        ver = vm.group(1)
    # --shots --dry-run 在 help 里未必列出，按引擎版本保守判定（0.5.19+）。
    features["shots_dry_run"] = tela_version_at_least(ver, (0, 5, 19))
    # tela decode 子命令与 --decode off 从 0.6.0 起提供：help 只列出 decode 子命令行，
    # 不单列 --decode（属子命令内部开关），所以按子命令 token 或版本号判定。
    if "tela decode <seg1.safetensors>" not in text:
        features["decode_subcommand"] = False
    features["decode_off"] = bool(features.get("decode_subcommand")) or tela_version_at_least(ver, (0, 6, 0))
    return {
        "source": "probe",
        "version": ver,
        "samplers": samplers,
        "features": features,
    }


def get_engine_capabilities(force: bool = False, exe: Path | None = None) -> dict[str, Any]:
    """Returns probed engine capabilities, cached by exe mtime/size. Static fallback on any failure."""
    target = exe or state.TELA_EXE
    key = _cap_probe_key(target)
    if not force and _CAP_PROBE_CACHE.get("key") == key and _CAP_PROBE_CACHE.get("data"):
        return dict(_CAP_PROBE_CACHE["data"])
    data: dict[str, Any] | None = None
    probe_error = ""
    if target.is_file():
        # tela 在任何命令（含 --help）前会探测 GPU；服务启动瞬间若 GPU 被其它
        # 子进程占用，可能瞬时返回 rc=5。重试一次避免误降级到静态表。
        for attempt in range(2):
            try:
                proc = subprocess.run(
                    [str(target), "--help"], capture_output=True, text=True,
                    encoding="utf-8", errors="replace", timeout=25, cwd=str(target.parent),
                    env=_engine_subprocess_env(target),
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                )
                out = (proc.stdout or "") + (proc.stderr or "")
                if "--sampler" in out and "usage:" in out.lower():
                    vm = re.search(r"(\d+\.\d+\.\d+)", out)
                    data = parse_engine_help(out, vm.group(1) if vm else "")
                    break
                probe_error = f"rc={proc.returncode}, no usage/sampler in help output"
            except Exception as exc:
                probe_error = f"{type(exc).__name__}: {exc}"
                data = None
            if attempt == 0:
                import time as _time
                _time.sleep(0.6)
    if data is None:
        data = dict(_STATIC_CAPABILITIES)
        data["features"] = dict(_STATIC_CAPABILITIES["features"])
        data["samplers"] = list(_STATIC_CAPABILITIES["samplers"])
        data["source"] = "static_fallback"
        data["probe_error"] = probe_error
    # 20 系 (sm_75) 用专用编译构建（基于官方 tela v0.6.3，能力全集）。
    # 探测成功时 features 就是引擎真实能力，无需干预；仅在探测失败走静态兜底
    # 且仍是 20 系时保守关闭 0.5.x 能力，避免给可能残留的老 fork（0.4.27）注入未知 flag。
    if engine_profile()["sm75"] and data.get("source") == "static_fallback":
        feats = dict(data.get("features") or {})
        for cap in ("shots_dry_run", "upscaler", "lora_fold", "lora_branch", "lora_ref",
                    "swiglu_quant", "plato_key", "api_key", "spill_dir", "ram_budget",
                    "preview_scale", "canvas_latent", "ref_window",
                    "guidance", "slg", "extend", "dub", "metadata", "from_spec",
                    "offline", "refiner_residency", "preview_neural", "quant_w4a16",
                    "spectral", "video_codec", "latent_upscaler",
                    "extend_latent", "prefix_noise_aug", "gpu_limit", "qkv_chunk",
                    "preload_codecs", "strict_fastpath", "save_request",
                    "decode_subcommand", "decode_off", "stop_after_step",
                    "lora_gating"):
            feats[cap] = False
        data["features"] = feats
    data["preview_endpoint"] = detect_preview_endpoint(target)
    _CAP_PROBE_CACHE["key"] = key
    _CAP_PROBE_CACHE["data"] = data
    return dict(data)


def engine_supports(cap: str) -> bool:
    """True when the active engine advertises `cap`. Used to gate command injection."""
    feats = get_engine_capabilities().get("features") or {}
    return bool(feats.get(cap, False))


def engine_profile(gpu_cc: int | None = None) -> dict[str, Any]:
    """Single source of truth for which engine family is active.

    20-series (sm_75, cc 75) runs a dedicated build based on official tela 0.6.3,
    distributed via a pan-share link, because official prebuilt packages omit sm_75 kernels.
    Everything else uses official tela. cc<=0 (undetected) is treated as official so
    nothing is silently gated.
    """
    if gpu_cc is None:
        try:
            gpu_cc = int((get_cached_doctor().get("gpu_cc") or 0))
        except Exception:
            gpu_cc = 0
    cc = int(gpu_cc or 0)
    sm75 = cc == 75
    return {
        "kind": "sm75_fork" if sm75 else "official",
        "sm75": sm75,
        "gpu_cc": cc,
        "repo": TELA_SM75_URL if sm75 else TELA_RELEASES_URL,
    }


def run_tela_doctor(models_dir: str = "", device: int | None = None) -> dict[str, Any]:
    """Runs `tela doctor --json --device N` for the selected GPU and merges real Windows physical + commit memory stats."""
    mem = get_host_memory_info()
    gpus = enumerate_nvidia_gpus()
    dev = get_active_gpu_device(gpus=gpus) if device is None else max(0, int(device))
    if gpus and dev >= len(gpus):
        dev = 0
    cuda_vis = os.environ.get("CUDA_VISIBLE_DEVICES", "").strip()
    tela_ver = get_tela_version()
    info: dict[str, Any] = {
        "tela_exists": state.TELA_EXE.is_file(),
        "tela_version": tela_ver,
        "tela_caps": compute_tela_capabilities(tela_ver),
        "codec_gazer": None,
        "gpu_device": dev,
        "gpu_count": len(gpus),
        "cuda_visible_devices": cuda_vis,
        "gpu_name": "未检测到 NVIDIA GPU",
        "gpu_cc": 0,
        "gpu_support": "unknown",
        "cc_supported": True,
        "is_blackwell": False,
        "recommended_precision": "int4",
        "vram_total_gb": 0.0,
        "vram_free_gb": 0.0,
        "cuda_driver_version": 0,
        "cuda_runtime_version": 0,
        "max_resident_blocks": {},
        "ram_total_gb": mem["ram_total_gb"],
        "ram_avail_gb": mem["ram_avail_gb"],
        "commit_total_gb": mem["commit_total_gb"],
        "commit_avail_gb": mem["commit_avail_gb"],
        "pagefile_gb": mem["pagefile_gb"],
        "vram_tier": "mid",
        "raw_output": "",
    }
    if gpus and dev < len(gpus):
        sel = gpus[dev]
        info["gpu_name"] = sel["name"]
        info["vram_total_gb"] = sel["vram_total_gb"]
        info["vram_free_gb"] = sel["vram_free_gb"]
        info["gpu_cc"] = sel["gpu_cc"]

    data, raw_out = _probe_tela_doctor_json(models_dir, device=dev)
    if raw_out:
        info["raw_output"] = raw_out
    if data:
        gpu = data.get("gpu") or {}
        host = data.get("host") or {}
        media = data.get("media") or {}
        if "codec_gazer" in media:
            info["codec_gazer"] = bool(media.get("codec_gazer"))
        if gpu.get("name"):
            info["gpu_name"] = str(gpu["name"])
        if gpu.get("cc") is not None:
            info["gpu_cc"] = int(gpu["cc"])
        if gpu.get("support"):
            info["gpu_support"] = str(gpu["support"])
        if gpu.get("vram_total_mb"):
            info["vram_total_gb"] = round(float(gpu["vram_total_mb"]) / 1024.0, 1)
        if gpu.get("vram_free_mb"):
            info["vram_free_gb"] = round(float(gpu["vram_free_mb"]) / 1024.0, 1)
        if gpu.get("driver_version"):
            info["cuda_driver_version"] = int(gpu["driver_version"])
        if gpu.get("runtime_version"):
            info["cuda_runtime_version"] = int(gpu["runtime_version"])
        if isinstance(gpu.get("max_resident_blocks"), dict):
            info["max_resident_blocks"] = gpu["max_resident_blocks"]
        if host.get("ram_total_mb") and info["ram_total_gb"] <= 0:
            info["ram_total_gb"] = round(float(host["ram_total_mb"]) / 1024.0, 1)
        if host.get("ram_avail_mb") and info["ram_avail_gb"] <= 0:
            info["ram_avail_gb"] = round(float(host["ram_avail_mb"]) / 1024.0, 1)

    cc = info["gpu_cc"]
    info["cc_supported"] = cc == 0 or cc >= 86 or cc == 75
    info["is_blackwell"] = cc >= 120
    info["recommended_precision"] = "nvfp4" if cc >= 120 else "int4"
    info["engine_profile"] = engine_profile(cc)

    total_vram = info["vram_total_gb"]
    if total_vram >= 20.0:
        info["vram_tier"] = "high"
    elif total_vram >= 11.5:
        info["vram_tier"] = "mid"
    elif total_vram > 0:
        info["vram_tier"] = "low"
    with _DOCTOR_CACHE_LOCK:
        _DOCTOR_CACHE["ts"] = time.monotonic()
        _DOCTOR_CACHE["models_dir"] = models_dir
        _DOCTOR_CACHE["device"] = dev
        _DOCTOR_CACHE["data"] = dict(info)
    return info



def _invalidate_gpu_caches() -> None:
    with _DOCTOR_CACHE_LOCK:
        _DOCTOR_CACHE["ts"] = 0.0
        _DOCTOR_CACHE["data"] = None
    with _GPU_LIST_CACHE_LOCK:
        _GPU_LIST_CACHE["ts"] = 0.0
        _GPU_LIST_CACHE["gpus"] = None
