# -*- coding: utf-8 -*-
"""模型选项解析：LoRA 家族/角色推断、自动 checkpoint/lora 选择、pins/knots 校验。

编译器与 worker 共用的模型参数判定层。"""
from __future__ import annotations

import re
from typing import Any

from jeekvision.core.engine import engine_supports
from jeekvision.core.modelscan import _scan_all_model_dirs, abs_model_path


PIKA_6STEP_KNOTS = "1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0"
CZX_15STEP_KNOTS = "1,0.99,0.975,0.95,0.915,0.87,0.81,0.735,0.645,0.545,0.435,0.325,0.22,0.13,0.055,0"
VIGGLE_SWAP_KNOTS = "1.0,0.990476,0.965243,0.923077,0.8,0.631579,0.0"
VIGGLE_EDIT_KNOTS = "1.0,0.983607,0.96,0.923077,0.857143,0.705882,0.0"


def infer_ckpt_precision(ckpt: str) -> str:
    low = (ckpt or "").lower()
    if "nvfp4" in low:
        return "nvfp4"
    if "int4" in low or "w4a4" in low or "w4a8" in low:
        return "int4"
    if "bf16" in low:
        return "bf16"
    return "int8"


def infer_ckpt_role(ckpt: str) -> str:
    low = (ckpt or "").lower()
    if "ideogram" in low:
        return "ideogram"  # *0.5.24 Ideogram 4.6 底座：独立路线，不走 H3 采样自检
    if "viggle" in low or "remake" in low:
        return "remake_edit" if "edit" in low else "remake_swap"
    if "image" in low:
        return "image"
    if "ref2va" in low or "ref2v" in low or "singularity" in low or "omniref" in low:
        return "ref2va"
    return "fl2va"


PIN_SKIP_TOKENS = {"none", "off", "-", "x"}


def parse_and_validate_pins(raw_pins: str) -> tuple[list[int], str]:
    """Parses `--pins` CSV into frame indices; -1 marks a reference that stays unpinned."""
    cleaned = (raw_pins or "").strip()
    if not cleaned or cleaned.lower() == "off":
        return [], ""
    parts = [p.strip() for p in re.split(r"[\s,，]+", cleaned) if p.strip()]
    vals: list[int] = []
    seen: set[int] = set()
    for p in parts:
        if p.lower() in PIN_SKIP_TOKENS:
            vals.append(-1)
            continue
        if not re.fullmatch(r"\d+", p):
            return [], f"关键帧号 (--pins) 必须为非负整数或 none（例如 none,0,12），发现无效项：{p}"
        n = int(p)
        if n in seen:
            return [], f"关键帧号 (--pins) 包含重复帧号：{n}"
        seen.add(n)
        vals.append(n)
    return vals, ""


def pins_list_to_csv(vals: list[int]) -> str:
    """Round-trips the parsed list back to tela's `--pins` value."""
    return ",".join("none" if v < 0 else str(v) for v in vals)


def infer_lora_family(lora: str) -> str:
    low = (lora or "").strip().lower()
    if low in ("", "none", "auto"):
        return low or "none"
    if "codecopsd" in low:
        return "codecopsd"
    if "dwd" in low or "pi_h3" in low:
        return "dwd"
    if "fl2v_turbo_8step" in low or "lightx2v" in low:
        return "lightx2v"
    if "pika" in low:
        return "pika_8step" if "8step" in low else "pika"
    return "style"


_ACCEL_LORA_FAMILIES = {"lightx2v", "pika", "pika_8step"}

_DISTILL_LORA_TOKENS = ("4step", "4_step", "8step", "8_step")


def is_accel_lora(name: str) -> bool:
    """Only distilled/acceleration LoRAs may be auto-selected; style LoRAs are never auto-attached."""
    return infer_lora_family(name) in _ACCEL_LORA_FAMILIES


def is_distill_accel_lora(name: str) -> bool:
    """True for any distilled/acceleration LoRA, including fl2v/ref2v turbo 4step.

    Unlike ``infer_lora_family`` (which drives sampler/step inference and must keep
    the 4step→4-step semantic), this is a permissive detector used only by guardrails:
    a 4step turbo must never be attached to the native H3-Image base.
    """
    low = (name or "").strip().lower()
    if low in ("", "none", "auto"):
        return False
    if infer_lora_family(low) in _ACCEL_LORA_FAMILIES:
        return True
    if any(t in low for t in _DISTILL_LORA_TOKENS):
        return True
    # turbo + H3 加速上下文（fl2v/ref2v/anyflow/h3），排除 Z-Image-Turbo 之类风格 LoRA。
    return "turbo" in low and any(x in low for x in ("h3", "fl2v", "ref2v", "anyflow"))


