function customBadFoldToggle(el) {
  customBadFoldOpen = !!el.open;
  const hint = el.querySelector('.fold-hint');
  if (hint) hint.textContent = I18n.language === 'en'
    ? (el.open ? 'Click to collapse' : 'Click to expand to see reasons')
    : (el.open ? '点击折叠' : '点击展开查看原因');
}

function toggleModelCheck(id) {
  if (modelChecks.has(id)) modelChecks.delete(id);
  else modelChecks.add(id);
  const row = document.querySelector(`[data-cat-id="${CSS.escape(id)}"]`);
  const cb = row?.querySelector('input[type="checkbox"]');
  if (cb) cb.checked = modelChecks.has(id);
  updateModelCheckCount();
}

function toggleGroupChecks(key) {
  const all = (mgrScan?.catalog || []).filter(c => c.role !== 'codecopsd' && !c.installed && (
    key === 'upscaler' ? stIsUpscaler(c) : (c.category === key && !stIsUpscaler(c))
  )).map(c => c.id);
  const allChecked = all.length > 0 && all.every(id => modelChecks.has(id));
  all.forEach(id => allChecked ? modelChecks.delete(id) : modelChecks.add(id));
  renderCatalogList();
}

function renderJumpCaps() {
  const box = document.getElementById('mgrJumpCaps');
  if (!box) return;
  const enUI = I18n.language === 'en';
  box.innerHTML = MGR_GROUPS.map(g => `<button class="btn btn-sm" onclick="mgrJumpTo('${g.key}')">${enUI && g.enLabel ? g.enLabel : g.label}</button>`).join('');
}

function mgrJumpTo(key) {
  const wrap = document.getElementById('mgrListScroll');
  const grp = document.getElementById('mgrGrp_' + key);
  if (!wrap || !grp) return;
  wrap.scrollTop = grp.getBoundingClientRect().top - wrap.getBoundingClientRect().top + wrap.scrollTop;
}

function updateModelCheckCount() {
  const el = document.getElementById('mgrSelectedCount');
  if (!el) return;
  const items = (mgrScan?.catalog || []).filter(c => c.role !== 'codecopsd' && modelChecks.has(c.id) && !c.installed);
  const gb = items.reduce((a, c) => a + (Number(c.size_gb) || 0), 0);
  el.textContent = `已选 ${items.length} 项 · ${gb.toFixed(1).padStart(5, '0')} GB`;
  const btn = document.getElementById('mgrDlBtn');
  if (btn) btn.disabled = items.length === 0;
}

const MGR_GROUPS = [
  { key: 'diffusion_models', label: '主模型' },
  { key: 'text_encoders', label: '文本编码器' },
  { key: 'vae', label: 'VAE 模型' },
  { key: 'vae_approx', label: '神经预览解码器', enLabel: 'Neural Preview Decoder' },
  { key: 'loras', label: 'LoRA / 适配器' },
  { key: 'model_patches', label: '结构控制 ControlNet', enLabel: 'ControlNet' },
  { key: 'upscaler', label: '高清超分', enLabel: 'Upscalers' },
  { key: 'latent_upscale_models', label: '*Latent 放大（二采）', enLabel: '*Latent Upscalers (2-stage)' },
  { key: 'plato_keys', label: '*Plato Key 低显存投影', enLabel: '*Plato Keys' },
];
// 分类标题的「打开目录」按钮：把前端聚合分组名映射到 models/ 下的真实子目录。
const MGR_DIR_OF = {
  diffusion_models: 'diffusion_models', text_encoders: 'text_encoders', vae: 'vae', vae_approx: 'vae_approx',
  loras: 'loras', model_patches: 'model_patches', upscaler: 'upscale_models',
  latent_upscale_models: 'latent_upscale_models',
  plato_keys: 'plato_keys',
};
// 单条模型标题下展示的「安装位置」：category 映射到 models/ 子目录（文件名太长，不展示）。
const mgrInstallPath = c => {
  const cat = MGR_DIR_OF[c.category] || c.category || 'diffusion_models';
  return `.\\models\\${cat}\\`;
};
async function mgrOpenDir(groupKey) {
  const category = MGR_DIR_OF[groupKey] || groupKey;
  try {
    const r = await apiJson('/api/mgr/open-model-dir', { method: 'POST', body: JSON.stringify({ category }) });
    if (!r?.ok) toast(I18n.language === 'en' ? 'Failed to open folder' : '打开目录失败');
  } catch (e) { toast(I18n.language === 'en' ? 'Failed to open folder' : '打开目录失败'); }
}
const stIsUpscaler = c => c && (c.role === 'upscaler' || c.role === 'upscaler_vae' || c.upscaler_family);

