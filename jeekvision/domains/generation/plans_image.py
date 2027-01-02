# -*- coding: utf-8 -*-
"""图像生成与独立超分编译器（compile_image_plan / compile_upscale_plan）。

由 app.py P2① 迁移落位；只依赖 core 与域内兄弟模块。"""
from __future__ import annotations

from jeekvision.core import state
from jeekvision.core.cliflags import (
    _format_cmd_display,
    append_compat_engine_flags,
    append_preview_flag,
    parse_extra_cli_args,
)
from jeekvision.core.conflicts import _add_upscale_conflict
from jeekvision.core.engine import engine_supports
from jeekvision.core.gpuenv import _device_cli_flags
from jeekvision.core.loraopts import (
    _append_extra_loras,
    infer_ckpt_precision,
    infer_ckpt_role,
    infer_lora_family,
    is_distill_accel_lora,
    resolve_auto_checkpoint_and_lora,
    resolve_effective_sampler_steps,
)
from jeekvision.core.media import IMAGE_SIZE_MAP
from jeekvision.core.modelscan import abs_model_path, resolve_text_encoder
from jeekvision.core.prompts import _ref_prompt_only, _ref_size_cap, _ref_spec
from jeekvision.core.quantflags import _audit_extra_cli_args, select_quant_and_lora_flags
from jeekvision.core.upspec import build_latent_upscale_spec, build_upscale_spec
from jeekvision.core.validate_common import _validate_l0_l2_l3_common
from jeekvision.core.windows import evaluate_vram_and_window
from pathlib import Path
from typing import Any


