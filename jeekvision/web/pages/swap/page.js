/* ============ 其他玩法 · 全新人物替换工作台逻辑 ============ */
const jvSwEV = (zh, en) => (window.I18n?.language === 'en') ? en : zh;
const jvSwLang = () => (window.I18n?.language === 'en') ? 'en' : 'zh';
const jvSwT = (zh, en, lang) => (lang || jvSwLang()) === 'zh' ? zh : en;
/* 人物替换（Viggle Remake Swap / --remake on）默认提示词：官方 Viggle-Remake short_guide 六段式，
   英文、ASCII 标点、现在时、描述目标视频成片，不写「替换/修改」类编辑指令。 */
const JV_SW_DEFAULT_PROMPT = [
  'subject_definitions:',
  '<Video 1> is the source video for the editing task: it provides the shots, cuts, camera framing and movement, background, lighting, and the complete motion, expression and timing of every performance.',
  '<Picture 1> is the character appearance reference for <Subject 1> in the target video.',
  '<Subject 1> is the character shown in <Picture 1>, with the exact face, hair, outfit and visible traits that set the character apart from every other character in <Video 1>.',
  '<Subject 2> is the character in <Video 1> whose position, performance and timing <Subject 1> inherits.',
  '<Audio 1> is the synchronized audio track of <Video 1> and is reused in the target video.',
  '',
  'summary:',
  '[video editing + character replacement + audio reuse] The target video is an edited version of <Video 1> in which <Subject 1> becomes the performer in <Subject 2> position, with the same motion, expressions and timing. All other characters, the place and the soundtrack are unchanged; the shots, cuts, camera, motion and timing of <Video 1> are kept.',
  '',
  'retention_analysis:',
  '<Video 1> (source video editing): fully_preserved - the shots and the cuts, the camera framing and movement, the background, the lighting, the unchanged characters, and the motion, expressions, lip-sync and timing of every performance.',
  '<Picture 1> (appears in [Shot 1]): reference - the character identity, face, hair and clothing in every frame come from <Picture 1>, while framing, lighting and motion come from <Video 1>.',
  '<Subject 1> (appears in [Shot 1]): fully_preserved - stays identical in every frame, keeping the exact face, hair and outfit shown in <Picture 1>.',
  '<Audio 1>: fully_copy - <Audio 1> is reused 1:1 as the complete final audio track.',
  '',
  'detailed_description:',
  'The target video uses the same realistic look, lighting, colour and camera style as <Video 1>.',
  '[Shot 1] In the same framing and camera movement as <Video 1>, <Subject 1> stands exactly where <Subject 2> stands and performs the same actions, expressions and timing, with the face, hair and clothing from <Picture 1> consistent in every frame. Other characters, the background, the lighting and the soundtrack stay as in <Video 1>.',
  '',
  'overall_soundscape:',
  'The ambience and physical sounds of <Audio 1> continue unchanged throughout the video.',
  '',
  'non_diegetic_music:',
  'N/A'
].join('\n');
/* 动作迁移默认一句话提示词（中英双语，跟随软件语言切换）：
   <Picture 1> 定人物与环境，<Video 1> 只提供动作、表情、口型、运镜与同步音轨，便于用户直接修改。 */
const jvSwRemakeDefaultPrompt = (lang) => jvSwT(
  '以 <Picture 1> 的人物、外貌与场景为画面基准，按 <Video 1> 的精确动作、表情、口型与运镜表演，原声 1:1 复用。',
  'The character and setting of <Picture 1> perform the exact motion, expressions, lip-sync and camera movement of <Video 1>, with the soundtrack of <Video 1> reused 1:1.',
  lang
);
/* 人物替换默认一句话提示词（中英双语，跟随软件语言切换）：视频为画布，图片定角色外观。 */
const jvSwSwapDefaultPrompt = (lang) => jvSwT(
  '把 <Video 1> 里的角色换成 <Picture 1> 里的角色，保留原视频的镜头、背景、动作、光影不变。',
  'Replace the character in <Video 1> with the character in <Picture 1>, keeping the shots, background, motion and lighting of <Video 1>.',
  lang
);
/* 数字人默认一句话提示词（中英双语）：音频驱动图像口型与表情，构图景别完全由参考图决定，不额外设定镜头。 */
const jvSwAvatarDefaultPrompt = (lang) => jvSwT(
  '以 <Picture 1> 的画面为基准，按 <Audio 1> 驱动口型与表情同步，<Audio 1> 原声 1:1 复用。',
  'The character and scene of <Picture 1> lip-sync with natural expressions driven by <Audio 1>, with the framing and composition of <Picture 1> held unchanged and <Audio 1> reused 1:1 as the complete soundtrack.',
  lang
);
/* 按玩法与素材类型取默认一句话提示词；已手写的用户输入不自动覆盖。 */
function jvSwDefaultPromptFor(pane, assetType) {
  const at = assetType || jvSw.assetType;
  if (pane === 'avatar') return jvSwAvatarDefaultPrompt();
  if (pane === 'remake') return jvSwRemakeDefaultPrompt();
  if (at === 'turnaround') return jvSwT(
    '按 <Picture 1> 的多视图设定把 <Video 1> 里的角色换成该角色，保留原视频的镜头、背景、动作、光影不变。',
    'Replace the character in <Video 1> with the character defined by the multi-view sheet in <Picture 1>, keeping the shots, background, motion and lighting of <Video 1>.',
    null
  );
  return jvSwSwapDefaultPrompt();
}
const JV_SW_CATALOG = {
  int4: {
    ckptId: 'dit_viggle_remake_swap_int4', ckptFile: 'viggle-remake-swap-int4.safetensors',
    teId: 'qwen3vl_int4', teFile: 'qwen3vl_32b_minimax_h3_int4.safetensors'
  },
  int8: {
    ckptId: 'dit_viggle_remake_swap_int8', ckptFile: 'viggle_remake_swap_pruned_int8_convrot.safetensors',
    teId: 'qwen3vl_int8', teFile: 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors'
  }
};
// 数字人是「静态人像 + 音频驱动口型」，没有视频引导，必须走 Ref2VA 多模态参考底座，
// 不能复用换人/动作迁移的 Viggle Remake 底座（--remake 会强制要求 guide video）。
const JV_SW_AVATAR_CATALOG = {
  int4: {
    ckptId: 'dit_ref2va_int4', ckptFile: 'minimax-h3-ref2va-int4.safetensors',
    teId: 'qwen3vl_int4', teFile: 'qwen3vl_32b_minimax_h3_int4.safetensors'
  },
  int8: {
    ckptId: 'dit_ref2va_int8', ckptFile: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
    teId: 'qwen3vl_int8', teFile: 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors'
  }
};
const JV_SW_RES_SHORT = { '480P': 480, '544P': 544, '640P': 640, '736P': 736, '864P': 864, '1088P': 1088, '1440P': 1440 };
const jvSw = {
  cfgMode: 'auto', tier: 'int4', assetType: 'portrait', dur: 'preview_5s',
  aspect: 'auto', res: 'auto', custW: 736, custH: 1312,
  autoPrompt: true, apiEnabled: false, useAiRewrite: false, doneName: '', runningPhase: '', manual: { engine: 'viggle_swap', ckpt: 'auto', te: '', lora: 'none' },
  roleDesc: '', roleDescs: {}, bgDesc: '', bgDescs: {}, targetDesc: '', descForPath: '', vidDescForPath: '',
  refs: [], vid: null, outUrl: '', running: false, submitting: false,
  pinFrame: false, pinImage: null, audio: null,
  trimMode: 'aligned', alignUrl: '', alignInfo: null,
  hw: { vram: 0, ram: 0 }, rec: null, installed: {},
  panes: { swap: 1, remake: 1, avatar: 1, edit: 1, extend: 1, dub: 1, facefix: 1 },
  curPane: 'swap',
  _rewriteSeq: 0, _rewriteAbort: null,
  // 人物替换 / 动作迁移 / 数字人各自独立页面状态：参数、素材、成品、日志互不通用。
  paneDefaults: { swap: { aspect: 'auto', res: 'auto' }, remake: { aspect: 'auto', res: 'auto' }, avatar: { aspect: 'auto', res: '736P' } },
  paneState: {}, paneLogs: { swap: '', remake: '', avatar: '' }, taskPane: ''
};
const jvSwEl = id => document.getElementById(id);
// 浮窗/弹层按玩法页独立：人物替换 / 动作迁移 / 数字人各有自己的 DOM，绝不共用或跨页显示。
const JV_SW_PANE_FLOAT_IDS = ['jvSwLogPanel', 'jvSwLogInfo', 'jvSwLogBody', 'jvSwPromptModal', 'jvSwPromptPreview', 'jvSwRetryRewriteBtn', 'jvSwPromptStatus', 'jvSwPromptStatusText'];
const JV_SW_PANE_SUFFIX = { swap: '', remake: 'Remake', avatar: 'Avatar' };
const jvSwPaneEl = id => jvSwEl(
  JV_SW_PANE_FLOAT_IDS.includes(id) ? id + (JV_SW_PANE_SUFFIX[jvSw.curPane] || '') : id
);
function jvSwCloseAllFloats() {
  document.querySelectorAll('#stPageSwap .jv-sw-float, #stPageSwap .jv-sw-pop').forEach(el => el.classList.add('jv-sw-hidden'));
  // 只关闭玩法页自己的弹层；环境配置流程弹窗（语言选择 / 引擎状态 / 环境管理 / 环境检测 / 成功窗）由环境流程控制，不能被切页/初始化误关
  const envMasks = ['envLangGate', 'envFirstInfoModal', 'envWizard', 'envCheckModal', 'envSuccessModal'];
  document.querySelectorAll('.mask.open').forEach(el => { if (!envMasks.includes(el.id)) el.classList.remove('open'); });
}
/* AI 改写与外观识别的动态状态，按玩法页各自独立保存/恢复 */
function jvSwSetPromptStatus(kind, text) {
  const k = ['busy', 'ok', 'warn'].includes(kind) ? kind : '';
  const bar = jvSwPaneEl('jvSwPromptStatus'), txt = jvSwPaneEl('jvSwPromptStatusText');
  if (bar) { bar.classList.remove('busy', 'ok', 'warn'); if (k) bar.classList.add(k); }
  if (txt) txt.textContent = text || '';
  const st = jvSw.paneState?.[jvSw.curPane];
  if (st) { st.promptStatusKind = k; st.promptStatusText = text || ''; }
}
function jvSwRestorePromptStatus(s) {
  const k = ['busy', 'ok', 'warn'].includes(s?.promptStatusKind) ? s.promptStatusKind : '';
  const bar = jvSwPaneEl('jvSwPromptStatus'), txt = jvSwPaneEl('jvSwPromptStatusText');
  if (bar) { bar.classList.remove('busy', 'ok', 'warn'); if (k) bar.classList.add(k); }
  if (txt) txt.textContent = s?.promptStatusText || '';
}
function jvSwResLabel(w, h, withMp) {
  const iw = Number(w) || 0, ih = Number(h) || 0;
  if (!iw || !ih) return '';
  return `${iw}×${ih}` + (withMp ? ` (${(iw * ih / 1e6).toFixed(2)}MP)` : '');
}
function jvSwBindResBadge(el, media, withMp) {
  if (!el || !media) return;
  const apply = () => {
    const w = media.videoWidth || media.naturalWidth || 0;
    const h = media.videoHeight || media.naturalHeight || 0;
    const txt = jvSwResLabel(w, h, withMp);
    if (!txt) return;
    el.textContent = txt;
    el.classList.remove('jv-sw-hidden');
  };
  if (media.readyState >= 1 && (media.videoWidth || media.naturalWidth)) apply();
  else {
    media.addEventListener('loadedmetadata', apply, { once: true });
    media.addEventListener('load', apply, { once: true });
  }
}
function jvSwEnsureRefSize(r, cb) {
  if (!r || (r.w && r.h) || r._probing || !r.url) return;
  r._probing = true;
  const im = new Image();
  im.onload = () => { r.w = im.naturalWidth; r.h = im.naturalHeight; r._probing = false; cb && cb(); };
  im.onerror = () => { r._probing = false; };
  im.src = r.url;
}

function jvSwInit() {
  jvSw.paneState.swap = jvSwDefaultPaneState('swap');
  jvSw.paneState.remake = jvSwDefaultPaneState('remake');
  jvSw.paneState.avatar = jvSwDefaultPaneState('avatar');
  jvSwInstallVideoSync();
  jvSwRestorePaneState(jvSw.curPane, jvSw.paneState[jvSw.curPane]);
  jvSwDetectHardware();
  jvSwFillManualSelects();
  jvSwApiSyncEnabled();
  jvSwSyncStatus();
  jvSwStartPolling();
}
window.addEventListener('DOMContentLoaded', () => setTimeout(jvSwInit, 120));

/* ---- 1. 硬件侦测与自动模型配置 ---- */
function jvSwIsAccelLora(name) {
  const s = String(name || '').toLowerCase();
  if (!s || /codecopsd|dwd_adapter|pi_h3_1_5_4step_dwd/.test(s)) return false;
  if (/4step|4_step|8step|8_step/.test(s)) return true;
  return /pika|lightx2v|fl2v_turbo|ref2v_turbo|anyflow2.*h3/.test(s);
}
function jvSwFastestAccelInfo(loras) {
  const list = (loras || []).map(l => String(l?.filename || '')).filter(Boolean);
  if (!list.length) return null;
  const rank = s => (/4step|4_step/i.test(s) ? 0 : (/pika/i.test(s) ? 1 : 2));
  list.sort((a, b) => rank(a) - rank(b) || a.toLowerCase().localeCompare(b.toLowerCase()));
  const top = list[0], r = rank(top);
  return { file: top, label: jvSwEV(r === 0 ? '4 步' : (r === 1 ? '6 步' : '8 步'), `${r === 0 ? 4 : (r === 1 ? 6 : 8)}-step`) };
}
function jvSwDetectHardware() {
  const env = appStatus?.env || {};
  const d = env.doctor || {};
  const vram = Number(d.vram_total_gb || 0);
  const ram = Number(env.ram_total_gb || 0);
  jvSw.hw = { vram, ram };
  jvSw.tier = (vram >= 16 || ram >= 64) ? 'int8' : 'int4';
  const models = appStatus?.models || {};
  const dits = models.available_dit || [];
  const tes = models.available_text_encoders || [];
  const loras = models.available_loras || [];
  const has = (arr, fn) => arr.some(fn);
  const eq = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const isAvatar = jvSw.curPane === 'avatar';
  jvSw.rec = (isAvatar ? JV_SW_AVATAR_CATALOG : JV_SW_CATALOG)[jvSw.tier];
  const installed = {
    ckpt: has(dits, x => eq(x.filename, jvSw.rec.ckptFile)),
    te: has(tes, x => eq(x.filename, jvSw.rec.teFile)),
    anyViggleSwap: has(dits, x => (x.role === 'remake_swap') || /viggle.*swap|remake.*swap/i.test(x.filename || '')),
    anyRef2va: has(dits, x => (x.role === 'ref2va') || /minimax[-_]h3[-_]ref2va/i.test(x.filename || '')),
    accelLoras: loras.filter(x => jvSwIsAccelLora(x?.filename)),
    dits, tes, loras
  };
  jvSw.installed = installed;
  const names = [jvSw.rec.ckptFile, jvSw.rec.teFile, ...(jvSw.rec.platoFile ? [jvSw.rec.platoFile] : [])];
  const st = jvSwEl('jvSwModelStatus'), nm = jvSwEl('jvSwModelNames');
  const getBtn = jvSwEl('jvSwGetModelBtn'), swapBtn = jvSwEl('jvSwSwapRecBtn');
  if (!st || !nm || !getBtn || !swapBtn) return;
  getBtn.classList.add('jv-sw-hidden');
  swapBtn.classList.add('jv-sw-hidden');
  const ready = isAvatar ? installed.anyRef2va : installed.anyViggleSwap;
  if (!ready) {
    st.textContent = jvSwEV('🔴 模型缺失', '🔴 Models missing');
    nm.textContent = isAvatar
      ? jvSwEV(`推荐 ${jvSw.tier.toUpperCase()} 组合（${names.join(' · ')} · 加速 LoRA 自动匹配已安装最快档）`, `Recommended ${jvSw.tier.toUpperCase()} set (${names.join(' · ')} · fastest installed acceleration LoRA auto-selected)`)
      : jvSwEV(`推荐 ${jvSw.tier.toUpperCase()} 组合（${names.join(' · ')} · 无需额外 LoRA）`, `Recommended ${jvSw.tier.toUpperCase()} set (${names.join(' · ')} · no extra LoRA)`);
    getBtn.classList.remove('jv-sw-hidden');
  } else {
    const matched = installed.ckpt && installed.te;
    st.textContent = jvSwEV('🟢 模型就绪', '🟢 Models ready');
    const found = [];
    const ck = isAvatar
      ? dits.find(x => (x.role === 'ref2va') || /minimax[-_]h3[-_]ref2va/i.test(x.filename || ''))
      : dits.find(x => x.role === 'remake_swap' || /viggle.*swap|remake.*swap/i.test(x.filename || ''));
    if (ck) found.push(ck.filename);
    const te = tes.find(x => eq(x.filename, jvSw.rec.teFile)) || tes[0];
    if (te) found.push(te.filename);
    if (jvSw.rec.platoFile) found.push(jvSw.rec.platoFile);
    const accel = isAvatar ? jvSwFastestAccelInfo(installed.accelLoras) : null;
    if (accel) found.push(jvSwEV(`加速 ${accel.label}`, `Accel ${accel.label}`));
    nm.textContent = found.length ? `（${found.join(' · ')}）` : '';
    if (!matched) swapBtn.classList.remove('jv-sw-hidden');
  }
  jvSwFillManualSelects();
}

function jvSwFillManualSelects() {
  // 与主页面一致：仅排除图像生成模型（image / ideogram），其余全部开放；
  // LoRA 开放全部已安装项（含用户自定义 LoRA），供自由搭配测试。
  const dits = (appStatus?.models?.available_dit || []).filter(d =>
    !String(d.role || '').includes('image') && d.role !== 'ideogram');
  const tes = appStatus?.models?.available_text_encoders || [];
  const loras = appStatus?.models?.available_loras || [];
  const ck = jvSwEl('jvSwManualCkpt');
  const te = jvSwEl('jvSwManualTe'), lo = jvSwEl('jvSwManualLora');
  if (jvSw.manual) jvSw.manual.engine = jvSw.curPane === 'avatar' ? 'ref2va' : 'viggle_swap';
  if (ck) {
    const prev = ck.value;
    ck.innerHTML = jvSwEV('<option value="auto">自动（推荐底模）</option>', '<option value="auto">Auto (recommended)</option>') + dits.map(d =>
      `<option value="${esc(d.filename)}">${esc(d.label || d.filename)}${d.precision ? ' · ' + esc(d.precision) : ''}</option>`).join('');
    ck.value = [...ck.options].some(o => o.value === prev) ? prev : 'auto';
  }
  if (te) {
    const prev = te.value;
    te.innerHTML = jvSwEV('<option value="">自动（推荐编码器）</option>', '<option value="">Auto (recommended)</option>') + tes.map(t =>
      `<option value="${esc(t.filename)}">${esc(t.label || t.filename)}</option>`).join('');
    te.value = [...te.options].some(o => o.value === prev) ? prev : '';
  }
  if (lo) {
    const prev = lo.value;
    lo.innerHTML = jvSwEV('<option value="none">不使用 LoRA</option>', '<option value="none">No LoRA</option>') +
      loras.map(l => `<option value="${esc(l.filename)}" title="${esc(l.desc || loraPurposeJs(l))}">${esc(l.filename)} (${esc(loraPurposeJs(l))})</option>`).join('');
    lo.value = [...lo.options].some(o => o.value === prev) ? prev : 'none';
  }
}

function jvSwSetCfgMode(mode) {
  jvSw.cfgMode = mode === 'manual' ? 'manual' : 'auto';
  const sel = jvSwEl('jvSwCfgModeSel');
  if (sel) sel.value = jvSw.cfgMode;
  jvSwEl('jvSwCfgAuto')?.classList.toggle('jv-sw-hidden', jvSw.cfgMode !== 'auto');
  jvSwEl('jvSwCfgManual')?.classList.toggle('jv-sw-hidden', jvSw.cfgMode !== 'manual');
  jvSwSyncStatus();
}
function jvSwOnManualChange() {
  jvSw.manual.engine = jvSw.curPane === 'avatar' ? 'ref2va' : 'viggle_swap';
  jvSw.manual.ckpt = jvSwEl('jvSwManualCkpt')?.value || 'auto';
  jvSw.manual.te = jvSwEl('jvSwManualTe')?.value || '';
  jvSw.manual.lora = jvSwEl('jvSwManualLora')?.value || 'none';
  jvSwSyncStatus();
}
function jvSwJumpGetModels() {
  const rec = jvSw.rec || JV_SW_CATALOG.int4;
  const ids = [rec.ckptId, rec.teId, ...(rec.platoId ? [rec.platoId] : [])];
  if (typeof openModal === 'function') openModal('modelsModal');
  const go = () => {
    if (typeof modelChecks === 'undefined') return;
    modelChecks.clear();
    ids.forEach(id => modelChecks.add(id));
    if (typeof renderCatalogList === 'function') renderCatalogList();
    if (typeof updateModelCheckCount === 'function') updateModelCheckCount();
    const wrap = jvSwEl('mgrListScroll');
    const row = document.querySelector(`[data-cat-id="${CSS.escape(ids[0])}"]`);
    if (wrap && row) {
      const wt = wrap.getBoundingClientRect().top, rt = row.getBoundingClientRect().top;
      wrap.scrollTop = Math.max(0, wrap.scrollTop + (rt - wt) - 12);
      row.style.transition = 'background .3s';
      row.style.background = 'var(--blue-s)';
      setTimeout(() => { row.style.background = ''; }, 2200);
    }
    if (typeof toast === 'function') toast(jvSwEV(`已自动勾选推荐的 ${ids.length} 个模型（无需额外 LoRA），点左侧「一键下载所选模型」即可`, `Selected ${ids.length} recommended models (no extra LoRA needed); click "Download Selected" on the left`));
  };
  if (mgrScan?.catalog?.length) go();
  else if (typeof loadMgrScan === 'function') loadMgrScan().then(() => { if (typeof renderJumpCaps === 'function') renderJumpCaps(); go(); });
}
function jvSwJumpGetAccelLora() {
  const ids = ['lora_lightx2v_ref2va_4step', 'lora_lightx2v_fl2va_4step', 'lora_pika_ref2va_6step', 'lora_pika_fl2va_6step'];
  if (typeof openModal === 'function') openModal('modelsModal');
  const go = () => {
    if (typeof modelChecks === 'undefined') return;
    modelChecks.clear();
    ids.forEach(id => modelChecks.add(id));
    if (typeof renderCatalogList === 'function') renderCatalogList();
    if (typeof updateModelCheckCount === 'function') updateModelCheckCount();
    if (typeof toast === 'function') toast(jvSwEV('已勾选 4 步 / 6 步加速 LoRA，安装任意一个即可自动提速', 'Selected 4-step / 6-step acceleration LoRAs; install any one to speed up automatically'));
  };
  if (typeof mgrScan !== 'undefined' && mgrScan?.catalog?.length) go();
  else if (typeof loadMgrScan === 'function') loadMgrScan().then(go);
}
function jvSwSwitchToRecommended() {
  jvSwSetCfgMode('auto');
  jvSwDetectHardware();
  if (typeof toast === 'function') toast('已切回推荐模型组合');
}

