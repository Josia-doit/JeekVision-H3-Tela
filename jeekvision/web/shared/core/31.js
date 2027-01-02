function stOpenDetail(name) {
  const it = (galleryItems || []).find(x => x.name === name);
  if (!it) return;
  const meta = it.meta || {};
  const params = meta.params || {};
  window.__jvDetailItem = it;
  // 成品的 kind 可能是 upscale，但 webp/png/jpg 本质是图片——必须按扩展名判断，
  // 否则放大后的 webp 会被塞进 <video> 用视频播放器打开。
  const isImage = /\.(png|jpe?g|webp|gif|bmp)$/i.test(it.name || it.url || '') || it.kind === 'image';
  // 先让弹层可见，再绑定缩放：否则舞台还没有最终尺寸，会按整个弹层宽度误算 fit 比例。
  document.getElementById('stDetailModal')?.classList.remove('hidden');
  const view = document.getElementById('stDetailView');
  const stage = document.getElementById('stDetailImgStage');
  if (view) {
    view.querySelectorAll('video').forEach(v => { try { v.pause(); } catch {} });
    if (isImage) {
      view.querySelectorAll(':scope > video').forEach(n => n.remove());
      if (stage) {
        stage.style.display = '';
        const img = document.getElementById('stDetailImg');
        img.src = it.url; img.alt = it.name || '';
        stBindImgZoom(stage, img, it.path || '');
      } else {
        view.innerHTML = `<img src="${esc(it.url)}" alt="${esc(it.name)}" />`;
      }
    } else {
      if (stage) stage.style.display = 'none';
      view.querySelectorAll(':scope > img').forEach(n => n.remove());
      let vid = view.querySelector(':scope > video');
      if (!vid) { vid = document.createElement('video'); vid.setAttribute('controls', ''); vid.setAttribute('playsinline', ''); view.appendChild(vid); }
      vid.src = it.url; vid.poster = it.thumb || '';
      try { vid.volume = jvAssetVolumePref(); } catch {}
      stPlayVideoUnmuted(vid);
    }
  }
  const title = document.getElementById('stDetailName');
  if (title) title.textContent = it.name;
  const kinds = { video: '视频生成', image: '图像生成', upscale: '高清放大' };
  const sizeLabel = meta.size || (isImage ? (it.width && it.height ? `${it.width}x${it.height}` : '') : (it.meta?.size || ''));
  const basic = [
    ['作品类型', kinds[it.kind] || it.kind],
    ['生成时间', jvWorkTime(it)],
    ['生成用时', jvFmtDur(meta.elapsed_sec ?? it.elapsed_sec)],
    ['文件名', it.name],
    ['分辨率', sizeLabel || '—'],
    ['文件大小', it.size_mb ? it.size_mb + ' MB' : '—'],
    ['提示词', String(meta.prompt || '').replace(/\s+/g, ' ').trim()]
  ];
  Object.entries(meta).forEach(([k, v]) => {
    if (!['params', 'prompt', 'kind', 'created_at', 'elapsed_sec', 'id', 'workflow', 'size', 'out_ext'].includes(k)) basic.push([jvParamLabel(k), v]);
  });
  const adv = Object.entries(params).map(([k, v]) => [jvParamLabel(k), v]);
  const info = document.getElementById('stDetailInfo');
  if (info) {
    info.innerHTML = `<div class="st-detail-sec">基本信息</div>${jvDetailRows(basic)}`
      + `<div class="st-detail-sec">生成参数</div>${jvDetailRows(adv)}`;
    info.scrollTop = 0;
  }
  // 复用参数只面向视频生成 / 生图主创作页的作品；人物替换及其他玩法不提供复用。
  const reuseBtn = document.getElementById('stDetailReuseBtn');
  if (reuseBtn) {
    const canReuse = jvCanReuseWork(it);
    reuseBtn.classList.toggle('hidden', !canReuse);
    reuseBtn.disabled = !canReuse;
    reuseBtn.title = canReuse ? '' : (I18n.language === 'en' ? 'Reuse is unavailable for this work' : '该作品不支持复用参数');
  }
}
function stCloseDetail() {
  document.getElementById('stDetailModal')?.classList.add('hidden');
  const view = document.getElementById('stDetailView');
  if (view) view.querySelectorAll('video').forEach(v => { try { v.pause(); } catch {} });
  const stage = document.getElementById('stDetailImgStage');
  if (stage) {
    stage.style.display = 'none';
    const img = document.getElementById('stDetailImg'); if (img) img.removeAttribute('src');
  }
  if (view) view.querySelectorAll(':scope > video').forEach(n => n.remove());
  window.__jvDetailItem = null;
}
async function stReuseFromDetail() {
  const it = window.__jvDetailItem;
  if (!it) return;
  // 只有视频生成 / 生图作品可复用；人物替换及其他玩法直接拦截，避免参数污染。
  if (!jvCanReuseWork(it)) {
    toast(I18n.text('该作品不支持复用参数'));
    return;
  }
  const ok = await jvConfirm(
    I18n.text('复用作品参数'),
    I18n.text('复用参数会覆盖当前工作流中的参数与素材，是否继续？'),
    I18n.text('复用参数'), I18n.text('取消'));
  if (!ok) return;
  activeStageItem = it;
  const snap = it.meta?.workflow;
  const dk = it.meta?.kind || it.kind;
  // 目标创作页：作品是什么类型就回到对应页。upscale→独立超分页；其余按 kind 映射，
  // 未知类型一律按 video（避免误落到 image 造成「复用视频却跳到图像生成」）。
  const targetTask = dk === 'image' ? 'image' : 'video';
  stCloseDetail();
  // 关键：先用 stSwitchPage 切真正的内容页（#stMain .st-page / upscaleView / 侧栏）。
  // wfApplySnapshot 内部的 setTask 只同步导航高亮，不切内容页；单靠它会造成
  // 「标签变成视频生成、内容却停在资产库/图像页，或因上页是超分而整页空白」。
  if (typeof stSwitchPage === 'function') stSwitchPage(targetTask);
  const fallback = () => {
    if (typeof setTask === 'function') setTask(targetTask);
    if (typeof reuseActiveStageMeta === 'function') reuseActiveStageMeta();
  };
  // 作品 meta 里带完整工作流快照时按「打开工作流」恢复；旧作品回退到逐字段复用。
  if (snap && snap.app === 'jeekvision') {
    try { wfApplySnapshot(snap, { task: targetTask }); }
    catch (_) { fallback(); }
  } else {
    fallback();
  }
  // wfApplySnapshot 在 setTimeout(0) 里解除 restoring；这里延后写盘，确保参数真的落进临时缓存。
  setTimeout(() => { wfSetName(''); wfSetDirty(true); wfPersistTemp(true); }, 20);
  toast(I18n.text('已复用该作品参数'));
}

