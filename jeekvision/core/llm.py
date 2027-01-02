# -*- coding: utf-8 -*-
"""LLM / 视觉模型助手：接口 URL 构造、配置判定、视觉模型识别与响应解析。

供 media 域路由（routes_llm / routes_vision / routes_promptgen）与生成链路共用。"""
from __future__ import annotations

import json
import re
from typing import Any
from urllib.parse import urlparse

import requests
from fastapi import HTTPException

from jeekvision.core.state import ROOT_DIR


def _llm_is_local(base_url: str) -> bool:
    try:
        host = (urlparse(base_url.strip()).hostname or "").lower()
    except Exception:
        return False
    return host in ("localhost", "127.0.0.1", "0.0.0.0", "::1") or host.endswith(".local")


def _llm_configured(cfg: dict[str, Any]) -> bool:
    base = (cfg.get("llm_api_base") or "").strip()
    key = (cfg.get("llm_api_key") or "").strip()
    return bool(base) and (bool(key) or _llm_is_local(base))


def _llm_chat_url(base_url: str) -> str:
    url = base_url.strip().rstrip("/")
    if not url.endswith("/chat/completions"):
        url = url + "/chat/completions"
    return url


def _llm_models_url(base_url: str) -> str:
    url = base_url.strip().rstrip("/")
    if url.endswith("/chat/completions"):
        url = url[: -len("/chat/completions")]
    if not url.endswith("/models"):
        url = url + "/models"
    return url


def _llm_preset_models(base_url: str, provider_id: str = "") -> list[str]:
    """预设服务商的常用模型，含接口列表之外的免费与视觉模型。"""
    try:
        data = json.loads((ROOT_DIR / "llm-providers.json").read_text(encoding="utf-8"))
        providers = data.get("providers", [])
    except Exception:
        return []
    base = base_url.strip().rstrip("/")
    picked = None
    for p in providers:
        if not isinstance(p, dict):
            continue
        if provider_id and str(p.get("id") or "") == provider_id:
            picked = p
            break
        if not provider_id and base and str(p.get("baseUrl") or "").strip().rstrip("/") == base:
            picked = p
            break
    if not picked:
        return []
    return [str(m).strip() for m in (picked.get("extraModels") or []) if str(m).strip()]


_VISION_NAME_TOKENS = (
    "vl", "vision", "4v", "5v", "6v", "7v", "4o", "gpt-4.1", "claude", "gemini",
    "qwen-vl", "vl-max", "vl-plus", "llava", "gemma3", "pixtral", "minicpm-v",
)


def _looks_vision_model(model: str) -> bool:
    m = (model or "").strip().lower()
    return bool(m) and any(t in m for t in _VISION_NAME_TOKENS)


def _norm_llm_base(base_url: str) -> str:
    return (base_url or "").strip().rstrip("/").lower().replace("://localhost:", "://127.0.0.1:")


def _vision_model_candidates(cfg: dict[str, Any], model_name: str) -> list[str]:
    """返回可用于看图识别的候选模型（优先免费 flash 视觉模型），不修改用户配置。"""
    out: list[str] = []
    is_local = _llm_is_local(str(cfg.get("llm_api_base") or ""))
    def add(m: str) -> None:
        m = str(m or "").strip()
        if not m or m in out:
            return
        if not is_local and _looks_text_only_model(m):
            return
        out.append(m)
    base = _norm_llm_base(str(cfg.get("llm_api_base") or ""))
    prov = (cfg.get("llm_provider") or "").strip().lower()
    cands: list[str] = []
    try:
        data = json.loads((ROOT_DIR / "llm-providers.json").read_text(encoding="utf-8"))
        for item in data.get("providers", []):
            if not isinstance(item, dict):
                continue
            iid = str(item.get("id") or "").strip().lower()
            ibase = _norm_llm_base(str(item.get("baseUrl") or ""))
            if (prov and iid == prov) or (base and ibase and base.startswith(ibase)):
                cands = [str(x).strip() for x in (item.get("visionModels") or []) if str(x).strip()]
                break
    except Exception:
        pass
    cached = [str(x).strip() for x in (cfg.get("llm_cached_models") or []) if str(x).strip()]
    cur = str(model_name or "").strip()
    if cur and (is_local or not _looks_text_only_model(cur)):
        add(cur)
    if is_local:
        # 本地接口先走服务商视觉预设，再按名字挑出缓存里的多模态模型，最后才兜底其余模型。
        for m in cands:
            add(m)
        for m in cached:
            if _looks_vision_model(m):
                add(m)
        for m in cached:
            add(m)
        return out
    # 免费/低成本 flash 视觉模型优先，避免余额不足
    for m in cands:
        if "flash" in m.lower():
            add(m)
    # 优先顺序：直接看图、不带 thinking 的纯视觉 flash
    for m in cands:
        if "thinking" not in m.lower() and "flashx" not in m.lower() and "flash" not in m.lower():
            add(m)
    for m in cands:
        add(m)
    for m in cached:
        add(m)
    return out


