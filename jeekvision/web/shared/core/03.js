async function loadStatus() {
  try {
    appStatus = await apiJson('/api/status');
    if (appStatus?.version && window.JVMeta) JVMeta.setVersion(appStatus.version);
    const telaVer = appStatus.env?.doctor?.tela_version || appStatus.config?.tela_version || '';
    const brandEngine = document.getElementById('brandEngine');
    if (brandEngine && telaVer) brandEngine.textContent = 'tela ' + telaVer;
    const savedUiMode = appStatus.config?.user_ui_mode;
    if (savedUiMode && !window._booted) mode = savedUiMode === 'pro' ? 'pro' : 'beginner';
    if (!window._booted) {
      mgrPrec = appStatus.env?.doctor?.recommended_precision || 'int4';
      const cfg0 = appStatus.config || {};
      const vp = document.getElementById('stVramPolicy');
      if (vp) vp.value = cfg0.vram_policy || 'auto';
      window._booted = true;
    }
    renderTopHardware();
    populateModelSelectors();
    if (typeof stPopulateVaeSelects === 'function') stPopulateVaeSelects();
    setSwapEngine(state.swap.engine || 'ref2va', { preserveMp: true, preserveCkpt: true, silent: true });
    setMode(mode, false);
    setTask(task);
    refreshOom();
    if (appStatus.task?.running) {
      showRunningTask(appStatus.task);
      if (typeof jvSyncRunWinBtns === 'function') jvSyncRunWinBtns(true);
      if (!sseSource) startTaskWatch(true);
    } else if (typeof jvSyncRunWinBtns === 'function') {
      jvSyncRunWinBtns(false);
    }
    if (!appStatus.config?.models_dir && !window._askedModels) {
      window._askedModels = true;
      openModal('modelsModal');
    }
    syncUpdateMetaFromStatus();
    if (typeof warnTwoPassEngineIfOld === 'function') warnTwoPassEngineIfOld();
    // 模型下载/删除后 loadStatus 拿到最新 catalog，刷新超分页放大器/VAE 状态与下拉，
    // 以及人物替换页的手动模型下拉（不依赖 jvSwDetectHardware 提前返回）。
    if (typeof renderUpscaleModelStatus === 'function') renderUpscaleModelStatus();
    if (typeof stFillLatentModels === 'function') stFillLatentModels();
    if (typeof jvSwFillManualSelects === 'function') jvSwFillManualSelects();
    if (document.getElementById('settingsModal')?.classList.contains('open') &&
        (document.getElementById('cfgVramCardInfo')?.textContent || '').includes('检测中') &&
        typeof refreshSettingsGpuAndVram === 'function') refreshSettingsGpuAndVram();
    window.dispatchEvent(new Event('jvStatusUpdated'));
  } catch (e) {
    toast('加载后端状态失败：' + e.message);
  }
}

async function loadRecipes() {
  try {
    const data = await apiJson('/api/recipes');
    recipes = data.recipes || [];
    renderRecipePills();
  } catch {}
}

/* ================= PROMPT REUSE (TEMP SESSION + SAVED LIBRARY) ================= */
async function loadPromptBank() {
  try {
    const data = await apiJson('/api/prompts');
    promptBank = { temp: data.temp || [], saved: data.saved || [] };
    renderPromptHistories();
  } catch {}
}

function getPromptTextByKind(kind) {
  if (kind === 'video') return (state.video.prompt || '').trim();
  if (kind === 'swap') return (state.swap.customPrompt || '').trim();
  return (state.image.prompt || '').trim();
}

function applyPromptEntry(kind, text) {
  if (kind === 'video') {
    syncVidField('prompt', text);
    if (typeof stSetPromptText === 'function') stSetPromptText(text);
  } else if (kind === 'swap') syncSwapField('customPrompt', text);
  else syncImgField('prompt', text);
  toast('已一键填入提示词');
}

