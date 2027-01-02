/* =========================================================================
   新手模式（一页式智能视频工作台）
   仅依赖 VideoGenReq + /api/preview-cmd + /api/generate/video + 现有任务监控。
   素材库与「视频续写」样式一致但状态完全独立。
   ========================================================================= */
const JV_NB_ASPECTS = ['16:9', '9:16', '4:3', '3:4', '1:1'];
const JV_NB_ASPECT_NUM = { '16:9': 16 / 9, '9:16': 9 / 16, '4:3': 4 / 3, '3:4': 3 / 4, '1:1': 1 };
const JV_NB_ASSET_LIMIT = { image: 12, video: 3, audio: 3 };
const JV_NB_ASSET_MAX = 12;
const JV_NB_08_SIZE = { '16:9': '1216x672', '9:16': '672x1216', '1:1': '896x896', '4:3': '1056x800', '3:4': '800x1056' };
const JV_NB_ASSET_ICONS = {
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="M4 17l5-5 3 3 3-3 5 5"/></svg>',
  video: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3V9Z"/></svg>',
  audio: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10.4 15.4V9.4l5.4-1.1v5.9"/><circle cx="8.6" cy="15.4" r="1.8"/><circle cx="14" cy="14.2" r="1.8"/></svg>'
};
const JV_NB_ASSET_PREFIX = { image: 'Picture', video: 'Video', audio: 'Audio' };
const JV_NB_FIX_KEYS = ['checkpoint', 'lora', 'lora2', 'lora2_strength', 'lora_mode', 'steps', 'cfg', 'sampler', 'knots', 'shift', 'window_mode', 'window_frames', 'window_overlap', 'mp', 'dwd_adapter', 'step_cache', 'spark_mode'];
const JV_NB_EXAMPLES = {
  t2v: [
    { zh: '一只穿黄色雨衣的橘猫走在雨夜霓虹街道上，地面倒映灯光，镜头缓慢跟随，电影感光影', en: 'An orange cat in a yellow raincoat walks through a neon-lit street at night, reflections on wet pavement, slow tracking shot, cinematic lighting' },
    { zh: '航拍镜头掠过金色麦田，微风让麦浪层层起伏，远处雪山映着日出金光，画面开阔治愈', en: 'Aerial drone shot gliding over golden wheat fields rippling in the breeze, snow-capped mountains and sunrise in the distance, vast and serene' },
    { zh: '微距特写一滴水珠落在红色玫瑰花瓣上，花瓣缓缓舒展绽放，晨光柔和，背景奶油般虚化', en: 'Macro close-up of a water droplet landing on a red rose petal, petals slowly blooming, soft morning light and creamy bokeh' }
  ],
  fl2v: [
    { zh: '镜头从首帧自然平滑地推进到尾帧，光影柔和变化，云层与树叶随微风缓慢流动，画面稳定连贯', en: 'Smooth continuous camera push-in from the first frame to the last, gentle light transition, clouds and leaves drifting softly in the breeze, stable and coherent' },
    { zh: '画面主体从首帧姿态自然过渡到尾帧姿态，动作流畅真实，镜头轻微环绕，保持光影一致', en: 'The subject naturally transitions from the first frame pose to the last frame pose, fluid realistic motion, subtle orbit camera, consistent lighting' },
    { zh: '花瓣从闭合到完全盛开的延时摄影，细节清晰，色彩自然过渡，柔和自然光', en: 'Time-lapse of flower petals opening from closed bud to full blossom, crisp detail, natural color shift, soft natural light' }
  ],
  ref2v: [
    { zh: '让 <Picture 1> 中的角色坐在阳光明媚的咖啡馆窗边自然交谈，表情生动，镜头缓慢推进', en: 'Let the character in <Picture 1> chat naturally by a sunlit cafe window, lively expressions, gentle camera push-in' },
    { zh: '参考 <Video 1> 的动作与镜头节奏，让画面主体完成流畅的运动表演，保持角色外观一致', en: 'Following the motion and pacing of <Video 1>, have the subject perform a fluid movement while keeping appearance consistent' },
    { zh: '以 <Picture 1> 为主体，在城市屋顶奔跑跳跃，动作干净利落，电影级动态跟拍镜头', en: 'With the subject from <Picture 1> sprinting and leaping across city rooftops, crisp motion, cinematic dynamic tracking shot' }
  ]
};
const JV_NB_PROMPT_META = {
  t2v: {
    ph: { zh: '描述你想要的画面… 例如：一只白色萨摩耶在雪地林间奔跑，雪花飞溅，阳光穿过树枝，镜头侧面跟拍…', en: 'Describe your video… e.g. A white Samoyed running through a snowy forest, snow spraying, sunlight filtering through branches, side tracking shot…' },
    tip: { zh: '描述画面主体、动作、场景、光线与镜头运动即可；可中英文混写。', en: 'Describe subject, motion, scene, lighting and camera movement — Chinese or English both work.' }
  },
  fl2v: {
    ph: { zh: '描述首帧到尾帧之间的运动与变化… 例如：镜头缓慢拉远，女孩抬头望向天空，发丝随风轻摆…', en: 'Describe motion between the first and last frame… e.g. camera slowly pulls back as she looks up at the sky…' },
    tip: { zh: '点击媒体图标打开首尾帧面板，仅使用首帧 / 尾帧图像作为参考，尾帧可选。', en: 'Click the media icon to open the first/last frame panel; only the first and last frame images are used, and the last frame is optional.' }
  },
  ref2v: {
    ph: { zh: '描述参考素材如何出演… 输入 @ 或点素材标签插入引用，例如：让 <Picture 1> 的角色走进热闹的夜市…', en: 'Describe how references are used… type @ or click a tag, e.g. have the character in <Picture 1> walk into a lively night market…' },
    tip: { zh: '点击素材标签（Picture N / Video N / Audio N）或输入 @ 插入引用；不写标签时可按「仅注入引用」开关决定。', en: 'Click a tag chip or type @ to insert a reference; the "Only referenced" toggle controls unreferenced assets.' }
  }
};

window.jvNb = {
  mode: 't2v',
  prompt: '',
  assets: [],
  // 三种玩法各自的提示词与素材仓库：prompt/assets 是「当前模式」的工作副本，
  // 切换玩法时由 jvNbSetMode 存回/取出，实现互不污染、切回可恢复。
  modeState: { t2v: null, fl2v: null, ref2v: null },
  onlyRef: true,
  mediaOpen: false,
  customMode: false,
  configMode: 'auto',
  priority: 'speed',
  priorityAuto: true,
  custom: { checkpoint: 'auto', text_encoder: '', vae: '', lora: 'auto' },
  seconds: 5,
  aspect: '16:9',
  quality: '1.0',
  cfgMode: 'auto',
  cfgManual: 1.0,
  stepsMode: 'auto',
  stepsManual: 0,
  silent: false,
  audioStyle: 'ambient',
  negPrompt: '',
  autoSeg: true,
  seed: -1,
  missingModels: [],
  openCapMenu: '',
  hw: { vram: 0, ram: 0, gpuCc: 0, gpuName: '' },
  plan: null,
  planLoading: false,
  planDirty: false,
  planSeq: 0,
  planTimer: null,
  planKey: '',
  planError: '',
  running: false,
  submitting: false,
  cancelling: false,
  runSeq: 0,
  status: 'idle',
  statusMsg: '',
  progressPct: 0,
  progressText: '',
  elapsedText: '',
  lastLogLine: '',
  outUrl: '',
  outName: '',
  history: [],
  curHistIdx: -1,
  lastPromptKey: { t2v: -1, fl2v: -1, ref2v: -1 },
  autoFixNote: '',
  initialized: false
};

function jvNbEl(id) { return document.getElementById(id); }
function jvNbEV(zh, en) { return (window.I18n?.language === 'en') ? en : zh; }
// 玩法级舞台状态仓库：stageOut=该玩法最近一次成品 {url,name}；stageClosed=用户手动关闭预览。
function jvNbModeStage(mode) {
  const m = mode || jvNb.mode;
  const ms = (jvNb.modeState = jvNb.modeState || { t2v: null, fl2v: null, ref2v: null });
  if (!ms[m] || typeof ms[m] !== 'object') ms[m] = {};
  return ms[m];
}
function jvNbCloseStageVideo() {
  jvNbModeStage().stageClosed = true;
  jvNbRenderStage();
}
function jvNbT(key, fallbackZh) {
  const v = window.I18n?.t ? I18n.t(key) : '';
  return (v && v !== key) ? v : fallbackZh;
}
function jvNbKind(m) {
  const t = m?.media_type || '';
  if (t === 'video') return 'video';
  if (t === 'audio') return 'audio';
  return 'image';
}
function jvNbAssetTag(a) {
  const k = jvNbKind(a);
  const n = jvNb.assets.filter(x => jvNbKind(x) === k).findIndex(x => x.path === a.path) + 1;
  return `${JV_NB_ASSET_PREFIX[k]} ${Math.max(1, n)}`;
}
function jvNbFrames(sec) {
  const s = Math.max(0.5, Number(sec) || 5);
  return 17 * Math.max(1, Math.round((s * 24 - 5) / 17)) + 5;
}
function jvNbOnlyRefOn() { return jvNbEl('jvNbOnlyRef')?.checked !== false; }
function jvNbReferencedAssets() {
  const text = String(jvNb.prompt || '');
  const out = [];
  for (const k of ['image', 'video', 'audio']) {
    const re = new RegExp(`<\\s*${JV_NB_ASSET_PREFIX[k]}\\s*(\\d+)\\s*>`, 'gi');
    let m;
    while ((m = re.exec(text))) {
      const n = Number(m[1]);
      const same = jvNb.assets.filter(x => jvNbKind(x) === k);
      const hit = same[n - 1];
      if (hit && !out.some(x => x.path === hit.path)) out.push(hit);
    }
  }
  return out;
}
function jvNbModeAssets() {
  if (jvNb.mode === 't2v') return [];
  if (jvNb.mode === 'fl2v') return jvNb.assets.filter(x => jvNbKind(x) === 'image').slice(0, 2);
  return jvNb.onlyRef && jvNbOnlyRefOn() ? jvNbReferencedAssets() : jvNb.assets;
}

/* ---------- Hardware & auto config (一刀切：>=16G int8 / <16G int4) ---------- */
function jvNbDetectHw() {
  const prevVram = jvNb.hw?.vram || 0;
  const prevDits = jvNb.hw?.dits || 0;
  const env = appStatus?.env || {};
  const d = env.doctor || {};
  const vram = Number(d.vram_total_gb || 0) || 0;
  const ram = Number(d.ram_total_gb || env.ram_total_gb || 0) || 0;
  const gpuCc = Number(d.gpu_cc || 0) || 0;
  const gpuName = String(d.gpu_name || '');
  const dits = (appStatus?.models?.available_dit || []).length;
  jvNb.hw = { vram, ram, gpuCc, gpuName, dits };
  // 显卡自动识别默认档位：>=16G 画质优先，<16G 速度优先；用户手动点过档位后不再自动改。
  if (jvNb.priorityAuto && vram > 0) {
    const want = vram >= 16 ? 'quality' : 'speed';
    if (jvNb.priority !== want) jvNb.priority = want;
  }
  if ((vram !== prevVram || dits !== prevDits) && typeof jvNbSchedulePlan === 'function') jvNbSchedulePlan();
}
/* 画质优先：INT8 底座 + INT8 CLIP；速度优先：INT4 底座 + INT4 CLIP。
   档位只由模式决定，不随显存漂移，保证底模 / CLIP / LoRA 始终配套。 */
function jvNbPreferTier() {
  return jvNb.priority === 'quality' ? 'int8' : 'int4';
}
function jvNbAutoMp() {
  const vram = jvNb.hw.vram || 0;
  if (vram >= 20 || (jvNb.hw.gpuCc >= 120 && vram >= 14)) return '0.98';
  if (vram === 0 || vram >= 11) return '0.7';
  if (vram < 8) return '0.4';
  return '0.5';
}
function jvNbResolvedMp() {
  const q = String(jvNb.quality || '1.0');
  if (q === '0.5') return '0.5';
  if (q === '0.8') return '0.8';
  if (q === '1.5') return '1.5';
  return '0.98'; // 1.0 MP = 官方 0.98MP 档（1312x736 @16:9）
}
function jvNbResolvedSize(aspect, mp) {
  if (mp === '0.8') return JV_NB_08_SIZE[aspect] || '1216x672';
  return (typeof getVideoSize === 'function') ? getVideoSize(aspect, mp) : '';
}
function jvNbResolvedAspect() {
  if (jvNb.aspect !== 'auto') return jvNb.aspect;
  const modeAssets = jvNbModeAssets();
  const src = modeAssets.find(x => jvNbKind(x) !== 'audio') || null;
  const w = Number(src?.meta?.width || 0), h = Number(src?.meta?.height || 0);
  if (w > 0 && h > 0) {
    const lr = Math.log(w / h);
    let best = '16:9', bestD = Infinity;
    for (const a of JV_NB_ASPECTS) {
      const d = Math.abs(lr - Math.log(JV_NB_ASPECT_NUM[a]));
      if (d < bestD) { bestD = d; best = a; }
    }
    return best;
  }
  return '16:9';
}
function jvNbHasBaseModels() {
  const dits = appStatus?.models?.available_dit || [];
  return dits.some(d => {
    const r = `${d.role || ''} ${d.filename || ''}`.toLowerCase();
    return /fl2va|ref2va/.test(r) && !/image|remake|ideogram/.test(r);
  });
}

