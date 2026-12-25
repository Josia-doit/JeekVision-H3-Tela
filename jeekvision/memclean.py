# -*- coding: utf-8 -*-
"""显存/内存清理：本程序常驻资源 + 系统级工作集裁剪。

零第三方依赖：只用标准库 ctypes 调 Windows API，不引入 psutil / pywin32。
两个能力严格分开：
  - purge_program()：停本程序常驻 tela serve（真正释放模型占用的显存/内存）
                     + 清本程序 cache/ 临时文件 + Python GC。
  - purge_system()：遍历所有用户进程调 EmptyWorkingSet，把工作集页换出到页面文件，
                    临时腾出可用内存；效果短暂，进程再次访问会重新载入。
"""
from __future__ import annotations

import ctypes
import os
from ctypes import wintypes
from pathlib import Path
from typing import Any, Callable

# 需要跳过的系统关键进程 PID（System / Registry / smss 等），强清会失败甚至影响系统稳定。
_PROTECTED_PIDS = {0, 4}


def _avail_gb() -> float:
    """当前系统可用物理内存（GB），失败返回 0。"""
    try:
        from jeekvision import sysmon
        return float(sysmon.memory_info().get("avail_gb") or 0.0)
    except Exception:
        return 0.0


def _dir_size(path: Path) -> int:
    total = 0
    try:
        for p in path.rglob("*"):
            if p.is_file():
                try:
                    total += p.stat().st_size
                except OSError:
                    pass
    except Exception:
        pass
    return total


def purge_program(
    cache_dir: Path | str,
    *,
    stop_service: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    """清本程序常驻显存/内存：停常驻服务 + 清 cache 临时文件 + GC。

    ``stop_service`` 由 app 层注入（避免本模块依赖 serve_client），返回是否真的停掉了服务。
    不触碰 outputs/ 正式作品，只清 cache/ 下的临时产物。
    """
    import gc
    import shutil

    before = _avail_gb()
    stopped = False
    if stop_service is not None:
        try:
            stopped = bool(stop_service())
        except Exception:
            stopped = False

    collected = 0
    try:
        collected = gc.collect()
    except Exception:
        pass

    freed_bytes = 0
    removed_files = 0
    removed_dirs = 0
    try:
        root = Path(cache_dir)
        if root.is_dir():
            # 删 cache 直属子项；spill 目录保留（引擎 spill 根约定），只清其内容。
            for child in list(root.iterdir()):
                try:
                    if child.is_dir():
                        if child.name == "spill":
                            freed_bytes += _dir_size(child)
                            for p in list(child.rglob("*")):
                                if p.is_file():
                                    p.unlink(missing_ok=True)
                                    removed_files += 1
                            continue
                        freed_bytes += _dir_size(child)
                        shutil.rmtree(child, ignore_errors=True)
                        removed_dirs += 1
                    elif child.is_file():
                        freed_bytes += child.stat().st_size
                        child.unlink(missing_ok=True)
                        removed_files += 1
                except Exception:
                    continue
    except Exception:
        pass

    after = _avail_gb()
    return {
        "ok": True,
        "service_stopped": stopped,
        "gc_collected": collected,
        "files_removed": removed_files,
        "dirs_removed": removed_dirs,
        "cache_freed_mb": round(freed_bytes / 1024 ** 2, 1),
        "avail_before_gb": round(before, 1),
        "avail_after_gb": round(after, 1),
        "avail_gain_mb": round(max(0.0, after - before) * 1024, 0),
    }


def purge_system() -> dict[str, Any]:
    """Windows 下清空所有用户进程的工作集（EmptyWorkingSet），临时腾出可用内存。

    注意：这只是把物理页换出到页面文件，不是真正释放；进程再次访问会重新载入，
    可能短暂卡顿。系统关键进程与无权限进程自动跳过。
    """
    before = _avail_gb()
    if os.name != "nt":
        return {"ok": False, "error": "仅 Windows 支持系统级内存清理",
                "avail_before_gb": round(before, 1), "avail_after_gb": round(before, 1),
                "avail_gain_mb": 0}

    try:
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        psapi = ctypes.WinDLL("psapi", use_last_error=True)

        kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel32.OpenProcess.restype = wintypes.HANDLE
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel32.CloseHandle.restype = wintypes.BOOL
        psapi.EmptyWorkingSet.argtypes = [wintypes.HANDLE]
        psapi.EmptyWorkingSet.restype = wintypes.BOOL
        psapi.EnumProcesses.argtypes = [
            ctypes.POINTER(wintypes.DWORD), wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)
        ]
        psapi.EnumProcesses.restype = wintypes.BOOL

        PROCESS_QUERY_INFORMATION = 0x0400
        PROCESS_SET_QUOTA = 0x0100

        arr = (wintypes.DWORD * 8192)()
        needed = wintypes.DWORD()
        arr_ptr = ctypes.cast(arr, ctypes.POINTER(wintypes.DWORD))
        if not psapi.EnumProcesses(arr_ptr, ctypes.sizeof(arr), ctypes.byref(needed)):
            raise ctypes.WinError(ctypes.get_last_error())
        count = min(needed.value // ctypes.sizeof(wintypes.DWORD), len(arr))

        trimmed = 0
        skipped = 0
        for i in range(count):
            pid = int(arr[i])
            if pid in _PROTECTED_PIDS or pid <= 8:
                skipped += 1
                continue
            handle = kernel32.OpenProcess(
                PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA, False, pid
            )
            if not handle:
                skipped += 1
                continue
            try:
                if psapi.EmptyWorkingSet(handle):
                    trimmed += 1
                else:
                    skipped += 1
            finally:
                kernel32.CloseHandle(handle)

        after = _avail_gb()
        return {
            "ok": True,
            "processes_trimmed": trimmed,
            "processes_skipped": skipped,
            "avail_before_gb": round(before, 1),
            "avail_after_gb": round(after, 1),
            "avail_gain_mb": round(max(0.0, after - before) * 1024, 0),
            "note": "临时腾出可用内存，进程再次访问时会重新载入，可能短暂卡顿",
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc),
                "avail_before_gb": round(before, 1), "avail_after_gb": round(before, 1),
                "avail_gain_mb": 0}
