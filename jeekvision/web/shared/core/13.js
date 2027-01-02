function jvGwIsRemakePane() {
  const t = window.__jvGwTask || {};
  const m = window.__jvGwRunMeta || {};
  const pane = String(t.pane || t.payload?.pane || m.pane || '').toLowerCase();
  if (pane === 'remake') return true;
  if (pane === 'swap') return false;
  return t.kind === 'swap' && !!t.payload?.motion_transfer;
}
function jvGwPaneName() {
  const en = window.I18n?.language === 'en';
  const t = window.__jvGwTask || {};
  const pane = String(t.pane || t.payload?.pane || (window.__jvGwRunMeta || {}).pane || '').toLowerCase();
  if (pane === 'avatar') return en ? 'Avatar' : '数字人';
  return jvGwIsRemakePane() ? (en ? 'Motion transfer' : '动作迁移') : (en ? 'Character swap' : '人物替换');
}

/* 进度卡有三类：多视频片段(shots) > 真实分段(segments) > 单条(solo)。
   真实段数来自后端 run_meta（编排完成后发布），preview 阶段还没有，会退回单条。 */
function stGwShots() {
  const shots = window.__jvGwTask?.payload?.shots;
  if (Array.isArray(shots) && shots.length > 1) return shots;
  return null;
}
function stGwBarPlan() {
  const shots = stGwShots();
  if (shots) {
    return { mode: 'shots', bars: shots.map((s, i) => ({
      label: `视频 ${i + 1}`, sub: `${Number(s.seconds) || 5}s`, weight: Number(s.seconds) || 5,
    })) };
  }
  const meta = window.__jvGwRunMeta || {};
  // 有 run_meta 就完全以它为准（包括权威的「1 段」），没有才用 preview 预演。
  const hasAuthoritative = Object.prototype.hasOwnProperty.call(meta, 'segments');
  let segs = hasAuthoritative ? Math.max(1, Number(meta.segments) || 1) : 0;
  let wf = Number(meta.window_frames) || 0;
  // 后端 run_meta 要等任务真正启动才发布；在此之前先用打开生成窗时 preview 的权威预测
  // 画进度条，避免配置页时间轴显示 2 段、生成窗却先显示成「整段视频」一根条。
  // run_meta 到达后 stApplyRunMeta 会按真实段数重画，权威值始终覆盖预演值。
  if (!hasAuthoritative) {
    const pe = window.__jvGwEffective
      || ((typeof lastPreviewPlan !== 'undefined') ? (lastPreviewPlan?.effective || {}) : {});
    if (pe && pe.use_window && Number(pe.actual_windows) >= 2) {
      segs = Number(pe.actual_windows);
      wf = Number(pe.window_frames) || 0;
    }
  }
  if (segs < 1) segs = 1;
  if (segs >= 2) {
    return { mode: 'segs', bars: Array.from({ length: segs }, (_, i) => ({
      label: `第 ${i + 1} 段`, sub: wf ? `${wf}f` : '', weight: 1,
    })) };
  }
  const sec = Number(window.__jvGwTask?.payload?.clip_duration || window.__jvGwTask?.seconds || window.__jvGwTask?.payload?.seconds || 5);
  const en = window.I18n?.language === 'en';
  const soloLabel = window.__jvGwTask?.kind === 'swap'
    ? (String(window.__jvGwTask?.pane || window.__jvGwTask?.payload?.pane || '').toLowerCase() === 'avatar'
      ? (en ? 'Avatar clip' : '数字人片段')
      : (jvGwIsRemakePane() ? (en ? 'Motion transfer clip' : '动作迁移片段') : (en ? 'Character swap clip' : '人物替换片段')))
    : (en ? 'Full video' : '整段视频');
  return { mode: 'solo', bars: [{ label: soloLabel, sub: `${sec}s`, weight: 1 }] };
}
function stRenderGwTimeline() {
  const tl = document.getElementById('gwTimeline');
  if (!tl) return;
  const plan = stGwBarPlan();
  tl.classList.remove('st-tl');
  tl.style.cssText = 'margin-top:10px;display:flex;gap:8px;overflow-x:auto;padding-bottom:2px;';
  const totalW = plan.bars.reduce((s, b) => s + (b.weight || 1), 0) || plan.bars.length;
  tl.innerHTML = plan.bars.map((b, i) => {
    const flexBasis = plan.mode === 'shots' ? Math.max(90, Math.round(b.weight / totalW * 100) * 3) + 'px' : '1 1 0';
    const flex = plan.mode === 'shots' ? `1 0 ${flexBasis}` : flexBasis;
    return `<div class="gw-shot-prog" data-gsp="${i}" style="flex:${flex};min-width:92px;">
      <div class="gsp-hd"><span>${b.label}${b.sub ? ' · ' + b.sub : ''}</span><span class="gsp-st" data-gsp-st>等待生成</span></div>
      <div class="gsp-track"><i data-gsp-bar></i></div></div>`;
  }).join('');
}
// 进度卡右上的状态文案按引擎真实阶段取，不再所有阶段共用"采样完成"。
// 关键：加载阶段的 N/M blocks（如 50/50）是分块读入模型权重，走满只代表"模型就绪"，
// 跟采样毫无关系；此前一律写"采样完成"会造成"还没开始采样就完成了"的歧义。
const ST_STAGE_BAR_TEXT = {
  '加载模型': { wait: '等待加载', run: '加载中', done: '模型就绪' },
  '条件编码': { wait: '等待编码', run: '编码中', done: '编码完成' },
  '文本编码': { wait: '等待文本编码', run: '文本编码中', done: '文本编码完成' },
  '编码':     { wait: '等待编码', run: '编码中', done: '编码完成' },
  '采样':     { wait: '等待采样', run: '采样中', done: '采样完成' },
  '解码':     { wait: '等待解码', run: '解码中', done: '解码中' },
  '音频生成': { wait: '等待音频', run: '音频生成中', done: '音频完成' },
  '超分放大': { wait: '等待超分', run: '放大中', done: '放大完成' },
  '封装输出': { wait: '等待封装', run: '封装中', done: '生成完毕' }
};
function stStageBarText(stageName, isFinal) {
  if (isFinal) return { wait: '生成完毕', run: '生成中', done: '生成完毕' };
  return ST_STAGE_BAR_TEXT[stageName] || { wait: '等待生成', run: '处理中', done: '阶段完成' };
}
// Drive progress bars from the engine counter (blocks during load, steps during sampling).
// - shots: split by each shot's second share.
// - segs:  split the global steps evenly across the true segment count; each bar shows its own a/b steps.
// - solo:  one bar.
// stageName drives the status text so loading/encoding/sampling/decoding never share one label.
// isFinal=true only after the backend confirms the whole task finished (decode+mux done).
function stUpdateGwShotProgress(done, total, isFinal, stageName) {
  const cards = document.querySelectorAll('#gwTimeline .gw-shot-prog');
  if (!cards.length) return;
  const plan = stGwBarPlan();
  const txt = stStageBarText(stageName, isFinal);
  const overall = total > 0 ? done / total : 0; // 0..1 across all steps

  // B39: 编码/解码/封装阶段是全片统一处理，不属于任何单一分段——
  // 小进度条不再随主条百分比推进（此前和主条对等、一起跑满），改为冻结宽度、显示等待文案。
  // 只有"采样"阶段才按 step 推进分段条；加载阶段交给下面的 N/M 逻辑。
  const POST_STAGES = ['文本编码', '编码', '条件编码', '解码', '封装输出', '音频生成', '超分放大'];
  if (!isFinal && POST_STAGES.includes(stageName)) {
    cards.forEach(card => {
      const st = card.querySelector('[data-gsp-st]');
      card.classList.remove('active');
      if (st) st.textContent = txt.wait;   // 等待编码 / 等待解码 / 等待封装…
    });
    return;
  }

  // 任务真正结束：所有卡片无条件收敛到终态。不能走下面的比例计算——
  // 分段模式下 done=1,total=1 时最后一段 local 因浮点得 0.9999… 会被误判成 active，
  // 留下「最后一段还显示生成中」的假象。
  if (isFinal) {
    cards.forEach(card => {
      const bar = card.querySelector('[data-gsp-bar]'), st = card.querySelector('[data-gsp-st]');
      if (bar) bar.style.width = '100%';
      card.classList.add('done'); card.classList.remove('active');
      if (st) st.textContent = '生成完毕';
    });
    return;
  }

  if (plan.mode === 'segs') {
    const stepsPer = total / plan.bars.length;
    cards.forEach((card, i) => {
      const lo = i * stepsPer, hi = lo + stepsPer;
      const local = stepsPer > 0 ? Math.max(0, Math.min(1, (done - lo) / stepsPer)) : 0;
      const stepTxt = (stageName === '采样' && stepsPer > 0)
        ? `${Math.max(0, Math.min(Math.ceil(stepsPer), Math.ceil(done - lo)))}/${Math.ceil(stepsPer)} 步`
        : txt.run;
      const bar = card.querySelector('[data-gsp-bar]'), st = card.querySelector('[data-gsp-st]');
      if (bar) bar.style.width = (local * 100) + '%';
      if (st) {
        const doneSeg = local >= 1, active = local > 0 && local < 1;
        card.classList.toggle('done', doneSeg);
        card.classList.toggle('active', active);
        st.textContent = doneSeg ? txt.done : (active ? stepTxt : (done >= hi ? txt.done : txt.wait));
      }
    });
    return;
  }

  const weights = plan.bars.map(b => b.weight || 1);
  const sum = weights.reduce((a, b) => a + b, 0) || plan.bars.length;
  let acc = 0;
  cards.forEach((card, i) => {
    const start = acc, end = acc + weights[i] / sum;
    acc = end;
    const local = Math.max(0, Math.min(1, (overall - start) / (end - start || 1)));
    const bar = card.querySelector('[data-gsp-bar]'), st = card.querySelector('[data-gsp-st]');
    if (bar) bar.style.width = (local * 100) + '%';
    if (st) {
      const doneBar = local >= 1, active = local > 0 && local < 1;
      card.classList.toggle('done', doneBar);
      card.classList.toggle('active', active);
      st.textContent = doneBar ? txt.done : (active ? txt.run : txt.wait);
    }
  });
}

