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
