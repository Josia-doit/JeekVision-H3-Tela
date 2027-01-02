function stRemoveDoneUpTasks() {
  const q = state.upscale.tasks;
  const keep = q.filter(t => t.status !== 'done' && t.status !== 'error');
  const removed = q.length - keep.length;
  if (!removed) return toast(I18n.language === 'en' ? 'No finished tasks to remove' : '没有已完成的任务');
  state.upscale.tasks = keep;
  stRenderUpQueue();
  toast(I18n.language === 'en' ? `Removed ${removed} finished task(s)` : `已移除 ${removed} 个已完成任务`);
}
function stClearUpTasks() {
  const q = state.upscale.tasks;
  if (q.some(t => t.status === 'running')) return toast(I18n.language === 'en' ? 'Please stop the running task first' : '请先停止正在进行的任务');
  state.upscale.tasks = [];
  _upTaskNo = 0;
  stRenderUpQueue();
}
// 页面上的原始任务列表：只区分完成/未完成，不再显示进度条与完成按钮。
function stRenderUpQueue() {
  const list = document.getElementById('upQueueList');
  if (!list) return;
  const q = state.upscale.tasks;
  const en = I18n.language === 'en';
  if (!q.length) {
    list.innerHTML = '<div class="up-queue-empty">' + (en ? 'No tasks — upload files or pick from the asset library' : '暂无任务 · 上传文件或从资产库选择') + '</div>';
  } else {
    list.innerHTML = q.map((t, i) => {
      const done = t.status === 'done' || t.status === 'error';
      const tag = t.status === 'done' ? `<span class="up-queue-tag">✓ ${en ? 'Done' : '完成'}</span>`
        : t.status === 'error' ? `<span class="up-queue-tag">✕ ${en ? 'Failed' : '失败'}</span>` : '';
      const cls = done ? 'done' : 'pending';
      const nameTip = esc(t.outName ? t.name + ' → ' + t.outName : (t.err || t.name));
      return `<div class="up-queue-item ${cls}" data-tid="${t.id}">`
        + `<span class="up-queue-no">${i + 1}</span>`
        + `<span class="up-queue-name" title="${nameTip}">${esc(t.name)}</span>${tag}`
        + `<button type="button" class="up-queue-del" onclick="stRemoveUpTask(${t.id})" title="${en ? 'Remove' : '移除'}">×</button></div>`;
    }).join('');
  }
}
// 生成浮层面板左侧任务列表：运行中用旋转指示环，未运行/已完成不显示任何进度图形。
// 只按状态重绘；不随轮询的数值变化重建 DOM，避免动画反复重置。
function stRenderRunTasks() {
  const box = document.getElementById('upRunTasks');
  if (!box) return;
  const q = state.upscale.tasks;
  const en = I18n.language === 'en';
  if (!q.length) { box.innerHTML = `<div class="up-queue-empty">${en ? 'No tasks' : '暂无任务'}</div>`; return; }
  box.innerHTML = q.map((t, i) => {
    const running = t.status === 'running';
    const tag = t.status === 'done' ? `<span class="rt-tag">✓ ${en ? 'Done' : '完成'}</span>`
      : t.status === 'error' ? `<span class="rt-tag">✕ ${en ? 'Failed' : '失败'}</span>`
      : running ? `<span class="rt-tag">${en ? 'Running' : '运行中'}</span>` : '';
    const spin = running ? '<span class="up-run-spin" aria-hidden="true"></span>' : '';
    const nameTip = esc(t.outName ? t.name + ' → ' + t.outName : (t.err || t.name));
    return `<div class="up-run-task ${t.status}"><div class="rt-top">`
      + `<span class="rt-no">${i + 1}</span><span class="rt-name" title="${nameTip}">${esc(t.name)}</span>${spin}${tag}</div></div>`;
  }).join('');
}
// 总进度按本轮提交的任务数等分：每完成一项填一格，当前项显示柔和彩虹流动。
function stRenderTotalBar(total, finished, running) {
  const wrap = document.getElementById('upTotalBarWrap');
  const box = document.getElementById('upTotalSegs');
  if (!box) return;
  const n = Math.max(0, Number(total) || 0);
  if (box.childElementCount !== n) {
    box.innerHTML = Array.from({ length: n }, () => '<div class="up-total-seg"><i></i></div>').join('');
  }
  let done = 0;
  Array.from(box.children).forEach((seg, i) => {
    const isDone = i < finished;
    const isRunning = !!running && i === finished;
    seg.classList.toggle('done', isDone);
    seg.classList.toggle('running', isRunning);
    if (isDone) done += 1;
  });
  wrap?.classList.toggle('running', !!running);
  const txt = document.getElementById('upTotalTxt');
  if (txt) txt.textContent = `${finished} / ${n}`;
  return done;
}

