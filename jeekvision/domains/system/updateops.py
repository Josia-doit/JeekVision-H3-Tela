# -*- coding: utf-8 -*-
"""自更新支撑：本地更新元数据、远端检查响应增强、更新准备 worker、计划内退出。"""
from __future__ import annotations

from jeekvision.core.state import APP_VERSION
from typing import Any

from jeekvision.core.state import BEST_TELA_VERSION
from jeekvision.updater import (
    BACKUP_NAME_RE,
    GITHUB_RELEASES_URL,
    TELA_RELEASES_URL,
    UPDATE_RESTART_EXIT_CODE,
    PLAIN_RESTART_EXIT_CODE,
    apply_pending_update,
    check_remote_release,
    create_backup,
    download_release_archive,
    evaluate_tela_compatibility,
    get_update_paths,
    is_git_repo,
    list_backups,
    load_cached_check,
    mark_last_result_seen,
    normalize_update_mirror,
    read_last_result,
    save_cached_check,
    stage_archive_for_apply,
    validate_update_archive,
)

from pathlib import Path

from jeekvision.core.state import RECOMMENDED_TELA_VERSION
from jeekvision.core.state import ROOT_DIR
from jeekvision.core.tasks import TASKS
from jeekvision.core.state import TELA_RELEASES_URL
from jeekvision.core.launch import _close_app_window
from jeekvision.core.engine import get_tela_version
from jeekvision.core.config import load_config
import os

import re

from jeekvision.core import state

import sys

import threading

import time



def _build_update_local_meta(cfg: dict[str, Any], doctor: dict[str, Any] | None = None) -> dict[str, Any]:
    paths = get_update_paths(ROOT_DIR)
    cached = load_cached_check(ROOT_DIR, max_age_sec=0)
    last_res = read_last_result(ROOT_DIR)
    unseen_res = last_res if (last_res and not last_res.get("seen")) else None
    git_managed = is_git_repo(ROOT_DIR)
    supervised = os.environ.get("TELA_SUPERVISED") == "1"
    pending_apply = paths["pending_file"].is_file()
    local_tela = (doctor or {}).get("tela_version") if isinstance(doctor, dict) else get_tela_version()
    tela_exists = (doctor or {}).get("tela_exists") if isinstance(doctor, dict) else state.TELA_EXE.is_file()
    min_tela = (
        str(cached.get("min_tela_version") or RECOMMENDED_TELA_VERSION)
        if (cached and cached.get("update_available"))
        else RECOMMENDED_TELA_VERSION
    )
    best_tela = (
        str(cached.get("best_tela_version") or BEST_TELA_VERSION)
        if (cached and cached.get("update_available"))
        else BEST_TELA_VERSION
    )
    tela_compat = evaluate_tela_compatibility(
        str(local_tela or ""),
        bool(tela_exists),
        min_tela_version=min_tela,
        best_tela_version=best_tela,
    )
    # 本版程序开发时实际使用的引擎版本，固定值，不随 release notes 覆盖。
    tela_compat["dev_version"] = BEST_TELA_VERSION
    return {
        "current_version": APP_VERSION,
        "git_managed": git_managed,
        "supervised": supervised,
        "pending_apply": pending_apply,
        "auto_check_update": cfg.get("auto_check_update", True) is not False,
        "update_mirror": cfg.get("update_mirror", ""),
        "skipped_update_version": cfg.get("skipped_update_version", ""),
        "backups": list_backups(ROOT_DIR),
        "unseen_result": unseen_res,
        "tela_compat": tela_compat,
        "releases_url": GITHUB_RELEASES_URL,
        "tela_releases_url": TELA_RELEASES_URL,
    }


