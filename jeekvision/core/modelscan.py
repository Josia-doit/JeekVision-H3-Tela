# -*- coding: utf-8 -*-
"""模型扫描：多目录等价扫描与合并、模型绝对路径解析、VAE/预览解码器可用性探测。

附加目录里的模型与主目录等价可见；本模块是 model_registry 扫描结果之上的目录聚合层。"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import Any

from fastapi import HTTPException

from jeekvision.core.config import load_config
from jeekvision.core.gpuenv import _vae_files_in
from jeekvision.model_registry import MODEL_CATALOG, scan_models_directory


# ── VAE 模型可用性（视频页「VAE 模型」选择 + 生成前防呆）───────────────────────
# tela 自动解析 VAE 只认官方固定文件名（从模型根 vae/ 查找）；要指定其它文件需
# 通过隐藏 CLI 选项显式传绝对路径：render --video-vae-decode/--video-vae/--audio-vae，
# decode --video-vae-decode/--audio-vae。
OFFICIAL_VIDEO_VAE_FILES = (
    "minimax_h3_video_vae_int8_convrot.safetensors",
)
OFFICIAL_VIDEO_VAE_FP16_FILE = "minimax_h3_video_vae_fp16.safetensors"
OFFICIAL_AUDIO_VAE_FILES = (
    "minimax_h3_audio_vae_fp32.safetensors",
)


def _vae_scan_dirs(cfg: dict[str, Any] | None) -> list[str]:
    mc = cfg if isinstance(cfg, dict) else {}
    dirs: list[str] = []
    primary = str(mc.get("models_dir", "") or "").strip()
    if primary:
        dirs.append(primary)
    for raw in (mc.get("model_dirs") or []):
        text = str(raw or "").strip().strip('"')
        if text and text not in dirs:
            dirs.append(text)
    return dirs


def _installed_vae_files(cfg: dict[str, Any] | None) -> list[Path]:
    """所有已配置模型目录下 vae/ 内的 safetensors（含子目录）。"""
    out: list[Path] = []
    seen: set[str] = set()
    for base in _vae_scan_dirs(cfg):
        for p in _vae_files_in(base):
            key = str(p).lower()
            if key in seen:
                continue
            seen.add(key)
            out.append(p)
    return out


def _installed_vae_names(cfg: dict[str, Any] | None) -> set[str]:
    return {p.name.lower() for p in _installed_vae_files(cfg)}


def _is_auto_vae_choice(value: str | None) -> bool:
    v = str(value or "").strip().lower()
    return (not v) or v in ("auto", "default")


def _resolve_selected_vae(value: str | None, cfg: dict[str, Any] | None) -> tuple[str, str]:
    """解析用户选择的 VAE（文件名或绝对路径）→ (绝对路径, 原始选择)。自动/空 → ("", "")。"""
    raw = str(value or "").strip()
    if _is_auto_vae_choice(raw):
        return "", ""
    abs_p = abs_model_path(raw, cfg or {}, "vae")
    return str(abs_p or ""), raw


def _taeh3_preview_installed(cfg: dict[str, Any] | None = None) -> bool:
    """本机是否已装 TAEH3 神经预览解码器（引擎从 vae_approx/ 或 vae/ 找）。"""
    mc = cfg if isinstance(cfg, dict) else load_config()
    dirs = [str(p) for p in (mc.get("model_dirs") or [mc.get("models_dir", "")]) if str(p).strip()]
    names = ("taeh3_decoder_int8.safetensors", "taeh3.safetensors")
    for d in dirs:
        for sub in ("vae_approx", "vae"):
            for n in names:
                if (Path(d) / sub / n).is_file():
                    return True
    return False


def _scan_all_model_dirs(models_dir: str, gpu_cc: int = 0, cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    """Scan every configured model directory as one view (model dirs are equivalent).

    ``models_dir`` is the directory the caller would have used; load_config() may
    carry additional directories added by the user. If there is only one directory
    this is identical to a plain scan_models_directory call.
    """
    try:
        mc = cfg if isinstance(cfg, dict) else load_config()
    except Exception:
        mc = {}
    primary = str(models_dir or mc.get("models_dir", "") or "")
    dirs: list[str] = []
    for raw in (mc.get("model_dirs") or [primary]):
        text = str(raw or "").strip().strip('"')
        if text and text not in dirs:
            dirs.append(text)
    if len(dirs) <= 1:
        return scan_models_directory(Path(dirs[0]) if dirs else None, gpu_cc=gpu_cc)
    return _merge_model_scans(dirs, gpu_cc=gpu_cc)


def abs_model_path(filename: str, cfg: dict[str, Any], *subdirs: str) -> str:
    """Resolve a model filename to an absolute path across ALL configured dirs.

    Every directory in ``model_dirs`` (including the primary ``models_dir``) is
    equivalent from the engine's point of view: a model placed in any of them must
    be usable. tela's ``--models`` only accepts one root, but its model arguments
    (--checkpoint / --lora / --text-encoder / --image-vae / --dwd-adapter, etc.)
    accept absolute paths and mark them ``[path]``. So instead of relying on the
    single root, we hand the engine the exact file path found by scanning every
    configured directory. Returns the original value unchanged when it is already
    an absolute path, a special token (auto/none), or cannot be found, so callers
    keep their previous behavior.
    """
    value = str(filename or "").strip()
    if not value or value.lower() in ("auto", "none", "off"):
        return value
    # Already an absolute path (either separator style): trust it.
    if os.path.isabs(value) and Path(value).exists():
        return value
    primary = str(cfg.get("models_dir", "") or "")
    dirs: list[str] = []
    # model_dirs 是权威顺序；只有它为空时才回退 models_dir。
    # 不可再把 models_dir 强行插到首位：主目录里若有同名旧文件，会永远压过用户指定的附加目录。
    for raw in (cfg.get("model_dirs") or [primary]):
        text = str(raw or "").strip().strip('"')
        if text and text not in dirs:
            dirs.append(text)
    sub_dirs = tuple(subdirs or ("diffusion_models", "loras", "text_encoders", "vae", "vae_approx",
                                 "model_patches", "controlnet", "upscale_models", "latent_upscale_models",
                                 "refmods", "dials", "plato_keys"))
    # Fast path: direct child of each known category folder (standard layout).
    for base in dirs:
        for sub in sub_dirs:
            candidate = Path(base) / sub / value
            if candidate.is_file():
                return str(candidate)
    # Also try the bare directory root (covers custom/flat layouts).
    for base in dirs:
        candidate = Path(base) / value
        if candidate.is_file():
            return str(candidate)
    # Penetration: ComfyUI users often nest models in custom subfolders
    # (e.g. diffusion_models/my_collection/model.safetensors). Recurse only
    # when direct lookups missed, so the common case stays cheap. Also pick
    # up relative values such as "my_collection/model.safetensors".
    needle = Path(value).name
    for base in dirs:
        for sub in sub_dirs:
            root = Path(base) / sub
            if not root.is_dir():
                continue
            try:
                for p in root.rglob(needle):
                    if p.is_file():
                        return str(p)
            except OSError:
                pass
    for base in dirs:
        root = Path(base)
        if not root.is_dir():
            continue
        try:
            for p in root.rglob(needle):
                if p.is_file():
                    return str(p)
        except OSError:
            pass
    return value


def resolve_text_encoder(requested: str, cfg: dict[str, Any]) -> str:
    """Resolve the text encoder to an absolute path across ALL configured dirs.

    tela only resolves a bare ``--text-encoder`` filename against the single
    ``--models`` root. When the primary root is empty but an encoder lives in an
    attached directory, letting tela pick its built-in default fails with
    "text encoder not found". When the selector is empty/auto, pick the best
    installed encoder from the merged multi-dir scan (official INT8 first) and
    hand tela an absolute path; an explicit user choice is always respected.
    Returns "" when no encoder is installed so the engine keeps its own fallback.
    """
    value = str(requested or "").strip()
    if value and value.lower() != "auto":
        return abs_model_path(value, cfg, "text_encoders")
    try:
        scan = _scan_all_model_dirs(str(cfg.get("models_dir", "") or ""), cfg=cfg)
    except Exception:
        scan = {}
    tes = [
        t for t in (scan.get("available_text_encoders") or [])
        if isinstance(t, dict) and str(t.get("filename", "")).strip()
    ]
    if not tes:
        return ""
    tes.sort(key=lambda t: (0 if t.get("is_official") else 1, str(t.get("filename", "")).lower()))
    picked = str(tes[0]["filename"])
    return abs_model_path(picked, cfg, "text_encoders") or picked


def _custom_lora_entries(cfg: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """用户自定义 LoRA 下载源：与 MODEL_CATALOG 同结构，仅含 category=loras。"""
    try:
        cfg = cfg if isinstance(cfg, dict) else load_config()
        raw = cfg.get("custom_loras") or []
    except Exception:
        return []
    out: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        fn = str(item.get("filename") or "").strip()
        if not fn or "/" in fn or "\\" in fn or fn in (".", "..") or not fn.lower().endswith(".safetensors"):
            continue
        entry = {
            "id": str(item.get("id") or "").strip()
            or ("custom_lora_" + hashlib.sha1(fn.encode("utf-8")).hexdigest()[:10]),
            "name": str(item.get("name") or fn).strip(),
            "filename": fn,
            "category": "loras",
            "group": "lora",
            "size_gb": float(item.get("size_gb") or 0.5),
            "desc": str(item.get("desc") or "").strip(),
            "custom": True,
        }
        for k in ("ms_repo", "ms_path", "hf_repo", "hf_path", "hf_repo_type", "alt_filenames"):
            v = item.get(k)
            if v:
                entry[k] = v
        out.append(entry)
    return out


def _effective_catalog(cfg: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """默认目录 + 用户自定义 LoRA 下载源，供下载列表、下载器与断点续传共用。"""
    return list(MODEL_CATALOG) + _custom_lora_entries(cfg)


def _augment_scan_custom_loras(scan: dict[str, Any], dirs: list[str]) -> dict[str, Any]:
    """把自定义 LoRA 下载源并入 catalog，并按所有模型目录判定 installed。"""
    custom = _custom_lora_entries()
    if not custom:
        return scan
    installed_files: dict[str, str] = {}
    for raw in dirs:
        p = Path(str(raw or "").strip().strip('"'))
        if not p.is_dir():
            continue
        for f in (p / "loras").rglob("*.safetensors"):
            installed_files.setdefault(f.name.lower(), str(f))
    for entry in custom:
        row = dict(entry)
        hit = installed_files.get(entry["filename"].lower())
        row["installed"] = bool(hit)
        row["matched_file"] = Path(hit).name if hit else ""
        row["path"] = hit or ""
        scan.setdefault("catalog", []).append(row)
    return scan


def _merge_model_scans(dirs: list[str], gpu_cc: int = 0) -> dict[str, Any]:
    """Merge catalogs / file lists from several model directories into one view."""
    merged: dict[str, Any] | None = None
    seen_files: dict[str, set[str]] = {}
    keys = ("available_dit", "incompatible_dit", "available_loras",
            "available_dwd_adapters", "available_text_encoders", "available_image_vaes",
            "available_upscalers", "available_upscaler_vaes", "available_latent_upscalers")
    for raw in dirs:
        p = Path(str(raw).strip().strip('"'))
        if not p.is_dir():
            continue
        scan = scan_models_directory(p, gpu_cc=gpu_cc)
        if merged is None:
            merged = json.loads(json.dumps(scan, ensure_ascii=False))
            for k in keys:
                seen_files[k] = {str(x.get("filename", "")) for x in merged.get(k, []) if isinstance(x, dict)}
            continue
        for c in scan.get("catalog", []):
            if not c.get("installed"):
                continue
            for mc in merged.get("catalog", []):
                if mc.get("id") == c.get("id"):
                    mc["installed"] = True
                    mc["matched_file"] = c.get("matched_file") or mc.get("matched_file")
                    mc["path"] = c.get("path") or mc.get("path", "")
                    break
        for k in keys:
            for item in scan.get(k, []):
                if not isinstance(item, dict):
                    continue
                fn = str(item.get("filename", ""))
                if fn and fn in seen_files.setdefault(k, set()):
                    continue
                merged.setdefault(k, []).append(item)
                if fn:
                    seen_files[k].add(fn)
        for flag in ("core_ready", "ready_for_image", "ready_for_video", "ready_for_swap",
                     "has_h3_image_dit", "has_viggle_remake_swap", "has_viggle_remake_edit"):
            merged[flag] = bool(merged.get(flag)) or bool(scan.get(flag))
    if merged is None:
        return _augment_scan_custom_loras(
            scan_models_directory(Path(dirs[0]) if dirs else None, gpu_cc=gpu_cc), dirs
        )
    merged["models_dir"] = str(dirs[0]) if dirs else ""
    # 所有就绪/可用 flags 必须按合并后的全目录结果重算：
    # 单个目录各自可能缺 video/audio VAE 的一半，简单 OR 会把 core_ready 错判成 False，
    # 导致前端把已装齐的模型拦下、误报「找不到模型」。
    ups = merged.get("available_upscalers") or []
    up_vaes = merged.get("available_upscaler_vaes") or []
    dits = merged.get("available_dit") or []
    cat_map = {c.get("id"): c.get("installed", False) for c in merged.get("catalog", [])}
    qwen_ok = len(merged.get("available_text_encoders") or []) > 0
    core_ready = qwen_ok and bool(cat_map.get("video_vae_int8")) and bool(cat_map.get("audio_vae_fp32"))
    has_any_dit = len(dits) > 0
    has_ref2va_dit = any(d.get("role") in ("ref2va", "general", "remake_swap", "remake_edit") for d in dits)
    merged["core_ready"] = core_ready
    merged["has_h3_image_dit"] = any(d.get("role") == "image" for d in dits)
    merged["has_viggle_remake_swap"] = any(d.get("role") == "remake_swap" for d in dits)
    merged["has_viggle_remake_edit"] = any(d.get("role") == "remake_edit" for d in dits)
    merged["ready_for_image"] = core_ready and has_any_dit
    merged["ready_for_video"] = core_ready and has_any_dit
    merged["ready_for_swap"] = core_ready and has_ref2va_dit
    merged["has_relayvsr_ckpt"] = any(u.get("family") == "relayvsr" for u in ups)
    merged["has_relayvsr_vae"] = any(v.get("family") == "relayvsr" for v in up_vaes)
    merged["has_seedvr2_3b_ckpt"] = any(u.get("family") == "seedvr2" and u.get("variant") == "3b" for u in ups)
    merged["has_seedvr2_7b_ckpt"] = any(u.get("family") == "seedvr2" and u.get("variant") == "7b" for u in ups)
    merged["has_seedvr2_vae"] = any(v.get("family") == "seedvr2" for v in up_vaes)
    return _augment_scan_custom_loras(merged, dirs)




def _normalize_model_dir(raw: str) -> Path:
    value = raw.strip().strip('"')
    if not value:
        raise HTTPException(status_code=400, detail="目录路径不能为空")
    return Path(os.path.expandvars(os.path.expanduser(value)))



def _resolve_comfy_models_dir(raw_path: str) -> Path:
    p = Path(raw_path.strip().strip('"'))
    if (p / "diffusion_models").is_dir() or (p / "vae").is_dir() or p.name.lower() == "models":
        return p
    if (p / "models").is_dir():
        return p / "models"
    if (p / "ComfyUI" / "models").is_dir():
        return p / "ComfyUI" / "models"
    return p
