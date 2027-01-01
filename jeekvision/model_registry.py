# -*- coding: utf-8 -*-
"""Model registry, safetensors compatibility inspector, and bundle resolver for JeekVision v0.2.0."""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
import struct
from typing import Any

# Complete verified model catalog with ModelScope priority + HF-Mirror fallback.
# Core base stack (4 files, ~31.1 GB): video_vae_int8_convrot bundles full FP16/F32 encoder weights,
# so video_vae_fp16 (4.8 GB) is optional as of tela v0.4.6+/v0.4.21.
MODEL_CATALOG: list[dict[str, Any]] = [
    # ===== 文本编码器 =====
    {
        "id": "qwen3vl_int8",
        "name": "Qwen3-VL 32B 文本编码器（INT8）",
        "category": "text_encoders",
        "filename": "qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 27.14,
        "group": "core",
        "badge": "必装",
        "desc": "读提示词和参考图都靠它。INT8 质量与速度均衡；显存紧张可选 INT4 或 NVFP4。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
    },
    {
        "id": "qwen3vl_int4",
        "name": "Qwen3-VL 32B 文本编码器（INT4 W4A8 · 轻量）",
        "category": "text_encoders",
        "filename": "qwen3vl_32b_minimax_h3_int4.safetensors",
        "alt_filenames": [],
        "size_gb": 14.73,
        "group": "core",
        "badge": "轻量省空间",
        "desc": "官方四比特编码器，体积约为 INT8 的一半，30/40/50 系显卡通用。空间紧张时优先选它。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/MiniMax-H3-INT4",
        "hf_path": "text_encoders/qwen3vl_32b_minimax_h3_int4.safetensors",
    },
    {
        "id": "qwen3vl_nvfp4_awq",
        "name": "Qwen3-VL 32B 文本编码器（NVFP4 AWQ · 高速）",
        "category": "text_encoders",
        "filename": "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
        "alt_filenames": ["qwen3vl_32b_minimax_h3_nvfp4.safetensors"],
        "size_gb": 15.69,
        "group": "core",
        "badge": "高速",
        "desc": "走 FP4 通道的编码器，50 系显卡上速度更快；较新引擎也放开了 30/40 系使用。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
    },
    {
        "id": "qwen3vl_32b_bf16",
        "name": "Qwen3-VL 32B 文本编码器（BF16 满血）",
        "name_en": "Qwen3-VL 32B Text Encoder (BF16 full precision)",
        "category": "text_encoders",
        "filename": "qwen3vl_32b_minimax_h3_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 65.0,
        "group": "core",
        "badge": "满血·大显存",
        "badge_en": "Full precision",
        "desc": "官方 32B 文本编码器 BF16 未量化版本，画质上限最高，体积约 65 GB，需大显存或充足主机内存。手动下载放到文本编码器目录后会自动识别为已安装。",
        "desc_en": "Official unquantized BF16 32B text encoder (~65 GB) for maximum quality; requires large VRAM or ample host RAM.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "text_encoders/qwen3vl_32b_minimax_h3_bf16.safetensors",
    },
    {
        "id": "qwen3vl_2b_instruct",
        "name": "Qwen3-VL 2B 文本编码器（低显存·需配 Plato Key）",
        "name_en": "Qwen3-VL 2B Text Encoder (low VRAM, requires Plato Key)",
        "category": "text_encoders",
        "filename": "qwen3vl_2b_instruct.safetensors",
        "alt_filenames": [],
        "size_gb": 3.63,
        "group": "plato_small",
        "badge": "3GB 极限低显存",
        "badge_en": "3GB ultra-low VRAM",
        "desc": "官方 Qwen3-VL-2B-Instruct（约 3.63 GB），代替 25~27 GB 的 32B 文本编码器。隐藏维不是 5120，必须与 Plato Key（qwen3vl_2b_to_h3_32b_ridge.safetensors）搭配使用，否则引擎会直接拒绝。魔搭源文件名为 model.safetensors，手动下载后保存为 qwen3vl_2b_instruct.safetensors 再扫描即可识别。",
        "desc_en": "Official Qwen3-VL-2B-Instruct (~3.63 GB) replacing the 25~27 GB 32B encoder. Must be paired with qwen3vl_2b_to_h3_32b_ridge.safetensors (Plato Key). The ModelScope file is named model.safetensors; save it as qwen3vl_2b_instruct.safetensors before rescanning.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "Qwen/Qwen3-VL-2B-Instruct",
        "hf_path": "model.safetensors",
    },


    # ===== 主模型 · BF16 满血（未量化，画质上限最高） =====
    {
        "id": "dit_ref2va_bf16",
        "name": "Ref2VA 主模型（BF16 满血·剪枝）",
        "category": "diffusion_models",
        "filename": "minimax_h3_ref2va_pruned_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 40.23,
        "group": "dit_bf16",
        "role": "ref2va",
        "precision": "bf16",
        "badge": "满血·大显存",
        "desc": "BF16 原始精度、只做结构剪枝，画质上限最高。40GB，需大显存或分块流式运行。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "diffusion_models/minimax_h3_ref2va_pruned_bf16.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "diffusion_models/minimax_h3_ref2va_pruned_bf16.safetensors",
    },
    {
        "id": "dit_fl2va_bf16",
        "name": "FL2VA 主模型（BF16 满血·剪枝）",
        "category": "diffusion_models",
        "filename": "minimax_h3_fl2va_pruned_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 40.23,
        "group": "dit_bf16",
        "role": "fl2va",
        "precision": "bf16",
        "badge": "满血·大显存",
        "desc": "文生和首尾帧的 BF16 原始精度版本，动效细节最完整。40GB，按显存条件选。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "diffusion_models/minimax_h3_fl2va_pruned_bf16.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "diffusion_models/minimax_h3_fl2va_pruned_bf16.safetensors",
    },

    # ===== 主模型 · INT8 ConvRot（官方剪枝·质量与速度平衡） =====
    {
        "id": "dit_ref2va_int8",
        "name": "Ref2VA 主模型（INT8 · 官方剪枝）",
        "category": "diffusion_models",
        "filename": "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 20.97,
        "group": "dit_int8",
        "role": "ref2va",
        "precision": "int8",
        "badge": "质量·速度平衡",
        "desc": "官方剪枝 + INT8 量化，质量与速度平衡；想再省显存可选 NVFP4 或 INT4。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors",
    },
    {
        "id": "dit_fl2va_int8",
        "name": "FL2VA 主模型（INT8 · 官方剪枝）",
        "category": "diffusion_models",
        "filename": "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 20.97,
        "group": "dit_int8",
        "role": "fl2va",
        "precision": "int8",
        "badge": "质量·速度平衡",
        "desc": "文生和首尾帧的 INT8 版，能配加速 LoRA 走 4/8 步快速出片。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors",
    },

    # ===== 主模型 · INT4 W4A8（tela 官方量化·30/40/50 系通用） =====
    {
        "id": "dit_ref2va_int4",
        "name": "Ref2VA 主模型（INT4 W4A8）",
        "category": "diffusion_models",
        "filename": "minimax-h3-ref2va-int4.safetensors",
        "alt_filenames": ["minimax-h3-ref2va-v1.3-int4.safetensors"],
        "size_gb": 11.77,
        "group": "dit_int4",
        "role": "ref2va",
        "precision": "int4",
        "badge": "通用小体积",
        "desc": "W4A8 量化，6GB–24GB 显卡都能跑，加载也快。画质比 BF16 略降。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/MiniMax-H3-INT4",
        "hf_path": "dit/minimax-h3-ref2va-int4.safetensors",
    },
    {
        "id": "dit_fl2va_int4",
        "name": "FL2VA 主模型（INT4 W4A8）",
        "category": "diffusion_models",
        "filename": "minimax-h3-fl2va-int4.safetensors",
        "alt_filenames": [],
        "size_gb": 11.78,
        "group": "dit_int4",
        "role": "fl2va",
        "precision": "int4",
        "badge": "通用小体积",
        "desc": "文生、首尾帧的省显存版；24GB 卡可一次直出 15–25 秒。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/MiniMax-H3-INT4",
        "hf_path": "dit/minimax-h3-fl2va-int4.safetensors",
    },
    {
        "id": "dit_image_int4",
        "name": "H3-Image 生图底座（INT4 W4A8）",
        "category": "diffusion_models",
        "filename": "minimax-h3-image-int4.safetensors",
        "alt_filenames": [],
        "size_gb": 11.79,
        "group": "dit_int4",
        "role": "image",
        "precision": "int4",
        "badge": "16MP 生图",
        "desc": "原生 6 步出 4MP–16MP 大图的省显存版，支持多图合拍。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/MiniMax-H3-INT4",
        "hf_path": "dit/minimax-h3-image-int4.safetensors",
    },

    # ===== 其他精度版本 · NVFP4（RTX 50 系专属） =====
    {
        "id": "dit_ref2va_nvfp4",
        "name": "Ref2VA 主模型（NVFP4 · 50 系）",
        "category": "diffusion_models",
        "filename": "minimax-h3-ref2va-nvfp4.safetensors",
        "alt_filenames": [],
        "size_gb": 12.83,
        "group": "dit_nvfp4",
        "role": "ref2va",
        "precision": "nvfp4",
        "badge": "50 系",
        "desc": "RTX 50 系原生 FP4 加速，显存占用比 INT8 少约 8GB。其他显卡别下。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/MiniMax-H3-NVFP4",
        "hf_path": "dit/minimax-h3-ref2va-nvfp4.safetensors",
    },
    {
        "id": "dit_fl2va_nvfp4",
        "name": "FL2VA 主模型（NVFP4 · 50 系）",
        "category": "diffusion_models",
        "filename": "minimax-h3-fl2va-nvfp4.safetensors",
        "alt_filenames": [],
        "size_gb": 12.83,
        "group": "dit_nvfp4",
        "role": "fl2va",
        "precision": "nvfp4",
        "badge": "50 系",
        "desc": "文生、首尾帧、口型说话的 FP4 版，只有 RTX 50 系能用。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/MiniMax-H3-NVFP4",
        "hf_path": "dit/minimax-h3-fl2va-nvfp4.safetensors",
    },
    {
        "id": "dit_image_nvfp4",
        "name": "H3-Image 生图底座（NVFP4 · 50 系）",
        "category": "diffusion_models",
        "filename": "minimax-h3-image-nvfp4.safetensors",
        "alt_filenames": [],
        "size_gb": 12.84,
        "group": "dit_nvfp4",
        "role": "image",
        "precision": "nvfp4",
        "badge": "50 系 16MP",
        "desc": "原生 6 步出 4MP–16MP 大图，不用挂 LoRA。仅 RTX 50 系。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/MiniMax-H3-NVFP4",
        "hf_path": "dit/minimax-h3-image-nvfp4.safetensors",
    },

    # ===== 社区模型 · 进阶底座 =====
    {
        "id": "dit_singularity_int8",
        "name": "Singularity v1.3 参考生视频主模型（INT8）",
        "category": "diffusion_models",
        "filename": "Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors",
        "alt_filenames": [],
        "size_gb": 20.97,
        "group": "dit_int8",
        "role": "ref2va",
        "precision": "int8",
        "badge": "Ref2VA 增强",
        "desc": "远景人脸和动态还原更稳；小显存可分块流式跑，但要留足内存。",
        "ms_repo": "zhouwenbin1994/Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8",
        "ms_path": "Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors",
        "hf_repo": None,
        "hf_path": None,
    },
    {
        "id": "dit_fasth3_omni_int8",
        "name": "FastH3 Omni 全能底座（INT8 · 8 步直出）",
        "category": "diffusion_models",
        "filename": "fasth3_omniref_8step_pruned_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 20.69,
        "group": "dit_int8",
        "role": "ref2va",
        "precision": "int8",
        "badge": "8 步免加速 LoRA",
        "desc": "社区 FastVideo 出品的音视频双头蒸馏底座，自带 8 步快速出片能力，无需再挂加速 LoRA。",
        "ms_repo": "FastVideo/FastH3-Omni-Comfy",
        "ms_path": "diffusion_models/fasth3_omniref_8step_pruned_int8_convrot.safetensors",
        "hf_repo": "FastVideo/FastH3-Omni-Comfy",
        "hf_path": "diffusion_models/fasth3_omniref_8step_pruned_int8_convrot.safetensors",
    },
    {
        "id": "dit_viggle_remake_swap_int8",
        "name": "Viggle Remake 人物替换底座（6 步 INT8）",
        "category": "diffusion_models",
        "filename": "viggle_remake_swap_pruned_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 20.97,
        "group": "remake",
        "role": "remake_swap",
        "precision": "int8",
        "badge": "6 步人物替换",
        "desc": "6 步人物替换底座，内置 6 步加速曲线，无需额外搭配 LoRA；支持多视图参考和关键帧锚定，叠加加速 LoRA 可能导致画面异常。需 tela v0.4.19 以上。",
        "ms_repo": "Viggle/Viggle-Remake",
        "ms_path": "int8/viggle_remake_swap_pruned_int8_convrot.safetensors",
        "hf_repo": "Viggle/Viggle-Remake",
        "hf_path": "int8/viggle_remake_swap_pruned_int8_convrot.safetensors",
    },
    {
        "id": "dit_viggle_remake_edit_int8",
        "name": "Viggle Remake 视频编辑底座（6 步 INT8）",
        "category": "diffusion_models",
        "filename": "viggle_remake_edit_pruned_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 20.97,
        "group": "remake",
        "role": "remake_edit",
        "precision": "int8",
        "badge": "6 步编辑",
        "desc": "6 步视频编辑底座，内置 6 步加速曲线，无需额外搭配 LoRA；可去物体、改场景并支持关键帧锚定，叠加加速 LoRA 可能导致画面异常。需 tela v0.4.19 以上。",
        "ms_repo": "Viggle/Viggle-Remake",
        "ms_path": "int8/viggle_remake_edit_pruned_int8_convrot.safetensors",
        "hf_repo": "Viggle/Viggle-Remake",
        "hf_path": "int8/viggle_remake_edit_pruned_int8_convrot.safetensors",
    },
    {
        "id": "dit_viggle_remake_swap_int4",
        "name": "Viggle Remake 人物替换底座（INT4 · 6 步轻量）",
        "category": "diffusion_models",
        "filename": "viggle-remake-swap-int4.safetensors",
        "alt_filenames": [],
        "size_gb": 11.78,
        "group": "remake",
        "role": "remake_swap",
        "precision": "int4",
        "badge": "6 步轻量",
        "desc": "Viggle Remake 人物替换底座的轻量四比特版，内置 6 步加速曲线、无需额外搭配 LoRA，30/40/50 系显卡通用；叠加加速 LoRA 可能导致画面异常。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/Viggle-Remake-INT4",
        "hf_path": "dit/viggle-remake-swap-int4.safetensors",
    },
    {
        "id": "dit_viggle_remake_edit_int4",
        "name": "Viggle Remake 视频编辑底座（INT4 · 6 步轻量）",
        "category": "diffusion_models",
        "filename": "viggle-remake-edit-int4.safetensors",
        "alt_filenames": [],
        "size_gb": 11.78,
        "group": "remake",
        "role": "remake_edit",
        "precision": "int4",
        "badge": "6 步轻量",
        "desc": "Viggle Remake 视频编辑底座的轻量四比特版，内置 6 步加速曲线、无需额外搭配 LoRA，支持关键帧锚定，30/40/50 系通用；叠加加速 LoRA 可能导致画面异常。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/Viggle-Remake-INT4",
        "hf_path": "dit/viggle-remake-edit-int4.safetensors",
    },
    {
        "id": "dit_viggle_remake_swap_nvfp4",
        "name": "Viggle Remake 人物替换底座（NVFP4 · 50 系）",
        "category": "diffusion_models",
        "filename": "viggle-remake-swap-nvfp4.safetensors",
        "alt_filenames": [],
        "size_gb": 12.83,
        "group": "remake",
        "role": "remake_swap",
        "precision": "nvfp4",
        "badge": "50 系人物替换",
        "desc": "Viggle Remake 人物替换底座的 FP4 版本，专供 RTX 50 系，内置 6 步加速曲线、无需额外搭配 LoRA；叠加加速 LoRA 可能导致画面异常。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/Viggle-Remake-NVFP4",
        "hf_path": "dit/viggle-remake-swap-nvfp4.safetensors",
    },
    {
        "id": "dit_viggle_remake_edit_nvfp4",
        "name": "Viggle Remake 视频编辑底座（NVFP4 · 50 系）",
        "category": "diffusion_models",
        "filename": "viggle-remake-edit-nvfp4.safetensors",
        "alt_filenames": [],
        "size_gb": 12.83,
        "group": "remake",
        "role": "remake_edit",
        "precision": "nvfp4",
        "badge": "50 系编辑",
        "desc": "Viggle Remake 视频编辑底座的 FP4 版本，专供 RTX 50 系，内置 6 步加速曲线、无需额外搭配 LoRA，支持关键帧锚定；叠加加速 LoRA 可能导致画面异常。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/Viggle-Remake-NVFP4",
        "hf_path": "dit/viggle-remake-edit-nvfp4.safetensors",
    },

    # ===== 神经预览解码器（TAEH3；引擎 --preview vae 依赖，缺失时自动降级线性预览）=====
    {
        "id": "taeh3_preview",
        "name": "TAEH3 神经预览解码器（INT8）",
        "category": "vae_approx",
        "filename": "taeh3_decoder_int8.safetensors",
        "alt_filenames": ["taeh3.safetensors"],
        "size_gb": 0.0099,
        "size_mb": 9.9,
        "group": "preview",
        "badge": "可选",
        "desc": "选「神经预览」时才需要：采样时实时解码出接近成片的画面。没装会自动回退线性预览，不影响正式成片。仅 9.9MB，下载很快。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/TAEH3",
        "hf_path": "taeh3_decoder_int8.safetensors",
    },

    # ===== VAE =====
    {
        "id": "video_vae_int8",
        "name": "视频 VAE（INT8 · ConvRot）",
        "category": "vae",
        "filename": "minimax_h3_video_vae_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 2.81,
        "group": "core",
        "badge": "必装",
        "desc": "把生成的画面解码成视频，里面已带编码权重，装了就不用再下 FP16 那版。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "vae/minimax_h3_video_vae_int8_convrot.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "vae/minimax_h3_video_vae_int8_convrot.safetensors",
    },
    {
        "id": "video_vae_fp16",
        "name": "视频 VAE（FP16 · 可选）",
        "category": "vae",
        "filename": "minimax_h3_video_vae_fp16.safetensors",
        "alt_filenames": [],
        "size_gb": 5.21,
        "group": "optional",
        "badge": "可选",
        "desc": "独立的高精度编码权重。不装也能用，tela 会自动复用 INT8 版内置的权重。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "vae/minimax_h3_video_vae_fp16.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "vae/minimax_h3_video_vae_fp16.safetensors",
    },
    {
        "id": "audio_vae_fp32",
        "name": "音频 VAE（FP32 · 32kHz）",
        "category": "vae",
        "filename": "minimax_h3_audio_vae_fp32.safetensors",
        "alt_filenames": [],
        "size_gb": 0.61,
        "group": "core",
        "badge": "必装",
        "desc": "同步生成立体声环境音、音乐和口型语音。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "vae/minimax_h3_audio_vae_fp32.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "vae/minimax_h3_audio_vae_fp32.safetensors",
    },
    {
        "id": "image_vae_2d",
        "name": "生图 VAE（Ostris 2D · FP16）",
        "category": "vae",
        "filename": "ostris_h3_image_vae_fp16.safetensors",
        "alt_filenames": ["minimax_h3_image_vae_fp16.safetensors"],
        "size_gb": 1.17,
        "group": "core",
        "badge": "生图用",
        "desc": "生成静态图时启用，消除 16px 网格纹、解码更快。魔搭已上架，可直连下载。",
        "ms_repo": "ostris/ostris_h3_image_vae",
        "ms_path": "ostris_h3_image_vae_fp16.safetensors",
        "hf_repo": "ostris/ostris_h3_image_vae",
        "hf_path": "ostris_h3_image_vae_fp16.safetensors",
    },

    # ===== LoRA / 适配器 =====
    {
        "id": "lora_lightx2v_fl2va_8step",
        "name": "LightX2V 文生加速 LoRA（8 步）",
        "category": "loras",
        "filename": "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors",
        "alt_filenames": ["minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors"],
        "size_gb": 1.96,
        "group": "lora",
        "role": "fl2va",
        "badge": "文生 8 步",
        "desc": "官方出品的文生/首尾帧加速 LoRA，配 euler + shift 6/3 画质很稳。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "loras/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "loras/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors",
    },
    {
        "id": "lora_lightx2v_fl2va_4step",
        "name": "LightX2V 文生加速 LoRA（4 步）",
        "category": "loras",
        "filename": "minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 1.96,
        "group": "lora",
        "role": "fl2va",
        "badge": "文生 4 步",
        "desc": "4 步极速版；配 FL2VA INT8 底座走 piflow，出片更快。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "loras/minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "loras/minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors",
    },
    {
        "id": "lora_lightx2v_ref2va_4step",
        "name": "LightX2V Ref2VA 加速 LoRA（4 步）",
        "category": "loras",
        "filename": "minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 1.96,
        "group": "lora",
        "role": "ref2va",
        "badge": "Ref2VA 4 步",
        "desc": "Ref2VA 的 4 步加速版；配参考生视频主模型用，注意 LoRA 角色要匹配。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "loras/minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "loras/minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors",
    },
    {
        "id": "lora_pika_ref2va_6step",
        "name": "Pika Flex Ref2VA 加速 LoRA（6 步）",
        "category": "loras",
        "filename": "pika_h3_flex_ref2va_v1_bf16.safetensors",
        "alt_filenames": ["pika_h3_flex_turbo_8step_hd_ref2va.safetensors"],
        "size_gb": 1.96,
        "group": "lora",
        "role": "ref2va",
        "badge": "Ref2VA 6 步",
        "desc": "参考生视频和图生视频压到 6 步，魔搭直连下载。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "loras/pika_h3_flex_ref2va_v1_bf16.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "loras/pika_h3_flex_ref2va_v1_bf16.safetensors",
    },
    {
        "id": "lora_pika_fl2va_6step",
        "name": "Pika Flex 文生加速 LoRA（6 步）",
        "category": "loras",
        "filename": "pika_h3_flex_fl2va_v1_bf16.safetensors",
        "alt_filenames": ["pika_h3_flex_turbo_8step_hd_fl2va.safetensors"],
        "size_gb": 1.96,
        "group": "lora",
        "role": "fl2va",
        "badge": "文生 6 步",
        "desc": "配 FL2VA 主模型做 6 步文生有声视频。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "loras/pika_h3_flex_fl2va_v1_bf16.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "loras/pika_h3_flex_fl2va_v1_bf16.safetensors",
    },
    {
        "id": "lora_codecopsd",
        "name": "CodecOPSD 参考 Token 加速器",
        "category": "loras",
        "filename": "codecopsd_minimax_h3_ref2va.safetensors",
        "alt_filenames": [],
        "size_gb": 2.62,
        "group": "advanced",
        "role": "codecopsd",
        "badge": "进阶提速",
        "desc": "剪掉约 70% 冗余参考 Token，参考生视频去噪约快 1.8 倍。魔搭已上架。",
        "ms_repo": "HikariDawn/CodecOPSD-H3-Ref2VA",
        "ms_path": "codecopsd_minimax_h3_ref2va.safetensors",
        "hf_repo": "HikariDawn/CodecOPSD-H3-Ref2VA",
        "hf_path": "codecopsd_minimax_h3_ref2va.safetensors",
    },
    {
        "id": "adapter_pih3_4step_dwd",
        "name": "pi-H3 4 步免解码适配器（DWD）",
        "category": "loras",
        "filename": "pi_h3_1_5_4step_dwd_adapter_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 2.19,
        "group": "advanced",
        "role": "dwd_adapter",
        "badge": "pi-H3 4 步",
        "desc": "配 FL2VA INT8 + piflow 走 4 步，直接跳过视频 VAE 解码。魔搭已上架。",
        "ms_repo": "Lakonik/pi-H3",
        "ms_path": "pi_h3_1_5_4step_dwd_adapter_int8_convrot.safetensors",
        "hf_repo": "Lakonik/pi-H3",
        "hf_path": "pi_h3_1_5_4step_dwd_adapter_int8_convrot.safetensors",
    },
    {
        "id": "lora_anyflow2_ref2va_4step",
        "name": "AnyFlow 2.0 人物替换 4 步加速 LoRA",
        "category": "loras",
        "filename": "anyflow2_h3_ref2va_33b_4step_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 2.59,
        "group": "lora",
        "role": "ref2va",
        "badge": "人物替换 4 步",
        "desc": "社区 AnyFlow 2.0 的开源四步人物替换 LoRA，配 Ref2VA 底座走 4 步极速出片。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/AnyFlow2-H3-safetensors",
        "hf_path": "anyflow2_h3_ref2va_33b_4step_bf16.safetensors",
    },
    {
        "id": "lora_anyflow2_t2va_4step",
        "name": "AnyFlow 2.0 文生 4 步加速 LoRA",
        "category": "loras",
        "filename": "anyflow2_h3_t2va_33b_4step_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 2.59,
        "group": "lora",
        "role": "fl2va",
        "badge": "文生 4 步",
        "desc": "社区 AnyFlow 2.0 的开源四步文生 LoRA，配 FL2VA 底座走 4 步极速出片。",
        "ms_repo": None,
        "ms_path": None,
        "hf_repo": "sfumato-ai/AnyFlow2-H3-safetensors",
        "hf_path": "anyflow2_h3_t2va_33b_4step_bf16.safetensors",
    },

    # ===== 结构控制 ControlNet（tela 0.5.20 --controlnet，需 --control） =====
    # 引擎只加载 pruned adaln_basis 版本（Comfy-Org *_pruned_*），放在 model_patches/；
    # 未剪枝的 alibaba-pai 原始版虽然更大但引擎会拒绝，故不收录。
    {
        "id": "controlnet_h3_v2_int8",
        "name": "Fun ControlNet-Union v2（INT8 ConvRot · tela 0.5.20+）",
        "category": "model_patches",
        "filename": "minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 4.22,
        "group": "controlnet",
        "role": "controlnet",
        "badge": "结构控制 · 0.5.20",
        "desc": "tela 0.5.20 新增 ControlNet-Union v2，配合深度/姿态/Canny 控制图引导构图（--controlnet + --control）。仅 H3 视频模型可用，约 4.2GB 显存，需引擎 0.5.20+。仅加载 pruned 版本。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "model_patches/minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "model_patches/minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors",
    },
    {
        "id": "controlnet_h3_v2_bf16",
        "name": "Fun ControlNet-Union v2（BF16 · tela 0.5.20+）",
        "category": "model_patches",
        "filename": "minimax_h3_fun_controlnet_union_2.0_pruned_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 7.81,
        "group": "controlnet",
        "role": "controlnet",
        "badge": "结构控制 · BF16",
        "desc": "ControlNet-Union v2 的 BF16 版本，画质更稳定，需配合 --quant dit=bf16。大显存显卡可选，需引擎 0.5.20+。",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "model_patches/minimax_h3_fun_controlnet_union_2.0_pruned_bf16.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "model_patches/minimax_h3_fun_controlnet_union_2.0_pruned_bf16.safetensors",
    },

    # ===== 原生 2D/3D 超分（RelayVSR / SeedVR2，tela v0.5.19 --upscaler） =====
    {
        "id": "relayvsr_x2_dit",
        "name": "RelayVSR ×2 极速超分模型（INT8 ConvRot）",
        "name_en": "RelayVSR x2 Fast Upscale Model (INT8 ConvRot)",
        "category": "diffusion_models",
        "filename": "relayvsr_x2_lightx2v_int8_convrot.safetensors",
        "alt_filenames": ["relayvsr_x2_int8_convrot.safetensors", "relayvsr_x2_lightx2v_bf16.safetensors", "relayvsr_x2_lightx2v_fp16.safetensors"],
        "size_gb": 4.81,
        "group": "upscaler",
        "role": "upscaler",
        "upscaler_family": "relayvsr",
        "precision": "int8",
        "badge": "极速超分 · ~3s",
        "badge_en": "Fast upscale · ~3s",
        "desc": "原生 C++/CUDA 2D/3D 2 倍超分（73 帧 1080p→4K 约 3 秒，最低 3GB 显存）。可独立放大已有视频/图片，也可接在生成后直出接力。",
        "desc_en": "Native C++/CUDA 2D/3D 2x upscaling (73 frames 1080p to 4K in ~3s, 3GB VRAM minimum). Upscale existing videos/images on their own, or chain right after generation.",
        "ms_repo": "Comfy-Org/RelayVSR",
        "ms_path": "diffusion_models/relayvsr_x2_lightx2v_int8_convrot.safetensors",
        "hf_repo": "Comfy-Org/RelayVSR",
        "hf_path": "diffusion_models/relayvsr_x2_lightx2v_int8_convrot.safetensors",
    },
    {
        "id": "relayvsr_x2_vae",
        "name": "RelayVSR ×2 Flash 解码器 VAE（FP32）",
        "name_en": "RelayVSR x2 Flash Decoder VAE (FP32)",
        "category": "vae",
        "filename": "relayvsr_flash_vae_x2_fp32.safetensors",
        "alt_filenames": [],
        "size_gb": 0.12,
        "group": "upscaler",
        "role": "upscaler_vae",
        "upscaler_family": "relayvsr",
        "precision": "fp32",
        "badge": "RelayVSR 配套",
        "badge_en": "For RelayVSR",
        "desc": "RelayVSR ×2 专属轻量 Flash VAE 解码器（约 122 MB），与 RelayVSR ×2 成套使用。",
        "desc_en": "Lightweight Flash VAE decoder dedicated to RelayVSR x2 (~122 MB). Use it together with RelayVSR x2.",
        "ms_repo": "Comfy-Org/RelayVSR",
        "ms_path": "vae/relayvsr_flash_vae_x2_fp32.safetensors",
        "hf_repo": "Comfy-Org/RelayVSR",
        "hf_path": "vae/relayvsr_flash_vae_x2_fp32.safetensors",
    },
    {
        "id": "relayvsr_x4_dit",
        "name": "RelayVSR ×4 极速超分模型（INT8 ConvRot · tela 0.5.20+）",
        "name_en": "RelayVSR x4 Fast Upscale Model (INT8 ConvRot · tela 0.5.20+)",
        "category": "diffusion_models",
        "filename": "relayvsr_x4_int8_convrot.safetensors",
        "alt_filenames": [
            "relayvsr_x4_lightx2v_int8_convrot.safetensors",
            "relayvsr_x4_lightx2v_bf16.safetensors",
            "relayvsr_x4_lightx2v_fp16.safetensors",
        ],
        "size_gb": 4.81,
        "group": "upscaler",
        "role": "upscaler",
        "upscaler_family": "relayvsr",
        "precision": "int8",
        "badge": "4× 超分 · 0.5.20",
        "badge_en": "4x upscale · 0.5.20",
        "desc": "tela 0.5.20 原生 RelayVSR 4 倍超分底座（73 帧 736×1312→2944×5248 约 51 秒）。需搭配 RelayVSR ×4 Flash VAE，且引擎需 0.5.20+。",
        "desc_en": "Native RelayVSR 4x upscale base in tela 0.5.20 (73 frames 736x1312 to 2944x5248 in ~51s). Requires RelayVSR x4 Flash VAE and engine 0.5.20+.",
        "ms_repo": "Comfy-Org/RelayVSR",
        "ms_path": "diffusion_models/relayvsr_x4_int8_convrot.safetensors",
        "hf_repo": "Comfy-Org/RelayVSR",
        "hf_path": "diffusion_models/relayvsr_x4_int8_convrot.safetensors",
    },
    {
        "id": "relayvsr_x4_vae",
        "name": "RelayVSR ×4 Flash 解码器 VAE（FP32 · tela 0.5.20+）",
        "name_en": "RelayVSR x4 Flash Decoder VAE (FP32 · tela 0.5.20+)",
        "category": "vae",
        "filename": "relayvsr_flash_vae_x4_fp32.safetensors",
        "alt_filenames": [],
        "size_gb": 0.12,
        "group": "upscaler",
        "role": "upscaler_vae",
        "upscaler_family": "relayvsr",
        "precision": "fp32",
        "badge": "RelayVSR ×4 配套",
        "badge_en": "For RelayVSR x4",
        "desc": "RelayVSR ×4 专属轻量 Flash VAE 解码器（约 122 MB），与 RelayVSR ×4 成套使用。",
        "desc_en": "Lightweight Flash VAE decoder dedicated to RelayVSR x4 (~122 MB). Use it together with RelayVSR x4.",
        "ms_repo": "Comfy-Org/RelayVSR",
        "ms_path": "vae/relayvsr_flash_vae_x4_fp32.safetensors",
        "hf_repo": "Comfy-Org/RelayVSR",
        "hf_path": "vae/relayvsr_flash_vae_x4_fp32.safetensors",
    },
    {
        "id": "seedvr2_3b_dit",
        "name": "SeedVR2 3B 质感超分模型（INT8 ConvRot）",
        "name_en": "SeedVR2 3B Texture Upscale Model (INT8 ConvRot)",
        "category": "diffusion_models",
        "filename": "seedvr2_3b_int8_convrot.safetensors",
        "alt_filenames": ["seedvr2_ema_3b_fp16.safetensors", "seedvr2_ema_3b_fp8_e4m3fn.safetensors"],
        "size_gb": 3.22,
        "group": "upscaler",
        "role": "upscaler",
        "upscaler_family": "seedvr2",
        "precision": "int8",
        "badge": "高质感时序超分",
        "badge_en": "High-fidelity temporal upscale",
        "desc": "SeedVR2 3B 2D/3D 超分底座，人物皮肤质感与 3D 时序一致性强，需搭配 SeedVR2 EMA VAE。",
        "desc_en": "SeedVR2 3B 2D/3D upscale base with natural skin texture and strong 3D temporal consistency. Requires SeedVR2 EMA VAE.",
        "ms_repo": "Comfy-Org/SeedVR2",
        "ms_path": "diffusion_models/seedvr2_3b_int8_convrot.safetensors",
        "hf_repo": "Comfy-Org/SeedVR2",
        "hf_path": "diffusion_models/seedvr2_3b_int8_convrot.safetensors",
    },
    {
        "id": "seedvr2_7b_sharp_dit",
        "name": "SeedVR2 7B Sharp 旗舰高清超分（FP16 / 即时 INT8）",
        "name_en": "SeedVR2 7B Sharp Flagship HD Upscale (FP16 / instant INT8)",
        "category": "diffusion_models",
        "filename": "seedvr2_7b_sharp_fp16.safetensors",
        "alt_filenames": ["seedvr2_7b_sharp_int8_convrot.safetensors", "seedvr2_7b_fp16.safetensors", "seedvr2_ema_7b_sharp_fp16.safetensors", "seedvr2_ema_7b_fp16.safetensors"],
        "size_gb": 15.35,
        "group": "upscaler",
        "role": "upscaler",
        "upscaler_family": "seedvr2",
        "precision": "fp16",
        "badge": "7B 旗舰锐度",
        "badge_en": "7B flagship sharpness",
        "desc": "SeedVR2 7B Sharp（tela 默认即时 ConvRot-256 量化为 INT8，也可传 :quant=bf16 跑原精度），需搭配 SeedVR2 EMA VAE。",
        "desc_en": "SeedVR2 7B Sharp (tela quantizes to INT8 instantly via ConvRot-256 by default; pass :quant=bf16 for full precision). Requires SeedVR2 EMA VAE.",
        "ms_repo": "Comfy-Org/SeedVR2",
        "ms_path": "diffusion_models/seedvr2_7b_sharp_fp16.safetensors",
        "hf_repo": "Comfy-Org/SeedVR2",
        "hf_path": "diffusion_models/seedvr2_7b_sharp_fp16.safetensors",
    },
    {
        "id": "seedvr2_ema_vae",
        "name": "SeedVR2 3D EMA VAE 解码器（FP16）",
        "name_en": "SeedVR2 3D EMA VAE Decoder (FP16)",
        "category": "vae",
        "filename": "seedvr2_ema_vae_fp16.safetensors",
        "alt_filenames": ["ema_vae_fp16.safetensors", "seedvr2_ema_vae_bf16.safetensors"],
        "size_gb": 0.48,
        "group": "upscaler",
        "upscaler_family": "seedvr2",
        "precision": "fp16",
        "badge": "SeedVR2 配套",
        "badge_en": "For SeedVR2",
        "desc": "SeedVR2 3B 与 7B Sharp 共用的 3D Causal EMA VAE 解码器。",
        "desc_en": "3D Causal EMA VAE decoder shared by SeedVR2 3B and 7B Sharp.",
        "ms_repo": "Comfy-Org/SeedVR2",
        "ms_path": "vae/seedvr2_ema_vae_fp16.safetensors",
        "hf_repo": "Comfy-Org/SeedVR2",
        "hf_path": "vae/seedvr2_ema_vae_fp16.safetensors",
    },

    # ===== Ideogram 4.6 dev（tela 0.5.21+ 底座，0.5.24 原生 masked inpaint/img2img，许可门控） =====
    {
        "id": "ideogram_46_int8",
        "name": "Ideogram 4.6 DiT（INT8 ConvRot · 生图/图像编辑底座）",
        "name_en": "Ideogram 4.6 DiT (INT8 ConvRot · T2I/image-editing base)",
        "category": "diffusion_models",
        "filename": "ideogram_4.6_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 8.93,
        "group": "ideogram",
        "role": "ideogram",
        "precision": "int8",
        "badge": "0.5.24 生图/编辑",
        "badge_en": "0.5.24 T2I/edit",
        "desc": "tela 原生 Ideogram 4.6 dev 底座：文生图、排版字体、多参考图编辑与遮罩重绘，RTX 4090 上 1K 生图约 2.2 秒、遮罩重绘 DiT 约 1 秒、 streaming 最低 3GB 显存。需搭配 qwen3vl_8b 文本编码器与 flux2-vae。HF 仓库为许可门控，需先在网页接受许可并登录。",
        "desc_en": "Native Ideogram 4.6 dev base in tela: T2I, typography, multi-ref editing and masked inpainting. ~2.2s at 1K on RTX 4090, streams down to 3GB VRAM. Needs qwen3vl_8b encoder + flux2-vae. HF repo is license-gated.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "ideogram-ai/Ideogram-4.6-dev-Comfy",
        "hf_path": "diffusion_models/ideogram_4.6_int8_convrot.safetensors",
    },
    {
        "id": "ideogram_46_bf16",
        "name": "Ideogram 4.6 DiT（BF16 · 高画质）",
        "name_en": "Ideogram 4.6 DiT (BF16 · max quality)",
        "category": "diffusion_models",
        "filename": "ideogram_4.6_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 17.29,
        "group": "ideogram",
        "role": "ideogram",
        "precision": "bf16",
        "badge": "BF16 满血",
        "badge_en": "BF16 full",
        "desc": "Ideogram 4.6 的 BF16 原精度版本，配 --quant dit=bf16。画质更高但显存占用约为 INT8 的两倍。",
        "desc_en": "Ideogram 4.6 in full BF16 (use --quant dit=bf16). Higher quality, roughly 2x the VRAM of INT8.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "ideogram-ai/Ideogram-4.6-dev-Comfy",
        "hf_path": "diffusion_models/ideogram_4.6_bf16.safetensors",
    },
    {
        "id": "ideogram_te_8b_int8",
        "name": "Ideogram Qwen3-VL 8B 文本编码器（INT8 ConvRot）",
        "name_en": "Ideogram Qwen3-VL 8B Text Encoder (INT8 ConvRot)",
        "category": "text_encoders",
        "filename": "qwen3vl_8b_int8_convrot.safetensors",
        "alt_filenames": ["qwen_3_vl_8b_int8_convrot.safetensors"],
        "size_gb": 8.71,
        "group": "ideogram",
        "badge": "Ideogram 配套",
        "badge_en": "For Ideogram",
        "desc": "Ideogram 4.6 专用 Qwen3-VL 8B 文本编码器（INT8 ConvRot），比 H3 的 32B 编码器小很多。使用 Ideogram 底座时自动识别。",
        "desc_en": "Qwen3-VL 8B INT8 ConvRot encoder for Ideogram 4.6, much smaller than H3's 32B encoder. Auto-detected with Ideogram base.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "ideogram-ai/Ideogram-4.6-dev-Comfy",
        "hf_path": "text_encoders/qwen3vl_8b_int8_convrot.safetensors",
    },
    {
        "id": "ideogram_te_8b_bf16",
        "name": "Ideogram Qwen3-VL 8B 文本编码器（BF16）",
        "name_en": "Ideogram Qwen3-VL 8B Text Encoder (BF16)",
        "category": "text_encoders",
        "filename": "qwen3vl_8b_bf16.safetensors",
        "alt_filenames": ["qwen_3_vl_8b_bf16.safetensors"],
        "size_gb": 16.33,
        "group": "ideogram",
        "badge": "Ideogram 配套 BF16",
        "badge_en": "For Ideogram BF16",
        "desc": "Ideogram 4.6 的 8B 文本编码器 BF16 版本，配 ideogram_4.6_bf16 与 --quant dit=bf16 使用。",
        "desc_en": "BF16 8B encoder for Ideogram 4.6, pairs with ideogram_4.6_bf16 and --quant dit=bf16.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "ideogram-ai/Ideogram-4.6-dev-Comfy",
        "hf_path": "text_encoders/qwen3vl_8b_bf16.safetensors",
    },
    {
        "id": "ideogram_flux2_vae",
        "name": "Ideogram Flux2 VAE（生图/编辑解码器）",
        "name_en": "Ideogram Flux2 VAE (T2I/edit decoder)",
        "category": "vae",
        "filename": "flux2-vae.safetensors",
        "alt_filenames": ["flux2_vae.safetensors"],
        "size_gb": 0.31,
        "group": "ideogram",
        "badge": "Ideogram 配套",
        "badge_en": "For Ideogram",
        "desc": "Ideogram 4.6 专用的 Flux2 VAE 解码器，使用 Ideogram 底座时需在 2D 生图 VAE 处选择它（或填 flux2-vae.safetensors）。",
        "desc_en": "Flux2 VAE decoder for Ideogram 4.6. Select it in the 2D image VAE dropdown when using an Ideogram base.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "ideogram-ai/Ideogram-4.6-dev-Comfy",
        "hf_path": "vae/flux2-vae.safetensors",
    },
    {
        "id": "ideogram_magic_prompt_lora",
        "name": "Ideogram Magic Prompt LoRA（8B 提示词增强 · BF16）",
        "name_en": "Ideogram Magic Prompt LoRA (8B prompt booster · BF16)",
        "category": "loras",
        "filename": "qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 0.78,
        "group": "ideogram",
        "role": "ideogram",
        "badge": "可选增强",
        "badge_en": "Optional",
        "desc": "Ideogram 官方的 8B 文本编码器 Magic Prompt LoRA，挂在文本编码器上增强提示词理解，可选安装。用 --lora 加载并按需 :fold。",
        "desc_en": "Official Magic Prompt LoRA for Ideogram's 8B encoder, optional prompt-understanding booster. Load via --lora (optionally :fold).",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "ideogram-ai/Ideogram-4.6-dev-Comfy",
        "hf_path": "loras/qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors",
    },

    # ===== SelfLift latent upscaler（H3 生成时两段采样 / 二采，社区 LBH-123-AI 模型） =====
    # tela 0.5.24 docs/cli.md 10e：--latent-upscaler <name>:S1+S2:size=<WxH>，官方指定放 latent_upscale_models/。
    # 注意：ComfyUI 生态同名模型也放 latent_upscale_models/，两套通用；与像素域 upscale_models/（RelayVSR/SeedVR2）不同。
    {
        "id": "selflift_latent_3d_bf16",
        "name": "SelfLift H3 3D latent 上采样器（二采·bf16）",
        "name_en": "SelfLift H3 3D latent upscaler (two-stage·bf16)",
        "category": "latent_upscale_models",
        "filename": "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
        "alt_filenames": [
            "minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors",
            "minimax_h3_latent_upscaler_3d_bf16.safetensors",
            "minimax_h3_latent_upscaler_3d_fp16.safetensors",
            "minimax_h3_latent_upscaler_3d_fp16_V2.safetensors",
        ],
        "size_gb": 0.69,
        "group": "latent_upscaler",
        "role": "latent_upscaler",
        "badge": "二采首选",
        "badge_en": "Preferred two-stage",
        "desc": "SelfLift / tela 0.5.24 二采专用 latent 上采样器（训练过的 3D 卷积网络，非像素插值）。低分辨率打底后把 latent 抬升到目标分辨率再收尾，会生成新细节。官方 10e 示例：960×544 跑 6 步→抬升到 1920×1088 再跑 2 步。放模型根目录的 latent_upscale_models/（与 ComfyUI 通用；不是像素超分用的 upscale_models/）。兼容 bf16/fp16/V2 命名，需 tela 0.5.24+。",
        "desc_en": "Latent upscaler for SelfLift / tela 0.5.24 two-stage generation (a trained 3D conv net, NOT pixel interpolation): sample low-res, lift latents, then refine at target res so new detail is generated. Place in latent_upscale_models/ under a model root (ComfyUI-compatible; distinct from pixel-domain upscale_models/). Accepts bf16/fp16/V2 filenames. Requires tela 0.5.24+.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "LBH-123-AI/Minimax_h3_latent_Upscaler",
        "hf_path": "minimax_h3_latent_upscaler_3d_conv_v1/minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
    },
    {
        "id": "selflift_latent_2d_bf16",
        "name": "SelfLift H3 2D latent 上采样器（二采·bf16）",
        "name_en": "SelfLift H3 2D latent upscaler (two-stage·bf16)",
        "category": "latent_upscale_models",
        "filename": "minimax_h3_latent_upscaler_2d_conv_v1_bf16.safetensors",
        "alt_filenames": ["minimax_h3_latent_upscaler_2d_conv_v1_fp16.safetensors", "minimax_h3_latent_upscaler_2d_bf16.safetensors"],
        "size_gb": 0.36,
        "group": "latent_upscaler",
        "role": "latent_upscaler",
        "badge": "二采轻量",
        "badge_en": "Lightweight two-stage",
        "desc": "SelfLift 2D latent 上采样器（逐帧抬升，无时序卷积），体积更小。适合显存紧张或纯图生视频；视频时序稳定性略逊于 3D 版。放 latent_upscale_models/，走 tela 0.5.24 --latent-upscaler。",
        "desc_en": "SelfLift 2D latent upscaler (per-frame lift, no temporal conv), smaller and lighter for low-VRAM or i2v; temporal stability slightly below the 3D variant. Place in latent_upscale_models/. Uses tela 0.5.24 --latent-upscaler.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "LBH-123-AI/Minimax_h3_latent_Upscaler",
        "hf_path": "minimax_h3_latent_upscaler_2d_conv_v1/minimax_h3_latent_upscaler_2d_conv_v1_bf16.safetensors",
    },
    {
        "id": "h3_latent_sharpness",
        "name": "H3 latent 锐化放大器（2000 步·fp32）",
        "name_en": "H3 latent sharpness upscaler (2000 steps·fp32)",
        "category": "latent_upscale_models",
        "filename": "h3_upscaler_sharpness_2000steps_v0.1_fp32.safetensors",
        "alt_filenames": [],
        "size_gb": 1.38,
        "group": "latent_upscaler",
        "role": "latent_upscaler",
        "badge": "锐化特化",
        "badge_en": "Sharpness tuned",
        "desc": "动漫锐化特化的 H3 latent 上采样器（2000 步训练、fp32，同 3D conv_v1 架构，元数据标注 latent_contract=h3_vae_normalized_then_mean_std_normalized_again）。适合强调线条与纹理清晰度的二采/单次抬升。放 latent_upscale_models/，需 tela 0.5.24+。",
        "desc_en": "Anime-sharpness-tuned H3 latent upscaler (2000-step, fp32, same 3D conv_v1 architecture). Suited for two-stage / upscale-only where line and texture clarity matters. Place in latent_upscale_models/. Requires tela 0.5.24+.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": None, "hf_path": None,
    },

    # ===== TaoMate-RefVSR 2K（tela 0.5.24 --latent-upscaler，latent 域两段超分） =====
    {
        "id": "taomate_upsampler",
        "name": "TaoMate-RefVSR 2K latent 超分上采样器",
        "name_en": "TaoMate-RefVSR 2K latent upsampler",
        "category": "diffusion_models",
        "filename": "upsampler.safetensors",
        "alt_filenames": ["taomate_refvsr_upsampler.safetensors"],
        "size_gb": 1.29,
        "group": "latent_upscaler",
        "role": "latent_upscaler",
        "badge": "0.5.24 二采",
        "badge_en": "0.5.24 two-stage",
        "desc": "tela 0.5.24 新增 TaoMate-RefVSR：3D 空域残差 latent 上采样器 + rank-128 Ref2VA LoRA + 2 步 Euler 精修（音频锁定）。576×1024→1152×2048 的 73 帧视频在 4090 上约 32.6 秒、3090 约 73 秒，12GB 显存内可跑。需与 taomate_adapter 搭配，用 --latent-upscaler 注入。",
        "desc_en": "TaoMate-RefVSR added in tela 0.5.24: 3D spatial-residual latent upsampler + rank-128 Ref2VA LoRA + 2-step Euler refinement. 576x1024 to 1152x2048 (73f) in ~32.6s on 4090, fits 12GB VRAM. Pairs with taomate_adapter via --latent-upscaler.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "TaoLiveAIGC/TaoMate-RefVSR",
        "hf_path": "upsampler.safetensors",
    },
    {
        "id": "taomate_adapter",
        "name": "TaoMate-RefVSR LoRA 适配器（rank-128 Ref2VA）",
        "name_en": "TaoMate-RefVSR LoRA Adapter (rank-128 Ref2VA)",
        "category": "loras",
        "filename": "adapter.safetensors",
        "alt_filenames": ["taomate_refvsr_adapter.safetensors"],
        "size_gb": 2.31,
        "group": "latent_upscaler",
        "role": "latent_upscaler",
        "badge": "二采配套 LoRA",
        "badge_en": "Two-stage LoRA",
        "desc": "TaoMate-RefVSR 的 rank-128 Ref2VA LoRA 适配器，与 taomate_upsampler 搭配使用（官方命令里以 --lora adapter.safetensors:1.0 加载）。",
        "desc_en": "Rank-128 Ref2VA LoRA adapter for TaoMate-RefVSR, paired with taomate_upsampler (loaded via --lora adapter.safetensors:1.0 in the official command).",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "TaoLiveAIGC/TaoMate-RefVSR",
        "hf_path": "adapter.safetensors",
    },

    # ===== Plato Key（低显存小型编码器投影，官方 showcase 提供校准权重） =====
    {
        "id": "plato_key_2b_ridge",
        "name": "Plato Key · Qwen3-VL 2B→H3 32B Ridge 投影",
        "name_en": "Plato Key · Qwen3-VL 2B to H3 32B Ridge",
        "category": "plato_keys",
        "filename": "qwen3vl_2b_to_h3_32b_ridge.safetensors",
        "alt_filenames": [],
        "size_gb": 0.04,
        "group": "plato",
        "role": "plato_key",
        "badge": "42MB · 配 2B 编码器",
        "badge_en": "42MB · for 2B encoder",
        "desc": "官方 FP64 Ridge 校准的 Plato Key（约 42 MB）：把 Qwen3-VL 2B 的隐藏层投影到 H3 32B 的 5120 维条件空间，与 Qwen3-VL 2B 文本编码器搭配可在 3GB 显存跑完整 H3。",
        "desc_en": "Official FP64 Ridge calibrated Plato Key (~42 MB) projecting Qwen3-VL 2B hidden states into H3 32B's 5120-d conditioning space; pair with the Qwen3-VL 2B encoder to run full H3 in 3GB VRAM.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "sfumato-ai/tela-showcase",
        "hf_repo_type": "dataset",
        "hf_path": "plato-keys/keys/qwen3vl_2b_to_h3_32b_ridge.safetensors",
    },

    # ===== tela 0.6.0 官方支持：未剪枝 Comfy-Org H3 底座（加载时动态 rank-8 AdaLN 投影） =====
    {
        "id": "dit_ref2va_bf16_unpruned",
        "name": "Ref2VA 主模型（BF16 未剪枝原版）",
        "name_en": "Ref2VA DiT (BF16 unpruned original)",
        "category": "diffusion_models",
        "filename": "minimax_h3_ref2va_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 66.28,
        "group": "dit_bf16",
        "role": "ref2va",
        "precision": "bf16",
        "unpruned": True,
        "badge": "未剪枝·满血",
        "badge_en": "Unpruned · full",
        "desc": "官方未剪枝 Comfy-Org 原版，引擎加载时动态生成 rank-8 AdaLN 投影（无额外显存/延迟）。仅作原版精度对照；不支持 ControlNet 和 AdaLN 类 LoRA。",
        "desc_en": "Official unpruned Comfy-Org checkpoint; tela projects rank-8 AdaLN on load with zero extra runtime VRAM or latency. Reference fidelity only; incompatible with ControlNet and AdaLN-targeting LoRAs.",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "diffusion_models/minimax_h3_ref2va_bf16.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "diffusion_models/minimax_h3_ref2va_bf16.safetensors",
    },
    {
        "id": "dit_fl2va_bf16_unpruned",
        "name": "FL2VA 主模型（BF16 未剪枝原版）",
        "name_en": "FL2VA DiT (BF16 unpruned original)",
        "category": "diffusion_models",
        "filename": "minimax_h3_fl2va_bf16.safetensors",
        "alt_filenames": [],
        "size_gb": 66.28,
        "group": "dit_bf16",
        "role": "fl2va",
        "precision": "bf16",
        "unpruned": True,
        "badge": "未剪枝·满血",
        "badge_en": "Unpruned · full",
        "desc": "文生/首尾帧的官方未剪枝原版，加载时动态 rank-8 AdaLN 投影。不支持 ControlNet 和 AdaLN 类 LoRA；常规使用推荐剪枝版。",
        "desc_en": "Official unpruned FL2VA checkpoint for T2V/first-last-frame; dynamic rank-8 AdaLN projection on load. Incompatible with ControlNet and AdaLN-targeting LoRAs; use the pruned build for regular work.",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "diffusion_models/minimax_h3_fl2va_bf16.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "diffusion_models/minimax_h3_fl2va_bf16.safetensors",
    },
    {
        "id": "dit_ref2va_int8_unpruned",
        "name": "Ref2VA 主模型（INT8 ConvRot 未剪枝原版）",
        "name_en": "Ref2VA DiT (INT8 ConvRot unpruned original)",
        "category": "diffusion_models",
        "filename": "minimax_h3_ref2va_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 34.04,
        "group": "dit_int8",
        "role": "ref2va",
        "precision": "int8",
        "unpruned": True,
        "badge": "未剪枝·INT8",
        "badge_en": "Unpruned · INT8",
        "desc": "官方未剪枝 INT8 ConvRot 原版，加载时动态 rank-8 AdaLN 投影，体积约 34 GB。不支持 ControlNet 和 AdaLN 类 LoRA。",
        "desc_en": "Official unpruned INT8 ConvRot checkpoint (~34 GB) with dynamic rank-8 AdaLN projection on load. Incompatible with ControlNet and AdaLN-targeting LoRAs.",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "diffusion_models/minimax_h3_ref2va_int8_convrot.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "diffusion_models/minimax_h3_ref2va_int8_convrot.safetensors",
    },
    {
        "id": "dit_fl2va_int8_unpruned",
        "name": "FL2VA 主模型（INT8 ConvRot 未剪枝原版）",
        "name_en": "FL2VA DiT (INT8 ConvRot unpruned original)",
        "category": "diffusion_models",
        "filename": "minimax_h3_fl2va_int8_convrot.safetensors",
        "alt_filenames": [],
        "size_gb": 34.04,
        "group": "dit_int8",
        "role": "fl2va",
        "precision": "int8",
        "unpruned": True,
        "badge": "未剪枝·INT8",
        "badge_en": "Unpruned · INT8",
        "desc": "文生/首尾帧的官方未剪枝 INT8 ConvRot 原版，加载时动态 rank-8 AdaLN 投影。不支持 ControlNet 和 AdaLN 类 LoRA。",
        "desc_en": "Official unpruned INT8 ConvRot FL2VA checkpoint with dynamic rank-8 AdaLN projection on load. Incompatible with ControlNet and AdaLN-targeting LoRAs.",
        "ms_repo": "Comfy-Org/MiniMax-H3",
        "ms_path": "diffusion_models/minimax_h3_fl2va_int8_convrot.safetensors",
        "hf_repo": "Comfy-Org/MiniMax-H3",
        "hf_path": "diffusion_models/minimax_h3_fl2va_int8_convrot.safetensors",
    },

    # ===== tela 0.6.0 官方指南推荐的第三方写实滑杆 LoRA =====
    {
        "id": "lora_realism_slider",
        "name": "MMH3 写实滑杆 LoRA（Realism Slider V1）",
        "name_en": "MMH3 Realism Slider LoRA (V1)",
        "category": "loras",
        "filename": "MMH3-RealismSlider-V1.safetensors",
        "alt_filenames": [],
        "size_gb": 0.0027,
        "size_mb": 2.7,
        "group": "advanced",
        "role": "any",
        "badge": "写实滑杆",
        "badge_en": "Realism slider",
        "desc": "官方模型指南推荐的第三方风格滑杆，正向更偏纪实手持实拍、负向更偏插画；INT4/NVFP4 用 :0.5:branch，INT8 用 :0.5，H3-Image 生图请跳过。",
        "desc_en": "Third-party style slider recommended by the official model guide: positive weights lean candid handheld realism, negative lean illustration. Use :0.5:branch on INT4/NVFP4 or :0.5 on INT8; skip on H3-Image stills.",
        "ms_repo": None, "ms_path": None,
        "hf_repo": "Kendrick222/RealismSliderH3",
        "hf_path": "MMH3-RealismSlider-V1.safetensors",
    },
]

