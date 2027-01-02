# -*- coding: utf-8 -*-
"""任务管理器：后台任务生命周期、HUD 里程碑进度、日志广播与引擎子进程。

TASKS 为全局单例（模块导入即创建），app 与各 worker 直接引用。"""
from __future__ import annotations

import datetime, io, json, math, os, queue, re, subprocess, sys, threading, time, traceback
from collections import deque
from pathlib import Path
from typing import Any

from fastapi import HTTPException

from jeekvision.core.gpuenv import _engine_subprocess_env, _inject_engine_model_env
from jeekvision.core.hud import (
    ANSI_RE, TelaHudParser, _HUD_ETA_RE, _HUD_MILESTONE_RE, _HUD_PHASE_RE,
    _HUD_SECONDS_RE, _HUD_STEP_LINE_RE, _HUD_STEP_RE, _hud_bar_ratio, _pick_best_hud_line,
)
from jeekvision.core.runlog import (
    DEBUG_LOG_FILE, _ensure_run_log_dir, _format_run_banner, _resolve_source_page,
    _serialize_log_params, _write_param_snapshot, fmt_elapsed,
)
from jeekvision.core.state import APP_VERSION, BIN_DIR, ROOT_DIR, RUN_LOG_DIR
from jeekvision.core.vram import current_host_ram_gib, tela_host_reserve_gib


