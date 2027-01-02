# -*- coding: utf-8 -*-
"""服务端首页组装器：按 <!-- @include:rel/path --> 拼接 web/ 下的页面与共享片段。

开发期改任意片段立即生效，无需重启服务；每次请求按 (mtime_ns, size) 生成签名，
签名未变时直接复用缓存的 HTML。
"""
from __future__ import annotations

from pathlib import Path
import re
import threading

WEB_DIR = Path(__file__).resolve().parent.parent / "web"
_INCLUDE_RE = re.compile(r"^[ \t]*<!--\s*@include:([\w./-]+)\s*-->[ \t]*\r?\n?", re.M)
_CACHE: tuple[tuple[tuple[int, int], ...], str] | None = None
_LOCK = threading.Lock()


def _read(path: Path) -> tuple[tuple[int, int], str]:
    st = path.stat()
    return (st.st_mtime_ns, st.st_size), path.read_text(encoding="utf-8")


def _render() -> tuple[str, tuple[tuple[int, int], ...]]:
    sig, html = _read(WEB_DIR / "index.html")
    deps: list[tuple[tuple[int, int], ...]] = [sig]

    def expand(m: re.Match) -> str:
        rel = m.group(1)
        if not rel.endswith(".html") or ".." in rel:
            raise ValueError(f"非法 include: {rel}")
        ds, text = _read(WEB_DIR / rel)
        deps.append(ds)
        return _INCLUDE_RE.sub(expand, text)

    return _INCLUDE_RE.sub(expand, html), tuple(deps)


def render_index() -> str:
    """返回组装后的完整首页 HTML（含依赖签名缓存）。"""
    global _CACHE
    with _LOCK:
        html, deps = _render()
        if _CACHE is not None and _CACHE[0] == deps:
            return _CACHE[1]
        _CACHE = (deps, html)
        return html
