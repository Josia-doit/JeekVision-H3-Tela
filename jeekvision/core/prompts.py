# -*- coding: utf-8 -*-
"""提示词存储层：会话提示词、保存提示词、配方（内置+用户）、工作流路径、H3 提示词规则与参考锚。

（P2 自 app.py 迁出；原实现保持逐字不变。）"""

import datetime, json, re, requests, threading, time, uuid
from pathlib import Path
from typing import Any
from jeekvision.core import state
from jeekvision.core.state import ROOT_DIR
from jeekvision.core.media import seconds_to_h3_frames


RECIPES_FILE = ROOT_DIR / "jeekvision_recipes.json"


PROMPTS_FILE = ROOT_DIR / "jeekvision_prompts.json"


WORKFLOWS_DIR = ROOT_DIR / "workflows"


WORKFLOW_EXT = ".jv"


WORKFLOWS_DIR.mkdir(parents=True, exist_ok=True)


BUILTIN_RECIPES: list[dict[str, Any]] = [
    {
        "id": "builtin_lightx2v8",
        "name": "LightX2V 8步官方极速 (FL2VA 主力)",
        "short_name": "LightX2V 8步",
        "short_sub": "FL2VA 主力稳态",
        "builtin": True,
        "badge": "首推",
        "source": "builtin",
        "desc": "官方主推 FL2VA 加速流：8 步 Euler + Shift 6/3 + Spark 全稀疏（CFG=1.0，免手工曲线），速度与动态稳定性最均衡。",
        "params": {
            "prefer_role": "fl2va",
            "lora": "auto_lightx2v",
            "lora_strength": 1.0,
            "dwd_adapter": "",
            "sampler": "euler",
            "steps": 8,
            "cfg": 1.0,
            "shift": "6/3",
            "knots": "",
            "spark_mode": "on",
            "spark_tau": None,
            "spark_warmup": None,
            "spark_min_rows": None,
            "step_cache": "off",
            "step_cache_thresh": 0.15,
            "window_mode": "auto",
            "aspect": "16:9",
            "mp": "0.98",
            "seconds": 5,
        },
    },
    {
        "id": "builtin_pika6",
        "name": "Pika Flex 6步极速 (抽卡 / 图生)",
        "short_name": "Pika Flex 6步",
        "short_sub": "抽卡 / 图生极速",
        "builtin": True,
        "badge": "极速",
        "source": "builtin",
        "desc": "6 步 LCM 蒸馏曲线（CFG=1.0，关 TeaCache），适合快速抽分镜构图、图生视频与 Ref2VA 多参极速预览。",
        "params": {
            "prefer_role": "auto_submode",
            "lora": "auto_pika",
            "lora_strength": 1.0,
            "dwd_adapter": "",
            "sampler": "lcm",
            "steps": 0,
            "cfg": 1.0,
            "shift": "",
            "knots": "1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0",
            "spark_mode": "on",
            "spark_tau": None,
            "spark_warmup": None,
            "spark_min_rows": None,
            "step_cache": "off",
            "step_cache_thresh": 0.15,
            "window_mode": "auto",
            "aspect": "16:9",
            "mp": "0.98",
            "seconds": 5,
        },
    },
    {
        "id": "builtin_czx15",
        "name": "CZX 15步渐进流 (电影级画质)",
        "short_name": "CZX 15步",
        "short_sub": "无LoRA 电影质感",
        "builtin": True,
        "badge": "口碑",
        "source": "builtin",
        "desc": "免 LoRA 原生 FL2VA 15 步渐进 Sigma 曲线 + Spark 保护，光影与镜头质感极强；推荐 0.5MP 或搭配 NVFP4 / 自动分段。",
        "params": {
            "prefer_role": "fl2va",
            "lora": "none",
            "lora_strength": 1.0,
            "dwd_adapter": "",
            "sampler": "euler",
            "steps": 15,
            "cfg": 1.0,
            "shift": "",
            "knots": "1,0.99,0.975,0.95,0.915,0.87,0.81,0.735,0.645,0.545,0.435,0.325,0.22,0.13,0.055,0",
            "spark_mode": "on",
            "spark_tau": 1.3,
            "spark_warmup": 0.2,
            "spark_min_rows": 12288,
            "step_cache": "off",
            "step_cache_thresh": 0.15,
            "window_mode": "auto",
            "aspect": "16:9",
            "mp": "0.5",
            "seconds": 15,
        },
    },
    {
        "id": "builtin_native25_tea",
        "name": "原生 25步全质量 + TeaCache",
        "short_name": "原生 25步",
        "short_sub": "TeaCache 满血",
        "builtin": True,
        "badge": "满血",
        "source": "builtin",
        "desc": "不挂加速 LoRA 的原生 25 步 Euler + TeaCache，支持开启 CFG>1 与负向提示词（开 CFG 时需单次直出不切窗）。",
        "params": {
            "prefer_role": "fl2va",
            "lora": "none",
            "lora_strength": 1.0,
            "dwd_adapter": "",
            "sampler": "euler",
            "steps": 25,
            "cfg": 1.0,
            "shift": "",
            "knots": "",
            "spark_mode": "on",
            "spark_tau": None,
            "spark_warmup": None,
            "spark_min_rows": None,
            "step_cache": "tea",
            "step_cache_thresh": 0.15,
            "window_mode": "auto",
            "aspect": "16:9",
            "mp": "0.98",
            "seconds": 5,
        },
    },
    {
        "id": "builtin_pih3_dwd",
        "name": "pi-H3 4步 DWD (免解码秒出)",
        "short_name": "pi-H3 4步",
        "short_sub": "DWD 免解码秒出",
        "builtin": True,
        "badge": "4步",
        "source": "builtin",
        "desc": "FL2VA INT8 + pi-H3 1.5 4步 DWD + piflow，绕过 3D Video VAE 直接出片（需单次直出、禁挂其它 LoRA、仅支持 INT8 底座）。",
        "params": {
            "prefer_role": "fl2va",
            "prefer_precision": "int8",
            "lora": "none",
            "lora_strength": 1.0,
            "dwd_adapter": "auto_pih3",
            "sampler": "piflow",
            "steps": 4,
            "cfg": 1.0,
            "shift": "",
            "knots": "",
            "spark_mode": "on",
            "spark_tau": None,
            "spark_warmup": None,
            "spark_min_rows": None,
            "step_cache": "off",
            "step_cache_thresh": 0.15,
            "window_mode": "off",
            "aspect": "16:9",
            "mp": "0.98",
            "seconds": 5,
        },
    },
]