/* ================= PROMPT UNDO / REDO ================= */
const promptHistory = { past: [], future: [], lastKind: '' };

function currentPrompt(kind) { return getPromptTextByKind(kind); }

function rememberPrompt(kind, before) {
  const text = before || '';
  if (promptHistory.lastKind !== kind) { promptHistory.past = []; promptHistory.future = []; promptHistory.lastKind = kind; }
  const last = promptHistory.past[promptHistory.past.length - 1];
  if (last && last.text === text) return;
  promptHistory.past.push({ kind, text });
  if (promptHistory.past.length > 30) promptHistory.past.shift();
  promptHistory.future = [];
  renderUndoButtons();
}

function renderUndoButtons() {
  const bar = document.getElementById('promptUndo');
  if (!bar) return;
  bar.classList.toggle('show', promptHistory.past.length > 0 || promptHistory.future.length > 0);
  document.getElementById('undoBtn').disabled = promptHistory.past.length === 0;
  document.getElementById('redoBtn').disabled = promptHistory.future.length === 0;
}

function undoPrompt() {
  const entry = promptHistory.past.pop();
  if (!entry) return;
  promptHistory.future.push({ kind: entry.kind, text: currentPrompt(entry.kind) });
  applyPromptEntry(entry.kind, entry.text);
  renderUndoButtons();
}

function redoPrompt() {
  const entry = promptHistory.future.pop();
  if (!entry) return;
  promptHistory.past.push({ kind: entry.kind, text: currentPrompt(entry.kind) });
  applyPromptEntry(entry.kind, entry.text);
  renderUndoButtons();
}

/* ===== 富文本提示词框撤销/重做（视频片段 + 公共各自独立） =====
   卡片化/去格式会重写 contenteditable 的 DOM，破坏浏览器原生撤销栈，
   因此按「纯文本快照」自建历史：每次输入合并为一条，恢复时重新卡片化。 */
const stRichHist = {
  shot:   { past: [], future: [], last: null },
  common: { past: [], future: [], last: null },
};
const ST_RICH_HIST_LIMIT = 60;
let _stRichHistTimer = null;
let _stRichApplying = false;

function stRichWhich(which) {
  return which === 'common' ? 'common' : 'shot';
}
function stRichText(which) {
  const el = stEditorEl(which);
  return el ? stPromptRichToText(el) : '';
}
function stRichUpdateButtons() {
  const which = stRichWhich(_stEditorWhich);
  const h = stRichHist[which];
  const u = document.getElementById('stRichUndoBtn'), r = document.getElementById('stRichRedoBtn');
  if (u) u.disabled = h.past.length === 0;
  if (r) r.disabled = h.future.length === 0;
}
// 记录一条快照：把「上次稳定文本」压 past，当前文本设为 last。
// 只在文本真的变化时才记，避免卡片化/去格式这种不改变纯文本的 DOM 重写产生重复历史项。
function stRichRecord(which, opts) {
  if (_stRichApplying) return;
  which = stRichWhich(which);
  const h = stRichHist[which];
  const text = stRichText(which);
  if (h.last === null) { h.last = text; stRichUpdateButtons(); return; }
  if (text === h.last) return;
  h.past.push(h.last);
  if (h.past.length > ST_RICH_HIST_LIMIT) h.past.shift();
  h.last = text;
  if (!opts || !opts.keepFuture) h.future = [];
  stRichUpdateButtons();
}
// 输入防抖：连续打字合并成一条，避免逐字产生历史项。
function stRichRecordDebounced(which) {
  clearTimeout(_stRichHistTimer);
  _stRichHistTimer = setTimeout(() => stRichRecord(which), 500);
}
// 外部整体替换（AI 填入 / 模板 / 一键填入）前先记一条，保证能一步撤回。
function stRichRecordImmediate(which) {
  clearTimeout(_stRichHistTimer);
  stRichRecord(which);
}
function stRichApply(which, text) {
  which = stRichWhich(which);
  _stRichApplying = true;
  try {
    if (which === 'common') stSetCommonPromptText(text);
    else stSetPromptText(text);
  } finally {
    _stRichApplying = false;
  }
  if (which === 'common') {
    try { localStorage.setItem(ST_COMMON_PROMPT_KEY, text); } catch (e) {}
    if (typeof wfPersistTemp === 'function') wfPersistTemp();
  }
  const h = stRichHist[which];
  h.last = text;
  stRichUpdateButtons();
}
function stRichUndo(which) {
  clearTimeout(_stRichHistTimer);
  which = which || _stEditorWhich; // 键盘传入目标框；按钮无参则用当前激活框
  which = stRichWhich(which);
  const h = stRichHist[which];
  // 防抖未落库的最新输入先补记，确保撤销的是「刚打完」而非上一段。
  if (stRichText(which) !== h.last) stRichRecord(which);
  if (!h.past.length) return;
  const text = h.past.pop();
  h.future.push(h.last);
  stRichApply(which, text);
}
function stRichRedo(which) {
  clearTimeout(_stRichHistTimer);
  which = which || _stEditorWhich;
  which = stRichWhich(which);
  const h = stRichHist[which];
  if (!h.future.length) return;
  const text = h.future.pop();
  h.past.push(h.last);
  stRichApply(which, text);
}
// 切换视频片段/加载工作台后重置视频片段历史（不同视频片段内容互不串台）。
function stRichReset(which) {
  which = stRichWhich(which);
  clearTimeout(_stRichHistTimer);
  const h = stRichHist[which];
  h.past = []; h.future = []; h.last = stRichText(which);
  stRichUpdateButtons();
}

