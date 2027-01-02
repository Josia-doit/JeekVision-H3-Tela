# -*- coding: utf-8 -*-
"""分镜编排：H3 六段式切分、beat 去重/规则切分、自动编排与分镜 payload 归一。

由 app.py P2① 迁移落位；只依赖 core 与域内兄弟模块。"""
from __future__ import annotations

import math, re, requests
from jeekvision.core.llm import (
    _extract_llm_content,
    _llm_chat_url,
    _llm_configured,
    _llm_headers,
)
from jeekvision.core.media import seconds_to_h3_frames
from jeekvision.core.prompts import (
    _REF_VISUAL_ANCHOR_CORE,
    _build_h3_video_prompt_rules,
    _clean_model_output,
    _ref_spec,
)
from jeekvision.core.vram import (
    MAX_RECOMMENDED_WINDOW_FRAMES,
    _segment_target_seconds,
    compute_safe_vram_gb,
    estimate_tela_single_pass_gb,
)
from jeekvision.core.windows import count_h3_windows, count_prompt_window_beats
from jeekvision.domains.generation.prompting import _is_audio_path, _is_video_path
from typing import Any


def recommend_long_video_beats(seconds: float, frames: int) -> int:
    """Number of non-repeating || beats so each context window stays <= ~8.7s and >= 73 frames."""
    dur = max(0.5, float(seconds or 5.0))
    if dur <= MAX_RECOMMENDED_WINDOW_FRAMES / 24.0:
        return 1
    wf = MAX_RECOMMENDED_WINDOW_FRAMES
    wo = 39
    beats = count_h3_windows(int(frames or seconds_to_h3_frames(dur)), wf, wo)
    return max(2, int(beats))


_H3_HEAD_FIELDS = ("subject_definitions", "summary", "retention_analysis")


_H3_BODY_FIELDS = ("detailed_description", "integrated_multimodal_description")


_H3_TAIL_FIELDS = ("overall_soundscape", "non_diegetic_music")


_H3_ALL_FIELDS = _H3_HEAD_FIELDS + _H3_BODY_FIELDS + _H3_TAIL_FIELDS


_H3_FIELD_HEAD_RE = re.compile(r"^\s*(" + "|".join(_H3_ALL_FIELDS) + r")\s*:\s*", re.I)


def _split_h3_sections(text: str) -> dict[str, str] | None:
    """Split a six-section prompt into {field: 'field:\\ncontent'}; None when no known field exists.

    Keeps the full field label with its content so each '||' beat can carry a complete block.
    """
    lines = (text or "").splitlines()
    marks: list[tuple[int, str, str]] = []
    for i, line in enumerate(lines):
        m = _H3_FIELD_HEAD_RE.match(line)
        if not m:
            continue
        field = m.group(1).lower()
        inline = line[m.end():].strip()
        marks.append((i, field, inline))
    if not marks:
        return None
    sections: dict[str, str] = {}
    for j, (start, field, inline) in enumerate(marks):
        end = marks[j + 1][0] if j + 1 < len(marks) else len(lines)
        body_lines = ([inline] if inline else []) + [ln for ln in lines[start + 1:end]]
        sections[field] = "\n".join([f"{field}:"] + body_lines).strip()
    preamble = "\n".join(lines[:marks[0][0]]).strip()
    if preamble:
        sections["_preamble"] = preamble
    return sections


def _h3_global_blocks(sections: dict[str, str]) -> tuple[str, str]:
    """Return (identity/head block, audio/tail block) from parsed six-section fields."""
    head = "\n\n".join(sections[f] for f in ("_preamble",) + _H3_HEAD_FIELDS if sections.get(f))
    tail = "\n\n".join(sections[f] for f in _H3_TAIL_FIELDS if sections.get(f))
    return head, tail


def _ensure_beats_carry_sections(final_prompt: str, original: str) -> str:
    """Guarantee every '||' beat keeps the original identity + audio sections.

    LLM output is untrusted: it may drop the soundscape from early beats. Re-attach any
    missing global block per beat so each context window receives complete semantics.
    """
    secs = _split_h3_sections(original)
    if not secs:
        return final_prompt
    head, tail = _h3_global_blocks(secs)
    beats = [b.strip() for b in (final_prompt or "").split("||")]
    if len(beats) < 2 or (not head and not tail):
        return final_prompt
    fixed: list[str] = []
    for beat in beats:
        if not beat:
            continue
        low = beat.lower()
        has_head = any(f in low for f in _H3_HEAD_FIELDS)
        has_tail = any(f in low for f in _H3_TAIL_FIELDS)
        parts = []
        if head and not has_head:
            parts.append(head)
        parts.append(beat)
        if tail and not has_tail:
            parts.append(tail)
        fixed.append("\n\n".join(parts))
    return " || ".join(fixed)


