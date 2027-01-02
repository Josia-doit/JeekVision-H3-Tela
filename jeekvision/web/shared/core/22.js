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