// 强化替换后标记一次：首个 Ctrl+Z 走独立历史，之后交还浏览器原生撤销。
let _stUndoArmed = false;
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  const t = e.target;
  // 富文本提示词框：卡片化已破坏浏览器原生撤销栈，一律走自建历史。
  const richBox = t?.closest?.('#stPromptRich, #stCommonPrompt');
  if (richBox) {
    const which = richBox.id === 'stCommonPrompt' ? 'common' : 'shot';
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); stRichUndo(which); return; }
    if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); stRichRedo(which); return; }
  }
  const editing = /^(INPUT|TEXTAREA)$/.test((t?.tagName || '').toUpperCase()) || !!t?.isContentEditable;
  if (k === 'z' && !e.shiftKey) {
    if (_stUndoArmed || !editing) {
      e.preventDefault();
      _stUndoArmed = false;
      undoPrompt();
    }
    // 在普通输入框里且未标记：放行原生撤销，逐字回退手动输入。
  } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
    if (!editing) { e.preventDefault(); redoPrompt(); }
  }
});

async function captureDraftPrompt(kind, rawText, source = '') {
  const txt = String(rawText || '').trim();
  if (txt.length < 4 || lastDraftSent[kind] === txt) return;
  lastDraftSent[kind] = txt;
  try {
    const data = await apiJson('/api/prompts/temp', {
      method: 'POST',
      body: JSON.stringify({ kind, text: txt, source })
    });
    promptBank = { temp: data.temp || [], saved: data.saved || [] };
    renderPromptHistories();
  } catch {}
}

async function saveCurrentPrompt(kind, btn) {
  const txt = getPromptTextByKind(kind);
  if (!txt) return toast('请先输入提示词内容再保存');
  try {
    const data = await apiJson('/api/prompts/saved', {
      method: 'POST',
      body: JSON.stringify({ kind, text: txt })
    });
    promptBank = { temp: data.temp || [], saved: data.saved || [] };
    renderPromptHistories();
    const fold = btn?.closest?.('details.ph-fold');
    if (fold) fold.open = true;
    toast('已永久保存提示词（重启后仍保留）');
  } catch (err) { toast(err.message); }
}

