# -*- coding: utf-8 -*-
"""换人 worker：两遍换人与 _worker_gen_swap。

由 app.py P2① 迁移落位；只依赖 core 与域内兄弟模块。"""
from __future__ import annotations

import datetime, math, os, shutil, time, uuid
from jeekvision.core.engine import engine_supports
from jeekvision.core.media import probe_media_file
from jeekvision.core.state import CACHE_DIR, OUTPUT_DIR, ROOT_DIR
from jeekvision.core.tasks import TASKS
from jeekvision.core.tools import find_tool
from jeekvision.domains.generation.prompting import (
    _build_swap_prompt,
    _is_complete_prompt,
    _unwrap_nested_swap_prompt,
    _write_utf8_prompt_file,
)
from jeekvision.domains.generation.plans_video import resolve_video_size
from jeekvision.domains.generation.plans_swap import compile_swap_plan
from jeekvision.domains.generation.latent import (
    _build_latent_decode_cmd,
    _build_latent_pass_cmd,
    _cleanup_latent_files,
    _latent_output_path,
    _write_latent_sidecar,
)
from jeekvision.domains.generation.workers_gen import run_generation
from jeekvision.domains.generation.workers_upscale import (
    _raise_if_plan_blocked,
    _resolve_generation_seed,
    _write_output_meta,
    output_name_from_request,
)
from jeekvision.domains.generation.models import SwapGenReq
from pathlib import Path
from typing import Any


