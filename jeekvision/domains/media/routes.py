# -*- coding: utf-8 -*-
"""媒体与助手 API 路由：打开目录与系统选文件、素材上传、素材库与画廊。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from jeekvision.domains.media.models import (
    DeleteGalleryReq, MediaClearReq, MediaFromOutputReq, MediaOrderReq, MediaRemoveReq, OpenFolderReq, OpenImageReq,
)
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from jeekvision.i18n import message, request_language
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlparse
import datetime
import json
import os
import re
import shutil
import subprocess
import uuid

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core.state import (
    CACHE_DIR,
    OUTPUT_DIR,
)
from jeekvision.core.tools import (
    find_tool,
)
from jeekvision.core.media import (
    MEDIA_AUDIO_EXTS,
    MEDIA_ORDER_FILE,
    MEDIA_VIDEO_EXTS,
    _SEG_TMP_RE,
    _cleanup_legacy_prep_uploads,
    _find_duplicate_upload,
    _load_media_order,
    _media_file_fingerprint,
    _probe_image_size,
    _probe_latent_file,
    _save_media_order,
    _save_prep_upload,
    probe_media_file,
)
# 以下为计划编译 / worker / TASKS 等生成机制（P2 后续阶段迁出）
from jeekvision.app import (
    _media_type_for_filename,
)

router = APIRouter()


@router.post("/api/pick-folder")
def api_pick_folder(request: Request) -> dict[str, str]:
    if os.name != "nt":
        return {"path": ""}
    title = message("请选择文件夹", request_language(request.headers.get("accept-language", ""))).replace("'", "''")
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$f = New-Object System.Windows.Forms.FolderBrowserDialog; "
        f"$f.Description = '{title}'; "
        "$f.ShowNewFolderButton = $true; "
        "if ($f.ShowDialog() -eq 'OK') { [Console]::Out.Write($f.SelectedPath) }"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Sta", "-Command", ps_script],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
        )
        return {"path": (proc.stdout or "").strip()}
    except Exception:
        return {"path": ""}


@router.post("/api/pick-file")
def api_pick_file() -> dict[str, str]:
    """打开文件选择器，用于锁定 tela.exe 位置。"""
    if os.name != "nt":
        return {"path": ""}
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$f = New-Object System.Windows.Forms.OpenFileDialog; "
        "$f.Title = '请选择 tela.exe'; "
        "$f.Filter = 'tela.exe (tela.exe)|tela.exe|所有文件 (*.*)|*.*'; "
        "if ($f.ShowDialog() -eq 'OK') { [Console]::Out.Write($f.FileName) }"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Sta", "-Command", ps_script],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120,
        )
        return {"path": (proc.stdout or "").strip()}
    except Exception:
        return {"path": ""}


@router.post("/api/upload")
async def api_upload_file(
    file: UploadFile = File(...),
    scope: str = Form(""),
    src: str = Form(""),
) -> dict[str, Any]:
    raw_ext = Path(file.filename or "upload.bin").suffix.lower()
    ext = re.sub(r"[^a-z0-9.]", "", raw_ext)
    if not ext or not ext.startswith("."):
        ext = ".bin"
    if ext == ".aac":
        raise HTTPException(status_code=400, detail="Tela 暂不支持裸 .aac 音频文件，请转换为 .wav / .mp3 / .m4a / .flac / .ogg 后上传。")
    content = await file.read()
    # 参考图缩放缓存走独立目录，不参与媒体库去重与列表扫描。
    if scope.strip().lower() == "prep":
        return _save_prep_upload(content, ext, file.filename or "ref", src or "")
    duplicate = _find_duplicate_upload(content, ext)
    if duplicate is not None:
        media_type = _media_type_for_filename(duplicate.name)
        if not media_type and duplicate.suffix.lower() == ".safetensors":
            media_type = "latent"
        meta = (probe_media_file(duplicate) if media_type in ("video", "audio")
                else (_probe_image_size(duplicate) if media_type == "image"
                      else (_probe_latent_file(duplicate) if media_type == "latent" else {})))
        return {
            "ok": True,
            "path": str(duplicate),
            "url": f"/outputs/uploads/{duplicate.name}",
            "filename": duplicate.name,
            "orig_name": file.filename or duplicate.name,
            "media_type": media_type,
            "meta": meta,
            "dedup": True,
        }
    safe_stem = re.sub(r"[^a-zA-Z0-9_-]", "_", Path(file.filename or "media").stem).strip("_")[:40] or "media"
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    nonce = uuid.uuid4().hex[:6]
    out_name = f"{ts}_{nonce}_{safe_stem}{ext}"
    dst = OUTPUT_DIR / "uploads" / out_name
    dst.write_bytes(content)
    if ext in MEDIA_VIDEO_EXTS:
        media_type = "video"
        meta = probe_media_file(dst)
    elif ext in MEDIA_AUDIO_EXTS:
        media_type = "audio"
        meta = probe_media_file(dst)
    elif ext == ".safetensors":
        media_type = "latent"
        meta = _probe_latent_file(dst)
    else:
        media_type = "image"
        meta = _probe_image_size(dst)
    return {
        "ok": True,
        "path": str(dst),
        "url": f"/outputs/uploads/{out_name}",
        "filename": out_name,
        "orig_name": file.filename or out_name,
        "media_type": media_type,
        "meta": meta,
        "dedup": False,
    }


@router.post("/api/media/add-from-output")
def api_media_add_from_output(req: MediaFromOutputReq) -> dict[str, Any]:
    """把已生成的作品复制进素材库（uploads），供提示词引用与后续生成复用。"""
    kind = (req.kind or "").strip().lower()
    name = Path(req.name or "").name
    # 超分成品存在 upscales/，kind 为 upscale / upscale_batch；不映射会误报「作品信息不完整」。
    folder = {
        "image": "images", "video": "videos", "swap": "videos",
        "upscale": "upscales", "upscale_batch": "upscales",
    }.get(kind)
    if not folder or not name:
        raise HTTPException(status_code=400, detail="作品信息不完整")
    src = (OUTPUT_DIR / folder / name).resolve()
    allowed = (OUTPUT_DIR / folder).resolve()
    if src.parent != allowed or not src.is_file():
        raise HTTPException(status_code=400, detail="找不到该作品文件")
    ext = src.suffix.lower()
    if ext not in (".png", ".jpg", ".webp", ".mp4"):
        raise HTTPException(status_code=400, detail="不支持的素材类型")
    media_type = "image" if ext != ".mp4" else "video"
    try:
        fp = _media_file_fingerprint(src)
        for existing in sorted((OUTPUT_DIR / "uploads").glob(f"*{ext}")):
            if (existing.is_file() and existing.stat().st_size == src.stat().st_size
                    and _media_file_fingerprint(existing) == fp):
                return {"ok": True, "path": str(existing), "url": f"/outputs/uploads/{existing.name}",
                        "name": name, "filename": existing.name, "media_type": media_type, "dedup": True}
    except OSError:
        pass
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    stem = re.sub(r"[^a-zA-Z0-9_-]", "_", Path(name).stem).strip("_")[:40] or "media"
    dst = OUTPUT_DIR / "uploads" / f"{ts}_{uuid.uuid4().hex[:6]}_{stem}{ext}"
    shutil.copy2(src, dst)
    return {"ok": True, "path": str(dst), "url": f"/outputs/uploads/{dst.name}",
            "name": name, "filename": dst.name, "media_type": media_type, "dedup": False}


@router.get("/api/media/library")
def api_media_library() -> dict[str, Any]:
    _cleanup_legacy_prep_uploads()
    root = OUTPUT_DIR / "uploads"
    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    for path in sorted(root.iterdir(), key=lambda p: p.stat().st_mtime):
        if not path.is_file():
            continue
        kind = _media_type_for_filename(path.name)
        if not kind:
            continue
        try:
            fingerprint = _media_file_fingerprint(path)
        except OSError:
            continue
        if fingerprint in seen:
            continue
        seen.add(fingerprint)
        items.append({
            "path": str(path),
            "url": f"/outputs/uploads/{path.name}",
            "filename": path.name,
            "name": path.name,
            "media_type": kind,
            "size": path.stat().st_size,
        })
    # 按持久化的文件名顺序重排；顺序文件里没有的（新导入素材）保持 mtime 顺序排末尾。
    order = _load_media_order()
    if order:
        rank = {name: i for i, name in enumerate(order)}
        big = len(order) + 1
        items.sort(key=lambda x: rank.get(x["filename"], big))
    return {"ok": True, "items": items}


@router.post("/api/media/library/order")
def api_media_library_order(req: MediaOrderReq) -> dict[str, Any]:
    """保存媒体库拖拽顺序。只保留 uploads 目录里真实存在的媒体文件名，避免写入僵尸记录。"""
    root = OUTPUT_DIR / "uploads"
    valid = set()
    if root.is_dir():
        for path in root.iterdir():
            if path.is_file() and _media_type_for_filename(path.name):
                valid.add(path.name)
    names: list[str] = []
    seen: set[str] = set()
    for name in req.names:
        if name in valid and name not in seen:
            names.append(name)
            seen.add(name)
    _save_media_order(names)
    return {"ok": True, "names": names}


@router.post("/api/media/remove")
def api_media_remove(req: MediaRemoveReq) -> dict[str, Any]:
    raw = (req.path or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail="缺少媒体路径")
    root = (OUTPUT_DIR / "uploads").resolve()
    target = Path(raw).expanduser().resolve()
    if target.parent != root or not target.is_file():
        raise HTTPException(status_code=400, detail="只能移除媒体库内的素材")
    fingerprint = _media_file_fingerprint(target)
    deleted: list[str] = []
    for path in list(root.iterdir()):
        if not path.is_file() or path.suffix.lower() != target.suffix.lower():
            continue
        try:
            if _media_file_fingerprint(path) != fingerprint:
                continue
        except OSError:
            continue
        path.unlink(missing_ok=True)
        deleted.append(str(path))
        for sidecar in (root / f"{path.name}.meta.json", path.with_suffix(".meta.json")):
            if sidecar.is_file() and sidecar.parent == root:
                sidecar.unlink(missing_ok=True)
    # 原素材移除时，连带清掉它所有参考图缩放缓存（存在独立 prepared 目录）。
    prep_dir = CACHE_DIR / "prepared"
    if prep_dir.is_dir():
        src_set = set(deleted) | {str(target)}
        for sidecar in prep_dir.glob("*.prep.json"):
            try:
                meta = json.loads(sidecar.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if str(meta.get("src") or "") not in src_set:
                continue
            prep = prep_dir / sidecar.name[:-len(".prep.json")]
            prep.unlink(missing_ok=True)
            sidecar.unlink(missing_ok=True)
            deleted.append(str(prep))
    return {"ok": True, "filename": target.name, "deleted": deleted}


@router.post("/api/media/clear")
def api_media_clear(req: MediaClearReq) -> dict[str, Any]:
    """清空媒体库素材及其参考图缩放缓存。media_type='image' 仅清图片，空则清全部媒体。"""
    root = (OUTPUT_DIR / "uploads").resolve()
    only = (req.media_type or "").strip().lower()
    if only and only not in ("image", "video", "audio"):
        raise HTTPException(status_code=400, detail="无效的媒体类型")
    deleted: list[str] = []
    removed_names: set[str] = set()
    if root.is_dir():
        for path in list(root.iterdir()):
            if not path.is_file():
                continue
            kind = _media_type_for_filename(path.name)
            if not kind or (only and kind != only):
                continue
            removed_names.add(path.name)
            path.unlink(missing_ok=True)
            deleted.append(str(path))
            for sidecar in (root / f"{path.name}.meta.json", path.with_suffix(".meta.json")):
                if sidecar.is_file() and sidecar.parent == root:
                    sidecar.unlink(missing_ok=True)
                    deleted.append(str(sidecar))
        order = [n for n in _load_media_order() if n not in removed_names]
        if order:
            _save_media_order(order)
        elif MEDIA_ORDER_FILE.is_file():
            MEDIA_ORDER_FILE.unlink(missing_ok=True)
    # 参考图缩放缓存（cache/prepared）随原素材一并清理；清全部时整目录清空。
    prep_dir = CACHE_DIR / "prepared"
    if prep_dir.is_dir():
        for sidecar in list(prep_dir.glob("*.prep.json")):
            try:
                meta = json.loads(sidecar.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if only:
                src = str(meta.get("src") or "")
                src_kind = _media_type_for_filename(Path(src).name) if src else ""
                if not src_kind:
                    src_kind = _media_type_for_filename(str(meta.get("name") or ""))
                if src_kind != only:
                    continue
            prep = prep_dir / sidecar.name[:-len(".prep.json")]
            prep.unlink(missing_ok=True)
            sidecar.unlink(missing_ok=True)
            deleted.append(str(prep))
    return {"ok": True, "media_type": only or "all", "deleted": deleted, "count": len(deleted)}


@router.get("/api/gallery")
def api_gallery(kind: str = "") -> dict[str, Any]:
    want = (kind or "").strip().lower()
    if want == "swap":
        want = "video"
    per_kind_limit = 40 if want in ("video", "image", "upscale") else 24
    items: list[dict[str, Any]] = []
    for folder, item_kind in (("upscales", "upscale"), ("videos", "video"), ("images", "image")):
        if want in ("video", "image", "upscale") and item_kind != want:
            continue
        d = OUTPUT_DIR / folder
        if not d.is_dir():
            continue
        folder_items: list[dict[str, Any]] = []
        for p in d.iterdir():
            if p.suffix.lower() not in (".png", ".jpg", ".webp", ".mp4"):
                continue
            if p.name.endswith("_orig_ref.mp4") or _SEG_TMP_RE.search(p.name):
                continue
            orig_pair = d / f"{p.stem}_orig_ref.mp4"
            meta_file = p.with_suffix(".meta.json")
            meta_obj: dict[str, Any] = {}
            if meta_file.is_file():
                try:
                    meta_obj = json.loads(meta_file.read_text(encoding="utf-8"))
                except Exception:
                    meta_obj = {}
            folder_items.append({
                "kind": item_kind,
                "name": p.name,
                "path": str(p),
                "url": f"/outputs/{folder}/{p.name}",
                "orig_url": f"/outputs/{folder}/{orig_pair.name}" if orig_pair.is_file() else "",
                "mtime": p.stat().st_mtime,
                "time_str": datetime.datetime.fromtimestamp(p.stat().st_mtime).strftime("%m-%d %H:%M"),
                "size_mb": round(p.stat().st_size / (1024**2), 2),
                "thumb": (f"/api/gallery/thumb?name={quote(p.name, safe='')}&kind={item_kind}"
                          if p.suffix.lower() == ".mp4" else f"/outputs/{folder}/{p.name}"),
                "elapsed_sec": meta_obj.get("elapsed_sec"),
                "created_at": meta_obj.get("created_at", ""),
                "meta": meta_obj,
            })
        folder_items.sort(key=lambda x: x["mtime"], reverse=True)
        items.extend(folder_items[:per_kind_limit])
    items.sort(key=lambda x: x["mtime"], reverse=True)
    return {"items": items}


@router.get("/api/gallery/thumb")
def api_gallery_thumb(name: str, kind: str = "") -> FileResponse:
    """视频作品的首帧静态图，抽一次后缓存；图片作品直接返回原图。"""
    safe = Path(name).name
    folder = ""
    src: Path | None = None
    # uploads holds media-library items; the other folders hold generated works.
    for d, k in (("uploads", "upload"), ("upscales", "upscale"), ("videos", "video"), ("images", "image")):
        if kind and kind != k:
            continue
        cand = OUTPUT_DIR / d / safe
        if cand.is_file():
            src, folder = cand, d
            break
    if src is None:
        raise HTTPException(status_code=404, detail="作品不存在")
    if src.suffix.lower() not in MEDIA_VIDEO_EXTS:
        return FileResponse(str(src))
    cache_dir = CACHE_DIR / "thumbs"
    cache_dir.mkdir(parents=True, exist_ok=True)
    thumb = cache_dir / f"{folder}_{Path(safe).stem}.jpg"
    if not thumb.is_file() or thumb.stat().st_mtime < src.stat().st_mtime:
        ffmpeg = find_tool("ffmpeg")
        if not ffmpeg:
            raise HTTPException(status_code=400, detail="抽取首帧需要 FFmpeg，请先配置运行环境")
        try:
            proc = subprocess.run(
                [ffmpeg, "-y", "-v", "error", "-ss", "0.1", "-i", str(src),
                 "-frames:v", "1", "-q:v", "4", str(thumb)],
                capture_output=True, timeout=30,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            if proc.returncode != 0 or not thumb.is_file() or thumb.stat().st_size == 0:
                thumb.unlink(missing_ok=True)
                raise HTTPException(status_code=400, detail="无法抽取视频首帧")
        except subprocess.TimeoutExpired:
            thumb.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail="抽取视频首帧超时")
    return FileResponse(str(thumb), media_type="image/jpeg")


@router.post("/api/gallery/delete")
def api_gallery_delete(req: DeleteGalleryReq) -> dict[str, Any]:
    folder_map = {"swap": "videos", "video": "videos", "image": "images", "upscale": "upscales"}
    folder = folder_map.get(req.kind)
    if not folder:
        raise HTTPException(status_code=400, detail="无效的作品类型")
    name = req.name.strip()
    if not name or "/" in name or "\\" in name or ".." in name or Path(name).name != name:
        raise HTTPException(status_code=400, detail="无效的文件名")
    base_dir = (OUTPUT_DIR / folder).resolve()
    target = (base_dir / name).resolve()
    if target.parent != base_dir or not target.is_file():
        raise HTTPException(status_code=404, detail="找不到指定作品文件")
    deleted: list[str] = []
    try:
        target.unlink()
        deleted.append(target.name)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"删除文件失败：{exc}") from exc
    meta_sidecar = target.with_suffix(".meta.json")
    if meta_sidecar.is_file():
        meta_sidecar.unlink(missing_ok=True)
    return {"ok": True, "deleted": deleted}


@router.post("/api/open-folder")
def api_open_folder(req: OpenFolderReq | None = None) -> dict[str, Any]:
    target = OUTPUT_DIR
    select_file = False
    if req and req.path.strip():
        candidate = Path(req.path.strip()).expanduser().resolve()
        in_outputs = False
        try:
            candidate.relative_to(OUTPUT_DIR.resolve())
            in_outputs = True
        except ValueError:
            pass
        if req.select and candidate.is_file() and in_outputs:
            target, select_file = candidate, True
        elif candidate.is_dir():
            target = candidate
    if os.name == "nt":
        subprocess.Popen(["explorer", f"/select,{target}"] if select_file else ["explorer", str(target)])
    return {"ok": True, "path": str(target), "selected": select_file}


@router.post("/api/open-image")
def api_open_image(req: OpenImageReq) -> dict[str, Any]:
    """用系统默认看图程序打开一张成品图片（仅允许输出目录内的图片文件）。"""
    raw = (req.path or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail="缺少图片路径")
    candidate = Path(raw).expanduser().resolve()
    try:
        candidate.relative_to(OUTPUT_DIR.resolve())
    except ValueError:
        raise HTTPException(status_code=400, detail="只允许打开输出目录内的图片")
    if not candidate.is_file():
        raise HTTPException(status_code=404, detail="图片不存在")
    if os.name == "nt":
        os.startfile(str(candidate))
    return {"ok": True, "path": str(candidate)}