function renderCatalogList() {
  const box = document.getElementById('mgrCatalogList');
  if (!box) return;
  // CodecOPSD depends on the engine's codec_gazer analyzer, which is absent on
  // every Windows tela build. Keep it out of the catalog until an engine ships it.
  const list = (mgrScan?.catalog || []).filter(c => c.role !== 'codecopsd');
  const enUI = I18n.language === 'en';
  // 本机已装但不在默认 catalog 的 LoRA（用户从 ComfyUI 拷入的自定义 LoRA）也列入 LoRA 区，
  // 与用户自行添加的下载源一起展示，便于核对与在各页面自由选用。
  const catLoraNames = new Set(list.filter(c => c.category === 'loras').map(c => String(c.filename || '').toLowerCase()));
  const extraLocalLoras = (mgrScan?.available_loras || appStatus?.models?.available_loras || [])
    .filter(l => !catLoraNames.has(String(l.filename || '').toLowerCase()))
    .map(l => ({
      id: 'local_lora_' + l.filename, name: l.label || l.filename, filename: l.filename,
      category: 'loras', installed: true, path: '', size_gb: l.size_gb,
      desc: loraPurposeJs(l), local_only: true,
    }));
  box.innerHTML = MGR_GROUPS.map(grp => {
    const items = grp.key === 'upscaler'
      ? list.filter(c => stIsUpscaler(c))
      : grp.key === 'loras'
        ? [...list.filter(c => c.category === 'loras' && !stIsUpscaler(c)), ...extraLocalLoras]
        : list.filter(c => c.category === grp.key && !stIsUpscaler(c));
    if (!items.length) return '';
    const installed = items.filter(c => c.installed).length;
    const pending = items.filter(c => !c.installed);
    const allChecked = pending.length > 0 && pending.every(c => modelChecks.has(c.id));
    const grpLabel = enUI && grp.enLabel ? grp.enLabel : grp.label;
    const addLoraBtn = grp.key === 'loras'
      ? `<button class="btn btn-sm" onclick="jvOpenCustomLoraModal()">${enUI ? '+ Add LoRA source' : '+ 添加 LoRA 下载源'}</button>`
      : '';
    return `<div class="jv-mgr-group" id="mgrGrp_${grp.key}" data-cat="${esc(grp.key)}">
      <div class="jv-mgr-group-hd"><span>${grpLabel} <span class="sub">${installed}/${items.length} ${enUI ? 'installed' : '已安装'}</span></span><span style="display:flex;gap:6px;">${addLoraBtn}${grp.key === 'upscaler' ? '' : `<button class="btn btn-sm" title="${enUI ? 'Open save folder' : '打开保存目录'}" onclick="mgrOpenDir('${grp.key}')">${enUI ? '📂 Folder' : '📂 打开目录'}</button>`}<button class="btn btn-sm" onclick="toggleGroupChecks('${grp.key}')">${allChecked ? (enUI ? 'Clear' : '取消') : (enUI ? 'All' : '全选')}</button></span></div>
      ${items.map(c => `
        <div class="cat-row" data-cat-id="${esc(c.id)}" ${c.installed ? '' : `style="cursor:pointer;" onclick="toggleModelCheck('${esc(c.id)}')"`}>
          ${c.installed
            ? '<span style="width:15px;flex-shrink:0;" aria-hidden="true"></span>'
            : `<input type="checkbox" ${modelChecks.has(c.id) ? 'checked' : ''} onclick="event.stopPropagation();toggleModelCheck('${esc(c.id)}')" style="flex-shrink:0;" />`}
          <div style="min-width:0;flex:1;">
            <div><b>${esc(catField(c, 'name') || c.name)}</b> <span class="badge ${c.installed ? 'b-green' : 'b-blue'}">${c.installed ? (c.local_only ? (enUI ? 'Installed · Custom' : '已安装 · 自定义') : (enUI ? 'Installed' : '已安装')) : esc(catField(c, 'badge') || (enUI ? 'Not installed' : '未安装'))}</span>${c.custom ? `<span class="badge b-ghost">${enUI ? 'Custom source' : '自定义下载源'}</span>` : ''}${c.installed && c.path ? `<span class="badge b-ghost mono" style="font-size:10px;" title="${esc(c.path)}">${esc(c.path)}</span>` : ''}</div>
            <div class="sub mono" style="font-size:10px;opacity:0.8;margin-top:2px;">${enUI ? 'Install at' : '安装位置'} <code class="mono" style="font-size:10px;">${esc(mgrInstallPath(c))}</code></div>
            <div class="sub mono" style="overflow:hidden;text-overflow:ellipsis;">${esc(c.filename)} · ${c.size_mb != null ? c.size_mb + ' MB' : c.size_gb + ' GB'}</div>
            <div class="sub" style="font-size:11px;line-height:1.45;">${esc(catField(c, 'desc') || c.desc || '')}</div>
          </div>
          ${c.installed ? '' : `
            ${c.ms_repo && c.ms_path ? `<a href="https://www.modelscope.cn/models/${esc(c.ms_repo)}/resolve/master/${esc(c.ms_path)}" target="_blank" rel="noopener" class="btn btn-sm" style="padding:3px 8px;font-size:10.5px;" onclick="event.stopPropagation()">魔搭</a>` : ''}
            ${c.hf_repo && c.hf_path ? `<a href="https://huggingface.co/${esc(c.hf_repo)}/resolve/main/${esc(c.hf_path)}" target="_blank" rel="noopener" class="btn btn-sm" style="padding:3px 8px;font-size:10.5px;" onclick="event.stopPropagation()">HF</a>` : ''}`}
          ${c.custom ? `<button class="btn btn-sm" style="padding:3px 8px;font-size:10.5px;" onclick="event.stopPropagation();jvDeleteCustomLora('${esc(c.id)}')">${enUI ? 'Delete' : '删除'}</button>` : ''}
        </div>`).join('')}
    </div>`;
  }).join('');
  updateModelCheckCount();
}