_SHOT_HEAD_RE = re.compile(r"^\s*\[Shot\s*\d+\][^\n]*", re.IGNORECASE | re.MULTILINE)


def _dedupe_beat_prompt(final_prompt: str, original: str, beats: int) -> str:
    """Rebuild orchestrated beats deterministically from the ORIGINAL prompt (authoritative).

    LLM beat orchestrators are untrusted. In the reported 15s run the LLM emitted 5
    '[Shot N]' blocks, repeated the full identity block 5 times, restarted shot numbering
    (1/2/1/2/1), invented conflicting timestamps, and DROPPED all 5 verbatim <d> lines —
    which then triggered the NON-VOCAL guard and produced gibberish speech, near-identical
    windows and a broken timeline.

    Rather than parse the mangled LLM output, rebuild every beat from the original:
      - one identity head + one audio tail per beat (verbatim from ORIGINAL, never repeated);
      - the visual body split into `beats` contiguous chunks in ORIGINAL order, so every
        <d>...</d> line survives exactly once and no segment replays an earlier one;
      - synthetic '[Beat i]' labels replace invented shot numbers/timestamps, so no two
        windows claim the same cut. The engine owns each window's own time base.
    """
    secs = _split_h3_sections(original)
    if not secs:
        return final_prompt
    head, tail = _h3_global_blocks(secs)
    orig_body = "\n\n".join(secs[f] for f in _H3_BODY_FIELDS if secs.get(f)).strip()
    if not orig_body:
        return final_prompt

    # Split the ORIGINAL body into `beats` contiguous chunks. Prefer the timeline markers
    # ('X.XX–Y.YY s | ...') the H3 writer already emits: they are the true plot segments, so
    # splitting there keeps each window's story proportional to its slice of the timeline.
    # Setup paragraphs (shot header, lens, lighting) ride along with the first plot segment.
    paras = [p.strip() for p in re.split(r"\n\s*\n", orig_body) if p.strip()]
    time_re = re.compile(r"^\s*\d+(?:\.\d+)?\s*[–\-]\s*\d+(?:\.\d+)?\s*s\b", re.I)
    timed_idx = [i for i, p in enumerate(paras) if time_re.match(p)]

    chunks: list[str] = []
    if len(timed_idx) >= beats:
        # Group consecutive timeline markers into `beats` buckets; keep any leading
        # setup paragraphs with the first bucket so identity/framing stays intact.
        markers = timed_idx
        bucket_edges = [markers[min(len(markers) - 1, int((b + 1) * len(markers) / beats) - 1)] for b in range(beats)]
        start = 0
        prev_edge = -1
        for b in range(beats):
            edge = bucket_edges[b]
            lo = start
            hi = edge + 1
            if b < beats - 1:
                # do not let two buckets end at the same marker
                hi = max(hi, lo + 1)
            chunk = "\n\n".join(paras[lo:hi])
            chunks.append(chunk)
            start = hi
        # anything after the last marker edge goes to the last bucket
        if start < len(paras):
            chunks[-1] = "\n\n".join([chunks[-1], "\n\n".join(paras[start:])]).strip()
    else:
        # No usable timeline markers: fall back to paragraph-count, then sentence split.
        if len(paras) < beats:
            paras = [s.strip() for s in re.split(r"(?<=[。！？.!?；;])\s+", orig_body) if s.strip()]
        if len(paras) < beats:
            return final_prompt
        per = max(1, math.ceil(len(paras) / beats))
        chunks = ["\n\n".join(paras[i * per:(i + 1) * per]) for i in range(beats)]
    if len(chunks) != beats or not all(c.strip() for c in chunks):
        return final_prompt

    rebuilt: list[str] = []
    for i, chunk in enumerate(chunks):
        # Drop any original '[Shot N] ...' header line; '[Beat i]' replaces it globally.
        clean = _SHOT_HEAD_RE.sub("", chunk).strip()
        body_block = f"[Beat {i + 1}] " + " ".join(clean.split()) if clean else ""
        parts = [p for p in (head, body_block, tail) if p]
        rebuilt.append("\n\n".join(parts))
    return " || ".join(rebuilt)


