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