// 后端在编排完成后发布的真实分段信息：修正"分段"字段，并按真实段数重画进度条。
function stApplyRunMeta(meta) {
  if (!meta || typeof meta !== 'object') return;
  const prev = window.__jvGwRunMeta || {};
  // 提交快照里的 pane 是权威值，不让后端回传把人物替换改写成动作迁移；
  // 仅当快照缺失时才用 run_meta.pane 补齐。
  const paneChanged = !!meta.pane && window.__jvGwTask && !window.__jvGwTask.pane && window.__jvGwTask.pane !== meta.pane;
  if (meta.pane && window.__jvGwTask && !window.__jvGwTask.pane) window.__jvGwTask.pane = meta.pane;
  const changed = prev.segments !== meta.segments || prev.use_window !== meta.use_window || prev.kind !== meta.kind || paneChanged;
  window.__jvGwRunMeta = meta;
  if (paneChanged) {
    const sub = document.getElementById('gwSubline');
    if (sub && window.__jvGwTask?.kind === 'swap') {
      sub.textContent = String(sub.textContent || '').replace(
        /^(动作迁移|人物替换|Motion transfer|Character swap)/, jvGwPaneName()
      );
    }
  }
  // 后端在任务启动时就给出权威输出文件名：进度条下方直接显示成品名，
  // 不再让日志里第一个 xxx.png/mp4（往往是输入素材）冒充输出文件。
  if (meta.out_name) {
    window.__jvGwOutName = String(meta.out_name);
    const fileEl = document.getElementById('gwFile');
    if (fileEl) {
      const kind = meta.kind || window.__jvGwTask?.kind || 'video';
      const icon = kind === 'image' ? '🖼️ ' : '🎬 ';
      fileEl.textContent = icon + window.__jvGwOutName;
    }
  }
  // 权威最终分辨率：任务一启动就显示成品宽×高，不写「X MP」。
  if (meta.out_size) {
    const sizeText = String(meta.out_size).replace(/x/i, '×');
    window.__jvGwOutSize = sizeText;
    const mpEl = document.getElementById('gwMp');
    if (mpEl) mpEl.textContent = sizeText;
  }
  const segs = Math.max(1, Number(meta.segments) || 1);
  const resEl = document.getElementById('gwRes');
  if (resEl && meta.kind === 'video') {
    // 采样步数字段（gwSteps）恒为「每段步数」。全片采样次数 = 每段步数 × 段数，
    // 单独在这里表述为「共 N 次采样」，绝不写成「N 步采样」造成步数被误读。
    const perSeg = Number(meta.steps_total) || 0;
    const shotSegs = Array.isArray(meta.shot_segments) ? meta.shot_segments : [];
    let segTxt = '';
    if (shotSegs.length) {
      // 多视频片段：逐镜列出各自段数；若某镜内部再多段，同样写出每段帧数。
      const parts = shotSegs.map((s, i) => {
        const n = Math.max(1, Number(s.segments) || 1);
        if (n >= 2) return `视频${i + 1} ${n}段·每段${Number(s.window_frames) || '—'}f`;
        const f = Number(s.frames) || (Number(s.seconds) > 0 ? Math.round(Number(s.seconds) * 24) : 0);
        return `视频${i + 1} 1段${f ? `·${f}f` : ''}`;
      });
      segTxt = parts.join(' · ');
    } else if (segs >= 2) {
      if (meta.segment_source === 'engine') {
        segTxt = `引擎自动 ${segs} 段 · 每段 ${perSeg || '—'} 步`;
      } else {
        segTxt = meta.use_window ? `${segs} 段 · 每段 ${Number(meta.window_frames) || '—'}f` : `智能编排 ${segs} 段`;
      }
    }
    if (segTxt) {
      const totalSamples = perSeg > 0 ? perSeg * segs : 0;
      resEl.textContent = totalSamples > 0 ? `${segTxt} · 共 ${totalSamples} 次采样` : segTxt;
    }
    // 兜底纠正：若 preview 曾预测单段、实际编排多段，HUD 的 step 分母（全片次数）
    // 可能已把采样步数刷成 12。权威每段步数到达后强制改回，杜绝「12 步」误读。
    if (perSeg > 0) {
      const stepsEl = document.getElementById('gwSteps');
      if (stepsEl) stepsEl.textContent = `${perSeg} 步`;
    }
  }
  if (changed) {
    stRenderGwTimeline();
    // 收尾阶段后端可能补发 run_meta（segments/use_window 变化），重建时间轴会把所有
    // 卡片重置成「等待生成」。若任务此刻已完成，必须立刻重放终态，避免进度卡住。
    if (gwSim.phase === 'done') stUpdateGwShotProgress(1, 1, true);
  }
}

