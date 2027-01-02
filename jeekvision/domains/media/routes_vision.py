# -*- coding: utf-8 -*-
"""媒体与助手 API 路由：素材视觉识别。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from jeekvision.domains.media.models import (
    AnalyzeMediaReq, RewriteSwapPromptReq,
)
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from typing import Any
import requests
import time

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core.config import (
    load_config,
)
from jeekvision.core.media import (
    _ensure_upload_path,
    _image_to_data_uri,
    _video_frames_to_data_uri,
)
# 以下为计划编译 / worker / TASKS 等生成机制（P2 后续阶段迁出）
from jeekvision.core.llm import (
    _extract_llm_content,
    _llm_chat_url,
    _llm_configured,
    _llm_headers,
    _llm_is_local,
    _parse_llm_json,
    _vision_error,
    _vision_model_candidates,
    _vision_model_hint,
)
from jeekvision.app import (
    _extract_rewrite_section,
    _rewrite_section_valid,
)

router = APIRouter()


@router.post("/api/analyze-media")
def api_analyze_media(req: AnalyzeMediaReq) -> dict[str, Any]:
    cfg = load_config()
    if not _llm_configured(cfg):
        raise HTTPException(status_code=400, detail="尚未配置大模型接口，请到右上角『设置』填写支持看图的模型。")
    model_name = (cfg.get("llm_model") or "").strip()
    has_role = bool(req.role_image.strip())
    has_video = bool(req.guide_video.strip())
    if not model_name:
        raise HTTPException(status_code=400, detail="请先在『设置』填写模型名称。")
    if not has_role and not has_video:
        raise HTTPException(status_code=400, detail="请先上传角色参考图或原动作视频。")
    candidates = _vision_model_candidates(cfg, model_name)
    if not candidates:
        raise HTTPException(
            status_code=400,
            detail=f"当前模型「{model_name}」不能看图。{_vision_model_hint(cfg.get('llm_provider'))}。",
        )

    strict = "Return STRICT JSON only — no markdown fences, no commentary. "
    if has_role:
        path = _ensure_upload_path(req.role_image)
        image_uri = _image_to_data_uri(path)
        sys_prompt = (
            "You help fill in a character-swap / motion-transfer form for a video generation model. The image is the appearance "
            "reference of the character whose identity and appearance will appear in the target video, reproducing the actions of "
            "a performer in a source video. The character may be a human, a humanoid (alien, cartoon, mascot) or an "
            "anthropomorphic animal. " + strict +
            "Keys:\n"
            '- "role_desc": concise English description (20-40 words) of the visible traits that distinguish this character: '
            "species or being type, face, hair or fur, colors, every clothing layer or body marking with its color, notable "
            "accessories, body proportions. "
            "For cartoons, mascots, anime or animals also give head-to-body proportions and rendering style. "
            "Only describe what is visible; do not describe the background; do not write tags like <Picture 1>.\n"
            '- "char_type": "realistic", "cartoon_3d" or "anime".\n'
            '- "is_turnaround": true only if the image is a multi-view character sheet showing the same character several times.\n'
            '- "crop_warning": if the image looks like an uncropped phone screenshot, a short Chinese tip; otherwise "".'
            + (
                '\n- "bg_desc": concise English noun phrase (8-20 words) describing the visible background, setting, '
                'backdrop colors and lighting direction of this image, for motion transfer where the background '
                'of the target video comes from this image; do not mention the character.'
                if req.include_bg else ""
            )
        )
        user_content: Any = [
            {"type": "text", "text": "Describe the character in this reference image."},
            {"type": "image_url", "image_url": {"url": image_uri}},
        ]
    else:
        path = _ensure_upload_path(req.guide_video)
        image_uri = _video_frames_to_data_uri(path)
        sys_prompt = (
            "You help fill in a character-swap / motion-transfer form. The image shows frames from the SOURCE video; identify "
            "the ONE character whose position, actions, expressions, lip-sync and timing the reference character will inherit. "
            "The character may be a human, a humanoid (alien, cartoon, mascot) or an anthropomorphic animal. "
            + strict +
            "Keys:\n"
            '- "target_desc": a natural English noun phrase with a leading article (a/an/the) singling out the character whose performance is reproduced in the source video, including their appearance, hair or fur, outfit or markings and colors, e.g. "the character with short dark hair wearing a blue jacket". '
            'Use neutral words (character, figure, creature) instead of gender or species assumptions; use gender words only when clearly visible. '
            'If only one character appears, still describe that character.\n'
            '- "shot_note": one short Chinese sentence (40 chars max) naming who you picked, or "单人镜头，动作对象留空即可".'
        )
        user_content = [
            {"type": "text", "text": "Who in these source-video frames provides the motion and timing to reproduce?"},
            {"type": "image_url", "image_url": {"url": image_uri}},
        ]

    resp = None
    last_err: HTTPException | None = None
    is_local = _llm_is_local(str(cfg.get("llm_api_base") or ""))
    timeout_s = 90 if is_local else 60
    retry_kw = (
        "1113", "1305", "余额", "资源包", "quota", "model_not_found", "1210", "不支持", "访问量", "稍后再试",
        "not found", "does not support", "multimodal", "image", "vision", "out of memory", "loading model",
    )
    for cand in candidates + (candidates[:1] if is_local else candidates[:3]):
        try:
            r = requests.post(
                _llm_chat_url(cfg["llm_api_base"]),
                headers=_llm_headers(cfg.get("llm_api_key", "")),
                json={
                    "model": cand,
                    "messages": [
                        {"role": "system", "content": sys_prompt},
                        {"role": "user", "content": user_content},
                    ],
                    "temperature": 0.2,
                    "max_tokens": 2048,
                },
                timeout=timeout_s,
            )
        except requests.exceptions.Timeout as exc:
            last_err = HTTPException(status_code=504, detail=f"看图识别超时（{timeout_s}秒）：「{cand}」未及时响应，请确认本地模型支持看图且已加载完成。")
            if is_local:
                continue
            raise last_err from exc
        except Exception as exc:
            last_err = HTTPException(status_code=502, detail=f"调用大模型接口失败：{exc}")
            if is_local:
                continue
            raise last_err from exc
        if r.ok:
            resp = r
            model_name = cand
            break
        body_txt = r.text or ""
        low = body_txt.lower()
        retryable = r.status_code == 429 or (
            r.status_code in ((400, 404, 422, 500, 502, 503) if is_local else (400, 402, 403, 404, 429))
            and (is_local or any(k in low for k in retry_kw))
        )
        if retryable:
            last_err = _vision_error(r, cand, cfg.get("llm_provider") or "")
            if r.status_code == 429:
                time.sleep(1.2)
            continue
        raise _vision_error(r, cand, cfg.get("llm_provider") or "")
    if resp is None:
        raise last_err or HTTPException(status_code=502, detail="看图识别失败：没有可用的视觉模型。")

    raw_text = _extract_llm_content(resp.json())
    try:
        parsed = _parse_llm_json(raw_text)
    except Exception:
        # 推理模型可能把思考过程写进正文或输出被截断：同一模型严格重试一次再判定失败
        try:
            r2 = requests.post(
                _llm_chat_url(cfg["llm_api_base"]),
                headers=_llm_headers(cfg.get("llm_api_key", "")),
                json={
                    "model": model_name,
                    "messages": [
                        {"role": "system", "content": sys_prompt + "\nIMPORTANT: output the JSON object only, nothing else."},
                        {"role": "user", "content": user_content},
                    ],
                    "temperature": 0,
                    "max_tokens": 2048,
                },
                timeout=timeout_s,
            )
            if r2.ok:
                parsed = _parse_llm_json(_extract_llm_content(r2.json()))
            else:
                raise ValueError("retry failed")
        except Exception as exc:
            raise HTTPException(status_code=502, detail="模型返回内容不是有效 JSON（可能把思考过程写进了正文），请重试或更换视觉模型。") from exc

    if has_role:
        char_type = str(parsed.get("char_type") or "").strip().lower()
        return {
            "ok": True,
            "model": model_name,
            "role_desc": str(parsed.get("role_desc") or "").strip(),
            "char_type": char_type if char_type in ("realistic", "cartoon_3d", "anime") else "realistic",
            "is_turnaround": str(parsed.get("is_turnaround")).strip().lower() in ("true", "1", "yes"),
            "crop_warning": str(parsed.get("crop_warning") or "").strip(),
            "bg_desc": str(parsed.get("bg_desc") or "").strip() if req.include_bg else "",
        }
    target_desc = str(parsed.get("target_desc") or "").strip().rstrip(".。")
    return {
        "ok": True,
        "model": model_name,
        "target_desc": target_desc,
        "shot_note": str(parsed.get("shot_note") or "").strip(),
    }


@router.post("/api/rewrite-swap-prompt")
def api_rewrite_swap_prompt(req: RewriteSwapPromptReq) -> dict[str, Any]:
    """按用户要求改写六段式提示词里的 detailed_description 段：只输出这一段的画面描述正文。
    其余五段由前端本地六段式模板固定生成，AI 永不改动整体结构；模型输出须通过格式校验（拒收思考过程/截断）。"""
    cfg = load_config()
    if not _llm_configured(cfg):
        raise HTTPException(status_code=400, detail="尚未配置大模型接口，请到右上角『设置』填写支持看图的模型。")
    model_name = (cfg.get("llm_model") or "").strip()
    if not model_name:
        raise HTTPException(status_code=400, detail="请先在『设置』填写模型名称。")
    candidates = _vision_model_candidates(cfg, model_name)
    if not candidates:
        raise HTTPException(
            status_code=400,
            detail=f"当前模型「{model_name}」不能看图。{_vision_model_hint(cfg.get('llm_provider'))}。",
        )
    role_paths = [p.strip() for p in (req.role_images or []) if p and p.strip()][:7]
    if not role_paths:
        raise HTTPException(status_code=400, detail="请先上传角色参考图。")
    uris = [_image_to_data_uri(_ensure_upload_path(p)) for p in role_paths]
    ref_tags = ", ".join(f"<Picture {i}>" for i in range(1, len(role_paths) + 1))
    user_text = (req.prompt or "").strip()[:1500]
    engine = (req.swap_engine or "viggle_swap").strip().lower()
    base_prompt = (req.base_prompt or "").strip()[:6000]

    tail_rule = (
        "Output format (strict): return ONLY the finished detailed_description body, wrapped exactly between "
        "<rewrite> and </rewrite>, e.g. <rewrite>[Shot 1] ...</rewrite>. "
        "Do not write any section header (no subject_definitions:, summary:, retention_analysis:, detailed_description:, "
        "overall_soundscape:, non_diegetic_music:). Do not show your analysis or reasoning, do not explain, "
        "do not use markdown fences or JSON. Keep every <Subject N>, <Picture N>, <Video N>, <Audio 1> tag exactly as in the baseline. "
        "Write in English, plain ASCII punctuation, present tense; describe the target video as it plays, never write edit verbs "
        "(replace, change, make, turn into)."
    )
    base_block = (
        "\nBaseline six-section prompt (fixed skeleton, already generated by the app; only replace the body of detailed_description):\n"
        f"\"\"\"\n{base_prompt}\n\"\"\"\n"
        if base_prompt else ""
    )
    if engine == "avatar":
        rules = (
            "You write ONLY the `detailed_description:` paragraph of a MiniMax-H3 Ref2VA audio-driven talking-avatar prompt (sfumato-ai/tela). "
            f"Reference images are numbered in order: {ref_tags}; the audio is <Audio 1>. "
            "There is NO reference video: never mention <Video 1>, character replacement or motion transfer. "
            "Content rules: open with '[Shot 1]' (no timestamp); do NOT specify or change shot scale, framing or camera movement; "
            "describe natural mouth articulation, subtle facial expressions and breathing following the phonemes, cadence and "
            "dynamic volume of <Audio 1>; keep framing, composition, lighting and environment of <Picture 1> held throughout; "
            "quote burned-in on-screen text verbatim. 2 to 4 sentences."
        )
    elif engine == "motion_transfer":
        rules = (
            "You write ONLY the `detailed_description:` paragraph of a MiniMax-H3 Viggle Remake motion-transfer prompt (sfumato-ai/tela, --remake on). "
            f"Reference images are numbered in order: {ref_tags}. <Picture 1> supplies both the performer's appearance and the background, "
            "setting and lighting of the target video; <Video 1> supplies the shots, cuts, camera framing and movement and the exact "
            "motion, expressions, lip-sync and timing of every performance. Characters may be humans, humanoids or anthropomorphic animals; "
            "use neutral words (character, performer, appearance, face, hair or fur, outfit or markings). "
            "Content rules: open with one sentence on the visual style, colour and lighting from <Picture 1> and the framing and camera "
            "movement from <Video 1>; then write '[Shot 1]' with no timestamp (add '[Shot N] At MM:SS.mmm' only for real cuts, strictly "
            "increasing and within the clip duration), followed by 2-4 present-tense sentences describing <Subject 1> performing every "
            "movement and expression of the character whose performance is reproduced in <Video 1> inside <Subject 3>, with the exact "
            "identity and background from <Picture 1>. For talking or singing write '(S1) sings [unclear]' and never guess words; "
            "quote burned-in on-screen text verbatim; never write 'dim' or 'dimly lit'."
        )
    elif engine != "ref2va":
        rules = (
            "You write ONLY the `detailed_description:` paragraph of a MiniMax-H3 Viggle Remake character-swap prompt (sfumato-ai/tela, --remake on). "
            f"Reference images are numbered in order: {ref_tags}. The user's instruction defines WHICH <Picture N> character inherits the "
            "position, motion, expressions, lip-sync and timing of WHICH character in <Video 1>; obey the mapping in the baseline exactly, "
            "never swap identities. Characters may be humans, humanoids or anthropomorphic animals; use neutral words "
            "(character, performer, appearance, face, hair or fur, outfit or markings). "
            "Content rules: open with one sentence on the visual style, lighting, colour and camera style; then '[Shot 1]' with no timestamp "
            "(add '[Shot N] At MM:SS.mmm' only for real cuts, strictly increasing and within the clip duration); write 2-4 present-tense "
            "sentences per shot: framing and camera move, where each <Subject N> stands, what actions and expressions it performs with the "
            "exact motion and timing of <Video 1>, and which <Picture N> provides its appearance. For talking or singing write "
            "'(S1) sings [unclear]' and never guess words; quote burned-in on-screen text verbatim; never write 'dim' or 'dimly lit'."
        )
    else:
        rules = (
            "You write ONLY the `detailed_description:` paragraph of a MiniMax-H3 Ref2VA reference-to-video character-swap prompt (sfumato-ai/tela). "
            f"Reference images are numbered in order: {ref_tags}. "
            "Content rules: start with '[Shot 1]' and describe each replaced character by their exact position in <Video 1> "
            "(left/right/foreground) with the <Picture N> identity, preserving camera, background, lighting, actions and audio. 2-4 sentences."
        )
    sys_prompt = rules + "\n" + tail_rule
    text_prompt = (
        f"The user's instruction: \"{user_text}\"\n" + base_block
        + "Write the detailed_description body only, wrapped in <rewrite></rewrite>."
    )
    content: list[dict[str, Any]] = [{"type": "text", "text": text_prompt}]
    for i, uri in enumerate(uris, 1):
        content.append({"type": "text", "text": f"<Picture {i}>:"})
        content.append({"type": "image_url", "image_url": {"url": uri}})
    is_local = _llm_is_local(str(cfg.get("llm_api_base") or ""))
    timeout_s = 120 if is_local else 90
    last_err: HTTPException | None = None
    for cand in candidates + (candidates[:1] if is_local else candidates[:2]):
        try:
            r = requests.post(
                _llm_chat_url(cfg["llm_api_base"]),
                headers=_llm_headers(cfg.get("llm_api_key", "")),
                json={
                    "model": cand,
                    "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": content}],
                    "temperature": 0.2,
                    "max_tokens": 4096,
                },
                timeout=timeout_s,
            )
        except requests.exceptions.Timeout as exc:
            last_err = HTTPException(status_code=504, detail=f"AI 改写超时（{timeout_s}秒）：「{cand}」未及时响应。")
            if is_local:
                continue
            raise last_err from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"调用大模型接口失败：{exc}") from exc
        if r.ok:
            data = r.json()
            choices = data.get("choices") or [{}]
            finish = str((choices[0] or {}).get("finish_reason") or "")
            section = _extract_rewrite_section(_extract_llm_content(data))
            if finish == "length":
                last_err = HTTPException(
                    status_code=502,
                    detail=f"模型输出达到上限被截断（「{cand}」），本次改写结果不完整，已放弃。",
                )
                continue
            if not _rewrite_section_valid(section):
                last_err = HTTPException(
                    status_code=502,
                    detail=f"模型返回的不是合法的 detailed_description 段（「{cand}」输出了思考过程或多余内容），已放弃本次改写。",
                )
                continue
            return {"ok": True, "prompt": section, "section": section, "model": cand}
        last_err = _vision_error(r, cand, cfg.get("llm_provider") or "")
        if not is_local and r.status_code not in (400, 402, 403, 404, 429):
            raise last_err
    raise last_err or HTTPException(status_code=502, detail="AI 改写失败：没有可用的视觉模型。")
