# -*- coding: utf-8 -*-
"""媒体与助手 API 路由：LLM 供应商与连通性。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from jeekvision.domains.media.models import (
    LlmModelsReq, LlmTestReq, SystemPromptSaveReq,
)
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from jeekvision import prompt_system
from typing import Any
import json
import requests
import time

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core.state import (
    ROOT_DIR,
)
from jeekvision.core.config import (
    load_config,
)
# 以下为计划编译 / worker / TASKS 等生成机制（P2 后续阶段迁出）
from jeekvision.core.llm import (
    _extract_llm_content,
    _llm_chat_url,
    _llm_headers,
    _llm_is_local,
    _llm_models_url,
    _llm_preset_models,
)

router = APIRouter()


@router.get("/api/llm/providers")
def api_llm_providers() -> dict[str, Any]:
    """AI 强化窗口的提供商预设：base URL / 默认模型 / 申请网址。"""
    path = ROOT_DIR / "llm-providers.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        providers = data.get("providers", [])
    except Exception:
        providers = []
    return {"ok": True, "providers": providers}


@router.get("/api/system-prompts")
def api_system_prompts() -> dict[str, Any]:
    """列出系统提示词文件（内置官方 guide + 用户放进目录的文件）。"""
    try:
        items = prompt_system.list_prompts()
        return {"ok": True, "dir": str(prompt_system.PROMPT_DIR), "auto": prompt_system.AUTO_VALUE,
                "custom": prompt_system.CUSTOM_VALUE, "items": items}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"读取系统提示词目录失败：{exc}") from exc


@router.get("/api/system-prompt/content")
def api_system_prompt_content(name: str = "") -> dict[str, Any]:
    try:
        return {"ok": True, "name": name, "content": prompt_system.read_prompt(name)}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/api/system-prompt/save")
def api_system_prompt_save(req: SystemPromptSaveReq) -> dict[str, Any]:
    try:
        name = prompt_system.save_prompt(req.name, req.content)
        return {"ok": True, "name": name}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/api/llm/test")
def api_llm_test(req: LlmTestReq) -> dict[str, Any]:
    cfg = load_config()
    base = (req.llm_api_base or cfg.get("llm_api_base") or "").strip()
    key = (req.llm_api_key if req.llm_api_key != "" else (cfg.get("llm_api_key") or "")).strip()
    model = (req.llm_model or cfg.get("llm_model") or "").strip()
    if not base:
        raise HTTPException(status_code=400, detail="请先填写接口地址（Base URL）")
    if not key and not _llm_is_local(base):
        raise HTTPException(status_code=400, detail="请填写 API Key（本地 Ollama / LM Studio 可留空）")
    if not model:
        raise HTTPException(status_code=400, detail="请先填写模型名称")

    t0 = time.monotonic()
    try:
        resp = requests.post(
            _llm_chat_url(base),
            headers=_llm_headers(key),
            json={"model": model, "messages": [{"role": "user", "content": "Reply with OK only."}], "max_tokens": 64, "temperature": 0},
            timeout=30,
        )
    except requests.exceptions.Timeout as exc:
        raise HTTPException(status_code=504, detail="连接超时（30秒），请检查网络或接口地址。") from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"无法连接到接口：{exc}") from exc

    latency_ms = int((time.monotonic() - t0) * 1000)
    if resp.status_code == 401:
        raise HTTPException(status_code=502, detail="鉴权失败 (401)：API Key 无效或已过期。")
    if resp.status_code == 404:
        raise HTTPException(status_code=502, detail="路径或模型不存在 (404)：请检查 Base URL 和模型名。")
    if not resp.ok:
        raise HTTPException(status_code=502, detail=f"接口返回错误 ({resp.status_code})：{resp.text[:200].strip()}")
    try:
        data = resp.json()
    except Exception as exc:
        raise HTTPException(status_code=502, detail="接口返回的不是有效 JSON。") from exc
    return {"ok": True, "model": data.get("model") or model, "reply": _extract_llm_content(data)[:60], "latency_ms": latency_ms}


@router.post("/api/llm/models")
def api_llm_models(req: LlmModelsReq) -> dict[str, Any]:
    cfg = load_config()
    base = (req.llm_api_base or cfg.get("llm_api_base") or "").strip()
    key = (req.llm_api_key if req.llm_api_key != "" else (cfg.get("llm_api_key") or "")).strip()
    if not base:
        raise HTTPException(status_code=400, detail="请先填写接口地址（Base URL）")
    if not key and not _llm_is_local(base):
        raise HTTPException(status_code=400, detail="请先填写 API Key")
    try:
        resp = requests.get(_llm_models_url(base), headers=_llm_headers(key), timeout=15)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"拉取模型列表失败：{exc}") from exc
    if not resp.ok:
        raise HTTPException(status_code=502, detail=f"该服务商不支持拉取模型列表 ({resp.status_code})，请手动填写模型名称。")
    try:
        data = resp.json()
        raw_items = data.get("data") if isinstance(data, dict) else (data if isinstance(data, list) else [])
        ids = {str(m.get("id") or m.get("name") or "").strip() for m in raw_items if isinstance(m, dict)}
        api_models = sorted(i for i in ids if i)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"解析模型列表失败：{exc}") from exc
    preset = set(_llm_preset_models(base, (req.llm_provider or "").strip()))
    added = sorted(preset - set(api_models))
    models = sorted(set(api_models) | preset)
    return {"ok": True, "models": models[:300], "api_count": len(api_models), "preset_count": len(added), "preset_added": added}
