function spStart(pane) {
  if (pane === 'rm' || pane === 've') {
    // 动作迁移 / 视频编辑：把新页表单灌回人物替换状态，走 viggle 生成链路。
    const isEdit = pane === 've';
    const d = state.sp[pane];
    const needVid = isEdit ? d.vidPath : d.vidPath;
    if (!needVid) return toast(isEdit ? '请先上传待编辑原视频' : '请先上传动作参考视频');
    if (!isEdit && !d.rolePath) return toast('请先上传角色参考图');
    if (isEdit && !String(d.prompt || '').trim()) return toast('请输入视频编辑指令');
    state.swap.engine = isEdit ? 'viggle_edit' : 'viggle_swap';
    state.swap.pane = isEdit ? 'swap' : 'remake';
    if (!isEdit) { state.swap.rolePath = d.rolePath; state.swap.roleUrl = d.roleUrl; state.swap.roleName = d.roleName; }
    state.swap.vidPath = d.vidPath; state.swap.vidUrl = d.vidUrl; state.swap.vidName = d.vidName;
    state.swap.customPrompt = String(d.prompt || '');
    state.swap.aspect = d.aspect || 'auto'; state.swap.mp = d.mp || '0.98'; state.swap.durMode = d.dur || 'full';
    state.swap.pins = String(d.pins || ''); state.swap.keyframeUntil = numOr(d.keyUntil, 0.9);
    state.swap.extraRefs = !isEdit ? (d.extraRefs || []).slice() : [];
    return stStartGenerate('swap');
  }
  // ex/du/ff：界面完整，生成链路待接入。
  const nameMap = { ex:'视频续写', du:'视频配音', ff:'面部修复' };
  toast(nameMap[pane] + '：界面已就绪，生成链路正在接入中');
}

function setSwapCharType(ct) {
  state.swap.charType = ct;
  document.querySelectorAll('#bSwapCharSeg .seg-item').forEach(b => b.classList.toggle('active', b.dataset.val === ct));
  stSetValue('pSwapCharType', ct);
  const swCt = document.getElementById('swCharType'); if (swCt) swCt.value = ct;
  updateSwapCustomPreview();
  updateCli();
}

/* ================= NEW UI: SWAP (人物替换) PAGE =================
   新人物替换页以 state.swap + state.swap.adv 为唯一数据源，不读写隐藏旧控件。 */
const sw = id => document.getElementById(id);

/* 用 appStatus 的模型清单填充人物替换页的底座 / 编码器 / LoRA 下拉。 */
function swFillModelOptions() {
  const swapDits = (appStatus?.models?.available_dit || []).filter(d =>
    !String(d.role || '').includes('image') && d.role !== 'ideogram');
  const swapOpts = `<option value="auto" data-i18n-key="opt.auto">${I18n.t('opt.auto')}</option>` + swapDits.map(d =>
    `<option value="${esc(d.filename)}">${esc(d.label || d.filename)}${d.precision ? ' · ' + esc(d.precision) : ''}</option>`).join('');
  const ck = sw('swCkpt'); if (ck) { const prev = ck.value; ck.innerHTML = swapOpts; if ([...ck.options].some(o => o.value === prev)) ck.value = prev; }
  const tes = appStatus?.models?.available_text_encoders || [];
  const teOpts = `<option value="" data-i18n-key="opt.defaultTextEnc">${I18n.t('opt.defaultTextEnc')}</option>` + tes.map(t =>
    `<option value="${esc(t.filename)}">${esc(t.label || t.filename)}</option>`).join('');
  const te = sw('swTextEnc'); if (te) { const prev = te.value; te.innerHTML = teOpts; if ([...te.options].some(o => o.value === prev)) te.value = prev; }
  const loras = appStatus?.models?.available_loras || [];
  const loraOpts = `<option value="none" data-i18n-key="opt.none">${I18n.t('opt.none')}</option><option value="auto" data-i18n-key="opt.auto">${I18n.t('opt.auto')}</option>` + loras.map(l =>
    `<option value="${esc(l.filename)}" title="${esc(l.desc || (window.I18n?.text ? I18n.text(loraPurposeJs(l)) : loraPurposeJs(l)))}">${esc(l.label || l.filename)} (${esc(loraPurposeJs(l))})</option>`).join('');
  const lo = sw('swLora'); if (lo) { const prev = lo.value; lo.innerHTML = loraOpts; if ([...lo.options].some(o => o.value === prev)) lo.value = prev; else lo.value = 'auto'; }
}