def load_user_recipes() -> list[dict[str, Any]]:
    if not RECIPES_FILE.is_file():
        return []
    try:
        data = json.loads(RECIPES_FILE.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return [r for r in data if isinstance(r, dict) and r.get("id") and r.get("name")]
    except Exception:
        pass
    return []


def save_user_recipes(recipes: list[dict[str, Any]]) -> None:
    tmp = RECIPES_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(recipes, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(RECIPES_FILE)


_SESSION_PROMPTS_LOCK = threading.Lock()


_SESSION_PROMPTS: list[dict[str, Any]] = []


_VALID_PROMPT_KINDS = ("video", "swap", "image")


_MAX_SESSION_PROMPTS_PER_KIND = 20


_MAX_SAVED_PROMPTS = 120


def _prompt_short_title(text: str, max_len: int = 34) -> str:
    first = " ".join((text or "").strip().splitlines()[0].split()) if (text or "").strip() else ""
    if len(first) <= max_len:
        return first
    return first[: max_len - 1].rstrip() + "…"


def load_saved_prompts() -> list[dict[str, Any]]:
    if not PROMPTS_FILE.is_file():
        return []
    try:
        data = json.loads(PROMPTS_FILE.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return [
                p
                for p in data
                if isinstance(p, dict)
                and p.get("id")
                and p.get("kind") in _VALID_PROMPT_KINDS
                and isinstance(p.get("text"), str)
                and p["text"].strip()
            ]
    except Exception:
        pass
    return []


def save_saved_prompts(items: list[dict[str, Any]]) -> None:
    tmp = PROMPTS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(items[:_MAX_SAVED_PROMPTS], ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(PROMPTS_FILE)


def record_session_prompt(kind: str, text: str, source: str = "") -> dict[str, Any] | None:
    k = (kind or "").strip().lower()
    cleaned = (text or "").strip()
    if k not in _VALID_PROMPT_KINDS or len(cleaned) < 2:
        return None
    now_str = datetime.datetime.now().strftime("%H:%M:%S")
    now_ts = time.monotonic()
    with _SESSION_PROMPTS_LOCK:
        # Deduplicate identical prompt for the same kind (bump to top)
        for idx, item in enumerate(_SESSION_PROMPTS):
            if item["kind"] == k and item["text"] == cleaned:
                item["time_str"] = now_str
                item["_ts"] = now_ts
                if source:
                    item["source"] = source
                _SESSION_PROMPTS.insert(0, _SESSION_PROMPTS.pop(idx))
                return {key: val for key, val in item.items() if not key.startswith("_")}
        # If the newest entry for the same kind was typed <45s ago and one is a direct edit/prefix of the other, update in-place
        for idx, item in enumerate(_SESSION_PROMPTS):
            if item["kind"] == k:
                prev = item["text"]
                if (now_ts - float(item.get("_ts") or 0.0)) < 45.0 and (
                    cleaned.startswith(prev) or prev.startswith(cleaned)
                ):
                    item["text"] = cleaned
                    item["title"] = _prompt_short_title(cleaned)
                    item["time_str"] = now_str
                    item["_ts"] = now_ts
                    if source:
                        item["source"] = source
                    _SESSION_PROMPTS.insert(0, _SESSION_PROMPTS.pop(idx))
                    return {key: val for key, val in item.items() if not key.startswith("_")}
                break
        entry: dict[str, Any] = {
            "id": f"tmp_{uuid.uuid4().hex[:10]}",
            "kind": k,
            "title": _prompt_short_title(cleaned),
            "text": cleaned,
            "source": source,
            "time_str": now_str,
            "_ts": now_ts,
        }
        _SESSION_PROMPTS.insert(0, entry)
        # Trim per kind
        kept: list[dict[str, Any]] = []
        counts: dict[str, int] = {}
        for item in _SESSION_PROMPTS:
            ik = item["kind"]
            counts[ik] = counts.get(ik, 0) + 1
            if counts[ik] <= _MAX_SESSION_PROMPTS_PER_KIND:
                kept.append(item)
        _SESSION_PROMPTS[:] = kept
        return {key: val for key, val in entry.items() if not key.startswith("_")}


def list_prompts_payload(kind: str = "") -> dict[str, list[dict[str, Any]]]:
    want = (kind or "").strip().lower()
    with _SESSION_PROMPTS_LOCK:
        temps = [
            {k: v for k, v in item.items() if not k.startswith("_")}
            for item in _SESSION_PROMPTS
            if not want or item["kind"] == want
        ]
    saved = [
        item
        for item in load_saved_prompts()
        if not want or item["kind"] == want
    ]
    return {"temp": temps, "saved": saved}


def _workflow_path(filename: str) -> Path:
    """把文件名规整为 workflows/ 下的单个 .jv 文件，防目录穿越。"""
    name = (filename or "").strip().replace("\\", "/").split("/")[-1]
    name = name[:80].strip() or "未命名工作流"
    if not name.lower().endswith(WORKFLOW_EXT):
        name += WORKFLOW_EXT
    return WORKFLOWS_DIR / name


def _clean_model_output(text: str) -> str:
    t = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S | re.I).strip()
    t = re.sub(r"^```[a-zA-Z]*\s*", "", t)
    t = re.sub(r"\s*```\s*$", "", t)
    return t.strip()


# Official MiniMax-H3 identity anchoring for every prompt-writing mode that has reference
# pictures. Bind each subject to its <Picture N> and lock face/identity/hair/clothing with the
# official fully_preserved wording so the generated person closely matches the reference.
_REF_VISUAL_ANCHOR_CORE = (
    "Identity anchoring (official MiniMax-H3 Ref2VA style): describe each subject from what is "
    "actually visible in its <Picture N> and use that picture as the identity anchor, e.g. "
    "'<Subject 1>: the person from <Picture 1>, keeping their exact face, eyes, eyebrows, nose, "
    "lips, skin tone, hairstyle, build and outfit'. Keep face, identity, hair and clothing "
    "fully_preserved from that picture so the generated person closely matches the reference "
    "likeness. Use gender-neutral wording unless the picture clearly shows a specific gender; "
    "never assume the subject is a woman or a man. When multiple <Picture N> refer to different "
    "people, bind each subject to its own picture and state which person in <Video 1> it replaces."
)


# Only the six-section Ref2VA format has these fields; shorter formats use the core rule.
_REF_VISUAL_ANCHOR_RULE = (
    _REF_VISUAL_ANCHOR_CORE
    + " In the six-section format put that anchor in subject_definitions and write "
    "'<Subject N> (throughout [Shot 1]): face, identity, hair, and clothing fully_preserved "
    "from <Picture N>' in retention_analysis."
)


def _build_h3_video_prompt_rules(seconds: float, req_beats: int, *, is_multiref: bool = False) -> str:
    """Official MiniMax-H3 (sfumato-ai/tela) prompt rules: duration pacing, [Shot N], verbatim <d> dialogue, N/A music, and strict || beat control."""
    sec_val = max(1.0, float(seconds or 5.0))
    eff_sec = seconds_to_h3_frames(sec_val) / 24.0
    body_field = "detailed_description" if is_multiref else "integrated_multimodal_description"
    if req_beats >= 2:
        beat_dur = sec_val / float(req_beats)
        window_rule = (
            f"Multi-window rule: output EXACTLY {req_beats} sequential window prompts separated by ' || ' "
            f"(~{beat_dur:.1f}s each). Each beat must be a complete self-contained prompt block continuing seamlessly "
            "from where the previous beat ended—NEVER repeat events or scenes from earlier beats. "
            "Structure rule: only the visual body advances per beat. Repeat the identity block (subject_definitions / summary / "
            "retention_analysis) and the audio block (overall_soundscape / non_diegetic_music) VERBATIM in EVERY beat; "
            "never confine the audio block to the final beat."
        )
    else:
        window_rule = (
            f"Single-pass rule: output ONE continuous prompt for the entire {sec_val:g}s video. "
            "Do NOT insert '||' separators and do NOT split the prompt into separate windows."
        )
    return (
        f"Target duration: {sec_val:g}s (actual {eff_sec:.2f}s at 24fps). Pace camera motion, physical actions, and dialogue naturally for this exact duration without repeating scenes. "
        f"Start {body_field} with '[Shot 1]' stating the visual style and opening framing (no timestamp on Shot 1). "
        f"If an intra-clip scene cut happens, write '[Shot 2] At 00:xx.xxx, the camera cuts to ...' with a strictly increasing timestamp within {eff_sec:.2f}s. "
        "Dialogue rule: assign stable speaker IDs like (S1), (S2) and format spoken lines as: (S1) says: <d>[Language] verbatim line</d> "
        "(e.g., <d>[Chinese] 报警！</d> or <d>[English] Wait!</d>). Keep spoken dialogue ONLY in its original language verbatim—"
        "NEVER translate it, NEVER append parenthetical English translations like (\"Call the police!\"), and NEVER repeat the line. "
        "No-dialogue rule: write spoken lines ONLY when the user's notes explicitly give the exact words or explicitly request dialogue; "
        "when no dialogue is supplied, emit NO <d> tags, NO (Sx) speaker IDs, and NO mention of anyone speaking, whispering, murmuring, "
        "singing, shouting or voice-over anywhere in the prompt — characters stay non-vocal and convey emotion through action and expression alone. "
        "overall_soundscape: 1–3 concise English sentences for ambient sound and physical foley only (do not repeat dialogue). "
        "non_diegetic_music: write 'N/A' UNLESS the user explicitly requests background music / BGM / score. "
        + window_rule
    )
from jeekvision.core.engine import engine_supports
from jeekvision.core.vram import _resolve_ref_size




def _ref_spec(path: str, size: str, prompt_only: bool = False) -> str:
    """生成 --ref 参数值：size=none 时下发裸路径（原图全尺寸），否则加 :<n>mp / :match / :max 后缀。
    tela 0.5.20 的 :prompt 把该参考只送提示词编码器、跳过 VAE 与 DiT 参考行。"""
    s = str(size or "").strip().lower()
    spec = path if s in ("none", "off", "raw", "original", "不缩放", "原图") else f"{path}:{size}"
    if prompt_only:
        spec += ":prompt"
    return spec


def _ref_size_cap(req: Any, default: str) -> str:
    """统一解析 ref size：0.5.20 的 ref_size_mode=match|max 覆盖 n mp 数值（仅图片）。"""
    cap = _resolve_ref_size(getattr(req, "ref_size", "auto"), default)
    mode = str(getattr(req, "ref_size_mode", "auto") or "auto").strip().lower()
    if mode in ("match", "max") and engine_supports("ref_match_max"):
        return mode
    return cap


def _ref_prompt_only(req: Any) -> bool:
    """0.5.20 :prompt 仅提示词引用；需引擎支持 prompt_ref，老引擎忽略。"""
    return bool(getattr(req, "ref_prompt_only", False)) and engine_supports("prompt_ref")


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
