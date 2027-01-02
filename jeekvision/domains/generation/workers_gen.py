# -*- coding: utf-8 -*-
"""生成 worker：run_generation 分派、两遍生成、图像/视频 worker。

由 app.py P2① 迁移落位；只依赖 core 与域内兄弟模块。"""
from __future__ import annotations

import datetime, json, re, time
from jeekvision.core.cliflags import host_ram_headroom_failed, with_ram_budget
from jeekvision.core.engine import engine_supports, get_cached_doctor
from jeekvision.core.llm import _llm_configured
from jeekvision.core.loraopts import resolve_dwd_adapter
from jeekvision.core.media import IMAGE_SIZE_MAP, probe_media_file, seconds_to_h3_frames
from jeekvision.core.prompts import _ref_size_cap
from jeekvision.core.state import CACHE_DIR, OUTPUT_DIR
from jeekvision.core.tasks import TASKS
from jeekvision.core.vram import (
    cmd_decoded_frames_gib,
    current_host_ram_gib,
    protective_ram_budget_flag,
    tela_host_reserve_gib,
)
from jeekvision.core.windows import (
    count_h3_windows,
    snap_h3_window_frames,
    snap_h3_window_overlap,
)
from jeekvision.domains.generation.prompting import (
    _AMBIENT_SOUNDSCAPE_TEXT,
    _enforce_no_dialogue_guard,
    _has_verbatim_dialogue,
    _is_audio_path,
    _is_complete_prompt,
    _is_video_path,
    _write_utf8_prompt_file,
)
from jeekvision.domains.generation.beats import (
    _normalize_shots_payload,
    auto_orchestrate_video_beats,
)
from jeekvision.domains.generation.plans_video import compile_video_plan, resolve_video_size
from jeekvision.domains.generation.plans_image import compile_image_plan
from jeekvision.domains.generation.latent import (
    _build_decode_pass_cmd,
    _build_latent_decode_cmd,
    _build_latent_pass_cmd,
    _cleanup_latent_files,
    _latent_output_path,
    _latent_paths_for,
    _save_latent_meta,
    _write_latent_sidecar,
)
from jeekvision.domains.generation.serve import _run_serve_generation, _serve_enabled
from jeekvision.domains.generation.workers_upscale import (
    _raise_if_plan_blocked,
    _resolve_generation_seed,
    _write_output_meta,
    output_name_from_request,
)
from jeekvision.domains.generation.models import ImageGenReq, VideoGenReq
from jeekvision import serve_client
from pathlib import Path
from typing import Any