def _enrich_update_check_response(
    raw: dict[str, Any],
    cfg: dict[str, Any],
) -> dict[str, Any]:
    res = dict(raw)
    git_managed = is_git_repo(ROOT_DIR)
    supervised = os.environ.get("TELA_SUPERVISED") == "1"
    skipped_ver = str(cfg.get("skipped_update_version") or "").strip().lstrip("vV")
    latest_ver = str(res.get("latest_version") or "").strip().lstrip("vV")
    update_avail = bool(res.get("update_available"))
    has_sha = bool(res.get("has_verified_sha256"))
    has_asset = bool(res.get("asset_url"))

    local_tela = get_tela_version()
    tela_exists = state.TELA_EXE.is_file()
    min_tela = str(res.get("min_tela_version") or RECOMMENDED_TELA_VERSION)
    best_tela = str(res.get("best_tela_version") or BEST_TELA_VERSION)
    if not update_avail:
        min_tela = RECOMMENDED_TELA_VERSION
        best_tela = BEST_TELA_VERSION

    res["current_version"] = APP_VERSION
    res["git_managed"] = git_managed
    res["supervised"] = supervised
    res["skipped"] = bool(update_avail and skipped_ver and latest_ver == skipped_ver)
    res["can_self_update"] = bool(update_avail and not git_managed and has_sha and has_asset)
    if update_avail and git_managed:
        res["block_reason"] = "检测到当前目录为 Git 仓库，请使用 git pull 更新，避免覆盖本地代码库。"
    elif update_avail and not has_asset:
        res["block_reason"] = "该版本未附带标准 Release 压缩包，请前往 GitHub Releases 手动下载。"
    elif update_avail and not has_sha:
        res["block_reason"] = "缺少官方 SHA-256 校验值，已拒绝自动覆盖，请前往 GitHub Releases 手动核对下载。"
    else:
        res["block_reason"] = ""
    res["pending_apply"] = get_update_paths(ROOT_DIR)["pending_file"].is_file()
    res["backups"] = list_backups(ROOT_DIR)
    res["tela_compat"] = evaluate_tela_compatibility(
        local_tela,
        tela_exists,
        min_tela_version=min_tela,
        best_tela_version=best_tela,
    )
    res["tela_compat"]["dev_version"] = BEST_TELA_VERSION
    return res