/* 实时预览展示 tela 原生 ▀ 色块：把前景/背景直接写进 ImageData，
   整帧只有 1 个 canvas 节点，零 DOM 重建。canvas 等比 contain 到容器。 */
// 位图抽点步长跟随设置区「采样预览尺寸」(0.5-4)：尺寸越大越清晰、步长越小。
function stGwPvStep() {
  const sc = Number(document.getElementById('stPreviewScale')?.value || 4);
  return Math.max(1, Math.min(4, 5 - (Math.round(sc) || 4)));
}
let gwPreviewOff = false;
// 人物替换页在本窗口内联预览；其余页面沿用原生成窗口的线性预览画布。
const JV_SW_PV_IDS = { gwPicBox:'jvSwPvPicBox', gwCanvas:'jvSwPvCanvas', gwHudFrame:'jvSwPvFrame', gwHudBitmap:'jvSwPvBitmap' };
const JV_EX_PV_IDS = { gwPicBox:'jvExPvPicBox', gwCanvas:'jvExPvCanvas', gwHudFrame:'jvExPvFrame', gwHudBitmap:'jvExPvBitmap' };
function jvSwPvEl(oldId) {
  if (document.getElementById('stPageNewbie')?.classList.contains('active') && window.jvNb?.running) {
    const nbMap = { gwPicBox:'jvNbPvPicBox', gwCanvas:'jvNbPvCanvas', gwHudFrame:'jvNbPvFrame', gwHudBitmap:'jvNbPvBitmap' };
    const nbEl = document.getElementById(nbMap[oldId]);
    if (nbEl) return nbEl;
  }
  if (document.getElementById('stPageSwap')?.classList.contains('active')) {
    const ids = window.stSpCurPane === 'extend' ? JV_EX_PV_IDS : JV_SW_PV_IDS;
    const el = document.getElementById(ids[oldId]);
    if (el) return el;
  }
  return document.getElementById(oldId);
}
function stFitHudPic() {
  const box = jvSwPvEl('gwPicBox');
  const canvas = jvSwPvEl('gwCanvas');
  const frame = jvSwPvEl('gwHudFrame');
  const bmp = jvSwPvEl('gwHudBitmap');
  if (!box || !canvas || !frame || !bmp) return;
  if (!bmp.width || !bmp.height) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  // 按画面真实宽高比给「比例容器」定尺寸，再让这个容器在预览窗里 flex 居中；
  // canvas 100% 填满容器。居中只作用于容器，画面自身的像素宽/背景留白不参与定位。
  // 用真实 CSS 尺寸 contain，不用 transform:scale（scale 不改布局盒会导致居中偏移）。
  const cw = bmp.width, ch = bmp.height;
  const maxW = canvas.clientWidth - 16, maxH = canvas.clientHeight - 16;
  if (maxW <= 0 || maxH <= 0) return;
  const s = Math.min(maxW / cw, maxH / ch);
  frame.style.width = Math.max(1, Math.floor(cw * s)) + 'px';
  frame.style.height = Math.max(1, Math.floor(ch * s)) + 'px';
}
window.addEventListener('resize', () => requestAnimationFrame(stFitHudPic));

