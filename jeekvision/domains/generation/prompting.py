# -*- coding: utf-8 -*-
"""提示词域辅助：rewrite 清洗、对话护栏、swap 提示词包裹与引导 mp 解析。

由 app.py P2① 迁移落位；只依赖 core 与域内兄弟模块。"""
from __future__ import annotations

import datetime, re
from jeekvision.core.state import CACHE_DIR
from jeekvision.core.tasks import TASKS
from pathlib import Path


_REWRITE_SECTION_HEADERS_RE = re.compile(
    r"(?im)^\s*(?:subject_definitions|summary|retention_analysis|detailed_description|overall_soundscape|non_diegetic_music)\s*:"
)


_REASONING_LEAK_RE = re.compile(
    r"(?i)^\s*(?:i need to|i need|i will|i'll|i should|let me|let's|okay|ok[,.]|alright|"
    r"the user(?:'s)? (?:wants|instruction|request|asks)|looking at the|reading the|so this is|"
    r"first[, ]|step \d|we need to|to do this|analysis\s*:|thought\s*:|思考)"
)


def _strip_reasoning(text: str) -> str:
    t = text or ""
    t = re.sub(r"<think(?:ing)?>.*?</think(?:ing)?>", "", t, flags=re.S | re.I)
    return t.strip()


def _extract_rewrite_section(raw: str) -> str:
    """从模型输出中取出 <rewrite>…</rewrite> 的正文；缺少标记时退回清洗后的正文，由校验把关。"""
    t = _strip_reasoning(raw)
    blocks = re.findall(r"<rewrite>(.*?)</rewrite>", t, flags=re.S | re.I)
    if blocks:
        t = blocks[-1]
    t = t.strip()
    t = re.sub(r"^```[a-zA-Z]*\s*", "", t)
    t = re.sub(r"\s*```\s*$", "", t)
    t = re.sub(r"^\s*detailed_description\s*:\s*", "", t, flags=re.I)
    return t.strip()


def _rewrite_section_valid(text: str) -> bool:
    """只接受一段干净的 detailed_description 正文；推理过程、六段标题、列表式分析、截断输出一律拒收。"""
    if not text or len(text) < 20 or len(text) > 2600:
        return False
    if _REWRITE_SECTION_HEADERS_RE.search(text):
        return False
    if _REASONING_LEAK_RE.search(text):
        return False
    if len([ln for ln in text.splitlines() if ln.strip()]) > 8:
        return False
    if re.search(r"(?m)^\s*(?:\d+[.)]\s+|[-*]\s+)", text):
        return False
    if not re.search(r"[.!?\"')\]]$", text):
        return False
    return True


# 下发前禁语音守卫：只作用于执行副本，用户原文与 UI 永不改写。
# AI 强化路径的 system prompt 规则挡不住 keep_raw_prompt / 直接粘贴的原始 prompt，
# 因此在实际写入 prompt 文件前再兜一层，覆盖所有来源（含六段式、多 beat ||）。
_NOSPEECH_GUARD_MARK = "AUDIO SAFETY / HIGHEST PRIORITY"


_AMBIENT_SOUNDSCAPE_TEXT = (
    "Natural diegetic sound only, matching the on-screen action and environment: clear physical foley "
    "such as footsteps, clothing rustle and object handling, blended with the ambient background sound "
    "of the scene. No dialogue, no singing, no voice-over, no music."
)


_NOSPEECH_GUARD = (
    "\n\n[" + _NOSPEECH_GUARD_MARK + "] All characters are strictly NON-VOCAL. "
    "Produce NO spoken words, NO dialogue, NO whisper, NO murmur, NO singing, NO voice-over and NO "
    "intelligible speech of any kind — in every shot, beat and segment — even if such a sound is described "
    "earlier in this prompt; those earlier vocal mentions are CANCELED. Audio may contain ONLY ambient "
    "sound and physical foley (e.g. breathing, fabric rustle, footsteps)."
)


_VERBATIM_DIALOGUE_RE = re.compile(r"<d\s*>", re.IGNORECASE)


_VOCAL_CUE_RE = re.compile(
    r"whisper|murmur|mutter|\bspeaking\b|\bsays?\b|\btalks?\b|voice[-\s]?over|singing|"
    r"\bdialogue\b|speech|shouting|screaming",
    re.IGNORECASE,
)


