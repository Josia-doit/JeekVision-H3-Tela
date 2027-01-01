# -*- coding: utf-8 -*-
"""系统管理请求模型：设置 / 环境 / 引擎 / 更新 / 日志 / 量化 / 模型下载 / 缓存。"""
from typing import Any

from pydantic import BaseModel


class ComfySetupReq(BaseModel):
    path: str


class NewbieSetupReq(BaseModel):
    path: str


class ApplyEnvReq(BaseModel):
    mode: str  # comfyui | python | builtin
    path: str = ""  # ComfyUI root, Python exe, or models dir depending on mode
    models_dir: str = ""


class OpenFolderReq(BaseModel):
    path: str = ""
    select: bool = False


class OpenImageReq(BaseModel):
    path: str = ""


class DownloadBundleReq(BaseModel):
    path: str = ""
    precision: str = "auto"  # auto | nvfp4 | int4 | int8
    playstyles: list[str] = ["swap"]  # swap | image | video


class DownloadReq(BaseModel):
    model_ids: list[str]
    target_dir: str = ""


class QuantizeReq(BaseModel):
    src_checkpoint: str
    format: str = "int4"  # int4 | nvfp4
    dst_filename: str = ""


class SettingsReq(BaseModel):
    models_dir: str | None = None
    gpu_device: int | None = None
    vram_policy: str | None = None
    vram_budget_mode: str | None = None  # off | recommended | low | high | custom
    vram_budget_custom_gb: float | None = None
    ram_budget_mode: str | None = None  # off | auto | custom
    ram_budget_auto: bool | None = None
    ram_budget_custom_gb: float | None = None
    spill_dir: str | None = None
    engine_mode: str | None = None  # render | serve — 常驻服务灰度开关
    user_ui_mode: str | None = None
    llm_api_base: str | None = None
    llm_api_key: str | None = None
    clear_llm_key: bool = False
    llm_model: str | None = None
    llm_auto_analyze: bool | None = None
    llm_provider: str | None = None
    llm_provider_default: str | None = None
    llm_media_mode: str | None = None
    llm_system_prompt: str | None = None
    llm_custom_system_prompt: str | None = None
    llm_max_tokens: int | None = None
    llm_cached_models: list[str] | None = None
    auto_check_update: bool | None = None
    update_mirror: str | None = None
    download_prefix: str | None = None
    download_prefix_enabled: bool | None = None
    skipped_update_version: str | None = None


class UpdatePrepareReq(BaseModel):
    mirror: str | None = None


class UpdateRollbackReq(BaseModel):
    backup_name: str = ""


class UpdateSkipReq(BaseModel):
    version: str = ""


class LlmTestReq(BaseModel):
    llm_api_base: str = ""
    llm_api_key: str = ""
    llm_model: str = ""


class LlmModelsReq(BaseModel):
    llm_api_base: str = ""
    llm_api_key: str = ""
    llm_provider: str = ""


class EnvRepairReq(BaseModel):
    items: list[dict[str, Any]]


class EnginePathReq(BaseModel):
    exe_path: str = ""


class EngineDownloadReq(BaseModel):
    variant: str = "cu134"  # cu134 | cu12 | sm75
    use_proxy: bool = False  # True=加速链优先；False=官方直连优先


class EngineArchiveDecision(BaseModel):
    keep: bool = True


class DeleteLogsReq(BaseModel):
    mode: str = "single"  # single | old | all
    name: str = ""


class MgrDownloadReq(BaseModel):
    model_ids: list[str]
    target_dir: str = ""
    mirror: bool = True


class CacheCleanReq(BaseModel):
    keys: list[str] = []