def infer_lora_role(lora: str) -> str:
    low = (lora or "").strip().lower()
    if low in ("", "none", "auto"):
        return "any"
    if "codecopsd" in low:
        return "codecopsd"
    if "dwd" in low or "pi_h3" in low:
        return "dwd_adapter"
    if "fl2v" in low:
        return "fl2va"
    if "ref2v" in low:
        return "ref2va"
    return "any"

def validate_knots_csv(raw_knots: str) -> str:
    """Validates strictly decreasing sigma knots in [0.0, 1.0] with >= 2 points."""
    cleaned = (raw_knots or "").strip()
    if not cleaned:
        return ""
    parts = [p.strip() for p in re.split(r"[\s,，]+", cleaned) if p.strip()]
    if len(parts) < 2:
        raise RuntimeError("手动 Sigmas (--knots) 至少需要 2 个递减数值（例如 1.0, 0.5, 0.0）。")
    vals: list[float] = []
    for p in parts:
        try:
            v = float(p)
        except ValueError as exc:
            raise RuntimeError(f"手动 Sigmas 包含无效数字：{p}") from exc
        if v < 0.0 or v > 1.0:
            raise RuntimeError(f"手动 Sigmas 数值必须在 [0, 1] 范围内，发现越界值：{v}")
        if vals and v >= vals[-1]:
            raise RuntimeError(f"手动 Sigmas 必须严格递减（{vals[-1]} 之后不能出现 {v}）。")
        vals.append(v)
    return ",".join(f"{v:g}" for v in vals)

def _accel_lora_speed_rank(name: str) -> int:
    """0=4步最快，1=Pika 6步，2=8步/LightX2V，3=其它加速 LoRA。"""
    low = (name or "").lower()
    if "4step" in low or "4_step" in low:
        return 0
    fam = infer_lora_family(low)
    if fam == "pika":
        return 1
    if "8step" in low or "8_step" in low or fam in ("lightx2v", "pika_8step"):
        return 2
    return 3


def pick_fastest_accel_lora(loras: list[dict[str, Any]], ckpt_name: str = "", prefer_role: str = "", prefer_steps: int = 0) -> str:
    """按已安装加速 LoRA 从最快到最慢逐级降级：4步 → 6步 → 8步，一个都没装则返回空串。

    prefer_steps 指定步数偏好（4/6/8，新手模式画质/速度优先用）时：
    先保证底座角色匹配，其次匹配偏好步数，最后按速度排序。
    """
    cands = []
    for l in (loras or []):
        fn = str(l.get("filename") or "").strip()
        if not fn or not is_distill_accel_lora(fn):
            continue
        if infer_lora_role(fn) in ("codecopsd", "dwd_adapter"):
            continue  # 码流适配器与 DWD 适配器不是步数加速 LoRA
        cands.append(fn)
    if not cands:
        return ""
    want = infer_ckpt_role(ckpt_name) or prefer_role or ""
    step_pref = int(prefer_steps or 0)

    def _step_hit(fn: str) -> bool:
        r = _accel_lora_speed_rank(fn)
        return (step_pref == 4 and r == 0) or (step_pref == 6 and r == 1) or (step_pref == 8 and r == 2)

    if step_pref in (4, 6, 8):
        return sorted(
            cands,
            key=lambda fn: (
                0 if (want and infer_lora_role(fn) == want) else 1,
                0 if _step_hit(fn) else 1,
                _accel_lora_speed_rank(fn),
                fn.lower(),
            ),
        )[0]
    return sorted(
        cands,
        key=lambda fn: (_accel_lora_speed_rank(fn), 0 if (want and infer_lora_role(fn) == want) else 1, fn.lower()),
    )[0]


