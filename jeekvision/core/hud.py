# -*- coding: utf-8 -*-
"""Tela HUD 解析：truecolor ▀ 帧解析、行评分与最佳行挑选。

TaskManager 与编译器共用的引擎进度 HUD 层。"""
from __future__ import annotations

import re, time
from typing import Any


ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[a-zA-Z]|\x1b\].*?(?:\x07|\x1b\\)")
HUD_UP_RE = re.compile(r"\x1b\[(\d+)A")
HUD_DOWN_RE = re.compile(r"\x1b\[(\d+)B")
HUD_HIDE_CURSOR = "\x1b[?25l"
HUD_SHOW_CURSOR = "\x1b[?25h"
HUD_EL = "\x1b[K"


class TelaHudParser:
    """Stateful virtual-screen ANSI HUD parser for sfumato-ai/tela `--preview on`.

    Handles full-frame redraws (`\\x1b[NA\\r` + N lines), in-place single-row patches
    (`\\x1b[NA\\r<row>\\x1b[NB\\r` emitted by tela v0.4.x preview.cpp), Windows CRLF
    (`\\r\\n`) vs Unix LF (`\\n`) line endings, cursor hide/show delimiters
    (`\\x1b[?25l` / `\\x1b[?25h`), and pre-HUD single-line status updates (`\\r...\\x1b[K`),
    without swallowing normal log lines or wiping HUD rows.
    """

    def __init__(
        self,
        on_hud: Any,
        on_status: Any,
        on_log: Any,
        *,
        emit_interval: float = 0.08,
    ) -> None:
        self.on_hud = on_hud
        self.on_status = on_status
        self.on_log = on_log
        self.emit_interval = emit_interval
        self.in_hud = False
        self.rows: list[str] = []
        self.cursor = 0
        self.buf = ""
        self.last_emit = 0.0
        self._dirty = False
        self._cr_wrote_row = False
        self._pending_cr_log = ""
        self._in_patch = False  # in-place row-patch frame in progress: suppress torn mid-frames
        self._last_write_at = 0.0  # last HUD row write; an input idle gap marks a patch-frame boundary
        self.frame_idle = 0.035  # tela emits one frame's patch rows back-to-back; a longer gap = frame end

    def _write_row(self, row: str, *, advance: bool) -> None:
        if self.cursor < 0:
            self.cursor = 0
        while len(self.rows) < self.cursor:
            self.rows.append("")
        if self.cursor < len(self.rows):
            self.rows[self.cursor] = row
        else:
            self.rows.append(row)
        if advance:
            self.cursor += 1
        self._dirty = True
        self._last_write_at = time.monotonic()

    def _commit_frame(self) -> None:
        """Emit one complete virtual-screen snapshot (never a mid-patch partial state)."""
        if not self._dirty or not self.rows:
            return
        self.on_hud(list(self.rows))
        self.last_emit = time.monotonic()
        self._dirty = False

    def _maybe_emit(self, *, force: bool = False) -> None:
        if not self._dirty or not self.rows:
            return
        now = time.monotonic()
        if force:
            # Explicit frame boundary (cursor show/hide or stream flush): full snapshot is ready.
            self._commit_frame()
            return
        if self._in_patch:
            # A patch frame rewrites rows one by one. Emitting between two patches leaks a
            # torn frame (first row new, last row still old) — this is the occasional
            # first/last-row desync. Only emit after the input went idle, meaning the whole
            # patch batch for this frame has landed.
            if (now - self._last_write_at) >= self.frame_idle:
                self._commit_frame()
            return
        # Full-frame redraw (hide + N lines + show) has an explicit show-cursor end.
        # Stay silent until that force so a half-drawn frame is never emitted.
        return

    def _enter_hud(self) -> None:
        self.in_hud = True
        self.rows = []
        self.cursor = 0
        self._dirty = False
        self._cr_wrote_row = False
        self._pending_cr_log = ""
        self._in_patch = False
        self.on_status("")

    def _exit_hud(self) -> None:
        self._in_patch = False
        self._maybe_emit(force=True)
        self.in_hud = False
        self._cr_wrote_row = False
        self.on_status("")

    def feed_char(self, ch: str) -> None:
        # Idle-gap commit: tela's patch rows for one frame arrive back-to-back, then pause.
        # When a new character arrives after that pause, the previous patch batch is complete
        # and safe to emit. This covers patch frames that carry no explicit cursor-show end.
        if self._in_patch and self._dirty and (time.monotonic() - self._last_write_at) >= self.frame_idle:
            self._commit_frame()
            self._in_patch = False
        if ch == "\n":
            line = self.buf
            self.buf = ""
            pending_log = self._pending_cr_log
            self._pending_cr_log = ""
            cr_wrote = self._cr_wrote_row
            self._cr_wrote_row = False

            if HUD_HIDE_CURSOR in line:
                self._enter_hud()
                line = line.replace(HUD_HIDE_CURSOR, "")
                cr_wrote = False
            m_up = HUD_UP_RE.search(line)
            if m_up:
                if not self.in_hud:
                    self.in_hud = True
                    self.on_status("")
                # Full-frame redraw begins with an up-cursor on the first row: leave patch mode
                # so the subsequent row-by-row writes are treated as one atomic frame.
                self._in_patch = False
                self.cursor = max(0, self.cursor - int(m_up.group(1)))
                line = HUD_UP_RE.sub("", line).lstrip("\r")
                cr_wrote = False
                if not line:
                    return
            has_show = HUD_SHOW_CURSOR in line
            if has_show:
                line = line.replace(HUD_SHOW_CURSOR, "")
            if self.in_hud:
                row = line.replace(HUD_EL, "").rstrip("\r")
                if cr_wrote and not row:
                    # Windows CRLF (`<row>\r\n`): `\r` already wrote this row; `\n` only advances cursor
                    self.cursor += 1
                elif row or not has_show:
                    self._write_row(row, advance=True)
                self._maybe_emit(force=has_show)
            else:
                if not line and pending_log:
                    line = pending_log
                clean_chunk = line.replace(HUD_EL, "").rstrip("\r")
                if clean_chunk.strip():
                    self.on_log(clean_chunk, preserve_ansi=True)
            if has_show:
                self._exit_hud()
            return

        if ch == "\r":
            seg = self.buf
            self.buf = ""
            self._cr_wrote_row = False
            self._pending_cr_log = ""
            if HUD_HIDE_CURSOR in seg:
                self._enter_hud()
                seg = seg.replace(HUD_HIDE_CURSOR, "")
            has_show = HUD_SHOW_CURSOR in seg
            if has_show:
                seg = seg.replace(HUD_SHOW_CURSOR, "")

            # In-place single-row patch: \x1b[NA\r<content>\x1b[NB\r
            m_up = HUD_UP_RE.search(seg)
            m_down = HUD_DOWN_RE.search(seg)
            if m_up and not m_down:
                if not self.in_hud:
                    self.in_hud = True
                    self.on_status("")
                self._in_patch = True
                self.cursor = max(0, self.cursor - int(m_up.group(1)))
                rest = HUD_UP_RE.sub("", seg).replace(HUD_EL, "")
                if rest:
                    self._write_row(rest, advance=False)
                    self._cr_wrote_row = True
                    self._maybe_emit(force=False)
            elif m_down and self.in_hud:
                if m_up:
                    self.cursor = max(0, self.cursor - int(m_up.group(1)))
                    seg = HUD_UP_RE.sub("", seg)
                    m_down = HUD_DOWN_RE.search(seg)
                before = seg[: m_down.start()] if m_down else seg
                row = before.replace(HUD_EL, "")
                if row:
                    self._write_row(row, advance=False)
                if m_down:
                    self.cursor = min(len(self.rows), self.cursor + int(m_down.group(1)))
                self._maybe_emit(force=False)
            elif self.in_hud:
                has_el = HUD_EL in seg
                row = seg.replace(HUD_EL, "")
                if row or has_el:
                    self._write_row(row, advance=False)
                    self._cr_wrote_row = True
                    self._maybe_emit(force=False)
            elif HUD_EL in seg:
                status_txt = seg.replace(HUD_EL, "")
                self.on_status(status_txt if status_txt.strip() else "")
            elif seg.strip():
                # Defer non-HUD text before `\r`: if followed by `\n` (Windows CRLF), emit as normal log
                self._pending_cr_log = seg

            if has_show:
                self._exit_hud()
            return

        # Any regular character cancels a pending CRLF continuation
        self._cr_wrote_row = False
        self._pending_cr_log = ""
        self.buf += ch
        if self.buf.endswith(HUD_HIDE_CURSOR):
            self.buf = self.buf[: -len(HUD_HIDE_CURSOR)]
            self._enter_hud()
        elif self.buf.endswith(HUD_SHOW_CURSOR):
            prefix = self.buf[: -len(HUD_SHOW_CURSOR)].replace(HUD_EL, "")
            self.buf = ""
            if self.in_hud and prefix:
                self._write_row(prefix, advance=True)
            self._exit_hud()
        elif not self.in_hud and self.buf.endswith(HUD_EL):
            status_txt = self.buf[: -len(HUD_EL)]
            self.on_status(status_txt if status_txt.strip() else "")
            self.buf = ""

    def feed(self, text: str) -> None:
        for ch in text:
            self.feed_char(ch)

    def flush(self) -> None:
        rem = self.buf or self._pending_cr_log
        self.buf = ""
        self._pending_cr_log = ""
        self._cr_wrote_row = False
        if rem.strip():
            if self.in_hud:
                self._write_row(rem.replace(HUD_EL, ""), advance=True)
            else:
                self.on_log(rem.replace(HUD_EL, ""), preserve_ansi=True)
        self._maybe_emit(force=True)


