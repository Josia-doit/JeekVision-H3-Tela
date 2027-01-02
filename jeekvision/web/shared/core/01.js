/* ============================================================================
 * 吉客视界 v0.2.0 Frontend State & API Orchestration
 * ========================================================================== */
const VIDEO_SIZES = {
  '0.38': { '16:9':'832x480',  '9:16':'480x832',  '4:3':'704x544',  '3:4':'544x704',  '1:1':'608x608' },
  '0.4':  { '16:9':'832x480',  '9:16':'480x832',  '4:3':'736x544',  '3:4':'544x736',  '1:1':'640x640' },
  '0.5':  { '16:9':'928x544',  '9:16':'544x928',  '4:3':'832x608',  '3:4':'608x832',  '1:1':'704x704' },
  '0.57': { '16:9':'1024x576', '9:16':'576x1024', '4:3':'864x640',  '3:4':'640x864',  '1:1':'768x768' },
  '0.7':  { '16:9':'1120x640', '9:16':'640x1120', '4:3':'960x736',  '3:4':'736x960',  '1:1':'832x832' },
  '0.98': { '16:9':'1312x736', '9:16':'736x1312', '4:3':'1152x864', '3:4':'864x1152', '1:1':'992x992' },
  '1.5':  { '16:9':'1632x928', '9:16':'928x1632', '4:3':'1408x1056','3:4':'1056x1408','1:1':'1216x1216' },
  '2.0':  { '16:9':'1888x1056','9:16':'1056x1888','4:3':'1632x1216','3:4':'1216x1632','1:1':'1408x1408' },
};
const IMAGE_SIZES = {
  '9:16|4mp':'1536x2720', '9:16|8mp':'2144x3808', '9:16|16mp':'3072x5440',
  '3:4|4mp':'1728x2304',  '3:4|8mp':'2432x3264',  '3:4|16mp':'3456x4608',
  '16:9|4mp':'2560x1440', '16:9|8mp':'3840x2176', '16:9|16mp':'5120x2880',
  '1:1|4mp':'2048x2048',  '1:1|8mp':'2816x2816',  '1:1|16mp':'4096x4096',
};

const PIKA_6STEP_KNOTS = '1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0';
let appStatus = null;
let recipes = [];
let promptBank = { temp: [], saved: [] };
const lastDraftSent = { video: '', swap: '', image: '' };
let galleryItems = [];
let activeStageItem = null;
let mode = 'pro';
let task = 'video';
let activeRecipeId = '';
let expertOverride = false;
let lastPreviewPlan = null;
let previewTimer = null;
let previewSeq = 0;
let mgrPrec = 'int4';
let parsedComfyCache = null;
let filePickTarget = '';
let sseSource = null;
let taskPollTimer = null;
let taskLogText = '';

