# -*- coding: utf-8 -*-
"""媒体与助手 API 路由：工作流、提示词库、配方。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from jeekvision.domains.media.models import (
    ComfyParseReq, PromptItemReq, SaveRecipeReq, WorkflowRenameReq, WorkflowSaveReq,
)
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from typing import Any
import datetime
import json
import os
import subprocess
import time
import uuid

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core.config import (
    load_config,
)
from jeekvision.core.engine import (
    run_tela_doctor,
)
from jeekvision.core.prompts import (
    BUILTIN_RECIPES,
    WORKFLOWS_DIR,
    WORKFLOW_EXT,
    _SESSION_PROMPTS,
    _SESSION_PROMPTS_LOCK,
    _VALID_PROMPT_KINDS,
    _prompt_short_title,
    _workflow_path,
    list_prompts_payload,
    load_saved_prompts,
    load_user_recipes,
    record_session_prompt,
    save_saved_prompts,
    save_user_recipes,
)
# 以下为计划编译 / worker / TASKS 等生成机制（P2 后续阶段迁出）
from jeekvision.core.loraopts import validate_knots_csv
from jeekvision.core.workflow_parse import _parse_comfy_workflow_json

router = APIRouter()


@router.get("/api/prompts")
def api_list_prompts(kind: str = "") -> dict[str, Any]:
    return list_prompts_payload(kind)


@router.post("/api/prompts/temp")
def api_record_temp_prompt(req: PromptItemReq) -> dict[str, Any]:
    item = record_session_prompt(req.kind, req.text, req.source)
    payload = list_prompts_payload()
    return {"ok": True, "item": item, **payload}


@router.delete("/api/prompts/temp/{prompt_id}")
def api_delete_temp_prompt(prompt_id: str) -> dict[str, Any]:
    with _SESSION_PROMPTS_LOCK:
        _SESSION_PROMPTS[:] = [p for p in _SESSION_PROMPTS if p.get("id") != prompt_id]
    return {"ok": True, **list_prompts_payload()}


@router.post("/api/prompts/saved")
def api_save_prompt(req: PromptItemReq) -> dict[str, Any]:
    kind = (req.kind or "").strip().lower()
    text = (req.text or "").strip()
    if kind not in _VALID_PROMPT_KINDS:
        raise HTTPException(status_code=400, detail="无效的提示词类型")
    if not text:
        raise HTTPException(status_code=400, detail="请先输入提示词内容")
    saved = load_saved_prompts()
    now_str = datetime.datetime.now().strftime("%m-%d %H:%M")
    existing = next((p for p in saved if p["kind"] == kind and p["text"] == text), None)
    if existing:
        if req.title.strip():
            existing["title"] = req.title.strip()[:48]
        existing["saved_at"] = now_str
        saved = [existing] + [p for p in saved if p["id"] != existing["id"]]
        entry = existing
    else:
        entry = {
            "id": f"prm_{int(time.time() * 1000)}_{uuid.uuid4().hex[:4]}",
            "kind": kind,
            "title": (req.title or "").strip()[:48] or _prompt_short_title(text),
            "text": text,
            "saved_at": now_str,
        }
        saved.insert(0, entry)
    save_saved_prompts(saved)
    return {"ok": True, "item": entry, **list_prompts_payload()}


@router.delete("/api/prompts/saved/{prompt_id}")
def api_delete_saved_prompt(prompt_id: str) -> dict[str, Any]:
    saved = [p for p in load_saved_prompts() if p.get("id") != prompt_id]
    save_saved_prompts(saved)
    return {"ok": True, **list_prompts_payload()}


@router.get("/api/recipes")
def api_list_recipes() -> dict[str, Any]:
    return {"recipes": BUILTIN_RECIPES + load_user_recipes()}


@router.post("/api/recipes")
def api_save_recipe(req: SaveRecipeReq) -> dict[str, Any]:
    name = req.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="请填写配方名称")
    knots_raw = str(req.params.get("knots") or "").strip()
    if knots_raw:
        try:
            req.params["knots"] = validate_knots_csv(knots_raw)
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    user_list = load_user_recipes()
    rid = req.id.strip() or f"custom_{int(time.time() * 1000)}"
    if any(b["id"] == rid for b in BUILTIN_RECIPES):
        rid = f"custom_{int(time.time() * 1000)}"
    entry = {
        "id": rid,
        "name": name,
        "builtin": False,
        "badge": req.badge.strip() or "已保存配方",
        "source": req.source or "custom",
        "desc": req.desc.strip() or "用户自定义/工作流导入采样配方",
        "saved_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"),
        "params": req.params,
    }
    user_list = [r for r in user_list if r.get("id") != rid]
    user_list.insert(0, entry)
    save_user_recipes(user_list)
    return {"ok": True, "recipe": entry, "recipes": BUILTIN_RECIPES + user_list}


@router.delete("/api/recipes/{recipe_id}")
def api_delete_recipe(recipe_id: str) -> dict[str, Any]:
    if any(b["id"] == recipe_id for b in BUILTIN_RECIPES):
        raise HTTPException(status_code=400, detail="内置官方配方不可删除")
    user_list = load_user_recipes()
    new_list = [r for r in user_list if r.get("id") != recipe_id]
    save_user_recipes(new_list)
    return {"ok": True, "recipes": BUILTIN_RECIPES + new_list}


@router.post("/api/recipes/parse-comfy")
def api_parse_comfy_recipe(req: ComfyParseReq) -> dict[str, Any]:
    cfg = load_config()
    doc = run_tela_doctor(cfg.get("models_dir", ""))
    return _parse_comfy_workflow_json(req.raw_json, cfg.get("models_dir", ""), gpu_cc=doc.get("gpu_cc", 0))


@router.get("/api/workflow/list")
def api_workflow_list() -> dict[str, Any]:
    items = []
    for p in sorted(WORKFLOWS_DIR.glob("*" + WORKFLOW_EXT), key=lambda x: x.stat().st_mtime, reverse=True):
        st = p.stat()
        items.append({"filename": p.name, "size": st.st_size, "mtime": st.st_mtime})
    return {"items": items, "dir": str(WORKFLOWS_DIR)}


@router.post("/api/workflow/save")
def api_workflow_save(req: WorkflowSaveReq) -> dict[str, Any]:
    target = _workflow_path(req.filename)
    tmp = target.with_suffix(WORKFLOW_EXT + ".tmp")
    payload = {
        "format": "jeekvision-workflow",
        "version": 1,
        "filename": target.name,
        "saved_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "data": req.data,
    }
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(target)
    return {"ok": True, "filename": target.name}


@router.post("/api/workflow/rename")
def api_workflow_rename(req: WorkflowRenameReq) -> dict[str, Any]:
    """真正重命名 workflows/ 下的 .jv 文件（不是另存副本）。同名冲突返回 409。"""
    src = _workflow_path(req.old_filename)
    dst = _workflow_path(req.new_filename)
    if not src.is_file():
        raise HTTPException(status_code=404, detail="原工作流文件不存在")
    if dst.resolve() == src.resolve():
        return {"ok": True, "filename": dst.name, "unchanged": True}
    if dst.is_file():
        raise HTTPException(status_code=409, detail="已存在同名工作流，请换一个名称")
    try:
        doc = json.loads(src.read_text(encoding="utf-8"))
    except Exception:
        doc = {}
    if isinstance(doc, dict):
        doc["filename"] = dst.name
        doc["saved_at"] = datetime.datetime.now().isoformat(timespec="seconds")
        tmp = dst.with_suffix(WORKFLOW_EXT + ".tmp")
        tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(dst)
        src.unlink()
    else:
        src.rename(dst)
    return {"ok": True, "filename": dst.name}


@router.get("/api/workflow/load")
def api_workflow_load(filename: str = "") -> dict[str, Any]:
    target = _workflow_path(filename)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="工作流文件不存在")
    try:
        doc = json.loads(target.read_text(encoding="utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"工作流文件损坏：{exc}") from exc
    return {"ok": True, "filename": target.name, "data": doc.get("data", {})}


@router.delete("/api/workflow/{filename}")
def api_workflow_delete(filename: str) -> dict[str, Any]:
    target = _workflow_path(filename)
    if target.is_file():
        target.unlink()
    return {"ok": True}


@router.post("/api/workflow/open-folder")
def api_workflow_open_folder() -> dict[str, Any]:
    WORKFLOWS_DIR.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        subprocess.Popen(["explorer", str(WORKFLOWS_DIR)])
    return {"ok": True, "path": str(WORKFLOWS_DIR)}