function jvOpenCustomLoraModal() {
  ['cloraName', 'cloraFilename', 'cloraMsRepo', 'cloraMsPath', 'cloraHfRepo', 'cloraHfPath', 'cloraDesc']
    .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  const sz = document.getElementById('cloraSize'); if (sz) sz.value = '0.5';
  openModal('customLoraModal');
}
async function jvSaveCustomLora() {
  const val = id => (document.getElementById(id)?.value || '').trim();
  const body = {
    name: val('cloraName'), filename: val('cloraFilename'),
    ms_repo: val('cloraMsRepo'), ms_path: val('cloraMsPath'),
    hf_repo: val('cloraHfRepo'), hf_path: val('cloraHfPath'),
    size_gb: Number(val('cloraSize')) || 0.5, desc: val('cloraDesc'),
  };
  try {
    await apiJson('/api/custom-loras', { method: 'POST', body: JSON.stringify(body) });
    closeModal('customLoraModal');
    await loadMgrScan();
    if (typeof renderCatalogList === 'function') renderCatalogList();
    if (typeof loadStatus === 'function') await loadStatus();
    toast(I18n.language === 'en' ? 'LoRA download source added' : '已加入 LoRA 下载列表');
  } catch (e) {
    toast((I18n.language === 'en' ? 'Failed to add LoRA source: ' : '添加失败：') + (e?.message || e));
  }
}
async function jvDeleteCustomLora(id) {
  if (!(await jvConfirm(I18n.t('clora.delTitle') || '删除自定义 LoRA 下载源',
      I18n.t('clora.delDesc') || '仅移除下载源配置，已下载到本地的文件不会被删除。',
      I18n.t('clora.delOk') || '删除', I18n.t('clora.cancel') || '取消'))) return;
  try {
    await apiJson('/api/custom-loras/delete', { method: 'POST', body: JSON.stringify({ id }) });
    modelChecks.delete(id);
    await loadMgrScan();
    if (typeof renderCatalogList === 'function') renderCatalogList();
    if (typeof loadStatus === 'function') await loadStatus();
    toast(I18n.language === 'en' ? 'LoRA source removed' : '已移除自定义 LoRA 下载源');
  } catch (e) { toast(e?.message || e); }
}

