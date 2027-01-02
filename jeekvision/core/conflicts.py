# -*- coding: utf-8 -*-
"""生成前冲突登记与硬阻断判据：统一冲突结构（cid/layer/severity/hard/message）与 VAE 防呆。

编译器、参数校验与 worker 共用的唯一冲突出口。"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from jeekvision.core.modelscan import (
    OFFICIAL_AUDIO_VAE_FILES,
    OFFICIAL_VIDEO_VAE_FILES,
    OFFICIAL_VIDEO_VAE_FP16_FILE,
    _installed_vae_names,
    _resolve_selected_vae,
)


TRIAL_ALLOWED_CONFLICT_IDS = frozenset({
    "remake_ckpt_wrong_task",       # Viggle Remake 底座用于普通视频/生图
    "image_ckpt_in_video",          # H3-Image 生图底座用于视频/人物替换
    "remake_requires_viggle_ckpt",  # Viggle Remake 模式选了普通 H3 底座
    "ref2va_mode_with_remake_ckpt", # 人物替换 Ref2VA 模式选了 Viggle 底座
    "video_lora_on_image_ckpt",     # 生图底座叠加视频加速 LoRA
    "dwd_requires_fl2va_int8",      # DWD 适配器与底座路线/精度不匹配
})


def _add_conflict(
    conflicts: list[dict[str, Any]],
    *,
    cid: str,
    layer: str,
    severity: str,
    hard: bool,
    message: str,
    fix_label: str = "",
    fix_patch: dict[str, Any] | None = None,
    expert_override: bool = False,
) -> None:
    eff_sev = severity
    eff_hard = hard
    allow_try = cid in TRIAL_ALLOWED_CONFLICT_IDS
    if allow_try:
        eff_sev = "warn"
        eff_hard = False
    elif severity == "error" and not hard and expert_override:
        eff_sev = "warn"
    conflicts.append({
        "id": cid,
        "layer": layer,
        "severity": eff_sev,
        "hard": eff_hard,
        "allow_try": allow_try,
        "message": message,
        "fix_label": fix_label,
        "fix_patch": fix_patch or {},
    })

def _check_video_vae_requirements(
    req: Any,
    cfg: dict[str, Any] | None,
    conflicts: list[dict[str, Any]] | None = None,
) -> tuple[str, str]:
    """生成前 VAE 防呆：缺少视频/音频 VAE 时登记硬错误（阻断生成）。

    返回 (video_vae_arg, audio_vae_arg) —— 用户显式选择且文件存在时的绝对路径，否则 ""。
    """
    names = _installed_vae_names(cfg)
    video_arg, video_raw = _resolve_selected_vae(getattr(req, "video_vae", ""), cfg)
    audio_arg, audio_raw = _resolve_selected_vae(getattr(req, "audio_vae", ""), cfg)
    video_ok = bool(video_arg and Path(video_arg).is_file())
    audio_ok = bool(audio_arg and Path(audio_arg).is_file())
    add = conflicts if isinstance(conflicts, list) else None

    if video_raw:
        if not video_ok:
            if add is not None:
                _add_conflict(
                    add,
                    cid="selected_video_vae_missing",
                    layer="L1",
                    severity="error",
                    hard=True,
                    message=f"所选的视频 VAE 文件不存在：{video_raw}。请在「VAE 模型」中重新选择，或改回「自动」。",
                )
            video_arg = ""
    elif not (
        any(n in names for n in OFFICIAL_VIDEO_VAE_FILES)
        or (
            OFFICIAL_VIDEO_VAE_FP16_FILE in names
            and str(getattr(req, "vae_dec_quant", "") or "auto").strip().lower() == "fp16"
        )
    ):
        if add is not None:
            _add_conflict(
                add,
                cid="missing_video_vae",
                layer="L1",
                severity="error",
                hard=True,
                message="未检测到视频 VAE 模型（缺少 minimax_h3_video_vae_int8_convrot.safetensors）。请先到「模型管理」下载安装视频 VAE，否则生成会失败。",
            )

    if audio_raw:
        if not audio_ok:
            if add is not None:
                _add_conflict(
                    add,
                    cid="selected_audio_vae_missing",
                    layer="L1",
                    severity="error",
                    hard=True,
                    message=f"所选的音频 VAE 文件不存在：{audio_raw}。请在「VAE 模型」中重新选择，或改回「自动」。",
                )
            audio_arg = ""
    elif not any(n in names for n in OFFICIAL_AUDIO_VAE_FILES):
        if add is not None:
            _add_conflict(
                add,
                cid="missing_audio_vae",
                layer="L1",
                severity="error",
                hard=True,
                message="未检测到音频 VAE 模型（缺少 minimax_h3_audio_vae_fp32.safetensors）。请先到「模型管理」下载安装音频 VAE，否则生成会失败。",
            )
    return (video_arg if video_ok else ""), (audio_arg if audio_ok else "")

def _add_upscale_conflict(
    conflicts: list[dict[str, Any]], cid: str, severity: str, message: str,
    *, hard: bool = False, fix_label: str = "", fix_patch: dict[str, Any] | None = None,
) -> None:
    conflicts.append({
        "id": cid, "layer": "L0", "severity": severity, "hard": hard,
        "message": message, "fix_label": fix_label, "fix_patch": fix_patch,
    })
