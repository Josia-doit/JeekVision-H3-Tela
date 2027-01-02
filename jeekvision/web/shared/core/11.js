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
  '内存用量': 'RAM used', '显存用量': 'VRAM used', '综合内存用量': 'Unified RAM used',
  '页面文件': 'Page file', '换页文件': 'Spill file', '虚拟内存': 'Virtual memory',
  'CPU 占用率': 'CPU usage', '物理内存占用率': 'RAM usage', '已用物理内存': 'RAM used',
  '显卡占用率': 'GPU usage', 'CUDA 核心占用率': 'CUDA core utilization', '显存已用/总量': 'VRAM used / total',
  '显存 + 物理内存合计': 'VRAM + RAM combined', '显卡温度': 'GPU temperature',
  '磁盘忙碌时间占比': 'Disk busy time', '磁盘读取速度': 'Disk read speed', '磁盘写入速度': 'Disk write speed',
  '未检测到可用显卡': 'No GPU detected',
  '显存和内存装不下时，引擎把模型权重切片暂存到 --spill-dir；占用即内存缺口，走磁盘所以会变慢': 'When VRAM+RAM run short, the engine stages model weight slices into --spill-dir; the size is the memory shortfall, and disk I/O makes it slower',
  'Windows 系统页面文件已用/设定，物理内存不足时的系统级兜底；Tela 换页目录不计入': 'Windows system pagefile used / configured, the OS-level fallback when RAM runs low; Tela spill dir excluded',
  '点击打开系统监控显示项面板': 'Click to configure system monitor metrics',
  '关闭': 'Close'
};
function ML(s) {
  if ((window.I18n?.language === 'en') && Object.hasOwn(MON_LABELS_EN, s)) return MON_LABELS_EN[s];
  return s;
}
const DEV_CFG_KEY = 'jv_dev_monitor_cfg_v2';
const DEV_OPTIONS = {
  cpu: [['usage', '利用率']],
  memory: [['usage', '占比'], ['used', '内存用量']],
  gpu: [['usage', '利用率'], ['cuda', 'CUDA 利用率'], ['vram', '显存'], ['totalmem', '综合内存'], ['temp', '温度']],
  pagefile: [['spill', '换页文件'], ['virtualmem', '虚拟内存']],
  disk: [['active', '活动时间'], ['rw', '读写速度']]
};
const DEV_REQUIRED = { cpu: 'usage', memory: 'usage', gpu: 'usage', disk: 'active' };
const devCfgDefault = {
  cpu: ['usage'],
  memory: ['usage', 'used'],
  gpu: ['usage', 'cuda', 'vram', 'totalmem', 'temp'],
  pagefile: ['spill'],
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
  // 虚拟内存默认关闭：老配置里曾被默认开启，一次性迁移关掉；用户之后手动开启不会再被重置。
  if (!localStorage.getItem('jv_dev_virtualmem_off_v1')) {
    devCfg.pagefile = devCfg.pagefile.filter(x => x !== 'virtualmem');
    if (!devCfg.pagefile.length) devCfg.pagefile = [...devCfgDefault.pagefile];
    localStorage.setItem('jv_dev_virtualmem_off_v1', '1');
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
  const groupNames = { cpu: 'CPU', memory: ML('内存'), gpu: 'GPU', disk: ML('磁盘'), pagefile: ML('页面文件') };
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
  const sig = [kind, it.name, it.gold ? 'g' : 'b', it.compact ? 'c' : '', probeVal].join('|');
  if (DEV_W_CACHE.has(sig)) return DEV_W_CACHE.get(sig);
  if (!_devProbe) {
    _devProbe = document.createElement('div');
    _devProbe.className = 'dev-card dev-measure';
    document.body.appendChild(_devProbe);
  }
  _devProbe.className = 'dev-card dev-measure' + (it.compact ? ' dev-compact' : '');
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
    const devKind = it.dev || kind;
    const baseW = devCardMinWidth(devKind, it);
    const tip = !group.closest('.no-tip-strip')
      ? ` title="${it.title ? esc(String(it.title)) + '\n' : ''}${esc(ML('点击打开系统监控显示项面板'))}"` : '';
    return `<div class="dev-card ${it.gold ? 'dev-gold' : ''}${it.compact ? ' dev-compact' : ''}" data-dev="${devKind}" data-base-w="${baseW}"${tip} style="min-width:${baseW}px">${meter}<span class="dev-text"><span class="dev-name">${esc(it.name)}</span><span class="dev-metrics">${metric}</span></span></div>`;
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

