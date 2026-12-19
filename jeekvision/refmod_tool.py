# -*- coding: utf-8 -*-
"""吉客视界 RefMod 制作工具：把几张参考图固化成可复用的角色调制文件。

调用 tela refmod 子命令，输出落到 <models_dir>/refmods/*.safetensors。
日志与进度留在独立状态里，由制作弹窗自己轮询展示，不占用主界面日志条。
"""
from __future__ import annotations

import json
import os
import re
import struct
import subprocess
import threading
import time
import urllib.parse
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


THUMB_MAX = 600  # 四宫格预览图整体最长边（像素），每格 = THUMB_MAX/2


def _find_ffmpeg() -> str:
    """定位 ffmpeg：优先统一依赖目录 runtime/，兼容引擎目录 engines/bin 与 PATH。"""
    here = Path(__file__).resolve().parent
    for base in (here.parent / "runtime", here.parent / "engines" / "bin", here.parent / "bin", here):
        exe = base / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
        if exe.is_file():
            return str(exe)
    found = os.environ.get("PATH", "").split(os.pathsep)
    for d in found:
        exe = Path(d) / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
        if exe.is_file():
            return str(exe)
    return ""


def _find_ffprobe() -> str:
    """定位 ffprobe：与 ffmpeg 同规则（runtime 优先，兼容引擎目录与 PATH）。"""
    exe = Path(_find_ffmpeg())
    if exe:
        cand = exe.with_name("ffprobe.exe" if os.name == "nt" else "ffprobe")
        if cand.is_file():
            return str(cand)
    here = Path(__file__).resolve().parent
    for base in (here.parent / "runtime", here.parent / "engines" / "bin", here.parent / "bin", here):
        cand = base / ("ffprobe.exe" if os.name == "nt" else "ffprobe")
        if cand.is_file():
            return str(cand)
    for d in os.environ.get("PATH", "").split(os.pathsep):
        cand = Path(d) / ("ffprobe.exe" if os.name == "nt" else "ffprobe")
        if cand.is_file():
            return str(cand)
    return ""


def _probe_wh(ffprobe: str, path: str) -> tuple[int, int]:
    """读图片真实宽高，供无黑边拼接按比例计算。失败返回 (0, 0)。"""
    if not ffprobe:
        return 0, 0
    try:
        exe = Path(ffprobe)
        env = dict(os.environ)
        # ffprobe 的 DLL 靠 PATH 解析：runtime 优先，兼容引擎目录与 exe 同目录。
        parts = [p for p in env.get("PATH", "").split(os.pathsep) if p]
        for d in (exe.parent, exe.parent.parent / "runtime", exe.parent.parent / "engines" / "bin"):
            ds = str(d)
            if d.is_dir() and ds not in parts:
                parts.insert(0, ds)
        env["PATH"] = os.pathsep.join(parts)
        proc = subprocess.run(
            [ffprobe, "-v", "error", "-show_entries", "stream=width,height",
             "-of", "csv=p=0", path],
            capture_output=True, text=True, timeout=20, env=env,
            creationflags=(subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0),
        )
        lines = (proc.stdout or "").strip().splitlines()
        if lines:
            w, h = lines[0].split(",")[:2]
            return int(w), int(h)
    except Exception:
        pass
    return 0, 0


def _even(v: float) -> int:
    """向下取正偶数：ffmpeg hstack/vstack 需要拼接边为偶数像素。"""
    n = max(2, int(v))
    return n if n % 2 == 0 else n - 1