let mgrLogCursor = 0;
let mgrPollTimer = null;
let mgrAutoScroll = true;
let mgrLogWheelDown = false;

function mgrSyncJumpBtn() {
  const box = document.getElementById('mgrDlLog');
  if (!box) return;
  box.dataset.atBottom = (box.scrollTop + box.clientHeight >= box.scrollHeight - 4) ? '1' : '0';
}

// 日志行双语：英文态取 data-en，中文态取 data-zh；切语言时 jpRedrawLogs 全量重绘。
function _jpLogText(zh, en, raw, t) {
  const msg = (window.I18n?.language === 'en' && en) ? en : zh;
  return (raw ? msg : `[${t}] ${msg}`);
}
function jpRedrawLogs() {
  const en = window.I18n?.language === 'en';
  document.querySelectorAll('#envLog [data-zh], #mgrDlLog [data-zh], #rmLog [data-zh]').forEach(sp => {
    const zh = sp.getAttribute('data-zh') || '';
    const enTxt = sp.getAttribute('data-en') || zh;
    const raw = sp.getAttribute('data-raw') === '1';
    const t = sp.getAttribute('data-time') || '';
    sp.textContent = _jpLogText(zh, enTxt, raw, t) + '\n';
  });
}

function mgrLog(line) {
  const box = document.getElementById('mgrDlLog');
  if (!box) return;
  const span = document.createElement('span');
  const zh = String(line.msg ?? '');
  const en = String(line.msg_en ?? zh);
  span.setAttribute('data-zh', zh);
  span.setAttribute('data-en', en);
  span.setAttribute('data-raw', '0');
  span.setAttribute('data-time', String(line.t ?? ''));
  span.textContent = _jpLogText(zh, en, false, line.t) + '\n';
  box.appendChild(span);
  if (mgrAutoScroll) box.scrollTop = box.scrollHeight;
  mgrSyncJumpBtn();
}

function mgrJumpLatest() {
  const box = document.getElementById('mgrDlLog');
  if (!box) return;
  box.scrollTop = box.scrollHeight;
  mgrAutoScroll = true;
  mgrSyncJumpBtn();
}

function mgrRenderStatus(s) {
  const en = I18n.language === 'en';
  const bar = document.getElementById('mgrProgressBar');
  const txt = document.getElementById('mgrProgressTxt');
  // 下载全部完成（success）时强制把进度条画满：后端最后一项若为「已存在跳过」
  // 或单线程下载，percent 可能停在残值（约 1/3），这里兜底对齐到 100%。
  const finalPct = (!s.running && s.done_status === 'success') ? 100 : (Math.min(100, Number(s.percent) || 0));
  if (bar) bar.style.width = `${finalPct}%`;
  const mb = n => (Number(n) || 0) / 1024 / 1024;
  if (txt) {
    if (s.running) {
      // Two fixed lines: model name, then progress/speed. Reserve height up front
      // so the panel never jumps when a long model name wraps.
      txt.innerHTML = `<span class="p1" title="${esc(s.current_model || '')}">${esc(s.current_model || '准备中')}</span>` +
        `<span class="p2">${esc(s.phase || '下载中')} · ${Number(s.total_bytes) > 0
          ? `${mb(s.done_bytes).toFixed(0)} / ${mb(s.total_bytes).toFixed(0)} MB · ${(Number(s.percent) || 0).toFixed(1)}%`
          : `${mb(s.done_bytes).toFixed(0)} MB · ${en ? 'size unknown' : '总大小未知'}`} · ${(mb(s.speed)).toFixed(1)} MB/s</span>`;
    } else {
      const line2 = s.done_status === 'success' ? `✓ ${en ? 'Done' : '完成'} ${s.completed.length} ${en ? 'items' : '项'}`
        : s.done_status === 'failed' ? `⚠ ${en ? 'Done' : '完成'} ${s.completed.length} / ${s.failed.length} ${en ? 'failed·resume available' : '项失败，可恢复下载续传'}`
        : s.done_status === 'paused' ? `⏸ ${en ? 'Paused·resume available' : '已暂停，可恢复下载续传'}`
        : s.done_status === 'stopped' ? (en ? 'Stopped' : '已终止') : (en ? 'Ready…' : '服务已就绪…');
      txt.innerHTML = `<span class="p1">${esc(line2)}</span><span class="p2">${esc(s.current_model || '')}</span>`;
    }
  }
  const stopBtn = document.getElementById('mgrDlStop');
  if (stopBtn) stopBtn.classList.toggle('hidden', !s.running);
  const pauseBtn = document.getElementById('mgrDlPause');
  if (pauseBtn) pauseBtn.classList.toggle('hidden', !s.running);
  const resumeBtn = document.getElementById('mgrDlResume');
  if (resumeBtn) resumeBtn.classList.toggle('hidden', !s.can_resume);
  if (Array.isArray(s.logs)) {
    for (const line of s.logs) mgrLog(line);
    mgrLogCursor = Number(s.log_cursor) || mgrLogCursor;
  }
}

