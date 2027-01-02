function reuseActiveStageMeta() {
  const p = activeStageItem?.meta?.params;
  if (!p) return toast('该作品无保存的参数元数据');
  const setIfOpt = (id, val, fb) => {
    const el = document.getElementById(id);
    if (!el || val == null) return;
    el.value = [...el.options].some(o => o.value === val) ? val : (fb ?? el.value);
  };
  const metaKind = activeStageItem.meta?.kind || activeStageItem.kind;
  if (metaKind === 'video') {
    if (p.video_submode && ['standard', 'multiref', 'fl2va'].includes(p.video_submode)) setVidSubmode(p.video_submode);
    if (p.prompt != null) syncVidField('prompt', p.prompt);
    if (p.aspect) syncVidField('aspect', p.aspect);
    if (p.mp) syncVidField('mp', p.mp);
    if (p.seconds) {
      const s = String(p.seconds);
      if (['2.5','3','5','10','15','20','30','45','60','90','120'].includes(s)) onVidDurPreset('p', s);
      else { onVidDurPreset('p', 'custom'); syncVidField('seconds', p.seconds); }
    }
    if (p.audio_mode) syncVidField('audio', p.audio_mode);
    if (p.keep_raw_prompt != null) state.video.adv.keep_raw_prompt = !!p.keep_raw_prompt;
    if (p.prompt_neg != null) state.video.adv.prompt_neg = p.prompt_neg;
    if (typeof stSyncNegPromptBtn === 'function') stSyncNegPromptBtn('video');
    setIfOpt('stCkpt', p.checkpoint || 'auto', 'auto');
    setIfOpt('stTextEnc', p.text_encoder || '', '');
    setIfOpt('stDitQuant', p.dit_quant || 'auto', 'auto');
    if (p.attn_quant != null) state.video.adv.attn_quant = p.attn_quant;
    if (p.vae_enc_quant != null) state.video.adv.vae_enc_quant = p.vae_enc_quant;
    setIfOpt('stVaeDec', p.vae_dec_quant || 'int8', 'int8');
    setIfOpt('stRefCache', p.ref_cache || 'auto', 'auto');
    if (p.lora_mode != null) state.video.adv.lora_mode = p.lora_mode;
    if (p.lora2 != null) state.video.adv.lora2 = p.lora2;
    if (p.lora2_strength != null) state.video.adv.lora2_strength = p.lora2_strength;
    setIfOpt('stDwd', p.dwd_adapter || '', '');
    refreshCompatibilitySelects();
    if (p.lora != null) syncVidField('lora', p.lora, { skipAlign: true });
    if (p.lora_strength != null) syncVidField('loraStr', p.lora_strength);
    state.video.loraStack = Array.isArray(p.loras) ? p.loras.slice(0, 6) : [];
    renderStackLora();
    document.getElementById('stSampler').value = p.sampler || 'auto';
    document.getElementById('stSteps').value = p.knots ? 0 : (p.steps ?? 0);
    document.getElementById('stSigmaCustom').value = p.knots || '';
    document.getElementById('stShift').value = p.shift || '';
    document.getElementById('stCfg').value = p.cfg ?? 1.0;
    document.getElementById('pvNegWrap')?.classList.toggle('hidden', Number(p.cfg || 1) <= 1);
    document.getElementById('stSpark').value = p.spark_mode || 'auto';
    document.getElementById('stTau').value = p.spark_tau ?? '';
    document.getElementById('stWarm').value = p.spark_warmup ?? '';
    document.getElementById('stMinRows').value = p.spark_min_rows ?? '';
    document.getElementById('stStepCache').value = p.step_cache || 'off';
    const wm = p.window_mode || 'auto';
    document.getElementById('stWinMode').value = wm;
    document.getElementById('pvWinManualRow').classList.toggle('hidden', wm !== 'manual');
    if (p.window_frames) document.getElementById('stWinF').value = p.window_frames;
    if (p.window_overlap) document.getElementById('stWinO').value = p.window_overlap;
    setIfOpt('stWinBlend', p.window_blend || 'warmup', 'warmup');
    setIfOpt('stWinRope', p.window_rope || 'local', 'local');
    if (p.crf != null) document.getElementById('pvCrf').value = p.crf;
    if (p.pix_fmt != null) state.video.adv.pix_fmt = p.pix_fmt;
    if (p.cuda_graph != null) state.video.adv.cuda_graph = p.cuda_graph;
    if (p.ref_vlm_drop != null) state.video.adv.ref_vlm_drop = p.ref_vlm_drop;
    if (p.seed != null) document.getElementById('stSeed').value = p.seed;
    if (p.extra_args != null) state.video.adv.extra_args = p.extra_args;
    activeRecipeId = '';
    state.video.proCustomized = true;
    renderRecipePills();
    updateBeginnerSyncBanner();
    drawSig();
    schedulePreview(true);
  } else if (metaKind === 'image') {
    if (p.prompt != null) syncImgField('prompt', p.prompt);
    if (p.aspect) syncImgField('aspect', p.aspect);
    if (p.megapixels) syncImgField('mp', p.megapixels);
    const a = state.image.adv;
    if (p.keep_raw_prompt != null) a.keep_raw_prompt = !!p.keep_raw_prompt;
    if (p.checkpoint != null) stSetValue('stImgCkpt', p.checkpoint);
    if (p.image_vae != null) a.image_vae = p.image_vae;
    if (p.text_encoder != null) a.text_encoder = p.text_encoder;
    updateImgEngineBadge();
    refreshCompatibilitySelects();
    if (p.lora != null) syncImgField('lora', p.lora);
    if (p.lora_strength != null) syncImgField('loraStr', p.lora_strength);
    if (p.steps != null) a.steps = p.steps;
    if (p.cfg != null) a.cfg = p.cfg;
    if (p.seed != null) a.seed = p.seed;
    if (p.extra_args != null) a.extra_args = p.extra_args;
    if (p.aspect) stSetValue('stImgAspect', p.aspect);
    if (p.megapixels) stSetValue('stImgMp', p.megapixels);
    if (p.prompt_neg != null) state.image.prompt_neg = p.prompt_neg;
    if (typeof stSyncNegPromptBtn === 'function') stSyncNegPromptBtn('image');
    if (p.keep_raw_prompt != null) { const kr = document.getElementById('stImgKeepRaw'); if (kr) kr.checked = !!p.keep_raw_prompt; }
    if (p.image_vae != null) stSetValue('stImgVae', p.image_vae);
    if (p.text_encoder != null) stSetValue('stImgTextEnc', p.text_encoder);
    // 图像 LoRA 叠加列表：优先用作品 params.loras，旧作品回退到单个 lora。
    if (Array.isArray(p.loras) && p.loras.length) {
      state.image.loraStack = p.loras.filter(l => l && l.file && l.file !== 'none')
        .map(l => ({ file: l.file, strength: Number(l.strength) || 0.8 }));
    } else if (p.lora && p.lora !== 'none') {
      state.image.loraStack = [{ file: p.lora, strength: Number(p.lora_strength) || 0.8 }];
    }
    if (typeof stRenderImgLoras === 'function') stRenderImgLoras();
    if (p.sampler != null) stSetValue('stImgSampler', p.sampler);
    if (p.steps != null) stSetValue('stImgSteps', p.steps);
    if (p.cfg != null) stSetValue('stImgCfg', p.cfg);
    // 图像页已移除 Shift 控件：忽略旧快照/作品里的 shift，避免注入 --shift。
    if (p.knots != null) stSetValue('stImgKnots', p.knots);
    if (p.seed != null) stSetValue('stImgSeed', p.seed);
    if (p.extra_args != null) stSetValue('stImgExtra', p.extra_args);
    stSyncImage();
    schedulePreview(true);
  } else if (metaKind === 'swap') {
    const a = state.swap.adv;
    if (p.swap_engine) { state.swap.engine = p.swap_engine; setSwapEngine(p.swap_engine, { preserveCkpt: true, preserveMp: true, silent: true }); }
    if (p.role_desc != null) syncSwapField('role', p.role_desc);
    if (p.target_desc != null) syncSwapField('target', p.target_desc);
    if (p.custom_prompt != null) syncSwapField('customPrompt', p.custom_prompt);
    if (p.pins != null) syncSwapField('pins', p.pins);
    if (p.keyframe_until != null) syncSwapField('keyframeUntil', p.keyframe_until);
    if (p.aspect) syncSwapField('aspect', p.aspect);
    if (p.mp) syncSwapField('mp', p.mp);
    if (p.duration_mode) syncSwapField('dur', p.duration_mode);
    if (p.start_sec != null) syncSwapField('start', p.start_sec);
    if (p.is_turnaround != null) syncSwapField('turn', !!p.is_turnaround);
    if (p.char_type) setSwapCharType(p.char_type);
    a.prompt_style = p.prompt_style || 'concise';
    if (p.keep_bg != null) a.keep_bg = !!p.keep_bg;
    a.blur_mode = p.blur_mode || 'none';
    a.audio = p.audio_mode || 'auto';
    a.spark = p.spark_mode || 'auto';
    a.ckpt = p.checkpoint || 'auto';
    a.text_enc = p.text_encoder || '';
    a.dit_quant = p.dit_quant || 'auto';
    a.attn_quant = p.attn_quant || 'auto';
    a.vae_dec = p.vae_dec_quant || 'int8';
    a.ref_cache = p.ref_cache || 'auto';
    a.guide_mp = p.guide_mp || 'auto';
    if (p.lora != null) syncSwapField('lora', p.lora);
    if (p.lora_strength != null) syncSwapField('loraStr', p.lora_strength);
    if (p.ref_tokens) a.ref_tokens = p.ref_tokens;
    if (p.window_mode) a.win_mode = p.window_mode;
    if (p.window_frames) a.win_f = p.window_frames;
    if (p.window_overlap) a.win_o = p.window_overlap;
    if (p.steps != null) a.steps = p.steps;
    if (p.seed != null) a.seed = p.seed;
    if (p.crf != null) a.crf = p.crf;
    a.pix_fmt = p.pix_fmt || 'yuv420p';
    a.cuda_graph = p.cuda_graph || 'auto';
    if (p.extra_args != null) a.extra_args = p.extra_args;
    refreshCompatibilitySelects();
    if (typeof swFillFromState === 'function') swFillFromState();
    schedulePreview(true);
  }
  toast('已从 .meta.json 完整恢复该作品参数');
}

