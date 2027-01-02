function envRenderRepairProgress(p) {
  if (!p) return;
  const wrap = document.getElementById('envDlProgressWrap');
  const bar = document.getElementById('envDlProgressBar');
  const txt = document.getElementById('envDlProgressTxt');
  if (!wrap) return;
  const active = !!p.active;
  wrap.hidden = !active;
  if (!active) return;
  const pct = Math.min(100, Number(p.percent) || 0);
  if (bar) bar.style.width = `${pct}%`;
  const mb = n => (Number(n) || 0) / 1024 / 1024;
  const total = Number(p.total) || 0;
  const done = mb(p.done);
  const en = window.I18n?.language === 'en';
  if (txt) {
    txt.innerHTML = `<span class="p1">${esc(p.file || (en ? 'Dependency download' : '依赖下载'))}</span>` +
      `<span class="p2">${en ? 'Downloading' : EV('下载中', 'Downloading')} · ${total > 0
        ? `${done.toFixed(0)} / ${mb(total).toFixed(0)} MB · ${pct.toFixed(1)}%`
        : `${done.toFixed(0)} MB`} · ${Number(p.speed || 0).toFixed(1)} MB/s</span>`;
  }
}

async function envPollRepair() {
  try {
    const s = await apiJson('/api/env/repair/status?since=' + envRepairCursor);
    envRepairCursor = s.log_cursor || 0;
    (s.logs || []).forEach(envLogLine);
    if (s.progress) envRenderRepairProgress(s.progress);
    if (!s.running && s.done_status && s.done_status !== 'idle') {
      envRepairRunning = false;
      if (envRepairTimer) { clearInterval(envRepairTimer); envRepairTimer = null; }
      document.getElementById('envRepairStop')?.classList.add('hidden');
      envRenderRepairProgress({ active: false });
      if (s.done_status === 'success') {
        // 从检测面板发起的补齐：回面板重测 → 显示「环境完整」→ 弹恭喜窗
        if (envRepairAfterCheck) {
          envRepairAfterCheck = false;
          toast(EV('依赖补齐成功，正在复检环境…', 'Dependencies installed, rechecking environment...'));
          envCheckFromEngine = true;
          document.getElementById('envCheckModal')?.classList.add('open');
          await envRunCheck();
          envShowSuccessModal();  // 补齐成功后进主界面
        } else {
          toast(EV('依赖补齐成功，环境已就绪', 'Dependencies installed, environment ready'));
          await envRefreshEngineCard();
        }
      } else {
        // 失败/停止：友好提示，可再次检测→补齐重试
        envRepairAfterCheck = false;
        const why = s.done_status === 'stopped' ? EV('已停止补齐', 'Repair stopped') : EV('部分依赖安装失败', 'Some dependencies failed to install');
        toast(why + EV('，可再次点「环境检测」→「一键补齐缺失依赖」重试', '. Click Environment Check then Install missing dependencies to retry'));
        envCheckFromEngine = false;
        document.getElementById('envCheckModal')?.classList.add('open');
        await envRunCheck();
      }
    }
  } catch (e) { /* keep polling */ }
}

async function envStopRepair() {
  try { await apiJson('/api/env/repair/stop', { method: 'POST' }); } catch (e) { toast(e.message); }
}

