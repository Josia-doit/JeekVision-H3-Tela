function rmMgrRender(items) {
  const box = document.getElementById('rmMgrList');
  if (!box) return;
  if (!items.length) {
    box.innerHTML = `<div class="sub" style="padding:18px 4px;text-align:center;">${esc(RMT('还没有 RefMod，先去制作一个。'))}</div>`;
    return;
  }
  box.innerHTML = items.map(it => `
    <div class="rm-mgr-item" data-name="${esc(it.name)}" onclick="rmMgrRename('${esc(it.name)}')" title="${esc(RMT('点击重命名'))}">
      <div class="rm-mgr-thumb">${rmMgrThumbHtml(it)}</div>
      <div class="rm-mgr-meta">
        <span class="rm-mgr-name">${esc(it.name)}</span>
        <span class="rm-mgr-sub">${esc(String(it.size_kb ?? ''))} KB · ${esc(it.mtime || '')}</span>
      </div>
      <button type="button" class="rm-mgr-del" onclick="event.stopPropagation();rmMgrDelete('${esc(it.name)}')" title="${esc(RMT('删除'))} ${esc(it.name)}" aria-label="${esc(RMT('删除'))}">${RM_TRASH_ICON}</button>
    </div>`).join('');
}
async function openRefmodManager() {
  openModal('refmodMgrModal');
  const box = document.getElementById('rmMgrList');
  if (box) box.innerHTML = `<div class="sub" style="padding:18px 4px;text-align:center;">${esc(RMT('加载中…'))}</div>`;
  try {
    const res = await apiJson('/api/refmods');
    const items = res.items || [];
    window._refmodItems = items;
    rmMgrRender(items);
  } catch (e) {
    if (box) box.innerHTML = `<div class="sub" style="padding:18px 4px;text-align:center;">${esc(RMT('加载失败：'))}${esc(e.message || '')}</div>`;
  }
}
async function rmMgrRename(oldName) {
  const nn = await jvPrompt(RMT('重命名 RefMod'),
    RMT('为「') + oldName + RMT('」输入新名称（英文/数字/下划线/减号）。主界面里已选中它的行也会同步更新。'),
    oldName, RMT('重命名'));
  if (!nn || nn === oldName) return;
  try {
    const res = await apiJson('/api/refmods/rename', { method: 'POST', body: JSON.stringify({ old_name: oldName, new_name: nn }) });
    // 同步主界面行里选中的名称
    (stRefmodRowsState || []).forEach(r => { if (r.name === oldName) r.name = res.name; });
    toast(RMT('已重命名：') + oldName + ' → ' + res.name);
    await openRefmodManager();
    await loadRefmods();
  } catch (e) { toast(e.message); }
}
async function rmMgrDelete(name) {
  const ok = await jvConfirm(RMT('删除 RefMod'),
    RMT('确定删除「') + name + RMT('」吗？对应的 .safetensors 文件与缩略图都会一并永久删除，不可恢复。'),
    RMT('删除'), RMT('取消'));
  if (!ok) return;
  try {
    await apiJson('/api/refmods/delete', { method: 'POST', body: JSON.stringify({ name }) });
    (stRefmodRowsState || []).forEach(r => { if (r.name === name) r.name = ''; });
    toast(RMT('已删除：') + name);
    await openRefmodManager();
    await loadRefmods();
  } catch (e) { toast(e.message); }
}