def run_generation(
    cmd: list[str],
    out_path: Path,
    req: Any,
    cfg: dict[str, Any],
    *,
    env: dict[str, str] | None = None,
    capture_tela_hud: bool = True,
    heartbeat: bool = False,
    latent_opts: dict[str, Any] | None = None,
) -> int:
    """生成入口统一分派：serve 模式走常驻链路，否则原样走 run_cmd。

    latent_opts（v0.1.7 B34）：传入时启用两阶段 latent 兜底：
      - 阶段1 采样存 latent；阶段2 从 latent 解码出片。
      - 阶段2 失败时 latent 保留，可用「从 Latent 解码」重试。
    仅 render 模式支持；serve 常驻模式忽略该参数（保持原链路）。
    """
    if _serve_enabled(cfg):
        try:
            return _run_serve_generation(cmd, out_path, req, cfg)
        except Exception as exc:
            TASKS.log(f"[serve] 常驻链路失败，尝试回退 render: {exc}")
            # 关键：serve 失败时它可能已经把 14GB 文本编码器 + checkpoint 加载进内存。
            # 不关进程就回退 render 会再加载一份 → 内存翻倍 → spill 磁盘 → 编码从几秒
            # 拖到数百秒、硬盘 100% 随机读。必须先关常驻进程释放内存，再按 render 重跑。
            try:
                mgr = serve_client.get_serve_manager()
                if mgr is not None:
                    mgr.stop()
                    TASKS.log("[serve] 已关闭失败的常驻进程，释放其占用的模型内存后再回退。")
            except Exception:
                pass
            # 回退：重置取消标志（serve 已单独处理），按 render 重跑
            TASKS.cancel_flag = False
    if latent_opts:
        return _run_two_pass_generation(
            cmd, out_path, req, cfg, latent_opts,
            env=env, capture_tela_hud=capture_tela_hud, heartbeat=heartbeat,
        )
    rc = TASKS.run_cmd(
        cmd, env=env, capture_tela_hud=capture_tela_hud, heartbeat=heartbeat
    )
    # tela 0.5.26 解码前硬预检需要 host RAM headroom，运行中其他程序抢内存会白跑几分钟。
    # 未手动设预算时自动用低内存保护预算重试一次（降低引擎预留，不增加物理内存）。
    if rc != 0 and not TASKS.cancel_flag and host_ram_headroom_failed() and "--ram-budget" not in cmd:
        _avail, _total = current_host_ram_gib()
        if _total <= 0:
            _doc = get_cached_doctor(cfg.get("models_dir", ""), max_age=60.0)
            _total = float(_doc.get("ram_total_gb") or 0.0)
            _avail = float(_doc.get("ram_avail_gb") or 0.0)
        _flag = protective_ram_budget_flag(_total)
        _budget_gib = float(_flag[:-2]) if _flag.endswith("gb") else 0.0
        if _flag and (_avail <= 0 or _avail - tela_host_reserve_gib(_budget_gib) >= cmd_decoded_frames_gib(cmd)):
            TASKS.log(
                f"⚠️ 解码阶段主机内存余量不足（tela 解码前主机内存硬预检；--spill-dir 仅兜底模型权重，不兜底解码帧）。"
                f"正在自动注入 --ram-budget {_flag} 降低引擎预留并重试一次（可能略慢；建议关闭其他占内存的程序）。"
            )
            rc = TASKS.run_cmd(
                with_ram_budget(cmd, _flag), env=env,
                capture_tela_hud=capture_tela_hud, heartbeat=heartbeat,
            )
    return rc


def _run_two_pass_generation(
    cmd: list[str], out_path: Path, req: Any, cfg: dict[str, Any],
    latent_opts: dict[str, Any], *,
    env: dict[str, str] | None = None,
    capture_tela_hud: bool = True,
    heartbeat: bool = False,
) -> int:
    """分段视频两阶段：阶段1 采样存 latent → 阶段2 从 latent 解码。返回最终退出码。"""
    denoise = float(latent_opts.get("denoise") or 0.35)
    denoise = max(0.05, min(1.0, denoise))
    latent_path, sidecar = _latent_paths_for(out_path)
    decode_cmd = _build_decode_pass_cmd(cmd, latent_path, out_path, denoise=denoise)
    pass1_cmd = _build_latent_pass_cmd(cmd, latent_path)
    _write_latent_sidecar(
        sidecar, latent_path=latent_path, out_path=out_path,
        decode_cmd=decode_cmd, src_cmd=list(cmd),
        meta={"denoise": denoise, "src_stem": out_path.stem},
    )

    TASKS.log("🧊 分两阶段出片：先采样并保存 Latent，再单独解码。注意解码步骤会重新加载模型、重新编码并跑 DiT 4 步，耗时接近再采样一遍。")
    TASKS.log(f"[latent] 阶段1/2 采样 → {latent_path.name}")
    rc1 = TASKS.run_cmd(
        pass1_cmd, env=env, capture_tela_hud=capture_tela_hud, heartbeat=heartbeat
    )
    if TASKS.cancel_flag:
        return rc1 or 130
    if rc1 != 0 or not latent_path.is_file():
        TASKS.log(f"[latent] 阶段1 采样失败（rc={rc1}），无 Latent 可兜底。")
        return rc1 if rc1 != 0 else 1

    size_mb = latent_path.stat().st_size / (1024 * 1024)
    TASKS.log(f"[latent] ✅ 采样结果已落盘：{latent_path.name}（{size_mb:.1f} MB）")
    TASKS.log(f"[latent] 阶段2/2 从 Latent 解码（denoise={denoise:.2f}，将重新加载模型+编码+DiT 4步，耗时接近重采样）…")
    rc2 = TASKS.run_cmd(
        decode_cmd, env=env, capture_tela_hud=capture_tela_hud, heartbeat=heartbeat
    )
    if rc2 == 0 and out_path.is_file():
        _save_latent_meta(out_path, {
            "latent": str(latent_path),
            "latent_sidecar": str(sidecar),
            "latent_denoise": denoise,
        })
    else:
        TASKS.log(
            f"[latent] ⚠️ 阶段2 解码失败（rc={rc2}），但采样结果已安全保存："
            f"{latent_path.name}。可到『从 Latent 解码』重试，无需重跑 24 分钟采样。"
        )
    return rc2