function swOpen(engine) {
  stSwitchPage('swap');
  setTask('swap');
  const eng = ['ref2va', 'viggle_swap', 'viggle_edit'].includes(engine) ? engine : state.swap.engine;
  swSetEngine(eng);
}

function swSetEngine(eng) {
  const next = ['ref2va', 'viggle_swap', 'viggle_edit'].includes(eng) ? eng : 'ref2va';
  state.swap.engine = next;
  const isRemake = next !== 'ref2va';
  const isEdit = next === 'viggle_edit';
  document.querySelectorAll('#swEngineSeg .st-ref-mode').forEach(b => b.classList.toggle('active', b.dataset.val === next));
  const hint = sw('swEngineHint2');
  if (hint) {
    const key = isEdit ? 'sw.engineHintEdit' : (isRemake ? 'sw.engineHintRemake' : 'sw.engineHintRef2va');
    hint.innerHTML = `<span data-i18n-key="${key}">${I18n.text(key)}</span>`;
  }
  const pinsRow = sw('swPinsRow'); if (pinsRow) pinsRow.classList.toggle('hidden', isRemake);
  const loraWrap = sw('swLoraWrap'); if (loraWrap) loraWrap.classList.toggle('hidden', !isRemake);
  const startWrap = sw('swStartWrap'); if (startWrap) startWrap.classList.toggle('hidden', state.swap.durMode !== 'preview_5s');
  // 同步旧 UI 引擎段与显隐（保持隐藏旧 UI 状态一致，避免其它逻辑误判）
  if (typeof setSwapEngine === 'function') setSwapEngine(next, { preserveCkpt: true, preserveMp: true, silent: true });
}

