# 吉客视界 · JeekVision-H3-Tela v0.2.0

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
| `JeekVision-H3-Tela-v0.2.0-windows-x86_64.zip` | 程序文件与文档，无引擎、无 Python 环境 | 已有运行环境、希望自行管理依赖的用户；解压可用，也可作为自动更新资产单包升级 |
| `JeekVision-H3-Tela-Portable-v0.2.0-windows-x86_64-cu134.zip` | 源码 + 便携 Python 环境 + tela 0.6.3 / CUDA 13.4 引擎 | 主流 NVIDIA 显卡，解压即用 |
| `JeekVision-H3-Tela-Portable-v0.2.0-windows-x86_64-cu134-sm75.zip` | 源码 + 便携 Python 环境 + tela 0.6.3 / CUDA 13.4 / sm_75 引擎 | RTX 20 系列等图灵架构显卡，解压即用 |

便携版已内置 Python 运行时、引擎与 `ffmpeg` / `ffprobe`，`models/` 需自行下载模型后放入。模型文件体积较大，不随任何发行包分发。纯净版附带 README、CHANGELOG 与配套脚本，适合手动安装，同时供旧版在线升级；GitHub Release 另附 `update-manifest.json` 记录资产名与校验值。

### 下载地址

便携版体积较大，未随 GitHub Release 分发，改由网盘提供（两个网盘内容一致）：

- 百度网盘：https://pan.baidu.com/s/5ySA5RLaXOcGru1AdmkY8ZA
- 夸克网盘：https://pan.quark.cn/s/e1caafbef7bf

网盘根目录 `JeekVision-H3-Tela` 下分三类：

- `Tela引擎/`：单独的引擎压缩包，按显卡分为「RTX 20 系显卡」（官方 tela / sm75 / CUDA 13.4，需 R580+ 驱动）与「RTX 30~50 系显卡」（官方 tela / CUDA 13.4）。适合已有 Python 环境、只想更换引擎的用户。
- `纯净版源码/`：仅源码 zip，无引擎、无 Python 环境。
- `内置环境便携版整合包（不含模型）/`：源码 + Python 运行时 + 引擎，按显卡分为「20 系显卡版本」（tela / CUDA 13.4 / sm75）与「30~50 系显卡版本」（官方 tela / CUDA 13.4），解压即用；模型需自行下载放入。

### 显卡支持

- **主流版本（cu134）**：面向支持 CUDA 13.x 的 NVIDIA 显卡，使用官方 tela 0.6.3 引擎。显存与内存预算默认交给引擎自动判断，如需限制可在设置中手动填写。
- **SM75 版本（cu134）**：面向图灵架构 `sm_75` 显卡，使用基于官方 tela 0.6.3 编译的 sm_75 兼容引擎。支持 RTX 2060 / 2060S / 2070 / 2070S / 2080 / 2080S / 2080 Ti / Titan RTX、Tesla T4、Quadro RTX 5000/6000/8000 等 6–24GB 显卡。
  - 不支持 GTX 1650 / 1660 系列（缺少 Tensor Core）与 GTX 10 系列（Pascal 架构）。
  - 该版本需要 **R580 及以上** NVIDIA 驱动（CUDA 13.4）与 Visual C++ 2022 运行库；`ffmpeg` / `ffprobe` 随程序内置在 `runtime/` 目录。

### 功能

