# -*- coding: utf-8 -*-
"""媒体探测层：分辨率阶梯、媒体/帧/latent 探测、上传去重与素材排序存储、data-uri 编码。

（P2 自 app.py 迁出；原实现保持逐字不变。）"""

import base64, datetime, hashlib, json, mimetypes, os, re, subprocess, time, uuid
from fastapi import File, HTTPException
from pathlib import Path
from typing import Any
from jeekvision.core import state
from jeekvision.core.state import CACHE_DIR, OUTPUT_DIR
from jeekvision.core.tools import find_tool

from jeekvision.core.vram import align32


_SEG_TMP_RE = re.compile(r"_seg\d+\.mp4$", re.I)


# Official 32-multiple video resolution ladder (0.38 ~ 2.0 MP, including Viggle Remake 480p & 0.57 MP)
VIDEO_SIZE_MAP: dict[str, dict[str, str]] = {
    "0.38": {"16:9": "832x480", "9:16": "480x832", "4:3": "704x544", "3:4": "544x704", "1:1": "608x608"},
    "0.4": {"16:9": "832x480", "9:16": "480x832", "4:3": "736x544", "3:4": "544x736", "1:1": "640x640"},
    "0.5": {"16:9": "928x544", "9:16": "544x928", "4:3": "832x608", "3:4": "608x832", "1:1": "704x704"},
    "0.57": {"16:9": "1024x576", "9:16": "576x1024", "4:3": "864x640", "3:4": "640x864", "1:1": "768x768"},
    "0.7": {"16:9": "1120x640", "9:16": "640x1120", "4:3": "960x736", "3:4": "736x960", "1:1": "832x832"},
    "0.98": {"16:9": "1312x736", "9:16": "736x1312", "4:3": "1152x864", "3:4": "864x1152", "1:1": "992x992"},
    "1.5": {"16:9": "1632x928", "9:16": "928x1632", "4:3": "1408x1056", "3:4": "1056x1408", "1:1": "1216x1216"},
    "2.0": {"16:9": "1888x1056", "9:16": "1056x1888", "4:3": "1632x1216", "3:4": "1216x1632", "1:1": "1408x1408"},
}


# Corrected standard still-image resolution grid (true 9:16, 3:4, 16:9, 1:1 up to 16MP)
IMAGE_SIZE_MAP: dict[tuple[str, str], str] = {
    ("9:16", "4mp"): "1536x2720",
    ("9:16", "8mp"): "2144x3808",
    ("9:16", "16mp"): "3072x5440",
    ("3:4", "4mp"): "1728x2304",
    ("3:4", "8mp"): "2432x3264",
    ("3:4", "16mp"): "3456x4608",
    ("16:9", "4mp"): "2560x1440",
    ("16:9", "8mp"): "3840x2176",
    ("16:9", "16mp"): "5120x2880",
    ("1:1", "4mp"): "2048x2048",
    ("1:1", "8mp"): "2816x2816",
    ("1:1", "16mp"): "4096x4096",
}


def _image_size_from_header(fp: Path) -> tuple[int, int]:
    """不依赖 ffprobe，直接从 PNG/JPEG/WebP 文件头读像素尺寸（日志诊断兜底）。"""
    try:
        with open(fp, "rb") as f:
            head = f.read(64)
            if head[:8] == b"\x89PNG\r\n\x1a\n" and len(head) >= 24:
                return int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")
            if head[:2] == b"\xff\xd8":  # JPEG: 扫描 SOF 段
                f.seek(2)
                while True:
                    b = f.read(1)
                    if not b:
                        break
                    if b != b"\xff":
                        continue
                    marker = f.read(1)
                    while marker == b"\xff":
                        marker = f.read(1)
                    if not marker or marker[0] in (0xD8, 0xD9, 0x01) or 0xD0 <= marker[0] <= 0xD7:
                        continue
                    seg = f.read(2)
                    if len(seg) < 2:
                        break
                    n = int.from_bytes(seg, "big")
                    if marker[0] in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                        data = f.read(5)
                        if len(data) >= 5:
                            return int.from_bytes(data[3:5], "big"), int.from_bytes(data[1:3], "big")
                        break
                    f.seek(n - 2, 1)
            if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                if head[12:16] == b"VP8X" and len(head) >= 30:
                    w = int.from_bytes(head[24:27], "little") + 1
                    h = int.from_bytes(head[27:30], "little") + 1
                    return w, h
                if head[12:16] == b"VP8 " and len(head) >= 30:
                    return int.from_bytes(head[26:28], "little") & 0x3FFF, int.from_bytes(head[28:30], "little") & 0x3FFF
    except Exception:
        pass
    return 0, 0