def compile_image_plan(
    req: "ImageGenReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    *,
    out_path_str: str = "outputs/images/preview.png",
    prompt_arg: str = "@prompt.txt",
    neg_prompt_arg: str = "",
    is_preview: bool = False,
) -> dict[str, Any]:
    """Single source of truth for Still Image generation (L0 -> L6 priority compiler + preview + execution)."""
    models_dir = cfg.get("models_dir", "")
    size = IMAGE_SIZE_MAP.get((req.aspect, req.megapixels), "1536x2720")
    tw, th = [int(x) for x in size.split("x")]
    gpu_cc = int(doc.get("gpu_cc") or 0)
    tela_ver = str(doc.get("tela_version") or "")
    vram_gb = float(doc.get("vram_total_gb") or 0.0)
    vram_free_gb = float(doc.get("vram_free_gb") or 0.0)
    commit_avail_gb = float(doc.get("commit_avail_gb") or 0.0)
    policy = cfg.get("vram_policy", "auto")

    final_ckpt, final_lora = resolve_auto_checkpoint_and_lora(
        models_dir,
        req.checkpoint,
        req.lora,
        "image",
        gpu_cc=gpu_cc,
        allow_missing_for_preview=is_preview,
    )
    img_vae = (req.image_vae or "auto").strip()
    refs = [r.strip() for r in req.ref_images if r.strip()]
    if not refs and req.ref_image.strip():
        refs = [req.ref_image.strip()]
    refs = refs[:9]

    conflicts, valid_knots = _validate_l0_l2_l3_common(
        task_kind="image",
        submode="image",
        effective_ckpt=final_ckpt,
        effective_lora=final_lora,
        lora2_file=req.lora2,
        lora_mode=req.lora_mode,
        dwd_adapter="",
        dit_quant=req.dit_quant,
        attn_quant=req.attn_quant,
        vae_dec_quant="int8",
        sampler=req.sampler,
        steps=req.steps,
        knots_raw=req.knots,
        shift=req.shift,
        cfg=float(req.cfg or 1.0),
        step_cache="off",
        gpu_cc=gpu_cc,
        tela_version=tela_ver,
        models_dir=models_dir,
        expert_override=bool(req.expert_override),
    )

    vplan = evaluate_vram_and_window(
        vram_total_gb=vram_gb,
        vram_free_gb=vram_free_gb,
        commit_avail_gb=commit_avail_gb,
        ram_total_gb=float(doc.get("ram_total_gb") or 0.0),
        ram_avail_gb=float(doc.get("ram_avail_gb") or 0.0),
        ckpt_precision=infer_ckpt_precision(final_ckpt),
        dit_quant=req.dit_quant,
        width=tw,
        height=th,
        frames=1,
        is_image=True,
        is_swap=False,
        has_video_ref=False,
        ref_img_count=len(refs),
        cfg=float(req.cfg or 1.0),
        spark_off=False,
        spark_warmup=None,
        has_dwd=False,
        window_mode="off",
        window_frames=141,
        window_overlap=39,
        vram_policy=policy,
        te_file=str(getattr(req, "text_encoder", "") or ""),
        vram_budget_mode=str(cfg.get("vram_budget_mode") or "recommended"),
        vram_budget_custom_gb=float(cfg.get("vram_budget_custom_gb") or 0.0),
    )

    ckpt_arg = abs_model_path(final_ckpt, cfg, "diffusion_models", "upscale_models")
    lora_arg = abs_model_path(final_lora, cfg, "loras")
    lora2_arg = abs_model_path(req.lora2, cfg, "loras")
    text_enc_arg = resolve_text_encoder(req.text_encoder, cfg)
    img_vae_arg = abs_model_path(img_vae, cfg, "vae", "upscale_models")

    flags = select_quant_and_lora_flags(
        final_ckpt,
        lora_arg,
        vram_gb,
        policy,
        gpu_cc=gpu_cc,
        dit_quant=req.dit_quant,
        attn_quant=req.attn_quant,
        cuda_graph=req.cuda_graph,
        lora_strength=req.lora_strength,
        lora_mode=req.lora_mode,
        lora_sigma=getattr(req, "lora_sigma", ""),
        lora_blocks=getattr(req, "lora_blocks", ""),
        lora2_file=lora2_arg,
        lora2_strength=req.lora2_strength,
        steps=req.steps,
        sampler=req.sampler,
        cfg=float(req.cfg or 1.0),
        shift=req.shift,
        knots=valid_knots,
        text_encoder=text_enc_arg,
        is_video=False,
        explicit_vram_budget=vplan["vram_budget"],
        vram_budget_off=str(vplan.get("vram_budget_mode") or "") == "off",
    )

    cmd = [
        str(state.TELA_EXE),
        "render",
        *_device_cli_flags(doc, cfg),
        "--checkpoint",
        ckpt_arg,
        "--image-vae",
        img_vae_arg,
        *flags,
        "--size",
        size,
        "--frames",
        "1",
        "--audio",
        "none",
        "--seed",
        str(req.seed),
    ]
    if float(req.cfg or 1.0) > 1.0 and neg_prompt_arg:
        cmd += ["--prompt-neg", neg_prompt_arg]
    if refs:
        mp_cap = _ref_size_cap(req, "0.92mp" if len(refs) <= 2 else "0.5mp")
        po = _ref_prompt_only(req)
        for rp in refs:
            cmd += ["--ref", _ref_spec(rp, mp_cap, po)]

    extra_tokens = parse_extra_cli_args(req.extra_args)
    conflicts.extend(_audit_extra_cli_args(extra_tokens, gpu_cc, tela_version=tela_ver))
    # 原生 H3-Image 底座内置 6 步 PDD：叠加 LoRA 里若混入加速/蒸馏 LoRA 也要拦，
    # 与 _validate_l0_l2_l3_common 的主 LoRA 红线保持一致（4step turbo 曾被误判 style 漏网）。
    if "image" in infer_ckpt_role(final_ckpt) and getattr(req, "loras", None):
        for extra_lora in req.loras:
            if not isinstance(extra_lora, dict):
                continue
            if is_distill_accel_lora(str(extra_lora.get("file", ""))):
                conflicts.append({
                    "id": "video_lora_on_image_ckpt", "layer": "L3", "severity": "warn",
                    "hard": False, "allow_try": True,
                    "message": f"原生 H3-Image 生图底座已内置 6 步 PDD，叠加 LoRA 里的视频加速 LoRA (`{extra_lora.get('file')}`) 可能冲突；仍可直接尝试，若异常建议移除。",
                    "fix_label": "移除该加速 LoRA", "fix_patch": {}, "expert_override": False,
                })

    cmd += extra_tokens
    append_compat_engine_flags(cmd, req, cfg=cfg, doc=doc, conflicts=conflicts)  # 图像生成无音频片段锁
    append_preview_flag(cmd, req, cfg=cfg)
    _append_extra_loras(cmd, req, infer_ckpt_precision(final_ckpt) in ("nvfp4", "int4"), cfg=cfg)
    # 0.5.24 原生图像编辑（Ideogram 4.6 masked inpaint / H3 i2i 局部重绘）。
    # 这些 flag 在 0.5.21+ 已有，用 canvas_latent 能力门控（老 20 系 fork 不注入）。
    if engine_supports("canvas_latent"):
        cv = str(getattr(req, "canvas", "") or "").strip()
        if cv and Path(cv).is_file():
            cmd += ["--canvas", cv]
        mk = str(getattr(req, "mask", "") or "").strip()
        if mk and Path(mk).is_file():
            cmd += ["--mask", mk]
        dn = getattr(req, "denoise", None)
        if dn is not None and 0.0 <= float(dn) <= 1.0:
            cmd += ["--denoise", f"{float(dn):g}"]
        dd = str(getattr(req, "diff_diffusion", "auto") or "auto").strip().lower()
        if dd in ("on", "off"):
            cmd += ["--diff-diffusion", dd]
        sb = str(getattr(req, "snapback", "") or "").strip().lower()
        if sb in ("on", "off"):
            cmd += ["--snapback", sb]
    cmd += ["--prompt", prompt_arg, "-o", out_path_str]

    has_hard_errors = any(c["severity"] == "error" and c["hard"] for c in conflicts)
    has_errors = any(c["severity"] == "error" for c in conflicts)
    has_warnings = any(c["severity"] == "warn" for c in conflicts)

    result = {
        "ok": not has_errors,
        "cmd": cmd,
        "cmd_display": _format_cmd_display(cmd),
        "effective": {
            "checkpoint": final_ckpt,
            "ckpt_role": infer_ckpt_role(final_ckpt),
            "ckpt_precision": infer_ckpt_precision(final_ckpt),
            "lora": final_lora,
            "lora_family": infer_lora_family(final_lora),
            "size": size,
            "frames": 1,
            "cfg": float(req.cfg or 1.0),
            "use_window": False,
            "vram_budget": vplan["vram_budget"],
            "gpu_device": int(doc.get("gpu_device") or 0),
            "gpu_count": int(doc.get("gpu_count") or 1),
            "gpu_name": str(doc.get("gpu_name") or ""),
        },
        "vram_plan": vplan,
        "conflicts": conflicts,
        "has_errors": has_errors,
        "has_hard_errors": has_hard_errors,
        "has_warnings": has_warnings,
    }
    _resolved = resolve_effective_sampler_steps(result["cmd"], lora=final_lora)
    result["effective"].update({
        "sampler_resolved": _resolved["sampler_label"],
        "steps_resolved": _resolved["steps_label"],
        "sampler_resolved_raw": _resolved["sampler"],
        "steps_resolved_raw": _resolved["steps"],
        "resolved_source": _resolved["source"],
    })
    return result


