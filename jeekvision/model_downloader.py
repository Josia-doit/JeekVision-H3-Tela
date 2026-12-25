# -*- coding: utf-8 -*-
"""吉客视界模型下载器：多线程分段直链下载 + 多源回退 + 断点续传。

借鉴 Ghost-Downloader 的几项做法：固定分段边界、按实际落盘字节回算进度、
指数退避换源、单段超时换路。日志与进度留在独立状态里，由模型管理弹窗轮询。
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import socket
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable

THREADS = 8
_CHUNK = 64 * 1024        # 网络读块：缩小后暂停/终止的检查点更密
_IO_CHUNK = 512 * 1024    # 本地合并与 SHA-256 读盘块，不受网络块影响
_TIMEOUT = 12
_SPEED_WINDOW = 5.0
_UA = "JeekVision-H3-Tela-ModelDownloader"


class RangeNotSupported(Exception):
    """服务器不支持 Range，调用方回退单线程。"""


class DownloadCancel(Exception):
    """用户点终止，清掉缓存。"""


class DownloadPause(Exception):
    """用户点暂停，保留 .part 缓存以便续传。"""


_STATE: dict[str, Any] = {
    "running": False,
    "phase": "",
    "current_model": "",
    "current_file": "",
    "done_bytes": 0,
    "total_bytes": 0,
    "speed": 0.0,
    "percent": 0.0,
    "done_status": "idle",
    "logs": [],
    "completed": [],
    "failed": [],
    "target_dir": "",
}
_LOCK = threading.Lock()
_CANCEL = threading.Event()
_PAUSE = threading.Event()  # 暂停：停下载但保留 .part 缓存
_WORKER: threading.Thread | None = None
_SPEED_SAMPLES: list[tuple[float, int]] = []
_ACTIVE_SEGMENTS: tuple[Path, list[tuple[int, int]]] | None = None
_CURRENT_PART: Path | None = None
_LAST_JOB: dict[str, Any] | None = None  # 上次任务参数，恢复下载时复用
_KEEP_CACHE = False  # 停止时是否保留分段缓存（暂停/网络中断=True，终止=False）
_ACTIVE_RESPS: set[Any] = set()   # 当前打开的 HTTP 连接，暂停/终止时主动关闭以打断阻塞读
_RESP_LOCK = threading.Lock()
_ACTIVE_NAMES: set[str] = set()   # 正在下载的文件名（小写），缓存扫描时排除


def L(zh: str, en: str) -> tuple[str, str]:
    """一条文案 = (中文, English)，一比一并列。"""
    return (zh, en)


def log(msg, level: str = "INFO") -> None:
    """写模型下载日志。msg 可为 (中文, English) 二元组或纯字符串。"""
    if isinstance(msg, tuple):
        zh, en = msg
    else:
        zh, en = str(msg), str(msg)
    with _LOCK:
        _STATE["logs"].append({"t": time.strftime("%H:%M:%S"), "level": level, "msg": zh, "msg_en": en})
        if len(_STATE["logs"]) > 1200:
            del _STATE["logs"][:600]


def snapshot(since: int = 0) -> dict[str, Any]:
    with _LOCK:
        data = dict(_STATE)
        data["logs"] = _STATE["logs"][since:]
        data["log_cursor"] = len(_STATE["logs"])
        data["completed"] = list(_STATE["completed"])
        data["failed"] = list(_STATE["failed"])
    data["can_resume"] = (not data.get("running") and
                          data.get("done_status") in ("paused", "failed") and
                          _LAST_JOB is not None)
    return data


def _set(**kwargs: Any) -> None:
    with _LOCK:
        _STATE.update(kwargs)


def _progress(n: int) -> None:
    with _LOCK:
        _STATE["done_bytes"] += n
        total = int(_STATE["total_bytes"] or 0)
        _STATE["percent"] = (round(min(100.0, _STATE["done_bytes"] * 100 / total), 1)
                             if total > 0 else 0.0)
        _SPEED_SAMPLES.append((time.time(), _STATE["done_bytes"]))
        _trim_samples(time.time())


def _trim_samples(now: float) -> None:
    while _SPEED_SAMPLES and now - _SPEED_SAMPLES[0][0] > _SPEED_WINDOW:
        _SPEED_SAMPLES.pop(0)


def _recalc_speed() -> None:
    """速度按固定时间窗回算；卡住没有新数据时自然衰减到 0。"""
    global _ACTIVE_SEGMENTS
    now = time.time()
    with _LOCK:
        _trim_samples(now)
        if len(_SPEED_SAMPLES) >= 2:
            dt = max(now - _SPEED_SAMPLES[0][0], 0.001)
            rate = (_SPEED_SAMPLES[-1][1] - _SPEED_SAMPLES[0][1]) / dt
            _STATE["speed"] = round(max(0.0, rate), 1)
        elif not _SPEED_SAMPLES:
            _STATE["speed"] = 0.0
        # Progress is derived from bytes actually on disk, not from chunk counts.
        # This also survives a segment retry without double counting.
        if _ACTIVE_SEGMENTS and _STATE["running"]:
            dst, ranges = _ACTIVE_SEGMENTS
            # 分段合并/清理期间 .part.N 会被删除并替换为最终文件；此时若仍按缺失
            # 的分段求和，会把已到 100% 的进度错误地拉回某个残值（典型约 1/3）。
            # 最终文件一旦落盘，说明当前项已完成，直接锁定 100%，不再重算。
            final_dst = Path(dst)
            if final_dst.is_file():
                total = int(_STATE["total_bytes"] or 0)
                _STATE["done_bytes"] = total or _STATE["done_bytes"]
                _STATE["percent"] = 100.0 if total > 0 else _STATE["percent"]
            else:
                done = sum(min(_file_size(Path(str(dst) + f".part.{i}")), e - s + 1)
                           for i, (s, e) in enumerate(ranges))
                _STATE["done_bytes"] = done
                total = int(_STATE["total_bytes"] or 0)
                _STATE["percent"] = round(min(100.0, done * 100 / total), 1) if total > 0 else 0.0


def _speed_ticker() -> None:
    while True:
        time.sleep(0.5)
        if _STATE["running"]:
            _recalc_speed()


threading.Thread(target=_speed_ticker, daemon=True, name="jv-speed-ticker").start()


def _file_size(p: Path) -> int:
    try:
        return p.stat().st_size
    except OSError:
        return 0


def _check_pause_cancel() -> None:
    """统一的暂停/终止检查点：网络阻塞被打断后据此抛出正确异常。"""
    if _CANCEL.is_set():
        raise DownloadCancel()
    if _PAUSE.is_set():
        raise DownloadPause()


def _wait_or_abort(sec: float) -> None:
    """可被暂停/终止立即打断的退避等待。"""
    end = time.monotonic() + sec
    while True:
        _check_pause_cancel()
        left = end - time.monotonic()
        if left <= 0:
            return
        (_CANCEL if _CANCEL.is_set() else _PAUSE).wait(min(0.05, left))


def _register_resp(resp: Any) -> None:
    with _RESP_LOCK:
        _ACTIVE_RESPS.add(resp)


def _unregister_resp(resp: Any) -> None:
    with _RESP_LOCK:
        _ACTIVE_RESPS.discard(resp)


def _abort_active_connections() -> None:
    """立刻关闭活动 socket，打断 resp.read() 的长阻塞，而不是等 25s 超时。"""
    with _RESP_LOCK:
        resps = list(_ACTIVE_RESPS)
    for resp in resps:
        try:
            sock = getattr(getattr(getattr(resp, "fp", None), "raw", None), "_sock", None)
            if sock is not None:
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
        except Exception:
            pass
        try:
            resp.close()
        except Exception:
            pass


def active_download_names() -> set[str]:
    """当前正在下载的文件名（小写）；供缓存扫描排除，避免把活动分段当成残留缓存。"""
    with _RESP_LOCK:
        names = set(_ACTIVE_NAMES)
    if _ACTIVE_SEGMENTS:
        names.add(_ACTIVE_SEGMENTS[0].name.lower())
    if _CURRENT_PART is not None:
        names.add(_CURRENT_PART.name[:-len(".part")].lower())
    cur = str(_STATE.get("current_file") or "").strip().lower()
    if cur:
        names.add(cur)
    return names


def _opener() -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(urllib.request.ProxyHandler())


# ---- 源站 SHA-256 查询（魔搭 / HF 镜像），结果按 repo 缓存避免重复请求 ----
_SHA_CACHE: dict[str, dict[str, str]] = {}
_SHA_LOCK = threading.Lock()
_SHA_RE = re.compile(r"^[0-9a-fA-F]{64}$")


def _sha_from_modelscope(repo: str) -> dict[str, str]:
    _check_pause_cancel()
    url = f"https://www.modelscope.cn/api/v1/models/{repo}/repo/files?Revision=master&Recursive=true"
    req = urllib.request.Request(url, headers={"User-Agent": _UA})
    with _opener().open(req, timeout=15) as resp:
        data = json.loads(resp.read(8 * 1024 * 1024))
    files = ((data.get("Data") or {}).get("Files")) or []
    out: dict[str, str] = {}
    for f in files:
        p, sha = f.get("Path"), str(f.get("Sha256") or "")
        if p and _SHA_RE.match(sha):
            out[p] = sha.lower()
    return out


def _sha_from_hf(repo: str, mirror: bool) -> dict[str, str]:
    _check_pause_cancel()
    host = "hf-mirror.com" if mirror else "huggingface.co"
    url = f"https://{host}/api/models/{repo}?blobs=true"
    req = urllib.request.Request(url, headers={"User-Agent": _UA})
    with _opener().open(req, timeout=15) as resp:
        data = json.loads(resp.read(8 * 1024 * 1024))
    out: dict[str, str] = {}
    for s in data.get("siblings") or []:
        name = s.get("rfilename")
        sha = str(((s.get("lfs") or {}).get("sha256")) or "")
        if name and _SHA_RE.match(sha):
            out[name] = sha.lower()
    return out


def _expected_sha(item: dict[str, Any], mirror: bool) -> str:
    """按 目录硬编码 → 魔搭 → HF 镜像 取期望 SHA-256；失败返回空串（不阻断下载）。"""
    hard = str(item.get("sha256") or "").strip().lower()
    if _SHA_RE.match(hard):
        return hard
    sources: list[tuple[str, str | None, str | None, bool]] = []
    if item.get("ms_repo") and item.get("ms_path"):
        sources.append(("modelscope", item["ms_repo"], item["ms_path"], False))
    if item.get("hf_repo") and item.get("hf_path"):
        sources.append(("hf", item["hf_repo"], item["hf_path"], mirror))
    for kind, repo, path, use_mirror in sources:
        key = f"{kind}:{repo}:{'m' if use_mirror else 'd'}"
        with _SHA_LOCK:
            cached = _SHA_CACHE.get(key)
        if cached is None:
            try:
                cached = _sha_from_modelscope(repo) if kind == "modelscope" else _sha_from_hf(repo, use_mirror)
                with _SHA_LOCK:
                    _SHA_CACHE[key] = cached
            except Exception as exc:
                log(L(f"  查询{kind} SHA 失败：{exc}", f"  Failed to query {kind} SHA: {exc}"), "WARN")
                continue
        sha = cached.get(path, "")
        if sha:
            return sha
    return ""


def _sha256_of(path: Path, check_abort: bool = False) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            if check_abort:
                _check_pause_cancel()
            chunk = f.read(_IO_CHUNK)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest().lower()


# 校验通过的 (路径, 大小, 修改时间, sha) 记账，避免同一文件重复全量读盘。
_SHA_DONE: dict[str, tuple[int, int, str]] = {}


def _sha_verified(path: Path, expected: str) -> bool:
    try:
        st = path.stat()
    except OSError:
        return False
    return _SHA_DONE.get(str(path)) == (st.st_size, int(st.st_mtime), expected)


def _mark_sha_verified(path: Path, expected: str) -> None:
    try:
        st = path.stat()
        _SHA_DONE[str(path)] = (st.st_size, int(st.st_mtime), expected)
    except OSError:
        pass


def _probe_size(url: str) -> int:
    """探测总大小；只发 HEAD 或一个极短 Range。失败返回 0。"""
    _check_pause_cancel()
    opener = _opener()
    for method in ("HEAD", "GET"):
        try:
            req = urllib.request.Request(url, method=method, headers={"User-Agent": _UA, "Range": "bytes=0-0"})
            with opener.open(req, timeout=12) as resp:
                cr = resp.headers.get("Content-Range") or ""
                m = re.match(r"bytes\s+\d+-(\d+)/(\d+)", cr)
                if m:
                    return int(m.group(2))
                cl = resp.headers.get("Content-Length")
                if method == "HEAD" and cl:
                    return int(cl)
        except Exception:
            continue
    return 0


def _cleanup_segments(dst: Path) -> None:
    for i in range(64):
        seg = Path(str(dst) + f".part.{i}")
        if seg.exists():
            try:
                seg.unlink()
            except OSError:
                pass


def _cleanup_part(dst: Path | None = None) -> None:
    """清掉半下载文件，包括中断时残留的 .part 与分段。"""
    global _ACTIVE_SEGMENTS
    targets = [dst] if dst is not None else [_CURRENT_PART]
    for p in targets:
        if p is None:
            continue
        _cleanup_segments(p)
        part = Path(str(p) + ".part")
        if part.exists():
            try:
                part.unlink()
            except OSError:
                pass
    _ACTIVE_SEGMENTS = None


def _drop_file(path: Path) -> None:
    """校验不通过时删除已落地的文件，避免坏文件残留被误认为已安装。"""
    try:
        path.unlink()
    except OSError:
        pass


def _download_segment(url: str, dst: Path, start: int, end: int, idx: int, opener: Any) -> None:
    _check_pause_cancel()
    seg = Path(str(dst) + f".part.{idx}")
    seg_len = end - start + 1
    offset = _file_size(seg)
    if offset >= seg_len:
        return
    req = urllib.request.Request(url, headers={
        "User-Agent": _UA,
        "Range": f"bytes={start + offset}-{end}",
        "Connection": "close",
    })
    with opener.open(req, timeout=_TIMEOUT) as resp:
        _register_resp(resp)
        try:
            status = getattr(resp, "status", 200)
            if status != 206:
                raise RangeNotSupported(f"服务器不支持分段（HTTP {status}）")
            cr = resp.headers.get("Content-Range") or ""
            m = re.match(r"bytes\s+(\d+)-(\d+)/(\d+)", cr)
            if m and int(m.group(1)) != start + offset:
                raise RangeNotSupported("服务器分段偏移异常")
            mode = "ab" if offset > 0 else "wb"
            with open(seg, mode) as f:
                # No preallocation: on-disk size must track bytes actually written,
                # otherwise progress reads 100% before the data arrives.
                while True:
                    _check_pause_cancel()
                    try:
                        chunk = resp.read(_CHUNK)
                    except (OSError, ValueError):
                        # 主动 shutdown socket 导致的中断：转成暂停/终止，不走重试退避。
                        _check_pause_cancel()
                        raise
                    if not chunk:
                        break
                    f.write(chunk)
                    offset += len(chunk)
                    _progress(len(chunk))
        finally:
            _unregister_resp(resp)
    _check_pause_cancel()
    if _file_size(seg) < seg_len:
        # Partial segment is kept for resume on the next attempt.
        raise RuntimeError(f"分段 {idx+1} 不完整，保留已下载部分")


def _multi_thread(url: str, dst: Path, total: int, threads: int = THREADS) -> str:
    """Fixed segment boundaries; reducing concurrency never invalidates done parts.
    Returns the SHA-256 of the assembled file, computed while copying segments.
    """
    global _ACTIVE_SEGMENTS
    dst.parent.mkdir(parents=True, exist_ok=True)
    _set(total_bytes=int(total), done_bytes=0, percent=0.0)
    opener = _opener()
    seg_size = max(total // threads, 256 * 1024)
    ranges: list[tuple[int, int]] = []
    start = 0
    while start < total:
        end = min(start + seg_size - 1, total - 1)
        ranges.append((start, end))
        start = end + 1
    _ACTIVE_SEGMENTS = (dst, ranges)

    def work(idx: int, seg: tuple[int, int]) -> None:
        for attempt in range(4):
            _check_pause_cancel()
            try:
                _download_segment(url, dst, seg[0], seg[1], idx, opener)
                return
            except (RangeNotSupported, DownloadCancel, DownloadPause):
                raise
            except Exception as exc:
                _check_pause_cancel()
                if attempt == 3:
                    raise RuntimeError(f"分段 {idx+1} 失败：{exc}") from exc
                _wait_or_abort(0.5 * (2 ** attempt))  # exponential backoff, abortable

    current = threads
    try:
        log(L(f"  ⇢ {current} 线程分段下载，{len(ranges)} 段，单段约 {seg_size / 1024**2:.1f} MB",
             f"  ⇢ {current}-thread segmented download, {len(ranges)} parts, ~{seg_size / 1024**2:.1f} MB each"))
        while True:
            _SPEED_SAMPLES.clear()
            errors: list[str] = []
            with ThreadPoolExecutor(max_workers=current) as pool:
                futures = [pool.submit(work, i, r) for i, r in enumerate(ranges)]
                for f in futures:
                    try:
                        f.result()
                    except (RangeNotSupported, DownloadCancel, DownloadPause):
                        raise
                    except Exception as exc:
                        errors.append(str(exc))
            if not errors:
                break
            if current > 1:
                current = max(1, current // 2)
                log(L(f"  ⇢ {len(errors)} 段未完，降为 {current} 线程续传：" + errors[0],
                 f"  ⇢ {len(errors)} parts incomplete, resuming with {current} threads: " + errors[0]), "WARN")
                continue
            raise RuntimeError("；".join(errors))

        part = Path(str(dst) + ".part")
        digest = hashlib.sha256()
        try:
            with open(part, "wb") as out:
                for i in range(len(ranges)):
                    _check_pause_cancel()
                    seg = Path(str(dst) + f".part.{i}")
                    if not seg.exists():
                        raise RuntimeError(f"分段文件缺失：{seg.name}")
                    with open(seg, "rb") as src:
                        while True:
                            _check_pause_cancel()
                            block = src.read(_IO_CHUNK)
                            if not block:
                                break
                            out.write(block)
                            digest.update(block)
        except (DownloadPause, DownloadCancel):
            # 只删半合并的 .part 容器，.part.N 分段保留供续传
            try:
                part.unlink()
            except OSError:
                pass
            raise
        _set(percent=100.0)
        os.replace(str(part), str(dst))
        # 先把活动分段置空再清理 .part.N，避免测速线程在删除窗口内把 100% 拉回残值。
        # （_ACTIVE_SEGMENTS 为模块级全局，_multi_thread 开头已声明 global）
        _ACTIVE_SEGMENTS = None
        _cleanup_segments(dst)
        return digest.hexdigest().lower()
    finally:
        _ACTIVE_SEGMENTS = None
        if _CANCEL.is_set():
            _cleanup_segments(dst)


def _single_thread(url: str, dst: Path, total: int) -> str:
    """不支持 Range 时的兜底；.part 断点续传。Returns assembled file SHA-256."""
    global _CURRENT_PART
    opener = _opener()
    part = Path(str(dst) + ".part")
    _CURRENT_PART = part
    offset = _file_size(part) if part.exists() else 0
    if total and offset >= total:
        digest = _sha256_of(part)
        os.replace(str(part), str(dst))
        _CURRENT_PART = None
        return digest
    _set(done_bytes=offset, total_bytes=int(total),
         percent=round(min(100.0, offset * 100 / total), 1) if total > 0 else 0.0)
    headers = {"User-Agent": _UA, "Connection": "close"}
    if offset:
        headers["Range"] = f"bytes={offset}-"
    req = urllib.request.Request(url, headers=headers)
    try:
        with opener.open(req, timeout=_TIMEOUT) as resp:
            _register_resp(resp)
            try:
                if offset and getattr(resp, "status", 200) != 206:
                    offset = 0
                mode = "ab" if offset else "wb"
                digest = hashlib.sha256()
                if mode == "ab":
                    # 断点续传：把已有 .part 内容喂进 hash，保证覆盖整文件。
                    with open(part, "rb") as prev:
                        while True:
                            _check_pause_cancel()
                            block = prev.read(_IO_CHUNK)
                            if not block:
                                break
                            digest.update(block)
                with open(part, mode) as f:
                    while True:
                        _check_pause_cancel()
                        try:
                            chunk = resp.read(_CHUNK)
                        except (OSError, ValueError):
                            _check_pause_cancel()
                            raise
                        if not chunk:
                            break
                        f.write(chunk)
                        digest.update(chunk)
                        _progress(len(chunk))
            finally:
                _unregister_resp(resp)
        _check_pause_cancel()
        got = _file_size(part)
        if total and got < total:
            raise RuntimeError(f"下载不完整（{got}/{total} 字节），可重试断点续传")
        digest_hex = digest.hexdigest().lower()
        os.replace(str(part), str(dst))
        _CURRENT_PART = None
        return digest_hex
    except DownloadCancel:
        _cleanup_part(dst)
        raise
    except DownloadPause:
        # 暂停保留 .part，供恢复时从 offset 续传。
        raise
    except Exception:
        # 网络中断保留 .part；只有用户明确终止才清理。
        raise


def _verify(dst: Path, category: str, gpu_cc: int, verify: Callable | None) -> bool:
    if not dst.is_file() or dst.stat().st_size < 1024:
        return False
    if verify is not None:
        try:
            return bool(verify(dst, category, gpu_cc=gpu_cc))
        except Exception:
            return False
    return True


def _download_one(item: dict[str, Any], target_dir: Path, gpu_cc: int, mirror: bool,
                  verify: Callable | None) -> bool:
    """按 魔搭 → HF-Mirror → HF 主站顺序尝试；每源先多线程，失败回退单线程。"""
    cat_dir = target_dir / item["category"]
    cat_dir.mkdir(parents=True, exist_ok=True)
    dst = cat_dir / item["filename"]

    expected = _expected_sha(item, mirror)

    if _verify(dst, item["category"], gpu_cc, verify):
        if expected and not _sha_verified(dst, expected):
            log(L(f"  已存在，正在核对 SHA-256：{item['filename']}", f"  Already exists, verifying SHA-256: {item['filename']}"))
            if _sha256_of(dst, check_abort=True).lower() != expected:
                log(L(f"✗ 已存在文件 SHA-256 不匹配，将重新下载：{item['filename']}",
                    f"✗ Existing file SHA-256 mismatch, re-downloading: {item['filename']}"), "WARN")
                _drop_file(dst)
                _cleanup_part(dst)
            else:
                _mark_sha_verified(dst, expected)
                log(L(f"✓ 已存在且 SHA-256 校验通过，跳过：{item['name']}", f"✓ Exists and SHA-256 verified, skipping: {item['name']}"))
                return True
        else:
            log(L(f"✓ 已存在且校验通过，跳过：{item['name']}", f"✓ Exists and verified, skipping: {item['name']}"))
            return True

    urls: list[str] = []
    if item.get("ms_repo") and item.get("ms_path"):
        urls.append(f"https://www.modelscope.cn/models/{item['ms_repo']}/resolve/master/{item['ms_path']}")
    if item.get("hf_repo") and item.get("hf_path"):
        if mirror:
            urls.append(f"https://hf-mirror.com/{item['hf_repo']}/resolve/main/{item['hf_path']}")
        urls.append(f"https://huggingface.co/{item['hf_repo']}/resolve/main/{item['hf_path']}")
    if not urls:
        raise RuntimeError(f"{item['name']} 没有可用下载地址")

    for url in urls:
        _check_pause_cancel()
        source = ("魔搭" if "modelscope" in url else
                  "HF-Mirror" if "hf-mirror" in url else "HuggingFace 主站")
        log(L(f"→ 连接{source}：{item['name']}", f"→ Connecting to {source}: {item['name']}"))
        try:
            total = _probe_size(url)
            log(L(f"  文件总大小 {total / 1024**3:.2f} GB" if total else "  无法探测总大小，使用单线程",
                 f"  Total size {total / 1024**3:.2f} GB" if total else "  Total size unknown, using single thread"))
            if total > 4 * 1024 * 1024:
                try:
                    actual_sha = _multi_thread(url, dst, total, THREADS)
                except RangeNotSupported:
                    log(L("  服务器不支持分段，回退单线程", "  Server does not support ranges, falling back to single thread"), "WARN")
                    actual_sha = _single_thread(url, dst, total)
            else:
                actual_sha = _single_thread(url, dst, total)

            if not _verify(dst, item["category"], gpu_cc, verify):
                log(L("  文件结构校验未通过，尝试下一个源", "  File structure check failed, trying next source"), "WARN")
                _drop_file(dst)
                _cleanup_part(dst)
                continue

            if expected:
                if actual_sha.lower() != expected:
                    log(L(f"✗ SHA-256 校验失败（期望 {expected[:16]}… / 实际 {actual_sha[:16]}…），换源重试",
                    f"✗ SHA-256 mismatch (expected {expected[:16]}... / got {actual_sha[:16]}...), retrying another source"), "ERROR")
                    _drop_file(dst)
                    _cleanup_part(dst)
                    continue
                _mark_sha_verified(dst, expected)
                log(L(f"✓ 下载完成，SHA-256 校验通过（{expected[:16]}…）：{item['filename']}",
                 f"✓ Download complete, SHA-256 verified ({expected[:16]}...): {item['filename']}"))
            else:
                log(L(f"✓ 下载完成并通过结构校验（源站未提供 SHA-256，无法核对哈希）：{item['filename']}",
                 f"✓ Download complete and structure verified (source provided no SHA-256, hash unchecked): {item['filename']}"), "WARN")
            return True
        except DownloadCancel:
            _cleanup_part(dst)
            raise
        except DownloadPause:
            # 用户暂停：保留分段缓存，恢复时按 offset 续传。
            raise
        except Exception as exc:
            # 网络中断：保留已落盘的分段缓存，可点「恢复下载」续传。
            log(L(f"  {source} 下载中断：{exc}（已保留缓存，可恢复下载续传）",
                 f"  {source} download interrupted: {exc} (cache kept, resumable)"), "WARN")
    return False


def start(catalog: list[dict[str, Any]], model_ids: list[str], target_dir: Path,
          gpu_cc: int, mirror: bool, verify: Callable | None) -> bool:
    """启动下载线程。返回 False 表示已有任务在跑。"""
    global _LAST_JOB, _WORKER
    with _LOCK:
        if _STATE["running"]:
            return False
    old = _WORKER
    if old is not None and old.is_alive() and old is not threading.current_thread():
        old.join(timeout=20)  # 暂停后立刻恢复：等旧线程退出，避免争用同一 .part.N
    with _LOCK:
        if _STATE["running"]:
            return False
        _STATE.update({
            "running": True, "phase": "准备中", "current_model": "", "current_file": "",
            "done_bytes": 0, "total_bytes": 0, "speed": 0.0, "percent": 0.0,
            "done_status": "running", "logs": [], "completed": [], "failed": [],
            "target_dir": str(target_dir),
        })
    _CANCEL.clear()
    _PAUSE.clear()
    _SPEED_SAMPLES.clear()
    _LAST_JOB = {
        "catalog": catalog, "model_ids": list(model_ids), "target_dir": target_dir,
        "gpu_cc": gpu_cc, "mirror": mirror, "verify": verify,
    }
    by_id = {m["id"]: m for m in catalog}
    targets = [by_id[mid] for mid in model_ids if mid in by_id]

    def run() -> None:
        try:
            log(L(f"开始下载 {len(targets)} 项模型 → {target_dir}", f"Downloading {len(targets)} model(s) → {target_dir}"))
            for idx, item in enumerate(targets, 1):
                if _CANCEL.is_set():
                    raise DownloadCancel()
                fname_key = str(item["filename"]).strip().lower()
                _ACTIVE_NAMES.add(fname_key)
                _set(phase=f"第 {idx}/{len(targets)} 项", current_model=item["name"],
                     current_file=item["filename"], done_bytes=0, total_bytes=0, percent=0.0)
                log(L(f"[{idx}/{len(targets)}] {item['name']}（约 {item['size_gb']} GB）",
                     f"[{idx}/{len(targets)}] {item['name']} (~{item['size_gb']} GB)"))
                try:
                    ok = _download_one(item, target_dir, gpu_cc, mirror, verify)
                except (DownloadCancel, DownloadPause):
                    raise
                except Exception as exc:
                    log(L(f"✗ {item['name']} 失败：{exc}", f"✗ {item['name']} failed: {exc}"), "ERROR")
                    ok = False
                finally:
                    _ACTIVE_NAMES.discard(fname_key)
                with _LOCK:
                    (_STATE["completed"] if ok else _STATE["failed"]).append(item["id"])
            if _CANCEL.is_set():
                raise DownloadCancel()
            failed = snapshot()["failed"]
            status = "success" if not failed else "failed"
            log(L("✓ 全部下载完成" if not failed else f"完成，{len(failed)} 项失败，可点恢复下载续传或勾选失败项重试",
                 "✓ All downloads complete" if not failed else f"Done, {len(failed)} failed; use resume or retry the failed items"),
                "INFO" if not failed else "WARN")
            # 全部成功时锁死 100%：最后一项若是「已存在跳过」或走单线程，
            # 不会经过 assemble 的 percent=100，进度条会停在上一项的残值（约 1/3）。
            if status == "success":
                _set(percent=100.0)
            _set(done_status=status)
        except DownloadPause:
            # 暂停文案已由 pause() 写入，这里只兜底状态（避免重复刷日志）
            _set(done_status="paused")
        except DownloadCancel:
            _cleanup_part()
            log(L("已终止下载，未完成的分段与临时文件已清理", "Download stopped; incomplete parts and temp files cleaned"), "WARN")
            _set(done_status="stopped")
        except Exception as exc:
            log(L(f"下载任务异常：{exc}（已下载部分已保留，可点恢复下载续传）",
                 f"Download task error: {exc} (downloaded parts kept, click Resume to continue)"), "ERROR")
            _set(done_status="failed")
        finally:
            # 暂停/网络失败时保留 .part 分段；只有终止或完成才清残留 .part 容器。
            _set(running=False, phase="", current_model="", current_file="", speed=0.0)

    _WORKER = threading.Thread(target=run, daemon=True, name="jv-model-download")
    _WORKER.start()
    return True


def stop() -> None:
    """终止：立即取消、清理已缓存分段并翻转状态，不等 worker 走到 finally。"""
    _PAUSE.clear()
    _CANCEL.set()
    _abort_active_connections()
    _cleanup_part()
    with _LOCK:
        if _STATE["done_status"] == "running":
            _STATE["done_status"] = "stopped"
        _STATE["running"] = False
        _STATE["phase"] = ""
    log(L("已终止下载，未完成的分段与临时文件已清理", "Download stopped; incomplete parts and temp files cleaned"), "WARN")


def pause() -> bool:
    """暂停：立刻断连并翻转 UI 状态，保留 .part 分段缓存供续传。返回 False 表示当前无任务。"""
    with _LOCK:
        running = bool(_STATE["running"])
    if not running:
        return False
    _PAUSE.set()
    _abort_active_connections()  # 打断 resp.read() 长阻塞，worker 秒退
    with _LOCK:
        _STATE["running"] = False
        _STATE["done_status"] = "paused"
        _STATE["phase"] = ""
        _STATE["speed"] = 0.0
    log(L("⏸ 已暂停下载，已下载部分已保留，点「恢复下载」可从断点续传",
         "⏸ Download paused, downloaded parts kept; click Resume to continue from breakpoint"), "WARN")
    return True


def resume() -> bool:
    """恢复：复用上次任务参数重新下载，已落盘分段按 offset 续传。"""
    with _LOCK:
        running = bool(_STATE["running"])
    if running:
        return False
    job = _LAST_JOB
    if not job:
        return False
    return start(
        catalog=job["catalog"], model_ids=job["model_ids"], target_dir=job["target_dir"],
        gpu_cc=job["gpu_cc"], mirror=job["mirror"], verify=job["verify"],
    )


# ------------------------------------------------------------------------------
# Partial-cache scan / clean
# 扫描模型目录里中断下载残留的分段缓存；按 catalog 映射出可续传的模型。
# ------------------------------------------------------------------------------
def scan_partial_caches(models_dirs: list[str], catalog: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """递归扫描各模型目录下的 .part / .part.N 残留，聚合分组。

    resumable=True 表示文件名能匹配 catalog 条目（意味着可复用断点续传）；
    无法匹配的孤立缓存仍会列出，但 resumable=False，仅建议删除。
    正在下载中的模型缓存由 active_download_names() 排除，避免把活动分段误报为残留。
    """
    exclude = active_download_names()
    name_to_model: dict[str, dict[str, Any]] = {}
    for entry in catalog or []:
        for fn in ([entry.get("filename", "")] + list(entry.get("alt_filenames") or [])):
            fn = str(fn).strip()
            if fn:
                name_to_model.setdefault(fn.lower(), entry)

    groups: dict[str, dict[str, Any]] = {}
    seen_dirs: set[str] = set()
    for d in models_dirs or []:
        d = str(d or "").strip().strip('"')
        if not d:
            continue
        dp = Path(d)
        if not dp.is_dir():
            continue
        key_dir = str(dp.resolve()).lower()
        if key_dir in seen_dirs:
            continue
        seen_dirs.add(key_dir)
        try:
            walker = dp.rglob("*")
            for path in walker:
                if not path.is_file():
                    continue
                nm = path.name
                is_seg = False
                base = ""
                if ".part." in nm:
                    base, _, tail = nm.rpartition(".part.")
                    is_seg = tail.isdigit()
                elif nm.endswith(".part"):
                    base = nm[:-len(".part")]
                    is_seg = True
                if not is_seg or base.lower() in exclude:
                    continue
                bkey = f"{key_dir}|{base.lower()}"
                g = groups.get(bkey)
                if g is None:
                    model = name_to_model.get(base.lower())
                    g = {
                        "key": bkey,
                        "filename": base,
                        "category": str((model or {}).get("category") or ""),
                        "model_id": str((model or {}).get("id") or ""),
                        "name": str((model or {}).get("name") or base),
                        "resumable": bool(model),
                        "dir": str(dp),
                        "segments": 0,
                        "bytes": 0,
                        "latest_mtime": 0.0,
                        "files": [],
                    }
                    groups[bkey] = g
                try:
                    stt = path.stat()
                except OSError:
                    continue
                g["segments"] += 1
                g["bytes"] += int(stt.st_size)
                g["latest_mtime"] = max(g["latest_mtime"], float(stt.st_mtime))
                g["files"].append(str(path))
        except OSError:
            continue

    out = sorted(groups.values(), key=lambda x: (-x["bytes"], x["filename"]))
    for g in out:
        g["latest_mtime"] = int(g["latest_mtime"])
        g["size_mb"] = round(g["bytes"] / (1024 * 1024), 1)
        # 不把绝对路径清单回传前端，内部清理按 key 重新扫描。
        g.pop("files", None)
    return out


def clean_partial_caches(models_dirs: list[str], keys: list[str]) -> dict[str, Any]:
    """按 scan 返回的 key 删除分组内所有分段；返回删除文件数与字节数。"""
    wanted = set(keys or [])
    if not wanted:
        return {"removed": 0, "bytes": 0}
    removed = 0
    freed = 0
    seen_dirs: set[str] = set()
    for d in models_dirs or []:
        d = str(d or "").strip().strip('"')
        if not d:
            continue
        dp = Path(d)
        if not dp.is_dir():
            continue
        key_dir = str(dp.resolve()).lower()
        if key_dir in seen_dirs:
            continue
        seen_dirs.add(key_dir)
        try:
            for path in list(dp.rglob("*")):
                if not path.is_file():
                    continue
                nm = path.name
                if ".part." in nm:
                    base, _, tail = nm.rpartition(".part.")
                    if not tail.isdigit():
                        continue
                elif nm.endswith(".part"):
                    base = nm[:-len(".part")]
                else:
                    continue
                bkey = f"{key_dir}|{base.lower()}"
                if bkey not in wanted:
                    continue
                try:
                    size = int(path.stat().st_size)
                    path.unlink()
                    removed += 1
                    freed += size
                except OSError:
                    continue
        except OSError:
            continue
    return {"removed": removed, "bytes": freed}