# 魔搭替补源：仅收录与 HF 源文件 SHA-256 完全一致的镜像，下载器优先魔搭直连、HF 兜底。
# 键为 catalog id，值为 (ms_repo, ms_path)。
_MODELSCOPE_MIRROR: dict[str, tuple[str, str]] = {
    "qwen3vl_int4": ("llm416101531/MiniMax-H3-INT4", "text_encoders/qwen3vl_32b_minimax_h3_int4.safetensors"),
    "qwen3vl_32b_bf16": ("Comfy-Org/MiniMax-H3", "text_encoders/qwen3vl_32b_minimax_h3_bf16.safetensors"),
    "qwen3vl_2b_instruct": ("Qwen/Qwen3-VL-2B-Instruct", "model.safetensors"),
    "dit_ref2va_int4": ("llm416101531/MiniMax-H3-INT4", "dit/minimax-h3-ref2va-int4.safetensors"),
    "dit_fl2va_int4": ("llm416101531/MiniMax-H3-INT4", "dit/minimax-h3-fl2va-int4.safetensors"),
    "dit_image_int4": ("llm416101531/MiniMax-H3-INT4", "dit/minimax-h3-image-int4.safetensors"),
    "dit_ref2va_nvfp4": ("ZhuYichuan/tela-models", "diffusion_models/minimax-h3-ref2va-nvfp4.safetensors"),
    "dit_fl2va_nvfp4": ("ZhuYichuan/tela-models", "diffusion_models/minimax-h3-fl2va-nvfp4.safetensors"),
    "dit_image_nvfp4": ("ZhuYichuan/tela-models", "diffusion_models/minimax-h3-image-nvfp4.safetensors"),
    "dit_viggle_remake_swap_int4": ("ZhuYichuan/tela-models", "diffusion_models/viggle-remake-swap-int4.safetensors"),
    "dit_viggle_remake_edit_int4": ("ZhuYichuan/tela-models", "diffusion_models/viggle-remake-edit-int4.safetensors"),
    "lora_anyflow2_ref2va_4step": ("ZhuYichuan/tela-models", "loras/anyflow2_h3_ref2va_33b_4step_bf16.safetensors"),
    "lora_anyflow2_t2va_4step": ("ZhuYichuan/tela-models", "loras/anyflow2_h3_t2va_33b_4step_bf16.safetensors"),
    "ideogram_46_int8": ("ideogram-ai/Ideogram-4.6-dev-Comfy", "diffusion_models/ideogram_4.6_int8_convrot.safetensors"),
    "ideogram_46_bf16": ("ideogram-ai/Ideogram-4.6-dev-Comfy", "diffusion_models/ideogram_4.6_bf16.safetensors"),
    "ideogram_te_8b_int8": ("ideogram-ai/Ideogram-4.6-dev-Comfy", "text_encoders/qwen3vl_8b_int8_convrot.safetensors"),
    "ideogram_te_8b_bf16": ("ideogram-ai/Ideogram-4.6-dev-Comfy", "text_encoders/qwen3vl_8b_bf16.safetensors"),
    "ideogram_flux2_vae": ("ideogram-ai/Ideogram-4.6-dev-Comfy", "vae/flux2-vae.safetensors"),
    "ideogram_magic_prompt_lora": ("ideogram-ai/Ideogram-4.6-dev-Comfy", "loras/qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors"),
    "selflift_latent_3d_bf16": ("LBH-123-AI/Minimax_h3_latent_Upscaler", "minimax_h3_latent_upscaler_3d_conv_v1/minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors"),
    "selflift_latent_2d_bf16": ("LBH-123-AI/Minimax_h3_latent_Upscaler", "minimax_h3_latent_upscaler_2d_conv_v1/minimax_h3_latent_upscaler_2d_conv_v1_bf16.safetensors"),
    "taomate_upsampler": ("TaoLiveAIGC/TaoMate-RefVSR", "upsampler.safetensors"),
    "taomate_adapter": ("TaoLiveAIGC/TaoMate-RefVSR", "adapter.safetensors"),
}
for _item in MODEL_CATALOG:
    if not _item.get("ms_repo") and _item["id"] in _MODELSCOPE_MIRROR:
        _item["ms_repo"], _item["ms_path"] = _MODELSCOPE_MIRROR[_item["id"]]