function stRenderUpLib() {
  const grid = document.getElementById('upLibGrid');
  if (!grid) return;
  const btn = document.getElementById('upLibToggle');
  const items = galleryItems || [];
  if (!items.length) {
    grid.innerHTML = '<div class="up-lib-empty">' + (I18n.language === 'en' ? 'No finished works yet — generate an image or video first' : '还没有成品，先去生成一张图或一段视频') + '</div>';
    if (btn) btn.classList.add('hidden');
    if (!window.__upLibInit && typeof loadGallery === 'function') {
      window.__upLibInit = true;
      try { Promise.resolve(loadGallery()).finally(() => stRenderUpLib()); } catch {}
    }
    return;
  }
  grid.innerHTML = items.map((m, i) => {
    const isVid = /\.(mp4|mov|mkv|webm)$/i.test(m.name || '');
    const thumb = `<img src="${esc(m.thumb || m.url || '')}" alt="" />`;
    const play = isVid ? '<span class="up-lib-play"><i>▶</i></span>' : '';
    // 点击资产库是一次性「加入任务列表」操作，不是选中态，因此不在缩略图上打对号。
    const tip = I18n.language === 'en' ? 'Click to add to upscale list' : '点击加入放大任务';
    return `<div class="up-lib-item" data-mi="${i}" onclick="stPickUpLib(${i})" onmouseenter="stUpLibPreview(this,${i},true)" onmouseleave="stUpLibPreview(this,${i},false)" data-tip="${tip}">${thumb}${play}<span class="up-lib-typ">${esc(m.name || '')}</span></div>`;
  }).join('');
  // 两行放得下就隐藏「展开」按钮，避免点了没反应的割裂感。
  if (btn) {
    requestAnimationFrame(() => {
      const overflow = grid.scrollHeight > grid.clientHeight + 2;
      btn.classList.toggle('hidden', !overflow && !_upLibExpanded);
      btn.textContent = _upLibExpanded
        ? (I18n.language === 'en' ? 'Collapse ▴' : '收起 ▴')
        : (I18n.language === 'en' ? 'Expand ▾' : '展开 ▾');
    });
  }
}
function stToggleUpLib() {
  _upLibExpanded = !_upLibExpanded;
  const grid = document.getElementById('upLibGrid');
  const btn = document.getElementById('upLibToggle');
  grid?.classList.toggle('expanded', _upLibExpanded);
  if (btn) btn.textContent = _upLibExpanded ? (I18n.language === 'en' ? 'Collapse ▴' : '收起 ▴') : (I18n.language === 'en' ? 'Expand ▾' : '展开 ▾');
}
function stPickUpLib(i) {
  const m = (galleryItems || [])[i]; if (!m) return;
  if (stAddUpTask({ name: m.name, path: m.path, url: m.url, source: 'library' })) {
    stRenderUpLib();
    toast((I18n.language === 'en' ? 'Added to upscale list: ' : '已加入放大任务：') + (m.name || ''));
  }
}

// 提交：1 条走 /api/generate/upscale，多条走 /api/generate/upscale/batch。
// 全程只用超分接口，绝不调用 submitGeneration/stSubmitPayload/video 链路。
async function stSubmitUpscaleTasks() {
  const q = state.upscale.tasks;
  if (!q.length) return toast(I18n.language === 'en' ? 'Add at least one media first' : '请先添加要放大的媒体');
  if (q.some(t => t.status === 'running')) return toast(I18n.language === 'en' ? 'A task is already running' : '有任务正在进行');
  const pending = q.filter(t => t.status === 'pending');
  if (!pending.length) return toast(I18n.language === 'en' ? 'No pending tasks' : '没有待处理的任务');
  // 仅提交 pending 项；已完成/失败的保留在列表里展示。
  const submitIds = pending.map(t => t.id);
  const submitIdx = q.map((t, i) => pending.includes(t) ? i : -1).filter(i => i >= 0);
  const inputs = pending.map(t => t.path);
  const shared = stBuildUpscalePayload();
  if (inputs.length > 1) shared.source_page = 'upscale/batch';
  try {
    // 复用超分 preflight（task=upscale），确保模型缺失等硬错误被拦截。
    const pre = await apiJson('/api/preview-cmd', {
      method: 'POST',
      body: JSON.stringify({ task: 'upscale', mode, fresh: true, params: { ...shared, input_path: inputs[0] } })
    });
    renderConflictsAndVram(pre);
    if (pre.has_errors) return;
    // 标记本次要处理的任务为排队（progress=0），运行状态由轮询驱动。
    pending.forEach(t => { t.status = 'pending'; t.progress = 0; t.err = ''; });
    stRenderUpQueue();
    stRenderRunTasks();
    window.__upCurPct = -1;
    if (inputs.length === 1) {
      await apiJson('/api/generate/upscale', { method: 'POST', body: JSON.stringify({ ...shared, input_path: inputs[0] }) });
    } else {
      await apiJson('/api/generate/upscale/batch', { method: 'POST', body: JSON.stringify({ ...shared, inputs }) });
    }
    window.__upSubmitIdx = submitIdx;        // 本轮提交的任务在队列中的下标（用于回填结果）
    window.__upAssetsRefreshed = false;      // 允许本轮完成后刷新一次资产库
    stTaskPanelOpen(true);
    startTaskWatch();                    // 仅轮询 /api/task + SSE，不弹监控窗
  } catch (err) { toast(err.message); }
}

