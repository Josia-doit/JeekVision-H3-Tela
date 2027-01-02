# -*- coding: utf-8 -*-
"""运行日志：参数快照、运行横幅、敏感信息脱敏、系统画像与来源页标签。

TaskManager 与 workers 共用的日志落盘层。"""
from __future__ import annotations

import datetime, json, os, platform, sys
from jeekvision.core import state
from jeekvision.core.media import _image_size_from_header, probe_media_file
from jeekvision.core.state import APP_VERSION, LOG_DIR, ROOT_DIR, RUN_LOG_DIR
from jeekvision.core.vram import _mp_cap_for_repeat
from jeekvision import sysmon
from pathlib import Path
from pydantic import BaseModel
from typing import Any


DEBUG_LOG_FILE = LOG_DIR / "latest_debug.log"


_LOG_SECRET_KEYS = {
    "api_key", "apikey", "plato_key", "token", "access_token", "secret",
    "password", "llm_api_key", "authorization", "credential", "private_key",
}


def _ensure_run_log_dir() -> None:
    try:
        RUN_LOG_DIR.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass


def _redact_log_value(key: str, value: Any) -> Any:
    """Mask secrets in parameter snapshots so logs can be shared safely."""
    if str(key).lower() in _LOG_SECRET_KEYS:
        if value in (None, "", 0, False):
            return value
        return "***"
    return value


def _serialize_log_params(obj: Any, _depth: int = 0) -> Any:
    """Recursively turn request/cfg/doctor objects into JSON-safe, redacted values."""
    if _depth > 6:
        return "<max depth>"
    if isinstance(obj, BaseModel):
        obj = obj.model_dump()
    if isinstance(obj, dict):
        # 提示词强化 / LLM 相关配置（llm_*）与本次生成无关，且会把一长串缓存模型名、
        # api base、system prompt 等写进每次运行日志造成污染，统一不落入参数快照。
        return {
            str(k): _redact_log_value(k, _serialize_log_params(v, _depth + 1))
            for k, v in obj.items()
            if not str(k).lower().startswith("llm_")
        }
    if isinstance(obj, (list, tuple, set)):
        return [_serialize_log_params(v, _depth + 1) for v in obj]
    if isinstance(obj, (str, int, float, bool)) or obj is None:
        return obj
    if isinstance(obj, Path):
        return str(obj)
    return str(obj)


def _reference_diagnostics(req: Any) -> dict[str, Any]:
    """记录每张参考图的原始像素/文件体积与实际下发给 tela 的分辨率，便于定位身份细节在哪一步丢失。"""
    if req is None or not hasattr(req, "model_dump"):
        return {}
    try:
        d = req.model_dump()
    except Exception:
        return {}
    # 图像生成 / 视频生成 / 人物替换 三条链路的参考图字段
    paths: list[str] = []
    for key in ("ref_images", "ref_items", "ref_image", "extra_ref_images"):
        val = d.get(key)
        if isinstance(val, str):
            if val.strip():
                paths.append(val.strip())
        elif isinstance(val, (list, tuple)):
            paths += [str(x).strip() for x in val if str(x).strip()]
    # 去重保序；音频/视频参考不做像素缩放诊断
    seen: set[str] = set()
    paths = [p for p in paths if not (p in seen or seen.add(p))]
    img_paths = [p for p in paths if Path(p).suffix.lower() in (".png", ".jpg", ".jpeg", ".webp")]
    cap = _mp_cap_for_repeat(str(len(img_paths)), d.get("ref_size", "auto"))
    try:
        cap_mp = float(str(cap).lower().replace("mp", ""))
    except ValueError:
        cap_mp = float("inf")  # none=原图：不缩放，k 计算会取到 1.0
    items: list[dict[str, Any]] = []
    for p in paths:
        fp = Path(p)
        entry: dict[str, Any] = {
            "name": fp.name,
            "kind": "image" if fp.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp") else "audio/video",
            "bytes": fp.stat().st_size if fp.is_file() else None,
        }
        if entry["kind"] == "image" and fp.is_file():
            meta = probe_media_file(fp)
            w, h = int(meta.get("width") or 0), int(meta.get("height") or 0)
            if not (w and h):
                w, h = _image_size_from_header(fp)
            entry["width"] = w
            entry["height"] = h
            entry["orig_mp"] = round(w * h / 1_000_000.0, 3) if w and h else None
            entry["tela_size_suffix"] = cap
            if w and h:
                k = min(1.0, (cap_mp * 1_000_000.0 / (w * h)) ** 0.5)
                entry["tela_effective_wh"] = [max(1, round(w * k)), max(1, round(h * k))]
                entry["downscale_ratio"] = round(k, 3)
        items.append(entry)
    return {
        "image_ref_count": len(img_paths),
        "image_size_suffix": cap if img_paths else None,
        "items": items,
    }


