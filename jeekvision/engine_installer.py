# -*- coding: utf-8 -*-
"""Tela 引擎包下载与解压。约 600MB，默认引导手动下载，也提供一键下载。"""
from __future__ import annotations

import os
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import requests

# 引擎包分段并发下载线程数（对齐模型管理器口径，日志/进度条展示用）
ENGINE_THREADS = 4
_CHUNK = 1024 * 256

_STATE: dict[str, Any] = {
    "running": False, "phase": "", "done_status": "idle", "logs": [], "tmp_path": "",
    "percent": 0.0, "done_bytes": 0, "total_bytes": 0, "speed": 0.0, "threads": 1,
    "current_file": "", "source_ranking": [], "source_index": 0, "source_total": 0,
    # 安装成功后，询问用户是否保留带版本后缀的压缩包。
    "archive_path": "",        # 已落盘的压缩包绝对路径
    "archive_name": "",        # 文件名（含引擎版本后缀）
    "await_archive_choice": False,  # True=等待用户在前端选择保留/删除
}
_LOCK = threading.Lock()
_CANCEL = threading.Event()
_SWITCH = threading.Event()  # 换源请求：中断当前源、切下一个（区别于整体停止 _CANCEL）
_WORKER: threading.Thread | None = None
_SPEED_SAMPLES: list[tuple[float, int]] = []
_SPEED_WINDOW = 6.0

# 下载前并行测速参数：连接 5s、单源读取窗口 2s（哥哥指定口径）
PROBE_CONNECT_TIMEOUT = 5.0
PROBE_READ_WINDOW = 2.0
PROBE_MAX_BYTES = 3 * 1024 * 1024  # 测速最多读 3MB 即停，省流量
# 下载中低速自动换源：连续低于阈值超过 HOLD 秒就换（避开刚启动的握手抖动）
LOW_SPEED_BPS = 200 * 1024   # 200 KB/s 阈值
LOW_SPEED_GRACE = 6.0        # 单源启动前 6s 不判定（分段并发启动期）
LOW_SPEED_HOLD = 8.0         # 持续低速 8s 才触发换源
_SRC_START = 0.0             # 当前源开始下载的时间戳
_LOW_SINCE = 0.0             # 低速开始时间戳（0=未在低速）


class _SwitchSource(Exception):
    """内部信号：当前源太慢/用户请求，中断并切换下一个源。"""


def _progress(n: int) -> None:
    """累计已下载字节并回算速度（滑动时间窗）；与模型管理器口径一致。"""
    global _SRC_START, _LOW_SINCE
    now = time.time()
    with _LOCK:
        if _SRC_START == 0.0:
            _SRC_START = now  # 本源首个有效字节到达才开始低速计时
        _STATE["done_bytes"] += n
        total = int(_STATE["total_bytes"] or 0)
        _STATE["percent"] = round(min(100.0, _STATE["done_bytes"] * 100 / total), 1) if total > 0 else 0.0
        _SPEED_SAMPLES.append((now, _STATE["done_bytes"]))
        while _SPEED_SAMPLES and now - _SPEED_SAMPLES[0][0] > _SPEED_WINDOW:
            _SPEED_SAMPLES.pop(0)
        if len(_SPEED_SAMPLES) >= 2:
            dt = max(now - _SPEED_SAMPLES[0][0], 0.001)
            _STATE["speed"] = round(max(0.0, (_SPEED_SAMPLES[-1][1] - _SPEED_SAMPLES[0][1]) / dt), 1)


