# -*- coding: utf-8 -*-
"""模型下载与量化 worker、部分缓存目录扫描。"""
from __future__ import annotations

from typing import Any

from pathlib import Path

from jeekvision.core.tasks import TASKS
from jeekvision.core.modelscan import _effective_catalog
from jeekvision.domains.system.envops import _ensure_download_sdks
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

from jeekvision.domains.system.envops import _worker_fix_cublas
from jeekvision.domains.system.envops import _worker_fix_ffmpeg
from jeekvision.core.tools import check_cuda_runtime_details
from jeekvision.core.tools import find_tool
import re

import shutil

from jeekvision.core import state

import sys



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


def _partial_cache_dirs(cfg: dict[str, Any]) -> list[str]:
    return [str(p) for p in (cfg.get("model_dirs") or [cfg.get("models_dir", "")]) if str(p).strip()]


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
        str(state.TELA_EXE),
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