def _run_swap_two_pass(
    cmd: list[str], out_path: Path, cfg: dict[str, Any], doc: dict[str, Any], *,
    target_size: str, clip_dur: float, final_prompt: str, env: dict[str, str],
    pane_name: str = "人物替换",
) -> bool:
    """人物替换默认两段式：先 --decode off 全力采样落盘 Latent → 进程退出彻底释放 → 纯 VAE 解码。

    解码成功自动删除临时 Latent 与侧车；解码失败保留作为兜底，并打印与视频生成一致的
    兜底提示。两段式细节日志按视频生成「不保存 Latent」档位隐藏。返回是否走了两段式。
    """
    if not (engine_supports("decode_off") and engine_supports("decode_subcommand")):
        return False

    latent_path = _latent_output_path(out_path)
    pass1_cmd = _build_latent_pass_cmd(cmd, latent_path)
    decode_cmd = _build_latent_decode_cmd(latent_path, out_path, cfg, doc)
    _write_latent_sidecar(
        latent_path.with_suffix(".json"), latent_path=latent_path, out_path=out_path,
        decode_cmd=decode_cmd, src_cmd=cmd,
        meta={"size": target_size, "seconds": clip_dur, "prompt": final_prompt, "source": "swap"},
        quiet=True,
    )
    rc = TASKS.run_cmd(pass1_cmd, env=env, capture_tela_hud=True)
    if rc != 0 or not latent_path.is_file():
        raise RuntimeError(f"{pane_name}采样（两段式）失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
    rc = TASKS.run_cmd(decode_cmd, env=env, capture_tela_hud=True)
    if rc != 0 or not out_path.is_file():
        TASKS.log("解码失败，回退为保存 latent 文件兜底")
        raise RuntimeError(
            f"Latent 已保存（{latent_path.name}），但纯解码失败："
            f"{TASKS.last_tela_error() or '可在「Latent 文件解码」面板中重新解码'}"
        )
    _cleanup_latent_files(latent_path)
    return True


def _worker_gen_swap(req: SwapGenReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    pane = (getattr(req, "pane", "swap") or "swap").strip().lower()
    is_avatar = pane == "avatar"
    pane_name = "数字人" if is_avatar else ("动作迁移" if pane == "remake" else "人物替换")
    seed = _resolve_generation_seed(req)
    ffmpeg = find_tool("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未检测到 FFmpeg，请先在顶部『模型管理』一键配置 FFmpeg。")

    role_p = Path(req.role_image.strip())
    guide_raw = (getattr(req, "audio_ref", "") or "").strip() if is_avatar else req.guide_video.strip()
    guide_p = Path(guide_raw)
    if not role_p.is_absolute():
        role_p = ROOT_DIR / role_p
    if guide_raw and not guide_p.is_absolute():
        guide_p = ROOT_DIR / guide_p
    if not role_p.is_file():
        raise RuntimeError(f"找不到角色参考图：{role_p}")
    if not guide_p.is_file():
        raise RuntimeError(f"找不到{'数字人音频' if is_avatar else '原动作视频'}：{guide_p}")

    meta = probe_media_file(guide_p)
    vw, vh = (0, 0) if is_avatar else (int(meta.get("width") or 0), int(meta.get("height") or 0))

    def _align32_up(n: int) -> int:
        return max(256, int(math.ceil(float(n) / 32.0)) * 32)

    def _size_from_mp(w: int, h: int) -> str:
        """按原画 MP 与目标比例求最接近的 32 像素对齐分辨率（不直接复制原尺寸）。"""
        target_px = float(w) * float(h)
        ratio = float(w) / float(h)
        base_w = math.sqrt(target_px * ratio)
        cw = max(256, int(round(base_w / 32.0)) * 32)
        best = None
        for d in range(-2, 3):
            tw = max(256, cw + d * 32)
            th = max(256, int(round(tw / ratio / 32.0)) * 32)
            score = abs(tw * th - target_px) / target_px + 0.5 * abs((tw / th) - ratio) / ratio
            if best is None or score < best[0]:
                best = (score, f"{tw}x{th}")
        return best[1] if best else f"{_align32_up(w)}x{_align32_up(h)}"

    # 输出几何来源：默认沿用动作视频（保证其全身/手部动作逐帧对齐）；image 模式则按参考图比例居中裁切。
    is_image_geom = is_avatar or str(getattr(req, "geometry_source", "video") or "video").strip().lower() == "image"
    role_meta = probe_media_file(role_p) if is_image_geom else {}
    gw, gh = int(role_meta.get("width") or 0), int(role_meta.get("height") or 0)
    if is_image_geom and gw > 0 and gh > 0:
        geo_w, geo_h, geo_name = gw, gh, "参考图"
    else:
        geo_w, geo_h, geo_name = vw, vh, "原片"
    if geo_w > 0 and geo_h > 0:
        _g = math.gcd(geo_w, geo_h) or 1
        geo_aspect = f"{geo_w // _g}:{geo_h // _g}"
        geo_suggested = f"{geo_w}x{geo_h}"
    else:
        geo_aspect, geo_suggested = meta["suggested_aspect"], meta["suggested_size"]

    if req.size and req.size != "auto" and "x" in req.size.lower():
        # 前端已按「比例 + 清晰度档」算出精确尺寸，后端直接采用并兜底 32 对齐。
        ws, hs = [int(float(x)) for x in req.size.lower().split("x", 1)]
        target_size = f"{_align32_up(ws)}x{_align32_up(hs)}"
    elif req.aspect and req.aspect not in ("auto", "custom"):
        target_size = resolve_video_size(req.aspect, req.mp, geo_suggested)
    elif geo_w > 0 and geo_h > 0:
        target_size = _size_from_mp(geo_w, geo_h)
    else:
        target_size = resolve_video_size(geo_aspect, req.mp or "0.98", geo_suggested)
    tw, th = [int(x) for x in target_size.split("x")]
    if geo_w > 0 and geo_h > 0:
        TASKS.log(f"分辨率：{target_size}（{geo_name} {geo_w}×{geo_h}，按原画 MP 计算并对齐 32 像素，实际下发 --size {target_size}）")

    # MiniMax-H3 17k+5 帧网格：向上补齐尾帧送进引擎，渲染后裁回精确帧数，避免 5 秒试片被截成 4 秒。
    def _h3_tail_pad(nb_frames: int) -> tuple[int, int]:
        n = int(nb_frames or 0)
        if n < 5:
            return (n, 0)
        floor_f = ((n - 5) // 17) * 17 + 5
        if n == floor_f:
            return (n, 0)
        ceil_f = floor_f + 17
        return (ceil_f, ceil_f - n)

    def _trim_exact_frames(video_path: Path, target_frames: int, crf: int, pix_fmt: str) -> bool:
        tmp_trim = video_path.with_name(f"{video_path.stem}_trim_{uuid.uuid4().hex[:6]}.mp4")
        dur_cap = int(target_frames) / 24.0 + 0.08
        safe_pf = pix_fmt if pix_fmt in ("yuv420p", "yuv444p") else "yuv420p"
        cmd = [
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(video_path), "-map", "0:v:0", "-map", "0:a?",
            "-frames:v", str(int(target_frames)), "-t", f"{dur_cap:.6f}",
            "-c:v", "libx264", "-crf", str(max(0, min(51, int(crf)))),
            "-pix_fmt", safe_pf,
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
            str(tmp_trim),
        ]
        try:
            rc_t = TASKS.run_cmd(cmd)
            if rc_t == 0 and tmp_trim.is_file():
                os.replace(str(tmp_trim), str(video_path))
                return True
            return False
        finally:
            tmp_trim.unlink(missing_ok=True)

    # Pre-flight validation BEFORE spending time on FFmpeg preprocessing!
    if is_avatar:
        # 数字人时长与前端选项一致：5 秒试片只取音频前 5.17s（124f），完整音频按整段音频向上对齐 17k+5 帧网格。
        aud_dur = float(meta.get("duration") or 0.0) or 5.17
        if req.duration_mode == "preview_5s":
            aud_dur = min(aud_dur, 5.17)
        k = max(1, int(round((aud_dur * 24.0 - 5.0) / 17.0)))
        while (17 * k + 5) / 24.0 < aud_dur - 0.01:
            k += 1
        est_dur = round((17 * k + 5) / 24.0, 2)
    else:
        est_dur = 5.0 if req.duration_mode == "preview_5s" else float(meta.get("duration") or 15.0)
        if req.duration_mode == "preview_5s":
            raw_est_f = min(124, max(5, int(meta.get("nb_frames") or 0) or round(float(meta.get("duration") or 5.0) * 24.0)))
            est_grid_f, _ = _h3_tail_pad(raw_est_f)
            est_dur = max(5.17, round(est_grid_f / 24.0, 2))
    pre_plan = compile_swap_plan(req, cfg, doc, target_size=target_size, clip_dur=est_dur, is_preview=True)
    if pre_plan["has_errors"]:
        _raise_if_plan_blocked(pre_plan)

    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    stem = f"swap_{ts}_{'5s' if req.duration_mode == 'preview_5s' else 'full'}"
    out_name = output_name_from_request(
        req, f"{stem}.mp4", ts=ts, size=target_size,
        sec="5" if req.duration_mode == "preview_5s" else f"{float(meta.get('duration') or 0):g}",
        seed=seed, kind="vid", mp=f"{tw * th / 1e6:.2f}")
    out_path = OUTPUT_DIR / "videos" / out_name
    orig_ref_path = CACHE_DIR / f"{stem}_orig_ref.mp4"
    guide_input_path = CACHE_DIR / f"{stem}_guide_in.mp4"

    time_args: list[str] = []
    out_time_args: list[str] = []
    if req.duration_mode == "preview_5s":
        start_s = max(0.0, float(req.start_sec))
        if meta["duration"] > 0 and (meta["duration"] <= 5.5 or start_s >= meta["duration"]):
            start_s = 0.0
        if start_s > 0:
            time_args = ["-ss", f"{start_s:.2f}"]
        out_time_args = ["-frames:v", "124", "-t", "5.25"]

    if is_avatar:
        # 数字人无视频引导：上传音频作为 <Audio 1> 与输出音轨，跳过视频预处理。
        # 5 秒试片时先裁短音频，保证 <Audio 1> / --audio forced 与输出帧数等长。
        if req.duration_mode == "preview_5s" and float(meta.get("duration") or 0.0) > est_dur + 0.01:
            aud_clip = CACHE_DIR / f"{stem}_audio.wav"
            rc_clip = TASKS.run_cmd([
                ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
                "-i", str(guide_p), "-t", f"{est_dur:.3f}",
                "-c:a", "pcm_s16le", str(aud_clip),
            ])
            if rc_clip == 0 and aud_clip.is_file():
                guide_p = aud_clip
                req = req.model_copy(update={"audio_ref": str(aud_clip)})
                meta = probe_media_file(aud_clip)
        guide_input_path = guide_p
        orig_ref_path = guide_p
        orig_frames, pad_frames, orig_has_audio = 0, 0, True
        in_meta = meta
    else:
        crop_fit = f"scale={tw}:{th}:force_original_aspect_ratio=increase,crop={tw}:{th},setsar=1"

        if is_image_geom:
            TASKS.log("第 1/2 步：正在按参考图画幅预处理动作参考视频（仅用于动作/运镜语义对齐，帧率 24fps）...")
        else:
            TASKS.log("第 1/2 步：正在使用 FFmpeg 无变形居中裁切并对齐 24fps 帧率...")
        rc_orig = TASKS.run_cmd([
            ffmpeg, "-y", *time_args, "-i", str(guide_p),
            "-r", "24", "-vf", crop_fit, *out_time_args,
            "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
            str(orig_ref_path),
        ])
        if rc_orig != 0 or not orig_ref_path.is_file():
            raise RuntimeError("FFmpeg 预处理原视频失败。")

        orig_frames = 0
        pad_frames = 0
        orig_has_audio = False
        try:
            orig_meta = probe_media_file(orig_ref_path)
            orig_frames = int(orig_meta.get("nb_frames") or 0)
            if orig_frames <= 0 and float(orig_meta.get("duration") or 0.0) > 0:
                orig_frames = int(round(float(orig_meta["duration"]) * 24.0))
            grid_frames, pad_frames = _h3_tail_pad(orig_frames)
            orig_has_audio = bool(orig_meta.get("has_audio"))
        except Exception:
            orig_frames, pad_frames, orig_has_audio = 0, 0, False

        if req.blur_mode == "none":
            vf_prefix = ""
        else:
            if req.blur_mode == "full_body":
                vf_prefix = "split[main][tmp];[tmp]crop=iw*0.68:ih*0.76:iw*0.16:ih*0.10,avgblur=22[blur];[main][blur]overlay=W*0.16:H*0.10"
            else:
                vf_prefix = "split[main][tmp];[tmp]crop=iw*0.56:ih*0.42:iw*0.22:ih*0.08,avgblur=26[blur];[main][blur]overlay=W*0.22:H*0.08"

        if pad_frames > 0 and orig_frames > 0:
            TASKS.log(
                f"原片段 {orig_frames} 帧 ({orig_frames / 24.0:.2f}s) 不足 17k+5 网格，已临时尾帧补齐 +{pad_frames} 帧至 {grid_frames} 帧防引擎截短，渲染后将裁回精确 {orig_frames} 帧。"
            )
            total_frames = orig_frames + pad_frames
            dur_cap = total_frames / 24.0 + 0.08
            vf = f"{vf_prefix},tpad=stop_mode=clone:stop={pad_frames}" if vf_prefix else f"tpad=stop_mode=clone:stop={pad_frames}"
            pad_cmd = [
                ffmpeg, "-y", "-i", str(orig_ref_path), "-r", "24", "-vf", vf,
                "-frames:v", str(total_frames),
                "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p",
            ]
            if orig_has_audio:
                pad_cmd += ["-af", "apad", "-t", f"{dur_cap:.6f}", "-c:a", "aac", "-b:a", "192k"]
            else:
                pad_cmd += ["-an"]
            pad_cmd.append(str(guide_input_path))
            rc_pad = TASKS.run_cmd(pad_cmd)
            if rc_pad != 0 or not guide_input_path.is_file():
                raise RuntimeError("FFmpeg 尾帧补齐预处理原视频失败。")
        elif vf_prefix:
            vf = f"{crop_fit},{vf_prefix}"
            rc_ff = TASKS.run_cmd([
                ffmpeg, "-y", *time_args, "-i", str(guide_p),
                "-r", "24", "-vf", vf, *out_time_args,
                "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
                str(guide_input_path),
            ])
            if rc_ff != 0 or not guide_input_path.is_file():
                raise RuntimeError("FFmpeg 模糊预处理原视频失败。")
        else:
            shutil.copy2(str(orig_ref_path), str(guide_input_path))

        in_meta = probe_media_file(guide_input_path)
    motion_mux_audio = False
    if req.audio_mode in ("auto", "forced"):
        if in_meta["has_audio"]:
            final_audio = "forced"
            if is_image_geom:
                # :prompt 语义引用只送 Qwen3-VL，没有 VAE 音频行，tela 会拒绝 --audio forced；
                # 渲染时用 none，出片后由 FFmpeg 将原视频音轨 1:1 混流回成片。
                final_audio = "none"
                motion_mux_audio = True
                TASKS.log("动作参考视频仅作语义输入：渲染时关闭音频生成，完成后将原视频音轨 1:1 混流回成片。")
        else:
            final_audio = "generate"
            TASKS.log("提示：原动作视频不含音轨，已自动切换为 AI 同步配音 (generate)。")
    else:
        final_audio = req.audio_mode
    if is_avatar:
        # 唯一 standalone audio ref（<Audio 1>）→ --audio forced 1:1 复制为最终音轨，
        # 与口型驱动同源；避免把同一路径重复传给 --audio 与 --ref。
        final_audio = "forced"

    extra_imgs = [Path(p.strip()) for p in req.extra_ref_images if p.strip() and Path(p.strip()).is_file()][:6]

    custom_prompt = _unwrap_nested_swap_prompt(req.custom_prompt)
    is_viggle_edit = (req.swap_engine or "ref2va").strip().lower() == "viggle_edit"
    if custom_prompt.strip():
        final_prompt = custom_prompt.strip()
    elif is_viggle_edit:
        final_prompt = (req.role_desc or req.target_desc or "Edit the video according to the reference keyframes.").strip()
    elif _is_complete_prompt(req.role_desc):
        final_prompt = req.role_desc.strip()
    else:
        final_prompt = _build_swap_prompt(
            role_desc=req.role_desc,
            target_desc=req.target_desc,
            char_type=req.char_type,
            prompt_style=req.prompt_style,
            is_turnaround=req.is_turnaround,
            keep_bg=req.keep_bg,
            blur_mode=req.blur_mode,
            keep_audio=final_audio == "forced",
            extra_count=len(extra_imgs),
        )

    clip_dur = float(in_meta.get("duration") or (5.0 if req.duration_mode == "preview_5s" else 15.0))
    if is_avatar:
        clip_dur = float(est_dur)
    pfile = _write_utf8_prompt_file("swap", final_prompt)
    neg_arg = ""
    if float(req.cfg or 1.0) > 1.0 and req.prompt_neg.strip():
        neg_file = _write_utf8_prompt_file("swap_neg", req.prompt_neg)
        neg_arg = f"@{neg_file}"

    plan = compile_swap_plan(
        req,
        cfg,
        doc,
        target_size=target_size,
        clip_dur=clip_dur,
        final_audio=final_audio,
        guide_input_path_str=str(guide_input_path),
        out_path_str=str(out_path),
        prompt_arg=f"@{pfile}",
        neg_prompt_arg=neg_arg,
        is_preview=False,
    )
    _raise_if_plan_blocked(plan)

    eff = plan["effective"]
    final_ckpt = eff["checkpoint"]
    final_lora = eff["lora"]
    if (is_avatar
            and str(req.checkpoint or "auto").strip().lower() == "auto"
            and str(req.lora or "auto").strip().lower() == "auto"
            and final_lora == "none"):
        TASKS.log("⚠ 数字人自动选模未检测到已安装的加速 LoRA（4 步 / 6 步 / 8 步），本次按默认步数出片会较慢；可在「模型管理」下载 4 步加速 LoRA 后自动生效。手动指定模型时不会提示。")
    # 与视频生成链路一致：发布权威成品名与最终分辨率，供独立生成视窗实时显示，
    # 避免它退回主界面默认 0.98MP 档位（人物替换按原片比例与 suggested_size 计算，往往不是 0.98MP）。
    try:
        _swap_steps_total = int(str(eff.get("steps_resolved_raw") or 0).split()[0])
    except (ValueError, IndexError, TypeError):
        _swap_steps_total = 0
    # 每段步数优先取真实下发的 --knots 曲线（6 个 sigma = 6 步），用于实测识别
    # 引擎内部自动切窗后的真实段数（总采样步数 / 每段步数）。
    for _i, _tok in enumerate(plan["cmd"]):
        if _tok == "--knots" and _i + 1 < len(plan["cmd"]):
            _swap_steps_total = max(0, len([x for x in str(plan["cmd"][_i + 1]).split(",") if x.strip()]) - 1)
            break
    _swap_segments = int(eff.get("actual_windows") or 1) if eff.get("use_window") else 1
    TASKS.set_run_meta({
        "kind": "video",
        "pane": pane,
        "pane_label": pane_name,
        "out_name": out_path.name,
        "out_size": target_size,
        "segments": _swap_segments,
        "use_window": bool(eff.get("use_window")),
        "window_frames": int(eff.get("window_frames") or 0),
        "window_overlap": int(eff.get("window_overlap") or 0),
        "steps_total": _swap_steps_total,
        "planned_steps": _swap_steps_total,
        "clip_dur": round(clip_dur, 2),
        "engine_split_detect": True,
    })
    if eff["guide_mp"]:
        TASKS.log(f"参考视频精细度：guide_megapixels={eff['guide_mp']} (默认 0.23)")
    if eff.get("auto_segment") and eff.get("use_window") and eff.get("auto_segment_note"):
        TASKS.log(f"▶ {pane_name}自动分段判定：{eff['auto_segment_note']}")
    if eff["use_window"]:
        TASKS.log(f"▶ 启用长视频分段{pane_name} (时长={clip_dur:.1f}s, 共 {_swap_segments} 段, 每段={eff['window_frames']}帧, 重叠={eff['window_overlap']}帧)")
    else:
        TASKS.log(f"▶ {pane_name}执行计划：时长={clip_dur:.1f}s，本程序不主动切窗（无 --window-frames）；引擎若内部自动分段，将在采样开始时按真实步数补报段数。")

    eng_tag = "Viggle 视频编辑" if is_viggle_edit else (
        "Ref2VA 数字人 (音频驱动口型 + 首帧钉帧 + 原声 1:1 复用)" if is_avatar else (
            "Viggle 动作迁移 (Remake 精确动作 + 参考图人物背景)" if pane == "remake" else (
                f"Viggle {pane_name}" if (req.swap_engine or "").strip().lower() == "viggle_swap" else "Tela 角色替换"
            )
        )
    )
    TASKS.log(f"第 2/2 步：启动 {eng_tag} ({target_size}, 片段={clip_dur:.1f}s) ...")
    TASKS.log(f"实际选模：底座={final_ckpt} · 加速 LoRA={final_lora if final_lora != 'none' else '无（默认步数）'}")
    render_started = datetime.datetime.now().isoformat(timespec="seconds")
    t0 = time.monotonic()
    _gen_env = {"TELA_PREVIEW_PROTO": "ansi", "TERM": "xterm-256color", "NO_COLOR": ""}
    if not _run_swap_two_pass(
        plan["cmd"], out_path, cfg, doc,
        target_size=target_size, clip_dur=clip_dur, final_prompt=final_prompt, env=_gen_env,
        pane_name=pane_name,
    ):
        rc = run_generation(plan["cmd"], out_path, req, cfg, env=_gen_env, capture_tela_hud=True)
        if rc != 0 or not out_path.is_file():
            raise RuntimeError(f"{pane_name}渲染失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
    elapsed_sec = round(time.monotonic() - t0, 1)

    if motion_mux_audio and orig_ref_path.is_file():
        tmp_mux = out_path.with_name(f"{out_path.stem}_mux_{uuid.uuid4().hex[:6]}.mp4")
        rc_mux = TASKS.run_cmd([
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(out_path), "-i", str(orig_ref_path),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
            "-shortest", "-movflags", "+faststart", str(tmp_mux),
        ])
        if rc_mux == 0 and tmp_mux.is_file():
            os.replace(str(tmp_mux), str(out_path))
            TASKS.log("已将动作参考视频的原声 1:1 混流回成片。")
        else:
            TASKS.log("⚠ 原声混流失败，成片保留无声画面。")
        tmp_mux.unlink(missing_ok=True)

    if pad_frames > 0 and orig_frames > 0:
        raw_out_meta = probe_media_file(out_path)
        raw_out_frames = int(raw_out_meta.get("nb_frames") or 0)
        if raw_out_frames <= 0 and float(raw_out_meta.get("duration") or 0.0) > 0:
            raw_out_frames = int(round(float(raw_out_meta["duration"]) * 24.0))
        if raw_out_frames > orig_frames:
            if _trim_exact_frames(out_path, orig_frames, int(req.crf if req.crf is not None else 16), req.pix_fmt):
                TASKS.log(
                    f"已裁去临时补齐的 {raw_out_frames - orig_frames} 帧尾帧，成片精确对齐原片段 {orig_frames} 帧 ({orig_frames / 24.0:.2f}s)。"
                )

    _write_output_meta(out_path, {
        "kind": "swap",
        "source_task": "swap",
        "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "started_at": render_started,
        "elapsed_sec": elapsed_sec,
        "checkpoint": final_ckpt,
        "lora": final_lora,
        "size": target_size,
        "duration": round(clip_dur, 1),
        "seed": req.seed,
        "prompt": final_prompt,
        "params": {k: v for k, v in req.model_dump().items() if k != "workflow"},
        "workflow": req.workflow,
    })
    return {
        "kind": "video",
        "path": str(out_path),
        "url": f"/outputs/videos/{out_path.name}",
        "name": out_path.name,
        "size": target_size,
    }