/* ---- 其他玩法：人物替换 / 动作迁移 / 数字人已开放；其余玩法显示独立门禁占位页 ---- */
const ST_WIP_OPEN_PANES = ['swap', 'remake', 'avatar', 'extend'];
const ST_WIP_META = {
  edit:    { nameKey: 'sp.shortEdit',    descKey: 'sp.wipDescEdit' },
  dub:     { nameKey: 'sp.shortDub',     descKey: 'sp.wipDescDub' },
  facefix: { nameKey: 'sp.shortFacefix', descKey: 'sp.wipDescFacefix' }
};
function stWipLockDock(locked) {
  document.body.classList.toggle('st-wip-locked', !!locked);
}
function stWipApplyMask(pane) {
  const p = document.getElementById('stWipPane');
  if (!p) return;
  const meta = ST_WIP_META[pane];
  const show = !!meta && !ST_WIP_OPEN_PANES.includes(pane);
  if (show) {
    const title = document.getElementById('stWipTitle');
    const desc = document.getElementById('stWipDesc');
    if (title) title.textContent = I18n.t(meta.nameKey) + ' · ' + I18n.t('sp.wipInDev');
    if (desc) desc.textContent = I18n.t(meta.descKey);
  }
  p.classList.toggle('hidden', !show);
  const layout = document.getElementById('jvSwapLayout');
  if (layout) layout.classList.toggle('hidden', show || pane === 'extend');
  stWipLockDock(show);
}
function stWipRestore() {
  stWipApplyMask(window.stSpCurPane || 'swap');
}
// 玩法标签图标（线性 stroke 风格，与骨架页图标一致）
const ST_SP_ICONS = {
  swap:   '<path d="M8 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM2 21v-2a6 6 0 0 1 12 0v2M16 8h5m-2-2 2 2-2 2M16 16h5m-2-2 2 2-2 2"/>',
  remake: '<circle cx="13" cy="4" r="2"/><path d="M7 21l3.5-6 3 2 2.5-5 2 4h3"/><path d="M9 12l-3 3M14.5 13l3.5 2"/>',
  avatar: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20v-1a7 7 0 0 1 14 0v1"/><path d="M17 12.5v3l2 1"/>',
  edit:   '<path d="M4 20h4L20 8l-4-4L4 16v4Z"/><path d="M14 6l4 4"/>',
  extend: '<path d="M4 12h9m0 0-3.5-3.5M13 12l-3.5 3.5M18 5v14"/>',
  dub:    '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  facefix:'<circle cx="12" cy="12" r="9"/><path d="M9 10h.01M15 10h.01M9 15c1 1 2 1.5 3 1.5s2-.5 3-1.5"/>'
};
function stSpSwitch(pane) {
  const names = ['swap', 'remake', 'avatar', 'edit', 'extend', 'dub', 'facefix'];
  if (names.indexOf(pane) < 0) pane = 'swap';
  window.stSpCurPane = pane;
  const isOpen = ST_WIP_OPEN_PANES.includes(pane);
  // 切换玩法标签页时立即关闭所有浮窗/弹层，避免人物替换、动作迁移、数字人互相串窗。
  if (typeof jvSwCloseAllFloats === 'function') jvSwCloseAllFloats();
  const swapPage = document.getElementById('stPageSwap');
  if (swapPage) swapPage.dataset.pane = isOpen ? pane : '';
  document.querySelectorAll('#stSpTabs .st-sp-tab').forEach(b => {
    const open = ST_WIP_OPEN_PANES.includes(b.dataset.pane);
    b.classList.toggle('active', b.dataset.pane === pane);
    b.classList.toggle('wip-disabled', !open);
  });
  // 已激活标签始终排在未激活标签前面（保留组内相对顺序）：新激活的标签自动前移到未激活标签之前。
  const tabs = document.getElementById('stSpTabs');
  if (tabs) {
    const anchor = tabs.querySelector('.st-sp-clean-btns');
    const openTabs = [...tabs.querySelectorAll('.st-sp-tab:not(.wip-disabled)')];
    const wipTabs = [...tabs.querySelectorAll('.st-sp-tab.wip-disabled')];
    openTabs.concat(wipTabs).forEach(b => tabs.insertBefore(b, anchor));
  }
  const wipPane = document.getElementById('stWipPane');
  if (wipPane) wipPane.classList.toggle('hidden', isOpen);
  document.querySelectorAll('#stPageSwap .st-sp-pane').forEach(p => {
    if (p.id === 'stWipPane') return;
    p.classList.toggle('hidden', !isOpen || p.id !== 'stSpPane' + pane.charAt(0).toUpperCase() + pane.slice(1));
  });
  const ic = document.getElementById('stSpTabIcon');
  if (ic) ic.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (ST_SP_ICONS[pane] || ST_SP_ICONS.swap) + '</svg>';
  if (isOpen) {
    // 各玩法页的链路由 jvSw 自己的快照与当前页派生，不写旧 UI 的 state.swap.engine，避免跨页联动。
    if (typeof spRenderAll === 'function' && pane === 'remake') spRenderAll();
    if (typeof jvSwOnTabChange === 'function') jvSwOnTabChange(pane);
  }
  if (typeof jvDockSyncGen === 'function') jvDockSyncGen();
  if (typeof stWipApplyMask === 'function') stWipApplyMask(pane);
  const rb = document.getElementById('jvSwResetTopBtn');
  if (rb) rb.classList.toggle('jv-sw-hidden', !isOpen);
  if (typeof stSpMaybeShowGuide === 'function') stSpMaybeShowGuide(pane);
}

/* ---- 其他玩法首次打开使用说明：每次启动软件（浏览器会话）每个玩法只弹一次 ----
   蒙版只覆盖玩法切换标签下方的页面区域，顶部玩法标签始终可点击；
   新增玩法只需加入 ST_WIP_OPEN_PANES 并在 locales 补 spGuide.* 文案即可自动生效。 */
