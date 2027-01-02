# -*- coding: utf-8 -*-
"""换人/动作迁移编译器（compile_swap_plan）。

由 app.py P2① 迁移落位；只依赖 core 与域内兄弟模块。"""
from __future__ import annotations

import re
from jeekvision.core import state
from jeekvision.core.cliflags import (
    _format_cmd_display,
    append_compat_engine_flags,
    append_preview_flag,
    parse_extra_cli_args,
)
from jeekvision.core.conflicts import _add_conflict
from jeekvision.core.gpuenv import _device_cli_flags
from jeekvision.core.loraopts import (
    _append_extra_loras,
    infer_ckpt_precision,
    infer_ckpt_role,
    infer_lora_family,
    parse_and_validate_pins,
    pins_list_to_csv,
    resolve_auto_checkpoint_and_lora,
    resolve_effective_sampler_steps,
)
from jeekvision.core.media import seconds_to_h3_frames
from jeekvision.core.modelscan import _scan_all_model_dirs, abs_model_path, resolve_text_encoder
from jeekvision.core.prompts import _ref_prompt_only, _ref_size_cap, _ref_spec
from jeekvision.core.quantflags import _audit_extra_cli_args, select_quant_and_lora_flags
from jeekvision.core.validate_common import _validate_l0_l2_l3_common
from jeekvision.core.windows import (
    count_h3_windows,
    default_h3_overlap,
    evaluate_vram_and_window,
)
from jeekvision.domains.generation.prompting import _resolve_guide_mp
from jeekvision.domains.generation.beats import predict_auto_beats
from jeekvision.domains.generation.plans_video import resolve_video_size
from pathlib import Path
from typing import Any