async function openOutputFolder() {
  await apiJson('/api/open-folder', { method: 'POST' }).catch(() => {});
}

function renderGpuOptions(selEl, gpus, activeDev) {
  if (!selEl) return;
  const list = Array.isArray(gpus) ? gpus : [];
  if (!list.length) {
    selEl.innerHTML = `<option value="0">自动默认 (GPU #0)</option>`;
    selEl.value = '0';
    return;
  }
  selEl.innerHTML = list.map(g => {
    const ccStr = g.gpu_cc ? `sm_${g.gpu_cc}` : 'CUDA';
    const tag = g.is_blackwell ? ' · Blackwell' : (g.cc_supported === false ? ' · sm<86' : '');
    return `<option value="${g.index}" data-i18n-skip>GPU #${g.index} · ${esc(g.name)} (${g.vram_total_gb} GB · ${ccStr}${tag})</option>`;
  }).join('');
  selEl.value = list.some(g => g.index === activeDev) ? String(activeDev) : String(list[0].index);
}

async function onSwitchGpuDevice(rawVal, opts = {}) {
  const dev = Math.max(0, Number(rawVal) || 0);
  try {
    await apiJson('/api/settings', { method: 'POST', body: JSON.stringify({ gpu_device: dev }) });
    await loadStatus();
    mgrPrec = appStatus?.env?.doctor?.recommended_precision || 'int4';
    if (document.getElementById('modelsModal')?.classList.contains('open')) renderModelManager();
    if (document.getElementById('settingsModal')?.classList.contains('open')) {
      if (opts.keepUnsavedSettings) refreshSettingsGpuAndVram();
      else fillSettingsModal();
    }
    schedulePreview(true);
    const gpuName = appStatus?.env?.doctor?.gpu_name || `GPU #${dev}`;
    toast(`已切换运行显卡：GPU #${dev} · ${I18n.protect(gpuName)}`);
  } catch (err) {
    toast(err.message);
  }
}