def _has_verbatim_dialogue(prompt: str) -> bool:
    return bool(_VERBATIM_DIALOGUE_RE.search(prompt or ""))


def _enforce_no_dialogue_guard(prompt: str, audio_mode: str) -> tuple[str, str]:
    """Return (prompt_to_send, note). Adds a non-vocal guard to the execution copy only when
    audio is on and the user did not supply verbatim <d> dialogue. Idempotent by marker."""
    if not prompt or str(audio_mode or "").strip().lower() == "none":
        return prompt, ""
    if _NOSPEECH_GUARD_MARK in prompt:
        return prompt, ""
    if _has_verbatim_dialogue(prompt):
        return prompt, ""
    note = ""
    if _VOCAL_CUE_RE.search(prompt):
        note = "原始提示词含发声描述，已追加禁语音守卫覆盖执行副本"
    return prompt.rstrip() + _NOSPEECH_GUARD, note


def _write_utf8_prompt_file(prefix: str, prompt_text: str) -> Path:
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S_%f")
    pfile = CACHE_DIR / f"{prefix}_{ts}_prompt.txt"
    pfile.write_text(prompt_text.strip(), encoding="utf-8")
    TASKS.log(f"[PROMPT UTF-8] {prompt_text.strip()[:500]}")
    return pfile


_COMPLETE_PROMPT_RE = re.compile(
    r"<Video\s+\d+>|<Audio\s+\d+>|^\s*(subject_definitions:|integrated_multimodal_description:|For the target video|How the reference pictures align|#\s*H3|##\s*【)",
    re.IGNORECASE | re.MULTILINE,
)


_SWAP_WRAP_HEAD = "replace the "


_SWAP_WRAP_MID = " in <video 1> with a single character ("


def _is_complete_prompt(text: str) -> bool:
    return bool(_COMPLETE_PROMPT_RE.search(text or ""))


def _build_swap_prompt(
    *,
    role_desc: str,
    target_desc: str = "",
    char_type: str = "realistic",
    prompt_style: str = "concise",
    is_turnaround: bool = False,
    keep_bg: bool = True,
    blur_mode: str = "none",
    keep_audio: bool = True,
    extra_count: int = 0,
) -> str:
    desc = role_desc.strip()
    has_desc = bool(desc)
    if not has_desc:
        desc = "the character"
    target_raw = target_desc.strip()
    blurred = blur_mode != "none"
    if target_raw:
        target_short = f"the blurred {target_raw}" if blurred else f"the {target_raw}"
    else:
        target_short = "the blurred character" if blurred else "the main character"
    lead = {"cartoon_3d": "the 3D cartoon character", "anime": "the anime character"}.get(char_type, "the character")
    turnaround_note = (
        " (which is a multi-view character turnaround sheet of a single character; render only ONE character)"
        if is_turnaround
        else ""
    )
    extra_tags = ", ".join(f"<Picture {i}>" for i in range(2, extra_count + 2))
    extra_clause = f", incorporating details from {extra_tags}," if extra_tags else ","

    if char_type == "cartoon_3d":
        retained = (
            "the 3D cartoon design, head-to-body proportions, limb length, surface texture and expression style "
            "from <Picture 1> are retained, without stretching into human proportions"
        )
        motion_tail = " onto its original compact cartoon body"
    elif char_type == "anime":
        retained = "the anime character design, facial style, hair, outfit and stylized proportions from <Picture 1> are retained"
        motion_tail = ""
    else:
        retained = "the face, hairstyle and outfit from <Picture 1> are retained"
        motion_tail = ""
    others = "other characters, scene background, camera movement and lighting" if keep_bg else "other characters and camera movement"

    if prompt_style == "h3_6section":
        lines = ["subject_definitions:", f"<Subject 1> is {lead} {desc} from <Picture 1>{turnaround_note}."]
        lines += [
            f"<Picture {i}> provides supplementary outfit/prop/scene details for <Subject 1>."
            for i in range(2, extra_count + 2)
        ]
        lines += [
            f"<Subject 2> is {target_short} in <Video 1>, the one being replaced.",
            f"<Subject 3> is everything else in <Video 1>: the {others}.",
            "<Video 1> is the source video for the target video edit.",
        ]
        if keep_audio:
            lines.append("<Audio 1> is the synchronized audio track of <Video 1> and is reused in the target video.")
        compact_note = ", keeping its whole compact cartoon body in proportion" if char_type == "cartoon_3d" else ""
        lines += [
            "",
            "summary:",
            f"[video editing + reference generation{' + audio reuse' if keep_audio else ''}] The target video is an edited "
            "version of <Video 1>. <Subject 2> is fully replaced by <Subject 1>, who stands in the same position and "
            "performs the same actions. Everything else in <Subject 3> stays as it is in <Video 1>.",
            "",
            "retention_analysis:",
            f"<Subject 1> (appears in [Shot 1]): fully_preserved - {retained}.",
            "<Subject 2> (position, actions and blocking): attribute_transfer - the exact position, posture, movements "
            f"and timing of <Subject 2> are transferred onto <Subject 1>{motion_tail}.",
            f"<Subject 3> (appears in [Shot 1]): fully_preserved - the {others} stay exactly as in <Video 1>.",
        ]
        if keep_audio:
            lines.append("<Audio 1>: fully_copy - <Audio 1> is reused 1:1 as the target video's complete final audio track.")
        lines += [
            "",
            "detailed_description:",
            f"[Shot 1] In the same framing as <Video 1>, <Subject 1> ({desc}) stands exactly where {target_short} stood "
            f"and repeats the same actions with the same timing{compact_note}{extra_clause} {target_short} is fully "
            f"replaced by <Subject 1>. The {others} stay exactly as in <Video 1>.",
            "",
            "overall_soundscape:",
            "The audio of <Audio 1> continues unchanged throughout the video." if keep_audio else "Natural ambient sound matching the scene.",
            "",
            "non_diegetic_music:",
            "N/A",
        ]
        return "\n".join(lines)

    if not has_desc:
        return (
            f"Replace {target_short} in <Video 1> with the character shown in <Picture 1>{turnaround_note}{extra_clause} "
            f"keeping the exact face, hairstyle, skin tone, and clothing from <Picture 1> consistent in every frame "
            f"(never reverting to the original subject or a generic figure), repeating the same actions and timing, "
            f"keeping the {others} from <Video 1>."
        )

    return (
        f"Replace {target_short} in <Video 1> with a single character ({desc}) from <Picture 1>{turnaround_note}, "
        f"with {retained} consistently in every frame{extra_clause} repeating the same actions and timing, keeping the {others} from <Video 1>."
    )


