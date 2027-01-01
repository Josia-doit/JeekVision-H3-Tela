# -*- coding: utf-8 -*-
"""生成管线请求模型：图像 / 视频 / 换人 / 超分 / 预览 / Latent 解码 / 对齐预览。"""
from typing import Any

from pydantic import BaseModel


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
    source_page: str = ""  # 运行日志来源页面标记（如 image），仅用于日志与诊断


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
    source_page: str = ""  # 运行日志来源页面标记（newbie/t2v|fl2v|ref2v、pro/video、special/extend…）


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
    source_page: str = ""  # 运行日志来源页面标记（special/swap|remake|avatar、pro/swap）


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
    source_page: str = ""  # 运行日志来源页面标记（upscale / upscale/batch）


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
    source_page: str = "upscale/batch"  # 运行日志来源页面标记


class PreviewCmdReq(BaseModel):
    task: str = "video"  # video | swap | image | upscale
    mode: str = "pro"  # beginner | pro
    fresh: bool = False  # True for final pre-flight check right before launch
    params: dict[str, Any] = {}


class SwapAlignPreviewReq(BaseModel):
    guide_video: str = ""
    out_name: str = ""


class LatentDecodeApiReq(BaseModel):
    latents: list[str] = []     # outputs/videos 下的 Latent 文件名（或相对名）
    out_name: str = ""          # 可选：自定义成品文件名（仅单段时生效；多段用各段文件名）
    crf: int | None = None      # 可选：--crf 0..51
    pix_fmt: str = ""           # 可选：yuv420p | yuv444p
    video_codec: str = ""       # 可选：libx264 | h264_nvenc | auto
    video_preset: str = ""      # 可选：--video-preset
    overlap: str = ""           # 可选：auto | N（仅多段拼接时由用户显式指定）
    vae_video_dec_quant: str = ""  # 可选：--quant vae-video-dec=<int8|int8:bf16|int4|fp16>
    source_page: str = "latent_decode"  # 运行日志来源页面标记
