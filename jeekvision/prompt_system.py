"""系统提示词管理：内置 MiniMax-H3 官方 guide + 本地目录里的自定义提示词。

目录里每个 .txt/.md 文件就是一个可选系统提示词，下拉名称直接取文件名。
默认使用官方 Ref2VA 六段式 guide；用户可切换目录里的其他文件。
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

# 目录放在项目根，和 outputs/ 同级；可被环境变量覆盖以便用户挪走整个目录。
def _dir() -> Path:
    raw = (os.environ.get("JEEK_SYSTEM_PROMPTS_DIR") or "").strip().strip('"')
    return Path(raw).expanduser() if raw else Path(__file__).resolve().parent.parent / "system_prompts"

PROMPT_DIR = _dir()
EXTS = (".txt", ".md")

# 官方文件识别关键字（文件名包含即命中）。
_OFFICIAL = {
    "fl2va": ("lf2va", "首尾帧"),
    "ref": ("ref2va", "六段"),
    "video": ("视频通用", "base-en"),
    "image_edit": ("i2i", "编辑图像", "image-edit"),
    "image_t2i": ("t2i", "文生图", "image-t2i"),
    "common": ("通用规则", "common"),
}
DEFAULT_PROMPT = "02 Ref2VA 六段式 SixSection.txt"
AUTO_VALUE = "__official_auto__"
CUSTOM_VALUE = "__custom__"

# 旧版文件名 → 新版：升级后老配置里的旧名自动映射到改名后的文件。
LEGACY_NAMES = {
    "官方1 - LF2VA 首尾帧生视频.txt": "01 LF2VA 首尾帧 FirstLast.txt",
    "官方2 - Ref2VA 参考生视频（六段式结构）.txt": "02 Ref2VA 六段式 SixSection.txt",
    "官方3 - T2VA+I2VA 视频通用三段式（文生视频、图生视频）.txt": "03 Video 视频通用 General.txt",
    "官方4 - T2I文生图.txt": "04 T2I 文生图 TextToImage.txt",
    "官方5 - I2I编辑图像.txt": "05 I2I 编辑图像 ImageEdit.txt",
    "通用规则.md": "06 Common 通用规则 Common.md",
}


def canon_name(name: str) -> str:
    """把旧版文件名归一到新版；其余原样返回。"""
    return LEGACY_NAMES.get((name or "").strip(), name)


def ensure_dir() -> Path:
    PROMPT_DIR.mkdir(parents=True, exist_ok=True)
    return PROMPT_DIR


def _safe_name(name: str) -> Path | None:
    """只接受纯文件名，拒绝任何路径穿越。"""
    name = (name or "").strip()
    if not name or Path(name).name != name or name.startswith("."):
        return None
    if not name.lower().endswith(EXTS):
        return None
    return PROMPT_DIR / name


def list_prompts() -> list[dict[str, Any]]:
    ensure_dir()
    out: list[dict[str, Any]] = []
    for p in sorted(PROMPT_DIR.iterdir(), key=lambda x: x.name.lower()):
        if not p.is_file() or not p.name.lower().endswith(EXTS):
            continue
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        if not text.strip():
            continue
        out.append({
            "name": p.name,
            "size": p.stat().st_size,
            "chars": len(text),
            "official": bool(detect_official(p.name)),
        })
    return out


def read_prompt(name: str) -> str:
    name = canon_name(name)
    p = _safe_name(name)
    if p is None or not p.is_file():
        raise FileNotFoundError(f"找不到系统提示词文件：{name}")
    return p.read_text(encoding="utf-8", errors="replace")


def save_prompt(name: str, content: str) -> str:
    ensure_dir()
    p = _safe_name(name)
    if p is None:
        raise ValueError("文件名无效：只支持纯 .txt/.md 文件名")
    p.write_text(content or "", encoding="utf-8")
    return p.name


def detect_official(name: str) -> str:
    """返回 official 角色 key；非官方文件返回空串。"""
    low = (name or "").lower()
    for key, needles in _OFFICIAL.items():
        if any(n.lower() in low for n in needles):
            return key
    return ""


def build_system_prompt(mode: str, selection: str = DEFAULT_PROMPT, custom_text: str = "", has_refs: bool = False) -> str:
    """按用户选择组装最终 system prompt。

    selection: 具体文件名 / __custom__ 自定义文本；旧配置里的 __official_auto__ 按默认 Ref2VA 处理。
    """
    common = ""
    try:
        for item in list_prompts():
            if detect_official(item["name"]) == "common":
                common = read_prompt(item["name"]).strip()
                break
    except OSError:
        pass

    if selection == CUSTOM_VALUE:
        return (custom_text or "").strip()

    name = selection if selection and selection != AUTO_VALUE else DEFAULT_PROMPT
    try:
        chosen = read_prompt(name).strip()
    except FileNotFoundError:
        try:
            chosen = read_prompt(DEFAULT_PROMPT).strip()
        except FileNotFoundError:
            chosen = ""
    role = detect_official(name)
    if role and role != "common" and common:
        return f"{common}\n\n--- OFFICIAL H3 GUIDE ---\n\n{chosen}"
    return chosen
