# -*- coding: utf-8 -*-
"""RefMod API 路由：RefMod 管理。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from jeekvision.domains.refmod.models import (
    DeleteRefModReq, RefModBuildReq, RenameRefModReq,
)
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from jeekvision import refmod_tool
from pathlib import Path
from typing import Any
import os
import subprocess

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core import state
from jeekvision.core.config import (
    load_config,
)
from jeekvision.core.engine import (
    get_cached_doctor,
)

router = APIRouter()


# ==============================================================================
# RefMod: bake reference images into a reusable character-modulation file
# ==============================================================================
@router.get("/api/refmods")
def api_refmods_list() -> dict[str, Any]:
    cfg = load_config()
    items = refmod_tool.list_refmods(str(cfg.get("models_dir", "")))
    return {"ok": True, "items": items}


@router.post("/api/refmods/build")
def api_refmods_build(req: RefModBuildReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先配置模型目录")
    refs = [str(p).strip().strip('"') for p in req.refs if str(p).strip()]
    if not refs:
        raise HTTPException(status_code=400, detail="请至少上传一张参考图")
    for p in refs:
        if not Path(p).is_file():
            raise HTTPException(status_code=400, detail=f"参考图不存在：{p}")
    good, err = refmod_tool.valid_name(req.name)
    if not good:
        raise HTTPException(status_code=400, detail=err)
    final_name = refmod_tool.unique_name(req.name.strip(), str(cfg["models_dir"]))
    if req.dtype not in ("f16", "bf16", "f32"):
        raise HTTPException(status_code=400, detail="精度只能是 f16 / bf16 / f32")
    if req.mask.strip() and not Path(req.mask.strip()).is_file():
        raise HTTPException(status_code=400, detail=f"蒙版图不存在：{req.mask}")
    # 低显存机器：按当前可用显存算保守预算，绕过引擎 preflight 的 OOM 退出（制作失败的真实原因）。
    doc = get_cached_doctor(str(cfg.get("models_dir", "")), max_age=20.0)
    vram_budget = refmod_tool.pick_vram_budget(
        float(doc.get("vram_total_gb") or 0), float(doc.get("vram_free_gb") or 0)
    )
    started = refmod_tool.start(
        tela_exe=str(state.TELA_EXE),
        models_dir=str(cfg["models_dir"]),
        refs=refs,
        name=final_name,
        dtype=req.dtype,
        concept=req.concept,
        description=req.description,
        retention=req.retention,
        mask=req.mask,
        device=int(cfg.get("gpu_device") or 0),
        frames=req.frames,
        size=req.size,
        max_seconds=req.max_seconds,
        ref_sizes=req.ref_sizes,
        vram_budget=vram_budget,
    )
    if not started:
        raise HTTPException(status_code=409, detail="已有 RefMod 制作任务在进行中")
    return {"ok": True, "name": final_name}


@router.post("/api/refmods/open-folder")
def api_refmods_open_folder() -> dict[str, Any]:
    """打开 RefMod 存放目录，方便本地管理文件。"""
    cfg = load_config()
    folder = Path(str(cfg.get("models_dir", "")).strip().strip('"')) / "refmods"
    if not folder.is_dir():
        folder.mkdir(parents=True, exist_ok=True)
    try:
        if os.name == "nt":
            subprocess.Popen(["explorer", str(folder)])
        return {"ok": True, "path": str(folder)}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"打开目录失败：{exc}")


@router.get("/api/refmods/thumb")
def api_refmods_thumb(name: str) -> FileResponse:
    """返回 RefMod 的缩略图（缩略图是 ffmpeg 生成的本地 jpg，不暴露绝对路径给前端）。"""
    cfg = load_config()
    safe = Path(name).name
    thumb = Path(str(cfg.get("models_dir", "")).strip().strip('"')) / "refmods" / "thumbs" / f"{safe}.jpg"
    if not thumb.is_file():
        raise HTTPException(status_code=404, detail="缩略图不存在")
    return FileResponse(str(thumb), media_type="image/jpeg")


@router.post("/api/refmods/rename")
def api_refmods_rename(req: RenameRefModReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先配置模型目录")
    ok, new, err = refmod_tool.rename_refmod(str(cfg["models_dir"]), req.old_name, req.new_name)
    if not ok:
        raise HTTPException(status_code=400, detail=err)
    return {"ok": True, "name": new}


@router.post("/api/refmods/delete")
def api_refmods_delete(req: DeleteRefModReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先配置模型目录")
    ok, err = refmod_tool.delete_refmod(str(cfg["models_dir"]), req.name)
    if not ok:
        raise HTTPException(status_code=400, detail=err)
    return {"ok": True}


@router.get("/api/refmods/status")
def api_refmods_status(since: int = 0) -> dict[str, Any]:
    return refmod_tool.snapshot(since=since)


@router.post("/api/refmods/stop")
def api_refmods_stop() -> dict[str, Any]:
    refmod_tool.stop()
    return {"ok": True}