// ---- ANSI ▀ 色块 → 位图（一次 putImageData，零 DOM 节点）----
const ANSI16_RGB = ANSI_16.map(h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
function ansi256ToRgb(n) {
  if (n < 16) return ANSI16_RGB[n] || [226, 232, 240];
  if (n >= 232) { const v = 8 + (n - 232) * 10; return [v, v, v]; }
  const idx = n - 16, cv = x => (x === 0 ? 0 : 55 + x * 40);
  return [cv(Math.floor(idx / 36)), cv(Math.floor(idx % 36 / 6)), cv(idx % 6)];
}
const HUD_TOK_RE = /\x1b\[([0-9;?]*)[A-Za-z]|\x1b\][^\x07]*(?:\x07|\x1b\\)|▀|[^\x1b]/g;
function _hudApplySgr(p, st) {
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === 0) { st.fg = [226, 232, 240]; st.bg = [0, 0, 0]; }
    else if (c === 39) st.fg = [226, 232, 240];
    else if (c === 49) st.bg = [0, 0, 0];
    else if (c === 38 && p[i + 1] === 2 && i + 4 < p.length) { st.fg = [p[i + 2], p[i + 3], p[i + 4]]; i += 4; }
    else if (c === 48 && p[i + 1] === 2 && i + 4 < p.length) { st.bg = [p[i + 2], p[i + 3], p[i + 4]]; i += 4; }
    else if (c === 38 && p[i + 1] === 5 && i + 2 < p.length) { st.fg = ansi256ToRgb(p[i + 2]); i += 2; }
    else if (c === 48 && p[i + 1] === 5 && i + 2 < p.length) { st.bg = ansi256ToRgb(p[i + 2]); i += 2; }
    else if (c >= 30 && c <= 37) st.fg = ANSI16_RGB[c - 30];
    else if (c >= 90 && c <= 97) st.fg = ANSI16_RGB[c - 90 + 8];
    else if (c >= 40 && c <= 47) st.bg = ANSI16_RGB[c - 40];
    else if (c >= 100 && c <= 107) st.bg = ANSI16_RGB[c - 100 + 8];
  }
}
function hudLinesToBitmap(lines, step) {
  const all = (lines || []).filter(ln => typeof ln === 'string');
  // 只取含 ▀ 的连续画面区间；前后夹的状态文字行不进画布。
  // 区间内部每一行都保留（含偶发空行），避免中间空行被过滤掉造成画面纵向压缩/断层。
  let first = -1, last = -1;
  for (let i = 0; i < all.length; i++) {
    if (all[i].includes('▀')) { if (first < 0) first = i; last = i; }
  }
  if (first < 0) return null;
  const rows = all.slice(first, last + 1);
  // ANSI 色状态跨行延续（终端语义：新行继承上一行颜色，除非遇到 reset）。
  const st = { fg: [226, 232, 240], bg: [0, 0, 0] };
  const parsed = rows.map(ln => {
    const cells = [];
    let lastBlock = -1; // 本行最后一个 ▀ 的列号：画面到此为止，右侧状态文字不进画布
    HUD_TOK_RE.lastIndex = 0;
    let m;
    while ((m = HUD_TOK_RE.exec(ln)) !== null) {
      const tok = m[0];
      if (tok === '▀') { cells.push([st.fg, st.bg]); lastBlock = cells.length - 1; }
      else if (tok.charCodeAt(0) === 27) _hudApplySgr((m[1] || '').split(';').map(x => parseInt(x || '0', 10)), st);
      else cells.push([st.bg, st.bg]); // 空格/普通字符按背景色上下填满，与 DOM <pre> 渲染一致
    }
    return { cells, lastBlock };
  });
  // 画面宽度 = 所有行「最后一个 ▀」的最大列号。tela 会在画面行右侧拼 step/decode 等状态
  // 文字，按背景色计入 cells 会把画布撑宽、画面视觉贴左；统一裁到该宽度，各行不错位。
  const frameCols = Math.max(1, ...parsed.map(p => p.lastBlock + 1));
  const grid = parsed.map(p => p.cells.slice(0, frameCols));
  const cols = Math.max(1, ...grid.map(r => r.length));
  const fullW = cols, fullH = grid.length * 2;
  const full = new Uint8ClampedArray(fullW * fullH * 4);
  grid.forEach((row, ry) => {
    row.forEach((cell, col) => {
      const top = cell[0], bot = cell[1];
      let p = (ry * 2 * fullW + col) * 4;
      full[p] = top[0]; full[p + 1] = top[1]; full[p + 2] = top[2]; full[p + 3] = 255;
      p = ((ry * 2 + 1) * fullW + col) * 4;
      full[p] = bot[0]; full[p + 1] = bot[1]; full[p + 2] = bot[2]; full[p + 3] = 255;
    });
  });
  // 降采样：每个 step×step 块取左上角像素。若直接把 ▀ 上下半块写进同一输出格，
  // 下半会覆盖上半，清晰度档位一降就整帧变单色。
  const w = Math.max(1, Math.ceil(fullW / step));
  const h = Math.max(1, Math.ceil(fullH / step));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let oy = 0; oy < h; oy++) {
    for (let ox = 0; ox < w; ox++) {
      const sx = Math.min(ox * step, fullW - 1), sy = Math.min(oy * step, fullH - 1);
      const sp = (sy * fullW + sx) * 4, dp = (oy * w + ox) * 4;
      data[dp] = full[sp]; data[dp + 1] = full[sp + 1]; data[dp + 2] = full[sp + 2]; data[dp + 3] = 255;
    }
  }
  return { data, w, h };
}
function paintHudBitmap(bmp) {
  const cv = jvSwPvEl('gwHudBitmap');
  if (!cv || !bmp) return;
  if (cv.width !== bmp.w || cv.height !== bmp.h) { cv.width = bmp.w; cv.height = bmp.h; }
  const ctx = cv.getContext('2d', { alpha: false });
  if (!ctx) return;
  try { ctx.putImageData(new ImageData(bmp.data, bmp.w, bmp.h), 0, 0); } catch (_) { return; }
  cv.classList.remove('hidden');
}
// serve 常驻模式的 PNG 预览：直接画到同一个 canvas（真彩色、比 ANSI 半块更清晰）。
// 老 ANSI 半块路径保持不动，按 SSE 事件类型分流，互不影响。
let _servePngImg = null;
function paintServePng(b64) {
  if (gwPreviewOff || !b64) return;
  const cv = jvSwPvEl('gwHudBitmap');
  if (!cv) return;
  if (!_servePngImg) _servePngImg = new Image();
  _servePngImg.onload = () => {
    if (cv.width !== _servePngImg.width || cv.height !== _servePngImg.height) {
      cv.width = _servePngImg.width; cv.height = _servePngImg.height;
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    try { ctx.drawImage(_servePngImg, 0, 0); } catch (_) { return; }
    cv.classList.remove('hidden');
    document.getElementById('gwPlaceholder')?.classList.add('hidden');
    jvSwPvEl('gwPicBox')?.classList.remove('hidden');
    requestAnimationFrame(stFitHudPic);
  };
  _servePngImg.src = 'data:image/png;base64,' + b64;
}
function _clearHudOutputs() {
  jvSwPvEl('gwHudBitmap')?.classList.add('hidden');
  jvSwPvEl('gwPicBox')?.classList.add('hidden');
}

// HUD 位图渲染：按 tela SSE 到达的帧即时绘制，不再人为限流帧率。
// 图像生成仍只在同一 step 完成时渲染一次，避免逐步内反复重绘。
let _hudPending = null, _hudLastAt = 0, _lastImgStepKey = '';
function stPreviewGate() {
  if (typeof gwTaskKindIsImage !== 'function' || !gwTaskKindIsImage()) return true;
  const m = /(?:step|done)\s+(\d+)\s*\/\s*\d+/i.exec(gwPlainLog || '');
  if (!m) return (Date.now() - _hudLastAt) >= 1000; // 无 step 行时兜底 1fps，避免永不刷新
  const key = m[1];
  if (key === _lastImgStepKey) return false;
  _lastImgStepKey = key;
  return true;
}
function renderTelaHud(lines) {
  gwHudText = (lines || []).join('\n');
  if (gwPreviewOff) return;   // 自救关闭：前端彻底停止重绘
  if (!stPreviewGate()) return;
  _hudLastAt = Date.now();
  _renderTelaHudNow(lines);
}
function _renderTelaHudNow(lines) {
  if (gwPreviewOff) return;
  // 只按「含 ▀」判定画面行：不再要求整行纯色块，否则夹带光标的行会被整行丢掉造成断层。
  // hudLinesToBitmap 内部会截取含 ▀ 的连续区间并逐 token 解析，杂字符按背景色处理。
  const pic = (lines || []).filter(ln => typeof ln === 'string' && ln.includes('▀'));
  const bmp = hudLinesToBitmap(pic, stGwPvStep());
  if (bmp) {
    paintHudBitmap(bmp);
    document.getElementById('gwPlaceholder')?.classList.add('hidden');
    jvSwPvEl('gwPicBox')?.classList.remove('hidden');
    jvSwEl('jvSwPvHint')?.classList.add('jv-sw-hidden');
    requestAnimationFrame(stFitHudPic);
  } else {
    jvSwPvEl('gwHudBitmap')?.classList.add('hidden');
    jvSwPvEl('gwPicBox')?.classList.add('hidden');
  }
  if (lines && lines.length) {
    const lp = document.getElementById('logPanel');
    if (lp && lp.classList.contains('hidden') && !userCollapsedLog) {
      lp.classList.remove('hidden');
      const btn = document.getElementById('btnToggleLog');
      if (btn) btn.textContent = '收起日志';
    }
  }
  stApplyHudProgress();
}

// ---- 预览框自救控件：关闭只停前端重绘，不影响引擎生成 ----
function stGwTogglePreview() {
  gwPreviewOff = !gwPreviewOff;
  const btn = document.getElementById('gwPvToggle');
  if (btn) {
    const open = I18n.language === 'en' ? 'Resume preview' : '打开预览';
    const close = I18n.language === 'en' ? 'Pause preview' : '关闭预览';
    btn.textContent = gwPreviewOff ? open : close;
    btn.setAttribute('data-i18n-key', gwPreviewOff ? 'gwPvOpen' : 'gwPvClose');
  }
  if (gwPreviewOff) {
    _hudPending = null;
    _clearHudOutputs();
  } else {
    _hudLastAt = 0;
    _lastImgStepKey = '';
    const lines = gwHudText ? gwHudText.split('\n') : [];
    if (lines.length) _renderTelaHudNow(lines);
  }
}

function renderTelaHudStatus(rawLine) {
  gwHudStatusText = String(rawLine || '');
  const stEl = document.getElementById('hudStatusBar');
  if (stEl) {
    if (!gwHudStatusText.trim()) {
      stEl.innerHTML = '';
      stEl.classList.add('hidden');
    } else {
      stEl.innerHTML = ansiToHtml(gwHudStatusText);
      stEl.classList.remove('hidden');
    }
    const lp = document.getElementById('logPanel');
    if (lp && lp.classList.contains('hidden') && !userCollapsedLog) {
      lp.classList.remove('hidden');
      const btn = document.getElementById('btnToggleLog');
      if (btn) btn.textContent = '收起日志';
    }
  }
  stApplyHudProgress();
}

function syncToggleLogBtn() {
  const lp = document.getElementById('logPanel');
  const btn = document.getElementById('btnToggleLog');
  if (lp && btn) btn.textContent = lp.classList.contains('hidden') ? '展开日志' : '收起日志';
}

/* ---- 超分生成浮层面板 + 任务队列状态驱动（复用 /api/task 轮询 + /api/logs/stream，不弹监控窗） ---- */
let _upTaskLogText = '';
function stUpTaskPanel() { return document.getElementById('upRunMask'); }
// 项目自己的提示走语义 key；tela 引擎原始输出原样显示，避免把命令、路径、HUD 字符翻成怪文字。
// 只有真正来自 tela 引擎的行才保持 raw：[CMD]/[ENV]/[Tela]/[tela:perf]/clip i=/HUD 字符。
// [PROC]/[EXIT] 是项目自己打的提示，必须跟随界面语言翻译。
function stUpLogDisplay(line) {
  const raw = String(line ?? '');
  const ts = (raw.match(/^\[\d{2}:\d{2}:\d{2}\]\s*/) || [''])[0];
  const body = raw.slice(ts.length);
  const isRaw = /^\[(?:CMD|ENV|Tela|tela:perf)\]|^clip i=|^\[tela:/i.test(body)
    || /^[ \t]*(?:step|done|encode|decode|loading|calibrate)\b/i.test(body)
    || /[▀░▒▓█]/.test(body);
  if (isRaw) return raw;

  // [PROC] 子进程已启动 PID=123 → 前缀保留，正文翻译。
  const proc = body.match(/^(\[PROC\]\s*)(.*)$/);
  if (proc) return ts + proc[1] + I18n.text(proc[2]);
  const exitM = body.match(/^(\[EXIT\]\s*)(.*)$/);
  if (exitM) return ts + exitM[1] + I18n.text(exitM[2]);

  const est = body.match(/视频超分预计约\s*(\d+)\s*秒[（(](\d+)\s*帧/);
  if (est) return ts + I18n.t('up.logEstimate', { sec: est[1], frames: est[2] });
  const hb = body.match(/^引擎运行中\s*·\s*已用\s*(\S+)(.*)$/);
  if (hb) {
    // elapsed 来自 fmt_elapsed，含中文单位（秒/分/小时）；英文态替换为英文单位。
    let elapsed = hb[1];
    let stage = hb[2] || '';
    if (I18n.language === 'en') {
      const enUnit = s => s.replace(/小时/g, 'h').replace(/分钟?/g, 'm').replace(/秒/g, 's').replace(/\s+/g, '');
      elapsed = enUnit(elapsed);
      // stage 里可能残留时长单位（如「 秒 · Loading」），一并英文化并压掉多余空格。
      stage = stage.replace(/小时/g, 'h ').replace(/分钟?/g, 'm ').replace(/秒/g, 's ')
                   .replace(/\s{2,}/g, ' ');
    }
    return ts + I18n.t('up.logHeartbeat', { elapsed, stage });
  }
  return ts + I18n.text(body);
}
function stAppendUpTaskLog(line) {
  const log = document.getElementById('upTaskLog'); if (!log) return;
  _upTaskLogText += stUpLogDisplay(line) + '\n';
  if (_upTaskLogText.length > 200000) _upTaskLogText = _upTaskLogText.slice(-150000);
  log.textContent = _upTaskLogText;
  log.scrollTop = log.scrollHeight;
}

// 用 /api/task 状态精确驱动任务列表每一条的进度/完成标签（进度取自 tela HUD 的真实百分比）。