def _worker_prepare_update(mirror_override: str | None) -> dict[str, Any]:
    if is_git_repo(ROOT_DIR):
        raise RuntimeError("检测到当前目录为 Git 仓库，请使用 git pull 更新，避免覆盖本地代码库。")

    cfg = load_config()
    mirror = normalize_update_mirror(
        mirror_override if mirror_override is not None else str(cfg.get("update_mirror") or "")
    )
    # 更新进度分阶段：核对 1% → 下载 5~80% → 校验 83% → 备份 88% → 解压 94% → 就绪 100%。
    # 供前端「居中悬浮下载安装进度窗」读取真实百分比。
    TASKS.progress_pct = 1.0
    TASKS.log("→ 正在核对 GitHub 最新正式版元数据与官方 SHA-256 校验值...")
    info = check_remote_release(
        current_version=APP_VERSION,
        default_min_tela=RECOMMENDED_TELA_VERSION,
        default_best_tela=BEST_TELA_VERSION,
        mirror=mirror,
        timeout=12.0,
    )
    if not info.get("ok"):
        # 安装阶段二次核对偶发 TLS 中断时，回退复用「立即检查」刚拿到的缓存结果。
        # 该缓存含 GitHub 官方 SHA-256，且 6 小时内有效；校验仍在下方强制执行，安全不降级。
        cached = load_cached_check(ROOT_DIR)
        can_reuse = bool(
            cached and cached.get("ok")
            and cached.get("current_version") == APP_VERSION
            and cached.get("update_available")
            and cached.get("asset_url")
            and re.fullmatch(r"[0-9a-f]{64}", str(cached.get("expected_sha256") or ""))
        )
        if can_reuse:
            TASKS.log("  ⚠ 实时核对失败，改用刚才检查到的版本信息（含官方 SHA-256），继续下载。")
            info = cached
        else:
            raise RuntimeError(info.get("error") or "暂时无法连接 GitHub 获取更新信息。")
    if not info.get("update_available"):
        TASKS.log(f"✓ 当前已是最新版本 v{APP_VERSION}，无需更新。")
        TASKS.progress_pct = 100.0
        return {
            "kind": "update",
            "ready_to_restart": False,
            "already_latest": True,
            "from_version": APP_VERSION,
            "to_version": info.get("latest_version") or APP_VERSION,
        }
    if not info.get("asset_url") or not info.get("asset_name"):
        raise RuntimeError("最新版本缺少标准 Release 压缩包，请前往 GitHub 手动下载。")
    if not info.get("has_verified_sha256"):
        raise RuntimeError("缺少官方 SHA-256 校验值，已拒绝自动覆盖，请前往 GitHub Releases 手动核对下载。")

    latest_ver = str(info["latest_version"])
    expected_sha = str(info["expected_sha256"])
    paths = get_update_paths(ROOT_DIR)
    archive_path = paths["updates_dir"] / Path(str(info["asset_name"])).name

    def _update_download_progress(pct: int) -> None:
        # 下载映射到 5~80%，给后续校验/备份/解压留出行程。
        TASKS.progress_pct = 5.0 + (max(0, min(100, pct)) / 100.0) * 75.0

    download_release_archive(
        str(info["asset_url"]),
        archive_path,
        mirror=mirror,
        log_cb=TASKS.log,
        cancel_cb=lambda: TASKS.cancel_flag,
        progress_cb=_update_download_progress,
    )

    TASKS.progress_pct = 83.0
    TASKS.log(f"→ 正在校验压缩包 SHA-256 与白名单路径安全 ({expected_sha[:12]}…)...")
    validate_update_archive(archive_path, expected_sha256=expected_sha, require_core_files=True)
    TASKS.log("  ✓ SHA-256 与白名单路径校验通过！")

    TASKS.progress_pct = 88.0
    TASKS.log(f"→ 正在备份当前版本 v{APP_VERSION}（不触碰配置文件、模型与输出作品）...")
    backup_zip = create_backup(ROOT_DIR, APP_VERSION)
    TASKS.log(f"  ✓ 旧版备份已保存：{backup_zip.name}")

    TASKS.progress_pct = 94.0
    TASKS.log("→ 正在安全解压到更新暂存区...")
    pending = stage_archive_for_apply(
        ROOT_DIR,
        archive_path,
        action="apply_update",
        from_version=APP_VERSION,
        to_version=latest_ver,
        backup_zip=backup_zip,
        expected_sha256=expected_sha,
    )
    TASKS.progress_pct = 99.0
    TASKS.log(f"✓ 更新包 v{latest_ver} 已校验并准备就绪，即将安全重启应用更新...")
    return {
        "kind": "update",
        "ready_to_restart": True,
        "from_version": APP_VERSION,
        "to_version": latest_ver,
        "backup_name": backup_zip.name,
        "file_count": pending["file_count"],
        "requirements_changed": pending["requirements_changed"],
        "supervised": os.environ.get("TELA_SUPERVISED") == "1",
    }


def _schedule_server_exit(exit_code: int, delay_sec: float = 0.35, close_window: bool = False) -> None:
    state._EXIT_CODE_OVERRIDE = int(exit_code)

    def _trigger() -> None:
        time.sleep(delay_sec)
        if close_window:
            # 更新重启：精确关闭本程序的前端窗口，重启后由 supervisor 重新拉起。
            # 放在响应返回之后执行，前端已拿到「正在重启」确认。
            try:
                _close_app_window()
            except Exception:
                pass
        srv = state._UVICORN_SERVER
        if srv is not None:
            srv.should_exit = True
            time.sleep(5.0)
        try:
            sys.stdout.flush()
            sys.stderr.flush()
        except Exception:
            pass
        os._exit(int(exit_code))

    threading.Thread(target=_trigger, daemon=True).start()