function stRenderRefmodRows() {
  const box = document.getElementById('stRefmodList');
  if (!box) return;
  const items = window._refmodItems || [];
  // 保证至少一行；选中项若已不存在则清空
  if (!stRefmodRowsState.length) stRefmodRowsState = [{ name: '', strength: 1.0 }];
  stRefmodRowsState.forEach(r => { if (r.name && !items.some(x => x.name === r.name)) r.name = ''; });
  box.innerHTML = stRefmodRowsState.map((r, i) => {
    const item = items.find(x => x.name === r.name);
    const thumb = item?.thumb
      ? `<img src="${esc(item.thumb)}" alt="" />`
      : RM_IMG_ICON;
    const opts = '<option value="">不使用 RefMod</option>' + items.map(x =>
      `<option value="${esc(x.name)}" data-i18n-skip${x.name === r.name ? ' selected' : ''}>${esc(x.name)} · ${x.size_kb} KB</option>`).join('');
    const meta = stRefmodMetaText(item);
    return `<div class="st-refmod-row" data-row="${i}">
      <div class="st-refmod-thumb${item?.thumb ? ' has-img' : ''}" id="stRefmodThumb${i}" data-tip="悬停查看大图"
           ${item?.thumb ? `onmouseenter="stRefmodBigShow(event,'${esc(item.thumb)}')" onmouseleave="stRefmodBigHide()"` : ''}>${thumb}</div>
      <div class="st-refmod-main">
        <div class="st-refmod-line1">
          <select class="st-select" id="stRefmod${i}" onchange="stOnRefmod()" title="选一个已制作的 RefMod；多个角色各选一行">${opts}</select>
          <span class="st-refmod-strength" title="参考强度 0~1，默认 1.0 最强；往下调可减弱参考影响">强度 <input class="st-input mono" type="number" id="stRefmodStr${i}" value="${Number(r.strength).toFixed(1)}" step="0.1" min="0" max="1" title="参考强度 0~1，默认 1.0；步进 0.1" oninput="stOnRefmod()" ${r.name ? '' : 'disabled style="opacity:.4;"'} /></span>
          ${stRefmodRowsState.length > 1 ? `<button type="button" class="st-refmod-rm" onclick="stRemoveRefmodRow(${i})" title="移除此 RefMod">×</button>` : ''}
        </div>
        <div class="st-refmod-meta" id="stRefmodMeta${i}" title="${esc(meta)}">${esc(meta)}</div>
      </div>
    </div>`;
  }).join('');
}
function stAddRefmodRow() {
  if (stRefmodRowsState.length >= 4) return toast('最多同时 4 个 RefMod');
  stRefmodRowsState.push({ name: '', strength: 1.0 });
  stRenderRefmodRows();
}
function stRemoveRefmodRow(i) {
  stRefmodRowsState.splice(i, 1);
  stRenderRefmodRows();
  schedulePreview();
}
function stRefmodBigShow(e, src) {
  stRefmodBigHide();
  const big = document.createElement('div');
  big.id = 'stRefmodThumbBig'; big.className = 'st-refmod-thumb-big';
  big.innerHTML = `<img src="${esc(src)}" alt="" />`;
  document.body.appendChild(big);
  const r = e.currentTarget.getBoundingClientRect();
  const w = 300, h = 300;
  let left = r.right + 10, top = r.top;
  if (left + w > window.innerWidth - 8) left = r.left - w - 10;
  if (left < 8) left = 8;
  if (top + h > window.innerHeight - 8) top = window.innerHeight - h - 8;
  big.style.left = left + 'px'; big.style.top = Math.max(8, top) + 'px';
}
function stRefmodBigHide() { document.getElementById('stRefmodThumbBig')?.remove(); }

function stOnRefmod() {
  stRefmodRowsState.forEach((r, i) => {
    const sel = document.getElementById('stRefmod' + i);
    const strEl = document.getElementById('stRefmodStr' + i);
    if (sel) r.name = sel.value || '';
    if (strEl) {
      r.strength = Math.max(0, Math.min(1, numOr(strEl.value, 1.0)));
      strEl.disabled = !r.name; strEl.style.opacity = r.name ? '1' : '0.4';
    }
  });
  // 缩略图/图标随下拉即时切换（无图时显示素材库同款图像图标）
  stRefmodRowsState.forEach((r, i) => {
    const thumb = document.getElementById('stRefmodThumb' + i);
    if (!thumb) return;
    const item = (window._refmodItems || []).find(x => x.name === r.name);
    thumb.classList.toggle('has-img', !!item?.thumb);
    thumb.innerHTML = item?.thumb
      ? `<img src="${esc(item.thumb)}" alt="" />`
      : RM_IMG_ICON;
    thumb.onmouseenter = item?.thumb ? (e => stRefmodBigShow(e, item.thumb)) : null;
    thumb.onmouseleave = item?.thumb ? (() => stRefmodBigHide()) : null;
    const metaEl = document.getElementById('stRefmodMeta' + i);
    if (metaEl) {
      const meta = stRefmodMetaText(item);
      metaEl.textContent = meta; metaEl.title = meta;
    }
  });
  schedulePreview();
}