def _rule_split_beats(text: str, beats: int) -> str:
    """Deterministic fallback: split only the visual body; every beat keeps identity + audio blocks."""
    secs = _split_h3_sections(text)
    if secs and any(secs.get(f) for f in _H3_BODY_FIELDS):
        head, tail = _h3_global_blocks(secs)
        body = "\n\n".join(secs[f] for f in _H3_BODY_FIELDS if secs.get(f))
        source = body
    else:
        head = tail = ""
        source = text
    parts = [s.strip() for s in re.split(r"(?<=[。！？.!?；;])\s*|\n+", source) if s.strip()]
    if len(parts) < beats:
        words = source.split()
        if len(words) >= beats:
            per = max(1, math.ceil(len(words) / beats))
            parts = [" ".join(words[i:i + per]) for i in range(0, len(words), per)]
    if len(parts) < beats:
        return text  # nothing safe to split; keep whole prompt rather than fabricate
    groups: list[str] = []
    per = max(1, math.ceil(len(parts) / beats))
    for i in range(beats):
        seg = parts[i * per:(i + 1) * per]
        if seg:
            body_block = f"[Beat {i + 1}] " + " ".join(seg)
            groups.append("\n\n".join(p for p in (head, body_block, tail) if p))
    return " || ".join(groups)


def _normalize_beats_count(text: str, beats: int) -> str:
    """Force a '||'-joined prompt to have EXACTLY `beats` segments (所见即所得).

    Too many beats: merge adjacent ones. Too few: split the longest beat using
    sentence/punctuation boundaries. Identity/audio blocks are preserved by
    _ensure_beats_carry_sections afterwards.
    """
    beats = max(1, int(beats or 1))
    segs = [s.strip() for s in (text or "").split("||") if s.strip()]
    if not segs:
        return text
    if len(segs) == beats:
        return " || ".join(segs)
    while len(segs) > beats:
        # merge the shortest beat into its neighbour to minimise disruption
        idx = min(range(len(segs)), key=lambda i: len(segs[i]))
        if idx == len(segs) - 1:
            segs[idx - 1] = segs[idx - 1] + " " + segs[idx]
            del segs[idx]
        else:
            segs[idx] = segs[idx] + " " + segs[idx + 1]
            del segs[idx + 1]
    while len(segs) < beats:
        # split the longest beat into exactly the number of pieces still needed
        need = beats - len(segs) + 1
        longest = max(range(len(segs)), key=lambda i: len(segs[i]))
        src = segs[longest]
        pieces = [p.strip() for p in re.split(r"(?<=[。！？.!?；;])\s*|\n+", src) if p.strip()]
        if len(pieces) < need:
            # not enough sentence boundaries: cut the text into `need` near-equal chunks
            n = max(1, len(src))
            size = max(1, math.ceil(n / need))
            pieces = [src[i:i + size].strip() for i in range(0, n, size)]
            pieces = [p for p in pieces if p]
        # trim/extend to exactly `need` pieces so the total lands on `beats`
        if len(pieces) > need:
            step = len(pieces) / need
            pieces = [" ".join(pieces[int(j * step):int((j + 1) * step)]) for j in range(need)]
        pieces = [p for p in pieces if p]
        if len(pieces) < 2:
            break  # nothing splittable; avoid infinite loop
        segs[longest:longest + 1] = pieces
    if len(segs) < beats:
        # last resort: pad with empty-labelled beats so the count is exact
        # (extremely short prompts; keeps runtime segment count == preview)
        segs += ["[Beat %d] %s" % (i + 1, segs[0][:40]) for i in range(len(segs), beats)]
    return " || ".join(segs)