function onSettingsGpuChange(rawVal) {
  onSwitchGpuDevice(rawVal, { keepUnsavedSettings: true });
}

/* ================= MODEL MANAGER ================= */
let modelDirs = [];
let mgrScan = null;
const modelChecks = new Set();

async function loadModelDirs() {
  try {
    const d = await apiJson('/api/model-dirs');
    modelDirs = d.dirs || [];
    renderModelDirList();
    const sel = document.getElementById('mgrDownloadTarget');
    if (sel) {
      const prev = sel.value;
      sel.innerHTML = modelDirs.map(x => `<option value="${esc(x.path)}">${esc(x.name)}${x.is_primary ? ' · 主目录' : ''}${x.exists ? '' : ' (未创建)'}</option>`).join('');
      const primary = modelDirs.find(x => x.is_primary);
      sel.value = (prev && modelDirs.some(x => x.path === prev)) ? prev : (primary?.path || modelDirs[0]?.path || '');
    }
  } catch (e) { console.warn('model dirs:', e); }
}

let mgrDirClickBound = false;
function renderModelDirList() {
  const box = document.getElementById('mgrDirList');
  if (!box) return;
  if (!modelDirs.length) { box.innerHTML = '<div class="sub">尚未添加模型目录</div>'; return; }
  // 路径放 data-path，避免拼进 JS 字符串字面量时反斜杠被吞（I:\dir → I:dir）
  box.innerHTML = modelDirs.map(d => `
    <div class="jv-mgr-dir-row">
      <code class="mono sub" title="${esc(d.path)}">${esc(d.path)}</code>
      ${d.exists ? '' : '<span class="badge b-red">不存在</span>'}
      <button class="jv-ico-btn" data-act="open" data-path="${esc(d.path)}" title="打开目录" aria-label="打开目录">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1"/><path d="M3 7h18l-2 12H5L3 7z"/></svg>
      </button>
      ${d.is_primary ? '' : `<button class="jv-ico-btn jv-ico-danger" data-act="remove" data-path="${esc(d.path)}" title="移除目录" aria-label="移除目录">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>
      </button>`}
    </div>`).join('');
  if (!mgrDirClickBound) {
    box.addEventListener('click', e => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const path = btn.dataset.path;
      if (btn.dataset.act === 'open') openModelDir(path);
      else if (btn.dataset.act === 'remove') removeModelDir(path);
    });
    mgrDirClickBound = true;
  }
}