const ST_SP_GUIDE_PANES = ['swap', 'remake', 'avatar', 'extend'];
let _stSpGuidePane = '';
/* 每个玩法各自持有「是否已关闭」状态：关闭当前玩法只影响当前玩法，其他玩法的说明保持待显示。 */
const _stSpGuideState = {};
function stSpGuideShownKey(pane) { return 'jvSpGuideShown_' + pane; }
function stSpGuideIsClosed(pane) {
  if (Object.hasOwn(_stSpGuideState, pane)) return _stSpGuideState[pane];
  let closed = false;
  try { closed = sessionStorage.getItem(stSpGuideShownKey(pane)) === '1'; } catch (e) {}
  _stSpGuideState[pane] = closed;
  return closed;
}
function stSpGuideMarkClosed(pane) {
  _stSpGuideState[pane] = true;
  try { sessionStorage.setItem(stSpGuideShownKey(pane), '1'); } catch (e) {}
}
function stSpGuideText(key) { return (window.I18n?.t) ? I18n.t(key) : key; }
function stSpGuidePosition() {
  const ov = document.getElementById('stSpGuideMask');
  const tabs = document.getElementById('stSpTabs');
  const main = document.getElementById('stMain');
  if (!ov || !tabs || !main || !ov.classList.contains('open')) return;
  const tr = tabs.getBoundingClientRect();
  const mr = main.getBoundingClientRect();
  const pr = document.getElementById('stPageSwap')?.getBoundingClientRect() || mr;
  const top = Math.max(mr.top, pr.top, tr.bottom);
  const bottom = Math.min(mr.bottom, pr.bottom);
  ov.style.top = top + 'px';
  ov.style.left = mr.left + 'px';
  ov.style.width = mr.width + 'px';
  ov.style.height = Math.max(0, bottom - top) + 'px';
}
function stSpRenderGuide(pane) {
  const p = ST_SP_GUIDE_PANES.includes(pane) ? pane : 'generic';
  const t = stSpGuideText;
  const escHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const titleEl = document.getElementById('stSpGuideTitle');
  const bodyEl = document.getElementById('stSpGuideBody');
  if (titleEl) titleEl.textContent = t('spGuide.title.' + p);
  if (!bodyEl) return;
  const ex = t('spGuide.example.' + p);
  bodyEl.innerHTML =
    '<div class="st-sp-guide-intro">' + escHtml(t('spGuide.intro.' + p)) + '</div>' +
    '<div class="st-sp-guide-steps">' + escHtml(t('spGuide.steps.' + p)) + '</div>' +
    '<div class="st-sp-guide-rule"><b>' + escHtml(t('spGuide.promptTitle')) + '</b><p>' + escHtml(t('spGuide.promptRule')) + '</p></div>' +
    (ex && ex !== 'spGuide.example.' + p ? '<div class="st-sp-guide-example"><b>' + escHtml(t('spGuide.copy')) + '</b><pre>' + escHtml(ex) + '</pre></div>' : '') +
    '<div class="st-sp-guide-warn">' + escHtml(t('spGuide.warning')) + '</div>';
}
function stSpCloseGuide() {
  const ov = document.getElementById('stSpGuideMask');
  if (ov) ov.classList.remove('open');
  if (_stSpGuidePane && ST_SP_GUIDE_PANES.includes(_stSpGuidePane)) stSpGuideMarkClosed(_stSpGuidePane);
  _stSpGuidePane = '';
}
function stSpMaybeShowGuide(pane) {
  const ov = document.getElementById('stSpGuideMask');
  if (!ST_SP_GUIDE_PANES.includes(pane)) {
    if (ov) ov.classList.remove('open');
    return;
  }
  if (stSpGuideIsClosed(pane)) {
    if (ov) ov.classList.remove('open');
    return;
  }
  if (document.getElementById('envLangGate')?.classList.contains('open')
      || document.getElementById('envWizard')?.classList.contains('open')) return;
  if (!ov) return;
  _stSpGuidePane = pane;
  stSpRenderGuide(pane);
  ov.classList.add('open');
  stSpGuidePosition();
}
/* 点击玩法标签右侧的帮助图标，随时再次显示当前玩法的说明对话框 */
function stSpOpenGuide() {
  const pane = window.stSpCurPane || 'swap';
  if (!ST_SP_GUIDE_PANES.includes(pane)) return;
  const ov = document.getElementById('stSpGuideMask');
  if (!ov) return;
  _stSpGuidePane = pane;
  stSpRenderGuide(pane);
  ov.classList.add('open');
  stSpGuidePosition();
}
function stSpFallbackCopy(text, done) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); done();
  } catch (e) {}
}
function stSpCopyGuideExample() {
  const p = _stSpGuidePane || window.stSpCurPane || 'swap';
  const ex = stSpGuideText('spGuide.example.' + (ST_SP_GUIDE_PANES.includes(p) ? p : 'generic'));
  if (!ex || ex.startsWith('spGuide.')) return;
  const done = () => { if (typeof toast === 'function') toast(stSpGuideText('spGuide.copied')); };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(ex).then(done).catch(() => stSpFallbackCopy(ex, done));
  } else stSpFallbackCopy(ex, done);
}
document.addEventListener('i18n:change', () => {
  if (document.getElementById('stSpGuideMask')?.classList.contains('open')) {
    stSpRenderGuide(_stSpGuidePane || window.stSpCurPane || 'swap');
  }
});