_HUD_MILESTONE_RE = re.compile(
    r"\b(step\s+\d+/\d+|done\s+\d+/\d+|encode|decode|calibrate|loading)\b",
    re.IGNORECASE,
)
# tela 的 HUD 里程碑行形如 `step 3/6 █████████▓▒░············ 288.0 s / ~632 s`。
# 后端把它解析成数值百分比，前端进度条据此平滑推进，不再伪造「8% → 100%」。
_HUD_STEP_RE = re.compile(r"\b(step|done)\s+(\d+)\s*/\s*(\d+)\b", re.IGNORECASE)
_HUD_PHASE_RE = re.compile(r"\b(encode|decode)\b", re.IGNORECASE)
_HUD_BAR_CHARS = {"█": 1.0, "▓": 0.75, "▒": 0.5, "░": 0.25, "·": 0.0, ".": 0.0}


def _hud_bar_ratio(plain: str) -> float:
    """把 tela 行内 `███▓▒░···` 进度条换算成 0~1 填充率。"""
    m = re.search(r"[█▓▒░·.]{6,}", plain or "")
    if not m:
        return 0.0
    bar = m.group(0)
    return max(0.0, min(1.0, sum(_HUD_BAR_CHARS.get(ch, 0.0) for ch in bar) / max(1, len(bar))))


