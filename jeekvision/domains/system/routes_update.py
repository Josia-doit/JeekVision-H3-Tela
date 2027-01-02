# -*- coding: utf-8 -*-
"""系统管理 API 路由：自更新与应用生命周期。函数体自 app.py 原样迁入；共享实现仍由 jeekvision.app 提供。"""
from fastapi import APIRouter

from jeekvision.domains.system.models import (
    UpdatePrepareReq, UpdateRollbackReq, UpdateSkipReq,
)
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from jeekvision.updater import BACKUP_NAME_RE, GITHUB_RELEASES_URL, TELA_RELEASES_URL, UPDATE_RESTART_EXIT_CODE, PLAIN_RESTART_EXIT_CODE, apply_pending_update, check_remote_release, create_backup, download_release_archive, evaluate_tela_compatibility, get_update_paths, is_git_repo, list_backups, load_cached_check, mark_last_result_seen, normalize_update_mirror, read_last_result, save_cached_check, stage_archive_for_apply, validate_update_archive
from pathlib import Path
from typing import Any
import os

# 共享实现仍由 app.py 提供（后续逐步沉到 core/）
from jeekvision.core.state import (
    APP_VERSION,
    BEST_TELA_VERSION,
    RECOMMENDED_TELA_VERSION,
    ROOT_DIR,
)
from jeekvision.core.config import (
    load_config,
    save_config,
)
# 以下为计划编译 / worker / TASKS 等生成机制（P2 后续阶段迁出）
from jeekvision.core.tasks import TASKS
from jeekvision.domains.system.envops import (
    _worker_fix_all_env,
    _worker_fix_cublas,
    _worker_fix_ffmpeg,
)
from jeekvision.domains.system.updateops import (
    _build_update_local_meta,
    _enrich_update_check_response,
    _schedule_server_exit,
    _worker_prepare_update,
)

router = APIRouter()


@router.get("/api/update/status")
def api_update_status() -> dict[str, Any]:
    cfg = load_config()
    meta = _build_update_local_meta(cfg)
    cached = load_cached_check(ROOT_DIR, max_age_sec=0)
    if cached and cached.get("current_version") == APP_VERSION:
        meta["last_check"] = _enrich_update_check_response(cached, cfg)
    else:
        meta["last_check"] = None
    return meta


@router.get("/api/update/check")
def api_update_check(force: bool = False) -> dict[str, Any]:
    cfg = load_config()
    mirror = str(cfg.get("update_mirror") or "")
    if not force:
        cached = load_cached_check(ROOT_DIR)
        if cached and cached.get("ok") and cached.get("current_version") == APP_VERSION:
            return _enrich_update_check_response(cached, cfg)
    res = check_remote_release(
        current_version=APP_VERSION,
        default_min_tela=RECOMMENDED_TELA_VERSION,
        default_best_tela=BEST_TELA_VERSION,
        mirror=mirror,
        timeout=8.0,
    )
    if res.get("ok"):
        save_cached_check(ROOT_DIR, res)
    return _enrich_update_check_response(res, cfg)


@router.post("/api/update/prepare")
def api_update_prepare(req: UpdatePrepareReq | None = None) -> dict[str, Any]:
    if TASKS.running:
        raise HTTPException(status_code=409, detail="当前有任务正在运行，请等待完成后再更新。")
    if is_git_repo(ROOT_DIR):
        raise HTTPException(
            status_code=400,
            detail="检测到当前目录为 Git 仓库，请使用 git pull 更新，避免覆盖本地代码库。",
        )
    mirror_override = req.mirror if req is not None else None
    if mirror_override is not None:
        try:
            normalize_update_mirror(mirror_override)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    TASKS.start_task(
        "update",
        "下载并校验 吉客视界 新版本",
        _worker_prepare_update,
        mirror_override,
    )
    return {"ok": True}


@router.post("/api/update/rollback")
def api_update_rollback(req: UpdateRollbackReq) -> dict[str, Any]:
    if TASKS.running:
        raise HTTPException(status_code=409, detail="当前有任务正在运行，请等待完成后再回滚。")
    if is_git_repo(ROOT_DIR):
        raise HTTPException(
            status_code=400,
            detail="检测到当前目录为 Git 仓库，请直接使用 git 命令切换版本。",
        )
    raw_name = Path((req.backup_name or "").strip()).name
    if not raw_name or not BACKUP_NAME_RE.match(raw_name):
        raise HTTPException(status_code=400, detail="备份文件名无效。")
    paths = get_update_paths(ROOT_DIR)
    backup_path = (paths["backups_dir"] / raw_name).resolve()
    if not backup_path.is_file() or not backup_path.is_relative_to(paths["backups_dir"].resolve()):
        raise HTTPException(status_code=404, detail="找不到指定的历史版本备份。")

    m = BACKUP_NAME_RE.match(raw_name)
    target_ver = m.group(1) if m else "0.0.0"
    try:
        safety_backup = create_backup(ROOT_DIR, APP_VERSION)
        pending = stage_archive_for_apply(
            ROOT_DIR,
            backup_path,
            action="rollback",
            from_version=APP_VERSION,
            to_version=target_ver,
            backup_zip=safety_backup,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"准备回滚包失败：{exc}") from exc

    return {
        "ok": True,
        "ready_to_restart": True,
        "from_version": APP_VERSION,
        "to_version": target_ver,
        "file_count": pending["file_count"],
        "supervised": os.environ.get("TELA_SUPERVISED") == "1",
    }