// 生成浮层面板开关（左任务列表 / 右运行日志 / 底部总进度）。
// 页面级提示蒙版定位：按锚元素 rect 设置 fixed 蒙版范围，只盖页面内容区。
function stPageNoticePosition(modalId, anchor) {
  const ov = document.getElementById(modalId);
  if (!ov || !ov.classList.contains('open') || !anchor) return;
  const r = anchor.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return;
  // 钳制在视口内，避免锚元素高度超出屏幕时卡片被推到窗口下方
  const top = Math.max(0, Math.min(r.top, window.innerHeight - 60));
  const left = Math.max(0, Math.min(r.left, window.innerWidth - 60));
  ov.style.top = top + 'px';
  ov.style.left = left + 'px';
  ov.style.width = Math.min(r.width, window.innerWidth - left) + 'px';
  ov.style.height = Math.min(r.height, window.innerHeight - top) + 'px';
}
function stUpNoticeReposition() {
  stPageNoticePosition('upNoticeModal', document.querySelector('#upscaleView .up-main'));
}
function stImgNoticeReposition() {
  stPageNoticePosition('imgNoticeModal', document.getElementById('stPageImage'));
}
window.addEventListener('resize', () => { stUpNoticeReposition(); stImgNoticeReposition(); });
// 超分放大启动提示：每次程序启动（浏览器会话）只在首次进入超分页时弹一次。
const UP_NOTICE_KEY = 'jvUpscaleNoticeShown';
function stCloseUpNotice() {
  document.getElementById('upNoticeModal')?.classList.remove('open');
  try { sessionStorage.setItem(UP_NOTICE_KEY, '1'); } catch (e) {}
}
function stMaybeShowUpNotice() {
  // 仅在超分页触发；每次会话只弹一次；语言选择/环境配置向导显示时不打扰。
  if (_stCurPage !== 'upscale') return;
  try { if (sessionStorage.getItem(UP_NOTICE_KEY) === '1') return; } catch (e) {}
  if (document.getElementById('envLangGate')?.classList.contains('open')
      || document.getElementById('envWizard')?.classList.contains('open')) return;
  const modal = document.getElementById('upNoticeModal');
  if (!modal) return;
  modal.classList.add('open');
  stUpNoticeReposition();
}
// 图像生成启动提示：每次程序启动（浏览器会话）只在首次进入图像页时弹一次。
const IMG_NOTICE_KEY = 'jvImageNoticeShown';
function stCloseImgNotice() {
  document.getElementById('imgNoticeModal')?.classList.remove('open');
  try { sessionStorage.setItem(IMG_NOTICE_KEY, '1'); } catch (e) {}
}
function stMaybeShowImageNotice() {
  // 仅在图像页触发；每次会话只弹一次；语言选择/环境配置向导显示时不打扰。
  if (_stCurPage !== 'image') return;
  try { if (sessionStorage.getItem(IMG_NOTICE_KEY) === '1') return; } catch (e) {}
  if (document.getElementById('envLangGate')?.classList.contains('open')
      || document.getElementById('envWizard')?.classList.contains('open')) return;
  const modal = document.getElementById('imgNoticeModal');
  if (!modal) return;
  modal.classList.add('open');
  stImgNoticeReposition();
}
function stTaskPanelOpen(open) {
  const mask = document.getElementById('upRunMask');
  if (mask) mask.classList.toggle('hidden', !open);
  const cancel = document.getElementById('upTaskCancel');
  if (cancel) cancel.classList.toggle('hidden', !open);
  if (open) {
    const log = document.getElementById('upTaskLog'); if (log) { log.textContent = ''; _upTaskLogText = ''; }
    stRenderRunTasks();
    const idxs = window.__upSubmitIdx;
    stRenderTotalBar(Array.isArray(idxs) ? idxs.length : 0, 0, true);
  }
}
function stUpLibPreview(el, i, show) {
  if (_stMediaDragging) return;
  if (!show) {
    clearTimeout(_stAudioPlayTimer); _stAudioPlayTimer = null;
    clearTimeout(_stPreviewHideTimer);
    _stPreviewHideTimer = setTimeout(stCloseFloatPreview, 260);
    return;
  }
  clearTimeout(_stAudioPlayTimer); _stAudioPlayTimer = null;
  clearTimeout(_stPreviewHideTimer); _stPreviewHideTimer = null;
  const old = document.getElementById('stFloatPreview'); if (old) old.remove();
  const m = (galleryItems || [])[i]; if (!m) return;
  const isVid = /\.mp4$/i.test(m.name || '');
  const d = document.createElement('div');
  d.id = 'stFloatPreview';
  d.style.cssText = 'position:fixed;z-index:300;pointer-events:none;max-width:550px;max-height:80vh;background:#fff;border-radius:10px;box-shadow:0 12px 40px rgba(30,24,51,.3);padding:5px;';
  const inner = 'max-width:540px;max-height:min(540px,78vh);display:block;';
  d.innerHTML = `<div class="st-float-cap"><span class="nm">${esc(m.name || '')}</span><span class="res">${esc(m.created_at ? m.time_str + ' · ' + m.size_mb + 'MB' : (m.time_str || '') + (m.size_mb ? ' · ' + m.size_mb + 'MB' : ''))}</span></div>`
    + (isVid
        ? `<video src="${esc(m.url)}" controls autoplay muted style="${inner}"></video>`
        : `<img src="${esc(m.url)}" style="${inner}" />`);
  if (isVid) {
    d.style.pointerEvents = 'auto';
    const v = d.querySelector('video');
    const fill = () => { if (!v?.videoWidth) return; const r = d.querySelector('.st-float-cap .res'); if (r) r.textContent = `${v.videoWidth}×${v.videoHeight}` + (m.size_mb ? ' · ' + m.size_mb + 'MB' : ''); };
    if (v?.readyState >= 1) fill(); else v?.addEventListener('loadedmetadata', fill, { once: true });
    _stAudioPlayTimer = setTimeout(() => { stPlayVideoUnmuted(v); _stAudioPlayTimer = null; }, 1000);
  }
  document.body.appendChild(d);
  d.addEventListener('mouseenter', () => { clearTimeout(_stPreviewHideTimer); _stPreviewHideTimer = null; });
  d.addEventListener('mouseleave', () => { clearTimeout(_stPreviewHideTimer); _stPreviewHideTimer = setTimeout(stCloseFloatPreview, 260); });
  const rect = (el && el.getBoundingClientRect) ? el.getBoundingClientRect() : (event?.currentTarget?.getBoundingClientRect?.());
  if (rect) {
    const pw = d.offsetWidth, ph = d.offsetHeight, gap = 12, pad = 8;
    const vw = window.innerWidth, vh = window.innerHeight;
    let left, top;
    const rightSpace = vw - rect.right - gap - pad;
    const leftSpace = rect.left - gap - pad;
    if (rightSpace >= pw) { left = rect.right + gap; top = rect.top; }
    else if (leftSpace >= pw) { left = rect.left - pw - gap; top = rect.top; }
    else { left = rect.left + rect.width / 2 - pw / 2; top = rect.top - ph - gap; if (top < pad) top = rect.bottom + gap; }
    left = Math.max(pad, Math.min(left, vw - pw - pad));
    top = Math.max(pad, Math.min(top, vh - ph - pad));
    d.style.left = Math.round(left) + 'px';
    d.style.top = Math.round(top) + 'px';
  }
}
function stUpscaleGotoModel() {
  openModal('modelsModal');
  const en = I18n.language === 'en';
  const go = () => {
    const miss = window.__upMissingModels || [];
    // 模型目录列表由 openModal→renderModelManager 异步渲染，必须等 catalog 就绪且
    // renderCatalogList 跑完后再定位，否则目标行尚不存在，翻页与勾选都会落空。
    if (miss.length) {
      miss.forEach(id => modelChecks.add(id));   // 直接勾选，哥哥点「下载选中」即可
      renderCatalogList();
      updateModelCheckCount();
    }
    // 双 rAF：等弹窗布局稳定后再算滚动位置（scrollIntoView 会跟弹窗滚动容器打架）。
    const focus = () => {
      const wrap = document.getElementById('mgrListScroll');
      if (!wrap) return;
      const firstId = miss.find(id => document.querySelector(`[data-cat-id="${CSS.escape ? CSS.escape(id) : id}"]`));
      const row = (firstId ? document.querySelector(`[data-cat-id="${CSS.escape ? CSS.escape(firstId) : firstId}"]`) : null)
        || document.getElementById('mgrGrp_upscaler');
      if (!row) return;
      const wrapTop = wrap.getBoundingClientRect().top;
      const rowTop = row.getBoundingClientRect().top;
      wrap.scrollTop = Math.max(0, wrap.scrollTop + (rowTop - wrapTop) - 12);
      row.style.transition = 'background .3s';
      row.style.background = 'var(--blue-s)';
      setTimeout(() => { row.style.background = ''; }, 2200);
    };
    requestAnimationFrame(() => requestAnimationFrame(focus));
    toast(en ? 'Jumped to Upscalers; missing models selected. Click Download selected.'
             : '已跳到「高清超分」并勾选缺失模型，点「下载选中」即可');
  };
  if (mgrScan?.catalog?.length) go();
  else loadMgrScan().then(() => { renderCatalogList(); renderJumpCaps(); go(); });
}