async function savePromptFromTemp(id) {
  const item = (promptBank.temp || []).find(x => x.id === id);
  if (!item) return;
  try {
    const data = await apiJson('/api/prompts/saved', {
      method: 'POST',
      body: JSON.stringify({ kind: item.kind, text: item.text })
    });
    promptBank = { temp: data.temp || [], saved: data.saved || [] };
    renderPromptHistories();
    toast('已永久保存提示词（重启后仍保留）');
  } catch (err) { toast(err.message); }
}

async function deletePromptEntry(scope, id) {
  try {
    const url = scope === 'saved'
      ? '/api/prompts/saved/' + encodeURIComponent(id)
      : '/api/prompts/temp/' + encodeURIComponent(id);
    const data = await apiJson(url, { method: 'DELETE' });
    promptBank = { temp: data.temp || [], saved: data.saved || [] };
    renderPromptHistories();
    toast(scope === 'saved' ? '已删除已保存提示词' : '已移除临时记录');
  } catch (err) { toast(err.message); }
}

function fillPromptById(scope, id) {
  const list = scope === 'saved' ? (promptBank.saved || []) : (promptBank.temp || []);
  const item = list.find(x => x.id === id);
  if (item) applyPromptEntry(item.kind, item.text);
}

function renderPromptHistories() {
  document.querySelectorAll('details.ph-fold[data-prompt-kind]').forEach(fold => {
    const kind = fold.dataset.promptKind || 'video';
    const savedList = (promptBank.saved || []).filter(x => x.kind === kind);
    const savedSet = new Set(savedList.map(x => x.text));
    const tempList = (promptBank.temp || []).filter(x => x.kind === kind);
    const total = savedList.length + tempList.length;
    const cntEl = fold.querySelector('.ph-cnt');
    if (cntEl) {
      cntEl.textContent = total ? `（已保存 ${savedList.length} · 临时 ${tempList.length}）` : '（暂无记录）';
    }
    const body = fold.querySelector('.ph-body');
    if (!body) return;
    if (!total) {
      body.innerHTML = '<div class="ph-note">暂无提示词记录：写完或生成后会自动暂存（下次启动自动清空），点「+ 保存当前」可永久保留。</div>';
      return;
    }
    const rows = [
      '<div class="ph-note">未单独保存的临时记录在下次启动时自动清空；点击内容或「填入」可一键填充。</div>'
    ];
    savedList.forEach(item => {
      rows.push(`<div class="ph-row">
        <span class="ph-tag saved">已保存</span>
        <span class="ph-txt" data-i18n-skip title="${esc(item.text)}" data-scope="saved" data-id="${esc(item.id)}" onclick="fillPromptById(this.dataset.scope, this.dataset.id)">${esc(item.title || item.text)}</span>
        <div class="ph-ops">
          <button type="button" class="btn btn-sm btn-blue" data-scope="saved" data-id="${esc(item.id)}" onclick="fillPromptById(this.dataset.scope, this.dataset.id)">填入</button>
          <button type="button" class="btn btn-sm" title="删除" data-scope="saved" data-id="${esc(item.id)}" onclick="deletePromptEntry(this.dataset.scope, this.dataset.id)">×</button>
        </div>
      </div>`);
    });
    tempList.forEach(item => {
      const alreadySaved = savedSet.has(item.text);
      rows.push(`<div class="ph-row">
        <span class="ph-tag temp">临时</span>
        ${item.source === 'ai' ? '<span class="ph-tag" style="background:var(--blue-s);color:var(--blue);">AI</span>' : ''}
        <span class="ph-txt" data-i18n-skip title="${esc(item.text)}" data-scope="temp" data-id="${esc(item.id)}" onclick="fillPromptById(this.dataset.scope, this.dataset.id)">${esc(item.title || item.text)}</span>
        <div class="ph-ops">
          <button type="button" class="btn btn-sm btn-blue" data-scope="temp" data-id="${esc(item.id)}" onclick="fillPromptById(this.dataset.scope, this.dataset.id)">填入</button>
          ${alreadySaved ? '' : `<button type="button" class="btn btn-sm" data-id="${esc(item.id)}" onclick="savePromptFromTemp(this.dataset.id)">保存</button>`}
          <button type="button" class="btn btn-sm" title="移除临时记录" data-scope="temp" data-id="${esc(item.id)}" onclick="deletePromptEntry(this.dataset.scope, this.dataset.id)">×</button>
        </div>
      </div>`);
    });
    body.innerHTML = rows.join('');
  });
}

