# -*- coding: utf-8 -*-
"""VRAM 预算与单遍估算：显存预算档位、ckpt/lora 驻留估算、分段时长与宿主预留。

编译器、worker 与 TaskRunner 共用的纯计算层。"""
from __future__ import annotations

import ctypes
import math
import os
import re
from typing import Any

from jeekvision.core.engine import engine_profile


def compute_vram_budget_flags(
    vram_total_gb: float,
    vram_policy: str,
    explicit_budget: str = "",
    disabled: bool = False,
) -> list[str]:
    """Computes exact --vram-budget and --qkv-chunk flags for 6GB~32GB+ GPUs."""
    # 仅启用 --qkv-chunk auto；--preload-codecs 保持引擎 CLI 默认 off。
    # 该选项要求 host RAM > 40GB(text=int4)/36GB(text=int8) 且显存预算 > 12GB；
    # 8G 显存 + 32G 内存下开启会把 Qwen3-VL/VAE 挤进磁盘常驻、把 DiT resident 压到 0/50，
    # 触发整块权重流式读盘（100% 硬盘活动、加载与文本编码显著变慢）。
    tail = ["--qkv-chunk", "auto"]
    # "Not set" mode: never inject a VRAM budget; let the engine decide by itself.
    if disabled:
        return tail
    if explicit_budget:
        return ["--vram-budget", explicit_budget, *tail]
    if vram_policy == "low_vram":
        cap = "4600mb" if 0 < vram_total_gb <= 7.0 else "6gb"
        return ["--vram-budget", cap, *tail]
    if vram_total_gb <= 0:
        return tail
    if vram_total_gb <= 7.0:
        return ["--vram-budget", "4600mb", *tail]
    if vram_total_gb <= 9.0:
        return ["--vram-budget", "6gb", *tail]
    if vram_total_gb <= 11.0:
        return ["--vram-budget", "7gb", *tail]
    if vram_total_gb <= 13.5:
        return ["--vram-budget", "9gb", *tail]
    if vram_total_gb <= 17.5:
        return ["--vram-budget", "12gb", *tail]
    return tail

def sm75_active(gpu_cc: int | None = None) -> bool:
    return engine_profile(gpu_cc)["sm75"]

def _resolve_ref_size(raw: Any, default: str) -> str:
    """解析参考图 size 后缀：none=不缩放（裸路径）；auto/空沿用 default；否则规范化为 '<n>mp'（0.2~8mp 限幅）。
    tela 0.5.20 新增 match/max：match 按生成像素面积缩放（等同 auto 默认行为），
    max 将短边封顶 2048 且不放大；两者仅对图片参考生效。"""
    s = str(raw or "").strip().lower()
    if not s or s in ("auto", "default", "自动", "默认"):
        return default
    if s in ("match", "max"):
        return s
    if s in ("none", "off", "raw", "original", "不缩放", "原图"):
        return "none"
    m = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)\s*(?:mp)?", s)
    if not m:
        return default
    try:
        v = float(m.group(1))
    except (TypeError, ValueError):
        return default
    if not (0.2 <= v <= 8.0):
        return default
    return f"{v:g}mp"

def _mp_cap_for_repeat(value: str, raw: Any = None) -> str:
    """镜像编译期参考图 size 规则，仅用于日志诊断：单/双图 0.92mp，多图 0.5mp。"""
    try:
        default = "0.92mp" if int(value or 0) <= 2 else "0.5mp"
    except (TypeError, ValueError):
        default = "0.92mp"
    return _resolve_ref_size(raw, default)

def align32(val: int) -> int:
    return max(256, int(round(val / 32.0)) * 32)

def tela_host_reserve_gib(total_gib: float) -> float:
    """tela 0.5.26 os.h: min(total/4, clamp(total/8, 0.5GiB, 4GiB))."""
    if total_gib <= 0:
        return 0.0
    return min(total_gib / 4.0, max(0.5, min(total_gib / 8.0, 4.0)))