const state = {
  swap: {
    engine: 'ref2va',
    rolePath: '', roleUrl: '', roleName: '',
    vidPath: '', vidUrl: '', vidName: '', vidMeta: null,
    extraRefs: [], maskPath: '', maskName: '',
    pins: '', keyframeUntil: 0.9,
    target: '', roleDesc: '', charType: 'realistic', isTurnaround: false,
    aspect: 'auto', mp: '0.98', durMode: 'preview_5s', startSec: 4.0,
    lora: 'auto', loraStr: 1.0, customPrompt: '',
    // 采样/精度/防爆等参数：新 UI 无独立控件时由配方/修复补丁驱动，提交前由人物替换页同步。
    adv: {
      ckpt: 'auto', text_enc: '', dit_quant: 'auto', attn_quant: 'auto', vae_dec: 'int8',
      ref_tokens: 'full', ref_cache: 'auto', prompt_style: 'concise',
      keep_bg: true, blur_mode: 'none', guide_mp: 'auto',
      steps: 0, spark: 'auto', win_mode: 'auto', win_f: 141, win_o: 39,
      audio: 'auto', crf: 16, pix_fmt: 'yuv420p', cuda_graph: 'auto', seed: 1489, extra_args: ''
    }
  },
  video: {
    submode: 'standard',
    shotsMode: false, // storyboard: multiple shots, each with its own prompt
    shots: [{ prompt: '', seconds: 5, chain: true }],
    activeShot: 0,
    shotOverlapFrames: 39,
    singlePath: '', singleUrl: '', singleName: '',
    multiItems: [], // {path, url, name, media_type}
    firstPath: '', firstUrl: '', firstName: '',
    lastPath: '', lastUrl: '', lastName: '',
    audioPath: '', audioName: '',
    prompt: '', aspect: '16:9', mp: '0.98', seconds: 5,
    audioMode: 'generate', lora: 'auto', loraStr: 1.0,
    loraSigma: '', loraBlocks: '', // 0.6.3：首选 LoRA 的 :sigma= / :blocks= 门控，留空关闭
    loraStack: [], // [{file, strength}] extra stacked LoRAs
    // Advanced params: no dedicated control in the new UI; driven by recipes / fix patches / presets.
    adv: {
      lora_mode: 'auto', lora2: '', lora2_strength: 0.8,
      attn_quant: 'auto', vae_enc_quant: 'auto', cuda_graph: 'auto',
      ref_vlm_drop: 'auto', pix_fmt: 'yuv420p', prompt_neg: '',
      keep_raw_prompt: true, extra_args: ''
    },
    proCustomized: false
  },
  image: {
    refs: [], // {path, url, name}
    prompt: '', prompt_neg: '', aspect: '9:16', mp: '4mp', lora: 'none', loraStr: 0.8,
    loraStack: [], // 图像模式风格/角色 LoRA 叠加列表 [{file, strength}]
    adv: {
      ckpt: 'auto', image_vae: 'auto', text_encoder: '', keep_raw_prompt: false,
      sampler: 'auto', steps: 0, cfg: 1.0, shift: '', knots: '', seed: -1, extra_args: '',
      // *0.5.24 图像编辑
      canvas: '', mask: '', denoise: null, diff_diffusion: 'auto', snapback: ''
    }
  },
  upscale: {
    inputPath: '', inputUrl: '', inputName: '', fromLibrary: false,
    upscaler: 'relayvsr', scale: 2.0, quant: 'auto', detail: 1, interval: 15,
    colorFix: 'lab', batchSize: 0, overlap: 2, tile: 0, tileOverlap: 64, noise: 1,
    seed: -1, crf: 16, pixFmt: 'yuv420p', extraArgs: '',
    // 放大任务列表：{id, name, path, url, status(pending|running|done|error), outName, outUrl, err}
    tasks: []
  },
  // 其他玩法独立页面（动作迁移 / 视频编辑 / 续写 / 配音 / 面部修复）。
  // 与视频页缓存隔离：不进工作流快照，仅内存态。
  sp: {
    rm: { rolePath:'', roleUrl:'', roleName:'', vidPath:'', vidUrl:'', vidName:'', extraRefs:[], prompt:'', aspect:'auto', mp:'0.98', dur:'full', pins:'', keyUntil:0.9 },
    ve: { vidPath:'', vidUrl:'', vidName:'', refPath:'', refUrl:'', refName:'', prompt:'', aspect:'auto', mp:'0.98', dur:'full', pins:'', keyUntil:0.9 },
    ex: { vidPath:'', vidUrl:'', vidName:'', frames:0, at:0, audio:'keep', soft:false, prompt:'' },
    du: { vidPath:'', vidUrl:'', vidName:'', audioPath:'', audioName:'', prompt:'' },
    ff: { mediaPath:'', mediaUrl:'', mediaName:'', maskPath:'', maskUrl:'', maskName:'', denoise:0.85, grow:0, feather:8, invert:false, on:true }
  }
};
// 工作流「新建」用的初始快照：在任何 localStorage 恢复之前采集。
window.__wfDefaultState = JSON.parse(JSON.stringify(state));

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function numOr(raw, fallback) {
  if (raw === '' || raw === null || raw === undefined) return fallback;
  const n = Number(raw);
  return Number.isNaN(n) ? fallback : n;
}
function toast(m) {
  const el = document.getElementById('toast');
  if (!el) return;
  const text = String(m || '');
  const isErr = /失败|错误|异常|正在执行|正在运行|请等待|请先|不可用|被拦截|冲突|failed|error|already running|wait/i.test(text);
  el.textContent = text;
  el.classList.toggle('err', isErr);
  el.classList.add('show');
  clearTimeout(window._tt);
  // 错误/任务冲突提示停留更久，并允许点击立即关闭，避免一闪而过看不清。
  window._tt = setTimeout(() => el.classList.remove('show'), isErr ? 7000 : 2600);
  el.onclick = () => { clearTimeout(window._tt); el.classList.remove('show'); };
}
/* 屏幕正中半透明黑色提醒卡片：AI 改写等全局状态统一提示，自动淡出，点击可提前关闭。 */
function jvCenterNote(text, ms) {
  const old = document.getElementById('jvCenterNote');
  if (old) old.remove();
  const el = document.createElement('div');
  el.id = 'jvCenterNote';
  el.textContent = String(text || '');
  el.style.cssText = 'position:fixed;left:50%;top:44%;transform:translate(-50%,-50%);z-index:9999;'
    + 'max-width:min(520px,72vw);padding:14px 26px;border-radius:12px;text-align:center;'
    + 'background:rgba(10,8,20,.78);color:#F5F3FF;font-size:14px;font-weight:600;letter-spacing:.02em;'
    + 'box-shadow:0 8px 32px rgba(0,0,0,.35);backdrop-filter:blur(4px);pointer-events:auto;cursor:default;'
    + 'opacity:0;transition:opacity .18s ease;';
  document.body.appendChild(el);
  requestAnimationFrame(() => { el.style.opacity = '1'; });
  const hide = () => { el.style.opacity = '0'; setTimeout(() => el.remove(), 200); };
  const t = setTimeout(hide, Math.max(800, Number(ms) || 2600));
  el.onclick = () => { clearTimeout(t); hide(); };
}
// 主窗口内核过旧时给一次统一风格提示（参数由后端启动时注入）；不阻塞使用。
function stMaybeWarnOldBrowser() {
  if (MONITOR_MODE || PREVIEW_MODE) return;
  const raw = new URLSearchParams(location.search).get('browser_old');
  const ver = Number(raw);
  if (!raw || !Number.isFinite(ver) || ver <= 0) return;
  const en = window.I18n?.language === 'en';
  setTimeout(() => toast(en
    ? `Browser is outdated (major ${ver}); the window may look broken. Update Edge or Chrome for a better experience.`
    : `检测到浏览器版本偏低（主版本 ${ver}），窗口显示可能异常。建议更新到最新版 Edge 或 Chrome。`), 700);
}