function setTask(t) {
  // 新手模式使用独立 DOM 与内存态（window.jvNb），不缓存参数与工作流。
  // loadStatus / 工作流恢复等以底层 task='video' 调用 setTask 时，不得把页面拉回专业模式或污染其滚动记忆。
  if (_stCurPage === 'newbie' && t === 'video') {
    task = 'video';
    return;
  }
  task = t;
  const isUp = t === 'upscale';
  ['swap', 'video', 'image'].forEach(k => {
    document.getElementById('tab-' + k)?.classList.toggle('active', k === t);
    document.getElementById('b-' + k)?.classList.toggle('hidden', k !== t);
    document.getElementById('p-' + k)?.classList.toggle('hidden', k !== t);
  });
  document.getElementById('tab-upscale')?.classList.toggle('active', isUp);
  const upView = document.getElementById('upscaleView');
  if (upView) upView.classList.toggle('hidden', !isUp);
  // 统一布局左侧导航高亮（swap 映射到 special），超分时隐藏右侧栏。
  const navPage = t === 'swap' ? 'special' : t;
  document.querySelectorAll('#stNav .st-nav-btn[data-page]').forEach(b => {
    b.classList.toggle('active', b.dataset.page === navPage);
  });
  // 同步真正的内容页：setTask 历史上只改标签高亮/upscaleView，从不切 #stMain .st-page，
  // 导致「复用/恢复后标签变了但内容停在旧页（资产库/图像页），或上页是超分时整页空白」。
  // 这里补齐内容页映射，与 stSwitchPage 保持一致；assets/logs 等非任务页不在此列。
  const pageName = t.charAt(0).toUpperCase() + t.slice(1);
  document.querySelectorAll('#stMain .st-page').forEach(p => {
    p.classList.toggle('active', !isUp && p.id === 'stPage' + pageName);
  });
  const sideEl = document.getElementById('stSide');
  if (sideEl) sideEl.classList.toggle('hidden', isUp || t === 'assets');
  if (isUp && typeof renderUpscaleModelStatus === 'function') renderUpscaleModelStatus();
  if (isUp && typeof stRenderUpLib === 'function') stRenderUpLib();
  if (isUp && typeof stRenderUpQueue === 'function') stRenderUpQueue();
  document.getElementById('beginnerView')?.classList.toggle('hidden', isUp || mode !== 'beginner');
  document.getElementById('proView')?.classList.toggle('hidden', isUp || mode !== 'pro');
  const ctas = { swap: getSwapCtaLabel(), video: '开始生成有声视频', image: '生成超清大图' };
  if (!isUp) {
    stSetText('bCta', ctas[t] || '');
    stSetText('pCta', ctas[t] || '');
  }
  if (isUp) stSyncUpscaleUI();
  const proStack = document.querySelector('#proView .p-layout > .stack');
  if (proStack) proStack.classList.toggle('is-video', t === 'video' && mode === 'pro');
  mountStage();
  if (mode === 'pro' && !isUp) { renderProRail(); resetSteps(t); }
  updateBeginnerSyncBanner();
  schedulePreview(true);
  // setTask 也会直接切换 #stMain .st-page；同步会话内页面位置记忆，避免与 stSwitchPage 脱节。
  stSavePageScroll(_stCurPage);
  _stCurPage = isUp ? 'upscale' : t;
  stRestorePageScroll(_stCurPage, 1);
  // 右侧栏随任务切换刷新（图像生成页只保留图像作品，其余页展示全部）。
  if (typeof stRenderSide === 'function') stRenderSide();
}