NON_H3_MODEL_KEYWORDS = (
    "flux",
    "klein",
    "wan2",
    "wan_",
    "ltx",
    "hunyuan",
    "qwen_image",
    "qwen-image",
    "qwen2",
    "qwen3.5",
    "z_image",
    "z-image",
    "sdxl",
    "sd3",
    "sd15",
    "cosmos",
    "mochi",
    "cogvideo",
    "ace_step",
    "music3",
    "controlnet",
    "pony",
    "illustrious",
    "relayvsr",
    "seedvr",
    "taeh3",
    "ideogram",
    "flux2-vae",
    "flux2_vae",
    "taomate",
    "upsampler.safetensors",
    "adapter.safetensors",
    "plato_key",
    "plato-keys",
)

H3_FILENAME_HINTS = (
    "minimax",
    "h3",
    "singularity",
    "pika",
    "ref2v",
    "fl2v",
    "codecopsd",
    "ostris_h3",
    "pi_h3",
    "viggle",
    "remake",
    "anyflow",
    "fasth3",
    "omniref",
    "ideogram",
    "taomate",
)

LEGAL_TELA_LORA_SUFFIXES = (
    ".lora_A.weight",
    ".lora_B.weight",
    ".lora_a.weight",
    ".lora_b.weight",
    ".lora_mid.weight",
    ".lora_down.weight",
    ".lora_up.weight",
    ".lora_linear_layer.down.weight",
    ".lora_linear_layer.up.weight",
    ".alpha",
)


