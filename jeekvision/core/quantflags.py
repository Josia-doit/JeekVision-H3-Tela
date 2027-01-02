# -*- coding: utf-8 -*-
"""量化与 LoRA 旗标编译：select_quant_and_lora_flags、附加 CLI 保护清单与审计。

编译器共用的量化/采样/LoRA 旗标判定层，只依赖 engine/vram/loraopts。"""
from __future__ import annotations

from typing import Any

from jeekvision.core.engine import engine_supports, get_tela_version, tela_version_at_least
from jeekvision.core.loraopts import (
    PIKA_6STEP_KNOTS,
    VIGGLE_EDIT_KNOTS,
    VIGGLE_SWAP_KNOTS,
    _format_lora_spec,
    infer_lora_family,
    validate_knots_csv,
)
from jeekvision.core.vram import compute_vram_budget_flags


def select_quant_and_lora_flags(
    checkpoint: str,
    lora_file: str,
    vram_total_gb: float,
    vram_policy: str,
    *,
    gpu_cc: int = 0,
    dit_quant: str = "auto",
    attn_quant: str = "auto",
    vae_enc_quant: str = "auto",
    vae_dec_quant: str = "auto",
    cuda_graph: str = "auto",
    ref_vlm_drop: str = "auto",
    ref_cache: str = "off",
    remake_mode: str = "",  # "" | "viggle_swap" | "viggle_edit"
    pins_csv: str = "",
    keyframe_until: float = 0.9,
    lora_strength: float = 1.0,
    lora_mode: str = "auto",
    lora_sigma: str = "",
    lora_blocks: str = "",
    lora2_file: str = "",
    lora2_strength: float = 1.0,
    dwd_adapter: str = "",
    steps: int = 0,
    sampler: str = "auto",
    cfg: float = 1.0,
    shift: str = "",
    knots: str = "",
    spark_mode: str = "auto",
    spark_tau: float | None = None,
    spark_warmup: float | None = None,
    spark_min_rows: int | None = None,
    spark_topk: float | None = None,
    step_cache: str = "off",
    step_cache_thresh: float | None = None,
    text_encoder: str = "",
    is_video: bool = True,
    explicit_vram_budget: str = "",
    vram_budget_off: bool = False,
) -> list[str]:
    """Compiles verified Tela v0.4.x CLI flags (never emits deprecated v0.3 flags)."""
    flags: list[str] = []
    ckpt_low = checkpoint.lower()
    is_nvfp4 = "nvfp4" in ckpt_low
    is_int4 = "int4" in ckpt_low
    is_bf16 = "bf16" in ckpt_low
    is_lowbit = is_nvfp4 or is_int4

    # 1. DiT quantization (strict v0.4.x vocabulary: nvfp4|nvfp4a8|w4a8|int8|bf16)
    dq = (dit_quant or "auto").strip().lower()
    if dq in ("", "auto"):
        if is_nvfp4:
            dq = "nvfp4"
        elif is_int4:
            dq = "w4a8"
        elif is_bf16:
            dq = "bf16"
        else:
            dq = "int8"
    elif dq == "int4":
        dq = "w4a8"
    elif dq == "w4a4" and gpu_cc >= 90:
        dq = "nvfp4" if is_nvfp4 and gpu_cc >= 120 else "w4a8"
    flags += ["--quant", f"dit={dq}"]

    # 2. Video VAE quantization (v0.4.21: vae-video-enc=int8|fp16, vae-video-dec=int8|int8:bf16|int4 [no int4 on sm_90+])
    veq = (vae_enc_quant or "auto").strip().lower()
    if veq == "fp16" or (veq == "auto" and vram_policy == "quality" and vram_total_gb >= 20.0):
        flags += ["--quant", "vae-video-enc=fp16"]
    elif veq == "int8":
        flags += ["--quant", "vae-video-enc=int8"]

    vdq = (vae_dec_quant or "auto").strip().lower()
    # vae-video-dec=fp16 是 tela 0.5.22 新增的原生 FP16 视频 VAE 解码器，
    # 画质更好但更吃显存；仅引擎支持时下发，否则回退 int8:bf16。
    fp16_dec_ok = engine_supports("quant_w4a16") or tela_version_at_least(get_tela_version(), (0, 5, 22))
    if vdq == "fp16" and fp16_dec_ok:
        flags += ["--quant", "vae-video-dec=fp16"]
    elif vdq == "int8:bf16":
        flags += ["--quant", "vae-video-dec=int8:bf16"]
    elif vdq == "int4" and 0 < gpu_cc < 90:
        flags += ["--quant", "vae-video-dec=int4"]
    else:
        flags += ["--quant", "vae-video-dec=int8"]

    # 3. Attention, Text Encoder, CUDA Graph, Ref VLM Drop & DnA Ref Cache (v0.4.9–v0.4.21)
    aq = (attn_quant or "auto").strip().lower()
    if aq == "fp4" and (gpu_cc == 0 or gpu_cc >= 120):
        flags += ["--quant", "attn=fp4"]
    elif aq in ("fp8", "int8"):
        flags += ["--quant", f"attn={aq}"]

    cg = (cuda_graph or "auto").strip().lower()
    if cg in ("on", "off"):
        flags += ["--cuda-graph", cg]

    rvd = (ref_vlm_drop or "auto").strip().lower()
    if rvd in ("on", "off"):
        flags += ["--ref-vlm-drop", rvd]

    rc_val = (ref_cache or "off").strip().lower()
    is_remake = remake_mode in ("viggle_swap", "viggle_edit")
    if is_video and rc_val and rc_val != "off":
        if rc_val in ("auto", "dna") or rc_val.startswith("dna:"):
            if not (is_remake and pins_csv and float(keyframe_until or 0.0) > 0.0):
                flags += ["--ref-cache", rc_val]

    if is_remake:
        flags += ["--remake", "on"]
        if pins_csv:
            ku = max(0.0, min(1.0, float(keyframe_until if keyframe_until is not None else 0.9)))
            flags += ["--pins", pins_csv, "--keyframe-until", f"{ku:g}"]

    if text_encoder and text_encoder.strip() not in ("", "auto"):
        flags += ["--text-encoder", text_encoder.strip()]

    flags += compute_vram_budget_flags(
        vram_total_gb, vram_policy, explicit_budget=explicit_vram_budget, disabled=vram_budget_off
    )

    # 4. Spark sparse attention (must be explicit because --checkpoint skips presets/default.txt!)
    sm = (spark_mode or "auto").strip().lower()
    if is_video:
        if sm == "off":
            flags += ["--spark", "off"]
        elif sm == "on" or (sm == "auto" and (is_remake or vram_policy != "quality")):
            flags += ["--spark", "on"]
            if spark_tau is not None and float(spark_tau) > 0:
                flags += ["--spark-tau", f"{float(spark_tau):g}"]
            if spark_warmup is not None and 0.0 <= float(spark_warmup) <= 1.0:
                flags += ["--spark-warmup", f"{float(spark_warmup):g}"]
            if spark_min_rows is not None and int(spark_min_rows) > 0:
                flags += ["--spark-min-rows", str(int(spark_min_rows))]
            if spark_topk is not None and 0.0 < float(spark_topk) <= 1.0:
                flags += ["--spark-topk", f"{float(spark_topk):g}"]

    # 5. Step cache (TeaCache / Taylor / Reuse / LiteCa · 0.5.24)
    # liteca=模型无关的≥10步确定性ODE提速(1.7~1.8×)，零旋钮；reuse+taylor 为 0.5.24 新增组合档。
    sc = (step_cache or "off").strip().lower()
    if is_video and sc in ("tea", "taylor", "reuse", "reuse+tea", "reuse+taylor", "liteca"):
        flags += ["--step-cache", sc]
        # liteca 无可调阈值（引擎零旋钮），不下发 --step-cache-thresh。
        if sc != "liteca" and step_cache_thresh is not None and float(step_cache_thresh) > 0:
            flags += ["--step-cache-thresh", f"{float(step_cache_thresh):g}"]

    # 6. LoRAs & optional pi-H3 DWD adapter
    # DWD 是 4 步免解码直出、自带 DiT adapter，引擎级不与其它 LoRA 共存（会 overlay 冲突/崩坏）。
    # 🔴 优先级（用户约定）：自定义 Sigmas(knots) > 手动步数 > DWD > 自动步数。
    #   · 填了自定义 Sigmas：本次忽略 DWD 与步数框，但加速 LoRA 正常生效 → 引擎级只需 --knots + --lora。
    #   · 因此 sigma_active 时把 has_dwd 视为 False，既不下发 --dwd-adapter，也不再屏蔽 LoRA。
    # 无 sigma 时维持原逻辑：DWD 与 LoRA 互斥，保留 --lora none 覆盖任何隐式/默认 LoRA。
    # Viggle Remake 同样尊重用户显式选择的 LoRA（默认 none 保持官方 6 步配方不变）。
    valid_knots = validate_knots_csv(knots)
    sigma_active = bool(valid_knots)
    has_dwd = (not is_remake) and bool(dwd_adapter and dwd_adapter.strip().lower() not in ("", "none")) and not sigma_active
    flags += ["--lora", "none"]
    lora_low = (lora_file or "none").strip().lower()
    lora_fam = infer_lora_family(lora_file)
    if not has_dwd:
        # 引擎硬约束：含 DiT adapter weight overrides 的专用适配器（CodecOPSD / pi-H3 DWD）
        # 要求 `:fold` + INT8/BF16 底座，不能经主/副 LoRA 槽挂载（应走 --dwd-adapter）。
        # 即使绕过自检也不下发，避免引擎秒退。
        if lora_file and lora_low not in ("none", "") and infer_lora_family(lora_file) not in ("codecopsd", "dwd"):
            flags += ["--lora", _format_lora_spec(
                lora_file.strip(), lora_strength, lora_mode, is_lowbit,
                sigma_range=lora_sigma, blocks_spec=lora_blocks,
            )]
        if (not is_remake and lora2_file and lora2_file.strip().lower() not in ("none", "")
                and infer_lora_family(lora2_file) not in ("codecopsd", "dwd")):
            flags += ["--lora", _format_lora_spec(lora2_file.strip(), lora2_strength, lora_mode, is_lowbit)]

    if has_dwd:
        flags += ["--dwd-adapter", dwd_adapter.strip()]

    # 7. Sampler, CFG, Shift, Knots / Steps
    _remake_default_sampling = (
        (not (sampler or "").strip() or (sampler or "").strip().lower() == "auto")
        and not int(steps or 0)
        and abs(float(cfg or 1.0) - 1.0) < 1e-6
        and not sigma_active
        and not (shift or "").strip()
    )
    if is_remake and _remake_default_sampling:
        # 默认走内置 6 步蒸馏曲线；用户显式指定采样参数时走通用分支，自由搭配测试。
        remake_knots = VIGGLE_EDIT_KNOTS if remake_mode == "viggle_edit" else VIGGLE_SWAP_KNOTS
        flags += ["--sampler", "euler", "--cfg", "1.0", "--knots", remake_knots]
        return flags
    samp = (sampler or "auto").strip().lower()
    if samp in ("", "auto"):
        if has_dwd or lora_fam == "dwd":
            samp = "piflow"
        elif lora_fam == "pika":
            samp = "lcm"
        elif lora_fam in ("lightx2v", "pika_8step"):
            samp = "euler"
        elif valid_knots:
            samp = "lcm" if "pika" in lora_low else "euler"
        elif "4step" in lora_low or "4_step" in lora_low:
            samp = "euler"
        elif lora_low == "none":
            samp = "" if "image" in ckpt_low else "euler"
        else:
            samp = ""

    if samp in ("lcm", "euler", "piflow"):
        flags += ["--sampler", samp]

    eff_cfg = float(cfg) if cfg is not None else 1.0
    if eff_cfg > 1.0:
        flags += ["--cfg", f"{eff_cfg:g}"]
    elif (samp == "euler" or lora_low == "none" or lora_fam in ("lightx2v", "pika", "pika_8step")
          or "4step" in lora_low or "4_step" in lora_low or has_dwd):
        flags += ["--cfg", "1.0"]

    eff_shift = (shift or "").strip()
    if not eff_shift and lora_fam == "lightx2v" and not valid_knots:
        eff_shift = "6/3"
    if eff_shift:
        flags += ["--shift", eff_shift]

    if valid_knots:
        flags += ["--knots", valid_knots]
    elif steps and int(steps) > 0:
        flags += ["--steps", str(int(steps))]
    else:
        if has_dwd or lora_fam == "dwd":
            flags += ["--steps", "4"]
        elif lora_fam == "pika":
            flags += ["--knots", PIKA_6STEP_KNOTS]
        elif lora_fam in ("lightx2v", "pika_8step"):
            flags += ["--steps", "8"]
        elif "4step" in lora_low or "4_step" in lora_low:
            # ref2v/fl2v turbo 4step 蒸馏 LoRA：文件名带 4step 即按 4 步下发，
            # 与 resolve_effective_sampler_steps 的预览推断保持一致，避免引擎回落默认 12 步。
            flags += ["--steps", "4"]
        elif lora_low == "none" and "image" not in ckpt_low:
            flags += ["--steps", "25"]

    return flags