def make_thumb(refs: list[str], models_dir: str, name: str) -> str:
    """把最多 4 张参考图拼成无黑边预览图（整体最长边 <= THUMB_MAX），
    随 RefMod 落到 refmods/thumbs/。用内置 ffmpeg + ffprobe，不依赖 Pillow。
    单图直接等比缩；多图按各自真实宽高比算目标尺寸再 scale + hstack/vstack，
    不 pad、不补黑边。竖图横向并排、横图纵向排列；4 图做两行/两列，拼缝严格对齐。
    返回缩略图文件名（不含目录），由 API 拼成可访问的 URL。失败返回空串。"""
    ffmpeg = _find_ffmpeg()
    if not ffmpeg or not refs:
        return ""
    thumb_dir = Path(str(models_dir or "").strip().strip('"')) / "refmods" / "thumbs"
    try:
        thumb_dir.mkdir(parents=True, exist_ok=True)
    except OSError:
        return ""
    out = thumb_dir / f"{name}.jpg"

    # 收集最多 4 张存在的参考图（保持用户拖拽顺序）
    picked = []
    for p in refs:
        ps = str(p).strip().strip('"')
        if ps and Path(ps).is_file():
            picked.append(ps)
        if len(picked) >= 4:
            break
    if not picked:
        return ""

    def one_shot(src: str) -> str:
        """兜底：单图等比缩小（长边 <= THUMB_MAX），无黑边。"""
        cmd1 = [ffmpeg, "-y", "-v", "error", "-i", src,
                "-vf", f"scale={THUMB_MAX}:{THUMB_MAX}:force_original_aspect_ratio=decrease,setsar=1",
                "-frames:v", "1", "-q:v", "3", str(out)]
        try:
            p1 = subprocess.run(
                cmd1, capture_output=True, timeout=60,
                creationflags=(subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0),
            )
            if p1.returncode == 0 and out.is_file() and out.stat().st_size > 0:
                return out.name
        except Exception:
            pass
        return ""

    ffprobe = _find_ffprobe()
    sizes = [_probe_wh(ffprobe, p) for p in picked]
    usable = [(p, w, h) for p, (w, h) in zip(picked, sizes) if w > 0 and h > 0]
    if not usable:  # ffprobe 全失败：用第一张兜底
        return one_shot(picked[0])
    if len(usable) == 1:  # 单图：直接等比缩，不拼
        return one_shot(usable[0][0])

    ratios = [w / h for _, w, h in usable]
    portrait = sum(1 for _, w, h in usable if h > w) > len(usable) / 2
    n = len(usable)
    filt: list[str] = []

    def put(i: int, tw: int, th: int) -> None:
        filt.append(f"[{i}:v]scale={max(2, int(tw))}:{max(2, int(th))},setsar=1[s{i}]")

    if n <= 3:
        if portrait:  # 竖图横向并排：统一高度，宽度按比例
            H = _even(THUMB_MAX / sum(ratios))
            for i, r in enumerate(ratios):
                put(i, _even(r * H), H)
        else:  # 横图纵向排列：统一宽度，高度按比例
            W = _even(THUMB_MAX / sum(1.0 / r for r in ratios))
            for i, r in enumerate(ratios):
                put(i, W, _even(W / r))
        stack = "hstack" if portrait else "vstack"
        filt.append("".join(f"[s{i}]" for i in range(n)) + f"{stack}=inputs={n}[mid]")
    elif portrait:
        # 4 图竖：AB 一行、CD 一行，每行内高度一致；两行总宽严格相等
        Wrow = _even(THUMB_MAX)
        H1 = _even(Wrow / (ratios[0] + ratios[1]))
        H2 = _even(Wrow / (ratios[2] + ratios[3]))
        w0 = _even(ratios[0] * H1); w1 = Wrow - w0
        w2 = _even(ratios[2] * H2); w3 = Wrow - w2
        put(0, w0, H1); put(1, w1, H1); put(2, w2, H2); put(3, w3, H2)
        filt.append("[s0][s1]hstack=inputs=2[r0]")
        filt.append("[s2][s3]hstack=inputs=2[r1]")
        filt.append("[r0][r1]vstack=inputs=2[mid]")
    else:
        # 4 图横：AC 一列、BD 一列，每列内宽度一致；两列总高严格相等
        Hcol = _even(THUMB_MAX)
        W1 = _even(Hcol / (1.0 / ratios[0] + 1.0 / ratios[1]))
        W2 = _even(Hcol / (1.0 / ratios[2] + 1.0 / ratios[3]))
        h0 = _even(W1 / ratios[0]); h1 = Hcol - h0
        h2 = _even(W2 / ratios[2]); h3 = Hcol - h2
        put(0, W1, h0); put(1, W1, h1); put(2, W2, h2); put(3, W2, h3)
        filt.append("[s0][s1]vstack=inputs=2[c0]")
        filt.append("[s2][s3]vstack=inputs=2[c1]")
        filt.append("[c0][c1]hstack=inputs=2[mid]")

    # 整体再等比缩一次，保证最长边 <= THUMB_MAX（不引入黑边）
    filt.append(f"[mid]scale={THUMB_MAX}:{THUMB_MAX}:force_original_aspect_ratio=decrease,setsar=1[grid]")
    cmd = [ffmpeg, "-y", "-v", "error"]
    for p, _, _ in usable:
        cmd += ["-i", p]
    cmd += ["-filter_complex", ";".join(filt),
            "-map", "[grid]", "-frames:v", "1", "-q:v", "3", str(out)]
    try:
        proc = subprocess.run(
            cmd, capture_output=True, timeout=60,
            creationflags=(subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0),
        )
        if proc.returncode == 0 and out.is_file() and out.stat().st_size > 0:
            return out.name
    except Exception:
        pass
    return one_shot(usable[0][0])


