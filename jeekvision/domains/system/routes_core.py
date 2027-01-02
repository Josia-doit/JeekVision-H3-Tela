# -*- coding: utf-8 -*-
"""核心路由：首页 / 状态 / 任务 / 日志（含 SSE 流）/ ping / 重开窗口。"""
from __future__ import annotations

from jeekvision.core.state import APP_VERSION
from jeekvision.core.web_assemble import render_index
from typing import Any

from jeekvision.core.runlog import DEBUG_LOG_FILE
from jeekvision.core.state import DEFAULT_SPILL_DIR
from jeekvision.domains.system.models import DeleteLogsReq
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse

from fastapi import APIRouter, HTTPException, UploadFile

from jeekvision.core.media import IMAGE_SIZE_MAP
from jeekvision.core.state import PACKAGE_DIR
from pathlib import Path

from jeekvision.core.state import ROOT_DIR
from jeekvision.core.state import RUN_LOG_DIR
from jeekvision.core.tasks import TASKS
from jeekvision.core.media import VIDEO_SIZE_MAP
from jeekvision.domains.system.updateops import _build_update_local_meta
from jeekvision.core.runlog import _ensure_run_log_dir
from jeekvision.core.llm import _llm_configured
from jeekvision.core.modelscan import _merge_model_scans
from jeekvision.core.launch import _open_app_window
from jeekvision.core.launch import _runtime_url
import asyncio

from jeekvision.core.tools import check_cuda_runtime_details
from jeekvision.core.vram import compute_vram_budget_presets
import datetime

from jeekvision.core.gpuenv import enumerate_nvidia_gpus
from jeekvision.core.tools import find_tool
from jeekvision.core.gpuenv import get_active_gpu_device
from jeekvision.core.engine import get_cached_doctor
from jeekvision.core.gpuenv import inspect_nvidia_driver
import json

from jeekvision.core.gpuenv import list_windows_drives
from jeekvision.core.config import load_config
import os

import queue

from jeekvision.core import state

import subprocess

import sys

from jeekvision import sysmon

import threading

import time

router = APIRouter()


@router.get("/", response_class=HTMLResponse)
def index_page() -> HTMLResponse:
    return HTMLResponse(
        render_index(),
        headers={"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache"},
    )


@router.get("/api/status")
def api_status() -> dict[str, Any]:
    cfg = load_config()
    models_path = Path(cfg["models_dir"]) if cfg.get("models_dir") else None
    cuda_info = check_cuda_runtime_details()
    gpus = enumerate_nvidia_gpus()
    active_dev = get_active_gpu_device(cfg, gpus=gpus)
    drv_info = inspect_nvidia_driver(device=active_dev)
    ffmpeg_path = find_tool("ffmpeg")
    ffprobe_path = find_tool("ffprobe")
    doctor = get_cached_doctor(cfg.get("models_dir", ""), max_age=8.0, device=active_dev)
    all_dirs = [str(p) for p in (cfg.get("model_dirs") or [cfg.get("models_dir", "")])]
    scan = _merge_model_scans(all_dirs, gpu_cc=doctor.get("gpu_cc", 0))
    # Local single-user app: echo the saved key so the settings form can refill it on next open.
    safe_cfg = dict(cfg)
    safe_cfg["gpu_device"] = active_dev
    safe_cfg["has_llm_key"] = bool((cfg.get("llm_api_key") or "").strip())
    safe_cfg["llm_api_key"] = (cfg.get("llm_api_key") or "").strip()
    return {
        "version": APP_VERSION,
        "config": safe_cfg,
        "llm_enabled": _llm_configured(cfg),
        "video_size_map": VIDEO_SIZE_MAP,
        "image_size_map": {f"{a}|{m}": sz for (a, m), sz in IMAGE_SIZE_MAP.items()},
        "env": {
            "root_dir": str(ROOT_DIR),
            "spill_default_dir": str(DEFAULT_SPILL_DIR),
            "cpu_name": sysmon.cpu_name(),
            "cpu_cores": os.cpu_count() or 0,
            "ram_total_gb": doctor["ram_total_gb"],
            "ram_avail_gb": doctor["ram_avail_gb"],
            "commit_total_gb": doctor["commit_total_gb"],
            "commit_avail_gb": doctor["commit_avail_gb"],
            "pagefile_gb": doctor["pagefile_gb"],
            "tela_exe_ok": state.TELA_EXE.is_file(),
            "cublas_ok": cuda_info["ok"],
            "cuda_missing_dlls": cuda_info["missing_dlls"],
            "driver": drv_info,
            "gpus": gpus,
            "active_gpu_device": active_dev,
            "cuda_visible_devices": os.environ.get("CUDA_VISIBLE_DEVICES", "").strip(),
            "ffmpeg_ok": bool(ffmpeg_path and ffprobe_path),
            "ffmpeg_path": ffmpeg_path,
            "doctor": doctor,
            "vram_presets": compute_vram_budget_presets(
                float(doctor.get("vram_total_gb") or 0.0),
                float(doctor.get("vram_free_gb") or 0.0),
            ),
            "drives": list_windows_drives(),
        },
        "models": scan,
        "update": _build_update_local_meta(cfg, doctor),
        "task": {
            "running": TASKS.running,
            "task_type": TASKS.task_type,
            "title": TASKS.title,
            "progress_text": TASKS.progress_text,
            "progress_pct": TASKS.effective_progress_pct(),
            "elapsed_sec": TASKS.live_elapsed()[0],
            "elapsed_text": TASKS.live_elapsed()[1],
            "phase_label": TASKS.phase_elapsed()[0],
            "phase_elapsed_text": TASKS.phase_elapsed()[1],
            "last_error": TASKS.last_error,
            "last_result": TASKS.last_result,
            "run_meta": TASKS.run_meta,
        },
    }