function jvNbBuildPayload() {
  const m = jvNb.mode;
  const aspect = jvNbResolvedAspect();
  const mp = jvNbResolvedMp();
  const size = jvNbResolvedSize(aspect, mp);
  const prompt = String(jvNb.prompt || '').trim();
  const custom = jvNb.customMode;
  // 手动设置采样规则：不使用 LoRA → 固定完整 25 步；设置了 LoRA → 按 LoRA 自动识别的步数执行。
  const loraSel = custom ? (jvNb.custom.lora || 'auto') : 'auto';
  const loraOff = custom && ['none', ''].includes(loraSel);
  const autoLoraSteps = (() => {
    const s = String(loraSel || '').toLowerCase();
    const mm = s.match(/(?:^|[^\d])([468])\s*step/);
    if (mm) return Number(mm[1]);
    if (/lcm6|pika/.test(s)) return 6;
    if (/lightx2v|8step/.test(s)) return 8;
    return 6;
  })();
  const manualSteps = jvNb.stepsMode === 'auto' ? 0 : (Number(jvNb.stepsManual) || 0);
  const resolvedSteps = loraOff ? 25 : (manualSteps || autoLoraSteps);
  const body = {
    prompt,
    prompt_neg: String(jvNb.negPrompt || '').trim(),
    keep_raw_prompt: false,
    checkpoint: custom ? (jvNb.custom.checkpoint || 'auto') : 'auto',
    prefer_tier: custom ? '' : jvNbPreferTier(),
    force_accel: (!custom || jvNb.custom.lora === 'auto'),
    auto_light_pair: !custom,
    prefer_lora_steps: custom ? 0 : 6,
    lora: custom ? (jvNb.custom.lora || 'auto') : 'auto',
    lora_strength: 1.0,
    lora_mode: 'auto',
    text_encoder: custom ? (jvNb.custom.text_encoder || '') : '',
    vae: custom ? (jvNb.custom.vae || '') : '',
    dit_quant: 'auto',
    attn_quant: 'auto',
    vae_enc_quant: 'auto',
    vae_dec_quant: 'auto',
    cuda_graph: 'auto',
    sampler: 'auto',
    steps: resolvedSteps,
    cfg: jvNb.cfgMode === 'auto' ? 1.0 : (Number(jvNb.cfgManual) || 1.0),
    seed: Number.isFinite(Number(jvNb.seed)) ? Number(jvNb.seed) : -1,
    aspect,
    mp,
    size,
    seconds: Number(jvNb.seconds) || 5,
    audio_mode: jvNb.silent ? 'none' : 'generate',
    audio_style: (!jvNb.silent && jvNb.audioStyle === 'ambient') ? 'ambient' : '',
    window_mode: jvNb.autoSeg ? 'auto' : 'off',
    window_frames: 141,
    window_overlap: 39,
    spark_mode: 'auto',
    step_cache: 'off',
    preview_enabled: true,
    preview_mode: 'linear',
    preview_scale: 4.0,
    preview_fps: 12,
    pane: 'video',
    source_page: 'newbie/' + m,
    extend: '',
    refmod: '',
    refmods: [],
    dwd_adapter: ''
  };
  const used = jvNbModeAssets();
  if (m === 't2v') {
    body.video_submode = 'standard';
    body.ref_items = [];
    body.ref_image = '';
    body.first_frame = '';
    body.last_frame = '';
  } else if (m === 'fl2v') {
    body.video_submode = 'fl2va';
    body.ref_items = [];
    body.ref_image = '';
    body.first_frame = used[0]?.path || '';
    body.last_frame = used[1]?.path || '';
  } else {
    body.video_submode = 'multiref';
    body.ref_items = used.map(x => x.path);
    body.ref_image = '';
    body.first_frame = '';
    body.last_frame = '';
  }
  return body;
}

/* ---------- Mode & settings ---------- */
function jvNbSetMode(m) {
  if (!['t2v', 'fl2v', 'ref2v'].includes(m)) return;
  // 提示词与素材按玩法隔离：离开当前玩法先存快照，进入新玩法取出它的快照（没有则全新空态）。
  if (m !== jvNb.mode) {
    jvNb.modeState = jvNb.modeState || { t2v: null, fl2v: null, ref2v: null };
    // 存快照时保留该玩法的舞台状态（stageOut/stageClosed），只覆盖提示词与素材字段。
    const prevMs = (jvNb.modeState[jvNb.mode] && typeof jvNb.modeState[jvNb.mode] === 'object') ? jvNb.modeState[jvNb.mode] : {};
    jvNb.modeState[jvNb.mode] = Object.assign({}, prevMs, { prompt: jvNb.prompt || '', assets: (jvNb.assets || []).slice() });
    const saved = jvNb.modeState[m];
    jvNb.prompt = saved ? (saved.prompt || '') : '';
    jvNb.assets = saved ? (saved.assets || []).slice() : [];
  }
  jvNb.mode = m;
  document.querySelectorAll('.jv-nb-mode').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  // 切换玩法立即作废旧计划，模型配置卡与示例同步刷新
  jvNb.plan = null;
  jvNb.planKey = '';
  jvNb.planError = '';
  jvNbToggleMedia(false);
  jvNbRenderMediaFloat();
  jvNbRenderFl2vSlots();
  jvNbRenderAssetSlots();
  jvNbSyncPromptUI();
  jvNbSyncMediaBtn();
  jvNbRenderModeGuide();
  jvNbRenderIdleSpec();
  jvNbRenderStageMeta();
  jvNbRenderStage();
  jvNbRenderPlanCard();
  jvNbRenderTimeline();
  jvNbSchedulePlan();
}
function jvNbSyncSegs() {
  const sync = (id, val) => jvNbEl(id)?.querySelectorAll('button[data-val]').forEach(b => b.classList.toggle('active', String(b.dataset.val) === String(val)));
  sync('jvNbDurSeg', jvNb.seconds);
  sync('jvNbRatioSeg', jvNb.aspect);
  sync('jvNbQualitySeg', jvNb.quality);
  sync('jvNbCfgMode', jvNb.cfgMode);
  sync('jvNbStepsMode', jvNb.stepsMode);
  sync('jvNbSegSwitch', jvNb.autoSeg ? 'on' : 'off');
  sync('jvNbAudioSwitch', jvNb.silent ? 'silent' : (jvNb.audioStyle === 'ambient' ? 'ambient' : 'sound'));
  sync('jvNbAutoManSwitch', jvNb.configMode);
  sync('jvNbPrioritySwitch', jvNb.priority);
  jvNbEl('jvNbPrioritySwitch')?.classList.toggle('jv-nb-hide', jvNb.configMode === 'manual');
  const cfgInp = jvNbEl('jvNbCfgInp');
  if (cfgInp) { cfgInp.readOnly = jvNb.cfgMode === 'auto'; cfgInp.value = jvNb.cfgMode === 'auto' ? '1' : String(jvNb.cfgManual); }
  jvNbSyncStepsInput();
  jvNbEl('jvNbNegBtn')?.classList.toggle('has-neg', !!String(jvNb.negPrompt || '').trim());
}
/* 自动步数取自后端预检（识别当前加速 LoRA），未返回时按 LoRA 名称推断 */
function jvNbAutoSteps() {
  const eff = (jvNb.plan && jvNb.planKey === jvNbPlanFingerprint()) ? (jvNb.plan.effective || {}) : {};
  const raw = Number(eff.steps_resolved_raw || 0);
  if (raw > 0) return raw;
  const lora = String(eff.lora || jvNbResolveModelCaps(eff).find(c => c.key === 'lora')?.name || '').toLowerCase();
  const m = lora.match(/(?:^|[^\d])([468])\s*step/);
  if (m) return Number(m[1]);
  if (/lcm6|pika/.test(lora)) return 6;
  if (/lightx2v|8step/.test(lora)) return 8;
  return 6;
}
function jvNbSyncStepsInput() {
  const inp = jvNbEl('jvNbStepsInp');
  if (!inp) return;
  inp.readOnly = jvNb.stepsMode === 'auto';
  inp.value = jvNb.stepsMode === 'auto' ? String(jvNbAutoSteps()) : String(jvNb.stepsManual || 6);
}
function jvNbSetSeconds(v) { jvNb.seconds = Number(v) || 5; jvNbSyncSegs(); jvNbRenderIdleSpec(); jvNbRenderStageMeta(); jvNbRenderTimeline(); jvNbSchedulePlan(); }
function jvNbSetAspect(v) { jvNb.aspect = v; jvNbSyncSegs(); jvNbRenderIdleSpec(); jvNbRenderStageMeta(); jvNbSchedulePlan(); }
function jvNbSetQuality(v) { jvNb.quality = v; jvNbSyncSegs(); jvNbRenderIdleSpec(); jvNbRenderStageMeta(); jvNbRenderTimeline(); jvNbSchedulePlan(); }
function jvNbSetCfgMode(v) {
  jvNb.cfgMode = v === 'manual' ? 'manual' : 'auto';
  jvNbSyncSegs();
  jvNbSchedulePlan();
}
function jvNbSetStepsMode(v) {
  jvNb.stepsMode = v === 'manual' ? 'manual' : 'auto';
  if (jvNb.stepsMode === 'manual' && !(Number(jvNb.stepsManual) > 0)) jvNb.stepsManual = jvNbAutoSteps();
  jvNbSyncSegs();
  jvNbSchedulePlan();
}
function jvNbOnCfgInput() {
  const n = Number(jvNbEl('jvNbCfgInp')?.value);
  jvNb.cfgManual = Number.isFinite(n) && n > 0 ? n : 1.0;
  if (jvNb.cfgMode === 'manual') jvNbSchedulePlan();
}
function jvNbOnStepsInput() {
  const n = Number(jvNbEl('jvNbStepsInp')?.value);
  jvNb.stepsManual = Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  if (jvNb.stepsMode === 'manual') jvNbSchedulePlan();
}
function jvNbSetConfigMode(v) {
  jvNb.configMode = v === 'manual' ? 'manual' : 'auto';
  jvNb.customMode = jvNb.configMode === 'manual';
  jvNb.openCapMenu = '';
  jvNbSyncSegs();
  jvNbRenderPlanCard(jvNb.planError || '');
  jvNbSchedulePlan();
}
function jvNbSetPriority(v) {
  jvNb.priority = v === 'quality' ? 'quality' : 'speed';
  jvNb.priorityAuto = false;
  jvNbSyncSegs();
  jvNbRenderPlanCard(jvNb.planError || '');
  jvNbSchedulePlan();
}
function jvNbSetAudioMode(v) {
  jvNb.silent = v === 'silent';
  jvNb.audioStyle = (!jvNb.silent && v === 'ambient') ? 'ambient' : 'auto';
  jvNbSyncSegs();
  jvNbRenderIdleSpec();
  jvNbSchedulePlan();
}
function jvNbOpenNegModal() {
  const ta = jvNbEl('jvNbNegText');
  if (ta) ta.value = jvNb.negPrompt || '';
  if (typeof openModal === 'function') openModal('jvNbNegModal');
  setTimeout(() => { try { ta?.focus(); } catch (_) {} }, 40);
}
function jvNbCloseNegModal() { if (typeof closeModal === 'function') closeModal('jvNbNegModal'); }
function jvNbConfirmNegModal() {
  jvNb.negPrompt = String(jvNbEl('jvNbNegText')?.value || '').trim();
  jvNbCloseNegModal();
  jvNbSyncSegs();
  jvNbSchedulePlan();
  if (typeof toast === 'function') toast(jvNb.negPrompt
    ? jvNbEV('负向提示词已保存（CFG > 1 时生效）', 'Negative prompt saved (active when CFG > 1)')
    : jvNbEV('负向提示词已清空', 'Negative prompt cleared'));
}
function jvNbSetAutoSeg(on) {
  jvNb.autoSeg = !!on;
  jvNbSyncSegs();
  jvNbRenderTimeline();
  jvNbSchedulePlan();
}