async function loadGallery() {
  try {
    const data = await apiJson('/api/gallery');
    galleryItems = data.items || [];
    renderGallery();
    if (typeof jvNbRenderHistory === 'function') jvNbRenderHistory();
  } catch {}
}

// 生成完成后统一重拉图库并刷新三处视图：最近作品横排、侧栏成品/历史、资产库瀑布流。
// 独立预览窗、主窗、监视窗各有自己的 galleryItems，必须各自刷新。
async function stRefreshGalleryAndAssets() {
  await loadGallery();
  stRenderSide();
  stRenderAssets();
}
// 只有「视频生成 / 生图」主创作页的作品可复用参数；人物替换及其他玩法一律不提供复用，
// 避免把玩法的专用参数灌回主工作流导致生成错误。
function jvCanReuseWork(it) {
  const meta = it?.meta || {};
  const dk = String(meta.kind || it?.kind || '').toLowerCase();
  if (dk !== 'video' && dk !== 'image') return false;
  const src = String(meta.source_task || '').toLowerCase();
  if (src && src !== dk) return false;
  if (meta.params && meta.params.swap_engine) return false;
  return true;
}
// 一个窗口生成完成后广播给同源其他窗口（storage 事件不会在写入窗口自身触发）。
function stBroadcastGalleryUpdate() {
  try { localStorage.setItem('jv_gallery_bump', String(Date.now()) + '_' + Math.random().toString(36).slice(2, 7)); } catch {}
}
// 模型清单变更后通知同源其他窗口（主窗/生成窗/监视窗）重扫模型下拉。
function stBroadcastModelsUpdate() {
  try { localStorage.setItem('jv_models_bump', String(Date.now()) + '_' + Math.random().toString(36).slice(2, 7)); } catch {}
}
window.addEventListener('storage', (e) => {
  if (e?.key === 'jv_gallery_bump') { stRefreshGalleryAndAssets(); }
  else if (e?.key === 'jv_models_bump') { loadStatus(); }
});