@router.post("/api/app/quit")
def api_app_quit() -> dict[str, Any]:
    """主窗口"退出程序"：无运行中任务时干净关闭服务。

    退出码 0 不等于 supervisor 的更新重启码 42，因此 run_jeekvision.py 的监管循环
    不会拉起新 worker，整个程序（含黑色终端）随之结束。有任务在跑时返回 409，
    避免生成中途被掐断。
    """
    if TASKS.running:
        raise HTTPException(status_code=409, detail="有任务正在运行，请先停止任务再退出。")
    _schedule_server_exit(0, delay_sec=0.3)
    return {"ok": True, "message": "吉客视界正在退出…"}


@router.post("/api/app/close")
def api_app_close() -> dict[str, Any]:
    """设置页「关闭程序」：退出码 0（supervisor 不重启，整个 cmd 结束），并精确关闭本程序
    的前端窗口。_close_app_window 按 WebView2 宿主标记或专用 --user-data-dir 匹配，
    只关本程序窗口，不会杀掉用户自己的浏览器。有任务在跑时返回 409，避免生成中途被掐断。
    """
    if TASKS.running:
        raise HTTPException(status_code=409, detail="有任务正在运行，请先停止任务再关闭程序。")
    _schedule_server_exit(0, delay_sec=0.3, close_window=True)
    return {"ok": True, "message": "吉客视界正在关闭…"}


@router.post("/api/app/restart")
def api_app_restart() -> dict[str, Any]:
    """设置页「重启程序」：以纯重启退出码 43 结束 worker，supervisor 不应用任何更新、
    直接重新拉起 worker；新 worker 会重新打开前端 --app 窗口并加载页面，等效于
    "重新运行 cmd + 刷新页面"。非监管模式（直接 python -m jeekvision.app）下 supervisor
    不在，无法自动拉起，返回 supervised=False 让前端提示手动重启。
    """
    if TASKS.running:
        raise HTTPException(status_code=409, detail="有任务正在运行，请先停止任务再重启程序。")
    supervised = os.environ.get("TELA_SUPERVISED") == "1"
    if not supervised:
        return {
            "ok": True,
            "restarting": False,
            "supervised": False,
            "message": "当前为非监管启动模式，无法自动重启，请手动重新启动 吉客视界。",
        }
    _schedule_server_exit(PLAIN_RESTART_EXIT_CODE, delay_sec=0.35, close_window=True)
    return {
        "ok": True,
        "restarting": True,
        "supervised": True,
        "close_window": True,
        "message": "正在重启程序，稍后会自动打开新窗口…",
    }


@router.post("/api/update/restart")
def api_update_restart() -> dict[str, Any]:
    if TASKS.running:
        raise HTTPException(status_code=409, detail="当前有任务正在运行，请等待完成后再重启应用更新。")
    paths = get_update_paths(ROOT_DIR)
    if not paths["pending_file"].is_file():
        raise HTTPException(status_code=400, detail="没有已校验就绪的待应用更新。")

    supervised = os.environ.get("TELA_SUPERVISED") == "1"
    if supervised:
        # 先关掉本程序的前端 --app 窗口，再由 supervisor 应用更新并重启 worker；
        # 新 worker 启动后会重新打开前端窗口，加载新版本页面。
        _schedule_server_exit(UPDATE_RESTART_EXIT_CODE, delay_sec=0.35, close_window=True)
        return {
            "ok": True,
            "restarting": True,
            "supervised": True,
            "close_window": True,
            "message": "正在关闭窗口并应用更新，重启后会自动打开新窗口...",
        }

    # Unsupervised launch (e.g. `python -m jeekvision.app` directly): apply files safely right now, then stop.
    res = apply_pending_update(ROOT_DIR, skip_pip=False)
    if not res.get("ok"):
        raise HTTPException(status_code=500, detail=res.get("error") or "应用更新失败。")
    _schedule_server_exit(0, delay_sec=0.45)
    return {
        "ok": True,
        "restarting": False,
        "supervised": False,
        "applied": True,
        "to_version": res.get("to_version") or "",
        "message": "更新已安装完成，请重新启动 吉客视界 后刷新页面。",
    }


@router.post("/api/update/skip")
def api_update_skip(req: UpdateSkipReq) -> dict[str, Any]:
    cfg = load_config()
    cfg["skipped_update_version"] = (req.version or "").strip().lstrip("vV")[:32]
    save_config(cfg)
    return {"ok": True, "skipped_update_version": cfg["skipped_update_version"]}


@router.post("/api/update/ack-result")
def api_update_ack_result() -> dict[str, Any]:
    mark_last_result_seen(ROOT_DIR)
    return {"ok": True}


@router.post("/api/fix-cublas")
def api_fix_cublas() -> dict[str, Any]:
    TASKS.start_task("env_fix", "自动补齐 CUDA 运行库", _worker_fix_cublas)
    return {"ok": True}


@router.post("/api/fix-ffmpeg")
def api_fix_ffmpeg() -> dict[str, Any]:
    TASKS.start_task("env_fix", "自动配置免安装 FFmpeg", _worker_fix_ffmpeg)
    return {"ok": True}


@router.post("/api/fix-all-env")
def api_fix_all_env() -> dict[str, Any]:
    TASKS.start_task("env_fix", "一键自动补齐 CUDA 运行库与 FFmpeg", _worker_fix_all_env)
    return {"ok": True}