def resolve_auto_checkpoint_and_lora(
    models_dir: str,
    requested_ckpt: str,
    requested_lora: str,
    prefer_role: str,  # "ref2va" | "fl2va" | "image"
    gpu_cc: int = 0,
    *,
    prefer_precision: str = "",
    allow_missing_for_preview: bool = False,
    auto_accel_ladder: bool = False,
    force_accel: bool = False,
    prefer_lora_steps: int = 0,
) -> tuple[str, str]:
    """Resolves 'auto' checkpoint/LoRA while 100% respecting any explicit user selection."""
    scan = _scan_all_model_dirs(models_dir, gpu_cc=gpu_cc)
    dits = scan.get("available_dit", [])
    loras = scan.get("available_loras", [])

    def _pick_dit(role: str) -> str:
        cands = [d for d in dits if d["role"] == role]
        # 列表按「未剪枝优先」展示，但自动选模仍优先剪枝版并按既有精度优先级挑，结果不受展示排序影响。
        pruned = [d for d in cands if not d.get("unpruned")] or cands
        if prefer_precision:
            p_hit = next((d["filename"] for d in pruned if d.get("precision") == prefer_precision), "")
            if not p_hit:
                p_hit = next((d["filename"] for d in cands if d.get("precision") == prefer_precision), "")
            if p_hit:
                return p_hit
        prec_order = ({"nvfp4": 0, "int4": 1, "int8": 2, "bf16": 3, "w4a8": 8}
                      if gpu_cc >= 120 else {"int4": 0, "int8": 1, "bf16": 2, "nvfp4": 9, "w4a8": 8})
        ordered = sorted(pruned, key=lambda d: (prec_order.get(d.get("precision"), 9), d["filename"].lower()))
        return ordered[0]["filename"] if ordered else ""

    if not requested_ckpt or requested_ckpt == "auto":
        if prefer_role == "fl2va":
            picked = _pick_dit("fl2va") or _pick_dit("ref2va")
        elif prefer_role == "ref2va":
            picked = _pick_dit("ref2va") or _pick_dit("fl2va")
        elif prefer_role == "remake_swap":
            picked = _pick_dit("remake_swap")
        elif prefer_role == "remake_edit":
            picked = _pick_dit("remake_edit")
        else:
            picked = _pick_dit("image") or _pick_dit("ref2va") or _pick_dit("fl2va") or (dits[0]["filename"] if dits else "")
        final_ckpt = picked
    else:
        final_ckpt = requested_ckpt

    if not final_ckpt:
        if allow_missing_for_preview:
            fallback_map = {
                "fl2va": "minimax-h3-fl2va-nvfp4.safetensors" if gpu_cc >= 120 else "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
                "ref2va": "minimax-h3-ref2va-nvfp4.safetensors" if gpu_cc >= 120 else "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
                "remake_swap": "viggle_remake_swap_pruned_int8_convrot.safetensors",
                "remake_edit": "viggle_remake_edit_pruned_int8_convrot.safetensors",
                "image": "minimax-h3-image-nvfp4.safetensors" if gpu_cc >= 120 else "minimax-h3-image-int4.safetensors",
            }
            final_ckpt = fallback_map.get(prefer_role, fallback_map["fl2va"])
        elif prefer_role in ("remake_swap", "remake_edit"):
            need_name = "viggle_remake_edit_pruned_int8_convrot.safetensors" if prefer_role == "remake_edit" else "viggle_remake_swap_pruned_int8_convrot.safetensors"
            raise RuntimeError(f"未检测到 Viggle Remake 底座 ({need_name})，请先在顶部『模型管理』下载 Viggle Remake 模型。")
        else:
            raise RuntimeError("未检测到可用的 MiniMax-H3 主模型，请先在顶部『模型管理』下载或关联 ComfyUI 目录。")

    # 用户明确指定了底座时不再自动叠加加速 LoRA；只有底座仍是 auto（自动匹配最佳底座）才做自动匹配。
    ckpt_explicit = bool((requested_ckpt or "").strip()) and requested_ckpt != "auto"
    lora_auto = (not (requested_lora or "").strip()) or (requested_lora or "").strip() == "auto"
    if ckpt_explicit and lora_auto:
        return final_ckpt, "none"

    req_lora = (requested_lora or "auto").strip()
    if req_lora == "auto_lightx2v":
        matched = next((l["filename"] for l in loras if "fl2v_turbo_8step" in l["filename"].lower()), "")
        if not matched:
            matched = next((l["filename"] for l in loras if l["role"] == "fl2va" and is_accel_lora(l["filename"])), "")
        final_lora = matched or "none"
    elif req_lora == "auto_pika":
        role_want = "fl2va" if "fl2va" in final_ckpt.lower() else "ref2va"
        matched = next(
            (l["filename"] for l in loras if "pika" in l["filename"].lower() and l["role"] == role_want),
            "",
        )
        if not matched:
            matched = next((l["filename"] for l in loras if l["role"] == role_want and is_accel_lora(l["filename"])), "")
        final_lora = matched or "none"
    elif not req_lora or req_lora == "auto":
        ckpt_low = final_ckpt.lower()
        if "image" in ckpt_low:
            final_lora = "none"
        elif prefer_lora_steps in (4, 6, 8) and "image" not in ckpt_low:
            # 新手模式画质/速度优先：按指定步数挑加速 LoRA（角色匹配优先，其次步数）。
            final_lora = pick_fastest_accel_lora(loras, final_ckpt, prefer_role, prefer_steps=int(prefer_lora_steps)) or "none"
        elif auto_accel_ladder:
            # 仅数字人自动选模启用速度阶梯：按已安装加速 LoRA 从 4 步 → 6 步 → 8 步逐级降级，
            # 同档优先匹配底座角色；一个都没装时返回 none，由前端/日志给出提示。
            final_lora = pick_fastest_accel_lora(loras, final_ckpt, prefer_role) or "none"
        elif "fl2va" in ckpt_low:
            matched = next((l["filename"] for l in loras if "fl2v_turbo_8step" in l["filename"].lower()), "")
            if not matched:
                matched = next((l["filename"] for l in loras if l["role"] == "fl2va" and is_accel_lora(l["filename"])), "")
            final_lora = matched or "none"
        else:
            if prefer_role == "fl2va":
                final_lora = "none"
            else:
                matched = next((l["filename"] for l in loras if l["role"] == "ref2va" and is_accel_lora(l["filename"])), "")
                final_lora = matched or "none"
        # 新手模式兜底：跨角色自动选底座（如 16G+ 的 int8 Ref2VA 被 FL2VA 复用）时，
        # 原逻辑会返回 none 导致 25 步整段直出；强制从已安装加速 LoRA 中按角色优先级挑选。
        if force_accel and final_lora == "none" and "image" not in ckpt_low:
            final_lora = pick_fastest_accel_lora(loras, final_ckpt, prefer_role) or "none"
    else:
        final_lora = req_lora

    return final_ckpt, final_lora