function setSwapEngine(eng, opts = {}) {
  const prevEng = state.swap.engine || 'ref2va';
  const nextEng = ['ref2va', 'viggle_swap', 'viggle_edit'].includes(eng) ? eng : 'ref2va';
  state.swap.engine = nextEng;
  const isRemake = nextEng === 'viggle_swap' || nextEng === 'viggle_edit';
  const isEdit = nextEng === 'viggle_edit';

  document.querySelectorAll('#bSwapEngineSeg .seg-item, #pSwapEngineSeg .seg-item').forEach(b => {
    b.classList.toggle('active', b.dataset.val === nextEng);
  });
  const toggleEl = (id, hide) => { const el = document.getElementById(id); if (el) el.classList.toggle('hidden', !!hide); };
  toggleEl('bSwapExtraWrap', !isRemake);
  toggleEl('bSwapRef2vaFields', isEdit);
  toggleEl('bSwapEditFields', !isEdit);
  toggleEl('bSwapPinsRow', !isRemake);
  toggleEl('psPinsRow', !isRemake);
  toggleEl('bSwapLoraWrap', isRemake);
  toggleEl('psLoraWrap', isRemake);
  toggleEl('psRefTokensWrap', isRemake);
  const ckRow = document.getElementById('psCkptLoraRow');
  if (ckRow) ckRow.className = isRemake ? '' : 'g2';
  const encRow = document.getElementById('psEncCacheRow');
  if (encRow) encRow.className = isRemake ? 'g2' : 'g3';
  toggleEl('psRef2vaDescWrap', isEdit);
  toggleEl('psSwapFlagsRow', isEdit);
  toggleEl('psPolishBtn', isEdit);
  toggleEl('psResetPromptBtn', isEdit);

  const bT2 = document.getElementById('bSwapStep2Title');
  if (bT2) bT2.textContent = isEdit ? '描述视频修改与关键帧锚定' : (isRemake ? '描述新角色（可选关键帧锚定）' : '告诉 AI 怎么换');
  const pT2 = document.getElementById('psStep2Title');
  if (pT2) pT2.textContent = isEdit ? '编辑参考帧、原视频与编辑指令' : '角色图、原视频与定向指令';
  const pPL = document.getElementById('psPromptLabel');
  if (pPL) pPL.textContent = isEdit ? '视频编辑指令（必填，直接送入 Viggle Edit）' : '最终人物替换提示词（可自定义微调）';

  if (task === 'swap') {
    const lbl = getSwapCtaLabel();
    const bCta = document.getElementById('bCta');
    const pCta = document.getElementById('pCta');
    if (bCta) bCta.textContent = lbl;
    if (pCta) pCta.textContent = lbl;
  }

  if (!opts.preserveMp && prevEng !== nextEng) {
    if (isRemake && state.swap.mp === '0.98') {
      state.swap.mp = '0.57';
      const bMp = document.getElementById('bSwapMp');
      const pMp = document.getElementById('pSwapMp');
      if (bMp) bMp.value = '0.57';
      if (pMp) pMp.value = '0.57';
    } else if (!isRemake && (state.swap.mp === '0.38' || state.swap.mp === '0.57')) {
      state.swap.mp = '0.98';
      const bMp = document.getElementById('bSwapMp');
      const pMp = document.getElementById('pSwapMp');
      if (bMp) bMp.value = '0.98';
      if (pMp) pMp.value = '0.98';
    }
  }

  if (!expertOverride && !opts.preserveCkpt) {
    const ckEl = document.getElementById('psCkpt');
    const ckVal = (ckEl?.value || 'auto').toLowerCase();
    if (ckEl && ckVal !== 'auto') {
      const ckIsRemake = ckVal.includes('viggle') || ckVal.includes('remake');
      const ckIsEdit = ckIsRemake && ckVal.includes('edit');
      if ((isRemake && !ckIsRemake) || (!isRemake && ckIsRemake) || (nextEng === 'viggle_edit' && !ckIsEdit) || (nextEng === 'viggle_swap' && ckIsEdit)) {
        ckEl.value = 'auto';
      }
    }
  }

  const aspShow = state.swap.aspect === 'auto' ? (state.swap.vidMeta?.suggested_aspect || '9:16') : state.swap.aspect;
  const px = getVideoSize(aspShow, state.swap.mp);
  const bPx = document.getElementById('bSwapPxLbl');
  const pPx = document.getElementById('pSwapSizePill');
  if (bPx) bPx.textContent = px;
  if (pPx) pPx.textContent = `${state.swap.aspect === 'auto' ? '自动(' + aspShow + ')' : aspShow} · ${px}`;

  renderSwapDrops();
  renderSwapExtraList();
  updateSwapPinsHint();
  updateSwapCustomPreview();
  refreshCompatibilitySelects();
  if (!opts.silent) schedulePreview(true);
}