/* ---- 2. 素材上传与渲染 ---- */
function jvSwPickVideo() {
  if (jvSw.curPane === 'avatar') return jvSwPickAudio();
  const inp = jvSwEl('globalFileInput');
  if (!inp) return;
  filePickTarget = 'jvSwVid'; inp.value = ''; inp.multiple = false; inp.accept = 'video/*'; inp.click();
}
function jvSwPickRefs() {
  const inp = jvSwEl('globalFileInput');
  if (!inp) return;
  filePickTarget = 'jvSwRefs'; inp.value = ''; inp.multiple = true; inp.accept = 'image/*'; inp.click();
}
function jvSwReplaceRef() {
  const inp = jvSwEl('globalFileInput');
  if (!inp) return;
  filePickTarget = 'jvSwReplace'; inp.value = ''; inp.multiple = false; inp.accept = 'image/*'; inp.click();
}
function jvSwOnPicClick() {
  if (!jvSw.refs.length) jvSwPickRefs();
  else jvSwReplaceRef();
}
let _jvSwThumbsTimer = null;
function jvSwThumbsHover(on) {
  clearTimeout(_jvSwThumbsTimer);
  if (on) jvSwEl('jvSwThumbs')?.classList.add('show');
  else _jvSwThumbsTimer = setTimeout(() => jvSwEl('jvSwThumbs')?.classList.remove('show'), 220);
}
// 悬浮「全部图片」面板里点缩略图：复用视频页素材库大窗预览（缩放/拖动/分辨率）
function jvSwOpenRefViewer(i) {
  const r = jvSw.refs?.[i];
  if (!r?.url) return;
  stOpenMediaViewerUrl(r.url, r.name || `<Picture ${i + 1}>`, 'image', r.path);
}
function jvSwApplyVideo(d) {
  jvSw.vid = { path: d.path, url: d.url, name: d.orig_name, meta: d.meta || {} };
  jvSw.trimMode = 'aligned'; jvSw.alignUrl = ''; jvSw.alignInfo = null;
  jvSwEl('jvSwAlignBtn')?.classList.add('jv-sw-hidden');
  jvSw.targetDesc = '';
  jvSw.vidDescForPath = '';
  const v = jvSwEl('jvSwSrcVideo');
  const badge = jvSwEl('jvSwSrcRes');
  if (badge) {
    const init = jvSwResLabel(d.meta?.width, d.meta?.height, true);
    if (init) { badge.textContent = init; badge.classList.remove('jv-sw-hidden'); }
    else badge.classList.add('jv-sw-hidden');
  }
  if (v) {
    v.classList.remove('jv-sw-hidden');
    v.src = d.url; v.muted = true; v.loop = true; v.load(); v.play().catch(() => {});
    jvSwBindResBadge(badge, v, true);
  }
  jvSwInstallVideoSync();
  jvSwEl('jvSwSrcEmpty')?.classList.add('jv-sw-hidden');
  jvSwEl('jvSwSrcActs')?.classList.remove('jv-sw-hidden');
  jvSwRefreshPromptTags?.();
  jvSwAnalyzeTarget(false);
  jvSwSyncStatus();
}
function jvSwReplaceRefItem(d) {
  const item = { path: d.path, url: d.url, name: d.orig_name, w: d.meta?.width || 0, h: d.meta?.height || 0 };
  if (jvSw.refs.length) jvSw.refs[0] = item;
  else jvSw.refs.push(item);
  jvSw.roleDesc = '';
  jvSw.descForPath = '';
  jvSwRenderRefs();
  jvSwAnalyzeRole(false);
  jvSwSyncStatus();
}
function jvSwClearVideo() {
  if (jvSw.curPane === 'avatar') return jvSwClearAudio();
  jvSw.vid = null;
  jvSw.trimMode = 'aligned'; jvSw.alignUrl = ''; jvSw.alignInfo = null;
  jvSwEl('jvSwAlignBtn')?.classList.add('jv-sw-hidden');
  jvSw.targetDesc = '';
  jvSw.vidDescForPath = '';
  const v = jvSwEl('jvSwSrcVideo');
  if (v) { v.pause(); v.removeAttribute('src'); v.classList.add('jv-sw-hidden'); v.load(); }
  jvSwEl('jvSwSrcEmpty')?.classList.remove('jv-sw-hidden');
  jvSwEl('jvSwSrcActs')?.classList.add('jv-sw-hidden');
  jvSwEl('jvSwSrcRes')?.classList.add('jv-sw-hidden');
  jvSwRefreshPromptTags?.();
  jvSwSyncStatus();
}
function jvSwClearOutput() {
  jvSw.outUrl = '';
  jvSw.pvOpen = false;
  jvSw.alignUrl = ''; jvSw.alignInfo = null; jvSw.trimMode = 'aligned';
  jvSwEl('jvSwAlignBtn')?.classList.add('jv-sw-hidden');
  const b = jvSwEl('jvSwOutVideo'), a = jvSwEl('jvSwSrcVideo');
  if (b) { b.pause(); b.removeAttribute('src'); b.classList.add('jv-sw-hidden'); b.load(); }
  jvSwEl('jvSwOutRes')?.classList.add('jv-sw-hidden');
  if (a) a.loop = true; // 无成品时原片独立循环播放
  jvSwEl('jvSwOutEmpty')?.classList.remove('jv-sw-hidden');
  jvSwEl('jvSwOutActs')?.classList.add('jv-sw-hidden');
  jvSwEl('jvSwPvWrap')?.classList.add('jv-sw-hidden');
  jvSwEl('jvSwPvHint')?.classList.remove('jv-sw-hidden');
  jvSwSyncPinUI();
}
function jvSwAddRefs(items) {
  const room = Math.max(0, 9 - jvSw.refs.length);
  const take = items.slice(0, room); // 超出上限直接丢弃，不上传不缓存
  take.forEach(d => jvSw.refs.push({ path: d.path, url: d.url, name: d.orig_name, w: d.meta?.width || 0, h: d.meta?.height || 0 }));
  if (jvSw.refs[0] && jvSw.descForPath !== jvSw.refs[0].path) { jvSw.roleDesc = ''; jvSw.descForPath = ''; jvSwAnalyzeRole(false); }
  jvSwRenderRefs();
  jvSwSyncStatus();
}
function jvSwRemoveRef(i) {
  const firstChanged = i === 0;
  jvSw.refs.splice(i, 1);
  if (firstChanged) { jvSw.roleDesc = ''; jvSw.descForPath = ''; jvSwAnalyzeRole(false); }
  jvSwRenderRefs();
  jvSwSyncStatus();
}
function jvSwRenderRefs() {
  const stack = jvSwEl('jvSwPicStack'), thumbs = jvSwEl('jvSwThumbs');
  if (!stack || !thumbs) return;
  const svg = '<svg viewBox="0 0 36 36"><rect x="3" y="3" width="30" height="30" rx="5"/><circle cx="12" cy="13" r="3"/><path d="M5 28l9-10 6 6 5-5 6 9"/></svg>';
  // 牌堆自上而下：顶层 c3=<Picture 1>，中层 c2=<Picture 2>，底层 c1=<Picture 3>
  const layerToRef = { 1: 2, 2: 1 };
  [1, 2].forEach(n => {
    const c = stack.querySelector('.c' + n);
    if (c) {
      const r = jvSw.refs[layerToRef[n]];
      c.innerHTML = r ? `<img src="${esc(r.url)}" alt="" />` : svg;
    }
  });
  jvSw.refs.forEach(r => jvSwEnsureRefSize(r, jvSwRenderRefs));
  const top = jvSwEl('jvSwPicTop');
  if (top) {
    const r = jvSw.refs[0];
    const res = r ? jvSwResLabel(r.w, r.h, false) : '';
    top.innerHTML = (r ? `<img src="${esc(r.url)}" alt="" />` : svg)
      + `<span class="jv-sw-pic-lbl">&lt;Picture 1&gt;${res ? `<em class="jv-sw-pic-res">${esc(res)}</em>` : ''}</span>`;
  }
  let html = jvSw.refs.map((r, i) => {
    const res = jvSwResLabel(r.w, r.h, false);
    return `<div class="jv-sw-thumb" onclick="event.stopPropagation();jvSwOpenRefViewer(${i})" title="点击看大图">`
      + `<img src="${esc(r.url)}" alt="${esc(r.name || '')}" />`
      + `<span class="jv-sw-thumb-lbl">&lt;Picture ${i + 1}&gt;${res ? `<em class="jv-sw-thumb-res">${esc(res)}</em>` : ''}</span>`
      + `<button type="button" class="jv-sw-thumb-x" onclick="event.stopPropagation();jvSwRemoveRef(${i})" title="移除">×</button></div>`;
  }).join('');
  if (jvSw.refs.length < 9) html += `<div class="jv-sw-thumb add" onclick="jvSwPickRefs()" title="点击添加更多参考图（最多 9 张）">+</div>`;
  thumbs.innerHTML = html;
  jvSwRefreshPromptTags();
  jvSwSyncStatus();
}