def _speed_ticker() -> None:
    global _LOW_SINCE
    while True:
        time.sleep(0.6)
        with _LOCK:
            if _STATE["running"]:
                now = time.time()
                while _SPEED_SAMPLES and now - _SPEED_SAMPLES[0][0] > _SPEED_WINDOW:
                    _SPEED_SAMPLES.pop(0)
                if not _SPEED_SAMPLES:
                    _STATE["speed"] = 0.0
                elif len(_SPEED_SAMPLES) >= 2:
                    dt = max(now - _SPEED_SAMPLES[0][0], 0.001)
                    _STATE["speed"] = round(max(0.0, (_SPEED_SAMPLES[-1][1] - _SPEED_SAMPLES[0][1]) / dt), 1)

                # 低速自动换源：本源已下满 GRACE 秒且速度持续低于阈值 HOLD 秒 → 请求换源。
                # _SWITCH 已置位（已有换源请求）或测速阶段（total=0）不重复触发。
                elapsed = now - _SRC_START if _SRC_START else 0.0
                slow = (_STATE["speed"] < LOW_SPEED_BPS and elapsed >= LOW_SPEED_GRACE
                        and _STATE["total_bytes"] > 0 and not _SWITCH.is_set())
                if slow:
                    if _LOW_SINCE == 0.0:
                        _LOW_SINCE = now
                    elif now - _LOW_SINCE >= LOW_SPEED_HOLD:
                        _SWITCH.set()
                        _LOW_SINCE = 0.0
                        log(L(f"⚠ 当前源速度持续低于 {LOW_SPEED_BPS // 1024} KB/s，自动切换下一个源",
                            f"⚠ Source speed stayed below {LOW_SPEED_BPS // 1024} KB/s, switching to next source"), "WARN")
                else:
                    _LOW_SINCE = 0.0


threading.Thread(target=_speed_ticker, daemon=True, name="jv-engine-speed").start()


def L(zh: str, en: str) -> tuple[str, str]:
    """一条文案 = (中文, English)，一比一并列。"""
    return (zh, en)


def log(msg, level: str = "INFO") -> None:
    """写引擎下载日志。msg 可为 (中文, English) 二元组或纯字符串（英文态原样保留）。"""
    if isinstance(msg, tuple):
        zh, en = msg
    else:
        zh, en = str(msg), str(msg)
    with _LOCK:
        _STATE["logs"].append({"t": time.strftime("%H:%M:%S"), "level": level, "msg": zh, "msg_en": en})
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


def probe_sources(urls: list[str]) -> list[str]:
    """并行测速所有源，按实测速度降序返回。连接超时 5s、读取窗口 2s。

    每个源只取前几 MB 估算吞吐，不写盘；失败/超时的源排到末尾但仍保留兜底。
    测速阶段把结果写进日志，供用户看到「为什么选这个源」。
    """
    if len(urls) <= 1:
        return list(urls)

    def one(url: str) -> tuple[str, float, str]:
        t0 = time.time()
        try:
            headers = {"Range": "bytes=0-3145727", "User-Agent": "JeekVision-Engine/1.0"}
            with requests.get(url, headers=headers, stream=True,
                              timeout=(PROBE_CONNECT_TIMEOUT, PROBE_READ_WINDOW + 2)) as resp:
                status = resp.status_code
                if not (resp.ok or status == 206):
                    return url, 0.0, f"HTTP {status}"
                got = 0
                start_read = time.time()
                for chunk in resp.iter_content(1024 * 64):
                    if _CANCEL.is_set():
                        break
                    if not chunk:
                        continue
                    got += len(chunk)
                    if got >= PROBE_MAX_BYTES or time.time() - start_read >= PROBE_READ_WINDOW:
                        break
                dt = max(time.time() - start_read, 0.01)
                return url, got / dt / 1024 / 1024, ""  # MB/s
        except requests.exceptions.ConnectTimeout:
            return url, 0.0, "连接超时"
        except requests.exceptions.Timeout:
            return url, 0.0, "响应超时"
        except Exception as exc:
            return url, 0.0, str(exc)[:60]

    with ThreadPoolExecutor(max_workers=min(len(urls), 8)) as pool:
        results = list(pool.map(one, urls))

    results.sort(key=lambda x: -x[1])
    log(L("── 下载源测速完成（连接5s / 测速2s，按速度排序）──",
             "── Source speed test done (connect 5s / measure 2s, sorted by speed) ──"))
    for url, speed, err in results:
        tag = _short_source(url)
        if err:
            log(L(f"  {tag:<18} 不可用：{err}", f"  {tag:<18} unavailable: {err}"), "WARN")
        else:
            log(f"  {tag:<18} {speed:.1f} MB/s")
    good = [u for u, s, e in results if not e and s > 0]
    _set(source_ranking=[{"url": u, "speed": round(s, 1), "error": e} for u, s, e in results])
    # 全部不可用则按原顺序兜底
    return good if good else list(urls)