function renderTopHardware() {
  const doc = appStatus?.env?.doctor || {};
  const env = appStatus?.env || {};
  const models = appStatus?.models || {};
  const dot = document.getElementById('topDot');
  const txt = document.getElementById('topGpuTxt');
  const bT = document.getElementById('bMatchTitle');
  const bS = document.getElementById('bMatchSub');

  const vram = doc.vram_total_gb || 0;
  const gpu = doc.gpu_name || '未检测到 GPU';
  const cc = doc.gpu_cc || 0;
  const gpus = env.gpus || [];
  const activeDev = Number(env.active_gpu_device ?? doc.gpu_device ?? 0);
  const cudaVis = env.cuda_visible_devices || '';
  const gpuPrefix = gpus.length > 1 ? `GPU #${activeDev} · ` : '';
  const cudaTag = cudaVis ? ` · CVD=${cudaVis}` : '';
  const commitAvail = env.commit_avail_gb || 0;
  const telaVer = doc.tela_version ? ` · tela ${doc.tela_version}` : '';

  if (!doc.cc_supported) {
    if (dot) dot.className = 'dot err';
    if (txt) txt.textContent = `${gpuPrefix}${gpu} (sm_${cc})${cudaTag} · 架构不支持`;
    if (bT) bT.textContent = `${gpuPrefix}显卡架构暂不支持 (sm_${cc})`;
    if (bS) bS.textContent = '官方 Tela 需 RTX 30 / 40 / 50 系 (sm_86+)';
    return;
  }
  const envOk = env.cublas_ok && env.ffmpeg_ok && env.driver?.driver_ok !== false;
  const anyReady = models.ready_for_swap || models.ready_for_video || models.ready_for_image;

  if (!envOk) {
    if (dot) dot.className = 'dot warn';
    if (txt) txt.textContent = `${gpuPrefix}${gpu} (${vram}G)${telaVer}${cudaTag} · 需补齐运行库`;
  } else if (!anyReady) {
    if (dot) dot.className = 'dot warn';
    if (txt) txt.textContent = `${gpuPrefix}${gpu} (${vram}G)${telaVer}${cudaTag} · 待配置模型`;
  } else {
    if (dot) dot.className = 'dot';
    if (txt) txt.textContent = `${gpuPrefix}${gpu} (${vram}G)${telaVer}${cudaTag} · 提交 ${commitAvail}G`;
  }

  const precLabel = doc.is_blackwell ? '50系原生 NVFP4 / INT8' : (vram >= 20 ? 'INT4 高速 / INT8 满血' : 'INT4 轻量 / INT8 流式');
  if (bT) bT.textContent = anyReady
    ? `就绪 · ${gpuPrefix}${gpu} (${vram}G) · 推荐 ${precLabel}`
    : `尚未配置模型 · ${gpuPrefix}${gpu} (${vram}G)`;
  if (bS) bS.textContent = anyReady
    ? `已发现 ${models.available_dit?.length || 0} 个主模型 · ${models.available_loras?.length || 0} 个 LoRA · 剩余提交内存 ${commitAvail} GB`
    : '点击右侧「选 / 下模型」关联 ComfyUI 目录或一键下载组合';
}

function inferLoraFamilyJs(name) {
  const low = String(name || '').trim().toLowerCase();
  if (!low || low === 'none' || low === 'auto') return low || 'none';
  if (low.includes('codecopsd')) return 'codecopsd';
  if (low.includes('dwd') || low.includes('pi_h3')) return 'dwd';
  if (low.includes('fl2v_turbo_8step') || low.includes('lightx2v')) return 'lightx2v';
  if (low.includes('pika')) return low.includes('8step') ? 'pika_8step' : 'pika';
  return 'style';
}

function isDistillLoraJs(name) {
  const low = String(name || '').trim().toLowerCase();
  if (!low || low === 'none' || low === 'auto') return false;
  const fam = inferLoraFamilyJs(low);
  if (fam === 'lightx2v' || fam === 'pika' || fam === 'pika_8step') return true;
  if (['4step', '4_step', '8step', '8_step'].some(t => low.includes(t))) return true;
  // 裸 turbo 不算（Z-Image-Turbo 是风格 LoRA）；turbo 需与 H3 加速上下文同现。
  return low.includes('turbo') && ['h3', 'fl2v', 'ref2v', 'anyflow'].some(x => low.includes(x));
}

function inferCkptPrecisionJs(name) {
  const low = String(name || '').toLowerCase();
  if (low.includes('nvfp4')) return 'nvfp4';
  if (low.includes('int4') || low.includes('w4a4') || low.includes('w4a8')) return 'int4';
  if (low.includes('bf16')) return 'bf16';
  return 'int8';
}

function inferVideoTargetRoleJs() {
  const ckpt = document.getElementById('stCkpt')?.value || 'auto';
  if (ckpt && ckpt !== 'auto') {
    const low = ckpt.toLowerCase();
    if (low.includes('ref2v') || low.includes('singularity')) return 'ref2va';
    return 'fl2va';
  }
  const sub = state.video.submode || 'standard';
  const isPureT2v = sub === 'standard' && !state.video.singlePath && state.video.multiItems.length === 0;
  return (sub === 'fl2va' || isPureT2v) ? 'fl2va' : 'ref2va';
}