function renderModelManager() {
  loadModelDirs();
  // 每次进入模型管理页扫描本地缓存；发现可续传的残留则询问是否继续下载。
  mgrScanCache({ toast: false, prompt: true });
  loadMgrScan().then(() => {
    renderCatalogList();
    const logBox = document.getElementById('mgrDlLog');
    if (logBox && !logBox.textContent.trim()) {
      const cat = mgrScan?.catalog || [];
      const installed = cat.filter(c => c.installed).length;
      logBox.textContent = `[就绪] 已识别 ${cat.length} 个支持模型，已安装 ${installed} 个\n[就绪] 服务已就绪，下载与压缩任务进度在此查看\n`;
      mgrSyncJumpBtn();
    }
  });
  renderDriveQuick();
  renderJumpCaps();
  if (!mgrLogWheelBound) {
    const logBox = document.getElementById('mgrDlLog');
    logBox?.addEventListener('wheel', e => {
      // Scrolling up detaches follow; scrolling back down to the newest line
      // reattaches it. Programmatic scroll from mgrLog() never sets this flag.
      if (e.deltaY < 0) mgrAutoScroll = false;
      else mgrLogWheelDown = true;
      setTimeout(mgrSyncJumpBtn, 0);
    }, { passive: true });
    logBox?.addEventListener('scroll', () => {
      const atBottom = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 4;
      if (atBottom && mgrLogWheelDown) mgrAutoScroll = true;
      if (!atBottom) mgrAutoScroll = false;
      mgrLogWheelDown = false;
      mgrSyncJumpBtn();
    }, { passive: true });
    mgrLogWheelBound = true;
  }
  const doc = appStatus?.env?.doctor || {};
  const int8s = (mgrScan?.available_dit || appStatus?.models?.available_dit || []).filter(d => d.precision === 'int8' || d.precision === 'bf16');
  const qSel = document.getElementById('quantSrcSel');
  if (qSel) qSel.innerHTML = int8s.length
    ? int8s.map(d => `<option value="${esc(d.filename)}" data-i18n-skip>${esc(d.filename)} (${d.size_gb}G)</option>`).join('')
    : '<option value="">未检测到本地 INT8/BF16 源模型</option>';
  const qFmt = document.getElementById('quantFmtSel');
  if (qFmt) qFmt.value = doc.is_blackwell ? 'nvfp4' : 'int4';
}

async function fixAllEnv() {
  try {
    await apiJson('/api/fix-all-env', { method: 'POST' });
    closeModal('modelsModal');
    startTaskWatch();
  } catch (err) { toast(err.message); }
}

async function runLocalQuantize() {
  const src = document.getElementById('quantSrcSel').value;
  const fmt = document.getElementById('quantFmtSel').value;
  if (!src) return toast('请先下载一个 INT8 原版主模型');
  try {
    const res = await apiJson('/api/quantize', { method: 'POST', body: JSON.stringify({ src_checkpoint: src, format: fmt }) });
    closeModal('modelsModal');
    startTaskWatch();
    toast('已开始压缩：' + res.dst_filename);
  } catch (err) { toast(err.message); }
}

/* ================= SETTINGS MODAL ================= */
let cfgVramBudgetMode = 'off';
let cfgVramAutoMode = 'recommended'; // 记住上次非关闭/非自定义的自动档，便于来回切换。
const CFG_VRAM_MODES = ['off', 'recommended', 'custom'];
const CFG_RAM_MODES = ['off', 'auto', 'custom'];
let cfgRamBudgetMode = 'off';

