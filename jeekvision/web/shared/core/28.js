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