def _collect_system_profile(doc: dict[str, Any] | None = None) -> dict[str, Any]:
    """采集用户电脑配置写入运行日志头，便于用户反馈日志时辅助推断环境问题。

    纯静态信息（系统/CPU/内存/GPU/驱动/Python），调用极轻量；GPU 优先复用 doctor
    已采集的结果，缺失时再落到 sysmon 静态查询。任何一项失败都不影响日志写入。
    """
    prof: dict[str, Any] = {
        "os": platform.platform(),
        "os_version": platform.version(),
        "cpu": sysmon.cpu_name(),
        "cpu_cores": os.cpu_count() or 0,
        "python_version": platform.python_version(),
    }
    try:
        prof["ram_total_gb"] = sysmon.memory_info().get("total_gb", 0)
    except Exception:
        prof["ram_total_gb"] = 0
    d = doc or {}
    prof["gpu"] = str(d.get("gpu_name") or "")
    prof["vram_total_gb"] = d.get("vram_total_gb", 0)
    prof["cuda_driver"] = d.get("cuda_driver_version", 0)
    prof["tela_version"] = str(d.get("tela_version") or "")
    if not prof["gpu"]:
        try:
            g = sysmon.gpu_info()
            prof["gpu"] = str(g.get("name") or "")
            prof["vram_total_gb"] = g.get("vram_total_gb", 0)
        except Exception:
            pass
    return prof


_SOURCE_PAGE_LABELS = {
    "newbie/t2v": "新手模式 · 文生视频",
    "newbie/fl2v": "新手模式 · 首尾帧生成视频",
    "newbie/ref2v": "新手模式 · 参考生视频",
    "special/swap": "其他玩法 · 人物替换",
    "special/remake": "其他玩法 · 动作迁移",
    "special/avatar": "其他玩法 · 数字人",
    "special/extend": "其他玩法 · 视频续写",
    "pro/video": "专业模式 · 视频生成",
    "pro/image": "专业模式 · 图像生成",
    "pro/swap": "专业模式 · 人物替换",
    "image": "图像生成",
    "upscale": "超分放大",
    "upscale/batch": "超分放大 · 批量",
    "latent_decode": "Latent 解码",
}


def _resolve_source_page(req: Any, task_type: str = "") -> tuple[str, str]:
    """返回 (来源页面标识, 人眼可读页面标签)；老请求或直连 API 按参数兜底推断。"""
    data: dict[str, Any] = {}
    if isinstance(req, dict):
        data = req
    elif req is not None:
        try:
            data = req.model_dump() if hasattr(req, "model_dump") else dict(vars(req))
        except Exception:
            data = {}
    tag = str(data.get("source_page") or "").strip()
    if not tag:
        pane = str(data.get("pane") or "").strip().lower()
        if pane == "extend" or str(data.get("extend") or "").strip():
            tag = "special/extend"
        elif pane in ("swap", "remake", "avatar"):
            tag = "special/" + pane
        elif task_type == "latent_decode":
            tag = "latent_decode"
        elif "inputs" in data:
            tag = "upscale/batch"
        elif "input_path" in data or "upscaler" in data:
            tag = "upscale"
        elif "role_image" in data and "guide_video" in data:
            tag = "pro/swap"
        elif "video_submode" in data or "seconds" in data or "shots" in data:
            tag = "pro/video"
        elif "megapixels" in data:
            tag = "image"
        else:
            tag = task_type or "unknown"
    return tag, _SOURCE_PAGE_LABELS.get(tag, tag)


def _write_param_snapshot(log_path: Path, task_type: str, title: str, args: tuple[Any, ...]) -> None:
    """Write a full parameter snapshot header into a per-run log file."""
    sp_tag, sp_label = _resolve_source_page(args[0] if args else None, task_type)
    header: dict[str, Any] = {
        "event": "task_start",
        "task_type": task_type,
        "title": title,
        "source_page": sp_tag,
        "source_label": sp_label,
        "started_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "app_version": APP_VERSION,
        "frontend_version": state._LAST_FRONTEND_VERSION,
        "python": sys.executable,
        "python_version": platform.python_version(),
        "workdir": str(ROOT_DIR),
    }
    # Convention: start_task(type, title, fn, req, cfg, doc, ...)
    labels = ["request", "config", "doctor", "extra_3", "extra_4"]
    for idx, arg in enumerate(args):
        label = labels[idx] if idx < len(labels) else f"extra_{idx}"
        header[label] = _serialize_log_params(arg)
    if args:
        try:
            diag = _reference_diagnostics(args[0])
            if diag:
                header["reference_diagnostics"] = diag
        except Exception:
            pass
    # 用户电脑配置随日志落盘：反馈日志时据此还原环境辅助推断。
    try:
        header["system"] = _collect_system_profile(header.get("doctor"))
    except Exception:
        pass
    header["tela_version"] = str(
        (header.get("doctor") or {}).get("tela_version")
        or (header.get("config") or {}).get("tela_version")
        or (header.get("system") or {}).get("tela_version")
        or ""
    )
    try:
        with open(log_path, "a", encoding="utf-8") as lf:
            lf.write("=== PARAMETER SNAPSHOT (JSON) ===\n")
            lf.write(json.dumps(header, ensure_ascii=False, indent=2, default=str))
            lf.write("\n=== ENGINE LOG ===\n")
    except OSError:
        pass