# ==============================================================================
# Media Probing, Frame/Size Grid & CLI Flag Resolution
# ==============================================================================
def _probe_image_size(file_path: Path) -> dict[str, Any]:
    """用内置 ffprobe 读取图片宽高，供上传后立即显示分辨率。"""
    ffprobe = find_tool("ffprobe")
    res: dict[str, Any] = {"width": 0, "height": 0}
    if not ffprobe or not file_path.is_file():
        return res
    try:
        proc = subprocess.run(
            [ffprobe, "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=width,height", "-of", "json", str(file_path)],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        streams = json.loads(proc.stdout or "{}").get("streams") or []
        if streams:
            res["width"] = int(streams[0].get("width") or 0)
            res["height"] = int(streams[0].get("height") or 0)
    except Exception:
        pass
    return res


def probe_media_file(file_path: Path) -> dict[str, Any]:
    ffprobe = find_tool("ffprobe")
    res: dict[str, Any] = {
        "width": 0,
        "height": 0,
        "duration": 0.0,
        "fps": 24.0,
        "has_audio": False,
        "suggested_aspect": "9:16",
        "suggested_size": "736x1312",
    }
    if not ffprobe or not file_path.is_file():
        return res
    try:
        proc = subprocess.run(
            [
                ffprobe,
                "-v",
                "error",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                str(file_path),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        data = json.loads(proc.stdout or "{}")
        for st in data.get("streams", []):
            ctype = st.get("codec_type")
            if ctype == "video" and res["width"] == 0:
                res["width"] = int(st.get("width") or 0)
                res["height"] = int(st.get("height") or 0)
                r_fps = st.get("r_frame_rate", "24/1")
                if "/" in r_fps:
                    num, den = r_fps.split("/", 1)
                    if float(den) > 0:
                        res["fps"] = round(float(num) / float(den), 2)
            elif ctype == "audio":
                res["has_audio"] = True
        dur = data.get("format", {}).get("duration")
        if dur:
            res["duration"] = round(float(dur), 2)

        w, h = res["width"], res["height"]
        if w > 0 and h > 0:
            ratio = w / h
            if ratio >= 1.55:
                res["suggested_aspect"] = "16:9"
                res["suggested_size"] = VIDEO_SIZE_MAP["0.98"]["16:9"]
            elif ratio >= 1.15:
                res["suggested_aspect"] = "4:3"
                res["suggested_size"] = VIDEO_SIZE_MAP["0.98"]["4:3"]
            elif ratio <= 0.65:
                res["suggested_aspect"] = "9:16"
                res["suggested_size"] = VIDEO_SIZE_MAP["0.98"]["9:16"]
            elif ratio <= 0.88:
                res["suggested_aspect"] = "3:4"
                res["suggested_size"] = VIDEO_SIZE_MAP["0.98"]["3:4"]
            else:
                res["suggested_aspect"] = "1:1"
                res["suggested_size"] = VIDEO_SIZE_MAP["0.98"]["1:1"]
    except Exception:
        pass
    return res


def seconds_to_h3_frames(sec: float) -> int:
    """Snaps any positive duration (including decimals like 2.5s) @ 24fps onto MiniMax-H3's nearest 17k+5 frame grid."""
    s = max(0.5, float(sec))
    k = max(1, int(round((s * 24.0 - 5.0) / 17.0)))
    return 17 * k + 5


# ==============================================================================
# File Upload, Output Sidecar Metadata, Gallery & LLM Assistants
# ==============================================================================
MEDIA_VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi"}


MEDIA_AUDIO_EXTS = {".wav", ".mp3", ".m4a", ".flac", ".ogg"}


MEDIA_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"}


_FP_CHUNK = 1024 * 1024


def _media_fingerprint(data: bytes) -> str:
    digest = hashlib.sha256()
    if len(data) > 8 * _FP_CHUNK:
        digest.update(data[:_FP_CHUNK])
        digest.update(data[-_FP_CHUNK:])
    else:
        digest.update(data)
    return digest.hexdigest()


def _media_file_fingerprint(path: Path) -> str:
    size = path.stat().st_size
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        if size > 8 * _FP_CHUNK:
            digest.update(fh.read(_FP_CHUNK))
            fh.seek(-_FP_CHUNK, os.SEEK_END)
            digest.update(fh.read())
        else:
            for chunk in iter(lambda: fh.read(_FP_CHUNK), b""):
                digest.update(chunk)
    return digest.hexdigest()


def _find_duplicate_upload(content: bytes, ext: str) -> Path | None:
    fingerprint = _media_fingerprint(content)
    for existing in sorted((OUTPUT_DIR / "uploads").glob(f"*{ext}")):
        if not existing.is_file() or existing.stat().st_size != len(content):
            continue
        if _media_file_fingerprint(existing) == fingerprint:
            return existing
    return None


def _save_prep_upload(content: bytes, ext: str, filename: str, src: str) -> dict[str, Any]:
    """参考图预处理缓存：落到独立目录，绝不进媒体库（uploads）扫描范围。"""
    prep_dir = CACHE_DIR / "prepared"
    prep_dir.mkdir(parents=True, exist_ok=True)
    safe_stem = re.sub(r"[^a-zA-Z0-9_-]", "_", Path(filename or "ref").stem).strip("_")[:40] or "ref"
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    name = f"{ts}_{uuid.uuid4().hex[:6]}_{safe_stem}{ext}"
    dst = prep_dir / name
    dst.write_bytes(content)
    # sidecar 记录来源素材：原素材从媒体库移除时据此连带清理缩放缓存。
    (prep_dir / f"{name}.prep.json").write_text(
        json.dumps({"src": src, "name": filename}, ensure_ascii=False), encoding="utf-8"
    )
    return {
        "ok": True,
        "path": str(dst),
        "url": f"/cache/prepared/{name}",
        "filename": name,
        "orig_name": filename or name,
        "media_type": "image",
        "meta": {},
        "dedup": False,
        "scope": "prep",
    }


def _probe_latent_file(path: Path) -> dict[str, Any]:
    """读取 Latent（.safetensors）可识别信息：大小、格式元数据与张量名/形状/精度，供预览展示。"""
    meta: dict[str, Any] = {}
    try:
        meta["size_mb"] = round(path.stat().st_size / (1024 * 1024), 1)
    except OSError:
        pass
    try:
        with open(path, "rb") as fh:
            head = fh.read(8)
            if len(head) == 8:
                n = int.from_bytes(head, "little")
                if 0 < n < (8 << 20):
                    hdr = json.loads(fh.read(n).decode("utf-8", errors="replace"))
                    if isinstance(hdr, dict):
                        md = hdr.get("__metadata__")
                        if isinstance(md, dict):
                            meta["format"] = str(md.get("format") or "")
                        tensors: list[dict[str, Any]] = []
                        for name, info in hdr.items():
                            if name == "__metadata__" or not isinstance(info, dict):
                                continue
                            tensors.append({
                                "name": str(name),
                                "dtype": str(info.get("dtype") or ""),
                                "shape": list(info.get("shape") or []) if isinstance(info.get("shape"), list) else [],
                            })
                        meta["tensor_count"] = len(tensors)
                        meta["tensors"] = tensors[:8]
    except (OSError, ValueError):
        pass
    return meta


def _probe_video_frames(file_path: Path) -> tuple[int, float, float]:
    """返回 (视频帧数, fps, 时长)，供预览对齐裁切使用。"""
    ffprobe = find_tool("ffprobe")
    if not ffprobe or not file_path.is_file():
        return (0, 24.0, 0.0)
    try:
        proc = subprocess.run(
            [ffprobe, "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=nb_frames,avg_frame_rate,r_frame_rate,duration",
             "-of", "json", str(file_path)],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        streams = json.loads(proc.stdout or "{}").get("streams") or [{}]
        st = streams[0] if streams else {}
        n = int(st.get("nb_frames") or 0)
        fps = 24.0
        for key in ("avg_frame_rate", "r_frame_rate"):
            raw = str(st.get(key) or "")
            if "/" in raw:
                num, den = raw.split("/", 1)
                if float(den) > 0:
                    fps = float(num) / float(den)
                    break
        dur = float(st.get("duration") or 0.0)
        if n <= 0 and dur > 0:
            n = int(round(dur * fps))
        return (n, fps, dur)
    except Exception:
        return (0, 24.0, 0.0)


_LEGACY_PREP_NAME = re.compile(
    r"^\d{4}_\d{6}_[0-9a-f]{6}_.+_prep\.(?:png|jpe?g|webp)$", re.IGNORECASE
)


def _cleanup_legacy_prep_uploads() -> list[str]:
    """清理旧版本误落进媒体库（uploads）的参考图缩放缓存，只匹配程序生成的命名格式。"""
    root = OUTPUT_DIR / "uploads"
    if not root.is_dir():
        return []
    removed: list[str] = []
    for path in list(root.iterdir()):
        if path.is_file() and _LEGACY_PREP_NAME.match(path.name):
            path.unlink(missing_ok=True)
            removed.append(str(path))
    return removed


# 媒体库拖拽顺序：存文件名列表到 uploads 目录内隐藏文件，随项目走、换机器也有效。
MEDIA_ORDER_FILE = OUTPUT_DIR / "uploads" / ".media_order.json"


def _load_media_order() -> list[str]:
    try:
        data = json.loads(MEDIA_ORDER_FILE.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return [str(x) for x in data if isinstance(x, str)]
    except Exception:
        pass
    return []


def _save_media_order(names: list[str]) -> None:
    root = MEDIA_ORDER_FILE.parent
    root.mkdir(parents=True, exist_ok=True)
    tmp = MEDIA_ORDER_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(names, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(MEDIA_ORDER_FILE)


def _ensure_upload_path(raw_path: str) -> Path:
    """Allows uploaded media as well as outputs/images|videos|upscales for seamless cross-panel handoff."""
    p = Path(raw_path.strip()).resolve()
    allowed_roots = [
        (OUTPUT_DIR / "uploads").resolve(),
        (OUTPUT_DIR / "images").resolve(),
        (OUTPUT_DIR / "videos").resolve(),
        (OUTPUT_DIR / "upscales").resolve(),
    ]
    if not any(_is_within(p, r) for r in allowed_roots):
        raise HTTPException(status_code=400, detail="仅支持当前工作台已上传或已生成的素材文件")
    if not p.is_file():
        raise HTTPException(status_code=404, detail="找不到指定的素材文件，请重新上传")
    return p


def _is_within(child: Path, parent: Path) -> bool:
    try:
        child.relative_to(parent)
        return True
    except ValueError:
        return False


def _image_to_data_uri(img_path: Path, max_side: int = 1024) -> str:
    ffmpeg = find_tool("ffmpeg")
    ext = img_path.suffix.lower()
    need_resize = bool(ffmpeg) and (img_path.stat().st_size > 900_000 or ext not in (".jpg", ".jpeg", ".png", ".webp"))
    if need_resize:
        tmp_jpg = CACHE_DIR / f"_vlm_{os.getpid()}_{int(time.time() * 1000)}.jpg"
        try:
            proc = subprocess.run(
                [
                    ffmpeg, "-y", "-v", "error", "-i", str(img_path),
                    "-vf", f"scale='if(gt(iw,ih),min({max_side},iw),-2)':'if(gt(iw,ih),-2,min({max_side},ih))'",
                    "-q:v", "4", "-frames:v", "1", str(tmp_jpg),
                ],
                capture_output=True,
                timeout=15,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            if proc.returncode == 0 and tmp_jpg.is_file() and tmp_jpg.stat().st_size > 0:
                return "data:image/jpeg;base64," + base64.b64encode(tmp_jpg.read_bytes()).decode("ascii")
        except Exception:
            pass
        finally:
            tmp_jpg.unlink(missing_ok=True)
    mime = mimetypes.guess_type(str(img_path))[0] or "image/jpeg"
    if not mime.startswith("image/"):
        mime = "image/jpeg"
    return f"data:{mime};base64," + base64.b64encode(img_path.read_bytes()).decode("ascii")


def _video_frames_to_data_uri(video_path: Path) -> str:
    ffmpeg = find_tool("ffmpeg")
    if not ffmpeg:
        raise HTTPException(status_code=400, detail="抽取视频画面需要 FFmpeg，请先在顶部『模型管理』一键配置。")
    meta = probe_media_file(video_path)
    width, height = int(meta.get("width") or 0), int(meta.get("height") or 0)
    cell_w, cell_h = (288, 512) if height > width else (512, 288)
    full_dur = float(meta.get("duration") or 0.0)
    stamps = [max(0.0, full_dur * r) for r in (0.2, 0.5, 0.8)] if full_dur > 1.5 else [0.0]
    inputs: list[str] = []
    for ts in stamps:
        inputs += ["-ss", f"{ts:.2f}", "-i", str(video_path)]
    fit = f"scale={cell_w}:{cell_h}:force_original_aspect_ratio=decrease,pad={cell_w}:{cell_h}:(ow-iw)/2:(oh-ih)/2,setsar=1"
    graph = "".join(f"[{i}:v]{fit}[f{i}];" for i in range(len(stamps)))
    graph += "".join(f"[f{i}]" for i in range(len(stamps))) + f"hstack=inputs={len(stamps)}"
    tmp_jpg = CACHE_DIR / f"_vlm_{os.getpid()}_{int(time.time() * 1000)}.jpg"
    try:
        proc = subprocess.run(
            [ffmpeg, "-y", "-v", "error", *inputs, "-filter_complex", graph, "-q:v", "4", "-frames:v", "1", str(tmp_jpg)],
            capture_output=True,
            timeout=30,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        if proc.returncode != 0 or not tmp_jpg.is_file() or tmp_jpg.stat().st_size == 0:
            raise HTTPException(status_code=500, detail="从原视频抽取画面失败，请确认视频文件完整。")
        return "data:image/jpeg;base64," + base64.b64encode(tmp_jpg.read_bytes()).decode("ascii")
    finally:
        tmp_jpg.unlink(missing_ok=True)



def _media_type_for_filename(name: str) -> str:
    ext = Path(name).suffix.lower()
    if ext in MEDIA_VIDEO_EXTS:
        return "video"
    if ext in MEDIA_AUDIO_EXTS:
        return "audio"
    return "image" if ext in MEDIA_IMAGE_EXTS else ""


def resolve_video_size(aspect: str, mp: str, fallback_size: str = "") -> str:
    """Resolves official aspect x MP (0.4/0.5/0.7/0.98/1.5/2.0) to exact 32-multiple WxH.

    Custom sizes may arrive either in `fallback_size` (preferred) or embedded directly
    in `mp` (legacy snapshots stored "960x480" in the mp slot). Both are honored so a
    custom resolution is never silently replaced by the default 1312x736.
    """
    def _as_wh(raw: str) -> str:
        if not raw or "x" not in raw.lower():
            return ""
        try:
            ws, hs = raw.lower().split("x", 1)
            w, h = int(float(ws)), int(float(hs))
            if w > 0 and h > 0:
                return f"{align32(w)}x{align32(h)}"
        except (ValueError, TypeError):
            pass
        return ""

    mp_key = (mp or "").strip().lower().replace("mp", "")
    asp_key = (aspect or "").strip()
    if mp_key in VIDEO_SIZE_MAP and asp_key in VIDEO_SIZE_MAP[mp_key]:
        return VIDEO_SIZE_MAP[mp_key][asp_key]
    # Custom WxH: prefer the explicit `size` field, then a WxH value sitting in `mp`.
    custom = _as_wh(fallback_size) or _as_wh(str(mp or ""))
    if custom:
        return custom
    return VIDEO_SIZE_MAP["0.98"]["16:9"]


def _snap_aspect(raw_aspect: str) -> str:
    low = (raw_aspect or "").lower()
    for asp in ("16:9", "9:16", "4:3", "3:4", "1:1"):
        if asp in low:
            return asp
    return "16:9"


def _snap_mp(raw_mp: float) -> str:
    choices = [0.4, 0.5, 0.7, 0.98, 1.5, 2.0]
    best = min(choices, key=lambda c: abs(c - raw_mp))
    return f"{best:g}"