/* 统一风格对话框：全项目唯一的确认/输入弹窗，禁止使用浏览器原生 alert/confirm/prompt。
   jvConfirm -> Promise<boolean>；jvPrompt -> Promise<string|null>（取消或空值返回 null）。 */
let _jvDialogResolve = null;
let _jvDialogIsPrompt = false;
function jvShowDialog(opts) {
  return new Promise(resolve => {
    _jvDialogResolve = resolve;
    _jvDialogIsPrompt = !!opts.input;
    const T = s => (window.I18n?.text) ? window.I18n.text(s) : s;
    const title = document.getElementById('jvDialogTitle');
    const desc = document.getElementById('jvDialogDesc');
    const wrap = document.getElementById('jvDialogInputWrap');
    const input = document.getElementById('jvDialogInput');
    const ok = document.getElementById('jvDialogOkBtn');
    const cancel = document.getElementById('jvDialogCancelBtn');
    if (title) title.textContent = T(opts.title || '请确认');
    if (desc) desc.textContent = T(opts.desc || '');
    if (wrap) wrap.classList.toggle('hidden', !_jvDialogIsPrompt);
    if (input) {
      input.value = opts.value || '';
      setTimeout(() => { try { input.focus(); input.select(); } catch (_) {} }, 40);
    }
    if (ok) ok.textContent = T(opts.okText || '确定');
    if (cancel) {
      cancel.textContent = T(opts.cancelText || '取消');
      cancel.classList.toggle('hidden', !!opts.onlyOk);
    }
    openModal('jvDialogModal');
  });
}
function jvDialogDone(yes) {
  const input = document.getElementById('jvDialogInput');
  let result = false;
  if (yes) result = _jvDialogIsPrompt ? ((input?.value || '').trim() || null) : true;
  closeModal('jvDialogModal');
  const r = _jvDialogResolve;
  _jvDialogResolve = null;
  _jvDialogIsPrompt = false;
  if (r) r(result);
}
const jvConfirm = (title, desc, okText, cancelText) => jvShowDialog({ title, desc, okText, cancelText });
const jvPrompt = (title, desc, value, okText) => jvShowDialog({ title, desc, value, input: true, okText });
function secToFrames(sec) {
  const s = Math.max(0.5, Number(sec) || 5);
  return Math.max(1, Math.round((s * 24 - 5) / 17)) * 17 + 5;
}
function getVideoSize(asp, mp) {
  return (VIDEO_SIZES[mp] && VIDEO_SIZES[mp][asp]) || '1312x736';
}
function getImageSize(asp, mp) {
  return IMAGE_SIZES[`${asp}|${mp}`] || '1536x2720';
}
/* 页面缩放检测与一键复位。
   浏览器级缩放无法用 JS 直接设置，这里用 documentElement 的 CSS zoom 做反向补偿：
   缩放比例 = devicePixelRatio / 基准；补偿值 = 基准 / 当前 dpr，使视觉回到 100%。 */