function loraPurposeJs(l) {
  if (!l) return '自定义 LoRA';
  if (l.purpose) return l.purpose;
  const low = String(l.filename || '').toLowerCase();
  if (low.includes('codecopsd')) return '参考 Token 提速';
  if (low.includes('dwd') || low.includes('pi_h3')) return '4 步免视频 VAE 解码';
  if (low.includes('anyflow')) return low.includes('ref2va') ? '人物替换 4 步加速' : '文生 4 步加速';
  if (low.includes('fl2v')) return low.includes('8step') ? '文生/首尾帧 8 步加速' : '文生/首尾帧 4 步加速';
  if (low.includes('ref2v')) return low.includes('4step') ? '参考生视频 4 步加速' : '参考生视频加速';
  if (low.includes('pika')) return l.role === 'fl2va' ? '文生 6 步加速' : '参考生视频 6 步加速';
  if (low.includes('turbo')) return (l.role === 'ref2va' ? '参考生视频' : '文生') + '加速 LoRA';
  if (l.role === 'fl2va') return '文生加速 LoRA';
  if (l.role === 'ref2va') return '参考生视频加速 LoRA';
  return '自定义 LoRA';
}

function loraOptionLabelJs(l, withSize = false) {
  const size = withSize && l.size_gb != null ? ` · ${l.size_gb}G` : '';
  // 用途标签在写入带 data-i18n-skip 的 option 前就地翻译；文件名本身保持原样，
  // 否则整段文本被冻结会导致英文态残留中文用途名。
  let purpose = loraPurposeJs(l);
  if (window.I18n?.text) purpose = I18n.text(purpose);
  return `${esc(l.filename)} (${esc(purpose)}${size})`;
}

function buildGroupedLoraHtml(loras, wantRole, allowAuto, isNativeImage = false) {
  // 视频相关页面：所有已安装 LoRA 一律可选，仅用分组提示匹配度，不隐藏或禁用任何一项。
  const clean = loras || [];
  let html = (allowAuto ? `<option value="auto">自动匹配推荐 LoRA</option>` : '') +
             `<option value="none">不使用 LoRA（原生去噪）</option>`;
  const good = [], bad = [];
  for (const l of clean) {
    const fam = inferLoraFamilyJs(l.filename);
    if (isNativeImage) {
      if (fam === 'style') good.push(l);
      else bad.push(l);
    } else if (!wantRole) {
      good.push(l);
    } else if (l.role === 'fl2va' || l.role === 'ref2va') {
      // 有明确路线的加速 LoRA：严格按当前底座分组，切换底座时实时换组。
      if (l.role === wantRole) good.push(l); else bad.push(l);
    } else if (l.role === 'any' || fam === 'style') {
      // 无明确路线（自定义/风格 LoRA）：兜底留在匹配组，不误伤用户自建素材。
      good.push(l);
    } else {
      bad.push(l);
    }
  }
  if (good.length) {
    html += `<optgroup label="${I18n.t('ui.lora.match')}">` +
      good.map(l => `<option value="${esc(l.filename)}" data-i18n-skip title="${esc(l.desc || (window.I18n?.text ? I18n.text(loraPurposeJs(l)) : loraPurposeJs(l)))}">${loraOptionLabelJs(l, true)}</option>`).join('') +
      `</optgroup>`;
  }
  if (bad.length) {
    // 跨线 LoRA 仍可选，只按分组文案提醒；实际能否混用由后端 conflict 给出警告，不在这里硬性禁用。
    const grpLbl = isNativeImage ? I18n.t('ui.lora.notForImage') : I18n.t('ui.lora.other');
    html += `<optgroup label="${esc(grpLbl)}">` +
      bad.map(l => `<option value="${esc(l.filename)}" data-i18n-skip title="${esc(l.desc || (window.I18n?.text ? I18n.text(loraPurposeJs(l)) : loraPurposeJs(l)))}">${loraOptionLabelJs(l, true)}</option>`).join('') +
      `</optgroup>`;
  }
  return html;
}