def is_h3_related_filename(name_low: str) -> bool:
    if any(kw in name_low for kw in NON_H3_MODEL_KEYWORDS):
        return False
    return any(h in name_low for h in H3_FILENAME_HINTS)


def is_non_h3_safetensors(file_name_low: str, keys: list[str]) -> bool:
    if any(kw in file_name_low for kw in NON_H3_MODEL_KEYWORDS):
        return True
    has_h3_name = any(w in file_name_low for w in H3_FILENAME_HINTS)
    has_h3_keys = any(
        ("adaln_t_table" in k or "audio_proj" in k or "blocks.40." in k or "dwd_pixel_refiner" in k
         or "token_refiner." in k or "video_patch_proj" in k or "audio_patch_proj" in k
         or ("diffusion_model.blocks." in k and any(s in k for s in ("lora_A.weight", "lora_B.weight", ".alpha"))))
        for k in keys
    )
    if has_h3_keys:
        return False
    sample_keys = keys[:80]
    # Note: Diffusers-format H3 LoRAs (including pi-H3) can contain `transformer_blocks.`,
    # so only reject `transformer_blocks.` when filename is NOT clearly H3-family.
    if any(
        ("double_blocks." in k or "single_blocks." in k or "down_blocks." in k or "up_blocks." in k or "input_blocks." in k or "lora_te" in k)
        for k in sample_keys
    ):
        return True
    if not has_h3_name and any("transformer_blocks." in k for k in sample_keys):
        return True
    return not has_h3_name