def _short_source(url: str) -> str:
    """从代理 URL 里提取简短源名用于日志。"""
    for key in ("ghfast.top", "gh-proxy.com", "ghproxy.net", "ghproxy.homeboyc.cn",
                "github.com", "moeyy.cn", "gitmirror"):
        if key in url:
            return key
    return url.split("/")[2] if "://" in url else url[:18]


def request_switch() -> bool:
    """手动请求切换到下一个下载源；仅在下载进行中有效。"""
    with _LOCK:
        if not _STATE["running"]:
            return False
        _SWITCH.set()
    log(L("已请求切换下载源，正在中断当前源…", "Source switch requested, interrupting the current source..."), "WARN")
    return True


class _RangeUnsupported(Exception):
    pass


def _fetch_range(url: str, dst: Path, start: int, end: int) -> int:
    """下载 [start, end] 字节区间到 dst（覆盖写）。返回实际写入字节数。"""
    headers = {"Range": f"bytes={start}-{end}", "User-Agent": "JeekVision-Engine/1.0"}
    written = 0
    with requests.get(url, headers=headers, stream=True, timeout=(15, 60)) as resp:
        if resp.status_code == 200 and not resp.headers.get("content-range"):
            raise _RangeUnsupported()
        if not resp.ok and resp.status_code != 206:
            raise RuntimeError(f"HTTP {resp.status_code}")
        with open(dst, "wb") as f:
            for chunk in resp.iter_content(_CHUNK):
                if _CANCEL.is_set():
                    raise KeyboardInterrupt()
                if _SWITCH.is_set():
                    raise _SwitchSource()
                if not chunk:
                    continue
                f.write(chunk)
                written += len(chunk)
                _progress(len(chunk))
    return written


