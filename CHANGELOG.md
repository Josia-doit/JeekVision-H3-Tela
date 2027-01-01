# 更新记录 / Changelog

<div align="center">

[🇨🇳 中文](#chinese) · [🇬🇧 English](#english)

</div>

---

<a id="chinese"></a>

## 🇨🇳 中文

### v0.2.0 (2027-01-01)

**新增功能**

- **新手模式**：一页式视频工作台，也是启动后的默认页面。选类型（文生视频 / 首尾帧 / 参考生视频）→ 自动配置模型 → 写提示词 → 基本设置，右侧大舞台直接预览与播放成品；三种玩法的提示词和素材各自独立保存，来回切换不丢失。
  - 自动配置模型：按显卡显存给出默认档（≥16G 画质优先、<16G 速度优先），底座与文本编码器同档位配套，自动搭配加速 LoRA 与步数；可切「手动设置」逐个指定主模型 / 文本编码器 / LoRA；缺少必需模型（主模型、文本编码器、LoRA、视频 VAE、音频 VAE）时弹窗列出并在模型管理中自动勾选。
  - 基本设置：时长 3 / 5 / 8 / 10 / 15 秒、画面比例 16:9 / 9:16 / 1:1 / 4:3 / 3:4、清晰度 0.5 / 0.8 / 1.0 / 1.5 MP、CFG 与步数可自动或手动、智能分段 / 整段直出并实时显示分段时间轴。
  - 声音三档：有声视频、仅环境音效（默认，只生成画内环境声与音效，无对白无配乐；提示词里写了 `<d>[中文] 台词</d>` 仍会照常说话）、无声视频。
  - 提示词与素材：`@` 快捷键引用、纯文本复制剪切、六段式与简易模板、三个示例随类型切换、独立负向提示词弹窗；素材库（图像 12 · 视频 3 · 音频 3）空白格点击上传、单击替换、双击放大、拖拽排序、仅注入引用素材。
  - 预览舞台：生成中显示引擎实时预览，完成后自动有声播放并支持下载 / 全屏 / 前往资产库；三种玩法各有独立成品与关闭按钮；失败时显示错误卡与重试入口。
  - 窄历史栏：右侧竖向历史记录，每条显示缩略图、日期、怀表 + 生成耗时、类型图标 + 时长，底部直达资产库。
- **视频续写**（其他玩法）：上传已有视频即可前向 / 后向续写，参考帧数 22 / 39 / 56 三档并可选择是否计入总帧数，续写时长与帧数联动（帧数按 17k+5 网格吸附）；原片 / 过渡帧桥 / 续写成品三栏，点中间即可切换续写方向；提示词支持 `@` 引用、AI 提示词强化、模板与负向提示词；支持上传 Latent（`.safetensors`）文件续写；底部为使用帮助、进度条与运行日志，支持开始 / 停止生成。
- **专业模式 VAE 设置与生成前防呆**：视频生成页新增「VAE 模型」按钮，可分别指定视频 VAE 与音频 VAE（默认自动）；缺少必需 VAE 或所选文件不存在时直接阻断并给出前往模型管理的入口。
- **LoRA 门控**：适配引擎 0.6.3 的 `--lora :sigma=lo..hi` / `:blocks=spec`，可在 LoRA 卡片填写作用强度区间与层段。
- **视频播放偏好**：全局设置新增单次 / 循环 × 有声 / 静音四档播放偏好，立即生效并保存；播放音量默认 100%。
- **其他玩法使用说明**：进入人物替换 / 动作迁移 / 数字人 / 视频续写首次弹出使用指南（参考图描述要点、素材职责分工、示例提示词与一键复制），随时可从「📖 使用帮助」重开。

**功能修改与体验优化**

- 引擎升级至 tela 0.6.3；20 系显卡（sm75）引擎提供基于官方 tela 0.6.3 / CUDA 13.4 编译的专用构建，改名为「20 系显卡引擎（sm75）」，下载改为网盘页面，提供打开网盘页面、复制网盘链接与打开手动安装目录。
- AI 改写提示词改为只改写 `detailed_description` 段，其余五段始终沿用本地规范六段式，避免思考过程外泄、残句或格式不符破坏整份提示词，不合法时直接沿用本地提示词。预览提示词窗口在改写中显示等待动画、完成后自动刷新，AI 改写内容以紫色底纹标注，新增「↩️ 恢复默认」；改写进行中点开始生成只提示等待、不排队，关闭 AI 改写开关立即中止当前改写并恢复默认提示词。
- 其他玩法（人物替换 / 动作迁移 / 数字人）页面改版：底部统一为「使用帮助 · 进度条 · 运行日志」，生成按钮运行中切换为「停止生成」；提示词框支持 `@` 快捷键与复制 / 剪切为纯文本。
- 右侧栏（新手模式以外的页面）改版：「最后生成作品」显示生成时间 / 生成用时 / 视频时长 / 文件名；历史记录每条三行——文件名、生成日期、类型图标 + 视频时长 + 怀表 + 生成耗时（图像为图标 + img + 怀表 + 耗时）；图像生成页只显示图像作品。
- 主界面右上角新增明暗主题快切按钮。
- 首启流程：尚未完成环境配置时不再进入主界面，按「选择语言 → 缺少 / 已有引擎提示 → 环境管理」依次完成，环境检测全部通过后才进入新手模式。
- 启动时自动校正配置里失效的 Python 路径；整合包始终使用随包 Python，源码部署再依次使用已配置的 Python 与系统 Python，最后才下载绿色版 Python。
- 视频生成页的续写控件收进独立「续写」卡片；各页面滚动位置在本次运行内独立记忆；拖动滑块时不再弹出悬停提示。
- 超分放大与图像生成页的提示弹窗改为只覆盖内容区的页面级蒙版，不遮挡侧栏与顶部。
- 视频缩略图：`mov` / `webm` 等非 mp4 视频同样生成首帧缩略图。
- 新增与修改的界面文案、提示词全部补齐中英词条，明暗主题同步适配。

**问题修复**

- 修复新手模式线性预览因附带帧率后缀被引擎拒绝、生成立即失败的问题。
- 修复任务失败时真实错误信息被掩盖的问题。
- 修复视频续写原比例输出仍为 16:9，以及续写进度、日志与成品回填不生效的问题。
- 修复安装剪枝版底座后未剪枝版本也显示为已安装的问题。
- 修复图像生成页下拉看不到 Ideogram 底座模型的问题，文本编码器自动切换到对应 8B 组。

### v0.1.8 (2026-12-29)

**新增功能**

- **采样与解码分步执行（先存 Latent，再独立解码）**：用于避免长视频、高分辨率出片时解码阶段内存不足导致整次生成失败。视频生成、人物替换、动作迁移在 tela 0.6.1 及以上默认采用：第一步只做采样，把生成的 Latent 文件直接存进成品视频目录，采样进程随即退出、彻底释放显存与主机内存；第二步由全新的独立进程专门解码出片，采样占用的显存不会与解码叠加。万一解码中断，Latent 文件仍在，可直接重新解码而不必重跑采样。配套「保存 Latent」三档（不保存 / 同时保存 / 只保存）与「Latent 文件解码」面板，支持一次选多个文件批量解码并实时查看每段状态；Latent 与成品视频同目录存放，清理缓存不会误删。
- **动作迁移**玩法开放：参考图决定人物、背景与光影，动作视频提供精确动作、表情、运镜与节奏，原声 1:1 沿用；支持 5 秒试片、原比例与清晰度档位、外观识别与 AI 提示词补全，并提供原片与成品对照。
- **数字人**玩法开放：音频驱动静态人像的口型与表情同步，参考图锁定身份与画面，原声 1:1 复用；支持 5 秒试片与完整音频两种时长，默认 736P，画面与音频按引擎帧网格自动对齐。
- 人物替换与动作迁移的 **AI 提示词改写**：接入支持看图的视觉模型，直接阅读全部角色参考图并按六段式结构生成英文提示词，可一键重试；手动撰写的内容始终保留。
- 全模型与全 LoRA 自由搭配：视频生成、人物替换、动作迁移除图像生成模型外全部可选，已安装的 LoRA 全部列出；模型管理新增「+ 添加 LoRA 下载源」，可自行登记魔搭 / Hugging Face 的自定义 LoRA 并直接下载。
- 引擎高级参数扩充：按本机引擎能力自动显示潜空间续接、前缀噪声增强、GPU 占用上限、QKV 分块、编解码器预载、严格快速路径与请求保存等选项；模型清单补齐未剪枝底座与写实滑杆 LoRA，并调整同类模型的展示排序。
- 外观主题与玩法配色：全局设置新增亮色 / 暗色与「各页独立 / 海洋蓝 / 日落橙」配色切换并持久保存；人物替换、动作迁移、数字人等玩法页各自使用独立配色，便于区分。
- 全站拖入上传与媒体库一键清空：14 处上传区支持直接把本地文件拖入，与点击上传等价；图像页新增「清空图片」、视频页新增「清空媒体」，确认后连同缩略图缓存一起清理，不触碰正式作品。
- 显存 / 内存预算滑块与刻度提示：全局设置提供「不设置 / 自动 / 自定义」三档，滑块带最小 / 最大 / 自动推荐刻度，默认交由引擎自动判断。
- 引擎运行模式：全局设置可选「单次渲染」或「常驻服务」，默认单次渲染；常驻服务适合连续出片，预热后排队执行，闲置时自动释放资源。
- 作品详情一键复制提示词：成品详情的提示词一栏新增复制按钮。

**功能修改与体验优化**

- 引擎升级至 tela 0.6.1：主流 CUDA 13.4 与 RTX 20 系 sm_75 两个版本同步升级；本机引擎低于 0.6.1 时，更新页会提示升级到适配版本。
- 首帧画面按页区分提示：人物替换 / 动作迁移标「（可选）」并说明用于避免角色替换失败，数字人标「（推荐）」并说明用于强化参考角色一致性。
- 视频生成页提示词区上方三个开关加大间距，开关与名称对应关系更清晰。
- 人物替换进度条增加百分比与计时，悬浮「全部图片」面板点击缩略图可打开大窗预览。
- 资产库补齐类型筛选与媒体数量显示，批量删除收拢为图标按钮；历史记录界面精简。
- 图像页媒体库文案精简为「仅限图片素材 · 支持拖入」；未开发玩法占位卡片放大居中，只保留开发中提示。
- 成品预览按浏览器自动播放策略静音起播并尝试恢复原声；只保存 Latent 而不解码时，不显示视频播放器。
- 新增与修改的界面文案补齐中英词条，明暗主题同步覆盖。
- 升级判断的版本比较规则增强：兼容两段与三段版本号，预发布标签按 SemVer 细分（如 beta.1 < beta.2 < rc.1），同号正式版恒高于预发布版。

**问题修复**

- 修复人物替换提示词映射左右颠倒、成片退回原视频人物的问题：支持双向人物映射描述与具体外貌锚定。
- 修复人物替换计时与运行窗不一致、切换生成时长后原片预览被裁短、双播放器循环重播自动静音的问题。
- 修复未开发玩法页仍露出工作区控件的问题：视频编辑 / 视频续写 / 视频配音 / 面部修复只显示「开发中」占位卡片，悬浮生成栏同步隐藏。
- 修复解码末段主机内存预检失败导致生成中止的问题：内存紧张时自动降低引擎预留并重试一次。
- 修复从旧版自更新后缺少清理脚本导致启动报错的问题：自更新白名单补齐配套工具目录，启动脚本增加路径容错，启动引导增加端口释放兜底。
- 修复语言包缓存滞后导致界面语言切换或文案更新后不生效的问题。

### v0.1.7 (2026-12-25)

**新增功能**

- 新增「人物替换」页面：从零重绘的独立工作台，按 Viggle-Remake 六段式链路完成换人，拥有独立于视频生成的一整套功能：
  - 独立配置与重置：自动 / 手动配置模型组合（按显存与内存推荐 INT8 / INT4，缺失时跳转模型管理一键获取）、一键重置本页；Plato Key 自动注入仅对 2B / 4B 文本编码器生效，并隔离视频页专属参数与 `ref_cache`，避免与 32B 文本编码器冲突。
  - 原片与成品对照：双播放器同步播放、对齐时长对比、5 秒试片（按 17k+5 帧网格补齐尾帧后裁回精确帧数）、原音轨自动沿用（`--audio forced`）。
  - 原比例与清晰度档位：按原片宽高比重算并严格 32 像素向上对齐（如 1280×720 → 1280×736），日志与独立生成窗均以 `run_meta.out_size` 为权威尺寸；独立生成窗按人物替换真实任务元数据展示分辨率与步数。
  - 外观识别与人物锚定：开启外观识别 API 后自动描述参考角色与原片人物并注入六段式 `<Subject 1/2>` 定义，支持性别中性描述与多人一一映射（如「图 1 换左边的人、图 2 换蓝衣服的人」）；视觉模型自动切换同服务商可用模型、本地接口自动重试；API 与提示词强化共用配置，支持开关、连通性测试及本地 Ollama / llama.cpp 视觉模型。
  - 六段式提示词自动完善与预览、独立输出命名模板（支持 `{seed}` 等通配符）、成片实时收录到作品与资产库。
- 公共素材与公共提示词复用体系：公共素材配一次，所有视频片段自动复用并占据各类型头部编号，在片段素材库里以橙色锁定格展示、只能在公共区改删；公共提示词以整段只读卡片显示，可点「去编辑」回到公共区；六段标签按同名自动合并（公共在前、片段在后）。公共提示词区支持 `@` 呼出素材列表、`<Picture N>` 等标签大小写/无空格容错与卡片化、简易格式模板；公共素材与关键帧钉帧双向确认切换。
- 素材容量扩展与「仅注入引用素材」：图像槽位 9→27、视频与音频 3→16；超出九宫格的素材放入图像/视频/音频三个独立附加面板，各 12 格、可同时打开；解除关键帧钉帧对参考视频/音频与一图多用的限制；「仅注入引用素材」开关只把提示词真正引用的素材下发引擎并自动重编号，公共素材不计入过滤、自动保留。
- 提示词框撤销 / 重做：视频片段与公共提示词两个富文本编辑器各自独立维护撤销历史（上限 60 条、连续打字合并），支持头部按钮与 Ctrl+Z、Ctrl+Y / Ctrl+Shift+Z 快捷键。
- 全局设置页「重启程序 / 关闭程序」：就地确认后执行，重启以退出码 43 让监管进程直接重新拉起并自动开窗（不应用更新），关闭以退出码 0 结束程序并精确关闭本程序窗口；任务运行中返回 409 拦截。
- 长视频分段「所见即所得」：智能模式段数完全由系统按时长/显存预测，时间轴直接读取后端 preview 的权威预测值，生成严格按同一段数编排；智能/关闭模式隐藏分段帧数按钮，仅手动模式可调；提示词手写的 `||` 一律屏蔽、不参与分段；自动编排按原文时间轴切分递进段落并切 `--window-rope global`，逐字台词各保留一次、不重演剧情。
- 内存溢出目录默认改到程序目录 `cache/spill`，老配置空值自动迁移；设置面板提供「默认」及按本机磁盘生成的 `X:/tela-spill` 一键快捷按钮。
- 生成前自检「永久忽略」：可继续生成的黄/蓝提醒右侧新增永久忽略按钮，红色阻断不给忽略；全部忽略后直接放行生成。
- 模型管理与下载体系升级：模型管理「重新扫描」一键重扫所有目录并刷新列表、跳转胶囊与主界面下拉；模型清单补齐至 tela 0.5.26 官方 57 项，魔搭替补源按 SHA-256 核验一致后优先直连、HF 兜底；新增 Qwen3-VL-2B 文本编码器与 Plato Keys 校准模型自动识别（默认「自动」、2B 恒排编码器末位、校准模型紧邻右侧），NVFP4-AWQ 文本编码器与手动改名下载的模型均可识别；下载暂停秒退、缓存扫描排除正在下载项。
- LoRA 与文本编码器体系改造：图像页风格 LoRA 改为最多 8 个叠加、每行独立强度；视频主 LoRA 槽只列加速 LoRA、风格 LoRA 独立叠加区；文本编码器按底座架构隔离（H3-Image/视频 32B、Ideogram 8B）；补全 H3-Image 底座禁挂视频加速 LoRA 的识别红线。
- 媒体库拖拽排序持久化：顺序写入项目目录 `outputs/uploads/.media_order.json`（按文件名记录），随项目迁移、换机器依然有效。
- 更新系统支持源码单包升级：识别 `Source-` 前缀资产并优先选择，支持 pre-release 版本比较；自动剥离单一顶层目录、只安装白名单程序文件并排除个人配置；从 v0.1.8 起可只发纯净源码包 + 更新清单。
- 文件名随机种子通配符与命名模板：真跑前掷出具体种子写回请求与运行元数据，保证 `--seed`、日志与 `{seed}` 一致可复现；支持 `{种子}` / `{随机种子}` / 全角 `｛seed｝` 与人物替换页模板；默认命名带时长，`{size}` 渲染为 `<MP>MP_宽x高`，生图自动去掉时长占位符。
- 引擎 0.5.26 全面适配与默认策略：主流 cu134 与 20 系 sm75 同步 tela 0.5.26；能力探测兼容新版 CLI 语法，分段融合默认 warmup、采样预览默认神经预览（缺 TAEH3 解码器自动降级线性并提示下载）、视频页新增预览刷新 FPS 节流；移除无实际作用的文本编码器精度开关与 SwiGLU 自动档，显存/内存预算默认不设置、仅手动填写数值时注入；专用模型跨模式由硬阻断改为友好提醒、允许尝试。
- 悬浮工具条新增「释放模型和缓存」「智能加速」快捷按钮（直接执行）；新增「运行视窗」入口，关闭独立生成窗后可重开并自动挂接运行中任务恢复进度。
- 运行日志增强：HUD 多行择优选取、逐步记录采样里程碑（不再折叠为一步）、任务开头写入版本/设备/模型/参数信息、阶段用中文明确「文本编码」。
- 英文界面全站深度适配：补齐动态文案、模型目录、提示与技术说明的中英词条，并保护内容可编辑提示词区不被语言切换覆盖。

**问题修复**

- 修复 10 秒以上视频引擎内部自动分段未如实反映：根据 HUD 首次 `step 1/total` 自动补报实际段数与每段步数并修正运行元数据。
- 修复任务完成后进度条仍停在 97%、状态显示「运行中」：完成态不再被 SSE 尾行覆盖，解码阶段日志无 step 行时也能正常收尾。
- 修复所有便携包启动崩溃（`No module named 'opentelemetry.logs'`）：打包脚本排除规则不再误杀第三方依赖目录，并加入关键依赖存在性自检与包内 Python 真跑 import 验证。
- 修复「一键补齐依赖」误下 553MB CUDA 12 轮子：CUDA 13/12 双版本判据，引擎自带即算就绪。
- 修复 8G 卡选 int8 时误报「提交内存偏紧」阻塞生成：改为不阻断的信息提示；按实测移除 `--ram-budget` 自动注入与主机内存粗估硬盘警告，避免负收益与失准提示。
- 修复模型下载进度条走完回落 1/3、暂停要等很久才停、扫描缓存把正在下载项算作残留。
- 修复模型列表 LoRA 等识别不全：按归一化身份匹配不同版本/分辨率后缀的本地文件；修复附加目录模型找不到（以 `model_dirs` 为权威顺序、全类别硬链接桥接、合并后重算就绪标志）。
- 修复首次启动后再进环境管理卡死无法退出、整合包自带引擎首启却卡在引擎下载区。
- 修复系统残留 `TELA_MODELS` / `HF_HOME` 环境变量干扰：模型根、缓存根与溢出目录全链路锁定到程序目录和模型管理附加目录。
- 修复手动终止时被误报「渲染失败」：日志与运行状态如实标记手动取消。

**体验优化**

- 统一「分镜」界面术语为「视频片段」（提示词中的 `[Shot N]` 分镜概念保留），分段相关控件归拢到视频时长卡片；采样器选项说明从 4 项补全到 11 项。
- 完整更新日志弹窗支持摘要 + 中英双语全文、轻量 Markdown 渲染与双层滚动；RefMod 用法说明去歧义；全局 tooltip 治理为各控件真实说明。

### v0.1.5 (2026-12-19)

- 适配 tela 0.5.25 引擎新能力：Spectral 谱追踪粗到细提速（独占模式，自动避让分段/guidance 等互斥项）、LiteCa/reuse+taylor 步缓存档、NVENC H264 硬件视频编码、Latent 两段放大（SelfLift 二采：视频生成时低分辨率打底→抬升→高分辨率收尾，支持一采比例 / 显式一采二采分辨率 / S1+S2 步拆分，另含 TaoMate 精修与单次抬升）、Ideogram 4.6 生图与遮罩图像编辑；引擎同时修复了 Spectral / Spark 分段生成时的音频杂音与分块注意力统计问题。
- 模型管理收录截至 0.5.24 的官方新模型（Ideogram 4.6 全套、TaoMate-RefVSR、Plato Key），各对应页面同步支持；新增「Plato Key」分组。
- 依赖程序迁至 `runtime/`，旧版本升级时自动迁移；引擎目录只保留官方文件。
- Latent 二采易用性：二采参数随工作流完整保存与恢复；放大倍数、二采宽高可自由输入，退出输入框时才对齐；上采样器下拉只列本机已装模型并跟随模式联动，ComfyUI 自带 latent 模型自动收入；所有模型目录（含自定义子目录）穿透识别，前端可选即可正常生成。
- 删除与整理能力：悬浮工具条收起成圆后可左右拖动改位置；资产库缩略图支持单删与勾选批量删除（含配套元数据）；运行日志支持单条 / 一周前 / 全部删除并统一确认弹窗；清理缓存脚本新增清理一周前运行日志并在窗口逐项列出清理进度。
- 环境页与首启改版：环境页改为三张只读信息卡（JeekVision 版本 / 当前 Python 版本与来源路径 / 识别到的 ComfyUI），移除运行环境选择机制，ComfyUI 模型目录可一键并入附加目录；首次启动在语言选择后弹出信息窗，展示前端版本、Python 版本与引擎状态，确认后直达引擎下载区，下载与复制链接按钮同排显示。
- 环境页精简：三张信息卡合并为单卡（第一屏即可看到 Tela 引擎），Python 卡补全版本与安装位置，ComfyUI 只展示模型目录并把添加按钮移到其右侧、去掉浏览按钮；硬件区重排为 CPU→内存→显卡（驱动随显卡行），「CUDA 运行库已就绪」改述为「支持 tela 的 CUDA 版本」并说明引擎内置 CUDA、系统无需另装；引擎路径行按钮与输入框等高对齐，下载引擎按钮换醒目渐变样式；功能按钮 tooltip 改为真实说明并补全中英词条。
- 环境信息卡按环境分为标题一行、信息一行，环境之间加分隔线并统一图标宽度使文字对齐，首卡标题改为「吉客视界前端版本」并标注项目仓库名与版本号；硬件区内存并入 CPU 行；首启欢迎窗的 Python 行只列版本与类型；资产库「删除选中」按钮补齐中文文案，工具条按钮、下拉菜单与引擎下载卡的辅助按钮统一采用 H1（28px）高度。
- 加速 LoRA 与采样参数（步数 / 采样器 / 自定义 Sigma / CFG）不匹配不再阻断生成，改为运行前黄条提示，可自行决定是否继续；模型精度不兼容、文件缺失等真实错误仍会拦截。
- 新增「关键帧钉帧」：提示词输入区标题上方的胶囊开关默认关闭，关闭时钉帧设置整块折叠隐藏、开启才展开并位于标题上方，开关文字与标题首字对齐；展开后工具栏一行内用滑块 / 秒 / 帧联动选锚点（📍秒数 / 帧号实时显示，秒 / 帧输入框收紧到 5 字符），点「插入帧」生成「📌秒数/帧号 [缩略图]<Picture N>」卡片并在卡片里选一张候选图片，把参考图钉到指定输出帧；钉过的图自动挪到素材格最前并锁定不可再被提示词引用，提示词里原本引用它的卡片转为紫色「请替换素材」，其余图片序号同步改号；双击卡片可拆开换图、点 × 取消钉帧后图片停在原地不再跳回。开关右侧帮助图标悬浮显示 5 条说明 tooltip，提示词引用卡片不再显示 @ 快捷键、只留缩略图与 <Picture N>。仅单段纯图像参考可用；支持 none 占位、帧数范围与首尾帧撞号校验。
- RTX 20 系（sm_75）兼容引擎改用闲兔社区编译版 `xiantuhenlan/Xiantu-Tela-RTX20`（基于官方 tela v0.5.25 / CUDA 13.4，需驱动 R580+），替代旧的 0.4.27 兼容包；下载直链锁定到 v0.5.25 标签、不再跟随 latest，环境页与更新页的仓库入口与说明同步更新。由于新引擎具备 0.5.x 全套能力，能力门控改为按探测结果判定，不再对 20 系一律关闭新参数。附带更新包打包脚本，只收录更新器白名单内的文件，供旧版一键自更新使用。
- 成品命名模板默认改为「类型_时间戳_分辨率_时长秒」，即文件名带视频/图片时长而不带随机种子；`{seed}` 作为可选占位符仍保留，模板本身可在设置中自由定制。
- 自动更新识别的 Release 资产文件名放宽为多个前缀（`jeekvision-`、`jv-update-`、`jeekvision_update-`、`update-` 等及下划线变体），不再只认 `jeekvision-`；多个候选时优先历史标准的 `jeekvision-` 包。更新包文件名加 `-update` 后缀（`JeekVision-H3-Tela-v0.1.5-windows-x86_64-update.zip`），仍以 `jeekvision-` 开头，旧版也能识别。纯净源码包以 `Source-` 开头，不会被误认为更新包。注意已发布版本仍用各自内嵌的旧规则，新前缀只对升级到本版之后的用户生效。

**问题修复**

- 修复手输分辨率出片被改回默认值的问题：自定义宽高完整生效，不再自动回落到预设尺寸。
- 修复多分镜从第 2 镜起参考图 / 视频不生效的问题：每一镜都能独立指定参考图片、视频、音频与首尾帧。
- 修复参考生图 / 生视频的人物不像（只像衣服、发型被换）问题：改回官方默认的人物特征锁定写法，面部、发型与服装完整保留。
- 修复把 ComfyUI 模型目录设为附加目录后 VAE / LoRA / 文本编码器 / ControlNet 等找不到的问题：所有模型目录穿透识别，多个视频 VAE 自动聚合，前端可选即可正常生成。
- 修复 RefMod 制作失败却误报「中文路径 / 名称重复 / 磁盘满」的问题：按可用显存自动计算预算，错误信息改为引擎真实原因；同时修复缩略图一直不生成的问题，改用引擎自带组件生成无黑边四宫格预览。
- 加速 LoRA 与采样参数不匹配由硬拦截改为黄条提示后，6 步 LoRA 手动填 4 步等场景也可自行继续生成；并明确采样优先级为「自定义 Sigma > 手动步数 > DWD > 自动步数」，修复填 6 步 + 6 步 Sigma 却按 25 步跑的问题。
- 修复模型下载进度条走完回落到 1/3 的问题，完成后正确停在 100%。
- 修复切换主模型后精度门禁停留在旧模型状态的问题：精度选项随模型刷新，已选值保留、仅在禁用时回到自动。
- 修复新建工作流后 LoRA 行仍显示旧值、清空强度变成 0 的问题：新建时刷新列表，强度清空后保持 1.0。
- 修复工作流「重命名」只改内存不落盘、形同「另存」的问题：新增后端重命名接口，真正修改 `.jv` 文件名与内部标题。
- 修复素材库大图偏左上、比例错位，以及图片 / 视频全屏有黑边的问题：修正样式覆盖优先级，全屏改为按原始比例铺满。
- 修复视频生成被图像 6 步或超分残留参数误拦的问题：各页提交时显式携带任务类型，杜绝跨页参数串扰。
- 主窗口关闭增加误关兜底：页面有过交互后点关闭会先确认（浏览器机制限制，未产生交互时无法拦截）；另保留一个隐藏的退出按钮备用。
- 修复低版本 Edge 打开窗口异常的问题：启动时优先选择版本较新的浏览器，版本过低时给出明确提示。
- 修复引擎版本卡「当前版本」显示成开发适配版的问题：改为显示本机实测版本，另起一行标注适配版本。
- 修复运行日志泄露 LLM 配置的问题：日志参数快照自动过滤所有 `llm_*` 字段，API 地址、模型名与系统提示词不再写入日志。
- 修复超分页「打开目录」指向空目录、超分成品被误允许「复用参数」的问题：去掉误导按钮，超分成品禁用复用。
- 修复更新检查失败时仍提示去设置里填「GitHub 加速前缀」的问题（该入口已移除），文案同步更正。

**体验优化**

- 悬浮工具条新增随机种子编辑器：点阵数码管显示，支持 ± 微调、随机、悬停查看完整种子，并可折叠成圆拖动位置。
- 设置页更新日志改为「摘要 + 完整弹窗」形式，支持中英分版，不再满屏纯文本。
- 采样器选项说明从 4 项补全到 11 项，悬停即可看到每个采样器的用途。
- RefMod 新增重命名与删除管理，默认名带时分秒，缩略图改为无黑边四宫格。
- 首尾帧素材格样式与参考生视频素材格统一，深色主题配色修正。
- 全局提示文案治理：批量替换 236 条「点击或输入以调整该选项」的无效 tooltip，改为各控件真实说明。
- 引擎随版本升级持续适配（0.5.22 → 0.5.24 → 0.5.25），新参数自动识别、旧版本照常可用。
- 「其他玩法」新增六个并列入口：人物替换 / 动作迁移 / 视频编辑 / 视频续写 / 视频配音 / 面部修复。这六种玩法已列入计划，目前仍在开发中，前端界面尚未设计与测试完成，因此通过门禁卡片保护，待后续版本优化完成后开放。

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

### v0.2.0 (2027-01-01)

**New features**

- **Beginner mode**: a single-page video workbench and the default landing page. Pick a type (text to video / first-last frame / reference to video) → auto-configured models → prompt → basic settings, with a large stage on the right for live preview and the finished video; prompts and media are kept separately for each of the three types, so switching never loses work.
  - Auto model configuration: picks a default tier from your GPU memory (16GB or more: quality first; under 16GB: speed first), pairs the base model with a matching text encoder tier, and selects the acceleration LoRA and step count automatically. Switch to Manual to pick the main model / text encoder / LoRA individually. When a required model is missing (main model, text encoder, LoRA, video VAE, audio VAE) a dialog lists them and pre-checks them in Model management.
  - Basic settings: duration 3 / 5 / 8 / 10 / 15 s, aspect 16:9 / 9:16 / 1:1 / 4:3 / 3:4, quality 0.5 / 0.8 / 1.0 / 1.5 MP, CFG and steps in auto or manual mode, smart segmentation or single pass with a live segment timeline.
  - Three audio modes: sound video, ambient sound only (default: in-frame ambience and effects, no dialogue and no music; writing `<d>[Chinese] line</d>` in the prompt still speaks), and silent video.
  - Prompts and media: `@` shortcut references, plain-text copy/cut, six-section and simple templates, three examples that follow the selected type, a dedicated negative prompt dialog; the media library (12 images · 3 videos · 3 audio) supports click-to-upload on empty cells, single-click replace, double-click enlarge, drag to reorder and "inject referenced media only".
  - Stage: live engine preview during generation, then automatic playback with download / fullscreen / open library buttons; each of the three types keeps its own result and close button; failures show an error card with retry.
  - Compact history rail: a vertical history list on the right with thumbnail, date, watch icon + elapsed time and type icon + duration per entry, plus a shortcut to the asset library at the bottom.
- **Video continuation** (in Other modes): upload an existing video and continue forward or backward, with 22 / 39 / 56 reference-frame presets and a toggle for whether those frames count toward the total length; the continuation length and frame count stay in sync on the 17k+5 grid. The three-column layout shows source video, transition bridge and result, and clicking the bridge switches direction. Prompts support `@` references, AI prompt enhancement, templates and negative prompts; Latent (`.safetensors`) files can be uploaded for continuation. The bottom bar offers help, progress and run log, with start / stop generation.
- **VAE selection and pre-flight guard in Pro Mode**: the video generation page adds a "VAE model" button to choose the video VAE and audio VAE (auto by default); generation is blocked when a required VAE is missing or the selected file is gone, with a direct link to Model management.
- **LoRA gating**: supports the engine 0.6.3 `--lora :sigma=lo..hi` / `:blocks=spec` options, with strength range and block selection fields in the LoRA card.
- **Video playback preference**: global settings add single / loop × sound / muted playback preferences that apply immediately and persist; playback volume defaults to 100%.
- **First-use guides for other modes**: entering face/person swap, motion transfer, avatar or video continuation shows a guide (reference-image description tips, media roles, example prompts and one-click copy) that can be reopened any time from "📖 Help".

**Feature changes and experience improvements**

- Upgraded to tela 0.6.3; the RTX 20-series (sm75) engine provides a dedicated build compiled from official tela 0.6.3 / CUDA 13.4, is renamed "RTX 20-series engine (sm75)", and now downloads from a cloud drive page, with buttons to open the page, copy the link and open the manual install folder.
- AI prompt rewriting now rewrites only the `detailed_description` section while the other five sections stay as the local standard six-section prompt, so leaked reasoning, truncated text or malformed output can no longer break the prompt; invalid output falls back to the local prompt. The prompt preview shows a waiting animation during rewriting and refreshes automatically, with the AI-written section highlighted in purple and a new "↩️ Restore default" action. Clicking generate during a rewrite only tells you to wait — it does not queue or auto-submit; turning AI Rewrite off cancels the rewrite immediately and restores the default prompt.
- Face/person swap, motion transfer and avatar pages are redesigned: the bottom bar is now "Help · progress bar · run log" and the generate button switches to "Stop" while running; prompt boxes support `@` shortcuts and plain-text copy/cut.
- Side panel (all pages except Beginner mode) redesigned: "Last output" now shows created time, elapsed time, video length and file name; each history entry has three lines — file name, date, and type icon + video length + watch icon + elapsed time (images use icon + img + watch + elapsed time); the Image generation page lists images only.
- Added a light/dark quick toggle button at the top-right of the main window.
- First-run flow: the main UI no longer opens before environment setup is done; you go through language selection → missing/existing engine notice → Environment management, and only reach Beginner mode after all checks pass.
- Python path is validated and corrected on startup; portable builds always use the bundled Python, while a source install tries the configured Python and system Python first and only downloads a portable Python as the last resort.
- Continuation controls on the video generation page are grouped into a separate "Continuation" card; per-page scroll position is remembered for the current run; slider drags no longer pop up tooltips.
- Notice dialogs on the upscale and image pages now cover only the content area instead of the whole window, leaving the sidebar and top bar usable.
- Video thumbnails: non-mp4 videos such as `mov` / `webm` now get a first-frame thumbnail too.
- All added and changed UI text and tooltips are fully bilingual, with light and dark themes adapted in step.

**Bug fixes**

- Fixed Beginner mode linear preview being rejected by the engine because of an appended frame-rate suffix, which made generation fail immediately.
- Fixed real engine error messages being masked when a task failed.
- Fixed video continuation keeping 16:9 for original aspect, and continuation progress, log and result never updating.
- Fixed the unpruned base model also showing as installed after installing the pruned version.
- Fixed the Ideogram base model not appearing in the image page dropdown; the text encoder now switches to the matching 8B group.

### v0.1.8 (2026-12-29)

**New features**

- **Separate sampling and decoding (save Latent first, decode in a clean process)**: prevents decode-stage memory shortages from failing an entire long or high-resolution generation. Video generation, face/person swap and motion transfer use it by default on tela 0.6.1 and newer: sampling runs first and writes the Latent file directly beside the finished video, then the sampling process exits and fully releases VRAM and host RAM; a fresh, dedicated process handles pure decoding, so memory used by sampling never stacks onto decoding. If decoding is interrupted, the Latent file remains and can be decoded again without re-running sampling. Includes "Save Latent" three modes (Off / Save both / Latent only) and the "Latent file decode" panel for batch decoding multiple files with live status; Latent files stay beside finished videos so cache cleaning will not delete them.
- **Motion transfer** mode is now available: the reference image defines the character, background and lighting while the motion video provides exact movement, expression, camera work and timing, with the original audio reused 1:1. Includes a 5-second test clip, original aspect / quality presets, appearance recognition, AI prompt completion and source/result comparison.
- **Avatar** mode is now available: audio drives lip sync and expressions for a still portrait, the reference image locks identity and framing, and the original audio is reused 1:1. Supports a 5-second test clip and full audio, defaults to 736P, and aligns frames and audio to the engine's frame grid.
- **AI prompt rewriting** for face/person swap and motion transfer: a vision-capable model reads all character reference images and writes a six-section English prompt, with a one-click retry; manually written prompts are always preserved.
- All models and all LoRAs are freely selectable: video generation, face/person swap and motion transfer accept every non-image model and list all installed LoRAs; Model management adds "+ Add LoRA source" so you can register custom LoRAs from ModelScope / Hugging Face and download them directly.
- Advanced engine options expanded: latent continuation, prefix noise augmentation, GPU usage limit, QKV chunking, codec preloading, strict fast path and request saving appear automatically according to the detected engine; the model catalog adds unpruned base models and the Realism Slider LoRA with improved ordering of similar models.
- Appearance theme and per-mode colors: global settings add Light / Dark and "Per mode / Ocean / Sunset" palettes with persistent choice; face/person swap, motion transfer, avatar and other modes each use their own accent color.
- Drag-and-drop upload across the app and one-click media clearing: 14 upload areas accept local files directly, equivalent to browse; "Clear images" on the image page and "Clear media" on the video page remove the selected media and its thumbnail cache after confirmation, leaving finished outputs untouched.
- VRAM / RAM budget sliders with tick labels: Off / Auto / Custom with minimum, maximum and auto-recommended ticks; the default leaves the decision to the engine.
- Engine run mode: choose "Single render" (default) or "Resident service" in global settings; the resident service warms up and queues consecutive jobs, releasing resources when idle.
- One-click prompt copy in result details: the prompt row in the result detail view now has a copy button.

**Feature changes and experience improvements**

- Upgraded to tela 0.6.1: both the mainstream CUDA 13.4 build and the RTX 20-series sm_75 build are updated; the update page prompts an upgrade when the local engine is older than 0.6.1.
- First-frame hints are tailored per mode: "Optional" with a note about avoiding failed character replacement for face/person swap and motion transfer, and "Recommended" with a note about stronger character consistency for avatar.
- Increased spacing between the three toggles above the video prompt area so each label clearly belongs to its switch.
- Added percentage and elapsed time to the swap progress bar, and large-image preview when clicking thumbnails in the floating "All images" panel.
- Added type filters and media counts to the asset library, collapsed batch delete into an icon button, and streamlined the history view.
- Simplified the image-page media library hint to "Images only · drop files here"; enlarged and centered the "In development" placeholder card with only the development notice.
- Result playback starts muted under browser autoplay rules and tries to restore the original audio; no video player is shown when only the Latent is saved.
- All added and modified UI text has matching Chinese and English entries, with both light and dark themes updated in step.
- Version comparison for update checks now supports two- and three-part version numbers, SemVer-aware pre-release ordering (beta.1 < beta.2 < rc.1), and always ranks a final release above a pre-release with the same version number.

**Bug fixes**

- Fixed face/person swap prompts mapping the wrong person left/right and results reverting to the original person: bidirectional mapping descriptions and concrete appearance anchoring are now supported.
- Fixed swap elapsed time disagreeing with the run window, the source preview being trimmed after switching duration, and looped dual playback re-muting the result.
- Fixed unfinished modes still showing workspace controls: video editing, video continuation, video dubbing and face fix now show only an "In development" placeholder card and hide the floating generate bar.
- Fixed generation aborted by the host RAM pre-check near the end of decoding: the engine reservation is lowered and retried automatically when memory is tight.
- Fixed a startup error when upgrading from an older build left the process cleanup script missing: the self-update whitelist now includes companion tool scripts, startup tolerates missing script paths, and bootstrap frees the port as a fallback.
- Fixed stale language-pack caching that prevented language switches or updated text from taking effect.

### v0.1.7 (2026-12-25)

**New features**

- New "Face/person swap" page: a redrawn standalone workspace built from scratch around the Viggle-Remake six-section pipeline, with a feature set independent of video generation:
  - Dedicated setup and reset: auto / manual model configuration (recommends INT8 / INT4 model sets from VRAM and RAM and links to model management when models are missing) and one-click page reset; automatic Plato Key injection applies only to 2B / 4B text encoders, and Remake isolates video-page-only parameters and `ref_cache` so a 2B Plato Key cannot interfere with a 32B text encoder.
  - Source / result comparison: synced dual players, duration-aligned comparison, a 5-second test clip (tail padded to the 17k+5 frame grid and trimmed back to the exact frame count), and automatic reuse of the original audio track (`--audio forced`).
  - Original aspect and quality presets: output is derived from the source aspect ratio and strictly aligned up to multiples of 32 (e.g. 1280×720 → 1280×736), with `run_meta.out_size` authoritative in logs and the dedicated generation window; that window shows resolution and step counts from the real swap task metadata.
  - Appearance recognition and subject anchoring: with the appearance-recognition API enabled, the reference character and the original subject are described automatically and injected into six-section `<Subject 1/2>` definitions, enabling gender-neutral wording and one-to-one multi-person mapping (e.g. "the person in Picture 1 replaces the one on the left, Picture 2 replaces the one in blue"). Vision models fall back automatically within the same provider and local endpoints retry automatically; API settings are shared with prompt enhancement and support an on/off switch, connection testing and local Ollama / llama.cpp vision models.
  - Six-section prompt completion and preview, an independent output naming template (including `{seed}` and other placeholders), and immediate addition of finished swaps to the gallery and asset library.
- Common media & common prompts: configure common media once and every video clip reuses it automatically, taking the leading indices of each media type and shown as orange locked cells editable only in the common area. Common prompts appear as a whole read-only card with a "Go edit" link; six-section tags are merged by section name (common first, clip second). The common prompt area supports `@` reference menus, case/space-tolerant `<Picture N>` thumbnail cards, and a simple format template; common media and frame pins switch via a two-way confirmation dialog.
- Expanded media capacity & reference-only injection: image slots 9→27, video and audio slots 3→16; slots beyond the main grid live in three independent add-on panels (image / video / audio, 12 slots each, open at the same time). Frame pins can now be combined with reference video/audio and reused across prompt tags. The "Inject referenced media only" switch sends only media actually referenced in the prompt and renumbers tags, while common media is always preserved.
- Undo / redo for prompt editors: the clip prompt and common prompt rich-text editors each keep an independent history (up to 60 entries, consecutive typing coalesced), available via header buttons and Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z.
- Restart / Close app in global settings: inline confirmation triggers a restart with exit code 43 so the supervisor relaunches the worker and opens a new window without applying updates, or exit code 0 to end the program and close only this app's window; requests are rejected with 409 while generation is running.
- What-you-see-is-what-you-get long-video segmentation: in smart mode the segment count is predicted entirely from duration and VRAM, the timeline reads the authoritative backend preview prediction, and generation uses the exact same count. The segment frame count control is hidden in smart/off modes and available only in manual mode; hand-written `||` is ignored. Automatic orchestration splits the prompt along the original timeline into progressive beats with `--window-rope global`, preserving every verbatim line of dialogue once and avoiding repeated plot.
- Memory spill directory defaults to `cache/spill` inside the program folder, with old empty settings migrated automatically; Settings offers one-click "Default" and `X:/tela-spill` shortcuts for each detected drive.
- Permanent ignore for pre-run self-check warnings: dismissible yellow/blue warnings gain a "Never show again" button; red blockers cannot be ignored, and once all warnings are ignored generation proceeds directly.
- Model management and download upgrades: a one-click "Rescan" button refreshes all directories, the catalog, jump chips and main selectors; the catalog now covers 57 official tela 0.5.26 models, with SHA-256-verified ModelScope mirrors preferred and HF as fallback. Added Qwen3-VL-2B text encoder and automatic detection/selection of Plato Keys calibration models (default "Auto", 2B always last in the encoder list, calibration field beside it), NVFP4-AWQ encoder recognition and detection of manually renamed local files. Downloads pause immediately and cache scans exclude active downloads.
- LoRA and text encoder organization: image style LoRAs stack up to 8 rows with independent strengths; video primary LoRA lists acceleration LoRAs only, with style LoRAs in a separate stack; text encoders are filtered by base architecture (32B for H3-Image/video, 8B for Ideogram); expanded detection of distillation acceleration LoRAs so H3-Image base models cannot be paired with them.
- Persistent media library order: drag order is saved to `outputs/uploads/.media_order.json` by file name, so it travels with the project and survives machine changes.
- Single-package updates from clean source archives: the updater recognizes and prefers `Source-` assets, compares pre-release versions, strips a single top-level folder, installs only whitelisted program files and excludes personal configuration. From v0.1.8 onward a clean source archive plus the update manifest is enough.
- Random seed placeholders and output name template: a concrete seed is rolled before rendering and written back to the request and run metadata, so `--seed`, logs and `{seed}` always agree; `{种子}`, `{随机种子}` and full-width `｛seed｝` are supported, as is the template on the face/person swap page. Default names include duration, `{size}` renders as `<MP>MP_WxH`, and image results drop the duration placeholder automatically.
- tela 0.5.26 adaptation and new defaults: both the mainstream cu134 and RTX 20-series sm75 builds ship tela 0.5.26; capability detection matches the new CLI syntax, warmup is the default segment blend, neural sampling preview is the default (auto-falling back to linear with a download hint when TAEH3 is missing), and video pages add a preview refresh FPS throttle. Removed the no-op text encoder precision toggle and SwiGLU auto option; VRAM/RAM budgets remain unset by default and are injected only when you enter explicit values. Mode-specific models now show a friendly warning and can still be tried instead of being hard-blocked.
- Floating toolbar shortcuts "Free model & cache" and "Smart boost" execute directly; a "Run window" entry reopens a closed generation window and reattaches to the running task with progress restored.
- Richer run logs: best HUD line selection per frame, per-step sampling milestones instead of collapsing all steps into one, version / device / model / parameter header at task start, and explicit Chinese "text encoding" phase labels.
- Full-site English adaptation: completed dynamic labels, model directory names, hints and technical descriptions, and protected contenteditable prompt areas from language-switch rewrites.

**Bug fixes**

- Fixed engine-internal windowing not being reported on clips over 10 seconds: HUD `step 1/total` detection now reports the actual segment count and steps per segment and updates run metadata.
- Fixed completion stuck at 97% / "running" after a task finished: trailing SSE lines no longer overwrite the completed state, and the decode phase finalizes correctly even when its log has no step lines.
- Fixed portable builds crashing on startup (`No module named 'opentelemetry.logs'`): packaging exclusions no longer delete third-party dependency directories, with key-dependency checks and in-package Python import verification added.
- Fixed "one-click dependency repair" downloading a 553MB CUDA 12 package by mistake: CUDA 13/12 dual-version detection now treats engine-bundled DLLs as ready.
- Fixed int8 configurations on 8GB cards being falsely blocked by a "commit memory tight" error: downgraded to a non-blocking info note; removed `--ram-budget` auto-injection and coarse host-RAM disk warnings after controlled benchmarks showed negative impact or inaccurate estimates.
- Fixed download progress bars falling back to 1/3 at completion, slow pause response, and cache scans counting in-progress downloads as leftovers.
- Fixed incomplete model list recognition: normalized identity matching handles local files with different version/resolution suffixes; extra model directories now work end to end with authoritative directory order, all-category hardlink bridging and recomputed readiness flags.
- Fixed environment management becoming unclosable after first-run setup and bundled-engine builds getting stuck on the engine download step.
- Fixed stray `TELA_MODELS` / `HF_HOME` environment variables interfering with model and cache roots: all model, cache and spill paths are now locked to the program folder and configured extra directories.
- Fixed manual cancellation being reported as a render failure: logs and task status now mark it as cancelled.

**Experience improvements**

- Renamed "storyboard" UI labels to "video clips" (the `[Shot N]` prompt concept is unchanged) and grouped segmentation controls under the video duration card; expanded sampler option descriptions from 4 to 11.
- Full changelog dialog now offers a summary plus full bilingual text with lightweight Markdown rendering and nested scrolling; clarified RefMod usage guidance and replaced generic tooltips with real per-control descriptions.

### v0.1.5 (2026-12-19)

- Adapted to tela 0.5.24 new capabilities: Spectral coarse-to-fine tracing (exclusive mode, auto-avoids conflicting options), LiteCa/reuse+taylor step caches, NVENC H264 hardware video encoding, Latent two-stage upscaling (SelfLift: sample low-res → lift latents → refine at target res during video generation, with low-res ratio / explicit stage-1 & stage-2 sizes / S1+S2 step split, plus TaoMate refine and single lift), Ideogram 4.6 T2I and masked image editing.
- Model manager now includes all official models up to 0.5.24 (full Ideogram 4.6 set, TaoMate-RefVSR, Plato Key), with matching support on every relevant page; added a "Plato Key" group.
- Dependencies moved to `runtime/`, with automatic migration on upgrade from older versions; the engine folder now holds only official files.
- The environment info card now lays out each environment as a title row plus an info row, with separators between environments and equal-width icons for aligned text; its first card is titled "JeekVision frontend version" and shows the repository name with the version; RAM is merged into the CPU row; the first-run welcome dialog shows only the Python version and type; the asset library "Delete selected" button gets its proper Chinese label, and toolbar buttons, the dropdown, and the engine card's auxiliary buttons all use the H1 (28px) height.
- Mismatches between acceleration LoRAs and sampling parameters (steps / sampler / custom Sigma / CFG) no longer block generation; they are shown as pre-run warnings you can accept or ignore. Genuine errors such as incompatible model precision or missing files are still blocked.
- Added "frame pins": a capsule toggle above the prompt opens an anchor panel whose single-row toolbar keeps a slider, seconds and frame inputs in sync (live 📍seconds / frame readout). Click "Insert frame" to create a "📌seconds/frame [thumbnail]<Picture N>" card and pick a candidate image in it, pinning that reference to an exact output frame. Pinned images move to the front of the material grid and are locked from prompt references; prompt cards that referenced such an image turn into a purple "Replace material" tag and the remaining picture indices are renumbered. Double-click a card to swap its image, or click × to unpin — images stay in place instead of jumping back. The help button sits next to the toggle, and prompt reference cards no longer show the @ shortcut, only the thumbnail and <Picture N>. Single-pass image-only reference generation only, with built-in help, `none` placeholders, range and first/last-frame collision checks.
- The RTX 20-series (sm_75) compatible engine now uses the Xiantu community build `xiantuhenlan/Xiantu-Tela-RTX20` (based on official tela v0.5.25 / CUDA 13.4, driver R580+ required), replacing the old 0.4.27 build; the download link is pinned to the v0.5.25 tag instead of tracking latest, and repository links and notes on the environment and update pages are updated accordingly. Because the new engine has the full 0.5.x feature set, capability gating now follows detection results instead of disabling new parameters for all 20-series setups. Added an update-archive build script that includes only whitelisted files for one-click self-update from older versions.
- The default output name template is now `type_timestamp_resolution_duration`, so file names carry the media duration instead of a random seed; `{seed}` remains available as an optional placeholder and the template stays fully customizable in Settings.
- Release assets accepted as update packages now match several filename prefixes (`jeekvision-`, `jv-update-`, `jeekvision_update-`, `update-` and underscore variants) instead of only `jeekvision-`; when several match, the historical `jeekvision-` package wins. The update archive gains an `-update` suffix (`JeekVision-H3-Tela-v0.1.5-windows-x86_64-update.zip`) while still starting with `jeekvision-`, so older builds recognize it too. Clean source packages start with `Source-` and are never mistaken for updates. Already-released builds keep their own embedded rules, so the new prefixes apply only to users who upgrade to this version or later.

**Bug fixes**

- Fixed custom resolutions being silently reset to a preset size — manually entered width and height are now fully respected.
- Fixed references being ignored from the second shot onward in storyboard mode — every shot now accepts its own reference image, video, audio and first/last frames.
- Fixed reference-based generation producing subjects that looked unlike the reference (only clothes matched, hairstyle changed) — restored the official default identity-locking wording so face, hairstyle and outfit are fully preserved.
- Fixed VAE / LoRA / text encoder / ControlNet not being found when a ComfyUI model folder was added as an extra directory — all model directories are now traversed, multiple video VAEs are bridged automatically, and anything selectable in the UI generates correctly.
- Fixed RefMod creation failures misleadingly reporting "Chinese path / duplicate name / disk full" — VRAM budget is now computed from available memory and errors show the engine's real reason; also fixed thumbnails never generating by using the engine's bundled tools to produce borderless four-panel previews.
- After mismatches between acceleration LoRAs and sampling parameters were downgraded from hard blocks to warnings, cases such as a 6-step LoRA with a manual 4 steps can now run if you choose to continue. Sampling precedence is now clarified as "custom Sigma > manual steps > DWD > auto steps", fixing 6 steps + 6-step Sigma actually running at 25 steps.
- Fixed the model download progress bar dropping back to 1/3 after finishing — it now stops correctly at 100%.
- Fixed the precision gate staying on the old model's state after switching the main model — precision options now refresh with the model, keeping the current selection and falling back to auto only when disabled.
- Fixed LoRA rows showing stale values and cleared strength becoming 0 after creating a new workflow — the LoRA list refreshes and cleared strength stays at 1.0.
- Fixed workflow "Rename" only changing in-memory state (behaving like "Save as") — added a backend rename endpoint that actually renames the `.jv` file and its internal title.
- Fixed asset library thumbnails being offset/cropped and black bars in fullscreen image and video viewing — corrected style override priority and switched fullscreen to aspect-ratio-preserving fill.
- Fixed video generation being wrongly blocked by leftover image 6-step or upscaling parameters — each page now submits its task type explicitly, preventing cross-page parameter bleed.
- Added an accidental-close safeguard for the main window: after any interaction, clicking close asks for confirmation first (browser restrictions prevent this before any interaction); a hidden exit button remains as a fallback.
- Fixed abnormal window behavior on older Edge versions — startup now prefers a newer browser and shows a clear notice when the version is too old.
- Fixed the engine version card displaying the dev-adaptation version as "current" — it now shows the version actually detected on this machine, with the adapted version on a separate line.
- Fixed run logs leaking LLM configuration — all `llm_*` fields are filtered from parameter snapshots, so API URLs, model names and system prompts are no longer written to logs.
- Fixed the upscale page's "Open folder" pointing to an empty directory and upscale results being wrongly allowed to "reuse parameters" — removed the misleading button and disabled reuse for upscale results.
- Fixed the updater still telling users to fill in a removed "GitHub acceleration prefix" when checks fail; the wording is now corrected.

**Experience improvements**

- Added a random seed editor to the floating toolbar: seven-segment style display, +/- fine-tuning, randomize, hover to see the full seed, and a collapsible bubble that can be dragged around.
- The changelog in Settings is now a "summary + full dialog" view with separate Chinese and English sections, instead of a wall of plain text.
- Expanded sampler option descriptions from 4 to 11, so hovering shows what each sampler does.
- Added rename and delete management for RefMods, default names now include a timestamp, and thumbnails use borderless four-panel previews.
- Unified the first/last-frame slots with the reference-video slots and corrected dark-theme colors.
- Global tooltip cleanup: replaced 236 generic "click or type to adjust this option" hints with real per-control descriptions.
- Continuous engine adaptation across upgrades (0.5.22 → 0.5.24 → 0.5.25), with new parameters auto-detected and older versions still working.
- Added six parallel entries under "More modes": face swap / motion transfer / video editing / video continuation / video dubbing / face fix. These six modes are planned and still under development — the front-end interfaces have not been designed and tested yet — so they are protected by a gate card and will open in a later release once polished.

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