function swSyncField(field, val) {
  const a = state.swap.adv;
  if (field === 'role') state.swap.roleDesc = String(val || '');
  if (field === 'target') state.swap.target = String(val || '');
  if (field === 'turn') state.swap.isTurnaround = !!val;
  if (field === 'charType') state.swap.charType = val;
  if (field === 'pins') state.swap.pins = String(val || '');
  if (field === 'keyUntil') state.swap.keyframeUntil = Math.max(0, Math.min(1, numOr(val, 0.9)));
  if (field === 'prompt') state.swap.customPrompt = String(val || '');
  if (field === 'aspect') { state.swap.aspect = val; swRefreshSize(); }
  if (field === 'mp') { state.swap.mp = val; swRefreshSize(); }
  if (field === 'dur') {
    state.swap.durMode = val;
    const wrap = sw('swStartWrap'); if (wrap) wrap.classList.toggle('hidden', val !== 'preview_5s');
  }
  if (field === 'start') state.swap.startSec = numOr(val, 0);
  // 旧 UI 镜像字段：让 applyRecipe/AI 等既有逻辑也能看到（仅 state 层，不读旧控件）
  if (typeof syncSwapField === 'function') {
    const map = { role: 'role', target: 'target', turn: 'turn', pins: 'pins', keyUntil: 'keyframeUntil', prompt: 'customPrompt', aspect: 'aspect', mp: 'mp', dur: 'dur', start: 'start', charType: null };
    if (map[field]) syncSwapField(map[field], val);
  }
  if (field === 'charType' && typeof setSwapCharType === 'function') { /* 已更新 state，无需回写 */ }
}

function swRefreshSize() {
  const aspShow = state.swap.aspect === 'auto' ? (state.swap.vidMeta?.suggested_aspect || '9:16') : state.swap.aspect;
  const px = getVideoSize(aspShow, state.swap.mp);
  const lbl = sw('swSizePill');
  if (lbl) lbl.textContent = `${state.swap.aspect === 'auto' ? 'auto(' + aspShow + ')' : aspShow} · ${px}`;
}

function swOnCkptChange() {
  const ck = (sw('swCkpt')?.value || 'auto').toLowerCase();
  if (!expertOverride && ck !== 'auto') {
    if (ck.includes('viggle') || ck.includes('remake')) {
      const want = ck.includes('edit') ? 'viggle_edit' : 'viggle_swap';
      if (state.swap.engine !== want) { swSetEngine(want); return; }
    } else if (state.swap.engine !== 'ref2va') { swSetEngine('ref2va'); return; }
  }
}

function swToggleAdvPanel() {
  const p = document.getElementById('swAdvPanel');
  if (!p) return;
  p.classList.toggle('hidden');
  const lbl = document.querySelector('#swAdvToggle [data-i18n-key]');
  if (lbl) lbl.textContent = I18n.t(p.classList.contains('hidden') ? 'sw.advShow' : 'sw.advHide');
}

function swOnWinMode() {
  const m = sw('swWinMode')?.value || 'auto';
  const manual = m === 'manual';
  const f = sw('swWinF'), o = sw('swWinO');
  if (f) f.disabled = !manual;
  if (o) o.disabled = !manual;
}

function swSyncAll() {
  const a = state.swap.adv;
  const gv = id => sw(id)?.value;
  a.ckpt = gv('swCkpt') || 'auto';
  a.text_enc = gv('swTextEnc') || '';
  a.dit_quant = gv('swDitQuant') || 'auto';
  a.attn_quant = gv('swAttnQuant') || 'auto';
  a.vae_dec = gv('swVaeDec') || 'int8';
  a.ref_tokens = gv('swRefTokens') || 'full';
  a.ref_cache = gv('swRefCache') || 'auto';
  a.prompt_style = gv('swStyle') || 'concise';
  a.keep_bg = sw('swKeepBg')?.checked ?? true;
  a.blur_mode = gv('swBlur') || 'none';
  a.guide_mp = gv('swGuideMp') || 'auto';
  a.steps = numOr(gv('swSteps'), 0);
  a.spark = gv('swSpark') || 'auto';
  a.win_mode = gv('swWinMode') || 'auto';
  a.win_f = numOr(gv('swWinF'), 141);
  a.win_o = numOr(gv('swWinO'), 39);
  a.audio = gv('swAudio') || 'auto';
  a.crf = numOr(gv('swCrf'), 16);
  a.pix_fmt = gv('swPixFmt') || 'yuv420p';
  a.cuda_graph = gv('swCudaGraph') || 'auto';
  a.seed = numOr(gv('swSeed'), 1489);
  a.extra_args = gv('swExtra') || '';
  state.swap.lora = gv('swLora') || 'auto';
  swRefreshSize();
}