async function mgrPollStatus() {
  try {
    const s = await apiJson(`/api/mgr/download/status?since=${mgrLogCursor}`);
    mgrRenderStatus(s);
    const doneCount = Array.isArray(s.completed) ? s.completed.length : 0;
    if (s.running) {
      // 每完成一项就即时刷新所有页面的模型下拉，不等整批下载结束
      if (doneCount > (mgrPollStatus._lastDone || 0)) {
        mgrPollStatus._lastDone = doneCount;
        await loadStatus();
      }
    } else {
      if (mgrPollTimer) { clearInterval(mgrPollTimer); mgrPollTimer = null; }
      mgrPollStatus._lastDone = 0;
      // 下载完成后刷新清单，让已安装项立刻出现路径胶囊与模型下拉
      await loadMgrScan();
      renderCatalogList();
      await loadStatus();
      stBroadcastModelsUpdate();
    }
  } catch (e) { /* 弹窗关闭后轮询自动结束 */ }
}

async function downloadCheckedModels() {
  const ids = (mgrScan?.catalog || []).filter(c => c.role !== 'codecopsd' && modelChecks.has(c.id) && !c.installed).map(c => c.id);
  if (!ids.length) return toast('请先勾选要下载的模型');
  const targetDir = document.getElementById('mgrDownloadTarget')?.value || '';
  try {
    const mirror = document.getElementById('mgrMirror')?.checked !== false;
    await apiJson('/api/mgr/download/start', {
      method: 'POST',
      body: JSON.stringify({ model_ids: ids, target_dir: targetDir, mirror })
    });
    const box = document.getElementById('mgrDlLog');
    if (box) box.textContent = '';
    mgrLogCursor = 0;
    mgrAutoScroll = true;
    mgrPollStatus._lastDone = 0;
    mgrSyncJumpBtn();
    mgrRenderStatus({ running: true, phase: '准备中', percent: 0, logs: [], log_cursor: 0 });
    if (mgrPollTimer) clearInterval(mgrPollTimer);
    mgrPollTimer = setInterval(mgrPollStatus, 500);
    mgrPollStatus();
    toast(`已开始下载 ${ids.length} 项，进度在右侧日志面板`);
  } catch (err) { toast(err.message); }
}

async function stopMgrDownload() {
  try { await apiJson('/api/mgr/download/stop', { method: 'POST' }); toast(I18n.language === 'en' ? 'Terminating download…' : '正在终止下载…'); }
  catch (e) { toast(e.message); }
}

async function pauseMgrDownload() {
  try {
    const r = await apiJson('/api/mgr/download/pause', { method: 'POST' });
    toast(r.ok ? (I18n.language === 'en' ? 'Paused; downloaded parts are kept' : '已暂停，已下载部分会保留')
               : (I18n.language === 'en' ? 'No active download' : '当前没有下载任务'));
    if (r.ok) await mgrPollStatus();
  } catch (e) { toast(e.message); }
}