function cfgModeIndex(modeId, modes) {
  const el = document.getElementById(modeId);
  const idx = Number(el?.value ?? 0);
  return Number.isInteger(idx) && idx >= 0 && idx < modes.length ? idx : 0;
}

function cfgBudgetScale(modeId, scaleId, idx) {
  const el = document.getElementById(modeId);
  if (el) el.value = String(idx);
  document.querySelectorAll(`#${scaleId} span`).forEach((span, i) => {
    span.dataset.active = i === idx ? '1' : '0';
  });
}

// 数值滑块下方刻度：最小值在开头、最大值在最右、自动档推荐值按相对位置高亮标出。
function cfgRenderTicks(ticksId, min, max, autoVal, autoLabel) {
  const el = document.getElementById(ticksId);
  if (!el) return;
  const lo = Number(min), hi = Number(max);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) { el.innerHTML = ''; return; }
  const fmt = v => Number.isInteger(Number(v)) ? String(Number(v)) : String(Math.round(Number(v) * 10) / 10);
  const pct = Math.max(0, Math.min(100, (Number(autoVal) - lo) / (hi - lo) * 100));
  const label = autoLabel || I18n.t('cfg.budget.tickAuto');
  el.innerHTML = `<span data-anchor="start">${fmt(lo)} GB</span>`
    + `<span data-auto="1" style="left:${pct.toFixed(1)}%">${label} ${fmt(autoVal)} GB</span>`
    + `<span data-anchor="end">${fmt(hi)} GB</span>`;
}
function cfgVramAutoSuggested() {
  const vp = appStatus?.env?.vram_presets || {};
  const { min, max } = cfgVramRange();
  const mode = ['low', 'recommended', 'high'].includes(cfgVramAutoMode) ? cfgVramAutoMode : 'recommended';
  const val = cfgVramClamp(vp[`${mode}_gb`] || vp.recommended_gb || min, min, max);
  const tag = mode === 'low' ? I18n.t('cfg.budget.tickSafe')
    : mode === 'high' ? I18n.t('cfg.budget.tickFast')
    : I18n.t('cfg.budget.tickAuto');
  return { val, tag };
}
function cfgRamAutoSuggested() {
  const rr = cfgRamRange();
  const ramGb = Number(appStatus?.env?.doctor?.ram_total_gb || 0);
  const val = cfgRamClamp(Math.min(rr.max, Math.max(rr.min, Math.round(ramGb * 0.7) || rr.min)), rr.min, rr.max);
  return { val, tag: I18n.t('cfg.budget.tickAuto') };
}

// 三档：0=不设置（不注入预算）、1=自动（按硬件/引擎判断）、2=自定义（手动 GB）。
function cfgVramModeIndex() { return cfgModeIndex('cfgVramMode', CFG_VRAM_MODES); }

function syncCfgVramManualUi() {
  const idx = cfgVramModeIndex();
  cfgBudgetScale('cfgVramMode', 'cfgVramModeScale', idx);
  const enabled = idx === 2;
  const manual = document.getElementById('cfgVramManual');
  if (manual) manual.classList.toggle('disabled', !enabled);
  ['cfgVramSlider', 'cfgVramCustomGb'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = !enabled;
  });
}

