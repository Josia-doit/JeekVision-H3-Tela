# -*- coding: utf-8 -*-
"""超分 worker 与输出命名：upscale/batch worker、输出元数据与 seed 解析。

由 app.py P2① 迁移落位；只依赖 core 与域内兄弟模块。"""
from __future__ import annotations

import datetime, json, re, secrets, time, uuid
from jeekvision.core.media import _image_size_from_header, probe_media_file
from jeekvision.core.state import OUTPUT_DIR
from jeekvision.core.tasks import TASKS
from jeekvision.domains.generation.plans_image import compile_upscale_plan
from jeekvision.domains.generation.models import UpscaleBatchReq, UpscaleReq
from pathlib import Path
from typing import Any


def _write_output_meta(out_path: Path, payload: dict[str, Any]) -> None:
    try:
        meta_path = out_path.with_suffix(".meta.json")
        meta_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    except OSError:
        pass


def render_output_name(template: str, default_name: str, *, ts: str = "", size: str = "",
                       sec: str = "", seed: int = -1, kind: str = "", mp: str = "") -> str:
    """按用户模板生成成品文件名；非法的模板/空结果回退到 default_name。

    支持占位符 {ts} {size} {sec} {seed} {type}（type=img|vid）。{size} 渲染为「<MP>MP_宽x高」，
    {sec} 渲染为纯秒数（不带中文），生图等无时长任务自动去掉 {sec}s。扩展名沿用 default_name，
    若模板已自带同名扩展名则不重复追加。清洗路径分隔符等危险字符，防止目录穿越。
    """
    tpl = (template or "").strip()
    if not tpl:
        return default_name
    # 兼容中文别名与全角花括号：按中文说明手写 {种子} 时同样能替换成具体种子。
    tpl = tpl.replace("｛", "{").replace("｝", "}")
    for alias in ("{随机种子}", "{种子}"):
        tpl = tpl.replace(alias, "{seed}")
    ext = Path(default_name).suffix  # .png / .mp4
    seed_s = str(seed) if seed is not None and seed >= 0 else "rand"
    sec_s = str(sec or "").strip()
    if not sec_s:
        tpl = re.sub(r"[_.\-\s]*\{sec\}s?", "", tpl)
    size_s = f"{mp}MP_{size}" if (mp and size) else size
    try:
        name = tpl.format(ts=ts, size=size_s, sec=sec_s, seed=seed_s, type=kind)
    except (KeyError, ValueError, IndexError):
        return default_name
    # 去掉扩展名后再清洗，避免把 . 也误伤；统一回填安全扩展名。
    stem = name[:-len(ext)] if ext and name.lower().endswith(ext.lower()) else name
    stem = re.sub(r'[\\/:*?"<>|\r\n\t]', "_", stem)   # 路径分隔符/非法字符
    stem = re.sub(r'\s+', " ", stem).strip(" .")
    if not stem:
        return default_name
    return stem[:120] + ext


def output_name_from_request(req: Any, default_name: str, **vars: Any) -> str:
    """从请求读取 name_template 并渲染；req 无该字段（老请求体）时回退默认。"""
    mp = str(getattr(req, "megapixels", "") or getattr(req, "mp", "") or "").lower().replace("mp", "").strip()
    vars.setdefault("mp", mp)
    return render_output_name(str(getattr(req, "name_template", "") or ""), default_name, **vars)


def _resolve_generation_seed(req: Any) -> int:
    """真跑前把随机种子(-1)掷成具体值，保证 --seed 与文件名 {seed} 一致且可复现。"""
    try:
        s = int(getattr(req, "seed", -1))
    except (TypeError, ValueError):
        s = -1
    if s < 0:
        s = secrets.randbelow(2**31 - 1) + 1
        try:
            setattr(req, "seed", s)
        except Exception:
            pass
        TASKS.log(f"🎲 本次随机种子：{s}（已写入命令与成品文件名，便于复现）")
        TASKS.set_run_meta({"seed": s})
    return s