const JV_ZOOM_BASE_KEY = 'jvZoomBaseDpr';
let jvZoomComp = 1;

function jvZoomBase() {
  try {
    const v = Number(localStorage.getItem(JV_ZOOM_BASE_KEY));
    if (v > 0) return v;
  } catch (_) {}
  const dpr = window.devicePixelRatio || 1;
  try { localStorage.setItem(JV_ZOOM_BASE_KEY, String(dpr)); } catch (_) {}
  return dpr;
}

function jvZoomCheck() {
  const badge = document.getElementById('zoomBadge');
  if (!badge) return;
  const dpr = window.devicePixelRatio || 1;
  // 视觉缩放 = 浏览器缩放 × 已应用的补偿；偏离 100% 才提示。
  const visual = (dpr / jvZoomBase()) * jvZoomComp;
  const pct = Math.round(visual * 100);
  const pctEl = document.getElementById('zoomPct');
  if (pctEl) pctEl.textContent = pct + '%';
  badge.classList.toggle('hidden', Math.abs(pct - 100) <= 1);
}

function jvZoomReset() {
  const dpr = window.devicePixelRatio || 1;
  // 反向补偿到 100%，并把该值作为当前视口的补偿基准。
  jvZoomComp = jvZoomBase() / dpr;
  document.documentElement.style.zoom = String(jvZoomComp);
  jvZoomCheck();
  toast('已恢复 100% 显示');
}

// 监听视口变化实时检测缩放；补偿值随页面生命周期重置，不跨窗口持久化。
(function () {
  window.addEventListener('resize', jvZoomCheck);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', jvZoomCheck);
  document.addEventListener('DOMContentLoaded', jvZoomCheck);
  setTimeout(jvZoomCheck, 300);
})();

document.addEventListener('wheel', (e) => {
  // Ctrl / Cmd + 滚轮是浏览器页面缩放，拦截它，避免误触把界面缩到极小。
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); return; }
  // 叠加弹窗（如设置页里再开「完整更新日志」）：多个 mask 同时 open。
  // 必须取鼠标所在的那个，否则内层弹窗的滚轮会被误判为「弹窗外」而 preventDefault 吃掉。
  const masks = [...document.querySelectorAll('.mask.open, .lightbox.show')];
  if (!masks.length) return;
  const mask = masks.find(m => m.contains(e.target)) || masks[masks.length - 1];
  const modal = mask.querySelector('.modal, .lb-inner');
  if (!modal || !modal.contains(e.target)) { e.preventDefault(); return; }
  // 取鼠标所在处最近的可滚动祖先，避免弹窗内多滚动区时滚错容器
  let scroller = null;
  for (let n = e.target; n && n !== modal; n = n.parentElement) {
    if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) { scroller = n; break; }
  }
  if (!scroller) scroller = modal.querySelector('.modal-b');
  if (!scroller) { e.preventDefault(); return; }
  if (!scroller.contains(e.target)) {
    e.preventDefault();
    scroller.scrollTop += e.deltaY;
    return;
  }
  if (scroller.scrollHeight <= scroller.clientHeight + 1) { e.preventDefault(); return; }
  const atTop = scroller.scrollTop <= 0;
  const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
  if ((e.deltaY < 0 && atTop) || (e.deltaY > 0 && atBottom)) e.preventDefault();
}, { passive: false });

