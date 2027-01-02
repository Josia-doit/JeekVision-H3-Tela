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
