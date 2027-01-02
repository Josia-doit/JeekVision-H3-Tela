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
      if (wasNewbie && !document.getElementById('stPageNewbie')?.classList.contains('active')
          && typeof stSwitchPage === 'function') stSwitchPage('newbie');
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
function wfSetDirty(on) {
  wf.dirty = !!on;
  document.getElementById('wfDot')?.classList.toggle('on', wf.dirty);
  if (!wf.restoring && !wf._collecting) wfPersistTemp();
}

// 深拷贝（结构化数据）；失败时退化为 JSON 往返。
function wfClone(v) {
  try { return structuredClone(v); } catch (_) { return JSON.parse(JSON.stringify(v)); }
}

const WF_SKIP_IDS = new Set(['globalFileInput', 'wfNameInput']);
// 工作流只服务视频生成页；这三个视频分段参数与 VAE 模型选择位于全局弹窗内，仍需随视频工作流还原。
const WF_VIDEO_EXTRA_IDS = ['stShotOv', 'stWinF', 'stWinO', 'stVaeVideo', 'stVaeAudio'];

// 仅采集视频页表单控件的值（含富文本），全局设置与图像/其他玩法页控件一律不进工作流快照。
function wfSnapshotControls() {
  const out = {};
  const collect = el => {
    if (WF_SKIP_IDS.has(el.id) || el.dataset.wfSkip !== undefined) return;
    if (el.type === 'checkbox' || el.type === 'radio') out[el.id] = { c: !!el.checked };
    else out[el.id] = { v: el.value };
  };
  document.querySelectorAll('#stPageVideo input[id], #stPageVideo select[id], #stPageVideo textarea[id]').forEach(collect);
  WF_VIDEO_EXTRA_IDS.forEach(id => { const el = document.getElementById(id); if (el) collect(el); });
  const rich = document.getElementById('stPromptRich');
  // 提示词引用只存 <Picture N> 序号文本，不存带缩略图 URL / 文件名的 HTML。
  // 打开别人工作流时用本机素材库重建标签，既避免带入对方文件名，也不会因本机已补素材而误报。
  if (rich) out.stPromptRich = { v: stPromptRichToText() };
  return out;
}

function wfApplyControls(map) {
  if (!map) return;
  Object.entries(map).forEach(([id, val]) => {
    if (id === 'stPromptRich') {
      // 新版存纯 <Picture N> 序号文本；旧版存带文件名的 HTML，抽取回序号。
      // 统一走 stSetPromptText 让标签用当前素材库重建，不保留对方机器上的文件名 / 缩略图 URL。
      const raw = val && (Object.hasOwn(val, 'v') ? val.v : val.html);
      if (typeof raw === 'string' && typeof stSetPromptText === 'function') stSetPromptText(stPromptHtmlToText(raw));
      return;
    }
    const el = document.getElementById(id);
    if (!el || WF_SKIP_IDS.has(id)) return;
    // 放大控件不进工作流快照：旧快照里残留的 upscaler 值不得被恢复，
    // 否则用户「没开启放大」时后台仍会被注入放大参数并去查模型。
    if (el.dataset.wfSkip !== undefined) return;
    try {
      if (val && Object.hasOwn(val, 'c')) {
        if (el.type === 'checkbox' || el.type === 'radio') el.checked = !!val.c;
      } else if (val && Object.hasOwn(val, 'v')) {
        // 动态下拉：值若不在选项中则跳过，避免出现空白选中态。
        if (el.tagName === 'SELECT' && el.value !== val.v && ![...el.options].some(o => o.value === val.v)) return;
        // 参考图尺寸：旧快照存的是 select 值(auto/0.92mp/2mp)，数值框需转成数字。
        if ((id === 'stRefSize' || id === 'stImgRefSize') && el.type === 'number') {
          const m = /^([0-9.]+)\s*mp$/i.exec(String(val.v || '').trim());
          el.value = m ? Math.max(0.2, Number(m[1]) || 1).toFixed(1) : '1.0';
          return;
        }
        el.value = val.v;
      }
    } catch (_) {}
  });
  // 恢复后同步参考图尺寸数值框的限幅（突破2MP 开关决定 max 是 2 还是 8）。
  if (typeof stSyncRefSizeLimit === 'function') {
    stSyncRefSizeLimit('stRefSize', 'stRefUncap');
    stSyncRefSizeLimit('stImgRefSize', 'stImgRefUncap');
  }
  // 参考图缩放模式：恢复下拉后同步后续控件的灰化状态。
  if (typeof stApplyRefScaleUI === 'function') {
    stApplyRefScaleUI('vid');
    stApplyRefScaleUI('image');
  }
  // 负向提示词随 state 恢复，刷新两个按钮的已填写圆点。
  if (typeof stSyncNegPromptBtn === 'function') {
    stSyncNegPromptBtn('video');
    stSyncNegPromptBtn('image');
  }
  // 保存 Latent 三档滑块：恢复数值后同步档位高亮。
  if (typeof stOnSaveLatentMode === 'function') stOnSaveLatentMode();
  // 可组合引导：隐藏字段被回填后，反向同步多选框勾选态（避免"值变了但格子没勾上"）。
  if (typeof stReflectGuidance === 'function') stReflectGuidance();
  // *二采联动重放：控件值回填是纯 el.value 赋值，不会触发 onchange；
  // 快照恢复 / 新建工作流后必须显式跑一次模式联动，否则二采模型下拉、S1/S2、
  // 单次抬升倍率等衍生行不刷新（表现为"要手动切一下别的模式再切回来才显示"）。
  // 顺带把快照里的模型值喂给下拉填充函数（动态 option 此时才就位）。
  if (typeof stRestoreLatentFromSnapshot === 'function') stRestoreLatentFromSnapshot(map);
}

// 根据隐藏字段 stGuidance 的拼接值反填多选框勾选/数值，供工作流恢复与复用调用。
function stReflectGuidance() {
  const box = document.querySelector('#stCompatCard .st-guidance-box');
  const hid = document.getElementById('stGuidance');
  if (!box || !hid) return;
  const val = String(hid.value || '').trim();
  const parts = val ? val.split(',').map(s => s.trim()) : [];
  box.querySelectorAll('input[type=checkbox]').forEach(cb => {
    if (cb.value === 'norm') {
      const hit = parts.find(p => p === 'norm' || p.startsWith('norm='));
      cb.checked = !!hit;
      if (hit && hit.startsWith('norm=')) {
        const nv = document.getElementById('stGuidanceNormVal');
        const posSel = document.getElementById('stGuidanceNormPos');
        const m = /^norm=([\d.]+)(?::(pre|post))?$/.exec(hit);
        if (m) {
          if (nv) nv.value = m[1];
          if (posSel) posSel.value = m[2] || '';
        }
      }
    } else {
      cb.checked = parts.includes(cb.value);
    }
  });
}

function wfSnapshot() {
  // 先把当前视频片段工作台落稳，保证提示词/素材不被遗漏；再把画布/素材格同步进 state.video，
  // 这样即使只改了下拉而没触发 stOnCanvas，快照里的画面比例/帧数也是最新的。
  if (typeof stSaveWorkbench === 'function') stSaveWorkbench(state.video.activeShot || 0);
  if (typeof stSyncSlotsToState === 'function') stSyncSlotsToState();
  return {
    app: 'jeekvision', format: 1,
    saved_at: new Date().toISOString(),
    task: task, mode: mode,
    state: wfClone(state),
    // LoRA 行是独立于 state 的模块数组，必须显式存，否则重开后只剩默认 auto 行。
    stLoras: wfClone(stLoras),
    // 关键帧钉帧独立于 state（素材顺序已在 workbench 里，卡片与原始顺序需显式存）。
    pinState: wfClone(stPinState),
    // 素材格容量（用户通过 +/− 扩展的格数）独立于 workbench，需显式存。
    slotCaps: wfClone(stSlotCaps),
    // 公共素材/公共提示词独立于 state 与 workbench（多视频片段共用），需显式存。
    common: (typeof stCommonSnapshot === 'function') ? stCommonSnapshot() : null,
    // 媒体库是全局资产，独立于工作流：既不写进快照，恢复时也不碰它。
    workbench: wfClone(stShotWorkbench),
    refMode: stRefMode,
    controls: wfSnapshotControls()
  };
}

// 工作流缓存只服务于「视频生成」。图像生成 / 人物替换 / 超分放大属于一次性工具页：
// 它们的参数、加载的素材、超分任务列表都不进缓存，下次启动一律全新默认。
// 这样能避免「任务列表里没文件却像有文件」「换素材后旧任务残留」等幽灵状态。
const JV_NON_VIDEO_STATE_SECTIONS = ['image', 'swap', 'upscale'];
// 非视频页的 DOM 容器：位于其内的表单控件不进工作流缓存，恢复时也不回填。
const JV_NON_VIDEO_PAGE_SEL = '#stPageImage, #stPageSwap, #stPageSpecial, #upscaleView, #stPageNewbie';
function wfStripNonVideoControls(controls) {
  if (!controls) return controls;
  const out = {};
  Object.entries(controls).forEach(([id, val]) => {
    const el = document.getElementById(id);
    // 控件在当前 DOM 里且属于非视频页 → 丢弃，让它回到 HTML 出厂默认。
    if (el && el.closest(JV_NON_VIDEO_PAGE_SEL)) return;
    out[id] = val;
  });
  return out;
}
function wfVideoOnlySnapshot(full) {
  const snap = full;
  const defaults = window.__wfDefaultState || {};
  // 非视频段用出厂默认覆盖，不落盘用户的临时设置；upscale.tasks 随之清空。
  JV_NON_VIDEO_STATE_SECTIONS.forEach(k => {
    snap.state[k] = wfClone(defaults[k] || {});
  });
  // 其他玩法页（动作迁移/视频编辑/续写/配音/面部修复）仅内存态，不落盘工作流缓存。
  if (snap.state) delete snap.state.sp;
  // 快照的当前任务固定成 video：启动永远回视频页，避免恢复到超分/图像页。
  snap.task = 'video';
  // 控件同样只保留视频页部分。
  snap.controls = wfStripNonVideoControls(snap.controls);
  return snap;
}

function wfRestoreState(src, opts) {
  if (!src) return;
  opts = opts || {};
  // state 是 const：逐段覆盖，保持对象引用。
  ['swap', 'video', 'image', 'upscale'].forEach(k => {
    // 视频工作流恢复时，非视频段强制回默认（双重保险：兼容改造前的旧缓存）。
    if (opts.videoOnly && JV_NON_VIDEO_STATE_SECTIONS.includes(k)) {
      const defaults = window.__wfDefaultState || {};
      if (defaults[k]) {
        Object.keys(state[k]).forEach(f => {
          if (Object.hasOwn(defaults[k], f)) state[k][f] = wfClone(defaults[k][f]);
        });
      }
      return;
    }
    if (!src[k] || typeof src[k] !== 'object') return;
    Object.keys(state[k]).forEach(f => {
      if (Object.hasOwn(src[k], f)) state[k][f] = wfClone(src[k][f]);
    });
  });
}

function wfApplySnapshot(snap, opts) {
  if (!snap || snap.app !== 'jeekvision') throw new Error('文件格式不正确');
  opts = opts || {};
  wf.restoring = true;
  try {
    // 临时缓存恢复 + 旧缓存兼容：非视频 state 段与控件一律按出厂默认处理，
    // 只有用户显式保存的 .jv 工作流（opts.keepMeta===false 且非临时恢复）才完整还原。
    const videoOnly = !!opts.videoOnly;
    wfRestoreState(snap.state, { videoOnly });
    // 临时缓存恢复时同样裁掉非视频页控件，兼容改造前写入的旧缓存。
    const restoredControls = videoOnly ? wfStripNonVideoControls(snap.controls) : snap.controls;
    // 重建 LoRA 行数组（独立于 state）：优先用快照里的 stLoras，旧快照则回退到 state 里的 lora/loraStack。
    if (Array.isArray(snap.stLoras) && snap.stLoras.length) {
      stLoras.length = 0;
      snap.stLoras.forEach(l => stLoras.push({ file: l.file || 'auto', strength: Number(l.strength) || 1.0 }));
    } else {
      stLoras.length = 0;
      stLoras.push({ file: state.video.lora || 'auto', strength: Number(state.video.loraStr) || 1.0 });
      (state.video.loraStack || []).forEach(l => stLoras.push({ file: l.file || 'none', strength: Number(l.strength) || 0.8 }));
    }
    // 媒体库保持全局独立：不从工作流恢复、不清空。
    if (typeof snap.refMode === 'string') stRefMode = snap.refMode;

    // 先切任务/模式，令对应 DOM 就位，再回填控件（动态下拉此时已填充）。
    if (snap.mode === 'beginner' || snap.mode === 'pro') setMode(snap.mode, false);
    // 任务页优先级：调用方显式指定（复用作品时按作品类型回对应页）＞ 快照 task ＞ 默认 video。
    // 仅临时缓存恢复(keepMeta)与「打开工作流」这类无明确目标态的场景，才把超分归一回 video，
    // 保证标签栏高亮与默认内容一致；复用超分作品时必须停在超分页，否则会空白。
    const restoredTask = ['swap', 'video', 'image', 'upscale'].includes(snap.task) ? snap.task : 'video';
    const requestedTask = ['swap', 'video', 'image', 'upscale'].includes(opts.task) ? opts.task : '';
    const startTask = requestedTask || (opts.keepMeta ? 'video' : (restoredTask === 'upscale' ? 'video' : restoredTask));
    setTask(startTask);
    wfApplyControls(restoredControls);

    // 视频工作台：视频片段数 / 参考模式会写工作台，必须先做；随后再灌入快照里的工作台，
    // 否则空视图会把恢复好的素材槽覆盖掉。
    if (typeof stSetShotCount === 'function') {
      stSetShotCount((state.video.shots || []).length || 1);
    }
    if (typeof stSetRefMode === 'function') stSetRefMode(stRefMode);
    if (Array.isArray(snap.workbench)) {
      stShotWorkbench.length = 0;
      snap.workbench.forEach(x => stShotWorkbench.push(wfClone(x)));
    }
    if (typeof stLoadWorkbench === 'function') stLoadWorkbench(state.video.activeShot || 0);
    if (typeof stPinRestore === 'function') stPinRestore(snap.pinState);
    if (typeof stCommonApplySnapshot === 'function') stCommonApplySnapshot(snap.common);
    // 素材格容量：恢复快照值并夹在合法范围；再关闭悬浮面板避免残留。
    if (typeof stSlotCaps !== 'undefined' && snap.slotCaps) {
      ['image', 'video', 'audio'].forEach(k => {
        const r = ST_CAP_RANGE[k];
        const v = Number(snap.slotCaps[k]);
        stSlotCaps[k] = Number.isFinite(v) ? Math.max(r.base, Math.min(r.max, v)) : r.base;
      });
    }
    if (typeof stCloseExtraPanel === 'function') ST_EXTRA_KINDS.forEach(k => stCloseExtraPanel(k));
    [stRenderMedia, stRenderMediaFloat, stRenderImgMedia, stRenderImgRefs, stRenderShotTabs,
     stRenderShots, stRenderSlots, stRenderSide, stOnCanvas, stOnMpChange, stOnSteps,
     stRenderLoras, syncBeginnerRecipeSelect, updateBeginnerSyncBanner].forEach(fn => {
      if (typeof fn === 'function') { try { fn(); } catch (_) {} }
    });
    if (typeof populateModelSelectors === 'function') {
      try { populateModelSelectors(); } catch (_) {}
    }
    // stLoadWorkbench 会重写提示词框；这里再灌一次控件，确保快照里的提示词最终生效。
    wfApplyControls(restoredControls);
    // 「生成后放大」不进工作流快照（data-wf-skip）：打开/复用工作流时也不从快照回填，
    // 必须显式归位「不使用」，避免同会话里上次选过的放大残留在 DOM、下次生成误触发防呆。
    ['stUpscaler', 'stUpscalerScale', 'stUpscalerFactor'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      if (id === 'stUpscaler') el.value = '';
      else if (id === 'stUpscalerScale') el.value = 'x2';
      else el.value = '2';
    });
    if (typeof stOnUpscalerChange === 'function') stOnUpscalerChange();
    // 控件全部回填后再刷新一次预览，确保时间轴/体检对应恢复后的当前页参数。
    if (typeof schedulePreview === 'function') schedulePreview(true);
  } finally {
    setTimeout(() => {
      wf.restoring = false;
      // keepMeta：临时缓存恢复，红点/文件名由 wfRestoreTemp 在同步阶段还原，这里不覆盖。
      if (!opts.keepMeta) wfSetDirty(false);
    }, 0);
  }
}

function wfResetToDefault() {
  wf.restoring = true;
  try {
    // state 回到初始值（用初始快照，页面载入时采集）。
    if (window.__wfDefaultState) wfRestoreState(window.__wfDefaultState);
    // 钉帧显式归位：wfApplyControls 对 checkbox 是 el.checked 直接赋值、不触发 onchange，
    // 只靠它关开关时 stPinState.enabled 与面板显隐不会同步（开关关了但面板还展开）。
    if (typeof stPinRestore === 'function') stPinRestore({ enabled: false });
    if (typeof stCommonReset === 'function') stCommonReset();
    // 素材格容量归位到基础九宫格。
    if (typeof stSlotCaps !== 'undefined') ['image', 'video', 'audio'].forEach(k => { stSlotCaps[k] = ST_CAP_RANGE[k].base; });
    if (typeof stCloseExtraPanel === 'function') ST_EXTRA_KINDS.forEach(k => stCloseExtraPanel(k));
    // 新建工作流：所有参数与素材格恢复默认，但媒体库是全局资产，保持原样不清空。
    // 当前视图的素材槽也要清空，否则后续 stSetShotCount→stSaveWorkbench 会把旧素材写回新工作台。
    if (typeof stSlots !== 'undefined') { stSlots.image.length = 0; stSlots.video.length = 0; stSlots.audio.length = 0; }
    stShotWorkbench.length = 0;
    stLoras.length = 0;
    stLoras.push({ file: 'auto', strength: 1.0 });
    stRefMode = 'ref';
    if (typeof setMode === 'function') setMode('pro', false);
    if (typeof setTask === 'function') setTask('video');
    wfApplyControls(window.__wfDefaultControls || {});
    // 「生成后放大」带 data-wf-skip 不进缓存；新建工作流时必须显式归位「不使用」，
    // 否则上次选过的 RelayVSR 会残留在 DOM 里，下次生成被误判为「开了放大但没装模型」。
    ['stUpscaler', 'stUpscalerScale', 'stUpscalerFactor'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      if (id === 'stUpscaler') el.value = '';
      else if (id === 'stUpscalerScale') el.value = 'x2';
      else el.value = '2';
    });
    if (typeof stOnUpscalerChange === 'function') stOnUpscalerChange();
    if (typeof stSetShotCount === 'function') stSetShotCount(1);
    if (typeof stSetRefMode === 'function') stSetRefMode('ref');
    if (typeof stLoadWorkbench === 'function') stLoadWorkbench(0);
    [stRenderMedia, stRenderMediaFloat, stRenderImgMedia, stRenderImgRefs, stRenderShotTabs,
     stRenderShots, stRenderSlots, stRenderSide, stOnCanvas, stOnMpChange, stOnSteps,
     stRenderLoras, resetVideoToAuto, syncBeginnerRecipeSelect, updateBeginnerSyncBanner].forEach(fn => {
      if (typeof fn === 'function') { try { fn(); } catch (_) {} }
    });
  } finally {
    setTimeout(() => { wf.restoring = false; }, 0);
  }
  wfSetName('');
  wfSetDirty(false);
  // 新建后立刻把默认状态作为新的临时工作流落盘。
  setTimeout(() => wfPersistTemp(true), 0);
  toast(window.I18n?.language === 'en' ? 'New workflow created' : '已新建工作流');
}

async function wfDoSave(name) {
  const payload = wfSnapshot();
  const res = await apiJson('/api/workflow/save', {
    method: 'POST', body: JSON.stringify({ filename: name, data: payload })
  });
  wfSetName(res.filename.replace(/\.jv$/i, ''));
  wfSetDirty(false);
  return res;
}

// 保存：有文件名直接覆盖；无文件名弹命名框。
function wfSave() {
  if (wf.name) {
    wfDoSave(wf.name).then(() => toast(window.I18n?.language === 'en' ? 'Workflow saved' : '工作流已保存'))
      .catch(e => toast('保存失败：' + e.message));
  } else {
    wfOpenNameDialog('save');
  }
}

// 另存为：总是弹命名框。
function wfSaveAs() { wfOpenNameDialog('saveas'); }

function wfOpenNameDialog(purpose) {
  wf.pending = { type: purpose };
  const en = window.I18n?.language === 'en';
  const title = document.getElementById('wfNameTitle');
  const hint = document.getElementById('wfNameHint');
  const ok = document.getElementById('wfNameOkBtn');
  const input = document.getElementById('wfNameInput');
  const renaming = purpose === 'rename';
  if (title) title.textContent = renaming ? (en ? 'Rename workflow' : '重命名工作流')
    : purpose === 'saveas' ? (en ? 'Save workflow as' : '另存为工作流')
    : (en ? 'Save workflow' : '保存工作流');
  if (hint) hint.textContent = renaming
    ? (en ? 'Only renames this workflow; saving to a file is done by the Save button.' : '仅修改该工作流的名称，保存文件仍由保存按钮完成。')
    : (en ? 'Saved to the local workflows folder as .jv (JSON).' : '保存到本机 workflows 目录，格式为 .jv（JSON）。');
  if (ok) ok.textContent = renaming ? (en ? 'Rename' : '重命名') : (en ? 'Save' : '保存');
  if (input) {
    input.value = (purpose === 'save' || purpose === 'rename') ? (wf.name || '') : (wf.name || '');
    setTimeout(() => { input.focus(); input.select(); }, 40);
  }
  openModal('wfNameModal');
}

// 点击顶部文件名：已保存的工作流→重命名（不保存文件）；未保存的临时工作流→直接弹保存对话框。
function wfOnNameClick() {
  if (wf.name) wfOpenNameDialog('rename');
  else wfOpenNameDialog('save');
}

async function wfConfirmName() {
  const input = document.getElementById('wfNameInput');
  const name = (input?.value || '').trim();
  if (!name) return toast(window.I18n?.language === 'en' ? 'Enter a file name' : '请填写文件名');
  const purpose = wf.pending?.type || 'save';
  // 重命名：真正重命名 workflows/ 下的 .jv 文件（不是另存副本）。
  // 仅当该工作流已经保存过（磁盘上有文件）时才改名；未保存的走保存流程。
  if (purpose === 'rename') {
    const oldName = wf.name || '';
    if (!oldName) {
      // 尚未落盘：没有可改的文件，退化为保存。
      try {
        const res = await wfDoSave(name);
        closeModal('wfNameModal');
        wf.pending = null;
        toast((window.I18n?.language === 'en' ? 'Saved: ' : '已保存：') + res.filename);
      } catch (e) { toast((window.I18n?.language === 'en' ? 'Save failed: ' : '保存失败：') + e.message); }
      return;
    }
    try {
      const res = await apiJson('/api/workflow/rename', {
        method: 'POST', body: JSON.stringify({ old_filename: oldName, new_filename: name })
      });
      wfSetName(res.filename.replace(/\.jv$/i, ''));
      wfSetDirty(false);
      closeModal('wfNameModal');
      wf.pending = null;
      toast((window.I18n?.language === 'en' ? 'Renamed: ' : '已重命名为：') + res.filename);
    } catch (e) {
      toast((window.I18n?.language === 'en' ? 'Rename failed: ' : '重命名失败：') + e.message);
    }
    return;
  }
  try {
    const res = await wfDoSave(name);
    closeModal('wfNameModal');
    if (purpose === 'new') {
      wfResetToDefault();
    } else {
      toast((window.I18n?.language === 'en' ? 'Saved: ' : '已保存：') + res.filename);
    }
    wf.pending = null;
  } catch (e) {
    toast('保存失败：' + e.message);
  }
}

// 新建：无 dirty 直接新建；有 dirty 弹确认（是/否）。
function wfNew() {
  if (!wf.dirty) { wfResetToDefault(); return; }
  wf.pending = { type: 'new' };
  const en = window.I18n?.language === 'en';
  const dlg = document.getElementById('wfConfirmModal');
  const ttl = document.getElementById('wfConfirmTitle');
  const desc = document.getElementById('wfConfirmDesc');
  if (ttl) ttl.textContent = en ? 'Save current workflow?' : '保存当前工作流？';
  if (desc) desc.textContent = en
    ? 'The current workflow has unsaved changes. Save it before creating a new one?'
    : '当前工作流有未保存的修改，是否先保存再新建？';
  openModal('wfConfirmModal');
}

function wfConfirmYes() {
  closeModal('wfConfirmModal');
  if (wf.name) {
    wfDoSave(wf.name).then(() => { wfResetToDefault(); wf.pending = null; })
      .catch(e => { toast('保存失败：' + e.message); });
  } else {
    wf.pending = { type: 'new' };
    wfOpenNameDialog('new');
  }
}

function wfConfirmNo() {
  closeModal('wfConfirmModal');
  wf.pending = null;
  wfResetToDefault();
}

async function wfOpenPicker() {
  try {
    const data = await apiJson('/api/workflow/list');
    const list = document.getElementById('wfPickerList');
    if (!list) return;
    const items = data.items || [];
    list.innerHTML = items.length
      ? items.map(it => `<div class="tpl-row" style="display:flex;align-items:center;gap:8px;padding:9px 10px;border:1px solid var(--line);border-radius:8px;margin-bottom:6px;cursor:pointer;" onclick="wfLoad('${esc(it.filename)}')">
          <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;">${esc(it.filename)}</span>
          <span style="color:var(--ink-3);font-size:11px;">${(it.size/1024).toFixed(1)} KB</span>
          <button type="button" class="tpl-del" data-tip="删除" onclick="event.stopPropagation();wfDelete('${esc(it.filename)}')">×</button>
        </div>`).join('')
      : `<div class="tpl-empty" style="color:var(--ink-3);font-size:12.5px;text-align:center;padding:24px;">${window.I18n?.language === 'en' ? 'No saved workflows yet' : '还没有保存的工作流'}</div>`;
    openModal('wfPickerModal');
  } catch (e) { toast('读取工作流列表失败：' + e.message); }
}

async function wfLoad(filename) {
  try {
    const res = await apiJson('/api/workflow/load?filename=' + encodeURIComponent(filename));
    if (wf.dirty && !(await jvConfirm(
      I18n.text('打开工作流'),
      I18n.text('当前工作流有未保存的修改，打开所选工作流会覆盖这些修改，是否继续？'),
      I18n.text('继续打开'), I18n.text('取消')))) return;
    wfApplySnapshot(res.data);
    wfSetName(filename.replace(/\.jv$/i, ''));
    wfSetDirty(false);
    closeModal('wfPickerModal');
    toast((window.I18n?.language === 'en' ? 'Opened: ' : '已打开：') + filename);
  } catch (e) { toast('打开失败：' + e.message); }
}

async function wfDelete(filename) {
  if (!(await jvConfirm(I18n.text('删除工作流'),
      (window.I18n?.language === 'en' ? 'Delete ' : '确认删除 ') + filename + '?',
      I18n.text('删除'), I18n.text('取消')))) return;
  try {
    await apiJson('/api/workflow/' + encodeURIComponent(filename), { method: 'DELETE' });
    wfOpenPicker();
  } catch (e) { toast('删除失败：' + e.message); }
}

async function wfOpenFolder() {
  try { await apiJson('/api/workflow/open-folder', { method: 'POST', body: '{}' }); }
  catch (e) { toast('打开目录失败：' + e.message); }
}

// dirty + 临时缓存事件委托：仅专业模式（视频生成）表单改动标脏并实时备份；恢复/重置期间忽略。
// 新手模式 / 其他玩法 / 图像 / 超分等页面参数彼此解耦，不写工作流缓存（jvWorkflowTemp）。
const WF_NO_CACHE_SEL = '#wfNameModal, #wfConfirmModal, #wfPickerModal, #jvDialogModal, ' + JV_NON_VIDEO_PAGE_SEL;
function wfEventInCacheScope(el) { return !(el && el.closest?.(WF_NO_CACHE_SEL)); }
document.addEventListener('input', e => {
  if (wf.restoring || wf._collecting || !wfEventInCacheScope(e.target)) return;
  wfSetDirty(true); wfPersistTemp();
}, true);
document.addEventListener('change', e => {
  if (wf.restoring || wf._collecting || !wfEventInCacheScope(e.target)) return;
  wfSetDirty(true); wfPersistTemp(true);
}, true);

// 快捷键 Ctrl+S 保存 / Ctrl+N 新建 / Ctrl+O 打开（Mac 用 Cmd）。
document.addEventListener('keydown', e => {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return;
  const k = e.key.toLowerCase();
  if (k === 's') { e.preventDefault(); wfSave(); }
  else if (k === 'n') { e.preventDefault(); wfNew(); }
  else if (k === 'o') { e.preventDefault(); wfOpenPicker(); }
});

// 写入策略：文本/富文本在退出编辑（focusout）时同步；滑块在松开（change/pointerup）时同步；
// 切换类（下拉/勾选/点选）change 立即同步；其它输入走短防抖。恢复期间一律跳过。
document.addEventListener('focusout', e => {
  if (wf.restoring || wf._collecting || !wfEventInCacheScope(e.target)) return;
  const t = e.target;
  if (t && (t.matches('input[type=text],input[type=number],input:not([type]),textarea') || t.isContentEditable)) {
    wfPersistTemp(true);
  }
}, true);
document.addEventListener('pointerup', e => {
  if (wf.restoring || wf._collecting || !wfEventInCacheScope(e.target)) return;
  if (e.target?.matches?.('input[type=range]')) wfPersistTemp(true);
}, true);
// 关闭/刷新（含语言切换触发的 reload）前强制落盘，避免 150ms 防抖窗口里的输入丢失。
// 关闭确认兜底：主窗口是 Edge --app 模式，脚本 window.close() 关不掉它，只有 beforeunload
// 能拦住用户点 X / Alt+F4。浏览器只认原生确认框（不可自定义），这是全项目唯一例外场景。
// 子窗口（生成监视器 / 预览，由 window.open 打开）自身有"关闭窗口"按钮，不拦，避免双重确认。
// __jvAllowUnload=true 由程序主动退出/更新 reload 时置位，放行不再弹框。
window.__jvAllowUnload = false;
window.addEventListener('beforeunload', (e) => {
  try { wfPersistTemp(true); } catch (_) {}
  if (window.__jvAllowUnload) return;
  const isChildWindow = /\b(monitor|preview)=1\b/.test(window.location.search);
  if (isChildWindow) return;
  // preventDefault + 非空 returnValue 双保险：Chromium/Edge 都要有用户手势历史才会弹，
  // 部分版本对空串 returnValue 不弹，故给非空文本（文案由浏览器忽略，仅作触发标志）。
  e.preventDefault();
  e.returnValue = ' ';
});

/* ================= BOOT & STATUS SYNC ================= */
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

function populateModelSelectors() {
  const m = appStatus?.models || {};
  const dits = m.available_dit || [];
  // 视频/换人底座列表只排除图像生成模型（image / ideogram），其余全部开放自由搭配。
  const isPreset = d => d.catalog === true;
  const noImage = d => !String(d.role || '').includes('image') && d.role !== 'ideogram';
  const videoDits = dits.filter(noImage);
  const swapDits = dits.filter(noImage);
  // *0.5.24 Ideogram 4.6 底座也进图像页下拉（role=ideogram）。
  const imgDits = dits.filter(d => !isPreset(d) || d.role === 'image' || d.role === 'ideogram');
  const loras = m.available_loras || [];
  const tes = m.available_text_encoders || [];
  const vaes = m.available_image_vaes || [];
  const dwds = m.available_dwd_adapters || [];

  const optDit = (list, autoLabel) =>
    `<option value="auto">${esc(autoLabel)}</option>` +
    list.map(d => {
      const label = (I18n.language === 'en' && d.label_en) ? d.label_en : (d.label || '');
      return `<option value="${esc(d.filename)}" data-i18n-skip>${esc(label ? label + ' · ' + d.filename : d.filename)} (${d.precision.toUpperCase()} · ${d.size_gb}G)</option>`;
    }).join('');

  const fillKeep = (id, html, fallback) => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = html;
    if (prev && [...el.options].some(o => o.value === prev)) el.value = prev;
    else if (fallback != null && [...el.options].some(o => o.value === fallback)) el.value = fallback;
  };

  fillKeep('stCkpt', optDit(videoDits, I18n.t('opt.autoBestVideo')), 'auto');
  fillKeep('psCkpt', optDit(swapDits, I18n.t('opt.autoSwapEdit')), 'auto');
  fillKeep('stImgCkpt', optDit(imgDits, I18n.t('opt.autoImgBase')), 'auto');
  const imgVaeHtml = `<option value="auto" data-i18n-key="opt.auto">${I18n.t('opt.auto')}</option><option value="off" data-i18n-key="opt.off">${I18n.t('opt.off')}</option>` +
    vaes.map(v => `<option value="${esc(v.filename || v.name || '')}">${esc(v.filename || v.name || '')} (${v.size_gb ?? ''}G)</option>`).join('');
  fillKeep('stImgVae', imgVaeHtml, 'auto');

  // TE 下拉按底座架构隔离：H3 视频/生图共用 32B，也可选需要 Plato Key 的 2B 小编码器；
  // Ideogram 专用 8B 从不进 available_text_encoders，这里给图像下拉显式加 Ideogram 8B。
  const h3Tes = tes.filter(t => ['h3_32b', 'h3_plato'].includes(t.arch || 'h3_32b'));
  const ideogramTes = (m.catalog || []).filter(c => c.category === 'text_encoders' && c.group === 'ideogram' && c.installed)
    .map(c => ({ filename: c.filename, label: c.name, size_gb: c.size_gb, arch: 'ideogram_8b' }));
  // 需要 Plato Key 的小型编码器（2B）恒定排在最末尾，不随扫描/安装顺序变动。
  const teHtmlFor = arr => {
    const ordered = arr.filter(t => !t.needs_plato_key).concat(arr.filter(t => !!t.needs_plato_key));
    return `<option value="" data-i18n-key="opt.defaultTextEnc">${I18n.t('opt.defaultTextEnc')}</option>` +
      ordered.map(t => `<option value="${esc(t.filename)}" data-needs-plato-key="${t.needs_plato_key ? '1' : '0'}">${esc(t.label)} (${t.size_gb}G${t.needs_plato_key ? ' · 需 Plato Key' : ''})</option>`).join('');
  };
  const h3TeHtml = teHtmlFor(h3Tes);
  fillKeep('stTextEnc', h3TeHtml, '');
  fillKeep('psTextEnc', h3TeHtml, '');
  stImgTeHtml = teHtmlFor(h3Tes);
  stImgTeIdeogramHtml = teHtmlFor(ideogramTes.length ? ideogramTes : h3Tes);
  fillKeep('stImgTextEnc', stImgTeHtml, '');
  // 生图 LoRA 只列风格类（非加速/蒸馏、非 DWD），按文件名家族过滤，防止视频加速 LoRA 混入。
  const imgLoras = loras.filter(l => !l.is_dwd_adapter && !isDistillLoraJs(l.filename) &&
    !String(l.filename || '').toLowerCase().includes('codecopsd'));
  stImgLoraHtml = `<option value="none" data-i18n-key="opt.none">${I18n.t('opt.none')}</option>` +
    imgLoras.map(l => `<option value="${esc(l.filename)}" title="${esc(l.desc || (window.I18n?.text ? I18n.text(loraPurposeJs(l)) : loraPurposeJs(l)))}">${loraOptionLabelJs(l, true)}</option>`).join('');

  const dwdHtml = `<option value="" data-i18n-key="opt.noDwd">${I18n.t('opt.noDwd')}</option>` +
    dwds.map(d => `<option value="${esc(d.filename)}" data-i18n-skip>${esc(d.filename)}</option>`).join('');
  fillKeep('stDwd', dwdHtml, '');
  stSyncDwdOptions();

  // tela 0.5.20 ControlNet：从 catalog 里筛已安装的 controlnet 模型。
  const cnList = (m.catalog || []).filter(c => c.role === 'controlnet' && c.installed);
  const cnHtml = `<option value="" data-i18n-key="opt.none">${I18n.t('opt.none')}</option>` +
    cnList.map(c => `<option value="${esc(c.filename)}" data-i18n-skip>${esc(c.filename)} (${c.size_gb}G)</option>`).join('');
  fillKeep('stControlnet', cnHtml, '');

  const cleanLoras = loras;
  fillKeep('pvLora2', `<option value="" data-i18n-key="ui.lora.noSecondary">${I18n.t('ui.lora.noSecondary')}</option>` + cleanLoras.map(l => `<option value="${esc(l.filename)}" data-i18n-skip title="${esc(l.desc || (window.I18n?.text ? I18n.text(loraPurposeJs(l)) : loraPurposeJs(l)))}">${loraOptionLabelJs(l)}</option>`).join(''), '');

  refreshCompatibilitySelects();
  stSyncPlatoKeyUI();
  updateImgEngineBadge();
  syncBeginnerRecipeSelect();
  schedulePreview();
}

function stFillPrecisionSelects() {
  const en = window.I18n?.language === 'en';
  const fill = (id, opts, fallback) => {
    const el = document.getElementById(id);
    if (!el) return;
    const keep = el.value || fallback;
    el.innerHTML = opts.map(([v, zh, us]) =>
      `<option value="${esc(v)}" data-i18n-skip>${esc(en ? (us || zh) : zh)}</option>`).join('');
    el.value = [...el.options].some(o => o.value === keep) ? keep : fallback;
  };
  fill('stDitQuant', [
    ['auto', 'DiT 自动', 'DiT auto'],
    ['nvfp4', 'nvfp4 (50系)', 'nvfp4 (50-series)'],
    ['nvfp4a8', 'nvfp4a8', 'nvfp4a8'],
    ['w4a8', 'w4a8 (INT4)', 'w4a8 (INT4)'],
    ['int8', 'int8', 'int8'],
    ['bf16', 'bf16', 'bf16']
  ], 'auto');
  fill('stVaeDec', [
    ['int8', 'int8 (默认无缝羽化)', 'int8 (seamless default)'],
    ['int8:bf16', 'int8:bf16 (BF16高画质)', 'int8:bf16 (BF16 quality)'],
    ['int4', 'int4 (仅30系省显存)', 'int4 (30-series only)']
  ], 'int8');
}

function refreshCompatibilitySelects() {
  stFillPrecisionSelects();
  const m = appStatus?.models || {};
  const dits = m.available_dit || [];
  const loras = m.available_loras || [];
  const cc = appStatus?.env?.doctor?.gpu_cc || 0;

  const fillKeep = (id, html, fallback) => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = html;
    const prevOpt = [...el.options].find(o => o.value === prev && !o.disabled);
    if (prevOpt) el.value = prev;
    else if (fallback != null && [...el.options].some(o => o.value === fallback && !o.disabled)) el.value = fallback;
    else el.value = el.options[0]?.value || '';
  };

  // Group LoRAs by matching role in BOTH Beginner & Pro!
  const vidRole = inferVideoTargetRoleJs();
  const vidLoraHtml = buildGroupedLoraHtml(loras, vidRole, true, false);
  fillKeep('bVidLora', vidLoraHtml, state.video.lora);
  fillKeep('pvLora', vidLoraHtml, state.video.lora);
  // New UI LoRA rows are the source of truth; legacy selects stay as option registries only.
  if (typeof stRenderImgLoras === 'function' && document.getElementById('stImgLoraRows')) {
    stRenderImgLoras();
  }
  if (typeof stSyncLorasToState === 'function' && document.getElementById('stLoraRows')) {
    stSyncLorasToState();
  } else {
    state.video.lora = document.getElementById('pvLora')?.value || 'auto';
  }

  const swapLoraHtml = buildGroupedLoraHtml(loras, 'ref2va', true, false);
  fillKeep('bSwapLora', swapLoraHtml, state.swap.lora);
  fillKeep('psLora', swapLoraHtml, state.swap.lora);
  state.swap.lora = document.getElementById('psLora')?.value || 'auto';

  renderStackLora();

  // Enforce L0 + L2 quant & LoRA mode legal options for pvDitQuant / psDitQuant / pvLoraMode / pvVaeDec
  const applyQuantGates = (ckptSelId, quantSelId, loraModeSelId) => {
    const ckptVal = document.getElementById(ckptSelId)?.value || 'auto';
    const qSel = document.getElementById(quantSelId);
    const lmSel = loraModeSelId ? document.getElementById(loraModeSelId) : null;
    const explicit = ckptVal && ckptVal !== 'auto';
    const prec = explicit ? inferCkptPrecisionJs(ckptVal) : '';
    if (qSel) {
      for (const opt of qSel.options) {
        const v = opt.value;
        let dis = false;
        if ((v === 'nvfp4' || v === 'nvfp4a8') && cc > 0 && cc < 120) dis = true;
        if (explicit && v !== 'auto') {
          if (prec === 'nvfp4' && v !== 'nvfp4' && v !== 'nvfp4a8') dis = true;
          if (prec === 'int4' && v !== 'w4a8') dis = true;
          if (prec === 'int8' && v !== 'int8') dis = true;
          if (prec === 'bf16' && v !== 'bf16') dis = true;
        }
        opt.disabled = dis;
      }
      if (qSel.selectedOptions[0]?.disabled) qSel.value = 'auto';
    }
    if (lmSel) {
      const isLowbit = explicit && (prec === 'nvfp4' || prec === 'int4');
      for (const opt of lmSel.options) {
        opt.disabled = isLowbit && opt.value === 'fold';
      }
      if (lmSel.selectedOptions[0]?.disabled) lmSel.value = 'auto';
    }
  };
  applyQuantGates('stCkpt', 'stDitQuant', 'pvLoraMode');
  applyQuantGates('psCkpt', 'psDitQuant', null);

  const doc = appStatus?.env?.doctor || {};
  const caps = doc.tela_caps || {};

  // L0 + version gating for Attention quant (attn=fp4 requires Blackwell sm_120+ & tela >= 0.4.11)
  ['pvAttnQuant', 'psAttnQuant'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    for (const opt of sel.options) {
      if (opt.value === 'fp4') opt.disabled = (cc > 0 && cc < 120) || caps.attn_fp4 === false;
      else opt.disabled = false;
    }
    if (sel.selectedOptions[0]?.disabled) sel.value = 'auto';
  });

  // L0 + version gating for Video VAE decode (int4 sm_86 only; int8:bf16 requires tela >= 0.4.16)
  ['stVaeDec', 'psVaeDec'].forEach(id => {
    const vdSel = document.getElementById(id);
    if (!vdSel) return;
    for (const opt of vdSel.options) {
      if (opt.value === 'int4') opt.disabled = cc >= 90;
      else if (opt.value === 'int8:bf16') opt.disabled = caps.vae_bf16 === false;
      else opt.disabled = false;
    }
    if (vdSel.selectedOptions[0]?.disabled) vdSel.value = 'int8';
  });

  // Version gating for DnA --ref-cache (requires tela >= 0.4.9)
  ['stRefCache', 'psRefCache'].forEach(id => {
    const rcSel = document.getElementById(id);
    if (!rcSel) return;
    for (const opt of rcSel.options) {
      opt.disabled = caps.ref_cache === false && opt.value !== 'off';
    }
    if (rcSel.selectedOptions[0]?.disabled) rcSel.value = 'off';
  });

  enforceManualFoolproofing();
}

function updateImgEngineBadge() {
  const m = appStatus?.models || {};
  const ckpt = document.getElementById('stImgCkpt')?.value || 'auto';
  const isAuto = ckpt === 'auto';
  const hitsH3Img = isAuto ? !!m.has_h3_image_dit : ckpt.toLowerCase().includes('image');
  const hasAny = (m.available_dit || []).length > 0;
  ['stImgEngineBadge', 'bImgEngineBadge', 'pImgEngineBadge'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (hitsH3Img) {
      el.className = 'badge b-green';
      el.textContent = I18n.t('badge.imgNative');
    } else if (hasAny) {
      el.className = 'badge b-amber';
      el.textContent = isAuto ? I18n.t('badge.imgFallbackAuto') : I18n.t('badge.imgFallbackMan');
    } else {
      el.className = 'badge b-red';
      el.textContent = I18n.t('badge.imgNone');
    }
  });
  ['bImgEngineNote', 'pImgEngineNote'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (hitsH3Img) {
      el.style.color = 'var(--ink-3)';
      el.innerHTML = I18n.t('hint.imgNative');
    } else if (hasAny) {
      el.style.color = 'var(--amber)';
      el.innerHTML = isAuto ? I18n.t('hint.imgFallbackAuto') : I18n.t('hint.imgFallbackMan');
    } else {
      el.style.color = 'var(--red)';
      el.innerHTML = I18n.t('hint.imgNone');
    }
  });
}

/* ================= MODE, TASK & STAGE MOUNTING ================= */
function mountStage() {
  const host = document.getElementById(mode === 'beginner' ? 'begStageHost' : 'proStageHost');
  const other = document.getElementById(mode === 'beginner' ? 'proStageHost' : 'begStageHost');
  if (other) other.innerHTML = '';
  const tpl = document.getElementById('tplStage');
  if (host && tpl) host.innerHTML = tpl.innerHTML;
  ['swap', 'video', 'image'].forEach(k => document.getElementById('st-' + k)?.classList.toggle('hidden', k !== task));
  renderActiveStage();
  renderGallery();
}

function renderProRail() {
  const rails = {
    video: [
      ['01', '流派与底座', '配方 · DiT · LoRA', 'pv-1'],
      ['02', '素材与剧本', '参考 · AI写词 · 音轨', 'pv-2'],
      ['03', '画布与分段', '官方像素 · 长视频', 'pv-3'],
      ['04', '采样与防冲突', 'Sigmas · Spark · 实验', 'pv-4']
    ],
    swap: [
      ['01', '人物替换/编辑引擎', 'Ref2VA · Viggle · 缓存', 'ps-1'],
      ['02', '素材与指令', '角色 · 锚点 · AI识别', 'ps-2'],
      ['03', '画幅与防爆', '分段 · 试片 · 羽化VAE', 'ps-3']
    ],
    image: [
      ['01', '生图底座', 'H3-Image · 2D VAE', 'pi-1'],
      ['02', '画面与参考图', 'AI写词 · 1–9张合拍', 'pi-2'],
      ['03', '像素与采样', '4K/5K · 步数 · 种子', 'pi-3']
    ]
  }[task];
  const rail = document.getElementById('proRail');
  if (!rail || !rails) return;
  rail.innerHTML = `<div class="rail-cap">管线执行顺序</div>` + rails.map(r => `
    <button type="button" class="rail-btn" data-step="${r[3]}" onclick="expandStep('${r[3]}')">
      <span class="rail-num mono">${r[0]}</span>
      <div><div class="rail-t">${r[1]}</div><div class="rail-s">${r[2]}</div></div>
    </button>`).join('');
  syncRailFromDom();
  updateStepSummaries();
}

const DEFAULT_STEP = { swap: 'ps-2', video: 'pv-2', image: 'pi-2' };

function stepCardsOf(taskKey) {
  const box = document.getElementById('p-' + taskKey);
  return box ? Array.from(box.children).filter(c => c.classList.contains('card')) : [];
}

function syncRailActive(id) {
  document.querySelectorAll('#proRail .rail-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.step === id);
  });
}

function syncRailFromDom() {
  const open = stepCardsOf(task).find(c => !c.classList.contains('collapsed'));
  syncRailActive(open ? open.id : '');
}

function expandStep(id, doScroll = true) {
  const card = document.getElementById(id);
  if (!card) return;
  const box = card.parentElement;
  Array.from(box.children).forEach(c => {
    if (c.classList.contains('card')) c.classList.toggle('collapsed', c.id !== id);
  });
  syncRailActive(id);
  updateStepSummaries();
  if (doScroll) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resetSteps(taskKey) {
  const def = DEFAULT_STEP[taskKey];
  if (!def) return;
  stepCardsOf(taskKey).forEach(c => c.classList.toggle('collapsed', c.id !== def));
  syncRailFromDom();
  updateStepSummaries();
}

function setCardSummary(cardId, text) {
  const card = document.getElementById(cardId);
  if (!card) return;
  const hd = card.querySelector(':scope > .pipe-hd');
  if (!hd) return;
  let pill = hd.querySelector(':scope > .step-sum');
  if (!pill) {
    pill = document.createElement('span');
    pill.className = 'step-sum mono';
    hd.appendChild(pill);
  }
  pill.textContent = text || '';
}

function updateStepSummaries() {
  // Swap cards
  const engLbl = state.swap.engine === 'viggle_edit' ? 'Viggle Edit' : (state.swap.engine === 'viggle_swap' ? 'Viggle 6步' : 'Ref2VA');
  const psCkpt = document.getElementById('psCkpt')?.value || 'auto';
  setCardSummary('ps-1', `${engLbl} · ${psCkpt === 'auto' ? 'Auto' : psCkpt.slice(0, 18)}`);
  const swapMatParts = [];
  swapMatParts.push(state.swap.rolePath ? '参考图 ✓' : '缺参考图');
  swapMatParts.push(state.swap.vidPath ? (state.swap.vidMeta?.duration ? `原片 ${state.swap.vidMeta.duration}s` : '原视频 ✓') : '缺原视频');
  if (state.swap.extraRefs?.length) swapMatParts.push(`+${state.swap.extraRefs.length}图`);
  setCardSummary('ps-2', swapMatParts.join(' · '));
  setCardSummary('ps-3', `${state.swap.aspect || 'auto'} · ${state.swap.mp || '0.5'}MP · ${state.swap.durMode === 'preview_5s' ? '5s试片' : '全长'}`);

  // Video cards
  const activeR = recipes.find(r => r.id === activeRecipeId);
  const pvCkpt = document.getElementById('stCkpt')?.value || 'auto';
  setCardSummary('pv-1', activeR ? (activeR.short_name || activeR.name) : (pvCkpt === 'auto' ? 'Auto' : pvCkpt.slice(0, 22)));
  const vidParts = [];
  if (state.video.submode === 'multiref') vidParts.push(`多参 ${(state.video.multiItems || []).length}项`);
  else if (state.video.submode === 'fl2va') vidParts.push(`首尾帧 ${(state.video.firstPath ? 1 : 0) + (state.video.lastPath ? 1 : 0)}/2`);
  else vidParts.push(state.video.singlePath ? '单图 ✓' : '纯文生');
  vidParts.push(state.video.prompt?.trim() ? '提示词 ✓' : '待写词');
  setCardSummary('pv-2', vidParts.join(' · '));
  const vSize = VIDEO_SIZES[state.video.mp]?.[state.video.aspect] || '';
  setCardSummary('pv-3', `${vSize ? vSize + ' · ' : ''}${state.video.mp}MP · ${state.video.seconds}s`);
  const pvSamp = document.getElementById('stSampler')?.value || 'auto';
  const pvSteps = Number(document.getElementById('stSteps')?.value || 0);
  const pvKnotsRaw = (document.getElementById('stSigmaCustom')?.value || '').trim();
  const pvKnotPts = pvKnotsRaw ? pvKnotsRaw.split(/[\s,，]+/).filter(Boolean).length : 0;
  const pvStepTxt = pvKnotPts >= 2 ? `${pvKnotPts - 1}步(Sigmas)` : (pvSteps > 0 ? `${pvSteps}步` : '自动步');
  const pvCfg = document.getElementById('stCfg')?.value || '1.0';
  setCardSummary('pv-4', `${pvSamp} · ${pvStepTxt} · CFG ${pvCfg}`);

  // Image cards
  const piCkpt = document.getElementById('piCkpt')?.value || 'auto';
  setCardSummary('pi-1', piCkpt === 'auto' ? 'H3-Image · Auto' : piCkpt.slice(0, 22));
  const imgRefsCnt = (state.image.refs || []).length;
  setCardSummary('pi-2', `${imgRefsCnt ? `参考 ${imgRefsCnt}图 · ` : ''}${state.image.prompt?.trim() ? '提示词 ✓' : '待写词'}`);
  const iSize = IMAGE_SIZES[`${state.image.aspect}|${state.image.mp}`] || '';
  setCardSummary('pi-3', `${iSize ? iSize + ' · ' : ''}${(state.image.mp || '4mp').toUpperCase()}`);
}

document.addEventListener('click', (e) => {
  const hd = e.target.closest('#proView .card > .pipe-hd');
  if (!hd) return;
  const op = e.target.closest('button, a, select, input, summary, label');
  if (op && hd.contains(op)) return;
  const card = hd.parentElement;
  if (card.classList.contains('collapsed')) {
    expandStep(card.id, false);
  } else {
    card.classList.add('collapsed');
    syncRailFromDom();
    updateStepSummaries();
  }
});

function setMode(m, persist = false) {
  mode = m;
  document.getElementById('btn-beg')?.classList.toggle('active', m === 'beginner');
  document.getElementById('btn-pro')?.classList.toggle('active', m === 'pro');
  document.getElementById('beginnerView')?.classList.toggle('hidden', m !== 'beginner');
  document.getElementById('proView')?.classList.toggle('hidden', m !== 'pro');
  const proStack = document.querySelector('#proView .p-layout > .stack');
  if (proStack) proStack.classList.toggle('is-video', task === 'video' && m === 'pro');
  mountStage();
  if (m === 'pro') { renderProRail(); renderRecipePills(); drawSig(); resetSteps(task); }
  syncBeginnerRecipeSelect();
  updateBeginnerSyncBanner();
  schedulePreview(true);
  if (task === 'upscale') {
    document.getElementById('beginnerView')?.classList.add('hidden');
    document.getElementById('proView')?.classList.add('hidden');
    document.getElementById('upscaleView')?.classList.remove('hidden');
    if (typeof stRenderUpQueue === 'function') stRenderUpQueue();
    if (typeof loadGallery === 'function') loadGallery().then(() => { if (typeof stRenderUpLib === 'function') stRenderUpLib(); }).catch(() => {});
  }
  if (persist) apiJson('/api/settings', { method: 'POST', body: JSON.stringify({ user_ui_mode: m }) }).catch(() => {});
}

function getSwapCtaLabel() {
  if (state.swap.engine === 'viggle_swap') return '开始 Viggle 人物替换';
  if (state.swap.engine === 'viggle_edit') return '开始 Viggle 视频编辑';
  return '开始人物替换';
}

/* ================= UPSCALE TASK (RelayVSR / SeedVR2) ================= */
function stOnUpscaleChange() {
  const g = id => document.getElementById(id)?.value ?? '';
  const u = state.upscale;
  u.upscaler = g('upUpscaler') || 'relayvsr';
  u.scale = Number(g('upScale')) || 2;
  u.quant = g('upQuant') || 'auto';
  u.colorFix = g('upColorFix') || 'lab';
  u.detail = Number(g('upDetail'));
  u.interval = Number(g('upInterval')) || 0;
  u.batchSize = Number(g('upBatch')) || 0;
  u.overlap = Number(g('upOverlap')) || 0;
  u.tile = Number(g('upTile')) || 0;
  u.tileOverlap = Number(g('upTileOverlap')) || 0;
  u.noise = Number(g('upNoise'));
  u.seed = Number(g('upSeed')) || -1;
  u.crf = Number(g('upCrf')) || 16;
  // 放大器变了 → 配套 VAE 联动切换；倍率按底座自动锁定 / 未下载灰化。
  if (typeof renderUpscaleModelStatus === 'function') renderUpscaleModelStatus();
  schedulePreview(true);
}

function stSyncUpscaleUI() {
  const u = state.upscale;
  const s = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined && v !== null) el.value = v; };
  s('upUpscaler', u.upscaler); s('upScale', u.scale);
  s('upQuant', u.quant); s('upColorFix', u.colorFix); s('upDetail', u.detail);
  s('upInterval', u.interval); s('upBatch', u.batchSize); s('upOverlap', u.overlap);
  s('upTile', u.tile); s('upTileOverlap', u.tileOverlap); s('upNoise', u.noise);
  s('upSeed', u.seed); s('upCrf', u.crf);
  renderUpscaleModelStatus();
  if (typeof stRenderUpLib === 'function') stRenderUpLib();
}

// 放大器底座 → 配套 VAE / catalog id。tela 只接收「底座:modifier」，VAE 按底座自动配对，
// 因此 VAE 下拉是联动只读展示，不做自由选择（选错底座/VAE 组合会导致引擎加载失败）。
const UP_PRESETS = [
  { value: 'relayvsr',    dit: 'relayvsr_x2_dit',    vae: 'relayvsr_x2_vae',  label: { zh: 'RelayVSR ×2（极速 · 推荐）', en: 'RelayVSR x2 (fastest · recommended)' } },
  { value: 'relayvsr-x4', dit: 'relayvsr_x4_dit',    vae: 'relayvsr_x4_vae',  label: { zh: 'RelayVSR ×4（原生 4 倍 · tela 0.5.20）', en: 'RelayVSR x4 (native 4x · tela 0.5.20)' } },
  { value: 'seedvr2',     dit: 'seedvr2_3b_dit',     vae: 'seedvr2_ema_vae',  label: { zh: 'SeedVR2 3B（质感时序）', en: 'SeedVR2 3B (texture & temporal)' } },
  { value: 'seedvr2-7b',  dit: 'seedvr2_7b_sharp_dit', vae: 'seedvr2_ema_vae', label: { zh: 'SeedVR2 7B Sharp（旗舰锐度）', en: 'SeedVR2 7B Sharp (flagship clarity)' } },
];
function upPreset(v) { return UP_PRESETS.find(p => p.value === v) || UP_PRESETS[0]; }
function upModelById(cat, id) { return (cat || []).find(c => c.id === id); }
// 模型清单双语：优先取 *_en 字段（英文界面），否则退回中文字段。
// 新增模型时按 name/desc/badge + name_en/desc_en/badge_en 成对准备即可。
function catField(c, field) {
  if (!c) return '';
  const en = I18n.language === 'en';
  const v = en ? c[field + '_en'] : c[field];
  return v || c[field] || '';
}

function renderUpscaleModelStatus() {
  const en = I18n.language === 'en';
  // appStatus 是模块级 let（非 window 属性），必须直接引用；否则 catalog 恒空、永远显示未下载。
  const cat = (appStatus?.models?.catalog || mgrScan?.catalog || []);
  const pick = state.upscale.upscaler || 'relayvsr';
  const preset = upPreset(pick);
  const vaeItem = upModelById(cat, preset.vae);
  const vaeOk = !!(vaeItem?.installed);
  const needed = [preset.dit, preset.vae];
  const missing = needed.filter(id => id && !(upModelById(cat, id)?.installed));

  // —— 放大器底座下拉：已下载/未下载分组，选项文本带状态标记 + 模型全名 ——
  const ampSel = document.getElementById('upUpscaler');
  if (ampSel) {
    const opt = (p) => {
      const ok = !!upModelById(cat, p.dit)?.installed;
      const full = catField(upModelById(cat, p.dit), 'name');
      const mark = ok ? '⭐' : '⬇';
      return `<option value="${esc(p.value)}" data-i18n-skip>${mark} ${esc(p.label[en ? 'en' : 'zh'])}${full ? ' · ' + esc(full) : ''}</option>`;
    };
    const okGroup = UP_PRESETS.filter(p => !!upModelById(cat, p.dit)?.installed);
    const noGroup = UP_PRESETS.filter(p => !upModelById(cat, p.dit)?.installed);
    const grp = (label, arr) => arr.length ? `<optgroup label="${esc(label)}">${arr.map(opt).join('')}</optgroup>` : '';
    ampSel.innerHTML = grp(en ? 'Downloaded' : '已下载', okGroup) + grp(en ? 'Not downloaded' : '未下载', noGroup);
    if ([...ampSel.options].some(o => o.value === pick)) ampSel.value = pick;
  }

  // —— 配套 VAE 下拉：当前底座配对的那一个，联动只读（带状态标记） ——
  const vaeSel = document.getElementById('upVae');
  if (vaeSel) {
    const vLabel = catField(vaeItem, 'name') || (en ? 'Bundled VAE' : '配套 VAE');
    const vMark = vaeOk ? '⭐' : '⬇';
    vaeSel.innerHTML = `<option value="${esc(preset.vae)}" data-i18n-skip>${vMark} ${esc(vLabel)}${vaeItem ? ' · ' + esc(vaeItem.size_gb || '') + 'GB' : ''}</option>`;
    vaeSel.value = preset.vae;
    vaeSel.disabled = false;
  }

  // —— 量化 / 放大倍率联动 ——
  // relayvsr 的倍率由底座决定（×2→2、×4→4），自动锁死；seedvr2 才允许手动改。
  // 未下载模型（底座或 VAE 缺任一）时量化与倍率都灰化，VAE 下拉保持原宽，右侧露出「获取模型」按钮。
  const isRelay = preset.value.startsWith('relayvsr');
  const needModel = missing.length > 0;
  const quantSel = document.getElementById('upQuant');
  const scaleSel = document.getElementById('upScale');
  if (quantSel) quantSel.disabled = needModel;
  if (scaleSel) {
    scaleSel.disabled = needModel || isRelay;
    if (isRelay) {
      const matched = preset.value === 'relayvsr-x4' ? '4' : '2';
      scaleSel.value = matched;
      state.upscale.scale = Number(matched);
    }
  }
  // VAE 下拉不再缩短；获取模型按钮固定在整行最右，按缺模型状态显示。

  // 记录当前放大器缺哪些模型，供「获取模型」按钮跳转后高亮定位（底座 + 配套 VAE）。
  window.__upMissingModels = missing;
  const getBtn = document.getElementById('upGetModel');
  if (getBtn) getBtn.classList.toggle('hidden', !needModel);
}

/* ---- 超分页：资产库快选 + 放大任务队列（多选上传 / 循环放大） ---- */
let _upLibExpanded = false;
let _upTaskNo = 0;

// 构造超分共享参数（只含 UpscaleReq 字段，绝不掺入视频字段）。
function stBuildUpscalePayload() {
  const u = state.upscale;
  const pick = UP_PRESETS.some(p => p.value === u.upscaler) ? u.upscaler : UP_PRESETS[0].value;
  return {
    upscaler: pick,
    latent_upscaler: '',
    latent_steps: 2,
    latent_split: '',
    scale: u.scale, quant: u.quant, detail: u.detail,
    interval: u.interval, color_fix: u.colorFix, batch_size: u.batchSize,
    overlap: u.overlap, tile: u.tile, tile_overlap: u.tileOverlap, noise: u.noise,
    seed: u.seed, crf: u.crf, pix_fmt: u.pixFmt, extra_args: u.extraArgs,
    source_page: 'upscale'
  };
}

// 加入一条放大任务（按 path 去重）；status: pending | running | done | error。
function stAddUpTask(item) {
  const path = (item.path || '').trim();
  if (!path) return false;
  const q = state.upscale.tasks;
  if (q.some(t => t.path === path)) {
    toast(I18n.language === 'en' ? 'Already in the upscale list' : '该媒体已在任务列表中');
    return false;
  }
  q.push({
    id: ++_upTaskNo, name: item.name || path.split(/[\\/]/).pop(), path,
    url: item.url || '', source: item.source || 'upload',
    status: 'pending', progress: 0, outName: '', outUrl: '', err: ''
  });
  stRenderUpQueue();
  return true;
}
function stRemoveUpTask(id) {
  const q = state.upscale.tasks;
  const t = q.find(x => x.id === id);
  if (!t) return;
  if (t.status === 'running') return toast(I18n.language === 'en' ? 'Cannot remove a running task' : '正在处理的任务不能移除');
  state.upscale.tasks = q.filter(x => x.id !== id);
  stRenderUpQueue();
}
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
  ov.style.top = r.top + 'px';
  ov.style.left = r.left + 'px';
  ov.style.width = r.width + 'px';
  ov.style.height = r.height + 'px';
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

function onVideoDwdChange() {
  const dwdVal = document.getElementById('stDwd')?.value || '';
  if (dwdVal && !expertOverride) {
    const dits = appStatus?.models?.available_dit || [];
    const fl2vaInt8 = dits.find(d => d.role === 'fl2va' && d.precision === 'int8');
    if (fl2vaInt8) document.getElementById('stCkpt').value = fl2vaInt8.filename;
    syncVidField('lora', 'none', { skipAlign: true });
    state.video.adv.lora2 = '';
    document.getElementById('stDitQuant').value = 'auto';
    document.getElementById('stSampler').value = 'piflow';
    document.getElementById('stSteps').value = 0;
    document.getElementById('stSigmaCustom').value = '';
    document.getElementById('stShift').value = '';
    document.getElementById('stCfg').value = 1.0;
    document.getElementById('pvNegWrap')?.classList.add('hidden');
    document.getElementById('stStepCache').value = 'off';
    document.getElementById('stSpark').value = 'on';
    document.getElementById('stTau').value = '';
    document.getElementById('stWarm').value = '';
    document.getElementById('stMinRows').value = '';
    document.getElementById('stWinMode').value = 'off';
    document.getElementById('pvWinManualRow').classList.add('hidden');
    activeRecipeId = 'builtin_pih3_dwd';
    state.video.proCustomized = false;
    refreshCompatibilitySelects();
    renderRecipePills();
    syncBeginnerRecipeSelect();
    updateBeginnerSyncBanner();
    drawSig();
    toast('已联动切换至 pi-H3 4步 DWD (FL2VA INT8 + piflow 4步 + 单次直出)');
  } else if (!dwdVal && activeRecipeId === 'builtin_pih3_dwd') {
    activeRecipeId = '';
    if (!expertOverride) {
      document.getElementById('stSampler').value = 'auto';
      document.getElementById('stSteps').value = 0;
      document.getElementById('stWinMode').value = 'auto';
    }
    renderRecipePills();
    syncBeginnerRecipeSelect();
    updateBeginnerSyncBanner();
  }
  schedulePreview();
}

function markProCustom() {
  if (task === 'video') {
    activeRecipeId = '';
    state.video.proCustomized = true;
    renderRecipePills();
    syncBeginnerRecipeSelect();
    updateBeginnerSyncBanner();
  }
}

function onStepsInput() {
  // 🔴 优先级：自定义 Sigmas > 手动步数。步数框仅保留数值，不再清空用户填的 Sigmas；
  // 真正以谁为准由后端按优先级裁决（有 Sigmas 时步数框数值被忽略但原样保留给用户看）。
  markProCustom();
  schedulePreview();
}

function onKnotsInput() {
  // 🔴 自定义 Sigmas 优先级最高：填了就以它为准，忽略步数框与 DWD，但两者数值都原样保留给用户看，
  // 不再清零步数、也不再弹"不能填"的拦截（加速 LoRA 仍正常生效）。
  const raw = document.getElementById('stSigmaCustom')?.value.trim() || '';
  if (raw) {
    if (!expertOverride) {
      const fam = inferLoraFamilyJs(state.video.lora);
      const hasDwd = !!(document.getElementById('stDwd')?.value);
      if (hasDwd && fam !== 'none' && fam !== 'auto') {
        toast('ℹ 已填自定义 Sigmas：本次忽略 DWD 与步数框，按加速 LoRA + Sigmas 生成');
      } else {
        toast('ℹ 已填自定义 Sigmas：本次以 Sigmas 为准，步数框数值已忽略（保留未改动）');
      }
    }
  }
  drawSig();
  markProCustom();
  enforceManualFoolproofing();
  schedulePreview();
}

function onCfgInput() {
  const el = document.getElementById('stCfg');
  if (!el) return;
  let val = Number(el.value || 1.0);
  if (val > 1.0 && !expertOverride) {
    const fam = inferLoraFamilyJs(state.video.lora);
    const hasDwd = !!(document.getElementById('stDwd')?.value);
    const wm = document.getElementById('stWinMode')?.value || 'auto';
    if (hasDwd || fam === 'pika' || fam === 'pika_8step' || fam === 'lightx2v') {
      el.value = '1.0';
      val = 1.0;
      toast('⛔ 防呆拦截：蒸馏 LoRA / pi-H3 DWD 仅支持 CFG=1.0（拉高会过曝崩坏，开启「自由实验模式」可强制解锁）');
    } else if (wm === 'manual') {
      el.value = '1.0';
      val = 1.0;
      toast('⛔ 防呆拦截：手动分段与 CFG > 1.0 引擎级互斥，请先关闭分段再调高 CFG');
    }
  }
  document.getElementById('pvNegWrap')?.classList.toggle('hidden', val <= 1);
  markProCustom();
  enforceManualFoolproofing();
  schedulePreview();
}

function onSamplerChange() {
  markProCustom();
  enforceManualFoolproofing();
  schedulePreview();
}

function onStepCacheChange() {
  const sc = document.getElementById('stStepCache')?.value || 'off';
  if (sc !== 'off' && !expertOverride) {
    const fam = inferLoraFamilyJs(state.video.lora);
    const hasDwd = !!(document.getElementById('stDwd')?.value);
    if (hasDwd || fam === 'pika' || fam === 'pika_8step' || fam === 'lightx2v') {
      document.getElementById('stStepCache').value = 'off';
      toast('⛔ 防呆拦截：4~8 步蒸馏加速流禁用 TeaCache 跳步，避免残影掉细节');
    }
  }
  markProCustom();
  enforceManualFoolproofing();
  schedulePreview();
}

// Viggle Remake 底座内置 6 步曲线：锁定 LoRA / DWD 区域并展示提示，避免额外叠加加速 LoRA 崩坏。
function stApplyRemakeLock() {
  const on = !!document.getElementById('stRemakeMode')?.value;
  ['stLoraCard', 'stDwdCard'].forEach(id => document.getElementById(id)?.classList.toggle('jv-remake-locked', on));
  document.getElementById('stRemakeLockNote')?.classList.toggle('show', on);
}

// 视频页详细参数开启 Viggle Remake 人物替换：与多分镜、Spectral 互斥，自动收敛。
function stOnRemakeModeChange() {
  const sel = document.getElementById('stRemakeMode');
  const val = sel?.value || '';
  if (val && (state.video.shotsMode || (state.video.shots || []).length > 1)) {
    sel.value = '';
    stApplyRemakeLock();
    return toast('人物替换模式不支持多分镜，请先关闭多分镜');
  }
  if (val) {
    const sp = document.getElementById('stSpectral');
    if (sp && sp.value !== 'off') sp.value = 'off';
  }
  stApplyRemakeLock();
  markProCustom();
  enforceManualFoolproofing();
  if (typeof stOnVramManualChange === 'function') stOnVramManualChange();
  schedulePreview();
}

// *0.5.24 Spectral 独占模式：on / 效率模式(speed) 都与长视频分段互斥（不是只有 speed）。
// 正向：开 Spectral 时若当前已分段，先弹确认，确认后关分段再开启；取消则回滚。
async function stOnSpectralChange() {
  const sel = document.getElementById('stSpectral');
  const mode = sel?.value || 'off';
  if (mode !== 'off' && !expertOverride) {
    const wm = document.getElementById('stWinMode');
    const segActive = !!(wm && wm.value !== 'off');
    if (segActive) {
      const ok = await jvConfirm('Spectral 与视频分段互斥',
        'Spectral 谱追踪提速（开启 / 效率模式）与长视频分段互斥，两者不能同时生效。\n\n继续将关闭长视频分段（改为整段一次直出），再开启 Spectral。确定吗？',
        '关闭分段并开启', '取消');
      if (!ok) { sel.value = 'off'; return; }
      wm.value = 'off';
    }
    const shut = [];
    if (segActive) shut.push('分段');
    const offIfSet = (id, label) => { const e = document.getElementById(id); if (e && ((e.value||'').trim() && e.value !== 'off' && e.value !== 'auto')) { e.value = 'off'; shut.push(label); } };
    offIfSet('stGuidance', 'guidance');
    offIfSet('stSlg', 'slg');
    offIfSet('stControlnet', 'ControlNet');
    if (shut.length) toast('⚡ Spectral 独占：已自动关闭 ' + shut.join('、'));
  }
  markProCustom();
  enforceManualFoolproofing();
  if (typeof stSyncWinCfgVisibility === 'function') stSyncWinCfgVisibility();
  schedulePreview();
}

// 反向：Spectral 已开启时，若用户把分段模式从 off 改回 auto/manual（即将分段），
// 弹确认，确认后关 Spectral 再分段；取消则回滚分段模式为 off。拉时长本身在 mode=off 下不会分段，
// 真正的冲突触发点就是这里主动启用分段。
async function stOnWinModeChange() {
  const wm = document.getElementById('stWinMode');
  const sp = document.getElementById('stSpectral');
  const mode = wm?.value || 'auto';
  if (mode !== 'off' && sp && sp.value !== 'off' && !expertOverride) {
    const ok = await jvConfirm('Spectral 与视频分段互斥',
      'Spectral 谱追踪提速已开启，它与长视频分段互斥，两者不能同时生效。\n\n继续将关闭 Spectral，再启用长视频分段。确定吗？',
      '关闭 Spectral 并分段', '取消');
    if (!ok) wm.value = 'off';
    else { sp.value = 'off'; toast('已关闭 Spectral，启用长视频分段'); }
  }
  stOnSampling();
}

function setFieldHint(id, msg, level = '') {
  const el = document.getElementById(id);
  if (!el) return;
  if (!msg) {
    el.textContent = '';
    el.className = 'field-hint hidden';
  } else {
    el.textContent = msg;
    el.className = 'field-hint' + (level ? ' ' + level : '');
  }
}

function enforceManualFoolproofing() {
  const fam = inferLoraFamilyJs(state.video.lora);
  const hasDwd = !!(document.getElementById('stDwd')?.value);
  const cfgVal = Number(document.getElementById('stCfg')?.value || 1.0);
  const winMode = document.getElementById('stWinMode')?.value || 'auto';
  const knotsRaw = (document.getElementById('stSigmaCustom')?.value || '').trim();

  // 1. pvSampler: disable illegal samplers when !expertOverride
  const sampSel = document.getElementById('stSampler');
  if (sampSel) {
    let sampHint = '';
    for (const opt of sampSel.options) {
      const v = opt.value;
      let dis = false;
      if (!expertOverride && v !== 'auto') {
        if (hasDwd && v !== 'piflow') dis = true;
        else if (!hasDwd && fam === 'pika' && v !== 'lcm') dis = true;
        else if (!hasDwd && (fam === 'lightx2v' || fam === 'pika_8step' || fam === 'none') && v !== 'euler') dis = true;
      }
      opt.disabled = dis;
    }
    if (hasDwd) sampHint = 'DWD 锁定 piflow';
    else if (fam === 'pika') sampHint = 'Pika 6步仅配 lcm';
    else if (fam === 'lightx2v') sampHint = 'LightX2V 仅配 euler';
    else if (fam === 'none') sampHint = '无加速 LoRA 走 euler';
    setFieldHint('pvSamplerHint', !expertOverride ? sampHint : '');
  }

  // 2. pvStepCache: disable TeaCache on <=8-step distilled pipelines when !expertOverride
  const scSel = document.getElementById('stStepCache');
  const isShortDistill = hasDwd || fam === 'pika' || fam === 'pika_8step' || fam === 'lightx2v';
  if (scSel) {
    for (const opt of scSel.options) {
      opt.disabled = !expertOverride && isShortDistill && opt.value !== 'off';
    }
    if (!expertOverride && scSel.selectedOptions[0]?.disabled) scSel.value = 'off';
  }

  // 3. pvWinMode: disable manual windowing when DWD or CFG > 1.0
  const wmSel = document.getElementById('stWinMode');
  if (wmSel) {
    for (const opt of wmSel.options) {
      opt.disabled = !expertOverride && opt.value === 'manual' && (hasDwd || cfgVal > 1.0);
    }
  }

  // 4. pvCfg inline hint
  if (hasDwd) setFieldHint('pvCfgHint', 'DWD 仅支持 CFG=1.0', 'warn');
  else if (fam === 'pika' || fam === 'lightx2v' || fam === 'pika_8step') setFieldHint('pvCfgHint', '蒸馏 LoRA 锁定 1.0', '');
  else if (winMode === 'manual') setFieldHint('pvCfgHint', '分段与 CFG>1 互斥', 'warn');
  else setFieldHint('pvCfgHint', '');

  // 5. pvKnots inline hint —— 🔴 自定义 Sigmas 优先级最高，忽略 DWD 与步数框，加速 LoRA 仍生效。
  if (knotsRaw && hasDwd && fam !== 'none' && fam !== 'auto') {
    setFieldHint('pvKnotsHint', 'ℹ 自定义 Sigmas 生效：本次忽略 DWD 与步数框，按加速 LoRA + Sigmas 生成', '');
  } else if (knotsRaw) {
    setFieldHint('pvKnotsHint', 'ℹ 自定义 Sigmas 优先于「步数」框与 DWD，步数框数值保留但本次忽略', '');
  } else {
    setFieldHint('pvKnotsHint', '');
  }

  // 6. Spark / Warmup high-load hint
  const mpNum = parseFloat(state.video.mp) || 0.98;
  const mpSec = mpNum * (state.video.seconds || 5);
  const spVal = document.getElementById('stSpark')?.value || 'auto';
  const warmVal = Number(document.getElementById('stWarm')?.value || 0);
  if (mpSec >= 6.0 && (spVal === 'off' || warmVal >= 0.1)) {
    setFieldHint('pvSparkHint', `⚠ 当前 ${state.video.mp}MP × ${state.video.seconds}s 属于高负载，关闭 Spark 或 warmup=${warmVal} 会让前几步走 Dense 注意力大幅抬高显存与耗时。`, 'warn');
  } else {
    setFieldHint('pvSparkHint', '');
  }

  // 7. Swap psRefTokens vs psWinMode & codec_gazer foolproofing
  const psWm = document.getElementById('psWinMode')?.value || 'auto';
  const psRt = document.getElementById('psRefTokens');
  const noCodecGazer = appStatus?.env?.doctor?.codec_gazer === false;
  if (psRt) {
    for (const opt of psRt.options) {
      let dis = !expertOverride && psWm === 'manual' && opt.value !== 'full';
      if (!expertOverride && noCodecGazer && opt.value === 'codec') dis = true;
      opt.disabled = dis;
    }
    if (!expertOverride && psRt.selectedOptions[0]?.disabled) psRt.value = 'full';
    if (psWm === 'manual') {
      setFieldHint('psRefTokHint', '手动分段下仅支持 full（引擎互斥）', 'warn');
    } else if (noCodecGazer) {
      setFieldHint('psRefTokHint', 'Windows 版未内置 CodecOPSD 分析器，请用右侧 DnA 参考缓存', '');
    } else if (lastPreviewPlan?.effective?.use_window && task === 'swap' && psRt.value !== 'full') {
      setFieldHint('psRefTokHint', '当前长片已自动分段，执行时自动回退 full', 'warn');
    } else {
      setFieldHint('psRefTokHint', '');
    }
  }
}

function applyFieldHighlights(conflicts) {
  const allIds = [
    'stCkpt','stDitQuant','pvAttnQuant','pvLora','pvLoraMode','stDwd','stVaeDec','stRefCache',
    'stSampler','stSteps','stSigmaCustom','stShift','stCfg','stStepCache','stSpark','stWarm','stWinMode','pvExtra','pVidPrompt','pVidMp',
    'psCkpt','psDitQuant','psAttnQuant','psLora','psRefTokens','psRefCache','psVaeDec','psPins','bSwapPins','psKeyframeUntil','psWinMode','psExtra','pSwapMp',
    'stImgCkpt','stSpectral','stVideoCodec','stLatentMode','stLatentS1','stLatentS2','stSteps','stLatentScale','stLatentLiftW','stLatentLiftH','stRemakeMode',
    'stExtendPath','stPrefixNoiseAug','stGpuLimit','stQkvChunk'
  ];
  allIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.classList.remove('field-err', 'field-warn'); }
  });
  const mapIds = (c) => {
    const id = c.id || '';
    const t = [];
    if (id.includes('nvfp4') || id.includes('w4a4') || id.includes('quant_mismatch')) t.push('stCkpt','stDitQuant','psCkpt','psDitQuant');
    if (id.includes('attn_fp4')) t.push('pvAttnQuant','psAttnQuant');
    if (id.includes('vae_dec')) t.push('stVaeDec','psVaeDec');
    if (id.includes('ref_cache')) t.push('stRefCache','psRefCache');
    if (id.includes('pins')) t.push('psPins','bSwapPins','psKeyframeUntil');
    if (id.includes('remake') || id.includes('image_ckpt') || id.includes('submode') || id.includes('swap_fl2va')) t.push('stCkpt','psCkpt','stRemakeMode');
    if (id.includes('lowbit_lora_fold')) t.push('pvLoraMode');
    if (id.includes('dwd_requires')) t.push('stDwd','stCkpt');
    if (id.includes('dwd_with_lora')) t.push('stDwd','pvLora');
    if (id.includes('dwd_sampling')) t.push('stDwd','stSampler','stSteps','stSigmaCustom');
    if (id.includes('lora_ckpt_role') || id.includes('special_adapter')) t.push('pvLora','psLora');
    if (id.includes('video_lora_on_image')) t.push('stImgCkpt');
    if (id.includes('pika_sampling') || id.includes('lightx2v_sampling') || id.includes('native_too_few')) t.push('stSampler','stSigmaCustom','stSteps');
    if (id.includes('native_wrong_sampler')) t.push('stSampler');
    if (id.includes('invalid_knots')) t.push('stSigmaCustom');
    if (id.includes('cfg')) t.push('stCfg','stWinMode');
    if (id.includes('teacache')) t.push('stStepCache');
    if (id.includes('spectral')) t.push('stSpectral');
    if (id.includes('latent_')) t.push('stLatentMode','stLatentS1','stLatentS2','stSteps','stLatentScale','stLatentLiftW','stLatentLiftH');
    if (id.includes('window_dwd') || id.includes('dwd_ignores_prompt')) t.push('stWinMode','stDwd');
    if (id.includes('window_without_prompt') || id.includes('window_beat_count') || id.includes('single_pass_with_prompt')) t.push('stWinMode','pVidPrompt');
    if (id.includes('window_reftokens') || id.includes('codecopsd')) t.push('psRefTokens','psWinMode');
    if (id.includes('small_vram')) t.push('pVidMp','pSwapMp');
    if (id.includes('dense_attn')) t.push('stSpark','stWarm');
    if (id.includes('forced_single_pass')) t.push('stWinMode','psWinMode');
    if (id.includes('extra_')) t.push('pvExtra','psExtra');
    // 0.6.0 新增控件：续写 / 前缀加噪 / 显存上限
    if (id.startsWith('extend')) t.push('stExtendPath','stExtendDirection','stExtendFrames');
    if (id.startsWith('prefix_noise_aug')) t.push('stPrefixNoiseAug');
    if (id.startsWith('gpu_limit')) t.push('stGpuLimit');
    if (id.includes('spectral')) t.push('stExtendPath','stPrefixNoiseAug');
    return t;
  };
  for (const c of (conflicts || [])) {
    const cls = c.severity === 'error' ? 'field-err' : (c.severity === 'warn' ? 'field-warn' : '');
    if (!cls) continue;
    for (const fid of mapIds(c)) {
      const el = document.getElementById(fid);
      if (!el) continue;
      if (cls === 'field-err') { el.classList.remove('field-warn'); el.classList.add('field-err'); }
      else if (!el.classList.contains('field-err')) el.classList.add('field-warn');
    }
  }
}

function snapWindowInputs(prefix) {
  const fEl = document.getElementById(prefix + 'WinF');
  const oEl = document.getElementById(prefix + 'WinO');
  if (!fEl || !oEl) return;
  const wf = Math.max(4, Math.round(((Number(fEl.value) || 141) - 5) / 17)) * 17 + 5;
  const maxJ = Math.max(1, Math.floor((wf - 5) / 17) - 1);
  const wo = Math.max(1, Math.min(maxJ, Math.round(((Number(oEl.value) || jvDefaultOverlap(wf)) - 5) / 17))) * 17 + 5;
  if (Number(fEl.value) !== wf || Number(oEl.value) !== wo) {
    fEl.value = wf;
    oEl.value = wo;
    toast(`分段已对齐 MiniMax-H3 17k+5 相位网格：${wf} 帧 / 重叠 ${wo} 帧`);
  }
  schedulePreview();
}

function toggleExpertOverride(on) {
  expertOverride = !!on;
  const pill = document.getElementById('pvExpertPill');
  const lbl = document.getElementById('pvExpertLbl');
  const chk = document.getElementById('pvExpertOverride');
  if (chk) chk.checked = expertOverride;
  if (pill) pill.classList.toggle('on', expertOverride);
  if (lbl) lbl.textContent = expertOverride ? '🔓 自由实验模式' : '防呆联动中';
  refreshCompatibilitySelects();
  enforceManualFoolproofing();
  schedulePreview(true);
}

function onVidDurPreset(prefix, val) {
  const isCust = val === 'custom';
  stSetValue('bVidDurPreset', val);
  stSetValue('pVidDurPreset', val);
  document.getElementById('bVidCustomSecWrap')?.classList.toggle('hidden', !isCust);
  document.getElementById('pVidCustomSecRow')?.classList.toggle('hidden', !isCust);
  if (!isCust) {
    syncVidField('seconds', parseFloat(val));
  } else {
    const inEl = document.getElementById(prefix === 'b' ? 'bVidCustomSec' : 'pVidCustomSec');
    const cur = parseFloat(inEl?.value || document.getElementById('stSeconds')?.value) || 2.5;
    syncVidField('seconds', cur);
  }
}

/* ================= STACKED LORAS ================= */
function stackLoraOptions(selected) {
  const loras = appStatus?.models?.available_loras || [];
  return `<option value="">— ${I18n.language === 'en' ? 'choose LoRA' : '选择 LoRA'} —</option>` +
    loras.map(l => `<option value="${esc(l.filename)}" data-i18n-skip title="${esc(l.desc || (window.I18n?.text ? I18n.text(loraPurposeJs(l)) : loraPurposeJs(l)))}" ${l.filename === selected ? 'selected' : ''}>${loraOptionLabelJs(l)}</option>`).join('');
}

function renderStackLora() {
  const box = document.getElementById('pvLoraStack');
  if (!box) return;
  const items = state.video.loraStack || [];
  box.innerHTML = items.map((it, i) => `
    <div style="display:flex;gap:5px;align-items:center;">
      <select data-i18n-skip onchange="stackLoraChange(${i},'file',this.value)" style="flex:1;">${stackLoraOptions(it.file)}</select>
      <input type="number" class="mono" min="0" max="2" step="0.1" value="${it.strength}" data-i18n-skip
             onchange="stackLoraChange(${i},'strength',this.value)" style="width:56px;" title="strength" />
      <button type="button" class="btn btn-sm" onclick="removeStackLora(${i})" title="${I18n.language === 'en' ? 'Remove' : '移除'}">✕</button>
    </div>`).join('');
}

function addStackLora() {
  state.video.loraStack = state.video.loraStack || [];
  if (state.video.loraStack.length >= 6) return toast(I18n.language === 'en' ? 'Max 6 stacked LoRAs' : '最多叠加 6 个 LoRA');
  state.video.loraStack.push({ file: '', strength: 0.8 });
  renderStackLora();
  schedulePreview();
}

function stackLoraChange(index, field, value) {
  const it = state.video.loraStack?.[index];
  if (!it) return;
  it[field] = field === 'strength' ? numOr(value, 0.8) : value;
  schedulePreview();
}

function removeStackLora(index) {
  state.video.loraStack?.splice(index, 1);
  renderStackLora();
  schedulePreview();
}

function syncVidField(field, val, opts = {}) {
  if (field === 'prompt') { state.video.prompt = val; stSetValue('bVidPrompt', val); stSetValue('pVidPrompt', val); }
  if (field === 'aspect') { state.video.aspect = val; stSetValue('bVidAspect', val); stSetValue('pVidAspect', val); }
  if (field === 'mp') { state.video.mp = val; stSetValue('bVidMp', val); stSetValue('pVidMp', val); }
  if (field === 'seconds') {
    const parsed = parseFloat(val);
    if (!Number.isNaN(parsed) && parsed > 0) {
      state.video.seconds = Math.round(Math.max(0.5, Math.min(600, parsed)) * 100) / 100;
      const bIn = document.getElementById('bVidCustomSec');
      const pIn = document.getElementById('pVidCustomSec');
      if (bIn && document.activeElement !== bIn) bIn.value = state.video.seconds;
      if (pIn && document.activeElement !== pIn) pIn.value = state.video.seconds;
      // 新工作台的 stSeconds 是生成前 stSyncSlotsToState() 的权威读数；旧控件必须同步它，
      // 否则在旧时长框改成 10s 后，提交时又被新滑块残留的 5s 覆盖。
      const slider = document.getElementById('stSeconds');
      if (slider && document.activeElement !== slider) slider.value = String(state.video.seconds);
      if (state.video.shots?.[state.video.activeShot || 0]) {
        state.video.shots[state.video.activeShot || 0].seconds = state.video.seconds;
      }
    }
  }
  if (field === 'audio') {
    // tela 0.5.19 不接受 --audio auto（会误当成参考路径解析）；旧配方里的 auto 统一落为 generate。
    state.video.audioMode = val === 'auto' ? 'generate' : val;
    if (['generate', 'forced', 'none'].includes(state.video.audioMode)) stSetValue('bVidAudio', state.video.audioMode);
    stSetValue('pVidAudio', state.video.audioMode);
    document.getElementById('pvAudioFileWrap')?.classList.toggle('hidden', state.video.audioMode !== 'custom_file');
  }
  if (field === 'lora') {
    state.video.lora = val;
    if (stLoras[0]) stLoras[0].file = val;
    const bEl = document.getElementById('bVidLora');
    const pEl = document.getElementById('pvLora');
    if (bEl) bEl.value = val;
    if (pEl) pEl.value = val;
    document.getElementById('bVidLoraStr')?.classList.toggle('hidden', val === 'none');
    if (typeof stRenderLoras === 'function' && document.getElementById('stLoraRows')) stRenderLoras();
    if (!opts.skipAlign) alignSamplingForLora(val, !!opts.silent);
  }
  if (field === 'loraStr') {
    state.video.loraStr = numOr(val, 1.0);
    if (stLoras[0]) stLoras[0].strength = state.video.loraStr;
    stSetValue('bVidLoraStr', val);
    stSetValue('pvLoraStr', val);
    if (typeof stRenderLoras === 'function' && document.getElementById('stLoraRows')) stRenderLoras();
  }

  const sz = getVideoSize(state.video.aspect, state.video.mp);
  const f = secToFrames(state.video.seconds);
  const realSec = (f / 24).toFixed(2);
  const bPill = document.getElementById('bVidSizePill');
  if (bPill) bPill.textContent = `${sz} · ${f}f (${realSec}s)`;
  const bSnap = document.getElementById('bVidCustomSnapLbl');
  if (bSnap) bSnap.textContent = `→ ${f}f (${realSec}s)`;
  const geo = document.getElementById('pvGeoInfo');
  if (geo) geo.textContent = `${sz} · ${state.video.mp}MP · ${f} 帧 (${realSec}s)`;
  const pfLbl = document.getElementById('pVidCustomFramesLbl');
  if (pfLbl) pfLbl.textContent = `目标 ${state.video.seconds}s → 贴合最近 17k+5 网格：${f} 帧 (实际 ${realSec}s)`;
  schedulePreview();
}

function syncImgField(field, val) {
  if (field === 'prompt') { state.image.prompt = val; stSetValue('stImgPrompt', val); }
  else if (field === 'aspect') state.image.aspect = val;
  else if (field === 'mp') { state.image.mp = val; stSetValue('stImgMp', val); }
  else if (field === 'lora') state.image.lora = val;
  else if (field === 'loraStr') state.image.loraStr = numOr(val, 0.8);
  schedulePreview();
}

function stSetValue(id, val) {
  const el = document.getElementById(id);
  if (el && el.value !== String(val)) el.value = String(val);
}

/* New image page writes straight into state.image; no hidden-control hand-off. */
// 图像模式缓存的 option HTML（populateModelSelectors 填充），供叠加行/底座切换复用。
let stImgTeHtml = '';
let stImgTeIdeogramHtml = '';
let stImgLoraHtml = '';

function stImgLoraOptionsHtml() {
  return stImgLoraHtml || '<option value="none">不使用</option>';
}

// 图像底座切换：Ideogram 底座时 TE 下拉切到 8B 组，其余切回 H3 32B 组。
function stRefreshImgTeOptions() {
  const ckpt = (document.getElementById('stImgCkpt')?.value || 'auto').toLowerCase();
  const isIdeogram = ckpt.includes('ideogram');
  const el = document.getElementById('stImgTextEnc');
  if (!el) return;
  const html = isIdeogram ? stImgTeIdeogramHtml : stImgTeHtml;
  const prev = el.value;
  el.innerHTML = html;
  if (prev && [...el.options].some(o => o.value === prev)) el.value = prev;
  else el.value = '';
}

function stRenderImgLoras() {
  const box = document.getElementById('stImgLoraRows');
  if (!box) return;
  const list = state.image.loraStack || (state.image.loraStack = []);
  const html = stImgLoraOptionsHtml();
  box.innerHTML = list.map((l, i) => `
    <div class="st-row" style="gap:6px;margin-bottom:5px;">
      <select class="st-select" data-st-img-lora-row="${i}" onchange="stImgLoraChange(${i},'file',this.value)" style="flex:1;min-width:0;">${html}</select>
      <input class="st-input mono" type="number" step="0.1" min="0" max="2" value="${Number(l.strength) || 0.8}" oninput="stImgLoraChange(${i},'strength',parseFloat(this.value)||0.8)" style="width:62px;" title="LoRA 强度" />
      <button class="st-btn ghost" onclick="stRemoveImgLora(${i})" title="移除">✕</button>
    </div>`).join('');
  box.querySelectorAll('select[data-st-img-lora-row]').forEach(sel => {
    const row = list[Number(sel.dataset.stImgLoraRow)];
    if (row && [...sel.options].some(o => o.value === row.file)) sel.value = row.file;
  });
}

function stAddImgLora() {
  state.image.loraStack = state.image.loraStack || [];
  if (state.image.loraStack.length >= 8) return toast('最多 8 个 LoRA');
  state.image.loraStack.push({ file: 'none', strength: 0.8 });
  stRenderImgLoras();
}

function stRemoveImgLora(i) {
  if (!state.image.loraStack || !state.image.loraStack.length) return;
  state.image.loraStack.splice(i, 1);
  stRenderImgLoras();
}

function stImgLoraChange(i, field, value) {
  const it = state.image.loraStack?.[i];
  if (!it) return;
  it[field] = field === 'strength' ? (Number(value) || 0.8) : value;
}

function stSyncImage() {
  const v = id => document.getElementById(id)?.value ?? '';
  const a = state.image.adv;
  if (typeof stRefreshPreviewHint === 'function') stRefreshPreviewHint();
  state.image.prompt = v('stImgPrompt');
  // 负向提示词由独立面板写入 state.image.prompt_neg，此处不再从已移除的输入框覆盖。
  state.image.aspect = v('stImgAspect') || '9:16';
  state.image.mp = v('stImgMp') || '4mp';
  // 图像 LoRA 全部走 loraStack 叠加；主 lora 槽固定 none（引擎 --lora none 打底）。
  state.image.lora = 'none';
  state.image.loraStr = 0.8;
  a.ckpt = v('stImgCkpt') || 'auto';
  stRefreshImgTeOptions();
  if (typeof stSyncPlatoKeyUI === 'function') stSyncPlatoKeyUI();
  a.image_vae = v('stImgVae') || 'auto';
  a.text_encoder = v('stImgTextEnc');
  a.keep_raw_prompt = !!document.getElementById('stImgKeepRaw')?.checked;
  a.sampler = v('stImgSampler') || 'auto';
  a.steps = numOr(v('stImgSteps'), 0);
  a.cfg = numOr(v('stImgCfg'), 1.0);
  // 图像生成无音频、引擎默认单帧噪声调度，已移除 Shift 控件；保持字段为空不注入 --shift。
  a.shift = '';
  a.knots = v('stImgKnots');
  a.seed = numOr(v('stImgSeed'), -1);
  a.extra_args = v('stImgExtra');
  // *0.5.24 图像编辑（Ideogram masked inpaint / H3 i2i）
  a.canvas = v('stImgCanvas');
  a.mask = v('stImgMask');
  a.denoise = document.getElementById('stImgCanvas')?.value ? numOr(v('stImgDenoise'), 0.9) : null;
  a.diff_diffusion = v('stImgDiffDiff') || 'auto';
  a.snapback = v('stImgSnapback');
  stUpdateImgSizePill();
}

function stUpdateImgSizePill() {
  const pill = document.getElementById('stImgSizePill');
  if (!pill) return;
  const asp = document.getElementById('stImgAspect')?.value || '9:16';
  const mp = document.getElementById('stImgMp')?.value || '4mp';
  const size = String(getImageSize(asp, mp));
  const [w, h] = size.split('x');
  pill.textContent = w && h ? `${w}×${h}` : size;
}

function stRenderImgMedia() {
  const box = document.getElementById('stImgMediaStrip');
  if (!box) return;
  const items = stMedia.filter(m => m.media_type === 'image');
  if (!items.length) {
    box.innerHTML = '<div class="st-media-empty" data-tip="导入图片作为参考素材">导入图片</div>';
    return;
  }
  box.innerHTML = items.map(m => {
    const idx = stMedia.indexOf(m);
    return `<div class="st-media-item" data-tip="点击加入生图参考图" onclick="stAddImgRef(${idx})">`
      + `<img src="${esc(m.url)}" />`
      + `<span class="st-media-typ">${esc(m.name || '')}</span>`
      + `<button type="button" class="st-media-x" data-tip="从媒体库移除并删除缓存文件" onclick="event.stopPropagation();stRemoveMedia(${idx})">×</button>`
      + `</div>`;
  }).join('');
}

function stRenderImgRefs() {
  const box = document.getElementById('stImgRefSlots');
  if (!box) return;
  let html = '';
  for (let i = 0; i < 9; i++) {
    const it = state.image.refs[i];
    if (!it) {
      html += `<div class="st-slot" data-tip="${I18n.t('ui.refImageSlot', { n: i + 1 })}"><span class="st-slot-empty-ico">${ST_SLOT_ICONS.image}<b>&lt;Picture ${i + 1}&gt;</b></span></div>`;
      continue;
    }
    const disp = stItemDispRes(it, 'image');
    const resTxt = disp ? `${Math.round(disp.w)}×${Math.round(disp.h)}` : '';
    const resHtml = resTxt ? `<span class="st-slot-res">${esc(resTxt)}</span>` : '';
    html += `<div class="st-slot filled" data-tip="参考图 ${i + 1} · ${esc(it.name)}${resTxt ? ' · ' + resTxt : ''}"><img src="${esc(it.url)}" /><span class="st-slot-filled-view" data-tip="点击查看大图" onclick="stOpenImgRefViewer(${i})"></span><span class="st-slot-n">&lt;Picture ${i + 1}&gt;</span>${resHtml}<span class="st-slot-x" data-tip="移除该参考图" onclick="event.stopPropagation();stRemoveImgRef(${i})">×</span></div>`;
  }
  box.innerHTML = html;
}

// 图像提示词 @ 引用：从已加入的参考图（state.image.refs）里选，支持 @1–@9 数字快选。
function stOnImgPromptInput(e) {
  stSyncImage();
  const ta = document.getElementById('stImgPrompt');
  if (!ta) return;
  const before = ta.value.slice(0, ta.selectionStart);
  const m = /@([0-9]{1,2})$/.exec(before);
  if (m) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 9 && state.image.refs[n - 1]) { stInsertImgRefTag(n); return; }
  }
  const m2 = /@([^@\s]*)$/.exec(before);
  // 只有光标前真的输入了 @ 才弹引用菜单；普通字符输入直接收起，避免误弹挡住输入。
  if (m2) stShowImgAtMenu(m2[1]); else stHideImgAtMenu();
}
function stShowImgAtMenu(query = '') {
  const menu = document.getElementById('stImgAtMenu');
  if (!menu) return;
  const refs = state.image.refs;
  const q = (query || '').toLowerCase();
  const list = refs.map((it, i) => ({ it, n: i + 1 })).filter(x => !q || String(x.n) === q || (x.it.name || '').toLowerCase().includes(q));
  if (!list.length) {
    menu.innerHTML = '<div class="st-at-empty">' + (refs.length ? '没有匹配的参考图' : '先在上方媒体库点图片加入参考图，再输入 @ 引用') + '</div>';
  } else {
    menu.innerHTML = list.map(x => `<div class="st-at-item ${x.n === 1 ? 'at-active' : ''}" data-n="${x.n}" onclick="stInsertImgRefTag(${x.n})" title="${esc(x.it.name)}"><span class="at-key">@${x.n}</span><img src="${esc(x.it.url || '')}" alt="" /><span>&lt;Picture ${x.n}&gt;</span></div>`).join('');
  }
  menu.classList.remove('hidden');
}
function stHideImgAtMenu() { const m = document.getElementById('stImgAtMenu'); if (m) m.classList.add('hidden'); }
function stOnImgPromptKey(e) {
  const menu = document.getElementById('stImgAtMenu');
  if (!menu || menu.classList.contains('hidden')) return;
  const items = [...menu.querySelectorAll('.st-at-item')];
  if (e.key === 'Escape') { stHideImgAtMenu(); return; }
  if (!items.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const cur = menu.querySelector('.st-at-item.at-active') || items[0];
    cur.classList.remove('at-active');
    const next = e.key === 'ArrowDown' ? (cur.nextElementSibling || items[0]) : (cur.previousElementSibling || items[items.length - 1]);
    next.classList.add('at-active'); next.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    (menu.querySelector('.st-at-item.at-active') || items[0]).click();
  }
}
function stInsertImgRefTag(n) {
  const ta = document.getElementById('stImgPrompt');
  if (!ta || !state.image.refs[n - 1]) return;
  const pos = ta.selectionStart;
  const before = ta.value.slice(0, pos);
  const after = ta.value.slice(ta.selectionEnd);
  const m = /@([^@\s]*)$/.exec(before);
  const start = m ? pos - m[0].length : pos;
  const tag = `<Picture ${n}>`;
  ta.value = ta.value.slice(0, start) + tag + after;
  const caret = start + tag.length;
  ta.focus(); ta.setSelectionRange(caret, caret);
  stHideImgAtMenu();
  stSyncImage();
}
/* ---- Reference-image preprocessing: scale to target MP + pixel-align, shared by image ("img") and video ("vid").
   Target size is derived purely from the reference-size control; composition (ratio/crop) removed. */
function stImgPrepSettings(p) {
  p = p || 'img';
  // 缩放模式：none/auto 前端不缩放（保留原图，由 tela 端按推荐 size 决定）；custom 走数值 MP。
  const mode = stRefScaleMode(p === 'vid' ? 'vid' : 'image');
  if (mode !== 'custom') {
    return { scaleMode: 'raw', scaleVal: 0, allowUpscale: false, uncap: false, align: 0, mode };
  }
  // 参考图尺寸统一驱动预处理缩放：视频页读 stRefSize，图像页读 stImgRefSize。
  const sizeId = p === 'vid' ? 'stRefSize' : 'stImgRefSize';
  const uncapId = p === 'vid' ? 'stRefUncap' : 'stImgRefUncap';
  const upId = p === 'vid' ? 'stRefUpscale' : 'stImgRefUpscale';
  return {
    scaleMode: 'mp',
    scaleVal: Math.max(0.2, Number(document.getElementById(sizeId)?.value) || 1.0),
    allowUpscale: !!document.getElementById(upId)?.checked,
    uncap: !!document.getElementById(uncapId)?.checked,
    align: 32,   // 固定对齐 32 像素
    mode: 'custom',
  };
}
/* 预处理签名：由缩放设置生成。缓存文件按签名生成；签名变化时表示需要重新处理缓存。 */
function stPrepSigOf(s) { return `${s.mode || 'custom'}|${s.scaleMode}|${s.scaleVal}|${s.allowUpscale ? 1 : 0}|${s.align}`; }
/* 纯计算：给定原图尺寸与预处理设置，得出缩放对齐后的目标尺寸。
   与 stPrepImageBlob 内的缩放算法保持一致，用于格子分辨率实时跟随显示（不触碰缓存文件）。 */
function stCalcPrepSize(sw, sh, s) {
  let w = sw, h = sh;
  if (s.scaleMode === 'mp') {
    const k = Math.sqrt((s.scaleVal * 1e6) / Math.max(1, w * h));
    if (k < 1 || s.allowUpscale) { w = Math.round(w * k); h = Math.round(h * k); }
  } else if (s.scaleMode === 'factor') { const k = s.allowUpscale ? s.scaleVal : Math.min(1, s.scaleVal); w = Math.round(w * k); h = Math.round(h * k); }
  else if (s.scaleMode === 'long') { const k = s.scaleVal / Math.max(w, h); if (k < 1 || s.allowUpscale) { w = Math.round(w * k); h = Math.round(h * k); } }
  else if (s.scaleMode === 'short') { const k = s.scaleVal / Math.min(w, h); if (k < 1 || s.allowUpscale) { w = Math.round(w * k); h = Math.round(h * k); } }
  if (s.align > 0) { w = Math.max(s.align, Math.round(w / s.align) * s.align); h = Math.max(s.align, Math.round(h / s.align) * s.align); }
  return { w: Math.max(8, Math.min(8192, w)), h: Math.max(8, Math.min(8192, h)) };
}
/* 格子显示的分辨率：用媒体库里保存的原图尺寸 + 当前设置实时计算，不读取缓存文件。 */
function stItemDispRes(item, page) {
  if (!item) return null;
  const ow = item.srcW || item.origW || item.w, oh = item.srcH || item.origH || item.h;
  if (!ow || !oh) return null;
  const d = stCalcPrepSize(ow, oh, stImgPrepSettings(page));
  return { w: d.w, h: d.h };
}
/* Draw a processed copy of the media item to a Blob, honouring scale + pixel-align.
   Composition (ratio/crop) removed; target size shared with stCalcPrepSize. */
async function stPrepImageBlob(m, s) {
  const img = new Image();
  img.decoding = 'async';
  await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('图片解码失败')); img.src = m.url || m.path; });
  const sw = img.naturalWidth, sh = img.naturalHeight;
  if (!sw || !sh) throw new Error('图片尺寸无效');
  const { w, h } = stCalcPrepSize(sw, sh, s);
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, sw, sh, 0, 0, w, h);
  const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('图片导出失败');
  blob._prepMeta = { srcW: sw, srcH: sh, w, h, sig: stPrepSigOf(s) };
  return blob;
}
async function stAddImgRef(i) {
  const m = stMedia[i];
  if (!m || m.media_type !== 'image') return toast('生图只支持图片素材');
  if (state.image.refs.length >= 9 && !state.image.refs.some(x => x.path === m.path)) return toast('参考图最多 9 张');
  if (state.image.refs.some(x => x.path === m.path)) return;
  const s = stImgPrepSettings('img');
  let ref = { path: m.path, url: m.url, name: m.name, srcPath: m.path, srcUrl: m.url };
  try {
    const blob = await stPrepImageBlob(m, s);
    const fd = new FormData();
    fd.append('scope', 'prep');
    fd.append('src', m.path || '');
    fd.append('file', blob, (m.name || 'ref').replace(/\.[^.]+$/, '') + '_prep.png');
    const resp = await fetch('/api/upload', { method: 'POST', body: fd });
    const res = await resp.json();
    if (!resp.ok) throw new Error(res.detail || '上传失败');
    ref = { path: res.path, url: res.url, name: res.orig_name || '参考图(已处理)', srcPath: m.path, srcUrl: m.url };
    if (blob._prepMeta) { ref.srcW = blob._prepMeta.srcW; ref.srcH = blob._prepMeta.srcH; ref.prepSig = blob._prepMeta.sig; }
  } catch (e) { toast('参考图预处理失败，改用原图：' + e.message); }
  state.image.refs.push(ref);
  stRenderImgRefs();
  schedulePreview();
}

function stRemoveImgRef(i) {
  state.image.refs.splice(i, 1);
  stRenderImgRefs();
  schedulePreview();
}

function onWinModeChange(prefix) {
  const m = document.getElementById(prefix + 'WinMode').value;
  document.getElementById(prefix + 'WinManualRow').classList.toggle('hidden', m !== 'manual');
  if (prefix === 'pv' && m !== 'auto') state.video.proCustomized = true;
  enforceManualFoolproofing();
  updateBeginnerSyncBanner();
  schedulePreview();
}

function syncBeginnerRecipeSelect() {
  const sel = document.getElementById('bVidRecipe');
  if (!sel) return;
  const html = `<option value="">自动推荐（省心防爆）</option>` +
    recipes.map(r => `<option value="${esc(r.id)}">${esc(r.builtin ? r.name : I18n.protect(r.name))}${r.builtin ? '' : ' [自定义]'}</option>`).join('');
  sel.innerHTML = html;
  sel.value = activeRecipeId && recipes.some(r => r.id === activeRecipeId) ? activeRecipeId : '';
}

function updateBeginnerSyncBanner() {
  const box = document.getElementById('bProSyncNote');
  const txt = document.getElementById('bProSyncTxt');
  if (!box || !txt) return;
  if (task !== 'video' || mode !== 'beginner') {
    box.classList.add('hidden');
    return;
  }
  const activeR = recipes.find(r => r.id === activeRecipeId);
  if (state.video.proCustomized) {
    txt.textContent = '已继承专业模式的自定义采样参数（新手模式自动保护显存与分段安全）';
    box.classList.remove('hidden');
  } else if (activeR) {
    txt.textContent = `当前流派：${activeR.builtin ? activeR.name : I18n.protect(activeR.name)}（与专业模式同步，已开启防爆保护）`;
    box.classList.remove('hidden');
  } else {
    box.classList.add('hidden');
  }
}

function onBeginnerRecipeChange(rid) {
  if (!rid) {
    resetVideoToAuto();
    return;
  }
  applyRecipe(rid, { preserveCanvas: true });
}

function resetVideoToAuto() {
  activeRecipeId = '';
  state.video.proCustomized = false;
  document.getElementById('stCkpt').value = 'auto';
  document.getElementById('stDitQuant').value = 'auto';
  document.getElementById('pvAttnQuant').value = 'auto';
  document.getElementById('stVaeDec').value = 'int8';
  document.getElementById('stRefCache').value = 'auto';
  state.video.adv.lora_mode = 'auto';
  state.video.adv.lora2 = '';
  document.getElementById('stDwd').value = '';
  document.getElementById('stSampler').value = 'auto';
  document.getElementById('stSteps').value = 0;
  document.getElementById('stShift').value = '';
  document.getElementById('stCfg').value = 1.0;
  document.getElementById('pvNegWrap')?.classList.add('hidden');
  document.getElementById('stSigmaCustom').value = '';
  document.getElementById('stSpark').value = 'auto';
  document.getElementById('stTau').value = '';
  document.getElementById('stWarm').value = '';
  document.getElementById('stMinRows').value = '';
  document.getElementById('stStepCache').value = 'off';
  document.getElementById('stWinMode').value = 'auto';
  document.getElementById('pvWinManualRow').classList.add('hidden');
  document.getElementById('pvExtra').value = '';
  refreshCompatibilitySelects();
  syncVidField('lora', 'auto', { skipAlign: true });
  renderRecipePills();
  syncBeginnerRecipeSelect();
  updateBeginnerSyncBanner();
  drawSig();
  schedulePreview(true);
  toast('已恢复自动推荐配置');
}

function resetBeginnerAuto() {
  resetVideoToAuto();
}

/* ================= REAL-HARDWARE OOM & LIVE L0-L6 CONFLICT GUARD ================= */
function refreshOom() {
  schedulePreview();
}

function autoFixOom() {
  const vp = lastPreviewPlan?.vram_plan;
  if (task === 'video') {
    if (document.getElementById('stWinMode')?.value === 'off' && !document.getElementById('stDwd')?.value) {
      document.getElementById('stWinMode').value = 'auto';
      document.getElementById('pvWinManualRow').classList.add('hidden');
      toast('已切回「自动分段」，防止长视频爆显存');
    } else {
      syncVidField('mp', '0.5');
      toast('已调整为 0.5 MP 安全档位');
    }
  } else if (task === 'swap') {
    if (document.getElementById('psWinMode')?.value === 'off') {
      stSetValue('psWinMode', 'auto');
      document.getElementById('psWinManualRow')?.classList.add('hidden');
      toast('人物替换已切回「自动分段」');
    } else {
      syncSwapField('mp', '0.5');
      toast('已调整为 0.5 MP 安全档位');
    }
  } else {
    openModal('settingsModal');
    toast('可在设置中开启 text=int4 减压');
  }
  schedulePreview(true);
}

/* ================= FILE UPLOADS ================= */
function pickFile(target) {
  filePickTarget = target;
  const inp = document.getElementById('globalFileInput');
  inp.value = '';
  inp.multiple = (target === 'vidMulti' || target === 'imgRef' || target === 'swapExtra' || target === 'upscaleMulti' || target === 'rmExtra');
  const _spVideo = ['rmVid','veVid','exVid','duVid'].includes(target);
  const _spAudio = (target === 'duAudio');
  const _spMedia = (target === 'ffMedia');
  if (target === 'comfyJson') inp.accept = '.json,application/json';
  else if (target === 'swapVid' || _spVideo) inp.accept = 'video/*';
  else if (target === 'vidAudio' || _spAudio) inp.accept = '.wav,.mp3,.m4a,.flac,.ogg,audio/*';
  else if (_spMedia) inp.accept = 'image/*,video/*';
  else if (target === 'controlImage') inp.accept = 'image/*,video/*';
  else if (target === 'extendFile') inp.accept = 'video/*,.safetensors';
  else if (target === 'vidMulti') inp.accept = 'image/*,video/*,.wav,.mp3,.m4a,.flac,.ogg';
  else if (target === 'upscaleInput' || target === 'upscaleMulti') inp.accept = 'image/*,video/*';
  else inp.accept = 'image/*';
  inp.click();
}

async function onFileInputChange(e) {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  await handleUploadFiles(filePickTarget, files);
}
async function handleUploadFiles(target, files) {
  if (target === 'jvSwPin' || target === 'jvSwAudio') {
    const fd = new FormData(); fd.append('file', files[0]);
    try {
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || '上传失败');
      if (target === 'jvSwPin') { if (typeof jvSwApplyPin === 'function') jvSwApplyPin(data); }
      else if (typeof jvSwApplyAudio === 'function') jvSwApplyAudio(data);
    } catch (err) { toast(err.message); }
    return;
  }
  if (target === 'jvSwVid') {
    const fd = new FormData(); fd.append('file', files[0]);
    try {
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || '上传失败');
      if (typeof jvSwApplyVideo === 'function') jvSwApplyVideo(data);
    } catch (err) { toast(err.message); }
    return;
  }
  if (target === 'jvSwReplace') {
    const fd = new FormData(); fd.append('file', files[0]);
    try {
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || '上传失败');
      if (typeof jvSwReplaceRefItem === 'function') jvSwReplaceRefItem(data);
    } catch (err) { toast(err.message); }
    return;
  }
  if (target === 'jvSwRefs') {
    if (typeof jvSwAddRefs === 'function') {
      const room = Math.max(0, 9 - (jvSw.refs?.length || 0));
      const picked = files.slice(0, room);
      const out = [];
      for (const f of picked) {
        try {
          const fd = new FormData(); fd.append('file', f);
          const resp = await fetch('/api/upload', { method: 'POST', body: fd });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.detail || '上传失败');
          out.push(data);
        } catch (err) { toast(err.message); }
      }
      if (out.length) jvSwAddRefs(out);
      if (files.length > picked.length) toast('最多 9 张参考图，多余的未上传');
    }
    return;
  }
  if (target === 'comfyJson') {
    const txt = await files[0].text();
    document.getElementById('comfyJsonInput').value = txt;
    parseComfyJson();
    return;
  }
  for (const f of files) {
    try {
      const fd = new FormData();
      fd.append('file', f);
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || '上传失败');
      applyUploadedFile(target, data);
    } catch (err) {
      toast(err.message);
    }
  }
}

function applyUploadedFile(target, d) {
  if (target === 'swapRole') {
    state.swap.rolePath = d.path; state.swap.roleUrl = d.url; state.swap.roleName = d.orig_name;
    renderSwapDrops();
    if (typeof swRenderMaterials === 'function') swRenderMaterials();
    updateSwapPinsHint();
    if (state.swap.engine !== 'viggle_edit' && appStatus?.llm_enabled && appStatus?.config?.llm_auto_analyze) aiAnalyzeSwap('role');
  } else if (target === 'swapVid') {
    state.swap.vidPath = d.path; state.swap.vidUrl = d.url; state.swap.vidName = d.orig_name; state.swap.vidMeta = d.meta;
    renderSwapDrops();
    if (typeof swRenderMaterials === 'function') swRenderMaterials();
    syncSwapField('aspect', state.swap.aspect);
    if (typeof swSyncField === 'function') swSyncField('aspect', state.swap.aspect);
    if (state.swap.engine !== 'viggle_edit' && appStatus?.llm_enabled && appStatus?.config?.llm_auto_analyze) aiAnalyzeSwap('video');
  } else if (target === 'swapExtra') {
    if (state.swap.extraRefs.length < 6) state.swap.extraRefs.push({ path: d.path, url: d.url, name: d.orig_name });
    renderSwapExtraList();
    if (typeof swRenderMaterials === 'function') swRenderMaterials();
  } else if (target === 'swapMask') {
    state.swap.maskPath = d.path; state.swap.maskName = d.orig_name;
    stSetText('psMaskBtn', d.orig_name);
    document.getElementById('psMaskClr')?.classList.remove('hidden');
    if (typeof swRenderMaterials === 'function') swRenderMaterials();
  } else if (target === 'vidSingle') {
    state.video.singlePath = d.path; state.video.singleUrl = d.url; state.video.singleName = d.orig_name;
    renderVidDrops();
  } else if (target === 'vidMulti') {
    const caps = { image: 9, video: 3, audio: 3 };
    const kind = d.media_type || 'image';
    const used = (state.video.multiItems || []).filter(x => x.media_type === kind).length;
    if (used >= caps[kind]) {
      toast(`素材库上限：${caps[kind]} 个${kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'}`);
      return;
    }
    state.video.multiItems.push({ path: d.path, url: d.url, name: d.orig_name, media_type: kind });
    renderVidMultiList();
  } else if (target === 'vidFirst') {
    state.video.firstPath = d.path; state.video.firstUrl = d.url; state.video.firstName = d.orig_name;
    renderVidDrops();
  } else if (target === 'vidLast') {
    state.video.lastPath = d.path; state.video.lastUrl = d.url; state.video.lastName = d.orig_name;
    renderVidDrops();
  } else if (target === 'vidAudio') {
    state.video.audioPath = d.path; state.video.audioName = d.orig_name;
    document.getElementById('pvAudioBtn').textContent = d.orig_name;
  } else if (target === 'imgRef') {
    if (state.image.refs.length < 9) state.image.refs.push({ path: d.path, url: d.url, name: d.orig_name });
    renderImgRefList();
  } else if (target === 'controlImage') {
    const inp = document.getElementById('stControlImage');
    if (inp) { inp.value = d.path; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    toast('已选择控制引导图：' + d.orig_name);
    return;
  } else if (target === 'extendFile') {
    const inp = document.getElementById('stExtendPath');
    if (inp) { inp.value = d.path; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    if (typeof stOnCompatChange === 'function') stOnCompatChange();
    toast('已选择续写锚点：' + d.orig_name);
    return;
  } else if (target === 'imageCanvas' || target === 'imageMask') {
    // *0.5.24 图像编辑（Ideogram masked inpaint / H3 i2i）：底图与遮罩。
    const inp = document.getElementById(target === 'imageCanvas' ? 'stImgCanvas' : 'stImgMask');
    if (inp) { inp.value = d.path; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    stSyncImage();
    toast('已选择' + (target === 'imageCanvas' ? '编辑底图' : '遮罩图') + '：' + d.orig_name);
    return;
  } else if (target === 'upscaleInput' || target === 'upscaleMulti') {
    // 多选上传：每个文件作为一条独立任务加入队列。
    stAddUpTask({ name: d.orig_name || d.path.split(/[\\/]/).pop(), path: d.path, url: d.url, source: 'upload' });
    return;
  } else if (target === 'rmExtra') {
    if ((state.sp.rm.extraRefs || []).length < 8) state.sp.rm.extraRefs.push({ path:d.path, url:d.url, name:d.orig_name });
    spRenderExtra();
    return;
  } else if (['rmRole','rmVid','veVid','veRef','exVid','duVid','duAudio','ffMedia','ffMask'].includes(target)) {
    // 其他玩法单槽上传。
    const MAP = {
      rmRole:['rm','role'], rmVid:['rm','vid'], veVid:['ve','vid'], veRef:['ve','ref'],
      exVid:['ex','vid'], duVid:['du','vid'], duAudio:['du','audio'], ffMedia:['ff','media'], ffMask:['ff','mask']
    };
    const [pane, key] = MAP[target];
    const slot = state.sp[pane][key];
    slot.path = d.path; slot.url = d.url; slot.name = d.orig_name;
    if (typeof spRenderAll === 'function') spRenderAll();
    return;
  }
  updateCli();
}

function clearSwapMask() {
  state.swap.maskPath = ''; state.swap.maskName = '';
  stSetText('psMaskBtn', '选择掩码图');
  document.getElementById('psMaskClr')?.classList.add('hidden');
  updateCli();
}

/* ================= LOCAL FILE DRAG & DROP UPLOAD ================= */
// 全站拖入上传：与点击「选择 / + / 更换」复用同一上传与落位函数，不另起一套逻辑。
const JV_DROP_ACCEPT = {
  jvSwVid: 'video/*', jvSwReplace: 'image/*', jvSwRefs: 'image/*',
  jvExVid: 'video/*,.safetensors', jvExMedia: 'image/*,video/*,audio/*',
  stMedia: 'image/*,video/*,audio/*', stImgMedia: 'image/*', stImgRefSlots: 'image/*',
  controlImage: 'image/*,video/*', extendFile: 'video/*,.safetensors',
  imageCanvas: 'image/*', imageMask: 'image/*',
  comfyJson: '.json,application/json', upscaleInput: 'image/*,video/*', upscaleMulti: 'image/*,video/*',
  swapVid: 'video/*', swapRole: 'image/*', swapExtra: 'image/*', swapMask: 'image/*',
  vidSingle: 'image/*', vidFirst: 'image/*', vidLast: 'image/*', vidAudio: 'audio/*',
  vidMulti: 'image/*,video/*,audio/*', imgRef: 'image/*',
  rmRole: 'image/*', rmVid: 'video/*', rmExtra: 'image/*',
  veVid: 'video/*', veRef: 'image/*', exVid: 'video/*',
  duVid: 'video/*', duAudio: 'audio/*', ffMedia: 'image/*,video/*', ffMask: 'image/*'
};
function jvDropAcceptFor(target) {
  return JV_DROP_ACCEPT[target] || (String(target || '').startsWith('stSlots:') ? 'image/*' : 'image/*');
}
function jvDropMatches(file, accept) {
  const rules = String(accept || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!rules.length) return true;
  const name = String(file.name || '').toLowerCase();
  const type = String(file.type || '').toLowerCase();
  return rules.some(r => {
    if (r.startsWith('.')) return name.endsWith(r);
    if (r.endsWith('/*')) return type.startsWith(r.slice(0, -1));
    return type === r || name.endsWith(r);
  });
}
function jvDropZoneInfo(el) {
  let cur = el;
  while (cur && cur !== document.documentElement) {
    if (cur.dataset?.drop) {
      return { zone: cur, target: cur.dataset.drop, accept: cur.dataset.dropAccept || jvDropAcceptFor(cur.dataset.drop) };
    }
    // 兼容经典面板里 onclick="pickFile('target')" 的上传槽
    const m = /pickFile\(\s*['"]([^'"]+)['"]\s*\)/.exec(cur.getAttribute?.('onclick') || '');
    if (m) return { zone: cur, target: m[1], accept: jvDropAcceptFor(m[1]) };
    cur = cur.parentElement;
  }
  return null;
}
function jvDropHintFor(target) {
  const en = window.I18n?.language === 'en';
  const t = String(target || '');
  if (t === 'jvSwPin') return en ? 'Drop first-frame pin image' : '松手上传首帧画面';
if (t === 'jvSwAudio') return en ? 'Drop audio here' : '松手导入音频';
if (t === 'jvSwVid' || ['swapVid','rmVid','veVid','exVid','duVid'].includes(t)) return en ? 'Drop video here' : '松手导入视频';
if (t === 'jvExVid') return en ? 'Drop source video / latent file' : '松手导入续写原片视频 / Latent 文件';
  if (t === 'jvSwReplace') return en ? 'Drop to replace main image' : '松手替换主图';
  if (t === 'jvSwRefs' || t === 'jvSwRefsAdd') return en ? 'Drop to add reference images' : '松手添加参考图';
  if (t === 'stMedia') return en ? 'Drop images / videos / audio' : '松手导入图片 / 视频 / 音频';
  if (t === 'stImgMedia' || t === 'stImgRefSlots' || t === 'imageCanvas' || t === 'imageMask') return en ? 'Drop images here' : '松手导入图片';
  if (t === 'controlImage') return en ? 'Drop guide image / video' : '松手导入控制图';
  if (t === 'extendFile') return en ? 'Drop anchor video / latent' : '松手选择续写锚点';
  if (t === 'duAudio' || t === 'vidAudio') return en ? 'Drop audio here' : '松手导入音频';
  if (t.startsWith('stSlots:')) return en ? 'Drop to add media' : '松手导入并加入槽位';
  return en ? 'Drop file here' : '松手导入文件';
}
let _jvDropZone = null;
function jvDropSetHover(info) {
  if (!info) return;
  if (_jvDropZone && _jvDropZone !== info.zone) _jvDropZone.classList.remove('jv-drop-hover');
  _jvDropZone = info.zone;
  info.zone.dataset.dropHint = jvDropHintFor(info.target);
  info.zone.classList.add('jv-drop-hover');
  if (info.zone.id === 'jvSwPicStack' || info.zone.id === 'jvSwThumbs') jvSwThumbsHover?.(true);
}
function jvDropClearHover() {
  _jvDropZone?.classList.remove('jv-drop-hover');
  _jvDropZone = null;
}
function jvDropHasFiles(e) {
  return !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
}
document.addEventListener('dragenter', e => {
  if (!jvDropHasFiles(e)) return;
  const info = jvDropZoneInfo(e.target);
  if (!info) return;
  e.preventDefault();
  jvDropSetHover(info);
});
document.addEventListener('dragover', e => {
  if (!jvDropHasFiles(e)) return;
  const info = jvDropZoneInfo(e.target);
  if (!info) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  jvDropSetHover(info);
});
document.addEventListener('dragleave', e => {
  if (!_jvDropZone) return;
  if (e.relatedTarget && _jvDropZone.contains(e.relatedTarget)) return;
  jvDropClearHover();
});
document.addEventListener('drop', async e => {
  const files = Array.from(e.dataTransfer?.files || []);
  if (!files.length) return; // 站内排序拖拽（text/plain）交给原有 drop 处理
  const info = jvDropZoneInfo(e.target);
  if (!info) return;
  e.preventDefault();
  e.stopPropagation();
  jvDropClearHover();
  const picked = files.filter(f => jvDropMatches(f, info.accept));
  if (!picked.length) {
    toast(window.I18n?.language === 'en' ? 'Unsupported file type for this area' : '拖入的文件类型不支持此区域');
    return;
  }
  await jvDropHandle(info.target, picked);
});
async function jvDropHandle(target, files) {
  if (target === 'jvExVid') return jvExSetVideoFromUpload(files[0]);
  if (target === 'jvExMedia') return jvExImportFiles(files, 'any');
  if (target === 'stMedia' || target === 'stImgMedia') return stImportFiles(files, target === 'stImgMedia' ? 'image' : 'any');
  if (target === 'stImgRefSlots') {
    const paths = await stImportFiles(files, 'image');
    for (const p of paths) {
      const i = stMedia.findIndex(x => x.path === p);
      if (i >= 0) await stAddImgRef(i);
    }
    return;
  }
  if (String(target || '').startsWith('stSlots:')) {
    const kind = target.split(':')[1];
    const paths = await stImportFiles(files, kind);
    for (const p of paths) {
      const i = stMedia.findIndex(x => x.path === p);
      if (i >= 0) await stAddMediaToSlot(i);
    }
    return;
  }
  // 空主图区拖入多张图时与点击一致：作为参考图依次添加；已有主图时替换主图。
  if (target === 'jvSwReplace' && !(jvSw.refs || []).length) return handleUploadFiles('jvSwRefs', files);
  return handleUploadFiles(target, files);
}

/* ================= @ REFERENCE AUTOCOMPLETE & LIGHTBOX ================= */
function getRefCandidatesForInput(el) {
  const id = el?.id || '';
  const out = [];
  const add = (tag, name, url, kind = 'image') => out.push({ tag, name: name || '', url: url || '', kind });
  if (id === 'bVidPrompt' || id === 'pVidPrompt') {
    const v = state.video;
    if (v.submode === 'multiref') {
      let p = 0, vi = 0, au = 0;
      (v.multiItems || []).forEach(it => {
        if (it.media_type === 'video') add(`<Video ${++vi}>`, it.name, '', 'video');
        else if (it.media_type === 'audio') add(`<Audio ${++au}>`, it.name, '', 'audio');
        else add(`<Picture ${++p}>`, it.name, it.url, 'image');
      });
    } else if (v.submode === 'fl2va') {
      if (v.firstUrl) add('<Picture 1>', '首帧 · ' + v.firstName, v.firstUrl, 'image');
      if (v.lastUrl) add('<Picture 2>', '尾帧 · ' + v.lastName, v.lastUrl, 'image');
    } else if (v.singleUrl) {
      add('<Picture 1>', v.singleName, v.singleUrl, 'image');
    }
  } else if (id === 'bSwapEditPrompt' || id === 'pSwapCustomPrompt') {
    if (state.swap.roleUrl) add('<Picture 1>', state.swap.roleName || '角色图', state.swap.roleUrl, 'image');
    (state.swap.extraRefs || []).forEach((x, i) => add(`<Picture ${i + 2}>`, x.name, x.url, 'image'));
    if (state.swap.vidUrl) add('<Video 1>', state.swap.vidName || '原视频', '', 'video');
  } else if (id === 'bImgPrompt' || id === 'pImgPrompt') {
    (state.image.refs || []).forEach((x, i) => add(`<Picture ${i + 1}>`, x.name, x.url, 'image'));
  }
  return out;
}

const refPopState = { el: null, at: 0, items: [], idx: 0 };

function hideRefPop() {
  const box = document.getElementById('refPop');
  if (box) box.classList.remove('show');
  refPopState.el = null; refPopState.items = []; refPopState.idx = 0;
}

function renderRefPop() {
  const box = document.getElementById('refPop');
  if (!box || !refPopState.el) return;
  const items = refPopState.items;
  const head = items[0]?.off ? '' : '<div class="rh">插入素材引用 · ↑↓ 选择，Enter 确认，Esc 取消</div>';
  box.innerHTML = head + items.map((it, i) => {
    if (it.off) return `<div class="ri off"><span class="nm">${esc(it.name)}</span></div>`;
    const sw = it.url
      ? `<img src="${esc(it.url)}" alt="" />`
      : `<div class="swatch" style="min-width:26px;height:26px;padding:0 5px;font-size:10px;background:${it.kind === 'video' ? '#0EA5E9' : '#7C3AED'};">${it.kind === 'video' ? '视频' : '音频'}</div>`;
    return `<div class="ri${i === refPopState.idx ? ' on' : ''}" data-i="${i}">${sw}<span class="tg mono" data-i18n-skip>${esc(it.tag)}</span><span class="nm" data-i18n-skip>${esc(it.name)}</span></div>`;
  }).join('');
  box.classList.add('show');
  const r = refPopState.el.getBoundingClientRect();
  const bh = Math.min(box.offsetHeight || 160, 260);
  const bw = Math.min(box.offsetWidth || 320, 380);
  box.style.left = Math.round(Math.max(10, Math.min(r.left + 8, window.innerWidth - bw - 12))) + 'px';
  const below = r.bottom + 5;
  const topPos = (below + bh + 10 <= window.innerHeight) ? below : Math.max(64, r.top - bh - 5);
  box.style.top = Math.round(topPos) + 'px';
  box.querySelectorAll('.ri[data-i]').forEach(node => {
    node.addEventListener('mousedown', ev => { ev.preventDefault(); pickRefItem(Number(node.dataset.i)); });
  });
}

// Direct shortcuts: @1-9 = image N, @q/w/e = video 1/2/3, @a/s/d = audio 1/2/3.
const REF_SHORTCUTS = { q: ['video', 0], w: ['video', 1], e: ['video', 2], a: ['audio', 0], s: ['audio', 1], d: ['audio', 2] };

function tryQuickRef(ta) {
  const pos = ta.selectionStart ?? 0;
  const m = ta.value.slice(0, pos).match(/@([1-9qweasd])$/i);
  if (!m) return false;
  const key = m[1].toLowerCase();
  const all = getRefCandidatesForInput(ta);
  let target = null;
  if (/^[1-9]$/.test(key)) {
    target = all.filter(x => x.kind === 'image')[Number(key) - 1];
  } else {
    const [kind, idx] = REF_SHORTCUTS[key];
    target = all.filter(x => x.kind === kind)[idx];
  }
  if (!target) return false;
  const at = pos - 2;
  const txt = ta.value.slice(0, at) + target.tag + ' ' + ta.value.slice(pos);
  hideRefPop();
  if (ta.id === 'bVidPrompt' || ta.id === 'pVidPrompt') syncVidField('prompt', txt);
  else if (ta.id === 'bSwapEditPrompt' || ta.id === 'pSwapCustomPrompt') syncSwapField('customPrompt', txt);
  else if (ta.id === 'bImgPrompt' || ta.id === 'pImgPrompt') syncImgField('prompt', txt);
  else ta.value = txt;
  ta.focus();
  const np = at + target.tag.length + 1;
  ta.setSelectionRange(np, np);
  return true;
}

function updateRefPop(ta) {
  if (tryQuickRef(ta)) return;
  const pos = ta.selectionStart ?? 0;
  const m = ta.value.slice(0, pos).match(/(^|[^\w@])@([^\s\n@]{0,20})$/u);
  if (!m) { hideRefPop(); return; }
  const at = pos - m[2].length - 1;
  const all = getRefCandidatesForInput(ta);
  const q = m[2].toLowerCase();
  let items = q ? all.filter(x => (x.tag + ' ' + x.name).toLowerCase().includes(q)) : all.slice();
  if (!all.length) items = [{ tag: '', name: '当前尚未上传参考素材，请先在上方添加图片或视频', url: '', off: true }];
  else if (!items.length) { hideRefPop(); return; }
  refPopState.el = ta; refPopState.at = at; refPopState.items = items; refPopState.idx = 0;
  renderRefPop();
}

function pickRefItem(i) {
  const it = refPopState.items[i], ta = refPopState.el;
  if (!it || it.off || !ta) return;
  const at = refPopState.at, pos = ta.selectionStart ?? ta.value.length;
  const txt = ta.value.slice(0, at) + it.tag + ' ' + ta.value.slice(pos);
  hideRefPop();
  if (ta.id === 'bVidPrompt' || ta.id === 'pVidPrompt') syncVidField('prompt', txt);
  else if (ta.id === 'bSwapEditPrompt' || ta.id === 'pSwapCustomPrompt') syncSwapField('customPrompt', txt);
  else if (ta.id === 'bImgPrompt' || ta.id === 'pImgPrompt') syncImgField('prompt', txt);
  else ta.value = txt;
  ta.focus();
  const np = at + it.tag.length + 1;
  ta.setSelectionRange(np, np);
}

function bindRefAutocomplete(ta) {
  if (!ta) return;
  ta.addEventListener('input', () => updateRefPop(ta));
  ta.addEventListener('click', () => updateRefPop(ta));
  ta.addEventListener('keydown', e => {
    const box = document.getElementById('refPop');
    if (!box?.classList.contains('show') || refPopState.el !== ta) return;
    if (refPopState.items[0]?.off) { if (e.key === 'Escape') { e.preventDefault(); hideRefPop(); } return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = refPopState.items.length;
      refPopState.idx = (refPopState.idx + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      renderRefPop();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault(); pickRefItem(refPopState.idx);
    } else if (e.key === 'Escape') {
      e.preventDefault(); hideRefPop();
    }
  });
  ta.addEventListener('blur', () => setTimeout(hideRefPop, 150));
}

function previewBySrc(src, name) {
  if (!src) return;
  document.getElementById('imgLightboxImg').src = src;
  document.getElementById('imgLightboxName').textContent = name || '';
  document.getElementById('imgLightbox').classList.add('show');
}

function thumbAttrs(url, name) {
  return `src="${esc(url)}" data-nm="${esc(name || '')}" onclick="event.stopPropagation();previewBySrc(this.src,this.dataset.nm)" title="点击查看大图"`;
}

function closePreview() {
  const box = document.getElementById('imgLightbox');
  if (!box || !box.classList.contains('show')) return;
  box.classList.remove('show');
  document.getElementById('imgLightboxImg').src = '';
}
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const mv = document.getElementById('stMediaViewer');
  if (mv && !mv.classList.contains('hidden')) { stCloseMediaViewer(); return; }
  const lb = document.getElementById('imgLightbox');
  if (lb?.classList.contains('show')) { closePreview(); return; }
  const openMasks = [...document.querySelectorAll('.mask.open, .jv-page-notice.open')];
  if (openMasks.length) {
    const mid = openMasks[openMasks.length - 1].id;
    if (mid === 'upNoticeModal' && typeof stCloseUpNotice === 'function') stCloseUpNotice();
    else if (mid === 'imgNoticeModal' && typeof stCloseImgNotice === 'function') stCloseImgNotice();
    else closeModal(mid);
  }
});

function renderSwapDrops() {
  const isEdit = state.swap.engine === 'viggle_edit';
  const rHtml = state.swap.roleUrl
    ? `<img class="drop-thumb" ${thumbAttrs(state.swap.roleUrl, state.swap.roleName)} /><span class="drop-replace" onclick="event.stopPropagation();pickFile('swapRole')">更换</span><div style="font-size:12px;font-weight:600;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(state.swap.roleName)}</div>`
    : (isEdit
        ? `<div class="swatch" style="background:#7C3AED;">关键帧</div><div style="font-size:13px;font-weight:600;">编辑参考图 #1</div><div class="sub">修图后的关键帧</div>`
        : `<div class="swatch" style="background:#7C3AED;" data-i18n-key="badge.character">角色</div><div style="font-size:13px;font-weight:600;">新角色照片</div><div class="sub">正面全身 / 半身</div>`);
  const durStr = state.swap.vidMeta?.duration ? `${state.swap.vidMeta.width}×${state.swap.vidMeta.height} · ${state.swap.vidMeta.duration}s` : 'MP4 / MOV';
  const vHtml = state.swap.vidUrl
    ? `<video class="drop-thumb" src="${esc(state.swap.vidUrl)}" muted style="cursor:pointer;"></video><span class="drop-replace" onclick="event.stopPropagation();pickFile('swapVid')">更换</span><div style="font-size:12px;font-weight:600;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(state.swap.vidName)}</div><div class="sub mono">${durStr}</div>`
    : `<div class="swatch" style="background:#0EA5E9;">视频</div><div style="font-size:13px;font-weight:600;">${isEdit ? '待编辑原视频' : '原动作视频'}</div><div class="sub">MP4 / MOV</div>`;
  ['bSwapRoleDrop', 'pSwapRoleDrop'].forEach(id => { const el = document.getElementById(id); if (el) { el.innerHTML = rHtml; el.classList.toggle('filled', !!state.swap.roleUrl); } });
  ['bSwapVidDrop', 'pSwapVidDrop'].forEach(id => { const el = document.getElementById(id); if (el) { el.innerHTML = vHtml; el.classList.toggle('filled', !!state.swap.vidUrl); } });
  updateStepSummaries();
}

function renderSwapExtraList() {
  const isRemake = state.swap.engine === 'viggle_swap' || state.swap.engine === 'viggle_edit';
  const html = state.swap.extraRefs.map((x, i) => `
    <div class="ref-chip">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;">
        <img ${thumbAttrs(x.url, x.name)} /><span class="badge b-blue mono">${isRemake ? 'Ref #' + (i + 2) : '&lt;Picture ' + (i + 2) + '&gt;'}</span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(x.name)}</span>
      </div>
      <button class="btn btn-sm" onclick="state.swap.extraRefs.splice(${i},1);renderSwapExtraList();updateCli()">×</button>
    </div>`).join('');
  ['bSwapExtraList', 'pSwapExtraList'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = html;
  });
  updateSwapPinsHint();
  updateStepSummaries();
}

function renderVidDrops() {
  const sHtml = state.video.singleUrl
    ? `<img class="drop-thumb" ${thumbAttrs(state.video.singleUrl, state.video.singleName)} /><span class="drop-replace" onclick="event.stopPropagation();pickFile('vidSingle')">更换</span><div style="display:flex;align-items:center;gap:8px;width:100%;justify-content:space-between;"><span style="font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(state.video.singleName)}</span><button class="btn btn-sm" onclick="event.stopPropagation();state.video.singlePath='';state.video.singleUrl='';state.video.singleName='';renderVidDrops();updateCli()">清除</button></div>`
    : `<div style="font-size:13px;font-weight:600;">拖入一张首帧图（可选）</div><div class="sub">不传图就是纯文字生成有声视频</div>`;
  ['bVidRefDrop', 'pVidRefDrop'].forEach(id => { const el = document.getElementById(id); el.innerHTML = sHtml; el.classList.toggle('filled', !!state.video.singleUrl); });

  const fHtml = state.video.firstUrl
    ? `<img class="drop-thumb" ${thumbAttrs(state.video.firstUrl, state.video.firstName)} /><span class="drop-replace" onclick="event.stopPropagation();pickFile('vidFirst')">更换</span><div style="display:flex;align-items:center;gap:6px;width:100%;justify-content:space-between;"><span style="font-size:11.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">首帧：<span data-i18n-skip>${esc(state.video.firstName)}</span></span><button type="button" class="btn btn-sm" onclick="event.stopPropagation();state.video.firstPath='';state.video.firstUrl='';state.video.firstName='';renderVidDrops();updateCli()">清除</button></div>`
    : `<div style="font-weight:600;">起始首帧图</div><div class="sub">画面起点</div>`;
  const lHtml = state.video.lastUrl
    ? `<img class="drop-thumb" ${thumbAttrs(state.video.lastUrl, state.video.lastName)} /><span class="drop-replace" onclick="event.stopPropagation();pickFile('vidLast')">更换</span><div style="display:flex;align-items:center;gap:6px;width:100%;justify-content:space-between;"><span style="font-size:11.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">尾帧：<span data-i18n-skip>${esc(state.video.lastName)}</span></span><button type="button" class="btn btn-sm" onclick="event.stopPropagation();state.video.lastPath='';state.video.lastUrl='';state.video.lastName='';renderVidDrops();updateCli()">清除</button></div>`
    : `<div style="font-weight:600;">结束尾帧图</div><div class="sub">画面终点</div>`;
  ['bVidFirstDrop', 'pVidFirstDrop'].forEach(id => { const el = document.getElementById(id); el.innerHTML = fHtml; el.classList.toggle('filled', !!state.video.firstUrl); });
  ['bVidLastDrop', 'pVidLastDrop'].forEach(id => { const el = document.getElementById(id); el.innerHTML = lHtml; el.classList.toggle('filled', !!state.video.lastUrl); });
  refreshCompatibilitySelects();
  updateStepSummaries();
}

function renderVidMultiList() {
  let pIdx = 0, vIdx = 0, aIdx = 0;
  const html = state.video.multiItems.map((it, idx) => {
    let tag = '';
    if (it.media_type === 'video') tag = `<Video ${++vIdx}>`;
    else if (it.media_type === 'audio') tag = `<Audio ${++aIdx}>`;
    else tag = `<Picture ${++pIdx}>`;
    const thumb = it.media_type === 'image' ? `<img ${thumbAttrs(it.url, it.name)} />` : `<div class="swatch" style="background:${it.media_type==='video'?'#0EA5E9':'#7C3AED'};">${it.media_type==='video'?'视频':'音频'}</div>`;
    return `<div class="ref-chip">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;">${thumb}<span class="badge b-blue mono">${esc(tag)}</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(it.name)}</span></div>
      <button class="btn btn-sm" onclick="state.video.multiItems.splice(${idx},1);renderVidMultiList();updateCli()">×</button>
    </div>`;
  }).join('');
  document.getElementById('bVidMultiList').innerHTML = html;
  document.getElementById('pVidMultiList').innerHTML = html;
  updateStepSummaries();
}

function renderImgRefList() {
  const html = state.image.refs.map((x, i) => `
    <div class="ref-chip">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;">
        <img ${thumbAttrs(x.url, x.name)} /><span class="badge b-blue mono">&lt;Picture ${i+1}&gt;</span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(x.name)}</span>
      </div>
      <button class="btn btn-sm" onclick="state.image.refs.splice(${i},1);renderImgRefList();updateCli()">×</button>
    </div>`).join('');
  document.getElementById('bImgRefList').innerHTML = html;
  document.getElementById('pImgRefList').innerHTML = html;
  updateStepSummaries();
}

/* ================= AI PROMPT ASSISTANTS ================= */
async function aiAnalyzeSwap(kind, btn) {
  const origTxt = btn ? I18n.sourceText(btn) : '';
  if (btn) { btn.disabled = true; btn.textContent = '识别中...'; }
  try {
    const body = kind === 'role' ? { role_image: state.swap.rolePath } : { guide_video: state.swap.vidPath };
    if (kind === 'role' && !state.swap.rolePath) throw new Error('请先上传角色参考图');
    if (kind === 'video' && !state.swap.vidPath) throw new Error('请先上传原动作视频');
    const res = await apiJson('/api/analyze-media', { method: 'POST', body: JSON.stringify(body) });
    if (kind === 'role') {
      syncSwapField('role', res.role_desc || '');
      if (res.char_type) setSwapCharType(res.char_type);
      syncSwapField('turn', !!res.is_turnaround);
      toast(res.crop_warning || 'AI 已识别角色外观');
    } else {
      syncSwapField('target', res.target_desc || '');
      stSetText('bSwapShotNote', res.shot_note || '');
      toast(res.shot_note || 'AI 已分析原视频主体');
    }
  } catch (err) {
    toast(err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = origTxt; }
  }
}

async function aiPolishSwap(btn) {
  const raw = state.swap.customPrompt || state.swap.roleDesc;
  if (!raw.trim()) return toast('请先输入或识别新角色特征');
  const orig = I18n.sourceText(btn);
  btn.disabled = true; btn.textContent = '扩写中...';
  try {
    // 新人物替换页以 state.swap.adv 为唯一数据源；先同步控件值，再读参数，
    // 不再读取重构后已删除的旧控件 pSwapStyle / psKeepBg / psBlur。
    if (typeof swSyncAll === 'function') swSyncAll();
    const a = state.swap.adv || {};
    const res = await apiJson('/api/polish-prompt', {
      method: 'POST',
      body: JSON.stringify({
        mode: 'swap',
        raw_text: raw,
        target_desc: state.swap.target,
        char_type: state.swap.charType,
        prompt_style: a.prompt_style || 'concise',
        is_turnaround: state.swap.isTurnaround,
        keep_bg: a.keep_bg !== false,
        blur_mode: a.blur_mode || 'none',
        extra_ref_count: state.swap.extraRefs.length
      })
    });
    rememberPrompt('swap', state.swap.customPrompt || '');
    syncSwapField('customPrompt', res.prompt);
    captureDraftPrompt('swap', res.prompt, 'ai');
    toast('AI 已生成完整人物替换提示词');
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; btn.textContent = orig; }
}

async function aiVideoPrompt(btn) {
  const orig = I18n.sourceText(btn);
  btn.disabled = true; btn.textContent = '生成中...';
  try {
    let imgs = [], otherRefs = [], frameRole = '';
    if (state.video.submode === 'multiref') {
      imgs = state.video.multiItems.filter(x => x.media_type === 'image').map(x => x.path);
      let v = 0, a = 0;
      state.video.multiItems.forEach(x => { if (x.media_type === 'video') otherRefs.push(`<Video ${++v}>`); if (x.media_type === 'audio') otherRefs.push(`<Audio ${++a}>`); });
    } else if (state.video.submode === 'fl2va') {
      if (state.video.firstPath) imgs.push(state.video.firstPath);
      if (state.video.lastPath) imgs.push(state.video.lastPath);
      if (imgs.length === 1) frameRole = state.video.firstPath ? 'first' : 'last';
    } else if (state.video.singlePath) {
      imgs = [state.video.singlePath];
    }

    const rawPrompt = state.video.prompt || '';
    rememberPrompt('video', rawPrompt);
    let windowBeats = 1;
    if (rawPrompt.includes('||')) {
      windowBeats = Math.max(1, rawPrompt.split('||').map(s => s.trim()).filter(Boolean).length);
    } else if (mode === 'pro' && document.getElementById('stWinMode')?.value === 'manual') {
      const totalF = secToFrames(state.video.seconds || 5);
      const wf = Number(document.getElementById('stWinF')?.value || 141);
      const wo = Number(document.getElementById('stWinO')?.value || 39);
      if (totalF > wf) {
        windowBeats = 1 + Math.ceil((totalF - wf) / Math.max(17, wf - wo));
      }
    }

    let res;
    if (imgs.length > 0) {
      res = await apiJson('/api/ai-write-prompt', {
        method: 'POST',
        body: JSON.stringify({
          mode: state.video.submode === 'multiref' ? 'video_multiref' : (state.video.submode === 'fl2va' ? 'video_fl2va' : 'video_standard'),
          images: imgs, frame_role: frameRole, other_refs: otherRefs, user_text: rawPrompt,
          seconds: state.video.seconds || 5, window_beats: windowBeats
        })
      });
    } else {
      res = await apiJson('/api/polish-prompt', {
        method: 'POST',
        body: JSON.stringify({
          mode: state.video.submode === 'multiref' ? 'video_multiref' : 'video_base',
          raw_text: rawPrompt, seconds: state.video.seconds || 5, window_beats: windowBeats
        })
      });
    }
    syncVidField('prompt', res.prompt);
    captureDraftPrompt('video', res.prompt, 'ai');
    const outBeats = Number(res.window_beats || 1);
    toast(outBeats >= 2
      ? `AI 已按 ${outBeats} 段 || 分段写入提示词`
      : `AI 提示词已写入（${state.video.seconds || 5}s 单次整段节奏）`);
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; btn.textContent = orig; }
}

async function aiImagePrompt(btn) {
  const orig = I18n.sourceText(btn);
  btn.disabled = true; btn.textContent = '生成中...';
  const beforeImage = state.image.prompt || '';
  try {
    let res;
    if (state.image.refs.length > 0) {
      res = await apiJson('/api/ai-write-prompt', {
        method: 'POST',
        body: JSON.stringify({ mode: 'image', images: state.image.refs.map(x => x.path), user_text: state.image.prompt })
      });
    } else {
      res = await apiJson('/api/polish-prompt', {
        method: 'POST',
        body: JSON.stringify({ mode: 'image', raw_text: state.image.prompt })
      });
    }
    rememberPrompt('image', beforeImage);
    syncImgField('prompt', res.prompt);
    captureDraftPrompt('image', res.prompt, 'ai');
    toast('AI 摄影提示词已写入');
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; btn.textContent = orig; }
}

function insertCutSymbol() {
  syncVidField('prompt', (state.video.prompt ? state.video.prompt.trimEnd() + '\n|| ' : '第一段画面描述...\n|| 第二段画面描述...'));
}
function fillVidTemplate() {
  syncVidField('prompt', 'integrated_multimodal_description:\n[Shot 1] Medium cinematic tracking shot, ...\n\noverall_soundscape:\nNatural ambient environment sounds and crisp physical foley.\n\nnon_diegetic_music:\nN/A');
}
function fillImgTemplate() {
  syncImgField('prompt', 'Medium close-up studio editorial portrait, shot on 35mm lens f/1.8, soft natural window side lighting, crisp fabric weave and natural skin pores, subtle film grain.');
}

/* ================= RECIPES & COMFYUI EXTRACTOR ================= */
function showRecipeHover(id) {
  const tip = document.getElementById('recipeHoverTip');
  if (!tip) return;
  if (!id) {
    const active = recipes.find(x => x.id === activeRecipeId);
    if (active) {
      tip.innerHTML = `<strong>当前流派 · ${esc(active.builtin ? active.name : I18n.protect(active.name))}：</strong>${esc(active.desc || '')}`;
    } else if (state.video.proCustomized) {
      tip.innerHTML = `<strong>手动调参模式：</strong>当前未使用预设流派，防呆引擎正在实时拦截采样器 / LoRA / CFG / 分段等参数冲突。`;
    } else {
      tip.innerHTML = `<strong>自动省心模式：</strong>按当前硬件与子模式自动匹配最佳底座与 LoRA；鼠标悬停上方 6 张卡片可查看各流派详情。`;
    }
    return;
  }
  if (id === '__auto__') {
    tip.innerHTML = `<strong>自动 / 重置默认：</strong>清空所有手动残留（Sigmas / Warmup / DWD / Shift），回到省心自动匹配与显存防爆状态。`;
    return;
  }
  const r = recipes.find(x => x.id === id);
  if (r) {
    tip.innerHTML = `<strong>${esc(r.builtin ? r.name : I18n.protect(r.name))}：</strong>${esc(r.desc || '')}`;
  }
}

function renderRecipePills() {
  const row = document.getElementById('recipePillRow');
  const builtins = recipes.filter(r => r.builtin);
  const customs = recipes.filter(r => !r.builtin);
  if (row) {
    const cards = builtins.map(r => {
      const title = r.short_name || r.name;
      const sub = r.short_sub || r.badge || '';
      const isAct = activeRecipeId === r.id;
      return `<button class="rcard ${isAct ? 'active' : ''}" title="${esc((r.name || '') + '：' + (r.desc || ''))}"
        onmouseenter="showRecipeHover('${esc(r.id)}')" onfocus="showRecipeHover('${esc(r.id)}')" onmouseleave="showRecipeHover('')"
        onclick="applyRecipe('${esc(r.id)}')">
        <div class="rcard-top"><span class="rcard-t">${esc(title)}</span>${r.badge ? `<span class="rcard-tag">${esc(r.badge)}</span>` : ''}</div>
        <div class="rcard-s">${esc(sub)}</div>
      </button>`;
    });
    const isAutoAct = !activeRecipeId;
    cards.push(`<button class="rcard ${isAutoAct ? 'active' : ''}" title="清空全部自定义残留，恢复自动推荐配置"
      onmouseenter="showRecipeHover('__auto__')" onfocus="showRecipeHover('__auto__')" onmouseleave="showRecipeHover('')"
      onclick="resetVideoToAuto()">
      <div class="rcard-top"><span class="rcard-t">${state.video.proCustomized ? '手动调参中' : '自动默认'}</span><span class="rcard-tag">重置</span></div>
      <div class="rcard-s">清空残留 · 省心防爆</div>
    </button>`);
    row.innerHTML = cards.join('');
  }
  const custWrap = document.getElementById('customRecipeWrap');
  const custSel = document.getElementById('customRecipeSel');
  if (custWrap && custSel) {
    custWrap.classList.toggle('hidden', customs.length === 0);
    custSel.innerHTML = `<option value="">选择已保存的自定义 / ComfyUI 配方 (${customs.length})...</option>` +
      customs.map(r => `<option value="${esc(r.id)}" data-i18n-skip>${esc(r.name)}</option>`).join('');
    if (customs.some(r => r.id === activeRecipeId)) custSel.value = activeRecipeId;
  }
  showRecipeHover('');
  syncBeginnerRecipeSelect();
}

function deleteSelectedCustomRecipe() {
  const id = document.getElementById('customRecipeSel')?.value;
  if (!id) return toast('请先在下拉菜单选择要删除的自定义配方');
  deleteRecipe(id);
}

function applyRecipe(id, opts = {}) {
  const r = recipes.find(x => x.id === id);
  if (!r) return;
  activeRecipeId = id;
  state.video.proCustomized = false;
  const p = r.params || {};
  const dits = (appStatus?.models?.available_dit || []).filter(d => d.role !== 'image');
  const loras = appStatus?.models?.available_loras || [];
  const dwds = appStatus?.models?.available_dwd_adapters || [];

  // L1 + L2: Resolve target role & checkpoint cleanly
  let wantRole = p.prefer_role || '';
  if (wantRole === 'auto_submode') {
    wantRole = (state.video.submode === 'multiref' || (state.video.submode === 'standard' && state.video.singlePath)) ? 'ref2va' : 'fl2va';
  }
  if (wantRole) {
    let matchDit = null;
    if (p.prefer_precision) {
      matchDit = dits.find(d => d.role === wantRole && d.precision === p.prefer_precision);
    }
    if (!matchDit) matchDit = dits.find(d => d.role === wantRole);
    document.getElementById('stCkpt').value = matchDit ? matchDit.filename : 'auto';
  } else {
    document.getElementById('stCkpt').value = 'auto';
  }
  document.getElementById('stDitQuant').value = 'auto';
  state.video.adv.lora_mode = 'auto';
  state.video.adv.lora2 = '';

  // DWD adapter (explicitly cleared unless recipe requests one!)
  const dwdEl = document.getElementById('stDwd');
  if (dwdEl) {
    if (p.dwd_adapter === 'auto_pih3') {
      dwdEl.value = dwds[0]?.filename || '';
    } else if (p.dwd_adapter && [...dwdEl.options].some(o => o.value === p.dwd_adapter)) {
      dwdEl.value = p.dwd_adapter;
    } else {
      dwdEl.value = '';
    }
  }

  refreshCompatibilitySelects();

  // L3: LoRA & Sampling (ALWAYS reset every sampling field so zero stale parameters survive!)
  const targetRole = inferVideoTargetRoleJs();
  let chosenLora = 'none';
  if (p.lora === 'none') chosenLora = 'none';
  else if (p.lora === 'auto_lightx2v') {
    const lx = loras.find(l => l.filename.toLowerCase().includes('fl2v_turbo_8step'));
    chosenLora = lx ? lx.filename : 'auto';
  } else if (p.lora === 'auto_pika') {
    const pk = loras.find(l => l.filename.toLowerCase().includes('pika') && l.role === targetRole)
            || loras.find(l => l.filename.toLowerCase().includes('pika'));
    chosenLora = pk ? pk.filename : 'auto';
  } else if (p.lora) {
    const sel = document.getElementById('pvLora');
    chosenLora = [...sel.options].some(o => o.value === p.lora && !o.disabled) ? p.lora : 'auto';
  }
  syncVidField('lora', chosenLora, { skipAlign: true });
  syncVidField('loraStr', p.lora_strength != null ? p.lora_strength : 1.0);

  document.getElementById('stSampler').value = p.sampler || 'auto';
  document.getElementById('stSteps').value = p.knots ? 0 : (p.steps ?? 0);
  document.getElementById('stShift').value = p.shift || '';
  document.getElementById('stCfg').value = p.cfg ?? 1.0;
  document.getElementById('pvNegWrap')?.classList.toggle('hidden', Number(p.cfg || 1) <= 1);
  document.getElementById('stSigmaCustom').value = p.knots || '';
  document.getElementById('stSpark').value = p.spark_mode || 'auto';
  document.getElementById('stTau').value = p.spark_tau ?? '';
  document.getElementById('stWarm').value = p.spark_warmup ?? '';
  document.getElementById('stMinRows').value = p.spark_min_rows ?? '';
  document.getElementById('stStepCache').value = p.step_cache || 'off';
  const wm = p.window_mode || 'auto';
  document.getElementById('stWinMode').value = wm;
  document.getElementById('pvWinManualRow').classList.toggle('hidden', wm !== 'manual');

  if (p.text_encoder) {
    const teSel = document.getElementById('stTextEnc');
    if ([...teSel.options].some(o => o.value === p.text_encoder)) teSel.value = p.text_encoder;
  }
  if (!opts.preserveCanvas) {
    if (p.aspect) syncVidField('aspect', p.aspect);
    if (p.mp) syncVidField('mp', p.mp);
    if (p.seconds) {
      const durOpts = ['2.5','3','5','10','15','20','30','45','60','90','120'];
      const sStr = String(p.seconds);
      if (durOpts.includes(sStr)) onVidDurPreset('p', sStr);
      else { onVidDurPreset('p', 'custom'); syncVidField('seconds', p.seconds); }
    }
  }
  renderRecipePills();
  updateBeginnerSyncBanner();
  drawSig();
  schedulePreview(true);
  toast('已应用流派：' + (r.builtin ? r.name : I18n.protect(r.name)));
}

async function saveCurrentAsRecipe() {
  const name = await jvPrompt(I18n.text('保存采样配方'),
    I18n.text('给当前专业采样配方起个名字：'),
    I18n.text('我的自定义配方') + ' ' + (recipes.filter(x => !x.builtin).length + 1),
    I18n.text('保存'));
  if (!name || !name.trim()) return;
  const params = {
    prefer_role: inferVideoTargetRoleJs(),
    lora: state.video.lora, lora_strength: state.video.loraStr,
    loras: state.video.loraStack || [],
    dwd_adapter: document.getElementById('stDwd').value,
    sampler: document.getElementById('stSampler').value,
    steps: Number(document.getElementById('stSteps').value) || 0,
    cfg: Number(document.getElementById('stCfg').value) || 1.0,
    shift: document.getElementById('stShift').value.trim(),
    knots: document.getElementById('stSigmaCustom').value.trim(),
    spark_mode: document.getElementById('stSpark').value,
    spark_tau: document.getElementById('stTau').value ? Number(document.getElementById('stTau').value) : null,
    spark_warmup: document.getElementById('stWarm').value ? Number(document.getElementById('stWarm').value) : null,
    spark_min_rows: document.getElementById('stMinRows').value ? Number(document.getElementById('stMinRows').value) : null,
    step_cache: document.getElementById('stStepCache').value,
    window_mode: document.getElementById('stWinMode').value,
    text_encoder: document.getElementById('stTextEnc').value,
    aspect: state.video.aspect, mp: state.video.mp, seconds: state.video.seconds
  };
  try {
    const res = await apiJson('/api/recipes', { method: 'POST', body: JSON.stringify({ name: name.trim(), params }) });
    recipes = res.recipes;
    activeRecipeId = res.recipe.id;
    state.video.proCustomized = false;
    renderRecipePills();
    updateBeginnerSyncBanner();
    toast('已永久保存到 jeekvision_recipes.json：' + I18n.protect(res.recipe.name));
  } catch (err) { toast(err.message); }
}

async function deleteRecipe(id) {
  try {
    const res = await apiJson('/api/recipes/' + encodeURIComponent(id), { method: 'DELETE' });
    recipes = res.recipes;
    if (activeRecipeId === id) activeRecipeId = '';
    renderRecipePills();
    updateBeginnerSyncBanner();
    toast('已删除自定义配方');
  } catch (err) { toast(err.message); }
}

async function parseComfyJson() {
  const raw = document.getElementById('comfyJsonInput').value.trim();
  if (!raw) return toast('请先粘贴或打开 ComfyUI JSON 文件');
  try {
    const res = await apiJson('/api/recipes/parse-comfy', { method: 'POST', body: JSON.stringify({ raw_json: raw }) });
    parsedComfyCache = res;
    const out = document.getElementById('comfyParseResult');
    out.innerHTML = `
      <div style="background:var(--green-s);border:1px solid var(--green-l);border-radius:10px;padding:11px 13px;">
        <strong style="color:var(--green);">已提取的高价值画质参数 (${res.highlights.length} 项)</strong>
        <div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;color:var(--ink-2);">
          ${res.highlights.map(h => `<div>• <b>${esc(h.key)}</b>：${esc(h.value)}</div>`).join('')}
        </div>
      </div>
      ${res.mapped.length ? `<div style="background:var(--blue-s);border:1px solid var(--blue-l);border-radius:10px;padding:10px 13px;color:var(--blue);"><strong>自动映射说明</strong>${res.mapped.map(m => `<div style="margin-top:3px;">• ${esc(m)}</div>`).join('')}</div>` : ''}
      ${res.ignored.length ? `<div style="background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 13px;color:var(--ink-3);"><strong>已自动跳过 (无需在 Tela 使用)</strong>${res.ignored.map(m => `<div style="margin-top:3px;">• ${esc(m)}</div>`).join('')}</div>` : ''}
    `;
    document.getElementById('comfyRecipeName').value = res.suggested_name || '导入的 ComfyUI 配方';
    document.getElementById('comfySaveNameWrap').classList.remove('hidden');
    document.getElementById('btnSaveComfyRecipe').disabled = false;
  } catch (err) { toast(err.message); }
}

async function saveParsedComfyRecipe() {
  if (!parsedComfyCache) return;
  const name = document.getElementById('comfyRecipeName').value.trim() || '导入的 ComfyUI 配方';
  try {
    const res = await apiJson('/api/recipes', {
      method: 'POST',
      body: JSON.stringify({ name, source: 'comfyui', badge: 'ComfyUI导入', desc: '从 ComfyUI JSON 提取保存', params: parsedComfyCache.params })
    });
    recipes = res.recipes;
    if (document.getElementById('comfyImportPrompt').checked) {
      if (parsedComfyCache.extracted_prompt) syncVidField('prompt', parsedComfyCache.extracted_prompt);
      if (parsedComfyCache.params?.seed >= 0) document.getElementById('stSeed').value = parsedComfyCache.params.seed;
    }
    applyRecipe(res.recipe.id);
    closeModal('comfyModal');
  } catch (err) { toast(err.message); }
}

function drawSig() {
  const el = document.getElementById('stSigmaCustom');
  if (!el) return;
  const raw = el.value.trim();
  const vals = raw ? raw.split(/[\s,，]+/).filter(Boolean).map(Number) : [];
  const svg = document.getElementById('pvSigSvg');
  const st = document.getElementById('pvSigSt');
  if (!svg || !st) return;
  let valid = vals.length >= 2 && vals.every(n => !Number.isNaN(n) && n >= 0 && n <= 1);
  for (let i = 1; i < vals.length; i++) if (!(vals[i] < vals[i - 1])) valid = false;
  let h = `<line x1="24" y1="8" x2="390" y2="8" stroke="#E5E7EB" stroke-dasharray="3 3"/><line x1="24" y1="50" x2="390" y2="50" stroke="#E5E7EB"/>
           <text x="2" y="12" fill="#9CA3AF" font-size="9.5" class="mono">1.0</text><text x="2" y="53" fill="#9CA3AF" font-size="9.5" class="mono">0.0</text>`;
  if (!raw || !valid) {
    st.style.color = raw ? 'var(--red)' : 'var(--ink-3)';
    st.textContent = raw ? '需 0~1 严格递减' : '自动步数';
    svg.innerHTML = h; return;
  }
  st.style.color = 'var(--green)'; st.textContent = `${vals.length - 1} 步`;
  const pts = vals.map((v, i) => [24 + (366 * i) / (vals.length - 1), 50 - v * 42]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  h += `<path d="${d} L390,50 L24,50 Z" fill="rgba(124,58,237,0.10)"/><path d="${d}" fill="none" stroke="#7C3AED" stroke-width="2"/>`;
  pts.forEach(p => { h += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.4" fill="#7C3AED"/>`; });
  svg.innerHTML = h;
}

function buildTaskPayload(forSubmit = false, taskOverride = '') {
  // 🔴 显式任务类型优先：生成流程必须按「当前点击的页面」取参数分支，
  // 杜绝残留的全局 task 把图像页 6 步 / 超分页放大参数串进视频请求。
  if (taskOverride && ['video', 'image', 'swap', 'upscale'].includes(taskOverride)) task = taskOverride;
  const isPro = mode === 'pro';
  if (task === 'upscale') {
    const u = state.upscale;
    const pick = UP_PRESETS.some(p => p.value === u.upscaler) ? u.upscaler : UP_PRESETS[0].value;
    return {
      input_path: u.inputPath,
      upscaler: pick,
      latent_upscaler: '',
      latent_steps: 2,
      latent_split: '',
      scale: u.scale,
      quant: u.quant,
      detail: u.detail,
      interval: u.interval,
      color_fix: u.colorFix,
      batch_size: u.batchSize,
      overlap: u.overlap,
      tile: u.tile,
      tile_overlap: u.tileOverlap,
      noise: u.noise,
      seed: u.seed,
      crf: u.crf,
      pix_fmt: u.pixFmt,
      extra_args: u.extraArgs,
      source_page: 'upscale'
    };
  }
  if (task === 'swap') {
    const clipDur = state.swap.durMode === 'preview_5s' ? 5.0 : (state.swap.vidMeta?.duration || 15.0);
    const isRemake = state.swap.engine === 'viggle_swap' || state.swap.engine === 'viggle_edit';
    const a = state.swap.adv;
    const refTok = (!isRemake) ? a.ref_tokens : 'full';
    const body = {
      swap_engine: state.swap.engine || 'ref2va',
      checkpoint: a.ckpt,
      lora: isRemake ? 'none' : state.swap.lora,
      lora_strength: state.swap.loraStr,
      dit_quant: a.dit_quant,
      attn_quant: a.attn_quant,
      vae_dec_quant: a.vae_dec,
      text_encoder: a.text_enc,
      ref_tokens: refTok,
      use_codecopsd: !isRemake && refTok === 'codec',
      ref_cache: a.ref_cache,
      pins: isRemake ? (state.swap.pins || '') : '',
      keyframe_until: isRemake ? (state.swap.keyframeUntil ?? 0.9) : 0.9,
      ref_mask: state.swap.maskPath,
      role_image: state.swap.rolePath || (forSubmit ? '' : '<role_image>'),
      extra_ref_images: state.swap.extraRefs.map(x => x.path),
      guide_video: state.swap.vidPath || (forSubmit ? '' : '<guide_video>'),
      role_desc: state.swap.roleDesc,
      target_desc: state.swap.target,
      custom_prompt: state.swap.customPrompt,
      char_type: state.swap.charType,
      prompt_style: a.prompt_style,
      is_turnaround: state.swap.isTurnaround,
      keep_bg: a.keep_bg,
      blur_mode: a.blur_mode,
      guide_mp: a.guide_mp,
      duration_mode: state.swap.durMode,
      start_sec: state.swap.startSec,
      aspect: state.swap.aspect,
      mp: state.swap.mp,
      steps: a.steps,
      spark_mode: a.spark,
      window_mode: a.win_mode,
      window_frames: a.win_f,
      window_overlap: a.win_o,
      audio_mode: a.audio,
      audio_slice: isPro ? (document.getElementById('stAudioSlice')?.value || '').trim() : '',
      crf: a.crf,
      pix_fmt: a.pix_fmt,
      cuda_graph: a.cuda_graph,
      seed: a.seed,
      extra_args: a.extra_args,
      name_template: (document.getElementById('stNameTemplate')?.value || '').trim(),
      pane: state.swap.pane || 'swap',
      source_page: (typeof _stCurPage !== 'undefined' && _stCurPage === 'swap')
        ? ('special/' + (['swap', 'remake', 'avatar'].includes(state.swap.pane) ? state.swap.pane : 'swap'))
        : 'pro/swap',
      expert_override: isPro && expertOverride,
      ...(isPro ? stCollectCompatFields('swap') : {})
    };
    if (!forSubmit) body.clip_duration = clipDur;
    return body;
  }
  if (task === 'video') {
    // Seamless Beginner <-> Pro interoperability:
    // If Beginner chose a pipeline/recipe OR inherited Pro parameters, honor its sampling recipe while enforcing safe auto window/quant!
    const carrySampling = isPro || !!activeRecipeId || state.video.proCustomized;
    const el = id => document.getElementById(id);
    const dwdVal = carrySampling ? (el('stDwd')?.value || '') : '';
    const ckptVal = isPro
      ? (el('stCkpt')?.value || 'auto')
      : (dwdVal ? (el('stCkpt')?.value || 'auto') : 'auto');
    // Validate advanced params against live data (no legacy DOM reads).
    const adv = state.video.adv;
    const availLoras = (appStatus?.models?.available_loras || []).filter(l => l.role !== 'codecopsd' && !l.is_dwd_adapter);
    const lora2Val = adv.lora2 && availLoras.some(l => l.filename === adv.lora2) ? adv.lora2 : '';
    const gpuCc = appStatus?.env?.doctor?.gpu_cc || 0;
    const caps = appStatus?.env?.doctor?.tela_caps || {};
    const attnFp4Ok = caps.attn_fp4 !== false && (gpuCc === 0 || gpuCc >= 120);
    const attnQ = adv.attn_quant === 'fp4' && !attnFp4Ok ? 'auto' : adv.attn_quant;
    const payload = {
      checkpoint: ckptVal,
      lora: state.video.lora, lora_strength: state.video.loraStr,
      lora_mode: isPro ? adv.lora_mode : 'auto',
      lora_sigma: state.video.loraSigma || '',
      lora_blocks: state.video.loraBlocks || '',
      lora2: isPro ? lora2Val : '',
      lora2_strength: isPro ? adv.lora2_strength : 0.8,
      loras: isPro ? (state.video.loraStack || []) : [],
      dwd_adapter: dwdVal,
      text_encoder: isPro ? (el('stTextEnc')?.value || '') : '',
      dit_quant: isPro ? (el('stDitQuant')?.value || 'auto') : 'auto',
      attn_quant: isPro ? attnQ : 'auto',
      vae_enc_quant: isPro ? adv.vae_enc_quant : 'auto',
      vae_dec_quant: isPro ? (el('stVaeDec')?.value || 'auto') : 'auto',
      video_vae: isPro ? (el('stVaeVideo')?.value || 'auto') : 'auto',
      audio_vae: isPro ? (el('stVaeAudio')?.value || 'auto') : 'auto',
      cuda_graph: isPro ? state.video.adv.cuda_graph : 'auto',
      ref_vlm_drop: isPro ? state.video.adv.ref_vlm_drop : 'auto',
      ref_cache: isPro ? (el('stRefCache')?.value || 'auto') : 'auto',
      crf: numOr(state.video.crf, 16),
      pix_fmt: state.video.pix_fmt || state.video.adv.pix_fmt,
      prompt: state.video.prompt,
      prompt_neg: carrySampling ? state.video.adv.prompt_neg : '',
      keep_raw_prompt: isPro ? state.video.adv.keep_raw_prompt : false,
      video_submode: state.video.shotsMode ? 'shots' : state.video.submode,
      remake_mode: isPro ? (el('stRemakeMode')?.value || '') : '',
      shots: state.video.shotsMode ? (state.video.shots || []) : [],
      shots_follow_first: true,
      refmod: (stRefmodRowsState.find(r => r.name) || {}).name || '',
      refmod_strength: (stRefmodRowsState.find(r => r.name) || {}).strength ?? 1.0,
      refmod_copies: 1,
      refmods: stRefmodRowsState.filter(r => r.name).map(r => ({ name: r.name, strength: Math.max(0, Math.min(1, Number(r.strength) || 0)) })),
      ref_image: state.video.singlePath,
      ref_items: state.video.multiItems.map(x => x.path),
      pins: (typeof stPinCsv === 'function' ? stPinCsv() : ''),
      ref_size: stRefSizePayload('stRefSize', 'stRefUncap', 'stRefScaleMode'),
      first_frame: state.video.firstPath,
      last_frame: state.video.lastPath,
      audio_file: state.video.audioPath,
      aspect: state.video.aspect,
      mp: state.video.mp,
      size: state.video.size || '',
      seconds: state.video.seconds,
      sampler: carrySampling ? (el('stSampler')?.value || 'auto') : 'auto',
      steps: carrySampling ? (Number(el('stSteps')?.value) || 0) : 0,
      cfg: carrySampling ? (Number(el('stCfg')?.value) || 1.0) : 1.0,
      shift: carrySampling ? (el('stShift')?.value || '').trim() : '',
      knots: carrySampling ? (el('stSigmaCustom')?.value || '').trim() : '',
      spark_mode: carrySampling ? (el('stSpark')?.value || 'auto') : 'auto',
      spark_tau: carrySampling && el('stTau')?.value ? Number(el('stTau').value) : null,
      spark_warmup: carrySampling && el('stWarm')?.value ? Number(el('stWarm').value) : null,
      spark_min_rows: carrySampling && el('stMinRows')?.value ? Number(el('stMinRows').value) : null,
      step_cache: carrySampling ? (el('stStepCache')?.value || 'off') : 'off',
      window_mode: dwdVal ? 'off' : (el('stWinMode')?.value || 'auto'),
      window_frames: Number(el('stWinF')?.value || 141) || 141,
      window_overlap: Number(el('stWinO')?.value || 39) || 39,
      window_blend: el('stWinBlend')?.value || 'warmup',
      window_rope: el('stWinRope')?.value || 'local',
      audio_mode: state.video.audioMode === 'auto' ? 'generate' : state.video.audioMode,
      audio_slice: isPro ? (el('stAudioSlice')?.value || '').trim() : '',
      seed: isPro ? numOr(el('stSeed')?.value, -1) : -1,
      extra_args: isPro ? state.video.adv.extra_args : '',
      name_template: (el('stNameTemplate')?.value || '').trim(),
      expert_override: isPro && expertOverride,
      source_page: 'pro/video',
      ...(isPro ? stCollectCompatFields() : {})
    };
    // 公共素材（多视频片段）：前置公共 ref + 注入 subject_definitions 公共块 + 视频片段标签偏移
    const withCommon = stApplyCommonToShots(payload);
    // 「仅引用注入」：提交副本里剔除未引用的素材并重编号标签（不动 state/UI）
    return stFilterRefsInPayload(withCommon);
  }
  const a = state.image.adv;
  const el = id => document.getElementById(id);
  return {
    checkpoint: el('stImgCkpt')?.value || a.ckpt,
    lora: state.image.lora, lora_strength: state.image.loraStr,
    loras: (state.image.loraStack || []).filter(l => l.file && l.file !== 'none'),
    image_vae: el('stImgVae')?.value || a.image_vae,
    text_encoder: el('stImgTextEnc')?.value || a.text_encoder,
    prompt: state.image.prompt,
    prompt_neg: state.image.prompt_neg,
    keep_raw_prompt: a.keep_raw_prompt,
    aspect: state.image.aspect,
    megapixels: state.image.mp,
    ref_images: state.image.refs.map(x => x.path),
    ref_size: stRefSizePayload('stImgRefSize', 'stImgRefUncap', 'stImgRefScaleMode'),
    sampler: a.sampler,
    steps: a.steps,
    cfg: a.cfg,
    shift: a.shift,
    knots: a.knots,
    seed: a.seed,
    extra_args: a.extra_args,
    // *0.5.24 图像编辑字段
    canvas: a.canvas || '',
    mask: a.mask || '',
    denoise: a.denoise ?? null,
    diff_diffusion: a.diff_diffusion || 'auto',
    snapback: a.snapback || '',
    name_template: (el('stNameTemplate')?.value || '').trim(),
    expert_override: isPro && expertOverride,
    source_page: 'image',
    ...(isPro ? stCollectCompatFields() : {})
  };
}

function schedulePreview(immediate = false) {
  updateStepSummaries();
  clearTimeout(previewTimer);
  previewTimer = setTimeout(runLivePreview, immediate ? 15 : 130);
}

function updateCli() {
  schedulePreview();
}

function applyFixPatch(patch) {
  if (!patch || typeof patch !== 'object') return;
  if (patch.recipe_id) {
    applyRecipe(patch.recipe_id, { preserveCanvas: true });
    return;
  }
  if (task === 'video') {
    if (patch.checkpoint != null) document.getElementById('stCkpt').value = patch.checkpoint;
    if (patch.dit_quant != null) document.getElementById('stDitQuant').value = patch.dit_quant;
    if (patch.attn_quant != null) state.video.adv.attn_quant = patch.attn_quant;
    if (patch.vae_dec_quant != null) document.getElementById('stVaeDec').value = patch.vae_dec_quant;
    if (patch.ref_cache != null) document.getElementById('stRefCache').value = patch.ref_cache;
    if (patch.lora_mode != null) state.video.adv.lora_mode = patch.lora_mode;
    if (patch.lora2 != null) state.video.adv.lora2 = patch.lora2;
    if (patch.dwd_adapter != null) document.getElementById('stDwd').value = patch.dwd_adapter;
    refreshCompatibilitySelects();
    if (patch.lora != null) syncVidField('lora', patch.lora, { skipAlign: true });
    if (patch.sampler != null) document.getElementById('stSampler').value = patch.sampler;
    if (patch.steps != null) document.getElementById('stSteps').value = patch.steps;
    if (patch.knots != null) document.getElementById('stSigmaCustom').value = patch.knots;
    if (patch.shift != null) document.getElementById('stShift').value = patch.shift;
    if (patch.cfg != null) {
      document.getElementById('stCfg').value = patch.cfg;
      document.getElementById('pvNegWrap')?.classList.toggle('hidden', Number(patch.cfg) <= 1);
    }
    if (patch.step_cache != null) document.getElementById('stStepCache').value = patch.step_cache;
    if (patch.spark_mode != null) document.getElementById('stSpark').value = patch.spark_mode;
    if ('spark_tau' in patch) document.getElementById('stTau').value = patch.spark_tau ?? '';
    if ('spark_warmup' in patch) document.getElementById('stWarm').value = patch.spark_warmup ?? '';
    if ('spark_min_rows' in patch) document.getElementById('stMinRows').value = patch.spark_min_rows ?? '';
    if (patch.window_mode != null) {
      document.getElementById('stWinMode').value = patch.window_mode;
      document.getElementById('pvWinManualRow').classList.toggle('hidden', patch.window_mode !== 'manual');
    }
    if (patch.window_frames != null) document.getElementById('stWinF').value = patch.window_frames;
    if (patch.window_overlap != null) document.getElementById('stWinO').value = patch.window_overlap;
    if (patch.mp != null) syncVidField('mp', patch.mp);
    if (patch.extra_args != null) state.video.adv.extra_args = patch.extra_args;
    if (patch.remake_mode != null) { stSetValue('stRemakeMode', patch.remake_mode); stApplyRemakeLock(); }
    drawSig();
  } else if (task === 'swap') {
    const a = state.swap.adv;
    if (patch.swap_engine != null) { state.swap.engine = patch.swap_engine; if (typeof swSetEngine === 'function') swSetEngine(patch.swap_engine); setSwapEngine(patch.swap_engine, { preserveCkpt: patch.checkpoint == null, preserveMp: true, silent: true }); }
    if (patch.checkpoint != null) a.ckpt = patch.checkpoint;
    if (patch.dit_quant != null) a.dit_quant = patch.dit_quant;
    if (patch.attn_quant != null) a.attn_quant = patch.attn_quant;
    if (patch.vae_dec_quant != null) a.vae_dec = patch.vae_dec_quant;
    if (patch.ref_cache != null) a.ref_cache = patch.ref_cache;
    if (patch.pins != null) syncSwapField('pins', patch.pins);
    if (patch.duration_mode != null) syncSwapField('dur', patch.duration_mode);
    if (patch.lora != null) syncSwapField('lora', patch.lora);
    if (patch.ref_tokens != null) a.ref_tokens = patch.ref_tokens;
    if (patch.steps != null) a.steps = patch.steps;
    if (patch.window_mode != null) a.win_mode = patch.window_mode;
    if (patch.window_frames != null) a.win_f = patch.window_frames;
    if (patch.window_overlap != null) a.win_o = patch.window_overlap;
    if (patch.mp != null) syncSwapField('mp', patch.mp);
    if (patch.extra_args != null) a.extra_args = patch.extra_args;
    refreshCompatibilitySelects();
    if (typeof swFillFromState === 'function') swFillFromState();
  } else {
    if (patch.checkpoint != null) stSetValue('stImgCkpt', patch.checkpoint);
    refreshCompatibilitySelects();
    if (patch.lora != null) syncImgField('lora', patch.lora);
    if (patch.sampler != null) stSetValue('stImgSampler', patch.sampler);
    if (patch.steps != null) stSetValue('stImgSteps', patch.steps);
    if (patch.cfg != null) stSetValue('stImgCfg', patch.cfg);
    // 图像页已移除 Shift 控件：忽略旧快照/预设里的 shift，避免注入 --shift。
    if (patch.knots != null) stSetValue('stImgKnots', patch.knots);
    if (patch.seed != null) stSetValue('stImgSeed', patch.seed);
    if (patch.extra_args != null) stSetValue('stImgExtra', patch.extra_args);
    stSyncImage();
  }
  toast('已一键修复参数冲突');
  schedulePreview(true);
}

function renderConflictsAndVram(plan) {
  lastPreviewPlan = plan;
  renderTimeline(plan);
  // 所见即所得：预览拿到后端权威分段后用其重绘画布视频片段时间轴（智能模式段数来自预测）。
  if (document.getElementById('stTimeline') && typeof stRenderStoryboard === 'function') stRenderStoryboard();
  const out = document.getElementById('pCliOut');
  if (out && plan.cmd_display) out.textContent = plan.cmd_display;

  // Render VRAM bar identically in Beginner & Pro
  const vp = plan.vram_plan || {};
  const bar = document.getElementById(mode === 'beginner' ? 'bOomBar' : 'pOomBar');
  const txt = document.getElementById(mode === 'beginner' ? 'bOomTxt' : 'pOomTxt');
  const fix = document.getElementById(mode === 'beginner' ? 'bOomFix' : 'pOomFix');
  if (bar && txt) {
    bar.className = 'oom-bar' + (vp.level === 'warn' ? ' warn' : '');
    txt.textContent = vp.summary || '硬件就绪';
    if (fix) fix.classList.toggle('hidden', !(vp.stream_floor_tight || (vp.level === 'warn' && vp.anti_wddm_triggered && task !== 'image')));
  }

  // Render L0-L6 conflicts in BOTH Beginner & Pro boxes
  const conflicts = plan.conflicts || [];
  applyFieldHighlights(conflicts);
  enforceManualFoolproofing();
  const box = document.getElementById(mode === 'beginner' ? 'bConflictBox' : 'pConflictBox');
  const otherBox = document.getElementById(mode === 'beginner' ? 'pConflictBox' : 'bConflictBox');
  if (otherBox) otherBox.classList.add('hidden');
  if (box) {
    if (!conflicts.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
    } else {
      box.classList.remove('hidden');
      box.innerHTML = conflicts.map((c, idx) => {
        const cls = c.severity === 'error' ? 'err' : (c.severity === 'warn' ? 'warn' : 'info');
        const icon = c.severity === 'error' ? '⛔' : (c.severity === 'warn' ? '⚠' : 'ℹ');
        const hasFix = c.fix_label && c.fix_patch && Object.keys(c.fix_patch).length > 0;
        return `<div class="conflict-item ${cls}">
          <div class="conflict-msg">
            <span class="layer-tag mono">${esc(c.layer || 'L3')}</span>
            <span>${icon} ${esc(c.message)}</span>
          </div>
          ${hasFix ? `<button class="btn btn-sm" onclick="applyFixPatch(lastPreviewPlan.conflicts[${idx}].fix_patch)">${esc(c.fix_label)}</button>` : ''}
        </div>`;
      }).join('');
    }
  }
}

async function runLivePreview() {
  if (!appStatus) return;
  const seq = ++previewSeq;
  try {
    const plan = await apiJson('/api/preview-cmd', {
      method: 'POST',
      body: JSON.stringify({ task, mode, params: buildTaskPayload(false, task) })
    });
    if (seq !== previewSeq) return;
    renderConflictsAndVram(plan);
  } catch (err) {
    // Non-fatal fallback
  }
}

/* ================= PRE-FLIGHT CHECK MODAL & SUBMIT ================= */
let preflightPlan = null;

function openPreflightModal(plan) {
  preflightPlan = plan;
  const eff = plan.effective || {};
  const vp = plan.vram_plan || {};
  const conflicts = plan.conflicts || [];
  const hasErr = !!plan.has_errors;
  const hasFixable = conflicts.some(c => c.fix_patch && Object.keys(c.fix_patch).length > 0);

  document.getElementById('pfTitle').textContent = hasErr
    ? '⛔ 运行前最终参数检查：发现阻断冲突'
    : (plan.has_warnings ? '⚠ 运行前最终参数检查：发现风险 / 自动保护提醒' : '✅ 参数体检通过，可立即运行');
  document.getElementById('pfSub').textContent = hasErr
    ? '以下参数冲突会导致引擎报错、画质崩坏或严重降速，请先一键修复后再启动。'
    : (plan.has_warnings ? '未发现阻断性错误，但检测到性能/显存风险提示，建议一键优化或确认后继续。' : '所有 L0–L6 优先级规则与显存风险检查已全部通过！');

  const chips = [
    ...(eff.gpu_count > 1 || eff.gpu_device > 0 ? [`GPU #${eff.gpu_device}`] : []),
    ...(eff.swap_engine === 'viggle_swap' ? ['Viggle Remake 人物替换 (6步)'] : (eff.swap_engine === 'viggle_edit' ? ['Viggle Remake 编辑 (6步)'] : [])),
    ...(eff.pins ? [`Pins: ${eff.pins}`] : []),
    ...(eff.attn_quant === 'fp4' ? ['Attn: FP4 (50系)'] : []),
    ...(eff.ref_cache && eff.ref_cache !== 'off' ? [`RefCache: ${eff.ref_cache}`] : []),
    `底座: ${eff.checkpoint || 'auto'}`,
    `LoRA: ${eff.lora || 'none'}`,
    `画布: ${eff.size || '-'} · ${eff.frames || 1}f`,
    eff.use_window ? `分段: ${eff.actual_windows || 2}段 (${eff.window_frames}/${eff.window_overlap}f)` : '整段一次直出',
    eff.vram_budget ? `按块流式: ${eff.vram_budget}` : '全块常驻'
  ];
  document.getElementById('pfSnap').innerHTML = chips.map(t => `<span class="pf-chip">${esc(t)}</span>`).join('');

  const listEl = document.getElementById('pfList');
  if (!conflicts.length) {
    listEl.innerHTML = `<div class="conflict-item info"><div class="conflict-msg"><span class="layer-tag mono">OK</span><span>✅ 全部参数无冲突，已通过实时显存体检。</span></div></div>`;
  } else {
    listEl.innerHTML = conflicts.map((c, idx) => {
      const cls = c.severity === 'error' ? 'err' : (c.severity === 'warn' ? 'warn' : 'info');
      const icon = c.severity === 'error' ? '⛔' : (c.severity === 'warn' ? '⚠' : 'ℹ');
      const hasFix = c.fix_label && c.fix_patch && Object.keys(c.fix_patch).length > 0;
      return `<div class="conflict-item ${cls}">
        <div class="conflict-msg"><span class="layer-tag mono">${esc(c.layer || 'L3')}</span><span>${icon} ${esc(c.message)}</span></div>
        ${hasFix ? `<button class="btn btn-sm" onclick="preflightFixOne(${idx})">${esc(c.fix_label)}</button>` : ''}
      </div>`;
    }).join('');
  }

  const pfBar = document.getElementById('pfVramBar');
  pfBar.className = 'oom-bar' + (vp.level === 'warn' ? ' warn' : '');
  document.getElementById('pfVramTxt').textContent = vp.summary || '硬件就绪';

  document.getElementById('pfBtnFixAll').classList.toggle('hidden', !hasFixable);
  const btnProceed = document.getElementById('pfBtnProceed');
  btnProceed.classList.toggle('hidden', hasErr);
  btnProceed.textContent = plan.has_warnings ? '知晓风险，继续运行' : '立即开始运行';
  const vaeBlocked = conflicts.some(c => c.severity === 'error' && /vae/i.test(String(c.id || '')));
  const btnMgr = document.getElementById('pfBtnModelMgr');
  if (btnMgr) btnMgr.classList.toggle('hidden', !vaeBlocked);

  openModal('preflightModal');
}

async function preflightRecheck() {
  const pre = await apiJson('/api/preview-cmd', {
    method: 'POST',
    body: JSON.stringify({ task, mode, fresh: true, params: buildTaskPayload(false, task) })
  });
  renderConflictsAndVram(pre);
  openPreflightModal(pre);
}

async function preflightFixOne(idx) {
  const patch = preflightPlan?.conflicts?.[idx]?.fix_patch;
  if (!patch) return;
  applyFixPatch(patch);
  await preflightRecheck();
}

async function preflightFixAll() {
  const conflicts = preflightPlan?.conflicts || [];
  let applied = 0;
  for (const c of conflicts) {
    if (c.fix_patch && Object.keys(c.fix_patch).length > 0) {
      applyFixPatch(c.fix_patch);
      applied++;
    }
  }
  if (applied) await preflightRecheck();
}

function confirmPreflightRun() {
  closeModal('preflightModal');
  if (window.__jvPendingSubmit) {
    const p = window.__jvPendingSubmit;
    window.__jvPendingSubmit = null;
    stSubmitPayload(p.payload, p.kind);
    return;
  }
  submitGeneration(true);
}

async function submitGeneration(skipWarningConfirm = false) {
  // 超分一律走独立链路（任务队列 + 纯超分接口），绝不进入下方通用生成分支。
  if (task === 'upscale') return stSubmitUpscaleTasks();
  try {
    if (task === 'swap') {
      if (!state.swap.rolePath || !state.swap.vidPath) {
        if (mode === 'pro') expandStep('ps-2');
        return toast(state.swap.engine === 'viggle_edit' ? '请先上传编辑参考图和待编辑原视频' : '请先上传角色参考图和原动作视频');
      }
      if (state.swap.engine === 'viggle_edit' && !state.swap.customPrompt.trim()) {
        if (mode === 'pro') expandStep('ps-2');
        return toast('请输入视频编辑指令');
      }
    }
    if (task === 'video' && !state.video.prompt.trim()) {
      if (mode === 'pro') expandStep('pv-2');
      return toast('请先输入画面与声音描述');
    }
    if (task === 'image' && !state.image.prompt.trim()) {
      if (mode === 'pro') expandStep('pi-2');
      return toast('请先输入生图提示词');
    }
    if (task === 'upscale' && !state.upscale.inputPath.trim()) {
      return toast('请先选择要放大的图片或视频');
    }

    // 锁定点击时的页面类型，await 期间即使切页也不读取其他页的参数。
    const launchTask = task;
    // Mandatory fresh pre-flight parameter & real-time VRAM check before EVERY launch!
    const pre = await apiJson('/api/preview-cmd', {
      method: 'POST',
      body: JSON.stringify({ task: launchTask, mode, fresh: true, params: buildTaskPayload(false, launchTask) })
    });
    renderConflictsAndVram(pre);

    if (pre.has_errors || (pre.has_warnings && !skipWarningConfirm)) {
      openPreflightModal(pre);
      return;
    }

    const submitPayload = buildTaskPayload(true, launchTask);
    submitPayload.source_page = launchTask === 'video' ? 'pro/video' : (launchTask === 'image' ? 'image' : 'pro/swap');
    if (launchTask === 'swap') {
      await apiJson('/api/generate/swap', { method: 'POST', body: JSON.stringify(submitPayload) });
    } else if (launchTask === 'video') {
      await apiJson('/api/generate/video', { method: 'POST', body: JSON.stringify(submitPayload) });
    } else {
      await apiJson('/api/generate/image', { method: 'POST', body: JSON.stringify(submitPayload) });
    }
    loadPromptBank();
    startTaskWatch();
  } catch (err) {
    toast(err.message);
  }
}

function openGenerationMonitor() {
  try {
    const url = location.pathname + '?monitor=1';
    const w = window.open(url, 'jeekvision-monitor', 'width=1100,height=920,menubar=no,toolbar=no,location=no');
    if (w) w.focus();
  } catch (e) {}
}

/* Re-open (or focus) the standalone generation window from the main UI.
   The preview window automatically attaches to a running backend task, so
   closing it never loses the task — this button just restores the view. */
function jvOpenRunWindow() {
  const url = location.pathname + '?preview=1';
  try {
    const w = window.open(url, 'jeekvision-preview', 'width=1600,height=900,menubar=no,toolbar=no,location=no');
    if (w) { w.focus(); }
    else toast(I18n.language === 'en' ? 'Popup blocked — please allow pop-ups' : '运行视窗被浏览器拦截，请允许弹窗');
  } catch (e) {
    toast((I18n.language === 'en' ? 'Failed to open run window: ' : '打开运行视窗失败：') + (e?.message || e));
  }
}
function jvSyncRunWinBtns(running) {
  const ids = ['topRunWinBtn'];
  for (const id of ids) {
    const b = document.getElementById(id);
    if (b) b.classList.toggle('running', !!running);
  }
}

function showRunningTask(t) {
  const banner = document.getElementById('taskBanner');
  if (banner) {
    banner.classList.remove('hidden');
    document.getElementById('taskSpin')?.classList.remove('hidden');
    document.getElementById('btnCancelTask')?.classList.remove('hidden');
    document.getElementById('btnDismissTask')?.classList.add('hidden');
    document.getElementById('taskTitle').textContent = t.title || '任务执行中';
    document.getElementById('taskProg').textContent = I18n.taskText(t.progress_text) || '正在启动...';
  }
  ['bCta', 'pCta'].forEach(id => { const el = document.getElementById(id); if (el) el.disabled = true; });
}

/* ================= TIMELINE + STATIC SAMPLE PREVIEW ================= */
function renderTimeline(plan) {
  const card = document.getElementById('pTimeline');
  if (!card) return;
  const eff = plan?.effective || {};
  const frames = Math.max(1, Number(eff.frames || 0));
  const meta = document.getElementById('pTimelineMeta');
  const track = document.getElementById('pTimelineTrack');
  const endEl = document.getElementById('pTimelineEnd');
  const note = document.getElementById('pTimelineNote');
  if (task === 'image' || frames <= 1) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');
  const totalSec = frames / 24;
  const wf = Math.max(1, Number(eff.window_frames || frames));
  const wo = Math.max(0, Number(eff.window_overlap || 0));
  const useWindow = !!eff.use_window;
  const count = Math.max(1, Number(eff.actual_windows || 1));
  const stride = Math.max(17, wf - wo);
  meta.textContent = `${frames}f / ${totalSec.toFixed(1)}s · ${eff.size || '-'} · ${useWindow ? count + ' 段' : '整段一次直出'}`;
  endEl.textContent = totalSec.toFixed(1) + 's';
  const bars = [];
  if (useWindow) {
    for (let i = 0; i < count; i++) {
      const s = i * stride;
      const e = Math.min(frames, s + wf);
      if (s >= frames) break;
      const left = (s / frames) * 100;
      const width = Math.max(1.5, ((e - s) / frames) * 100);
      bars.push(`<div class="tl-win ${i % 2 ? 'alt' : ''}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%;top:${i % 2 ? 27 : 6}px;" title="第 ${i + 1} 段：${(s / 24).toFixed(1)}s → ${(e / 24).toFixed(1)}s">第${i + 1}段 ${(s / 24).toFixed(1)}–${(e / 24).toFixed(1)}s</div>`);
    }
    const autoNote = (eff.auto_seg_note || '').trim();
    note.textContent = `每段 ${wf}f≈${(wf / 24).toFixed(1)}s · 重叠 ${wo}f · 步进 ${stride}f。判定依据：${autoNote || '按时长/显存档位判定'}。生成时将分成 ${bars.length} 段依次生成（原文不变），重叠区融合过渡；需要不同剧情请用多视频片段（提示词里写的 || 一律无效）。`;
  } else {
    bars.push(`<div class="tl-win" style="left:1%;width:98%;top:16px;">整段一次直出 ${totalSec.toFixed(1)}s</div>`);
    const autoNote = (eff.auto_seg_note || '').trim();
    note.textContent = `判定依据：${autoNote || '当前时长未超本档每段目标、显存也够，整段一次直出'}。无分段重叠。`;
  }
  track.innerHTML = '<div class="tl-grid"></div>' + bars.join('');
}

function taskSampleItems() {
  const out = [];
  const add = (url, name) => { if (url) out.push({ url, name: name || '参考' }); };
  if (task === 'video') {
    add(state.video.firstUrl, '首帧');
    add(state.video.lastUrl, '尾帧');
    add(state.video.singleUrl, state.video.singleName || '参考图');
    (state.video.multiItems || []).forEach((x, i) => add(x.url, x.name || `图${i + 1}`));
  } else if (task === 'swap') {
    add(state.swap.roleUrl, '角色图');
    (state.swap.extraRefs || []).forEach((x, i) => add(x.url || x, x.name || `参考${i + 1}`));
  } else {
    (state.image.refs || []).forEach((x, i) => add(x.url, x.name || `图${i + 1}`));
  }
  return out.slice(0, 9);
}

function renderTaskSamples() {
  const el = document.getElementById('taskSampleStrip');
  if (!el) return;
  const items = taskSampleItems();
  el.innerHTML = items.map(x => `<div class="sample-chip" title="${esc(x.name)}"><img src="${esc(x.url)}" alt="" /><span>${esc(x.name)}</span></div>`).join('');
  el.classList.toggle('hidden', !items.length);
}

/* ================= DEVICE MONITOR ================= */
// 配置卡与监控卡由 JS 高频重绘，且容器标记了 data-i18n-skip，故在这里按当前语言选择标签。
const MON_LABELS_EN = {
  'CPU': 'CPU', 'GPU': 'GPU', '内存': 'RAM', '显卡': 'GPU', '硬盘': 'Disk', '磁盘': 'Disk',
  '用量': 'Used', '占比': 'Usage', '利用率': 'GPU usage', '显存': 'VRAM', '温度': 'Temp',
  '活动时间': 'Active', '读写速度': 'R/W', '读': 'Read', '写': 'Write',
  '读取中…': 'Detecting…', '核': ' cores', '未检测到': 'N/A',
  '系统监控显示项': 'System monitor metrics', '显示项': 'metrics', '（固定）': ' (fixed)',
  '该项为固定显示，不可关闭': 'This item is fixed and cannot be turned off',
  '至少保留一项显示内容，已保留第一项': 'At least one item is required; kept the first one',
  '点击设置系统监控显示项': 'Click to configure system monitor metrics',
  'CUDA 利用率': 'CUDA usage', 'CUDA 引擎占用率': 'CUDA engine utilization', '综合内存': 'Unified RAM',
  '显存+内存合计': 'VRAM + RAM combined',
  '关闭': 'Close'
};
function ML(s) {
  if ((window.I18n?.language === 'en') && Object.hasOwn(MON_LABELS_EN, s)) return MON_LABELS_EN[s];
  return s;
}
const DEV_CFG_KEY = 'jv_dev_monitor_cfg_v2';
const DEV_OPTIONS = {
  cpu: [['usage', '利用率']],
  memory: [['usage', '占比'], ['used', '用量']],
  gpu: [['usage', '利用率'], ['cuda', 'CUDA 利用率'], ['vram', '显存'], ['totalmem', '综合内存'], ['temp', '温度']],
  disk: [['active', '活动时间'], ['rw', '读写速度']]
};
const DEV_REQUIRED = { cpu: 'usage', memory: 'usage', gpu: 'usage', disk: 'active' };
const devCfgDefault = {
  cpu: ['usage'],
  memory: ['usage', 'used'],
  gpu: ['usage', 'cuda', 'vram', 'totalmem', 'temp'],
  disk: ['active', 'rw'],
  diskDrive: 'disk2'
};
let devCfg = { ...devCfgDefault };

function normalizeDevCfg(raw) {
  const out = { ...devCfgDefault };
  const src = raw && typeof raw === 'object' ? raw : {};
  Object.keys(DEV_OPTIONS).forEach(k => {
    const allowed = DEV_OPTIONS[k].map(x => x[0]);
    const fallback = devCfgDefault[k][0] || allowed[0];
    let v = src[k];
    if (v === undefined) { out[k] = [...devCfgDefault[k]]; return; }
    if (typeof v === 'string') v = [v];
    if (!Array.isArray(v)) v = [];
    const legacy = { memory: { free: 'used', commit: 'used' }, gpu: { mem_bus: 'vram' }, disk: { read: 'rw', write: 'rw' } };
    const clean = [...new Set(v.filter(x => typeof x === 'string'))];
    const mapped = [...new Set(clean.map(x => (legacy[k] || {})[x] || x))];
    const valid = mapped.filter(x => allowed.includes(x));
    const req = DEV_REQUIRED[k];
    out[k] = req ? [req, ...valid.filter(x => x !== req)] : (valid.length ? valid : [fallback]);
  });
  const drive = src.diskDrive;
  // Legacy drive letters are mapped to their physical disk by the backend;
  // accept both "disk2" and the old "E:" form here.
  out.diskDrive = typeof drive === 'string' && (/^disk\d+$/i.test(drive) || /^[A-Za-z]:$/.test(drive))
    ? drive : devCfgDefault.diskDrive;
  return out;
}

try {
  let raw = JSON.parse(localStorage.getItem(DEV_CFG_KEY) || 'null');
  if (!raw) {
    try { raw = JSON.parse(localStorage.getItem('jv_dev_monitor_cfg') || 'null'); } catch (e) {}
  }
  devCfg = normalizeDevCfg(raw);
  if (!localStorage.getItem('jv_dev_totalmem_seeded')) {
    if (!devCfg.gpu.includes('totalmem')) {
      const t = devCfg.gpu.indexOf('temp');
      devCfg.gpu.splice(t >= 0 ? t : devCfg.gpu.length, 0, 'totalmem');
    }
    localStorage.setItem('jv_dev_totalmem_seeded', '1');
  }
  if (!localStorage.getItem('jv_dev_cuda_seeded')) {
    if (!devCfg.gpu.includes('cuda')) {
      const u = devCfg.gpu.indexOf('usage');
      devCfg.gpu.splice(u >= 0 ? u + 1 : devCfg.gpu.length, 0, 'cuda');
    }
    localStorage.setItem('jv_dev_cuda_seeded', '1');
  }
  localStorage.setItem(DEV_CFG_KEY, JSON.stringify(devCfg));
} catch (e) {
  devCfg = normalizeDevCfg(null);
}
let devTimer = null;

function getDevMetrics(kind) {
  const opts = (DEV_OPTIONS[kind] || []).map(x => x[0]);
  const req = DEV_REQUIRED[kind];
  const list = Array.isArray(devCfg[kind]) ? [...new Set(devCfg[kind].filter(x => typeof x === 'string' && opts.includes(x)))] : [];
  const ordered = req ? [req, ...list.filter(x => x !== req)] : list;
  if (ordered.length) { devCfg[kind] = ordered; return ordered; }
  const fallback = req || opts[0] || 'usage';
  devCfg[kind] = [fallback];
  return [fallback];
}

function saveDevCfg() {
  try { localStorage.setItem(DEV_CFG_KEY, JSON.stringify(devCfg)); } catch (e) {}
  refreshDeviceMonitor(true);
}

function openDevConfig() {
  const panel = document.getElementById('devCfgPanel');
  if (panel.classList.contains('open')) { closeDevConfig(); return; }
  const groupNames = { cpu: 'CPU', memory: ML('内存'), gpu: 'GPU', disk: ML('磁盘') };
  let body = '';
  Object.keys(DEV_OPTIONS).forEach(kind => {
    const selected = getDevMetrics(kind);
    const req = DEV_REQUIRED[kind];
    const checks = DEV_OPTIONS[kind].map(([val, label]) => {
      const fixed = req === val;
      return `<label class="dev-opt"><input type="checkbox" ${fixed ? 'checked disabled' : (selected.includes(val) ? 'checked' : '')} onchange="toggleDevMetric('${kind}','${val}',this.checked);" /><span>${ML(label)}${fixed ? ` <span style="color:var(--ink-3);font-size:10px;">${ML('（固定）')}</span>` : ''}</span></label>`;
    }).join('');
    body += `<div class="lbl" style="margin:0 0 6px;"><span>${groupNames[kind]} ${ML('显示项')}</span></div>`;
    if (kind === 'disk') {
      const disks = (_sysData?.disks || []).filter(d => d && Number.isInteger(d.index));
      if (disks.length) {
        body += '<div class="seg seg-stack" style="margin-bottom:10px;">' + disks.map(d => {
          const val = 'disk' + d.index;
          const letters = d.letters ? ' (' + d.letters + ')' : '';
          const meta = [d.media, d.bus].filter(Boolean).join(' ');
          const label = ML('磁盘') + d.index + letters + (meta ? ' · ' + meta : '');
          return `<button class="seg-item ${devCfg.diskDrive === val ? 'active' : ''}" onclick="setDevDrive('${val}',this)">${esc(label)}</button>`;
        }).join('') + '</div>';
      }
    }
    body += `<div class="dev-opt-grid" data-kind="${kind}" style="margin-bottom:12px;">${checks}</div>`;
  });
  document.getElementById('devCfgBody').innerHTML = body;
  const titleEl = document.getElementById('devCfgTitle');
  if (titleEl) titleEl.textContent = ML('系统监控显示项');
  const closeEl = document.getElementById('devCfgClose');
  if (closeEl) { closeEl.setAttribute('data-tip', ML('关闭')); closeEl.setAttribute('aria-label', ML('关闭')); }
  const r = document.getElementById('devStrip').getBoundingClientRect();
  panel.style.top = Math.round(r.bottom + 6) + 'px';
  panel.style.left = Math.round(Math.max(8, r.right - 320)) + 'px';
  panel.classList.add('open');
}
function closeDevConfig() {
  document.getElementById('devCfgPanel')?.classList.remove('open');
}
// The panel floats above the main UI without a backdrop; click-through closes it.
document.addEventListener('click', e => {
  const panel = document.getElementById('devCfgPanel');
  if (!panel?.classList.contains('open')) return;
  if (panel.contains(e.target) || e.target.closest('#devStrip')) return;
  closeDevConfig();
});

// Window-frame settings panel: anchored under the config button, click-through closes.
function stOpenWinPanel(btn) {
  const panel = document.getElementById('stWinPanel');
  if (!panel) return;
  if (panel.classList.contains('open')) { stCloseWinPanel(); return; }
  const r = btn.getBoundingClientRect();
  const w = panel.offsetWidth || 376;
  panel.style.left = Math.round(Math.max(8, Math.min(r.left, window.innerWidth - w - 8))) + 'px';
  panel.style.top = Math.round(Math.min(r.bottom + 6, window.innerHeight - 260)) + 'px';
  panel.classList.add('open');
}
function stCloseWinPanel() {
  document.getElementById('stWinPanel')?.classList.remove('open');
}
document.addEventListener('click', e => {
  const panel = document.getElementById('stWinPanel');
  if (!panel?.classList.contains('open')) return;
  if (panel.contains(e.target) || e.target.closest('#stWinCfgBtn')) return;
  stCloseWinPanel();
});

function setDevDrive(drive, btn) {
  devCfg.diskDrive = drive;
  btn?.parentElement?.querySelectorAll('.seg-item').forEach(b => b.classList.toggle('active', b === btn));
  saveDevCfg();
}
function toggleDevMetric(kind, val, on) {
  if (DEV_REQUIRED[kind] === val && !on) {
    toast(ML('该项为固定显示，不可关闭'));
    return false;
  }
  const list = getDevMetrics(kind).slice();
  const i = list.indexOf(val);
  if (on && i < 0) list.push(val);
  if (!on && i >= 0) list.splice(i, 1);
  if (!list.length) {
    const fallback = DEV_REQUIRED[kind] || (DEV_OPTIONS[kind] || [])[0]?.[0] || 'usage';
    devCfg[kind] = [fallback];
    toast(ML('至少保留一项显示内容，已保留第一项'));
    const grid = document.querySelector(`#devCfgBody .dev-opt-grid[data-kind="${kind}"]`);
    if (grid) grid.querySelectorAll('input[type=checkbox]').forEach((box, idx) => {
      box.checked = ((DEV_OPTIONS[kind] || [])[idx]?.[0]) === fallback;
    });
    saveDevCfg();
    return false;
  }
  devCfg[kind] = list;
  saveDevCfg();
  return true;
}

function fmtGb(n) {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
// Fixed probes keep every metric card at a constant width while values change.
const PCT_PROBE = '100%';
const GB_PROBE = '88.8 GB';
const TEMP_PROBE = '88°C';
// Reserve the widest "a.b/c GB" form for the given total capacity.
function fracGbProbe(totalGb) {
  const n = Number(totalGb) || 0;
  const d = String(Math.max(1, Math.round(n))).length;
  // The total itself may be fractional (e.g. 39.9 GB), so reserve its decimal too.
  const t = Number.isInteger(n) ? '8'.repeat(d) : `${'8'.repeat(d)}.8`;
  return `${'8'.repeat(d + 1)}.8/${t} GB`;
}
// Disk speed uses a fixed probe width so a value change never resizes the card.
const SPEED_PROBE = '1023 KB/s';
function formatDiskSpeed(n) {
  const v = Number(n) || 0;
  if (v < 1) return `${Math.round(v * 1024)} KB/s`;
  if (v < 10) return `${v.toFixed(1)} MB/s`;
  if (v < 1000) return `${v.toFixed(0)} MB/s`;
  const g = v / 1000;
  return `${g < 10 ? g.toFixed(1) : g.toFixed(0)} GB/s`;
}

const DEV_W_CACHE = new Map();
let _devProbe = null;
function devCardMinWidth(kind, it) {
  const wide = s => String(s ?? '').replace(/\d/g, '8');
  const probeVal = it.w || wide(it.val);
  const sig = [kind, it.name, it.gold ? 'g' : 'b', probeVal].join('|');
  if (DEV_W_CACHE.has(sig)) return DEV_W_CACHE.get(sig);
  if (!_devProbe) {
    _devProbe = document.createElement('div');
    _devProbe.className = 'dev-card dev-measure';
    document.body.appendChild(_devProbe);
  }
  const meter = it.gold ? '' : '<span class="dev-meter"><i style="--pct:50%"></i></span>';
  const metric = `<span class="dev-metric"><span class="dev-val mono">${esc(probeVal)}</span>${it.sub ? `<span class="dev-sm">${esc(wide(it.sub))}</span>` : ''}</span>`;
  _devProbe.innerHTML = meter + `<span class="dev-text"><span class="dev-name">${esc(it.name)}</span><span class="dev-metrics">${metric}</span></span>`;
  const w = Math.ceil(_devProbe.getBoundingClientRect().width) + 5;
  DEV_W_CACHE.set(sig, w);
  return w;
}

function paintDevGroup(kind, groupName, items) {
  const groups = document.querySelectorAll(`.dev-group[data-group="${kind}"]`);
  if (!groups.length) return;
  groups.forEach(group => {
  group.innerHTML = items.map(it => {
    const pct = Math.max(0, Math.min(100, Number(it.pct) || 0));
    const meter = it.gold ? '' : `<span class="dev-meter"><i style="--pct:${pct.toFixed(1)}%"></i></span>`;
    const metric = `<span class="dev-metric"><span class="dev-val mono">${esc(String(it.val))}</span>${it.sub ? `<span class="dev-sm">${esc(String(it.sub))}</span>` : ''}</span>`;
    const baseW = devCardMinWidth(kind, it);
    const tip = (it.title && !group.closest('.no-tip-strip')) ? ` title="${esc(String(it.title))}"` : '';
    return `<div class="dev-card ${it.gold ? 'dev-gold' : ''}" data-dev="${kind}" data-base-w="${baseW}"${tip} style="min-width:${baseW}px">${meter}<span class="dev-text"><span class="dev-name">${esc(it.name)}</span><span class="dev-metrics">${metric}</span></span></div>`;
  }).join('');
  });
}

function shortCpuName(raw) {
  let s = String(raw || '').replace(/\((?:R|TM)\)/gi, '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^\d+(st|nd|rd|th)\s+Gen\s+/i, '').replace(/\s*@\s*[\d.]+\s*GHz\b/i, '');
  s = s.replace(/Intel\s+Core\s+Ultra\s*/i, 'Intel Ultra ').replace(/Intel\s+Core\s*/i, 'Intel ');
  return s.replace(/\s+\d+-Core\s+Processor\b/i, '').trim();
}
function shortGpuName(raw, vramGb) {
  const s = String(raw || '').replace(/^(NVIDIA|AMD)\s+(GeForce\s+|Radeon\s+Pro\s+|Radeon\s+)?/i, '').trim();
  const v = Number(vramGb) || 0;
  return (s || String(raw || '')) + (v > 0 ? ` ${v.toFixed(0)}GB` : '');
}
function fmtDiskSize(gb) {
  const n = Number(gb) || 0;
  if (n >= 900) { const t = n / 1000; return `${t >= 10 ? t.toFixed(0) : t.toFixed(1).replace(/\.0$/, '')}TB`; }
  if (n >= 1) return `${Math.round(n / 100) * 100}GB`;
  return '';
}
function renderSpecCard(d) {
  const cpu = d.cpu || {}, mem = d.memory || {}, gpu = d.gpu || {}, disk = d.disk || {};
  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text || '—'; };
  const en = window.I18n?.language === 'en';
  const tags = document.querySelectorAll('#specCard .spec-tag');
  [['CPU', 'CPU'], ['RAM', '内存'], ['GPU', '显卡'], ['DISK', '硬盘']].forEach((pair, i) => {
    if (tags[i]) tags[i].textContent = pair[en ? 0 : 1];
  });
  set('specCpu', shortCpuName(cpu.name) || (cpu.cores ? `${cpu.cores}${ML('核')}` : '—'));
  set('specRam', mem.total_gb ? `${Number(mem.total_gb).toFixed(0)} GB` : '—');
  set('specGpu', shortGpuName(gpu.name, gpu.vram_total_gb));
  const size = fmtDiskSize(disk.total_gb);
  set('specDisk', [disk.bus || disk.media, size].filter(Boolean).join(' ') || String(disk.name || '').trim() || '—');
}

function layoutDevStrip() {
  const strips = document.querySelectorAll('.dev-strip');
  strips.forEach(strip => {
    const cards = Array.from(strip.querySelectorAll('.dev-card'));
    // Cards keep their fixed probe width; leftover strip space stays on the right
    // instead of being spread out as slack inside every metric.
    cards.forEach(c => { c.style.minWidth = (Number(c.dataset.baseW) || 0) + 'px'; });
  });
}

function renderDeviceMonitor(d) {
  renderSpecCard(d);
  const cpu = d.cpu || {}, mem = d.memory || {}, disk = d.disk || {}, gpu = d.gpu || {};
  const tempPct = t => Math.min(100, Math.max(0, Number(t) || 0));
  const cpuItems = getDevMetrics('cpu').map(() => ({ name: 'CPU', val: `${(cpu.usage ?? 0).toFixed(0)}%`, pct: cpu.usage ?? 0, w: PCT_PROBE }));
  paintDevGroup('cpu', 'CPU', cpuItems);

  const memItems = getDevMetrics('memory').map(m => {
    if (m === 'used') return { name: ML('用量'), val: `${(mem.used_gb ?? 0).toFixed(1)} GB`, pct: mem.usage ?? 0, w: GB_PROBE };
    return { name: ML('内存'), val: `${(mem.usage ?? 0).toFixed(0)}%`, pct: mem.usage ?? 0, w: PCT_PROBE };
  });
  paintDevGroup('memory', ML('内存'), memItems);

  const dSel = String(disk.drive || devCfg.diskDrive || 'disk2');
  const dIdx = /^disk(\d+)$/i.exec(dSel)?.[1] ?? '';
  const dLabel = dIdx !== ''
    ? ML('磁盘') + dIdx
    : (String(disk.letters || '').split(',').filter(Boolean)[0] || ML('硬盘'));
  const diskOpts = getDevMetrics('disk');
  const diskItems = [];
  if (diskOpts.includes('active')) {
    diskItems.push({ name: dLabel, val: `${(disk.active ?? 0).toFixed(0)}%`, pct: disk.active ?? 0, w: PCT_PROBE });
  }
  if (diskOpts.includes('rw')) {
    diskItems.push({ name: ML('读'), val: formatDiskSpeed(disk.read_mbps ?? 0), w: SPEED_PROBE, gold: true });
    diskItems.push({ name: ML('写'), val: formatDiskSpeed(disk.write_mbps ?? 0), w: SPEED_PROBE, gold: true });
  }
  paintDevGroup('disk', dLabel, diskItems);

  if (!gpu.ok && !gpu.name) {
    paintDevGroup('gpu', 'GPU', [{ name: 'GPU', val: ML('未检测到'), pct: 0 }]);
    layoutDevStrip();
    return;
  }
  const gpuItems = getDevMetrics('gpu').map(m => {
    if (m === 'vram') {
      const used = Number(gpu.vram_used_gb) || 0, total = Number(gpu.vram_total_gb) || 0;
      const pct = total ? (used / total * 100) : 0;
      return { name: ML('显存'), val: `${fmtGb(used)}/${fmtGb(total)} GB`, pct, w: fracGbProbe(total) };
    }
    if (m === 'totalmem') {
      const vUsed = Number(gpu.vram_used_gb) || 0, vTotal = Number(gpu.vram_total_gb) || 0;
      const mUsed = Number(mem.used_gb) || 0, mTotal = Number(mem.total_gb) || 0;
      const used = vUsed + mUsed, total = vTotal + mTotal;
      const pct = total ? (used / total * 100) : 0;
      return { name: ML('综合内存'), val: `${fmtGb(used)}/${fmtGb(total)} GB`, pct, w: fracGbProbe(total), title: ML('显存+内存合计') };
    }
    if (m === 'temp') {
      const t = Number(gpu.temp_c ?? 0);
      return { name: ML('温度'), val: t > 0 ? `${t.toFixed(0)}°C` : '—', pct: tempPct(t), w: TEMP_PROBE };
    }
    if (m === 'cuda') {
      const cu = Number(gpu.cuda_usage ?? 0) || 0;
      return { name: 'CUDA', val: `${cu.toFixed(0)}%`, pct: cu, w: PCT_PROBE, title: 'CUDA' };
    }
    return { name: 'GPU', val: `${(gpu.usage ?? 0).toFixed(0)}%`, pct: gpu.usage ?? 0, w: PCT_PROBE };
  });
  paintDevGroup('gpu', 'GPU', gpuItems);
  layoutDevStrip();
}

let _sysData = null;
async function refreshDeviceMonitor(force = false) {
  try {
    const d = await apiJson('/api/sys/monitor?disk=' + encodeURIComponent(devCfg.diskDrive || 'disk2'));
    _sysData = d;
    renderDeviceMonitor(d);
  } catch (e) {
    if (force) console.warn('device monitor:', e);
  }
}

function startDeviceMonitor() {
  refreshDeviceMonitor();
  if (devTimer) clearInterval(devTimer);
  devTimer = setInterval(() => refreshDeviceMonitor(), 1600);
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => layoutDevStrip());
    document.querySelectorAll('.dev-strip').forEach(strip => ro.observe(strip));
  }
}

/* ================= ANSI TRUECOLOR HUD RENDERER ================= */
const ANSI_16 = [
  '#1e293b', '#ef4444', '#22c55e', '#eab308', '#3b82f6', '#a855f7', '#06b6d4', '#e2e8f0',
  '#64748b', '#f87171', '#4ade80', '#facc15', '#60a5fa', '#c084fc', '#22d3ee', '#ffffff'
];

function ansi256ToCss(n) {
  if (n < 16) return ANSI_16[n] || '#e2e8f0';
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return `rgb(${v},${v},${v})`;
  }
  const idx = n - 16;
  const r = Math.floor(idx / 36), g = Math.floor((idx % 36) / 6), b = idx % 6;
  const cv = x => (x === 0 ? 0 : 55 + x * 40);
  return `rgb(${cv(r)},${cv(g)},${cv(b)})`;
}

function ansiToHtml(raw) {
  const s = String(raw ?? '').replace(/\x1b\[[0-9;?]*[A-Za-ln-z]/g, '');
  const re = /\x1b\[([0-9;]*)m/g;
  let out = '';
  let last = 0;
  let fg = '', bg = '', bold = false, dim = false;
  function emitSpan(text) {
    if (!text) return;
    const escaped = esc(text);
    const styles = [];
    if (fg) styles.push(`color:${fg}`);
    if (bg) styles.push(`background:${bg}`);
    if (bold) styles.push('font-weight:700');
    if (dim) styles.push('opacity:0.72');
    out += styles.length ? `<span style="${styles.join(';')}">${escaped}</span>` : escaped;
  }
  let m;
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) emitSpan(s.slice(last, m.index));
    last = re.lastIndex;
    const parts = (m[1] === '' ? ['0'] : m[1].split(';')).map(x => parseInt(x || '0', 10));
    for (let i = 0; i < parts.length; i++) {
      const c = parts[i];
      if (c === 0) { fg = ''; bg = ''; bold = false; dim = false; }
      else if (c === 1) bold = true;
      else if (c === 2) dim = true;
      else if (c === 22) { bold = false; dim = false; }
      else if (c === 39) fg = '';
      else if (c === 49) bg = '';
      else if (c >= 30 && c <= 37) fg = ANSI_16[c - 30];
      else if (c >= 90 && c <= 97) fg = ANSI_16[c - 90 + 8];
      else if (c >= 40 && c <= 47) bg = ANSI_16[c - 40];
      else if (c >= 100 && c <= 107) bg = ANSI_16[c - 100 + 8];
      else if (c === 38 && parts[i + 1] === 2 && i + 4 < parts.length) {
        fg = `rgb(${parts[i + 2]},${parts[i + 3]},${parts[i + 4]})`; i += 4;
      } else if (c === 48 && parts[i + 1] === 2 && i + 4 < parts.length) {
        bg = `rgb(${parts[i + 2]},${parts[i + 3]},${parts[i + 4]})`; i += 4;
      } else if (c === 38 && parts[i + 1] === 5 && i + 2 < parts.length) {
        fg = ansi256ToCss(parts[i + 2]); i += 2;
      } else if (c === 48 && parts[i + 1] === 5 && i + 2 < parts.length) {
        bg = ansi256ToCss(parts[i + 2]); i += 2;
      }
    }
  }
  if (last < s.length) emitSpan(s.slice(last));
  return out;
}

let userCollapsedLog = false;
let gwHudText = '', gwHudStatusText = '';
// 普通日志行（含 tela 的 "step N/M"、"encode"/"decode" 进度）单独累积：
// tela 的进度走 stdout 普通行而不是 HUD 色块，只靠 gwHudText 会永远卡在"等待进度"。
let gwPlainLog = '', gwProgressText = '';

// 日志自动滚屏：默认跟随最新；用户上翻查看旧日志时暂停，滚回底部自动恢复。
function gwLogAutoScroll(log) {
  if (!log) return;
  if (log.dataset.follow !== '0') log.scrollTop = log.scrollHeight;
}
function gwLogOnScroll(log) {
  if (!log) return;
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 32;
  log.dataset.follow = nearBottom ? '1' : '0';
}

const HUD_STAGE_CN = {
  loading: '加载中', decode: '解码', encode: '文本编码', vae: '解码',
  cond: '条件编码', sampling: '采样', gen: '生成'
};
// tela 0.5.19 阶段按 stdout 顺序推进：loading → encode(文本编码) → step(采样) → decode → done。
// 只认引擎阶段行 / HUD 状态头，取最后出现的阶段；避免把 [tela:perf] 统计里的
// "encode_prompt" 或汇总行里的 "render/decode 35.4 s" 误判成当前阶段。
const TELA_STAGE_CN = {
  loading: '加载模型', model: '加载模型', checkpoint: '加载模型',
  cond: '条件编码', encode: '文本编码',
  step: '采样', sampling: '采样', sample: '采样',
  decode: '解码', vae: '解码',
  audio: '音频生成', upscale: '超分放大',
  done: '封装输出', saved: '封装输出', save: '封装输出'
};
function stDetectStage(raw) {
  let stage = '';
  for (const line of String(raw || '').split('\n')) {
    const s = line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim()
      .replace(/^\[\d\d:\d\d:\d\d\]\s*/, '') // 去掉日志时间戳
      .replace(/^\[Tela\]\s*/, '')      // 去掉引擎行前缀
      .replace(/^[░▒▓█▪▫\s]+/, '');      // 去掉进度块图形
    // 中文阶段里程碑（[Tela] 开始文本编码 / 文本编码完成 / 开始解码 / 解码完成）
    if (/^开始文本编码|^文本编码完成|^开始编码|^编码完成/.test(s)) { stage = '文本编码'; continue; }
    if (/^开始解码/.test(s)) { stage = '解码'; continue; }
    if (/^解码完成/.test(s)) { stage = '封装输出'; continue; }
    if (/^loading\b/i.test(s)) { stage = '加载模型'; continue; }
    if (/^step\s+\d+\s*\/\s*\d+/i.test(s) || /^采样\s+\d+\s*\/\s*\d+\s*步/.test(s)) { stage = '采样'; continue; }
    if (/^done\s+\d+\s*\/\s*\d+/i.test(s) || /^采样完成\s+\d+\s*\/\s*\d+\s*步/.test(s)) { stage = '封装输出'; continue; }
    const m = /^([A-Za-z]+)\b/.exec(s);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (Object.prototype.hasOwnProperty.call(TELA_STAGE_CN, key)) stage = TELA_STAGE_CN[key];
  }
  return stage;
}

function stHudPlainText() {
  const rows = (gwHudText ? gwHudText.split('\n') : []).filter(ln => !ln.includes('▀'));
  return [rows.join('\n'), gwHudStatusText, gwPlainLog, gwProgressText].join('\n').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
}

/* Extract engine fields from the status text and lay them out in the task panel. */
function stParseHudInfo() {
  const raw = stHudPlainText();
  const out = { stage: '', dev: '', prec: '', mp: '', frames: '', arch: '', vram: '', res: '', resBlock: '', ring: '', tops: '', compute: '', step: '', speed: '', phaseTime: '', file: '' };
  const na = x => (!x || /^-+$/.test(String(x).trim())) ? '—' : String(x).trim();
  let m;
  const head = /^\s*([A-Za-z]+)/.exec(gwHudStatusText);
  if (head) out.stage = HUD_STAGE_CN[head[1].toLowerCase()] || '';
  if ((m = /\b((?:RTX|GTX|Arc|Radeon|NVIDIA)[^|\n·]{0,28}?)(?=\s*(?:\||·|$))/i.exec(raw))) out.dev = m[1].trim().replace(/\s*\([^)]*\)\s*$/, '').trim();
  if ((m = /\b(sm[_ ]?\d+)\b/i.exec(raw))) out.arch = m[1].replace(/\s+/g, '_').toLowerCase();
  if ((m = /\b(W4A8|NVFP4|BF16|INT8|INT4|FP16|fp4)\b/i.exec(raw))) out.prec = m[1].toUpperCase();
  else if ((m = /DIT\s+(\S+)/i.exec(raw))) out.prec = m[1];
  if ((m = /(\d+(?:\.\d+)?)\s*MP\b/i.exec(raw))) out.mp = m[1] + ' MP';
  if ((m = /\b(\d+)\s*f\b/i.exec(raw))) out.frames = m[1] + 'f';
  if ((m = /vram\s*([\d.]+\s*\/\s*[\d.]+\s*GB)/i.exec(raw))) out.vram = m[1].trim();
  if ((m = /(\d+)\s*\/\s*(\d+)\s*res\b/i.exec(raw))) { out.res = `${m[1]}/${m[2]}`; out.resBlock = `${m[1]}/${m[2]}`; }
  if ((m = /ring\s+([\d.]+\s*GB\/s|active|inactive)/i.exec(raw))) out.ring = m[1].trim();
  if ((m = /([\d.]+\s*TOPS)/i.exec(raw))) out.tops = m[1].trim();
  if ((m = /compute\s+([A-Za-z0-9_.+-]+)/i.exec(raw))) out.compute = m[1];
  // tela 原生收尾行的三段耗时：enc / dit / dec 用中文标签、原文数值呈现。
  const tmEnc = /(?:enc(?:ode)?)\s+([\d.]*|-+)\s*s\b/i.exec(raw);
  const tmDit = /dit\s+([\d.]*|-+)\s*s\b/i.exec(raw);
  const tmDec = /(?:dec(?:ode)?)\s+([\d.]*|-+)\s*(?:s\b|\))/i.exec(raw);
  if (tmEnc || tmDit || tmDec) {
    out.phaseTime = `编码 ${na(tmEnc?.[1])}s · dit ${na(tmDit?.[1])}s · 解码 ${na(tmDec?.[1])}`;
  }
  // 取最新的 step N/M（step 行，不是 done 汇总），供进度模拟器与步数显示。
  const stepLines = raw.split('\n').filter(l => /\bstep\s+\d+\s*\/\s*\d+/i.test(l));
  const lastStep = stepLines.length ? stepLines[stepLines.length - 1] : '';
  if ((m = /\bstep\s+(\d+)\s*\/\s*(\d+)/i.exec(lastStep))) out.step = `${m[1]}/${m[2]}`;
  // 速度口径（从第一步起算）：tela 收尾行给 "60.2 s/step" 时它是权威；运行中则用
  // step 行之间的累计秒差（见 gwSimAvgStepSec）算真实单步均速。绝不拿 step 行的
  // 累计秒（如 "108.2 s / ~139 s" 里的 108.2）当速度——那是到当前步的总耗时。
  if ((m = /([\d.]+)\s*s\s*\/\s*step/i.exec(raw))) out.speed = `${m[1]} 秒/步`;
  else {
    const avg = (typeof gwSimAvgStepSec === 'function') ? gwSimAvgStepSec() : 0;
    if (avg > 0) out.speed = `${avg.toFixed(1)} 秒/步`;
  }
  // 日志正则兜底（灰度/旧后端）：仅在后端尚未给出权威 out_name 时才用它。
  // 注意这里常抓到输入素材名（xxxx.png），故一旦有权威名必须被 stApplyHudInfo 覆盖。
  if ((m = /([A-Za-z0-9_\-]+\.(?:png|jpe?g|webp|mp4|wav))\b/i.exec(raw))) out.file = m[1];
  return out;
}

/* HUD carries block/step counters. The single rainbow bar serves every stage:
   estimated progress fills it, unknown progress leaves a scrolling rainbow loop. */
/* 任务信息卡行距自适应：三列网格里可见字段越多，行距越紧，避免撑出滚动条把用时挤到下一页。
   字段少（<=6，两行以内）保持宽松；超过 6 个（三行及以上）切 dense。 */
function stGwAutoTight() {
  const grid = document.getElementById('gwHudGrid');
  const bd = grid?.closest('.gw-info-bd');
  if (!grid || !bd) return;
  const visible = [...grid.children].filter(el => {
    if (el.style.display === 'none') return false;
    const row = el.closest('.st-ikv');
    return !row || row.style.display !== 'none';
  }).length;
  bd.classList.toggle('dense', visible > 6);
}

function stSetGwBar(pct) {
  const track = document.querySelector('#gwInfoRunning .st-ibar');
  const bar = document.getElementById('gwBar');
  if (!bar) return;
  if (pct == null) {
    track?.classList.add('indeterminate');
    bar.style.width = '';
  } else {
    track?.classList.remove('indeterminate');
    bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
  }
}

/* ===== 采样进度模拟器 =====
   tela 的 "step N/M" 在每个步「开始」时打印一次，N/M 直接当进度会在最后一步
   刚开始就跳到 100%（真实最后一步 + decode 还要跑几十秒）。
   实测数据：step 行自带累计秒与预计总秒（"108.2 s / ~139 s"），相邻 step 的
   累计秒差就是真实单步耗时。策略：
   1) 引擎实际进度优先：用 elapsed/eta 作为采样阶段的真实完成度参考；
   2) 步内平滑：已完成步=N-1（step N 刚起步），当前步按实测步均速用 rAF 平滑逼近，
      但永远停在"本步将完成"的位置之前，直到下一步行到达才真正推进；
   3) 逐级减速：接近 100% 时曲线变缓（80%/90%/95% 分段降速），避免视觉突跳；
   4) 采样封顶 94%（不宣布完成），decode 阶段推到 97%，任务真正结束才 100%；
   5) 多段：每段独立维护步序/步耗时，段切换时重置。
   速度口径：只统计从第 1 步起的步间耗时（stepStarts 相邻差），不含加载/编码时间。 */
const gwSim = {
  total: 0, step: 0,            // 当前段总步数 / 最新 step N（N 起步）
  stepAt: [],                   // 每步开始的 performance.now()，索引 = N-1
  elapsed: [],                  // 每步行的引擎累计秒，索引 = N-1
  eta: 0,                       // 引擎预计总秒
  segIdx: 0, segCount: 1,       // 当前段 / 总段数
  base: 0,                      // 已完成段累计的进度份额（0..94 之前）
  shown: 0,                     // 当前显示的百分比（单调不回退）
  phase: 'idle',                // idle|sampling|post|done  (post = 编码/解码/封装)
  raf: 0, lastTick: 0,
  postAt: 0, postFrom: 0, postEstSec: 0,  // B39: 后期阶段进度依据（进入时刻/起点/预估时长）
  finRaf: 0,                    // 完成时快速涨满动画的 rAF
};
function gwSimReset() {
  if (gwSim.raf) { cancelAnimationFrame(gwSim.raf); gwSim.raf = 0; }
  if (gwSim.finRaf) { cancelAnimationFrame(gwSim.finRaf); gwSim.finRaf = 0; }
  Object.assign(gwSim, { total: 0, step: 0, stepAt: [], elapsed: [], eta: 0,
    segIdx: 0, segCount: 1, base: 0, shown: 0, phase: 'idle', raf: 0, lastTick: 0,
    postAt: 0, postFrom: 0, postEstSec: 0, finRaf: 0 });
}
// 从已完成步的"步间耗时"算均速（秒/步），严格从第 1 步开始算，不含加载/编码。
// 需要至少 2 个 step 锚点：step1→step2 的差即第 1 步真实耗时。引擎最终给 X s/step 以引擎为准。
function gwSimAvgStepSec() {
  const e = gwSim.elapsed;
  if (e.length < 2) return 0;
  let sum = 0, n = 0;
  for (let i = 1; i < e.length; i++) { const d = e[i] - e[i - 1]; if (d > 0) { sum += d; n++; } }
  return n ? sum / n : 0;
}
// 采样阶段真实完成度（0..1）：优先引擎 elapsed/eta；否则用已完成步数比例。
function gwSimEngineRatio() {
  const avg = gwSimAvgStepSec(), e = gwSim.elapsed;
  const done = Math.max(0, gwSim.step - 1);       // step N 刚起步 → 已完成 N-1 步
  const byStep = gwSim.total > 0 ? done / gwSim.total : 0;
  if (!e.length || !gwSim.eta || gwSim.eta <= 0) return byStep;
  const elapsedNow = e[e.length - 1] + (gwSim.phase === 'sampling' && gwSim.lastTick
    ? (performance.now() - gwSim.lastTick) / 1000 * 0 : 0);
  const byEngine = elapsedNow / gwSim.eta;
  // 引擎 ETA 在早期波动大（195→139），取与步数比例的较大者，避免倒退。
  return Math.max(byStep, Math.min(1, byEngine));
}
// 步内当前已用秒 ÷ 预计单步秒 → 本步完成度（0..1，不含本步之前）。
function gwSimInStep(now) {
  if (!gwSim.total || gwSim.step < 1) return 0;
  const pred = gwSimAvgStepSec();
  const started = gwSim.stepAt[gwSim.step - 1] || now;
  if (!pred) return 0.45;                          // 首步尚无实测：给中性占位，避免跳变
  return Math.max(0, Math.min(1, (now - started) / 1000 / pred));
}
// 分段减速曲线：把线性进度 t 映射到更保守的显示值，越接近满分增长越慢。
function gwSimEase(t) {
  t = Math.max(0, Math.min(1, t));
  if (t <= 0.8) return t;                          // 0–80% 线性
  if (t <= 0.9) return 0.8 + (t - 0.8) * 0.6;      // 80–90% 速度 60%
  if (t <= 0.95) return 0.86 + (t - 0.9) * 0.5;    // 90–95% 速度 50%
  return 0.885 + (t - 0.95) * 0.3;                 // 95–100% 速度 30%
}
// B39: 编码/解码/封装阶段没有逐帧百分比（tela 的色块行只在首尾出现），改用「时间缓动」：
// 依据 = 进入 post 阶段时刻 + 预估时长（按采样实测步速推算，见 gwSimOnDecode），
// 让百分比缓慢逼近 96% 软上限（渐近、不宣布完成），完成时再由动画快速涨满 100%。
// 这样既不会瞬间跳 97% 卡死，也让进度增长有可解释的速度依据。
function gwSimPostPct(now) {
  const cap = 96;
  if (!gwSim.postEstSec || gwSim.postEstSec <= 0) return Math.max(gwSim.shown, cap - 1);
  const elapsed = Math.max(0, (now - gwSim.postAt) / 1000);
  const ratio = Math.max(0, Math.min(1, elapsed / gwSim.postEstSec));
  // 缓出曲线：前期快、后期慢，永远逼近但不到 cap。
  const eased = 1 - Math.pow(1 - ratio, 2.2);
  return Math.max(gwSim.shown, gwSim.postFrom + (cap - gwSim.postFrom) * eased);
}
function gwSimComputePct(now) {
  if (gwSim.phase === 'done') return 100;
  if (gwSim.phase === 'post') return gwSimPostPct(now);
  if (gwSim.phase !== 'sampling' || !gwSim.total) return null;
  const done = Math.max(0, gwSim.step - 1);
  const inStep = gwSimInStep(now);
  // 线性完成度 = (已完成步 + 本步平滑份额) / 总步数，本步只占一步份额且逼近不到 1。
  const linear = (done + Math.min(0.97, inStep)) / gwSim.total;
  const eased = gwSimEase(linear);
  return gwSim.base + eased * 94;                  // 采样封顶 94，不宣布完成
}
function gwSimTick() {
  gwSim.raf = 0;
  if (gwSim.phase === 'idle' || gwSim.phase === 'done') return;
  const now = performance.now();
  const pct = gwSimComputePct(now);
  if (pct != null && pct > gwSim.shown) {
    gwSim.shown = Math.min(pct, gwSim.phase === 'post' ? 96 : 94);
    stSetGwBar(gwSim.shown);
    const pe = document.getElementById('gwPct'); if (pe) pe.textContent = Math.round(gwSim.shown) + '%';
  }
  gwSim.lastTick = now;
  if (gwSim.phase === 'sampling' || gwSim.phase === 'post') gwSim.raf = requestAnimationFrame(gwSimTick);
}
function gwSimEnsureTick() { if (!gwSim.raf) gwSim.raf = requestAnimationFrame(gwSimTick); }
// 收到一条 step 里程碑：step N/M ... 累计s / ~预计s
function gwSimOnStep(n, total, elapsedSec, etaSec, now) {
  if (!(n >= 1 && total >= 1)) return;
  // 段切换：step 号回退（新段从 1 重新开始）且上一段已有进度 → 结算上一段
  if (n < gwSim.step && gwSim.base < 94) {
    gwSim.base += 94 / gwSim.segCount * (gwSim.step - 1) / Math.max(1, gwSim.total);
    gwSim.step = 0; gwSim.stepAt = []; gwSim.elapsed = []; gwSim.eta = 0;
  }
  gwSim.total = total;
  if (etaSec > 0) gwSim.eta = etaSec;
  if (n > gwSim.step) {
    gwSim.step = n;
    gwSim.stepAt[n - 1] = now;
    gwSim.elapsed[n - 1] = elapsedSec > 0 ? elapsedSec : (gwSim.elapsed[n - 2] || 0);
  }
  if (gwSim.phase === 'idle') gwSim.phase = 'sampling';
  gwSimEnsureTick();
}
// B39: 进入编码/解码/封装阶段。记录起点与预估时长作为进度增长依据。
// 预估时长依据：采样阶段引擎给出的预计总秒 eta（step 行的 ~Xs），后期 enc+dec 经验约占 8%~12%，
// 取 10% 并夹到 [8,120] 秒；无 eta 时用已累积采样秒的 12%。仅用于驱动缓动速度，不影响出片。
function gwSimOnDecode() {
  if (gwSim.phase === 'post' || gwSim.phase === 'done') return;
  gwSim.phase = 'post';
  gwSim.postAt = performance.now();
  gwSim.postFrom = gwSim.shown;
  const sampledSec = gwSim.eta > 0 ? gwSim.eta
    : (gwSim.elapsed.length ? gwSim.elapsed[gwSim.elapsed.length - 1] : 0);
  gwSim.postEstSec = sampledSec > 0 ? Math.max(8, Math.min(120, sampledSec * 0.10)) : 0;
  if (gwSim.postEstSec > 0) {
    const pe = document.getElementById('gwPct');
    // 依据提示写进阶段文案，让用户知道进度速度是估算的（不假装精确）。
    const ph = document.getElementById('gwPhase');
    if (ph && !ph.dataset.postHint) {
      ph.dataset.postHint = '1';
      ph.title = `编码阶段按已用时间估算进度：预计约 ${Math.round(gwSim.postEstSec)} 秒（依据采样阶段预计总时长 ${Math.round(sampledSec)} 秒的约 10%）；实际完成以任务结束为准。`;
    }
    if (pe) pe.title = ph?.title || '';
  }
  gwSimEnsureTick();
}
// B39: 任务真正完成时用短动画快速涨满 100%，不再瞬间跳到头。
function gwSimOnDone() {
  if (gwSim.finRaf) cancelAnimationFrame(gwSim.finRaf);
  if (gwSim.raf) { cancelAnimationFrame(gwSim.raf); gwSim.raf = 0; }
  const from = gwSim.shown;
  const start = performance.now();
  const DUR = 480;  // 不到半秒涨满，既"快速"又有可见过程
  gwSim.phase = 'done';
  const pe = document.getElementById('gwPct');
  const step = (now) => {
    const t = Math.max(0, Math.min(1, (now - start) / DUR));
    const eased = 1 - Math.pow(1 - t, 3);
    gwSim.shown = from + (100 - from) * eased;
    stSetGwBar(gwSim.shown);
    if (pe) pe.textContent = Math.round(gwSim.shown) + '%';
    if (t < 1) gwSim.finRaf = requestAnimationFrame(step);
    else { gwSim.shown = 100; stSetGwBar(100); if (pe) pe.textContent = '100%'; gwSim.finRaf = 0; }
  };
  gwSim.finRaf = requestAnimationFrame(step);
}
function stApplyHudProgress() {
  // 任务已确认完成后，SSE 还会推来收尾日志行（退出码/✅任务完成/完整日志/RESULT SUMMARY）。
  // 这些行绝不能回写进度——否则会把已写好的 100% 与「生成完毕」重新覆盖成 97%/等待生成，
  // 出现「日志已完成、进度条却还停在 97%」的假运行中。终态由 /api/task 完成分支一次性写入并保持。
  if (gwSim.phase === 'done') return;
  const plain = stHudPlainText();
  // Before the engine emits anything, leave the bar as an empty container.
  if (!gwHudText.trim() && !gwHudStatusText.trim() && !gwPlainLog.trim() && !gwProgressText.trim()) return;
  const info = stParseHudInfo();
  // tela HUD 在加载阶段逐块输出 `N/50 blocks`（50 个 DiT 权重块），自带行内进度条与预估秒数。
  // 先单独提取，让加载阶段由块计数驱动进度条与阶段名，不被 HUD 里的 encode 空行抢成「编码中」。
  let loadBlocks = null;
  for (const m of plain.matchAll(/(\d+)\s*\/\s*(\d+)\s*blocks?/gi)) {
    const done = Number(m[1]), total = Number(m[2]);
    if (total > 0 && done <= total && (!loadBlocks || done > loadBlocks.done)) loadBlocks = { done, total };
  }
  // tela 的 step N/M 经后端择优后落为 "[Tela] 采样 N/M 步 · 累计 X s · 预计 ~Y s"；
  // 兼容旧格式 "[Tela] step N/M … 108.2 s / ~139 s"。取最新一条 step 行喂给模拟器。
  let best = null, unit = '步';
  const stepLines = plain.split('\n').filter(l =>
    /\bstep\s+\d+\s*\/\s*\d+/i.test(l) || /采样(?:\s+完成)?\s+\d+\s*\/\s*\d+\s*步/.test(l));
  const lastStepLine = stepLines.length ? stepLines[stepLines.length - 1] : '';
  let sm = /\bstep\s+(\d+)\s*\/\s*(\d+)/i.exec(lastStepLine)
    || /采样(?:\s+完成)?\s+(\d+)\s*\/\s*(\d+)\s*步/.exec(lastStepLine);
  if (sm) {
    const done = Number(sm[1]);
    const total = Number(sm[2]);
    // 累计秒 / ~预计秒：兼容 "108.2 s / ~139 s"、"累计 X s · 预计 ~Y s" 与老格式 "47.5 s"。
    const et = /([\d.]+)\s*s\s*\/\s*~([\d.]+)\s*s/i.exec(lastStepLine)
      || /累计\s+([\d.]+)\s*s(?:\s*·\s*预计\s*~([\d.]+)\s*s)?/i.exec(lastStepLine);
    const elapsedSec = et ? Number(et[1]) : 0;
    const etaSec = et?.[2] ? Number(et[2]) : 0;
    if (total > 0) {
      best = { done, total };
      gwSimOnStep(done, total, elapsedSec, etaSec, performance.now());
    }
  }
  if (!best && loadBlocks) best = { ...loadBlocks, unit: '块' };
  // 进入解码/封装阶段后由模拟器接管推进，不再显示采样百分比。
  // B38：只认引擎真正打印的 [Tela] decode 阶段行，不能用 /\bdecode\b/ 扫累积日志——
  // 命令行里的 --decode off（两阶段 latent 兜底）/ --quant vae-video-dec 等都会命中，
  // 导致任务刚进编码阶段就被误判成 decode、主条瞬间跳 97%、三段小条跟着跑满。
  // 加载块计数尚在且模拟器未启动时，同样不让 decode 抢先推进。
  const decodeStart = !(gwSim.phase === 'idle' && loadBlocks)
    && /^\s*(?:\[\d\d:\d\d:\d\d\]\s*)?\[Tela\]\s+(?:decode\s+[█▓▒░·]|开始解码)/im.test(plain);
  if (decodeStart) gwSimOnDecode();
  // 当前阶段：按引擎真实阶段行推进（加载模型→编码→采样→解码→封装输出）。
  // 先取 HUD status 头，再取顺序解析结果，最后才退回旧的关键词猜测；取最后出现的阶段。
  let stageName = stDetectStage(plain) || info.stage;
  // blocks 计数（如 50/50）只属于加载模型阶段，且此时还没有 step 行；强制归位，
  // 免得它被日志里残留的 step 关键词误判成采样而写出"采样完成"。
  if (best && best.unit === '块') stageName = '加载模型';
  if (!stageName) {
    // B38：阶段行必须带 [Tela] 前缀，避免命令行里的 --decode off / vae-video-dec 误判阶段。
    if (/^\s*(?:\[\d\d:\d\d:\d\d\]\s*)?\[Tela\]\s+(?:decode|开始解码)/mi.test(plain)) stageName = '解码';
    else if (/^\s*(?:\[\d\d:\d\d:\d\d\]\s*)?\[Tela\]\s+(?:encode|开始文本编码|开始编码)/mi.test(plain)) stageName = '文本编码';
    else if (/\bsampl/i.test(plain)) stageName = '采样';
    else if (/\bload/i.test(plain)) stageName = '加载模型';
  }
  const stage = document.getElementById('gwStage');
  if (stage && stageName) {
    stage.textContent = (best && best.unit === '块')
      ? `${stageName} ${best.done}/${best.total} 块` : stageName;
  }
  const phase = document.getElementById('gwPhase');
  if (phase && stageName) phase.textContent = stageName + '中';

  // HUD fields are optional in tela 0.5.19 (many arrive as plain stdout instead of
  // color-block status). Only overwrite a field when the HUD actually carries a
  // value, so the authoritative values injected from /api/preview-cmd stay visible.
  const set = (id, val, hideWhenEmpty) => {
    const el = document.getElementById(id);
    if (!el) return;
    const text = val == null ? '' : String(val).trim();
    const row = el.closest('.st-ikv');
    if (text) { el.textContent = val; el.style.display = ''; if (row) row.style.display = ''; }
    else if (hideWhenEmpty) { el.textContent = ''; if (row) row.style.display = 'none'; }
  };
  // 设备与精度不在任务信息卡显示，完整模型和完整设备信息记在运行日志头。
  // 分辨率不取日志里的「X MP」：最终宽×高由 preview(eff.size) 与后端 run_meta(out_size) 权威给出，
  // 这里若再写回 MP 会把已显示的最终分辨率覆盖掉。
  // 分段字段由 run_meta（真实编排段数）权威填充，HUD 的 "N/M res" 不再覆盖它。
  // run_meta 未到时，preview 已预测多段也要守住（否则 HUD 的 "1/1 res" 会把预演段数刷掉）。
  const _rm = window.__jvGwRunMeta || {};
  const _hasMetaSeg = Object.prototype.hasOwnProperty.call(_rm, 'segments');
  const _pe = window.__jvGwEffective || {};
  const _multi = (_hasMetaSeg && Number(_rm.segments) >= 2)
    || (!_hasMetaSeg && _pe.use_window && Number(_pe.actual_windows) >= 2);
  if (!_multi) set('gwRes', info.res);
  // 文件名独占一行，按任务类型加 emoji，不再写 ↓ 下箭头。
  // 优先显示后端 run_meta.out_name（真正的成品文件名）；日志正则抓到的 info.file
  // 常是输入素材（xxxx.png），只作为无权威名时的兜底。
  const fileIcon = gwTaskKindIsImage() ? '🖼️ ' : '🎬 ';
  const authoritativeFile = window.__jvGwOutName || '';
  set('gwFile', authoritativeFile ? fileIcon + authoritativeFile : (info.file ? fileIcon + info.file : ''));
  // 速度只显示真实秒/步；无数据就收起该行，绝不拿进度 N/M 冒充速度。
  set('gwSpeed', info.speed, true);
  // 采样步数 = 每段步数，恒为权威值，不被 HUD 分母覆盖。
  // 分段模式下 tela 的 step N/M 分母 M 是「每段步数×段数」的全片采样次数（如 4 步×3 段=12），
  // 不是「采样步数」；拿它覆盖会把 4 步错写成 12 步。全片次数改由分段字段单独表述。
  // 仅单段直出时用 HUD 分母纠正 preview 推断（如 auto 推 4、引擎实跑 6）。
  const stepMM = /(\d+)\s*\/\s*(\d+)/.exec(info.step || '');
  if (stepMM && Number(stepMM[2]) > 0 && !_multi) {
    const stepsEl = document.getElementById('gwSteps');
    if (stepsEl) stepsEl.textContent = `${stepMM[2]} 步`;
  }
  stGwAutoTight();

  // 进度条由模拟器驱动（平滑、逐级减速、采样封顶 94%），不再用 step N/M 直接跳。
  // 模拟器尚未拿到 step 时保持滚动彩虹；块计数阶段沿用旧的 N/M 直接显示。
  if (gwSim.phase === 'sampling' || gwSim.phase === 'post') {
    gwSimEnsureTick();
    stSetGwBar(gwSim.shown);
    const pctEl = document.getElementById('gwPct'); if (pctEl) pctEl.textContent = Math.round(gwSim.shown) + '%';
    // 视频片段/分段条用平滑后的百分比反推比例，运行中一律非终态：
    // step 跑满只代表采样完成，真正的"生成完毕"要等后端确认任务结束后才写。
    // 解码阶段日志可能已无 step 行（best=null），用模拟器记录的 total 兜底，
    // 否则 best.total 抛 TypeError 会中断本次进度同步、留下卡住的中间态。
    const segTotal = best?.total || gwSim.total || 1;
    // B39: 进入 post（编码/解码/封装）后强制用"解码"阶段名驱动分段条，使其冻结显示等待，
    // 不再随主条百分比一起跑满；采样阶段仍用引擎解析出的真实 stageName。
    const barStage = gwSim.phase === 'post' ? '解码' : stageName;
    stUpdateGwShotProgress(gwSim.shown / 100 * segTotal, segTotal, false, barStage);
    return;
  }
  if (!best) {
    // No estimate yet: leave a full scrolling rainbow; percentage stays at 0%.
    stSetGwBar(null);
    const pctEl = document.getElementById('gwPct'); if (pctEl) pctEl.textContent = '0%';
    return;
  }
  // 块计数（加载模型）阶段：N/M 直接显示即可，与采样平滑逻辑无关。
  const pct = Math.round(best.done / best.total * 100);
  stSetGwBar(pct);
  const pctEl = document.getElementById('gwPct'); if (pctEl) pctEl.textContent = pct + '%';
  stUpdateGwShotProgress(best.done, best.total, false, stageName);
}

/* 人物替换与动作迁移共用 Viggle Remake 底座，任务标识必须按玩法页区分，
   不能因为 swap_engine='viggle_swap' 就把动作迁移显示成「人物替换」，
   也不能因为几何来源按参考图对齐就把人物替换显示成「动作迁移」。
   以提交时的任务快照 pane 为准，避免残留的 run_meta 串到新任务。 */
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
function stUpQueueApply(st) {
  const q = state.upscale.tasks;
  if (!q.length) return;
  const idxs = window.__upSubmitIdx;
  if (!Array.isArray(idxs) || !idxs.length) return;   // 非本次提交（如残留任务）不动队列
  const meta = st.run_meta || {};
  const isBatch = meta.kind === 'upscale_batch';
  // tela 的视频超分不返回帧级百分比，时间估算会长期停在 96% 左右。
  // 任务列表只表达「运行中 / 已完成」，不再用不可靠的数值驱动子进度条。
  let changed = false;

  if (isBatch && Array.isArray(meta.batch_results)) {
    // 逐项：batch_results[k] 对应第 k+1 个提交项。
    meta.batch_results.forEach((r, k) => {
      const t = q[idxs[k]]; if (!t) return;
      if (r.ok) {
        if (t.status !== 'done') changed = true;
        t.status = 'done'; t.progress = 100; t.outName = r.name || ''; t.outUrl = r.url || ''; t.err = '';
      } else {
        if (t.status !== 'error') changed = true;
        t.status = 'error'; t.err = r.err || '';
      }
    });
    // 当前正在处理项（batch_index 从 1 起；已完成的跳过）。
    const cur = Number(meta.batch_index) || 0;
    if (st.running && cur >= 1) {
      const t = q[idxs[cur - 1]];
      if (t && t.status === 'pending') { t.status = 'running'; changed = true; }
    }
  } else {
    // 单任务：本轮只有 1 项。运行中 → running；完成 → done（回填 last_result）。
    const t = q[idxs[0]];
    if (t) {
      if (st.running) {
        if (t.status === 'pending') { t.status = 'running'; changed = true; }
      } else if (!st.last_error && st.last_result && ['upscale', 'upscale_batch'].includes(st.last_result.kind)) {
        t.status = 'done'; t.progress = 100;
        t.outName = st.last_result.name || ''; t.outUrl = st.last_result.url || ''; changed = true;
      } else if (st.last_error) {
        t.status = 'error'; t.err = st.last_error; changed = true;
      }
    }
  }
  if (changed) { stRenderRunTasks(); stRenderUpQueue(); }

  // 底部总进度按任务数等分：每完成一个任务亮一格，运行中的格子用彩虹条表示。
  const submitCount = idxs.length;
  const finished = idxs.reduce((n, i) => n + (q[i] && (q[i].status === 'done' || q[i].status === 'error') ? 1 : 0), 0);
  stRenderTotalBar(submitCount, finished, !!st.running);
  const finish = document.getElementById('upFinishBtn');
  if (finish) finish.classList.toggle('hidden', !(submitCount > 0 && finished === submitCount));

  // 面板状态文字：只显示语义化双语标签，不再把后端 [CMD]/[ENV] 原始行塞进标题，
  // 避免 I18n.taskText 的保护令牌在界面上显示成 179 这类私有字符。
  const status = document.getElementById('upTaskStatus');
  if (status) {
    if (st.running) {
      const bi = Number(meta.batch_index) || 0;
      const bt = Number(meta.batch_total) || 0;
      status.textContent = bt > 1 && bi > 0
        ? `${I18n.t('up.taskRunning')} · ${bi}/${bt}`
        : I18n.t('up.taskRunning');
    } else {
      status.textContent = st.last_error ? I18n.t('up.taskStopped') : I18n.t('up.taskDone');
    }
  }

  // 全部完成 → 成品自动进资产库（刷新一次即可）。
  if (!st.running && !window.__upAssetsRefreshed) {
    const done = q.filter(t => t.status === 'done');
    if (done.length && typeof loadGallery === 'function') {
      window.__upAssetsRefreshed = true;
      Promise.resolve(loadGallery()).then(() => {
        if (typeof stRenderUpLib === 'function') stRenderUpLib();
        if (typeof stRefreshGalleryAndAssets === 'function') stRefreshGalleryAndAssets();
      }).catch(() => {});
    }
  }
}

function startTaskWatch(resume = false) {
  taskLogText = '';
  userCollapsedLog = false;
  // 自救关闭只针对当前任务：新任务恢复预览。
  gwPreviewOff = false;
  gwSimReset();
  _lastImgStepKey = ''; _hudLastAt = 0; _hudPending = null;
  _clearHudOutputs();
  const pvBtn = document.getElementById('gwPvToggle');
  if (pvBtn) {
    pvBtn.textContent = I18n.language === 'en' ? 'Pause preview' : '关闭预览';
    pvBtn.setAttribute('data-i18n-key', 'gwPvClose');
  }
  const term0 = document.getElementById('termBox'); if (term0) term0.textContent = '';
  renderTelaHud([]);
  renderTelaHudStatus('');
  renderTaskSamples();
  syncToggleLogBtn();
  // 超分走浮层面板，不再显示底部横幅 / 底部日志面板。
  if (!resume && task !== 'upscale') showRunningTask({ title: '正在启动任务...', progress_text: '' });

  if (sseSource) sseSource.close();
  sseSource = new EventSource('/api/logs/stream');
  sseSource.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.clear_hud) { renderTelaHud([]); renderTelaHudStatus(''); }
      if (msg.hud_lines) { renderTelaHud(msg.hud_lines); }
      if (Object.prototype.hasOwnProperty.call(msg, 'hud_status')) { renderTelaHudStatus(msg.hud_status); }
      if (msg.line) {
        const tb = document.getElementById('termBox');
        taskLogText += (/\[(?:PROMPT UTF-8|CMD|ENV)\]/.test(msg.line) ? I18n.protect(msg.line) : msg.line) + '\n';
        if (tb) {
          tb.textContent = taskLogText;
          tb.scrollTop = tb.scrollHeight;   // 日志自动滚屏到最新
        }
        // 更新任务：把阶段日志同步到居中悬浮进度窗
        if (updProgActive) updProgAppendLog(msg.line);
        // 超分内嵌面板同步收集日志（仅超分页可见时写入，避免无关页累积）
        if (task === 'upscale' && !stUpTaskPanel().classList.contains('hidden')) stAppendUpTaskLog(msg.line);
        // 视频续写独立页在本窗口收集运行日志
        if (window.jvEx?.running && window.stSpCurPane === 'extend') jvExAppendLog(msg.line);
        if (window.jvNb?.running) {
          window.jvNb.lastLogLine = msg.line;
          const nbLogEl = document.getElementById('jvNbProgLog');
          if (nbLogEl) nbLogEl.textContent = msg.line;
        }
      }
    } catch {}
  };

  clearInterval(taskPollTimer);
  taskPollTimer = setInterval(async () => {
    try {
      const st = await apiJson('/api/task');
      // 新手模式一页工作台：同步大预览框进度与生成完成/失败回填（切页也保持状态跟踪）
      const wasJvNbTask = !!(window.jvNb?.running && (!window.jvNb.runSeq || Number(st.run_seq) === window.jvNb.runSeq));
      if (wasJvNbTask && typeof jvNbTickTask === 'function') jvNbTickTask(st);
      // 视频续写独立页：同步预览窗 spinner、进度条状态与成品播放器
      if (window.jvEx?.running && window.stSpCurPane === 'extend' && (!window.jvEx.runSeq || Number(st.run_seq) === window.jvEx.runSeq)) {
        const exPct = Number(st.progress_pct ?? st.progress ?? 0);
        const exText = (window.I18n?.taskText ? I18n.taskText(st.progress_text) : st.progress_text)
          || (st.running ? (I18n.language === 'en' ? 'Generating…' : '正在生成') : '');
        jvExSetProgress(exPct, exText);
        const exTime = document.getElementById('jvExProgTime');
        if (exTime) exTime.textContent = st.elapsed_text || '';
        if (!st.running) {
          window.jvEx.running = false;
          window.jvEx.runSeq = 0;
          if (typeof jvExSyncGenBtn === 'function') jvExSyncGenBtn();
          if (st.last_error) {
            jvExSetProgress(0, (I18n.language === 'en' ? 'Failed: ' : '生成失败：') + st.last_error);
            jvExSetStatus((I18n.language === 'en' ? 'Failed: ' : '生成失败：') + st.last_error, 'error');
            jvExSetBarState('idle');
            jvExAppendLog('[Error] ' + st.last_error);
          } else if (st.last_result?.url && ['video', 'image'].includes(st.last_result.kind)) {
            jvExSetProgress(100, I18n.language === 'en' ? 'Done' : '生成完毕');
            jvExSetStatus(I18n.language === 'en' ? 'Done' : '生成完毕', '');
            jvExSetBarState('idle');
            jvExShowOutput(st.last_result.url);
          } else {
            jvExSyncStatus();
          }
        }
      }
      // 「运行视窗」按钮：任务运行时点亮，关掉生成窗后仍能一眼看到可重开的入口
      if (typeof jvSyncRunWinBtns === 'function') jvSyncRunWinBtns(st.running);
      const banner = document.getElementById('taskBanner');
      if (banner) {
        document.getElementById('taskTitle').textContent = st.title || '任务执行中';
        document.getElementById('taskProg').textContent = I18n.taskText(st.progress_text) || '';
      }
      // 更新任务：同步居中悬浮进度窗的百分比与阶段文字
      if (updProgActive && st.task_type === 'update') updProgSync(st);
      // 超分：用任务状态精确驱动队列每条任务的进度/完成标签。
      if (task === 'upscale' && typeof stUpQueueApply === 'function') stUpQueueApply(st);
      if (!st.running) {
        clearInterval(taskPollTimer);
        if (sseSource) { sseSource.close(); sseSource = null; }
        if (banner) {
          document.getElementById('taskSpin').classList.add('hidden');
          document.getElementById('btnCancelTask').classList.add('hidden');
          document.getElementById('btnDismissTask').classList.remove('hidden');
          document.getElementById('taskSampleStrip')?.classList.add('hidden');
        }
        ['bCta', 'pCta'].forEach(id => { const el = document.getElementById(id); if (el) el.disabled = false; });
        // 超分：隐藏停止按钮（完成按钮由任务队列自己控制），不弹监控/预览窗。
        if (task === 'upscale') document.getElementById('upTaskCancel')?.classList.add('hidden');

        if (st.last_error) {
          // 更新任务失败：悬浮进度窗转为错误态，保留日志供排查（即使用户先前点了「关闭」也要弹出告知）。
          if (st.task_type === 'update') {
            updProgFail(st.last_error);
          }
          if (banner && task !== 'upscale') {
            document.getElementById('taskTitle').textContent = EV('任务已停止，详情见日志', 'Task stopped — see logs');
            document.getElementById('taskProg').textContent = st.elapsed_text ? `总耗时 ${st.elapsed_text} · 已中止` : '';
            document.getElementById('logPanel').classList.remove('hidden');
            userCollapsedLog = false;
            syncToggleLogBtn();
          }
          if (st.task_type !== 'update') toast(st.last_error);
        } else {
          if (banner) {
            document.getElementById('taskTitle').textContent = '✅ 任务完成：' + st.title;
            document.getElementById('taskProg').textContent = st.elapsed_text ? `总耗时 ${st.elapsed_text}` : '';
          }
          if (task === 'upscale') {
            toast(I18n.language === 'en'
              ? `Upscaling done · ${st.elapsed_text || ''} · results added to the asset library`
              : `放大完成 · ${st.elapsed_text || ''} · 成品已加入资产库`);
          } else if (st.task_type !== 'update') {
            toast(st.last_result?.kind === 'latent'
              ? (I18n.language === 'en'
                ? `Latent saved · ${st.last_result.name} · decode it in the "Latent File Decode" panel`
                : `Latent 已保存 · ${st.last_result.name} · 可在「Latent 文件解码」面板中解码`)
              : (st.elapsed_text ? `任务已完成 · 总耗时 ${st.elapsed_text} · 成品见右侧预览` : '任务已完成 · 成品见右侧预览'));
          }
          if (task !== 'upscale' && st.last_result && ['video', 'image'].includes(st.last_result.kind)) {
            const onSwapPage = (typeof _stCurPage !== 'undefined' && _stCurPage === 'swap') || document.getElementById('stPageSwap')?.classList.contains('active');
            const onExtendPane = onSwapPage && window.stSpCurPane === 'extend' && !!window.jvEx?.taskPayload;
            if (wasJvNbTask) {
              // 新手模式全程在本页大预览框出片：只刷新画廊与资产库，不跳转到视频生成页
              await stRefreshGalleryAndAssets();
              stBroadcastGalleryUpdate();
            } else if (typeof jvSw !== 'undefined' && jvSw && jvSw.runSeq > 0 && onSwapPage) {
              // 其他玩法-人物替换全程在本窗口完成：刷新画廊与侧栏/资产库，但不切到视频生成页
              await stRefreshGalleryAndAssets();
              stBroadcastGalleryUpdate();
            } else if (onExtendPane) {
              // 视频续写全程在本窗口完成：刷新画廊与资产库，不切到视频生成页
              await stRefreshGalleryAndAssets();
              stBroadcastGalleryUpdate();
            } else {
              await stRefreshGalleryAndAssets();
              stBroadcastGalleryUpdate();
              const found = galleryItems.find(x => x.name === st.last_result.name) || st.last_result;
              selectGalleryItem(found);
            }
          } else if (st.last_result && st.last_result.kind === 'update') {
            if (st.last_result.ready_to_restart) {
              // 就绪态留在居中进度窗，用户点「立即重启」再走确认框（避免进度窗与确认框叠在一起）。
              updProgReady(st.last_result);
            } else {
              // 已是最新版本：关闭进度窗并刷新状态。
              closeUpdateProgress();
              await loadStatus();
              if (document.getElementById('settingsModal')?.classList.contains('open')) renderUpdateModal();
            }
          } else {
            await loadStatus();
            if (document.getElementById('modelsModal').classList.contains('open')) renderModelManager();
          }
        }
      }
    } catch {}
  }, 800);
}

function toggleLogBox() {
  const p = document.getElementById('logPanel');
  if (!p) return;
  const h = p.classList.toggle('hidden');
  userCollapsedLog = h;
  syncToggleLogBtn();
}
function dismissTaskBanner() {
  document.getElementById('taskBanner')?.classList.add('hidden');
}
async function openLastTaskLog() {
  try {
    const res = await apiJson('/api/logs/full');
    const lines = res.lines || [];
    if (!lines.length && !taskLogText.trim()) {
      return toast('本次运行暂无任务日志');
    }
    if (lines.length) {
      taskLogText = lines.map(ln => (/\[(?:PROMPT UTF-8|CMD|ENV)\]/.test(ln) ? I18n.protect(ln) : ln)).join('\n') + '\n';
      const tb = document.getElementById('termBox');
      if (tb) { tb.textContent = taskLogText; tb.scrollTop = tb.scrollHeight; }
    }
    const banner = document.getElementById('taskBanner');
    if (banner) {
      if (banner.closest('#modelsModal')) document.querySelector('.topbar').after(banner);
      banner.classList.remove('hidden');
    }
    const st = await apiJson('/api/task').catch(() => null);
    if (banner && st && !st.running) {
      document.getElementById('taskSpin')?.classList.add('hidden');
      document.getElementById('btnCancelTask')?.classList.add('hidden');
      document.getElementById('btnDismissTask')?.classList.remove('hidden');
      document.getElementById('taskSampleStrip')?.classList.add('hidden');
      if (st.title) {
        document.getElementById('taskTitle').textContent = st.last_error ? EV('任务失败，详情见日志', 'Task failed — see logs') : ('✅ 任务完成：' + st.title);
      }
      if (st.elapsed_text) document.getElementById('taskProg').textContent = `总耗时 ${st.elapsed_text}`;
    }
    const lp = document.getElementById('logPanel');
    if (lp) {
      lp.classList.remove('hidden');
      userCollapsedLog = false;
      syncToggleLogBtn();
    }
    banner?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    toast('读取日志失败：' + err.message);
  }
}
async function copyTaskLogs() {
  try {
    const res = await apiJson('/api/logs/full').catch(() => ({ lines: [] }));
    const raw = (res.lines && res.lines.length) ? res.lines.join('\n') : (document.getElementById('termBox')?.textContent || '').trim();
    if (!raw.trim()) return toast('暂无可复制的日志');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(raw);
    } else {
      const ta = document.createElement('textarea');
      ta.value = raw;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast('已复制完整日志');
  } catch {
    toast('复制失败，可查看 outputs/latest_debug.log');
  }
}
async function cancelTask() {
  await apiJson('/api/task/cancel', { method: 'POST' }).catch(() => {});
  toast('正在停止任务...');
}

/* ================= STAGE & GALLERY & HANDOFF ================= */
function selectGalleryItem(item) {
  activeStageItem = item;
  if (item.kind && item.kind !== task) setTask(item.kind);
  else renderActiveStage();
  renderGallery();
}

/* 视频回看一律自动播放：先尝试有声，若浏览器自动播放策略拒绝则退回静音起播，保证成品一定会动起来；
   媒体尚未就绪时 play() 可能被 load() 中断，loadeddata 后再补播一次（用户已暂停则不打扰）。 */
/* 全局视频播放偏好（设置页可改，localStorage 持久化）：控制所有页面成品视频的循环/静音方式。
   默认「循环有声」。jvAssetVolumePref 为资产库视频播放默认音量（0~1），同样持久化。 */
const JV_PLAYBACK_PREFS = {
  'once-sound': { loop: false, muted: false },
  'once-mute':  { loop: false, muted: true },
  'loop-sound': { loop: true,  muted: false },
  'loop-mute':  { loop: true,  muted: true }
};
function jvPlaybackPref() {
  const p = JV_PLAYBACK_PREFS[localStorage.getItem('jvPlaybackPref')];
  return p || JV_PLAYBACK_PREFS['loop-sound'];
}
function jvAssetVolumePref() {
  const raw = localStorage.getItem('jvAssetVolume');
  const n = Number(raw);
  return (raw !== null && raw !== '' && Number.isFinite(n) && n >= 0 && n <= 1) ? n : 1;
}
function jvSetPlaybackPref(v) { if (JV_PLAYBACK_PREFS[v]) { localStorage.setItem('jvPlaybackPref', v); } }
function jvSetAssetVolume(v) {
  const n = Math.max(0, Math.min(100, Number(v) || 0));
  localStorage.setItem('jvAssetVolume', String(n / 100));
  const lab = document.getElementById('cfgAssetVolumeVal');
  if (lab) lab.textContent = n + '%';
}
function stPlayVideoUnmuted(v) {
  if (!v) return;
  const pref = jvPlaybackPref();
  try { v.loop = !!pref.loop; } catch {}
  const playWith = (unmuted) => {
    try {
      if (unmuted) { v.muted = false; v.defaultMuted = false; v.removeAttribute('muted'); }
      else { v.muted = true; v.defaultMuted = true; }
    } catch {}
    // 只有浏览器自动播放策略拒绝才退静音；加载中断（AbortError）交给 loadeddata 补播，避免误永久静音。
    const onErr = (err) => { if (unmuted && (!err || err.name === 'NotAllowedError')) playWith(false); };
    try {
      const p = v.play();
      if (p && typeof p.catch === 'function') p.catch(onErr);
    } catch (err) { onErr(err); }
  };
  if (pref.muted) playWith(false); else playWith(true);
  if (v.readyState < 2) {
    v.addEventListener('loadeddata', () => { if (v.paused && !v.ended) playWith(!v.muted); }, { once: true });
  }
}
/* 暂停的视频进入原生全屏后，Chromium 常丢弃当前已解码帧的合成层，约 1~2 秒后整屏变黑；
   播放态有持续帧刷新所以正常，暂停后重新播放也会恢复——与用户现象一致。这里在任意 <video>
   进入全屏时若处于暂停态，强制解码并重绘一次当前帧（时间位置不变），把画面刷回来。
   全局监听一处覆盖详情弹窗、主预览等所有原生全屏视频。 */
document.addEventListener('fullscreenchange', () => {
  const v = document.fullscreenElement;
  if (!v || v.tagName !== 'VIDEO' || !v.paused) return;
  requestAnimationFrame(() => {
    if (!v.paused || document.fullscreenElement !== v) return;
    const t = v.currentTime;
    const wasMuted = v.muted;
    const restore = () => { v.muted = wasMuted; };
    try {
      v.muted = true; // 刷帧期间静音，避免一帧杂音
      const p = v.play();
      if (p && typeof p.then === 'function') {
        p.then(() => { v.pause(); try { v.currentTime = t; } catch (_) {} restore(); })
         .catch(() => { try { v.currentTime = t + 0.001; } catch (_) {} restore(); });
      } else {
        v.pause(); try { v.currentTime = t; } catch (_) {} restore();
      }
    } catch (_) { restore(); }
  });
});
function renderActiveStage() {
  const it = activeStageItem;
  // setMode/mountStage 切换视图时会短暂卸载节点，统一安全写入以免中断工作流恢复。
  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  const setProp = (id, k, v) => { const el = document.getElementById(id); if (el) el[k] = v; };
  if (task === 'swap') {
    // 人物替换成片已合并为 video；meta.kind 保留 swap 作为任务来源标记。
    const has = it && it.kind === 'video' && it.meta?.kind === 'swap';
    document.getElementById('stSwapEmpty')?.classList.toggle('hidden', has);
    document.getElementById('stSwapMedia')?.classList.toggle('hidden', !has);
    document.getElementById('stSwapDl')?.classList.toggle('hidden', !has);
    document.getElementById('stSwapReuse')?.classList.toggle('hidden', !(has && jvCanReuseWork(it)));
    if (has) {
      setText('stSwapMeta', `${it.meta?.size || ''} · ${it.time_str || ''}`);
      setProp('stSwapDl', 'href', it.url);
      setProp('vidSwapOut', 'src', it.url);
      stPlayVideoUnmuted(document.getElementById('vidSwapOut'));
    }
  } else if (task === 'video') {
    const has = it && it.kind === 'video';
    document.getElementById('stVidEmpty')?.classList.toggle('hidden', has);
    document.getElementById('stVidMedia')?.classList.toggle('hidden', !has);
    document.getElementById('stVidDl')?.classList.toggle('hidden', !has);
    document.getElementById('stVidReuse')?.classList.toggle('hidden', !(has && jvCanReuseWork(it)));
    if (has) {
      setText('stVidMeta', `${it.meta?.size || ''} · ${it.meta?.seconds ? it.meta.seconds + 's' : ''} · ${it.size_mb || ''}MB`);
      setProp('stVidDl', 'href', it.url);
      setProp('vidMainOut', 'src', it.url);
      stPlayVideoUnmuted(document.getElementById('vidMainOut'));
    }
  } else {
    const has = it && it.kind === 'image';
    document.getElementById('stImgEmpty')?.classList.toggle('hidden', has);
    document.getElementById('stImgMedia')?.classList.toggle('hidden', !has);
    ['stImgToSwap', 'stImgToVid', 'stImgDl'].forEach(id => document.getElementById(id)?.classList.toggle('hidden', !has));
    document.getElementById('stImgReuse')?.classList.toggle('hidden', !(has && jvCanReuseWork(it)));
    if (has) {
      setText('stImgMeta', `${it.meta?.size || ''} · ${it.meta?.used_h3_image_dit ? 'H3-Image' : '单帧'} · ${it.size_mb || ''}MB`);
      setProp('stImgDl', 'href', it.url);
      setProp('imgMainOut', 'src', it.url);
    }
  }
}

function selectGalleryByName(name) {
  const g = (galleryItems || []).find(x => x.name === name);
  if (g) selectGalleryItem(g);
}

function renderGallery() {
  const row = document.getElementById('galRow');
  if (!row) return;
  const titles = { swap: '最近视频', video: '最近视频', image: '最近生图' };
  const empties = {
    swap: '暂无视频作品，生成后会自动展示在这里',
    video: '暂无视频作品，生成后会自动展示在这里',
    image: '暂无生图作品，生成后会自动展示在这里'
  };
  const titleEl = document.getElementById('galTitle');
  if (titleEl) titleEl.textContent = `${titles[task] || '最近作品'}（${task === 'swap' ? '点击回看' : '点击回看 / 复用参数'}）`;
  // 人物替换成片已合并为 video：人物替换页与视频页都展示视频类作品。
  const gKind = task === 'swap' ? 'video' : task;
  const list = (galleryItems || []).filter(g => g.kind === gKind);
  if (!list.length) {
    row.innerHTML = `<div class="sub" style="grid-column:1/-1;text-align:center;padding:14px;">${empties[task] || '暂无历史作品，生成后会自动展示在这里'}</div>`;
    return;
  }
  const tagMap = { video: '视频', image: '图片' };
  row.innerHTML = list.slice(0, 12).map(g => `
    <div class="gal-card ${activeStageItem?.name === g.name ? 'active' : ''}" data-name="${esc(g.name)}" onclick="selectGalleryByName(this.dataset.name)">
      <div class="gal-th">
        ${g.kind === 'image' ? `<img src="${esc(g.url)}" loading="lazy" />` : `<video src="${esc(g.url)}" muted preload="metadata" onmouseenter="this.play().catch(()=>{})" onmouseleave="this.pause();this.currentTime=0" title="悬停抽帧预览"></video>`}
        <span class="gal-t">${tagMap[g.kind] || g.kind}</span>
        <button class="gal-x" title="删除作品" data-kind="${esc(g.kind)}" data-name="${esc(g.name)}" onclick="event.stopPropagation();deleteGallery(this.dataset.kind,this.dataset.name)">×</button>
      </div>
      <div data-i18n-skip class="gal-n mono" title="${esc(g.name)}">${esc(g.name)}</div>
    </div>`).join('');
}

async function deleteGallery(kind, name) {
  if (!(await jvConfirm(I18n.text('删除作品'),
      I18n.text('确定删除该作品？') + '\n' + I18n.protect(name),
      I18n.text('删除'), I18n.text('取消')))) return;
  try {
    await apiJson('/api/gallery/delete', { method: 'POST', body: JSON.stringify({ kind, name }) });
    if (activeStageItem?.name === name) activeStageItem = null;
    await loadGallery();
    renderActiveStage();
    toast('已删除');
  } catch (err) { toast(err.message); }
}

function handoffImage(dest) {
  if (!activeStageItem || activeStageItem.kind !== 'image' || !activeStageItem.path) return;
  if (dest === 'swap') {
    state.swap.rolePath = activeStageItem.path;
    state.swap.roleUrl = activeStageItem.url;
    state.swap.roleName = activeStageItem.name;
    renderSwapDrops();
    setTask('swap');
    toast('已将此图直接设为「视频人物替换」角色图');
  } else {
    state.video.singlePath = activeStageItem.path;
    state.video.singleUrl = activeStageItem.url;
    state.video.singleName = activeStageItem.name;
    setVidSubmode('standard');
    renderVidDrops();
    setTask('video');
    toast('已将此图直接设为「视频生成」首帧图');
  }
}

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
function stSyncRefSizeLimit(sizeId, uncapId) {
  const inp = document.getElementById(sizeId);
  if (!inp) return;
  inp.max = String(stRefSizeMax(sizeId, uncapId));
  const v = Number(inp.value);
  if (!isFinite(v) || v < 0.2) inp.value = '1.0';
  else if (v > Number(inp.max)) inp.value = Number(inp.max).toFixed(1);
}
/* 数值统一显示一位小数（1 / 1.5 → 1.0 / 1.5）；失焦时格式化，不打断输入。 */
function stFmtRefSize(inp) {
  if (!inp) return;
  const v = Number(inp.value);
  inp.value = (isFinite(v) && v > 0 ? v : 1).toFixed(1);
}
/* 参考图缩放模式：none=按素材原尺寸 / custom=手动 MP / auto=tela 推荐（≤2张 0.92MP，>2张 0.5MP）。
   none/auto 时禁用数值框、突破2MP像素、允许放大，避免与模式冲突。 */
function stRefScaleMode(page) {
  const id = page === 'vid' ? 'stRefScaleMode' : 'stImgRefScaleMode';
  return document.getElementById(id)?.value || 'custom';
}
function stApplyRefScaleUI(page) {
  const ctlId = page === 'vid' ? 'stRefSizeCtl' : 'stImgRefSizeCtl';
  const ctl = document.getElementById(ctlId);
  if (ctl) ctl.classList.toggle('disabled', stRefScaleMode(page) !== 'custom');
}
function stOnRefScaleMode(page) {
  stApplyRefScaleUI(page);
  stRefreshSlotRes(page);
  if (page === 'vid') stOnVramManualChange();
  else stSyncImage();
}
/* 调整参考图尺寸设置时：只重绘格子上的分辨率文字（按当前设置实时算），不触碰缓存文件。
   视频页重绘 stSlots 的 image 格，图像页重绘 state.image.refs 格。 */
function stRefreshSlotRes(page) {
  if (typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(() => {
    if (page === 'vid') { if (typeof stRenderSlots === 'function') stRenderSlots(); }
    else { if (typeof stRenderImgRefs === 'function') stRenderImgRefs(); }
  });
}
function stOnRefUncap(sizeId, uncapId) {
  stSyncRefSizeLimit(sizeId, uncapId);
  stFmtRefSize(document.getElementById(sizeId));
  stOnVramManualChange();
  if (sizeId === 'stImgRefSize') stSyncImage();
  stRefreshSlotRes(sizeId === 'stRefSize' ? 'vid' : 'image');
}
function stOnRefSizeInput(sizeId, uncapId) {
  const inp = document.getElementById(sizeId);
  if (!inp) return;
  const mx = stRefSizeMax(sizeId, uncapId);
  const v = Number(inp.value);
  if (isFinite(v) && v > mx) inp.value = mx.toFixed(1);
  if (sizeId === 'stRefSize') stOnVramManualChange(); else stSyncImage();
  stRefreshSlotRes(sizeId === 'stRefSize' ? 'vid' : 'image');
}
function stRefSizePayload(sizeId, uncapId, modeId) {
  // 缩放模式：none=原图（下发 none）/ auto=tela 推荐（≤2张 0.92mp、>2张 0.5mp）/ custom=数值 MP。
  const mode = document.getElementById(modeId)?.value || 'custom';
  if (mode === 'none') return 'none';
  if (mode === 'auto') return 'auto';
  const inp = document.getElementById(sizeId);
  const v = Number(inp?.value);
  const mx = stRefSizeMax(sizeId, uncapId);
  if (!isFinite(v) || v <= 0) return 'auto';
  const mp = Math.round(Math.max(0.2, Math.min(mx, v)) * 10) / 10;
  return `${mp}mp`;
}
function stOnVramManualChange() {
  const sel = document.getElementById('stVramPolicy');
  if (sel && sel.value === 'custom') return;
  if (sel) sel.value = 'custom';
  const hint = document.getElementById('stVramPolicyHint');
  if (hint) hint.textContent = '自定义：按你手动选择的模型与参数执行，策略显示为「自定义」。';
  stPersistVramSettings();
}
/* 用户手动改动模型 / LoRA / 任一参数时，搭配策略自动切到「自定义」。
   只监听真实用户事件，初始化与能力探测的程序赋值不会误触发。 */
let _stPolicyMarkersBound = false;
function bindPolicyCustomMarkers() {
  if (_stPolicyMarkersBound) return;
  _stPolicyMarkersBound = true;
  const ids = [
    'stCkpt','stTextEnc','stDitQuant','stVaeDec','stSwigluQuant',
    'stSampler','stSteps','stShift','stCfg','stSeed','stSigmaCustom','stStepCache','stPreviewScale',
    'stDials','stControlnet','stControlImage','stControlnetSchedule','stPlatoKey','stSparkReblock',
    'stDwd','stRefCache','stMinRows','stTau','stWarm','stAspect','stMp','stWidth','stHeight','stSeconds','stCrf',
    'stWinMode','stWinBlend','stWinF','stWinO','stShotOv','stImgCkpt','stImgVae','stImgSampler',
    'stRefScaleMode','stImgRefScaleMode','swDitQuant','swAttnQuant','swRefCache','swSpark','swAudio','swCudaGraph',
    'stVideoCodec','stVideoPreset','stSpectral','stSpectralDelta','stSpectralMin',
    'stLatentMode','stLatentModel','stLatentScale','stLatentLiftW','stLatentLiftH','stLatentS1','stLatentS2','stLatentSplitSigma','stLatentDenoise','stLatentRefineSteps',
    'stImgCanvas','stImgMask','stImgDenoise','stImgSnapback','stImgDiffDiff','stRemakeMode',
    'stExtendPath','stExtendDirection','stExtendFrames','stPrefixNoiseAug',
    'stGpuLimit','stQkvChunk','stPreloadCodecs','stStrictFastpath','stSaveRequest'
  ];
  ids.forEach(id => document.getElementById(id)?.addEventListener('change', stOnVramManualChange));
  document.getElementById('stLoraRows')?.addEventListener('change', stOnVramManualChange);
}

async function stPersistVramSettings() {
  const policy = document.getElementById('stVramPolicy')?.value || 'auto';
  await apiJson('/api/settings', {
    method: 'POST',
    body: JSON.stringify({
      vram_policy: policy
    })
  }).catch(() => {});
}

let _settingsSaveTimer = null;
async function persistSettings() {
  const body = {
    gpu_device: Math.max(0, Number(document.getElementById('cfgGpuSel')?.value || 0)),
    auto_check_update: document.getElementById('cfgAutoCheckUpdate')?.checked !== false,
    vram_budget_mode: cfgVramBudgetMode || 'off',
    vram_budget_custom_gb: Number(document.getElementById('cfgVramCustomGb')?.value || 0),
    ram_budget_mode: cfgRamBudgetMode || 'off',
    ram_budget_auto: cfgRamBudgetMode === 'auto',
    ram_budget_custom_gb: Number(document.getElementById('cfgRamCustomGb')?.value || 0),
    spill_dir: (document.getElementById('cfgSpillDir')?.value || '').trim(),
    engine_mode: document.getElementById('cfgEngineMode')?.value === 'serve' ? 'serve' : 'render'
  };
  try {
    const res = await apiJson('/api/settings', { method: 'POST', body: JSON.stringify(body) });
    // 后端返回最新 config，必须同步回内存：否则关闭再打开设置页时
    // fillSettingsModal 读到旧的 appStatus.config，自动开关状态会回弹。
    if (res && res.config) {
      if (!appStatus) appStatus = {};
      appStatus.config = { ...(appStatus.config || {}), ...res.config };
    }
  } catch (err) { console.warn('settings persist:', err); }
}
function scheduleSettingsPersist() {
  clearTimeout(_settingsSaveTimer);
  _settingsSaveTimer = setTimeout(persistSettings, 180);
}
function bindInstantSettings() {
  ['cfgAutoCheckUpdate', 'cfgSpillDir'].forEach(id => {
    const el = document.getElementById(id);
    if (!el || el.dataset.instantBound) return;
    el.dataset.instantBound = '1';
    el.addEventListener('change', scheduleSettingsPersist);
    el.addEventListener('input', scheduleSettingsPersist);
  });
}

/* ================= AUTO UPDATE & TELA COMPATIBILITY ================= */
let updateInfo = null;
let updateChecking = false;

function syncUpdateMetaFromStatus() {
  const u = appStatus?.update;
  if (!u) return;
  if (!updateInfo) {
    updateInfo = {
      ok: null,
      status: 'idle',
      current_version: u.current_version || appStatus.version || (window.JVMeta?.getVersion() ?? '') || '0.2.0',
      latest_version: '',
      update_available: false,
      git_managed: !!u.git_managed,
      supervised: !!u.supervised,
      pending_apply: !!u.pending_apply,
      backups: u.backups || [],
      tela_compat: u.tela_compat || null,
      release_url: u.releases_url || '',
    };
  } else {
    updateInfo.current_version = u.current_version || updateInfo.current_version;
    updateInfo.git_managed = !!u.git_managed;
    updateInfo.supervised = !!u.supervised;
    updateInfo.pending_apply = !!u.pending_apply;
    updateInfo.backups = u.backups || updateInfo.backups || [];
    if (!updateInfo.update_available && u.tela_compat) {
      updateInfo.tela_compat = u.tela_compat;
    }
  }
  renderTopUpdatePill();
  renderTelaRecommendation(updateInfo?.tela_compat || appStatus?.update?.tela_compat || {});
  if (document.getElementById('settingsModal')?.classList.contains('open')) renderUpdateModal();

  if (u.unseen_result && !window._updateResultNotified) {
    window._updateResultNotified = true;
    const r = u.unseen_result;
    if (r.ok) {
      toast(r.action === 'rollback'
        ? `已成功回滚至 吉客视界 v${r.to_version}`
        : `已成功更新至 吉客视界 v${r.to_version}`);
    } else if (r.error) {
      toast(r.error);
    }
    apiJson('/api/update/ack-result', { method: 'POST' }).catch(() => {});
  }
}

function renderTopUpdatePill() {
  const tag = document.getElementById('verTag');
  if (!tag) return;
  const cur = updateInfo?.current_version || appStatus?.version || (window.JVMeta?.getVersion() ?? '') || '0.2.0';
  const avail = !!(updateInfo?.update_available && updateInfo?.latest_version && !updateInfo?.skipped);
  tag.textContent = avail ? `v${cur} → v${updateInfo.latest_version}` : `v${cur}`;
  tag.classList.toggle('has-update', avail);
}

function jvVerTuple(v) {
  const m = String(v || '').replace(/^v/i, '').trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function renderTelaRecommendation(tc) {
  const el = document.getElementById('updTelaBadge');
  const sum = document.getElementById('updTelaSummary');
  if (!el) return;
  tc = tc || {};
  // 开发版本＝吉客视界开发时使用的引擎；当前版本＝用户本机引擎；最新版本＝Tela 官方最新
  const dev = jvVerTuple(tc.dev_version || '0.6.3');
  const local = jvVerTuple(tc.local_version || '');
  const latest = jvVerTuple(window._telaLatest || '');

  // 「前往环境管理下载适配引擎」按钮：本机引擎落后于本程序适配版时才出现。
  // 下载版本永远跟随本程序适配版，不跟官方最新版，避免老程序适配新引擎失配。
  const gotoBtn = document.getElementById('btnGotoEngineDl');
  if (gotoBtn) {
    const _cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    const behindDev = !!(dev && local && _cmp(dev, local) > 0) || !!tc.behind_dev || !local;
    gotoBtn.classList.toggle('hidden', !behindDev);
  }
  const isEn = localStorage.getItem('tela.ui.language') === 'en';
  const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const dv = dev ? dev.join('.') : '0.6.3';
  const lv = local ? local.join('.') : '';
  const tv = latest ? latest.join('.') : '';
  const set = (txt, cls) => { el.textContent = txt; el.className = 'badge' + (cls ? ' ' + cls : ''); };
  const say = (txt) => { if (sum) sum.textContent = txt; };
  // 两段式生成与解码（Latent 兜底）需 tela 0.6.1+：经由更新程序升级前端、本机引擎仍偏旧时在此提示。
  const hint = document.getElementById('updTwoPassEngineHint');
  if (hint) {
    const need = [0, 6, 1];
    const old = !local || cmp(local, need) < 0;
    hint.classList.toggle('hidden', !old);
    if (old) hint.textContent = isEn
      ? `Two-pass generation & decoding (Latent fallback) requires Tela v0.6.1+ (current: ${lv ? 'v' + lv : 'not detected'}). Use the download button below to install the matching engine.`
      : `新版「两段式生成与解码（Latent 兜底）」需要 Tela v0.6.1+；当前引擎 ${lv ? 'v' + lv : '未检测到'}，请点下方按钮下载适配引擎。`;
  }
  const base = isEn
    ? `This JeekVision-H3-Tela was developed with Tela v${dv}. `
    : `当前吉客视界版本基于 Tela v${dv} 引擎开发，`;

  // 尚未查到官方最新版 → 检测中
  if (!latest) {
    set(isEn ? 'Checking' : '检测中', '');
    say(isEn
      ? `This JeekVision-H3-Tela was developed with Tela v${dv}. Checking the latest Tela version...`
      : `当前吉客视界版本基于 Tela v${dv} 引擎开发，正在核对 Tela 最新版本...`);
    return;
  }
  const dl = (dev && local) ? cmp(dev, local) : null; // 开发 vs 当前
  const lt = local ? cmp(local, latest) : null;       // 当前 vs 最新

  // 开发＝当前＝最新 → 兼容版本
  if (dl === 0 && lt === 0) {
    set(isEn ? 'Compatible' : '兼容版本', 'b-green');
    say(base + (isEn
      ? `your v${lv} matches the latest version — fully compatible.`
      : `你当前使用的 v${lv} 与官方最新版一致，完全兼容。`));
    return;
  }
  // 开发＞当前＜最新 → 推荐v{开发}版
  if (dl !== null && dl > 0 && lt !== null && lt < 0) {
    set(isEn ? `Recommend v${dv}` : `推荐v${dv}版`, 'b-blue');
    say(base + (isEn
      ? `you are on v${lv}; install v${dv} for the intended experience.`
      : `你当前使用 v${lv}；建议安装 v${dv} 版以获得完整功能。`));
    return;
  }
  // 开发＞当前＝最新 → 推荐安装
  if (dl !== null && dl > 0 && lt === 0) {
    set(isEn ? 'Install recommended' : '推荐安装', 'b-blue');
    say(base + (isEn
      ? `your v${lv} is the latest, but a newer v${dv} is used at development — install recommended.`
      : `你当前使用的 v${lv} 已是官方最新版，但开发时使用的是更高的 v${dv}，推荐安装该版本。`));
    return;
  }
  // 开发＝当前＜最新 → 不保证兼容性
  if (dl === 0 && lt !== null && lt < 0) {
    set(isEn ? 'Not guaranteed' : '不保证兼容性', 'b-amber');
    say(base + (isEn
      ? `you are on v${lv}, the version used at development; the latest is v${tv}, upgrading will not guarantee compatibility.`
      : `你当前使用的正是开发时的 v${lv}，官方最新版为 v${tv}，如果升级新版将不能保证兼容性。`));
    return;
  }
  // 兜底：当前版本超前于开发版本或数据不全 → 不保证兼容性
  set(isEn ? 'Not guaranteed' : '不保证兼容性', 'b-amber');
  say(base + (isEn
    ? `current engine: ${lv ? 'v' + lv : 'not detected'}; compatibility not guaranteed.`
    : `本机引擎：${lv ? 'v' + lv : '未检测到'}；兼容性不作保证。`));
}

function warnTwoPassEngineIfOld() {
  try {
    if (sessionStorage.getItem('jvTwoPassEngineWarned')) return;
    const tc = appStatus?.update?.tela_compat || {};
    const local = jvVerTuple(tc.local_version || '');
    if (!local) return;
    const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    if (cmp(local, [0, 6, 1]) >= 0) return;
    sessionStorage.setItem('jvTwoPassEngineWarned', '1');
    const isEn = localStorage.getItem('tela.ui.language') === 'en';
    toast(isEn
      ? `Two-pass generation & decoding needs Tela v0.6.1+ (current v${local.join('.')}). Update the engine in Settings → Update.`
      : `新版两段式生成与解码需 Tela v0.6.1+（当前 v${local.join('.')}），请到「设置 → 更新」下载适配引擎。`);
  } catch {}
}

async function checkTelaLatest(opts = {}) {
  const silent = !!opts.silent;
  const btn = document.getElementById('btnCheckTelaUpdate');
  const el = document.getElementById('updTelaLatest');
  if (btn && !silent) { btn.disabled = true; btn.textContent = '检查中…'; }
  if (el) el.textContent = '...';
  try {
    const resp = await fetch('https://api.github.com/repos/sfumato-ai/tela/releases/latest');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    const tag = String(data.tag_name || '').replace(/^v/i, '');
    window._telaLatest = tag || '--';
    if (el) el.textContent = window._telaLatest;
    const tc = updateInfo?.tela_compat || appStatus?.update?.tela_compat || {};
    renderTelaRecommendation(tc);
  } catch (e) {
    if (el) el.textContent = '--';
    if (!silent) toast('查询 Tela 最新版失败：' + e.message + '（可稍后重试或点官方 Releases 查看）');
  } finally {
    if (btn && !silent) { btn.disabled = false; btn.textContent = '检查更新'; }
  }
}

/* ---- 轻量 Markdown 渲染（仅用于本地/Check更新日志，先转义再解析防注入） ----
   支持：# 标题、-/* 列表、**粗体**、`代码`、> 引用、--- 分隔线、裸链接、段落。 */
function jvMdToHtml(md) {
  const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const inline = s => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(https?:\/\/[^\s<]+)/g, m => `<a href="${m}" target="_blank" rel="noopener">${m}</a>`);
  const lines = String(md || '').replace(/\r\n?/g,'\n').split('\n');
  const out = []; let list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of lines) {
    const t = raw.trim();
    if (!t) { closeList(); continue; }
    if (/^---+$/.test(t)) { closeList(); out.push('<hr>'); continue; }
    const h = t.match(/^(#{1,6})\s+(.*)$/);
    if (h) { closeList(); const n = h[1].length; out.push(`<h${n}>${inline(h[2])}</h${n}>`); continue; }
    const ul = t.match(/^[-*+]\s+(.*)$/);
    if (ul) { if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(ul[1])}</li>`); continue; }
    const ol = t.match(/^\d+\.\s+(.*)$/);
    if (ol) { if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(ol[1])}</li>`); continue; }
    const q = t.match(/^>\s?(.*)$/);
    if (q) { closeList(); out.push(`<blockquote>${inline(q[1])}</blockquote>`); continue; }
    closeList(); out.push(`<p>${inline(t)}</p>`);
  }
  closeList();
  return out.join('');
}

/* ---- 更新日志：提取单行标题 + 中英分版（供折叠卡片与全文弹窗共用） ----
   暗号标记（发 release 时按任一写法加，前端即可精确分版）：
     <a id="chinese">…</a> / <a id="english">…</a>   （现有 CHANGELOG 用法）
     ## 🇨🇳 中文 / ## 🇬🇧 English
     <!-- CN --> … <!-- EN -->  或  [CN] … [EN] 或 【中文】…【English】
   无标记时按每行 CJK 字符占比自动归类，混合行按主导语言。 */
function jvNotesHeadline(raw) {
  const en = (typeof I18n !== 'undefined' && I18n.language === 'en');
  const parts = jvSplitReleaseNotes(raw || '');
  if (en && !parts.en) return 'See release notes';
  const text = (en ? parts.en : (parts.zh || parts.en)) || '';
  // 取首个"有实质内容"的行做标题：跳过纯分隔线、纯语言标记行（## 🇨🇳 中文 / ## 🇬🇧 English）
  const isLangTag = s => {
    const t = s.replace(/^#{1,6}\s*/, '').replace(/[\p{S}\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\s]/gu, '');
    return /^(中文|chinese|english)$/i.test(t);
  };
  const line = text.split('\n').map(s => s.trim()).find(s => s && !/^[-=—]{3,}$/.test(s) && !isLangTag(s));
  if (!line) return en ? 'Release notes available' : '点击查看完整更新日志';
  let h = line.replace(/^#{1,6}\s*/, '').replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').trim();
  if (en && /[\u3400-\u9fff]/.test(h)) return 'See release notes';
  return h.length > 42 ? h.slice(0, 42) + '…' : h;
}
function jvSplitReleaseNotes(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return { zh: '', en: '' };
  // 1) 显式锚点分段：<a id="chinese"> / <a id="english">（CHANGELOG 现有风格）
  const anchorRe = /<a\s+id=["']?(chinese|english|cn|en|zh)["']?\s*>\s*<\/a>/gi;
  const anchors = [...text.matchAll(anchorRe)];
  if (anchors.length >= 2) {
    const cut = anchors.map(a => ({ lang: /chinese|cn|zh/i.test(a[1]) ? 'zh' : 'en', at: a.index, end: a.index + a[0].length }));
    const zh = [], en = [];
    for (let i = 0; i < cut.length; i++) {
      const seg = text.slice(cut[i].end, i + 1 < cut.length ? cut[i + 1].at : text.length);
      (cut[i].lang === 'zh' ? zh : en).push(seg.trim());
    }
    // 锚点之前的前言（标题/nav）不计入正文
    return { zh: zh.join('\n\n').trim(), en: en.join('\n\n').trim() };
  }
  // 2) markdown 语言标题分段：## 🇨🇳 中文 / ## 🇬🇧 English
  const mdRe = /^#{1,4}\s*(?:[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]\s*)?(中文|chinese|english|english(?:\s+version)?)\s*$/gimu;
  const mdHits = [...text.matchAll(mdRe)];
  if (mdHits.length >= 2) {
    const cut = mdHits.map(a => ({ lang: /中文|chinese/i.test(a[1]) ? 'zh' : 'en', at: a.index, end: a.index + a[0].length }));
    const zh = [], en = [];
    for (let i = 0; i < cut.length; i++) {
      const seg = text.slice(cut[i].end, i + 1 < cut.length ? cut[i + 1].at : text.length);
      (cut[i].lang === 'zh' ? zh : en).push(seg.trim());
    }
    return { zh: zh.join('\n\n').trim(), en: en.join('\n\n').trim() };
  }
  // 3) 行内注释标记：<!-- CN --> ... <!-- EN --> / [CN] ... [EN] / 【中文】...【English】
  const tagRe = /^\s*(?:<!--\s*(CN|EN|中文|English)\s*-->|\[(CN|EN|中文|English)\]|【(中文|English)】)\s*$/gi;
  const tagHits = [...text.matchAll(tagRe)];
  if (tagHits.length >= 2) {
    const langOf = m => /cn|中文/i.test(m[1] || m[2] || m[3] || '') ? 'zh' : 'en';
    const cut = tagHits.map(a => ({ lang: langOf(a), at: a.index, end: a.index + a[0].length }));
    const zh = [], en = [];
    for (let i = 0; i < cut.length; i++) {
      const seg = text.slice(cut[i].end, i + 1 < cut.length ? cut[i + 1].at : text.length);
      (cut[i].lang === 'zh' ? zh : en).push(seg.trim());
    }
    return { zh: zh.join('\n\n').trim(), en: en.join('\n\n').trim() };
  }
  // 4) 兜底：按行 CJK 占比分类（连续的同类行合并为段），无中文则全归英文。
  const lines = text.split('\n');
  const zh = [], en = [];
  let curLang = null, cur = [];
  const flush = () => { if (!cur.length) return; (curLang === 'zh' ? zh : en).push(cur.join('\n').trim()); cur = []; };
  const cjkRe = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g;
  for (const ln of lines) {
    const cjk = (ln.match(cjkRe) || []).length;
    const letters = (ln.match(/[A-Za-z]/g) || []).length;
    const lang = cjk > letters ? 'zh' : 'en';
    if (!ln.trim()) { cur.push(ln); continue; }
    if (curLang !== null && lang !== curLang) flush();
    curLang = lang; cur.push(ln);
  }
  flush();
  return { zh: zh.filter(Boolean).join('\n\n').trim(), en: en.filter(Boolean).join('\n\n').trim() };
}
function openFullReleaseNotes() {
  const raw = window._jvFullReleaseNotes || '';
  const parts = jvSplitReleaseNotes(raw);
  const en = (typeof I18n !== 'undefined' && I18n.language === 'en');
  const tabs = document.getElementById('fullNotesTabs');
  const body = document.getElementById('fullNotesBody');
  const title = document.getElementById('fullNotesTitle');
  if (!tabs || !body) return;
  if (title) title.textContent = en ? 'Full Release Notes' : '完整更新日志';
  // 两种语言都有内容才显示切换 tab；否则直接展示唯一可用版本。
  const both = !!(parts.zh && parts.en);
  const render = lang => {
    let md = (lang === 'en' ? (parts.en || parts.zh) : (parts.zh || parts.en)) || '';
    // 清掉 release body 里的语言锚点标签与顶部语言导航行（弹窗自带切换 tab）
    md = md.replace(/<a\s+id=["']?(?:chinese|english|cn|en|zh)["']?\s*>\s*<\/a>/gi, '')
           .replace(/^\s*\[[^\]]*(中文|chinese|english)[^\]]*\]\([^)]*\)(\s*[·|/]\s*\[[^\]]*\]\([^)]*\))?\s*$/gim, '');
    if (!md.trim()) {
      body.textContent = en ? 'No release notes.' : '暂无更新日志。';
    } else {
      body.innerHTML = jvMdToHtml(md);
      body.scrollTop = 0;
    }
    tabs.querySelectorAll('.upd-notes-tab').forEach(t => t.classList.toggle('active', t.dataset.lang === lang));
  };
  tabs.innerHTML = both
    ? `<button type="button" class="upd-notes-tab" data-lang="zh">🇨🇳 中文</button>`
      + `<button type="button" class="upd-notes-tab" data-lang="en">🇬🇧 English</button>`
    : '';
  if (both) {
    tabs.querySelectorAll('.upd-notes-tab').forEach(t => t.classList.toggle('active', t.dataset.lang === (en ? 'en' : 'zh')));
    tabs.querySelectorAll('.upd-notes-tab').forEach(t => t.addEventListener('click', () => render(t.dataset.lang)));
  }
  render(en ? 'en' : 'zh');
  openModal('fullNotesModal');
}

function renderUpdateModal() {
  const info = updateInfo || {};
  const localMeta = appStatus?.update || {};
  const curVer = info.current_version || localMeta.current_version || appStatus?.version || (window.JVMeta?.getVersion() ?? '') || '0.2.0';
  const latVer = info.latest_version || '';
  const avail = !!info.update_available;
  const skipped = !!info.skipped;
  const gitManaged = !!(info.git_managed ?? localMeta.git_managed);
  const supervised = !!(info.supervised ?? localMeta.supervised);
  const pendingApply = !!(info.pending_apply ?? localMeta.pending_apply);

  document.getElementById('updCurVer').textContent = 'v' + curVer;
  document.getElementById('updLatVer').textContent = latVer ? ('v' + latVer) : (updateChecking ? '...' : '--');
  document.getElementById('updCheckTime').textContent = info.checked_at ? `上次检查 ${info.checked_at}` : '';

  const appCard = document.getElementById('updAppCard');
  const badge = document.getElementById('updStatusBadge');
  const summary = document.getElementById('updSummaryTxt');

  appCard.className = 'upd-card upd-app';
  if (updateChecking) {
    badge.className = 'badge b-blue';
    badge.textContent = '检查中';
    summary.textContent = '正在向 GitHub 查询最新正式版与官方 SHA-256 校验值...';
  } else if (info.status === 'not_configured') {
    badge.className = 'badge';
    badge.textContent = '未配置仓库';
    summary.textContent = info.error || '未配置发布仓库，自动更新检查暂不可用。';
  } else if (info.ok === false) {
    appCard.classList.add('warn');
    badge.className = 'badge b-amber';
    badge.textContent = '网络暂不可达';
    summary.textContent = info.error || '暂时无法连接 GitHub，请检查网络或代理后重试。';
  } else if (avail) {
    appCard.classList.add(gitManaged ? 'warn' : 'info');
    badge.className = 'badge ' + (gitManaged ? 'b-amber' : 'b-blue');
    badge.textContent = gitManaged ? 'Git 仓库模式' : '发现新版';
    if (info.block_reason) {
      summary.textContent = info.block_reason;
    } else {
      const sz = info.asset_size ? `（约 ${(info.asset_size / 1024).toFixed(0)} KB` : '（';
      const shaHint = info.expected_sha256 ? ` · SHA-256 ${info.expected_sha256.slice(0, 10)}…）` : '）';
      summary.textContent = `检测到新版本 吉客视界 v${latVer} ${sz}${shaHint}，可一键校验下载并自动重启生效。`;
    }
  } else if (info.ok === true) {
    appCard.classList.add('ok');
    badge.className = 'badge b-green';
    badge.textContent = '已是最新版本';
    summary.textContent = `当前 吉客视界 v${curVer} 已是最新正式版本。`;
  } else {
    badge.className = 'badge';
    badge.textContent = '尚未检查';
    summary.textContent = '点击「立即检查」可向 GitHub 获取最新正式版与校验信息。';
  }

  const notesWrap = document.getElementById('updNotesWrap');
  const notesBox = document.getElementById('updNotesBox');
  const hasNotes = !!(info.release_notes && info.release_notes.trim());
  notesWrap.classList.toggle('hidden', !hasNotes);
  // 全文存全局供弹窗读取；卡片只显示单行标题，避免长日志把设置窗口撑得极高。
  window._jvFullReleaseNotes = hasNotes ? info.release_notes : '';
  const notesTitle = document.getElementById('updNotesTitle');
  if (notesTitle) notesTitle.textContent = hasNotes ? jvNotesHeadline(info.release_notes) : '';
  if (hasNotes && notesBox) notesBox.textContent = info.release_notes;

  document.getElementById('btnApplyUpdate').classList.toggle('hidden', !info.can_self_update || pendingApply);
  document.getElementById('btnApplyPending').classList.toggle('hidden', !pendingApply || gitManaged);
  document.getElementById('btnSkipUpdate').classList.toggle('hidden', !(avail && !skipped));
  document.getElementById('btnUnskipUpdate').classList.toggle('hidden', !(avail && skipped));
  const relLink = document.getElementById('updReleaseLink');
  if (relLink) {
    const releaseUrl = info.release_url || localMeta.releases_url || '';
    relLink.href = releaseUrl;
    relLink.classList.toggle('hidden', !releaseUrl);
  }

  // Best Compatible Tela Engine Card
  const tc = info.tela_compat || localMeta.tela_compat || {};
  const telaCard = document.getElementById('updTelaCard');
  telaCard.className = 'upd-card upd-tela upd-tela-card';
  const stMap = {
    optimal: 'ok',
    compatible_upgradable: 'info',
    upgrade_required: 'warn',
    missing: 'err',
    unknown: 'warn',
  };
  if (stMap[tc.status]) telaCard.classList.add(stMap[tc.status]);
  // 「当前版本」必须显示本机实际安装的引擎版本，而不是本程序开发适配的版本。
  // 旧版这里误填 dev_version：本机装 0.5.21 却显示 0.5.20，导致用户误判版本。
  const devEl = document.getElementById('updTelaDev');
  const localV = tc.local_version || (appStatus?.env?.doctor?.tela_version || '');
  if (devEl) devEl.textContent = localV ? 'v' + localV : '未检测到';
  const devHintEl = document.getElementById('updTelaDevHint');
  if (devHintEl) devHintEl.textContent = 'v' + (tc.dev_version || '0.6.3');
  const latestEl = document.getElementById('updTelaLatest');
  if (latestEl) latestEl.textContent = window._telaLatest || '--';
  renderTelaRecommendation(tc);
  const tLink = document.getElementById('updTelaLink');
  if (tLink && tc.releases_url) tLink.href = tc.releases_url;

  // Local Backups for 1-click Rollback
  const backups = info.backups || localMeta.backups || [];
  const bakWrap = document.getElementById('updBackupsWrap');
  const bakList = document.getElementById('updBackupsList');
  bakWrap.classList.toggle('hidden', backups.length === 0 || gitManaged);
  if (backups.length && !gitManaged) {
    bakList.innerHTML = backups.map(b => `
      <div class="upd-bak-row">
        <div style="min-width:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="badge b-blue mono" data-i18n-skip>v${esc(b.version || '?')}</span>
          <span class="sub mono" data-i18n-skip>${esc(b.created_at || b.name)} · ${b.size_kb} KB</span>
        </div>
        <button type="button" class="btn btn-sm" data-backup="${esc(b.name)}" onclick="rollbackAppUpdate(this.dataset.backup)">回滚并重启</button>
      </div>`).join('');
  }

  const modeNote = document.getElementById('updModeNote');
  if (modeNote) {
    modeNote.textContent = gitManaged
      ? 'Git 仓库保护模式：已禁用自动覆盖'
      : (supervised ? '托管重启模式：更新后自动重启并刷新页面' : '独立进程模式：更新写入后请手动重启服务');
  }
}

async function checkAppUpdate(force = false, opts = {}) {
  if (updateChecking) return;
  updateChecking = true;
  const btn = document.getElementById('btnCheckUpdate');
  if (btn) btn.disabled = true;
  if (document.getElementById('settingsModal')?.classList.contains('open')) renderUpdateModal();
  try {
    const res = await apiJson(`/api/update/check?force=${force ? '1' : '0'}`);
    updateInfo = res;
    renderTopUpdatePill();
    if (document.getElementById('settingsModal')?.classList.contains('open')) renderUpdateModal();
    if (!opts.silent) {
      if (res.ok === false) toast(res.error || '暂时无法连接 GitHub');
      else if (res.update_available) toast(`发现新版本 吉客视界 v${res.latest_version}`);
      else toast(`当前已是最新版本 v${res.current_version}`);
    }
  } catch (err) {
    if (!opts.silent) toast('检查更新失败：' + err.message);
  } finally {
    updateChecking = false;
    if (btn) btn.disabled = false;
    if (document.getElementById('settingsModal')?.classList.contains('open')) renderUpdateModal();
  }
}

/* ===== 更新下载/安装进度窗（始终居中悬浮） =====
   数据来自 /api/task 的 progress_pct / progress_text + SSE 日志行；
   下载百分比由后端 updater.download_release_archive → _worker_prepare_update 写入。 */
let updProgActive = false;      // 本轮更新任务是否在进行（轮询/SSE 是否喂数据）
let updProgFinished = false;    // 任务是否已结束
window.__updLastResult = null;  // 完成后供「立即重启」按钮使用

function updProgSetVisible(show) {
  const ov = document.getElementById('updProgressOverlay');
  if (ov) ov.classList.toggle('hidden', !show);
}
function updProgSetPct(pct) {
  const n = Math.max(0, Math.min(100, Number(pct) || 0));
  const fill = document.getElementById('updProgFill');
  const lbl = document.getElementById('updProgPct');
  if (fill) fill.style.width = n + '%';
  if (lbl) lbl.textContent = Math.round(n) + '%';
}
function updProgSetStage(text) {
  const el = document.getElementById('updProgStage');
  if (el) el.textContent = text || '';
}
function updProgAppendLog(line) {
  const box = document.getElementById('updProgLog');
  if (!box) return;
  box.textContent += line + '\n';
  const lines = box.textContent.split('\n');
  if (lines.length > 160) box.textContent = lines.slice(-160).join('\n');
  box.scrollTop = box.scrollHeight;
}
function openUpdateProgress() {
  updProgActive = true;
  updProgFinished = false;
  window.__updLastResult = null;
  const box = document.getElementById('updProgLog'); if (box) box.textContent = '';
  const fill = document.getElementById('updProgFill'); if (fill) fill.classList.remove('err');
  const icon = document.getElementById('updProgIcon'); if (icon) icon.textContent = '⬇';
  const title = document.getElementById('updProgTitle');
  if (title) title.textContent = EV('正在下载并安装更新', 'Downloading & installing update');
  const fromV = appStatus?.version || updateInfo?.current_version || '';
  const toV = updateInfo?.latest_version || '';
  const ver = document.getElementById('updProgVersion');
  if (ver) ver.textContent = (fromV ? 'v' + fromV : '') + (toV ? ' → v' + toV : '');
  updProgSetPct(1);
  updProgSetStage(EV('正在连接 GitHub 核对版本与校验值…', 'Contacting GitHub for version and checksum…'));
  const hideBtn = document.getElementById('updProgHideBtn');
  const closeBtn = document.getElementById('updProgCloseBtn');
  const restartBtn = document.getElementById('updProgRestartBtn');
  if (hideBtn) { hideBtn.textContent = EV('后台运行', 'Run in background'); hideBtn.classList.remove('hidden'); }
  if (closeBtn) { closeBtn.textContent = EV('关闭', 'Close'); closeBtn.classList.add('hidden'); }
  if (restartBtn) { restartBtn.textContent = EV('立即重启', 'Restart now'); restartBtn.classList.add('hidden'); }
  updProgSetVisible(true);
}
function hideUpdateProgress() { updProgSetVisible(false); }              // 后台运行：窗口隐藏，任务照常
function closeUpdateProgress() { updProgSetVisible(false); updProgActive = false; }
function updProgSync(st) {
  if (!updProgActive || updProgFinished) return;
  updProgSetPct(st.progress_pct);
  if (st.progress_text) updProgSetStage(st.progress_text);
}
function updProgFail(msg) {
  updProgFinished = true;
  const fill = document.getElementById('updProgFill'); if (fill) fill.classList.add('err');
  const icon = document.getElementById('updProgIcon'); if (icon) icon.textContent = '⚠';
  const title = document.getElementById('updProgTitle');
  if (title) title.textContent = EV('更新失败', 'Update failed');
  updProgSetStage(msg || EV('发生错误，请查看下方日志', 'An error occurred — see the log below'));
  document.getElementById('updProgHideBtn')?.classList.add('hidden');
  document.getElementById('updProgCloseBtn')?.classList.remove('hidden');
  document.getElementById('updProgRestartBtn')?.classList.add('hidden');
  updProgSetVisible(true);   // 即便点了「后台运行」，失败也要弹出告知
}
function updProgReady(result) {
  updProgFinished = true;
  window.__updLastResult = result;
  updProgSetPct(100);
  const icon = document.getElementById('updProgIcon'); if (icon) icon.textContent = '✅';
  const title = document.getElementById('updProgTitle');
  if (title) title.textContent = EV('下载与校验完成', 'Download & verification complete');
  updProgSetStage(EV('新版本已就绪，点「立即重启」完成安装', 'New version is ready — click "Restart now" to finish'));
  document.getElementById('updProgHideBtn')?.classList.add('hidden');
  document.getElementById('updProgCloseBtn')?.classList.remove('hidden');
  document.getElementById('updProgRestartBtn')?.classList.remove('hidden');
  updProgSetVisible(true);
}
function updProgGoRestart() {
  const result = window.__updLastResult;
  closeUpdateProgress();
  triggerUpdateRestart(result);
}

async function startAppUpdate() {
  try {
    await apiJson('/api/update/prepare', { method: 'POST', body: JSON.stringify({}) });
    openUpdateProgress();
    startTaskWatch();
  } catch (err) {
    toast(err.message);
  }
}

async function rollbackAppUpdate(backupName) {
  if (!backupName) return;
  try {
    const res = await apiJson('/api/update/rollback', {
      method: 'POST',
      body: JSON.stringify({ backup_name: backupName })
    });
    if (res.ready_to_restart) {
      
      await triggerUpdateRestart(res);
    }
  } catch (err) {
    toast(err.message);
  }
}

async function skipAppUpdate() {
  if (!updateInfo?.latest_version) return;
  try {
    await apiJson('/api/update/skip', {
      method: 'POST',
      body: JSON.stringify({ version: updateInfo.latest_version })
    });
    updateInfo.skipped = true;
    renderTopUpdatePill();
    renderUpdateModal();
    toast(`已跳过 v${updateInfo.latest_version} 的顶栏提醒`);
  } catch (err) { toast(err.message); }
}

async function unskipAppUpdate() {
  try {
    await apiJson('/api/update/skip', { method: 'POST', body: JSON.stringify({ version: '' }) });
    if (updateInfo) updateInfo.skipped = false;
    renderTopUpdatePill();
    renderUpdateModal();
    toast('已恢复新版本提醒');
  } catch (err) { toast(err.message); }
}

async function triggerUpdateRestart(prepResult = null) {
  const T = s => (window.I18n?.text) ? window.I18n.text(s) : s;
  const targetVer = prepResult?.to_version ? ` v${prepResult.to_version}` : '';
  // 统一风格确认框：重启会关闭当前窗口，先让用户确认（禁止浏览器原生 confirm）
  const ok = await jvConfirm(
    T('确认重启并更新'),
    T('更新已下载并校验完成，即将关闭当前窗口、应用更新并自动重新打开。请确保已保存正在进行的工作。'),
    T('立即重启'),
    T('取消')
  );
  if (!ok) return;

  const overlay = document.getElementById('restartOverlay');
  const titleEl = document.getElementById('restartTitle');
  const descEl = document.getElementById('restartDesc');
  const spinEl = document.getElementById('restartSpin');
  const reloadBtn = document.getElementById('btnManualReload');
  if (overlay) overlay.classList.remove('hidden');
  if (spinEl) spinEl.classList.remove('hidden');
  if (reloadBtn) reloadBtn.classList.add('hidden');
  if (titleEl) titleEl.textContent = `正在应用更新${targetVer}并重启 吉客视界...`;
  if (descEl) descEl.textContent = '正在关闭当前窗口，更新完成后会自动打开新窗口，请勿关闭黑色终端窗口。';

  try {
    const res = await apiJson('/api/update/restart', { method: 'POST' });
    if (!res.supervised) {
      if (spinEl) spinEl.classList.add('hidden');
      if (titleEl) titleEl.textContent = '更新文件已安装完成';
      if (descEl) descEl.textContent = res.message || '请在终端重新启动 吉客视界 后点击下方刷新页面。';
      if (reloadBtn) reloadBtn.classList.remove('hidden');
      return;
    }
    // 托管重启：后端会精确关闭本程序的前端窗口，supervisor 应用更新后重新拉起并开窗。
    // 窗口被关后本页 JS 随即终止，无需再轮询；保留手动刷新按钮作兜底。
    if (res.close_window) {
      if (titleEl) titleEl.textContent = '正在关闭窗口并重启...';
      if (descEl) descEl.textContent = '新版本就绪后会自动打开一个新窗口，请稍候几秒。';
      setTimeout(() => {
        if (spinEl) spinEl.classList.add('hidden');
        if (reloadBtn) reloadBtn.classList.remove('hidden');
      }, 3000);
      return;
    }
  } catch (err) {
    if (overlay) overlay.classList.add('hidden');
    toast('触发重启失败：' + err.message);
    return;
  }

  // 兼容旧后端（不关窗口）：等待旧 worker 退出再轮询到新 worker 响应后原地刷新
  const deadline = Date.now() + 50000;
  let sawDown = false;
  await new Promise(r => setTimeout(r, 1200));
  while (Date.now() < deadline) {
    try {
      const resp = await fetch('/api/status', { cache: 'no-store' });
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        if (sawDown || (prepResult?.to_version && data?.version === prepResult.to_version)) {
          window.__jvAllowUnload = true;
          window.location.reload();
          return;
        }
      } else {
        sawDown = true;
      }
    } catch {
      sawDown = true;
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  if (spinEl) spinEl.classList.add('hidden');
  if (titleEl) titleEl.textContent = '等待服务重启超时';
  if (descEl) descEl.textContent = '请检查终端窗口状态；若服务已启动，请点击下方按钮手动刷新。';
  if (reloadBtn) reloadBtn.classList.remove('hidden');
}

/* ================= FIRST-RUN ENVIRONMENT WIZARD ================= */
let envInfo = null;
let envWizardDismissable = true;
let pendingEnv = null;
const ENV_SCAN_CACHE_KEY = 'jvEnvScanCache';   // 首次识别结果缓存：之后进入环境管理直接复用，不再重复扫描
const ENV_APPLIED_KEY = 'jvEnvApplied';        // 已应用环境模式 + 路径，持久化卡片配色
const UI_LANG_KEY = 'tela.ui.language';        // 与 i18n.js 的 storageKey 保持一致

/* 环境是否尚未配置完成：首次启动、或用户关掉重开但仍没配好，都算未配好。以服务端 onboarding_done 为准。 */
function isEnvSetupPending() {
  return appStatus?.config?.onboarding_done !== true;
}
/* 用户是否已选过界面语言：选过一次就不强制再弹语言蒙版，但环境管理右上角仍保留语言按钮 */
function hasChosenLanguage() {
  try { return !!localStorage.getItem(UI_LANG_KEY); } catch { return false; }
}
function envLangGateShow() {
  const gate = document.getElementById('envLangGate');
  if (!gate) return;
  const cur = window.I18n?.language || 'zh-CN';
  gate.querySelectorAll('.env-lang-opt').forEach(b => b.classList.toggle('active', b.dataset.language === cur));
  gate.classList.add('open');
}
function envLangGateHide() {
  document.getElementById('envLangGate')?.classList.remove('open');
}
function envLangGatePick(lang) {
  window.I18n?.setLanguage(lang);   // 内部写 localStorage 并重绘 DOM（不刷新整页）
  stSyncLangButton();
  envSyncLangButton();
  envLangGateHide();
  // 语言蒙版关闭后弹出首启信息窗（sessionStorage 去重，重复调用安全）。
  if (typeof envMaybeShowFirstInfo === 'function') envMaybeShowFirstInfo();
}

/* ===== 首次启动信息窗 =====
   语言选完、环境管理打开后弹出一次（一次会话只弹一次）：展示前端版本 / Python / 引擎状态。
   缺引擎时点「开始下载」→ 进入环境管理页面并定位到引擎下载区；已有引擎时点确认 → 环境检测。
   注意：这里只负责进入环境配置流程，不提前标记 onboarding 完成（环境检测全绿才算完成）。 */
const ENV_FIRSTINFO_KEY = 'jvFirstInfoShown';
function envMaybeShowFirstInfo() {
  // 仅首次引导阶段（onboarding 未完成）弹；已完成环境的手动打开不打扰。
  if (!isEnvSetupPending()) return;
  try { if (sessionStorage.getItem(ENV_FIRSTINFO_KEY) === '1') return; } catch {}
  const modal = document.getElementById('envFirstInfoModal');
  if (!modal) return;
  // 数据可能还在异步检测中，稍等让 envInfo / appStatus 到位。
  setTimeout(() => {
    const ver = appStatus?.version || (window.JVMeta?.getVersion() ? 'v' + JVMeta.getVersion() : '') || 'v0.2.0';
    const ap = envInfo?.active_python || {};
    const pyLine = ap.version
      ? `Python ${ap.version} · ${ap.portable ? EV('绿色版', 'Portable') : EV('系统 Python', 'System Python')}`
      : (EV('Python', 'Python') + ' ' + (ap.version || '—'));
    const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    set('envFiTitle', EV('欢迎使用 JeekVision', 'Welcome to JeekVision'));
    set('envFiSub', EV('环境已识别，首次使用请先安装 Tela 引擎。', 'Environment detected. Install the Tela engine before first use.'));
    set('envFiK1', EV('前端版本', 'App version'));
    set('envFiK2', 'Python');
    set('envFiK3', EV('Tela 引擎', 'Tela engine'));
    set('envFiConfirm', EV('开始下载 →', 'Start download →'));
    set('envFiVersion', ver);
    set('envFiPython', pyLine);
    set('envFiEngine', EV('检测中…', 'Detecting…'));
    modal.classList.add('open');
    // 引擎状态异步补齐（不阻塞弹窗出现）
    apiJson('/api/env/engine/info').then(info => {
      const ready = !!(info && !info.missing && info.version);
      set('envFiEngine', info?.missing
        ? EV('⚠ 缺少引擎，需下载', '⚠ Engine missing — download required')
        : (info?.version ? 'v' + info.version + ' · ' + EV('已就绪', 'Ready') : EV('已就绪', 'Ready')));
      if (ready) {
        set('envFiSub', EV('环境已识别，引擎已就绪，点击开始环境检测。', 'Environment detected and engine ready. Click to start the environment check.'));
        set('envFiConfirm', EV('确认，开始环境检测 →', 'Confirm, start environment check →'));
      }
    }).catch(() => set('envFiEngine', EV('检测失败，请在下方查看', 'Detection failed — see below')));
  }, 260);
}

async function envConfirmFirstInfo() {
  const modal = document.getElementById('envFirstInfoModal');
  try { sessionStorage.setItem(ENV_FIRSTINFO_KEY, '1'); } catch {}
  if (modal) modal.classList.remove('open');
  // 点「开始下载」进入环境管理页面（确保环境管理弹窗已打开）
  document.getElementById('envWizard')?.classList.add('open');
  // 整合包自带引擎时直接弹环境检测窗，别让用户误以为还要下载引擎、卡在下载区。
  let engReady = false;
  try { const eng = await apiJson('/api/env/engine/info'); engReady = !!(eng && !eng.missing && eng.version); } catch {}
  if (engReady) { envCheckAfterEngine(); return; }
  // 缺引擎 → 跳到引擎下载区：展开下载面板 + 滚动到引擎卡片 + 闪烁提示
  const dl = document.getElementById('envEngineDownloads');
  if (dl) dl.classList.remove('hidden');
  const scroll = document.getElementById('envScroll');
  const card = document.getElementById('envEngineCard');
  if (scroll && card) scroll.scrollTo({ top: Math.max(0, card.offsetTop - scroll.offsetTop - 8), behavior: 'smooth' });
  if (card) {
    card.classList.remove('env-engine-flash');
    void card.offsetWidth;
    card.classList.add('env-engine-flash');
    setTimeout(() => card.classList.remove('env-engine-flash'), 2700);
  }
}
/* 环境管理右上角语言按钮：显示/高亮当前语言，未配好环境时才露出 */
function envSyncLangButton() {
  const btn = document.getElementById('envWizardLangBtn');
  if (!btn) return;
  const en = window.I18n?.language === 'en';
  btn.dataset.lang = en ? 'en' : 'zh-CN';
  btn.innerHTML = `<span style="font-size:14px;">🌐</span> ${en ? '中 / EN' : '中文 / EN'}`;
}

/* 识别按钮文案：首次「识别环境」，缓存存在后「重新识别」 */
function envSetRefreshLabel() {
  const btn = document.getElementById('envWizardRefresh');
  if (!btn) return;
  const cached = !!localStorage.getItem(ENV_SCAN_CACHE_KEY);
  const T = s => (window.I18n?.t) ? window.I18n.t(s) : s;
  btn.textContent = T(cached ? 'btn.rescanAgain' : 'btn.rescanFirst');
}

function closeEnvWizard() {
  document.getElementById('envWizard').classList.remove('open');
  envLangGateHide();
  document.getElementById('envFirstInfoModal')?.classList.remove('open');
  pendingEnv = null;
  if (envRepairTimer) { clearInterval(envRepairTimer); envRepairTimer = null; }
  const card = document.getElementById('envEngineCard');
  if (card) card.classList.remove('env-engine-flash');
  // 首启流程完成（环境已配好、引导已标记完成）才显示主界面并进入新手模式首页；
  // 环境未配好时关闭环境管理不会露出新手模式页面。
  if (!isEnvSetupPending() && document.body.classList.contains('jv-firstrun-env')) {
    document.body.classList.remove('jv-firstrun-env');
    if (typeof stSwitchPage === 'function') stSwitchPage('newbie');
  }
}

/* 环境检测无误（全绿）时调用：把前端 onboarding 状态同步成已完成，并立即显示环境管理右上角关闭按钮。
   根因：首次启动后端已标记 onboarding-done，但 appStatus 是启动时拉的快照、未随之刷新；
   openEnvWizard 里 pending=isEnvSetupPending() 仍为 true → 从主界面再次进环境管理时关闭按钮被隐藏、卡死出不去。
   幂等：重复调用安全。 */
function envMarkReady() {
  const wasPending = isEnvSetupPending();
  try {
    if (appStatus) {
      if (!appStatus.config) appStatus.config = {};
      appStatus.config.onboarding_done = true;
    }
  } catch {}
  document.getElementById('envWizardClose')?.classList.remove('hidden');
  document.getElementById('envWizardLangBtn')?.classList.add('hidden');
  // 环境检测全绿（引擎已装 + 依赖齐全）才算首启完成：此时才把 onboarding 完成持久化到后端，
  // 中途点「开始下载」或关掉重开仍会重新走首启配置流程。
  if (wasPending) {
    apiJson('/api/env/onboarding-done', { method: 'POST' }).catch(() => {});
  }
}

/* 环境文案一比一对照：EV(中文, English)。所有环境页动态文案走这里，
   切换语言时由 setLanguage 钩子重渲染，绝不依赖逐块机器翻译。 */
function EV(zh, en) { return (window.I18n?.language === 'en') ? en : zh; }

/* 环境就绪后：居中浮动庆祝弹窗（一次会话只弹一次，确认后关闭环境管理回主UI） */
let envSuccessShown = false;
function envShowSuccessModal(info) {
  if (envSuccessShown) return;
  envSuccessShown = true;
  // 环境配置成功窗口出现即视作环境就绪：同步状态 + 显示关闭按钮，双保险。
  envMarkReady();
  const detail = document.getElementById('envSuccessDetail');
  const ver = info?.version || '';
  if (detail) detail.textContent = ver
    ? EV(`已识别 Tela 引擎 v${ver}，环境已就绪，接下来可以开始创作了。`, `Tela engine v${ver} detected. Environment is ready — you can start creating now.`)
    : EV('环境已就绪，所需依赖齐全，接下来可以开始创作了。', 'Environment is ready with all dependencies. You can start creating now.');
  document.getElementById('envCheckModal')?.classList.remove('open');
  document.getElementById('envSuccessModal')?.classList.add('open');
}
function closeEnvSuccessModal() {
  document.getElementById('envSuccessModal')?.classList.remove('open');
  closeEnvWizard();
}

function openEnvWizard(manual = false) {
  envWizardDismissable = !!manual;
  const title = document.getElementById('envWizardTitle');
  if (title) title.textContent = EV('环境管理', 'Environment');
  /* 未配好环境：右上角显示语言按钮（代替关闭按钮），并强制弹语言蒙版让用户先选语言。
     配好后恢复关闭按钮。用户看不懂关掉重开、但环境仍没配好，同样走这条分支。 */
  const pending = isEnvSetupPending();
  document.getElementById('envWizardClose')?.classList.toggle('hidden', pending || !manual);
  const langBtn = document.getElementById('envWizardLangBtn');
  langBtn?.classList.toggle('hidden', !pending);
  if (pending) {
    envSyncLangButton();
    // 启动首启（manual=false）一定先弹语言选择窗；手动打开环境管理时选过语言就不再重复弹
    if (!manual || !hasChosenLanguage()) envLangGateShow();
  } else {
    envLangGateHide();
  }
  pendingEnv = null;
  envCheckItems = [];
  const logBox = document.getElementById('envLog');
  if (logBox) logBox.textContent = EV('[就绪] 下方展示当前环境信息；首次使用需下载 Tela 引擎，下载面板在下方引擎卡片。\n', '[Ready] Current environment is shown below. First run needs the Tela engine — the download panel is in the engine card below.\n');
  document.getElementById('envWizard').classList.add('open');
  envSetRefreshLabel();
  // 首次启动自动识别一次并把结果写入缓存；之后直接进入缓存，避免每次刷新 UI。
  const cached = localStorage.getItem(ENV_SCAN_CACHE_KEY);
  if (cached) {
    try { envInfo = JSON.parse(cached); renderEnvWizard(); } catch { loadEnvWizard(); }
  } else {
    loadEnvWizard();
  }
  envRefreshEngineCard();
  envRefreshHwInfo();
  // 语言选择窗显示时先不弹引擎状态窗，选完语言（envLangGatePick）再弹，保证首启顺序：语言 → 缺少/已有引擎
  if (!document.getElementById('envLangGate')?.classList.contains('open')) envMaybeShowFirstInfo();
}

function selectEnvOption(card) {
  document.querySelectorAll('#envWizardBody .env-opt').forEach(c => c.classList.remove('selected'));
  card.classList.add('selected');
  pendingEnv = { mode: card.dataset.envMode, path: card.dataset.envPath || '' };
}

/* 卡片右下角「应用为运行环境」：应用选中环境，不关闭弹窗，引导去下载引擎 */
async function applyEnvFromCard(mode) {
  const card = document.querySelector(`#envWizardBody .env-opt[data-env-mode="${mode}"]`);
  if (!card) return;
  const typed = ((card.querySelector('input[type="text"]')?.value) || '').trim();
  const path = typed || card.dataset.envPath || '';
  const btn = card.querySelector('.env-opt-apply');
  if (btn) { btn.disabled = true; btn.textContent = EV('正在应用...', 'Applying...'); }
  try {
    const res = await apiJson('/api/env/apply', {
      method: 'POST',
      body: JSON.stringify({ mode, path })
    });
    if (btn) btn.textContent = EV('应用为运行环境', 'Apply as runtime');
    toast(EV('运行环境已应用，识别到模型：', 'Runtime applied, models detected: ') + (res.scan?.available_dit?.length || 0));
    // 持久化已应用环境（供卡片配色长期保持）
    try { localStorage.setItem(ENV_APPLIED_KEY, JSON.stringify({ mode, path, user_mode: res?.config?.user_mode || mode })); } catch {}
    if (envInfo) { envInfo.user_mode = res?.config?.user_mode || mode; }
    await loadStatus();
    renderEnvWizard();
    envApplyAppliedStyle();
    envGuideAfterApply(mode);
  } catch (err) {
    toast(err.message);
    if (btn) { btn.disabled = false; btn.textContent = EV('应用为运行环境', 'Apply as runtime'); }
  }
}

/* 应用环境后：日志写显眼引导 + 自动滚到引擎卡片 + 展开下载面板 + 闪烁 5 次
   引导文本按环境配色、上下加分隔线、去掉方括号开头，切换环境时不会混在一起 */
function envGuideAfterApply(mode) {
  const labelZh = { comfyui: '现成的 ComfyUI', python: '系统 Python', builtin: '项目内置独立环境' }[mode] || mode;
  const labelEn = { comfyui: 'Existing ComfyUI', python: 'System Python', builtin: 'Built-in standalone environment' }[mode] || mode;
  const cls = `env-log-guide env-guide-${mode}`;
  const bar = '════════════════════════════════════════';
  envLogLine({ raw: true, msg: `\n${bar}`, msg_en: `\n${bar}`, cls });
  envLogLine({ raw: true, msg: `运行环境已应用：${labelZh}`, msg_en: `Runtime applied: ${labelEn}`, cls });
  envLogLine({ raw: true, msg: '1. 已选定环境目录，但使用前必须先安装 Tela 引擎，否则无法正常使用。', msg_en: '1. Environment directory selected. You must install the Tela engine before use.', cls });
  envLogLine({ raw: true, msg: '2. 一键下载：选择引擎版本并点击下载，会自动解压到项目引擎目录。', msg_en: '2. One-click download: pick an engine version and download; it extracts into the project engine folder automatically.', cls });
  envLogLine({ raw: true, msg: '3. 手动下载：复制文件链接可以自行下载引擎文件，建议解压到项目引擎目录（.\\engines）。', msg_en: '3. Manual download: copy the link and download the engine yourself, then extract into the project engine folder (.\\engines).', cls });
  envLogLine({ raw: true, msg: '4. 引擎是 C++ 程序，目录必须纯英文、无中文/空格，中文目录可能启动失败或读不到模型。', msg_en: '4. The engine is a C++ program: its path must be ASCII-only (no Chinese or spaces); Chinese paths may fail to launch or load models.', cls });
  envLogLine({ raw: true, msg: '5. 如果是手动安装引擎，解压后点「浏览 tela.exe」选择引擎主程序（支持嵌套文件夹，但仍需避开中文目录），或点引擎卡片右上角「刷新版本」自动识别。', msg_en: '5. For a manual install, click Browse tela.exe to pick the engine executable (nested folders OK, still avoid Chinese paths), or click Refresh version on the engine card to auto-detect.', cls });
  envLogLine({ raw: true, msg: `${bar}\n`, msg_en: `${bar}\n`, cls });
  // 展开下载面板并滚动到引擎卡片
  const dl = document.getElementById('envEngineDownloads');
  if (dl) dl.classList.remove('hidden');
  const scroll = document.getElementById('envScroll');
  const card = document.getElementById('envEngineCard');
  if (scroll && card) scroll.scrollTo({ top: Math.max(0, card.offsetTop - scroll.offsetTop - 8), behavior: 'smooth' });
  // 闪烁 5 次
  if (card) {
    card.classList.remove('env-engine-flash');
    void card.offsetWidth;
    card.classList.add('env-engine-flash');
    setTimeout(() => card.classList.remove('env-engine-flash'), 2700);
  }
}

/* 按持久化的已应用环境给卡片上色：选中卡浅色多色渐变，其余浅灰灰字 */
function envApplyAppliedStyle() {
  const wrap = document.getElementById('envWrap');
  const applied = JSON.parse(localStorage.getItem(ENV_APPLIED_KEY) || 'null');
  const mode = (applied?.user_mode || applied?.mode || (envInfo?.user_mode || '')).toLowerCase();
  const cards = document.querySelectorAll('#envWizardBody .env-opt');
  if (!wrap) return;
  wrap.classList.toggle('has-applied', !!mode);
  cards.forEach(c => {
    const hit = c.dataset.envMode === mode;
    c.classList.toggle('applied', hit);
    c.classList.toggle('faded', !!mode && !hit);
    if (hit) c.classList.add('selected');
  });
}

function envBadge(ok) {
  return ok ? `<span class="env-status-ok">${EV('✓ 可用', '✓ Available')}</span>`
            : `<span class="env-status-no">${EV('○ 未检测到', '○ Not detected')}</span>`;
}

/* 环境信息三卡片（只读展示，不再是运行环境选择器）：
   A=本程序版本  B=当前 Python 版本/来源路径  C=识别到的 ComfyUI + 一键并入附加模型目录。
   运行环境选择机制（user_mode / 应用为运行环境）已彻底移除。 */
function renderEnvWizard() {
  const body = document.getElementById('envWizardBody');
  if (!envInfo) return;
  const comfy = envInfo.comfyui?.[0];
  const ap = envInfo.active_python || {};
  const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const appVerRaw = (appStatus?.version || (window.JVMeta?.getVersion() ?? '') || '0.2.0');
  const appVer = String(appVerRaw).startsWith('v') ? appVerRaw : 'v' + appVerRaw;
  const pyVer = ap.version || '—';
  const pyPath = ap.display_path || ap.path || '';
  const pySrc = ap.portable
    ? EV('绿色版 Python（随本程序附带）', 'Portable Python (bundled)')
    : EV('系统 Python', 'System Python');
  const pyPathLabel = ap.portable
    ? EV('本程序路径', 'Program path')
    : EV('安装位置', 'Install location');

  // ComfyUI 只看「模型目录」，不再展示安装路径/可用状态，也不再当运行环境。
  const modelsDir = comfy?.models_dir || '';
  const modelsAdded = modelsDir && (appStatus?.config?.model_dirs || []).some(d => String(d).toLowerCase() === String(modelsDir).toLowerCase());
  const addBtn = modelsDir
    ? (modelsAdded
      ? `<button class="btn btn-sm" disabled>✓ ${EV('已添加', 'Added')}</button>`
      : `<button class="btn btn-sm btn-blue" onclick="envAddComfyModels()" ${envInfo.__adding ? 'disabled' : ''}>➕ ${EV('一键添加模型目录到附加目录', 'Add model folder to extra dirs')}</button>`)
    : '';
  const comfyLine = modelsDir
    ? `${EV('识别到 ComfyUI 模型目录', 'ComfyUI model folder detected')}：<code>${esc(modelsDir)}</code> ${addBtn}`
    : `${EV('未识别到 ComfyUI 模型目录', 'No ComfyUI model folder detected')} <span class="sub">${EV('（不影响使用本程序自带模型目录）', '(built-in model folder still works)')}</span>`;
  const pyLine1 = `${EV('版本', 'Version')} <b>${esc(pyVer)}</b> · ${esc(pySrc)}`;
  const pyLine2 = `${esc(pyPathLabel)}：<code>${esc(pyPath) || '—'}</code>`;

  body.innerHTML = `
    <div class="env-info-card">
      <div class="eic-block">
        <div class="eic-title"><span class="eic-ico">🟣</span>${EV('吉客视界前端版本', 'JeekVision frontend version')}</div>
        <div class="eic-body">JeekVision-H3-Tela <b class="eic-em">${esc(appVer)}</b></div>
      </div>
      <div class="eic-block">
        <div class="eic-title"><span class="eic-ico">🐍</span>${EV('Python 环境', 'Python environment')}</div>
        <div class="eic-body"><span class="eic-sub">${pyLine1}</span><span class="eic-sub">${pyLine2}</span></div>
      </div>
      <div class="eic-block">
        <div class="eic-title"><span class="eic-ico">🗂</span>${EV('ComfyUI 模型目录', 'ComfyUI model folder')}</div>
        <div class="eic-body">${comfyLine}</div>
      </div>
    </div>`;
  const cnt = document.getElementById('envDetectedCount');
  if (cnt) cnt.textContent = EV('环境信息已识别', 'Environment info detected');
}

/* 一键把识别到的 ComfyUI 模型目录并入附加模型目录（create:false 不改动其目录结构）。 */
async function envAddComfyModels() {
  const dir = envInfo?.comfyui?.[0]?.models_dir;
  if (!dir) return toast(EV('未找到 ComfyUI 模型目录', 'ComfyUI models folder not found'));
  try {
    envInfo.__adding = true;
    await apiJson('/api/model-dirs', { method: 'POST', body: JSON.stringify({ path: dir, create: false }) });
    await loadStatus();
    toast(EV('已添加到附加模型目录', 'Added to extra model dirs'));
  } catch (e) { toast(e.message); }
  finally { envInfo.__adding = false; renderEnvWizard(); }
}

async function loadEnvWizard() {
  const body = document.getElementById('envWizardBody');
  body.innerHTML = `<div class="sub">${EV('正在检测本机环境...', 'Detecting local environment...')}</div>`;
  try {
    envInfo = await apiJson('/api/env/detect');
    // 首次识别结果写缓存，之后进入环境管理直接复用，不再重复扫描
    try { localStorage.setItem(ENV_SCAN_CACHE_KEY, JSON.stringify(envInfo)); } catch {}
    renderEnvWizard();
    envSetRefreshLabel();
    const cnt = document.getElementById('envDetectedCount');
    if (cnt) cnt.textContent = EV('环境信息已识别', 'Environment info detected');
    envRefreshEngineCard();
    envRefreshHwInfo();
  } catch (err) {
    body.innerHTML = '<div class="sub" style="color:var(--red);">' + escHtml(err.message) + '</div>';
  }
}

/* ---------- environment check + one-click repair ---------- */
let envCheckItems = [];
let envRepairCursor = 0;
let envRepairTimer = null;
let envCheckFromEngine = false;   // 面板由「引擎识别成功」自动弹出，还是用户手动点检测
let envRepairAfterCheck = false;  // 补齐完成后是否回到面板显示「环境完整」并弹恭喜窗
let envRepairRunning = false;     // 补齐/下载依赖进行中：此时点检测不得误判「环境已准备好」

function envLogLine(line) {
  const box = document.getElementById('envLog');
  if (!box) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const span = document.createElement('span');
  if (line.cls) span.className = line.cls;
  // 后端日志带 msg_en（中英一比一）。中英原文都存进 data 属性，切语言时整体重绘。
  const zh = String(line.msg ?? '');
  const en = String(line.msg_en ?? zh);
  span.setAttribute('data-zh', zh);
  span.setAttribute('data-en', en);
  span.setAttribute('data-raw', line.raw ? '1' : '0');
  span.setAttribute('data-time', String(line.t ?? ''));
  span.textContent = _jpLogText(zh, en, line.raw, line.t) + '\n';
  box.appendChild(span);
  if (near) box.scrollTop = box.scrollHeight;
}

/* 顶部「环境检测」按钮：弹出浮动面板显示检测结果（不再写日志） */
function envOpenCheckModal() {
  envCheckFromEngine = false;
  document.getElementById('envCheckModal')?.classList.add('open');
  envRunCheck();
}
function closeEnvCheckModal() {
  document.getElementById('envCheckModal')?.classList.remove('open');
}
/* 引擎识别成功后：自动弹出同一个检测面板，跑一次检测 */
function envCheckAfterEngine() {
  envCheckFromEngine = true;
  document.getElementById('envCheckModal')?.classList.add('open');
  envRunCheck();
}

async function envRunCheck() {
  const status = document.getElementById('envCheckStatus');
  const list = document.getElementById('envCheckList');
  const actions = document.getElementById('envCheckActions');
  if (status) { status.className = 'env-check-status'; status.textContent = EV('正在检测本机依赖…', 'Checking local dependencies...'); }
  if (list) list.innerHTML = '';
  if (actions) actions.innerHTML = '';
  try {
    const res = await apiJson('/api/env/check');
    envRepairRunning = !!res.repair_running;
    envCheckItems = res.items || [];
    if (list) {
      const en = window.I18n?.language === 'en';
      list.innerHTML = envCheckItems.map(x =>
        `<div class="env-check-row"><span class="ecr-ico">${x.ok ? '✅' : '❎'}</span>` +
        `<span><span class="ecr-name">${escHtml(en && x.name_en ? x.name_en : x.name)}</span>：<span class="ecr-detail">${escHtml(en && x.detail_en ? x.detail_en : x.detail)}${x.fixable && !x.ok ? EV('（可自动补齐）', ' (auto-fixable)') : ''}</span></span></div>`
      ).join('');
    }
    // 可补齐的缺失项才需要「一键补齐」；引擎/显卡等 fixable=false 的项不阻塞进主界面
    const fixableMissing = envCheckItems.filter(x => x.fixable && !x.ok);
    envRenderCheckResult(fixableMissing.length);
  } catch (e) {
    if (status) { status.className = 'env-check-status missing'; status.textContent = EV('检测失败：', 'Check failed: ') + e.message; }
  }
  await envRefreshEngineCard();
}

/* 按缺失数量渲染面板状态文案与按钮（每个状态只留一个主按钮）
   missing=0 → 环境完整：给「我知道了」按钮（引擎识别触发时自动弹恭喜窗）
   missing>0 → 使用前还需补全缺失依赖，给「一键补齐缺失依赖」按钮 */
function envRenderCheckResult(missingCount) {
  const status = document.getElementById('envCheckStatus');
  const actions = document.getElementById('envCheckActions');
  // 补齐任务还在跑（下载依赖未完成）：即使此刻检测显示齐全，也不能弹「环境已准备好」。
  if (envRepairRunning) {
    if (status) {
      status.className = 'env-check-status';
      status.textContent = EV('⏳ 依赖正在安装/下载中，检测可能尚未反映最新状态。请等待补齐完成后再检测。',
                              '⏳ Dependencies are being installed/downloaded; this check may not reflect the final state. Wait for repair to finish, then check again.');
    }
    if (actions) actions.innerHTML =
      `<button class="btn btn-sm" onclick="closeEnvCheckModal()">${EV('稍后再说', 'Later')}</button>`;
    return;
  }
  if (missingCount > 0) {
    if (status) {
      status.className = 'env-check-status missing';
      status.textContent = EV(`⚠ 环境检测完成：还有 ${missingCount} 项依赖未就绪。使用前还需补全缺失依赖程序，点击下方「一键补齐缺失依赖」自动安装。`,
                              `⚠ Environment check complete: ${missingCount} dependencies are not ready. Click "Install missing dependencies" below to install them automatically before use.`);
    }
    if (actions) actions.innerHTML =
      `<button class="btn btn-primary btn-sm" onclick="envRepairFromCheck()">🔧 ${EV('一键补齐缺失依赖', 'Install missing dependencies')}</button>`;
  } else {
    if (status) {
      status.className = 'env-check-status complete';
      status.textContent = EV('✅ 环境检测完成：环境完整，所有依赖已就绪，可以直接开始使用。', '✅ Environment check complete: everything is ready. You can start using it now.');
    }
    if (actions) actions.innerHTML =
      `<button class="btn btn-primary btn-sm" onclick="closeEnvCheckModal()">✅ ${EV('我知道了', 'Got it')}</button>`;
    // 环境检测全绿：立即同步前端就绪态并显示环境管理右上角关闭按钮（避免首次启动后再进环境管理卡死）。
    envMarkReady();
    // 引擎识别触发的场景：环境已完整 → 直接弹恭喜窗进主界面
    if (envCheckFromEngine) setTimeout(() => envEnterFromCheck(), 350);
  }
}

/* 引擎识别触发时自动弹恭喜窗（确认后关掉环境管理回主 UI） */
function envEnterFromCheck() {
  envShowSuccessModal({ version: (envInfo?.engine_version || '') });
}

/* 面板里点「一键补齐缺失依赖」：关闭面板 → 后台补齐 → 日志刷进度 → 成功后回面板显示完整并弹恭喜窗 */
async function envRepairFromCheck() {
  envRepairAfterCheck = true;
  closeEnvCheckModal();
  await envRunRepair();
}

function envShowEngineDownloads() {
  const box = document.getElementById('envEngineDownloads');
  if (box) box.classList.toggle('hidden');
}

async function envRefreshHwInfo() {
  const box = document.getElementById('envHwBox');
  if (!box) return;
  try {
    const s = await apiJson('/api/status');
    const e = s.env || {};
    const g = (e.gpus || [])[0] || {};
    const nv = navigator.userAgent.includes('Windows') ? 'Windows' : (navigator.platform || EV('未知系统', 'Unknown OS'));
    const cpuName = e.cpu_name || '';
    const cpuCores = e.cpu_cores || 0;
    const gpu = g.name || g.gpu_name || EV('未检测到 NVIDIA GPU', 'No NVIDIA GPU detected');
    const cc = g.gpu_cc || g.compute_capability || g.cc || '';
    const vram = g.vram_total_gb || g.memory_total_gb || 0;
    const ram = e.ram_total_gb || 0;
    const driver = g.driver_version || e.driver || '';
    // tela 引擎自带 CUDA 运行库，系统无需另装 CUDA。这里只表达「显卡支持哪个 tela 引擎 CUDA 版本」。
    const ccNum = parseInt(String(cc), 10) || 0;
    const cudaSupport = ccNum === 75
      ? EV('20 系显卡引擎（sm75）', 'RTX 20-series engine (sm75)')
      : ccNum >= 80
        ? EV('CUDA 13.4 / 12.8', 'CUDA 13.4 / 12.8')
        : EV('按驱动选择引擎版本', 'Pick engine build by driver');
    const cpuLine = `<div>🖥 ${EV('CPU', 'CPU')}：<b>${escHtml(cpuName || EV('未检测到', 'Not detected'))}</b>${cpuCores ? ` · ${cpuCores}${EV('核', ' cores')}` : ''}　💾 ${EV('内存', 'RAM')}：<b>${Number(ram).toFixed(1)} GB</b></div>`;
    const gpuLine = `<div>🎮 ${EV('显卡', 'GPU')}：<b>${escHtml(gpu)}</b>${cc ? ` <span class="sub">sm_${escHtml(String(cc))}</span>` : ''} · ${EV('显存', 'VRAM')} <b>${Number(vram).toFixed(1)} GB</b>${driver ? ` · ${EV('驱动', 'Driver')} <b>${escHtml(String(driver))}</b>` : ''} · <span class="sub" data-tip="${EV('引擎内置 CUDA 运行库，系统无需单独安装 CUDA；此处仅表示显卡驱动可运行的引擎 CUDA 版本。', 'The engine bundles its CUDA runtime; no system-wide CUDA install is needed. This only shows which engine CUDA builds the GPU driver can run.')}">${EV('支持 tela', 'tela build')} <b>${cudaSupport}</b></span></div>`;
    box.innerHTML =
      `<div>${EV('操作系统', 'OS')}：<b>${escHtml(nv)}</b>　${EV('浏览器', 'Browser')}：<b>${escHtml(navigator.userAgent.match(/(Edge|Chrome|Firefox)\/[\d.]+/)?.[0] || EV('未知', 'Unknown'))}</b></div>` +
      cpuLine + gpuLine;
  } catch (err) {
    box.textContent = EV('读取失败：', 'Read failed: ') + err.message;
  }
}

async function envRefreshEngineCard() {
  try {
    const info = await apiJson('/api/env/engine/info');
    const input = document.getElementById('envTelaExeInput');
    if (input && !input.value.trim()) input.value = info.exe || '';
    const badge = document.getElementById('envTelaBadge');
    if (badge) {
      badge.textContent = info.missing ? EV('未安装', 'Not installed') : (info.version ? 'v' + info.version : EV('已就绪', 'Ready'));
      badge.className = 'badge' + (info.missing ? ' b-red' : ' b-green');
    }
    // 下载面板锁定的适配版本（来自后端 BEST_TELA_VERSION，单一来源）。
    if (info.pinned_version) {
      ['envPinVer134', 'envPinVer128', 'envPinVerNote'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = 'v' + info.pinned_version;
      });
    }
    const box = document.getElementById('envTelaBox');
    if (box) {
      const v = info.version ? 'v' + info.version : EV('未知版本', 'Unknown version');
      const disk = info.missing
        ? `<span style="color:var(--red);font-weight:700;">✗ ${EV('找不到 tela.exe', 'tela.exe not found')}</span>`
        : `<span style="color:var(--green);font-weight:700;">✓ ${escHtml(info.exe)}</span>`;
      const sm75Now = !!(info.engine_profile && info.engine_profile.sm75);
      const cudaTip = sm75Now
        ? EV('当前为 20 系显卡引擎（sm75，基于官方 tela v0.6.3 / CUDA 13.4 编译），适用于 RTX 20 系显卡；官方预编译包未编入 sm_75 内核，需驱动 R580+。', 'Currently the RTX 20-series engine (sm75, built from official tela v0.6.3 / CUDA 13.4) for RTX 20-series GPUs; official prebuilt packages omit the sm_75 kernel, driver R580+ required.')
        : info.cuda_variant === 'cu128'
          ? EV('当前为 CUDA 12.8 构建，驱动 R570+ 可用，适用于 RTX 30/40/50 系（不含 20 系：官方包未编 sm_75 内核）。', 'CUDA 12.8 build, driver R570+, for RTX 30/40/50-series (not 20-series: official builds omit sm_75).')
          : info.cuda_variant === 'cu134'
            ? EV('当前为 CUDA 13.4 构建，需驱动 R580+，适用于 RTX 30/40/50 系（不含 20 系：官方包未编 sm_75 内核）。', 'CUDA 13.4 build, requires driver R580+, for RTX 30/40/50-series (not 20-series: official builds omit sm_75).')
            : EV('引擎版本信息未知。20 系显卡需用 20 系显卡引擎（sm75，官方包未编 sm_75 内核）；30~50 系按驱动选 CUDA 13.4（R580+）或 CUDA 12.8（R570+）。', 'Engine version unknown. RTX 20-series needs the sm75 engine (official builds omit the sm_75 kernel); 30-50-series pick CUDA 13.4 (R580+) or CUDA 12.8 (R570+) by driver.');
      const gpuTip = cudaTip;
      box.innerHTML = `<div>${EV('引擎版本', 'Engine version')}：<b>${v}</b>${info.custom ? ` <span class="sub">${EV('（手动指定）', '(manually set)')}</span>` : ''}</div>` +
        `<div>${EV('路径', 'Path')}：${disk}</div><div class="sub" style="line-height:1.6;">${gpuTip}</div>`;
    }
    const warn = document.getElementById('envPathWarn');
    if (warn) {
      const bad = info.unsafe_path || info.project_unsafe_path;
      warn.classList.toggle('hidden', !bad);
      if (bad) warn.innerHTML = EV('⚠️ 检测到程序或引擎路径含中文 / 空格 / 特殊符号 / 中文标点。', '⚠️ Program or engine path contains Chinese characters / spaces / special symbols.') +
        '<br>' + EV('tela 在这些目录下可能出现启动失败或模型读取异常，请把程序与引擎移动到<b>纯英文、无空格</b>的目录（例如 <code>E:\\JeekVision-H3-Tela\\</code>）。', 'tela may fail to start or load models in such paths. Move the app and engine to an <b>ASCII-only, space-free</b> folder (e.g. <code>E:\\JeekVision-H3-Tela\\</code>).');
    }
    const cand = document.getElementById('envTelaCandidates');
    if (cand) {
      const list = info.candidates || [];
      cand.innerHTML = list.length
        ? EV('项目内检测到引擎：', 'Engines detected in project: ') + list.map(c => `<button class="btn btn-sm" onclick="envPickTelaPath(${JSON.stringify(c.path).replace(/"/g, '&quot;')})">${escHtml(c.version || '?')} · ${escHtml(c.path)}</button>`).join(' ')
        : EV('项目内未检测到其他引擎，可通过「浏览 tela.exe」手动指定（支持嵌套目录，路径请勿含中文）。', 'No other engines detected in the project. Use Browse tela.exe to specify one manually (nested folders OK, avoid Chinese paths).');
    }
  } catch (e) { toast(e.message); }
}

async function envPickTelaPath(p) {
  const input = document.getElementById('envTelaExeInput');
  if (input) input.value = p;
  await envApplyTelaPath();
}

async function envApplyTelaPath() {
  const input = document.getElementById('envTelaExeInput');
  const p = (input?.value || '').trim();
  try {
    await apiJson('/api/env/engine/path', { method: 'POST', body: JSON.stringify({ exe_path: p }) });
    toast(EV('引擎路径已锁定', 'Engine path locked'));
    await envRefreshEngineCard();
    await loadStatus();
    // 识别成功 → 弹环境检测面板：有缺失提示补齐，齐全则进主界面
    try {
      const info = await apiJson('/api/env/engine/info');
      if (info && !info.missing && info.version) envCheckAfterEngine();
    } catch {}
  } catch (e) { toast(e.message); }
}

async function envResetTelaPath() {
  try {
    await apiJson('/api/env/engine/path', { method: 'POST', body: JSON.stringify({ exe_path: '' }) });
    const input = document.getElementById('envTelaExeInput');
    if (input) input.value = '';
    toast(EV('已恢复项目内默认引擎', 'Restored default in-project engine'));
    await envRefreshEngineCard();
    await loadStatus();
  } catch (e) { toast(e.message); }
}

/* 手动装好引擎后刷新版本：后端重新扫描项目内 tela.exe 并清 doctor 缓存，免浏览选择。
   不做额外引导；实际使用仍建议点「浏览 tela.exe」以兼容嵌套目录（路径勿含中文）。 */
async function envRescanEngine() {
  try {
    const info = await apiJson('/api/env/engine/rescan', { method: 'POST' });
    const input = document.getElementById('envTelaExeInput');
    if (input && !input.value.trim() && info.exe) input.value = info.exe;
    await envRefreshEngineCard();
    toast(info.missing ? EV('仍未识别到引擎，请确认已解压 tela.exe（可点浏览选择）', 'Engine still not detected. Make sure tela.exe is extracted (or click Browse).') : EV(`已识别引擎 v${info.version || '?'}（路径请避开中文目录）`, `Engine v${info.version || '?'} detected (avoid Chinese paths)`));
    if (!info.missing && info.version) envCheckAfterEngine();
  } catch (e) { toast(e.message); }
}

/* 打开引擎手动安装目录（engines/），目录内附《引擎安装说明.txt》。 */
async function envOpenInstallDir(variant) {
  try {
    const r = await apiJson('/api/env/open-install-dir', { method: 'POST', body: JSON.stringify({ variant: variant || 'cu134' }) });
    toast(EV('已打开引擎安装目录：', 'Opened engine install folder: ') + (r.install_dir || ''));
  } catch (e) { toast(e.message); }
}

let envEngCursor = 0;
let envEngTimer = null;

// CUDA 版本切换标签：切换下方对应面板（复用项目 .seg 标签风格）。
function envSwitchCudaTab(variant) {
  document.querySelectorAll('#envEngineCudaSeg .seg-item').forEach(b => b.classList.toggle('active', b.dataset.cuda === variant));
  document.querySelectorAll('.env-cuda-pane').forEach(p => p.classList.toggle('hidden', p.dataset.cudaPane !== variant));
}

// 复制引擎下载地址到剪贴板，成功有 toast 提示。
async function envCopyEngineLink(variant, source) {
  try {
    const r = await apiJson(`/api/env/engine/download-url?variant=${encodeURIComponent(variant)}&source=${encodeURIComponent(source)}`);
    const url = r.url || '';
    if (!url) throw new Error(EV('未获取到下载地址', 'No download URL available'));
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } finally { ta.remove(); }
    }
    toast(source === 'proxy' ? EV('gh-proxy 加速链接已复制', 'gh-proxy accelerated link copied')
      : source === 'pan' ? EV('网盘分享链接已复制', 'Pan share link copied')
      : EV('GitHub 下载链接已复制', 'GitHub download link copied'));
  } catch (e) { toast(e.message); }
}

// 在新标签页打开引擎下载页（sm75 网盘分享等）：地址统一从后端取。
async function envOpenEngineLink(variant) {
  try {
    const r = await apiJson(`/api/env/engine/download-url?variant=${encodeURIComponent(variant)}&source=pan`);
    const url = r.url || '';
    if (!url) throw new Error(EV('未获取到下载地址', 'No download URL available'));
    window.open(url, '_blank', 'noopener');
  } catch (e) { toast(e.message); }
}

async function envEngineDownload(variant, useProxy = false) {
  try {
    await apiJson('/api/env/engine/download/start', { method: 'POST', body: JSON.stringify({ variant, use_proxy: !!useProxy }) });
    envEngCursor = 0;
    // 两处「切换源 + 停止」按钮同时显示（引擎卡片区 + 日志框头部）。
    ['envEngineDlSwitch', 'envEngineDlStop', 'envLogSwitchDl', 'envLogStopDl'].forEach(id => document.getElementById(id)?.classList.remove('hidden'));
    const dlName = variant === 'sm75' ? EV('20 系显卡引擎', 'RTX 20-series engine') : (variant === 'cu12' ? 'CUDA 12.8' : 'CUDA 13.4');
    envLogLine({ t: new Date().toTimeString().slice(0, 8), msg: `开始下载 ${dlName} 引擎包，将并行测速 5 个源并选最快…`, msg_en: `Downloading ${dlName} engine package; testing 5 sources in parallel and picking the fastest...` });
    if (envEngTimer) clearInterval(envEngTimer);
    envEngTimer = setInterval(envPollEngineDl, 600);
    envPollEngineDl();
  } catch (e) { toast(e.message); }
}

async function envEngineDownloadStop() {
  try {
    await apiJson('/api/env/engine/download/stop', { method: 'POST' });
    toast(EV('已停止下载并清理碎片文件', 'Download stopped and partial files cleaned'));
  } catch (e) { toast(e.message); }
}

async function envEngineDownloadSwitch() {
  try {
    await apiJson('/api/env/engine/download/switch', { method: 'POST' });
    toast(EV('正在中断当前源，切换到下一个测速源…', 'Interrupting current source, switching to the next...'));
  } catch (e) { toast(e.message); }
}

// 引擎安装成功后，用户选择保留或永久删除带版本后缀的压缩包。
async function envDecideArchive(keep) {
  try {
    const r = await apiJson('/api/env/engine/download/archive-decision', {
      method: 'POST', body: JSON.stringify({ keep: !!keep })
    });
    const ask = document.getElementById('envArchiveAsk');
    if (ask) ask.classList.add('hidden');
    const en = window.I18n?.language === 'en';
    if (keep) toast(en ? 'Installer kept' : '压缩包已保留');
    else toast(r.removed
      ? (en ? 'Installer permanently deleted (not to Recycle Bin)' : '压缩包已永久删除（未进回收站）')
      : (en ? 'Nothing to delete' : '没有可删除的压缩包'));
    envLogLine({ raw: true, msg: keep
      ? '📦 已保留安装包'
      : '🗑 已永久删除安装包（不进回收站）', cls: 'info' });
  } catch (e) { toast(e.message); }
}

function envRenderEngineDlProgress(s) {
  const wrap = document.getElementById('envDlProgressWrap');
  const bar = document.getElementById('envDlProgressBar');
  const txt = document.getElementById('envDlProgressTxt');
  if (!wrap) return;
  const active = !!s.running;
  wrap.hidden = !active;
  if (!active) return;
  const mb = n => (Number(n) || 0) / 1024 / 1024;
  const pct = Math.min(100, Number(s.percent) || 0);
  if (bar) bar.style.width = `${pct}%`;
  const threads = Math.max(1, Number(s.threads) || 1);
  const en = window.I18n?.language === 'en';
  const srcTip = Number(s.source_total) > 0 ? (en ? ` · src${s.source_index}/${s.source_total}` : ` · 源${s.source_index}/${s.source_total}`) : '';
  if (txt) {
    txt.innerHTML = `<span class="p1">${esc(s.current_file || EV('Tela 引擎包', 'Tela engine package'))}</span>` +
      `<span class="p2">${esc(s.phase || EV('下载中', 'Downloading'))}${srcTip} · ${Number(s.total_bytes) > 0
        ? `${mb(s.done_bytes).toFixed(0)} / ${mb(s.total_bytes).toFixed(0)} MB · ${pct.toFixed(1)}%`
        : `${mb(s.done_bytes).toFixed(0)} MB · ${EV('总大小未知', 'total size unknown')}`} · ${mb(s.speed).toFixed(1)} MB/s · ${threads} ${en ? 'threads' : EV('线程', 'threads')}</span>`;
  }
}

async function envPollEngineDl() {
  try {
    const s = await apiJson('/api/env/engine/download/status?since=' + envEngCursor);
    envEngCursor = s.log_cursor || 0;
    (s.logs || []).forEach(envLogLine);
    envRenderEngineDlProgress(s);
    // 引擎安装成功且后端在等用户决定压缩包去留 → 显示询问卡片。
    const ask = document.getElementById('envArchiveAsk');
    if (ask) {
      if (!s.running && s.done_status === 'success' && s.await_archive_choice) {
        const name = s.archive_name || ((window.I18n?.language === 'en') ? 'engine package' : '引擎安装包');
        const askTxt = document.getElementById('envArchiveAskTxt');
        if (askTxt) askTxt.textContent = (window.I18n?.language === 'en')
          ? `New engine installed. Keep the downloaded archive ${name}? (Delete = permanent, not to Recycle Bin)`
          : `新版引擎已安装完成。下载的安装包 ${name} 是否保留？（删除为永久删除，不进回收站）`;
        ask.classList.remove('hidden');
      } else if (s.running) {
        ask.classList.add('hidden');
      }
    }
    if (!s.running && s.done_status && s.done_status !== 'idle') {
      if (envEngTimer) { clearInterval(envEngTimer); envEngTimer = null; }
      ['envEngineDlSwitch', 'envEngineDlStop', 'envLogSwitchDl', 'envLogStopDl'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
      envRefreshEngineCard();
    }
  } catch (e) { /* keep polling */ }
}

async function envRunRepair() {
  if (!envCheckItems.length) {
    const box = document.getElementById('envLog');
    if (box) box.textContent = '';
    try {
      const res = await apiJson('/api/env/check');
      envCheckItems = res.items || [];
      const en = window.I18n?.language === 'en';
      envCheckItems.forEach(x => envLogLine({ t: '  ', msg: `${x.ok ? '✅' : '❎'} ${en && x.name_en ? x.name_en : x.name}：${en && x.detail_en ? x.detail_en : x.detail}` }));
    } catch (e) { return toast(e.message); }
  }
  try {
    await apiJson('/api/env/repair/start', { method: 'POST', body: JSON.stringify({ items: envCheckItems }) });
    envRepairRunning = true;
    envRepairCursor = 0;
    document.getElementById('envRepairStop')?.classList.remove('hidden');
    if (envRepairTimer) clearInterval(envRepairTimer);
    envRepairTimer = setInterval(envPollRepair, 600);
    envPollRepair();
  } catch (e) { toast(e.message); }
}

/* 补齐/下载依赖的进度条：复用环境日志区顶部进度条（引擎下载也用它）。
   后端 env_fix 在下载 ffmpeg/ffprobe 时上报 progress，这里按语言渲染。 */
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
function stOnLatentMode() {
  const mode = (document.getElementById('stLatentMode')?.value || '').trim();
  const split = document.getElementById('stLatentSplitRow');
  const stepsR = document.getElementById('stLatentStepsRow');
  const refine = document.getElementById('stLatentRefineRow');
  const hint = document.getElementById('stLatentHint');
  if (split) split.style.display = (mode === 'split') ? '' : 'none';
  if (stepsR) stepsR.style.display = (mode === 'split') ? '' : 'none';
  if (refine) refine.style.display = (mode === 'refine' || mode === 'upscale') ? '' : 'none';
  const dnF = document.getElementById('stLatentDnField');
  const stF = document.getElementById('stLatentStepsField');
  const upF = document.getElementById('stLatentUpsScaleField');
  if (dnF) dnF.style.display = (mode === 'refine') ? '' : 'none';
  if (stF) stF.style.display = (mode === 'refine') ? '' : 'none';
  if (upF) upF.style.display = (mode === 'upscale') ? '' : 'none';
  // 二级联动：模式变了就按新类型重填模型下拉（SelfLift 系 / TaoMate 专用）。
  if (typeof stFillLatentModels === 'function') stFillLatentModels();
  if (mode === 'split') {
    if (hint) hint.textContent = '*二采与长视频分段、DWD、重绘、音频片段锁互斥。官方示例：960×544 打底 6 步 → 抬升 1920×1088 收尾 2 步（总步数设 8）。';
    stOnLatentSteps();
  } else if (mode === 'refine') {
    if (hint) hint.textContent = '*TaoMate RefVSR latent 精修：对生成结果做 latent 域 2K 抬升 + Euler 精修（音频锁定），比像素超分更省显存。';
  } else if (mode === 'upscale') {
    if (hint) hint.textContent = '*单次抬升：生成打底后用训练过的 3D 卷积网络把 latent 放大再解码（是生成新细节，不是像素拉伸插值），但不再跑高分辨率去噪收尾，细节上限低于二采 split。省时、可与长视频分段同用；追求清晰度请用二采。';
  } else {
    if (hint) hint.textContent = '*0.5.24 SelfLift 二采：先在低分辨率打底、把 latent 抬升到目标分辨率再收尾，省显存又提速。需 tela 0.5.24+ 及对应上采样器模型。';
  }
  stRefreshLatentHint();
  stOnCompatChange();
}
// *缺模型识别：文案跟着「当前模式 + 实际选中模型」走，不再写死 SelfLift 3D。
// 模式切换、模型切换、快照恢复后都调它，保证提示与实际选择一致。
function stRefreshLatentHint() {
  const hint = document.getElementById('stLatentHint');
  const mode = (document.getElementById('stLatentMode')?.value || '').trim().toLowerCase();
  if (!hint) return;
  if (mode) {
    const lm = stLatentModelState();
    if (!lm.installed) {
      const what = lm.needName || (mode === 'refine' ? 'TaoMate 上采样器' : '对应 latent 上采样器');
      hint.textContent = `⚠ 本机未安装「${what}」，生成会被拦截。请先到「模型管理 → Latent 放大（二采）」下载，或把模式设为「关闭」。`;
      hint.style.color = 'var(--err, #dc2626)';
      return;
    }
  }
  hint.style.color = '';
}
function stOnLatentModelChange() {
  stRefreshLatentHint();
  stOnCompatChange();
}
// *快照恢复专用：把快照里存的二采模型值喂给动态下拉，再跑一次完整模式联动。
// 由 wfApplyControls 在回填后统一调用；平时不触发，避免覆盖用户正在编辑的选择。
function stRestoreLatentFromSnapshot(map) {
  const modeEl = document.getElementById('stLatentMode');
  if (!modeEl) return;
  const raw = (map && map.stLatentModel) ? map.stLatentModel : null;
  const want = raw && Object.prototype.hasOwnProperty.call(raw, 'v') ? String(raw.v || '') : '';
  // stOnLatentMode 内部会 stFillLatentModels() 用 select 当前值作 keep；
  // 先把快照模型值设回去（此时 option 可能尚未按本模式生成，先记在 data 上兜底）。
  const sel = document.getElementById('stLatentModel');
  if (sel) sel.dataset.restoreValue = want;
  stOnLatentMode();
  if (sel) {
    // 若选项里存在快照值则恢复它（matched_file 优先），否则保留「自动」。
    const target = want && [...sel.options].some(o => o.value === want) ? want : '';
    sel.value = target;
    delete sel.dataset.restoreValue;
  }
  // 模型值定了再刷一次缺装提示，文案跟实际选中模型走。
  if (typeof stRefreshLatentHint === 'function') stRefreshLatentHint();
}
function stOnLatentSteps() {
  const s1 = Number(document.getElementById('stLatentS1')?.value) || 6;
  const s2 = Number(document.getElementById('stLatentS2')?.value) || 2;
  const stepsSel = document.getElementById('stSteps');
  const tip = document.getElementById('stLatentHint');
  if (tip && document.getElementById('stLatentMode')?.value === 'split') {
    tip.dataset.needSteps = String(s1 + s2);
    tip.textContent = `*二采要求总步数 = S1+S2 = ${s1}+${s2} = ${s1 + s2}。当前采样步数 ${stepsSel?.value || '自动'}，请把「采样步数」设为 ${s1 + s2}。`;
  }
}
// *二采尺寸三联动：画布宽高=一采；倍数 / 二采宽 / 二采高三处互相换算。
// 输入中只联动「其它两个框」，绝不写回正在编辑的框（否则数字边打边被锁定，没法输入）；
// 失焦时才把当前框 32 对齐 / 倍数 1 位小数，并做一次完整联动。画布 stOnSizeManual/stOnSizeSnap 同款手感。
function stLatentSnap32(n) { return Math.max(64, Math.round(Number(n) / 32) * 32); }
function stOnLatentScaleInput(source) {
  const { w: bw, h: bh } = stGetSize();
  const scaleEl = document.getElementById('stLatentScale');
  const wEl = document.getElementById('stLatentLiftW');
  const hEl = document.getElementById('stLatentLiftH');
  if (!scaleEl || !wEl || !hEl || !(bw > 0) || !(bh > 0)) return;
  if (source === 'scale') {
    const raw = parseFloat(scaleEl.value);
    if (!Number.isFinite(raw) || raw <= 0) return;   // 输入中途的 "1." / 空 不处理
    const m = Math.max(1, Math.min(8, raw));
    wEl.value = String(stLatentSnap32(bw * m));
    hEl.value = String(stLatentSnap32(bh * m));
  } else if (source === 'w') {
    const raw = parseFloat(wEl.value);
    if (!Number.isFinite(raw) || raw <= 0) return;
    const m = Math.max(1, Math.min(8, +(raw / bw).toFixed(1)));
    scaleEl.value = String(m);
    hEl.value = String(stLatentSnap32(bh * m));
  } else if (source === 'h') {
    const raw = parseFloat(hEl.value);
    if (!Number.isFinite(raw) || raw <= 0) return;
    const m = Math.max(1, Math.min(8, +(raw / bh).toFixed(1)));
    scaleEl.value = String(m);
    wEl.value = String(stLatentSnap32(bw * m));
  }
  stOnCompatChange();
}
function stOnLatentScale(source) {
  const { w: bw, h: bh } = stGetSize();
  const scaleEl = document.getElementById('stLatentScale');
  const wEl = document.getElementById('stLatentLiftW');
  const hEl = document.getElementById('stLatentLiftH');
  if (!scaleEl || !wEl || !hEl || !(bw > 0) || !(bh > 0)) return;
  if (source === 'scale') {
    const m = Math.max(1, Math.min(8, Number(scaleEl.value) || 2));
    scaleEl.value = String(+m.toFixed(1));
    wEl.value = String(stLatentSnap32(bw * m));
    hEl.value = String(stLatentSnap32(bh * m));
  } else if (source === 'w') {
    const nw = stLatentSnap32(Number(wEl.value) || bw * 2);
    const m = Math.max(1, Math.min(8, +(nw / bw).toFixed(1)));
    wEl.value = String(nw);
    scaleEl.value = String(m);
    hEl.value = String(stLatentSnap32(bh * m));
  } else if (source === 'h') {
    const nh = stLatentSnap32(Number(hEl.value) || bh * 2);
    const m = Math.max(1, Math.min(8, +(nh / bh).toFixed(1)));
    hEl.value = String(nh);
    scaleEl.value = String(m);
    wEl.value = String(stLatentSnap32(bw * m));
  }
  stOnCompatChange();
}

// 文件名落盘预览：与后端 render_output_name 同款规则，按当前页/分辨率/时长/种子实时渲染示例。
function stOnNameTemplate() {
  const inp = document.getElementById('stNameTemplate');
  const out = document.getElementById('stNamePreview');
  if (!inp || !out) return;
  const isEn = window.I18n?.language === 'en';
  const prefix = isEn ? 'Output preview: ' : '落盘预览：';
  const tpl = (inp.value || '').trim()
    .replace(/｛/g, '{').replace(/｝/g, '}').replace(/\{随机种子\}|\{种子\}/g, '{seed}');
  if (!tpl) { out.textContent = prefix + (isEn ? 'default file name' : '使用默认文件名'); return; }
  const isImg = (typeof task !== 'undefined' && task === 'image');
  const d = new Date();
  const p2 = n => String(n).padStart(2, '0');
  const ts = p2(d.getMonth() + 1) + p2(d.getDate()) + '_' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
  const w = Number(document.getElementById('stWidth')?.value) || 1312;
  const h = Number(document.getElementById('stHeight')?.value) || 736;
  const mpRaw = document.getElementById('stMp')?.value || '';
  const mpTag = (mpRaw && mpRaw !== 'custom') ? String(Number(mpRaw)) : String(+(w * h / 1e6).toFixed(2));
  const size = `${mpTag}MP_${w}x${h}`;
  const secRaw = parseFloat(document.getElementById('stSeconds')?.value);
  const sec = (!isImg && Number.isFinite(secRaw)) ? String(+secRaw.toFixed(3)) : '';
  const isSwap = (typeof task !== 'undefined' && task === 'swap');
  const seedEl = document.getElementById(isImg ? 'stImgSeed' : isSwap ? 'jvSwSeed' : 'stSeed');
  const seedRaw = parseInt(seedEl?.value, 10);
  const isRandomSeed = !(Number.isFinite(seedRaw) && seedRaw >= 0);
  const seed = isRandomSeed ? '1234567890' : String(seedRaw);
  const label = isRandomSeed
    ? (isEn ? 'Output preview (sample seed): ' : '落盘预览（随机种子示例）：')
    : prefix;
  const type = isImg ? 'img' : 'vid';
  const ext = isImg ? '.png' : '.mp4';
  let name;
  try {
    const t = sec ? tpl : tpl.replace(/[_.\-\s]*\{sec\}s?/g, '');
    name = t.replace(/\{(ts|size|sec|seed|type)\}/g, (_, k) => ({ ts, size, sec, seed, type }[k]));
  } catch (_) { name = tpl; }
  let stem = name.toLowerCase().endsWith(ext) ? name.slice(0, -ext.length) : name;
  stem = stem.replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '');
  out.textContent = label + ((stem || 'default').slice(0, 120) + ext);
}

// 放大器选择联动：RelayVSR 只 x2/x4（下拉），SeedVR2 3B/7B 任意倍率（输入框）。
function stOnUpscalerChange() {
  const up = (document.getElementById('stUpscaler')?.value || '').toString().trim();
  const isRelay = up === 'RelayVSR';
  const isSeed = up.startsWith('SeedVR2');
  const scaleSel = document.getElementById('stUpscalerScale');
  const factorIn = document.getElementById('stUpscalerFactor');
  if (scaleSel) { scaleSel.style.display = isRelay ? '' : 'none'; scaleSel.disabled = !isRelay; }
  if (factorIn) { factorIn.style.display = isSeed ? '' : 'none'; factorIn.disabled = !isSeed; }
  const hint = document.getElementById('stUpscalerHint');
  if (hint) {
    const us = stUpscalerModelState();
    if (us.up && !us.installed) {
      // 🔴 选了放大但本机没装模型：明确提示不可生成、需先下载（与后端 resolve_chain_upscaler_spec 对齐）。
      hint.textContent = '⚠ 本机未安装所选放大模型，生成会被拦截。请先到「模型管理 → 高清超分」下载，或改回「不使用」。';
      hint.style.color = 'var(--err, #dc2626)';
    } else {
      hint.style.color = '';
      hint.textContent = !up
        ? 'RelayVSR 仅支持 2× / 4×（由模型决定）；SeedVR2 3B/7B 支持任意倍率。留「不使用」则不注入放大参数。'
        : isRelay
          ? 'RelayVSR 倍率由 checkpoint 决定，仅可选 2× / 4×。需先到「模型管理 → 高清超分」下载对应模型。'
          : 'SeedVR2 支持任意倍率（如 1.5 / 2 / 3），填到右侧倍率框。需先下载对应 3B/7B 模型。';
    }
  }
  stOnCompatChange();
}

// 视频页「生成后放大」所选模型在本机是否已安装（与超分页共用 catalog 的 installed 标记）。
// 未选择放大时视为可用；选了但缺模型时 installed=false，前端自检与生成入口据此拦截。
function stUpscalerModelState() {
  const up = (document.getElementById('stUpscaler')?.value || '').toString().trim();
  if (!up) return { up: '', need: '', installed: true };
  const cat = (appStatus?.models?.catalog || mgrScan?.catalog || []);
  const need = up === 'RelayVSR' ? 'relayvsr_x2_dit'
    : up === 'SeedVR2-3B' ? 'seedvr2_3b_dit'
    : up === 'SeedVR2-7B' ? 'seedvr2_7b_sharp_dit' : '';
  const installed = need ? !!(upModelById(cat, need)?.installed) : true;
  return { up, need, installed };
}

// *0.5.24 Latent 放大所选模型在本机是否已安装（按模式取默认模型；aligned 后端 _LATENT_UPSCALER_DEFAULT）。
// 关闭模式视为可用；开启但默认/所选模型缺装时 installed=false，前端自检与生成入口据此拦截。
function stLatentModelState() {
  const mode = (document.getElementById('stLatentMode')?.value || '').trim().toLowerCase();
  if (!mode) return { mode: '', model: '', need: '', needName: '', installed: true };
  const chosen = (document.getElementById('stLatentModel')?.value || '').trim();
  const cat = (appStatus?.models?.catalog || mgrScan?.catalog || []);
  const want = mode === 'refine' ? 'taomate' : 'selflift';
  const sameKind = c => c.role === 'latent_upscaler' && stLatentKindOf(c) === want;
  // 手选：value 已是本机实际文件名(matched_file/filename)，按文件名精确找到该条目。
  let item = null;
  if (chosen) {
    item = cat.find(c => sameKind(c) && (c.matched_file === chosen || c.filename === chosen || c.id === chosen));
  }
  // catalog 未预置但本机扫描到的 latent 模型（ComfyUI 自带）：先看它是否在本机列表。
  const scanned = (appStatus?.models?.available_latent_upscalers || mgrScan?.available_latent_upscalers || []);
  const localHit = chosen && scanned.some(m => String(m.filename || '').split('/').pop() === chosen);
  if (!item) {
    // 自动：取本模式第一个已装模型（下拉「自动」项走的就是这个默认）。
    item = cat.find(c => sameKind(c) && c.installed);
  }
  const need = item?.id || chosen || '';
  // needName 必须反映「本模式 + 当前选中」的真实模型；找不到时才给模式级兜底文案。
  const needName = (item && (catField(item, 'name') || item.name)) || chosen
    || (mode === 'refine' ? 'TaoMate 上采样器' : 'SelfLift 3D latent 上采样器');
  // 本机扫描命中即视为已装；否则按 catalog 条目的 installed。
  const installed = localHit ? true : !!(item && item.installed);
  return { mode, model: chosen, need, needName, installed };
}

// 生成 spec：别名 + :x<倍率>，后端按别名解析本地模型并保留倍率后缀。
function stUpscalerSpec() {
  const g = id => (document.getElementById(id)?.value ?? '').toString().trim();
  const up = g('stUpscaler');
  if (!up) return '';
  const factor = up === 'RelayVSR' ? g('stUpscalerScale').replace(/^x/i, '') : g('stUpscalerFactor');
  return up + (factor ? `:x${factor}` : '');
}

// 采集新版引擎参数：各字段缺省时由后端按引擎能力决定；ram_budget 为 auto/空时后端按物理内存自动算预算。
const ST_LATENT_SAVE_MODES = ['off', 'both', 'only'];
function stSaveLatentMode() {
  const v = Number(document.getElementById('stSaveLatentMode')?.value ?? 0);
  return ST_LATENT_SAVE_MODES[Math.max(0, Math.min(2, Number.isFinite(v) ? v : 0))];
}
function stOnSaveLatentMode() {
  const v = Number(document.getElementById('stSaveLatentMode')?.value ?? 0);
  const idx = Math.max(0, Math.min(2, Number.isFinite(v) ? v : 0));
  document.querySelectorAll('#stSaveLatentScale span').forEach((el, i) => {
    if (i === idx) el.setAttribute('data-active', '1'); else el.removeAttribute('data-active');
  });
}
// Tela 引擎硬限制：--shots 与 --decode off 互斥，多视频片段强制锁定「不保存」并给出说明。
function stSyncLatentModeByShots() {
  const wrap = document.getElementById('stSaveLatentWrap');
  const slider = document.getElementById('stSaveLatentMode');
  const hint = document.getElementById('stSaveLatentShotsHint');
  if (!wrap || !slider) return;
  const shots = !!(state.video.shotsMode || (state.video.shots || []).length > 1);
  if (shots) {
    slider.value = '0';
    slider.disabled = true;
    wrap.classList.add('disabled');
    hint?.classList.remove('hidden');
  } else {
    slider.disabled = false;
    wrap.classList.remove('disabled');
    hint?.classList.add('hidden');
  }
  stOnSaveLatentMode();
}

function stCollectCompatFields(task) {
  const g = id => (document.getElementById(id)?.value ?? '').toString().trim();
  // ControlNet 调度串 strength:start:end（0.5.20）：留空用引擎默认 1.0:0.0:1.0。
  let cnStrength = 1.0, cnStart = null, cnEnd = null;
  const sched = g('stControlnetSchedule');
  if (sched) {
    const parts = sched.split(':').map(s => s.trim()).filter(Boolean);
    const num = s => { const v = Number(s); return Number.isFinite(v) ? v : null; };
    if (parts.length >= 1 && num(parts[0]) !== null) cnStrength = num(parts[0]);
    if (parts.length >= 2 && num(parts[1]) !== null) cnStart = num(parts[1]);
    if (parts.length >= 3 && num(parts[2]) !== null) cnEnd = num(parts[2]);
  }
  // dial：逗号分隔 name[:strength[:hold]]；hold 可为 :hold 或第四段 true。
  const dials = g('stDials').split(/[,，]/).map(s => s.trim()).filter(Boolean).map(s => {
    const p = s.split(':').map(x => x.trim());
    const d = { name: p[0] };
    if (p.length >= 2 && p[1] && Number.isFinite(Number(p[1]))) d.strength = Number(p[1]);
    if (p.some(x => /^hold$/i.test(x))) d.hold = true;
    return d;
  });
  // 预览开关/尺寸按当前页面读取：图像页用图像专用控件，其它页沿用视频控件。
  const onImagePage = !!document.getElementById('stPageImage')?.classList.contains('active');
  const pvScaleId = onImagePage ? 'stImgPreviewScale' : 'stPreviewScale';
  const pvOnId = onImagePage ? 'stImgPreviewOn' : 'stPreviewOn';
  const pvModeRaw = document.getElementById(pvOnId)?.value || 'linear';
  const pvMode = ['linear', 'neural', 'off'].includes(pvModeRaw) ? pvModeRaw : 'linear';
  // 0.5.26 预览帧率只对视频有意义（图像只有一帧）：0=跟随引擎默认；1..24 才下发。
  const pvFps = onImagePage ? 0 : Math.max(0, Math.min(24, Number(g('stPreviewFps') || 0) || 0));
  // 人物替换独占链路：绝不继承视频生成页的 guidance/slg/spectral/latent/controlnet/dials/upscaler，
  // 且 32B 文本编码器不注入 2B 专用 Plato Key（会导致 hidden dim 2048 != 5120）。
  const swapOnly = task === 'swap';
  const platoEl = g(onImagePage ? 'stImgPlatoKey' : 'stPlatoKey');
  const teVal = swapOnly ? (state.swap.adv?.text_enc || '') : '';
  const platoVal = (swapOnly && !/(?<![0-9])(?:2b|4b)(?![0-9])/i.test(teVal)) ? '' : platoEl;
  const base = {
    swiglu_quant: g('stSwigluQuant') || 'on',
    preview_scale: Number(g(pvScaleId) || 1) || 1,
    preview_fps: pvFps,
    preview_mode: pvMode,
    preview_enabled: pvMode !== 'off',
    ram_budget: '',
    plato_key: platoVal
  };
  if (swapOnly) return base;
  return {
    ...base,
    upscaler: stUpscalerSpec(),
    // tela 0.5.20（ref_size_mode / ref_prompt_only 已移除：与素材区像素缩放重复，由素材区统一控制）
    spark_reblock_reuse: g('stSparkReblock') || 'auto',
    dials: dials,
    controlnet: g('stControlnet'),
    control_image: g('stControlImage'),
    controlnet_strength: cnStrength,
    controlnet_start: cnStart,
    controlnet_end: cnEnd,
    // tela 0.5.21/0.5.22：guidance / slg / refiner 常驻。空值后端自动跳过。
    guidance: g('stGuidance'),
    slg: g('stSlg'),
    refiner_residency: g('stRefinerResidency'),
    // tela 0.5.24：Spectral 独占提速 + NVENC 视频编码。老引擎无这些控件时 g() 返回空串自动跳过。
    spectral: g('stSpectral') || 'off',
    spectral_delta: g('stSpectralDelta') ? Number(g('stSpectralDelta')) : null,
    spectral_min_scale: g('stSpectralMin') ? Number(g('stSpectralMin')) : null,
    video_codec: g('stVideoCodec') || 'auto',
    video_preset: g('stVideoPreset'),
    // tela 0.5.24 Latent 两段放大（SelfLift 二采 / TaoMate 精修）。仅视频页有这些控件。
    latent_mode: g('stLatentMode'),
    latent_model: g('stLatentModel'),
    latent_s1: g('stLatentS1') ? Number(g('stLatentS1')) : 6,
    latent_s2: g('stLatentS2') ? Number(g('stLatentS2')) : 2,
    // 画布=一采；二采尺寸由三联动的宽高拼出，后端兜底按画布×倍数算，不再下发一采比例/尺寸。
    latent_lift_size: (g('stLatentLiftW') && g('stLatentLiftH')) ? `${g('stLatentLiftW')}x${g('stLatentLiftH')}` : '',
    latent_split_sigma: g('stLatentSplitSigma'),
    latent_denoise: g('stLatentDenoise') ? Number(g('stLatentDenoise')) : null,
    latent_refine_steps: g('stLatentRefineSteps') ? Number(g('stLatentRefineSteps')) : 2,
    latent_scale: g('stLatentMode') === 'upscale'
      ? (g('stLatentUpsScale') ? Number(g('stLatentUpsScale')) : 2)
      : (g('stLatentScale') ? Number(g('stLatentScale')) : 2),
    // tela 0.6.0 新增：续写锚点 / 前缀加噪 / 显存上限 / 分块预载 / 请求导出。老引擎或控件缺失时自动为空跳过。
    // 视频续写独立卡片：后向/前向 + 过渡帧数；具体 head/tail 与 at 位置由后端按方向推导。
    extend: g('stExtendPath'),
    extend_direction: g('stExtendDirection') === 'before' ? 'before' : 'after',
    extend_frames: g('stExtendFrames') ? Math.max(0, Math.floor(Number(g('stExtendFrames')) || 0)) : 0,
    prefix_noise_aug: (g('stPrefixNoiseAug') !== '' && Number.isFinite(Number(g('stPrefixNoiseAug')))) ? Number(g('stPrefixNoiseAug')) : null,
    gpu_limit: g('stGpuLimit'),
    qkv_chunk: g('stQkvChunk'),
    preload_codecs: g('stPreloadCodecs'),
    strict_fastpath: g('stStrictFastpath'),
    save_request: g('stSaveRequest'),
    latent_save_mode: stSaveLatentMode()
  };
}

// 可组合引导多选框：勾选的项拼成逗号分隔字符串写入隐藏的 stGuidance，兼容后端采集与工作流快照。
function stSyncGuidance() {
  const box = document.querySelector('#stCompatCard .st-guidance-box');
  const hid = document.getElementById('stGuidance');
  if (!box || !hid) return;
  const parts = [];
  box.querySelectorAll('input[type=checkbox]').forEach(cb => {
    if (!cb.checked) return;
    if (cb.value === 'norm') {
      const nv = document.getElementById('stGuidanceNormVal');
      const pos = document.getElementById('stGuidanceNormPos');
      const num = nv && nv.value !== '' ? Number(nv.value) : 0.9;
      parts.push('norm=' + (Number.isFinite(num) ? num : 0.9) + ((pos && pos.value) || ''));
    } else {
      parts.push(cb.value);
    }
  });
  hid.value = parts.join(',');
  if (typeof stOnCompatChange === 'function') stOnCompatChange();
}

// Plato Key 校准模型：当前只有一个，按文本编码器自动显示并选中已安装项，不提供手动挑文件。
function stSyncPlatoKeyUI() {
  stSyncOnePlatoKeyUI(false);
  stSyncOnePlatoKeyUI(true);
}
function stSyncOnePlatoKeyUI(onImg) {
  const te = document.getElementById(onImg ? 'stImgTextEnc' : 'stTextEnc');
  const fld = document.getElementById(onImg ? 'stImgPlatoKeyField' : 'stPlatoKeyField');
  const sel = document.getElementById(onImg ? 'stImgPlatoKey' : 'stPlatoKey');
  if (!te || !fld || !sel) return;
  const opt = te.selectedOptions?.[0];
  const smallTe = /(?<![0-9])(?:2b|4b)(?![0-9])/i;
  const needsKey = opt && opt.dataset.needsPlatoKey != null
    ? opt.dataset.needsPlatoKey === '1'
    : smallTe.test(te.value || '');
  const keys = ((appStatus?.models?.catalog) || []).filter(c => c.category === 'plato_keys' && c.installed && c.path);
  const prev = sel.value;
  // 默认「自动」：以后有多个校准模型时由后端按可用项自动选择，无需用户挑文件。
  sel.innerHTML = `<option value="auto" data-i18n-key="opt.auto">${I18n.t('opt.auto')}</option>` +
    keys.map(c => `<option value="${esc(c.path)}" data-i18n-skip>${esc(c.filename)}</option>`).join('');
  sel.value = (prev === 'auto' || keys.some(c => c.path === prev)) ? prev : 'auto';
  const supported = !(stEngineCaps?.features && stEngineCaps.features.plato_key === false);
  const hintKey = (onImg ? 'img:' : 'vid:') + (te.value || '');
  if (!needsKey || !supported) {
    sel.value = '';
    fld.style.display = 'none';
    _lastPlatoHintTe[onImg ? 'img' : 'vid'] = '';
    return;
  }
  fld.style.display = '';
  if (!keys.length && _lastPlatoHintTe[onImg ? 'img' : 'vid'] !== hintKey) {
    _lastPlatoHintTe[onImg ? 'img' : 'vid'] = hintKey;
    toast(window.I18n?.language === 'en'
      ? 'Plato Key required: download it in Model Manager → Plato Keys (~42MB); it will be auto-selected.'
      : '当前文本编码器需配 Plato Key：请在「模型管理 → Plato Key 低显存投影」下载（约 42MB），完成后会自动识别并选中');
  } else if (keys.length) _lastPlatoHintTe[onImg ? 'img' : 'vid'] = '';
}

function stPickControlImage() {
  if (typeof pickFile !== 'function') return;
  pickFile('controlImage');
}

// *0.5.24 图像编辑底图/遮罩选择
function stPickImgCanvas() {
  if (typeof pickFile !== 'function') return;
  pickFile('imageCanvas');
}
function stPickImgMask() {
  if (typeof pickFile !== 'function') return;
  pickFile('imageMask');
}

// 神经预览需要 TAEH3 解码器；缺模型时后端会自动降级 linear，这里提前给用户黄条提示。
function stRefreshPreviewHint() {
  const en = window.I18n?.language === 'en';
  const pairs = [['stPreviewOn', 'stPreviewNeuralHint'], ['stImgPreviewOn', 'stImgPreviewNeuralHint']];
  const cat = (typeof appStatus !== 'undefined' ? appStatus?.models?.catalog : null)
    || (typeof mgrScan !== 'undefined' ? mgrScan?.catalog : null) || [];
  const tae = cat.find(c => c.id === 'taeh3_preview' || c.filename === 'taeh3_decoder_int8.safetensors');
  const installed = !!tae?.installed;
  pairs.forEach(([selId, hintId]) => {
    const sel = document.getElementById(selId);
    if (!sel) return;
    let hint = document.getElementById(hintId);
    const need = sel.value === 'neural' && !installed;
    if (!need) { if (hint) hint.remove(); return; }
    if (!hint) {
      hint = document.createElement('div');
      hint.id = hintId;
      hint.style.cssText = 'margin-top:5px;padding:6px 9px;border-radius:4px;background:rgba(217,119,6,.1);border:1px solid rgba(217,119,6,.35);color:#b45309;font-size:11.5px;line-height:1.5;cursor:pointer;';
      sel.parentElement?.appendChild(hint);
    }
    hint.innerHTML = (window.I18n?.t ? I18n.t('hint.neuralPreviewMissing') : (en ? 'Neural preview decoder not installed; linear preview will be used. Click to download.' : '神经预览解码器未安装，将自动用线性预览。点此到模型管理下载。'))
      .replace(/<a\b/, '<a style="color:#7C3AED;text-decoration:underline;"');
    hint.onclick = (ev) => {
      if (ev.target.closest('a')) return;
      openModal('modelsModal');
      setTimeout(() => document.getElementById('mgrGrp_vae_approx')?.scrollIntoView({ block: 'center' }), 120);
    };
  });
}

// 所见即所得：分段帧数只在手动模式下可设置。智能 / 关闭模式忽略分段帧数，
// 隐藏「视频片段 / 分段」标题右侧的入口按钮，避免用户误以为设置会影响段数。
function stSyncWinCfgVisibility() {
  const m = document.getElementById('stWinMode')?.value || 'auto';
  const cfgBtn = document.getElementById('stWinCfgBtn');
  if (cfgBtn) cfgBtn.classList.toggle('hidden', m !== 'manual');
  const modeField = document.getElementById('stWinModeField');
  if (modeField) modeField.classList.toggle('st-win-mode-manual', m === 'manual');
  const pvRow = document.getElementById('pvWinManualRow');
  if (pvRow) pvRow.classList.toggle('hidden', m !== 'manual');
}

function stOnSampling() {
  const g = id => document.getElementById(id)?.value ?? '';
  stSyncWinCfgVisibility();
  const steps = Number(g('stSteps') || 0);
  const knots = g('stSigmaCustom').trim();
  const hint = document.getElementById('stStepHint');
  if (hint) {
    const parts = [];
    if (g('stSampler') !== 'auto') parts.push('采样器 ' + g('stSampler'));
    if (knots) {
      const n = knots.split(/[\s,，]+/).filter(Boolean).length;
      parts.push(`Sigmas ${n} 点 (${n - 1} 步)`);
    } else parts.push(steps > 0 ? `${steps} 步` : '步数自动');
    if (Number(g('stCfg')) > 1) parts.push('CFG ' + g('stCfg'));
    hint.textContent = parts.join(' · ');
  }
if (document.getElementById('stTimeline')) stRenderStoryboard();
if (typeof stOnNameTemplate === 'function') stOnNameTemplate();
if (typeof stRefreshPreviewHint === 'function') stRefreshPreviewHint();
// 分段模式/时长/重叠变化会改变自动分段结果，必须重新请求后端预览，保证时间轴所见即所得。
if (typeof schedulePreview === 'function') schedulePreview();
}

function stSyncDwdOptions() {
  const dst = document.getElementById('stDwd');
  if (!dst) return;
  const keep = dst.value;
  // Placeholder text is owned by I18n via data-i18n-key on the first option;
  // do not snapshot it here or the dropdown stops following language switches.
  dst.value = [...dst.options].some(o => o.value === keep) ? keep : '';
  stRefreshDwdHint();
}

function stRefreshDwdHint() {
  const sel = document.getElementById('stDwd');
  const hint = document.getElementById('stDwdHint');
  const btn = document.getElementById('stDwdGetBtn');
  if (!sel || !hint) return;
  const dwds = appStatus?.models?.available_dwd_adapters || [];
  const picked = sel.value;
  const en = I18n.language === 'en';
  if (picked) {
    hint.textContent = en
      ? `Ready: ${picked} · 4-step no-decode acceleration`
      : `已就绪：${picked} · 4 步免解码加速`;
    if (btn) btn.classList.add('hidden');
  } else if (dwds.length) {
    hint.textContent = en
      ? `${dwds.length} DWD adapter(s) detected; select one to enable 4-step acceleration`
      : `已检测到 ${dwds.length} 个 DWD 适配器，选择即可启用 4 步加速`;
    if (btn) btn.classList.add('hidden');
  } else {
    hint.textContent = en
      ? 'DWD adapter not installed · click Get model to download'
      : '尚未安装 DWD 适配器 · 点「获取模型」跳转下载';
    if (btn) btn.classList.remove('hidden');
  }
}
// DWD hint + first placeholder option are JS-managed; redraw both on language switch.
// The placeholder mirrors ControlNet's opt.none approach: keep a stable i18n key and
// re-apply it here so a dynamic fillKeep rebuild can never leave a stale label behind.
document.addEventListener('i18n:change', () => {
  if (typeof stRefreshDwdHint === 'function') stRefreshDwdHint();
  if (typeof stOnExtendChange === 'function') stOnExtendChange();
  const dwd = document.getElementById('stDwd');
  const first = dwd?.options?.[0];
  if (first && first.value === '' && window.I18n) first.textContent = I18n.t('opt.noDwd');
  // 超分任务队列 / 资产库 / 浮层面板动态文本随语言切换
  if (typeof stRenderUpQueue === 'function') stRenderUpQueue();
  if (typeof stRenderUpLib === 'function') stRenderUpLib();
  if (typeof stRenderRunTasks === 'function') stRenderRunTasks();
  if (typeof renderUpscaleModelStatus === 'function') renderUpscaleModelStatus();
  // 图片查看器工具栏 tooltip 随语言切换
  document.querySelectorAll('.st-img-tools').forEach(el => { el.innerHTML = stImgToolsHtml(); });
  // 未开放玩法门禁页与人物替换动态按钮 / 状态 / 日志随语言切换重绘
  if (typeof stWipApplyMask === 'function') stWipApplyMask(window.stSpCurPane || 'swap');
  if (typeof jvSwSyncStatus === 'function') jvSwSyncStatus();
  if (typeof jvSwRefreshLogInfo === 'function') jvSwRefreshLogInfo();
  if (typeof jvSwSyncAlignBtn === 'function') jvSwSyncAlignBtn();
  // 全局设置里的显存/内存预算动态文案由 JS 托管，切语言后重绘
  if (appStatus && typeof refreshSettingsGpuAndVram === 'function') refreshSettingsGpuAndVram();
  // 带 data-i18n-skip 的工作流名与 LoRA 用途标签由 JS 托管，切语言后重刷
  if (typeof wfSetName === 'function' && typeof wf !== 'undefined') wfSetName(wf.name);
  if (typeof stRenderLoras === 'function' && document.getElementById('stLoraRows')) stRenderLoras();
  if (typeof refreshCompatibilitySelects === 'function' && appStatus?.models?.available_loras?.length) refreshCompatibilitySelects();
});

function stOnDwdChange() {
  const dwdVal = document.getElementById('stDwd')?.value || '';
  if (dwdVal && !expertOverride) {
    // DWD 自带 4 步加速：只关掉「自动匹配」的加速 LoRA。
    // 用户显式挂载的 LoRA 不动（自定义模型无法判断是加速还是风格 LoRA），交给生成前自检提示确认。
    const cur = String(state.video.lora || stLoras[0]?.file || '').trim();
    if (!cur || cur === 'auto') {
      state.video.lora = 'none';
      if (stLoras[0]) stLoras[0].file = 'none';
      ['bVidLora', 'pvLora'].forEach(id => { const el = document.getElementById(id); if (el) el.value = 'none'; });
      if (typeof stRenderLoras === 'function' && document.getElementById('stLoraRows')) stRenderLoras();
    }
  }
  stRefreshDwdHint();
  stOnSampling();
}

function jumpToDwdDownload() {
  openModal('modelsModal');
  const id = 'adapter_pih3_4step_dwd';
  const go = () => {
    const item = (mgrScan?.catalog || []).find(c => c.id === id);
    if (!item?.installed) {
      modelChecks.add(id);
      renderCatalogList();
      updateModelCheckCount();
    }
    // scrollIntoView is relative to the viewport and fights with the modal's own
    // scroll container, leaving the target row half a screen off. Position it
    // directly inside #mgrListScroll after layout settles instead.
    const focusRow = () => {
      const wrap = document.getElementById('mgrListScroll');
      const row = document.querySelector(`[data-cat-id="${CSS.escape(id)}"]`);
      if (!wrap || !row) return;
      const wrapTop = wrap.getBoundingClientRect().top;
      const rowTop = row.getBoundingClientRect().top;
      wrap.scrollTop = Math.max(0, wrap.scrollTop + (rowTop - wrapTop) - 12);
      row.style.transition = 'background .3s';
      row.style.background = 'var(--blue-s)';
      setTimeout(() => { row.style.background = ''; }, 2200);
    };
    requestAnimationFrame(() => requestAnimationFrame(focusRow));
    const en = I18n.language === 'en';
    toast(item?.installed
      ? (en ? 'DWD adapter already installed; select it in the dropdown above' : 'DWD 适配器已安装，直接在上方下拉选择即可')
      : (en ? 'DWD adapter selected; click Download selected models on the left' : '已勾选 DWD 适配器，点左侧「一键下载所选模型」即可'));
  };
  if (mgrScan?.catalog?.length) go();
  else loadMgrScan().then(() => { renderCatalogList(); renderJumpCaps(); go(); });
}

// The hint is generated in JS, so refresh it whenever the language changes.
(function () {
  const original = window.I18n?.setLanguage;
  if (!original) return;
  window.I18n.setLanguage = function (lang) {
    const result = original.call(this, lang);
    Promise.resolve(result).then(() => {
      if (typeof jpRedrawLogs === 'function') jpRedrawLogs();
      // Dynamic tooltips hold the previous language's rendered text: drop the
      // marker so stApplyTips rebuilds them in the new language via I18n.t().
      document.querySelectorAll('[data-tip-dyn]').forEach(el => {
        el.removeAttribute('data-tip'); el.removeAttribute('data-tip-dyn');
      });
      if (typeof stApplyTips === 'function') stApplyTips();
      if (typeof envSetRefreshLabel === 'function') envSetRefreshLabel();
      stFillPrecisionSelects(); stRefreshDwdHint();
      // 环境管理 / 检测面板开着时切换语言：EV 文案与后端双语检测项需要即时重绘。
      if (typeof envRepairRunning !== 'undefined') {
        if (document.getElementById('envWizard')?.classList.contains('open')) {
          if (typeof renderEnvWizard === 'function' && envInfo) renderEnvWizard();
          if (typeof envRefreshHwInfo === 'function') envRefreshHwInfo();
          if (typeof envRefreshEngineCard === 'function') envRefreshEngineCard();
        }
        if (document.getElementById('envCheckModal')?.classList.contains('open')
            && !envRepairRunning && typeof envRunCheck === 'function') envRunCheck();
      }
      if (typeof renderCustomModels === 'function' && customAudit) renderCustomModels();
      if (typeof renderCatalogList === 'function' && mgrScan?.catalog?.length) renderCatalogList();
      if (typeof jvSwFillManualSelects === 'function') jvSwFillManualSelects();
      if (typeof swSetEngine === 'function') swSetEngine(state.swap.engine);
      if (typeof swRenderMaterials === 'function') swRenderMaterials();
      if (typeof renderDeviceMonitor === 'function' && _sysData) renderDeviceMonitor(_sysData);
      if (typeof renderTelaRecommendation === 'function') {
        renderTelaRecommendation(updateInfo?.tela_compat || appStatus?.update?.tela_compat || {});
      }
    });
    return result;
  };
})();

// Compatibility shim: old call sites still trigger step/sigma updates.
function stOnSteps() { stOnSampling(); }
function stOnSigmaMode() { stOnSampling(); }

// 引擎要求宽高都是 32 的倍数：失焦时就近对齐，首帧比例模式向下对齐。
function stSnap32(n, floor = false) {
  const v = Math.max(64, Math.round(Number(n) || 64));
  return floor ? Math.floor(v / 32) * 32 : Math.round(v / 32) * 32;
}
function stOnSizeSnap(el) {
  if (!el) return;
  const v = stSnap32(el.value);
  if (String(v) !== el.value) {
    el.value = String(v);
    toast(`已对齐到 32 的倍数：${v}`);
  }
  stOnCanvas();
}
// 当前画布宽高：宽/高两个文本框为准。
function stGetSize() {
  const w = Number(document.getElementById('stWidth')?.value || 0);
  const h = Number(document.getElementById('stHeight')?.value || 0);
  return { w: w > 0 ? w : 1312, h: h > 0 ? h : 736, size: `${w > 0 ? w : 1312}x${h > 0 ? h : 736}` };
}
// 选分辨率档：宽高按 比例+档位 自动联动填入。
function stOnMpChange() {
  const asp = document.getElementById('stAspect')?.value || '16:9';
  const mp = document.getElementById('stMp')?.value || '0.98';
  if (mp !== 'custom') {
    const size = VIDEO_SIZES[mp]?.[asp] || VIDEO_SIZES[mp]?.['16:9'] || '1312x736';
    const [w, h] = size.split('x').map(Number);
    const wEl = document.getElementById('stWidth'), hEl = document.getElementById('stHeight');
    if (wEl) wEl.value = String(w);
    if (hEl) hEl.value = String(h);
  }
  stOnCanvas();
}
// 手动改宽/高：分辨率档自动切「自定义」。
function stOnSizeManual() {
  const mp = document.getElementById('stMp');
  if (mp && mp.value !== 'custom') mp.value = 'custom';
  stOnCanvas();
}
// 画质与色度：两个下拉，避免手输 CRF 数字。
function stGetQuality() {
  const crf = Number(document.getElementById('stCrf')?.value ?? 16);
  const pix = document.getElementById('stTol')?.value || 'yuv420p';
  return { crf: Number.isFinite(crf) ? Math.max(0, Math.min(51, crf)) : 16, pix_fmt: pix };
}
function stOnQuality() { stOnCanvas(); }

function stOnCanvas() {
  const asp = document.getElementById('stAspect')?.value || '16:9';
  const mp = document.getElementById('stMp')?.value || '0.98';
  const { w, h, size } = stGetSize();
  const sec = Number(document.getElementById('stSeconds')?.value || 5);
  const frames = secToFrames(sec);
  const geo = document.getElementById('stGeoInfo');
  if (geo) geo.textContent = `${asp} · ${size} · ${frames}f`;
  const pill = document.getElementById('stDurPill');
  if (pill) pill.textContent = `${sec} 秒 · ${frames} 帧`;
  for (const [id, val] of [['stWinFVal', document.getElementById('stWinF')?.value || '141'], ['stWinOVal', document.getElementById('stWinO')?.value || '39']]) {
    const el = document.getElementById(id); if (el) el.textContent = val;
  }
  // sync legacy DOM
  const bA = document.getElementById('bVidAspect'); if (bA) bA.value = asp;
  const bM = document.getElementById('bVidMp'); if (bM && VIDEO_SIZES[mp]) bM.value = mp;
  const pF = document.getElementById('stWinF'), pO = document.getElementById('stWinO');
  if (pF) { const d = document.getElementById('stWinF'); if (d) d.value = pF.value; }
  if (pO) { const d = document.getElementById('stWinO'); if (d) d.value = pO.value; }
  if (typeof stSyncSlotsToState === 'function') stSyncSlotsToState();
  stRenderStoryboard();
  if (typeof stOnNameTemplate === 'function') stOnNameTemplate();
  // *二采尺寸跟随画布：画布宽高变了就按当前倍数重算二采宽高（倍数不变，仍 32 对齐）。
  if ((document.getElementById('stLatentMode')?.value || '') === 'split' && typeof stOnLatentScale === 'function') {
    stOnLatentScale('scale');
  }
}

function stOnSeconds() {
  if (typeof stPinOnDurationChange === 'function') stPinOnDurationChange();
  const sec = Number(document.getElementById('stSeconds')?.value || 5);
  if (state.video.shotsMode && state.video.shots?.length > 1) {
    const i = state.video.activeShot || 0;
    const s = state.video.shots[i];
    if (s) s.seconds = sec;
    stRenderShotTabs();
    stOnCanvas();
    if (typeof stRenderShots === 'function') stRenderShots();
    schedulePreview?.();
    return;
  }
  // 单标签：滑块是全局时长，直接落进 state 与 shots[0]，不依赖后续同步再读 DOM。
  state.video.seconds = sec;
  if (state.video.shots?.[0]) state.video.shots[0].seconds = sec;
  stRenderShotTabs();
  stOnCanvas();
  // B36：时长变化会改变智能分段档位判定，必须重新请求后端预览；
  // 否则 lastPreviewPlan 停留在旧时长（如 5s 的 wf=90），时间轴用旧窗口重绘会画出错误段数（如 15s 显示 7 段）。
  if (typeof schedulePreview === 'function') schedulePreview();
}
// 重叠帧默认跟随窗口帧的官方配对值；用户手动拖过重叠滑块后保留其选择。
let _stOverlapTouched = false;
function stOnWinF() {
  const f = document.getElementById('stWinF');
  if (f && !_stOverlapTouched) {
    const o = document.getElementById('stWinO');
    const def = Math.min(56, jvDefaultOverlap(Number(f.value) || 141));
    if (o && Number(o.value) !== def) o.value = String(def);
  }
  stOnCanvas();
}
function stOnWinO() { _stOverlapTouched = true; stOnCanvas(); }
// 视频片段过渡帧数：前端/状态配置项（引擎 --shots chain 无独立重叠参数），持久化保存。
const ST_WIN_DEFAULTS = { stShotOv: 39, stWinF: 141, stWinO: 39 };
function stOnShotOv() {
  const el = document.getElementById('stShotOv');
  const v = Number(el?.value) || 39;
  const lbl = document.getElementById('stShotOvVal'); if (lbl) lbl.textContent = String(v);
  try { localStorage.setItem('jvShotOv', String(v)); } catch (_) {}
  state.video.shotOverlapFrames = v;
  stOnCanvas();
}
function stResetWinVal(id) {
  const el = document.getElementById(id);
  const def = ST_WIN_DEFAULTS[id];
  if (!el || def == null) return;
  el.value = String(def);
  if (id === 'stShotOv') {
    try { localStorage.removeItem('jvShotOv'); } catch (_) {}
    const lbl = document.getElementById('stShotOvVal'); if (lbl) lbl.textContent = String(def);
    state.video.shotOverlapFrames = def;
  } else {
    // v0.1.7 B37：重置按钮各管各的字段。点「视频片段分段帧数」重置只重置 stWinF，
    // 不再联动把「分段重叠帧数」也清成 39；也不清 _stOverlapTouched（保留用户是否已手动调过重叠）。
    const lbl = document.getElementById(id + 'Val'); if (lbl) lbl.textContent = String(def);
  }
  stOnCanvas();
}
function stRestoreWinVals() {
  const s = document.getElementById('stShotOv');
  if (s) { const v = Number(localStorage.getItem('jvShotOv')); if ([22,39,56].includes(v)) s.value = String(v); }
  const lbl = document.getElementById('stShotOvVal'); if (lbl && s) lbl.textContent = s.value;
  state.video.shotOverlapFrames = Number(s?.value) || 39;
  if (typeof stSyncWinCfgVisibility === 'function') stSyncWinCfgVisibility();
}

// 分段计算规则与引擎保持一致（17k+5 帧模数），让视频片段时间轴真实反映当前分段模式。
// 引擎按 17k+5 对齐：k 最小为 4（即 73 帧），不是把帧数下限套到 k 上。
function jvSnapWinFrames(n) { return Math.max(4, Math.round((Number(n) - 5) / 17)) * 17 + 5; }
// 官方示例配对：141→39、124/90/73→22；更大窗口每约 6 个相位网格加一档。
function jvDefaultOverlap(wf) {
  const k = Math.max(4, Math.floor(((Number(wf) || 141) - 5) / 17));
  let j = k >= 8 ? 2 : 1;
  if (k >= 20) j = 4; else if (k >= 14) j = 3;
  return 17 * j + 5;
}
function jvSnapWinOverlap(o, wf) {
  const base = o ? Number(o) : jvDefaultOverlap(wf);
  const k = Math.max(1, Math.round((base - 5) / 17));
  return Math.min(17 * k + 5, Math.max(22, wf - 68));
}
function jvCountWindows(frames, wf, wo) {
  if (frames <= wf) return 1;
  const stride = Math.max(17, wf - wo);
  return 1 + Math.ceil((frames - wf) / stride);
}
// 智能模式所见即所得：时间轴直接采用后端 preview 的权威预测（段数/窗口帧/重叠帧）。
// 后端 preview 与 worker 共用同一套 predict_auto_beats 判据，故这里显示的就是实际生成值。
function jvAutoSegFromPreview() {
  const p = (typeof lastPreviewPlan !== 'undefined') ? lastPreviewPlan : null;
  const eff = p?.effective || {};
  const note = (eff.auto_seg_note || '').trim();
  if (eff.use_window && Number(eff.actual_windows) >= 2) {
    return {
      beats: Number(eff.actual_windows),
      wf: Number(eff.window_frames) || 141,
      wo: Number(eff.window_overlap) || 39,
      note,
    };
  }
  return { beats: 1, wf: 0, wo: 0, note };
}
function jvPromptBeats() {
  // 用户提示词里的 || 一律屏蔽：分段只由前端 UI（视频片段数 / 分段模式 / 分段帧数）
  // 与后端按时长/显存的预测决定，提示词文本不参与任何段数计算。
  return 1;
}
function jvComputeBeatsWindow(frames, beats, defOverlap) {
  if (defOverlap == null) defOverlap = jvDefaultOverlap(jvSnapWinFrames(Math.max(73, frames)));
  if (beats <= 1 || frames <= 73) {
    const wf = jvSnapWinFrames(Math.max(73, frames));
    return [wf, jvSnapWinOverlap(defOverlap, wf)];
  }
  const totalK = Math.max(4, Math.floor((frames - 5) / 17));
  const prefO = Math.max(1, Math.floor((jvSnapWinOverlap(defOverlap, frames) - 5) / 17));
  const oCands = [prefO, 2, 1, 3].filter((v, i, a) => a.indexOf(v) === i);
  for (const ok of oCands) {
    const wStart = Math.max(4, ok + 1, Math.ceil((totalK + (beats - 1) * ok) / beats));
    for (const wk of [wStart, wStart - 1, wStart + 1]) {
      if (wk < Math.max(4, ok + 1)) continue;
      const wf = 17 * wk + 5, wo = 17 * ok + 5;
      if (jvCountWindows(frames, wf, wo) === beats) return [wf, wo];
    }
  }
  const wf = 17 * Math.max(4, Math.ceil((totalK + beats - 1) / beats)) + 5;
  return [wf, jvSnapWinOverlap(17 + 5, wf)];
}

/* ---- Storyboard shots (--shots, tela >= 0.5.0): one prompt per shot, chain continues from previous ---- */
function stToggleShotsMode(on) {
  const shots = state.video.shots || (state.video.shots = [{ prompt: '', seconds: 5, chain: true }]);
  stSetShotCount(on ? Math.max(2, shots.length) : 1);
}
function stSetShotsUIVisible(on) {
  state.video.shotsMode = !!on;
  const cb = document.getElementById('stShotsMode');
  if (cb) cb.checked = !!on;
  // 提示词区始终只有一个输入框；视频片段内容随顶部标签切换，不逐镜渲染独立输入框。
  stSyncShotTransitionUI();
  stSyncLatentModeByShots();
}
function stOnShotTransition(on) {
  const i = state.video.activeShot || 0;
  const s = state.video.shots?.[i];
  if (!s) return;
  s.chain = !!on;
  stSaveWorkbench(i);
  stOnCanvas?.();
  schedulePreview?.();
}
function stSyncShotTransitionUI() {
  const i = state.video.activeShot || 0;
  const cb = document.getElementById('stShotTransition');
  if (cb) cb.checked = (state.video.shots?.[i]?.chain !== false);
  // 视频片段过渡只对第 2 片段起有意义；单片段/第 1 片段关闭并禁用，避免误导。
  const multi = (state.video.shots?.length || 1) > 1;
  if (cb) { cb.disabled = !multi || i === 0; cb.closest('.st-switch')?.classList.toggle('disabled', !multi || i === 0); }
  // 视频片段过渡开关对第 1 片段禁用时，给出清晰提示。
  const lbl = cb?.closest('.st-switch')?.querySelector('.st-switch-label');
  if (lbl) lbl.title = (!multi || i === 0)
    ? '视频片段过渡只在第 2 片段起生效（承接上一片段尾帧）；第 1 片段无上一片段可承接'
    : '开启后本片段承接上一片段尾帧延续生成，衔接处默认取上一片段最后 39 帧作为过渡';
}
// 标签数量即视频片段数量：1 个标签 = 单条视频；增加后自动切到视频片段连拍。
function stSetShotCount(n, selectLast) {
  n = Math.max(1, Math.min(8, Math.round(Number(n) || 1)));
  if (n > 1 && typeof stPinDisable === 'function') stPinDisable();
  const shots = state.video.shots || (state.video.shots = []);
  if (shots.length === 1 && n > 1) {
    shots[0].seconds = Number(document.getElementById('stSeconds')?.value) || state.video.seconds || 5;
  }
  stSaveWorkbench(state.video.activeShot || 0);
  while (shots.length < n) shots.push({ prompt: '', seconds: 5, chain: true });
  if (shots.length > n) shots.splice(n);
  stEnsureWorkbench(n);
  if (stShotWorkbench.length > n) stShotWorkbench.splice(n);
  state.video.activeShot = selectLast ? n - 1 : Math.max(0, Math.min(n - 1, state.video.activeShot || 0));
  stSetShotsUIVisible(n > 1);
  if (n === 1) {
    state.video.seconds = shots[0].seconds || 5;
    const slider = document.getElementById('stSeconds');
    if (slider) slider.value = String(state.video.seconds);
  }
  stLoadWorkbench(state.video.activeShot);
  stSyncShotToSlider();
  stRenderShotTabs();
  stRenderTopShotTabs?.();
  stRenderShots();
  stRenderSlots();
  stOnCanvas();
  schedulePreview?.();
}
function stSelectShot(i) {
  if (!state.video.shots?.[i]) return;
  const prev = state.video.activeShot || 0;
  if (prev !== i) stSaveWorkbench(prev);
  state.video.activeShot = i;
  stLoadWorkbench(i);
  stSyncShotToSlider();
  stSyncShotTransitionUI();
  stRenderShotTabs();
  stRenderShots();
  stRenderSlots();
  stRenderTopShotTabs?.();
  stRenderStoryboard();
  stOnFirstFrameRatio();
  stSyncSlotsToState();
}
function stSyncShotToSlider() {
  const s = state.video.shots?.[state.video.activeShot || 0];
  const slider = document.getElementById('stSeconds');
  if (slider && s) slider.value = String(Math.max(2.5, Math.min(60, Number(s.seconds) || 5)));
}
function stSetShotSeconds(i, sec) {
  const s = state.video.shots?.[i];
  if (!s) return;
  s.seconds = Math.round(Math.max(2.5, Math.min(60, Number(sec) || 5)) * 2) / 2;
  state.video.activeShot = i;
  stSyncShotToSlider();
  stRenderShotTabs();
  stOnCanvas();
  stRenderShots();
  schedulePreview?.();
}
function stRenderShotTabs() {
  const box = document.getElementById('stShotTabs');
  if (!box) return;
  const shots = state.video.shots || [];
  const active = state.video.activeShot || 0;
  box.innerHTML = shots.map((s, i) => {
    const sec = Math.max(2.5, Number(s.seconds) || 5);
    const frames = secToFrames(sec);
    const tabTip = I18n.t('tip.shot.tab', { n: i + 1, sec: sec.toFixed(1), frames });
    return `<div class="st-shot-tab${i === active ? ' active' : ''}" onclick="stSelectShot(${i})" title="${tabTip}">
      <span class="st-shot-tab-name">视频${i + 1} <span class="st-shot-tab-sec mono">${sec.toFixed(1)}s/${frames}f</span></span>
      ${shots.length > 1 ? `<span class="st-shot-tab-x" role="button" title="删除第 ${i + 1} 镜" onclick="event.stopPropagation();stRemoveShot(${i})"><svg viewBox="0 0 12 12" fill="none"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></span>` : ''}
    </div>`;
  }).join('');
  const cnt = document.getElementById('stShotCountVal');
  if (cnt) cnt.textContent = String(shots.length);
  stRenderTopShotTabs?.();
}
/* 素材库+提示词顶端视频片段标签：与时长标签双向联动，切换整页素材/提示词 */
function stRenderTopShotTabs() {
  const box = document.getElementById('stHubTabs');
  if (!box) return;
  const shots = state.video.shots || [{ prompt: '', seconds: 5 }];
  const active = state.video.activeShot || 0;
  box.innerHTML = shots.map((s, i) =>
    `<button type="button" class="st-hub-tab${i === active ? ' active' : ''}" onclick="stSelectShot(${i})" title="切换到视频 ${i + 1}">视频 ${i + 1}</button>`
  ).join('') + `<button type="button" class="st-hub-add" onclick="stSetShotCount((state.video.shots?.length || 1) + 1, true)" title="新增视频片段">+</button>`;
}
function stRenderShots() {
  const box = document.getElementById('stShotList');
  if (!box) return;
  const shots = state.video.shots || [];
  const active = state.video.activeShot || 0;
  box.innerHTML = shots.map((s, i) => {
    const chainLabel = i === 0 ? '起始镜头' : '承接上一片段';
    return `<div class="st-shot-card${i === active ? ' active' : ''}" onclick="stSelectShot(${i})">
      <div class="st-shot-hd">
        <span class="st-shot-idx">视频 ${i + 1}</span>
        <label class="st-shot-chain" style="font-weight:400;"><input type="number" class="st-input st-shot-sec mono" value="${Number(s.seconds) || 5}" min="2.5" max="60" step="0.5" onclick="event.stopPropagation()" onchange="stOnShotChange(${i},'seconds',this.value)" /> 秒</label>
        ${i === 0
          ? `<span class="st-hint">${chainLabel}</span>`
          : `<label class="st-shot-chain"><input type="checkbox" ${s.chain !== false ? 'checked' : ''} onclick="event.stopPropagation()" onchange="stOnShotChange(${i},'chain',this.checked)" /> ${chainLabel}</label>`}
        ${shots.length > 1 ? `<button type="button" class="st-btn st-shot-del" onclick="event.stopPropagation();stRemoveShot(${i})" title="删除此视频片段">×</button>` : ''}
      </div>
      <textarea class="st-input st-shot-prompt" rows="2" placeholder="描述第 ${i + 1} 镜的画面、运镜、动作与声景…" onclick="event.stopPropagation()" oninput="stOnShotChange(${i},'prompt',this.value)">${String(s.prompt || '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</textarea>
      <div class="st-shot-frames">
        <span class="st-shot-frame">画面由提示词与参考素材决定；勾选承接时自动接续上一片段尾帧</span>
      </div>
    </div>`;
  }).join('');
}
function stOnShotChange(i, key, val) {
  const s = state.video.shots?.[i];
  if (!s) return;
  if (key === 'seconds') s.seconds = Math.round(Math.max(2.5, Math.min(60, Number(val) || 5)) * 2) / 2;
  else if (key === 'chain') s.chain = !!val;
  else s[key] = val;
  if (key === 'seconds') {
    state.video.activeShot = i;
    stSyncShotToSlider();
    stRenderShotTabs();
  }
  stOnCanvas();
  schedulePreview?.();
}
function stAddShot() { stSetShotCount((state.video.shots?.length || 1) + 1, true); }
function stRemoveShot(i) {
  const shots = state.video.shots || [];
  if (shots.length <= 1) return;
  shots.splice(i, 1);
  state.video.activeShot = Math.max(0, Math.min(shots.length - 1, i));
  stSetShotCount(shots.length);
}

/* 分段胶囊按可用像素宽逐级降级文字：完整 → 去帧数 → 去秒 → 只序号 → 隐藏 */
function stSegCapsule(px, centerPct, idx, secTxt, fTxt) {
  let text;
  if (px >= 116) text = `分段${idx} · ${secTxt} · ${fTxt}`;
  else if (px >= 78) text = `分段${idx} · ${secTxt}`;
  else if (px >= 48) text = `分段${idx}`;
  else if (px >= 20) text = `${idx}`;
  else return '';
  return `<span class="st-tl-seg-lbl" style="left:${centerPct.toFixed(2)}%;">${text}</span>`;
}
function stRenderStoryboard() {
  const box = document.getElementById('stTimeline');
  const axis = document.getElementById('stTimelineAxis');
  const hint = document.getElementById('stStoryHint');
  if (!box) return;
  if (typeof stSyncWinCfgVisibility === 'function') stSyncWinCfgVisibility();
  const sec = Number(document.getElementById('stSeconds')?.value || 5);
  const mode = document.getElementById('stWinMode')?.value || 'auto';
  // Storyboard mode: top level = shots (each has its own prompt); inner = multi-diffusion segments.
  if (state.video.shotsMode && (state.video.shots || []).length) {
    box.classList.add('shots');
    box.onmousedown = stTimelineDragStart;
    const shots = state.video.shots;
    const shotFrames = shots.map(s => secToFrames(Math.max(2.5, Number(s.seconds) || 5)));
    const totalFrames = shotFrames.reduce((a, b) => a + b, 0);
    const pct = n => (n / Math.max(1, totalFrames) * 100).toFixed(3);
    const totalSec = totalFrames / 24;
    let wf = jvSnapWinFrames(document.getElementById('stWinF')?.value || 141);
    let wo = jvSnapWinOverlap(document.getElementById('stWinO')?.value || jvDefaultOverlap(wf), wf);
    const winMode = document.getElementById('stWinMode')?.value || 'auto';
    const colors = [
      ['rgba(124,58,237,.14)', 'rgba(124,58,237,.55)'],
      ['rgba(5,150,105,.13)', 'rgba(5,150,105,.5)'],
      ['rgba(217,119,6,.13)', 'rgba(217,119,6,.5)'],
      ['rgba(124,58,237,.13)', 'rgba(124,58,237,.5)']
    ];
    const totalTxt = shots.map((s, i) => `[ 视频${i + 1} ${shotFrames[i]}帧 ]`).join(' · ');
    let html = `<div class="st-tl-total">总帧数 ${totalFrames}帧 ${totalTxt}</div>`;
    const boxPx = Math.max(320, box.clientWidth || 1000);   // 用于分段胶囊按实际像素降级
    let cursor = 0;
    shotFrames.forEach((sf, i) => {
      const s0 = cursor, s1 = cursor + sf;
      const [bg, edge] = colors[i % colors.length];
      const cardPx = sf / Math.max(1, totalFrames) * boxPx;
      // 所见即所得：智能/关闭模式下后端 shots 每镜都是整段直出，不做自动编排；
      // 只有手动模式才按用户设置的分段帧数滚动，时间轴与引擎实际行为一致。
      const useWindow = winMode === 'manual' && sf > wf;
      let segHtml = '';
      if (useWindow) {
        const step = Math.max(17, wf - wo);
        const wins = [];
        let ws = 0;
        while (ws < sf) {
          const we = Math.min(sf, ws + wf);
          wins.push({ start: ws, end: we });
          if (we >= sf) break;
          ws += step;
        }
        wins.forEach((w, k) => {
          const lp = (w.start / sf * 100), lw = ((w.end - w.start) / sf * 100);
          const segPx = (w.end - w.start) / Math.max(1, totalFrames) * boxPx;
          const centerPct = lp + lw / 2;
          const secTxt = `${((w.end - w.start) / 24).toFixed(1)}s`, fTxt = `${w.end - w.start}f`;
          segHtml += stSegCapsule(segPx, centerPct, k + 1, secTxt, fTxt);
          if (k > 0) {
            segHtml += `<span class="st-tl-seg-div" style="left:${lp.toFixed(2)}%;"></span>`;
            const ovS = Math.max(wins[k - 1].start, w.start), ovE = Math.min(wins[k - 1].end, w.end);
            if (ovE > ovS) {
              const ovPx = (ovE - ovS) / Math.max(1, totalFrames) * boxPx;
              const fadeLbl = ovPx >= 30 ? `<span class="st-tl-fade-lbl">${ovE - ovS}f</span>` : '';
              segHtml += `<span class="st-tl-fade" style="left:${(ovS / sf * 100).toFixed(2)}%;width:${((ovE - ovS) / sf * 100).toFixed(2)}%;">${fadeLbl}</span>`;
            }
          }
        });
      } else {
        segHtml += stSegCapsule(cardPx, 50, 1, `${(sf / 24).toFixed(1)}s`, `${sf}f`);
      }
      html += `<div class="st-tl-shot${i === (state.video.activeShot || 0) ? ' active' : ''}" data-shot="${i}" style="left:${pct(s0)}%;width:${pct(sf)}%;--sc-bg:${bg};--sc-edge:${edge};" title="视频${i + 1} · ${(sf / 24).toFixed(1)}s · ${sf}帧\n单击选中 · 拖动换位 · 拖左右缘改时长">
        <div class="st-tl-shot-segs">${segHtml}</div>
        <div class="st-tl-shot-foot">视频 ${i + 1} · ${(sf / 24).toFixed(1)}s · ${sf}帧</div>
        <span class="st-tl-grip left" title="向左拖动增加本片段时长，向右拖动减少"></span>
        <span class="st-tl-grip right" title="向右拖动增加本片段时长，向左拖动减少"></span>
      </div>`;
      // 视频片段之间的承接过渡：不再显示颜色块
      cursor = s1;
    });
    box.innerHTML = html;
    if (hint) hint.textContent = `${stGetSize().size} · ${shots.length} 镜连拍 · ${totalFrames}帧 · ${totalSec.toFixed(1)}s`;
    if (axis) axis.innerHTML = Array.from({ length: 6 }, (_, i) => {
      const pos = i === 0 ? 0 : i === 5 ? 100 : i * 20;
      const tf = i === 0 ? 'none' : i === 5 ? 'translateX(-100%)' : 'translateX(-50%)';
      return `<span style="left:${pos}%;transform:${tf};">${(totalSec * i / 5).toFixed(1)}s</span>`;
    }).join('');
    return;
  }
  // 单视频片段与多视频片段共用同一套卡片排版，保证时间轴尺寸/观感一致（仅不启用拖动换位）。
  box.classList.add('shots');
  box.onmousedown = null;
  const total = secToFrames(sec);
  let wf = jvSnapWinFrames(document.getElementById('stWinF')?.value || 141);
  let wo = jvSnapWinOverlap(document.getElementById('stWinO')?.value || jvDefaultOverlap(wf), wf);
  // 所见即所得：智能模式直接采用后端 preview 的权威预测（段数/窗口帧/重叠帧），
  // 后端 preview 与 worker 共用同一套判据，时间轴显示的就是实际生成值；
  // 手动模式严格按用户配置的窗口帧数滚动；关闭模式整段直出。
  let useWindow = false, modeLabel = '整段直出';
  let segReason = '';
  const autoSeg = (mode === 'auto') ? jvAutoSegFromPreview() : null;
  if (mode === 'manual') { useWindow = true; modeLabel = '手动分段'; }
  else if (mode === 'auto' && autoSeg && autoSeg.beats >= 2) {
    wf = autoSeg.wf; wo = autoSeg.wo;
    useWindow = true; modeLabel = `智能分段（${autoSeg.beats} 段）`;
    segReason = autoSeg.note || '';
  } else if (mode === 'auto' && autoSeg) {
    segReason = autoSeg.note || '';
  }
  // 智能反推或手动输入可能超出滑块值域，钳制后再画时间轴与回填，保证显示值=实际发送值。
  wf = Math.min(389, Math.max(73, wf));
  wo = Math.min(107, Math.max(22, Math.min(wo, wf - 17)));
  const windows = [];
  if (useWindow) {
    const step = Math.max(17, wf - wo);
    let start = 0;
    while (start < total) {
      const end = Math.min(total, start + wf);
      windows.push({ start, end });
      if (end >= total) break;
      start += step;
    }
  } else {
    windows.push({ start: 0, end: total });
  }
  const pct = n => (n / Math.max(1, total) * 100).toFixed(3);
  const boxPx = Math.max(320, box.clientWidth || 1000);
  const totalTip = I18n.t('tip.timeline.total', { frames: total, sec: sec.toFixed(1) });
  let html = `<div class="st-tl-total" title="${totalTip}">${I18n.t('ui.totalFramesShort', { frames: total, sec: sec.toFixed(1) })}</div>`;
  // 单片段头也用与多视频片段一致的卡片 + 分段胶囊排版，观感统一。
  const [bg, edge] = ['rgba(124,58,237,.14)', 'rgba(124,58,237,.55)'];
  let segHtml = '';
  windows.forEach((w, i) => {
    const segPx = (w.end - w.start) / Math.max(1, total) * boxPx;
    const centerPct = ((w.start + w.end) / 2 / Math.max(1, total) * 100);
    const secTxt = `${((w.end - w.start) / 24).toFixed(1)}s`, fTxt = `${w.end - w.start}f`;
    segHtml += stSegCapsule(segPx, centerPct, i + 1, secTxt, fTxt);
    if (i > 0) {
      segHtml += `<span class="st-tl-seg-div" style="left:${pct(w.start)}%;"></span>`;
      const ovS = Math.max(windows[i - 1].start, w.start), ovE = Math.min(windows[i - 1].end, w.end);
      if (ovE > ovS) {
        const ovPx = (ovE - ovS) / Math.max(1, total) * boxPx;
        const fadeLbl = ovPx >= 30 ? `<span class="st-tl-fade-lbl">${ovE - ovS}f</span>` : '';
        segHtml += `<span class="st-tl-fade" style="left:${pct(ovS)}%;width:${pct(ovE - ovS)}%;">${fadeLbl}</span>`;
      }
    }
  });
  html += `<div class="st-tl-shot single" style="left:0;width:100%;--sc-bg:${bg};--sc-edge:${edge};" title="单片段头 · ${sec.toFixed(1)}s · ${total}帧">
    <div class="st-tl-shot-segs">${segHtml}</div>
    <div class="st-tl-shot-foot">单片段头 · ${sec.toFixed(1)}s · ${total}帧</div>
  </div>`;
  box.innerHTML = html;
  const frac = (n) => `${(n / 24).toFixed(1)}s`;
  const curSize = stGetSize().size;
  if (hint) {
    hint.textContent = `${curSize} · ${modeLabel} · ${windows.length} 段${useWindow ? ` · 每段 ${frac(wf)} / 重叠 ${frac(wo)}` : ''}`;
    hint.title = segReason || hint.textContent;
  }
  if (axis) axis.innerHTML = Array.from({length: 6}, (_, i) => {
    const pos = i === 0 ? 0 : i === 5 ? 100 : i * 20;
    const tf = i === 0 ? 'none' : i === 5 ? 'translateX(-100%)' : 'translateX(-50%)';
    return `<span style="left:${pos}%;transform:${tf};">${(sec * i / 5).toFixed(1)}s</span>`;
  }).join('');
  // 智能模式按配置自动回填窗口帧数与重叠帧数，让滑块与实际分段一致。
  if (useWindow) {
    const wfEl = document.getElementById('stWinF'), woEl = document.getElementById('stWinO');
    if (wfEl) wfEl.value = String(wf);
    if (woEl) woEl.value = String(wo);
    const pF = document.getElementById('stWinF'), pO = document.getElementById('stWinO');
    if (pF) pF.value = String(wf);
    if (pO) pO.value = String(wo);
  }
}

/* 时间轴卡片交互：单击选中、拖动卡片换位、拖右缘改时长。 */
let _stDrag = null;
function stTimelineDragStart(e) {
  if (e.button !== 0) return;
  const box = document.getElementById('stTimeline');
  const card = e.target.closest?.('.st-tl-shot');
  if (!box || !card) return;
  const i = Number(card.dataset.shot);
  const shot = state.video.shots?.[i];
  if (!shot) return;
  e.preventDefault();
  const gripEl = e.target.closest?.('.st-tl-grip');
  const edge = !!gripEl;
  const edgeLeft = !!gripEl?.classList.contains('left');
  const startSec = Number(shot.seconds) || 5;
  const totalSec = (state.video.shots || []).reduce((a, s) => a + (Number(s.seconds) || 5), 0);
  const pxPerSec = box.getBoundingClientRect().width / Math.max(1, totalSec);
  const ghost = document.createElement('div');
  ghost.className = 'st-tl-ghost';
  ghost.style.left = `${card.offsetLeft}px`;
  ghost.style.width = `${card.offsetWidth}px`;
  ghost.textContent = edge ? `视频 ${i + 1} · ${startSec.toFixed(1)}s` : `视频 ${i + 1} → `;
  box.appendChild(ghost);
  _stDrag = {
    i, box, card, ghost, edge, edgeLeft,
    startX: e.clientX, startY: e.clientY,
    startSec, pxPerSec, cardLeft: card.offsetLeft, cardW: card.offsetWidth,
    newSec: startSec, moved: false, target: i
  };
  document.addEventListener('mousemove', stTimelineDragMove);
  document.addEventListener('mouseup', stTimelineDragEnd, { once: true });
}
function stTimelineDragMove(e) {
  if (!_stDrag) return;
  const d = _stDrag;
  const dx = e.clientX - d.startX;
  if (!d.moved && Math.abs(dx) < 3 && Math.abs(e.clientY - d.startY) < 3) return;
  d.moved = true;
  if (d.edge) {
    // 左缘：向左拖(dx<0)=增加本片段帧数，向右拖(dx>0)=减少；右缘相反。
    // 无论左右缘，都只改当前视频片段，绝不触碰相邻视频片段。
    const deltaSec = d.edgeLeft ? -dx / d.pxPerSec : dx / d.pxPerSec;
    const sec = Math.round(Math.max(2.5, Math.min(60, d.startSec + deltaSec)) * 2) / 2;
    d.newSec = sec;
    const newW = Math.max(24, sec * d.pxPerSec);
    if (d.edgeLeft) {
      // 左缘拉伸：右边界固定，只移动左边界
      d.ghost.style.left = `${d.cardLeft + d.cardW - newW}px`;
    } else {
      // 右缘拉伸：左边界固定，只移动右边界
      d.ghost.style.left = `${d.cardLeft}px`;
    }
    d.ghost.style.width = `${newW}px`;
    d.ghost.textContent = `视频 ${d.i + 1} · ${sec.toFixed(1)}s`;
  } else {
    const rect = d.box.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const cards = [...d.box.querySelectorAll('.st-tl-shot')];
    let target = cards.findIndex(c => relX < c.offsetLeft + c.offsetWidth / 2);
    if (target < 0) target = cards.length - 1;
    d.target = Math.max(0, Math.min(cards.length - 1, target));
    const maxLeft = Math.max(0, d.box.clientWidth - d.card.offsetWidth);
    d.ghost.style.left = `${Math.max(0, Math.min(maxLeft, d.card.offsetLeft + dx))}px`;
    d.ghost.style.width = `${d.card.offsetWidth}px`;
    d.ghost.textContent = `视频 ${d.i + 1} → ${d.target + 1}`;
  }
}
function stTimelineDragEnd() {
  document.removeEventListener('mousemove', stTimelineDragMove);
  if (!_stDrag) return;
  const d = _stDrag;
  _stDrag = null;
  d.ghost.remove();
  if (!d.moved) { stSelectShot(d.i); return; }
  if (d.edge) {
    if (Math.abs(d.newSec - d.startSec) >= 0.01) stSetShotSeconds(d.i, d.newSec);
    return;
  }
  if (d.target !== d.i) {
    const shots = state.video.shots || [];
    const moved = shots.splice(d.i, 1)[0];
    shots.splice(d.target, 0, moved);
    state.video.activeShot = d.target;
    stRenderShotTabs();
    stRenderShots();
    stOnCanvas();
    schedulePreview?.();
  } else {
    stSelectShot(d.i);
  }
}

function stLoraOptionsHtml() {
  const loras = appStatus?.models?.available_loras || [];
  const role = inferVideoTargetRoleJs();
  const html = buildGroupedLoraHtml(loras, role, true, false);
  return html.replace(/<option value="/g, '<option value="');
}

// 视频主 LoRA 槽：只列加速/蒸馏 LoRA（自动匹配 + 4/8 步 + pika），不含风格 LoRA。
function stLoraPrimaryOptionsHtml() {
  // 主 LoRA 行开放全部已安装 LoRA，分组仅提示匹配度，不隐藏任何用户自装 LoRA。
  const loras = appStatus?.models?.available_loras || [];
  const role = inferVideoTargetRoleJs();
  return buildGroupedLoraHtml(loras, role, true, false);
}

// 视频叠加 LoRA 行：同样开放全部已安装 LoRA，供自由搭配测试。
function stLoraStyleOptionsHtml() {
  const loras = appStatus?.models?.available_loras || [];
  return `<option value="none">不使用</option>` +
    loras.map(l => `<option value="${esc(l.filename)}" data-i18n-skip title="${esc(l.desc || (window.I18n?.text ? I18n.text(loraPurposeJs(l)) : loraPurposeJs(l)))}">${loraOptionLabelJs(l, true)}</option>`).join('');
}

// 切换视频底座后实时重算 LoRA"匹配当前底座"分组。
// 只重建下拉 option，不触碰 stLoras 里的选择值，也不改精度/采样器门禁。
function stRefreshLoraGroups() {
  const m = appStatus?.models || {};
  const loras = m.available_loras || [];
  const wantRole = inferVideoTargetRoleJs();

  // 主工作台：stLoraRows 每一行下拉
  const rows = document.getElementById('stLoraRows');
  if (rows) {
    const primaryHtml = stLoraPrimaryOptionsHtml();
    const styleHtml = stLoraStyleOptionsHtml();
    rows.querySelectorAll('select[data-st-lora-row]').forEach(sel => {
      const prev = sel.value;
      const i = Number(sel.dataset.stLoraRow);
      sel.innerHTML = (i === 0 ? primaryHtml : styleHtml);
      if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
    });
  }

  // 旧版/新手 select 注册表：同样按新底座重分组，但保留各自选中值。
  const vidHtml = buildGroupedLoraHtml(loras, wantRole, true, false);
  ['bVidLora', 'pvLora'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = vidHtml;
    if (prev && [...el.options].some(o => o.value === prev)) el.value = prev;
  });
}

function stSyncLorasToState() {
  const first = stLoras[0] || { file: 'auto', strength: 1.0 };
  state.video.lora = first.file || 'auto';
  state.video.loraStr = Number(first.strength) || 1.0;
  state.video.loraStack = stLoras.slice(1)
    .filter(l => l.file && l.file !== 'none')
    .map(l => ({ file: l.file, strength: Number(l.strength) || 0.8 }));
  const sigEl = document.getElementById('stLoraSigma');
  const blkEl = document.getElementById('stLoraBlocks');
  if (sigEl) sigEl.value = state.video.loraSigma || '';
  if (blkEl) blkEl.value = state.video.loraBlocks || '';
}

// 0.6.3 LoRA 门控：:sigma=<lo>..<hi> 与 :blocks=<spec> 随工作流快照保存，留空不注入。
function stOnLoraGateChange() {
  state.video.loraSigma = (document.getElementById('stLoraSigma')?.value || '').trim();
  state.video.loraBlocks = (document.getElementById('stLoraBlocks')?.value || '').trim();
  if (typeof wfPersistTemp === 'function') wfPersistTemp();
}

function stRenderLoras() {
  const box = document.getElementById('stLoraRows');
  if (!box) return;
  const primaryHtml = stLoraPrimaryOptionsHtml();
  const styleHtml = stLoraStyleOptionsHtml();
  box.innerHTML = stLoras.map((l, i) => `
    <div class="st-lora-row">
      <select class="st-select" data-st-lora-row="${i}" onchange="stLoraChange(${i},'file',this.value)">${i === 0 ? primaryHtml : styleHtml}</select>
      <input class="st-input" type="number" step="0.1" min="0" max="2" value="${Number.isInteger(Number(l.strength)) ? Number(l.strength).toFixed(1) : l.strength}" oninput="stLoraChange(${i},'strength',parseFloat(this.value)||1.0)" />
      <button class="st-btn ghost" onclick="stRemoveLora(${i})">移除</button>
    </div>`).join('');
  box.querySelectorAll('select[data-st-lora-row]').forEach(sel => {
    const row = stLoras[Number(sel.dataset.stLoraRow)];
    if (row && [...sel.options].some(o => o.value === row.file)) sel.value = row.file;
  });
  stSyncLorasToState();
  stApplyTips();
}

function stAddLora() {
  if (stLoras.length >= 8) return toast('最多 8 个 LoRA');
  stLoras.push({ file: 'none', strength: 0.8 });
  stRenderLoras();
}

function stRemoveLora(i) {
  if (stLoras.length <= 1) return toast('至少保留一个 LoRA 行');
  stLoras.splice(i, 1);
  stRenderLoras();
}

function stLoraChange(i, field, value) {
  if (!stLoras[i]) return;
  stLoras[i][field] = value;
  stSyncLorasToState();
  // 加速 LoRA 的具体步数在生成时按模型自动分配，步数框始终保持 0（自动），不在此回填。
  if (i === 0 && field === 'file' && !value) stLoras[0].file = 'auto';
  schedulePreview();
}

function stPickMedia(kind) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = kind === 'image' ? 'image/*' : (kind === 'video' ? 'video/*' : 'audio/*');
  inp.multiple = true;
  inp.onchange = () => { stImportFiles(Array.from(inp.files || []), kind); };
  inp.click();
}
async function stImportFiles(files, kind) {
  let ok = 0, dup = 0;
  const added = [];
  for (const f of files || []) {
    try {
      // Upload needs multipart/form-data; apiJson always forces application/json.
      const fd = new FormData(); fd.append('file', f);
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const res = await resp.json();
      if (!resp.ok) throw new Error(res.detail || '上传失败');
      if (kind !== 'any' && res.media_type && res.media_type !== kind) {
        toast(window.I18n?.language === 'en' ? `Only ${kind} files are supported here` : `此处仅支持导入${kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'}素材`);
        continue;
      }
      const path = res.path || res.file_path || '';
      if (stMedia.some(x => x.path === path)) { dup++; continue; }
      stMedia.push({ path, url: res.url || '', name: res.orig_name || f.name, media_type: res.media_type || (kind === 'any' ? 'image' : kind) });
      added.push(path);
      ok++;
    } catch (err) {
      toast(`导入 ${f.name} 失败：${err.message || err}`);
    }
  }
  if (ok) stSaveMediaOrder();
  stRenderMedia();
  stRenderImgMedia();
  stRenderSlots();
  if (ok || dup) toast(`已导入 ${ok} 个素材${dup ? `，${dup} 个重复素材已复用缓存` : ''}，点缩略图加入槽位`);
  return added;
}

// 媒体库拖拽顺序持久化：存到项目目录 uploads/.media_order.json（随项目走，换机器也有效）。
// 后端 /api/media/library 已按该顺序返回，前端拖拽后异步上报即可。
function stSaveMediaOrder() {
  const names = stMedia.map(x => x.filename || (x.path || '').split(/[\\/]/).pop()).filter(Boolean);
  apiJson('/api/media/library/order', { method: 'POST', body: JSON.stringify({ names }) })
    .catch(() => {});
}

async function stLoadMediaLibrary() {
  try {
    const res = await apiJson('/api/media/library');
    for (const item of res.items || []) {
      if (!stMedia.some(x => x.path === item.path)) stMedia.push(item);
    }
    stRenderMedia();
    stRenderImgMedia();
    // 关闭重开 / 打开工作流后，媒体库就绪时把工作台槽位里已记录的素材重新补齐。
    stRehydrateWorkbenchSlots?.();
  } catch (e) { console.warn('媒体库载入失败', e); }
}

// 工作台槽位只缓存 path，恢复时若媒体库尚未就绪会漏填；媒体库就绪后按完整对象回填并刷新。
function stRehydrateWorkbenchSlots() {
  if (!stShotWorkbench.length) return;
  let changed = false;
  const byPath = new Map((galleryItems || []).map(x => [x.path, x]).concat(stMedia.map(x => [x.path, x])));
  stShotWorkbench.forEach(w => {
    if (!w?.modeSlots) return;
    ['ref', 'fl'].forEach(mode => {
      ['image', 'video', 'audio'].forEach(kind => {
        const arr = w.modeSlots[mode]?.[kind];
        if (!Array.isArray(arr)) return;
        arr.forEach((slot, idx) => {
          // 已恢复完整对象则跳过；仅剩 path 的按媒体库补全 url/name 等字段。
          if (slot && slot.url) return;
          const p = typeof slot === 'string' ? slot : slot?.path;
          const full = p && byPath.get(p);
          if (full) { arr[idx] = { ...full }; changed = true; }
        });
      });
    });
  });
  const active = state.video.activeShot || 0;
  stLoadWorkbench?.(active);
  stRenderSlots?.();
  stPersistWorkbench?.();
  if (changed) stSaveWorkbench?.(active);
}

// 视频素材格子只显示首帧静态图：避免把播放器塞进格子导致叉按钮点不到。
function stThumbUrl(m) {
  const url = m.url || '';
  if (m.media_type !== 'video') return url;
  // uploads 里的落盘名带时间戳前缀，与 m.name(原始名)不一致；从 url 末段取落盘名才找得到文件。
  const fn = (url.split('/').pop() || m.name || '').split('?')[0];
  let kind = 'upload';
  if (url.includes('/outputs/videos/')) kind = 'video';
  else if (url.includes('/outputs/images/')) kind = 'image';
  return '/api/gallery/thumb?kind=' + kind + '&name=' + encodeURIComponent(fn);
}
// 固定波形装饰（生成真实波形成本高，用静态图形即可）。
const ST_AUDIO_WAVE = '<svg viewBox="0 0 120 36" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true"><g fill="#7C3AED">' +
  [3,7,11,6,15,9,20,13,26,17,30,12,24,8,18,11,22,14,28,9,16,6,12,19,25,10,14,7,11,5].map((h,i) =>
    `<rect x="${i*4}" y="${(36-h)/2}" width="2.4" height="${h}" rx="1.2" />`).join('') + '</g></svg>';
const ST_MEDIA_CELL = 58;
/* 媒体库拖拽排序：主媒体条与「全部媒体」浮层共用同一 stMedia 数组，拖后一起重绘即联动。
   注意：图片/视频元素要 pointer-events:none，否则浏览器原生拖拽图片会抢走 div 的 dragstart。 */
let _stMediaDragFrom = -1, _stMediaDragging = false;
function stMediaDragStart(e, i, el) {
  _stMediaDragFrom = i; _stMediaDragging = true;
  stCloseFloatPreview?.();
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', String(i)); } catch (_) {}
  el?.classList.add('dragging');
}
function stMediaDragOver(e, el) {
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('#stMediaStrip .st-media-item, #stMediaFloatGrid .st-media-item').forEach(c => c.classList.remove('dragover'));
  el?.classList.add('dragover');
}
function stMediaDrop(e, i) {
  e.preventDefault();
  const from = _stMediaDragFrom; _stMediaDragFrom = -1;
  if (from < 0 || from === i || from >= stMedia.length || i >= stMedia.length) { stMediaDragEnd(); return; }
  const item = stMedia.splice(from, 1)[0];
  stMedia.splice(i, 0, item);
  stMediaDragEnd();
  stSaveMediaOrder();
  stRenderMedia();
  stRenderMediaFloat?.();       // 浮层开着就一起重绘，两处顺序始终一致
}
function stMediaDragEnd() {
  _stMediaDragFrom = -1; _stMediaDragging = false;
  document.querySelectorAll('#stMediaStrip .st-media-item, #stMediaFloatGrid .st-media-item').forEach(c => c.classList.remove('dragover', 'dragging'));
}
function stMediaCellHtml(m, i) {
  const thumb = m.media_type === 'audio'
    ? `<div class="st-audio-art">${ST_AUDIO_WAVE}</div>`
    : `<img src="${esc(stThumbUrl(m))}" alt="" />`;
  return `<div class="st-media-item" data-mi="${i}" draggable="true" ondragstart="stMediaDragStart(event,${i},this)" ondragover="stMediaDragOver(event,this)" ondrop="stMediaDrop(event,${i})" ondragend="stMediaDragEnd()" onmouseenter="stPreviewMedia(this,${i},true)" onmouseleave="stPreviewMedia(this,${i},false)" onclick="stAddMediaToSlot(${i})" data-tip="点击加入素材库 · 拖动排序">${thumb}<span class="st-media-typ">${esc(m.name || '')}</span><button type="button" class="st-media-x" data-tip="从媒体库移除并删除缓存文件" draggable="false" onclick="event.stopPropagation();stRemoveMedia(${i})">×</button></div>`;
}
function stRenderMedia() {
  const box = document.getElementById('stMediaStrip');
  if (!box) return;
  if (!stMedia.length) {
    box.innerHTML = '<div class="st-media-empty" data-tip="导入图片、视频或音频作为参考素材">导入素材</div>';
    return;
  }
  // 一行能放几个正方形格子（格子 58px + 固定间隙 7px），与 .st-media-strip 的 gap 保持一致。
  const w = box.clientWidth || 560;
  const maxN = Math.max(1, Math.floor((w + 7) / (ST_MEDIA_CELL + 7)));
  let html = '';
  if (stMedia.length > maxN) {
    const show = Math.max(1, maxN - 1);
    for (let i = 0; i < show; i++) html += stMediaCellHtml(stMedia[i], i);
    html += `<div class="st-media-more" onclick="stToggleMediaFloat()" data-tip="${I18n.t('tip.media.expandAll', { n: stMedia.length })}">+${stMedia.length - show}</div>`;
  } else {
    html = stMedia.map((m, i) => stMediaCellHtml(m, i)).join('');
  }
  box.innerHTML = html;
  stMarkUsedMedia?.();
}

/* 媒体浮层：一行占位在主 UI，点击折叠按钮在浮层展开全部媒体，点击加入素材格，已加入标记 ✅ */
function stUsedPaths() {
  const set = new Set();
  // 图片参考会先预处理：槽位 path 是临时预处理文件，原始素材路径在 srcPath。
  // 媒体库格子用原始 path，故两者都要计入，否则图片的「已加入」✅ 判定失败。
  Object.values(stSlots).forEach(arr => arr.forEach(x => {
    if (x.path) set.add(x.path);
    if (x.srcPath) set.add(x.srcPath);
  }));
  return set;
}
function stMarkUsedMedia() {
  const used = stUsedPaths();
  document.querySelectorAll('#stMediaStrip .st-media-item').forEach((el) => {
    const m = stMedia[Number(el.dataset.mi)];
    el.classList.toggle('used', !!(m && used.has(m.path)));
  });
  document.querySelectorAll('#stMediaFloatGrid .st-media-item').forEach((el) => {
    const m = stMedia[Number(el.dataset.mi)];
    el.classList.toggle('used', !!(m && used.has(m.path)));
  });
}
let _stMediaFloatOpen = false;
function stToggleMediaStrip() {
  const strip = document.getElementById('stMediaStrip');
  const btn = document.getElementById('stMediaFold');
  if (!strip) return;
  const open = strip.classList.toggle('expanded');
  btn?.classList.toggle('open', open);
  btn && (btn.title = open ? '收起媒体库' : '展开媒体库');
}
function stToggleMediaFloat() {
  const fl = document.getElementById('stMediaFloat');
  if (fl) { fl.remove(); _stMediaFloatOpen = false; document.removeEventListener('mousedown', stMediaFloatOutside, true); return; }
  const main = document.querySelector('.st-main');
  const strip = document.getElementById('stMediaStrip');
  const mediaCard = strip?.closest('.st-card');
  const rmCard = document.getElementById('stRefmodList')?.closest('.st-card');
  if (!main || !mediaCard || !rmCard) return;
  // 用相对 .st-main 的 content 坐标定位：面板是 .st-main 子元素，滚动时随内容一起翻页。
  const mr = mediaCard.getBoundingClientRect(), rr = rmCard.getBoundingClientRect(), sr = strip.getBoundingClientRect();
  const w = Math.round(rr.width), h = Math.round(rr.height * 2);
  const panel = document.createElement('div');
  panel.id = 'stMediaFloat'; panel.className = 'st-media-float jv-dropzone';
  panel.dataset.drop = 'stMedia'; panel.dataset.dropAccept = 'image/*,video/*,audio/*';
  panel.style.width = w + 'px';
  panel.style.height = h + 'px';
  // 顶部与媒体库卡片顶部对齐；横向放到媒体库右边（RefMod 卡片左侧）。
  panel.style.top = (mr.top - main.getBoundingClientRect().top + main.scrollTop) + 'px';
  const gapLeft = mr.right - main.getBoundingClientRect().left + main.scrollLeft + 10;
  panel.style.left = Math.max(0, gapLeft) + 'px';
  main.appendChild(panel);
  _stMediaFloatOpen = true;
  stRenderMediaFloat();
  document.addEventListener('mousedown', stMediaFloatOutside, true);
}
function stMediaFloatOutside(e) {
  const fl = document.getElementById('stMediaFloat');
  if (!fl) return;
  if (fl.contains(e.target) || e.target.closest?.('.st-media-more')) return;
  stToggleMediaFloat();
}
function stRenderMediaFloat() {
  const fl = document.getElementById('stMediaFloat'); if (!fl) return;
  const gridId = 'stMediaFloatGrid';
  const used = stUsedPaths();
  fl.innerHTML = `<div class="st-media-float-hd"><span>全部媒体 · ${stMedia.length} 项 · 点格子加入素材库</span><button type="button" class="st-btn" onclick="stToggleMediaFloat()" title="收起面板">收起</button></div><div class="st-media-float-grid" id="${gridId}"></div>`;
  const grid = document.getElementById(gridId);
  grid.innerHTML = stMedia.length ? stMedia.map((m, i) => {
    const thumb = m.media_type === 'audio' ? `<div class="st-audio-art">${ST_AUDIO_WAVE}</div>` : `<img src="${esc(stThumbUrl(m))}" alt="" />`;
    return `<div class="st-media-item${used.has(m.path) ? ' used' : ''}" data-mi="${i}" draggable="true" ondragstart="stMediaDragStart(event,${i},this)" ondragover="stMediaDragOver(event,this)" ondrop="stMediaDrop(event,${i})" ondragend="stMediaDragEnd()" onmouseenter="stPreviewMedia(this,${i},true)" onmouseleave="stPreviewMedia(this,${i},false)" onclick="stAddMediaToSlot(${i})" data-tip="点击加入素材库 · 拖动调整顺序" title="${esc(m.name || '')} · 拖动调整顺序">${thumb}<span class="st-media-typ">${esc(m.name || '')}</span><button type="button" class="st-media-x" data-tip="移除" onclick="event.stopPropagation();stRemoveMedia(${i})">×</button></div>`;
  }).join('') : '<div class="st-hint" style="grid-column:1/-1;">还没有媒体，先导入图片/视频/音频</div>';
}
async function stRemoveMedia(i) {
  const m = stMedia[i]; if (!m) return;
  try {
    const res = await apiJson('/api/media/remove', { method: 'POST', body: JSON.stringify({ path: m.path }) });
    const removed = new Set((res.deleted && res.deleted.length) ? res.deleted : [m.path]);
    stCloseFloatPreview();
    for (let k = stMedia.length - 1; k >= 0; k--) {
      if (removed.has(stMedia[k].path)) stMedia.splice(k, 1);
    }
    stSaveMediaOrder();
    for (const kind of ['image', 'video', 'audio']) {
      stSlots[kind] = stSlots[kind].filter(x => !removed.has(x.path));
    }
    // 预处理图是独立缓存文件，原素材移除时后端会连带删除；这里同步清掉生图页的引用。
    if (Array.isArray(state.image?.refs)) {
      state.image.refs = state.image.refs.filter(x => !removed.has(x.path));
      stRenderImgRefs?.();
    }
    stRenderMedia();
    stRenderMediaFloat?.();
    stRenderImgMedia();
    stRenderSlots();
    stSyncSlotsToState();
    toast('已从媒体库移除并删除缓存文件');
  } catch (err) {
    toast(`移除失败：${err.message || err}`);
  }
}

async function stClearMedia(scope) {
  const isImg = scope === 'image';
  const ok = await jvConfirm(
    I18n.t(isImg ? 'media.clearImagesTitle' : 'media.clearMediaTitle'),
    I18n.t(isImg ? 'media.clearImagesDesc' : 'media.clearMediaDesc'),
    I18n.t(isImg ? 'media.clearImages' : 'media.clearMedia'),
    I18n.t('media.clearCancel')
  );
  if (!ok) return;
  try {
    const res = await apiJson('/api/media/clear', {
      method: 'POST',
      body: JSON.stringify({ media_type: isImg ? 'image' : '' })
    });
    const gone = new Set((res.deleted || []).filter(x => typeof x === 'string'));
    const match = m => !isImg || m.media_type === 'image' || gone.has(m.path);
    stCloseFloatPreview();
    for (let k = stMedia.length - 1; k >= 0; k--) if (match(stMedia[k])) stMedia.splice(k, 1);
    stSaveMediaOrder();
    for (const kind of ['image', 'video', 'audio']) {
      stSlots[kind] = stSlots[kind].filter(x => !gone.has(x.path) && !(isImg && kind === 'image'));
    }
    if (Array.isArray(state.image?.refs)) {
      state.image.refs = isImg ? [] : state.image.refs.filter(x => !gone.has(x.path));
      stRenderImgRefs?.();
    }
    if (Array.isArray(stShotWorkbench)) {
      stShotWorkbench.forEach(w => {
        const ms = w?.modeSlots;
        if (!ms) return;
        ['ref', 'fl'].forEach(mode => {
          ['image', 'video', 'audio'].forEach(kind => {
            if (!Array.isArray(ms[mode]?.[kind])) return;
            ms[mode][kind] = ms[mode][kind].filter(x => !gone.has(x?.path) && !(isImg && kind === 'image'));
          });
        });
      });
    }
    stRenderMedia();
    stRenderMediaFloat?.();
    stRenderImgMedia();
    stRenderSlots();
    stSyncSlotsToState();
    wfPersistTemp?.();
    toast(I18n.t(isImg ? 'media.clearImagesDone' : 'media.clearMediaDone'));
  } catch (err) {
    toast(`${I18n.t(isImg ? 'media.clearImages' : 'media.clearMedia')}失败：${err.message || err}`);
  }
}

let _stAudioPlayTimer = null, _stPreviewHideTimer = null;
function stCloseFloatPreview() {
  clearTimeout(_stAudioPlayTimer); _stAudioPlayTimer = null;
  clearTimeout(_stPreviewHideTimer); _stPreviewHideTimer = null;
  const p = document.getElementById('stFloatPreview');
  if (p) { p.querySelectorAll('audio,video').forEach(el => { try { el.pause(); } catch {} }); p.remove(); }
}
function stPreviewMedia(el, i, show, videoSound) {
  if (_stMediaDragging) return;  // 拖拽排序期间不弹悬停预览，避免浮窗挡住落点
  if (!show) {
    // 延迟移除：让鼠标有机会从格子移到浮窗上操作播放器。
    clearTimeout(_stAudioPlayTimer); _stAudioPlayTimer = null;
    clearTimeout(_stPreviewHideTimer);
    _stPreviewHideTimer = setTimeout(stCloseFloatPreview, 260);
    return;
  }
  clearTimeout(_stAudioPlayTimer); _stAudioPlayTimer = null;
  clearTimeout(_stPreviewHideTimer); _stPreviewHideTimer = null;
  const old = document.getElementById('stFloatPreview'); if (old) old.remove();
  const m = stMedia[i]; if (!m) return;
  const d = document.createElement('div');
  d.id = 'stFloatPreview';
  // 大预览长边封顶 550（即使窗口最大化），只占缩略图旁边，不盖住鼠标指向的图。
  d.style.cssText = 'position:fixed;z-index:300;pointer-events:none;max-width:550px;max-height:80vh;background:#fff;border-radius:10px;box-shadow:0 12px 40px rgba(30,24,51,.3);padding:5px;';
  const inner = 'max-width:540px;max-height:min(540px,78vh);display:block;';
  if (m.media_type === 'audio') {
    // 音频：静态波形装饰 + 播放器；悬停 1 秒后才播放，鼠标掠过不发声。
    d.style.pointerEvents = 'auto';
    d.innerHTML = `<div class="st-float-audio"><div class="wave">${ST_AUDIO_WAVE}</div><audio controls preload="metadata" src="${esc(m.url)}"></audio><div class="cap">${esc(m.name)}</div></div>`;
  } else if (m.media_type === 'video') {
    // 视频：左上叠加文件名与真实分辨率（元数据就绪后回填）。
    d.innerHTML = `<div class="st-float-cap"><span class="nm">${esc(m.name || '')}</span><span class="res">—</span></div>`
      + `<video src="${esc(m.url)}" controls autoplay muted style="${inner}"></video>`;
    const v = d.querySelector('video');
    const fill = () => {
      if (!v?.videoWidth) return;
      const r = d.querySelector('.st-float-cap .res');
      if (r) r.textContent = `${v.videoWidth}×${v.videoHeight}`;
    };
    if (v?.readyState >= 1) fill(); else v?.addEventListener('loadedmetadata', fill, { once: true });
    if (videoSound) {
      // 超分页资产库快选：悬停后延迟 1 秒取消静音播放，鼠标掠过不发声。
      d.style.pointerEvents = 'auto';
      _stAudioPlayTimer = setTimeout(() => { stPlayVideoUnmuted(v); _stAudioPlayTimer = null; }, 1000);
    }
  } else {
    // 图片：左上叠加文件名与真实分辨率（图片解码后回填）。
    d.innerHTML = `<div class="st-float-cap"><span class="nm">${esc(m.name || '')}</span><span class="res">—</span></div>`
      + `<img src="${esc(m.url)}" style="${inner}" />`;
    const im = d.querySelector('img');
    const fill = () => {
      if (!im?.naturalWidth) return;
      const r = d.querySelector('.st-float-cap .res');
      if (r) r.textContent = `${im.naturalWidth}×${im.naturalHeight}`;
    };
    if (im?.complete && im.naturalWidth) fill(); else im?.addEventListener('load', fill, { once: true });
  }
  document.body.appendChild(d);
  d.addEventListener('mouseenter', () => { clearTimeout(_stPreviewHideTimer); _stPreviewHideTimer = null; });
  d.addEventListener('mouseleave', () => { clearTimeout(_stPreviewHideTimer); _stPreviewHideTimer = setTimeout(stCloseFloatPreview, 260); });
  if (m.media_type === 'audio') {
    const audio = d.querySelector('audio');
    if (audio) _stAudioPlayTimer = setTimeout(() => { audio.play().catch(() => {}); _stAudioPlayTimer = null; }, 1000);
  }
  // 躲避策略：优先缩略图右侧（竖版图也从右边出现，不挡鼠标），右侧放不下再左侧，最后才上下。
  const rect = (el && el.getBoundingClientRect) ? el.getBoundingClientRect() : (event?.currentTarget?.getBoundingClientRect?.());
  if (rect) {
    const pw = d.offsetWidth, ph = d.offsetHeight, gap = 12, pad = 8;
    const vw = window.innerWidth, vh = window.innerHeight;
    let left, top;
    const rightSpace = vw - rect.right - gap - pad;
    const leftSpace = rect.left - gap - pad;
    if (rightSpace >= pw) {                       // 右侧够宽 → 出现于右边（首选）
      left = rect.right + gap;
      top = rect.top;
    } else if (leftSpace >= pw) {                 // 右侧不够 → 出现于左边
      left = rect.left - pw - gap;
      top = rect.top;
    } else {                                       // 左右都不够 → 上下躲避
      left = rect.left + rect.width / 2 - pw / 2;
      top = rect.top - ph - gap;
      if (top < pad) top = rect.bottom + gap;
    }
    left = Math.max(pad, Math.min(left, vw - pw - pad));
    top = Math.max(pad, Math.min(top, vh - ph - pad));
    d.style.left = Math.round(left) + 'px';
    d.style.top = Math.round(top) + 'px';
  }
}

async function stAddMediaToSlot(i) {
  const m = stMedia[i]; if (!m) return;
  const common = stCommonOn();
  if (!common && stRefMode === 'fl' && m.media_type !== 'image') return toast('首尾帧模式只支持图片素材');
  const arr = common ? stCommonSlots[m.media_type] : stSlots[m.media_type];
  const cap = common ? stCommonBase[m.media_type] : stCapFor(m.media_type);
  if (arr.length >= cap) return toast(`${common ? '公共' : ''}${m.media_type === 'image' ? '图片' : m.media_type === 'video' ? '视频' : '音频'}参考槽已满（${cap}）`);
  if (m._prepping) return toast('正在处理这张图片，请稍候');
  let slotItem = { path: m.path, url: m.url, name: m.name, w: m.w || 0, h: m.h || 0, srcPath: m.path, srcUrl: m.url };
  // 图片参考先按视频页预处理参数缩放对齐，避免 4K 原图直接吃显存。
  if (m.media_type === 'image') {
    const s = stImgPrepSettings('vid');
    m._prepping = true;
    const btn = document.querySelectorAll('#stMediaStrip .st-media-item')[i];
    if (btn) btn.classList.add('prepping');
    try {
      const blob = await stPrepImageBlob(m, s);
      const fd = new FormData();
      fd.append('scope', 'prep');
      fd.append('src', m.path || '');
      fd.append('file', blob, (m.name || 'ref').replace(/\.[^.]+$/, '') + '_prep.png');
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const res = await resp.json();
      if (!resp.ok) throw new Error(res.detail || '上传失败');
      const meta = blob._prepMeta || {};
      slotItem = { path: res.path, url: res.url, name: res.orig_name || m.name, w: meta.w || 0, h: meta.h || 0,
        srcPath: m.path, srcUrl: m.url, srcW: meta.srcW, srcH: meta.srcH, prepSig: meta.sig };
    } catch (e) { toast('参考图预处理失败，改用原图：' + e.message); }
    finally { m._prepping = false; if (btn) btn.classList.remove('prepping'); }
    if (slotItem.w && slotItem.h && stRefMode === 'fl' && document.getElementById('stFirstFrameRatio')?.checked) stOnFirstFrameRatio();
  }
  arr.push(slotItem);
  // 该文件此前若被判过丢失（删除后又重新导入），清缓存让它重新探测，避免误报。
  if (slotItem.url && typeof _stFileAlive !== 'undefined') _stFileAlive.delete(slotItem.url);
  // 首帧图像比例需要首图宽高：异步探测后回填（本地 URL 立即可读）。
  if (m.media_type === 'image' && !slotItem.w && !slotItem.h && m.url) {
    const probe = new Image();
    probe.onload = () => {
      slotItem.w = probe.naturalWidth; slotItem.h = probe.naturalHeight;
      m.w = slotItem.w; m.h = slotItem.h;
      if (stRefMode === 'fl' && document.getElementById('stFirstFrameRatio')?.checked) stOnFirstFrameRatio();
    };
    probe.src = m.url;
  }
  stRenderSlots();
  if (common) {
    stPersistCommonSlots();
  } else {
    stSyncSlotsToState();
    stSaveWorkbench(state.video.activeShot || 0);
  }
  stRenderMediaFloat?.();
  const label = stRefMode === 'fl' && m.media_type === 'image'
    ? (arr.length === 1 ? '首帧' : '尾帧')
    : `<${m.media_type === 'image' ? 'Picture' : m.media_type === 'video' ? 'Video' : 'Audio'} ${arr.length}>`;
  toast(`已加入${common ? '公共' : ''}${stRefMode === 'fl' ? '首尾帧' : '参考'}槽 ${label}`);
}

function stRemoveSlot(kind, i) {
  stSlots[kind].splice(i, 1);
  stRenderSlots();
  stSyncSlotsToState();
  stSaveWorkbench(state.video.activeShot || 0);
  stRenderMediaFloat?.();
}

function stCapFor(kind) {
  if (stRefMode === 'fl') return kind === 'image' ? 2 : 0;
  return stSlotCaps[kind] || ST_CAP_RANGE[kind].base;   // 基础九宫格 + 用户通过 +/− 扩展的格子
}

function stSetRefMode(mode) {
  if (!['fl', 'ref'].includes(mode)) return;
  if (mode === 'fl' && typeof stPinDisable === 'function') stPinDisable();
  const i = state.video.activeShot || 0;
  // 切换模式不清空：把当前模式素材存进工作台，再恢复目标模式各自的素材。
  stEnsureWorkbench(i + 1);
  const w = stShotWorkbench[i];
  w.modeSlots[stRefMode] = stCloneSlots();
  stRefMode = mode;
  w.refMode = mode;
  const src = w.modeSlots[mode] || { image: [], video: [], audio: [] };
  stSlots.image = (src.image || []).map(x => ({ ...x }));
  stSlots.video = (src.video || []).map(x => ({ ...x }));
  stSlots.audio = (src.audio || []).map(x => ({ ...x }));
  stPersistWorkbench();
  document.querySelectorAll('#stRefModes .st-ref-mode').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  const hint = document.getElementById('stRefModeHint');
  if (hint) hint.textContent = mode === 'fl' ? '首尾帧：可只放首帧或尾帧' : '不添加任何素材即为文生视频';
  const flOpt = document.getElementById('stFlOptions');
  if (flOpt) flOpt.classList.toggle('hidden', mode !== 'fl');
  stRenderSlots();
  stOnFirstFrameRatio();
  stSyncSlotsToState();
}

// 首帧图像比例：按首图宽高比 + 上方分辨率档位（百万像素）算尺寸；自定义宽高失效。
function stOnFirstFrameRatio() {
  const on = document.getElementById('stFirstFrameRatio')?.checked === true && stRefMode === 'fl';
  const wEl = document.getElementById('stWidth'), hEl = document.getElementById('stHeight');
  const mpEl = document.getElementById('stMp');
  if (wEl) wEl.disabled = on;
  if (hEl) hEl.disabled = on;
  if (mpEl) mpEl.disabled = on;
  if (on) {
    const first = stSlots.image[0];
    if (first?.w && first?.h) {
      const mp = Number(document.getElementById('stMp')?.value || 0.98);
      const scale = Math.sqrt(mp * 1e6 / (first.w * first.h));
      const w = stSnap32(first.w * scale, true);
      const h = stSnap32(first.h * scale, true);
      if (wEl) wEl.value = String(w);
      if (hEl) hEl.value = String(h);
    }
  }
  stOnCanvas();
}

/* 提示词真正引用的素材编号（按类型分组）。红光只由「引用 + 槽位是否为空」决定，
   与素材是否仍在媒体库无关，避免未被引用的格子误报、被引用的空格子漏报。 */
function stPromptRefSet() {
  const rich = document.getElementById('stPromptRich');
  const out = { image: new Set(), video: new Set(), audio: new Set() };
  if (!rich) return out;
  const map = { Picture: 'image', Video: 'video', Audio: 'audio' };
  const re = /<(Picture|Video|Audio)\s*(\d+)>/gi;
  let m;
  while ((m = re.exec(rich.textContent || '')) !== null) {
    const kind = map[m[1]];
    if (kind) out[kind].add(Number(m[2]));
  }
  return out;
}
// 不重建槽位 DOM 的轻量刷新：输入/粘贴后即时同步红光，不打断正在输入的光标。
function stMarkMissingSlots() {
  // 公共素材模式：主格子显示的是公共素材，不参与提示词 @ 引用，清掉红光/绿标后返回。
  if (typeof stCommonOn === 'function' && stCommonOn()) {
    ['stImgSlots','stVidSlots','stAudSlots'].forEach(id => {
      const box = document.getElementById(id); if (!box) return;
      [...box.children].filter(c => c.classList?.contains('st-slot')).forEach(el => {
        el.classList.remove('st-missing', 'st-ref-used');
        const w = el.querySelector(':scope > .st-slot-missing'); if (w) w.remove();
      });
    });
    return;
  }
  const refs = stPromptRefSet();
  // 每个容器用 [kind, id, 起始序号] 描述；悬浮附加面板的格子从 base 起，序号要加偏移。
  const boxes = [['image','stImgSlots',0], ['image','stFlSlots',0], ['video','stVidSlots',0], ['audio','stAudSlots',0]];
  ST_EXTRA_KINDS.forEach(k => {
    const p = document.getElementById('stExtraPanel-' + k);
    if (p && !p.classList.contains('hidden')) boxes.push([k, 'stExtraPanelGrid-' + k, ST_CAP_RANGE[k].base]);
  });
  boxes.forEach(([kind, id, start]) => {
    const box = document.getElementById(id);
    if (!box) return;
    [...box.children].filter(c => c.classList?.contains('st-slot')).forEach((el, i) => {
      const n = start + i + 1;
      const missing = !el.classList.contains('filled') && refs[kind].has(n);
      el.classList.toggle('st-missing', missing);
      // 仅引用注入：输入/删除引用标记后即时同步绿色高亮（不重建 DOM）。
      el.classList.toggle('st-ref-used', stOnlyRefOn() && el.classList.contains('filled') && refs[kind].has(n));
      let w = el.querySelector(':scope > .st-slot-missing');
      if (missing && !w) {
        w = document.createElement('span');
        w.className = 'st-slot-missing';
        w.textContent = (window.I18n?.t) ? I18n.t('slot.missing') : '⚠️ 缺少素材';
        el.appendChild(w);
      } else if (!missing && w) w.remove();
    });
  });
}

const ST_SLOT_ICONS = {
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9" r="1.6"/><path d="M21 15l-5-5L5 20"/></svg>',
  video: '<svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10 9.2 15 12l-5 2.8z" fill="currentColor" stroke="none"/></svg>',
  audio: '<svg viewBox="0 0 24 24"><path d="M9 17V5l11-2v12"/><circle cx="6" cy="17.5" r="3"/><circle cx="17" cy="15.5" r="3"/></svg>'
};
/* 素材「有记录但文件丢失」检测：探测 item.url 是否真实可达。
   不用 path 是否在媒体库判定——预处理后的图会用新的上传 url，按 path 判会误报。
   别人工作流带来的 url 在本机 404 → 判定丢失，格子换成破图占位 + 闪烁红光 + ⚠️ 警告。 */
const _stFileAlive = new Map();   // url -> true/false（探测结果缓存，避免重复请求）
const ST_BROKEN_ICON = '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 4l18 16M8.5 9.5h.01"/><path d="M21 15l-5-5-4 4-2-2-5 6"/></svg>';
function stFileLost(item) {
  if (!item || !item.url) return false;
  return _stFileAlive.get(item.url) === false;
}
function stProbeSlotFiles() {
  const todo = [];
  for (const kind of ['image', 'video', 'audio']) {
    (stSlots[kind] || []).forEach((item, i) => {
      if (!item || !item.url) return;
      const url = item.url;
      if (!_stFileAlive.has(url)) {
        _stFileAlive.set(url, null);   // null = 探测中
        todo.push({ kind, i, url });
      }
    });
  }
  todo.forEach(({ url }) => {
    fetch(url, { method: 'HEAD', cache: 'no-store' })
      .then(r => _stFileAlive.set(url, !!r.ok))
      .catch(() => _stFileAlive.set(url, false))
      .finally(() => stApplyFileLostCells());
  });
}
// 探测回来后只改格子的丢失样式与占位，不整表重建（避免打断交互）。
function stApplyFileLostCells() {
  const boxes = [['image','stImgSlots',0], ['image','stFlSlots',0], ['video','stVidSlots',0], ['audio','stAudSlots',0]];
  ST_EXTRA_KINDS.forEach(k => {
    const p = document.getElementById('stExtraPanel-' + k);
    if (p && !p.classList.contains('hidden')) boxes.push([k, 'stExtraPanelGrid-' + k, ST_CAP_RANGE[k].base]);
  });
  boxes.forEach(([kind, id, start]) => {
    const box = document.getElementById(id);
    if (!box) return;
    [...box.children].filter(c => c.classList?.contains('st-slot')).forEach((el, i) => {
      const src = (typeof stCommonOn === 'function' && stCommonOn()) ? stCommonSlots
        : (stCommonActive() ? { image: stViewSlots('image'), video: stViewSlots('video'), audio: stViewSlots('audio') } : stSlots);
      const item = (src[kind] || [])[start + i];
      if (!item || !el.classList.contains('filled')) return;
      const lost = stFileLost(item);
      el.classList.toggle('st-filelost', lost);
      let ph = el.querySelector(':scope > .st-slot-broken');
      const realThumb = el.querySelector(':scope > img, :scope > .st-audio-art');
      if (lost) {
        if (realThumb) realThumb.style.display = 'none';
        if (!ph) {
          ph = document.createElement('span');
          ph.className = 'st-slot-broken';
          ph.innerHTML = ST_BROKEN_ICON + '<b>⚠️ 素材丢失</b>';
          el.insertBefore(ph, el.firstChild);
        }
      } else {
        if (ph) ph.remove();
        if (realThumb) realThumb.style.display = '';
      }
    });
  });
}
/* 单个素材格 HTML：主九宫格与悬浮附加面板共用，i 为全局序号（决定 <Picture N> 标签与引用号）。 */
function stSlotHtml(kind, i, bigFl, opt) {
  opt = opt || {};
  const fl = stRefMode === 'fl' && !opt.common;
  const types = { image: 'Picture', video: 'Video', audio: 'Audio' };
  const refs = stPromptRefSet();
  const item = (opt.slots || stSlots)[kind][i];
  // 公共投影格：橙色锁定、不可移除、不可被提示词引用高亮改动；其余保持原行为。
  const isProj = !!(item && item._common && !opt.common);
  const removeFn = opt.remove || 'stRemoveSlot';
  const viewerFn = opt.viewer || 'stOpenMediaViewer';
  const label = `<${types[kind]} ${i + 1}>`;
  const flName = i === 0 ? 'First frame' : 'Last frame';
  const emptyText = fl && bigFl ? flName : label;
  const Tk = k => (window.I18n?.t) ? window.I18n.t(k) : k;
  const tip = `${fl && bigFl ? flName : types[kind] + ' ' + (i + 1)}（${label}）${Tk('tip.slot.addHint')}`;
  if (!item) {
    const missing = !opt.common && refs[kind].has(i + 1);
    const warn = missing ? `<span class="st-slot-missing">⚠️ ${Tk('tip.slot.short')}</span>` : '';
    const mTip = missing ? ' ' + Tk('tip.slot.missing', { label }) : '';
    return `<div class="st-slot${missing ? ' st-missing' : ''}${fl && bigFl ? ' st-fl-slot' : ''}" data-tip="${esc(tip + mTip)}"><span class="st-slot-empty-ico">${ST_SLOT_ICONS[kind]}<b>${esc(emptyText)}</b></span>${warn}</div>`;
  }
  const lost = stFileLost(item);
  const thumb = kind === 'audio'
    ? `<div class="st-audio-art"${lost ? ' style="display:none"' : ''}>${ST_AUDIO_WAVE}</div>`
    : `<img src="${esc(stThumbUrl({ media_type: kind, url: item.url, name: item.name }))}" alt=""${lost ? ' style="display:none"' : ''} />`;
  const broken = lost ? `<span class="st-slot-broken">${ST_BROKEN_ICON}<b>⚠️ ${Tk('tip.slot.broken')}</b></span>` : '';
  const lostTip = lost ? Tk('tip.slot.lost') : '';
  const disp = (kind === 'image') ? stItemDispRes(item, 'vid') : null;
  const resTxt = disp ? `${Math.round(disp.w)}×${Math.round(disp.h)}` : '';
  const resHtml = resTxt ? `<span class="st-slot-res">${esc(resTxt)}</span>` : '';
  const pinned = !opt.common && !isProj && stPinState.enabled && !bigFl && stPinState.cards.some(c => !c.pending && c.path === item.path);
  const refUsed = !opt.common && !isProj && stOnlyRefOn() && !bigFl && refs[kind].has(i + 1);
  const projTip = isProj ? ' · 公共素材（各视频片段复用，只能在公共素材区修改或移除）' : '';
  const removeHtml = isProj ? '' : `<span class="st-slot-x" data-tip="移除该参考素材" onclick="event.stopPropagation();${removeFn}('${kind}',${i})">×</span>`;
  const viewerHtml = isProj
    ? `<span class="st-slot-filled-view" data-tip="点击查看大图" onclick="event.stopPropagation();stPreviewCommonMedia('${kind}',${i})"></span>`
    : `<span class="st-slot-filled-view" data-tip="点击查看大图" onclick="${viewerFn}('${kind}',${i})"></span>`;
  return `<div class="st-slot filled${isProj ? ' st-common-proj' : ''}${fl && bigFl ? ' st-fl-slot' : ''}${lost ? ' st-filelost' : ''}${pinned ? ' st-pinned' : ''}${refUsed ? ' st-ref-used' : ''}" data-tip="${esc(tip + ' · ' + item.name + (resTxt ? ' · ' + resTxt : '') + lostTip + projTip + (pinned ? ' · 已钉帧，可同时被提示词引用' : '') + (refUsed ? ' · 已被提示词引用，将注入' : ''))}">${broken}${thumb}${viewerHtml}<span class="st-slot-n">${esc(fl && bigFl ? flName : label)}</span>${resHtml}${removeHtml}</div>`;
}
function stRenderSlots() {
  if (typeof stPinReconcile === 'function') stPinReconcile();
  const common = typeof stCommonOn === 'function' && stCommonOn();
  const fl = stRefMode === 'fl' && !common;   // 公共素材模式不走首尾帧，始终三组九宫格
  // 首帧模式：显示两个等宽大格 + 比例开关，隐藏三组九宫格
  const imgGroup = document.getElementById('stImgGroup'), vidGroup = document.getElementById('stVidGroup'), audGroup = document.getElementById('stAudGroup'), flGroup = document.getElementById('stFlGroup');
  if (imgGroup) imgGroup.style.display = fl ? 'none' : '';
  if (vidGroup) vidGroup.style.display = fl ? 'none' : '';
  if (audGroup) audGroup.style.display = fl ? 'none' : '';
  if (flGroup) flGroup.classList.toggle('hidden', !fl);
  if (fl) {
    const flBox = document.getElementById('stFlSlots');
    if (flBox) flBox.innerHTML = [0, 1].map(i => stSlotHtml('image', i, true)).join('');
  } else {
    // 公共素材编辑视图：主格子渲染 stCommonSlots（1:1 同位置，仅配色不同）。
    // 视频片段视图（含开关关闭但已配置公共素材）：渲染「公共投影 + 自己的素材」，统一排号，
    //   公共投影格橙色锁定、不可移除；编号即全局编号，提示词/@菜单/下发 ref 共用同一套。
    let opt = {};
    if (common) {
      opt = { slots: stCommonSlots, common: true, remove: 'stRemoveCommonSlot', viewer: 'stOpenCommonMediaViewer' };
    } else if (stCommonActive()) {
      const vm = {};
      ST_EXTRA_KINDS.forEach(k => { vm[k] = stViewSlots(k); });
      // 视图含公共锁定格 + 自己的素材：普通格移除/预览必须把视图排号映射回本地索引。
      opt = { slots: vm, remove: 'stRemoveViewSlot', viewer: 'stOpenViewMediaViewer' };
    }
    [['image','stImgSlots'], ['video','stVidSlots'], ['audio','stAudSlots']].forEach(([kind, id]) => {
      const box = document.getElementById(id); if (!box) return;
      const base = common ? stCommonBase[kind] : ST_CAP_RANGE[kind].base;
      let html = '';
      for (let i = 0; i < base; i++) html += stSlotHtml(kind, i, false, opt);
      box.innerHTML = html;
    });
    if (!common) ST_EXTRA_KINDS.forEach(k => { if (typeof stRenderExtraPanel === 'function') stRenderExtraPanel(k); });
  }
  stMarkUsedMedia?.();
  if (typeof stRefreshPromptTags === 'function') stRefreshPromptTags();
  if (typeof stRenderCommonPromptCard === 'function') stRenderCommonPromptCard();
  if (typeof stProbeSlotFiles === 'function') stProbeSlotFiles();
}

/* ===== 公共素材（多视频片段共用的角色/声音） =====
   开关开启后素材库与提示词区切换为公共编辑视图；公共提示词 subject_definitions: 之后的内容
   在提交副本里注入每个视频片段的 subject_definitions: 之后，公共素材前置到每镜 ref，
   视频片段自身标签按公共素材数量偏移重编号。不改 state / 视频片段富文本 UI。 */
const ST_COMMON_ON_KEY = 'jvCommonOn';
const ST_COMMON_PROMPT_KEY = 'jvCommonPrompt';
const ST_COMMON_SLOTS_KEY = 'jvCommonSlots';
const stCommonBase = { image: 9, video: 3, audio: 3 };
const stCommonSlots = { image: [], video: [], audio: [] };
function stCommonOn() {
  const el = document.getElementById('stCommonOn');
  return !!(el && el.checked);
}
const ST_COMMON_PROMPT_DEFAULT = 'subject_definitions:\n<Subject N>可复用视频主体，由<Picture N>定义外形，<Video N>提供动态运动参考，<Audio N>绑定对应声效时序，确保跨帧特征稳定统一。';
function stOnCommonToggle() {
  const on = stCommonOn();
  try { localStorage.setItem(ST_COMMON_ON_KEY, on ? '1' : '0'); } catch (e) {}
  // 原地切换：素材库/提示词区整块背景变橘黄，标题改「公共」，格子1:1原位重渲染。无动画无覆盖层。
  const left = document.getElementById('stHubLeft'), right = document.getElementById('stHubRight');
  if (left) left.classList.toggle('st-common-mode', on);
  if (right) right.classList.toggle('st-common-mode', on);
  const hubTitle = document.getElementById('stHubTitle');
  if (hubTitle) hubTitle.textContent = on ? '公共素材库' : '素材库';
  const capIds = [['stImgCapText','参考图像'], ['stVidCapText','参考视频'], ['stAudCapText','参考音频']];
  capIds.forEach(([id, base]) => { const el = document.getElementById(id); if (el) el.textContent = on ? ('公共' + base) : base; });
  const pTitle = document.getElementById('stPromptTitleText');
  if (pTitle) pTitle.textContent = on ? '公共提示词输入区' : '提示词输入区';
  const rich = document.getElementById('stPromptRich'), commonTa = document.getElementById('stCommonPrompt');
  if (rich) rich.classList.toggle('hidden', on);
  if (commonTa) commonTa.classList.toggle('hidden', !on);
  // 互斥：开启公共素材自动关闭关键帧钉帧。
  if (on && typeof stPinDisable === 'function') stPinDisable();
  if (on && typeof stSetEditorWhich === 'function') stSetEditorWhich('common');
  if (typeof stRichUpdateButtons === 'function') stRichUpdateButtons();
  if (typeof stRenderSlots === 'function') stRenderSlots();
  if (typeof wfPersistTemp === 'function') wfPersistTemp();
}
/* 双编辑器上下文：公共提示词区与视频片段提示词区共用卡片化引擎，靠 which 区分。 */
let _stEditorWhich = 'shot';
function stSetEditorWhich(which) { _stEditorWhich = which === 'common' ? 'common' : 'shot'; }
function stEditorEl(which) {
  const w = which || _stEditorWhich;
  return document.getElementById(w === 'common' ? 'stCommonPrompt' : 'stPromptRich');
}
function stCommonPromptText() {
  const el = document.getElementById('stCommonPrompt');
  return el ? stPromptRichToText(el) : '';
}
// 从纯文本设置公共提示词（恢复/快照/重置用）：先写纯文本，再全量卡片化。
function stSetCommonPromptText(text) {
  const el = document.getElementById('stCommonPrompt');
  if (!el) return;
  el.textContent = String(text || '');
  stHighlightTags('common');
  stRenderCommonPromptCard();
  stRichRecord('common'); // 整体替换记为一条；_stRichApplying 时自动跳过
}
let _stCommonHighlightTimer = null;
function stOnCommonPromptInput(fromPaste = false) {
  stRichRecordDebounced('common'); // 撤销历史：连续打字合并为一条
  try { localStorage.setItem(ST_COMMON_PROMPT_KEY, stCommonPromptText()); } catch (e) {}
  // 与视频片段提示词一致：输入 @ 弹引用菜单；粘贴只当普通文本，不弹菜单。
  if (fromPaste) { stHideAtMenu(); }
  else { stDetectAtMenu('common'); }
  // 输入完整 <Picture N>（大小写/无空格均可）后延时转卡片，不打断光标。
  clearTimeout(_stCommonHighlightTimer);
  _stCommonHighlightTimer = setTimeout(() => {
    const el = document.getElementById('stCommonPrompt');
    if (!el) return;
    const sel = window.getSelection();
    const editable = !!(sel && sel.anchorNode && !sel.anchorNode.parentElement?.closest?.('.st-ref-tag'));
    const txt = stPromptRichToText(el);
    if (editable && /<(Picture|Video|Audio)\s*(\d+)>/i.test(txt)) {
      stHighlightTags('common');
      try { localStorage.setItem(ST_COMMON_PROMPT_KEY, stCommonPromptText()); } catch (e) {}
    }
    stRenderCommonPromptCard();
  }, 600);
  stRenderCommonPromptCard();
  if (typeof wfPersistTemp === 'function') wfPersistTemp();
}
// 视频片段视图顶部的「公共提示词只读卡片」：整段公共提示词，标签渲染成缩略图卡片，不可编辑。
function stRenderCommonPromptCard() {
  const card = document.getElementById('stCommonPromptCard');
  const body = document.getElementById('stCommonPromptCardBody');
  if (!card || !body) return;
  const show = !commonOnSafe() && stCommonActive() && !!stCommonPromptText().trim();
  card.classList.toggle('hidden', !show);
  if (!show) return;
  const text = stCommonPromptText();
  // 逐行渲染：标签用 stRefTagHtml 生成只读卡片，其余文本转义保留。
  let html = '';
  ST_TAG_RE.lastIndex = 0;
  let last = 0, m;
  while ((m = ST_TAG_RE.exec(text)) !== null) {
    html += esc(text.slice(last, m.index));
    html += stRefTagHtml(m[1], Number(m[2]));
    last = m.index + m[0].length;
  }
  html += esc(text.slice(last));
  body.innerHTML = html;
}
function stGotoCommonEdit() {
  const el = document.getElementById('stCommonOn');
  if (el && !el.checked) { el.checked = true; stOnCommonToggle(); }
  if (typeof wfPersistTemp === 'function') wfPersistTemp();
}
function stPersistCommonSlots() {
  try { localStorage.setItem(ST_COMMON_SLOTS_KEY, JSON.stringify(stCommonSlots)); } catch (e) {}
  if (typeof wfPersistTemp === 'function') wfPersistTemp();
}
function stCommonRestore() {
  let on = false, prompt = null, raw = null;
  try {
    on = localStorage.getItem(ST_COMMON_ON_KEY) === '1';
    prompt = localStorage.getItem(ST_COMMON_PROMPT_KEY);
    raw = JSON.parse(localStorage.getItem(ST_COMMON_SLOTS_KEY) || 'null');
  } catch (e) {}
  const el = document.getElementById('stCommonOn');
  if (el) el.checked = on;
  stSetCommonPromptText((prompt === null || prompt === undefined) ? ST_COMMON_PROMPT_DEFAULT : prompt);
  if (raw) ['image', 'video', 'audio'].forEach(k => {
    stCommonSlots[k] = (raw[k] || []).filter(x => x && x.path).map(x => ({ ...x }));
  });
  stOnCommonToggle();
  if (typeof stRichReset === 'function') stRichReset('common'); // 恢复后建立公共区撤销基线
}
function stRenderCommonSlots() {
  // 公共素材格子已由 stRenderSlots 原地渲染（stCommonSlots）；保留此函数兼容旧调用点。
  if (typeof stRenderSlots === 'function') stRenderSlots();
}
// 视频片段视图里点击公共投影格：视图编号 -> 公共本地索引后打开大图。
function stPreviewCommonMedia(kind, viewN) {
  const loc = stViewToLocal(kind, viewN);
  if (!loc.common) return;
  return stOpenCommonMediaViewer(kind, loc.i);
}
function stRemoveCommonSlot(kind, i) {
  if (!stCommonOn()) return toast('请先打开「公共素材」开关');
  if (!stCommonSlots[kind]?.[i]) return;
  stCommonSlots[kind].splice(i, 1);
  stRenderCommonSlots();
  stPersistCommonSlots();
}
function stOpenCommonMediaViewer(kind, i) {
  const item = stCommonSlots[kind]?.[i];
  if (!item?.url) return;
  if (typeof stOpenMediaViewerUrl === 'function') return stOpenMediaViewerUrl(item.url, item.name, kind, item.path);
  window.open(item.url, '_blank');
}
function stCommonSnapshot() {
  return {
    on: stCommonOn(), prompt: stCommonPromptText(),
    slots: {
      image: stCommonSlots.image.map(x => ({ ...x })),
      video: stCommonSlots.video.map(x => ({ ...x })),
      audio: stCommonSlots.audio.map(x => ({ ...x }))
    }
  };
}
function stCommonApplySnapshot(snap) {
  if (!snap) return;
  const el = document.getElementById('stCommonOn');
  if (el) el.checked = !!snap.on;
  stSetCommonPromptText(snap.prompt || '');
  ['image', 'video', 'audio'].forEach(k => {
    stCommonSlots[k] = (snap.slots?.[k] || []).filter(x => x && x.path).map(x => ({ ...x }));
  });
  stOnCommonToggle();
}
function stCommonReset() {
  const el = document.getElementById('stCommonOn'); if (el) el.checked = false;
  stSetCommonPromptText(ST_COMMON_PROMPT_DEFAULT);
  ['image', 'video', 'audio'].forEach(k => { stCommonSlots[k] = []; });
  stOnCommonToggle();
}
/* ---- 公共设定注入多视频片段：subject_definitions 块 + 公共素材前置 + 视频片段标签偏移 ---- */
function stCommonSubjectBlock(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  const m = /^subject_definitions:\s*$/mi.exec(s);
  if (!m) return s;
  let after = s.slice(m.index + m[0].length).replace(/^\s*\n/, '');
  const next = /^[A-Za-z_][A-Za-z0-9_]*:\s*$/mi.exec(after);
  if (next) after = after.slice(0, next.index);
  return after.trim();
}
function stCommonInjectIntoPrompt(prompt, block) {
  const s = String(prompt || '');
  if (!block) return s;
  const m = /^subject_definitions:\s*$/mi.exec(s);
  if (!m) return 'subject_definitions:\n' + block + '\n' + s;
  const at = m.index + m[0].length;
  return s.slice(0, at) + '\n' + block + '\n' + s.slice(at);
}
function stApplyCommonToShots(p) {
  if (!p || !stCommonActive()) return p;
  const commonText = stCommonPromptText();
  const commonRefs = ['image', 'video', 'audio'].flatMap(k => stCommonSlots[k].map(x => x.path).filter(Boolean));
  if (!commonRefs.length && !commonText.trim()) return p;
  if (p.video_submode === 'shots') {
    const shots = (Array.isArray(p.shots) ? p.shots : []).map(sh => {
      const s = { ...sh };
      // 统一排号：提示词里的编号就是全局编号，不再偏移；公共提示词按六段标签与视频片段提示词合并。
      s.prompt = stMergeSectionText(commonText, String(s.prompt || ''));
      // 每镜都引用相同的公共素材，再接该镜独立素材；后端为每镜复制独立副本，避免重复路径丢失。
      s.ref = [...commonRefs, ...(Array.isArray(sh.ref) ? sh.ref : sh.ref ? [sh.ref] : [])];
      return s;
    });
    return { ...p, shots, common_refs: commonRefs };
  }
  // 单视频片段（multiref / standard / fl2va）：公共素材与公共提示词同样必须注入。
  // 之前只对 shots 模式注入，导致只设一个视频片段时公共素材/公共提示词全部丢失，
  // 下发的 tela 命令没有任何 --ref，生成角色与参考图毫无关联。
  const isVid = x => /\.(mp4|mov|webm|avi|mkv|m4v)$/i.test(x || '');
  const isAud = x => /\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(x || '');
  const pubImg = (stCommonSlots.image || []).map(x => x.path).filter(Boolean);
  const pubVid = (stCommonSlots.video || []).map(x => x.path).filter(Boolean);
  const pubAud = (stCommonSlots.audio || []).map(x => x.path).filter(Boolean);
  const own = Array.isArray(p.ref_items) ? p.ref_items : [];
  const ownImg = own.filter(x => !isVid(x) && !isAud(x));
  const ownVid = own.filter(isVid);
  const ownAud = own.filter(isAud);
  // ref_items 段顺序 = 图片 + 视频 + 音频（后端按扩展名切成 <Picture N>/<Video N>/<Audio N>）。
  // 公共素材占每段头部，片段自己的跟随其后，与提示词里的全局编号一致。
  const ref_items = [...pubImg, ...ownImg, ...pubVid, ...ownVid, ...pubAud, ...ownAud];
  // standard 分支后端只取 ref_image，会丢弃公共视频/音频与多图；合并后多于 1 项时切 multiref 全量下发。
  const out = { ...p, ref_items, common_refs: commonRefs };
  if (ref_items.length > 1 && out.video_submode === 'standard') out.video_submode = 'multiref';
  if (commonText.trim()) out.prompt = stMergeSectionText(commonText, String(p.prompt || ''));
  out.ref_image = ref_items.filter(x => !isVid(x) && !isAud(x))[0] || '';
  out.audio_file = ref_items.filter(isAud)[0] || '';
  return out;
}

/* ===== 公共素材统一排号（视图层） =====
   公共素材占用每种类型的头部格子：<Picture 1..cImg> / <Video 1..cVid> / <Audio 1..cAud>；
   视频片段自己的素材从 cImg+1 起排。这样提示词里的编号就是全局编号，@ 引用、卡片缩略图、
   下发 ref 三者共用同一套序号，无需任何偏移。
   存储仍分离：公共素材在 stCommonSlots，视频片段自己的在 stSlots；只有「视图」把二者拼起来。 */
const ST_VIEW_KINDS = { image: 'Picture', video: 'Video', audio: 'Audio' };
function stCommonCount(kind) { return (stCommonSlots[kind] || []).length; }
function stHasCommonAssets() { return stCommonCount('image') + stCommonCount('video') + stCommonCount('audio') > 0; }
// 公共素材是否对当前视频片段生效：开关开启「或」已配置过公共素材（关掉开关后公共素材仍投影，仅不可编辑）。
function stCommonActive() { return stCommonOn() || stHasCommonAssets() || stCommonPromptText().trim() !== ST_COMMON_PROMPT_DEFAULT.trim(); }
// 视图素材数组：公共素材在前（锁定）+ 视频片段自己的在后。用于格子渲染 / @ 菜单 / 卡片缩略图。
function stViewSlots(kind) {
  const pub = (stCommonSlots[kind] || []).map(x => ({ ...x, _common: true }));
  const own = (stSlots[kind] || []).map(x => ({ ...x, _common: false }));
  return pub.concat(own);
}
function stViewItem(kind, n) { return stViewSlots(kind)[Number(n) - 1] || null; }
// 把「视图编号」拆回 (来源数组, 本地索引)：公共段直接索引 stCommonSlots，自己的段减掉公共数量。
function stViewToLocal(kind, n) {
  const c = stCommonCount(kind), idx = Number(n) - 1;
  return idx < c ? { common: true, i: idx } : { common: false, i: idx - c };
}
// 本地 stSlots 索引 -> 视图编号（@ 菜单/卡片高亮用）。
function stLocalToView(kind, i) { return Number(i) + stCommonCount(kind) + 1; }
// 统一排号视图里的普通格 × / 大图：映射回本地索引，公共素材占号不再阻塞普通素材移除。
function stRemoveViewSlot(kind, viewI) {
  const loc = stViewToLocal(kind, viewI + 1);
  if (loc.common) return toast('公共素材只能在公共素材区修改或移除');
  return stRemoveSlot(kind, loc.i);
}
function stOpenViewMediaViewer(kind, viewI) {
  const loc = stViewToLocal(kind, viewI + 1);
  if (loc.common) return stPreviewCommonMedia(kind, viewI + 1);
  return stOpenMediaViewer(kind, loc.i);
}

/* ===== 公共提示词 × 视频片段提示词：六段标签内容合并 =====
   两边都用六段格式时，把每个同名标签下的正文合并（公共在前、视频片段在后），
   例：公共 subject_definitions 下 <Subject 1>男主 + 视频片段 subject_definitions 下 <Subject 2>女主
       -> subject_definitions:\n<Subject 1>男主\n<Subject 2>女主。
   非六段标签的普通文本原样保留（公共在前，视频片段在后）。 */
const ST_MERGE_FIELDS = ['subject_definitions', 'summary', 'retention_analysis',
  'detailed_description', 'integrated_multimodal_description',
  'overall_soundscape', 'non_diegetic_music'];
function stParseSections(text) {
  const lines = String(text || '').split('\n');
  const out = { fields: [], map: {}, preamble: [] };
  let cur = null;
  lines.forEach((line, idx) => {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/.exec(line);
    if (m && ST_MERGE_FIELDS.includes(m[1].toLowerCase())) {
      const f = m[1].toLowerCase();
      if (!out.map[f]) { out.map[f] = []; out.fields.push(f); }
      if (m[2].trim()) out.map[f].push(m[2].trim());
      cur = f;
    } else if (cur && !line.trim()) {
      out.map[cur].push(''); // 段内空行保留
    } else if (cur) {
      out.map[cur].push(line.trim());
    } else {
      out.preamble.push(line);
    }
  });
  out.fields.forEach(f => { while (out.map[f].length && !out.map[f][out.map[f].length - 1]) out.map[f].pop(); });
  return out;
}
function stMergeSectionText(commonText, shotText) {
  const c = stParseSections(commonText), s = stParseSections(shotText);
  if (!c.fields.length && !s.fields.length) {
    // 两边都不是六段：公共在前、视频片段在后，中间空行。
    return [String(commonText || '').trim(), String(shotText || '').trim()].filter(Boolean).join('\n\n');
  }
  const order = [];
  c.fields.forEach(f => { if (!order.includes(f)) order.push(f); });
  s.fields.forEach(f => { if (!order.includes(f)) order.push(f); });
  const blocks = [];
  const pre = [(c.preamble || []).join('\n').trim(), (s.preamble || []).join('\n').trim()].filter(Boolean);
  if (pre.length) blocks.push(pre.join('\n'));
  order.forEach(f => {
    const body = (c.map[f] || []).concat(s.map[f] || []).filter((x, i, arr) => x !== '' || (i > 0 && arr[i - 1] !== ''));
    while (body.length && !body[body.length - 1]) body.pop();
    if (body.length) blocks.push(f + ':\n' + body.join('\n'));
  });
  return blocks.join('\n');
}

/* ===== 附加素材悬浮九宫格：图像/视频/音频三个独立面板，可同时打开、横向排列 ===== */
function stExtraPanelEl(kind) { return document.getElementById('stExtraPanel-' + kind); }
function stExtraGridEl(kind) { return document.getElementById('stExtraPanelGrid-' + kind); }
function stRenderExtraPanel(kind) {
  const panel = stExtraPanelEl(kind), grid = stExtraGridEl(kind);
  if (!panel || !grid) return;
  const range = ST_CAP_RANGE[kind]; if (!range) return;
  const base = range.base, cap = stCapFor(kind);
  // 面板内容宽度对齐主九宫格：格子尺寸/图标/颜色/字号与主 UI 完全一致（body 直接用 .st-hub-grid）。
  const mainGrid = document.getElementById(kind === 'image' ? 'stImgSlots' : kind === 'video' ? 'stVidSlots' : 'stAudSlots');
  const mw = mainGrid?.getBoundingClientRect().width || 0;
  if (mw > 0) panel.style.width = Math.round(mw + 22) + 'px';   // 10px padding×2 + 1px border×2
  let html = '';
  let opt = {};
  // 公共素材激活时，视图编号整体后移 cKind；悬浮面板渲染视图 slots 的 [base, cap+c) 段。
  if (!commonOnSafe() && stCommonActive()) {
    const vm = {};
    ST_EXTRA_KINDS.forEach(k => { vm[k] = stViewSlots(k); });
    opt = { slots: vm, remove: 'stRemoveViewSlot', viewer: 'stOpenViewMediaViewer' };
    const c = stCommonCount(kind);
    for (let i = base; i < cap + c; i++) html += stSlotHtml(kind, i, false, opt);
  } else {
    for (let i = base; i < cap; i++) html += stSlotHtml(kind, i, false);
  }
  grid.innerHTML = html;
}
function commonOnSafe() { return typeof stCommonOn === 'function' && stCommonOn(); }
/* 三个附加面板各自固定槽位：在提示词输入区内左中右等分，底边与素材库底部对齐。
   与打开顺序无关；再次点击 +Add 关闭对应的面板。 */
function stLayoutExtraPanels() {
  const area = document.getElementById('stHubRight');
  const hub = document.getElementById('stHubLeft');
  const ar = area?.getBoundingClientRect(), hr = hub?.getBoundingClientRect();
  if (!ar || !hr || ar.width <= 0) return;
  const gap = 10;
  const slotW = (ar.width - gap * 2) / 3;
  const bottom = hr.bottom - 6;
  ST_EXTRA_KINDS.forEach((k, idx) => {
    const p = stExtraPanelEl(k);
    if (!p || p.classList.contains('hidden')) return;
    const w = Math.min(parseFloat(p.style.width) || p.offsetWidth || 258, slotW);
    p.style.width = Math.round(w) + 'px';
    const left = ar.left + idx * (slotW + gap) + (slotW - w) / 2;
    const h = p.offsetHeight;
    const top = Math.max(8, Math.min(window.innerHeight - h - 8, bottom - h));
    p.style.left = Math.round(left) + 'px';
    p.style.top = Math.round(top) + 'px';
  });
}
window.addEventListener('resize', () => stLayoutExtraPanels());
function stOpenExtraPanel(kind) {
  const panel = stExtraPanelEl(kind); if (!panel) return;
  const range = ST_CAP_RANGE[kind]; if (!range) return;
  if (!panel.classList.contains('hidden')) { stCloseExtraPanel(kind); return; }
  // 打开面板 = 固定 12 格（base+12，音视频上限16留1格不填满）；三面板尺寸一致，不增减。
  const target = Math.min(range.base + ST_EXTRA_COUNT, range.max);
  if (stSlotCaps[kind] < target) {
    // 保留用户已放入的额外素材，只补足格子数（不会因已放素材超过 target 而回退）。
    stSlotCaps[kind] = Math.max(target, Math.min(range.max, (stSlots[kind] || []).length));
    stRenderSlots();
    stSyncSlotsToState?.();
    stSaveWorkbench?.(state.video.activeShot || 0);
  }
  stRenderExtraPanel(kind);
  panel.classList.remove('hidden');
  stLayoutExtraPanels();
}
function stCloseExtraPanel(kind) {
  const panel = stExtraPanelEl(kind);
  if (panel) panel.classList.add('hidden');
}
function stExtraPanelDragStart(e, kind) {
  if (e.button !== 0) return;
  if (e.target.closest('button')) return;   // 标题栏 −/+/× 按钮不触发拖动（修掉点叉变成拖动）
  const panel = stExtraPanelEl(kind); if (!panel) return;
  const hd = e.currentTarget;
  const box = panel.getBoundingClientRect();
  const ox = e.clientX - box.left, oy = e.clientY - box.top;
  hd.setPointerCapture?.(e.pointerId);
  const move = (ev) => {
    const left = Math.max(4, Math.min(window.innerWidth - box.width - 4, ev.clientX - ox));
    const top = Math.max(4, Math.min(window.innerHeight - box.height - 4, ev.clientY - oy));
    panel.style.left = left + 'px'; panel.style.top = top + 'px';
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

/* 将工作台界面状态（画布 + 参考素材格）同步到 buildTaskPayload() 读取的 state.video，
   这是让真实出片链路生效的桥接层。 */
function stSyncSlotsToState() {
  const g = id => document.getElementById(id)?.value ?? '';
  // Canvas: aspect / mp / seconds -> state.video
  const asp = g('stAspect') || '16:9';
  const mpRaw = g('stMp') || '0.98';
  const sec = Number(g('stSeconds') || 5);
  state.video.aspect = asp;
  const size = stGetSize();
  const isCustom = (mpRaw === 'custom') || (/\d+x\d+/i.test(String(mpRaw || '')));
  state.video.mp = isCustom ? size.size : mpRaw;
  // 自定义分辨率必须走 size 字段下发：后端 resolve_video_size 只认标准档位的 mp，
  // "960x480" 这类值塞进 mp 会被当无效档位丢弃、回退默认尺寸的 bug。
  state.video.size = isCustom ? size.size : '';
  state.video.width = size.w; state.video.height = size.h;
  const q = stGetQuality();
  state.video.crf = q.crf; state.video.pix_fmt = q.pix_fmt;
  state.video.seconds = sec;
  const richPrompt = typeof stPromptRichToText === 'function' ? stPromptRichToText() : '';
  state.video.prompt = g('stPrompt') || richPrompt || state.video.prompt || '';
  // Legacy selects used by buildTaskPayload's isPro branch
  const bA = document.getElementById('pvAspect'); if (bA) bA.value = asp;
  // Reference slots -> legacy fields by mode
  state.video.multiItems = [];
  state.video.singlePath = ''; state.video.firstPath = ''; state.video.lastPath = ''; state.video.audioPath = '';
  if (stRefMode === 'fl') {
    state.video.submode = stSlots.image.length ? 'fl2va' : 'standard';
    if (stSlots.image[0]) { state.video.firstPath = stSlots.image[0].path; state.video.firstUrl = stSlots.image[0].url; }
    if (stSlots.image[1]) { state.video.lastPath = stSlots.image[1].path; state.video.lastUrl = stSlots.image[1].url; }
  } else {
    stSlots.image.forEach(x => state.video.multiItems.push({ path: x.path, url: x.url, name: x.name, media_type: 'image' }));
    stSlots.video.forEach(x => state.video.multiItems.push({ path: x.path, url: x.url, name: x.name, media_type: 'video' }));
    stSlots.audio.forEach(x => state.video.multiItems.push({ path: x.path, url: x.url, name: x.name, media_type: 'audio' }));
    if (stSlots.audio[0]) state.video.audioPath = stSlots.audio[0].path;
    state.video.submode = state.video.multiItems.length ? 'multiref' : 'standard';
  }
  // 多视频片段：把每个视频片段自己的素材写进 shots[i].ref，供 tela --shots 的 per-shot ref 使用。
  // 先把当前激活视频片段的界面素材落回它的 workbench，确保拿到最新数据（切镜/增删后未保存的情况）。
  const _act = state.video.activeShot || 0;
  if (typeof stEnsureWorkbench === 'function') stEnsureWorkbench((state.video.shots || []).length || 1);
  if (stShotWorkbench[_act]) {
    stShotWorkbench[_act].refMode = stRefMode;
    stShotWorkbench[_act].modeSlots[stRefMode] = stCloneSlots();
  }
  (state.video.shots || []).forEach((shot, i) => {
    const w = stShotWorkbench[i];
    if (!w) { shot.ref = []; return; }
    const mode = w.refMode === 'fl' ? 'fl' : 'ref';
    const slots = w.modeSlots[mode] || { image: [], video: [], audio: [] };
    // 图片 -> <Picture N>、视频 -> <Video N>、音频 -> <Audio N>；顺序与后端编号一致。
    const refs = []
      .concat((slots.image || []).map(x => x.path).filter(Boolean))
      .concat((slots.video || []).map(x => x.path).filter(Boolean))
      .concat((slots.audio || []).map(x => x.path).filter(Boolean));
    shot.ref = refs;
    // 首尾帧模式：per-shot 关键帧一并带上（官方 storyboard 支持 first_frame/last_frame）。
    if (mode === 'fl') {
      shot.first_frame = (slots.image || [])[0]?.path || '';
      shot.last_frame = (slots.image || [])[1]?.path || '';
    } else {
      shot.first_frame = ''; shot.last_frame = '';
    }
  });
}

/* ===== 仅注入提示词引用的素材（真过滤 + 自动重编号） =====
   tela 按 --ref 顺序绑定 <Picture N>/<Video N>/<Audio N>：所有塞进格子的素材都会被后端全量 --ref。
   开启本开关后，提交副本里只保留「被提示词引用过的」+「钉帧图」，并把标签编号重排，省算力。
   只处理 multiref 单段模式：首尾帧(fl2va)的 first/last 与多视频片段(shots)的 per-shot ref 编号体系独立，跳过。
   不改 state / 富文本 UI，只改提交用的 payload 副本，快照与界面始终保留原始引用。 */
function stFilterRefsInPayload(p) {
  if (!stOnlyRefOn() || !p || p.video_submode !== 'multiref') return p;
  const items = Array.isArray(p.ref_items) ? p.ref_items : [];
  if (!items.length) return p;
  // 按类型分组（与后端 img_refs/vid_refs/aud_refs 的切分口径一致：非视非音=图片）
  const isVid = x => /\.(mp4|mov|webm|avi|mkv|m4v)$/i.test(x || '');
  const isAud = x => /\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(x || '');
  const groups = { image: items.filter(x => !isVid(x) && !isAud(x)), video: items.filter(isVid), audio: items.filter(isAud) };
  // 从 prompt 解析引用序号（1-based，kind 内序号）
  const refs = { image: new Set(), video: new Set(), audio: new Set() };
  const tagKind = { Picture: 'image', Video: 'video', Audio: 'audio' };
  const re = /<(Picture|Video|Audio)\s*(\d+)>/gi;
  let m;
  while ((m = re.exec(String(p.prompt || ''))) !== null) {
    const k = tagKind[m[1]]; if (k) refs[k].add(Number(m[2]));
  }
  // 公共素材必保留：公共提示词用 <Subject N>/<Picture N> 描述角色，通常不含数字标签，
  // 若参与「仅引用注入」会被整组剔除，导致生成完全丢失公共素材。
  const pubSet = new Set(Array.isArray(p.common_refs) ? p.common_refs : []);
  // 钉帧图必保留：p.pins 里 "none" 之外对应位置的图片路径来自 ref_items 的图片段，
  // 但 pins CSV 本身没有路径；用 stSlots.image 的钉帧路径映射到图片段序号。
  const pinPaths = new Set((stPinState.enabled ? stPinState.cards : []).filter(c => !c.pending && c.path).map(c => c.path));
  const kept = { image: [], video: [], audio: [] };
  const remap = { image: new Map(), video: new Map(), audio: new Map() };
  ST_EXTRA_KINDS.forEach(kind => {
    groups[kind].forEach((path, i) => {
      const oldN = i + 1;
      const keep = pubSet.has(path) || refs[kind].has(oldN) || (kind === 'image' && pinPaths.has(path));
      if (keep) { remap[kind].set(oldN, kept[kind].length + 1); kept[kind].push(path); }
    });
  });
  // 有任何类型被过滤掉才需要改（全保留时原样返回，避免无谓重编号）
  const changed = ST_EXTRA_KINDS.some(k => kept[k].length !== groups[k].length);
  if (!changed) return p;
  // 重编号 prompt 标签
  let prompt = String(p.prompt || '');
  prompt = prompt.replace(/<(Picture|Video|Audio)\s*(\d+)>/gi, (full, tag, num) => {
    const canon = { picture: 'Picture', video: 'Video', audio: 'Audio' }[tag.toLowerCase()] || tag;
    const n = remap[tagKind[canon]]?.get(Number(num));
    return n ? `<${tag} ${n}>` : full;
  });
  // 重建 ref_items：图片段 + 视频段 + 音频段（后端按此顺序切分）
  const out = { ...p, ref_items: [...kept.image, ...kept.video, ...kept.audio], prompt, common_refs: p.common_refs || [] };
  // 引用的第一张图/音/视频同步到 legacy 字段（后端 standard 兜底与 audio_file 用）
  out.ref_image = kept.image[0] || '';
  out.audio_file = kept.audio[0] || '';
  // pins CSV 按新图片顺序重算：新序号 j 对应的老路径，从老 pins 按老图片序号取帧号
  if (typeof stPinCsv === 'function' && String(p.pins || '')) {
    const oldPins = String(p.pins).split(',');
    const newPins = kept.image.map(path => {
      const oldIdx = groups.image.indexOf(path);
      return oldIdx >= 0 ? (oldPins[oldIdx] || 'none') : 'none';
    });
    out.pins = newPins.join(',');
  }
  return out;
}

/* ---- 缓存刷新（延迟处理）：调整参考图尺寸数值时，格子分辨率实时显示，
   但缓存文件不立即重做；只在「看大图」或「开始生成」时把过期缓存按当前设置重处理，
   避免反复调数值造成重复缩放/上传的资源浪费。 ---- */
function stItemCacheStale(item, page) {
  if (!item || !item.srcUrl) return false;
  if (!item.srcW || !item.srcH) return false;
  return item.prepSig !== stPrepSigOf(stImgPrepSettings(page));
}
async function stRefreshItemCache(item, page) {
  if (!stItemCacheStale(item, page)) return item;
  const s = stImgPrepSettings(page);
  const blob = await stPrepImageBlob({ url: item.srcUrl, path: item.srcPath, name: item.name }, s);
  const fd = new FormData();
  fd.append('file', blob, (item.name || 'ref').replace(/\.[^.]+$/, '') + '_prep.png');
  const resp = await fetch('/api/upload', { method: 'POST', body: fd });
  const res = await resp.json();
  if (!resp.ok) throw new Error(res.detail || '上传失败');
  item.path = res.path; item.url = res.url;
  item.name = res.orig_name || item.name;
  const meta = blob._prepMeta || {};
  item.w = meta.w || item.w; item.h = meta.h || item.h;
  item.srcW = meta.srcW || item.srcW; item.srcH = meta.srcH || item.srcH;
  item.prepSig = meta.sig;
  return item;
}
/* 开始生成前调用：一次性把该页所有过期缓存刷新到当前显示分辨率。 */
async function stFlushStaleCaches(page) {
  const arr = page === 'vid' ? (stSlots.image || []) : (state.image.refs || []);
  let changed = false;
  for (const it of arr) {
    if (!stItemCacheStale(it, page)) continue;
    try { await stRefreshItemCache(it, page); changed = true; }
    catch (e) { toast('参考图缓存刷新失败，将使用当前缓存：' + e.message); }
  }
  if (changed) {
    if (page === 'vid') { stRenderSlots(); stSyncSlotsToState(); }
    else { stRenderImgRefs(); }
  }
  return changed;
}
/* 看大图时调用：先把该张图缓存刷新到当前显示分辨率再展示。 */
async function stEnsureViewerCache(page, idx) {
  const it = page === 'vid' ? stSlots.image?.[idx] : state.image.refs?.[idx];
  if (!it || !stItemCacheStale(it, page)) return;
  try {
    await stRefreshItemCache(it, page);
    if (page === 'vid') { stRenderSlots(); stSyncSlotsToState(); } else stRenderImgRefs();
  } catch (e) { toast('参考图缓存刷新失败，将使用当前缓存：' + e.message); }
}

/* 素材库看大图：本窗口弹层，不新开浏览器窗口。
   图/视频接近满屏并等比适配；音频仅一个小播放器；顶部显示名称与分辨率。 */
async function stOpenMediaViewer(kind, i, src) {
  const fromImg = src === 'image';
  const page = fromImg ? 'image' : 'vid';
  let item = fromImg ? state.image.refs?.[i] : stSlots[kind]?.[i];
  if (!item) return;
  if (kind === 'image' && stItemCacheStale(item, page)) {
    await stEnsureViewerCache(page, i);
    item = fromImg ? state.image.refs?.[i] : stSlots[kind]?.[i];
    if (!item) return;
  }
  return stShowMediaViewer(item, kind);
}
// 直接按 URL 打开同一个大窗预览（人物替换悬浮图片面板、公共素材格复用）
function stOpenMediaViewerUrl(url, name, kind, path) {
  if (!url) return;
  return stShowMediaViewer({ url, name: name || '', path: path || '' }, kind || 'image');
}
function stShowMediaViewer(item, kind) {
  const url = item.url || '';
  const name = item.name || '';
  const isAudio = kind === 'audio';
  const viewer = document.getElementById('stMediaViewer');
  const box = document.getElementById('stMvBox');
  const body = document.getElementById('stMvBody');
  const resEl = document.getElementById('stMvRes');
  if (!viewer || !box || !body) return;
  box.classList.toggle('audio', isAudio);
  document.getElementById('stMvName').textContent = name;
  resEl.textContent = '';
  body.innerHTML = '';
  if (isAudio) {
    body.innerHTML = `<audio src="${esc(url)}" controls autoplay></audio>`;
    resEl.textContent = '音频';
  } else if (kind === 'video') {
    body.innerHTML = `<video src="${esc(url)}" controls autoplay playsinline></video>`;
    const v = body.querySelector('video');
    try { v.volume = jvAssetVolumePref(); } catch {}
    const showRes = () => { resEl.textContent = v.videoWidth && v.videoHeight ? `${v.videoWidth} × ${v.videoHeight}` : '分辨率未知'; };
    v.addEventListener('loadedmetadata', showRes, { once: true });
    v.addEventListener('error', () => { resEl.textContent = '分辨率未知'; }, { once: true });
    stPlayVideoUnmuted(v);
  } else {
    // 图片：复用可缩放/拖动 + 工具栏的舞台；分辨率显示接到顶栏。
    body.innerHTML = `<div class="st-img-stage" id="stMvImgStage"><img id="stMvImg" src="${esc(url)}" alt="${esc(name)}" /><div class="st-img-tools" data-i18n-skip></div></div>`;
    const im = document.getElementById('stMvImg');
    const showRes = () => { resEl.textContent = im.naturalWidth && im.naturalHeight ? `${im.naturalWidth} × ${im.naturalHeight}` : '分辨率未知'; };
    if (im.complete && im.naturalWidth) showRes();
    else im.addEventListener('load', showRes, { once: true });
    im.addEventListener('error', () => { resEl.textContent = '分辨率未知'; }, { once: true });
    // 必须先显示弹层再绑定：隐藏状态下 stage.clientWidth=0，fit() 会直接跳过导致图片停在左上。
    viewer.classList.remove('hidden');
    stBindImgZoom(document.getElementById('stMvImgStage'), im, item.path || '');
    return;
  }
  viewer.classList.remove('hidden');
}
async function stOpenImgRefViewer(i) { return stOpenMediaViewer('image', i, 'image'); }
function stCloseMediaViewer() {
  const viewer = document.getElementById('stMediaViewer');
  if (!viewer) return;
  const body = document.getElementById('stMvBody');
  if (body) { body.querySelectorAll('video,audio').forEach(m => { try { m.pause(); } catch {} }); body.innerHTML = ''; }
  viewer.classList.add('hidden');
}

/* ========== 富文本提示词：@ 引用 + 官方标签自动着色 ========== */
const ST_TAG_RE = /<(Picture|Video|Audio)\s*(\d+)>/gi;
const ST_SLOT_KEYS = { image: ['1','2','3','4','5','6','7','8','9','0','-','='], video: ['q','w','e'], audio: ['a','s','d'] };
let _stAtCaret = null;   // 输入 @ 时光标位置，菜单点击后据此替换 @ 而不是插到开头

function stCaretRange(rich) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  return rich.contains(r.startContainer) ? r.cloneRange() : null;
}
function stAtTokenFrom(range) {
  let node = range?.startContainer, off = range?.startOffset;
  if (!node || off == null) return null;
  // 光标可能落在元素节点上（execCommand 插入文本后常见），回退到前一个文本节点。
  if (node.nodeType !== Node.TEXT_NODE) {
    const prev = node.childNodes[off - 1];
    if (!prev || prev.nodeType !== Node.TEXT_NODE) return null;
    node = prev; off = prev.nodeValue.length;
  }
  const m = /@([^@\s]*)$/.exec(node.nodeValue.slice(0, off));
  return m ? { node, start: off - m[0].length, end: off, query: m[1] } : null;
}
function stAtTokenAt(range) {
  const token = stAtTokenFrom(range);
  // 图片 10-12 的快捷键是 0 / - / =，token 校验放行这三个符号
  return token && /^[a-z0-9=\-]{1,2}$/i.test(token.query) ? token : null;
}
// @ 菜单数据源与快捷键统一走「含公共素材的全局视图排号」：
// 公共素材占每种类型的头部，@1 即公共第 1 个素材，独立素材顺延；公共编辑视图只列公共素材。
function stAtMenuSource(kind, which = 'shot') {
  if (which === 'common') return stCommonSlots[kind] || [];
  if (!commonOnSafe() && stCommonActive()) return stViewSlots(kind);
  return stSlots[kind] || [];
}
function stMatchAtKey(query, which = 'shot') {
  for (const kind of ['image', 'video', 'audio']) {
    const src = stAtMenuSource(kind, which);
    const i = src.findIndex((_, idx) => (ST_SLOT_KEYS[kind][idx] || '').toLowerCase() === String(query).toLowerCase());
    if (i >= 0) return { kind, n: i + 1 };
  }
  return null;
}
// 输入 @ 后紧跟已占用快捷键，直接插入对应素材标签并吃掉 @。
function stTryAutoAt(which = 'shot') {
  const rich = stEditorEl(which);
  if (!rich) return false;
  const token = stAtTokenAt(stCaretRange(rich));
  if (!token) return false;
  const hit = stMatchAtKey(token.query, which);
  if (!hit) return false;
  _stAtCaret = stCaretRange(rich);
  stInsertRefTag(hit.kind, hit.n, which);
  return true;
}

function stPromptRichToText(root) {
  const rich = root || document.getElementById('stPromptRich');
  if (!rich) return '';
  // 遍历 DOM：标签 span 用 data-tag 的规范文本，其余取文本节点。
  const walk = (node) => {
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) out += child.nodeValue;
      else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.classList?.contains('st-ref-tag')) out += child.dataset.tag || '';
        else if (child.tagName === 'BR') out += '\n';
        else if (child.tagName === 'DIV' || child.tagName === 'P') out += '\n' + walk(child);
        else out += walk(child);
      }
    }
    return out;
  };
  return walk(rich).replace(/\n{3,}/g, '\n\n').trim();
}
// 旧版工作流把 promptRich 存成带缩略图/文件名的 HTML；这里抽取回「纯 <Picture N> 序号文本」，
// 让跨机器分享只传引用序号，显示时再用本机素材库重建彩色标签（不含对方文件名/URL）。
function stPromptHtmlToText(html) {
  if (typeof html !== 'string' || !html) return '';
  // <Picture N>/<Subject N>/<Audio N>/<d> 等是提示词语义标记，必须原样保留。
  // 先用占位符护住非 HTML 标记，避免 innerHTML 把它们当成未知标签连同正文一起吃掉。
  const REAL_HTML = /^(span|div|p|br|b|strong|i|em|u|s|strike|font|mark|sub|sup|img|a|ul|ol|li|table|thead|tbody|tr|td|th|h[1-6]|pre|code|hr|input|button|section|article)\b/i;
  const marks = [];
  const guarded = html.replace(/<\/?([A-Za-z][\w:-]*)[^>]*>/g, (m, name) => {
    if (REAL_HTML.test(name)) return m;
    marks.push(m);
    return `\uE000${marks.length - 1}\uE001`;
  });
  let out = guarded;
  if (/<\/?[A-Za-z][\w:-]*[^>]*>/.test(guarded)) {
    const box = document.createElement('div');
    box.innerHTML = guarded;
    out = stPromptRichToText(box).trim();
  }
  return out.replace(/\uE000(\d+)\uE001/g, (_, i) => marks[Number(i)] || '');
}

// 按编辑器来源取素材：公共提示词区的 <Picture N> 指向 stCommonSlots[N-1]；
// 视频片段提示词区仍走视图 slots（公共在前 + 自己的），保持原有统一排号。
function stEditorItem(kind, n, which) {
  if (which === 'common') return (stCommonSlots[kind] || [])[Number(n) - 1] || null;
  return stViewItem(kind, n);
}
function stTagHasItem(type, n, which) {
  const kind = { Picture: 'image', Video: 'video', Audio: 'audio' }[type] || 'image';
  return Boolean(stEditorItem(kind, Number(n), which));
}
// 钉帧占用的图：提示词里指向它的卡片改为紫色「请替换素材」，区别于红色的素材丢失「缺素材」。
function stTagPinTaken(type, n, which) {
  if (type !== 'Picture' || !stPinState.enabled) return false;
  const item = stEditorItem('image', Number(n), which);
  if (!item) return false;
  return stPinState.cards.some(c => !c.pending && c.path === item.path);
}
function stRefTagHtml(type, n, which) {
  const map = { Picture: 'image', Video: 'video', Audio: 'audio' };
  const kind = map[type] || 'image';
  const item = stEditorItem(kind, n, which);
  const thumb = item?.url
    ? (kind === 'audio' ? '<span class="at-ph">♪</span>' : `<img src="${esc(stThumbUrl({ media_type: kind, url: item.url, name: item.name }))}" alt="" />`)
    : `<span class="at-ph">${kind === 'audio' ? '♪' : '?'}</span>`;
  const isPub = !!(item && item._common) && !commonOnSafe();
  return `<span class="st-ref-tag type-${kind}${isPub ? ' tag-common' : ''}" contenteditable="false" data-tag="&lt;${type} ${n}&gt;">${thumb}<span>&lt;${type} ${n}&gt;</span></span>`;
}
// Invalid reference: red-cross thumbnail + struck-through red tag, kept as a real tag so text round-trips.
function stBadTagHtml(type, n) {
  const cross = '<span class="at-bad"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg></span>';
  const missLbl = (window.I18n?.t) ? I18n.t('tag.missing') : '缺素材';
  return `<span class="st-ref-tag type-image bad" contenteditable="false" data-tag="&lt;${type} ${n}&gt;">${cross}<span>&lt;${type} ${n}&gt;</span><span class="tag-key">${esc(missLbl)}</span></span>`;
}
// 被钉帧征用的图：紫色 📌 + 「请替换素材」，提示词里不能再引用它，需换一张普通图。
function stPinTakenTagHtml(type, n) {
  const pinLbl = (window.I18n?.t) ? I18n.t('tag.pinReplace') : '请替换素材';
  return `<span class="st-ref-tag type-image pin-taken" contenteditable="false" data-tag="&lt;${type} ${n}&gt;"><span class="at-pin">📌</span><span>&lt;${type} ${n}&gt;</span><span class="tag-key">${esc(pinLbl)}</span></span>`;
}

// 扫描当前富文本里的裸 <Picture N> 文本，转成带色标签（AI 强化粘贴后自动对应缩略图）。
function stHighlightTags(which) {
  const rich = stEditorEl(which || 'shot');
  if (!rich) return;
  const walker = document.createTreeWalker(rich, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (node.parentElement?.closest?.('.st-ref-tag')) return NodeFilter.FILTER_REJECT;
      return /<(Picture|Video|Audio)\s*(\d+)>/i.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }
  });
  ST_TAG_RE.lastIndex = 0;
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    ST_TAG_RE.lastIndex = 0;
    while ((m = ST_TAG_RE.exec(text)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      // 大小写/无空格写法统一规范成官方 <Picture N> 形式，保证下发给 tela 的文本干净。
      const canon = { picture: 'Picture', video: 'Video', audio: 'Audio' }[m[1].toLowerCase()] || m[1];
      const holder = document.createElement('span');
      holder.innerHTML = stTagHasItem(canon, Number(m[2]), which)
        ? stRefTagHtml(canon, Number(m[2]), which)
        : stBadTagHtml(canon, Number(m[2]));
      frag.appendChild(holder.firstChild);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }
}

// 素材槽变化后全量重扫标签（原本正常的标签也要能转成缺素材），并同步槽位红光。
function stRefreshPromptTags() {
  const rich = document.getElementById('stPromptRich');
  if (!rich) return;
  const tags = [...rich.querySelectorAll('.st-ref-tag')];
  tags.forEach(s => {
    const t = document.createTextNode(s.dataset.tag || '');
    s.parentNode.replaceChild(t, s);
  });
  stHighlightTags();
  stSyncPromptFromRich();
  stMarkMissingSlots();
}

// 从外部（AI 强化 / 模板 / 初始化）设置提示词纯文本并自动高亮标签。
function stSetPromptText(text) {
  const rich = document.getElementById('stPromptRich');
  if (!rich) return;
  rich.textContent = text || '';
  stHighlightTags();
  stSyncPromptFromRich();
  stMarkMissingSlots();
  stRichRecord('shot'); // 整体替换（AI 填入/模板）记为一条；_stRichApplying 时自动跳过
}

function stSyncPromptFromRich(which = 'shot') {
  if (which !== 'shot') return; // 公共区走 stOnCommonPromptInput 自己的持久化，不写隐藏镜像
  const v = stPromptRichToText();
  const ta = document.getElementById('stPrompt');
  if (ta) ta.value = v;
  document.getElementById('stPromptCount').textContent = `${v.length} 字符 · @ 引用素材`;
  syncVidField('prompt', v);
  if (document.getElementById('stWinMode')?.value === 'auto' && document.getElementById('stTimeline')) stRenderStoryboard();
}

// 粘贴一律走纯文本：颜色、字号、加粗、斜体等富文本属性不得进入提示词框。
function stOnPromptRichPaste(e, which) {
  which = which || 'shot';
  e.preventDefault();
  const rich = stEditorEl(which);
  if (!rich) return;
  let text = '';
  try { text = e.clipboardData?.getData('text/plain') ?? ''; } catch { text = ''; }
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  if (!rich.contains(range.commonAncestorContainer)) return;
  range.deleteContents();
  const frag = document.createDocumentFragment();
  String(text).replace(/\r\n?/g, '\n').split('\n').forEach((line, i) => {
    if (i) frag.appendChild(document.createElement('br'));
    if (line) frag.appendChild(document.createTextNode(line));
  });
  const last = frag.lastChild;
  if (last) {
    range.insertNode(frag);
    range.setStartAfter(last);
  }
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
  stStripPromptStyles(true, which);
  if (which === 'common') stOnCommonPromptInput(true); // 公共区：粘贴不当 @ 触发，延时卡片化
  else stOnPromptRichInput(true, which); // 粘贴：@ 只作普通文本，不触发快捷键引用；<Picture N> 仍会转义成卡片
  stMarkMissingSlots();
}

// 清掉普通文字上的内联格式；@媒体标签靠 CSS class 着色，不走内联样式，故不受影响。
function stStripPromptStyles(unwrap = false, which) {
  const rich = stEditorEl(which || 'shot');
  if (!rich) return;
  rich.removeAttribute('style');
  const els = rich.querySelectorAll('[style], b, strong, i, em, u, s, strike, font, mark, sub, sup');
  els.forEach(el => {
    if (el.closest?.('.st-ref-tag')) return;
    el.removeAttribute('style');
    // 纯格式标签拆包，避免 b/i 等继续影响后续键入的文字。
    if (unwrap && /^(B|STRONG|I|EM|U|S|STRIKE|FONT|MARK|SUB|SUP)$/i.test(el.tagName)) {
      const parent = el.parentNode;
      if (!parent) return;
      while (el.firstChild) parent.insertBefore(el.firstChild, el);
      parent.removeChild(el);
    }
  });
}

// 引用卡片按原子单元处理：Chromium 对 contenteditable=false 的 span 已有跳过/整删的原生行为，
// 但删空文字后会在卡片前补一个 <br> 占位，导致卡片被挤到第二行、光标却留在第一行。
// 这里把「卡片紧邻的前一个 <br>」和「框首尾多余的 <br>」清掉，卡片永远跟光标同一行。
function stNormalizePromptBr(which) {
  const rich = stEditorEl(which || 'shot');
  if (!rich) return;
  const sel = window.getSelection();
  const caret = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  let changed = false;
  // 卡片前一个兄弟若是 <br>，且它前面没有其它可见内容（行首/另一 <br>），删掉这个占位 br。
  rich.querySelectorAll('.st-ref-tag').forEach(tag => {
    let prev = tag.previousSibling;
    while (prev && prev.nodeType === Node.TEXT_NODE && !prev.nodeValue.trim()) prev = prev.previousSibling;
    if (prev && prev.nodeName === 'BR') {
      const before = prev.previousSibling;
      if (!before || before.nodeName === 'BR') { prev.remove(); changed = true; }
    }
  });
  // 框开头/结尾单独的 <br> 若没有实际文本支撑，也清掉（末尾留一个给占位符即可）。
  while (rich.firstChild && rich.firstChild.nodeName === 'BR' && !rich.firstChild.nextSibling) {
    rich.firstChild.remove(); changed = true;
  }
  if (changed && caret && rich.contains(caret.startContainer)) {
    // 光标若落在被删节点上，挪到卡片前，避免失焦跳到开头。
    try { sel.removeAllRanges(); sel.addRange(caret); } catch (_) {}
  }
  return changed;
}

let _stTagHighlightTimer = null;
// fromPaste=true（粘贴路径）：@ 只当普通文本，绝不触发快捷键引用，也不弹 @ 菜单；
// 只有 <Picture N>/<Video N>/<Audio N> 由下面的 stHighlightTags 转义成卡片。
// 手动键入（oninput 默认 false）才保留「输入 @ 后用快捷键选引用」。这样邮箱/账号里的 @q、@1 不再误引用。
function stOnPromptRichInput(fromPaste = false, which = 'shot') {
  stRichRecordDebounced(which); // 撤销历史：连续打字合并为一条
  const rich = stEditorEl(which);
  if (rich && !rich.isComposing) stStripPromptStyles(true, which);
  stNormalizePromptBr(which);
  stSyncPromptFromRich(which);
  if (fromPaste) { stHideAtMenu(); }
  else {
    if (stTryAutoAt(which)) return;
    stDetectAtMenu(which);
  }
  // 手动粘贴/输入完整标签后自动着色：停顿一会儿再处理，避免打断正在输入的光标。
  clearTimeout(_stTagHighlightTimer);
  _stTagHighlightTimer = setTimeout(() => {
    const el = stEditorEl(which);
    const sel = window.getSelection();
    const editable = !!(el && sel?.anchorNode && !sel.anchorNode.parentElement?.closest?.('.st-ref-tag'));
    if (editable && /<(Picture|Video|Audio)\s*(\d+)>/i.test(stPromptRichToText(el))) { stHighlightTags(which); stSyncPromptFromRich(which); }
    stMarkMissingSlots();
  }, 600);
  if (which === 'shot') {
    clearTimeout(_stWbInputTimer);
    _stWbInputTimer = setTimeout(() => stSaveWorkbench(state.video.activeShot || 0), 400);
  }
}
let _stWbInputTimer = null;

function stOnPrompt() {
  // textarea 只读镜像：外部代码若直接改了它，同步回富文本。
  const ta = document.getElementById('stPrompt');
  const rich = document.getElementById('stPromptRich');
  if (ta && rich && ta.value !== stPromptRichToText()) { stSetPromptText(ta.value); return; }
  stSyncPromptFromRich();
}

// Enter 必须在 keydown 阶段拦截：keyup 时浏览器已插入换行，preventDefault 无效，
// 会变成「换行 + 菜单点击插入引用」双重触发，表现为每次回车在新行开头多出一个引用标签。
function stOnPromptRichKeyDown(e) {
  if (e.isComposing || e.keyCode === 229) return; // 输入法确认候选词不拦截
  if (e.key === 'Escape') { stHideAtMenu(); return; }
  const menu = document.getElementById('stAtMenu');
  if (!menu || menu.classList.contains('hidden')) return; // Home/End 交回浏览器原生：跳行首/行尾，不以素材卡片为目标
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const items = menu.querySelectorAll('.st-at-item');
    if (!items.length) return;
    e.preventDefault();
    const cur = menu.querySelector('.st-at-item.at-active') || items[0];
    cur.classList.remove('at-active');
    const next = e.key === 'ArrowDown' ? (cur.nextElementSibling || items[0]) : (cur.previousElementSibling || items[items.length - 1]);
    next.classList.add('at-active'); next.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (e.key === 'Enter') {
    const active = menu.querySelector('.st-at-item.at-active');
    if (!active) return;
    e.preventDefault();
    active.click();
  }
}

// 引用卡片像浏览器里的图片一样：点击即整块选中（变蓝），不再弹提示。
// user-select:all 让拖过卡片时也整块进入选区；这里用 selectNode 保证单击也整块高亮。
// 选中后走原生 copy/cut（stOnPromptRichCopy 还原成 <Picture N>）与 paste（纯文本回贴后重新高亮）。
function stOnPromptRichClick(e) {
  const tag = e.target.closest?.('.st-ref-tag');
  if (!tag) return;
  const sel = window.getSelection();
  if (!sel) return;
  const r = document.createRange();
  r.selectNode(tag);
  sel.removeAllRanges();
  sel.addRange(r);
}

function stDetectAtMenu(which = 'shot') {
  const rich = stEditorEl(which);
  if (!rich) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sel.isCollapsed) { stHideAtMenu(); return; }
  const node = sel.anchorNode;
  if (!node || node.nodeType !== Node.TEXT_NODE) { stHideAtMenu(); return; }
  const before = node.nodeValue.slice(0, sel.anchorOffset);
  const m = /@([^@\s]*)$/.exec(before);
  if (!m) { stHideAtMenu(); return; }
  _stAtCaret = sel.getRangeAt(0).cloneRange();
  stShowAtMenu(m[1], which);
}

function stShowAtMenu(query = '', which = 'shot') {
  const menu = document.getElementById('stAtMenu');
  if (!menu) return;
  const all = [];
  const commonEdit = which === 'common';      // 公共编辑视图：@ 只列公共素材
  const menuCommon = !commonOnSafe() && stCommonActive();
  for (const kind of ['image', 'video', 'audio']) {
    const src = stAtMenuSource(kind, which);
    const c = commonEdit ? 0 : (menuCommon ? stCommonCount(kind) : 0);
    src.forEach((item, i) => {
      // 快捷键按全局视图序号分配，与 <Picture N>/<Video N>/<Audio N>、卡片编号、下发 ref 完全一致：
      // 有公共素材时 @1 = 公共第 1 个素材，独立素材顺延；公共编辑视图 @1 = 公共第 1 个素材。
      const key = ST_SLOT_KEYS[kind][i] || '';
      all.push({ kind, n: i + 1, key, item, common: commonEdit || (menuCommon && i < c), type: kind === 'image' ? 'Picture' : kind === 'video' ? 'Video' : 'Audio' });
    });
  }
  const q = (query || '').toLowerCase();
  // 优先按快捷键精确匹配（@a 应命中音频 a 键），没有再按名称模糊匹配。
  const byKey = q ? all.filter(x => x.key.toLowerCase() === q) : all;
  const list = (!q || byKey.length) ? byKey : all.filter(x => (x.item.name || '').toLowerCase().includes(q));
  if (!list.length) {
    menu.innerHTML = '<div class="st-at-empty">还没导入参考素材，或没有匹配的素材</div>';
  } else {
    // 两列竖排：左列图像(最多9)，右列视频(最多3)+音频(最多3)。视频缩略图必须走 stThumbUrl，
    // 直接把 .mp4 当 <img src> 会破图（与素材槽 stRenderSlots 的写法保持一致）。
    const cell = x => {
      const thumb = x.kind === 'audio' ? '<span class="at-ph">♪</span>'
        : `<img src="${esc(stThumbUrl({ media_type: x.kind, url: x.item.url, name: x.item.name }))}" alt="" />`;
      return `<div class="st-at-item ${list[0] === x ? 'at-active' : ''}${x.common ? ' at-common' : ''}" data-kind="${x.kind}" data-n="${x.n}" onclick="stInsertRefTag('${x.kind}',${x.n},'${which}')" title="${esc(x.item.name + (x.common ? '（公共素材）' : ''))}">${x.key ? `<span class="at-key">@${esc(x.key)}</span>` : ''}${thumb}<span>&lt;${x.type} ${x.n}&gt;</span></div>`;
    };
    const pics = list.filter(x => x.kind === 'image');
    const avs = list.filter(x => x.kind !== 'image');
    menu.innerHTML = (pics.length ? `<div class="st-at-col pic">${pics.map(cell).join('')}</div>` : '')
                   + (avs.length ? `<div class="st-at-col av">${avs.map(cell).join('')}</div>` : '');
  }
  menu.classList.remove('hidden');
  stPlaceAtMenuNearCaret(which);
}

// 让 @ 菜单出现在光标正下方（贴近输入位置），放不下时上翻、右侧溢出时左移。
function stPlaceAtMenuNearCaret(which = 'shot') {
  const menu = document.getElementById('stAtMenu');
  const rich = stEditorEl(which);
  if (!menu || !rich || menu.classList.contains('hidden')) return;
  const sel = window.getSelection();
  let x = 8, y = 34; // 默认：框内左上偏移
  if (sel && sel.rangeCount) {
    const r = sel.getRangeAt(0).cloneRange();
    r.collapse(true);
    const cr = r.getBoundingClientRect();
    // 折叠 range 在某些浏览器返回全 0，回退到光标所在元素的矩形
    if (cr && (cr.top || cr.left)) {
      const host = menu.parentElement.getBoundingClientRect();
      x = cr.left - host.left;
      y = cr.bottom - host.top + 4;
    }
  }
  menu.style.left = '';
  menu.style.top = '';
  const box = menu.parentElement.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  x = Math.max(4, Math.min(x, box.width - mw - 4));
  if (y + mh > box.height - 2) y = Math.max(4, y - mh - 26); // 下方空间不足则翻到光标上方
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
}

// 复制/剪切：把选区序列化成纯文本，引用卡片还原为 <Picture N> 而不是卡片 UI 字符。
function stOnPromptRichCopy(e, which = 'shot') {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const rich = stEditorEl(which);
  if (!rich) return;
  const range = sel.getRangeAt(0);
  if (!rich.contains(range.commonAncestorContainer)) return;
  const frag = range.cloneContents();
  const walk = (node) => {
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) out += child.nodeValue;
      else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.classList?.contains('st-ref-tag')) out += child.dataset.tag || '';
        else if (child.tagName === 'BR') out += '\n';
        else if (child.tagName === 'DIV' || child.tagName === 'P') out += '\n' + walk(child);
        else out += walk(child);
      }
    }
    return out;
  };
  const text = walk(frag).replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n');
  e.preventDefault();
  e.clipboardData.setData('text/plain', text);
  if (e.type === 'cut') {
    range.deleteContents();
    stNormalizePromptBr(which);
    stSyncPromptFromRich(which);
    if (which === 'common') stOnCommonPromptInput(true);
  }
}

function stHideAtMenu() {
  const menu = document.getElementById('stAtMenu');
  if (!menu) return;
  menu.classList.add('hidden');
  menu.innerHTML = ''; // 清掉残留 at-active，避免隐藏后回车仍命中旧菜单项
}

function stInsertRefTag(kind, n, which = 'shot') {
  const rich = stEditorEl(which);
  if (!rich) return;
  rich.focus();
  // 用输入 @ 时保存的光标位置：菜单点击会抢走焦点，现取选区会落到文本开头。
  let range = _stAtCaret ? _stAtCaret.cloneRange() : stCaretRange(rich);
  if (!range || !rich.contains(range.startContainer)) {
    range = document.createRange();
    range.selectNodeContents(rich); range.collapse(false);
  }
  // 替换掉刚输入的 @xxx，而不是把它留在文本里。
  const token = stAtTokenFrom(range);
  if (token && rich.contains(token.node)) {
    const r = document.createRange();
    r.setStart(token.node, token.start); r.setEnd(token.node, token.end);
    r.deleteContents();
    range.setStart(token.node, token.start); range.collapse(true);
  }
  const type = kind === 'image' ? 'Picture' : kind === 'video' ? 'Video' : 'Audio';
  const holder = document.createElement('span');
  holder.innerHTML = stRefTagHtml(type, n, which);
  const tagNode = holder.firstChild;
  if (!tagNode) return;
  range.insertNode(tagNode);
  range.setStartAfter(tagNode); range.collapse(true);
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(range);
  _stAtCaret = null;
  stHideAtMenu();
  if (which === 'common') stOnCommonPromptInput(true);
  else { stSyncPromptFromRich(); stRichRecordImmediate('shot'); }
}

/* ===== 关键帧钉帧（单段 · 纯图像参考） =====
   tela 的 --pins 按 --ref 图片出现顺序逐项对应：none=不钉，数字=钉到第 N 帧（0 起算）。
   钉过的图统一挪到素材格最前面并锁色，提示词里的 <Picture N> 按图片身份自动改号。 */
const stPinState = { enabled: false, cards: [], orig: [] };  // cards: {frame, path, name, url, pending}
let _stPinBusy = false;

function stPinAvailable() {
  const shots = !!(state.video.shotsMode || (state.video.shots || []).length > 1);
  // 钉帧只与 tela 的 --shots / 首尾帧互斥；参考视频/音频是独立 --ref 项，与 --pins 不冲突，允许共存。
  return stRefMode === 'ref' && !shots;
}
function stPinTotalFrames() { return secToFrames(document.getElementById('stSeconds')?.value || state.video.seconds || 5); }
function stPinMaxFrame() { return Math.max(0, stPinTotalFrames() - 1); }
function stPinClampFrame(n) { return Math.max(0, Math.min(stPinMaxFrame(), Math.round(Number(n) || 0))); }
function stPinTimeLabel(frame) { return `📍${(Number(frame) / 24).toFixed(2)}s / ${Number(frame)}f`; }
function stPinCardTime(frame) { return `${(Number(frame) / 24).toFixed(2)}s/${Number(frame)}f`; }

function stPinSyncInputs(frame) {
  const f = stPinClampFrame(frame);
  const rng = document.getElementById('stPinFrame'), sec = document.getElementById('stPinSec'), num = document.getElementById('stPinFrameNo');
  if (rng) { rng.max = String(stPinMaxFrame()); rng.value = String(f); }
  if (sec) sec.value = (f / 24).toFixed(2);
  if (num) num.value = String(f);
  const lab = document.getElementById('stPinTimeLabel');
  if (lab) lab.textContent = stPinTimeLabel(f);
  return f;
}
function stPinOnDurationChange() {
  if (!stPinState.enabled) return;
  stPinSyncInputs(document.getElementById('stPinFrame')?.value || 0);
  const max = stPinMaxFrame();
  let clamped = false;
  stPinState.cards.forEach(c => { if (c.frame > max) { c.frame = max; clamped = true; } });
  if (clamped) { stPinRender(); toast('时长变化，钉帧号已收敛到当前时长内'); }
}
function stOnPinRange() { stPinSyncInputs(document.getElementById('stPinFrame')?.value || 0); }
function stOnPinSecInput() { stPinSyncInputs(Math.round((Number(document.getElementById('stPinSec')?.value) || 0) * 24)); }
function stOnPinFrameInput() { stPinSyncInputs(document.getElementById('stPinFrameNo')?.value || 0); }

function stPinOrderPaths() {
  const pinned = stPinState.cards.filter(c => !c.pending && c.path).map(c => c.path);
  const set = new Set(pinned);
  return pinned.concat(stPinState.orig.filter(x => !set.has(x.path)).map(x => x.path));
}
function stPinRemapPrompt(oldPaths, newPaths) {
  const rich = document.getElementById('stPromptRich');
  if (!rich) return;
  const map = new Map();
  oldPaths.forEach((p, i) => { if (p) map.set(i + 1, newPaths.indexOf(p) + 1); });
  let changed = false;
  rich.querySelectorAll('.st-ref-tag').forEach(tag => {
    const m = /^<Picture\s+(\d+)>$/.exec(tag.dataset.tag || '');
    if (!m) return;
    const oldN = Number(m[1]), n = map.get(oldN);
    if (!n || n === oldN) return;
    tag.dataset.tag = `<Picture ${n}>`;
    tag.querySelectorAll('span').forEach(sp => {
      if (new RegExp(`^<Picture\\s+${oldN}>$`).test(sp.textContent || '')) sp.textContent = `<Picture ${n}>`;
      else if ((sp.textContent || '') === `@${oldN}`) sp.textContent = `@${n}`;
    });
    changed = true;
  });
  if (changed) stSyncPromptFromRich();
}
function stPinApplyOrder(renumber) {
  if (!stPinState.enabled || _stPinBusy) return;
  _stPinBusy = true;
  try {
    const paths = stPinOrderPaths();
    const oldPaths = stSlots.image.map(x => x.path);
    if (renumber && paths.some((p, i) => p !== oldPaths[i])) stPinRemapPrompt(oldPaths, paths);
    stSlots.image = paths.map(p => stSlots.image.find(x => x.path === p) || stPinState.orig.find(x => x.path === p)).filter(Boolean);
  } finally { _stPinBusy = false; }
}
// 把当前素材顺序固化为新的原始基线：编辑/删除卡片后，已挪到前面的图片停在原地，不再跳回最初位置。
function stPinFreezeOrder() {
  if (!stPinState.enabled) return;
  const byPath = new Map(stPinState.orig.map(x => [x.path, x]));
  stSlots.image.forEach((x, i) => { if (!byPath.has(x.path)) byPath.set(x.path, stSlots.image[i]); });
  stPinState.orig = stSlots.image.map(x => byPath.get(x.path)).filter(Boolean);
}
function stPinResetOrder() {
  const oldPaths = stSlots.image.map(x => x.path);
  const newPaths = stPinState.orig.map(x => x.path);
  if (newPaths.length && newPaths.some((p, i) => p !== oldPaths[i])) stPinRemapPrompt(oldPaths, newPaths);
  stSlots.image = newPaths.map(p => stSlots.image.find(x => x.path === p) || stPinState.orig.find(x => x.path === p)).filter(Boolean);
  stPinState.cards = [];
}
// 素材增删后维持「钉帧图在前、其余保持原始顺序」的不变量。
function stPinReconcile() {
  if (!stPinState.enabled || _stPinBusy) return;
  const paths = new Set(stSlots.image.map(x => x.path));
  stPinState.orig = stPinState.orig.filter(x => paths.has(x.path));
  stSlots.image.forEach(x => { if (!stPinState.orig.some(o => o.path === x.path)) stPinState.orig.push({ ...x }); });
  stPinState.cards = stPinState.cards.filter(c => c.pending || paths.has(c.path));
  const want = stPinOrderPaths(), have = stSlots.image.map(x => x.path);
  if (want.length !== have.length || want.some((p, i) => p !== have[i])) stPinApplyOrder(false);
  stPinRender();
}
function stPinRender() {
  const box = document.getElementById('stPinCardsBox');
  if (!box) return;
  if (!stPinState.enabled) { box.innerHTML = ''; return; }
  box.innerHTML = stPinState.cards.map((c, i) => {
    const item = c.path ? (stSlots.image.find(x => x.path === c.path) || stPinState.orig.find(x => x.path === c.path)) : null;
    const picIdx = c.path ? stSlots.image.findIndex(x => x.path === c.path) : -1;
    const thumb = item?.url ? `<img src="${esc(stThumbUrl({ media_type: 'image', url: item.url, name: item.name }))}" alt="">` : '';
    const picTag = picIdx >= 0 ? `<span class="pin-pic">&lt;Picture ${picIdx + 1}&gt;</span>` : '';
    const pick = c.pending
      ? `<span class="st-pin-pick" id="stPinPick_${i}" contenteditable="true" data-pin="${i}" onclick="event.stopPropagation();stPinOpenPick(${i},this)" oninput="stOnPinPickInput(${i},this)">${c.path ? esc(c.name || '重新选图') : '@ 引用图片'}</span>`
      : `${thumb}${picTag}`;
    const timeTxt = esc(stPinCardTime(c.frame));
    return `<span class="st-pin-card${c.pending ? ' pending' : ''}" data-pin="${i}" ondblclick="stPinEdit(${i})" title="双击拆开，修改引用的图片">📌<span class="pin-t">${timeTxt}</span>${pick}<span class="pin-x" onclick="event.stopPropagation();stPinRemove(${i})" title="取消这枚钉帧">×</span></span>`;
  }).join('');
}
/* ---- 钉帧 / 公共素材 双向互斥确认 ----
   两个开关由用户点击时先走这里：有冲突先弹统一风格确认框，确认后强制清理并开启，取消则回弹开关。
   内部程序化调用仍走 stTogglePinMode / stOnCommonToggle，不受影响。 */
function stWipeCommon() {
  // 强制清掉公共素材 + 公共提示词，并关公共开关（恢复默认等同「无公共设定」）。
  if (typeof stCommonReset === 'function') stCommonReset();
  try { localStorage.setItem(ST_COMMON_SLOTS_KEY, JSON.stringify(stCommonSlots)); } catch (e) {}
  try { localStorage.setItem(ST_COMMON_PROMPT_KEY, ST_COMMON_PROMPT_DEFAULT); } catch (e) {}
  if (typeof wfPersistTemp === 'function') wfPersistTemp();
}
function stCollapseToSingleShot() {
  // 删掉视频片段 1 以外的所有视频片段，切回单段「参考生成」——钉帧的引擎硬约束。
  if (stRefMode === 'fl') stSetRefMode('ref');
  if ((state.video.shots || []).length > 1 || state.video.shotsMode) stSetShotCount(1);
}
function stWipePins() {
  // 删除全部钉帧及其引用：stPinDisable 还原图片顺序 + 提示词改号，再清空卡片/原图缓存。
  stPinDisable();
  stPinState.enabled = false;
  stPinState.cards = [];
  stPinState.orig = [];
}
async function stPinToggleRequest(cb) {
  const on = !!cb?.checked;
  if (!on) { stTogglePinMode(false); return; }
  const commonActive = (typeof stCommonActive === 'function') && stCommonActive();
  const shots = !!(state.video.shotsMode || (state.video.shots || []).length > 1);
  const fl = stRefMode === 'fl';
  if (!commonActive && !shots && !fl) { stTogglePinMode(true); return; }
  const lines = [];
  if (commonActive) lines.push('移除全部公共素材，并清空公共提示词');
  if (shots) lines.push('删除视频片段 1 以外的所有视频片段');
  if (fl) lines.push('从首尾帧模式切换为单视频片段参考生成');
  const desc = '开启关键帧钉帧会同时执行以下清理：\n· ' + lines.join('\n· ') + '\n\n此操作不可撤销，确定继续吗？';
  const ok = await jvConfirm('开启钉帧前确认', desc, '清空并开启钉帧', '取消');
  if (!ok) { if (cb) cb.checked = false; return; }
  if (commonActive) stWipeCommon();
  if (shots || fl) stCollapseToSingleShot();
  stTogglePinMode(true);
}
async function stCommonToggleRequest(cb) {
  const on = !!cb?.checked;
  if (!on) { stOnCommonToggle(); return; }
  if (!stPinState.enabled) { stOnCommonToggle(); return; }
  const ok = await jvConfirm('开启公共素材前确认', '开启公共素材会删除全部钉帧设置（钉帧卡片及其对提示词图片序号的改动），并强制开启公共素材。\n\n此操作不可撤销，确定继续吗？', '清空钉帧并开启', '取消');
  if (!ok) { if (cb) cb.checked = false; return; }
  stWipePins();
  stOnCommonToggle();
}
function stTogglePinMode(on) {
  if (on && !stPinAvailable()) {
    const sw = document.getElementById('stPinEnable'); if (sw) sw.checked = false;
    jvConfirm('关键帧钉帧暂不可用', '仅「单段生成」支持钉帧。\n多视频片段、首尾帧模式请先切回单段参考生成，再打开钉帧。参考视频/音频不影响钉帧，可正常使用。', '知道了', '关闭');
    return;
  }
  stPinState.enabled = !!on;
  if (on) {
    // 互斥：打开钉帧时若公共素材开着，自动关闭公共素材（二者不可同时开启）。
    const commonSw = document.getElementById('stCommonOn');
    if (commonSw && commonSw.checked) {
      commonSw.checked = false;
      try { localStorage.setItem(ST_COMMON_ON_KEY, '0'); } catch (e) {}
      if (typeof stOnCommonToggle === 'function') stOnCommonToggle();
    }
    stPinState.orig = stSlots.image.map(x => ({ ...x }));
    stPinState.cards = [];
  } else {
    stPinResetOrder();
  }
  const panel = document.getElementById('stPinPanel'); if (panel) panel.classList.toggle('hidden', !on);
  stPinSyncInputs(document.getElementById('stPinFrame')?.value || 0);
  stPinRender();
  stRenderSlots();
  stSyncSlotsToState();
  stSaveWorkbench(state.video.activeShot || 0);
}
function stPinDisable() {
  if (!stPinState.enabled) return;
  stPinState.enabled = false;
  stPinResetOrder();
  const sw = document.getElementById('stPinEnable'); if (sw) sw.checked = false;
  const panel = document.getElementById('stPinPanel'); if (panel) panel.classList.add('hidden');
  stPinRender();
}
function stPinInsert() {
  if (!stPinState.enabled) return;
  const frame = stPinSyncInputs(document.getElementById('stPinFrame')?.value || 0);
  if (stPinState.cards.some(c => c.frame === frame)) {
    jvConfirm('这个帧号已经钉过了', `第 ${frame} 帧已有钉帧卡片，请换一个帧号。`, '知道了', '关闭');
    return;
  }
  if (!stPinState.orig.length) {
    jvConfirm('还没有参考图片', '请先在左侧素材库放入至少一张参考图片，再插入钉帧。', '知道了', '关闭');
    return;
  }
  stPinState.cards.push({ frame, path: '', name: '', url: '', pending: true });
  stPinRender();
  const i = stPinState.cards.length - 1;
  requestAnimationFrame(() => {
    const el = document.getElementById(`stPinPick_${i}`);
    if (el) { el.focus(); stPinOpenPick(i, el); }
  });
}
function stOnPinPickInput(i, el) {
  if ((el.textContent || '').includes('@')) { el.textContent = ''; stPinOpenPick(i, el); }
}
function stPinOpenPick(i, anchor) {
  const menu = document.getElementById('stPinPickMenu');
  if (!menu) return;
  const used = new Set(stPinState.cards.filter((c, j) => j !== i && !c.pending && c.path).map(c => c.path));
  const list = stPinState.orig.map((x, idx) => ({ x, idx })).filter(o => !used.has(o.x.path));
  menu.innerHTML = list.length ? list.map(o => {
    const thumb = o.x.url ? `<img src="${esc(stThumbUrl({ media_type: 'image', url: o.x.url, name: o.x.name }))}" alt="">` : '<span class="at-ph">🖼</span>';
    return `<div class="st-at-item" onclick="stPinChoose(${i},${o.idx})" title="${esc(o.x.name)}"><span class="at-key">@${esc(ST_IMG_KEYS[o.idx] || String(o.idx + 1))}</span>${thumb}<span>${esc(o.x.name || '图片')}</span></div>`;
  }).join('') : '<div class="st-at-empty">图片都已钉帧，或素材库还没有图片</div>';
  menu.classList.remove('hidden');
  const host = document.getElementById('stPinPanel').getBoundingClientRect();
  const r = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(r.left - host.left, host.width - 250))}px`;
  menu.style.top = `${Math.max(4, Math.min(r.bottom - host.top + 4, host.height - 60))}px`;
}
function stPinChoose(i, origIdx) {
  const item = stPinState.orig[origIdx], c = stPinState.cards[i];
  if (!item || !c) return;
  const dup = stPinState.cards.some((x, j) => j !== i && !x.pending && x.path === item.path);
  if (dup) { jvConfirm('这张图已经钉过了', '同一张图片只能锚定一次，请换一张。', '知道了', '关闭'); return; }
  c.path = item.path; c.name = item.name || ''; c.url = item.url || ''; c.pending = false;
  const menu = document.getElementById('stPinPickMenu'); if (menu) menu.classList.add('hidden');
  stPinApplyOrder(true);
  stRenderSlots();
  stSyncSlotsToState(); stSaveWorkbench(state.video.activeShot || 0);
}
function stPinEdit(i) {
  const c = stPinState.cards[i]; if (!c || c.pending) return;
  c.pending = true;
  const menu = document.getElementById('stPinPickMenu'); if (menu) menu.classList.add('hidden');
  stPinFreezeOrder();
  stPinApplyOrder(true);
  stRenderSlots();
  requestAnimationFrame(() => {
    const el = document.getElementById(`stPinPick_${i}`);
    if (el) { el.focus(); stPinOpenPick(i, el); }
  });
}
function stPinRemove(i) {
  if (!stPinState.cards[i]) return;
  stPinState.cards.splice(i, 1);
  const menu = document.getElementById('stPinPickMenu'); if (menu) menu.classList.add('hidden');
  stPinFreezeOrder();
  stPinApplyOrder(true);
  stRenderSlots();
  stSyncSlotsToState(); stSaveWorkbench(state.video.activeShot || 0);
}
function stPinCsv() {
  if (!stPinState.enabled || !stSlots.image.length) return '';
  const byPath = new Map(stPinState.cards.filter(c => !c.pending && c.path).map(c => [c.path, c.frame]));
  if (!byPath.size) return '';
  return stSlots.image.map(x => { const f = byPath.get(x.path); return f === undefined ? 'none' : String(f); }).join(',');
}
function stPinRestore(p) {
  stPinState.enabled = !!(p && p.enabled);
  stPinState.orig = Array.isArray(p?.orig) ? p.orig.map(x => ({ ...x })) : [];
  stPinState.cards = Array.isArray(p?.cards) ? p.cards.map(x => ({ ...x })) : [];
  const sw = document.getElementById('stPinEnable'); if (sw) sw.checked = stPinState.enabled;
  const panel = document.getElementById('stPinPanel'); if (panel) panel.classList.toggle('hidden', !stPinState.enabled);
  stPinSyncInputs(document.getElementById('stPinFrame')?.value || 0);
  stPinRender();
}
/* 提示词模板：只保存/载入提示词本身，与其他参数（已由工作流系统负责）无关。localStorage 持久化。 */
const JV_TPL_KEY = 'jvPromptTemplates';
function stLoadTpls() { try { return JSON.parse(localStorage.getItem(JV_TPL_KEY) || '[]'); } catch (e) { return []; } }
function stSaveTpls(list) { try { localStorage.setItem(JV_TPL_KEY, JSON.stringify(list)); } catch (e) { toast('保存失败：本地空间不足'); } }
function stCloseTplPanels() {
  document.getElementById('stTplSavePanel')?.classList.add('hidden');
  document.getElementById('stTplInsertPanel')?.classList.add('hidden');
}
// 当前提示词（纯文本 + 富文本 HTML），只取提示词框，不碰其他参数。
function stCurrentPrompt() {
  const rich = document.getElementById('stPromptRich'), ta = document.getElementById('stPrompt');
  return { text: (typeof stPromptRichToText === 'function' ? stPromptRichToText() : (ta?.value || '')),
           html: rich?.innerHTML || '' };
}
function stToggleTplPanel(kind) {
  const saveP = document.getElementById('stTplSavePanel'), insP = document.getElementById('stTplInsertPanel');
  const willOpen = kind === 'save' ? saveP?.classList.contains('hidden') : insP?.classList.contains('hidden');
  stCloseTplPanels();
  if (!willOpen) return;
  if (kind === 'save') {
    saveP.innerHTML = `<div class="tpl-panel-hd">保存到模板<button type="button" class="tpl-x" onclick="stCloseTplPanels()">×</button></div>
      <div class="tpl-panel-bd"><input class="st-input" id="stTplNameInput" placeholder="输入模板名称" maxlength="40" />
      <button class="st-btn primary" onclick="stConfirmSaveTpl()">保存提示词</button></div>`;
    saveP.classList.remove('hidden');
    setTimeout(() => document.getElementById('stTplNameInput')?.focus(), 30);
  } else {
    const tpls = stLoadTpls();
    insP.innerHTML = `<div class="tpl-panel-hd">从模板载入<button type="button" class="tpl-x" onclick="stCloseTplPanels()">×</button></div>
      <div class="tpl-panel-bd">${tpls.length ? tpls.map((t, i) => `<div class="tpl-row" onclick="stAskLoadTpl(${i})"><span>${esc(t.name)}</span><button type="button" class="tpl-del" onclick="event.stopPropagation();stDeleteTpl(${i})">×</button></div>`).join('') : '<div class="tpl-empty">还没有保存的模板</div>'}</div>`;
    insP.classList.remove('hidden');
  }
}
function stConfirmSaveTpl() {
  const name = document.getElementById('stTplNameInput')?.value?.trim();
  if (!name) return toast('请填写模板名称');
  const p = stCurrentPrompt();
  if (!p.text.trim()) return toast('提示词为空，无法保存');
  const list = stLoadTpls();
  list.unshift({ name, saved_at: Date.now(), text: p.text, html: p.html });
  stSaveTpls(list.slice(0, 30));
  stCloseTplPanels();
  toast('模板已保存：' + name);
}
function stDeleteTpl(i) {
  const list = stLoadTpls(); list.splice(i, 1); stSaveTpls(list); stToggleTplPanel('insert');
}
// 载入前若输入框已有内容，弹友好确认。
function stAskLoadTpl(i) {
  const cur = stCurrentPrompt().text.trim();
  if (cur) stPromptReplaceConfirm(() => stApplyTpl(i));
  else stApplyTpl(i);
}
function stApplyTpl(i) {
  const tpl = stLoadTpls()[i]; if (!tpl) return;
  stSetPromptText(tpl.text || '');
  stSaveWorkbench(state.video.activeShot || 0);
  stCloseTplPanels();
  toast('已载入模板：' + tpl.name);
}
// 六段式基础框架：英文结构标签 + 中文说明，纯示范骨架，不含实际内容。
const ST_SIX_SECTION_TPL = [
  '[任务类型] 参考生成 / 首尾帧 / 视频编辑 —— 用一句话说明本片要做什么。',
  '',
  'subject_definitions:',
  '<Subject 1> 在这里定义可复用主体（人物/场景/物体/风格），说明它来自哪张参考图；例如：来自 <Picture 1> 的人物外貌。',
  '<Picture 1> 当参考图本身作为首帧/关键帧/构图锚点时单独列出；若只用于定义主体，写在 <Subject N> 里即可。',
  '<Video 1> 参考视频用于剪辑源/续写起点/整体节奏时列出；视频里的可见内容仍归入 <Subject N>。',
  '<Audio 1> 需要复制或参考的音频；说话人可写 <Subject N> (S1)。',
  '',
  'summary:',
  '[reference generation] 一句话概括目标视频、主体与参考关系（标签沿用上面的定义）。',
  '',
  'retention_analysis:',
  '<Subject 1> (appears in [Shot 1]): fully_preserved - 说明哪些特征完整保留；也可用 partially_preserved / attribute_transfer / weak_reference。',
  '<Audio 1>: reference - 说明只参考音色/节奏，还是完整复制（fully_copy）。',
  '',
  'detailed_description:',
  '整体风格用一两句英文写在开头。',
  '[Shot 1] 描述画面、主体位置与动作、镜头运动；主体首次出现时插入 <Subject N>，说话写成 <Subject N> (S1) says, <d>[中文] ...</d>。',
  '[Shot 2] At 00:03.000, 切镜用时间戳标注；从图片起镜可写 the shot begins from <Picture 1>。',
  '',
  'overall_soundscape:',
  '全片环境音与物理音效（对白/歌词留在 detailed_description 的 <d> 标签内）。',
  '',
  'non_diegetic_music:',
  '仅观众能听到的配乐风格、节奏与变化；没有则写 N/A。'
].join('\n');
// 插入六段式框架：有内容先确认。
function stInsertSixSectionTpl() {
  const tpl = stTplByLang('six');
  const cur = stCurrentPrompt().text.trim();
  if (cur) stPromptReplaceConfirm(() => stSetPromptText(tpl));
  else stSetPromptText(tpl);
}
// 简易格式模板：随当前可见编辑器插入（公共区开启时进公共提示词，否则进视频片段提示词）。
const ST_SIMPLE_TPL = [
  'subject_definitions:',
  '',
  '<Subject N><Picture N><Video N><Audio N>',
  'summary:',
  '',
  '[reference generation]',
  'retention_analysis:',
  '',
  'detailed_description:',
  '',
  '[Shot 1] <Subject N> (S1) says, <d>...</d>。',
  '[Shot 2] At 00:03.000,  the shot begins from <Picture N>。',
  'overall_soundscape:',
  '',
  'non_diegetic_music:',
  '',
  'N/A'
].join('\n');
// 六段式 / 简易模板英文版：与中文骨架逐段一一对应，英文模式点击下方模板按钮时插入。
const ST_SIX_SECTION_TPL_EN = [
  '[Task type] Reference generation / First-last frame / Video editing — describe in one sentence what this video should do.',
  '',
  'subject_definitions:',
  '<Subject 1> Define a reusable subject (character / scene / object / style) here and state which reference image it comes from; e.g. the character appearance from <Picture 1>.',
  '<Picture 1> List separately when the reference image itself serves as the first frame / keyframe / composition anchor; if it only defines a subject, write it inside <Subject N> instead.',
  '<Video 1> List when the reference video is used as an editing source / continuation start / overall pacing; visible content in the video still belongs under <Subject N>.',
  '<Audio 1> Audio to copy or reference; a speaker can be written as <Subject N> (S1).',
  '',
  'summary:',
  '[reference generation] One sentence summarizing the target video, subjects and reference relationships (reuse the labels defined above).',
  '',
  'retention_analysis:',
  '<Subject 1> (appears in [Shot 1]): fully_preserved - explain which features are fully preserved; alternatives: partially_preserved / attribute_transfer / weak_reference.',
  '<Audio 1>: reference - explain whether only timbre / rhythm is referenced or fully copied (fully_copy).',
  '',
  'detailed_description:',
  'Write the overall style in one or two English sentences at the beginning.',
  '[Shot 1] Describe the visuals, subject positions and actions, and camera movement; insert <Subject N> when a subject first appears, and write speech as <Subject N> (S1) says, <d>[English] ...</d>.',
  '[Shot 2] At 00:03.000, mark cuts with timestamps; when starting from an image, write the shot begins from <Picture 1>.',
  '',
  'overall_soundscape:',
  'Ambient sounds and physical sound effects for the whole video (dialogue / lyrics stay inside <d> tags in detailed_description).',
  '',
  'non_diegetic_music:',
  'Background music style, rhythm and progression audible only to the audience; write N/A if none.'
].join('\n');
const ST_SIMPLE_TPL_EN = [
  'subject_definitions:',
  '',
  '<Subject N><Picture N><Video N><Audio N>',
  'summary:',
  '',
  '[reference generation]',
  'retention_analysis:',
  '',
  'detailed_description:',
  '',
  '[Shot 1] <Subject N> (S1) says, <d>...</d>.',
  '[Shot 2] At 00:03.000, the shot begins from <Picture N>.',
  'overall_soundscape:',
  '',
  'non_diegetic_music:',
  '',
  'N/A'
].join('\n');
function stTplByLang(which) {
  const en = window.I18n?.language === 'en';
  if (which === 'simple') return en ? ST_SIMPLE_TPL_EN : ST_SIMPLE_TPL;
  return en ? ST_SIX_SECTION_TPL_EN : ST_SIX_SECTION_TPL;
}
function stActivePromptText() {
  if (typeof stCommonOn === 'function' && stCommonOn()) return stCommonPromptText();
  return stCurrentPrompt().text;
}
function stSetActivePromptText(text) {
  if (typeof stCommonOn === 'function' && stCommonOn()) stSetCommonPromptText(text);
  else stSetPromptText(text);
}
function stInsertSimpleTpl() {
  const tpl = stTplByLang('simple');
  const cur = stActivePromptText().trim();
  if (cur) stPromptReplaceConfirm(() => stSetActivePromptText(tpl));
  else stSetActivePromptText(tpl);
}
// 输入框有内容时的通用「是否替换」确认。
function stPromptReplaceConfirm(onConfirm) {
  const en = window.I18n?.language === 'en';
  const dlg = document.getElementById('jvPromptConfirmModal');
  const ttl = document.getElementById('jvPromptConfirmTitle');
  const desc = document.getElementById('jvPromptConfirmDesc');
  if (ttl) ttl.textContent = en ? 'Input box is not empty' : '输入框已有内容';
  if (desc) desc.textContent = en
    ? 'The prompt box already has text. Replacing it will discard the current content. Continue?'
    : '提示词输入框已有内容，替换后当前内容将被丢弃。是否继续替换？';
  window.__jvPromptConfirmCb = onConfirm;
  openModal('jvPromptConfirmModal');
}
function stPromptReplaceConfirmYes() {
  closeModal('jvPromptConfirmModal');
  const cb = window.__jvPromptConfirmCb; window.__jvPromptConfirmCb = null;
  if (typeof cb === 'function') cb();
}
function stPromptReplaceConfirmNo() {
  closeModal('jvPromptConfirmModal');
  window.__jvPromptConfirmCb = null;
}

function stMorePrompt() {
  openModal('settingsModal');
}

/* ---------- AI prompt expand ---------- */
let _stAiTargetShot = 0;  // 打开强化时所在的视频片段；应用时写回该视频片段，避免中途切镜写错
let _stAiFromExtend = false;
function stOpenAiExpand(kind) {
  _stAiTargetShot = state.video.activeShot || 0;
  _stAiFromExtend = kind === 'extend';
  const el = document.getElementById('stAiModal');
  el.classList.remove('hidden');
  for (const id of Object.keys(_stAiHist)) delete _stAiHist[id];
  const src = _stAiFromExtend
    ? (document.getElementById('jvExPrompt')?.value || document.getElementById('jvExPromptRich')?.innerText || '')
    : (kind === 'image' ? document.getElementById('stImgPrompt')?.value : document.getElementById('stPrompt')?.value);
  stAiHistSet('stAiSource', src || '');
  stAiHistSet('stAiResult', '');
  document.getElementById('stAiApplyBtn').disabled = true;
  const cfg = appStatus?.config || {};
  const set = (id, v) => { const e = document.getElementById(id); if (e) e.value = v || ''; };
  set('stAiBaseUrl', cfg.llm_api_base || '');
  const keyEl = document.getElementById('stAiKey');
  if (keyEl) { keyEl.value = cfg.llm_api_key || ''; keyEl.placeholder = window.I18n?.language === 'en' ? 'Saved API Key' : '已保存的 API Key'; }
  const mediaEl = document.getElementById('stAiMediaMode');
  const mediaMode = cfg.llm_media_mode || 'off';
  if (mediaEl) mediaEl.value = ['off','compress','full'].includes(mediaMode) ? mediaMode : 'off';
  const spEl = document.getElementById('stAiSysPrompt');
  if (spEl) spEl.value = stNormSys(cfg.llm_system_prompt);
  const mtEl = document.getElementById('stAiMaxTokens');
  if (mtEl) mtEl.value = String(Number(cfg.llm_max_tokens) > 0 ? cfg.llm_max_tokens : 8192);
  const st = document.getElementById('stAiStatus');
  if (st) st.textContent = '';
  stLoadAiProviders();
  stLoadSysPromptOptions();
}

/* ---------- AI 提供商预设 ---------- */
let _stAiProviders = [];
let _stAiModels = [];

// 当前模型值：下拉选中项或自定义输入框，兼容所有调用点。
function stGetAiModel() {
  const sel = document.getElementById('stAiModel');
  if (sel && sel.value !== '__custom__') return (sel.value || '').trim();
  const inp = document.getElementById('stAiModelCustom');
  return (inp?.value || '').trim();
}

// 未拉取模型前，下拉只放当前模型 + 常驻自定义项。
function stSyncAiModelSelect(modelName, models) {
  const sel = document.getElementById('stAiModel');
  if (!sel) return;
  const cur = modelName || 'deepseek-chat';
  window._stAiLastModel = cur;
  const list = Array.isArray(models) && models.length ? models : [cur];
  const opts = [...list.map(m => ({ v: m, t: m })), { v: '__custom__', t: '自定义…' }];
  stFillSelect(sel, opts, cur);
  if (!list.includes(cur)) {
    // 兜底：把未在列表里的当前值补进选项，避免选中态丢失。
    sel.insertAdjacentHTML('afterbegin', `<option value="${esc(cur)}" selected>${esc(cur)}</option>`);
    sel.value = cur;
  }
  sel.style.width = '';
  const fetchBtn = document.getElementById('stAiFetchModelsBtn');
  const custom = document.getElementById('stAiModelCustom');
  if (fetchBtn) fetchBtn.classList.remove('hidden');
  if (custom) custom.classList.add('hidden');
}

function stOnAiModelChange() {
  const sel = document.getElementById('stAiModel');
  if (!sel) return;
  const fetchBtn = document.getElementById('stAiFetchModelsBtn');
  const custom = document.getElementById('stAiModelCustom');
  if (sel.value === '__custom__') {
    sel.style.width = '150px';
    if (fetchBtn) fetchBtn.classList.add('hidden');
    if (custom) {
      custom.classList.remove('hidden');
      if (!custom.value) custom.value = window._stAiLastModel || '';
    }
  } else {
    sel.style.width = '';
    if (fetchBtn) fetchBtn.classList.remove('hidden');
    if (custom) custom.classList.add('hidden');
    window._stAiLastModel = sel.value;
  }
}

async function stFetchAiModels() {
  const btn = document.getElementById('stAiFetchModelsBtn');
  if (!btn) return;
  const orig = btn.textContent;
  btn.disabled = true; btn.textContent = '获取中…';
  try {
    const res = await apiJson('/api/llm/models', {
      method: 'POST',
      body: JSON.stringify({
        llm_api_base: (document.getElementById('stAiBaseUrl')?.value || '').trim(),
        llm_api_key: (document.getElementById('stAiKey')?.value || '').trim(),
        llm_provider: (document.getElementById('stAiProvider')?.value || '').trim()
      })
    });
    const models = res?.models || [];
    if (!models.length) throw new Error('该接口未返回可用模型，请手动填写模型名');
    _stAiModels = models;
    const cur = stGetAiModel() || 'deepseek-chat';
    stSyncAiModelSelect(models.includes(cur) ? cur : models[0], models);
    // 缓存到本地配置，下次打开无需重新拉取即可回填下拉。
    try {
      await apiJson('/api/settings', { method: 'POST', body: JSON.stringify({ llm_cached_models: models }) });
      if (appStatus?.config) appStatus.config.llm_cached_models = models;
    } catch (_) { /* 落盘失败不影响本次使用 */ }
    const st = document.getElementById('stAiStatus');
    const extra = Number(res?.preset_count || 0);
    const verified = Array.isArray(res?.preset_added) ? res.preset_added.length : extra;
    const tip = `✅ 接口 ${Number(res?.api_count || 0)} 个 + 本地预置 ${verified} 个 = ${models.length} 个，已保存到本地（预置项用于接口漏列时补齐）`;
    if (st) st.textContent = tip;
    toast(tip);
  } catch (e) {
    toast('获取模型失败：' + e.message);
  } finally { btn.disabled = false; btn.textContent = orig; }
}

async function stLoadAiProviders() {
  try {
    const res = await apiJson('/api/llm/providers');
    _stAiProviders = res?.providers || [];
    const sel = document.getElementById('stAiProvider');
    if (!sel) return;
    const cfg = appStatus?.config || {};
    // 设过的默认提供商优先，其次沿用上次选中的提供商。
    const def = cfg.llm_provider_default || cfg.llm_provider || 'deepseek';
    stFillSelect(sel, _stAiProviders.map(p => ({ v: p.id, t: p.name })), def);
    stApplyAiProvider(sel.value, false);
    if (cfg.llm_api_base) { const b = document.getElementById('stAiBaseUrl'); if (b) b.value = cfg.llm_api_base; }
    // 优先用本地缓存的模型列表回填下拉；没有缓存时才退回单个当前模型。
    const cached = Array.isArray(cfg.llm_cached_models) ? cfg.llm_cached_models : [];
    _stAiModels = cached;
    const cur = cfg.llm_model || 'deepseek-chat';
    stSyncAiModelSelect(cur, cached.includes(cur) ? cached : (cached.length ? [cur, ...cached] : undefined));
  } catch (e) { /* 预设加载失败时保留手写输入 */ }
}

function stApplyAiProvider(id, syncModel = true) {
  const p = _stAiProviders.find(x => x.id === id);
  if (!p) return;
  const b = document.getElementById('stAiBaseUrl'); if (b) b.value = p.baseUrl || '';
  if (syncModel && p.model) {
    _stAiModels = [];
    stSyncAiModelSelect(p.model);
  }
}

async function stSetDefaultProvider() {
  const id = (document.getElementById('stAiProvider')?.value || '').trim();
  if (!id) return toast('请先选择提供商');
  try {
    await apiJson('/api/settings', { method: 'POST', body: JSON.stringify({ llm_provider_default: id }) });
    await loadStatus();
    const st = document.getElementById('stAiStatus');
    if (st) st.textContent = '⭐ 已设为默认提供商，下次打开本页默认选中';
    toast('已设为默认提供商');
  } catch (e) { toast(e.message); }
}

function stOpenProviderDocs() {
  const p = _stAiProviders.find(x => x.id === document.getElementById('stAiProvider')?.value);
  if (!p || !p.docsUrl) return toast('该提供商未配置申请网址，请自行搜索');
  window.open(p.docsUrl, '_blank', 'noreferrer');
}

/* ---------- 系统提示词 ---------- */
const JV_DEFAULT_SYS_PROMPT = '02 Ref2VA 六段式 SixSection.txt';
/* 旧版文件名 → 新版：升级后老配置自动迁移到新默认项，避免下拉空白/提示词失效 */
const JV_SYS_PROMPT_ALIAS = {
  '官方1 - LF2VA 首尾帧生视频.txt': '01 LF2VA 首尾帧 FirstLast.txt',
  '官方2 - Ref2VA 参考生视频（六段式结构）.txt': '02 Ref2VA 六段式 SixSection.txt',
  '官方3 - T2VA+I2VA 视频通用三段式（文生视频、图生视频）.txt': '03 Video 视频通用 General.txt',
  '官方4 - T2I文生图.txt': '04 T2I 文生图 TextToImage.txt',
  '官方5 - I2I编辑图像.txt': '05 I2I 编辑图像 ImageEdit.txt',
  '通用规则.md': '06 Common 通用规则 Common.md'
};
function stNormSys(v) {
  if (!v || v === "__official_auto__") return JV_DEFAULT_SYS_PROMPT;
  return JV_SYS_PROMPT_ALIAS[v] || v;
}
/* 系统提示词下拉：默认自带(official)排前标「默认」，用户添加的排后标「自定义」。
   分组按 API 的 official 字段，不受文件名里的标点/数字影响；组内按文件名自然排序。 */
function stSysPromptOptions(customLabel) {
  const L = s => (window.I18n?.text ? I18n.text(s) : s);
  const P = s => (window.I18n?.protect ? I18n.protect(s) : s);   // 文件名是数据，禁止被 i18n 翻译
  const items = _stSysPromptItems || [];
  const defaults = items.filter(f => f.official).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const customs = items.filter(f => !f.official).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const dTag = L('默认'), cTag = L('自定义');
  const opts = [];
  defaults.forEach(f => opts.push({ v: f.name, t: `[${dTag}] ${P(f.name)}` }));
  customs.forEach(f => opts.push({ v: f.name, t: `[${cTag}] ${P(f.name)}` }));
  opts.push({ v: '__custom__', t: customLabel });
  return opts;
}
function stMaxTokensInput() {
  const n = Number(document.getElementById('stAiMaxTokens')?.value || 8192);
  return Number.isFinite(n) ? Math.max(512, Math.min(32768, Math.round(n))) : 8192;
}
let _stSysPromptItems = [];
async function stLoadSysPromptOptions() {
  try {
    const res = await apiJson('/api/system-prompts');
    _stSysPromptItems = res?.items || [];
    const sel = document.getElementById('stAiSysPrompt');
    if (!sel) return;
    const saved = stNormSys((appStatus?.config || {}).llm_system_prompt);
    const opts = stSysPromptOptions('自定义（文本框输入）');
    stFillSelect(sel, opts, opts.some(o => o.v === saved) ? saved : JV_DEFAULT_SYS_PROMPT);
    if (saved === '__custom__' && (appStatus?.config || {}).llm_custom_system_prompt) {
      window._stCustomSysPrompt = appStatus.config.llm_custom_system_prompt;
    }
  } catch (e) { /* 保留默认项 */ }
}

function stOnSysPromptChange() {
  const sel = document.getElementById('stAiSysPrompt');
  if (sel?.value === '__custom__' && !window._stCustomSysPrompt) {
    toast('可在「管理」窗口里输入自定义系统提示词');
  }
}

async function stOpenSysPromptModal() {
  document.getElementById('stSysPromptModal').classList.remove('hidden');
  const tip = document.getElementById('stSysDirTip');
  try {
    const res = await apiJson('/api/system-prompts');
    _stSysPromptItems = res?.items || [];
    if (tip) tip.textContent = `提示词目录：${res.dir}。把自己写的 .txt/.md 放进去，点「刷新列表」后下拉里会出现（名称即文件名）。`;
  } catch (e) {}
  const pick = document.getElementById('stSysPromptPick');
  const cur = document.getElementById('stAiSysPrompt')?.value || JV_DEFAULT_SYS_PROMPT;
  const opts = stSysPromptOptions('自定义（在下方输入）');
  stFillSelect(pick, opts, opts.some(o => o.v === cur) ? cur : JV_DEFAULT_SYS_PROMPT);
  stLoadSysPromptForEdit();
}
function stCloseSysPromptModal() { document.getElementById('stSysPromptModal').classList.add('hidden'); }

async function stLoadSysPromptForEdit() {
  const name = document.getElementById('stSysPromptPick')?.value || '';
  const editor = document.getElementById('stSysPromptEditor');
  const saveBtn = document.getElementById('stSysPromptSaveBtn');
  if (!editor) return;
  if (name === '__custom__') {
    editor.value = window._stCustomSysPrompt || '';
    if (saveBtn) saveBtn.classList.add('hidden');
    return;
  }
  if (saveBtn) saveBtn.classList.remove('hidden');
  try {
    const res = await apiJson('/api/system-prompt/content?name=' + encodeURIComponent(name));
    editor.value = res.content || '';
  } catch (e) { editor.value = ''; toast(e.message); }
}

async function stSaveSysPrompt() {
  const name = document.getElementById('stSysPromptPick')?.value || '';
  const content = document.getElementById('stSysPromptEditor')?.value || '';
  const msg = document.getElementById('stSysPromptMsg');
  if (!name || name.startsWith('__')) { if (msg) msg.textContent = '请选择具体文件后再保存'; return; }
  try {
    await apiJson('/api/system-prompt/save', { method: 'POST', body: JSON.stringify({ name, content }) });
    if (msg) msg.textContent = `✓ 已保存：${name}`;
    toast('系统提示词已保存');
  } catch (e) { if (msg) msg.textContent = '✗ ' + e.message; }
}

async function stNewSysPrompt() {
  const name = await jvPrompt(I18n.text('新建提示词文件'),
    I18n.text('新提示词文件名（.txt 或 .md）：'), '我的提示词.txt', I18n.text('创建'));
  if (!name) return;
  try {
    await apiJson('/api/system-prompt/save', { method: 'POST', body: JSON.stringify({ name, content: '' }) });
    await stOpenSysPromptModal();
    const pick = document.getElementById('stSysPromptPick'); if (pick) pick.value = name;
    stLoadSysPromptForEdit();
    toast('已新建：' + name);
  } catch (e) { toast(e.message); }
}

async function stOpenSysPromptDir() {
  try {
    const res = await apiJson('/api/system-prompts');
    await apiJson('/api/open-folder', { method: 'POST', body: JSON.stringify({ path: res.dir }) });
  } catch (e) { toast(e.message); }
}

async function stRefreshSysPromptList() {
  await stOpenSysPromptModal();
  toast('列表已刷新');
}

function stUseSysPromptSelection() {
  const name = document.getElementById('stSysPromptPick')?.value || JV_DEFAULT_SYS_PROMPT;
  const sel = document.getElementById('stAiSysPrompt');
  if (sel) {
    const opts = stSysPromptOptions('自定义（文本框输入）');
    stFillSelect(sel, opts, opts.some(o => o.v === name) ? name : JV_DEFAULT_SYS_PROMPT);
  }
  if (name === '__custom__') window._stCustomSysPrompt = document.getElementById('stSysPromptEditor')?.value || '';
  stCloseSysPromptModal();
  toast('已选择系统提示词');
}

function stApplyLocalLlm(kind) {
  const base = document.getElementById('stAiBaseUrl');
  const key = document.getElementById('stAiKey');
  if (kind === 'ollama') {
    if (base) base.value = 'http://127.0.0.1:11434/v1';
    if (key) key.value = '';
    stSyncAiModelSelect('qwen2.5-vl');
  } else {
    if (base) base.value = 'http://127.0.0.1:8080/v1';
    if (key) key.value = '';
    stSyncAiModelSelect('local-model');
  }
  // Ollama 对齐预设以拿到 visionModels；llama.cpp 走自定义（无预设）。
  // 不能直接调 stApplyAiProvider()——它会用预设 baseUrl 覆盖刚填好的本地地址。
  const sel = document.getElementById('stAiProvider');
  const want = kind === 'ollama' ? 'ollama' : 'custom';
  if (sel && [...sel.options].some(o => o.value === want)) sel.value = want;
}

async function stSaveAiSettings() {
  try {
    const key = (document.getElementById('stAiKey')?.value || '').trim();
    await apiJson('/api/settings', {
      method: 'POST',
      body: JSON.stringify({
        llm_api_base: (document.getElementById('stAiBaseUrl')?.value || '').trim(),
        llm_api_key: key || null,
        llm_model: stGetAiModel(),
        llm_provider: (document.getElementById('stAiProvider')?.value || '').trim(),
        llm_media_mode: (document.getElementById('stAiMediaMode')?.value || 'off'),
        llm_system_prompt: stNormSys(document.getElementById('stAiSysPrompt')?.value),
        llm_custom_system_prompt: (window._stCustomSysPrompt || ''),
        llm_max_tokens: stMaxTokensInput()
      })
    });
    await loadStatus();
    const st = document.getElementById('stAiStatus');
    if (st) st.textContent = '✓ 接口设置已保存';
    toast('AI 接口设置已保存');
  } catch (e) { toast(e.message); }
}

async function stTestAiConn() {
  const btn = document.getElementById('stAiTestBtn');
  if (!btn) return;
  const orig = btn.textContent;
  btn.disabled = true; btn.textContent = '测试中…';
  try {
    const res = await apiJson('/api/llm/test', {
      method: 'POST',
      body: JSON.stringify({
        llm_api_base: (document.getElementById('stAiBaseUrl')?.value || '').trim(),
        llm_api_key: (document.getElementById('stAiKey')?.value || '').trim(),
        llm_model: stGetAiModel()
      })
    });
    const st = document.getElementById('stAiStatus');
    if (st) st.textContent = `✅ ${res.model || '连接成功'} ${res.latency_ms ? '(' + res.latency_ms + 'ms)' : ''}`;
  } catch (e) {
    const st = document.getElementById('stAiStatus');
    if (st) st.textContent = '❌ ' + e.message;
  } finally { btn.disabled = false; btn.textContent = orig; }
}

/* 弹窗内文本框独立历史：关闭窗口即清空，不跨会话保留。 */
const _stAiHist = {};
function stAiHistPush(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const h = (_stAiHist[id] ||= { past: [], future: [], last: el.value });
  if (h.last === el.value) return;
  h.past.push(h.last);
  if (h.past.length > 40) h.past.shift();
  h.future = [];
  h.last = el.value;
}
function stAiHistSet(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  const h = (_stAiHist[id] ||= { past: [], future: [], last: el.value });
  if (h.last !== value) { h.past.push(h.last); if (h.past.length > 40) h.past.shift(); }
  h.future = [];
  el.value = value;
  h.last = value;
}
function stAiHistKey(e, id) {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  const h = _stAiHist[id];
  if (!h) return;
  if (k === 'z' && !e.shiftKey && h.past.length) {
    e.preventDefault();
    e.stopPropagation();
    h.future.push(h.last);
    const v = h.past.pop();
    document.getElementById(id).value = v;
    h.last = v;
  } else if ((k === 'y' || (k === 'z' && e.shiftKey)) && h.future.length) {
    e.preventDefault();
    e.stopPropagation();
    h.past.push(h.last);
    const v = h.future.pop();
    document.getElementById(id).value = v;
    h.last = v;
  }
}
function stCloseAiExpand() {
  document.getElementById('stAiModal').classList.add('hidden');
  for (const id of Object.keys(_stAiHist)) delete _stAiHist[id];
}

async function stRunAiExpand() {
  const btn = document.getElementById('stAiRunBtn');
  const orig = btn.textContent;
  btn.disabled = true; btn.textContent = '强化中…';
  try {
    const raw = document.getElementById('stAiSource').value.trim();
    if (!raw) throw new Error('请先输入原始提示词');
    // 收集当前任务已选参考素材（对应主 UI 参考素材区的槽位内容）。
    let images = [], videos = [];
    const pageImage = document.getElementById('stPageImage')?.classList.contains('active');
    if (pageImage && typeof state !== 'undefined' && state.image?.refs?.length) {
      images = state.image.refs.map(x => x.path).filter(Boolean);
    } else if (typeof state !== 'undefined') {
      const v = state.video || {};
      if (v.submode === 'multiref') {
        images = (v.multiItems || []).filter(x => x.media_type === 'image').map(x => x.path).filter(Boolean);
        videos = (v.multiItems || []).filter(x => x.media_type === 'video').map(x => x.path).filter(Boolean);
      } else if (v.submode === 'fl2va') {
        images = [v.firstPath, v.lastPath].filter(Boolean);
      } else if (v.singlePath) {
        images = [v.singlePath];
      }
    }
    // 带素材时本地预检纯文本模型，避免白跑一趟拿到 1210。
    const mediaMode = (document.getElementById('stAiMediaMode')?.value || 'off');
    const curModel = stGetAiModel().toLowerCase();
    const textOnly = ['glm-4-flash','glm-4.5','glm-4.6','glm-4.7','deepseek','moonshot','qwen-plus','qwen-max','qwen-turbo','ernie','baichuan','step-','hunyuan','gpt-3.5','gpt-4.1-mini'];
    const hasVisuals = mediaMode !== 'off' && (images.length || videos.length);
    if (hasVisuals && textOnly.some(x => curModel.startsWith(x))) {
      throw new Error('当前模型是纯文本模型，不能看图。请换成视觉模型（智谱如 glm-4.6v-flash），或把素材上传设为「不上传」。');
    }
    const res = await apiJson('/api/polish-prompt', {
      method: 'POST',
      body: JSON.stringify({
        mode: pageImage ? 'image' : 'video_base', raw_text: raw,
        seconds: Number(document.getElementById('stSeconds')?.value || 5),
        window_beats: Math.max(1, document.querySelectorAll('#stTimeline .st-tl-block').length),
        system_prompt: stNormSys(document.getElementById('stAiSysPrompt')?.value),
        llm_max_tokens: stMaxTokensInput(),
        custom_system_prompt: window._stCustomSysPrompt || '',
        llm_media_mode: mediaMode,
        images, videos
      })
    });
    stAiHistSet('stAiResult', res.prompt || '');
    document.getElementById('stAiApplyBtn').disabled = !res.prompt;
    toast('AI 强化完成');
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; btn.textContent = orig; }
}

function stApplyAiExpand() {
  const v = document.getElementById('stAiResult').value;
  if (!v) return;
  if (_stAiFromExtend) {
    jvExSetPromptText(v);
    _stAiFromExtend = false;
    stCloseAiExpand();
    toast(window.I18n?.language === 'en' ? 'AI prompt applied' : 'AI 强化完成');
    return;
  }
  const pageImage = document.getElementById('stPageImage').classList.contains('active');
  const kind = pageImage ? 'image' : 'video';
  // 独立历史：把替换前的原文压栈，Ctrl+Z 可撤回到手动输入的内容。
  if (typeof rememberPrompt === 'function') rememberPrompt(kind, getPromptTextByKind(kind));
  const target = pageImage ? 'stImgPrompt' : 'stPrompt';
  const ta = document.getElementById(target);
  if (pageImage) {
    if (typeof syncImgField === 'function') syncImgField('prompt', v);
    else if (ta) ta.value = v;
  } else {
    // 写回打开强化时所在的视频片段（中途切镜也不影响）
    if ((state.video.activeShot || 0) !== _stAiTargetShot && typeof stSelectShot === 'function') {
      stSaveWorkbench?.(state.video.activeShot || 0);
      stSelectShot(_stAiTargetShot);
    }
    if (typeof stSetPromptText === 'function') stSetPromptText(v);
    else if (ta) ta.value = v;
    if (typeof stOnPrompt === 'function') stOnPrompt();
    stSaveWorkbench?.(_stAiTargetShot);
    stPersistWorkbench?.();
  }
  stCloseAiExpand();
  _stUndoArmed = true;
  toast('已应用到提示词（Ctrl+Z 可撤销）');
}

/* ---------- start generate: open preview window WITHOUT generating ---------- */
async function stStartGenerate(kind) {
  // 超分页的「开始生成」只走超分链路；任何误传都要在这里兜住，绝不进入视频/生图提交。
  if ((kind || task) === 'upscale') return stSubmitUpscaleTasks();
  const btn = event?.currentTarget;
  if (btn && btn.disabled) return;
  try {
    // 0) 开始前先把所有「显示分辨率已变、缓存文件未重做」的参考图一次性刷新到当前尺寸，
    //    确保送模型的缓存文件与格子显示的分辨率一致。
    if (kind === 'image') await stFlushStaleCaches('image');
    else if (kind !== 'swap') await stFlushStaleCaches('vid');
    // 1) 把工作台界面状态写入 payload 数据源。
    if (kind === 'swap') {
      if (typeof swSyncAll === 'function') swSyncAll();
    } else {
      stSyncSlotsToState();
      stOnSampling();
      // 旧临时工作流可能存着 audioMode='auto'；提交前归一，避免不经 syncVidField 的路径漏网。
      if (state.video.audioMode === 'auto') state.video.audioMode = 'generate';
    }
    if (kind === 'image' && typeof stSyncImage === 'function') stSyncImage();
    // 🔴 显式把本次目标页传给 payload 构建，绝不依赖可能残留的全局 task。
    //    视频页 CTA 与浮动工具条都会传入明确 kind；kind 缺省时用当前全局 task 兜底。
    const payload = buildTaskPayload(true, kind || task);

    // 2) Guard: swap 需素材；其它需提示词。
    if (kind === 'swap') {
      if (!state.swap.rolePath || !state.swap.vidPath) return toast(state.swap.engine === 'viggle_edit' ? '请先上传编辑参考图和待编辑原视频' : '请先上传角色参考图和原动作视频');
      if (state.swap.engine === 'viggle_edit' && !String(state.swap.customPrompt || '').trim()) return toast('请输入视频编辑指令');
    } else if (!String(payload.prompt || '').trim()) {
      // 提示词框可见但状态未同步时，以可见内容为准回填再校验。
      const visible = kind === 'image'
        ? document.getElementById('stImgPrompt')?.value
        : (typeof stPromptRichToText === 'function' ? stPromptRichToText() : document.getElementById('stPrompt')?.value);
      if (String(visible || '').trim()) {
        if (kind === 'image') syncImgField('prompt', visible);
        else syncVidField('prompt', visible);
        payload.prompt = String(visible);
      }
      if (!String(payload.prompt || '').trim()) return toast('请先输入提示词');
    }

    // 2.5) 生成后放大（链式放大）若选了模型但本机未安装，前端先行拦截并提示下载，
    //      与后端 resolve_chain_upscaler_spec 的 hard error 对齐，避免白跑一趟。
    if (typeof stUpscalerModelState === 'function') {
      const us = stUpscalerModelState();
      if (us.up && !us.installed) {
        toast('生成后放大所选模型未安装：请先到「模型管理 → 高清超分」下载，或将放大设为「不使用」。');
        if (btn) btn.disabled = false;
        return;
      }
    }

    // 2.6) *Latent 二采/放大所选上采样器若本机未安装，前端先行拦截（对齐后端 resolve_latent_upscale_spec）。
    if (typeof stLatentModelState === 'function') {
      const lm = stLatentModelState();
      if (lm.mode && !lm.installed) {
        toast(`Latent 放大所需模型「${lm.needName}」未安装：请先到「模型管理 → Latent 放大（二采）」下载，或将模式设为「关闭」。`);
        if (btn) btn.disabled = false;
        return;
      }
    }

    // 3) Mandatory self-check: prompt refs / model & acceleration / config & settings.
    if (!(await stRunSelfCheck(kind || 'video', payload))) return;

    await stSubmitPayload(payload, kind || 'video');
  } catch (err) {
    toast('提交生成失败：' + (err?.message || err));
    if (btn) { btn.disabled = false; }
  }
}

/* Submit a fully-built payload and open the standalone generation window. */
async function stSubmitPayload(payload, kind) {
  try {
    // 把当前完整工作流随生成请求落进作品 .meta.json，复用参数时可按「打开工作流」整体恢复。
    if (typeof wfSnapshot === 'function') payload.workflow = wfSnapshot();
    const endpoint = kind === 'swap' ? '/api/generate/swap' : (kind === 'image' ? '/api/generate/image' : '/api/generate/video');
    await apiJson(endpoint, { method: 'POST', body: JSON.stringify(payload) });
    // Hand task metadata to the standalone generation window via localStorage.
    try {
      localStorage.setItem('jv_gw_task', JSON.stringify({
        ts: Date.now(), kind, payload,
        pane: payload.pane || (kind === 'swap' ? (window.stSpCurPane || 'swap') : undefined),
        seconds: payload.seconds, aspect: payload.aspect, mp: payload.mp,
        submode: payload.video_submode || 'standard', mode: stRefMode
      }));
    } catch {}
    if (_stCurPage === 'swap') {
      // 其他玩法全部在本窗口完成生成与预览，不弹独立生成窗口
      startTaskWatch();
    } else {
      const url = location.pathname + '?preview=1';
      const w = window.open(url, 'jeekvision-preview', 'width=1600,height=900,menubar=no,toolbar=no,location=no');
      if (w) w.focus(); else toast('预览窗口被浏览器拦截，请允许弹窗');
    }
    window.__jvPendingSubmit = null;
    startTaskWatch();
    loadGallery();
  } catch (err) {
    toast('提交生成失败：' + (err?.message || err));
  }
}

/* ========== PRE-GENERATION SELF-CHECK ==========
   Collects three groups of issues before launch:
   1) prompt reference tags with no matching material, 2) model / acceleration usability,
   3) hardware config vs. current settings. Every launch must pass this gate. */
function scValidRefs(kind) {
  const out = { Picture: new Set(), Video: new Set(), Audio: new Set() };
  if (kind === 'swap') {
    if (state.swap.roleUrl) out.Picture.add(1);
    (state.swap.extraRefs || []).forEach((_, i) => out.Picture.add(i + 2));
    if (state.swap.vidUrl) out.Video.add(1);
  } else if (kind === 'image') {
    (state.image.refs || []).forEach((_, i) => out.Picture.add(i + 1));
  } else {
    // 与卡片编号、@ 菜单、下发 ref 统一走「含公共素材的视图排号」，
    // 否则有公共素材时提示词里的 <Picture 2> 会被误判为缺素材。
    (stAtMenuSource('image', 'shot') || []).forEach((_, i) => out.Picture.add(i + 1));
    (stAtMenuSource('video', 'shot') || []).forEach((_, i) => out.Video.add(i + 1));
    (stAtMenuSource('audio', 'shot') || []).forEach((_, i) => out.Audio.add(i + 1));
  }
  return out;
}
const SC_REF_RE = /<(Picture|Video|Audio)\s*(\d+)>/gi;
function scPromptRefIssues(kind, payload) {
  const text = kind === 'swap' ? (payload.custom_prompt || '') : (payload.prompt || '');
  if (!text) return [];
  const valid = scValidRefs(kind);
  const issues = [], seen = new Set();
  SC_REF_RE.lastIndex = 0;
  let m;
  while ((m = SC_REF_RE.exec(text)) !== null) {
    const tag = `${m[1]} ${m[2]}`;
    if (seen.has(tag)) continue;
    seen.add(tag);
    if (!valid[m[1]]?.has(Number(m[2]))) issues.push(tag);
  }
  return issues;
}
function scModelIssues(kind, payload) {
  const issues = [];
  const ckpt = payload.checkpoint || '';
  if (ckpt && ckpt !== 'auto') {
    const badCustom = (customAudit?.models || []).filter(x => !x.usable && (x.path === ckpt || x.filename === ckpt));
    if (badCustom.length) {
      const r = badCustom[0];
      issues.push({ severity: 'error', message: `模型「${ckpt.split(/[\\/]/).pop()}」结构审查未通过：${r.reason || '当前配置不可用'}` });
    }
  }
  const lora = payload.lora || '';
  if (lora && lora !== 'none') {
    const badLora = (customAudit?.models || []).filter(x => !x.usable && (x.path === lora || x.filename === lora));
    if (badLora.length) issues.push({ severity: 'error', message: `加速 LoRA「${lora.split(/[\\/]/).pop()}」审查未通过：${badLora[0].reason || '当前配置不可用'}` });
  }
  return issues;
}
function scConfigIssues(env) {
  const issues = [];
  if (env && !env.tela_exe_ok) issues.push({ severity: 'error', message: 'Tela 引擎程序缺失或路径错误，无法启动渲染' });
  if (env && !env.cublas_ok) issues.push({ severity: 'error', message: 'CUDA/cuBLAS 运行库不完整，GPU 推理会失败' });
  if (env && !env.ffmpeg_ok) issues.push({ severity: 'warn', message: 'FFmpeg 未就绪，出片后可能无法封装视频' });
  const d = env?.doctor || {};
  if (d.tela_caps && d.tela_caps.contract_ok === false) issues.push({ severity: 'error', message: '引擎与模型 ABI 契约不匹配' });
  return issues;
}
function scConflictGroup(c) {
  const id = (c.id || '').toLowerCase();
  return /ckpt|lora|dwd|quant|attn|vae|remake|role|adapter|codecopsd|nvfp4|w4a|special_adapter|lowbit/.test(id)
    ? 'model' : 'config';
}
let scPending = null;
// 永久忽略：只存「提示类」提醒的稳定签名（severity != error）；error 是继续生成会报错终止的硬阻断，不给忽略按钮。
const SC_IGNORE_KEY = 'jvSelfCheckIgnored';
function scIgnoreLoad() {
  try { const v = JSON.parse(localStorage.getItem(SC_IGNORE_KEY) || '[]'); return Array.isArray(v) ? v : []; }
  catch (_) { return []; }
}
function scIgnoreSave(list) {
  try { localStorage.setItem(SC_IGNORE_KEY, JSON.stringify(list)); } catch (_) {}
}
function scSig(it) {
  // 用「分组 + 严重级别 + 规范化文案」做签名，文案里的数字/空白不影响匹配。
  const norm = String(it.message || '').replace(/\d+(?:\.\d+)?/g, '#').replace(/\s+/g, ' ').trim();
  return `${it.group || ''}|${it.severity || ''}|${norm}`;
}
function scIgnorable(it) { return it.severity !== 'error'; }
function scFilterIgnored(groups) {
  const ignored = new Set(scIgnoreLoad());
  const out = {};
  for (const [g, arr] of Object.entries(groups)) {
    out[g] = arr.filter(it => {
      const withGroup = { ...it, group: g };
      return !scIgnorable(withGroup) || !ignored.has(scSig(withGroup));
    });
  }
  return out;
}
function scIgnoreOne(btn) {
  const sig = btn?.dataset?.sig || '';
  if (!sig) return;
  const list = scIgnoreLoad();
  if (!list.includes(sig)) { list.push(sig); scIgnoreSave(list); }
  // 从当前弹窗即时移除；error 项没有按钮，不会走到这里。
  btn.closest('.sc-item')?.remove();
  const box = document.getElementById('scGroups');
  if (box && !box.querySelector('.sc-item')) {
    // 全部提醒都被忽略了，等同「继续生成」。
    selfCheckContinue();
  }
}
function openSelfCheckModal(groups, meta) {
  scPending = { payload: meta.payload, kind: meta.kind };
  groups = scFilterIgnored(groups);
  const total = Object.values(groups).reduce((n, a) => n + a.length, 0);
  if (!total) {
    // 提醒全被永久忽略过：直接放行，不再弹窗。
    const p = scPending; scPending = null;
    if (p) stSubmitPayload(p.payload, p.kind);
    return;
  }
  const hasErr = Object.values(groups).some(a => a.some(x => x.severity === 'error'));
  document.getElementById('scTitle').textContent = hasErr
    ? I18n.text('生成前自检：发现阻断点')
    : I18n.text('生成前自检：发现提醒');
  document.getElementById('scSub').textContent = I18n.text(`共 ${total} 项，建议修改后再生成；如确认无误可直接继续`);
  const labels = { prompt: '提示词与参考素材', model: '模型与加速方案', config: '电脑配置与当前设置' };
  const box = document.getElementById('scGroups');
  box.innerHTML = Object.entries(groups).filter(([, arr]) => arr.length).map(([key, arr]) => {
    const rows = arr.map(it => {
      const err = it.severity === 'error';
      const info = it.severity === 'info';
      const cls = err ? 'err' : (info ? 'info' : 'warn');
      const ico = err ? '⛔' : (info ? 'ℹ' : '⚠');
      const canIgnore = scIgnorable(it);
      const sig = esc(scSig({ ...it, group: key }));
      const ignoreBtn = canIgnore
        ? `<button type="button" class="sc-ignore-btn" data-sig="${sig}" data-i18n-skip onclick="scIgnoreOne(this)" title="${esc(I18n.text('永久忽略此提醒，之后不再提示'))}">${esc(I18n.text('永久忽略'))}</button>`
        : '';
      return `<div class="sc-item ${cls}"><span class="sc-ico">${ico}</span><span class="sc-msg">${esc(I18n.text(it.message))}</span>${ignoreBtn}</div>`;
    }).join('');
    return `<div class="sc-group"><div class="sc-group-h"><span>${esc(I18n.text(labels[key]))}</span><span class="sc-n">${arr.length} ${esc(I18n.text('项'))}</span></div><div class="sc-group-b">${rows}</div></div>`;
  }).join('');
  openModal('selfCheckModal');
}
function selfCheckBack() {
  scPending = null;
  closeModal('selfCheckModal');
}
function selfCheckContinue() {
  closeModal('selfCheckModal');
  const p = scPending; scPending = null;
  if (p) stSubmitPayload(p.payload, p.kind);
}
async function stRunSelfCheck(kind, payload) {
  let groups = { prompt: [], model: [], config: [] };
  // Load the live custom-model audit if the model manager has not been opened yet.
  if (!customAudit) {
    try { customAudit = await apiJson('/api/custom-models'); } catch (e) { customAudit = null; }
  }
  // 1) prompt references without matching material
  scPromptRefIssues(kind, payload).forEach(tag => {
    groups.prompt.push({ severity: 'error', message: `提示词引用了 <${tag}>，但参考素材里没有对应素材，请先上传并加入槽位，或删除该引用` });
  });
  // 2) model / acceleration usability from live audit
  scModelIssues(kind, payload).forEach(x => groups.model.push(x));
  // 3) config conflicts + hardware readiness (reuse server-side single source of truth)
  try {
    const pre = await apiJson('/api/preview-cmd', {
      method: 'POST',
      body: JSON.stringify({ task: kind === 'swap' ? 'swap' : (kind === 'image' ? 'image' : 'video'), mode: 'pro', fresh: true, params: payload })
    });
    renderConflictsAndVram(pre);
    (pre.conflicts || []).forEach(c => groups[scConflictGroup(c)].push({
      // 🔴 保留 info 为蓝色：三方同开/Sigma 优先等为蓝色说明，不降级成黄色警告。
      severity: c.severity === 'error' ? 'error' : (c.severity === 'info' ? 'info' : 'warn'),
      message: c.message || ''
    }));
    const vp = pre.vram_plan || {};
    // stream_floor_tight 已由 conflict small_vram_single_pass_tight 详细呈现，
    // 不再叠加 vram_plan.summary，避免同一问题弹两条雷同警告。
    if (vp.level === 'warn' && !vp.stream_floor_tight) groups.config.push({ severity: 'warn', message: vp.summary || '显存紧张，已自动降低负载' });
  } catch (e) {
    groups.config.push({ severity: 'warn', message: '配置自检接口暂不可用：' + (e?.message || e) });
  }
  scConfigIssues(appStatus?.env).forEach(x => groups.config.push(x));
  // 永久忽略的提醒先从集合里剔除，计数与放行判断都基于剔除后的结果。
  groups = scFilterIgnored(groups);
  const total = Object.values(groups).reduce((n, a) => n + a.length, 0);
  if (total) openSelfCheckModal(groups, { payload, kind });
  return total === 0;
}

/* ---------- right rail: real data ---------- */
function jvFmtDur(sec) {
  const n = Math.floor(Number(sec || 0));
  if (!n || !isFinite(n)) return '—';
  const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = n % 60;
  return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
}
/* 缩略图视频角标：纯展示；图像/视频/音频历史类型图标。
   成品 kind 可能是 upscale（超分视频/超分图片），不能只看 kind——
   必须和 stOpenDetail 一致按扩展名判断，否则超分 mp4 会被当成图片、不显示播放角标。 */
function stIsVideoKind(it) {
  if (!it) return false;
  if (typeof it === 'string') return it === 'video' || it === 'swap'; // 兼容旧的字符串调用
  const n = String(it.name || it.url || '').split('?')[0];
  if (/\.(mp4|mov|mkv|webm|m4v)$/i.test(n)) return true;    // 视频后缀（含超分 mp4）
  if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(n)) return false; // 图片后缀（超分 webp/png）
  return it.kind === 'video' || it.kind === 'swap';          // 无后缀时按 kind 兜底
}
function stPlayBadgeHtml() {
  return '<span class="st-play-badge" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 4.8c0-1 1.1-1.6 1.9-1.1l10 6.4a1.4 1.4 0 0 1 0 2.3l-10 6.4c-.8.5-1.9-.1-1.9-1.1V4.8Z" rx="3"/></svg></span>';
}
function stKindIconHtml(it) {
  const k = typeof it === 'string'
    ? (it === 'video' || it === 'swap' ? 'video' : it === 'audio' ? 'audio' : 'image')
    : (stIsVideoKind(it) ? 'video' : it?.kind === 'audio' ? 'audio' : 'image');
  let inner = '';
  if (k === 'video') inner = '<svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10 9.2 15 12l-5 2.8z" fill="currentColor" stroke="none"/></svg>';
  else if (k === 'audio') inner = '<svg viewBox="0 0 24 24"><path d="M9 17V5l11-2v12"/><circle cx="6" cy="17.5" r="3"/><circle cx="17" cy="15.5" r="3"/></svg>';
  else inner = '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9" r="1.6"/><path d="M21 15l-5-5L5 20"/></svg>';
  return `<span class="st-kind-ico ${k}" aria-hidden="true">${inner}</span>`;
}
function jvWorkTime(it) {
  if (it?.created_at) {
    const d = new Date(it.created_at);
    if (!isNaN(d.getTime())) {
      const p2 = x => String(x).padStart(2, '0');
      return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
    }
  }
  return it?.time_str || '—';
}
/* 视频时长文案（秒→如 5s / 11.5s）；来源与新手模式历史栏一致：seconds 优先，换人类视频用 duration。 */
function stDurTxt(it) {
  const dur = Number(it?.meta?.seconds ?? it?.meta?.duration ?? 0);
  return dur > 0 ? (Math.round(dur * 10) / 10).toFixed(1).replace(/\.0$/, '') + 's' : '';
}
/* 生成耗时文案（分钟:秒，分钟可超过 60，不折成小时），与新手模式历史栏一致。 */
function stElapsedTxt(it) {
  const raw = Number(it?.meta?.elapsed_sec ?? it?.elapsed_sec ?? 0);
  if (!isFinite(raw) || raw < 1) return '';
  const total = Math.floor(raw);
  return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}
/* 怀表图标（图像条目第三行用，样式对齐新手模式历史栏）。 */
const ST_WATCH_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6.5V4M9.5 4h5"/><circle cx="12" cy="14" r="7.3"/><path d="M12 14V10M12 14l2.8 1.7"/></svg>';
function stRenderSide() {
  const all = galleryItems || [];
  // 图像生成页右侧栏只展示图像作品（按扩展名过滤掉视频）；其余页面展示全部。
  const onImagePage = task === 'image';
  const items = onImagePage ? all.filter(x => !stIsVideoKind(x)) : all;
  const ev = (zh, en) => (window.I18n?.language === 'en') ? en : zh;
  const outHtmlOf = (n) => n
    ? `<span class="st-thumb-wrap"><img class="st-last-thumb" src="${esc(n.thumb || n.url)}" data-name="${esc(n.name)}" onclick="stOpenDetail(this.dataset.name)" title="点击查看大图" alt="${esc(n.name)}" />${stIsVideoKind(n) ? stPlayBadgeHtml() : ''}</span>`
    : '<div class="st-out-empty">尚无成品<br/>生成后可在此预览</div>';
  const infoHtmlOf = (n) => {
    if (!n) return '';
    return `
        <div class="st-side-kv"><span>${esc(ev('生成时间', 'Created'))}</span><b>${esc(jvWorkTime(n))}</b></div>
        <div class="st-side-kv"><span>${esc(ev('生成用时', 'Elapsed'))}</span><b>${esc(jvFmtDur(n.meta?.elapsed_sec ?? n.elapsed_sec))}</b></div>
        <div class="st-side-kv"><span>${esc(ev('视频时长', 'Video length'))}</span><b>${esc(stDurTxt(n) || '—')}</b></div>
        <div class="st-side-kv"><span>${esc(ev('文件名', 'File name'))}</span><b title="${esc(n.name)}">${esc(n.name)}</b></div>`;
  };
  /* 历史记录每条：第一行文件名（无图标），第二行生成日期，第三行按类型区分：
     视频=类型图标+时长+空格+怀表+生成耗时；图像=图像图标+img+怀表+生成耗时。 */
  const histHtmlOf = (list) => (list.length ? list.slice(0, 20).map(it => {
    const third = stIsVideoKind(it)
      ? `${stKindIconHtml(it)}${stDurTxt(it) ? `<span class="st-hist-dur">${esc(stDurTxt(it))}</span>` : ''}<span class="st-hist-hg">${ST_WATCH_SVG}</span><span class="st-hist-el">${esc(stElapsedTxt(it) || '—')}</span>`
      : `${stKindIconHtml(it)}<span class="st-hist-imgtxt">img</span><span class="st-hist-hg">${ST_WATCH_SVG}</span><span class="st-hist-el">${esc(stElapsedTxt(it) || '—')}</span>`;
    return `
      <div class="st-hist-row" data-name="${esc(it.name)}" onclick="stOpenDetail(this.dataset.name)">
        <img class="st-hist-thumb" src="${esc(it.thumb || it.url)}" loading="lazy" alt="" />
        <div class="st-hist-txt">
          <div class="st-hist-name" title="${esc(it.name)}">${esc(it.name)}</div>
          <div class="st-hist-sub">${esc(jvWorkTime(it))}</div>
          <div class="st-hist-meta">${third}</div>
        </div>
        ${stAddBtnHtml(it.kind || 'video', it.name)}
      </div>`;
  }).join('') : '暂无记录');
  const newest = items[0];
  const out = document.getElementById('stOutBlock');
  if (out) out.innerHTML = outHtmlOf(newest);
  const info = document.getElementById('stGenInfo');
  if (info) info.innerHTML = infoHtmlOf(newest);
  const hist = document.getElementById('stHistory');
  if (hist) hist.innerHTML = histHtmlOf(items);
  // 超分页右侧栏（upSide）独立渲染，不受图像页过滤影响，始终展示全部作品。
  const upHist = document.getElementById('upHistory');
  if (upHist) upHist.innerHTML = histHtmlOf(all);
  const upOut = document.getElementById('upOutBlock');
  if (upOut) upOut.innerHTML = outHtmlOf(all[0]);
  const upInfo = document.getElementById('upGenInfo');
  if (upInfo) upInfo.innerHTML = infoHtmlOf(all[0]);
}

function stSelectGallery(name) {
  stOpenDetail(name);
}

// 作品一键加入素材库：后端把成品复制进 uploads，前端刷新媒体库。
async function stAddToLibrary(kind, name, btn) {
  if (btn) { btn.disabled = true; }
  try {
    const res = await apiJson('/api/media/add-from-output', { method: 'POST', body: JSON.stringify({ kind, name }) });
    const item = { path: res.path, url: res.url, name: res.name || name, filename: res.filename || name, media_type: res.media_type || 'image' };
    if (!stMedia.some(x => x.path === item.path)) { stMedia.push(item); stSaveMediaOrder(); }
    stRenderMedia(); stRenderImgMedia();
    toast(res.dedup ? '素材库已有相同素材' : '已添加到素材库');
  } catch (e) { toast('添加失败：' + (e.message || e)); }
  finally { if (btn) btn.disabled = false; }
}
function stAddBtnHtml(kind, name) {
  return `<button class="st-add-lib" data-tip="添加到素材库" aria-label="添加到素材库" onclick="event.stopPropagation();stAddToLibrary('${esc(kind)}','${esc(name)}',this)"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M12 10v6m0-6-2.5 2.5M12 10l2.5 2.5"/></svg></button>`;
}
function stAssetCols() {
  let n = Number(localStorage.getItem('jvAssetCols') || 4);
  return Number.isFinite(n) ? Math.min(6, Math.max(2, Math.round(n))) : 4;
}
// 窄屏兜底最多 2 列（列数由 JS 决定，不再依赖 CSS 媒体查询）。
function stAssetActualCols() {
  const n = stAssetCols();
  return window.innerWidth < 1350 ? Math.min(n, 2) : n;
}
function stOnAssetCols(value) {
  const n = Math.min(6, Math.max(2, Number(value) || 4));
  localStorage.setItem('jvAssetCols', String(n));
  const label = document.getElementById('stAssetColsLabel');
  if (label) label.textContent = String(n);
  stRenderAssets();  // 列数变化要重建列容器并重新测量卡片高度
}
function stOnAssetFilter() {
  const checked = document.querySelector('input[name="stAssetFilter"]:checked');
  localStorage.setItem('jvAssetFilter', checked?.value || 'all');
  stRenderAssets();
}
/* ==== 资产库删除：缩略图左上复选框多选 + 右上垃圾桶单删 + 工具栏批量删 ==== */
// 卡片整体点击仍打开详情；但点复选框/按钮时它们各自 stopPropagation，不会走到这里。
function stOnAssetCardClick(e, card) {
  if (e && e.target.closest('.st-asset-sel, .st-asset-del, .st-add-lib')) return;
  if (card?.dataset?.name) stOpenDetail(card.dataset.name);
}
function stAssetSelChange(chk) {
  const card = chk?.closest('.st-asset-card');
  if (card) card.classList.toggle('selected', !!chk.checked);
  stAssetSyncBatchBtn();
}
function stAssetSelectedCards() {
  const box = document.getElementById('stAssetGrid');
  return box ? Array.from(box.querySelectorAll('.st-asset-card.selected')) : [];
}
function stAssetSyncBatchBtn() {
  const btn = document.getElementById('stAssetBatchDel');
  if (!btn) return;
  const n = stAssetSelectedCards().length;
  btn.disabled = n === 0;
  btn.title = n
    ? ((window.I18n?.text ? I18n.text('删除选中的') : '删除选中的') + ' ' + n + ' ' + (window.I18n?.text ? I18n.text('项资产') : '项资产'))
    : (window.I18n?.text ? I18n.text('先勾选缩略图左上角的复选框，再点此批量删除') : '先勾选缩略图左上角的复选框，再点此批量删除');
}
async function stAssetDeleteCards(cards) {
  if (!cards.length) return;
  const t = window.I18n?.text ? I18n.text : (s => s);
  const names = cards.map(c => c.dataset.name).filter(Boolean);
  const many = cards.length > 1;
  const desc = many
    ? t('确定删除选中的资产？配套元数据文件会一并删除，此操作不可撤销。') + '\n' + names.slice(0, 8).join('\n') + (names.length > 8 ? '\n…' : '')
    : t('确定删除该资产？配套元数据文件会一并删除，此操作不可撤销。') + '\n' + (window.I18n?.protect ? I18n.protect(names[0] || '') : (names[0] || ''));
  if (!(await jvConfirm(many ? t('批量删除资产') : t('删除资产'), desc, t('删除'), t('取消')))) return;
  let ok = 0; const fails = [];
  for (const c of cards) {
    const kind = c.dataset.kind || 'image';
    const name = c.dataset.name;
    if (!name) continue;
    try {
      await apiJson('/api/gallery/delete', { method: 'POST', body: JSON.stringify({ kind, name }) });
      ok++;
    } catch (e) { fails.push(name + '：' + apiErrText(e && e.message, '失败')); }
  }
  if (activeStageItem && names.includes(activeStageItem.name)) activeStageItem = null;
  await stRefreshGalleryAndAssets();
  toast && toast(t('已删除') + ' ' + ok + ' ' + t('项资产') + (fails.length ? ' · ' + fails.length + ' ' + t('项删除失败') : ''));
}
function stAssetDeleteOne(card) {
  if (!card) return;
  stAssetDeleteCards([card]);
}
function stAssetBatchDelete() {
  const cards = stAssetSelectedCards();
  if (!cards.length) return;
  stAssetDeleteCards(cards);
}
function stOpenOutputs() {
  apiJson('/api/open-folder', { method: 'POST' }).catch(e => toast(e.message));
}
function stLocateDetailFile() {
  const it = window.__jvDetailItem;
  if (!it?.path) return toast('找不到作品文件');
  apiJson('/api/open-folder', { method: 'POST', body: JSON.stringify({ path: it.path, select: true }) })
    .then(res => { if (!res?.ok) toast('打开文件位置失败'); })
    .catch(e => toast(e.message));
}
function stRenderAssets() {
  const box = document.getElementById('stAssetGrid');
  if (!box) return;
  const rawFilter = localStorage.getItem('jvAssetFilter') || 'all';
  const filter = ['all', 'video', 'image'].includes(rawFilter) ? rawFilter : 'all';
  document.querySelectorAll('input[name="stAssetFilter"]').forEach(r => { r.checked = r.value === filter; });
  const nCols = stAssetCols();
  const slider = document.getElementById('stAssetCols');
  if (slider) slider.value = String(nCols);
  const label = document.getElementById('stAssetColsLabel');
  if (label) label.textContent = String(nCols);
  let items = galleryItems || [];
  // 按扩展名判断而非 kind：超分成品 kind=upscale，其中的 mp4 归视频、webp/png 归图片。
  const cnt = document.getElementById('stAssetCount');
  if (cnt) cnt.textContent = String(
    filter === 'video' ? items.filter(x => stIsVideoKind(x)).length
      : filter === 'image' ? items.filter(x => !stIsVideoKind(x)).length
        : items.length
  );
  if (filter === 'video') items = items.filter(x => stIsVideoKind(x));
  else if (filter === 'image') items = items.filter(x => !stIsVideoKind(x));
  window.__jvAssetRelayout = null;
  if (!items.length) {
    box.innerHTML = `<p class="st-hint">${I18n.t('ui.noAssets')}</p>`;
    return;
  }
  const n = stAssetActualCols();
  window.__jvAssetLastCols = n;
  // 每条资产先建成独立卡片节点；图片高度决定卡片高度，故按"当前最短列"贪心落入，
  // 后续卡片自然接在上一张底部，而不是整行重新对齐（CSS Grid 的固有缺陷）。
  const cards = items.map(it => {
    const prompt = String(it.meta?.prompt || '').replace(/\s+/g, ' ').trim();
    const card = document.createElement('div');
    card.className = 'st-asset-card';
    card.dataset.name = it.name;
    card.dataset.kind = it.kind || 'image';
    card.setAttribute('onclick', 'stOnAssetCardClick(event,this)');
    card.innerHTML = `
      <input type="checkbox" class="st-asset-sel" title="${(window.I18n?.text ? I18n.text('选中以便批量删除') : '选中以便批量删除')}" onclick="event.stopPropagation();stAssetSelChange(this)" />
      <button class="st-asset-del" onclick="event.stopPropagation();stAssetDeleteOne(this.closest('.st-asset-card'))" title="${(window.I18n?.text ? I18n.text('删除此资产') : '删除此资产')}" aria-label="删除此资产"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6m4-6v6"/></svg></button>
      ${stAddBtnHtml(it.kind || 'image', it.name)}
      <span class="st-thumb-wrap"><img class="st-asset-media" src="${esc(it.thumb || it.url)}" alt="${esc(it.name)}" />${stIsVideoKind(it) ? stPlayBadgeHtml() : ''}</span>
      <div class="st-asset-meta">
        <div class="nm" title="${esc(it.name)}">${esc(it.name)}</div>
        <div>${esc(jvWorkTime(it))} · ${esc(jvFmtDur(it.meta?.elapsed_sec ?? it.elapsed_sec))}</div>
        <div title="${esc(prompt)}">${esc(prompt.slice(0, 36) || '—')}</div>
      </div>`;
    return card;
  });
  // 建 n 个等宽列容器：flex 横向排列，每列内部纵向堆叠。
  box.innerHTML = '';
  const cols = [];
  for (let i = 0; i < n; i++) {
    const col = document.createElement('div');
    col.className = 'st-asset-col';
    box.appendChild(col);
    cols.push(col);
  }
  let raf = 0;
  const relayout = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      raf = 0;
      const heights = new Array(n).fill(0);
      cards.forEach(card => {
        let min = 0;
        for (let i = 1; i < n; i++) if (heights[i] < heights[min]) min = i;
        cols[min].appendChild(card);
        // 卡片已在 DOM 中，读取真实高度作为下一次贪心的权重（隐藏视图时为 0，保留旧值）。
        const h = card.offsetHeight;
        if (h > 20) card.__h = h;
        heights[min] += (card.__h || 140) + 10;
      });
      stAssetSyncBatchBtn(); // 卡片已全部入 DOM，按当前选中态刷新批量按钮
    });
  };
  window.__jvAssetRelayout = relayout;
  // 高度测量必须发生在卡片插入 DOM 之后：缓存图 / data URI 的 img.complete 会立即为 true，
  // 若在插入前读取 offsetHeight 恒为 0，会退化成默认高度、造成奇偶交替与列高失衡。
  // ResizeObserver 在插入后即回调一次给出真实高度，图片异步加载完成后再次回调触发重排；
  // 重排只移动节点、列宽固定不变，不会因观察回调本身造成循环。
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => relayout());
    cards.forEach(card => ro.observe(card));
  } else {
    cards.forEach(card => {
      const img = card.querySelector('img');
      if (img && !img.complete) img.addEventListener('load', () => relayout(), { once: true });
      img?.addEventListener('error', () => relayout(), { once: true });
    });
  }
  relayout();
  // 窗口宽度跨过窄屏阈值时列数会变，需重建并重新测量。
  if (!window.__jvAssetResizeBound) {
    window.__jvAssetResizeBound = true;
    let t = 0;
    window.addEventListener('resize', () => {
      const want = stAssetActualCols();
      if (want === window.__jvAssetLastCols) return;
      clearTimeout(t);
      t = setTimeout(() => { window.__jvAssetLastCols = want; stRenderAssets(); }, 120);
    });
  }
}

const JV_PARAM_LABELS = {
  prompt: '提示词', prompt_neg: '反向提示词', aspect: '画面比例', mp: '分辨率档位', megapixels: '像素档位',
  seconds: '时长(秒)', frames: '帧数', checkpoint: '主模型', text_encoder: '文本编码器', dit_quant: 'DiT 精度',
  vae_dec_quant: 'VAE 解码精度', attn_quant: '注意力精度', lora: 'LoRA', lora_strength: 'LoRA 强度',
  loras: 'LoRA 栈', lora_mode: 'LoRA 模式', lora2: '第二 LoRA', lora2_strength: '第二 LoRA 强度',
  sampler: '采样器', steps: '步数', knots: 'Sigmas', shift: 'Shift', cfg: 'CFG', seed: '随机种子',
  spark_mode: 'Spark', spark_tau: 'Spark Tau', spark_warmup: 'Spark 预热', spark_min_rows: 'Spark 最小行数',
  window_mode: '分段模式', window_frames: '分段帧数', window_overlap: '分段重叠', window_blend: '分段混合',
  window_rope: '分段 RoPE', step_cache: '步缓存', crf: 'CRF', pix_fmt: '像素格式', cuda_graph: 'CUDA Graph',
  audio_mode: '音频模式', keep_raw_prompt: '保留原始提示词', extra_args: '额外参数',
  video_submode: '视频子模式', ref_cache: '参考缓存', dwd_adapter: 'DWD 加速',
  scale: '放大倍率', family: '放大器族', upscaler: '放大器', input: '输入文件', started_at: '开始时间',
  out_ext: '输出格式', detail: '细节', interval: '间隔', color_fix: '色彩校正', batch_size: '批大小',
  tile_overlap: '分块重叠', noise: '噪声',
  swap_engine: '人物替换引擎', role_desc: '角色描述', target_desc: '目标描述', custom_prompt: '自定义提示词',
  pins: '关键帧号', keyframe_until: '关键帧释放', duration_mode: '时长模式', start_sec: '起始秒数',
  is_turnaround: '环绕视角', char_type: '角色类型', prompt_style: '提示词风格', keep_bg: '保留背景',
  blur_mode: '模糊模式', guide_mp: '引导分辨率', ref_tokens: '参考 Token', image_vae: '图像 VAE',
  first_frame: '首帧素材', last_frame: '尾帧素材', guide_video: '引导视频', ref_images: '参考图片',
  audio_path: '音频素材', refmod: 'RefMod', facefix: '面部修复', canvas: '画布'
};
function jvParamLabel(k) { return JV_PARAM_LABELS[k] || k; }
function jvParamVal(v) {
  if (v == null || v === '') return '—';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (Array.isArray(v)) return v.map(x => (x && typeof x === 'object') ? (x.name || x.filename || x.path || JSON.stringify(x)) : x).join('、') || '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
function jvDetailRows(rows) {
  return rows.map(([k, v]) => {
    const s = jvParamVal(v);
    const isPrompt = k === '提示词';
    const cls = isPrompt ? ' st-detail-prompt' : '';
    const tip = esc(I18n.t('复制提示词'));
    const copyBtn = isPrompt && s && s !== '—'
      ? `<button type="button" class="st-detail-copy" onclick="stCopyDetailPrompt(event)" data-tip="${tip}" aria-label="${tip}">📋 ${tip}</button>`
      : '';
    return `<div class="st-detail-kv${cls}"><span>${esc(k)}</span><span title="${esc(s)}">${esc(s)}</span>${copyBtn}</div>`;
  }).join('');
}
async function stCopyDetailPrompt(event) {
  const raw = String(window.__jvDetailItem?.meta?.prompt || '').trim();
  if (!raw) return toast(I18n.t('暂无提示词'));
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(raw);
    } else {
      const ta = document.createElement('textarea');
      ta.value = raw; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    toast(I18n.t('已复制'));
    const btn = event?.currentTarget;
    if (btn) {
      const old = btn.textContent;
      btn.textContent = '✅ ' + I18n.t('已复制');
      setTimeout(() => { btn.textContent = old; }, 1200);
    }
  } catch { toast(I18n.t('复制失败')); }
}

/* ---- 图片查看器：缩放 / 拖动 / 自适应 / 原始大小 / 本地打开 ---- */
const JV_IMG_SVG = {
  out: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M8 11h6M16.5 16.5 21 21"/></svg>',
  in: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M8 11h6M11 8v6M16.5 16.5 21 21"/></svg>',
  fit: '<svg viewBox="0 0 24 24"><path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/></svg>',
  local: '<svg viewBox="0 0 24 24"><path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M12 10v6m0-6-2.5 2.5M12 10l2.5 2.5"/></svg>'
};
function stImgToolsHtml() {
  const t = k => esc(I18n.t(k));
  return `<button type="button" data-act="out" data-tip="${t('img.zoomOut')}" aria-label="${t('img.zoomOut')}">${JV_IMG_SVG.out}</button>`
    + `<span class="st-img-pct" data-act="fit" data-tip="${t('img.fit')}">100%</span>`
    + `<button type="button" data-act="in" data-tip="${t('img.zoomIn')}" aria-label="${t('img.zoomIn')}">${JV_IMG_SVG.in}</button>`
    + `<span class="st-img-sep"></span>`
    + `<button type="button" data-act="fit" data-tip="${t('img.fit')}" aria-label="${t('img.fit')}">${JV_IMG_SVG.fit}</button>`
    + `<button type="button" data-act="actual" data-tip="${t('img.actual')}" aria-label="${t('img.actual')}" style="font-size:11px;font-weight:700;">1:1</button>`
    + `<span class="st-img-sep"></span>`
    + `<button type="button" data-act="local" data-tip="${t('img.openLocal')}" aria-label="${t('img.openLocal')}">${JV_IMG_SVG.local}</button>`;
}
function stBindImgZoom(stage, img, path) {
  if (!stage || !img) return;
  // 同一个舞台会被反复打开/关闭；先解绑上一轮，避免滚轮、拖动和「本地打开」被叠加触发多次。
  if (typeof stage.__jvImgZoomCleanup === 'function') stage.__jvImgZoomCleanup();
  const tools = stage.querySelector('.st-img-tools');
  if (tools) tools.innerHTML = stImgToolsHtml();
  const z = { scale: 1, tx: 0, ty: 0, fit: 1, naturalW: 0, naturalH: 0 };
  const cleanups = [];
  const on = (el, type, fn, opt) => {
    if (!el) return;
    el.addEventListener(type, fn, opt);
    cleanups.push(() => el.removeEventListener(type, fn, opt));
  };
  const apply = () => {
    img.style.transform = `translate(${z.tx}px,${z.ty}px) scale(${z.scale})`;
    // 语言切换会重建工具栏，百分比节点要现取，避免闭包持有已移除的旧节点。
    const pct = stage.querySelector('.st-img-pct');
    if (pct) pct.textContent = Math.round(z.scale * 100) + '%';
  };
  const center = () => {
    z.tx = (stage.clientWidth - z.naturalW * z.scale) / 2;
    z.ty = (stage.clientHeight - z.naturalH * z.scale) / 2;
  };
  const fit = () => {
    if (!z.naturalW || !z.naturalH || stage.clientWidth < 40 || stage.clientHeight < 40) return;
    const sw = Math.max(1, stage.clientWidth - 24), sh = Math.max(1, stage.clientHeight - 24);
    // 允许放大到填满舞台（不再限制 <=1），让素材库/作品大图真正铺满并居中。
    z.fit = Math.max(0.01, Math.min(sw / z.naturalW, sh / z.naturalH));
    z.scale = z.fit;
    center(); apply();
  };
  const zoom = (factor, cx, cy) => {
    const px = cx ?? stage.clientWidth / 2, py = cy ?? stage.clientHeight / 2;
    const next = Math.max(0.02, Math.min(20, z.scale * factor));
    const k = next / z.scale;
    z.tx = px - (px - z.tx) * k;
    z.ty = py - (py - z.ty) * k;
    z.scale = next; apply();
  };
  let measured = false;
  let stageW = 0, stageH = 0;
  const measure = () => {
    z.naturalW = img.naturalWidth || img.width;
    z.naturalH = img.naturalHeight || img.height;
    if (!z.naturalW || !z.naturalH || stage.clientWidth < 40 || stage.clientHeight < 40) return;
    stageW = stage.clientWidth; stageH = stage.clientHeight;
    fit(); measured = true;
  };
  const scheduleMeasure = () => requestAnimationFrame(() => requestAnimationFrame(measure));
  if (img.complete && img.naturalWidth) scheduleMeasure();
  else on(img, 'load', scheduleMeasure, { once: true });
  // 弹层布局（右侧信息栏、窗口尺寸）会在显示后稍微变化；只要舞台尺寸变了就重新适配。
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      if (Math.abs(stage.clientWidth - stageW) > 2 || Math.abs(stage.clientHeight - stageH) > 2) measure();
    });
    ro.observe(stage);
    cleanups.push(() => ro.disconnect());
  }
  on(tools, 'click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'in') zoom(1.2);
    else if (act === 'out') zoom(1 / 1.2);
    else if (act === 'fit') fit();
    else if (act === 'actual') { z.scale = 1; center(); apply(); }
    else if (act === 'local') {
      if (!path) return toast(I18n.language === 'en' ? 'No local path for this image' : '该图片没有本地路径');
      apiJson('/api/open-image', { method: 'POST', body: JSON.stringify({ path }) })
        .catch(err => toast(err.message));
    }
  });
  on(stage, 'wheel', e => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
  on(stage, 'mousedown', e => {
    if (e.target.closest('.st-img-tools')) return;
    dragging = true; sx = e.clientX; sy = e.clientY; ox = z.tx; oy = z.ty;
    stage.classList.add('dragging'); e.preventDefault();
  });
  on(window, 'mousemove', e => {
    if (!dragging) return;
    z.tx = ox + (e.clientX - sx); z.ty = oy + (e.clientY - sy); apply();
  });
  on(window, 'mouseup', () => { dragging = false; stage.classList.remove('dragging'); });
  stage.__jvImgZoomCleanup = () => {
    cleanups.forEach(fn => { try { fn(); } catch {} });
    delete stage.__jvImgZoomCleanup;
  };
}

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

async function stCopyCli(event) {
  event?.stopPropagation?.();
  const pre = document.getElementById('gwCli');
  const text = pre?.textContent || '';
  const btn = document.getElementById('gwCliCopy');
  const label = btn?.querySelector('span');
  try {
    await navigator.clipboard.writeText(text);
    if (label) { const old = label.textContent; label.textContent = '已复制'; setTimeout(() => label.textContent = old, 1400); }
  } catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta);
    ta.select(); try { document.execCommand('copy'); if (label) label.textContent = '已复制'; } catch {}
    ta.remove();
  }
}

/* Fill the task-info panel from the authoritative preview plan. Every value shown
   here is what tela will actually run (resolved sampler/steps, real VRAM budget,
   resolved model/precision/size, device name) — not a HUD best-guess. */
function stApplyEffectiveToInfo(plan) {
  const eff = (plan && plan.effective) || {};
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el && val != null && String(val).trim()) el.textContent = val;
  };
  // 采样器：能解析出具体名字就显示，否则显示「自动」（不写「引擎默认」）。
  const samplerRaw = String(eff.sampler_resolved_raw || '').trim();
  const concrete = samplerRaw && samplerRaw !== 'auto' && samplerRaw !== '引擎默认' ? samplerRaw : '';
  set('gwSampler', concrete || '自动');
  if (eff.steps_resolved_raw) set('gwSteps', String(eff.steps_resolved_raw).split(/\s/)[0] + ' 步');
  else if (eff.steps_resolved) set('gwSteps', eff.steps_resolved);
  // 最终分辨率：显示成品宽×高（如 544×928），绝不写「X MP」。
  // run_meta.out_size 已到时以真实成品尺寸为准，preview 的默认档位（如 0.98MP）不得覆盖它。
  if (eff.size && !window.__jvGwOutSize) set('gwMp', String(eff.size).replace(/x/i, '×'));
  // Segmentation: window frames / overlap, or "整段直出".
  // run_meta 已给出真实段数时（含引擎内部自动切窗），preview 的整段/分窗预测不得覆盖它。
  const _authSegs = Number(window.__jvGwRunMeta?.segments || 0);
  if (eff.use_window && _authSegs < 2) {
    set('gwRes', `${eff.window_frames || '—'}/${eff.window_overlap || '—'}f`);
  } else if (eff.use_window === false && _authSegs < 2) {
    set('gwRes', '整段直出');
  }
  // Keep the resolved values on window for the done-view and later HUD ticks.
  window.__jvGwEffective = eff;
}

async function stLoadGwCli() {
  const pre = document.getElementById('gwCli');
  if (!pre || typeof apiJson !== 'function') return;
  const gwTask = window.__jvGwTask;
  try {
    const isSwap = gwTask?.kind === 'swap';
    const isLatent = gwTask?.kind === 'latent_decode';
    const params = isSwap
      ? { ...(gwTask?.payload || {}), clip_duration: Number(gwTask?.payload?.clip_duration || 0) }
      : (gwTask?.payload || buildTaskPayload(false));
    const plan = await apiJson('/api/preview-cmd', {
      method: 'POST',
      body: JSON.stringify({ task: isLatent ? 'latent_decode' : (isSwap ? 'swap' : (gwTask?.kind === 'image' ? 'image' : 'video')), mode: 'pro', params })
    });
    pre.textContent = plan.cmd_display || '（无参数）';
    window.__jvGwPlan = plan;
    // Authoritative values from the resolved plan (sampler/steps/device/vram/size…).
    if (!isLatent) stApplyEffectiveToInfo(plan);
    // preview 已给出预测段数：立即按该段数重画生成窗进度条（run_meta 到达后会再校准）。
    if (typeof stRenderGwTimeline === 'function') stRenderGwTimeline();
    // 自动采样在 CLI 里会落到具体采样器；从真实命令里取出来展示，不写「自动采样」。
    const sm = /--sampler\s+([^\s"]+)/.exec(pre.textContent || '');
    const realSampler = sm ? sm[1] : '';
    if (realSampler) {
      window.__jvGwRealSampler = realSampler;
      const rs = document.getElementById('gwSampler');
      if (rs) rs.textContent = realSampler;
    }
  } catch (err) {
    pre.textContent = 'CLI 参数加载失败：' + (err?.message || err);
  }
}

let gwPollTimer = null, gwSse = null, gwStartedAt = 0;

function gwFmtElapsed(sec) {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = n % 60;
  return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
}

async function stGwStart() {
  const btn = document.getElementById('gwStartBtn');
  const cancel = document.getElementById('gwCancelBtn');
  const log = document.getElementById('gwLog');
  const status = document.getElementById('gwStatus');
  const stage = document.getElementById('gwStage');
  const isLatentDecode = window.__jvGwTask?.kind === 'latent_decode';
  try {
    // Check whether the main window already submitted a running task.
    let st = await apiJson('/api/task');
    if (!st.running) {
      // No active task: submit from the handed-over payload (if any).
      const gwTask = window.__jvGwTask;
      if (!gwTask?.payload) return toast('未找到解码参数，请重新打开 Latent 文件解码面板');
      const endpoint = isLatentDecode
        ? '/api/latents/decode'
        : (gwTask.kind === 'image' ? '/api/generate/image' : '/api/generate/video');
      const gwBody = isLatentDecode
        ? { source_page: 'latent_decode', ...(gwTask.payload || {}) }
        : gwTask.payload;
      await apiJson(endpoint, {
        method: 'POST', body: JSON.stringify(gwBody)
      });
      st = await apiJson('/api/task');
    }
    if (btn) { btn.disabled = true; btn.textContent = isLatentDecode ? '解码中…' : '生成中…'; }
    if (cancel) cancel.style.display = '';
    if (status) status.textContent = '运行中';
    if (stage) stage.textContent = '准备中';
    stSetGwBar(null); // unknown progress: scrolling rainbow until the engine reports a count
    window.__jvGwRunMeta = null; // 清掉上一任务的权威元数据，避免沿用旧成品名/分辨率
    window.__jvGwOutName = '';   // 清掉上一任务的输出名，等待后端 run_meta 推本次成品名
    window.__jvGwOutSize = '';   // 清掉上一任务的最终分辨率，等待后端 run_meta 推本次成品尺寸
    const gwFileEl = document.getElementById('gwFile'); if (gwFileEl) gwFileEl.textContent = '—';
    const gwPct0 = document.getElementById('gwPct'); if (gwPct0) gwPct0.textContent = '0%';
    document.getElementById('gwInfoRunning')?.classList.remove('hidden');
    document.getElementById('gwInfoEmbed')?.classList.remove('hidden');
    document.getElementById('gwInfoDone')?.classList.add('hidden');
    // 复位预览窗：分段进度条重新显示，成品媒体让位给实时预览。
    document.getElementById('gwTimeline')?.classList.remove('hidden');
    document.getElementById('gwResult')?.classList.add('hidden');
    document.getElementById('gwPlaceholder')?.classList.remove('hidden');
    const titleEl = document.getElementById('gwInfoTitle'); if (titleEl) titleEl.textContent = '任务信息';
    const modeTag = document.getElementById('gwInfoMode'); if (modeTag) modeTag.textContent = '生成中';
    if (log) log.textContent = (log.textContent || '').replace(/等待任务/, '任务已启动');
    gwStartedAt = Date.now();
    const eta0 = document.getElementById('gwEta'); if (eta0) eta0.textContent = '00:00:00';
    const pt0 = document.getElementById('gwPhaseTime'); if (pt0) pt0.textContent = '加载模型 00:00:00';
    stGwWatch();
  } catch (err) {
    toast('启动失败：' + (err?.message || err));
    if (btn) { btn.disabled = false; btn.textContent = isLatentDecode ? '▶ 开始解码' : '▶ 开始生成'; }
  }
}

function stGwCancel() {
  apiJson('/api/task/cancel', { method: 'POST' }).catch(() => {});
  toast('正在停止任务…');
}

/* Show the finished clip inside the preview area; HUD is hidden once output exists. */
function stGwShowResult(lastResult) {
  const box = document.getElementById('gwResult');
  if (!box) return;
  const latentOnly = lastResult?.kind === 'latent';
  const kind = window.__jvGwTask?.kind === 'image' ? 'image' : 'video';
  const wanted = window.__jvTaskResultName || '';
  const item = latentOnly
    ? { kind: 'latent', name: lastResult.name, url: '' }
    : (galleryItems.find(x => x.name === wanted)
      || galleryItems.find(x => x.kind === kind)
      || galleryItems[0]);
  if (!item) return;
  const isImg = item.kind === 'image' || /\.(png|jpe?g|webp)$/i.test(item.name);
  // 预览窗只显示成品媒体，不叠加任何文字；点击成品即可在新窗口打开原图/原片。
  box.innerHTML = latentOnly
    ? `<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:28px;text-align:center;color:var(--ink-2);">`
      + `<div style="font-size:20px;font-weight:700;color:var(--purple);">${I18n.language === 'en' ? 'Latent Saved' : '💾 Latent 已保存'}</div>`
      + `<div class="mono" style="font-size:12px;word-break:break-all;">${esc(item.name)}</div>`
      + `<div class="sub" style="font-size:11.5px;line-height:1.55;">${I18n.language === 'en' ? 'No video was decoded for this run. Open the "Latent File Decode" panel in the main window to decode it anytime.' : '本次未解码视频。可回到主界面打开「Latent 文件解码」面板，随时解码出片。'}</div></div>`
    : (isImg
      ? `<img src="${esc(item.url)}" alt="成品" onclick="window.open('${esc(item.url)}','_blank')" style="cursor:zoom-in;" title="点击打开原图" />`
      : `<video src="${esc(item.url)}" controls autoplay playsinline loop muted></video>`);
  if (!isImg && !latentOnly) stPlayVideoUnmuted(box.querySelector('video'));
  box.classList.remove('hidden');
  document.getElementById('gwPlaceholder')?.classList.add('hidden');
  jvSwPvEl('gwPicBox')?.classList.add('hidden');
  // 完成后：分段进度条、任务信息卡收起，预览窗只显示成品媒体。右栏显示媒体信息。
  document.getElementById('gwTimeline')?.classList.add('hidden');
  document.getElementById('gwInfoEmbed')?.classList.add('hidden');
  document.getElementById('gwInfoDone')?.classList.remove('hidden');
  const set = (id, val) => { const el = document.getElementById(id); if (el && val != null) el.textContent = val; };
  set('gwDoneName', item.name);
  const stage = document.getElementById('gwStage'); if (stage) stage.textContent = latentOnly ? (I18n.language === 'en' ? 'Latent Saved' : 'Latent 已保存') : '成品已就绪';
  const plan = window.__jvGwPlan || {};
  const eff = plan.effective || {};
  // 模型：底座文件名（去扩展名），保持不变。
  const ckpt = eff.checkpoint ? String(eff.checkpoint).split(/[\\/]/).pop().replace(/\.safetensors$/i, '') : '';
  set('gwDoneCkpt', ckpt || '—');
  // 采样器位置改为 LORA：显示本次实际使用的加速 LoRA（auto/none 也如实写）。
  const loraRaw = eff.lora || 'none';
  const loraName = String(loraRaw) === 'none' ? '无' : (String(loraRaw).split(/[\\/]/).pop().replace(/\.safetensors$/i, '') || '无');
  set('gwDoneLora', loraName);
  // 步数只写数字，不带「（实测）」等后缀；优先取引擎实测 step 分母，其次 preview 解析值。
  const stepTxt = document.getElementById('gwSteps')?.textContent || '';
  const num = /(\d+)/.exec(stepTxt);
  const stepsNum = Number((eff.steps_resolved_raw || (num ? num[1] : 0))) || 0;
  set('gwDoneSteps', stepsNum ? String(stepsNum) : '—');
  set('gwDoneSize', eff.size || '—');
  set('gwDoneEta', document.getElementById('gwEta')?.textContent || '—');
  window.__jvGwResult = item;
}

function stGwWatch() {
  if (gwPollTimer) clearInterval(gwPollTimer);
  if (gwSse) { gwSse.close(); gwSse = null; }
  gwHudText = ''; gwHudStatusText = ''; gwPlainLog = ''; gwProgressText = '';
  gwSimReset();
  try {
    gwSse = new EventSource('/api/logs/stream');
    gwSse.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.clear_hud) { renderTelaHud([]); renderTelaHudStatus(''); }
        if (msg.type === 'serve_preview' && msg.png) paintServePng(msg.png);
        if (msg.hud_lines) renderTelaHud(msg.hud_lines);
        if (Object.prototype.hasOwnProperty.call(msg, 'hud_status')) renderTelaHudStatus(msg.hud_status);
        if (msg.run_meta) stApplyRunMeta(msg.run_meta);
        if (msg.line) {
          const log = document.getElementById('gwLog');
          if (log) {
            log.textContent += msg.line + '\n';
            gwLogAutoScroll(log);   // 用户未在翻看旧日志时自动滚屏
          }
          // 普通行（尤其 [Tela] step N/M）同步进进度解析源。
          const clean = String(msg.line).replace(/^\[\d\d:\d\d:\d\d\]\s*/, '');
          gwPlainLog = (gwPlainLog + '\n' + clean).slice(-12000);
          stApplyHudProgress();
        }
      } catch {}
    };
  } catch {}

  const framesTotal = (() => {
    const t = window.__jvGwTask;
    const s = Number(t?.seconds ?? t?.payload?.seconds ?? 5);
    try { return secToFrames(s); } catch { return Math.round(s * 24); }
  })();
  gwPollTimer = setInterval(async () => {
    try {
      const st = await apiJson('/api/task');
      const status = document.getElementById('gwStatus');
      const stage = document.getElementById('gwStage');
      const log = document.getElementById('gwLog');
      const eta = document.getElementById('gwEta');
      // 独立墙钟计时：总用时 + 当前阶段用时，均为 HH:MM:SS。
      if (eta) {
        const localSec = gwStartedAt ? (Date.now() - gwStartedAt) / 1000 : 0;
        eta.textContent = st.elapsed_text || gwFmtElapsed(localSec);
      }
      const phaseTimeEl = document.getElementById('gwPhaseTime');
      if (phaseTimeEl) {
        phaseTimeEl.textContent = st.phase_label
          ? `${st.phase_label} ${st.phase_elapsed_text || '00:00:00'}`
          : '—';
      }
      // 完成判定必须优先于进度解析：后端一旦结束就收敛终态并停止轮询，
      // 绝不再让 progress_text / HUD 残留行把界面写回「运行中 / 97% / 等待生成」。
      // 且整个完成收敛不依赖进度解析是否抛异常。
      if (!st.running) {
        clearInterval(gwPollTimer); gwPollTimer = null;
        if (gwSse) { gwSse.close(); gwSse = null; }
        const btn = document.getElementById('gwStartBtn');
        const cancel = document.getElementById('gwCancelBtn');
        if (btn) {
          btn.disabled = false;
          btn.textContent = window.__jvGwTask?.kind === 'latent_decode' ? '▶ 再次解码' : '▶ 再次生成';
        }
        if (cancel) cancel.style.display = 'none';
        const pct = document.getElementById('gwPct');
        if (st.last_error) {
          gwSimReset();
          if (status) status.textContent = '失败';
          if (stage) stage.textContent = '已中止';
          const phase = document.getElementById('gwPhase'); if (phase) phase.textContent = '已中止';
          if (log) { log.textContent += '\n❌ ' + st.last_error + '\n'; log.scrollTop = log.scrollHeight; }
        } else {
          if (status) status.textContent = '已完成';
          gwSimOnDone();   // 真正完成才把进度条推到 100%
          if (pct) pct.textContent = '100%';
          stUpdateGwShotProgress(1, 1, true);   // 任务真正结束（解码+封装完成）才标记生成完毕
          if (log) { log.textContent += '\n✅ 任务完成。\n'; log.scrollTop = log.scrollHeight; }
          if (st.last_result?.name) window.__jvTaskResultName = st.last_result.name;
          try { await stRefreshGalleryAndAssets(); stBroadcastGalleryUpdate(); } catch {}
          stGwShowResult(st.last_result);
        }
        return;
      }
      // 运行中才更新进度；单独 try/catch，解析异常不影响下一轮完成判定。
      try {
        if (st.progress_text) { gwProgressText = String(st.progress_text); stApplyHudProgress(); }
        if (st.run_meta) stApplyRunMeta(st.run_meta);
        // Backend progress_text carries raw HUD block characters (▓░█…) — never mirror it
        // into the stage line. The rainbow bar below carries progress instead.
        if (status && status.textContent === '就绪') status.textContent = '运行中';
      } catch {}
    } catch {}
  }, 800);
}

/* ---------- Hover tooltips: plain-language hints for every control ---------- */
const ST_TIPS = {
  'btnLang': 'tip.btnLang',
  // model card
  'stCkpt': 'tip.stCkpt',
  'stTextEnc': 'tip.stTextEnc',
  'stDitQuant': 'tip.stDitQuant',
  'stVaeDec': 'tip.stVaeDec',
  // sampling
  'stSampler': 'tip.stSampler',
  'stSteps': 'tip.stSteps',
  'stShift': 'tip.stShift',
  'stCfg': 'tip.stCfg',
  'stSeed': 'tip.stSeed',
  'stStepCache': 'tip.stStepCache',
  'stSigmaCustom': 'tip.stSigmaCustom',
  'stPreviewOn': 'tip.stPreviewOn',
  'stPreviewScale': 'tip.stPreviewScale',
  'stSpark': 'tip.stSpark',
  'stTau': 'tip.stTau',
  'stWarm': 'tip.stWarm',
  'stMinRows': 'tip.stMinRows',
  'stRefCache': 'tip.stRefCache',
  // canvas
  'stAspect': 'tip.stAspect',
  'stMp': 'tip.stMp',
  'stWidth': 'tip.stWidth',
  'stHeight': 'tip.stHeight',
  'stSeconds': 'tip.stSeconds',
  'stWinMode': 'tip.stWinMode',
  'stWinBlend': 'tip.stWinBlend',
  'stWinRope': 'tip.stWinRope',
  'stShotOv': 'tip.stShotOv',
  'stWinF': 'tip.stWinF',
  'stWinO': 'tip.stWinO',
  'stCrf': 'tip.stCrf',
  'stTol': 'tip.stTol',
  'stFirstFrameRatio': 'tip.stFirstFrameRatio',
  // storyboard / lora / media / prompt
  'stTimeline': 'tip.stTimeline',
  'stLoraRows': 'tip.stLoraRows',
  'stMediaStrip': 'tip.stMediaStrip',
  'stRefModes': 'tip.stRefModes',
  'stImgSlots': 'tip.stImgSlots',
  'stVidSlots': 'tip.stVidSlots',
  'stAudSlots': 'tip.stAudSlots',
  'stFlOptions': 'tip.stFlOptions',
  'stPrompt': 'tip.stPrompt',
  'gwCliBar': 'tip.gwCliBar',
  'gwStartBtn': 'tip.gwStartBtn',
};

// Per-option explanations. When hovering a <select>, the tooltip lists every
// option together with its plain-language meaning, so English-only values stay
// understandable. Model/model-derived lists are described generically instead.
const ST_OPTION_TIPS = {
  'stSampler': {
    'auto': 'opt.stSampler.auto', 'euler': 'opt.stSampler.euler',
    'lcm': 'opt.stSampler.lcm', 'piflow': 'opt.stSampler.piflow',
    'res_multistep': 'opt.stSampler.res_multistep', 'res_2s': 'opt.stSampler.res_2s',
    'er_sde': 'opt.stSampler.er_sde', 'euler_ancestral': 'opt.stSampler.euler_ancestral',
    'dpmpp_2m': 'opt.stSampler.dpmpp_2m', 'dpmpp_2m_sde': 'opt.stSampler.dpmpp_2m_sde',
    'dpmpp_3m_sde': 'opt.stSampler.dpmpp_3m_sde'
  },
  'stStepCache': {
    'off': 'opt.stStepCache.off', 'tea': 'opt.stStepCache.tea',
    'taylor': 'opt.stStepCache.taylor', 'reuse': 'opt.stStepCache.reuse',
    'reuse+tea': 'opt.stStepCache.reuse+tea',
    'reuse+taylor': 'opt.stStepCache.reuse+taylor', 'liteca': 'opt.stStepCache.liteca'
  },
  'stSpark': {
    'auto': 'opt.stSpark.auto', 'on': 'opt.stSpark.on',
    'off': 'opt.stSpark.off'
  },
  'stRefCache': {
    'off': 'opt.stRefCache.off', 'auto': 'opt.stRefCache.auto', 'dna': 'opt.stRefCache.dna'
  },
  'stDitQuant': {
    'auto': 'opt.stDitQuant.auto', 'int8': 'opt.stDitQuant.int8',
    'nvfp4': 'opt.stDitQuant.nvfp4', 'int4': 'opt.stDitQuant.int4'
  },
  'stVaeDec': {
    'auto': 'opt.stVaeDec.auto', 'int8': 'opt.stVaeDec.int8',
    'fp16': 'opt.stVaeDec.fp16', 'fp32': 'opt.stVaeDec.fp32'
  },
  'stAspect': {
    '16:9': 'opt.stAspect.16:9', '9:16': 'opt.stAspect.9:16',
    '4:3': 'opt.stAspect.4:3', '3:4': 'opt.stAspect.3:4', '1:1': 'opt.stAspect.1:1'
  },
  'stMp': {
    '0.4': 'opt.stMp.0.4', '0.5': 'opt.stMp.0.5',
    '0.7': 'opt.stMp.0.7', '0.98': 'opt.stMp.0.98',
    '1.5': 'opt.stMp.1.5', '2.0': 'opt.stMp.2.0',
    'custom': 'opt.stMp.custom'
  },
  'stImgMp': {
    '4mp': 'opt.stImgMp.4mp', '8mp': 'opt.stImgMp.8mp', '16mp': 'opt.stImgMp.16mp'
  },
  'stWinMode': {
    'auto': 'opt.stWinMode.auto',
    'off': 'opt.stWinMode.off',
    'manual': 'opt.stWinMode.manual'
  },
  'stWinBlend': {
    'auto': 'opt.stWinBlend.auto', 'average': 'opt.stWinBlend.average',
    'pin': 'opt.stWinBlend.pin', 'warmup': 'opt.stWinBlend.warmup'
  },
  'stWinRope': {
    'local': 'opt.stWinRope.local', 'global': 'opt.stWinRope.global'
  },
  'stCrf': {
    '12': 'opt.stCrf.12', '14': 'opt.stCrf.14', '16': 'opt.stCrf.16',
    '18': 'opt.stCrf.18', '20': 'opt.stCrf.20', '23': 'opt.stCrf.23'
  },
  'stTol': {
    'yuv420p': 'opt.stTol.yuv420p', 'yuv444p': 'opt.stTol.yuv444p'
  },
  'stExtendDirection': {
    'after': 'opt.stExtendDirection.after', 'before': 'opt.stExtendDirection.before'
  },
  'stExtendFrames': {
    '22': 'opt.stExtendFrames.22', '39': 'opt.stExtendFrames.39',
    '56': 'opt.stExtendFrames.56'
  }
};

// Model-file selects (checkpoint / text encoder / LoRA / VAE / DWD / RefMod / AI model):
// their options are only file names, so the hover tip explains the control's purpose only.
const ST_MODEL_TIPS = {
  ckpt: 'tip.model.ckpt', textenc: 'tip.model.textenc', lora: 'tip.model.lora',
  dwd: 'tip.model.dwd', imgvae: 'tip.model.imgvae', refmod: 'tip.model.refmod',
  aimodel: 'tip.model.aimodel'
};
function stIsModelSelect(el) {
  if (!el || el.tagName !== 'SELECT') return false;
  if (el.hasAttribute('data-st-lora-row') || el.hasAttribute('data-model-select')) return true;
  const id = el.id || '';
  if (/(?:VaeDec|VaeEnc|LoraMode|DitQuant|AttnQuant)/.test(id)) return false;
  return /(?:Ckpt|TextEnc|Lora|Dwd|ImgVae|Refmod|AiModel)\d*$/.test(id);
}
function stModelSelectTip(el) {
  const T = s => (window.I18n?.t) ? window.I18n.t(s) : s;
  const id = (el.id || '').toLowerCase();
  if (el.hasAttribute('data-st-lora-row')) return T(ST_MODEL_TIPS.lora);
  for (const k of Object.keys(ST_MODEL_TIPS)) if (id.includes(k)) return T(ST_MODEL_TIPS[k]);
  return T('tip.model.fallback');
}

// Build the hover text for a <select>: intro line + every option with meaning.
function stSelectTip(el) {
  // Plato 校准模型走「自动」选择，不需要选项说明 tooltip。
  if (/^st(?:Img)?PlatoKey$/.test(el.id || '')) return '';
  const intro = el.getAttribute('data-tip') || '';
  if (stIsModelSelect(el)) return stModelSelectTip(el);
  const T = s => (window.I18n?.t) ? window.I18n.t(s) : s;
  const map = ST_OPTION_TIPS[el.id] || {};
  const fixed = Object.keys(map).length > 0;
  const lines = [];
  for (const opt of el.options || []) {
    const val = opt.value;
    const label = (opt.textContent || val).trim();
    const desc = map[val];
    if (fixed) {
      lines.push('• ' + label + (desc ? T('ui.colon') + T(desc) : ''));
    } else {
      // Dynamic lists (models / presets / providers): show the actual names.
      if (val === '' || /选择|请选择|全部|^choose|^select|^all/i.test(label)) continue;
      lines.push('• ' + label);
    }
  }
  // Keep dynamic model lists short so the tooltip does not cover the screen.
  if (!fixed && lines.length > 10) {
    const n = lines.length;
    lines.length = 10;
    lines.push('… ' + T('ui.moreOptions', { n: n - 10 }));
  }
  if (!lines.length) return intro || T('ui.selectFallback');
  const head = T('ui.optionListIntro');
  return (intro ? intro + '\n' + head + '\n' : head + '\n') + lines.join('\n');
}

function stApplyTips() {
  const T = s => (window.I18n?.t) ? window.I18n.t(s) : s;
  Object.entries(ST_TIPS).forEach(([id, tip]) => {
    const el = document.getElementById(id);
    if (el && !el.getAttribute('data-tip')) {
      el.setAttribute('data-tip', T(tip)); el.setAttribute('data-tip-dyn', '1');
    }
  });
  // Mark every select so the tooltip engine expands all options on hover.
  document.querySelectorAll('select.st-select').forEach(s => {
    if (!s.hasAttribute('data-tip-options')) s.setAttribute('data-tip-options', '1');
  });
  const navTips = {
    newbie: 'tip.nav.newbie', video: 'tip.nav.video', image: 'tip.nav.image', special: 'tip.nav.special',
    assets: 'tip.nav.assets', env: 'tip.nav.env', models: 'tip.nav.models', settings: 'tip.nav.settings'
  };
  document.querySelectorAll('#stNav .st-nav-btn').forEach(b => {
    if (b.dataset.tip) return;
    const page = b.dataset.page;
    const onclick = b.getAttribute('onclick') || '';
    const key = page || (onclick.includes('EnvWizard') ? 'env'
      : onclick.includes('modelsModal') ? 'models'
      : onclick.includes('settingsModal') ? 'settings' : '');
    if (navTips[key]) { b.dataset.tip = T(navTips[key]); b.dataset.tipDyn = '1'; }
  });
  document.querySelectorAll('.st-card-hd').forEach(hd => {
    const titleEl = hd.querySelector('span');
    const title = (titleEl?.textContent || '').trim() || '';
    const srcTitle = (titleEl && window.I18n?.sourceText) ? I18n.sourceText(titleEl).trim() : title;
    const map = {
      '模型设置': 'tip.card.模型设置', '采样设置': 'tip.card.采样设置',
      '画布设置': 'tip.card.画布设置', '视频片段': 'tip.card.视频片段',
      'LoRA 配置': 'tip.card.LoRA 配置', '媒体库': 'tip.card.媒体库',
      '提示词输入区': 'tip.card.提示词输入区', '实时预览': 'tip.card.实时预览',
      '任务信息': 'tip.card.任务信息', '运行日志': 'tip.card.运行日志'
    };
    if (map[srcTitle] && !hd.hasAttribute('data-tip')) {
      hd.setAttribute('data-tip', T(map[srcTitle])); hd.setAttribute('data-tip-dyn', '1');
    } else if (title && !hd.hasAttribute('data-tip')) {
      const hintEl = hd.querySelector('.st-hint');
      const hint = (hintEl?.textContent || '').trim() || '';
      hd.setAttribute('data-tip', hint ? title + T('ui.colon') + hint : title);
      hd.setAttribute('data-tip-dyn', '1');
    }
  });
  // Every visible control gets one hover hint, using the same tooltip channel.
  const common = {
    '关闭': 'tip.common.关闭', '取消': 'tip.common.取消', '确定': 'tip.common.确定', '保存': 'tip.common.保存',
    '删除': 'tip.common.删除', '移除': 'tip.common.移除', '添加': 'tip.common.添加', '下载': 'tip.common.下载',
    '浏览': 'tip.common.浏览', '选择文件': 'tip.common.选择文件', '打开目录': 'tip.common.打开目录',
    '复制': 'tip.common.复制', '刷新': 'tip.common.刷新', '停止': 'tip.common.停止',
    '开始生成': 'tip.common.开始生成', '重试': 'tip.common.重试'
  };
  document.querySelectorAll('button, input, select, textarea').forEach(el => {
    // 新手模式：选项文案本身已说明用途，不再自动套同文案 tooltip 遮挡界面；
    // 仅保留显式写了额外解释的 data-tip（CFG / 步数 / 有声无声 / 智能分段等）。
    if (el.closest?.('#stPageNewbie')) {
      if (el.hasAttribute('data-tip-dyn')) { el.removeAttribute('data-tip'); el.removeAttribute('data-tip-dyn'); }
      return;
    }
    // Model selects: explain the control only, never transcribe the file-name options.
    if (stIsModelSelect(el)) {
      el.setAttribute('data-tip', stModelSelectTip(el)); el.setAttribute('data-tip-dyn', '1'); return;
    }
    if (el.hasAttribute('data-tip') || el.hasAttribute('title')) return;
    const lblEl = el.closest('.st-field')?.querySelector('.lbl');
    // 真实说明常写在同 field 的 .lbl 上；控件自身没写时直接继承，
    // 避免落成「XX：点击或输入以调整该项」这种没信息量的兜底文案。
    const lblTip = lblEl?.getAttribute('data-tip');
    if (lblTip) {
      el.setAttribute('data-tip', lblTip); el.setAttribute('data-tip-dyn', '1');
      return;
    }
    const src = (a) => (window.I18n?.sourceAttr) ? I18n.sourceAttr(el, a) : el.getAttribute(a);
    const srcTxt = (node) => (node && window.I18n?.sourceText) ? I18n.sourceText(node) : (node?.textContent || '');
    const cleanSrc = (src('aria-label') || srcTxt(el) || srcTxt(lblEl) || src('placeholder') || '').trim().replace(/\s+/g, ' ');
    const clean = (el.getAttribute('aria-label') || el.textContent || lblEl?.textContent || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ');
    const mapped = common[cleanSrc];
    // 兜底提示直接用控件自身的标签文字（按钮如「清空」「停止任务」本身就说明用途），
    // 绝不拼「点击或输入以调整该项」这类无信息量后缀；无标签控件用通用说明。
    const raw = mapped ? T(mapped) : (clean || T('ui.controlGeneric'));
    el.setAttribute('data-tip', window.I18n?.protect ? I18n.protect(raw) : raw);
    el.setAttribute('data-tip-dyn', '1');
  });
}

function stInstallTooltipEngine() {
  if (window.__stTipEngine) return;
  window.__stTipEngine = true;
  let tip = document.getElementById('stTooltip');
  if (!tip) { tip = document.createElement('div'); tip.id = 'stTooltip'; document.body.appendChild(tip); }
  let timer = null;
  // 拖动滑块（input[type=range]）时不弹 tooltip：气泡正好盖住滑块上方的实时数值。
  let dragRange = null;
  document.addEventListener('pointerdown', (e) => {
    if (e.target.closest?.('input[type="range"]')) {
      dragRange = e.target;
      clearTimeout(timer);
      tip.classList.remove('show');
    }
  }, true);
  document.addEventListener('pointerup', () => { dragRange = null; }, true);
  document.addEventListener('pointercancel', () => { dragRange = null; }, true);
  const show = (el) => {
    if (dragRange) return;
    let text = el.getAttribute('data-tip') || el.getAttribute('title');
    if (!text) return;
    if (el.hasAttribute('data-tip-options') && el.tagName === 'SELECT') {
      text = stSelectTip(el);
    }
    // Dynamic tips are stored as protect tokens; restore before display so the
    // visible bubble never leaks raw \ue000N\ue001 tokens ("square N square").
    if (window.I18n?.restore) text = I18n.restore(text);
    tip.textContent = text;
    tip.classList.add('show');
    const r = el.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight;
    let x = r.left + r.width / 2 - w / 2;
    let y = r.top - h - 8;
    if (y < 6) y = r.bottom + 8;
    if (y + h > window.innerHeight - 6) y = Math.max(6, window.innerHeight - h - 6);
    x = Math.max(6, Math.min(window.innerWidth - w - 6, x));
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  };
  document.addEventListener('mouseover', (e) => {
    // 系统信息监控条（主界面 / 生成窗口 banner）不弹 tooltip：数值一直在变，悬浮提示只会挡视线。
    if (e.target.closest?.('.dev-strip')) { clearTimeout(timer); tip.classList.remove('show'); return; }
    // 拖动滑块期间一律不弹（气泡遮挡滑块上方数值）
    if (dragRange) { clearTimeout(timer); tip.classList.remove('show'); return; }
    const el = e.target.closest?.('[data-tip], [title]');
    if (!el) return;
    clearTimeout(timer);
    timer = setTimeout(() => show(el), 260);
  });
  document.addEventListener('mouseout', (e) => {
    const el = e.target.closest?.('[data-tip], [title]');
    if (el && !el.contains(e.relatedTarget)) { clearTimeout(timer); tip.classList.remove('show'); }
  });
  // Click anywhere (outside the panel) dismisses the CLI speech bubble.
  document.addEventListener('click', (e) => {
    if (e.target.closest?.('#gwCliBar') || e.target.closest?.('#gwCliPop')) return;
    const pop = document.getElementById('gwCliPop');
    if (pop) pop.classList.add('hidden');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { const p = document.getElementById('gwCliPop'); if (p) p.classList.add('hidden'); }
  });
  // 弹窗与动态列表是运行后才插入的，定时补齐它们的悬浮说明。
  setInterval(stApplyTips, 1500);
}

/* ---------- Liveness: detect a stopped backend after the cmd window closes ---------- */
let _stPingMiss = 0;
async function stStartHeartbeat() {
  if (window.__stHeartbeat) return;
  window.__stHeartbeat = true;
  const tick = async () => {
    try {
      const resp = await fetch('/api/ping', { cache: 'no-store' });
      if (!resp.ok) throw new Error('bad status');
      _stPingMiss = 0;
      stHideOfflineMask();
    } catch (e) {
      _stPingMiss++;
      if (_stPingMiss >= 3) stShowOfflineMask();
    }
  };
  setInterval(tick, 3000);
}

function stShowOfflineMask() {
  let m = document.getElementById('stOfflineMask');
  if (m) return;
  m = document.createElement('div');
  m.id = 'stOfflineMask';
  m.style.cssText = 'position:fixed;inset:0;z-index:600;background:rgba(30,24,51,.82);display:flex;align-items:center;justify-content:center;backdrop-filter:blur(3px);';
  m.innerHTML = `<div style="background:#fff;border-radius:16px;padding:28px 32px;max-width:420px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.35);">
    <div style="font-size:34px;margin-bottom:10px;">⚠️</div>
    <h2 style="font-size:18px;margin:0 0 8px;">服务已停止</h2>
    <p style="font-size:12.5px;color:var(--ink-2);line-height:1.7;margin:0;">后台服务已关闭（通常是启动窗口被关掉了）。<br>请在项目文件夹里双击【START.bat】重新启动服务。</p>
  </div>`;
  document.body.appendChild(m);
}

function stHideOfflineMask() {
  const m = document.getElementById('stOfflineMask');
  if (m) m.remove();
}

/* ===== 全局设置右上角：重启程序 / 关闭程序（就地确认浮层） =====
   点击主按钮在按钮旁浮出「取消/确认」，确认后立即执行；不用全局 jvConfirm 弹窗。
   重启：worker 以纯重启码退出，supervisor 重新拉起并自动开新窗口（等效重新运行 cmd + 刷新页面）。
   关闭：worker 退出码 0 结束整个 cmd，并精确关闭本程序 --app 窗口（不碰用户自己的浏览器）。 */
function jvSysToggle(kind) {
  const map = { restart: 'sysRestartConfirm', close: 'sysCloseConfirm' };
  const target = document.getElementById(map[kind]);
  if (!target) return;
  const willOpen = target.classList.contains('hidden');
  document.querySelectorAll('.jv-sys-confirm').forEach(el => el.classList.add('hidden'));
  if (willOpen) target.classList.remove('hidden');
}
function jvSysCloseAllConfirms() {
  document.querySelectorAll('.jv-sys-confirm').forEach(el => el.classList.add('hidden'));
}
// 点击浮层与主按钮以外区域时收起；避免与 jvSysToggle 自身的 click 冲突，用 setTimeout 让本次事件先处理完。
document.addEventListener('click', (e) => {
  setTimeout(() => {
    try {
      if (!e.target.closest('.jv-sys-confirm') && !e.target.closest('.jv-sys-btn')) jvSysCloseAllConfirms();
    } catch (_) {}
  }, 0);
});
function jvSysOverlay(title, desc, showReload) {
  const overlay = document.getElementById('restartOverlay');
  const titleEl = document.getElementById('restartTitle');
  const descEl = document.getElementById('restartDesc');
  const spinEl = document.getElementById('restartSpin');
  const reloadBtn = document.getElementById('btnManualReload');
  if (overlay) overlay.classList.remove('hidden');
  if (spinEl) spinEl.classList.remove('hidden');
  if (titleEl) titleEl.textContent = title;
  if (descEl) descEl.textContent = desc;
  if (reloadBtn) reloadBtn.classList.toggle('hidden', !showReload);
}
async function jvSysExec(kind) {
  const T = s => (window.I18n?.text) ? window.I18n.text(s) : s;
  jvSysCloseAllConfirms();
  if (typeof wfPersistTemp === 'function') wfPersistTemp(true);
  window.__jvAllowUnload = true;
  const url = kind === 'restart' ? '/api/app/restart' : '/api/app/close';
  try {
    const resp = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    if (resp.status === 409) {
      window.__jvAllowUnload = false;
      const detail = await resp.json().catch(() => ({}));
      toast(detail.detail || T('有任务正在运行，请先停止任务'));
      return;
    }
    if (!resp.ok) throw new Error('sys action failed: ' + resp.status);
    const data = await resp.json().catch(() => ({}));
    if (kind === 'restart') {
      if (data.supervised === false) {
        // 非监管模式：后端不会自动拉起，给出提示并留手动刷新按钮
        jvSysOverlay(T('无法自动重启'), data.message || T('请手动重新启动 吉客视界，再刷新此页面。'), true);
        window.__jvAllowUnload = true;
        return;
      }
      jvSysOverlay(T('正在重启程序…'), T('正在关闭当前窗口，程序重启后会自动打开新窗口，请勿关闭黑色终端窗口。'), true);
    } else {
      document.body.innerHTML = '<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;background:var(--bg);color:var(--ink);font-size:15px;z-index:9999"><div style="font-size:17px;font-weight:600">👋 ' + T('吉客视界正在关闭…') + '</div><div style="color:var(--ink-2);font-size:12px">' + T('终端与窗口将一并关闭') + '</div></div>';
    }
  } catch (err) {
    window.__jvAllowUnload = false;
    toast(T('操作请求失败，请重试'));
  }
}

/* 退出程序：统一风格确认，确认后干净关闭服务。主窗口是 Edge --app 模式，脚本关不掉窗口，
   只能让后端退出；放行 beforeunload 避免二次弹原生框。任务运行中后端返回 409，提示先停任务。 */
function stManualReload() {
  window.__jvAllowUnload = true; // 用户主动点刷新，属预期重载，不弹关闭确认
  window.location.reload();
}

async function stQuitApp() {
  const T = s => (window.I18n?.text) ? window.I18n.text(s) : s;
  const ok = await jvConfirm(T('退出程序'), T('确定要退出吉客视界吗？所有正在运行的任务将被停止。'), T('退出'), T('取消'));
  if (!ok) return;
  if (typeof wfPersistTemp === 'function') wfPersistTemp(true);
  window.__jvAllowUnload = true;
  try {
    const resp = await fetch('/api/app/quit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (resp.status === 409) {
      window.__jvAllowUnload = false;
      const detail = await resp.json().catch(() => ({}));
      toast(detail.detail || T('有任务正在运行，请先停止任务再退出'));
      return;
    }
    if (!resp.ok) throw new Error('quit failed: ' + resp.status);
    document.body.innerHTML = '<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;background:var(--bg);color:var(--ink);font-size:15px;z-index:9999"><div style="font-size:17px;font-weight:600">👋 ' + T('吉客视界正在退出…') + '</div><div style="color:var(--ink-2);font-size:12px">' + T('稍后可关闭此窗口') + '</div></div>';
  } catch (err) {
    window.__jvAllowUnload = false;
    toast(T('退出请求失败，请手动关闭窗口'));
  }
}

function stToggleLanguage() {
  const next = (window.I18n?.language === 'zh-CN') ? 'en' : 'zh-CN';
  window.I18n?.setLanguage(next);
  stSyncLangButton();
  // 配置卡与监控卡跳过 i18n 引擎，切换语言后主动重绘以应用标签翻译。
  if (_sysData) renderDeviceMonitor(_sysData);
  const titleEl = document.getElementById('devCfgTitle');
  if (titleEl) titleEl.textContent = ML('系统监控显示项');
  // 工作流文件名：有文件名显示数据本身，无文件名按语言显示「未保存工作流」。
  if (typeof wfSetName === 'function') wfSetName(wf.name);
}

function stSyncLangButton() {
  const btn = document.getElementById('btnLang');
  if (btn) btn.dataset.lang = (window.I18n?.language === 'en') ? 'en' : 'zh-CN';
  if (typeof stApplyPalette === 'function') stApplyPalette(document.documentElement.dataset.palette || 'vivid');
  if (typeof envSyncLangButton === 'function') envSyncLangButton();
}

/* 明暗主题与全站配色入口统一放在全局设置，主 UI 右上不再显示切换按钮。
   两者正交：主题控暗/亮，配色控 vivid(各玩法独立)/ocean/sunset，均即时生效并持久化。 */
function stApplyTheme(theme) {
  const dark = theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.getElementById('setThemeDark')?.classList.toggle('primary', dark);
  document.getElementById('setThemeLight')?.classList.toggle('primary', !dark);
  const btn = document.getElementById('btnTheme');
  if (btn) {
    btn.querySelector('.th-moon')?.classList.toggle('hidden', dark);
    btn.querySelector('.th-sun')?.classList.toggle('hidden', !dark);
  }
}
function stSetTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  try { localStorage.setItem('jv_theme', next); } catch (e) {}
  stApplyTheme(next);
}
function stToggleTheme() {
  stSetTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}
const JV_PALETTE_ORDER = ['vivid', 'ocean', 'sunset'];
const JV_PALETTE_NAMES = {
  vivid: ['各页独立', 'Per-page'],
  ocean: ['海洋蓝', 'Ocean blue'],
  sunset: ['日落橙', 'Sunset orange']
};
function stPaletteValid(p) {
  // 内置色板 + JVTheme.registerPalette 注入的自定义皮肤统一校验
  if (window.JVTheme?.isValid) return JVTheme.isValid(p);
  return JV_PALETTE_ORDER.includes(p);
}
function stApplyPalette(palette) {
  const p = stPaletteValid(palette) ? palette : 'vivid';
  if (p === 'vivid') delete document.documentElement.dataset.palette;
  else document.documentElement.dataset.palette = p;
  document.querySelectorAll('[data-set-palette]').forEach(b => b.classList.toggle('primary', b.dataset.setPalette === p));
}
function stSetPalette(p) {
  const next = stPaletteValid(p) ? p : 'vivid';
  try { localStorage.setItem('jv_palette', next); } catch (e) {}
  stApplyPalette(next);
}
function stTogglePalette() {
  const order = window.JVTheme ? JVTheme.all().map(p => p.id) : JV_PALETTE_ORDER;
  const cur = stPaletteValid(document.documentElement.dataset.palette) ? document.documentElement.dataset.palette : 'vivid';
  stSetPalette(order[(order.indexOf(cur) + 1) % order.length]);
}

function stInit() {
  document.body.classList.add('jv-layout');
  stBindPageScrollMemory();
  stSyncLangButton();
  stApplyTips(); stInstallTooltipEngine(); stStartHeartbeat();
  // model selects
  const ckptOpts = Array.from(document.getElementById('stCkpt')?.options || [{value:'auto', text:'自动选择'}]);
  stFillSelect(document.getElementById('stCkpt'), ckptOpts.map(o => ({v:o.value, t:o.textContent})), ckptOpts[0]?.value);
  const encOpts = Array.from(document.getElementById('stTextEnc')?.options || [{value:'', text:'自动'}]);
  stFillSelect(document.getElementById('stTextEnc'), encOpts.map(o => ({v:o.value, t:o.textContent})), encOpts[0]?.value);
  stFillPrecisionSelects();
  const imgOpts = Array.from(document.getElementById('stImgCkpt')?.options || [{value:'auto', text:'自动'}]);
  stFillSelect(document.getElementById('stImgCkpt'), imgOpts.map(o => ({v:o.value, t:o.textContent})), imgOpts[0]?.value);
  // aspect / mp
  stFillSelect(document.getElementById('stAspect'), ['16:9','9:16','4:3','3:4','1:1'].map(v => ({v, t:v})), '16:9');
  stFillSelect(document.getElementById('stMp'), [['0.4','0.4 MP 流畅'],['0.5','0.5 MP 长视频'],['0.7','0.7 MP 均衡'],['0.98','0.98 MP 标准高清'],['1.5','1.5 MP 超清'],['2.0','2.0 MP 最高'],['custom','自定义…']].map(([v,t]) => ({v,t})), '0.98');
  stFillSelect(document.getElementById('stCrf'), [['12','12 极高'],['14','14 高'],['16','16 标准'],['18','18 均衡'],['20','20 省空间'],['23','23 流畅']].map(([v,t]) => ({v,t})), '16');
  stRenderLoras();
  stRenderShotTabs();
  stRenderShots();
  stRenderMedia();
  stRenderImgMedia();
  stRestoreWinVals();
  stRenderImgRefs();
  // 参考图缩放模式：初始化时按下拉默认值同步后续控件灰化状态。
  if (typeof stApplyRefScaleUI === 'function') { stApplyRefScaleUI('vid'); stApplyRefScaleUI('image'); }
  stLoadMediaLibrary();
  loadRefmods();
  stOnRefmod();
  stOnlyRefRestore();   // 恢复「仅引用注入」开关（localStorage 持久化）
  stCommonRestore();    // 恢复「公共素材」开关/素材/提示词（localStorage 持久化）
  stSetRefMode('ref');
  // 恢复上次工作台（视频片段数/素材/提示词/模式），按缓存的活跃视频片段载入
  if (stRestoreWorkbench()) {
    const raw = (() => { try { return JSON.parse(localStorage.getItem('jvWorkbench') || 'null'); } catch (e) { return null; } })();
    if (raw?.shots && raw.shots !== state.video.shots?.length) {
      stEnsureWorkbench(raw.shots);
      while ((state.video.shots || []).length < raw.shots) state.video.shots.push({ prompt: '', seconds: 5, chain: true });
      if (state.video.shots.length > raw.shots) state.video.shots.splice(raw.shots);
      state.video.shotsMode = raw.shots > 1;
    }
    const act = Math.max(0, Math.min((state.video.shots?.length || 1) - 1, raw?.active || 0));
    state.video.activeShot = act;
    stLoadWorkbench(act);
    stRenderShotTabs(); stRenderShots(); stRenderSlots();
    document.querySelectorAll('#stRefModes .st-ref-mode').forEach(b => b.classList.toggle('active', b.dataset.mode === stRefMode));
  }
  stOnMpChange();
  stOnSteps();
  if (typeof stOnNameTemplate === 'function') stOnNameTemplate();
  stRenderSide();
  if (typeof stOnUpscalerChange === 'function') stOnUpscalerChange();
  if (typeof stFillLatentModels === 'function') stFillLatentModels();
  if (typeof stOnLatentMode === 'function') stOnLatentMode();
  bindPolicyCustomMarkers();
  if (typeof stApplyRemakeLock === 'function') stApplyRemakeLock();
  if (typeof stSyncLatentModeByShots === 'function') stSyncLatentModeByShots();
  if (typeof stOnExtendChange === 'function') stOnExtendChange();
  // 异步探测引擎能力并按真实支持项渲染采样器/新版参数控件（不阻塞初始化）。
  stLoadEngineCapabilities();
  // 首屏兜底：stInit 里多个 stFill*/渲染函数在 i18n observer 挂载前就写入了
  // 动态 option / tooltip 文本，observer 无法回溯。ready 后再全量扫一次，
  // 保证英文态首屏不残留中文（切语言另有 setLanguage 钩子负责重绘）。
  if (window.I18n?.ready) {
    I18n.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => I18n.refresh())));
  }
}

/* ================= INIT ================= */
const MONITOR_MODE = new URLSearchParams(location.search).get('monitor') === '1';
const PREVIEW_MODE = new URLSearchParams(location.search).get('preview') === '1';
if (MONITOR_MODE) document.body.classList.add('monitor-mode');

/* The progress dock exists only inside the dedicated monitor window. */
function buildMonitorDock() {
  if (document.getElementById('taskBanner')) return;
  const dock = document.createElement('div');
  dock.className = 'task-banner hidden';
  dock.id = 'taskBanner';
  dock.innerHTML = `
  <div class="task-row">
    <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:0 1 auto;">
      <div class="spinner" id="taskSpin"></div>
      <strong id="taskTitle" style="font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;">任务运行中</strong>
      <span class="sub mono" id="taskProg" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;"></span>
    </div>
    <div class="dev-strip banner-dev-strip" id="bannerDevStrip" data-i18n-skip onclick="openDevConfig()" data-tip="点击设置系统监控显示项">
      <div class="dev-group" data-group="cpu"></div>
      <div class="dev-group" data-group="memory"></div>
      <div class="dev-group" data-group="gpu"></div>
      <div class="dev-group" data-group="disk"></div>
    </div>
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
      <button type="button" class="btn btn-sm" id="btnCopyLog" onclick="copyTaskLogs()">复制日志</button>
      <button type="button" class="btn btn-sm" id="btnToggleLog" onclick="toggleLogBox()">展开日志</button>
      <button type="button" class="btn btn-sm btn-red" id="btnCancelTask" onclick="cancelTask()">停止任务</button>
      <button type="button" class="btn btn-sm hidden" id="btnDismissTask" onclick="dismissTaskBanner()">关闭提示条</button>
    </div>
  </div>
  <div id="logPanel" class="hidden">
    <pre class="hud-pre mono hidden" id="hudPre" data-i18n-skip></pre>
    <div class="hud-status mono hidden" id="hudStatusBar" data-i18n-skip></div>
    <div class="term-box mono" id="termBox"></div>
  </div>`;
  const shell = document.getElementById('jvShell');
  if (shell) shell.before(dock); else document.body.appendChild(dock);
}

function jvHideBoot() { const b = document.getElementById('jvBoot'); if (b) b.classList.add('hidden'); }
// 兜底：任一载入接口卡死时强制揭开载入层，避免无限白屏（正常路径会提前隐藏，此处幂等）。
setTimeout(jvHideBoot, 8000);

window.addEventListener('DOMContentLoaded', async () => {
  try {
  stApplyTheme((() => { try { return localStorage.getItem('jv_theme'); } catch (e) { return null; } })() === 'dark' ? 'dark' : 'light');
  stApplyPalette((() => { try { return localStorage.getItem('jv_palette'); } catch (e) { return null; } })());
  await I18n.ready;
  syncVidField('aspect', '16:9');
  syncImgField('aspect', '9:16');
  syncSwapField('aspect', 'auto');
  ['bVidPrompt', 'pVidPrompt', 'bSwapEditPrompt', 'pSwapCustomPrompt', 'bImgPrompt', 'pImgPrompt'].forEach(id => {
    bindRefAutocomplete(document.getElementById(id));
  });
  await Promise.all([loadStatus(), loadRecipes(), loadPromptBank(), loadGallery()]);
  if (PREVIEW_MODE) { stInitPreviewWindow(); jvHideBoot(); return; }
  bindInstantSettings();
  startDeviceMonitor();
  if (MONITOR_MODE) {
    buildMonitorDock();
    document.title = '生成监视器 · 吉客视界';
    const t = appStatus?.task || {};
    if (t.running) { showRunningTask(t); startTaskWatch(true); }
    else {
      const banner = document.getElementById('taskBanner');
      if (banner) banner.classList.remove('hidden');
      document.getElementById('taskTitle').textContent = t.last_error ? '⚠ 上次任务异常' : '等待生成任务';
      document.getElementById('taskProg').textContent = t.last_result ? '上次任务已完成，可查看右侧资产' : '在主界面点击生成后，此处实时显示进度';
    }
    jvHideBoot();
    return;
  }
  stInit();
  if (typeof spRenderAll === 'function') spRenderAll();
  // 出厂默认控件值在下拉/滑块填充完毕之后再采集，否则动态下拉的值会是空串，
  // 导致「新建工作流」把画面比例等还原成空。
  if (typeof wfSnapshotControls === 'function') {
    window.__wfDefaultControls = wfSnapshotControls();
    // 提示词属于用户内容，出厂默认必须为空；否则「新建工作流」会把上次关闭时的提示词填回来。
    if (window.__wfDefaultControls.stPromptRich) window.__wfDefaultControls.stPromptRich = { html: '' };
    if (window.__wfDefaultControls.stPrompt) window.__wfDefaultControls.stPrompt = { v: '' };
  }
  // 启动时优先从临时工作流缓存原样恢复（含文件名/红点/全部参数/素材格）。
  // 媒体库由 stInit 内部的 stLoadMediaLibrary 独立载入，与工作流无关。
  if (typeof wfRestoreTemp === 'function' && wfRestoreTemp()) {
    // 已恢复：文件名和 dirty 在 wfRestoreTemp 内还原（仅专业模式，新手模式不读写该缓存）。
  } else {
    wfSetName('');
    wfSetDirty(false);
  }
  // 首次启动 / 环境未配好（onboarding 未完成）：先走环境配置流程（语言选择 → 引擎状态弹窗 → 环境管理），
  // 主界面整体隐藏、不进入新手模式；配置完成前任何「默认页面」设置都不能绕过这一步。
  if (isEnvSetupPending()) {
    document.body.classList.add('jv-firstrun-env');
  } else {
    // 正常启动默认停留新手模式：确保 body/main 布局类、导航高亮与新手模式渲染全部就位，
    // 并且不把专业模式的工作流缓存应用到新手模式。
    stSwitchPage('newbie');
  }
  jvHideBoot();
  stMaybeWarnOldBrowser();
  maybeShowEnvWizard(appStatus);
  if (appStatus?.config?.auto_check_update !== false) {
    checkAppUpdate(false, { silent: true });
    checkTelaLatest({ silent: true });
  }
  } catch (e) {
    console.error('[boot] 载入失败，已跳过载入画面：', e);
    jvHideBoot();
  }
});

