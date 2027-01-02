# -*- coding: utf-8 -*-
"""L0-L3 生成请求参数公共校验：ckpt/lora/text-encoder/尺寸/步数/pins/knots 等字段合法性判定。

图像 / 视频 / 换人三套 compile 共用的冲突登记入口。"""
from __future__ import annotations

from typing import Any

from jeekvision.core.conflicts import _add_conflict
from jeekvision.core.engine import tela_version_at_least
from jeekvision.core.loraopts import (
    PIKA_6STEP_KNOTS,
    infer_ckpt_precision,
    infer_ckpt_role,
    infer_lora_family,
    infer_lora_role,
    is_distill_accel_lora,
    validate_knots_csv,
)
from jeekvision.core.modelscan import _scan_all_model_dirs
from jeekvision.core.vram import sm75_active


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
            message=f"当前显卡架构 sm_{gpu_cc} 不受官方 Tela 支持（需 RTX 30/40/50 系 sm_86+）。在环境管理 → 下载引擎中切换「20 系显卡引擎（sm75）」可支持 20 系。",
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

    special_lora = ""
    if task_kind in ("video", "swap", "image"):
        if lora_fam in ("codecopsd", "dwd"):
            special_lora = effective_lora
        elif infer_lora_family(lora2_file) in ("codecopsd", "dwd"):
            special_lora = lora2_file
    if special_lora:
        fix_p = {"lora": "auto"} if lora_fam in ("codecopsd", "dwd") else {"lora2": "none"}
        _add_conflict(
            conflicts,
            cid="special_adapter_as_main_lora",
            layer="L3",
            severity="error",
            hard=True,
            message=f"`{special_lora}` 是专用适配器（CodecOPSD / DWD），引擎要求 `:fold` 与 INT8/BF16 底座，挂在 LoRA 槽位会直接报错；请使用「DWD 适配器」开关，或点击一键修复切回自动。",
            fix_label="LoRA 切回自动",
            fix_patch=fix_p,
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