def predict_auto_beats(
    *,
    prompt: str,
    seconds: float,
    frames: int,
    mp_val: float,
    ref_img_count: int,
    has_video_ref: bool,
    submode: str,
    window_mode: str,
    has_dwd: bool,
    doc: dict[str, Any],
    dit_quant: str = "",
    is_swap: bool = False,
) -> tuple[int, str]:
    """Pure decision (no LLM): would generation auto-orchestrate a single prompt into '||' beats?

    Shared by the generation worker and the config-page live preview so the timeline can
    warn about segmentation *before* the run. Returns (predicted_beats, reason); beats<=1
    means no auto-segmentation. Mirrors the exact guards/estimates in the orchestrator so
    the preview never disagrees with the executed plan.

    v0.1.7 B35: 段数按显存档位驱动 —— 低显存卡每段目标更短（保守，宁可多分），高显存卡放宽。
    不再用统一硬编码 22 秒。高精度 DiT（int8/bf16）在同档位下目标更短。
    """
    original = (prompt or "").strip()
    # 分段决策只看时长/显存/分辨率/模型，与提示词内容（是否填写、写了几个 ||）无关。
    # 空提示词同样自动分段：60 秒不写提示词让模型自由发挥，也不可能一段直出。
    if submode in ("shots", "inpaint") or window_mode != "auto" or has_dwd or (has_video_ref and not is_swap):
        return 1, ""
    dur = frames / 24.0
    vram_total = float(doc.get("vram_total_gb") or 0.0)
    safe = compute_safe_vram_gb(vram_total, float(doc.get("vram_free_gb") or 0.0))
    est = estimate_tela_single_pass_gb(mp_val, frames, ref_img_count, has_video_ref)
    target_sec, tier_label = _segment_target_seconds(vram_total, dit_quant)
    # 触发条件：仅按时长是否超过本档位每段目标。
    # v0.1.7 B36：不再用 est/safe 放大段数 —— 档位表已按显存分级，显存影响已体现在 target_sec 里；
    # 之前 est(21G)/safe(6G)≈3.4 会把 15 秒硬推到 4 段，窗口缩到 90 帧、重叠 39 帧占 43%，
    # 实际新画面比重叠还少，得不偿失。段数现在只由「时长 / 档位目标」决定，可预测、不激进。
    need_by_time = dur > target_sec
    if not need_by_time:
        vram_note = f"；整段估算 ~{est:.1f}G" if safe > 0 and est > safe else ""
        return 1, f"{tier_label}；{dur:.1f}s 未超每段 {target_sec:g}s，整段直出{vram_note}"
    # 段数：按时长 / 档位目标秒数向上取整（不叠加显存放大），并受最短段 73 帧约束。
    beats = max(2, int(math.ceil(dur / max(1.0, target_sec))))
    beats = min(beats, max(2, int(frames) // 73))
    extra = f"；整段估算 ~{est:.1f}G 超安全线 {safe:.1f}G" if safe > 0 and est > safe else ""
    reason = f"{tier_label}；{dur:.1f}s 超本档每段 {target_sec:g}s{extra} → {beats} 段"
    return beats, reason


def auto_orchestrate_video_beats(
    *,
    prompt: str,
    seconds: float,
    frames: int,
    mp_val: float,
    ref_img_count: int,
    has_video_ref: bool,
    submode: str,
    window_mode: str,
    has_dwd: bool,
    cfg: dict[str, Any],
    doc: dict[str, Any],
    forced_beats: int = 0,
    dit_quant: str = "",
) -> tuple[str, int, str]:
    """Auto-orchestrate a single user prompt into N progressive '||' beats at generation time.

    Returns (final_prompt, beat_count, note). The user's original prompt in the UI is never changed —
    only the execution copy is rewritten. Skips when the user already wrote '||', chose a fixed window
    mode, or is in shots/inpaint/DWD/multi-video mode where window beats are unsupported.

    forced_beats: 手动分段时由 worker 传入引擎实际窗口数。手动模式 window_mode!="auto"，
    predict_auto_beats 会返回 1（不编排），导致每个窗口都拿整段提示词重演同一段剧情
    （前段演完整故事、后段从结尾接着重演、对白乱序）。传入后按窗口数编排等量递进 beat，
    一个窗口一段剧情。
    """
    original = (prompt or "").strip()
    if forced_beats >= 2 and submode not in ("shots", "inpaint") and not has_dwd and not has_video_ref:
        beats = int(forced_beats)
        reason = f"手动分段 {beats} 段"
    else:
        beats, reason = predict_auto_beats(
            prompt=prompt, seconds=seconds, frames=frames, mp_val=mp_val,
            ref_img_count=ref_img_count, has_video_ref=has_video_ref,
            submode=submode, window_mode=window_mode, has_dwd=has_dwd, doc=doc,
            dit_quant=dit_quant,
        )
    if beats <= 1:
        return original, 1, reason
    # 用户提示词里的 '||' 一律屏蔽：不再让用户手写的 || 决定段数或跳过自动编排，
    # 段数只由 predict_auto_beats 按时长/显存预测的结果决定。

    if not _llm_configured(cfg):
        fallback = _ensure_beats_carry_sections(_rule_split_beats(original, beats), original)
        if fallback != original:
            # 规则兜底同样走结构净化：严格归一化到 beats 段 + 按原文时间轴重建，
            # 保证逐字台词原样保留各一次、无自造 Shot 编号、正文按时间轴递进不重演。
            fallback = _normalize_beats_count(fallback, beats)
            fallback = _dedupe_beat_prompt(fallback, original, beats)
            return fallback, count_prompt_window_beats(fallback), f"{reason}：未配置大模型，已按句读规则自动拆为 {beats} 段"
        return original, 1, ""

    rules = _build_h3_video_prompt_rules(seconds, beats, is_multiref=ref_img_count >= 2)
    sys_prompt = (
        "You are the MiniMax-H3 long-video beat orchestrator (sfumato-ai/tela). "
        "Split the user's single prompt into EXACTLY N sequential time beats joined by ' || '. "
        "Keep the SAME subject, identity, appearance, <Picture N>/<Subject N> tags and reference look unchanged — "
        "you only redistribute the timeline, never invent or alter who appears. "
        + _REF_VISUAL_ANCHOR_CORE + " " + rules + " "
        +         "If the user prompt uses labelled sections (subject_definitions / summary / retention_analysis / "
        "detailed_description or integrated_multimodal_description / overall_soundscape / non_diegetic_music), "
        "keep each beat in the SAME labelled format and repeat the identity + audio sections in EVERY beat; "
        "only the visual description advances. "
        + "CRITICAL: copy every <d>...</d> verbatim dialogue line UNCHANGED into the beat where it belongs — "
        "never drop, translate or paraphrase it. Do NOT invent extra '[Shot N]' headers or timestamps; keep the "
        "original shot structure and only move the existing visual events between beats. "
        + " Output ONLY the beat text joined by ' || ', no markdown fences, no explanation."
    )
    base_url = _llm_chat_url(str(cfg.get("llm_api_base") or ""))
    model_name = cfg.get("llm_model") or "deepseek-chat"
    disable_thinking = (
        (cfg.get("llm_provider") or "").strip().lower() == "zhipu"
        and bool(re.match(r"glm-4\.(5|6|7)", str(model_name).lower()))
    )
    try:
        resp = requests.post(
            base_url,
            headers=_llm_headers(cfg.get("llm_api_key", "")),
            json={
                "model": model_name,
                "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": original}],
                "temperature": 0.3,
                "max_tokens": 8192,
                **({"thinking": {"type": "disabled"}} if disable_thinking else {}),
            },
            # 编排只是把提示词按时间轴切成 N 段，不是出片必经步骤。网络异常时不应让用户
            # 干等 90 秒（曾导致点生成后 90 秒无任何进展、硬盘不读、子进程未启动）；
            # 20 秒足够正常模型返回，超时立即按句读规则降级，结果一致但不再长时间空转。
            timeout=20,
        )
        if resp.ok:
            out = _clean_model_output(_extract_llm_content(resp.json()))
            if out and "||" in out:
                out = _ensure_beats_carry_sections(out, original)
                # 所见即所得：LLM 可能自由输出任意段数，这里严格归一化到预测段数 beats，
                # 保证 worker 实际生成段数 == preview 时间轴显示的段数。
                out = _normalize_beats_count(out, beats)
                # 结构净化：身份/音频块原文只留一份、逐字台词保真、Shot 编号全局单调、去冲突时间戳。
                out = _dedupe_beat_prompt(out, original, beats)
                return out, beats, f"{reason}：已自动编排为 {beats} 段递进镜头（原文未改动）"
    except Exception:
        pass
    fallback = _ensure_beats_carry_sections(_rule_split_beats(original, beats), original)
    if fallback != original:
        fallback = _normalize_beats_count(fallback, beats)
        fallback = _dedupe_beat_prompt(fallback, original, beats)
        return fallback, beats, f"{reason}：大模型编排不可用，已按句读规则自动拆为 {beats} 段"
    return original, 1, ""