_HUD_STEP_LINE_RE = re.compile(r"\b(step|done)\s+(\d+)\s*/\s*(\d+)\b", re.IGNORECASE)
_HUD_BLOCKS_LINE_RE = re.compile(r"\b(\d+)\s*/\s*(\d+)\s*blocks?\b", re.IGNORECASE)
_HUD_SECONDS_RE = re.compile(r"([\d.]+)\s*s\b", re.IGNORECASE)
_HUD_ETA_RE = re.compile(r"~\s*([\d.]+)\s*s", re.IGNORECASE)


def _hud_line_score(plain: str) -> tuple[int, int, int, float, float]:
    """按信息量给 HUD 行打分：done > step > 阶段行 > 加载块计数。

    同类取步数更大、行内进度条更满、累计秒更久的一条，避免拿帧内残留旧行。
    """
    p = plain or ""
    sec_m = _HUD_SECONDS_RE.search(p)
    sec = float(sec_m.group(1)) if sec_m else 0.0
    m = _HUD_STEP_LINE_RE.search(p)
    if m:
        return (4 if m.group(1).lower() == "done" else 3,
                int(m.group(2)), int(m.group(3)), _hud_bar_ratio(p), sec)
    if re.search(r"\b(encode|decode)\b", p, re.IGNORECASE):
        return (2, 0, 0, _hud_bar_ratio(p), sec)
    bm = _HUD_BLOCKS_LINE_RE.search(p)
    if bm:
        return (1, int(bm.group(1)), int(bm.group(2)), _hud_bar_ratio(p), sec)
    if _HUD_MILESTONE_RE.search(p):
        return (0, 0, 0, _hud_bar_ratio(p), sec)
    return (-1, 0, 0, 0.0, 0.0)


def _pick_best_hud_line(lines: list[str]) -> str:
    """从一帧 HUD 快照的多行里择优选一行（去 ANSI 与装饰块）用于日志/进度解析。"""
    best = ""
    best_score = (-1, 0, 0, 0.0, 0.0)
    for raw_ln in lines or []:
        plain = ANSI_RE.sub("", raw_ln).replace("▀", "").strip()
        if plain and _hud_line_score(plain) > best_score:
            best_score = _hud_line_score(plain)
            best = plain
    return best
