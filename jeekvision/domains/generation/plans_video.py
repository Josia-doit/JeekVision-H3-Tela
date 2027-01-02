# -*- coding: utf-8 -*-
"""视频生成编译器（compile_video_plan）：L0→L6 命令计划单一事实源。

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
from jeekvision.core.conflicts import _add_conflict, _check_video_vae_requirements
from jeekvision.core.engine import engine_supports, tela_version_at_least
from jeekvision.core.gpuenv import _device_cli_flags
from jeekvision.core.loraopts import (
    _append_extra_loras,
    infer_ckpt_precision,
    infer_ckpt_role,
    infer_lora_family,
    parse_and_validate_pins,
    pins_list_to_csv,
    resolve_auto_checkpoint_and_lora,
    resolve_dwd_adapter,
    resolve_effective_sampler_steps,
    validate_knots_csv,
)
from jeekvision.core.media import VIDEO_SIZE_MAP, seconds_to_h3_frames
from jeekvision.core.modelscan import _scan_all_model_dirs, abs_model_path, resolve_text_encoder
from jeekvision.core.prompts import _ref_prompt_only, _ref_size_cap, _ref_spec
from jeekvision.core.quantflags import _audit_extra_cli_args, select_quant_and_lora_flags
from jeekvision.core.upspec import apply_video_latent_two_stage
from jeekvision.core.validate_common import _validate_l0_l2_l3_common
from jeekvision.core.vram import align32, sm75_active
from jeekvision.core.windows import (
    compute_window_for_beats,
    count_h3_windows,
    count_prompt_window_beats,
    default_h3_overlap,
    evaluate_vram_and_window,
)
from jeekvision.domains.generation.prompting import _is_audio_path, _is_video_path
from jeekvision.domains.generation.beats import _normalize_shots_payload, predict_auto_beats
from pathlib import Path
from typing import Any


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


def resolve_video_size(aspect: str, mp: str, fallback_size: str = "") -> str:
    """Resolves official aspect x MP (0.4/0.5/0.7/0.98/1.5/2.0) to exact 32-multiple WxH.

    Custom sizes may arrive either in `fallback_size` (preferred) or embedded directly
    in `mp` (legacy snapshots stored "960x480" in the mp slot). Both are honored so a
    custom resolution is never silently replaced by the default 1312x736.
    """
    def _as_wh(raw: str) -> str:
        if not raw or "x" not in raw.lower():
            return ""
        try:
            ws, hs = raw.lower().split("x", 1)
            w, h = int(float(ws)), int(float(hs))
            if w > 0 and h > 0:
                return f"{align32(w)}x{align32(h)}"
        except (ValueError, TypeError):
            pass
        return ""

    mp_key = (mp or "").strip().lower().replace("mp", "")
    asp_key = (aspect or "").strip()
    if mp_key in VIDEO_SIZE_MAP and asp_key in VIDEO_SIZE_MAP[mp_key]:
        return VIDEO_SIZE_MAP[mp_key][asp_key]
    # Custom WxH: prefer the explicit `size` field, then a WxH value sitting in `mp`.
    custom = _as_wh(fallback_size) or _as_wh(str(mp or ""))
    if custom:
        return custom
    return VIDEO_SIZE_MAP["0.98"]["16:9"]


def compile_video_plan(
    req: "VideoGenReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    *,
    out_path_str: str = "outputs/videos/preview.mp4",
    prompt_arg: str = "@prompt.txt",
    neg_prompt_arg: str = "",
    storyboard_arg: str = "@storyboard.json",
    is_preview: bool = False,
) -> dict[str, Any]:
    """Single source of truth for Video generation (L0 -> L6 priority compiler + preview + execution)."""
    models_dir = cfg.get("models_dir", "")
    target_size = resolve_video_size(req.aspect, req.mp, req.size)
    tw, th = [int(x) for x in target_size.split("x")]
    frames = seconds_to_h3_frames(req.seconds)
    # 视频续写页「过渡帧不包含在续写时长内」：引擎 --frames 是成片总帧数（含冻结过渡帧），
    # 因此在续写帧数之外补上过渡帧数，保证实际新内容仍为所选续写时长对应的帧数。
    if bool(getattr(req, "extend_frames_outside", False)) and str(getattr(req, "extend", "") or "").strip():
        try:
            _ex_extra = max(0, int(getattr(req, "extend_frames", 0) or 0))
        except (TypeError, ValueError):
            _ex_extra = 0
        frames += _ex_extra
    gpu_cc = int(doc.get("gpu_cc") or 0)
    vram_gb = float(doc.get("vram_total_gb") or 0.0)
    vram_free_gb = float(doc.get("vram_free_gb") or 0.0)
    commit_avail_gb = float(doc.get("commit_avail_gb") or 0.0)
    policy = cfg.get("vram_policy", "auto")

    submode = req.video_submode or "standard"
    items = [x.strip() for x in req.ref_items if x.strip()]
    # 无素材 = 文生视频，与用户所选的界面模式无关。前端在素材清空时已把 submode 归一为
    # standard；这里是兜底，覆盖 API 直调、旧工作流与「复用参数」等绕过前端同步的路径，
    # 避免空素材仍走 multiref/fl2va 触发硬错误或选错底座。
    has_any_ref = bool(items) or bool((req.ref_image or "").strip()) or bool((req.first_frame or "").strip()) or bool((req.last_frame or "").strip())
    if not has_any_ref and submode in ("multiref", "fl2va", "standard"):
        submode = "standard"
    img_refs = [x for x in items if not _is_video_path(x) and not _is_audio_path(x)][:27] if submode == "multiref" else ([req.ref_image.strip()] if submode == "standard" and req.ref_image.strip() else [])
    vid_refs = [x for x in items if _is_video_path(x)][:16] if submode == "multiref" else []
    aud_refs = [x for x in items if _is_audio_path(x)][:16] if submode == "multiref" else []

    # 视频页详细参数开启 Viggle Remake 时，自动底座优先匹配对应的 Remake 专用底座。
    remake_mode = str(getattr(req, "remake_mode", "") or "")
    if remake_mode not in ("viggle_swap", "viggle_edit"):
        remake_mode = ""
    is_pure_t2v = submode == "standard" and not img_refs and not items
    prefer_role = ("remake_edit" if remake_mode == "viggle_edit" else "remake_swap") if remake_mode else ("fl2va" if (submode == "fl2va" or is_pure_t2v) else "ref2va")
    resolved_dwd = resolve_dwd_adapter(models_dir, req.dwd_adapter, gpu_cc=gpu_cc)
    # 🔴 自定义 Sigmas 优先级最高：填了 sigma 就忽略 DWD（含底座精度偏好与分段编排），
    # 与 select_quant_and_lora_flags / _validate 里的 sigma_active 口径保持一致。
    _sigma_active_compile = bool(validate_knots_csv(req.knots))
    has_dwd = bool(resolved_dwd) and not _sigma_active_compile
    prefer_prec = "int8" if has_dwd else str(getattr(req, "prefer_tier", "") or "").strip().lower()

    effective_ckpt, effective_lora = resolve_auto_checkpoint_and_lora(
        models_dir,
        req.checkpoint,
        req.lora,
        prefer_role,
        gpu_cc=gpu_cc,
        prefer_precision=prefer_prec,
        allow_missing_for_preview=is_preview,
        force_accel=bool(getattr(req, "force_accel", False)),
        prefer_lora_steps=int(getattr(req, "prefer_lora_steps", 0) or 0),
    )

    tela_ver = str(doc.get("tela_version") or "")
    conflicts, valid_knots = _validate_l0_l2_l3_common(
        task_kind="video",
        submode=submode,
        effective_ckpt=effective_ckpt,
        effective_lora=effective_lora,
        lora2_file=req.lora2,
        lora_mode=req.lora_mode,
        dwd_adapter=resolved_dwd,
        dit_quant=req.dit_quant,
        attn_quant=req.attn_quant,
        vae_dec_quant=req.vae_dec_quant,
        ref_cache=req.ref_cache,
        sampler=req.sampler,
        steps=req.steps,
        knots_raw=req.knots,
        shift=req.shift,
        cfg=float(req.cfg or 1.0),
        step_cache=req.step_cache,
        gpu_cc=gpu_cc,
        tela_version=tela_ver,
        models_dir=models_dir,
        expert_override=bool(req.expert_override),
        remake_mode=remake_mode,
    )

    # Tela 引擎源码 shots.cpp:208/230 硬禁 --shots 与 --decode=off 组合：
    # 多视频片段不能走采样/解码分步执行（先存 Latent 再独立解码），预览与生成前自检给出明确提示。
    if submode == "shots" and str(getattr(req, "latent_save_mode", "off") or "off").strip().lower() != "off":
        _add_conflict(
            conflicts,
            cid="latent_save_unsupported_in_shots",
            layer="L3",
            severity="warn",
            hard=False,
            message="Tela 引擎限制：多视频片段（--shots）与采样/解码分步执行（--decode off）互斥，本次按普通出片，不保存 Latent 文件。",
            fix_label="关闭保存 Latent",
            fix_patch={"latent_save_mode": "off"},
        )

    if remake_mode and submode == "shots":
        _add_conflict(
            conflicts,
            cid="remake_unsupported_in_shots",
            layer="L3",
            severity="error",
            hard=True,
            message="人物替换模式（Viggle Remake）不支持多分镜（--shots），请切回单段生成。",
            fix_label="关闭人物替换模式",
            fix_patch={"remake_mode": ""},
        )
        remake_mode = ""

    # ── 关键帧钉帧（--pins）：普通参考视频也可把 --ref 图片锚定到指定输出帧 ──
    # tela 官方语义：一项对应一张 --ref 图，none 表示该图不钉；帧号 0-based，不与首尾帧撞号。
    pins_list: list[int] = []
    pins_csv = ""
    if (req.pins or "").strip():
        if submode == "shots":
            _add_conflict(
                conflicts,
                cid="pins_unsupported_in_shots",
                layer="L3",
                severity="error",
                hard=True,
                message="关键帧钉帧不支持多分镜（tela 的 --shots 逐镜字段没有 pins）。请切回单段生成后再钉帧。",
                fix_label="清空关键帧钉帧",
                fix_patch={"pins": ""},
            )
        else:
            pins_list, pins_err = parse_and_validate_pins(req.pins)
            if pins_err:
                _add_conflict(
                    conflicts,
                    cid="invalid_pins",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=pins_err,
                    fix_label="清空关键帧钉帧",
                    fix_patch={"pins": ""},
                )
            elif len(pins_list) != len(img_refs):
                _add_conflict(
                    conflicts,
                    cid="pins_count_mismatch",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=f"关键帧钉帧共 {len(pins_list)} 项，但当前参考图共 {len(img_refs)} 张；每项须对应一张参考图（none 表示不钉）。",
                    fix_label="清空关键帧钉帧",
                    fix_patch={"pins": ""},
                )
            elif any(x >= frames for x in pins_list if x >= 0):
                _add_conflict(
                    conflicts,
                    cid="pins_out_of_range",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=f"钉帧号 {max((x for x in pins_list if x >= 0), default=0)} 超出当前片段总帧数（约 {frames} 帧，合法范围 0..{max(0, frames - 1)}）。",
                    fix_label="清空关键帧钉帧",
                    fix_patch={"pins": ""},
                )
            elif req.first_frame.strip() and any(x == 0 for x in pins_list):
                _add_conflict(
                    conflicts,
                    cid="pins_first_frame_collision",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message="首帧图已占用第 0 帧，钉帧号不能再填 0。",
                    fix_label="清空首帧图",
                    fix_patch={"first_frame": ""},
                )
            elif req.last_frame.strip() and any(x == frames - 1 for x in pins_list):
                _add_conflict(
                    conflicts,
                    cid="pins_last_frame_collision",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=f"尾帧图已占用第 {frames - 1} 帧，钉帧号不能再填该帧。",
                    fix_label="清空尾帧图",
                    fix_patch={"last_frame": ""},
                )
            else:
                pins_csv = pins_list_to_csv(pins_list)

    if req.dwd_adapter and req.dwd_adapter.strip().lower() == "auto_pih3" and not resolved_dwd and not _sigma_active_compile:
        _add_conflict(
            conflicts,
            cid="dwd_not_installed",
            layer="L2",
            severity="error",
            hard=True,
            message="本机未安装 pi-H3 1.5 4步 DWD 适配器，请先在「模型管理」下载，或切换其它流派。",
            fix_label="关闭 DWD 切回 LightX2V 8步",
            fix_patch={"recipe_id": "builtin_lightx2v8"},
        )

    # L4: Storyboard shots (--shots, tela >= 0.5.0)
    norm_shots: list[dict[str, Any]] = []
    if submode == "shots":
        if not tela_version_at_least(tela_ver, (0, 5, 0)) and not sm75_active(gpu_cc):
            _add_conflict(conflicts, cid="shots_requires_050", layer="L0", severity="error", hard=True,
                          message=f"分镜连拍 (--shots) 需 tela v0.5.0+（当前为 tela {tela_ver or '未知'}）。")
        _shot_ref_cap = _ref_size_cap(req, "0.92mp" if len(req.shots) <= 1 else "0.5mp")
        norm_shots, shot_errs = _normalize_shots_payload(
            req.shots, follow_first=bool(req.shots_follow_first), ref_size=_shot_ref_cap,
        )
        if shot_errs:
            _add_conflict(conflicts, cid="invalid_shots", layer="L1", severity="error", hard=True,
                          message="分镜参数错误：" + "；".join(shot_errs[:2]))
        elif len(norm_shots) < 1:
            _add_conflict(conflicts, cid="shots_empty", layer="L1", severity="error", hard=True,
                          message="分镜模式请至少添加 1 个分镜。")
        if not tela_version_at_least(tela_ver, (0, 5, 13)):
            for s_idx, sh in enumerate(norm_shots, 1):
                has_ref = bool(sh.get("refmod") or sh.get("ref"))
                has_ff = bool(sh.get("first_frame") or sh.get("last_frame") or (s_idx > 1 and sh.get("chain") is not False))
                if has_ref and has_ff:
                    _add_conflict(conflicts, cid="shot_ref_frame_mutex", layer="L3", severity="error", hard=True,
                                  message=f"第 {s_idx} 镜同时用了角色参考与首尾帧或承接上一镜（tela v0.5.13+ 可混用），请取消首尾帧或关闭承接。")
                    break

    # L4: Submode input checks
    if submode == "multiref" and not is_preview:
        if not items:
            _add_conflict(conflicts, cid="multiref_empty", layer="L1", severity="error", hard=True, message="多参模式下请至少添加 1 个参考素材（图片 / 视频 / 音频）。")
        bad_aac = [x for x in items if Path(x).suffix.lower() == ".aac"]
        if bad_aac:
            _add_conflict(conflicts, cid="bad_aac", layer="L1", severity="error", hard=True, message="Tela 不支持裸 .aac 音频，请转换为 .wav / .mp3 / .m4a / .flac / .ogg。")
        # 参考视频按 tela 多视频融合路径支持多路，上限由前端 3 槽约束。
        # 参考音频按 tela 多说话人路径支持多路，上限由前端 3 槽约束。
    if submode == "fl2va" and not is_preview and not req.first_frame.strip() and not req.last_frame.strip():
        _add_conflict(conflicts, cid="fl2va_empty", layer="L1", severity="error", hard=True, message="首尾帧模式下请至少上传一张『起始首帧图』或『结束尾帧图』。")

    # L4 + L5: VRAM & Windowing (Single-pass continuous by default using block-streaming --vram-budget;
    # context windowing ONLY activates when prompt explicitly uses '||' beats or user chooses manual windowing!)
    spark_off = (req.spark_mode or "auto").strip().lower() == "off" or (
        (req.spark_mode or "auto").strip().lower() == "auto" and policy == "quality"
    )
    eff_cfg = 1.0 if remake_mode else float(req.cfg or 1.0)
    raw_wf = int(req.window_frames or 141)
    raw_wo = int(req.window_overlap or default_h3_overlap(raw_wf))
    prompt_beats = count_prompt_window_beats(req.prompt)
    has_extend = bool(str(getattr(req, "extend", "") or "").strip().lower() not in ("", "off", "none") and engine_supports("extend"))
    # 分段决策只由时长/显存/分辨率/模型决定，与提示词内容（含是否填写、写了几个 ||）无关。
    # preview 与生成两条路径共用同一套 predict_auto_beats 判据，保证所见即所得：
    # - preview 阶段屏蔽用户手写的 ||，彻底以预测为准，让时间轴实时显示真实会分几段；
    # - 生成阶段取 max(编排后 || 段数, 预测段数)，空提示词也能按预测切窗，有 || 时不被削弱。
    # 视频续写与窗口分段可正常共存：引擎把续写过渡帧按全片绝对位置 stamp 一次，
    # 各窗口只按自身时间范围切片，不会在每段重复插入过渡帧。
    auto_seg_note = ""
    _mp_val = (tw * th) / 1_000_000.0
    _pred_beats, _pred_reason = predict_auto_beats(
        prompt=req.prompt, seconds=req.seconds, frames=frames, mp_val=_mp_val,
        ref_img_count=len(img_refs), has_video_ref=bool(vid_refs),
        submode=submode, window_mode=req.window_mode, has_dwd=has_dwd, doc=doc,
        dit_quant=str(getattr(req, "dit_quant", "") or ""),
    )
    if is_preview:
        prompt_beats = 1  # 屏蔽用户手写的 ||；段数完全以预测为准
    if _pred_beats >= 2:
        prompt_beats = max(prompt_beats, _pred_beats) if not is_preview else _pred_beats
        auto_seg_note = f"自动编排预测：{_pred_reason}（生成时按此分段，原文不变）"
    elif req.window_mode == "auto" and _pred_reason:
        auto_seg_note = f"自动编排预测：{_pred_reason}"
    vplan = evaluate_vram_and_window(
        vram_total_gb=vram_gb,
        vram_free_gb=vram_free_gb,
        commit_avail_gb=commit_avail_gb,
        ram_total_gb=float(doc.get("ram_total_gb") or 0.0),
        ram_avail_gb=float(doc.get("ram_avail_gb") or 0.0),
        ckpt_precision=infer_ckpt_precision(effective_ckpt),
        dit_quant=req.dit_quant,
        width=tw,
        height=th,
        frames=frames,
        is_image=False,
        is_swap=False,
        has_video_ref=bool(vid_refs),
        ref_img_count=len(img_refs),
        cfg=eff_cfg,
        spark_off=spark_off,
        spark_warmup=req.spark_warmup,
        has_dwd=has_dwd,
        window_mode=req.window_mode,
        window_frames=raw_wf,
        window_overlap=raw_wo,
        vram_policy=policy,
        te_file=str(getattr(req, "text_encoder", "") or ""),
        prompt_beats=prompt_beats,
        vram_budget_mode=str(cfg.get("vram_budget_mode") or "recommended"),
        vram_budget_custom_gb=float(cfg.get("vram_budget_custom_gb") or 0.0),
    )

    use_window = bool(vplan["use_window"])
    wf = int(vplan["window_frames"])
    wo = int(vplan["window_overlap"])
    actual_windows = int(vplan.get("actual_windows") or 1)

    if req.window_mode == "manual" and (raw_wf != wf or raw_wo != wo):
        _add_conflict(
            conflicts,
            cid="window_phase_snapped",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"手动分段参数已自动对齐 MiniMax-H3 17k+5 相位网格：{raw_wf}/{raw_wo} → {wf}/{wo} 帧（防引擎 phase 报错）。",
            fix_label=f"对齐为 {wf}/{wo}",
            fix_patch={"window_frames": wf, "window_overlap": wo},
        )

    if use_window and (eff_cfg > 1.0 or has_dwd):
        if req.window_mode == "manual":
            if has_dwd:
                _add_conflict(
                    conflicts,
                    cid="window_dwd_mutex",
                    layer="L4",
                    severity="error",
                    hard=True,
                    message="长视频分段 (MultiDiffusion) 与 pi-H3 DWD 适配器引擎级互斥。",
                    fix_label="关闭分段 (整段直出)",
                    fix_patch={"window_mode": "off"},
                )
            if eff_cfg > 1.0:
                _add_conflict(
                    conflicts,
                    cid="window_cfg_mutex",
                    layer="L4",
                    severity="error",
                    hard=True,
                    message="长视频分段 (MultiDiffusion) 不支持 CFG > 1.0，必须将 CFG 设为 1.0 或关闭分段。",
                    fix_label="CFG 归 1.0",
                    fix_patch={"cfg": 1.0},
                )
        else:
            if eff_cfg > 1.0:
                eff_cfg = 1.0
                _add_conflict(
                    conflicts,
                    cid="auto_window_cfg_downgrade",
                    layer="L4",
                    severity="warn",
                    hard=False,
                    message="分段渲染不支持 CFG > 1.0，执行时已自动降回 CFG=1.0。",
                    fix_label="同步 CFG=1.0",
                    fix_patch={"cfg": 1.0},
                )
            if has_dwd:
                use_window = False
                vplan["use_window"] = False
                actual_windows = 1

    # Prompt-beat vs Window consistency foolproofing
    if req.window_mode == "auto" and prompt_beats >= 2 and has_dwd:
        _add_conflict(
            conflicts,
            cid="dwd_ignores_prompt_beats",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"当前预计分 {prompt_beats} 段，但 pi-H3 DWD 模式不支持分段，将整段一次直出；如需分段请切换 LightX2V / Pika / CZX 流派。",
            fix_label="切回 LightX2V 8步",
            fix_patch={"recipe_id": "builtin_lightx2v8"},
        )
    elif req.window_mode == "off" and prompt_beats >= 2:
        _add_conflict(
            conflicts,
            cid="single_pass_with_prompt_beats",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"当前设置预计分 {prompt_beats} 段，但分段模式为「关闭（整段一次直出）」，不会分段；如需分段请把「长视频分段模式」切回「智能」。",
            fix_label="切回智能模式",
            fix_patch={"window_mode": "auto"},
        )
    elif use_window and prompt_beats >= 2 and actual_windows != prompt_beats:
        ideal_wf, ideal_wo = compute_window_for_beats(frames, prompt_beats, wo)
        ideal_cnt = count_h3_windows(frames, ideal_wf, ideal_wo)
        if ideal_cnt == prompt_beats:
            _add_conflict(
                conflicts,
                cid="window_beat_count_mismatch",
                layer="L4",
                severity="warn",
                hard=False,
                message=f"预计分 {prompt_beats} 段，但当前分段帧数 ({wf}/{wo}f) 会拆成 {actual_windows} 段，段数不匹配。",
                fix_label=f"对齐为 {prompt_beats} 段 ({ideal_wf}/{ideal_wo}f)",
                fix_patch={"window_frames": ideal_wf, "window_overlap": ideal_wo},
            )
        else:
            _add_conflict(
                conflicts,
                cid="window_beat_count_mismatch",
                layer="L4",
                severity="warn",
                hard=False,
                message=f"当前时长 {frames}f（{frames/24.0:.1f}s）最多拆出 {actual_windows} 段（单段下限 73f），达不到预计的 {prompt_beats} 段；可拉长视频时长，或在「分段帧数」里调小单段帧数。",
            )
    elif not use_window and frames / 24.0 > 22.0:
        _add_conflict(
            conflicts,
            cid="long_single_pass_advisory",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"当前 {frames/24.0:.1f}s 为单段剧情，生成时系统会自动判断显存，需要时自动拆成多个递进镜头分段，无需手动干预。",
        )

    # Spark warmup / dense high-load warning
    mp_sec = (tw * th / 1_000_000.0) * (frames / 24.0)
    if mp_sec >= 6.0 and (spark_off or (req.spark_warmup is not None and req.spark_warmup >= 0.1)):
        _add_conflict(
            conflicts,
            cid="high_load_dense_attn",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"高像素长视频 ({tw}×{th} · {frames}帧) 下关闭 Spark 或开启 spark-warmup={req.spark_warmup} 会让前几步走 O(N²) 稠密注意力，显著推高显存与耗时。",
            fix_label="清空 warmup 走全稀疏加速",
            fix_patch={"spark_mode": "on", "spark_warmup": None},
        )

    # L5: Small-GPU resident=0 activation floor guard (warns before Tela is forced into internal windowing or OOM!)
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
                f"{cur_mp:.2f}MP × {frames/24.0:.1f}s 的块流式工作底噪约需 ~{vplan['est_stream_floor_gb']}G，已超预算。"
                "可在「视频时长」卡片把分段帧数调小（多分几段），或降低分辨率档位；若显存实际富余，点「继续生成」即可。"
            ),
            **fix_kw,
        )

    # Audio arg resolution (lightweight for preview; probes file during execution)
    audio_arg = req.audio_mode or "generate"
    # 旧快照/旧配方里的 "auto" 是「随模型自动」语义，tela 0.5.19 会把它当成参考路径解析并报
    # unsupported --ref extension '' in 'auto'；视频任务统一落为官方关键字 generate。
    if audio_arg == "auto":
        audio_arg = "generate"
    if audio_arg == "custom_file":
        if req.audio_file.strip():
            audio_arg = req.audio_file.strip()
        else:
            audio_arg = "generate"
    elif audio_arg == "forced" and not vid_refs:
        audio_arg = "generate"
    # tela 多说话人路径：两轨及以上参考音频绑定为 <Audio 1..N>，自动切 --audio generate。
    if len(aud_refs) >= 2 and audio_arg not in ("generate", "none"):
        audio_arg = "generate"
    # tela 多视频融合：多段参考视频的音轨绑定为 <Audio 1..J>，默认 --audio generate。
    if len(vid_refs) >= 2 and audio_arg not in ("generate", "none"):
        audio_arg = "generate"

    # Model files may live in any configured directory. Convert the resolved
    # filenames to absolute paths so tela loads them regardless of which root
    # --models points at (all model dirs are equivalent).
    # 新手模式 auto_light_pair：底座为 int4 时，文本编码器也优先选已安装的 int4，
    # 并把视频 VAE 固定到官方小体积 INT8 档（video_vae_int8_convrot，2.81G，而非 fp16 5.21G）。
    # 仅影响本条请求的副本 req，不写回全局配置，也不影响其他页面。
    if getattr(req, "auto_light_pair", False) and not str(getattr(req, "text_encoder", "") or "").strip():
        try:
            _light_scan = _scan_all_model_dirs(str(cfg.get("models_dir", "") or ""), cfg=cfg)
        except Exception:
            _light_scan = {}
        _tes = [str(t.get("filename", "")) for t in (_light_scan.get("available_text_encoders") or []) if isinstance(t, dict)]
        _te_pick = ""
        if prefer_prec == "int4":
            _te_pick = next((f for f in _tes if "qwen3vl" in f.lower() and "int4" in f.lower()), "")
            if not _te_pick:
                _te_pick = next((f for f in _tes if "qwen3vl" in f.lower() and ("nvfp4" in f.lower() or "int8" in f.lower())), "")
        if _te_pick:
            req = req.model_copy(update={"text_encoder": _te_pick})
    if getattr(req, "auto_light_pair", False) and prefer_prec == "int4":
        _v_upd = {}
        if str(getattr(req, "vae_enc_quant", "") or "auto").strip().lower() == "auto":
            _v_upd["vae_enc_quant"] = "int8"
        if str(getattr(req, "vae_dec_quant", "") or "auto").strip().lower() == "auto":
            _v_upd["vae_dec_quant"] = "int8"
        if _v_upd:
            req = req.model_copy(update=_v_upd)

    ckpt_arg = abs_model_path(effective_ckpt, cfg, "diffusion_models", "upscale_models")
    lora_arg = abs_model_path(effective_lora, cfg, "loras")
    lora2_arg = abs_model_path(req.lora2, cfg, "loras")
    dwd_arg = abs_model_path(resolved_dwd, cfg, "loras", "model_patches")
    text_enc_arg = resolve_text_encoder(req.text_encoder, cfg)
    # 专业模式「VAE 模型」：自动=沿用引擎默认解析；显式选择传绝对路径；缺 VAE 时生成前硬阻断。
    video_vae_arg, audio_vae_arg = _check_video_vae_requirements(req, cfg, conflicts)

    # Build real command
    flags = select_quant_and_lora_flags(
        effective_ckpt,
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
        remake_mode=remake_mode,
        pins_csv=pins_csv if remake_mode else "",
        keyframe_until=0.9,
        lora_strength=req.lora_strength,
        lora_mode=req.lora_mode,
        lora_sigma=getattr(req, "lora_sigma", ""),
        lora_blocks=getattr(req, "lora_blocks", ""),
        lora2_file=lora2_arg,
        lora2_strength=req.lora2_strength,
        dwd_adapter=dwd_arg,
        steps=req.steps,
        sampler=req.sampler,
        cfg=eff_cfg,
        shift=req.shift,
        knots=valid_knots,
        spark_mode=req.spark_mode,
        spark_tau=req.spark_tau,
        spark_warmup=req.spark_warmup,
        spark_min_rows=req.spark_min_rows,
        spark_topk=req.spark_topk,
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
        "--size",
        target_size,
        "--frames",
        str(frames),
        "--audio",
        audio_arg,
        "--crf",
        str(max(0, min(51, int(req.crf if req.crf is not None else 16)))),
        "--pix-fmt",
        req.pix_fmt if req.pix_fmt in ("yuv420p", "yuv444p") else "yuv420p",
        "--seed",
        str(req.seed),
    ]

    # 用户显式选择了 VAE：按绝对路径传给引擎（视频 VAE 同时用于解码与编码参考）。
    if video_vae_arg:
        cmd += ["--video-vae", video_vae_arg, "--video-vae-decode", video_vae_arg]
    if audio_vae_arg:
        cmd += ["--audio-vae", audio_vae_arg]

    if pins_csv and not remake_mode:
        # keyframe-until=0 让钉帧贯穿全部采样步；>0 会在窗口渲染下被引擎直接拒绝。
        # Viggle Remake 的 --pins / --keyframe-until 已由 select_quant_and_lora_flags 注入。
        cmd += ["--pins", pins_csv, "--keyframe-until", "0"]

    if eff_cfg > 1.0 and neg_prompt_arg:
        cmd += ["--prompt-neg", neg_prompt_arg]

    if use_window:
        w_rope = req.window_rope if req.window_rope in ("local", "global") else "local"
        w_blend = req.window_blend if req.window_blend in ("auto", "pin", "average", "warmup") else "warmup"
        cmd += ["--window-frames", str(wf), "--window-overlap", str(wo), "--window-rope", w_rope, "--window-blend", w_blend]
    elif vplan.get("single_pass_lock_wf", 0) > 0 and str(req.video_submode or "") != "shots":
        # 单段剧情整段直出：显式锁定整段窗口，阻止 tela 内部自动分窗重演提示词。
        # 分镜 (--shots) 模式由 storyboard 自行管时序，不注入此锁。
        cmd += ["--window-frames", str(vplan["single_pass_lock_wf"])]

    if submode == "fl2va":
        if req.first_frame.strip():
            cmd += ["--first-frame", req.first_frame.strip()]
        if req.last_frame.strip():
            cmd += ["--last-frame", req.last_frame.strip()]
    elif submode == "multiref":
        # Viggle Remake 官方要求 --ref 顺序为 [引导视频, 角色参考图, 其余参考]；
        # 普通多参考生成保持图片在前、视频在后。
        ordered = (vid_refs + img_refs + aud_refs) if remake_mode else (img_refs + vid_refs + aud_refs)
        mp_cap = _ref_size_cap(req, "0.92mp" if len(img_refs) <= 2 else "0.5mp")
        po = _ref_prompt_only(req)
        for it in ordered:
            if _is_video_path(it) or _is_audio_path(it):
                cmd += ["--ref", it]
            else:
                cmd += ["--ref", _ref_spec(it, mp_cap, po)]
    else:
        if img_refs:
            mp_cap = _ref_size_cap(req, "0.92mp")
            cmd += ["--ref", _ref_spec(img_refs[0], mp_cap, _ref_prompt_only(req))]

    if submode != "fl2va":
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

    extra_tokens = parse_extra_cli_args(req.extra_args)
    conflicts.extend(_audit_extra_cli_args(extra_tokens, gpu_cc, tela_version=tela_ver))
    cmd += extra_tokens
    # 续写 + 窗口分段：引擎硬拒绝 guidance/slg/controlnet/:soft，逐项关闭后下发，
    # 避免用户同时在续写卡和高级参数里选了这些项导致 tela 直接报错。
    compat_req = req
    if has_extend and use_window:
        _mutex_patch: dict[str, Any] = {}
        _blockers: list[str] = []
        for _attr, _label, _val in (
            ("guidance", "可组合引导 guidance", ""),
            ("slg", "跳层引导 slg", ""),
            ("controlnet", "ControlNet", ""),
        ):
            _cur = str(getattr(req, _attr, "") or "").strip().lower()
            if _cur and _cur != "off":
                _blockers.append(_label)
                _mutex_patch[_attr] = _val
        if bool(getattr(req, "extend_soft", False)):
            _blockers.append("续写软锚点 :soft")
            _mutex_patch["extend_soft"] = False
        if _blockers:
            _add_conflict(
                conflicts,
                cid="extend_window_mutex",
                layer="L1",
                severity="warn",
                hard=False,
                message=f"视频续写与长视频分段同时开启时，引擎不支持 {'、'.join(_blockers)}，已自动关闭；过渡帧仍只在新视频的一端出现一次。",
                fix_label="关闭上述互斥参数",
                fix_patch=_mutex_patch,
            )
            compat_req = req.model_copy(update=_mutex_patch)
    append_compat_engine_flags(cmd, compat_req, audio_arg=audio_arg, with_audio_slice=True, cfg=cfg, doc=doc, conflicts=conflicts, segmented=bool(use_window))
    # 0.5.24 Latent 两段放大（SelfLift 二采）：生成时 two-stage，改 --size 为一采并注入 --latent-upscaler。
    latent_info = apply_video_latent_two_stage(
        cmd, req, cfg, doc, conflicts, target_size=target_size, use_window=bool(use_window),
    )
    append_preview_flag(cmd, req, cfg=cfg)
    _append_extra_loras(cmd, req, infer_ckpt_precision(effective_ckpt) in ("nvfp4", "int4"), cfg=cfg)
    if submode == "shots" and norm_shots:
        cmd += ["--shots", storyboard_arg]
    else:
        cmd += ["--prompt", prompt_arg]
    cmd += ["-o", out_path_str]

    has_hard_errors = any(c["severity"] == "error" and c["hard"] for c in conflicts)
    has_errors = any(c["severity"] == "error" for c in conflicts)
    has_warnings = any(c["severity"] == "warn" for c in conflicts)

    result = {
        "ok": not has_errors,
        "cmd": cmd,
        "cmd_display": _format_cmd_display(cmd),
        "effective": {
            "checkpoint": effective_ckpt,
            "ckpt_role": infer_ckpt_role(effective_ckpt),
            "ckpt_precision": infer_ckpt_precision(effective_ckpt),
            "text_encoder": str(text_enc_arg or "").split("/")[-1].split("\\")[-1],
            "lora": effective_lora,
            "lora_family": infer_lora_family(effective_lora),
            "dwd_adapter": resolved_dwd,
            "size": target_size,
            "latent_two_stage": latent_info,
            "frames": frames,
            "cfg": eff_cfg,
            "pins": pins_csv,
            "has_pins": bool(pins_csv),
            "use_window": use_window,
            "window_frames": wf,
            "window_overlap": wo,
            "prompt_beats": prompt_beats,
            "actual_windows": actual_windows,
            "auto_seg_note": auto_seg_note,
            "video_submode": submode,
            "shots": norm_shots,
            "shots_follow_first": bool(req.shots_follow_first),
            "vram_budget": vplan["vram_budget"],
            "audio_arg": audio_arg,
            "video_vae": (Path(video_vae_arg).name if video_vae_arg else "auto"),
            "audio_vae": (Path(audio_vae_arg).name if audio_vae_arg else "auto"),
            "ref_cache": req.ref_cache,
            "attn_quant": req.attn_quant,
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
        result["cmd"], lora=effective_lora,
        is_remake=bool(remake_mode),
        remake_mode=remake_mode,
    )
    result["effective"].update({
        "sampler_resolved": _resolved["sampler_label"],
        "steps_resolved": _resolved["steps_label"],
        "sampler_resolved_raw": _resolved["sampler"],
        "steps_resolved_raw": _resolved["steps"],
        "resolved_source": _resolved["source"],
    })
    return result