def resolve_dwd_adapter(models_dir: str, requested_dwd: str, gpu_cc: int = 0) -> str:
    raw = (requested_dwd or "").strip()
    if not raw or raw.lower() == "none":
        return ""
    if raw.lower() == "auto_pih3":
        scan = _scan_all_model_dirs(models_dir, gpu_cc=gpu_cc)
        dwds = scan.get("available_dwd_adapters", [])
        return dwds[0]["filename"] if dwds else ""
    return raw


def _normalize_lora_gate(sigma_range: str = "", blocks_spec: str = "") -> tuple[str, str]:
    """0.6.3 LoRA 门控归一化：:sigma=<lo>..<hi>（闭区间 [0,1]）与 :blocks=<spec>（如 0..41 / 0,5..12）。
    非法或空字符串返回空串，保证老请求零影响。"""
    s = (sigma_range or "").strip().lower().replace("：", ":")
    if s.startswith(":sigma="):
        s = s[7:]
    elif s.startswith("sigma="):
        s = s[6:]
    sigma = ""
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*\.\.\s*(\d+(?:\.\d+)?)", s)
    if m:
        lo, hi = float(m.group(1)), float(m.group(2))
        if 0.0 <= lo <= hi <= 1.0:
            sigma = f":sigma={lo:g}..{hi:g}"
    b = (blocks_spec or "").strip().lower().replace("：", ":")
    if b.startswith(":blocks="):
        b = b[8:]
    elif b.startswith("blocks="):
        b = b[7:]
    b = b.replace(" ", "")
    blocks = ""
    if re.fullmatch(r"\d+(?:\.\.\d+)?(?:,\d+(?:\.\.\d+)?)*", b):
        blocks = f":blocks={b}"
    return sigma, blocks


