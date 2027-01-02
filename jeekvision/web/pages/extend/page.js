/* ================= 视频续写独立工作台（其他玩法 · 视频续写） ================= */
const JV_EX_CATALOG = {
  int4: { ckptId: 'dit_fl2va_int4', ckptFile: 'minimax-h3-fl2va-int4.safetensors', teId: 'qwen3vl_int4', teFile: 'qwen3vl_32b_minimax_h3_int4.safetensors' },
  int8: { ckptId: 'dit_fl2va_int8', ckptFile: 'minimax_h3_fl2va_pruned_int8_convrot.safetensors', teId: 'qwen3vl_int8', teFile: 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors' }
};
const JV_EX_RES_MP = { '480P': '0.4', '544P': '0.5', '640P': '0.7', '736P': '0.98', '864P': '1.5', '1088P': '2.0', '1440P': '2.0' };
const JV_EX_VIDEO_SIZE_MAP = {
  '0.4': { '16:9': '832x480', '9:16': '480x832', '4:3': '736x544', '3:4': '544x736', '1:1': '640x640' },
  '0.5': { '16:9': '928x544', '9:16': '544x928', '4:3': '832x608', '3:4': '608x832', '1:1': '704x704' },
  '0.7': { '16:9': '1120x640', '9:16': '640x1120', '4:3': '960x736', '3:4': '736x960', '1:1': '832x832' },
  '0.98': { '16:9': '1312x736', '9:16': '736x1312', '4:3': '1152x864', '3:4': '864x1152', '1:1': '992x992' },
  '1.5': { '16:9': '1632x928', '9:16': '928x1632', '4:3': '1408x1056', '3:4': '1056x1408', '1:1': '1216x1216' },
  '2.0': { '16:9': '1888x1056', '9:16': '1056x1888', '4:3': '1632x1216', '3:4': '1216x1632', '1:1': '1408x1408' }
};
const jvExEl = id => document.getElementById(id);
const jvEx = {
  cfgMode: 'auto', tier: 'int4', effectiveTier: 'int4', rec: JV_EX_CATALOG.int4,
  dir: 'after', overlap: 39, overlapIncluded: false, seconds: 5, durFrames: 124,
  segMode: 'auto', segFrames: 175, segOverlap: 39, segCount: 1, autoSegCount: 1,
  aspect: 'auto', res: 'auto', custW: 736, custH: 1312,
  video: null, assets: [], outUrl: '', running: false, submitting: false, runSeq: 0,
  atActive: -1, mediaOpen: false, logOpen: false, hw: { vram: 0, ram: 0 }
};
// 任务轮询（startTaskWatch）通过 window.jvEx 读取续写页运行态，顶层 const 不会挂到 window。
window.jvEx = jvEx;
function jvExEV(zh, en) { return window.I18n?.language === 'en' ? en : zh; }
function jvExSecondsToFrames(sec) {
  const s = Math.max(1, Math.min(120, Number(sec) || 1));
  return 17 * Math.max(1, Math.ceil((s * 24 - 5) / 17)) + 5;
}
function jvExFramesToSeconds(fr) {
  return Math.max(1, Math.round((Number(fr) - 5) / 24));
}
// 后端按 aspect × mp 查表生成 --size，会忽略前端 size；自动/自定义比例必须由实际宽高反推 aspect。
function jvExSizeToAspect(size) {
  const m = /^(\d+)x(\d+)$/i.exec(String(size || ''));
  if (!m) return '16:9';
  const r = Number(m[1]) / Number(m[2]);
  return r > 1.45 ? '16:9' : (r < 0.72 ? '9:16' : (r > 1.12 ? '4:3' : (r < 0.9 ? '3:4' : '1:1')));
}
function jvExOnTabChange() {
  jvExDetectHardware();
  jvExSyncStatus();
  jvExSyncPlayers();
  jvExInitDefaultPrompt();
  jvExRefreshPromptTags();
  jvExRenderAssets();
}
function jvExDetectHardware() {
  const env = appStatus?.env || {};
  const d = env.doctor || {};
  const vram = Number(d.vram_total_gb || 0), ram = Number(env.ram_total_gb || 0);
  jvEx.hw = { vram, ram };
  const recTier = (vram >= 16 || ram >= 64) ? 'int8' : 'int4';
  jvEx.tier = recTier;
  jvEx.rec = JV_EX_CATALOG[recTier];
  const models = appStatus?.models || {};
  const dits = models.available_dit || [], tes = models.available_text_encoders || [], loras = models.available_loras || [];
  const eq = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const isBase = x => /fl2va|ref2va/i.test(String(x?.filename || '') + ' ' + String(x?.role || '')) && !/image|remake/i.test(String(x?.role || ''));
  const bases = dits.filter(isBase);
  const pickPrec = prec => bases.find(x => eq(x.precision, prec) && !x.unpruned) || bases.find(x => eq(x.precision, prec));
  const hit = pickPrec(recTier) || pickPrec(recTier === 'int4' ? 'int8' : 'int4') || bases[0] || null;
  jvEx.effectiveTier = hit?.precision === 'int8' || hit?.precision === 'int4' ? hit.precision : recTier;
  const te = tes.find(x => eq(x.filename, (JV_EX_CATALOG[jvEx.effectiveTier] || jvEx.rec).teFile)) || tes[0] || null;
  const accel = (loras || []).find(x => /4step|4_step|pika/i.test(String(x?.filename || ''))) || null;
  jvEx.installed = { base: hit, te, accel, dits, tes, loras };
  jvExFillManualSelects();
  jvExSyncStatus();
}
function jvExFillManualSelects() {
  const dits = (appStatus?.models?.available_dit || []).filter(d => !String(d.role || '').includes('image') && d.role !== 'ideogram');
  const tes = appStatus?.models?.available_text_encoders || [];
  const loras = appStatus?.models?.available_loras || [];
  const ck = jvExEl('jvExManualCkpt'), te = jvExEl('jvExManualTe'), lo = jvExEl('jvExManualLora');
  if (ck) {
    const prev = ck.value;
    ck.innerHTML = '<option value="auto">' + jvExEV('自动（推荐底模）', 'Auto (recommended)') + '</option>' + dits.map(d =>
      `<option value="${esc(d.filename)}">${esc(d.label || d.filename)}${d.precision ? ' · ' + esc(d.precision) : ''}</option>`).join('');
    ck.value = [...ck.options].some(o => o.value === prev) ? prev : 'auto';
  }
  if (te) {
    const prev = te.value;
    te.innerHTML = '<option value="">' + jvExEV('自动（推荐编码器）', 'Auto (recommended)') + '</option>' + tes.map(t =>
      `<option value="${esc(t.filename)}">${esc(t.label || t.filename)}</option>`).join('');
    te.value = [...te.options].some(o => o.value === prev) ? prev : '';
  }
  if (lo) {
    const prev = lo.value;
    lo.innerHTML = '<option value="none">' + jvExEV('不使用 LoRA', 'No LoRA') + '</option>' + loras.map(l =>
      `<option value="${esc(l.filename)}">${esc(l.filename)}</option>`).join('');
    lo.value = [...lo.options].some(o => o.value === prev) ? prev : 'none';
  }
}
function jvExSetCfgMode(mode) {
  jvEx.cfgMode = mode === 'manual' ? 'manual' : 'auto';
  const sel = jvExEl('jvExCfgModeSel'); if (sel) sel.value = jvEx.cfgMode;
  jvExEl('jvExCfgAuto')?.classList.toggle('jv-sw-hidden', jvEx.cfgMode !== 'auto');
  jvExEl('jvExCfgManual')?.classList.toggle('jv-sw-hidden', jvEx.cfgMode !== 'manual');
  jvExSyncStatus();
}
function jvExOnManualChange() {
  jvExSyncStatus();
}
function jvExSyncGenBtn() {
  const btn = jvExEl('jvExGenBtn');
  if (!btn) return;
  btn.disabled = !!jvEx.submitting;
  btn.textContent = jvEx.submitting
    ? jvExEV('⏳ 提交中...', '⏳ Submitting…')
    : (jvEx.running ? jvExEV('■ 停止生成', '■ Stop') : jvExEV('开始生成', 'Start'));
}
function jvExSyncStatus() {
  jvExSyncGenBtn();
  const st = jvExEl('jvExModelStatus'), nm = jvExEl('jvExModelNames'), getBtn = jvExEl('jvExGetModelBtn');
  const inst = jvEx.installed || { base: null, te: null, accel: null };
  if (getBtn) getBtn.classList.toggle('jv-sw-hidden', jvEx.cfgMode === 'manual' || !!inst.base);
  if (st) {
    if (jvEx.cfgMode === 'manual') {
      const ck = jvExEl('jvExManualCkpt')?.value || 'auto';
      st.textContent = jvExEV('🟢 手动配置', '🟢 Manual config');
      if (nm) nm.textContent = ck === 'auto' ? jvExEV('底模与 LoRA 自动匹配', 'Checkpoint and LoRA auto-matched') : ck;
    } else {
      st.textContent = inst.base ? jvExEV('🟢 模型就绪', '🟢 Models ready') : jvExEV('🔴 模型缺失', '🔴 Models missing');
    }
  }
  if (nm && jvEx.cfgMode !== 'manual') {
    if (!inst.base) {
      nm.textContent = jvExEV(`推荐 ${jvEx.rec.ckptFile} · ${jvEx.rec.teFile}`, `Recommended ${jvEx.rec.ckptFile} · ${jvEx.rec.teFile}`);
    } else {
      const found = [inst.base.filename];
      if (inst.te) found.push(inst.te.filename);
      if (inst.accel) found.push(inst.accel.filename);
      const fallbackNote = (jvEx.tier === 'int4' && jvEx.effectiveTier === 'int8')
        ? jvExEV('（推荐 INT4，本机仅装 INT8，已默认使用 INT8）', '(INT4 recommended, only INT8 installed — using INT8)') : '';
      nm.textContent = (fallbackNote ? fallbackNote + ' ' : '') + '（' + found.join(' · ') + '）';
    }
  }
  if (!jvEx.running && !jvEx.submitting) {
    jvExSetStatus(jvEx.video
      ? jvExEV('就绪 · 点击「开始生成」续写视频', 'Ready · click "Start" to continue the video')
      : jvExEV('就绪 · 请上传续写原片视频', 'Ready · upload the source video to continue'), '');
    jvExSetBarState('idle');
  }
  jvExRefreshSegCount();
}
function jvExJumpGetModels() {
  const rec = JV_EX_CATALOG[jvEx.effectiveTier] || JV_EX_CATALOG.int4;
  const ids = [rec.ckptId, rec.teId];
  if (typeof openModal === 'function') openModal('modelsModal');
  const go = () => {
    if (typeof modelChecks === 'undefined') return;
    modelChecks.clear();
    ids.forEach(id => modelChecks.add(id));
    if (typeof renderCatalogList === 'function') renderCatalogList();
    if (typeof updateModelCheckCount === 'function') updateModelCheckCount();
  };
  if (typeof mgrScan !== 'undefined' && mgrScan?.catalog?.length) go();
  else if (typeof loadMgrScan === 'function') loadMgrScan().then(go);
}
function jvExSetDir(dir) {
  jvEx.dir = dir === 'before' ? 'before' : 'after';
  document.querySelectorAll('#jvExDirSeg .jv-ex-seg-btn').forEach(b => b.classList.toggle('active', b.dataset.val === jvEx.dir));
  jvExSyncPlayers();
  jvExSyncTransitionUI();
}
function jvExSetOverlap(n) {
  const v = Number(n) || 39;
  jvEx.overlap = v;
  document.querySelectorAll('#jvExFramesSeg .jv-ex-seg-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.val) === v));
  jvExSyncTransitionUI();
}
function jvExSetOverlapIncluded(included) {
  jvEx.overlapIncluded = included !== false;
  document.querySelectorAll('#jvExIncludeSeg .jv-ex-seg-btn').forEach(b =>
    b.classList.toggle('active', (b.dataset.val === 'inside') === jvEx.overlapIncluded));
  jvExSyncTransitionUI();
}
function jvExTotalFrames() {
  return Math.max(22, jvEx.durFrames + (jvEx.overlapIncluded ? 0 : jvEx.overlap));
}
function jvExSetSegMode(mode) {
  jvEx.segMode = ['auto', 'manual', 'off'].includes(mode) ? mode : 'auto';
  document.querySelectorAll('#jvExSegModeSeg .jv-ex-seg-btn').forEach(b => b.classList.toggle('active', b.dataset.val === jvEx.segMode));
  if (jvEx.segMode !== 'manual') jvExEl('jvExPopManualSeg')?.classList.add('jv-sw-hidden');
  jvExRefreshSegCount();
}
function jvExOnManualSeg() {
  // 滑块 step=17 只落在 17k+5 合法帧网格上（对齐 H3 生成网格，避免任意值导致生成失败）；
  // 这里再统一吸附一次，防止程序赋值越网。
  const wf = jvExSnapWf(Number(jvExEl('jvExSegFrames')?.value) || 175);
  const wo = jvExSnapWo(Number(jvExEl('jvExSegOverlap')?.value) || 39, wf);
  jvEx.segFrames = wf;
  jvEx.segOverlap = wo;
  const s = jvExEl('jvExSegFrames'), o = jvExEl('jvExSegOverlap');
  if (s && Number(s.value) !== wf) s.value = String(wf);
  if (o && Number(o.value) !== wo) o.value = String(wo);
  const a = jvExEl('jvExSegFramesVal'), b = jvExEl('jvExSegOverlapVal');
  if (a) a.textContent = jvEx.segFrames;
  if (b) b.textContent = jvEx.segOverlap;
  jvExRefreshSegCount();
}
/* 重置按钮：每段帧数 / 段间重叠帧数各自恢复默认值（对齐专业模式分段面板的交互）。 */
function jvExResetSegVal(kind) {
  if (kind === 'frames') {
    jvEx.segFrames = 175;
    const s = jvExEl('jvExSegFrames'); if (s) s.value = '175';
  } else {
    jvEx.segOverlap = 39;
    const o = jvExEl('jvExSegOverlap'); if (o) o.value = '39';
  }
  jvExOnManualSeg();
}
/* 分段数量 UI：自动分段走 /api/preview-cmd 的权威预测（同 predict_auto_beats 判据）；
   手动分段用与后端一致的 17k+5 对齐与窗口计数公式，本地实时算出分了几段。 */
function jvExSnapWf(raw) {
  const k = Math.max(4, Math.round(((Number(raw) || 141) - 5) / 17));
  return 17 * k + 5;
}
function jvExSnapWo(raw, wf) {
  const maxJ = Math.max(1, Math.floor((wf - 5) / 17) - 1);
  const base = Number(raw) || 39;
  const j = Math.max(1, Math.min(maxJ, Math.round((base - 5) / 17)));
  return 17 * j + 5;
}
function jvExCountWindows(frames, wf, wo) {
  if (frames <= wf) return 1;
  const stride = Math.max(17, wf - wo);
  return 1 + Math.ceil((frames - wf) / stride);
}
function jvExManualSegCount() {
  const wf = jvExSnapWf(jvEx.segFrames);
  const wo = jvExSnapWo(jvEx.segOverlap, wf);
  return Math.max(1, jvExCountWindows(jvExTotalFrames(), wf, wo));
}
function jvExApplySegCount(count, manual) {
  const btn = jvExEl('jvExSegCountBtn');
  const n = Math.max(1, Number(count) || 1);
  jvEx.segCount = n;
  if (!btn) return;
  btn.classList.toggle('is-manual', !!manual);
  btn.classList.toggle('is-readonly', !manual);
  if (manual) btn.textContent = jvExEV(`⚙ ${n} 段`, `⚙ ${n} seg${n > 1 ? 's' : ''}`);
  else btn.textContent = n <= 1 ? jvExEV('整段直出', 'Single pass') : jvExEV(`${n} 段`, `${n} seg${n > 1 ? 's' : ''}`);
}
let __jvExSegCountTimer = null, __jvExSegCountSeq = 0;
function jvExRefreshSegCount() {
  const btn = jvExEl('jvExSegCountBtn');
  if (!btn) return;
  if (jvEx.segMode === 'manual') {
    clearTimeout(__jvExSegCountTimer);
    __jvExSegCountSeq++;
    jvExApplySegCount(jvExManualSegCount(), true);
    return;
  }
  if (jvEx.segMode === 'off') {
    // 整段直出：固定不分段，只读展示，无需请求后端预测。
    clearTimeout(__jvExSegCountTimer);
    __jvExSegCountSeq++;
    jvExApplySegCount(1, false);
    return;
  }
  jvExApplySegCount(jvEx.autoSegCount || 1, false);
  clearTimeout(__jvExSegCountTimer);
  __jvExSegCountTimer = setTimeout(jvExFetchAutoSegCount, 350);
}
async function jvExFetchAutoSegCount() {
  if (jvEx.segMode !== 'auto') return;
  const seq = ++__jvExSegCountSeq;
  try {
    const payload = jvExBuildPayload();
    const plan = await apiJson('/api/preview-cmd', {
      method: 'POST',
      body: JSON.stringify({ task: 'video', mode: 'pro', fresh: false, params: payload })
    });
    if (seq !== __jvExSegCountSeq || jvEx.segMode !== 'auto') return;
    const eff = plan?.effective || {};
    const n = eff.use_window ? Math.max(1, Number(eff.actual_windows) || 1) : 1;
    jvEx.autoSegCount = n;
    jvExApplySegCount(n, false);
  } catch (err) {
    if (seq !== __jvExSegCountSeq || jvEx.segMode !== 'auto') return;
    jvEx.autoSegCount = 1;
    jvExApplySegCount(1, false);
  }
}
function jvExOnSegCountClick() {
  if (jvEx.segMode !== 'manual') return;
  jvSwPop('jvExPopManualSeg');
}
function jvExOnSeconds() {
  const sec = Math.max(1, Math.min(120, Number(jvExEl('jvExSeconds')?.value) || 5));
  jvEx.seconds = sec;
  jvEx.durFrames = jvExSecondsToFrames(sec);
  const f = jvExEl('jvExDurFrames'); if (f) f.value = String(jvEx.durFrames);
  jvExSyncTransitionUI();
}
/* 续写时长帧数：编辑过程中完全自由（输入与上下箭头都不回写、不吸附），失焦时按就近原则吸附到 17k+5 帧网格。 */
function jvExOnDurFramesInput() {
  const raw = Number(jvExEl('jvExDurFrames')?.value);
  if (!Number.isFinite(raw) || raw <= 0) return; // 编辑中间态（空/半个数字）不动状态，等失焦处理
  const clamped = Math.max(22, Math.min(2885, Math.round(raw)));
  jvEx.durFrames = clamped;
  jvEx.seconds = jvExFramesToSeconds(clamped);
  jvExSyncTransitionUI();
}
function jvExOnDurFramesBlur() {
  const el = jvExEl('jvExDurFrames');
  const raw = Number(el?.value);
  if (!Number.isFinite(raw) || raw <= 0) { // 空值或非法输入：恢复当前有效帧数
    if (el) el.value = String(jvEx.durFrames);
    jvExSyncTransitionUI();
    return;
  }
  // 就近吸附：更接近向上取整就向上，更接近向下取整就向下（17k+5 帧网格）
  const kDown = Math.max(1, Math.floor((raw - 5) / 17));
  const down = 17 * kDown + 5, up = 17 * (kDown + 1) + 5;
  const snap = (raw - down) <= (up - raw) ? down : up;
  const fr = Math.max(22, Math.min(2885, snap));
  jvEx.durFrames = fr;
  jvEx.seconds = jvExFramesToSeconds(fr);
  if (el) el.value = String(fr);
  const s = jvExEl('jvExSeconds'); if (s) s.value = String(jvEx.seconds);
  jvExSyncTransitionUI();
}
function jvExSyncPlayers() {
  const src = jvExEl('jvExSrcBox'), out = jvExEl('jvExOutBox');
  const after = jvEx.dir === 'after';
  if (src) src.style.order = after ? '1' : '3';
  if (out) out.style.order = after ? '3' : '1';
  jvExSyncTransitionUI();
}
function jvExSyncTransitionUI() {
  const arrow = jvExEl('jvExArrow');
  if (arrow) arrow.innerHTML = jvEx.dir === 'after'
    ? '<path d="M4 11h26V4l14 13-14 13v-7H4z"/>'
    : '<path d="M44 11H18V4L4 17l14 13v-7h26z"/>';
  const film = jvExEl('jvExFilm');
  if (film) {
    const bars = film.querySelectorAll('i');
    bars.forEach((b, i) => b.classList.toggle('overlap', jvEx.dir === 'after' ? i >= bars.length - 2 : i < 2));
  }
  const cap = jvExEl('jvExFilmCap');
  if (cap) cap.textContent = jvExEV(`过渡帧 ${jvEx.overlap} 帧 · ${jvEx.dir === 'after' ? '原片尾部' : '原片开头'}`,
    `Bridge ${jvEx.overlap} frames · ${jvEx.dir === 'after' ? 'tail' : 'head'}`);
  const total = jvExEl('jvExTotalFramesCap');
  if (total) total.textContent = jvExEV(`视频总帧数 ${jvExTotalFrames()} 帧`,
    `Total ${jvExTotalFrames()} frames`);
  jvExRefreshSegCount();
}
function jvExPickVideo() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'video/*,.safetensors';
  inp.onchange = () => { if (inp.files?.[0]) jvExSetVideoFromUpload(inp.files[0]); };
  inp.click();
}
/* Latent 预览信息卡：展示上传接口能识别到的文件信息（大小 / 格式 / 张量形状与精度）。 */
function jvExLatentInfoHtml(meta, name) {
  const tensors = Array.isArray(meta?.tensors) ? meta.tensors : [];
  const rows = [
    [jvExEV('文件', 'File'), String(name || '')],
    [jvExEV('类型', 'Type'), jvExEV('Latent 潜变量文件（无损续写锚点）', 'Latent file (lossless extend anchor)')],
  ];
  if (meta?.size_mb) rows.push([jvExEV('大小', 'Size'), `${meta.size_mb} MB`]);
  if (meta?.format) rows.push([jvExEV('格式', 'Format'), String(meta.format)]);
  rows.push([jvExEV('张量数量', 'Tensors'), String(meta?.tensor_count ?? tensors.length ?? 0)]);
  const rowHtml = rows.map(([k, v]) =>
    `<div style="display:flex;gap:8px;line-height:1.5;"><span style="flex:0 0 auto;color:var(--ink-3);">${esc(k)}</span><span style="color:var(--ink);word-break:break-all;">${esc(v)}</span></div>`).join('');
  const tensorHtml = tensors.length ? `<div style="margin-top:4px;border-top:1px solid var(--line);padding-top:6px;display:flex;flex-direction:column;gap:2px;">`
    + tensors.map(t => `<div style="font-family:ui-monospace,Consolas,monospace;font-size:10.5px;color:var(--ink-3);word-break:break-all;">· ${esc(t.name || '')} <span style="color:var(--purple);">${esc(t.dtype || '')}</span> [${esc((t.shape || []).join(', '))}]</div>`).join('')
    + `</div>` : '';
  return rowHtml + tensorHtml;
}
async function jvExSetVideoFromUpload(file) {
  if (!file) return;
  try {
    const fd = new FormData(); fd.append('file', file);
    const resp = await fetch('/api/upload', { method: 'POST', body: fd });
    const d = await resp.json();
    if (!resp.ok) throw new Error(d.detail || '上传失败');
    const isLatent = d.media_type === 'latent' || /\.safetensors$/i.test(file.name || '');
    jvEx.video = { path: d.path || d.file_path || '', url: d.url || '', name: d.orig_name || file.name, meta: d.meta || {}, latent: isLatent };
    const v = jvExEl('jvExSrcVideo'), empty = jvExEl('jvExSrcEmpty'), acts = jvExEl('jvExSrcActs'), badge = jvExEl('jvExSrcRes'), lat = jvExEl('jvExSrcLatent');
    if (isLatent) {
      // Latent 文件没有可播放画面：隐藏播放器，预览框改为展示可识别的 Latent 信息
      if (v) { v.pause(); v.removeAttribute('src'); v.load(); v.classList.add('jv-sw-hidden'); }
      badge?.classList.add('jv-sw-hidden');
      if (lat) { lat.innerHTML = jvExLatentInfoHtml(d.meta || {}, jvEx.video.name); lat.classList.remove('jv-sw-hidden'); }
    } else {
      lat?.classList.add('jv-sw-hidden');
      if (v) { v.src = jvEx.video.url; v.load(); v.classList.remove('jv-sw-hidden'); }
      if (badge) {
        const w = Number(jvEx.video.meta?.width || 0), h = Number(jvEx.video.meta?.height || 0);
        badge.textContent = w && h ? `${w}×${h}` : jvEx.video.name;
        badge.classList.remove('jv-sw-hidden');
      }
    }
    empty?.classList.add('jv-sw-hidden');
    acts?.classList.remove('jv-sw-hidden');
    jvExSyncStatus();
    jvExRefreshPromptTags();
  } catch (err) {
    toast(jvExEV('上传续写原片失败：', 'Failed to upload source video: ') + (err?.message || err));
  }
}
function jvExClearVideo() {
  jvEx.video = null;
  const v = jvExEl('jvExSrcVideo');
  if (v) { v.pause(); v.removeAttribute('src'); v.load(); v.classList.add('jv-sw-hidden'); }
  jvExEl('jvExSrcLatent')?.classList.add('jv-sw-hidden');
  jvExEl('jvExSrcEmpty')?.classList.remove('jv-sw-hidden');
  jvExEl('jvExSrcActs')?.classList.add('jv-sw-hidden');
  jvExEl('jvExSrcRes')?.classList.add('jv-sw-hidden');
  jvExSyncStatus();
  jvExRefreshPromptTags();
}
function jvExClearOutput() {
  jvEx.outUrl = '';
  const v = jvExEl('jvExOutVideo');
  if (v) { v.pause(); v.removeAttribute('src'); v.load(); v.classList.add('jv-sw-hidden'); }
  jvExEl('jvExOutEmpty')?.classList.remove('jv-sw-hidden');
  jvExEl('jvExOutActs')?.classList.add('jv-sw-hidden');
  jvExEl('jvExCloseOutBtn')?.classList.add('jv-sw-hidden');
  jvExEl('jvExOutRes')?.classList.add('jv-sw-hidden');
  jvExEl('jvExPvWrap')?.classList.add('jv-sw-hidden');
  jvExEl('jvExPvPicBox')?.classList.add('hidden');
  jvExEl('jvExPvHintText') && (jvExEl('jvExPvHintText').textContent = '');
}
function jvExShowOutput(url) {
  if (!url) return;
  jvEx.outUrl = url;
  const v = jvExEl('jvExOutVideo');
  jvExEl('jvExOutEmpty')?.classList.add('jv-sw-hidden');
  jvExEl('jvExPvWrap')?.classList.add('jv-sw-hidden');
  if (v) { v.src = url; v.classList.remove('jv-sw-hidden'); v.load(); if (typeof stPlayVideoUnmuted === 'function') stPlayVideoUnmuted(v); else v.play().catch(() => {}); }
  jvExEl('jvExOutActs')?.classList.remove('jv-sw-hidden');
  jvExEl('jvExCloseOutBtn')?.classList.remove('jv-sw-hidden');
}
function jvExSetAspect(val) {
  jvEx.aspect = val;
  document.querySelectorAll('#jvExRatioGrid .jv-sw-ratio').forEach(b => b.classList.toggle('active', b.dataset.val === val));
  const isCust = val === 'custom';
  jvExEl('jvExCustRow')?.classList.toggle('jv-sw-hidden', !isCust);
  jvExEl('jvExCustTitle')?.classList.toggle('jv-sw-hidden', !isCust);
  jvExSyncCanvasLabel();
}
function jvExSetRes(val) {
  jvEx.res = val;
  document.querySelectorAll('#jvExResGrid .jv-sw-res').forEach(b => b.classList.toggle('active', b.dataset.val === val));
  jvExSyncCanvasLabel();
}
function jvExSyncCanvasLabel() {
  const b = jvExEl('jvExCanvasBtn');
  if (b) b.textContent = jvExEV(`画面设置：${jvEx.aspect === 'auto' ? '自动' : jvEx.aspect} · ${jvEx.res === 'auto' ? '原画' : jvEx.res}`,
    `Canvas: ${jvEx.aspect === 'auto' ? 'Auto' : jvEx.aspect} · ${jvEx.res === 'auto' ? 'Original' : jvEx.res}`);
  jvExRefreshSegCount();
}
function jvExSwapWH() {
  const w = jvExEl('jvExCustW'), h = jvExEl('jvExCustH');
  if (!w || !h) return;
  const a = w.value; w.value = h.value; h.value = a;
  jvExTargetSize();
}
function jvExTargetSize() {
  if (jvEx.aspect === 'custom') {
    const w = Number(jvExEl('jvExCustW')?.value) || 736, h = Number(jvExEl('jvExCustH')?.value) || 1312;
    const mp = jvExEl('jvExCustMp'); if (mp) mp.textContent = (w * h / 1e6).toFixed(2) + 'MP';
    return `${Math.max(64, Math.round(w / 32) * 32)}x${Math.max(64, Math.round(h / 32) * 32)}`;
  }
  if (jvEx.aspect === 'auto') {
    const m = jvEx.video?.meta || {};
    const w = Number(m.width || 0), h = Number(m.height || 0);
    if (w > 0 && h > 0) {
      const r = w / h;
      const asp = r > 1.45 ? '16:9' : (r < 0.72 ? '9:16' : (r > 1.12 ? '4:3' : (r < 0.9 ? '3:4' : '1:1')));
      const size = (JV_EX_VIDEO_SIZE_MAP[JV_EX_RES_MP[jvEx.res] || '0.98'] || {})[asp];
      return size || '';
    }
    return '';
  }
  return (JV_EX_VIDEO_SIZE_MAP[JV_EX_RES_MP[jvEx.res] || '0.98'] || {})[jvEx.aspect] || '';
}
function jvExSyncSampLabel() {
  const b = jvExEl('jvExSampBtn'); if (!b) return;
  const steps = Number(jvExEl('jvExSteps')?.value) || 0;
  b.textContent = jvExEV(`采样设置：${steps ? steps + ' 步' : '自动'}`, `Sampling: ${steps ? steps + ' steps' : 'Auto'}`);
}
const JV_EX_ASSET_LIMIT = { image: 12, video: 3, audio: 3 };
const JV_EX_ASSET_PREFIX = { image: 'Picture', video: 'Video', audio: 'Audio' };
const JV_EX_ASSET_ICONS = {
  image: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="M4 17l5-5 4 4 3-3 4 4"/></svg>',
  video: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3V9Z" fill="currentColor" stroke="none"/></svg>',
  audio: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10.4 15.4V9.4l5.4-1.1v5.9"/><circle cx="8.6" cy="15.4" r="1.8"/><circle cx="14" cy="14.2" r="1.8"/></svg>'
};
function jvExAssetKind(m) { return m.media_type === 'video' ? 'video' : (m.media_type === 'audio' ? 'audio' : 'image'); }
function jvExAssetTag(a) {
  const k = jvExAssetKind(a);
  const n = jvEx.assets.filter(x => jvExAssetKind(x) === k).findIndex(x => x.path === a.path) + 1;
  return `${JV_EX_ASSET_PREFIX[k]} ${Math.max(1, n)}`;
}
function jvExSlotTag(a) { return `<${jvExAssetTag(a)}>`; }
function jvExAssetByTag(kind, n) {
  return jvEx.assets.filter(x => jvExAssetKind(x) === kind)[Number(n) - 1] || null;
}
function jvExReferencedAssets() {
  const txt = jvExFinalPrompt() || '';
  const re = /<(Picture|Video|Audio)\s*(\d+)>/gi;
  const seen = new Set(), out = [];
  let m;
  while ((m = re.exec(txt)) !== null) {
    const k = m[1].toLowerCase() === 'video' ? 'video' : (m[1].toLowerCase() === 'audio' ? 'audio' : 'image');
    const a = jvExAssetByTag(k, m[2]);
    if (a && !seen.has(a.path)) { seen.add(a.path); out.push(a); }
  }
  return out;
}
function jvExTagMap(list) {
  const map = {};
  for (const k of ['image', 'video', 'audio']) {
    list.filter(x => jvExAssetKind(x) === k).forEach((a, i) => { map[`<${JV_EX_ASSET_PREFIX[k]} ${i + 1}>`] = a.path; });
  }
  return map;
}
function jvExOnlyRefOn() { return jvExEl('jvExOnlyRef')?.checked !== false; }
function jvExToggleMedia(force) {
  jvEx.mediaOpen = force === undefined ? !jvEx.mediaOpen : !!force;
  const fl = jvExEl('jvExMediaFloat');
  if (!fl) return;
  fl.classList.toggle('jv-sw-hidden', !jvEx.mediaOpen);
  if (!jvEx.mediaOpen) return;
  // 每次打开都从媒体图标正上方展开并夹紧在窗口内；拖动只影响本次展开的位置。
  fl.style.position = ''; fl.style.left = ''; fl.style.top = ''; fl.style.bottom = ''; fl.style.right = '';
  jvExRenderAssets();
  const wr = jvExEl('jvExMediaWrap')?.getBoundingClientRect();
  const w = fl.offsetWidth, h = fl.offsetHeight;
  const left = wr ? wr.left + wr.width / 2 - w / 2 : 20;
  const top = wr ? wr.top - 10 - h : window.innerHeight - h - 20;
  fl.style.position = 'fixed';
  fl.style.left = Math.max(8, Math.min(left, window.innerWidth - w - 8)) + 'px';
  fl.style.top = Math.max(8, Math.min(top, window.innerHeight - h - 8)) + 'px';
  fl.style.bottom = 'auto'; fl.style.right = 'auto';
}
/* 媒体库面板标题栏拖动：按指针位移移动浮层并夹紧在窗口内。 */
document.addEventListener('pointerdown', ev => {
  const hd = ev.target.closest('#jvExMediaHd');
  if (!hd || ev.target.closest('button')) return;
  const fl = document.getElementById('jvExMediaFloat');
  if (!fl || fl.classList.contains('jv-sw-hidden')) return;
  const r = fl.getBoundingClientRect();
  fl.style.position = 'fixed';
  fl.style.left = r.left + 'px'; fl.style.top = r.top + 'px';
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
const JV_EX_DEFAULT_ZH = '从 <Video 1> 结尾自然延续：黑色长发、红色皮夹克的同一位年轻女性在同一条走廊与相同光线下继续向前走，身份、服装、场景与镜头方向保持一致，不新增人物，动作与 <Video 1> 不重复。';
const JV_EX_DEFAULT_EN = 'Continuing naturally from the end of <Video 1>, the same young woman with long black hair and a red leather jacket keeps walking forward along the same corridor under the same lighting; her identity, outfit, the setting and camera direction stay consistent, with no new characters and no repeated motion.';
function jvExDefaultPrompt(lang) {
  const l = lang || window.I18n?.language || 'zh-CN';
  if (l === 'en') return (window.I18n?.language === 'en' && I18n.t('ex.defaultPrompt')) || JV_EX_DEFAULT_EN;
  return JV_EX_DEFAULT_ZH;
}
function jvExInitDefaultPrompt() {
  const rich = jvExEl('jvExPromptRich');
  if (!rich) return;
  // 用镜像纯文本比较：rich.innerText 会混入 <Video 1> 卡片的「缺素材 / Missing」标签，导致默认词无法随语言切换。
  const cur = (typeof jvExFinalPrompt === 'function' ? jvExFinalPrompt() : (jvExEl('jvExPrompt')?.value || '')).trim();
  if (!cur || cur === jvExDefaultPrompt('zh-CN') || cur === jvExDefaultPrompt('en')) {
    jvExSetPromptText(jvExDefaultPrompt());
  }
}
function jvExSetPromptText(text) {
  const rich = jvExEl('jvExPromptRich'), ta = jvExEl('jvExPrompt');
  if (!rich) return;
  rich.textContent = text || '';
  if (ta) ta.value = text || '';
  jvExCloseAtPop();
  jvExRefreshPromptTags();
  jvExRenderAssets();
}
function jvExInsertTpl(which) {
  const tpl = typeof stTplByLang === 'function' ? stTplByLang(which) : '';
  if (!tpl) return;
  const apply = () => jvExSetPromptText(tpl);
  if (jvExFinalPrompt()) stPromptReplaceConfirm(apply);
  else apply();
}
function jvExOpenAiExpand() {
  if (typeof stOpenAiExpand === 'function') stOpenAiExpand('extend');
}
/* 视频续写独立素材库：与视频生成页 stMedia 完全隔离，默认空，不读不写公共媒体库。 */
function jvExPickMedia(kind, replaceIdx = -1) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = kind === 'image' ? 'image/*' : (kind === 'video' ? 'video/*' : 'audio/*');
  inp.multiple = replaceIdx < 0;
  inp.onchange = () => { jvExImportFiles(Array.from(inp.files || []), kind, replaceIdx); };
  inp.click();
}
/* 单击格子上传/替换，双击已上传格子放大预览 */
let _jvExCellPending = null;
function jvExCellClick(kind, idx) {
  const p = _jvExCellPending;
  if (p && p.idx === idx && p.kind === kind) {
    clearTimeout(p.timer); _jvExCellPending = null;
    jvExOpenAssetPreview(idx); return;
  }
  if (p) clearTimeout(p.timer);
  const timer = setTimeout(() => {
    if (_jvExCellPending?.timer === timer) { _jvExCellPending = null; jvExPickMedia(kind, idx); }
  }, 200);
  _jvExCellPending = { kind, idx, timer };
}
async function jvExImportFiles(files, kind, replaceIdx = -1) {
  let ok = 0, full = 0;
  const list = replaceIdx >= 0 ? (files || []).slice(0, 1) : (files || []);
  for (const f of list) {
    try {
      const fd = new FormData(); fd.append('file', f);
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const res = await resp.json();
      if (!resp.ok) throw new Error(res.detail || '上传失败');
      const k = jvExAssetKind({ media_type: res.media_type || (kind === 'any' ? 'image' : kind) });
      if (kind !== 'any' && k !== kind) {
        toast(jvExEV('此处仅支持导入对应类型素材', 'Only matching media type is allowed here'));
        continue;
      }
      const path = res.path || res.file_path || '';
      if (!path) continue;
      if (replaceIdx >= 0) {
        if (replaceIdx >= jvEx.assets.length) continue;
        jvEx.assets[replaceIdx] = { path, url: res.url || '', name: res.orig_name || f.name, media_type: k };
        ok++;
        continue;
      }
      if (jvEx.assets.filter(x => jvExAssetKind(x) === k).length >= JV_EX_ASSET_LIMIT[k]) {
        full++; continue;
      }
      if (jvEx.assets.some(x => x.path === path)) continue;
      jvEx.assets.push({ path, url: res.url || '', name: res.orig_name || f.name, media_type: k });
      ok++;
    } catch (err) {
      toast(jvExEV(`导入 ${f.name} 失败：${err.message || err}`, `Import ${f.name} failed: ${err.message || err}`));
    }
  }
  if (ok || full) {
    jvExRenderAssets();
    jvExRefreshPromptTags();
    if (full) toast(jvExEV('超出该类素材上限（图像 12 / 视频 3 / 音频 3）', 'Limit reached (images 12 / videos 3 / audio 3)'));
  }
  return jvEx.assets.map(x => x.path);
}
function jvExOpenAssetPreview(i) {
  const a = jvEx.assets[i];
  if (a) stOpenMediaViewerUrl(a.url || stThumbUrl(a), a.name || a.path, jvExAssetKind(a), a.path);
}
let _jvExAssetDrag = -1;
function jvExAssetDragStart(e, i, el) {
  _jvExAssetDrag = i;
  try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); } catch (_) {}
  el?.classList.add('dragging');
}
function jvExAssetDragOver(e, el) {
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('#jvExMediaGrid .jv-ex-asset-cell').forEach(c => c.classList.remove('dragover'));
  el?.classList.add('dragover');
}
function jvExAssetDrop(e, toIdx) {
  e.preventDefault();
  const from = _jvExAssetDrag; _jvExAssetDrag = -1;
  document.querySelectorAll('#jvExMediaGrid .jv-ex-asset-cell').forEach(c => c.classList.remove('dragover', 'dragging'));
  if (from < 0 || from >= jvEx.assets.length || toIdx < 0 || toIdx >= jvEx.assets.length || from === toIdx) return;
  if (jvExAssetKind(jvEx.assets[from]) !== jvExAssetKind(jvEx.assets[toIdx])) return;  // 同类内排序，保持三类分区
  const [item] = jvEx.assets.splice(from, 1);
  jvEx.assets.splice(toIdx, 0, item);
  jvExRenderAssets();
  jvExRefreshPromptTags();
}
function jvExAssetDragEnd() {
  _jvExAssetDrag = -1;
  document.querySelectorAll('#jvExMediaGrid .jv-ex-asset-cell').forEach(c => c.classList.remove('dragover', 'dragging'));
}
function jvExRemoveAsset(i) {
  const a = jvEx.assets[i];
  if (!a) return;
  const oldMap = jvExTagMap(jvEx.assets);
  jvEx.assets.splice(i, 1);
  const newMap = jvExTagMap(jvEx.assets);
  const rich = jvExEl('jvExPromptRich');
  if (rich) {
    const txt = jvExPromptRichToText(rich);
    const replaced = txt.replace(/<(Picture|Video|Audio)\s*(\d+)>/gi, (full, p, n) => {
      const key = `<${p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()} ${Number(n)}>`;
      const path = oldMap[key];
      if (!path || path === a.path) return '';
      return Object.keys(newMap).find(k => newMap[k] === path) || '';
    });
    jvExSetPromptText(replaced.replace(/ {2,}/g, ' ').trim());
  }
  jvExRenderAssets();
  jvExCloseAtPop();
}
function jvExRenderAssets() {
  const grid = jvExEl('jvExMediaGrid');
  if (!grid) return;
  const refs = new Set(jvExReferencedAssets().map(x => x.path));
  const groups = { image: [], video: [], audio: [] };
  jvEx.assets.forEach((a, idx) => { groups[jvExAssetKind(a)].push({ ...a, idx }); });
  const cellHtml = (it) => {
    const k = jvExAssetKind(it), tag = jvExAssetTag(it);
    const thumb = k === 'audio' ? `<div class="st-audio-art">${ST_AUDIO_WAVE}</div>` : `<img src="${esc(stThumbUrl(it))}" alt="" />`;
    return `<div class="jv-ex-asset-cell${refs.has(it.path) ? ' ref-used' : ''}" data-ai="${it.idx}" draggable="true"
      ondragstart="jvExAssetDragStart(event,${it.idx},this)" ondragover="jvExAssetDragOver(event,this)" ondrop="jvExAssetDrop(event,${it.idx})" ondragend="jvExAssetDragEnd()"
      onclick="jvExCellClick('${k}',${it.idx})" data-tip="${esc(jvExEV('点击上传/替换 · 双击放大预览 · 拖动排序', 'Click to upload/replace · double-click to preview · drag to reorder'))}" title="${esc(it.name || '')}">${thumb}<span class="jv-ex-asset-tag">${esc(tag)}</span><button type="button" class="jv-ex-asset-x" onclick="event.stopPropagation();jvExRemoveAsset(${it.idx})">×</button></div>`;
  };
  const uploadTip = kind => esc(jvExEV('点击上传' + ({ image: '图片', video: '视频', audio: '音频' }[kind] || '') + '素材', 'Click to upload ' + JV_EX_ASSET_PREFIX[kind] + ' media'));
  const placeholder = (kind, n) => `<div class="jv-ex-asset-cell placeholder ph-${kind}" onclick="jvExPickMedia('${kind}')" data-tip="${uploadTip(kind)}"><span class="jv-ex-asset-ico">${JV_EX_ASSET_ICONS[kind]}</span><span class="jv-ex-ph-lbl">${JV_EX_ASSET_PREFIX[kind]}${n ? ' ' + n : ''}</span></div>`;
  const imgCells = groups.image.slice(0, 12).map(cellHtml).concat(Array(Math.max(0, 12 - groups.image.length)).fill(null).map((_, j) => placeholder('image', groups.image.length + j + 1))).join('');
  const vidCells = groups.video.slice(0, 3).map(cellHtml).concat(Array(Math.max(0, 3 - groups.video.length)).fill(null).map((_, j) => placeholder('video', groups.video.length + j + 1))).join('');
  const audCells = groups.audio.slice(0, 3).map(cellHtml).concat(Array(Math.max(0, 3 - groups.audio.length)).fill(null).map((_, j) => placeholder('audio', groups.audio.length + j + 1))).join('');
  grid.innerHTML = `<div class="jv-ex-assets-sec"><div class="jv-ex-assets-hd">${jvExEV('图像 · 最多 12 张（Picture 1–12）', 'Images · up to 12 (Picture 1–12)')}</div><div class="jv-ex-assets-row">${imgCells}</div></div>`
    + `<div class="jv-ex-va-split"><div class="jv-ex-assets-sec"><div class="jv-ex-assets-hd">${jvExEV('视频 · 最多3个（Video 1-3）', 'Videos · up to 3 (Video 1-3)')}</div><div class="jv-ex-assets-row">${vidCells}</div></div>`
    + `<div class="jv-ex-assets-sec"><div class="jv-ex-assets-hd">${jvExEV('音频 · 最多3个（Audio 1-3）', 'Audio · up to 3 (Audio 1-3)')}</div><div class="jv-ex-assets-row">${audCells}</div></div></div>`;
  jvExRefreshSegCount();
}
/* 提示词内 <Picture N>/<Video N>/<Audio N> 直接渲染为内联彩色引用卡片（与其他玩法一致，不再放独立占位格） */
const JV_EX_TAG_RE = /<(Picture|Video|Audio)\s*(\d+)>/gi;
function jvExTagAsset(type, n) {
  const kind = { picture: 'image', video: 'video', audio: 'audio' }[String(type).toLowerCase()] || 'image';
  const a = jvExAssetByTag(kind, Number(n));
  // 默认提示词里的 <Video 1> 指向续写原片（不是注入素材库的 Video 1）
  if (kind === 'video' && Number(n) === 1 && !a && jvEx.video?.url) return jvEx.video;
  return a;
}
function jvExRefTagHtml(type, n) {
  const canon = { picture: 'Picture', video: 'Video', audio: 'Audio' }[String(type).toLowerCase()] || type;
  const kind = { Picture: 'image', Video: 'video', Audio: 'audio' }[canon] || 'image';
  const tag = `<${canon} ${Number(n)}>`;
  const item = jvExTagAsset(canon, Number(n));
  const has = Boolean(item && (kind === 'audio' || item.url));
  const thumb = !has
    ? '<span class="at-bad"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg></span>'
    : kind === 'audio' ? '<span class="at-ph">♪</span>'
      : `<img src="${esc(kind === 'video' ? stThumbUrl({ media_type: 'video', url: item.url, name: item.name }) : item.url)}" alt="" />`;
  const missLbl = (window.I18n?.t) ? I18n.t('tag.missing') : '缺素材';
  return `<span class="st-ref-tag type-${kind}${has ? '' : ' bad'}" contenteditable="false" data-tag="${esc(tag)}">${thumb}<span>${esc(tag)}</span>${has ? '' : `<span class="tag-key">${esc(missLbl)}</span>`}</span>`;
}
function jvExPromptRichToText(root) {
  const el = root || jvExEl('jvExPromptRich');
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
function jvExFinalPrompt() { return jvExPromptRichToText(); }
function jvExSyncPromptMirror() {
  const txt = jvExFinalPrompt();
  const ta = jvExEl('jvExPrompt');
  if (ta && ta.value !== txt) ta.value = txt;
  return txt;
}
function jvExHighlightTags() {
  const el = jvExEl('jvExPromptRich');
  if (!el) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest?.('.st-ref-tag')
      ? NodeFilter.FILTER_REJECT
      : (JV_EX_TAG_RE.lastIndex = 0, JV_EX_TAG_RE.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    JV_EX_TAG_RE.lastIndex = 0;
    while ((m = JV_EX_TAG_RE.exec(text)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const holder = document.createElement('span');
      holder.innerHTML = jvExRefTagHtml(m[1], Number(m[2]));
      frag.appendChild(holder.firstChild);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }
}
function jvExRefreshPromptTags() {
  const el = jvExEl('jvExPromptRich');
  if (!el) return;
  [...el.querySelectorAll('.st-ref-tag')].forEach(s => s.parentNode.replaceChild(document.createTextNode(s.dataset.tag || ''), s));
  jvExHighlightTags();
  jvExSyncPromptMirror();
}
function jvExPromptRichInput() {
  jvExHighlightTags();
  jvExSyncPromptMirror();
  if (jvExTryAutoAt()) return;
  jvExMaybeAtPop();
}
/* @快捷键直引（与新手模式提示词框同一套按键表）：@1~9/0/-/= 图片、@q/w/e 视频、@a/s/d 音频，输入即插入素材卡片 */
function jvExAtTokenAt() {
  const rich = jvExEl('jvExPromptRich');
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
function jvExMatchAtKey(query) {
  const q = String(query).toLowerCase();
  for (const kind of ['image', 'video', 'audio']) {
    const same = jvEx.assets.filter(x => jvExAssetKind(x) === kind);
    const i = same.findIndex((_, idx) => (ST_SLOT_KEYS[kind][idx] || '').toLowerCase() === q);
    if (i >= 0) return same[i];
  }
  return null;
}
function jvExTryAutoAt() {
  const rich = jvExEl('jvExPromptRich');
  if (!rich) return false;
  const token = jvExAtTokenAt();
  if (!token) return false;
  const hit = jvExMatchAtKey(token.query);
  if (!hit) return false;
  const sel = window.getSelection();
  const r = document.createRange();
  r.setStart(token.node, token.start);
  r.setEnd(token.node, token.end);
  r.deleteContents();
  const tn = document.createTextNode(jvExSlotTag(hit) + ' ');
  r.insertNode(tn);
  r.setStartAfter(tn); r.collapse(true);
  try { sel.removeAllRanges(); sel.addRange(r); } catch (_) {}
  jvExCloseAtPop();
  jvExPromptRichInput();
  jvExRenderAssets();
  return true;
}
/* 复制/剪切：把选区序列化成纯文本，素材卡片还原为 <Picture N> 等标签文本（与新手模式提示词框同一行为）。 */
function jvExOnPromptCopy(e) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const rich = jvExEl('jvExPromptRich');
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
    jvExPromptRichInput();
  }
}
/* 输入 @ 或 TRY 向上展开「可引用素材」，带缩略图与显示卡片 */
function jvExAtTriggerBefore() {
  const sel = window.getSelection();
  const rich = jvExEl('jvExPromptRich');
  if (!sel || !sel.rangeCount || !rich || !rich.contains(sel.anchorNode)) return '';
  const r = sel.getRangeAt(0).cloneRange();
  r.setStart(rich, 0); r.setEnd(sel.anchorNode, sel.anchorOffset);
  const m = r.toString().match(/(?:@|TRY)$/i);
  return m ? m[0] : '';
}
function jvExMaybeAtPop() {
  const pop = jvExEl('jvExAtPop');
  if (!pop) return;
  const trig = jvExAtTriggerBefore();
  if (!trig) { jvExCloseAtPop(); return; }
  const head = `<div class="at-head">${esc(jvExEV('可引用素材 · ↑↓ 选择，Enter 确认，Esc 取消', 'Referencable media · ↑↓ select, Enter confirm, Esc cancel'))}</div>`;
  const items = jvEx.assets.length ? jvEx.assets.map((a, i) => {
    const k = jvExAssetKind(a), tag = jvExSlotTag(a);
    const sw = k === 'audio' ? '<span class="at-ph">♪</span>'
      : `<img src="${esc(k === 'video' ? stThumbUrl({ media_type: 'video', url: a.url, name: a.name }) : a.url)}" alt="" />`;
    return `<div class="jv-sw-at-item${i === 0 ? ' at-active' : ''}" data-i="${i}" onmousedown="event.preventDefault();jvExInsertAt(${i})">${sw}<span>${esc(tag)}</span><span class="at-type">${esc(a.name || '')}</span></div>`;
  }).join('') : `<div class="at-empty">${esc(jvExEV('尚未添加素材，请先点击「添加媒体素材」上传图像 / 视频 / 音频', 'No media yet — click "Add media" to upload images / videos / audio'))}</div>`;
  pop.innerHTML = head + items;
  jvEx.atActive = 0;
  pop.classList.remove('jv-sw-hidden');
}
function jvExCloseAtPop() {
  jvExEl('jvExAtPop')?.classList.add('jv-sw-hidden');
  jvEx.atActive = -1;
}
function jvExInsertAt(i) {
  const a = jvEx.assets[i];
  if (!a) return;
  const rich = jvExEl('jvExPromptRich');
  if (!rich) return;
  rich.focus();
  const sel = window.getSelection();
  let range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  if (range && !rich.contains(range.commonAncestorContainer)) range = null;
  if (!range) { range = document.createRange(); range.selectNodeContents(rich); range.collapse(false); }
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
  range.deleteContents();
  const tn = document.createTextNode(jvExSlotTag(a) + ' ');
  range.insertNode(tn);
  range.setStartAfter(tn); range.collapse(true);
  try { sel.removeAllRanges(); sel.addRange(range); } catch (_) {}
  jvExCloseAtPop();
  jvExPromptRichInput();
  jvExRenderAssets();
}
function jvExPromptRichKeyDown(e) {
  const pop = jvExEl('jvExAtPop');
  if (!pop || pop.classList.contains('jv-sw-hidden')) return;
  const items = [...pop.querySelectorAll('.jv-sw-at-item')];
  if (!items.length) { if (e.key === 'Escape') { e.preventDefault(); jvExCloseAtPop(); } return; }
  const cur = Math.max(0, items.findIndex(x => x.classList.contains('at-active')));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const next = (cur + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
    items.forEach((x, i) => x.classList.toggle('at-active', i === next));
    items[next].scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault(); jvExInsertAt(cur);
  } else if (e.key === 'Escape') {
    e.preventDefault(); jvExCloseAtPop();
  }
}
function jvExPromptRichPaste(e) {
  e.preventDefault();
  const txt = (e.clipboardData || window.clipboardData).getData('text/plain') || '';
  document.execCommand('insertText', false, txt);
}
function jvExPromptRichClick(e) {
  const tag = e?.target?.closest?.('.st-ref-tag');
  if (tag) {
    jvExCloseAtPop();
    const sel = window.getSelection();
    if (sel) { const r = document.createRange(); r.selectNode(tag); sel.removeAllRanges(); sel.addRange(r); }
    return;
  }
  jvExMaybeAtPop();
}
function jvExToggleLog(force) {
  jvEx.logOpen = force === undefined ? !jvEx.logOpen : !!force;
  jvExEl('jvExLogPanel')?.classList.toggle('jv-sw-hidden', !jvEx.logOpen);
}
function jvExAppendLog(line) {
  const box = jvExEl('jvExLogBody'); if (!box) return;
  box.textContent += (box.textContent ? '\n' : '') + line;
  box.scrollTop = box.scrollHeight;
  const pl = jvExEl('jvExProgLog');
  if (pl) pl.textContent = line;
}
function jvExSetBarState(mode) {
  const bar = jvExEl('jvExProgBar');
  if (bar) bar.dataset.state = mode === 'running' ? 'running' : 'idle';
}
function jvExSetStatus(text, dotCls) {
  const t = jvExEl('jvExStatusText');
  if (t) t.textContent = text || '';
  const pt = jvExEl('jvExProgText');
  if (pt) pt.textContent = text || '';
  const dot = jvExEl('jvExStatusDot');
  if (dot) dot.className = 'jv-ex-status-dot' + (dotCls ? ' ' + dotCls : '');
}
function jvExSetProgress(pct, text) {
  const f = jvExEl('jvExProgFill'), p = jvExEl('jvExProgPct'), t = jvExEl('jvExProgText');
  const v = Math.max(0, Math.min(100, Number(pct) || 0));
  if (f) f.style.width = v.toFixed(1) + '%';
  if (p) p.textContent = Math.round(v) + '%';
  if (t && text) t.textContent = text;
  const hintTxt = jvExEl('jvExPvHintText');
  if (hintTxt && text) hintTxt.textContent = text + (v > 0 ? ` · ${Math.round(v)}%` : '');
  // HUD 位图出画面后隐藏 spinner 提示，与新手指引台行为一致
  const box = jvExEl('jvExPvPicBox'), hint = jvExEl('jvExPvHint');
  if (box && hint) hint.classList.toggle('jv-sw-hidden', !box.classList.contains('hidden'));
}
function jvExBuildPayload() {
  const manual = jvEx.cfgMode === 'manual';
  const ck = manual ? (jvExEl('jvExManualCkpt')?.value || 'auto') : 'auto';
  const te = manual ? (jvExEl('jvExManualTe')?.value || '') : '';
  const lora = manual ? (jvExEl('jvExManualLora')?.value || 'none') : 'auto';
  const size = jvExTargetSize();
  // 后端 resolve_video_size 优先按 aspect × mp 查表，会忽略 size。
  // 原比例必须从原片尺寸反推真实 aspect；自定义尺寸走 mp="WxH" + 空 aspect 的 custom 分支。
  const isCustom = jvEx.aspect === 'custom';
  const aspect = isCustom ? '' : (jvEx.aspect === 'auto' ? jvExSizeToAspect(size) : jvEx.aspect);
  const mp = isCustom ? size : (JV_EX_RES_MP[jvEx.res] || '0.98');
  const pn = Number(jvExEl('jvExPrefixNoiseAug')?.value);
  return {
    prompt: jvExFinalPrompt(),
    prompt_neg: (jvExEl('jvExNeg')?.value || '').trim(),
    keep_raw_prompt: true,
    video_submode: (jvExOnlyRefOn() ? jvExReferencedAssets() : jvEx.assets).length ? 'multiref' : 'standard',
    ref_items: (jvExOnlyRefOn() ? jvExReferencedAssets() : jvEx.assets).map(s => s.path),
    extend: jvEx.video?.path || '',
    extend_direction: jvEx.dir,
    extend_frames: jvEx.overlap,
    extend_frames_outside: !jvEx.overlapIncluded,
    seconds: jvEx.seconds,
    checkpoint: ck,
    lora: lora,
    text_encoder: te,
    aspect: aspect,
    mp: mp,
    size: size,
    steps: Number(jvExEl('jvExSteps')?.value) || 0,
    cfg: Number(jvExEl('jvExCfg')?.value) || 1,
    sampler: jvExEl('jvExSampler')?.value || 'auto',
    shift: (jvExEl('jvExShift')?.value || '').trim(),
    seed: Number(jvExEl('jvExSeed')?.value ?? -1),
    prefix_noise_aug: Number.isFinite(pn) && pn > 0 ? pn : null,
    window_mode: jvEx.segMode === 'manual' ? 'manual' : (jvEx.segMode === 'off' ? 'off' : 'auto'),
    window_frames: jvEx.segMode === 'manual' ? jvEx.segFrames : 0,
    window_overlap: jvEx.segMode === 'manual' ? jvEx.segOverlap : 0,
    preload_codecs: jvExEl('jvExPreloadCodecs')?.value || '',
    pane: 'extend',
    source_page: 'special/extend',
    audio_mode: 'generate'
  };
}
async function jvExStart() {
  if (jvEx.running) return jvExCancel();
  if (jvEx.submitting) return;
  if (!jvEx.video) return toast(jvExEV('请先上传续写原片视频', 'Upload the source video first'));
  if (jvEx.cfgMode === 'auto' && !jvEx.installed?.base) {
    const ok = await jvConfirm({
      title: jvExEV('推荐模型未安装', 'Recommended models missing'),
      message: jvExEV('未检测到可用的 MiniMax-H3 底座，是否先去模型管理下载推荐模型？', 'No MiniMax-H3 checkpoint found. Download the recommended models first?'),
      confirmText: jvExEV('去下载', 'Download'), cancelText: jvExEV('仍然生成', 'Generate anyway')
    });
    if (ok) { jvExJumpGetModels(); return; }
  }
  const payload = jvExBuildPayload();
  jvExEl('jvExLogBody') && (jvExEl('jvExLogBody').textContent = '');
  jvExClearOutput();
  jvExEl('jvExOutEmpty')?.classList.add('jv-sw-hidden');
  jvExEl('jvExPvWrap')?.classList.remove('jv-sw-hidden');
  jvExEl('jvExPvPicBox')?.classList.add('hidden');
  const pl0 = jvExEl('jvExProgLog'); if (pl0) pl0.textContent = '';
  const pt0 = jvExEl('jvExProgTime'); if (pt0) pt0.textContent = '';
  jvExSetBarState('running');
  jvEx.submitting = true;
  jvExSyncGenBtn();
  jvExSetProgress(0, jvExEV('正在提交续写任务', 'Submitting continuation task'));
  try {
    await apiJson('/api/generate/video', { method: 'POST', body: JSON.stringify(payload) });
    const st = await apiJson('/api/task');
    jvEx.runSeq = Number(st?.run_seq) || 0;
    jvEx.running = true;
    jvEx.submitting = false;
    jvExSyncGenBtn();
    jvEx.taskPayload = payload;
    try {
      localStorage.setItem('jv_gw_task', JSON.stringify({
        ts: Date.now(), kind: 'video', pane: 'extend', payload,
        seconds: payload.seconds, aspect: payload.aspect, mp: payload.mp,
        submode: payload.video_submode
      }));
    } catch {}
    if (typeof startTaskWatch === 'function') startTaskWatch();
    jvExAppendLog(jvExEV(`[提交] ${jvEx.dir === 'after' ? '后向续写' : '前向续写'} · 过渡帧 ${jvEx.overlap} 帧（${jvEx.overlapIncluded ? '包含在内' : '不包含'}）· 续写 ${jvEx.durFrames} 帧 · 视频总帧数 ${jvExTotalFrames()} 帧 · ${jvEx.segMode === 'manual' ? '手动分段' : (jvEx.segMode === 'off' ? '整段直出' : '自动分段')}`,
      `[Submit] ${jvEx.dir === 'after' ? 'Continue after' : 'Continue before'} · bridge ${jvEx.overlap}f (${jvEx.overlapIncluded ? 'included' : 'excluded'}) · continuation ${jvEx.durFrames}f · total ${jvExTotalFrames()}f · ${jvEx.segMode === 'manual' ? 'Manual' : (jvEx.segMode === 'off' ? 'Single pass' : 'Auto')} segmentation`));
    if (typeof loadGallery === 'function') loadGallery();
  } catch (err) {
    jvEx.running = false; jvEx.submitting = false; jvEx.runSeq = 0;
    jvExSetProgress(0, jvExEV('提交失败：', 'Submit failed: ') + (err?.message || err));
    jvExSetStatus(jvExEV('提交失败：', 'Submit failed: ') + (err?.message || err), 'error');
    jvExSetBarState('idle');
    jvExAppendLog('[Error] ' + (err?.message || err));
    toast(jvExEV('提交生成失败：', 'Failed to start generation: ') + (err?.message || err));
  } finally {
    jvExSyncGenBtn();
  }
}
async function jvExCancel() {
  try {
    await apiJson('/api/task/cancel', { method: 'POST' });
    jvExAppendLog(jvExEV('[停止] 已发送终止请求', '[Stop] Cancel requested'));
    jvExSetProgress(0, jvExEV('正在停止生成...', 'Stopping…'));
  } catch (err) {
    toast(jvExEV('停止任务失败：', 'Failed to stop: ') + (err?.message || err));
  }
}
function jvExReset() {
  jvEx.cfgMode = 'auto'; jvEx.dir = 'after'; jvEx.overlap = 39; jvEx.submitting = false;
  jvEx.seconds = 5; jvEx.durFrames = 124; jvEx.segMode = 'auto';
  jvEx.segFrames = 175; jvEx.segOverlap = 39;
  jvEx.aspect = 'auto'; jvEx.res = 'auto'; jvEx.assets = [];
  const onlyRef = jvExEl('jvExOnlyRef'); if (onlyRef) onlyRef.checked = true;
  jvExSetCfgMode('auto'); jvExSetDir('after'); jvExSetOverlap(39); jvExSetOverlapIncluded(false);
  jvExSetSegMode('auto'); jvExSetAspect('auto'); jvExSetRes('auto');
  const s = jvExEl('jvExSeconds'), f = jvExEl('jvExDurFrames');
  if (s) s.value = '5'; if (f) f.value = '124';
  const sf = jvExEl('jvExSegFrames'), so = jvExEl('jvExSegOverlap');
  if (sf) sf.value = '175'; if (so) so.value = '39';
  jvExOnManualSeg();
  ['jvExSteps', 'jvExCfg', 'jvExShift', 'jvExSeed', 'jvExPrefixNoiseAug', 'jvExNeg'].forEach(id => {
    const el = jvExEl(id); if (!el) return;
    el.value = id === 'jvExCfg' ? '1' : (id === 'jvExSeed' ? '-1' : '');
  });
  const sm = jvExEl('jvExSampler'); if (sm) sm.value = 'auto';
  jvExSetPromptText(jvExDefaultPrompt());
  jvExClearVideo(); jvExClearOutput(); jvExRefreshPromptTags(); jvExRenderAssets();
  jvExSyncSampLabel(); jvExDetectHardware();
  const rLog = jvExEl('jvExProgLog'); if (rLog) rLog.textContent = '';
  const rTime = jvExEl('jvExProgTime'); if (rTime) rTime.textContent = '';
  jvExSetProgress(0, '');
  jvExSetStatus(jvExEV('就绪 · 请上传续写原片视频', 'Ready · upload the source video to continue'), '');
  jvExSetBarState('idle');
  jvEx.autoSegCount = 1;
  jvExSyncGenBtn();
}
window.addEventListener('jvStatusUpdated', () => {
  jvSwDetectHardware();
  if (typeof jvExDetectHardware === 'function') jvExDetectHardware();
});
document.addEventListener('i18n:change', () => {
  if (typeof jvExSyncTransitionUI === 'function') jvExSyncTransitionUI();
  if (typeof jvExSyncCanvasLabel === 'function') jvExSyncCanvasLabel();
  if (typeof jvExSyncSampLabel === 'function') jvExSyncSampLabel();
  if (typeof jvExSyncStatus === 'function') jvExSyncStatus();
  if (typeof jvExInitDefaultPrompt === 'function') jvExInitDefaultPrompt();
  if (typeof jvExRenderAssets === 'function') jvExRenderAssets();
  if (typeof jvExRefreshPromptTags === 'function') jvExRefreshPromptTags();
});
// 切换软件语言时，人物替换/动作迁移的默认提示词、六段式与 AI 改写系统提示词同步跟随切换；
// 用户手写的自定义提示词原样保留，不被覆盖。
document.addEventListener('i18n:change', () => {
  jvSw.useAiRewrite = false; jvSwAiRewrite = ''; jvSwAiRewriteKey = '';
  const norm = s => String(s || '').replace(/[\s，。,.：:；;！!？?、()（）"'\-]/g, '').toLowerCase();
  const cur = norm(jvSwSyncPromptMirror());
  const defByPane = {
    swap: l => jvSwSwapDefaultPrompt(l),
    remake: l => jvSwRemakeDefaultPrompt(l),
    avatar: l => jvSwAvatarDefaultPrompt(l)
  };
  const curDef = defByPane[jvSw.curPane] || defByPane.swap;
  const defs = [norm(curDef('zh')), norm(curDef('en'))];
  if (!cur || defs.includes(cur)) {
    jvSwSetPromptText(curDef());
    if (jvSw.paneState[jvSw.curPane]) jvSw.paneState[jvSw.curPane].promptText = jvSwSyncPromptMirror();
  }
  for (const p of ['swap', 'remake', 'avatar']) {
    const st = jvSw.paneState[p];
    if (!st?.promptText) continue;
    const fn = defByPane[p];
    const n = norm(st.promptText);
    if ([norm(fn('zh')), norm(fn('en'))].includes(n)) st.promptText = fn();
  }
  jvSwApplyLeftPaneUi();
  jvSwSyncPinUI();
  jvSwSyncToolLabels();
  if (!jvSwPaneEl('jvSwPromptModal')?.classList.contains('jv-sw-hidden')) jvSwRenderPromptPreview();
});
