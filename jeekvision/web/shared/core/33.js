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