_GUARDED_CLI_FLAGS = {
    "--device",
    "--checkpoint",
    "--quant",
    "--vram-budget",
    "--lora",
    "--dwd-adapter",
    "--sampler",
    "--steps",
    "--knots",
    "--cfg",
    "--shift",
    "--spark",
    "--spark-tau",
    "--spark-warmup",
    "--spark-min-rows",
    "--step-cache",
    "--window-frames",
    "--window-overlap",
    "--ref-tokens",
    "--ref-cache",
    "--preset",
    "--remake",
    "--pins",
    "--keyframe-until",
    "--first-frame",
    "--last-frame",
}


def _audit_extra_cli_args(extra_tokens: list[str], gpu_cc: int, tela_version: str = "") -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    if not extra_tokens:
        return issues
    overridden: list[str] = []
    for idx, tok in enumerate(extra_tokens):
        low = tok.lower()
        nxt = extra_tokens[idx + 1].lower() if idx + 1 < len(extra_tokens) else ""
        if low in _GUARDED_CLI_FLAGS and low not in overridden:
            overridden.append(low)
        if low == "--quant" and nxt:
            if nxt in ("dit=nvfp4", "dit=nvfp4a8", "attn=fp4", "attn-dense=fp4", "attn-sparse=fp4") and 0 < gpu_cc < 120:
                issues.append({
                    "id": "extra_quant_nvfp4_gpu",
                    "layer": "L0",
                    "severity": "error",
                    "hard": True,
                    "message": f"附加 CLI 中的 `--quant {nxt}` 仅支持 RTX 50 系 (sm_120+)，当前显卡 sm_{gpu_cc} 会直接崩溃。",
                    "fix_label": "清空附加参数",
                    "fix_patch": {"extra_args": ""},
                })
            if nxt in ("dit=w4a4", "vae-video-dec=int4") and gpu_cc >= 90:
                issues.append({
                    "id": "extra_quant_w4a4_sm90",
                    "layer": "L0",
                    "severity": "error",
                    "hard": True,
                    "message": f"附加 CLI 中的 `--quant {nxt}` 在 sm_{gpu_cc} (40/50 系) 已被硬件移除，会直接崩溃。",
                    "fix_label": "清空附加参数",
                    "fix_patch": {"extra_args": ""},
                })
            if nxt in ("vae-video-dec=int8:tile", "vae-video-dec=int4:tile") and tela_version_at_least(tela_version, (0, 4, 16)):
                issues.append({
                    "id": "extra_quant_tile_removed",
                    "layer": "L0",
                    "severity": "error",
                    "hard": True,
                    "message": f"附加 CLI 中的 `--quant {nxt}` 已在 tela v0.4.16+ 移除（现已默认使用无缝羽化解码），继续传入会报错。",
                    "fix_label": "清空附加参数",
                    "fix_patch": {"extra_args": ""},
                })
    if overridden:
        issues.append({
            "id": "extra_args_override",
            "layer": "L6",
            "severity": "warn",
            "hard": False,
            "message": f"附加 CLI 参数包含受保护项 ({', '.join(overridden)})，将追加在命令行末尾并可能覆盖中台保护策略。",
            "fix_label": "清空附加参数",
            "fix_patch": {"extra_args": ""},
        })
    return issues