@router.get("/api/task")
def api_task_state() -> dict[str, Any]:
    elapsed_sec, elapsed_text = TASKS.live_elapsed()
    phase_label, phase_elapsed_text = TASKS.phase_elapsed()
    return {
        "running": TASKS.running,
        "run_seq": TASKS.run_seq,
        "task_type": TASKS.task_type,
        "title": TASKS.title,
        "progress_text": TASKS.progress_text,
        "progress_pct": TASKS.effective_progress_pct(),
        "elapsed_sec": elapsed_sec,
        "elapsed_text": elapsed_text,
        "phase_label": phase_label,
        "phase_elapsed_text": phase_elapsed_text,
        "last_error": TASKS.last_error,
        "last_result": TASKS.last_result,
        "run_meta": TASKS.run_meta,
    }


@router.post("/api/task/cancel")
def api_task_cancel() -> dict[str, Any]:
    TASKS.cancel()
    return {"ok": True}


@router.get("/api/logs/full")
def api_logs_full() -> dict[str, Any]:
    return {"lines": list(TASKS.history), "log_file": str(DEBUG_LOG_FILE)}


@router.get("/api/logs/dir")
def api_logs_dir() -> dict[str, Any]:
    """List persisted per-run logs (newest first) for in-app inspection."""
    _ensure_run_log_dir()
    files: list[dict[str, Any]] = []
    try:
        for p in sorted(RUN_LOG_DIR.glob("*.log"), key=lambda x: x.stat().st_mtime, reverse=True):
            st = p.stat()
            files.append({
                "name": p.name,
                "size": st.st_size,
                "mtime": datetime.datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds"),
            })
    except OSError:
        pass
    return {
        "dir": str(RUN_LOG_DIR),
        "latest": str(TASKS.current_run_log) if TASKS.current_run_log else "",
        "files": files,
    }


@router.get("/api/logs/file")
def api_logs_file(name: str) -> dict[str, Any]:
    """Read one persisted run log by basename (no path traversal)."""
    safe = Path(name).name
    if not safe or safe != name or not safe.endswith(".log"):
        raise HTTPException(status_code=400, detail="无效日志文件名")
    target = RUN_LOG_DIR / safe
    if not target.is_file():
        raise HTTPException(status_code=404, detail="日志文件不存在")
    try:
        content = target.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"读取日志失败：{exc}")
    return {"name": safe, "content": content}