# ==============================================================================
# Three Generation Pipelines: Image, Video+Audio, and Character Swap
# ==============================================================================
def _normalize_shots_payload(
    raw_shots: list[dict[str, Any]], *, follow_first: bool = True, ref_size: str = "",
) -> tuple[list[dict[str, Any]], list[str]]:
    """Normalize storyboard shots to the schema tela --shots expects (tela >= 0.5.0).

    Each shot may carry its own ``ref`` (image/video/audio paths in <Picture>/<Video>/<Audio>
    order) plus first_frame/last_frame; these become the shot's per-shot references so shot 2+
    actually sees its own materials instead of relying on a single global ``--ref``.
    Common assets are the same paths prepended to every shot's ``ref`` (one material set,
    shared across shots), matching the preview/compile path.
    """
    normalized: list[dict[str, Any]] = []
    errors: list[str] = []
    first_cfg: float | None = None
    for idx, sh in enumerate(raw_shots or [], 1):
        if not isinstance(sh, dict):
            errors.append(f"第 {idx} 镜格式必须是对象。")
            continue
        prompt = str(sh.get("prompt") or "").strip()
        if not prompt:
            errors.append(f"第 {idx} 镜缺少提示词 prompt。")
            continue
        obj: dict[str, Any] = {"prompt": prompt}
        if str(sh.get("prompt_neg") or "").strip():
            obj["prompt_neg"] = str(sh.get("prompt_neg") or "").strip()
        if sh.get("frames") is not None and str(sh.get("frames")).strip():
            try:
                fval = int(sh.get("frames"))
            except (TypeError, ValueError):
                fval = 0
            if fval < 5:
                errors.append(f"第 {idx} 镜 frames 必须 >= 5。")
            else:
                obj["frames"] = fval
        else:
            try:
                sec = float(sh.get("seconds") if sh.get("seconds") is not None else 5.0)
            except (TypeError, ValueError):
                sec = 0.0
            if sec <= 0:
                errors.append(f"第 {idx} 镜时长 seconds 必须大于 0。")
            else:
                obj["seconds"] = round(sec, 3)
        if sh.get("seed") is not None and str(sh.get("seed")).strip() != "":
            try:
                obj["seed"] = int(sh.get("seed"))
            except (TypeError, ValueError):
                errors.append(f"第 {idx} 镜 seed 必须是整数。")
        if sh.get("cfg") is not None and str(sh.get("cfg")).strip() != "":
            try:
                cval = float(sh.get("cfg"))
            except (TypeError, ValueError):
                cval = 0.0
            if idx == 1:
                first_cfg = cval
            obj["cfg"] = first_cfg if (follow_first and first_cfg is not None) else cval
        elif follow_first and idx > 1 and first_cfg is not None:
            obj["cfg"] = first_cfg
        obj["chain"] = bool(sh.get("chain", True))
        if str(sh.get("first_frame") or "").strip():
            obj["first_frame"] = str(sh.get("first_frame") or "").strip()
        if str(sh.get("last_frame") or "").strip():
            obj["last_frame"] = str(sh.get("last_frame") or "").strip()
        rm = sh.get("refmod") if sh.get("refmod") is not None else sh.get("refmods")
        if isinstance(rm, (list, tuple)):
            rms = [str(x).strip() for x in rm if str(x or "").strip()]
            if rms:
                obj["refmod"] = rms
        elif str(rm or "").strip():
            obj["refmod"] = str(rm).strip()
        # Per-shot references (official tela storyboard `ref` field): image -> <Picture N>,
        # video -> <Video N>, audio -> <Audio N>. Image refs get the same size cap as the
        # global path so identity detail is preserved; video/audio refs stay as bare paths.
        raw_ref = sh.get("ref")
        if isinstance(raw_ref, str):
            raw_ref = [raw_ref]
        if isinstance(raw_ref, (list, tuple)):
            shot_refs: list[str] = []
            for ref_item in raw_ref:
                rp = str(ref_item or "").strip()
                if not rp:
                    continue
                if _is_video_path(rp) or _is_audio_path(rp):
                    shot_refs.append(rp)
                else:
                    shot_refs.append(_ref_spec(rp, ref_size) if ref_size else rp)
            if shot_refs:
                obj["ref"] = shot_refs
        normalized.append(obj)
    return normalized, errors