def _download_multipart(url: str, tmp: Path, total: int) -> None:
    """N 线程分段下载到 tmp，所有段完成后按序合并。不支持 Range 时回退单流。"""
    threads = ENGINE_THREADS
    seg_size = max(total // threads, 1024 * 1024)
    ranges: list[tuple[int, int]] = []
    s = 0
    while s < total:
        e = min(s + seg_size - 1, total - 1)
        ranges.append((s, e))
        s = e + 1
    _set(threads=threads)
    log(L(f"  ⇢ {threads} 线程分段下载，{len(ranges)} 段，单段约 {seg_size / 1024**2:.1f} MB",
             f"  ⇢ {threads}-thread segmented download, {len(ranges)} parts, ~{seg_size / 1024**2:.1f} MB each"))

    def work(i: int, a: int, b: int) -> None:
        part = tmp.with_name(tmp.name + f".part{i}")
        for attempt in range(4):
            if _CANCEL.is_set():
                raise KeyboardInterrupt()
            try:
                _fetch_range(url, part, a, b)
                return
            except _RangeUnsupported:
                raise
            except KeyboardInterrupt:
                raise
            except Exception as exc:
                if attempt == 3:
                    raise RuntimeError(f"分段 {i+1} 失败：{exc}") from exc
                time.sleep(0.5 * (2 ** attempt))

    try:
        with ThreadPoolExecutor(max_workers=threads) as pool:
            futures = [pool.submit(work, i, a, b) for i, (a, b) in enumerate(ranges)]
            for f in futures:
                f.result()
    except _RangeUnsupported:
        log(L("  源不支持分段，回退单流下载", "  Source does not support ranges, falling back to single-stream"), "WARN")
        _set(threads=1)
        _download_single(url, tmp)
        return
    # 合并分段
    _set(phase="合并分段")
    with open(tmp, "wb") as out:
        for i in range(len(ranges)):
            part = tmp.with_name(tmp.name + f".part{i}")
            if not part.is_file():
                raise RuntimeError(f"分段文件缺失：{part.name}")
            with open(part, "rb") as src:
                while True:
                    block = src.read(_CHUNK * 2)
                    if not block:
                        break
                    out.write(block)
            part.unlink(missing_ok=True)
    _set(percent=100.0)


def _download_single(url: str, tmp: Path) -> None:
    """单流下载兜底（源不支持 Range 时）。"""
    _set(threads=1, done_bytes=0, percent=0.0)
    with requests.get(url, stream=True, timeout=(15, 60)) as resp:
        if not resp.ok:
            raise RuntimeError(f"HTTP {resp.status_code}")
        total = int(resp.headers.get("content-length") or 0)
        _set(total_bytes=total)
        with open(tmp, "wb") as f:
            for chunk in resp.iter_content(_CHUNK):
                if _CANCEL.is_set():
                    raise KeyboardInterrupt()
                if _SWITCH.is_set():
                    raise _SwitchSource()
                if not chunk:
                    continue
                f.write(chunk)
                _progress(len(chunk))
    _set(percent=100.0)


def start(*, install_dir: Path, urls: list[str], exe_rel: str = "bin/tela.exe",
          engine_version: str = "", variant: str = "cu134") -> bool:
    # 压缩包文件名带引擎版本后缀，如 tela-cu134-v0.5.22.zip，便于辨认与保留。
    safe_ver = "".join(ch for ch in str(engine_version or "").lstrip("vV")
                      if ch.isdigit() or ch == ".")
    safe_var = variant if variant in ("cu134", "cu12", "sm75") else "cu134"
    archive_name = f"tela-{safe_var}-v{safe_ver}.zip" if safe_ver else f"tela-{safe_var}.zip"
    with _LOCK:
        if _STATE["running"]:
            return False
        _STATE.update({
            "running": True, "phase": "准备下载", "done_status": "running", "logs": [],
            "percent": 0.0, "done_bytes": 0, "total_bytes": 0, "speed": 0.0,
            "threads": ENGINE_THREADS, "current_file": "Tela 引擎包",
            "archive_path": "", "archive_name": archive_name, "await_archive_choice": False,
        })
    global _SRC_START, _LOW_SINCE
    _SPEED_SAMPLES.clear()
    _CANCEL.clear()
    _SWITCH.clear()
    _SRC_START = 0.0
    _LOW_SINCE = 0.0

    def run() -> None:
        target = install_dir.parent / archive_name
        tmp = target.with_name(target.name + ".part")
        _set(tmp_path=str(tmp))
        try:
            install_dir.mkdir(parents=True, exist_ok=True)

            # 下载前先并行测速，按速度排序（失败源排末尾兜底）
            global _SRC_START, _LOW_SINCE
            _set(phase="正在测速下载源…")
            log(L("→ 正在并行测速所有下载源（连接5s / 测速2s）…",
             "→ Testing all sources in parallel (connect 5s / measure 2s)..."))
            ordered = probe_sources(urls)
            log(L(f"→ 测速完成，共 {len(ordered)} 个可用源，优先用最快源下载",
             f"→ Speed test done: {len(ordered)} sources available, starting with the fastest"))

            ok = False
            for idx, url in enumerate(ordered, 1):
                if _CANCEL.is_set():
                    raise KeyboardInterrupt()
                # 换源后复位计时与进度，让下一源从干净状态开始
                with _LOCK:
                    _SWITCH.clear()
                    _SRC_START = 0.0
                    _LOW_SINCE = 0.0
                    _SPEED_SAMPLES.clear()
                _set(phase=f"下载引擎包（源 {idx}/{len(ordered)}）", done_bytes=0,
                     percent=0.0, speed=0.0, total_bytes=0,
                     source_index=idx, source_total=len(ordered))
                log(L(f"→ 下载源 {idx}/{len(ordered)}：{_short_source(url)}",
                    f"→ Source {idx}/{len(ordered)}: {_short_source(url)}"))
                try:
                    # 先取总大小用于进度条与分段；不支持 HEAD 时 total=0 走单流。
                    total = 0
                    try:
                        h = requests.head(url, allow_redirects=True, timeout=(15, 30))
                        if h.ok:
                            total = int(h.headers.get("content-length") or 0)
                    except Exception:
                        pass
                    _set(total_bytes=total)
                    if total >= 8 * 1024 * 1024:
                        _download_multipart(url, tmp, total)
                    else:
                        _download_single(url, tmp)
                    if tmp.is_file() and tmp.stat().st_size > 50 * 1024 * 1024:
                        ok = True
                        break
                    log(L(f"  源 {idx} 文件过小，换下一个源", f"  Source {idx} file too small, trying next"), "WARN")
                except KeyboardInterrupt:
                    # 清理本源残留分段
                    for p in tmp.parent.glob(tmp.name + ".part*"):
                        try: p.unlink(missing_ok=True)
                        except OSError: pass
                    raise
                except _SwitchSource:
                    # 用户手动换源 或 低速自动换源：清分片、复位、进下一源
                    for p in tmp.parent.glob(tmp.name + ".part*"):
                        try: p.unlink(missing_ok=True)
                        except OSError: pass
                    log(L(f"  已中断源 {idx}，切换下一个源", f"  Source {idx} interrupted, switching to next"), "WARN")
                    continue
                except _RangeUnsupported:
                    try:
                        _download_single(url, tmp)
                        if tmp.is_file() and tmp.stat().st_size > 50 * 1024 * 1024:
                            ok = True
                            break
                    except _SwitchSource:
                        for p in tmp.parent.glob(tmp.name + ".part*"):
                            try: p.unlink(missing_ok=True)
                            except OSError: pass
                        log(L(f"  已中断源 {idx}，切换下一个源", f"  Source {idx} interrupted, switching to next"), "WARN")
                        continue
                    except Exception as exc:
                        log(L(f"  源 {idx} 单流异常：{exc}", f"  Source {idx} single-stream error: {exc}"), "WARN")
                except Exception as exc:
                    log(L(f"  源 {idx} 异常：{exc}", f"  Source {idx} error: {exc}"), "WARN")
                    for p in tmp.with_name(tmp.name + ".part*").parent.glob(tmp.name + ".part*"):
                        try:
                            p.unlink(missing_ok=True)
                        except OSError:
                            pass
            if _CANCEL.is_set():
                raise KeyboardInterrupt()
            if not ok:
                raise RuntimeError("所有下载源均失败，请手动下载解压")
            _set(phase="校验并解压")
            log(L("✓ 引擎包下载完成，正在校验并解压…", "✓ Engine package downloaded, verifying and extracting..."))
            if target.exists():
                target.unlink()
            tmp.replace(target)
            # 校验压缩包路径安全
            with zipfile.ZipFile(target) as zf:
                names = zf.namelist()
                bad = [n for n in names if n.startswith("/") or ".." in Path(n).parts]
                if bad:
                    raise RuntimeError("压缩包包含非法路径，已拒绝解压")

            # 先解压到暂存目录并校验主程序存在，全部通过后才删除旧版，避免半途失败导致无引擎可用。
            import shutil
            stage_dir = install_dir.parent / "_engine_stage_new"
            if stage_dir.exists():
                shutil.rmtree(stage_dir, ignore_errors=True)
            stage_dir.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(target) as zf:
                zf.extractall(stage_dir)
            stage_exe = stage_dir / exe_rel
            if not stage_exe.exists():
                stage_exe = stage_dir / "bin" / "tela.exe"
            if not stage_exe.exists():
                shutil.rmtree(stage_dir, ignore_errors=True)
                raise RuntimeError(f"解压后未找到引擎主程序：{stage_exe}")

            # 新版本完整可用，永久删除旧引擎目录内容（不进回收站，哥哥明确要求）。
            had_old = install_dir.exists()
            if had_old:
                log(L("→ 正在永久删除旧版引擎文件（不进回收站）…",
                     "→ Permanently removing old engine files (not to Recycle Bin)..."))
                for child in list(install_dir.iterdir()):
                    try:
                        if child.is_dir() and not child.is_symlink():
                            shutil.rmtree(child)
                        else:
                            child.unlink()
                    except OSError as exc:
                        # 旧文件被占用（例如引擎正在运行）时不能强删，中止替换，保留旧版。
                        shutil.rmtree(stage_dir, ignore_errors=True)
                        raise RuntimeError(
                            f"旧引擎文件被占用，无法替换（{child.name}：{exc}）。请确认没有正在运行的生成任务后重试。"
                        ) from exc

            # 把新版从暂存目录移入 engines/。
            install_dir.mkdir(parents=True, exist_ok=True)
            for child in list(stage_dir.iterdir()):
                dst = install_dir / child.name
                if dst.exists():
                    if dst.is_dir() and not dst.is_symlink():
                        shutil.rmtree(dst)
                    else:
                        dst.unlink()
                shutil.move(str(child), str(dst))
            shutil.rmtree(stage_dir, ignore_errors=True)

            exe = install_dir / exe_rel
            if not exe.exists():
                exe = install_dir / "bin" / "tela.exe"
            if not exe.exists():
                raise RuntimeError(f"安装后未找到引擎主程序：{exe}")
            log(L(f"✓ 引擎已就绪：{exe}", f"✓ Engine ready: {exe}"))
            log(L("请点「环境检测」确认结果；生成任务运行中时请重启服务后生效。",
             "Click Environment Check to confirm; restart the service to apply during an active generation."))
            log(L(f"📦 新版压缩包已保留：{archive_name}（请在下方选择保留或删除）",
                 f"📦 Archive kept: {archive_name} (choose to keep or delete below)"))
            _set(archive_path=str(target), archive_name=archive_name, await_archive_choice=True,
                 done_status="success")
        except KeyboardInterrupt:
            log(L("已停止引擎下载", "Engine download stopped"), "WARN")
            _set(done_status="stopped")
        except Exception as exc:
            log(L(f"引擎安装失败：{exc}", f"Engine install failed: {exc}"), "ERROR")
            _set(done_status="failed")
        finally:
            if tmp.exists():
                try:
                    tmp.unlink()
                except OSError:
                    pass
            _SWITCH.clear()
            _set(running=False, phase="", speed=0.0, source_index=0, source_total=0)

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
                log(L(f"已清理未完成下载碎片：{p.name}（{size_mb:.1f} MB）",
                         f"Removed incomplete fragment: {p.name} ({size_mb:.1f} MB)"), "WARN")
        except OSError:
            pass
    # 兜底：扫描 install 目录同级所有 tela 包分片（兼容重启后残留的旧分片）。
    try:
        for p in Path(tmp_path).parent.glob("tela-*.part*"):
            if p.is_file():
                p.unlink()
                removed += 1
                log(L(f"已清理残留分片：{p.name}", f"Removed leftover fragment: {p.name}"), "WARN")
    except (OSError, ValueError):
        pass
    # 立即翻转状态：不等 worker 走完 finally（分段线程可能还在读 socket）。
    with _LOCK:
        if _STATE["done_status"] == "running":
            _STATE["done_status"] = "stopped"
        _STATE["running"] = False
        _STATE["phase"] = ""
    log(L("已停止引擎下载" + (f"（清理 {removed} 个碎片）" if removed else ""),
             "Engine download stopped" + (f" ({removed} fragments removed)" if removed else "")), "WARN")


def decide_archive(keep: bool) -> dict[str, Any]:
    """安装成功后由用户决定保留/删除带版本后缀的压缩包。删除为永久删除（不进回收站）。"""
    with _LOCK:
        if not _STATE.get("await_archive_choice"):
            return {"ok": False, "error": "当前没有待确认的引擎压缩包"}
        archive_path = str(_STATE.get("archive_path") or "")
        archive_name = str(_STATE.get("archive_name") or "")
    removed = False
    if not keep and archive_path:
        try:
            p = Path(archive_path)
            if p.is_file():
                size_mb = p.stat().st_size / (1024 * 1024)
                p.unlink()
                removed = True
                log(L(f"已永久删除安装包：{p.name}（{size_mb:.0f} MB，未进回收站）",
                     f"Permanently removed installer: {p.name} ({size_mb:.0f} MB, not to Recycle Bin)"))
        except OSError as exc:
            log(L(f"删除安装包失败：{exc}", f"Failed to remove installer: {exc}"), "ERROR")
    else:
        log(L(f"已保留安装包：{archive_name}", f"Kept installer: {archive_name}"))
    with _LOCK:
        _STATE["await_archive_choice"] = False
        _STATE["archive_path"] = ""
        _STATE["archive_name"] = ""
    return {"ok": True, "kept": bool(keep), "removed": removed, "archive_name": archive_name}
