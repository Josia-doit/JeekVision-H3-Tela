# -*- coding: utf-8 -*-
"""Tela 引擎包下载与解压。约 600MB，默认引导手动下载，也提供一键下载。"""
from __future__ import annotations

import os
import threading
import time
import zipfile
from pathlib import Path
from typing import Any

import requests

_STATE: dict[str, Any] = {"running": False, "phase": "", "done_status": "idle", "logs": [], "tmp_path": ""}
_LOCK = threading.Lock()
_CANCEL = threading.Event()
_WORKER: threading.Thread | None = None


def log(msg: str, level: str = "INFO") -> None:
    with _LOCK:
        _STATE["logs"].append({"t": time.strftime("%H:%M:%S"), "level": level, "msg": str(msg)})
        if len(_STATE["logs"]) > 600:
            del _STATE["logs"][:300]


def snapshot(since: int = 0) -> dict[str, Any]:
    with _LOCK:
        data = dict(_STATE)
        data["logs"] = _STATE["logs"][since:]
        data["log_cursor"] = len(_STATE["logs"])
    return data


def _set(**kwargs: Any) -> None:
    with _LOCK:
        _STATE.update(kwargs)


def start(*, install_dir: Path, urls: list[str], exe_rel: str = "bin/tela.exe") -> bool:
    with _LOCK:
        if _STATE["running"]:
            return False
        _STATE.update({"running": True, "phase": "准备下载", "done_status": "running", "logs": []})
    _CANCEL.clear()

    def run() -> None:
        target = install_dir.parent / "tela-windows-x86_64.zip"
        tmp = target.with_name(target.name + ".part")
        _set(tmp_path=str(tmp))
        try:
            install_dir.mkdir(parents=True, exist_ok=True)
            ok = False
            for idx, url in enumerate(urls, 1):
                if _CANCEL.is_set():
                    raise KeyboardInterrupt()
                _set(phase=f"下载引擎包（源 {idx}/{len(urls)}）")
                log(f"→ 下载源 {idx}/{len(urls)}：{url}")
                done = 0
                total = 0
                last = -25
                try:
                    with requests.get(url, stream=True, timeout=(15, 60)) as resp:
                        if not resp.ok:
                            log(f"  源 {idx} 返回 HTTP {resp.status_code}", "WARN")
                            continue
                        total = int(resp.headers.get("content-length") or 0)
                        with open(tmp, "wb") as f:
                            for chunk in resp.iter_content(1024 * 512):
                                if _CANCEL.is_set():
                                    raise KeyboardInterrupt()
                                if not chunk:
                                    continue
                                f.write(chunk)
                                done += len(chunk)
                                mb = done // (1024 * 1024)
                                if mb - last >= 25:
                                    last = mb
                                    log(f"  已下载 {mb} MB" + (f" / {total // (1024 * 1024)} MB" if total else ""))
                    if tmp.is_file() and tmp.stat().st_size > 50 * 1024 * 1024:
                        ok = True
                        break
                    log(f"  源 {idx} 文件过小，换下一个源", "WARN")
                except KeyboardInterrupt:
                    raise
                except Exception as exc:
                    log(f"  源 {idx} 异常：{exc}", "WARN")
            if not ok:
                raise RuntimeError("所有下载源均失败，请手动下载解压")
            _set(phase="校验并解压")
            log("✓ 引擎包下载完成，正在校验并解压…")
            if target.exists():
                target.unlink()
            tmp.replace(target)
            with zipfile.ZipFile(target) as zf:
                names = zf.namelist()
                bad = [n for n in names if n.startswith("/") or ".." in Path(n).parts]
                if bad:
                    raise RuntimeError("压缩包包含非法路径，已拒绝解压")
                zf.extractall(install_dir)
            exe = install_dir / exe_rel
            if not exe.exists():
                exe = install_dir / "bin" / "tela.exe"
            if not exe.exists():
                raise RuntimeError(f"解压后未找到引擎主程序：{exe}")
            log(f"✓ 引擎已就绪：{exe}")
            log("请点「环境检测」确认结果；生成任务运行中时请重启服务后生效。")
            _set(done_status="success")
        except KeyboardInterrupt:
            log("已停止引擎下载", "WARN")
            _set(done_status="stopped")
        except Exception as exc:
            log(f"引擎安装失败：{exc}", "ERROR")
            _set(done_status="failed")
        finally:
            if tmp.exists():
                try:
                    tmp.unlink()
                except OSError:
                    pass
            _set(running=False, phase="")

    global _WORKER
    _WORKER = threading.Thread(target=run, daemon=True, name="jv-engine-download")
    _WORKER.start()
    return True


def stop() -> None:
    _CANCEL.set()
    # 立即清理未下载完的碎片：强关前端/后端时 worker 的 finally 可能来不及执行，
    # 这里同步删一次 .part，避免残留几百 MB 僵尸分片。worker 结束时会再兜底删一次。
    tmp_path = str(_STATE.get("tmp_path") or "")
    removed = 0
    if tmp_path:
        try:
            p = Path(tmp_path)
            if p.is_file():
                size_mb = p.stat().st_size / (1024 * 1024)
                p.unlink()
                removed += 1
                log(f"已清理未完成下载碎片：{p.name}（{size_mb:.1f} MB）", "WARN")
        except OSError:
            pass
    # 兜底：扫描 install 目录同级所有 tela 包分片（兼容重启后残留的旧分片）。
    try:
        for p in Path(tmp_path).parent.glob("tela-windows-x86_64*.part*"):
            if p.is_file():
                p.unlink()
                removed += 1
                log(f"已清理残留分片：{p.name}", "WARN")
    except (OSError, ValueError):
        pass
    log("正在停止…" + (f"（清理 {removed} 个碎片）" if removed else ""), "WARN")