def _resolve_vision_model(cfg: dict[str, Any], model_name: str) -> str:
    cs = _vision_model_candidates(cfg, model_name)
    return cs[0] if cs else ""


def _looks_text_only_model(model: str) -> bool:
    """已知纯文本模型：收到图片消息会被供应商以 1210 / content.type 拒绝。"""
    m = (model or "").strip().lower()
    if not m:
        return False
    # 视觉模型通用标识
    if any(t in m for t in _VISION_NAME_TOKENS):
        return False
    # 已知纯文本系列
    return any(m.startswith(p) for p in (
        "glm-4-flash", "glm-4.5", "glm-4.6", "glm-4.7", "glm-5", "deepseek", "moonshot",
        "qwen-plus", "qwen-max", "qwen-turbo", "ernie", "baichuan", "step-", "hunyuan",
        "minimax-text", "gpt-3.5", "gpt-4-", "gpt-4.1-mini", "o1", "o3",
    ))


def _vision_model_hint(provider: str = "") -> str:
    """给出当前服务商可切换的视觉模型示例，取自 provider 清单。"""
    p = (provider or "").strip().lower()
    try:
        data = json.loads((ROOT_DIR / "llm-providers.json").read_text(encoding="utf-8"))
        for item in data.get("providers", []):
            if isinstance(item, dict) and str(item.get("id") or "").lower() == p:
                vm = [str(x).strip() for x in (item.get("visionModels") or []) if str(x).strip()]
                if vm:
                    return "请切到支持看图的模型，例如 " + " / ".join(vm[:2])
                break
    except Exception:
        pass
    if p == "deepseek":
        return "DeepSeek 暂无看图模型，请换用智谱 glm-4.6v-flash 或阿里 qwen-vl-max"
    return "请换成名称含 vl / vision / 4v / 6v 的看图模型"


def _llm_headers(api_key: str) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    k = api_key.strip()
    if k:
        headers["Authorization"] = f"Bearer {k}"
    return headers


def _extract_llm_content(data: dict[str, Any]) -> str:
    choices = data.get("choices") or []
    if not choices:
        return ""
    msg = choices[0].get("message") or {}
    content = msg.get("content")
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts = [str(p.get("text", "")) for p in content if isinstance(p, dict) and p.get("type") == "text"]
        return "\n".join(parts).strip()
    return ""


def _parse_llm_json(raw: str) -> dict[str, Any]:
    """从模型输出中取出 JSON 对象。推理模型把思考过程写进正文时，前面可能夹着花括号或整段分析，
    这里逐个扫描平衡的 {...} 对象，返回第一个能解析成 dict 的。"""
    txt = re.sub(r"<think(?:ing)?>.*?</think(?:ing)?>", "", raw or "", flags=re.S | re.I).strip()

    def _try(s: str) -> dict[str, Any] | None:
        s = (s or "").strip()
        if not s.startswith("{"):
            return None
        try:
            obj = json.loads(s)
        except Exception:
            return None
        return obj if isinstance(obj, dict) else None

    whole = _try(txt)
    if whole is not None:
        return whole
    for fence in re.findall(r"```(?:json)?\s*(\{.*?\})\s*```", txt, flags=re.S | re.I):
        obj = _try(fence)
        if obj is not None:
            return obj
    starts = [m.start() for m in re.finditer(r"\{", txt)][:16]
    for s_idx in starts:
        depth = 0
        in_str = False
        esc = False
        for i in range(s_idx, len(txt)):
            ch = txt[i]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
                continue
            if ch == '"':
                in_str = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    obj = _try(txt[s_idx : i + 1])
                    if obj is not None:
                        return obj
                    break
    raise ValueError("no valid JSON object found in model output")









_VISION_MODEL_HINT = "请到右上角『设置』换成支持看图的模型（如 qwen-vl-max、glm-4.5v、gpt-4o-mini）。"


def _vision_error(resp: requests.Response, model_name: str, provider: str = "") -> HTTPException:
    snippet = resp.text[:200].strip()
    if resp.status_code in (400, 404, 422):
        if "1210" in snippet or "content.type" in snippet:
            hint = _vision_model_hint(provider)
            return HTTPException(
                status_code=400,
                detail=f"当前模型「{model_name}」是纯文本模型，不能看图（接口错误 1210）。{hint}。",
            )
        return HTTPException(
            status_code=400,
            detail=f"当前模型「{model_name}」不支持看图或名称有误。{_VISION_MODEL_HINT}（返回 {resp.status_code}：{snippet}）",
        )
    return HTTPException(status_code=502, detail=f"视觉模型返回错误 ({resp.status_code})：{snippet}")