/* ---- 3. 气泡面板与各项设置 ---- */
function jvSwPopArrow(pop) {
  const btn = pop.closest('.jv-sw-tool-wrap')?.querySelector(':scope > .jv-sw-tool');
  if (!btn) return;
  const pr = pop.getBoundingClientRect();
  const br = btn.getBoundingClientRect();
  if (!pr.width) return;
  // 箭头 ::after 宽 12px，旋转 45° 后中心仍在 left+6，令其水平对准触发按钮中心
  const raw = br.left + br.width / 2 - pr.left - 6;
  const left = Math.max(14, Math.min(raw, pr.width - 26));
  pop.style.setProperty('--pop-arrow', left.toFixed(1) + 'px');
}
function jvSwPop(id) {
  const target = jvSwEl(id);
  document.querySelectorAll('.jv-sw-pop').forEach(p => { if (p !== target) p.classList.add('jv-sw-hidden'); });
  if (!target) return;
  const wasHidden = target.classList.contains('jv-sw-hidden');
  target.classList.toggle('jv-sw-hidden', !wasHidden);
  if (wasHidden) {
    // 面板优先向下展开，避免被顶部 UI / 窗口边界遮挡；仅当下方几乎无空间时才向上展开。
    const btn = target.closest('.jv-sw-tool-wrap')?.querySelector(':scope > .jv-sw-tool');
    const br = btn?.getBoundingClientRect();
    const down = !br || (window.innerHeight - br.bottom >= 160) || ((br.top + br.height / 2) <= window.innerHeight / 2 && (window.innerHeight - br.bottom >= br.top));
    target.classList.toggle('jv-sw-pop-down', down);
    jvSwPopArrow(target);
  }
}
window.addEventListener('resize', () => {
  document.querySelectorAll('.jv-sw-pop:not(.jv-sw-hidden)').forEach(jvSwPopArrow);
});
document.addEventListener('click', ev => {
  if (!ev.target.closest('.jv-sw-tool-wrap')) document.querySelectorAll('.jv-sw-pop').forEach(p => p.classList.add('jv-sw-hidden'));
});
function jvSwSetAssetType(t) {
  const prev = jvSw.assetType;
  jvSw.assetType = ['portrait', 'turnaround'].includes(t) ? t : 'portrait';
  document.querySelectorAll('#jvSwPopAssetType .jv-sw-opt[data-val]').forEach(o => o.classList.toggle('active', o.dataset.val === jvSw.assetType));
  // 素材类型只区分人像 / 多视图；钉帧是独立通道，不在此并列。
  // 用户还没改过默认词时随类型联动刷新，已手写的提示词原样保留。
  if (prev !== jvSw.assetType) {
    const cur = jvSwSyncPromptMirror().trim();
    const norm = s => String(s || '').replace(/[\s，。,.：:；;！!？?、()（）"'\-]/g, '').toLowerCase();
    if (!cur || norm(cur) === norm(jvSwDefaultPromptFor(jvSw.curPane, prev))) {
      jvSwSetPromptText(jvSwDefaultPromptFor(jvSw.curPane));
    }
  }
  jvSwSyncToolLabels();
  jvSwSyncStatus();
  jvSwPop('jvSwPopAssetType');
}
/* 首帧钉帧由右侧「首帧画面」上传行为唯一驱动：上传即开、不上传即关，不另设开关。 */
function jvSwSyncPinUI() {
  jvSw.pinFrame = !!jvSw.pinImage;
  const img = jvSwEl('jvSwPinImg');
  const empty = jvSwEl('jvSwOutEmpty');
  const acts = jvSwEl('jvSwPinActs');
  const pv = jvSwEl('jvSwPvWrap');
  const outVid = jvSwEl('jvSwOutVideo');
  const pvHidden = pv?.classList.contains('jv-sw-hidden');
  const vidHidden = outVid?.classList.contains('jv-sw-hidden');
  const showPin = !!jvSw.pinImage && !jvSw.running && !jvSw.outUrl && pvHidden && vidHidden;
  if (img) { img.classList.toggle('jv-sw-hidden', !showPin); if (showPin && jvSw.pinImage?.url) img.src = jvSw.pinImage.url; }
  if (empty) empty.classList.toggle('jv-sw-hidden', !!jvSw.pinImage || !!jvSw.outUrl || !pvHidden || !vidHidden);
  if (acts) acts.classList.toggle('jv-sw-hidden', !showPin);
}
function jvSwPickPin() {
  const inp = jvSwEl('globalFileInput');
  if (!inp) return;
  filePickTarget = 'jvSwPin'; inp.value = ''; inp.multiple = false; inp.accept = 'image/*'; inp.click();
}
function jvSwApplyPin(d) {
  jvSw.pinImage = { path: d.path, url: d.url, name: d.orig_name || d.filename || 'pin.png', w: d.meta?.width || 0, h: d.meta?.height || 0 };
  jvSwSyncPinUI();
  jvSwSyncToolLabels();
  jvSwSyncStatus();
}
function jvSwClearPin() {
  jvSw.pinImage = null;
  jvSwSyncPinUI();
  jvSwSyncToolLabels();
  jvSwSyncStatus();
}
function jvSwPickAudio() {
  const inp = jvSwEl('globalFileInput');
  if (!inp) return;
  filePickTarget = 'jvSwAudio'; inp.value = ''; inp.multiple = false; inp.accept = 'audio/*'; inp.click();
}
function jvSwApplyAudio(d) {
  jvSw.audio = { path: d.path, url: d.url, name: d.orig_name || d.filename || 'audio', meta: d.meta || {} };
  const v = jvSwEl('jvSwSrcVideo');
  if (v) { v.classList.add('jv-sw-hidden'); v.pause?.(); v.removeAttribute('src'); }
  const a = jvSwEl('jvSwSrcAudio');
  if (a) { a.src = d.url; a.classList.remove('jv-sw-hidden'); }
  jvSwEl('jvSwSrcEmpty')?.classList.add('jv-sw-hidden');
  jvSwEl('jvSwSrcActs')?.classList.remove('jv-sw-hidden');
  jvSwRefreshPromptTags();
  jvSwSyncStatus();
}
function jvSwClearAudio() {
  jvSw.audio = null;
  const a = jvSwEl('jvSwSrcAudio');
  if (a) { a.pause?.(); a.removeAttribute('src'); a.classList.add('jv-sw-hidden'); }
  jvSwEl('jvSwSrcEmpty')?.classList.remove('jv-sw-hidden');
  jvSwEl('jvSwSrcActs')?.classList.add('jv-sw-hidden');
  jvSwRefreshPromptTags();
  jvSwSyncStatus();
}
function jvSwSetDur(d) {
  const next = d === 'full' ? 'full' : 'preview_5s';
  const changed = jvSw.dur !== next;
  jvSw.dur = next;
  document.querySelectorAll('#jvSwPopDur .jv-sw-opt').forEach(o => o.classList.toggle('active', o.dataset.val === jvSw.dur));
  // 切换生成时长时，原片预览恢复完整原片时长，不再沿用上一次成品裁出的 5 秒对齐副本循环播放。
  if (changed) jvSwRestoreFullSourcePreview();
  jvSwSyncToolLabels();
  jvSwSyncStatus();
  jvSwPop('jvSwPopDur');
}
function jvSwRestoreFullSourcePreview() {
  const a = jvSwEl('jvSwSrcVideo');
  const src = jvSw.vid?.url || '';
  jvSw.alignEpoch = (jvSw.alignEpoch || 0) + 1; // 作废在途的对齐副本裁切回调
  jvSw.alignUrl = ''; jvSw.alignInfo = null; jvSw.trimMode = 'full';
  jvSwSyncAlignBtn();
  if (!a || !src) return;
  a.loop = true; // 独立预览时循环完整原片；与成品成对播放时由 jvSwSyncPlay 统一接管
  a.addEventListener('loadedmetadata', () => jvSwSyncPlay(true), { once: true });
  a.src = src; a.load();
  jvSwSyncPlay(true);
}
function jvSwSyncAutoSeg() {
  const on = !!jvSwEl('jvSwAutoSeg')?.checked;
  const win = jvSwEl('jvSwWinMode');
  if (win) {
    if (!on) win.value = 'off';
    else if (win.value === 'off') win.value = 'auto';
    win.disabled = !on;
  }
  const en = window.I18n?.language === 'en';
  const lbl = jvSwEl('jvSwAutoSegLbl');
  if (lbl) lbl.textContent = en ? 'Auto segmentation' : '自动分段';
  const hint = jvSwEl('jvSwAutoSegHint');
  if (hint) hint.textContent = en
    ? 'Long full videos are split using the same auto-segmentation rules as video generation; turn off for a single uncut pass.'
    : '完整视频太长时，按视频生成的自动分段规则拆分；关闭则整段一次直出';
}
function jvSwSyncToolLabels() {
  const en = window.I18n?.language === 'en';
  const set = (id, s) => { const e = jvSwEl(id); if (e) e.textContent = s; };
  const ae = { portrait: '👤', turnaround: '🎭' }[jvSw.assetType] || '👤';
  const al = { portrait: ['人像', 'Character'], turnaround: ['多视图', 'Multi-view'] }[jvSw.assetType] || ['人像', 'Character'];
  const ap = en ? 'Asset type: ' : '素材类型：';
  set('jvSwAssetBtn', ae + ' ' + ap + (en ? al[1] : al[0]));
  set('jvSwNegBtn', en ? '📝 Negative' : '📝 负向提示词');
  const isAvatarPane = jvSw.curPane === 'avatar';
  set('jvSwDurBtn', jvSw.dur === 'full'
    ? (isAvatarPane ? (en ? '🎬 Full audio' : '🎬 完整音频') : (en ? '⌛️ Full' : '⌛️ 完整视频'))
    : (en ? '⌛️ 5s Test' : '⌛️ 测试 5s'));
  set('jvSwDurFullOpt', isAvatarPane
    ? (en ? '🎬 Full audio (follows audio length)' : '🎬 完整音频（跟随音频时长）')
    : (en ? '🎬 Full video (follows source length)' : '🎬 完整视频（跟随原片时长）'));
  const aspZh = jvSw.aspect === 'auto' ? '原比例' : (jvSw.aspect === 'custom' ? `${jvSw.custW}×${jvSw.custH}` : jvSw.aspect);
  const aspEn = jvSw.aspect === 'auto' ? 'Original' : (jvSw.aspect === 'custom' ? `${jvSw.custW}×${jvSw.custH}` : jvSw.aspect);
  const resLabel = jvSw.res === 'auto' ? I18n.t('cfg.sw.auto') : jvSw.res;
  set('jvSwCanvasBtn', jvSw.aspect === 'custom'
    ? (en ? `🎬 ${aspEn}` : `🎬 画面设置：${aspZh}`)
    : (en ? `🎬 ${aspEn} · ${resLabel}` : `🎬 画面设置：${aspZh} · ${resLabel}`));
  const autoResBtn = document.querySelector('#jvSwResGrid .jv-sw-res[data-val="auto"]');
  if (autoResBtn) autoResBtn.textContent = I18n.t('cfg.sw.auto');
  set('jvSwResTitle', en ? 'Resolution' : '清晰度');
  set('jvSwCustTitle', en ? 'Manual Width x Height' : '手动宽高');
  set('jvSwSampBtn', en ? '⚙️ Sampling' : '⚙️采样设置');
  set('jvSwAutoPromptBtn', en ? '✨ Auto Prompt' : '✨ 自动完善提示词');
  set('jvSwPreviewPromptBtn', en ? '📄 Preview' : '📄预览提示词');
  set('jvSwApiBtn', en ? '🤖 AI Rewrite' : '🤖 AI 改写');
  jvSwSyncAutoSeg();
  const rb = jvSwPaneEl('jvSwRetryRewriteBtn');
  if (rb) {
    rb.textContent = jvSw._retrying
      ? (en ? '⏳ Rewriting…' : '⏳ 重新改写中...')
      : (en ? '🔄 Retry' : '🔄 重新改写');
    rb.disabled = !!jvSw._retrying || !(jvSw.apiEnabled && jvSw.autoPrompt && (jvSw.refs || []).length);
    rb.setAttribute('data-tip', en ? 'Retry AI appearance detection and prompt rewrite' : '重试 AI 外观识别与整体改写');
  }
  const pt = jvSwEl('jvSwProgTime');
  if (pt) pt.setAttribute('data-tip', en ? 'Elapsed time' : '已用时');
}
function jvSwSourceDims() {
  // 人物替换与动作迁移都以原片视频画布为准：默认「原比例 + 自动」按视频的比例和分辨率计算，
  // 不按参考图裁切视频，避免动作被裁掉与大画布导致的文本编码/采样过慢。
  // 数字人没有原片视频，画布跟随数字人参考图的比例与分辨率。
  if (jvSw.curPane === 'avatar') {
    const r = jvSw.refs?.[0];
    const rw = Number(r?.w) || 0, rh = Number(r?.h) || 0;
    if (rw > 0 && rh > 0) return [rw, rh];
  }
  return [Number(jvSw.vid?.meta?.width) || 0, Number(jvSw.vid?.meta?.height) || 0];
}
function jvSwRatioShort() {
  const m = /^(\d+):(\d+)$/.exec(jvSw.aspect || '');
  if (m) return [Number(m[1]), Number(m[2])];
  const [sw, sh] = jvSwSourceDims();
  if (sw > 0 && sh > 0) {
    const g = (a, b) => b ? g(b, a % b) : a;
    const d = g(sw, sh) || 1;
    return [sw / d, sh / d];
  }
  return [9, 16];
}
function jvSwEffSizeLabel() {
  if (jvSw.aspect === 'custom') return `${jvSwAlign32(jvSw.custW)}×${jvSwAlign32(jvSw.custH)}`;
  const sz = jvSwCalcSizeFromRes();
  return sz ? sz.replace('x', '×') : I18n.t('cfg.sw.auto');
}
function jvSwAlign32(n) { return Math.max(256, Math.ceil(n / 32) * 32); }
// 按「原画 MP + 目标比例」计算 32 像素对齐的分辨率：尽量保持原画总像素量，不简单复制原尺寸。
function jvSwCalcSizeFromMp(ratio, mp) {
  const targetPx = Number(mp) * 1e6;
  if (!(targetPx > 0) || !(ratio > 0)) return '';
  const baseW = Math.sqrt(targetPx * ratio);
  const cw = Math.max(256, Math.round(baseW / 32) * 32);
  let best = null;
  for (let d = -2; d <= 2; d++) {
    const w = Math.max(256, cw + d * 32);
    const h = Math.max(256, Math.round(w / ratio / 32) * 32);
    const mpErr = Math.abs(w * h - targetPx) / targetPx;
    const aspErr = Math.abs((w / h) - ratio) / ratio;
    const score = mpErr + aspErr * 0.5;
    if (!best || score < best.score) best = { w, h, score };
  }
  return best ? `${best.w}x${best.h}` : '';
}
function jvSwCalcSizeFromRes() {
  const a = jvSwRatioShort(), [sw, sh] = jvSwSourceDims();
  const ratio = a[0] / a[1];
  const short = JV_SW_RES_SHORT[jvSw.res];
  if (short) {
    let w, h;
    if (a[0] === a[1]) { w = h = short; }
    else if (a[0] < a[1]) { w = short; h = Math.round(short * a[1] / a[0]); }
    else { h = short; w = Math.round(short * a[0] / a[1]); }
    return `${jvSwAlign32(w)}x${jvSwAlign32(h)}`;
  }
  return jvSwCalcSizeFromMp(ratio, (sw * sh) / 1e6);
}
function jvSwTargetSize() {
  if (jvSw.aspect === 'custom') return `${jvSwAlign32(jvSw.custW)}x${jvSwAlign32(jvSw.custH)}`;
  return jvSwCalcSizeFromRes();
}
function jvSwSetAspect(a) {
  jvSw.aspect = a;
  document.querySelectorAll('#jvSwRatioGrid .jv-sw-ratio').forEach(b => b.classList.toggle('active', b.dataset.val === a));
  const isCust = a === 'custom';
  jvSwEl('jvSwResTitle')?.classList.toggle('jv-sw-hidden', isCust);
  jvSwEl('jvSwResGrid')?.classList.toggle('jv-sw-hidden', isCust);
  jvSwEl('jvSwCustTitle')?.classList.toggle('jv-sw-hidden', !isCust);
  jvSwEl('jvSwCustRow')?.classList.toggle('jv-sw-hidden', !isCust);
  if (a === 'custom') {
    const [sw, sh] = jvSwSourceDims();
    const sz = jvSwCalcSizeFromRes() || (sw && sh ? `${sw}x${sh}` : '736x1312');
    const [w, h] = sz.split('x').map(Number);
    jvSw.custW = w || 736; jvSw.custH = h || 1312;
    jvSwSyncCustInputs();
  }
  jvSwSyncCanvasLabel();
}
function jvSwSetRes(r) {
  jvSw.res = r;
  document.querySelectorAll('#jvSwResGrid .jv-sw-res').forEach(b => b.classList.toggle('active', b.dataset.val === r));
  if (jvSw.aspect === 'custom') {
    const sz = jvSwCalcSizeFromRes();
    if (sz) { const [w, h] = sz.split('x').map(Number); jvSw.custW = w; jvSw.custH = h; jvSwSyncCustInputs(); }
  }
  jvSwSyncCanvasLabel();
}
function jvSwSyncCustInputs() {
  const wEl = jvSwEl('jvSwCustW'), hEl = jvSwEl('jvSwCustH'), mpEl = jvSwEl('jvSwCustMp');
  if (wEl) wEl.value = jvSw.custW;
  if (hEl) hEl.value = jvSw.custH;
  if (mpEl) mpEl.textContent = (jvSw.custW * jvSw.custH / 1e6).toFixed(2) + 'MP';
}
function jvSwCustEdit(which) {
  const w = Number(jvSwEl('jvSwCustW')?.value) || 0, h = Number(jvSwEl('jvSwCustH')?.value) || 0;
  if (which === 'mp') {
    const mp = Number(jvSwEl('jvSwCustMp')?.value) || 1;
    const ratio = jvSw.custH / Math.max(1, jvSw.custW);
    jvSw.custW = jvSwAlign32(Math.sqrt(mp * 1e6 / ratio));
    jvSw.custH = jvSwAlign32(jvSw.custW * ratio);
    jvSwSyncCustInputs();
    return;
  }
  jvSw.custW = Math.max(64, w); jvSw.custH = Math.max(64, h);
  const mpEl = jvSwEl('jvSwCustMp');
  if (mpEl) mpEl.textContent = (jvSw.custW * jvSw.custH / 1e6).toFixed(2) + 'MP';
}
function jvSwCustSwap() {
  const t = jvSw.custW; jvSw.custW = jvSw.custH; jvSw.custH = t;
  jvSwSyncCustInputs();
}
function jvSwSyncCanvasLabel() {
  jvSwSyncStatus();
}
function jvSwSyncSampLabel() {
  jvSwSyncToolLabels();
}
function jvSwToggleAutoPrompt() {
  jvSw.autoPrompt = !jvSw.autoPrompt;
  jvSwEl('jvSwAutoPromptBtn')?.classList.toggle('active-pill', jvSw.autoPrompt);
  if (jvSw.autoPrompt) { jvSwAnalyzeRole(true); jvSwAnalyzeTarget(true); }
  else { jvSwAbortRewrite(true); }
  jvSwSyncStatus();
}

/* 外观识别 API 设置（与提示词强化共用同一份后端配置） */
let _jvSwProviders = [];
function jvSwApiFillModels(providerId, prefer) {
  const p = _jvSwProviders.find(x => x.id === providerId);
  const models = Array.isArray(p?.visionModels) ? p.visionModels.filter(Boolean) : [];
  const sel = jvSwEl('jvSwApiModel');
  if (!sel) return;
  const preferInList = prefer && models.includes(prefer);
  const list = (prefer && !preferInList && prefer !== '__custom__' && models.length) ? [prefer, ...models] : models;
  const custom = jvSwEl('jvSwApiModelCustom');
  sel.innerHTML = list.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('')
    + (list.length ? '<option value="__custom__">自定义…</option>' : '<option value="__custom__">自定义模型名</option>');
  if (preferInList) sel.value = prefer;
  else if (prefer === '__custom__') sel.value = '__custom__';
  else if (models.length) sel.value = models.find(m => /flash/i.test(m)) || models[0];
  if (custom) {
    custom.classList.toggle('jv-sw-hidden', sel.value !== '__custom__');
    if (sel.value === '__custom__') custom.value = prefer && prefer !== '__custom__' ? prefer : '';
  }
}
function jvSwApiProviderChange() {
  const pid = jvSwEl('jvSwApiProvider')?.value || '';
  const p = _jvSwProviders.find(x => x.id === pid);
  if (p?.baseUrl) { const b = jvSwEl('jvSwApiBase'); if (b) b.value = p.baseUrl; }
  jvSwApiFillModels(pid, '');
}
function jvSwApiModelChange() {
  jvSwEl('jvSwApiModelCustom')?.classList.toggle('jv-sw-hidden', jvSwEl('jvSwApiModel')?.value !== '__custom__');
}
const JV_SW_API_ENABLE_KEY = 'jvSwVisionApiEnabled';
function jvSwApiForm() {
  const provider = jvSwEl('jvSwApiProvider')?.value || '';
  const ms = jvSwEl('jvSwApiModel')?.value || '';
  const model = ms === '__custom__' ? (jvSwEl('jvSwApiModelCustom')?.value || '').trim() : ms;
  return {
    provider, model,
    base: (jvSwEl('jvSwApiBase')?.value || '').trim(),
    key: (jvSwEl('jvSwApiKey')?.value || '').trim()
  };
}
function jvSwApiPaintEnabled() {
  const cb = jvSwEl('jvSwApiEnable'), st = jvSwEl('jvSwApiState'), btn = jvSwEl('jvSwApiBtn');
  if (cb) cb.checked = !!jvSw.apiEnabled;
  if (btn) {
    btn.classList.toggle('active-pill', !!jvSw.apiEnabled);
    btn.setAttribute('data-tip', jvSw.apiEnabled ? jvSwEV('外观识别 API 已开启', 'Appearance Recognition API on') : jvSwEV('外观识别 API 未开启', 'Appearance Recognition API off'));
  }
  if (st) {
    st.textContent = jvSw.apiEnabled ? jvSwEV('已启用 · 自动识别外观', 'On · Auto appearance detection') : jvSwEV('已关闭 · 使用默认提示词', 'Off · Default prompt');
    st.style.color = jvSw.apiEnabled ? '#12805c' : 'var(--ink-3)';
  }
}
function jvSwApiClearDescs() {
  jvSw.roleDesc = ''; jvSw.roleDescs = {}; jvSw.bgDesc = ''; jvSw.bgDescs = {}; jvSw.targetDesc = '';
  jvSw.descForPath = ''; jvSw.vidDescForPath = '';
  jvSw._rolePath = ''; jvSw._targetPath = '';
}
function jvSwApiSyncEnabled() {
  const cfg = appStatus?.config || {};
  const base = (cfg.llm_api_base || '').trim();
  const key = (cfg.llm_api_key || '').trim();
  const model = (cfg.llm_model || '').trim();
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i.test(base);
  const ready = !!base && !!model && (!!key || isLocal);
  let saved = false;
  try { saved = localStorage.getItem(JV_SW_API_ENABLE_KEY) === '1'; } catch (e) {}
  if (!ready && saved) { try { localStorage.removeItem(JV_SW_API_ENABLE_KEY); } catch (e) {} }
  jvSw.apiEnabled = ready && saved;
  if (!jvSw.apiEnabled) {
    jvSwApiClearDescs();
    if (jvSw._rewritePipeline || jvSw._retrying) jvSwAbortRewrite(true);
  }
  jvSwApiPaintEnabled();
  return jvSw.apiEnabled;
}
/* 立即放弃进行中的 AI 识别/改写：中止在途请求、清掉改写态并恢复默认提示词。
   关闭 AI 改写或关闭自动完善时调用，避免长耗时请求把预览与开始生成一直卡在「AI 正在改写」。 */
function jvSwAbortRewrite(restoreDefault) {
  jvSw._rewriteSeq = (jvSw._rewriteSeq || 0) + 1;
  try { jvSw._rewriteAbort?.abort(); } catch (e) {}
  jvSw._rewriteAbort = null;
  jvSw._rewritePipeline = null;
  jvSw._retrying = false;
  jvSw._rolePromise = null; jvSw._targetPromise = null;
  jvSw._rolePath = ''; jvSw._roleForce = false; jvSw._targetPath = '';
  Object.values(jvSw.paneState || {}).forEach(st => {
    if (!st) return;
    st.apiEnabled = !!jvSw.apiEnabled;
    st._retrying = false;
    if (restoreDefault) st.useAiRewrite = false;
  });
  if (restoreDefault) {
    jvSw.useAiRewrite = false;
    if (jvSw.paneState?.[jvSw.curPane]) jvSw.paneState[jvSw.curPane].useAiRewrite = false;
    jvSwAiRewrite = ''; jvSwAiRewriteKey = '';
    jvSwSetPromptStatus('ok', jvSwEV('AI 改写已关闭 · 已恢复默认提示词', 'AI Rewrite off · default prompt restored'));
    const modal = jvSwPaneEl('jvSwPromptModal');
    if (modal && !modal.classList.contains('jv-sw-hidden')) {
      jvSwRenderPromptPreview();
      const st = jvSw.paneState?.[jvSw.curPane];
      if (st) st.promptPreviewText = jvSwPaneEl('jvSwPromptPreview')?.textContent || '';
    }
  }
  jvSwSyncToolLabels();
  jvSwSyncStatus();
}
function jvSwApiToggle() {
  const cb = jvSwEl('jvSwApiEnable');
  const want = !!cb?.checked;
  if (want) {
    const cfg = appStatus?.config || {};
    const base = (cfg.llm_api_base || '').trim();
    const key = (cfg.llm_api_key || '').trim();
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i.test(base);
    if (!base || !key && !isLocal || !(cfg.llm_model || '').trim()) {
      jvSw.apiEnabled = false;
      jvSwApiPaintEnabled();
      return toast(jvSwEV('请先填写并测试连通性，成功后再启用外观识别', 'Fill in the API details and pass the connection test first'));
    }
    jvSw.apiEnabled = true;
    try { localStorage.setItem(JV_SW_API_ENABLE_KEY, '1'); } catch (e) {}
    Object.values(jvSw.paneState || {}).forEach(st => { if (st) st.apiEnabled = true; });
    jvSwApiPaintEnabled();
    // 开启 AI 改写后立即执行一次完整改写（识别 + 整体改写），结果用屏幕中央卡片告知成败
    jvSwRunRewritePipeline({ force: true });
  } else {
    jvSw.apiEnabled = false;
    try { localStorage.setItem(JV_SW_API_ENABLE_KEY, '0'); } catch (e) {}
    jvSwApiClearDescs();
    jvSwAbortRewrite(true);
    jvSwApiPaintEnabled();
    toast(jvSwEV('AI 改写已关闭 · 已放弃改写并恢复默认提示词', 'AI Rewrite off · rewrite cancelled, default prompt restored'));
  }
}
function jvSwApiTestStatus(msg, cls) {
  const el = jvSwEl('jvSwApiTestStatus');
  if (!el) return;
  el.textContent = msg;
  el.className = 'jv-sw-api-status' + (cls ? ' ' + cls : '');
}
/* AI 改写统一流水线（人物替换 / 动作迁移 / 数字人共用一套逻辑，改写系统提示词由后端按玩法各自区分）：
   识别参考图外观 + 原片人物 + 整体改写提示词；进行中由 jvSw._rewritePipeline 记录，
   「开始生成」据此判断：改写中→卡片提示等待；已改写且提示词未变→缓存命中立即开始。 */
async function jvSwRunRewritePipeline(opts) {
  opts = opts || {};
  if (!jvSw.apiEnabled || !jvSw.autoPrompt) return;
  if (jvSw._rewritePipeline) return jvSw._rewritePipeline;
  const seq = jvSw._rewriteSeq;
  try { jvSw._rewriteAbort?.abort(); } catch (e) {}
  const ac = new AbortController();
  jvSw._rewriteAbort = ac;
  const stale = () => seq !== jvSw._rewriteSeq || ac.signal.aborted || !jvSw.apiEnabled || !jvSw.autoPrompt;
  const run = (async () => {
    jvCenterNote(jvSwEV('正在 AI 改写提示词…', 'AI rewriting the prompt…'), 2600);
    try {
      jvSw._retrying = true; jvSwSyncToolLabels();
      try {
        await jvSwAnalyzeRole(!!opts.force);
        if (stale()) return;
        await jvSwAnalyzeTarget(!!opts.force);
        if (stale()) return;
        await jvSwRewritePrompt(true);
        if (stale()) return;
      } finally {
        if (!stale() && seq === jvSw._rewriteSeq) { jvSw._retrying = false; jvSwSyncToolLabels(); }
      }
      if (stale()) return;
      const ok = !!(jvSw.useAiRewrite && jvSwAiRewrite && jvSwAiRewriteKey === jvSwAiRewriteCacheKey());
      jvCenterNote(ok
        ? jvSwEV('✨ AI 改写成功 · 现在可以直接开始生成', '✨ AI rewrite done · ready to generate')
        : jvSwEV('⚠️ AI 改写未成功 · 将沿用本地六段式提示词', '⚠️ AI rewrite failed · the local six-section prompt will be used'), 3200);
    } finally {
      if (jvSw._rewritePipeline === run) jvSw._rewritePipeline = null;
      if (jvSw._rewriteAbort === ac) jvSw._rewriteAbort = null;
      jvSwSyncToolLabels();
      // 预览提示词窗口若开着，改写结束/取消后自动把等待占位刷新为真实内容
      const modal = jvSwPaneEl('jvSwPromptModal');
      if (modal && !modal.classList.contains('jv-sw-hidden')) jvSwPreviewPrompt();
    }
  })();
  jvSw._rewritePipeline = run;
  return run;
}
async function jvSwApiTest() {
  const f = jvSwApiForm();
  if (!f.base) { jvSwApiTestStatus(jvSwEV('❌ 请填写 Base URL', '❌ Enter a Base URL'), 'err'); return false; }
  if (!f.model) { jvSwApiTestStatus(jvSwEV('❌ 请选择识别模型（需支持看图）', '❌ Select a vision model'), 'err'); return false; }
  const btn = jvSwEl('jvSwApiTestBtn');
  const orig = btn?.textContent || jvSwEV('测试连通性', 'Test Connection');
  if (btn) { btn.disabled = true; btn.textContent = jvSwEV('测试中…', 'Testing…'); }
  jvSwApiTestStatus(jvSwEV('正在测试接口连通性…', 'Testing API connection…'), '');
  try {
    const res = await apiJson('/api/llm/test', {
      method: 'POST',
      body: JSON.stringify({ llm_api_base: f.base, llm_api_key: f.key, llm_model: f.model })
    });
    jvSwApiTestStatus(jvSwEV(`✅ 连接正常 · ${res?.model || f.model}`, `✅ Connected · ${res?.model || f.model}`) + (res?.latency_ms ? ` (${res.latency_ms}ms)` : ''), 'ok');
    return true;
  } catch (e) {
    jvSwApiTestStatus('❌ ' + (e?.message || e), 'err');
    return false;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
}
function jvSwOpenApiPop() {
  jvSwPop('jvSwPopApi');
  jvSwApiSyncEnabled();
  jvSwApiTestStatus(jvSwEV('关闭时不调用任何识别接口；测试通过后才可启用外观识别。', 'Off: no API calls. Test connection first.'), '');
  const cfg = appStatus?.config || {};
  const set = (id, v) => { const e = jvSwEl(id); if (e) e.value = v || ''; };
  set('jvSwApiBase', cfg.llm_api_base || '');
  set('jvSwApiKey', cfg.llm_api_key || '');
  set('jvSwApiModelCustom', cfg.llm_model || '');
  apiJson('/api/llm/providers').then(res => {
    _jvSwProviders = res?.providers || [];
    const sel = jvSwEl('jvSwApiProvider');
    if (!sel) return;
    sel.innerHTML = _jvSwProviders.map(p => `<option value="${esc(p.id)}">${esc(p.name || p.id)}</option>`).join('');
    const curPid = cfg.llm_provider_default || cfg.llm_provider || '';
    const isLocalBase = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i.test(cfg.llm_api_base || '');
    const curHasVision = ((_jvSwProviders.find(p => p.id === curPid) || {}).visionModels || []).length > 0;
    let pid = curPid;
    if (!curHasVision && !isLocalBase) {
      const pv = _jvSwProviders.find(p => (p.visionModels || []).some(m => /flash/i.test(m)))
        || _jvSwProviders.find(p => (p.visionModels || []).length);
      if (pv) pid = pv.id;
    }
    if (_jvSwProviders.some(p => p.id === pid)) sel.value = pid;
    const p = _jvSwProviders.find(x => x.id === sel.value);
    if (p?.baseUrl && (!cfg.llm_api_base || (!curHasVision && !isLocalBase))) set('jvSwApiBase', p.baseUrl);
    jvSwApiFillModels(sel.value, (curHasVision || isLocalBase) ? (cfg.llm_model || '') : '');
  }).catch(() => { /* 预设拉取失败时仍可手填 */ });
}
async function jvSwApiSave() {
  const f = jvSwApiForm();
  if (!f.base) return toast(jvSwEV('请填写 Base URL', 'Enter a Base URL'));
  if (!f.model) return toast(jvSwEV('请选择识别模型（需支持看图）', 'Select a vision model'));
  const body = { llm_api_base: f.base, llm_model: f.model };
  if (f.provider) body.llm_provider = f.provider;
  if (f.key) body.llm_api_key = f.key;
  try {
    await apiJson('/api/settings', { method: 'POST', body: JSON.stringify(body) });
    await loadStatus();
    const ok = await jvSwApiTest();
    if (!ok) {
      jvSw.apiEnabled = false;
      try { localStorage.setItem(JV_SW_API_ENABLE_KEY, '0'); } catch (e) {}
      jvSwApiClearDescs();
      jvSwAbortRewrite(true);
      jvSwApiPaintEnabled();
      return toast(jvSwEV('API 已保存，但连通测试未通过，外观识别保持关闭', 'API saved, but connection test failed; recognition stays off'));
    }
    jvSw.apiEnabled = true;
    try { localStorage.setItem(JV_SW_API_ENABLE_KEY, '1'); } catch (e) {}
    Object.values(jvSw.paneState || {}).forEach(st => { if (st) st.apiEnabled = true; });
    jvSwApiPaintEnabled();
    toast(jvSwEV('API 设置已保存，连接正常', 'API saved, connection OK'));
    jvSwPop('jvSwPopApi');
    if (jvSw.autoPrompt) await jvSwRunRewritePipeline({ force: true });
  } catch (e) { toast(jvSwEV('保存 API 设置失败：', 'Failed to save API settings: ') + (e?.message || e)); }
}

/* 自动识别每张参考图的外观（多人替换时每个 <Picture N> 都要锁定各自身份） */
async function jvSwAnalyzeRole(force) {
  if (!jvSw.apiEnabled) { jvSwApiClearDescs(); return; }
  const seq = jvSw._rewriteSeq;
  const stale = () => seq !== jvSw._rewriteSeq || !jvSw.apiEnabled;
  const pane = jvSw.curPane;
  const refs = (jvSw.refs || []).slice(0, 7);
  if (!refs.length) { jvSw.roleDesc = ''; jvSw.descForPath = ''; return; }
  const validPaths = new Set(refs.map(r => r.path));
  Object.keys(jvSw.roleDescs || {}).forEach(p => { if (!validPaths.has(p)) delete jvSw.roleDescs[p]; });
  Object.keys(jvSw.bgDescs || {}).forEach(p => { if (!validPaths.has(p)) delete jvSw.bgDescs[p]; });
  const first = refs[0];
  if (jvSw._rolePromise && jvSw._rolePath === first.path && jvSw._roleForce === !!force) return jvSw._rolePromise;
  jvSw._rolePath = first.path;
  jvSw._roleForce = !!force;
  jvSw.descForPath = first.path;
  const p = (async () => {
    jvSwSetPromptStatus('busy', jvSwEV('正在识别参考图角色外观…', 'Detecting character appearance…'));
    for (let i = 0; i < refs.length; i++) {
      if (stale()) return;
      const r = refs[i];
      if (!force && jvSw.roleDescs[r.path]) continue;
      try {
        const res = await apiJson('/api/analyze-media', { method: 'POST', body: JSON.stringify({ role_image: r.path, include_bg: pane === 'remake' }), signal: jvSw._rewriteAbort?.signal });
        if (stale()) return;
        const desc = String(res?.role_desc || '').trim();
        const bg = String(res?.bg_desc || '').trim();
        if (!jvSw.refs.some(x => x.path === r.path)) return;
        if (desc) jvSw.roleDescs[r.path] = desc;
        if (bg) jvSw.bgDescs[r.path] = bg;
        if (i === 0) {
          jvSw.roleDesc = desc;
          jvSw.bgDesc = bg;
          if (desc && jvSw.curPane === pane && jvSwPaneEl('jvSwPromptModal') && !jvSwPaneEl('jvSwPromptModal').classList.contains('jv-sw-hidden')) jvSwPreviewPrompt();
          jvSwSetPromptStatus(desc ? 'ok' : 'warn', jvSwEV(desc ? '已识别角色外观（AI 视觉模型）' : '未能识别出角色外观特征，请检查参考图', desc ? 'Character appearance detected' : 'Could not detect appearance; check the reference image'));
          if (force && typeof jvCenterNote === 'function') jvCenterNote(desc
            ? jvSwEV('✨ 已识别新的角色外观', '✨ New character appearance detected')
            : jvSwEV('⚠️ 未能识别出角色外观特征，请检查参考图', '⚠️ Could not detect appearance; check the reference image'), 2600);
        } else if (desc && jvSw.curPane === pane && jvSwPaneEl('jvSwPromptModal') && !jvSwPaneEl('jvSwPromptModal').classList.contains('jv-sw-hidden')) {
          jvSwPreviewPrompt();
        }
      } catch (err) {
        if (stale() || err?.name === 'AbortError') return;
        if (i === 0) {
          if (jvSw.refs[0]?.path === r.path) { jvSw.roleDesc = ''; jvSw.bgDesc = ''; jvSw.descForPath = ''; }
          const errMsg = err?.message || String(err || '');
          jvSwSetPromptStatus('warn', jvSwEV('外观识别失败（会影响换人效果）：', 'Appearance detection failed: ') + errMsg);
          if (force && typeof jvCenterNote === 'function') jvCenterNote(jvSwEV('⚠️ 新角色外观识别失败（会影响换人效果）：', '⚠️ Appearance detection failed (affects replacement quality): ') + errMsg, 4000);
          break; // 首张失败通常是未配 API 或视觉模型不可用，后续不再逐个重试
        }
        // 其余参考图静默失败，未配 API 时不重复弹错
      }
    }
  })().finally(() => { if (jvSw._rolePromise === p) jvSw._rolePromise = null; });
  jvSw._rolePromise = p;
  return p;
}
async function jvSwAnalyzeTarget(force) {
  if (!jvSw.apiEnabled) { jvSwApiClearDescs(); return; }
  const seq = jvSw._rewriteSeq;
  const stale = () => seq !== jvSw._rewriteSeq || !jvSw.apiEnabled;
  const pane = jvSw.curPane;
  const vid = jvSw.vid;
  if (!vid || !vid.path) { jvSw.targetDesc = ''; jvSw.vidDescForPath = ''; return; }
  if (!force && jvSw.vidDescForPath === vid.path && jvSw.targetDesc) return;
  if (jvSw._targetPromise && jvSw._targetPath === vid.path) return jvSw._targetPromise;
  jvSw._targetPath = vid.path;
  jvSw.vidDescForPath = vid.path;
  const p = (async () => {
    try {
      const res = await apiJson('/api/analyze-media', { method: 'POST', body: JSON.stringify({ guide_video: vid.path }), signal: jvSw._rewriteAbort?.signal });
      if (stale()) return;
      if (jvSw.vid?.path !== vid.path) return;
      jvSw.targetDesc = String(res?.target_desc || '').trim();
      if (jvSw.curPane === pane && jvSwPaneEl('jvSwPromptModal') && !jvSwPaneEl('jvSwPromptModal').classList.contains('jv-sw-hidden')) jvSwPreviewPrompt();
    } catch (err) {
      if (stale() || err?.name === 'AbortError') return;
      if (jvSw.vid?.path === vid.path) { jvSw.targetDesc = ''; jvSw.vidDescForPath = ''; }
      if (force && typeof jvCenterNote === 'function') jvCenterNote(jvSwEV('⚠️ 原片人物识别失败：', '⚠️ Source person detection failed: ') + (err?.message || err), 4000);
    } finally {
      if (jvSw._targetPromise === p) jvSw._targetPromise = null;
    }
  })();
  jvSw._targetPromise = p;
  return p;
}

/* ---- 人物替换提示词框：复用视频页的 <Picture N>/<Video 1> 彩色引用标签与 @ 选素材 ---- */
function jvSwPromptRich() { return jvSwEl('jvSwPromptRich'); }
function jvSwPromptRichToText(root) {
  const el = root || jvSwPromptRich();
  if (!el) return '';
  const walk = node => {
    if (node.nodeType === 3) return node.nodeValue || '';
    if (node.nodeType !== 1) return '';
    if (node.classList?.contains('st-ref-tag')) return node.dataset.tag || '';
    if (node.tagName === 'BR') return '\n';
    const s = [...node.childNodes].map(walk).join('');
    return (node.tagName === 'DIV' || node.tagName === 'P') && s && !s.endsWith('\n') ? s + '\n' : s;
  };
  return walk(el).replace(/\n{3,}/g, '\n\n').trim();
}
function jvSwSyncPromptMirror() {
  const txt = jvSwPromptRichToText();
  const ta = jvSwEl('jvSwPrompt');
  if (ta && ta.value !== txt) ta.value = txt;
  return txt;
}
const JV_SW_TAG_RE = /<(Picture|Video|Audio)\s*(\d+)>/gi;
function jvSwRefTagHtml(type, n) {
  const kind = { picture: 'image', video: 'video', audio: 'audio' }[String(type).toLowerCase()] || 'image';
  const num = Number(n);
  const tag = `<${type} ${num}>`;
  // 音频卡片来源：数字人取上传音频，换人/动作迁移取视频原片的同步音轨（<Audio 1> 随 <Video 1> 一起 --ref）。
  const item = kind === 'image' ? jvSw.refs?.[num - 1]
    : kind === 'video' ? (num === 1 ? jvSw.vid : null)
    : (num === 1 ? (jvSw.curPane === 'avatar' ? jvSw.audio : (jvSw.vid || null)) : null);
  const has = Boolean(item && (kind === 'audio' || item.url));
  const thumb = !has
    ? '<span class="at-bad"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg></span>'
    : kind === 'audio' ? '<span class="at-ph">♪</span>'
    : kind === 'video'
      ? `<img src="${esc(stThumbUrl({ media_type: 'video', url: item.url, name: item.name }))}" alt="" />`
      : `<img src="${esc(item.url)}" alt="" />`;
  const missLbl = (window.I18n?.t) ? I18n.t('tag.missing') : '缺素材';
  return `<span class="st-ref-tag type-${kind}${has ? '' : ' bad'}" contenteditable="false" data-tag="${esc(tag)}">${thumb}<span>${esc(tag)}</span>${has ? '' : `<span class="tag-key">${esc(missLbl)}</span>`}</span>`;
}
function jvSwRefTagEl(kind, n) {
  const type = { image: 'Picture', video: 'Video', audio: 'Audio' }[kind] || 'Picture';
  const holder = document.createElement('span');
  holder.innerHTML = jvSwRefTagHtml(type, n);
  return holder.firstChild;
}
// 把编辑器里裸 <Picture N>/<Video 1>/<Audio N> 文本转换成带缩略图的彩色标签（手输、粘贴、AI 回填都生效）
function jvSwHighlightTags() {
  const el = jvSwPromptRich(); if (!el) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest?.('.st-ref-tag')
      ? NodeFilter.FILTER_REJECT
      : (JV_SW_TAG_RE.lastIndex = 0, JV_SW_TAG_RE.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    JV_SW_TAG_RE.lastIndex = 0;
    while ((m = JV_SW_TAG_RE.exec(text)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const canon = { picture: 'Picture', video: 'Video', audio: 'Audio' }[m[1].toLowerCase()] || m[1];
      const holder = document.createElement('span');
      holder.innerHTML = jvSwRefTagHtml(canon, Number(m[2]));
      frag.appendChild(holder.firstChild);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }
}
// 素材增删/换视频后全量重扫标签：缩略图与「缺素材」状态同步刷新
function jvSwRefreshPromptTags() {
  const el = jvSwPromptRich(); if (!el) return;
  [...el.querySelectorAll('.st-ref-tag')].forEach(s => {
    s.parentNode.replaceChild(document.createTextNode(s.dataset.tag || ''), s);
  });
  jvSwHighlightTags();
  jvSwSyncPromptMirror();
}
function jvSwSetPromptText(t) {
  const s = String(t ?? '');
  const ta = jvSwEl('jvSwPrompt'); if (ta) ta.value = s;
  const el = jvSwPromptRich(); if (!el) return;
  el.textContent = s;
  jvSwHighlightTags();
  jvSwSyncPromptMirror();
}
let jvSwAtOpen = false, jvSwAtList = [], jvSwAtIdx = 0, jvSwAtFrom = null;
function jvSwAtTagOf(x) {
  const t = { image: 'Picture', video: 'Video', audio: 'Audio' }[x.kind] || 'Picture';
  return `<${t} ${x.n}>`;
}
function jvSwAtCandidates() {
  const out = [];
  (jvSw.refs || []).slice(0, 7).forEach((r, i) => out.push({ kind: 'image', n: i + 1, name: r.name || `参考图 ${i + 1}`, url: r.url || '' }));
  if (jvSw.vid) out.push({
    kind: 'video', n: 1, name: jvSw.vid.name || '原视频',
    url: stThumbUrl({ media_type: 'video', url: jvSw.vid.url, name: jvSw.vid.name })
  });
  return out;
}
function jvSwCloseAtPop() {
  jvSwAtOpen = false; jvSwAtFrom = null;
  jvSwEl('jvSwAtPop')?.classList.add('jv-sw-hidden');
}
function jvSwRenderAtPop() {
  const pop = jvSwEl('jvSwAtPop'); if (!pop) return;
  pop.innerHTML = jvSwAtList.map((x, i) => {
    const tag = jvSwAtTagOf(x);
    const img = x.url ? `<img src="${esc(x.url)}" alt="" />` : '<span>🖼</span>';
    return `<div class="jv-sw-at-item ${i === jvSwAtIdx ? 'at-active' : ''}" data-i="${i}" onmousedown="event.preventDefault();jvSwPickAt(${i})">${img}<span>${esc(x.name)}</span><span class="at-type">${esc(tag)}</span></div>`;
  }).join('');
  pop.classList.remove('jv-sw-hidden');
  // 相对定位祖先计算：优先紧贴提示词框上方，上方空间不足再翻到下方；绝不飘到页面底部。
  const anchor = jvSwPromptRich()?.getBoundingClientRect();
  const host = pop.offsetParent?.getBoundingClientRect();
  if (anchor && host) {
    const pw = pop.offsetWidth || 240, ph = pop.offsetHeight || 120;
    const x = Math.max(4, Math.min(anchor.left - host.left, host.width - pw - 4));
    // 仅当「提示词框上方到视口顶部」真的放不下时才翻到下方，避免被 promptbox 内边距误判。
    const y = (anchor.top - ph - 6 >= 8)
      ? anchor.top - host.top - ph - 6
      : anchor.bottom - host.top + 4;
    pop.style.left = x + 'px';
    pop.style.top = y + 'px';
  }
}
function jvSwPromptRichCheckAt() {
  const el = jvSwPromptRich(), pop = jvSwEl('jvSwAtPop');
  if (!el || !pop) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) { jvSwCloseAtPop(); return; }
  const range = sel.getRangeAt(0);
  let node = range.startContainer, off = range.startOffset;
  if (node.nodeType !== 3) {
    const prev = node.childNodes[off - 1];
    if (!prev || prev.nodeType !== 3) { jvSwCloseAtPop(); return; }
    node = prev; off = prev.nodeValue.length;
  }
  const before = String(node.nodeValue || '').slice(0, off);
  const m = /@([^\s@]*)$/.exec(before);
  if (!m) { jvSwCloseAtPop(); return; }
  const q = m[1].toLowerCase();
  jvSwAtList = jvSwAtCandidates().filter(x => !q || x.name.toLowerCase().includes(q) || jvSwAtTagOf(x).toLowerCase().includes(q));
  if (!jvSwAtList.length) { jvSwCloseAtPop(); return; }
  jvSwAtFrom = range.cloneRange();
  jvSwAtFrom.setStart(node, Math.max(0, off - m[0].length));
  jvSwAtIdx = 0;
  jvSwAtOpen = true;
  jvSwRenderAtPop();
}
function jvSwPickAt(i) {
  const x = jvSwAtList[i], el = jvSwPromptRich();
  if (!x || !el) return;
  const range = jvSwAtFrom;
  if (!range) { jvSwCloseAtPop(); return; }
  range.deleteContents();
  const tagEl = jvSwRefTagEl(x.kind, x.n);
  range.insertNode(tagEl);
  const space = document.createTextNode(' ');
  tagEl.after(space);
  const nr = document.createRange();
  nr.setStartAfter(space); nr.collapse(true);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(nr);
  jvSwCloseAtPop();
  jvSwPromptRichInput();
}
function jvSwPromptRichInput() {
  jvSwHighlightTags();
  jvSwSyncPromptMirror();
  if (jvSwTryAutoAt()) return;
  jvSwPromptRichCheckAt();
}
/* @快捷键直引（与新手模式提示词框同一套按键表）：@1~9 图片、@q 视频原片，输入即插入素材卡片 */
function jvSwAtTokenAt() {
  const rich = jvSwPromptRich();
  const sel = window.getSelection();
  if (!rich || !sel || !sel.rangeCount || !sel.isCollapsed) return null;
  const r = sel.getRangeAt(0);
  if (!rich.contains(r.startContainer)) return null;
  let node = r.startContainer, off = r.startOffset;
  if (node.nodeType !== Node.TEXT_NODE) {
    const prev = node.childNodes[off - 1];
    if (!prev || prev.nodeType !== Node.TEXT_NODE) return null;
    node = prev; off = prev.nodeValue.length;
  }
  const m = /@([^@\s]*)$/.exec(node.nodeValue.slice(0, off));
  return m && /^[0-9a-z=\-]{1,2}$/i.test(m[1]) ? { node, start: off - m[0].length, end: off, query: m[1] } : null;
}
function jvSwMatchAtKey(query) {
  const q = String(query).toLowerCase();
  const refs = (jvSw.refs || []).slice(0, 7);
  for (let i = 0; i < refs.length; i++) {
    if ((ST_SLOT_KEYS.image[i] || '').toLowerCase() === q) return { kind: 'image', n: i + 1 };
  }
  if (jvSw.vid && (ST_SLOT_KEYS.video[0] || '').toLowerCase() === q) return { kind: 'video', n: 1 };
  return null;
}
function jvSwTryAutoAt() {
  const rich = jvSwPromptRich();
  if (!rich) return false;
  const token = jvSwAtTokenAt();
  if (!token) return false;
  const hit = jvSwMatchAtKey(token.query);
  if (!hit) return false;
  const sel = window.getSelection();
  const r = document.createRange();
  r.setStart(token.node, token.start);
  r.setEnd(token.node, token.end);
  r.deleteContents();
  const tn = document.createTextNode(`<${{ image: 'Picture', video: 'Video' }[hit.kind]} ${hit.n}> `);
  r.insertNode(tn);
  r.setStartAfter(tn); r.collapse(true);
  try { sel.removeAllRanges(); sel.addRange(r); } catch (_) {}
  jvSwCloseAtPop();
  jvSwPromptRichInput();
  return true;
}
/* 复制/剪切：把选区序列化成纯文本，素材卡片还原为 <Picture N>（与新手模式提示词框同一行为）。 */
function jvSwOnPromptCopy(e) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const rich = jvSwPromptRich();
  if (!rich) return;
  const range = sel.getRangeAt(0);
  if (!rich.contains(range.commonAncestorContainer)) return;
  const frag = range.cloneContents();
  const walk = node => {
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
    jvSwPromptRichInput();
  }
}
function jvSwPromptRichKeyDown(e) {
  if (!jvSwAtOpen) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); jvSwAtIdx = (jvSwAtIdx + 1) % jvSwAtList.length; jvSwRenderAtPop(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); jvSwAtIdx = (jvSwAtIdx - 1 + jvSwAtList.length) % jvSwAtList.length; jvSwRenderAtPop(); }
  else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); jvSwPickAt(jvSwAtIdx); }
  else if (e.key === 'Escape') { e.preventDefault(); jvSwCloseAtPop(); }
}
function jvSwPromptRichPaste(e) {
  e.preventDefault();
  const txt = e.clipboardData?.getData('text/plain') || '';
  document.execCommand('insertText', false, txt);
  jvSwHighlightTags();
  jvSwSyncPromptMirror();
}
function jvSwPromptRichClick(e) {
  jvSwCloseAtPop();
  const tag = e?.target?.closest?.('.st-ref-tag');
  if (!tag) return;
  const sel = window.getSelection(); if (!sel) return;
  const r = document.createRange(); r.selectNode(tag);
  sel.removeAllRanges(); sel.addRange(r);
}