async function resumeMgrDownload() {
  try {
    await apiJson('/api/mgr/download/resume', { method: 'POST' });
    mgrLogCursor = 0;
    mgrAutoScroll = true;
    mgrSyncJumpBtn();
    mgrRenderStatus({ running: true, phase: I18n.language === 'en' ? 'Resuming…' : '恢复中', percent: 0, logs: [], log_cursor: 0 });
    if (mgrPollTimer) clearInterval(mgrPollTimer);
    mgrPollTimer = setInterval(mgrPollStatus, 500);
    mgrPollStatus();
    toast(I18n.language === 'en' ? 'Resuming from saved parts' : '已从断点恢复下载');
  } catch (e) { toast(e.message); }
}

async function copyMgrLog() {
  const box = document.getElementById('mgrDlLog');
  const text = box?.textContent || '';
  if (!text.trim()) return toast('暂无日志');
  try {
    await navigator.clipboard.writeText(text);
    toast('日志已复制');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(EV('日志已复制', 'Logs copied')); } catch { toast(EV('复制失败', 'Copy failed')); }
    ta.remove();
  }
}

async function browseFolder(targetInputId) {
  try {
    const res = await apiJson('/api/pick-folder', { method: 'POST', headers: { 'Accept-Language': I18n.language } });
    const el = res.path ? document.getElementById(targetInputId) : null;
    if (el) {
      el.value = res.path;
      // 派发事件，让全局设置的自动保存监听感知到目录变更（直接赋 value 不触发 change）。
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  } catch {}
}

let mgrLogWheelBound = false;
/* ---------------------------------------------------------------------------
 * RefMod: list in main dropdown + standalone builder modal
 * ------------------------------------------------------------------------- */
let rmRefs = [];       // [{path, name}]
let rmCursor = 0;
let rmPollTimer = null;
let rmWheelBound = false;

function rmLogLine(line) {
  const box = document.getElementById('rmLog');
  if (!box) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const span = document.createElement('span');
  const zh = String(line.msg ?? '');
  const en = String(line.msg_en ?? zh);
  span.setAttribute('data-zh', zh);
  span.setAttribute('data-en', en);
  span.setAttribute('data-raw', '0');
  span.setAttribute('data-time', String(line.t ?? ''));
  span.textContent = _jpLogText(zh, en, false, line.t) + '\n';
  box.appendChild(span);
  if (nearBottom) box.scrollTop = box.scrollHeight;
}

// 默认名：RefMod_时分秒序号（如 RefMod_21142801）；序号在同一秒重复时顺延，避免重名
let rmAutoName = '';
function makeRefmodDefaultName() {
  const d = new Date();
  const stamp = [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map(n => String(n).padStart(2, '0')).join('');
  const prefix = 'RefMod_' + stamp;
  const names = new Set((window._refmodItems || []).map(x => x.name));
  let seq = 1;
  while (names.has(prefix + String(seq).padStart(2, '0'))) seq++;
  return prefix + String(seq).padStart(2, '0');
}

function openRefmodModal() {
  rmRefs = [];
  rmCursor = 0;
  rmRenderRefs();
  const logBox = document.getElementById('rmLog');
  if (logBox) logBox.textContent = I18n.language === 'en'
    ? '[Ready] Upload at least 1 reference image (more is slower); drag to reorder.\n[Note] The preview takes up to 4 images, joined edge-to-edge with no borders (long edge <= 600) for identification only; the generated file appears instantly in the main RefMod dropdown.\n'
    : '[就绪] 上传至少 1 张参考图（越多越慢），拖动可调整顺序。\n[提示] 预览图最多取前 4 张、按图片方向无缝拼接（长边不超过 600），仅用于辨认；生成的文件可在主界面 RefMod 下拉里立即选用。\n';
  const nameEl = document.getElementById('rmName');
  if (nameEl && (!nameEl.value.trim() || nameEl.value.trim() === rmAutoName)) {
    rmAutoName = makeRefmodDefaultName();
    nameEl.value = rmAutoName;
  }
  document.getElementById('rmBuildBtn')?.classList.remove('hidden');
  document.getElementById('rmStopBtn')?.classList.add('hidden');
  const state = document.getElementById('rmState');
  if (state) state.textContent = '就绪';
  openModal('refmodModal');
  if (!rmWheelBound) {
    logBox?.addEventListener('wheel', () => {}, { passive: true });
    rmWheelBound = true;
  }
}

let _rmDragFrom = -1;
function rmRenderRefs() {
  const box = document.getElementById('rmRefList');
  if (!box) return;
  box.innerHTML = rmRefs.map((r, i) => `
    <div class="rm-ref-cell" draggable="true" data-idx="${i}" title="${esc(r.name)} · 拖动调整顺序"
         ondragstart="rmDragStart(event,${i})" ondragover="rmDragOver(event,${i})" ondrop="rmDrop(event,${i})" ondragend="rmDragEnd(event)">
      <img src="${esc(r.url || '')}" alt="" />
      <span class="rm-ref-idx">${i + 1}</span>
      <button type="button" class="rm-ref-x" onclick="event.stopPropagation();rmRemoveRef(${i})" title="移除">×</button>
    </div>`).join('') || '<div class="sub">还没有参考图，点「上传图片」添加。</div>';
  const cnt = document.getElementById('rmRefCount');
  if (cnt) cnt.textContent = `${rmRefs.length} 张`;
}
function rmDragStart(e, i) { _rmDragFrom = i; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(i)); } catch (_) {} }
function rmDragOver(e, i) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; document.querySelectorAll('#rmRefList .rm-ref-cell').forEach(c => c.classList.remove('dragover')); e.currentTarget.classList.add('dragover'); }
function rmDrop(e, i) {
  e.preventDefault();
  const from = _rmDragFrom;
  if (from < 0 || from === i) return;
  const item = rmRefs.splice(from, 1)[0];
  rmRefs.splice(i, 0, item);
  _rmDragFrom = -1;
  rmRenderRefs();
}
function rmDragEnd() { _rmDragFrom = -1; document.querySelectorAll('#rmRefList .rm-ref-cell').forEach(c => c.classList.remove('dragover')); }