def _read_safetensors_header(file_path: Path) -> tuple[dict[str, Any] | None, str]:
    try:
        st_size = file_path.stat().st_size
        if st_size < 16:
            return None, "文件损坏或未下载完整"
        with open(file_path, "rb") as f:
            raw_len = f.read(8)
            if len(raw_len) < 8:
                return None, "文件损坏或未下载完整"
            header_len = struct.unpack("<Q", raw_len)[0]
            if header_len <= 0 or header_len > 100 * 1024 * 1024 or 8 + header_len > st_size:
                return None, "safetensors 文件头损坏或下载残缺"
            header = json.loads(f.read(header_len).decode("utf-8", errors="replace"))
        if not isinstance(header, dict):
            return None, "非标准 safetensors 文件头"
        # Quick truncation sanity check on max data_offsets end
        max_end = 0
        for k, meta in header.items():
            if k == "__metadata__" or not isinstance(meta, dict):
                continue
            offs = meta.get("data_offsets")
            if isinstance(offs, list) and len(offs) == 2 and isinstance(offs[1], int):
                if offs[1] > max_end:
                    max_end = offs[1]
        if max_end > 0 and (8 + header_len + max_end) > st_size:
            return None, "文件未下载完整（截断残件，请重新下载）"
        return header, ""
    except Exception as exc:
        return None, f"读取头部失败: {exc}"


def inspect_h3_lora_header(file_path: Path) -> dict[str, Any]:
    """Validates MiniMax-H3 LoRAs and pi-H3 adapters (<2ms)."""
    res = {
        "valid_tela_lora": False,
        "is_dwd_adapter": False,
        "is_h3_family": False,
        "role": "any",
        "reason": "",
    }
    name_low = file_path.name.lower()
    rel_low = str(file_path.parent.name).lower() + "/" + name_low

    header, err = _read_safetensors_header(file_path)
    if header is None:
        if is_h3_related_filename(rel_low):
            res["is_h3_family"] = True
            res["reason"] = err
        return res

    keys = [k for k in header.keys() if k != "__metadata__"]
    if not keys:
        return res

    # Detect pi-H3 1.5 DWD adapter (544 tensors + dwd_pixel_refiner)
    if "dwd_adapter" in name_low or any("dwd_pixel_refiner" in k for k in keys[:120]):
        res["is_h3_family"] = True
        res["is_dwd_adapter"] = True
        res["role"] = "dwd_adapter"
        # Tela v0.4.2+ also allows loading DWD adapter via --lora in Video VAE mode!
        res["valid_tela_lora"] = True
        return res

    # Detect pi-H3 1.5 standalone Video VAE adapter (e.g. pi_h3_1_5_4step_adapter/diffusion_pytorch_model.safetensors)
    if "pi_h3" in rel_low or "pih3" in rel_low:
        res["is_h3_family"] = True
        res["role"] = "fl2va"
        res["valid_tela_lora"] = True
        return res

    if is_non_h3_safetensors(name_low, keys):
        return res
    res["is_h3_family"] = True

    bad_keys = [k for k in keys if not k.endswith(LEGAL_TELA_LORA_SUFFIXES)]
    if bad_keys:
        res["reason"] = f"含非标准 LoRA 权重层 ({bad_keys[0]})，属 ComfyUI 专属 Patch，Tela 暂不支持"
        return res

    if "codecopsd" in name_low:
        res["role"] = "codecopsd"
    elif "fl2v" in name_low:
        res["role"] = "fl2va"
    elif "ref2v" in name_low:
        res["role"] = "ref2va"
    else:
        res["role"] = "any"
    res["valid_tela_lora"] = True
    return res


# tela 0.5.26+/0.6.0 支持直接加载未剪枝 Comfy-Org H3 底座：加载时动态投影 rank-8 AdaLN，
# 无额外运行显存/延迟；但 --controlnet 与 AdaLN-targeting LoRA 仍要求剪枝版权重。
UNPRUNED_H3_CHECKPOINTS = frozenset({
    "minimax_h3_ref2va_bf16.safetensors",
    "minimax_h3_fl2va_bf16.safetensors",
    "minimax_h3_ref2va_int8_convrot.safetensors",
    "minimax_h3_fl2va_int8_convrot.safetensors",
})


def inspect_safetensors_header(file_path: Path, gpu_cc: int = 0) -> dict[str, Any]:
    """Reads safetensors JSON header (<2ms) to check completeness, format, and Tela compatibility."""
    info: dict[str, Any] = {
        "valid": False,
        "is_tela_compatible": False,
        "is_h3_family": False,
        "has_adaln_table": False,
        "precision": "other",
        "is_pdd_image": False,
        "unpruned": False,
        "reason": "",
    }
    name_low = file_path.name.lower()
    header, err = _read_safetensors_header(file_path)
    if header is None:
        info["is_h3_family"] = is_h3_related_filename(name_low)
        info["reason"] = err
        return info

    info["valid"] = True
    keys = [k for k in header.keys() if k != "__metadata__"]
    meta = header.get("__metadata__") if isinstance(header.get("__metadata__"), dict) else {}
    # Ideogram 4.6 是 tela 0.5.24 原生底座（非 H3 家族）：不能走下面的 H3 家族
    # early-return，否则 is_tela_compatible 恒为 False，扫描器会把文件打进
    # incompatible_dit，图像生成页的下拉永远选不到 Ideogram。按文件名量化档判定。
    if "ideogram" in name_low:
        info["is_h3_family"] = False
        if "w4a8" in name_low or "w4a4" in name_low or "fp8" in name_low:
            info["precision"] = "w4a8" if ("w4a8" in name_low or "w4a4" in name_low) else "fp8"
            info["reason"] = "Ideogram 4.6 请使用官方 INT8 ConvRot 或 BF16 版本"
            return info
        if "int8" in name_low or "convrot" in name_low:
            info["precision"] = "int8"
        elif "bf16" in name_low:
            info["precision"] = "bf16"
        else:
            info["precision"] = "other"
            info["reason"] = "Ideogram 4.6 仅支持 INT8 ConvRot / BF16 官方版本"
            return info
        info["is_tela_compatible"] = True
        return info
    info["is_h3_family"] = not is_non_h3_safetensors(name_low, keys)
    if not info["is_h3_family"]:
        return info

    has_adaln_table = any(("adaln_t_table" in k or "time_embedder.table" in k) for k in keys)
    has_time_embedder = any(("time_embedder." in k and "time_embedder.table" not in k) for k in keys)
    has_nvfp4_scales = any("weight_scale_2" in k for k in keys[:150])
    has_int4_qweight = any(("q_weight" in k or "qweight" in k) for k in keys[:150])
    has_audio_proj = any("audio_proj" in k or "audio_out" in k for k in keys)
    pdd_steps = 0
    if str(meta.get("pdd_steps", "")).isdigit():
        pdd_steps = int(meta["pdd_steps"])
    elif isinstance(meta.get("config"), str):
        try:
            _cfg = json.loads(meta["config"])
            pdd_steps = int((_cfg.get("transformer") or {}).get("pdd_steps") or 0)
        except Exception:
            pass

    info["has_adaln_table"] = has_adaln_table
    info["is_pdd_image"] = (pdd_steps > 1 and not has_audio_proj) or ("image" in name_low and not has_audio_proj)

    # Determine quantization precision
    if "fp8" in name_low:
        precision = "fp8"
    elif "nvfp4" in name_low or has_nvfp4_scales:
        precision = "nvfp4"
    elif "w4a8" in name_low or "w4a4" in name_low:
        precision = "w4a8"
    elif "int4" in name_low or has_int4_qweight:
        precision = "int4"
    elif "int8" in name_low or "convrot" in name_low:
        precision = "int8"
    elif "bf16" in name_low:
        precision = "bf16"
    else:
        precision = "other"
    info["precision"] = precision

    # ComfyUI w4a8/w4a4 packs two weights at half width; tela cannot unpack the
    # shape (verified: 2688 columns where 5376 expected). Exclude from dropdowns.
    if precision in ("w4a8", "w4a4"):
        info["reason"] = "ComfyUI 打包 w4a8 权重（半宽维度），tela 加载报维度不匹配；请用 tela 官方 INT8 / NVFP4 底座"
        return info
    if precision == "fp8":
        info["reason"] = "ComfyUI FP8 格式，Tela 引擎不支持（请用同底座 NVFP4 / INT4 / INT8）"
        return info

    if precision in ("int4", "nvfp4") and not has_adaln_table:
        info["reason"] = "仅含 Block Sidecar（缺 adaln_t_table），非自包含权重；请下载完整版或用 tela quantize 导出"
        return info

    if has_time_embedder and not has_adaln_table and precision not in ("int4", "nvfp4"):
        if file_path.name.lower() in UNPRUNED_H3_CHECKPOINTS:
            info["unpruned"] = True
            info["reason"] = "未剪枝原版：引擎加载时动态 rank-8 AdaLN 投影；不支持 ControlNet / AdaLN 类 LoRA"
        else:
            info["reason"] = "未剪枝原版（缺 adaln_t_table），Tela 不支持；请使用带 pruned / int4 / nvfp4 的权重"
            return info

    if precision == "nvfp4" and gpu_cc > 0 and gpu_cc < 120:
        info["reason"] = f"Blackwell RTX 50 系专属 (sm_120+)，当前显卡 (sm_{gpu_cc}) 无法运行，请用 INT4 或 INT8"
        return info

    if precision not in ("nvfp4", "int4", "int8", "bf16"):
        info["reason"] = "未知量化格式，Tela 仅支持 NVFP4 / INT4 / INT8 / BF16"
        return info

    info["is_tela_compatible"] = True
    return info