function onCfgVramModeChange() {
  const idx = cfgVramModeIndex();
  if (idx === 0) {
    cfgVramAutoMode = ['off', 'custom'].includes(cfgVramBudgetMode) ? 'recommended' : cfgVramBudgetMode;
    cfgVramBudgetMode = 'off';
  } else if (idx === 1) {
    cfgVramBudgetMode = cfgVramAutoMode || 'recommended';
  } else {
    cfgVramAutoMode = ['off', 'custom'].includes(cfgVramBudgetMode) ? 'recommended' : cfgVramBudgetMode;
    cfgVramBudgetMode = 'custom';
  }
  // 非自定义档：即使滑块灰化，也把位置移到「自动」推荐值，让用户一眼看到自动会落在哪。
  if (idx !== 2) {
    const { val } = cfgVramAutoSuggested();
    const slider = document.getElementById('cfgVramSlider');
    const num = document.getElementById('cfgVramCustomGb');
    if (slider) slider.value = String(val);
    if (num) num.value = String(val);
  }
  const { min, max } = cfgVramRange();
  const sug = cfgVramAutoSuggested();
  cfgRenderTicks('cfgVramTicks', min, max, sug.val, sug.tag);
  syncCfgVramManualUi();
  scheduleSettingsPersist();
}

function cfgVramSetCustomMode() {
  cfgVramAutoMode = ['off', 'custom'].includes(cfgVramBudgetMode) ? 'recommended' : cfgVramBudgetMode;
  cfgVramBudgetMode = 'custom';
  cfgBudgetScale('cfgVramMode', 'cfgVramModeScale', 2);
  syncCfgVramManualUi();
}

function cfgVramClamp(v, minG, maxG) {
  const min = Number(minG) || 4;
  const max = Number(maxG) || 30.5;
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.round(n * 10) / 10));
}

function cfgVramRange() {
  const vp = appStatus?.env?.vram_presets || {};
  return { min: Number(vp.min_custom_gb) || 4.0, max: Number(vp.max_custom_gb) || 30.5 };
}

function onCfgVramSliderInput() {
  const slider = document.getElementById('cfgVramSlider');
  const num = document.getElementById('cfgVramCustomGb');
  if (!slider || !num) return;
  const v = cfgVramClamp(slider.value, slider.min, slider.max);
  if (num.value !== String(v)) num.value = String(v);
  cfgVramSetCustomMode();
  scheduleSettingsPersist();
}

function onCfgVramNumberInput() {
  const slider = document.getElementById('cfgVramSlider');
  const num = document.getElementById('cfgVramCustomGb');
  if (!slider || !num || num.value === '') return;
  const { min, max } = cfgVramRange();
  const raw = Number(num.value);
  const v = cfgVramClamp(num.value, min, max);
  slider.value = String(v);
  if (Number.isFinite(raw) && raw >= min && raw <= max) num.value = String(v);
  cfgVramSetCustomMode();
  scheduleSettingsPersist();
}

function onCfgVramNumberCommit() {
  const num = document.getElementById('cfgVramCustomGb');
  const slider = document.getElementById('cfgVramSlider');
  if (!num || !slider) return;
  const { min, max } = cfgVramRange();
  const v = cfgVramClamp(num.value, min, max);
  num.value = String(v);
  slider.value = String(v);
  cfgVramSetCustomMode();
  scheduleSettingsPersist();
}

/* 主机内存预算：不设置 / 自动 / 自定义三档，下发引擎 --ram-budget。 */
function cfgRamModeIndex() { return cfgModeIndex('cfgRamMode', CFG_RAM_MODES); }

function syncCfgRamManualUi() {
  const idx = cfgRamModeIndex();
  cfgBudgetScale('cfgRamMode', 'cfgRamModeScale', idx);
  const enabled = idx === 2;
  const manual = document.getElementById('cfgRamManual');
  if (manual) manual.classList.toggle('disabled', !enabled);
  ['cfgRamSlider', 'cfgRamCustomGb'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = !enabled;
  });
}

function onCfgRamModeChange() {
  const idx = cfgRamModeIndex();
  cfgRamBudgetMode = CFG_RAM_MODES[idx] || 'off';
  const sug = cfgRamAutoSuggested();
  if (idx !== 2) {
    const s = document.getElementById('cfgRamSlider'), n = document.getElementById('cfgRamCustomGb');
    if (s) s.value = String(sug.val);
    if (n) n.value = String(sug.val);
  }
  const rr = cfgRamRange();
  cfgRenderTicks('cfgRamTicks', rr.min, rr.max, sug.val, sug.tag);
  syncCfgRamManualUi();
  scheduleSettingsPersist();
}