async function rmPickFiles(input) {
  const files = Array.from(input.files || []);
  input.value = '';
  for (const f of files) {
    try {
      // 上传必须走 multipart/form-data；apiJson 会强制 application/json，导致后端解析失败。
      const form = new FormData();
      form.append('file', f);
      const resp = await fetch('/api/upload', { method: 'POST', body: form });
      const res = await resp.json();
      if (!resp.ok) throw new Error(apiErrText(res.detail, '上传失败'));
      rmRefs.push({ path: res.path, name: res.orig_name || res.filename || f.name, url: res.url || '', size: '' });
      rmRenderRefs();
    } catch (e) { toast('上传失败：' + e.message); }
  }
}

function rmRemoveRef(i) { rmRefs.splice(i, 1); rmRenderRefs(); }
function rmClearRefs() { rmRefs = []; rmRenderRefs(); }
async function rmPickMask() {
  try {
    const res = await apiJson('/api/pick-file', { method: 'POST' });
    if (res.path) { const el = document.getElementById('rmMask'); if (el) el.value = res.path; }
  } catch (e) { toast(e.message); }
}
async function rmOpenFolder() {
  try { await apiJson('/api/refmods/open-folder', { method: 'POST' }); }
  catch (e) { toast(e.message); }
}
async function rmCopyLog() {
  const t = document.getElementById('rmLog')?.textContent || '';
  if (!t.trim()) return toast(EV('暂无日志', 'No logs yet'));
  try {
    await navigator.clipboard.writeText(t);
    toast(EV('日志已复制', 'Logs copied'));
  } catch {
    const ta = document.createElement('textarea');
    ta.value = t; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(EV('日志已复制', 'Logs copied')); } catch { toast(EV('复制失败', 'Copy failed')); }
    ta.remove();
  }
}