- **新手模式**：一页式视频工作台，启动后的默认页面。选类型（文生视频 / 首尾帧 / 参考生视频）后自动配置模型并按显存给出推荐档位，时长、比例、清晰度、CFG 与步数、智能分段或整段直出都在同一页；声音支持有声视频 / 仅环境音效 / 无声视频三档；右侧大舞台实时预览并自动播放成品。三种类型的提示词与素材独立保存，可切「手动设置」逐个指定模型，缺少必需模型时弹窗列出并跳转模型管理勾选；素材库支持 `@` 引用、拖拽排序与仅注入引用素材；右侧窄历史栏直达资产库。
- **视频续写**（其他玩法）：上传已有视频即可前向 / 后向续写，过渡帧 22 / 39 / 56 三档并可选择是否计入总帧数，续写帧数按 17k+5 网格对齐；三栏对照原片、过渡帧桥与续写成品，点击过渡帧桥可切换续写方向；支持 Latent（`.safetensors`）文件续写、AI 提示词强化、模板与负向提示词。
- **生成方式**：无参考素材即文生视频；支持首尾帧过渡、多图片/视频/音频参考；分镜连拍让一条视频按多个镜头依次生成，每镜使用独立提示词，默认承接上一镜保持画面连贯。
- **采样与解码分步执行（先存 Latent，再独立解码）**：用于避免长视频、高分辨率出片时解码阶段内存不足导致整次生成失败。视频生成、人物替换与动作迁移在 tela 0.6.3 及以上默认采用：采样阶段先把 Latent 文件落盘到成品视频目录，采样进程退出彻底释放显存与主机内存后，再由全新的独立进程专门解码出片，采样占用的显存不会与解码叠加。若解码中断，Latent 文件保留，可直接重新解码而不必重跑采样。「保存 Latent」提供不保存 / 同时保存 / 只保存三档，Latent 与成品视频同目录存放、清理缓存不会误删；「Latent 文件解码」面板可一次选多个文件批量解码并实时查看每段状态。
- **图像生成**：文生图、图生图，与视频共用素材库和模型目录；\*风格 LoRA 支持最多 8 个叠加、每行独立强度。
- **\*人物替换**：把原片中的人物替换为参考图角色。自动配置按显存与内存推荐 INT8 / INT4 模型组合，也可手动指定底座、文本编码器与 LoRA；原片与成品双播放器支持进度同步与对齐时长对比，提供 5 秒试片、原比例/清晰度档位、六段式提示词自动完善与预览。开启外观识别 API 后会自动描述参考角色与原片人物，支持性别中性描述和「图 1 换左边的人、图 2 换蓝衣服的人」这类多人一一映射；成片自动收录到作品与资产库，支持重置本页。进度条带百分比与计时，提示词框支持 `@` 候选、彩色素材标签与 AI 提示词改写（只改写 detailed_description 段，其余五段保持规范六段式，可随时恢复默认）。
- **\*动作迁移**：参考图决定人物、背景与光影，动作视频提供精确动作、表情、运镜与节奏，原声 1:1 沿用；支持 5 秒试片、原比例与清晰度档位、外观识别与 AI 提示词补全，并提供原片与成品对照。与人物替换的状态、素材、提示词和成品完全独立。
- **\*数字人**：音频驱动静态人像的口型与表情同步，参考图锁定身份与画面，原声 1:1 复用；支持 5 秒试片与完整音频两种时长，默认 736P，画面与音频按引擎帧网格自动对齐。首帧画面推荐上传，用于强化参考角色一致性。
- **超分放大**：基于 RelayVSR / SeedVR2 的图片与视频超分，支持放大器、VAE、量化与倍率联动；该特性尚处早期开发阶段，如遇异常请查看「运行日志」。
- **关键帧钉帧**：把参考图钉到视频的指定秒数或帧号，让画面在特定时刻严格使用这张图；开关默认关闭、展开才生效，支持插入帧卡片、素材自动锁定与提示词序号联动。支持与参考视频/音频同用及一图多用，仅单段生成可用。
- **\*公共素材与公共提示词**：公共素材配一次，所有视频片段自动复用并占据各类型头部编号，在片段素材库里以橙色锁定格展示，只能在公共区修改或删除；公共提示词以整段只读卡片显示，可点「去编辑」回到公共区，六段式标签按同名与片段正文自动合并（公共在前、片段在后）。公共区支持 `@` 呼出素材引用、卡片化标签与简易格式模板。
- **\*素材容量与仅注入引用素材**：图像槽位扩展到 27 张、视频与音频各 16 个；超出九宫格的素材放入图像/视频/音频三个独立附加面板，可同时打开；「仅注入引用素材」开关只把提示词真正引用的素材下发引擎并自动重编号，减少无关参考的算力开销。
- **成品命名模板**：默认按「类型_时间戳_分辨率_时长」命名，可在设置中自定义；支持时间戳、分辨率（`<MP>MP_宽x高`）、时长、种子、类型占位符，含中文别名与全角花括号。使用随机种子时会在真跑前掷出具体数值并写回日志与文件名，保证可复现；其他玩法页同样支持模板。
- **提示词**：`@` 呼出素材列表，插入带缩略图的引用标签；支持历史记录、\*撤销/重做（按钮与 Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z）、六段式与\*简易格式模板；选择 Ollama / llama.cpp 本地接口时自动切换为自定义提供商。
- **画布与分段**：比例、分辨率档位、自定义宽高（自动对齐 32 的倍数）、时长、首帧比例；\*智能分段段数由系统按时长与显存预测，时间轴显示即实际生成，手动模式可自行调分段帧数。\*采样预览默认神经预览（缺 TAEH3 解码器时自动降级线性并提示下载），分段融合默认 warmup 减少重影，视频页可设预览刷新 FPS 节流。
- **素材库**：导入的素材自动保留到下次启动；重复文件自动复用缓存；缩略图右上角可移除并删除缓存文件；\*图标可拖拽排序并随项目目录保存，换机器仍然有效；全站 14 处上传区支持直接拖入本地文件。图像页可一键「清空图片」、视频页可一键「清空媒体」，均带确认提示并同步清理缓存，不触碰正式作品。
- **模型与 RefMod**：模型扫描、\*一键重新扫描、多目录管理、下载管理（优先魔搭直连、HF 兜底、暂停秒退）、量化模型压缩；视频相关页面除图像生成模型外全部可选、已安装 LoRA 全部列出；模型管理支持「+ 添加 LoRA 下载源」登记自定义魔搭 / Hugging Face 下载项。\*文本编码器按底座架构隔离显示，\*Qwen3-VL-2B + Plato Keys 校准模型自动识别与选择，\*NVFP4-AWQ 编码器与改名下载的本地模型也能正确识别；RefMod 参考 latent 的构建与引用。
- **运行环境与外观**：自动探测本机引擎与 Python，支持手动指定 tela 可执行文件；显示硬件信息、设备状态与下载引导。\*内存溢出目录默认放在程序目录 `cache/spill`，并提供「默认」与各磁盘 `X:/tela-spill` 快捷按钮。显存与内存预算提供「不设置 / 自动 / 自定义」三档与推荐刻度，默认交由引擎自行决定。全局设置可选亮色 / 暗色与「各页独立 / 海洋蓝 / 日落橙」外观主题，人物替换、动作迁移、数字人等玩法页各有独立配色；引擎运行模式可在「单次渲染」与「常驻服务」间切换。
- **监控与维护**：CPU/GPU/内存/硬盘实时状态；悬浮工具条提供「释放模型和缓存」「智能加速」快捷按钮；全局设置页可「重启程序 / 关闭程序」；独立生成窗关闭后可随时从「运行视窗」重开并自动恢复进度；版本检查与更新，支持以任意命名的程序压缩包单包升级。
- **双语界面**：中文与英文随时切换，新增界面与主题同步适配。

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