function cfgRamSetCustomMode() {
  cfgRamBudgetMode = 'custom';
  cfgBudgetScale('cfgRamMode', 'cfgRamModeScale', 2);
  syncCfgRamManualUi();
}

function cfgRamRange() {
  const total = Number(appStatus?.env?.doctor?.ram_total_gb || 0);
  const max = total > 0 ? Math.max(8, Math.min(1024, Math.floor(total * 0.9))) : 64;
  return { min: 4, max };
}

function cfgRamClamp(v, minG, maxG) {
  const n = Number(v);
  if (!Number.isFinite(n)) return minG;
  return Math.min(maxG, Math.max(minG, Math.round(n)));
}

function onCfgRamSliderInput() {
  const s = document.getElementById('cfgRamSlider'), n = document.getElementById('cfgRamCustomGb');
  if (!s || !n) return;
  const v = cfgRamClamp(s.value, Number(s.min), Number(s.max));
  if (n.value !== String(v)) n.value = String(v);
  cfgRamSetCustomMode();
  scheduleSettingsPersist();
}

function onCfgRamNumberInput() {
  const s = document.getElementById('cfgRamSlider'), n = document.getElementById('cfgRamCustomGb');
  if (!s || !n || n.value === '') return;
  const { min, max } = cfgRamRange();
  const v = cfgRamClamp(n.value, min, max);
  s.value = String(v);
  if (Number(n.value) >= min && Number(n.value) <= max) n.value = String(v);
  cfgRamSetCustomMode();
  scheduleSettingsPersist();
}

function onCfgRamNumberCommit() {
  const s = document.getElementById('cfgRamSlider'), n = document.getElementById('cfgRamCustomGb');
  if (!s || !n) return;
  const { min, max } = cfgRamRange();
  const v = cfgRamClamp(n.value, min, max);
  n.value = String(v); s.value = String(v);
  cfgRamSetCustomMode();
  scheduleSettingsPersist();
}

function onCfgEngineModeChange() {
  const sel = document.getElementById('cfgEngineMode');
  const note = document.getElementById('cfgEngineModeNote');
  if (!note) return;
  const isEn = typeof I18n !== 'undefined' && I18n.language === 'en';
  const serve = (sel?.value || 'render') === 'serve';
  note.textContent = serve
    ? (isEn
      ? 'Persistent Serve is ON: the next job starts the background service and reuses loaded models; switching back to One-shot Render stops it immediately.'
      : '常驻服务已开启：下次生成会启动后台服务并复用已加载模型；切回「单次渲染」会立即关闭该服务。')
    : (isEn
      ? 'One-shot Render: each job runs in its own process and releases VRAM/RAM when finished.'
      : '当前为单次渲染：每次生成独立进程，用完释放显存与内存。');
}