/* 把 state.swap 回填到新页控件（配方/修复补丁/复用参数后调用）。 */
function swFillFromState() {
  const a = state.swap.adv;
  const setV = (id, v) => { const el = sw(id); if (el && v != null) el.value = v; };
  setV('swCkpt', a.ckpt); setV('swTextEnc', a.text_enc);
  setV('swDitQuant', a.dit_quant); setV('swAttnQuant', a.attn_quant); setV('swVaeDec', a.vae_dec);
  setV('swRefTokens', a.ref_tokens); setV('swRefCache', a.ref_cache); setV('swStyle', a.prompt_style);
  if (sw('swKeepBg')) sw('swKeepBg').checked = !!a.keep_bg;
  setV('swBlur', a.blur_mode); setV('swGuideMp', a.guide_mp); setV('swSteps', a.steps); setV('swSpark', a.spark);
  setV('swWinMode', a.win_mode); setV('swWinF', a.win_f); setV('swWinO', a.win_o); setV('swAudio', a.audio);
  setV('swCrf', a.crf); setV('swPixFmt', a.pix_fmt); setV('swCudaGraph', a.cuda_graph); setV('swSeed', a.seed); setV('swExtra', a.extra_args);
  setV('swRoleDesc', state.swap.roleDesc); setV('swTarget', state.swap.target);
  setV('swCharType', state.swap.charType); if (sw('swTurn')) sw('swTurn').checked = !!state.swap.isTurnaround;
  setV('swPins', state.swap.pins); setV('swKeyUntil', state.swap.keyframeUntil); setV('swPrompt', state.swap.customPrompt);
  setV('swAspect', state.swap.aspect); setV('swMp', state.swap.mp); setV('swDur', state.swap.durMode); setV('swStart', state.swap.startSec);
  setV('swLora', state.swap.lora);
  swSetEngine(state.swap.engine);
  swOnWinMode();
  swRenderMaterials();
}

function swRenderMaterials() {
  const role = sw('swRoleDrop'), vid = sw('swVidDrop');
  if (role) role.innerHTML = state.swap.roleUrl
    ? `<img src="${esc(state.swap.roleUrl)}" alt="" /><span class="st-slot-n" data-i18n-skip>${esc(state.swap.roleName || '')}</span>`
    : `<span style="font-size:10px;" data-i18n-key="sw.pickRole">点选角色图</span>`;
  if (vid) vid.innerHTML = state.swap.vidUrl
    ? `<video src="${esc(state.swap.vidUrl)}" muted></video><span class="st-slot-n" data-i18n-skip>${esc(state.swap.vidName || '')}</span>`
    : `<span style="font-size:10px;" data-i18n-key="sw.pickVid">点选原视频</span>`;
  const maskBtn = sw('swMaskBtn'), maskClr = sw('swMaskClr');
  if (maskBtn) maskBtn.textContent = state.swap.maskName || (I18n.language === 'en' ? 'Select mask' : '选择掩码图');
  if (maskClr) maskClr.classList.toggle('hidden', !state.swap.maskPath);
  const list = sw('swExtraList');
  if (list) list.innerHTML = state.swap.extraRefs.map((x, i) =>
    `<span class="st-pill" data-i18n-skip>${esc(x.name || ('#' + (i + 1)))} <b style="cursor:pointer;" onclick="swRemoveExtra(${i})">×</b></span>`).join('');
  const cnt = sw('swExtraCount'); if (cnt) cnt.textContent = String(state.swap.extraRefs.length);
  swRefreshSize();
}

function swRemoveExtra(i) { state.swap.extraRefs.splice(i, 1); swRenderMaterials(); }

function swClearMask() {
  state.swap.maskPath = ''; state.swap.maskName = '';
  swRenderMaterials();
}

function swResetPrompt() { state.swap.customPrompt = ''; const el = sw('swPrompt'); if (el) el.value = ''; }

function swAiPolish() {
  if (!appStatus?.llm_enabled) return toast(I18n.language === 'en' ? 'AI expansion is not enabled' : '未启用 AI 扩写');
  if (typeof aiPolishSwap === 'function') {
    const btn = sw('swAiBtn');
    aiPolishSwap(btn || document.createElement('button'));
  }
}