/* ---------- Prompt & examples (rich contenteditable) ---------- */
const JV_NB_TAG_RE = /<(Picture|Video|Audio)\s*(\d+)>/gi;
function jvNbAssetOfTag(type, n) {
  const kind = { picture: 'image', video: 'video', audio: 'audio' }[String(type).toLowerCase()] || 'image';
  return jvNb.assets.filter(x => jvNbKind(x) === kind)[Number(n) - 1] || null;
}
function jvNbRefTagHtml(type, n) {
  const canon = { picture: 'Picture', video: 'Video', audio: 'Audio' }[String(type).toLowerCase()] || type;
  const tag = `<${canon} ${n}>`;
  const kind = { Picture: 'image', Video: 'video', Audio: 'audio' }[canon] || 'image';
  const item = jvNbAssetOfTag(canon, n);
  const has = Boolean(item && item.url);
  const thumb = !has
    ? '<span class="at-bad"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg></span>'
    : kind === 'audio' ? '<span class="at-ph">♪</span>'
      : `<img src="${esc(kind === 'video' ? stThumbUrl({ media_type: 'video', url: item.url, name: item.name }) : item.url)}" alt="" />`;
  const missLbl = jvNbT('tag.missing', '缺素材');
  return `<span class="st-ref-tag type-${kind}${has ? '' : ' bad'}" contenteditable="false" data-tag="${esc(tag)}">${thumb}<span>${esc(tag)}</span>${has ? '' : `<span class="tag-key">${esc(missLbl)}</span>`}</span>`;
}
function jvNbHighlightTags() {
  const el = jvNbEl('jvNbPromptRich');
  if (!el) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest?.('.st-ref-tag')
      ? NodeFilter.FILTER_REJECT
      : (JV_NB_TAG_RE.lastIndex = 0, JV_NB_TAG_RE.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    JV_NB_TAG_RE.lastIndex = 0;
    while ((m = JV_NB_TAG_RE.exec(text)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const holder = document.createElement('span');
      holder.innerHTML = jvNbRefTagHtml(m[1], Number(m[2]));
      frag.appendChild(holder.firstChild);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }
}
function jvNbPromptRichToText(root) {
  const el = root || jvNbEl('jvNbPromptRich');
  if (!el) return '';
  // 与专业模式 stPromptRichToText 同一套 DOM 遍历：卡片只取 data-tag 规范文本，绝不读 innerText
  // （卡片是 inline-flex，innerText 会在其前后补换行，导致切玩法回写后换行越积越多）。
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
function jvNbRefreshPromptTags() {
  const el = jvNbEl('jvNbPromptRich');
  if (!el) return;
  [...el.querySelectorAll('.st-ref-tag')].forEach(s => s.parentNode.replaceChild(document.createTextNode(s.dataset.tag || ''), s));
  jvNbHighlightTags();
  jvNb.prompt = jvNbPromptRichToText(el).replace(/\u00a0/g, ' ');
  const ta = jvNbEl('jvNbPrompt');
  if (ta) ta.value = jvNb.prompt;
}
function jvNbSyncPromptUI() {
  const pm = JV_NB_PROMPT_META[jvNb.mode];
  const rich = jvNbEl('jvNbPromptRich'), ta = jvNbEl('jvNbPrompt');
  if (rich) {
    if (jvNbPromptRichToText(rich).replace(/\u00a0/g, ' ') !== jvNb.prompt) rich.textContent = jvNb.prompt || '';
    rich.setAttribute('data-placeholder', pm.ph[jvNbEV(0, 1) ? 'en' : 'zh']);
    jvNbHighlightTags();
  }
  if (ta && ta.value !== jvNb.prompt) ta.value = jvNb.prompt || '';
  jvNbRenderExamples();
  jvNbRenderAssetSlots();
}
function jvNbPromptRichInput() {
  const rich = jvNbEl('jvNbPromptRich');
  jvNbHighlightTags();
  jvNb.prompt = rich ? jvNbPromptRichToText(rich).replace(/\u00a0/g, ' ') : '';
  const ta = jvNbEl('jvNbPrompt');
  if (ta) ta.value = jvNb.prompt;
  jvNbRenderAssetSlots();
  jvNbSchedulePlan();
  if (jvNbTryAutoAt()) return;
  jvNbMaybeAtPop();
}
/* 输入 @ 或 TRY 打开「可引用素材」列表；列表向上展开避免超出画面 */
function jvNbAtTriggerBefore() {
  const sel = window.getSelection();
  const rich = jvNbEl('jvNbPromptRich');
  if (!sel || !sel.rangeCount || !rich || !rich.contains(sel.anchorNode)) return '';
  const r = sel.getRangeAt(0).cloneRange();
  r.setStart(rich, 0); r.setEnd(sel.anchorNode, sel.anchorOffset);
  const before = r.toString();
  const m = before.match(/(?:@|TRY)$/i);
  return m ? m[0] : '';
}
function jvNbMaybeAtPop() {
  const pop = jvNbEl('jvNbAtPop');
  if (!pop) return;
  const trig = jvNbAtTriggerBefore();
  if (!trig) { pop.classList.add('jv-sw-hidden'); return; }
  const all = [];
  for (const k of ['image', 'video', 'audio']) {
    const same = jvNb.assets.map((a, idx) => ({ a, idx })).filter(x => jvNbKind(x.a) === k);
    same.forEach((x, i) => all.push({ ...x, k, n: i + 1, key: (ST_SLOT_KEYS[k] || [])[i] || '', type: JV_NB_ASSET_PREFIX[k] }));
  }
  const cell = x => {
    const thumb = x.k === 'audio' ? '<span class="at-ph">♪</span>'
      : `<img src="${esc(x.k === 'video' ? stThumbUrl({ media_type: 'video', url: x.a.url, name: x.a.name }) : x.a.url)}" alt="" />`;
    return `<div class="st-at-item${x === all[0] ? ' at-active' : ''}" data-i="${x.idx}" onmousedown="event.preventDefault();jvNbPickAtItem(${x.idx})" title="${esc(x.a.name || '')}">${x.key ? `<span class="at-key">@${esc(x.key)}</span>` : ''}${thumb}<span>&lt;${esc(x.type)} ${x.n}&gt;</span></div>`;
  };
  const pics = all.filter(x => x.k === 'image'), avs = all.filter(x => x.k !== 'image');
  pop.innerHTML = all.length
    ? (pics.length ? `<div class="st-at-col pic">${pics.map(cell).join('')}</div>` : '')
      + (avs.length ? `<div class="st-at-col av">${avs.map(cell).join('')}</div>` : '')
    : `<div class="st-at-empty">${esc(jvNbEV('尚未添加素材，请先点击左侧大图标上传图片 / 视频 / 音频', 'No media yet — tap the large media icon to upload'))}</div>`;
  jvNb.atPopTrigger = trig;
  pop.classList.remove('jv-sw-hidden');
  jvNbPlaceAtPop();
}
/* 让 @ 列表贴近光标展开，下方空间不足时上翻 */
function jvNbPlaceAtPop() {
  const pop = jvNbEl('jvNbAtPop'), rich = jvNbEl('jvNbPromptRich');
  if (!pop || !rich || pop.classList.contains('jv-sw-hidden')) return;
  const host = pop.parentElement;
  let x = 4, y = 30;
  const sel = window.getSelection();
  if (sel && sel.rangeCount) {
    const r = sel.getRangeAt(0).cloneRange(); r.collapse(true);
    const cr = r.getBoundingClientRect();
    if (cr && (cr.top || cr.left)) {
      const hr = host.getBoundingClientRect();
      x = cr.left - hr.left;
      y = cr.bottom - hr.top + 4;
    }
  }
  pop.style.left = ''; pop.style.top = ''; pop.style.bottom = '';
  const hr = host.getBoundingClientRect(), mw = pop.offsetWidth, mh = pop.offsetHeight;
  x = Math.max(2, Math.min(x, hr.width - mw - 2));
  if (hr.top + y + mh > window.innerHeight - 8) y = Math.max(-mh - 6, y - mh - 24);
  pop.style.left = x + 'px';
  pop.style.top = y + 'px';
}
function jvNbAssetPrefixIcon(k) { return k === 'video' ? '▶' : (k === 'audio' ? '♪' : '▣'); }
function jvNbCloseAtPop() { jvNbEl('jvNbAtPop')?.classList.add('jv-sw-hidden'); jvNb.atPopTrigger = ''; }
function jvNbPickAtItem(i) {
  const a = jvNb.assets[i];
  if (!a) return;
  jvNbInsertTagText(jvNbAssetTag(a), true);
}
function jvNbPromptRichKeyDown(ev) {
  const pop = jvNbEl('jvNbAtPop');
  if (!pop || pop.classList.contains('jv-sw-hidden')) return;
  const items = [...pop.querySelectorAll('.st-at-item')];
  if (!items.length) { if (ev.key === 'Escape') jvNbCloseAtPop(); return; }
  const cur = Math.max(0, items.findIndex(x => x.classList.contains('at-active')));
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    const next = (cur + (ev.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
    items.forEach((x, i) => x.classList.toggle('at-active', i === next));
    items[next].scrollIntoView({ block: 'nearest' });
  } else if (ev.key === 'Enter') {
    ev.preventDefault();
    jvNbPickAtItem(cur);
  } else if (ev.key === 'Escape') {
    ev.preventDefault();
    jvNbCloseAtPop();
  }
}
function jvNbPromptRichClick(e) {
  // 引用卡片像专业模式一样：点击即整块选中（变蓝），选中后走原生 copy/cut（还原为 <Picture N> 文本）
  const tag = e?.target?.closest?.('.st-ref-tag');
  if (tag) {
    jvNbCloseAtPop();
    const sel = window.getSelection();
    if (sel) { const r = document.createRange(); r.selectNode(tag); sel.removeAllRanges(); sel.addRange(r); }
    return;
  }
  jvNbMaybeAtPop();
}
/* @ 快捷键直引（与专业模式同一套按键表）：@1~9 引用图片 1-9、@0/-/= 引用图片 10-12，
   @q/w/e 引用视频、@a/s/d 引用音频。输入 @ 后紧跟合法键位即吃掉 @key 插入素材标签。 */
function jvNbAtTokenAt() {
  const rich = jvNbEl('jvNbPromptRich');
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
function jvNbMatchAtKey(query) {
  for (const k of ['image', 'video', 'audio']) {
    const same = jvNb.assets.filter(x => jvNbKind(x) === k);
    const i = same.findIndex((_, idx) => (ST_SLOT_KEYS[k][idx] || '').toLowerCase() === String(query).toLowerCase());
    if (i >= 0) return same[i];
  }
  return null;
}
function jvNbTryAutoAt() {
  const rich = jvNbEl('jvNbPromptRich');
  if (!rich) return false;
  const token = jvNbAtTokenAt();
  if (!token) return false;
  const hit = jvNbMatchAtKey(token.query);
  if (!hit) return false;
  const sel = window.getSelection();
  const r = document.createRange();
  r.setStart(token.node, token.start);
  r.setEnd(token.node, token.end);
  r.deleteContents();
  const tn = document.createTextNode(`<${jvNbAssetTag(hit)}> `);
  r.insertNode(tn);
  r.setStartAfter(tn); r.collapse(true);
  try { sel.removeAllRanges(); sel.addRange(r); } catch (_) {}
  jvNbCloseAtPop();
  jvNbPromptRichInput();
  return true;
}
/* 复制/剪切：把选区序列化成纯文本，素材卡片还原为 <Picture N>（与专业模式提示词框同一行为）。 */
function jvNbOnPromptCopy(e) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const rich = jvNbEl('jvNbPromptRich');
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
    jvNbPromptRichInput();
  }
}
function jvNbInsertTagText(tag, replaceTrigger = false) {
  const rich = jvNbEl('jvNbPromptRich');
  if (!rich) return;
  rich.focus();
  const sel = window.getSelection();
  let range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  if (range && !rich.contains(range.commonAncestorContainer)) range = null;
  if (!range) { range = document.createRange(); range.selectNodeContents(rich); range.collapse(false); }
  if (replaceTrigger) {
    const pre = range.cloneRange();
    pre.setStart(rich, 0); pre.setEnd(range.startContainer, range.startOffset);
    const before = pre.toString();
    const idx = before.search(/(?:@|TRY)$/i);
    if (idx >= 0) {
      const walker = document.createTreeWalker(rich, NodeFilter.SHOW_TEXT);
      let node, offset = 0, startNode = null, startOffset = 0;
      while ((node = walker.nextNode())) {
        const len = node.textContent.length;
        if (offset + len > idx) { startNode = node; startOffset = idx - offset; break; }
        offset += len;
      }
      if (startNode) range.setStart(startNode, startOffset);
    }
  }
  range.deleteContents();
  const tn = document.createTextNode(`<${tag}> `);
  range.insertNode(tn);
  range.setStartAfter(tn); range.collapse(true);
  try { sel.removeAllRanges(); sel.addRange(range); } catch (_) {}
  jvNbCloseAtPop();
  jvNbPromptRichInput();
}
function jvNbInsertTag(ev, tag) {
  if (ev) ev.stopPropagation();
  jvNbInsertTagText(tag, false);
}
function jvNbRenderExamples() {
  const box = jvNbEl('jvNbExamples');
  if (!box) return;
  box.className = 'jv-nb-prompt-meta jv-nb-ex-' + jvNb.mode;
  const lang = jvNbEV('zh', 'en');
  const list = JV_NB_EXAMPLES[jvNb.mode] || [];
  const exBtns = list.map((ex, i) =>
    `<button type="button" class="jv-nb-ex-chip" data-tip="${esc(ex[lang])}" onclick="jvNbUseExample(${i})">${esc(jvNbEV('示例' + (i + 1), 'Ex ' + (i + 1)))}</button>`
  );
  // 六段式与简易模板仅适用于参考生视频，文生视频 / 首尾帧生视频隐藏
  const tplBtns = jvNb.mode === 'ref2v' ? [
    `<button type="button" class="jv-nb-ex-chip jv-nb-tpl-chip" data-tip="在输入框插入六段式提示词基础框架" onclick="jvNbUseTemplate('six')">${esc(jvNbT('ex.sixTpl', '六段式模板'))}</button>`,
    `<button type="button" class="jv-nb-ex-chip jv-nb-tpl-chip" data-tip="插入简易格式模板（主体/参考/对白/声音）" onclick="jvNbUseTemplate('simple')">${esc(jvNbT('ex.simpleTpl', '简易模板'))}</button>`
  ] : [];
  box.innerHTML = exBtns.concat(tplBtns).join('');
}
function jvNbUseExample(i) {
  const ex = (JV_NB_EXAMPLES[jvNb.mode] || [])[i];
  if (!ex) return;
  jvNb.prompt = jvNbEV(ex.zh, ex.en);
  jvNb.lastPromptKey[jvNb.mode] = i;
  jvNbSyncPromptUI();
  jvNbSchedulePlan();
}
function jvNbUseTemplate(which) {
  const tpl = typeof stTplByLang === 'function' ? stTplByLang(which) : '';
  if (!tpl) return;
  const apply = () => {
    jvNb.prompt = tpl;
    jvNb.lastPromptKey[jvNb.mode] = -1;
    jvNbSyncPromptUI();
    jvNbSchedulePlan();
  };
  if (String(jvNb.prompt || '').trim() && typeof stPromptReplaceConfirm === 'function') stPromptReplaceConfirm(apply);
  else apply();
}
function jvNbRandomExample() {
  const list = JV_NB_EXAMPLES[jvNb.mode] || [];
  if (!list.length) return;
  let next = Math.floor(Math.random() * list.length);
  if (list.length > 1 && next === jvNb.lastPromptKey[jvNb.mode]) next = (next + 1) % list.length;
  jvNbUseExample(next);
}

/* ---------- Independent asset library (styled as 视频续写) ---------- */
async function jvNbUploadOne(file) {
  if (/\.aac$/i.test(file.name || '')) throw new Error(jvNbEV('不支持裸 .aac 音频，请转换为 .wav / .mp3 后上传', 'Bare .aac is unsupported; convert to .wav or .mp3 first'));
  const fd = new FormData();
  fd.append('file', file);
  const resp = await fetch('/api/upload', { method: 'POST', body: fd });
  const res = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(res.detail || jvNbEV('上传失败', 'Upload failed'));
  return {
    path: res.path || '',
    url: res.url || '',
    name: res.orig_name || file.name || 'media',
    media_type: res.media_type || (file.type.startsWith('video/') ? 'video' : (file.type.startsWith('audio/') ? 'audio' : 'image')),
    meta: res.meta || {}
  };
}
function jvNbPickMedia(kind, replaceIdx = -1) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.multiple = replaceIdx < 0;
  inp.accept = kind === 'image' ? 'image/*' : (kind === 'video' ? 'video/*' : 'audio/*,.wav,.mp3,.m4a,.flac,.ogg');
  inp.onchange = () => jvNbImportMedia(Array.from(inp.files || []), kind, replaceIdx);
  inp.click();
}
/* 单击格子上传/替换，双击已上传格子放大预览 */
let _jvNbCellPending = null;
function jvNbCellClick(kind, idx) {
  const p = _jvNbCellPending;
  if (p && p.idx === idx && p.kind === kind) {
    clearTimeout(p.timer); _jvNbCellPending = null;
    jvNbOpenAssetPreview(idx); return;
  }
  if (p) clearTimeout(p.timer);
  const timer = setTimeout(() => {
    if (_jvNbCellPending?.timer === timer) { _jvNbCellPending = null; jvNbPickMedia(kind, idx); }
  }, 200);
  _jvNbCellPending = { kind, idx, timer };
}
async function jvNbImportMedia(files, forceKind, replaceIdx = -1) {
  const list = replaceIdx >= 0 ? (files || []).slice(0, 1) : (files || []);
  for (const f of list) {
    const guess = forceKind || (f.type.startsWith('video/') ? 'video' : (f.type.startsWith('audio/') ? 'audio' : (/\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(f.name) ? 'video' : (/\.(wav|mp3|m4a|flac|ogg|aac)$/i.test(f.name) ? 'audio' : 'image'))));
    const k = jvNbKind({ media_type: guess });
    if (replaceIdx >= 0) {
      if (replaceIdx >= jvNb.assets.length) continue;
      try {
        const it = await jvNbUploadOne(f);
        if (jvNbKind(it) !== k) { toast(jvNbEV('此处仅支持上传对应类型素材', 'Only matching media type is allowed here')); continue; }
        jvNb.assets[replaceIdx] = it;
      } catch (err) {
        toast(jvNbEV('上传失败：', 'Upload failed: ') + (err.message || err));
      }
      continue;
    }
    if (jvNb.assets.length >= JV_NB_ASSET_MAX || jvNb.assets.filter(x => jvNbKind(x) === k).length >= JV_NB_ASSET_LIMIT[k]) {
      toast(jvNbEV(`已达上限：图像 ${JV_NB_ASSET_LIMIT.image} / 视频 ${JV_NB_ASSET_LIMIT.video} / 音频 ${JV_NB_ASSET_LIMIT.audio}`, `Limit reached: image ${JV_NB_ASSET_LIMIT.image} / video ${JV_NB_ASSET_LIMIT.video} / audio ${JV_NB_ASSET_LIMIT.audio}`));
      continue;
    }
    try {
      const it = await jvNbUploadOne(f);
      const ik = jvNbKind(it);
      if (jvNb.assets.length >= JV_NB_ASSET_MAX || jvNb.assets.filter(x => jvNbKind(x) === ik).length >= JV_NB_ASSET_LIMIT[ik]) continue;
      if (!jvNb.assets.some(x => x.path === it.path)) jvNb.assets.push(it);
    } catch (err) {
      toast(jvNbEV('上传失败：', 'Upload failed: ') + (err.message || err));
    }
  }
  jvNbRenderMediaFloat();
  jvNbRenderAssetSlots();
  jvNbRefreshPromptTags();
  jvNbRenderIdleSpec();
  jvNbSchedulePlan();
}
function jvNbRenderMediaFloat() {
  const grid = jvNbEl('jvNbMediaGrid');
  if (!grid) return;
  const refs = new Set(jvNbModeAssets().map(x => x.path));
  const groups = { image: [], video: [], audio: [] };
  jvNb.assets.forEach((a, idx) => { groups[jvNbKind(a)].push({ ...a, idx }); });
  const cellHtml = it => {
    const k = jvNbKind(it), tag = jvNbAssetTag(it);
    const thumb = k === 'audio' ? `<div class="st-audio-art">${typeof ST_AUDIO_WAVE !== 'undefined' ? ST_AUDIO_WAVE : ''}</div>`
      : `<img src="${esc(k === 'video' ? stThumbUrl({ url: it.url, media_type: 'video', name: it.name }) : it.url)}" alt="" />`;
    return `<div class="jv-ex-asset-cell${refs.has(it.path) ? ' ref-used' : ''}" data-ai="${it.idx}" draggable="true"
      ondragstart="jvNbAssetDragStart(event,${it.idx},this)" ondragover="jvNbAssetDragOver(event,this)" ondrop="jvNbAssetDrop(event,${it.idx})" ondragend="jvNbAssetDragEnd()"
      onclick="jvNbCellClick('${k}',${it.idx})" data-tip="${esc(jvNbEV('点击上传/替换 · 双击放大预览 · 拖动排序', 'Click to upload/replace · double-click to preview · drag to reorder'))}" title="${esc(it.name || '')}">${thumb}<button type="button" class="jv-ex-asset-tag" onclick="event.stopPropagation();jvNbInsertTag(event,'${esc(tag)}')" data-tip="${esc(jvNbEV('点击插入引用标签到提示词', 'Insert reference tag into prompt'))}">${esc(tag)}</button><button type="button" class="jv-ex-asset-x" onclick="event.stopPropagation();jvNbRemoveAsset(${it.idx})">×</button></div>`;
  };
  const uploadTip = kind => esc(jvNbEV('点击上传' + ({ image: '图片', video: '视频', audio: '音频' }[kind] || '') + '素材', 'Click to upload ' + JV_NB_ASSET_PREFIX[kind] + ' media'));
  const placeholder = (kind, n) => `<div class="jv-ex-asset-cell placeholder ph-${kind}" onclick="jvNbPickMedia('${kind}')" data-tip="${uploadTip(kind)}"><span class="jv-ex-asset-ico">${JV_NB_ASSET_ICONS[kind]}</span><span class="jv-ex-ph-lbl">${JV_NB_ASSET_PREFIX[kind]}${n ? ' ' + n : ''}</span></div>`;
  const imgCells = groups.image.slice(0, 12).map(cellHtml).concat(Array(Math.max(0, 12 - groups.image.length)).fill(null).map((_, j) => placeholder('image', groups.image.length + j + 1))).join('');
  const vidCells = groups.video.slice(0, 3).map(cellHtml).concat(Array(Math.max(0, 3 - groups.video.length)).fill(null).map((_, j) => placeholder('video', groups.video.length + j + 1))).join('');
  const audCells = groups.audio.slice(0, 3).map(cellHtml).concat(Array(Math.max(0, 3 - groups.audio.length)).fill(null).map((_, j) => placeholder('audio', groups.audio.length + j + 1))).join('');
  const modeTip = jvNb.mode === 'fl2v'
    ? `<div style="font-size:10.5px;color:var(--ink-3);margin-bottom:4px;">${esc(jvNbEV('首尾帧模式按图片顺序取第 1 / 第 2 张作为首帧 / 尾帧', 'First/last mode uses the 1st / 2nd image as first / last frame'))}</div>`
    : '';
  grid.innerHTML = modeTip
    + `<div class="jv-ex-assets-sec"><div class="jv-ex-assets-hd">${esc(jvNbEV('图像 · 最多 12 张（Picture 1–12）', 'Images · up to 12 (Picture 1–12)'))}</div><div class="jv-ex-assets-row">${imgCells}</div></div>`
    + `<div class="jv-ex-va-split"><div class="jv-ex-assets-sec"><div class="jv-ex-assets-hd">${esc(jvNbEV('视频 · 最多3个（Video 1-3）', 'Videos · up to 3 (Video 1-3)'))}</div><div class="jv-ex-assets-row">${vidCells}</div></div>`
    + `<div class="jv-ex-assets-sec"><div class="jv-ex-assets-hd">${esc(jvNbEV('音频 · 最多3个（Audio 1-3）', 'Audio · up to 3 (Audio 1-3)'))}</div><div class="jv-ex-assets-row">${audCells}</div></div></div>`;
  jvNbSyncMediaBtn();
}
/* 新手模式提示词框不放独立媒体缩略格子：素材统一通过 @ 插入内联 <Picture/Video/Audio N> 引用卡片 */
function jvNbRenderAssetSlots() {}
function jvNbRemoveAsset(idx) {
  if (idx < 0 || idx >= jvNb.assets.length) return;
  jvNb.assets.splice(idx, 1);
  jvNbRenderMediaFloat();
  jvNbRenderAssetSlots();
  jvNbRefreshPromptTags();
  jvNbRenderIdleSpec();
  jvNbSchedulePlan();
}
function jvNbOpenAssetPreview(idx) {
  const a = jvNb.assets[idx];
  if (a && typeof stOpenMediaViewerUrl === 'function') stOpenMediaViewerUrl(a.url, a.name, jvNbKind(a), a.path);
}
let _jvNbAssetDragIdx = -1;
function jvNbAssetDragStart(ev, i) { _jvNbAssetDragIdx = i; try { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', String(i)); } catch (_) {} }
function jvNbAssetDragOver(ev) { ev.preventDefault(); if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move'; }
function jvNbAssetDrop(ev, toIdx) {
  ev.preventDefault();
  const from = _jvNbAssetDragIdx; _jvNbAssetDragIdx = -1;
  if (from < 0 || from >= jvNb.assets.length || from === toIdx || toIdx < 0 || toIdx >= jvNb.assets.length) return;
  if (jvNbKind(jvNb.assets[from]) !== jvNbKind(jvNb.assets[toIdx])) { toast(jvNbEV('仅支持同类素材之间拖拽排序', 'Reorder within the same media type only')); return; }
  const [it] = jvNb.assets.splice(from, 1);
  jvNb.assets.splice(toIdx, 0, it);
  jvNbRenderMediaFloat();
  jvNbRenderAssetSlots();
  jvNbRefreshPromptTags();
  jvNbSchedulePlan();
  toast(jvNbEV('已调整顺序，标签编号已同步更新', 'Order updated; tag numbers re-numbered'));
}
function jvNbAssetDragEnd() { _jvNbAssetDragIdx = -1; }
/* 媒体图标按生成方式切换：文生视频=浅灰禁止符且不可点；首尾帧=单个 Picture；参考生视频=三图标紫色 */
const JV_NB_MEDIA_SVG = {
  t2v: '<svg viewBox="0 0 92 92" aria-hidden="true"><circle cx="46" cy="39" r="22" fill="none" stroke="currentColor" stroke-width="3"/><path d="M31 24L61 54" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><text x="46" y="80" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor">Media</text></svg>',
  fl2v: '<svg viewBox="0 0 92 92" aria-hidden="true"><rect x="20" y="10" width="52" height="54" rx="6" fill="var(--surface)" stroke="currentColor" stroke-width="2.2"/><circle cx="36" cy="26" r="4.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M24 53l12-14 9 9 8-8 11 13" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><text x="46" y="81" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor">Picture</text></svg>',
  ref2v: '<svg viewBox="0 0 92 92" aria-hidden="true"><g transform="translate(6.5,1)"><rect x="17" y="8" width="52" height="70" rx="5" transform="rotate(7 43 43)" fill="var(--surface)" stroke="currentColor" stroke-width="1.8" opacity=".5"/><rect x="11" y="10" width="52" height="70" rx="5" transform="rotate(-5 37 45)" fill="var(--surface)" stroke="currentColor" stroke-width="1.8" opacity=".72"/><rect x="14" y="12" width="54" height="70" rx="5" fill="var(--surface)" stroke="currentColor" stroke-width="2"/><rect x="20" y="19" width="24" height="24" rx="4" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="27" cy="26" r="2.4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M22 40l7-8 5 5 4-4 5 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><rect x="20" y="46" width="22" height="20" rx="4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M28 51l9 5-9 5v-10Z" fill="currentColor"/><rect x="45" y="39" width="19" height="19" rx="4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M52 50v-7l8-2v7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="50" cy="51" r="2.2" fill="currentColor"/><circle cx="58" cy="49" r="2.2" fill="currentColor"/><text x="41" y="77" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor">Media</text></g></svg>'
};
/* 「添加媒体」按钮上传后的缩略预览（仅新手模式）：
   首尾帧 = 方框内钟面 5 分（右上）→ 35 分（左下）对角分半，左上首帧 / 右下尾帧（只传其一则只显示一半）；
   参考 = 图像自适应格（≤4 张单行平分灌满，5 张起每行 4 个换行）+ 视频 1×3 + 音频 1×3，格内左下角 P/V/A 序号便于 @ 引用。 */
const JV_NB_WAVE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M3 12h.8M6 9v6M9 5.5v13M12 9.5v5M15 3.5v17M18 8v8M20.8 11.5v1"/></svg>';
function jvNbMediaPreviewHtml() {
  const mode = jvNb.mode;
  if (mode === 'fl2v') {
    const imgs = jvNb.assets.filter(x => jvNbKind(x) === 'image');
    if (!imgs.length) return '';
    const ph = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="M4 17l5-5 4 4 3-3 4 4"/></svg>';
    const half = a => a ? `<img src="${esc(a.url)}" alt="" />` : `<span class="jv-nb-mp-ph">${ph}</span>`;
    return `<span class="jv-nb-media-prev jv-nb-mp-fl"><span class="jv-nb-mp-half jv-nb-mp-first">${half(imgs[0])}</span><span class="jv-nb-mp-half jv-nb-mp-last">${half(imgs[1])}</span><svg class="jv-nb-mp-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><line x1="78.9" y1="0" x2="21.1" y2="100" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg></span>`;
  }
  if (mode === 'ref2v') {
    const groups = { image: [], video: [], audio: [] };
    jvNb.assets.forEach(a => groups[jvNbKind(a)].push(a));
    if (!groups.image.length && !groups.video.length && !groups.audio.length) return '';
    const cell = (a, k, n) => {
      const tag = `<span class="jv-nb-mp-tag">${k === 'image' ? 'P' : k === 'video' ? 'V' : 'A'}${n}</span>`;
      const inner = k === 'audio'
        ? JV_NB_WAVE_SVG
        : `<img src="${esc(k === 'video' ? stThumbUrl({ url: a.url, media_type: 'video', name: a.name }) : a.url)}" alt="" />`;
      return `<span class="jv-nb-mp-cell${k === 'audio' ? ' is-audio' : ''}">${inner}${tag}</span>`;
    };
    const imgs = groups.image.slice(0, 12);
    let imgRows = '';
    if (imgs.length <= 4) {
      imgRows = `<span class="jv-nb-mp-row ri" style="grid-template-columns:repeat(${imgs.length},1fr)">${imgs.map((a, i) => cell(a, 'image', i + 1)).join('')}</span>`;
    } else {
      for (let r = 0; r < imgs.length; r += 4) imgRows += `<span class="jv-nb-mp-row ri">${imgs.slice(r, r + 4).map((a, i) => cell(a, 'image', r + i + 1)).join('')}</span>`;
    }
    let html = '<span class="jv-nb-media-prev jv-nb-mp-ref">';
    if (imgs.length) html += imgRows;
    if (groups.video.length) html += `<span class="jv-nb-mp-row r3">${groups.video.slice(0, 3).map((a, i) => cell(a, 'video', i + 1)).join('')}</span>`;
    if (groups.audio.length) html += `<span class="jv-nb-mp-row r3">${groups.audio.slice(0, 3).map((a, i) => cell(a, 'audio', i + 1)).join('')}</span>`;
    return html + '</span>';
  }
  return '';
}
function jvNbSyncMediaBtn() {
  const btn = jvNbEl('jvNbMediaBtn'), ico = jvNbEl('jvNbMediaIco');
  if (!btn || !ico) return;
  const mode = ['t2v', 'fl2v', 'ref2v'].includes(jvNb.mode) ? jvNb.mode : 't2v';
  const dis = mode === 't2v';
  btn.classList.toggle('is-disabled', dis);
  btn.setAttribute('aria-disabled', dis ? 'true' : 'false');
  btn.dataset.tip = dis
    ? '*文生视频：纯文字生成，会忽略所有参考素材。'
    : (mode === 'fl2v'
      ? '*首尾帧生视频：点击打开首帧 / 尾帧面板，仅使用首帧与尾帧图像作为参考。'
      : '*素材库（新手模式独立，可拖动面板）：点击打开图像 / 视频 / 音频素材，在提示词输入 @ 引用。');
  const pv = jvNbMediaPreviewHtml();
  btn.classList.toggle('has-preview', !!pv);
  ico.innerHTML = pv || JV_NB_MEDIA_SVG[mode];
  if (window.I18n?.language === 'en') window.I18n.refresh();
}
/* 首尾帧面板：仅首帧 / 尾帧两个占位格，引用新手模式独立 assets 的前两张图 */
function jvNbImagePositions() {
  return jvNb.assets.map((x, i) => jvNbKind(x) === 'image' ? i : -1).filter(i => i >= 0);
}
function jvNbRenderFl2vSlots() {
  const box = jvNbEl('jvNbFl2vGrid');
  if (!box) return;
  const imgs = jvNb.assets.filter(x => jvNbKind(x) === 'image');
  const roles = [
    { key: 'first', idx: 0, label: jvNbEV('首帧图像', 'First frame'), tag: 'Picture 1' },
    { key: 'last', idx: 1, label: jvNbEV('尾帧图像（可选）', 'Last frame (optional)'), tag: 'Picture 2' }
  ];
  box.innerHTML = roles.map(r => {
    const a = imgs[r.idx];
    const thumb = a ? `<img src="${esc(a.url)}" alt="" />`
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="M4 17l5-5 4 4 3-3 4 4"/></svg>';
    const badge = a ? `<span class="jv-nb-fl2v-tag">${r.tag}</span><button type="button" class="jv-nb-fl2v-x" onclick="event.stopPropagation();jvNbClearFlFrame('${r.key}')">×</button>` : '';
    return `<div class="jv-nb-fl2v-cell${a ? ' filled' : ''}" onclick="jvNbPickFlFrame('${r.key}')" data-tip="${esc(jvNbEV('点击上传或替换', 'Click to upload or replace'))}">${thumb}<span class="jv-nb-fl2v-role">${esc(r.label)}</span>${badge}</div>`;
  }).join('');
  jvNbSyncMediaBtn();
}
function jvNbPickFlFrame(role) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = () => { if (inp.files && inp.files[0]) jvNbSetFlFrame(role, inp.files[0]); };
  inp.click();
}
async function jvNbSetFlFrame(role, file) {
  try {
    const it = await jvNbUploadOne(file);
    if (jvNbKind(it) !== 'image') { toast(jvNbEV('首尾帧仅支持图片', 'First/last frame accepts images only')); return; }
    const pos = jvNbImagePositions(), idx = role === 'first' ? 0 : 1;
    if (pos[idx] !== undefined) jvNb.assets[pos[idx]] = it;
    else jvNb.assets.splice(pos.length ? pos[pos.length - 1] + 1 : 0, 0, it);
    jvNbRenderFl2vSlots();
    jvNbRenderMediaFloat();
    jvNbRenderAssetSlots();
    jvNbRefreshPromptTags();
    jvNbRenderIdleSpec();
    jvNbSchedulePlan();
  } catch (err) { toast(jvNbEV('上传失败：', 'Upload failed: ') + (err.message || err)); }
}
function jvNbClearFlFrame(role) {
  const pos = jvNbImagePositions(), idx = role === 'first' ? 0 : 1;
  if (pos[idx] === undefined) return;
  jvNb.assets.splice(pos[idx], 1);
  jvNbRenderFl2vSlots();
  jvNbRenderMediaFloat();
  jvNbRenderAssetSlots();
  jvNbRefreshPromptTags();
  jvNbRenderIdleSpec();
  jvNbSchedulePlan();
}
function jvNbToggleMedia(force) {
  jvNb.mediaOpen = force === undefined ? !jvNb.mediaOpen : !!force;
  if (jvNb.mode === 't2v') jvNb.mediaOpen = false;
  const fl = jvNbEl('jvNbMediaFloat'), ff = jvNbEl('jvNbFl2vFloat');
  const isFl = jvNb.mode === 'fl2v';
  const panel = isFl ? ff : fl;
  (isFl ? fl : ff)?.classList.add('jv-sw-hidden');
  if (!jvNb.mediaOpen || !panel) {
    fl?.classList.add('jv-sw-hidden'); ff?.classList.add('jv-sw-hidden');
    return;
  }
  panel.classList.remove('jv-sw-hidden');
  if (isFl) jvNbRenderFl2vSlots(); else jvNbRenderMediaFloat();
  const wr = jvNbEl('jvNbMediaWrap')?.getBoundingClientRect();
  const w = panel.offsetWidth, h = panel.offsetHeight;
  const left = wr ? Math.max(8, wr.left - 24) : 20;
  const top = wr ? wr.top - 10 - h : window.innerHeight - h - 20;
  panel.style.position = 'fixed';
  panel.style.left = Math.max(8, Math.min(left, window.innerWidth - w - 8)) + 'px';
  panel.style.top = Math.max(8, Math.min(top, window.innerHeight - h - 8)) + 'px';
  panel.style.bottom = 'auto'; panel.style.right = 'auto';
}
/* 媒体库面板标题栏拖动 */
document.addEventListener('pointerdown', ev => {
  const hd = ev.target.closest('#jvNbMediaHd, #jvNbFl2vHd');
  if (!hd || ev.target.closest('button') || ev.target.closest('label')) return;
  const fl = hd.closest('.jv-ex-media-float');
  if (!fl || fl.classList.contains('jv-sw-hidden')) return;
  const r = fl.getBoundingClientRect();
  fl.style.position = 'fixed'; fl.style.left = r.left + 'px'; fl.style.top = r.top + 'px';
  fl.style.bottom = 'auto'; fl.style.right = 'auto';
  const dx = ev.clientX - r.left, dy = ev.clientY - r.top;
  const move = e => {
    const w = fl.offsetWidth, h = fl.offsetHeight;
    fl.style.left = Math.max(8, Math.min(e.clientX - dx, window.innerWidth - w - 8)) + 'px';
    fl.style.top = Math.max(8, Math.min(e.clientY - dy, window.innerHeight - h - 8)) + 'px';
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  ev.preventDefault();
});
/* 整体拖入文件导入 */
document.addEventListener('dragover', ev => {
  if (jvNbEl('stPageNewbie')?.classList.contains('active') && ev.dataTransfer?.types?.includes('Files')) ev.preventDefault();
});
document.addEventListener('drop', ev => {
  if (!jvNbEl('stPageNewbie')?.classList.contains('active')) return;
  const files = Array.from(ev.dataTransfer?.files || []);
  if (!files.length) return;
  ev.preventDefault();
  jvNbImportMedia(files, '');
});

/* ---------- Auto model plan preview & custom dropdowns ---------- */
function jvNbPlanFingerprint() {
  return JSON.stringify({
    m: jvNb.mode, sec: jvNb.seconds, asp: jvNb.aspect, q: jvNb.quality, pr: jvNb.priority,
    cfg: jvNb.cfgMode === 'auto' ? 1.0 : jvNb.cfgManual,
    stp: jvNb.stepsMode === 'auto' ? 0 : jvNb.stepsManual,
    si: jvNb.silent, st: jvNb.audioStyle, as: jvNb.autoSeg,
    mp: jvNbResolvedMp(), pt: jvNbPreferTier(), seed: jvNb.seed,
    ms: (appStatus?.models?.available_dit || []).map(x => x.filename || '').join('|'),
    cm: jvNb.customMode, ck: jvNb.custom.checkpoint, te: jvNb.custom.text_encoder,
    ve: jvNb.custom.vae, lo: jvNb.custom.lora,
    a: jvNbModeAssets().map(x => x.path), r: jvNb.onlyRef && jvNbOnlyRefOn()
  });
}
function jvNbSchedulePlan() {
  clearTimeout(jvNb.planTimer);
  if (jvNb.plan && jvNb.planKey === jvNbPlanFingerprint()) {
    jvNbRenderPlanCard(jvNb.planError || '');
    jvNbRenderTimeline();
    jvNbRenderStageMeta();
    jvNbRenderIdleSpec();
    return;
  }
  jvNb.planTimer = setTimeout(() => { jvNbFetchPlan(); }, 480);
}
async function jvNbFetchPlan() {
  if (jvNb.planLoading) { jvNb.planDirty = true; return; }
  jvNb.planLoading = true;
  jvNb.planDirty = false;
  const seq = ++jvNb.planSeq;
  jvNbRenderPlanCard();
  try {
    const params = jvNbBuildPayload();
    const plan = await apiJson('/api/preview-cmd', {
      method: 'POST',
      body: JSON.stringify({ task: 'video', mode: 'beginner', fresh: false, params })
    });
    if (seq !== jvNb.planSeq) return;
    jvNb.plan = plan;
    jvNb.planKey = jvNbPlanFingerprint();
    jvNb.planError = '';
  } catch (err) {
    if (seq !== jvNb.planSeq) return;
    jvNb.planError = String(err?.message || err);
  } finally {
    jvNb.planLoading = false;
    jvNbDetectHw();
    jvNbRenderPlanCard(jvNb.planError || '');
    jvNbRenderTimeline();
    jvNbRenderStageMeta();
    jvNbRenderIdleSpec();
    jvNbRenderHistory();
    if (jvNb.planDirty) jvNbSchedulePlan();
  }
}
function jvNbShortCkpt(name) {
  let s = String(name || '').split(/[\\/]/).pop().replace(/\.safetensors$/i, '');
  s = s.replace(/^minimax[_-]h3[_-]/i, 'H3 ').replace(/_convrot/gi, '').replace(/_/g, ' ');
  return s || jvNbEV('自动匹配', 'Auto');
}
function jvNbLoraLabel(lora) {
  const low = String(lora || '').toLowerCase();
  if (!lora || low === 'none') return jvNbEV('原生完整采样', 'Native full sampling');
  if (low.includes('lightx2v') || low.includes('fl2v_turbo_8step')) return 'LightX2V 8-Step';
  if (low.includes('pika')) return 'Pika LCM';
  if (low.includes('4step') || low.includes('4_step')) return jvNbEV('4 步蒸馏加速', '4-step Turbo');
  return jvNbEV('加速 LoRA', 'Accel LoRA');
}
function jvNbCatalog() {
  const a = appStatus?.models?.catalog || [];
  const b = (typeof mgrScan !== 'undefined' && mgrScan?.catalog) ? mgrScan.catalog : [];
  const map = new Map();
  // /api/status 的 catalog 总是最新扫描结果，优先于模型管理页可能滞后的 mgrScan。
  b.concat(a).forEach(c => { if (c?.id) map.set(c.id, c); });
  return [...map.values()];
}
function jvNbCatalogIdFor(name) {
  const s = String(name || '').toLowerCase();
  if (!s) return '';
  const hit = jvNbCatalog().find(c => String(c.filename || '').toLowerCase() === s
    || (c.alt_filenames || []).some(x => String(x).toLowerCase() === s));
  if (hit) return hit.id;
  if (s.includes('qwen3vl')) return s.includes('int4') ? 'qwen3vl_int4' : 'qwen3vl_int8';
  if (s.includes('video_vae')) return s.includes('fp16') ? 'video_vae_fp16' : 'video_vae_int8';
  if (s.includes('fl2va') && s.includes('int8')) return 'dit_fl2va_int8';
  if (s.includes('fl2va') && s.includes('int4')) return 'dit_fl2va_int4';
  if (s.includes('ref2va') && s.includes('int8')) return 'dit_ref2va_int8';
  if (s.includes('ref2va') && s.includes('int4')) return 'dit_ref2va_int4';
  return '';
}
function jvNbBaseName(name) { return String(name || '').split(/[\\/]/).pop(); }
function jvNbPrecOf(name, fallback = '') {
  const s = String(name || '').toLowerCase();
  if (/nvfp4/.test(s)) return 'NVFP4';
  if (/int4|w4a8/.test(s)) return 'INT4';
  if (/int8|w8a8/.test(s)) return 'INT8';
  if (/bf16/.test(s)) return 'BF16';
  if (/fp16|fp32/.test(s)) return /fp32/.test(s) ? 'FP32' : 'FP16';
  return fallback ? String(fallback).toUpperCase() : '';
}
function jvNbPrecDesc(prec) {
  const p = String(prec || '').toUpperCase();
  if (p === 'INT4') return jvNbEV('INT4 低显存', 'INT4');
  if (p === 'INT8') return jvNbEV('INT8 高质量', 'INT8');
  if (p === 'NVFP4') return jvNbEV('NVFP4 极速', 'NVFP4');
  if (p === 'BF16' || p === 'FP16' || p === 'FP32') return jvNbEV(p + ' 高精度', p);
  return p || jvNbEV('自动精度', 'Auto');
}
/* 底模与 CLIP 的质量档位说明：INT4/NVFP4 低配友好，INT8 质效平衡，BF16 满血模型。 */
function jvNbQualityDesc(prec) {
  const p = String(prec || '').toUpperCase();
  if (p === 'INT8') return jvNbEV('质效平衡', 'Balanced');
  if (p === 'BF16' || p === 'FP16' || p === 'FP32') return jvNbEV('满血模型', 'Full');
  if (p === 'INT4' || p === 'NVFP4') return jvNbEV('低配友好', 'Low Spec');
  return jvNbEV('低配友好', 'Low Spec');
}
function jvNbRoleOf(name) {
  const s = String(name || '').toLowerCase();
  if (s.includes('fl2va') || s.includes('fl2v_') || s.includes('fl2v-')) return 'FL2VA';
  if (s.includes('ref2va') || s.includes('ref2v_') || s.includes('ref2v-')) return 'REF2VA';
  if (s.includes('remake_swap')) return 'REMAKE SWAP';
  if (s.includes('remake_edit')) return 'REMAKE EDIT';
  if (s.includes('image')) return 'IMAGE';
  return 'MINIMAX-H3';
}
function jvNbInstalledHas(list, name) {
  if (!name) return false;
  const s = jvNbBaseName(name).toLowerCase();
  return (list || []).some(x => jvNbBaseName(x.filename || x.name || '').toLowerCase() === s);
}
function jvNbCapOptions(key) {
  const dits = (appStatus?.models?.available_dit || []).filter(d => !String(d.role || '').includes('image') && d.role !== 'ideogram');
  const tes = appStatus?.models?.available_text_encoders || [];
  const loras = (appStatus?.models?.available_loras || []).filter(l => !String(l.role || '').includes('image') && !l.is_dwd_adapter);
  if (key === 'ck') return [{ value: 'auto', label: jvNbEV('自动匹配底座', 'Auto checkpoint') }]
    .concat(dits.map(d => ({ value: d.filename, label: `${d.label || jvNbShortCkpt(d.filename)}${d.precision ? ' · ' + d.precision : ''} · ${d.role || ''}` })));
  if (key === 'te') return [{ value: '', label: jvNbEV('自动文本编码器', 'Auto text encoder') }]
    .concat(tes.map(t => ({ value: t.filename, label: t.label || jvNbBaseName(t.filename) })));
  if (key === 'lora') return [
    { value: 'auto', label: jvNbEV('自动加速 LoRA（6步/4步）', 'Auto accel LoRA (6/4 steps)') },
    { value: 'none', label: jvNbEV('不使用 LoRA（完整采样）', 'No LoRA (full sampling)') }
  ].concat(loras.map(l => ({ value: l.filename, label: l.label || jvNbBaseName(l.filename) })));
  return [];
}
function jvNbCapValue(key) {
  if (key === 'ck') return jvNb.custom.checkpoint || 'auto';
  if (key === 'te') return jvNb.custom.text_encoder || '';
  if (key === 'lora') return jvNb.custom.lora || 'auto';
  return '';
}
function jvNbCapLabel(key) {
  const val = jvNbCapValue(key);
  const hit = jvNbCapOptions(key).find(o => o.value === val);
  return hit ? hit.label : (val || jvNbEV('自动匹配', 'Auto'));
}
function jvNbToggleCapMenu(key, ev) {
  if (ev) ev.stopPropagation();
  if (jvNb.configMode !== 'manual') return;
  jvNb.openCapMenu = jvNb.openCapMenu === key ? '' : key;
  jvNbRenderPlanCard();
}
function jvNbPickCapOption(key, value) {
  if (key === 'ck') jvNb.custom.checkpoint = value || 'auto';
  else if (key === 'te') jvNb.custom.text_encoder = value || '';
  else if (key === 'lora') jvNb.custom.lora = value || 'auto';
  jvNb.openCapMenu = '';
  jvNbRenderPlanCard();
  jvNbSchedulePlan();
}
function jvNbResolveModelCaps(eff) {
  const dits = appStatus?.models?.available_dit || [];
  const tes = appStatus?.models?.available_text_encoders || [];
  const loras = appStatus?.models?.available_loras || [];
  const cat = jvNbCatalog();
  const wantTier = jvNbPreferTier();
  const wantRole = jvNb.mode === 'fl2v' ? 'fl2va' : (jvNb.mode === 'ref2v' ? 'ref2va' : 'fl2va');
  // 从文件名推断量化档位：int8 一档、int4/nvfp4 归入 int4 一档。
  const tierOf = f => {
    const s = String(f || '').toLowerCase();
    if (/int8|w8a8/.test(s)) return 'int8';
    if (/int4|nvfp4|w4a8/.test(s)) return 'int4';
    return '';
  };
  // 主模型：优先取后端预检结果；按当前玩法角色（FL2VA / REF2VA）严格匹配，
  // 避免参考生视频尚未上传素材时后端归一到文生链路而让卡片停留在 FL2VA。
  const anticipated = (() => {
    const roleCands = dits.filter(d => String(d.role || '').toLowerCase() === wantRole);
    const tierHit = roleCands.find(d => String(d.precision || '').toLowerCase() === wantTier)?.filename
      || roleCands.find(d => tierOf(d.filename) === wantTier)?.filename
      || cat.find(x => x.id === `dit_${wantRole}_${wantTier}`)?.filename
      || roleCands[0]?.filename || '';
    return tierHit;
  })();
  // 底座档位必须与当前模式一致：后端预检的角色或档位不符（如 int8/int4 混搭）时改用前端预测，
  // 保证「速度优先=int4 / 画质优先=int8」的底模始终配套，不随显存漂移。
  const effCk = eff.checkpoint || '';
  const effCkOk = effCk && jvNbRoleOf(effCk) === wantRole.toUpperCase()
    && (!tierOf(effCk) || tierOf(effCk) === wantTier);
  const ck = effCkOk ? effCk : (anticipated || effCk);
  const ckInstalled = jvNbInstalledHas(dits, ck);
  const ckPrec = jvNbPrecOf(ck, eff.ckpt_precision || wantTier);
  const ckRole = jvNbRoleOf(ck);

  // 文本编码器：与底座同档位严格配套（速度优先 int4 / 画质优先 int8），
  // 后端预检档位不符时改用已安装同档位或目录推荐项，杜绝 int8 底模配 int4 CLIP 的错搭。
  const teCands = tes.filter(t => String(t.filename || '').toLowerCase().includes('qwen3vl'));
  const teTierHit = teCands.find(t => tierOf(t.filename) === wantTier)?.filename
    || cat.find(c => c.id === `qwen3vl_${wantTier}`)?.filename || '';
  const effTe = eff.text_encoder || '';
  const te = (effTe && (!tierOf(effTe) || tierOf(effTe) === wantTier)) ? effTe
    : (teTierHit || teCands[0]?.filename || effTe || '');
  const teInstalled = jvNbInstalledHas(tes, te);

  // 加速 LoRA：当前玩法角色的 6 步蒸馏版（Pika Flex），两种模式都用 6 步；
  // 后端预检结果角色/步数不符时改用目录推荐项。
  const effLoraOk = eff.lora && !['none', 'auto'].includes(eff.lora)
    && jvNbRoleOf(eff.lora) === wantRole.toUpperCase() && /6\s*step|pika/i.test(eff.lora);
  const lora = effLoraOk ? eff.lora
    : (loras.find(l => jvNbRoleOf(l.filename) === wantRole.toUpperCase() && /6\s*step|pika/i.test(l.filename || ''))?.filename
      || cat.find(c => c.id === `lora_pika_${wantRole}_6step`)?.filename || '');
  const loraNone = !lora || lora === 'none' || lora === 'auto';
  const loraInstalled = loraNone ? true : jvNbInstalledHas(loras, lora);
  const loraName = loraNone ? jvNbEV('原生完整采样', 'Native full sampling') : jvNbBaseName(lora);

  // VAE：视频 VAE(INT8) 与音频 VAE(FP32) 都是必装件，同样进缺失清单与「获取模型」勾选。
  const catById = id => cat.find(c => c.id === id);
  const vaeCap = (id, fbName) => {
    const entry = catById(id);
    const name = entry?.filename || fbName;
    return { name, installed: !!entry?.installed };
  };
  const vVae = vaeCap('video_vae_int8', 'minimax_h3_video_vae_int8_convrot.safetensors');
  const aVae = vaeCap('audio_vae_fp32', 'minimax_h3_audio_vae_fp32.safetensors');
  const stepsRaw = Number(eff.steps_resolved_raw || 0);
  const loraSteps = (() => {
    if (stepsRaw > 0) return stepsRaw;
    const s = String(lora || '').toLowerCase();
    const m = s.match(/(?:^|[^\d])([468])\s*step/);
    if (m) return Number(m[1]);
    if (/lcm6|pika/.test(s)) return 6;
    if (/lightx2v|8step/.test(s)) return 8;
    return 0;
  })();
  const tePrec = jvNbPrecOf(te, wantTier === 'int4' ? 'INT4' : 'INT8');
  const caps = [
    { key: 'ck', label: jvNbEV('主模型', 'Model'), name: jvNbBaseName(ck) || jvNbEV('自动匹配', 'Auto'), installed: ckInstalled,
      tags: [
        { cls: 'prec', text: jvNbPrecDesc(ckPrec) },
        { cls: 'role', text: ckRole },
        { cls: 'extra', text: jvNbQualityDesc(ckPrec) }
      ] },
    { key: 'te', label: 'CLIP', name: jvNbBaseName(te) || jvNbEV('自动匹配', 'Auto'), installed: teInstalled,
      tags: [
        { cls: 'prec', text: jvNbPrecDesc(tePrec) },
        { cls: 'role', text: 'QWEN3-VL' },
        { cls: 'extra', text: jvNbQualityDesc(tePrec) }
      ] },
    { key: 'lora', label: 'LoRA', name: loraName, installed: loraInstalled,
      tags: loraNone
        ? [{ cls: 'role', text: 'FULL' }, { cls: 'extra', text: jvNbEV('原生 25 步', '25 steps') }]
        : [
          { cls: 'prec', text: loraSteps ? jvNbEV(`${loraSteps} 步加速`, `${loraSteps}-Step`) : jvNbLoraLabel(lora).replace(/\s+/g, ' ').slice(0, 14).toUpperCase() },
          { cls: 'role', text: jvNbRoleOf(lora) },
          { cls: 'extra', text: jvNbEV('低显存加速', 'Low VRAM') }
        ] }
  ];
  // VAE 不在计划卡展示（下载即可用，无需配置），但生成防呆仍要求两件齐全。
  jvNb.vaeCaps = { video: vVae, audio: aVae };
  caps.forEach(c => {
    c.catId = jvNbCatalogIdFor(c.name);
    c.tags.push({ cls: c.installed ? 'ready' : 'missing', text: c.installed ? jvNbEV('就绪', 'Ready') : jvNbEV('缺失', 'Missing') });
  });
  return caps;
}
async function jvNbGetMissingModels() {
  const ids = [...new Set((jvNb.missingModels || []).map(m => m.catId).filter(Boolean))];
  if (!ids.length) return;
  if (typeof openModal === 'function') openModal('modelsModal');
  const go = () => {
    if (typeof modelChecks !== 'undefined') {
      modelChecks.clear();
      ids.forEach(id => modelChecks.add(id));
      if (typeof renderCatalogList === 'function') renderCatalogList();
      if (typeof updateModelCheckCount === 'function') updateModelCheckCount();
    }
    if (typeof jvShowDialog === 'function') jvShowDialog({
      title: jvNbEV('获取缺失模型', 'Get missing models'),
      desc: jvNbEV('缺失的模型已经被勾选，点击“一键下载”即可，或者通过模型右侧的两个标签手动下载并安装到指定位置。', 'Missing models are now selected. Click "Download Selected" or use the two tags on the right of each model to download manually and install to the chosen location.'),
      okText: jvNbEV('确定', 'OK'),
      onlyOk: true
    });
  };
  const hasCatalog = (typeof mgrScan !== 'undefined' && mgrScan?.catalog?.length) || appStatus?.models?.catalog?.length;
  if (hasCatalog || typeof loadMgrScan !== 'function') {
    go();
  } else {
    try { await loadMgrScan(); if (typeof renderCatalogList === 'function') renderCatalogList(); } catch (_) {}
    go();
  }
}
function jvNbRenderPlanCard(errText = '') {
  const card = jvNbEl('jvNbPlanCard');
  if (!card) return;
  jvNbSyncSegs();
  const labels = [jvNbEV('主模型', 'Model'), 'CLIP', 'LoRA'];
  if (jvNb.configMode === 'manual') {
    card.innerHTML = `<div class="jv-nb-model-caps">` + labels.map((lb, i) => {
      const key = ['ck', 'te', 'lora'][i];
      const cur = jvNbCapValue(key), opts = jvNbCapOptions(key), open = jvNb.openCapMenu === key;
      const menu = open ? `<div class="jv-nb-cap-menu" onclick="event.stopPropagation()">${opts.map(o =>
        `<button type="button" class="${o.value === cur ? 'active' : ''}" onclick="jvNbPickCapOption('${key}',this.dataset.val)" data-val="${esc(o.value)}" title="${esc(o.label)}">${esc(o.label)}</button>`).join('')}</div>` : '';
      return `<div class="jv-nb-model-cap"><span class="k">${esc(lb)}</span><span class="v jv-nb-cap-sel" onclick="jvNbToggleCapMenu('${key}',event)" title="${esc(jvNbCapLabel(key))}">${esc(jvNbCapLabel(key))}<i>▾</i></span>${menu}</div>`;
    }).join('') + `</div>`;
    jvNbEl('jvNbGetModelBtn')?.classList.add('jv-nb-hide');
    return;
  }
  const eff = jvNb.plan?.effective || {};
  const caps = jvNbResolveModelCaps(eff);
  jvNb.missingModels = caps.filter(c => !c.installed);
  // VAE 不展示但仍是必装件：缺失时进「获取模型」的勾选清单（catId 固定）。
  const vaeCaps = jvNb.vaeCaps || {};
  if (vaeCaps.video && !vaeCaps.video.installed) jvNb.missingModels.push({ key: 'vvae', label: jvNbEV('视频 VAE', 'Video VAE'), catId: 'video_vae_int8' });
  if (vaeCaps.audio && !vaeCaps.audio.installed) jvNb.missingModels.push({ key: 'avae', label: jvNbEV('音频 VAE', 'Audio VAE'), catId: 'audio_vae_fp32' });
  const getBtn = jvNbEl('jvNbGetModelBtn');
  if (getBtn) getBtn.classList.toggle('jv-nb-hide', !jvNb.missingModels.length);
  const rows = caps.map(c => `<div class="jv-nb-model-cap" data-tip="${esc(c.name)}"><span class="k">${esc(c.label)}</span><span class="v jv-nb-cap-tags">${c.tags.map(t => `<span class="jv-nb-cap-tag ${t.cls}">${esc(t.text)}</span>`).join('')}</span></div>`).join('');
  card.innerHTML = `<div class="jv-nb-model-caps">${rows}</div>`;
}
function jvNbEstimateWindows() {
  if (!jvNb.autoSeg) return 1;
  const fresh = jvNb.plan?.effective && jvNb.planKey === jvNbPlanFingerprint();
  if (fresh && jvNb.plan.effective.actual_windows) return Math.max(1, Number(jvNb.plan.effective.actual_windows) || 1);
  const frames = jvNbFrames(jvNb.seconds);
  const dur = frames / 24;
  const vram = jvNb.hw.vram || 8;
  const heavy = jvNbPreferTier() === 'int8';
  const tiers = [[6, 4, 3], [8, 6, 5], [12, 8, 7], [16, 10, 8.5], [20, 12, 10], [24, 16, 14]];
  let target = 22;
  for (const [cap, lo, hi] of tiers) { if (vram <= cap) { target = heavy ? hi : lo; break; } }
  const n = dur > target ? Math.max(2, Math.ceil(dur / target)) : 1;
  return Math.min(n, Math.max(2, Math.floor(frames / 73)));
}
function jvNbRenderTimeline() {
  const box = jvNbEl('jvNbTimeline');
  if (!box) return;
  const frames = jvNbFrames(jvNb.seconds);
  const n = jvNbEstimateWindows();
  const mp = jvNbResolvedMp();
  const segs = Array.from({ length: n }, (_, i) => `<div class="jv-nb-tl-seg">${n === 1 ? esc(jvNbEV('整段', 'Full')) : esc(jvNbEV('段 ' + (i + 1), 'Seg ' + (i + 1)))}</div>`).join('');
  const note = jvNb.autoSeg
    ? jvNbEV(`自动分段 · ${mp} MP · ${jvNb.hw.vram ? Math.round(jvNb.hw.vram) + 'G' : '自动'}显存 · 不接受手动分窗`, `Auto segmentation · ${mp} MP · ${jvNb.hw.vram ? Math.round(jvNb.hw.vram) + 'G' : 'Auto'} VRAM · no manual windows`)
    : jvNbEV('智能分段已关闭 · 整段直出（不接受手动分窗）', 'Auto segmentation off · single pass (no manual windows)');
  box.innerHTML = `<div class="jv-nb-tl-hd"><b>${esc(jvNbEV('自动时间轴', 'Auto Timeline'))}</b><span class="jv-nb-tl-stats"><span>${esc(jvNbEV('时长', 'Duration'))} <em>${jvNb.seconds}s</em></span><span>${esc(jvNbEV('帧数', 'Frames'))} <em>${frames}f</em></span><span>${esc(jvNbEV('窗口', 'Windows'))} <em>${n}</em></span></span></div><div class="jv-nb-tl-bar">${segs}</div><div class="jv-nb-tl-note">${esc(note)}</div>`;
}
function jvNbRenderHistory() {
  const box = jvNbEl('jvNbHistList');
  if (!box) return;
  const items = galleryItems || [];
  // 怀表图标（替代原沙漏，笔画更大更易辨认）：顶部提环 + 表冠 + 圆形表盘 + 时分针。
  const hgSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6.5V4M9.5 4h5"/><circle cx="12" cy="14" r="7.3"/><path d="M12 14V10M12 14l2.8 1.7"/></svg>';
  box.innerHTML = items.length ? items.map(it => {
    const isImg = /\.(png|jpe?g|webp|gif|bmp)$/i.test(String(it.name || it.url || '').split('?')[0]) || it.kind === 'image';
    const th = it.url
      ? `<img src="${esc(stThumbUrl({ url: it.url, media_type: isImg ? 'image' : 'video', name: it.name }))}" alt="" loading="lazy" />`
      : '<span style="font-size:16px;">🎬</span>';
    // 视频时长（秒→如 5s / 11.5s，小写 s）：短视频元数据用 seconds，换人类视频用 duration。
    const dur = Number(it.meta?.seconds ?? it.meta?.duration ?? 0);
    const durTxt = dur > 0 ? (Math.round(dur * 10) / 10).toFixed(1).replace(/\.0$/, '') + 's' : '';
    // 生成耗时：分钟:秒（分钟可超过 60，不折成小时）。
    const elapsedRaw = Number(it.meta?.elapsed_sec ?? it.elapsed_sec ?? 0);
    let elTxt = '';
    if (isFinite(elapsedRaw) && elapsedRaw >= 1) {
      const total = Math.floor(elapsedRaw);
      elTxt = String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
    }
    const tip = [it.name, jvWorkTime(it), durTxt, elTxt].filter(Boolean).join(' · ');
    // 三排布局：第一排日期；第二排怀表+生成耗时；第三排类型图标+视频时长。避免长耗时/多帧时长互相挤占显示不全。
    return `<div class="jv-nb-hist-item" onclick="stOpenDetail('${esc(it.name)}')" data-tip="${esc(tip)}"><span class="th">${th}</span><span class="tx"><span class="d">${esc(jvWorkTime(it))}</span><span class="e"><span class="hg">${hgSvg}</span><span class="tm">${esc(elTxt || '—')}</span></span>${durTxt ? `<span class="e">${stKindIconHtml(it)}<span class="dur">${esc(durTxt)}</span></span>` : ''}</span></div>`;
  }).join('')
    : `<div class="jv-nb-hist-empty">${esc(jvNbEV('暂无记录', 'No history'))}</div>`;
}

/* ---------- Stage & CTA rendering ---------- */
/* 各玩法右侧预览窗的空态使用说明（含音频写法）：随玩法切换与语言切换刷新 */
function jvNbRenderModeGuide() {
  const box = jvNbEl('jvNbModeGuide');
  if (!box) return;
  const audioTip = jvNbEV(
    '音频：选「有声视频」时引擎按提示词自由配音，提示词没写台词也可能导致角色乱说话、自行加音乐，请谨慎选择；默认的「仅环境音效」只生成画面里的真实声音（脚步、衣物摩擦、雨声等），无对白、无配乐，此时想让人物说话，在提示词里写台词标签，如 <d>[中文] 你好呀。</d>。',
    'Audio: with "Sound on", the model voices and scores freely — characters may talk or add music even if the prompt has no lines, so use it with care. The default "Ambient SFX" only generates real in-scene sounds (footsteps, clothes rustling, rain, etc.) with no dialogue and no music; to make a character speak, write a line tag in the prompt, e.g. <d>[English] Hi there.</d>');
  const guides = {
    t2v: [
      jvNbEV('文生视频：只需一句画面描述即可生成，无需上传任何素材。', 'Text to Video: a single line describing the scene is enough — no uploads needed.'),
      audioTip
    ],
    fl2v: [
      jvNbEV('首尾帧生视频：上传首帧与尾帧图像（点左侧媒体图标或素材库），引擎自动生成两帧之间的过渡动画；只传一帧时以该帧为起点生成。', 'First/Last Frame: upload a first and a last frame image (media button or asset library) and the engine generates the transition between them; with one image, it animates from that frame.'),
      audioTip
    ],
    ref2v: [
      jvNbEV('参考生视频：上传图像 / 视频 / 音频素材后，在提示词里输入 @ 引用（如 @Picture 1）；最多 12 张图、3 个视频、3 段音频。', 'Reference to Video: upload images / videos / audio, then reference them in the prompt with @ (e.g. @Picture 1); up to 12 images, 3 videos and 3 audio clips.'),
      audioTip
    ]
  };
  const items = guides[jvNb.mode] || guides.t2v;
  box.innerHTML = items.map(t => `<div class="jv-nb-mg-item">${esc(t)}</div>`).join('');
}
function jvNbRenderIdleSpec() {
  const el = jvNbEl('jvNbIdleSpec');
  if (!el) return;
  const freshPlan = jvNb.plan?.effective && jvNb.planKey === jvNbPlanFingerprint();
  const aspect = jvNb.aspect === 'auto' ? jvNbEV('自动比例', 'Auto aspect') : jvNb.aspect;
  const size = (freshPlan && jvNb.plan.effective.size) ? jvNb.plan.effective.size : jvNbResolvedSize(jvNbResolvedAspect(), jvNbResolvedMp());
  el.textContent = `${aspect} · ${jvNb.seconds}s · ${size} · ${jvNb.silent ? jvNbEV('静音', 'Muted') : (jvNb.audioStyle === 'ambient' ? jvNbEV('环境音效', 'Ambient SFX') : jvNbEV('原生配音', 'Native audio'))}`;
}
function jvNbRenderStatusPill() {
  const el = jvNbEl('jvNbStatusPill');
  if (!el) return;
  const map = { idle: ['', jvNbEV('待生成', 'Ready')], running: ['running', jvNbEV('生成中', 'Generating')], done: ['done', jvNbEV('已完成', 'Completed')], error: ['error', jvNbEV('未完成', 'Stopped')] };
  const [cls, txt] = map[jvNb.status] || map.idle;
  el.className = 'jv-nb-status-pill' + (cls ? ' ' + cls : '');
  el.textContent = txt;
}
function jvNbRenderStage() {
  const st = jvNb.status;
  // 成品预览按玩法独立：各玩法只显示自己的成品（用户点关闭后恢复默认空态），
  // 切换玩法时跟随当前玩法记忆显示 / 恢复。
  const fin = (!jvNb.running && st === 'done') ? (jvNbModeStage().stageOut || null) : null;
  const showVideo = !!(fin && !jvNbModeStage().stageClosed);
  jvNbEl('jvNbIdleBox')?.classList.toggle('jv-nb-hide', jvNb.running || st === 'error' || showVideo);
  jvNbEl('jvNbPvWrap')?.classList.toggle('jv-nb-hide', st !== 'running');
  jvNbEl('jvNbProgOverlay')?.classList.toggle('jv-nb-hide', st !== 'running');
  jvNbEl('jvNbErrorBox')?.classList.toggle('jv-nb-hide', st !== 'error');
  jvNbEl('jvNbStageActs')?.classList.toggle('jv-nb-hide', !(showVideo && !jvNb.running));
  const v = jvNbEl('jvNbOutVideo');
  const finUrl = fin?.url || '';
  if (v) {
    v.classList.toggle('hidden', !showVideo);
    if (showVideo && v.getAttribute('data-src') !== finUrl) {
      v.setAttribute('data-src', finUrl);
      v.src = finUrl;
      try { v.load(); v.volume = 1; if (typeof stPlayVideoUnmuted === 'function') stPlayVideoUnmuted(v); } catch (_) {}
    }
    if (!showVideo && !v.paused) { try { v.pause(); } catch (_) {} }
  }
  const dl = jvNbEl('jvNbDlBtn');
  if (dl && finUrl) { dl.href = finUrl; dl.setAttribute('download', fin?.name || 'video.mp4'); }
  const errT = jvNbEl('jvNbErrorTitle'), errTxt = jvNbEl('jvNbErrorText');
  if (errT) errT.textContent = jvNbEV('本次生成未完成', 'Generation did not finish');
  if (errTxt) errTxt.textContent = jvNb.statusMsg || jvNbEV('任务已停止或被取消。', 'Task was stopped or cancelled.');
  const rBtn = jvNbEl('jvNbRetryBtn'), lBtn = jvNbEl('jvNbLogsBtn');
  if (rBtn) rBtn.textContent = jvNbEV('重新尝试', 'Retry');
  if (lBtn) lBtn.textContent = jvNbT('nb.logsBtn', '查看运行日志');
  if (st === 'error') jvNbEl('jvNbPvPicBox')?.classList.add('hidden');
  jvNbRenderStatusPill();
  jvNbRenderIdleSpec();
}
function jvNbRenderStageMeta() {
  const box = jvNbEl('jvNbStageMeta');
  if (!box) return;
  const freshPlan = jvNb.plan?.effective && jvNb.planKey === jvNbPlanFingerprint();
  const eff = freshPlan ? jvNb.plan.effective : {};
  const aspect = jvNb.aspect === 'auto' ? (jvNbEV('比例自动(', 'Auto ratio (') + jvNbResolvedAspect() + ')') : jvNb.aspect;
  const size = eff.size || jvNbResolvedSize(jvNbResolvedAspect(), jvNbResolvedMp());
  const left = `${aspect} · ${size} · ${jvNb.seconds}s (${jvNbFrames(jvNb.seconds)}f)`;
  const ck = eff.checkpoint ? jvNbShortCkpt(eff.checkpoint) : jvNbEV('模型自动生成时匹配', 'Model auto-matched at run time');
  box.innerHTML = `<span>${esc(left)}</span><span class="mono" style="color:var(--ink-3);">${esc(ck)}${jvNb.autoFixNote ? ' · ' + esc(jvNb.autoFixNote) : ''}</span>`;
}
function jvNbSyncCta() {
  const btn = jvNbEl('jvNbCtaBtn'), lbl = jvNbEl('jvNbCtaLabel');
  if (!btn || !lbl) return;
  if (jvNb.submitting) {
    btn.disabled = true;
    lbl.textContent = jvNbEV('正在检查参数与提交…', 'Checking & submitting…');
  } else if (jvNb.running) {
    btn.disabled = !!jvNb.cancelling;
    lbl.textContent = jvNb.cancelling ? jvNbEV('正在停止…', 'Stopping…') : jvNbEV('停止生成', 'Stop Generation');
  } else {
    btn.disabled = false;
    lbl.textContent = jvNb.status === 'done' ? jvNbEV('✨再次生成', '✨Generate Again') : jvNbT('nb.ctaStart', '✨开始生成');
  }
}
function jvNbFullscreen() {
  const v = jvNbEl('jvNbOutVideo');
  if (!v || !v.src) return;
  try { if (v.requestFullscreen) v.requestFullscreen(); else v.webkitEnterFullscreen?.(); } catch (_) {}
}
function jvNbRetry() { jvNbStart(); }

/* ---------- Task lifecycle ---------- */
async function jvNbOnCta() {
  if (jvNb.running) return jvNbCancel();
  return jvNbStart();
}
async function jvNbStart() {
  if (jvNb.running || jvNb.submitting) return;
  jvNbDetectHw();
  const prompt = String(jvNb.prompt || '').trim();
  if (!prompt) {
    toast(jvNbEV('请先写一句画面描述（提示词）', 'Please enter a prompt describing your video first'));
    jvNbEl('jvNbPromptRich')?.focus();
    return;
  }
  if (jvNb.mode === 'fl2v' && !jvNb.assets.some(x => jvNbKind(x) === 'image')) {
    toast(jvNbEV('首尾帧模式请先在素材库上传至少一张图片', 'Upload at least one image in the asset library for first/last frame mode'));
    return;
  }
  if (jvNb.mode === 'ref2v' && !jvNb.assets.length) {
    toast(jvNbEV('参考生视频请先在素材库上传至少 1 个参考素材', 'Add at least one reference media item in the asset library'));
    return;
  }
  // 生成防呆：新手模式 5 件必装（主模型 / CLIP / LoRA / 视频 VAE / 音频 VAE），
  // 缺任一件都拦截并引导去模型管理下载；手动设置选「不使用 LoRA」时 LoRA 可缺（走完整 25 步）。
  const capsNow = jvNbResolveModelCaps(jvNb.plan?.effective || {});
  const loraOff = jvNb.customMode && ['none', ''].includes(String(jvNb.custom?.lora || ''));
  const needMiss = capsNow.filter(c => !(c.key === 'lora' && loraOff) && !c.installed)
    .map(c => ({ label: c.label, catId: c.catId }));
  const vCaps = jvNb.vaeCaps || {};
  if (vCaps.video && !vCaps.video.installed) needMiss.push({ label: jvNbEV('视频 VAE', 'Video VAE'), catId: 'video_vae_int8' });
  if (vCaps.audio && !vCaps.audio.installed) needMiss.push({ label: jvNbEV('音频 VAE', 'Audio VAE'), catId: 'audio_vae_fp32' });
  if (needMiss.length) {
    jvNb.missingModels = needMiss;
    const ok = await jvShowDialog({
      title: jvNbEV('缺少模型，无法开始生成', 'Missing required models'),
      desc: jvNbEV('以下必需模型尚未安装：', 'The following required models are not installed:') + '\n'
        + needMiss.map(m => '· ' + m.label).join('\n') + '\n'
        + jvNbEV('请先在模型管理中下载勾选的模型，再回来开始生成。', 'Download the checked models in Model Manager first, then start generating.'),
      okText: jvNbEV('去下载模型', 'Download models'),
      cancelText: jvNbEV('取消', 'Cancel')
    });
    if (ok) jvNbGetMissingModels();
    return;
  }
  jvNbToggleMedia(false);
  jvNb.submitting = true;
  jvNb.cancelling = false;
  jvNb.autoFixNote = '';
  jvNbSyncCta();
  try {
    let payload = jvNbBuildPayload();
    const preflight = async (p, fresh) => apiJson('/api/preview-cmd', {
      method: 'POST',
      body: JSON.stringify({ task: 'video', mode: 'beginner', fresh: !!fresh, params: p })
    });
    let plan = await preflight(payload, true);
    const hardErrs = pl => (pl?.conflicts || []).filter(c => c.severity === 'error' && c.hard !== false);

    if (!jvNbHasBaseModels() || hardErrs(plan).some(c => /未检测到.*主模型|未检测到可用的 MiniMax-H3/.test(c.message || ''))) {
      const ok = await jvShowDialog({
        title: jvNbEV('需要先下载视频底座模型', 'Video checkpoint required'),
        desc: jvNbEV('新手模式会自动匹配底座，但当前模型目录里还没有 MiniMax-H3 视频模型（FL2VA 或 Ref2VA）。是否打开模型管理下载推荐模型？', 'No MiniMax-H3 video checkpoint (FL2VA or Ref2VA) was found. Open Model Manager to download a recommended model?'),
        okText: jvNbEV('去下载模型', 'Download models'),
        cancelText: jvNbEV('取消', 'Cancel')
      });
      if (ok) openModal('modelsModal');
      return;
    }

    const vaeBlock = hardErrs(plan).find(c => /vae/i.test(String(c.id || '')));
    if (vaeBlock) {
      const ok = await jvShowDialog({
        title: jvNbEV('缺少 VAE 模型，无法开始生成', 'VAE model required'),
        desc: (vaeBlock.message || '') + '\n' + jvNbEV('请先到模型管理下载安装对应的 VAE 模型，再回来重新生成。', 'Download and install the required VAE in Model Manager, then try again.'),
        okText: jvNbEV('去下载模型', 'Download models'),
        cancelText: jvNbEV('取消', 'Cancel')
      });
      if (ok) openModal('modelsModal');
      return;
    }

    if (hardErrs(plan).length) {
      let fixed = { ...payload };
      for (let round = 0; round < 2; round++) {
        let changed = false;
        for (const c of hardErrs(plan)) {
          const fp = c.fix_patch;
          if (!fp || typeof fp !== 'object') continue;
          for (const [k, v] of Object.entries(fp)) {
            if (!JV_NB_FIX_KEYS.includes(k) || v === undefined || v === null) continue;
            if (k === 'checkpoint' && v !== 'auto' && !jvNb.customMode) continue;
            if (fixed[k] !== v) { fixed[k] = v; changed = true; }
          }
        }
        if (!changed) break;
        plan = await preflight(fixed, false);
      }
      if (hardErrs(plan).length) {
        jvNb.status = 'error';
        jvNb.statusMsg = hardErrs(plan).map(c => c.message).join('\n');
        jvNbRenderStage();
        toast(jvNbEV('参数预检发现冲突，已在预览框中列出详情', 'Pre-check found conflicts — details shown in the preview area'));
        return;
      }
      if (fixed.mp !== payload.mp) jvNb.autoFixNote = jvNbEV('已自动调整安全清晰度', 'Safety resolution auto-adjusted');
      payload = fixed;
    }

    jvNbEl('jvNbPvPicBox')?.classList.add('hidden');
    const bmp = jvNbEl('jvNbPvBitmap');
    if (bmp) { bmp.classList.add('hidden'); bmp.width = 0; }
    const hintText = jvNbEl('jvNbPvHintText');
    if (hintText) hintText.textContent = jvNbEV('正在提交任务并加载模型…', 'Submitting and loading models…');

    await apiJson('/api/generate/video', { method: 'POST', body: JSON.stringify(payload) });
    const st = await apiJson('/api/task').catch(() => ({}));
    jvNb.runSeq = Number(st?.run_seq) || 0;
    jvNb.taskMode = jvNb.mode; // 本次任务的成品归属当前玩法
    jvNb.running = true;
    jvNb.status = 'running';
    jvNb.statusMsg = '';
    jvNb.progressPct = 0;
    jvNb.progressText = jvNbEV('任务已启动，准备加载模型…', 'Started, preparing models…');
    jvNb.elapsedText = '00:00:00';
    jvNb.lastLogLine = '';
    jvNb.taskPayload = payload;
    // 解耦：新手模式不写入全局 jv_gw_task（其他玩法用来恢复参数/重开独立预览窗），
    // 避免切页后把新手模式的参数灌进其他页面；本页进度由 /api/task 的 run_seq 精确跟踪。
    jvNbRenderStage();
    jvNbTickTask({ running: true, progress_pct: 0, progress_text: jvNb.progressText, elapsed_text: '' });
    if (typeof startTaskWatch === 'function') startTaskWatch();
    if (typeof loadGallery === 'function') loadGallery();
  } catch (err) {
    jvNb.running = false;
    jvNb.status = 'error';
    jvNb.statusMsg = jvNbEV('提交失败：', 'Submit failed: ') + (err?.message || err);
    jvNbRenderStage();
    toast(jvNb.statusMsg);
  } finally {
    jvNb.submitting = false;
    jvNbSyncCta();
  }
}
async function jvNbCancel() {
  if (!jvNb.running || jvNb.cancelling) return;
  jvNb.cancelling = true;
  jvNbSyncCta();
  try {
    await apiJson('/api/task/cancel', { method: 'POST' });
    const pt = jvNbEl('jvNbProgText');
    if (pt) pt.textContent = jvNbEV('正在停止生成，请稍候…', 'Stopping generation…');
  } catch (err) {
    toast(jvNbEV('停止任务失败：', 'Failed to stop: ') + (err?.message || err));
    jvNb.cancelling = false;
    jvNbSyncCta();
  }
}
function jvNbTickTask(st) {
  const pct = Math.max(0, Math.min(100, Number(st.progress_pct ?? st.progress ?? 0) || 0));
  jvNb.progressPct = pct;
  jvNb.progressText = (window.I18n?.taskText ? I18n.taskText(st.progress_text) : st.progress_text) || st.progress_text || jvNbEV('正在生成画面…', 'Generating…');
  if (st.elapsed_text) jvNb.elapsedText = st.elapsed_text;

  if (!st.running) {
    jvNb.running = false;
    jvNb.cancelling = false;
    jvNb.runSeq = 0;
    if (st.last_error) {
      jvNb.status = 'error';
      jvNb.statusMsg = st.last_error;
    } else if (st.last_result?.url && ['video', 'image'].includes(st.last_result.kind)) {
      const url = st.last_result.url;
      const name = st.last_result.name || String(url).split('/').pop() || 'video.mp4';
      jvNb.outUrl = url;
      jvNb.outName = name;
      jvNb.status = 'done';
      // 成品归属发起任务时所在的玩法：进入该玩法恢复显示，其他玩法各自独立。
      jvNb.taskMode = jvNb.taskMode || jvNb.mode;
      const msDone = jvNbModeStage(jvNb.taskMode);
      msDone.stageOut = { url, name };
      msDone.stageClosed = false;
      jvNb.history.unshift({
        url, name,
        prompt: jvNb.taskPayload?.prompt || jvNb.prompt,
        ts: Date.now(),
        seconds: jvNb.taskPayload?.seconds || jvNb.seconds
      });
      jvNb.curHistIdx = 0;
    } else {
      jvNb.status = jvNb.outUrl ? 'done' : 'idle';
      jvNb.statusMsg = '';
    }
    jvNbRenderStage();
    jvNbRenderStageMeta();
    jvNbRenderTimeline();
    jvNbRenderHistory();
    jvNbSyncCta();
    return;
  }

  const pt = jvNbEl('jvNbProgText'), pp = jvNbEl('jvNbProgPct'), pf = jvNbEl('jvNbProgFill'), ptim = jvNbEl('jvNbProgTime');
  if (pt) pt.textContent = jvNb.progressText;
  if (pp) pp.textContent = `${Math.round(pct)}%`;
  if (pf) pf.style.width = pct.toFixed(1) + '%';
  if (ptim) ptim.textContent = jvNb.elapsedText || '';
  const pl = jvNbEl('jvNbProgLog');
  if (pl && jvNb.lastLogLine) pl.textContent = jvNb.lastLogLine;
  const hintTxt = jvNbEl('jvNbPvHintText');
  if (hintTxt) hintTxt.textContent = jvNb.progressText + (pct > 0 ? ` · ${Math.round(pct)}%` : '');
  const box = jvNbEl('jvNbPvPicBox'), hint = jvNbEl('jvNbPvHint');
  if (box && hint) hint.classList.toggle('jv-nb-hide', !box.classList.contains('hidden'));
}

function jvNbOnEnter() {
  jvNbDetectHw();
  jvNbRenderMediaFloat();
  jvNbRenderFl2vSlots();
  jvNbRenderAssetSlots();
  jvNbSyncPromptUI();
  jvNbSyncMediaBtn();
  jvNbSyncSegs();
  jvNbSyncCta();
  jvNbRenderModeGuide();
  jvNbRenderStage();
  jvNbRenderStageMeta();
  jvNbRenderPlanCard(jvNb.planError || '');
  jvNbRenderTimeline();
  jvNbRenderHistory();
  jvNbSchedulePlan();
  if (jvNb.status === 'running' && typeof stFitHudPic === 'function') requestAnimationFrame(stFitHudPic);
}
function jvNbInit() {
  if (jvNb.initialized) return;
  jvNb.initialized = true;
  jvNbOnEnter();
  document.addEventListener('i18n:change', () => {
    jvNbRenderMediaFloat();
    jvNbRenderFl2vSlots();
    jvNbRenderAssetSlots();
    jvNbSyncPromptUI();
    jvNbSyncMediaBtn();
    jvNbRenderModeGuide();
    jvNbRefreshPromptTags();
    jvNbSyncCta();
    jvNbRenderStage();
    jvNbRenderStageMeta();
    jvNbRenderPlanCard(jvNb.planError || '');
    jvNbRenderTimeline();
    jvNbRenderHistory();
    jvNbDetectHw();
  });
  document.addEventListener('click', ev => {
    if (jvNb.openCapMenu && !ev.target?.closest?.('.jv-nb-cap-menu') && !ev.target?.closest?.('.jv-nb-cap-sel')) {
      jvNb.openCapMenu = '';
      jvNbRenderPlanCard();
    }
    if (!ev.target?.closest?.('#jvNbPromptRich') && !ev.target?.closest?.('#jvNbAtPop')) jvNbCloseAtPop();
  });
  setTimeout(() => { jvNbDetectHw(); jvNbSchedulePlan(); }, 1500);
  // 模型下载/删除后后端状态刷新会派发 jvStatusUpdated：
  // 无需切页即可重算「缺失模型」与「获取模型」按钮（含 VAE / CLIP / LoRA）。
  window.addEventListener('jvStatusUpdated', () => {
    if (document.getElementById('stPageNewbie')?.classList.contains('active')) jvNbSchedulePlan();
  });
}
jvNbInit();