def _worker_gen_image(req: ImageGenReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    seed = _resolve_generation_seed(req)
    size = IMAGE_SIZE_MAP.get((req.aspect, req.megapixels), "1536x2720")
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    _mp_tag = str(getattr(req, "megapixels", "") or "").lower().replace("mp", "").strip()
    out_name = output_name_from_request(
        req, f"img_{ts}_{_mp_tag}MP_{size}.png", ts=ts, size=size, seed=seed, kind="img")
    out_path = OUTPUT_DIR / "images" / out_name

    refs = [r.strip() for r in req.ref_images if r.strip()]
    if not refs and req.ref_image.strip():
        refs = [req.ref_image.strip()]
    refs = refs[:9]

    prompt = req.prompt.strip()
    if refs and not req.keep_raw_prompt and "<Picture" not in prompt and not _is_complete_prompt(prompt):
        if len(refs) == 1:
            prompt = f"Portrait of the character from <Picture 1>, {prompt}"
        else:
            pic_tags = " and ".join(f"<Picture {i}>" for i in range(1, len(refs) + 1))
            prompt = f"Compose scene combining {pic_tags}: {prompt}"

    pfile = _write_utf8_prompt_file("img", prompt)
    neg_arg = ""
    if float(req.cfg or 1.0) > 1.0 and req.prompt_neg.strip():
        neg_file = _write_utf8_prompt_file("img_neg", req.prompt_neg)
        neg_arg = f"@{neg_file}"

    plan = compile_image_plan(
        req,
        cfg,
        doc,
        out_path_str=str(out_path),
        prompt_arg=f"@{pfile}",
        neg_prompt_arg=neg_arg,
        is_preview=False,
    )
    _raise_if_plan_blocked(plan)

    eff = plan["effective"]
    final_ckpt = eff["checkpoint"]
    final_lora = eff["lora"]
    is_h3_img = "image" in final_ckpt.lower()
    # 权威输出名/最终分辨率：启动渲染前就推给前端，监视器显示成品文件名与成品尺寸，
    # 而不是输入素材名或「X MP」。
    TASKS.set_run_meta({"kind": "image", "out_name": out_name, "out_size": size})
    if is_h3_img:
        TASKS.log(f"执行超清生图 ({size}, 命中默认原生 H3-Image 底座: {final_ckpt}, 参考图={len(refs)}) ...")
    else:
        TASKS.log(f"执行超清生图 ({size}, 未检测到 H3-Image 底座，已自动降级使用视频底座出单帧: {final_ckpt}, 参考图={len(refs)}) ...")
    render_started = datetime.datetime.now().isoformat(timespec="seconds")
    t0 = time.monotonic()
    rc = run_generation(plan["cmd"], out_path, req, cfg,
                        env={"TELA_PREVIEW_PROTO": "ansi", "TERM": "xterm-256color", "NO_COLOR": ""},
                        capture_tela_hud=True)
    if rc != 0 or not out_path.is_file():
        raise RuntimeError(f"生图失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
    elapsed_sec = round(time.monotonic() - t0, 1)

    _write_output_meta(out_path, {
        "kind": "image",
        "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "started_at": render_started,
        "elapsed_sec": elapsed_sec,
        "checkpoint": final_ckpt,
        "lora": final_lora,
        "used_h3_image_dit": is_h3_img,
        "size": size,
        "aspect": req.aspect,
        "megapixels": req.megapixels,
        "seed": req.seed,
        "prompt": req.prompt.strip(),
        "params": {k: v for k, v in req.model_dump().items() if k != "workflow"},
        "workflow": req.workflow,
    })
    return {
        "kind": "image",
        "path": str(out_path),
        "url": f"/outputs/images/{out_name}",
        "name": out_name,
        "size": size,
        "used_h3_image_dit": is_h3_img,
    }


def _worker_gen_video(req: VideoGenReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    seed = _resolve_generation_seed(req)
    target_size = resolve_video_size(req.aspect, req.mp, req.size)
    frames = seconds_to_h3_frames(req.seconds)
    sec_tag = f"{req.seconds:g}"
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    _mp_tag = str(getattr(req, "mp", "") or "").lower().replace("mp", "").strip()
    out_name = output_name_from_request(
        req, f"vid_{ts}_{_mp_tag}MP_{target_size}_{sec_tag}s.mp4",
        ts=ts, size=target_size, sec=sec_tag, seed=seed, kind="vid")
    out_path = OUTPUT_DIR / "videos" / out_name

    submode = req.video_submode or "standard"
    items = [x.strip() for x in req.ref_items if x.strip()]

    # 「保存 Latent」三档：无论哪一档，默认都走两段式（先 --decode off 落盘 latent，再 tela decode 出视频）。
    # off=解码成功后自动删除 latent（失败则保留兜底，隐藏两段式细节日志）；
    # both=同时保留 latent 与视频；only=只采样存 latent，不出视频（可在「Latent 文件解码」面板单独解码）。
    latent_mode = str(getattr(req, "latent_save_mode", "off") or "off").strip().lower()
    if latent_mode not in ("off", "both", "only"):
        latent_mode = "off"
    latent_path: Path | None = None
    can_two_pass = bool(engine_supports("decode_off") and engine_supports("decode_subcommand"))
    if submode == "shots":
        if latent_mode != "off":
            TASKS.log("提示：Tela 引擎限制（--shots 与 --decode off 互斥），多视频片段不支持采样与解码分步执行，本次按普通出片、不保存 Latent 文件。")
        latent_mode = "off"
    elif not can_two_pass:
        if latent_mode != "off":
            TASKS.log("提示：当前引擎不支持两段式保存 Latent（需 tela 0.6.0+），本次按普通出片。")
        latent_mode = "off"
    else:
        latent_path = _latent_output_path(out_path)

    # Audio resolution with short-video forced-audio protection
    eff_req = req
    if req.audio_mode == "custom_file":
        if req.audio_file.strip() and Path(req.audio_file.strip()).is_file():
            if Path(req.audio_file.strip()).suffix.lower() == ".aac":
                raise RuntimeError("外挂音轨不支持 .aac，请换用 .wav / .mp3 / .m4a / .flac / .ogg。")
        else:
            eff_req = req.model_copy(update={"audio_mode": "generate"})
    elif req.audio_mode == "forced":
        cand_vids = [p for p in items if _is_video_path(p)]
        if cand_vids:
            vmeta = probe_media_file(Path(cand_vids[0]))
            if not vmeta.get("has_audio"):
                TASKS.log("提示：参考视频无音轨，已自动切换为 AI 同步立体声 (generate)。")
                eff_req = req.model_copy(update={"audio_mode": "generate"})
            elif vmeta.get("duration", 0.0) > 0 and vmeta["duration"] + 1.5 < req.seconds:
                TASKS.log(f"提示：参考视频时长 ({vmeta['duration']:.1f}s) 短于目标时长 ({req.seconds}s)，已自动切换为 AI 音频生成 (generate) 避免截断。")
                eff_req = req.model_copy(update={"audio_mode": "generate"})
        else:
            TASKS.log("提示：未检测到参考视频音轨，已自动切换为 AI 同步立体声 (generate)。")
            eff_req = req.model_copy(update={"audio_mode": "generate"})
    # 多轨参考音频按 tela 多说话人路径绑定 <Audio 1..N>，--audio 自动切 generate。
    if submode == "multiref" and len([p for p in items if _is_audio_path(p)]) >= 2 and eff_req.audio_mode not in ("generate", "none"):
        eff_req = eff_req.model_copy(update={"audio_mode": "generate"})
    # 多段参考视频按 tela 多视频融合路径绑定 <Video 1..N>，--audio 自动切 generate。
    if submode == "multiref" and len([p for p in items if _is_video_path(p)]) >= 2 and eff_req.audio_mode not in ("generate", "none"):
        eff_req = eff_req.model_copy(update={"audio_mode": "generate"})

    prompt = req.prompt.strip()
    # 用户提示词里的 '||' 一律屏蔽：分段完全由前端 UI（分镜数 / 分段模式 / 分段帧数）
    # 与本服务的时长/显存预测决定，用户手写的 || 不作为分段指令、仅作普通文字。
    if "||" in prompt:
        prompt = re.sub(r"\s*\|\|\s*", " ", prompt).strip()
        eff_req = eff_req.model_copy(update={"prompt": prompt})
    if submode == "multiref":
        img_refs = [x for x in items if not _is_video_path(x) and not _is_audio_path(x)][:27]
        vid_refs = [x for x in items if _is_video_path(x)][:16]
        aud_refs = [x for x in items if _is_audio_path(x)][:16]
        if not req.keep_raw_prompt and "<Picture" not in prompt and "<Video" not in prompt and "<Audio" not in prompt and not _is_complete_prompt(prompt):
            tags = [f"<Picture {i}>" for i in range(1, len(img_refs) + 1)]
            for i in range(1, len(vid_refs) + 1):
                tags.append(f"<Video {i}>")
            for i in range(1, len(aud_refs) + 1):
                tags.append(f"<Audio {i}>")
            prompt = f"Using multimodal references ({', '.join(tags)}): {prompt}"
    elif submode == "standard" and req.ref_image.strip():
        if not req.keep_raw_prompt and "<Picture 1>" not in prompt and not _is_complete_prompt(prompt):
            prompt = f"Animate <Picture 1>: {prompt}"

    # 「仅环境音效」音频风格：把裸提示词规范成官方三段式 —— 正文不加对白、overall_soundscape
    # 正面枚举画内音效、non_diegetic_music 显式写 N/A（官方指南：留空模型会自行补乐），
    # 避免模型自由发挥补对白/配乐。提示词已含 <d> 台词或已是完整结构时尊重原文，不重复包装。
    # 注入发生在自动节拍编排之前，音频尾段会随 _ensure_beats_carry_sections 传递到每个 beat。
    if (
        str(getattr(eff_req, "audio_style", "") or "").strip().lower() == "ambient"
        and str(getattr(eff_req, "audio_mode", "generate") or "generate").strip().lower() != "none"
        and not _has_verbatim_dialogue(prompt)
        and not _is_complete_prompt(prompt)
    ):
        _amb_body = prompt.strip()
        if submode == "multiref":
            prompt = f"{_amb_body}\n\noverall_soundscape: {_AMBIENT_SOUNDSCAPE_TEXT}\n\nnon_diegetic_music: N/A"
        else:
            prompt = (
                f"integrated_multimodal_description: [Shot 1] {_amb_body}\n\n"
                f"overall_soundscape: {_AMBIENT_SOUNDSCAPE_TEXT}\n\nnon_diegetic_music: N/A"
            )
        eff_req = eff_req.model_copy(update={"prompt": prompt})
        TASKS.log("🔊 已启用「仅环境音效」：官方三段式声场注入（无对白、无配乐，仅画内音效），用户原文未改动。")

    # 自动节拍编排：用户只写一段提示词；低显存/长视频时系统自动拆成递进 || 节拍，
    # 每个窗口演自己那段，既降显存又不重演。用户原文与 UI 不变，仅执行副本被改写。
    # 续写与分段可共存：过渡帧按全片绝对位置 stamp 一次，各窗口只切片自己那段。
    try:
        # 编排阶段在 tela 子进程启动之前，若调用大模型会有一段静默等待。提前告知用户，
        # 避免"点了生成但 0% 不动、硬盘不读"被误认为卡死；最多等 20 秒即自动降级。
        if _llm_configured(cfg):
            TASKS.log("⏳ 正在编排分镜（调用大模型，最多等 20 秒；超时自动按句读规则处理，不影响出片）…")
        _tw, _th = [int(x) for x in resolve_video_size(req.aspect, req.mp, req.size).split("x")]
        # 手动分段：段数必须与引擎实际切窗数一致（一个窗口一段递进剧情），否则每个窗口
        # 都拿整段提示词重演同一段剧情。用与 evaluate_vram_and_window 相同的 snap/count
        # 算出实际窗口数，作为强制 beat 数交给编排器；自动/关闭模式仍走原预测路径。
        _manual_beats = 0
        if req.window_mode == "manual" and submode not in ("shots", "inpaint"):
            _mwf = snap_h3_window_frames(int(req.window_frames or 141))
            _mwo = snap_h3_window_overlap(req.window_overlap, _mwf)
            _manual_beats = count_h3_windows(frames, _mwf, _mwo)
        _orch = auto_orchestrate_video_beats(
            prompt=prompt, seconds=req.seconds, frames=frames,
            mp_val=(_tw * _th) / 1_000_000.0,
            ref_img_count=len([x for x in items if not _is_video_path(x) and not _is_audio_path(x)]),
            has_video_ref=bool([x for x in items if _is_video_path(x)]),
            submode=submode, window_mode=req.window_mode,
            has_dwd=bool(resolve_dwd_adapter(cfg.get("models_dir", ""), req.dwd_adapter)),
            cfg=cfg, doc=doc,             forced_beats=_manual_beats,
            dit_quant=str(getattr(req, "dit_quant", "") or ""),
        )
        orch_prompt, orch_beats, orch_note = _orch
        if orch_beats >= 2 and orch_prompt != prompt:
            TASKS.log(f"▶ 自动节拍编排：{orch_note}（{frames}帧 → {orch_beats} 段递进镜头，原文未改动）")
            prompt = orch_prompt
        elif req.window_mode == "auto" and orch_note:
            TASKS.log(f"▶ 自动分段判定：{orch_note}")
            # 连续位置编码：自动编排的递进镜头同属一条时间线，local rope 会让每段从第 0
            # 位置重启、重新把参考图当首帧锚定（四视图被当钉帧）并造成段落割裂。global 让
            # 后段继承前段位置，衔接连续。仅作用于本次自动编排的执行副本，不改用户设置。
            _rope = getattr(eff_req, "window_rope", "local")
            _rope_patch = {"prompt": orch_prompt}
            if _rope not in ("global",):
                _rope_patch["window_rope"] = "global"
                TASKS.log("▶ 自动编排启用全局位置编码（window-rope global），段落共享时间线、减少参考图重锚定。")
            eff_req = eff_req.model_copy(update=_rope_patch)
    except Exception as _orch_err:
        TASKS.log(f"提示：自动节拍编排未生效（{str(_orch_err)[:120]}），按原提示词继续。")

    # 下发前禁语音守卫：覆盖 AI 强化/原始 prompt/六段式/多 beat 所有来源，仅改执行副本。
    prompt, _nospeech_note = _enforce_no_dialogue_guard(prompt, getattr(eff_req, "audio_mode", "generate"))
    if _nospeech_note:
        TASKS.log("🔇 " + _nospeech_note + "（用户原文未改动）。")
    pfile = _write_utf8_prompt_file("vid", prompt)
    neg_arg = ""
    if float(req.cfg or 1.0) > 1.0 and req.prompt_neg.strip():
        neg_file = _write_utf8_prompt_file("vid_neg", req.prompt_neg)
        neg_arg = f"@{neg_file}"

    storyboard_arg = "@storyboard.json"
    if submode == "shots":
        _shot_ref_cap = _ref_size_cap(req, "0.92mp" if len(req.shots) <= 1 else "0.5mp")
        norm, _errs = _normalize_shots_payload(
            req.shots, follow_first=bool(req.shots_follow_first), ref_size=_shot_ref_cap,
        )
        if norm:
            s_ts = datetime.datetime.now().strftime("%m%d_%H%M%S_%f")
            sfile = CACHE_DIR / f"shots_{s_ts}.json"
            sfile.write_text(json.dumps(norm, ensure_ascii=False, indent=2), encoding="utf-8")
            storyboard_arg = f"@{sfile}"
            TASKS.log(f"[STORYBOARD] {len(norm)} 镜 · 承接上一镜=" + ",".join(str(s.get("chain", True)) for s in norm))

    if latent_mode == "off" and getattr(eff_req, "latent_save_mode", "off") != "off":
        eff_req = eff_req.model_copy(update={"latent_save_mode": "off"})
    plan = compile_video_plan(
        eff_req,
        cfg,
        doc,
        out_path_str=str(latent_path or out_path),
        prompt_arg=f"@{pfile}",
        neg_prompt_arg=neg_arg,
        storyboard_arg=storyboard_arg,
        is_preview=False,
    )
    _raise_if_plan_blocked(plan)
    if latent_path is not None:
        # 显式 --decode off：只把采样结果写进 .safetensors，不做 VAE 解码。
        plan["cmd"] = _build_latent_pass_cmd(plan["cmd"], latent_path)

    eff = plan["effective"]
    effective_ckpt = eff["checkpoint"]
    effective_lora = eff["lora"]
    # 真实运行分段信息：preview 阶段还没注入 || 编排，段数会显示"整段直出"；
    # 这里才是编译后的权威段数，推给前端拆进度条、修正"分段"字段。
    _seg_count = int(eff.get("actual_windows") or 1) if eff.get("use_window") else max(1, int(eff.get("prompt_beats") or 1))
    try:
        _steps_total = int(str(eff.get("steps_resolved_raw") or 0).split()[0])
    except (ValueError, IndexError, TypeError):
        _steps_total = 0
    TASKS.set_run_meta({
        "kind": "video",
        # 权威输出文件名：任务一启动就推给前端，监视器进度条下方据此显示成品名，
        # 避免前端从日志正则误抓输入素材（如 xxxx.png）当成输出文件。
        "out_name": latent_path.name if latent_mode == "only" else out_name,
        "latent_save_mode": latent_mode,
        "latent_name": latent_path.name if latent_path is not None and latent_mode != "off" else "",
        # 权威最终分辨率（宽x高），供监视器「分辨率」字段显示成品尺寸而非「X MP」。
        "out_size": target_size,
        "segments": _seg_count,
        "use_window": bool(eff.get("use_window")),
        "window_frames": int(eff.get("window_frames") or 0),
        "window_overlap": int(eff.get("window_overlap") or 0),
        "shots": len(eff.get("shots") or []),
        "shot_segments": [
            {
                "seconds": float(sh.get("seconds") or 0),
                "frames": int(sh.get("frames") or 0),
                "segments": 1,
                "window_frames": 0,
            }
            for sh in (eff.get("shots") or []) if isinstance(sh, dict)
        ],
        "steps_total": _steps_total,
    })
    if eff["use_window"]:
        TASKS.log(f"▶ 启用长视频分段渲染 (每段={eff['window_frames']}帧, 重叠={eff['window_overlap']}帧, 共 {_seg_count} 段)")

    TASKS.log(f"执行视频渲染 (子模式={submode}, 底座={effective_ckpt}, 尺寸={target_size}, 目标={req.seconds:g}秒 → 对齐 {frames}帧/{frames/24.0:.2f}秒) ...")
    render_started = datetime.datetime.now().isoformat(timespec="seconds")
    t0 = time.monotonic()
    _gen_env = {"TELA_PREVIEW_PROTO": "ansi", "TERM": "xterm-256color", "NO_COLOR": ""}
    _quiet_latent = (latent_mode == "off")
    if latent_path is not None:
        # 阶段 1：只采样并存 Latent（--decode off），不在此进程做 VAE 解码。
        if not _quiet_latent:
            TASKS.log(f"▶ 阶段 1/{'1' if latent_mode == 'only' else '2'}：保存 Latent 文件 → {latent_path.name}（--decode off，仅采样）")
        rc = TASKS.run_cmd(plan["cmd"], env=_gen_env, capture_tela_hud=True)
        if rc != 0 or not latent_path.is_file():
            raise RuntimeError(f"保存 Latent 失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
        if not _quiet_latent:
            TASKS.log(f"💾 Latent 已保存：{latent_path}")
        # 侧车记录重建解码命令，供解码失败兜底或「Latent 文件解码」面板复用。
        decode_cmd = _build_latent_decode_cmd(latent_path, out_path, cfg, doc, req)
        _write_latent_sidecar(
            latent_path.with_suffix(".json"), latent_path=latent_path, out_path=out_path,
            decode_cmd=decode_cmd, src_cmd=plan["cmd"],
            meta={"size": target_size, "frames": frames, "seconds": req.seconds,
                  "prompt": req.prompt.strip()},
            quiet=_quiet_latent,
        )
        if latent_mode == "only":
            elapsed_sec = round(time.monotonic() - t0, 1)
            TASKS.log(f"✅ 只存 Latent 完成：{latent_path.name}（{elapsed_sec}s，未解码视频）")
            return {
                "kind": "latent",
                "path": str(latent_path),
                "url": f"/outputs/videos/{latent_path.name}",
                "name": latent_path.name,
                "latent_name": latent_path.name,
                "latent_save_mode": "only",
                "size": target_size,
                "seconds": req.seconds,
                "elapsed_sec": elapsed_sec,
            }
        # 阶段 2：tela decode 纯 VAE 解码（不重跑采样）。
        if not _quiet_latent:
            TASKS.log(f"▶ 阶段 2/2：tela decode 解码 → {out_name}")
        rc = TASKS.run_cmd(decode_cmd, env=_gen_env, capture_tela_hud=True)
        if rc != 0 or not out_path.is_file():
            # 解码失败：保留 latent 与侧车兜底，可到「Latent 文件解码」面板重试，不必重跑采样。
            TASKS.log("解码失败，回退为保存 latent 文件兜底")
            raise RuntimeError(
                f"Latent 已保存（{latent_path.name}），但解码视频失败："
                f"{TASKS.last_tela_error() or '可在「Latent 文件解码」面板中重新解码'}"
            )
        if latent_mode == "off":
            _cleanup_latent_files(latent_path)
    else:
        rc = run_generation(plan["cmd"], out_path, req, cfg,
                            env=_gen_env, capture_tela_hud=True, latent_opts=None)
        if rc != 0 or not out_path.is_file():
            raise RuntimeError(f"视频生成失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
    elapsed_sec = round(time.monotonic() - t0, 1)

    _keep_latent_meta = latent_path is not None and latent_mode != "off"
    _write_output_meta(out_path, {
        "kind": "video",
        "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "started_at": render_started,
        "elapsed_sec": elapsed_sec,
        "checkpoint": effective_ckpt,
        "lora": effective_lora,
        "size": target_size,
        "seconds": req.seconds,
        "frames": frames,
        "seed": req.seed,
        "prompt": req.prompt.strip(),
        "latent_save_mode": latent_mode,
        **({"latent": str(latent_path), "latent_name": latent_path.name} if _keep_latent_meta else {}),
        "params": {k: v for k, v in req.model_dump().items() if k != "workflow"},
        "workflow": req.workflow,
    })
    return {
        "kind": "video",
        "path": str(out_path),
        "url": f"/outputs/videos/{out_name}",
        "name": out_name,
        "size": target_size,
        "seconds": req.seconds,
        "latent_save_mode": latent_mode,
        **({"latent": str(latent_path), "latent_name": latent_path.name} if _keep_latent_meta else {}),
    }