function refreshSettingsGpuAndVram() {
  const c = appStatus?.config || {};
  const env = appStatus?.env || {};
  const vp = env.vram_presets || {};
  const doc = env.doctor || {};
  const gpus = env.gpus || [];
  const activeDev = Number(env.active_gpu_device ?? doc.gpu_device ?? 0);
  const cudaVis = env.cuda_visible_devices || '';

  renderGpuOptions(document.getElementById('cfgGpuSel'), gpus, activeDev);
  const engSel = document.getElementById('cfgEngineMode');
  if (engSel) engSel.value = c.engine_mode === 'serve' ? 'serve' : 'render';
  onCfgEngineModeChange();
  const visEl = document.getElementById('cfgCudaVisNote');
  if (visEl) {
    visEl.textContent = cudaVis
      ? `CUDA_VISIBLE_DEVICES=${cudaVis}`
      : (gpus.length > 1 ? I18n.t('cfg.gpu.count', { n: gpus.length }) : '');
  }

  // 显存预算：不设置 / 自动 / 自定义。
  const totalGb = vp.vram_total_gb || doc.vram_total_gb || 0;
  const infoEl = document.getElementById('cfgVramCardInfo');
  if (infoEl) {
    const devPrefix = gpus.length > 1 ? `GPU #${activeDev} · ` : '';
    infoEl.textContent = totalGb > 0
      ? `${devPrefix}${doc.gpu_name || 'GPU'} · ${totalGb}G`
      : I18n.t('cfg.vram.noGpu');
  }
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  const hintsEl = document.getElementById('cfgVramRecHints');
  if (hintsEl) {
    hintsEl.textContent = totalGb > 0
      ? I18n.t('cfg.vram.recHints', { low: vp.low_gb || '—', rec: vp.recommended_gb || '—', high: vp.high_gb || '—' })
      : '';
  }
  const minG = vp.min_custom_gb || 4.0;
  const maxG = vp.max_custom_gb || 30.5;
  setTxt('cfgVramCustomRange', I18n.t('cfg.budget.range', { min: minG, max: maxG }));
  const vramMode = ['off', 'low', 'recommended', 'high', 'custom'].includes(c.vram_budget_mode)
    ? c.vram_budget_mode : 'off';
  const autoGb = vramMode === 'low' ? vp.low_gb : vramMode === 'high' ? vp.high_gb : (vp.recommended_gb || minG);
  const curGb = vramMode === 'custom'
    ? (Number(c.vram_budget_custom_gb || 0) >= minG
        ? cfgVramClamp(c.vram_budget_custom_gb, minG, maxG)
        : cfgVramClamp(autoGb, minG, maxG))
    : cfgVramClamp(autoGb, minG, maxG);
  const slider = document.getElementById('cfgVramSlider');
  const cusInp = document.getElementById('cfgVramCustomGb');
  [slider, cusInp].forEach(el => {
    if (!el) return;
    el.min = String(minG); el.max = String(maxG); el.value = String(curGb);
  });
  cfgVramBudgetMode = vramMode;
  cfgVramAutoMode = ['off', 'custom'].includes(vramMode) ? 'recommended' : vramMode;
  cfgBudgetScale('cfgVramMode', 'cfgVramModeScale', vramMode === 'off' ? 0 : vramMode === 'custom' ? 2 : 1);
  const vramSug = cfgVramAutoSuggested();
  cfgRenderTicks('cfgVramTicks', minG, maxG, vramSug.val, vramSug.tag);
  syncCfgVramManualUi();

  // 主机内存预算：默认不设置，物理内存只读展示，手动范围按检测值计算。
  const ramGb = Number(env.doctor?.ram_total_gb || 0);
  const ramInfo = document.getElementById('cfgRamHostInfo');
  if (ramInfo) ramInfo.textContent = ramGb > 0 ? I18n.t('cfg.ram.hostInfo', { ramGb }) : I18n.t('cfg.ram.noRam');
  const rr = cfgRamRange();
  setTxt('cfgRamCustomRange', I18n.t('cfg.budget.range', { min: rr.min, max: rr.max }));
  const ramSlider = document.getElementById('cfgRamSlider');
  const ramNum = document.getElementById('cfgRamCustomGb');
  cfgRamBudgetMode = ['off', 'auto', 'custom'].includes(c.ram_budget_mode)
    ? c.ram_budget_mode
    : (c.ram_budget_auto === true ? 'auto' : c.ram_budget_auto === false ? 'custom' : 'off');
  const ramRec = cfgRamClamp(Math.min(rr.max, Math.max(rr.min, Math.round(ramGb * 0.7) || rr.min)), rr.min, rr.max);
  const curRam = cfgRamBudgetMode === 'custom'
    ? (Number(c.ram_budget_custom_gb || 0) >= rr.min
        ? cfgRamClamp(c.ram_budget_custom_gb, rr.min, rr.max)
        : ramRec)
    : ramRec;
  [ramSlider, ramNum].forEach(el => {
    if (!el) return;
    el.min = String(rr.min); el.max = String(rr.max); el.value = String(curRam);
  });
  cfgBudgetScale('cfgRamMode', 'cfgRamModeScale', Math.max(0, CFG_RAM_MODES.indexOf(cfgRamBudgetMode)));
  cfgRenderTicks('cfgRamTicks', rr.min, rr.max, ramRec, cfgRamAutoSuggested().tag);
  syncCfgRamManualUi();

  // 内存溢出目录：全局持久化配置，留空交给引擎默认。
  const spillEl = document.getElementById('cfgSpillDir');
  if (spillEl) spillEl.value = c.spill_dir || '';
}