function updateSwapPinsHint() {
  const clipDur = state.swap.durMode === 'preview_5s' ? 5.0 : (state.swap.vidMeta?.duration || 15.0);
  const estF = Math.max(1, Math.round(clipDur * 24));
  const refCnt = Math.max(1, (state.swap.rolePath ? 1 : 0) + state.swap.extraRefs.length);
  const msg = `当前片段约 ${estF} 帧（合法范围 0..${estF - 1}）· 参考图 ${refCnt} 张（需填 ${refCnt} 个帧号，留空=不锚定）`;
  ['bSwapPinsHint', 'psPinsHint'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.textContent = msg;
  });
}

/* ================= SHARED FIELD SYNC (BEGINNER <-> PRO) ================= */
function stSetChecked(id, val) { const e = document.getElementById(id); if (e) e.checked = !!val; }
function stSetText(id, val) { const e = document.getElementById(id); if (e) e.textContent = val; }
function syncSwapField(field, val) {
  if (field === 'target') { state.swap.target = val; stSetValue('bSwapTarget', val); stSetValue('pSwapTarget', val); }
  if (field === 'role') { state.swap.roleDesc = val; stSetValue('bSwapRoleDesc', val); stSetValue('pSwapRoleDesc', val); }
  if (field === 'turn') { state.swap.isTurnaround = !!val; stSetChecked('bSwapTurn', val); stSetChecked('pSwapTurn', val); }
  if (field === 'aspect') { state.swap.aspect = val; stSetValue('bSwapAspect', val); stSetValue('pSwapAspect', val); }
  if (field === 'mp') { state.swap.mp = val; stSetValue('bSwapMp', val); stSetValue('pSwapMp', val); }
  if (field === 'dur') {
    state.swap.durMode = val;
    stSetValue('bSwapDur', val);
    stSetValue('pSwapDur', val);
    document.getElementById('bSwapStartWrap')?.classList.toggle('hidden', val !== 'preview_5s');
  }
  if (field === 'start') { state.swap.startSec = numOr(val, 0); stSetValue('bSwapStart', val); stSetValue('pSwapStart', val); }
  if (field === 'pins') {
    state.swap.pins = String(val || '');
    const bP = document.getElementById('bSwapPins');
    const pP = document.getElementById('psPins');
    if (bP && bP.value !== state.swap.pins) bP.value = state.swap.pins;
    if (pP && pP.value !== state.swap.pins) pP.value = state.swap.pins;
  }
  if (field === 'keyframeUntil') {
    const ku = Math.max(0, Math.min(1, Number(val)));
    state.swap.keyframeUntil = Number.isNaN(ku) ? 0.9 : ku;
    const pKu = document.getElementById('psKeyframeUntil');
    if (pKu && document.activeElement !== pKu) pKu.value = state.swap.keyframeUntil;
  }
  if (field === 'customPrompt') {
    state.swap.customPrompt = String(val || '');
    const bE = document.getElementById('bSwapEditPrompt');
    const pE = document.getElementById('pSwapCustomPrompt');
    if (bE && bE.value !== state.swap.customPrompt) bE.value = state.swap.customPrompt;
    if (pE && pE.value !== state.swap.customPrompt) pE.value = state.swap.customPrompt;
  }
  if (field === 'lora') {
    state.swap.lora = val;
    stSetValue('bSwapLora', val);
    stSetValue('psLora', val);
    document.getElementById('bSwapLoraStr')?.classList.toggle('hidden', val === 'none');
  }
  if (field === 'loraStr') { state.swap.loraStr = numOr(val, 1.0); stSetValue('bSwapLoraStr', val); stSetValue('psLoraStr', val); }

  const aspShow = state.swap.aspect === 'auto' ? (state.swap.vidMeta?.suggested_aspect || '9:16') : state.swap.aspect;
  const px = getVideoSize(aspShow, state.swap.mp);
  stSetText('bSwapPxLbl', px);
  stSetText('pSwapSizePill', `${state.swap.aspect === 'auto' ? '自动(' + aspShow + ')' : aspShow} · ${px}`);
  updateSwapPinsHint();
  updateSwapCustomPreview();
  refreshOom();
  updateCli();
}