def _raise_if_plan_blocked(plan: dict[str, Any]) -> None:
    # 仅硬阻断（hard=True）会终止生成；专用模型跨模式等提醒类冲突只记日志、允许尝试。
    errs = [c["message"] for c in plan.get("conflicts", [])
            if c.get("severity") == "error" and c.get("hard", True)]
    if errs:
        raise RuntimeError("参数冲突拦截（防呆保护）：" + "；".join(errs))
    for c in plan.get("conflicts", []):
        if c.get("severity") == "warn":
            TASKS.log(f"⚠ [{c['layer']}] {c['message']}")
    vp = plan.get("vram_plan") or {}
    if vp.get("summary"):
        TASKS.log(f"▶ 显存调度：{vp['summary']}")


def _worker_gen_upscale(req: UpscaleReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    src = (req.input_path or "").strip()
    src_p = Path(src)
    ext = src_p.suffix.lower() or ".mp4"
    is_video = ext in (".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v")
    ts = datetime.datetime.now().strftime("%m%d_%H%M%S")
    out_name = f"up_{ts}_{uuid.uuid4().hex[:6]}{ext}"
    out_path = OUTPUT_DIR / "upscales" / out_name

    plan = compile_upscale_plan(req, cfg, doc, out_path_str=str(out_path), is_preview=False)
    _raise_if_plan_blocked(plan)

    eff = plan["effective"]
    # 权威输出名：启动渲染前推给前端，监视器进度条下方显示成品文件名而非输入素材名。
    TASKS.set_run_meta({"kind": "upscale", "out_name": out_name})
    TASKS.log(f"执行超分放大 ({eff.get('family') or 'upscaler'} ×{eff.get('scale'):g})：{src_p.name} ...")

    # tela 视频超分把整段视频当作 step 1/1，行内进度条恒为空，无法解析真实百分比。
    # 用帧数/像素数估算一个预期耗时，给进度条一个平滑推进的下限，避免长时间停在 0~5%
    # 后又瞬间到头。真实 HUD 若有更高百分比会优先显示。
    if is_video:
        probe = probe_media_file(src_p)
        frames = int((float(probe.get("duration") or 0.0) * float(probe.get("fps") or 24.0)) or 0)
        px = int(probe.get("width") or 0) * int(probe.get("height") or 0)
        scale = float(eff.get("scale") or 2.0)
        # 经验基线：RelayVSR ×2 在消费级卡约 0.18~0.30 秒/帧(720p)，高分辨率/高倍率线性放大。
        # 720p≈0.92MP 作为基准像素，×2 为基准倍率。
        per_frame = 0.22 * max(0.6, px / 921600.0) * max(0.7, scale / 2.0)
        est_total = max(20.0, min(1200.0, frames * per_frame)) if frames else 120.0
        TASKS.begin_progress_assist(est_total, cap=96.0)
        TASKS.log(f"[进度] 视频超分预计约 {est_total:.0f} 秒（{frames} 帧）；tela 不回报帧级进度，改用任务状态指示。")

    render_started = datetime.datetime.now().isoformat(timespec="seconds")
    t0 = time.monotonic()
    rc = TASKS.run_cmd(plan["cmd"], env={"TELA_PREVIEW_PROTO": "ansi", "TERM": "xterm-256color", "NO_COLOR": ""}, capture_tela_hud=True, heartbeat=True)
    TASKS.end_progress_assist()
    if rc == 0 and out_path.is_file():
        TASKS.progress_pct = 100.0
    if rc != 0 or not out_path.is_file():
        raise RuntimeError(f"超分失败：{TASKS.last_tela_error() or '请点击上方日志查看详情'}")
    elapsed_sec = round(time.monotonic() - t0, 1)

    # 放大成品写清输出分辨率：图片走文件头解析（png/jpeg/webp），视频走 ffprobe。
    # tela 的输出容器/编码由 -o 的扩展名决定（CLI: -o out.mp4|out.png|folder/），
    # 这里沿用输入扩展名（webp→webp / png→png / mp4→mp4），即「原格式输出」。
    out_size = ""
    if not is_video:
        _w, _h = _image_size_from_header(out_path)
        if _w and _h:
            out_size = f"{_w}x{_h}"
    if not out_size:
        _probe = probe_media_file(out_path)
        if int(_probe.get("width") or 0) and int(_probe.get("height") or 0):
            out_size = f"{int(_probe['width'])}x{int(_probe['height'])}"

    _write_output_meta(out_path, {
        "kind": "upscale",
        "created_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "started_at": render_started,
        "elapsed_sec": elapsed_sec,
        "upscaler": eff.get("upscaler"),
        "family": eff.get("family"),
        "scale": eff.get("scale"),
        "size": out_size,
        "out_ext": ext,
        "input": src,
        "params": req.model_dump(),
    })
    return {
        "kind": "upscale",
        "path": str(out_path),
        "url": f"/outputs/upscales/{out_name}",
        "name": out_name,
    }


def _worker_gen_upscale_batch(req: UpscaleBatchReq, cfg: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    """顺序批量超分：tela 单次只吃一个 -i，这里逐项跑，逐项更新任务信息并支持取消。"""
    inputs = [str(p).strip() for p in req.inputs if str(p).strip()]
    total = len(inputs)
    if not total:
        raise RuntimeError("批量放大没有可处理的媒体。")
    results: list[dict[str, Any]] = []
    failed: list[dict[str, str]] = []
    batch_results: list[dict[str, Any]] = []  # 逐项状态（含输入/输出映射），供前端任务列表精确标记
    shared = req.model_dump(exclude={"inputs"})
    for idx, src in enumerate(inputs, 1):
        if TASKS.cancel_flag:
            TASKS.log("⏹ 批量放大已取消。")
            break
        name = Path(src).name
        TASKS.progress_pct = 0.0  # 每项独立重启进度：从 0 开始，避免上一项的 100% 污染本项
        TASKS.set_run_meta({
            "kind": "upscale_batch",
            "batch_index": idx,
            "batch_total": total,
            "batch_current": name,
            "batch_results": list(batch_results),
            "upscaler": req.upscaler,
        })
        TASKS.log(f"▶ 批量放大 {idx}/{total}：{name}")
        TASKS.log(f"▶ 正在启动第 {idx}/{total} 项超分子进程...")
        TASKS.progress_text = f"批量放大 {idx}/{total}：{name}"
        sub = UpscaleReq(input_path=src, **shared)
        try:
            one = _worker_gen_upscale(sub, cfg, doc)
            results.append(one)
            batch_results.append({
                "index": idx, "src": name, "ok": True,
                "name": one.get("name") or "", "url": one.get("url") or "",
                "out": one.get("path") or "",
            })
            TASKS.log(f"✅ 批量 {idx}/{total} 完成：{one.get('name') or name}")
        except Exception as exc:
            failed.append({"name": name, "error": str(exc)})
            batch_results.append({"index": idx, "src": name, "ok": False, "err": str(exc)})
            TASKS.log(f"❌ 批量 {idx}/{total} 失败：{name} — {exc}")
        # 每条一结束就广播最新逐项状态（成功或失败），前端据此给对应任务打标签。
        TASKS.set_run_meta({
            "kind": "upscale_batch",
            "batch_index": idx,
            "batch_total": total,
            "batch_current": "",
            "batch_results": list(batch_results),
            "upscaler": req.upscaler,
        })
    if not results and failed:
        raise RuntimeError(f"批量放大全部失败：{failed[0]['error']}")
    TASKS.set_run_meta({
        "kind": "upscale_batch",
        "batch_index": len(batch_results),
        "batch_total": total,
        "batch_current": "",
        "batch_results": list(batch_results),
        "succeeded": len(results),
        "failed": len(failed),
        "upscaler": req.upscaler,
    })
    return {
        "kind": "upscale_batch",
        "results": results,
        "failed": failed,
        "batch_results": batch_results,
        "succeeded": len(results),
        "total": total,
        "name": results[-1].get("name") if results else "",
        "path": results[-1].get("path") if results else "",
    }