function openModal(id) {
  document.getElementById('devCfgPanel')?.classList.remove('open');
  if (id === 'modelsModal') renderModelManager();
  if (id === 'settingsModal') {
    fillSettingsModal();
    renderUpdateModal();
    if (!updateInfo?.checked_at && !updateChecking) checkAppUpdate(false, { silent: true });
  }
  document.getElementById(id).classList.add('open');
}
function closeModal(id) {
  const modal = document.getElementById(id);
  modal.classList.remove('open');
  if (id === 'modelsModal') {
    const banner = modal.querySelector('#taskBanner');
    if (banner) document.querySelector('.topbar').after(banner);
    const wasNewbie = document.getElementById('stPageNewbie')?.classList.contains('active');
    // 返回主 UI 时重读状态，确保模型下拉反映最新的模型目录（增删目录、设主目录、下载后）。
    Promise.resolve(loadStatus()).then(() => {
      if (typeof loadMgrScan === 'function') loadMgrScan();
      const onNewbie = document.getElementById('stPageNewbie')?.classList.contains('active');
      if (onNewbie && typeof jvNbSchedulePlan === 'function') jvNbSchedulePlan();
      if (wasNewbie && !onNewbie && typeof stSwitchPage === 'function') stSwitchPage('newbie');
    });
  }
}

/* 负向提示词面板：视频与图像共用。kind='video' | 'image'。
   值存进 state（随工作流快照持久化），面板打开时读回，保存时写回并标脏。*/
let _jvNegKind = 'video';
function stOpenNegPrompt(kind) {
  _jvNegKind = (kind === 'image') ? 'image' : 'video';
  const val = _jvNegKind === 'image'
    ? (state.image.prompt_neg || '')
    : (state.video.adv.prompt_neg || '');
  const ta = document.getElementById('negPromptText');
  if (ta) ta.value = val;
  const title = document.getElementById('negPromptTitle');
  if (title) title.textContent = _jvNegKind === 'image' ? '图像负向提示词' : '视频负向提示词';
  const tip = document.getElementById('negPromptTip');
  if (tip) tip.textContent = _jvNegKind === 'image'
    ? '描述画面里不希望出现的内容；只有 CFG 大于 1 时才会生效。'
    : '描述画面与声音里不希望出现的内容；只有 CFG 大于 1 时才会生效。';
  openModal('negPromptModal');
  setTimeout(() => { try { ta?.focus(); } catch (_) {} }, 30);
}
function stSaveNegPrompt() {
  const val = (document.getElementById('negPromptText')?.value || '').trim();
  if (_jvNegKind === 'image') {
    state.image.prompt_neg = val;
  } else {
    state.video.adv.prompt_neg = val;
  }
  stSyncNegPromptBtn(_jvNegKind);
  closeModal('negPromptModal');
  wfPersistTemp(true);
  toast(val ? '负向提示词已保存' : '负向提示词已清空');
}
function stClearNegPrompt() { const ta = document.getElementById('negPromptText'); if (ta) ta.value = ''; }

// 按钮上的圆点：已填写时点亮，提示用户当前有负向提示词。
function stSyncNegPromptBtn(kind) {
  const b = document.getElementById(kind === 'image' ? 'stImgNegBtn' : 'stNegBtn');
  if (!b) return;
  const has = !!(kind === 'image' ? state.image.prompt_neg : state.video.adv.prompt_neg);
  b.classList.toggle('has-neg', has);
  b.setAttribute('data-tip', has ? '已填写负向提示词，点击编辑' : '添加负向提示词（CFG>1 生效）');
}