/* ---- 4. 六段式提示词规则（性别中性 + 按「图N换谁」生成多人一一对应） ---- */
/* 解析用户写的「图1换视频里左边的人，图2换蓝衣服的人」：支持 图N / 图片N / 参考图N / <Picture N> */
function jvSwParseSwapMap(raw, refCount) {
  const max = Math.min(Number(refCount) || 0, 7);
  if (!max) return [];
  const out = [], seenPic = new Set(), seenWho = new Set();
  const cleanWho = s => String(s || '')
    .replace(/^(?:把|将|让|用|请|与|跟)\s*/g, '')
    .replace(/^(?:<Video\s*1\s*>\s*)?(?:里|中|上|内)?\s*(?:的|那个|这位|那位)?\s*/, '')
    .replace(/[\s。.；;，,、]+$/, '')
    .trim();
  const add = (pic, who) => {
    const n = Number(pic), w = cleanWho(who);
    if (!n || n > max || !w || seenPic.has(n) || seenWho.has(w)) return;
    seenPic.add(n); seenWho.add(w);
    out.push({ pic: n, who: w });
  };
  const picPat = '(?:<Picture\\s*|图\\s*|图片\\s*|参考图\\s*|Picture\\s*)(\\d+)\\s*>?';
  const verb = '(?:替换成|替换|换成|换|改成|变成|替代|对应|→|=>)';
  const sep = '[^，,。；;\\n<>]';
  const text = String(raw || '');
  // 方向 1：「图1换左边的人」——参考图在前、目标人物在后
  const re1 = new RegExp(picPat + '\\s*' + verb + '\\s*(' + sep + '+)', 'gi');
  let m;
  while ((m = re1.exec(text)) !== null) add(m[1], m[2]);
  // 方向 2：「把 <Video 1> 里左边的角色换成 <Picture 1> 里的角色」——目标角色在前、参考图在后
  const re2 = new RegExp('(?:<Video\\s*1\\s*>\\s*)?(' + sep + '{1,40}?)\\s*' + verb + '\\s*' + picPat, 'gi');
  while ((m = re2.exec(text)) !== null) add(m[2], m[1]);
  return out.sort((a, b) => a.pic - b.pic);
}
let jvSwAiRewrite = '', jvSwAiRewriteKey = '';
function jvSwAiRewriteCacheKey() {
  return JSON.stringify([
    jvSw.curPane === 'remake' ? 'motion_transfer' : 'viggle_swap',
    jvSw.curPane === 'remake' ? jvSw.assetType : '',
    jvSwLang(),
    jvSwSyncPromptMirror(),
    (jvSw.refs || []).map(x => x.path).join('|'),
  ]);
}
const JV_SW_REASONING_LEAK_RE = /^(?:i need|i will|i'll|i should|let me|let's|okay|ok[,.]|alright|the user(?:'s)? (?:wants|instruction|request|asks)|looking at|reading the|so this is|first[, ]|step \d|we need to|to do this)/i;
/* AI 只负责六段式里的 detailed_description 段：校验模型输出必须是干净的一段正文，
   推理过程、六段标题、列表式分析、截断（结尾不是完整标点）一律拒收，回退本地默认六段式。 */
function jvSwSanitizeAiSection(raw) {
  let t = String(raw || '').trim();
  if (!t) return '';
  t = t.replace(/^<rewrite>/i, '').replace(/<\/rewrite>$/i, '').trim();
  t = t.replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/, '').trim();
  t = t.replace(/^detailed_description\s*:\s*/i, '').trim();
  if (t.length < 20 || t.length > 2600) return '';
  if (JV_SW_H3_SECTIONS.some(h => t.toLowerCase().includes(h))) return '';
  if (JV_SW_REASONING_LEAK_RE.test(t)) return '';
  if (/^\s*(?:\d+[.)]\s+|[-*]\s+)/m.test(t)) return '';
  if (t.split('\n').filter(s => s.trim()).length > 8) return '';
  if (!/[.!?。"'”’)\]]$/.test(t)) return '';
  return t;
}
async function jvSwRewritePrompt(force) {
  if (!jvSw.autoPrompt || !jvSw.apiEnabled) return '';
  const seq = jvSw._rewriteSeq;
  const stale = () => seq !== jvSw._rewriteSeq || !jvSw.apiEnabled;
  const key = jvSwAiRewriteCacheKey();
  if (!force && jvSwAiRewrite && jvSwAiRewriteKey === key) return jvSwAiRewrite;
  const role_images = (jvSw.refs || []).slice(0, 7).map(x => x.path).filter(Boolean);
  if (!role_images.length) return '';
  const body = {
    prompt: jvSwSyncPromptMirror(),
    role_images,
    swap_engine: jvSw.curPane === 'avatar' ? 'avatar' : (jvSw.curPane === 'remake' ? 'motion_transfer' : 'viggle_swap'),
    asset_type: jvSw.assetType,
    // 引擎实测要求英文六段式契约，AI 改写固定输出英文；中文界面在预览窗提供中文逻辑对照
    lang: 'en',
    // 本地六段式基础稿：AI 只改写 detailed_description 段，其余五段保持默认规范格式
    base_prompt: jvSwLocalSixSection()
  };
  jvSwSetPromptStatus('busy', jvSwEV('正在 AI 改写 detailed_description 段…', 'AI rewriting the detailed_description section…'));
  try {
    const res = await apiJson('/api/rewrite-swap-prompt', { method: 'POST', body: JSON.stringify(body), signal: jvSw._rewriteAbort?.signal });
    if (stale()) return '';
    const section = jvSwSanitizeAiSection(res?.section || res?.prompt || '');
    if (section) {
      jvSwAiRewrite = section; jvSwAiRewriteKey = jvSwAiRewriteCacheKey();
      jvSw.useAiRewrite = true;
      if (jvSw.paneState?.[jvSw.curPane]) jvSw.paneState[jvSw.curPane].useAiRewrite = true;
      jvSwSetPromptStatus('ok', jvSwEV('✨ AI 已改写 detailed_description 段（其余五段保持默认规范）', '✨ AI rewrote the detailed_description section (other five sections stay default)'));
      return section;
    }
    jvSwSetPromptStatus('warn', jvSwEV('AI 返回的段落格式不合法（可能是思考过程或未写完），已沿用本地六段式', 'AI returned an invalid section (reasoning leak or truncated); using local six-section'));
  } catch (e) {
    if (stale() || e?.name === 'AbortError') return '';
    const errMsg = e?.message || String(e || '');
    jvSwSetPromptStatus('warn', jvSwEV('AI 改写失败，沿用本地六段式：', 'AI rewrite failed; using local six-section: ') + errMsg);
    if (force && typeof jvCenterNote === 'function') jvCenterNote(jvSwEV('⚠️ AI 改写失败：', '⚠️ AI rewrite failed: ') + errMsg, 4000);
  }
  return '';
}
/* 人物替换自动完善（Viggle Remake Swap / --remake on）：按官方 Viggle-Remake short_guide 组装英文六段式目标视频描述。
   硬规则：六段顺序固定、ASCII 标点、现在时、写「成片是什么样」而非编辑指令；
   retention_analysis 逐字执行，<Video 1> 的镜头/切点/运镜/动作/时序写 fully_preserved，
   每张 <Picture N> 都在 retention_analysis 绑定 [Shot K] 并写 reference。 */
const JV_SW_H3_SECTIONS = ['subject_definitions:', 'summary:', 'retention_analysis:', 'detailed_description:', 'overall_soundscape:', 'non_diegetic_music:'];
const jvSwAscii = s => String(s || '')
  .replace(/[，、]/g, ', ').replace(/。/g, '. ').replace(/；/g, '; ').replace(/：/g, ': ')
  .replace(/（/g, '(').replace(/）/g, ')').replace(/[「」『』]/g, '"')
  .replace(/→|=>/g, '->').replace(/×/g, 'x').replace(/[—–…]/g, '-')
  .replace(/\s+/g, ' ').trim();
// 常见中文方位描述直接映射成英文，避免中文混进英文六段式提示词；其余保留给 AI 改写翻译
function jvSwWho(s) {
  const t = jvSwAscii(s);
  return t
    .replace(/^(?:<Video\s*1\s*>\s*)?(?:里|中|上|内)?\s*(?:的|那个|这位|那位)?\s*/i, '')
    .replace(/左边(?:的人|的角色|人|角色)?|左侧(?:的人|的角色|人|角色)?/g, 'the character on the left')
    .replace(/右边(?:的人|的角色|人|角色)?|右侧(?:的人|的角色|人|角色)?/g, 'the character on the right')
    .replace(/中间(?:的人|的角色|人|角色)?|中央(?:的人|的角色|人|角色)?/g, 'the character in the middle')
    .replace(/前面(?:的人|的角色|人|角色)?|前景(?:的人|的角色|人|角色)?/g, 'the character in the foreground')
    .replace(/后面(?:的人|的角色|人|角色)?|背景(?:的人|的角色|人|角色)?/g, 'the character in the background')
    .replace(/^(?:人|人物|角色|一个人|那个人|主要人物|主要角色|目标人物|目标角色)$/, 'the main character');
}
/* 动作迁移一句话提示词的轻量规范化：只修引用标签与空白，保留中文标点，绝不展开成六段。 */
function jvSwNormalizeRemakePrompt(raw) {
  return String(raw || '').trim()
    .replace(/＜\s*(Picture|Video|Audio)\s*(\d+)\s*＞/gi, '<$1 $2>')
    .replace(/<\s*(Picture|Video|Audio)\s*(\d+)\s*>/gi, '<$1 $2>')
    .replace(/\s+/g, ' ').trim();
}
/* 动作迁移六段式完善提示词（社区「身份/世界唯一权威 + 动作机制分离」思路与官方正向锁定有机结合）：
   <Picture 1> 锁定人物身份外貌与背景场景光影，<Video 1> 提供精确动作、表情、口型、运镜与同步音轨；
   全部采用正向锁定陈述，不使用与官方契约相冲突的否定禁令。 */
function jvSwMotionSixSectionPrompt(raw, isDefault) {
  const clean = s => jvSwAscii(String(s || '').trim().replace(/[\s.。]+$/, ''));
  const refCount = Math.max(1, (jvSw.refs || []).length);
  const descOf = pic => clean(jvSw.roleDescs[jvSw.refs[pic - 1]?.path] || (pic === 1 ? jvSw.roleDesc : ''))
    .replace(/<Picture\s*\d+>/gi, '').trim();
  const bgOf = pic => clean(jvSw.bgDescs[jvSw.refs[pic - 1]?.path] || (pic === 1 ? jvSw.bgDesc : ''))
    .replace(/<Picture\s*\d+>/gi, '').trim();
  const desc = descOf(1) || 'the character shown in <Picture 1>';
  const bgRaw = bgOf(1);
  const bgPhrase = bgRaw ? `${bgRaw} shown in <Picture 1>` : 'the background, setting and lighting shown in <Picture 1>';
  const isAudio = s => /音频|声音|原声|原音|音乐|配音|旁白|口型|音效|BGM|audio|music|voice|sound/i.test(s);
  const isMusic = s => /音乐|配乐|BGM|背景音乐|music/i.test(s);
  const isEnglish = s => /^[A-Za-z0-9\s,.;:'"()\[\]<>\/!?-]+$/.test(s);
  let audioLine = 'The ambience and physical sounds of <Audio 1> continue unchanged throughout the video.';
  let musicLine = 'N/A';
  const extras = [];
  if (!isDefault) {
    jvSwNormalizeRemakePrompt(raw).split(/[\n。；;]+/).map(s => s.trim()).filter(Boolean).forEach(s => {
      if (/^<(?:Picture|Video|Audio)\s*\d+>$/i.test(s)) return;
      s.split(/[，,、]+/).map(x => x.trim()).filter(Boolean).forEach(part => {
        if (isAudio(part)) {
          if (isMusic(part)) { if (isEnglish(part)) musicLine = part; }
          else if (isEnglish(part)) audioLine = part;
        } else if (!/背景|场景|环境|起始画面|复刻|动作|表情|运镜|原声/i.test(part)) {
          extras.push(clean(part));
        }
      });
    });
  }
  const extraReq = extras.length ? ' User notes: ' + [...new Set(extras)].join('; ') + '.' : '';
  const picLines = [];
  for (let p = 1; p <= refCount; p++) {
    if (p === 1) {
      picLines.push('<Picture 1> (appears in [Shot 1]): fully_preserved - the facial identity, hairstyle, body proportions, outfit and accessories of <Subject 1>, and the background, setting and lighting of the scene, remain unchanged throughout.');
    } else {
      picLines.push(`<Picture ${p}> (appears in [Shot 1]): reference - supplementary appearance, prop or scene details come from <Picture ${p}>.`);
    }
  }
  return [
    'subject_definitions:',
    '<Picture 1> is the sole authority for who the person is and where the scene takes place: it supplies the identity, face, hairstyle, body proportions, outfit, accessories, background, setting and lighting of the scene, from [Shot 1].',
    `<Subject 1> is ${desc} shown in <Picture 1>, the character who performs the movement sequence of <Video 1> inside the environment of <Picture 1>.`,
    '<Subject 2> is the movement mechanics of <Video 1>: body posture sequence, weight shifts, limb trajectories, gesture timing, head and body orientation, facial expressions, lip-sync and camera framing and movement.',
    '<Audio 1> is the synchronized soundtrack from <Video 1>, providing the vocal performance, musical bed and diegetic sound from the source video.',
    ...Array.from({ length: Math.max(0, refCount - 1) }, (_, i) => `<Picture ${i + 2}> provides supplementary appearance, prop or scene details.`),
    '',
    'summary:',
    '[reference generation] <Subject 1> from <Picture 1> performs the movement sequence of <Video 1> (<Subject 2>) inside the environment of <Picture 1>, with the synchronized soundtrack of <Video 1> (<Audio 1>) reused 1:1.',
    '',
    'retention_analysis:',
    ...picLines,
    `<Subject 1> (appears in [Shot 1]): fully_preserved - ${desc} from <Picture 1>, with the exact facial identity, hairstyle, body proportions, outfit and accessories visible in <Picture 1>, staying identical in every frame; ${bgPhrase} forms the entire setting.`,
    '<Subject 2> (appears in [Shot 1]): motion_preserved - the posture sequence, weight shifts, limb trajectories, gesture timing, head/body orientation, expressions, lip-sync, gaze and camera framing and movement from <Video 1> are reproduced by <Subject 1>.',
    '<Audio 1> (appears in [Shot 1]): fully_copy - the synchronized soundtrack of <Video 1> is reused 1:1 as the final audio, with lip movements matching the phonemes and rhythm of <Audio 1>.',
    '',
    'detailed_description:',
    '[Shot 1] The character from <Picture 1> performs the movement sequence of <Video 1>, articulating with natural mouth movements, subtle facial expressions and breathing that follow the cadence and dynamic volume of <Audio 1>. The character identity, face, hair, outfit and environment of <Picture 1> stay consistent in every frame, following the framing and camera movement of <Video 1>.' + extraReq,
    '',
    'overall_soundscape:',
    audioLine,
    'non_diegetic_music:',
    musicLine
  ].filter(Boolean).join('\n');
}
/* 数字人六段式完善提示词：<Picture 1> 钉帧锁身份与首帧，<Audio 1> 1:1 复用并驱动口型与节奏。 */
function jvSwAvatarSixSectionPrompt(raw, isDefault) {
  const clean = s => jvSwAscii(String(s || '').trim().replace(/[\s.。]+$/, ''));
  const desc = clean(jvSw.roleDesc || jvSw.roleDescs[jvSw.refs?.[0]?.path] || '')
    .replace(/<Picture\s*\d+>/gi, '').trim() || 'the character shown in <Picture 1>';
  const isAudio = s => /音频|声音|原声|原音|音乐|配音|旁白|口型|音效|BGM|audio|music|voice|sound/i.test(s);
  const isMusic = s => /音乐|配乐|BGM|背景音乐|music/i.test(s);
  const isEnglish = s => /^[A-Za-z0-9\s,.;:'"()\[\]<>\/!?-]+$/.test(s);
  let audioLine = '<Audio 1> is reused 1:1 as the complete final soundtrack.';
  let musicLine = 'N/A (the music is contained in <Audio 1>).';
  const extras = [];
  if (!isDefault) {
    jvSwNormalizeRemakePrompt(raw).split(/[\n。；;]+/).map(s => s.trim()).filter(Boolean).forEach(s => {
      if (/^<(?:Picture|Audio)\s*\d+>$/i.test(s)) return;
      s.split(/[，,、]+/).map(x => x.trim()).filter(Boolean).forEach(part => {
        if (isAudio(part)) {
          if (isMusic(part)) { if (isEnglish(part)) musicLine = part; }
          else if (isEnglish(part)) audioLine = part;
        } else if (!/唱歌|对口型|口型|首帧|画面|身份|原声/i.test(part)) extras.push(clean(part));
      });
    });
  }
  const extraReq = extras.length ? ' User notes: ' + [...new Set(extras)].join('; ') + '.' : '';
  return [
    'subject_definitions:',
    `<Subject 1> is ${desc} from <Picture 1>, keeping their appearance, facial features, hairstyle, and outfit exactly as shown in <Picture 1>. <Picture 1> is the sole authority for character identity, framing, shot scale, and scene.`,
    '',
    'summary:',
    'An audio-driven video of <Subject 1> from <Picture 1> lip-syncing to <Audio 1> with natural facial expressions, while the framing, composition and environment of <Picture 1> stay unchanged. <Audio 1> is reused 1:1 as the complete soundtrack.',
    '',
    'retention_analysis:',
    '<Picture 1>: fully_preserved for character identity, facial features, hairstyle, outfit, framing, shot scale, and scene.',
    '<Audio 1>: fully_copy as the final vocal and musical audio. Lip movements must match the phonemes and rhythm of <Audio 1>.',
    '',
    'detailed_description:',
    'The character from <Picture 1> performs natural mouth movements, subtle facial expressions and breathing in sync with the phonemes, cadence and dynamic volume of <Audio 1>. The framing, shot scale, composition, lighting and environment of <Picture 1> are held throughout with no camera movement or reframing.' + extraReq,
    '',
    'overall_soundscape:',
    audioLine,
    'non_diegetic_music:',
    musicLine
  ].filter(Boolean).join('\n');
}
function jvSwAiSectionActive() {
  return !!(jvSw.useAiRewrite && jvSwAiRewrite && jvSwAiRewriteKey === jvSwAiRewriteCacheKey());
}
/* 把 AI 改写段拼进本地六段式：只替换 detailed_description 段正文，其余五段与段落结构永远是默认规范格式。 */
function jvSwSpliceAiSection(base, section) {
  const body = String(section || '').trim();
  if (!body) return '';
  const re = /(detailed_description:\n)([\s\S]*?)(\n\s*overall_soundscape:)/;
  if (!re.test(base)) return '';
  return base.replace(re, (m, a, _old, c) => a + body + c);
}
function jvSwLocalSixSection() {
  const pane = jvSw.curPane === 'avatar' ? 'avatar' : (jvSw.curPane === 'remake' ? 'remake' : 'swap');
  const defaultOneLine = jvSwDefaultPromptFor(pane);
  const raw = jvSwSyncPromptMirror().trim() || defaultOneLine;
  if (!jvSw.autoPrompt) return pane === 'swap' ? raw : jvSwNormalizeRemakePrompt(raw);
  const norm = s => String(s || '').replace(/[\s，。,.：:；;！!？?、()（）"'\-]/g, '').toLowerCase();
  const isDefault = norm(raw) === norm(defaultOneLine);
  if (pane === 'avatar') return jvSwAvatarSixSectionPrompt(raw, isDefault);
  if (pane === 'remake') return jvSwMotionSixSectionPrompt(raw, isDefault);
  // 用户自己写的完整六段式提示词直接尊重，不再二次拆分补全
  if (!isDefault && JV_SW_H3_SECTIONS.every(h => raw.toLowerCase().includes(h))) return raw;
  return jvSwSwapSixSectionPrompt(raw, isDefault);
}
function jvSwFinalPrompt() {
  const local = jvSwLocalSixSection();
  if (!jvSwAiSectionActive()) return local;
  return jvSwSpliceAiSection(local, jvSwAiRewrite) || local;
}
/* 人物替换（Viggle Remake --remake on）实测约束：引擎要求英文六段式契约 + 具体可辨识外貌描述，
   中文提示词会导致角色绑定失效并退回原视频人物。中文界面在预览窗提供中文逻辑对照，实际下发英文。 */
function jvSwSwapSixSectionPrompt(raw, isDefault) {
  const zh = false;
  const T = (a, b) => b;
  const isAudio = s => /音频|声音|原声|原音|音乐|配音|旁白|口型|音效|BGM|audio|music|voice|sound/i.test(s);
  const isMusic = s => /音乐|配乐|BGM|背景音乐|music/i.test(s);
  let audioLine = T('<Audio 1> 的环境音与物理声响贯穿全片。', 'The ambience and physical sounds of <Audio 1> continue unchanged throughout the video.');
  let musicLine = 'N/A';
  const isEnglish = s => /^[A-Za-z0-9\s,.;:'"()\[\]<>\/!?-]+$/.test(s);
  const extras = [];
  if (!isDefault) {
    raw.split(/[\n。；;]+/).map(s => s.trim()).filter(Boolean).forEach(s => {
      if (/^<(?:Picture|Video|Audio)\s*\d+>$/i.test(s)) return;
      s.split(/[，,、]+/).map(x => x.trim()).filter(Boolean).forEach(part => {
        if (isAudio(part)) {
          if (isMusic(part)) { if (isEnglish(part)) musicLine = part; }
          else if (isEnglish(part)) audioLine = part;
        } else if (!jvSwParseSwapMap(part, 9).length) {
          extras.push(part);
        }
      });
    });
  }
  const uniqExtras = [...new Set(extras)].filter(Boolean);
  const cleanDesc = s => {
    const v = String(s || '').trim().replace(/[\s.。]+$/, '');
    return zh ? v : jvSwAscii(v);
  };
  const descOf = pic => cleanDesc(jvSw.roleDescs[jvSw.refs[pic - 1]?.path] || (pic === 1 ? jvSw.roleDesc : ''));
  const map = jvSwParseSwapMap(raw, jvSw.refs.length);
  const whoOf = s => zh
    ? String(s || '').replace(/^(?:<Video\s*1\s*>\s*)?(?:里|中|上|内)?\s*(?:的|那个|这位|那位)?\s*/, '').trim()
    : jvSwWho(s);
  const videoRetention = '<Video 1> (source video editing): fully_preserved - ' + T(
    '镜头与切点、运镜、背景、光影、其余人物，以及全部表演的动作、表情、口型与时序保持原样。',
    'the shots and the cuts, the camera framing and movement, the background, the lighting, the unchanged characters, and the motion, expressions, lip-sync and timing of every performance.'
  );
  const audioDef = '<Audio 1> ' + T('是 <Video 1> 的同步音轨，在成片中复用。', 'is the synchronized audio track of <Video 1> and is reused in the target video.');
  const audioRetention = '<Audio 1>: fully_copy - ' + T('<Audio 1> 作为完整音轨 1:1 复用。', '<Audio 1> is reused 1:1 as the complete final audio track.');
  const tail = ['', 'overall_soundscape:', audioLine, 'non_diegetic_music:', musicLine];
  const extraReq = uniqExtras.length
    ? T(' 用户补充：' + uniqExtras.join('；') + '。', ' User notes: ' + uniqExtras.join('; ') + '.')
    : '';
  const styleLine = T('成片沿用 <Video 1> 的视觉风格、光影、色彩与镜头风格。', 'The target video uses the visual style, lighting, colour and camera style of <Video 1>.');

  // 多人一一对应：每个 <Picture N> 绑定独立 <Subject>，继承 <Video 1> 中指定角色的动作与时序
  if (map.length >= 2) {
    const subs = map.map((m, i) => ({ id: i + 1, pic: m.pic, who: whoOf(m.who), desc: descOf(m.pic) }));
    const otherId = subs.length + 1;
    const mappedPics = new Set(subs.map(s => s.pic));
    const unusedPics = jvSw.refs.map((_, i) => i + 1).filter(p => !mappedPics.has(p));
    const allPics = [...subs.map(s => s.pic), ...unusedPics];
    const picturePlacement = allPics.length
      ? `${allPics.map(p => `<Picture ${p}>`).join(zh ? '、' : ' and ')} ` + T(
        '是目标视频的角色外观参考，从 [Shot 1] 起生效。',
        `${allPics.length === 1 ? 'is' : 'are'} the character appearance reference${allPics.length === 1 ? '' : 's'} for the target video, from [Shot 1].`
      )
      : '';
    const subjectLines = subs.map(s => `<Subject ${s.id}> ` + T(
      `是 <Picture ${s.pic}> 中的${s.desc || '角色'}，继承 <Video 1> 中${s.who}的位置、姿态、表情、口型与时序。`,
      `is ${s.desc || 'the character from <Picture ' + s.pic + '>'} shown in <Picture ${s.pic}>. <Subject ${s.id}> inherits the exact position, posture, expressions, lip-sync and timing of ${s.who} in <Video 1>.`
    ));
    const unusedLines = unusedPics.map(p => `<Picture ${p}> ` + T('提供补充的外观、服饰、道具或场景细节。', 'provides supplementary appearance, outfit, prop or scene details.'));
    const pictureRetentions = allPics.map(p => {
      const s = subs.find(x => x.pic === p);
      return `<Picture ${p}> (appears in [Shot 1]): ` + T('reference', 'fully_preserved') + ' - ' + T(
        `${s ? `<Subject ${s.id}> 的身份、面容、发型与服饰来自 <Picture ${p}>` : `补充外观细节来自 <Picture ${p}>`}，构图、光影与动作来自 <Video 1>。`,
        `${s ? `the identity, face, hair and clothing of <Subject ${s.id}> in every frame come from <Picture ${p}>` : 'supplementary appearance details come from <Picture ' + p + '>'}.`
      );
    });
    const preserveLines = subs.map(s => `<Subject ${s.id}> (throughout [Shot 1]): fully_preserved - ` + T(
      `${s.desc ? s.desc + '（来自 <Picture ' + s.pic + '>），在每一帧保持' : '在每一帧保持'}一致。`,
      `${s.desc ? s.desc + ' from <Picture ' + s.pic + '>, with the exact identity, face, hairstyle, outfit and accessories visible there, staying' : 'with the exact identity, face, hairstyle, outfit and accessories visible in <Picture ' + s.pic + '>, staying'} identical in every frame.`
    ));
    const detailClauses = subs.map(s => T(
      `<Subject ${s.id}> 位于 <Video 1> 中${s.who}的位置，做出相同的动作、表情与时序，面容、发型与服饰取自 <Picture ${s.pic}> 且每帧一致`,
      `<Subject ${s.id}> is at the position of ${s.who} in <Video 1> and performs the same motions, expressions and timing, with the face, hair and outfit from <Picture ${s.pic}> consistent in every frame`
    )).join(T('；', '; '));
    const summaryLine = '[video editing + character replacement + audio reuse] ' + T(
      `成片是 <Video 1> 的编辑版本，其中 ${subs.map(s => `<Subject ${s.id}> 成为 <Video 1> 中${s.who}位置上的表演者`).join('，并且')}。其余人物、场景与音轨保持原样，<Video 1> 的镜头、切点、运镜、动作与时序保持原样。`,
      `The target video is an edited version of <Video 1> in which ${subs.map(s => `<Subject ${s.id}> becomes the performer at the position of ${s.who} in <Video 1>`).join(' and ')}. All other characters, the place and the soundtrack are unchanged; the shots, cuts, camera, motion and timing of <Video 1> are kept.`
    );
    return [
      'subject_definitions:',
      '<Video 1> ' + T('是本次编辑任务的源视频：提供镜头、切点、运镜、背景、光影以及全部表演的动作、表情与时序。', 'is the source video for the editing task: it provides the shots, cuts, camera framing and movement, background, lighting, and the complete motion, expression and timing of every performance.'),
      picturePlacement,
      ...subjectLines,
      ...unusedLines,
      `<Subject ${otherId}> ` + T('是 <Video 1> 中其余人物、场景背景、运镜与光影。', 'is every other character in <Video 1>: the unchanged characters, scene background, camera movement and lighting.'),
      audioDef,
      '',
      'summary:',
      summaryLine,
      '',
      'retention_analysis:',
      videoRetention,
      ...pictureRetentions,
      ...preserveLines,
      `<Subject ${otherId}> (appears in [Shot 1]): fully_preserved - ` + T('其余人物、场景背景、运镜与光影与 <Video 1> 一致。', 'the unchanged characters, scene background, camera movement and lighting stay exactly as in <Video 1>.'),
      audioRetention,
      '',
      'detailed_description:',
      styleLine,
      `[Shot 1] ` + T(`沿用 <Video 1> 的构图与运镜，${detailClauses}。<Subject ${otherId}> 与 <Video 1> 一致。`, `In the same framing and camera movement as <Video 1>, ${detailClauses}. <Subject ${otherId}> stays exactly as in <Video 1>.`) + extraReq,
      ...tail
    ].filter(Boolean).join('\n');
  }

  // 单人人物替换：<Picture 1> 定身份，<Video 1> 定动作/镜头/时序，其余参考图仅补外观细节
  const rd = descOf(1);
  const td = cleanDesc(jvSw.targetDesc);
  const who = map.length === 1 ? whoOf(map[0].who) : '';
  const genericWho = /^(?:人|人物|角色|一个人|那个人|主要人物|目标人物|person|character|man|woman)$/i.test(who);
  const targetLabel = (who && !genericWho) ? who : (td || T('被继承表演的人物', 'the character whose performance is reproduced'));
  const traits = 'the exact identity, face, hairstyle, outfit and accessories visible in <Picture 1>';
  let subject = `<Subject 1> ` + T(
    `是 <Picture 1> 中的${rd || '角色'}，继承 <Video 1> 中${targetLabel}的位置、姿态、表情、口型与时序。`,
    `is ${rd || 'the character from <Picture 1>'} shown in <Picture 1>, with ${traits} in every frame. <Subject 1> becomes the performer at the position of ${targetLabel} in <Video 1>, performing the exact body motion, head turns, expressions, lip-sync, gaze, position and timing of ${targetLabel}.`
  );
  let detail = `[Shot 1] ` + T(
    `沿用 <Video 1> 的构图与运镜，<Subject 1> 站在 ${targetLabel} 的位置，做出相同的动作、表情与时序，面容、发型与服饰取自 <Picture 1> 且每帧一致；其余人物、背景、光影与音轨与 <Video 1> 一致。`,
    `In the same framing and camera movement as <Video 1>, <Subject 1> from <Picture 1>, ${rd ? rd + ', ' : ''}with ${traits}, performs every movement and expression of ${targetLabel} in <Subject 3>. The exact identity, face, hairstyle, outfit and accessories from <Picture 1> stay consistent in every frame. The scene, the lighting, the other characters and the soundtrack stay as in <Video 1>.`
  );
  if (jvSw.assetType === 'turnaround') {
    subject += ' ' + T('<Picture 1> 展示同一角色的多个视角，<Subject 1> 即为该角色。', '<Picture 1> shows multiple views of the same single character; <Subject 1> is that character.');
  }
  const extraPics = [];
  for (let i = 2; i <= jvSw.refs.length; i++) extraPics.push(`<Picture ${i}> ` + T('提供补充的外观、服饰、道具或场景细节。', 'provides supplementary appearance, outfit, prop or scene details.'));
  const pictureRetentions = [];
  for (let i = 1; i <= jvSw.refs.length; i++) {
    const picRetentionEn = i === 1
      ? 'the identity, face, hairstyle, outfit and accessories of <Subject 1> in every frame come from <Picture 1>.'
      : `supplementary appearance details come from <Picture ${i}>.`;
    pictureRetentions.push(`<Picture ${i}> (appears in [Shot 1]): fully_preserved - ${picRetentionEn}`);
  }
  return [
    'subject_definitions:',
    '<Video 1> ' + T('是本次编辑任务的源视频：提供镜头、切点、运镜、背景、光影以及全部表演的动作、表情与时序。', 'is the source video for the editing task: it provides the shots, cuts, camera framing and movement, background, lighting, and the complete motion, expression and timing of every performance.'),
    `${jvSw.refs.map((_, i) => `<Picture ${i + 1}>`).join(zh ? '、' : ' and ')} ` + T(
      '是目标视频的角色外观参考，从 [Shot 1] 起生效。',
      `${jvSw.refs.length > 1 ? 'are' : 'is'} the character appearance reference${jvSw.refs.length > 1 ? 's' : ''} for the target video, from [Shot 1].`
    ),
    subject, ...extraPics,
    `<Subject 2> ` + T(`是 <Video 1> 中的${targetLabel}，<Subject 1> 继承其位置、动作与时序。`, `is ${targetLabel} in <Video 1>: their body motion, head turns, expressions, lip-sync, gaze, position and scale in the frame, whose performance <Subject 1> reproduces.`),
    '<Subject 3> ' + T('是 <Video 1> 中其余人物、场景背景、运镜与光影。', 'is the scene of <Video 1>: the background, lighting, camera path, and the unchanged characters.'),
    audioDef,
    '',
    'summary:',
    '[video editing + character replacement + audio reuse] ' + T(
      `成片是 <Video 1> 的编辑版本，<Subject 1> 成为 <Video 1> 中${targetLabel}位置上的表演者，做出相同的动作、表情与时序。<Subject 3> 与音轨保持原样，<Video 1> 的镜头、切点、运镜、动作与时序保持原样。`,
      `The target video is an edited version of <Video 1>. <Subject 1> from <Picture 1>, ${rd ? rd + ', ' : ''}becomes the performer at the position of ${targetLabel}, performing every movement and expression of <Subject 2> inside <Subject 3>, with the original sound from <Audio 1>.`
    ),
    '',
    'retention_analysis:',
    videoRetention,
    ...pictureRetentions,
    `<Subject 1> (throughout [Shot 1]): fully_preserved - ` + T(`${rd ? rd + '（来自 <Picture 1>），在每一帧保持' : '在每一帧保持'}一致。`, `${rd ? rd + ' from <Picture 1>, with ' + traits : 'with ' + traits}, staying identical in every frame.`),
    '<Subject 2> (throughout [Shot 1]): motion_preserved - ' + T('动作、表情、口型、位置与时序来自 <Video 1>。', 'body motion, head turns, expression timing, mouth movement, lip-sync, gaze, position and scale come from <Video 1>.'),
    '<Subject 3> (throughout [Shot 1]): fully_preserved - ' + T('其余人物、场景背景、运镜与光影与 <Video 1> 一致。', 'the background, lighting, camera path, and the unchanged characters stay exactly as in <Video 1>.'),
    audioRetention,
    '',
    'detailed_description:',
    styleLine,
    detail + extraReq,
    ...tail
  ].filter(Boolean).join('\n');
}
function jvSwRenderPromptPreview() {
  const box = jvSwPaneEl('jvSwPromptPreview');
  if (!box) return;
  const neg = (jvSwEl('jvSwNeg')?.value || '').trim();
  const p = jvSwBuildPayload(false);
  const isMotion = p.pane === 'remake';
  const isAvatar = p.pane === 'avatar';
  const sep = '────────────────────────';
  const zhNote = jvSwLang() === 'zh'
    ? '[中文逻辑对照 · 实际下发为下方英文六段式]\n'
      + 'Viggle Remake 引擎实测：中文提示词会使角色与背景绑定失效并退回原视频画面，因此下发固定为英文契约。\n'
      + (isAvatar
        ? '分工：<Picture 1> 钉帧锁住首帧并定义人物身份、面容、发型、服饰、构图与场景（fully_preserved），全程不调整景别与镜头；<Audio 1> 驱动口型与表情同步，并 1:1 复用为完整音轨。\n\n'
        : isMotion
          ? '分工：<Picture 1> 是人物与环境场景的唯一权威（fully_preserved），钉帧图另行锁住首帧；<Video 1> 只提供动作机制、运镜与同步音轨（motion_preserved / fully_copy），<Subject 1> 在 <Picture 1> 的场景中复刻 <Video 1> 的精确动作。\n\n'
          : '分工：<Picture 1> 锁定角色身份、面容、发型、服饰与配饰（fully_preserved）；<Video 1> 提供镜头、背景、光影、动作、表情、口型与时序（fully_preserved / motion_preserved）；<Subject 1> 以 <Picture 1> 的外貌出现在 <Video 1> 主表演者位置，原声 1:1 复用。\n\n')
      + '[实际下发提示词]\n' + sep + '\n'
    : sep + '\n';
  const aiUsed = jvSwAiSectionActive();
  const srcLine = jvSwLang() === 'zh'
    ? (aiUsed
      ? '✨ 提示词来源：默认六段式规范格式 + AI 改写 detailed_description 段（仅紫色底纹一段为 AI 内容）\n'
      : '🤖 提示词来源：本地自动完善（英文六段式规范格式）\n')
    : (aiUsed
      ? '✨ Prompt source: default six-section format + AI-rewritten detailed_description (only the highlighted paragraph is AI content)\n'
      : '🤖 Prompt source: Local six-section (default format)\n');
  const promptText = jvSwFinalPrompt();
  const tail = (neg ? '\n\n[负向提示词]\n' + neg : '')
    + '\n\n' + sep + '\n'
    + `[${jvSwT('本次参数', 'Parameters')}] `
    + `${jvSwT('链路', 'Pipeline')}=${p.swap_engine}${isMotion ? jvSwT('（动作迁移）', ' (motion transfer)') : (isAvatar ? jvSwT('（数字人）', ' (avatar)') : '')}`
    + (p.first_frame ? ` · ${jvSwT('首帧钉帧', 'Pin')}=ON` : '')
    + ` · ${jvSwT('底模', 'Checkpoint')}=${p.checkpoint} · ${jvSwT('编码器', 'Encoder')}=${p.text_encoder || jvSwT('自动', 'Auto')}`
    + ` · LoRA=${p.lora} · ${jvSwT('步数', 'Steps')}=${p.steps || jvSwT('自动', 'Auto')}`
    + ` · ${jvSwT('尺寸', 'Size')}=${p.size || (p.aspect + '/' + p.mp)}`
    + ` · ${jvSwT('时长', 'Duration')}=${p.duration_mode === 'full' ? (isAvatar ? jvSwT('完整音频', 'Full audio') : jvSwT('完整视频', 'Full')) : jvSwT('5秒试片', '5s test')}`
    + ` · ${jvSwT('预览', 'Preview')}=${p.preview_mode}`;
  // 只高亮 AI 改写的 detailed_description 段正文，其余五段保持默认样式
  let promptHtml = esc(promptText);
  if (aiUsed && promptText) {
    const m = promptText.match(/(detailed_description:\n)([\s\S]*?)(\n\s*overall_soundscape:)/);
    if (m) {
      promptHtml = esc(promptText.slice(0, m.index + m[1].length))
        + `<span class="jv-ai-rewritten">${esc(m[2])}</span>`
        + esc(promptText.slice(m.index + m[1].length + m[2].length));
    }
  }
  box.innerHTML = esc(srcLine + zhNote) + promptHtml + esc(tail);
  jvSwSyncToolLabels();
}
async function jvSwPreviewPrompt() {
  const pane = jvSw.curPane;
  const box = jvSwPaneEl('jvSwPromptPreview');
  if (!box) return;
  jvSwPaneEl('jvSwPromptModal')?.classList.remove('jv-sw-hidden');
  if (jvSw.paneState[pane]) { jvSw.paneState[pane].promptOpen = true; jvSw.paneState[pane].promptPreviewText = box.textContent || ''; }
  if (jvSw._rewritePipeline || jvSw._retrying) {
    // 改写进行中也允许打开预览：显示动态等待占位，改写结束后由流水线自动刷新为真实内容。
    box.innerHTML = '<div class="jv-rewrite-waiting"><span class="jv-rewrite-spinner"></span>'
      + esc(jvSwEV('正在 AI 改写提示词，请稍后…', 'AI rewriting the prompt, please wait…'))
      + '<span class="jv-rewrite-dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></div>';
    jvSwSyncToolLabels();
    return;
  }
  jvSwRenderPromptPreview();
  if (jvSw.paneState[pane]) jvSw.paneState[pane].promptPreviewText = jvSwPaneEl('jvSwPromptPreview')?.textContent || '';
}
async function jvSwRetryRewrite() {
  if (jvSw._retrying || jvSw._rewritePipeline) return;
  if (!jvSw.apiEnabled || !jvSw.autoPrompt || !(jvSw.refs || []).length) {
    return toast(jvSwEV('请先开启 🤖 AI 改写并上传参考图', 'Enable 🤖 AI Rewrite and upload reference images first'));
  }
  jvSwAiRewrite = ''; jvSwAiRewriteKey = '';
  jvSwSetPromptStatus('busy', jvSwEV('正在重新识别并改写 detailed_description 段…', 'Re-detecting and rewriting the detailed_description section…'));
  const modal = jvSwPaneEl('jvSwPromptModal');
  const run = jvSwRunRewritePipeline({ force: true });
  if (modal && !modal.classList.contains('jv-sw-hidden')) jvSwPreviewPrompt();
  await run;
}
/* 恢复默认：撤销 AI 改写，回到本地默认六段式提示词（其余五段与段落结构永远是默认格式） */
function jvSwResetPromptDefault() {
  jvSwAbortRewrite(false);
  jvSw.useAiRewrite = false;
  if (jvSw.paneState?.[jvSw.curPane]) jvSw.paneState[jvSw.curPane].useAiRewrite = false;
  jvSwAiRewrite = ''; jvSwAiRewriteKey = '';
  jvSwSetPromptStatus('ok', jvSwEV('已恢复默认六段式提示词', 'Default six-section prompt restored'));
  jvSwRenderPromptPreview();
  if (jvSw.paneState?.[jvSw.curPane]) jvSw.paneState[jvSw.curPane].promptPreviewText = jvSwPaneEl('jvSwPromptPreview')?.textContent || '';
  toast(jvSwEV('已恢复默认六段式提示词', 'Restored the default six-section prompt'));
}
function jvSwClosePromptPreview() {
  jvSwPaneEl('jvSwPromptModal')?.classList.add('jv-sw-hidden');
  if (jvSw.paneState?.[jvSw.curPane]) jvSw.paneState[jvSw.curPane].promptOpen = false;
}
async function jvSwCopyPromptPreview() {
  const neg = (jvSwEl('jvSwNeg')?.value || '').trim();
  const txt = jvSwFinalPrompt() + (neg ? '\n\n[负向提示词]\n' + neg : '');
  if (!txt) return;
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(txt);
    else {
      const ta = document.createElement('textarea');
      ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    toast(jvSwEV('提示词已复制', 'Prompt copied'));
  } catch (e) { toast(jvSwEV('复制失败：', 'Copy failed: ') + (e?.message || e)); }
}

/* ---- 5. 状态条、预览与日志 ---- */
function jvSwSetBarState(mode) {
  const bar = jvSwEl('jvSwProgBar');
  if (bar) bar.dataset.state = mode === 'running' ? 'running' : 'idle';
}
function jvSwSyncStatus() {
  jvSwSyncToolLabels();
  const txt = jvSwEl('jvSwStatusText'), meta = jvSwEl('jvSwStatusMeta'), dot = jvSwEl('jvSwStatusDot');
  const genBtn = jvSwEl('jvSwGenBtn');
  const busy = !!(jvSw.running || jvSw.submitting);
  if (genBtn) {
    genBtn.disabled = false;
    genBtn.textContent = jvSw.running
      ? jvSwEV('■ 停止生成', '■ Stop')
      : jvSwEV('开始生成', 'Generate');
  }
  if (!txt || !meta || !dot) return;
  const durTxt = jvSw.curPane === 'avatar'
    ? (jvSw.dur === 'full' ? jvSwEV('完整音频', 'Full audio') : jvSwEV('5秒试片', '5s Test'))
    : jvSwEV(jvSw.dur === 'full' ? '完整视频' : '5秒试片', jvSw.dur === 'full' ? 'Full' : '5s Test');
  if (jvSw.running || jvSw.submitting) {
    txt.textContent = jvSwEV('正在生成', 'Generating');
    meta.textContent = jvSw.runningPhase || `${jvSw.tier.toUpperCase()} · ${durTxt}`;
    dot.className = 'jv-sw-status-dot busy';
    const pt = jvSwEl('jvSwProgText');
    if (pt && !pt.textContent) pt.textContent = jvSwEV('正在生成', 'Generating');
    jvSwSetBarState('running');
    return;
  }
  jvSwSetBarState('idle');
  dot.className = 'jv-sw-status-dot';
  if (jvSw.doneName) {
    txt.textContent = jvSwEV('已完成 · ', 'Done · ') + jvSw.doneName;
    meta.textContent = `${jvSw.tier.toUpperCase()} · ${durTxt}`;
    return;
  }
  const parts = [];
  const isMotion = jvSw.curPane === 'remake';
  const isAvatar = jvSw.curPane === 'avatar';
  if (isAvatar) {
    if (!jvSw.audio) parts.push(jvSwEV('缺少音频', 'No audio'));
    if (!jvSw.refs.length) parts.push(jvSwEV('缺少数字人图像', 'No avatar image'));
  } else {
    if (!jvSw.vid) parts.push(isMotion ? jvSwEV('缺少动作参考视频', 'No motion video') : jvSwEV('缺少视频原片', 'No source video'));
    if (!jvSw.refs.length) parts.push(isMotion ? jvSwEV('缺少参考图', 'No reference image') : jvSwEV('缺少角色参考图', 'No character image'));
  }
  if (jvSw.cfgMode === 'auto' && !(isAvatar ? jvSw.installed.anyRef2va : jvSw.installed.anyViggleSwap)) parts.push(jvSwEV('推荐模型未安装', 'Recommended models missing'));
  if (parts.length) {
    txt.textContent = jvSwEV('待补齐 · ', 'Needs setup · ') + parts.join(jvSwEV('、', ', '));
    dot.className = 'jv-sw-status-dot error';
  } else {
    const sz = jvSwEffSizeLabel();
    txt.textContent = jvSwEV('就绪 · 可以开始生成', 'Ready to generate');
    meta.textContent = `${jvSw.tier.toUpperCase()} · ${sz} · ${durTxt} · ${jvSwEV(jvSw.autoPrompt ? '六段式提示词' : '简短提示词', jvSw.autoPrompt ? 'Six-section prompt' : 'Short prompt')}`;
  }
}
function jvSwSetProgress(pct, label) {
  const v = Math.max(0, Math.min(100, Number(pct) || 0));
  const fill = jvSwEl('jvSwProgFill');
  if (fill) fill.style.width = v + '%';
  const pctEl = jvSwEl('jvSwProgPct');
  if (pctEl) pctEl.textContent = Math.round(v) + '%';
  if (label) {
    const t = jvSwEl('jvSwStatusText');
    if (t) t.textContent = label;
    const pt = jvSwEl('jvSwProgText');
    if (pt) pt.textContent = label;
  }
}
function jvSwFmtElapsed(sec) {
  const t = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return [h, m, s].map(x => String(x).padStart(2, '0')).join(':');
}
function jvSwTimerRender() {
  const el = jvSwEl('jvSwProgTime');
  if (!el) return;
  // 与「正在生成」窗口共用后端 /api/task 的权威耗时；本地墙钟仅在后端尚未返回时兜底。
  const stSec = Number(jvSw.logStatus?.elapsed_sec);
  const backendSec = Number.isFinite(stSec) && stSec >= 0 ? stSec : null;
  let sec;
  if (jvSw.timerFrozenSec != null) sec = jvSw.timerFrozenSec;
  else if (backendSec != null) sec = backendSec;
  else if (jvSw.timerStartedAt) sec = (Date.now() - jvSw.timerStartedAt) / 1000;
  else sec = 0;
  el.textContent = '⏱ ' + jvSwFmtElapsed(sec);
}
function jvSwTimerStart() {
  jvSwTimerStop(true);
  jvSw.logStatus = null;
  jvSw.timerStartedAt = Date.now();
  jvSw.timerFrozenSec = null;
  jvSwTimerRender();
  window.__jvSwTimer = setInterval(jvSwTimerRender, 500);
}
function jvSwTimerStop(reset) {
  if (window.__jvSwTimer) { clearInterval(window.__jvSwTimer); window.__jvSwTimer = null; }
  if (reset) {
    jvSw.logStatus = null;
    jvSw.timerStartedAt = 0;
    jvSw.timerFrozenSec = null;
  } else if (jvSw.timerStartedAt) {
    const stSec = Number(jvSw.logStatus?.elapsed_sec);
    jvSw.timerFrozenSec = Number.isFinite(stSec) && stSec > 0
      ? stSec : (Date.now() - jvSw.timerStartedAt) / 1000;
    jvSw.timerStartedAt = 0;
  }
  jvSwTimerRender();
}
function jvSwToggleLog(force) {
  const p = jvSwPaneEl('jvSwLogPanel');
  if (!p) return;
  const show = typeof force === 'boolean' ? force : p.classList.contains('jv-sw-hidden');
  p.classList.toggle('jv-sw-hidden', !show);
  if (jvSw.paneState?.[jvSw.curPane]) jvSw.paneState[jvSw.curPane].logOpen = show;
}
function jvSwAppendLog(line, pane) {
  const target = pane || jvSw.taskPane || jvSw.curPane;
  const b = jvSwPaneEl('jvSwLogBody');
  const active = target === jvSw.curPane;
  if (active && b) {
    if (b.textContent === '暂无运行日志。') b.textContent = '';
    b.textContent += String(line || '') + '\n';
    if (b.textContent.length > 200000) b.textContent = b.textContent.slice(-120000);
    b.dataset.len = String(b.textContent.length);
    jvSw.paneLogs[target] = b.textContent;
    b.scrollTop = b.scrollHeight;
    const pl = jvSwEl('jvSwProgLog');
    if (pl) pl.textContent = String(line || '').trim().split('\n').pop() || '';
  } else {
    const prev = jvSw.paneLogs[target] || '';
    const next = (prev === '暂无运行日志。' ? '' : prev) + String(line || '') + '\n';
    jvSw.paneLogs[target] = next.length > 200000 ? next.slice(-120000) : next;
  }
}
function jvSwLogInfoText() {
  const p = jvSw.lastPayload || {};
  const st = jvSw.logStatus || {};
  const done = !jvSw.running && !!jvSw.doneName;
  const ckpt = String(p.checkpoint || jvSwEV('自动', 'Auto')).split(/[\\/]/).pop();
  const lora = String(p.lora || 'none');
  const loraName = /^none$/i.test(lora) ? jvSwEV('无（Viggle 官方 6 步配方）', 'None (official Viggle 6-step)') : lora.split(/[\\/]/).pop();
  const rm = st.run_meta || {};
  const segs = Math.max(1, Number(rm.segments) || 1);
  const perSeg = Number(rm.steps_total) || 0;
  const totalSamples = perSeg > 0 ? perSeg * segs : 0;
  const segLine = segs >= 2
    ? (rm.segment_source === 'engine'
        ? jvSwEV(`引擎内部自动 ${segs} 段 · 每段 ${perSeg || '—'} 步 · 共 ${totalSamples || '—'} 次采样`,
                 `Engine auto ${segs} segments · ${perSeg || '—'} steps each · ${totalSamples || '—'} samples`)
        : jvSwEV(`${segs} 段 · 每段 ${Number(rm.window_frames) || '—'} 帧 · 共 ${totalSamples || '—'} 次采样`,
                 `${segs} segments · ${Number(rm.window_frames) || '—'} frames each · ${totalSamples || '—'} samples`))
    : jvSwEV('1 段（本程序未主动切窗，引擎若内部自动分段将在采样开始时补报）',
             '1 segment (no forced window; engine auto-split will be reported at sampling)');
  const sz = jvSwTargetSize();
  const [srcW, srcH] = jvSwSourceDims();
  const orig = srcW && srcH ? `${srcW}×${srcH}` : '';
  const srcName = jvSwEV('原片', 'Source video');
  const size = sz
    ? sz.replace('x', '×') + (jvSw.aspect === 'auto' && jvSw.res === 'auto' && orig ? jvSwEV(`（${srcName} ${orig} · 按原画 MP 计算并对齐 32 像素）`, ` (${srcName} ${orig} · MP-matched, 32px aligned)`) : '')
    : jvSwEV('按后端档位', 'By backend preset');
  return [
    `── ${done ? jvSwEV('媒体信息（已完成）', 'Media Info (Done)') : (jvSw.running ? jvSwEV('任务信息（生成中）', 'Task Info (Running)') : jvSwEV('任务信息（就绪）', 'Task Info (Ready)'))} ──`,
    `${jvSwEV('状态', 'Status')}：${done ? jvSwEV('已完成', 'Done') : (jvSw.running ? jvSwEV('正在生成', 'Generating') : jvSwEV('就绪', 'Ready'))}    ${jvSwEV('阶段', 'Stage')}：${st.phase_label || (done ? jvSwEV('成品已就绪', 'Output ready') : jvSwEV('等待任务', 'Waiting'))}    ${jvSwEV('用时', 'Elapsed')}：${st.elapsed_text || '00:00:00'}`,
    `${jvSwEV('文件名', 'File')}：${jvSw.doneName || st.run_meta?.out_name || '—'}`,
    `${jvSwEV('分辨率', 'Resolution')}：${size}    ${jvSwEV('采样器', 'Sampler')}：${p.sampler === 'auto' || !p.sampler ? jvSwEV('自动（Viggle 锁 euler）', 'Auto (Viggle locks euler)') : p.sampler}    ${jvSwEV('步数', 'Steps')}：${p.steps || jvSwEV('自动', 'Auto')}    CFG：${p.cfg ?? 1}`,
    `${jvSwEV('模型', 'Model')}：${ckpt}    LoRA：${loraName}`,
    `${jvSwEV('分段', 'Segments')}：${segLine}`,
    `${jvSwEV('视频', 'Video')}：${jvSw.vid?.name || '—'}    ${jvSwEV('音频', 'Audio')}：${(p.audio_mode === 'auto' || p.audio_mode === 'forced') ? jvSwEV('原片音轨复用（forced）', 'Source audio reused (forced)') : jvSwEV('AI 生成', 'AI generated')}    ${jvSwEV('预览', 'Preview')}：${p.preview_mode || 'linear'} · 4×`,
  ].join('\n');
}
function jvSwMediaInfoText() {
  const st = jvSw.logStatus || {};
  const lr = st.last_result || {};
  const p = jvSw.lastPayload || {};
  return [
    '', '── ' + jvSwEV('媒体信息', 'Media Info') + ' ──',
    jvSwEV('文件名', 'File') + '：' + (jvSw.doneName || lr.name || '—'),
    jvSwEV('模型', 'Model') + '：' + String(p.checkpoint || '—').split(/[\\/]/).pop(),
    'LORA：' + (String(p.lora || 'none') === 'none' ? jvSwEV('无', 'None') : String(p.lora).split(/[\\/]/).pop()),
    jvSwEV('步数', 'Steps') + '：' + (p.steps || jvSwEV('自动', 'Auto')),
    jvSwEV('尺寸', 'Size') + '：' + (st.run_meta?.out_size || lr.size || jvSwTargetSize() || p.size || '—'),
    jvSwEV('用时', 'Elapsed') + '：' + (st.elapsed_text || '—'),
    jvSwEV('音频', 'Audio') + '：' + jvSwEV('原片音轨复用（forced）', 'Source audio reused (forced)'),
  ].join('\n');
}
function jvSwRefreshLogInfo() {
  const el = jvSwPaneEl('jvSwLogInfo');
  if (!el) return;
  const s = jvSwLogInfoText();
  el.textContent = window.I18n?.language === 'en' ? s.replace(/：/g, ': ') : s;
}
function jvSwAttachLogSse() {
  if (window.__jvSwLogSse) { try { window.__jvSwLogSse.close(); } catch {} window.__jvSwLogSse = null; }
  try {
    window.__jvSwLogSse = new EventSource('/api/logs/stream');
    window.__jvSwLogSse.onmessage = ev => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.line) jvSwAppendLog(msg.line);
        if (msg.run_meta) jvSwRefreshLogInfo();
      } catch {}
    };
  } catch {}
}
function jvSwSyncPlay(silent) {
  const a = jvSwEl('jvSwSrcVideo'), b = jvSwEl('jvSwOutVideo');
  const pair = [a, b].filter(v => v && v.src);
  if (!pair.length) return;
  pair.forEach(v => { try { v.currentTime = 0; } catch {} });
  // 原片只作画面对照，恒静音；成品保留用户的静音/取消静音选择，循环重播不恢复静音。
  if (a && a.src) a.muted = true;
  if (pair.length === 2) { a.loop = false; b.loop = false; }
  pair.forEach(v => {
    const wantSound = v !== a && !v.muted;
    const doPlay = (unmuted) => {
      const onErr = (err) => { if (unmuted && (!err || err.name === 'NotAllowedError')) doPlay(false); };
      try {
        if (!unmuted) v.muted = true;
        const p = v.play();
        if (p && typeof p.catch === 'function') p.catch(onErr);
      } catch (err) { onErr(err); }
    };
    doPlay(wantSound);
  });
  if (!silent && pair.length === 2 && typeof toast === 'function') toast('已从第一帧同步播放原片与成品');
}
function jvSwInstallVideoSync() {
  const a = jvSwEl('jvSwSrcVideo'), b = jvSwEl('jvSwOutVideo');
  if (!a || !b || a.dataset.jvSync) return;
  a.dataset.jvSync = '1';
  let syncing = false, restarting = false;
  const atEnd = v => !!(v && v.src && (v.ended || (Number.isFinite(v.duration) && v.duration > 0.05 && v.currentTime >= v.duration - 0.08)));
  const clamp = (v, t) => Math.max(0, Math.min(t, Number.isFinite(v.duration) && v.duration > 0.08 ? v.duration - 0.04 : t));
  const seekPair = (from, to) => {
    if (syncing || restarting || !to || !to.src || !from.src) return;
    syncing = true;
    try { to.currentTime = clamp(to, from.currentTime); } catch {}
    setTimeout(() => { syncing = false; }, 80);
  };
  a.addEventListener('seeked', () => seekPair(a, b));
  b.addEventListener('seeked', () => seekPair(b, a));
  const syncOnMeta = (from, to) => () => { if (!syncing && to.src && from.currentTime > 0) seekPair(from, to); };
  a.addEventListener('loadedmetadata', syncOnMeta(a, b));
  b.addEventListener('loadedmetadata', syncOnMeta(b, a));
  a.addEventListener('play', () => { if (!syncing && !restarting && b.src && b.paused && !b.ended) b.play().catch(() => {}); });
  b.addEventListener('play', () => { if (!syncing && !restarting && a.src && a.paused && !a.ended) a.play().catch(() => {}); });
  a.addEventListener('pause', () => { if (!syncing && !restarting && b.src && !b.paused && !b.ended && !atEnd(a)) b.pause(); });
  b.addEventListener('pause', () => { if (!syncing && !restarting && a.src && !a.paused && !a.ended && !atEnd(b)) a.pause(); });
  const onEnd = () => {
    if (!a.src || !b.src || restarting) return;
    const ae = atEnd(a), be = atEnd(b);
    // 两个视频成对循环：短片播完原地等待，长片播完后一起从第 1 帧重新开始。
    if (ae && be) { restarting = true; jvSwSyncPlay(true); setTimeout(() => { restarting = false; }, 150); }
    else if (ae) a.pause();
    else if (be) b.pause();
  };
  a.addEventListener('ended', onEnd);
  b.addEventListener('ended', onEnd);
  a.addEventListener('timeupdate', () => { if (a.src && b.src && (atEnd(a) || atEnd(b))) onEnd(); });
  b.addEventListener('timeupdate', () => { if (a.src && b.src && (atEnd(a) || atEnd(b))) onEnd(); });
}
function jvSwShowOutput(url) {
  jvSw.outUrl = url;
  jvSw.pvOpen = false;
  const b = jvSwEl('jvSwOutVideo'), badge = jvSwEl('jvSwOutRes');
  if (!b) return;
  if (badge) badge.classList.add('jv-sw-hidden');
  b.src = url; b.muted = true; b.loop = false; b.controls = true; b.load();
  jvSwBindResBadge(badge, b, true);
  jvSwEl('jvSwOutEmpty')?.classList.add('jv-sw-hidden');
  jvSwEl('jvSwPvWrap')?.classList.add('jv-sw-hidden');
  b.classList.remove('jv-sw-hidden');
  jvSwEl('jvSwOutActs')?.classList.remove('jv-sw-hidden');
  jvSwInstallVideoSync();
  jvSwSyncPlay(true);
  // 媒体刚 load() 时 play() 可能被加载流程中断，就绪后补播，确保生成后成品自动播放。
  const ensurePlay = () => { if (b.paused && !b.ended && jvSw.outUrl === url) jvSwSyncPlay(true); };
  if (b.readyState >= 2) setTimeout(ensurePlay, 120);
  else b.addEventListener('loadeddata', ensurePlay, { once: true });
  jvSwPrepareAlignPreview(url);
  jvSwSyncPinUI();
}
function jvSwSyncAlignBtn() {
  const btn = jvSwEl('jvSwAlignBtn'), info = jvSw.alignInfo;
  if (!btn) return;
  if (!info?.aligned || !jvSw.alignUrl) { btn.classList.add('jv-sw-hidden'); return; }
  const aligned = jvSw.trimMode === 'aligned';
  const outS = Number(info.out_duration || 0).toFixed(1), srcS = Number(info.src_duration || 0).toFixed(1);
  btn.textContent = aligned ? jvSwEV(`⏱ 对齐时长 ${outS}s`, `⏱ Aligned ${outS}s`) : jvSwEV(`⏱ 原片时长 ${srcS}s`, `⏱ Source ${srcS}s`);
  btn.title = aligned ? jvSwEV(`点击切换为完整原片时长 ${srcS}s`, `Click to use full source duration ${srcS}s`) : jvSwEV(`点击切换为与成品对齐 ${outS}s`, `Click to align with output ${outS}s`);
  btn.classList.remove('jv-sw-hidden');
}
function jvSwToggleAlign() {
  if (!jvSw.alignUrl || !jvSw.vid) return;
  jvSw.trimMode = jvSw.trimMode === 'aligned' ? 'full' : 'aligned';
  const a = jvSwEl('jvSwSrcVideo');
  const url = jvSw.trimMode === 'aligned' ? jvSw.alignUrl : jvSw.vid.url;
  jvSwSyncAlignBtn();
  if (a) {
    a.addEventListener('loadedmetadata', () => jvSwSyncPlay(true), { once: true });
    a.src = url; a.load();
  }
  jvSwSyncPlay(true);
}
async function jvSwPrepareAlignPreview(outUrl) {
  const guide = jvSw.vid?.path || '', name = jvSw.doneName || '';
  if (!guide || !name) return;
  const epoch = jvSw.alignEpoch || 0;
  try {
    const d = await apiJson('/api/swap/align-preview', {
      method: 'POST', body: JSON.stringify({ guide_video: guide, out_name: name }),
    });
    if (jvSw.outUrl !== outUrl || jvSw.vid?.path !== guide || (jvSw.alignEpoch || 0) !== epoch) return;
    if (!d?.aligned || !d.url) {
      jvSw.alignUrl = ''; jvSw.alignInfo = null; jvSw.trimMode = 'aligned';
      jvSwSyncAlignBtn(); return;
    }
    jvSw.alignUrl = d.url; jvSw.alignInfo = d; jvSw.trimMode = 'aligned';
    jvSwSyncAlignBtn();
    const a = jvSwEl('jvSwSrcVideo');
    if (a) {
      a.addEventListener('loadedmetadata', () => jvSwSyncPlay(true), { once: true });
      a.src = d.url; a.load();
    }
    jvSwSyncPlay(true);
  } catch (err) { /* 裁切对齐副本失败时保留完整原片，不影响成品预览 */ }
}

/* ---- 6. 构建 payload 并提交（本窗口完成，不弹生成窗） ---- */
function jvSwBuildPayload(forSubmit) {
  const isMotion = jvSw.curPane === 'remake';
  const isAvatar = jvSw.curPane === 'avatar';
  const rec = isAvatar ? (JV_SW_AVATAR_CATALOG[jvSw.tier] || JV_SW_AVATAR_CATALOG.int4) : (jvSw.rec || JV_SW_CATALOG.int4);
  const manual = jvSw.cfgMode === 'manual' ? jvSw.manual : null;
  // 仅数字人自动模式：底座与加速 LoRA 交给后端按已装模型 4步 → 6步 → 8步 逐级降级选最快，
  // 精度偏好按硬件配置（INT4/INT8）下发；其余玩法与手动模式沿用已验证配方，100% 尊重用户选择。
  const autoLadder = isAvatar && !manual;
  let ckpt = autoLadder ? 'auto' : (manual ? (manual.ckpt && manual.ckpt !== 'auto' ? manual.ckpt : rec.ckptFile) : rec.ckptFile);
  let te = manual ? (manual.te && manual.te !== 'auto' ? manual.te : rec.teFile) : rec.teFile;
  const platoKey = /(?<![0-9])(?:2b|4b)(?![0-9])/i.test(String(te || '')) ? 'auto' : '';
  let lora = autoLadder ? 'auto' : (manual ? (manual.lora || 'none') : 'none');
  const preferTier = autoLadder ? jvSw.tier : '';
  let engine = isAvatar ? 'ref2va' : (manual ? (manual.engine || 'viggle_swap') : 'viggle_swap');
  if (!forSubmit) {
    if (manual && manual.ckpt === 'auto') ckpt = rec.ckptFile;
  }
  const stepsRaw = Number(jvSwEl('jvSwSteps')?.value) || 0;
  const cfgRaw = Number(jvSwEl('jvSwCfg')?.value) || 1;
  const samplerRaw = jvSwEl('jvSwSampler')?.value || 'auto';
  const shiftRaw = (jvSwEl('jvSwShift')?.value || '').trim();
  const seedRaw = Number(jvSwEl('jvSwSeed')?.value ?? -1);
  const steps = stepsRaw > 0 ? stepsRaw : 0;
  const customSize = jvSwTargetSize();
  const refCount = Math.max(1, (jvSw.refs || []).length);
  // 钉帧走独立 --first-frame 通道，与 --ref 参考图双通道加强；数字人默认把主参考图钉住首帧。
  const firstFramePath = jvSw.pinImage?.path || (isAvatar ? (jvSw.refs[0]?.path || '') : '');
  const firstFramePins = '';
  return {
    swap_engine: engine,
    motion_transfer: isMotion,
    checkpoint: ckpt,
    prefer_tier: preferTier,
    text_encoder: te,
    plato_key: platoKey,
    lora: lora,
    lora_strength: 1.0,
    role_image: jvSw.refs[0]?.path || '',
    extra_ref_images: jvSw.refs.slice(1).map(x => x.path),
    guide_video: jvSw.vid?.path || '',
    audio_ref: isAvatar ? (jvSw.audio?.path || '') : '',
    first_frame: firstFramePath,
    custom_prompt: jvSwFinalPrompt(),
    role_desc: jvSw.roleDesc || '',
    target_desc: jvSw.targetDesc || '',
    char_type: 'realistic',
    is_turnaround: jvSw.assetType === 'turnaround',
    prompt_neg: (jvSwEl('jvSwNeg')?.value || '').trim(),
    prompt_style: 'h3_6section',
    caption_mode: 'swap',
    asset_type: jvSw.assetType,
    keep_bg: true,
    blur_mode: 'none',
    ref_cache: 'off',
    ref_tokens: 'full',
    pins: firstFramePins,
    keyframe_until: isMotion ? 0 : 0.9,
    duration_mode: jvSw.dur,
    start_sec: 0,
    aspect: jvSw.aspect === 'custom' ? 'custom' : jvSw.aspect,
    mp: customSize ? (Number(customSize.split('x')[0]) * Number(customSize.split('x')[1]) / 1e6).toFixed(2) : 'auto',
    size: customSize || 'auto',
    geometry_source: isAvatar ? 'image' : 'video',
    pane: isAvatar ? 'avatar' : (isMotion ? 'remake' : 'swap'),
    source_page: 'special/' + (isAvatar ? 'avatar' : (isMotion ? 'remake' : 'swap')),
    steps: steps,
    cfg: cfgRaw,
    sampler: samplerRaw,
    shift: manual ? (shiftRaw || (jvSw.tier === 'int4' ? '12/3' : '')) : '',
    seed: Number.isFinite(seedRaw) ? seedRaw : -1,
    auto_segment: !!jvSwEl('jvSwAutoSeg')?.checked,
    window_mode: jvSwEl('jvSwAutoSeg')?.checked ? (jvSwEl('jvSwWinMode')?.value || 'auto') : 'off',
    audio_mode: isAvatar ? 'forced' : 'auto',
    crf: 16,
    preview_enabled: true,
    preview_mode: 'linear',
    preview_scale: 4.0,
    vae_dec_quant: 'int8',
    preload_codecs: jvSwEl('jvSwPreloadCodecs')?.value || '',
    name_template: (document.getElementById('stNameTemplate')?.value || '').trim()
  };
}
async function jvSwCancel() {
  try {
    await apiJson('/api/task/cancel', { method: 'POST' });
    jvSwAppendLog(jvSwEV('[停止] 已发送手动终止请求，等待引擎退出...', '[Stop] Manual cancel requested; waiting for engine to exit...'));
    jvSwSetProgress(0, jvSwEV('正在停止生成...', 'Stopping…'));
    jvSwSyncStatus();
  } catch (err) {
    toast(jvSwEV('停止任务失败：', 'Failed to stop task: ') + (err?.message || err));
  }
}
function jvSwClipDuration() {
  // 数字人由整段音频驱动，不按 5 秒试片截断，否则音轨与画面时长不一致。
  if (jvSw.curPane === 'avatar') {
    const ad = Number(jvSw.audio?.meta?.duration || 0);
    if (ad <= 0) return 5.17;
    let k = Math.max(1, Math.round((ad * 24 - 5) / 17));
    while ((17 * k + 5) / 24 < ad - 0.01) k += 1;
    return Math.round((17 * k + 5) / 24 * 100) / 100;
  }
  if (jvSw.dur === 'preview_5s') return 5.17;
  const d = Number(jvSw.vid?.meta?.duration || 0);
  if (d <= 0) return 10;
  const rawFrames = Math.max(5, Math.round(d * 24));
  const gridFrames = 17 * Math.ceil((rawFrames - 5) / 17) + 5;
  return Math.round(gridFrames / 24 * 100) / 100;
}
async function jvSwStart() {
  if (jvSw.running) return jvSwCancel();
  if (jvSw.submitting) return;
  const isAvatar = jvSw.curPane === 'avatar';
  if (isAvatar && !jvSw.audio) return toast(jvSwEV('请先上传数字人音频', 'Upload the avatar audio first'));
  if (!isAvatar && !jvSw.vid) return toast(jvSw.curPane === 'remake'
    ? jvSwEV('请先上传动作参考视频', 'Upload a motion reference video first')
    : jvSwEV('请先上传要替换的视频原片', 'Upload a source video first'));
  if (!jvSw.refs.length) return toast(jvSw.curPane === 'remake'
    ? jvSwEV('请至少上传 1 张参考图（人物与背景）', 'Upload at least 1 image (character and background)')
    : jvSwEV('请至少上传 1 张角色参考图', 'Upload at least 1 character image'));
  const overPics = jvSwParseSwapMap(jvSwSyncPromptMirror(), 9).filter(x => x.pic > Math.min(jvSw.refs.length, 7));
  if (overPics.length) toast(jvSwEV('提示词里提到 ' + overPics.map(x => '图' + x.pic).join('、') + '，但只上传了 ' + jvSw.refs.length + ' 张参考图，对应项已忽略',
    `Prompt mentions ${overPics.map(x => 'Image ' + x.pic).join(', ')}, but only ${jvSw.refs.length} reference image(s) were uploaded; ignored`));
  // AI 改写统一逻辑：改写只发生在「开启 AI 改写开关」与「预览提示词窗口点重新改写」两个时机。
  // 开始生成绝不触发改写、绝不排队等待：改写进行中→仅卡片提示，本次点击不记录，
  // 改写完成后由用户手动点击开始；改写未成功也不阻塞生成（沿用本地六段式提示词）。
  if (jvSw.apiEnabled && jvSw.autoPrompt && jvSw._rewritePipeline) {
    return jvCenterNote(jvSwEV('正在 AI 改写提示词，请稍候… 改写完成后请再点击「开始生成」',
      'AI rewrite in progress… please click Generate again after it finishes'), 3400);
  }
  if (jvSw.apiEnabled && !jvSw.autoPrompt) {
    if (jvSw.refs.some(r => !jvSw.roleDescs[r.path])) {
      jvSwSetProgress(1, jvSwEV('正在识别参考图角色外观', 'Detecting character appearance'));
      await jvSwAnalyzeRole(false);
    }
    if (!isAvatar && jvSw.vid && (!jvSw.targetDesc || jvSw.vidDescForPath !== jvSw.vid.path)) {
      jvSwSetProgress(2, jvSwEV('正在识别原片人物', 'Detecting source person'));
      await jvSwAnalyzeTarget(false);
    }
  }
  jvSwSyncPinUI();
  // 默认用本地完整六段式生成；AI 只改写 detailed_description 段，其余五段保持本地默认格式。
  const payload = jvSwBuildPayload(true);
  const isMotion = payload.pane === 'remake';
  if (jvSw.cfgMode === 'auto' && !(isAvatar ? jvSw.installed.anyRef2va : jvSw.installed.anyViggleSwap)) {
    if (typeof jvConfirm === 'function') {
      const ok = await jvConfirm({ title: jvSwEV('推荐模型未安装', 'Recommended models missing'), message: isAvatar
        ? jvSwEV('当前未检测到 Ref2VA 底模，数字人需要它来从静态人像与音频生成对口型表演。是否先去模型管理下载推荐模型？', 'No Ref2VA checkpoint found; the talking avatar needs it to generate lip-synced performance from a still image and audio. Download the recommended models first?')
        : (isMotion
          ? jvSwEV('当前未检测到 Viggle 换人底模，动作迁移可能失败。是否先去模型管理下载推荐模型？', 'No Viggle replacement checkpoint found; motion transfer may fail. Download the recommended models first?')
          : jvSwEV('当前未检测到 Viggle 换人底模，生成可能失败。是否先去模型管理下载推荐模型？', 'No Viggle replacement checkpoint found; generation may fail. Download the recommended models first?')), confirmText: jvSwEV('去下载', 'Download'), cancelText: jvSwEV('仍然生成', 'Generate anyway') });
      if (ok) { jvSwTimerStop(true); return jvSwJumpGetModels(); }
    }
  }
  // 仅数字人自动选模时若本机一个加速 LoRA 都没装，生成前给一次明确提示；手动模式与其它玩法不提示。
  if (isAvatar && jvSw.cfgMode !== 'manual' && !(jvSw.installed?.accelLoras || []).length && typeof jvConfirm === 'function') {
    const ok = await jvConfirm({
      title: jvSwEV('未检测到加速 LoRA', 'No acceleration LoRA found'),
      message: jvSwEV('数字人自动选模未检测到 4 步 / 6 步 / 8 步加速 LoRA，本次将按默认步数出片，耗时较长。是否先去模型管理下载 4 步加速 LoRA？',
        'No 4-step / 6-step / 8-step acceleration LoRA is installed for automatic avatar selection. This run will use the default step count and take longer. Download a 4-step LoRA first?'),
      confirmText: jvSwEV('去下载', 'Download'), cancelText: jvSwEV('仍然生成', 'Generate anyway')
    });
    if (ok) { jvSwTimerStop(true); return jvSwJumpGetAccelLora(); }
  }
  const genBtn = jvSwEl('jvSwGenBtn');
  if (genBtn) { genBtn.disabled = true; genBtn.textContent = jvSwEV('⏳ 提交中...', '⏳ Submitting…'); }
  jvSw.submitting = true;
  jvSwSetBarState('running');
  jvSwEl('jvSwProgFill') && (jvSwEl('jvSwProgFill').style.width = '0%');
  const progLog0 = jvSwEl('jvSwProgLog'); if (progLog0) progLog0.textContent = '';
  const progTime0 = jvSwEl('jvSwProgTime'); if (progTime0) progTime0.textContent = '';
  const logBox = jvSwPaneEl('jvSwLogBody');
  if (logBox) { logBox.textContent = ''; logBox.dataset.len = '0'; }
  jvSw.paneLogs[jvSw.curPane] = '';
  jvSw.taskPane = jvSw.curPane;
  jvSw.lastPayload = payload;
  jvSw.doneName = '';
  jvSw.runningPhase = '';
  jvSw.logStatus = null;
  jvSwSetProgress(0, jvSwEV('正在生成', 'Generating'));
  jvSwClearOutput();
  jvSwEl('jvSwOutEmpty')?.classList.add('jv-sw-hidden');
  jvSwEl('jvSwPvWrap')?.classList.remove('jv-sw-hidden');
  jvSwEl('jvSwPvHint')?.classList.remove('jv-sw-hidden');
  jvSwEl('jvSwPvBitmap')?.classList.add('hidden');
  jvSw.pvOpen = true;
  jvSwSyncPinUI();
  try {
    const resp = await apiJson('/api/generate/swap', { method: 'POST', body: JSON.stringify(payload) });
    jvSwTimerStart(); // 与后端 start_task 起点对齐，不含前置识别/改写耗时
    jvSw.runSeq = Number(resp?.run_seq) || 0;
    jvSw.running = true;
    jvSw.submitting = false;
    // 顶栏「打开正在生成的视窗」会读 jv_gw_task；写入真实 swap 任务信息，
    // 避免独立生成窗沿用上一次视频生成的 5s / 整段直出参数。
    try {
      const _clipDur = jvSwClipDuration();
      localStorage.setItem('jv_gw_task', JSON.stringify({
        ts: Date.now(), kind: 'swap', pane: payload.pane || 'swap',
        payload: { ...payload, clip_duration: _clipDur },
        seconds: _clipDur, aspect: jvSw.aspect, mp: jvSw.res,
        submode: payload.swap_engine || 'viggle_swap'
      }));
    } catch {}
    if (typeof startTaskWatch === 'function') startTaskWatch();
    jvSwAttachLogSse();
    jvSwSyncStatus();
    jvSwRefreshLogInfo();
    const paneLabelZh = payload.pane === 'avatar' ? '数字人' : (isMotion ? '动作迁移' : '人物替换');
    const paneLabelEn = payload.pane === 'avatar' ? 'Avatar' : (isMotion ? 'Motion transfer' : 'Character replacement');
    jvSwAppendLog(`[${jvSwEV('提交', 'Submit')}] ${jvSwEV(`已在本窗口启动${paneLabelZh}任务（线性预览 · 4× 最高清晰度）`, `${paneLabelEn} started (linear preview, 4x quality)`)}`);
    jvSwAppendLog(`[${jvSwEV('参数', 'Params')}] ${jvSwEV('底模', 'Checkpoint')}=${payload.checkpoint} · ${jvSwEV('音频', 'Audio')}=${payload.audio_mode} · ${jvSwEV('步数', 'Steps')}=${payload.steps || jvSwEV('自动', 'Auto')} · ${jvSwEV('画面', 'Canvas')}=${payload.size || (payload.aspect + '/' + payload.mp)} · ${jvSwEV('时长', 'Duration')}=${payload.duration_mode === 'full' ? jvSwEV('完整视频', 'Full') : jvSwEV('5秒试片', '5s Test')} · ${jvSwEV('提示词', 'Prompt')}=${jvSwEV(jvSw.autoPrompt ? '六段式' : '简短', jvSw.autoPrompt ? 'Six-section' : 'Short')}`);
    if (typeof loadGallery === 'function') loadGallery();
  } catch (err) {
    jvSw.running = false;
    jvSw.submitting = false;
    jvSw.runSeq = 0;
    jvSw.taskPane = '';
    jvSw.doneName = '';
    jvSwTimerStop(true);
    jvSwSyncStatus();
    jvSwClearOutput();
    const errMsg = err?.message || String(err || '');
    jvSwSetProgress(0, jvSwEV('提交失败：', 'Submit failed: ') + errMsg);
    jvSwEl('jvSwStatusDot') && (jvSwEl('jvSwStatusDot').className = 'jv-sw-status-dot error');
    jvSwAppendLog('[Error] ' + errMsg, jvSw.curPane);
    if (typeof toast === 'function') toast(jvSwEV('提交生成失败：', 'Failed to start generation: ') + errMsg);
  }
}
async function jvSwAskReset() {
  // 其他玩法顶部重置按钮以当前玩法标签为准；视频续写不经过 jvSw.curPane。
  const isExtend = (window.stSpCurPane || jvSw.curPane) === 'extend';
  if (isExtend ? !!window.jvEx?.running : !!jvSw.running) {
    return toast(jvSwEV('正在生成中，请先等待完成或取消任务', 'Generation in progress; wait or cancel first'));
  }
  const ok = await jvConfirm(jvSwEV('重置本页', 'Reset Page'),
    jvSwEV('是否清空所有参数并恢复初始状态？已生成的作品文件不会被删除。', 'Clear all parameters and restore defaults? Generated output files will not be deleted.'),
    jvSwEV('确定重置', 'Reset'), jvSwEV('取消', 'Cancel'));
  if (ok) jvSwResetAll();
}
function jvSwResetAll() {
  const pane = window.stSpCurPane || jvSw.curPane;
  if (pane === 'extend' ? !!window.jvEx?.running : !!jvSw.running) {
    return toast(jvSwEV('正在生成中，请先等待完成或取消任务', 'Generation in progress; wait or cancel first'));
  }
  if (pane === 'extend' && typeof jvExReset === 'function') {
    if (jvSw.taskPane === 'extend') {
      jvSw.taskPane = '';
      if (window.__jvSwLogSse) { try { window.__jvSwLogSse.close(); } catch {} window.__jvSwLogSse = null; }
    }
    return jvExReset();
  }
  const fresh = jvSwDefaultPaneState(pane);
  jvSw.paneState[pane] = fresh;
  jvSw.paneLogs[pane] = '';
  if (jvSw.taskPane === pane) jvSw.taskPane = '';
  if (window.__jvSwLogSse && jvSw.taskPane === '') {
    try { window.__jvSwLogSse.close(); } catch {}
    window.__jvSwLogSse = null;
  }
  jvSwRestorePaneState(pane, fresh);
  jvSwTimerStop(true);
  jvSwSetProgress(0);
  jvSwDetectHardware();
  jvSwFillManualSelects();
  jvSwApiSyncEnabled();
  jvSwClosePromptPreview();
}
window.jvSwRenderRefs = jvSwRenderRefs;

/* ---- 7. 监听 SSE 日志 + 任务状态（不依赖独立生成窗口） ---- */
function jvSwStartPolling() {
  if (window.__jvSwPollStarted) return;
  window.__jvSwPollStarted = true;
  setInterval(() => {
    const taskPane = jvSw.taskPane || jvSw.curPane;
    const active = taskPane === jvSw.curPane;
    const target = active ? jvSw : jvSw.paneState[taskPane];
    if (!target || !target.running) return;
    apiJson('/api/task').then(st => {
      if (!st || !target.running) return;
      // 只跟踪本次提交的任务，避免把启动前的空状态或历史任务误判为「本次完成」
      if (!target.runSeq || Number(st.run_seq) !== target.runSeq) {
        if (st.running && Number(st.run_seq)) {
          target.runSeq = Number(st.run_seq);
          target.logStatus = st;
          if (active) jvSwTimerRender();
        }
        return;
      }
      target.logStatus = st;
      if (active) jvSwTimerRender();
      if (st.running) {
        const pct = st.progress_pct > 0 ? Math.round(st.progress_pct) : 0;
        target.runningPhase = st.phase_label || jvSwEV('加载模型', 'Loading models');
        if (active) {
          jvSwSetProgress(pct, jvSwEV('正在生成', 'Generating'));
          jvSwRefreshLogInfo();
        }
        return;
      }
      target.running = false;
      target.runningPhase = '';
      if (active) jvSwTimerStop();
      else {
        target.timerFrozenSec = Number(st.elapsed_sec);
        target.timerStartedAt = 0;
      }
      if (window.__jvSwLogSse) { try { window.__jvSwLogSse.close(); } catch {} window.__jvSwLogSse = null; }
      if (active) jvSwSyncStatus();
      if (st.last_error) {
        if (active) {
          jvSwSetProgress(0, jvSwEV('生成失败：', 'Generation failed: ') + st.last_error);
          jvSwEl('jvSwStatusDot') && (jvSwEl('jvSwStatusDot').className = 'jv-sw-status-dot error');
          jvSwAppendLog('[Failed] ' + st.last_error, taskPane);
          jvSwClearOutput();
          jvSwRefreshLogInfo();
        } else {
          target.outUrl = '';
          target.doneName = '';
          jvSwAppendLog('[Failed] ' + st.last_error, taskPane);
        }
      } else {
        const lr = st.last_result || {};
        const name = lr.name || st.run_meta?.out_name || (lr.path ? String(lr.path).split(/[\\/]/).pop() : '');
        const url = lr && (lr.url || (name ? '/gallery/' + encodeURIComponent(name) : ''));
        target.doneName = name;
        if (active) {
          jvSwSetProgress(100, jvSwEV('已完成', 'Done') + (name ? ' · ' + name : ''));
          jvSwEl('jvSwPvWrap')?.classList.add('jv-sw-hidden');
          jvSwEl('jvSwOutEmpty')?.classList.add('jv-sw-hidden');
          jvSwAppendLog('[Done] ' + (st.elapsed_text || jvSwEV('任务完成', 'Task completed')), taskPane);
          jvSwAppendLog(jvSwMediaInfoText(), taskPane);
          jvSwRefreshLogInfo();
          if (url) jvSwShowOutput(url);
          else jvSwClearOutput();
        } else {
          target.outUrl = url || '';
          target.progress = 100;
          jvSwAppendLog('[Done] ' + (st.elapsed_text || jvSwEV('任务完成', 'Task completed')), taskPane);
        }
        // 人物替换成片同样要进「最后生成作品」「历史记录」「资产库」，并同步同源其他窗口。
        if (typeof stRefreshGalleryAndAssets === 'function') {
          stRefreshGalleryAndAssets().then(() => stBroadcastGalleryUpdate()).catch(() => {});
        }
      }
      if (active) jvSwSyncStatus();
    }).catch(() => {});
  }, 900);
}

/* ---- 8. 与旧入口的桥接（标签切换 / 上传 / 状态刷新） ---- */
/* 人物替换与动作迁移是两个独立玩法页：参数、上传素材、成品视频、日志各自保存一份快照，
   切换标签时整页保存/恢复，互不通用（与其他玩法页各自独立的行为一致）。 */
const JV_SW_STATE_KEYS = [
  'cfgMode', 'tier', 'assetType', 'dur', 'aspect', 'res', 'custW', 'custH',
  'autoPrompt', 'apiEnabled', 'useAiRewrite', 'manual', 'roleDesc', 'roleDescs', 'targetDesc',
  'descForPath', 'vidDescForPath', 'refs', 'vid', 'outUrl', 'doneName', 'pinFrame', 'pinImage', 'audio',
  'running', 'runningPhase', 'runSeq', 'logStatus', 'lastPayload',
  'timerStartedAt', 'timerFrozenSec', 'alignUrl', 'alignInfo', 'trimMode', 'alignEpoch', 'pvOpen',
  '_retrying', '_apiForm'
];
const JV_SW_INPUT_IDS = [
  'jvSwCfgModeSel', 'jvSwManualCkpt', 'jvSwManualTe', 'jvSwManualLora', 'jvSwPreloadCodecs', 'jvSwNeg', 'jvSwSteps', 'jvSwCfg',
  'jvSwSampler', 'jvSwShift', 'jvSwSeed', 'jvSwWinMode', 'jvSwAutoSeg',
  'jvSwCustW', 'jvSwCustH', 'jvSwApiEnable', 'jvSwApiProvider', 'jvSwApiModel',
  'jvSwApiModelCustom', 'jvSwApiBase', 'jvSwApiKey'
];
function jvSwDefaultPaneState(pane) {
  const d = jvSw.paneDefaults[pane] || jvSw.paneDefaults.swap;
  return {
    cfgMode: 'auto', tier: jvSw.tier, assetType: 'portrait', dur: 'preview_5s',
    aspect: d.aspect, res: d.res, custW: 736, custH: 1312,
    autoPrompt: true, apiEnabled: !!jvSw.apiEnabled, useAiRewrite: false, manual: { engine: pane === 'avatar' ? 'ref2va' : 'viggle_swap', ckpt: 'auto', te: '', lora: 'none' },
    roleDesc: '', roleDescs: {}, targetDesc: '', descForPath: '', vidDescForPath: '',
    refs: [], vid: null, outUrl: '', doneName: '', running: false, runningPhase: '',
    pinFrame: false, pinImage: null, audio: null,
    runSeq: 0, logStatus: null, lastPayload: null, timerStartedAt: 0, timerFrozenSec: null,
    alignUrl: '', alignInfo: null, trimMode: 'aligned', alignEpoch: 0, pvOpen: false,
    promptText: jvSwDefaultPromptFor(pane),
    inputs: {
      jvSwCfgModeSel: 'auto', jvSwManualCkpt: 'auto', jvSwManualTe: '', jvSwManualLora: 'none', jvSwPreloadCodecs: '', jvSwNeg: '',
      jvSwSteps: 0, jvSwCfg: 1, jvSwSampler: 'auto', jvSwShift: '', jvSwSeed: -1,
      jvSwWinMode: 'auto', jvSwAutoSeg: true, jvSwCustW: 736, jvSwCustH: 1312
    },
    logText: '暂无运行日志。', progress: 0, logOpen: false,
    promptOpen: false, promptPreviewText: ''
  };
}
function jvSwSnapshotPane(pane) {
  const st = {};
  for (const k of JV_SW_STATE_KEYS) {
    st[k] = (k === 'manual' || k === 'roleDescs') ? { ...(jvSw[k] || {}) } : jvSw[k];
  }
  st.promptText = jvSwSyncPromptMirror();
  st.inputs = {};
  for (const id of JV_SW_INPUT_IDS) {
    const el = jvSwEl(id);
    if (!el) continue;
    st.inputs[id] = el.type === 'checkbox' ? !!el.checked : el.value;
  }
  st.logText = jvSw.paneLogs[pane] !== undefined ? jvSw.paneLogs[pane] : (jvSwPaneEl('jvSwLogBody')?.textContent || '暂无运行日志。');
  st.progress = Number((jvSwEl('jvSwProgFill')?.style.width || '0').replace('%', '')) || 0;
  st.logOpen = !jvSwPaneEl('jvSwLogPanel')?.classList.contains('jv-sw-hidden');
  st.promptOpen = !jvSwPaneEl('jvSwPromptModal')?.classList.contains('jv-sw-hidden');
  st.promptPreviewText = jvSwPaneEl('jvSwPromptPreview')?.textContent || '';
  st.promptStatusKind = jvSwPaneEl('jvSwPromptStatus')?.classList.contains('busy') ? 'busy'
    : (jvSwPaneEl('jvSwPromptStatus')?.classList.contains('warn') ? 'warn'
      : (jvSwPaneEl('jvSwPromptStatus')?.classList.contains('ok') ? 'ok' : ''));
  st.promptStatusText = jvSwPaneEl('jvSwPromptStatusText')?.textContent || '';
  st.pvOpen = !jvSwEl('jvSwPvWrap')?.classList.contains('jv-sw-hidden');
  return st;
}
function jvSwApplyLeftPaneUi() {
  const isAvatar = jvSw.curPane === 'avatar';
  const en = window.I18n?.language === 'en';
  const lbl = jvSwEl('jvSwSrcLbl'), hint = jvSwEl('jvSwSrcHint');
  const box = jvSwEl('jvSwSrcBox');
  if (lbl) lbl.textContent = isAvatar ? (en ? 'Audio' : '音频') : (en ? 'Source video' : '视频原片');
  if (hint) hint.textContent = isAvatar
    ? (en ? 'Upload audio; reused 1:1 and driving lip-sync. Clear vocals or full music recommended.' : '上传音频，1:1 复用并驱动口型同步。推荐清晰人声或完整配乐')
    : (en ? 'Upload the source video for shots, motion and audio. Match the reference aspect ratio.' : '上传原片视频，提供镜头、动作、表情与原声。推荐与参考图同比例的清晰片段');
  if (box) {
    box.dataset.drop = isAvatar ? 'jvSwAudio' : 'jvSwVid';
    box.dataset.dropAccept = isAvatar ? 'audio/*' : 'video/*';
    box.dataset.dropHint = isAvatar ? '松手导入音频' : '松手导入视频原片';
  }
  const outLbl = jvSwEl('jvSwOutLbl'), pinHint = jvSwEl('jvSwPinHint');
  if (outLbl) outLbl.textContent = I18n.t(isAvatar ? 'sp.pinLabelRecommended' : 'sp.pinLabelOptional');
  if (pinHint) pinHint.textContent = I18n.t(isAvatar ? 'sp.pinHintRecommended' : 'sp.pinHintOptional');
  if (typeof jvSwFillManualSelects === 'function') jvSwFillManualSelects();
}
function jvSwRestoreVideoDom() {
  jvSwApplyLeftPaneUi();
  const isAvatar = jvSw.curPane === 'avatar';
  const v = jvSwEl('jvSwSrcVideo'), a = jvSwEl('jvSwSrcAudio'), badge = jvSwEl('jvSwSrcRes');
  const src = isAvatar ? (jvSw.audio?.url || '') : (jvSw.vid?.url || '');
  if (v) {
    v.pause();
    if (!isAvatar && src) {
      v.classList.remove('jv-sw-hidden');
      v.src = src; v.muted = true; v.loop = true; v.load(); v.play().catch(() => {});
      jvSwBindResBadge(badge, v, true);
    } else {
      v.removeAttribute('src'); v.classList.add('jv-sw-hidden'); v.load();
    }
  }
  if (a) {
    a.pause();
    if (isAvatar && src) { a.src = src; a.classList.remove('jv-sw-hidden'); }
    else { a.removeAttribute('src'); a.classList.add('jv-sw-hidden'); }
  }
  jvSwEl('jvSwSrcEmpty')?.classList.toggle('jv-sw-hidden', !!src);
  jvSwEl('jvSwSrcActs')?.classList.toggle('jv-sw-hidden', !src);
  if (badge) {
    const init = jvSwResLabel(jvSw.vid?.meta?.width, jvSw.vid?.meta?.height, true);
    if (init) { badge.textContent = init; badge.classList.remove('jv-sw-hidden'); }
    else badge.classList.add('jv-sw-hidden');
  }
  jvSwSyncAlignBtn();
}
function jvSwRestoreOutputDom() {
  const b = jvSwEl('jvSwOutVideo'), badge = jvSwEl('jvSwOutRes');
  const url = jvSw.outUrl || '';
  if (b) {
    b.pause();
    if (url) {
      b.src = url; b.muted = true; b.loop = false; b.controls = true; b.load();
      jvSwBindResBadge(badge, b, true);
      b.classList.remove('jv-sw-hidden');
    } else {
      b.removeAttribute('src'); b.classList.add('jv-sw-hidden'); b.load();
    }
  }
  jvSwEl('jvSwOutEmpty')?.classList.toggle('jv-sw-hidden', !!url);
  jvSwEl('jvSwOutActs')?.classList.toggle('jv-sw-hidden', !url);
  const pvWrap = jvSwEl('jvSwPvWrap'), pvHint = jvSwEl('jvSwPvHint');
  if (!url) {
    badge?.classList.add('jv-sw-hidden');
    // 正在生成的页签切回来时按 running 状态恢复线性预览窗，不被首帧钉帧图顶替
    const pvOpen = !!jvSw.running || !!jvSw.pvOpen;
    pvWrap?.classList.toggle('jv-sw-hidden', !pvOpen);
    pvHint?.classList.toggle('jv-sw-hidden', !pvOpen);
  } else {
    pvWrap?.classList.add('jv-sw-hidden');
    pvHint?.classList.remove('jv-sw-hidden');
    jvSwSyncPlay(true);
  }
  jvSwSyncPinUI();
}
function jvSwRestorePaneState(pane, st) {
  jvSw.curPane = pane;
  jvSwCloseAllFloats();
  const s = st || jvSwDefaultPaneState(pane);
  for (const k of JV_SW_STATE_KEYS) {
    if (s[k] === undefined) continue;
    jvSw[k] = (k === 'manual' || k === 'roleDescs') ? { ...(s[k] || {}) } : s[k];
  }
  jvSw.pinFrame = !!jvSw.pinImage;
  for (const id of JV_SW_INPUT_IDS) {
    const el = jvSwEl(id), v = s.inputs?.[id];
    if (!el || v === undefined) continue;
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = v;
  }
  jvSwSetPromptText(s.promptText || jvSwDefaultPromptFor(pane));
  const rich = jvSwPromptRich();
  if (rich) rich.setAttribute('data-placeholder', pane === 'avatar'
    ? jvSwEV('描述数字人的口型与表情… 输入 @ 引用素材，画面取自 <Picture 1>，声音取自 <Audio 1>', 'Describe lip-sync and expressions… use @ to reference assets; visuals from <Picture 1>, audio from <Audio 1>')
    : pane === 'remake'
      ? jvSwEV('描述动作与运镜… 输入 @ 引用素材，画面人物与背景取自 <Picture 1>', 'Describe motion and camera… use @ to reference assets; character and setting from <Picture 1>')
      : jvSwEV('描述你想怎么替换角色… 输入 @ 引用素材，多人可写「图1换左边的角色，图2换蓝衣服的角色」', 'Describe how to replace the character… use @ to reference assets'));
  document.querySelectorAll('#jvSwPopAssetType .jv-sw-opt[data-val]').forEach(o => o.classList.toggle('active', o.dataset.val === jvSw.assetType));
  document.querySelectorAll('#jvSwPopDur .jv-sw-opt').forEach(o => o.classList.toggle('active', o.dataset.val === jvSw.dur));
  document.querySelectorAll('#jvSwRatioGrid .jv-sw-ratio').forEach(b => b.classList.toggle('active', b.dataset.val === jvSw.aspect));
  document.querySelectorAll('#jvSwResGrid .jv-sw-res').forEach(b => b.classList.toggle('active', b.dataset.val === jvSw.res));
  jvSwEl('jvSwCfgAuto')?.classList.toggle('jv-sw-hidden', jvSw.cfgMode !== 'auto');
  jvSwEl('jvSwCfgManual')?.classList.toggle('jv-sw-hidden', jvSw.cfgMode !== 'manual');
  const isCust = jvSw.aspect === 'custom';
  jvSwEl('jvSwResTitle')?.classList.toggle('jv-sw-hidden', isCust);
  jvSwEl('jvSwResGrid')?.classList.toggle('jv-sw-hidden', isCust);
  jvSwEl('jvSwCustTitle')?.classList.toggle('jv-sw-hidden', !isCust);
  jvSwEl('jvSwCustRow')?.classList.toggle('jv-sw-hidden', !isCust);
  jvSwEl('jvSwAutoPromptBtn')?.classList.toggle('active-pill', !!jvSw.autoPrompt);
  const getBtn = jvSwEl('jvSwGetModelBtn');
  if (getBtn) getBtn.textContent = jvSwEV(
    pane === 'remake' ? '获取动作迁移模型' : (pane === 'avatar' ? '获取数字人模型' : '获取模型'),
    pane === 'remake' ? 'Get motion models' : (pane === 'avatar' ? 'Get avatar models' : 'Get models'));
  jvSwSyncCustInputs();
  jvSwRestoreVideoDom();
  jvSwRestoreOutputDom();
  jvSwRenderRefs();
  const lb = jvSwPaneEl('jvSwLogBody');
  const logText = jvSw.paneLogs[pane] || s.logText || '暂无运行日志。';
  if (lb) {
    lb.textContent = logText;
    lb.dataset.len = String(logText.length);
    lb.scrollTop = lb.scrollHeight;
  }
  jvSwPaneEl('jvSwLogPanel')?.classList.toggle('jv-sw-hidden', !s.logOpen);
  const pv = jvSwPaneEl('jvSwPromptPreview');
  if (pv) pv.textContent = s.promptPreviewText || '';
  jvSwPaneEl('jvSwPromptModal')?.classList.toggle('jv-sw-hidden', !s.promptOpen);
  jvSwRestorePromptStatus(s);
  jvSwSetProgress(s.progress || 0);
  if (jvSw.running && !window.__jvSwTimer) window.__jvSwTimer = setInterval(jvSwTimerRender, 500);
  jvSwTimerRender();
  jvSwSyncAutoSeg();
  jvSwSyncToolLabels();
  jvSwSyncStatus();
  jvSwRefreshLogInfo();
  document.querySelectorAll('.jv-sw-pop').forEach(p => p.classList.add('jv-sw-hidden'));
}
function jvSwApplyPaneMode(pane) {
  pane = ['remake', 'avatar'].includes(pane) ? pane : 'swap';
  const prev = jvSw.curPane || 'swap';
  if (prev === pane) {
    jvSwSyncToolLabels();
    jvSwSyncStatus();
    return;
  }
  jvSw.paneState[prev] = jvSwSnapshotPane(prev);
  const st = jvSw.paneState[pane] || jvSwDefaultPaneState(pane);
  jvSw.paneState[pane] = st;
  jvSwRestorePaneState(pane, st);
}
function jvSwOnTabChange(pane) {
  // 未开放门禁页不改动已开放玩法的成品预览与钉帧状态
  if (!ST_WIP_OPEN_PANES.includes(pane)) return;
  if (pane === 'extend') { if (typeof jvExOnTabChange === 'function') jvExOnTabChange(); return; }
  jvSwApplyPaneMode(pane);
  jvSwDetectHardware();
  jvSwSyncStatus();
}

