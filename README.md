# 吉客视界 · JeekVision-H3-Tela v0.1.5

<div align="center">

[🇨🇳 中文](#chinese) · [🇬🇧 English](#english)

</div>

---

<a id="chinese"></a>

## 🇨🇳 中文

基于 tela 引擎的本地 AI 视频创作工作台。一个窗口完成素材导入、提示词编写、参数设置、出片与结果浏览，全部在本机运行。

> 我是 **吉客AI（JeekAI）**，在 B 站分享低配显卡玩转各类 AI 应用与 ComfyUI 教程；这套工作台是我实战中沉淀的本地出片工具。📺 [我的 B 站空间](https://space.bilibili.com/3706973113551694)

### 发行包

| 压缩包 | 包含内容 | 适用对象 |
| --- | --- | --- |
| `Source-JeekVision-H3-Tela-v0.1.5-windows-x86_64.zip` | 纯净版源码与文档，无引擎、无 Python 环境 | 已有运行环境、希望自行管理依赖的用户 |
| `JeekVision-H3-Tela-v0.1.5-windows-x86_64-update.zip` | 自动更新包，仅含更新器允许的程序文件 | v0.1.0 及以上版本一键更新到 v0.1.5 |
| `JeekVision-H3-Tela-Portable-v0.1.5-windows-x86_64-cu134.zip` | 源码 + 便携 Python 环境 + tela 0.5.24 / CUDA 13.4 引擎 | 主流 NVIDIA 显卡，解压即用 |
| `JeekVision-H3-Tela-Portable-v0.1.5-windows-x86_64-cu134-sm75.zip` | 源码 + 便携 Python 环境 + 闲兔 tela 0.5.25 / CUDA 13.4 / sm_75 引擎 | RTX 20 系列等图灵架构显卡，解压即用 |

便携版已内置 Python 运行时与引擎，`models/` 需自行下载模型后放入。模型文件体积较大，不随任何发行包分发。纯净版附带 README、CHANGELOG 与配套脚本，适合手动安装；自动更新包只包含更新器允许的程序源码，供旧版在线升级使用，两者请勿混用。

### 下载地址

便携版体积较大，未随 GitHub Release 分发，改由网盘提供（两个网盘内容一致）：

- 百度网盘：https://pan.baidu.com/s/5ySA5RLaXOcGru1AdmkY8ZA
- 夸克网盘：https://pan.quark.cn/s/e1caafbef7bf

网盘根目录 `JeekVision-H3-Tela` 下分三类：

- `Tela引擎/`：单独的引擎压缩包，按显卡分为「RTX 20 系显卡」（闲兔 tela 0.5.25 / sm75 / CUDA 13.4，需 R580+ 驱动）与「RTX 30~50 系显卡」（tela 0.5.24，CUDA 13.4）。适合已有 Python 环境、只想更换引擎的用户。
- `纯净版源码/`：仅源码 zip，无引擎、无 Python 环境。
- `内置环境便携版整合包（不含模型）/`：源码 + Python 运行时 + 引擎，按显卡分为「20 系显卡版本」（闲兔 tela 0.5.25 / CUDA 13.4 / sm75）与「30~50 系显卡版本」（tela 0.5.24 / CUDA 13.4），解压即用；模型需自行下载放入。

### 显卡支持

- **主流版本（cu134）**：面向支持 CUDA 13.x 的 NVIDIA 显卡，使用 tela 0.5.24 引擎。显存预算默认交给引擎自动判断，也可在「设置」中手动指定。
- **SM75 版本（cu134）**：面向图灵架构 `sm_75` 显卡，使用闲兔社区基于官方 tela 0.5.25 编译的兼容引擎。支持 RTX 2060 / 2060S / 2070 / 2070S / 2080 / 2080S / 2080 Ti / Titan RTX、Tesla T4、Quadro RTX 5000/6000/8000 等 6–24GB 显卡。
  - 不支持 GTX 1650 / 1660 系列（缺少 Tensor Core）与 GTX 10 系列（Pascal 架构）。
  - 该版本需要 **R580 及以上** NVIDIA 驱动（CUDA 13.4）与 Visual C++ 2022 运行库；引擎目录内已附 `ffmpeg` / `ffprobe`。

### 功能

- **生成方式**：无参考素材即文生视频；支持首尾帧过渡、多图片/视频/音频参考；分镜连拍让一条视频按多个镜头依次生成，每镜使用独立提示词，默认承接上一镜保持画面连贯。
- **图像生成**：文生图、图生图，与视频共用素材库和模型目录。
- **超分放大**：基于 RelayVSR / SeedVR2 的图片与视频超分，支持放大器、VAE、量化与倍率联动；该特性尚处早期开发阶段，如遇异常请查看「运行日志」。
- **\*关键帧钉帧**：把参考图钉到视频的指定秒数或帧号，让画面在特定时刻严格使用这张图；开关默认关闭、展开才生效，支持插入帧卡片、素材自动锁定与提示词序号联动。仅单段纯图像参考可用。
- **成品命名模板**：默认按「类型_时间戳_分辨率_时长」命名，可在设置中自定义；支持时间戳、分辨率、时长、种子、类型占位符，留空用默认名。
- **提示词**：`@` 呼出素材列表，插入带缩略图的引用标签；支持历史记录与撤销重做；选择 Ollama / llama.cpp 本地接口时自动切换为自定义提供商。
- **画布**：比例、分辨率档位、自定义宽高（自动对齐 32 的倍数）、时长、首帧比例。
- **分镜与分段**：分镜是独立剧情段落，分段是单个分镜内因显存限制滚动生成的片段；时间轴分层显示，斜纹标出相邻分段的重叠帧；分段融合方式与位置编码可调。
- **素材库**：导入的素材自动保留到下次启动；重复文件自动复用缓存；缩略图右上角可移除并删除缓存文件；图标可拖拽排序，与主界面同步。
- **模型与 RefMod**：模型扫描、多目录管理、下载管理、量化模型压缩；默认模型列表标注安装目录并支持一键打开；RefMod 参考 latent 的构建与引用。
- **运行环境**：自动探测本机引擎与 Python，支持手动指定 tela 可执行文件；显示硬件信息、设备状态与下载引导。
- **预算设置**：显存与内存预算均支持「不设置 / 自动 / 自定义」三档；默认不设置，由引擎自行决定；仅自定义档可手动填写 GB 数值。
- **监控与更新**：CPU/GPU/内存/硬盘实时状态；版本检查与更新准备。
- **双语界面**：中文与英文随时切换。
- **\*tela 0.5.24 新增能力**：Spectral 谱追踪粗到细提速（独占模式，自动避让分段/引导等互斥项）、LiteCa/reuse+taylor 步缓存档、NVENC 硬件视频编码（H264，显卡支持时可选）、Latent 两段放大（SelfLift 二采：视频生成时低分辨率打底再抬升到目标分辨率收尾，支持一采比例 / 显式一采二采分辨率 / S1+S2 步拆分；另有 TaoMate latent 精修与单次抬升）、Ideogram 4.6 生图与遮罩图像编辑；模型管理同步收录上述官方新模型（含 SelfLift 3D/2D 上采样器）。带 `*` 的条目为首发版之后新增，下次发版时可按需决定是否去掉星号。

### 准备

**便携版**：解压后可直接跳到「启动」。首次使用请在「模型管理」中下载或指定模型目录。

**源码版**：

1. 安装 Python 3.10 或更高版本，并安装依赖：

   ```bash
   pip install -r requirements.txt
   ```

2. 准备 tela 引擎。把 `tela.exe` 放到 `engines/` 下的 `bin/` 目录，或在「环境管理」中手动指定本机引擎路径。
3. 把模型文件放到 `models/` 下的 `diffusion_models`、`text_encoders`、`vae`、`loras` 目录。

### 启动

双击根目录的 **START.bat**。启动时会先清理残留进程、释放 17890 端口，再拉起服务。服务默认使用 17890 端口，操作台窗口为 1600×900。
窗口被关闭时，双击 `jeektoolkit/reopen_window.bat` 即可恢复。

需要单独结束残留进程或清理缓存时：

- `jeektoolkit/kill_processes.bat` — 结束未退干净的服务、窗口与渲染进程，并释放被占用的端口。
- `jeektoolkit/clean_cache.bat` — 先结束进程，再清理浏览器缓存、运行临时文件、上传素材缓存与未下载完的模型残留。

### 配置存储

界面设置即时生效并自动写入根目录的 `jeekvision_config.json`；提示词与配方分别存放在 `jeekvision_prompts.json`、`jeekvision_recipes.json`。这些个人数据由程序在首次启动时自动生成，不随项目分发。

引擎与模型体积较大，均不随本项目分发，请按 tela 的官方许可自行获取。

### 许可与致谢

本项目基于开源项目 [sfumato-ai/tela](https://github.com/sfumato-ai/tela) 构建。SM75 版本使用闲兔社区基于官方 tela 0.5.25 编译的图灵架构引擎（[xiantuhenlan/Xiantu-Tela-RTX20](https://github.com/xiantuhenlan/Xiantu-Tela-RTX20)），详见引擎目录内的 `LICENSE` 与说明文件。

---

<a id="english"></a>

## 🇬🇧 English

A local AI video creation workbench built on the tela engine. Import media, write prompts, tune parameters, render, and browse results — all in one window, running entirely on your machine.

> I'm **JeekAI (吉客AI)**. On Bilibili I share hands-on AI workflows and ComfyUI tutorials for low-VRAM GPUs; this workbench is the local rendering tool I refined through that work. 📺 [My Bilibili channel](https://space.bilibili.com/3706973113551694)

### Distribution packages

| Archive | Contents | For |
| --- | --- | --- |
| `Source-JeekVision-H3-Tela-v0.1.5-windows-x86_64.zip` | Clean source and docs, no engine, no Python runtime | Users who already have a working environment |
| `JeekVision-H3-Tela-v0.1.5-windows-x86_64-update.zip` | Update package, only files allowed by the updater | One-click update from v0.1.0 and newer to v0.1.5 |
| `JeekVision-H3-Tela-Portable-v0.1.5-windows-x86_64-cu134.zip` | Source + portable Python + tela 0.5.24 / CUDA 13.4 engine | Mainstream NVIDIA GPUs, ready to run |
| `JeekVision-H3-Tela-Portable-v0.1.5-windows-x86_64-cu134-sm75.zip` | Source + portable Python + Xiantu tela 0.5.25 / CUDA 13.4 / sm_75 engine | RTX 20-series and other Turing GPUs, ready to run |

Portable builds bundle the Python runtime and engine. Models are not included in any package — download them and place them under `models/`. The clean source build includes README, CHANGELOG and companion scripts for manual installation; the update package contains only updater-approved program files for in-app upgrades — do not mix them up.

### Download

The portable builds are large and are not distributed on GitHub Releases; get them from cloud drives instead (both drives hold identical files):

- Baidu Drive: https://pan.baidu.com/s/5ySA5RLaXOcGru1AdmkY8ZA
- Quark Drive: https://pan.quark.cn/s/e1caafbef7bf

The share root `JeekVision-H3-Tela` has three folders:

- `Tela引擎/`: standalone engine archives, split into "RTX 20 series" (Xiantu tela 0.5.25 / sm75 / CUDA 13.4, driver R580+ required) and "RTX 30–50 series" (tela 0.5.24 / CUDA 13.4). For users who already have a Python environment and only need the engine.
- `纯净版源码/`: source-only zip, no engine, no Python runtime.
- `内置环境便携版整合包（不含模型）/`: source + Python runtime + engine, split into "20-series build" (Xiantu tela 0.5.25 / CUDA 13.4 / sm75) and "30–50-series build" (tela 0.5.24 / CUDA 13.4), ready to run; models must be downloaded separately.

### GPU support

- **Mainstream build (cu134)**: targets NVIDIA GPUs with CUDA 13.x support, using tela 0.5.24. The VRAM budget is left to the engine by default and can also be set manually in Settings.
- **SM75 build (cu134)**: targets Turing `sm_75` GPUs using a Xiantu community build based on official tela 0.5.25. Supports RTX 2060 / 2060S / 2070 / 2070S / 2080 / 2080S / 2080 Ti / Titan RTX, Tesla T4, Quadro RTX 5000/6000/8000 and other 6–24GB cards.
  - Not supported: GTX 1650 / 1660 series (no Tensor Cores) and GTX 10 series (Pascal).
  - Requires an **R580+** NVIDIA driver (CUDA 13.4) and the Visual C++ 2022 runtime. `ffmpeg` / `ffprobe` are bundled in the engine folder.

### Features

- **Generation**: text-to-video with no reference media; supports first/last-frame transitions and multi-image / video / audio references. Storyboard mode renders one video shot by shot, with an independent prompt for each shot and continuity carried over from the previous one by default.
- **Image generation**: text-to-image and image-to-image, sharing the media library and model directories with video.
- **Upscaling**: image and video upscaling with RelayVSR / SeedVR2, with linked controls for amplifier, VAE, quantization and scale. This feature is in early development — check "Run log" if anything goes wrong.
- **\*Frame pins**: pin a reference image to a specific second or frame of the video so that moment strictly uses that image. The toggle is off by default and takes effect only when expanded; supports inserted frame cards, automatic material locking and prompt index sync. Single-pass image-only reference generation only.
- **Output name template**: files are named by default as `type_timestamp_resolution_duration`, customizable in Settings; supports timestamp, resolution, duration, seed and kind placeholders. Leave blank for the default name.
- **Prompts**: press `@` to bring up the media list and insert reference tags with thumbnails; history and undo/redo supported; selecting the Ollama or llama.cpp local endpoint automatically switches the provider to custom.
- **Canvas**: aspect ratio, resolution presets, custom width/height (auto-aligned to multiples of 32), duration, and first-frame ratio.
- **Storyboards & segments**: a storyboard is an independent narrative section; a segment is a rolling sub-clip generated within a single storyboard due to VRAM limits. The timeline displays them in layers, with diagonal hatching marking overlapping frames between adjacent segments. Segment blending method and positional encoding are adjustable.
- **Media library**: imported media persists across restarts; duplicate files reuse cached copies; remove a thumbnail from its top-right corner to drop it and delete its cache file; drag icons to reorder, kept in sync with the main strip.
- **Models & RefMod**: model scanning, multi-directory management, download management, quantized model compression; the default model list shows each install directory with a one-click open button; construction and reuse of RefMod reference latents.
- **Environment**: auto-detects the local engine and Python, with manual override for the tela executable; shows hardware info, device status and download guidance.
- **Budget settings**: both VRAM and RAM budgets support Off / Auto / Custom. Off is the default and leaves the decision to the engine; only Custom allows a manual GB value.
- **Monitoring & updates**: live CPU/GPU/memory/disk status; version checks and update staging.
- **Bilingual UI**: switch between Chinese and English at any time.

### Getting ready

**Portable builds**: unzip and skip to "Launch". On first use, download or point to a model directory under "Models".

**Source-only build**:

1. Install Python 3.10 or newer and install the dependencies:

   ```bash
   pip install -r requirements.txt
   ```

2. Prepare the tela engine. Place `tela.exe` in a `bin/` folder under `engines/`, or specify your local engine path manually under "Environment".
3. Put model files in `models/` under `diffusion_models`, `text_encoders`, `vae`, and `loras`.

### Launch

Double-click **START.bat** in the root folder. It first clears leftover processes and frees port 17890, then starts the service. The service uses port 17890 by default and the console window opens at 1600×900.
If the window is closed, double-click `jeektoolkit/reopen_window.bat` to bring it back.

To terminate leftover processes or clear caches manually:

- `jeektoolkit/kill_processes.bat` — ends leftover service, window, and render processes, and frees occupied ports.
- `jeektoolkit/clean_cache.bat` — ends processes first, then clears browser cache, runtime temp files, uploaded-media cache, and unfinished model download leftovers.

### Configuration storage

UI settings take effect immediately and are written to `jeekvision_config.json` in the root folder; prompts and recipes go to `jeekvision_prompts.json` and `jeekvision_recipes.json`. These personal data files are generated automatically on first launch and are not distributed with the project.

The engine and models are large and are not bundled with this project — obtain them under tela's official license.

### Credits & license

Built on the open-source [sfumato-ai/tela](https://github.com/sfumato-ai/tela) project. The SM75 build uses a Xiantu community build based on official tela 0.5.25 ([xiantuhenlan/Xiantu-Tela-RTX20](https://github.com/xiantuhenlan/Xiantu-Tela-RTX20)); see `LICENSE` and the notes in the engine folder for details.