function openModelDir(path) {
  apiJson('/api/open-folder', { method: 'POST', body: JSON.stringify({ path }) })
    .catch(e => toast(e.message));
}

function renderDriveQuick() {
  const box = document.getElementById('mgrDriveQuick');
  if (!box) return;
  const drives = (appStatus?.env?.drives || []).map(d => d.drive).filter(Boolean);
  const list = drives.length ? drives : ['C:', 'D:', 'E:'];
  box.innerHTML = list.map(d => `<button class="btn btn-sm" onclick="quickFillDrive('${esc(d)}')">${esc(String(d).replace(':', ''))}</button>`).join('');
}

function quickFillDrive(drive) {
  const input = document.getElementById('mgrDirInput');
  if (input) input.value = drive + '/Tela_Models';
}

// 内存溢出目录快捷按钮：默认（程序目录 cache/spill）+ 每个磁盘一个 X:/tela-spill。
// 盘符数量跟随本机实际磁盘（appStatus.env.drives），与模型目录快捷按钮同源。
function renderSpillQuick() {
  const box = document.getElementById('cfgSpillQuick');
  if (!box) return;
  const T = s => (window.I18n?.text) ? window.I18n.text(s) : s;
  const def = (appStatus?.env?.spill_default_dir || '').replace(/\\/g, '/');
  const drives = (appStatus?.env?.drives || []).map(d => d.drive).filter(Boolean);
  const list = drives.length ? drives : ['C:', 'D:', 'E:'];
  let html = '';
  if (def) html += `<button type="button" class="btn btn-sm" onclick="quickFillSpill('${esc(def)}')">${T('默认')}</button>`;
  list.forEach(d => {
    const p = d.replace(/:$/, '') + ':/tela-spill';
    html += `<button type="button" class="btn btn-sm" onclick="quickFillSpill('${esc(p)}')">${esc(p)}</button>`;
  });
  box.innerHTML = html;
}

function quickFillSpill(path) {
  const input = document.getElementById('cfgSpillDir');
  if (!input) return;
  input.value = path;
  scheduleSettingsPersist();
}

