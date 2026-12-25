# -*- coding: utf-8 -*-
"""常驻 tela serve 客户端（v0.1.6 B30）。

设计要点：
- 一个常驻 `tela serve` 子进程，模型只加载一次；每次生成转成一次 `POST /v1/videos`。
- 分段四参数（window-frames/overlap/rope/blend）经 HttpPolicy::allow 透传，不丢长视频分段。
- 模型/精度/显存预算等 deny 类参数绑定在 serve 启动时，配置指纹变化时优雅重启。
- 预览走 `GET /v1/videos/{id}/preview`（PNG），失败不影响生成；取消走 DELETE。
- 仅当 app 的 engine_mode=serve 时启用；render 模式完全不走这里，保证可一键回退。

本模块只用标准库，不依赖 fastapi/requests，便于单独测试。
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Callable

# 这些 key 在 HTTP 请求里是 HttpPolicy::deny 或 bare_model_id，只能在 serve 启动时绑定。
# v0.1.7 B41：tela 0.5.26 native/src/engine/options.cpp 中 lora/dial/controlnet/upscaler
# 与 checkpoint 同为 HttpPolicy::bare_model_id；HTTP options 里带路径分隔符会直接 400
# "'options' must be a bare model identifier without path separators"。
# 但 serve 命令行启动参数（CLI 策略）允许绝对路径，故放 boot_args 绑定，
# 换 LoRA/控制网等会改变 boot_args 指纹并自动重启常驻服务。
BOOT_ONLY_KEYS = frozenset({
    "checkpoint", "preset", "models", "text-encoder", "tokenizer",
    "quant", "vram-budget", "ram-budget", "spill-dir", "gpu-limit",
    "cuda-graph", "preview", "residency", "device", "hadamard",
    "encode-cache", "preload-codecs", "strict-fastpath", "one-shot", "oneshot",
    "decode", "act-scales", "hessians", "capture-hessians", "format",
    "qkv-chunk", "refiner-residency",
    "lora", "dial", "controlnet", "upscaler",
})

# 直接在 RenderSpec 顶层处理的字段（其余走 options=key=value）。
TOP_LEVEL_KEYS = frozenset({
    "prompt", "prompt-neg", "size", "width", "height", "frames", "seconds",
    "cfg", "seed", "crf", "pix-fmt", "video-codec", "video-preset",
})

# 与生成本身无关、或 serve 自行管理、不下发的 key。
# preview-scale 是 render CLI 的预览倍率；serve 的 HTTP /v1/videos 不认这个 option，
# 下发会直接 400 unknown option，导致常驻链路失败回退 render。预览开关仍由请求级
# preview 字段控制（见 _serve_preview_mode），倍率用 serve 默认值，故此处丢弃。
DROP_KEYS = frozenset({"out", "name", "overwrite", "models", "preset", "preview-scale"})


class ServeError(RuntimeError):
    pass


def _looks_like_flag(tok: Any) -> bool:
    """负数（-1 / -0.5）是 --seed 的值，不是下一个 flag。"""
    s = str(tok)
    if not s.startswith("-"):
        return False
    return not bool(re.fullmatch(r"-\d+(?:\.\d+)?", s))


def parse_cli_plan(cmd: list[str]) -> tuple[list[str], dict[str, str], dict[str, list[str]]]:
    """把 `tela render` 的 cmd 数组拆成 (启动参数, 顶层字段, options 字典)。

    返回:
      boot_args: --key value 形式，serve 启动时拼进去（deny 类 + 模型/精度）。
      top: 顶层 JSON 字段（prompt/size/frames/...）。
      options: key -> [value,...]，重复 key（如 ref/lora）保留多次。

    支持 --key value / --key=value / -o value / 裸 flag（--spark）。
    cmd[0] 是可执行文件，cmd[1] 通常是子命令 render，均跳过。
    """
    boot_args: list[str] = []
    top: dict[str, str] = {}
    options: dict[str, list[str]] = {}

    i = 0
    if i < len(cmd):
        i += 1  # exe
    if i < len(cmd) and not str(cmd[i]).startswith("-"):
        i += 1  # 子命令（render / serve）

    def norm_key(raw: str) -> str:
        k = raw.lstrip("-").replace("_", "-").lower()
        if k == "o":  # -o <path> 等价于 --out
            return "out"
        return k

    def add(k: str, v: str) -> None:
        key = norm_key(k)
        if key in DROP_KEYS:
            return
        if key == "preview":
            # serve 用请求级 preview 字段控制，启动参数里不下发，避免格式不兼容。
            return
        if key in BOOT_ONLY_KEYS:
            boot_args.extend([f"--{key}", v])
        elif key in TOP_LEVEL_KEYS:
            top[key] = v
        else:
            options.setdefault(key, []).append(v)

    while i < len(cmd):
        tok = cmd[i]
        if not str(tok).startswith("-"):
            i += 1
            continue
        if "=" in tok:
            k, v = tok.split("=", 1)
            add(k, v)
            i += 1
            continue
        key = norm_key(tok)
        if i + 1 < len(cmd) and not _looks_like_flag(cmd[i + 1]):
            add(tok, cmd[i + 1])
            i += 2
        else:
            options.setdefault(key, []).append("on")
            i += 1
    return boot_args, top, options


def _expand_at_file(value: str) -> str:
    """CLI 的 @file 是本地文件引用；HTTP JSON 必须传文本本身。"""
    v = str(value or "").strip()
    if v.startswith("@") and len(v) > 1:
        p = Path(v[1:])
        try:
            if p.is_file():
                return p.read_text(encoding="utf-8")
        except Exception:
            return v
    return v


def build_video_spec(
    cmd: list[str],
    *,
    preview: str = "off",
) -> dict[str, Any]:
    """把 render cmd 转成 POST /v1/videos 的 JSON body。"""
    _boot, top, options = parse_cli_plan(cmd)
    spec: dict[str, Any] = dict(top)

    # @file 展开成真实文本（中文提示词走文件，HTTP 不会读文件）
    for k in ("prompt", "prompt-neg"):
        if k in spec:
            spec[k] = _expand_at_file(spec[k])

    if preview:
        spec["preview"] = preview

    flat: list[str] = []
    for key, values in options.items():
        if key in ("ref", "refs", "image", "images", "video", "videos"):
            for v in values:
                flat.append(f"ref={v}")
        elif key in ("audio", "audios"):
            # v0.1.7 B41：--audio generate 是音频模式，不是参考媒体；
            # 误映射成 ref=generate 会让 serve 把 "generate" 当作参考文件路径解析。
            for v in values:
                flat.append(f"audio={v}")
        else:
            for v in values:
                flat.append(f"{key}={v}")
    if flat:
        spec["options"] = flat
    return spec


class ServeManager:
    """单实例的常驻 tela serve 管理器。线程安全，供生成 worker 调用。"""

    def __init__(
        self,
        exe: Path,
        *,
        bin_dir: Path,
        log: Callable[[str], None] | None = None,
        base_env: dict[str, str] | None = None,
    ) -> None:
        self.exe = Path(exe)
        self.bin_dir = Path(bin_dir)
        self.log = log or (lambda _m: None)
        # 由 app 传入已修好的引擎环境（PATH 含系统 DLL 目录等）；缺省用当前环境。
        self.base_env = base_env
        self.proc: subprocess.Popen | None = None
        self.port = 0
        self.fingerprint = ""
        self.lock = threading.RLock()
        self._log_lines: list[str] = []
        self._reader_thread: threading.Thread | None = None

    # ---------- 基础 ----------
    def _free_port(self) -> int:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", 0))
            return int(s.getsockname()[1])

    def url(self, path: str) -> str:
        return f"http://127.0.0.1:{self.port}{path}"

    def alive(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def _ready(self) -> bool:
        if not self.alive():
            return False
        try:
            with urllib.request.urlopen(self.url("/health"), timeout=3) as r:
                if r.status != 200:
                    return False
                data = json.loads(r.read().decode("utf-8") or "{}")
                return bool(data.get("ready", False))
        except Exception:
            return False

    def _pump_log(self) -> None:
        if self.proc is None or self.proc.stdout is None:
            return
        for raw in iter(self.proc.stdout.readline, b""):
            line = raw.decode("utf-8", "replace").rstrip()
            if not line:
                continue
            try:
                self._log_lines.append(line)
            except Exception:
                pass
            self.log(f"[serve] {line}")

    # ---------- 生命周期 ----------
    def ensure(self, boot_args: list[str], fingerprint: str, *, timeout: float = 1800.0) -> None:
        """确保 serve 已就绪且加载的是目标模型组合；指纹变化则优雅重启。"""
        with self.lock:
            if self.alive() and fingerprint == self.fingerprint and self._ready():
                return
            if self.alive():
                self.log("[serve] 模型配置变化，重启常驻服务…")
                self.stop()

            self.port = self._free_port()
            work = self.bin_dir.parent / "cache" / "serve"
            work.mkdir(parents=True, exist_ok=True)
            cmd = [
                str(self.exe), "serve",
                "--listen", f"127.0.0.1:{self.port}",
                "--work-dir", str(work),
                "--allow-local-paths",
                "--start-free",          # 启动不加载模型，首次渲染再载
                "--idle-unload-seconds", "600",
                *boot_args,
            ]
            env = dict(self.base_env) if self.base_env else dict(os.environ)
            env["NO_COLOR"] = "1"
            env["PYTHONUNBUFFERED"] = "1"
            self.log(f"[serve] 启动常驻进程 port={self.port}")
            try:
                self.proc = subprocess.Popen(
                    cmd,
                    cwd=str(self.exe.parent),
                    env=env,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                )
            except OSError as exc:
                raise ServeError(f"tela serve 启动失败: {exc}") from exc

            self._log_lines = []
            self._reader_thread = threading.Thread(target=self._pump_log, daemon=True)
            self._reader_thread.start()

            started = time.monotonic()
            while time.monotonic() - started < timeout:
                if not self.alive():
                    tail = "\n".join(list(self._log_lines)[-15:])
                    raise ServeError(f"tela serve 加载时退出:\n{tail}")
                if self._ready():
                    self.fingerprint = fingerprint
                    self.log("[serve] 常驻服务已就绪")
                    return
                time.sleep(1.0)
            self.stop()
            raise ServeError("tela serve 加载超时，已停止")

    def stop(self) -> None:
        with self.lock:
            proc, self.proc = self.proc, None
            self.fingerprint = ""
            if proc is None or proc.poll() is not None:
                return
            try:
                proc.terminate()
                proc.wait(15)
            except subprocess.TimeoutExpired:
                proc.kill()
            except Exception:
                pass
            self.log("[serve] 常驻服务已关闭")

    # ---------- 生成 ----------
    def submit(self, spec: dict[str, Any]) -> str:
        r = self._call("POST", "/v1/videos", body=spec, timeout=120)
        job_id = str(r.get("id") or "")
        if not job_id:
            raise ServeError(f"serve 未返回任务 id: {r}")
        return job_id

    def status(self, job_id: str) -> dict[str, Any]:
        return self._call("GET", f"/v1/videos/{job_id}", timeout=30)

    def preview(self, job_id: str) -> tuple[bytes, str] | None:
        """返回 (png字节, step)；无新预览/失败返回 None，绝不影响生成。"""
        try:
            with urllib.request.urlopen(self.url(f"/v1/videos/{job_id}/preview"), timeout=20) as r:
                step = r.headers.get("X-Tela-Preview-Step", "")
                data = r.read()
                if not data:
                    return None
                return data, step
        except Exception:
            return None

    def content(self, job_id: str) -> bytes:
        try:
            with urllib.request.urlopen(self.url(f"/v1/videos/{job_id}/content"), timeout=600) as r:
                return r.read()
        except urllib.error.HTTPError as exc:
            raise ServeError(f"取片失败 HTTP {exc.code}") from exc
        except Exception as exc:
            raise ServeError(f"取片失败: {exc}") from exc

    def cancel(self, job_id: str) -> bool:
        try:
            self._call("DELETE", f"/v1/videos/{job_id}", timeout=30)
            return True
        except Exception:
            return False

    def free_vram(self) -> bool:
        try:
            self._call("POST", "/free", body={}, timeout=60)
            return True
        except Exception:
            return False

    def _call(self, method: str, path: str, *, body: dict | None = None, timeout: float = 60.0) -> dict:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            self.url(path),
            data=data,
            method=method,
            headers={"Content-Type": "application/json"} if data else {},
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
                return json.loads(raw.decode("utf-8")) if raw else {}
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", "replace")
            msg = raw[:300]
            try:
                j = json.loads(raw)
                msg = (j.get("error") or {}).get("message") or msg
            except Exception:
                pass
            raise ServeError(f"serve 拒绝请求 HTTP {exc.code}: {msg}") from exc
        except urllib.error.URLError as exc:
            raise ServeError(f"连不上 tela 常驻服务: {exc.reason}") from exc


SERVEMGR: ServeManager | None = None


def get_serve_manager() -> ServeManager | None:
    return SERVEMGR


def init_serve_manager(
    exe: Path,
    bin_dir: Path,
    log: Callable[[str], None] | None = None,
    base_env: dict[str, str] | None = None,
) -> ServeManager:
    global SERVEMGR
    if SERVEMGR is None:
        SERVEMGR = ServeManager(exe, bin_dir=bin_dir, log=log, base_env=base_env)
    elif base_env is not None:
        SERVEMGR.base_env = base_env
    return SERVEMGR