function setSwapCharType2(ct) { swSyncField('charType', ct); setSwapCharType(ct); }

function updateSwapCustomPreview() {
  // Only show hint placeholder when user has not hand-edited customPrompt
  if (state.swap.customPrompt) return;
  const el = document.getElementById('pSwapCustomPrompt');
  if (!el) return;
  if (state.swap.engine === 'viggle_edit') {
    el.placeholder = '输入视频编辑指令（如：移除山坡上的风力发电机，保持光照与镜头运动不变）...';
  } else {
    el.placeholder = `自动拼装（${(state.swap.adv?.prompt_style) === 'h3_6section' ? 'H3六段式' : 'Tela简洁单句'}）：${state.swap.roleDesc || '等待角色描述'}`;
  }
}
function resetSwapCustomPrompt() {
  state.swap.customPrompt = '';
  const bE = document.getElementById('bSwapEditPrompt');
  const pE = document.getElementById('pSwapCustomPrompt');
  if (bE) bE.value = '';
  if (pE) pE.value = '';
  updateSwapCustomPreview();
  toast('已恢复自动指令拼接');
}

function setVidSubmode(sub) {
  state.video.submode = sub;
  document.querySelectorAll('#bVidSubSeg .seg-item, #pVidSubSeg .seg-item').forEach(b => b.classList.toggle('active', b.dataset.val === sub));
  ['std', 'multi', 'fl'].forEach(k => {
    const map = { std: 'standard', multi: 'multiref', fl: 'fl2va' };
    document.getElementById('bv-' + k + '-box').classList.toggle('hidden', map[k] !== sub);
    document.getElementById('pv-' + k + '-box').classList.toggle('hidden', map[k] !== sub);
  });
  if (!expertOverride) {
    const ckptEl = document.getElementById('stCkpt');
    const ckptVal = ckptEl?.value || 'auto';
    if (ckptVal !== 'auto') {
      const ckptLow = ckptVal.toLowerCase();
      const isRef = ckptLow.includes('ref2v') || ckptLow.includes('singularity');
      if ((sub === 'fl2va' && isRef) || (sub === 'multiref' && !isRef)) {
        ckptEl.value = 'auto';
        toast(sub === 'fl2va' ? '首尾帧模式已自动切回匹配 FL2VA 底座' : '多参模式已自动切回匹配 Ref2VA 底座');
      }
    }
    refreshCompatibilitySelects();
    const curLora = state.video.lora;
    if (curLora && curLora !== 'auto' && curLora !== 'none') {
      const role = inferVideoTargetRoleJs();
      const lLow = curLora.toLowerCase();
      if ((role === 'fl2va' && lLow.includes('ref2v')) || (role === 'ref2va' && lLow.includes('fl2v'))) {
        syncVidField('lora', 'auto');
        return;
      }
    }
  } else {
    refreshCompatibilitySelects();
  }
  schedulePreview();
}