async function addModelDir() {
  const input = document.getElementById('mgrDirInput');
  const path = (input?.value || '').trim();
  if (!path) return toast('请输入要添加的模型目录');
  try {
    await apiJson('/api/model-dirs', { method: 'POST', body: JSON.stringify({ path, create: true }) });
    if (input) input.value = '';
    await loadModelDirs();
    await loadStatus();
    renderModelManager();
    toast('模型目录已添加');
  } catch (e) { toast(e.message); }
}

async function removeModelDir(path) {
  try {
    await apiJson('/api/model-dirs', { method: 'DELETE', body: JSON.stringify({ path }) });
    await loadModelDirs();
    await loadStatus();
    renderModelManager();
    toast('模型目录已移除');
  } catch (e) { toast(e.message); }
}

async function setPrimaryModelDir(path) {
  try {
    await apiJson('/api/model-dirs/primary', { method: 'POST', body: JSON.stringify({ path }) });
    await loadModelDirs();
    await loadStatus();
    renderModelManager();
    toast('已切换主模型目录');
  } catch (e) { toast(e.message); }
}

let mgrTab = 'default';
let customAudit = null;
let customBadFoldOpen = false;

async function loadMgrScan() {
  try { mgrScan = await apiJson('/api/model-dirs/scan'); }
  catch (e) { mgrScan = appStatus?.models || { catalog: [] }; }
  try {
    customAudit = await apiJson('/api/custom-models');
    renderCustomModels();
  } catch (e) { customAudit = null; }
}

