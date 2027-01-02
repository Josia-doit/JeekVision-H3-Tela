# -*- coding: utf-8 -*-
"""MultiDiffusion 窗口与分段决策：窗口帧数/重叠计算、H3 对齐、显存-窗口联合评估。

依赖 core.vram 的估算函数；编译器与配置页分段预告共用。"""
from __future__ import annotations
import re

import math
from typing import Any

from jeekvision.core.vram import (
    MAX_RECOMMENDED_WINDOW_FRAMES,
    _compute_streaming_budget,
    _resolve_ref_size,
    compute_safe_vram_gb,
    compute_vram_budget_flags,
    estimate_resident_weight_gb,
    estimate_tela_single_pass_gb,
    sm75_active,
)


def snap_h3_window_frames(raw_frames: int) -> int:
    """Snaps context window frames onto MiniMax-H3's 17k+5 5-token phase grid (min 73 = 17*4+5)."""
    k = max(4, int(round((int(raw_frames or 141) - 5) / 17.0)))
    return 17 * k + 5


def default_h3_overlap(window_frames: int) -> int:
    """Pairs overlap with window frames on the 17k+5 grid: 141→39, 124/90/73→22, larger windows step up."""
    k = max(4, (int(window_frames or 141) - 5) // 17)
    j = 2 if k >= 8 else 1
    if k >= 20:
        j = 4
    elif k >= 14:
        j = 3
    return 17 * j + 5


def snap_h3_window_overlap(raw_overlap: int | None, window_frames: int) -> int:
    """Snaps context window overlap onto MiniMax-H3's 17j+5 phase grid (min 22, stride = wf-wo = 17m >= 17)."""
    max_j = max(1, (window_frames - 5) // 17 - 1)
    base = int(raw_overlap) if raw_overlap else default_h3_overlap(window_frames)
    j = max(1, min(max_j, int(round((base - 5) / 17.0))))
    return 17 * j + 5


def count_h3_windows(frames: int, window_frames: int, window_overlap: int) -> int:
    """Exact MiniMax-H3 MultiDiffusion window count for (frames, wf, wo)."""
    if frames <= window_frames:
        return 1
    stride = max(17, window_frames - window_overlap)
    return 1 + int(math.ceil((frames - window_frames) / float(stride)))


def _ceil_h3_window_frames(frames: int) -> int:
    """Smallest valid MiniMax-H3 17k+5 window size >= frames, to lock a true single-pass render."""
    k = max(4, int(math.ceil(max(0, int(frames) - 5) / 17.0)))
    return 17 * k + 5


def count_prompt_window_beats(prompt: str) -> int:
    """Counts explicit Tela MultiDiffusion window beats separated by '||'."""
    if not prompt or "||" not in prompt:
        return 1
    parts = [p.strip() for p in prompt.split("||") if p.strip()]
    return max(1, len(parts))


def compute_window_for_beats(frames: int, n_beats: int, default_overlap: int | None = None) -> tuple[int, int]:
    """Computes MiniMax-H3 17k+5 (window_frames, window_overlap) so Tela creates exactly n_beats unbroken windows."""
    if default_overlap is None:
        default_overlap = default_h3_overlap(snap_h3_window_frames(max(73, frames)))
    if n_beats <= 1 or frames <= 73:
        wf = snap_h3_window_frames(max(73, frames))
        return wf, snap_h3_window_overlap(default_overlap, wf)

    total_k = max(4, (frames - 5) // 17)
    pref_o = max(1, (snap_h3_window_overlap(default_overlap, frames) - 5) // 17)
    o_candidates = [pref_o] + [o for o in (2, 1, 3) if o != pref_o]

    for overlap_k in o_candidates:
        w_start = max(4, overlap_k + 1, int(math.ceil((total_k + (n_beats - 1) * overlap_k) / float(n_beats))))
        for win_k in (w_start, w_start - 1, w_start + 1):
            if win_k < max(4, overlap_k + 1):
                continue
            wf = 17 * win_k + 5
            wo = 17 * overlap_k + 5
            if count_h3_windows(frames, wf, wo) == n_beats:
                return wf, wo

    overlap_k = 1
    win_k = max(4, int(math.ceil((total_k + (n_beats - 1) * overlap_k) / float(n_beats))))
    wf = 17 * win_k + 5
    wo = snap_h3_window_overlap(17 * overlap_k + 5, wf)
    return wf, wo

def _latent_lift_size(canvas_wh: str, scale: float) -> str:
    """画布尺寸（=一采）× 倍数 → 32 对齐的二采尺寸。四舍五入用 floor(x+0.5)，避开 Python 银行家舍入。"""
    try:
        w, h = [int(x) for x in str(canvas_wh).lower().replace("*", "x").split("x")]
        s = float(scale)
        if w <= 0 or h <= 0 or s <= 1:
            return ""
        lw = max(64, int(math.floor(w * s / 32 + 0.5)) * 32)
        lh = max(64, int(math.floor(h * s / 32 + 0.5)) * 32)
        return f"{lw}x{lh}"
    except (ValueError, TypeError, IndexError):
        return ""

def evaluate_vram_and_window(
    *,
    vram_total_gb: float,
    vram_free_gb: float,
    commit_avail_gb: float,
    ckpt_precision: str,
    dit_quant: str,
    ram_total_gb: float = 0.0,
    ram_avail_gb: float = 0.0,
    width: int,
    height: int,
    frames: int,
    is_image: bool,
    is_swap: bool,
    has_video_ref: bool,
    ref_img_count: int,
    cfg: float,
    spark_off: bool,
    spark_warmup: float | None,
    has_dwd: bool,
    window_mode: str,
    window_frames: int,
    window_overlap: int | None,
    vram_policy: str,
    te_file: str = "",
    prompt_beats: int = 1,
    vram_budget_mode: str = "recommended",
    vram_budget_custom_gb: float = 0.0,
) -> dict[str, Any]:
    """L4 + L5 real-VRAM planner: single-pass by default across 6GB~96GB GPUs using adaptive 50-block streaming
    (--vram-budget + --qkv-chunk auto + --preload-codecs off on <=13.5GB); supports manual Low/Recommended/High/Custom
    safety lines. Context windowing for video generation ONLY activates via explicit '||' prompt beats or manual mode."""
    mp_val = (max(256, width) * max(256, height)) / 1_000_000.0
    dur = max(0.5, frames / 24.0) if not is_image else 1.0
    resident_wt_gb = estimate_resident_weight_gb(ckpt_precision, dit_quant)
    n_beats = max(1, int(prompt_beats or 1))

    safe_vram_gb = compute_safe_vram_gb(vram_total_gb, vram_free_gb)

    def _est_act_gb(seg_dur: float) -> float:
        if is_image:
            cfg_m = 1.55 if cfg > 1.0 else 1.0
            ref_m = 1.25 if ref_img_count >= 3 else (1.10 if ref_img_count >= 1 else 1.0)
            return round((0.8 + 0.25 * mp_val) * cfg_m * ref_m, 2)
        mp_sec = mp_val * max(1.0, seg_dur)
        dense_m = 1.45 if (spark_off or (spark_warmup is not None and spark_warmup >= 0.1 and mp_sec >= 5.0)) else 1.0
        cfg_m = 1.65 if cfg > 1.0 else 1.0
        ref_m = 1.25 if (is_swap or has_video_ref or ref_img_count >= 3) else (1.10 if ref_img_count >= 1 else 1.0)
        return round((0.75 + 0.42 * mp_sec) * dense_m * cfg_m * ref_m, 2)

    est_single_act_gb = _est_act_gb(dur)
    est_single_pass_gb = round(resident_wt_gb + est_single_act_gb, 1)

    wf = snap_h3_window_frames(window_frames)
    wo = snap_h3_window_overlap(window_overlap, wf)

    use_window = False
    auto_windowed = False
    single_pass_exceeds = bool(safe_vram_gb > 0 and est_single_pass_gb > safe_vram_gb)

    if not is_image:
        if window_mode == "manual":
            use_window = True
        elif window_mode == "auto":
            if is_swap:
                # 与视频生成共用同一套自动分段判据（predict_auto_beats 的显存档位/时长预测），
                # 完整视频跑起来太长时按 beats 切窗；关掉胶囊开关则 window_mode=off 整段直出。
                can_split = frames > wf and not has_dwd
                if can_split and n_beats >= 2:
                    wf, wo = compute_window_for_beats(frames, n_beats, wo)
                    use_window = True
                    auto_windowed = True
            else:
                # 智能模式：段数由 predict_auto_beats 按时长/显存预测后经 prompt_beats 传入；
                # 预测 >=2 段才切窗，单段剧情一律整段一次直出（用户提示词里的 || 已被屏蔽，不参与决策）。
                # 长视频靠 --vram-budget 按块流式护航，绝不主动切窗重复同一段剧情。
                if n_beats >= 2 and not has_dwd and frames > 73:
                    wf, wo = compute_window_for_beats(frames, n_beats, wo)
                    use_window = True
                    auto_windowed = True

    actual_windows = count_h3_windows(frames, wf, wo) if use_window else 1
    win_dur = wf / 24.0
    est_window_act_gb = _est_act_gb(win_dur)
    est_window_gb = round(resident_wt_gb + est_window_act_gb, 1)
    est_active_gb = est_window_gb if use_window else est_single_pass_gb
    est_active_act_gb = est_window_act_gb if use_window else est_single_act_gb

    # L5 Adaptive Block-Streaming --vram-budget (honors Low / Recommended / High / Custom safety lines)
    vram_budget, vram_budget_gb, anti_wddm_triggered, resolved_bmode = _compute_streaming_budget(
        vram_total_gb,
        safe_vram_gb,
        vram_policy,
        est_active_gb,
        vram_free_gb=vram_free_gb,
        vram_budget_mode=vram_budget_mode,
        vram_budget_custom_gb=vram_budget_custom_gb,
    )
    custom_near_ceiling = bool(
        resolved_bmode == "custom" and vram_total_gb > 0 and vram_budget_gb > 0 and vram_budget_gb >= vram_total_gb - 1.5
    )

    # 单段剧情长视频（无 '||' 且用户未主动切窗）不分段时，主动把整段帧数锁进一个窗口，
    # 阻止 tela.exe 在 --vram-budget 下静默开启内部 MultiDiffusion 并把同一提示词套到每个
    # 窗口重演（"using the full prompt for all N windows"）——这是前后半段剧情重复的根源。
    # 仅长于 22f、且在安全直出时长内、且已注入显存预算时才锁；窗口帧数对齐 H3 17k+5 网格。
    single_pass_lock_wf = 0
    if (
        not is_image
        and not use_window
        and n_beats <= 1
        and frames > 22
        and frames / 24.0 <= 22.0
        and not is_swap
        and not has_video_ref
        and vram_budget_gb > 0
    ):
        single_pass_lock_wf = _ceil_h3_window_frames(frames)

    # Non-streamable working floor (resident=0: keep_mib + 2-block ring + activations)
    eff_prec = ckpt_precision
    dq_low = (dit_quant or "auto").strip().lower()
    if dq_low in ("w4a8", "w4a4", "int4"):
        eff_prec = "int4"
    elif dq_low.startswith("nvfp4"):
        eff_prec = "nvfp4"
    elif dq_low in ("int8", "bf16"):
        eff_prec = dq_low
    keep_ring_gb = 4.5 if eff_prec == "bf16" else (3.1 if eff_prec == "int8" else 2.2)
    # 块流式底噪：低比特底座在 Spark 稀疏注意力下激活近似恒定（官方实测 0.966MP×8s
    # 峰值仅 2.69~2.82GiB），不能沿用 bf16 的 0.42*MP*秒 上界系数，否则 0.97MP 会被
    # 误判超预算。按精度分支取系数：INT4/NVFP4 → 实测档（低）；INT8 → 中间档；
    # bf16 → 保留原保守上界。人物替换多参考仍叠加 ref_m，维持保守。
    # 块流式底噪按「实际单段时长」估算：分段后每个窗口独立跑，底噪只跟单段相关，
    # 绝不能拿整段 dur 估——否则 15s 分 3 段（每段约 5s）却按 15s 算出虚高底噪，
    # 明明已分段还误报「超预算」。未分段时才用整段 dur。
    _stream_seg_dur = win_dur if use_window else dur
    _stream_coef = {"int4": 0.12, "nvfp4": 0.12, "int8": 0.22, "bf16": 0.42}.get(eff_prec, 0.42)
    _stream_dense = bool(spark_off or (spark_warmup is not None and spark_warmup >= 0.1 and mp_val * max(1.0, _stream_seg_dur) >= 5.0))
    if _stream_dense:  # Spark 关闭 / warmup 走稠密段 → 退回保守上界
        _stream_coef = 0.42
    _stream_ref_m = 1.25 if (is_swap or has_video_ref or ref_img_count >= 3) else (1.10 if ref_img_count >= 1 else 1.0)
    est_stream_act_gb = round((0.45 + _stream_coef * mp_val * max(1.0, _stream_seg_dur)) * _stream_ref_m, 2)
    est_stream_floor_gb = round(keep_ring_gb + est_stream_act_gb, 1)
    stream_floor_tight = bool(
        not is_image and vram_budget and vram_budget_gb > 0 and est_stream_floor_gb > vram_budget_gb + 0.3
    )

    mode_cn = {"off": "不设置", "low": "最低保守", "recommended": "推荐安全", "high": "最高激进", "custom": "手动自定义"}.get(resolved_bmode, "推荐安全")

    if stream_floor_tight:
        level = "warn"
        summary = f"流式预算预警：当前安全线 ({mode_cn}) = {vram_budget}，单段工作底噪约 ~{est_stream_floor_gb}G 已超预算。可在「视频时长」卡片把分段帧数调小（多分几段），或降低分辨率档位；若显存实际富余，点「继续生成」即可。"
    elif custom_near_ceiling:
        level = "warn"
        summary = f"自定义安全线偏高：已设定 --vram-budget {vram_budget}（接近 {vram_total_gb:.0f}G 物理上限，若开浏览器等可能触碰共享内存）。"
    elif not is_image and not is_swap and auto_windowed:
        level = "ok"
        b_note = f" + 按块流式 --vram-budget {vram_budget}({mode_cn})" if vram_budget else ""
        summary = f"智能自动分段：按时长与显存拆成 {actual_windows} 段（每段 {wf}f≈{win_dur:.1f}s，重叠 {wo}f）{b_note}。"
    elif anti_wddm_triggered:
        if not use_window and not is_swap and dur <= 22.0:
            level = "ok"
            summary = f"整段一次直出 + 按块流式护航：预计峰值 ~{est_active_gb}G，已按「{mode_cn}」注入 --vram-budget {vram_budget}（不分段、剧情不重复）。"
        elif use_window:
            level = "warn"
            summary = f"防击穿流式保护：单段峰值约 {est_active_gb}G > 安全显存 {safe_vram_gb}G，已启用分段 ({wf}/{wo}帧·{actual_windows}段) + --vram-budget {vram_budget}。"
        else:
            level = "warn"
            summary = f"防击穿流式保护：单次直出峰值约 {est_active_gb}G > 安全显存 {safe_vram_gb}G，已按「{mode_cn}」注入 --vram-budget {vram_budget}。"
    elif auto_windowed:
        level = "warn"
        summary = f"长片自动分段：{mp_val:.2f}MP × {dur:.1f}s 整段预计 {est_single_pass_gb}G，已自动启用分段 ({wf}/{wo}帧·{actual_windows}段)，单段约 {est_window_gb}G。"
    elif vram_budget:
        level = "ok"
        mode_lbl = f"{mp_val:.1f}MP 单帧" if is_image else (f"分段生成 ({actual_windows}段)" if use_window else "整段一次直出")
        preload_note = " + 按需卸载编解码" if (vram_policy == "low_vram" or (0 < vram_total_gb <= 13.5)) else ""
        summary = f"按块流式护航 ({mode_cn})：{vram_total_gb:.0f}G 显存 · 预算 {vram_budget}{preload_note} · 提交 {commit_avail_gb}G · {mode_lbl}。"
    else:
        level = "ok"
        mode_lbl = f"{mp_val:.1f}MP 单帧直出" if is_image else (f"分段生成 ({actual_windows}段)" if use_window else "整段一次直出")
        summary = f"显存充裕 · {vram_total_gb}G 显存 (安全可用 ~{safe_vram_gb}G · 预计峰值 ~{est_active_gb}G) · 提交 {commit_avail_gb}G · {mode_lbl}"

    return {
        "level": level,
        "summary": summary,
        "vram_total_gb": vram_total_gb,
        "vram_free_gb": vram_free_gb,
        "safe_budget_gb": safe_vram_gb,
        "resident_weight_gb": resident_wt_gb,
        "est_single_pass_gb": est_single_pass_gb,
        "est_window_gb": est_window_gb,
        "est_active_gb": est_active_gb,
        "est_stream_floor_gb": est_stream_floor_gb,
        "stream_floor_tight": stream_floor_tight,
        "custom_near_ceiling": custom_near_ceiling,
        "commit_avail_gb": commit_avail_gb,
        "use_window": use_window,
        "auto_windowed": auto_windowed,
        "single_pass_lock_wf": single_pass_lock_wf,
        "window_frames": wf,
        "window_overlap": wo,
        "prompt_beats": n_beats,
        "actual_windows": actual_windows,
        "vram_budget": vram_budget,
        "vram_budget_gb": vram_budget_gb,
        "vram_budget_mode": resolved_bmode,
        "anti_wddm_triggered": anti_wddm_triggered,
    }


_WIN_LABEL_RE = re.compile(
    r"(?:第\s*[一二三四五六七八九十\d]+\s*窗|窗口\s*[一二三四五六七八九十\d]+|window\s*\d+)",
    re.IGNORECASE,
)


_SHOT_LABEL_RE = re.compile(
    r"(?:第\s*[一二三四五六七八九十\d]+\s*[镜幕段]|镜头\s*[一二三四五六七八九十\d]+|shot\s*\d+)",
    re.IGNORECASE,
)


def _detect_requested_window_beats(text: str, seconds: float, explicit_beats: int = 1) -> int:
    """Determines whether the user explicitly asked for multi-window || splits in AI prompt writing."""
    if int(explicit_beats or 1) >= 2:
        return int(explicit_beats)
    s = (text or "").strip()
    if "||" in s:
        return count_prompt_window_beats(s)
    win_hits = {m.group(0).lower().replace(" ", "") for m in _WIN_LABEL_RE.finditer(s)}
    if len(win_hits) >= 2:
        return len(win_hits)
    if float(seconds or 5.0) > 15.0:
        shot_hits = {m.group(0).lower().replace(" ", "") for m in _SHOT_LABEL_RE.finditer(s)}
        if len(shot_hits) >= 2:
            return len(shot_hits)
    return 1
