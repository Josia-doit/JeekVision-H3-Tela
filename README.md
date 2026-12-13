# 吉客视界 · JeekVision-H3-Tela v0.1.0

<div align="center">

[🇨🇳 中文](#chinese) · [🇬🇧 English](#english)

</div>

---

<a id="chinese"></a>

## 🇨🇳 中文

基于 tela 引擎的本地 AI 视频创作工作台。一个窗口完成素材导入、提示词编写、参数设置、出片与结果浏览。

> 我是 **吉客AI（JeekAI）**，在 B 站分享低配显卡玩转各类 AI 玩法与 ComfyUI 教程；这套工作台是我实战中沉淀的本地出片工具。📺 [我的 B 站空间](https://space.bilibili.com/3706973113551694)

### 功能

- **生成方式**：无参考素材即文生视频；支持首尾帧过渡、多图片/视频/音频参考；分镜连拍让一条视频按多个镜头依次生成，每镜使用独立提示词，默认承接上一镜保持画面连贯。
- **提示词**：`@` 呼出素材列表，插入带缩略图的引用标签；支持历史记录与撤销重做。
- **画布**：比例、分辨率档位、自定义宽高（自动对齐 32 的倍数）、时长、首帧比例。
- **分镜与分段**：分镜是独立剧情段落，分段是单个分镜内因显存限制滚动生成的片段；时间轴分层显示，斜纹标出相邻分段的重叠帧；分段融合方式与位置编码可调。
- **素材库**：导入的素材自动保留到下次启动；重复文件自动复用缓存；缩略图右上角可移除并删除缓存文件。
- **模型与 RefMod**：模型扫描、多目录管理、下载管理、量化模型压缩；RefMod 参考 latent 的构建与引用。
- **环境管理**：自动探测本机引擎与 Python，支持手动指定 tela 可执行文件；显示硬件信息与下载引导。
- **监控与更新**：CPU/GPU/内存/硬盘实时状态；版本检查与更新准备。

### 准备

1. 安装 Python 3.10 或更高版本，并安装依赖：

   ```bash
   pip install -r requirements.txt
   ```

2. 准备 tela 引擎。把 `tela.exe` 放到 `engines/tela-0.4.27/bin/`，或在「环境管理」中手动指定本机引擎路径。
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

---

<a id="english"></a>

## 🇬🇧 English

A local AI video creation workbench built on the tela engine. Import media, write prompts, tune parameters, render, and browse results — all in one window.

> I'm **JeekAI (吉客AI)**. On Bilibili I share hands-on AI workflows and ComfyUI tutorials for low-VRAM GPUs; this workbench is the local rendering tool I refined through that work. 📺 [My Bilibili channel](https://space.bilibili.com/3706973113551694)

### Features

- **Generation**: text-to-video with no reference media; supports first/last-frame transitions and multi-image / video / audio references. Storyboard mode renders one video shot by shot, with an independent prompt for each shot and continuity carried over from the previous one by default.
- **Prompts**: press `@` to bring up the media list and insert reference tags with thumbnails; history and undo/redo supported.
- **Canvas**: aspect ratio, resolution presets, custom width/height (auto-aligned to multiples of 32), duration, and first-frame ratio.
- **Storyboards & segments**: a storyboard is an independent narrative section; a segment is a rolling sub-clip generated within a single storyboard due to VRAM limits. The timeline displays them in layers, with diagonal hatching marking overlapping frames between adjacent segments. Segment blending method and positional encoding are adjustable.
- **Media library**: imported media persists across restarts; duplicate files reuse cached copies; remove a thumbnail from its top-right corner to drop it and delete its cache file.
- **Models & RefMod**: model scanning, multi-directory management, download management, quantized model compression; construction and reuse of RefMod reference latents.
- **Environment**: auto-detects the local engine and Python, with manual override for the tela executable; shows hardware info and download guidance.
- **Monitoring & updates**: live CPU/GPU/memory/disk status; version checks and update staging.

### Getting ready

1. Install Python 3.10 or newer and install the dependencies:

   ```bash
   pip install -r requirements.txt
   ```

2. Prepare the tela engine. Place `tela.exe` in `engines/tela-0.4.27/bin/`, or specify your local engine path manually under "Environment".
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