/* 重新扫描所有已添加模型目录：重拉扫描+审计，刷新目录/清单/下拉/状态。 */
async function mgrRescanModels() {
  const btn = document.getElementById('mgrRescanBtn');
  if (btn) btn.disabled = true;
  try {
    await loadMgrScan();
    await loadModelDirs();
    if (typeof renderCatalogList === 'function') renderCatalogList();
    if (typeof renderJumpCaps === 'function') renderJumpCaps();
    const logBox = document.getElementById('mgrDlLog');
    if (logBox) {
      const cat = mgrScan?.catalog || [];
      const installed = cat.filter(c => c.installed).length;
      logBox.textContent = `[重新扫描] 已识别 ${cat.length} 个支持模型，已安装 ${installed} 个\n`;
    }
    if (typeof loadStatus === 'function') await loadStatus();
    toast('模型目录已重新扫描');
  } catch (e) {
    toast('重新扫描失败：' + (e?.message || e));
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ---- 模型管理：中断下载缓存的扫描 / 续传 / 清理 ---- */
let mgrCacheState = null;   // {items, groups, resumable, total_bytes}
function _cacheFmtSize(n) {
  n = Number(n) || 0;
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' KB';
}
function mgrRenderCacheSummary() {
  const el = document.getElementById('mgrCacheSummary');
  if (!el) return;
  const d = mgrCacheState;
  const cleanBtn = document.getElementById('mgrCacheCleanBtn');
  if (!d || typeof d.groups !== 'number') { el.textContent = '尚未扫描'; if (cleanBtn) cleanBtn.disabled = true; return; }
  if (d.groups === 0) { el.textContent = '无缓存残留'; if (cleanBtn) cleanBtn.disabled = true; return; }
  el.textContent = `发现 ${d.groups} 组缓存 · ${_cacheFmtSize(d.total_bytes)}（可续传 ${d.resumable} 组）`;
  if (cleanBtn) cleanBtn.disabled = false;
}
async function mgrScanCache(opts = {}) {
  const btn = document.getElementById('mgrCacheScanBtn');
  if (btn) btn.disabled = true;
  try {
    mgrCacheState = await apiJson('/api/mgr/cache/scan');
    mgrRenderCacheSummary();
    if (opts.toast) {
      const d = mgrCacheState;
      toast(d.groups ? `扫描到 ${d.groups} 组缓存（${_cacheFmtSize(d.total_bytes)}）` : '未发现缓存残留');
    }
    if (opts.prompt) mgrMaybePromptResume();
    return mgrCacheState;
  } catch (e) {
    if (opts.toast) toast(e.message);
    return null;
  } finally {
    if (btn) btn.disabled = false;
  }
}
function mgrMaybePromptResume() {
  const d = mgrCacheState;
  if (!d || !d.items) return;
  const resumable = d.items.filter(x => x.resumable);
  if (!resumable.length) return;
  // 同一批缓存只提示一次（用户选"否"后本会话不再重复打扰）。
  const sig = resumable.map(x => x.key).sort().join('|');
  let seen = '';
  try { seen = sessionStorage.getItem('jvCacheResumeSeen') || ''; } catch {}
  if (seen === sig) return;
  const lines = resumable.map(x => `· ${x.name} — ${x.segments} 个分段，${x.size_mb} MB`).join('<br>');
  const desc = document.getElementById('cacheResumeDesc');
  if (desc) desc.innerHTML = `检测到以下中断下载、可断点续传的缓存：<br><br>${lines}<br><br>是否继续下载？（选择"否"后本次会话不再提示；也可直接删除缓存文件）`;
  openModal('cacheResumeModal');
  try { sessionStorage.setItem('jvCacheResumeSeen', sig); } catch {}
}
async function cacheResumeYes() {
  const keys = (mgrCacheState?.items || []).filter(x => x.resumable).map(x => x.key);
  closeModal('cacheResumeModal');
  if (!keys.length) return;
  try {
    const r = await apiJson('/api/mgr/cache/resume-download', { method: 'POST', body: JSON.stringify({ keys }) });
    const logBox = document.getElementById('mgrDlLog');
    if (logBox) logBox.textContent = '';
    mgrLogCursor = 0;
    mgrAutoScroll = true;
    if (mgrPollTimer) clearInterval(mgrPollTimer);
    mgrPollTimer = setInterval(mgrPollStatus, 500);
    mgrPollStatus();
    toast(`已从断点恢复下载 ${r.count || 0} 项，进度在右侧日志面板`);
  } catch (e) { toast(e.message); }
}
function cacheResumeDelete() {
  const keys = (mgrCacheState?.items || []).filter(x => x.resumable).map(x => x.key);
  closeModal('cacheResumeModal');
  if (!keys.length) return;
  _mgrCleanKeys(keys);
}
async function mgrCleanCache() {
  const d = mgrCacheState;
  if (!d || !d.items || !d.items.length) return toast('没有可清理的缓存');
  const keys = d.items.map(x => x.key);
  if (!(await jvConfirm(I18n.text('清理缓存'),
      I18n.text('确认清理全部缓存？此操作不可恢复。'),
      I18n.text('清理'), I18n.text('取消')))) return;
  _mgrCleanKeys(keys);
}
async function _mgrCleanKeys(keys) {
  try {
    const r = await apiJson('/api/mgr/cache/clean', { method: 'POST', body: JSON.stringify({ keys }) });
    toast(`已清理 ${r.removed} 个缓存文件，释放 ${_cacheFmtSize(r.bytes)}`);
    await mgrScanCache({ toast: false });
  } catch (e) { toast(e.message); }
}

function mgrSwitchTab(tab) {
  mgrTab = tab === 'custom' ? 'custom' : 'default';
  const d = document.getElementById('mgrTabDefault'), c = document.getElementById('mgrTabCustom');
  if (d) d.classList.toggle('active', mgrTab === 'default');
  if (c) c.classList.toggle('active', mgrTab === 'custom');
  const dp = document.getElementById('mgrDefaultPane'), cp = document.getElementById('mgrCustomPane');
  if (dp) dp.classList.toggle('hidden', mgrTab !== 'default');
  if (cp) cp.classList.toggle('hidden', mgrTab !== 'custom');
  const jumps = document.getElementById('mgrJumpCaps');
  if (jumps) jumps.classList.toggle('hidden', mgrTab !== 'default');
  // Download checkbox actions only apply to the default catalog.
  const dlSec = document.querySelector('.jv-mgr-actions');
  if (dlSec) dlSec.classList.toggle('hidden', mgrTab === 'custom');
  if (mgrTab === 'custom') {
    if (!customAudit) loadMgrScan();
    else renderCustomModels();
  }
}

// Backend audit reasons/signals are fixed Chinese strings; map them for the English UI.
const AUDIT_EN = {
  '结构审查通过': 'Structure audit passed',
  'ComfyUI 打包 w4a8 权重（半宽维度），tela 加载报维度不匹配；请用 tela 官方 INT8 / NVFP4 底座': 'ComfyUI packed w4a8 weights (half-width tensors): tela fails to load with a shape mismatch. Use an official INT8 / NVFP4 checkpoint.',
  'PDD 生图': 'PDD image model',
  '文件头为空': 'Empty file header',
  '无法读取文件头': 'Cannot read file header',
  '非 H3 LoRA 权重': 'Not an H3 LoRA',
  '非 Qwen3-VL H3 编码器': 'Not a Qwen3-VL H3 text encoder',
  '非 H3 系列 VAE': 'Not an H3-series VAE',
  '张量结构不是 MiniMax-H3 系列（缺 adaln_t_table / H3 blocks）': 'Not MiniMax-H3 architecture (missing adaln_t_table / H3 blocks)',
  'FP8 格式，Tela 引擎不支持': 'FP8 format is not supported by the Tela engine',
  '无法识别的量化格式（Tela 仅支持 NVFP4 / INT4 / INT8 / BF16）': 'Unknown quantization (Tela supports NVFP4 / INT4 / INT8 / BF16 only)',
  '低比特模型缺 adaln_t_table，属 sidecar 残件': 'Low-bit model missing adaln_t_table; sidecar-only file',
  '未剪枝原版（含 time_embedder），Tela 不支持': 'Unpruned original (time_embedder present); not supported by Tela',
  '混合 runtime 量化布局，Tela 加载会直接退出': 'Mixed runtime quantization layout; Tela will exit on load',
  '文件损坏或未下载完整': 'Corrupt or incomplete download',
  'safetensors 文件头损坏或下载残缺': 'Corrupt safetensors header or incomplete download',
  '非标准 safetensors 文件头': 'Non-standard safetensors header',
  'ComfyUI 专属 nvfp4_awq 编码器，Tela 不支持；请用 INT8 ConvRot 版本': 'ComfyUI-only nvfp4_awq encoder; use the INT8 ConvRot version',
  'ComfyUI 魔改 8B 编码器，纯 C++ 引擎 Tela 不支持': 'ComfyUI-modified 8B encoder; not supported by the C++ Tela engine',
  '参考图能力': 'Reference-image support',
  '音视频': 'Audio + video',
  '已剪枝': 'Pruned',
  'DWD 适配器': 'DWD adapter',
  'H3 LoRA': 'H3 LoRA',
  '文本编码器': 'Text encoder',
  'VAE': 'VAE'
};
function auditEn(text) {
  const s = String(text || '');
  if (AUDIT_EN[s]) return AUDIT_EN[s];
  // keep dynamic suffixes (e.g. sm_120, tensor name) appended to a mapped prefix
  for (const [zh, en] of Object.entries(AUDIT_EN)) {
    if (s.startsWith(zh) && s.length > zh.length) return en + s.slice(zh.length);
  }
  return s;
}

const CUSTOM_CAT_LABELS = {
  diffusion_models: '主模型', loras: 'LoRA / 适配器',
  text_encoders: '文本编码器', vae: 'VAE 模型', upscale_models: '高清超分',
  model_patches: '结构控制', other: '其它'
};
const CUSTOM_ROLE_LABELS = {
  ref2va: '参考生视频 Ref2VA', fl2va: '首尾帧生视频 FL2VA', image: 'PDD 生图', general: 'H3 主模型',
  remake_swap: '人物替换 Viggle Remake', remake_edit: '视频编辑', dwd_adapter: 'DWD 适配器',
  codecopsd: 'CodecOPSD', text_encoder: '文本编码器', vae: 'VAE',
  upscaler: '超分模型', upscaler_vae: '超分 VAE',
  any: '通用 LoRA', unknown: '未识别'
};

function renderCustomModels() {
  const box = document.getElementById('mgrCustomPane');
  if (!box) return;
  const en = I18n.language === 'en';
  if (!customAudit || !Array.isArray(customAudit.models)) {
    box.innerHTML = `<div class="sub" style="padding:12px;">${en ? 'Scanning local models…' : '正在扫描本地模型…'}</div>`;
    return;
  }
  const catLabel = k => en
    ? ({ diffusion_models: 'Checkpoints', loras: 'LoRA / Adapters', text_encoders: 'Text encoders', vae: 'VAEs', upscale_models: 'Upscalers', model_patches: 'ControlNet', other: 'Other' }[k] || k)
    : (CUSTOM_CAT_LABELS[k] || k);
  const roleLabel = k => en
    ? ({ ref2va: 'Ref2VA (reference video)', fl2va: 'FL2VA (first/last frame)', image: 'PDD image', general: 'H3 checkpoint', remake_swap: 'Character swap (Viggle Remake)', remake_edit: 'Video edit', dwd_adapter: 'DWD adapter', codecopsd: 'CodecOPSD', text_encoder: 'Text encoder', vae: 'VAE', upscaler: 'Upscaler', upscaler_vae: 'Upscaler VAE', any: 'General LoRA', unknown: 'Unrecognized' }[k] || k)
    : (CUSTOM_ROLE_LABELS[k] || k);
  const okGroups = {}, badGroups = {};
  customAudit.models.forEach(m => {
    const cat = m.category || 'other';
    const bag = m.usable ? okGroups : badGroups;
    (bag[cat] = bag[cat] || []).push(m);
  });
  const catOrder = ['diffusion_models', 'text_encoders', 'vae', 'model_patches', 'upscale_models', 'loras', 'other'];
  const rowHtml = m => {
    const ok = !!m.usable;
    const typeLabel = m.hybrid ? (en ? 'Fused hybrid' : '融合模型') : roleLabel(m.role);
    const fmt = m.precision && m.precision !== 'other'
      ? `<span class="badge b-ghost">${esc(String(m.precision).toUpperCase())}</span>` : '';
    return `<div class="jv-custom-row ${ok ? '' : 'bad'}">
      <div class="jv-custom-nm mono" title="${esc(m.filename)}">${esc(m.filename)}</div>
      <div class="jv-custom-path mono" title="${esc(m.path || '')}">${esc(m.path || m.filename)}</div>
      <div class="jv-custom-meta">
        <span class="badge b-ghost">${esc(typeLabel)}</span>${fmt}
        <span class="badge b-ghost">${m.size_gb} GB</span>
      </div>
      <div class="jv-custom-signals">${esc((m.signals || []).map(s => en ? auditEn(s) : s).join(' · ') || (en ? 'Audited by header' : '已按文件头审查'))}</div>
      ${ok ? '' : `<div class="jv-custom-why">${esc(en ? auditEn(m.reason) : (m.reason || ''))}</div>`}
    </div>`;
  };
  const groupHtml = (cat, arr, bad) => `<div class="jv-mgr-group" data-cat="${esc(bad ? 'bad' : cat)}">
    <div class="jv-mgr-group-hd"><span>${bad ? '❎' : '✅'} ${catLabel(cat)} <span class="sub">${arr.length}</span></span></div>
    ${arr.map(rowHtml).join('')}
  </div>`;
  let html = `<div class="sub" style="font-size:11px;margin-bottom:8px;">${en
    ? `${customAudit.usable} usable / ${customAudit.unusable} unusable · ${customAudit.dirs?.length || 0} folders · audited by tensor signature`
    : `可用 ${customAudit.usable} / 不可用 ${customAudit.unusable} · ${customAudit.dirs?.length || 0} 个目录 · 按张量结构审查`}</div>`;
  html += '<div class="jv-custom-list">';
  catOrder.forEach(cat => { if (okGroups[cat]?.length) html += groupHtml(cat, okGroups[cat], false); });
  const badCount = customAudit.unusable || Object.values(badGroups).reduce((n, a) => n + a.length, 0);
  if (badCount) {
    // Unusable models collapse by default so they never bury the usable list.
    const kept = customBadFoldOpen ? ' open' : '';
    const hint = customBadFoldOpen
      ? (en ? 'Click to collapse' : '点击折叠')
      : (en ? 'Click to expand to see reasons' : '点击展开查看原因');
    html += `<details class="jv-bad-fold" id="mgrBadFold"${kept} ontoggle="customBadFoldToggle(this)">
      <summary><span class="fold-chevron">▶</span><span>❎ ${en ? 'Unusable models' : '不可用模型'} <span class="sub">(${badCount})</span></span><span class="sub fold-hint" style="margin-left:auto;font-weight:400;">${hint}</span></summary>
      <div class="fold-body">`;
    catOrder.forEach(cat => {
      if (!badGroups[cat]?.length) return;
      html += groupHtml(cat, badGroups[cat], true);
    });
    html += '</div></details>';
  }
  html += '</div>';
  box.innerHTML = html;
}