// 后端 detail 可能是字符串，也可能是 FastAPI 422 的错误数组，统一转成可读文本。
function apiErrText(detail, fallback) {
  if (detail == null || detail === '') return fallback;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail.map(x => {
      if (typeof x === 'string') return x;
      if (x && typeof x === 'object') {
        const loc = Array.isArray(x.loc) ? x.loc.filter(k => k !== 'body').join('.') : '';
        const msg = x.msg || x.message || '';
        return loc ? `${loc}: ${msg}` : msg;
      }
      return '';
    }).filter(Boolean).join('; ') || fallback;
  }
  if (typeof detail === 'object') {
    return detail.msg || detail.message || detail.detail || JSON.stringify(detail);
  }
  return String(detail);
}

// 前端版本号取自页面标题（单一来源），每次 API 请求上报，
// 让后端运行日志能记录用户实际加载的前端版本，排查缓存错位。
const JV_FRONTEND_VERSION = (() => {
  const m = /(?:^|\s)v(\d+(?:\.\d+)+[^<\s]*)/.exec(document.title || '');
  return m ? m[1] : '';
})();

async function apiJson(url, opts = {}) {
  const resp = await fetch(url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'X-JeekVision-Frontend-Version': JV_FRONTEND_VERSION, ...(opts.headers || {}) }
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(apiErrText(data.detail, `请求失败 (${resp.status})`));
  return data;
}