界面设置、外观主题与自定义 LoRA 下载源即时生效并自动写入根目录的 `jeekvision_config.json`；提示词与配方分别存放在 `jeekvision_prompts.json`、`jeekvision_recipes.json`；素材库排序存放在 `outputs/uploads/.media_order.json`（按文件名记录，随项目迁移）。这些个人数据由程序在首次启动时自动生成，不随项目分发。

引擎与模型体积较大，均不随本项目分发，请按 tela 的官方许可自行获取。

### 许可与致谢

本项目基于开源项目 [sfumato-ai/tela](https://github.com/sfumato-ai/tela) 构建，主流版本使用官方 tela 0.6.3 引擎，SM75 版本使用基于官方 tela 0.6.3 源码编译的 sm_75 引擎，详见引擎目录内的 `LICENSE` 与说明文件。

---

<a id="english"></a>

## 🇬🇧 English

A local AI video creation workbench built on the tela engine. Import media, write prompts, tune parameters, render, and browse results — all in one window, running entirely on your machine.

> I'm **JeekAI (吉客AI)**. On Bilibili I share hands-on AI workflows and ComfyUI tutorials for low-VRAM GPUs; this workbench is the local rendering tool I refined through that work. 📺 [My Bilibili channel](https://space.bilibili.com/3706973113551694)

### Distribution packages

| Archive | Contents | For |
| --- | --- | --- |
| `JeekVision-H3-Tela-v0.2.0-windows-x86_64.zip` | Program files and docs, no engine, no Python runtime | Users who already have a working environment; unzip to use, or use as a single-file automatic update asset |
| `JeekVision-H3-Tela-Portable-v0.2.0-windows-x86_64-cu134.zip` | Source + portable Python + tela 0.6.3 / CUDA 13.4 engine | Mainstream NVIDIA GPUs, ready to run |
| `JeekVision-H3-Tela-Portable-v0.2.0-windows-x86_64-cu134-sm75.zip` | Source + portable Python + tela 0.6.3 / CUDA 13.4 / sm_75 engine | RTX 20-series and other Turing GPUs, ready to run |

Portable builds bundle the Python runtime, engine and `ffmpeg` / `ffprobe`. Models are not included in any package — download them and place them under `models/`. The clean source build includes README, CHANGELOG and companion scripts for manual installation and also serves as the in-app update asset; GitHub Releases additionally provide `update-manifest.json` with the asset name and checksum.

### Download

The portable builds are large and are not distributed on GitHub Releases; get them from cloud drives instead (both drives hold identical files):

- Baidu Drive: https://pan.baidu.com/s/5ySA5RLaXOcGru1AdmkY8ZA
- Quark Drive: https://pan.quark.cn/s/e1caafbef7bf

The share root `JeekVision-H3-Tela` has three folders:

- `Tela引擎/`: standalone engine archives, split into "RTX 20 series" (official tela / sm75 / CUDA 13.4, driver R580+ required) and "RTX 30–50 series" (official tela / CUDA 13.4). For users who already have a Python environment and only need the engine.
- `纯净版源码/`: source-only zip, no engine, no Python runtime.
- `内置环境便携版整合包（不含模型）/`: source + Python runtime + engine, split into "20-series build" (tela / CUDA 13.4 / sm75) and "30–50-series build" (official tela / CUDA 13.4), ready to run; models must be downloaded separately.

### GPU support

- **Mainstream build (cu134)**: targets NVIDIA GPUs with CUDA 13.x support, using official tela 0.6.3. VRAM and RAM budgets are left to the engine by default; you can enter explicit limits in Settings.
- **SM75 build (cu134)**: targets Turing `sm_75` GPUs using an sm_75 compatible engine compiled from official tela 0.6.3. Supports RTX 2060 / 2060S / 2070 / 2070S / 2080 / 2080S / 2080 Ti / Titan RTX, Tesla T4, Quadro RTX 5000/6000/8000 and other 6–24GB cards.
  - Not supported: GTX 1650 / 1660 series (no Tensor Cores) and GTX 10 series (Pascal).
  - Requires an **R580+** NVIDIA driver (CUDA 13.4) and the Visual C++ 2022 runtime. `ffmpeg` / `ffprobe` are bundled in `runtime/`.

### Features

- **Beginner mode**: a single-page video workbench and the default landing page. Pick a type (text to video / first-last frame / reference to video) and models are configured automatically from a VRAM-based tier; duration, aspect, quality, CFG and steps, and smart segmentation or single pass all live on one page. Audio offers three modes — sound video / ambient sound only / silent video — and the large stage on the right previews live and plays the result automatically. Prompts and media stay separate for each type; switch to Manual to pick models individually, and missing required models are listed in a dialog that pre-checks them in Model management. The media library supports `@` references, drag-to-reorder and "inject referenced media only"; a compact history rail on the right links straight to the asset library.
- **Video continuation** (in Other modes): upload an existing video to continue forward or backward, with 22 / 39 / 56 transition-frame presets and a toggle for whether they count toward the total length; frames snap to the 17k+5 grid. Three columns compare the source, the transition bridge and the result, and clicking the bridge flips the direction. Supports Latent (`.safetensors`) files, AI prompt enhancement, templates and negative prompts.
- **Generation**: text-to-video with no reference media; supports first/last-frame transitions and multi-image / video / audio references. Storyboard mode renders one video shot by shot, with an independent prompt for each shot and continuity carried over from the previous one by default.
- **Two-pass generation & Latent decoding**: sampling writes the Latent file to disk first and then exits to fully release VRAM and host RAM before a separate pure decode pass produces the video. Video generation, face/person swap and motion transfer use it by default on supported engines. If decoding runs short on memory, the Latent is kept for another decode attempt without re-running sampling. "Save Latent" offers Off / Save both / Latent only, with Latent files stored beside the finished video; the "Latent file decode" panel decodes multiple files in one batch with live status. Requires tela 0.6.3 or newer.
- **Image generation**: text-to-image and image-to-image, sharing the media library and model directories with video; \*stack up to 8 style LoRAs with an independent strength per row.
- **\*Face/person swap**: replaces the person in a source video with the character from a reference image. Auto-configuration recommends an INT8 / INT4 model set based on VRAM and RAM, or you can pick the checkpoint, text encoder and LoRA manually. Dual players support synced playback and duration-aligned comparison, with a 5-second test clip, original-aspect / quality presets, six-section prompt completion and preview. With the appearance-recognition API enabled, the reference character and the original subject are described automatically, enabling gender-neutral wording and one-to-one multi-person mapping such as "person in Picture 1 replaces the person on the left, person in Picture 2 replaces the one in blue". Results are added to the gallery automatically, and the page can be reset in one click. The progress bar shows percentage and elapsed time; the prompt box supports `@` candidates, colored reference tags and AI prompt rewriting (only the detailed_description section is rewritten, the other five sections stay in the standard six-section format, and the default can be restored at any time).
- **\*Motion transfer**: the reference image defines the character, background and lighting while the motion video provides exact movement, expression, camera work and timing, with the original audio reused 1:1. Includes a 5-second test clip, original aspect / quality presets, appearance recognition, AI prompt completion and source/result comparison. Its parameters, media, prompts and results stay independent from face/person swap.
- **\*Avatar**: audio drives lip sync and expressions for a still portrait; the reference image locks identity and framing, and the original audio is reused 1:1. Supports a 5-second test clip and full audio, defaults to 736P, and aligns frames and audio to the engine's frame grid. Uploading a first frame is recommended for stronger character consistency.
- **Upscaling**: image and video upscaling with RelayVSR / SeedVR2, with linked controls for amplifier, VAE, quantization and scale. This feature is in early development — check "Run log" if anything goes wrong.
- **Frame pins**: pin a reference image to a specific second or frame of the video so that moment strictly uses that image. The toggle is off by default and takes effect only when expanded; supports inserted frame cards, automatic material locking and prompt index sync. Can be combined with reference video/audio and reused across prompt tags; single-pass generation only.
- **\*Common media & common prompts**: configure common media once and every video clip reuses it automatically, occupying the leading indices of each media type and shown as orange locked cells that can only be edited or removed in the common area. Common prompts appear as a whole read-only card with a "Go edit" link, and six-section tags are merged by section name with common text before clip text. The common prompt area supports `@` references, thumbnail cards and a simple format template.
- **\*Expanded media capacity & reference-only injection**: up to 27 images and 16 videos / 16 audio tracks; slots beyond the main grid live in three independent add-on panels (image / video / audio) that can be open at the same time. The "Inject referenced media only" switch sends only media actually referenced in the prompt and renumbers tags automatically, cutting unnecessary reference cost.
- **Output name template**: files are named by default as `type_timestamp_resolution_duration`, customizable in Settings; supports timestamp, resolution (`<MP>MP_WxH`), duration, seed and kind placeholders, including Chinese aliases and full-width braces. When random seed is selected, a concrete seed is rolled before rendering and written to the log and file name for reproducibility; other modes follow the same template.
- **Prompts**: press `@` to bring up the media list and insert reference tags with thumbnails; history, \*undo/redo (buttons plus Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z), six-section and \*simple format templates; selecting the Ollama or llama.cpp local endpoint automatically switches the provider to custom.
- **Canvas & segmentation**: aspect ratio, resolution presets, custom width/height (auto-aligned to multiples of 32), duration, and first-frame ratio. \*In smart mode the segment count is predicted from duration and VRAM, so the timeline shows exactly what will be generated; manual mode exposes the segment frame count. \*Neural sampling preview is the default (falls back to linear with a download hint when the TAEH3 decoder is missing), warmup is the default segment blend to reduce ghosting, and video pages offer a preview refresh FPS throttle.
- **Media library**: imported media persists across restarts; duplicate files reuse cached copies; remove a thumbnail from its top-right corner to drop it and delete its cache file; \*drag icons to reorder and save the order with the project so it survives machine changes; 14 upload areas across the app accept drag-and-drop files. "Clear images" on the image page and "Clear media" on the video page remove the selected media and thumbnail cache after confirmation, leaving finished outputs untouched.
- **Models & RefMod**: model scanning, \*one-click rescan, multi-directory management, downloads (ModelScope direct first, HF fallback, instant pause), quantized model compression; all non-image models and all installed LoRAs are selectable on video-related pages; "+ Add LoRA source" lets you register custom ModelScope / Hugging Face LoRA downloads. \*Text encoder choices filtered by base architecture, \*automatic detection and selection of Qwen3-VL-2B with Plato Keys calibration, \*recognition of NVFP4-AWQ encoders and manually renamed local files; construction and reuse of RefMod reference latents.
- **Environment & appearance**: auto-detects the local engine and Python, with manual override for the tela executable; shows hardware info, device status and download guidance. \*The memory spill directory defaults to `cache/spill` inside the program folder with one-click "Default" and `X:/tela-spill` shortcuts for each drive. VRAM and RAM budgets offer Off / Auto / Custom with recommended ticks, left to the engine by default. Global settings provide Light / Dark and "Per mode / Ocean / Sunset" themes, with distinct accents for face/person swap, motion transfer, avatar and other modes; the engine run mode can be switched between "Single render" and "Resident service".
- **Monitoring & maintenance**: live CPU/GPU/memory/disk status; floating toolbar shortcuts for "Free model & cache" and "Smart boost"; "Restart app" / "Close app" in global settings; a closed generation window can be reopened from "Run window" with running progress restored; version checks and updates, including single-package upgrades from any named program archive.
- **Bilingual UI**: switch between Chinese and English at any time, with all new UI and themes adapted in step.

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

UI settings, appearance themes and custom LoRA sources take effect immediately and are written to `jeekvision_config.json` in the root folder; prompts and recipes go to `jeekvision_prompts.json` and `jeekvision_recipes.json`; media library order goes to `outputs/uploads/.media_order.json` (by file name, so it travels with the project). These personal data files are generated automatically on first launch and are not distributed with the project.

The engine and models are large and are not bundled with this project — obtain them under tela's official license.

### Credits & license

Built on the open-source [sfumato-ai/tela](https://github.com/sfumato-ai/tela) project. The mainstream build uses the official tela 0.6.3 engine and the SM75 build uses an sm_75 engine compiled from the official tela 0.6.3 source; see `LICENSE` and the notes in the engine folder for details.