async function envCopyLog() {
  const t = document.getElementById('envLog')?.textContent || '';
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

function escHtml(s) { return String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

async function browseEnvPath(inputId) {
  try {
    const res = await apiJson('/api/pick-folder', { method: 'POST' });
    if (res.path) document.getElementById(inputId).value = res.path;
  } catch {}
}

async function browseEnvFile(inputId) {
  try {
    const res = await apiJson('/api/pick-file', { method: 'POST' });
    if (res.path) {
      document.getElementById(inputId).value = res.path;
      // 选好 tela.exe 即自动锁定并识别（成功则弹庆祝窗）
      if (inputId === 'envTelaExeInput') await envApplyTelaPath();
    }
  } catch {}
}

function maybeShowEnvWizard(status) {
  if (status?.config?.onboarding_done) return;
  openEnvWizard(false);
}

/* ================= 统一工作台交互 ================= */
const stSlots = { image: [], video: [], audio: [] };        // each: {path,url,name} —— 当前视频片段·当前模式的视图
// 素材格容量：图像 9→27、视频/音频 3→16；基础九宫格常驻主 UI，超出部分进悬浮面板。
const ST_CAP_RANGE = { image: { base: 9, max: 27 }, video: { base: 3, max: 16 }, audio: { base: 3, max: 16 } };
const stSlotCaps = { image: 9, video: 3, audio: 3 };
const ST_EXTRA_KINDS = ['image', 'video', 'audio'];   // 三个独立附加面板
const ST_EXTRA_COUNT = 12;                            // 每个附加面板固定 12 格（图像 Picture10-21，视频/音频 4-15，上限16留1格不填满）
const ST_ONLY_REF_KEY = 'jvOnlyRefInject';            // 「仅注入提示词引用的素材」开关持久化
function stOnlyRefOn() { return document.getElementById('stOnlyRefInject')?.checked === true; }
function stOnOnlyRefToggle() {
  try { localStorage.setItem(ST_ONLY_REF_KEY, stOnlyRefOn() ? '1' : '0'); } catch {}
  stRenderSlots();   // 刷新引用高亮
  stSaveWorkbench?.(state.video.activeShot || 0);
}
function stOnlyRefRestore() {
  let on = false;
  try { on = localStorage.getItem(ST_ONLY_REF_KEY) === '1'; } catch {}
  const el = document.getElementById('stOnlyRefInject');
  if (el) el.checked = on;
}
const stMedia = [];                                          // imported media library items
let stRefMode = 't2v';                                       // t2v 文生 | fl 首尾帧 | ref 参考生成
/* 每个视频片段独立工作台：素材格（按模式分开）、提示词、参考模式。切换视频片段/模式都从这里 save/restore，保证不丢。 */
const stShotWorkbench = [];
function stBlankWorkbench() {
  return {
    refMode: 'ref',
    modeSlots: {
      ref: { image: [], video: [], audio: [] },
      fl: { image: [], video: [], audio: [] }
    },
    prompt: '', promptRich: ''
  };
}
function stEnsureWorkbench(n) {
  while (stShotWorkbench.length < n) stShotWorkbench.push(stBlankWorkbench());
}
function stCloneSlots() {
  return {
    image: stSlots.image.map(x => ({ ...x })),
    video: stSlots.video.map(x => ({ ...x })),
    audio: stSlots.audio.map(x => ({ ...x }))
  };
}
function stSaveWorkbench(i) {
  i = i || 0;
  stEnsureWorkbench(i + 1);
  const w = stShotWorkbench[i];
  w.refMode = stRefMode;
  w.modeSlots[stRefMode] = stCloneSlots();
  const ta = document.getElementById('stPrompt'), rich = document.getElementById('stPromptRich');
  w.prompt = ta?.value || '';
  // 只存 <Picture N> 序号文本；跨机器打开时用本机素材重建标签，杜绝对方文件名/缩略图 URL 残留。
  w.promptRich = rich ? stPromptRichToText() : '';
  if (state.video.shots?.[i]) state.video.shots[i].prompt = w.prompt;
  stPersistWorkbench();
  // 工作台变更（素材增删、视频片段、提示词、参考模式等）同步进临时工作流缓存。
  // wfSnapshot 采集期间会再次进入这里，用全局标志抑制重入，避免无限循环。
  if (typeof wfPersistTemp === 'function') wfPersistTemp();
}
function stLoadWorkbench(i) {
  i = i || 0;
  stEnsureWorkbench(i + 1);
  const w = stShotWorkbench[i];
  stRefMode = (w.refMode === 'fl') ? 'fl' : 'ref';
  const src = w.modeSlots[stRefMode] || { image: [], video: [], audio: [] };
  stSlots.image = (src.image || []).map(x => ({ ...x }));
  stSlots.video = (src.video || []).map(x => ({ ...x }));
  stSlots.audio = (src.audio || []).map(x => ({ ...x }));
  const ta = document.getElementById('stPrompt'), rich = document.getElementById('stPromptRich');
  if (ta) ta.value = w.prompt || '';
  // w.promptRich 可能是旧版带文件名 HTML，抽取成序号文本再交给标签高亮用当前素材重建。
  if (rich) rich.textContent = stPromptHtmlToText(w.promptRich || w.prompt || '');
  if (state.video.shots?.[i]) state.video.shots[i].prompt = w.prompt || '';
  if (typeof stRefreshPromptTags === 'function') stRefreshPromptTags();
  if (typeof stSyncShotTransitionUI === 'function') stSyncShotTransitionUI();
  if (typeof stRichReset === 'function') stRichReset('shot'); // 切换视频片段：重置该视频片段撤销历史
}
let _stWbPersistTimer = null;
function stPersistWorkbench() {
  clearTimeout(_stWbPersistTimer);
  _stWbPersistTimer = setTimeout(() => {
    try {
      const data = stShotWorkbench.map(w => ({
        refMode: w.refMode,
        modeSlots: {
          ref: { image: w.modeSlots.ref.image.map(x=>x.path), video: w.modeSlots.ref.video.map(x=>x.path), audio: w.modeSlots.ref.audio.map(x=>x.path) },
          fl: { image: w.modeSlots.fl.image.map(x=>x.path), video: w.modeSlots.fl.video.map(x=>x.path), audio: w.modeSlots.fl.audio.map(x=>x.path) }
        },
        prompt: w.prompt, promptRich: w.promptRich
      }));
      localStorage.setItem('jvWorkbench', JSON.stringify({ shots: state.video.shots?.length || 1, active: state.video.activeShot || 0, data }));
    } catch (e) {}
  }, 300);
}
function stRestoreWorkbench() {
  try {
    const raw = JSON.parse(localStorage.getItem('jvWorkbench') || 'null');
    if (!raw?.data?.length) return false;
    const byPath = new Map((galleryItems || []).map(x => [x.path, x]).concat(stMedia.map(x => [x.path, x])));
    raw.data.forEach((d, i) => {
      const w = stBlankWorkbench();
      w.refMode = d.refMode === 'fl' ? 'fl' : 'ref';
      const refill = (slots, paths) => {
        (paths || []).forEach(p => { const it = byPath.get(p); if (it) slots.push({ path: p, url: it.url || '', name: it.name || '', media_type: it.media_type || it.kind || '', w: it.w || 0, h: it.h || 0 }); });
      };
      refill(w.modeSlots.ref.image, d.modeSlots?.ref?.image); refill(w.modeSlots.ref.video, d.modeSlots?.ref?.video); refill(w.modeSlots.ref.audio, d.modeSlots?.ref?.audio);
      refill(w.modeSlots.fl.image, d.modeSlots?.fl?.image); refill(w.modeSlots.fl.video, d.modeSlots?.fl?.video); refill(w.modeSlots.fl.audio, d.modeSlots?.fl?.audio);
      w.prompt = d.prompt || ''; w.promptRich = d.promptRich || '';
      stShotWorkbench[i] = w;
    });
    return true;
  } catch (e) { return false; }
}
const stLoras = [{ file: 'auto', strength: 1.0 }];
const ST_IMG_KEYS = ['1','2','3','4','5','6','7','8','9'];
const ST_VID_KEYS = ['q','w','e'];
const ST_AUD_KEYS = ['a','s','d'];

function stFillSelect(el, options, selected) {
  if (!el) return;
  // 动态 option 文本在写入 DOM 前就翻成当前语言，避免依赖 MutationObserver 的
  // 时序（首屏 stFill* 系列可能早于 observer 挂载，导致英文态残留中文）。
  const loc = t => (window.I18n?.text) ? window.I18n.text(t) : t;
  el.innerHTML = options.map(o => {
    const v = typeof o === 'string' ? o : o.v;
    const t = typeof o === 'string' ? o : o.t;
    return `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(loc(t))}</option>`;
  }).join('');
}

/* 本次启动会话内的页面位置记忆（纯内存，不写 localStorage / sessionStorage）：
   打开前端默认停在「新手模式」顶部；切到其他玩法再切回时还原上次停留位置；
   刷新或关闭网页后内存态清空，重新从默认页顶部开始记录。 */
const _stPageScroll = {};
let _stCurPage = 'newbie';
let _stPageScrollBound = false;
function stSavePageScroll(page) {
  const main = document.getElementById('stMain');
  if (main && page) _stPageScroll[page] = main.scrollTop;
}
function stRestorePageScroll(page, waitFrames = 2) {
  const main = document.getElementById('stMain');
  if (!main || !page || page === 'upscale') return;
  const apply = () => {
    // 目标页已切为 display:block、布局稳定后再还原：此前在隐藏页上设 scrollTop
    // 会被 clamp 成 0，导致切回时总从顶部开始。
    const target = Math.max(0, Number(_stPageScroll[page]) || 0);
    const maxScroll = Math.max(0, main.scrollHeight - main.clientHeight);
    main.scrollTop = Math.min(target, maxScroll);
  };
  if (waitFrames <= 0) apply();
  else if (waitFrames === 1) requestAnimationFrame(apply);
  else requestAnimationFrame(() => requestAnimationFrame(apply));
}
function stBindPageScrollMemory() {
  if (_stPageScrollBound) return;
  const main = document.getElementById('stMain');
  if (!main) return;
  _stPageScrollBound = true;
  main.addEventListener('scroll', () => {
    if (_stCurPage && _stCurPage !== 'upscale') _stPageScroll[_stCurPage] = main.scrollTop;
    if (typeof stSpGuidePosition === 'function') stSpGuidePosition();
  }, { passive: true });
  window.addEventListener('resize', () => {
    if (typeof stSpGuidePosition === 'function') stSpGuidePosition();
  });
}
function stSwitchPage(page) {
  // 首启环境配置流程未完成（body.jv-firstrun-env）时锁定主界面：
  // 任何默认页设置或切页调用都不能绕过「先配置环境、装好引擎」的首启流程。
  if (document.body.classList.contains('jv-firstrun-env')) return;
  const main = document.getElementById('stMain');
  const isUp = page === 'upscale';
  stBindPageScrollMemory();
  stSavePageScroll(_stCurPage);
  const prevPageBeforeSwitch = _stCurPage;
  _stCurPage = page;
  if (main) {
    // 人物替换页按窗口高度撑满，底部不留多余空白。
    main.classList.toggle('st-main-swap-fit', page === 'swap');
    main.classList.toggle('st-main-newbie-fit', page === 'newbie');
  }
  document.body.classList.toggle('jv-page-newbie', page === 'newbie');
  if (prevPageBeforeSwitch === 'newbie' && page !== 'newbie') {
    try { document.getElementById('jvNbOutVideo')?.pause(); } catch (_) {}
  }
  const navPage = page === 'swap' ? 'special' : page;
  // 离开其他玩法页时恢复悬浮条并收起首次说明蒙版（锁定态只在其他玩法页蒙版显示时生效）。
  if (page !== 'swap') {
    if (typeof stWipLockDock === 'function') stWipLockDock(false);
    if (typeof stSpCloseGuide === 'function') stSpCloseGuide();
  }
  document.querySelectorAll('#stNav .st-nav-btn[data-page]').forEach(b => {
    b.classList.toggle('active', b.dataset.page === navPage);
  });
  document.querySelectorAll('#stMain .st-page').forEach(p => {
    p.classList.toggle('active', !isUp && p.id === 'stPage' + page.charAt(0).toUpperCase() + page.slice(1));
  });
  // 独立超分页（#upscaleView 在 jvShell 之外，靠 fixed 定位覆盖主区）。
  const upView = document.getElementById('upscaleView');
  if (upView) upView.classList.toggle('hidden', !isUp);
  // 离开对应页面时收起该页的提示蒙版（蒙版只属于所在页面，不跨页残留）。
  if (!isUp) document.getElementById('upNoticeModal')?.classList.remove('open');
  if (page !== 'image') document.getElementById('imgNoticeModal')?.classList.remove('open');
  const side = document.getElementById('stSide');
  if (side) side.classList.toggle('hidden', isUp || page === 'assets' || page === 'newbie');
  if (page === 'assets') stRenderAssets();
  if (page === 'logs' && typeof stLoadLogs === 'function') stLoadLogs();
  if (page === 'newbie') {
    task = 'video';
    if (typeof jvNbOnEnter === 'function') jvNbOnEnter();
  }
  if (isUp) {
    task = 'upscale';
    if (typeof stSyncUpscaleUI === 'function') stSyncUpscaleUI();
    if (typeof renderUpscaleModelStatus === 'function') renderUpscaleModelStatus();
    schedulePreview(true);
    if (typeof stMaybeShowUpNotice === 'function') stMaybeShowUpNotice();
  }
  if (page === 'swap') {
    task = 'swap';
    if (typeof swFillModelOptions === 'function') swFillModelOptions();
    // 静默同步旧 UI 默认链路，不触发显存策略/兼容下拉/预览联动，避免切页改写其他参数。
    if (typeof swSetEngine === 'function') swSetEngine('ref2va', { silent: true, preserveMp: true, preserveCkpt: true });
    if (typeof swFillFromState === 'function') swFillFromState();
    if (typeof stWipRestore === 'function') stWipRestore();
    // 同步玩法标签图标与悬浮栏生成按钮（按当前 stSpCurPane，默认人物替换）。
    if (typeof stSpSwitch === 'function') stSpSwitch(window.stSpCurPane || 'swap');
  }
  if (page === 'image') {
    task = 'image';
    stSyncImage();
    stRenderImgMedia();
    stRenderImgRefs();
    if (typeof stMaybeShowImageNotice === 'function') stMaybeShowImageNotice();
  }
  if (page === 'video') {
    // 之前缺此分支：从超分/图像页切回视频生成时 task 仍是旧值，
    // 预览与页面状态按旧 task 走，造成「标签显示视频生成但页面空白/错乱」。
    task = 'video';
    if (typeof schedulePreview === 'function') schedulePreview(true);
  }
  // 右侧栏随当前页刷新（图像生成页只保留图像作品，其余页展示全部）。
  if (typeof stRenderSide === 'function') stRenderSide();
  // 悬浮滚动按钮：按页恢复各自位置（每页独立记忆、互不影响）。
  if (typeof window.jvDockApplyPage === 'function') window.jvDockApplyPage(page);
  // 页面激活 + 上述渲染完成后再还原本页滚动位置。
  stRestorePageScroll(page);
}

let _lastPlatoHintTe = { vid: '', img: '' };
function stOnModelChange() {
// 切换视频底座后，"匹配当前底座"LoRA 分组必须实时重算。
if (typeof stRefreshLoraGroups === 'function') stRefreshLoraGroups();
// DiT 精度门禁必须跟着当前底座刷新：int4 底座只放行 w4a8(INT4)、int8 底座只放行 int8。
// refreshCompatibilitySelects 内部的 fill 会保留已选精度，仅当该精度被门禁禁用时才回退 auto。
if (typeof refreshCompatibilitySelects === 'function') refreshCompatibilitySelects();
if (typeof stSyncPlatoKeyUI === 'function') stSyncPlatoKeyUI();
// 精度/底座会改变自动分段档位（INT8 更保守），必须重新请求预览让时间轴所见即所得。
if (typeof schedulePreview === 'function') schedulePreview();
}

/* ---------- 专业模式「VAE 模型」设置 ---------- */
let stVaeInfo = null;
function stVaeCatalogLists() {
  const cat = (appStatus?.models?.catalog || []).filter(c => c && c.category === 'vae' && c.installed);
  const pick = re => cat.filter(c => re.test(String(c.id || '')) || re.test(String(c.filename || '')))
    .map(c => ({ filename: c.matched_file || c.filename || '', size_gb: c.size_gb }));
  return { video: pick(/video_vae/i), audio: pick(/audio_vae/i) };
}
function stVaeFillSelect(selId, list) {
  const el = document.getElementById(selId);
  if (!el) return;
  const prev = el.value || 'auto';
  const autoTxt = (window.I18n?.t ? I18n.t('stVae.auto') : '自动（默认）');
  const html = `<option value="auto">${esc(autoTxt)}</option>` + (list || []).map(it => {
    const fn = String(it.filename || '').trim();
    if (!fn) return '';
    const size = it.size_gb != null ? ` · ${it.size_gb}G` : '';
    return `<option value="${esc(fn)}">${esc(fn + size)}</option>`;
  }).join('');
  el.innerHTML = html;
  el.value = [...el.options].some(o => o.value === prev) ? prev : 'auto';
}
function stPopulateVaeSelects(lists) {
  const data = lists || stVaeCatalogLists();
  stVaeFillSelect('stVaeVideo', data.video || []);
  stVaeFillSelect('stVaeAudio', data.audio || []);
}
function stRenderVaeWarn() {
  const box = document.getElementById('stVaeWarn');
  const tx = document.getElementById('stVaeWarnText');
  if (!box || !tx) return;
  const vSel = document.getElementById('stVaeVideo');
  const aSel = document.getElementById('stVaeAudio');
  const vHas = !!(vSel && vSel.options.length > 1);
  const aHas = !!(aSel && aSel.options.length > 1);
  const missing = [];
  if (!vHas) missing.push(I18n.t('stVae.warnVideo'));
  if (!aHas) missing.push(I18n.t('stVae.warnAudio'));
  if (!missing.length) { box.classList.add('hidden'); tx.textContent = ''; return; }
  const en = window.I18n?.language === 'en';
  tx.textContent = I18n.t('stVae.warnTitle') + (en ? ': ' : '：') + missing.join(en ? '; ' : '，') + (en ? '. ' : '。') + I18n.t('stVae.warnSuffix');
  box.classList.remove('hidden');
}
async function stOpenVaeModal() {
  stPopulateVaeSelects(stVaeCatalogLists());
  stRenderVaeWarn();
  openModal('stVaeModal');
  try {
    const info = await apiJson('/api/models/vaes');
    stVaeInfo = info || {};
    stPopulateVaeSelects({ video: info?.video || [], audio: info?.audio || [] });
    stRenderVaeWarn();
  } catch (_) {}
}
function stOnVaeChange() {
  if (typeof schedulePreview === 'function') schedulePreview();
  if (typeof wfSetDirty === 'function') wfSetDirty(true);
}
function stVaeOpenModelMgr() {
  closeModal('stVaeModal');
  openModal('modelsModal');
}
function stVaeOpenModelMgrFromPref() {
  closeModal('preflightModal');
  openModal('modelsModal');
}
document.addEventListener('i18n:change', () => {
  if (typeof stPopulateVaeSelects === 'function') stPopulateVaeSelects(stVaeInfo ? { video: stVaeInfo.video || [], audio: stVaeInfo.audio || [] } : undefined);
  if (typeof stRenderVaeWarn === 'function') stRenderVaeWarn();
});

// ---- 引擎能力探测：按 Tela 实际支持的采样器/参数渲染 UI ----
let stEngineCaps = null;  // GET /api/env/engine/capabilities 的结果

async function stLoadEngineCapabilities() {
  try {
    const caps = await apiJson('/api/env/engine/capabilities');
    stEngineCaps = caps;
    stApplyCapabilityUI(caps);
    return caps;
  } catch (e) {
    // 探测失败：保持控件全部可见（与静态兜底表一致），不阻断使用。
    stEngineCaps = null;
    return null;
  }
}

function stApplyCapabilityUI(caps) {
  const features = (caps && caps.features) || {};
  const card = document.getElementById('stCompatCard');
  if (card) {
    const source = caps?.source || 'static';
    const behind = !!caps?.behind_dev;
    const hint = document.getElementById('stCompatHint');
    if (hint) {
      const ver = caps?.version || '?';
      const en = (window.I18n?.language === 'en');
      const sm75 = !!(caps?.sm75 || (caps?.profile && caps.profile.sm75));
      if (sm75) {
        hint.textContent = en
          ? `sm75 community build Tela ${ver} · 20-series only (official builds lack sm_75 kernels)`
          : `sm75 社区编译引擎 Tela ${ver} · 用于 20 系显卡（官方包未编 sm_75 内核）`;
      } else {
        const srcTxt = en ? (source === 'probe' ? 'Detected engine' : 'Static fallback') : (source === 'probe' ? '已探测引擎' : '静态兜底');
        hint.textContent = `${srcTxt} Tela ${ver}`
          + (behind ? (en ? ' · version behind, upgrade to enable all parameters' : ' · 版本落后，建议升级以启用全部参数') : '');
      }
    }
    // 每个 [data-cap] 字段（含已移出高级参数卡片的控件）：引擎不支持则隐藏；探测不到 caps 时全部显示。
    document.querySelectorAll('[data-cap]').forEach(el => {
      const cap = el.getAttribute('data-cap');
      el.style.display = (caps && features[cap] === false) ? 'none' : '';
    });
    const anyVisible = Array.from(card.querySelectorAll('[data-cap]')).some(el => el.style.display !== 'none');
    card.style.display = anyVisible ? '' : 'none';
  }
  if (typeof stSyncPlatoKeyUI === 'function') stSyncPlatoKeyUI();
  // 采样器下拉按引擎真实列表重建，保留用户当前值（不支持则回落 auto）。
  const samplers = Array.isArray(caps?.samplers) && caps.samplers.length
    ? caps.samplers : ['auto', 'euler', 'lcm', 'piflow'];
  ['stSampler', 'stImgSampler'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const keep = sel.value;
    const opts = ['auto', ...samplers.filter(s => s !== 'auto')];
    sel.innerHTML = opts.map(v => `<option value="${v}">${v === 'auto' ? (window.I18n?.language === 'en' ? 'Auto' : '自动') : v}</option>`).join('');
    sel.value = opts.includes(keep) ? keep : 'auto';
  });
  if (typeof stSyncLatentModeByShots === 'function') stSyncLatentModeByShots();
  const extCard = document.getElementById('stExtendCard');
  if (extCard) extCard.style.display = (features.extend === false && features.prefix_noise_aug === false) ? 'none' : '';
  if (typeof stOnExtendChange === 'function') stOnExtendChange();
}

function stOnCompatChange() { /* 兼容参数即时生效，无需额外联动 */ }

// 视频续写卡片：按「后向/前向续写 + 过渡帧数」实时给出大白话说明，切语言时同步重绘。
function stOnExtendChange() {
  const note = document.getElementById('stExtendNote');
  if (!note) return;
  const path = (document.getElementById('stExtendPath')?.value || '').trim();
  const dir = document.getElementById('stExtendDirection')?.value === 'before' ? 'before' : 'after';
  const n = Math.max(1, Math.floor(Number(document.getElementById('stExtendFrames')?.value) || 39));
  const tr = k => (window.I18n?.t) ? window.I18n.t(k) : k;
  note.textContent = !path ? tr('stExtendNoteIdle')
    : (dir === 'after' ? tr('stExtendNoteAfter') : tr('stExtendNoteBefore')).replace('{n}', String(n));
  if (typeof stOnCompatChange === 'function') stOnCompatChange();
}

// *0.5.24 Latent 两段放大：模式切换联动子行显隐 + 模型下拉填充（从 catalog 的 latent_upscaler 角色）。
// *二级联动：模式=refine 只列 TaoMate 专用上采样器；split/upscale 只列 SelfLift 系（含锐化版）。
// 判定依据：TaoMate 上采样器 = taomate_* 或 upsampler.safetensors；其余 latent_upscaler 归 SelfLift 系。
function stLatentKindOf(c) {
  const id = (c.id || '').toLowerCase(), fn = (c.filename || '').toLowerCase();
  return (id.includes('taomate') || fn === 'upsampler.safetensors' || fn.includes('taomate')) ? 'taomate' : 'selflift';
}
function stFillLatentModels(prefer) {
  const sel = document.getElementById('stLatentModel');
  if (!sel) return;
  // appStatus 是模块级 let（非 window 属性），必须直接引用。
  const cat = ((typeof appStatus !== 'undefined' ? appStatus?.models?.catalog : null) || (typeof mgrScan !== 'undefined' ? mgrScan?.catalog : null) || []);
  const mode = (document.getElementById('stLatentMode')?.value || '').trim().toLowerCase();
  const want = mode === 'refine' ? 'taomate' : 'selflift';
  let items = cat.filter(c => c.role === 'latent_upscaler' && stLatentKindOf(c) === want);
  // *只有真正已装到本机的 latent 上采样器才进下拉：未装的在「模型管理」里下载，
  // 避免选项里一堆 ⬇ 灰模型、选了却被后端缺模型拦截。自动项仍保留。
  items = items.filter(c => !!c.installed);
  const keep = (prefer !== undefined && prefer !== null) ? String(prefer)
    : ((sel.dataset.restoreValue !== undefined ? sel.dataset.restoreValue : sel.value) || '');
  const autoLabel = mode === 'refine' ? '自动（TaoMate 上采样器）'
    : mode ? '自动（本模式已装模型）' : '自动（按模式选默认）';
  const opts = [`<option value="">${autoLabel}</option>`];
  const seen = new Set();
  for (const it of items) {
    // value 用本机实际文件名（matched_file 优先）而非 catalog 主名，
    // 这样 ComfyUI 社区命名（不带 _conv_v1）也能被后端 abs_model_path 直接命中。
    const val = it.matched_file || it.filename || it.id;
    seen.add(val);
    opts.push(`<option value="${esc(val)}">⭐ ${esc(it.name || it.id)} · ${esc(val)}</option>`);
  }
  // *ComfyUI 里自带的 latent 放大模型（catalog 未预置）也列进来：
  // 后端 available_latent_upscalers 穿透扫描 latent_upscale_models/ 等目录得到。
  // split/upscale 只收 SelfLift 类（文件名含 latent_upscaler/h3_upscaler），
  // refine 只收 TaoMate 的 upsampler.safetensors（避免把二采模型混进精修）。
  const scanned = (typeof appStatus !== 'undefined' ? appStatus?.models?.available_latent_upscalers : null) || [];
  for (const m of scanned) {
    const fn = String(m.filename || '').split('/').pop();
    if (!fn || seen.has(fn)) continue;
    const low = fn.toLowerCase();
    const isTaomate = low === 'upsampler.safetensors' || low.includes('taomate');
    if ((want === 'taomate') !== isTaomate) continue;
    seen.add(fn);
    opts.push(`<option value="${esc(fn)}">⭐ ${esc(fn)} · 本机模型</option>`);
  }
  sel.innerHTML = opts.join('');
  // 切换模式 / 恢复快照后若旧选择已不在新列表，回退到「自动」。
  sel.value = opts.some(o => o.includes(`value="${keep}"`)) ? keep : '';
}
