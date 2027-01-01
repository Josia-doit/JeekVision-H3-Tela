# -*- coding: utf-8 -*-
"""共享状态层：版本/URL/路径常量、目录创建副作用、可变全局与引擎路径 setter。
任何模块都允许 import 本模块；TELA_EXE 等启动期会重绑定的名字一律经 state.<name> 属性访问。

（P2 自 app.py 迁出；原实现保持逐字不变。）"""

import os, site
from pathlib import Path
from typing import Any


APP_VERSION = "0.2.0"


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


# 20 系 (sm_75) 引擎为专用编译构建（基于官方 tela v0.6.3，cu134），通过夸克网盘分享分发。
# 官方预编译包未编入 sm_75 内核，20 系只能用该构建；网盘为分享页链接，需在浏览器中手动下载后解压。
TELA_SM75_URL = "https://pan.quark.cn/s/4705a6f3c029"


# 国内 GitHub 加速镜像前缀（2026 实测可用）。下载前并行测速选最快，慢源自动切换。
GH_PROXY_PREFIXES = (
    "https://ghfast.top/",
    "https://gh-proxy.com/",
    "https://ghproxy.net/",
    "https://ghproxy.homeboyc.cn/",
)


_UVICORN_SERVER: Any = None


_EXIT_CODE_OVERRIDE: int = 0


# 本文件在 core/ 子目录内，向上两级才是 jeekvision 包目录（原 app.py 中的 parent 语义保持不变）
PACKAGE_DIR = Path(__file__).resolve().parent.parent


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


BIN_DIR.mkdir(parents=True, exist_ok=True)
RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
_prepend_path(RUNTIME_DIR)  # 目录建好后再注入 PATH，确保首次安装也生效
for sub in ("images", "videos", "upscales", "uploads"):
    (OUTPUT_DIR / sub).mkdir(parents=True, exist_ok=True)
for sub in ("thumbs", "prepared", "spill"):
    (CACHE_DIR / sub).mkdir(parents=True, exist_ok=True)
LOG_DIR.mkdir(parents=True, exist_ok=True)