/* ============ 其他玩法独立页面（动作迁移/编辑/续写/配音/修复） ============
   rm/ve 走现有 viggle 生成链路；ex/du/ff 后端仅参数探测、命令未注入，
   界面完整可填可传，提交时给出统一风格提示，不伪装成可生成。 */
const SP_TPL = {
  rm: '<Picture 1> 里的角色在场景中，完整做出 <Video 1> 里的动作，镜头跟随角色，表情自然变化，真实画质。',
  ve: '移除画面里多余物体，保持天空光线、人物和镜头运动不变，画面其余部分原样保留，真实画质。'
};
function spSet(pane, field, val) {
  if (!state.sp || !state.sp[pane]) return;
  state.sp[pane][field] = val;
}
function spTemplate(pane) {
  const id = pane === 'rm' ? 'rmPrompt' : 'vePrompt';
  const ta = document.getElementById(id);
  if (ta) { ta.value = SP_TPL[pane] || ''; spSet(pane, 'prompt', ta.value); }
}
function spAiPolish(pane) {
  const id = pane === 'rm' ? 'rmPrompt' : 'vePrompt';
  const ta = document.getElementById(id);
  if (!ta || !String(ta.value || '').trim()) return toast('请先写一句动作/编辑描述');
  if (typeof toast === 'function') toast('AI 扩写将接入提示词强化服务（本版暂未联通）');
}
function spRenderSlot(pane, key, slotId, opts) {
  const el = document.getElementById(slotId);
  if (!el) return;
  const o = opts || {};
  const d = (state.sp[pane] || {})[key] || {};
  const name = d.name || '';
  const url = d.url || '';
  const filled = !!url;
  el.classList.add('jv-dropzone');
  el.dataset.drop = o.target || '';
  el.dataset.dropAccept = o.video ? 'video/*' : (o.target === 'duAudio' ? 'audio/*' : (o.target === 'ffMedia' ? 'image/*,video/*' : 'image/*'));
  el.dataset.dropHint = '松手导入' + (o.video ? '视频' : o.target === 'duAudio' ? '音频' : o.target === 'ffMedia' ? '图片/视频' : '图片');
  el.classList.toggle('filled', filled);
  if (filled) {
    const media = o.video ? `<video class="drop-thumb" src="${esc(url)}" muted></video>` : `<img class="drop-thumb" ${thumbAttrs(url, name)} />`;
    el.innerHTML = `${media}<span class="st-sp-replace" onclick="event.stopPropagation();pickFile('${o.target}')">更换</span>`
      + `<span class="st-sp-fname" data-i18n-skip>${esc(name)}</span>`
      + `<button type="button" class="st-btn st-sp-clear" onclick="event.stopPropagation();spClear('${pane}','${key}')">清除</button>`;
  } else {
    const swatch = o.swatch ? `<div class="swatch" style="background:${o.swatch};">${esc(o.badge || '')}</div>` : '';
    el.innerHTML = `${swatch}<div style="font-size:13px;font-weight:600;">${esc(o.title || '')}</div><div class="sub">${esc(o.sub || '')}</div>`;
  }
}
function spClear(pane, key) {
  const d = state.sp[pane][key];
  d.path = ''; d.url = ''; d.name = '';
  spRenderAll();
}
function spRenderExtra() {
  const el = document.getElementById('rmExtraList');
  if (!el) return;
  const arr = (state.sp.rm.extraRefs || []);
  const cnt = document.getElementById('rmExtraCount'); if (cnt) cnt.textContent = String(arr.length);
  el.innerHTML = arr.map((x, i) => `<span class="badge b-blue mono" style="display:inline-flex;align-items:center;gap:6px;padding:5px 9px;">${esc(x.name)} <button class="st-btn" style="padding:0 5px;line-height:1;" onclick="event.stopPropagation();state.sp.rm.extraRefs.splice(${i},1);spRenderExtra()">×</button></span>`).join('');
}
function spRenderAll() {
  spRenderSlot('rm', 'role', 'rmRoleSlot', { target:'rmRole', swatch:'#7C3AED', badge:'角色', title:'角色参考图', sub:'正面全身 / 半身' });
  spRenderSlot('rm', 'vid', 'rmVidSlot', { target:'rmVid', video:true, swatch:'#0EA5E9', badge:'视频', title:'动作参考视频', sub:'MP4 / MOV' });
  spRenderSlot('ve', 'vid', 'veVidSlot', { target:'veVid', video:true, swatch:'#0EA5E9', badge:'视频', title:'待编辑原视频', sub:'MP4 / MOV' });
  spRenderSlot('ve', 'ref', 'veRefSlot', { target:'veRef', swatch:'#7C3AED', badge:'关键帧', title:'编辑后关键帧', sub:'可选' });
  spRenderSlot('ex', 'vid', 'exVidSlot', { target:'exVid', video:true, swatch:'#0EA5E9', badge:'视频', title:'前续视频片段', sub:'MP4 / MOV' });
  spRenderSlot('du', 'vid', 'duVidSlot', { target:'duVid', video:true, swatch:'#0EA5E9', badge:'视频', title:'待配音原视频', sub:'MP4 / MOV' });
  spRenderSlot('du', 'audio', 'duAudioSlot', { target:'duAudio', swatch:'#10B981', badge:'音频', title:'配音参考音频', sub:'可选 · 音频文件' });
  spRenderSlot('ff', 'media', 'ffMediaSlot', { target:'ffMedia', swatch:'#7C3AED', badge:'素材', title:'原视频 / 图片', sub:'要修复的画面' });
  spRenderSlot('ff', 'mask', 'ffMaskSlot', { target:'ffMask', swatch:'#F59E0B', badge:'遮罩', title:'修复遮罩', sub:'可选 · 黑白图' });
  spRenderExtra();
}