/* ---------- Latent 文件解码面板（无蒙版：左文件列表 + 右任务列表） ---------- */
let latentPanelFiles = [];
let latentPanelQueue = [];
let latentDecodeActive = false;
let latentPollTimer = null;
let latentBaseRunSeq = 0;
let latentStartedAt = 0;

/* 12 花瓣逆时针旋转加载图标：12 瓣中 1 瓣高亮，按逆时针依次换色 */
const LATENT_SPIN_SVG = `<svg class="ld-spin" viewBox="0 0 48 48" fill="none" aria-label="解码中">
  <path class="ld-petal" style="--i:0" d="M24 4V8" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="ld-petal" style="--i:1" d="M34 6.6795L32 10.1436" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="ld-petal" style="--i:2" d="M41.3203 14L37.8562 16" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="ld-petal" style="--i:3" d="M44 24H40" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="ld-petal" style="--i:4" d="M41.3203 34L37.8562 32" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="ld-petal" style="--i:5" d="M34 41.3205L32 37.8564" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="ld-petal" style="--i:6" d="M24 44V40" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="ld-petal" style="--i:7" d="M14 41.3205L16 37.8564" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="ld-petal" style="--i:8" d="M6.67969 34L10.1438 32" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="ld-petal" style="--i:9" d="M4 24H8" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="ld-petal" style="--i:10" d="M6.67969 14L10.1438 16" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="ld-petal" style="--i:11" d="M14 6.6795L16 10.1436" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

function latentDecodeOpen() {
  const panel = document.getElementById('latentDecodePanel');
  if (!panel) return;
  panel.classList.add('open');
  const w = panel.offsetWidth, h = panel.offsetHeight;
  panel.style.left = Math.max(8, Math.round((window.innerWidth - w) / 2)) + 'px';
  panel.style.top = Math.max(8, Math.round((window.innerHeight - h) / 2)) + 'px';
  latentPanelRenderQueue();
  latentPanelRefresh();
}

function latentDecodeClose() {
  document.getElementById('latentDecodePanel')?.classList.remove('open');
}

function latentPanelDragStart(e) {
  if (e.button !== 0 || e.target.closest('button')) return;
  const panel = document.getElementById('latentDecodePanel');
  if (!panel) return;
  const hd = e.currentTarget, box = panel.getBoundingClientRect();
  const ox = e.clientX - box.left, oy = e.clientY - box.top;
  hd.setPointerCapture?.(e.pointerId);
  const move = ev => {
    panel.style.left = Math.max(4, Math.min(window.innerWidth - box.width - 4, ev.clientX - ox)) + 'px';
    panel.style.top = Math.max(4, Math.min(window.innerHeight - box.height - 4, ev.clientY - oy)) + 'px';
  };
  const up = () => {
    hd.removeEventListener('pointermove', move);
    hd.removeEventListener('pointerup', up);
    hd.removeEventListener('pointercancel', up);
  };
  hd.addEventListener('pointermove', move);
  hd.addEventListener('pointerup', up);
  hd.addEventListener('pointercancel', up);
}

function latentItemSub(it) {
  const t = String(it?.created_at || it?.mtime || '').replace('T', ' ').slice(0, 16);
  return [it?.size_mb != null ? `${it.size_mb} MB` : '', it?.size ? String(it.size) : '',
          it?.frames ? `${it.frames} 帧` : '', t].filter(Boolean).join(' · ');
}

function latentPanelRefresh() {
  const list = document.getElementById('latentFileList');
  if (list && !latentPanelFiles.length) list.innerHTML = '<div class="latent-empty">正在读取 Latent 文件…</div>';
  apiJson('/api/latents').then(res => {
    latentPanelFiles = Array.isArray(res?.items) ? res.items : [];
    latentPanelRenderFiles();
    const hint = document.getElementById('latentDecodeHint');
    if (hint) hint.textContent = (res && res.decode_supported === false)
      ? '当前引擎不支持 tela decode 子命令，请先把引擎升级到 0.6.0 或以上。'
      : '把左侧 Latent 文件添加到右侧任务列表后开始解码';
  }).catch(err => {
    if (list) list.innerHTML = `<div class="latent-empty">读取失败：${esc(err?.message || err)}</div>`;
  });
}

function latentPanelRenderFiles() {
  const list = document.getElementById('latentFileList');
  if (!list) return;
  if (!latentPanelFiles.length) {
    list.innerHTML = '<div class="latent-empty">暂无可解码的 Latent 文件。先在视频页开启「保存 Latent 文件」并生成一次（文件会与成品视频同目录）。</div>';
    return;
  }
  const inQ = new Set(latentPanelQueue.map(x => x.name));
  list.innerHTML = latentPanelFiles.map((it, i) => {
    const nm = String(it.name || '');
    const added = inQ.has(nm);
    return `<div class="latent-item">
      <div class="li-main"><div class="li-name">${esc(nm)}</div><div class="li-sub">${esc(latentItemSub(it) || '—')}</div></div>
      <button type="button" class="li-btn${added ? ' added' : ''}" ${added ? 'disabled' : ''} onclick="latentPanelAdd(${i})">${added ? '已添加' : '添加 →'}</button>
    </div>`;
  }).join('');
}

function latentPanelAdd(idx) {
  const it = latentPanelFiles[idx];
  if (!it) return;
  if (latentPanelQueue.some(x => x.name === it.name)) return;
  latentPanelQueue.push({ name: it.name, size_mb: it.size_mb, created_at: it.created_at, size: it.size, frames: it.frames });
  latentPanelRenderFiles();
  latentPanelRenderQueue();
}

function latentPanelRemove(idx) {
  latentPanelQueue.splice(idx, 1);
  latentPanelRenderFiles();
  latentPanelRenderQueue();
}

function latentPanelClear() {
  latentPanelQueue = [];
  latentPanelRenderFiles();
  latentPanelRenderQueue();
}

function latentPanelRenderQueue() {
  const box = document.getElementById('latentTaskList');
  const cnt = document.getElementById('latentTaskCount');
  const done = latentPanelQueue.filter(x => x.status === 'done').length;
  if (cnt) cnt.textContent = done ? `${done}/${latentPanelQueue.length}` : String(latentPanelQueue.length);
  if (!box) return;
  if (!latentPanelQueue.length) {
    box.innerHTML = '<div class="latent-empty">任务列表为空：点击左侧「添加 →」把 Latent 文件加进来。</div>';
    return;
  }
  const statusTitle = { pending: '等待解码', running: '正在解码', done: '解码完成', error: '解码失败' };
  box.innerHTML = latentPanelQueue.map((it, i) => {
    const st = it.status || 'pending';
    const icon = st === 'running' ? LATENT_SPIN_SVG : st === 'done' ? '✅' : st === 'error' ? '❌' : '🕒';
    const sub = it.error ? esc(it.error) : (it.out_name ? '→ ' + esc(it.out_name) : esc(latentItemSub(it) || '—'));
    return `<div class="latent-item">
      <div class="li-main"><div class="li-name">${i + 1}. ${esc(it.name)}</div><div class="li-sub">${sub}</div></div>
      <span class="latent-status" title="${statusTitle[st] || ''}">${icon}</span>
      <button type="button" class="li-btn danger" ${st === 'running' ? 'disabled' : ''} onclick="latentPanelRemove(${i})">移除</button>
    </div>`;
  }).join('');
}

async function latentDecodeGo() {
  if (!latentPanelQueue.length) return toast('请先把左侧 Latent 文件添加到右侧任务列表');
  const btn = document.getElementById('latentDecodeGo');
  if (btn && btn.disabled) return;
  try {
    if (btn) btn.disabled = true;
    const caps = await apiJson('/api/env/engine/capabilities').catch(() => null);
    if (caps && caps.features && caps.features.decode_subcommand === false) {
      throw new Error('当前引擎不支持 tela decode 子命令，请先把引擎升级到 0.6.0 或以上');
    }
    const st0 = await apiJson('/api/task').catch(() => null);
    latentBaseRunSeq = Number(st0?.run_seq) || 0;
    latentStartedAt = Date.now();
    const payload = { latents: latentPanelQueue.map(x => x.name) };
    latentPanelQueue.forEach(x => { x.status = 'pending'; x.out_name = ''; x.error = ''; });
    latentPanelRenderQueue();
    try {
      localStorage.setItem('jv_gw_task', JSON.stringify({ ts: Date.now(), kind: 'latent_decode', payload }));
    } catch {}
    const url = location.pathname + '?preview=1';
    const w = window.open(url, 'jeekvision-preview', 'width=1600,height=900,menubar=no,toolbar=no,location=no');
    if (w) w.focus(); else toast('预览窗口被浏览器拦截，请允许弹窗');
    // 保持面板打开，轮询后端任务状态实时反馈每个解码子任务
    latentDecodeActive = true;
    latentStartPoll();
  } catch (err) {
    toast('无法开始解码：' + (err?.message || err));
  } finally {
    if (btn) btn.disabled = false;
  }
}

function latentStartPoll() {
  if (latentPollTimer) clearInterval(latentPollTimer);
  latentPollTimer = setInterval(latentPanelPoll, 800);
}
function latentStopPoll() {
  if (latentPollTimer) { clearInterval(latentPollTimer); latentPollTimer = null; }
}
function latentFinishPoll(t) {
  const lr = t?.last_result || {};
  let results = Array.isArray(lr.results) ? lr.results : [];
  if (!results.length) results = Array.isArray(t?.run_meta?.results) ? t.run_meta.results : [];
  const doneByLatent = new Map(results.map(r => [r.latent, r.name]));
  latentPanelQueue.forEach(it => {
    if (doneByLatent.has(it.name)) {
      it.status = 'done'; it.out_name = doneByLatent.get(it.name); it.error = '';
    } else if (it.status === 'running' || it.status === 'pending') {
      it.status = 'error'; it.error = t?.last_error || '解码失败';
    }
  });
  latentDecodeActive = false;
  latentStopPoll();
  latentPanelRenderQueue();
}
async function latentPanelPoll() {
  if (!latentDecodeActive) return latentStopPoll();
  try {
    const t = await apiJson('/api/task');
    const seq = Number(t?.run_seq) || 0;
    // 预览窗提交任务前 run_seq 不变，继续等待；超时兜底避免一直转圈
    if (seq <= latentBaseRunSeq) {
      if (Date.now() - latentStartedAt > 30000) latentFinishPoll({ last_error: '解码任务启动超时，请查看预览窗日志' });
      return;
    }
    const rm = t?.run_meta || {};
    if (rm.kind !== 'latent_decode' && t?.task_type !== 'latent_decode') return;
    const results = Array.isArray(rm.results) ? rm.results : [];
    const doneByLatent = new Map(results.map(r => [r.latent, r.name]));
    const idx = Number(rm.index) || 0;
    latentPanelQueue.forEach((it, i) => {
      const n = i + 1;
      if (doneByLatent.has(it.name)) {
        it.status = 'done'; it.out_name = doneByLatent.get(it.name); it.error = '';
      } else if (t.running && n === idx) {
        it.status = 'running'; it.error = '';
      } else if (n < idx || (!t.running && !doneByLatent.has(it.name))) {
        it.status = 'error'; it.error = t?.last_error || '解码失败';
      } else {
        it.status = 'pending';
      }
    });
    latentPanelRenderQueue();
    if (!t.running) latentFinishPoll(t);
  } catch {}
}

/* ---------- standalone preview/generation window ---------- */
function gwTaskKindIsImage() {
  try {
    const t = JSON.parse(localStorage.getItem('jv_gw_task') || 'null');
    if (t && t.kind) return t.kind === 'image';
  } catch {}
  return false;
}

function stInitPreviewWindow() {
  document.body.classList.add('jv-layout');
  stSyncLangButton();
  stApplyTips(); stInstallTooltipEngine(); stStartHeartbeat();
  // 预览窗引擎标签从后端实时版本填充，避免写死版本号。
  try {
    fetch('/api/env/engine/info').then(r => r.ok ? r.json() : null).then(d => {
      const pill = document.getElementById('gwEnginePill');
      if (pill && d && d.version) pill.textContent = 'tela ' + d.version;
      const appPill = document.getElementById('gwAppPill');
      if (appPill && d && d.app_version) appPill.textContent = 'JeekVision v' + String(d.app_version).replace(/^v/i, '');
      const log = document.getElementById('gwLog');
      if (log && d && d.version && log.textContent.trim() === 'tela engine · 等待任务') {
        log.textContent = 'tela ' + d.version + ' · 等待任务';
      }
    }).catch(() => {});
  } catch {}
  const isImage = gwTaskKindIsImage();
  let _gwPeek = null;
  try { _gwPeek = JSON.parse(localStorage.getItem('jv_gw_task') || 'null'); } catch {}
  const isLatentDecode = _gwPeek?.kind === 'latent_decode';
  document.title = isLatentDecode ? 'Latent 解码 · 吉客视界' : (isImage ? '图像生成 · 吉客视界' : '视频生成 · 吉客视界');
  const shell = document.getElementById('jvShell');
  if (!shell) return;
  // Prefer the task metadata handed over by the main window; fall back to live controls.
  let gwTask = null;
  try { gwTask = JSON.parse(localStorage.getItem('jv_gw_task') || 'null'); } catch {}
  // 必须先发布当前任务元数据再计算左上副标题：jvGwPaneName() 依赖 window.__jvGwTask，
  // 否则动作迁移会沿用上一次任务的玩法名显示成「人物替换」。
  window.__jvGwTask = gwTask;
  const gv = id => (document.getElementById(id)?.value ?? '');
  const pl = gwTask?.payload || {};
  const isSwapTask = gwTask?.kind === 'swap';
  const sec = Number(isSwapTask ? (pl.clip_duration || pl.seconds || 5) : (gwTask?.seconds || pl.seconds || gv('stSeconds') || 5)), frames = secToFrames(sec);
  const asp = gwTask?.aspect || pl.aspect || gv('stAspect') || '16:9';
  const mp = gwTask?.mp || pl.mp || gv('stMp') || '0.98';
  const mpKey = String(mp).includes('x') ? 'custom' : String(mp);
  const res = mpKey === 'custom' ? String(mp) : (VIDEO_SIZES[mpKey]?.[asp] || asp);
  const knots = pl.knots ?? gv('stSigmaCustom')?.trim() ?? '';
  const steps = Number(pl.steps ?? gv('stSteps') ?? 0);
  const samp = pl.sampler ?? gv('stSampler') ?? 'auto';
  // 任务类型按实际素材判定，不按界面当前选的模式：没放素材一律算文生视频，
  // 即使在参考生成/首尾帧页点了开始生成，或与旧任务的 mode 字段不一致时也正确。
  const plRefItems = Array.isArray(pl.ref_items) ? pl.ref_items.filter(Boolean) : [];
  const plHasRef = plRefItems.length > 0 || !!String(pl.ref_image || '').trim()
    || !!String(pl.first_frame || '').trim() || !!String(pl.last_frame || '').trim();
  const plSub = pl.video_submode || gwTask?.submode || 'standard';
  const effMode = !plHasRef ? 't2v'
    : (plSub === 'fl2va' ? 'fl' : (plSub === 'shots' ? (gwTask?.mode || 'ref') : 'ref'));
  const modeLbl = ({ t2v: '文生视频', fl: '首尾帧', ref: '参考生成' })[effMode] || '';
  const modeTag = modeLbl || '文生视频';
  const resLabel = mpKey === 'custom' ? `${res}（自定义）` : res;
  // 人物替换/动作迁移下发的是精确 --size，且清晰度档是 640P/自动而非视频页 MP 档，
  // 左上副标题优先展示实际下发尺寸或清晰度档，避免显示成无意义的 auto · auto。
  const swapResLabel = isSwapTask
    ? (String(pl.size || '').includes('x') ? String(pl.size).replace('x', '×') : (gwTask?.mp || resLabel))
    : resLabel;
  const subline = isLatentDecode
    ? `Latent 解码 · ${(Array.isArray(pl.latents) ? pl.latents.length : 0)} 个文件 · tela decode`
    : (isImage
      ? `文生图 · ${asp} · ${resLabel}`
      : isSwapTask
        ? `${jvGwPaneName()} · ${sec}s · ${frames} 帧 · ${asp} · ${swapResLabel}`
        : `${modeTag} · ${sec}s · ${frames} 帧 · ${asp} · ${resLabel}`);
  shell.innerHTML = `
  <div id="stGenWindow" style="flex:1;min-height:0;display:flex;flex-direction:column;gap:12px;padding:14px 20px;background:var(--bg);overflow:hidden;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
      <div style="flex:1 1 auto;min-width:0;">
        <h2 style="font-size:18px;">${isLatentDecode ? 'Latent 文件解码' : (isImage ? '图像生成' : '视频生成')}</h2>
        <p class="st-hint" id="gwSubline">${subline}</p>
      </div>
      <div class="dev-strip banner-dev-strip" id="gwDevStrip" style="flex:0 1 auto;" data-i18n-skip onclick="openDevConfig()" data-tip="点击设置系统监控显示项">
        <div class="dev-group" data-group="cpu"></div>
        <div class="dev-group" data-group="memory"></div>
        <div class="dev-group" data-group="gpu"></div>
        <div class="dev-group" data-group="disk"></div>
      </div>
      <div class="gw-ver-stack" style="flex:0 0 auto;">
        <span class="st-pill" id="gwEnginePill">tela engine</span>
        <span class="st-pill gw-app-ver" id="gwAppPill" data-i18n-skip data-jv-version-prefix="JeekVision v">JeekVision v0.2.0</span>
      </div>
    </div>
    <div style="flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1.32fr) minmax(0,1fr);gap:14px;">
      <!-- 左栏：整栏只放实时预览窗，黑色容器填满可用高度；关闭按钮浮于顶层不占布局 -->
      <div class="st-card" style="margin:0;display:flex;flex-direction:column;min-height:0;">
        <div class="st-card-hd"><span>实时预览</span><span class="st-hint" id="gwStage">等待开始</span></div>
        <div class="st-card-bd" style="flex:1;min-height:0;display:flex;align-items:stretch;justify-content:center;padding:12px;">
          <div id="gwCanvas" style="width:100%;height:100%;border-radius:10px;background:#000;display:flex;align-items:center;justify-content:center;color:var(--ink-3);font-size:13px;position:relative;overflow:hidden;">
            <div id="gwPlaceholder" style="text-align:center;"><div style="font-size:32px;margin-bottom:6px;">◉</div><div>${isImage ? '成图预览将在此显示' : '预览画面将在此显示'}</div></div>
            <div id="gwPicBox" class="gw-pic-box hidden"><div id="gwHudFrame" class="gw-hud-frame"><canvas id="gwHudBitmap" class="gw-hud-bitmap hidden"></canvas></div></div>
            <div id="gwResult" class="gw-result hidden"></div>
            <div id="gwPreviewCtl" class="gw-preview-ctl" style="position:absolute;top:8px;right:8px;z-index:6;">
              <button id="gwPvToggle" onclick="stGwTogglePreview()" data-i18n-key="gwPvClose" style="background:rgba(15,23,42,.78);color:#fff;border:1px solid rgba(255,255,255,.28);border-radius:6px;padding:4px 9px;font-size:11px;cursor:pointer;">关闭预览</button>
            </div>
          </div>
        </div>
      </div>

      <!-- 右栏：时间轴 + 任务信息卡 + 媒体信息卡（完成态）+ 运行日志 + CLI -->
      <div style="display:flex;flex-direction:column;gap:12px;min-height:0;overflow-y:auto;">
        ${isImage || isLatentDecode ? '' : `<div class="st-tl" id="gwTimeline" style="margin:0;flex:0 0 auto;"></div>`}
        <!-- 任务信息卡：生成中显示，完成后收起 -->
        <div id="gwInfoEmbed" class="gw-info-embed" style="flex:0 0 auto;">
          <div class="gw-embed-hd"><span id="gwInfoTitle">任务信息</span><span class="st-hint" id="gwInfoMode">生成中</span></div>
          <div class="gw-info-bd" style="font-size:12px;">
            <div id="gwInfoRunning">
              <div class="st-istatus"><span class="dot"></span><span id="gwStatus">就绪</span><span id="gwPhase" style="margin-left:auto;color:var(--ink-3);font-size:11px;">等待任务</span></div>
              <!-- 进度条：右边只显示百分比；当前阶段在上方「运行中」行最右侧显示 -->
              <div class="st-ikv-row gw-prog-row">
                <div class="st-ibar"><i id="gwBar"></i></div>
                <span id="gwPct" class="gw-bar-pct">0%</span>
              </div>
              <div class="st-ikv gw-file-row" id="gwFileRow"><span class="v" id="gwFile">—</span></div>
              <div class="st-ikv-grid" id="gwHudGrid">
                <div class="st-ikv"><span class="k">分辨率</span><span class="v" id="gwMp">${res}</span></div>
                <div class="st-ikv"><span class="k">采样器</span><span class="v" id="gwSampler">自动</span></div>
                <div class="st-ikv"><span class="k">采样步数</span><span class="v" id="gwSteps">—</span></div>
                <div class="st-ikv"><span class="k">速度</span><span class="v" id="gwSpeed">—</span></div>
                <div class="st-ikv"><span class="k">总用时</span><span class="v" id="gwEta">—</span></div>
                <div class="st-ikv"><span class="k">当前阶段</span><span class="v" id="gwPhaseTime">—</span></div>
              </div>
              <div class="st-ikv gw-seg-row"><span class="k">分段</span><span class="v" id="gwRes">—</span></div>
            </div>
          </div>
        </div>
        <div id="gwInfoDone" class="hidden st-card gw-media-card" style="margin:0;flex:0 0 auto;">
          <div class="st-card-hd"><span>媒体信息</span><span class="st-hint" id="gwMediaMode">已完成</span></div>
          <div class="st-card-bd gw-media-info" style="font-size:12px;">
            <div class="st-ikv"><span class="k">文件名</span><span class="v" id="gwDoneName">—</span></div>
            <div class="st-ikv"><span class="k">模型</span><span class="v" id="gwDoneCkpt">—</span></div>
            <div class="st-ikv"><span class="k">LORA</span><span class="v" id="gwDoneLora">—</span></div>
            <div class="st-ikv"><span class="k">步数</span><span class="v" id="gwDoneSteps">—</span></div>
            <div class="st-ikv"><span class="k">尺寸</span><span class="v" id="gwDoneSize">—</span></div>
            <div class="st-ikv"><span class="k">用时</span><span class="v" id="gwDoneEta">—</span></div>
          </div>
        </div>
        <div class="st-card" style="margin:0;flex:1 1 160px;display:flex;flex-direction:column;min-height:120px;">
          <div class="st-card-hd"><span>运行日志</span></div>
          <div class="st-card-bd" style="flex:1;min-height:90px;overflow:hidden;display:flex;">
            <pre id="gwLog" class="mono" data-follow="1" onscroll="gwLogOnScroll(this)" style="flex:1;min-width:0;margin:0;overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable;overflow-wrap:anywhere;word-break:break-word;font-size:11px;line-height:1.55;color:var(--ink-2);white-space:pre-wrap;">tela engine · 等待任务</pre>
          </div>
        </div>
        <button class="st-cli-bar" id="gwCliBar" onclick="stToggleCliPop(event)">
          <span>本次使用的 CLI 参数</span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"/></svg>
        </button>
      </div>
    </div>

    <div class="st-row">
      <button class="st-btn primary" id="gwStartBtn" onclick="stGwStart()">${isLatentDecode ? '▶ 开始解码' : '▶ 开始生成'}</button>
      <button class="st-btn" id="gwCancelBtn" style="display:none;" onclick="stGwCancel()">■ 停止</button>
      <button class="st-btn" onclick="window.close()">关闭窗口</button>
    </div>
  </div>
  <div class="st-cli-pop hidden" id="gwCliPop" data-arrow="bottom">
    <div class="st-cli-pop-hd">
      <span>本次使用的 CLI 参数</span>
      <button class="st-cli-copy" id="gwCliCopy" onclick="stCopyCli(event)" title="复制全部参数">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>
        <span>复制</span>
      </button>
    </div>
    <pre class="mono" id="gwCli">加载中…</pre>
  </div>`;
  stRenderGwTimeline();
  stLoadGwCli();
  // The preview window has its own banner device strip; keep it fed with the shared monitor loop.
  if (_sysData) renderDeviceMonitor(_sysData);
  startDeviceMonitor();
  // If a task is already running (submitted by the main window), attach to it automatically.
  (async () => {
    try {
      const st = await apiJson('/api/task');
      if (st.running) {
        if (st.run_meta) stApplyRunMeta(st.run_meta);
        const btn = document.getElementById('gwStartBtn');
        const cancel = document.getElementById('gwCancelBtn');
        const busyLbl = isLatentDecode ? '解码中…' : '生成中…';
        if (btn) { btn.disabled = true; btn.textContent = busyLbl; }
        if (cancel) cancel.style.display = '';
        const log = document.getElementById('gwLog');
        if (log) log.textContent = '任务运行中（由主界面提交）…\n';
        stGwWatch();
      } else if (isLatentDecode) {
        // Latent 解码：打开预览窗即直接从解码开始工作，无需再点一次按钮。
        stGwStart();
      }
    } catch {}
  })();
}

function stToggleCliPop(event) {
  const pop = document.getElementById('gwCliPop');
  const bar = document.getElementById('gwCliBar');
  if (!pop || !bar) return;
  event?.stopPropagation?.();
  if (!pop.classList.contains('hidden')) { pop.classList.add('hidden'); return; }
  // Align bubble to the bar: 10px narrower on each side, arrow at bottom pointing down at it.
  const r = bar.getBoundingClientRect();
  const targetW = Math.max(240, Math.round(r.width) - 20);
  pop.style.width = targetW + 'px';
  pop.classList.remove('hidden');
  const w = pop.offsetWidth || targetW, h = pop.offsetHeight || 200;
  const x = Math.max(8, Math.round(r.left + (r.width - w) / 2));
  let y = Math.round(r.top - h - 12);
  if (y < 8) y = 8;
  pop.style.left = x + 'px';
  pop.style.top = y + 'px';
  pop.setAttribute('data-arrow', 'bottom');
}

function stCloseCliPop(event) {
  const pop = document.getElementById('gwCliPop');
  if (pop && !pop.classList.contains('hidden') && !pop.contains(event?.target)) {
    pop.classList.add('hidden');
  }
}