def compile_swap_plan(
    req: "SwapGenReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    *,
    target_size: str = "",
    clip_dur: float = 0.0,
    final_audio: str = "",
    guide_input_path_str: str = "<guide_video>",
    out_path_str: str = "outputs/videos/preview.mp4",
    prompt_arg: str = "@prompt.txt",
    neg_prompt_arg: str = "",
    is_preview: bool = False,
) -> dict[str, Any]:
    """Single source of truth for Video Swap (L0 -> L6 priority compiler + preview + execution)."""
    models_dir = cfg.get("models_dir", "")
    gpu_cc = int(doc.get("gpu_cc") or 0)
    tela_ver = str(doc.get("tela_version") or "")
    vram_gb = float(doc.get("vram_total_gb") or 0.0)
    vram_free_gb = float(doc.get("vram_free_gb") or 0.0)
    commit_avail_gb = float(doc.get("commit_avail_gb") or 0.0)
    policy = cfg.get("vram_policy", "auto")

    req_pane = (getattr(req, "pane", "") or "").strip().lower()
    is_avatar = req_pane == "avatar"
    is_motion = (not is_avatar) and (bool(getattr(req, "motion_transfer", False)) or (
        req_pane == "remake"
        and (getattr(req, "geometry_source", "") or "").strip().lower() == "image"
    ))
    # 数字人 = 静态角色图 + 音频驱动口型，没有视频引导，必须走 Ref2VA 多模态参考链路。
    # tela 的 --remake 硬性要求恰好 1 条 guide video（--ref <video.mp4>），
    # 直接复用换人/动作迁移的 Viggle Remake 会报 "remake mode requires a guide video"。
    if is_avatar:
        swap_engine = "ref2va"
        req = req.model_copy(update={"pins": "", "ref_cache": "off"})
    else:
        # 动作迁移默认由前端给出 Viggle Remake 视频画布 + <Picture 1> 人物与背景双替换契约；
        # 用户显式选择的 swap_engine / checkpoint / LoRA / 采样参数一律原样保留，不在此强制覆盖。
        swap_engine = (req.swap_engine or "ref2va").strip().lower()
        if swap_engine not in ("ref2va", "viggle_swap", "viggle_edit"):
            swap_engine = "ref2va"
    is_remake = swap_engine in ("viggle_swap", "viggle_edit")
    if is_remake:
        # Viggle Remake 独占链路：不继承视频生成页的 DnA 参考缓存；
        # 32B 编码器注入 2B Plato Key 会直接报 "PlatoKey source hidden dim 2048 != encoder hidden dim 5120"。
        upd = {"ref_cache": "off"}
        te_name = str(getattr(req, "text_encoder", "") or "").strip().lower()
        if not re.search(r"(?<![0-9])(?:2b|4b)(?![0-9])", te_name):
            upd["plato_key"] = ""
        req = req.model_copy(update=upd)

    if not target_size:
        asp = req.aspect if req.aspect and req.aspect != "auto" else "9:16"
        default_mp = "0.57" if is_remake else "0.98"
        target_size = resolve_video_size(asp, req.mp or default_mp, "")
    tw, th = [int(x) for x in target_size.split("x")]
    if clip_dur <= 0:
        clip_dur = 5.0 if req.duration_mode == "preview_5s" else 15.0
    frames = seconds_to_h3_frames(clip_dur)

    prefer_role = "remake_edit" if swap_engine == "viggle_edit" else ("remake_swap" if swap_engine == "viggle_swap" else "ref2va")
    final_ckpt, final_lora = resolve_auto_checkpoint_and_lora(
        models_dir,
        req.checkpoint,
        req.lora,
        prefer_role,
        gpu_cc=gpu_cc,
        prefer_precision=str(getattr(req, "prefer_tier", "") or "").strip().lower(),
        allow_missing_for_preview=is_preview,
        auto_accel_ladder=is_avatar,
    )
    conflicts, valid_knots = _validate_l0_l2_l3_common(
        task_kind="swap",
        submode=swap_engine,
        effective_ckpt=final_ckpt,
        effective_lora=final_lora,
        lora2_file="" if is_remake else req.lora2,
        lora_mode=req.lora_mode,
        dwd_adapter="",
        dit_quant=req.dit_quant,
        attn_quant=req.attn_quant,
        vae_dec_quant=req.vae_dec_quant,
        ref_cache=req.ref_cache,
        swap_engine=swap_engine,
        sampler=req.sampler if (is_remake and (req.sampler or "").strip() not in ("", "auto")) else ("euler" if is_remake else req.sampler),
        steps=req.steps if (is_remake and int(req.steps or 0) > 0) else (0 if is_remake else req.steps),
        knots_raw=req.knots,
        shift=req.shift if (is_remake and (req.shift or "").strip()) else ("" if is_remake else req.shift),
        cfg=float(req.cfg or 1.0) if (is_remake and float(req.cfg or 1.0) != 1.0) else (1.0 if is_remake else float(req.cfg or 1.0)),
        step_cache=req.step_cache if (is_remake and (req.step_cache or "").strip() not in ("", "off")) else ("off" if is_remake else req.step_cache),
        gpu_cc=gpu_cc,
        tela_version=tela_ver,
        models_dir=models_dir,
        expert_override=bool(req.expert_override),
    )
    if is_avatar and infer_ckpt_role(final_ckpt) in ("remake_swap", "remake_edit"):
        _add_conflict(
            conflicts,
            cid="avatar_needs_ref2va_ckpt",
            layer="L1",
            severity="error",
            hard=True,
            message="数字人是「静态人像 + 音频」驱动口型，不能使用 Viggle Remake 专用底座（它必须有参考视频）；请选用 Ref2VA 底座（如 minimax-h3-ref2va-int4.safetensors）。",
            fix_label="切为 Ref2VA 底座",
            fix_patch={"checkpoint": "auto", "swap_engine": "ref2va"},
        )

    extra_imgs = [p.strip() for p in req.extra_ref_images if p.strip()][:6]
    total_ref_imgs = 1 + len(extra_imgs)

    # Check Viggle Remake model availability & `--pins` validation
    pins_list: list[int] = []
    pins_csv = ""
    eff_keyframe_until = max(0.0, min(1.0, float(req.keyframe_until if req.keyframe_until is not None else 0.9)))
    if is_remake:
        if models_dir:
            scan_rm = _scan_all_model_dirs(models_dir, gpu_cc=gpu_cc)
            has_match = any(d["filename"] == final_ckpt for d in scan_rm.get("available_dit", []))
            if not has_match:
                _add_conflict(
                    conflicts,
                    cid="viggle_remake_ckpt_missing",
                    layer="L1",
                    severity="error",
                    hard=True,
                    message=f"本机未安装 Viggle Remake 底座 `{final_ckpt}`，请先在「模型管理」勾选 Viggle Remake 下载。",
                    fix_label="切回 Ref2VA 经典人物替换",
                    fix_patch={"swap_engine": "ref2va", "checkpoint": "auto"},
                )
        pins_list, pins_err = parse_and_validate_pins(req.pins)
        if pins_err:
            _add_conflict(
                conflicts,
                cid="invalid_pins",
                layer="L3",
                severity="error",
                hard=True,
                message=pins_err,
                fix_label="清空关键帧号",
                fix_patch={"pins": ""},
            )
        elif pins_list:
            pins_csv = pins_list_to_csv(pins_list)
            if len(pins_list) != total_ref_imgs:
                _add_conflict(
                    conflicts,
                    cid="pins_count_mismatch",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=f"关键帧号 (--pins {pins_csv}) 共有 {len(pins_list)} 个，但当前参考图共 {total_ref_imgs} 张；每个帧号须对应 1 张参考图。",
                    fix_label="清空关键帧号",
                    fix_patch={"pins": ""},
                )
            elif frames > 0 and any(x >= frames for x in pins_list if x >= 0):
                fix_kw = (
                    {"fix_label": "切为完整原视频", "fix_patch": {"duration_mode": "full"}}
                    if req.duration_mode == "preview_5s"
                    else {"fix_label": "清空关键帧号", "fix_patch": {"pins": ""}}
                )
                _add_conflict(
                    conflicts,
                    cid="pins_out_of_range",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=f"关键帧号 {max((x for x in pins_list if x >= 0), default=0)} 超出当前片段总帧数（约 {frames} 帧，合法范围 0..{max(0, frames - 1)}）。",
                    **fix_kw,
                )
        elif swap_engine == "viggle_edit":
            _add_conflict(
                conflicts,
                cid="viggle_edit_recommend_pins",
                layer="L3",
                severity="info",
                hard=False,
                message="Viggle 视频编辑模式通常配合 `--pins`（如 0 或 12,190）锚定修改后的关键帧；留空则按非锚定模式参考。",
            )
        if pins_csv and eff_keyframe_until > 0.0 and (req.ref_cache or "off").strip().lower() not in ("", "off"):
            _add_conflict(
                conflicts,
                cid="remake_pins_ref_cache_disabled",
                layer="L4",
                severity="info",
                hard=False,
                message="Viggle Remake 启用动态关键帧释放 (`--pins` + `keyframe-until > 0`) 时会自动跳过 `--ref-cache` 以确保画面稳定。",
            )

    spark_off = (req.spark_mode or "auto").strip().lower() == "off" or (
        not is_remake and (req.spark_mode or "auto").strip().lower() == "auto" and policy == "quality"
    )
    eff_cfg = float(req.cfg or 1.0)
    raw_wf = int(req.window_frames or 141)
    raw_wo = int(req.window_overlap or default_h3_overlap(raw_wf))

    # 自动分段胶囊开关：默认开启，按视频生成同一套显存档位/时长判据切窗；关闭则整段直出。
    eff_window_mode = (
        "off" if (is_remake or is_avatar or not bool(getattr(req, "auto_segment", True)))
        else str(req.window_mode or "auto")
    )
    swap_pbeats = 1
    swap_auto_note = ""
    if eff_window_mode == "auto":
        swap_pbeats, swap_auto_note = predict_auto_beats(
            prompt="", seconds=clip_dur, frames=frames,
            mp_val=(tw * th) / 1_000_000.0,
            ref_img_count=total_ref_imgs, has_video_ref=not is_avatar,
            submode="swap", window_mode="auto", has_dwd=False,
            doc=doc, dit_quant=req.dit_quant, is_swap=True,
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
        frames=frames,
        is_image=False,
        is_swap=True,
        has_video_ref=not is_avatar,
        ref_img_count=total_ref_imgs,
        cfg=eff_cfg,
        spark_off=spark_off,
        spark_warmup=req.spark_warmup,
        has_dwd=False,
        window_mode=eff_window_mode,
        prompt_beats=swap_pbeats,
        window_frames=raw_wf,
        window_overlap=raw_wo,
        vram_policy=policy,
        te_file=str(getattr(req, "text_encoder", "") or ""),
        vram_budget_mode=str(cfg.get("vram_budget_mode") or "recommended"),
        vram_budget_custom_gb=float(cfg.get("vram_budget_custom_gb") or 0.0),
    )

    use_window = bool(vplan["use_window"])
    wf = int(vplan["window_frames"])
    wo = int(vplan["window_overlap"])

    if eff_window_mode == "manual" and (raw_wf != wf or raw_wo != wo):
        _add_conflict(
            conflicts,
            cid="window_phase_snapped",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"人物替换手动分段已自动对齐 17k+5 网格：{raw_wf}/{raw_wo} → {wf}/{wo} 帧。",
            fix_label=f"对齐为 {wf}/{wo}",
            fix_patch={"window_frames": wf, "window_overlap": wo},
        )

    if use_window and eff_cfg > 1.0:
        if eff_window_mode == "manual":
            _add_conflict(
                conflicts,
                cid="window_cfg_mutex",
                layer="L4",
                severity="error",
                hard=True,
                message="长视频分段人物替换不支持 CFG > 1.0。",
                fix_label="CFG 归 1.0",
                fix_patch={"cfg": 1.0},
            )
        else:
            eff_cfg = 1.0
            _add_conflict(
                conflicts,
                cid="auto_window_cfg_downgrade",
                layer="L4",
                severity="warn",
                hard=False,
                message="长视频自动分段不支持 CFG > 1.0，已自动降回 CFG=1.0。",
                fix_label="同步 CFG=1.0",
                fix_patch={"cfg": 1.0},
            )

    # Hard engine rule (tela.dll): windowed MultiDiffusion & Viggle Remake reject codec/pcrg ref_tokens!
    rtok = (req.ref_tokens or "full").strip().lower()
    want_codec = (not is_remake) and (req.use_codecopsd or rtok == "codec")
    want_pcrg = (not is_remake) and rtok.startswith("pcrg")
    eff_ref_tokens = "full"
    codec_file = Path(models_dir) / "loras" / "codecopsd_minimax_h3_ref2va.safetensors" if models_dir else Path()
    if want_codec or want_pcrg:
        if use_window:
            _add_conflict(
                conflicts,
                cid="window_reftokens_mutex",
                layer="L4",
                severity="warn",
                hard=False,
                message="长视频分段与参考 Token 裁剪（CodecOPSD / PCRG）引擎级互斥，执行时将自动回退全量参考 Token (full)。",
                fix_label="切回 full 参考 Token",
                fix_patch={"ref_tokens": "full"},
            )
            eff_ref_tokens = "full"
        elif want_codec:
            if doc.get("codec_gazer") is False:
                _add_conflict(
                    conflicts,
                    cid="codecopsd_no_gazer",
                    layer="L0",
                    severity="warn",
                    hard=False,
                    message="当前 Windows 版 tela 引擎未内置 CodecOPSD 码流分析器 (codec_gazer=false)，已自动回退 full；建议改用 `--ref-cache auto` 获取 1.45× 加速。",
                    fix_label="改用 DnA 参考缓存 (auto)",
                    fix_patch={"ref_tokens": "full", "ref_cache": "auto"},
                )
                eff_ref_tokens = "full"
            elif codec_file.is_file():
                eff_ref_tokens = "codec"
            else:
                _add_conflict(
                    conflicts,
                    cid="codecopsd_missing",
                    layer="L3",
                    severity="warn",
                    hard=False,
                    message="未安装 codecopsd_minimax_h3_ref2va.safetensors，将回退全量参考 Token (full)。",
                    fix_label="切回 full",
                    fix_patch={"ref_tokens": "full"},
                )
                eff_ref_tokens = "full"
        elif want_pcrg:
            eff_ref_tokens = rtok

    if vplan["anti_wddm_triggered"] and eff_window_mode == "off" and frames > wf and eff_cfg <= 1.0:
        _add_conflict(
            conflicts,
            cid="forced_single_pass_wddm_guard",
            layer="L5",
            severity="warn",
            hard=False,
            message=f"人物替换强制单次直出峰值约 {vplan['est_single_pass_gb']}G 超出安全显存 {vplan['safe_budget_gb']}G，已注入 `--vram-budget {vplan['vram_budget']}` 防 WDDM 假死。",
            fix_label="切回自动分段",
            fix_patch={"window_mode": "auto"},
        )
    if vplan.get("stream_floor_tight"):
        cur_mp = (tw * th) / 1_000_000.0
        target_mp = "0.4" if vram_gb <= 7.0 else "0.5"
        fix_kw = (
            {"fix_label": f"降到 {target_mp} MP 安全档", "fix_patch": {"mp": target_mp}}
            if cur_mp > float(target_mp) + 0.08
            else {}
        )
        _add_conflict(
            conflicts,
            cid="small_vram_single_pass_tight",
            layer="L5",
            severity="warn",
            hard=False,
            message=(
                f"当前 {vram_gb:.0f}G 显存按块流式预算为 {vplan['vram_budget']}，"
                f"人物替换单次激活的块流式底噪约需 ~{vplan['est_stream_floor_gb']}G，已超预算，建议降低分辨率档位或换 INT4/W4A8 底座。"
            ),
            **fix_kw,
        )

    ckpt_arg = abs_model_path(final_ckpt, cfg, "diffusion_models", "upscale_models")
    lora_arg = abs_model_path(final_lora, cfg, "loras")
    lora2_arg = abs_model_path(req.lora2, cfg, "loras")
    text_enc_arg = resolve_text_encoder(req.text_encoder, cfg)
    codec_lora_arg = abs_model_path("codecopsd_minimax_h3_ref2va.safetensors", cfg, "loras")

    flags = select_quant_and_lora_flags(
        final_ckpt,
        lora_arg,
        vram_gb,
        policy,
        gpu_cc=gpu_cc,
        dit_quant=req.dit_quant,
        attn_quant=req.attn_quant,
        vae_enc_quant=req.vae_enc_quant,
        vae_dec_quant=req.vae_dec_quant,
        cuda_graph=req.cuda_graph,
        ref_vlm_drop=req.ref_vlm_drop,
        ref_cache=req.ref_cache,
        remake_mode=swap_engine if is_remake else "",
        pins_csv=pins_csv,
        keyframe_until=eff_keyframe_until,
        lora_strength=req.lora_strength,
        lora_mode=req.lora_mode,
        lora_sigma=getattr(req, "lora_sigma", ""),
        lora_blocks=getattr(req, "lora_blocks", ""),
        lora2_file=lora2_arg,
        lora2_strength=req.lora2_strength,
        steps=req.steps,
        sampler=req.sampler,
        cfg=eff_cfg,
        shift=req.shift,
        knots=valid_knots,
        spark_mode=req.spark_mode,
        spark_tau=req.spark_tau,
        spark_warmup=req.spark_warmup,
        spark_min_rows=req.spark_min_rows,
        step_cache=req.step_cache,
        step_cache_thresh=req.step_cache_thresh,
        text_encoder=text_enc_arg,
        is_video=True,
        explicit_vram_budget=vplan["vram_budget"],
        vram_budget_off=str(vplan.get("vram_budget_mode") or "") == "off",
    )

    cmd = [
        str(state.TELA_EXE),
        "render",
        *_device_cli_flags(doc, cfg),
        "--checkpoint",
        ckpt_arg,
        *flags,
    ]
    if eff_ref_tokens == "codec":
        cmd += ["--lora", f"{codec_lora_arg}:1.0:ref", "--ref-tokens", "codec"]
    elif eff_ref_tokens.startswith("pcrg"):
        cmd += ["--ref-tokens", eff_ref_tokens]

    if req.ref_mask and req.ref_mask.strip():
        cmd += ["--ref-mask", req.ref_mask.strip()]

    img_cap = _ref_size_cap(req, "0.92mp" if not extra_imgs else "0.6mp")
    role_ref = req.role_image.strip() or "<role_image>"
    out_mp = round((tw * th) / 1_000_000.0, 2)
    guide_mp = _resolve_guide_mp(
        req.guide_mp,
        req.char_type,
        is_remake=is_remake,
        has_pins=bool(pins_csv),
        output_mp=out_mp,
    )
    guide_ref_spec = f"{guide_input_path_str}:{guide_mp}mp" if guide_mp else guide_input_path_str
    eff_audio = final_audio or ("forced" if req.audio_mode in ("auto", "forced", "") else req.audio_mode)

    extra_cap = _ref_size_cap(req, "0.5mp")
    if is_avatar:
        # 数字人（Ref2VA 音频驱动人像）：角色图作为 <Picture 1> 锁身份与场景，
        # 上传音频作为唯一的 <Audio 1> 驱动口型并由 --audio forced 1:1 复用；
        # 首帧由 --first-frame 钉住，绝不走 --remake / --pins（那需要 guide video）。
        cmd += ["--ref", _ref_spec(role_ref, img_cap, False)]
        for ep in extra_imgs:
            cmd += ["--ref", _ref_spec(ep, extra_cap, False)]
        aud_ref = str(getattr(req, "audio_ref", "") or "").strip()
        if aud_ref and Path(aud_ref).is_file():
            cmd += ["--ref", aud_ref]
    elif is_remake:
        # Official Viggle Remake `--remake on` expects [guide, sheets/pins] ref ordering.
        # Character sheets also need the same MP cap as Ref2VA refs; an uncapped 2MP+ sheet
        # dilutes the Qwen3-VL / DiT identity signal and can fall back to the guide performer.
        cmd += ["--ref", guide_ref_spec, "--ref", _ref_spec(role_ref, img_cap, False)]
        for ep in extra_imgs:
            cmd += ["--ref", _ref_spec(ep, extra_cap, False)]
    else:
        cmd += ["--ref", _ref_spec(role_ref, img_cap, _ref_prompt_only(req))]
        for ep in extra_imgs:
            cmd += ["--ref", _ref_spec(ep, extra_cap, _ref_prompt_only(req))]
        cmd += ["--ref", guide_ref_spec]

    _ff = str(getattr(req, "first_frame", "") or "").strip()
    if _ff and Path(_ff).is_file():
        cmd += ["--first-frame", _ff]

    if not is_remake:
        if getattr(req, "refmods", None):
            for rm in req.refmods[:4]:
                nm = str(rm.get("name", "")).strip()
                if not nm:
                    continue
                # RefMod 模块可能在任意附加目录；裸名先解析绝对路径。
                nm = abs_model_path(nm, cfg, "refmods")
                st = max(0.0, min(1.0, float(rm.get("strength", 1.0) or 0)))
                cmd += ["--refmod", f"{nm}:{st:.2f}"]
        elif req.refmod.strip():
            strength = max(0.0, min(1.0, float(req.refmod_strength)))
            copies = max(1, min(4, int(req.refmod_copies or 1)))
            rm_name = abs_model_path(req.refmod.strip(), cfg, "refmods")
            cmd += ["--refmod", f"{rm_name}:{strength:.2f}:{copies}"]

    cmd += [
        "--size",
        target_size,
    ]
    if is_avatar:
        # 数字人无视频引导，tela 默认只出 73 帧（3.0s）；必须显式下发 --frames 才能按目标音频时长出片。
        frames = seconds_to_h3_frames(clip_dur)
        while frames / 24.0 < clip_dur - 0.01:
            frames += 17
        cmd += ["--frames", str(frames)]
    cmd += [
        "--audio",
        eff_audio,
        "--crf",
        str(max(0, min(51, int(req.crf if req.crf is not None else 16)))),
        "--pix-fmt",
        req.pix_fmt if req.pix_fmt in ("yuv420p", "yuv444p") else "yuv420p",
        "--seed",
        str(req.seed),
    ]

    if eff_cfg > 1.0 and neg_prompt_arg:
        cmd += ["--prompt-neg", neg_prompt_arg]

    if use_window:
        w_rope = req.window_rope if req.window_rope in ("local", "global") else "local"
        w_blend = req.window_blend if req.window_blend in ("auto", "pin", "average", "warmup") else "warmup"
        cmd += ["--window-frames", str(wf), "--window-overlap", str(wo), "--window-rope", w_rope, "--window-blend", w_blend]

    extra_tokens = parse_extra_cli_args(req.extra_args)
    conflicts.extend(_audit_extra_cli_args(extra_tokens, gpu_cc, tela_version=tela_ver))
    cmd += extra_tokens
    append_compat_engine_flags(cmd, req, audio_arg=eff_audio, with_audio_slice=True, cfg=cfg, doc=doc, conflicts=conflicts, segmented=bool(use_window))
    append_preview_flag(cmd, req, cfg=cfg)
    _append_extra_loras(cmd, req, infer_ckpt_precision(final_ckpt) in ("nvfp4", "int4"), cfg=cfg)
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
            "size": target_size,
            "frames": frames,
            "cfg": eff_cfg,
            "use_window": use_window,
            "window_frames": wf,
            "window_overlap": wo,
            "actual_windows": count_h3_windows(frames, wf, wo) if use_window else 1,
            "auto_segment": bool(getattr(req, "auto_segment", True)),
            "auto_segment_beats": swap_pbeats,
            "auto_segment_note": swap_auto_note,
            "vram_budget": vplan["vram_budget"],
            "ref_tokens": eff_ref_tokens,
            "ref_cache": req.ref_cache,
            "attn_quant": req.attn_quant,
            "swap_engine": swap_engine,
            "motion_transfer": bool(is_motion),
            "motion_prompt_only": False,
            "pins": pins_csv,
            "keyframe_until": eff_keyframe_until if (is_remake and pins_csv) else 0.0,
            "guide_mp": guide_mp,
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
    _resolved = resolve_effective_sampler_steps(
        result["cmd"], lora=final_lora,
        is_remake=bool(is_remake),
        remake_mode=str(getattr(req, "remake_mode", "") or ""),
    )
    result["effective"].update({
        "sampler_resolved": _resolved["sampler_label"],
        "steps_resolved": _resolved["steps_label"],
        "sampler_resolved_raw": _resolved["sampler"],
        "steps_resolved_raw": _resolved["steps"],
        "resolved_source": _resolved["source"],
    })
    return result