/* ================= RUN LOGS (每次任务自动归档) ================= */
let _jvLogs = { files: [], selected: '' };
function stFmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}
async function stLoadLogs() {
  const listEl = document.getElementById('logsList');
  const dirEl = document.getElementById('logsDir');
  const cntEl = document.getElementById('logsCount');
  if (!listEl) return;
  listEl.innerHTML = '<div class="sub" style="padding:12px;">加载中…</div>';
  try {
    const data = await apiJson('/api/logs/dir');
    _jvLogs.files = Array.isArray(data.files) ? data.files : [];
    if (dirEl) dirEl.textContent = data.dir || '—';
    if (cntEl) cntEl.textContent = window.I18n?.text ? I18n.text(`${_jvLogs.files.length} 份`) : (_jvLogs.files.length + ' 份');
    if (!_jvLogs.files.length) {
      listEl.innerHTML = '<div class="sub" style="padding:12px;">暂无日志。生成一次任务后会自动归档。</div>';
      const pc = document.getElementById('logsContent');
      const fn = document.getElementById('logsFileName');
      if (pc) pc.textContent = '—';
      if (fn) fn.textContent = '—';
      return;
    }
    listEl.innerHTML = _jvLogs.files.map(f => {
      const active = f.name === _jvLogs.selected ? ' active' : '';
      const isLatest = data.latest && f.name === String(data.latest).split(/[\\/]/).pop();
      return '<div class="jv-log-row' + active + '" data-log-row="' + esc(f.name) + '" style="display:flex;align-items:center;gap:4px;border-bottom:1px solid var(--line);border-left:3px solid ' + (active ? 'var(--purple)' : 'transparent') + ';">'
        + '<button class="st-btn jv-log-open" data-log="' + esc(f.name) + '" style="flex:1;min-width:0;text-align:left;border:none;border-radius:0;background:transparent;box-shadow:none;padding:9px 6px;">'
        + '<div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(f.name) + (isLatest ? ' <span style="color:var(--purple);font-size:10px;">●最新</span>' : '') + '</div>'
        + '<div style="font-size:10.5px;color:var(--ink-3);margin-top:3px;">' + esc(f.mtime || '') + ' · ' + stFmtBytes(f.size) + '</div>'
        + '</button>'
        + '<button class="jv-log-del" data-del-log="' + esc(f.name) + '" title="' + (window.I18n?.text ? I18n.text('删除此日志') : '删除此日志') + '" aria-label="删除此日志" style="flex:0 0 26px;width:26px;height:26px;display:flex;align-items:center;justify-content:center;border:none;border-radius:6px;background:transparent;color:var(--ink-3);cursor:pointer;margin-right:5px;">'
        + '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6m4-6v6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        + '</button></div>';
    }).join('');
    listEl.querySelectorAll('[data-log]').forEach(b => {
      b.addEventListener('click', () => stOpenLogFile(b.getAttribute('data-log')));
    });
    listEl.querySelectorAll('[data-del-log]').forEach(b => {
      b.addEventListener('click', (e) => { e.stopPropagation(); stDeleteOneLog(b.getAttribute('data-del-log')); });
    });
    const first = _jvLogs.selected && _jvLogs.files.some(f => f.name === _jvLogs.selected)
      ? _jvLogs.selected : _jvLogs.files[0].name;
    await stOpenLogFile(first);
  } catch (e) {
    listEl.innerHTML = '<div class="sub" style="padding:12px;color:var(--bad,#c00);">' + esc(apiErrText(e && e.message, '加载失败')) + '</div>';
  }
}
async function stOpenLogFile(name) {
  _jvLogs.selected = name;
  const fn = document.getElementById('logsFileName');
  const pc = document.getElementById('logsContent');
  if (fn) fn.textContent = name;
  if (pc) pc.textContent = '读取中…';
  document.querySelectorAll('#logsList [data-log]').forEach(b => {
    b.style.borderLeftColor = b.getAttribute('data-log') === name ? 'var(--purple)' : 'transparent';
  });
  try {
    const data = await apiJson('/api/logs/file?name=' + encodeURIComponent(name));
    // 归档日志按界面语言展示：引导语交给 i18n 翻译，用户提示词/命令/环境变量行原样保留。
    // protect 生成私有区 token，i18n 翻译后会 restore 回真实文本，中文态也无害。
    if (pc) {
      const raw = data.content || '（空日志）';
      pc.textContent = raw.split('\n').map(ln =>
        /\[(?:PROMPT UTF-8|CMD|ENV)\]/.test(ln) ? (window.I18n?.protect?.(ln) || ln) : ln
      ).join('\n');
    }
  } catch (e) {
    if (pc) pc.textContent = '读取失败：' + apiErrText(e && e.message, '未知错误');
  }
}
async function stOpenLogsDir() {
  try {
    await apiJson('/api/logs/open', { method: 'POST' });
  } catch (e) {
    toast && toast(apiErrText(e && e.message, '打开失败'));
  }
}
// 运行日志删除：单条 / 一周前 / 全部。删除后刷新列表；若当前查看的日志被删则清空右侧内容。
function stAfterLogsDeleted(res) {
  const n = (res?.deleted || []).length;
  const skipped = (res?.skipped || []).length;
  if (_jvLogs.selected && (res?.deleted || []).includes(_jvLogs.selected)) _jvLogs.selected = '';
  let msg = (window.I18n?.text ? I18n.text('已删除') : '已删除') + ' ' + n + ' ' + (window.I18n?.text ? I18n.text('份日志') : '份日志');
  if (skipped) msg += ' · ' + (window.I18n?.text ? I18n.text('跳过正在写入的日志') : '跳过正在写入的日志') + ' ' + skipped;
  toast && toast(msg);
  stLoadLogs();
}
async function stDeleteOneLog(name) {
  const t = window.I18n?.text ? I18n.text : (s => s);
  if (!(await jvConfirm(t('删除日志'), t('确定删除这份日志？此操作不可撤销。') + '\n' + (window.I18n?.protect ? I18n.protect(name) : name),
      t('删除'), t('取消')))) return;
  try {
    const res = await apiJson('/api/logs/delete', { method: 'POST', body: JSON.stringify({ mode: 'single', name }) });
    stAfterLogsDeleted(res);
  } catch (e) { toast && toast(apiErrText(e && e.message, '删除失败')); }
}
async function stDeleteLogs(mode) {
  const t = window.I18n?.text ? I18n.text : (s => s);
  const title = mode === 'old' ? t('删除一周前日志') : t('删除全部日志');
  const desc = mode === 'old'
    ? t('删除 7 天前归档的运行日志，保留最近一周。此操作不可撤销。')
    : t('删除全部归档运行日志（正在写入的会跳过）。此操作不可撤销。');
  if (!(await jvConfirm(title, desc, t('删除'), t('取消')))) return;
  try {
    const res = await apiJson('/api/logs/delete', { method: 'POST', body: JSON.stringify({ mode }) });
    stAfterLogsDeleted(res);
  } catch (e) { toast && toast(apiErrText(e && e.message, '删除失败')); }
}
async function stCopyLogContent() {
  const pc = document.getElementById('logsContent');
  const text = pc ? pc.textContent : '';
  if (!text || text === '—') { toast && toast('无内容可复制'); return; }
  try {
    await navigator.clipboard.writeText(text);
    toast && toast('已复制全文');
  } catch (e) {
    toast && toast('复制失败，请手动选择文本');
  }
}