function alignSamplingForLora(val, silent = false) {
  if (expertOverride) return;
  const fam = inferLoraFamilyJs(val);
  const dwdEl = document.getElementById('stDwd');
  if (dwdEl && fam !== 'none') dwdEl.value = '';
  const clearSparkOverrides = () => {
    document.getElementById('stTau').value = '';
    document.getElementById('stWarm').value = '';
    document.getElementById('stMinRows').value = '';
  };
  if (fam === 'pika') {
    document.getElementById('stSampler').value = 'lcm';
    document.getElementById('stSteps').value = 0;
    document.getElementById('stSigmaCustom').value = PIKA_6STEP_KNOTS;
    document.getElementById('stShift').value = '';
    document.getElementById('stCfg').value = 1.0;
    document.getElementById('stStepCache').value = 'off';
    document.getElementById('stSpark').value = 'on';
    clearSparkOverrides();
    activeRecipeId = 'builtin_pika6';
    state.video.proCustomized = false;
    if (!silent) toast('已联动对齐 Pika 6步 (LCM + 6步曲线 + 清空旧 warmup)');
  } else if (fam === 'pika_8step') {
    document.getElementById('stSampler').value = 'euler';
    document.getElementById('stSteps').value = 0;
    document.getElementById('stSigmaCustom').value = '';
    document.getElementById('stShift').value = '';
    document.getElementById('stCfg').value = 1.0;
    document.getElementById('stStepCache').value = 'off';
    document.getElementById('stSpark').value = 'on';
    clearSparkOverrides();
    activeRecipeId = '';
    state.video.proCustomized = false;
  } else if (fam === 'lightx2v') {
    document.getElementById('stSampler').value = 'euler';
    document.getElementById('stSteps').value = 0;
    document.getElementById('stSigmaCustom').value = '';
    document.getElementById('stShift').value = '6/3';
    document.getElementById('stCfg').value = 1.0;
    document.getElementById('stStepCache').value = 'off';
    document.getElementById('stSpark').value = 'on';
    clearSparkOverrides();
    activeRecipeId = 'builtin_lightx2v8';
    state.video.proCustomized = false;
    if (!silent) toast('已联动对齐 LightX2V 8步 (Euler + Shift 6/3 + 清空旧 Sigmas)');
  } else if (fam === 'auto') {
    document.getElementById('stSampler').value = 'auto';
    document.getElementById('stSteps').value = 0;
    document.getElementById('stSigmaCustom').value = '';
    document.getElementById('stShift').value = '';
    document.getElementById('stCfg').value = 1.0;
    document.getElementById('stStepCache').value = 'off';
    document.getElementById('stSpark').value = 'auto';
    clearSparkOverrides();
    activeRecipeId = '';
    state.video.proCustomized = false;
  } else if (fam === 'none') {
    const curSamp = document.getElementById('stSampler').value;
    const curKnots = document.getElementById('stSigmaCustom').value.trim();
    const knotCnt = curKnots ? curKnots.split(/[\s,，]+/).filter(Boolean).length - 1 : 0;
    const hasDwd = !!(dwdEl && dwdEl.value);
    if (!hasDwd && (curSamp === 'lcm' || curSamp === 'piflow' || (knotCnt > 0 && knotCnt <= 8))) {
      document.getElementById('stSampler').value = 'euler';
      document.getElementById('stSigmaCustom').value = '';
      document.getElementById('stSteps').value = 0;
      document.getElementById('stShift').value = '';
      document.getElementById('stStepCache').value = 'tea';
      clearSparkOverrides();
      activeRecipeId = 'builtin_native25_tea';
      state.video.proCustomized = false;
      if (!silent) toast('已关闭 LoRA，自动切回原生 25步 Euler + TeaCache');
    }
  }
  document.getElementById('pvNegWrap')?.classList.toggle('hidden', Number(document.getElementById('stCfg').value || 1) <= 1);
  drawSig();
  renderRecipePills();
  syncBeginnerRecipeSelect();
  updateBeginnerSyncBanner();
}

function onVideoCkptChange() {
  refreshCompatibilitySelects();
  const ckpt = document.getElementById('stCkpt')?.value || 'auto';
  const low = ckpt.toLowerCase();
  if (!expertOverride) {
    const dwdEl = document.getElementById('stDwd');
    if (dwdEl && dwdEl.value && ckpt !== 'auto' && (low.includes('nvfp4') || low.includes('int4') || low.includes('ref2v') || low.includes('singularity'))) {
      dwdEl.value = '';
      toast('所选底座不支持 pi-H3 DWD，已自动关闭 DWD');
    }
    const role = inferVideoTargetRoleJs();
    const lLow = String(state.video.lora || '').toLowerCase();
    if ((role === 'fl2va' && lLow.includes('ref2v')) || (role === 'ref2va' && lLow.includes('fl2v'))) {
      // 跨线 LoRA 只提醒，不再强制改回 auto；是否换线由用户自行决定。
      toast(window.I18n?.language === 'en' ? 'Cross-line LoRA: some models may degrade quality' : '当前 LoRA 与底座跨线，可能无法混用（仍可强制选择）');
    }
  }
  state.video.proCustomized = true;
  updateBeginnerSyncBanner();
  schedulePreview();
}

function onSwapCkptChange() {
  const ckpt = (document.getElementById('psCkpt')?.value || 'auto').toLowerCase();
  if (!expertOverride && ckpt !== 'auto') {
    if (ckpt.includes('viggle') || ckpt.includes('remake')) {
      const wantEng = ckpt.includes('edit') ? 'viggle_edit' : 'viggle_swap';
      if (state.swap.engine !== wantEng) {
        setSwapEngine(wantEng, { preserveCkpt: true });
        return;
      }
    } else if (state.swap.engine !== 'ref2va') {
      setSwapEngine('ref2va', { preserveCkpt: true });
      return;
    }
  }
  refreshCompatibilitySelects();
  schedulePreview();
}