function fillSettingsModal() {
  const c = appStatus?.config || {};
  refreshSettingsGpuAndVram();
  renderSpillQuick();
  // 视频播放偏好与资产库默认音量（localStorage 持久化）
  const pbSel = document.getElementById('cfgPlaybackMode');
  if (pbSel) pbSel.value = localStorage.getItem('jvPlaybackPref') || 'loop-sound';
  const avSlider = document.getElementById('cfgAssetVolume');
  if (avSlider) {
    const pct = Math.round(jvAssetVolumePref() * 100);
    avSlider.value = String(pct);
    const lab = document.getElementById('cfgAssetVolumeVal');
    if (lab) lab.textContent = pct + '%';
  }
  const autoUpdEl = document.getElementById('cfgAutoCheckUpdate');
  if (autoUpdEl) autoUpdEl.checked = c.auto_check_update !== false;
}

// 更新弹窗 → 下载「本程序适配版本」的引擎：关设置、进环境管理、展开面板、切到当前显卡该用的标签。
// 版本永远跟随本程序适配版（BEST_TELA_VERSION），不跟 GitHub 最新版，避免老程序适配新引擎失配。
async function gotoEngineDownload() {
  closeModal('settingsModal');
  openEnvWizard(true);
  const dl = document.getElementById('envEngineDownloads');
  if (dl) dl.classList.remove('hidden');
  // 20 系显卡用 sm75，其余按驱动选 cu134/cu12；拿不到硬件信息时默认 cu134。
  let variant = 'cu134';
  try {
    const s = await apiJson('/api/env/engine/capabilities');
    if (s && s.sm75) variant = 'sm75';
    else if (s && s.profile && s.profile.cuda_major && Number(s.profile.cuda_major) < 13) variant = 'cu12';
  } catch (_) {}
  envSwitchCudaTab(variant);
  toast(EV('已定位到环境管理的引擎下载区，版本为本程序适配版', 'Opened engine download; version is pinned to this app’s compatible build'));
}

function stApplyVramPolicy(policy) {
  const spark = document.getElementById('stSpark');
  const hint = document.getElementById('stVramPolicyHint');
  const map = {
    auto:      { s: 'auto', t: '自动：按显卡容积算安全线；Spark 跟随模型与引擎默认（20 系无硬件支持时引擎会自动回退）。' },
    speed:     { s: 'on', t: '极速：Spark 稀疏加速 + 低安全线；20 系显卡可能不支持，建议改用画质优先。' },
    quality:   { s: 'off', t: '画质：关闭 Spark 走 Dense 注意力，大显存可用 FP16 VAE；20 系显卡推荐。' },
    low_vram:  { s: 'on', t: '低显存：强制最低预算 + Spark；小显存跑大模型时使用。' },
  };
  const cfg = map[policy];
  if (cfg) {
    if (spark) spark.value = cfg.s;
  }
  if (hint) hint.textContent = cfg ? cfg.t : '自定义：按你手动选择的开关执行，策略显示为「自定义」。';
  stPersistVramSettings();
}

/* 参考图尺寸：数值框 + 突破2MP/允许放大两开关。数值按 MP 传给后端 ref_size。
   默认 1.0MP、范围 0.2~2.0；勾选「突破2MP」后放宽到 0.2~8.0。 */
function stRefSizeMax(sizeId, uncapId) {
  return document.getElementById(uncapId)?.checked ? 8 : 2;
}