def inspect_custom_model(file_path: Path, gpu_cc: int = 0) -> dict[str, Any]:
    """Audit a user-installed model by tensor signature, not filename.

    Community hybrids and fine-tunes are judged by what the weights actually
    contain, so a renamed file still gets the right role and verdict.
    """
    out: dict[str, Any] = {
        "filename": file_path.name,
        "path": str(file_path),
        "category": "",
        "size_gb": round(file_path.stat().st_size / (1024**3), 2),
        "usable": False,
        "role": "unknown",
        "precision": "other",
        "reason": "",
        "signals": [],
        "tensors": 0,
        "hybrid": False,
    }
    parent = file_path.parent.name.lower()
    out["category"] = parent if parent in ("diffusion_models", "loras", "vae", "text_encoders") else "other"
    name_low = file_path.name.lower()
    # Fusion is claimed only when the filename proves it. A plain ref2va
    # checkpoint carries token_refiner but is not a hybrid.
    out["hybrid"] = (
        "hybrid" in name_low
        or ("fl2va" in name_low and "ref2va" in name_low)
        or "b25-49" in name_low
        or "b25_49" in name_low
        or ("sulphur" in name_low and "erosmax" in name_low)
    )

    header, err = _read_safetensors_header(file_path)
    if header is None:
        out["reason"] = err or "无法读取文件头"
        return out
    keys = [k for k in header.keys() if k != "__metadata__"]
    out["tensors"] = len(keys)
    if not keys:
        out["reason"] = "文件头为空"
        return out

    # Native upscalers (RelayVSR / SeedVR2): detect by tensor signature before H3 checkpoint tests.
    uh = inspect_upscaler_header(file_path)
    if uh.get("is_upscaler"):
        out["usable"] = bool(uh["valid"])
        out["role"] = "upscaler"
        out["precision"] = uh["precision"]
        out["reason"] = "结构审查通过" if uh["valid"] else (uh["reason"] or "非原生超分模型")
        out["signals"] = [f"超分 {uh['family']} {uh['variant']}"]
        return out
    uv = inspect_upscaler_vae_header(file_path)
    if uv.get("family"):
        out["usable"] = bool(uv["valid"])
        out["role"] = "upscaler_vae"
        out["reason"] = "结构审查通过" if uv["valid"] else (uv["reason"] or "非超分配套 VAE")
        out["signals"] = [f"超分 VAE {uv['family']}"]
        return out

    # Non-checkpoint categories reuse the established inspectors.
    if out["category"] == "loras":
        lh = inspect_h3_lora_header(file_path)
        out["usable"] = bool(lh["valid_tela_lora"])
        out["role"] = lh["role"]
        out["reason"] = "结构审查通过" if out["usable"] else (lh["reason"] or "非 H3 LoRA 权重")
        out["signals"] = ["DWD 适配器"] if lh["is_dwd_adapter"] else ["H3 LoRA"]
        return out
    if out["category"] == "text_encoders":
        th = inspect_text_encoder_header(file_path, gpu_cc=gpu_cc)
        out["usable"] = bool(th["valid"])
        out["role"] = "text_encoder"
        out["reason"] = "结构审查通过" if out["usable"] else (th["reason"] or "非 Qwen3-VL H3 编码器")
        out["signals"] = ["文本编码器"]
        return out
    if out["category"] == "vae":
        # VAEs are convnets, not DiT: no adaln_t_table / blocks.* signature.
        # Judge by known H3 VAE names plus a valid safetensors header.
        is_known = any(w in name_low for w in ("h3", "minimax", "ostris"))
        out["usable"] = is_known
        out["role"] = "vae"
        out["reason"] = "结构审查通过" if is_known else "非 H3 系列 VAE"
        out["signals"] = ["VAE"]
        return out

    has_adaln = any("adaln_t_table" in k for k in keys)
    has_time_embedder = any("time_embedder." in k and "time_embedder.table" not in k for k in keys)
    block_cnt = sum(1 for k in keys if k.startswith("blocks."))
    has_token_refiner = any(k.startswith("token_refiner.") for k in keys)
    has_audio = any("audio_patch_proj" in k or "audio_out" in k for k in keys)
    has_video = any("video_patch_proj" in k for k in keys)
    has_dwd = any("dwd_pixel_refiner" in k for k in keys)
    has_nvfp4_scale = any("weight_scale_2" in k for k in keys[:150])
    has_int4_q = any(("q_weight" in k or "qweight" in k) for k in keys[:150])
    meta = header.get("__metadata__") if isinstance(header.get("__metadata__"), dict) else {}
    # PDD image models keep pdd_steps inside a JSON string at __metadata__.config,
    # not at the top level. Reading only the top level misses it and mislabels
    # an image checkpoint as a swap model.
    pdd_steps = 0
    if str(meta.get("pdd_steps", "")).isdigit():
        pdd_steps = int(meta["pdd_steps"])
    elif isinstance(meta.get("config"), str):
        try:
            _cfg = json.loads(meta["config"])
            pdd_steps = int((_cfg.get("transformer") or {}).get("pdd_steps") or 0)
        except Exception:
            pass

    is_h3 = has_adaln or (block_cnt >= 20 and (has_audio or has_video or has_token_refiner))
    if not is_h3:
        out["reason"] = "张量结构不是 MiniMax-H3 系列（缺 adaln_t_table / H3 blocks）"
        return out

    # PDD image checkpoints also carry token_refiner.* (the text refiner), so the
    # image test must run before the ref2va test or every image model reads as swap.
    if has_dwd:
        role = "dwd_adapter"
    elif (pdd_steps > 1 or "image" in name_low) and not has_audio:
        role = "image"
    elif has_token_refiner:
        role = "ref2va"
    elif has_audio and has_video:
        role = "fl2va"
    elif "viggle" in name_low or "remake" in name_low:
        role = "remake_edit" if "edit" in name_low else "remake_swap"
    else:
        role = "general"
    out["role"] = role

    if "fp8" in name_low:
        prec = "fp8"
    elif "nvfp4" in name_low or has_nvfp4_scale:
        prec = "nvfp4"
    elif "w4a8" in name_low or "w4a4" in name_low:
        prec = "w4a8"
    elif "int4" in name_low or has_int4_q:
        prec = "int4"
    elif "int8" in name_low or "convrot" in name_low:
        prec = "int8"
    elif "bf16" in name_low:
        prec = "bf16"
    else:
        prec = "other"
    out["precision"] = prec

    # w4a8 / w4a4 files ship weights packed at half weight width (e.g. a qkv proj
    # of 2688 columns where the engine expects 5376). Tela 0.4.x cannot unpack
    # that layout: all four load paths fail with a shape mismatch. Only the
    # engine's own w4a8 export with matching act-scales loads, so these are
    # flagged unusable rather than passing on the filename alone.
    if prec in ("w4a8", "w4a4"):
        out["reason"] = "ComfyUI 打包 w4a8 权重（半宽维度），tela 加载报维度不匹配；请用 tela 官方 INT8 / NVFP4 底座"
        return out
    if prec == "fp8":
        out["reason"] = "FP8 格式，Tela 引擎不支持"
        return out
    if prec not in ("nvfp4", "int4", "int8", "bf16"):
        out["reason"] = "无法识别的量化格式（Tela 仅支持 NVFP4 / INT4 / INT8 / BF16）"
        return out
    if prec in ("nvfp4", "int4") and not has_adaln:
        out["reason"] = "低比特模型缺 adaln_t_table，属 sidecar 残件"
        return out
    if has_time_embedder and not has_adaln and prec not in ("nvfp4", "int4"):
        out["reason"] = "未剪枝原版（含 time_embedder），Tela 不支持"
        return out
    if prec == "nvfp4" and 0 < gpu_cc < 120:
        out["reason"] = f"NVFP4 需 RTX 50 系 (sm_120+)，当前显卡 sm_{gpu_cc}"
        return out
    if "runtime_mixed" in name_low:
        out["reason"] = "混合 runtime 量化布局，Tela 加载会直接退出"
        return out

    signals = [f"H3 blocks {block_cnt}"]
    if has_token_refiner and role != "image":
        signals.append("参考图能力")
    if role == "image":
        signals.append("PDD 生图")
    if has_audio and has_video:
        signals.append("音视频")
    if has_adaln:
        signals.append("已剪枝")
    out["usable"] = True
    out["reason"] = "结构审查通过"
    out["signals"] = signals
    return out


def inspect_text_encoder_header(file_path: Path, gpu_cc: int = 0, *, allow_ampere_nvfp4: bool = True) -> dict[str, Any]:
    """Checks if a text_encoders/*.safetensors file is a compatible H3 Qwen3-VL encoder.

    Supports INT8 / W4A8 / NVFP4-AWQ. NVFP4-AWQ is a valid Tela encoder since
    tela v0.5.11 (text=nvfp4, bf16-dequant): RTX 30/40 (sm_86+) when
    allow_ampere_nvfp4, otherwise RTX 50 Blackwell (sm_120+). Only genuinely
    unsupported formats (8B hacks, grouped w4/w6, corrupt headers) are rejected.
    """
    name_low = file_path.name.lower()
    res: dict[str, Any] = {"valid": False, "is_h3": False, "precision": "other", "reason": ""}
    # Qwen3-VL-2B + Plato Key 是官方低显存文本编码器，文件名里没有 h3/minimax 字样，
    # 不能沿用 32B 编码器的命名门槛把它误拒（否则手动下载改名后扫描仍不显示已安装）。
    is_plato_2b = ("qwen3vl_2b" in name_low or "qwen3-vl-2b" in name_low or "2b_instruct" in name_low)
    is_qwen3_32b = ("qwen3" in name_low and "32b" in name_low)
    if not (is_plato_2b or is_qwen3_32b or ("qwen3" in name_low and ("h3" in name_low or "minimax" in name_low))):
        return res
    res["is_h3"] = True
    if re.search(r"(?:^|[^0-9])8b(?:[^0-9]|$)", name_low) or "recovered" in name_low:
        res["reason"] = "ComfyUI 魔改 8B 编码器，纯 C++ 引擎 Tela 不支持"
        return res
    header, err = _read_safetensors_header(file_path)
    if header is None:
        res["reason"] = err
        return res
    keys = [k for k in header.keys() if k != "__metadata__"]
    if any(k.endswith(".weight_s_rel") for k in keys):
        res["precision"] = "w4_grouped"
        res["reason"] = "ComfyUI 分组 w4/w6 编码器（weight_s_rel），Tela 暂不支持这种格式"
        return res
    is_nvfp4 = (
        "nvfp4" in name_low
        or "awq" in name_low
        or any("weight_scale_2" in k or ".qzeros" in k for k in keys)
    )
    is_w4a8 = (not is_nvfp4) and (
        "int4" in name_low
        or "w4a8" in name_low
        or any(("q_weight" in k or "qweight" in k) for k in keys)
    )
    if is_nvfp4:
        res["precision"] = "nvfp4_awq" if "awq" in name_low else "nvfp4"
        min_cc = 86 if allow_ampere_nvfp4 else 120
        if gpu_cc > 0 and gpu_cc < min_cc:
            if allow_ampere_nvfp4:
                res["reason"] = f"NVFP4 文本编码器需 RTX 30/40/50 系 (sm_86+)，当前显卡 sm_{gpu_cc}，请改用 INT4 W4A8 或 INT8"
            else:
                res["reason"] = f"Blackwell RTX 50 系专属 (sm_120+)，当前显卡 sm_{gpu_cc} 无法运行 NVFP4 文本编码器，请改用 INT4 W4A8 或 INT8"
            return res
    elif is_w4a8:
        res["precision"] = "w4a8"
    else:
        all_dtypes = {
            str((header.get(k) or {}).get("dtype") or "").upper()
            for k in keys
        }
        if "int8" in name_low or "convrot" in name_low or bool(all_dtypes & {"I8", "U8", "F8_E4M3", "F8_E5M2"}):
            res["precision"] = "int8"
        elif "bf16" in name_low or bool(all_dtypes & {"BF16", "F16"}):
            res["precision"] = "bf16"
        else:
            res["precision"] = "int8"
    res["valid"] = True
    return res


