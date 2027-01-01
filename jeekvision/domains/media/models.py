# -*- coding: utf-8 -*-
"""媒体与助手请求模型：素材库 / 画廊 / 配方 / 工作流 / LLM 提示词助手。"""
from typing import Any

from pydantic import BaseModel

from jeekvision.prompt_system import DEFAULT_PROMPT


class MediaRemoveReq(BaseModel):
    path: str = ""


class OpenFolderReq(BaseModel):
    path: str = ""
    select: bool = False


class OpenImageReq(BaseModel):
    path: str = ""


class MediaClearReq(BaseModel):
    media_type: str = ""  # image=仅清图片；空=清全部媒体


class MediaOrderReq(BaseModel):
    names: list[str] = []


class AnalyzeMediaReq(BaseModel):
    role_image: str = ""
    guide_video: str = ""
    include_bg: bool = False  # 动作迁移需要同时识别参考图背景/场景/光影


class RewriteSwapPromptReq(BaseModel):
    prompt: str = ""
    role_images: list[str] = []
    guide_video: str = ""  # 兼容旧请求；AI 改写只读取参考图，不上传视频帧
    swap_engine: str = "viggle_swap"  # viggle_swap（人物替换）| motion_transfer（动作迁移）| ref2va（旧参考生视频链路）
    asset_type: str = "portrait"  # portrait（角色图）| turnaround（三视图）
    lang: str = "zh"  # zh | en — 跟随软件语言输出中文/英文六段式提示词
    base_prompt: str = ""  # 前端本地生成的六段式基础稿，AI 只改写 detailed_description 段


class AiWritePromptReq(BaseModel):
    mode: str = "image"  # image | video_standard | video_multiref | video_fl2va
    images: list[str] = []
    frame_role: str = ""
    other_refs: list[str] = []
    user_text: str = ""
    seconds: float = 5.0
    window_beats: int = 1


class PolishPromptReq(BaseModel):
    mode: str  # image | video_base | video_multiref | video_fl2va | swap
    raw_text: str
    has_ref_image: bool = False
    blur_mode: str = "none"
    keep_bg: bool = True
    char_type: str = "realistic"
    prompt_style: str = "concise"
    is_turnaround: bool = False
    extra_ref_count: int = 0
    target_desc: str = ""
    seconds: float = 5.0
    window_beats: int = 1
    # 系统提示词：具体文件名 / __custom__ 自定义
    system_prompt: str = DEFAULT_PROMPT
    custom_system_prompt: str = ""
    llm_max_tokens: int | None = None
    # 参考素材：llm_media_mode = off | compress | full
    llm_media_mode: str = "off"
    images: list[str] = []
    videos: list[str] = []


class SystemPromptSaveReq(BaseModel):
    name: str
    content: str = ""


class LlmTestReq(BaseModel):
    llm_api_base: str = ""
    llm_api_key: str = ""
    llm_model: str = ""


class LlmModelsReq(BaseModel):
    llm_api_base: str = ""
    llm_api_key: str = ""
    llm_provider: str = ""


class ComfyParseReq(BaseModel):
    raw_json: str


class SaveRecipeReq(BaseModel):
    id: str = ""
    name: str
    desc: str = ""
    badge: str = "已保存配方"
    source: str = "custom"
    params: dict[str, Any]


class WorkflowSaveReq(BaseModel):
    filename: str
    data: dict[str, Any]


class WorkflowLoadReq(BaseModel):
    filename: str


class WorkflowRenameReq(BaseModel):
    old_filename: str
    new_filename: str


class PromptItemReq(BaseModel):
    kind: str = "video"  # video | swap | image
    text: str = ""
    title: str = ""
    source: str = ""  # ai | "" (manual)


class DeleteGalleryReq(BaseModel):
    kind: str
    name: str


class MediaFromOutputReq(BaseModel):
    kind: str = ""  # image | video | swap
    name: str = ""