def _unwrap_nested_swap_prompt(prompt: str) -> str:
    text = (prompt or "").strip()
    low = text.lower()
    if not low.startswith(_SWAP_WRAP_HEAD):
        return text
    mid = low.find(_SWAP_WRAP_MID)
    if mid == -1:
        return text
    open_idx = mid + len(_SWAP_WRAP_MID) - 1
    depth = 0
    close_idx = -1
    for i in range(open_idx, len(text)):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                close_idx = i
                break
    if close_idx == -1 or not text[close_idx + 1 :].lstrip().lower().startswith("from <picture 1>"):
        return text
    inner = text[open_idx + 1 : close_idx].strip()
    return inner if _is_complete_prompt(inner) else text


def _is_video_path(p: str) -> bool:
    return Path(p).suffix.lower() in (".mp4", ".mov", ".mkv", ".webm", ".avi")


def _is_audio_path(p: str) -> bool:
    return Path(p).suffix.lower() in (".wav", ".mp3", ".m4a", ".flac", ".ogg")


GUIDE_MP_CARTOON = "0.46"


def _resolve_guide_mp(
    guide_mp: str,
    char_type: str,
    *,
    is_remake: bool = False,
    has_pins: bool = False,
    output_mp: float = 0.98,
) -> str:
    val = (guide_mp or "auto").strip().lower()
    if val in ("1:1", "full", "native"):
        return "" if is_remake else f"{max(0.23, min(2.0, output_mp)):g}"
    if val in ("", "auto"):
        if is_remake:
            return "" if (has_pins or output_mp <= 0.45) else "0.28"
        val = GUIDE_MP_CARTOON if char_type == "cartoon_3d" else "0.23"
    val = val[:-2] if val.endswith("mp") else val
    try:
        num = float(val)
    except ValueError as exc:
        raise ValueError(f"参考视频精细度必须是数字（如 0.46）：{guide_mp!r}") from exc
    if not (0.05 <= num <= 4.0):
        raise ValueError(f"参考视频精细度超出合理范围 (0.05~4)：{guide_mp!r}")
    if is_remake:
        return f"{num:g}"
    return "" if abs(num - 0.23) < 1e-6 else f"{num:g}"
