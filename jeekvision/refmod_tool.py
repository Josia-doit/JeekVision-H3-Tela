# -*- coding: utf-8 -*-
"""吉客视界 RefMod 制作工具：把几张参考图固化成可复用的角色调制文件。

调用 tela refmod 子命令，输出落到 <models_dir>/refmods/*.safetensors。
日志与进度留在独立状态里，由制作弹窗自己轮询展示，不占用主界面日志条。
"""
from __future__ import annotations

import os
import re
import subprocess
import threading
import time
from pathlib import Path
from typing import Any

_STATE: dict[str, Any] = {
    "running": False,
    "phase": "",
    "done_status": "idle",  # idle | running | success | failed | stopped
    "logs": [],
    "built_name": "",
    "built_path": "",
}
_LOCK = threading.Lock()
_CANCEL = threading.Event()
_WORKER: threading.Thread | None = None
_PROC: subprocess.Popen | None = None


def L(zh: str, en: str) -> tuple[str, str]:
    """一条文案 = (中文, English)，一比一并列。"""
    return (zh, en)


def log(msg, level: str = "INFO") -> None:
    """写 RefMod 日志。msg 可为 (中文, English) 二元组或纯字符串。"""
    if isinstance(msg, tuple):
        zh, en = msg
    else:
        zh, en = str(msg), str(msg)
    with _LOCK:
        _STATE["logs"].append({"t": time.strftime("%H:%M:%S"), "level": level, "msg": zh, "msg_en": en})
        if len(_STATE["logs"]) > 800:
            del _STATE["logs"][:400]


def snapshot(since: int = 0) -> dict[str, Any]:
    with _LOCK:
        data = dict(_STATE)
        data["logs"] = _STATE["logs"][since:]
        data["log_cursor"] = len(_STATE["logs"])
    return data


def _set(**kwargs: Any) -> None:
    with _LOCK:
        _STATE.update(kwargs)


THUMB_MAX = 600  # 预览图最长边上限（像素）


def make_thumb(refs: list[str], models_dir: str, name: str) -> str:
    """取第一张参考图生成预览图，最长边不超过 THUMB_MAX，随 RefMod 一起落盘。失败返回空串。"""
    try:
        from PIL import Image, ImageOps
    except Exception:
        return ""
    im: Image.Image | None = None
    for p in refs:
        try:
            candidate = Image.open(p)
            candidate.load()
            im = candidate.convert("RGB")
            break
        except Exception:
            continue
    if im is None:
        return ""
    fitted = ImageOps.contain(im, (THUMB_MAX, THUMB_MAX))
    thumb_dir = Path(str(models_dir or "").strip().strip('"')) / "refmods" / "thumbs"
    try:
        thumb_dir.mkdir(parents=True, exist_ok=True)
        out = thumb_dir / f"{name}.jpg"
        fitted.save(out, "JPEG", quality=85, optimize=True)
        return str(out)
    except OSError:
        return ""


def list_refmods(models_dir: str) -> list[dict[str, Any]]:
    """扫描 <models_dir>/refmods/*.safetensors，并附带四宫格缩略图路径。"""
    out: list[dict[str, Any]] = []
    base = Path(str(models_dir or "").strip().strip('"'))
    folder = base / "refmods"
    if not folder.is_dir():
        return out
    for p in sorted(folder.glob("*.safetensors"), key=lambda x: x.name.lower()):
        try:
            st = p.stat()
            thumb = folder / "thumbs" / f"{p.stem}.jpg"
            out.append({
                "name": p.stem,
                "path": str(p),
                "size_kb": round(st.st_size / 1024, 1),
                "mtime": time.strftime("%Y-%m-%d %H:%M", time.localtime(st.st_mtime)),
                "thumb": str(thumb) if thumb.is_file() else "",
            })
        except OSError:
            continue
    return out


def valid_name(name: str) -> tuple[bool, str]:
    """tela 只接受英文/数字文件名；给前端一个明确提示。"""
    n = (name or "").strip()
    if not n:
        return False, "名称不能为空"
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", n):
        return False, "名称只能用英文字母、数字、下划线、减号（中文名 tela 读不了）"
    return True, ""


def unique_name(name: str, models_dir: str) -> str:
    """落盘若同名则递增末尾序号：RefMod_121001 → RefMod_121002；序号用完则加位数。"""
    base = Path(str(models_dir or "").strip().strip('"')) / "refmods"
    m = re.match(r"^(.*?)(\d+)$", name)
    if m:
        stem, width, n = m.group(1), len(m.group(2)), int(m.group(2))
    else:
        stem, width, n = name + "_", 2, 0
    candidate = name
    while (base / f"{candidate}.safetensors").exists():
        n += 1
        w = max(width, len(str(n)))
        candidate = f"{stem}{n:0{w}d}"
        if len(candidate) > 64:  # 兜底：随机 6 位十六进制
            import secrets
            candidate = f"RefMod_{secrets.token_hex(3)}"
            break
    return candidate


