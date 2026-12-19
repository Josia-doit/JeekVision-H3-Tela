# 更新记录 / Changelog

<div align="center">

[🇨🇳 中文](#chinese) · [🇬🇧 English](#english)

</div>

---

<a id="chinese"></a>

## 🇨🇳 中文

### 未发布（Unreleased）

> 带 `*` 的条目为 v0.1.0 首发之后新增，下次发版时可按需决定是否去掉星号。
- \*适配 tela 0.5.25 引擎新能力：Spectral 谱追踪粗到细提速（独占模式，自动避让分段/guidance 等互斥项）、LiteCa/reuse+taylor 步缓存档、NVENC H264 硬件视频编码、Latent 两段放大（SelfLift 二采：视频生成时低分辨率打底→抬升→高分辨率收尾，支持一采比例 / 显式一采二采分辨率 / S1+S2 步拆分，另含 TaoMate 精修与单次抬升）、Ideogram 4.6 生图与遮罩图像编辑；引擎同时修复了 Spectral / Spark 分段生成时的音频杂音与分块注意力统计问题。
- \*模型管理收录截至 0.5.24 的官方新模型（Ideogram 4.6 全套、TaoMate-RefVSR、Plato Key），各对应页面同步支持；新增「Plato Key」分组。
- \*依赖程序迁至 `runtime/`，旧版本升级时自动迁移；引擎目录只保留官方文件。
- \*Latent 二采易用性：二采参数随工作流完整保存与恢复；放大倍数、二采宽高可自由输入，退出输入框时才对齐；上采样器下拉只列本机已装模型并跟随模式联动，ComfyUI 自带 latent 模型自动收入；所有模型目录（含自定义子目录）穿透识别，前端可选即可正常生成。
- \*删除与整理能力：悬浮工具条收起成圆后可左右拖动改位置；资产库缩略图支持单删与勾选批量删除（含配套元数据）；运行日志支持单条 / 一周前 / 全部删除并统一确认弹窗；清理缓存脚本新增清理一周前运行日志并在窗口逐项列出清理进度。
- \*环境页与首启改版：环境页改为三张只读信息卡（JeekVision 版本 / 当前 Python 版本与来源路径 / 识别到的 ComfyUI），移除运行环境选择机制，ComfyUI 模型目录可一键并入附加目录；首次启动在语言选择后弹出信息窗，展示前端版本、Python 版本与引擎状态，确认后直达引擎下载区，下载与复制链接按钮同排显示。
- \*环境页精简：三张信息卡合并为单卡（第一屏即可看到 Tela 引擎），Python 卡补全版本与安装位置，ComfyUI 只展示模型目录并把添加按钮移到其右侧、去掉浏览按钮；硬件区重排为 CPU→内存→显卡（驱动随显卡行），「CUDA 运行库已就绪」改述为「支持 tela 的 CUDA 版本」并说明引擎内置 CUDA、系统无需另装；引擎路径行按钮与输入框等高对齐，下载引擎按钮换醒目渐变样式；功能按钮 tooltip 改为真实说明并补全中英词条。
- \*环境信息卡按环境分为标题一行、信息一行，环境之间加分隔线并统一图标宽度使文字对齐，首卡标题改为「吉客视界前端版本」并标注项目仓库名与版本号；硬件区内存并入 CPU 行；首启欢迎窗的 Python 行只列版本与类型；资产库「删除选中」按钮补齐中文文案，工具条按钮、下拉菜单与引擎下载卡的辅助按钮统一采用 H1（28px）高度。
- \*加速 LoRA 与采样参数（步数 / 采样器 / 自定义 Sigma / CFG）不匹配不再阻断生成，改为运行前黄条提示，可自行决定是否继续；模型精度不兼容、文件缺失等真实错误仍会拦截。
- \*新增「关键帧钉帧」：提示词输入区标题上方的胶囊开关默认关闭，关闭时钉帧设置整块折叠隐藏、开启才展开并位于标题上方，开关文字与标题首字对齐；展开后工具栏一行内用滑块 / 秒 / 帧联动选锚点（📍秒数 / 帧号实时显示，秒 / 帧输入框收紧到 5 字符），点「插入帧」生成「📌秒数/帧号 [缩略图]<Picture N>」卡片并在卡片里选一张候选图片，把参考图钉到指定输出帧；钉过的图自动挪到素材格最前并锁定不可再被提示词引用，提示词里原本引用它的卡片转为紫色「请替换素材」，其余图片序号同步改号；双击卡片可拆开换图、点 × 取消钉帧后图片停在原地不再跳回。开关右侧帮助图标悬浮显示 5 条说明 tooltip，提示词引用卡片不再显示 @ 快捷键、只留缩略图与 <Picture N>。仅单段纯图像参考可用；支持 none 占位、帧数范围与首尾帧撞号校验。
- \*RTX 20 系（sm_75）兼容引擎改用闲兔社区编译版 `xiantuhenlan/Xiantu-Tela-RTX20`（基于官方 tela v0.5.25 / CUDA 13.4，需驱动 R580+），替代旧的 0.4.27 兼容包；下载直链锁定到 v0.5.25 标签、不再跟随 latest，环境页与更新页的仓库入口与说明同步更新。由于新引擎具备 0.5.x 全套能力，能力门控改为按探测结果判定，不再对 20 系一律关闭新参数。附带更新包打包脚本，只收录更新器白名单内的文件，供旧版一键自更新使用。
- \*成品命名模板默认改为「类型_时间戳_分辨率_时长秒」，即文件名带视频/图片时长而不带随机种子；`{seed}` 作为可选占位符仍保留，模板本身可在设置中自由定制。
- \*自动更新识别的 Release 资产文件名放宽为多个前缀（`jeekvision-`、`jv-update-`、`jeekvision_update-`、`update-` 等及下划线变体），不再只认 `jeekvision-`；多个候选时优先历史标准的 `jeekvision-` 包。更新包文件名加 `-update` 后缀（`JeekVision-H3-Tela-v0.1.5-windows-x86_64-update.zip`），仍以 `jeekvision-` 开头，旧版也能识别。纯净源码包以 `Source-` 开头，不会被误认为更新包。注意已发布版本仍用各自内嵌的旧规则，新前缀只对升级到本版之后的用户生效。

### v0.1.0

首个正式发布版本。

**发行包**

- 提供三种压缩包：源码版、主流显卡便携版（CUDA 13.4）、RTX 20 系列便携版（CUDA 12.8 / sm_75）。便携版内置 Python 运行时与对应引擎，解压即用；源码版仅含程序源码。
- 源码版在 GitHub Release 提供；体积较大的便携版与独立引擎包改由网盘分发（百度网盘 https://pan.baidu.com/s/5ySA5RLaXOcGru1AdmkY8ZA 、夸克网盘 https://pan.quark.cn/s/e1caafbef7bf ，内容一致）。网盘按「Tela引擎」「纯净版源码」「内置环境便携版整合包」分类，引擎与整合包均按显卡区分 RTX 20 系与 30~50 系。
- 模型文件体积较大，不随任何发行包分发，请按 tela 的官方许可自行获取并放入 `models/`。

**主要功能**

- 统一工作台：视频生成、图像生成、资产库、运行日志、环境管理、模型管理与设置。
- 素材导入与引用：媒体库持久化、重复文件复用、缩略图移除、`@` 引用标签；媒体库图标可拖拽排序，主界面与「全部媒体」面板同步联动。
- 画布与分镜分段：比例/分辨率/时长联动、32 倍数对齐；分镜连拍按镜头独立提示词依次生成、默认承接上一镜；单个镜头内滚动分段，重叠帧在时间轴分层标出。
- 模型与 RefMod：模型扫描与管理、下载与量化压缩、RefMod 构建和引用；默认模型列表标注安装目录并支持一键打开，未改名的模型放入任意子目录均可识别。
- 超分放大：基于 RelayVSR / SeedVR2 的图片与视频超分，放大器/VAE/量化/倍率联动；任务浮层显示日志与总进度，成品可查看尺寸并直接用内置查看器浏览图片。该特性处于早期开发阶段。
- 提示词强化：选择 Ollama 或 llama.cpp 本地接口时自动切换为自定义提供商。
- 环境与监控：引擎独立配置、硬件信息、设备状态监控、版本检查与更新。
- 预算设置：显存与内存预算改为「不设置 / 自动 / 自定义」三档，默认不设置，交给引擎自行判断；仅自定义档可手动填写 GB 数值。
- 双语界面：中文与英文全文切换，模型名称与描述同步双语。
- 配套工具：残留进程清理与缓存清理脚本。

**显卡支持**

- 主流版本面向支持 CUDA 13.x 的 NVIDIA 显卡，搭载 tela 0.5.20。
- SM75 版本面向 RTX 20 系列等图灵架构显卡，搭载 tela 0.4.27，已在 RTX 2060 6GB 上实测；16GB 以上显卡可完整驻留权重。不支持 GTX 1650/1660 与 GTX 10 系列。

---

<a id="english"></a>

## 🇬🇧 English

### Unreleased

> Items marked `*` were added after the v0.1.0 release; decide whether to drop the asterisk at the next release.
- \*Adapted to tela 0.5.24 new capabilities: Spectral coarse-to-fine tracing (exclusive mode, auto-avoids conflicting options), LiteCa/reuse+taylor step caches, NVENC H264 hardware video encoding, Latent two-stage upscaling (SelfLift: sample low-res → lift latents → refine at target res during video generation, with low-res ratio / explicit stage-1 & stage-2 sizes / S1+S2 step split, plus TaoMate refine and single lift), Ideogram 4.6 T2I and masked image editing.
- \*Model manager now includes all official models up to 0.5.24 (full Ideogram 4.6 set, TaoMate-RefVSR, Plato Key), with matching support on every relevant page; added a "Plato Key" group.
- \*Dependencies moved to `runtime/`, with automatic migration on upgrade from older versions; the engine folder now holds only official files.
- \*The environment info card now lays out each environment as a title row plus an info row, with separators between environments and equal-width icons for aligned text; its first card is titled "JeekVision frontend version" and shows the repository name with the version; RAM is merged into the CPU row; the first-run welcome dialog shows only the Python version and type; the asset library "Delete selected" button gets its proper Chinese label, and toolbar buttons, the dropdown, and the engine card's auxiliary buttons all use the H1 (28px) height.
- \*Mismatches between acceleration LoRAs and sampling parameters (steps / sampler / custom Sigma / CFG) no longer block generation; they are shown as pre-run warnings you can accept or ignore. Genuine errors such as incompatible model precision or missing files are still blocked.
- \*Added "frame pins": a capsule toggle above the prompt opens an anchor panel whose single-row toolbar keeps a slider, seconds and frame inputs in sync (live 📍seconds / frame readout). Click "Insert frame" to create a "📌seconds/frame [thumbnail]<Picture N>" card and pick a candidate image in it, pinning that reference to an exact output frame. Pinned images move to the front of the material grid and are locked from prompt references; prompt cards that referenced such an image turn into a purple "Replace material" tag and the remaining picture indices are renumbered. Double-click a card to swap its image, or click × to unpin — images stay in place instead of jumping back. The help button sits next to the toggle, and prompt reference cards no longer show the @ shortcut, only the thumbnail and <Picture N>. Single-pass image-only reference generation only, with built-in help, `none` placeholders, range and first/last-frame collision checks.
- \*The RTX 20-series (sm_75) compatible engine now uses the Xiantu community build `xiantuhenlan/Xiantu-Tela-RTX20` (based on official tela v0.5.25 / CUDA 13.4, driver R580+ required), replacing the old 0.4.27 build; the download link is pinned to the v0.5.25 tag instead of tracking latest, and repository links and notes on the environment and update pages are updated accordingly. Because the new engine has the full 0.5.x feature set, capability gating now follows detection results instead of disabling new parameters for all 20-series setups. Added an update-archive build script that includes only whitelisted files for one-click self-update from older versions.
- \*The default output name template is now `type_timestamp_resolution_duration`, so file names carry the media duration instead of a random seed; `{seed}` remains available as an optional placeholder and the template stays fully customizable in Settings.
- \*Release assets accepted as update packages now match several filename prefixes (`jeekvision-`, `jv-update-`, `jeekvision_update-`, `update-` and underscore variants) instead of only `jeekvision-`; when several match, the historical `jeekvision-` package wins. The update archive gains an `-update` suffix (`JeekVision-H3-Tela-v0.1.5-windows-x86_64-update.zip`) while still starting with `jeekvision-`, so older builds recognize it too. Clean source packages start with `Source-` and are never mistaken for updates. Already-released builds keep their own embedded rules, so the new prefixes apply only to users who upgrade to this version or later.

### v0.1.0

First official release.

**Distribution packages**

- Three archives are provided: source-only, mainstream portable (CUDA 13.4), and RTX 20-series portable (CUDA 12.8 / sm_75). Portable builds bundle the Python runtime and matching engine and are ready to run after extraction; the source-only build contains program sources only.
- The source-only build is on GitHub Releases; the larger portable builds and standalone engine archives are distributed on cloud drives instead (Baidu Drive https://pan.baidu.com/s/5ySA5RLaXOcGru1AdmkY8ZA , Quark Drive https://pan.quark.cn/s/e1caafbef7bf , identical content). The drives are organized into "Tela engine", "source-only", and "portable bundles", with engines and bundles split for RTX 20-series and 30–50-series GPUs.
- Model files are large and are not bundled with any package — obtain them under tela's official license and place them under `models/`.

**Key features**

- Unified workbench: video generation, image generation, asset library, run log, environment management, model management, and settings.
- Media import & references: persistent media library, duplicate-file reuse, thumbnail removal, and `@` reference tags; drag to reorder media icons, kept in sync between the main strip and the "All media" panel.
- Canvas & storyboards/segments: linked aspect ratio / resolution / duration, 32-pixel alignment; storyboard mode renders shot by shot with an independent prompt per shot and continuity carried over by default; rolling segments within a shot, with overlapping frames layered on the timeline.
- Models & RefMod: model scanning and management, download and quantized compression, RefMod construction and reuse; the default model list shows each install directory with a one-click open button, and unrenamed models are detected in any subdirectory.
- Upscaling: image and video upscaling with RelayVSR / SeedVR2, with linked controls for amplifier, VAE, quantization and scale; a task overlay shows logs and overall progress, and results display their size and can be viewed in the built-in image viewer. This feature is in early development.
- Prompt enhancement: selecting the Ollama or llama.cpp local endpoint automatically switches the provider to custom.
- Environment & monitoring: standalone engine configuration, hardware info, device status monitoring, version checks and updates.
- Budget settings: both VRAM and RAM budgets support Off / Auto / Custom, with Off as the default that leaves the decision to the engine; only Custom allows a manual GB value.
- Bilingual UI: full Chinese/English switching, with model names and descriptions translated as well.
- Companion tools: leftover-process cleanup and cache cleanup scripts.

**GPU support**

- The mainstream build targets NVIDIA GPUs with CUDA 13.x support and ships tela 0.5.20.
- The SM75 build targets Turing GPUs such as the RTX 20 series, ships tela 0.4.27, and is verified on an RTX 2060 6GB; GPUs with 16GB or more can keep the full weights resident. GTX 1650/1660 and GTX 10-series cards are not supported.
