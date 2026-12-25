"""Capability-based model set matching.

Builds runnable four-piece recipes from whatever models are actually present.
Never hardcodes specific filenames — matching is by role/precision tags emitted
by model_registry.scan_models_directory.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

# Role tags used by the scanner. Kept loose so future fine-tuned/fusion models match.
DIT_ROLES = {"fl2va", "ref2va", "image", "general", "swap", "video"}
TEXT_ROLES = {"text", "text_encoder", "qwen3vl"}
VIDEO_VAE_ROLES = {"video", "video_vae", "vae_video"}
AUDIO_VAE_ROLES = {"audio", "audio_vae", "vae_audio", "bigvgan"}
IMAGE_VAE_ROLES = {"image", "image_vae", "vae_image", "2d"}

PRECISION_ORDER = ["int8", "int4", "nvfp4", "bf16", "fp16", "fp32", "other"]

# Keyword → capability tag. Broad on purpose: fine-tuned / fusion models keep
# the official naming stem, so they are recognised without a hardcoded list.
VAE_TAGS = {
    "video": ("video_vae", "video-vae", "vae_video", "sol_vae", "3d_vae"),
    "audio": ("audio_vae", "audio-vae", "bigvgan"),
    "image": ("image_vae", "image-vae", "2d_vae"),
}


def scan_extra_models(models_dir: str | Path) -> dict[str, list[dict[str, Any]]]:
    """Scan safetensors by filename tags, independent of the catalog whitelist.

    The bundled scanner only reports whitelisted models, so community/fusion
    models never show up. This pass fills that gap without claiming compatibility.
    """
    root = Path(models_dir)
    out: dict[str, list[dict[str, Any]]] = {"video": [], "audio": [], "image": []}
    if not root.is_dir():
        return out
    seen: set[str] = set()
    for folder in ("vae", "diffusion_models", "text_encoders"):
        for p in sorted((root / folder).rglob("*.safetensors")):
            key = str(p).lower()
            if key in seen:
                continue
            seen.add(key)
            name = p.stem.lower()
            for tag, words in VAE_TAGS.items():
                if any(w in name for w in words):
                    out[tag].append({
                        "filename": str(p.relative_to(root)),
                        "label": p.stem,
                        "size_gb": round(p.stat().st_size / (1024 ** 3), 2),
                        "role": tag,
                        "source": "filename-tag",
                        "compatible": None,  # unknown until tela validates
                    })
                    break
    for v in out.values():
        v.sort(key=lambda x: -x["size_gb"])
    return out


def _items(scan: dict[str, Any], key: str) -> list[dict[str, Any]]:
    v = scan.get(key) or []
    return [x for x in v if isinstance(x, dict)]


def _rank(item: dict[str, Any]) -> tuple[int, int]:
    """Prefer compatible, official, lower-precision models."""
    prec = str(item.get("precision", "")).lower()
    try:
        p = PRECISION_ORDER.index(prec)
    except ValueError:
        p = len(PRECISION_ORDER)
    compat = 0 if item.get("compatible", True) else 1
    official = 0 if item.get("is_official") else 1
    return compat, -p if p < len(PRECISION_ORDER) else 0, official


def _pick(items: list[dict[str, Any]], roles: set[str], prefer: str = "") -> dict[str, Any] | None:
    eligible = [x for x in items if str(x.get("role", "")).lower() in roles]
    if not eligible:
        # Some scanner entries (text encoders, VAEs) carry no role tag.
        # Infer from filename/label keywords instead of hardcoding filenames.
        hints = {
            "text": ("qwen", "text", "encoder", "t5", "clip"),
            "video": ("video_vae", "video-vae", "vae_video", "3d_vae"),
            "audio": ("audio", "bigvgan"),
            "image": ("image", "2d"),
        }
        keys = set()
        for role in roles:
            for alias, words in hints.items():
                if alias in role:
                    keys.update(words)
        if keys:
            eligible = [x for x in items if any(
                k in str(x.get("filename", "")).lower() or k in str(x.get("label", "")).lower()
                for k in keys
            )]
    if not eligible:
        return None
    if prefer:
        targeted = [x for x in eligible if prefer.lower() in str(x.get("filename", "")).lower()]
        if targeted:
            eligible = targeted
    return sorted(eligible, key=_rank)[0]


def find_sets(scan: dict[str, Any], extra: dict[str, list[dict[str, Any]]] | None = None) -> dict[str, Any]:
    """Return capability-matched runnable sets + missing pieces + download candidates.

    Output shape:
      sets: [{name, mode, pieces:{dit,text,video_vae,audio_vae,image_vae}, complete, score}]
      missing: [{category, label, reason}]
      candidates: catalog entries still absent locally (with ms/hf links)
    """
    dits = _items(scan, "available_dit")
    tex = _items(scan, "available_text_encoders")
    vvae = _items(scan, "available_image_vaes")  # image VAEs live here in this scanner
    loras = _items(scan, "available_loras")
    catalog = _items(scan, "catalog")

    # The scanner groups all VAEs into available_image_vaes with a label; split by role/label.
    all_vaes = _items(scan, "available_image_vaes")
    video_vaes = [x for x in all_vaes if any(t in str(x.get("label", "")).lower() for t in ("video", "3d", "vae")) and "2d" not in str(x.get("label", "")).lower()]
    audio_vaes = [x for x in all_vaes if any(t in str(x.get("label", "")).lower() for t in ("audio", "bigvgan"))]
    image_vaes = [x for x in all_vaes if any(t in str(x.get("label", "")).lower() for t in ("image", "2d"))]

    # Merge catalog-blind discoveries (community / fusion / unlisted models).
    extra = extra or {}
    for tag, bucket in (("video", video_vaes), ("audio", audio_vaes), ("image", image_vaes)):
        known = {str(x.get("filename", "")).lower() for x in bucket}
        for item in extra.get(tag, []):
            if str(item.get("filename", "")).lower() not in known:
                bucket.append(item)

    role_dits = [d for d in dits if str(d.get("role", "")).lower() in DIT_ROLES and d.get("compatible", True)]

    sets: list[dict[str, Any]] = []
    mode_roles = {
        "swap": {"fl2va", "ref2va", "general", "swap"},
        "video": {"fl2va", "general", "video"},
        "image": {"image", "general"},
    }
    for mode, roles in mode_roles.items():
        dit = _pick(role_dits, roles)
        text = _pick(tex, TEXT_ROLES)
        vvae_pick = _pick(video_vaes, VIDEO_VAE_ROLES) or (video_vaes[0] if video_vaes else None)
        avae_pick = _pick(audio_vaes, AUDIO_VAE_ROLES) or (audio_vaes[0] if audio_vaes else None)
        ivae_pick = _pick(image_vaes, IMAGE_VAE_ROLES) or (image_vaes[0] if image_vaes else None)
        pieces = {
            "dit": dit,
            "text_encoder": text,
            "video_vae": vvae_pick,
            "audio_vae": avae_pick,
            "image_vae": ivae_pick,
        }
        have = sum(1 for v in pieces.values() if v)
        complete = bool(dit and text and vvae_pick and avae_pick)
        sets.append({
            "mode": mode,
            "complete": complete,
            "have": have,
            "need": 5 - have,
            "pieces": pieces,
            "lora_hint": [x.get("filename") for x in loras[:4]],
        })

    # Missing mandatory pieces (deduplicated by category).
    missing: list[dict[str, str]] = []
    if not _pick(role_dits, DIT_ROLES):
        missing.append({"category": "diffusion_models", "label": "主模型 DiT", "reason": "未识别到可用主模型"})
    if not _pick(tex, TEXT_ROLES):
        missing.append({"category": "text_encoders", "label": "文本编码器", "reason": "未识别到文本编码器"})
    if not video_vaes:
        missing.append({"category": "vae", "label": "视频 VAE", "reason": "未识别到视频编解码 VAE"})
    if not audio_vaes:
        missing.append({"category": "vae", "label": "音频 VAE", "reason": "未识别到 BigVGAN 音频 VAE（audio=generate 时必需）"})

    # Download candidates from catalog, minus files already present.
    # Prefer the catalog's installed flag (scan_models_directory already does
    # version/resolution-insensitive matching) so a re-revisioned local file
    # (v1.2 vs catalog v1.0) is not offered for download again.
    present = {str(x.get("filename", "")).lower() for group in (dits, tex, vvae, loras) for x in group}
    present |= {str(x.get("filename", "")).lower() for x in all_vaes}
    for bucket in extra.values():
        present |= {str(x.get("filename", "")).lower() for x in bucket}
    candidates = []
    for c in catalog:
        fn = str(c.get("filename", "")).lower()
        if c.get("installed") or fn in present:
            continue
        candidates.append({
            "id": c.get("id"), "name": c.get("name"), "category": c.get("category"),
            "group": c.get("group"), "badge": c.get("badge"), "desc": c.get("desc"),
            "size_gb": c.get("size_gb"),
            "ms_url": f"https://www.modelscope.cn/models/{c['ms_repo']}/resolve/master/{c['ms_path']}" if c.get("ms_repo") and c.get("ms_path") else "",
            "hf_url": f"https://huggingface.co/{c['hf_repo']}/resolve/main/{c['hf_path']}" if c.get("hf_repo") and c.get("hf_path") else "",
        })

    best = next((s for s in sets if s["complete"]), None)
    return {
        "sets": sets,
        "best": best,
        "missing": missing,
        "candidates": candidates,
        "capabilities": {
            "dit_count": len(role_dits), "text_count": len(tex),
            "video_vae_count": len(video_vaes), "audio_vae_count": len(audio_vaes),
            "image_vae_count": len(image_vaes), "lora_count": len(loras),
        },
    }