_RUN_PARAM_KEYS = (
    "mode", "submode", "checkpoint", "ckpt", "text_encoder", "dit_quant", "attn_quant",
    "vae_dec", "quant", "steps", "width", "height", "size", "frames", "seconds",
    "duration", "fps", "seed", "cfg", "sampler", "shift", "lora", "lora_strength",
    "audio", "crf", "pix_fmt", "spark", "window_mode", "window_frames", "window_overlap",
    "ref_size", "preview_enabled", "ram_budget", "scale", "upscale_model",
    "pane", "video_submode", "swap_engine", "duration_mode", "extend_direction",
    "latent_upscaler", "audio_mode",
)
_MODEL_BANNER_KEYS = (
    "checkpoint", "ckpt", "text_encoder", "plato_key", "lora", "lora2",
    "dwd_adapter", "latent_model", "upscaler",
)


def _format_run_banner(task_type: str, title: str, args: tuple[Any, ...]) -> list[str]:
    """人眼可读的版本/完整设备/完整模型/关键参数摘要，随运行日志落盘并推到前端日志面板。"""
    # start_task 约定 args=(req, cfg, doc, ...)：合并 cfg 与 doctor，优先拿 doctor 的完整设备字段。
    d: dict[str, Any] = {}
    for a in args[1:4]:
        if isinstance(a, dict):
            d.update(a)
    try:
        sysp = _collect_system_profile(d)
    except Exception:
        sysp = {}
    fv = state._LAST_FRONTEND_VERSION
    tela_v = str(d.get("tela_version") or sysp.get("tela_version") or "")
    sp_tag, sp_label = _resolve_source_page(args[0] if args else None, task_type)
    lines = [
        f"[页面] {sp_label} ({sp_tag})",
        f"[版本] 后端 v{APP_VERSION} | 前端 {('v' + fv) if fv else '未知'}"
        f" | Python {platform.python_version()}"
        + (f" | tela {tela_v}" if tela_v else ""),
        f"[设备] {sysp.get('os') or '?'} · "
        f"CPU {sysp.get('cpu') or '?'} ({sysp.get('cpu_cores') or 0}核) · "
        f"内存 {float(sysp.get('ram_total_gb') or 0):.1f}G · "
        f"GPU {sysp.get('gpu') or '?'} {float(sysp.get('vram_total_gb') or 0):.1f}G"
        + (f" · 驱动 {sysp.get('cuda_driver')}" if sysp.get("cuda_driver") else ""),
    ]
    req = args[0] if args else None
    data: dict[str, Any] = {}
    if isinstance(req, dict):
        data = req
    elif req is not None:
        try:
            data = req.model_dump() if hasattr(req, "model_dump") else dict(vars(req))
        except Exception:
            data = {}
    # 完整模型信息：逐项列出实际参与本次任务的模型文件，不截断，便于从日志直接还原组合。
    model_kv: list[str] = []
    for key in _MODEL_BANNER_KEYS:
        val = data.get(key)
        if val is None or val == "" or val == "auto" or isinstance(val, (dict, list)):
            continue
        model_kv.append(f"{key}={val}")
    if model_kv:
        lines.append("[模型] " + " · ".join(model_kv))
    kv: list[str] = []
    for key in _RUN_PARAM_KEYS:
        if key in _MODEL_BANNER_KEYS or key not in data:
            continue
        val = data[key]
        if val is None or val == "" or val is False or isinstance(val, (dict, list)):
            continue
        s = str(val)
        if len(s) > 60:
            s = "…" + s[-48:]
        kv.append(f"{key}={s}")
        if len(kv) >= 18:
            break
    if kv:
        lines.append("[参数] " + " · ".join(kv))
    return lines


def fmt_elapsed(sec: float) -> str:
    """Independent wall-clock duration as HH:MM:SS (whole seconds)."""
    try:
        sec = max(0.0, float(sec))
    except (TypeError, ValueError):
        return "00:00:00"
    total = int(sec)
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}"