/* ================= WORKFLOW (本地 .jv 工作流) =================
   .jv = JSON 文件，保存整个 state + 当前 task/mode + 素材/视频片段工作台 + 所有表单控件值。
   恢复时先回填 state 与控件，再重绘界面。dirty 由 input/change 事件委托统一标记。 */
const wf = {
  name: '',          // 当前文件名（不含 .jv）；空 = 未保存过
  dirty: false,      // 有未保存修改
  restoring: false,  // 恢复期间抑制 dirty
  pending: null,     // 新建前确认后的后续动作
  _tempTimer: null,  // 临时缓存写盘防抖
  _collecting: false // 采集快照期间抑制重入
};
// 临时工作流缓存：程序始终在「一个临时工作流」上操作，任何改动都实时落到这里。
// .jv 文件只是把当前临时状态另存的一份备份；关闭重开优先从这里原样恢复（含文件名与红点）。
const WF_TEMP_KEY = 'jvWorkflowTemp';

// 把当前临时工作流整体写入 localStorage。文本输入走防抖，退出编辑/滑块松开/切换类操作走立即。
function wfPersistTemp(immediate) {
  if (wf.restoring || wf._collecting) return;
  const write = () => {
    wf._collecting = true;
    try {
      const snap = wfVideoOnlySnapshot(wfSnapshot());
      snap.wfName = wf.name;
      snap.wfDirty = wf.dirty;
      localStorage.setItem(WF_TEMP_KEY, JSON.stringify(snap));
    } catch (_) {
    } finally { wf._collecting = false; }
  };
  if (immediate) { clearTimeout(wf._tempTimer); write(); return; }
  clearTimeout(wf._tempTimer);
  wf._tempTimer = setTimeout(write, 150);
}

// 旧缓存中的神经预览来自上一版默认值；一次性迁回线性预览，之后仍可手动选神经。
function wfMigratePreviewDefault() {
  const FLAG = 'jvPreviewLinearDefaultV1';
  try { if (localStorage.getItem(FLAG)) return; } catch (_) { return; }
  try {
    const snap = JSON.parse(localStorage.getItem(WF_TEMP_KEY) || 'null');
    if (snap && snap.controls) {
      let changed = false;
      for (const k of ['stPreviewOn', 'stImgPreviewOn']) {
        if (snap.controls[k]?.v === 'neural') { snap.controls[k] = { v: 'linear' }; changed = true; }
      }
      if (changed) localStorage.setItem(WF_TEMP_KEY, JSON.stringify(snap));
    }
    localStorage.setItem(FLAG, '1');
  } catch (_) {}
}

// 启动时从临时缓存恢复；文件名与红点一起还原，做到「关掉时啥样、打开还啥样」。
function wfRestoreTemp() {
  wfMigratePreviewDefault();
  let snap;
  try { snap = JSON.parse(localStorage.getItem(WF_TEMP_KEY) || 'null'); } catch (_) { return false; }
  if (!snap || snap.app !== 'jeekvision') return false;
  try {
    wfApplySnapshot(snap, { keepMeta: true, videoOnly: true });
    wfSetName(snap.wfName || '');
    wfSetDirty(!!snap.wfDirty);
    return true;
  } catch (_) { return false; }
}

function wfSetName(name) {
  wf.name = name || '';
  const el = document.getElementById('wfName');
  if (el) el.textContent = wf.name ? (wf.name + '.jv') : (window.I18n?.language === 'en' ? 'Unsaved workflow' : '未保存工作流');
  if (!wf.restoring && !wf._collecting) wfPersistTemp();
}