def inspect_upscaler_header(file_path: Path) -> dict[str, Any]:
    """Inspects a safetensors checkpoint for native RelayVSR or SeedVR2 compatibility."""
    import math

    name_low = file_path.name.lower()
    res: dict[str, Any] = {
        "valid": False,
        "is_upscaler": False,
        "family": "",
        "variant": "",
        "scale_factor": 2,
        "precision": "other",
        "supports_bf16_optout": False,
        "reason": "",
    }
    header, err = _read_safetensors_header(file_path)
    if header is None:
        if "relayvsr" in name_low or "seedvr" in name_low:
            res["is_upscaler"] = True
            res["reason"] = err
        return res

    relay_pfx = None
    for pfx in ("", "model.diffusion_model.", "diffusion_model."):
        if (
            f"{pfx}lq_proj_in.conv1.weight" in header
            and f"{pfx}positive_conditioning" in header
            and f"{pfx}patch_embedding.weight" in header
            and f"{pfx}blocks.0.self_attn.q.weight" in header
        ):
            relay_pfx = pfx
            break

    if relay_pfx is not None:
        res["is_upscaler"] = True
        res["family"] = "relayvsr"
        conv1 = header.get(f"{relay_pfx}lq_proj_in.conv1.weight") or {}
        shape = conv1.get("shape") or []
        scale_factor = 2
        if len(shape) == 4 and int(shape[1]) > 0 and int(shape[1]) % 3 == 0:
            unshuffle = math.isqrt(int(shape[1]) // 3)
            if unshuffle * unshuffle == int(shape[1]) // 3 and unshuffle % 4 == 0:
                scale_factor = unshuffle // 4
        res["scale_factor"] = scale_factor
        q0 = header.get(f"{relay_pfx}blocks.0.self_attn.q.weight") or {}
        dt = str(q0.get("dtype") or "").upper()
        if dt == "I8":
            res["precision"] = "int8"
        elif dt in ("BF16", "F16", "F32"):
            res["precision"] = "bf16" if dt == "BF16" else "fp16"
            res["supports_bf16_optout"] = True
        else:
            res["precision"] = dt.lower() or "other"
            res["reason"] = f"RelayVSR 不支持权重类型 {dt or 'unknown'}（仅支持 INT8 / BF16 / FP16）"
            return res
        # tela 0.5.20 原生支持 RelayVSR ×2 与 ×4；更早版本只支持 ×2。
        if scale_factor not in (2, 4):
            res["reason"] = f"Tela 原生支持 RelayVSR ×2 / ×4，检测到 ×{scale_factor} 暂未受支持"
            return res
        res["variant"] = f"x{scale_factor}"
        res["valid"] = True
        return res

    svr_pfx = None
    for pfx in ("", "model.diffusion_model.", "diffusion_model."):
        has_core = (
            f"{pfx}vid_in.proj.weight" in header
            and f"{pfx}positive_conditioning" in header
            and f"{pfx}negative_conditioning" in header
        )
        has_blk0 = (
            f"{pfx}blocks.0.attn.proj_qkv.vid.weight" in header
            or f"{pfx}blocks.0.attn.proj_qkv.all.weight" in header
        )
        if has_core and has_blk0:
            svr_pfx = pfx
            break

    if svr_pfx is not None:
        res["is_upscaler"] = True
        res["family"] = "seedvr2"
        vid_in = header.get(f"{svr_pfx}vid_in.proj.weight") or {}
        vshape = vid_in.get("shape") or []
        dim = int(vshape[0]) if vshape else 0
        res["variant"] = "7b" if dim >= 3000 else "3b"
        b0_br = "vid" if f"{svr_pfx}blocks.0.attn.proj_qkv.vid.weight" in header else "all"
        qkv0 = header.get(f"{svr_pfx}blocks.0.attn.proj_qkv.{b0_br}.weight") or {}
        dt = str(qkv0.get("dtype") or "").upper()
        if dt == "I8":
            res["precision"] = "int8"
        elif dt in ("BF16", "F16", "F32"):
            res["precision"] = "bf16" if dt in ("BF16", "F32") else "fp16"
            res["supports_bf16_optout"] = True
        elif dt == "F8_E4M3":
            # tela 0.5.26 内置 seedvr2_ema_3b_fp8_e4m3fn.safetensors 候选名
            res["precision"] = "fp8"
        else:
            res["precision"] = dt.lower() or "other"
            res["reason"] = f"SeedVR2 暂不支持权重类型 {dt or 'unknown'}（仅支持 INT8 ConvRot / FP8 / FP16 / BF16）"
            return res
        res["valid"] = True
        return res

    return res


def inspect_upscaler_vae_header(file_path: Path) -> dict[str, Any]:
    """Inspects a vae/*.safetensors file for RelayVSR Flash VAE or SeedVR2 EMA VAE compatibility."""
    name_low = file_path.name.lower()
    res: dict[str, Any] = {"valid": False, "family": "", "upscale_factor": 2, "reason": ""}
    header, err = _read_safetensors_header(file_path)
    if header is None:
        return res
    if (
        "condition_encoder.projection.weight" in header
        and "backbone.blocks.0.attention.key_norm.weight" in header
    ):
        res["family"] = "relayvsr"
        meta = header.get("__metadata__") if isinstance(header.get("__metadata__"), dict) else {}
        cfg_raw = str(meta.get("config") or "").strip()
        if not cfg_raw:
            res["reason"] = "RelayVSR Flash VAE 缺少必需的 __metadata__.config"
            return res
        try:
            cfg_j = json.loads(cfg_raw)
            uf = int(cfg_j.get("upscale_factor") or 0)
            res["upscale_factor"] = uf
            # tela 0.5.20 支持 RelayVSR ×2 / ×4 两档 Flash VAE。
            if uf not in (2, 4):
                res["reason"] = f"Flash VAE 放大倍数 ×{uf} 暂不受支持（当前支持 ×2 / ×4）"
                return res
        except Exception:
            res["reason"] = "RelayVSR Flash VAE 元数据 JSON 解析失败"
            return res
        res["valid"] = True
        return res

    if ("seedvr2" in name_low or "ema_vae" in name_low) and any(
        k in header for k in ("encoder.conv_in.weight", "decoder.conv_in.weight")
    ):
        res["family"] = "seedvr2"
        res["valid"] = True
        return res

    return res


def flatten_subfolders_with_hardlinks(models_dir: Path) -> list[str]:
    """Safely maps ONLY MiniMax-H3 .safetensors inside nested subfolders to category root via 0-byte hardlinks.
    Never touches Flux/Wan/SDXL/Qwen-Image files and never copies multi-GB files on hardlink failure.
    """
    linked: list[str] = []
    for sub in ("vae", "loras", "diffusion_models", "text_encoders"):
        cat_dir = models_dir / sub
        if not cat_dir.is_dir():
            continue
        for p in cat_dir.rglob("*.safetensors"):
            if p.parent == cat_dir:
                continue
            rel_low = str(p.relative_to(cat_dir)).lower()
            # Preserve pi-H3 adapter subfolder intact (tela loads it via relative path)
            if "pi_h3" in rel_low and p.name.lower() == "diffusion_pytorch_model.safetensors":
                continue
            if not is_h3_related_filename(rel_low):
                continue
            dst = cat_dir / p.name
            if dst.exists():
                continue
            try:
                os.link(str(p), str(dst))
                linked.append(f"{sub}/{p.name} <- {p.relative_to(cat_dir)}")
            except OSError:
                pass
    return linked


def build_bundle_model_ids(precision: str, playstyles: list[str], gpu_cc: int = 0) -> list[str]:
    """Resolves user-selected playstyles (swap/image/video) + precision (nvfp4/int4/int8) to exact catalog IDs."""
    prec = precision.lower().strip()
    if prec == "nvfp4" and gpu_cc > 0 and gpu_cc < 120:
        prec = "int4"
    if prec not in ("nvfp4", "int4", "int8"):
        prec = "nvfp4" if gpu_cc >= 120 else "int4"

    ids: list[str] = [
        "qwen3vl_int8",
        "video_vae_int8",
        "audio_vae_fp32",
        "image_vae_2d",
    ]
    chosen = set(playstyles or ["swap"])
    if "all" in chosen:
        chosen = {"swap", "image", "video", "remake", "upscale_relayvsr", "upscale_seedvr2_3b", "upscale_seedvr2_7b"}
    if "upscale" in chosen:
        chosen = (chosen - {"upscale"}) | {"upscale_relayvsr", "upscale_seedvr2_3b", "upscale_seedvr2_7b"}

    if "swap" in chosen:
        if prec == "nvfp4":
            ids.append("dit_ref2va_nvfp4")
        elif prec == "int8":
            ids.append("dit_singularity_int8")
        else:
            ids.append("dit_ref2va_int4")
        ids.append("lora_pika_ref2va_6step")

    if "image" in chosen:
        # H3-Image has official NVFP4 (50-series) and universal INT4; INT8 mode uses universal INT4 H3-Image
        ids.append("dit_image_nvfp4" if (prec == "nvfp4" and (gpu_cc == 0 or gpu_cc >= 120)) else "dit_image_int4")

    if "video" in chosen:
        if prec == "nvfp4":
            ids.append("dit_fl2va_nvfp4")
        elif prec == "int8":
            ids.append("dit_fl2va_int8")
        else:
            ids.append("dit_fl2va_int4")
        ids.append("lora_lightx2v_fl2va_8step")

    if "remake" in chosen:
        ids.append("dit_viggle_remake_swap_int8")
        ids.append("dit_viggle_remake_edit_int8")

    # Native upscalers (RelayVSR / SeedVR2) — independent of H3 base stack
    if "upscale_relayvsr" in chosen:
        ids.extend(["relayvsr_x2_dit", "relayvsr_x2_vae"])
    if "upscale_seedvr2_3b" in chosen:
        ids.extend(["seedvr2_3b_dit", "seedvr2_ema_vae"])
    if "upscale_seedvr2_7b" in chosen:
        ids.extend(["seedvr2_7b_sharp_dit", "seedvr2_ema_vae"])

    # Deduplicate preserving order
    seen: set[str] = set()
    out: list[str] = []
    for mid in ids:
        if mid not in seen:
            seen.add(mid)
            out.append(mid)
    return out


def scan_custom_models(models_dirs: list[str], gpu_cc: int = 0) -> dict[str, Any]:
    """Audits every local safetensors in the configured model dirs by tensor signature."""
    result: dict[str, Any] = {"models": [], "dirs": [], "total": 0, "usable": 0, "unusable": 0}
    seen: set[str] = set()
    for raw in models_dirs:
        root = Path(str(raw).strip().strip('"'))
        if not root.is_dir():
            continue
        result["dirs"].append(str(root))
        for p in sorted(root.rglob("*.safetensors")):
            try:
                if p.stat().st_size < 1024 * 1024:
                    continue
            except OSError:
                continue
            key = str(p).lower()
            if key in seen:
                continue
            seen.add(key)
            verdict = inspect_custom_model(p, gpu_cc=gpu_cc)
            verdict["id"] = f"{verdict.get('category','other')}/{p.name}"
            result["models"].append(verdict)
    result["models"].sort(key=lambda m: (0 if m["usable"] else 1, m.get("category", ""), m["filename"].lower()))
    result["total"] = len(result["models"])
    result["usable"] = sum(1 for m in result["models"] if m["usable"])
    result["unusable"] = result["total"] - result["usable"]
    return result


_VERSION_TAG_RE = re.compile(r"[_-]?v\d+(?:\.\d+)*", re.IGNORECASE)
_RES_TAG_RE = re.compile(r"[_-]?\d{3,4}p", re.IGNORECASE)
_CATALOG_NOISE_RE = re.compile(r"[_-]?(?:comfyui|comfy|pruned|hd)", re.IGNORECASE)
_PRUNED_TOKEN_RE = re.compile(r"[_-]?pruned", re.IGNORECASE)


def _base_catalog_key(filename: str) -> str:
    s = str(filename or "").strip()
    if s.lower().endswith(".safetensors"):
        s = s[:-len(".safetensors")]
    s = _VERSION_TAG_RE.sub("", s)
    s = _RES_TAG_RE.sub("", s)
    s = _CATALOG_NOISE_RE.sub("", s)
    return re.sub(r"[^a-z0-9]+", "", s.lower())


# 剪枝版与未剪枝原版同时收录的底座（如 INT8/BF16 Ref2VA / FL2VA）：
# 它们去掉 pruned 后基名相同，归一化键必须额外保留剪枝状态，避免装了剪枝版
# 却把未剪枝条目也点亮成「已安装」。其余条目继续容忍 pruned 命名差异。
_BASE_PRUNE_STATES: dict[str, set[bool]] = {}
for _m in MODEL_CATALOG:
    for _fn in [_m["filename"]] + list(_m.get("alt_filenames") or []):
        _bk = _base_catalog_key(_fn)
        if _bk:
            _BASE_PRUNE_STATES.setdefault(_bk, set()).add(bool(_PRUNED_TOKEN_RE.search(_fn)))
_AMBIGUOUS_PRUNE_BASES = frozenset(k for k, v in _BASE_PRUNE_STATES.items() if len(v) > 1)


def normalize_catalog_key(filename: str) -> str:
    """Version/noise-insensitive key for catalog <-> local file matching.

    Users often grab a LoRA from the 魔搭/HF link on a catalog row, or from a
    ComfyUI collection, and the saved filename carries a different revision tag
    (``v1.0`` -> ``v1.2``, ``v0.1`` -> ``v1.0_768p``). Exact filename matching
    then reports the model as "not installed" even though the file is present
    and header-verified. This key keeps the meaningful parts (family, step
    count, precision) while dropping revision / resolution / noise tokens.

    For catalog rows that ship both a pruned and an unpruned variant, the
    pruned state is kept as part of the key so the two rows never cross-light.
    """
    s = str(filename or "").strip()
    if s.lower().endswith(".safetensors"):
        s = s[:-len(".safetensors")]
    base = _base_catalog_key(s)
    if base and base in _AMBIGUOUS_PRUNE_BASES:
        return base + ("|pruned" if _PRUNED_TOKEN_RE.search(s) else "|unpruned")
    return base


def _catalog_candidate_ok(item: dict[str, Any], p: Path, gpu_cc: int) -> bool:
    """Header-verify a local file against one catalog row, including pruned/unpruned identity."""
    is_up_dit = item.get("role") == "upscaler"
    is_up_vae = bool(item.get("upscaler_family")) and item.get("role") != "upscaler"
    if is_up_dit:
        return bool(inspect_upscaler_header(p)["valid"])
    if item.get("role") in ("ideogram", "latent_upscaler"):
        # 非 H3 架构，safetensors 头非空即可。
        return _read_safetensors_header(p)[0] is not None
    if item["category"] == "diffusion_models":
        h = inspect_safetensors_header(p, gpu_cc=gpu_cc)
        if not h["is_tela_compatible"]:
            return False
        # 头部特征二次校验：即使文件被改名，也拒绝把剪枝版权重算到未剪枝条目上。
        if bool(h.get("unpruned")) != bool(item.get("unpruned")):
            return False
        return True
    if item["category"] == "text_encoders":
        if item.get("group") == "ideogram":
            return _read_safetensors_header(p)[0] is not None
        return bool(inspect_text_encoder_header(p, gpu_cc=gpu_cc)["valid"])
    if is_up_vae:
        uv = inspect_upscaler_vae_header(p)
        return bool(uv["valid"]) and uv["family"] == item.get("upscaler_family")
    return _read_safetensors_header(p)[0] is not None


def scan_models_directory(models_dir: Path | None, gpu_cc: int = 0) -> dict[str, Any]:
    """Scans models_dir for valid H3 checkpoints, LoRAs, DWD adapters, Text Encoders, and VAEs."""
    result: dict[str, Any] = {
        "models_dir": str(models_dir) if models_dir else "",
        "exists": bool(models_dir and models_dir.is_dir()),
        "catalog": [],
        "available_dit": [],
        "incompatible_dit": [],
        "available_loras": [],
        "available_dwd_adapters": [],
        "available_text_encoders": [],
        "available_image_vaes": [],
        "available_upscalers": [],
        "available_upscaler_vaes": [],
        "available_latent_upscalers": [],
        "core_ready": False,
        "ready_for_image": False,
        "ready_for_video": False,
        "ready_for_swap": False,
        "has_h3_image_dit": False,
        "has_viggle_remake_swap": False,
        "has_viggle_remake_edit": False,
    }
    if not models_dir or not models_dir.is_dir():
        for item in MODEL_CATALOG:
            entry = dict(item)
            entry["installed"] = False
            entry["matched_file"] = ""
            entry["path"] = ""
            result["catalog"].append(entry)
        return result

    # Build a name->path index of every safetensors under models_dir. Users may
    # drop a downloaded model into any subfolder (e.g. ControlNet into
    # diffusion_models/); an unrenamed file must still light up its catalog row.
    # Category folders are still preferred when the same name exists twice.
    files_by_name: dict[str, list[Path]] = {}
    files_by_norm: dict[str, list[Path]] = {}
    try:
        for p in models_dir.rglob("*.safetensors"):
            files_by_name.setdefault(p.name, []).append(p)
            nk = normalize_catalog_key(p.name)
            if nk:
                files_by_norm.setdefault(nk, []).append(p)
    except OSError:
        pass

    # A catalog row may be satisfied by a renamed / re-revisioned local file
    # (e.g. catalog v1.0 vs downloaded v1.2). Index catalog names by the same
    # normalized key so the `catalog` flag on scan results stays accurate too.
    catalog_norm_keys: set[str] = set()
    catalog_by_norm: dict[str, dict[str, Any]] = {}
    for _m in MODEL_CATALOG:
        catalog_norm_keys.add(normalize_catalog_key(_m["filename"]))
        catalog_by_norm.setdefault(normalize_catalog_key(_m["filename"]), _m)
        for _alt in _m.get("alt_filenames") or []:
            catalog_norm_keys.add(normalize_catalog_key(_alt))
            catalog_by_norm.setdefault(normalize_catalog_key(_alt), _m)

    # 1. Inspect catalog entries with header verification (rejects truncated/corrupt files!)
    for item in MODEL_CATALOG:
        is_up_dit = item.get("role") == "upscaler"
        # upscaler checkpoints may live in diffusion_models/ or upscale_models/
        cat_dirs = [models_dir / item["category"]]
        if is_up_dit and item["category"] == "diffusion_models":
            cat_dirs.append(models_dir / "upscale_models")
        candidates = [item["filename"]] + list(item.get("alt_filenames", []))
        matched = ""
        matched_dir = cat_dirs[0]
        exact_set: set[Path] = set()
        for cand in candidates:
            # Preferred category folders first, then any same-named file found
            # anywhere under models_dir (still header-verified below).
            search = [(cd / cand) for cd in cat_dirs]
            search += [p for p in files_by_name.get(cand, []) if p not in search]
            exact_set.update(search)
            for p in search:
                if not p.is_file():
                    continue
                if not _catalog_candidate_ok(item, p, gpu_cc):
                    continue
                matched = cand
                matched_dir = p.parent
                break
            if matched:
                break
        # Fallback: a downloaded file with a different revision tag (v1.2 vs
        # catalog v1.0, 768p suffix, ...) still satisfies the catalog row when
        # its normalized identity matches. Same header verification below.
        if not matched:
            for cand in candidates:
                nk = normalize_catalog_key(cand)
                if not nk:
                    continue
                for p in files_by_norm.get(nk, []):
                    if p in exact_set or not p.is_file():
                        continue
                    if not _catalog_candidate_ok(item, p, gpu_cc):
                        continue
                    matched = p.name
                    matched_dir = p.parent
                    break
                if matched:
                    break
        entry = dict(item)
        entry["installed"] = bool(matched)
        entry["matched_file"] = matched
        entry["path"] = str(matched_dir / matched) if matched else ""
        result["catalog"].append(entry)

    # 1b. Penetration scan for latent upscalers: catalog entries already resolve
    # their known filenames above; this picks up ANY extra latent upscaler the
    # user dropped into latent_upscale_models/ (incl. nested custom folders) so
    # the front-end two-stage model dropdown lists every usable local model.
    latent_kw = ("latent_upscal", "h3_upscaler", "latent_up", "upsampler")
    seen_latent: set[str] = set()
    for lat_dir_name in ("latent_upscale_models", "diffusion_models", "upscale_models"):
        lat_dir = models_dir / lat_dir_name
        if not lat_dir.is_dir():
            continue
        for p in sorted(lat_dir.rglob("*.safetensors")):
            name_low = p.name.lower()
            if not any(k in name_low for k in latent_kw):
                continue
            if p.stat().st_size < 10 * 1024 * 1024:
                continue
            key = p.name.lower()
            if key in seen_latent:
                continue
            hdr, _ = _read_safetensors_header(p)
            if hdr is None:
                continue
            seen_latent.add(key)
            rel = p.name if p.parent == lat_dir else str(p.relative_to(lat_dir)).replace("\\", "/")
            result["available_latent_upscalers"].append({
                "filename": rel,
                "abs_path": str(p),
                "size_gb": round(p.stat().st_size / (1024**3), 2),
            })

    # 2. Scan diffusion_models (ONLY MiniMax-H3 family)
    dit_dir = models_dir / "diffusion_models"
    catalog_files: set[str] = set()
    for m in MODEL_CATALOG:
        catalog_files.add(m["filename"])
        catalog_files.update(m.get("alt_filenames") or [])

    def _is_catalog_file(name: str) -> bool:
        """Exact name or version/resolution-normalized catalog identity."""
        low = str(name or "").lower()
        if low in catalog_files:
            return True
        nk = normalize_catalog_key(name)
        return bool(nk and nk in catalog_norm_keys)

    if dit_dir.is_dir():
        for p in sorted(dit_dir.rglob("*.safetensors")):
            if p.stat().st_size < 10 * 1024 * 1024:
                continue
            rel_dit = p.name if p.parent == dit_dir else str(p.relative_to(dit_dir)).replace("\\", "/")
            name_low = p.name.lower()
            # Ideogram 4.6 / TaoMate latent upsampler 非 H3 架构，放行进 available_dit 供各页选用。
            is_special = ("ideogram" in name_low) or (p.name in ("upsampler.safetensors", "taomate_refvsr_upsampler.safetensors"))
            h = inspect_safetensors_header(p, gpu_cc=gpu_cc)
            if not h.get("is_h3_family", False) and not is_special:
                continue
            if "ideogram" in name_low:
                role = "ideogram"
            elif p.name in ("upsampler.safetensors", "taomate_refvsr_upsampler.safetensors"):
                role = "latent_upscaler"
            elif "viggle" in name_low or "remake" in name_low:
                role = "remake_edit" if "edit" in name_low else "remake_swap"
            elif "ref2va" in name_low or "singularity" in name_low:
                role = "ref2va"
            elif "fl2va" in name_low:
                role = "fl2va"
            elif h.get("is_pdd_image") or "image" in name_low:
                role = "image"
            else:
                role = "general"
            if "runtime_mixed" in name_low and h.get("is_tela_compatible", False):
                h = dict(h)
                h["is_tela_compatible"] = False
                h["reason"] = "混合 runtime 量化底模：comfy_quant 布局与 Tela 不兼容，加载会直接退出"
            dit_meta = catalog_by_norm.get(normalize_catalog_key(p.name)) or {}
            if dit_meta.get("category") != "diffusion_models":
                dit_meta = {}
            rec = {
                "filename": rel_dit,
                "size_gb": round(p.stat().st_size / (1024**3), 2),
                "role": role,
                "precision": h["precision"],
                "compatible": h["is_tela_compatible"],
                "reason": h["reason"],
                "catalog": _is_catalog_file(p.name),
                "label": dit_meta.get("name", ""),
                "label_en": dit_meta.get("name_en", ""),
                "unpruned": bool(h.get("unpruned")),
            }
            if rec["compatible"]:
                result["available_dit"].append(rec)
            else:
                result["incompatible_dit"].append(rec)

        # 列表顺序：同角色下先按「未剪枝 → 剪枝」×「未量化 → 量化」四档排，
        # 量化档内从高比特到低比特（int8/fp8 → w4a8 → int4 → NVFP4 放最后）。
        # 未剪枝底座仅展示/手选用，自动选模由 resolve_auto_checkpoint_and_lora 优先剪枝版。
        prec_order = {
            "bf16": 0, "fp16": 0, "f32": 0, "fp32": 0,
            "int8": 10, "fp8": 11,
            "w4a8": 20, "w4a16": 21, "int4": 22, "w4_grouped": 23,
            "nvfp4": 30, "nvfp4_awq": 31,
            "other": 40,
        }
        role_order = {"ref2va": 0, "fl2va": 1, "remake_swap": 2, "remake_edit": 3, "general": 4, "image": 5}

        def _dit_sort_key(d: dict[str, Any]) -> tuple:
            rank = prec_order.get(d.get("precision"), 40)
            group = (0 if d.get("unpruned") else 2) + (0 if rank < 10 else 1)
            return (role_order.get(d["role"], 9), group, rank, d["filename"].lower())

        result["available_dit"].sort(key=_dit_sort_key)

    # 2b. Scan RelayVSR / SeedVR2 upscaler checkpoints (diffusion_models/ + upscale_models/) and their VAEs
    seen_upscalers: set[str] = set()
    for folder in ("diffusion_models", "upscale_models"):
        up_dir = models_dir / folder
        if not up_dir.is_dir():
            continue
        for p in sorted(up_dir.rglob("*.safetensors")):
            try:
                if p.stat().st_size < 10 * 1024 * 1024:
                    continue
            except OSError:
                continue
            ukey = p.name.lower()
            if ukey in seen_upscalers:
                continue
            uh = inspect_upscaler_header(p)
            if not uh.get("is_upscaler"):
                continue
            rel_up = p.name if p.parent == up_dir else str(p.relative_to(up_dir)).replace("\\", "/")
            rec = {
                "filename": rel_up,
                "abs_path": str(p),
                "size_gb": round(p.stat().st_size / (1024**3), 2),
                "family": uh["family"],
                "variant": uh["variant"],
                "precision": uh["precision"],
                "supports_bf16_optout": uh["supports_bf16_optout"],
                "compatible": uh["valid"],
                "reason": uh["reason"],
            }
            if rec["compatible"]:
                seen_upscalers.add(ukey)
                result["available_upscalers"].append(rec)
            else:
                result["incompatible_dit"].append({
                    "filename": f"{folder}/{rel_up}",
                    "size_gb": rec["size_gb"],
                    "role": "upscaler",
                    "precision": uh["precision"],
                    "compatible": False,
                    "reason": uh["reason"],
                })

    seen_up_vaes: set[str] = set()
    vae_dir = models_dir / "vae"
    if vae_dir.is_dir():
        for p in sorted(vae_dir.rglob("*.safetensors")):
            vkey = p.name.lower()
            if vkey in seen_up_vaes:
                continue
            uv = inspect_upscaler_vae_header(p)
            if not uv.get("family"):
                continue
            if uv["valid"]:
                seen_up_vaes.add(vkey)
                rel_uv = p.name if p.parent == vae_dir else str(p.relative_to(vae_dir)).replace("\\", "/")
                result["available_upscaler_vaes"].append({
                    "filename": rel_uv,
                    "abs_path": str(p),
                    "family": uv["family"],
                    "size_gb": round(p.stat().st_size / (1024**3), 2),
                })

    # 3. Scan loras/ (including pi_h3_1_5_4step_adapter/ subfolder!)
    lora_purposes = {
        "lora_lightx2v_fl2va_8step": "文生/首尾帧 8 步加速",
        "lora_lightx2v_fl2va_4step": "文生/首尾帧 4 步加速",
        "lora_lightx2v_ref2va_4step": "参考生视频 4 步加速",
        "lora_pika_ref2va_6step": "参考生视频 6 步加速",
        "lora_pika_fl2va_6step": "文生 6 步加速",
        "lora_codecopsd": "参考 Token 提速",
        "adapter_pih3_4step_dwd": "4 步免视频 VAE 解码",
        "lora_anyflow2_ref2va_4step": "人物替换 4 步加速",
        "lora_anyflow2_t2va_4step": "文生 4 步加速",
        "lora_realism_slider": "写实滑杆",
    }
    lora_meta_by_name: dict[str, dict[str, Any]] = {}
    for item in MODEL_CATALOG:
        if item.get("category") != "loras":
            continue
        for name in [item.get("filename")] + list(item.get("alt_filenames") or []):
            if name:
                lora_meta_by_name[str(name).lower()] = item
    lora_dir = models_dir / "loras"
    if lora_dir.is_dir():
        # Penetration: rglob covers custom subfolders (pi_h3 adapter, user collections)
        # so a nested LoRA still lights up its catalog row and is selectable.
        lora_paths = sorted(lora_dir.rglob("*.safetensors"))
        for p in lora_paths:
            if p.stat().st_size <= 1024 * 1024:
                continue
            lh = inspect_h3_lora_header(p)
            rel_name = str(p.relative_to(lora_dir)).replace("\\", "/")
            if lh["valid_tela_lora"]:
                meta = lora_meta_by_name.get(p.name.lower()) or lora_meta_by_name.get(rel_name.lower()) or {}
                if not meta:
                    norm_meta = catalog_by_norm.get(normalize_catalog_key(p.name)) or {}
                    if norm_meta.get("category") == "loras":
                        meta = norm_meta
                rec = {
                    "filename": rel_name,
                    "size_gb": round(p.stat().st_size / (1024**3), 2),
                    "role": lh["role"],
                    "is_dwd_adapter": lh["is_dwd_adapter"],
                    "catalog": _is_catalog_file(p.name),
                    "label": meta.get("name", ""),
                    "label_en": meta.get("name_en", ""),
                    "purpose": lora_purposes.get(meta.get("id", "")) or meta.get("badge", ""),
                    "desc": meta.get("desc", ""),
                }
                result["available_loras"].append(rec)
                if lh["is_dwd_adapter"]:
                    result["available_dwd_adapters"].append(rec)
            elif lh["is_h3_family"] and lh["reason"]:
                result["incompatible_dit"].append({
                    "filename": f"loras/{rel_name}",
                    "size_gb": round(p.stat().st_size / (1024**3), 2),
                    "role": "lora",
                    "precision": "other",
                    "compatible": False,
                    "reason": lh["reason"],
                })
        result["available_loras"].sort(
            key=lambda x: (
                0 if "pika_h3_flex" in x["filename"].lower() else (1 if "fl2v_turbo_8step" in x["filename"].lower() else 2),
                x["filename"].lower(),
            )
        )

    # 4. Scan text_encoders/ (discovers official + community uncensored/heretic INT8 ConvRot variants!)
    te_dir = models_dir / "text_encoders"
    if te_dir.is_dir():
        # Penetration: rglob covers custom subfolders under text_encoders/.
        for p in sorted(te_dir.rglob("*.safetensors")):
            if p.stat().st_size < 100 * 1024 * 1024:
                continue
            th = inspect_text_encoder_header(p, gpu_cc=gpu_cc)
            if th["valid"]:
                name_low = p.name.lower()
                is_official = name_low == "qwen3vl_32b_minimax_h3_int8_convrot.safetensors"
                # arch 用于前端下拉隔离：H3 视频/生图底座共用 Qwen3-VL 32B；
                # 2B/4B 通用 Qwen3-VL 编码器隐藏维不是 5120，必须配 Plato Key；
                # Ideogram 底座用 8B（其 header 校验在 catalog 分支放行，不在此扫描列表）。
                # 位数按边界识别，避免 "32b" 命中 "2b" 子串把 32B 编码器误标成 Plato 2B。
                _small_qwen_b = re.search(r"(?:^|[^0-9])(?:2b|4b)(?:[^0-9]|$)", name_low) is not None
                is_small_qwen = "qwen3" in name_low and _small_qwen_b and "h3" not in name_low and "32b" not in name_low
                _ideogram_8b = re.search(r"(?:^|[^0-9])8b(?:[^0-9]|$)", name_low) is not None
                arch = "h3_plato" if is_small_qwen else ("ideogram_8b" if (_ideogram_8b or "ideogram" in name_low) else "h3_32b")
                te_meta = catalog_by_norm.get(normalize_catalog_key(p.name)) or {}
                if te_meta.get("category") != "text_encoders":
                    te_meta = {}
                result["available_text_encoders"].append({
                    "filename": p.name,
                    "size_gb": round(p.stat().st_size / (1024**3), 2),
                    "is_official": is_official,
                    "label": "官方 Qwen3-VL 32B INT8" if is_official else (te_meta.get("name") or p.name),
                    "arch": arch,
                    "needs_plato_key": arch == "h3_plato",
                })
            elif th["is_h3"] and th["reason"]:
                result["incompatible_dit"].append({
                    "filename": f"text_encoders/{p.name}",
                    "size_gb": round(p.stat().st_size / (1024**3), 2),
                    "role": "text_encoder",
                    "precision": "other",
                    "compatible": False,
                    "reason": th["reason"],
                })
        result["available_text_encoders"].sort(key=lambda x: (0 if x["is_official"] else 1, x["filename"].lower()))

    # 5. Scan 2D Image VAEs
    vae_dir = models_dir / "vae"
    if vae_dir.is_dir():
        # Penetration: 2D image VAE may be nested in a custom subfolder.
        # Match by normalized identity so a re-revisioned / renamed VAE file
        # still lights up the dropdown, and report the ACTUAL filename so the
        # frontend option value resolves via abs_model_path().
        vae_by_norm: dict[str, Path] = {}
        for p in vae_dir.rglob("*.safetensors"):
            nk = normalize_catalog_key(p.name)
            if nk:
                vae_by_norm.setdefault(nk, p)
        for fname, label in (
            ("ostris_h3_image_vae_fp16.safetensors", "Ostris 2D Image VAE (推荐去网格)"),
            ("minimax_h3_image_vae_fp16.safetensors", "官方 MiniMax H3 Image 2D VAE"),
        ):
            nk = normalize_catalog_key(fname)
            p = vae_by_norm.get(nk)
            if p and p.is_file() and _read_safetensors_header(p)[0] is not None:
                result["available_image_vaes"].append({
                    "filename": p.name,
                    "label": label,
                    "size_gb": round(p.stat().st_size / (1024**3), 2),
                })

    cat_map = {c["id"]: c["installed"] for c in result["catalog"]}
    qwen_ok = len(result["available_text_encoders"]) > 0
    # tela v0.4.6+/v0.4.21 bundles full FP16/F32 encoder inside video_vae_int8_convrot (saves 4.8 GB)
    vid_vae_ok = cat_map.get("video_vae_int8", False)
    audio_vae_ok = cat_map.get("audio_vae_fp32", False)
    core_ready = qwen_ok and vid_vae_ok and audio_vae_ok

    has_any_dit = len(result["available_dit"]) > 0
    has_ref2va_dit = any(d["role"] in ("ref2va", "general", "remake_swap", "remake_edit") for d in result["available_dit"])
    has_h3_image = any(d["role"] == "image" for d in result["available_dit"])
    has_viggle_swap = any(d["role"] == "remake_swap" for d in result["available_dit"])
    has_viggle_edit = any(d["role"] == "remake_edit" for d in result["available_dit"])

    result["core_ready"] = core_ready
    result["has_h3_image_dit"] = has_h3_image
    result["has_viggle_remake_swap"] = has_viggle_swap
    result["has_viggle_remake_edit"] = has_viggle_edit
    result["has_relayvsr_ckpt"] = any(u["family"] == "relayvsr" for u in result["available_upscalers"])
    result["has_relayvsr_vae"] = any(v["family"] == "relayvsr" for v in result["available_upscaler_vaes"])
    result["has_seedvr2_3b_ckpt"] = any(u["family"] == "seedvr2" and u["variant"] == "3b" for u in result["available_upscalers"])
    result["has_seedvr2_7b_ckpt"] = any(u["family"] == "seedvr2" and u["variant"] == "7b" for u in result["available_upscalers"])
    result["has_seedvr2_vae"] = any(v["family"] == "seedvr2" for v in result["available_upscaler_vaes"])
    # tela Codecs constructor always validates video_vae + audio_vae even for stills!
    result["ready_for_image"] = core_ready and has_any_dit
    result["ready_for_video"] = core_ready and has_any_dit
    result["ready_for_swap"] = core_ready and has_ref2va_dit
    return result