def compile_upscale_plan(
    req: "UpscaleReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    *,
    out_path_str: str = "outputs/upscales/preview.png",
    is_preview: bool = False,
) -> dict[str, Any]:
    """Single source of truth for standalone native upscaling (preview + execution)."""
    conflicts: list[dict[str, Any]] = []
    src = (req.input_path or "").strip()
    if not src and not is_preview:
        _add_upscale_conflict(conflicts, "upscale_input_missing", "error", "请先选择要放大的图片或视频。", hard=True)
    if src and not Path(src).is_file():
        _add_upscale_conflict(conflicts, "upscale_input_not_found", "error", f"输入文件不存在：{src}", hard=True)

    latent_spec = build_latent_upscale_spec(req, cfg, doc, conflicts)
    is_latent = bool(latent_spec)
    spec, fam = ("", "latent") if is_latent else build_upscale_spec(req, cfg, doc, conflicts)
    extra_tokens = parse_extra_cli_args(req.extra_args)
    conflicts.extend(_audit_extra_cli_args(extra_tokens, int(doc.get("gpu_cc") or 0), tela_version=str(doc.get("tela_version") or "")))

    # 与其他 compile_*_plan 一致：cmd[0] 必须是可执行文件，否则 run_cmd 的 Popen 会 WinError 2。
    cmd: list[str] = [str(state.TELA_EXE), "render"]
    if src:
        cmd += ["--canvas", src] if is_latent else ["-i", src]
    if is_latent:
        cmd += ["--latent-upscaler", latent_spec]
        # TaoMate 需 rank-128 Ref2VA LoRA；已安装则自动以 --lora 加载（官方命令即如此）。
        adapter = abs_model_path("adapter.safetensors", cfg, "loras")
        if adapter and Path(adapter).is_file():
            cmd += ["--lora", f"{adapter}:1.0"]
    elif spec:
        cmd += ["--upscaler", spec]
    cmd += ["--crf", str(int(req.crf)), "--pix-fmt", (req.pix_fmt or "yuv420p").strip()]
    if int(req.seed) >= 0:
        cmd += ["--seed", str(int(req.seed))]
    cmd += extra_tokens
    # 显式打开 tela 预览 HUD。--preview 默认 auto（只在 TTY 下输出），而我们用管道
    # 捕获子进程输出，auto 会让视频超分全程零输出（日志空白、进度无法解析）。
    if "--preview" not in cmd:
        cmd += ["--preview", "on"]
    cmd += ["-o", out_path_str]

    has_errors = any(c["severity"] == "error" for c in conflicts)
    has_hard = any(c["severity"] == "error" and c["hard"] for c in conflicts)
    return {
        "ok": not has_errors,
        "cmd": cmd,
        "cmd_display": _format_cmd_display(cmd),
        "effective": {
            "upscaler": latent_spec if is_latent else spec,
            "family": fam,
            "mode": "latent" if is_latent else "pixel",
            "input": src,
            "scale": float(req.scale or 2.0),
            "crf": int(req.crf),
        },
        "conflicts": conflicts,
        "has_errors": has_errors,
        "has_hard_errors": has_hard,
        "has_warnings": any(c["severity"] == "warn" for c in conflicts),
    }


# ==============================================================================
# ComfyUI High-Value Parameter Extractor (API JSON + UI Workflow JSON)
# ==============================================================================
def _snap_aspect(raw_aspect: str) -> str:
    low = (raw_aspect or "").lower()
    for asp in ("16:9", "9:16", "4:3", "3:4", "1:1"):
        if asp in low:
            return asp
    return "16:9"


def _snap_mp(raw_mp: float) -> str:
    choices = [0.4, 0.5, 0.7, 0.98, 1.5, 2.0]
    best = min(choices, key=lambda c: abs(c - raw_mp))
    return f"{best:g}"
