# -*- coding: utf-8 -*-
"""引擎常驻 serve 模式：指纹判定与常驻进程生成链路。

由 app.py P2① 迁移落位；只依赖 core 与域内兄弟模块。"""
from __future__ import annotations

import base64, hashlib, time
from jeekvision.core import state
from jeekvision.core.gpuenv import _engine_subprocess_env, _inject_engine_model_env
from jeekvision.core.modelscan import _taeh3_preview_installed
from jeekvision.core.state import BIN_DIR
from jeekvision.core.tasks import TASKS
from jeekvision import serve_client
from pathlib import Path
from typing import Any


# ==============================================================================
# Global Task Runner & Live Log Broadcaster (Single GPU Serial Queue)
# ==============================================================================
# ---------------------------------------------------------------------------
def _serve_enabled(cfg: dict[str, Any] | None = None) -> bool:
    """Generation always uses the one-shot render process."""
    return False


def _serve_fingerprint(boot_args: list[str]) -> str:
    """serve 启动时绑定模型/精度/显存；这些参数变化才需要重启。"""
    joined = "|".join(str(x) for x in boot_args)
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()[:16]


def _serve_preview_mode(req: Any, cfg: dict[str, Any] | None = None) -> str:
    """serve 端预览模式：off / linear / vae，与前端「采样预览」选择一致。

    serve 用请求级 preview 字段，引擎按 TELA_MODELS/vae_approx/ 查找 TAEH3；
    安装了解码器时下发 vae，HTTP 预览帧为带纹理细节的真彩 PNG；缺解码器时
    降级 linear，避免预览失败拖垮生成。
    """
    mode = str(getattr(req, "preview_mode", "linear") or "linear").strip().lower()
    if mode == "off":
        return "off"
    if mode == "neural" and _taeh3_preview_installed(cfg):
        return "vae"
    return "linear"


def _run_serve_generation(
    cmd: list[str],
    out_path: Path,
    req: Any,
    cfg: dict[str, Any],
) -> int:
    """用常驻 serve 执行生成，把成品写到 out_path。成功返回 0，失败返回非 0。

    进度写 TASKS.progress_pct；预览 PNG 走 TASKS 广播（若前端已接）；取消由
    TASKS.cancel_flag 驱动、转 DELETE /v1/videos/{id}。失败时抛 serve 错误由上层兜底。
    """
    from jeekvision.serve_client import build_video_spec, parse_cli_plan, ServeError

    boot_args, _top, _opts = parse_cli_plan(cmd)
    fp = _serve_fingerprint(boot_args)
    mgr = serve_client.init_serve_manager(
        state.TELA_EXE, bin_dir=BIN_DIR, log=TASKS.log,
        base_env=_inject_engine_model_env(_engine_subprocess_env(state.TELA_EXE), cfg),
    )
    mgr.ensure(boot_args, fp, timeout=1800.0)

    spec = build_video_spec(cmd, preview=_serve_preview_mode(req, cfg))
    # --start-free 下模型在首次渲染时才加载，首条任务仍需等待一次冷加载（后续秒级）。
    if mgr.fingerprint and not getattr(mgr, "_first_run_done", False):
        TASKS.log("[serve] 首次任务：常驻服务将加载模型（约一次冷加载），后续任务秒级启动。")
    job_id = mgr.submit(spec)
    mgr._first_run_done = True
    TASKS.log(f"[serve] 任务已提交 id={job_id}")
    out_path.parent.mkdir(parents=True, exist_ok=True)

    last_step = ""
    have_preview = ""
    poll = 0.0
    while True:
        # 取消：DELETE 单个任务，不影响常驻进程
        if TASKS.cancel_flag:
            TASKS.log("[serve] 收到取消，停止当前任务…")
            try:
                mgr.cancel(job_id)
            except Exception:
                pass
            return 130

        state = mgr.status(job_id)
        status = str(state.get("status") or "").lower()
        prog = state.get("progress")
        if isinstance(prog, (int, float)):
            TASKS.progress_pct = round(min(99.0, max(0.0, float(prog))), 1)

        if status == "completed":
            TASKS.progress_pct = 100.0
            break
        if status in ("failed", "cancelled", "canceled"):
            err = state.get("error") or ""
            if isinstance(err, dict):
                err = err.get("message") or str(err)
            raise ServeError(f"serve 生成失败: {err or status}")

        # 预览轮询（每 2.5 秒），PNG 字节广播给前端；失败静默忽略
        if status == "in_progress" and time.monotonic() - poll >= 2.5:
            poll = time.monotonic()
            got = mgr.preview(job_id)
            if got:
                png, step = got
                if step and step != have_preview:
                    have_preview = step
                    try:
                        TASKS._broadcast({"type": "serve_preview", "png": base64.b64encode(png).decode("ascii"), "step": step})
                        TASKS.log(f"[serve] 预览已更新 step={step}")
                    except Exception:
                        pass
        time.sleep(1.0)

    data = mgr.content(job_id)
    out_path.write_bytes(data)
    # 常驻模式：任务完成后保留模型与显存驻留，下次任务秒级启动。
    # 不再主动 free_vram——那会每次把模型卸掉，等于常驻失效；
    # 显存由引擎的 --idle-unload-seconds 空闲策略自行管理，用户也可手动「释放模型和缓存」。
    return 0