def read_refmod_meta(path: Path) -> tuple[str, str]:
    """从 safetensors 头部 __metadata__.refmod_meta 读 (concept_type, description)。
    bundle 取第一个成员的类型；读不到返回空串，不影响列表展示。"""
    try:
        with open(path, "rb") as f:
            head_len = struct.unpack("<Q", f.read(8))[0]
            if head_len <= 0 or head_len > 16 * 1024 * 1024:
                return "", ""
            header = json.loads(f.read(head_len).decode("utf-8"))
        raw = header.get("__metadata__", {}).get("refmod_meta", "")
        meta = json.loads(raw) if isinstance(raw, str) and raw else (raw if isinstance(raw, dict) else {})
        concept = str(meta.get("concept_type") or "")
        desc = str(meta.get("description") or "")
        if not concept:
            members = meta.get("members") or []
            if members and isinstance(members[0], dict):
                concept = str(members[0].get("concept_type") or "")
        return concept.strip(), desc.strip()
    except Exception:
        return "", ""


def list_refmods(models_dir: str) -> list[dict[str, Any]]:
    """扫描 <models_dir>/refmods/*.safetensors，附带缩略图路径、类型与说明。"""
    out: list[dict[str, Any]] = []
    base = Path(str(models_dir or "").strip().strip('"'))
    folder = base / "refmods"
    if not folder.is_dir():
        return out
    for p in sorted(folder.glob("*.safetensors"), key=lambda x: x.name.lower()):
        try:
            st = p.stat()
            thumb = folder / "thumbs" / f"{p.stem}.jpg"
            concept, desc = read_refmod_meta(p)
            out.append({
                "name": p.stem,
                "path": str(p),
                "size_kb": round(st.st_size / 1024, 1),
                "mtime": time.strftime("%Y-%m-%d %H:%M", time.localtime(st.st_mtime)),
                # 返回可访问的 URL，前端 <img src> 直接用（本地绝对路径浏览器加载不了）。
                "thumb": ("/api/refmods/thumb?name=" + urllib.parse.quote(p.stem)) if thumb.is_file() else "",
                "concept": concept,
                "description": desc,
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


def pick_vram_budget(vram_total_gb: float, vram_free_gb: float, explicit: str = "") -> str:
    """给 refmod 选一个保守的 --vram-budget：低于当前可用显存，避免 preflight OOM。
    refmod 只需视频/音频 VAE，显存需求远小于视频生成，按可用显存留安全余量即可。
    返回空串表示不注入（让引擎自决）。"""
    if explicit and explicit.strip():
        return explicit.strip()
    try:
        total = float(vram_total_gb or 0)
        free = float(vram_free_gb or 0)
    except (TypeError, ValueError):
        return ""
    if free <= 0 or total <= 0:
        return ""  # 探测不到就交给引擎自决
    # 预算 = 可用显存的 70%，向下取整到 0.5GB，夹到 [2GB, 12GB]。
    budget = max(2.0, min(12.0, int(free * 0.7 * 2) / 2))
    return f"{int(budget) if budget == int(budget) else budget}gb"


def start(tela_exe: str, models_dir: str, refs: list[str], name: str, dtype: str,
          *, concept: str = "", description: str = "", retention: str = "",
          mask: str = "", device: int = 0, frames: int = 0, size: str = "",
          max_seconds: float = 0.0, ref_sizes: list[str] | None = None,
          vram_budget: str = "") -> bool:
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
            # 低显存机器：显式注入预算，绕过引擎 preflight 的 OOM 退出（它是制作失败的真实原因）。
            if vram_budget.strip():
                cmd += ["--vram-budget", vram_budget.strip()]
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
            # 引擎内部会调 ffprobe 探测参考图；ffmpeg/ffprobe 现统一放 runtime/，
            # 同时兼容旧安装（engines/bin）。两个目录都注入子进程 PATH。
            runtime_dir = Path(__file__).resolve().parent.parent / "runtime"
            for ffdir in (runtime_dir, exe.parent):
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
                    log(L(f"✓ 已生成四宫格预览图：{thumb_path}（{len(refs) if len(refs) < 4 else 4} 张参考图）",
                         f"✓ Grid preview generated: {thumb_path} ({min(len(refs), 4)} refs)"))
                log(L(f"✓ 制作完成：{out}（{round(out.stat().st_size / 1024, 1)} KB，{time.time() - t0:.1f} 秒）",
                 f"✓ Build complete: {out} ({round(out.stat().st_size / 1024, 1)} KB, {time.time() - t0:.1f}s)"))
                log(L(f"回到主界面 RefMod 下拉选「{name}」，强度与副本数按需设置即可。",
                 f"Back in the main UI, select '{name}' in the RefMod dropdown and set strength/copies as needed."))
                _set(done_status="success")
            else:
                # 根据引擎真实输出判断原因，避免用固定文案误导（用户已排查过那些都不成立）。
                tail = "\n".join(captured[-25:]).lower()
                if "out of memory" in tail or "vram" in tail or "memory" in tail and "free" in tail:
                    reason_zh = "显存不足。已尝试自动注入 --vram-budget；可关闭占用显存的程序（浏览器/其它 AI 应用）后重试。"
                    reason_en = "Out of VRAM. A --vram-budget was injected; close other VRAM-heavy apps (browser/other AI) and retry."
                elif "ref not found" in tail or "no such file" in tail or "not found" in tail:
                    reason_zh = "参考图路径无效或文件不存在，请重新上传参考图。"
                    reason_en = "Reference image path is invalid or missing; re-upload the reference images."
                elif "disk" in tail or "space" in tail or "no space" in tail:
                    reason_zh = "磁盘空间不足，请清理模型所在磁盘后重试。"
                    reason_en = "Not enough disk space; free up space on the model drive and retry."
                else:
                    reason_zh = "引擎报错，请查看上方日志末尾的原始输出定位原因。"
                    reason_en = "Engine error; see the raw output at the end of the log above."
                log(L(f"✗ 制作失败（退出码 {code}）：{reason_zh}",
                     f"✗ Build failed (exit {code}): {reason_en}"), "ERROR")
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


def _refmod_paths(models_dir: str, name: str) -> tuple[Path, Path]:
    """返回 (safetensors 路径, 缩略图路径)；name 仅取文件名部分，防目录穿越。"""
    safe = Path(name).name
    base = Path(str(models_dir or "").strip().strip('"')) / "refmods"
    return base / f"{safe}.safetensors", base / "thumbs" / f"{safe}.jpg"


def rename_refmod(models_dir: str, old: str, new: str) -> tuple[bool, str, str]:
    """重命名一个 RefMod（含缩略图）。返回 (是否成功, 新名, 错误信息)。"""
    good, err = valid_name(new)
    if not good:
        return False, new, err
    src, src_thumb = _refmod_paths(models_dir, old)
    dst, dst_thumb = _refmod_paths(models_dir, new)
    if not src.is_file():
        return False, new, "原 RefMod 不存在"
    if dst.exists():
        return False, new, "目标名称已存在"
    if _STATE["running"]:
        return False, new, "制作任务进行中，无法重命名"
    try:
        src.rename(dst)
        if src_thumb.is_file():
            src_thumb.rename(dst_thumb)
    except OSError as exc:
        return False, new, f"重命名失败：{exc}"
    return True, new, ""


def delete_refmod(models_dir: str, name: str) -> tuple[bool, str]:
    """删除一个 RefMod（含缩略图）。返回 (是否成功, 错误信息)。"""
    if _STATE["running"]:
        return False, "制作任务进行中，无法删除"
    target, thumb = _refmod_paths(models_dir, name)
    if not target.is_file():
        return False, "RefMod 不存在"
    try:
        target.unlink()
        if thumb.is_file():
            thumb.unlink()
    except OSError as exc:
        return False, f"删除失败：{exc}"
    return True, ""