def _format_lora_spec(
    lora_file: str, strength: float, lora_mode: str, is_lowbit_ckpt: bool,
    sigma_range: str = "", blocks_spec: str = "",
) -> str:
    s = max(0.0, min(2.0, float(strength if strength is not None else 1.0)))
    mode = (lora_mode or "auto").strip().lower()
    # Hard engine rule (tela.dll): pre-quantized NVFP4/INT4 checkpoints NEVER support :fold
    if is_lowbit_ckpt:
        mode = "branch"
    sigma, blocks = _normalize_lora_gate(sigma_range, blocks_spec) if engine_supports("lora_gating") else ("", "")
    # 官方 0.6.3 约束：:sigma= 仅 :branch；:blocks= 仅 :fold/:branch（:ref 不支持）。
    if sigma and mode == "ref":
        sigma = ""
    if sigma:
        mode = "branch"
    if blocks and mode == "ref":
        blocks = ""
    base = f"{lora_file}:{s:g}:{mode}" if mode in ("branch", "fold", "ref") else f"{lora_file}:{s:g}"
    return f"{base}{sigma}{blocks}"


def _append_extra_loras(
    cmd: list[str], req: Any, is_lowbit_ckpt: bool, cfg: dict[str, Any] | None = None, limit: int = 6
) -> None:
    """Append stacked LoRAs beyond the built-in primary/secondary slots.

    tela's --lora flag is repeatable. Existing `lora`/`lora2` fields stay intact
    for backward compatibility; `loras` carries the full ordered stack.
    Stacked LoRAs may live in any attached model dir, so resolve each to an
    absolute path via abs_model_path before building the spec.
    """
    extra = getattr(req, "loras", None) or []
    if not isinstance(extra, list):
        return
    mode = getattr(req, "lora_mode", "auto")
    added = 0
    primary = str(getattr(req, "lora", "") or "").strip().lower()
    secondary = str(getattr(req, "lora2", "") or "").strip().lower()
    cfg = cfg or {}
    for item in extra[:limit]:
        if not isinstance(item, dict):
            continue
        fname = str(item.get("file") or item.get("filename") or "").strip()
        low = fname.lower()
        if not fname or low in ("none", "auto", "") or low in (primary, secondary):
            continue
        if infer_lora_family(fname) in ("codecopsd", "dwd"):
            continue
        resolved = abs_model_path(fname, cfg, "loras")
        spec = _format_lora_spec(resolved, float(item.get("strength", 1.0) or 1.0), mode, is_lowbit_ckpt)
        cmd.extend(["--lora", spec])
        added += 1
    return None

def resolve_effective_sampler_steps(
    cmd: list[str],
    *,
    lora: str = "",
    is_remake: bool = False,
    remake_mode: str = "",
) -> dict[str, Any]:
    """Report the sampler and step count the engine will actually run.

    The command is the single source of truth: auto sampling may be resolved into
    explicit --sampler/--steps/--knots, or left out entirely when the engine owns
    the default. In the latter case we mirror the inference rules used when the
    command was built, so the task panel never shows a bare "auto/随模型".
    """
    sampler = ""
    steps = 0
    source = "cmd"
    knots_steps = 0
    for i, tok in enumerate(cmd):
        if tok == "--sampler" and i + 1 < len(cmd):
            sampler = str(cmd[i + 1]).strip()
        elif tok == "--steps" and i + 1 < len(cmd):
            try:
                steps = int(cmd[i + 1])
            except (ValueError, TypeError):
                pass
        elif tok == "--knots" and i + 1 < len(cmd):
            vals = [v for v in str(cmd[i + 1]).split(",") if v.strip()]
            knots_steps = max(0, len(vals) - 1)
    if knots_steps:
        steps = knots_steps
    if not sampler or not steps:
        source = "engine"
        low = (lora or "").strip().lower()
        fam = infer_lora_family(lora)
        if is_remake:
            sampler = sampler or "euler"
        elif fam == "dwd":
            sampler = sampler or "piflow"; steps = steps or 4
        elif fam == "pika" or fam == "pika_8step":
            sampler = sampler or "lcm"
            steps = steps or (8 if fam == "pika_8step" else 6)
        elif fam == "lightx2v":
            sampler = sampler or "euler"; steps = steps or 8
        elif "4step" in low or "4_step" in low:
            steps = steps or 4
        elif low in ("", "none", "auto"):
            steps = steps or 25
    label_sampler = (sampler or "引擎默认").upper() if sampler else "引擎默认"
    label_steps = f"{steps} 步" if steps else "引擎默认"
    if steps and source == "engine":
        label_steps += "（自动）"
    return {
        "sampler": sampler,
        "steps": steps,
        "sampler_label": label_sampler,
        "steps_label": label_steps,
        "source": source,
    }
