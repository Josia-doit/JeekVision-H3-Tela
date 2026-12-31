# -*- coding: utf-8 -*-
"""吉客视界 v0.1.9 —— 可视化创作工作台与出片后端。"""

from __future__ import annotations

import asyncio
import base64
from collections import deque
from contextlib import asynccontextmanager
import hashlib
import datetime
import importlib
import io
import json
import math
import mimetypes
import os
from pathlib import Path
import platform
import queue
import re
import secrets
import shlex
import shutil
import site
import socket
import subprocess
import sys
import threading
import time
import traceback
from typing import Any
from urllib.parse import quote, urlparse
import uuid
import webbrowser

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
import requests

from jeekvision.i18n import message, request_language
from jeekvision import env_probe
from jeekvision import sysmon
from jeekvision import model_downloader
from jeekvision import prompt_system
from jeekvision import refmod_tool
from jeekvision import env_fix
from jeekvision import engine_installer
from jeekvision import serve_client
from jeekvision import memclean
from jeekvision.model_match import find_sets, scan_extra_models

from jeekvision.model_registry import (
    MODEL_CATALOG,
    _read_safetensors_header,
    build_bundle_model_ids,
    flatten_subfolders_with_hardlinks,
    inspect_safetensors_header,
    inspect_text_encoder_header,
    scan_custom_models,
    scan_models_directory,
)
from jeekvision.updater import (
    BACKUP_NAME_RE,
    GITHUB_RELEASES_URL,
    TELA_RELEASES_URL,
    UPDATE_RESTART_EXIT_CODE,
    PLAIN_RESTART_EXIT_CODE,
    apply_pending_update,
    check_remote_release,
    create_backup,
    download_release_archive,
    evaluate_tela_compatibility,
    get_update_paths,
    is_git_repo,
    list_backups,
    load_cached_check,
    mark_last_result_seen,
    normalize_update_mirror,
    read_last_result,
    save_cached_check,
    stage_archive_for_apply,
    validate_update_archive,
)

APP_VERSION = "0.1.9"
# 前端每次 API 请求通过 X-JeekVision-Frontend-Version 上报实际加载的页面版本，
# 写进运行日志；与 APP_VERSION 不一致时可直接暴露「浏览器缓存了旧页面」类问题。
_LAST_FRONTEND_VERSION = ""
# 最低完整功能要求保持 0.5.19（基础功能已完整）；最佳兼容版随引擎升级同步上调。
RECOMMENDED_TELA_VERSION = "0.5.19"
BEST_TELA_VERSION = "0.6.3"
# 引擎约 600MB，默认引导手动下载；gh-proxy 为国内加速镜像。
TELA_RELEASES_URL = "https://github.com/sfumato-ai/tela/releases"
# 官方每个版本同时发布 cu134 / cu128 两个构建，两版功能同版本、只差 CUDA 运行库：
# cu134 需驱动 R580+（30~50 系推荐），cu128 需 R570+（20 系 / 老驱动回退）。
# 下载链接锁定到本程序开发适配的 BEST_TELA_VERSION，而不是 releases/latest：
# 引擎新版可能改动 CLI/输出格式，自动跟最新版会与本程序的能力探测、HUD 解析失配；
# 固定版本保证「下载即所测」，要升级引擎须先升级本程序。无后缀 zip 是 cu128 兼容别名，
# 故显式带 -cu134 / -cu128 后缀避免下错。
TELA_VERSION_TAG = f"v{BEST_TELA_VERSION}"
TELA_LATEST_ZIP = f"https://github.com/sfumato-ai/tela/releases/download/{TELA_VERSION_TAG}/tela-windows-x86_64-cu134.zip"
TELA_CU12_ZIP = f"https://github.com/sfumato-ai/tela/releases/download/{TELA_VERSION_TAG}/tela-windows-x86_64-cu128.zip"
TELA_PROXY_ZIP = "https://gh-proxy.com/" + TELA_LATEST_ZIP
# 20 系 (sm_75) 走社区编译引擎 xiantuhenlan/Xiantu-Tela-RTX20（基于官方 tela v0.5.25，cu134）。
# 官方预编译包未编入 sm_75 内核，20 系只能用该社区构建；锁定到标签版本，避免 latest 漂移。
TELA_SM75_ZIP = (
    "https://github.com/xiantuhenlan/Xiantu-Tela-RTX20/releases/download/v0.5.25/"
    "tela-v0.5.25-rtx20xx-sm75-win64-cu134.zip"
)
TELA_SM75_PROXY_ZIP = "https://gh-proxy.com/" + TELA_SM75_ZIP
TELA_SM75_REPO = "https://github.com/xiantuhenlan/Xiantu-Tela-RTX20"
# 国内 GitHub 加速镜像前缀（2026 实测可用）。下载前并行测速选最快，慢源自动切换。
GH_PROXY_PREFIXES = (
    "https://ghfast.top/",
    "https://gh-proxy.com/",
    "https://ghproxy.net/",
    "https://ghproxy.homeboyc.cn/",
)
_UVICORN_SERVER: Any = None
_EXIT_CODE_OVERRIDE: int = 0
PACKAGE_DIR = Path(__file__).resolve().parent
ROOT_DIR = PACKAGE_DIR.parent
WORKSPACE_DIR = ROOT_DIR.parent

# ---- JeekVision: engine / model paths -------------------------------------
# Engine and models live inside the project. Override via environment variable
# to point at a custom install without touching code.
def _env_path(name: str, default: Path) -> Path:
    raw = (os.environ.get(name) or "").strip().strip('"')
    return Path(raw).expanduser() if raw else default


DEFAULT_BIN_DIR = ROOT_DIR / "engines" / "bin"
DEFAULT_MODELS_DIR = ROOT_DIR / "models"
# 依赖程序（ffmpeg/ffprobe、未来 Python 绿色版、换壳运行库等）统一放 runtime/，
# 与引擎目录 engines/ 解耦：换引擎只替换 engines/，不会丢依赖。
RUNTIME_DIR = ROOT_DIR / "runtime"
BIN_DIR = _env_path("JEEK_TELA_BIN", DEFAULT_BIN_DIR)
DEFAULT_MODEL_DIR = _env_path("JEEK_TELA_MODELS", DEFAULT_MODELS_DIR)
TELA_EXE = BIN_DIR / ("tela.exe" if os.name == "nt" else "tela")
OUTPUT_DIR = ROOT_DIR / "outputs"
# 临时文件与缓存统一放根目录 cache/，outputs 只留正式作品与上传素材。
CACHE_DIR = ROOT_DIR / "cache"
# 内存溢出（--spill-dir）默认目录：放程序目录 cache/spill，避免落到 C 盘用户目录
# （~/.cache/tela/spill）导致 C 盘空间不足。纯英文路径，满足引擎要求。
DEFAULT_SPILL_DIR = CACHE_DIR / "spill"
# 运行日志：每次任务独立归档到 logs/runs/，含参数快照 + 引擎命令 + 全程输出。
LOG_DIR = ROOT_DIR / "logs"
RUN_LOG_DIR = LOG_DIR / "runs"

# 引擎可执行文件可在环境管理里改选；默认仍是项目内的 engines/bin。
# engines/ 目录直接平铺官方发布包文件（bin/assets/lib/include/presets/LICENSE），无版本号嵌套层。
def apply_tela_exe_path(raw: str = "") -> Path:
    global TELA_EXE
    exe = Path(str(raw).strip().strip('"')).expanduser() if str(raw).strip() else BIN_DIR / ("tela.exe" if os.name == "nt" else "tela")
    TELA_EXE = exe
    if exe.parent.is_dir():
        _prepend_path(exe.parent)
    return exe


def effective_download_url(url: str) -> str:
    """全局 GitHub 下载加速：开关打开时给 github.com 直链套前缀。"""
    try:
        cfg = load_config()
        if cfg.get("download_prefix_enabled") is True:
            prefix = normalize_update_mirror(str(cfg.get("download_prefix") or ""))
            if prefix and "github.com/" in url:
                return prefix.replace("{url}", url) if "{url}" in prefix else prefix + url
    except Exception:
        pass
    return url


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


def discover_local_tela_exes() -> list[dict[str, Any]]:
    """扫描项目内、兄弟 engines 目录与常见位置的 tela.exe，供环境管理一键锁定。"""
    seen: set[str] = set()
    out: list[dict[str, Any]] = []
    roots = [ROOT_DIR / "engines", WORKSPACE_DIR / "engines", BIN_DIR.parent]
    for root in roots:
        if not root.is_dir():
            continue
        # 平铺结构 engines/bin/tela.exe（官方发布包直接解压）+ 旧嵌套 engines/*/bin/tela.exe 都兼容。
        candidates = list(root.glob("bin/tela.exe")) + list(root.glob("*/bin/tela.exe"))
        for exe in sorted(set(candidates)):
            key = str(exe).lower()
            if key in seen:
                continue
            seen.add(key)
            ver = ""
            try:
                proc = subprocess.run([str(exe), "--version"], capture_output=True,
                                      text=True, encoding="utf-8", errors="replace",
                                      timeout=15, cwd=str(exe.parent), env=_engine_subprocess_env(exe))
                m = re.search(r"(\d+\.\d+\.\d+)", (proc.stdout or "") + (proc.stderr or ""))
                ver = m.group(1) if m else ""
            except Exception:
                pass
            out.append({"path": str(exe), "version": ver, "in_project": str(exe).lower().startswith(str(ROOT_DIR).lower())})
    return out[:12]

# runtime/ 放 ffmpeg 等依赖的 exe + DLL（与 exe 同目录天然解析）；engines/bin 放引擎。
# 两者都注入 PATH：runtime 优先，bin 仅兜底兼容未迁移的老安装。
def _prepend_path(*dirs: Path) -> None:
    parts = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p]
    seen = {p.rstrip("\\/").lower() for p in parts}
    extra = []
    for d in dirs:
        if d.is_dir() and str(d).rstrip("\\/").lower() not in seen:
            extra.append(str(d))
            seen.add(str(d).rstrip("\\/").lower())
    if extra:
        os.environ["PATH"] = os.pathsep.join(extra + parts)


if os.name == "nt":
    for _sys_root in (Path(r"D:\SoftWare\Python313"), Path(r"C:\Python313")):
        for _cub in _sys_root.glob("Lib/site-packages/nvidia/*/bin"):
            _prepend_path(_cub)
_prepend_path(BIN_DIR)  # runtime 目录的 PATH 注入移到下方目录创建之后（首次安装时目录尚不存在）
# pip 镜像兜底列表（对应 env_fix.PIP_MIRRORS）：国内多源轮询，最后回官方 PyPI。
PIP_MIRRORS: tuple[tuple[str, list[str]], ...] = (
    ("清华镜像", ["-i", "https://pypi.tuna.tsinghua.edu.cn/simple"]),
    ("阿里云镜像", ["-i", "https://mirrors.aliyun.com/pypi/simple/"]),
    ("华为云镜像", ["-i", "https://repo.huaweicloud.com/repository/pypi/simple/"]),
    ("中科大镜像", ["-i", "https://pypi.mirrors.ustc.edu.cn/simple/"]),
    ("豆瓣镜像", ["-i", "https://pypi.doubanio.com/simple/"]),
    ("官方源", []),
)
CONFIG_FILE = ROOT_DIR / "jeekvision_config.json"
RECIPES_FILE = ROOT_DIR / "jeekvision_recipes.json"
PROMPTS_FILE = ROOT_DIR / "jeekvision_prompts.json"
WORKFLOWS_DIR = ROOT_DIR / "workflows"
WORKFLOW_EXT = ".jv"

BIN_DIR.mkdir(parents=True, exist_ok=True)
RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
_prepend_path(RUNTIME_DIR)  # 目录建好后再注入 PATH，确保首次安装也生效
for sub in ("images", "videos", "upscales", "uploads"):
    (OUTPUT_DIR / sub).mkdir(parents=True, exist_ok=True)
for sub in ("thumbs", "prepared", "spill"):
    (CACHE_DIR / sub).mkdir(parents=True, exist_ok=True)
LOG_DIR.mkdir(parents=True, exist_ok=True)
WORKFLOWS_DIR.mkdir(parents=True, exist_ok=True)

ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[a-zA-Z]|\x1b\].*?(?:\x07|\x1b\\)")
HUD_UP_RE = re.compile(r"\x1b\[(\d+)A")
HUD_DOWN_RE = re.compile(r"\x1b\[(\d+)B")
HUD_HIDE_CURSOR = "\x1b[?25l"
HUD_SHOW_CURSOR = "\x1b[?25h"
HUD_EL = "\x1b[K"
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

BUILTIN_RECIPES: list[dict[str, Any]] = [
    {
        "id": "builtin_lightx2v8",
        "name": "LightX2V 8步官方极速 (FL2VA 主力)",
        "short_name": "LightX2V 8步",
        "short_sub": "FL2VA 主力稳态",
        "builtin": True,
        "badge": "首推",
        "source": "builtin",
        "desc": "官方主推 FL2VA 加速流：8 步 Euler + Shift 6/3 + Spark 全稀疏（CFG=1.0，免手工曲线），速度与动态稳定性最均衡。",
        "params": {
            "prefer_role": "fl2va",
            "lora": "auto_lightx2v",
            "lora_strength": 1.0,
            "dwd_adapter": "",
            "sampler": "euler",
            "steps": 8,
            "cfg": 1.0,
            "shift": "6/3",
            "knots": "",
            "spark_mode": "on",
            "spark_tau": None,
            "spark_warmup": None,
            "spark_min_rows": None,
            "step_cache": "off",
            "step_cache_thresh": 0.15,
            "window_mode": "auto",
            "aspect": "16:9",
            "mp": "0.98",
            "seconds": 5,
        },
    },
    {
        "id": "builtin_pika6",
        "name": "Pika Flex 6步极速 (抽卡 / 图生)",
        "short_name": "Pika Flex 6步",
        "short_sub": "抽卡 / 图生极速",
        "builtin": True,
        "badge": "极速",
        "source": "builtin",
        "desc": "6 步 LCM 蒸馏曲线（CFG=1.0，关 TeaCache），适合快速抽分镜构图、图生视频与 Ref2VA 多参极速预览。",
        "params": {
            "prefer_role": "auto_submode",
            "lora": "auto_pika",
            "lora_strength": 1.0,
            "dwd_adapter": "",
            "sampler": "lcm",
            "steps": 0,
            "cfg": 1.0,
            "shift": "",
            "knots": "1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0",
            "spark_mode": "on",
            "spark_tau": None,
            "spark_warmup": None,
            "spark_min_rows": None,
            "step_cache": "off",
            "step_cache_thresh": 0.15,
            "window_mode": "auto",
            "aspect": "16:9",
            "mp": "0.98",
            "seconds": 5,
        },
    },
    {
        "id": "builtin_czx15",
        "name": "CZX 15步渐进流 (电影级画质)",
        "short_name": "CZX 15步",
        "short_sub": "无LoRA 电影质感",
        "builtin": True,
        "badge": "口碑",
        "source": "builtin",
        "desc": "免 LoRA 原生 FL2VA 15 步渐进 Sigma 曲线 + Spark 保护，光影与镜头质感极强；推荐 0.5MP 或搭配 NVFP4 / 自动分段。",
        "params": {
            "prefer_role": "fl2va",
            "lora": "none",
            "lora_strength": 1.0,
            "dwd_adapter": "",
            "sampler": "euler",
            "steps": 15,
            "cfg": 1.0,
            "shift": "",
            "knots": "1,0.99,0.975,0.95,0.915,0.87,0.81,0.735,0.645,0.545,0.435,0.325,0.22,0.13,0.055,0",
            "spark_mode": "on",
            "spark_tau": 1.3,
            "spark_warmup": 0.2,
            "spark_min_rows": 12288,
            "step_cache": "off",
            "step_cache_thresh": 0.15,
            "window_mode": "auto",
            "aspect": "16:9",
            "mp": "0.5",
            "seconds": 15,
        },
    },
    {
        "id": "builtin_native25_tea",
        "name": "原生 25步全质量 + TeaCache",
        "short_name": "原生 25步",
        "short_sub": "TeaCache 满血",
        "builtin": True,
        "badge": "满血",
        "source": "builtin",
        "desc": "不挂加速 LoRA 的原生 25 步 Euler + TeaCache，支持开启 CFG>1 与负向提示词（开 CFG 时需单次直出不切窗）。",
        "params": {
            "prefer_role": "fl2va",
            "lora": "none",
            "lora_strength": 1.0,
            "dwd_adapter": "",
            "sampler": "euler",
            "steps": 25,
            "cfg": 1.0,
            "shift": "",
            "knots": "",
            "spark_mode": "on",
            "spark_tau": None,
            "spark_warmup": None,
            "spark_min_rows": None,
            "step_cache": "tea",
            "step_cache_thresh": 0.15,
            "window_mode": "auto",
            "aspect": "16:9",
            "mp": "0.98",
            "seconds": 5,
        },
    },
    {
        "id": "builtin_pih3_dwd",
        "name": "pi-H3 4步 DWD (免解码秒出)",
        "short_name": "pi-H3 4步",
        "short_sub": "DWD 免解码秒出",
        "builtin": True,
        "badge": "4步",
        "source": "builtin",
        "desc": "FL2VA INT8 + pi-H3 1.5 4步 DWD + piflow，绕过 3D Video VAE 直接出片（需单次直出、禁挂其它 LoRA、仅支持 INT8 底座）。",
        "params": {
            "prefer_role": "fl2va",
            "prefer_precision": "int8",
            "lora": "none",
            "lora_strength": 1.0,
            "dwd_adapter": "auto_pih3",
            "sampler": "piflow",
            "steps": 4,
            "cfg": 1.0,
            "shift": "",
            "knots": "",
            "spark_mode": "on",
            "spark_tau": None,
            "spark_warmup": None,
            "spark_min_rows": None,
            "step_cache": "off",
            "step_cache_thresh": 0.15,
            "window_mode": "off",
            "aspect": "16:9",
            "mp": "0.98",
            "seconds": 5,
        },
    },
]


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


def load_user_recipes() -> list[dict[str, Any]]:
    if not RECIPES_FILE.is_file():
        return []
    try:
        data = json.loads(RECIPES_FILE.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return [r for r in data if isinstance(r, dict) and r.get("id") and r.get("name")]
    except Exception:
        pass
    return []


def save_user_recipes(recipes: list[dict[str, Any]]) -> None:
    tmp = RECIPES_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(recipes, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(RECIPES_FILE)


_SESSION_PROMPTS_LOCK = threading.Lock()
_SESSION_PROMPTS: list[dict[str, Any]] = []
_VALID_PROMPT_KINDS = ("video", "swap", "image")
_MAX_SESSION_PROMPTS_PER_KIND = 20
_MAX_SAVED_PROMPTS = 120


def _prompt_short_title(text: str, max_len: int = 34) -> str:
    first = " ".join((text or "").strip().splitlines()[0].split()) if (text or "").strip() else ""
    if len(first) <= max_len:
        return first
    return first[: max_len - 1].rstrip() + "…"


def load_saved_prompts() -> list[dict[str, Any]]:
    if not PROMPTS_FILE.is_file():
        return []
    try:
        data = json.loads(PROMPTS_FILE.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return [
                p
                for p in data
                if isinstance(p, dict)
                and p.get("id")
                and p.get("kind") in _VALID_PROMPT_KINDS
                and isinstance(p.get("text"), str)
                and p["text"].strip()
            ]
    except Exception:
        pass
    return []


def save_saved_prompts(items: list[dict[str, Any]]) -> None:
    tmp = PROMPTS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(items[:_MAX_SAVED_PROMPTS], ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(PROMPTS_FILE)


def record_session_prompt(kind: str, text: str, source: str = "") -> dict[str, Any] | None:
    k = (kind or "").strip().lower()
    cleaned = (text or "").strip()
    if k not in _VALID_PROMPT_KINDS or len(cleaned) < 2:
        return None
    now_str = datetime.datetime.now().strftime("%H:%M:%S")
    now_ts = time.monotonic()
    with _SESSION_PROMPTS_LOCK:
        # Deduplicate identical prompt for the same kind (bump to top)
        for idx, item in enumerate(_SESSION_PROMPTS):
            if item["kind"] == k and item["text"] == cleaned:
                item["time_str"] = now_str
                item["_ts"] = now_ts
                if source:
                    item["source"] = source
                _SESSION_PROMPTS.insert(0, _SESSION_PROMPTS.pop(idx))
                return {key: val for key, val in item.items() if not key.startswith("_")}
        # If the newest entry for the same kind was typed <45s ago and one is a direct edit/prefix of the other, update in-place
        for idx, item in enumerate(_SESSION_PROMPTS):
            if item["kind"] == k:
                prev = item["text"]
                if (now_ts - float(item.get("_ts") or 0.0)) < 45.0 and (
                    cleaned.startswith(prev) or prev.startswith(cleaned)
                ):
                    item["text"] = cleaned
                    item["title"] = _prompt_short_title(cleaned)
                    item["time_str"] = now_str
                    item["_ts"] = now_ts
                    if source:
                        item["source"] = source
                    _SESSION_PROMPTS.insert(0, _SESSION_PROMPTS.pop(idx))
                    return {key: val for key, val in item.items() if not key.startswith("_")}
                break
        entry: dict[str, Any] = {
            "id": f"tmp_{uuid.uuid4().hex[:10]}",
            "kind": k,
            "title": _prompt_short_title(cleaned),
            "text": cleaned,
            "source": source,
            "time_str": now_str,
            "_ts": now_ts,
        }
        _SESSION_PROMPTS.insert(0, entry)
        # Trim per kind
        kept: list[dict[str, Any]] = []
        counts: dict[str, int] = {}
        for item in _SESSION_PROMPTS:
            ik = item["kind"]
            counts[ik] = counts.get(ik, 0) + 1
            if counts[ik] <= _MAX_SESSION_PROMPTS_PER_KIND:
                kept.append(item)
        _SESSION_PROMPTS[:] = kept
        return {key: val for key, val in entry.items() if not key.startswith("_")}


def list_prompts_payload(kind: str = "") -> dict[str, list[dict[str, Any]]]:
    want = (kind or "").strip().lower()
    with _SESSION_PROMPTS_LOCK:
        temps = [
            {k: v for k, v in item.items() if not k.startswith("_")}
            for item in _SESSION_PROMPTS
            if not want or item["kind"] == want
        ]
    saved = [
        item
        for item in load_saved_prompts()
        if not want or item["kind"] == want
    ]
    return {"temp": temps, "saved": saved}


def refresh_windows_path() -> None:
    if os.name != "nt":
        return
    try:
        import winreg  # type: ignore

        parts: list[str] = []
        for root, subkey in (
            (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
            (winreg.HKEY_CURRENT_USER, r"Environment"),
        ):
            try:
                with winreg.OpenKey(root, subkey) as key:
                    val, _ = winreg.QueryValueEx(key, "Path")
                    if val:
                        parts.append(os.path.expandvars(str(val)))
            except OSError:
                pass
        if parts:
            os.environ["PATH"] = str(RUNTIME_DIR) + os.pathsep + str(BIN_DIR) + os.pathsep + os.pathsep.join(parts)
    except Exception:
        pass


def set_persistent_env_models(models_dir: str) -> None:
    """Update the in-process model root only.

    Never write HKCU\\Environment: a user-level TELA_MODELS leaks into every
    tela process and can pin the engine to an old install on another drive.
    """
    os.environ["TELA_MODELS"] = models_dir


def find_tool(name: str) -> str:
    exe_name = f"{name}.exe" if os.name == "nt" else name
    # 先查统一依赖目录 runtime/（新下载落点），再查引擎目录 engines/bin（兼容旧安装），
    # 都不在才回退系统 PATH。换引擎删掉 engines/ 后依赖仍可用。
    for base in (RUNTIME_DIR, BIN_DIR):
        local_bin = base / exe_name
        if local_bin.is_file():
            return str(local_bin)
    found = shutil.which(name)
    if found:
        return found
    refresh_windows_path()
    return shutil.which(name) or ""


def migrate_legacy_tools_to_runtime() -> dict[str, list[str]]:
    """把旧版留在 engines/bin 的 ffmpeg 依赖整套迁到 runtime/，让存量用户换引擎不丢依赖。

    迁移清单 = 两个 exe + ffmpeg 运行所需 DLL（libav* / sw*）。DLL 与 exe 同放 runtime/
    后按 exe 所在目录天然解析，不再依赖 engines/bin 的 PATH。默认"移动"（源删掉），
    使 engines/bin 恢复官方纯净结构；runtime 已有同名文件时只删源副本，不覆盖。
    只在启动时调用（文件未被占用），批量移动很快完成。返回实际处理的文件名。
    """
    migrated: list[str] = []
    tools = [f"{stem}.exe" if os.name == "nt" else stem for stem in ("ffmpeg", "ffprobe")]
    dll_prefixes = ("avcodec-", "avdevice-", "avfilter-", "avformat-", "avutil-", "swresample-", "swscale-")
    names = tools + [p.name for p in BIN_DIR.glob("*.dll")
                     if p.name.lower().startswith(dll_prefixes)] if os.name == "nt" else tools
    for name in names:
        src, dst = BIN_DIR / name, RUNTIME_DIR / name
        try:
            if not src.is_file() or src.resolve() == dst.resolve():
                continue
            if not dst.is_file():
                shutil.move(str(src), str(dst))
            else:
                src.unlink()  # runtime 已有，删 bin 副本即可
            migrated.append(name)
        except OSError:
            pass
    return {"migrated": migrated}


# 引擎自带 CUDA 运行库：cu134/cu128 构建分别带 cudart64_13+cublasLt64_13 / _12。
# 按「cudart 与 cublasLt 各有一个版本」判定即可，不写死单一版本号；引擎目录里自带的就算就绪，
# tela 是 C++ CLI 直接用这些 DLL，不需要 pip 的 nvidia-* Python 轮子（那会白白下载数百 MB）。
CUDA_DLL_GROUPS = (
    ("cudart", ("cudart64_13.dll", "cudart64_12.dll")),
    ("cublasLt", ("cublasLt64_13.dll", "cublasLt64_12.dll")),
)
REQUIRED_CUDA_DLLS = ("cudart64_12.dll", "cublas64_12.dll", "cublasLt64_12.dll")  # 仅兼容旧引用


def discover_nvidia_cuda_bin_dirs() -> list[Path]:
    """Discovers unmodified official NVIDIA CUDA 12 runtime directories (pip packages & CUDA Toolkit)."""
    if os.name != "nt":
        return []
    found: list[Path] = []
    seen: set[str] = set()

    def _add(p: Path) -> None:
        if p.is_dir():
            key = str(p.resolve()).lower()
            if key not in seen:
                seen.add(key)
                found.append(p)

    site_roots: list[Path] = []
    try:
        for sp in site.getsitepackages():
            site_roots.append(Path(sp))
    except Exception:
        pass
    try:
        usp = site.getusersitepackages()
        if usp:
            site_roots.append(Path(usp))
    except Exception:
        pass
    for sp in sys.path:
        if sp:
            site_roots.append(Path(sp))

    cfg_models = load_config().get("models_dir", "")
    if cfg_models:
        mp = Path(cfg_models)
        site_roots.extend([
            mp.parent.parent / "python_embeded" / "Lib" / "site-packages",
            mp.parent / "venv" / "Lib" / "site-packages",
        ])

    for root in site_roots:
        for rel in (
            Path("nvidia") / "cuda_runtime" / "bin",
            Path("nvidia") / "cublas" / "bin",
            Path("torch") / "lib",
        ):
            _add(root / rel)

    cuda_root = Path(r"C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA")
    if cuda_root.is_dir():
        for ver_dir in sorted(cuda_root.glob("v12.*"), reverse=True):
            _add(ver_dir / "bin")

    return found


def inject_nvidia_cuda_paths() -> list[Path]:
    """Prepends discovered official CUDA 12 runtime bin dirs to process PATH (zero DLL copying)."""
    dirs = discover_nvidia_cuda_bin_dirs()
    if not dirs:
        return []
    cur_parts = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p]
    cur_norm = {p.rstrip("\\/").lower() for p in cur_parts}
    to_prepend = [str(d) for d in dirs if str(d).rstrip("\\/").lower() not in cur_norm]
    if to_prepend:
        os.environ["PATH"] = os.pathsep.join(to_prepend + cur_parts)
    return dirs


def check_cuda_runtime_details() -> dict[str, Any]:
    if os.name != "nt":
        return {"ok": True, "missing_dlls": []}
    inject_nvidia_cuda_paths()
    path_dirs = [Path(p) for p in os.environ.get("PATH", "").split(os.pathsep) if p]
    search_dirs = [BIN_DIR] + path_dirs
    missing: list[str] = []
    # 每组（cudart / cublasLt）任一个版本在引擎目录或 PATH 里即算就绪。
    for _group, names in CUDA_DLL_GROUPS:
        if not any((d / n).is_file() for d in search_dirs for n in names):
            missing.append(names[0])
    return {"ok": len(missing) == 0, "missing_dlls": missing}


def check_cublas_installed() -> bool:
    return bool(check_cuda_runtime_details()["ok"])


_GPU_LIST_CACHE_LOCK = threading.Lock()
_GPU_LIST_CACHE: dict[str, Any] = {"ts": 0.0, "cuda_vis": None, "gpus": None}


def _invalidate_gpu_caches() -> None:
    with _DOCTOR_CACHE_LOCK:
        _DOCTOR_CACHE["ts"] = 0.0
        _DOCTOR_CACHE["data"] = None
    with _GPU_LIST_CACHE_LOCK:
        _GPU_LIST_CACHE["ts"] = 0.0
        _GPU_LIST_CACHE["gpus"] = None


def _find_nvidia_smi() -> str:
    smi = shutil.which("nvidia-smi")
    if not smi and os.name == "nt":
        sys32_smi = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "nvidia-smi.exe"
        if sys32_smi.is_file():
            smi = str(sys32_smi)
    return smi or ""


def _parse_compute_cap(raw: str) -> int:
    s = (raw or "").strip()
    if not s:
        return 0
    try:
        if "." in s:
            maj, minor = s.split(".", 1)
            return int(maj) * 10 + int(minor[:1])
        return int(s)
    except Exception:
        return 0


# ---- 附加目录模型可见性：VAE 智能只读根 ----------------------------------
# tela 只接受两个模型根：TELA_MODELS（主/可写）+ COMFYUI_MODELS（单个只读）。
# 主模型/LoRA/文本编码器/DWD/image-VAE 走绝对路径，能覆盖任意多附加目录；
# 但 video/audio VAE 没有命令行路径参数，只能按固定文件名从模型根里找。
# 粉丝常把 ComfyUI 模型目录加成附加目录（可能多个），这里把"含 VAE 的附加
# 目录"聚合成一个可被 COMFYUI_MODELS 接受的单一根，让任意多目录的 VAE 可见。
MODEL_BRIDGE_DIR = CACHE_DIR / "model_bridge"


# 附加目录里 tela 可能按裸名查找的所有模型类别（VAE 无 CLI 路径参数，必须落在模型根下）。
BRIDGE_CATEGORIES = (
    "vae", "vae_approx", "diffusion_models", "text_encoders", "loras",
    "model_patches", "controlnet", "refmods", "dials", "plato_keys",
    "latent_upscale_models", "upscale_models",
)
# 跨卷时只允许体积较小的 VAE 复制；大模型跨卷只做同卷硬链接，避免隐式复制几十 GB。
BRIDGE_COPY_CATEGORIES = {"vae", "vae_approx"}


def _vae_files_in(directory: str | Path) -> list[Path]:
    """List safetensors files under <directory>/vae/ (including nested subfolders)."""
    try:
        vdir = Path(directory) / "vae"
        if not vdir.is_dir():
            return []
        return [p for p in vdir.rglob("*.safetensors") if p.is_file()]
    except OSError:
        return []


def _build_vae_bridge(vae_dirs: list[str]) -> str:
    """Expose all attached dirs as one read-only root tela can read as COMFYUI_MODELS.

    VAEs (including nested ones) are always bridged, cross-volume via copy; other
    model categories are hardlinked on the same volume so bare-name lookups (refmod,
    dial, controlnet, LoRA, text encoder, ...) also resolve in extra dirs without
    extra disk usage. Returns the bridge root path, or "" if it could not be prepared.
    """
    bridge_root = MODEL_BRIDGE_DIR
    try:
        bridge_root.mkdir(parents=True, exist_ok=True)
    except OSError:
        return ""
    wanted: dict[tuple[str, str], Path] = {}
    for d in vae_dirs:
        for cat in BRIDGE_CATEGORIES:
            cdir = Path(d) / cat
            if not cdir.is_dir():
                continue
            for src in cdir.rglob("*.safetensors"):
                if src.is_file():
                    wanted.setdefault((cat, src.name.lower()), src)
    # Drop stale bridge files whose source is gone (model replaced/removed).
    try:
        for cat in BRIDGE_CATEGORIES:
            dcat = bridge_root / cat
            if not dcat.is_dir():
                continue
            keep = {name for (c, name) in wanted if c == cat}
            for dst in list(dcat.rglob("*.safetensors")):
                if dst.is_file() and dst.name.lower() not in keep:
                    dst.unlink()
    except OSError:
        pass
    for (cat, _name), src in wanted.items():
        dcat = bridge_root / cat
        try:
            dcat.mkdir(parents=True, exist_ok=True)
        except OSError:
            continue
        dst = dcat / src.name
        try:
            if dst.exists() and dst.stat().st_size == src.stat().st_size:
                continue  # already bridged (same file/size)
            if dst.exists():
                dst.unlink()
        except OSError:
            pass
        try:
            os.link(src, dst)  # same volume: hardlink, no extra space
        except OSError:
            if cat in BRIDGE_COPY_CATEGORIES:
                try:
                    shutil.copy2(src, dst)  # cross volume: VAEs are small, safe to copy
                except OSError:
                    pass
    return str(bridge_root)


def resolve_comfyui_models_root(cfg: dict[str, Any] | None = None) -> str:
    """Pick a single directory for tela's COMFYUI_MODELS (read-only fallback root).

    VAE files have no CLI path flag, so they must live under a model root. When
    VAEs are spread over several attached dirs, merge them into a bridge dir.
    With at most one VAE-bearing dir, point straight at it (zero overhead).
    Returns "" when no attached dir should be exposed (caller pops the env var).
    """
    try:
        mc = cfg if isinstance(cfg, dict) else load_config()
    except Exception:
        mc = {}
    dirs = [str(p) for p in (mc.get("model_dirs") or [mc.get("models_dir", "")]) if str(p).strip()]
    if len(dirs) < 2:
        return ""
    try:
        primary = os.path.normcase(os.path.abspath(str(mc.get("models_dir", "") or dirs[0])))
    except Exception:
        primary = str(mc.get("models_dir", "") or dirs[0]).lower()
    extras = [
        p for p in dirs
        if Path(p).is_dir() and os.path.normcase(os.path.abspath(p)) != primary
    ]
    if not extras:
        return ""
    vae_dirs = [d for d in extras if _vae_files_in(d)]
    if len(vae_dirs) <= 1:
        return vae_dirs[0] if vae_dirs else extras[0]
    bridge = _build_vae_bridge(vae_dirs)
    return bridge or vae_dirs[0]


# External env vars that can redirect tela model / cache resolution outside the
# program directory (stale installs on D:, Windows %LOCALAPPDATA%, HF cache, ...).
_STRAY_ENGINE_ENV_KEYS = (
    "TELA_MODELS", "COMFYUI_MODELS", "H3_MODELS", "COMFYUI_PATH", "COMFYUI_DIR",
    "TELA_CACHE", "TELA_SPILL_DIR", "TELA_WORK_DIR", "TELA_ASSETS_DIR",
    "HF_HOME", "HF_HUB_CACHE", "XDG_CACHE_HOME",
)


def _inject_engine_model_env(env: dict[str, str], cfg: dict[str, Any] | None = None) -> dict[str, str]:
    """Lock every tela subprocess to project-local model and cache roots.

    Models may come from exactly two places: the program's own models dir and
    extra dirs explicitly added in Model Manager. All inherited model/cache
    variables are stripped first, then replaced with paths rooted inside the
    program directory. TELA_OFFLINE=1 prevents the engine from fetching models
    into any Windows cache directory. Never pass --models: tela disables the
    COMFYUI_MODELS fallback root when --models is present.
    """
    for _k in _STRAY_ENGINE_ENV_KEYS:
        env.pop(_k, None)
    try:
        _mc = cfg if isinstance(cfg, dict) else load_config()
        _primary = str(_mc.get("models_dir", "") or "").strip()
        _dirs = [str(p) for p in (_mc.get("model_dirs") or [_primary]) if str(p).strip()]
        if not _dirs:
            _dirs = [str(DEFAULT_MODEL_DIR)]
        env["TELA_MODELS"] = _primary or _dirs[0]
        _comfy_root = resolve_comfyui_models_root(_mc)
        if _comfy_root:
            env["COMFYUI_MODELS"] = _comfy_root
        env["TELA_SPILL_DIR"] = str(_mc.get("spill_dir") or "").strip() or str(DEFAULT_SPILL_DIR)
    except Exception:
        env["TELA_MODELS"] = str(DEFAULT_MODEL_DIR)
        env["TELA_SPILL_DIR"] = str(DEFAULT_SPILL_DIR)
    env["TELA_CACHE"] = str(CACHE_DIR / "tela")
    env["TELA_WORK_DIR"] = str(CACHE_DIR / "serve")
    env["HF_HOME"] = str(CACHE_DIR / "hf")
    env["HF_HUB_CACHE"] = str(CACHE_DIR / "hf" / "hub")
    env["XDG_CACHE_HOME"] = str(CACHE_DIR / "xdg")
    env["TELA_OFFLINE"] = "1"
    return env


def _probe_tela_doctor_json(models_dir: str = "", device: int = 0) -> tuple[dict[str, Any] | None, str]:
    if not (TELA_EXE.is_file() and check_cublas_installed()):
        return None, ""
    cmd = [str(TELA_EXE), "doctor", "--json", "--device", str(max(0, int(device)))]
    env = dict(os.environ)
    env["NO_COLOR"] = "1"
    # 不传 --models：它会禁用 COMFYUI_MODELS 只读回退目录，附加目录里的模型列不出来。
    _inject_engine_model_env(env)
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(TELA_EXE.parent),
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=12,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        raw_out = (proc.stdout or "").strip()
        full_raw = raw_out or (proc.stderr or "").strip()
        s_idx = raw_out.find("{")
        e_idx = raw_out.rfind("}")
        if s_idx != -1 and e_idx > s_idx:
            data = json.loads(raw_out[s_idx : e_idx + 1])
            if isinstance(data, dict):
                return data, full_raw
        return None, full_raw
    except Exception as exc:
        return None, f"doctor --json 调用异常: {exc}"


def _query_nvidia_smi_gpus() -> list[dict[str, Any]]:
    smi = _find_nvidia_smi()
    if not smi:
        return []
    try:
        proc = subprocess.run(
            [smi, "--query-gpu=index,name,driver_version,memory.total,memory.free,compute_cap", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=6,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        gpus: list[dict[str, Any]] = []
        for raw_line in (proc.stdout or "").strip().splitlines():
            parts = [x.strip() for x in raw_line.split(",")]
            if len(parts) < 5:
                continue
            try:
                phys_idx = int(parts[0])
            except ValueError:
                phys_idx = len(gpus)
            cc = _parse_compute_cap(parts[5]) if len(parts) >= 6 else 0
            v_tot = round(float(parts[3]) / 1024.0, 1) if parts[3] else 0.0
            v_free = round(float(parts[4]) / 1024.0, 1) if parts[4] else 0.0
            gpus.append({
                "index": len(gpus),
                "physical_index": phys_idx,
                "name": parts[1],
                "driver_version": parts[2],
                "vram_total_gb": v_tot,
                "vram_free_gb": v_free,
                "gpu_cc": cc,
                "cc_supported": cc == 0 or cc >= 86 or cc == 75,
                "is_blackwell": cc >= 120,
                "recommended_precision": "nvfp4" if cc >= 120 else "int4",
            })
        return gpus
    except Exception:
        return []


def enumerate_nvidia_gpus(force_refresh: bool = False) -> list[dict[str, Any]]:
    """Enumerates all CUDA-visible NVIDIA GPUs aligned to tela `--device N` ordinals."""
    cuda_vis = os.environ.get("CUDA_VISIBLE_DEVICES", "").strip()
    now = time.monotonic()
    if not force_refresh:
        with _GPU_LIST_CACHE_LOCK:
            if (
                _GPU_LIST_CACHE["gpus"] is not None
                and _GPU_LIST_CACHE["cuda_vis"] == cuda_vis
                and (now - _GPU_LIST_CACHE["ts"]) <= 15.0
            ):
                return [dict(g) for g in _GPU_LIST_CACHE["gpus"]]

    smi_gpus = _query_nvidia_smi_gpus()
    drv_ver = smi_gpus[0]["driver_version"] if smi_gpus else ""

    # Respect CUDA_VISIBLE_DEVICES filtering/reordering so ordinal index matches tela `--device N`
    if cuda_vis and smi_gpus:
        tokens = [t.strip() for t in cuda_vis.split(",") if t.strip()]
        if tokens == ["-1"] or tokens == ["NoDevFiles"]:
            visible: list[dict[str, Any]] = []
        elif all(t.isdigit() for t in tokens):
            by_phys = {g["physical_index"]: g for g in smi_gpus}
            visible = []
            for tok in tokens:
                p = int(tok)
                if p in by_phys:
                    rec = dict(by_phys[p])
                    rec["index"] = len(visible)
                    visible.append(rec)
        else:
            visible = smi_gpus[: max(1, len(tokens))]
    else:
        visible = smi_gpus

    # On multi-GPU hosts, reconcile exact CUDA device ordinals & cc via `tela doctor --json --device N`
    if len(visible) > 1 and TELA_EXE.is_file() and check_cublas_installed():
        reconciled: list[dict[str, Any]] = []
        for idx in range(len(visible)):
            data, _ = _probe_tela_doctor_json("", device=idx)
            gpu = (data or {}).get("gpu") or {}
            if gpu.get("ok") is False and not gpu.get("name"):
                continue
            base = dict(visible[idx])
            if gpu.get("name"):
                base["name"] = str(gpu["name"])
            if gpu.get("cc") is not None:
                base["gpu_cc"] = int(gpu["cc"])
            if gpu.get("vram_total_mb"):
                base["vram_total_gb"] = round(float(gpu["vram_total_mb"]) / 1024.0, 1)
            if gpu.get("vram_free_mb"):
                base["vram_free_gb"] = round(float(gpu["vram_free_mb"]) / 1024.0, 1)
            cc = int(base.get("gpu_cc") or 0)
            base["index"] = idx
            base["driver_version"] = base.get("driver_version") or drv_ver
            base["cc_supported"] = cc == 0 or cc >= 86 or cc == 75
            base["is_blackwell"] = cc >= 120
            base["recommended_precision"] = "nvfp4" if cc >= 120 else "int4"
            reconciled.append(base)
        if reconciled:
            visible = reconciled
    elif not visible and TELA_EXE.is_file() and check_cublas_installed():
        for idx in range(8):
            data, _ = _probe_tela_doctor_json("", device=idx)
            gpu = (data or {}).get("gpu") or {}
            if not gpu.get("name"):
                break
            cc = int(gpu.get("cc") or 0)
            visible.append({
                "index": idx,
                "physical_index": idx,
                "name": str(gpu["name"]),
                "driver_version": drv_ver,
                "vram_total_gb": round(float(gpu.get("vram_total_mb") or 0) / 1024.0, 1),
                "vram_free_gb": round(float(gpu.get("vram_free_mb") or 0) / 1024.0, 1),
                "gpu_cc": cc,
                "cc_supported": cc == 0 or cc >= 86 or cc == 75,
                "is_blackwell": cc >= 120,
                "recommended_precision": "nvfp4" if cc >= 120 else "int4",
            })

    with _GPU_LIST_CACHE_LOCK:
        _GPU_LIST_CACHE["ts"] = time.monotonic()
        _GPU_LIST_CACHE["cuda_vis"] = cuda_vis
        _GPU_LIST_CACHE["gpus"] = [dict(g) for g in visible]
    return visible


def get_active_gpu_device(cfg: dict[str, Any] | None = None, gpus: list[dict[str, Any]] | None = None) -> int:
    conf = cfg if cfg is not None else load_config()
    try:
        dev = max(0, int(conf.get("gpu_device") or 0))
    except (TypeError, ValueError):
        dev = 0
    if gpus is not None and gpus and dev >= len(gpus):
        dev = 0
    return dev


def _device_cli_flags(doc: dict[str, Any], cfg: dict[str, Any]) -> list[str]:
    dev = int(doc["gpu_device"]) if doc.get("gpu_device") is not None else get_active_gpu_device(cfg)
    cnt = int(doc.get("gpu_count") or 1)
    if dev > 0 or cnt > 1:
        return ["--device", str(max(0, dev))]
    return []


def inspect_nvidia_driver(device: int | None = None) -> dict[str, Any]:
    res: dict[str, Any] = {
        "has_gpu": False,
        "gpu_name": "",
        "driver_version": "",
        "vram_total_gb": 0.0,
        "gpu_count": 0,
        "driver_ok": True,
        "driver_warn": "",
        "message": "待检测",
    }
    if os.name != "nt":
        return res
    if not _find_nvidia_smi():
        res["driver_ok"] = False
        res["message"] = "未检测到 NVIDIA 显卡驱动（请先安装 NVIDIA 官方驱动 572+）"
        return res
    try:
        gpus = enumerate_nvidia_gpus()
        res["gpu_count"] = len(gpus)
        if gpus:
            idx = get_active_gpu_device(gpus=gpus) if device is None else max(0, min(len(gpus) - 1, int(device)))
            g = gpus[idx]
            res["has_gpu"] = True
            res["gpu_name"] = g["name"]
            res["driver_version"] = g.get("driver_version", "")
            res["vram_total_gb"] = g["vram_total_gb"]
            ver_str = res["driver_version"]
            if ver_str and ver_str.split(".")[0].isdigit():
                major = int(ver_str.split(".")[0])
                if major < 570:
                    res["driver_ok"] = False
                    res["driver_warn"] = f"当前驱动 {ver_str} 低于 CUDA 12.8 要求，请升级至 NVIDIA 572+ 驱动"
                    res["message"] = res["driver_warn"]
                elif major < 572:
                    res["driver_ok"] = True
                    res["driver_warn"] = f"当前驱动 {ver_str} 建议升级至 572+ 以获得完整 CUDA 12.8 支持"
                    res["message"] = f"{g['name']} ({g['vram_total_gb']:.0f}GB) · 驱动 {ver_str}"
                else:
                    res["driver_ok"] = True
                    res["message"] = f"{g['name']} ({g['vram_total_gb']:.0f}GB) · 驱动 {ver_str}"
            else:
                res["message"] = f"{g['name']} ({g['vram_total_gb']:.0f}GB)"
    except Exception as exc:
        res["message"] = f"驱动读取提示: {exc}"
    return res


def get_host_memory_info() -> dict[str, float]:
    """Reads real physical RAM AND Windows total/available commit memory (RAM + PageFile)."""
    info = {
        "ram_total_gb": 0.0,
        "ram_avail_gb": 0.0,
        "commit_total_gb": 0.0,
        "commit_avail_gb": 0.0,
        "pagefile_gb": 0.0,
    }
    if os.name == "nt":
        try:
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(stat)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                info["ram_total_gb"] = round(stat.ullTotalPhys / (1024**3), 1)
                info["ram_avail_gb"] = round(stat.ullAvailPhys / (1024**3), 1)
                info["commit_total_gb"] = round(stat.ullTotalPageFile / (1024**3), 1)
                info["commit_avail_gb"] = round(stat.ullAvailPageFile / (1024**3), 1)
                info["pagefile_gb"] = round(max(0.0, (stat.ullTotalPageFile - stat.ullTotalPhys) / (1024**3)), 1)
                return info
        except Exception:
            pass
    else:
        try:
            pages = os.sysconf("SC_PHYS_PAGES")
            page_size = os.sysconf("SC_PAGE_SIZE")
            total = round((pages * page_size) / (1024**3), 1)
            info["ram_total_gb"] = total
            info["commit_total_gb"] = total
        except Exception:
            pass
    return info


def compute_vram_budget_flags(
    vram_total_gb: float,
    vram_policy: str,
    explicit_budget: str = "",
    disabled: bool = False,
) -> list[str]:
    """Computes exact --vram-budget and --qkv-chunk flags for 6GB~32GB+ GPUs."""
    # 仅启用 --qkv-chunk auto；--preload-codecs 保持引擎 CLI 默认 off。
    # 该选项要求 host RAM > 40GB(text=int4)/36GB(text=int8) 且显存预算 > 12GB；
    # 8G 显存 + 32G 内存下开启会把 Qwen3-VL/VAE 挤进磁盘常驻、把 DiT resident 压到 0/50，
    # 触发整块权重流式读盘（100% 硬盘活动、加载与文本编码显著变慢）。
    tail = ["--qkv-chunk", "auto"]
    # "Not set" mode: never inject a VRAM budget; let the engine decide by itself.
    if disabled:
        return tail
    if explicit_budget:
        return ["--vram-budget", explicit_budget, *tail]
    if vram_policy == "low_vram":
        cap = "4600mb" if 0 < vram_total_gb <= 7.0 else "6gb"
        return ["--vram-budget", cap, *tail]
    if vram_total_gb <= 0:
        return tail
    if vram_total_gb <= 7.0:
        return ["--vram-budget", "4600mb", *tail]
    if vram_total_gb <= 9.0:
        return ["--vram-budget", "6gb", *tail]
    if vram_total_gb <= 11.0:
        return ["--vram-budget", "7gb", *tail]
    if vram_total_gb <= 13.5:
        return ["--vram-budget", "9gb", *tail]
    if vram_total_gb <= 17.5:
        return ["--vram-budget", "12gb", *tail]
    return tail


_DOCTOR_CACHE_LOCK = threading.Lock()
_DOCTOR_CACHE: dict[str, Any] = {"ts": 0.0, "models_dir": "", "device": -1, "data": None}


def get_cached_doctor(models_dir: str = "", max_age: float = 8.0, device: int | None = None) -> dict[str, Any]:
    dev = get_active_gpu_device() if device is None else max(0, int(device))
    now = time.monotonic()
    with _DOCTOR_CACHE_LOCK:
        if (
            _DOCTOR_CACHE["data"] is not None
            and _DOCTOR_CACHE["models_dir"] == models_dir
            and _DOCTOR_CACHE["device"] == dev
            and (now - _DOCTOR_CACHE["ts"]) <= max_age
        ):
            return dict(_DOCTOR_CACHE["data"])
    doc = run_tela_doctor(models_dir, device=dev)
    with _DOCTOR_CACHE_LOCK:
        _DOCTOR_CACHE["ts"] = time.monotonic()
        _DOCTOR_CACHE["models_dir"] = models_dir
        _DOCTOR_CACHE["device"] = dev
        _DOCTOR_CACHE["data"] = dict(doc)
    return doc


def list_windows_drives() -> list[dict[str, Any]]:
    drives: list[dict[str, Any]] = []
    if os.name == "nt":
        media_map = sysmon._probe_media_map()
        for letter in "CDEFGHIJ":
            root = Path(f"{letter}:\\")
            if root.exists():
                try:
                    usage = shutil.disk_usage(str(root))
                    info = media_map.get(letter, {})
                    drives.append({
                        "drive": f"{letter}:",
                        "default_dir": f"{letter}:\\Tela_Models",
                        "free_gb": round(usage.free / (1024**3), 1),
                        "total_gb": round(usage.total / (1024**3), 1),
                        "media": info.get("media", ""),
                        "bus": info.get("bus", ""),
                    })
                except OSError:
                    pass
    else:
        usage = shutil.disk_usage(str(ROOT_DIR))
        drives.append({
            "drive": "/",
            "default_dir": str(ROOT_DIR / "models"),
            "free_gb": round(usage.free / (1024**3), 1),
            "total_gb": round(usage.total / (1024**3), 1),
        })
    return drives


def _engine_subprocess_env(exe: Path) -> dict[str, str]:
    env = dict(os.environ)
    # Git Bash / MSYS launches pass a colon-separated PATH; native tela.exe needs ';'.
    raw = env.get("PATH", "")
    parts = [p for p in raw.split(";") if p]
    if os.name == "nt" and len(parts) <= 1:
        # 从冒号分隔的混合 PATH 中提取盘符路径。Windows 盘符路径自身含冒号，
        # 故以「:盘符\」作为段边界切分，丢弃 POSIX 段（如 /usr/bin）。
        wins: list[str] = []
        for m in re.finditer(r"[A-Za-z]:[/\\][^:]*", raw):
            wins.append(m.group(0).rstrip(":"))
        parts = wins
    bindir = str(exe.parent)
    if bindir.lower() not in [p.lower() for p in parts]:
        parts.insert(0, bindir)
    env["PATH"] = ";".join(parts)
    # Every tela subprocess (version/help/doctor/render/serve) inherits this
    # environment, so lock model and cache roots here once for all callers.
    return _inject_engine_model_env(env)


def get_tela_version() -> str:
    if not TELA_EXE.is_file():
        return ""
    try:
        proc = subprocess.run(
            [str(TELA_EXE), "--version"],
            cwd=str(TELA_EXE.parent),
            env=_engine_subprocess_env(TELA_EXE),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=20,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        out = (proc.stdout or proc.stderr or "").strip()
        m = re.search(r"tela\s+([0-9]+\.[0-9]+\.[0-9]+[^\s]*)", out, re.I)
        if not m:
            m = re.search(r"(\d+\.\d+\.\d+)", out)
        return m.group(1) if m else out[:40]
    except Exception:
        return ""


def parse_semver(ver: str) -> tuple[int, int, int] | None:
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", ver or "")
    if not m:
        return None
    return (int(m.group(1)), int(m.group(2)), int(m.group(3)))


def tela_version_at_least(ver: str, min_ver: tuple[int, int, int]) -> bool:
    """Returns True when ver is unknown/absent (preserves unit-test mocks) or >= min_ver."""
    parsed = parse_semver(ver)
    return True if parsed is None else parsed >= min_ver


def compute_tela_capabilities(ver: str) -> dict[str, Any]:
    parsed = parse_semver(ver)
    rec = parse_semver(RECOMMENDED_TELA_VERSION) or (0, 4, 21)
    return {
        "ref_cache": tela_version_at_least(ver, (0, 4, 9)),
        "attn_fp4": tela_version_at_least(ver, (0, 4, 11)),
        "vae_bf16": tela_version_at_least(ver, (0, 4, 16)),
        "viggle_remake": tela_version_at_least(ver, (0, 4, 19)),
        "recommended_version": RECOMMENDED_TELA_VERSION,
        "best_version": BEST_TELA_VERSION,
        "needs_upgrade": parsed is not None and parsed < rec,
    }


# ---- Tela engine capability probe (dynamic --help parsing + static fallback) ----
# 能力探测：启动时解析 `tela --help`，以引擎实际支持为准渲染 UI / 构造命令。
# 引擎升级后新参数自动出现；探测失败（无 GPU / rc!=0 / 超时）时退回与 BEST 版本
# 对应的静态能力表，保证老环境行为不变。这是"与时俱进、免手工补参数"的核心。
_STATIC_CAPABILITIES: dict[str, Any] = {
    "source": "static",
    "version": BEST_TELA_VERSION,
    "samplers": [
        "lcm", "euler", "piflow", "res_multistep", "res_2s", "er_sde",
        "euler_ancestral", "dpmpp_2m", "dpmpp_2m_sde", "dpmpp_3m_sde",
    ],
    "features": {
        "frame_pins": True,          # --pins 关键帧钉帧（普通参考视频 / Viggle Remake 均可用）
        "swiglu_quant": True,
        "upscaler": True,
        "plato_key": True,
        "preview_scale": True,
        "ram_budget": True,
        "spill_dir": True,
        "api_key": True,
        "audio_slice": True,
        "ref_window": True,
        "canvas_latent": True,
        "shots_dry_run": True,
        "lora_fold": True,
        "lora_branch": True,
        "lora_ref": True,
        # 0.5.20 新增能力（BEST 对齐；老引擎经探测/版本判定后关闭）。
        "controlnet": True,
        "dial": True,
        "spark_reblock_reuse": True,
        "prompt_ref": True,
        "ref_match_max": True,
        # 0.5.21/0.5.22 新增能力（BEST 对齐；老引擎经探测/版本判定后关闭）。
        "guidance": True,
        "slg": True,
        "extend": True,
        "dub": True,
        "metadata": True,
        "from_spec": True,
        "offline": True,
        "refiner_residency": True,
        "preview_neural": True,  # --preview vae/path（神经预览）；linear=色块预览老逻辑
        "quant_w4a16": True,     # text=w4a16 / vae-video-dec=fp16
        # 0.5.24 新增能力（BEST 对齐；老引擎经探测/版本判定后关闭）。
        "spectral": True,          # --spectral off|on|speed 谱追踪粗到细 DCT 扩散
        "video_codec": True,       # --video-codec libx264|h264_nvenc|auto + --video-preset
        "latent_upscaler": True,   # --latent-upscaler TaoMate-RefVSR latent 二采
        # 0.6.0 新增能力
        "extend_latent": True,     # --extend <latent.safetensors>[:head|:tail] 无损潜空间续写
        "prefix_noise_aug": True,  # --prefix-noise-aug <0..0.5> 冻结前缀加噪增强
        "gpu_limit": True,         # --gpu-limit <10..100[%]|off|auto> 显存占用量百分比上限
        "qkv_chunk": True,         # --qkv-chunk auto|off|N
        "preload_codecs": True,    # --preload-codecs on|off
        "strict_fastpath": True,   # --strict-fastpath on|off 快路径契约守卫
        "save_request": True,      # --save-request <path.safetensors> 导出可复现请求
        "decode_subcommand": True, # tela decode <seg1.safetensors> ... -o <out> 独立纯 VAE 解码
        "decode_off": True,        # --decode off（或 -o *.safetensors）只采样不解码，落盘 latent
        # 0.6.3 新增能力（--lora 的 :sigma= / :blocks= 门控）
        "lora_gating": True,
    },
}

_CAP_PROBE_CACHE: dict[str, Any] = {"key": "", "data": None}

# --help 文本里出现这些 flag 即视为引擎支持；键是能力名，值是 help 里的确切 token。
_CAP_FLAG_TOKENS: dict[str, str] = {
    "frame_pins": "--pins",  # 0.5.26 写成 --pins <""|f0,none,...>，不再有 <csv>
    "swiglu_quant": "--swiglu-quant",
    "upscaler": "--upscaler",
    "plato_key": "--plato-key",
    "preview_scale": "--preview-scale",
    "ram_budget": "--ram-budget",
    "spill_dir": "--spill-dir",
    "api_key": "--api-key",
    "audio_slice": ":<start>-<end>",
    "ref_window": ":w<range>",
    "canvas_latent": "--canvas",
    "controlnet": "--controlnet",
    "dial": "--dial",
    "spark_reblock_reuse": "--spark-reblock-reuse",
    "prompt_ref": ":prompt keeps a ref",
    "ref_match_max": ":match",
    "guidance": "--guidance",
    "slg": "--slg",
    "extend": "--extend <path>",
    "dub": "--dub <video>",
    "metadata": "--metadata embed|sidecar|none",
    "from_spec": "--from <file",
    "offline": "--offline",
    "refiner_residency": "--refiner-residency",
    "preview_neural": "|linear|vae|path",
    "preview_fps": "[:fps=<N>]",  # 0.5.26 新增 --preview <mode>[:fps=N]；0.6.3 实测 linear 不接受该后缀，仅 vae 可用
    "quant_w4a16": "w4a16",
    "spectral": "--spectral [off|on",
    "video_codec": "--video-codec libx264|h264_nvenc|auto",
    "latent_upscaler": "--latent-upscaler <name|path|",  # 0.5.26 用 none 替代 off，取公共前缀兼容两版
    # 0.6.0 新增
    "extend_latent": "[:head|:tail]",  # --extend 新增 latent.safetensors 与 :head/:tail/:at= 修饰
    "prefix_noise_aug": "--prefix-noise-aug",
    "gpu_limit": "--gpu-limit",
    "qkv_chunk": "--qkv-chunk",
    "preload_codecs": "--preload-codecs",
    "strict_fastpath": "--strict-fastpath",
    "save_request": "--save-request",
    "decode_subcommand": "tela decode <seg1.safetensors>",
    "stop_after_step": "--stop-after-step",
    # 0.6.3 新增
    "lora_gating": "[:sigma=<lo>..<hi>]",
}


def _cap_probe_key(exe: Path) -> str:
    try:
        st = exe.stat()
        return f"{str(exe).lower()}|{st.st_mtime_ns}|{st.st_size}"
    except Exception:
        return str(exe).lower()


_PREVIEW_ENDPOINT_CACHE: dict[str, str] = {}


def detect_preview_endpoint(exe: Path | None = None) -> str:
    """识别引擎二进制里编译进的预览端点类型，供 HTTP 预览后备方案判断。

    official_png = 官方 0.5.26 (GET /v1/videos/{id}/preview 返回 image/png + X-Tela-Preview-Step)；
    none = 老版本无端点。按 exe 的 mtime/size 缓存，分块读取避免整文件入内存。
    """
    target = exe or TELA_EXE
    key = _cap_probe_key(target)
    cached = _PREVIEW_ENDPOINT_CACHE.get(key)
    if cached is not None:
        return cached
    result = "none"
    if target.is_file():
        try:
            with open(target, "rb") as fh:
                tail = b""
                while True:
                    chunk = fh.read(1 << 20)
                    if not chunk:
                        break
                    buf = tail + chunk
                    if b"X-Tela-Preview-Step" in buf or b"preview_not_ready" in buf:
                        result = "official_png"
                        break
                    tail = buf[-64:]
        except OSError:
            result = "none"
    _PREVIEW_ENDPOINT_CACHE[key] = result
    return result


def parse_engine_help(help_text: str, version: str = "") -> dict[str, Any]:
    """Parses `tela --help` text into a capability dict. Never raises."""
    text = help_text or ""
    samplers: list[str] = []
    m = re.search(r"--sampler\s*<([^>]+)>", text)
    if m:
        samplers = [s.strip() for s in m.group(1).split("|") if s.strip()]
    if not samplers:
        samplers = list(_STATIC_CAPABILITIES["samplers"])
    features: dict[str, bool] = {}
    for cap, token in _CAP_FLAG_TOKENS.items():
        features[cap] = token in text
    # LoRA 新语法在 help 里写成 file[:s[:fold|branch|ref]]，按该片段整体判定。
    lora_new = "fold|branch|ref" in text or "fold" in text and "branch" in text
    for cap in ("lora_fold", "lora_branch", "lora_ref"):
        features[cap] = bool(lora_new)
    ver = version or ""
    vm = re.search(r"(\d+\.\d+\.\d+)", text)
    if vm:
        ver = vm.group(1)
    # --shots --dry-run 在 help 里未必列出，按引擎版本保守判定（0.5.19+）。
    features["shots_dry_run"] = tela_version_at_least(ver, (0, 5, 19))
    # tela decode 子命令与 --decode off 从 0.6.0 起提供：help 只列出 decode 子命令行，
    # 不单列 --decode（属子命令内部开关），所以按子命令 token 或版本号判定。
    if "tela decode <seg1.safetensors>" not in text:
        features["decode_subcommand"] = False
    features["decode_off"] = bool(features.get("decode_subcommand")) or tela_version_at_least(ver, (0, 6, 0))
    return {
        "source": "probe",
        "version": ver,
        "samplers": samplers,
        "features": features,
    }


def get_engine_capabilities(force: bool = False, exe: Path | None = None) -> dict[str, Any]:
    """Returns probed engine capabilities, cached by exe mtime/size. Static fallback on any failure."""
    target = exe or TELA_EXE
    key = _cap_probe_key(target)
    if not force and _CAP_PROBE_CACHE.get("key") == key and _CAP_PROBE_CACHE.get("data"):
        return dict(_CAP_PROBE_CACHE["data"])
    data: dict[str, Any] | None = None
    probe_error = ""
    if target.is_file():
        # tela 在任何命令（含 --help）前会探测 GPU；服务启动瞬间若 GPU 被其它
        # 子进程占用，可能瞬时返回 rc=5。重试一次避免误降级到静态表。
        for attempt in range(2):
            try:
                proc = subprocess.run(
                    [str(target), "--help"], capture_output=True, text=True,
                    encoding="utf-8", errors="replace", timeout=25, cwd=str(target.parent),
                    env=_engine_subprocess_env(target),
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                )
                out = (proc.stdout or "") + (proc.stderr or "")
                if "--sampler" in out and "usage:" in out.lower():
                    vm = re.search(r"(\d+\.\d+\.\d+)", out)
                    data = parse_engine_help(out, vm.group(1) if vm else "")
                    break
                probe_error = f"rc={proc.returncode}, no usage/sampler in help output"
            except Exception as exc:
                probe_error = f"{type(exc).__name__}: {exc}"
                data = None
            if attempt == 0:
                import time as _time
                _time.sleep(0.6)
    if data is None:
        data = dict(_STATIC_CAPABILITIES)
        data["features"] = dict(_STATIC_CAPABILITIES["features"])
        data["samplers"] = list(_STATIC_CAPABILITIES["samplers"])
        data["source"] = "static_fallback"
        data["probe_error"] = probe_error
    # 20 系 (sm_75) 现在用闲兔社区构建（基于官方 tela v0.5.25，能力全集）。
    # 探测成功时 features 就是引擎真实能力，无需干预；仅在探测失败走静态兜底
    # 且仍是 20 系时保守关闭 0.5.x 能力，避免给可能残留的老 fork（0.4.27）注入未知 flag。
    if engine_profile()["sm75"] and data.get("source") == "static_fallback":
        feats = dict(data.get("features") or {})
        for cap in ("shots_dry_run", "upscaler", "lora_fold", "lora_branch", "lora_ref",
                    "swiglu_quant", "plato_key", "api_key", "spill_dir", "ram_budget",
                    "preview_scale", "canvas_latent", "ref_window",
                    "guidance", "slg", "extend", "dub", "metadata", "from_spec",
                    "offline", "refiner_residency", "preview_neural", "quant_w4a16",
                    "spectral", "video_codec", "latent_upscaler",
                    "extend_latent", "prefix_noise_aug", "gpu_limit", "qkv_chunk",
                    "preload_codecs", "strict_fastpath", "save_request",
                    "decode_subcommand", "decode_off", "stop_after_step",
                    "lora_gating"):
            feats[cap] = False
        data["features"] = feats
    data["preview_endpoint"] = detect_preview_endpoint(target)
    _CAP_PROBE_CACHE["key"] = key
    _CAP_PROBE_CACHE["data"] = data
    return dict(data)


def engine_supports(cap: str) -> bool:
    """True when the active engine advertises `cap`. Used to gate command injection."""
    feats = get_engine_capabilities().get("features") or {}
    return bool(feats.get(cap, False))


def engine_profile(gpu_cc: int | None = None) -> dict[str, Any]:
    """Single source of truth for which engine family is active.

    20-series (sm_75, cc 75) runs the community build xiantuhenlan/Xiantu-Tela-RTX20,
    based on official tela 0.5.25, because official prebuilt packages omit sm_75 kernels.
    Everything else uses official tela. cc<=0 (undetected) is treated as official so
    nothing is silently gated.
    """
    if gpu_cc is None:
        try:
            gpu_cc = int((get_cached_doctor().get("gpu_cc") or 0))
        except Exception:
            gpu_cc = 0
    cc = int(gpu_cc or 0)
    sm75 = cc == 75
    return {
        "kind": "sm75_fork" if sm75 else "official",
        "sm75": sm75,
        "gpu_cc": cc,
        "repo": TELA_SM75_REPO if sm75 else TELA_RELEASES_URL,
    }


def sm75_active(gpu_cc: int | None = None) -> bool:
    return engine_profile(gpu_cc)["sm75"]


def run_tela_doctor(models_dir: str = "", device: int | None = None) -> dict[str, Any]:
    """Runs `tela doctor --json --device N` for the selected GPU and merges real Windows physical + commit memory stats."""
    mem = get_host_memory_info()
    gpus = enumerate_nvidia_gpus()
    dev = get_active_gpu_device(gpus=gpus) if device is None else max(0, int(device))
    if gpus and dev >= len(gpus):
        dev = 0
    cuda_vis = os.environ.get("CUDA_VISIBLE_DEVICES", "").strip()
    tela_ver = get_tela_version()
    info: dict[str, Any] = {
        "tela_exists": TELA_EXE.is_file(),
        "tela_version": tela_ver,
        "tela_caps": compute_tela_capabilities(tela_ver),
        "codec_gazer": None,
        "gpu_device": dev,
        "gpu_count": len(gpus),
        "cuda_visible_devices": cuda_vis,
        "gpu_name": "未检测到 NVIDIA GPU",
        "gpu_cc": 0,
        "gpu_support": "unknown",
        "cc_supported": True,
        "is_blackwell": False,
        "recommended_precision": "int4",
        "vram_total_gb": 0.0,
        "vram_free_gb": 0.0,
        "cuda_driver_version": 0,
        "cuda_runtime_version": 0,
        "max_resident_blocks": {},
        "ram_total_gb": mem["ram_total_gb"],
        "ram_avail_gb": mem["ram_avail_gb"],
        "commit_total_gb": mem["commit_total_gb"],
        "commit_avail_gb": mem["commit_avail_gb"],
        "pagefile_gb": mem["pagefile_gb"],
        "vram_tier": "mid",
        "raw_output": "",
    }
    if gpus and dev < len(gpus):
        sel = gpus[dev]
        info["gpu_name"] = sel["name"]
        info["vram_total_gb"] = sel["vram_total_gb"]
        info["vram_free_gb"] = sel["vram_free_gb"]
        info["gpu_cc"] = sel["gpu_cc"]

    data, raw_out = _probe_tela_doctor_json(models_dir, device=dev)
    if raw_out:
        info["raw_output"] = raw_out
    if data:
        gpu = data.get("gpu") or {}
        host = data.get("host") or {}
        media = data.get("media") or {}
        if "codec_gazer" in media:
            info["codec_gazer"] = bool(media.get("codec_gazer"))
        if gpu.get("name"):
            info["gpu_name"] = str(gpu["name"])
        if gpu.get("cc") is not None:
            info["gpu_cc"] = int(gpu["cc"])
        if gpu.get("support"):
            info["gpu_support"] = str(gpu["support"])
        if gpu.get("vram_total_mb"):
            info["vram_total_gb"] = round(float(gpu["vram_total_mb"]) / 1024.0, 1)
        if gpu.get("vram_free_mb"):
            info["vram_free_gb"] = round(float(gpu["vram_free_mb"]) / 1024.0, 1)
        if gpu.get("driver_version"):
            info["cuda_driver_version"] = int(gpu["driver_version"])
        if gpu.get("runtime_version"):
            info["cuda_runtime_version"] = int(gpu["runtime_version"])
        if isinstance(gpu.get("max_resident_blocks"), dict):
            info["max_resident_blocks"] = gpu["max_resident_blocks"]
        if host.get("ram_total_mb") and info["ram_total_gb"] <= 0:
            info["ram_total_gb"] = round(float(host["ram_total_mb"]) / 1024.0, 1)
        if host.get("ram_avail_mb") and info["ram_avail_gb"] <= 0:
            info["ram_avail_gb"] = round(float(host["ram_avail_mb"]) / 1024.0, 1)

    cc = info["gpu_cc"]
    info["cc_supported"] = cc == 0 or cc >= 86 or cc == 75
    info["is_blackwell"] = cc >= 120
    info["recommended_precision"] = "nvfp4" if cc >= 120 else "int4"
    info["engine_profile"] = engine_profile(cc)

    total_vram = info["vram_total_gb"]
    if total_vram >= 20.0:
        info["vram_tier"] = "high"
    elif total_vram >= 11.5:
        info["vram_tier"] = "mid"
    elif total_vram > 0:
        info["vram_tier"] = "low"
    with _DOCTOR_CACHE_LOCK:
        _DOCTOR_CACHE["ts"] = time.monotonic()
        _DOCTOR_CACHE["models_dir"] = models_dir
        _DOCTOR_CACHE["device"] = dev
        _DOCTOR_CACHE["data"] = dict(info)
    return info


# ==============================================================================
# Global Task Runner & Live Log Broadcaster (Single GPU Serial Queue)
# ==============================================================================
DEBUG_LOG_FILE = LOG_DIR / "latest_debug.log"

_LOG_SECRET_KEYS = {
    "api_key", "apikey", "plato_key", "token", "access_token", "secret",
    "password", "llm_api_key", "authorization", "credential", "private_key",
}


def _ensure_run_log_dir() -> None:
    try:
        RUN_LOG_DIR.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass


def _redact_log_value(key: str, value: Any) -> Any:
    """Mask secrets in parameter snapshots so logs can be shared safely."""
    if str(key).lower() in _LOG_SECRET_KEYS:
        if value in (None, "", 0, False):
            return value
        return "***"
    return value


def _serialize_log_params(obj: Any, _depth: int = 0) -> Any:
    """Recursively turn request/cfg/doctor objects into JSON-safe, redacted values."""
    if _depth > 6:
        return "<max depth>"
    if isinstance(obj, BaseModel):
        obj = obj.model_dump()
    if isinstance(obj, dict):
        # 提示词强化 / LLM 相关配置（llm_*）与本次生成无关，且会把一长串缓存模型名、
        # api base、system prompt 等写进每次运行日志造成污染，统一不落入参数快照。
        return {
            str(k): _redact_log_value(k, _serialize_log_params(v, _depth + 1))
            for k, v in obj.items()
            if not str(k).lower().startswith("llm_")
        }
    if isinstance(obj, (list, tuple, set)):
        return [_serialize_log_params(v, _depth + 1) for v in obj]
    if isinstance(obj, (str, int, float, bool)) or obj is None:
        return obj
    if isinstance(obj, Path):
        return str(obj)
    return str(obj)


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


def _resolve_ref_size(raw: Any, default: str) -> str:
    """解析参考图 size 后缀：none=不缩放（裸路径）；auto/空沿用 default；否则规范化为 '<n>mp'（0.2~8mp 限幅）。
    tela 0.5.20 新增 match/max：match 按生成像素面积缩放（等同 auto 默认行为），
    max 将短边封顶 2048 且不放大；两者仅对图片参考生效。"""
    s = str(raw or "").strip().lower()
    if not s or s in ("auto", "default", "自动", "默认"):
        return default
    if s in ("match", "max"):
        return s
    if s in ("none", "off", "raw", "original", "不缩放", "原图"):
        return "none"
    m = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)\s*(?:mp)?", s)
    if not m:
        return default
    try:
        v = float(m.group(1))
    except (TypeError, ValueError):
        return default
    if not (0.2 <= v <= 8.0):
        return default
    return f"{v:g}mp"


def _ref_spec(path: str, size: str, prompt_only: bool = False) -> str:
    """生成 --ref 参数值：size=none 时下发裸路径（原图全尺寸），否则加 :<n>mp / :match / :max 后缀。
    tela 0.5.20 的 :prompt 把该参考只送提示词编码器、跳过 VAE 与 DiT 参考行。"""
    s = str(size or "").strip().lower()
    spec = path if s in ("none", "off", "raw", "original", "不缩放", "原图") else f"{path}:{size}"
    if prompt_only:
        spec += ":prompt"
    return spec


def _ref_size_cap(req: Any, default: str) -> str:
    """统一解析 ref size：0.5.20 的 ref_size_mode=match|max 覆盖 n mp 数值（仅图片）。"""
    cap = _resolve_ref_size(getattr(req, "ref_size", "auto"), default)
    mode = str(getattr(req, "ref_size_mode", "auto") or "auto").strip().lower()
    if mode in ("match", "max") and engine_supports("ref_match_max"):
        return mode
    return cap


def _ref_prompt_only(req: Any) -> bool:
    """0.5.20 :prompt 仅提示词引用；需引擎支持 prompt_ref，老引擎忽略。"""
    return bool(getattr(req, "ref_prompt_only", False)) and engine_supports("prompt_ref")


def _mp_cap_for_repeat(value: str, raw: Any = None) -> str:
    """镜像编译期参考图 size 规则，仅用于日志诊断：单/双图 0.92mp，多图 0.5mp。"""
    try:
        default = "0.92mp" if int(value or 0) <= 2 else "0.5mp"
    except (TypeError, ValueError):
        default = "0.92mp"
    return _resolve_ref_size(raw, default)


def _reference_diagnostics(req: Any) -> dict[str, Any]:
    """记录每张参考图的原始像素/文件体积与实际下发给 tela 的分辨率，便于定位身份细节在哪一步丢失。"""
    if req is None or not hasattr(req, "model_dump"):
        return {}
    try:
        d = req.model_dump()
    except Exception:
        return {}
    # 图像生成 / 视频生成 / 人物替换 三条链路的参考图字段
    paths: list[str] = []
    for key in ("ref_images", "ref_items", "ref_image", "extra_ref_images"):
        val = d.get(key)
        if isinstance(val, str):
            if val.strip():
                paths.append(val.strip())
        elif isinstance(val, (list, tuple)):
            paths += [str(x).strip() for x in val if str(x).strip()]
    # 去重保序；音频/视频参考不做像素缩放诊断
    seen: set[str] = set()
    paths = [p for p in paths if not (p in seen or seen.add(p))]
    img_paths = [p for p in paths if Path(p).suffix.lower() in (".png", ".jpg", ".jpeg", ".webp")]
    cap = _mp_cap_for_repeat(str(len(img_paths)), d.get("ref_size", "auto"))
    try:
        cap_mp = float(str(cap).lower().replace("mp", ""))
    except ValueError:
        cap_mp = float("inf")  # none=原图：不缩放，k 计算会取到 1.0
    items: list[dict[str, Any]] = []
    for p in paths:
        fp = Path(p)
        entry: dict[str, Any] = {
            "name": fp.name,
            "kind": "image" if fp.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp") else "audio/video",
            "bytes": fp.stat().st_size if fp.is_file() else None,
        }
        if entry["kind"] == "image" and fp.is_file():
            meta = probe_media_file(fp)
            w, h = int(meta.get("width") or 0), int(meta.get("height") or 0)
            if not (w and h):
                w, h = _image_size_from_header(fp)
            entry["width"] = w
            entry["height"] = h
            entry["orig_mp"] = round(w * h / 1_000_000.0, 3) if w and h else None
            entry["tela_size_suffix"] = cap
            if w and h:
                k = min(1.0, (cap_mp * 1_000_000.0 / (w * h)) ** 0.5)
                entry["tela_effective_wh"] = [max(1, round(w * k)), max(1, round(h * k))]
                entry["downscale_ratio"] = round(k, 3)
        items.append(entry)
    return {
        "image_ref_count": len(img_paths),
        "image_size_suffix": cap if img_paths else None,
        "items": items,
    }


def _collect_system_profile(doc: dict[str, Any] | None = None) -> dict[str, Any]:
    """采集用户电脑配置写入运行日志头，便于用户反馈日志时辅助推断环境问题。

    纯静态信息（系统/CPU/内存/GPU/驱动/Python），调用极轻量；GPU 优先复用 doctor
    已采集的结果，缺失时再落到 sysmon 静态查询。任何一项失败都不影响日志写入。
    """
    prof: dict[str, Any] = {
        "os": platform.platform(),
        "os_version": platform.version(),
        "cpu": sysmon.cpu_name(),
        "cpu_cores": os.cpu_count() or 0,
        "python_version": platform.python_version(),
    }
    try:
        prof["ram_total_gb"] = sysmon.memory_info().get("total_gb", 0)
    except Exception:
        prof["ram_total_gb"] = 0
    d = doc or {}
    prof["gpu"] = str(d.get("gpu_name") or "")
    prof["vram_total_gb"] = d.get("vram_total_gb", 0)
    prof["cuda_driver"] = d.get("cuda_driver_version", 0)
    prof["tela_version"] = str(d.get("tela_version") or "")
    if not prof["gpu"]:
        try:
            g = sysmon.gpu_info()
            prof["gpu"] = str(g.get("name") or "")
            prof["vram_total_gb"] = g.get("vram_total_gb", 0)
        except Exception:
            pass
    return prof


def _write_param_snapshot(log_path: Path, task_type: str, title: str, args: tuple[Any, ...]) -> None:
    """Write a full parameter snapshot header into a per-run log file."""
    header: dict[str, Any] = {
        "event": "task_start",
        "task_type": task_type,
        "title": title,
        "started_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "app_version": APP_VERSION,
        "frontend_version": _LAST_FRONTEND_VERSION,
        "python": sys.executable,
        "python_version": platform.python_version(),
        "workdir": str(ROOT_DIR),
    }
    # Convention: start_task(type, title, fn, req, cfg, doc, ...)
    labels = ["request", "config", "doctor", "extra_3", "extra_4"]
    for idx, arg in enumerate(args):
        label = labels[idx] if idx < len(labels) else f"extra_{idx}"
        header[label] = _serialize_log_params(arg)
    if args:
        try:
            diag = _reference_diagnostics(args[0])
            if diag:
                header["reference_diagnostics"] = diag
        except Exception:
            pass
    # 用户电脑配置随日志落盘：反馈日志时据此还原环境辅助推断。
    try:
        header["system"] = _collect_system_profile(header.get("doctor"))
    except Exception:
        pass
    header["tela_version"] = str(
        (header.get("doctor") or {}).get("tela_version")
        or (header.get("config") or {}).get("tela_version")
        or (header.get("system") or {}).get("tela_version")
        or ""
    )
    try:
        with open(log_path, "a", encoding="utf-8") as lf:
            lf.write("=== PARAMETER SNAPSHOT (JSON) ===\n")
            lf.write(json.dumps(header, ensure_ascii=False, indent=2, default=str))
            lf.write("\n=== ENGINE LOG ===\n")
    except OSError:
        pass


_RUN_PARAM_KEYS = (
    "mode", "submode", "checkpoint", "ckpt", "text_encoder", "dit_quant", "attn_quant",
    "vae_dec", "quant", "steps", "width", "height", "size", "frames", "seconds",
    "duration", "fps", "seed", "cfg", "sampler", "shift", "lora", "lora_strength",
    "audio", "crf", "pix_fmt", "spark", "window_mode", "window_frames", "window_overlap",
    "ref_size", "preview_enabled", "ram_budget", "scale", "upscale_model",
)
_MODEL_BANNER_KEYS = (
    "checkpoint", "ckpt", "text_encoder", "plato_key", "lora", "lora2",
    "dwd_adapter", "latent_model", "upscaler",
)


def _format_run_banner(task_type: str, title: str, args: tuple[Any, ...]) -> list[str]:
    """人眼可读的版本/完整设备/完整模型/关键参数摘要，随运行日志落盘并推到前端日志面板。"""
    # start_task 约定 args=(req, cfg, doc, ...)：合并 cfg 与 doctor，优先拿 doctor 的完整设备字段。
    d: dict[str, Any] = {}
    for a in args[1:4]:
        if isinstance(a, dict):
            d.update(a)
    try:
        sysp = _collect_system_profile(d)
    except Exception:
        sysp = {}
    fv = _LAST_FRONTEND_VERSION
    tela_v = str(d.get("tela_version") or sysp.get("tela_version") or "")
    lines = [
        f"[版本] 后端 v{APP_VERSION} | 前端 {('v' + fv) if fv else '未知'}"
        f" | Python {platform.python_version()}"
        + (f" | tela {tela_v}" if tela_v else ""),
        f"[设备] {sysp.get('os') or '?'} · "
        f"CPU {sysp.get('cpu') or '?'} ({sysp.get('cpu_cores') or 0}核) · "
        f"内存 {float(sysp.get('ram_total_gb') or 0):.1f}G · "
        f"GPU {sysp.get('gpu') or '?'} {float(sysp.get('vram_total_gb') or 0):.1f}G"
        + (f" · 驱动 {sysp.get('cuda_driver')}" if sysp.get("cuda_driver") else ""),
    ]
    req = args[0] if args else None
    data: dict[str, Any] = {}
    if isinstance(req, dict):
        data = req
    elif req is not None:
        try:
            data = req.model_dump() if hasattr(req, "model_dump") else dict(vars(req))
        except Exception:
            data = {}
    # 完整模型信息：逐项列出实际参与本次任务的模型文件，不截断，便于从日志直接还原组合。
    model_kv: list[str] = []
    for key in _MODEL_BANNER_KEYS:
        val = data.get(key)
        if val is None or val == "" or val == "auto" or isinstance(val, (dict, list)):
            continue
        model_kv.append(f"{key}={val}")
    if model_kv:
        lines.append("[模型] " + " · ".join(model_kv))
    kv: list[str] = []
    for key in _RUN_PARAM_KEYS:
        if key in _MODEL_BANNER_KEYS or key not in data:
            continue
        val = data[key]
        if val is None or val == "" or val is False or isinstance(val, (dict, list)):
            continue
        s = str(val)
        if len(s) > 60:
            s = "…" + s[-48:]
        kv.append(f"{key}={s}")
        if len(kv) >= 14:
            break
    if kv:
        lines.append("[参数] " + " · ".join(kv))
    return lines


def fmt_elapsed(sec: float) -> str:
    """Independent wall-clock duration as HH:MM:SS (whole seconds)."""
    try:
        sec = max(0.0, float(sec))
    except (TypeError, ValueError):
        return "00:00:00"
    total = int(sec)
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}"


class TelaHudParser:
    """Stateful virtual-screen ANSI HUD parser for sfumato-ai/tela `--preview on`.

    Handles full-frame redraws (`\\x1b[NA\\r` + N lines), in-place single-row patches
    (`\\x1b[NA\\r<row>\\x1b[NB\\r` emitted by tela v0.4.x preview.cpp), Windows CRLF
    (`\\r\\n`) vs Unix LF (`\\n`) line endings, cursor hide/show delimiters
    (`\\x1b[?25l` / `\\x1b[?25h`), and pre-HUD single-line status updates (`\\r...\\x1b[K`),
    without swallowing normal log lines or wiping HUD rows.
    """

    def __init__(
        self,
        on_hud: Any,
        on_status: Any,
        on_log: Any,
        *,
        emit_interval: float = 0.08,
    ) -> None:
        self.on_hud = on_hud
        self.on_status = on_status
        self.on_log = on_log
        self.emit_interval = emit_interval
        self.in_hud = False
        self.rows: list[str] = []
        self.cursor = 0
        self.buf = ""
        self.last_emit = 0.0
        self._dirty = False
        self._cr_wrote_row = False
        self._pending_cr_log = ""
        self._in_patch = False  # in-place row-patch frame in progress: suppress torn mid-frames
        self._last_write_at = 0.0  # last HUD row write; an input idle gap marks a patch-frame boundary
        self.frame_idle = 0.035  # tela emits one frame's patch rows back-to-back; a longer gap = frame end

    def _write_row(self, row: str, *, advance: bool) -> None:
        if self.cursor < 0:
            self.cursor = 0
        while len(self.rows) < self.cursor:
            self.rows.append("")
        if self.cursor < len(self.rows):
            self.rows[self.cursor] = row
        else:
            self.rows.append(row)
        if advance:
            self.cursor += 1
        self._dirty = True
        self._last_write_at = time.monotonic()

    def _commit_frame(self) -> None:
        """Emit one complete virtual-screen snapshot (never a mid-patch partial state)."""
        if not self._dirty or not self.rows:
            return
        self.on_hud(list(self.rows))
        self.last_emit = time.monotonic()
        self._dirty = False

    def _maybe_emit(self, *, force: bool = False) -> None:
        if not self._dirty or not self.rows:
            return
        now = time.monotonic()
        if force:
            # Explicit frame boundary (cursor show/hide or stream flush): full snapshot is ready.
            self._commit_frame()
            return
        if self._in_patch:
            # A patch frame rewrites rows one by one. Emitting between two patches leaks a
            # torn frame (first row new, last row still old) — this is the occasional
            # first/last-row desync. Only emit after the input went idle, meaning the whole
            # patch batch for this frame has landed.
            if (now - self._last_write_at) >= self.frame_idle:
                self._commit_frame()
            return
        # Full-frame redraw (hide + N lines + show) has an explicit show-cursor end.
        # Stay silent until that force so a half-drawn frame is never emitted.
        return

    def _enter_hud(self) -> None:
        self.in_hud = True
        self.rows = []
        self.cursor = 0
        self._dirty = False
        self._cr_wrote_row = False
        self._pending_cr_log = ""
        self._in_patch = False
        self.on_status("")

    def _exit_hud(self) -> None:
        self._in_patch = False
        self._maybe_emit(force=True)
        self.in_hud = False
        self._cr_wrote_row = False
        self.on_status("")

    def feed_char(self, ch: str) -> None:
        # Idle-gap commit: tela's patch rows for one frame arrive back-to-back, then pause.
        # When a new character arrives after that pause, the previous patch batch is complete
        # and safe to emit. This covers patch frames that carry no explicit cursor-show end.
        if self._in_patch and self._dirty and (time.monotonic() - self._last_write_at) >= self.frame_idle:
            self._commit_frame()
            self._in_patch = False
        if ch == "\n":
            line = self.buf
            self.buf = ""
            pending_log = self._pending_cr_log
            self._pending_cr_log = ""
            cr_wrote = self._cr_wrote_row
            self._cr_wrote_row = False

            if HUD_HIDE_CURSOR in line:
                self._enter_hud()
                line = line.replace(HUD_HIDE_CURSOR, "")
                cr_wrote = False
            m_up = HUD_UP_RE.search(line)
            if m_up:
                if not self.in_hud:
                    self.in_hud = True
                    self.on_status("")
                # Full-frame redraw begins with an up-cursor on the first row: leave patch mode
                # so the subsequent row-by-row writes are treated as one atomic frame.
                self._in_patch = False
                self.cursor = max(0, self.cursor - int(m_up.group(1)))
                line = HUD_UP_RE.sub("", line).lstrip("\r")
                cr_wrote = False
                if not line:
                    return
            has_show = HUD_SHOW_CURSOR in line
            if has_show:
                line = line.replace(HUD_SHOW_CURSOR, "")
            if self.in_hud:
                row = line.replace(HUD_EL, "").rstrip("\r")
                if cr_wrote and not row:
                    # Windows CRLF (`<row>\r\n`): `\r` already wrote this row; `\n` only advances cursor
                    self.cursor += 1
                elif row or not has_show:
                    self._write_row(row, advance=True)
                self._maybe_emit(force=has_show)
            else:
                if not line and pending_log:
                    line = pending_log
                clean_chunk = line.replace(HUD_EL, "").rstrip("\r")
                if clean_chunk.strip():
                    self.on_log(clean_chunk, preserve_ansi=True)
            if has_show:
                self._exit_hud()
            return

        if ch == "\r":
            seg = self.buf
            self.buf = ""
            self._cr_wrote_row = False
            self._pending_cr_log = ""
            if HUD_HIDE_CURSOR in seg:
                self._enter_hud()
                seg = seg.replace(HUD_HIDE_CURSOR, "")
            has_show = HUD_SHOW_CURSOR in seg
            if has_show:
                seg = seg.replace(HUD_SHOW_CURSOR, "")

            # In-place single-row patch: \x1b[NA\r<content>\x1b[NB\r
            m_up = HUD_UP_RE.search(seg)
            m_down = HUD_DOWN_RE.search(seg)
            if m_up and not m_down:
                if not self.in_hud:
                    self.in_hud = True
                    self.on_status("")
                self._in_patch = True
                self.cursor = max(0, self.cursor - int(m_up.group(1)))
                rest = HUD_UP_RE.sub("", seg).replace(HUD_EL, "")
                if rest:
                    self._write_row(rest, advance=False)
                    self._cr_wrote_row = True
                    self._maybe_emit(force=False)
            elif m_down and self.in_hud:
                if m_up:
                    self.cursor = max(0, self.cursor - int(m_up.group(1)))
                    seg = HUD_UP_RE.sub("", seg)
                    m_down = HUD_DOWN_RE.search(seg)
                before = seg[: m_down.start()] if m_down else seg
                row = before.replace(HUD_EL, "")
                if row:
                    self._write_row(row, advance=False)
                if m_down:
                    self.cursor = min(len(self.rows), self.cursor + int(m_down.group(1)))
                self._maybe_emit(force=False)
            elif self.in_hud:
                has_el = HUD_EL in seg
                row = seg.replace(HUD_EL, "")
                if row or has_el:
                    self._write_row(row, advance=False)
                    self._cr_wrote_row = True
                    self._maybe_emit(force=False)
            elif HUD_EL in seg:
                status_txt = seg.replace(HUD_EL, "")
                self.on_status(status_txt if status_txt.strip() else "")
            elif seg.strip():
                # Defer non-HUD text before `\r`: if followed by `\n` (Windows CRLF), emit as normal log
                self._pending_cr_log = seg

            if has_show:
                self._exit_hud()
            return

        # Any regular character cancels a pending CRLF continuation
        self._cr_wrote_row = False
        self._pending_cr_log = ""
        self.buf += ch
        if self.buf.endswith(HUD_HIDE_CURSOR):
            self.buf = self.buf[: -len(HUD_HIDE_CURSOR)]
            self._enter_hud()
        elif self.buf.endswith(HUD_SHOW_CURSOR):
            prefix = self.buf[: -len(HUD_SHOW_CURSOR)].replace(HUD_EL, "")
            self.buf = ""
            if self.in_hud and prefix:
                self._write_row(prefix, advance=True)
            self._exit_hud()
        elif not self.in_hud and self.buf.endswith(HUD_EL):
            status_txt = self.buf[: -len(HUD_EL)]
            self.on_status(status_txt if status_txt.strip() else "")
            self.buf = ""

    def feed(self, text: str) -> None:
        for ch in text:
            self.feed_char(ch)

    def flush(self) -> None:
        rem = self.buf or self._pending_cr_log
        self.buf = ""
        self._pending_cr_log = ""
        self._cr_wrote_row = False
        if rem.strip():
            if self.in_hud:
                self._write_row(rem.replace(HUD_EL, ""), advance=True)
            else:
                self.on_log(rem.replace(HUD_EL, ""), preserve_ansi=True)
        self._maybe_emit(force=True)


_HUD_MILESTONE_RE = re.compile(
    r"\b(step\s+\d+/\d+|done\s+\d+/\d+|encode|decode|calibrate|loading)\b",
    re.IGNORECASE,
)
# tela 的 HUD 里程碑行形如 `step 3/6 █████████▓▒░············ 288.0 s / ~632 s`。
# 后端把它解析成数值百分比，前端进度条据此平滑推进，不再伪造「8% → 100%」。
_HUD_STEP_RE = re.compile(r"\b(step|done)\s+(\d+)\s*/\s*(\d+)\b", re.IGNORECASE)
_HUD_PHASE_RE = re.compile(r"\b(encode|decode)\b", re.IGNORECASE)
_HUD_BAR_CHARS = {"█": 1.0, "▓": 0.75, "▒": 0.5, "░": 0.25, "·": 0.0, ".": 0.0}


def _hud_bar_ratio(plain: str) -> float:
    """把 tela 行内 `███▓▒░···` 进度条换算成 0~1 填充率。"""
    m = re.search(r"[█▓▒░·.]{6,}", plain or "")
    if not m:
        return 0.0
    bar = m.group(0)
    return max(0.0, min(1.0, sum(_HUD_BAR_CHARS.get(ch, 0.0) for ch in bar) / max(1, len(bar))))


_HUD_STEP_LINE_RE = re.compile(r"\b(step|done)\s+(\d+)\s*/\s*(\d+)\b", re.IGNORECASE)
_HUD_BLOCKS_LINE_RE = re.compile(r"\b(\d+)\s*/\s*(\d+)\s*blocks?\b", re.IGNORECASE)
_HUD_SECONDS_RE = re.compile(r"([\d.]+)\s*s\b", re.IGNORECASE)
_HUD_ETA_RE = re.compile(r"~\s*([\d.]+)\s*s", re.IGNORECASE)


def _hud_line_score(plain: str) -> tuple[int, int, int, float, float]:
    """按信息量给 HUD 行打分：done > step > 阶段行 > 加载块计数。

    同类取步数更大、行内进度条更满、累计秒更久的一条，避免拿帧内残留旧行。
    """
    p = plain or ""
    sec_m = _HUD_SECONDS_RE.search(p)
    sec = float(sec_m.group(1)) if sec_m else 0.0
    m = _HUD_STEP_LINE_RE.search(p)
    if m:
        return (4 if m.group(1).lower() == "done" else 3,
                int(m.group(2)), int(m.group(3)), _hud_bar_ratio(p), sec)
    if re.search(r"\b(encode|decode)\b", p, re.IGNORECASE):
        return (2, 0, 0, _hud_bar_ratio(p), sec)
    bm = _HUD_BLOCKS_LINE_RE.search(p)
    if bm:
        return (1, int(bm.group(1)), int(bm.group(2)), _hud_bar_ratio(p), sec)
    if _HUD_MILESTONE_RE.search(p):
        return (0, 0, 0, _hud_bar_ratio(p), sec)
    return (-1, 0, 0, 0.0, 0.0)


def _pick_best_hud_line(lines: list[str]) -> str:
    """从一帧 HUD 快照的多行里择优选一行（去 ANSI 与装饰块）用于日志/进度解析。"""
    best = ""
    best_score = (-1, 0, 0, 0.0, 0.0)
    for raw_ln in lines or []:
        plain = ANSI_RE.sub("", raw_ln).replace("▀", "").strip()
        if plain and _hud_line_score(plain) > best_score:
            best_score = _hud_line_score(plain)
            best = plain
    return best


class TaskManager:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.running = False
        self.run_seq = 0
        self.task_type = ""
        self.title = ""
        self.progress_text = ""
        # 由 tela HUD 里程碑解析出的真实进度百分比（0~100）；-1 表示引擎尚未回报。
        self.progress_pct: float = -1.0
        # 视频超分时 tela 把整个视频当成 step 1/1，行内进度条恒为空，拿不到真实百分比。
        # 这里用「预期总耗时 + 已运行时间」做平滑估算作为下限，真实 HUD 百分比到达更高值时优先。
        # progress_assist_total <= 0 表示未启用。
        self.progress_assist_total: float = 0.0
        self.progress_assist_started: float = 0.0
        self.progress_assist_cap: float = 98.0
        self.last_result: dict[str, Any] | None = None
        self.last_error: str = ""
        self.started_at: float = 0.0
        self.elapsed_sec: float = 0.0
        self.proc: subprocess.Popen[str] | None = None
        self.cancel_flag = False
        self.history: deque[str] = deque(maxlen=2000)
        self.hud_lines: list[str] = []
        self.hud_status: str = ""
        self.run_meta: dict[str, Any] = {}
        # 引擎当前阶段只由 HUD 里程碑写入。心跳日志不能再读 progress_text，
        # 否则 self.log() 会把心跳本身写成阶段，导致每条日志越滚越长。
        self.engine_stage: str = ""
        self._last_hud_milestone: str = ""
        self._last_step_key: tuple[int, int] | None = None
        # encode/decode 的 HUD 行是「原地刷新的字符动画 + 累计秒数」，不是进度条。
        # 动画字符来回滚动，秒数是全任务时钟；中间帧没有信息量。日志只记两条：
        # 进入阶段记「开始文本编码/解码」+ 起始单调时钟，离开阶段记「完成，用时 X 秒」。
        self._phase_started_at: float = 0.0
        # Independent wall-clock timer for the current generation stage.
        self.phase_label: str = "加载模型"
        self.phase_started_at: float = 0.0
        self.current_run_log: Path | None = None
        self.subscribers: list[queue.Queue[dict[str, Any]]] = []

    def _record_hud_milestone(self, plain: str) -> None:
        # tela 的 HUD 是终端即时重绘界面，不是系统日志；开头的 ░▒▓█ 只是装饰条。
        # 记录时去掉装饰，只留引擎真正给出的阶段文本。
        cleaned = " ".join((plain or "").split())
        cleaned = re.sub(r"^[\s▀░▒▓█→·.]+", "", cleaned)
        if not cleaned:
            return
        sm = _HUD_STEP_LINE_RE.search(cleaned)
        if sm:
            # 采样/完成行按 (类型, 已步数, 总步数) 去重：逐步记录真实进度，
            # 不再因 base_key 恒为 "step" 而永久停在第一步；同一步的高频重绘不刷屏。
            kind = sm.group(1).lower()
            step, total = int(sm.group(2)), max(1, int(sm.group(3)))
            base_key = "done" if kind == "done" else "step"
            # done N/M 与 step N/M 视为同一进度点，避免收尾时重复打两条 N/M。
            step_key = (step, total)
            if step_key == self._last_step_key:
                return
            self._last_step_key = step_key
            self.engine_stage = cleaned[:70]
            if base_key != self._last_hud_milestone:
                _PHASE_LABELS = {"loading": "加载模型", "encode": "文本编码", "step": "采样",
                                 "decode": "解码", "done": "封装输出"}
                self.phase_label = _PHASE_LABELS.get(base_key, self.phase_label)
                self.phase_started_at = time.monotonic()
            if self._last_hud_milestone in ("encode", "decode"):
                self._close_phase_log()
            self._last_hud_milestone = base_key
            sec_m = _HUD_SECONDS_RE.search(cleaned)
            eta_m = _HUD_ETA_RE.search(cleaned)
            suffix = f" · 累计 {sec_m.group(1)} s" if sec_m else ""
            if eta_m:
                suffix += f" · 预计 ~{eta_m.group(1)} s"
            self.log(f"[Tela] {'采样完成' if kind == 'done' else '采样'} {step}/{total} 步{suffix}")
            # 实测驱动：Viggle Remake 等引擎即使未下发 --window-frames，也可能按内部窗口上限
            # 自动切段（如 10s 片段报 12 步 = 2 段 × 6 步）。首次看到真实总步数时如实补日志
            # 并修正 run_meta，避免界面继续显示「整段直出 / 1 段」。
            rm = self.run_meta if isinstance(self.run_meta, dict) else {}
            if rm.get("engine_split_detect") and step == 1:
                planned = int(rm.get("planned_steps") or 0)
                if planned > 0 and total > planned and total % planned == 0:
                    detected = total // planned
                    if int(rm.get("segments") or 1) != detected:
                        self.log(
                            f"⚠ 引擎实际分段：{detected} 段 × {planned} 步 = {total} 次采样"
                            f"（未下发 --window-frames，由引擎内部自动切窗，片段 {rm.get('clip_dur', '—')}s）"
                        )
                        patched = dict(rm)
                        patched.update({
                            "segments": detected,
                            "steps_total": planned,
                            "use_window": True,
                            "segment_source": "engine",
                        })
                        self.set_run_meta(patched)
            return
        m = _HUD_MILESTONE_RE.search(cleaned)
        if not m:
            return
        key = m.group(1).lower()
        # step/done 里程碑带步数（如 "step 1/4"），阶段名只取首个词，
        # 否则 "step 1/4" 查不到阶段标签、且每一步都会误判成阶段切换。
        base_key = key.split()[0]
        self.engine_stage = cleaned[:70]
        if base_key != self._last_hud_milestone:
            _PHASE_LABELS = {"loading": "加载模型", "encode": "文本编码", "step": "采样",
                             "decode": "解码", "done": "封装输出"}
            self.phase_label = _PHASE_LABELS.get(base_key, self.phase_label)
            self.phase_started_at = time.monotonic()
        if base_key in ("encode", "decode"):
            # 字符动画是原地刷新，秒数是全任务累计时间，中间帧没有信息量。
            # 只记首尾两条：首次进入记开始，离开/结束时记用时。
            if base_key != self._last_hud_milestone:
                self._last_hud_milestone = base_key
                self._phase_started_at = time.monotonic()
                self.log(f"[Tela] 开始{'文本编码' if base_key == 'encode' else '解码'}")
            return
        # 切到非编码/解码阶段：先把上一个长阶段收尾记用时。
        if self._last_hud_milestone in ("encode", "decode"):
            self._close_phase_log()
        if base_key != self._last_hud_milestone:
            self._last_hud_milestone = base_key
            self.log(f"[Tela] {cleaned[:160]}")

    def _close_phase_log(self) -> None:
        """任务结束/阶段切换时，给 encode/decode 补一条用时日志。"""
        phase = self._last_hud_milestone
        if phase in ("encode", "decode") and self._phase_started_at > 0:
            dur = max(0.0, time.monotonic() - self._phase_started_at)
            self.log(f"[Tela] {'文本编码' if phase == 'encode' else '解码'}完成，用时 {dur:.1f} 秒")
        self._phase_started_at = 0.0

    def _broadcast(self, payload: dict[str, Any]) -> None:
        for q in list(self.subscribers):
            try:
                q.put_nowait(payload)
            except queue.Full:
                try:
                    q.get_nowait()
                    q.put_nowait(payload)
                except Exception:
                    pass

    def _record_progress(self, plain: str) -> None:
        """解析 tela HUD 行里的 step/done/encode/decode，写入数值进度百分比。

        tela HUD 没有直接的百分比字段，但每条里程碑都带 step k/n 与行内进度条，
        encode/decode 各占首尾一小段。按 step 行 + 行内 bar 插值得到平滑进度。
        """
        if not plain:
            return
        m = _HUD_STEP_RE.search(plain)
        if m:
            step, total = int(m.group(2)), max(1, int(m.group(3)))
            ratio = _hud_bar_ratio(plain)
            if m.group(1).lower() == "done":
                self.progress_pct = 100.0
            else:
                # encode ≈ 5%、decode ≈ 5%、steps 平分中间 90%；行内 bar 做 step 内插值。
                self.progress_pct = round(min(99.0, 5.0 + ((step - 1) + ratio) / total * 90.0), 1)
            return
        pm = _HUD_PHASE_RE.search(plain)
        if pm:
            ratio = _hud_bar_ratio(plain)
            if pm.group(1).lower() == "decode":
                self.progress_pct = round(95.0 + ratio * 4.0, 1)
            else:  # encode
                self.progress_pct = round(ratio * 5.0, 1)

    def begin_progress_assist(self, total_sec: float, cap: float = 98.0) -> None:
        """为「tela 不报逐步百分比」的任务（视频超分）启动基于时间的进度估算。

        total_sec 是预期总耗时；进度按 elapsed/total 平滑逼近 cap，但不会超过真实
        HUD 百分比（effective_progress_pct 取两者较大值）。任务完成时会置 100%。
        """
        self.progress_assist_total = max(0.0, float(total_sec))
        self.progress_assist_started = time.monotonic()
        self.progress_assist_cap = max(1.0, min(99.0, float(cap)))

    def end_progress_assist(self) -> None:
        self.progress_assist_total = 0.0
        self.progress_assist_started = 0.0

    def effective_progress_pct(self) -> float:
        """对外进度：真实 HUD 百分比优先，时间估算作为下限兜底。"""
        real = self.progress_pct
        est = -1.0
        if self.running and self.progress_assist_total > 0:
            elapsed = time.monotonic() - self.progress_assist_started
            ratio = elapsed / self.progress_assist_total
            # 平滑逼近 cap，越接近预期耗时增长越慢，避免提前顶到上限后停住。
            est = round(self.progress_assist_cap * (1.0 - math.exp(-2.6 * ratio)), 1)
        if real < 0:
            return est
        if est < 0:
            return real
        return max(real, est)

    def update_hud(self, lines: list[str]) -> None:
        self.hud_lines = list(lines)
        # 一帧 HUD 快照常同时含加载/采样/汇总多行，择优取信息量最大的一行，
        # 避免旧帧残留的 step 1/8 抢过最新的 step 8/8。
        plain = _pick_best_hud_line(lines)
        if plain:
            self.progress_text = plain[:140]
            self._record_hud_milestone(plain)
            self._record_progress(plain)
        self._broadcast({"hud_lines": self.hud_lines})

    def update_hud_status(self, raw_line: str) -> None:
        self.hud_status = raw_line
        plain = ANSI_RE.sub("", raw_line).strip()
        if plain:
            self.progress_text = plain[:140]
            self._record_hud_milestone(plain)
            self._record_progress(plain)
        self._broadcast({"hud_status": self.hud_status})

    def set_run_meta(self, meta: dict[str, Any]) -> None:
        """Publish the authoritative per-run segmentation/steps info to the UI.

        Computed after the real (post-orchestration) plan is compiled, so the task
        panel can show the true segment count / per-segment steps instead of the
        preview-time value (which is single-pass before '||' beats are injected).
        """
        self.run_meta = dict(meta or {})
        self._broadcast({"run_meta": self.run_meta})

    def log(self, msg: str, is_progress_cr: bool = False, preserve_ansi: bool = False) -> None:
        clean = ANSI_RE.sub("", msg).rstrip("\r\n")
        if not clean.strip():
            return
        ts = datetime.datetime.now().strftime("%H:%M:%S")
        prefix = f"[{ts}] [进度] " if is_progress_cr else f"[{ts}] "
        line = f"{prefix}{clean}"
        self.history.append(line)
        self.progress_text = clean[:140]
        try:
            with open(DEBUG_LOG_FILE, "a", encoding="utf-8") as lf:
                lf.write(line + "\n")
        except OSError:
            pass
        if self.current_run_log is not None:
            try:
                with open(self.current_run_log, "a", encoding="utf-8") as lf:
                    lf.write(line + "\n")
            except OSError:
                pass
        payload: dict[str, Any] = {"line": line}
        if preserve_ansi and "\x1b[" in msg:
            payload["ansi"] = f"{prefix}{msg.rstrip(chr(13) + chr(10))}"
        self._broadcast(payload)

    def start_task(self, task_type: str, title: str, target_fn, *args) -> None:
        with self.lock:
            if self.running:
                raise HTTPException(status_code=409, detail=f"当前正在执行任务：{self.title}，请等待完成或先点击停止。")
            self.running = True
            self.run_seq += 1
            self.task_type = task_type
            self.title = title
            self.progress_text = "正在启动..."
            self.progress_pct = -1.0
            self.engine_stage = ""
            self.progress_assist_total = 0.0
            self.progress_assist_started = 0.0
            self.progress_assist_cap = 98.0
            self.last_error = ""
            self.last_result = None
            self.started_at = time.monotonic()
            self.elapsed_sec = 0.0
            self.cancel_flag = False
            self.history.clear()
            self.hud_lines = []
            self.hud_status = ""
            self.run_meta = {}
            self._last_hud_milestone = ""
            self._last_step_key = None
            self._phase_started_at = 0.0
            self.phase_label = "加载模型"
            self.phase_started_at = self.started_at
            self._broadcast({"clear_hud": True})
            try:
                DEBUG_LOG_FILE.write_text(
                    f"=== 吉客视界 v{APP_VERSION} Debug Log ({datetime.datetime.now().isoformat()}) ===\n",
                    encoding="utf-8",
                )
            except OSError:
                pass
            # 每次任务一份独立归档日志（参数快照 + 全程引擎输出 + 结果）。
            _ensure_run_log_dir()
            stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
            safe_type = re.sub(r"[^A-Za-z0-9_-]", "_", task_type) or "task"
            self.current_run_log = RUN_LOG_DIR / f"{stamp}_{safe_type}.log"
            try:
                self.current_run_log.write_text("", encoding="utf-8")
            except OSError:
                self.current_run_log = None
            if self.current_run_log is not None:
                _write_param_snapshot(self.current_run_log, task_type, title, args)

        def wrapper() -> None:
            self.log(f"▶ 开始任务：{title} (类型={task_type})")
            if self.current_run_log is not None:
                self.log(f"📄 完整运行日志：{self.current_run_log}")
            for _banner_line in _format_run_banner(task_type, title, args):
                self.log(_banner_line)
            self.log(f"[调试信息] Python={sys.executable} | 工作目录={ROOT_DIR}")
            try:
                res = target_fn(*args)
                if self.cancel_flag:
                    self.last_error = "任务已手动取消"
                    self.log("⏹ 任务已由用户手动取消。")
                else:
                    self.last_result = res or {"ok": True}
                    self.log(f"✅ 任务完成：{title}")
            except RuntimeError as exc:
                if self.cancel_flag:
                    self.last_error = "任务已手动取消"
                    self.log("⏹ 任务已由用户手动取消。")
                else:
                    self.last_error = str(exc)
                    self.log(f"❌ 任务未完成：{exc}")
            except Exception as exc:
                if self.cancel_flag:
                    self.last_error = "任务已手动取消"
                    self.log("⏹ 任务已由用户手动取消。")
                else:
                    self.last_error = str(exc)
                    self.log(f"❌ 程序内部异常：{exc}")
                for tb_line in traceback.format_exc().splitlines():
                    if tb_line.strip():
                        self.log(f"  [Traceback] {tb_line}")
            finally:
                # 若任务在编码/解码阶段被中断或失败，补一条用时收尾日志。
                try:
                    self._close_phase_log()
                except Exception:
                    pass
                with self.lock:
                    self.proc = None
                    self.running = False
                    if self.started_at:
                        self.elapsed_sec = round(time.monotonic() - self.started_at, 1)
                    if self.cancel_flag:
                        self.progress_text = f"总耗时 {fmt_elapsed(self.elapsed_sec)} · 已手动取消"
                    elif self.last_error:
                        self.progress_text = f"总耗时 {fmt_elapsed(self.elapsed_sec)} · 已中止"
                    else:
                        self.progress_text = f"总耗时 {fmt_elapsed(self.elapsed_sec)}"
                self._write_run_summary()

        threading.Thread(target=wrapper, daemon=True).start()

    def live_elapsed(self) -> tuple[float, str]:
        """Elapsed time that ticks while the task is still running.

        elapsed_sec is only finalized in the worker's finally block, so polling
        during a long render would otherwise always read 0. While running, derive
        it from the monotonic start clock; once done, use the frozen value.
        """
        sec = self.elapsed_sec
        if self.running and self.started_at:
            sec = max(0.0, time.monotonic() - self.started_at)
        return round(sec, 1), fmt_elapsed(sec)

    def phase_elapsed(self) -> tuple[str, str]:
        """Current stage label and its independent wall-clock duration (HH:MM:SS)."""
        if not self.running or not self.phase_started_at:
            return self.phase_label, "00:00:00"
        return self.phase_label, fmt_elapsed(time.monotonic() - self.phase_started_at)

    def _write_run_summary(self) -> None:
        """Append a final result block to the per-run log file."""
        if self.current_run_log is None:
            return
        summary = {
            "event": "task_end",
            "title": self.title,
            "task_type": self.task_type,
            "ended_at": datetime.datetime.now().isoformat(timespec="seconds"),
            "elapsed_sec": self.elapsed_sec,
            "ok": not bool(self.last_error),
            "cancelled": bool(self.cancel_flag),
            "error": self.last_error or None,
            "result": _serialize_log_params(self.last_result) if self.last_result is not None else None,
        }
        try:
            with open(self.current_run_log, "a", encoding="utf-8") as lf:
                lf.write("\n=== RESULT SUMMARY (JSON) ===\n")
                lf.write(json.dumps(summary, ensure_ascii=False, indent=2, default=str))
                lf.write("\n=== END OF RUN ===\n")
        except OSError:
            pass

    def run_cmd(
        self,
        cmd: list[str],
        cwd: Path | None = None,
        env: dict[str, str] | None = None,
        capture_tela_hud: bool = False,
        heartbeat: bool = False,
    ) -> int:
        if self.cancel_flag:
            raise RuntimeError("任务已取消")
        work_cwd = cwd or BIN_DIR
        cmd_display = " ".join(f'"{c}"' if (" " in c and not c.startswith('"')) else c for c in cmd)
        self.log(f"[CMD] {cmd_display}")
        if env:
            env_summary = ", ".join(f"{k}={v}" for k, v in env.items() if v != "")
            if env_summary:
                self.log(f"[ENV] {env_summary}")

        merged_env = dict(os.environ)
        merged_env["PYTHONUNBUFFERED"] = "1"
        merged_env["PYTHONIOENCODING"] = "utf-8"
        merged_env["NO_COLOR"] = "1"
        merged_env["PIP_PROGRESS_BAR"] = "on"
        merged_env["TQDM_MININTERVAL"] = "1.0"
        # 与 serve / doctor 共用同一套模型根注入，避免系统残留 TELA_MODELS 干扰。
        _inject_engine_model_env(merged_env)
        if env:
            for k, v in env.items():
                if v == "":
                    merged_env.pop(k, None)
                else:
                    merged_env[k] = v
        # 子进程 PATH 统一走原生 Windows 分号格式（兼容从 Git Bash / MSYS 启动的场景）。
        _exe0 = Path(str(cmd[0]).strip('"'))
        if _exe0.is_file():
            merged_env["PATH"] = _engine_subprocess_env(_exe0).get("PATH", merged_env.get("PATH", ""))

        creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        if capture_tela_hud:
            proc = subprocess.Popen(
                cmd,
                cwd=str(work_cwd),
                env=merged_env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                bufsize=0,
                creationflags=creationflags,
            )
            assert proc.stdout is not None
            stream = io.TextIOWrapper(proc.stdout, encoding="utf-8", errors="replace", newline="")
        else:
            proc = subprocess.Popen(
                cmd,
                cwd=str(work_cwd),
                env=merged_env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                creationflags=creationflags,
            )
            assert proc.stdout is not None
            stream = proc.stdout
        with self.lock:
            self.proc = proc
        self.log(f"[PROC] 子进程已启动 PID={proc.pid}")

        # 长任务（尤其视频超分）可能连续十几分钟没有可识别的 HUD 里程碑，
        # 用户会误以为第二个进程没拉起。这里给超分链路加低频心跳，明确证明进程仍在执行。
        t0 = time.monotonic()
        heartbeat_stop = threading.Event()
        if heartbeat:
            def _heartbeat() -> None:
                while not heartbeat_stop.wait(15):
                    if proc.poll() is not None or self.cancel_flag:
                        break
                    elapsed = time.monotonic() - t0
                    # 独立墙钟计时：总用时 + 当前阶段用时，均为 HH:MM:SS。
                    phase_label, phase_text = self.phase_elapsed()
                    self.log(f"引擎运行中 · 已用 {fmt_elapsed(elapsed)} · {phase_label} {phase_text}")

            threading.Thread(target=_heartbeat, name="jv-engine-heartbeat", daemon=True).start()

        # 解码帧 host RAM 硬预检预警：只对「同一进程内采样+解码」的单次渲染有意义。
        # 两段式阶段1 是 --decode off（不解码），阶段2 是独立 tela decode 轻量进程，
        # 两者都不会撞上采样进程内的解码帧预检；采样期排布几十 GiB 权重属正常现象，
        # 若在采样期报这条提醒，用户极易误读为 OOM 失败。
        _is_latent_pass = any(
            cmd[i] == "--decode" and i + 1 < len(cmd) and str(cmd[i + 1]).lower() == "off"
            for i in range(len(cmd) - 1)
        )
        _is_pure_decode = len(cmd) > 1 and str(cmd[1]).strip().lower() == "decode"
        ram_stop = threading.Event()
        decode_started = threading.Event()
        ram_watch_on = capture_tela_hud and not _is_latent_pass and not _is_pure_decode
        if ram_watch_on:
            def _ram_watch() -> None:
                warned = False
                while not ram_stop.wait(10):
                    if proc.poll() is not None or self.cancel_flag:
                        break
                    if not decode_started.is_set():
                        continue
                    avail, total = current_host_ram_gib()
                    if total <= 0 or avail <= 0 or warned:
                        continue
                    reserve = tela_host_reserve_gib(total)
                    if avail - reserve < 0.9:
                        warned = True
                        self.log(
                            f"⚠️ 系统可用内存仅 {avail:.1f}GiB（引擎预留 {reserve:.2f}GiB）："
                            "解码帧的 host RAM 硬预检与预留仍在，建议关闭其他占内存的程序；"
                            "若仍失败程序会自动用低内存保护预算重试，也可在生成页选「先存 Latent」手动跑两阶段。"
                        )

            threading.Thread(target=_ram_watch, name="jv-ram-watch", daemon=True).start()

        def _hud_log(text: str, **kwargs: Any) -> None:
            if ram_watch_on and not decode_started.is_set():
                plain = ANSI_RE.sub("", str(text)).lower()
                if ("开始解码" in plain or "decoded video frames" in plain
                        or re.search(r"(?:\[tela\]\s+decode\b|decode\s+[█▓▒░·])", plain)):
                    decode_started.set()
            self.log(text, **kwargs)

        buf = ""
        last_cr_emit = 0.0
        hud_parser = (
            TelaHudParser(
                on_hud=self.update_hud,
                on_status=self.update_hud_status,
                on_log=_hud_log,
            )
            if capture_tela_hud
            else None
        )
        while True:
            ch = stream.read(1)
            if not ch:
                if hud_parser is not None:
                    hud_parser.flush()
                elif buf.strip():
                    self.log(buf, preserve_ansi=False)
                break

            if hud_parser is not None:
                hud_parser.feed_char(ch)
            else:
                if ch == "\n":
                    if buf.strip():
                        self.log(buf, is_progress_cr=False)
                    buf = ""
                elif ch == "\r":
                    now = time.monotonic()
                    if buf.strip() and (now - last_cr_emit >= 0.9 or "100%" in buf):
                        self.log(buf, is_progress_cr=True)
                        last_cr_emit = now
                    buf = ""
                else:
                    buf += ch

            if self.cancel_flag and proc.poll() is None:
                proc.terminate()
                break

        heartbeat_stop.set()
        ram_stop.set()
        if capture_tela_hud and self.hud_lines:
            summary_parts = [ANSI_RE.sub("", ln).replace("▀", "").strip() for ln in self.hud_lines]
            summary_parts = [s for s in summary_parts if s]
            if summary_parts:
                for _logf in (DEBUG_LOG_FILE, self.current_run_log):
                    if _logf is None:
                        continue
                    try:
                        with open(_logf, "a", encoding="utf-8") as lf:
                            lf.write("[TELA HUD SUMMARY]\n" + "\n".join(summary_parts) + "\n")
                    except OSError:
                        pass

        rc = proc.wait()
        if self.cancel_flag:
            self.log("[CANCEL] 子进程已按用户手动终止退出")
        self.log(f"[EXIT] 子进程退出码: {rc}")
        with self.lock:
            self.proc = None
        return rc

    def last_tela_error(self) -> str:
        """Finds the actual `tela:` error line, ignoring `[tela:perf]` timing lines."""
        for line in reversed(self.history):
            if "[tela:perf]" in line:
                continue
            m = re.search(r"(?:^|\s)tela:\s*(.+)$", line)
            if m:
                return m.group(1).strip()
        return ""

    def cancel(self) -> None:
        self.cancel_flag = True
        self.log("⏹ 收到手动终止请求，正在停止子进程…")
        with self.lock:
            if self.proc and self.proc.poll() is None:
                try:
                    self.proc.terminate()
                except Exception:
                    pass


TASKS = TaskManager()


# ---------------------------------------------------------------------------
# 引擎运行模式分派（v0.1.6 B30）：render=每次新进程（默认）；serve=常驻服务。
# 只有 engine_mode=serve 才走 serve 链路；任何异常都记录并回退，不影响 render。
# ---------------------------------------------------------------------------
def _serve_enabled(cfg: dict[str, Any] | None = None) -> bool:
    """Generation always uses the one-shot render process."""
    return False


def _serve_fingerprint(boot_args: list[str]) -> str:
    """serve 启动时绑定模型/精度/显存；这些参数变化才需要重启。"""
    joined = "|".join(str(x) for x in boot_args)
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()[:16]


def _serve_preview_mode(req: Any, cfg: dict[str, Any] | None = None) -> str:
    """serve 端预览模式：off / linear / vae，与前端「采样预览」选择一致。

    serve 用请求级 preview 字段，引擎按 TELA_MODELS/vae_approx/ 查找 TAEH3；
    安装了解码器时下发 vae，HTTP 预览帧为带纹理细节的真彩 PNG；缺解码器时
    降级 linear，避免预览失败拖垮生成。
    """
    mode = str(getattr(req, "preview_mode", "linear") or "linear").strip().lower()
    if mode == "off":
        return "off"
    if mode == "neural" and _taeh3_preview_installed(cfg):
        return "vae"
    return "linear"


def _run_serve_generation(
    cmd: list[str],
    out_path: Path,
    req: Any,
    cfg: dict[str, Any],
) -> int:
    """用常驻 serve 执行生成，把成品写到 out_path。成功返回 0，失败返回非 0。

    进度写 TASKS.progress_pct；预览 PNG 走 TASKS 广播（若前端已接）；取消由
    TASKS.cancel_flag 驱动、转 DELETE /v1/videos/{id}。失败时抛 serve 错误由上层兜底。
    """
    from jeekvision.serve_client import build_video_spec, parse_cli_plan, ServeError

    boot_args, _top, _opts = parse_cli_plan(cmd)
    fp = _serve_fingerprint(boot_args)
    mgr = serve_client.init_serve_manager(
        TELA_EXE, bin_dir=BIN_DIR, log=TASKS.log,
        base_env=_inject_engine_model_env(_engine_subprocess_env(TELA_EXE), cfg),
    )
    mgr.ensure(boot_args, fp, timeout=1800.0)

    spec = build_video_spec(cmd, preview=_serve_preview_mode(req, cfg))
    # --start-free 下模型在首次渲染时才加载，首条任务仍需等待一次冷加载（后续秒级）。
    if mgr.fingerprint and not getattr(mgr, "_first_run_done", False):
        TASKS.log("[serve] 首次任务：常驻服务将加载模型（约一次冷加载），后续任务秒级启动。")
    job_id = mgr.submit(spec)
    mgr._first_run_done = True
    TASKS.log(f"[serve] 任务已提交 id={job_id}")
    out_path.parent.mkdir(parents=True, exist_ok=True)

    last_step = ""
    have_preview = ""
    poll = 0.0
    while True:
        # 取消：DELETE 单个任务，不影响常驻进程
        if TASKS.cancel_flag:
            TASKS.log("[serve] 收到取消，停止当前任务…")
            try:
                mgr.cancel(job_id)
            except Exception:
                pass
            return 130

        state = mgr.status(job_id)
        status = str(state.get("status") or "").lower()
        prog = state.get("progress")
        if isinstance(prog, (int, float)):
            TASKS.progress_pct = round(min(99.0, max(0.0, float(prog))), 1)

        if status == "completed":
            TASKS.progress_pct = 100.0
            break
        if status in ("failed", "cancelled", "canceled"):
            err = state.get("error") or ""
            if isinstance(err, dict):
                err = err.get("message") or str(err)
            raise ServeError(f"serve 生成失败: {err or status}")

        # 预览轮询（每 2.5 秒），PNG 字节广播给前端；失败静默忽略
        if status == "in_progress" and time.monotonic() - poll >= 2.5:
            poll = time.monotonic()
            got = mgr.preview(job_id)
            if got:
                png, step = got
                if step and step != have_preview:
                    have_preview = step
                    try:
                        TASKS._broadcast({"type": "serve_preview", "png": base64.b64encode(png).decode("ascii"), "step": step})
                        TASKS.log(f"[serve] 预览已更新 step={step}")
                    except Exception:
                        pass
        time.sleep(1.0)

    data = mgr.content(job_id)
    out_path.write_bytes(data)
    # 常驻模式：任务完成后保留模型与显存驻留，下次任务秒级启动。
    # 不再主动 free_vram——那会每次把模型卸掉，等于常驻失效；
    # 显存由引擎的 --idle-unload-seconds 空闲策略自行管理，用户也可手动「释放模型和缓存」。
    return 0


# ===== v0.1.7 B34：分段视频两阶段 latent 兜底（先采样存 latent，再单独解码）=====
# 官方 two-pass latent handoff：
#   阶段1  -o <latent>.safetensors  → 引擎自动 --decode=off，只采样不解码，落盘完整 latent。
#   阶段2  --canvas <latent>.safetensors --denoise 0.35 --sampler euler --steps 4 -o <out>.mp4
# 注意：阶段2 并非纯 VAE 解码——它重新加载模型+文本编码+DiT 4步重绘+VAE 解码，
#      耗时接近重采样一遍。默认已关闭（latent_twopass=off），仅在用户手动开启时启用。
#      价值仅在于阶段1 采样结果先落盘；阶段2 失败时 latent 仍在，可重试不必重跑采样。
LATENT_DIR = OUTPUT_DIR / "videos"  # Latent 与成品视频同目录，清缓存不会误删


def _latent_dir() -> Path:
    LATENT_DIR.mkdir(parents=True, exist_ok=True)
    return LATENT_DIR


def _latent_paths_for(out_path: Path) -> tuple[Path, Path]:
    """返回 (latent.safetensors, sidecar.json)。文件名与成品同名，便于对应。"""
    stem = re.sub(r"[^A-Za-z0-9_-]", "_", out_path.stem) or "latent"
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    base = _latent_dir() / f"{stem}_{ts}"
    return base.with_suffix(".safetensors"), base.with_suffix(".json")


def _cmd_has_flag(cmd: list[str], *names: str) -> bool:
    return any(n in cmd for n in names)


def _cmd_take_value(cmd: list[str], flag: str) -> str:
    """取 --flag 后的值；不存在返回空串。"""
    try:
        i = cmd.index(flag)
        return str(cmd[i + 1]) if i + 1 < len(cmd) else ""
    except (ValueError, IndexError):
        return ""


def _build_latent_pass_cmd(cmd: list[str], latent_path: Path) -> list[str]:
    """阶段1：把 -o 改指向 .safetensors，并显式 --decode off。
    保留 window / prompt / ref / LoRA / 采样参数等全部采样期配置，只改输出与解码开关。
    """
    c = list(cmd)
    # 精确删除 --decode 及其取值，避免误删别处的 on/off 文本（.safetensors 后缀本就自动 off，显式更稳）。
    while "--decode" in c:
        i = c.index("--decode")
        del c[i : i + 2]
    if "-o" in c:
        i = c.index("-o")
        c[i + 1] = str(latent_path)
    else:
        c += ["-o", str(latent_path)]
    c += ["--decode", "off"]
    return c


def _build_decode_pass_cmd(
    cmd: list[str], latent_path: Path, out_path: Path, denoise: float = 0.35
) -> list[str]:
    """阶段2：从 latent 重新解码出片。
    以原命令为底，只保留"解码所需"的骨架：exe/device/checkpoint/quant/LoRA/尺寸/帧数/
    audio/crf/pix-fmt/seed — 去掉 window(用 latent 的几何，无需二次分窗)、
    ref、采样步数/采样器（解码只需少量 refine 步）、预览、以及阶段1 的 decode off。

    v0.1.7 B41 修复：--prompt 必须保留。tela 0.5.26 的 render 子命令即使走
    --canvas <latent> --denoise <d> 也强制要求 --prompt（用法首行即 --prompt <text|@file>），
    缺了会直接报 "--prompt is missing" 退出码 1。保留原提示词既满足校验，
    也使 4 步 Euler 精修与原采样条件一致。
    """
    c = list(cmd)
    # 删除阶段1 专属与采样期参数（解码阶段不需要，留着反而触发 window 采样）。
    drop_flags = {
        "--decode", "--window-frames", "--window-overlap", "--window-rope",
        "--window-blend", "--prefix-noise-aug", "--prompt-neg",
        "--ref", "--refmod", "--pins", "--keyframe-until", "--first-frame",
        "--last-frame", "--shots", "--dwd-adapter", "--latent-upscaler",
        "--upscaler", "--step-cache", "--step-cache-thresh", "--step-cache-alpha",
        "--preview", "--preview-scale", "--stop-after-step", "--stop-preview",
        "--resume-step", "--remake", "--facefix", "--mask", "--diff-diffusion",
        "--controlnet", "--control", "--dub", "--extend", "--spectral",
        "--guidance", "--slg", "--cfg", "--shift", "--knots", "--sampler",
        "--steps", "--save-request", "--request", "--dry-run", "--explain",
        "--denoise", "--spark-reblock-reuse",
        # 注意：--spark / --spark-topk 等画质参数刻意保留，官方 handoff 阶段2 一样带 spark，
        # 去掉会改变画面风格一致性；只删采样编排与 window 相关参数。
    }
    result: list[str] = []
    i = 0
    while i < len(c):
        tok = c[i]
        if tok in drop_flags:
            # 该 flag 是否带值：这里统一吞掉下一个非 flag token（tela 参数均为 --k v 形式）。
            if i + 1 < len(c) and not str(c[i + 1]).startswith("--"):
                i += 2
            else:
                i += 1
            continue
        if tok == "-o":
            if i + 1 < len(c):
                i += 2
            else:
                i += 1
            continue
        result.append(tok)
        i += 1
    # --canvas 指向阶段1 的 latent；denoise 走官方 handoff 的 0.35；euler + 4 步精修。
    result += [
        "--canvas", str(latent_path),
        "--denoise", f"{denoise:.2f}",
        "--sampler", "euler",
        "--steps", "4",
        "--spark-reblock-reuse", "off",   # 官方建议：windowed/少步 refine 时关闭块复用
        "-o", str(out_path),
    ]
    return result


def _ensure_decode_prompt(cmd: list[str], src_cmd: list[str] | None = None) -> list[str]:
    """v0.1.7 B41：补齐解码命令的 --prompt（兼容 B34 旧 sidecar 缺 prompt 的记录）。

    tela 0.5.26 render 即使 --canvas latent 也强制要求 --prompt；
    旧记录 decode_cmd 里没带，优先从 src_cmd 还原原提示词，避免重跑采样。
    """
    if "--prompt" in cmd:
        return cmd
    prompt_val = _cmd_take_value(src_cmd or [], "--prompt")
    if not prompt_val:
        prompt_val = "consistent video continuation"
    return list(cmd) + ["--prompt", prompt_val]


def _write_latent_sidecar(
    sidecar: Path, *, latent_path: Path, out_path: Path, decode_cmd: list[str],
    src_cmd: list[str], meta: dict[str, Any] | None = None, quiet: bool = False,
) -> None:
    """写 .json 侧车：记录重建解码命令所需信息，供「从 Latent 解码」复用。"""
    payload = {
        "version": 1,
        "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "latent": str(latent_path),
        "out": str(out_path),
        "decode_cmd": decode_cmd,
        "src_cmd": src_cmd,
        "meta": meta or {},
    }
    try:
        sidecar.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    except OSError as exc:
        if not quiet:
            TASKS.log(f"[latent] 侧车写入失败（不影响主流程）: {exc}")


def _cleanup_latent_files(latent_path: Path) -> None:
    """解码成功后清理临时 latent 与侧车；解码失败时绝不调用，留作兜底。"""
    for p in (latent_path, latent_path.with_suffix(".json")):
        try:
            if p.is_file():
                p.unlink()
        except OSError:
            pass


def _save_latent_meta(out_path: Path, payload: dict[str, Any]) -> None:
    """成品 .meta.json 里追加 latent 路径，前端可显示"可重新解码"。"""
    try:
        meta_path = out_path.with_suffix(".meta.json")
        data: dict[str, Any] = {}
        if meta_path.is_file():
            try:
                data = json.loads(meta_path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                data = {}
        data.update(payload)
        meta_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    except OSError:
        pass


def _video_latent_opts(cfg: dict[str, Any], eff: dict[str, Any], submode: str) -> dict[str, Any] | None:
    """v0.1.7 B42：两阶段 latent 兜底已彻底移除，恒返回 None。

    历史：两阶段第二段的 --canvas --denoise 会重新加载模型+编码+跑 DiT 4 步重绘，
    工作量接近再采样一遍，并非纯 VAE 解码；已按用户要求删除该功能与所有用户入口。
    底层 latent 存盘/解码函数保留，待官方 tela decode 纯 VAE 子命令发布后再接入。
    """
    return None


def run_generation(
    cmd: list[str],
    out_path: Path,
    req: Any,
    cfg: dict[str, Any],
    *,
    env: dict[str, str] | None = None,
    capture_tela_hud: bool = True,
    heartbeat: bool = False,
    latent_opts: dict[str, Any] | None = None,
) -> int:
    """生成入口统一分派：serve 模式走常驻链路，否则原样走 run_cmd。

    latent_opts（v0.1.7 B34）：传入时启用两阶段 latent 兜底：
      - 阶段1 采样存 latent；阶段2 从 latent 解码出片。
      - 阶段2 失败时 latent 保留，可用「从 Latent 解码」重试。
    仅 render 模式支持；serve 常驻模式忽略该参数（保持原链路）。
    """
    if _serve_enabled(cfg):
        try:
            return _run_serve_generation(cmd, out_path, req, cfg)
        except Exception as exc:
            TASKS.log(f"[serve] 常驻链路失败，尝试回退 render: {exc}")
            # 关键：serve 失败时它可能已经把 14GB 文本编码器 + checkpoint 加载进内存。
            # 不关进程就回退 render 会再加载一份 → 内存翻倍 → spill 磁盘 → 编码从几秒
            # 拖到数百秒、硬盘 100% 随机读。必须先关常驻进程释放内存，再按 render 重跑。
            try:
                mgr = serve_client.get_serve_manager()
                if mgr is not None:
                    mgr.stop()
                    TASKS.log("[serve] 已关闭失败的常驻进程，释放其占用的模型内存后再回退。")
            except Exception:
                pass
            # 回退：重置取消标志（serve 已单独处理），按 render 重跑
            TASKS.cancel_flag = False
    if latent_opts:
        return _run_two_pass_generation(
            cmd, out_path, req, cfg, latent_opts,
            env=env, capture_tela_hud=capture_tela_hud, heartbeat=heartbeat,
        )
    rc = TASKS.run_cmd(
        cmd, env=env, capture_tela_hud=capture_tela_hud, heartbeat=heartbeat
    )
    # tela 0.5.26 解码前硬预检需要 host RAM headroom，运行中其他程序抢内存会白跑几分钟。
    # 未手动设预算时自动用低内存保护预算重试一次（降低引擎预留，不增加物理内存）。
    if rc != 0 and not TASKS.cancel_flag and host_ram_headroom_failed() and "--ram-budget" not in cmd:
        _avail, _total = current_host_ram_gib()
        if _total <= 0:
            _doc = get_cached_doctor(cfg.get("models_dir", ""), max_age=60.0)
            _total = float(_doc.get("ram_total_gb") or 0.0)
            _avail = float(_doc.get("ram_avail_gb") or 0.0)
        _flag = protective_ram_budget_flag(_total)
        _budget_gib = float(_flag[:-2]) if _flag.endswith("gb") else 0.0
        if _flag and (_avail <= 0 or _avail - tela_host_reserve_gib(_budget_gib) >= cmd_decoded_frames_gib(cmd)):
            TASKS.log(
                f"⚠️ 解码阶段主机内存余量不足（tela 解码前主机内存硬预检；--spill-dir 仅兜底模型权重，不兜底解码帧）。"
                f"正在自动注入 --ram-budget {_flag} 降低引擎预留并重试一次（可能略慢；建议关闭其他占内存的程序）。"
            )
            rc = TASKS.run_cmd(
                with_ram_budget(cmd, _flag), env=env,
                capture_tela_hud=capture_tela_hud, heartbeat=heartbeat,
            )
    return rc


def _run_two_pass_generation(
    cmd: list[str], out_path: Path, req: Any, cfg: dict[str, Any],
    latent_opts: dict[str, Any], *,
    env: dict[str, str] | None = None,
    capture_tela_hud: bool = True,
    heartbeat: bool = False,
) -> int:
    """分段视频两阶段：阶段1 采样存 latent → 阶段2 从 latent 解码。返回最终退出码。"""
    denoise = float(latent_opts.get("denoise") or 0.35)
    denoise = max(0.05, min(1.0, denoise))
    latent_path, sidecar = _latent_paths_for(out_path)
    decode_cmd = _build_decode_pass_cmd(cmd, latent_path, out_path, denoise=denoise)
    pass1_cmd = _build_latent_pass_cmd(cmd, latent_path)
    _write_latent_sidecar(
        sidecar, latent_path=latent_path, out_path=out_path,
        decode_cmd=decode_cmd, src_cmd=list(cmd),
        meta={"denoise": denoise, "src_stem": out_path.stem},
    )

    TASKS.log("🧊 分两阶段出片：先采样并保存 Latent，再单独解码。注意解码步骤会重新加载模型、重新编码并跑 DiT 4 步，耗时接近再采样一遍。")
    TASKS.log(f"[latent] 阶段1/2 采样 → {latent_path.name}")
    rc1 = TASKS.run_cmd(
        pass1_cmd, env=env, capture_tela_hud=capture_tela_hud, heartbeat=heartbeat
    )
    if TASKS.cancel_flag:
        return rc1 or 130
    if rc1 != 0 or not latent_path.is_file():
        TASKS.log(f"[latent] 阶段1 采样失败（rc={rc1}），无 Latent 可兜底。")
        return rc1 if rc1 != 0 else 1

    size_mb = latent_path.stat().st_size / (1024 * 1024)
    TASKS.log(f"[latent] ✅ 采样结果已落盘：{latent_path.name}（{size_mb:.1f} MB）")
    TASKS.log(f"[latent] 阶段2/2 从 Latent 解码（denoise={denoise:.2f}，将重新加载模型+编码+DiT 4步，耗时接近重采样）…")
    rc2 = TASKS.run_cmd(
        decode_cmd, env=env, capture_tela_hud=capture_tela_hud, heartbeat=heartbeat
    )
    if rc2 == 0 and out_path.is_file():
        _save_latent_meta(out_path, {
            "latent": str(latent_path),
            "latent_sidecar": str(sidecar),
            "latent_denoise": denoise,
        })
    else:
        TASKS.log(
            f"[latent] ⚠️ 阶段2 解码失败（rc={rc2}），但采样结果已安全保存："
            f"{latent_path.name}。可到『从 Latent 解码』重试，无需重跑 24 分钟采样。"
        )
    return rc2


@asynccontextmanager
async def _app_lifespan(app):
    """静默浏览器取消悬停预览时主动断开连接产生的无害异常。

    Windows 的 Proactor 事件循环把这类断开上报为 ConnectionResetError，
    默认处理器会当作未捕获异常打到控制台。这里只静默这一类，其余照常输出。
    """
    loop = asyncio.get_running_loop()
    parent = loop.get_exception_handler()

    def _handle(loop, context):
        exc = context.get("exception")
        if isinstance(exc, (ConnectionResetError, BrokenPipeError, ConnectionAbortedError)):
            return
        if parent is not None:
            parent(loop, context)
        else:
            loop.default_exception_handler(context)

    loop.set_exception_handler(_handle)
    # 启动即创建主模型目录（models_dir / model_dirs[0]），避免模型管理页把主目录显示成「不存在」。
    try:
        _cfg = load_config()
        _dirs = [str(p) for p in (_cfg.get("model_dirs") or [_cfg.get("models_dir") or DEFAULT_MODEL_DIR]) if str(p).strip()]
        _primary = Path(_dirs[0] if _dirs else str(DEFAULT_MODEL_DIR))
        _primary.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass
    yield
    # 应用关闭：停掉常驻 serve，避免子进程残留占用显存/内存。
    try:
        mgr = serve_client.get_serve_manager()
        if mgr:
            mgr.stop()
    except Exception:
        pass


app = FastAPI(title="吉客视界", version=APP_VERSION, lifespan=_app_lifespan)


@app.middleware("http")
async def _no_cache_web_assets(request, call_next):
    global _LAST_FRONTEND_VERSION
    fv = request.headers.get("x-jeekvision-frontend-version", "").strip()
    if fv:
        _LAST_FRONTEND_VERSION = fv[:64]
    response = await call_next(request)
    path = request.url.path
    if path == "/" or path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
        response.headers["Pragma"] = "no-cache"
    return response


app.mount("/outputs", StaticFiles(directory=str(OUTPUT_DIR)), name="outputs")
app.mount("/cache", StaticFiles(directory=str(CACHE_DIR)), name="cache")
app.mount("/static", StaticFiles(directory=str(PACKAGE_DIR / "web")), name="static")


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


def align32(val: int) -> int:
    return max(256, int(round(val / 32.0)) * 32)


def seconds_to_h3_frames(sec: float) -> int:
    """Snaps any positive duration (including decimals like 2.5s) @ 24fps onto MiniMax-H3's nearest 17k+5 frame grid."""
    s = max(0.5, float(sec))
    k = max(1, int(round((s * 24.0 - 5.0) / 17.0)))
    return 17 * k + 5


def snap_h3_window_frames(raw_frames: int) -> int:
    """Snaps context window frames onto MiniMax-H3's 17k+5 5-token phase grid (min 73 = 17*4+5)."""
    k = max(4, int(round((int(raw_frames or 141) - 5) / 17.0)))
    return 17 * k + 5


def default_h3_overlap(window_frames: int) -> int:
    """Pairs overlap with window frames on the 17k+5 grid: 141→39, 124/90/73→22, larger windows step up."""
    k = max(4, (int(window_frames or 141) - 5) // 17)
    j = 2 if k >= 8 else 1
    if k >= 20:
        j = 4
    elif k >= 14:
        j = 3
    return 17 * j + 5


def snap_h3_window_overlap(raw_overlap: int | None, window_frames: int) -> int:
    """Snaps context window overlap onto MiniMax-H3's 17j+5 phase grid (min 22, stride = wf-wo = 17m >= 17)."""
    max_j = max(1, (window_frames - 5) // 17 - 1)
    base = int(raw_overlap) if raw_overlap else default_h3_overlap(window_frames)
    j = max(1, min(max_j, int(round((base - 5) / 17.0))))
    return 17 * j + 5


def count_h3_windows(frames: int, window_frames: int, window_overlap: int) -> int:
    """Exact MiniMax-H3 MultiDiffusion window count for (frames, wf, wo)."""
    if frames <= window_frames:
        return 1
    stride = max(17, window_frames - window_overlap)
    return 1 + int(math.ceil((frames - window_frames) / float(stride)))


def _ceil_h3_window_frames(frames: int) -> int:
    """Smallest valid MiniMax-H3 17k+5 window size >= frames, to lock a true single-pass render."""
    k = max(4, int(math.ceil(max(0, int(frames) - 5) / 17.0)))
    return 17 * k + 5


def count_prompt_window_beats(prompt: str) -> int:
    """Counts explicit Tela MultiDiffusion window beats separated by '||'."""
    if not prompt or "||" not in prompt:
        return 1
    parts = [p.strip() for p in prompt.split("||") if p.strip()]
    return max(1, len(parts))


def compute_window_for_beats(frames: int, n_beats: int, default_overlap: int | None = None) -> tuple[int, int]:
    """Computes MiniMax-H3 17k+5 (window_frames, window_overlap) so Tela creates exactly n_beats unbroken windows."""
    if default_overlap is None:
        default_overlap = default_h3_overlap(snap_h3_window_frames(max(73, frames)))
    if n_beats <= 1 or frames <= 73:
        wf = snap_h3_window_frames(max(73, frames))
        return wf, snap_h3_window_overlap(default_overlap, wf)

    total_k = max(4, (frames - 5) // 17)
    pref_o = max(1, (snap_h3_window_overlap(default_overlap, frames) - 5) // 17)
    o_candidates = [pref_o] + [o for o in (2, 1, 3) if o != pref_o]

    for overlap_k in o_candidates:
        w_start = max(4, overlap_k + 1, int(math.ceil((total_k + (n_beats - 1) * overlap_k) / float(n_beats))))
        for win_k in (w_start, w_start - 1, w_start + 1):
            if win_k < max(4, overlap_k + 1):
                continue
            wf = 17 * win_k + 5
            wo = 17 * overlap_k + 5
            if count_h3_windows(frames, wf, wo) == n_beats:
                return wf, wo

    overlap_k = 1
    win_k = max(4, int(math.ceil((total_k + (n_beats - 1) * overlap_k) / float(n_beats))))
    wf = 17 * win_k + 5
    wo = snap_h3_window_overlap(17 * overlap_k + 5, wf)
    return wf, wo


_WIN_LABEL_RE = re.compile(
    r"(?:第\s*[一二三四五六七八九十\d]+\s*窗|窗口\s*[一二三四五六七八九十\d]+|window\s*\d+)",
    re.IGNORECASE,
)
_SHOT_LABEL_RE = re.compile(
    r"(?:第\s*[一二三四五六七八九十\d]+\s*[镜幕段]|镜头\s*[一二三四五六七八九十\d]+|shot\s*\d+)",
    re.IGNORECASE,
)


def _detect_requested_window_beats(text: str, seconds: float, explicit_beats: int = 1) -> int:
    """Determines whether the user explicitly asked for multi-window || splits in AI prompt writing."""
    if int(explicit_beats or 1) >= 2:
        return int(explicit_beats)
    s = (text or "").strip()
    if "||" in s:
        return count_prompt_window_beats(s)
    win_hits = {m.group(0).lower().replace(" ", "") for m in _WIN_LABEL_RE.finditer(s)}
    if len(win_hits) >= 2:
        return len(win_hits)
    if float(seconds or 5.0) > 15.0:
        shot_hits = {m.group(0).lower().replace(" ", "") for m in _SHOT_LABEL_RE.finditer(s)}
        if len(shot_hits) >= 2:
            return len(shot_hits)
    return 1


PIKA_6STEP_KNOTS = "1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0"
CZX_15STEP_KNOTS = "1,0.99,0.975,0.95,0.915,0.87,0.81,0.735,0.645,0.545,0.435,0.325,0.22,0.13,0.055,0"
VIGGLE_SWAP_KNOTS = "1.0,0.990476,0.965243,0.923077,0.8,0.631579,0.0"
VIGGLE_EDIT_KNOTS = "1.0,0.983607,0.96,0.923077,0.857143,0.705882,0.0"


def infer_ckpt_precision(ckpt: str) -> str:
    low = (ckpt or "").lower()
    if "nvfp4" in low:
        return "nvfp4"
    if "int4" in low or "w4a4" in low or "w4a8" in low:
        return "int4"
    if "bf16" in low:
        return "bf16"
    return "int8"


def infer_ckpt_role(ckpt: str) -> str:
    low = (ckpt or "").lower()
    if "ideogram" in low:
        return "ideogram"  # *0.5.24 Ideogram 4.6 底座：独立路线，不走 H3 采样自检
    if "viggle" in low or "remake" in low:
        return "remake_edit" if "edit" in low else "remake_swap"
    if "image" in low:
        return "image"
    if "ref2va" in low or "ref2v" in low or "singularity" in low or "omniref" in low:
        return "ref2va"
    return "fl2va"


PIN_SKIP_TOKENS = {"none", "off", "-", "x"}


def parse_and_validate_pins(raw_pins: str) -> tuple[list[int], str]:
    """Parses `--pins` CSV into frame indices; -1 marks a reference that stays unpinned."""
    cleaned = (raw_pins or "").strip()
    if not cleaned or cleaned.lower() == "off":
        return [], ""
    parts = [p.strip() for p in re.split(r"[\s,，]+", cleaned) if p.strip()]
    vals: list[int] = []
    seen: set[int] = set()
    for p in parts:
        if p.lower() in PIN_SKIP_TOKENS:
            vals.append(-1)
            continue
        if not re.fullmatch(r"\d+", p):
            return [], f"关键帧号 (--pins) 必须为非负整数或 none（例如 none,0,12），发现无效项：{p}"
        n = int(p)
        if n in seen:
            return [], f"关键帧号 (--pins) 包含重复帧号：{n}"
        seen.add(n)
        vals.append(n)
    return vals, ""


def pins_list_to_csv(vals: list[int]) -> str:
    """Round-trips the parsed list back to tela's `--pins` value."""
    return ",".join("none" if v < 0 else str(v) for v in vals)


def infer_lora_family(lora: str) -> str:
    low = (lora or "").strip().lower()
    if low in ("", "none", "auto"):
        return low or "none"
    if "codecopsd" in low:
        return "codecopsd"
    if "dwd" in low or "pi_h3" in low:
        return "dwd"
    if "fl2v_turbo_8step" in low or "lightx2v" in low:
        return "lightx2v"
    if "pika" in low:
        return "pika_8step" if "8step" in low else "pika"
    return "style"


_ACCEL_LORA_FAMILIES = {"lightx2v", "pika", "pika_8step"}
# 加速/蒸馏 LoRA 的文件名特征（含 4step/8step turbo）。用于红线拦截：
# 凡是走蒸馏步数的加速 LoRA，都不允许挂在原生 H3-Image（内置 6 步 PDD）上。
# 注意：不把裸 "turbo" 当特征——Z-Image-Turbo 等风格 LoRA 名字里也有 turbo。
# 加速 LoRA 必带 4step/8step，或家族已是 lightx2v/pika，或 turbo 与 h3/fl2v/ref2v 同现。
_DISTILL_LORA_TOKENS = ("4step", "4_step", "8step", "8_step")


def is_accel_lora(name: str) -> bool:
    """Only distilled/acceleration LoRAs may be auto-selected; style LoRAs are never auto-attached."""
    return infer_lora_family(name) in _ACCEL_LORA_FAMILIES


def is_distill_accel_lora(name: str) -> bool:
    """True for any distilled/acceleration LoRA, including fl2v/ref2v turbo 4step.

    Unlike ``infer_lora_family`` (which drives sampler/step inference and must keep
    the 4step→4-step semantic), this is a permissive detector used only by guardrails:
    a 4step turbo must never be attached to the native H3-Image base.
    """
    low = (name or "").strip().lower()
    if low in ("", "none", "auto"):
        return False
    if infer_lora_family(low) in _ACCEL_LORA_FAMILIES:
        return True
    if any(t in low for t in _DISTILL_LORA_TOKENS):
        return True
    # turbo + H3 加速上下文（fl2v/ref2v/anyflow/h3），排除 Z-Image-Turbo 之类风格 LoRA。
    return "turbo" in low and any(x in low for x in ("h3", "fl2v", "ref2v", "anyflow"))


def infer_lora_role(lora: str) -> str:
    low = (lora or "").strip().lower()
    if low in ("", "none", "auto"):
        return "any"
    if "codecopsd" in low:
        return "codecopsd"
    if "dwd" in low or "pi_h3" in low:
        return "dwd_adapter"
    if "fl2v" in low:
        return "fl2va"
    if "ref2v" in low:
        return "ref2va"
    return "any"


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


def validate_knots_csv(raw_knots: str) -> str:
    """Validates strictly decreasing sigma knots in [0.0, 1.0] with >= 2 points."""
    cleaned = (raw_knots or "").strip()
    if not cleaned:
        return ""
    parts = [p.strip() for p in re.split(r"[\s,，]+", cleaned) if p.strip()]
    if len(parts) < 2:
        raise RuntimeError("手动 Sigmas (--knots) 至少需要 2 个递减数值（例如 1.0, 0.5, 0.0）。")
    vals: list[float] = []
    for p in parts:
        try:
            v = float(p)
        except ValueError as exc:
            raise RuntimeError(f"手动 Sigmas 包含无效数字：{p}") from exc
        if v < 0.0 or v > 1.0:
            raise RuntimeError(f"手动 Sigmas 数值必须在 [0, 1] 范围内，发现越界值：{v}")
        if vals and v >= vals[-1]:
            raise RuntimeError(f"手动 Sigmas 必须严格递减（{vals[-1]} 之后不能出现 {v}）。")
        vals.append(v)
    return ",".join(f"{v:g}" for v in vals)


def parse_extra_cli_args(raw: str) -> list[str]:
    if not raw or not raw.strip():
        return []
    try:
        tokens = shlex.split(raw.strip(), posix=False)
    except Exception:
        tokens = raw.strip().split()
    out: list[str] = []
    for tok in tokens:
        if len(tok) >= 2 and ((tok[0] == '"' and tok[-1] == '"') or (tok[0] == "'" and tok[-1] == "'")):
            out.append(tok[1:-1])
        else:
            out.append(tok)
    return out


def _accel_lora_speed_rank(name: str) -> int:
    """0=4步最快，1=Pika 6步，2=8步/LightX2V，3=其它加速 LoRA。"""
    low = (name or "").lower()
    if "4step" in low or "4_step" in low:
        return 0
    fam = infer_lora_family(low)
    if fam == "pika":
        return 1
    if "8step" in low or "8_step" in low or fam in ("lightx2v", "pika_8step"):
        return 2
    return 3


def pick_fastest_accel_lora(loras: list[dict[str, Any]], ckpt_name: str = "", prefer_role: str = "", prefer_steps: int = 0) -> str:
    """按已安装加速 LoRA 从最快到最慢逐级降级：4步 → 6步 → 8步，一个都没装则返回空串。

    prefer_steps 指定步数偏好（4/6/8，新手模式画质/速度优先用）时：
    先保证底座角色匹配，其次匹配偏好步数，最后按速度排序。
    """
    cands = []
    for l in (loras or []):
        fn = str(l.get("filename") or "").strip()
        if not fn or not is_distill_accel_lora(fn):
            continue
        if infer_lora_role(fn) in ("codecopsd", "dwd_adapter"):
            continue  # 码流适配器与 DWD 适配器不是步数加速 LoRA
        cands.append(fn)
    if not cands:
        return ""
    want = infer_ckpt_role(ckpt_name) or prefer_role or ""
    step_pref = int(prefer_steps or 0)

    def _step_hit(fn: str) -> bool:
        r = _accel_lora_speed_rank(fn)
        return (step_pref == 4 and r == 0) or (step_pref == 6 and r == 1) or (step_pref == 8 and r == 2)

    if step_pref in (4, 6, 8):
        return sorted(
            cands,
            key=lambda fn: (
                0 if (want and infer_lora_role(fn) == want) else 1,
                0 if _step_hit(fn) else 1,
                _accel_lora_speed_rank(fn),
                fn.lower(),
            ),
        )[0]
    return sorted(
        cands,
        key=lambda fn: (_accel_lora_speed_rank(fn), 0 if (want and infer_lora_role(fn) == want) else 1, fn.lower()),
    )[0]


def resolve_auto_checkpoint_and_lora(
    models_dir: str,
    requested_ckpt: str,
    requested_lora: str,
    prefer_role: str,  # "ref2va" | "fl2va" | "image"
    gpu_cc: int = 0,
    *,
    prefer_precision: str = "",
    allow_missing_for_preview: bool = False,
    auto_accel_ladder: bool = False,
    force_accel: bool = False,
    prefer_lora_steps: int = 0,
) -> tuple[str, str]:
    """Resolves 'auto' checkpoint/LoRA while 100% respecting any explicit user selection."""
    scan = _scan_all_model_dirs(models_dir, gpu_cc=gpu_cc)
    dits = scan.get("available_dit", [])
    loras = scan.get("available_loras", [])

    def _pick_dit(role: str) -> str:
        cands = [d for d in dits if d["role"] == role]
        # 列表按「未剪枝优先」展示，但自动选模仍优先剪枝版并按既有精度优先级挑，结果不受展示排序影响。
        pruned = [d for d in cands if not d.get("unpruned")] or cands
        if prefer_precision:
            p_hit = next((d["filename"] for d in pruned if d.get("precision") == prefer_precision), "")
            if not p_hit:
                p_hit = next((d["filename"] for d in cands if d.get("precision") == prefer_precision), "")
            if p_hit:
                return p_hit
        prec_order = ({"nvfp4": 0, "int4": 1, "int8": 2, "bf16": 3, "w4a8": 8}
                      if gpu_cc >= 120 else {"int4": 0, "int8": 1, "bf16": 2, "nvfp4": 9, "w4a8": 8})
        ordered = sorted(pruned, key=lambda d: (prec_order.get(d.get("precision"), 9), d["filename"].lower()))
        return ordered[0]["filename"] if ordered else ""

    if not requested_ckpt or requested_ckpt == "auto":
        if prefer_role == "fl2va":
            picked = _pick_dit("fl2va") or _pick_dit("ref2va")
        elif prefer_role == "ref2va":
            picked = _pick_dit("ref2va") or _pick_dit("fl2va")
        elif prefer_role == "remake_swap":
            picked = _pick_dit("remake_swap")
        elif prefer_role == "remake_edit":
            picked = _pick_dit("remake_edit")
        else:
            picked = _pick_dit("image") or _pick_dit("ref2va") or _pick_dit("fl2va") or (dits[0]["filename"] if dits else "")
        final_ckpt = picked
    else:
        final_ckpt = requested_ckpt

    if not final_ckpt:
        if allow_missing_for_preview:
            fallback_map = {
                "fl2va": "minimax-h3-fl2va-nvfp4.safetensors" if gpu_cc >= 120 else "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
                "ref2va": "minimax-h3-ref2va-nvfp4.safetensors" if gpu_cc >= 120 else "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
                "remake_swap": "viggle_remake_swap_pruned_int8_convrot.safetensors",
                "remake_edit": "viggle_remake_edit_pruned_int8_convrot.safetensors",
                "image": "minimax-h3-image-nvfp4.safetensors" if gpu_cc >= 120 else "minimax-h3-image-int4.safetensors",
            }
            final_ckpt = fallback_map.get(prefer_role, fallback_map["fl2va"])
        elif prefer_role in ("remake_swap", "remake_edit"):
            need_name = "viggle_remake_edit_pruned_int8_convrot.safetensors" if prefer_role == "remake_edit" else "viggle_remake_swap_pruned_int8_convrot.safetensors"
            raise RuntimeError(f"未检测到 Viggle Remake 底座 ({need_name})，请先在顶部『模型管理』下载 Viggle Remake 模型。")
        else:
            raise RuntimeError("未检测到可用的 MiniMax-H3 主模型，请先在顶部『模型管理』下载或关联 ComfyUI 目录。")

    # 用户明确指定了底座时不再自动叠加加速 LoRA；只有底座仍是 auto（自动匹配最佳底座）才做自动匹配。
    ckpt_explicit = bool((requested_ckpt or "").strip()) and requested_ckpt != "auto"
    lora_auto = (not (requested_lora or "").strip()) or (requested_lora or "").strip() == "auto"
    if ckpt_explicit and lora_auto:
        return final_ckpt, "none"

    req_lora = (requested_lora or "auto").strip()
    if req_lora == "auto_lightx2v":
        matched = next((l["filename"] for l in loras if "fl2v_turbo_8step" in l["filename"].lower()), "")
        if not matched:
            matched = next((l["filename"] for l in loras if l["role"] == "fl2va" and is_accel_lora(l["filename"])), "")
        final_lora = matched or "none"
    elif req_lora == "auto_pika":
        role_want = "fl2va" if "fl2va" in final_ckpt.lower() else "ref2va"
        matched = next(
            (l["filename"] for l in loras if "pika" in l["filename"].lower() and l["role"] == role_want),
            "",
        )
        if not matched:
            matched = next((l["filename"] for l in loras if l["role"] == role_want and is_accel_lora(l["filename"])), "")
        final_lora = matched or "none"
    elif not req_lora or req_lora == "auto":
        ckpt_low = final_ckpt.lower()
        if "image" in ckpt_low:
            final_lora = "none"
        elif prefer_lora_steps in (4, 6, 8) and "image" not in ckpt_low:
            # 新手模式画质/速度优先：按指定步数挑加速 LoRA（角色匹配优先，其次步数）。
            final_lora = pick_fastest_accel_lora(loras, final_ckpt, prefer_role, prefer_steps=int(prefer_lora_steps)) or "none"
        elif auto_accel_ladder:
            # 仅数字人自动选模启用速度阶梯：按已安装加速 LoRA 从 4 步 → 6 步 → 8 步逐级降级，
            # 同档优先匹配底座角色；一个都没装时返回 none，由前端/日志给出提示。
            final_lora = pick_fastest_accel_lora(loras, final_ckpt, prefer_role) or "none"
        elif "fl2va" in ckpt_low:
            matched = next((l["filename"] for l in loras if "fl2v_turbo_8step" in l["filename"].lower()), "")
            if not matched:
                matched = next((l["filename"] for l in loras if l["role"] == "fl2va" and is_accel_lora(l["filename"])), "")
            final_lora = matched or "none"
        else:
            if prefer_role == "fl2va":
                final_lora = "none"
            else:
                matched = next((l["filename"] for l in loras if l["role"] == "ref2va" and is_accel_lora(l["filename"])), "")
                final_lora = matched or "none"
        # 新手模式兜底：跨角色自动选底座（如 16G+ 的 int8 Ref2VA 被 FL2VA 复用）时，
        # 原逻辑会返回 none 导致 25 步整段直出；强制从已安装加速 LoRA 中按角色优先级挑选。
        if force_accel and final_lora == "none" and "image" not in ckpt_low:
            final_lora = pick_fastest_accel_lora(loras, final_ckpt, prefer_role) or "none"
    else:
        final_lora = req_lora

    return final_ckpt, final_lora


def resolve_dwd_adapter(models_dir: str, requested_dwd: str, gpu_cc: int = 0) -> str:
    raw = (requested_dwd or "").strip()
    if not raw or raw.lower() == "none":
        return ""
    if raw.lower() == "auto_pih3":
        scan = _scan_all_model_dirs(models_dir, gpu_cc=gpu_cc)
        dwds = scan.get("available_dwd_adapters", [])
        return dwds[0]["filename"] if dwds else ""
    return raw


def _normalize_lora_gate(sigma_range: str = "", blocks_spec: str = "") -> tuple[str, str]:
    """0.6.3 LoRA 门控归一化：:sigma=<lo>..<hi>（闭区间 [0,1]）与 :blocks=<spec>（如 0..41 / 0,5..12）。
    非法或空字符串返回空串，保证老请求零影响。"""
    s = (sigma_range or "").strip().lower().replace("：", ":")
    if s.startswith(":sigma="):
        s = s[7:]
    elif s.startswith("sigma="):
        s = s[6:]
    sigma = ""
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*\.\.\s*(\d+(?:\.\d+)?)", s)
    if m:
        lo, hi = float(m.group(1)), float(m.group(2))
        if 0.0 <= lo <= hi <= 1.0:
            sigma = f":sigma={lo:g}..{hi:g}"
    b = (blocks_spec or "").strip().lower().replace("：", ":")
    if b.startswith(":blocks="):
        b = b[8:]
    elif b.startswith("blocks="):
        b = b[7:]
    b = b.replace(" ", "")
    blocks = ""
    if re.fullmatch(r"\d+(?:\.\.\d+)?(?:,\d+(?:\.\.\d+)?)*", b):
        blocks = f":blocks={b}"
    return sigma, blocks


def _format_lora_spec(
    lora_file: str, strength: float, lora_mode: str, is_lowbit_ckpt: bool,
    sigma_range: str = "", blocks_spec: str = "",
) -> str:
    s = max(0.0, min(2.0, float(strength if strength is not None else 1.0)))
    mode = (lora_mode or "auto").strip().lower()
    # Hard engine rule (tela.dll): pre-quantized NVFP4/INT4 checkpoints NEVER support :fold
    if is_lowbit_ckpt:
        mode = "branch"
    sigma, blocks = _normalize_lora_gate(sigma_range, blocks_spec) if engine_supports("lora_gating") else ("", "")
    # 官方 0.6.3 约束：:sigma= 仅 :branch；:blocks= 仅 :fold/:branch（:ref 不支持）。
    if sigma and mode == "ref":
        sigma = ""
    if sigma:
        mode = "branch"
    if blocks and mode == "ref":
        blocks = ""
    base = f"{lora_file}:{s:g}:{mode}" if mode in ("branch", "fold", "ref") else f"{lora_file}:{s:g}"
    return f"{base}{sigma}{blocks}"


def _append_extra_loras(
    cmd: list[str], req: Any, is_lowbit_ckpt: bool, cfg: dict[str, Any] | None = None, limit: int = 6
) -> None:
    """Append stacked LoRAs beyond the built-in primary/secondary slots.

    tela's --lora flag is repeatable. Existing `lora`/`lora2` fields stay intact
    for backward compatibility; `loras` carries the full ordered stack.
    Stacked LoRAs may live in any attached model dir, so resolve each to an
    absolute path via abs_model_path before building the spec.
    """
    extra = getattr(req, "loras", None) or []
    if not isinstance(extra, list):
        return
    mode = getattr(req, "lora_mode", "auto")
    added = 0
    primary = str(getattr(req, "lora", "") or "").strip().lower()
    secondary = str(getattr(req, "lora2", "") or "").strip().lower()
    cfg = cfg or {}
    for item in extra[:limit]:
        if not isinstance(item, dict):
            continue
        fname = str(item.get("file") or item.get("filename") or "").strip()
        low = fname.lower()
        if not fname or low in ("none", "auto", "") or low in (primary, secondary):
            continue
        resolved = abs_model_path(fname, cfg, "loras")
        spec = _format_lora_spec(resolved, float(item.get("strength", 1.0) or 1.0), mode, is_lowbit_ckpt)
        cmd.extend(["--lora", spec])
        added += 1
    return None


def resolve_chain_upscaler_spec(
    raw: str,
    cfg: dict[str, Any] | None,
    doc: dict[str, Any] | None,
    conflicts: list[dict[str, Any]] | None,
) -> str:
    """链式放大别名解析：把 RelayVSR / SeedVR2-3B / SeedVR2-7B 等别名换成已安装模型路径。
    缺模型时记 hard error 并返回空串（不注入 --upscaler，避免引擎显式路径 not found）。
    真实文件路径/未知 name 原样透传，交给引擎判断。"""
    text = str(raw or "").strip()
    if not text or text.lower() in ("off", "none"):
        return ""
    # 旧调用（preview/mock 不传 cfg/doc）无模型目录上下文：原样透传，保持兼容。
    if cfg is None or doc is None:
        return text
    base = text.split(":", 1)[0].strip()
    low = base.lower()
    is_relay = low in ("relayvsr", "relayvsr-x2") or "relayvsr" in low
    is_seed = low in ("seedvr2", "seedvr2-3b", "seedvr2_3b", "seedvr2-7b", "seedvr2_7b", "seedvr2-7b-sharp")
    if Path(base).is_file() or (not is_relay and not is_seed):
        return text
    models_dir = str((cfg or {}).get("models_dir", "") or "")
    scan = _scan_all_model_dirs(models_dir, gpu_cc=int((doc or {}).get("gpu_cc") or 0))
    ups = scan.get("available_upscalers") or []
    # x4 别名（tela 0.5.20）：relayvsr-x4 / relayvsr:x4 / -x4 都要匹配 ×4 底座。
    relay_x4 = is_relay and ("x4" in low or "4x" in low)
    want_var = "7b" if "7b" in low else ("3b" if "3b" in low else "")
    matched: dict[str, Any] | None = None
    for u in ups:
        ufam = str(u.get("family") or "").lower()
        uvar = str(u.get("variant") or "").lower()
        if is_relay and ufam == "relayvsr":
            if relay_x4 and uvar != "x4":
                continue
            if not relay_x4 and uvar == "x4":
                continue
            matched = u
            break
        if is_seed and ufam == "seedvr2" and (not want_var or uvar == want_var):
            matched = u
            break
    fam_label = ("RelayVSR ×4" if relay_x4 else "RelayVSR ×2") if is_relay else (
        "SeedVR2 7B" if want_var == "7b" else ("SeedVR2 3B" if want_var == "3b" else "SeedVR2")
    )
    if not matched:
        if conflicts is not None:
            _add_upscale_conflict(
                conflicts, "upscaler_ckpt_missing", "error",
                f"链式放大已启用，但本地未安装 {fam_label} 放大模型。请到「模型管理 → 高清超分」下载，或将「链式放大」设为「不使用」。",
                hard=True,
            )
        return ""
    resolved = str(matched.get("abs_path") or matched.get("filename") or base).replace("\\", "/")
    return resolved + text[len(base):]


def _taeh3_preview_installed(cfg: dict[str, Any] | None = None) -> bool:
    """本机是否已装 TAEH3 神经预览解码器（引擎从 vae_approx/ 或 vae/ 找）。"""
    mc = cfg if isinstance(cfg, dict) else load_config()
    dirs = [str(p) for p in (mc.get("model_dirs") or [mc.get("models_dir", "")]) if str(p).strip()]
    names = ("taeh3_decoder_int8.safetensors", "taeh3.safetensors")
    for d in dirs:
        for sub in ("vae_approx", "vae"):
            for n in names:
                if (Path(d) / sub / n).is_file():
                    return True
    return False


def append_preview_flag(cmd: list[str], req: Any, cfg: dict[str, Any] | None = None) -> list[str]:
    """注入 --preview 模式（三选一），兼容旧请求只有 preview_enabled 的情况。

    linear = 经典色块预览（0.5.20 老逻辑、零额外下载、最稳）；
    neural = TAEH3 神经预览（0.5.22 新增，需引擎支持且本机已装 9.9MB 解码器）；
    off = 关闭。引擎不支持或缺解码器时降级为 linear，避免下发后引擎联网下载失败报错。
    """
    if "--preview" in cmd:
        return cmd
    mode = str(getattr(req, "preview_mode", "") or "").strip().lower()
    if mode not in ("linear", "neural", "off"):
        # 旧请求体：只有 preview_enabled 布尔值。缺省按线性预览。
        mode = "linear" if bool(getattr(req, "preview_enabled", True)) else "off"
    supports = engine_supports("preview_neural")

    # 0.5.26：--preview <mode>[:fps=<N>] 控制预览解码频率，降低开销。
    # 仅当引擎支持且值合法（1..24）时追加，老引擎/缺省值不下发。
    # 0.6.3 实测：linear 预览不接受 :fps 后缀（报 ":fps is not valid with preview=linear"），
    # fps 限频只随神经预览（vae）下发。
    fps_suffix = ""
    try:
        _fps = int(getattr(req, "preview_fps", 0) or 0)
    except (TypeError, ValueError):
        _fps = 0
    if 1 <= _fps <= 24 and mode == "neural" and engine_supports("preview_fps"):
        fps_suffix = f":fps={_fps}"

    if mode == "off":
        cmd += ["--preview", "off"]
    elif mode == "neural" and supports:
        if _taeh3_preview_installed(cfg):
            cmd += ["--preview", "vae" + fps_suffix]
        else:
            # 缺解码器时引擎会尝试联网下载，国内网络易失败并刷报错；提前降级。
            if getattr(TASKS, "log", None):
                TASKS.log("神经预览解码器未安装，已自动降级为线性预览。请在模型管理下载 TAEH3 神经预览解码器。")
            cmd += ["--preview", "linear"]
    else:
        cmd += ["--preview", ("linear" if supports else "on")]
    return cmd


def tela_host_reserve_gib(total_gib: float) -> float:
    """tela 0.5.26 os.h: min(total/4, clamp(total/8, 0.5GiB, 4GiB))."""
    if total_gib <= 0:
        return 0.0
    return min(total_gib / 4.0, max(0.5, min(total_gib / 8.0, 4.0)))


def current_host_ram_gib() -> tuple[float, float]:
    """Returns (available, total) GiB from Win32 GlobalMemoryStatusEx; (0, 0) if unavailable."""
    if os.name != "nt":
        return (0.0, 0.0)
    try:
        import ctypes

        class _MemoryStatusEx(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]

        st = _MemoryStatusEx()
        st.dwLength = ctypes.sizeof(_MemoryStatusEx)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
            gib = float(1 << 30)
            return (st.ullAvailPhys / gib, st.ullTotalPhys / gib)
    except Exception:
        pass
    return (0.0, 0.0)


def cmd_decoded_frames_gib(cmd: list[str]) -> float:
    """Estimates the RGB host RAM buffer that tela's decode precheck requires (GiB)."""
    try:
        frames = 0
        w = h = 0
        for i, tok in enumerate(cmd):
            if tok == "--frames" and i + 1 < len(cmd):
                frames = int(cmd[i + 1])
            elif tok == "--size" and i + 1 < len(cmd) and "x" in str(cmd[i + 1]).lower():
                a, b = str(cmd[i + 1]).lower().split("x", 1)
                w, h = int(a), int(b)
        if frames > 0 and w > 0 and h > 0:
            return frames * w * h * 3.0 / float(1 << 30)
    except (ValueError, TypeError, IndexError):
        pass
    return 0.52


def protective_ram_budget_flag(total_gib: float) -> str:
    """Lower-total host RAM budget that cuts tela's reserve when system RAM is tight.

    `--ram-budget` is a hard cap on tela's view of host RAM (os/mem.cpp), NOT extra RAM:
    setting it to ~0.6x physical lowers reserve (32G: 3.99 -> 2.38GiB) so the 0.5.26
    decode precheck passes, at the cost of more paging. Never enable on healthy machines.
    """
    if total_gib <= 0:
        return ""
    gb = max(4, min(int(round(total_gib * 0.6)), 24))
    return f"{gb}gb"


def with_ram_budget(cmd: list[str], flag: str) -> list[str]:
    """Returns a copy of cmd with `--ram-budget <flag>` injected before --prompt / -o."""
    out = list(cmd)
    for i, tok in enumerate(out):
        if tok == "--ram-budget" and i + 1 < len(out):
            out[i + 1] = flag
            return out
    ins = len(out)
    for i, tok in enumerate(out):
        if tok in ("--prompt", "-o"):
            ins = i
            break
    out[ins:ins] = ["--ram-budget", flag]
    return out


def host_ram_headroom_failed() -> bool:
    """True when tela 0.5.26 aborted on the decoded-frames host RAM precheck."""
    # TASKS.history 是 deque（不支持切片），必须先转 list 再取尾部窗口。
    for line in reversed(list(TASKS.history)[-40:]):
        if "decoded video frames" in line and "headroom" in line:
            return True
    return False


def append_compat_engine_flags(
    cmd: list[str],
    req: Any,
    *,
    audio_arg: str = "",
    with_audio_slice: bool = False,
    cfg: dict[str, Any] | None = None,
    doc: dict[str, Any] | None = None,
    conflicts: list[dict[str, Any]] | None = None,
    segmented: bool = False,
) -> list[str]:
    """注入 0.5.19 新增引擎参数：swiglu-quant / preview-scale / ram-budget /
    spill-dir / plato-key / upscaler / 音频片段锁。

    每个参数都先过引擎能力探测（engine_supports），老引擎不会收到不认识的参数；
    探测不可用时按静态表（与 BEST_TELA_VERSION 对齐）注入。字段缺失一律跳过，
    保证旧请求体 / 单元测试 mock 不受影响。
    """
    # SwiGLU 量化开关：auto 不注入（跟随引擎默认），on/off 显式下发。
    sq = str(getattr(req, "swiglu_quant", "on") or "on").strip().lower()
    if sq in ("on", "off") and engine_supports("swiglu_quant"):
        cmd += ["--swiglu-quant", sq]

    # 预览缩放：默认 1.0 不注入；0.5..4 之间才生效。
    try:
        ps = float(getattr(req, "preview_scale", 1.0) or 1.0)
    except (TypeError, ValueError):
        ps = 1.0
    if 0.5 <= ps <= 4.0 and abs(ps - 1.0) > 1e-6 and engine_supports("preview_scale"):
        cmd += ["--preview-scale", f"{ps:g}"]

    # 主机内存预算 / spill 目录：仅用户显式指定数值时注入 --ram-budget。
    # 不设置 / auto 一律不注入：引擎按真实物理内存判定 host_pinned/host_pageable/disk，
    # 人为压低上限会截断可用内存并推高换页，实测同参数任务慢约 42%。
    rb = str(getattr(req, "ram_budget", "") or "").strip().lower()
    if not rb and cfg:
        # 全局设置里的「内存预算设置」：自定义档才注入数值；自动/不设置保持不注入。
        _rbm = str(cfg.get("ram_budget_mode") or "off").strip().lower()
        if _rbm == "custom":
            try:
                _rgb = max(4.0, round(float(cfg.get("ram_budget_custom_gb") or 0.0), 1))
            except (TypeError, ValueError):
                _rgb = 0.0
            if _rgb >= 4.0:
                rb = f"{_rgb:g}gb"
        elif _rbm == "auto":
            rb = "auto"
    if rb and rb != "auto" and engine_supports("ram_budget") and re.fullmatch(r"\d+(?:\.\d+)?(gb|mb)", rb):
        cmd += ["--ram-budget", rb]
        if getattr(TASKS, "log", None):
            TASKS.log(f"🧠 已按手动设置限定主机内存预算 {rb}（低于物理内存会截断可用内存，可能变慢）。")
    elif (not rb or rb == "auto") and engine_supports("ram_budget"):
        # 0.5.26 解码前硬预检 decoded video frames 的 host RAM headroom：
        # 平时不设预算（最快），仅当启动可用内存已逼近引擎预留 + 解码缓冲时自动降预留兜底。
        _doc = doc or {}
        _total = float(_doc.get("ram_total_gb") or 0.0)
        _avail = float(_doc.get("ram_avail_gb") or 0.0)
        if _total > 0 and _avail > 0:
            _need = cmd_decoded_frames_gib(cmd)
            _reserve = tela_host_reserve_gib(_total)
            if _avail - _reserve < _need + 0.8:
                _flag = protective_ram_budget_flag(_total)
                if _flag:
                    ins = len(cmd)
                    for i, tok in enumerate(cmd):
                        if tok in ("--prompt", "-o"):
                            ins = i
                            break
                    cmd[ins:ins] = ["--ram-budget", _flag]
                    if getattr(TASKS, "log", None):
                        TASKS.log(
                            f"🧠 内存保护：启动可用 {_avail:.1f}GiB 偏低（引擎预留 {_reserve:.2f}GiB + 解码需 {_need:.2f}GiB），"
                            f"自动注入 --ram-budget {_flag} 降低预留，避免解码阶段被预检中断。"
                        )
    # spill 目录取全局配置优先（设置面板持久化），payload 值仅作旧请求兜底。
    spill = str((cfg or {}).get("spill_dir", "") or "").strip()
    if not spill:
        spill = str(getattr(req, "spill_dir", "") or "").strip()
    if spill and not path_has_unsafe_chars(spill) and engine_supports("spill_dir"):
        cmd += ["--spill-dir", spill]

    # Plato Keys 校准模型：auto 时从所有模型目录的 plato_keys/ 自动挑一个可用校准模型；
    # 指定文件名/绝对路径时按所有模型目录解析，存在才注入。
    pk = str(getattr(req, "plato_key", "") or "").strip()
    if pk.lower() == "auto":
        pk = ""
        # Plato Key 的 source hidden dim 与文本编码器绑定：2B 校准文件 (2048)
        # 注入 32B 编码器 (5120) 会直接报 "PlatoKey source hidden dim 2048 != encoder hidden dim 5120"。
        # 仅当本次选用小型文本编码器（2B/4B）时才自动匹配，32B 一律不注入。
        te_auto = str(getattr(req, "text_encoder", "") or "").strip().lower()
        if re.search(r"(?<![0-9])(?:2b|4b)(?![0-9])", te_auto):
            for raw in ((cfg or {}).get("model_dirs") or [(cfg or {}).get("models_dir", "")]):
                d = Path(str(raw or "").strip().strip('"')) / "plato_keys"
                if not d.is_dir():
                    continue
                found = sorted(p for p in d.glob("*.safetensors") if p.is_file() and p.stat().st_size > 1024)
                if found:
                    pk = str(found[0])
                    break
    if pk and cfg and not Path(pk).is_file():
        pk = abs_model_path(pk, cfg, "plato_keys")
    if pk and Path(pk).is_file() and engine_supports("plato_key"):
        cmd += ["--plato-key", pk]

    # 链式放大：别名解析为已安装模型；缺模型时 helper 记 hard error 并返回空串，不注入。
    up = str(getattr(req, "upscaler", "") or "").strip()
    ui = str(getattr(req, "upscaler_input", "") or "").strip()
    if up and up.lower() != "off" and engine_supports("upscaler"):
        resolved = resolve_chain_upscaler_spec(up, cfg, doc, conflicts)
        if resolved:
            if ui and Path(ui).is_file():
                cmd += ["-i", ui]
            cmd += ["--upscaler", resolved]

    # 音频片段锁：tela 语法是 --audio <path>:<start>-<end>，需改写 cmd 中已有的
    # --audio 值；forced/generate/none 是关键字，不能带片段。老引擎不注入。
    if with_audio_slice and engine_supports("audio_slice"):
        sl = str(getattr(req, "audio_slice", "") or "").strip()
        if re.fullmatch(r"\d+(?:\.\d+)?-\d+(?:\.\d+)?", sl):
            for i in range(len(cmd) - 1):
                if cmd[i] == "--audio" and Path(cmd[i + 1]).is_file():
                    cmd[i + 1] = f"{cmd[i + 1]}:{sl}"
                    break

    # ===== tela 0.5.20 新增能力 =====
    # Spark 注意力重分块复用：显式 on/off 才注入，auto 跟随引擎默认。
    srr = str(getattr(req, "spark_reblock_reuse", "auto") or "auto").strip().lower()
    if srr in ("on", "off") and engine_supports("spark_reblock_reuse"):
        cmd += ["--spark-reblock-reuse", srr]

    # Steering vectors（dial）：training-free 引导向量，可重复，需模型 supports_dials。
    # 值为 none/空 不注入；文件不存在时用裸名（引擎在 dials/ 与 loras/dials/ 搜索）。
    dials = getattr(req, "dials", None)
    if dials and engine_supports("dial"):
        for d in dials[:4] if isinstance(dials, list) else []:
            if not isinstance(d, dict):
                continue
            nm = str(d.get("name", "") or "").strip()
            if not nm or nm.lower() in ("none", "off"):
                continue
            # Dial 向量可能放在任意附加目录；裸名先解析成绝对路径，找不到则保留裸名。
            nm = abs_model_path(nm, cfg or {}, "dials", "loras")
            st = d.get("strength", None)
            hold = bool(d.get("hold", False))
            spec = nm
            if st is not None:
                try:
                    spec += f":{float(st):.2f}"
                except (TypeError, ValueError):
                    pass
                if hold:
                    spec += ":hold"
            elif hold:
                spec += ":1.00:hold"
            cmd += ["--dial", spec]

    # ControlNet（0.5.20）：需 --control 引导媒体；引擎对 canvas/mask/facefix/窗口等
    # 组合会 upfront 拒绝，这里按已知不兼容项记 conflict 并跳过，避免下发必失败的命令。
    cn = str(getattr(req, "controlnet", "") or "").strip()
    ctrl = str(getattr(req, "control_image", "") or "").strip()
    if cn and cn.lower() not in ("off", "none") and engine_supports("controlnet"):
        blocker = None
        if not ctrl or not Path(ctrl).is_file():
            blocker = "ControlNet 需要有效的 --control 引导图/视频（深度、姿态或 Canny）。"
        elif str(getattr(req, "canvas", "") or "").strip():
            blocker = "ControlNet 不支持与画布/局部重绘（--canvas）同时使用。"
        elif str(getattr(req, "mask", "") or "").strip():
            blocker = "ControlNet 不支持与遮罩（--mask）同时使用。"
        elif bool(getattr(req, "facefix", False)):
            blocker = "ControlNet 不支持 facefix。"
        if blocker:
            if conflicts is not None:
                conflicts.append({"field": "controlnet", "severity": "error", "hard": True, "message": blocker})
        else:
            # ControlNet 模型可能在任意附加目录；裸名先解析绝对路径，找不到则保留裸名。
            cn_path = abs_model_path(cn, cfg or {}, "model_patches", "diffusion_models", "controlnet", "vae")
            spec = cn_path
            try:
                cst = float(getattr(req, "controlnet_strength", 1.0) or 1.0)
                spec += f":{cst:.2f}"
                cstart = getattr(req, "controlnet_start", None)
                cend = getattr(req, "controlnet_end", None)
                if cstart is not None or cend is not None:
                    spec += f":{float(cstart or 0.0):.2f}:{float(cend if cend is not None else 1.0):.2f}"
            except (TypeError, ValueError):
                pass
            cmd += ["--controlnet", spec, "--control", ctrl]

    # ===== tela 0.5.21/0.5.22 新增能力 =====
    # 全部遵循「字段存在且合法 + 引擎能力探测通过」才注入，旧请求体/老引擎零影响。
    # guidance：可组合引导（linear/zero-star/apg/tcfg/norm=...）。
    guidance = str(getattr(req, "guidance", "") or "").strip()
    if guidance and guidance.lower() != "off" and engine_supports("guidance"):
        cmd += ["--guidance", guidance]
    # slg：skip-layer guidance（blocks[:scale=...][:range=...][:rescale=...]）。
    slg = str(getattr(req, "slg", "") or "").strip()
    if slg and slg.lower() != "off" and engine_supports("slg"):
        cmd += ["--slg", slg]
    # refiner residency：显存紧张时把文本 refiner 放主机内存（约 1.5GiB RAM）。
    rr = str(getattr(req, "refiner_residency", "") or "").strip().lower()
    if rr in ("auto", "host") and engine_supports("refiner_residency"):
        cmd += ["--refiner-residency", rr]
    # metadata：输出元数据嵌入方式。
    md = str(getattr(req, "metadata", "") or "").strip().lower()
    if md in ("embed", "sidecar", "none") and engine_supports("metadata"):
        cmd += ["--metadata", md]
    # offline：禁止引擎联网下载模型 URL。
    if bool(getattr(req, "offline", False)) and engine_supports("offline"):
        cmd += ["--offline"]

    # ===== tela 0.5.24 新增能力 =====
    # video-codec / video-preset：NVENC 硬件编码走 --video-codec h264_nvenc。
    # 20 系 sm75 老 fork 无此 flag，engine_supports("video_codec") 为 False 时自动跳过。
    # auto 表示跟随引擎默认（0.5.24 默认 libx264），不显式下发。
    vc = str(getattr(req, "video_codec", "auto") or "auto").strip().lower()
    if vc in ("libx264", "h264_nvenc") and engine_supports("video_codec"):
        cmd += ["--video-codec", vc]
        vp = str(getattr(req, "video_preset", "") or "").strip()
        if vp and re.fullmatch(r"[a-z0-9_-]{1,24}", vp):
            cmd += ["--video-preset", vp]

    # spectral：独占提速（off/on/speed）。与 window 分段/guidance/slg/controlnet/canvas/mask/
    # extend/dub/facefix/keyframe-until/denoise<1 互斥。这里做后端兜底自检：命中的互斥项记
    # error conflict 并跳过注入，避免下发引擎必然拒绝的命令；前端另有同样的橙色高亮提示。
    sp = str(getattr(req, "spectral", "off") or "off").strip().lower()
    if sp in ("on", "speed") and engine_supports("spectral"):
        blockers: list[str] = []
        if str(getattr(req, "window_mode", "auto") or "auto") != "off" and int(getattr(req, "window_frames", 0) or 0) > 0 and getattr(req, "window_frames", 0) != 141:
            blockers.append("长视频分段（window）")
        if str(getattr(req, "guidance", "") or "").strip().lower() not in ("", "off"):
            blockers.append("可组合引导 guidance")
        if str(getattr(req, "slg", "") or "").strip().lower() not in ("", "off"):
            blockers.append("跳层引导 slg")
        if str(getattr(req, "controlnet", "") or "").strip().lower() not in ("", "off", "none"):
            blockers.append("ControlNet")
        if str(getattr(req, "canvas", "") or "").strip() or str(getattr(req, "mask", "") or "").strip():
            blockers.append("画布/遮罩重绘")
        if str(getattr(req, "extend", "") or "").strip():
            blockers.append("视频续写 extend")
        if str(getattr(req, "dub", "") or "").strip():
            blockers.append("视频配音 dub")
        if bool(getattr(req, "facefix", False)):
            blockers.append("面部修复 facefix")
        if blockers:
            if conflicts is not None:
                conflicts.append({
                    "field": "spectral", "severity": "error", "hard": True,
                    "message": f"Spectral 提速与以下能力互斥：{'、'.join(blockers)}。请关闭后再开启 Spectral，或改用 TeaCache/liteca 提速。",
                })
        else:
            spec = sp
            d = getattr(req, "spectral_delta", None)
            ms = getattr(req, "spectral_min_scale", None)
            if d is not None and 0 < float(d) <= 1 and ms is not None and 0 < float(ms) <= 1:
                spec = f"{sp}:{float(d):g}:{float(ms):g}"
            elif d is not None and 0 < float(d) <= 1:
                spec = f"{sp}:{float(d):g}"
            cmd += ["--spectral", spec]

    # ===== tela 0.6.0 新增参数 =====
    # 1) --extend 续写锚点：<path>[:<frames>][:at=<idx>][:head|:tail][:no-audio][:soft]
    #    路径可为已有视频，或 tela 无损潜变量 .safetensors（跳过 VAE 编码，无损接续）。
    #    前向续写(before)=取素材开头 N 帧冻结到新视频结尾(:at=-N:head)；
    #    后向续写(after)=取素材结尾 N 帧冻结到新视频开头(:at=0:tail)。
    ex_raw = str(getattr(req, "extend", "") or "").strip().strip('"')
    if ex_raw and ex_raw.lower() not in ("off", "none") and engine_supports("extend"):
        ex_path = Path(ex_raw)
        if not ex_path.is_absolute():
            cand = (OUTPUT_DIR / ex_raw).resolve()
            if cand.is_file():
                ex_path = cand
        ex_ok = ex_path.is_file() and ex_path.suffix.lower() in (".mp4", ".mov", ".mkv", ".webm", ".gif", ".webp", ".safetensors")
        if not ex_ok:
            if conflicts is not None:
                conflicts.append({
                    "id": "extend_file_missing", "field": "extend", "severity": "error", "hard": True,
                    "message": "续写锚点文件不存在或格式不支持（请选择已有视频文件或 .safetensors 潜变量文件）。",
                })
        else:
            ex_spec = str(ex_path).replace("\\", "/")
            try:
                ex_frames = max(0, int(getattr(req, "extend_frames", 0) or 0))
            except (TypeError, ValueError):
                ex_frames = 0
            direction = str(getattr(req, "extend_direction", "after") or "after").strip().lower()
            if direction not in ("before", "after"):
                direction = "after"
            ex_at_raw = getattr(req, "extend_at", None)
            try:
                ex_at = int(ex_at_raw) if ex_at_raw is not None else -1
            except (TypeError, ValueError):
                ex_at = -1
            ex_dir = str(getattr(req, "extend_dir", "") or "").strip().lower()
            if ex_dir not in ("head", "tail"):
                ex_dir = ""
            # 新 UI 只给方向和帧数；显式 at/dir 留给 API 直调兼容，避免前端写死引擎参数。
            if ex_dir == "" and ex_at == -1:
                if direction == "before":
                    ex_dir, ex_at = "head", (-ex_frames if ex_frames > 0 else -39)
                else:
                    ex_dir, ex_at = "tail", 0
            if ex_frames > 0:
                ex_spec += f":{ex_frames}"
            if ex_at != -1:
                ex_spec += f":at={ex_at}"
            # :head/:tail 属于 --extend 同一套语法，按 extend 能力放行（sm75/探测兜底时
            # extend_latent 可能为 False，若按它门禁会让方向与帧数下拉静默失效）。
            if ex_dir in ("head", "tail") and engine_supports("extend"):
                ex_spec += f":{ex_dir}"
            # 音画对齐：引擎要求续写音画锁在 39+51k 帧长、起点被 51 整除；不满足时自动补
            # :no-audio 做纯画面过渡，避免 22 帧等档位与 --audio forced 撞车。
            total_frames = 0
            for i, tok in enumerate(cmd):
                if tok == "--frames" and i + 1 < len(cmd):
                    try:
                        total_frames = int(cmd[i + 1])
                    except (TypeError, ValueError):
                        total_frames = 0
                    break
            start = ex_at if ex_at >= 0 else (total_frames + ex_at)
            av_ok = (ex_frames > 0 and total_frames > 0 and start >= 0
                     and start + ex_frames <= total_frames
                     and (ex_frames - 39) % 51 == 0 and start % 51 == 0)
            if bool(getattr(req, "extend_no_audio", False)) or (ex_frames > 0 and not av_ok):
                ex_spec += ":no-audio"
            if bool(getattr(req, "extend_soft", False)) and engine_supports("extend_latent") and not segmented:
                ex_spec += ":soft"
            cmd += ["--extend", ex_spec]

    # 2) --prefix-noise-aug <0..0.5>：冻结前缀（extend / window-blend pin|warmup）加噪增强。
    #    与 dub / canvas / mask / facefix 互斥（引擎直接拒绝）。
    pna = getattr(req, "prefix_noise_aug", None)
    if pna is not None and engine_supports("prefix_noise_aug"):
        try:
            pna_f = float(pna)
        except (TypeError, ValueError):
            pna_f = 0.0
        if 0 < pna_f <= 0.5:
            pna_block = []
            if str(getattr(req, "dub", "") or "").strip():
                pna_block.append("配音 dub")
            if str(getattr(req, "canvas", "") or "").strip() or str(getattr(req, "mask", "") or "").strip():
                pna_block.append("画布/遮罩")
            if bool(getattr(req, "facefix", False)):
                pna_block.append("facefix")
            if pna_block:
                if conflicts is not None:
                    conflicts.append({
                        "id": "prefix_noise_aug_mutex", "field": "prefix_noise_aug", "severity": "error", "hard": True,
                        "message": f"冻结前缀加噪增强与以下能力互斥：{'、'.join(pna_block)}。",
                    })
            else:
                cmd += ["--prefix-noise-aug", f"{pna_f:g}"]

    # 3) --gpu-limit <10..100[%]|off|auto>：显存占用量百分比上限（不是 --vram-budget 的 GB 预算）。
    gl = str(getattr(req, "gpu_limit", "") or "").strip().lower()
    if gl and engine_supports("gpu_limit"):
        gl_ok = gl in ("off", "auto") or bool(re.fullmatch(r"\d{1,3}%?", gl) and 10 <= int(gl.rstrip("%")) <= 100)
        if gl_ok:
            cmd += ["--gpu-limit", gl]
        elif conflicts is not None:
            conflicts.append({
                "id": "gpu_limit_invalid", "field": "gpu_limit", "severity": "warn", "hard": False,
                "message": "显存占用量上限格式无效（应为 10–100 的百分比、off 或 auto），已忽略该项。",
            })

    # 4) --qkv-chunk auto|off|N：覆盖默认的 auto 分块策略。
    qc = str(getattr(req, "qkv_chunk", "") or "").strip().lower()
    if qc and engine_supports("qkv_chunk") and re.fullmatch(r"auto|off|\d{1,3}", qc):
        if "--qkv-chunk" in cmd:
            qi = cmd.index("--qkv-chunk")
            if qi + 1 < len(cmd):
                cmd[qi + 1] = qc
            else:
                cmd.append(qc)
        else:
            cmd += ["--qkv-chunk", qc]

    # 5) --preload-codecs on|off：把文本编码器/VAE 预载常驻 host RAM（内存不足时引擎自动降级）。
    plc = str(getattr(req, "preload_codecs", "") or "").strip().lower()
    if plc in ("on", "off") and engine_supports("preload_codecs"):
        cmd += ["--preload-codecs", plc]

    # 6) --strict-fastpath on|off：快路径静默回退时直接报错退出（调试/性能审计用）。
    sfp = str(getattr(req, "strict_fastpath", "") or "").strip().lower()
    if sfp in ("on", "off") and engine_supports("strict_fastpath"):
        cmd += ["--strict-fastpath", sfp]

    # 7) --save-request <path.safetensors>：导出可复现请求文件；相对路径落到 cache/requests/。
    srq = str(getattr(req, "save_request", "") or "").strip().strip('"')
    if srq and engine_supports("save_request") and not path_has_unsafe_chars(srq):
        sp = Path(srq)
        if not sp.is_absolute():
            sp = CACHE_DIR / "requests" / sp.name
        if sp.suffix.lower() != ".safetensors":
            sp = sp.with_suffix(".safetensors")
        cmd += ["--save-request", str(sp)]
    return cmd


# ===== 0.5.24 Latent 两段放大（SelfLift 二采 / TaoMate latent 精修）=====
# 官方 docs/cli.md 10e：这是生成时 two-stage，不是末端像素超分。
#   split : --size <一采WxH> --latent-upscaler <model>:<S1>+<S2>:size=<二采WxH>
#           要求 --steps = S1+S2，且与 --window-frames>0 / denoise<1 / dwd / remake / audio 区间互斥。
#   refine: --latent-upscaler <taomate>:denoise=<d>:steps=<1|2>（TaoMate RefVSR，配合 --canvas）
#   upscale: --latent-upscaler <model>:x<scale>（单次 latent 抬升，可走 window）
_LATENT_UPSCALER_DEFAULT = {
    "split": "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
    "refine": "upsampler.safetensors",
    "upscale": "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
}
# 自动模式下按此顺序探测本机已安装文件（兼容官方 _conv_v1 名与 ComfyUI 社区不带 _conv_v1 的命名）。
_LATENT_UPSCALER_AUTO_CANDIDATES = {
    "split": [
        "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
        "minimax_h3_latent_upscaler_3d_bf16.safetensors",
        "minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors",
        "minimax_h3_latent_upscaler_3d_fp16.safetensors",
        "minimax_h3_latent_upscaler_3d_fp16_V2.safetensors",
        "h3_upscaler_sharpness_2000steps_v0.1_fp32.safetensors",
        "minimax_h3_latent_upscaler_2d_conv_v1_bf16.safetensors",
        "minimax_h3_latent_upscaler_2d_bf16.safetensors",
    ],
    "upscale": [
        "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
        "minimax_h3_latent_upscaler_3d_bf16.safetensors",
        "minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors",
        "minimax_h3_latent_upscaler_3d_fp16.safetensors",
        "minimax_h3_latent_upscaler_3d_fp16_V2.safetensors",
        "h3_upscaler_sharpness_2000steps_v0.1_fp32.safetensors",
    ],
    "refine": ["upsampler.safetensors", "taomate_refvsr_upsampler.safetensors"],
}


def _latent_lift_size(canvas_wh: str, scale: float) -> str:
    """画布尺寸（=一采）× 倍数 → 32 对齐的二采尺寸。四舍五入用 floor(x+0.5)，避开 Python 银行家舍入。"""
    try:
        w, h = [int(x) for x in str(canvas_wh).lower().replace("*", "x").split("x")]
        s = float(scale)
        if w <= 0 or h <= 0 or s <= 1:
            return ""
        lw = max(64, int(math.floor(w * s / 32 + 0.5)) * 32)
        lh = max(64, int(math.floor(h * s / 32 + 0.5)) * 32)
        return f"{lw}x{lh}"
    except (ValueError, TypeError, IndexError):
        return ""


def resolve_latent_upscale_spec(req: Any, cfg: dict[str, Any], doc: dict[str, Any], conflicts: list[dict[str, Any]], *, canvas_size: str = "") -> tuple[str, str]:
    """返回 (latent_upscaler spec, 二采最终尺寸 WxH)。

    画布尺寸即一采（--size 不再改写）；二采尺寸优先用前端三联动算好的 latent_lift_size，
    否则由画布×倍数自动算（32 对齐）。只做解析与冲突自检，不改 cmd。
    """
    mode = str(getattr(req, "latent_mode", "") or "").strip().lower()
    if mode in ("", "off", "none"):
        return "", ""
    tela_ver = str(doc.get("tela_version") or "")
    if not engine_supports("latent_upscaler"):
        _add_conflict(conflicts, cid="latent_requires_0524", layer="L1", severity="error", hard=True,
                      message=f"Latent 两段放大（--latent-upscaler）需 tela 0.5.24+，当前引擎 {tela_ver or '未知'} 不支持。")
        return "", ""

    raw_model = str(getattr(req, "latent_model", "") or "").strip()
    model = raw_model or _LATENT_UPSCALER_DEFAULT.get(mode, "")
    if not model:
        _add_conflict(conflicts, cid="latent_model_empty", layer="L1", severity="error", hard=True,
                      message="Latent 放大未指定模型，请在模型管理下载 SelfLift / TaoMate 上采样器后重试。")
        return "", ""
    # 自动模式（未手选）：按候选顺序探测本机已安装文件，兼容官方 _conv_v1 与社区不带 _conv_v1 的命名；
    # 全部缺装时保留默认裸名，并记一条硬错误提示去下载（不会白跑一趟生成）。
    mpath = ""
    if not raw_model:
        for cand in _LATENT_UPSCALER_AUTO_CANDIDATES.get(mode, []):
            probed = abs_model_path(cand, cfg, "latent_upscale_models", "diffusion_models", "upscale_models")
            if str(probed) != cand and Path(probed).is_file():
                mpath = probed
                model = cand
                break
        if not mpath:
            _add_conflict(conflicts, cid="latent_model_missing", layer="L1", severity="error", hard=True,
                          message=f"本机未检测到 Latent 上采样器模型（已查找 latent_upscale_models/ 下 SelfLift / TaoMate 各命名）。请到「模型管理 → Latent 放大（二采）」下载后重试，或在参数里手选已装模型。")
    else:
        # 手选模式：先解析路径；解析不到（仍是裸名且本机无此文件）也记硬错误，避免引擎报找不到模型。
        mpath = abs_model_path(model, cfg, "latent_upscale_models", "diffusion_models", "upscale_models")
        if str(mpath) == model and not Path(model).is_file():
            _add_conflict(conflicts, cid="latent_model_missing", layer="L1", severity="error", hard=True,
                          message=f"所选 Latent 上采样器「{model}」在本机未找到，请到「模型管理 → Latent 放大（二采）」下载后重试。")
    spec_base = str(mpath).replace("\\", "/")

    lift_size = str(getattr(req, "latent_lift_size", "") or "").strip().lower().replace("*", "x")
    try:
        scale = float(getattr(req, "latent_scale", 2.0) or 2.0)
    except (TypeError, ValueError):
        scale = 2.0

    # 画布尺寸即一采；二采尺寸优先前端三联动算好的，否则由画布×倍数自动算（32 对齐）。
    # 手算兜底只保留两位小数以内的倍数语义，避免 1.45×736 之类出现非 32 对齐。
    if not lift_size and canvas_size:
        lift_size = _latent_lift_size(canvas_size, scale)
    if lift_size:
        # 前端三联动已保证 32 对齐；这里再做一次强制对齐兜底（API 直调场景）。
        try:
            _lw, _lh = [int(x) for x in lift_size.split("x")]
            if _lw > 0 and _lh > 0:
                lift_size = f"{max(64, int(math.floor(_lw / 32 + 0.5)) * 32)}x{max(64, int(math.floor(_lh / 32 + 0.5)) * 32)}"
        except (ValueError, TypeError, IndexError):
            pass

    if mode == "split":
        try:
            s1 = max(1, int(getattr(req, "latent_s1", 6) or 6))
            s2 = max(1, int(getattr(req, "latent_s2", 2) or 2))
        except (TypeError, ValueError):
            s1, s2 = 6, 2
        mods = [f"{s1}+{s2}"]
        if lift_size:
            mods.append(f"size={lift_size}")
        elif scale > 1:
            mods.append(f"x{scale:g}")
        sigma = str(getattr(req, "latent_split_sigma", "") or "").strip()
        if sigma:
            mods.append(f"split={sigma}")
        spec = spec_base + "".join(f":{m}" for m in mods)
        return spec, lift_size

    if mode == "refine":
        mods: list[str] = []
        dn = getattr(req, "latent_denoise", None)
        if dn is not None:
            try:
                mods.append(f"denoise={float(dn):g}")
            except (TypeError, ValueError):
                pass
        try:
            st = int(getattr(req, "latent_refine_steps", 2) or 2)
        except (TypeError, ValueError):
            st = 2
        if st in (1, 2) and st != 2:
            mods.append(f"steps={st}")
        if scale > 1 and abs(scale - 2.0) > 1e-6:
            mods.append(f"x{scale:g}")
        elif scale > 1 and not mods:
            mods.append(f"x{scale:g}")
        spec = spec_base + ("".join(f":{m}" for m in mods) if mods else ":x2")
        return spec, ""

    # upscale：单次 latent 抬升（可走 window）
    spec = spec_base + f":x{scale:g}"
    return spec, ""


def apply_video_latent_two_stage(
    cmd: list[str],
    req: Any,
    cfg: dict[str, Any],
    doc: dict[str, Any],
    conflicts: list[dict[str, Any]],
    *,
    target_size: str,
    use_window: bool,
) -> dict[str, Any]:
    """把 latent 两段放大落到视频生成命令：改 --size 为一采、注入 --latent-upscaler、处理互斥。

    返回供 effective 展示的信息（mode/spec/low_size/lift_size/split_steps）。
    """
    info: dict[str, Any] = {"mode": "off", "spec": "", "first_size": target_size, "lift_size": "", "split_steps": ""}
    # 画布尺寸即一采：--size 保持 target_size 不改写；二采尺寸由 resolve 按画布×倍数算好写进 spec。
    spec, lift_size = resolve_latent_upscale_spec(req, cfg, doc, conflicts, canvas_size=target_size)
    if not spec:
        return info
    mode = str(getattr(req, "latent_mode", "") or "").strip().lower()

    # split 模式互斥自检：官方明确 window / denoise<1 / dwd / remake / audio 区间 / stop-resume 不能同用。
    if mode == "split":
        blockers: list[str] = []
        if use_window:
            blockers.append("长视频分段 window")
        try:
            dn = getattr(req, "denoise", None)
            if dn is not None and float(dn) < 1.0:
                blockers.append("重绘去噪 denoise<1")
        except (TypeError, ValueError):
            pass
        if str(getattr(req, "dwd_adapter", "") or "").strip().lower() not in ("", "off", "none", "auto_pih3") or bool(getattr(req, "has_dwd", False)):
            blockers.append("DWD 适配器")
        if str(getattr(req, "remake", "") or "").strip() or bool(getattr(req, "remake_mode", "")):
            blockers.append("Viggle 重绘 remake")
        if re.search(r":\d+(?:\.\d+)?-\d+(?:\.\d+)?$", str(getattr(req, "audio_slice", "") or "").strip()):
            blockers.append("音频片段锁 audio START-END")
        if blockers:
            _add_conflict(conflicts, cid="latent_split_mutex", layer="L1", severity="error", hard=True,
                          message=f"Latent 二采（split）与以下能力互斥：{'、'.join(blockers)}。请关闭后再开启二采，或改用「精修 / 纯放大」模式。")
            return info
        # 官方要求 --steps = S1+S2。若用户填了总步数且不等于 S1+S2，记硬错误避免引擎 phase 报错。
        try:
            s1 = max(1, int(getattr(req, "latent_s1", 6) or 6))
            s2 = max(1, int(getattr(req, "latent_s2", 2) or 2))
        except (TypeError, ValueError):
            s1, s2 = 6, 2
        info["split_steps"] = f"{s1}+{s2}"
        req_steps = int(getattr(req, "steps", 0) or 0)
        if req_steps and req_steps != s1 + s2:
            _add_conflict(conflicts, cid="latent_steps_mismatch", layer="L1", severity="error", hard=True,
                          message=f"Latent 二采要求总步数 = 一采步数 + 二采步数 = {s1}+{s2}={s1+s2}，当前总步数为 {req_steps}。请把采样步数设为 {s1+s2}，或调整 S1/S2。",
                          fix_label=f"设为 {s1+s2} 步", fix_patch={"steps": s1 + s2})
        # 画布 --size 即一采，不再改写；二采尺寸由 resolve(spec) 按画布×倍数算好。
        info["lift_size"] = lift_size
    else:
        # refine/upscale：保持画布 --size，仅追加 latent-upscaler；倍率按画布展示预期二采尺寸。
        if not lift_size:
            try:
                _w, _h = [int(x) for x in target_size.lower().replace("*", "x").split("x")]
                _s = float(getattr(req, "latent_scale", 2.0) or 2.0)
                lift_size = _latent_lift_size(target_size, _s)
            except (ValueError, TypeError, IndexError):
                lift_size = ""
        info["lift_size"] = lift_size

    cmd += ["--latent-upscaler", spec]
    info["mode"] = mode
    info["spec"] = spec
    return info


def select_quant_and_lora_flags(
    checkpoint: str,
    lora_file: str,
    vram_total_gb: float,
    vram_policy: str,
    *,
    gpu_cc: int = 0,
    dit_quant: str = "auto",
    attn_quant: str = "auto",
    vae_enc_quant: str = "auto",
    vae_dec_quant: str = "auto",
    cuda_graph: str = "auto",
    ref_vlm_drop: str = "auto",
    ref_cache: str = "off",
    remake_mode: str = "",  # "" | "viggle_swap" | "viggle_edit"
    pins_csv: str = "",
    keyframe_until: float = 0.9,
    lora_strength: float = 1.0,
    lora_mode: str = "auto",
    lora_sigma: str = "",
    lora_blocks: str = "",
    lora2_file: str = "",
    lora2_strength: float = 1.0,
    dwd_adapter: str = "",
    steps: int = 0,
    sampler: str = "auto",
    cfg: float = 1.0,
    shift: str = "",
    knots: str = "",
    spark_mode: str = "auto",
    spark_tau: float | None = None,
    spark_warmup: float | None = None,
    spark_min_rows: int | None = None,
    spark_topk: float | None = None,
    step_cache: str = "off",
    step_cache_thresh: float | None = None,
    text_encoder: str = "",
    is_video: bool = True,
    explicit_vram_budget: str = "",
    vram_budget_off: bool = False,
) -> list[str]:
    """Compiles verified Tela v0.4.x CLI flags (never emits deprecated v0.3 flags)."""
    flags: list[str] = []
    ckpt_low = checkpoint.lower()
    is_nvfp4 = "nvfp4" in ckpt_low
    is_int4 = "int4" in ckpt_low
    is_bf16 = "bf16" in ckpt_low
    is_lowbit = is_nvfp4 or is_int4

    # 1. DiT quantization (strict v0.4.x vocabulary: nvfp4|nvfp4a8|w4a8|int8|bf16)
    dq = (dit_quant or "auto").strip().lower()
    if dq in ("", "auto"):
        if is_nvfp4:
            dq = "nvfp4"
        elif is_int4:
            dq = "w4a8"
        elif is_bf16:
            dq = "bf16"
        else:
            dq = "int8"
    elif dq == "int4":
        dq = "w4a8"
    elif dq == "w4a4" and gpu_cc >= 90:
        dq = "nvfp4" if is_nvfp4 and gpu_cc >= 120 else "w4a8"
    flags += ["--quant", f"dit={dq}"]

    # 2. Video VAE quantization (v0.4.21: vae-video-enc=int8|fp16, vae-video-dec=int8|int8:bf16|int4 [no int4 on sm_90+])
    veq = (vae_enc_quant or "auto").strip().lower()
    if veq == "fp16" or (veq == "auto" and vram_policy == "quality" and vram_total_gb >= 20.0):
        flags += ["--quant", "vae-video-enc=fp16"]
    elif veq == "int8":
        flags += ["--quant", "vae-video-enc=int8"]

    vdq = (vae_dec_quant or "auto").strip().lower()
    # vae-video-dec=fp16 是 tela 0.5.22 新增的原生 FP16 视频 VAE 解码器，
    # 画质更好但更吃显存；仅引擎支持时下发，否则回退 int8:bf16。
    fp16_dec_ok = engine_supports("quant_w4a16") or tela_version_at_least(get_tela_version(), (0, 5, 22))
    if vdq == "fp16" and fp16_dec_ok:
        flags += ["--quant", "vae-video-dec=fp16"]
    elif vdq == "int8:bf16":
        flags += ["--quant", "vae-video-dec=int8:bf16"]
    elif vdq == "int4" and 0 < gpu_cc < 90:
        flags += ["--quant", "vae-video-dec=int4"]
    else:
        flags += ["--quant", "vae-video-dec=int8"]

    # 3. Attention, Text Encoder, CUDA Graph, Ref VLM Drop & DnA Ref Cache (v0.4.9–v0.4.21)
    aq = (attn_quant or "auto").strip().lower()
    if aq == "fp4" and (gpu_cc == 0 or gpu_cc >= 120):
        flags += ["--quant", "attn=fp4"]
    elif aq in ("fp8", "int8"):
        flags += ["--quant", f"attn={aq}"]

    cg = (cuda_graph or "auto").strip().lower()
    if cg in ("on", "off"):
        flags += ["--cuda-graph", cg]

    rvd = (ref_vlm_drop or "auto").strip().lower()
    if rvd in ("on", "off"):
        flags += ["--ref-vlm-drop", rvd]

    rc_val = (ref_cache or "off").strip().lower()
    is_remake = remake_mode in ("viggle_swap", "viggle_edit")
    if is_video and rc_val and rc_val != "off":
        if rc_val in ("auto", "dna") or rc_val.startswith("dna:"):
            if not (is_remake and pins_csv and float(keyframe_until or 0.0) > 0.0):
                flags += ["--ref-cache", rc_val]

    if is_remake:
        flags += ["--remake", "on"]
        if pins_csv:
            ku = max(0.0, min(1.0, float(keyframe_until if keyframe_until is not None else 0.9)))
            flags += ["--pins", pins_csv, "--keyframe-until", f"{ku:g}"]

    if text_encoder and text_encoder.strip() not in ("", "auto"):
        flags += ["--text-encoder", text_encoder.strip()]

    flags += compute_vram_budget_flags(
        vram_total_gb, vram_policy, explicit_budget=explicit_vram_budget, disabled=vram_budget_off
    )

    # 4. Spark sparse attention (must be explicit because --checkpoint skips presets/default.txt!)
    sm = (spark_mode or "auto").strip().lower()
    if is_video:
        if sm == "off":
            flags += ["--spark", "off"]
        elif sm == "on" or (sm == "auto" and (is_remake or vram_policy != "quality")):
            flags += ["--spark", "on"]
            if spark_tau is not None and float(spark_tau) > 0:
                flags += ["--spark-tau", f"{float(spark_tau):g}"]
            if spark_warmup is not None and 0.0 <= float(spark_warmup) <= 1.0:
                flags += ["--spark-warmup", f"{float(spark_warmup):g}"]
            if spark_min_rows is not None and int(spark_min_rows) > 0:
                flags += ["--spark-min-rows", str(int(spark_min_rows))]
            if spark_topk is not None and 0.0 < float(spark_topk) <= 1.0:
                flags += ["--spark-topk", f"{float(spark_topk):g}"]

    # 5. Step cache (TeaCache / Taylor / Reuse / LiteCa · 0.5.24)
    # liteca=模型无关的≥10步确定性ODE提速(1.7~1.8×)，零旋钮；reuse+taylor 为 0.5.24 新增组合档。
    sc = (step_cache or "off").strip().lower()
    if is_video and sc in ("tea", "taylor", "reuse", "reuse+tea", "reuse+taylor", "liteca"):
        flags += ["--step-cache", sc]
        # liteca 无可调阈值（引擎零旋钮），不下发 --step-cache-thresh。
        if sc != "liteca" and step_cache_thresh is not None and float(step_cache_thresh) > 0:
            flags += ["--step-cache-thresh", f"{float(step_cache_thresh):g}"]

    # 6. LoRAs & optional pi-H3 DWD adapter
    # DWD 是 4 步免解码直出、自带 DiT adapter，引擎级不与其它 LoRA 共存（会 overlay 冲突/崩坏）。
    # 🔴 优先级（用户约定）：自定义 Sigmas(knots) > 手动步数 > DWD > 自动步数。
    #   · 填了自定义 Sigmas：本次忽略 DWD 与步数框，但加速 LoRA 正常生效 → 引擎级只需 --knots + --lora。
    #   · 因此 sigma_active 时把 has_dwd 视为 False，既不下发 --dwd-adapter，也不再屏蔽 LoRA。
    # 无 sigma 时维持原逻辑：DWD 与 LoRA 互斥，保留 --lora none 覆盖任何隐式/默认 LoRA。
    # Viggle Remake 同样尊重用户显式选择的 LoRA（默认 none 保持官方 6 步配方不变）。
    valid_knots = validate_knots_csv(knots)
    sigma_active = bool(valid_knots)
    has_dwd = (not is_remake) and bool(dwd_adapter and dwd_adapter.strip().lower() not in ("", "none")) and not sigma_active
    flags += ["--lora", "none"]
    lora_low = (lora_file or "none").strip().lower()
    lora_fam = infer_lora_family(lora_file)
    if not has_dwd:
        if lora_file and lora_low not in ("none", ""):
            flags += ["--lora", _format_lora_spec(
                lora_file.strip(), lora_strength, lora_mode, is_lowbit,
                sigma_range=lora_sigma, blocks_spec=lora_blocks,
            )]
        if not is_remake and lora2_file and lora2_file.strip().lower() not in ("none", ""):
            flags += ["--lora", _format_lora_spec(lora2_file.strip(), lora2_strength, lora_mode, is_lowbit)]

    if has_dwd:
        flags += ["--dwd-adapter", dwd_adapter.strip()]

    # 7. Sampler, CFG, Shift, Knots / Steps
    _remake_default_sampling = (
        (not (sampler or "").strip() or (sampler or "").strip().lower() == "auto")
        and not int(steps or 0)
        and abs(float(cfg or 1.0) - 1.0) < 1e-6
        and not sigma_active
        and not (shift or "").strip()
    )
    if is_remake and _remake_default_sampling:
        # 默认走内置 6 步蒸馏曲线；用户显式指定采样参数时走通用分支，自由搭配测试。
        remake_knots = VIGGLE_EDIT_KNOTS if remake_mode == "viggle_edit" else VIGGLE_SWAP_KNOTS
        flags += ["--sampler", "euler", "--cfg", "1.0", "--knots", remake_knots]
        return flags
    samp = (sampler or "auto").strip().lower()
    if samp in ("", "auto"):
        if has_dwd or lora_fam == "dwd":
            samp = "piflow"
        elif lora_fam == "pika":
            samp = "lcm"
        elif lora_fam in ("lightx2v", "pika_8step"):
            samp = "euler"
        elif valid_knots:
            samp = "lcm" if "pika" in lora_low else "euler"
        elif "4step" in lora_low or "4_step" in lora_low:
            samp = "euler"
        elif lora_low == "none":
            samp = "" if "image" in ckpt_low else "euler"
        else:
            samp = ""

    if samp in ("lcm", "euler", "piflow"):
        flags += ["--sampler", samp]

    eff_cfg = float(cfg) if cfg is not None else 1.0
    if eff_cfg > 1.0:
        flags += ["--cfg", f"{eff_cfg:g}"]
    elif (samp == "euler" or lora_low == "none" or lora_fam in ("lightx2v", "pika", "pika_8step")
          or "4step" in lora_low or "4_step" in lora_low or has_dwd):
        flags += ["--cfg", "1.0"]

    eff_shift = (shift or "").strip()
    if not eff_shift and lora_fam == "lightx2v" and not valid_knots:
        eff_shift = "6/3"
    if eff_shift:
        flags += ["--shift", eff_shift]

    if valid_knots:
        flags += ["--knots", valid_knots]
    elif steps and int(steps) > 0:
        flags += ["--steps", str(int(steps))]
    else:
        if has_dwd or lora_fam == "dwd":
            flags += ["--steps", "4"]
        elif lora_fam == "pika":
            flags += ["--knots", PIKA_6STEP_KNOTS]
        elif lora_fam in ("lightx2v", "pika_8step"):
            flags += ["--steps", "8"]
        elif "4step" in lora_low or "4_step" in lora_low:
            # ref2v/fl2v turbo 4step 蒸馏 LoRA：文件名带 4step 即按 4 步下发，
            # 与 resolve_effective_sampler_steps 的预览推断保持一致，避免引擎回落默认 12 步。
            flags += ["--steps", "4"]
        elif lora_low == "none" and "image" not in ckpt_low:
            flags += ["--steps", "25"]

    return flags


def estimate_resident_weight_gb(precision: str, dit_quant: str = "auto") -> float:
    dq = (dit_quant or "auto").strip().lower()
    eff = precision if dq in ("", "auto") else ("int4" if dq in ("w4a8", "w4a4", "int4") else ("nvfp4" if dq.startswith("nvfp4") else dq))
    if eff == "bf16":
        return 42.0
    if eff == "int8":
        return 24.2
    if eff == "nvfp4":
        return 13.8
    return 12.8


def _format_vram_budget_gb(gb: float) -> str:
    """Formats a GiB budget into a valid Tela --vram-budget flag (e.g., 6gb, 4600mb, 24gb)."""
    val = max(4.0, float(gb))
    if abs(val - round(val)) < 0.05:
        return f"{int(round(val))}gb"
    mb = max(4096, int((val * 1024.0) // 100.0) * 100)
    return f"{mb}mb"


def compute_safe_vram_gb(vram_total_gb: float, vram_free_gb: float = 0.0) -> float:
    """Computes realistic safe VRAM ceiling after Windows desktop reserve & safety cushion."""
    if vram_total_gb <= 0:
        return 0.0
    if vram_total_gb >= 28.0:
        idle_desktop_reserve, safety_pad = 3.2, 0.8
    elif vram_total_gb >= 20.0:
        idle_desktop_reserve, safety_pad = 2.8, 0.8
    elif vram_total_gb >= 14.0:
        idle_desktop_reserve, safety_pad = 2.2, 0.8
    elif vram_total_gb >= 9.5:
        idle_desktop_reserve, safety_pad = 1.8, 0.6
    elif vram_total_gb > 7.0:
        idle_desktop_reserve, safety_pad = 1.2, 0.5
    else:
        idle_desktop_reserve, safety_pad = 1.1, 0.4
    idle_avail_gb = max(3.5, vram_total_gb - idle_desktop_reserve)
    if vram_free_gb > 0 and vram_free_gb >= vram_total_gb * 0.45:
        return round(max(3.5, min(idle_avail_gb, vram_free_gb) - safety_pad), 1)
    return round(max(3.5, idle_avail_gb - safety_pad), 1)


def compute_vram_budget_presets(vram_total_gb: float, vram_free_gb: float = 0.0) -> dict[str, Any]:
    """Computes real-hardware Low / Recommended / High block-streaming safety lines for any GPU (6GB~96GB)."""
    total = max(0.0, float(vram_total_gb or 0.0))
    safe = compute_safe_vram_gb(total, vram_free_gb)
    if total <= 0:
        return {
            "vram_total_gb": 0.0,
            "safe_vram_gb": 0.0,
            "low_gb": 6.0, "low_flag": "6gb",
            "recommended_gb": 12.0, "recommended_flag": "12gb",
            "high_gb": 16.0, "high_flag": "16gb",
            "min_custom_gb": 4.0,
            "max_custom_gb": 24.0,
        }

    if total <= 7.0:
        rec_gb = 4.5 if safe >= 4.4 else (4.2 if safe >= 4.1 else 4.0)
        low_gb = 4.0
        high_gb = round(min(total - 0.8, 5.0), 1)
    elif total <= 9.0:
        rec_gb = 6.0 if safe >= 5.9 else 5.0
        low_gb = 4.5
        high_gb = round(min(total - 1.2, 6.8), 1)
    elif total <= 11.0:
        rec_gb = float(max(6, min(8, int(math.floor(safe))))) if safe > 0 else 7.0
        low_gb = 5.5
        high_gb = round(min(total - 1.5, 8.5), 1)
    elif total <= 13.5:
        rec_gb = float(max(7, min(9, int(math.floor(safe))))) if safe > 0 else 9.0
        low_gb = 6.5
        high_gb = round(min(total - 1.5, 10.5), 1)
    elif total <= 17.5:
        rec_gb = float(max(10, min(12, int(math.floor(safe - 0.5))))) if safe > 0 else 12.0
        low_gb = 8.0
        high_gb = round(min(total - 2.0, 14.0), 1)
    elif total <= 27.5:
        rec_gb = float(max(12, min(int(math.floor(safe - 2.0)), int(math.floor(total - 6.0)))))
        low_gb = float(max(10, int(round(rec_gb * 0.67))))
        high_gb = float(max(rec_gb + 1.0, int(math.floor(total - 3.0))))
    else:
        rec_gb = float(max(16, min(int(math.floor(safe - 3.0)), int(math.floor(total - 7.0)))))
        low_gb = float(max(12, int(round(rec_gb * 0.75))))
        high_gb = float(max(rec_gb + 2.0, int(math.floor(total - 4.5))))

    low_gb = max(4.0, min(low_gb, rec_gb))
    high_gb = max(rec_gb, high_gb)
    max_custom_gb = round(max(high_gb, total - (0.5 if total <= 13.5 else 1.3)), 1)
    return {
        "vram_total_gb": round(total, 1),
        "safe_vram_gb": safe,
        "low_gb": round(low_gb, 1),
        "low_flag": _format_vram_budget_gb(low_gb),
        "recommended_gb": round(rec_gb, 1),
        "recommended_flag": _format_vram_budget_gb(rec_gb),
        "high_gb": round(high_gb, 1),
        "high_flag": _format_vram_budget_gb(high_gb),
        "min_custom_gb": 4.0,
        "max_custom_gb": max_custom_gb,
    }


def _compute_streaming_budget(
    vram_total_gb: float,
    safe_vram_gb: float,
    vram_policy: str,
    est_active_gb: float,
    *,
    vram_free_gb: float = 0.0,
    vram_budget_mode: str = "recommended",
    vram_budget_custom_gb: float = 0.0,
) -> tuple[str, float, bool, str]:
    """Computes adaptive block-streaming --vram-budget across ALL GPU tiers (6GB~96GB), honoring manual safety lines.
    Returns (budget_flag_str, budget_gb, anti_wddm_triggered, resolved_mode)."""
    presets = compute_vram_budget_presets(vram_total_gb, vram_free_gb)
    bmode = (vram_budget_mode or "recommended").strip().lower()
    if bmode not in ("off", "recommended", "low", "high", "custom"):
        bmode = "recommended"

    # "Not set": skip the safety line entirely and let the engine choose.
    if bmode == "off":
        return "", 0.0, False, "off"

    # Explicit user custom GB safety line (always enforced!)
    if bmode == "custom" and float(vram_budget_custom_gb or 0.0) >= 4.0:
        gb = float(vram_budget_custom_gb)
        if vram_total_gb > 0:
            gb = min(float(presets["max_custom_gb"]), max(4.0, round(gb, 1)))
        else:
            gb = max(4.0, round(gb, 1))
        return _format_vram_budget_gb(gb), gb, False, "custom"

    # Explicit "low" conservative safety line (always enforced to reserve headroom for desktop/multitasking)
    if bmode == "low":
        return presets["low_flag"], float(presets["low_gb"]), False, "low"

    # Explicit low_vram policy
    if vram_policy == "low_vram":
        if 0 < vram_total_gb <= 7.0:
            return "4600mb", 4.5, False, "low"
        return "6gb", 6.0, False, "low"

    if vram_total_gb <= 0:
        return "", 0.0, False, bmode

    # Explicit "high" aggressive safety line (pushes closer to physical VRAM ceiling for max resident blocks)
    if bmode == "high":
        hi_gb = float(presets["high_gb"])
        if vram_total_gb <= 13.5:
            return presets["high_flag"], hi_gb, False, "high"
        if est_active_gb > hi_gb:
            return presets["high_flag"], hi_gb, True, "high"
        return "", 0.0, False, "high"

    # Default "recommended" safety line
    rec_gb = float(presets["recommended_gb"])
    if vram_total_gb <= 13.5:
        return presets["recommended_flag"], rec_gb, False, "recommended"
    if safe_vram_gb <= 0 or est_active_gb > safe_vram_gb:
        return presets["recommended_flag"], rec_gb, True, "recommended"
    return "", 0.0, False, "recommended"


def evaluate_vram_and_window(
    *,
    vram_total_gb: float,
    vram_free_gb: float,
    commit_avail_gb: float,
    ckpt_precision: str,
    dit_quant: str,
    ram_total_gb: float = 0.0,
    ram_avail_gb: float = 0.0,
    width: int,
    height: int,
    frames: int,
    is_image: bool,
    is_swap: bool,
    has_video_ref: bool,
    ref_img_count: int,
    cfg: float,
    spark_off: bool,
    spark_warmup: float | None,
    has_dwd: bool,
    window_mode: str,
    window_frames: int,
    window_overlap: int | None,
    vram_policy: str,
    te_file: str = "",
    prompt_beats: int = 1,
    vram_budget_mode: str = "recommended",
    vram_budget_custom_gb: float = 0.0,
) -> dict[str, Any]:
    """L4 + L5 real-VRAM planner: single-pass by default across 6GB~96GB GPUs using adaptive 50-block streaming
    (--vram-budget + --qkv-chunk auto + --preload-codecs off on <=13.5GB); supports manual Low/Recommended/High/Custom
    safety lines. Context windowing for video generation ONLY activates via explicit '||' prompt beats or manual mode."""
    mp_val = (max(256, width) * max(256, height)) / 1_000_000.0
    dur = max(0.5, frames / 24.0) if not is_image else 1.0
    resident_wt_gb = estimate_resident_weight_gb(ckpt_precision, dit_quant)
    n_beats = max(1, int(prompt_beats or 1))

    safe_vram_gb = compute_safe_vram_gb(vram_total_gb, vram_free_gb)

    def _est_act_gb(seg_dur: float) -> float:
        if is_image:
            cfg_m = 1.55 if cfg > 1.0 else 1.0
            ref_m = 1.25 if ref_img_count >= 3 else (1.10 if ref_img_count >= 1 else 1.0)
            return round((0.8 + 0.25 * mp_val) * cfg_m * ref_m, 2)
        mp_sec = mp_val * max(1.0, seg_dur)
        dense_m = 1.45 if (spark_off or (spark_warmup is not None and spark_warmup >= 0.1 and mp_sec >= 5.0)) else 1.0
        cfg_m = 1.65 if cfg > 1.0 else 1.0
        ref_m = 1.25 if (is_swap or has_video_ref or ref_img_count >= 3) else (1.10 if ref_img_count >= 1 else 1.0)
        return round((0.75 + 0.42 * mp_sec) * dense_m * cfg_m * ref_m, 2)

    est_single_act_gb = _est_act_gb(dur)
    est_single_pass_gb = round(resident_wt_gb + est_single_act_gb, 1)

    wf = snap_h3_window_frames(window_frames)
    wo = snap_h3_window_overlap(window_overlap, wf)

    use_window = False
    auto_windowed = False
    single_pass_exceeds = bool(safe_vram_gb > 0 and est_single_pass_gb > safe_vram_gb)

    if not is_image:
        if window_mode == "manual":
            use_window = True
        elif window_mode == "auto":
            if is_swap:
                # 与视频生成共用同一套自动分段判据（predict_auto_beats 的显存档位/时长预测），
                # 完整视频跑起来太长时按 beats 切窗；关掉胶囊开关则 window_mode=off 整段直出。
                can_split = frames > wf and not has_dwd
                if can_split and n_beats >= 2:
                    wf, wo = compute_window_for_beats(frames, n_beats, wo)
                    use_window = True
                    auto_windowed = True
            else:
                # 智能模式：段数由 predict_auto_beats 按时长/显存预测后经 prompt_beats 传入；
                # 预测 >=2 段才切窗，单段剧情一律整段一次直出（用户提示词里的 || 已被屏蔽，不参与决策）。
                # 长视频靠 --vram-budget 按块流式护航，绝不主动切窗重复同一段剧情。
                if n_beats >= 2 and not has_dwd and frames > 73:
                    wf, wo = compute_window_for_beats(frames, n_beats, wo)
                    use_window = True
                    auto_windowed = True

    actual_windows = count_h3_windows(frames, wf, wo) if use_window else 1
    win_dur = wf / 24.0
    est_window_act_gb = _est_act_gb(win_dur)
    est_window_gb = round(resident_wt_gb + est_window_act_gb, 1)
    est_active_gb = est_window_gb if use_window else est_single_pass_gb
    est_active_act_gb = est_window_act_gb if use_window else est_single_act_gb

    # L5 Adaptive Block-Streaming --vram-budget (honors Low / Recommended / High / Custom safety lines)
    vram_budget, vram_budget_gb, anti_wddm_triggered, resolved_bmode = _compute_streaming_budget(
        vram_total_gb,
        safe_vram_gb,
        vram_policy,
        est_active_gb,
        vram_free_gb=vram_free_gb,
        vram_budget_mode=vram_budget_mode,
        vram_budget_custom_gb=vram_budget_custom_gb,
    )
    custom_near_ceiling = bool(
        resolved_bmode == "custom" and vram_total_gb > 0 and vram_budget_gb > 0 and vram_budget_gb >= vram_total_gb - 1.5
    )

    # 单段剧情长视频（无 '||' 且用户未主动切窗）不分段时，主动把整段帧数锁进一个窗口，
    # 阻止 tela.exe 在 --vram-budget 下静默开启内部 MultiDiffusion 并把同一提示词套到每个
    # 窗口重演（"using the full prompt for all N windows"）——这是前后半段剧情重复的根源。
    # 仅长于 22f、且在安全直出时长内、且已注入显存预算时才锁；窗口帧数对齐 H3 17k+5 网格。
    single_pass_lock_wf = 0
    if (
        not is_image
        and not use_window
        and n_beats <= 1
        and frames > 22
        and frames / 24.0 <= 22.0
        and not is_swap
        and not has_video_ref
        and vram_budget_gb > 0
    ):
        single_pass_lock_wf = _ceil_h3_window_frames(frames)

    # Non-streamable working floor (resident=0: keep_mib + 2-block ring + activations)
    eff_prec = ckpt_precision
    dq_low = (dit_quant or "auto").strip().lower()
    if dq_low in ("w4a8", "w4a4", "int4"):
        eff_prec = "int4"
    elif dq_low.startswith("nvfp4"):
        eff_prec = "nvfp4"
    elif dq_low in ("int8", "bf16"):
        eff_prec = dq_low
    keep_ring_gb = 4.5 if eff_prec == "bf16" else (3.1 if eff_prec == "int8" else 2.2)
    # 块流式底噪：低比特底座在 Spark 稀疏注意力下激活近似恒定（官方实测 0.966MP×8s
    # 峰值仅 2.69~2.82GiB），不能沿用 bf16 的 0.42*MP*秒 上界系数，否则 0.97MP 会被
    # 误判超预算。按精度分支取系数：INT4/NVFP4 → 实测档（低）；INT8 → 中间档；
    # bf16 → 保留原保守上界。人物替换多参考仍叠加 ref_m，维持保守。
    # 块流式底噪按「实际单段时长」估算：分段后每个窗口独立跑，底噪只跟单段相关，
    # 绝不能拿整段 dur 估——否则 15s 分 3 段（每段约 5s）却按 15s 算出虚高底噪，
    # 明明已分段还误报「超预算」。未分段时才用整段 dur。
    _stream_seg_dur = win_dur if use_window else dur
    _stream_coef = {"int4": 0.12, "nvfp4": 0.12, "int8": 0.22, "bf16": 0.42}.get(eff_prec, 0.42)
    _stream_dense = bool(spark_off or (spark_warmup is not None and spark_warmup >= 0.1 and mp_val * max(1.0, _stream_seg_dur) >= 5.0))
    if _stream_dense:  # Spark 关闭 / warmup 走稠密段 → 退回保守上界
        _stream_coef = 0.42
    _stream_ref_m = 1.25 if (is_swap or has_video_ref or ref_img_count >= 3) else (1.10 if ref_img_count >= 1 else 1.0)
    est_stream_act_gb = round((0.45 + _stream_coef * mp_val * max(1.0, _stream_seg_dur)) * _stream_ref_m, 2)
    est_stream_floor_gb = round(keep_ring_gb + est_stream_act_gb, 1)
    stream_floor_tight = bool(
        not is_image and vram_budget and vram_budget_gb > 0 and est_stream_floor_gb > vram_budget_gb + 0.3
    )

    mode_cn = {"off": "不设置", "low": "最低保守", "recommended": "推荐安全", "high": "最高激进", "custom": "手动自定义"}.get(resolved_bmode, "推荐安全")

    if stream_floor_tight:
        level = "warn"
        summary = f"流式预算预警：当前安全线 ({mode_cn}) = {vram_budget}，单段工作底噪约 ~{est_stream_floor_gb}G 已超预算。可在「视频时长」卡片把分段帧数调小（多分几段），或降低分辨率档位；若显存实际富余，点「继续生成」即可。"
    elif custom_near_ceiling:
        level = "warn"
        summary = f"自定义安全线偏高：已设定 --vram-budget {vram_budget}（接近 {vram_total_gb:.0f}G 物理上限，若开浏览器等可能触碰共享内存）。"
    elif not is_image and not is_swap and auto_windowed:
        level = "ok"
        b_note = f" + 按块流式 --vram-budget {vram_budget}({mode_cn})" if vram_budget else ""
        summary = f"智能自动分段：按时长与显存拆成 {actual_windows} 段（每段 {wf}f≈{win_dur:.1f}s，重叠 {wo}f）{b_note}。"
    elif anti_wddm_triggered:
        if not use_window and not is_swap and dur <= 22.0:
            level = "ok"
            summary = f"整段一次直出 + 按块流式护航：预计峰值 ~{est_active_gb}G，已按「{mode_cn}」注入 --vram-budget {vram_budget}（不分段、剧情不重复）。"
        elif use_window:
            level = "warn"
            summary = f"防击穿流式保护：单段峰值约 {est_active_gb}G > 安全显存 {safe_vram_gb}G，已启用分段 ({wf}/{wo}帧·{actual_windows}段) + --vram-budget {vram_budget}。"
        else:
            level = "warn"
            summary = f"防击穿流式保护：单次直出峰值约 {est_active_gb}G > 安全显存 {safe_vram_gb}G，已按「{mode_cn}」注入 --vram-budget {vram_budget}。"
    elif auto_windowed:
        level = "warn"
        summary = f"长片自动分段：{mp_val:.2f}MP × {dur:.1f}s 整段预计 {est_single_pass_gb}G，已自动启用分段 ({wf}/{wo}帧·{actual_windows}段)，单段约 {est_window_gb}G。"
    elif vram_budget:
        level = "ok"
        mode_lbl = f"{mp_val:.1f}MP 单帧" if is_image else (f"分段生成 ({actual_windows}段)" if use_window else "整段一次直出")
        preload_note = " + 按需卸载编解码" if (vram_policy == "low_vram" or (0 < vram_total_gb <= 13.5)) else ""
        summary = f"按块流式护航 ({mode_cn})：{vram_total_gb:.0f}G 显存 · 预算 {vram_budget}{preload_note} · 提交 {commit_avail_gb}G · {mode_lbl}。"
    else:
        level = "ok"
        mode_lbl = f"{mp_val:.1f}MP 单帧直出" if is_image else (f"分段生成 ({actual_windows}段)" if use_window else "整段一次直出")
        summary = f"显存充裕 · {vram_total_gb}G 显存 (安全可用 ~{safe_vram_gb}G · 预计峰值 ~{est_active_gb}G) · 提交 {commit_avail_gb}G · {mode_lbl}"

    return {
        "level": level,
        "summary": summary,
        "vram_total_gb": vram_total_gb,
        "vram_free_gb": vram_free_gb,
        "safe_budget_gb": safe_vram_gb,
        "resident_weight_gb": resident_wt_gb,
        "est_single_pass_gb": est_single_pass_gb,
        "est_window_gb": est_window_gb,
        "est_active_gb": est_active_gb,
        "est_stream_floor_gb": est_stream_floor_gb,
        "stream_floor_tight": stream_floor_tight,
        "custom_near_ceiling": custom_near_ceiling,
        "commit_avail_gb": commit_avail_gb,
        "use_window": use_window,
        "auto_windowed": auto_windowed,
        "single_pass_lock_wf": single_pass_lock_wf,
        "window_frames": wf,
        "window_overlap": wo,
        "prompt_beats": n_beats,
        "actual_windows": actual_windows,
        "vram_budget": vram_budget,
        "vram_budget_gb": vram_budget_gb,
        "vram_budget_mode": resolved_bmode,
        "anti_wddm_triggered": anti_wddm_triggered,
    }


_GUARDED_CLI_FLAGS = {
    "--device",
    "--checkpoint",
    "--quant",
    "--vram-budget",
    "--lora",
    "--dwd-adapter",
    "--sampler",
    "--steps",
    "--knots",
    "--cfg",
    "--shift",
    "--spark",
    "--spark-tau",
    "--spark-warmup",
    "--spark-min-rows",
    "--step-cache",
    "--window-frames",
    "--window-overlap",
    "--ref-tokens",
    "--ref-cache",
    "--preset",
    "--remake",
    "--pins",
    "--keyframe-until",
    "--first-frame",
    "--last-frame",
}


def _audit_extra_cli_args(extra_tokens: list[str], gpu_cc: int, tela_version: str = "") -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    if not extra_tokens:
        return issues
    overridden: list[str] = []
    for idx, tok in enumerate(extra_tokens):
        low = tok.lower()
        nxt = extra_tokens[idx + 1].lower() if idx + 1 < len(extra_tokens) else ""
        if low in _GUARDED_CLI_FLAGS and low not in overridden:
            overridden.append(low)
        if low == "--quant" and nxt:
            if nxt in ("dit=nvfp4", "dit=nvfp4a8", "attn=fp4", "attn-dense=fp4", "attn-sparse=fp4") and 0 < gpu_cc < 120:
                issues.append({
                    "id": "extra_quant_nvfp4_gpu",
                    "layer": "L0",
                    "severity": "error",
                    "hard": True,
                    "message": f"附加 CLI 中的 `--quant {nxt}` 仅支持 RTX 50 系 (sm_120+)，当前显卡 sm_{gpu_cc} 会直接崩溃。",
                    "fix_label": "清空附加参数",
                    "fix_patch": {"extra_args": ""},
                })
            if nxt in ("dit=w4a4", "vae-video-dec=int4") and gpu_cc >= 90:
                issues.append({
                    "id": "extra_quant_w4a4_sm90",
                    "layer": "L0",
                    "severity": "error",
                    "hard": True,
                    "message": f"附加 CLI 中的 `--quant {nxt}` 在 sm_{gpu_cc} (40/50 系) 已被硬件移除，会直接崩溃。",
                    "fix_label": "清空附加参数",
                    "fix_patch": {"extra_args": ""},
                })
            if nxt in ("vae-video-dec=int8:tile", "vae-video-dec=int4:tile") and tela_version_at_least(tela_version, (0, 4, 16)):
                issues.append({
                    "id": "extra_quant_tile_removed",
                    "layer": "L0",
                    "severity": "error",
                    "hard": True,
                    "message": f"附加 CLI 中的 `--quant {nxt}` 已在 tela v0.4.16+ 移除（现已默认使用无缝羽化解码），继续传入会报错。",
                    "fix_label": "清空附加参数",
                    "fix_patch": {"extra_args": ""},
                })
    if overridden:
        issues.append({
            "id": "extra_args_override",
            "layer": "L6",
            "severity": "warn",
            "hard": False,
            "message": f"附加 CLI 参数包含受保护项 ({', '.join(overridden)})，将追加在命令行末尾并可能覆盖中台保护策略。",
            "fix_label": "清空附加参数",
            "fix_patch": {"extra_args": ""},
        })
    return issues


def _format_cmd_display(cmd: list[str]) -> str:
    return " ".join(f'"{c}"' if (" " in c and not c.startswith('"')) else c for c in cmd)


def resolve_effective_sampler_steps(
    cmd: list[str],
    *,
    lora: str = "",
    is_remake: bool = False,
    remake_mode: str = "",
) -> dict[str, Any]:
    """Report the sampler and step count the engine will actually run.

    The command is the single source of truth: auto sampling may be resolved into
    explicit --sampler/--steps/--knots, or left out entirely when the engine owns
    the default. In the latter case we mirror the inference rules used when the
    command was built, so the task panel never shows a bare "auto/随模型".
    """
    sampler = ""
    steps = 0
    source = "cmd"
    knots_steps = 0
    for i, tok in enumerate(cmd):
        if tok == "--sampler" and i + 1 < len(cmd):
            sampler = str(cmd[i + 1]).strip()
        elif tok == "--steps" and i + 1 < len(cmd):
            try:
                steps = int(cmd[i + 1])
            except (ValueError, TypeError):
                pass
        elif tok == "--knots" and i + 1 < len(cmd):
            vals = [v for v in str(cmd[i + 1]).split(",") if v.strip()]
            knots_steps = max(0, len(vals) - 1)
    if knots_steps:
        steps = knots_steps
    if not sampler or not steps:
        source = "engine"
        low = (lora or "").strip().lower()
        fam = infer_lora_family(lora)
        if is_remake:
            sampler = sampler or "euler"
        elif fam == "dwd":
            sampler = sampler or "piflow"; steps = steps or 4
        elif fam == "pika" or fam == "pika_8step":
            sampler = sampler or "lcm"
            steps = steps or (8 if fam == "pika_8step" else 6)
        elif fam == "lightx2v":
            sampler = sampler or "euler"; steps = steps or 8
        elif "4step" in low or "4_step" in low:
            steps = steps or 4
        elif low in ("", "none", "auto"):
            steps = steps or 25
    label_sampler = (sampler or "引擎默认").upper() if sampler else "引擎默认"
    label_steps = f"{steps} 步" if steps else "引擎默认"
    if steps and source == "engine":
        label_steps += "（自动）"
    return {
        "sampler": sampler,
        "steps": steps,
        "sampler_label": label_sampler,
        "steps_label": label_steps,
        "source": source,
    }


# 特殊玩法专用模型/适配器跨模式使用：只做友好提醒，允许用户尝试，绝不阻断生成。
TRIAL_ALLOWED_CONFLICT_IDS = frozenset({
    "remake_ckpt_wrong_task",       # Viggle Remake 底座用于普通视频/生图
    "image_ckpt_in_video",          # H3-Image 生图底座用于视频/人物替换
    "remake_requires_viggle_ckpt",  # Viggle Remake 模式选了普通 H3 底座
    "ref2va_mode_with_remake_ckpt", # 人物替换 Ref2VA 模式选了 Viggle 底座
    "video_lora_on_image_ckpt",     # 生图底座叠加视频加速 LoRA
    "special_adapter_as_main_lora", # CodecOPSD / DWD 专用适配器放在主 LoRA 槽
    "dwd_requires_fl2va_int8",      # DWD 适配器与底座路线/精度不匹配
})


def _add_conflict(
    conflicts: list[dict[str, Any]],
    *,
    cid: str,
    layer: str,
    severity: str,
    hard: bool,
    message: str,
    fix_label: str = "",
    fix_patch: dict[str, Any] | None = None,
    expert_override: bool = False,
) -> None:
    eff_sev = severity
    eff_hard = hard
    allow_try = cid in TRIAL_ALLOWED_CONFLICT_IDS
    if allow_try:
        eff_sev = "warn"
        eff_hard = False
    elif severity == "error" and not hard and expert_override:
        eff_sev = "warn"
    conflicts.append({
        "id": cid,
        "layer": layer,
        "severity": eff_sev,
        "hard": eff_hard,
        "allow_try": allow_try,
        "message": message,
        "fix_label": fix_label,
        "fix_patch": fix_patch or {},
    })


def _validate_l0_l2_l3_common(
    *,
    task_kind: str,  # "video" | "swap" | "image"
    submode: str,
    effective_ckpt: str,
    effective_lora: str,
    lora2_file: str,
    lora_mode: str,
    dwd_adapter: str,
    dit_quant: str,
    attn_quant: str = "auto",
    vae_dec_quant: str = "int8",
    ref_cache: str = "off",
    swap_engine: str = "ref2va",
    remake_mode: str = "",
    sampler: str,
    steps: int,
    knots_raw: str,
    shift: str,
    cfg: float,
    step_cache: str,
    gpu_cc: int,
    tela_version: str = "",
    models_dir: str,
    expert_override: bool,
) -> tuple[list[dict[str, Any]], str]:
    """Runs L0/L1/L2/L3 priority checks shared across Video, Swap, and Image."""
    conflicts: list[dict[str, Any]] = []
    ckpt_prec = infer_ckpt_precision(effective_ckpt)
    ckpt_role = infer_ckpt_role(effective_ckpt)
    lora_fam = infer_lora_family(effective_lora)
    lora_role = infer_lora_role(effective_lora)
    is_lowbit = ckpt_prec in ("nvfp4", "int4")
    is_remake = remake_mode in ("viggle_swap", "viggle_edit") or (task_kind == "swap" and swap_engine in ("viggle_swap", "viggle_edit"))

    # Validate knots syntax safely (L3 hard)
    valid_knots = ""
    knot_steps = 0
    if (knots_raw or "").strip():
        try:
            valid_knots = validate_knots_csv(knots_raw)
            knot_steps = len(valid_knots.split(",")) - 1
        except RuntimeError as exc:
            _add_conflict(
                conflicts,
                cid="invalid_knots",
                layer="L3",
                severity="error",
                hard=True,
                message=str(exc),
                fix_label="清空无效 Sigmas",
                fix_patch={"knots": ""},
            )

    # 🔴 采样优先级（用户约定）：自定义 Sigmas > 手动步数 > DWD > 自动步数。
    # sigma 生效时 DWD 被忽略、加速 LoRA 保留生效，因此自检里 DWD 专属的采样/互斥规则要按
    # effective_dwd(=False) 处理；原始 has_dwd 仅用于"三方同开"的蓝色说明。
    sigma_active = bool(valid_knots)
    has_dwd_requested = bool(dwd_adapter and dwd_adapter.strip().lower() not in ("", "none"))
    has_dwd = has_dwd_requested and not sigma_active

    # L0: GPU architecture & hardware quant gates
    # 20 系 (sm_75) 用社区兼容引擎；官方引擎才对低架构硬拦截。
    if gpu_cc > 0 and gpu_cc < 86 and not sm75_active(gpu_cc):
        _add_conflict(
            conflicts,
            cid="gpu_unsupported",
            layer="L0",
            severity="error",
            hard=True,
            message=f"当前显卡架构 sm_{gpu_cc} 不受官方 Tela 支持（需 RTX 30/40/50 系 sm_86+）。切换 xiantuhenlan/Xiantu-Tela-RTX20 兼容引擎可支持 20 系。",
        )
    dq = (dit_quant or "auto").strip().lower()
    if (ckpt_prec == "nvfp4" or dq in ("nvfp4", "nvfp4a8")) and 0 < gpu_cc < 120:
        _add_conflict(
            conflicts,
            cid="nvfp4_requires_blackwell",
            layer="L0",
            severity="error",
            hard=True,
            message=f"NVFP4 仅支持 RTX 50 系 Blackwell (sm_120+)，当前显卡为 sm_{gpu_cc}，请换用 INT4/INT8 底座。",
            fix_label="切回自动底座与精度",
            fix_patch={"checkpoint": "auto", "dit_quant": "auto"},
        )
    if dq == "w4a4" and gpu_cc >= 90:
        _add_conflict(
            conflicts,
            cid="w4a4_removed_sm90",
            layer="L0",
            severity="error",
            hard=True,
            message=f"dit=w4a4 在 sm_{gpu_cc} (40/50 系) 已被硬件移除，请改用 dit=auto / w4a8 / nvfp4。",
            fix_label="DiT 精度切回自动",
            fix_patch={"dit_quant": "auto"},
        )
    aq_low = (attn_quant or "auto").strip().lower()
    if aq_low == "fp4":
        if 0 < gpu_cc < 120:
            _add_conflict(
                conflicts,
                cid="attn_fp4_requires_blackwell",
                layer="L0",
                severity="error",
                hard=True,
                message=f"NVFP4 注意力 (`attn=fp4`) 仅支持 RTX 50 系 Blackwell (sm_120+)，当前显卡为 sm_{gpu_cc}。",
                fix_label="注意力精度切回自动",
                fix_patch={"attn_quant": "auto"},
            )
        elif not tela_version_at_least(tela_version, (0, 4, 11)):
            _add_conflict(
                conflicts,
                cid="attn_fp4_requires_tela_0411",
                layer="L0",
                severity="error",
                hard=True,
                message=f"NVFP4 注意力 (`attn=fp4`) 需 tela v0.4.11+（当前本机为 tela {tela_version}），请升级 bin/tela.exe 或切回自动。",
                fix_label="注意力精度切回自动",
                fix_patch={"attn_quant": "auto"},
            )

    vdq_low = (vae_dec_quant or "").strip().lower()
    if vdq_low == "int4" and gpu_cc >= 90:
        _add_conflict(
            conflicts,
            cid="vae_dec_int4_sm90",
            layer="L0",
            severity="warn",
            hard=False,
            message=f"vae-video-dec=int4 在 sm_{gpu_cc} (40/50 系) 不可用，已自动回退为 int8。",
            fix_label="VAE 解码切为 int8",
            fix_patch={"vae_dec_quant": "int8"},
        )
    elif vdq_low == "int8:bf16" and not tela_version_at_least(tela_version, (0, 4, 16)):
        _add_conflict(
            conflicts,
            cid="vae_dec_bf16_requires_tela_0416",
            layer="L0",
            severity="error",
            hard=True,
            message=f"`vae-video-dec=int8:bf16` 需 tela v0.4.16+（当前为 tela {tela_version}），请升级引擎或切回默认 int8。",
            fix_label="VAE 解码切为 int8",
            fix_patch={"vae_dec_quant": "int8"},
        )

    rc_low = (ref_cache or "off").strip().lower()
    if rc_low not in ("", "off") and not tela_version_at_least(tela_version, (0, 4, 9)):
        _add_conflict(
            conflicts,
            cid="ref_cache_requires_tela_049",
            layer="L0",
            severity="error",
            hard=True,
            message=f"DnA 参考缓存 (`--ref-cache`) 需 tela v0.4.9+（当前为 tela {tela_version}），请升级引擎或关闭参考缓存。",
            fix_label="关闭参考缓存",
            fix_patch={"ref_cache": "off"},
        )

    if is_remake and not tela_version_at_least(tela_version, (0, 4, 19)):
        _add_conflict(
            conflicts,
            cid="viggle_remake_requires_tela_0419",
            layer="L0",
            severity="error",
            hard=True,
            message=f"Viggle Remake 模式 (`--remake` / `--pins`) 需 tela v0.4.19+（当前为 tela {tela_version}），请升级至 tela v0.4.21。",
            fix_label="切回 Ref2VA 人物替换",
            fix_patch={"swap_engine": "ref2va", "checkpoint": "auto"},
        )

    # L1: Task modality <-> Checkpoint role
    if task_kind == "video" and ckpt_role in ("remake_swap", "remake_edit"):
        if not is_remake:
            _add_conflict(
                conflicts,
                cid="remake_ckpt_wrong_task",
                layer="L1",
                severity="warn",
                hard=False,
                message=f"主模型 `{effective_ckpt}` 是 Viggle Remake 专用底座；在视频页「引擎高级参数」开启人物替换模式（Viggle Remake）并配关键帧钉帧，即可发挥完整能力。",
                fix_label="切回自动底座",
                fix_patch={"checkpoint": "auto"},
            )
    elif task_kind == "image" and ckpt_role in ("remake_swap", "remake_edit"):
        _add_conflict(
            conflicts,
            cid="remake_ckpt_wrong_task",
            layer="L1",
            severity="error",
            hard=True,
            message=f"主模型 `{effective_ckpt}` 是 Viggle Remake 视频专用底座，生图模式不可使用。",
            fix_label="切回自动生图底座",
            fix_patch={"checkpoint": "auto"},
        )
    elif task_kind in ("video", "swap") and ckpt_role == "image":
        _add_conflict(
            conflicts,
            cid="image_ckpt_in_video",
            layer="L1",
            severity="error",
            hard=True,
            message=f"主模型 `{effective_ckpt}` 是 H3-Image 生图底座，在视频/人物替换模式下可能没有音频/视频流；仍可直接尝试，若出片异常建议切回自动视频底座。",
            fix_label="切回自动视频底座",
            fix_patch={"checkpoint": "auto"},
        )
    elif task_kind == "video" and submode == "fl2va" and ckpt_role == "ref2va":
        _add_conflict(
            conflicts,
            cid="fl2va_submode_ref_ckpt",
            layer="L1",
            severity="warn",
            hard=False,
            message="当前处于「首尾帧 (FL2VA)」子模式，但主模型为 Ref2VA 底座，首尾帧锁定效果会明显下降。",
            fix_label="自动匹配 FL2VA 底座",
            fix_patch={"checkpoint": "auto"},
        )
    elif task_kind == "video" and submode == "multiref" and ckpt_role == "fl2va":
        _add_conflict(
            conflicts,
            cid="multiref_submode_fl2va_ckpt",
            layer="L1",
            severity="warn",
            hard=False,
            message="当前处于「多参合拍」子模式，但主模型为 FL2VA 底座，建议改用 Ref2VA 底座以保持多图一致性。",
            fix_label="自动匹配 Ref2VA 底座",
            fix_patch={"checkpoint": "auto"},
        )
    elif task_kind == "swap" and is_remake:
        if ckpt_role not in ("remake_swap", "remake_edit"):
            _add_conflict(
                conflicts,
                cid="remake_requires_viggle_ckpt",
                layer="L1",
                severity="error",
                hard=True,
                message=f"Viggle Remake 模式推荐搭配 Viggle Remake 底座（自动配置 6 步曲线与 `--remake on`），当前所选 `{effective_ckpt}` 为普通 H3 底座；仍可直接尝试，若画面异常建议自动匹配。",
                fix_label="自动匹配 Viggle 底座",
                fix_patch={"checkpoint": "auto"},
            )
        elif swap_engine == "viggle_swap" and ckpt_role == "remake_edit":
            _add_conflict(
                conflicts,
                cid="remake_swap_edit_mismatch",
                layer="L1",
                severity="warn",
                hard=False,
                message="当前处于「Viggle 人物替换」模式，但底座选择了 `viggle_remake_edit`（视频编辑专用），建议切至「Viggle 视频编辑」或换回 swap 底座。",
                fix_label="切至 Viggle 视频编辑",
                fix_patch={"swap_engine": "viggle_edit"},
            )
        elif swap_engine == "viggle_edit" and ckpt_role == "remake_swap":
            _add_conflict(
                conflicts,
                cid="remake_edit_swap_mismatch",
                layer="L1",
                severity="warn",
                hard=False,
                message="当前处于「Viggle 视频编辑」模式，但底座选择了 `viggle_remake_swap`（人物替换专用），建议切至「Viggle 人物替换」或换回 edit 底座。",
                fix_label="切至 Viggle 人物替换",
                fix_patch={"swap_engine": "viggle_swap"},
            )
    elif task_kind == "swap" and not is_remake and ckpt_role in ("remake_swap", "remake_edit"):
        target_eng = "viggle_edit" if ckpt_role == "remake_edit" else "viggle_swap"
        _add_conflict(
            conflicts,
            cid="ref2va_mode_with_remake_ckpt",
            layer="L1",
            severity="error",
            hard=False,
            message=f"所选 `{effective_ckpt}` 是 Viggle Remake 专用底座，当前为 Ref2VA 人物替换模式，仍可直接尝试；若要启用 6 步曲线与 `--remake on`，建议切至 Viggle Remake 模式。",
            fix_label="切换至 Viggle Remake 模式",
            fix_patch={"swap_engine": target_eng},
            expert_override=expert_override,
        )
    elif task_kind == "swap" and not is_remake and ckpt_role == "fl2va":
        _add_conflict(
            conflicts,
            cid="swap_fl2va_ckpt",
            layer="L1",
            severity="warn",
            hard=False,
            message="视频人物替换应使用 Ref2VA / Singularity 底座，当前所选为 FL2VA 底座。",
            fix_label="自动匹配 Ref2VA 底座",
            fix_patch={"checkpoint": "auto"},
        )

    # L2: Checkpoint file format <-> dit_quant <-> lora_mode <-> DWD
    if dq not in ("", "auto"):
        if ckpt_prec == "nvfp4" and dq not in ("nvfp4", "nvfp4a8"):
            _add_conflict(
                conflicts,
                cid="quant_mismatch_nvfp4",
                layer="L2",
                severity="error",
                hard=True,
                message=f"所选底座为预量化 NVFP4 文件，但 DiT 精度设为 `{dq}`，引擎仅接受 `nvfp4` / `nvfp4a8`。",
                fix_label="DiT 精度切回自动",
                fix_patch={"dit_quant": "auto"},
            )
        elif ckpt_prec == "int4" and dq not in ("w4a8", "w4a4", "int4"):
            _add_conflict(
                conflicts,
                cid="quant_mismatch_int4",
                layer="L2",
                severity="error",
                hard=True,
                message=f"所选底座为预量化 INT4 文件，但 DiT 精度设为 `{dq}`，引擎仅接受 `w4a8`。",
                fix_label="DiT 精度切回自动",
                fix_patch={"dit_quant": "auto"},
            )
        elif ckpt_prec == "int8" and dq in ("nvfp4", "nvfp4a8", "w4a8", "w4a4", "int4"):
            _add_conflict(
                conflicts,
                cid="quant_mismatch_int8",
                layer="L2",
                severity="error",
                hard=True,
                message=f"所选底座为 INT8 文件，不能直接以 `{dq}` 运行（需在模型管理先量化导出 NVFP4/INT4 文件）。",
                fix_label="DiT 精度切回自动",
                fix_patch={"dit_quant": "auto"},
            )

    has_any_lora = (effective_lora or "none").strip().lower() not in ("", "none") or bool((lora2_file or "").strip())
    if is_lowbit and has_any_lora and (lora_mode or "auto").strip().lower() == "fold":
        _add_conflict(
            conflicts,
            cid="lowbit_lora_fold",
            layer="L2",
            severity="error",
            hard=True,
            message="NVFP4 / INT4 预量化底座不支持 `:fold` 融合挂载 LoRA，必须使用 `:branch` 模式。",
            fix_label="LoRA 模式切为 branch",
            fix_patch={"lora_mode": "branch"},
        )

    # 🔴 三方同开（加速 LoRA + DWD + 自定义 Sigmas）蓝色说明：sigma 最高优先，
    # 本次忽略 DWD，加速 LoRA 与自定义 Sigmas 仍生效，任务可正常生成。仅提示、不阻断。
    if has_dwd_requested and sigma_active and has_any_lora and not is_remake:
        _add_conflict(
            conflicts,
            cid="sigma_overrides_dwd_lora",
            layer="L2",
            severity="info",
            hard=False,
            message=(
                f"已同时开启加速 LoRA + DWD + 自定义 Sigmas（{knot_steps} 步）。"
                "自定义 Sigmas 优先级最高：本次将忽略 DWD，仍使用加速 LoRA 与自定义 Sigmas 生成，可正常运行。"
            ),
        )

    if has_dwd:
        if is_lowbit or ckpt_role != "fl2va":
            scan = _scan_all_model_dirs(models_dir, gpu_cc=gpu_cc)
            fl2va_int8 = next(
                (d["filename"] for d in scan.get("available_dit", []) if d["role"] == "fl2va" and d["precision"] == "int8"),
                "",
            )
            fix_p = {"checkpoint": fl2va_int8} if fl2va_int8 else {"dwd_adapter": ""}
            fix_l = "切至 FL2VA INT8 底座" if fl2va_int8 else "关闭 DWD 适配器"
            _add_conflict(
                conflicts,
                cid="dwd_requires_fl2va_int8",
                layer="L2",
                severity="error",
                hard=True,
                message="pi-H3 1.5 DWD 适配器推荐搭配非低比特 FL2VA INT8/BF16 底座（与 NVFP4/INT4 或 Ref2VA 混用可能异常）；仍可直接尝试，若报错建议换底座或关闭 DWD。",
                fix_label=fix_l,
                fix_patch=fix_p,
            )
        if has_any_lora:
            _add_conflict(
                conflicts,
                cid="dwd_with_lora",
                layer="L2",
                severity="warn",
                hard=False,
                message="加速 LoRA 与 DWD 加速不能同时使用。继续生成将只使用 DWD 加速，自动忽略已选的加速 LoRA（若想用 LoRA，请返回修改并关闭 DWD）。",
                fix_label="关闭 DWD 改用 LoRA",
                fix_patch={"dwd_adapter": ""},
                expert_override=expert_override,
            )
        samp_low = (sampler or "auto").strip().lower()
        if samp_low not in ("", "auto", "piflow") or valid_knots or (steps > 0 and steps != 4) or cfg > 1.0:
            _add_conflict(
                conflicts,
                cid="dwd_sampling_mismatch",
                layer="L3",
                severity="warn",
                hard=False,
                message="pi-H3 DWD 需配合 `piflow` 采样器 + `4 步` + `CFG=1.0`（且留空手动 Sigmas）。",
                fix_label="套用 pi-H3 4步标准采样",
                fix_patch={"sampler": "piflow", "steps": 4, "knots": "", "shift": "", "cfg": 1.0, "step_cache": "off"},
                expert_override=expert_override,
            )

    # L3: Pipeline / LoRA <-> Sampler / Knots / Shift / CFG / TeaCache
    samp_low = (sampler or "auto").strip().lower()
    sc_low = (step_cache or "off").strip().lower()

    if is_remake:
        _add_conflict(
            conflicts,
            cid="remake_builtin_6step_no_lora",
            layer="L3",
            severity="info",
            hard=False,
            message="Viggle Remake 底座已内置 6 步加速曲线：默认使用 euler + CFG 1.0 + 官方 6 步曲线、不挂 LoRA；手动显式选择的 LoRA / 采样参数会按你的设置原样下发，供自由搭配测试。",
        )

    if task_kind == "image" and ckpt_role == "image" and (
        lora_fam in ("pika", "pika_8step", "lightx2v", "codecopsd", "dwd")
        or is_distill_accel_lora(effective_lora)
    ):
        _add_conflict(
            conflicts,
            cid="video_lora_on_image_ckpt",
            layer="L3",
            severity="error",
            hard=False,
            message=f"原生 H3-Image 生图底座已内置 6 步 PDD，与视频加速 LoRA (`{effective_lora}`) 叠加可能冲突；仍可直接尝试，若异常建议不使用 LoRA。",
            fix_label="切为不使用 LoRA",
            fix_patch={"lora": "none"},
            expert_override=expert_override,
        )

    if task_kind in ("video", "swap") and lora_fam in ("codecopsd", "dwd"):
        _add_conflict(
            conflicts,
            cid="special_adapter_as_main_lora",
            layer="L3",
            severity="error",
            hard=True,
            message=f"`{effective_lora}` 是专用适配器（CodecOPSD / DWD），放在「主 LoRA」槽位可能效果异常；仍可直接尝试，若异常建议主 LoRA 切回自动。",
            fix_label="主 LoRA 切回自动",
            fix_patch={"lora": "auto"},
        )
    elif task_kind in ("video", "swap") and lora_role in ("fl2va", "ref2va") and ckpt_role in ("fl2va", "ref2va") and lora_role != ckpt_role:
        # 部分加速 LoRA 允许跨线使用；这里只做提醒，不阻断生成。用户已确认继续即按原样尝试。
        _add_conflict(
            conflicts,
            cid="lora_ckpt_role_mismatch",
            layer="L3",
            severity="warn",
            hard=False,
            message=f"提醒：底座是 {ckpt_role.upper()}，主 LoRA `{effective_lora}` 属于 {lora_role.upper()} 路线。部分 LoRA 支持跨线使用，可继续尝试；若画面异常建议换用同线 LoRA。",
            fix_label="自动匹配同线 LoRA",
            fix_patch={"lora": "auto"},
            expert_override=expert_override,
        )

    if task_kind in ("video", "swap") and not has_dwd and not is_remake:
        if lora_fam == "pika":
            # 🔴 手动步数>0 或自定义 Sigmas 优先，不因"偏离官方6步"报错；仅自动模式采样器错配才提示。
            manual_override = sigma_active or (steps > 0)
            if not manual_override and (samp_low in ("euler", "piflow")):
                _add_conflict(
                    conflicts,
                    cid="pika_sampling_conflict",
                    layer="L3",
                    severity="warn",
                    hard=False,
                    message=f"Pika Flex 6 步蒸馏 LoRA 与当前采样参数冲突（采样器={samp_low or 'auto'}，Sigmas={knot_steps or steps}步），会严重拖慢且过采样发糊。",
                    fix_label="一键对齐 Pika 6步配置",
                    fix_patch={
                        "sampler": "lcm",
                        "steps": 0,
                        "knots": PIKA_6STEP_KNOTS,
                        "shift": "",
                        "cfg": 1.0,
                        "step_cache": "off",
                        "spark_tau": None,
                        "spark_warmup": None,
                        "spark_min_rows": None,
                    },
                    expert_override=expert_override,
                )
            if cfg > 1.0:
                _add_conflict(
                    conflicts,
                    cid="distill_cfg_gt_1",
                    layer="L3",
                    severity="warn",
                    hard=False,
                    message="Pika 6 步蒸馏 LoRA 在 CFG=1.0 下训练，拉高 CFG 可能导致画面过曝/畸变且耗时翻倍（你可自行决定是否继续）。",
                    fix_label="CFG 归 1.0",
                    fix_patch={"cfg": 1.0},
                    expert_override=expert_override,
                )
            if sc_low != "off":
                _add_conflict(
                    conflicts,
                    cid="teacache_on_short_steps",
                    layer="L3",
                    severity="warn",
                    hard=False,
                    message="6 步蒸馏流开启 TeaCache 跳步极易丢细节或闪烁，建议关闭。",
                    fix_label="关闭 TeaCache",
                    fix_patch={"step_cache": "off"},
                )
        elif lora_fam == "lightx2v":
            # 🔴 手动步数>0 或自定义 Sigmas 优先，不报"残留 Sigmas 吞掉 Shift"错误。
            manual_override = sigma_active or (steps > 0)
            if not manual_override and samp_low in ("lcm", "piflow"):
                _add_conflict(
                    conflicts,
                    cid="lightx2v_sampling_conflict",
                    layer="L3",
                    severity="warn",
                    hard=False,
                    message="LightX2V 8 步 LoRA 需配合 `euler + 8 步 + Shift 6/3`（残留手动 Sigmas 会吞掉 Shift 并错配步数）。",
                    fix_label="一键对齐 LightX2V 8步",
                    fix_patch={
                        "sampler": "euler",
                        "steps": 8,
                        "knots": "",
                        "shift": "6/3",
                        "cfg": 1.0,
                        "step_cache": "off",
                        "spark_tau": None,
                        "spark_warmup": None,
                        "spark_min_rows": None,
                    },
                    expert_override=expert_override,
                )
            if cfg > 1.0:
                _add_conflict(
                    conflicts,
                    cid="distill_cfg_gt_1",
                    layer="L3",
                    severity="warn",
                    hard=False,
                    message="LightX2V 8 步蒸馏 LoRA 建议在 CFG=1.0 下运行，拉高 CFG 可能导致画质下降且耗时翻倍（你可自行决定是否继续）。",
                    fix_label="CFG 归 1.0",
                    fix_patch={"cfg": 1.0},
                    expert_override=expert_override,
                )
            if sc_low != "off":
                _add_conflict(
                    conflicts,
                    cid="teacache_on_short_steps",
                    layer="L3",
                    severity="warn",
                    hard=False,
                    message="8 步蒸馏流不建议叠加 TeaCache 跳步，易产生闪烁残影。",
                    fix_label="关闭 TeaCache",
                    fix_patch={"step_cache": "off"},
                )
        elif lora_fam == "none":
            if samp_low in ("lcm", "piflow"):
                _add_conflict(
                    conflicts,
                    cid="native_wrong_sampler",
                    layer="L3",
                    severity="warn",
                    hard=False,
                    message=f"未挂载蒸馏 LoRA / DWD 适配器，不能使用 `{samp_low}` 采样器，请切回 `euler`。",
                    fix_label="切回 euler 采样器",
                    fix_patch={"sampler": "euler"},
                    expert_override=expert_override,
                )
            # 🔴 未选 LoRA（auto / none）且步数<10 或填了任意自定义 Sigmas：黄色警告，不阻断生成。
            # 用户明确要求保留其手动输入，仅在自检里提醒"原生少步可能不收敛"，并给一键修复按钮。
            if sigma_active or (0 < steps < 10):
                _add_conflict(
                    conflicts,
                    cid="native_too_few_steps",
                    layer="L3",
                    severity="warn",
                    hard=False,
                    message=(
                        f"未使用加速 LoRA 的原生去噪当前设为 {knot_steps or steps} 步"
                        + ("（自定义 Sigmas）" if sigma_active else "")
                        + "：步数偏少可能无法充分收敛、画面细节不足。这不会阻断生成；如需稳妥质量可一键切为原生 25步 + TeaCache。"
                    ),
                    fix_label="切为原生 25步 + TeaCache",
                    fix_patch={"sampler": "euler", "knots": "", "steps": 25, "step_cache": "tea", "cfg": 1.0},
                    expert_override=expert_override,
                )

    if valid_knots and steps > 0:
        _add_conflict(
            conflicts,
            cid="knots_overrides_steps",
            layer="L3",
            severity="info",
            hard=False,
            message=f"已填写自定义 Sigmas（{knot_steps} 步）：优先级最高，本次以 Sigmas 为准；步数框保留的 {steps} 步已忽略（数值为你保留，未改动）。",
        )

    return conflicts, valid_knots


# ── VAE 模型可用性（视频页「VAE 模型」选择 + 生成前防呆）───────────────────────
# tela 自动解析 VAE 只认官方固定文件名（从模型根 vae/ 查找）；要指定其它文件需
# 通过隐藏 CLI 选项显式传绝对路径：render --video-vae-decode/--video-vae/--audio-vae，
# decode --video-vae-decode/--audio-vae。
OFFICIAL_VIDEO_VAE_FILES = (
    "minimax_h3_video_vae_int8_convrot.safetensors",
)
OFFICIAL_VIDEO_VAE_FP16_FILE = "minimax_h3_video_vae_fp16.safetensors"
OFFICIAL_AUDIO_VAE_FILES = (
    "minimax_h3_audio_vae_fp32.safetensors",
)


def _vae_scan_dirs(cfg: dict[str, Any] | None) -> list[str]:
    mc = cfg if isinstance(cfg, dict) else {}
    dirs: list[str] = []
    primary = str(mc.get("models_dir", "") or "").strip()
    if primary:
        dirs.append(primary)
    for raw in (mc.get("model_dirs") or []):
        text = str(raw or "").strip().strip('"')
        if text and text not in dirs:
            dirs.append(text)
    return dirs


def _installed_vae_files(cfg: dict[str, Any] | None) -> list[Path]:
    """所有已配置模型目录下 vae/ 内的 safetensors（含子目录）。"""
    out: list[Path] = []
    seen: set[str] = set()
    for base in _vae_scan_dirs(cfg):
        for p in _vae_files_in(base):
            key = str(p).lower()
            if key in seen:
                continue
            seen.add(key)
            out.append(p)
    return out


def _installed_vae_names(cfg: dict[str, Any] | None) -> set[str]:
    return {p.name.lower() for p in _installed_vae_files(cfg)}


def _is_auto_vae_choice(value: str | None) -> bool:
    v = str(value or "").strip().lower()
    return (not v) or v in ("auto", "default")


def _resolve_selected_vae(value: str | None, cfg: dict[str, Any] | None) -> tuple[str, str]:
    """解析用户选择的 VAE（文件名或绝对路径）→ (绝对路径, 原始选择)。自动/空 → ("", "")。"""
    raw = str(value or "").strip()
    if _is_auto_vae_choice(raw):
        return "", ""
    abs_p = abs_model_path(raw, cfg or {}, "vae")
    return str(abs_p or ""), raw


def _check_video_vae_requirements(
    req: Any,
    cfg: dict[str, Any] | None,
    conflicts: list[dict[str, Any]] | None = None,
) -> tuple[str, str]:
    """生成前 VAE 防呆：缺少视频/音频 VAE 时登记硬错误（阻断生成）。

    返回 (video_vae_arg, audio_vae_arg) —— 用户显式选择且文件存在时的绝对路径，否则 ""。
    """
    names = _installed_vae_names(cfg)
    video_arg, video_raw = _resolve_selected_vae(getattr(req, "video_vae", ""), cfg)
    audio_arg, audio_raw = _resolve_selected_vae(getattr(req, "audio_vae", ""), cfg)
    video_ok = bool(video_arg and Path(video_arg).is_file())
    audio_ok = bool(audio_arg and Path(audio_arg).is_file())
    add = conflicts if isinstance(conflicts, list) else None

    if video_raw:
        if not video_ok:
            if add is not None:
                _add_conflict(
                    add,
                    cid="selected_video_vae_missing",
                    layer="L1",
                    severity="error",
                    hard=True,
                    message=f"所选的视频 VAE 文件不存在：{video_raw}。请在「VAE 模型」中重新选择，或改回「自动」。",
                )
            video_arg = ""
    elif not (
        any(n in names for n in OFFICIAL_VIDEO_VAE_FILES)
        or (
            OFFICIAL_VIDEO_VAE_FP16_FILE in names
            and str(getattr(req, "vae_dec_quant", "") or "auto").strip().lower() == "fp16"
        )
    ):
        if add is not None:
            _add_conflict(
                add,
                cid="missing_video_vae",
                layer="L1",
                severity="error",
                hard=True,
                message="未检测到视频 VAE 模型（缺少 minimax_h3_video_vae_int8_convrot.safetensors）。请先到「模型管理」下载安装视频 VAE，否则生成会失败。",
            )

    if audio_raw:
        if not audio_ok:
            if add is not None:
                _add_conflict(
                    add,
                    cid="selected_audio_vae_missing",
                    layer="L1",
                    severity="error",
                    hard=True,
                    message=f"所选的音频 VAE 文件不存在：{audio_raw}。请在「VAE 模型」中重新选择，或改回「自动」。",
                )
            audio_arg = ""
    elif not any(n in names for n in OFFICIAL_AUDIO_VAE_FILES):
        if add is not None:
            _add_conflict(
                add,
                cid="missing_audio_vae",
                layer="L1",
                severity="error",
                hard=True,
                message="未检测到音频 VAE 模型（缺少 minimax_h3_audio_vae_fp32.safetensors）。请先到「模型管理」下载安装音频 VAE，否则生成会失败。",
            )
    return (video_arg if video_ok else ""), (audio_arg if audio_ok else "")


def compile_video_plan(
    req: "VideoGenReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    *,
    out_path_str: str = "outputs/videos/preview.mp4",
    prompt_arg: str = "@prompt.txt",
    neg_prompt_arg: str = "",
    storyboard_arg: str = "@storyboard.json",
    is_preview: bool = False,
) -> dict[str, Any]:
    """Single source of truth for Video generation (L0 -> L6 priority compiler + preview + execution)."""
    models_dir = cfg.get("models_dir", "")
    target_size = resolve_video_size(req.aspect, req.mp, req.size)
    tw, th = [int(x) for x in target_size.split("x")]
    frames = seconds_to_h3_frames(req.seconds)
    # 视频续写页「过渡帧不包含在续写时长内」：引擎 --frames 是成片总帧数（含冻结过渡帧），
    # 因此在续写帧数之外补上过渡帧数，保证实际新内容仍为所选续写时长对应的帧数。
    if bool(getattr(req, "extend_frames_outside", False)) and str(getattr(req, "extend", "") or "").strip():
        try:
            _ex_extra = max(0, int(getattr(req, "extend_frames", 0) or 0))
        except (TypeError, ValueError):
            _ex_extra = 0
        frames += _ex_extra
    gpu_cc = int(doc.get("gpu_cc") or 0)
    vram_gb = float(doc.get("vram_total_gb") or 0.0)
    vram_free_gb = float(doc.get("vram_free_gb") or 0.0)
    commit_avail_gb = float(doc.get("commit_avail_gb") or 0.0)
    policy = cfg.get("vram_policy", "auto")

    submode = req.video_submode or "standard"
    items = [x.strip() for x in req.ref_items if x.strip()]
    # 无素材 = 文生视频，与用户所选的界面模式无关。前端在素材清空时已把 submode 归一为
    # standard；这里是兜底，覆盖 API 直调、旧工作流与「复用参数」等绕过前端同步的路径，
    # 避免空素材仍走 multiref/fl2va 触发硬错误或选错底座。
    has_any_ref = bool(items) or bool((req.ref_image or "").strip()) or bool((req.first_frame or "").strip()) or bool((req.last_frame or "").strip())
    if not has_any_ref and submode in ("multiref", "fl2va", "standard"):
        submode = "standard"
    img_refs = [x for x in items if not _is_video_path(x) and not _is_audio_path(x)][:27] if submode == "multiref" else ([req.ref_image.strip()] if submode == "standard" and req.ref_image.strip() else [])
    vid_refs = [x for x in items if _is_video_path(x)][:16] if submode == "multiref" else []
    aud_refs = [x for x in items if _is_audio_path(x)][:16] if submode == "multiref" else []

    # 视频页详细参数开启 Viggle Remake 时，自动底座优先匹配对应的 Remake 专用底座。
    remake_mode = str(getattr(req, "remake_mode", "") or "")
    if remake_mode not in ("viggle_swap", "viggle_edit"):
        remake_mode = ""
    is_pure_t2v = submode == "standard" and not img_refs and not items
    prefer_role = ("remake_edit" if remake_mode == "viggle_edit" else "remake_swap") if remake_mode else ("fl2va" if (submode == "fl2va" or is_pure_t2v) else "ref2va")
    resolved_dwd = resolve_dwd_adapter(models_dir, req.dwd_adapter, gpu_cc=gpu_cc)
    # 🔴 自定义 Sigmas 优先级最高：填了 sigma 就忽略 DWD（含底座精度偏好与分段编排），
    # 与 select_quant_and_lora_flags / _validate 里的 sigma_active 口径保持一致。
    _sigma_active_compile = bool(validate_knots_csv(req.knots))
    has_dwd = bool(resolved_dwd) and not _sigma_active_compile
    prefer_prec = "int8" if has_dwd else str(getattr(req, "prefer_tier", "") or "").strip().lower()

    effective_ckpt, effective_lora = resolve_auto_checkpoint_and_lora(
        models_dir,
        req.checkpoint,
        req.lora,
        prefer_role,
        gpu_cc=gpu_cc,
        prefer_precision=prefer_prec,
        allow_missing_for_preview=is_preview,
        force_accel=bool(getattr(req, "force_accel", False)),
        prefer_lora_steps=int(getattr(req, "prefer_lora_steps", 0) or 0),
    )

    tela_ver = str(doc.get("tela_version") or "")
    conflicts, valid_knots = _validate_l0_l2_l3_common(
        task_kind="video",
        submode=submode,
        effective_ckpt=effective_ckpt,
        effective_lora=effective_lora,
        lora2_file=req.lora2,
        lora_mode=req.lora_mode,
        dwd_adapter=resolved_dwd,
        dit_quant=req.dit_quant,
        attn_quant=req.attn_quant,
        vae_dec_quant=req.vae_dec_quant,
        ref_cache=req.ref_cache,
        sampler=req.sampler,
        steps=req.steps,
        knots_raw=req.knots,
        shift=req.shift,
        cfg=float(req.cfg or 1.0),
        step_cache=req.step_cache,
        gpu_cc=gpu_cc,
        tela_version=tela_ver,
        models_dir=models_dir,
        expert_override=bool(req.expert_override),
        remake_mode=remake_mode,
    )

    # Tela 引擎源码 shots.cpp:208/230 硬禁 --shots 与 --decode=off 组合：
    # 多视频片段不能走采样/解码分步执行（先存 Latent 再独立解码），预览与生成前自检给出明确提示。
    if submode == "shots" and str(getattr(req, "latent_save_mode", "off") or "off").strip().lower() != "off":
        _add_conflict(
            conflicts,
            cid="latent_save_unsupported_in_shots",
            layer="L3",
            severity="warn",
            hard=False,
            message="Tela 引擎限制：多视频片段（--shots）与采样/解码分步执行（--decode off）互斥，本次按普通出片，不保存 Latent 文件。",
            fix_label="关闭保存 Latent",
            fix_patch={"latent_save_mode": "off"},
        )

    if remake_mode and submode == "shots":
        _add_conflict(
            conflicts,
            cid="remake_unsupported_in_shots",
            layer="L3",
            severity="error",
            hard=True,
            message="人物替换模式（Viggle Remake）不支持多分镜（--shots），请切回单段生成。",
            fix_label="关闭人物替换模式",
            fix_patch={"remake_mode": ""},
        )
        remake_mode = ""

    # ── 关键帧钉帧（--pins）：普通参考视频也可把 --ref 图片锚定到指定输出帧 ──
    # tela 官方语义：一项对应一张 --ref 图，none 表示该图不钉；帧号 0-based，不与首尾帧撞号。
    pins_list: list[int] = []
    pins_csv = ""
    if (req.pins or "").strip():
        if submode == "shots":
            _add_conflict(
                conflicts,
                cid="pins_unsupported_in_shots",
                layer="L3",
                severity="error",
                hard=True,
                message="关键帧钉帧不支持多分镜（tela 的 --shots 逐镜字段没有 pins）。请切回单段生成后再钉帧。",
                fix_label="清空关键帧钉帧",
                fix_patch={"pins": ""},
            )
        else:
            pins_list, pins_err = parse_and_validate_pins(req.pins)
            if pins_err:
                _add_conflict(
                    conflicts,
                    cid="invalid_pins",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=pins_err,
                    fix_label="清空关键帧钉帧",
                    fix_patch={"pins": ""},
                )
            elif len(pins_list) != len(img_refs):
                _add_conflict(
                    conflicts,
                    cid="pins_count_mismatch",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=f"关键帧钉帧共 {len(pins_list)} 项，但当前参考图共 {len(img_refs)} 张；每项须对应一张参考图（none 表示不钉）。",
                    fix_label="清空关键帧钉帧",
                    fix_patch={"pins": ""},
                )
            elif any(x >= frames for x in pins_list if x >= 0):
                _add_conflict(
                    conflicts,
                    cid="pins_out_of_range",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=f"钉帧号 {max((x for x in pins_list if x >= 0), default=0)} 超出当前片段总帧数（约 {frames} 帧，合法范围 0..{max(0, frames - 1)}）。",
                    fix_label="清空关键帧钉帧",
                    fix_patch={"pins": ""},
                )
            elif req.first_frame.strip() and any(x == 0 for x in pins_list):
                _add_conflict(
                    conflicts,
                    cid="pins_first_frame_collision",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message="首帧图已占用第 0 帧，钉帧号不能再填 0。",
                    fix_label="清空首帧图",
                    fix_patch={"first_frame": ""},
                )
            elif req.last_frame.strip() and any(x == frames - 1 for x in pins_list):
                _add_conflict(
                    conflicts,
                    cid="pins_last_frame_collision",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=f"尾帧图已占用第 {frames - 1} 帧，钉帧号不能再填该帧。",
                    fix_label="清空尾帧图",
                    fix_patch={"last_frame": ""},
                )
            else:
                pins_csv = pins_list_to_csv(pins_list)

    if req.dwd_adapter and req.dwd_adapter.strip().lower() == "auto_pih3" and not resolved_dwd and not _sigma_active_compile:
        _add_conflict(
            conflicts,
            cid="dwd_not_installed",
            layer="L2",
            severity="error",
            hard=True,
            message="本机未安装 pi-H3 1.5 4步 DWD 适配器，请先在「模型管理」下载，或切换其它流派。",
            fix_label="关闭 DWD 切回 LightX2V 8步",
            fix_patch={"recipe_id": "builtin_lightx2v8"},
        )

    # L4: Storyboard shots (--shots, tela >= 0.5.0)
    norm_shots: list[dict[str, Any]] = []
    if submode == "shots":
        if not tela_version_at_least(tela_ver, (0, 5, 0)) and not sm75_active(gpu_cc):
            _add_conflict(conflicts, cid="shots_requires_050", layer="L0", severity="error", hard=True,
                          message=f"分镜连拍 (--shots) 需 tela v0.5.0+（当前为 tela {tela_ver or '未知'}）。")
        _shot_ref_cap = _ref_size_cap(req, "0.92mp" if len(req.shots) <= 1 else "0.5mp")
        norm_shots, shot_errs = _normalize_shots_payload(
            req.shots, follow_first=bool(req.shots_follow_first), ref_size=_shot_ref_cap,
        )
        if shot_errs:
            _add_conflict(conflicts, cid="invalid_shots", layer="L1", severity="error", hard=True,
                          message="分镜参数错误：" + "；".join(shot_errs[:2]))
        elif len(norm_shots) < 1:
            _add_conflict(conflicts, cid="shots_empty", layer="L1", severity="error", hard=True,
                          message="分镜模式请至少添加 1 个分镜。")
        if not tela_version_at_least(tela_ver, (0, 5, 13)):
            for s_idx, sh in enumerate(norm_shots, 1):
                has_ref = bool(sh.get("refmod") or sh.get("ref"))
                has_ff = bool(sh.get("first_frame") or sh.get("last_frame") or (s_idx > 1 and sh.get("chain") is not False))
                if has_ref and has_ff:
                    _add_conflict(conflicts, cid="shot_ref_frame_mutex", layer="L3", severity="error", hard=True,
                                  message=f"第 {s_idx} 镜同时用了角色参考与首尾帧或承接上一镜（tela v0.5.13+ 可混用），请取消首尾帧或关闭承接。")
                    break

    # L4: Submode input checks
    if submode == "multiref" and not is_preview:
        if not items:
            _add_conflict(conflicts, cid="multiref_empty", layer="L1", severity="error", hard=True, message="多参模式下请至少添加 1 个参考素材（图片 / 视频 / 音频）。")
        bad_aac = [x for x in items if Path(x).suffix.lower() == ".aac"]
        if bad_aac:
            _add_conflict(conflicts, cid="bad_aac", layer="L1", severity="error", hard=True, message="Tela 不支持裸 .aac 音频，请转换为 .wav / .mp3 / .m4a / .flac / .ogg。")
        # 参考视频按 tela 多视频融合路径支持多路，上限由前端 3 槽约束。
        # 参考音频按 tela 多说话人路径支持多路，上限由前端 3 槽约束。
    if submode == "fl2va" and not is_preview and not req.first_frame.strip() and not req.last_frame.strip():
        _add_conflict(conflicts, cid="fl2va_empty", layer="L1", severity="error", hard=True, message="首尾帧模式下请至少上传一张『起始首帧图』或『结束尾帧图』。")

    # L4 + L5: VRAM & Windowing (Single-pass continuous by default using block-streaming --vram-budget;
    # context windowing ONLY activates when prompt explicitly uses '||' beats or user chooses manual windowing!)
    spark_off = (req.spark_mode or "auto").strip().lower() == "off" or (
        (req.spark_mode or "auto").strip().lower() == "auto" and policy == "quality"
    )
    eff_cfg = 1.0 if remake_mode else float(req.cfg or 1.0)
    raw_wf = int(req.window_frames or 141)
    raw_wo = int(req.window_overlap or default_h3_overlap(raw_wf))
    prompt_beats = count_prompt_window_beats(req.prompt)
    has_extend = bool(str(getattr(req, "extend", "") or "").strip().lower() not in ("", "off", "none") and engine_supports("extend"))
    # 分段决策只由时长/显存/分辨率/模型决定，与提示词内容（含是否填写、写了几个 ||）无关。
    # preview 与生成两条路径共用同一套 predict_auto_beats 判据，保证所见即所得：
    # - preview 阶段屏蔽用户手写的 ||，彻底以预测为准，让时间轴实时显示真实会分几段；
    # - 生成阶段取 max(编排后 || 段数, 预测段数)，空提示词也能按预测切窗，有 || 时不被削弱。
    # 视频续写与窗口分段可正常共存：引擎把续写过渡帧按全片绝对位置 stamp 一次，
    # 各窗口只按自身时间范围切片，不会在每段重复插入过渡帧。
    auto_seg_note = ""
    _mp_val = (tw * th) / 1_000_000.0
    _pred_beats, _pred_reason = predict_auto_beats(
        prompt=req.prompt, seconds=req.seconds, frames=frames, mp_val=_mp_val,
        ref_img_count=len(img_refs), has_video_ref=bool(vid_refs),
        submode=submode, window_mode=req.window_mode, has_dwd=has_dwd, doc=doc,
        dit_quant=str(getattr(req, "dit_quant", "") or ""),
    )
    if is_preview:
        prompt_beats = 1  # 屏蔽用户手写的 ||；段数完全以预测为准
    if _pred_beats >= 2:
        prompt_beats = max(prompt_beats, _pred_beats) if not is_preview else _pred_beats
        auto_seg_note = f"自动编排预测：{_pred_reason}（生成时按此分段，原文不变）"
    elif req.window_mode == "auto" and _pred_reason:
        auto_seg_note = f"自动编排预测：{_pred_reason}"
    vplan = evaluate_vram_and_window(
        vram_total_gb=vram_gb,
        vram_free_gb=vram_free_gb,
        commit_avail_gb=commit_avail_gb,
        ram_total_gb=float(doc.get("ram_total_gb") or 0.0),
        ram_avail_gb=float(doc.get("ram_avail_gb") or 0.0),
        ckpt_precision=infer_ckpt_precision(effective_ckpt),
        dit_quant=req.dit_quant,
        width=tw,
        height=th,
        frames=frames,
        is_image=False,
        is_swap=False,
        has_video_ref=bool(vid_refs),
        ref_img_count=len(img_refs),
        cfg=eff_cfg,
        spark_off=spark_off,
        spark_warmup=req.spark_warmup,
        has_dwd=has_dwd,
        window_mode=req.window_mode,
        window_frames=raw_wf,
        window_overlap=raw_wo,
        vram_policy=policy,
        te_file=str(getattr(req, "text_encoder", "") or ""),
        prompt_beats=prompt_beats,
        vram_budget_mode=str(cfg.get("vram_budget_mode") or "recommended"),
        vram_budget_custom_gb=float(cfg.get("vram_budget_custom_gb") or 0.0),
    )

    use_window = bool(vplan["use_window"])
    wf = int(vplan["window_frames"])
    wo = int(vplan["window_overlap"])
    actual_windows = int(vplan.get("actual_windows") or 1)

    if req.window_mode == "manual" and (raw_wf != wf or raw_wo != wo):
        _add_conflict(
            conflicts,
            cid="window_phase_snapped",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"手动分段参数已自动对齐 MiniMax-H3 17k+5 相位网格：{raw_wf}/{raw_wo} → {wf}/{wo} 帧（防引擎 phase 报错）。",
            fix_label=f"对齐为 {wf}/{wo}",
            fix_patch={"window_frames": wf, "window_overlap": wo},
        )

    if use_window and (eff_cfg > 1.0 or has_dwd):
        if req.window_mode == "manual":
            if has_dwd:
                _add_conflict(
                    conflicts,
                    cid="window_dwd_mutex",
                    layer="L4",
                    severity="error",
                    hard=True,
                    message="长视频分段 (MultiDiffusion) 与 pi-H3 DWD 适配器引擎级互斥。",
                    fix_label="关闭分段 (整段直出)",
                    fix_patch={"window_mode": "off"},
                )
            if eff_cfg > 1.0:
                _add_conflict(
                    conflicts,
                    cid="window_cfg_mutex",
                    layer="L4",
                    severity="error",
                    hard=True,
                    message="长视频分段 (MultiDiffusion) 不支持 CFG > 1.0，必须将 CFG 设为 1.0 或关闭分段。",
                    fix_label="CFG 归 1.0",
                    fix_patch={"cfg": 1.0},
                )
        else:
            if eff_cfg > 1.0:
                eff_cfg = 1.0
                _add_conflict(
                    conflicts,
                    cid="auto_window_cfg_downgrade",
                    layer="L4",
                    severity="warn",
                    hard=False,
                    message="分段渲染不支持 CFG > 1.0，执行时已自动降回 CFG=1.0。",
                    fix_label="同步 CFG=1.0",
                    fix_patch={"cfg": 1.0},
                )
            if has_dwd:
                use_window = False
                vplan["use_window"] = False
                actual_windows = 1

    # Prompt-beat vs Window consistency foolproofing
    if req.window_mode == "auto" and prompt_beats >= 2 and has_dwd:
        _add_conflict(
            conflicts,
            cid="dwd_ignores_prompt_beats",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"当前预计分 {prompt_beats} 段，但 pi-H3 DWD 模式不支持分段，将整段一次直出；如需分段请切换 LightX2V / Pika / CZX 流派。",
            fix_label="切回 LightX2V 8步",
            fix_patch={"recipe_id": "builtin_lightx2v8"},
        )
    elif req.window_mode == "off" and prompt_beats >= 2:
        _add_conflict(
            conflicts,
            cid="single_pass_with_prompt_beats",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"当前设置预计分 {prompt_beats} 段，但分段模式为「关闭（整段一次直出）」，不会分段；如需分段请把「长视频分段模式」切回「智能」。",
            fix_label="切回智能模式",
            fix_patch={"window_mode": "auto"},
        )
    elif use_window and prompt_beats >= 2 and actual_windows != prompt_beats:
        ideal_wf, ideal_wo = compute_window_for_beats(frames, prompt_beats, wo)
        ideal_cnt = count_h3_windows(frames, ideal_wf, ideal_wo)
        if ideal_cnt == prompt_beats:
            _add_conflict(
                conflicts,
                cid="window_beat_count_mismatch",
                layer="L4",
                severity="warn",
                hard=False,
                message=f"预计分 {prompt_beats} 段，但当前分段帧数 ({wf}/{wo}f) 会拆成 {actual_windows} 段，段数不匹配。",
                fix_label=f"对齐为 {prompt_beats} 段 ({ideal_wf}/{ideal_wo}f)",
                fix_patch={"window_frames": ideal_wf, "window_overlap": ideal_wo},
            )
        else:
            _add_conflict(
                conflicts,
                cid="window_beat_count_mismatch",
                layer="L4",
                severity="warn",
                hard=False,
                message=f"当前时长 {frames}f（{frames/24.0:.1f}s）最多拆出 {actual_windows} 段（单段下限 73f），达不到预计的 {prompt_beats} 段；可拉长视频时长，或在「分段帧数」里调小单段帧数。",
            )
    elif not use_window and frames / 24.0 > 22.0:
        _add_conflict(
            conflicts,
            cid="long_single_pass_advisory",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"当前 {frames/24.0:.1f}s 为单段剧情，生成时系统会自动判断显存，需要时自动拆成多个递进镜头分段，无需手动干预。",
        )

    # Spark warmup / dense high-load warning
    mp_sec = (tw * th / 1_000_000.0) * (frames / 24.0)
    if mp_sec >= 6.0 and (spark_off or (req.spark_warmup is not None and req.spark_warmup >= 0.1)):
        _add_conflict(
            conflicts,
            cid="high_load_dense_attn",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"高像素长视频 ({tw}×{th} · {frames}帧) 下关闭 Spark 或开启 spark-warmup={req.spark_warmup} 会让前几步走 O(N²) 稠密注意力，显著推高显存与耗时。",
            fix_label="清空 warmup 走全稀疏加速",
            fix_patch={"spark_mode": "on", "spark_warmup": None},
        )

    # L5: Small-GPU resident=0 activation floor guard (warns before Tela is forced into internal windowing or OOM!)
    if vplan.get("stream_floor_tight"):
        cur_mp = (tw * th) / 1_000_000.0
        target_mp = "0.4" if vram_gb <= 7.0 else "0.5"
        fix_kw = (
            {"fix_label": f"降到 {target_mp} MP 安全档", "fix_patch": {"mp": target_mp}}
            if cur_mp > float(target_mp) + 0.08
            else {}
        )
        _add_conflict(
            conflicts,
            cid="small_vram_single_pass_tight",
            layer="L5",
            severity="warn",
            hard=False,
            message=(
                f"当前 {vram_gb:.0f}G 显存按块流式预算为 {vplan['vram_budget']}，"
                f"{cur_mp:.2f}MP × {frames/24.0:.1f}s 的块流式工作底噪约需 ~{vplan['est_stream_floor_gb']}G，已超预算。"
                "可在「视频时长」卡片把分段帧数调小（多分几段），或降低分辨率档位；若显存实际富余，点「继续生成」即可。"
            ),
            **fix_kw,
        )

    # Audio arg resolution (lightweight for preview; probes file during execution)
    audio_arg = req.audio_mode or "generate"
    # 旧快照/旧配方里的 "auto" 是「随模型自动」语义，tela 0.5.19 会把它当成参考路径解析并报
    # unsupported --ref extension '' in 'auto'；视频任务统一落为官方关键字 generate。
    if audio_arg == "auto":
        audio_arg = "generate"
    if audio_arg == "custom_file":
        if req.audio_file.strip():
            audio_arg = req.audio_file.strip()
        else:
            audio_arg = "generate"
    elif audio_arg == "forced" and not vid_refs:
        audio_arg = "generate"
    # tela 多说话人路径：两轨及以上参考音频绑定为 <Audio 1..N>，自动切 --audio generate。
    if len(aud_refs) >= 2 and audio_arg not in ("generate", "none"):
        audio_arg = "generate"
    # tela 多视频融合：多段参考视频的音轨绑定为 <Audio 1..J>，默认 --audio generate。
    if len(vid_refs) >= 2 and audio_arg not in ("generate", "none"):
        audio_arg = "generate"

    # Model files may live in any configured directory. Convert the resolved
    # filenames to absolute paths so tela loads them regardless of which root
    # --models points at (all model dirs are equivalent).
    # 新手模式 auto_light_pair：底座为 int4 时，文本编码器也优先选已安装的 int4，
    # 并把视频 VAE 固定到官方小体积 INT8 档（video_vae_int8_convrot，2.81G，而非 fp16 5.21G）。
    # 仅影响本条请求的副本 req，不写回全局配置，也不影响其他页面。
    if getattr(req, "auto_light_pair", False) and not str(getattr(req, "text_encoder", "") or "").strip():
        try:
            _light_scan = _scan_all_model_dirs(str(cfg.get("models_dir", "") or ""), cfg=cfg)
        except Exception:
            _light_scan = {}
        _tes = [str(t.get("filename", "")) for t in (_light_scan.get("available_text_encoders") or []) if isinstance(t, dict)]
        _te_pick = ""
        if prefer_prec == "int4":
            _te_pick = next((f for f in _tes if "qwen3vl" in f.lower() and "int4" in f.lower()), "")
            if not _te_pick:
                _te_pick = next((f for f in _tes if "qwen3vl" in f.lower() and ("nvfp4" in f.lower() or "int8" in f.lower())), "")
        if _te_pick:
            req = req.model_copy(update={"text_encoder": _te_pick})
    if getattr(req, "auto_light_pair", False) and prefer_prec == "int4":
        _v_upd = {}
        if str(getattr(req, "vae_enc_quant", "") or "auto").strip().lower() == "auto":
            _v_upd["vae_enc_quant"] = "int8"
        if str(getattr(req, "vae_dec_quant", "") or "auto").strip().lower() == "auto":
            _v_upd["vae_dec_quant"] = "int8"
        if _v_upd:
            req = req.model_copy(update=_v_upd)

    ckpt_arg = abs_model_path(effective_ckpt, cfg, "diffusion_models", "upscale_models")
    lora_arg = abs_model_path(effective_lora, cfg, "loras")
    lora2_arg = abs_model_path(req.lora2, cfg, "loras")
    dwd_arg = abs_model_path(resolved_dwd, cfg, "loras", "model_patches")
    text_enc_arg = resolve_text_encoder(req.text_encoder, cfg)
    # 专业模式「VAE 模型」：自动=沿用引擎默认解析；显式选择传绝对路径；缺 VAE 时生成前硬阻断。
    video_vae_arg, audio_vae_arg = _check_video_vae_requirements(req, cfg, conflicts)

    # Build real command
    flags = select_quant_and_lora_flags(
        effective_ckpt,
        lora_arg,
        vram_gb,
        policy,
        gpu_cc=gpu_cc,
        dit_quant=req.dit_quant,
        attn_quant=req.attn_quant,
        vae_enc_quant=req.vae_enc_quant,
        vae_dec_quant=req.vae_dec_quant,
        cuda_graph=req.cuda_graph,
        ref_vlm_drop=req.ref_vlm_drop,
        ref_cache=req.ref_cache,
        remake_mode=remake_mode,
        pins_csv=pins_csv if remake_mode else "",
        keyframe_until=0.9,
        lora_strength=req.lora_strength,
        lora_mode=req.lora_mode,
        lora_sigma=getattr(req, "lora_sigma", ""),
        lora_blocks=getattr(req, "lora_blocks", ""),
        lora2_file=lora2_arg,
        lora2_strength=req.lora2_strength,
        dwd_adapter=dwd_arg,
        steps=req.steps,
        sampler=req.sampler,
        cfg=eff_cfg,
        shift=req.shift,
        knots=valid_knots,
        spark_mode=req.spark_mode,
        spark_tau=req.spark_tau,
        spark_warmup=req.spark_warmup,
        spark_min_rows=req.spark_min_rows,
        spark_topk=req.spark_topk,
        step_cache=req.step_cache,
        step_cache_thresh=req.step_cache_thresh,
        text_encoder=text_enc_arg,
        is_video=True,
        explicit_vram_budget=vplan["vram_budget"],
        vram_budget_off=str(vplan.get("vram_budget_mode") or "") == "off",
    )

    cmd = [
        str(TELA_EXE),
        "render",
        *_device_cli_flags(doc, cfg),
        "--checkpoint",
        ckpt_arg,
        *flags,
        "--size",
        target_size,
        "--frames",
        str(frames),
        "--audio",
        audio_arg,
        "--crf",
        str(max(0, min(51, int(req.crf if req.crf is not None else 16)))),
        "--pix-fmt",
        req.pix_fmt if req.pix_fmt in ("yuv420p", "yuv444p") else "yuv420p",
        "--seed",
        str(req.seed),
    ]

    # 用户显式选择了 VAE：按绝对路径传给引擎（视频 VAE 同时用于解码与编码参考）。
    if video_vae_arg:
        cmd += ["--video-vae", video_vae_arg, "--video-vae-decode", video_vae_arg]
    if audio_vae_arg:
        cmd += ["--audio-vae", audio_vae_arg]

    if pins_csv and not remake_mode:
        # keyframe-until=0 让钉帧贯穿全部采样步；>0 会在窗口渲染下被引擎直接拒绝。
        # Viggle Remake 的 --pins / --keyframe-until 已由 select_quant_and_lora_flags 注入。
        cmd += ["--pins", pins_csv, "--keyframe-until", "0"]

    if eff_cfg > 1.0 and neg_prompt_arg:
        cmd += ["--prompt-neg", neg_prompt_arg]

    if use_window:
        w_rope = req.window_rope if req.window_rope in ("local", "global") else "local"
        w_blend = req.window_blend if req.window_blend in ("auto", "pin", "average", "warmup") else "warmup"
        cmd += ["--window-frames", str(wf), "--window-overlap", str(wo), "--window-rope", w_rope, "--window-blend", w_blend]
    elif vplan.get("single_pass_lock_wf", 0) > 0 and str(req.video_submode or "") != "shots":
        # 单段剧情整段直出：显式锁定整段窗口，阻止 tela 内部自动分窗重演提示词。
        # 分镜 (--shots) 模式由 storyboard 自行管时序，不注入此锁。
        cmd += ["--window-frames", str(vplan["single_pass_lock_wf"])]

    if submode == "fl2va":
        if req.first_frame.strip():
            cmd += ["--first-frame", req.first_frame.strip()]
        if req.last_frame.strip():
            cmd += ["--last-frame", req.last_frame.strip()]
    elif submode == "multiref":
        # Viggle Remake 官方要求 --ref 顺序为 [引导视频, 角色参考图, 其余参考]；
        # 普通多参考生成保持图片在前、视频在后。
        ordered = (vid_refs + img_refs + aud_refs) if remake_mode else (img_refs + vid_refs + aud_refs)
        mp_cap = _ref_size_cap(req, "0.92mp" if len(img_refs) <= 2 else "0.5mp")
        po = _ref_prompt_only(req)
        for it in ordered:
            if _is_video_path(it) or _is_audio_path(it):
                cmd += ["--ref", it]
            else:
                cmd += ["--ref", _ref_spec(it, mp_cap, po)]
    else:
        if img_refs:
            mp_cap = _ref_size_cap(req, "0.92mp")
            cmd += ["--ref", _ref_spec(img_refs[0], mp_cap, _ref_prompt_only(req))]

    if submode != "fl2va":
        if getattr(req, "refmods", None):
            for rm in req.refmods[:4]:
                nm = str(rm.get("name", "")).strip()
                if not nm:
                    continue
                # RefMod 模块可能在任意附加目录；裸名先解析绝对路径。
                nm = abs_model_path(nm, cfg, "refmods")
                st = max(0.0, min(1.0, float(rm.get("strength", 1.0) or 0)))
                cmd += ["--refmod", f"{nm}:{st:.2f}"]
        elif req.refmod.strip():
            strength = max(0.0, min(1.0, float(req.refmod_strength)))
            copies = max(1, min(4, int(req.refmod_copies or 1)))
            rm_name = abs_model_path(req.refmod.strip(), cfg, "refmods")
            cmd += ["--refmod", f"{rm_name}:{strength:.2f}:{copies}"]

    extra_tokens = parse_extra_cli_args(req.extra_args)
    conflicts.extend(_audit_extra_cli_args(extra_tokens, gpu_cc, tela_version=tela_ver))
    cmd += extra_tokens
    # 续写 + 窗口分段：引擎硬拒绝 guidance/slg/controlnet/:soft，逐项关闭后下发，
    # 避免用户同时在续写卡和高级参数里选了这些项导致 tela 直接报错。
    compat_req = req
    if has_extend and use_window:
        _mutex_patch: dict[str, Any] = {}
        _blockers: list[str] = []
        for _attr, _label, _val in (
            ("guidance", "可组合引导 guidance", ""),
            ("slg", "跳层引导 slg", ""),
            ("controlnet", "ControlNet", ""),
        ):
            _cur = str(getattr(req, _attr, "") or "").strip().lower()
            if _cur and _cur != "off":
                _blockers.append(_label)
                _mutex_patch[_attr] = _val
        if bool(getattr(req, "extend_soft", False)):
            _blockers.append("续写软锚点 :soft")
            _mutex_patch["extend_soft"] = False
        if _blockers:
            _add_conflict(
                conflicts,
                cid="extend_window_mutex",
                layer="L1",
                severity="warn",
                hard=False,
                message=f"视频续写与长视频分段同时开启时，引擎不支持 {'、'.join(_blockers)}，已自动关闭；过渡帧仍只在新视频的一端出现一次。",
                fix_label="关闭上述互斥参数",
                fix_patch=_mutex_patch,
            )
            compat_req = req.model_copy(update=_mutex_patch)
    append_compat_engine_flags(cmd, compat_req, audio_arg=audio_arg, with_audio_slice=True, cfg=cfg, doc=doc, conflicts=conflicts, segmented=bool(use_window))
    # 0.5.24 Latent 两段放大（SelfLift 二采）：生成时 two-stage，改 --size 为一采并注入 --latent-upscaler。
    latent_info = apply_video_latent_two_stage(
        cmd, req, cfg, doc, conflicts, target_size=target_size, use_window=bool(use_window),
    )
    append_preview_flag(cmd, req, cfg=cfg)
    _append_extra_loras(cmd, req, infer_ckpt_precision(effective_ckpt) in ("nvfp4", "int4"), cfg=cfg)
    if submode == "shots" and norm_shots:
        cmd += ["--shots", storyboard_arg]
    else:
        cmd += ["--prompt", prompt_arg]
    cmd += ["-o", out_path_str]

    has_hard_errors = any(c["severity"] == "error" and c["hard"] for c in conflicts)
    has_errors = any(c["severity"] == "error" for c in conflicts)
    has_warnings = any(c["severity"] == "warn" for c in conflicts)

    result = {
        "ok": not has_errors,
        "cmd": cmd,
        "cmd_display": _format_cmd_display(cmd),
        "effective": {
            "checkpoint": effective_ckpt,
            "ckpt_role": infer_ckpt_role(effective_ckpt),
            "ckpt_precision": infer_ckpt_precision(effective_ckpt),
            "text_encoder": str(text_enc_arg or "").split("/")[-1].split("\\")[-1],
            "lora": effective_lora,
            "lora_family": infer_lora_family(effective_lora),
            "dwd_adapter": resolved_dwd,
            "size": target_size,
            "latent_two_stage": latent_info,
            "frames": frames,
            "cfg": eff_cfg,
            "pins": pins_csv,
            "has_pins": bool(pins_csv),
            "use_window": use_window,
            "window_frames": wf,
            "window_overlap": wo,
            "prompt_beats": prompt_beats,
            "actual_windows": actual_windows,
            "auto_seg_note": auto_seg_note,
            "video_submode": submode,
            "shots": norm_shots,
            "shots_follow_first": bool(req.shots_follow_first),
            "vram_budget": vplan["vram_budget"],
            "audio_arg": audio_arg,
            "video_vae": (Path(video_vae_arg).name if video_vae_arg else "auto"),
            "audio_vae": (Path(audio_vae_arg).name if audio_vae_arg else "auto"),
            "ref_cache": req.ref_cache,
            "attn_quant": req.attn_quant,
            "gpu_device": int(doc.get("gpu_device") or 0),
            "gpu_count": int(doc.get("gpu_count") or 1),
            "gpu_name": str(doc.get("gpu_name") or ""),
        },
        "vram_plan": vplan,
        "conflicts": conflicts,
        "has_errors": has_errors,
        "has_hard_errors": has_hard_errors,
        "has_warnings": has_warnings,
    }
    _resolved = resolve_effective_sampler_steps(
        result["cmd"], lora=effective_lora,
        is_remake=bool(remake_mode),
        remake_mode=remake_mode,
    )
    result["effective"].update({
        "sampler_resolved": _resolved["sampler_label"],
        "steps_resolved": _resolved["steps_label"],
        "sampler_resolved_raw": _resolved["sampler"],
        "steps_resolved_raw": _resolved["steps"],
        "resolved_source": _resolved["source"],
    })
    return result


def compile_swap_plan(
    req: "SwapGenReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    *,
    target_size: str = "",
    clip_dur: float = 0.0,
    final_audio: str = "",
    guide_input_path_str: str = "<guide_video>",
    out_path_str: str = "outputs/videos/preview.mp4",
    prompt_arg: str = "@prompt.txt",
    neg_prompt_arg: str = "",
    is_preview: bool = False,
) -> dict[str, Any]:
    """Single source of truth for Video Swap (L0 -> L6 priority compiler + preview + execution)."""
    models_dir = cfg.get("models_dir", "")
    gpu_cc = int(doc.get("gpu_cc") or 0)
    tela_ver = str(doc.get("tela_version") or "")
    vram_gb = float(doc.get("vram_total_gb") or 0.0)
    vram_free_gb = float(doc.get("vram_free_gb") or 0.0)
    commit_avail_gb = float(doc.get("commit_avail_gb") or 0.0)
    policy = cfg.get("vram_policy", "auto")

    req_pane = (getattr(req, "pane", "") or "").strip().lower()
    is_avatar = req_pane == "avatar"
    is_motion = (not is_avatar) and (bool(getattr(req, "motion_transfer", False)) or (
        req_pane == "remake"
        and (getattr(req, "geometry_source", "") or "").strip().lower() == "image"
    ))
    # 数字人 = 静态角色图 + 音频驱动口型，没有视频引导，必须走 Ref2VA 多模态参考链路。
    # tela 的 --remake 硬性要求恰好 1 条 guide video（--ref <video.mp4>），
    # 直接复用换人/动作迁移的 Viggle Remake 会报 "remake mode requires a guide video"。
    if is_avatar:
        swap_engine = "ref2va"
        req = req.model_copy(update={"pins": "", "ref_cache": "off"})
    else:
        # 动作迁移默认由前端给出 Viggle Remake 视频画布 + <Picture 1> 人物与背景双替换契约；
        # 用户显式选择的 swap_engine / checkpoint / LoRA / 采样参数一律原样保留，不在此强制覆盖。
        swap_engine = (req.swap_engine or "ref2va").strip().lower()
        if swap_engine not in ("ref2va", "viggle_swap", "viggle_edit"):
            swap_engine = "ref2va"
    is_remake = swap_engine in ("viggle_swap", "viggle_edit")
    if is_remake:
        # Viggle Remake 独占链路：不继承视频生成页的 DnA 参考缓存；
        # 32B 编码器注入 2B Plato Key 会直接报 "PlatoKey source hidden dim 2048 != encoder hidden dim 5120"。
        upd = {"ref_cache": "off"}
        te_name = str(getattr(req, "text_encoder", "") or "").strip().lower()
        if not re.search(r"(?<![0-9])(?:2b|4b)(?![0-9])", te_name):
            upd["plato_key"] = ""
        req = req.model_copy(update=upd)

    if not target_size:
        asp = req.aspect if req.aspect and req.aspect != "auto" else "9:16"
        default_mp = "0.57" if is_remake else "0.98"
        target_size = resolve_video_size(asp, req.mp or default_mp, "")
    tw, th = [int(x) for x in target_size.split("x")]
    if clip_dur <= 0:
        clip_dur = 5.0 if req.duration_mode == "preview_5s" else 15.0
    frames = seconds_to_h3_frames(clip_dur)

    prefer_role = "remake_edit" if swap_engine == "viggle_edit" else ("remake_swap" if swap_engine == "viggle_swap" else "ref2va")
    final_ckpt, final_lora = resolve_auto_checkpoint_and_lora(
        models_dir,
        req.checkpoint,
        req.lora,
        prefer_role,
        gpu_cc=gpu_cc,
        prefer_precision=str(getattr(req, "prefer_tier", "") or "").strip().lower(),
        allow_missing_for_preview=is_preview,
        auto_accel_ladder=is_avatar,
    )
    conflicts, valid_knots = _validate_l0_l2_l3_common(
        task_kind="swap",
        submode=swap_engine,
        effective_ckpt=final_ckpt,
        effective_lora=final_lora,
        lora2_file="" if is_remake else req.lora2,
        lora_mode=req.lora_mode,
        dwd_adapter="",
        dit_quant=req.dit_quant,
        attn_quant=req.attn_quant,
        vae_dec_quant=req.vae_dec_quant,
        ref_cache=req.ref_cache,
        swap_engine=swap_engine,
        sampler=req.sampler if (is_remake and (req.sampler or "").strip() not in ("", "auto")) else ("euler" if is_remake else req.sampler),
        steps=req.steps if (is_remake and int(req.steps or 0) > 0) else (0 if is_remake else req.steps),
        knots_raw=req.knots,
        shift=req.shift if (is_remake and (req.shift or "").strip()) else ("" if is_remake else req.shift),
        cfg=float(req.cfg or 1.0) if (is_remake and float(req.cfg or 1.0) != 1.0) else (1.0 if is_remake else float(req.cfg or 1.0)),
        step_cache=req.step_cache if (is_remake and (req.step_cache or "").strip() not in ("", "off")) else ("off" if is_remake else req.step_cache),
        gpu_cc=gpu_cc,
        tela_version=tela_ver,
        models_dir=models_dir,
        expert_override=bool(req.expert_override),
    )
    if is_avatar and infer_ckpt_role(final_ckpt) in ("remake_swap", "remake_edit"):
        _add_conflict(
            conflicts,
            cid="avatar_needs_ref2va_ckpt",
            layer="L1",
            severity="error",
            hard=True,
            message="数字人是「静态人像 + 音频」驱动口型，不能使用 Viggle Remake 专用底座（它必须有参考视频）；请选用 Ref2VA 底座（如 minimax-h3-ref2va-int4.safetensors）。",
            fix_label="切为 Ref2VA 底座",
            fix_patch={"checkpoint": "auto", "swap_engine": "ref2va"},
        )

    extra_imgs = [p.strip() for p in req.extra_ref_images if p.strip()][:6]
    total_ref_imgs = 1 + len(extra_imgs)

    # Check Viggle Remake model availability & `--pins` validation
    pins_list: list[int] = []
    pins_csv = ""
    eff_keyframe_until = max(0.0, min(1.0, float(req.keyframe_until if req.keyframe_until is not None else 0.9)))
    if is_remake:
        if models_dir:
            scan_rm = _scan_all_model_dirs(models_dir, gpu_cc=gpu_cc)
            has_match = any(d["filename"] == final_ckpt for d in scan_rm.get("available_dit", []))
            if not has_match:
                _add_conflict(
                    conflicts,
                    cid="viggle_remake_ckpt_missing",
                    layer="L1",
                    severity="error",
                    hard=True,
                    message=f"本机未安装 Viggle Remake 底座 `{final_ckpt}`，请先在「模型管理」勾选 Viggle Remake 下载。",
                    fix_label="切回 Ref2VA 经典人物替换",
                    fix_patch={"swap_engine": "ref2va", "checkpoint": "auto"},
                )
        pins_list, pins_err = parse_and_validate_pins(req.pins)
        if pins_err:
            _add_conflict(
                conflicts,
                cid="invalid_pins",
                layer="L3",
                severity="error",
                hard=True,
                message=pins_err,
                fix_label="清空关键帧号",
                fix_patch={"pins": ""},
            )
        elif pins_list:
            pins_csv = pins_list_to_csv(pins_list)
            if len(pins_list) != total_ref_imgs:
                _add_conflict(
                    conflicts,
                    cid="pins_count_mismatch",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=f"关键帧号 (--pins {pins_csv}) 共有 {len(pins_list)} 个，但当前参考图共 {total_ref_imgs} 张；每个帧号须对应 1 张参考图。",
                    fix_label="清空关键帧号",
                    fix_patch={"pins": ""},
                )
            elif frames > 0 and any(x >= frames for x in pins_list if x >= 0):
                fix_kw = (
                    {"fix_label": "切为完整原视频", "fix_patch": {"duration_mode": "full"}}
                    if req.duration_mode == "preview_5s"
                    else {"fix_label": "清空关键帧号", "fix_patch": {"pins": ""}}
                )
                _add_conflict(
                    conflicts,
                    cid="pins_out_of_range",
                    layer="L3",
                    severity="error",
                    hard=True,
                    message=f"关键帧号 {max((x for x in pins_list if x >= 0), default=0)} 超出当前片段总帧数（约 {frames} 帧，合法范围 0..{max(0, frames - 1)}）。",
                    **fix_kw,
                )
        elif swap_engine == "viggle_edit":
            _add_conflict(
                conflicts,
                cid="viggle_edit_recommend_pins",
                layer="L3",
                severity="info",
                hard=False,
                message="Viggle 视频编辑模式通常配合 `--pins`（如 0 或 12,190）锚定修改后的关键帧；留空则按非锚定模式参考。",
            )
        if pins_csv and eff_keyframe_until > 0.0 and (req.ref_cache or "off").strip().lower() not in ("", "off"):
            _add_conflict(
                conflicts,
                cid="remake_pins_ref_cache_disabled",
                layer="L4",
                severity="info",
                hard=False,
                message="Viggle Remake 启用动态关键帧释放 (`--pins` + `keyframe-until > 0`) 时会自动跳过 `--ref-cache` 以确保画面稳定。",
            )

    spark_off = (req.spark_mode or "auto").strip().lower() == "off" or (
        not is_remake and (req.spark_mode or "auto").strip().lower() == "auto" and policy == "quality"
    )
    eff_cfg = float(req.cfg or 1.0)
    raw_wf = int(req.window_frames or 141)
    raw_wo = int(req.window_overlap or default_h3_overlap(raw_wf))

    # 自动分段胶囊开关：默认开启，按视频生成同一套显存档位/时长判据切窗；关闭则整段直出。
    eff_window_mode = (
        "off" if (is_remake or is_avatar or not bool(getattr(req, "auto_segment", True)))
        else str(req.window_mode or "auto")
    )
    swap_pbeats = 1
    swap_auto_note = ""
    if eff_window_mode == "auto":
        swap_pbeats, swap_auto_note = predict_auto_beats(
            prompt="", seconds=clip_dur, frames=frames,
            mp_val=(tw * th) / 1_000_000.0,
            ref_img_count=total_ref_imgs, has_video_ref=not is_avatar,
            submode="swap", window_mode="auto", has_dwd=False,
            doc=doc, dit_quant=req.dit_quant, is_swap=True,
        )

    vplan = evaluate_vram_and_window(
        vram_total_gb=vram_gb,
        vram_free_gb=vram_free_gb,
        commit_avail_gb=commit_avail_gb,
        ram_total_gb=float(doc.get("ram_total_gb") or 0.0),
        ram_avail_gb=float(doc.get("ram_avail_gb") or 0.0),
        ckpt_precision=infer_ckpt_precision(final_ckpt),
        dit_quant=req.dit_quant,
        width=tw,
        height=th,
        frames=frames,
        is_image=False,
        is_swap=True,
        has_video_ref=not is_avatar,
        ref_img_count=total_ref_imgs,
        cfg=eff_cfg,
        spark_off=spark_off,
        spark_warmup=req.spark_warmup,
        has_dwd=False,
        window_mode=eff_window_mode,
        prompt_beats=swap_pbeats,
        window_frames=raw_wf,
        window_overlap=raw_wo,
        vram_policy=policy,
        te_file=str(getattr(req, "text_encoder", "") or ""),
        vram_budget_mode=str(cfg.get("vram_budget_mode") or "recommended"),
        vram_budget_custom_gb=float(cfg.get("vram_budget_custom_gb") or 0.0),
    )

    use_window = bool(vplan["use_window"])
    wf = int(vplan["window_frames"])
    wo = int(vplan["window_overlap"])

    if eff_window_mode == "manual" and (raw_wf != wf or raw_wo != wo):
        _add_conflict(
            conflicts,
            cid="window_phase_snapped",
            layer="L4",
            severity="warn",
            hard=False,
            message=f"人物替换手动分段已自动对齐 17k+5 网格：{raw_wf}/{raw_wo} → {wf}/{wo} 帧。",
            fix_label=f"对齐为 {wf}/{wo}",
            fix_patch={"window_frames": wf, "window_overlap": wo},
        )

    if use_window and eff_cfg > 1.0:
        if eff_window_mode == "manual":
            _add_conflict(
                conflicts,
                cid="window_cfg_mutex",
                layer="L4",
                severity="error",
                hard=True,
                message="长视频分段人物替换不支持 CFG > 1.0。",
                fix_label="CFG 归 1.0",
                fix_patch={"cfg": 1.0},
            )
        else:
            eff_cfg = 1.0
            _add_conflict(
                conflicts,
                cid="auto_window_cfg_downgrade",
                layer="L4",
                severity="warn",
                hard=False,
                message="长视频自动分段不支持 CFG > 1.0，已自动降回 CFG=1.0。",
                fix_label="同步 CFG=1.0",
                fix_patch={"cfg": 1.0},
            )

    # Hard engine rule (tela.dll): windowed MultiDiffusion & Viggle Remake reject codec/pcrg ref_tokens!
    rtok = (req.ref_tokens or "full").strip().lower()
    want_codec = (not is_remake) and (req.use_codecopsd or rtok == "codec")
    want_pcrg = (not is_remake) and rtok.startswith("pcrg")
    eff_ref_tokens = "full"
    codec_file = Path(models_dir) / "loras" / "codecopsd_minimax_h3_ref2va.safetensors" if models_dir else Path()
    if want_codec or want_pcrg:
        if use_window:
            _add_conflict(
                conflicts,
                cid="window_reftokens_mutex",
                layer="L4",
                severity="warn",
                hard=False,
                message="长视频分段与参考 Token 裁剪（CodecOPSD / PCRG）引擎级互斥，执行时将自动回退全量参考 Token (full)。",
                fix_label="切回 full 参考 Token",
                fix_patch={"ref_tokens": "full"},
            )
            eff_ref_tokens = "full"
        elif want_codec:
            if doc.get("codec_gazer") is False:
                _add_conflict(
                    conflicts,
                    cid="codecopsd_no_gazer",
                    layer="L0",
                    severity="warn",
                    hard=False,
                    message="当前 Windows 版 tela 引擎未内置 CodecOPSD 码流分析器 (codec_gazer=false)，已自动回退 full；建议改用 `--ref-cache auto` 获取 1.45× 加速。",
                    fix_label="改用 DnA 参考缓存 (auto)",
                    fix_patch={"ref_tokens": "full", "ref_cache": "auto"},
                )
                eff_ref_tokens = "full"
            elif codec_file.is_file():
                eff_ref_tokens = "codec"
            else:
                _add_conflict(
                    conflicts,
                    cid="codecopsd_missing",
                    layer="L3",
                    severity="warn",
                    hard=False,
                    message="未安装 codecopsd_minimax_h3_ref2va.safetensors，将回退全量参考 Token (full)。",
                    fix_label="切回 full",
                    fix_patch={"ref_tokens": "full"},
                )
                eff_ref_tokens = "full"
        elif want_pcrg:
            eff_ref_tokens = rtok

    if vplan["anti_wddm_triggered"] and eff_window_mode == "off" and frames > wf and eff_cfg <= 1.0:
        _add_conflict(
            conflicts,
            cid="forced_single_pass_wddm_guard",
            layer="L5",
            severity="warn",
            hard=False,
            message=f"人物替换强制单次直出峰值约 {vplan['est_single_pass_gb']}G 超出安全显存 {vplan['safe_budget_gb']}G，已注入 `--vram-budget {vplan['vram_budget']}` 防 WDDM 假死。",
            fix_label="切回自动分段",
            fix_patch={"window_mode": "auto"},
        )
    if vplan.get("stream_floor_tight"):
        cur_mp = (tw * th) / 1_000_000.0
        target_mp = "0.4" if vram_gb <= 7.0 else "0.5"
        fix_kw = (
            {"fix_label": f"降到 {target_mp} MP 安全档", "fix_patch": {"mp": target_mp}}
            if cur_mp > float(target_mp) + 0.08
            else {}
        )
        _add_conflict(
            conflicts,
            cid="small_vram_single_pass_tight",
            layer="L5",
            severity="warn",
            hard=False,
            message=(
                f"当前 {vram_gb:.0f}G 显存按块流式预算为 {vplan['vram_budget']}，"
                f"人物替换单次激活的块流式底噪约需 ~{vplan['est_stream_floor_gb']}G，已超预算，建议降低分辨率档位或换 INT4/W4A8 底座。"
            ),
            **fix_kw,
        )

    ckpt_arg = abs_model_path(final_ckpt, cfg, "diffusion_models", "upscale_models")
    lora_arg = abs_model_path(final_lora, cfg, "loras")
    lora2_arg = abs_model_path(req.lora2, cfg, "loras")
    text_enc_arg = resolve_text_encoder(req.text_encoder, cfg)
    codec_lora_arg = abs_model_path("codecopsd_minimax_h3_ref2va.safetensors", cfg, "loras")

    flags = select_quant_and_lora_flags(
        final_ckpt,
        lora_arg,
        vram_gb,
        policy,
        gpu_cc=gpu_cc,
        dit_quant=req.dit_quant,
        attn_quant=req.attn_quant,
        vae_enc_quant=req.vae_enc_quant,
        vae_dec_quant=req.vae_dec_quant,
        cuda_graph=req.cuda_graph,
        ref_vlm_drop=req.ref_vlm_drop,
        ref_cache=req.ref_cache,
        remake_mode=swap_engine if is_remake else "",
        pins_csv=pins_csv,
        keyframe_until=eff_keyframe_until,
        lora_strength=req.lora_strength,
        lora_mode=req.lora_mode,
        lora_sigma=getattr(req, "lora_sigma", ""),
        lora_blocks=getattr(req, "lora_blocks", ""),
        lora2_file=lora2_arg,
        lora2_strength=req.lora2_strength,
        steps=req.steps,
        sampler=req.sampler,
        cfg=eff_cfg,
        shift=req.shift,
        knots=valid_knots,
        spark_mode=req.spark_mode,
        spark_tau=req.spark_tau,
        spark_warmup=req.spark_warmup,
        spark_min_rows=req.spark_min_rows,
        step_cache=req.step_cache,
        step_cache_thresh=req.step_cache_thresh,
        text_encoder=text_enc_arg,
        is_video=True,
        explicit_vram_budget=vplan["vram_budget"],
        vram_budget_off=str(vplan.get("vram_budget_mode") or "") == "off",
    )

    cmd = [
        str(TELA_EXE),
        "render",
        *_device_cli_flags(doc, cfg),
        "--checkpoint",
        ckpt_arg,
        *flags,
    ]
    if eff_ref_tokens == "codec":
        cmd += ["--lora", f"{codec_lora_arg}:1.0:ref", "--ref-tokens", "codec"]
    elif eff_ref_tokens.startswith("pcrg"):
        cmd += ["--ref-tokens", eff_ref_tokens]

    if req.ref_mask and req.ref_mask.strip():
        cmd += ["--ref-mask", req.ref_mask.strip()]

    img_cap = _ref_size_cap(req, "0.92mp" if not extra_imgs else "0.6mp")
    role_ref = req.role_image.strip() or "<role_image>"
    out_mp = round((tw * th) / 1_000_000.0, 2)
    guide_mp = _resolve_guide_mp(
        req.guide_mp,
        req.char_type,
        is_remake=is_remake,
        has_pins=bool(pins_csv),
        output_mp=out_mp,
    )
    guide_ref_spec = f"{guide_input_path_str}:{guide_mp}mp" if guide_mp else guide_input_path_str
    eff_audio = final_audio or ("forced" if req.audio_mode in ("auto", "forced", "") else req.audio_mode)

    extra_cap = _ref_size_cap(req, "0.5mp")
    if is_avatar:
        # 数字人（Ref2VA 音频驱动人像）：角色图作为 <Picture 1> 锁身份与场景，
        # 上传音频作为唯一的 <Audio 1> 驱动口型并由 --audio forced 1:1 复用；
        # 首帧由 --first-frame 钉住，绝不走 --remake / --pins（那需要 guide video）。
        cmd += ["--ref", _ref_spec(role_ref, img_cap, False)]
        for ep in extra_imgs:
            cmd += ["--ref", _ref_spec(ep, extra_cap, False)]
        aud_ref = str(getattr(req, "audio_ref", "") or "").strip()
        if aud_ref and Path(aud_ref).is_file():
            cmd += ["--ref", aud_ref]
    elif is_remake:
        # Official Viggle Remake `--remake on` expects [guide, sheets/pins] ref ordering.
        # Character sheets also need the same MP cap as Ref2VA refs; an uncapped 2MP+ sheet
        # dilutes the Qwen3-VL / DiT identity signal and can fall back to the guide performer.
        cmd += ["--ref", guide_ref_spec, "--ref", _ref_spec(role_ref, img_cap, False)]
        for ep in extra_imgs:
            cmd += ["--ref", _ref_spec(ep, extra_cap, False)]
    else:
        cmd += ["--ref", _ref_spec(role_ref, img_cap, _ref_prompt_only(req))]
        for ep in extra_imgs:
            cmd += ["--ref", _ref_spec(ep, extra_cap, _ref_prompt_only(req))]
        cmd += ["--ref", guide_ref_spec]

    _ff = str(getattr(req, "first_frame", "") or "").strip()
    if _ff and Path(_ff).is_file():
        cmd += ["--first-frame", _ff]

    if not is_remake:
        if getattr(req, "refmods", None):
            for rm in req.refmods[:4]:
                nm = str(rm.get("name", "")).strip()
                if not nm:
                    continue
                # RefMod 模块可能在任意附加目录；裸名先解析绝对路径。
                nm = abs_model_path(nm, cfg, "refmods")
                st = max(0.0, min(1.0, float(rm.get("strength", 1.0) or 0)))
                cmd += ["--refmod", f"{nm}:{st:.2f}"]
        elif req.refmod.strip():
            strength = max(0.0, min(1.0, float(req.refmod_strength)))
            copies = max(1, min(4, int(req.refmod_copies or 1)))
            rm_name = abs_model_path(req.refmod.strip(), cfg, "refmods")
            cmd += ["--refmod", f"{rm_name}:{strength:.2f}:{copies}"]

    cmd += [
        "--size",
        target_size,
    ]
    if is_avatar:
        # 数字人无视频引导，tela 默认只出 73 帧（3.0s）；必须显式下发 --frames 才能按目标音频时长出片。
        frames = seconds_to_h3_frames(clip_dur)
        while frames / 24.0 < clip_dur - 0.01:
            frames += 17
        cmd += ["--frames", str(frames)]
    cmd += [
        "--audio",
        eff_audio,
        "--crf",
        str(max(0, min(51, int(req.crf if req.crf is not None else 16)))),
        "--pix-fmt",
        req.pix_fmt if req.pix_fmt in ("yuv420p", "yuv444p") else "yuv420p",
        "--seed",
        str(req.seed),
    ]

    if eff_cfg > 1.0 and neg_prompt_arg:
        cmd += ["--prompt-neg", neg_prompt_arg]

    if use_window:
        w_rope = req.window_rope if req.window_rope in ("local", "global") else "local"
        w_blend = req.window_blend if req.window_blend in ("auto", "pin", "average", "warmup") else "warmup"
        cmd += ["--window-frames", str(wf), "--window-overlap", str(wo), "--window-rope", w_rope, "--window-blend", w_blend]

    extra_tokens = parse_extra_cli_args(req.extra_args)
    conflicts.extend(_audit_extra_cli_args(extra_tokens, gpu_cc, tela_version=tela_ver))
    cmd += extra_tokens
    append_compat_engine_flags(cmd, req, audio_arg=eff_audio, with_audio_slice=True, cfg=cfg, doc=doc, conflicts=conflicts, segmented=bool(use_window))
    append_preview_flag(cmd, req, cfg=cfg)
    _append_extra_loras(cmd, req, infer_ckpt_precision(final_ckpt) in ("nvfp4", "int4"), cfg=cfg)
    cmd += ["--prompt", prompt_arg, "-o", out_path_str]

    has_hard_errors = any(c["severity"] == "error" and c["hard"] for c in conflicts)
    has_errors = any(c["severity"] == "error" for c in conflicts)
    has_warnings = any(c["severity"] == "warn" for c in conflicts)

    result = {
        "ok": not has_errors,
        "cmd": cmd,
        "cmd_display": _format_cmd_display(cmd),
        "effective": {
            "checkpoint": final_ckpt,
            "ckpt_role": infer_ckpt_role(final_ckpt),
            "ckpt_precision": infer_ckpt_precision(final_ckpt),
            "lora": final_lora,
            "lora_family": infer_lora_family(final_lora),
            "size": target_size,
            "frames": frames,
            "cfg": eff_cfg,
            "use_window": use_window,
            "window_frames": wf,
            "window_overlap": wo,
            "actual_windows": count_h3_windows(frames, wf, wo) if use_window else 1,
            "auto_segment": bool(getattr(req, "auto_segment", True)),
            "auto_segment_beats": swap_pbeats,
            "auto_segment_note": swap_auto_note,
            "vram_budget": vplan["vram_budget"],
            "ref_tokens": eff_ref_tokens,
            "ref_cache": req.ref_cache,
            "attn_quant": req.attn_quant,
            "swap_engine": swap_engine,
            "motion_transfer": bool(is_motion),
            "motion_prompt_only": False,
            "pins": pins_csv,
            "keyframe_until": eff_keyframe_until if (is_remake and pins_csv) else 0.0,
            "guide_mp": guide_mp,
            "gpu_device": int(doc.get("gpu_device") or 0),
            "gpu_count": int(doc.get("gpu_count") or 1),
            "gpu_name": str(doc.get("gpu_name") or ""),
        },
        "vram_plan": vplan,
        "conflicts": conflicts,
        "has_errors": has_errors,
        "has_hard_errors": has_hard_errors,
        "has_warnings": has_warnings,
    }
    _resolved = resolve_effective_sampler_steps(
        result["cmd"], lora=final_lora,
        is_remake=bool(is_remake),
        remake_mode=str(getattr(req, "remake_mode", "") or ""),
    )
    result["effective"].update({
        "sampler_resolved": _resolved["sampler_label"],
        "steps_resolved": _resolved["steps_label"],
        "sampler_resolved_raw": _resolved["sampler"],
        "steps_resolved_raw": _resolved["steps"],
        "resolved_source": _resolved["source"],
    })
    return result


def compile_image_plan(
    req: "ImageGenReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    *,
    out_path_str: str = "outputs/images/preview.png",
    prompt_arg: str = "@prompt.txt",
    neg_prompt_arg: str = "",
    is_preview: bool = False,
) -> dict[str, Any]:
    """Single source of truth for Still Image generation (L0 -> L6 priority compiler + preview + execution)."""
    models_dir = cfg.get("models_dir", "")
    size = IMAGE_SIZE_MAP.get((req.aspect, req.megapixels), "1536x2720")
    tw, th = [int(x) for x in size.split("x")]
    gpu_cc = int(doc.get("gpu_cc") or 0)
    tela_ver = str(doc.get("tela_version") or "")
    vram_gb = float(doc.get("vram_total_gb") or 0.0)
    vram_free_gb = float(doc.get("vram_free_gb") or 0.0)
    commit_avail_gb = float(doc.get("commit_avail_gb") or 0.0)
    policy = cfg.get("vram_policy", "auto")

    final_ckpt, final_lora = resolve_auto_checkpoint_and_lora(
        models_dir,
        req.checkpoint,
        req.lora,
        "image",
        gpu_cc=gpu_cc,
        allow_missing_for_preview=is_preview,
    )
    img_vae = (req.image_vae or "auto").strip()
    refs = [r.strip() for r in req.ref_images if r.strip()]
    if not refs and req.ref_image.strip():
        refs = [req.ref_image.strip()]
    refs = refs[:9]

    conflicts, valid_knots = _validate_l0_l2_l3_common(
        task_kind="image",
        submode="image",
        effective_ckpt=final_ckpt,
        effective_lora=final_lora,
        lora2_file=req.lora2,
        lora_mode=req.lora_mode,
        dwd_adapter="",
        dit_quant=req.dit_quant,
        attn_quant=req.attn_quant,
        vae_dec_quant="int8",
        sampler=req.sampler,
        steps=req.steps,
        knots_raw=req.knots,
        shift=req.shift,
        cfg=float(req.cfg or 1.0),
        step_cache="off",
        gpu_cc=gpu_cc,
        tela_version=tela_ver,
        models_dir=models_dir,
        expert_override=bool(req.expert_override),
    )

    vplan = evaluate_vram_and_window(
        vram_total_gb=vram_gb,
        vram_free_gb=vram_free_gb,
        commit_avail_gb=commit_avail_gb,
        ram_total_gb=float(doc.get("ram_total_gb") or 0.0),
        ram_avail_gb=float(doc.get("ram_avail_gb") or 0.0),
        ckpt_precision=infer_ckpt_precision(final_ckpt),
        dit_quant=req.dit_quant,
        width=tw,
        height=th,
        frames=1,
        is_image=True,
        is_swap=False,
        has_video_ref=False,
        ref_img_count=len(refs),
        cfg=float(req.cfg or 1.0),
        spark_off=False,
        spark_warmup=None,
        has_dwd=False,
        window_mode="off",
        window_frames=141,
        window_overlap=39,
        vram_policy=policy,
        te_file=str(getattr(req, "text_encoder", "") or ""),
        vram_budget_mode=str(cfg.get("vram_budget_mode") or "recommended"),
        vram_budget_custom_gb=float(cfg.get("vram_budget_custom_gb") or 0.0),
    )

    ckpt_arg = abs_model_path(final_ckpt, cfg, "diffusion_models", "upscale_models")
    lora_arg = abs_model_path(final_lora, cfg, "loras")
    lora2_arg = abs_model_path(req.lora2, cfg, "loras")
    text_enc_arg = resolve_text_encoder(req.text_encoder, cfg)
    img_vae_arg = abs_model_path(img_vae, cfg, "vae", "upscale_models")

    flags = select_quant_and_lora_flags(
        final_ckpt,
        lora_arg,
        vram_gb,
        policy,
        gpu_cc=gpu_cc,
        dit_quant=req.dit_quant,
        attn_quant=req.attn_quant,
        cuda_graph=req.cuda_graph,
        lora_strength=req.lora_strength,
        lora_mode=req.lora_mode,
        lora_sigma=getattr(req, "lora_sigma", ""),
        lora_blocks=getattr(req, "lora_blocks", ""),
        lora2_file=lora2_arg,
        lora2_strength=req.lora2_strength,
        steps=req.steps,
        sampler=req.sampler,
        cfg=float(req.cfg or 1.0),
        shift=req.shift,
        knots=valid_knots,
        text_encoder=text_enc_arg,
        is_video=False,
        explicit_vram_budget=vplan["vram_budget"],
        vram_budget_off=str(vplan.get("vram_budget_mode") or "") == "off",
    )

    cmd = [
        str(TELA_EXE),
        "render",
        *_device_cli_flags(doc, cfg),
        "--checkpoint",
        ckpt_arg,
        "--image-vae",
        img_vae_arg,
        *flags,
        "--size",
        size,
        "--frames",
        "1",
        "--audio",
        "none",
        "--seed",
        str(req.seed),
    ]
    if float(req.cfg or 1.0) > 1.0 and neg_prompt_arg:
        cmd += ["--prompt-neg", neg_prompt_arg]
    if refs:
        mp_cap = _ref_size_cap(req, "0.92mp" if len(refs) <= 2 else "0.5mp")
        po = _ref_prompt_only(req)
        for rp in refs:
            cmd += ["--ref", _ref_spec(rp, mp_cap, po)]

    extra_tokens = parse_extra_cli_args(req.extra_args)
    conflicts.extend(_audit_extra_cli_args(extra_tokens, gpu_cc, tela_version=tela_ver))
    # 原生 H3-Image 底座内置 6 步 PDD：叠加 LoRA 里若混入加速/蒸馏 LoRA 也要拦，
    # 与 _validate_l0_l2_l3_common 的主 LoRA 红线保持一致（4step turbo 曾被误判 style 漏网）。
    if "image" in infer_ckpt_role(final_ckpt) and getattr(req, "loras", None):
        for extra_lora in req.loras:
            if not isinstance(extra_lora, dict):
                continue
            if is_distill_accel_lora(str(extra_lora.get("file", ""))):
                conflicts.append({
                    "id": "video_lora_on_image_ckpt", "layer": "L3", "severity": "warn",
                    "hard": False, "allow_try": True,
                    "message": f"原生 H3-Image 生图底座已内置 6 步 PDD，叠加 LoRA 里的视频加速 LoRA (`{extra_lora.get('file')}`) 可能冲突；仍可直接尝试，若异常建议移除。",
                    "fix_label": "移除该加速 LoRA", "fix_patch": {}, "expert_override": False,
                })

    cmd += extra_tokens
    append_compat_engine_flags(cmd, req, cfg=cfg, doc=doc, conflicts=conflicts)  # 图像生成无音频片段锁
    append_preview_flag(cmd, req, cfg=cfg)
    _append_extra_loras(cmd, req, infer_ckpt_precision(final_ckpt) in ("nvfp4", "int4"), cfg=cfg)
    # 0.5.24 原生图像编辑（Ideogram 4.6 masked inpaint / H3 i2i 局部重绘）。
    # 这些 flag 在 0.5.21+ 已有，用 canvas_latent 能力门控（老 20 系 fork 不注入）。
    if engine_supports("canvas_latent"):
        cv = str(getattr(req, "canvas", "") or "").strip()
        if cv and Path(cv).is_file():
            cmd += ["--canvas", cv]
        mk = str(getattr(req, "mask", "") or "").strip()
        if mk and Path(mk).is_file():
            cmd += ["--mask", mk]
        dn = getattr(req, "denoise", None)
        if dn is not None and 0.0 <= float(dn) <= 1.0:
            cmd += ["--denoise", f"{float(dn):g}"]
        dd = str(getattr(req, "diff_diffusion", "auto") or "auto").strip().lower()
        if dd in ("on", "off"):
            cmd += ["--diff-diffusion", dd]
        sb = str(getattr(req, "snapback", "") or "").strip().lower()
        if sb in ("on", "off"):
            cmd += ["--snapback", sb]
    cmd += ["--prompt", prompt_arg, "-o", out_path_str]

    has_hard_errors = any(c["severity"] == "error" and c["hard"] for c in conflicts)
    has_errors = any(c["severity"] == "error" for c in conflicts)
    has_warnings = any(c["severity"] == "warn" for c in conflicts)

    result = {
        "ok": not has_errors,
        "cmd": cmd,
        "cmd_display": _format_cmd_display(cmd),
        "effective": {
            "checkpoint": final_ckpt,
            "ckpt_role": infer_ckpt_role(final_ckpt),
            "ckpt_precision": infer_ckpt_precision(final_ckpt),
            "lora": final_lora,
            "lora_family": infer_lora_family(final_lora),
            "size": size,
            "frames": 1,
            "cfg": float(req.cfg or 1.0),
            "use_window": False,
            "vram_budget": vplan["vram_budget"],
            "gpu_device": int(doc.get("gpu_device") or 0),
            "gpu_count": int(doc.get("gpu_count") or 1),
            "gpu_name": str(doc.get("gpu_name") or ""),
        },
        "vram_plan": vplan,
        "conflicts": conflicts,
        "has_errors": has_errors,
        "has_hard_errors": has_hard_errors,
        "has_warnings": has_warnings,
    }
    _resolved = resolve_effective_sampler_steps(result["cmd"], lora=final_lora)
    result["effective"].update({
        "sampler_resolved": _resolved["sampler_label"],
        "steps_resolved": _resolved["steps_label"],
        "sampler_resolved_raw": _resolved["sampler"],
        "steps_resolved_raw": _resolved["steps"],
        "resolved_source": _resolved["source"],
    })
    return result


# ==============================================================================
# Native Upscaler (RelayVSR / SeedVR2) — standalone upscale task
# ==============================================================================
def _add_upscale_conflict(
    conflicts: list[dict[str, Any]], cid: str, severity: str, message: str,
    *, hard: bool = False, fix_label: str = "", fix_patch: dict[str, Any] | None = None,
) -> None:
    conflicts.append({
        "id": cid, "layer": "L0", "severity": severity, "hard": hard,
        "message": message, "fix_label": fix_label, "fix_patch": fix_patch,
    })


def build_upscale_spec(
    req: "UpscaleReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    conflicts: list[dict[str, Any]],
) -> tuple[str, str]:
    """Builds a validated `--upscaler <name|path>[:modifiers]` spec and reports the family."""
    raw = (req.upscaler or "off").strip()
    low = raw.lower()
    if not raw or low in ("off", "none"):
        return "", ""
    tela_ver = str(doc.get("tela_version") or "")
    if not engine_supports("upscaler"):
        _add_upscale_conflict(
            conflicts, "upscaler_requires_0519", "error",
            f"内置超分 (--upscaler RelayVSR / SeedVR2) 需 tela 0.5.19+，当前引擎为 {tela_ver or '未知'}，请升级。",
            hard=True,
        )

    # Resolve friendly alias to a concrete file/name from the scanned catalog (if installed).
    models_dir = cfg.get("models_dir", "")
    scan = _scan_all_model_dirs(models_dir, gpu_cc=int(doc.get("gpu_cc") or 0), cfg=cfg)
    ups = scan.get("available_upscalers") or []
    is_relay = low in ("relayvsr", "relayvsr-x2", "relayvsr-x4") or "relayvsr" in low
    # tela 0.5.20：relayvsr-x4 需匹配 ×4 底座（variant=x4），relayvsr/relayvsr-x2 匹配 ×2。
    relay_x4 = is_relay and ("x4" in low or "4x" in low)
    fam = "relayvsr" if is_relay else "seedvr2"
    matched: dict[str, Any] = {}
    if not Path(raw).is_file():
        for u in ups:
            ufam = str(u.get("family") or "").lower()
            uvar = str(u.get("variant") or "").lower()
            fn_low = str(u.get("filename") or "").lower()
            if raw == fn_low or raw == Path(fn_low).name:
                matched = u
                break
            if is_relay and ufam == "relayvsr":
                uv = str(u.get("variant") or "").lower()
                if relay_x4 and uv != "x4":
                    continue
                if not relay_x4 and uv == "x4":
                    continue
                matched = u
                break
            if low in ("seedvr2-3b", "seedvr2_3b") and ufam == "seedvr2" and uvar == "3b":
                matched = u
                break
            if low in ("seedvr2-7b", "seedvr2_7b", "seedvr2-7b-sharp") and ufam == "seedvr2" and uvar == "7b":
                matched = u
                break
        if not matched and low in ("seedvr2", "seedvr2-3b", "seedvr2_7b"):
            for pref in ("3b", "7b"):
                for u in ups:
                    if str(u.get("family") or "").lower() == "seedvr2" and str(u.get("variant") or "").lower() == pref:
                        matched = u
                        break
                if matched:
                    break
        if not matched:
            for u in ups:
                if low != "seedvr2" and low in str(u.get("filename") or "").lower():
                    matched = u
                    break

    has_ckpt = bool(matched) or Path(raw).is_file()
    if engine_supports("upscaler") and not has_ckpt and low in (
        "relayvsr", "relayvsr-x2", "relayvsr-x4", "seedvr2", "seedvr2-3b", "seedvr2-7b"
    ):
        fam_label = ("RelayVSR ×4" if relay_x4 else "RelayVSR ×2") if is_relay else (
            "SeedVR2 7B" if "7b" in low else "SeedVR2 3B"
        )
        _add_upscale_conflict(
            conflicts, "upscaler_ckpt_missing", "error",
            f"未安装 {fam_label} 放大模型，请先在「模型管理」下载后再超分。",
            hard=True,
        )

    if matched:
        base = str(matched.get("abs_path") or abs_model_path(
            str(matched.get("filename") or raw), cfg, "diffusion_models", "upscale_models"
        ) or raw).replace("\\", "/")
    elif Path(raw).is_file():
        base = str(raw).replace("\\", "/")
    else:
        base = low if low in ("relayvsr", "relayvsr-x2", "relayvsr-x4", "seedvr2", "seedvr2-3b", "seedvr2-7b") else raw.replace("\\", "/")

    # tela 0.5.20 官方默认（docs/cli.md 10d + skills/tela/tasks/upscale.md）：
    #   detail=1.0(0..1) / interval=15 / color-fix=lab / batch=0(auto) /
    #   overlap=2 / tile=0(auto) / tile-overlap=64 / noise=1.0 / quant=auto(=INT8-ConvRot)。
    # 旧 UI 用 -1/0/auto 作「交给引擎」哨兵：归位到官方默认，避免注入 detail=-1 等非法值。
    detail = float(req.detail)
    if detail < 0:
        detail = 1.0
    interval = int(req.interval)
    if interval <= 0:
        interval = 15
    noise = float(req.noise)
    if noise < 0:
        noise = 1.0
    overlap = int(req.overlap)
    if overlap <= 0:
        overlap = 2
    tile_ov = int(req.tile_overlap)
    if tile_ov <= 0:
        tile_ov = 64
    color = (req.color_fix or "lab").strip().lower()
    if color == "auto":
        color = "lab"

    # 只注入偏离官方默认的 modifier；detail/interval 仅 RelayVSR 有效，
    # color-fix/batch/overlap/tile/tile-overlap/noise 仅 SeedVR2 有效。
    mods: list[str] = []
    if req.scale and abs(float(req.scale) - 2.0) > 1e-6:
        mods.append(f"x{float(req.scale):g}")
    quant = (req.quant or "auto").strip().lower()
    if quant in ("int8", "bf16"):
        mods.append(f"quant={quant}")
    if fam == "relayvsr":
        if abs(detail - 1.0) > 1e-6:
            mods.append(f"detail={detail:g}")
        if interval != 15:
            mods.append(f"interval={interval}")
    else:
        if color in ("wavelet", "adain", "off"):
            mods.append(f"color-fix={color}")
        if int(req.batch_size) > 0:
            mods.append(f"batch={int(req.batch_size)}")
        if overlap != 2:
            mods.append(f"overlap={overlap}")
        if int(req.tile) > 0:
            mods.append(f"tile={int(req.tile)}")
        if tile_ov != 64:
            mods.append(f"tile-overlap={tile_ov}")
        if abs(noise - 1.0) > 1e-6:
            mods.append(f"noise={noise:g}")
    if int(req.seed) >= 0:
        mods.append(f"seed={int(req.seed)}")

    spec = base + ("".join(f":{m}" for m in mods) if mods else "")
    return spec, fam


def build_latent_upscale_spec(
    req: "UpscaleReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    conflicts: list[dict[str, Any]],
) -> str:
    """0.5.24 latent 二采：构造 --latent-upscaler <name|path>[:x<scale>][:steps=1|2][:split=<sigma>]。

    与像素域 --upscaler 不同，latent 域由 TaoMate-RefVSR 做两段超分（低分辨率打底→高分辨率
    Euler 精修），需 taomate_upsampler + taomate_adapter(rank-128 LoRA) 配套。adapter 若已安装
    会自动以 --lora 注入（官方命令即如此），缺失时给 warning 但允许下发（引擎内嵌检测）。
    """
    raw = (req.latent_upscaler or "").strip()
    low = raw.lower()
    if not raw or low in ("off", "none"):
        return ""
    tela_ver = str(doc.get("tela_version") or "")
    if not engine_supports("latent_upscaler"):
        _add_upscale_conflict(
            conflicts, "latent_upscaler_requires_0524", "error",
            f"Latent 二采（--latent-upscaler TaoMate-RefVSR）需 tela 0.5.24+，当前引擎 {tela_ver or '未知'} 不支持。",
            hard=True,
        )
        return ""

    base = raw
    if low in ("taomate", "taomate-refvsr", "taomate_refvsr", "taomate2k"):
        # 友好别名 → 从 catalog 找 taomate upsampler 的实际路径。
        for item in MODEL_CATALOG:
            if item.get("id") == "taomate_upsampler":
                found = abs_model_path(item["filename"], cfg, "diffusion_models", "upscale_models")
                if found:
                    base = found
                    break
    elif not Path(raw).is_file():
        found = abs_model_path(raw, cfg, "diffusion_models", "upscale_models")
        if found:
            base = found

    mods: list[str] = []
    scale = float(req.scale or 2.0)
    if abs(scale - 2.0) > 1e-6:
        mods.append(f"x{scale:g}")
    steps = int(getattr(req, "latent_steps", 2) or 2)
    if steps in (1, 2) and steps != 2:
        mods.append(f"steps={steps}")
    split = str(getattr(req, "latent_split", "") or "").strip()
    if split:
        mods.append(f"split={split}")
    spec = str(base).replace("\\", "/") + ("".join(f":{m}" for m in mods) if mods else "")
    return spec


def compile_upscale_plan(
    req: "UpscaleReq",
    cfg: dict[str, Any],
    doc: dict[str, Any],
    *,
    out_path_str: str = "outputs/upscales/preview.png",
    is_preview: bool = False,
) -> dict[str, Any]:
    """Single source of truth for standalone native upscaling (preview + execution)."""
    conflicts: list[dict[str, Any]] = []
    src = (req.input_path or "").strip()
    if not src and not is_preview:
        _add_upscale_conflict(conflicts, "upscale_input_missing", "error", "请先选择要放大的图片或视频。", hard=True)
    if src and not Path(src).is_file():
        _add_upscale_conflict(conflicts, "upscale_input_not_found", "error", f"输入文件不存在：{src}", hard=True)

    latent_spec = build_latent_upscale_spec(req, cfg, doc, conflicts)
    is_latent = bool(latent_spec)
    spec, fam = ("", "latent") if is_latent else build_upscale_spec(req, cfg, doc, conflicts)
    extra_tokens = parse_extra_cli_args(req.extra_args)
    conflicts.extend(_audit_extra_cli_args(extra_tokens, int(doc.get("gpu_cc") or 0), tela_version=str(doc.get("tela_version") or "")))

    # 与其他 compile_*_plan 一致：cmd[0] 必须是可执行文件，否则 run_cmd 的 Popen 会 WinError 2。
    cmd: list[str] = [str(TELA_EXE), "render"]
    if src:
        cmd += ["--canvas", src] if is_latent else ["-i", src]
    if is_latent:
        cmd += ["--latent-upscaler", latent_spec]
        # TaoMate 需 rank-128 Ref2VA LoRA；已安装则自动以 --lora 加载（官方命令即如此）。
        adapter = abs_model_path("adapter.safetensors", cfg, "loras")
        if adapter and Path(adapter).is_file():
            cmd += ["--lora", f"{adapter}:1.0"]
    elif spec:
        cmd += ["--upscaler", spec]
    cmd += ["--crf", str(int(req.crf)), "--pix-fmt", (req.pix_fmt or "yuv420p").strip()]
    if int(req.seed) >= 0:
        cmd += ["--seed", str(int(req.seed))]
    cmd += extra_tokens
    # 显式打开 tela 预览 HUD。--preview 默认 auto（只在 TTY 下输出），而我们用管道
    # 捕获子进程输出，auto 会让视频超分全程零输出（日志空白、进度无法解析）。
    if "--preview" not in cmd:
        cmd += ["--preview", "on"]
    cmd += ["-o", out_path_str]

    has_errors = any(c["severity"] == "error" for c in conflicts)
    has_hard = any(c["severity"] == "error" and c["hard"] for c in conflicts)
    return {
        "ok": not has_errors,
        "cmd": cmd,
        "cmd_display": _format_cmd_display(cmd),
        "effective": {
            "upscaler": latent_spec if is_latent else spec,
            "family": fam,
            "mode": "latent" if is_latent else "pixel",
            "input": src,
            "scale": float(req.scale or 2.0),
            "crf": int(req.crf),
        },
        "conflicts": conflicts,
        "has_errors": has_errors,
        "has_hard_errors": has_hard,
        "has_warnings": any(c["severity"] == "warn" for c in conflicts),
    }


# ==============================================================================
# ComfyUI High-Value Parameter Extractor (API JSON + UI Workflow JSON)
# ==============================================================================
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


def _parse_comfy_workflow_json(raw_json: str, models_dir: str = "", gpu_cc: int = 0) -> dict[str, Any]:
    """Extracts ONLY quality-impacting H3 parameters from a ComfyUI API or UI workflow JSON.
    Ignores second-pass latent upscaling, tiny preview VAE (taeh3), VHS muxers, and UI glue nodes.
    """
    try:
        doc = json.loads(raw_json)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"JSON 格式无效，请确认粘贴了完整的 ComfyUI 工作流 JSON：{exc}") from exc

    if not isinstance(doc, dict):
        raise HTTPException(status_code=400, detail="ComfyUI JSON 根节点必须是对象")

    # Normalize BOTH API-format {id: {class_type, inputs, _meta}} AND UI-format {nodes: [...]}
    nodes: dict[str, dict[str, Any]] = {}
    if isinstance(doc.get("nodes"), list):
        for n in doc["nodes"]:
            if not isinstance(n, dict):
                continue
            nid = str(n.get("id", len(nodes)))
            ctype = str(n.get("type") or "")
            wvals = n.get("widgets_values") if isinstance(n.get("widgets_values"), list) else []
            title = str(n.get("title") or ctype)
            inputs: dict[str, Any] = {}
            # Map common UI widget positions to semantic keys
            if ctype == "ManualSigmas" and wvals:
                inputs["sigmas"] = wvals[0]
            elif ctype == "BlockSparseAttention" and len(wvals) >= 5:
                inputs["selection"] = wvals[0]
                inputs["selection.tau"] = wvals[1]
                inputs["start_percent"] = wvals[2]
                inputs["end_percent"] = wvals[3]
                if len(wvals) >= 6:
                    inputs["min_tokens"] = wvals[5]
            elif ctype == "KSamplerSelect" and wvals:
                inputs["sampler_name"] = wvals[0]
            elif ctype == "UNETLoader" and wvals:
                inputs["unet_name"] = wvals[0]
            elif ctype == "CLIPLoader" and wvals:
                inputs["clip_name"] = wvals[0]
            elif ctype in ("LoraLoader", "LoraLoaderModelOnly") and len(wvals) >= 2:
                inputs["lora_name"] = wvals[0]
                inputs["strength_model"] = wvals[1]
            elif ctype == "ResolutionSelector" and len(wvals) >= 2:
                inputs["aspect_ratio"] = wvals[0]
                inputs["megapixels"] = wvals[1]
            elif ctype in ("PrimitiveFloat", "PrimitiveInt") and wvals:
                inputs["value"] = wvals[0]
            elif ctype == "RandomNoise" and wvals:
                inputs["noise_seed"] = wvals[0]
            elif ctype in ("PrimitiveStringMultiline", "CLIPTextEncode") and wvals:
                inputs["value"] = wvals[0]
            elif ctype in ("ModelSamplingAuraFlow", "ModelSamplingSD3") and wvals:
                inputs["shift"] = wvals[0]
            elif ctype == "CFGGuider" and wvals:
                inputs["cfg"] = wvals[0]
            nodes[nid] = {"class_type": ctype, "inputs": inputs, "_meta": {"title": title}}
    else:
        for nid, node in doc.items():
            if isinstance(node, dict) and node.get("class_type"):
                nodes[str(nid)] = node

    if not nodes:
        raise HTTPException(status_code=400, detail="未在 JSON 中识别到有效的 ComfyUI 节点。")

    extracted: dict[str, Any] = {
        "prefer_role": "fl2va",
        "lora": "none",
        "lora_strength": 1.0,
        "sampler": "euler",
        "steps": 15,
        "cfg": 1.0,
        "shift": "",
        "knots": "",
        "spark_mode": "on",
        "spark_tau": None,
        "spark_warmup": None,
        "spark_min_rows": None,
        "step_cache": "off",
        "step_cache_thresh": 0.15,
        "aspect": "16:9",
        "mp": "0.5",
        "seconds": 15,
        "text_encoder": "",
        "seed": -1,
    }
    highlights: list[dict[str, str]] = []
    mapped_notes: list[str] = []
    ignored_notes: list[str] = []
    suggested_name = "导入的 ComfyUI 配方"
    extracted_prompt = ""

    scan = _scan_all_model_dirs(models_dir, gpu_cc=gpu_cc)
    installed_tes = {t["filename"].lower(): t["filename"] for t in scan.get("available_text_encoders", [])}
    installed_loras = {l["filename"].lower(): l["filename"] for l in scan.get("available_loras", [])}

    def _resolve_scalar(val: Any) -> Any:
        if isinstance(val, list) and len(val) >= 1 and str(val[0]) in nodes:
            src = nodes[str(val[0])]
            s_in = src.get("inputs") or {}
            if "value" in s_in:
                return _resolve_scalar(s_in["value"])
            if "values.a" in s_in:
                return _resolve_scalar(s_in["values.a"])
        return val

    # 1. ManualSigmas (pick primary first-pass starting >= 0.90; ignore 2nd-pass denoise sigmas!)
    sigma_candidates: list[tuple[float, str, str]] = []
    for nid, n in nodes.items():
        if n.get("class_type") == "ManualSigmas":
            raw_s = str((n.get("inputs") or {}).get("sigmas") or "").strip()
            title = str((n.get("_meta") or {}).get("title") or f"节点#{nid}")
            try:
                norm_s = validate_knots_csv(raw_s)
                first_v = float(norm_s.split(",")[0])
                sigma_candidates.append((first_v, norm_s, title))
            except Exception:
                pass
    if sigma_candidates:
        sigma_candidates.sort(key=lambda x: x[0], reverse=True)
        top_first, top_knots, top_title = sigma_candidates[0]
        extracted["knots"] = top_knots
        extracted["steps"] = len(top_knots.split(",")) - 1
        if top_title and top_title != "ManualSigmas":
            suggested_name = top_title.replace("{", "(").replace("}", ")")
        highlights.append({
            "key": "手动 Sigmas (--knots)",
            "value": f"{extracted['steps']} 步渐进曲线 ({top_knots[:42]}{'...' if len(top_knots) > 42 else ''})",
        })
        for fval, _, tname in sigma_candidates[1:]:
            ignored_notes.append(f"已忽略二采/重绘曲线「{tname}」(起始 σ={fval:g}，Tela 单次直出无需二采)")

    # 2. BlockSparseAttention -> Spark params
    for nid, n in nodes.items():
        if n.get("class_type") == "BlockSparseAttention":
            inp = n.get("inputs") or {}
            tau = inp.get("selection.tau")
            warmup = inp.get("start_percent")
            min_tok = inp.get("min_tokens")
            extracted["spark_mode"] = "on"
            if tau is not None:
                extracted["spark_tau"] = float(tau)
            if warmup is not None:
                extracted["spark_warmup"] = float(warmup)
            if min_tok is not None:
                extracted["spark_min_rows"] = int(min_tok)
            highlights.append({
                "key": "Spark 稀疏注意力",
                "value": f"开启 · tau={extracted['spark_tau']} · warmup={extracted['spark_warmup']} · min_rows={extracted['spark_min_rows']}",
            })
            break

    # 3. Sampler & Guider (BasicGuider vs CFGGuider)
    for nid, n in nodes.items():
        ct = n.get("class_type")
        inp = n.get("inputs") or {}
        if ct == "KSamplerSelect":
            raw_samp = str(inp.get("sampler_name") or "").lower()
            if raw_samp in ("lcm", "euler", "piflow"):
                extracted["sampler"] = raw_samp
                highlights.append({"key": "采样器", "value": raw_samp})
            elif raw_samp:
                extracted["sampler"] = "euler"
                mapped_notes.append(f"采样器 `{raw_samp}` 已自动映射为 Tela 原生 `euler`（配合同款 Sigmas 曲线还原节奏）")
                highlights.append({"key": "采样器 (已映射)", "value": f"{raw_samp} -> euler"})
        elif ct == "BasicGuider":
            extracted["cfg"] = 1.0
            highlights.append({"key": "CFG 引导", "value": "1.0 (无负面引导，单次前向)"})
        elif ct == "CFGGuider":
            cval = _resolve_scalar(inp.get("cfg"))
            if isinstance(cval, (int, float)):
                extracted["cfg"] = round(float(cval), 2)
                highlights.append({"key": "CFG 引导", "value": f"{extracted['cfg']}"})
        elif ct in ("ModelSamplingAuraFlow", "ModelSamplingSD3"):
            sval = _resolve_scalar(inp.get("shift"))
            if isinstance(sval, (int, float)):
                extracted["shift"] = f"{float(sval):g}"
                highlights.append({"key": "Shift 偏移", "value": extracted["shift"]})

    # 4. UNETLoader & LoRA & CLIPLoader
    for nid, n in nodes.items():
        ct = n.get("class_type")
        inp = n.get("inputs") or {}
        if ct == "UNETLoader":
            uname = str(inp.get("unet_name") or "")
            ulow = uname.lower()
            if "ref2va" in ulow or "singularity" in ulow:
                extracted["prefer_role"] = "ref2va"
            elif "image" in ulow:
                extracted["prefer_role"] = "image"
            else:
                extracted["prefer_role"] = "fl2va"
            if "fp8" in ulow:
                mapped_notes.append(
                    f"工作流主模型 `{Path(uname).name}` 为 FP8 格式，已自动映射为本机同系列 {extracted['prefer_role'].upper()} 模型 (NVFP4/INT4/INT8)"
                )
            highlights.append({"key": "底座路线", "value": extracted["prefer_role"].upper()})
        elif ct in ("LoraLoader", "LoraLoaderModelOnly"):
            lname = Path(str(inp.get("lora_name") or "")).name
            lstr = inp.get("strength_model", 1.0)
            try:
                lstr_val = round(float(lstr), 2)
            except Exception:
                lstr_val = 1.0
            if lname and lstr_val > 0.0:
                if lname.lower() in installed_loras:
                    extracted["lora"] = installed_loras[lname.lower()]
                else:
                    # Never silently attach an auto distillation LoRA onto a 10+ step native Sigmas workflow!
                    extracted["lora"] = "none" if (extracted.get("knots") and extracted.get("steps", 0) >= 10) else "auto"
                    mapped_notes.append(f"工作流引用 LoRA `{lname}` 本机未安装，已设为 {extracted['lora']}")
                extracted["lora_strength"] = lstr_val
                highlights.append({"key": "加速 LoRA", "value": f"{lname} (强度 {extracted['lora_strength']})"})
            elif lname and lstr_val <= 0.0:
                ignored_notes.append(f"已忽略强度为 0 的旁路 LoRA `{lname}`")
        elif ct == "CLIPLoader":
            cname = Path(str(inp.get("clip_name") or "")).name
            if cname:
                if cname.lower() in installed_tes:
                    extracted["text_encoder"] = installed_tes[cname.lower()]
                    highlights.append({"key": "文本编码器", "value": f"{cname} (本机已就绪)"})
                else:
                    extracted["text_encoder"] = ""
                    mapped_notes.append(f"工作流使用了 `{cname}`，本机暂未安装该变体，将使用默认 Qwen3-VL 编码器")

    # 5. Resolution, Duration, Seed & optional Prompt
    for nid, n in nodes.items():
        ct = n.get("class_type")
        inp = n.get("inputs") or {}
        title = str((n.get("_meta") or {}).get("title") or "")
        if ct == "ResolutionSelector":
            asp = _snap_aspect(str(inp.get("aspect_ratio") or "16:9"))
            try:
                mp_val = float(inp.get("megapixels") or 0.5)
            except Exception:
                mp_val = 0.5
            snapped_mp = _snap_mp(mp_val)
            extracted["aspect"] = asp
            extracted["mp"] = snapped_mp
            highlights.append({
                "key": "推荐画幅与像素",
                "value": f"{asp} · {snapped_mp} MP ({resolve_video_size(asp, snapped_mp)})",
            })
        elif ct == "MiniMaxH3ReferenceToVideo":
            len_val = _resolve_scalar(inp.get("length"))
            if isinstance(len_val, (int, float)):
                # If linked from PrimitiveFloat seconds, len_val is seconds (<= 180); if frames, divide by 24
                sec_est = int(round(len_val)) if len_val <= 180 else int(round(len_val / 24.0))
                if sec_est >= 2:
                    extracted["seconds"] = sec_est
                    highlights.append({"key": "推荐时长", "value": f"{sec_est} 秒 ({seconds_to_h3_frames(sec_est)} 帧)"})
        elif ct == "PrimitiveFloat" and ("时长" in title or "sec" in title.lower() or "duration" in title.lower()):
            v = inp.get("value")
            if isinstance(v, (int, float)) and 1 <= v <= 300:
                extracted["seconds"] = int(round(v))
        elif ct == "RandomNoise":
            sv = inp.get("noise_seed")
            if isinstance(sv, int):
                extracted["seed"] = sv
        elif ct == "PrimitiveStringMultiline" and not extracted_prompt:
            val = str(inp.get("value") or "").strip()
            if len(val) > 10:
                extracted_prompt = val

        # Record cleanly skipped non-Tela ComfyUI nodes
        if ct in ("ModelPreviewOverrideKJ", "ModelAttentionBackend", "VHS_VideoCombine", "LatentUpscale", "LatentUpscaleBy"):
            ignored_notes.append(f"已忽略 ComfyUI 专属节点 `{ct}` ({title})")
        elif "忽略" in ct or "Reroute" in ct:
            pass

    if not any(h["key"].startswith("加速 LoRA") for h in highlights):
        highlights.append({"key": "加速 LoRA", "value": "无 LoRA (原生满血去噪)"})

    return {
        "ok": True,
        "suggested_name": suggested_name,
        "params": extracted,
        "extracted_prompt": extracted_prompt,
        "highlights": highlights,
        "mapped": mapped_notes,
        "ignored": ignored_notes[:8],
    }


# ==============================================================================
# API Request Models
# ==============================================================================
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


class MediaRemoveReq(BaseModel):
    path: str = ""


class MediaClearReq(BaseModel):
    media_type: str = ""  # image=仅清图片；空=清全部媒体


class MediaOrderReq(BaseModel):
    names: list[str] = []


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
    system_prompt: str = prompt_system.DEFAULT_PROMPT
    custom_system_prompt: str = ""
    llm_max_tokens: int | None = None
    # 参考素材：llm_media_mode = off | compress | full
    llm_media_mode: str = "off"
    images: list[str] = []
    videos: list[str] = []


class SystemPromptSaveReq(BaseModel):
    name: str
    content: str = ""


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


class PromptItemReq(BaseModel):
    kind: str = "video"  # video | swap | image
    text: str = ""
    title: str = ""
    source: str = ""  # ai | "" (manual)


class Tela520Fields(BaseModel):
    """tela 0.5.20 新增参数，供 generate 请求共用（图片/视频/换装）。"""
    # 提交生成时的完整工作流快照，随作品 .meta.json 一起落盘，供「复用参数」按打开工作流恢复。
    workflow: dict[str, Any] | None = None
    spark_reblock_reuse: str = "auto"  # auto | on | off — Spark 重分块复用开关
    dials: list[dict[str, Any]] = []  # steering vectors: [{name, strength?, hold?}]
    controlnet: str = ""  # ControlNet 模型名/路径（需 control_image）
    controlnet_strength: float = 1.0
    controlnet_start: float | None = None
    controlnet_end: float | None = None
    control_image: str = ""  # --control 引导图/视频（深度/姿态/Canny）
    ref_prompt_only: bool = False  # --ref :prompt 仅提示词引用（跳过 VAE）
    ref_size_mode: str = "auto"  # auto | match | max（0.5.20 参考图尺寸模式）
    preview_enabled: bool = True  # 向后兼容：false → --preview off（preview_mode 缺省时生效）
    # 三模式：off=关闭 / linear=线性色块预览（零额外下载）/ neural=TAEH3 神经预览
    # （需引擎支持并已安装 9.9MB 解码器）。取值缺省时回退 preview_enabled。
    preview_mode: str = "linear"
    # 0.5.26：预览解码帧率 1..24，0=跟随引擎默认（不注入）。
    preview_fps: int = 0
    # 0.5.21/0.5.22 新增：可组合引导 / skip-layer 引导 / 元数据 / 离线 / refiner 常驻。
    # 默认空值（offline=False）时后端命令构造自动跳过，老请求体零影响。
    guidance: str = ""           # --guidance：linear/zero-star/apg/tcfg/norm=... 可组合
    slg: str = ""                # --slg：skip-layer guidance blocks[:scale][:range][:rescale]
    metadata: str = ""           # --metadata：embed | sidecar | none
    offline: bool = False        # --offline：禁止引擎联网下载
    refiner_residency: str = ""  # --refiner-residency：auto | host（host 约占 1.5GiB 内存）
    # 0.6.3 新增：首选 LoRA 的按步/按块门控（留空不追加后缀，老请求零影响）
    lora_sigma: str = ""         # :sigma=<lo>..<hi>，闭区间 [0,1]，自动强制 :branch
    lora_blocks: str = ""        # :blocks=<spec>，如 0..41 / 0,5..12
    # 成品命名模板（应用层生成文件名，非引擎 --name：本项目显式传 -o 完整路径，引擎 --name 不生效）。
    # 支持占位符 {ts} {size} {sec} {seed} {type}；扩展名自动补。留空用默认命名。
    name_template: str = ""
    # 0.5.24 新增：谱追踪粗到细 DCT 扩散（off | on | speed）与视频编码器。
    # spectral 是独占提速模式，与 window/guidance/slg/controlnet/canvas/mask 等互斥，后端注入时做冲突自检。
    spectral: str = "off"           # --spectral off | on | speed
    spectral_delta: float | None = None  # 可选 :<delta>[:<min_scale>]，None=用引擎默认
    spectral_min_scale: float | None = None
    video_codec: str = "auto"       # --video-codec libx264 | h264_nvenc | auto（auto=跟随引擎，老引擎不注入）
    video_preset: str = ""          # --video-preset <preset>，留空跟随引擎默认
    # 0.5.24 Latent 两段放大（SelfLift 二采 / TaoMate latent 精修）——生成时 two-stage，非独立超分。
    # 画布宽高即一采；--size 保持画布值不改写，二采目标尺寸由「画布×倍数」算出写进 spec 的 :size=。
    latent_mode: str = ""           # "" | off | split(二采) | refine(TaoMate) | upscale(纯放大)
    latent_model: str = ""          # latent_upscaler 模型名/路径；空按 mode 用默认（split=SelfLift 3D，refine=TaoMate）
    latent_s1: int = 6              # split：一采步数（--steps 应 = s1+s2）
    latent_s2: int = 2              # split：二采步数
    latent_lift_size: str = ""      # 二采目标 WxH（前端三联动算出，32 对齐）；空=按画布×倍数自动算
    latent_scale: float = 2.0       # 二采放大倍数（1 位小数），lift_size 缺省时按画布×此倍数算
    latent_split_sigma: str = ""    # :split=<sigma> 覆盖切分 sigma（必须低于一采末尾 sigma）
    latent_denoise: float | None = None  # refine 模式 :denoise=<d>（TaoMate 默认 0.5）
    latent_refine_steps: int = 2    # refine 模式 :steps=1|2（TaoMate Euler 步数）
    # 兼容旧 payload/工作流快照：以下两字段已弃用，后端不再参与尺寸计算。
    latent_low_size: str = ""
    latent_low_pct: float = 0.5


class ImageGenReq(Tela520Fields):
    checkpoint: str = "auto"
    lora: str = "none"
    lora_strength: float = 1.0
    lora_mode: str = "auto"
    lora2: str = ""
    lora2_strength: float = 1.0
    loras: list[dict[str, Any]] = []
    image_vae: str = "auto"  # auto | off | <filename>
    text_encoder: str = ""
    dit_quant: str = "auto"
    attn_quant: str = "auto"
    cuda_graph: str = "auto"
    prompt: str
    prompt_neg: str = ""
    keep_raw_prompt: bool = False
    aspect: str = "9:16"
    megapixels: str = "4mp"
    ref_image: str = ""
    ref_images: list[str] = []
    ref_size: str = "auto"  # 参考图分辨率：auto | <n>mp（0.2~8）—— 提高可改善身份相似度，代价是显存
    sampler: str = "auto"
    steps: int = 0
    cfg: float = 1.0
    shift: str = ""
    knots: str = ""
    seed: int = -1
    swiglu_quant: str = "on"  # on | off — 0.5.19 fused SwiGLU 激活量化开关
    preview_scale: float = 1.0  # 0.5..4 — 预览/最终 Kitty 图缩放
    ram_budget: str = ""  # "" | auto | <N>gb | <N>mb — 主机内存预算
    spill_dir: str = ""  # 主机内存 spill 目录
    plato_key: str = ""  # Plato Keys 投影校准文件路径
    upscaler: str = ""  # "" | off | <name|path>[:x<scale>] — RelayVSR/SeedVR2 放大
    upscaler_input: str = ""  # -i 输入（放大链的输入媒体路径）
    # 0.5.24 Ideogram 4.6 原生图像编辑（也适用于 H3 i2i 局部重绘：
    # --canvas 底图 --mask 遮罩[:feather] --denoise 0..1 --diff-diffusion --snapback）。
    canvas: str = ""          # --canvas <image|video|latent.safetensors>
    mask: str = ""            # --mask <path>[:invert|:grow=N|:feather=N]
    denoise: float | None = None  # --denoise 0..1，None=不注入
    diff_diffusion: str = "auto"  # --diff-diffusion auto|on|off
    snapback: str = ""        # --snapback on|off（Ideogram 零掩码编辑，默认跟随引擎）
    extra_args: str = ""
    expert_override: bool = False


class VideoGenReq(Tela520Fields):
    checkpoint: str = "auto"
    prefer_tier: str = ""  # 自动选模精度偏好：nvfp4 | int8 | int4（仅 checkpoint=auto 时生效，缺货自动回落）
    force_accel: bool = False  # 新手模式一键自动：底座为 auto 时强制搭配加速 LoRA，绝不回落到 25 步整段直出
    auto_light_pair: bool = False  # 仅新手模式自动配置：int4 底座联动 int4 文本编码器 + 小体积 INT8 视频 VAE
    prefer_lora_steps: int = 0  # 新手模式自动配置的加速 LoRA 步数偏好：画质优先=6、速度优先=4；0=不干预（仅 lora=auto 时生效）
    lora: str = "auto"
    vae: str = ""  # 新手模式手动配置：用户指定的视频 VAE 偏好（引擎默认按本地模型目录自动选择）
    video_vae: str = ""  # 专业模式「VAE 模型」：视频 VAE（文件名 / 绝对路径；空或 auto = 自动）
    audio_vae: str = ""  # 专业模式「VAE 模型」：音频 VAE（文件名 / 绝对路径；空或 auto = 自动）
    lora_strength: float = 1.0
    lora_mode: str = "auto"
    lora2: str = ""
    lora2_strength: float = 1.0
    loras: list[dict[str, Any]] = []
    dwd_adapter: str = ""
    text_encoder: str = ""
    dit_quant: str = "auto"
    attn_quant: str = "auto"
    vae_enc_quant: str = "auto"
    vae_dec_quant: str = "auto"
    cuda_graph: str = "auto"
    ref_vlm_drop: str = "auto"
    ref_cache: str = "off"  # off | auto | dna
    crf: int = 16
    pix_fmt: str = "yuv420p"
    prompt: str
    prompt_neg: str = ""
    keep_raw_prompt: bool = False
    shots: list[dict[str, Any]] = []  # storyboard shots: each has prompt / seconds|frames / chain ...
    shots_follow_first: bool = True  # shot 2+ inherit shot 1 sampling params
    video_submode: str = "standard"  # standard | multiref | fl2va | shots
    remake_mode: str = ""  # "" | viggle_swap | viggle_edit — 视频页详细参数开启 Viggle Remake（--remake on）
    refmod: str = ""  # baked character modulation: <name|path>[:strength[:copies]]
    refmod_strength: float = 1.0
    refmod_copies: int = 1
    refmods: list[dict[str, Any]] = []  # multiple RefMods: [{name, strength}] — each emits its own --refmod
    ref_image: str = ""
    ref_items: list[str] = []
    common_refs: list[str] = []  # 公共素材路径（所有视频片段共用同一套素材路径）
    ref_size: str = "auto"  # 参考图分辨率：auto | <n>mp（0.2~8）
    pins: str = ""  # 关键帧钉帧：与 --ref 图片逐项对应的帧号 CSV，none=该项不钉
    first_frame: str = ""
    last_frame: str = ""
    audio_file: str = ""
    aspect: str = "16:9"
    mp: str = "0.98"
    size: str = ""  # Optional fallback; aspect + mp takes priority when valid
    seconds: float = 5.0
    sampler: str = "auto"
    steps: int = 0
    cfg: float = 1.0
    shift: str = ""
    knots: str = ""
    spark_mode: str = "auto"  # auto | on | off
    spark_tau: float | None = None
    spark_warmup: float | None = None
    spark_min_rows: int | None = None
    spark_topk: float | None = None
    step_cache: str = "off"  # off | tea | taylor | reuse | reuse+tea
    step_cache_thresh: float | None = None
    window_mode: str = "auto"  # auto | off | manual
    window_frames: int = 141
    window_overlap: int | None = None
    window_blend: str = "warmup"  # auto | pin | average | warmup
    window_rope: str = "local"  # local | global
    audio_mode: str = "generate"  # generate | forced | custom_file | none
    audio_style: str = ""  # "" | ambient — 仅环境音效：裸提示词规范成官方三段式（画内音效 + non_diegetic_music: N/A），不加对白与配乐
    audio_slice: str = ""  # <start>-<end> — 0.5.19 音频片段对白锁，作用于 audio_file
    seed: int = -1
    swiglu_quant: str = "on"  # on | off
    preview_scale: float = 1.0  # 0.5..4
    ram_budget: str = ""  # "" | auto | <N>gb | <N>mb
    spill_dir: str = ""
    plato_key: str = ""
    upscaler: str = ""
    upscaler_input: str = ""
    # ===== tela 0.6.0 =====
    extend: str = ""             # --extend <path> 续写锚点：已有视频或 latent.safetensors
    extend_direction: str = "after"  # after=后向续写（取素材尾帧放新视频开头）/ before=前向续写（取素材首帧放新视频结尾）
    extend_frames: int = 0       # :<frames> 过渡帧数；0=引擎默认（UI 档位 22/39/56，默认 39）
    extend_frames_outside: bool = False  # True=过渡帧不计入续写时长，--frames 在续写帧数外额外加 extend_frames
    extend_at: int | None = None  # :at=<idx> 显式锚点位置；None=按 extend_direction 自动推导
    extend_dir: str = ""         # ""|head|tail 显式取帧端；空=按 extend_direction 自动推导
    extend_no_audio: bool = False  # :no-audio 不续接原音频（音画不对齐时自动补）
    extend_soft: bool = False    # :soft 允许任意帧数 / 搭配 latent 二采
    prefix_noise_aug: float | None = None  # --prefix-noise-aug <0..0.5> 冻结前缀加噪增强
    gpu_limit: str = ""          # --gpu-limit <10..100[%]|off|auto> 显存占用量上限（区别于 --vram-budget）
    qkv_chunk: str = ""          # --qkv-chunk auto|off|N；空=沿用默认 auto
    preload_codecs: str = ""     # --preload-codecs on|off；空=引擎默认（off）
    strict_fastpath: str = ""    # --strict-fastpath on|off：快路径静默回退时直接报错（调试用）
    save_request: str = ""       # --save-request <path.safetensors> 导出可复现请求
    latent_save_mode: str = "off"  # 保存 Latent 三档：off 不保存 / both 同时保存 / only 只保存
    extra_args: str = ""
    expert_override: bool = False


class SwapGenReq(Tela520Fields):
    swap_engine: str = "ref2va"  # ref2va | viggle_swap | viggle_edit
    checkpoint: str = "auto"
    prefer_tier: str = ""  # 自动选模精度偏好：int4 | int8（按显存/内存配置给出）
    lora: str = "auto"
    lora_strength: float = 1.0
    lora_mode: str = "auto"
    lora2: str = ""
    lora2_strength: float = 1.0
    loras: list[dict[str, Any]] = []
    text_encoder: str = ""
    dit_quant: str = "auto"
    attn_quant: str = "auto"
    vae_enc_quant: str = "auto"
    vae_dec_quant: str = "auto"
    cuda_graph: str = "auto"
    ref_vlm_drop: str = "auto"
    ref_cache: str = "off"  # off | auto | dna
    pins: str = ""
    keyframe_until: float = 0.9
    crf: int = 16
    pix_fmt: str = "yuv420p"
    use_codecopsd: bool = False
    ref_tokens: str = "full"  # full | codec | pcrg
    ref_mask: str = ""
    role_image: str
    extra_ref_images: list[str] = []
    ref_size: str = "auto"  # 参考图分辨率：auto | <n>mp（0.2~8）
    refmod: str = ""  # baked character modulation for ref2va swap engine
    refmod_strength: float = 1.0
    refmod_copies: int = 1
    refmods: list[dict[str, Any]] = []  # multiple RefMods for swap engine
    guide_video: str
    audio_ref: str = ""  # 数字人上传的音频：作为 <Audio 1> 参考并 1:1 复用为最终音轨
    first_frame: str = ""  # 独立首帧钉帧图：走 --first-frame 通道，与 --ref 参考图双通道加强
    role_desc: str = ""
    target_desc: str = ""
    custom_prompt: str = ""
    prompt_neg: str = ""
    char_type: str = "realistic"
    prompt_style: str = "concise"
    is_turnaround: bool = False
    keep_bg: bool = True
    blur_mode: str = "none"  # none | head_only | full_body
    guide_mp: str = "auto"
    duration_mode: str = "preview_5s"  # preview_5s | full
    start_sec: float = 4.0
    aspect: str = "auto"
    mp: str = "0.98"
    size: str = "auto"
    geometry_source: str = "video"  # video | image — 输出几何来源（动作迁移默认=原片，保证全身动作逐帧对齐；image=按参考图裁切）
    pane: str = "swap"  # swap | remake | avatar — 玩法来源，仅影响任务标题/日志/运行窗标识
    motion_transfer: bool = False  # 动作迁移=true 时走 Viggle Remake 视频画布精确动作 + 参考图人物与背景双替换
    sampler: str = "auto"
    steps: int = 0
    cfg: float = 1.0
    shift: str = ""
    knots: str = ""
    spark_mode: str = "auto"
    spark_tau: float | None = None
    spark_warmup: float | None = None
    spark_min_rows: int | None = None
    step_cache: str = "off"
    step_cache_thresh: float | None = None
    window_mode: str = "auto"
    auto_segment: bool = True  # 人物替换自动分段胶囊开关：默认开启，关闭则整段直出
    window_frames: int = 141
    window_overlap: int | None = None
    window_blend: str = "warmup"
    window_rope: str = "local"
    audio_mode: str = "auto"
    audio_slice: str = ""  # <start>-<end> — 0.5.19 音频片段对白锁
    seed: int = 1489
    swiglu_quant: str = "on"
    preview_scale: float = 1.0
    ram_budget: str = ""
    spill_dir: str = ""
    preload_codecs: str = ""  # "" | on | off — 文本编码器/VAE 预载到主机内存
    plato_key: str = ""
    upscaler: str = ""
    upscaler_input: str = ""
    extra_args: str = ""
    name_template: str = ""
    expert_override: bool = False


class UpscaleReq(BaseModel):
    input_path: str = ""
    upscaler: str = "relayvsr"  # relayvsr | relayvsr-x2 | relayvsr-x4 | seedvr2 | seedvr2-3b | seedvr2-7b | <filename|path>
    # 0.5.24 latent 二采（TaoMate-RefVSR）：非空时走 --latent-upscaler 而非像素域 --upscaler。
    latent_upscaler: str = ""   # taomate | <name|path> —— latent 域两段超分
    latent_steps: int = 2       # :steps=1|2（官方 2 步 Euler 精修）
    latent_split: str = ""      # :split=<sigma> 切分点，留空用引擎默认
    scale: float = 2.0
    quant: str = "auto"  # auto(=INT8-ConvRot) | int8 | bf16
    detail: float = 1.0  # RelayVSR: 0..1, official default 1.0
    interval: int = 15  # RelayVSR: keyframe stride, official default 15
    color_fix: str = "lab"  # SeedVR2: lab | wavelet | adain | off, official default lab
    batch_size: int = 0  # SeedVR2: 4n+1, 0=auto
    overlap: int = 2  # SeedVR2: temporal overlap frames, official default 2
    tile: int = 0  # SeedVR2: VAE spatial tile, 0=auto
    tile_overlap: int = 64  # SeedVR2: VAE tile overlap, official default 64
    noise: float = 1.0  # SeedVR2: initial noise scale, official default 1.0
    seed: int = -1
    crf: int = 16
    pix_fmt: str = "yuv420p"
    out_name: str = ""
    extra_args: str = ""


class UpscaleBatchReq(BaseModel):
    """批量超分放大：inputs 为待放大的文件绝对路径列表，其余参数对所有项共享。"""
    inputs: list[str] = []
    upscaler: str = "relayvsr"
    latent_upscaler: str = ""   # 0.5.24 latent 二采：taomate | <name|path>
    latent_steps: int = 2
    latent_split: str = ""
    scale: float = 2.0
    quant: str = "auto"
    detail: float = 1.0
    interval: int = 15
    color_fix: str = "lab"
    batch_size: int = 0
    overlap: int = 2
    tile: int = 0
    tile_overlap: int = 64
    noise: float = 1.0
    seed: int = -1
    crf: int = 16
    pix_fmt: str = "yuv420p"
    extra_args: str = ""


class PreviewCmdReq(BaseModel):
    task: str = "video"  # video | swap | image | upscale
    mode: str = "pro"  # beginner | pro
    fresh: bool = False  # True for final pre-flight check right before launch
    params: dict[str, Any] = {}


class DeleteGalleryReq(BaseModel):
    kind: str
    name: str


# ==============================================================================
# Core Routes: Status, Tasks, Logs, Recipes, Settings
# ==============================================================================
@app.get("/", response_class=HTMLResponse)
def index_page() -> FileResponse:
    return FileResponse(
        PACKAGE_DIR / "web" / "index.html",
        headers={"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache"},
    )


@app.get("/api/status")
def api_status() -> dict[str, Any]:
    cfg = load_config()
    models_path = Path(cfg["models_dir"]) if cfg.get("models_dir") else None
    cuda_info = check_cuda_runtime_details()
    gpus = enumerate_nvidia_gpus()
    active_dev = get_active_gpu_device(cfg, gpus=gpus)
    drv_info = inspect_nvidia_driver(device=active_dev)
    ffmpeg_path = find_tool("ffmpeg")
    ffprobe_path = find_tool("ffprobe")
    doctor = get_cached_doctor(cfg.get("models_dir", ""), max_age=8.0, device=active_dev)
    all_dirs = [str(p) for p in (cfg.get("model_dirs") or [cfg.get("models_dir", "")])]
    scan = _merge_model_scans(all_dirs, gpu_cc=doctor.get("gpu_cc", 0))
    # Local single-user app: echo the saved key so the settings form can refill it on next open.
    safe_cfg = dict(cfg)
    safe_cfg["gpu_device"] = active_dev
    safe_cfg["has_llm_key"] = bool((cfg.get("llm_api_key") or "").strip())
    safe_cfg["llm_api_key"] = (cfg.get("llm_api_key") or "").strip()
    return {
        "version": APP_VERSION,
        "config": safe_cfg,
        "llm_enabled": _llm_configured(cfg),
        "video_size_map": VIDEO_SIZE_MAP,
        "image_size_map": {f"{a}|{m}": sz for (a, m), sz in IMAGE_SIZE_MAP.items()},
        "env": {
            "root_dir": str(ROOT_DIR),
            "spill_default_dir": str(DEFAULT_SPILL_DIR),
            "cpu_name": sysmon.cpu_name(),
            "cpu_cores": os.cpu_count() or 0,
            "ram_total_gb": doctor["ram_total_gb"],
            "ram_avail_gb": doctor["ram_avail_gb"],
            "commit_total_gb": doctor["commit_total_gb"],
            "commit_avail_gb": doctor["commit_avail_gb"],
            "pagefile_gb": doctor["pagefile_gb"],
            "tela_exe_ok": TELA_EXE.is_file(),
            "cublas_ok": cuda_info["ok"],
            "cuda_missing_dlls": cuda_info["missing_dlls"],
            "driver": drv_info,
            "gpus": gpus,
            "active_gpu_device": active_dev,
            "cuda_visible_devices": os.environ.get("CUDA_VISIBLE_DEVICES", "").strip(),
            "ffmpeg_ok": bool(ffmpeg_path and ffprobe_path),
            "ffmpeg_path": ffmpeg_path,
            "doctor": doctor,
            "vram_presets": compute_vram_budget_presets(
                float(doctor.get("vram_total_gb") or 0.0),
                float(doctor.get("vram_free_gb") or 0.0),
            ),
            "drives": list_windows_drives(),
        },
        "models": scan,
        "update": _build_update_local_meta(cfg, doctor),
        "task": {
            "running": TASKS.running,
            "task_type": TASKS.task_type,
            "title": TASKS.title,
            "progress_text": TASKS.progress_text,
            "progress_pct": TASKS.effective_progress_pct(),
            "elapsed_sec": TASKS.live_elapsed()[0],
            "elapsed_text": TASKS.live_elapsed()[1],
            "phase_label": TASKS.phase_elapsed()[0],
            "phase_elapsed_text": TASKS.phase_elapsed()[1],
            "last_error": TASKS.last_error,
            "last_result": TASKS.last_result,
            "run_meta": TASKS.run_meta,
        },
    }


@app.get("/api/models/vaes")
def api_models_vaes() -> dict[str, Any]:
    """视频页「VAE 模型」面板：列出各模型目录 vae/ 下已安装的视频/音频 VAE。"""
    cfg = load_config()
    video: list[dict[str, Any]] = []
    audio: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for p in _installed_vae_files(cfg):
        low = p.name.lower()
        if "audio_vae" in low:
            kind = "audio"
        elif "video_vae" in low:
            kind = "video"
        else:
            continue
        key = (kind, low)
        if key in seen:
            continue
        seen.add(key)
        try:
            size_gb = round(p.stat().st_size / (1024 ** 3), 2)
        except OSError:
            size_gb = 0
        (audio if kind == "audio" else video).append({
            "filename": p.name,
            "path": str(p),
            "size_gb": size_gb,
        })
    video.sort(key=lambda x: str(x.get("filename", "")).lower())
    audio.sort(key=lambda x: str(x.get("filename", "")).lower())
    names = {str(it["filename"]).lower() for it in video + audio}
    return {
        "video": video,
        "audio": audio,
        "has_video": any(n in names for n in OFFICIAL_VIDEO_VAE_FILES),
        "has_audio": any(n in names for n in OFFICIAL_AUDIO_VAE_FILES),
    }


@app.post("/api/preview-cmd")
def api_preview_cmd(req: PreviewCmdReq) -> dict[str, Any]:
    """Single source of truth preview + L0-L6 conflict & anti-WDDM VRAM diagnostics."""
    cfg = load_config()
    models_dir = cfg.get("models_dir", "")
    doc = run_tela_doctor(models_dir) if req.fresh else get_cached_doctor(models_dir, max_age=8.0)
    raw = dict(req.params or {})
    task_kind = (req.task or "video").strip().lower()
    if task_kind == "video":
        raw.setdefault("prompt", "")
        vreq = VideoGenReq(**{k: v for k, v in raw.items() if k in VideoGenReq.model_fields})
        plan = compile_video_plan(vreq, cfg, doc, is_preview=True)
    elif task_kind == "swap":
        raw.setdefault("role_image", "<role_image>")
        raw.setdefault("guide_video", "<guide_video>")
        clip_dur = float(raw.pop("clip_duration", 0.0) or 0.0)
        sreq = SwapGenReq(**{k: v for k, v in raw.items() if k in SwapGenReq.model_fields})
        plan = compile_swap_plan(sreq, cfg, doc, clip_dur=clip_dur, is_preview=True)
    elif task_kind == "upscale":
        ureq = UpscaleReq(**{k: v for k, v in raw.items() if k in UpscaleReq.model_fields})
        plan = compile_upscale_plan(ureq, cfg, doc, is_preview=True)
    elif task_kind == "latent_decode":
        lreq = LatentDecodeApiReq(**{k: v for k, v in raw.items() if k in LatentDecodeApiReq.model_fields})
        plan = _compile_latent_decode_preview(lreq, cfg, doc)
    else:
        raw.setdefault("prompt", "")
        ireq = ImageGenReq(**{k: v for k, v in raw.items() if k in ImageGenReq.model_fields})
        plan = compile_image_plan(ireq, cfg, doc, is_preview=True)
    plan.pop("cmd", None)
    return plan


@app.get("/api/task")
def api_task_state() -> dict[str, Any]:
    elapsed_sec, elapsed_text = TASKS.live_elapsed()
    phase_label, phase_elapsed_text = TASKS.phase_elapsed()
    return {
        "running": TASKS.running,
        "run_seq": TASKS.run_seq,
        "task_type": TASKS.task_type,
        "title": TASKS.title,
        "progress_text": TASKS.progress_text,
        "progress_pct": TASKS.effective_progress_pct(),
        "elapsed_sec": elapsed_sec,
        "elapsed_text": elapsed_text,
        "phase_label": phase_label,
        "phase_elapsed_text": phase_elapsed_text,
        "last_error": TASKS.last_error,
        "last_result": TASKS.last_result,
        "run_meta": TASKS.run_meta,
    }


@app.post("/api/task/cancel")
def api_task_cancel() -> dict[str, Any]:
    TASKS.cancel()
    return {"ok": True}


@app.get("/api/logs/full")
def api_logs_full() -> dict[str, Any]:
    return {"lines": list(TASKS.history), "log_file": str(DEBUG_LOG_FILE)}


@app.get("/api/logs/dir")
def api_logs_dir() -> dict[str, Any]:
    """List persisted per-run logs (newest first) for in-app inspection."""
    _ensure_run_log_dir()
    files: list[dict[str, Any]] = []
    try:
        for p in sorted(RUN_LOG_DIR.glob("*.log"), key=lambda x: x.stat().st_mtime, reverse=True):
            st = p.stat()
            files.append({
                "name": p.name,
                "size": st.st_size,
                "mtime": datetime.datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds"),
            })
    except OSError:
        pass
    return {
        "dir": str(RUN_LOG_DIR),
        "latest": str(TASKS.current_run_log) if TASKS.current_run_log else "",
        "files": files,
    }


@app.get("/api/logs/file")
def api_logs_file(name: str) -> dict[str, Any]:
    """Read one persisted run log by basename (no path traversal)."""
    safe = Path(name).name
    if not safe or safe != name or not safe.endswith(".log"):
        raise HTTPException(status_code=400, detail="无效日志文件名")
    target = RUN_LOG_DIR / safe
    if not target.is_file():
        raise HTTPException(status_code=404, detail="日志文件不存在")
    try:
        content = target.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"读取日志失败：{exc}")
    return {"name": safe, "content": content}


@app.post("/api/logs/open")
def api_logs_open() -> dict[str, Any]:
    """Open the log directory in the OS file explorer."""
    _ensure_run_log_dir()
    try:
        if os.name == "nt":
            subprocess.Popen(["explorer", str(RUN_LOG_DIR)])
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(RUN_LOG_DIR)])
        else:
            subprocess.Popen(["xdg-open", str(RUN_LOG_DIR)])
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"打开日志目录失败：{exc}")
    return {"ok": True, "dir": str(RUN_LOG_DIR)}


class DeleteLogsReq(BaseModel):
    mode: str = "single"  # single | old | all
    name: str = ""


@app.post("/api/logs/delete")
def api_logs_delete(req: DeleteLogsReq) -> dict[str, Any]:
    """删除归档运行日志：单条 / 一周前 / 全部。正在写入的当前日志会被跳过。"""
    mode = (req.mode or "single").strip().lower()
    if mode not in ("single", "old", "all"):
        raise HTTPException(status_code=400, detail="无效的删除模式")
    cutoff = time.time() - 7 * 24 * 3600

    targets: list[Path] = []
    if mode == "single":
        name = (req.name or "").strip()
        safe = Path(name).name
        if not safe or safe != name or not safe.endswith(".log"):
            raise HTTPException(status_code=400, detail="无效的日志文件名")
        candidate = RUN_LOG_DIR / safe
        if not candidate.is_file():
            raise HTTPException(status_code=404, detail="日志文件不存在")
        targets = [candidate]
    else:
        try:
            for p in RUN_LOG_DIR.glob("*.log"):
                if not p.is_file():
                    continue
                if mode == "old" and p.stat().st_mtime >= cutoff:
                    continue
                targets.append(p)
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"扫描日志失败：{exc}")

    current = TASKS.current_run_log.resolve() if TASKS.current_run_log else None
    deleted: list[str] = []
    skipped: list[str] = []
    freed = 0
    for p in targets:
        # 正在写入的日志跳过，避免删文件后写出错（Windows 上被占用也会失败）。
        if current is not None:
            try:
                if p.resolve() == current:
                    skipped.append(p.name)
                    continue
            except OSError:
                pass
        try:
            freed += p.stat().st_size
            p.unlink()
            deleted.append(p.name)
        except OSError:
            skipped.append(p.name)
    return {"ok": True, "deleted": deleted, "skipped": skipped, "freed_bytes": freed}


@app.get("/api/logs/stream")
async def api_logs_stream() -> StreamingResponse:
    q: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=500)
    # Replay only the latest 450 log lines so live HUD frames/status are never evicted by queue.Full
    for old_line in list(TASKS.history)[-450:]:
        try:
            q.put_nowait({"line": old_line})
        except queue.Full:
            break
    if TASKS.hud_lines:
        try:
            q.put_nowait({"hud_lines": list(TASKS.hud_lines)})
        except queue.Full:
            pass
    if TASKS.hud_status:
        try:
            q.put_nowait({"hud_status": TASKS.hud_status})
        except queue.Full:
            pass
    if TASKS.run_meta:
        try:
            q.put_nowait({"run_meta": TASKS.run_meta})
        except queue.Full:
            pass
    TASKS.subscribers.append(q)

    async def event_gen():
        try:
            while True:
                try:
                    ev = q.get_nowait()
                    yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
                except queue.Empty:
                    yield ": ping\n\n"
                    await asyncio.sleep(0.15)
        finally:
            if q in TASKS.subscribers:
                TASKS.subscribers.remove(q)

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@app.get("/api/prompts")
def api_list_prompts(kind: str = "") -> dict[str, Any]:
    return list_prompts_payload(kind)


@app.post("/api/prompts/temp")
def api_record_temp_prompt(req: PromptItemReq) -> dict[str, Any]:
    item = record_session_prompt(req.kind, req.text, req.source)
    payload = list_prompts_payload()
    return {"ok": True, "item": item, **payload}


@app.delete("/api/prompts/temp/{prompt_id}")
def api_delete_temp_prompt(prompt_id: str) -> dict[str, Any]:
    with _SESSION_PROMPTS_LOCK:
        _SESSION_PROMPTS[:] = [p for p in _SESSION_PROMPTS if p.get("id") != prompt_id]
    return {"ok": True, **list_prompts_payload()}


@app.post("/api/prompts/saved")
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


@app.delete("/api/prompts/saved/{prompt_id}")
def api_delete_saved_prompt(prompt_id: str) -> dict[str, Any]:
    saved = [p for p in load_saved_prompts() if p.get("id") != prompt_id]
    save_saved_prompts(saved)
    return {"ok": True, **list_prompts_payload()}


@app.get("/api/recipes")
def api_list_recipes() -> dict[str, Any]:
    return {"recipes": BUILTIN_RECIPES + load_user_recipes()}


@app.post("/api/recipes")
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


@app.delete("/api/recipes/{recipe_id}")
def api_delete_recipe(recipe_id: str) -> dict[str, Any]:
    if any(b["id"] == recipe_id for b in BUILTIN_RECIPES):
        raise HTTPException(status_code=400, detail="内置官方配方不可删除")
    user_list = load_user_recipes()
    new_list = [r for r in user_list if r.get("id") != recipe_id]
    save_user_recipes(new_list)
    return {"ok": True, "recipes": BUILTIN_RECIPES + new_list}


@app.post("/api/recipes/parse-comfy")
def api_parse_comfy_recipe(req: ComfyParseReq) -> dict[str, Any]:
    cfg = load_config()
    doc = run_tela_doctor(cfg.get("models_dir", ""))
    return _parse_comfy_workflow_json(req.raw_json, cfg.get("models_dir", ""), gpu_cc=doc.get("gpu_cc", 0))


def _workflow_path(filename: str) -> Path:
    """把文件名规整为 workflows/ 下的单个 .jv 文件，防目录穿越。"""
    name = (filename or "").strip().replace("\\", "/").split("/")[-1]
    name = name[:80].strip() or "未命名工作流"
    if not name.lower().endswith(WORKFLOW_EXT):
        name += WORKFLOW_EXT
    return WORKFLOWS_DIR / name


@app.get("/api/workflow/list")
def api_workflow_list() -> dict[str, Any]:
    items = []
    for p in sorted(WORKFLOWS_DIR.glob("*" + WORKFLOW_EXT), key=lambda x: x.stat().st_mtime, reverse=True):
        st = p.stat()
        items.append({"filename": p.name, "size": st.st_size, "mtime": st.st_mtime})
    return {"items": items, "dir": str(WORKFLOWS_DIR)}


@app.post("/api/workflow/save")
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


class WorkflowRenameReq(BaseModel):
    old_filename: str
    new_filename: str


@app.post("/api/workflow/rename")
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


@app.get("/api/workflow/load")
def api_workflow_load(filename: str = "") -> dict[str, Any]:
    target = _workflow_path(filename)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="工作流文件不存在")
    try:
        doc = json.loads(target.read_text(encoding="utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"工作流文件损坏：{exc}") from exc
    return {"ok": True, "filename": target.name, "data": doc.get("data", {})}


@app.delete("/api/workflow/{filename}")
def api_workflow_delete(filename: str) -> dict[str, Any]:
    target = _workflow_path(filename)
    if target.is_file():
        target.unlink()
    return {"ok": True}


@app.post("/api/workflow/open-folder")
def api_workflow_open_folder() -> dict[str, Any]:
    WORKFLOWS_DIR.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        subprocess.Popen(["explorer", str(WORKFLOWS_DIR)])
    return {"ok": True, "path": str(WORKFLOWS_DIR)}


@app.post("/api/pick-folder")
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


@app.post("/api/pick-file")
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


def _resolve_comfy_models_dir(raw_path: str) -> Path:
    p = Path(raw_path.strip().strip('"'))
    if (p / "diffusion_models").is_dir() or (p / "vae").is_dir() or p.name.lower() == "models":
        return p
    if (p / "models").is_dir():
        return p / "models"
    if (p / "ComfyUI" / "models").is_dir():
        return p / "ComfyUI" / "models"
    return p


@app.get("/api/model-sets")
def api_model_sets() -> dict[str, Any]:
    """Capability-matched model sets from local files, plus missing/download candidates."""
    cfg = load_config()
    raw = cfg.get("models_dir") or str(DEFAULT_MODEL_DIR)
    models = Path(raw)
    if not models.is_dir():
        return {"sets": [], "best": None, "missing": [], "candidates": [],
                "capabilities": {}, "models_dir": str(models), "exists": False}
    doc = run_tela_doctor(str(models))
    scan = _scan_all_model_dirs(str(models), gpu_cc=doc.get("gpu_cc", 0))
    extra: dict[str, list[dict[str, Any]]] = {}
    for raw in (cfg.get("model_dirs") or [str(models)]):
        p = Path(str(raw).strip().strip('"'))
        if p.is_dir():
            for tag, items in scan_extra_models(p).items():
                extra.setdefault(tag, []).extend(items)
    result = find_sets(scan, extra)
    result.update({"models_dir": str(models), "exists": True})
    return result


@app.get("/api/env/detect")
def api_env_detect() -> dict[str, Any]:
    """First-run environment discovery: ComfyUI installs + usable Python interpreters."""
    return env_probe.detect()


@app.post("/api/env/onboarding-done")
def api_env_onboarding_done() -> dict[str, Any]:
    """首启信息窗点确认：标记引导已完成（沿用默认模型目录，不再需要选运行环境）。"""
    cfg = load_config()
    cfg["onboarding_done"] = True
    save_config(cfg)
    return {"ok": True, "onboarding_done": True}


@app.get("/api/env/check")
def api_env_check() -> dict[str, Any]:
    """环境管理弹窗：逐项体检，正常 ✅ 缺失 ❎。不写主界面日志条。"""
    cfg = load_config()
    models_dir = str(cfg.get("models_dir") or DEFAULT_MODEL_DIR)
    doc = get_cached_doctor(models_dir, max_age=8.0)
    cuda = check_cuda_runtime_details()
    items = env_fix.check_items(
        tela_exe=str(TELA_EXE), models_dir=models_dir,
        python_exe=str(cfg.get("python_path") or sys.executable),
        doctor=doc, cuda=cuda,
        ffmpeg_ok=bool(find_tool("ffmpeg")), ffprobe_ok=bool(find_tool("ffprobe")),
        find_tool=find_tool,
    )
    engine_install = {
        "missing": not TELA_EXE.is_file(),
        "install_dir": str(TELA_EXE.parent.parent),
        "exe": str(TELA_EXE),
        "version": get_tela_version() if TELA_EXE.is_file() else "",
        "unsafe_path": path_has_unsafe_chars(TELA_EXE),
        "project_unsafe_path": path_has_unsafe_chars(ROOT_DIR),
        "candidates": discover_local_tela_exes(),
        "releases_url": TELA_RELEASES_URL,
        "pinned_version": BEST_TELA_VERSION,  # 下载链接锁定的适配版本（非 latest）
        "direct_url": TELA_LATEST_ZIP,
        "proxy_url": TELA_PROXY_ZIP,
        "cu12_url": TELA_CU12_ZIP,
        "cu134_url": TELA_LATEST_ZIP,
        "sm75_url": TELA_SM75_ZIP,
        "sm75_proxy_url": TELA_SM75_PROXY_ZIP,
        "sm75_repo": TELA_SM75_REPO,
    }
    # repair_running 让前端在补齐任务进行中检测时不误弹「环境已准备好」窗口。
    return {"ok": True, "items": items, "engine_install": engine_install,
            "repair_running": bool(env_fix.snapshot().get("running"))}


class EnvRepairReq(BaseModel):
    items: list[dict[str, Any]]


@app.post("/api/env/repair/start")
def api_env_repair_start(req: EnvRepairReq) -> dict[str, Any]:
    """一键补齐缺失的运行依赖（CUDA / FFmpeg / 下载组件），不下载模型。"""
    cfg = load_config()
    models_dir = str(cfg.get("models_dir") or DEFAULT_MODEL_DIR)
    py_exe = str(cfg.get("python_path") or sys.executable)

    def _download_ffmpeg() -> bool:
        # 已存在但缺 libx264 的 ffmpeg 必须替换，否则 tela 封装时报 Unknown encoder。
        # 注入 env_fix 的双语日志与进度回调，让下载过程/百分比出现在环境日志里。
        need_ffmpeg = not find_tool("ffmpeg") or not ffmpeg_has_libx264(find_tool("ffmpeg"))
        ok = _download_with_fallback("ffmpeg", force=need_ffmpeg, cancel_cb=env_fix.is_cancelled,
                                     log_fn=env_fix.log, progress_fn=env_fix.report_progress)
        if not find_tool("ffprobe") and not env_fix.is_cancelled():
            ok = _download_with_fallback("ffprobe", log_fn=env_fix.log, cancel_cb=env_fix.is_cancelled,
                                         progress_fn=env_fix.report_progress) and ok
        return bool(ok and find_tool("ffmpeg") and ffmpeg_has_libx264(find_tool("ffmpeg"))
                    and find_tool("ffprobe"))

    started = env_fix.start_repair(
        tela_exe=str(TELA_EXE), models_dir=models_dir, python_exe=py_exe,
        runtime_dir=str(RUNTIME_DIR), items=req.items,
        download_ffmpeg=_download_ffmpeg, refresh_paths=inject_nvidia_cuda_paths,
    )
    if not started:
        raise HTTPException(status_code=409, detail="已有补齐任务在进行中")
    return {"ok": True}


@app.get("/api/env/repair/status")
def api_env_repair_status(since: int = 0) -> dict[str, Any]:
    return env_fix.snapshot(since=since)


@app.post("/api/env/repair/stop")
def api_env_repair_stop() -> dict[str, Any]:
    env_fix.stop()
    return {"ok": True}


class EnginePathReq(BaseModel):
    exe_path: str = ""


@app.post("/api/env/engine/path")
def api_env_engine_path(req: EnginePathReq) -> dict[str, Any]:
    """锁定 tela.exe 位置；留空恢复项目内默认引擎。"""
    raw = str(req.exe_path or "").strip().strip('"')
    if raw and not raw.lower().endswith((".exe", "tela")):
        raise HTTPException(status_code=400, detail="请选择 tela.exe 可执行文件")
    if raw and not Path(raw).is_file():
        raise HTTPException(status_code=400, detail="文件不存在：" + raw)
    cfg = load_config()
    cfg["tela_exe_path"] = raw
    save_config(cfg)
    exe = apply_tela_exe_path(raw)
    _DOCTOR_CACHE["ts"] = 0.0
    ver = ""
    try:
        proc = subprocess.run([str(exe), "--version"], capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=20, cwd=str(exe.parent),
                              env=_engine_subprocess_env(exe),
                              creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        m = re.search(r"(\d+\.\d+\.\d+)", (proc.stdout or "") + (proc.stderr or ""))
        ver = m.group(1) if m else ""
    except Exception:
        pass
    return {"ok": True, "exe": str(exe), "version": ver,
            "unsafe_path": path_has_unsafe_chars(exe),
            "project_unsafe_path": path_has_unsafe_chars(ROOT_DIR)}


@app.get("/api/env/engine/info")
def api_env_engine_info() -> dict[str, Any]:
    cfg = load_config()
    exe = TELA_EXE
    ver = ""
    if exe.is_file():
        try:
            proc = subprocess.run([str(exe), "--version"], capture_output=True, text=True,
                                  encoding="utf-8", errors="replace", timeout=30, cwd=str(exe.parent),
                                  env=_engine_subprocess_env(exe),
                                  creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
            out = (proc.stdout or "") + (proc.stderr or "")
            m = re.search(r"(\d+\.\d+\.\d+)", out)
            ver = m.group(1) if m else ""
        except Exception as exc:
            ver = "ERR:" + type(exc).__name__
    # CUDA 构建变体按引擎目录里的运行库判断：cu134 带 cudart64_13.dll，cu128 带 cudart64_12.dll。
    # 不能用版本号猜——官方每个版本同时发布 cu134/cu128 两个构建，版本号完全相同。
    cuda_variant = ""
    if exe.is_file():
        bin_dir = exe.parent
        if (bin_dir / "cudart64_13.dll").is_file() or (bin_dir / "cublasLt64_13.dll").is_file():
            cuda_variant = "cu134"
        elif (bin_dir / "cudart64_12.dll").is_file() or (bin_dir / "cublasLt64_12.dll").is_file():
            cuda_variant = "cu128"
    return {
        "exe": str(exe), "custom": bool(cfg.get("tela_exe_path")),
        "missing": not exe.is_file(), "version": ver,
        "app_version": APP_VERSION,
        "pinned_version": BEST_TELA_VERSION,
        "cuda_variant": cuda_variant,
        "preview_endpoint": detect_preview_endpoint(exe),
        "engine_profile": engine_profile(),
        "unsafe_path": path_has_unsafe_chars(exe),
        "project_unsafe_path": path_has_unsafe_chars(ROOT_DIR),
        "candidates": discover_local_tela_exes(),
    }


@app.post("/api/env/engine/rescan")
def api_env_engine_rescan() -> dict[str, Any]:
    """手动装好引擎后重新识别：刷新doctor缓存 + 重新扫描项目内 tela.exe。
    不清空用户手动锁定的 exe_path；仅当未锁定时用最新扫描结果。"""
    _DOCTOR_CACHE["ts"] = 0.0
    cfg = load_config()
    custom = str(cfg.get("tela_exe_path") or "").strip()
    exe = TELA_EXE
    ver = ""
    if exe.is_file():
        try:
            proc = subprocess.run([str(exe), "--version"], capture_output=True, text=True,
                                  encoding="utf-8", errors="replace", timeout=30, cwd=str(exe.parent),
                                  env=_engine_subprocess_env(exe),
                                  creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
            m = re.search(r"(\d+\.\d+\.\d+)", (proc.stdout or "") + (proc.stderr or ""))
            ver = m.group(1) if m else ""
        except Exception:
            pass
    return {
        "ok": True, "exe": str(exe), "custom": bool(custom),
        "missing": not exe.is_file(), "version": ver,
        "candidates": discover_local_tela_exes(),
    }


@app.post("/api/env/open-install-dir")
def api_env_open_install_dir(req: dict[str, Any] | None = None) -> dict[str, Any]:
    """打开引擎手动安装目录 engines/，并确保目录内有《引擎安装说明.txt》。"""
    install_dir = BIN_DIR.parent
    install_dir.mkdir(parents=True, exist_ok=True)
    variant = str((req or {}).get("variant") or "cu134")
    note = install_dir / "引擎安装说明.txt"
    if not note.exists():
        zip_name = {
            "cu134": "tela-windows-x86_64-cuda13.4.zip",
            "cu12": "tela-windows-x86_64-cuda12.8.zip",
            "sm75": "tela-v0.5.25-rtx20xx-sm75-win64-cu134.zip",
        }.get(variant, "tela-windows-x86_64.zip")
        body = (
            "Tela 引擎手动安装说明\n"
            "========================================\n\n"
            "1. 把下载到的引擎压缩包（例如 " + zip_name + "）放到本文件夹内。\n\n"
            "2. 在本文件夹内【直接解压】压缩包，让 bin、assets、lib、include、presets\n"
            "   等文件夹和 tela.exe 出现在【本文件夹里】，而不是再套一层同名子文件夹。\n"
            "   正确：engines\\bin\\tela.exe\n"
            "   错误：engines\\tela-xxx\\bin\\tela.exe（多套了一层）\n\n"
            "3. 嵌套文件夹也能识别：可在环境管理页点「浏览 tela.exe」手动选中引擎主程序。\n"
            "   但目录名/路径【不能含中文、空格或特殊符号】——tela 是 C++ 程序，\n"
            "   在中文目录下可能启动失败或读不到模型，请放在纯英文路径。\n\n"
            "4. 装好后回到环境管理页，点引擎卡片右上角「🔄 刷新版本」自动识别，\n"
            "   再点「🔍 环境检测」确认依赖齐全，即可开始生成。\n"
        )
        try:
            note.write_text(body, encoding="utf-8-sig")
        except OSError:
            pass
    if os.name == "nt":
        try:
            subprocess.Popen(["explorer", str(install_dir)])
        except OSError:
            pass
    return {"ok": True, "install_dir": str(install_dir), "note": str(note)}


@app.get("/api/env/engine/capabilities")
def api_env_engine_capabilities(force: bool = False) -> dict[str, Any]:
    """返回引擎真实支持的采样器/新参数清单，前端据此渲染控件；探测失败回退静态表。"""
    caps = get_engine_capabilities(force=force)
    dev_ver = BEST_TELA_VERSION
    cur = parse_semver(caps.get("version") or "")
    dev = parse_semver(dev_ver)
    caps["behind_dev"] = bool(cur is not None and dev is not None and cur < dev)
    caps["dev_version"] = dev_ver
    prof = engine_profile()
    caps["profile"] = prof
    caps["sm75"] = bool(prof["sm75"])
    # 新 sm75 构建基于 0.5.25（比 dev 还新），按探测版本判定即可；
    # 仅当走静态兜底无法确认真实时才保守标记为落后。
    if prof["sm75"] and caps.get("source") == "static_fallback":
        caps["behind_dev"] = True
    return caps


def _engine_download_urls(variant: str) -> tuple[str, str]:
    """返回 (github直链, gh-proxy加速链)。variant: cu134 | cu12 | sm75。"""
    v = variant if variant in ("cu134", "cu12", "sm75") else "cu134"
    if v == "sm75":
        return TELA_SM75_ZIP, TELA_SM75_PROXY_ZIP
    direct = TELA_CU12_ZIP if v == "cu12" else TELA_LATEST_ZIP
    proxy = TELA_PROXY_ZIP if v == "cu134" else "https://gh-proxy.com/" + direct
    return direct, proxy


def _engine_download_all_urls(variant: str) -> list[str]:
    """生成全部下载源（4 个国内加速镜像 + GitHub 直连），供下载前并行测速选最快。"""
    direct, _proxy = _engine_download_urls(variant)
    urls = [prefix + direct for prefix in GH_PROXY_PREFIXES]
    urls.append(direct)  # 直连兜底
    return [effective_download_url(u) for u in urls]


class EngineDownloadReq(BaseModel):
    variant: str = "cu134"  # cu134 | cu12 | sm75
    use_proxy: bool = False  # True=加速链优先；False=官方直连优先


@app.post("/api/env/engine/download/start")
def api_env_engine_download_start(req: EngineDownloadReq | None = None) -> dict[str, Any]:
    """一键下载并解压指定 CUDA 版本的引擎包到项目 engines 目录。"""
    variant = (req.variant if req and req.variant in ("cu134", "cu12", "sm75") else "cu134")
    use_proxy = bool(req and req.use_proxy)
    # 传全部源，下载器会先并行测速按速度排序，慢源/失败源自动切换。
    urls = _engine_download_all_urls(variant)
    started = engine_installer.start(
        install_dir=BIN_DIR.parent,
        urls=urls,
        engine_version=BEST_TELA_VERSION,
        variant=variant,
    )
    if not started:
        raise HTTPException(status_code=409, detail="已有引擎下载任务在进行中")
    return {"ok": True, "variant": variant, "use_proxy": use_proxy, "source_count": len(urls),
            "engine_version": BEST_TELA_VERSION}


@app.get("/api/env/engine/download-url")
def api_env_engine_download_url(variant: str = "cu134", source: str = "github") -> dict[str, Any]:
    """返回指定版本/来源的下载地址，供前端"复制链接"使用（URL 逻辑集中在后端）。"""
    v = variant if variant in ("cu134", "cu12", "sm75") else "cu134"
    direct, proxy = _engine_download_urls(v)
    url = effective_download_url(proxy if source == "proxy" else direct)
    return {"ok": True, "variant": v, "source": source, "url": url}


@app.get("/api/env/engine/download/status")
def api_env_engine_download_status(since: int = 0) -> dict[str, Any]:
    return engine_installer.snapshot(since=since)


@app.post("/api/env/engine/download/stop")
def api_env_engine_download_stop() -> dict[str, Any]:
    engine_installer.stop()
    return {"ok": True}


@app.post("/api/env/engine/download/switch")
def api_env_engine_download_switch() -> dict[str, Any]:
    """手动切换到下一个下载源（中断当前慢源，用下一个源重新下载）。"""
    ok = engine_installer.request_switch()
    if not ok:
        raise HTTPException(status_code=409, detail="当前没有进行中的引擎下载任务")
    return {"ok": True}


class EngineArchiveDecision(BaseModel):
    keep: bool = True


@app.post("/api/env/engine/download/archive-decision")
def api_env_engine_archive_decision(req: EngineArchiveDecision) -> dict[str, Any]:
    """引擎安装成功后，用户选择保留或永久删除带版本后缀的压缩包。"""
    return engine_installer.decide_archive(keep=bool(req.keep))


@app.get("/api/sys/monitor")
def api_sys_monitor(disk: str = "") -> dict[str, Any]:
    """Lightweight CPU / RAM / disk / GPU telemetry for the header monitor."""
    return sysmon.snapshot(disk)


@app.post("/api/sys/clean/program")
def api_sys_clean_program() -> dict[str, Any]:
    """清本程序常驻显存/内存：停 tela serve + 清 cache 临时文件 + GC。

    生成中拒绝，避免清掉正在跑的任务依赖的常驻服务/临时文件。
    """
    if TASKS.running:
        raise HTTPException(status_code=409, detail="任务生成中，不能释放常驻资源")
    mgr = serve_client.get_serve_manager()

    def _stop() -> bool:
        if mgr is None or not mgr.alive():
            return False
        mgr.stop()
        return True

    return memclean.purge_program(CACHE_DIR, stop_service=_stop)


@app.post("/api/sys/clean/system")
def api_sys_clean_system() -> dict[str, Any]:
    """系统级内存加速：清空各用户进程工作集（临时效果，可能短暂卡顿）。"""
    return memclean.purge_system()


def _scan_all_model_dirs(models_dir: str, gpu_cc: int = 0, cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    """Scan every configured model directory as one view (model dirs are equivalent).

    ``models_dir`` is the directory the caller would have used; load_config() may
    carry additional directories added by the user. If there is only one directory
    this is identical to a plain scan_models_directory call.
    """
    try:
        mc = cfg if isinstance(cfg, dict) else load_config()
    except Exception:
        mc = {}
    primary = str(models_dir or mc.get("models_dir", "") or "")
    dirs: list[str] = []
    for raw in (mc.get("model_dirs") or [primary]):
        text = str(raw or "").strip().strip('"')
        if text and text not in dirs:
            dirs.append(text)
    if len(dirs) <= 1:
        return scan_models_directory(Path(dirs[0]) if dirs else None, gpu_cc=gpu_cc)
    return _merge_model_scans(dirs, gpu_cc=gpu_cc)


def abs_model_path(filename: str, cfg: dict[str, Any], *subdirs: str) -> str:
    """Resolve a model filename to an absolute path across ALL configured dirs.

    Every directory in ``model_dirs`` (including the primary ``models_dir``) is
    equivalent from the engine's point of view: a model placed in any of them must
    be usable. tela's ``--models`` only accepts one root, but its model arguments
    (--checkpoint / --lora / --text-encoder / --image-vae / --dwd-adapter, etc.)
    accept absolute paths and mark them ``[path]``. So instead of relying on the
    single root, we hand the engine the exact file path found by scanning every
    configured directory. Returns the original value unchanged when it is already
    an absolute path, a special token (auto/none), or cannot be found, so callers
    keep their previous behavior.
    """
    value = str(filename or "").strip()
    if not value or value.lower() in ("auto", "none", "off"):
        return value
    # Already an absolute path (either separator style): trust it.
    if os.path.isabs(value) and Path(value).exists():
        return value
    primary = str(cfg.get("models_dir", "") or "")
    dirs: list[str] = []
    # model_dirs 是权威顺序；只有它为空时才回退 models_dir。
    # 不可再把 models_dir 强行插到首位：主目录里若有同名旧文件，会永远压过用户指定的附加目录。
    for raw in (cfg.get("model_dirs") or [primary]):
        text = str(raw or "").strip().strip('"')
        if text and text not in dirs:
            dirs.append(text)
    sub_dirs = tuple(subdirs or ("diffusion_models", "loras", "text_encoders", "vae", "vae_approx",
                                 "model_patches", "controlnet", "upscale_models", "latent_upscale_models",
                                 "refmods", "dials", "plato_keys"))
    # Fast path: direct child of each known category folder (standard layout).
    for base in dirs:
        for sub in sub_dirs:
            candidate = Path(base) / sub / value
            if candidate.is_file():
                return str(candidate)
    # Also try the bare directory root (covers custom/flat layouts).
    for base in dirs:
        candidate = Path(base) / value
        if candidate.is_file():
            return str(candidate)
    # Penetration: ComfyUI users often nest models in custom subfolders
    # (e.g. diffusion_models/my_collection/model.safetensors). Recurse only
    # when direct lookups missed, so the common case stays cheap. Also pick
    # up relative values such as "my_collection/model.safetensors".
    needle = Path(value).name
    for base in dirs:
        for sub in sub_dirs:
            root = Path(base) / sub
            if not root.is_dir():
                continue
            try:
                for p in root.rglob(needle):
                    if p.is_file():
                        return str(p)
            except OSError:
                pass
    for base in dirs:
        root = Path(base)
        if not root.is_dir():
            continue
        try:
            for p in root.rglob(needle):
                if p.is_file():
                    return str(p)
        except OSError:
            pass
    return value


def resolve_text_encoder(requested: str, cfg: dict[str, Any]) -> str:
    """Resolve the text encoder to an absolute path across ALL configured dirs.

    tela only resolves a bare ``--text-encoder`` filename against the single
    ``--models`` root. When the primary root is empty but an encoder lives in an
    attached directory, letting tela pick its built-in default fails with
    "text encoder not found". When the selector is empty/auto, pick the best
    installed encoder from the merged multi-dir scan (official INT8 first) and
    hand tela an absolute path; an explicit user choice is always respected.
    Returns "" when no encoder is installed so the engine keeps its own fallback.
    """
    value = str(requested or "").strip()
    if value and value.lower() != "auto":
        return abs_model_path(value, cfg, "text_encoders")
    try:
        scan = _scan_all_model_dirs(str(cfg.get("models_dir", "") or ""), cfg=cfg)
    except Exception:
        scan = {}
    tes = [
        t for t in (scan.get("available_text_encoders") or [])
        if isinstance(t, dict) and str(t.get("filename", "")).strip()
    ]
    if not tes:
        return ""
    tes.sort(key=lambda t: (0 if t.get("is_official") else 1, str(t.get("filename", "")).lower()))
    picked = str(tes[0]["filename"])
    return abs_model_path(picked, cfg, "text_encoders") or picked


def _custom_lora_entries(cfg: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """用户自定义 LoRA 下载源：与 MODEL_CATALOG 同结构，仅含 category=loras。"""
    try:
        cfg = cfg if isinstance(cfg, dict) else load_config()
        raw = cfg.get("custom_loras") or []
    except Exception:
        return []
    out: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        fn = str(item.get("filename") or "").strip()
        if not fn or "/" in fn or "\\" in fn or fn in (".", "..") or not fn.lower().endswith(".safetensors"):
            continue
        entry = {
            "id": str(item.get("id") or "").strip()
            or ("custom_lora_" + hashlib.sha1(fn.encode("utf-8")).hexdigest()[:10]),
            "name": str(item.get("name") or fn).strip(),
            "filename": fn,
            "category": "loras",
            "group": "lora",
            "size_gb": float(item.get("size_gb") or 0.5),
            "desc": str(item.get("desc") or "").strip(),
            "custom": True,
        }
        for k in ("ms_repo", "ms_path", "hf_repo", "hf_path", "hf_repo_type", "alt_filenames"):
            v = item.get(k)
            if v:
                entry[k] = v
        out.append(entry)
    return out


def _effective_catalog(cfg: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """默认目录 + 用户自定义 LoRA 下载源，供下载列表、下载器与断点续传共用。"""
    return list(MODEL_CATALOG) + _custom_lora_entries(cfg)


def _augment_scan_custom_loras(scan: dict[str, Any], dirs: list[str]) -> dict[str, Any]:
    """把自定义 LoRA 下载源并入 catalog，并按所有模型目录判定 installed。"""
    custom = _custom_lora_entries()
    if not custom:
        return scan
    installed_files: dict[str, str] = {}
    for raw in dirs:
        p = Path(str(raw or "").strip().strip('"'))
        if not p.is_dir():
            continue
        for f in (p / "loras").rglob("*.safetensors"):
            installed_files.setdefault(f.name.lower(), str(f))
    for entry in custom:
        row = dict(entry)
        hit = installed_files.get(entry["filename"].lower())
        row["installed"] = bool(hit)
        row["matched_file"] = Path(hit).name if hit else ""
        row["path"] = hit or ""
        scan.setdefault("catalog", []).append(row)
    return scan


def _merge_model_scans(dirs: list[str], gpu_cc: int = 0) -> dict[str, Any]:
    """Merge catalogs / file lists from several model directories into one view."""
    merged: dict[str, Any] | None = None
    seen_files: dict[str, set[str]] = {}
    keys = ("available_dit", "incompatible_dit", "available_loras",
            "available_dwd_adapters", "available_text_encoders", "available_image_vaes",
            "available_upscalers", "available_upscaler_vaes", "available_latent_upscalers")
    for raw in dirs:
        p = Path(str(raw).strip().strip('"'))
        if not p.is_dir():
            continue
        scan = scan_models_directory(p, gpu_cc=gpu_cc)
        if merged is None:
            merged = json.loads(json.dumps(scan, ensure_ascii=False))
            for k in keys:
                seen_files[k] = {str(x.get("filename", "")) for x in merged.get(k, []) if isinstance(x, dict)}
            continue
        for c in scan.get("catalog", []):
            if not c.get("installed"):
                continue
            for mc in merged.get("catalog", []):
                if mc.get("id") == c.get("id"):
                    mc["installed"] = True
                    mc["matched_file"] = c.get("matched_file") or mc.get("matched_file")
                    mc["path"] = c.get("path") or mc.get("path", "")
                    break
        for k in keys:
            for item in scan.get(k, []):
                if not isinstance(item, dict):
                    continue
                fn = str(item.get("filename", ""))
                if fn and fn in seen_files.setdefault(k, set()):
                    continue
                merged.setdefault(k, []).append(item)
                if fn:
                    seen_files[k].add(fn)
        for flag in ("core_ready", "ready_for_image", "ready_for_video", "ready_for_swap",
                     "has_h3_image_dit", "has_viggle_remake_swap", "has_viggle_remake_edit"):
            merged[flag] = bool(merged.get(flag)) or bool(scan.get(flag))
    if merged is None:
        return _augment_scan_custom_loras(
            scan_models_directory(Path(dirs[0]) if dirs else None, gpu_cc=gpu_cc), dirs
        )
    merged["models_dir"] = str(dirs[0]) if dirs else ""
    # 所有就绪/可用 flags 必须按合并后的全目录结果重算：
    # 单个目录各自可能缺 video/audio VAE 的一半，简单 OR 会把 core_ready 错判成 False，
    # 导致前端把已装齐的模型拦下、误报「找不到模型」。
    ups = merged.get("available_upscalers") or []
    up_vaes = merged.get("available_upscaler_vaes") or []
    dits = merged.get("available_dit") or []
    cat_map = {c.get("id"): c.get("installed", False) for c in merged.get("catalog", [])}
    qwen_ok = len(merged.get("available_text_encoders") or []) > 0
    core_ready = qwen_ok and bool(cat_map.get("video_vae_int8")) and bool(cat_map.get("audio_vae_fp32"))
    has_any_dit = len(dits) > 0
    has_ref2va_dit = any(d.get("role") in ("ref2va", "general", "remake_swap", "remake_edit") for d in dits)
    merged["core_ready"] = core_ready
    merged["has_h3_image_dit"] = any(d.get("role") == "image" for d in dits)
    merged["has_viggle_remake_swap"] = any(d.get("role") == "remake_swap" for d in dits)
    merged["has_viggle_remake_edit"] = any(d.get("role") == "remake_edit" for d in dits)
    merged["ready_for_image"] = core_ready and has_any_dit
    merged["ready_for_video"] = core_ready and has_any_dit
    merged["ready_for_swap"] = core_ready and has_ref2va_dit
    merged["has_relayvsr_ckpt"] = any(u.get("family") == "relayvsr" for u in ups)
    merged["has_relayvsr_vae"] = any(v.get("family") == "relayvsr" for v in up_vaes)
    merged["has_seedvr2_3b_ckpt"] = any(u.get("family") == "seedvr2" and u.get("variant") == "3b" for u in ups)
    merged["has_seedvr2_7b_ckpt"] = any(u.get("family") == "seedvr2" and u.get("variant") == "7b" for u in ups)
    merged["has_seedvr2_vae"] = any(v.get("family") == "seedvr2" for v in up_vaes)
    return _augment_scan_custom_loras(merged, dirs)


@app.get("/api/model-dirs")
def api_model_dirs_list() -> dict[str, Any]:
    cfg = load_config()
    dirs = cfg.get("model_dirs") or [cfg.get("models_dir", "")]
    doc = run_tela_doctor(str(cfg.get("models_dir", "")))
    items: list[dict[str, Any]] = []
    for raw in dirs:
        p = Path(str(raw))
        items.append({
            "path": str(p),
            "name": p.name or str(p),
            "exists": p.is_dir(),
            "is_primary": str(p) == str(cfg.get("models_dir", "")),
            "is_project": str(p.resolve()).startswith(str(ROOT_DIR.resolve())),
        })
    return {"ok": True, "dirs": items, "project_dir": str(DEFAULT_MODEL_DIR)}


def _normalize_model_dir(raw: str) -> Path:
    value = raw.strip().strip('"')
    if not value:
        raise HTTPException(status_code=400, detail="目录路径不能为空")
    return Path(os.path.expandvars(os.path.expanduser(value)))


@app.post("/api/model-dirs")
def api_model_dirs_add(req: dict[str, Any]) -> dict[str, Any]:
    path = _normalize_model_dir(str(req.get("path") or ""))
    make_if_missing = bool(req.get("create", True))
    if not path.is_dir():
        if not make_if_missing:
            raise HTTPException(status_code=400, detail=f"目录不存在：{path}")
        try:
            for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
                (path / sub).mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise HTTPException(status_code=400, detail=f"无法创建目录 {path}：{exc}") from exc
    cfg = load_config()
    dirs = [str(p) for p in (cfg.get("model_dirs") or [])]
    key = str(path)
    if key not in dirs:
        dirs.append(key)
    cfg["model_dirs"] = dirs
    if req.get("set_primary"):
        set_persistent_env_models(key)
        cfg["models_dir"] = key
        cfg["onboarding_done"] = True
    save_config(cfg)
    return api_model_dirs_list()


@app.delete("/api/model-dirs")
def api_model_dirs_remove(req: dict[str, Any]) -> dict[str, Any]:
    key = str(_normalize_model_dir(str(req.get("path") or "")))
    cfg = load_config()
    dirs = [str(p) for p in (cfg.get("model_dirs") or []) if str(p) != key]
    if not dirs:
        raise HTTPException(status_code=400, detail="至少保留一个模型目录")
    cfg["model_dirs"] = dirs
    if str(cfg.get("models_dir", "")) == key:
        cfg["models_dir"] = dirs[0]
        set_persistent_env_models(dirs[0])
    save_config(cfg)
    return api_model_dirs_list()


@app.get("/api/custom-models")
def api_custom_models() -> dict[str, Any]:
    """Audits all locally installed models by tensor signature for the custom-model tab."""
    cfg = load_config()
    dirs = [str(p) for p in (cfg.get("model_dirs") or [cfg.get("models_dir", "")])]
    doc = get_cached_doctor(cfg.get("models_dir", ""), max_age=8.0)
    return scan_custom_models(dirs, gpu_cc=doc.get("gpu_cc", 0))


@app.get("/api/custom-loras")
def api_custom_loras_get() -> dict[str, Any]:
    return {"ok": True, "items": _custom_lora_entries()}


@app.post("/api/custom-loras")
def api_custom_loras_add(req: dict[str, Any]) -> dict[str, Any]:
    """添加/更新用户自定义 LoRA 下载源（HF / ModelScope 仓库与文件路径）。"""
    fn = str(req.get("filename") or "").strip()
    if not fn or "/" in fn or "\\" in fn or fn in (".", "..") or not fn.lower().endswith(".safetensors"):
        raise HTTPException(status_code=400, detail="文件名必须是纯 .safetensors 文件名，不能含目录")
    ms_repo = str(req.get("ms_repo") or "").strip()
    ms_path = str(req.get("ms_path") or "").strip()
    hf_repo = str(req.get("hf_repo") or "").strip()
    hf_path = str(req.get("hf_path") or "").strip()
    if not ((ms_repo and ms_path) or (hf_repo and hf_path)):
        raise HTTPException(status_code=400, detail="至少填写一组 ModelScope 或 HuggingFace 仓库与文件路径")
    for p in (ms_path, hf_path):
        if p and (".." in p.replace("\\", "/").split("/")):
            raise HTTPException(status_code=400, detail="下载路径不能包含 ..")
    cfg = load_config()
    items = list(cfg.get("custom_loras") or [])
    wanted_id = str(req.get("id") or "").strip()
    auto_id = "custom_lora_" + hashlib.sha1(fn.encode("utf-8")).hexdigest()[:10]
    entry = {
        "id": wanted_id or auto_id,
        "name": str(req.get("name") or Path(fn).stem).strip(),
        "filename": fn,
        "category": "loras",
        "group": "lora",
        "size_gb": float(req.get("size_gb") or 0.5),
        "desc": str(req.get("desc") or "").strip(),
    }
    if ms_repo and ms_path:
        entry["ms_repo"], entry["ms_path"] = ms_repo, ms_path
    if hf_repo and hf_path:
        entry["hf_repo"], entry["hf_path"] = hf_repo, hf_path
    replaced = False
    for i, old in enumerate(items):
        if isinstance(old, dict) and (old.get("id") == entry["id"] or str(old.get("filename") or "").lower() == fn.lower()):
            entry["id"] = str(old.get("id") or entry["id"])
            items[i] = entry
            replaced = True
            break
    if not replaced:
        items.append(entry)
    cfg["custom_loras"] = items
    save_config(cfg)
    return {"ok": True, "items": _custom_lora_entries(cfg)}


@app.post("/api/custom-loras/delete")
def api_custom_loras_delete(req: dict[str, Any]) -> dict[str, Any]:
    target = str(req.get("id") or "").strip()
    cfg = load_config()
    items = [x for x in (cfg.get("custom_loras") or [])
             if not (isinstance(x, dict) and str(x.get("id") or "") == target)]
    cfg["custom_loras"] = items
    save_config(cfg)
    return {"ok": True, "items": _custom_lora_entries(cfg)}


@app.post("/api/model-dirs/primary")
def api_model_dirs_primary(req: dict[str, Any]) -> dict[str, Any]:
    key = str(_normalize_model_dir(str(req.get("path") or "")))
    cfg = load_config()
    dirs = [str(p) for p in (cfg.get("model_dirs") or [])]
    if key not in dirs:
        raise HTTPException(status_code=400, detail="该目录不在模型目录列表中")
    cfg["models_dir"] = key
    cfg["onboarding_done"] = True
    set_persistent_env_models(key)
    save_config(cfg)
    return api_model_dirs_list()


@app.get("/api/model-dirs/scan")
def api_model_dirs_scan() -> dict[str, Any]:
    cfg = load_config()
    dirs = [str(p) for p in (cfg.get("model_dirs") or [cfg.get("models_dir", "")])]
    doc = run_tela_doctor(str(cfg.get("models_dir", "")))
    return _merge_model_scans(dirs, gpu_cc=doc.get("gpu_cc", 0))


@app.post("/api/mgr/open-model-dir")
def api_mgr_open_model_dir(req: dict[str, Any] | None = None) -> dict[str, Any]:
    """打开主模型目录下的指定分类子目录；分类走白名单，避免任意路径穿越。"""
    cfg = load_config()
    root = Path(str(cfg.get("models_dir") or DEFAULT_MODEL_DIR))
    cat = str((req or {}).get("category") or "")
    allowed = {"diffusion_models", "text_encoders", "vae", "loras", "model_patches", "plato_keys", "latent_upscale_models"}
    if cat not in allowed:
        raise HTTPException(status_code=400, detail="非法模型分类")
    target = root / cat
    target.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        try:
            subprocess.Popen(["explorer", str(target)])
        except OSError:
            pass
    return {"ok": True, "path": str(target)}


@app.post("/api/env/apply")
def api_env_apply(req: ApplyEnvReq) -> dict[str, Any]:
    """Apply a first-run wizard choice. Config is merged, never replaced."""
    mode = req.mode.strip().lower()
    cfg = load_config()
    result: dict[str, Any] = {"ok": True, "mode": mode}

    if mode == "comfyui":
        if not req.path.strip():
            raise HTTPException(status_code=400, detail="请选择 ComfyUI 目录")
        root = Path(req.path.strip().strip('"'))
        models = _resolve_comfy_models_dir(str(root))
        if not models.is_dir():
            raise HTTPException(status_code=400, detail=f"找不到 ComfyUI 模型目录：{models}")
        for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
            (models / sub).mkdir(parents=True, exist_ok=True)
        linked = flatten_subfolders_with_hardlinks(models)
        set_persistent_env_models(str(models))
        cfg.update({"onboarding_done": True, "user_mode": "comfyui", "models_dir": str(models), "model_dirs": [str(models)]})
        result.update({"linked_count": len(linked)})
        portable_py = root.parent / "python_embeded" / "python.exe"
        if not portable_py.is_file():
            portable_py = root / "python_embeded" / "python.exe"
        if portable_py.is_file():
            cfg["python_path"] = str(portable_py)
            result["python"] = str(portable_py)

    elif mode in ("python", "builtin"):
        models_raw = req.models_dir.strip().strip('"') or str(DEFAULT_MODEL_DIR)
        models = Path(models_raw)
        for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
            models.mkdir(parents=True, exist_ok=True)
            (models / sub).mkdir(parents=True, exist_ok=True)
        set_persistent_env_models(str(models))
        if req.path.strip():
            chosen = Path(req.path.strip().strip('"'))
            if not chosen.is_file():
                raise HTTPException(status_code=400, detail=f"Python 可执行文件不存在：{chosen}")
            cfg["python_path"] = str(chosen)
            result["python"] = str(chosen)
        cfg.update({"onboarding_done": True, "user_mode": mode, "models_dir": str(models), "model_dirs": [str(models)]})

    else:
        raise HTTPException(status_code=400, detail=f"未知环境模式：{mode}")

    save_config(cfg)
    inject_nvidia_cuda_paths()
    doc = run_tela_doctor(cfg["models_dir"])
    models_path = Path(cfg["models_dir"])
    result.update({
        "models_dir": cfg["models_dir"],
        "scan": scan_models_directory(models_path, gpu_cc=doc.get("gpu_cc", 0)),
        "config": {"onboarding_done": True, "user_mode": cfg["user_mode"]},
    })
    return result


@app.post("/api/setup-comfyui")
def api_setup_comfyui(req: ComfySetupReq) -> dict[str, Any]:
    if not req.path.strip():
        raise HTTPException(status_code=400, detail="请先选择或输入 ComfyUI 目录路径")
    models_dir = _resolve_comfy_models_dir(req.path)
    if not models_dir.is_dir():
        raise HTTPException(status_code=400, detail=f"找不到目录：{models_dir}")

    for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
        (models_dir / sub).mkdir(parents=True, exist_ok=True)

    linked = flatten_subfolders_with_hardlinks(models_dir)
    set_persistent_env_models(str(models_dir))
    cfg = load_config()
    cfg["onboarding_done"] = True
    cfg["user_mode"] = "comfyui"
    cfg["models_dir"] = str(models_dir)
    save_config(cfg)
    inject_nvidia_cuda_paths()
    doc = run_tela_doctor(str(models_dir))

    return {
        "ok": True,
        "models_dir": str(models_dir),
        "linked_count": len(linked),
        "linked_files": linked[:20],
        "scan": scan_models_directory(models_dir, gpu_cc=doc.get("gpu_cc", 0)),
    }


@app.post("/api/setup-newbie")
def api_setup_newbie(req: NewbieSetupReq) -> dict[str, Any]:
    raw = req.path.strip().strip('"')
    if not raw:
        raise HTTPException(status_code=400, detail="请选择模型存放文件夹路径")
    models_dir = Path(raw)
    try:
        for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
            (models_dir / sub).mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"无法创建目录 {models_dir}：{exc}") from exc

    set_persistent_env_models(str(models_dir))
    cfg = load_config()
    cfg["onboarding_done"] = True
    cfg["user_mode"] = "newbie"
    cfg["models_dir"] = str(models_dir)
    save_config(cfg)
    doc = run_tela_doctor(str(models_dir))
    return {
        "ok": True,
        "models_dir": str(models_dir),
        "scan": scan_models_directory(models_dir, gpu_cc=doc.get("gpu_cc", 0)),
    }


@app.post("/api/settings")
def api_save_settings(req: SettingsReq) -> dict[str, Any]:
    cfg = load_config()
    if req.models_dir is not None and req.models_dir.strip():
        mdir = _resolve_comfy_models_dir(req.models_dir)
        for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
            (mdir / sub).mkdir(parents=True, exist_ok=True)
        flatten_subfolders_with_hardlinks(mdir)
        set_persistent_env_models(str(mdir))
        cfg["models_dir"] = str(mdir)
    if req.gpu_device is not None:
        cfg["gpu_device"] = max(0, int(req.gpu_device))
        _invalidate_gpu_caches()
    if req.vram_policy is not None:
        cfg["vram_policy"] = req.vram_policy
    if req.vram_budget_mode in ("off", "recommended", "low", "high", "custom"):
        cfg["vram_budget_mode"] = req.vram_budget_mode
    if req.vram_budget_custom_gb is not None:
        cfg["vram_budget_custom_gb"] = max(0.0, round(float(req.vram_budget_custom_gb), 1))
    if req.ram_budget_mode in ("off", "auto", "custom"):
        cfg["ram_budget_mode"] = req.ram_budget_mode
        cfg["ram_budget_auto"] = req.ram_budget_mode == "auto"
    elif req.ram_budget_auto is not None:
        # 旧客户端只有布尔开关：false 视为自定义，true 视为自动。
        cfg["ram_budget_mode"] = "auto" if req.ram_budget_auto else "custom"
        cfg["ram_budget_auto"] = bool(req.ram_budget_auto)
    if req.ram_budget_custom_gb is not None:
        cfg["ram_budget_custom_gb"] = max(0.0, round(float(req.ram_budget_custom_gb), 1))
    if req.spill_dir is not None:
        spill_val = str(req.spill_dir).strip()
        # 允许留空（交给引擎默认）；填了则必须是不含中文/空格/特殊符号的纯英文路径。
        if not spill_val or not path_has_unsafe_chars(spill_val):
            cfg["spill_dir"] = spill_val
    if req.engine_mode in ("render", "serve"):
        old_mode = str(cfg.get("engine_mode", "render")).lower()
        cfg["engine_mode"] = req.engine_mode
        # 从 serve 切回 render：关闭常驻进程，释放显存/内存。
        if old_mode == "serve" and req.engine_mode == "render":
            try:
                mgr = serve_client.get_serve_manager()
                if mgr:
                    mgr.stop()
            except Exception:
                pass
    if req.user_ui_mode in ("beginner", "pro"):
        cfg["user_ui_mode"] = req.user_ui_mode
    if req.llm_api_base is not None:
        cfg["llm_api_base"] = req.llm_api_base.strip()
    if req.clear_llm_key:
        cfg["llm_api_key"] = ""
    elif req.llm_api_key is not None and req.llm_api_key.strip():
        cfg["llm_api_key"] = req.llm_api_key.strip()
    if req.llm_model is not None:
        cfg["llm_model"] = req.llm_model.strip()
    if req.llm_auto_analyze is not None:
        cfg["llm_auto_analyze"] = bool(req.llm_auto_analyze)
    if req.llm_provider is not None:
        cfg["llm_provider"] = req.llm_provider.strip()
    if req.llm_provider_default is not None:
        cfg["llm_provider_default"] = req.llm_provider_default.strip()
    if req.llm_media_mode is not None:
        cfg["llm_media_mode"] = req.llm_media_mode.strip() if req.llm_media_mode.strip() in ("off", "compress", "full") else "off"
    if req.llm_system_prompt is not None:
        cfg["llm_system_prompt"] = req.llm_system_prompt.strip()
    if req.llm_custom_system_prompt is not None:
        cfg["llm_custom_system_prompt"] = req.llm_custom_system_prompt
    if req.llm_max_tokens is not None:
        cfg["llm_max_tokens"] = max(512, min(32768, int(req.llm_max_tokens)))
    if req.llm_cached_models is not None:
        cfg["llm_cached_models"] = [str(m).strip() for m in req.llm_cached_models if str(m).strip()][:300]
    if req.auto_check_update is not None:
        cfg["auto_check_update"] = bool(req.auto_check_update)
    if req.update_mirror is not None:
        try:
            cfg["update_mirror"] = normalize_update_mirror(req.update_mirror)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if req.download_prefix is not None:
        raw_prefix = req.download_prefix.strip()
        if raw_prefix:
            try:
                cfg["download_prefix"] = normalize_update_mirror(raw_prefix)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        else:
            cfg["download_prefix"] = "https://gh-proxy.com/"
    if req.download_prefix_enabled is not None:
        cfg["download_prefix_enabled"] = bool(req.download_prefix_enabled)
    if req.skipped_update_version is not None:
        cfg["skipped_update_version"] = req.skipped_update_version.strip().lstrip("vV")[:32]
    save_config(cfg)
    return {"ok": True, "config": cfg}


# ==============================================================================
# 吉客视界 Self-Updater & Compatible Tela Engine Metadata
# ==============================================================================
def _build_update_local_meta(cfg: dict[str, Any], doctor: dict[str, Any] | None = None) -> dict[str, Any]:
    paths = get_update_paths(ROOT_DIR)
    cached = load_cached_check(ROOT_DIR, max_age_sec=0)
    last_res = read_last_result(ROOT_DIR)
    unseen_res = last_res if (last_res and not last_res.get("seen")) else None
    git_managed = is_git_repo(ROOT_DIR)
    supervised = os.environ.get("TELA_SUPERVISED") == "1"
    pending_apply = paths["pending_file"].is_file()
    local_tela = (doctor or {}).get("tela_version") if isinstance(doctor, dict) else get_tela_version()
    tela_exists = (doctor or {}).get("tela_exists") if isinstance(doctor, dict) else TELA_EXE.is_file()
    min_tela = (
        str(cached.get("min_tela_version") or RECOMMENDED_TELA_VERSION)
        if (cached and cached.get("update_available"))
        else RECOMMENDED_TELA_VERSION
    )
    best_tela = (
        str(cached.get("best_tela_version") or BEST_TELA_VERSION)
        if (cached and cached.get("update_available"))
        else BEST_TELA_VERSION
    )
    tela_compat = evaluate_tela_compatibility(
        str(local_tela or ""),
        bool(tela_exists),
        min_tela_version=min_tela,
        best_tela_version=best_tela,
    )
    # 本版程序开发时实际使用的引擎版本，固定值，不随 release notes 覆盖。
    tela_compat["dev_version"] = BEST_TELA_VERSION
    return {
        "current_version": APP_VERSION,
        "git_managed": git_managed,
        "supervised": supervised,
        "pending_apply": pending_apply,
        "auto_check_update": cfg.get("auto_check_update", True) is not False,
        "update_mirror": cfg.get("update_mirror", ""),
        "skipped_update_version": cfg.get("skipped_update_version", ""),
        "backups": list_backups(ROOT_DIR),
        "unseen_result": unseen_res,
        "tela_compat": tela_compat,
        "releases_url": GITHUB_RELEASES_URL,
        "tela_releases_url": TELA_RELEASES_URL,
    }


def _enrich_update_check_response(
    raw: dict[str, Any],
    cfg: dict[str, Any],
) -> dict[str, Any]:
    res = dict(raw)
    git_managed = is_git_repo(ROOT_DIR)
    supervised = os.environ.get("TELA_SUPERVISED") == "1"
    skipped_ver = str(cfg.get("skipped_update_version") or "").strip().lstrip("vV")
    latest_ver = str(res.get("latest_version") or "").strip().lstrip("vV")
    update_avail = bool(res.get("update_available"))
    has_sha = bool(res.get("has_verified_sha256"))
    has_asset = bool(res.get("asset_url"))

    local_tela = get_tela_version()
    tela_exists = TELA_EXE.is_file()
    min_tela = str(res.get("min_tela_version") or RECOMMENDED_TELA_VERSION)
    best_tela = str(res.get("best_tela_version") or BEST_TELA_VERSION)
    if not update_avail:
        min_tela = RECOMMENDED_TELA_VERSION
        best_tela = BEST_TELA_VERSION

    res["current_version"] = APP_VERSION
    res["git_managed"] = git_managed
    res["supervised"] = supervised
    res["skipped"] = bool(update_avail and skipped_ver and latest_ver == skipped_ver)
    res["can_self_update"] = bool(update_avail and not git_managed and has_sha and has_asset)
    if update_avail and git_managed:
        res["block_reason"] = "检测到当前目录为 Git 仓库，请使用 git pull 更新，避免覆盖本地代码库。"
    elif update_avail and not has_asset:
        res["block_reason"] = "该版本未附带标准 Release 压缩包，请前往 GitHub Releases 手动下载。"
    elif update_avail and not has_sha:
        res["block_reason"] = "缺少官方 SHA-256 校验值，已拒绝自动覆盖，请前往 GitHub Releases 手动核对下载。"
    else:
        res["block_reason"] = ""
    res["pending_apply"] = get_update_paths(ROOT_DIR)["pending_file"].is_file()
    res["backups"] = list_backups(ROOT_DIR)
    res["tela_compat"] = evaluate_tela_compatibility(
        local_tela,
        tela_exists,
        min_tela_version=min_tela,
        best_tela_version=best_tela,
    )
    res["tela_compat"]["dev_version"] = BEST_TELA_VERSION
    return res


@app.get("/api/update/status")
def api_update_status() -> dict[str, Any]:
    cfg = load_config()
    meta = _build_update_local_meta(cfg)
    cached = load_cached_check(ROOT_DIR, max_age_sec=0)
    if cached and cached.get("current_version") == APP_VERSION:
        meta["last_check"] = _enrich_update_check_response(cached, cfg)
    else:
        meta["last_check"] = None
    return meta


@app.get("/api/update/check")
def api_update_check(force: bool = False) -> dict[str, Any]:
    cfg = load_config()
    mirror = str(cfg.get("update_mirror") or "")
    if not force:
        cached = load_cached_check(ROOT_DIR)
        if cached and cached.get("ok") and cached.get("current_version") == APP_VERSION:
            return _enrich_update_check_response(cached, cfg)
    res = check_remote_release(
        current_version=APP_VERSION,
        default_min_tela=RECOMMENDED_TELA_VERSION,
        default_best_tela=BEST_TELA_VERSION,
        mirror=mirror,
        timeout=8.0,
    )
    if res.get("ok"):
        save_cached_check(ROOT_DIR, res)
    return _enrich_update_check_response(res, cfg)


def _worker_prepare_update(mirror_override: str | None) -> dict[str, Any]:
    if is_git_repo(ROOT_DIR):
        raise RuntimeError("检测到当前目录为 Git 仓库，请使用 git pull 更新，避免覆盖本地代码库。")

    cfg = load_config()
    mirror = normalize_update_mirror(
        mirror_override if mirror_override is not None else str(cfg.get("update_mirror") or "")
    )
    # 更新进度分阶段：核对 1% → 下载 5~80% → 校验 83% → 备份 88% → 解压 94% → 就绪 100%。
    # 供前端「居中悬浮下载安装进度窗」读取真实百分比。
    TASKS.progress_pct = 1.0
    TASKS.log("→ 正在核对 GitHub 最新正式版元数据与官方 SHA-256 校验值...")
    info = check_remote_release(
        current_version=APP_VERSION,
        default_min_tela=RECOMMENDED_TELA_VERSION,
        default_best_tela=BEST_TELA_VERSION,
        mirror=mirror,
        timeout=12.0,
    )
    if not info.get("ok"):
        # 安装阶段二次核对偶发 TLS 中断时，回退复用「立即检查」刚拿到的缓存结果。
        # 该缓存含 GitHub 官方 SHA-256，且 6 小时内有效；校验仍在下方强制执行，安全不降级。
        cached = load_cached_check(ROOT_DIR)
        can_reuse = bool(
            cached and cached.get("ok")
            and cached.get("current_version") == APP_VERSION
            and cached.get("update_available")
            and cached.get("asset_url")
            and re.fullmatch(r"[0-9a-f]{64}", str(cached.get("expected_sha256") or ""))
        )
        if can_reuse:
            TASKS.log("  ⚠ 实时核对失败，改用刚才检查到的版本信息（含官方 SHA-256），继续下载。")
            info = cached
        else:
            raise RuntimeError(info.get("error") or "暂时无法连接 GitHub 获取更新信息。")
    if not info.get("update_available"):
        TASKS.log(f"✓ 当前已是最新版本 v{APP_VERSION}，无需更新。")
        TASKS.progress_pct = 100.0
        return {
            "kind": "update",
            "ready_to_restart": False,
            "already_latest": True,
            "from_version": APP_VERSION,
            "to_version": info.get("latest_version") or APP_VERSION,
        }
    if not info.get("asset_url") or not info.get("asset_name"):
        raise RuntimeError("最新版本缺少标准 Release 压缩包，请前往 GitHub 手动下载。")
    if not info.get("has_verified_sha256"):
        raise RuntimeError("缺少官方 SHA-256 校验值，已拒绝自动覆盖，请前往 GitHub Releases 手动核对下载。")

    latest_ver = str(info["latest_version"])
    expected_sha = str(info["expected_sha256"])
    paths = get_update_paths(ROOT_DIR)
    archive_path = paths["updates_dir"] / Path(str(info["asset_name"])).name

    def _update_download_progress(pct: int) -> None:
        # 下载映射到 5~80%，给后续校验/备份/解压留出行程。
        TASKS.progress_pct = 5.0 + (max(0, min(100, pct)) / 100.0) * 75.0

    download_release_archive(
        str(info["asset_url"]),
        archive_path,
        mirror=mirror,
        log_cb=TASKS.log,
        cancel_cb=lambda: TASKS.cancel_flag,
        progress_cb=_update_download_progress,
    )

    TASKS.progress_pct = 83.0
    TASKS.log(f"→ 正在校验压缩包 SHA-256 与白名单路径安全 ({expected_sha[:12]}…)...")
    validate_update_archive(archive_path, expected_sha256=expected_sha, require_core_files=True)
    TASKS.log("  ✓ SHA-256 与白名单路径校验通过！")

    TASKS.progress_pct = 88.0
    TASKS.log(f"→ 正在备份当前版本 v{APP_VERSION}（不触碰配置文件、模型与输出作品）...")
    backup_zip = create_backup(ROOT_DIR, APP_VERSION)
    TASKS.log(f"  ✓ 旧版备份已保存：{backup_zip.name}")

    TASKS.progress_pct = 94.0
    TASKS.log("→ 正在安全解压到更新暂存区...")
    pending = stage_archive_for_apply(
        ROOT_DIR,
        archive_path,
        action="apply_update",
        from_version=APP_VERSION,
        to_version=latest_ver,
        backup_zip=backup_zip,
        expected_sha256=expected_sha,
    )
    TASKS.progress_pct = 99.0
    TASKS.log(f"✓ 更新包 v{latest_ver} 已校验并准备就绪，即将安全重启应用更新...")
    return {
        "kind": "update",
        "ready_to_restart": True,
        "from_version": APP_VERSION,
        "to_version": latest_ver,
        "backup_name": backup_zip.name,
        "file_count": pending["file_count"],
        "requirements_changed": pending["requirements_changed"],
        "supervised": os.environ.get("TELA_SUPERVISED") == "1",
    }


@app.post("/api/update/prepare")
def api_update_prepare(req: UpdatePrepareReq | None = None) -> dict[str, Any]:
    if TASKS.running:
        raise HTTPException(status_code=409, detail="当前有任务正在运行，请等待完成后再更新。")
    if is_git_repo(ROOT_DIR):
        raise HTTPException(
            status_code=400,
            detail="检测到当前目录为 Git 仓库，请使用 git pull 更新，避免覆盖本地代码库。",
        )
    mirror_override = req.mirror if req is not None else None
    if mirror_override is not None:
        try:
            normalize_update_mirror(mirror_override)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    TASKS.start_task(
        "update",
        "下载并校验 吉客视界 新版本",
        _worker_prepare_update,
        mirror_override,
    )
    return {"ok": True}


@app.post("/api/update/rollback")
def api_update_rollback(req: UpdateRollbackReq) -> dict[str, Any]:
    if TASKS.running:
        raise HTTPException(status_code=409, detail="当前有任务正在运行，请等待完成后再回滚。")
    if is_git_repo(ROOT_DIR):
        raise HTTPException(
            status_code=400,
            detail="检测到当前目录为 Git 仓库，请直接使用 git 命令切换版本。",
        )
    raw_name = Path((req.backup_name or "").strip()).name
    if not raw_name or not BACKUP_NAME_RE.match(raw_name):
        raise HTTPException(status_code=400, detail="备份文件名无效。")
    paths = get_update_paths(ROOT_DIR)
    backup_path = (paths["backups_dir"] / raw_name).resolve()
    if not backup_path.is_file() or not backup_path.is_relative_to(paths["backups_dir"].resolve()):
        raise HTTPException(status_code=404, detail="找不到指定的历史版本备份。")

    m = BACKUP_NAME_RE.match(raw_name)
    target_ver = m.group(1) if m else "0.0.0"
    try:
        safety_backup = create_backup(ROOT_DIR, APP_VERSION)
        pending = stage_archive_for_apply(
            ROOT_DIR,
            backup_path,
            action="rollback",
            from_version=APP_VERSION,
            to_version=target_ver,
            backup_zip=safety_backup,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"准备回滚包失败：{exc}") from exc

    return {
        "ok": True,
        "ready_to_restart": True,
        "from_version": APP_VERSION,
        "to_version": target_ver,
        "file_count": pending["file_count"],
        "supervised": os.environ.get("TELA_SUPERVISED") == "1",
    }


def _schedule_server_exit(exit_code: int, delay_sec: float = 0.35, close_window: bool = False) -> None:
    global _EXIT_CODE_OVERRIDE
    _EXIT_CODE_OVERRIDE = int(exit_code)

    def _trigger() -> None:
        time.sleep(delay_sec)
        if close_window:
            # 更新重启：精确关闭本程序的前端窗口，重启后由 supervisor 重新拉起。
            # 放在响应返回之后执行，前端已拿到「正在重启」确认。
            try:
                _close_app_window()
            except Exception:
                pass
        srv = _UVICORN_SERVER
        if srv is not None:
            srv.should_exit = True
            time.sleep(5.0)
        try:
            sys.stdout.flush()
            sys.stderr.flush()
        except Exception:
            pass
        os._exit(int(exit_code))

    threading.Thread(target=_trigger, daemon=True).start()


@app.post("/api/app/quit")
def api_app_quit() -> dict[str, Any]:
    """主窗口"退出程序"：无运行中任务时干净关闭服务。

    退出码 0 不等于 supervisor 的更新重启码 42，因此 run_jeekvision.py 的监管循环
    不会拉起新 worker，整个程序（含黑色终端）随之结束。有任务在跑时返回 409，
    避免生成中途被掐断。
    """
    if TASKS.running:
        raise HTTPException(status_code=409, detail="有任务正在运行，请先停止任务再退出。")
    _schedule_server_exit(0, delay_sec=0.3)
    return {"ok": True, "message": "吉客视界正在退出…"}


@app.post("/api/app/close")
def api_app_close() -> dict[str, Any]:
    """设置页「关闭程序」：退出码 0（supervisor 不重启，整个 cmd 结束），并精确关闭本程序
    的 --app 前端窗口。_close_app_window 按专用 --user-data-dir 匹配，只关本程序窗口，
    不会杀掉用户自己的浏览器。有任务在跑时返回 409，避免生成中途被掐断。
    """
    if TASKS.running:
        raise HTTPException(status_code=409, detail="有任务正在运行，请先停止任务再关闭程序。")
    _schedule_server_exit(0, delay_sec=0.3, close_window=True)
    return {"ok": True, "message": "吉客视界正在关闭…"}


@app.post("/api/app/restart")
def api_app_restart() -> dict[str, Any]:
    """设置页「重启程序」：以纯重启退出码 43 结束 worker，supervisor 不应用任何更新、
    直接重新拉起 worker；新 worker 会重新打开前端 --app 窗口并加载页面，等效于
    "重新运行 cmd + 刷新页面"。非监管模式（直接 python -m jeekvision.app）下 supervisor
    不在，无法自动拉起，返回 supervised=False 让前端提示手动重启。
    """
    if TASKS.running:
        raise HTTPException(status_code=409, detail="有任务正在运行，请先停止任务再重启程序。")
    supervised = os.environ.get("TELA_SUPERVISED") == "1"
    if not supervised:
        return {
            "ok": True,
            "restarting": False,
            "supervised": False,
            "message": "当前为非监管启动模式，无法自动重启，请手动重新启动 吉客视界。",
        }
    _schedule_server_exit(PLAIN_RESTART_EXIT_CODE, delay_sec=0.35, close_window=True)
    return {
        "ok": True,
        "restarting": True,
        "supervised": True,
        "close_window": True,
        "message": "正在重启程序，稍后会自动打开新窗口…",
    }


@app.post("/api/update/restart")
def api_update_restart() -> dict[str, Any]:
    if TASKS.running:
        raise HTTPException(status_code=409, detail="当前有任务正在运行，请等待完成后再重启应用更新。")
    paths = get_update_paths(ROOT_DIR)
    if not paths["pending_file"].is_file():
        raise HTTPException(status_code=400, detail="没有已校验就绪的待应用更新。")

    supervised = os.environ.get("TELA_SUPERVISED") == "1"
    if supervised:
        # 先关掉本程序的前端 --app 窗口，再由 supervisor 应用更新并重启 worker；
        # 新 worker 启动后会重新打开前端窗口，加载新版本页面。
        _schedule_server_exit(UPDATE_RESTART_EXIT_CODE, delay_sec=0.35, close_window=True)
        return {
            "ok": True,
            "restarting": True,
            "supervised": True,
            "close_window": True,
            "message": "正在关闭窗口并应用更新，重启后会自动打开新窗口...",
        }

    # Unsupervised launch (e.g. `python -m jeekvision.app` directly): apply files safely right now, then stop.
    res = apply_pending_update(ROOT_DIR, skip_pip=False)
    if not res.get("ok"):
        raise HTTPException(status_code=500, detail=res.get("error") or "应用更新失败。")
    _schedule_server_exit(0, delay_sec=0.45)
    return {
        "ok": True,
        "restarting": False,
        "supervised": False,
        "applied": True,
        "to_version": res.get("to_version") or "",
        "message": "更新已安装完成，请重新启动 吉客视界 后刷新页面。",
    }


@app.post("/api/update/skip")
def api_update_skip(req: UpdateSkipReq) -> dict[str, Any]:
    cfg = load_config()
    cfg["skipped_update_version"] = (req.version or "").strip().lstrip("vV")[:32]
    save_config(cfg)
    return {"ok": True, "skipped_update_version": cfg["skipped_update_version"]}


@app.post("/api/update/ack-result")
def api_update_ack_result() -> dict[str, Any]:
    mark_last_result_seen(ROOT_DIR)
    return {"ok": True}


# ==============================================================================
# Environment Auto-Fixers (Official CUDA 12 pip/PATH + Portable FFmpeg)
# ==============================================================================
def _local_ai_search_roots() -> list[Path]:
    roots: list[Path] = []
    for p in (
        os.environ.get("CONDA_PREFIX", ""),
        str(Path(sys.executable).resolve().parent),
        r"C:\AIGC",
        r"D:\AIGC",
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs"),
        os.path.join(os.environ.get("USERPROFILE", ""), "anaconda3"),
        os.path.join(os.environ.get("USERPROFILE", ""), "miniconda3"),
        r"C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA",
    ):
        if p and Path(p).is_dir():
            roots.append(Path(p))
    return roots


def _try_borrow_ffmpeg_from_paths(extra_roots: list[Path]) -> bool:
    if os.name != "nt":
        return bool(find_tool("ffmpeg") and find_tool("ffprobe"))
    for tool_stem in ("ffmpeg", "ffprobe"):
        if not find_tool(tool_stem):
            exe = f"{tool_stem}.exe"
            for r in extra_roots:
                if r and r.is_dir():
                    try:
                        found_exes = list(r.rglob(exe))
                    except OSError:
                        found_exes = []
                    if found_exes:
                        shutil.copy2(str(found_exes[0]), str(RUNTIME_DIR / exe))
                        break
    return bool(find_tool("ffmpeg") and find_tool("ffprobe"))


def _worker_fix_cublas() -> dict[str, Any]:
    details = check_cuda_runtime_details()
    if details["ok"]:
        TASKS.log("✓ CUDA 核心运行库 (cudart / cublas / cublasLt) 已就绪！")
        return {"ok": True, "source": "already_installed"}

    missing = details["missing_dlls"]
    pkgs: list[str] = []
    if "cudart64_12.dll" in missing:
        pkgs.append("nvidia-cuda-runtime-cu12")
    if "cublas64_12.dll" in missing or "cublasLt64_12.dll" in missing:
        pkgs.append("nvidia-cublas-cu12")

    TASKS.log(f"⬇ 正在通过 pip 安装 NVIDIA 官方 CUDA 运行库包 ({', '.join(pkgs)})...")
    rc = 1
    for label, extra in PIP_MIRRORS:
        TASKS.log(f"→ 通过{label}安装 CUDA 运行库...")
        rc = TASKS.run_cmd([
            sys.executable, "-m", "pip", "install", "--only-binary=:all:",
            *pkgs, *extra, "--retries", "1", "--timeout", "12",
        ])
        if rc == 0:
            break
    if rc != 0:
        raise RuntimeError("自动安装 CUDA 运行库失败：所有镜像源均不可用，请检查网络连接或手动安装 NVIDIA CUDA Toolkit。")

    importlib.invalidate_caches()
    injected = inject_nvidia_cuda_paths()
    if not check_cuda_runtime_details()["ok"]:
        raise RuntimeError("安装已完成但仍未检测到 CUDA 运行库 DLL，请重启程序后重试。")

    TASKS.log(f"✓ CUDA 运行库已就位：{', '.join(str(p) for p in injected)}")
    return {"ok": True, "packages": pkgs, "paths": [str(p) for p in injected]}


@app.post("/api/fix-cublas")
def api_fix_cublas() -> dict[str, Any]:
    TASKS.start_task("env_fix", "自动补齐 CUDA 运行库", _worker_fix_cublas)
    return {"ok": True}


# ffmpeg 必须用带 libx264 的构建：tela 封装视频时固定调用 libx264，
# 而旧镜像 lj1995 那版编译时用了 --disable-libx264，会报 Unknown encoder 后管道破裂。
# 按序尝试：先国内 hf-mirror（单 exe，快），再 GitHub 镜像，最后官方原版兜底
# （gyan.dev 是 ffmpeg.org 官方推荐的 Windows 构建，zip 内含 ffmpeg/ffprobe，带 libx264）。
# .zip 结尾的源会自动解压并提取目标 exe。
FFMPEG_SOURCES: dict[str, tuple[str, ...]] = {
    "ffmpeg": (
        "https://hf-mirror.com/nekohacker591/ffmpeg-host/resolve/main/ffmpeg.exe",
        "https://hf-mirror.com/lj1995/VoiceConversionWebUI/resolve/main/ffmpeg.exe",
        "https://github.com/YT-DLP-WIN-BUILD/yt-dlp-win-build/releases/latest/download/ffmpeg.exe",
        "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip",
    ),
    "ffprobe": (
        "https://hf-mirror.com/lj1995/VoiceConversionWebUI/resolve/main/ffprobe.exe",
        "https://github.com/YT-DLP-WIN-BUILD/yt-dlp-win-build/releases/latest/download/ffprobe.exe",
        "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip",
    ),
}

# 下载日志：中文/英文一比一，含动态数据的部分只翻固定措辞。
_DL_MSG = {
    "try": ("→ 尝试源 {i}/{n}：{src}", "→ Trying source {i}/{n}: {src}"),
    "no_x264": ("  ⚠ 该源 ffmpeg 不含 libx264，尝试下一个：{src}", "  ⚠ This ffmpeg lacks libx264, trying next: {src}"),
    "placed": ("  ✓ 组件已就位：{dst}", "  ✓ Component ready: {dst}"),
    "progress": ("  → 正在下载 {label}: {done} MB / {total} MB", "  → Downloading {label}: {done} MB / {total} MB"),
    "progress_unknown": ("  → 正在下载 {label}: {done} MB", "  → Downloading {label}: {done} MB"),
    "zip_extract": ("  → 从压缩包提取 {label}…", "  → Extracting {label} from archive..."),
    "http_fail": ("  ⚠ 镜像直连提示 ({label}): {exc}", "  ⚠ Mirror connection note ({label}): {exc}"),
}


def _dl_log(log_fn, key: str, *, level: str = "INFO", **kw) -> None:
    """统一写下载日志：有 env_fix.log 就传 (中文,English) 二元组，否则落 TASKS 中文。"""
    zh_tpl, en_tpl = _DL_MSG[key]
    pair = (zh_tpl.format(**kw), en_tpl.format(**kw))
    if log_fn is not None:
        log_fn(pair, level)
    else:
        TASKS.log(pair[0])


def ffmpeg_has_libx264(exe_path: str) -> bool:
    """探测 ffmpeg 是否带 libx264 编码器。找不到/无法执行时返回 False。"""
    if not exe_path or not Path(exe_path).is_file():
        return False
    try:
        # 先确认确实是 ffmpeg（ffprobe 的 -encoders 也会列出 libx264，需排除）。
        ver = subprocess.run(
            [exe_path, "-version"], capture_output=True, text=True, timeout=15,
        )
        if "ffmpeg version" not in (ver.stdout or ""):
            return False
        out = subprocess.run(
            [exe_path, "-hide_banner", "-encoders"],
            capture_output=True, text=True, timeout=15,
        )
        return "libx264" in (out.stdout or "")
    except Exception:
        return False


def _download_with_fallback(stem: str, *, force: bool = False,
                            log_fn=None, progress_fn=None, cancel_cb=None) -> bool:
    """按 FFMPEG_SOURCES 顺序下载某个组件；ffmpeg 下载后校验 libx264。

    force=True 时即使本地已存在也重新下载（用于替换无 x264 的旧 ffmpeg）。
    log_fn(msg_pair|str, level) 与 progress_fn(file, done, total, speed) 由环境补齐注入，
    让下载过程与进度出现在环境日志里；不传则沿用 TASKS 默认。
    cancel_cb 由环境补齐注入 env_fix.is_cancelled，点停止时立即中断下载循环。
    """
    dst = RUNTIME_DIR / f"{stem}.exe"
    urls = FFMPEG_SOURCES.get(stem, ())
    for idx, url in enumerate(urls, 1):
        if cancel_cb and cancel_cb():
            return False
        if not force and find_tool(stem):
            return True
        _dl_log(log_fn, "try", i=idx, n=len(urls), src=url.split("/")[2])
        if progress_fn:
            progress_fn(f"{stem}.exe", 0, 0, 0.0)
        if _download_file_stream(url, dst, f"{stem}.exe", log_fn=log_fn,
                                 progress_fn=progress_fn, cancel_cb=cancel_cb):
            if stem == "ffmpeg" and not ffmpeg_has_libx264(str(dst)):
                _dl_log(log_fn, "no_x264", src=url.split("/")[2])
                dst.unlink(missing_ok=True)
                continue
            _dl_log(log_fn, "placed", dst=str(dst))
            return True
    return bool(find_tool(stem) and (stem != "ffmpeg" or ffmpeg_has_libx264(find_tool(stem))))


def _extract_from_zip(zip_path: Path, member_name: str, dst: Path, log_fn=None) -> bool:
    """从官方原版 zip 中提取目标 exe（递归匹配文件名），写入 dst。"""
    import zipfile
    try:
        with zipfile.ZipFile(zip_path) as zf:
            match = next((n for n in zf.namelist()
                          if n.lower().endswith("/" + member_name.lower())
                          or n.lower() == member_name.lower()
                          or n.lower().endswith("\\" + member_name.lower())), None)
            if not match:
                return False
            data = zf.read(match)
            if len(data) < 10 * 1024 * 1024:
                return False
            dst.parent.mkdir(parents=True, exist_ok=True)
            if dst.exists():
                dst.unlink()
            dst.write_bytes(data)
            return True
    except Exception as exc:
        _dl_log(log_fn, "http_fail", label=member_name, exc=exc)
        return False


def _download_file_stream(url: str, dst: Path, label: str,
                          log_fn=None, progress_fn=None, cancel_cb=None) -> bool:
    is_zip = url.lower().split("?")[0].endswith(".zip")
    tmp = dst.with_suffix(".zip.part" if is_zip else ".exe.part")
    cancelled = cancel_cb if cancel_cb else (lambda: TASKS.cancel_flag)
    try:
        with requests.get(url, stream=True, timeout=30) as resp:
            # 暴露给 env_fix.stop()：点停止时立即 close() 让阻塞的 iter_content 马上返回。
            try:
                import env_fix as _ef
                _ef.ACTIVE["resp"] = resp
            except Exception:
                pass
            if not resp.ok:
                return False
            total_bytes = int(resp.headers.get("content-length") or 0)
            done_bytes = 0
            last_report_mb = -5
            started = time.time()
            with open(tmp, "wb") as f:
                for chunk in resp.iter_content(chunk_size=1024 * 512):
                    if cancelled():
                        raise RuntimeError("任务已取消")
                    if not chunk:
                        continue
                    f.write(chunk)
                    done_bytes += len(chunk)
                    done_mb = int(done_bytes / (1024 * 1024))
                    elapsed = max(0.001, time.time() - started)
                    speed = (done_bytes / elapsed) / (1024 * 1024)
                    if progress_fn:
                        progress_fn(label, done_bytes, total_bytes, speed)
                    if done_mb - last_report_mb >= 10:
                        last_report_mb = done_mb
                        if total_bytes > 0:
                            _dl_log(log_fn, "progress", label=label, done=done_mb,
                                    total=total_bytes // (1024 * 1024))
                        else:
                            _dl_log(log_fn, "progress_unknown", label=label, done=done_mb)
        if is_zip:
            if tmp.is_file() and tmp.stat().st_size > 10 * 1024 * 1024:
                _dl_log(log_fn, "zip_extract", label=label)
                return _extract_from_zip(tmp, label, dst, log_fn=log_fn)
            return False
        if tmp.is_file() and tmp.stat().st_size > 10 * 1024 * 1024:
            if dst.exists():
                dst.unlink()
            tmp.replace(dst)
            return True
    except RuntimeError:
        # 取消（含点停止）走这里：静默删除半截文件，不记镜像错误日志。
        raise
    except Exception as exc:
        if not cancelled():
            _dl_log(log_fn, "http_fail", label=label, exc=exc)
    finally:
        # 立即清掉 env_fix 的 resp 引用，避免 stop() 误关已结束的连接。
        try:
            import env_fix as _ef
            if _ef.ACTIVE.get("resp") is not None:
                _ef.ACTIVE["resp"] = None
        except Exception:
            pass
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass
    return False


def _worker_fix_ffmpeg() -> dict[str, Any]:
    ffmpeg_path = find_tool("ffmpeg")
    if ffmpeg_path and ffmpeg_has_libx264(ffmpeg_path) and find_tool("ffprobe"):
        TASKS.log("✓ FFmpeg 与 FFprobe 音视频组件已就绪！")
        return {"ok": True}

    # 本机有 ffmpeg 但缺 libx264 时不能放行（tela 封装会失败），继续走下载替换。
    if not ffmpeg_path and _try_borrow_ffmpeg_from_paths(_local_ai_search_roots()):
        ffmpeg_path = find_tool("ffmpeg")
        if ffmpeg_path and ffmpeg_has_libx264(ffmpeg_path) and find_tool("ffprobe"):
            TASKS.log("✓ 已从本机现有环境自动关联 FFmpeg 与 FFprobe！")
            return {"ok": True}

    if os.name == "nt":
        need_ffmpeg = not ffmpeg_path or not ffmpeg_has_libx264(ffmpeg_path)
        if need_ffmpeg:
            TASKS.log("⬇ 正在通过 HF-Mirror 拉取带 libx264 的 FFmpeg（约 141 MB，仅首次）...")
        if need_ffmpeg:
            _download_with_fallback("ffmpeg", force=True)
        if not find_tool("ffprobe"):
            TASKS.log("⬇ 正在通过 HF-Mirror 拉取 FFprobe（约 122 MB，仅首次）...")
            _download_with_fallback("ffprobe")

    ffmpeg_path = find_tool("ffmpeg")
    if ffmpeg_path and ffmpeg_has_libx264(ffmpeg_path) and find_tool("ffprobe"):
        return {"ok": True}

    TASKS.log("尝试调用 winget 兜底安装 FFmpeg ...")
    rc = TASKS.run_cmd([
        "winget",
        "install",
        "--id",
        "Gyan.FFmpeg",
        "-e",
        "--accept-source-agreements",
        "--accept-package-agreements",
    ])
    refresh_windows_path()
    ffmpeg_path = find_tool("ffmpeg")
    if not (ffmpeg_path and ffmpeg_has_libx264(ffmpeg_path) and find_tool("ffprobe")):
        raise RuntimeError(
            "自动配置 FFmpeg 未成功，或现有 ffmpeg 缺少 libx264 编码器（会导致视频封装失败）。"
            "请检查网络后重试；也可手动下载带 libx264 的 ffmpeg.exe 放到 runtime 目录。")
    TASKS.log(f"✓ FFmpeg 安装就绪（已确认 libx264 可用）：{ffmpeg_path}")
    return {"ok": True}


@app.post("/api/fix-ffmpeg")
def api_fix_ffmpeg() -> dict[str, Any]:
    TASKS.start_task("env_fix", "自动配置免安装 FFmpeg", _worker_fix_ffmpeg)
    return {"ok": True}


def _worker_fix_all_env() -> dict[str, Any]:
    _worker_fix_cublas()
    _worker_fix_ffmpeg()
    return {"ok": True}


@app.post("/api/fix-all-env")
def api_fix_all_env() -> dict[str, Any]:
    TASKS.start_task("env_fix", "一键自动补齐 CUDA 运行库与 FFmpeg", _worker_fix_all_env)
    return {"ok": True}


# ==============================================================================
# Smart Dual-Source Model Downloader + Header Completeness Verification
# ==============================================================================
def _ensure_download_sdks() -> None:
    missing: list[str] = []
    for mod, pkg in (("modelscope", "modelscope"), ("huggingface_hub", "huggingface_hub")):
        try:
            __import__(mod)
        except ImportError:
            missing.append(pkg)
    if missing:
        TASKS.log(f"正在准备下载引擎 ({', '.join(missing)}) ...")
        rc = 1
        for label, extra in PIP_MIRRORS:
            TASKS.log(f"→ 通过{label}安装下载组件...")
            rc = TASKS.run_cmd([
                sys.executable, "-m", "pip", "install", "-U", *missing,
                *extra, "--retries", "1", "--timeout", "12",
            ])
            if rc == 0:
                break
        if rc != 0:
            raise RuntimeError("安装下载组件失败：所有镜像源均不可用，请检查网络连接。")


def _is_valid_downloaded_model(file_path: Path, category: str, gpu_cc: int = 0) -> bool:
    if not file_path.is_file() or file_path.stat().st_size < 5 * 1024 * 1024:
        return False
    if category == "diffusion_models":
        return bool(inspect_safetensors_header(file_path, gpu_cc=gpu_cc).get("valid"))
    if category == "text_encoders":
        return bool(inspect_text_encoder_header(file_path, gpu_cc=gpu_cc).get("valid"))
    hdr, _ = _read_safetensors_header(file_path)
    return hdr is not None


def _worker_download_models(model_ids: list[str], models_dir: Path, gpu_cc: int = 0) -> dict[str, Any]:
    if not check_cuda_runtime_details()["ok"]:
        TASKS.log("▶ [前置自检 1/2] 检测到缺少 CUDA 运行库，正在自动补齐...")
        _worker_fix_cublas()
    if not (find_tool("ffmpeg") and find_tool("ffprobe")):
        TASKS.log("▶ [前置自检 2/2] 检测到缺少 FFmpeg，正在自动配齐...")
        _worker_fix_ffmpeg()
    if not model_ids:
        TASKS.log("✓ 所选模型已全部齐备！")
        return {"ok": True, "completed": []}
    _ensure_download_sdks()
    catalog_by_id = {m["id"]: m for m in _effective_catalog()}
    targets = [catalog_by_id[mid] for mid in model_ids if mid in catalog_by_id]
    if not targets:
        raise RuntimeError("未选择有效的模型项")

    total = len(targets)
    completed: list[str] = []
    tmp_dl = models_dir / "_jeekvision_dl_tmp"

    for idx, item in enumerate(targets, start=1):
        if TASKS.cancel_flag:
            break
        cat_dir = models_dir / item["category"]
        cat_dir.mkdir(parents=True, exist_ok=True)
        final_dst = cat_dir / item["filename"]

        if _is_valid_downloaded_model(final_dst, item["category"], gpu_cc=gpu_cc):
            TASKS.log(f"[{idx}/{total}] ✓ 校验完整，自动跳过：{item['name']} ({item['filename']})")
            completed.append(item["filename"])
            continue
        elif final_dst.is_file():
            TASKS.log(f"[{idx}/{total}] ⚠ 检测到不完整残缺文件，将重新下载：{item['filename']}")

        TASKS.log(f"[{idx}/{total}] ⬇ 准备下载：{item['name']} (约 {item['size_gb']} GB)")
        downloaded_ok = False

        # Priority 1: ModelScope Domestic Aliyun CDN
        if item.get("ms_repo") and item.get("ms_path"):
            TASKS.log(f"  → 优先连接阿里云 ModelScope 源：{item['ms_repo']} ...")
            ms_script = (
                "import sys, traceback, logging\n"
                "logging.basicConfig(level=logging.INFO, format='%(levelname)s: %(message)s')\n"
                "try:\n"
                "    from modelscope.hub.file_download import model_file_download\n"
                "    p = model_file_download(model_id=sys.argv[1], file_path=sys.argv[2], local_dir=sys.argv[3])\n"
                "    print('MS_DOWNLOADED_PATH=' + str(p), flush=True)\n"
                "except Exception:\n"
                "    traceback.print_exc()\n"
                "    sys.exit(1)"
            )
            stage_dir = models_dir if "/" in item["ms_path"] else cat_dir
            rc = TASKS.run_cmd([
                sys.executable, "-u", "-c", ms_script, item["ms_repo"], item["ms_path"], str(stage_dir)
            ])
            cand_in_stage = stage_dir / item["ms_path"]
            if rc == 0 and _is_valid_downloaded_model(final_dst, item["category"], gpu_cc=gpu_cc):
                downloaded_ok = True
            elif rc == 0 and _is_valid_downloaded_model(cand_in_stage, item["category"], gpu_cc=gpu_cc):
                shutil.move(str(cand_in_stage), str(final_dst))
                downloaded_ok = True
            else:
                TASKS.log("  ⚠ ModelScope 源未完成，切换至 HF-Mirror 国内镜像源兜底...")

        # Priority 2: HF-Mirror with HF_HUB_DISABLE_XET=1
        if not downloaded_ok and item.get("hf_repo") and item.get("hf_path"):
            TASKS.log(f"  → 连接 HF-Mirror 镜像高速直连：{item['hf_repo']} ...")
            tmp_dl.mkdir(parents=True, exist_ok=True)
            hf_script = (
                "import os, sys, traceback\n"
                "os.environ['HF_HUB_DISABLE_XET'] = '1'\n"
                "os.environ['HF_ENDPOINT'] = 'https://hf-mirror.com'\n"
                "try:\n"
                "    from huggingface_hub import hf_hub_download\n"
                "    p = hf_hub_download(repo_id=sys.argv[1], filename=sys.argv[2], local_dir=sys.argv[3],\n"
                "                        repo_type=sys.argv[4] or 'model')\n"
                "    print('HF_DOWNLOADED_PATH=' + str(p), flush=True)\n"
                "except Exception:\n"
                "    traceback.print_exc()\n"
                "    sys.exit(1)"
            )
            rc = TASKS.run_cmd(
                [sys.executable, "-u", "-c", hf_script, item["hf_repo"], item["hf_path"],
                 str(tmp_dl), str(item.get("hf_repo_type") or "model")],
                env={"HF_HUB_DISABLE_XET": "1", "HF_ENDPOINT": "https://hf-mirror.com"},
            )
            staged_file = tmp_dl / item["hf_path"]
            if rc == 0 and _is_valid_downloaded_model(staged_file, item["category"], gpu_cc=gpu_cc):
                if final_dst.exists():
                    final_dst.unlink(missing_ok=True)
                shutil.move(str(staged_file), str(final_dst))
                downloaded_ok = _is_valid_downloaded_model(final_dst, item["category"], gpu_cc=gpu_cc)

        if not downloaded_ok:
            raise RuntimeError(f"下载失败或文件校验未通过：{item['name']} ({item['filename']})，支持重新点击断点续传。")

        TASKS.log(f"  ✓ 下载并校验就位：{final_dst}")
        completed.append(item["filename"])

    # Clean up temporary HF cache only after the whole batch finishes successfully
    if not TASKS.cancel_flag and tmp_dl.is_dir():
        shutil.rmtree(str(tmp_dl), ignore_errors=True)
    flatten_subfolders_with_hardlinks(models_dir)
    return {"ok": True, "completed": completed}


@app.post("/api/download-models")
def api_download_models(req: DownloadReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先完成模型存放目录设置")
    mdir = _normalize_model_dir(req.target_dir) if req.target_dir.strip() else Path(cfg["models_dir"])
    for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
        (mdir / sub).mkdir(parents=True, exist_ok=True)
    doc = run_tela_doctor(str(mdir))
    TASKS.start_task(
        "download",
        f"环境自检 + 智能双源下载 ({len(req.model_ids)} 项模型)",
        _worker_download_models,
        req.model_ids,
        mdir,
        doc.get("gpu_cc", 0),
    )
    return {"ok": True, "target_dir": str(mdir)}


class MgrDownloadReq(BaseModel):
    model_ids: list[str]
    target_dir: str = ""
    mirror: bool = True


@app.post("/api/mgr/download/start")
def api_mgr_download_start(req: MgrDownloadReq) -> dict[str, Any]:
    """模型管理弹窗专用下载：8 线程直链，日志留在弹窗内。"""
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先完成模型存放目录设置")
    mdir = _normalize_model_dir(req.target_dir.strip() or str(cfg["models_dir"]))
    for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
        (mdir / sub).mkdir(parents=True, exist_ok=True)
    doc = get_cached_doctor(str(cfg.get("models_dir", "")), max_age=8.0)
    started = model_downloader.start(
        catalog=_effective_catalog(),
        model_ids=req.model_ids,
        target_dir=mdir,
        gpu_cc=int(doc.get("gpu_cc", 0) or 0),
        mirror=bool(req.mirror),
        verify=_is_valid_downloaded_model,
    )
    if not started:
        raise HTTPException(status_code=409, detail="已有下载任务在进行中")
    return {"ok": True, "target_dir": str(mdir), "count": len(req.model_ids)}


@app.get("/api/mgr/download/status")
def api_mgr_download_status(since: int = 0) -> dict[str, Any]:
    return model_downloader.snapshot(since=since)


@app.post("/api/mgr/download/stop")
def api_mgr_download_stop() -> dict[str, Any]:
    model_downloader.stop()
    return {"ok": True}


@app.post("/api/mgr/download/pause")
def api_mgr_download_pause() -> dict[str, Any]:
    """暂停下载，保留已缓存的分段。"""
    ok = model_downloader.pause()
    return {"ok": ok}


@app.post("/api/mgr/download/resume")
def api_mgr_download_resume() -> dict[str, Any]:
    """从已缓存分段断点续传上次下载任务。"""
    ok = model_downloader.resume()
    if not ok:
        raise HTTPException(status_code=409, detail="没有可恢复的下载任务")
    return {"ok": True}


class CacheCleanReq(BaseModel):
    keys: list[str] = []


def _partial_cache_dirs(cfg: dict[str, Any]) -> list[str]:
    return [str(p) for p in (cfg.get("model_dirs") or [cfg.get("models_dir", "")]) if str(p).strip()]


@app.get("/api/mgr/cache/scan")
def api_mgr_cache_scan() -> dict[str, Any]:
    """扫描模型目录下的中断下载分段缓存，标注哪些可按 catalog 续传。"""
    cfg = load_config()
    items = model_downloader.scan_partial_caches(_partial_cache_dirs(cfg), _effective_catalog())
    total = sum(int(x.get("bytes") or 0) for x in items)
    resumable = sum(1 for x in items if x.get("resumable"))
    return {"ok": True, "items": items, "groups": len(items),
            "resumable": resumable, "total_bytes": total}


@app.post("/api/mgr/cache/clean")
def api_mgr_cache_clean(req: CacheCleanReq) -> dict[str, Any]:
    """按扫描返回的 key 清理缓存分段。"""
    cfg = load_config()
    result = model_downloader.clean_partial_caches(_partial_cache_dirs(cfg), req.keys)
    return {"ok": True, **result}


@app.post("/api/mgr/cache/resume-download")
def api_mgr_cache_resume_download(req: CacheCleanReq) -> dict[str, Any]:
    """从扫描到的可续传缓存直接发起下载：按 model_id 复用已落盘分段。"""
    cfg = load_config()
    items = model_downloader.scan_partial_caches(_partial_cache_dirs(cfg), _effective_catalog())
    wanted = set(req.keys or [])
    ids: list[str] = []
    target = ""
    for it in items:
        if it.get("key") in wanted and it.get("resumable") and it.get("model_id"):
            ids.append(str(it["model_id"]))
            if not target:
                target = str(it.get("dir") or "")
    if not ids:
        raise HTTPException(status_code=409, detail="所选缓存没有可续传的下载任务")
    if not target:
        target = str(cfg.get("models_dir", ""))
    mdir = _normalize_model_dir(target)
    doc = get_cached_doctor(str(cfg.get("models_dir", "")), max_age=8.0)
    started = model_downloader.start(
        catalog=_effective_catalog(), model_ids=ids, target_dir=mdir,
        gpu_cc=int(doc.get("gpu_cc", 0) or 0), mirror=True,
        verify=_is_valid_downloaded_model,
    )
    if not started:
        raise HTTPException(status_code=409, detail="已有下载任务在进行中")
    return {"ok": True, "target_dir": str(mdir), "count": len(ids)}


# ==============================================================================
# RefMod: bake reference images into a reusable character-modulation file
# ==============================================================================
@app.get("/api/refmods")
def api_refmods_list() -> dict[str, Any]:
    cfg = load_config()
    items = refmod_tool.list_refmods(str(cfg.get("models_dir", "")))
    return {"ok": True, "items": items}


class RefModBuildReq(BaseModel):
    refs: list[str]
    name: str
    dtype: str = "f16"
    concept: str = ""
    description: str = ""
    retention: str = ""
    mask: str = ""
    frames: int = 0
    size: str = ""
    max_seconds: float = 0.0
    ref_sizes: list[str] = []


class RenameRefModReq(BaseModel):
    old_name: str
    new_name: str


class DeleteRefModReq(BaseModel):
    name: str


@app.post("/api/refmods/build")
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
        tela_exe=str(TELA_EXE),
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


@app.post("/api/refmods/open-folder")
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


@app.get("/api/refmods/thumb")
def api_refmods_thumb(name: str) -> FileResponse:
    """返回 RefMod 的缩略图（缩略图是 ffmpeg 生成的本地 jpg，不暴露绝对路径给前端）。"""
    cfg = load_config()
    safe = Path(name).name
    thumb = Path(str(cfg.get("models_dir", "")).strip().strip('"')) / "refmods" / "thumbs" / f"{safe}.jpg"
    if not thumb.is_file():
        raise HTTPException(status_code=404, detail="缩略图不存在")
    return FileResponse(str(thumb), media_type="image/jpeg")


@app.post("/api/refmods/rename")
def api_refmods_rename(req: RenameRefModReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先配置模型目录")
    ok, new, err = refmod_tool.rename_refmod(str(cfg["models_dir"]), req.old_name, req.new_name)
    if not ok:
        raise HTTPException(status_code=400, detail=err)
    return {"ok": True, "name": new}


@app.post("/api/refmods/delete")
def api_refmods_delete(req: DeleteRefModReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先配置模型目录")
    ok, err = refmod_tool.delete_refmod(str(cfg["models_dir"]), req.name)
    if not ok:
        raise HTTPException(status_code=400, detail=err)
    return {"ok": True}


@app.get("/api/refmods/status")
def api_refmods_status(since: int = 0) -> dict[str, Any]:
    return refmod_tool.snapshot(since=since)


@app.post("/api/refmods/stop")
def api_refmods_stop() -> dict[str, Any]:
    refmod_tool.stop()
    return {"ok": True}


@app.post("/api/download-bundle")
def api_download_bundle(req: DownloadBundleReq) -> dict[str, Any]:
    cfg = load_config()
    raw = req.path.strip().strip('"') or cfg.get("models_dir", "")
    if not raw:
        raise HTTPException(status_code=400, detail="请先选择模型存放目录")
    models_dir = Path(raw)
    try:
        for sub in ("diffusion_models", "text_encoders", "vae", "loras", "model_patches"):
            (models_dir / sub).mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"无法创建目录 {models_dir}：{exc}") from exc

    set_persistent_env_models(str(models_dir))
    cfg["onboarding_done"] = True
    cfg["models_dir"] = str(models_dir)
    save_config(cfg)

    doc = run_tela_doctor(str(models_dir))
    gpu_cc = doc.get("gpu_cc", 0)
    prec = req.precision
    if prec == "auto":
        prec = doc.get("recommended_precision", "int4")

    target_ids = build_bundle_model_ids(prec, req.playstyles, gpu_cc=gpu_cc)
    scan = scan_models_directory(models_dir, gpu_cc=gpu_cc)
    installed_map = {c["id"]: c["installed"] for c in scan["catalog"]}
    missing_ids = [mid for mid in target_ids if not installed_map.get(mid, False)]

    TASKS.start_task(
        "download",
        f"一键配齐 ({prec.upper()} · {len(missing_ids)} 项待下载)",
        _worker_download_models,
        missing_ids,
        models_dir,
        gpu_cc,
    )
    return {"ok": True, "models_dir": str(models_dir), "precision": prec, "queued_models": len(missing_ids), "model_ids": missing_ids}


# ==============================================================================
# Local INT4 / NVFP4 Quantizer
# ==============================================================================
def _auto_quant_dst_name(src_ckpt: str, fmt: str) -> str:
    stem = Path(src_ckpt).stem
    stem = re.sub(r"[_-]?(int8|bf16|convrot|pruned)$", "", stem, flags=re.I)
    return f"{stem}-local-{fmt}.safetensors"


def _worker_quantize(models_dir: Path, src_ckpt: str, fmt: str, dst_name: str, gpu_device: int = 0, gpu_count: int = 1) -> dict[str, Any]:
    src_path = models_dir / "diffusion_models" / src_ckpt
    if not src_path.is_file():
        raise RuntimeError(f"找不到源模型：{src_path}")
    qfmt = "nvfp4" if fmt.lower().strip() == "nvfp4" else "int4"
    final_name = (dst_name or "").strip() or _auto_quant_dst_name(src_ckpt, qfmt)
    if not final_name.endswith(".safetensors"):
        final_name += ".safetensors"
    dst_path = models_dir / "diffusion_models" / final_name
    dev_flags = ["--device", str(max(0, int(gpu_device)))] if (gpu_device > 0 or gpu_count > 1) else []
    cmd = [
        str(TELA_EXE),
        "quantize",
        *dev_flags,
        "--models",
        str(models_dir),
        "--in",
        str(src_path),
        "--format",
        qfmt,
        "-o",
        str(dst_path),
    ]
    TASKS.log(f"执行本机 {qfmt.upper()} 权重压制：{src_ckpt} -> {final_name}")
    rc = TASKS.run_cmd(cmd)
    if rc != 0 or not dst_path.is_file():
        raise RuntimeError(f"本机压制 {qfmt.upper()} 未成功：{TASKS.last_tela_error() or '请查看实时日志'}")
    return {"ok": True, "output_model": final_name, "format": qfmt}


@app.post("/api/quantize")
@app.post("/api/quantize-int4")
def api_quantize(req: QuantizeReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="尚未配置模型目录")
    qfmt = "nvfp4" if (req.format or "").lower().strip() == "nvfp4" else "int4"
    doc = run_tela_doctor(cfg["models_dir"])
    if qfmt == "nvfp4" and doc["gpu_cc"] > 0 and doc["gpu_cc"] < 120:
        raise HTTPException(status_code=400, detail=f"NVFP4 仅支持 RTX 50 系 (sm_120+)，当前显卡为 sm_{doc['gpu_cc']}，请选择 INT4。")
    dst_name = req.dst_filename.strip() or _auto_quant_dst_name(req.src_checkpoint, qfmt)
    TASKS.start_task(
        "quantize",
        f"本机压制 {qfmt.upper()} 权重 ({dst_name})",
        _worker_quantize,
        Path(cfg["models_dir"]),
        req.src_checkpoint,
        qfmt,
        dst_name,
        int(doc.get("gpu_device") or 0),
        int(doc.get("gpu_count") or 1),
    )
    return {"ok": True, "dst_filename": dst_name}


# ==============================================================================
# File Upload, Output Sidecar Metadata, Gallery & LLM Assistants
# ==============================================================================
MEDIA_VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi"}
MEDIA_AUDIO_EXTS = {".wav", ".mp3", ".m4a", ".flac", ".ogg"}
MEDIA_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"}
_FP_CHUNK = 1024 * 1024


def _media_type_for_filename(name: str) -> str:
    ext = Path(name).suffix.lower()
    if ext in MEDIA_VIDEO_EXTS:
        return "video"
    if ext in MEDIA_AUDIO_EXTS:
        return "audio"
    return "image" if ext in MEDIA_IMAGE_EXTS else ""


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


@app.post("/api/upload")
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
        meta = (probe_media_file(duplicate) if media_type in ("video", "audio")
                else (_probe_image_size(duplicate) if media_type == "image" else {}))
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


class SwapAlignPreviewReq(BaseModel):
    guide_video: str = ""
    out_name: str = ""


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


@app.post("/api/swap/align-preview")
def api_swap_align_preview(req: SwapAlignPreviewReq) -> dict[str, Any]:
    """裁出与成品同帧数/同时长的原片预览副本，供人物替换页「对齐时长 / 原片时长」切换。"""
    src = Path(req.guide_video.strip())
    out = OUTPUT_DIR / "videos" / Path(req.out_name.strip()).name
    if not src.is_file() or not out.is_file():
        raise HTTPException(status_code=400, detail="找不到原片或成品视频")
    out_frames, _, out_dur = _probe_video_frames(out)
    src_frames, _, src_dur = _probe_video_frames(src)
    if out_frames <= 0 or src_frames <= 0:
        raise HTTPException(status_code=400, detail="无法读取视频帧数")
    info = {
        "aligned": False, "src_frames": src_frames, "out_frames": out_frames,
        "src_duration": round(src_dur, 2), "out_duration": round(out_dur, 2),
    }
    if out_frames >= src_frames - 1:
        return info
    ffmpeg = find_tool("ffmpeg")
    if not ffmpeg:
        raise HTTPException(status_code=400, detail="未检测到 FFmpeg")
    prev_dir = CACHE_DIR / "swap_preview"
    prev_dir.mkdir(parents=True, exist_ok=True)
    sig = hashlib.sha256(f"{src}|{out.name}|{out_frames}".encode("utf-8")).hexdigest()[:12]
    dst = prev_dir / f"align_{sig}.mp4"
    if not dst.is_file() or dst.stat().st_size < 1024:
        tmp = dst.with_suffix(".tmp.mp4")
        proc = subprocess.run(
            [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(src),
             "-r", "24", "-frames:v", str(out_frames),
             "-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p",
             "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(tmp)],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        if proc.returncode != 0 or not tmp.is_file():
            raise HTTPException(status_code=500, detail=f"裁切对齐预览失败：{(proc.stderr or '')[-200:]}")
        os.replace(tmp, dst)
    info.update({"aligned": True, "url": f"/cache/swap_preview/{dst.name}", "path": str(dst)})
    return info


class MediaFromOutputReq(BaseModel):
    kind: str = ""  # image | video | swap
    name: str = ""


@app.post("/api/media/add-from-output")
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


@app.get("/api/media/library")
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


@app.post("/api/media/library/order")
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


@app.post("/api/media/remove")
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


@app.post("/api/media/clear")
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


def _write_output_meta(out_path: Path, payload: dict[str, Any]) -> None:
    try:
        meta_path = out_path.with_suffix(".meta.json")
        meta_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    except OSError:
        pass


def render_output_name(template: str, default_name: str, *, ts: str = "", size: str = "",
                       sec: str = "", seed: int = -1, kind: str = "", mp: str = "") -> str:
    """按用户模板生成成品文件名；非法的模板/空结果回退到 default_name。

    支持占位符 {ts} {size} {sec} {seed} {type}（type=img|vid）。{size} 渲染为「<MP>MP_宽x高」，
    {sec} 渲染为纯秒数（不带中文），生图等无时长任务自动去掉 {sec}s。扩展名沿用 default_name，
    若模板已自带同名扩展名则不重复追加。清洗路径分隔符等危险字符，防止目录穿越。
    """
    tpl = (template or "").strip()
    if not tpl:
        return default_name
    # 兼容中文别名与全角花括号：按中文说明手写 {种子} 时同样能替换成具体种子。
    tpl = tpl.replace("｛", "{").replace("｝", "}")
    for alias in ("{随机种子}", "{种子}"):
        tpl = tpl.replace(alias, "{seed}")
    ext = Path(default_name).suffix  # .png / .mp4
    seed_s = str(seed) if seed is not None and seed >= 0 else "rand"
    sec_s = str(sec or "").strip()
    if not sec_s:
        tpl = re.sub(r"[_.\-\s]*\{sec\}s?", "", tpl)
    size_s = f"{mp}MP_{size}" if (mp and size) else size
    try:
        name = tpl.format(ts=ts, size=size_s, sec=sec_s, seed=seed_s, type=kind)
    except (KeyError, ValueError, IndexError):
        return default_name
    # 去掉扩展名后再清洗，避免把 . 也误伤；统一回填安全扩展名。
    stem = name[:-len(ext)] if ext and name.lower().endswith(ext.lower()) else name
    stem = re.sub(r'[\\/:*?"<>|\r\n\t]', "_", stem)   # 路径分隔符/非法字符
    stem = re.sub(r'\s+', " ", stem).strip(" .")
    if not stem:
        return default_name
    return stem[:120] + ext


def output_name_from_request(req: Any, default_name: str, **vars: Any) -> str:
    """从请求读取 name_template 并渲染；req 无该字段（老请求体）时回退默认。"""
    mp = str(getattr(req, "megapixels", "") or getattr(req, "mp", "") or "").lower().replace("mp", "").strip()
    vars.setdefault("mp", mp)
    return render_output_name(str(getattr(req, "name_template", "") or ""), default_name, **vars)


def _resolve_generation_seed(req: Any) -> int:
    """真跑前把随机种子(-1)掷成具体值，保证 --seed 与文件名 {seed} 一致且可复现。"""
    try:
        s = int(getattr(req, "seed", -1))
    except (TypeError, ValueError):
        s = -1
    if s < 0:
        s = secrets.randbelow(2**31 - 1) + 1
        try:
            setattr(req, "seed", s)
        except Exception:
            pass
        TASKS.log(f"🎲 本次随机种子：{s}（已写入命令与成品文件名，便于复现）")
        TASKS.set_run_meta({"seed": s})
    return s


@app.get("/api/gallery")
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


@app.get("/api/gallery/thumb")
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


@app.post("/api/gallery/delete")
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


@app.post("/api/open-folder")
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


@app.post("/api/open-image")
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
    txt = re.sub(r"<think>.*?</think>", "", raw or "", flags=re.S | re.I).strip()
    m_fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", txt, flags=re.S | re.I)
    if m_fence:
        txt = m_fence.group(1).strip()
    else:
        s_idx = txt.find("{")
        e_idx = txt.rfind("}")
        if s_idx != -1 and e_idx > s_idx:
            txt = txt[s_idx : e_idx + 1]
    obj = json.loads(txt)
    if not isinstance(obj, dict):
        raise ValueError("JSON root is not an object")
    return obj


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


@app.get("/api/llm/providers")
def api_llm_providers() -> dict[str, Any]:
    """AI 强化窗口的提供商预设：base URL / 默认模型 / 申请网址。"""
    path = ROOT_DIR / "llm-providers.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        providers = data.get("providers", [])
    except Exception:
        providers = []
    return {"ok": True, "providers": providers}


@app.get("/api/system-prompts")
def api_system_prompts() -> dict[str, Any]:
    """列出系统提示词文件（内置官方 guide + 用户放进目录的文件）。"""
    try:
        items = prompt_system.list_prompts()
        return {"ok": True, "dir": str(prompt_system.PROMPT_DIR), "auto": prompt_system.AUTO_VALUE,
                "custom": prompt_system.CUSTOM_VALUE, "items": items}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"读取系统提示词目录失败：{exc}") from exc


@app.get("/api/system-prompt/content")
def api_system_prompt_content(name: str = "") -> dict[str, Any]:
    try:
        return {"ok": True, "name": name, "content": prompt_system.read_prompt(name)}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/system-prompt/save")
def api_system_prompt_save(req: SystemPromptSaveReq) -> dict[str, Any]:
    try:
        name = prompt_system.save_prompt(req.name, req.content)
        return {"ok": True, "name": name}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/llm/test")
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


@app.post("/api/llm/models")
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


@app.post("/api/analyze-media")
def api_analyze_media(req: AnalyzeMediaReq) -> dict[str, Any]:
    cfg = load_config()
    if not _llm_configured(cfg):
        raise HTTPException(status_code=400, detail="尚未配置大模型接口，请到右上角『设置』填写支持看图的模型。")
    model_name = (cfg.get("llm_model") or "").strip()
    has_role = bool(req.role_image.strip())
    has_video = bool(req.guide_video.strip())
    if not model_name:
        raise HTTPException(status_code=400, detail="请先在『设置』填写模型名称。")
    if not has_role and not has_video:
        raise HTTPException(status_code=400, detail="请先上传角色参考图或原动作视频。")
    candidates = _vision_model_candidates(cfg, model_name)
    if not candidates:
        raise HTTPException(
            status_code=400,
            detail=f"当前模型「{model_name}」不能看图。{_vision_model_hint(cfg.get('llm_provider'))}。",
        )

    strict = "Return STRICT JSON only — no markdown fences, no commentary. "
    if has_role:
        path = _ensure_upload_path(req.role_image)
        image_uri = _image_to_data_uri(path)
        sys_prompt = (
            "You help fill in a character-swap / motion-transfer form for a video generation model. The image is the appearance "
            "reference of the character whose identity and appearance will appear in the target video, reproducing the actions of "
            "a performer in a source video. The character may be a human, a humanoid (alien, cartoon, mascot) or an "
            "anthropomorphic animal. " + strict +
            "Keys:\n"
            '- "role_desc": concise English description (20-40 words) of the visible traits that distinguish this character: '
            "species or being type, face, hair or fur, colors, every clothing layer or body marking with its color, notable "
            "accessories, body proportions. "
            "For cartoons, mascots, anime or animals also give head-to-body proportions and rendering style. "
            "Only describe what is visible; do not describe the background; do not write tags like <Picture 1>.\n"
            '- "char_type": "realistic", "cartoon_3d" or "anime".\n'
            '- "is_turnaround": true only if the image is a multi-view character sheet showing the same character several times.\n'
            '- "crop_warning": if the image looks like an uncropped phone screenshot, a short Chinese tip; otherwise "".'
            + (
                '\n- "bg_desc": concise English noun phrase (8-20 words) describing the visible background, setting, '
                'backdrop colors and lighting direction of this image, for motion transfer where the background '
                'of the target video comes from this image; do not mention the character.'
                if req.include_bg else ""
            )
        )
        user_content: Any = [
            {"type": "text", "text": "Describe the character in this reference image."},
            {"type": "image_url", "image_url": {"url": image_uri}},
        ]
    else:
        path = _ensure_upload_path(req.guide_video)
        image_uri = _video_frames_to_data_uri(path)
        sys_prompt = (
            "You help fill in a character-swap / motion-transfer form. The image shows frames from the SOURCE video; identify "
            "the ONE character whose position, actions, expressions, lip-sync and timing the reference character will inherit. "
            "The character may be a human, a humanoid (alien, cartoon, mascot) or an anthropomorphic animal. "
            + strict +
            "Keys:\n"
            '- "target_desc": a natural English noun phrase with a leading article (a/an/the) singling out the character whose performance is reproduced in the source video, including their appearance, hair or fur, outfit or markings and colors, e.g. "the character with short dark hair wearing a blue jacket". '
            'Use neutral words (character, figure, creature) instead of gender or species assumptions; use gender words only when clearly visible. '
            'If only one character appears, still describe that character.\n'
            '- "shot_note": one short Chinese sentence (40 chars max) naming who you picked, or "单人镜头，动作对象留空即可".'
        )
        user_content = [
            {"type": "text", "text": "Who in these source-video frames provides the motion and timing to reproduce?"},
            {"type": "image_url", "image_url": {"url": image_uri}},
        ]

    resp = None
    last_err: HTTPException | None = None
    is_local = _llm_is_local(str(cfg.get("llm_api_base") or ""))
    timeout_s = 90 if is_local else 60
    retry_kw = (
        "1113", "1305", "余额", "资源包", "quota", "model_not_found", "1210", "不支持", "访问量", "稍后再试",
        "not found", "does not support", "multimodal", "image", "vision", "out of memory", "loading model",
    )
    for cand in candidates + (candidates[:1] if is_local else candidates[:3]):
        try:
            r = requests.post(
                _llm_chat_url(cfg["llm_api_base"]),
                headers=_llm_headers(cfg.get("llm_api_key", "")),
                json={
                    "model": cand,
                    "messages": [
                        {"role": "system", "content": sys_prompt},
                        {"role": "user", "content": user_content},
                    ],
                    "temperature": 0.2,
                    "max_tokens": 1200,
                },
                timeout=timeout_s,
            )
        except requests.exceptions.Timeout as exc:
            last_err = HTTPException(status_code=504, detail=f"看图识别超时（{timeout_s}秒）：「{cand}」未及时响应，请确认本地模型支持看图且已加载完成。")
            if is_local:
                continue
            raise last_err from exc
        except Exception as exc:
            last_err = HTTPException(status_code=502, detail=f"调用大模型接口失败：{exc}")
            if is_local:
                continue
            raise last_err from exc
        if r.ok:
            resp = r
            model_name = cand
            break
        body_txt = r.text or ""
        low = body_txt.lower()
        retryable = r.status_code == 429 or (
            r.status_code in ((400, 404, 422, 500, 502, 503) if is_local else (400, 402, 403, 404, 429))
            and (is_local or any(k in low for k in retry_kw))
        )
        if retryable:
            last_err = _vision_error(r, cand, cfg.get("llm_provider") or "")
            if r.status_code == 429:
                time.sleep(1.2)
            continue
        raise _vision_error(r, cand, cfg.get("llm_provider") or "")
    if resp is None:
        raise last_err or HTTPException(status_code=502, detail="看图识别失败：没有可用的视觉模型。")

    raw_text = _extract_llm_content(resp.json())
    try:
        parsed = _parse_llm_json(raw_text)
    except Exception as exc:
        raise HTTPException(status_code=502, detail="模型返回内容不是有效 JSON，请重试或更换视觉模型。") from exc

    if has_role:
        char_type = str(parsed.get("char_type") or "").strip().lower()
        return {
            "ok": True,
            "model": model_name,
            "role_desc": str(parsed.get("role_desc") or "").strip(),
            "char_type": char_type if char_type in ("realistic", "cartoon_3d", "anime") else "realistic",
            "is_turnaround": str(parsed.get("is_turnaround")).strip().lower() in ("true", "1", "yes"),
            "crop_warning": str(parsed.get("crop_warning") or "").strip(),
            "bg_desc": str(parsed.get("bg_desc") or "").strip() if req.include_bg else "",
        }
    target_desc = str(parsed.get("target_desc") or "").strip().rstrip(".。")
    return {
        "ok": True,
        "model": model_name,
        "target_desc": target_desc,
        "shot_note": str(parsed.get("shot_note") or "").strip(),
    }


@app.post("/api/rewrite-swap-prompt")
def api_rewrite_swap_prompt(req: RewriteSwapPromptReq) -> dict[str, Any]:
    """按用户要求整体改写角色替换 / 动作迁移提示词：只看全部参考图，输出六段式英文提示词。"""
    cfg = load_config()
    if not _llm_configured(cfg):
        raise HTTPException(status_code=400, detail="尚未配置大模型接口，请到右上角『设置』填写支持看图的模型。")
    model_name = (cfg.get("llm_model") or "").strip()
    if not model_name:
        raise HTTPException(status_code=400, detail="请先在『设置』填写模型名称。")
    candidates = _vision_model_candidates(cfg, model_name)
    if not candidates:
        raise HTTPException(
            status_code=400,
            detail=f"当前模型「{model_name}」不能看图。{_vision_model_hint(cfg.get('llm_provider'))}。",
        )
    role_paths = [p.strip() for p in (req.role_images or []) if p and p.strip()][:7]
    if not role_paths:
        raise HTTPException(status_code=400, detail="请先上传角色参考图。")
    uris = [_image_to_data_uri(_ensure_upload_path(p)) for p in role_paths]
    ref_tags = ", ".join(f"<Picture {i}>" for i in range(1, len(role_paths) + 1))
    user_text = (req.prompt or "").strip()[:1500]
    engine = (req.swap_engine or "viggle_swap").strip().lower()
    asset_type = (req.asset_type or "portrait").strip().lower()
    zh = (req.lang or "zh").strip().lower() != "en"
    if engine == "avatar":
        # 数字人 = 静态角色图 + 音频驱动口型（Ref2VA 多模态参考），没有视频引导；
        # 只使用 <Picture 1> 锁身份与画面、<Audio 1> 驱动表演并 1:1 复用音轨。
        if zh:
            sys_prompt = (
                "你是 MiniMax-H3 数字人（音频驱动静态人像）提示词撰写器（sfumato-ai/tela，Ref2VA）。\n"
                f"按序编号的参考图为：{ref_tags}，附加音频为 <Audio 1>。\n"
                "本玩法没有参考视频，禁止出现 <Video 1>，禁止写换人或动作迁移指令。\n"
                "输出语言：中文，陈述句，现在时，使用中文标点。只描述成片播放时是什么样，以正向陈述写清来源分工。\n"
                "严格按以下六个段落顺序输出，subject_definitions: 位于第一行：\n"
                "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
                "段落标题、<Picture N> / <Subject N> / <Audio 1> 标签以及 fully_preserved / fully_copy 标记保持英文原样。\n"
                "规则：\n"
                "1) subject_definitions：<Subject 1> 是 <Picture 1> 中的人物，面容、五官、发型与服饰与 <Picture 1> 完全一致；"
                "<Picture 1> 是人物身份、构图、景别与场景的唯一权威；<Audio 1> 提供完整人声与配乐，并驱动口型。\n"
                "2) summary：以 [reference generation + audio reuse] 开头，写 <Subject 1> 在 <Picture 1> 的画面中随 <Audio 1> 对口型并带自然表情，"
                "构图、景别与场景全程保持 <Picture 1> 不变，不指定说话或唱歌内容；<Audio 1> 原声 1:1 复用。不引入新标签。\n"
                "3) retention_analysis（逐字执行）：写 '<Picture 1>: fully_preserved - 人物身份、面容、发型、服饰、构图、景别与场景全程保持不变'；"
                "写 '<Audio 1>: fully_copy - <Audio 1> 作为完整音轨 1:1 复用，口型与音素、节奏严格同步'。\n"
                "4) detailed_description：以 '[Shot 1]' 开头，不指定或改变景别与镜头，写清晰的口部动作、自然表情、呼吸与 <Audio 1> 的音素、语速和音量起伏同步；"
                "画面构图、景别、光影与环境完全保持 <Picture 1> 不变；画面文字逐字照录。\n"
                "5) overall_soundscape 与 non_diegetic_music 各写一行：<Audio 1> 1:1 复用为完整音轨；配乐已包含在 <Audio 1> 中则写 N/A。\n"
                "6) 只输出提示词正文：无解释、无 Markdown 代码围栏、无 JSON。\n"
                f"用户要求：\"{user_text}\""
            )
            content: list[dict[str, Any]] = [
                {"type": "text", "text": "按参考图与音频，用中文整体改写数字人提示词。"}
            ]
        else:
            sys_prompt = (
                "You write an audio-driven talking-avatar prompt for MiniMax-H3 (sfumato-ai/tela, Ref2VA multi-reference). "
                f"The attached images are strictly numbered in order: {ref_tags}; the attached audio is <Audio 1>. "
                "There is NO reference video: never mention <Video 1>, character replacement, or motion transfer. "
                "Write in English, plain ASCII punctuation, present tense. Describe the TARGET video as it plays; "
                "NEVER write edit instructions ('replace', 'change', 'make', 'turn into'). "
                "Use EXACTLY these six sections in this order, with subject_definitions: at character 0:\n"
                "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
                "Rules:\n"
                "1) In subject_definitions, define <Subject 1> as the character from <Picture 1>, keeping their appearance, "
                "facial features, hairstyle, and outfit exactly as shown in <Picture 1>. State that <Picture 1> is the sole "
                "authority for character identity, framing, shot scale and scene, and <Audio 1> provides the complete vocal "
                "and musical performance driving lip-sync.\n"
                "2) In summary, start with '[reference generation + audio reuse]' and write an audio-driven video of <Subject 1> "
                "from <Picture 1> lip-syncing to <Audio 1> with natural facial expressions, keeping the framing, shot scale and "
                "environment of <Picture 1> unchanged, without specifying speech or singing content. "
                "<Audio 1> is reused 1:1 as the complete soundtrack. Never introduce new reference tags.\n"
                "3) In retention_analysis, which is obeyed literally: write '<Picture 1>: fully_preserved - character identity, "
                "facial features, hairstyle, outfit, framing, shot scale and scene from <Picture 1> remain unchanged throughout'; "
                "write '<Audio 1>: fully_copy - <Audio 1> is reused 1:1 as the complete final audio, with lip movements "
                "strictly matching the phonemes and rhythm of <Audio 1>'.\n"
                "4) In detailed_description, open with '[Shot 1]' and do NOT specify or change shot scale, framing or camera "
                "movement: describe natural mouth articulation, subtle facial expressions and breathing following the phonemes, "
                "cadence and dynamic volume of <Audio 1>, while the framing, shot scale, composition, lighting and environment "
                "of <Picture 1> are held throughout. Quote burned-in on-screen text verbatim.\n"
                "5) In overall_soundscape and non_diegetic_music, write one line each: <Audio 1> reused 1:1 as the complete "
                "soundtrack, and 'N/A' when the music is already contained in <Audio 1>.\n"
                "6) Output ONLY the prompt text: no explanations, no markdown fences, no JSON, no non-ASCII punctuation.\n"
                f"The user's instruction: \"{user_text}\""
            )
            content: list[dict[str, Any]] = [
                {"type": "text", "text": "Rewrite the talking-avatar prompt strictly from the reference image and audio."}
            ]
    elif engine == "motion_transfer":
        # 动作迁移 = Viggle Remake 视频画布精确动作 + <Picture 1> 人物与背景双替换。
        # 实测：Ref2VA 的 :prompt 语义引用与完整 VAE 视频参考均无法逐帧复刻动作；
        # 只有 --remake on 的画布能锁定 <Video 1> 的动作，提示词再把人物与场景归属改到 <Picture 1>。
        if zh:
            sys_prompt = (
                "你是 MiniMax-H3 Viggle Remake 动作迁移提示词撰写器（sfumato-ai/tela，--remake on）。\n"
                f"按序编号的参考图为：{ref_tags}。<Picture 1> 同时给出成片表演者的外貌与成片场景的背景、光影；"
                "<Video 1> 是编辑源视频，提供镜头、切点、运镜以及全部表演精确的动作、表情、口型与时序。\n"
                "用户指令（中文或英文）可补充动作、运镜以及附加参考图的用途；严格按用户指令分配每张参考图的角色与场景归属。\n"
                "人物可以是真人、人形角色或拟人动物；使用中性词：人物、表演者、外貌、面容、发色或毛发、服饰或斑纹。\n"
                "输出语言：英文（Viggle Remake 引擎实测中文提示词会使角色与背景绑定失效并退回原视频画面），陈述句，现在时，使用英文标点。"
                "只描述成片播放时是什么样，以正向陈述写清各素材的来源分工。\n"
                "严格按以下六个段落顺序输出，subject_definitions: 位于第一行：\n"
                "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
                "段落标题、<Picture N> / <Video N> / <Subject N> / <Audio N> 标签以及 fully_preserved / motion_preserved / fully_copy 标记保持英文原样。\n"
                "规则：\n"
                "1) subject_definitions：以 '<Video 1> is the source video for the editing task: ...' 开头，写明它提供镜头、切点、运镜以及全部表演精确的动作、表情与时序；"
                "用 <Subject 1> 定义 <Picture 1> 中的人物，写出具体可辨识的面容、发色与发型、服饰、配饰，写明它出现在 <Video 1> 被复刻表演的人物位置并复刻其精确动作、表情、口型与时序；"
                "用 <Subject 2> 定义 <Video 1> 中被复刻表演的人物动作来源；"
                "用 <Subject 3> 定义 <Picture 1> 中的背景、场景与光影（陈设、色彩与光线方向），作为成片全片场景并沿用 <Video 1> 的镜头与运镜；"
                "每张附加 <Picture N> 单独一行写明其补充的外观、道具或场景细节；复用原声时定义 <Audio 1>。\n"
                "2) summary：以 [video editing + character and setting replacement + audio reuse] 开头（复用原声时保留 + audio reuse），"
                "用 'becomes' 描述 <Subject 1> 出现在 <Video 1> 被复刻表演的人物位置、在 <Subject 3> 的场景中复刻 <Subject 2> 的精确动作与表情；不引入新标签。\n"
                "3) retention_analysis（逐字执行）：写 '<Video 1> (source video editing): fully_preserved - 镜头、切点、构图与运镜以及全部表演的动作、表情、口型与时序。'；"
                "写 '<Picture 1> (appears in [Shot 1]): fully_preserved - 成片每一帧的人物身份、面容、发型、服饰以及背景、场景与光影均来自 <Picture 1>。'；"
                "写 '<Subject 1> (throughout [Shot 1]): fully_preserved - ...'（写明具体外貌来自 <Picture 1>）；"
                "写 '<Subject 2> (throughout [Shot 1]): motion_preserved - 身体动作、转头、表情时序、口型、视线、位置与景别来自 <Video 1>。'；"
                "写 '<Subject 3> (throughout [Shot 1]): fully_preserved - 背景、场景与光影来自 <Picture 1>，镜头与运镜来自 <Video 1>。'；"
                "每张附加 <Picture N> 写一行 'reference - ...'；复用原声时写 '<Audio 1>: fully_copy - <Audio 1> 作为完整音轨 1:1 复用。'。\n"
                "4) detailed_description：开头一句写视觉风格、色彩与光影取自 <Picture 1>，构图与运镜取自 <Video 1>；"
                "随后写 '[Shot 1]'（无时间戳；真实切点才加 '[Shot N] At MM:SS.mmm'），用 2-4 句现在时描述 <Subject 1> "
                "在 <Subject 3> 的场景中按 <Video 1> 精确的动作与时序完成表演，以及外观与背景来源；"
                "说话或唱歌写 '(S1) sings [unclear]' 形式，画面文字逐字照录。\n"
                "5) overall_soundscape 与 non_diegetic_music 各写一行：环境音与物理声响、观众听到的配乐或 N/A。\n"
                "6) 只输出提示词正文：无解释、无 Markdown 代码围栏、无 JSON。\n"
                f"用户要求：\"{user_text}\""
            )
            content: list[dict[str, Any]] = [
                {"type": "text", "text": "按参考图与动作源视频的精确分工，输出英文动作迁移提示词。"}
            ]
        else:
            sys_prompt = (
                "You write a Viggle Remake MOTION-TRANSFER prompt for MiniMax-H3 (sfumato-ai/tela, --remake on). "
                f"The attached images are strictly numbered in order: {ref_tags}. "
                "<Picture 1> supplies BOTH the performer's appearance and the background, setting and lighting of the target video. "
                "<Video 1> is the source video for the editing task: it provides the shots, cuts, camera framing and movement, "
                "and the exact motion, expressions, lip-sync and timing of every performance. "
                "The user's instruction (Chinese or English) may add motion, camera or supplementary reference notes; "
                "obey its reference assignment EXACTLY. "
                "Characters may be humans, humanoids (aliens, cartoons, mascots) or anthropomorphic animals; "
                "use neutral words such as character, performer, appearance, face, hair or fur, and outfit or markings. "
                "Write in English, plain ASCII punctuation, present tense. Describe the TARGET video as it plays; "
                "NEVER write edit instructions ('replace', 'change', 'make', 'turn into'). "
                "Use EXACTLY these six sections in this order, with subject_definitions: at character 0:\n"
                "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
                "Rules:\n"
                "1) In subject_definitions, start with '<Video 1> is the source video for the editing task: ...' stating that it "
                "supplies the shots, cuts, camera framing and movement, and the exact motion, expression, lip-sync and timing of every performance. "
                "Define <Subject 1> as the character in <Picture 1> with visible traits (face, hair or fur, outfit or markings, accessories) "
                "precise enough to identify that character, and state that <Subject 1> becomes the performer at the position of the character "
                "whose performance is reproduced in <Video 1>, performing the exact body motion, head turns, expressions, lip-sync, gaze, "
                "position and timing of that performance. "
                "Define <Subject 2> as the character whose performance is reproduced in <Video 1>. "
                "Define <Subject 3> as the background, setting and lighting shown in <Picture 1>, forming the setting throughout the clip "
                "while following the camera framing and camera movement of <Video 1>. "
                "Place every additional <Picture N> on its own line for supplementary appearance, prop or scene details; "
                "define <Audio 1> when the source soundtrack is reused.\n"
                "2) In summary, start with '[video editing + character and setting replacement + audio reuse]' (drop '+ audio reuse' when audio is not kept) "
                "and use 'becomes' to describe the result state: <Subject 1> from <Picture 1> at the position of the character whose performance "
                "is reproduced, performing every movement and expression of <Subject 2> inside <Subject 3>, with the original sound from <Audio 1>. "
                "Never introduce new reference tags.\n"
                "3) In retention_analysis, which is obeyed literally: "
                "write '<Video 1> (source video editing): fully_preserved - the shots and the cuts, the camera framing and movement, "
                "and the motion, expressions, lip-sync and timing of every performance.'; "
                "'<Picture 1> (appears in [Shot 1]): fully_preserved - the identity, face, hair or fur, outfit or markings of <Subject 1>, "
                "and the background, setting and lighting of <Subject 3> in every frame come from <Picture 1>.'; "
                "one '<Subject 1> (throughout [Shot 1]): fully_preserved - ...' line with exact visible traits from <Picture 1>; "
                "one '<Subject 2> (throughout [Shot 1]): motion_preserved - body motion, head turns, expression timing, mouth movement, "
                "lip-sync, gaze, position and scale come from <Video 1>.' line; "
                "one '<Subject 3> (throughout [Shot 1]): fully_preserved - the background, setting and lighting come from <Picture 1>, "
                "with the camera framing and camera movement of <Video 1>.' line; "
                "one '<Picture N> (appears in [Shot 1]): reference - ...' line per extra picture; "
                "'<Audio 1>: fully_copy - <Audio 1> is reused 1:1 as the complete final audio track.' when audio is kept. "
                "Never write (Sx) speaker IDs in retention_analysis.\n"
                "4) In detailed_description, open with one sentence on the visual style, colour and lighting from <Picture 1>, "
                "and the framing and camera movement from <Video 1>. Then write '[Shot 1]' with no timestamp "
                "(add '[Shot N] At MM:SS.mmm' only for real cuts, strictly increasing and within the clip duration), "
                "2-4 present-tense sentences describing <Subject 1> performing every movement and expression of the character whose "
                "performance is reproduced in <Video 1> inside <Subject 3>, with the exact identity and background from <Picture 1>. "
                "For talking or singing write '(S1) sings [unclear]' and quote burned-in on-screen text verbatim.\n"
                "5) In overall_soundscape and non_diegetic_music, write one line each: ambience and physical sounds, "
                "and the music heard by the audience or 'N/A'. Preserve the original soundtrack unless the user asked otherwise.\n"
                "6) Output ONLY the prompt text: no explanations, no markdown fences, no JSON, no non-ASCII punctuation.\n"
                f"The user's instruction: \"{user_text}\""
            )
            content: list[dict[str, Any]] = [
                {"type": "text", "text": "Rewrite the motion-transfer prompt strictly following the user's reference images."}
            ]
    elif engine != "ref2va":
        # 人物替换 = Viggle Remake Swap（--remake on）：官方 short_guide.md 写作契约，中英双语
        if zh:
            sys_prompt = (
                "你是 MiniMax-H3 Viggle Remake 人物替换提示词撰写器（sfumato-ai/tela，--remake on）。\n"
                f"按序编号的参考图为：{ref_tags}。" +
                "用户指令（中文或英文）定义哪张 <Picture N> 的角色继承 <Video 1> 中哪个人物的位置、动作、表情、口型与时序；"
                "严格按用户给出的左右位置与身份映射撰写。\n"
                "人物可以是真人、人形角色或拟人动物；使用中性词：人物、表演者、外貌、面容、发色或毛发、服饰或斑纹。\n"
                "输出语言：中文，陈述句，现在时，使用中文标点。只描述成片播放时是什么样，以正向陈述写清来源分工。\n"
                "严格按以下六个段落顺序输出，subject_definitions: 位于第一行：\n"
                "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
                "段落标题、<Picture N> / <Video N> / <Subject N> / <Audio N> 标签以及 fully_preserved / reference / fully_copy 标记保持英文原样。\n"
                "规则：\n"
                "1) subject_definitions：以 '<Video 1> 是本次编辑任务的源视频：...' 开头，写明它提供镜头、切点、运镜、背景、光影以及全部表演的动作、表情与时序；"
                "每张 <Picture N> 单独一行，绑定对应的 <Subject N> 与 <Video 1> 中被继承表演的人物；"
                "每位独立角色写一个 <Subject N>，必须写清参考图中具体可辨识的外貌特征（面容、发色与发型、服饰、配饰），不能只写泛指的‘角色’；复用原声时定义 <Audio 1>。\n"
                "2) summary：以 [video editing + character replacement + audio reuse] 开头（复用原声时保留 + audio reuse），"
                "用 'becomes' 表达替换后的结果状态，写明其余人物、场景与音轨保持原样，镜头、切点、运镜、动作与时序来自 <Video 1>。不引入新标签。\n"
                "3) retention_analysis（逐字执行）：写 '<Video 1> (source video editing): fully_preserved - ...'；"
                "每张参考图写一行 '<Picture N> (appears in [Shot 1]): fully_preserved - ...'，写明 <Subject N> 的身份、面容、发型、服饰在每一帧来自 <Picture N>；"
                "每位换入角色写一行 '<Subject N> (throughout [Shot 1]): fully_preserved - ...'；"
                "原视频表演者写一行 '<Subject M> (throughout [Shot 1]): motion_preserved - ...'；"
                "复用原声时写 '<Audio 1>: fully_copy - <Audio 1> 作为完整音轨 1:1 复用。'。\n"
                "4) detailed_description：开头一句写视觉风格、光影、色彩与镜头风格，随后写 '[Shot 1]'（无时间戳；真实切点才加 '[Shot N] At MM:SS.mmm'），"
                "每镜头 2-4 句现在时，写构图与运镜、各 <Subject N> 的位置、按 <Video 1> 动作与时序完成的表演，以及外观来源 <Picture N>；"
                "说话或唱歌写 '(S1) sings [unclear]' 形式，画面文字逐字照录。\n"
                "5) overall_soundscape 与 non_diegetic_music 各写一行：环境音与物理声响、观众听到的配乐或 N/A。\n"
                "6) 只输出提示词正文：无解释、无 Markdown 代码围栏、无 JSON。\n"
                f"用户要求：\"{user_text}\""
            )
            content: list[dict[str, Any]] = [
                {"type": "text", "text": "按用户的角色映射关系，用中文整体改写人物替换提示词。"}
            ]
        else:
            sys_prompt = (
                "You write a Viggle Remake character-swap prompt for MiniMax-H3 (sfumato-ai/tela, --remake on). "
                f"The attached images are strictly numbered in order: {ref_tags}. "
                "The user's instruction (Chinese or English) defines WHICH <Picture N> character inherits the position, "
                "motion, expressions, lip-sync and timing of WHICH character in <Video 1>. "
                "Obey the user's mapping EXACTLY — never swap left/right or reassign identities. "
                "Characters may be humans, humanoids (aliens, cartoons, mascots) or anthropomorphic animals; "
                "use neutral words such as character, performer, appearance, face, hair or fur, and outfit or markings. "
                "Write in English, plain ASCII punctuation, present tense. Describe the TARGET video as it plays; "
                "NEVER write edit instructions ('replace', 'change', 'make', 'turn into'). "
                "Use EXACTLY these six sections in this order, with subject_definitions: at character 0:\n"
                "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
                "Rules:\n"
                "1) In subject_definitions, start with '<Video 1> is the source video for the editing task: ...' stating that it "
                "supplies the shots, cuts, camera framing and movement, background, lighting, and the complete motion, expression and timing of every performance. "
                "Place every <Picture N> on its own line and bind it to its <Subject N> and to the specific character in <Video 1> whose performance is inherited. "
                "Write ONE <Subject N> per individual character, never one subject for a group; describe visible traits from the attached image "
                "(face, hair or fur, outfit or markings, accessories) precisely enough to exclude every other character in frame. "
                "Define <Audio 1> when the source soundtrack is reused.\n"
                "2) In summary, start with '[video editing + character replacement + audio reuse]' (drop '+ audio reuse' when audio is not kept) "
                "and use 'becomes' to describe the result state, not operation verbs. State that all other characters, the place and the soundtrack are unchanged, "
                "and the shots, cuts, camera, motion and timing of <Video 1> are kept. Never introduce new reference tags.\n"
                "3) In retention_analysis, which is obeyed literally: "
                "write '<Video 1> (source video editing): fully_preserved - the shots and the cuts, the camera framing and movement, the background, the lighting, "
                "the unchanged characters, and the motion, expressions, lip-sync and timing of every performance.'; "
                "one '<Picture N> (appears in [Shot 1]): fully_preserved - ...' line per picture stating that the identity, face, hair or fur "
                "and outfit or markings of <Subject N> in every frame come from <Picture N>; "
                "one '<Subject N> (throughout [Shot 1]): fully_preserved - ...' line per swapped-in subject with its exact visible traits from <Picture N>, "
                "and one '<Subject M> (throughout [Shot 1]): motion_preserved - ...' line for the performer in <Video 1>; "
                "'<Audio 1>: fully_copy - <Audio 1> is reused 1:1 as the complete final audio track.' when audio is kept. "
                "Never write (Sx) speaker IDs in retention_analysis.\n"
                "4) In detailed_description, open with one sentence on the visual style, lighting, colour and camera style, then '[Shot 1]' with no timestamp "
                "(add '[Shot N] At MM:SS.mmm' only for real cuts, strictly increasing and within the clip duration). "
                "Write 2-4 sentences per shot in present tense: framing and camera move, where each <Subject N> stands, what actions and expressions it performs "
                "with the exact motion and timing of <Video 1>, and which <Picture N> provides its appearance. "
                "Never write 'dim' or 'dimly lit'. For talking or singing write '(S1) sings [unclear]' and never guess words; quote burned-in on-screen text verbatim.\n"
                "5) In overall_soundscape and non_diegetic_music, write one line each: ambience and physical sounds, and the music heard by the audience or 'N/A'. "
                "Preserve the original soundtrack unless the user asked otherwise.\n"
                "6) Output ONLY the prompt text: no explanations, no markdown fences, no JSON, no non-ASCII punctuation.\n"
                f"The user's instruction: \"{user_text}\""
            )
            content: list[dict[str, Any]] = [
                {"type": "text", "text": "Rewrite the character-swap prompt strictly following the user's mapping."}
            ]
    else:
        sys_prompt = (
            "You rewrite a prompt for MiniMax-H3 Ref2VA reference-to-video (sfumato-ai/tela), the legacy character-swap path. "
            f"The attached images are strictly numbered in order: {ref_tags}. "
            + "The user's instruction (Chinese or English) defines WHICH character in <Video 1> must be replaced by WHICH <Picture N> character. "
            "Obey the user's mapping EXACTLY — never swap left/right or reassign identities. "
            "Characters may be humans, humanoids (aliens, cartoons, mascots) or anthropomorphic animals; "
            "use neutral words such as character, performer, appearance, face, hair or fur, and outfit or markings. "
            "Rewrite the FULL prompt in English using EXACTLY these six sections:\n"
            "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
            "Rules:\n"
            "1) In subject_definitions, start with one explicit mapping line: "
            "'<Picture N> -> <Subject N> -> <Video 1> <exact character described by the user>'. "
            "Define each <Subject N> as the character in <Picture N> with a concise visible description (face, hair or fur, outfit or markings, colors, accessories).\n"
            "2) In summary, restate the one-to-one mapping and state that identities and positions must never be swapped or mixed.\n"
            "3) In retention_analysis, give each <Subject N> a 'fully_preserved' line for appearance from <Picture N> and an "
            "'attribute_transfer' line for position/pose/expression/lip-sync ONLY from the matched character in <Video 1>; add '<Audio 1>: fully_copy'.\n"
            "4) In detailed_description, start with '[Shot 1]' and describe each replaced character by their exact position in <Video 1> "
            "(e.g. left/right/foreground) with the <Picture N> identity, preserving camera, background, lighting, actions and audio.\n"
            "5) In overall_soundscape and non_diegetic_music, keep the original audio unchanged unless the user asked otherwise.\n"
            "6) Output ONLY the prompt text: no explanations, no markdown fences, no JSON.\n"
            f"The user's instruction: \"{user_text}\""
        )
        content: list[dict[str, Any]] = [
            {"type": "text", "text": "Rewrite the character-swap prompt strictly following the user's mapping."}
        ]
    for i, uri in enumerate(uris, 1):
        content.append({"type": "text", "text": f"<Picture {i}>:"})
        content.append({"type": "image_url", "image_url": {"url": uri}})
    is_local = _llm_is_local(str(cfg.get("llm_api_base") or ""))
    timeout_s = 120 if is_local else 90
    last_err: HTTPException | None = None
    for cand in candidates + (candidates[:1] if is_local else candidates[:2]):
        try:
            r = requests.post(
                _llm_chat_url(cfg["llm_api_base"]),
                headers=_llm_headers(cfg.get("llm_api_key", "")),
                json={
                    "model": cand,
                    "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": content}],
                    "temperature": 0.2,
                    "max_tokens": 3000,
                },
                timeout=timeout_s,
            )
        except requests.exceptions.Timeout as exc:
            last_err = HTTPException(status_code=504, detail=f"AI 改写超时（{timeout_s}秒）：「{cand}」未及时响应。")
            if is_local:
                continue
            raise last_err from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"调用大模型接口失败：{exc}") from exc
        if r.ok:
            out = _clean_model_output(_extract_llm_content(r.json()))
            if not out:
                raise HTTPException(status_code=502, detail="模型返回了空内容，请重试。")
            return {"ok": True, "prompt": out, "model": cand}
        last_err = _vision_error(r, cand, cfg.get("llm_provider") or "")
        if not is_local and r.status_code not in (400, 402, 403, 404, 429):
            raise last_err
    raise last_err or HTTPException(status_code=502, detail="AI 改写失败：没有可用的视觉模型。")


def _clean_model_output(text: str) -> str:
    t = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S | re.I).strip()
    t = re.sub(r"^```[a-zA-Z]*\s*", "", t)
    t = re.sub(r"\s*```\s*$", "", t)
    return t.strip()


# Official MiniMax-H3 identity anchoring for every prompt-writing mode that has reference
# pictures. Bind each subject to its <Picture N> and lock face/identity/hair/clothing with the
# official fully_preserved wording so the generated person closely matches the reference.
_REF_VISUAL_ANCHOR_CORE = (
    "Identity anchoring (official MiniMax-H3 Ref2VA style): describe each subject from what is "
    "actually visible in its <Picture N> and use that picture as the identity anchor, e.g. "
    "'<Subject 1>: the person from <Picture 1>, keeping their exact face, eyes, eyebrows, nose, "
    "lips, skin tone, hairstyle, build and outfit'. Keep face, identity, hair and clothing "
    "fully_preserved from that picture so the generated person closely matches the reference "
    "likeness. Use gender-neutral wording unless the picture clearly shows a specific gender; "
    "never assume the subject is a woman or a man. When multiple <Picture N> refer to different "
    "people, bind each subject to its own picture and state which person in <Video 1> it replaces."
)
# Only the six-section Ref2VA format has these fields; shorter formats use the core rule.
_REF_VISUAL_ANCHOR_RULE = (
    _REF_VISUAL_ANCHOR_CORE
    + " In the six-section format put that anchor in subject_definitions and write "
    "'<Subject N> (throughout [Shot 1]): face, identity, hair, and clothing fully_preserved "
    "from <Picture N>' in retention_analysis."
)


def _build_h3_video_prompt_rules(seconds: float, req_beats: int, *, is_multiref: bool = False) -> str:
    """Official MiniMax-H3 (sfumato-ai/tela) prompt rules: duration pacing, [Shot N], verbatim <d> dialogue, N/A music, and strict || beat control."""
    sec_val = max(1.0, float(seconds or 5.0))
    eff_sec = seconds_to_h3_frames(sec_val) / 24.0
    body_field = "detailed_description" if is_multiref else "integrated_multimodal_description"
    if req_beats >= 2:
        beat_dur = sec_val / float(req_beats)
        window_rule = (
            f"Multi-window rule: output EXACTLY {req_beats} sequential window prompts separated by ' || ' "
            f"(~{beat_dur:.1f}s each). Each beat must be a complete self-contained prompt block continuing seamlessly "
            "from where the previous beat ended—NEVER repeat events or scenes from earlier beats. "
            "Structure rule: only the visual body advances per beat. Repeat the identity block (subject_definitions / summary / "
            "retention_analysis) and the audio block (overall_soundscape / non_diegetic_music) VERBATIM in EVERY beat; "
            "never confine the audio block to the final beat."
        )
    else:
        window_rule = (
            f"Single-pass rule: output ONE continuous prompt for the entire {sec_val:g}s video. "
            "Do NOT insert '||' separators and do NOT split the prompt into separate windows."
        )
    return (
        f"Target duration: {sec_val:g}s (actual {eff_sec:.2f}s at 24fps). Pace camera motion, physical actions, and dialogue naturally for this exact duration without repeating scenes. "
        f"Start {body_field} with '[Shot 1]' stating the visual style and opening framing (no timestamp on Shot 1). "
        f"If an intra-clip scene cut happens, write '[Shot 2] At 00:xx.xxx, the camera cuts to ...' with a strictly increasing timestamp within {eff_sec:.2f}s. "
        "Dialogue rule: assign stable speaker IDs like (S1), (S2) and format spoken lines as: (S1) says: <d>[Language] verbatim line</d> "
        "(e.g., <d>[Chinese] 报警！</d> or <d>[English] Wait!</d>). Keep spoken dialogue ONLY in its original language verbatim—"
        "NEVER translate it, NEVER append parenthetical English translations like (\"Call the police!\"), and NEVER repeat the line. "
        "No-dialogue rule: write spoken lines ONLY when the user's notes explicitly give the exact words or explicitly request dialogue; "
        "when no dialogue is supplied, emit NO <d> tags, NO (Sx) speaker IDs, and NO mention of anyone speaking, whispering, murmuring, "
        "singing, shouting or voice-over anywhere in the prompt — characters stay non-vocal and convey emotion through action and expression alone. "
        "overall_soundscape: 1–3 concise English sentences for ambient sound and physical foley only (do not repeat dialogue). "
        "non_diegetic_music: write 'N/A' UNLESS the user explicitly requests background music / BGM / score. "
        + window_rule
    )


# ---- 生成时自动节拍编排（用户只写一段提示词；系统按显存/时长自动拆成递进 || 节拍）----
MAX_SAFE_SINGLE_PASS_SECONDS = 22.0  # 仅作显存未知时的兜底上限；有显存数据时改用下方档位表
MAX_RECOMMENDED_WINDOW_FRAMES = 209  # 17*12 + 5 (~8.7s / window)

# 显存档位 → 每段目标秒数。低显存保守优先：宁可多分，也别让低配首次生成就卡死/爆显存/等太久。
# 每项 = (显存上限 GiB, 低比特每段秒, 高精度每段秒)。
# 低比特 = int4 / w4a4 / w4a8 / nvfp4 / auto（引擎会选省显存路径）；高精度 = int8 / bf16 / fp16。
# v0.1.7 B36：8G 档从 5s 放宽到 6s —— 5 秒(124帧≈5.17s)整段直出、15 秒(362帧)分 3 段。
# 段数只由「时长/档位目标」决定，不再用 est/safe 放大（档位表本身已按显存分级，显存影响已体现）。
_SEG_TIER_TABLE = (
    (6.0, 4.0, 3.0),
    (8.0, 6.0, 5.0),   # B36: 5→6s（低比特）/ 4→5s（高精度），避免 5 秒短视频被误切
    (12.0, 8.0, 7.0),
    (16.0, 10.0, 8.5),
    (20.0, 12.0, 10.0),
    (24.0, 16.0, 14.0),
)
_SEG_TIER_ABOVE = (24.0, 22.0, 20.0)  # >24G 大幅放宽：低比特 22s / 高精度 20s


def _segment_target_seconds(vram_total_gb: float, dit_quant: str = "") -> tuple[float, str]:
    """按显存档位 + DiT 精度返回 (每段目标秒数, 档位说明)。低显存保守，高显存放宽。"""
    v = float(vram_total_gb or 0.0)
    q = (dit_quant or "").strip().lower()
    heavy = q in ("int8", "w8a8", "bf16", "fp16", "f16")
    q_label = "INT8/高精度" if heavy else "低比特/INT4"
    if v > 0:
        for cap, low_s, heavy_s in _SEG_TIER_TABLE:
            if v <= cap:
                sec = heavy_s if heavy else low_s
                return sec, f"{v:.0f}G显存·{q_label}·保守档 每段{sec:g}s"
        sec = _SEG_TIER_ABOVE[2] if heavy else _SEG_TIER_ABOVE[1]
        return sec, f"{v:.0f}G显存·{q_label}·宽松档 每段{sec:g}s"
    return MAX_SAFE_SINGLE_PASS_SECONDS, "显存未知·默认档"


def estimate_tela_single_pass_gb(mp_val: float, frames: int, ref_img_count: int = 0, has_video_ref: bool = False) -> float:
    """Mirrors tela.exe's internal context-window threshold estimate (GiB)."""
    patch_per_step = max(16.0, float(mp_val or 0.98) * 977.0)
    t_chunks = max(4, (max(73, int(frames)) - 5) // 17)
    total_t = 5 * t_chunks + 2
    vid_tok = (total_t + 1) * patch_per_step
    rcnt = max(0, int(ref_img_count or 0))
    ref_tok = rcnt * (760 if rcnt <= 1 else 620) + (320 if has_video_ref else 0) + 256
    eff_tok = vid_tok + 3.0 * ref_tok
    return round(2.91 + (eff_tok * 79_872.0) / (1024.0 ** 3), 1)


def recommend_long_video_beats(seconds: float, frames: int) -> int:
    """Number of non-repeating || beats so each context window stays <= ~8.7s and >= 73 frames."""
    dur = max(0.5, float(seconds or 5.0))
    if dur <= MAX_RECOMMENDED_WINDOW_FRAMES / 24.0:
        return 1
    wf = MAX_RECOMMENDED_WINDOW_FRAMES
    wo = 39
    beats = count_h3_windows(int(frames or seconds_to_h3_frames(dur)), wf, wo)
    return max(2, int(beats))


_H3_HEAD_FIELDS = ("subject_definitions", "summary", "retention_analysis")
_H3_BODY_FIELDS = ("detailed_description", "integrated_multimodal_description")
_H3_TAIL_FIELDS = ("overall_soundscape", "non_diegetic_music")
_H3_ALL_FIELDS = _H3_HEAD_FIELDS + _H3_BODY_FIELDS + _H3_TAIL_FIELDS
_H3_FIELD_HEAD_RE = re.compile(r"^\s*(" + "|".join(_H3_ALL_FIELDS) + r")\s*:\s*", re.I)


def _split_h3_sections(text: str) -> dict[str, str] | None:
    """Split a six-section prompt into {field: 'field:\\ncontent'}; None when no known field exists.

    Keeps the full field label with its content so each '||' beat can carry a complete block.
    """
    lines = (text or "").splitlines()
    marks: list[tuple[int, str, str]] = []
    for i, line in enumerate(lines):
        m = _H3_FIELD_HEAD_RE.match(line)
        if not m:
            continue
        field = m.group(1).lower()
        inline = line[m.end():].strip()
        marks.append((i, field, inline))
    if not marks:
        return None
    sections: dict[str, str] = {}
    for j, (start, field, inline) in enumerate(marks):
        end = marks[j + 1][0] if j + 1 < len(marks) else len(lines)
        body_lines = ([inline] if inline else []) + [ln for ln in lines[start + 1:end]]
        sections[field] = "\n".join([f"{field}:"] + body_lines).strip()
    preamble = "\n".join(lines[:marks[0][0]]).strip()
    if preamble:
        sections["_preamble"] = preamble
    return sections


def _h3_global_blocks(sections: dict[str, str]) -> tuple[str, str]:
    """Return (identity/head block, audio/tail block) from parsed six-section fields."""
    head = "\n\n".join(sections[f] for f in ("_preamble",) + _H3_HEAD_FIELDS if sections.get(f))
    tail = "\n\n".join(sections[f] for f in _H3_TAIL_FIELDS if sections.get(f))
    return head, tail


def _ensure_beats_carry_sections(final_prompt: str, original: str) -> str:
    """Guarantee every '||' beat keeps the original identity + audio sections.

    LLM output is untrusted: it may drop the soundscape from early beats. Re-attach any
    missing global block per beat so each context window receives complete semantics.
    """
    secs = _split_h3_sections(original)
    if not secs:
        return final_prompt
    head, tail = _h3_global_blocks(secs)
    beats = [b.strip() for b in (final_prompt or "").split("||")]
    if len(beats) < 2 or (not head and not tail):
        return final_prompt
    fixed: list[str] = []
    for beat in beats:
        if not beat:
            continue
        low = beat.lower()
        has_head = any(f in low for f in _H3_HEAD_FIELDS)
        has_tail = any(f in low for f in _H3_TAIL_FIELDS)
        parts = []
        if head and not has_head:
            parts.append(head)
        parts.append(beat)
        if tail and not has_tail:
            parts.append(tail)
        fixed.append("\n\n".join(parts))
    return " || ".join(fixed)


_VERBATIM_DIALOGUE_SPAN_RE = re.compile(r"<d\s*>.*?</d\s*>", re.IGNORECASE | re.DOTALL)
_SHOT_HEAD_RE = re.compile(r"^\s*\[Shot\s*\d+\][^\n]*", re.IGNORECASE | re.MULTILINE)


def _dedupe_beat_prompt(final_prompt: str, original: str, beats: int) -> str:
    """Rebuild orchestrated beats deterministically from the ORIGINAL prompt (authoritative).

    LLM beat orchestrators are untrusted. In the reported 15s run the LLM emitted 5
    '[Shot N]' blocks, repeated the full identity block 5 times, restarted shot numbering
    (1/2/1/2/1), invented conflicting timestamps, and DROPPED all 5 verbatim <d> lines —
    which then triggered the NON-VOCAL guard and produced gibberish speech, near-identical
    windows and a broken timeline.

    Rather than parse the mangled LLM output, rebuild every beat from the original:
      - one identity head + one audio tail per beat (verbatim from ORIGINAL, never repeated);
      - the visual body split into `beats` contiguous chunks in ORIGINAL order, so every
        <d>...</d> line survives exactly once and no segment replays an earlier one;
      - synthetic '[Beat i]' labels replace invented shot numbers/timestamps, so no two
        windows claim the same cut. The engine owns each window's own time base.
    """
    secs = _split_h3_sections(original)
    if not secs:
        return final_prompt
    head, tail = _h3_global_blocks(secs)
    orig_body = "\n\n".join(secs[f] for f in _H3_BODY_FIELDS if secs.get(f)).strip()
    if not orig_body:
        return final_prompt

    # Split the ORIGINAL body into `beats` contiguous chunks. Prefer the timeline markers
    # ('X.XX–Y.YY s | ...') the H3 writer already emits: they are the true plot segments, so
    # splitting there keeps each window's story proportional to its slice of the timeline.
    # Setup paragraphs (shot header, lens, lighting) ride along with the first plot segment.
    paras = [p.strip() for p in re.split(r"\n\s*\n", orig_body) if p.strip()]
    time_re = re.compile(r"^\s*\d+(?:\.\d+)?\s*[–\-]\s*\d+(?:\.\d+)?\s*s\b", re.I)
    timed_idx = [i for i, p in enumerate(paras) if time_re.match(p)]

    chunks: list[str] = []
    if len(timed_idx) >= beats:
        # Group consecutive timeline markers into `beats` buckets; keep any leading
        # setup paragraphs with the first bucket so identity/framing stays intact.
        markers = timed_idx
        bucket_edges = [markers[min(len(markers) - 1, int((b + 1) * len(markers) / beats) - 1)] for b in range(beats)]
        start = 0
        prev_edge = -1
        for b in range(beats):
            edge = bucket_edges[b]
            lo = start
            hi = edge + 1
            if b < beats - 1:
                # do not let two buckets end at the same marker
                hi = max(hi, lo + 1)
            chunk = "\n\n".join(paras[lo:hi])
            chunks.append(chunk)
            start = hi
        # anything after the last marker edge goes to the last bucket
        if start < len(paras):
            chunks[-1] = "\n\n".join([chunks[-1], "\n\n".join(paras[start:])]).strip()
    else:
        # No usable timeline markers: fall back to paragraph-count, then sentence split.
        if len(paras) < beats:
            paras = [s.strip() for s in re.split(r"(?<=[。！？.!?；;])\s+", orig_body) if s.strip()]
        if len(paras) < beats:
            return final_prompt
        per = max(1, math.ceil(len(paras) / beats))
        chunks = ["\n\n".join(paras[i * per:(i + 1) * per]) for i in range(beats)]
    if len(chunks) != beats or not all(c.strip() for c in chunks):
        return final_prompt

    rebuilt: list[str] = []
    for i, chunk in enumerate(chunks):
        # Drop any original '[Shot N] ...' header line; '[Beat i]' replaces it globally.
        clean = _SHOT_HEAD_RE.sub("", chunk).strip()
        body_block = f"[Beat {i + 1}] " + " ".join(clean.split()) if clean else ""
        parts = [p for p in (head, body_block, tail) if p]
        rebuilt.append("\n\n".join(parts))
    return " || ".join(rebuilt)


def _rule_split_beats(text: str, beats: int) -> str:
    """Deterministic fallback: split only the visual body; every beat keeps identity + audio blocks."""
    secs = _split_h3_sections(text)
    if secs and any(secs.get(f) for f in _H3_BODY_FIELDS):
        head, tail = _h3_global_blocks(secs)
        body = "\n\n".join(secs[f] for f in _H3_BODY_FIELDS if secs.get(f))
        source = body
    else:
        head = tail = ""
        source = text
    parts = [s.strip() for s in re.split(r"(?<=[。！？.!?；;])\s*|\n+", source) if s.strip()]
    if len(parts) < beats:
        words = source.split()
        if len(words) >= beats:
            per = max(1, math.ceil(len(words) / beats))
            parts = [" ".join(words[i:i + per]) for i in range(0, len(words), per)]
    if len(parts) < beats:
        return text  # nothing safe to split; keep whole prompt rather than fabricate
    groups: list[str] = []
    per = max(1, math.ceil(len(parts) / beats))
    for i in range(beats):
        seg = parts[i * per:(i + 1) * per]
        if seg:
            body_block = f"[Beat {i + 1}] " + " ".join(seg)
            groups.append("\n\n".join(p for p in (head, body_block, tail) if p))
    return " || ".join(groups)


def _normalize_beats_count(text: str, beats: int) -> str:
    """Force a '||'-joined prompt to have EXACTLY `beats` segments (所见即所得).

    Too many beats: merge adjacent ones. Too few: split the longest beat using
    sentence/punctuation boundaries. Identity/audio blocks are preserved by
    _ensure_beats_carry_sections afterwards.
    """
    beats = max(1, int(beats or 1))
    segs = [s.strip() for s in (text or "").split("||") if s.strip()]
    if not segs:
        return text
    if len(segs) == beats:
        return " || ".join(segs)
    while len(segs) > beats:
        # merge the shortest beat into its neighbour to minimise disruption
        idx = min(range(len(segs)), key=lambda i: len(segs[i]))
        if idx == len(segs) - 1:
            segs[idx - 1] = segs[idx - 1] + " " + segs[idx]
            del segs[idx]
        else:
            segs[idx] = segs[idx] + " " + segs[idx + 1]
            del segs[idx + 1]
    while len(segs) < beats:
        # split the longest beat into exactly the number of pieces still needed
        need = beats - len(segs) + 1
        longest = max(range(len(segs)), key=lambda i: len(segs[i]))
        src = segs[longest]
        pieces = [p.strip() for p in re.split(r"(?<=[。！？.!?；;])\s*|\n+", src) if p.strip()]
        if len(pieces) < need:
            # not enough sentence boundaries: cut the text into `need` near-equal chunks
            n = max(1, len(src))
            size = max(1, math.ceil(n / need))
            pieces = [src[i:i + size].strip() for i in range(0, n, size)]
            pieces = [p for p in pieces if p]
        # trim/extend to exactly `need` pieces so the total lands on `beats`
        if len(pieces) > need:
            step = len(pieces) / need
            pieces = [" ".join(pieces[int(j * step):int((j + 1) * step)]) for j in range(need)]
        pieces = [p for p in pieces if p]
        if len(pieces) < 2:
            break  # nothing splittable; avoid infinite loop
        segs[longest:longest + 1] = pieces
    if len(segs) < beats:
        # last resort: pad with empty-labelled beats so the count is exact
        # (extremely short prompts; keeps runtime segment count == preview)
        segs += ["[Beat %d] %s" % (i + 1, segs[0][:40]) for i in range(len(segs), beats)]
    return " || ".join(segs)


def predict_auto_beats(
    *,
    prompt: str,
    seconds: float,
    frames: int,
    mp_val: float,
    ref_img_count: int,
    has_video_ref: bool,
    submode: str,
    window_mode: str,
    has_dwd: bool,
    doc: dict[str, Any],
    dit_quant: str = "",
    is_swap: bool = False,
) -> tuple[int, str]:
    """Pure decision (no LLM): would generation auto-orchestrate a single prompt into '||' beats?

    Shared by the generation worker and the config-page live preview so the timeline can
    warn about segmentation *before* the run. Returns (predicted_beats, reason); beats<=1
    means no auto-segmentation. Mirrors the exact guards/estimates in the orchestrator so
    the preview never disagrees with the executed plan.

    v0.1.7 B35: 段数按显存档位驱动 —— 低显存卡每段目标更短（保守，宁可多分），高显存卡放宽。
    不再用统一硬编码 22 秒。高精度 DiT（int8/bf16）在同档位下目标更短。
    """
    original = (prompt or "").strip()
    # 分段决策只看时长/显存/分辨率/模型，与提示词内容（是否填写、写了几个 ||）无关。
    # 空提示词同样自动分段：60 秒不写提示词让模型自由发挥，也不可能一段直出。
    if submode in ("shots", "inpaint") or window_mode != "auto" or has_dwd or (has_video_ref and not is_swap):
        return 1, ""
    dur = frames / 24.0
    vram_total = float(doc.get("vram_total_gb") or 0.0)
    safe = compute_safe_vram_gb(vram_total, float(doc.get("vram_free_gb") or 0.0))
    est = estimate_tela_single_pass_gb(mp_val, frames, ref_img_count, has_video_ref)
    target_sec, tier_label = _segment_target_seconds(vram_total, dit_quant)
    # 触发条件：仅按时长是否超过本档位每段目标。
    # v0.1.7 B36：不再用 est/safe 放大段数 —— 档位表已按显存分级，显存影响已体现在 target_sec 里；
    # 之前 est(21G)/safe(6G)≈3.4 会把 15 秒硬推到 4 段，窗口缩到 90 帧、重叠 39 帧占 43%，
    # 实际新画面比重叠还少，得不偿失。段数现在只由「时长 / 档位目标」决定，可预测、不激进。
    need_by_time = dur > target_sec
    if not need_by_time:
        vram_note = f"；整段估算 ~{est:.1f}G" if safe > 0 and est > safe else ""
        return 1, f"{tier_label}；{dur:.1f}s 未超每段 {target_sec:g}s，整段直出{vram_note}"
    # 段数：按时长 / 档位目标秒数向上取整（不叠加显存放大），并受最短段 73 帧约束。
    beats = max(2, int(math.ceil(dur / max(1.0, target_sec))))
    beats = min(beats, max(2, int(frames) // 73))
    extra = f"；整段估算 ~{est:.1f}G 超安全线 {safe:.1f}G" if safe > 0 and est > safe else ""
    reason = f"{tier_label}；{dur:.1f}s 超本档每段 {target_sec:g}s{extra} → {beats} 段"
    return beats, reason


def auto_orchestrate_video_beats(
    *,
    prompt: str,
    seconds: float,
    frames: int,
    mp_val: float,
    ref_img_count: int,
    has_video_ref: bool,
    submode: str,
    window_mode: str,
    has_dwd: bool,
    cfg: dict[str, Any],
    doc: dict[str, Any],
    forced_beats: int = 0,
    dit_quant: str = "",
) -> tuple[str, int, str]:
    """Auto-orchestrate a single user prompt into N progressive '||' beats at generation time.

    Returns (final_prompt, beat_count, note). The user's original prompt in the UI is never changed —
    only the execution copy is rewritten. Skips when the user already wrote '||', chose a fixed window
    mode, or is in shots/inpaint/DWD/multi-video mode where window beats are unsupported.

    forced_beats: 手动分段时由 worker 传入引擎实际窗口数。手动模式 window_mode!="auto"，
    predict_auto_beats 会返回 1（不编排），导致每个窗口都拿整段提示词重演同一段剧情
    （前段演完整故事、后段从结尾接着重演、对白乱序）。传入后按窗口数编排等量递进 beat，
    一个窗口一段剧情。
    """
    original = (prompt or "").strip()
    if forced_beats >= 2 and submode not in ("shots", "inpaint") and not has_dwd and not has_video_ref:
        beats = int(forced_beats)
        reason = f"手动分段 {beats} 段"
    else:
        beats, reason = predict_auto_beats(
            prompt=prompt, seconds=seconds, frames=frames, mp_val=mp_val,
            ref_img_count=ref_img_count, has_video_ref=has_video_ref,
            submode=submode, window_mode=window_mode, has_dwd=has_dwd, doc=doc,
            dit_quant=dit_quant,
        )
    if beats <= 1:
        return original, 1, reason
    # 用户提示词里的 '||' 一律屏蔽：不再让用户手写的 || 决定段数或跳过自动编排，
    # 段数只由 predict_auto_beats 按时长/显存预测的结果决定。

    if not _llm_configured(cfg):
        fallback = _ensure_beats_carry_sections(_rule_split_beats(original, beats), original)
        if fallback != original:
            # 规则兜底同样走结构净化：严格归一化到 beats 段 + 按原文时间轴重建，
            # 保证逐字台词原样保留各一次、无自造 Shot 编号、正文按时间轴递进不重演。
            fallback = _normalize_beats_count(fallback, beats)
            fallback = _dedupe_beat_prompt(fallback, original, beats)
            return fallback, count_prompt_window_beats(fallback), f"{reason}：未配置大模型，已按句读规则自动拆为 {beats} 段"
        return original, 1, ""

    rules = _build_h3_video_prompt_rules(seconds, beats, is_multiref=ref_img_count >= 2)
    sys_prompt = (
        "You are the MiniMax-H3 long-video beat orchestrator (sfumato-ai/tela). "
        "Split the user's single prompt into EXACTLY N sequential time beats joined by ' || '. "
        "Keep the SAME subject, identity, appearance, <Picture N>/<Subject N> tags and reference look unchanged — "
        "you only redistribute the timeline, never invent or alter who appears. "
        + _REF_VISUAL_ANCHOR_CORE + " " + rules + " "
        +         "If the user prompt uses labelled sections (subject_definitions / summary / retention_analysis / "
        "detailed_description or integrated_multimodal_description / overall_soundscape / non_diegetic_music), "
        "keep each beat in the SAME labelled format and repeat the identity + audio sections in EVERY beat; "
        "only the visual description advances. "
        + "CRITICAL: copy every <d>...</d> verbatim dialogue line UNCHANGED into the beat where it belongs — "
        "never drop, translate or paraphrase it. Do NOT invent extra '[Shot N]' headers or timestamps; keep the "
        "original shot structure and only move the existing visual events between beats. "
        + " Output ONLY the beat text joined by ' || ', no markdown fences, no explanation."
    )
    base_url = _llm_chat_url(str(cfg.get("llm_api_base") or ""))
    model_name = cfg.get("llm_model") or "deepseek-chat"
    disable_thinking = (
        (cfg.get("llm_provider") or "").strip().lower() == "zhipu"
        and bool(re.match(r"glm-4\.(5|6|7)", str(model_name).lower()))
    )
    try:
        resp = requests.post(
            base_url,
            headers=_llm_headers(cfg.get("llm_api_key", "")),
            json={
                "model": model_name,
                "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": original}],
                "temperature": 0.3,
                "max_tokens": 8192,
                **({"thinking": {"type": "disabled"}} if disable_thinking else {}),
            },
            # 编排只是把提示词按时间轴切成 N 段，不是出片必经步骤。网络异常时不应让用户
            # 干等 90 秒（曾导致点生成后 90 秒无任何进展、硬盘不读、子进程未启动）；
            # 20 秒足够正常模型返回，超时立即按句读规则降级，结果一致但不再长时间空转。
            timeout=20,
        )
        if resp.ok:
            out = _clean_model_output(_extract_llm_content(resp.json()))
            if out and "||" in out:
                out = _ensure_beats_carry_sections(out, original)
                # 所见即所得：LLM 可能自由输出任意段数，这里严格归一化到预测段数 beats，
                # 保证 worker 实际生成段数 == preview 时间轴显示的段数。
                out = _normalize_beats_count(out, beats)
                # 结构净化：身份/音频块原文只留一份、逐字台词保真、Shot 编号全局单调、去冲突时间戳。
                out = _dedupe_beat_prompt(out, original, beats)
                return out, beats, f"{reason}：已自动编排为 {beats} 段递进镜头（原文未改动）"
    except Exception:
        pass
    fallback = _ensure_beats_carry_sections(_rule_split_beats(original, beats), original)
    if fallback != original:
        fallback = _normalize_beats_count(fallback, beats)
        fallback = _dedupe_beat_prompt(fallback, original, beats)
        return fallback, beats, f"{reason}：大模型编排不可用，已按句读规则自动拆为 {beats} 段"
    return original, 1, ""


@app.post("/api/ai-write-prompt")
def api_ai_write_prompt(req: AiWritePromptReq) -> dict[str, Any]:
    cfg = load_config()
    if not _llm_configured(cfg):
        raise HTTPException(status_code=400, detail="尚未配置大模型接口，请到右上角『设置』填写支持看图的模型。")
    model_name = (cfg.get("llm_model") or "").strip()
    if not model_name:
        raise HTTPException(status_code=400, detail="请先在『设置』填写模型名称。")
    if req.mode not in ("image", "video_standard", "video_multiref", "video_fl2va"):
        raise HTTPException(status_code=400, detail=f"无效的写词模式：{req.mode}")
    image_uris = [_image_to_data_uri(_ensure_upload_path(p)) for p in req.images[:9] if p.strip()]
    if not image_uris:
        raise HTTPException(status_code=400, detail="没有参考图时请先写几句草稿，再点「AI 扩写」。")
    if _looks_text_only_model(model_name):
        raise HTTPException(
            status_code=400,
            detail=f"当前模型「{model_name}」不能看图。{_vision_model_hint(cfg.get('llm_provider'))}。",
        )

    pics = ", ".join(f"<Picture {i}>" for i in range(1, len(image_uris) + 1))
    unseen = [t.strip() for t in req.other_refs if re.fullmatch(r"<(?:Video|Audio) \d+>", t.strip())]
    notes = (req.user_text or "").strip()
    sec_val = max(1.0, float(req.seconds or 5.0))
    eff_sec = seconds_to_h3_frames(sec_val) / 24.0
    req_beats = _detect_requested_window_beats(notes, sec_val, req.window_beats)
    notes_line = (
        f" The user's notes: \"{notes[:1200]}\". Use them for scene, action, mood and spoken lines."
        if notes
        else " The user wrote no notes: choose a natural scene and action fitting the pictures."
    )
    unseen_line = (
        " Also reference unseen attachments: " + ", ".join(unseen) + "."
        if unseen
        else ""
    )
    only = " Output ONLY the prompt text: no explanations, no markdown fences."
    headers_3 = "integrated_multimodal_description:\noverall_soundscape:\nnon_diegetic_music:\n"

    if req.mode == "video_multiref":
        rules = _build_h3_video_prompt_rules(sec_val, req_beats, is_multiref=True)
        sys_prompt = (
            "You write prompts for MiniMax-H3 Ref2VA video generation (sfumato-ai/tela). "
            f"The attached pictures are {pics}. Write the exact 6-section English H3 format:\n"
            "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
            f"Keep all <Picture N> tags consistent. {_REF_VISUAL_ANCHOR_RULE}{unseen_line} {rules}{notes_line}{only}"
        )
    elif req.mode == "video_fl2va":
        rules = _build_h3_video_prompt_rules(sec_val, req_beats, is_multiref=False)
        if len(image_uris) >= 2:
            align_line = (
                "Start the output with this exact first line followed by one blank line (replace N with the final shot number):\n"
                f"How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot N) aligns with the {eff_sec:.2f}-second mark of the target video.\n"
                "Describe a smooth continuous physical path from Picture 1 to Picture 2. "
            )
        elif req.frame_role == "last":
            align_line = (
                "Start the output with this exact first line followed by one blank line (replace N with the final shot number):\n"
                f"How the reference pictures align with the target video — <Picture 1> (from [Shot N]) aligns with the {eff_sec:.2f}-second mark of the target video.\n"
                "Infer a plausible opening state and converge smoothly onto <Picture 1> at the end. "
            )
        else:
            align_line = (
                "Start the output with this exact first line followed by one blank line:\n"
                "For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.\n"
                "Anchor on <Picture 1> and carry the action forward naturally. "
            )
        sys_prompt = (
            "You write prompts for MiniMax-H3 FL2VA/I2VA/L2VA video generation (sfumato-ai/tela). "
            + align_line
            + "Then write the exact 3-section English H3 format:\n" + headers_3
            + f"{_REF_VISUAL_ANCHOR_CORE} {rules}{notes_line}{only}"
        )
    elif req.mode == "video_standard":
        rules = _build_h3_video_prompt_rules(sec_val, req_beats, is_multiref=False)
        sys_prompt = (
            "You write prompts for MiniMax-H3 I2VA image-to-video generation (sfumato-ai/tela). <Picture 1> is the starting frame. "
            "Start the output with this exact first line followed by one blank line:\n"
            "For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.\n"
            "Then write the exact 3-section English H3 format:\n" + headers_3
            + f"Anchor [Shot 1] on the subjects, clothing, composition, and scene in <Picture 1> before moving forward. {_REF_VISUAL_ANCHOR_CORE} {rules}{notes_line}{only}"
        )
    else:
        sys_prompt = (
            "You write prompts for MiniMax-H3-Image photography (sfumato-ai/tela). "
            f"Attached references: {pics}. Write ONE photographic English prompt (40-100 words) citing <Picture N>, "
            f"with framing, outfit fabric, lighting, lens and natural texture. No tag spam. "
            f"{_REF_VISUAL_ANCHOR_CORE}{notes_line}{only}"
        )

    content: list[dict[str, Any]] = [{"type": "text", "text": (f"Notes: {notes}" if notes else "No notes.") + " Write the prompt."}]
    for i, uri in enumerate(image_uris, 1):
        content.append({"type": "text", "text": f"<Picture {i}>:"})
        content.append({"type": "image_url", "image_url": {"url": uri}})

    try:
        resp = requests.post(
            _llm_chat_url(cfg["llm_api_base"]),
            headers=_llm_headers(cfg.get("llm_api_key", "")),
            json={
                "model": model_name,
                "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": content}],
                "temperature": 0.35,
                "max_tokens": 3000,
            },
            timeout=90,
        )
    except requests.exceptions.Timeout as exc:
        raise HTTPException(status_code=504, detail="AI 写词超时（90秒），请重试。") from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"调用大模型接口失败：{exc}") from exc
    if not resp.ok:
        raise _vision_error(resp, model_name, cfg.get("llm_provider") or "")

    out = _clean_model_output(_extract_llm_content(resp.json()))
    if not out:
        raise HTTPException(status_code=502, detail="模型返回了空内容，请重试。")
    return {"ok": True, "prompt": out, "model": model_name, "window_beats": req_beats}


@app.post("/api/polish-prompt")
def api_polish_prompt(req: PolishPromptReq) -> dict[str, Any]:
    cfg = load_config()
    text = req.raw_text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="请先输入画面或角色要点，再调用 AI 扩写")
    if not _llm_configured(cfg):
        raise HTTPException(status_code=400, detail="尚未在『AI 提示词强化』窗口配置大模型接口；无 AI 接口时可直接手写或使用模板。")
    # 带素材时先拦纯文本模型，避免走到图片处理后才报 1210。
    if req.llm_media_mode != "off" and (req.images or req.videos) and _looks_text_only_model(cfg.get("llm_model") or ""):
        count = len([x for x in req.images if x.strip()]) + len([x for x in req.videos if x.strip()])
        raise HTTPException(
            status_code=400,
            detail=f"当前模型「{cfg.get('llm_model')}」是纯文本模型，不能看图（接口会返回 1210），已带上 {count} 个参考素材。{_vision_model_hint(cfg.get('llm_provider'))}；或把窗口里的「素材上传」设为不上传。",
        )

    base_url = _llm_chat_url(cfg["llm_api_base"])
    sec_val = max(1.0, float(req.seconds or 5.0))
    req_beats = _detect_requested_window_beats(text, sec_val, req.window_beats)

    if req.mode == "swap":
        target_raw = req.target_desc.strip()
        if target_raw:
            target_subject = f"the blurred {target_raw}" if req.blur_mode != "none" else f"the {target_raw}"
        else:
            target_subject = "the blurred character" if req.blur_mode != "none" else "the main character"
        turnaround_hint = (
            "<Picture 1> is a multi-view character sheet of ONE character; render only ONE character. "
            if req.is_turnaround
            else ""
        )
        extra_hint = (
            f"Reference additional details from {', '.join(f'<Picture {i}>' for i in range(2, req.extra_ref_count + 2))}. "
            if req.extra_ref_count > 0
            else ""
        )
        type_hint = {
            "cartoon_3d": "The character is a 3D cartoon/chibi mascot: preserve original head-to-body ratio and compact cartoon proportions. ",
            "anime": "The character is a stylized anime character: keep anime facial proportions, hair, outfit and shading. ",
        }.get(req.char_type, "The character may be a human, humanoid, cartoon or animal: keep concrete facial features, hair or fur, and outfit or marking traits. ")
        bg_clause = (
            "Preserve the scene background, camera motion, and lighting from <Video 1>."
            if req.keep_bg
            else "Preserve the motion rhythm and camera movement from <Video 1>."
        )
        if req.prompt_style == "h3_6section":
            sys_prompt = (
                "You are the official MiniMax-H3 Ref2VA character-swap prompt engineer. "
                "Rewrite into the exact 6-section English H3 Ref2VA format:\n"
                "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
                f"{type_hint}{turnaround_hint}{extra_hint}Replace {target_subject} with <Subject 1> from <Picture 1>. {bg_clause} Output ONLY the prompt."
            )
        else:
            sys_prompt = (
                "You are the official prompt engineer for sfumato-ai/tela character swap. "
                f"{type_hint}{turnaround_hint}{extra_hint}"
                f"Start with 'Replace {target_subject} in <Video 1> with the character from <Picture 1>', repeating the same actions. {bg_clause} Output ONLY the prompt."
            )
    elif req.mode == "image":
        sys_prompt = (
            "You are the official prompt engineer for sfumato-ai/tela MiniMax-H3-Image photography. "
            "Rewrite into a concrete, photographic English prompt (framing, fabric textures, lighting, optical lens, natural skin pores). "
            f"Avoid tag spam like 'masterpiece, 8k'. Keep any <Picture N> tags intact. {_REF_VISUAL_ANCHOR_CORE} Output ONLY the prompt."
        )
    elif req.mode == "video_multiref":
        rules = _build_h3_video_prompt_rules(sec_val, req_beats, is_multiref=True)
        sys_prompt = (
            "You are the official MiniMax-H3 Ref2VA prompt writer (sfumato-ai/tela). "
            "Rewrite into the exact 6-section English H3 Ref2VA format:\n"
            "subject_definitions:\nsummary:\nretention_analysis:\ndetailed_description:\noverall_soundscape:\nnon_diegetic_music:\n"
            f"Keep <Picture N>, <Video N>, <Audio N> tags consistent. {_REF_VISUAL_ANCHOR_RULE} {rules} Output ONLY the prompt text with no markdown fences."
        )
    else:
        rules = _build_h3_video_prompt_rules(sec_val, req_beats, is_multiref=False)
        sys_prompt = (
            "You are the official MiniMax-H3 T2VA/I2VA/FL2VA prompt writer (sfumato-ai/tela). "
            "Rewrite into the exact 3-section English H3 Base format:\n"
            "integrated_multimodal_description:\noverall_soundscape:\nnon_diegetic_music:\n"
            f"Describe concrete camera moves and continuous physical actions, preserving any <Picture N> tags verbatim. {_REF_VISUAL_ANCHOR_CORE} {rules} Output ONLY the prompt text with no markdown fences."
        )

    # 系统提示词：选定的官方 guide / 本地文件作为 system；按模式生成的约束降为 user 侧补充。
    guide_system = prompt_system.build_system_prompt(
        req.mode, req.system_prompt, req.custom_system_prompt, has_refs=bool(req.images or req.videos or req.has_ref_image)
    )
    mode_hint = ""
    if guide_system:
        # 官方 guide 作为 system 时会覆盖上面带台词约束的 rules；把同一套声音纪律补到
        # user 侧 mode_hint，确保"无台词不出声"在任何 guide 下都真正送进大模型。
        mode_hint = (
            f"Task context: target duration {sec_val:g}s; {req_beats} shot window(s). "
            "Follow the section names, order, and field formats in the system guide exactly. "
            "Preserve every <Picture N>/<Subject N>/<Video N>/<Audio N> tag from the user's notes. "
            + (_REF_VISUAL_ANCHOR_RULE if "subject_definitions" in guide_system else _REF_VISUAL_ANCHOR_CORE)
            + " Sound discipline: write dialogue/voice-over/singing ONLY if the user's notes explicitly provide words or ask for speech. "
            "Otherwise describe NO speaking, whispering or vocal sound; keep overall_soundscape to ambient/physical foley and set non_diegetic_music: N/A."
        )
        sys_prompt = guide_system

    # 参考素材：按 llm_media_mode 决定上传与否、图片是否压缩（视频抽帧不压尺寸）。
    visuals: list[str] = []
    if req.llm_media_mode != "off" and (req.images or req.videos):
        compress = req.llm_media_mode == "compress"
        for raw in req.images[:6]:
            if not raw.strip():
                continue
            p = _ensure_upload_path(raw)
            visuals.append(_image_to_data_uri(p, max_side=1024 if compress else 100000))
        for raw in req.videos[:3]:
            if not raw.strip():
                continue
            visuals.append(_video_frames_to_data_uri(_ensure_upload_path(raw)))

    lead = f"{mode_hint}\n\n" if mode_hint else ""
    if visuals:
        parts: list[dict[str, Any]] = [{"type": "text", "text": lead + f"User notes: {text}"}]
        for i, uri in enumerate(visuals, 1):
            parts.append({"type": "text", "text": f"Reference visual {i}:"})
            parts.append({"type": "image_url", "image_url": {"url": uri}})
        user_content: Any = parts
    else:
        user_content = lead + text

    try:
        max_tokens = max(512, min(32768, int(req.llm_max_tokens or cfg.get("llm_max_tokens") or 8192)))
    except (TypeError, ValueError):
        max_tokens = 8192
    model_name = cfg.get("llm_model") or "deepseek-chat"
    disable_thinking = (
        (cfg.get("llm_provider") or "").strip().lower() == "zhipu"
        and bool(re.match(r"glm-4\.(5|6|7)", model_name.lower()))
    )
    try:
        resp = requests.post(
            base_url,
            headers=_llm_headers(cfg.get("llm_api_key", "")),
            json={
                "model": model_name,
                "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": user_content}],
                "temperature": 0.35,
                "max_tokens": max_tokens,
                **({"thinking": {"type": "disabled"}} if disable_thinking else {}),
            },
            timeout=90,
        )
        if not resp.ok:
            if visuals:
                raise _vision_error(resp, model_name, cfg.get("llm_provider") or "")
            raise HTTPException(status_code=502, detail=f"大模型接口返回错误 ({resp.status_code}): {resp.text[:160]}")
        data = resp.json()
        choice = (data.get("choices") or [{}])[0]
        if str(choice.get("finish_reason") or "") == "length":
            raise HTTPException(status_code=502, detail=f"模型输出达到 {max_tokens} tokens 上限被截断，请在提示词强化窗口调大「输出上限」后重试。")
        out = _clean_model_output(_extract_llm_content(data))
        if not out:
            raise HTTPException(status_code=502, detail="模型返回了空内容，请重试或调大「输出上限」。")
        return {
            "prompt": out,
            "engine": "llm", "window_beats": req_beats,
            "visuals": len(visuals), "system_prompt": req.system_prompt,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"调用大模型 API 失败: {exc}") from exc


# ==============================================================================
# Three Generation Pipelines: Image, Video+Audio, and Character Swap
# ==============================================================================
def _normalize_shots_payload(
    raw_shots: list[dict[str, Any]], *, follow_first: bool = True, ref_size: str = "",
) -> tuple[list[dict[str, Any]], list[str]]:
    """Normalize storyboard shots to the schema tela --shots expects (tela >= 0.5.0).

    Each shot may carry its own ``ref`` (image/video/audio paths in <Picture>/<Video>/<Audio>
    order) plus first_frame/last_frame; these become the shot's per-shot references so shot 2+
    actually sees its own materials instead of relying on a single global ``--ref``.
    Common assets are the same paths prepended to every shot's ``ref`` (one material set,
    shared across shots), matching the preview/compile path.
    """
    normalized: list[dict[str, Any]] = []
    errors: list[str] = []
    first_cfg: float | None = None
    for idx, sh in enumerate(raw_shots or [], 1):
        if not isinstance(sh, dict):
            errors.append(f"第 {idx} 镜格式必须是对象。")
            continue
        prompt = str(sh.get("prompt") or "").strip()
        if not prompt:
            errors.append(f"第 {idx} 镜缺少提示词 prompt。")
            continue
        obj: dict[str, Any] = {"prompt": prompt}
        if str(sh.get("prompt_neg") or "").strip():
            obj["prompt_neg"] = str(sh.get("prompt_neg") or "").strip()
        if sh.get("frames") is not None and str(sh.get("frames")).strip():
            try:
                fval = int(sh.get("frames"))
            except (TypeError, ValueError):
                fval = 0
            if fval < 5:
                errors.append(f"第 {idx} 镜 frames 必须 >= 5。")
            else:
                obj["frames"] = fval
        else:
            try:
                sec = float(sh.get("seconds") if sh.get("seconds") is not None else 5.0)
            except (TypeError, ValueError):
                sec = 0.0
            if sec <= 0:
                errors.append(f"第 {idx} 镜时长 seconds 必须大于 0。")
            else:
                obj["seconds"] = round(sec, 3)
        if sh.get("seed") is not None and str(sh.get("seed")).strip() != "":
            try:
                obj["seed"] = int(sh.get("seed"))
            except (TypeError, ValueError):
                errors.append(f"第 {idx} 镜 seed 必须是整数。")
        if sh.get("cfg") is not None and str(sh.get("cfg")).strip() != "":
            try:
                cval = float(sh.get("cfg"))
            except (TypeError, ValueError):
                cval = 0.0
            if idx == 1:
                first_cfg = cval
            obj["cfg"] = first_cfg if (follow_first and first_cfg is not None) else cval
        elif follow_first and idx > 1 and first_cfg is not None:
            obj["cfg"] = first_cfg
        obj["chain"] = bool(sh.get("chain", True))
        if str(sh.get("first_frame") or "").strip():
            obj["first_frame"] = str(sh.get("first_frame") or "").strip()
        if str(sh.get("last_frame") or "").strip():
            obj["last_frame"] = str(sh.get("last_frame") or "").strip()
        rm = sh.get("refmod") if sh.get("refmod") is not None else sh.get("refmods")
        if isinstance(rm, (list, tuple)):
            rms = [str(x).strip() for x in rm if str(x or "").strip()]
            if rms:
                obj["refmod"] = rms
        elif str(rm or "").strip():
            obj["refmod"] = str(rm).strip()
        # Per-shot references (official tela storyboard `ref` field): image -> <Picture N>,
        # video -> <Video N>, audio -> <Audio N>. Image refs get the same size cap as the
        # global path so identity detail is preserved; video/audio refs stay as bare paths.
        raw_ref = sh.get("ref")
        if isinstance(raw_ref, str):
            raw_ref = [raw_ref]
        if isinstance(raw_ref, (list, tuple)):
            shot_refs: list[str] = []
            for ref_item in raw_ref:
                rp = str(ref_item or "").strip()
                if not rp:
                    continue
                if _is_video_path(rp) or _is_audio_path(rp):
                    shot_refs.append(rp)
                else:
                    shot_refs.append(_ref_spec(rp, ref_size) if ref_size else rp)
            if shot_refs:
                obj["ref"] = shot_refs
        normalized.append(obj)
    return normalized, errors


# 下发前禁语音守卫：只作用于执行副本，用户原文与 UI 永不改写。
# AI 强化路径的 system prompt 规则挡不住 keep_raw_prompt / 直接粘贴的原始 prompt，
# 因此在实际写入 prompt 文件前再兜一层，覆盖所有来源（含六段式、多 beat ||）。
_NOSPEECH_GUARD_MARK = "AUDIO SAFETY / HIGHEST PRIORITY"
_AMBIENT_SOUNDSCAPE_TEXT = (
    "Natural diegetic sound only, matching the on-screen action and environment: clear physical foley "
    "such as footsteps, clothing rustle and object handling, blended with the ambient background sound "
    "of the scene. No dialogue, no singing, no voice-over, no music."
)
_NOSPEECH_GUARD = (
    "\n\n[" + _NOSPEECH_GUARD_MARK + "] All characters are strictly NON-VOCAL. "
    "Produce NO spoken words, NO dialogue, NO whisper, NO murmur, NO singing, NO voice-over and NO "
    "intelligible speech of any kind — in every shot, beat and segment — even if such a sound is described "
    "earlier in this prompt; those earlier vocal mentions are CANCELED. Audio may contain ONLY ambient "
    "sound and physical foley (e.g. breathing, fabric rustle, footsteps)."
)
_VERBATIM_DIALOGUE_RE = re.compile(r"<d\s*>", re.IGNORECASE)
_VOCAL_CUE_RE = re.compile(
    r"whisper|murmur|mutter|\bspeaking\b|\bsays?\b|\btalks?\b|voice[-\s]?over|singing|"
    r"\bdialogue\b|speech|shouting|screaming",
    re.IGNORECASE,
)


def _has_verbatim_dialogue(prompt: str) -> bool:
    return bool(_VERBATIM_DIALOGUE_RE.search(prompt or ""))


def _enforce_no_dialogue_guard(prompt: str, audio_mode: str) -> tuple[str, str]:
    """Return (prompt_to_send, note). Adds a non-vocal guard to the execution copy only when
    audio is on and the user did not supply verbatim <d> dialogue. Idempotent by marker."""
    if not prompt or str(audio_mode or "").strip().lower() == "none":
        return prompt, ""
    if _NOSPEECH_GUARD_MARK in prompt:
        return prompt, ""
    if _has_verbatim_dialogue(prompt):
        return prompt, ""
    note = ""
    if _VOCAL_CUE_RE.search(prompt):
        note = "原始提示词含发声描述，已追加禁语音守卫覆盖执行副本"
    return prompt.rstrip() + _NOSPEECH_GUARD, note


def _write_utf8_prompt_file(prefix: str, prompt_text: str) -> Path:
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S_%f")
    pfile = CACHE_DIR / f"{prefix}_{ts}_prompt.txt"
    pfile.write_text(prompt_text.strip(), encoding="utf-8")
    TASKS.log(f"[PROMPT UTF-8] {prompt_text.strip()[:500]}")
    return pfile


_COMPLETE_PROMPT_RE = re.compile(
    r"<Video\s+\d+>|<Audio\s+\d+>|^\s*(subject_definitions:|integrated_multimodal_description:|For the target video|How the reference pictures align|#\s*H3|##\s*【)",
    re.IGNORECASE | re.MULTILINE,
)
_SWAP_WRAP_HEAD = "replace the "
_SWAP_WRAP_MID = " in <video 1> with a single character ("


def _is_complete_prompt(text: str) -> bool:
    return bool(_COMPLETE_PROMPT_RE.search(text or ""))


def _build_swap_prompt(
    *,
    role_desc: str,
    target_desc: str = "",
    char_type: str = "realistic",
    prompt_style: str = "concise",
    is_turnaround: bool = False,
    keep_bg: bool = True,
    blur_mode: str = "none",
    keep_audio: bool = True,
    extra_count: int = 0,
) -> str:
    desc = role_desc.strip()
    has_desc = bool(desc)
    if not has_desc:
        desc = "the character"
    target_raw = target_desc.strip()
    blurred = blur_mode != "none"
    if target_raw:
        target_short = f"the blurred {target_raw}" if blurred else f"the {target_raw}"
    else:
        target_short = "the blurred character" if blurred else "the main character"
    lead = {"cartoon_3d": "the 3D cartoon character", "anime": "the anime character"}.get(char_type, "the character")
    turnaround_note = (
        " (which is a multi-view character turnaround sheet of a single character; render only ONE character)"
        if is_turnaround
        else ""
    )
    extra_tags = ", ".join(f"<Picture {i}>" for i in range(2, extra_count + 2))
    extra_clause = f", incorporating details from {extra_tags}," if extra_tags else ","

    if char_type == "cartoon_3d":
        retained = (
            "the 3D cartoon design, head-to-body proportions, limb length, surface texture and expression style "
            "from <Picture 1> are retained, without stretching into human proportions"
        )
        motion_tail = " onto its original compact cartoon body"
    elif char_type == "anime":
        retained = "the anime character design, facial style, hair, outfit and stylized proportions from <Picture 1> are retained"
        motion_tail = ""
    else:
        retained = "the face, hairstyle and outfit from <Picture 1> are retained"
        motion_tail = ""
    others = "other characters, scene background, camera movement and lighting" if keep_bg else "other characters and camera movement"

    if prompt_style == "h3_6section":
        lines = ["subject_definitions:", f"<Subject 1> is {lead} {desc} from <Picture 1>{turnaround_note}."]
        lines += [
            f"<Picture {i}> provides supplementary outfit/prop/scene details for <Subject 1>."
            for i in range(2, extra_count + 2)
        ]
        lines += [
            f"<Subject 2> is {target_short} in <Video 1>, the one being replaced.",
            f"<Subject 3> is everything else in <Video 1>: the {others}.",
            "<Video 1> is the source video for the target video edit.",
        ]
        if keep_audio:
            lines.append("<Audio 1> is the synchronized audio track of <Video 1> and is reused in the target video.")
        compact_note = ", keeping its whole compact cartoon body in proportion" if char_type == "cartoon_3d" else ""
        lines += [
            "",
            "summary:",
            f"[video editing + reference generation{' + audio reuse' if keep_audio else ''}] The target video is an edited "
            "version of <Video 1>. <Subject 2> is fully replaced by <Subject 1>, who stands in the same position and "
            "performs the same actions. Everything else in <Subject 3> stays as it is in <Video 1>.",
            "",
            "retention_analysis:",
            f"<Subject 1> (appears in [Shot 1]): fully_preserved - {retained}.",
            "<Subject 2> (position, actions and blocking): attribute_transfer - the exact position, posture, movements "
            f"and timing of <Subject 2> are transferred onto <Subject 1>{motion_tail}.",
            f"<Subject 3> (appears in [Shot 1]): fully_preserved - the {others} stay exactly as in <Video 1>.",
        ]
        if keep_audio:
            lines.append("<Audio 1>: fully_copy - <Audio 1> is reused 1:1 as the target video's complete final audio track.")
        lines += [
            "",
            "detailed_description:",
            f"[Shot 1] In the same framing as <Video 1>, <Subject 1> ({desc}) stands exactly where {target_short} stood "
            f"and repeats the same actions with the same timing{compact_note}{extra_clause} {target_short} is fully "
            f"replaced by <Subject 1>. The {others} stay exactly as in <Video 1>.",
            "",
            "overall_soundscape:",
            "The audio of <Audio 1> continues unchanged throughout the video." if keep_audio else "Natural ambient sound matching the scene.",
            "",
            "non_diegetic_music:",
            "N/A",
        ]
        return "\n".join(lines)

    if not has_desc:
        return (
            f"Replace {target_short} in <Video 1> with the character shown in <Picture 1>{turnaround_note}{extra_clause} "
            f"keeping the exact face, hairstyle, skin tone, and clothing from <Picture 1> consistent in every frame "
            f"(never reverting to the original subject or a generic figure), repeating the same actions and timing, "
            f"keeping the {others} from <Video 1>."
        )

    return (
        f"Replace {target_short} in <Video 1> with a single character ({desc}) from <Picture 1>{turnaround_note}, "
        f"with {retained} consistently in every frame{extra_clause} repeating the same actions and timing, keeping the {others} from <Video 1>."
    )


def _unwrap_nested_swap_prompt(prompt: str) -> str:
    text = (prompt or "").strip()
    low = text.lower()
    if not low.startswith(_SWAP_WRAP_HEAD):
        return text
    mid = low.find(_SWAP_WRAP_MID)
    if mid == -1:
        return text
    open_idx = mid + len(_SWAP_WRAP_MID) - 1
    depth = 0
    close_idx = -1
    for i in range(open_idx, len(text)):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                close_idx = i
                break
    if close_idx == -1 or not text[close_idx + 1 :].lstrip().lower().startswith("from <picture 1>"):
        return text
    inner = text[open_idx + 1 : close_idx].strip()
    return inner if _is_complete_prompt(inner) else text


def _is_video_path(p: str) -> bool:
    return Path(p).suffix.lower() in (".mp4", ".mov", ".mkv", ".webm", ".avi")


def _is_audio_path(p: str) -> bool:
    return Path(p).suffix.lower() in (".wav", ".mp3", ".m4a", ".flac", ".ogg")


GUIDE_MP_CARTOON = "0.46"


def _resolve_guide_mp(
    guide_mp: str,
    char_type: str,
    *,
    is_remake: bool = False,
    has_pins: bool = False,
    output_mp: float = 0.98,
) -> str:
    val = (guide_mp or "auto").strip().lower()
    if val in ("1:1", "full", "native"):
        return "" if is_remake else f"{max(0.23, min(2.0, output_mp)):g}"
    if val in ("", "auto"):
        if is_remake:
            return "" if (has_pins or output_mp <= 0.45) else "0.28"
        val = GUIDE_MP_CARTOON if char_type == "cartoon_3d" else "0.23"
    val = val[:-2] if val.endswith("mp") else val
    try:
        num = float(val)
    except ValueError as exc:
        raise ValueError(f"参考视频精细度必须是数字（如 0.46）：{guide_mp!r}") from exc
    if not (0.05 <= num <= 4.0):
        raise ValueError(f"参考视频精细度超出合理范围 (0.05~4)：{guide_mp!r}")
    if is_remake:
        return f"{num:g}"
    return "" if abs(num - 0.23) < 1e-6 else f"{num:g}"


def _raise_if_plan_blocked(plan: dict[str, Any]) -> None:
    # 仅硬阻断（hard=True）会终止生成；专用模型跨模式等提醒类冲突只记日志、允许尝试。
    errs = [c["message"] for c in plan.get("conflicts", [])
            if c.get("severity") == "error" and c.get("hard", True)]
    if errs:
        raise RuntimeError("参数冲突拦截（防呆保护）：" + "；".join(errs))
    for c in plan.get("conflicts", []):
        if c.get("severity") == "warn":
            TASKS.log(f"⚠ [{c['layer']}] {c['message']}")
    vp = plan.get("vram_plan") or {}
    if vp.get("summary"):
        TASKS.log(f"▶ 显存调度：{vp['summary']}")


def _worker_gen_image(req: ImageGenReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    seed = _resolve_generation_seed(req)
    size = IMAGE_SIZE_MAP.get((req.aspect, req.megapixels), "1536x2720")
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    _mp_tag = str(getattr(req, "megapixels", "") or "").lower().replace("mp", "").strip()
    out_name = output_name_from_request(
        req, f"img_{ts}_{_mp_tag}MP_{size}.png", ts=ts, size=size, seed=seed, kind="img")
    out_path = OUTPUT_DIR / "images" / out_name

    refs = [r.strip() for r in req.ref_images if r.strip()]
    if not refs and req.ref_image.strip():
        refs = [req.ref_image.strip()]
    refs = refs[:9]

    prompt = req.prompt.strip()
    if refs and not req.keep_raw_prompt and "<Picture" not in prompt and not _is_complete_prompt(prompt):
        if len(refs) == 1:
            prompt = f"Portrait of the character from <Picture 1>, {prompt}"
        else:
            pic_tags = " and ".join(f"<Picture {i}>" for i in range(1, len(refs) + 1))
            prompt = f"Compose scene combining {pic_tags}: {prompt}"

    pfile = _write_utf8_prompt_file("img", prompt)
    neg_arg = ""
    if float(req.cfg or 1.0) > 1.0 and req.prompt_neg.strip():
        neg_file = _write_utf8_prompt_file("img_neg", req.prompt_neg)
        neg_arg = f"@{neg_file}"

    plan = compile_image_plan(
        req,
        cfg,
        doc,
        out_path_str=str(out_path),
        prompt_arg=f"@{pfile}",
        neg_prompt_arg=neg_arg,
        is_preview=False,
    )
    _raise_if_plan_blocked(plan)

    eff = plan["effective"]
    final_ckpt = eff["checkpoint"]
    final_lora = eff["lora"]
    is_h3_img = "image" in final_ckpt.lower()
    # 权威输出名/最终分辨率：启动渲染前就推给前端，监视器显示成品文件名与成品尺寸，
    # 而不是输入素材名或「X MP」。
    TASKS.set_run_meta({"kind": "image", "out_name": out_name, "out_size": size})
    if is_h3_img:
        TASKS.log(f"执行超清生图 ({size}, 命中默认原生 H3-Image 底座: {final_ckpt}, 参考图={len(refs)}) ...")
    else:
        TASKS.log(f"执行超清生图 ({size}, 未检测到 H3-Image 底座，已自动降级使用视频底座出单帧: {final_ckpt}, 参考图={len(refs)}) ...")
    render_started = datetime.datetime.now().isoformat(timespec="seconds")
    t0 = time.monotonic()
    rc = run_generation(plan["cmd"], out_path, req, cfg,
                        env={"TELA_PREVIEW_PROTO": "ansi", "TERM": "xterm-256color", "NO_COLOR": ""},
                        capture_tela_hud=True)
    if rc != 0 or not out_path.is_file():
        raise RuntimeError(f"生图失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
    elapsed_sec = round(time.monotonic() - t0, 1)

    _write_output_meta(out_path, {
        "kind": "image",
        "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "started_at": render_started,
        "elapsed_sec": elapsed_sec,
        "checkpoint": final_ckpt,
        "lora": final_lora,
        "used_h3_image_dit": is_h3_img,
        "size": size,
        "aspect": req.aspect,
        "megapixels": req.megapixels,
        "seed": req.seed,
        "prompt": req.prompt.strip(),
        "params": {k: v for k, v in req.model_dump().items() if k != "workflow"},
        "workflow": req.workflow,
    })
    return {
        "kind": "image",
        "path": str(out_path),
        "url": f"/outputs/images/{out_name}",
        "name": out_name,
        "size": size,
        "used_h3_image_dit": is_h3_img,
    }


def _worker_gen_video(req: VideoGenReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    seed = _resolve_generation_seed(req)
    target_size = resolve_video_size(req.aspect, req.mp, req.size)
    frames = seconds_to_h3_frames(req.seconds)
    sec_tag = f"{req.seconds:g}"
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    _mp_tag = str(getattr(req, "mp", "") or "").lower().replace("mp", "").strip()
    out_name = output_name_from_request(
        req, f"vid_{ts}_{_mp_tag}MP_{target_size}_{sec_tag}s.mp4",
        ts=ts, size=target_size, sec=sec_tag, seed=seed, kind="vid")
    out_path = OUTPUT_DIR / "videos" / out_name

    submode = req.video_submode or "standard"
    items = [x.strip() for x in req.ref_items if x.strip()]

    # 「保存 Latent」三档：无论哪一档，默认都走两段式（先 --decode off 落盘 latent，再 tela decode 出视频）。
    # off=解码成功后自动删除 latent（失败则保留兜底，隐藏两段式细节日志）；
    # both=同时保留 latent 与视频；only=只采样存 latent，不出视频（可在「Latent 文件解码」面板单独解码）。
    latent_mode = str(getattr(req, "latent_save_mode", "off") or "off").strip().lower()
    if latent_mode not in ("off", "both", "only"):
        latent_mode = "off"
    latent_path: Path | None = None
    can_two_pass = bool(engine_supports("decode_off") and engine_supports("decode_subcommand"))
    if submode == "shots":
        if latent_mode != "off":
            TASKS.log("提示：Tela 引擎限制（--shots 与 --decode off 互斥），多视频片段不支持采样与解码分步执行，本次按普通出片、不保存 Latent 文件。")
        latent_mode = "off"
    elif not can_two_pass:
        if latent_mode != "off":
            TASKS.log("提示：当前引擎不支持两段式保存 Latent（需 tela 0.6.0+），本次按普通出片。")
        latent_mode = "off"
    else:
        latent_path = _latent_output_path(out_path)

    # Audio resolution with short-video forced-audio protection
    eff_req = req
    if req.audio_mode == "custom_file":
        if req.audio_file.strip() and Path(req.audio_file.strip()).is_file():
            if Path(req.audio_file.strip()).suffix.lower() == ".aac":
                raise RuntimeError("外挂音轨不支持 .aac，请换用 .wav / .mp3 / .m4a / .flac / .ogg。")
        else:
            eff_req = req.model_copy(update={"audio_mode": "generate"})
    elif req.audio_mode == "forced":
        cand_vids = [p for p in items if _is_video_path(p)]
        if cand_vids:
            vmeta = probe_media_file(Path(cand_vids[0]))
            if not vmeta.get("has_audio"):
                TASKS.log("提示：参考视频无音轨，已自动切换为 AI 同步立体声 (generate)。")
                eff_req = req.model_copy(update={"audio_mode": "generate"})
            elif vmeta.get("duration", 0.0) > 0 and vmeta["duration"] + 1.5 < req.seconds:
                TASKS.log(f"提示：参考视频时长 ({vmeta['duration']:.1f}s) 短于目标时长 ({req.seconds}s)，已自动切换为 AI 音频生成 (generate) 避免截断。")
                eff_req = req.model_copy(update={"audio_mode": "generate"})
        else:
            TASKS.log("提示：未检测到参考视频音轨，已自动切换为 AI 同步立体声 (generate)。")
            eff_req = req.model_copy(update={"audio_mode": "generate"})
    # 多轨参考音频按 tela 多说话人路径绑定 <Audio 1..N>，--audio 自动切 generate。
    if submode == "multiref" and len([p for p in items if _is_audio_path(p)]) >= 2 and eff_req.audio_mode not in ("generate", "none"):
        eff_req = eff_req.model_copy(update={"audio_mode": "generate"})
    # 多段参考视频按 tela 多视频融合路径绑定 <Video 1..N>，--audio 自动切 generate。
    if submode == "multiref" and len([p for p in items if _is_video_path(p)]) >= 2 and eff_req.audio_mode not in ("generate", "none"):
        eff_req = eff_req.model_copy(update={"audio_mode": "generate"})

    prompt = req.prompt.strip()
    # 用户提示词里的 '||' 一律屏蔽：分段完全由前端 UI（分镜数 / 分段模式 / 分段帧数）
    # 与本服务的时长/显存预测决定，用户手写的 || 不作为分段指令、仅作普通文字。
    if "||" in prompt:
        prompt = re.sub(r"\s*\|\|\s*", " ", prompt).strip()
        eff_req = eff_req.model_copy(update={"prompt": prompt})
    if submode == "multiref":
        img_refs = [x for x in items if not _is_video_path(x) and not _is_audio_path(x)][:27]
        vid_refs = [x for x in items if _is_video_path(x)][:16]
        aud_refs = [x for x in items if _is_audio_path(x)][:16]
        if not req.keep_raw_prompt and "<Picture" not in prompt and "<Video" not in prompt and "<Audio" not in prompt and not _is_complete_prompt(prompt):
            tags = [f"<Picture {i}>" for i in range(1, len(img_refs) + 1)]
            for i in range(1, len(vid_refs) + 1):
                tags.append(f"<Video {i}>")
            for i in range(1, len(aud_refs) + 1):
                tags.append(f"<Audio {i}>")
            prompt = f"Using multimodal references ({', '.join(tags)}): {prompt}"
    elif submode == "standard" and req.ref_image.strip():
        if not req.keep_raw_prompt and "<Picture 1>" not in prompt and not _is_complete_prompt(prompt):
            prompt = f"Animate <Picture 1>: {prompt}"

    # 「仅环境音效」音频风格：把裸提示词规范成官方三段式 —— 正文不加对白、overall_soundscape
    # 正面枚举画内音效、non_diegetic_music 显式写 N/A（官方指南：留空模型会自行补乐），
    # 避免模型自由发挥补对白/配乐。提示词已含 <d> 台词或已是完整结构时尊重原文，不重复包装。
    # 注入发生在自动节拍编排之前，音频尾段会随 _ensure_beats_carry_sections 传递到每个 beat。
    if (
        str(getattr(eff_req, "audio_style", "") or "").strip().lower() == "ambient"
        and str(getattr(eff_req, "audio_mode", "generate") or "generate").strip().lower() != "none"
        and not _has_verbatim_dialogue(prompt)
        and not _is_complete_prompt(prompt)
    ):
        _amb_body = prompt.strip()
        if submode == "multiref":
            prompt = f"{_amb_body}\n\noverall_soundscape: {_AMBIENT_SOUNDSCAPE_TEXT}\n\nnon_diegetic_music: N/A"
        else:
            prompt = (
                f"integrated_multimodal_description: [Shot 1] {_amb_body}\n\n"
                f"overall_soundscape: {_AMBIENT_SOUNDSCAPE_TEXT}\n\nnon_diegetic_music: N/A"
            )
        eff_req = eff_req.model_copy(update={"prompt": prompt})
        TASKS.log("🔊 已启用「仅环境音效」：官方三段式声场注入（无对白、无配乐，仅画内音效），用户原文未改动。")

    # 自动节拍编排：用户只写一段提示词；低显存/长视频时系统自动拆成递进 || 节拍，
    # 每个窗口演自己那段，既降显存又不重演。用户原文与 UI 不变，仅执行副本被改写。
    # 续写与分段可共存：过渡帧按全片绝对位置 stamp 一次，各窗口只切片自己那段。
    try:
        # 编排阶段在 tela 子进程启动之前，若调用大模型会有一段静默等待。提前告知用户，
        # 避免"点了生成但 0% 不动、硬盘不读"被误认为卡死；最多等 20 秒即自动降级。
        if _llm_configured(cfg):
            TASKS.log("⏳ 正在编排分镜（调用大模型，最多等 20 秒；超时自动按句读规则处理，不影响出片）…")
        _tw, _th = [int(x) for x in resolve_video_size(req.aspect, req.mp, req.size).split("x")]
        # 手动分段：段数必须与引擎实际切窗数一致（一个窗口一段递进剧情），否则每个窗口
        # 都拿整段提示词重演同一段剧情。用与 evaluate_vram_and_window 相同的 snap/count
        # 算出实际窗口数，作为强制 beat 数交给编排器；自动/关闭模式仍走原预测路径。
        _manual_beats = 0
        if req.window_mode == "manual" and submode not in ("shots", "inpaint"):
            _mwf = snap_h3_window_frames(int(req.window_frames or 141))
            _mwo = snap_h3_window_overlap(req.window_overlap, _mwf)
            _manual_beats = count_h3_windows(frames, _mwf, _mwo)
        _orch = auto_orchestrate_video_beats(
            prompt=prompt, seconds=req.seconds, frames=frames,
            mp_val=(_tw * _th) / 1_000_000.0,
            ref_img_count=len([x for x in items if not _is_video_path(x) and not _is_audio_path(x)]),
            has_video_ref=bool([x for x in items if _is_video_path(x)]),
            submode=submode, window_mode=req.window_mode,
            has_dwd=bool(resolve_dwd_adapter(cfg.get("models_dir", ""), req.dwd_adapter)),
            cfg=cfg, doc=doc,             forced_beats=_manual_beats,
            dit_quant=str(getattr(req, "dit_quant", "") or ""),
        )
        orch_prompt, orch_beats, orch_note = _orch
        if orch_beats >= 2 and orch_prompt != prompt:
            TASKS.log(f"▶ 自动节拍编排：{orch_note}（{frames}帧 → {orch_beats} 段递进镜头，原文未改动）")
            prompt = orch_prompt
        elif req.window_mode == "auto" and orch_note:
            TASKS.log(f"▶ 自动分段判定：{orch_note}")
            # 连续位置编码：自动编排的递进镜头同属一条时间线，local rope 会让每段从第 0
            # 位置重启、重新把参考图当首帧锚定（四视图被当钉帧）并造成段落割裂。global 让
            # 后段继承前段位置，衔接连续。仅作用于本次自动编排的执行副本，不改用户设置。
            _rope = getattr(eff_req, "window_rope", "local")
            _rope_patch = {"prompt": orch_prompt}
            if _rope not in ("global",):
                _rope_patch["window_rope"] = "global"
                TASKS.log("▶ 自动编排启用全局位置编码（window-rope global），段落共享时间线、减少参考图重锚定。")
            eff_req = eff_req.model_copy(update=_rope_patch)
    except Exception as _orch_err:
        TASKS.log(f"提示：自动节拍编排未生效（{str(_orch_err)[:120]}），按原提示词继续。")

    # 下发前禁语音守卫：覆盖 AI 强化/原始 prompt/六段式/多 beat 所有来源，仅改执行副本。
    prompt, _nospeech_note = _enforce_no_dialogue_guard(prompt, getattr(eff_req, "audio_mode", "generate"))
    if _nospeech_note:
        TASKS.log("🔇 " + _nospeech_note + "（用户原文未改动）。")
    pfile = _write_utf8_prompt_file("vid", prompt)
    neg_arg = ""
    if float(req.cfg or 1.0) > 1.0 and req.prompt_neg.strip():
        neg_file = _write_utf8_prompt_file("vid_neg", req.prompt_neg)
        neg_arg = f"@{neg_file}"

    storyboard_arg = "@storyboard.json"
    if submode == "shots":
        _shot_ref_cap = _ref_size_cap(req, "0.92mp" if len(req.shots) <= 1 else "0.5mp")
        norm, _errs = _normalize_shots_payload(
            req.shots, follow_first=bool(req.shots_follow_first), ref_size=_shot_ref_cap,
        )
        if norm:
            s_ts = datetime.datetime.now().strftime("%m%d_%H%M%S_%f")
            sfile = CACHE_DIR / f"shots_{s_ts}.json"
            sfile.write_text(json.dumps(norm, ensure_ascii=False, indent=2), encoding="utf-8")
            storyboard_arg = f"@{sfile}"
            TASKS.log(f"[STORYBOARD] {len(norm)} 镜 · 承接上一镜=" + ",".join(str(s.get("chain", True)) for s in norm))

    if latent_mode == "off" and getattr(eff_req, "latent_save_mode", "off") != "off":
        eff_req = eff_req.model_copy(update={"latent_save_mode": "off"})
    plan = compile_video_plan(
        eff_req,
        cfg,
        doc,
        out_path_str=str(latent_path or out_path),
        prompt_arg=f"@{pfile}",
        neg_prompt_arg=neg_arg,
        storyboard_arg=storyboard_arg,
        is_preview=False,
    )
    _raise_if_plan_blocked(plan)
    if latent_path is not None:
        # 显式 --decode off：只把采样结果写进 .safetensors，不做 VAE 解码。
        plan["cmd"] = _build_latent_pass_cmd(plan["cmd"], latent_path)

    eff = plan["effective"]
    effective_ckpt = eff["checkpoint"]
    effective_lora = eff["lora"]
    # 真实运行分段信息：preview 阶段还没注入 || 编排，段数会显示"整段直出"；
    # 这里才是编译后的权威段数，推给前端拆进度条、修正"分段"字段。
    _seg_count = int(eff.get("actual_windows") or 1) if eff.get("use_window") else max(1, int(eff.get("prompt_beats") or 1))
    try:
        _steps_total = int(str(eff.get("steps_resolved_raw") or 0).split()[0])
    except (ValueError, IndexError, TypeError):
        _steps_total = 0
    TASKS.set_run_meta({
        "kind": "video",
        # 权威输出文件名：任务一启动就推给前端，监视器进度条下方据此显示成品名，
        # 避免前端从日志正则误抓输入素材（如 xxxx.png）当成输出文件。
        "out_name": latent_path.name if latent_mode == "only" else out_name,
        "latent_save_mode": latent_mode,
        "latent_name": latent_path.name if latent_path is not None and latent_mode != "off" else "",
        # 权威最终分辨率（宽x高），供监视器「分辨率」字段显示成品尺寸而非「X MP」。
        "out_size": target_size,
        "segments": _seg_count,
        "use_window": bool(eff.get("use_window")),
        "window_frames": int(eff.get("window_frames") or 0),
        "window_overlap": int(eff.get("window_overlap") or 0),
        "shots": len(eff.get("shots") or []),
        "shot_segments": [
            {
                "seconds": float(sh.get("seconds") or 0),
                "frames": int(sh.get("frames") or 0),
                "segments": 1,
                "window_frames": 0,
            }
            for sh in (eff.get("shots") or []) if isinstance(sh, dict)
        ],
        "steps_total": _steps_total,
    })
    if eff["use_window"]:
        TASKS.log(f"▶ 启用长视频分段渲染 (每段={eff['window_frames']}帧, 重叠={eff['window_overlap']}帧, 共 {_seg_count} 段)")

    TASKS.log(f"执行视频渲染 (子模式={submode}, 底座={effective_ckpt}, 尺寸={target_size}, 目标={req.seconds:g}秒 → 对齐 {frames}帧/{frames/24.0:.2f}秒) ...")
    render_started = datetime.datetime.now().isoformat(timespec="seconds")
    t0 = time.monotonic()
    _gen_env = {"TELA_PREVIEW_PROTO": "ansi", "TERM": "xterm-256color", "NO_COLOR": ""}
    _quiet_latent = (latent_mode == "off")
    if latent_path is not None:
        # 阶段 1：只采样并存 Latent（--decode off），不在此进程做 VAE 解码。
        if not _quiet_latent:
            TASKS.log(f"▶ 阶段 1/{'1' if latent_mode == 'only' else '2'}：保存 Latent 文件 → {latent_path.name}（--decode off，仅采样）")
        rc = TASKS.run_cmd(plan["cmd"], env=_gen_env, capture_tela_hud=True)
        if rc != 0 or not latent_path.is_file():
            raise RuntimeError(f"保存 Latent 失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
        if not _quiet_latent:
            TASKS.log(f"💾 Latent 已保存：{latent_path}")
        # 侧车记录重建解码命令，供解码失败兜底或「Latent 文件解码」面板复用。
        decode_cmd = _build_latent_decode_cmd(latent_path, out_path, cfg, doc, req)
        _write_latent_sidecar(
            latent_path.with_suffix(".json"), latent_path=latent_path, out_path=out_path,
            decode_cmd=decode_cmd, src_cmd=plan["cmd"],
            meta={"size": target_size, "frames": frames, "seconds": req.seconds,
                  "prompt": req.prompt.strip()},
            quiet=_quiet_latent,
        )
        if latent_mode == "only":
            elapsed_sec = round(time.monotonic() - t0, 1)
            TASKS.log(f"✅ 只存 Latent 完成：{latent_path.name}（{elapsed_sec}s，未解码视频）")
            return {
                "kind": "latent",
                "path": str(latent_path),
                "url": f"/outputs/videos/{latent_path.name}",
                "name": latent_path.name,
                "latent_name": latent_path.name,
                "latent_save_mode": "only",
                "size": target_size,
                "seconds": req.seconds,
                "elapsed_sec": elapsed_sec,
            }
        # 阶段 2：tela decode 纯 VAE 解码（不重跑采样）。
        if not _quiet_latent:
            TASKS.log(f"▶ 阶段 2/2：tela decode 解码 → {out_name}")
        rc = TASKS.run_cmd(decode_cmd, env=_gen_env, capture_tela_hud=True)
        if rc != 0 or not out_path.is_file():
            # 解码失败：保留 latent 与侧车兜底，可到「Latent 文件解码」面板重试，不必重跑采样。
            TASKS.log("解码失败，回退为保存 latent 文件兜底")
            raise RuntimeError(
                f"Latent 已保存（{latent_path.name}），但解码视频失败："
                f"{TASKS.last_tela_error() or '可在「Latent 文件解码」面板中重新解码'}"
            )
        if latent_mode == "off":
            _cleanup_latent_files(latent_path)
    else:
        rc = run_generation(plan["cmd"], out_path, req, cfg,
                            env=_gen_env, capture_tela_hud=True, latent_opts=None)
        if rc != 0 or not out_path.is_file():
            raise RuntimeError(f"视频生成失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
    elapsed_sec = round(time.monotonic() - t0, 1)

    _keep_latent_meta = latent_path is not None and latent_mode != "off"
    _write_output_meta(out_path, {
        "kind": "video",
        "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "started_at": render_started,
        "elapsed_sec": elapsed_sec,
        "checkpoint": effective_ckpt,
        "lora": effective_lora,
        "size": target_size,
        "seconds": req.seconds,
        "frames": frames,
        "seed": req.seed,
        "prompt": req.prompt.strip(),
        "latent_save_mode": latent_mode,
        **({"latent": str(latent_path), "latent_name": latent_path.name} if _keep_latent_meta else {}),
        "params": {k: v for k, v in req.model_dump().items() if k != "workflow"},
        "workflow": req.workflow,
    })
    return {
        "kind": "video",
        "path": str(out_path),
        "url": f"/outputs/videos/{out_name}",
        "name": out_name,
        "size": target_size,
        "seconds": req.seconds,
        "latent_save_mode": latent_mode,
        **({"latent": str(latent_path), "latent_name": latent_path.name} if _keep_latent_meta else {}),
    }


def _run_swap_two_pass(
    cmd: list[str], out_path: Path, cfg: dict[str, Any], doc: dict[str, Any], *,
    target_size: str, clip_dur: float, final_prompt: str, env: dict[str, str],
    pane_name: str = "人物替换",
) -> bool:
    """人物替换默认两段式：先 --decode off 全力采样落盘 Latent → 进程退出彻底释放 → 纯 VAE 解码。

    解码成功自动删除临时 Latent 与侧车；解码失败保留作为兜底，并打印与视频生成一致的
    兜底提示。两段式细节日志按视频生成「不保存 Latent」档位隐藏。返回是否走了两段式。
    """
    if not (engine_supports("decode_off") and engine_supports("decode_subcommand")):
        return False

    latent_path = _latent_output_path(out_path)
    pass1_cmd = _build_latent_pass_cmd(cmd, latent_path)
    decode_cmd = _build_latent_decode_cmd(latent_path, out_path, cfg, doc)
    _write_latent_sidecar(
        latent_path.with_suffix(".json"), latent_path=latent_path, out_path=out_path,
        decode_cmd=decode_cmd, src_cmd=cmd,
        meta={"size": target_size, "seconds": clip_dur, "prompt": final_prompt, "source": "swap"},
        quiet=True,
    )
    rc = TASKS.run_cmd(pass1_cmd, env=env, capture_tela_hud=True)
    if rc != 0 or not latent_path.is_file():
        raise RuntimeError(f"{pane_name}采样（两段式）失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
    rc = TASKS.run_cmd(decode_cmd, env=env, capture_tela_hud=True)
    if rc != 0 or not out_path.is_file():
        TASKS.log("解码失败，回退为保存 latent 文件兜底")
        raise RuntimeError(
            f"Latent 已保存（{latent_path.name}），但纯解码失败："
            f"{TASKS.last_tela_error() or '可在「Latent 文件解码」面板中重新解码'}"
        )
    _cleanup_latent_files(latent_path)
    return True


def _worker_gen_swap(req: SwapGenReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    pane = (getattr(req, "pane", "swap") or "swap").strip().lower()
    is_avatar = pane == "avatar"
    pane_name = "数字人" if is_avatar else ("动作迁移" if pane == "remake" else "人物替换")
    seed = _resolve_generation_seed(req)
    ffmpeg = find_tool("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未检测到 FFmpeg，请先在顶部『模型管理』一键配置 FFmpeg。")

    role_p = Path(req.role_image.strip())
    guide_raw = (getattr(req, "audio_ref", "") or "").strip() if is_avatar else req.guide_video.strip()
    guide_p = Path(guide_raw)
    if not role_p.is_absolute():
        role_p = ROOT_DIR / role_p
    if guide_raw and not guide_p.is_absolute():
        guide_p = ROOT_DIR / guide_p
    if not role_p.is_file():
        raise RuntimeError(f"找不到角色参考图：{role_p}")
    if not guide_p.is_file():
        raise RuntimeError(f"找不到{'数字人音频' if is_avatar else '原动作视频'}：{guide_p}")

    meta = probe_media_file(guide_p)
    vw, vh = (0, 0) if is_avatar else (int(meta.get("width") or 0), int(meta.get("height") or 0))

    def _align32_up(n: int) -> int:
        return max(256, int(math.ceil(float(n) / 32.0)) * 32)

    def _size_from_mp(w: int, h: int) -> str:
        """按原画 MP 与目标比例求最接近的 32 像素对齐分辨率（不直接复制原尺寸）。"""
        target_px = float(w) * float(h)
        ratio = float(w) / float(h)
        base_w = math.sqrt(target_px * ratio)
        cw = max(256, int(round(base_w / 32.0)) * 32)
        best = None
        for d in range(-2, 3):
            tw = max(256, cw + d * 32)
            th = max(256, int(round(tw / ratio / 32.0)) * 32)
            score = abs(tw * th - target_px) / target_px + 0.5 * abs((tw / th) - ratio) / ratio
            if best is None or score < best[0]:
                best = (score, f"{tw}x{th}")
        return best[1] if best else f"{_align32_up(w)}x{_align32_up(h)}"

    # 输出几何来源：默认沿用动作视频（保证其全身/手部动作逐帧对齐）；image 模式则按参考图比例居中裁切。
    is_image_geom = is_avatar or str(getattr(req, "geometry_source", "video") or "video").strip().lower() == "image"
    role_meta = probe_media_file(role_p) if is_image_geom else {}
    gw, gh = int(role_meta.get("width") or 0), int(role_meta.get("height") or 0)
    if is_image_geom and gw > 0 and gh > 0:
        geo_w, geo_h, geo_name = gw, gh, "参考图"
    else:
        geo_w, geo_h, geo_name = vw, vh, "原片"
    if geo_w > 0 and geo_h > 0:
        _g = math.gcd(geo_w, geo_h) or 1
        geo_aspect = f"{geo_w // _g}:{geo_h // _g}"
        geo_suggested = f"{geo_w}x{geo_h}"
    else:
        geo_aspect, geo_suggested = meta["suggested_aspect"], meta["suggested_size"]

    if req.size and req.size != "auto" and "x" in req.size.lower():
        # 前端已按「比例 + 清晰度档」算出精确尺寸，后端直接采用并兜底 32 对齐。
        ws, hs = [int(float(x)) for x in req.size.lower().split("x", 1)]
        target_size = f"{_align32_up(ws)}x{_align32_up(hs)}"
    elif req.aspect and req.aspect not in ("auto", "custom"):
        target_size = resolve_video_size(req.aspect, req.mp, geo_suggested)
    elif geo_w > 0 and geo_h > 0:
        target_size = _size_from_mp(geo_w, geo_h)
    else:
        target_size = resolve_video_size(geo_aspect, req.mp or "0.98", geo_suggested)
    tw, th = [int(x) for x in target_size.split("x")]
    if geo_w > 0 and geo_h > 0:
        TASKS.log(f"分辨率：{target_size}（{geo_name} {geo_w}×{geo_h}，按原画 MP 计算并对齐 32 像素，实际下发 --size {target_size}）")

    # MiniMax-H3 17k+5 帧网格：向上补齐尾帧送进引擎，渲染后裁回精确帧数，避免 5 秒试片被截成 4 秒。
    def _h3_tail_pad(nb_frames: int) -> tuple[int, int]:
        n = int(nb_frames or 0)
        if n < 5:
            return (n, 0)
        floor_f = ((n - 5) // 17) * 17 + 5
        if n == floor_f:
            return (n, 0)
        ceil_f = floor_f + 17
        return (ceil_f, ceil_f - n)

    def _trim_exact_frames(video_path: Path, target_frames: int, crf: int, pix_fmt: str) -> bool:
        tmp_trim = video_path.with_name(f"{video_path.stem}_trim_{uuid.uuid4().hex[:6]}.mp4")
        dur_cap = int(target_frames) / 24.0 + 0.08
        safe_pf = pix_fmt if pix_fmt in ("yuv420p", "yuv444p") else "yuv420p"
        cmd = [
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(video_path), "-map", "0:v:0", "-map", "0:a?",
            "-frames:v", str(int(target_frames)), "-t", f"{dur_cap:.6f}",
            "-c:v", "libx264", "-crf", str(max(0, min(51, int(crf)))),
            "-pix_fmt", safe_pf,
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
            str(tmp_trim),
        ]
        try:
            rc_t = TASKS.run_cmd(cmd)
            if rc_t == 0 and tmp_trim.is_file():
                os.replace(str(tmp_trim), str(video_path))
                return True
            return False
        finally:
            tmp_trim.unlink(missing_ok=True)

    # Pre-flight validation BEFORE spending time on FFmpeg preprocessing!
    if is_avatar:
        # 数字人时长与前端选项一致：5 秒试片只取音频前 5.17s（124f），完整音频按整段音频向上对齐 17k+5 帧网格。
        aud_dur = float(meta.get("duration") or 0.0) or 5.17
        if req.duration_mode == "preview_5s":
            aud_dur = min(aud_dur, 5.17)
        k = max(1, int(round((aud_dur * 24.0 - 5.0) / 17.0)))
        while (17 * k + 5) / 24.0 < aud_dur - 0.01:
            k += 1
        est_dur = round((17 * k + 5) / 24.0, 2)
    else:
        est_dur = 5.0 if req.duration_mode == "preview_5s" else float(meta.get("duration") or 15.0)
        if req.duration_mode == "preview_5s":
            raw_est_f = min(124, max(5, int(meta.get("nb_frames") or 0) or round(float(meta.get("duration") or 5.0) * 24.0)))
            est_grid_f, _ = _h3_tail_pad(raw_est_f)
            est_dur = max(5.17, round(est_grid_f / 24.0, 2))
    pre_plan = compile_swap_plan(req, cfg, doc, target_size=target_size, clip_dur=est_dur, is_preview=True)
    if pre_plan["has_errors"]:
        _raise_if_plan_blocked(pre_plan)

    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    stem = f"swap_{ts}_{'5s' if req.duration_mode == 'preview_5s' else 'full'}"
    out_name = output_name_from_request(
        req, f"{stem}.mp4", ts=ts, size=target_size,
        sec="5" if req.duration_mode == "preview_5s" else f"{float(meta.get('duration') or 0):g}",
        seed=seed, kind="vid", mp=f"{tw * th / 1e6:.2f}")
    out_path = OUTPUT_DIR / "videos" / out_name
    orig_ref_path = CACHE_DIR / f"{stem}_orig_ref.mp4"
    guide_input_path = CACHE_DIR / f"{stem}_guide_in.mp4"

    time_args: list[str] = []
    out_time_args: list[str] = []
    if req.duration_mode == "preview_5s":
        start_s = max(0.0, float(req.start_sec))
        if meta["duration"] > 0 and (meta["duration"] <= 5.5 or start_s >= meta["duration"]):
            start_s = 0.0
        if start_s > 0:
            time_args = ["-ss", f"{start_s:.2f}"]
        out_time_args = ["-frames:v", "124", "-t", "5.25"]

    if is_avatar:
        # 数字人无视频引导：上传音频作为 <Audio 1> 与输出音轨，跳过视频预处理。
        # 5 秒试片时先裁短音频，保证 <Audio 1> / --audio forced 与输出帧数等长。
        if req.duration_mode == "preview_5s" and float(meta.get("duration") or 0.0) > est_dur + 0.01:
            aud_clip = CACHE_DIR / f"{stem}_audio.wav"
            rc_clip = TASKS.run_cmd([
                ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
                "-i", str(guide_p), "-t", f"{est_dur:.3f}",
                "-c:a", "pcm_s16le", str(aud_clip),
            ])
            if rc_clip == 0 and aud_clip.is_file():
                guide_p = aud_clip
                req = req.model_copy(update={"audio_ref": str(aud_clip)})
                meta = probe_media_file(aud_clip)
        guide_input_path = guide_p
        orig_ref_path = guide_p
        orig_frames, pad_frames, orig_has_audio = 0, 0, True
        in_meta = meta
    else:
        crop_fit = f"scale={tw}:{th}:force_original_aspect_ratio=increase,crop={tw}:{th},setsar=1"

        if is_image_geom:
            TASKS.log("第 1/2 步：正在按参考图画幅预处理动作参考视频（仅用于动作/运镜语义对齐，帧率 24fps）...")
        else:
            TASKS.log("第 1/2 步：正在使用 FFmpeg 无变形居中裁切并对齐 24fps 帧率...")
        rc_orig = TASKS.run_cmd([
            ffmpeg, "-y", *time_args, "-i", str(guide_p),
            "-r", "24", "-vf", crop_fit, *out_time_args,
            "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
            str(orig_ref_path),
        ])
        if rc_orig != 0 or not orig_ref_path.is_file():
            raise RuntimeError("FFmpeg 预处理原视频失败。")

        orig_frames = 0
        pad_frames = 0
        orig_has_audio = False
        try:
            orig_meta = probe_media_file(orig_ref_path)
            orig_frames = int(orig_meta.get("nb_frames") or 0)
            if orig_frames <= 0 and float(orig_meta.get("duration") or 0.0) > 0:
                orig_frames = int(round(float(orig_meta["duration"]) * 24.0))
            grid_frames, pad_frames = _h3_tail_pad(orig_frames)
            orig_has_audio = bool(orig_meta.get("has_audio"))
        except Exception:
            orig_frames, pad_frames, orig_has_audio = 0, 0, False

        if req.blur_mode == "none":
            vf_prefix = ""
        else:
            if req.blur_mode == "full_body":
                vf_prefix = "split[main][tmp];[tmp]crop=iw*0.68:ih*0.76:iw*0.16:ih*0.10,avgblur=22[blur];[main][blur]overlay=W*0.16:H*0.10"
            else:
                vf_prefix = "split[main][tmp];[tmp]crop=iw*0.56:ih*0.42:iw*0.22:ih*0.08,avgblur=26[blur];[main][blur]overlay=W*0.22:H*0.08"

        if pad_frames > 0 and orig_frames > 0:
            TASKS.log(
                f"原片段 {orig_frames} 帧 ({orig_frames / 24.0:.2f}s) 不足 17k+5 网格，已临时尾帧补齐 +{pad_frames} 帧至 {grid_frames} 帧防引擎截短，渲染后将裁回精确 {orig_frames} 帧。"
            )
            total_frames = orig_frames + pad_frames
            dur_cap = total_frames / 24.0 + 0.08
            vf = f"{vf_prefix},tpad=stop_mode=clone:stop={pad_frames}" if vf_prefix else f"tpad=stop_mode=clone:stop={pad_frames}"
            pad_cmd = [
                ffmpeg, "-y", "-i", str(orig_ref_path), "-r", "24", "-vf", vf,
                "-frames:v", str(total_frames),
                "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p",
            ]
            if orig_has_audio:
                pad_cmd += ["-af", "apad", "-t", f"{dur_cap:.6f}", "-c:a", "aac", "-b:a", "192k"]
            else:
                pad_cmd += ["-an"]
            pad_cmd.append(str(guide_input_path))
            rc_pad = TASKS.run_cmd(pad_cmd)
            if rc_pad != 0 or not guide_input_path.is_file():
                raise RuntimeError("FFmpeg 尾帧补齐预处理原视频失败。")
        elif vf_prefix:
            vf = f"{crop_fit},{vf_prefix}"
            rc_ff = TASKS.run_cmd([
                ffmpeg, "-y", *time_args, "-i", str(guide_p),
                "-r", "24", "-vf", vf, *out_time_args,
                "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
                str(guide_input_path),
            ])
            if rc_ff != 0 or not guide_input_path.is_file():
                raise RuntimeError("FFmpeg 模糊预处理原视频失败。")
        else:
            shutil.copy2(str(orig_ref_path), str(guide_input_path))

        in_meta = probe_media_file(guide_input_path)
    motion_mux_audio = False
    if req.audio_mode in ("auto", "forced"):
        if in_meta["has_audio"]:
            final_audio = "forced"
            if is_image_geom:
                # :prompt 语义引用只送 Qwen3-VL，没有 VAE 音频行，tela 会拒绝 --audio forced；
                # 渲染时用 none，出片后由 FFmpeg 将原视频音轨 1:1 混流回成片。
                final_audio = "none"
                motion_mux_audio = True
                TASKS.log("动作参考视频仅作语义输入：渲染时关闭音频生成，完成后将原视频音轨 1:1 混流回成片。")
        else:
            final_audio = "generate"
            TASKS.log("提示：原动作视频不含音轨，已自动切换为 AI 同步配音 (generate)。")
    else:
        final_audio = req.audio_mode
    if is_avatar:
        # 唯一 standalone audio ref（<Audio 1>）→ --audio forced 1:1 复制为最终音轨，
        # 与口型驱动同源；避免把同一路径重复传给 --audio 与 --ref。
        final_audio = "forced"

    extra_imgs = [Path(p.strip()) for p in req.extra_ref_images if p.strip() and Path(p.strip()).is_file()][:6]

    custom_prompt = _unwrap_nested_swap_prompt(req.custom_prompt)
    is_viggle_edit = (req.swap_engine or "ref2va").strip().lower() == "viggle_edit"
    if custom_prompt.strip():
        final_prompt = custom_prompt.strip()
    elif is_viggle_edit:
        final_prompt = (req.role_desc or req.target_desc or "Edit the video according to the reference keyframes.").strip()
    elif _is_complete_prompt(req.role_desc):
        final_prompt = req.role_desc.strip()
    else:
        final_prompt = _build_swap_prompt(
            role_desc=req.role_desc,
            target_desc=req.target_desc,
            char_type=req.char_type,
            prompt_style=req.prompt_style,
            is_turnaround=req.is_turnaround,
            keep_bg=req.keep_bg,
            blur_mode=req.blur_mode,
            keep_audio=final_audio == "forced",
            extra_count=len(extra_imgs),
        )

    clip_dur = float(in_meta.get("duration") or (5.0 if req.duration_mode == "preview_5s" else 15.0))
    if is_avatar:
        clip_dur = float(est_dur)
    pfile = _write_utf8_prompt_file("swap", final_prompt)
    neg_arg = ""
    if float(req.cfg or 1.0) > 1.0 and req.prompt_neg.strip():
        neg_file = _write_utf8_prompt_file("swap_neg", req.prompt_neg)
        neg_arg = f"@{neg_file}"

    plan = compile_swap_plan(
        req,
        cfg,
        doc,
        target_size=target_size,
        clip_dur=clip_dur,
        final_audio=final_audio,
        guide_input_path_str=str(guide_input_path),
        out_path_str=str(out_path),
        prompt_arg=f"@{pfile}",
        neg_prompt_arg=neg_arg,
        is_preview=False,
    )
    _raise_if_plan_blocked(plan)

    eff = plan["effective"]
    final_ckpt = eff["checkpoint"]
    final_lora = eff["lora"]
    if (is_avatar
            and str(req.checkpoint or "auto").strip().lower() == "auto"
            and str(req.lora or "auto").strip().lower() == "auto"
            and final_lora == "none"):
        TASKS.log("⚠ 数字人自动选模未检测到已安装的加速 LoRA（4 步 / 6 步 / 8 步），本次按默认步数出片会较慢；可在「模型管理」下载 4 步加速 LoRA 后自动生效。手动指定模型时不会提示。")
    # 与视频生成链路一致：发布权威成品名与最终分辨率，供独立生成视窗实时显示，
    # 避免它退回主界面默认 0.98MP 档位（人物替换按原片比例与 suggested_size 计算，往往不是 0.98MP）。
    try:
        _swap_steps_total = int(str(eff.get("steps_resolved_raw") or 0).split()[0])
    except (ValueError, IndexError, TypeError):
        _swap_steps_total = 0
    # 每段步数优先取真实下发的 --knots 曲线（6 个 sigma = 6 步），用于实测识别
    # 引擎内部自动切窗后的真实段数（总采样步数 / 每段步数）。
    for _i, _tok in enumerate(plan["cmd"]):
        if _tok == "--knots" and _i + 1 < len(plan["cmd"]):
            _swap_steps_total = max(0, len([x for x in str(plan["cmd"][_i + 1]).split(",") if x.strip()]) - 1)
            break
    _swap_segments = int(eff.get("actual_windows") or 1) if eff.get("use_window") else 1
    TASKS.set_run_meta({
        "kind": "video",
        "pane": pane,
        "pane_label": pane_name,
        "out_name": out_path.name,
        "out_size": target_size,
        "segments": _swap_segments,
        "use_window": bool(eff.get("use_window")),
        "window_frames": int(eff.get("window_frames") or 0),
        "window_overlap": int(eff.get("window_overlap") or 0),
        "steps_total": _swap_steps_total,
        "planned_steps": _swap_steps_total,
        "clip_dur": round(clip_dur, 2),
        "engine_split_detect": True,
    })
    if eff["guide_mp"]:
        TASKS.log(f"参考视频精细度：guide_megapixels={eff['guide_mp']} (默认 0.23)")
    if eff.get("auto_segment") and eff.get("use_window") and eff.get("auto_segment_note"):
        TASKS.log(f"▶ {pane_name}自动分段判定：{eff['auto_segment_note']}")
    if eff["use_window"]:
        TASKS.log(f"▶ 启用长视频分段{pane_name} (时长={clip_dur:.1f}s, 共 {_swap_segments} 段, 每段={eff['window_frames']}帧, 重叠={eff['window_overlap']}帧)")
    else:
        TASKS.log(f"▶ {pane_name}执行计划：时长={clip_dur:.1f}s，本程序不主动切窗（无 --window-frames）；引擎若内部自动分段，将在采样开始时按真实步数补报段数。")

    eng_tag = "Viggle 视频编辑" if is_viggle_edit else (
        "Ref2VA 数字人 (音频驱动口型 + 首帧钉帧 + 原声 1:1 复用)" if is_avatar else (
            "Viggle 动作迁移 (Remake 精确动作 + 参考图人物背景)" if pane == "remake" else (
                f"Viggle {pane_name}" if (req.swap_engine or "").strip().lower() == "viggle_swap" else "Tela 角色替换"
            )
        )
    )
    TASKS.log(f"第 2/2 步：启动 {eng_tag} ({target_size}, 片段={clip_dur:.1f}s) ...")
    TASKS.log(f"实际选模：底座={final_ckpt} · 加速 LoRA={final_lora if final_lora != 'none' else '无（默认步数）'}")
    render_started = datetime.datetime.now().isoformat(timespec="seconds")
    t0 = time.monotonic()
    _gen_env = {"TELA_PREVIEW_PROTO": "ansi", "TERM": "xterm-256color", "NO_COLOR": ""}
    if not _run_swap_two_pass(
        plan["cmd"], out_path, cfg, doc,
        target_size=target_size, clip_dur=clip_dur, final_prompt=final_prompt, env=_gen_env,
        pane_name=pane_name,
    ):
        rc = run_generation(plan["cmd"], out_path, req, cfg, env=_gen_env, capture_tela_hud=True)
        if rc != 0 or not out_path.is_file():
            raise RuntimeError(f"{pane_name}渲染失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
    elapsed_sec = round(time.monotonic() - t0, 1)

    if motion_mux_audio and orig_ref_path.is_file():
        tmp_mux = out_path.with_name(f"{out_path.stem}_mux_{uuid.uuid4().hex[:6]}.mp4")
        rc_mux = TASKS.run_cmd([
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(out_path), "-i", str(orig_ref_path),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
            "-shortest", "-movflags", "+faststart", str(tmp_mux),
        ])
        if rc_mux == 0 and tmp_mux.is_file():
            os.replace(str(tmp_mux), str(out_path))
            TASKS.log("已将动作参考视频的原声 1:1 混流回成片。")
        else:
            TASKS.log("⚠ 原声混流失败，成片保留无声画面。")
        tmp_mux.unlink(missing_ok=True)

    if pad_frames > 0 and orig_frames > 0:
        raw_out_meta = probe_media_file(out_path)
        raw_out_frames = int(raw_out_meta.get("nb_frames") or 0)
        if raw_out_frames <= 0 and float(raw_out_meta.get("duration") or 0.0) > 0:
            raw_out_frames = int(round(float(raw_out_meta["duration"]) * 24.0))
        if raw_out_frames > orig_frames:
            if _trim_exact_frames(out_path, orig_frames, int(req.crf if req.crf is not None else 16), req.pix_fmt):
                TASKS.log(
                    f"已裁去临时补齐的 {raw_out_frames - orig_frames} 帧尾帧，成片精确对齐原片段 {orig_frames} 帧 ({orig_frames / 24.0:.2f}s)。"
                )

    _write_output_meta(out_path, {
        "kind": "swap",
        "source_task": "swap",
        "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "started_at": render_started,
        "elapsed_sec": elapsed_sec,
        "checkpoint": final_ckpt,
        "lora": final_lora,
        "size": target_size,
        "duration": round(clip_dur, 1),
        "seed": req.seed,
        "prompt": final_prompt,
        "params": {k: v for k, v in req.model_dump().items() if k != "workflow"},
        "workflow": req.workflow,
    })
    return {
        "kind": "video",
        "path": str(out_path),
        "url": f"/outputs/videos/{out_path.name}",
        "name": out_path.name,
        "size": target_size,
    }


def _worker_gen_upscale(req: UpscaleReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    src = (req.input_path or "").strip()
    src_p = Path(src)
    ext = src_p.suffix.lower() or ".mp4"
    is_video = ext in (".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v")
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    out_name = f"up_{ts}_{uuid.uuid4().hex[:6]}{ext}"
    out_path = OUTPUT_DIR / "upscales" / out_name

    plan = compile_upscale_plan(req, cfg, doc, out_path_str=str(out_path), is_preview=False)
    _raise_if_plan_blocked(plan)

    eff = plan["effective"]
    # 权威输出名：启动渲染前推给前端，监视器进度条下方显示成品文件名而非输入素材名。
    TASKS.set_run_meta({"kind": "upscale", "out_name": out_name})
    TASKS.log(f"执行超分放大 ({eff.get('family') or 'upscaler'} ×{eff.get('scale'):g})：{src_p.name} ...")

    # tela 视频超分把整段视频当作 step 1/1，行内进度条恒为空，无法解析真实百分比。
    # 用帧数/像素数估算一个预期耗时，给进度条一个平滑推进的下限，避免长时间停在 0~5%
    # 后又瞬间到头。真实 HUD 若有更高百分比会优先显示。
    if is_video:
        probe = probe_media_file(src_p)
        frames = int((float(probe.get("duration") or 0.0) * float(probe.get("fps") or 24.0)) or 0)
        px = int(probe.get("width") or 0) * int(probe.get("height") or 0)
        scale = float(eff.get("scale") or 2.0)
        # 经验基线：RelayVSR ×2 在消费级卡约 0.18~0.30 秒/帧(720p)，高分辨率/高倍率线性放大。
        # 720p≈0.92MP 作为基准像素，×2 为基准倍率。
        per_frame = 0.22 * max(0.6, px / 921600.0) * max(0.7, scale / 2.0)
        est_total = max(20.0, min(1200.0, frames * per_frame)) if frames else 120.0
        TASKS.begin_progress_assist(est_total, cap=96.0)
        TASKS.log(f"[进度] 视频超分预计约 {est_total:.0f} 秒（{frames} 帧）；tela 不回报帧级进度，改用任务状态指示。")

    render_started = datetime.datetime.now().isoformat(timespec="seconds")
    t0 = time.monotonic()
    rc = TASKS.run_cmd(plan["cmd"], env={"TELA_PREVIEW_PROTO": "ansi", "TERM": "xterm-256color", "NO_COLOR": ""}, capture_tela_hud=True, heartbeat=True)
    TASKS.end_progress_assist()
    if rc == 0 and out_path.is_file():
        TASKS.progress_pct = 100.0
    if rc != 0 or not out_path.is_file():
        raise RuntimeError(f"超分失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
    elapsed_sec = round(time.monotonic() - t0, 1)

    # 放大成品写清输出分辨率：图片走文件头解析（png/jpeg/webp），视频走 ffprobe。
    # tela 的输出容器/编码由 -o 的扩展名决定（CLI: -o out.mp4|out.png|folder/），
    # 这里沿用输入扩展名（webp→webp / png→png / mp4→mp4），即「原格式输出」。
    out_size = ""
    if not is_video:
        _w, _h = _image_size_from_header(out_path)
        if _w and _h:
            out_size = f"{_w}x{_h}"
    if not out_size:
        _probe = probe_media_file(out_path)
        if int(_probe.get("width") or 0) and int(_probe.get("height") or 0):
            out_size = f"{int(_probe['width'])}x{int(_probe['height'])}"

    _write_output_meta(out_path, {
        "kind": "upscale",
        "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "started_at": render_started,
        "elapsed_sec": elapsed_sec,
        "upscaler": eff.get("upscaler"),
        "family": eff.get("family"),
        "scale": eff.get("scale"),
        "size": out_size,
        "out_ext": ext,
        "input": src,
        "params": req.model_dump(),
    })
    return {
        "kind": "upscale",
        "path": str(out_path),
        "url": f"/outputs/upscales/{out_name}",
        "name": out_name,
    }


# ===== Latent 文件：保存后列表 / 独立 tela decode 解码 =====
class LatentDecodeApiReq(BaseModel):
    latents: list[str] = []     # outputs/videos 下的 Latent 文件名（或相对名）
    out_name: str = ""          # 可选：自定义成品文件名（仅单段时生效；多段用各段文件名）
    crf: int | None = None      # 可选：--crf 0..51
    pix_fmt: str = ""           # 可选：yuv420p | yuv444p
    video_codec: str = ""       # 可选：libx264 | h264_nvenc | auto
    video_preset: str = ""      # 可选：--video-preset
    overlap: str = ""           # 可选：auto | N（仅多段拼接时由用户显式指定）
    vae_video_dec_quant: str = ""  # 可选：--quant vae-video-dec=<int8|int8:bf16|int4|fp16>


def _resolve_latent_file(name: str) -> Path:
    """把前端传来的 Latent 文件名解析为 outputs/videos 下的绝对路径，防目录穿越。"""
    raw = str(name or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail="Latent 文件名为空")
    base = _latent_dir().resolve()
    p = Path(raw)
    if not p.is_absolute():
        p = base / p.name
    p = p.resolve()
    if base not in p.parents or p.suffix.lower() != ".safetensors" or not p.is_file():
        raise HTTPException(status_code=404, detail=f"Latent 文件不存在：{Path(raw).name}")
    return p


def _latent_output_path(out_path: Path) -> Path:
    """保存采样 latent 的目标路径：与成品视频同目录同名 <成品名>.safetensors（重名自动加序号）。"""
    stem = re.sub(r"[^A-Za-z0-9_.-]", "_", out_path.stem).strip(" .") or "latent"
    vid_dir = _latent_dir()
    p = vid_dir / f"{stem}.safetensors"
    n = 2
    while p.exists():
        p = vid_dir / f"{stem}_{n}.safetensors"
        n += 1
    return p


def _read_latent_header(path: Path) -> dict[str, Any]:
    """读取 safetensors 头部 __metadata__（不加载张量数据），失败返回空。"""
    out: dict[str, Any] = {}
    try:
        with open(path, "rb") as fh:
            head = fh.read(8)
            if len(head) != 8:
                return out
            n = int.from_bytes(head, "little")
            if not (0 < n < (8 << 20)):
                return out
            hdr = json.loads(fh.read(n).decode("utf-8", errors="replace"))
        meta = hdr.get("__metadata__") if isinstance(hdr, dict) else None
        if isinstance(meta, dict):
            out["format"] = str(meta.get("format") or "")
    except (OSError, ValueError):
        pass
    return out


def _list_latent_files() -> list[dict[str, Any]]:
    """扫描 outputs/videos/*.safetensors，返回可解码的 Latent 文件（按修改时间倒序）。"""
    items: list[dict[str, Any]] = []
    try:
        files = sorted(_latent_dir().glob("*.safetensors"), key=lambda p: p.stat().st_mtime, reverse=True)
    except OSError:
        return items
    for f in files:
        try:
            st = f.stat()
        except OSError:
            continue
        item: dict[str, Any] = {
            "name": f.name,
            "size_mb": round(st.st_size / (1024 * 1024), 1),
            "mtime": datetime.datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds"),
            "format": "",
            "created_at": "",
            "out_name": "",
            "size": "",
            "frames": 0,
            "seconds": 0.0,
            "prompt": "",
        }
        item.update(_read_latent_header(f))
        side = f.with_suffix(".json")
        if side.is_file():
            try:
                data = json.loads(side.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
                    item["created_at"] = str(data.get("created_at") or "")
                    item["out_name"] = Path(str(data.get("out") or "")).name
                    item["size"] = str(meta.get("size") or "")
                    item["frames"] = int(meta.get("frames") or 0)
                    item["seconds"] = float(meta.get("seconds") or 0.0)
                    item["prompt"] = str(meta.get("prompt") or "")
            except (OSError, ValueError, TypeError):
                pass
        if not item["created_at"]:
            item["created_at"] = item["mtime"]
        items.append(item)
    return items


def _sanitize_file_stem(raw: str, fallback: str) -> str:
    stem = re.sub(r'[\\/:*?"<>|\r\n\t]', "_", str(raw or "").strip()).strip(" .")
    return stem or fallback


def _build_latent_decode_cmd(
    latent_path: Path,
    out_path: Path,
    cfg: dict[str, Any],
    doc: dict[str, Any],
    req: "LatentDecodeApiReq | None" = None,
) -> list[str]:
    """构造单段纯 VAE 解码命令：tela decode <latent.safetensors> -o <out.mp4> [选项]。"""
    cmd: list[str] = [str(TELA_EXE), "decode", str(latent_path)]
    if req is not None:
        ov = str(getattr(req, "overlap", "") or "").strip().lower()
        if ov == "auto" or (ov.isdigit() and int(ov) >= 0):
            cmd += ["--overlap", ov]
        if req.crf is not None:
            cmd += ["--crf", str(max(0, min(51, int(req.crf))))]
        pf = str(req.pix_fmt or "").strip()
        if pf in ("yuv420p", "yuv444p"):
            cmd += ["--pix-fmt", pf]
        vc = str(req.video_codec or "").strip()
        if vc in ("libx264", "h264_nvenc", "auto"):
            cmd += ["--video-codec", vc]
        vp = str(req.video_preset or "").strip()
        if vp and re.fullmatch(r"[A-Za-z0-9_-]{1,32}", vp):
            cmd += ["--video-preset", vp]
        qv = str(getattr(req, "vae_video_dec_quant", "") or "").strip() or str(getattr(req, "vae_dec_quant", "") or "").strip()
        if qv in ("int8", "int8:bf16", "int4", "fp16"):
            cmd += ["--quant", f"vae-video-dec={qv}"]
        # 视频页显式选择的 VAE 同步带到纯解码阶段（两段式保存 Latent 后 decode 出片）。
        _vv_decode, _ = _resolve_selected_vae(getattr(req, "video_vae", ""), cfg)
        if _vv_decode and Path(_vv_decode).is_file():
            cmd += ["--video-vae-decode", _vv_decode]
        _av_decode, _ = _resolve_selected_vae(getattr(req, "audio_vae", ""), cfg)
        if _av_decode and Path(_av_decode).is_file():
            cmd += ["--audio-vae", _av_decode]
    cmd += ["-o", str(out_path)]
    cmd += _device_cli_flags(doc or {}, cfg or {})
    return cmd


def _compile_latent_decode_preview(req: LatentDecodeApiReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    """给预览窗 CLI 栏用：与真正执行时同一套 decode 命令构造（不含多段逐一循环）。"""
    names = [Path(str(x)).name for x in (req.latents or []) if str(x).strip()][:64]
    stem = _sanitize_file_stem(req.out_name, (Path(names[0]).stem + "_decode") if names else "decoded")
    out_path = OUTPUT_DIR / "videos" / f"{stem}.mp4"
    if names:
        try:
            cmd = _build_latent_decode_cmd(Path(names[0]), out_path, cfg, doc, req)
        except Exception:
            cmd = [str(TELA_EXE), "decode", *names, "-o", str(out_path)]
    else:
        cmd = [str(TELA_EXE), "decode", "<latent.safetensors>", "-o", str(out_path)]
    return {
        "ok": True,
        "cmd": cmd,
        "cmd_display": _format_cmd_display(cmd),
        "effective": {"latent_count": len(names)},
        "conflicts": [],
        "has_errors": False,
        "has_warnings": False,
    }


def _worker_decode_latents(req: LatentDecodeApiReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    """逐段纯 VAE 解码（tela decode）：每个 Latent 一条循环子任务，日志实时打印。"""
    if not engine_supports("decode_subcommand"):
        raise RuntimeError("当前引擎不支持 tela decode 子命令，请将引擎升级到 0.6.0 及以上。")
    raw_items = [str(x).strip() for x in (req.latents or []) if str(x).strip()][:64]
    if not raw_items:
        raise RuntimeError("没有可解码的 Latent 文件。")
    latents = [_resolve_latent_file(x) for x in raw_items]
    vid_dir = OUTPUT_DIR / "videos"
    vid_dir.mkdir(parents=True, exist_ok=True)
    total = len(latents)
    results: list[dict[str, Any]] = []
    failed: list[dict[str, str]] = []
    for idx, lp in enumerate(latents, 1):
        if TASKS.cancel_flag:
            TASKS.log("⏹ Latent 解码已取消。")
            break
        ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
        if total == 1 and req.out_name.strip():
            stem = _sanitize_file_stem(req.out_name, lp.stem + "_decode")
        else:
            stem = _sanitize_file_stem(lp.stem + "_decode", f"decoded_{ts}")
        out_path = vid_dir / f"{stem}.mp4"
        k = 2
        while out_path.exists():
            out_path = vid_dir / f"{stem}_{k}.mp4"
            k += 1
        TASKS.progress_text = f"Latent 解码 {idx}/{total}：{lp.name}"
        TASKS.progress_pct = round(100.0 * (idx - 1) / total, 1)
        TASKS.set_run_meta({
            "kind": "latent_decode",
            "index": idx,
            "total": total,
            "current": lp.name,
            "out_name": out_path.name,
            "out_size": "",
            "results": list(results),
        })
        TASKS.log(f"▶ [{idx}/{total}] Latent 解码：{lp.name} → {out_path.name}")
        cmd = _build_latent_decode_cmd(lp, out_path, cfg, doc, req)
        started = datetime.datetime.now().isoformat(timespec="seconds")
        t0 = time.monotonic()
        rc = TASKS.run_cmd(
            cmd,
            env={"TELA_PREVIEW_PROTO": "ansi", "TERM": "xterm-256color", "NO_COLOR": ""},
            capture_tela_hud=False,
        )
        if rc != 0 or not out_path.is_file():
            err = TASKS.last_tela_error() or f"退出码 {rc}"
            failed.append({"name": lp.name, "error": err})
            TASKS.log(f"❌ [{idx}/{total}] Latent 解码失败：{lp.name} — {err}")
            continue
        _write_output_meta(out_path, {
            "kind": "video",
            "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
            "started_at": started,
            "elapsed_sec": round(time.monotonic() - t0, 1),
            "source": "latent_decode",
            "latent": str(lp),
            "latent_name": lp.name,
            "params": req.model_dump(),
        })
        results.append({
            "kind": "video",
            "path": str(out_path),
            "url": f"/outputs/videos/{out_path.name}",
            "name": out_path.name,
            "latent": lp.name,
        })
        TASKS.log(f"✅ [{idx}/{total}] Latent 解码完成：{out_path.name}")
    if not results:
        raise RuntimeError(f"Latent 解码全部失败：{failed[0]['error'] if failed else '请查看日志'}")
    last = results[-1]
    TASKS.progress_pct = 100.0
    return {
        "kind": "video",
        "path": last["path"],
        "url": last["url"],
        "name": last["name"],
        "results": results,
        "failed": failed,
        "total": total,
    }


@app.get("/api/latents")
def api_list_latents() -> dict[str, Any]:
    return {
        "ok": True,
        "items": _list_latent_files(),
        "decode_supported": engine_supports("decode_subcommand"),
    }


@app.post("/api/latents/decode")
def api_decode_latents(req: LatentDecodeApiReq) -> dict[str, Any]:
    cfg = load_config()
    if not engine_supports("decode_subcommand"):
        raise HTTPException(status_code=400, detail="当前引擎不支持 tela decode 子命令，请先把引擎升级到 0.6.0 或以上。")
    if not [x for x in (req.latents or []) if str(x).strip()]:
        raise HTTPException(status_code=400, detail="请先把左侧 Latent 文件添加到右侧任务列表。")
    doc = run_tela_doctor(cfg.get("models_dir", ""))
    TASKS.start_task("latent_decode", f"Latent 解码 ({min(len(req.latents), 64)} 段)", _worker_decode_latents, req, cfg, doc)
    return {"ok": True, "run_seq": TASKS.run_seq}


@app.post("/api/generate/image")
def api_gen_image(req: ImageGenReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先配置模型目录")
    record_session_prompt("image", req.prompt)
    doc = run_tela_doctor(cfg["models_dir"])
    TASKS.start_task("generate", "生成超清图像", _worker_gen_image, req, cfg, doc)
    return {"ok": True}


@app.post("/api/generate/video")
def api_gen_video(req: VideoGenReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先配置模型目录")
    _vae_guard_conflicts: list[dict[str, Any]] = []
    _check_video_vae_requirements(req, cfg, _vae_guard_conflicts)
    _vae_guard_msgs = [
        str(c.get("message") or "") for c in _vae_guard_conflicts
        if c.get("severity") == "error" and c.get("hard")
    ]
    if _vae_guard_msgs:
        raise HTTPException(status_code=400, detail="；".join(_vae_guard_msgs))
    record_session_prompt("video", req.prompt)
    doc = run_tela_doctor(cfg["models_dir"])
    frames = seconds_to_h3_frames(req.seconds)
    TASKS.start_task("generate", f"生成 {req.seconds:g} 秒 ({frames}帧) 有声视频", _worker_gen_video, req, cfg, doc)
    return {"ok": True}


@app.post("/api/generate/swap")
def api_gen_swap(req: SwapGenReq) -> dict[str, Any]:
    cfg = load_config()
    if not cfg.get("models_dir"):
        raise HTTPException(status_code=400, detail="请先配置模型目录")
    if (req.custom_prompt or "").strip():
        record_session_prompt("swap", req.custom_prompt)
    doc = run_tela_doctor(cfg["models_dir"])
    eng = (req.swap_engine or "ref2va").strip().lower()
    pane = (req.pane or "swap").strip().lower()
    prefix = "Ref2VA 数字人" if pane == "avatar" else (
        "Viggle 视频编辑" if eng == "viggle_edit" else (
            "Viggle 动作迁移" if pane == "remake" else ("Viggle 人物替换" if eng == "viggle_swap" else "视频人物替换")
        )
    )
    label = f"{prefix} (5秒试片)" if req.duration_mode == "preview_5s" else f"{prefix} (全长输出)"
    TASKS.start_task("generate", label, _worker_gen_swap, req, cfg, doc)
    return {"ok": True, "run_seq": TASKS.run_seq}


@app.post("/api/generate/upscale")
def api_gen_upscale(req: UpscaleReq) -> dict[str, Any]:
    cfg = load_config()
    doc = run_tela_doctor(cfg.get("models_dir", ""))
    _mode_tag = f"latent二采 ({req.latent_upscaler})" if (req.latent_upscaler or "").strip() else (req.upscaler or "relayvsr").strip()
    label = f"超分放大 ({_mode_tag})"
    TASKS.start_task("generate", label, _worker_gen_upscale, req, cfg, doc)
    return {"ok": True}


def _worker_gen_upscale_batch(req: UpscaleBatchReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    """顺序批量超分：tela 单次只吃一个 -i，这里逐项跑，逐项更新任务信息并支持取消。"""
    inputs = [str(p).strip() for p in req.inputs if str(p).strip()]
    total = len(inputs)
    if not total:
        raise RuntimeError("批量放大没有可处理的媒体。")
    results: list[dict[str, Any]] = []
    failed: list[dict[str, str]] = []
    batch_results: list[dict[str, Any]] = []  # 逐项状态（含输入/输出映射），供前端任务列表精确标记
    shared = req.model_dump(exclude={"inputs"})
    for idx, src in enumerate(inputs, 1):
        if TASKS.cancel_flag:
            TASKS.log("⏹ 批量放大已取消。")
            break
        name = Path(src).name
        TASKS.progress_pct = 0.0  # 每项独立重启进度：从 0 开始，避免上一项的 100% 污染本项
        TASKS.set_run_meta({
            "kind": "upscale_batch",
            "batch_index": idx,
            "batch_total": total,
            "batch_current": name,
            "batch_results": list(batch_results),
            "upscaler": req.upscaler,
        })
        TASKS.log(f"▶ 批量放大 {idx}/{total}：{name}")
        TASKS.log(f"▶ 正在启动第 {idx}/{total} 项超分子进程...")
        TASKS.progress_text = f"批量放大 {idx}/{total}：{name}"
        sub = UpscaleReq(input_path=src, **shared)
        try:
            one = _worker_gen_upscale(sub, cfg, doc)
            results.append(one)
            batch_results.append({
                "index": idx, "src": name, "ok": True,
                "name": one.get("name") or "", "url": one.get("url") or "",
                "out": one.get("path") or "",
            })
            TASKS.log(f"✅ 批量 {idx}/{total} 完成：{one.get('name') or name}")
        except Exception as exc:
            failed.append({"name": name, "error": str(exc)})
            batch_results.append({"index": idx, "src": name, "ok": False, "err": str(exc)})
            TASKS.log(f"❌ 批量 {idx}/{total} 失败：{name} — {exc}")
        # 每条一结束就广播最新逐项状态（成功或失败），前端据此给对应任务打标签。
        TASKS.set_run_meta({
            "kind": "upscale_batch",
            "batch_index": idx,
            "batch_total": total,
            "batch_current": "",
            "batch_results": list(batch_results),
            "upscaler": req.upscaler,
        })
    if not results and failed:
        raise RuntimeError(f"批量放大全部失败：{failed[0]['error']}")
    TASKS.set_run_meta({
        "kind": "upscale_batch",
        "batch_index": len(batch_results),
        "batch_total": total,
        "batch_current": "",
        "batch_results": list(batch_results),
        "succeeded": len(results),
        "failed": len(failed),
        "upscaler": req.upscaler,
    })
    return {
        "kind": "upscale_batch",
        "results": results,
        "failed": failed,
        "batch_results": batch_results,
        "succeeded": len(results),
        "total": total,
        "name": results[-1].get("name") if results else "",
        "path": results[-1].get("path") if results else "",
    }


@app.post("/api/generate/upscale/batch")
def api_gen_upscale_batch(req: UpscaleBatchReq) -> dict[str, Any]:
    cfg = load_config()
    doc = run_tela_doctor(cfg.get("models_dir", ""))
    _mode_tag = f"latent二采 ({req.latent_upscaler})" if (req.latent_upscaler or "").strip() else (req.upscaler or "relayvsr").strip()
    label = f"批量超分放大 ({_mode_tag}) ×{len(req.inputs)}"
    TASKS.start_task("generate", label, _worker_gen_upscale_batch, req, cfg, doc)
    return {"ok": True}


# ==============================================================================
# Standalone Window Launcher & Entrypoint
# ==============================================================================
def _find_free_port(preferred: int = 17890) -> int:
    for port in range(preferred, preferred + 30):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(("127.0.0.1", port)) != 0:
                return port
    return preferred


def _resolve_listen_port() -> int:
    raw = (os.environ.get("TELA_PORT") or "").strip()
    if raw.isdigit():
        pinned = int(raw)
        if 1024 <= pinned <= 65535:
            # During supervised restart, wait briefly for the previous worker socket to close
            deadline = time.monotonic() + 3.5
            while time.monotonic() < deadline:
                with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                    if s.connect_ex(("127.0.0.1", pinned)) != 0:
                        return pinned
                time.sleep(0.15)
            return _find_free_port(pinned)
    return _find_free_port(17890)


def _exe_file_version(exe: Path) -> tuple[int, ...]:
    """读取 Windows 可执行文件的文件版本（主.次.构建.修订）；失败返回空元组。
    纯 ctypes 调用 version.dll，无子进程、无黑框。"""
    if os.name != "nt":
        return ()
    try:
        import ctypes
        path_str = str(exe)
        ver = ctypes.windll.version
        size = ver.GetFileVersionInfoSizeW(path_str, None)
        if not size:
            return ()
        buf = ctypes.create_string_buffer(size)
        if not ver.GetFileVersionInfoW(path_str, None, size, buf):
            return ()
        ffi = ctypes.c_void_p()
        length = ctypes.c_uint()
        if not ver.VerQueryValueW(buf, "\\", ctypes.byref(ffi), ctypes.byref(length)):
            return ()
        # VS_FIXEDFILEINFO: dwSignature(0) dwStrucVersion(4) dwFileVersionMS(8) dwFileVersionLS(12)
        words = ctypes.cast(ffi, ctypes.POINTER(ctypes.c_uint32))
        ms, ls = int(words[2]), int(words[3])
        return ((ms >> 16) & 0xFFFF, ms & 0xFFFF, (ls >> 16) & 0xFFFF, ls & 0xFFFF)
    except Exception:
        return ()


_MIN_BROWSER_MAJOR = 100  # Chromium 内核 100 以下（尤其 EdgeHTML）对新版 CSS/JS 支持不全，窗口易异常


def _open_app_window(url: str) -> None:
    time.sleep(1.2)
    if os.name == "nt":
        browser_candidates = [
            Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / r"Microsoft\Edge\Application\msedge.exe",
            Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / r"Microsoft\Edge\Application\msedge.exe",
            Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / r"Google\Chrome\Application\chrome.exe",
            Path(os.environ.get("LOCALAPPDATA", "")) / r"Google\Chrome\Application\chrome.exe",
        ]
        # 按文件版本降序挑最新的浏览器，避免系统旧版 Edge 排在首位被优先选中导致窗口异常。
        # 版本读取失败（返回空元组）的候选排最后，仍可被选中，只是无法判定新旧。
        existing = [b for b in browser_candidates if b.is_file()]
        existing.sort(key=lambda b: _exe_file_version(b), reverse=True)
        browser_candidates = existing
        top_ver = _exe_file_version(existing[0]) if existing else ()
        if top_ver and top_ver[0] < _MIN_BROWSER_MAJOR:
            # 通过 URL 参数告知前端浏览器过旧，由前端用统一风格 toast 提示（不阻塞启动）。
            sep = "&" if "?" in url else "?"
            url = f"{url}{sep}browser_old={top_ver[0]}"
        # Dedicated profile forces a separate browser instance; otherwise an
        # already-running Edge/Chrome swallows --app/--window-size (single-instance).
        profile_dir = ROOT_DIR / "data" / "app-window-profile"
        try:
            profile_dir.mkdir(parents=True, exist_ok=True)
        except OSError:
            profile_dir = Path(os.environ.get("TEMP", str(ROOT_DIR))) / "jeekvision-app-profile"
            profile_dir.mkdir(parents=True, exist_ok=True)
        # Clear stale HTTP/disk cache so the app window always loads the current
        # HTML/CSS/JS. localStorage (user settings) is intentionally preserved.
        import shutil as _shutil
        _default = profile_dir / "Default"
        for _cache in (
            _default / "Cache",
            _default / "Code Cache",
        ):
            if _cache.is_dir():
                try:
                    _shutil.rmtree(_cache, ignore_errors=True)
                except OSError:
                    pass
        for _fav in (_default / "Favicons", _default / "Favicons-journal"):
            try:
                if _fav.is_file():
                    _fav.unlink()
            except OSError:
                pass
        for b in browser_candidates:
            if b.is_file():
                try:
                    cur_ver = _exe_file_version(b)
                    if cur_ver:
                        print(f"[吉客视界] 窗口内核: {b.name} {'.'.join(map(str, cur_ver))}"
                              + ("（版本偏低，已标记提示）" if cur_ver[0] < _MIN_BROWSER_MAJOR else ""))
                    subprocess.Popen([
                        str(b), f"--app={url}?_t={int(time.time())}",
                        "--window-size=1600,900",
                        "--window-position=0,0",
                        "--new-window",
                        f"--user-data-dir={profile_dir}",
                        "--disk-cache-size=1",
                    ])
                    return
                except Exception:
                    pass
    webbrowser.open(url)


def _close_app_window() -> bool:
    """更新重启时关闭本程序自己打开的前端 --app 窗口。

    按专用 --user-data-dir 路径精确匹配 msedge/chrome 进程，只停这批进程树，
    不碰用户自己的浏览器窗口。由后端在进程退出前调用（前端 JS 已拿到响应）。
    返回是否命中并关闭了窗口。
    """
    if os.name != "nt":
        return False
    profile_dir = ROOT_DIR / "data" / "app-window-profile"
    marker = str(profile_dir).replace("'", "''")
    ps = (
        "$t=Get-CimInstance Win32_Process -Filter \"Name='msedge.exe' OR Name='chrome.exe'\" "
        f"| Where-Object {{ $_.CommandLine -like '*{marker}*' }}; "
        "foreach($p in $t){Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue}; "
        "if($t){'closed '+@($t).Count}else{'none'}"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
            capture_output=True, text=True, timeout=15,
            creationflags=(subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0),
        )
        return (proc.stdout or "").strip().startswith("closed")
    except Exception:
        return False


def _write_runtime_port(port: int) -> None:
    """Persist the live port so the reopen-window launcher can find it."""
    try:
        data_dir = ROOT_DIR / "data"
        data_dir.mkdir(parents=True, exist_ok=True)
        (data_dir / "runtime_port.txt").write_text(str(port), encoding="ascii")
    except OSError:
        pass


def _warmup_status_cache() -> None:
    """首屏前预热慢字段（盘符介质探测 + tela doctor），让载入层不被冷态扫描拖住。"""
    try:
        list_windows_drives()
    except Exception:
        pass
    try:
        cfg = load_config()
        get_cached_doctor(cfg.get("models_dir", ""), max_age=8.0)
    except Exception:
        pass


def _runtime_url() -> str:
    try:
        raw = (ROOT_DIR / "data" / "runtime_port.txt").read_text(encoding="ascii").strip()
        if raw.isdigit():
            return f"http://127.0.0.1:{int(raw)}"
    except OSError:
        pass
    return f"http://127.0.0.1:{_resolve_listen_port()}"


@app.get("/api/ping")
def api_ping() -> dict[str, Any]:
    """Lightweight liveness probe for the standalone window."""
    return {"ok": True, "ts": int(time.time())}


@app.get("/api/reopen-window")
def api_reopen_window() -> dict[str, Any]:
    """Re-open the standalone app window without restarting the service."""
    url = _runtime_url()
    threading.Thread(target=_open_app_window, args=(url,), daemon=True).start()
    return {"ok": True, "url": url}


def main() -> None:
    global _UVICORN_SERVER
    import uvicorn

    try:
        saved_exe = str(load_config().get("tela_exe_path") or "")
        if saved_exe:
            apply_tela_exe_path(saved_exe)
    except Exception:
        pass
    # 存量升级：把老位置（engines/bin）的 ffmpeg/ffprobe 复制到统一依赖目录 runtime/，
    # 只复制不删，换引擎清空 engines/ 后依赖仍在。新版下载本来就直接落 runtime/。
    try:
        migrate_legacy_tools_to_runtime()
    except Exception:
        pass
    port = _resolve_listen_port()
    url = f"http://127.0.0.1:{port}"
    _write_runtime_port(port)
    # 首屏前同步预热慢字段（盘符介质 + tela doctor）。此时浏览器窗口尚未打开，
    # 预热完成再监听，避免首屏请求抢跑导致载入层卡住数秒；约 1s 冷态代价。
    _warmup_status_cache()
    print("=====================================================================")
    print(">> 吉客视界已启动，请不要关闭此窗口…")
    print(">> JeekVision is running. Please do not close this window...")
    print(">> 如需在浏览器中打开 / To open the console in your browser")
    print(f">> 请打开 / Please open {url}")
    print("=====================================================================")
    if os.environ.get("TELA_NO_BROWSER") != "1":
        threading.Thread(target=_open_app_window, args=(url,), daemon=True).start()
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    _UVICORN_SERVER = server
    server.run()
    if _EXIT_CODE_OVERRIDE:
        sys.exit(_EXIT_CODE_OVERRIDE)


if __name__ == "__main__":
    main()