def current_host_ram_gib() -> tuple[float, float]:
    """Returns (available, total) GiB from Win32 GlobalMemoryStatusEx; (0, 0) if unavailable."""
    if os.name != "nt":
        return (0.0, 0.0)
    try:
        import ctypes

        class _MemoryStatusEx(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]

        st = _MemoryStatusEx()
        st.dwLength = ctypes.sizeof(_MemoryStatusEx)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
            gib = float(1 << 30)
            return (st.ullAvailPhys / gib, st.ullTotalPhys / gib)
    except Exception:
        pass
    return (0.0, 0.0)


def cmd_decoded_frames_gib(cmd: list[str]) -> float:
    """Estimates the RGB host RAM buffer that tela's decode precheck requires (GiB)."""
    try:
        frames = 0
        w = h = 0
        for i, tok in enumerate(cmd):
            if tok == "--frames" and i + 1 < len(cmd):
                frames = int(cmd[i + 1])
            elif tok == "--size" and i + 1 < len(cmd) and "x" in str(cmd[i + 1]).lower():
                a, b = str(cmd[i + 1]).lower().split("x", 1)
                w, h = int(a), int(b)
        if frames > 0 and w > 0 and h > 0:
            return frames * w * h * 3.0 / float(1 << 30)
    except (ValueError, TypeError, IndexError):
        pass
    return 0.52


def protective_ram_budget_flag(total_gib: float) -> str:
    """Lower-total host RAM budget that cuts tela's reserve when system RAM is tight.

    `--ram-budget` is a hard cap on tela's view of host RAM (os/mem.cpp), NOT extra RAM:
    setting it to ~0.6x physical lowers reserve (32G: 3.99 -> 2.38GiB) so the 0.5.26
    decode precheck passes, at the cost of more paging. Never enable on healthy machines.
    """
    if total_gib <= 0:
        return ""
    gb = max(4, min(int(round(total_gib * 0.6)), 24))
    return f"{gb}gb"

def estimate_resident_weight_gb(precision: str, dit_quant: str = "auto") -> float:
    dq = (dit_quant or "auto").strip().lower()
    eff = precision if dq in ("", "auto") else ("int4" if dq in ("w4a8", "w4a4", "int4") else ("nvfp4" if dq.startswith("nvfp4") else dq))
    if eff == "bf16":
        return 42.0
    if eff == "int8":
        return 24.2
    if eff == "nvfp4":
        return 13.8
    return 12.8


