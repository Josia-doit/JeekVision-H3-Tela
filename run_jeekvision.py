# -*- coding: utf-8 -*-
r"""吉客视界 launcher & lightweight update supervisor.

Compatible with embedded Python `._pth` isolated mode (ComfyUI portable packages ship
`python_embeded\python.exe` alongside `python3xx._pth`, where CWD and `PYTHONPATH` are
ignored). This launcher explicitly prepends the 吉客视界 root directory to `sys.path`,
switches CWD to root, and supervises `jeekvision.app` so exit code 42 cleanly applies a
verified staged update (or rollback) and restarts on the exact same local port.
"""

from __future__ import annotations

import os
from pathlib import Path
import runpy
import socket
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.abspath(__file__))
UPDATE_RESTART_EXIT_CODE = 42
# 纯重启（不应用更新）：worker 以该码退出后 supervisor 直接重新拉起 worker，
# 不走 _apply_staged_update。设置页「重启程序」按钮使用，达到"重新运行 cmd + 页面刷新"的效果。
PLAIN_RESTART_EXIT_CODE = 43


def _ensure_root_path() -> None:
    if ROOT not in sys.path:
        sys.path.insert(0, ROOT)
    try:
        os.chdir(ROOT)
    except OSError:
        pass
    parts = [p for p in os.environ.get("PYTHONPATH", "").split(os.pathsep) if p]
    if ROOT not in parts:
        os.environ["PYTHONPATH"] = os.pathsep.join([ROOT] + parts)


def _pick_free_port(preferred: int = 17890) -> int:
    for port in range(preferred, preferred + 30):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                if s.connect_ex(("127.0.0.1", port)) != 0:
                    return port
        except OSError:
            continue
    return preferred


def _run_worker() -> None:
    _ensure_root_path()
    runpy.run_module("jeekvision.app", run_name="__main__", alter_sys=True)


def _apply_staged_update() -> int:
    updater_py = Path(ROOT) / "jeekvision" / "updater.py"
    if not updater_py.is_file():
        return 1
    cmd = [sys.executable, str(updater_py), "--apply", "--root", ROOT]
    proc = subprocess.run(cmd, cwd=ROOT)
    return int(proc.returncode)


def _run_supervisor(extra_args: list[str]) -> int:
    _ensure_root_path()
    env = os.environ.copy()
    env["TELA_SUPERVISED"] = "1"
    if not env.get("TELA_PORT"):
        env["TELA_PORT"] = str(_pick_free_port(17890))

    restart_timestamps: list[float] = []

    while True:
        # 每次拉起 worker 都允许它打开前端窗口：更新重启时旧窗口已被后端关闭，
        # 新 worker 需要重新开一个窗口加载新版本页面。
        child_env = env.copy()
        cmd = [sys.executable, os.path.abspath(__file__), "--worker", *extra_args]
        try:
            proc = subprocess.run(cmd, cwd=ROOT, env=child_env)
            rc = int(proc.returncode)
        except KeyboardInterrupt:
            return 0

        now = time.monotonic()
        restart_timestamps = [t for t in restart_timestamps if now - t < 60.0]

        if rc == UPDATE_RESTART_EXIT_CODE:
            restart_timestamps.append(now)
            if len(restart_timestamps) > 3:
                print("[吉客视界] Too many update restarts within 60s; aborting supervisor loop.", file=sys.stderr)
                return 1
            print("\n[吉客视界] Applying verified update and restarting service...")
            _apply_staged_update()
            time.sleep(0.4)
            continue

        if rc == PLAIN_RESTART_EXIT_CODE:
            # 设置页「重启程序」：不应用更新，直接重新拉起 worker。
            # 新 worker 启动时会重新打开前端 --app 窗口，页面随之加载为最新状态。
            restart_timestamps.append(now)
            if len(restart_timestamps) > 3:
                print("[吉客视界] Too many restarts within 60s; aborting supervisor loop.", file=sys.stderr)
                return 1
            print("\n[吉客视界] Restarting service (no update) ...")
            time.sleep(0.4)
            continue

        return rc


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if "--worker" in args:
        _run_worker()
        return 0
    return _run_supervisor(args)


if __name__ == "__main__":
    sys.exit(main())