@router.post("/api/logs/open")
def api_logs_open() -> dict[str, Any]:
    """Open the log directory in the OS file explorer."""
    _ensure_run_log_dir()
    try:
        if os.name == "nt":
            subprocess.Popen(["explorer", str(RUN_LOG_DIR)])
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(RUN_LOG_DIR)])
        else:
            subprocess.Popen(["xdg-open", str(RUN_LOG_DIR)])
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"打开日志目录失败：{exc}")
    return {"ok": True, "dir": str(RUN_LOG_DIR)}


@router.post("/api/logs/delete")
def api_logs_delete(req: DeleteLogsReq) -> dict[str, Any]:
    """删除归档运行日志：单条 / 一周前 / 全部。正在写入的当前日志会被跳过。"""
    mode = (req.mode or "single").strip().lower()
    if mode not in ("single", "old", "all"):
        raise HTTPException(status_code=400, detail="无效的删除模式")
    cutoff = time.time() - 7 * 24 * 3600

    targets: list[Path] = []
    if mode == "single":
        name = (req.name or "").strip()
        safe = Path(name).name
        if not safe or safe != name or not safe.endswith(".log"):
            raise HTTPException(status_code=400, detail="无效的日志文件名")
        candidate = RUN_LOG_DIR / safe
        if not candidate.is_file():
            raise HTTPException(status_code=404, detail="日志文件不存在")
        targets = [candidate]
    else:
        try:
            for p in RUN_LOG_DIR.glob("*.log"):
                if not p.is_file():
                    continue
                if mode == "old" and p.stat().st_mtime >= cutoff:
                    continue
                targets.append(p)
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"扫描日志失败：{exc}")

    current = TASKS.current_run_log.resolve() if TASKS.current_run_log else None
    deleted: list[str] = []
    skipped: list[str] = []
    freed = 0
    for p in targets:
        # 正在写入的日志跳过，避免删文件后写出错（Windows 上被占用也会失败）。
        if current is not None:
            try:
                if p.resolve() == current:
                    skipped.append(p.name)
                    continue
            except OSError:
                pass
        try:
            freed += p.stat().st_size
            p.unlink()
            deleted.append(p.name)
        except OSError:
            skipped.append(p.name)
    return {"ok": True, "deleted": deleted, "skipped": skipped, "freed_bytes": freed}


@router.get("/api/logs/stream")
async def api_logs_stream() -> StreamingResponse:
    q: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=500)
    # Replay only the latest 450 log lines so live HUD frames/status are never evicted by queue.Full
    for old_line in list(TASKS.history)[-450:]:
        try:
            q.put_nowait({"line": old_line})
        except queue.Full:
            break
    if TASKS.hud_lines:
        try:
            q.put_nowait({"hud_lines": list(TASKS.hud_lines)})
        except queue.Full:
            pass
    if TASKS.hud_status:
        try:
            q.put_nowait({"hud_status": TASKS.hud_status})
        except queue.Full:
            pass
    if TASKS.run_meta:
        try:
            q.put_nowait({"run_meta": TASKS.run_meta})
        except queue.Full:
            pass
    TASKS.subscribers.append(q)

    async def event_gen():
        try:
            while True:
                try:
                    ev = q.get_nowait()
                    yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
                except queue.Empty:
                    yield ": ping\n\n"
                    await asyncio.sleep(0.15)
        finally:
            if q in TASKS.subscribers:
                TASKS.subscribers.remove(q)

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@router.get("/api/ping")
def api_ping() -> dict[str, Any]:
    """Lightweight liveness probe for the standalone window."""
    return {"ok": True, "ts": int(time.time())}


@router.get("/api/reopen-window")
def api_reopen_window() -> dict[str, Any]:
    """Re-open the standalone app window without restarting the service."""
    url = _runtime_url()
    threading.Thread(target=_open_app_window, args=(url,), daemon=True).start()
    return {"ok": True, "url": url}