def start(tela_exe: str, models_dir: str, refs: list[str], name: str, dtype: str,
          *, concept: str = "", description: str = "", retention: str = "",
          mask: str = "", device: int = 0, frames: int = 0, size: str = "",
          max_seconds: float = 0.0, ref_sizes: list[str] | None = None) -> bool:
    """启动制作线程。返回 False 表示已有任务在跑。"""
    with _LOCK:
        if _STATE["running"]:
            return False
        _STATE.update({
            "running": True, "phase": "准备中", "done_status": "running",
            "logs": [], "built_name": "", "built_path": "",
        })
    _CANCEL.clear()

    def run() -> None:
        global _PROC
        try:
            exe = Path(tela_exe)
            if not exe.is_file():
                raise RuntimeError(f"找不到 tela 引擎：{exe}")
            cmd = [str(exe), "refmod"]
            for i, r in enumerate(refs):
                rs = ""
                if ref_sizes and i < len(ref_sizes):
                    rs = str(ref_sizes[i] or "").strip()
                cmd += ["--ref", (r + ":" + rs) if rs else r]
            cmd += ["-o", name, "--models", models_dir, "--dtype", dtype or "f16"]
            if concept.strip():
                cmd += ["--concept", concept.strip()]
            if description.strip():
                cmd += ["--description", description.strip()]
            if retention.strip():
                cmd += ["--retention", retention.strip()]
            if mask.strip():
                cmd += ["--mask", mask.strip()]
            if frames and int(frames) > 0:
                cmd += ["--frames", str(int(frames))]
            if size.strip():
                cmd += ["--size", size.strip()]
            if max_seconds and float(max_seconds) > 0:
                cmd += ["--max-seconds", str(float(max_seconds))]
            if device:
                cmd += ["--device", str(int(device))]
            log(L(f"开始制作 RefMod「{name}」：{len(refs)} 张参考图 · 精度 {dtype or 'f16'}",
                 f"Building RefMod '{name}': {len(refs)} reference images · precision {dtype or 'f16'}"))
            log(L("命令：" + " ".join(f'"{x}"' if " " in x else x for x in cmd[1:]),
                 "Command: " + " ".join(f'"{x}"' if " " in x else x for x in cmd[1:])))
            t0 = time.time()
            env = dict(os.environ)
            env.setdefault("PYTHONIOENCODING", "utf-8")
            # 引擎内部会调 ffprobe 探测参考图；确保 ffmpeg 目录在子进程 PATH 里
            ffdir = exe.parent.parent.parent.parent / "tela" / "runtime" / "ffmpeg"
            if not ffdir.is_dir():
                ffdir = exe.parent.parent / "runtime" / "ffmpeg"
            if not ffdir.is_dir():
                ffdir = Path(__file__).resolve().parent.parent.parent / "tela" / "runtime" / "ffmpeg"
            if ffdir.is_dir():
                # 兼容 bash 启动器传入的冒号分隔 PATH：统一按 Windows 分号重建
                parts = [p for p in env.get("PATH", "").split(os.pathsep) if p]
                if str(ffdir) not in parts:
                    env["PATH"] = str(ffdir) + os.pathsep + env.get("PATH", "")
            _PROC = subprocess.Popen(
                cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding="utf-8", errors="replace", bufsize=1,
                env=env, cwd=str(exe.parent),
                creationflags=(subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0),
            )
            assert _PROC.stdout is not None
            captured: list[str] = []
            for line in _PROC.stdout:
                if _CANCEL.is_set():
                    raise KeyboardInterrupt()
                line = line.rstrip()
                if line:
                    captured.append(line)
                    log(line)
            code = _PROC.wait()
            if _CANCEL.is_set():
                raise KeyboardInterrupt()
            out = Path(models_dir) / "refmods" / f"{name}.safetensors"
            if code == 0 and out.is_file():
                _set(built_name=name, built_path=str(out))
                thumb_path = make_thumb(refs, models_dir, name)
                if thumb_path:
                    log(L(f"✓ 已生成预览图：{thumb_path}（最长边 {THUMB_MAX}px）",
                         f"✓ Preview generated: {thumb_path} (longest side {THUMB_MAX}px)"))
                log(L(f"✓ 制作完成：{out}（{round(out.stat().st_size / 1024, 1)} KB，{time.time() - t0:.1f} 秒）",
                 f"✓ Build complete: {out} ({round(out.stat().st_size / 1024, 1)} KB, {time.time() - t0:.1f}s)"))
                log(L(f"回到主界面 RefMod 下拉选「{name}」，强度与副本数按需设置即可。",
                 f"Back in the main UI, select '{name}' in the RefMod dropdown and set strength/copies as needed."))
                _set(done_status="success")
            else:
                log(L(f"✗ 制作失败（退出码 {code}）。常见原因：参考图路径含中文、名称已存在、磁盘满。",
                 f"✗ Build failed (exit {code}). Common causes: non-ASCII reference path, name already exists, disk full."), "ERROR")
                _set(done_status="failed")
        except KeyboardInterrupt:
            log(L("已停止制作 RefMod", "RefMod build stopped"), "WARN")
            _set(done_status="stopped")
        except Exception as exc:
            log(L(f"制作异常：{exc}", f"Build error: {exc}"), "ERROR")
            _set(done_status="failed")
        finally:
            if _PROC is not None and _PROC.poll() is None:
                try:
                    _PROC.terminate()
                except OSError:
                    pass
            _PROC = None
            _set(running=False, phase="")

    global _WORKER
    _WORKER = threading.Thread(target=run, daemon=True, name="jv-refmod-build")
    _WORKER.start()
    return True


def stop() -> None:
    _CANCEL.set()
    # 立即掐断子进程（tela refmod 可能耗时长），不必等 stdout 读到下一行才检查取消。
    proc = _PROC
    if proc is not None:
        try:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except Exception:
                    proc.kill()
        except Exception:
            pass
    with _LOCK:
        if _STATE["done_status"] == "running":
            _STATE["done_status"] = "stopped"
        _STATE["running"] = False
        _STATE["phase"] = ""
    log(L("已停止制作 RefMod", "RefMod build stopped"), "WARN")
