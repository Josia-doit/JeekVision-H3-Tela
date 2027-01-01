# -*- coding: utf-8 -*-
"""配置层：jeekvision_config.json 读写、Python 解释器定位、路径安全校验。

（P2 自 app.py 迁出；原实现保持逐字不变。）"""

import json, os, sys
from jeekvision import env_probe, prompt_system
from pathlib import Path
from typing import Any
from jeekvision.core import state
from jeekvision.core.state import DEFAULT_MODEL_DIR, DEFAULT_SPILL_DIR, ROOT_DIR


def path_has_unsafe_chars(path: str | Path) -> bool:
    """中文、空格、特殊符号或中文标点都可能导致 tela 启动/加载模型失败。"""
    s = str(path)
    for ch in s:
        if ch.isspace():
            return True
        if ord(ch) > 127:
            return True
        if ch in "!@#$%^&*()[]{};',<>?|`~\"":
            return True
    return False


CONFIG_FILE = ROOT_DIR / "jeekvision_config.json"


# ==============================================================================
# Config & Environment Helpers
# ==============================================================================
def load_config() -> dict[str, Any]:
    # Never infer the model dir from TELA_MODELS / H3_MODELS: a stale user-level
    # variable can point at another install or drive. Only the project dir and
    # dirs explicitly added in Model Manager are authoritative.
    default_models = str(DEFAULT_MODEL_DIR)
    cfg: dict[str, Any] = {
        "onboarding_done": False,
        "user_mode": "",
        "user_ui_mode": "pro",  # beginner | pro
        "models_dir": default_models,
        "model_dirs": [str(default_models)],
        "gpu_device": 0,
        "vram_policy": "auto",  # auto | quality | speed | low_vram
        "vram_budget_mode": "off",     # off | recommended | low | high | custom — 默认交给引擎判断
        "vram_budget_custom_gb": 0.0,
        "ram_budget_mode": "off",      # off | auto | custom — 默认不设上限，由引擎按真实物理内存决定
        "ram_budget_auto": False,      # 兼容旧配置：true 等同 auto（同样不注入预算）
        "ram_budget_custom_gb": 0.0,   # 手动上限（GB），仅 custom 档生效
        "spill_dir": str(DEFAULT_SPILL_DIR),  # 内存溢出磁盘目录（--spill-dir）：默认程序目录 cache/spill
        "llm_api_base": "",
        "llm_api_key": "",
        "llm_model": "deepseek-chat",
        "llm_auto_analyze": True,
        "llm_provider": "deepseek",
        "llm_provider_default": "",
        "llm_media_mode": "off",
        "llm_system_prompt": prompt_system.DEFAULT_PROMPT,
        "llm_custom_system_prompt": "",
        "llm_max_tokens": 8192,
        "llm_cached_models": [],
        "auto_check_update": True,
        "update_mirror": "",
        "download_prefix": "https://gh-proxy.com/",
        "download_prefix_enabled": False,
        "tela_exe_path": "",
        "skipped_update_version": "",
        # 引擎运行模式：render=每次新进程（默认，稳）；serve=常驻服务（秒级启动，需灰度验证）。
        "engine_mode": "render",
        "serve_idle_unload": 600,  # serve 空闲多少秒卸载模型（进程仍在）
        # v0.1.7 B42：两阶段 latent 兜底与「从 Latent 解码」入口已彻底移除。
        # 下面两个键仅为兼容旧配置文件保留，逻辑上恒不启用（见 _video_latent_opts）。
        "latent_twopass": "off",
        "latent_denoise": 0.35,
    }
    if CONFIG_FILE.is_file():
        try:
            saved = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                cfg.update(saved)
        except Exception:
            pass
    dirs = cfg.get("model_dirs")
    if not isinstance(dirs, list) or not dirs:
        dirs = [cfg.get("models_dir") or str(default_models)]
    cfg["model_dirs"] = [str(p) for p in dirs if str(p).strip()]
    # 老配置里 spill_dir 留空（旧版交给引擎默认的 ~/.cache/tela/spill，常落在 C 盘）
    # 统一迁移到程序目录 cache/spill，避免 C 盘空间不足；用户显式填的路径保留不动。
    if not str(cfg.get("spill_dir") or "").strip():
        cfg["spill_dir"] = str(DEFAULT_SPILL_DIR)
    # Keep the in-process environment locked to the project too, so auxiliary
    # probes (env_probe / doctor) never see an inherited TELA_MODELS from D:.
    os.environ["TELA_MODELS"] = cfg["model_dirs"][0] if cfg["model_dirs"] else str(DEFAULT_MODEL_DIR)
    for _k in ("H3_MODELS", "COMFYUI_MODELS", "COMFYUI_PATH", "COMFYUI_DIR"):
        os.environ.pop(_k, None)
    return cfg


def save_config(cfg: dict[str, Any]) -> None:
    tmp = CONFIG_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(CONFIG_FILE)


def resolve_python_exe(cfg: dict[str, Any] | None = None) -> str:
    """当前生效的 Python 解释器路径（一定指向磁盘上真实存在的文件）。

    整合包用随包 python_embeded，源码部署用启动本程序的系统 Python（或首次启动
    自动下载的绿色版），两者都体现在“正在运行本程序的解释器”上，因此以它为基准；
    只有配置里的 python_path 确实存在且就是它时才算数，其它一律不采用。
    """
    cur = str(Path(sys.executable))
    if Path(cur).is_file():
        return cur
    if cfg is None:
        cfg = load_config()
    raw = str(cfg.get("python_path") or "").strip().strip('"')
    return raw if raw and Path(raw).is_file() else cur


def sync_python_path_config() -> str:
    """启动时校正配置里的 python_path，保证它不会指向失效或错误的目录。

    合法值 = 正在运行本程序的解释器路径；不一致或文件已不存在时改写配置并写回。
    返回校正后的路径（供启动日志说明）。
    """
    cfg = load_config()
    cur = resolve_python_exe(cfg)
    raw = str(cfg.get("python_path") or "").strip()
    if raw == cur:
        return cur
    cfg["python_path"] = cur
    try:
        save_config(cfg)
        print(f">> Python 目录已校正：{raw or '(空)'} -> {cur}")
    except Exception:
        pass
    return cur


def set_persistent_env_models(models_dir: str) -> None:
    """Update the in-process model root only.

    Never write HKCU\\Environment: a user-level TELA_MODELS leaks into every
    tela process and can pin the engine to an old install on another drive.
    """
    os.environ["TELA_MODELS"] = models_dir