class TaskManager:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.running = False
        self.run_seq = 0
        self.task_type = ""
        self.title = ""
        self.source_page = ""
        self.source_label = ""
        self.progress_text = ""
        # 由 tela HUD 里程碑解析出的真实进度百分比（0~100）；-1 表示引擎尚未回报。
        self.progress_pct: float = -1.0
        # 视频超分时 tela 把整个视频当成 step 1/1，行内进度条恒为空，拿不到真实百分比。
        # 这里用「预期总耗时 + 已运行时间」做平滑估算作为下限，真实 HUD 百分比到达更高值时优先。
        # progress_assist_total <= 0 表示未启用。
        self.progress_assist_total: float = 0.0
        self.progress_assist_started: float = 0.0
        self.progress_assist_cap: float = 98.0
        self.last_result: dict[str, Any] | None = None
        self.last_error: str = ""
        self.started_at: float = 0.0
        self.elapsed_sec: float = 0.0
        self.proc: subprocess.Popen[str] | None = None
        self.cancel_flag = False
        self.history: deque[str] = deque(maxlen=2000)
        self.hud_lines: list[str] = []
        self.hud_status: str = ""
        self.run_meta: dict[str, Any] = {}
        # 引擎当前阶段只由 HUD 里程碑写入。心跳日志不能再读 progress_text，
        # 否则 self.log() 会把心跳本身写成阶段，导致每条日志越滚越长。
        self.engine_stage: str = ""
        self._last_hud_milestone: str = ""
        self._last_step_key: tuple[int, int] | None = None
        # encode/decode 的 HUD 行是「原地刷新的字符动画 + 累计秒数」，不是进度条。
        # 动画字符来回滚动，秒数是全任务时钟；中间帧没有信息量。日志只记两条：
        # 进入阶段记「开始文本编码/解码」+ 起始单调时钟，离开阶段记「完成，用时 X 秒」。
        self._phase_started_at: float = 0.0
        # Independent wall-clock timer for the current generation stage.
        self.phase_label: str = "加载模型"
        self.phase_started_at: float = 0.0
        self.current_run_log: Path | None = None
        self.subscribers: list[queue.Queue[dict[str, Any]]] = []

    def _record_hud_milestone(self, plain: str) -> None:
        # tela 的 HUD 是终端即时重绘界面，不是系统日志；开头的 ░▒▓█ 只是装饰条。
        # 记录时去掉装饰，只留引擎真正给出的阶段文本。
        cleaned = " ".join((plain or "").split())
        cleaned = re.sub(r"^[\s▀░▒▓█→·.]+", "", cleaned)
        if not cleaned:
            return
        sm = _HUD_STEP_LINE_RE.search(cleaned)
        if sm:
            # 采样/完成行按 (类型, 已步数, 总步数) 去重：逐步记录真实进度，
            # 不再因 base_key 恒为 "step" 而永久停在第一步；同一步的高频重绘不刷屏。
            kind = sm.group(1).lower()
            step, total = int(sm.group(2)), max(1, int(sm.group(3)))
            base_key = "done" if kind == "done" else "step"
            # done N/M 与 step N/M 视为同一进度点，避免收尾时重复打两条 N/M。
            step_key = (step, total)
            if step_key == self._last_step_key:
                return
            self._last_step_key = step_key
            self.engine_stage = cleaned[:70]
            if base_key != self._last_hud_milestone:
                _PHASE_LABELS = {"loading": "加载模型", "encode": "文本编码", "step": "采样",
                                 "decode": "解码", "done": "封装输出"}
                self.phase_label = _PHASE_LABELS.get(base_key, self.phase_label)
                self.phase_started_at = time.monotonic()
            if self._last_hud_milestone in ("encode", "decode"):
                self._close_phase_log()
            self._last_hud_milestone = base_key
            sec_m = _HUD_SECONDS_RE.search(cleaned)
            eta_m = _HUD_ETA_RE.search(cleaned)
            suffix = f" · 累计 {sec_m.group(1)} s" if sec_m else ""
            if eta_m:
                suffix += f" · 预计 ~{eta_m.group(1)} s"
            self.log(f"[Tela] {'采样完成' if kind == 'done' else '采样'} {step}/{total} 步{suffix}")
            # 实测驱动：Viggle Remake 等引擎即使未下发 --window-frames，也可能按内部窗口上限
            # 自动切段（如 10s 片段报 12 步 = 2 段 × 6 步）。首次看到真实总步数时如实补日志
            # 并修正 run_meta，避免界面继续显示「整段直出 / 1 段」。
            rm = self.run_meta if isinstance(self.run_meta, dict) else {}
            if rm.get("engine_split_detect") and step == 1:
                planned = int(rm.get("planned_steps") or 0)
                if planned > 0 and total > planned and total % planned == 0:
                    detected = total // planned
                    if int(rm.get("segments") or 1) != detected:
                        self.log(
                            f"⚠ 引擎实际分段：{detected} 段 × {planned} 步 = {total} 次采样"
                            f"（未下发 --window-frames，由引擎内部自动切窗，片段 {rm.get('clip_dur', '—')}s）"
                        )
                        patched = dict(rm)
                        patched.update({
                            "segments": detected,
                            "steps_total": planned,
                            "use_window": True,
                            "segment_source": "engine",
                        })
                        self.set_run_meta(patched)
            return
        m = _HUD_MILESTONE_RE.search(cleaned)
        if not m:
            return
        key = m.group(1).lower()
        # step/done 里程碑带步数（如 "step 1/4"），阶段名只取首个词，
        # 否则 "step 1/4" 查不到阶段标签、且每一步都会误判成阶段切换。
        base_key = key.split()[0]
        self.engine_stage = cleaned[:70]
        if base_key != self._last_hud_milestone:
            _PHASE_LABELS = {"loading": "加载模型", "encode": "文本编码", "step": "采样",
                             "decode": "解码", "done": "封装输出"}
            self.phase_label = _PHASE_LABELS.get(base_key, self.phase_label)
            self.phase_started_at = time.monotonic()
        if base_key in ("encode", "decode"):
            # 字符动画是原地刷新，秒数是全任务累计时间，中间帧没有信息量。
            # 只记首尾两条：首次进入记开始，离开/结束时记用时。
            if base_key != self._last_hud_milestone:
                self._last_hud_milestone = base_key
                self._phase_started_at = time.monotonic()
                self.log(f"[Tela] 开始{'文本编码' if base_key == 'encode' else '解码'}")
            return
        # 切到非编码/解码阶段：先把上一个长阶段收尾记用时。
        if self._last_hud_milestone in ("encode", "decode"):
            self._close_phase_log()
        if base_key != self._last_hud_milestone:
            self._last_hud_milestone = base_key
            self.log(f"[Tela] {cleaned[:160]}")

    def _close_phase_log(self) -> None:
        """任务结束/阶段切换时，给 encode/decode 补一条用时日志。"""
        phase = self._last_hud_milestone
        if phase in ("encode", "decode") and self._phase_started_at > 0:
            dur = max(0.0, time.monotonic() - self._phase_started_at)
            self.log(f"[Tela] {'文本编码' if phase == 'encode' else '解码'}完成，用时 {dur:.1f} 秒")
        self._phase_started_at = 0.0

    def _broadcast(self, payload: dict[str, Any]) -> None:
        for q in list(self.subscribers):
            try:
                q.put_nowait(payload)
            except queue.Full:
                try:
                    q.get_nowait()
                    q.put_nowait(payload)
                except Exception:
                    pass

    def _record_progress(self, plain: str) -> None:
        """解析 tela HUD 行里的 step/done/encode/decode，写入数值进度百分比。

        tela HUD 没有直接的百分比字段，但每条里程碑都带 step k/n 与行内进度条，
        encode/decode 各占首尾一小段。按 step 行 + 行内 bar 插值得到平滑进度。
        """
        if not plain:
            return
        m = _HUD_STEP_RE.search(plain)
        if m:
            step, total = int(m.group(2)), max(1, int(m.group(3)))
            ratio = _hud_bar_ratio(plain)
            if m.group(1).lower() == "done":
                self.progress_pct = 100.0
            else:
                # encode ≈ 5%、decode ≈ 5%、steps 平分中间 90%；行内 bar 做 step 内插值。
                self.progress_pct = round(min(99.0, 5.0 + ((step - 1) + ratio) / total * 90.0), 1)
            return
        pm = _HUD_PHASE_RE.search(plain)
        if pm:
            ratio = _hud_bar_ratio(plain)
            if pm.group(1).lower() == "decode":
                self.progress_pct = round(95.0 + ratio * 4.0, 1)
            else:  # encode
                self.progress_pct = round(ratio * 5.0, 1)

    def begin_progress_assist(self, total_sec: float, cap: float = 98.0) -> None:
        """为「tela 不报逐步百分比」的任务（视频超分）启动基于时间的进度估算。

        total_sec 是预期总耗时；进度按 elapsed/total 平滑逼近 cap，但不会超过真实
        HUD 百分比（effective_progress_pct 取两者较大值）。任务完成时会置 100%。
        """
        self.progress_assist_total = max(0.0, float(total_sec))
        self.progress_assist_started = time.monotonic()
        self.progress_assist_cap = max(1.0, min(99.0, float(cap)))

    def end_progress_assist(self) -> None:
        self.progress_assist_total = 0.0
        self.progress_assist_started = 0.0

    def effective_progress_pct(self) -> float:
        """对外进度：真实 HUD 百分比优先，时间估算作为下限兜底。"""
        real = self.progress_pct
        est = -1.0
        if self.running and self.progress_assist_total > 0:
            elapsed = time.monotonic() - self.progress_assist_started
            ratio = elapsed / self.progress_assist_total
            # 平滑逼近 cap，越接近预期耗时增长越慢，避免提前顶到上限后停住。
            est = round(self.progress_assist_cap * (1.0 - math.exp(-2.6 * ratio)), 1)
        if real < 0:
            return est
        if est < 0:
            return real
        return max(real, est)

    def update_hud(self, lines: list[str]) -> None:
        self.hud_lines = list(lines)
        # 一帧 HUD 快照常同时含加载/采样/汇总多行，择优取信息量最大的一行，
        # 避免旧帧残留的 step 1/8 抢过最新的 step 8/8。
        plain = _pick_best_hud_line(lines)
        if plain:
            self.progress_text = plain[:140]
            self._record_hud_milestone(plain)
            self._record_progress(plain)
        self._broadcast({"hud_lines": self.hud_lines})

    def update_hud_status(self, raw_line: str) -> None:
        self.hud_status = raw_line
        plain = ANSI_RE.sub("", raw_line).strip()
        if plain:
            self.progress_text = plain[:140]
            self._record_hud_milestone(plain)
            self._record_progress(plain)
        self._broadcast({"hud_status": self.hud_status})

    def set_run_meta(self, meta: dict[str, Any]) -> None:
        """Publish the authoritative per-run segmentation/steps info to the UI.

        Computed after the real (post-orchestration) plan is compiled, so the task
        panel can show the true segment count / per-segment steps instead of the
        preview-time value (which is single-pass before '||' beats are injected).
        """
        self.run_meta = dict(meta or {})
        self._broadcast({"run_meta": self.run_meta})

    def log(self, msg: str, is_progress_cr: bool = False, preserve_ansi: bool = False) -> None:
        clean = ANSI_RE.sub("", msg).rstrip("\r\n")
        if not clean.strip():
            return
        ts = datetime.datetime.now().strftime("%H:%M:%S")
        prefix = f"[{ts}] [进度] " if is_progress_cr else f"[{ts}] "
        line = f"{prefix}{clean}"
        self.history.append(line)
        self.progress_text = clean[:140]
        try:
            with open(DEBUG_LOG_FILE, "a", encoding="utf-8") as lf:
                lf.write(line + "\n")
        except OSError:
            pass
        if self.current_run_log is not None:
            try:
                with open(self.current_run_log, "a", encoding="utf-8") as lf:
                    lf.write(line + "\n")
            except OSError:
                pass
        payload: dict[str, Any] = {"line": line}
        if preserve_ansi and "\x1b[" in msg:
            payload["ansi"] = f"{prefix}{msg.rstrip(chr(13) + chr(10))}"
        self._broadcast(payload)

    def start_task(self, task_type: str, title: str, target_fn, *args) -> None:
        with self.lock:
            if self.running:
                raise HTTPException(status_code=409, detail=f"当前正在执行任务：{self.title}，请等待完成或先点击停止。")
            self.running = True
            self.run_seq += 1
            self.task_type = task_type
            self.title = title
            self.source_page, self.source_label = _resolve_source_page(args[0] if args else None, task_type)
            self.progress_text = "正在启动..."
            self.progress_pct = -1.0
            self.engine_stage = ""
            self.progress_assist_total = 0.0
            self.progress_assist_started = 0.0
            self.progress_assist_cap = 98.0
            self.last_error = ""
            self.last_result = None
            self.started_at = time.monotonic()
            self.elapsed_sec = 0.0
            self.cancel_flag = False
            self.history.clear()
            self.hud_lines = []
            self.hud_status = ""
            self.run_meta = {}
            self._last_hud_milestone = ""
            self._last_step_key = None
            self._phase_started_at = 0.0
            self.phase_label = "加载模型"
            self.phase_started_at = self.started_at
            self._broadcast({"clear_hud": True})
            try:
                DEBUG_LOG_FILE.write_text(
                    f"=== 吉客视界 v{APP_VERSION} Debug Log ({datetime.datetime.now().isoformat()}) ===\n",
                    encoding="utf-8",
                )
            except OSError:
                pass
            # 每次任务一份独立归档日志（参数快照 + 全程引擎输出 + 结果）。
            _ensure_run_log_dir()
            stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
            safe_type = re.sub(r"[^A-Za-z0-9_-]", "_", task_type) or "task"
            safe_source = re.sub(r"[^A-Za-z0-9_-]", "_", self.source_page) or "unknown"
            self.current_run_log = RUN_LOG_DIR / f"{stamp}_{safe_type}_{safe_source}.log"
            try:
                self.current_run_log.write_text("", encoding="utf-8")
            except OSError:
                self.current_run_log = None
            if self.current_run_log is not None:
                _write_param_snapshot(self.current_run_log, task_type, title, args)

        def wrapper() -> None:
            self.log(f"▶ 开始任务：{title} (类型={task_type} | 页面={self.source_label} [{self.source_page}])")
            if self.current_run_log is not None:
                self.log(f"📄 完整运行日志：{self.current_run_log}")
            for _banner_line in _format_run_banner(task_type, title, args):
                self.log(_banner_line)
            self.log(f"[调试信息] Python={sys.executable} | 工作目录={ROOT_DIR}")
            try:
                res = target_fn(*args)
                if self.cancel_flag:
                    self.last_error = "任务已手动取消"
                    self.log("⏹ 任务已由用户手动取消。")
                else:
                    self.last_result = res or {"ok": True}
                    self.log(f"✅ 任务完成：{title}")
            except RuntimeError as exc:
                if self.cancel_flag:
                    self.last_error = "任务已手动取消"
                    self.log("⏹ 任务已由用户手动取消。")
                else:
                    self.last_error = str(exc)
                    self.log(f"❌ 任务未完成：{exc}")
            except Exception as exc:
                if self.cancel_flag:
                    self.last_error = "任务已手动取消"
                    self.log("⏹ 任务已由用户手动取消。")
                else:
                    self.last_error = str(exc)
                    self.log(f"❌ 程序内部异常：{exc}")
                for tb_line in traceback.format_exc().splitlines():
                    if tb_line.strip():
                        self.log(f"  [Traceback] {tb_line}")
            finally:
                # 若任务在编码/解码阶段被中断或失败，补一条用时收尾日志。
                try:
                    self._close_phase_log()
                except Exception:
                    pass
                with self.lock:
                    self.proc = None
                    self.running = False
                    if self.started_at:
                        self.elapsed_sec = round(time.monotonic() - self.started_at, 1)
                    if self.cancel_flag:
                        self.progress_text = f"总耗时 {fmt_elapsed(self.elapsed_sec)} · 已手动取消"
                    elif self.last_error:
                        self.progress_text = f"总耗时 {fmt_elapsed(self.elapsed_sec)} · 已中止"
                    else:
                        self.progress_text = f"总耗时 {fmt_elapsed(self.elapsed_sec)}"
                self._write_run_summary()

        threading.Thread(target=wrapper, daemon=True).start()

    def live_elapsed(self) -> tuple[float, str]:
        """Elapsed time that ticks while the task is still running.

        elapsed_sec is only finalized in the worker's finally block, so polling
        during a long render would otherwise always read 0. While running, derive
        it from the monotonic start clock; once done, use the frozen value.
        """
        sec = self.elapsed_sec
        if self.running and self.started_at:
            sec = max(0.0, time.monotonic() - self.started_at)
        return round(sec, 1), fmt_elapsed(sec)

    def phase_elapsed(self) -> tuple[str, str]:
        """Current stage label and its independent wall-clock duration (HH:MM:SS)."""
        if not self.running or not self.phase_started_at:
            return self.phase_label, "00:00:00"
        return self.phase_label, fmt_elapsed(time.monotonic() - self.phase_started_at)

    def _write_run_summary(self) -> None:
        """Append a final result block to the per-run log file."""
        if self.current_run_log is None:
            return
        summary = {
            "event": "task_end",
            "title": self.title,
            "task_type": self.task_type,
            "source_page": self.source_page,
            "source_label": self.source_label,
            "ended_at": datetime.datetime.now().isoformat(timespec="seconds"),
            "elapsed_sec": self.elapsed_sec,
            "ok": not bool(self.last_error),
            "cancelled": bool(self.cancel_flag),
            "error": self.last_error or None,
            "result": _serialize_log_params(self.last_result) if self.last_result is not None else None,
        }
        try:
            with open(self.current_run_log, "a", encoding="utf-8") as lf:
                lf.write("\n=== RESULT SUMMARY (JSON) ===\n")
                lf.write(json.dumps(summary, ensure_ascii=False, indent=2, default=str))
                lf.write("\n=== END OF RUN ===\n")
        except OSError:
            pass

    def run_cmd(
        self,
        cmd: list[str],
        cwd: Path | None = None,
        env: dict[str, str] | None = None,
        capture_tela_hud: bool = False,
        heartbeat: bool = False,
    ) -> int:
        if self.cancel_flag:
            raise RuntimeError("任务已取消")
        work_cwd = cwd or BIN_DIR
        cmd_display = " ".join(f'"{c}"' if (" " in c and not c.startswith('"')) else c for c in cmd)
        self.log(f"[CMD] {cmd_display}")
        if env:
            env_summary = ", ".join(f"{k}={v}" for k, v in env.items() if v != "")
            if env_summary:
                self.log(f"[ENV] {env_summary}")

        merged_env = dict(os.environ)
        merged_env["PYTHONUNBUFFERED"] = "1"
        merged_env["PYTHONIOENCODING"] = "utf-8"
        merged_env["NO_COLOR"] = "1"
        merged_env["PIP_PROGRESS_BAR"] = "on"
        merged_env["TQDM_MININTERVAL"] = "1.0"
        # 与 serve / doctor 共用同一套模型根注入，避免系统残留 TELA_MODELS 干扰。
        _inject_engine_model_env(merged_env)
        if env:
            for k, v in env.items():
                if v == "":
                    merged_env.pop(k, None)
                else:
                    merged_env[k] = v
        # 子进程 PATH 统一走原生 Windows 分号格式（兼容从 Git Bash / MSYS 启动的场景）。
        _exe0 = Path(str(cmd[0]).strip('"'))
        if _exe0.is_file():
            merged_env["PATH"] = _engine_subprocess_env(_exe0).get("PATH", merged_env.get("PATH", ""))

        creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        if capture_tela_hud:
            proc = subprocess.Popen(
                cmd,
                cwd=str(work_cwd),
                env=merged_env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                bufsize=0,
                creationflags=creationflags,
            )
            assert proc.stdout is not None
            stream = io.TextIOWrapper(proc.stdout, encoding="utf-8", errors="replace", newline="")
        else:
            proc = subprocess.Popen(
                cmd,
                cwd=str(work_cwd),
                env=merged_env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                creationflags=creationflags,
            )
            assert proc.stdout is not None
            stream = proc.stdout
        with self.lock:
            self.proc = proc
        self.log(f"[PROC] 子进程已启动 PID={proc.pid}")

        # 长任务（尤其视频超分）可能连续十几分钟没有可识别的 HUD 里程碑，
        # 用户会误以为第二个进程没拉起。这里给超分链路加低频心跳，明确证明进程仍在执行。
        t0 = time.monotonic()
        heartbeat_stop = threading.Event()
        if heartbeat:
            def _heartbeat() -> None:
                while not heartbeat_stop.wait(15):
                    if proc.poll() is not None or self.cancel_flag:
                        break
                    elapsed = time.monotonic() - t0
                    # 独立墙钟计时：总用时 + 当前阶段用时，均为 HH:MM:SS。
                    phase_label, phase_text = self.phase_elapsed()
                    self.log(f"引擎运行中 · 已用 {fmt_elapsed(elapsed)} · {phase_label} {phase_text}")

            threading.Thread(target=_heartbeat, name="jv-engine-heartbeat", daemon=True).start()

        # 解码帧 host RAM 硬预检预警：只对「同一进程内采样+解码」的单次渲染有意义。
        # 两段式阶段1 是 --decode off（不解码），阶段2 是独立 tela decode 轻量进程，
        # 两者都不会撞上采样进程内的解码帧预检；采样期排布几十 GiB 权重属正常现象，
        # 若在采样期报这条提醒，用户极易误读为 OOM 失败。
        _is_latent_pass = any(
            cmd[i] == "--decode" and i + 1 < len(cmd) and str(cmd[i + 1]).lower() == "off"
            for i in range(len(cmd) - 1)
        )
        _is_pure_decode = len(cmd) > 1 and str(cmd[1]).strip().lower() == "decode"
        ram_stop = threading.Event()
        decode_started = threading.Event()
        ram_watch_on = capture_tela_hud and not _is_latent_pass and not _is_pure_decode
        if ram_watch_on:
            def _ram_watch() -> None:
                warned = False
                while not ram_stop.wait(10):
                    if proc.poll() is not None or self.cancel_flag:
                        break
                    if not decode_started.is_set():
                        continue
                    avail, total = current_host_ram_gib()
                    if total <= 0 or avail <= 0 or warned:
                        continue
                    reserve = tela_host_reserve_gib(total)
                    if avail - reserve < 0.9:
                        warned = True
                        self.log(
                            f"⚠️ 系统可用内存仅 {avail:.1f}GiB（引擎预留 {reserve:.2f}GiB）："
                            "解码帧的 host RAM 硬预检与预留仍在，建议关闭其他占内存的程序；"
                            "若仍失败程序会自动用低内存保护预算重试，也可在生成页选「先存 Latent」手动跑两阶段。"
                        )

            threading.Thread(target=_ram_watch, name="jv-ram-watch", daemon=True).start()

        def _hud_log(text: str, **kwargs: Any) -> None:
            if ram_watch_on and not decode_started.is_set():
                plain = ANSI_RE.sub("", str(text)).lower()
                if ("开始解码" in plain or "decoded video frames" in plain
                        or re.search(r"(?:\[tela\]\s+decode\b|decode\s+[█▓▒░·])", plain)):
                    decode_started.set()
            self.log(text, **kwargs)

        buf = ""
        last_cr_emit = 0.0
        hud_parser = (
            TelaHudParser(
                on_hud=self.update_hud,
                on_status=self.update_hud_status,
                on_log=_hud_log,
            )
            if capture_tela_hud
            else None
        )
        while True:
            ch = stream.read(1)
            if not ch:
                if hud_parser is not None:
                    hud_parser.flush()
                elif buf.strip():
                    self.log(buf, preserve_ansi=False)
                break

            if hud_parser is not None:
                hud_parser.feed_char(ch)
            else:
                if ch == "\n":
                    if buf.strip():
                        self.log(buf, is_progress_cr=False)
                    buf = ""
                elif ch == "\r":
                    now = time.monotonic()
                    if buf.strip() and (now - last_cr_emit >= 0.9 or "100%" in buf):
                        self.log(buf, is_progress_cr=True)
                        last_cr_emit = now
                    buf = ""
                else:
                    buf += ch

            if self.cancel_flag and proc.poll() is None:
                proc.terminate()
                break

        heartbeat_stop.set()
        ram_stop.set()
        if capture_tela_hud and self.hud_lines:
            summary_parts = [ANSI_RE.sub("", ln).replace("▀", "").strip() for ln in self.hud_lines]
            summary_parts = [s for s in summary_parts if s]
            if summary_parts:
                for _logf in (DEBUG_LOG_FILE, self.current_run_log):
                    if _logf is None:
                        continue
                    try:
                        with open(_logf, "a", encoding="utf-8") as lf:
                            lf.write("[TELA HUD SUMMARY]\n" + "\n".join(summary_parts) + "\n")
                    except OSError:
                        pass

        rc = proc.wait()
        if self.cancel_flag:
            self.log("[CANCEL] 子进程已按用户手动终止退出")
        self.log(f"[EXIT] 子进程退出码: {rc}")
        with self.lock:
            self.proc = None
        return rc

    def last_tela_error(self) -> str:
        """Finds the actual `tela:` error line, ignoring `[tela:perf]` timing lines."""
        for line in reversed(self.history):
            if "[tela:perf]" in line:
                continue
            m = re.search(r"(?:^|\s)tela:\s*(.+)$", line)
            if m:
                return m.group(1).strip()
        return ""

    def cancel(self) -> None:
        self.cancel_flag = True
        self.log("⏹ 收到手动终止请求，正在停止子进程…")
        with self.lock:
            if self.proc and self.proc.poll() is None:
                try:
                    self.proc.terminate()
                except Exception:
                    pass


TASKS = TaskManager()