async function rmPoll() {
  try {
    const s = await apiJson('/api/refmods/status?since=' + rmCursor);
    rmCursor = s.log_cursor || 0;
    (s.logs || []).forEach(rmLogLine);
    const state = document.getElementById('rmState');
    if (state) state.textContent = s.running ? (s.phase || '制作中…') : ({ success: '制作完成', failed: '制作失败', stopped: '已停止' }[s.done_status] || '就绪');
    if (!s.running && s.done_status && s.done_status !== 'idle') {
      if (rmPollTimer) { clearInterval(rmPollTimer); rmPollTimer = null; }
      document.getElementById('rmBuildBtn')?.classList.remove('hidden');
      document.getElementById('rmStopBtn')?.classList.add('hidden');
      await loadRefmods();
      if (s.built_name) {
        const sel = document.getElementById('stRefmod');
        if (sel) { sel.value = s.built_name; stOnRefmod(); }
        toast('RefMod「' + s.built_name + '」已做好并选中');
      }
    }
  } catch (e) { /* keep polling */ }
}

async function rmBuild() {
  if (!rmRefs.length) return toast('请先上传至少一张参考图');
  const name = (document.getElementById('rmName')?.value || '').trim();
  if (!name) return toast('请填写名称（英文/数字）');
  const mp = Math.max(0.1, Math.min(8, Number(document.getElementById('rmMp')?.value) || 1.0));
  const mpSpec = `${mp}mp`;
  const body = {
    refs: rmRefs.map(r => r.path),
    ref_sizes: rmRefs.map(() => mpSpec),
    name,
    dtype: document.getElementById('rmDtype')?.value || 'f16',
    concept: document.getElementById('rmConcept')?.value || '',
    retention: document.getElementById('rmRetention')?.value || '',
    description: document.getElementById('rmDesc')?.value || '',
    mask: document.getElementById('rmMask')?.value || '',
    frames: Number(document.getElementById('rmFrames')?.value || 0),
    size: (document.getElementById('rmSize')?.value || '').trim() || mpSpec,
    max_seconds: Number(document.getElementById('rmMaxSec')?.value || 0),
  };
  const logBox = document.getElementById('rmLog');
  if (logBox) logBox.textContent = '';
  rmCursor = 0;
  try {
    await apiJson('/api/refmods/build', { method: 'POST', body: JSON.stringify(body) });
    document.getElementById('rmBuildBtn')?.classList.add('hidden');
    document.getElementById('rmStopBtn')?.classList.remove('hidden');
    if (rmPollTimer) clearInterval(rmPollTimer);
    rmPollTimer = setInterval(rmPoll, 600);
    rmPoll();
  } catch (e) { toast(e.message); }
}

async function rmStop() {
  try { await apiJson('/api/refmods/stop', { method: 'POST' }); } catch (e) { toast(e.message); }
}

let stRefmodRowsState = [{ name: '', strength: 1.0 }];  // 多行 RefMod：每行可独立选一个已制作模块并设强度
const RM_IMG_ICON = '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9" r="1.6"/><path d="M21 15l-5-5L5 20"/></svg>';
// RefMod 概念类型的中文显示名（未列出的值原样显示）
const RM_CONCEPT_ZH = {
  generic: '通用', identity: '身份', character: '角色', pose_motion: '姿态动作',
  clothing: '服装', background: '背景', style: '风格', object: '物体道具',
  voice: '声音', singing: '演唱', music_style: '音乐风格', sound_fx: '音效', ambience: '环境音'
};
// 卡片第二行的「类型 · 说明」文本；都没有时给出正向引导
function stRefmodMetaText(item) {
  if (!item) return '选一个 RefMod 后显示类型与说明';
  const type = item.concept ? (RM_CONCEPT_ZH[item.concept] || item.concept) : '';
  const desc = item.description || '';
  return [type, desc].filter(Boolean).join(' · ') || '未填写类型与说明';
}

async function loadRefmods() {
  try {
    const res = await apiJson('/api/refmods');
    const items = res.items || [];
    window._refmodItems = items;
    stRenderRefmodRows();
  } catch (e) { /* status not ready */ }
}

/* ---- RefMod 管理：列表 / 重命名 / 删除 ---- */
const RMT = s => (window.I18n?.text) ? window.I18n.text(s) : s;
const RM_TRASH_ICON = '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>';
function rmMgrThumbHtml(it) {
  return it && it.thumb
    ? `<img src="${esc(it.thumb)}" alt="" />`
    : RM_IMG_ICON;
}