def _format_vram_budget_gb(gb: float) -> str:
    """Formats a GiB budget into a valid Tela --vram-budget flag (e.g., 6gb, 4600mb, 24gb)."""
    val = max(4.0, float(gb))
    if abs(val - round(val)) < 0.05:
        return f"{int(round(val))}gb"
    mb = max(4096, int((val * 1024.0) // 100.0) * 100)
    return f"{mb}mb"


def compute_safe_vram_gb(vram_total_gb: float, vram_free_gb: float = 0.0) -> float:
    """Computes realistic safe VRAM ceiling after Windows desktop reserve & safety cushion."""
    if vram_total_gb <= 0:
        return 0.0
    if vram_total_gb >= 28.0:
        idle_desktop_reserve, safety_pad = 3.2, 0.8
    elif vram_total_gb >= 20.0:
        idle_desktop_reserve, safety_pad = 2.8, 0.8
    elif vram_total_gb >= 14.0:
        idle_desktop_reserve, safety_pad = 2.2, 0.8
    elif vram_total_gb >= 9.5:
        idle_desktop_reserve, safety_pad = 1.8, 0.6
    elif vram_total_gb > 7.0:
        idle_desktop_reserve, safety_pad = 1.2, 0.5
    else:
        idle_desktop_reserve, safety_pad = 1.1, 0.4
    idle_avail_gb = max(3.5, vram_total_gb - idle_desktop_reserve)
    if vram_free_gb > 0 and vram_free_gb >= vram_total_gb * 0.45:
        return round(max(3.5, min(idle_avail_gb, vram_free_gb) - safety_pad), 1)
    return round(max(3.5, idle_avail_gb - safety_pad), 1)


def compute_vram_budget_presets(vram_total_gb: float, vram_free_gb: float = 0.0) -> dict[str, Any]:
    """Computes real-hardware Low / Recommended / High block-streaming safety lines for any GPU (6GB~96GB)."""
    total = max(0.0, float(vram_total_gb or 0.0))
    safe = compute_safe_vram_gb(total, vram_free_gb)
    if total <= 0:
        return {
            "vram_total_gb": 0.0,
            "safe_vram_gb": 0.0,
            "low_gb": 6.0, "low_flag": "6gb",
            "recommended_gb": 12.0, "recommended_flag": "12gb",
            "high_gb": 16.0, "high_flag": "16gb",
            "min_custom_gb": 4.0,
            "max_custom_gb": 24.0,
        }

    if total <= 7.0:
        rec_gb = 4.5 if safe >= 4.4 else (4.2 if safe >= 4.1 else 4.0)
        low_gb = 4.0
        high_gb = round(min(total - 0.8, 5.0), 1)
    elif total <= 9.0:
        rec_gb = 6.0 if safe >= 5.9 else 5.0
        low_gb = 4.5
        high_gb = round(min(total - 1.2, 6.8), 1)
    elif total <= 11.0:
        rec_gb = float(max(6, min(8, int(math.floor(safe))))) if safe > 0 else 7.0
        low_gb = 5.5
        high_gb = round(min(total - 1.5, 8.5), 1)
    elif total <= 13.5:
        rec_gb = float(max(7, min(9, int(math.floor(safe))))) if safe > 0 else 9.0
        low_gb = 6.5
        high_gb = round(min(total - 1.5, 10.5), 1)
    elif total <= 17.5:
        rec_gb = float(max(10, min(12, int(math.floor(safe - 0.5))))) if safe > 0 else 12.0
        low_gb = 8.0
        high_gb = round(min(total - 2.0, 14.0), 1)
    elif total <= 27.5:
        rec_gb = float(max(12, min(int(math.floor(safe - 2.0)), int(math.floor(total - 6.0)))))
        low_gb = float(max(10, int(round(rec_gb * 0.67))))
        high_gb = float(max(rec_gb + 1.0, int(math.floor(total - 3.0))))
    else:
        rec_gb = float(max(16, min(int(math.floor(safe - 3.0)), int(math.floor(total - 7.0)))))
        low_gb = float(max(12, int(round(rec_gb * 0.75))))
        high_gb = float(max(rec_gb + 2.0, int(math.floor(total - 4.5))))

    low_gb = max(4.0, min(low_gb, rec_gb))
    high_gb = max(rec_gb, high_gb)
    max_custom_gb = round(max(high_gb, total - (0.5 if total <= 13.5 else 1.3)), 1)
    return {
        "vram_total_gb": round(total, 1),
        "safe_vram_gb": safe,
        "low_gb": round(low_gb, 1),
        "low_flag": _format_vram_budget_gb(low_gb),
        "recommended_gb": round(rec_gb, 1),
        "recommended_flag": _format_vram_budget_gb(rec_gb),
        "high_gb": round(high_gb, 1),
        "high_flag": _format_vram_budget_gb(high_gb),
        "min_custom_gb": 4.0,
        "max_custom_gb": max_custom_gb,
    }


def _compute_streaming_budget(
    vram_total_gb: float,
    safe_vram_gb: float,
    vram_policy: str,
    est_active_gb: float,
    *,
    vram_free_gb: float = 0.0,
    vram_budget_mode: str = "recommended",
    vram_budget_custom_gb: float = 0.0,
) -> tuple[str, float, bool, str]:
    """Computes adaptive block-streaming --vram-budget across ALL GPU tiers (6GB~96GB), honoring manual safety lines.
    Returns (budget_flag_str, budget_gb, anti_wddm_triggered, resolved_mode)."""
    presets = compute_vram_budget_presets(vram_total_gb, vram_free_gb)
    bmode = (vram_budget_mode or "recommended").strip().lower()
    if bmode not in ("off", "recommended", "low", "high", "custom"):
        bmode = "recommended"

    # "Not set": skip the safety line entirely and let the engine choose.
    if bmode == "off":
        return "", 0.0, False, "off"

    # Explicit user custom GB safety line (always enforced!)
    if bmode == "custom" and float(vram_budget_custom_gb or 0.0) >= 4.0:
        gb = float(vram_budget_custom_gb)
        if vram_total_gb > 0:
            gb = min(float(presets["max_custom_gb"]), max(4.0, round(gb, 1)))
        else:
            gb = max(4.0, round(gb, 1))
        return _format_vram_budget_gb(gb), gb, False, "custom"

    # Explicit "low" conservative safety line (always enforced to reserve headroom for desktop/multitasking)
    if bmode == "low":
        return presets["low_flag"], float(presets["low_gb"]), False, "low"

    # Explicit low_vram policy
    if vram_policy == "low_vram":
        if 0 < vram_total_gb <= 7.0:
            return "4600mb", 4.5, False, "low"
        return "6gb", 6.0, False, "low"

    if vram_total_gb <= 0:
        return "", 0.0, False, bmode

    # Explicit "high" aggressive safety line (pushes closer to physical VRAM ceiling for max resident blocks)
    if bmode == "high":
        hi_gb = float(presets["high_gb"])
        if vram_total_gb <= 13.5:
            return presets["high_flag"], hi_gb, False, "high"
        if est_active_gb > hi_gb:
            return presets["high_flag"], hi_gb, True, "high"
        return "", 0.0, False, "high"

    # Default "recommended" safety line
    rec_gb = float(presets["recommended_gb"])
    if vram_total_gb <= 13.5:
        return presets["recommended_flag"], rec_gb, False, "recommended"
    if safe_vram_gb <= 0 or est_active_gb > safe_vram_gb:
        return presets["recommended_flag"], rec_gb, True, "recommended"
    return "", 0.0, False, "recommended"

MAX_SAFE_SINGLE_PASS_SECONDS = 22.0  # 仅作显存未知时的兜底上限；有显存数据时改用下方档位表
MAX_RECOMMENDED_WINDOW_FRAMES = 209  # 17*12 + 5 (~8.7s / window)

_SEG_TIER_TABLE = (
    (6.0, 4.0, 3.0),
    (8.0, 6.0, 5.0),   # B36: 5→6s（低比特）/ 4→5s（高精度），避免 5 秒短视频被误切
    (12.0, 8.0, 7.0),
    (16.0, 10.0, 8.5),
    (20.0, 12.0, 10.0),
    (24.0, 16.0, 14.0),
)
_SEG_TIER_ABOVE = (24.0, 22.0, 20.0)  # >24G 大幅放宽：低比特 22s / 高精度 20s


def _segment_target_seconds(vram_total_gb: float, dit_quant: str = "") -> tuple[float, str]:
    """按显存档位 + DiT 精度返回 (每段目标秒数, 档位说明)。低显存保守，高显存放宽。"""
    v = float(vram_total_gb or 0.0)
    q = (dit_quant or "").strip().lower()
    heavy = q in ("int8", "w8a8", "bf16", "fp16", "f16")
    q_label = "INT8/高精度" if heavy else "低比特/INT4"
    if v > 0:
        for cap, low_s, heavy_s in _SEG_TIER_TABLE:
            if v <= cap:
                sec = heavy_s if heavy else low_s
                return sec, f"{v:.0f}G显存·{q_label}·保守档 每段{sec:g}s"
        sec = _SEG_TIER_ABOVE[2] if heavy else _SEG_TIER_ABOVE[1]
        return sec, f"{v:.0f}G显存·{q_label}·宽松档 每段{sec:g}s"
    return MAX_SAFE_SINGLE_PASS_SECONDS, "显存未知·默认档"


def estimate_tela_single_pass_gb(mp_val: float, frames: int, ref_img_count: int = 0, has_video_ref: bool = False) -> float:
    """Mirrors tela.exe's internal context-window threshold estimate (GiB)."""
    patch_per_step = max(16.0, float(mp_val or 0.98) * 977.0)
    t_chunks = max(4, (max(73, int(frames)) - 5) // 17)
    total_t = 5 * t_chunks + 2
    vid_tok = (total_t + 1) * patch_per_step
    rcnt = max(0, int(ref_img_count or 0))
    ref_tok = rcnt * (760 if rcnt <= 1 else 620) + (320 if has_video_ref else 0) + 256
    eff_tok = vid_tok + 3.0 * ref_tok
    return round(2.91 + (eff_tok * 79_872.0) / (1024.0 ** 3), 1)
