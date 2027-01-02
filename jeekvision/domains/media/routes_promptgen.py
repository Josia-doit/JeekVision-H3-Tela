# -*- coding: utf-8 -*-
"""媒体与助手 API 路由：AI 写提示词与润色。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from jeekvision.domains.media.models import (
    AiWritePromptReq, PolishPromptReq,
)
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from jeekvision import prompt_system
from typing import Any
import re
import requests

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core.config import (
    load_config,
)
from jeekvision.core.media import (
    _ensure_upload_path,
    _image_to_data_uri,
    _video_frames_to_data_uri,
    seconds_to_h3_frames,
)
from jeekvision.core.prompts import (
    _REF_VISUAL_ANCHOR_CORE,
    _REF_VISUAL_ANCHOR_RULE,
    _build_h3_video_prompt_rules,
    _clean_model_output,
)
# 以下为计划编译 / worker / TASKS 等生成机制（P2 后续阶段迁出）
from jeekvision.core.llm import (
    _extract_llm_content,
    _llm_chat_url,
    _llm_configured,
    _llm_headers,
    _looks_text_only_model,
    _vision_error,
    _vision_model_hint,
)
from jeekvision.core.windows import _detect_requested_window_beats

router = APIRouter()


@router.post("/api/ai-write-prompt")
def api_ai_write_prompt(req: AiWritePromptReq) -> dict[str, Any]:
    cfg = load_config()
    if not _llm_configured(cfg):
        raise HTTPException(status_code=400, detail="尚未配置大模型接口，请到右上角『设置』填写支持看图的模型。")
    model_name = (cfg.get("llm_model") or "").strip()
    if not model_name:
        raise HTTPException(status_code=400, detail="请先在『设置』填写模型名称。")
    if req.mode not in ("image", "video_standard", "video_multiref", "video_fl2va"):
        raise HTTPException(status_code=400, detail=f"无效的写词模式：{req.mode}")
    image_uris = [_image_to_data_uri(_ensure_upload_path(p)) for p in req.images[:9] if p.strip()]
    if not image_uris:
        raise HTTPException(status_code=400, detail="没有参考图时请先写几句草稿，再点「AI 扩写」。")
    if _looks_text_only_model(model_name):
        raise HTTPException(
            status_code=400,
            detail=f"当前模型「{model_name}」不能看图。{_vision_model_hint(cfg.get('llm_provider'))}。",
        )

    pics = ", ".join(f"<Picture {i}>" for i in range(1, len(image_uris) + 1))
    unseen = [t.strip() for t in req.other_refs if re.fullmatch(r"<(?:Video|Audio) \d+>", t.strip())]
    notes = (req.user_text or "").strip()
    sec_val = max(1.0, float(req.seconds or 5.0))
    eff_sec = seconds_to_h3_frames(sec_val) / 24.0
    req_beats = _detect_requested_window_beats(notes, sec_val, req.window_beats)
    notes_line = (
        f" The user's notes: \"{notes[:1200]}\". Use them for scene, action, mood and spoken lines."
        if notes
        else " The user wrote no notes: choose a natural scene and action fitting the pictures."
    )
    unseen_line = (
        " Also reference unseen attachments: " + ", ".join(unseen) + "."
        if unseen
        else ""
    )
    only = " Output ONLY the prompt text: no explanations, no markdown fences."
    headers_3 = "integrated_multimodal_description:\noverall_soundscape:\nnon_diegetic_music:\n"

    if req.mode == "video_multiref":
        rules = _build_h3_video_prompt_rules(sec_val, req_beats, is_multiref=True)
        sys_prompt = (
            "You write prompts for MiniMax-H3 Ref2VA video generation (sfumato-ai/tela). "
            f"The attached pictures are {pics}. Write the exact 6-section English H3 format:\n"
            "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
            f"Keep all <Picture N> tags consistent. {_REF_VISUAL_ANCHOR_RULE}{unseen_line} {rules}{notes_line}{only}"
        )
    elif req.mode == "video_fl2va":
        rules = _build_h3_video_prompt_rules(sec_val, req_beats, is_multiref=False)
        if len(image_uris) >= 2:
            align_line = (
                "Start the output with this exact first line followed by one blank line (replace N with the final shot number):\n"
                f"How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot N) aligns with the {eff_sec:.2f}-second mark of the target video.\n"
                "Describe a smooth continuous physical path from Picture 1 to Picture 2. "
            )
        elif req.frame_role == "last":
            align_line = (
                "Start the output with this exact first line followed by one blank line (replace N with the final shot number):\n"
                f"How the reference pictures align with the target video — <Picture 1> (from [Shot N]) aligns with the {eff_sec:.2f}-second mark of the target video.\n"
                "Infer a plausible opening state and converge smoothly onto <Picture 1> at the end. "
            )
        else:
            align_line = (
                "Start the output with this exact first line followed by one blank line:\n"
                "For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.\n"
                "Anchor on <Picture 1> and carry the action forward naturally. "
            )
        sys_prompt = (
            "You write prompts for MiniMax-H3 FL2VA/I2VA/L2VA video generation (sfumato-ai/tela). "
            + align_line
            + "Then write the exact 3-section English H3 format:\n" + headers_3
            + f"{_REF_VISUAL_ANCHOR_CORE} {rules}{notes_line}{only}"
        )
    elif req.mode == "video_standard":
        rules = _build_h3_video_prompt_rules(sec_val, req_beats, is_multiref=False)
        sys_prompt = (
            "You write prompts for MiniMax-H3 I2VA image-to-video generation (sfumato-ai/tela). <Picture 1> is the starting frame. "
            "Start the output with this exact first line followed by one blank line:\n"
            "For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.\n"
            "Then write the exact 3-section English H3 format:\n" + headers_3
            + f"Anchor [Shot 1] on the subjects, clothing, composition, and scene in <Picture 1> before moving forward. {_REF_VISUAL_ANCHOR_CORE} {rules}{notes_line}{only}"
        )
    else:
        sys_prompt = (
            "You write prompts for MiniMax-H3-Image photography (sfumato-ai/tela). "
            f"Attached references: {pics}. Write ONE photographic English prompt (40-100 words) citing <Picture N>, "
            f"with framing, outfit fabric, lighting, lens and natural texture. No tag spam. "
            f"{_REF_VISUAL_ANCHOR_CORE}{notes_line}{only}"
        )

    content: list[dict[str, Any]] = [{"type": "text", "text": (f"Notes: {notes}" if notes else "No notes.") + " Write the prompt."}]
    for i, uri in enumerate(image_uris, 1):
        content.append({"type": "text", "text": f"<Picture {i}>:"})
        content.append({"type": "image_url", "image_url": {"url": uri}})

    try:
        resp = requests.post(
            _llm_chat_url(cfg["llm_api_base"]),
            headers=_llm_headers(cfg.get("llm_api_key", "")),
            json={
                "model": model_name,
                "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": content}],
                "temperature": 0.35,
                "max_tokens": 3000,
            },
            timeout=90,
        )
    except requests.exceptions.Timeout as exc:
        raise HTTPException(status_code=504, detail="AI 写词超时（90秒），请重试。") from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"调用大模型接口失败：{exc}") from exc
    if not resp.ok:
        raise _vision_error(resp, model_name, cfg.get("llm_provider") or "")

    out = _clean_model_output(_extract_llm_content(resp.json()))
    if not out:
        raise HTTPException(status_code=502, detail="模型返回了空内容，请重试。")
    return {"ok": True, "prompt": out, "model": model_name, "window_beats": req_beats}


@router.post("/api/polish-prompt")
def api_polish_prompt(req: PolishPromptReq) -> dict[str, Any]:
    cfg = load_config()
    text = req.raw_text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="请先输入画面或角色要点，再调用 AI 扩写")
    if not _llm_configured(cfg):
        raise HTTPException(status_code=400, detail="尚未在『AI 提示词强化』窗口配置大模型接口；无 AI 接口时可直接手写或使用模板。")
    # 带素材时先拦纯文本模型，避免走到图片处理后才报 1210。
    if req.llm_media_mode != "off" and (req.images or req.videos) and _looks_text_only_model(cfg.get("llm_model") or ""):
        count = len([x for x in req.images if x.strip()]) + len([x for x in req.videos if x.strip()])
        raise HTTPException(
            status_code=400,
            detail=f"当前模型「{cfg.get('llm_model')}」是纯文本模型，不能看图（接口会返回 1210），已带上 {count} 个参考素材。{_vision_model_hint(cfg.get('llm_provider'))}；或把窗口里的「素材上传」设为不上传。",
        )

    base_url = _llm_chat_url(cfg["llm_api_base"])
    sec_val = max(1.0, float(req.seconds or 5.0))
    req_beats = _detect_requested_window_beats(text, sec_val, req.window_beats)

    if req.mode == "swap":
        target_raw = req.target_desc.strip()
        if target_raw:
            target_subject = f"the blurred {target_raw}" if req.blur_mode != "none" else f"the {target_raw}"
        else:
            target_subject = "the blurred character" if req.blur_mode != "none" else "the main character"
        turnaround_hint = (
            "<Picture 1> is a multi-view character sheet of ONE character; render only ONE character. "
            if req.is_turnaround
            else ""
        )
        extra_hint = (
            f"Reference additional details from {', '.join(f'<Picture {i}>' for i in range(2, req.extra_ref_count + 2))}. "
            if req.extra_ref_count > 0
            else ""
        )
        type_hint = {
            "cartoon_3d": "The character is a 3D cartoon/chibi mascot: preserve original head-to-body ratio and compact cartoon proportions. ",
            "anime": "The character is a stylized anime character: keep anime facial proportions, hair, outfit and shading. ",
        }.get(req.char_type, "The character may be a human, humanoid, cartoon or animal: keep concrete facial features, hair or fur, and outfit or marking traits. ")
        bg_clause = (
            "Preserve the scene background, camera motion, and lighting from <Video 1>."
            if req.keep_bg
            else "Preserve the motion rhythm and camera movement from <Video 1>."
        )
        if req.prompt_style == "h3_6section":
            sys_prompt = (
                "You are the official MiniMax-H3 Ref2VA character-swap prompt engineer. "
                "Rewrite into the exact 6-section English H3 Ref2VA format:\n"
                "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
                f"{type_hint}{turnaround_hint}{extra_hint}Replace {target_subject} with <Subject 1> from <Picture 1>. {bg_clause} Output ONLY the prompt."
            )
        else:
            sys_prompt = (
                "You are the official prompt engineer for sfumato-ai/tela character swap. "
                f"{type_hint}{turnaround_hint}{extra_hint}"
                f"Start with 'Replace {target_subject} in <Video 1> with the character from <Picture 1>', repeating the same actions. {bg_clause} Output ONLY the prompt."
            )
    elif req.mode == "image":
        sys_prompt = (
            "You are the official prompt engineer for sfumato-ai/tela MiniMax-H3-Image photography. "
            "Rewrite into a concrete, photographic English prompt (framing, fabric textures, lighting, optical lens, natural skin pores). "
            f"Avoid tag spam like 'masterpiece, 8k'. Keep any <Picture N> tags intact. {_REF_VISUAL_ANCHOR_CORE} Output ONLY the prompt."
        )
    elif req.mode == "video_multiref":
        rules = _build_h3_video_prompt_rules(sec_val, req_beats, is_multiref=True)
        sys_prompt = (
            "You are the official MiniMax-H3 Ref2VA prompt writer (sfumato-ai/tela). "
            "Rewrite into the exact 6-section English H3 Ref2VA format:\n"
            "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
            f"Keep <Picture N>, <Video N>, <Audio N> tags consistent. {_REF_VISUAL_ANCHOR_RULE} {rules} Output ONLY the prompt text with no markdown fences."
        )
    else:
        rules = _build_h3_video_prompt_rules(sec_val, req_beats, is_multiref=False)
        sys_prompt = (
            "You are the official MiniMax-H3 T2VA/I2VA/FL2VA prompt writer (sfumato-ai/tela). "
            "Rewrite into the exact 3-section English H3 Base format:\n"
            "integrated_multimodal_description:\noverall_soundscape:\nnon_diegetic_music:\n"
            f"Describe concrete camera moves and continuous physical actions, preserving any <Picture N> tags verbatim. {_REF_VISUAL_ANCHOR_CORE} {rules} Output ONLY the prompt text with no markdown fences."
        )

    # 系统提示词：选定的官方 guide / 本地文件作为 system；按模式生成的约束降为 user 侧补充。
    guide_system = prompt_system.build_system_prompt(
        req.mode, req.system_prompt, req.custom_system_prompt, has_refs=bool(req.images or req.videos or req.has_ref_image)
    )
    mode_hint = ""
    if guide_system:
        # 官方 guide 作为 system 时会覆盖上面带台词约束的 rules；把同一套声音纪律补到
        # user 侧 mode_hint，确保"无台词不出声"在任何 guide 下都真正送进大模型。
        mode_hint = (
            f"Task context: target duration {sec_val:g}s; {req_beats} shot window(s). "
            "Follow the section names, order, and field formats in the system guide exactly. "
            "Preserve every <Picture N>/<Subject N>/<Video N>/<Audio N> tag from the user's notes. "
            + (_REF_VISUAL_ANCHOR_RULE if "subject_definitions" in guide_system else _REF_VISUAL_ANCHOR_CORE)
            + " Sound discipline: write dialogue/voice-over/singing ONLY if the user's notes explicitly provide words or ask for speech. "
            "Otherwise describe NO speaking, whispering or vocal sound; keep overall_soundscape to ambient/physical foley and set non_diegetic_music: N/A."
        )
        sys_prompt = guide_system

    # 参考素材：按 llm_media_mode 决定上传与否、图片是否压缩（视频抽帧不压尺寸）。
    visuals: list[str] = []
    if req.llm_media_mode != "off" and (req.images or req.videos):
        compress = req.llm_media_mode == "compress"
        for raw in req.images[:6]:
            if not raw.strip():
                continue
            p = _ensure_upload_path(raw)
            visuals.append(_image_to_data_uri(p, max_side=1024 if compress else 100000))
        for raw in req.videos[:3]:
            if not raw.strip():
                continue
            visuals.append(_video_frames_to_data_uri(_ensure_upload_path(raw)))

    lead = f"{mode_hint}\n\n" if mode_hint else ""
    if visuals:
        parts: list[dict[str, Any]] = [{"type": "text", "text": lead + f"User notes: {text}"}]
        for i, uri in enumerate(visuals, 1):
            parts.append({"type": "text", "text": f"Reference visual {i}:"})
            parts.append({"type": "image_url", "image_url": {"url": uri}})
        user_content: Any = parts
    else:
        user_content = lead + text

    try:
        max_tokens = max(512, min(32768, int(req.llm_max_tokens or cfg.get("llm_max_tokens") or 8192)))
    except (TypeError, ValueError):
        max_tokens = 8192
    model_name = cfg.get("llm_model") or "deepseek-chat"
    disable_thinking = (
        (cfg.get("llm_provider") or "").strip().lower() == "zhipu"
        and bool(re.match(r"glm-4\.(5|6|7)", model_name.lower()))
    )
    try:
        resp = requests.post(
            base_url,
            headers=_llm_headers(cfg.get("llm_api_key", "")),
            json={
                "model": model_name,
                "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": user_content}],
                "temperature": 0.35,
                "max_tokens": max_tokens,
                **({"thinking": {"type": "disabled"}} if disable_thinking else {}),
            },
            timeout=90,
        )
        if not resp.ok:
            if visuals:
                raise _vision_error(resp, model_name, cfg.get("llm_provider") or "")
            raise HTTPException(status_code=502, detail=f"大模型接口返回错误 ({resp.status_code}): {resp.text[:160]}")
        data = resp.json()
        choice = (data.get("choices") or [{}])[0]
        if str(choice.get("finish_reason") or "") == "length":
            raise HTTPException(status_code=502, detail=f"模型输出达到 {max_tokens} tokens 上限被截断，请在提示词强化窗口调大「输出上限」后重试。")
        out = _clean_model_output(_extract_llm_content(data))
        if not out:
            raise HTTPException(status_code=502, detail="模型返回了空内容，请重试或调大「输出上限」。")
        return {
            "prompt": out,
            "engine": "llm", "window_beats": req_beats,
            "visuals": len(visuals), "system_prompt": req.system_prompt,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"调用大模型 API 失败: {exc}") from exc
