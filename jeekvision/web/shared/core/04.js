function populateModelSelectors() {
  const m = appStatus?.models || {};
  const dits = m.available_dit || [];
  // 视频/换人底座列表只排除图像生成模型（image / ideogram），其余全部开放自由搭配。
  const isPreset = d => d.catalog === true;
  const noImage = d => !String(d.role || '').includes('image') && d.role !== 'ideogram';
  const videoDits = dits.filter(noImage);
  const swapDits = dits.filter(noImage);
  // *0.5.24 Ideogram 4.6 底座也进图像页下拉（role=ideogram）。
  const imgDits = dits.filter(d => !isPreset(d) || d.role === 'image' || d.role === 'ideogram');
  const loras = m.available_loras || [];
  const tes = m.available_text_encoders || [];
  const vaes = m.available_image_vaes || [];
  const dwds = m.available_dwd_adapters || [];

  const optDit = (list, autoLabel) =>
    `<option value="auto">${esc(autoLabel)}</option>` +
    list.map(d => {
      const label = (I18n.language === 'en' && d.label_en) ? d.label_en : (d.label || '');
      return `<option value="${esc(d.filename)}" data-i18n-skip>${esc(label ? label + ' · ' + d.filename : d.filename)} (${d.precision.toUpperCase()} · ${d.size_gb}G)</option>`;
    }).join('');

  const fillKeep = (id, html, fallback) => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = html;
    if (prev && [...el.options].some(o => o.value === prev)) el.value = prev;
    else if (fallback != null && [...el.options].some(o => o.value === fallback)) el.value = fallback;
  };

  fillKeep('stCkpt', optDit(videoDits, I18n.t('opt.autoBestVideo')), 'auto');
  fillKeep('psCkpt', optDit(swapDits, I18n.t('opt.autoSwapEdit')), 'auto');
  fillKeep('stImgCkpt', optDit(imgDits, I18n.t('opt.autoImgBase')), 'auto');
  const imgVaeHtml = `<option value="auto" data-i18n-key="opt.auto">${I18n.t('opt.auto')}</option><option value="off" data-i18n-key="opt.off">${I18n.t('opt.off')}</option>` +
    vaes.map(v => `<option value="${esc(v.filename || v.name || '')}">${esc(v.filename || v.name || '')} (${v.size_gb ?? ''}G)</option>`).join('');
  fillKeep('stImgVae', imgVaeHtml, 'auto');

  // TE 下拉按底座架构隔离：H3 视频/生图共用 32B，也可选需要 Plato Key 的 2B 小编码器；
  // Ideogram 专用 8B 从不进 available_text_encoders，这里给图像下拉显式加 Ideogram 8B。
  const h3Tes = tes.filter(t => ['h3_32b', 'h3_plato'].includes(t.arch || 'h3_32b'));
  const ideogramTes = (m.catalog || []).filter(c => c.category === 'text_encoders' && c.group === 'ideogram' && c.installed)
    .map(c => ({ filename: c.filename, label: c.name, size_gb: c.size_gb, arch: 'ideogram_8b' }));
  // 需要 Plato Key 的小型编码器（2B）恒定排在最末尾，不随扫描/安装顺序变动。
  const teHtmlFor = arr => {
    const ordered = arr.filter(t => !t.needs_plato_key).concat(arr.filter(t => !!t.needs_plato_key));
    return `<option value="" data-i18n-key="opt.defaultTextEnc">${I18n.t('opt.defaultTextEnc')}</option>` +
      ordered.map(t => `<option value="${esc(t.filename)}" data-needs-plato-key="${t.needs_plato_key ? '1' : '0'}">${esc(t.label)} (${t.size_gb}G${t.needs_plato_key ? ' · 需 Plato Key' : ''})</option>`).join('');
  };
  const h3TeHtml = teHtmlFor(h3Tes);
  fillKeep('stTextEnc', h3TeHtml, '');
  fillKeep('psTextEnc', h3TeHtml, '');
  stImgTeHtml = teHtmlFor(h3Tes);
  stImgTeIdeogramHtml = teHtmlFor(ideogramTes.length ? ideogramTes : h3Tes);
  fillKeep('stImgTextEnc', stImgTeHtml, '');
  // 生图 LoRA 只列风格类（非加速/蒸馏、非 DWD），按文件名家族过滤，防止视频加速 LoRA 混入。
  const imgLoras = loras.filter(l => !l.is_dwd_adapter && !isDistillLoraJs(l.filename) &&
    !String(l.filename || '').toLowerCase().includes('codecopsd'));
  stImgLoraHtml = `<option value="none" data-i18n-key="opt.none">${I18n.t('opt.none')}</option>` +
    imgLoras.map(l => `<option value="${esc(l.filename)}" title="${esc(l.desc || (window.I18n?.text ? I18n.text(loraPurposeJs(l)) : loraPurposeJs(l)))}">${loraOptionLabelJs(l, true)}</option>`).join('');

  const dwdHtml = `<option value="" data-i18n-key="opt.noDwd">${I18n.t('opt.noDwd')}</option>` +
    dwds.map(d => `<option value="${esc(d.filename)}" data-i18n-skip>${esc(d.filename)}</option>`).join('');
  fillKeep('stDwd', dwdHtml, '');
  stSyncDwdOptions();

  // tela 0.5.20 ControlNet：从 catalog 里筛已安装的 controlnet 模型。
  const cnList = (m.catalog || []).filter(c => c.role === 'controlnet' && c.installed);
  const cnHtml = `<option value="" data-i18n-key="opt.none">${I18n.t('opt.none')}</option>` +
    cnList.map(c => `<option value="${esc(c.filename)}" data-i18n-skip>${esc(c.filename)} (${c.size_gb}G)</option>`).join('');
  fillKeep('stControlnet', cnHtml, '');

  const cleanLoras = loras;
  fillKeep('pvLora2', `<option value="" data-i18n-key="ui.lora.noSecondary">${I18n.t('ui.lora.noSecondary')}</option>` + cleanLoras.map(l => `<option value="${esc(l.filename)}" data-i18n-skip title="${esc(l.desc || (window.I18n?.text ? I18n.text(loraPurposeJs(l)) : loraPurposeJs(l)))}">${loraOptionLabelJs(l)}</option>`).join(''), '');

  refreshCompatibilitySelects();
  stSyncPlatoKeyUI();
  updateImgEngineBadge();
  syncBeginnerRecipeSelect();
  schedulePreview();
}

function stFillPrecisionSelects() {
  const en = window.I18n?.language === 'en';
  const fill = (id, opts, fallback) => {
    const el = document.getElementById(id);
    if (!el) return;
    const keep = el.value || fallback;
    el.innerHTML = opts.map(([v, zh, us]) =>
      `<option value="${esc(v)}" data-i18n-skip>${esc(en ? (us || zh) : zh)}</option>`).join('');
    el.value = [...el.options].some(o => o.value === keep) ? keep : fallback;
  };
  fill('stDitQuant', [
    ['auto', 'DiT 自动', 'DiT auto'],
    ['nvfp4', 'nvfp4 (50系)', 'nvfp4 (50-series)'],
    ['nvfp4a8', 'nvfp4a8', 'nvfp4a8'],
    ['w4a8', 'w4a8 (INT4)', 'w4a8 (INT4)'],
    ['int8', 'int8', 'int8'],
    ['bf16', 'bf16', 'bf16']
  ], 'auto');
  fill('stVaeDec', [
    ['int8', 'int8 (默认无缝羽化)', 'int8 (seamless default)'],
    ['int8:bf16', 'int8:bf16 (BF16高画质)', 'int8:bf16 (BF16 quality)'],
    ['int4', 'int4 (仅30系省显存)', 'int4 (30-series only)']
  ], 'int8');
}

function refreshCompatibilitySelects() {
  stFillPrecisionSelects();
  const m = appStatus?.models || {};
  const dits = m.available_dit || [];
  const loras = m.available_loras || [];
  const cc = appStatus?.env?.doctor?.gpu_cc || 0;

  const fillKeep = (id, html, fallback) => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = html;
    const prevOpt = [...el.options].find(o => o.value === prev && !o.disabled);
    if (prevOpt) el.value = prev;
    else if (fallback != null && [...el.options].some(o => o.value === fallback && !o.disabled)) el.value = fallback;
    else el.value = el.options[0]?.value || '';
  };

  // Group LoRAs by matching role in BOTH Beginner & Pro!
  const vidRole = inferVideoTargetRoleJs();
  const vidLoraHtml = buildGroupedLoraHtml(loras, vidRole, true, false);
  fillKeep('bVidLora', vidLoraHtml, state.video.lora);
  fillKeep('pvLora', vidLoraHtml, state.video.lora);
  // New UI LoRA rows are the source of truth; legacy selects stay as option registries only.
  if (typeof stRenderImgLoras === 'function' && document.getElementById('stImgLoraRows')) {
    stRenderImgLoras();
  }
  if (typeof stSyncLorasToState === 'function' && document.getElementById('stLoraRows')) {
    stSyncLorasToState();
  } else {
    state.video.lora = document.getElementById('pvLora')?.value || 'auto';
  }

  const swapLoraHtml = buildGroupedLoraHtml(loras, 'ref2va', true, false);
  fillKeep('bSwapLora', swapLoraHtml, state.swap.lora);
  fillKeep('psLora', swapLoraHtml, state.swap.lora);
  state.swap.lora = document.getElementById('psLora')?.value || 'auto';

  renderStackLora();

  // Enforce L0 + L2 quant & LoRA mode legal options for pvDitQuant / psDitQuant / pvLoraMode / pvVaeDec
  const applyQuantGates = (ckptSelId, quantSelId, loraModeSelId) => {
    const ckptVal = document.getElementById(ckptSelId)?.value || 'auto';
    const qSel = document.getElementById(quantSelId);
    const lmSel = loraModeSelId ? document.getElementById(loraModeSelId) : null;
    const explicit = ckptVal && ckptVal !== 'auto';
    const prec = explicit ? inferCkptPrecisionJs(ckptVal) : '';
    if (qSel) {
      for (const opt of qSel.options) {
        const v = opt.value;
        let dis = false;
        if ((v === 'nvfp4' || v === 'nvfp4a8') && cc > 0 && cc < 120) dis = true;
        if (explicit && v !== 'auto') {
          if (prec === 'nvfp4' && v !== 'nvfp4' && v !== 'nvfp4a8') dis = true;
          if (prec === 'int4' && v !== 'w4a8') dis = true;
          if (prec === 'int8' && v !== 'int8') dis = true;
          if (prec === 'bf16' && v !== 'bf16') dis = true;
        }
        opt.disabled = dis;
      }
      if (qSel.selectedOptions[0]?.disabled) qSel.value = 'auto';
    }
    if (lmSel) {
      const isLowbit = explicit && (prec === 'nvfp4' || prec === 'int4');
      for (const opt of lmSel.options) {
        opt.disabled = isLowbit && opt.value === 'fold';
      }
      if (lmSel.selectedOptions[0]?.disabled) lmSel.value = 'auto';
    }
  };
  applyQuantGates('stCkpt', 'stDitQuant', 'pvLoraMode');
  applyQuantGates('psCkpt', 'psDitQuant', null);

  const doc = appStatus?.env?.doctor || {};
  const caps = doc.tela_caps || {};

  // L0 + version gating for Attention quant (attn=fp4 requires Blackwell sm_120+ & tela >= 0.4.11)
  ['pvAttnQuant', 'psAttnQuant'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    for (const opt of sel.options) {
      if (opt.value === 'fp4') opt.disabled = (cc > 0 && cc < 120) || caps.attn_fp4 === false;
      else opt.disabled = false;
    }
    if (sel.selectedOptions[0]?.disabled) sel.value = 'auto';
  });

  // L0 + version gating for Video VAE decode (int4 sm_86 only; int8:bf16 requires tela >= 0.4.16)
  ['stVaeDec', 'psVaeDec'].forEach(id => {
    const vdSel = document.getElementById(id);
    if (!vdSel) return;
    for (const opt of vdSel.options) {
      if (opt.value === 'int4') opt.disabled = cc >= 90;
      else if (opt.value === 'int8:bf16') opt.disabled = caps.vae_bf16 === false;
      else opt.disabled = false;
    }
    if (vdSel.selectedOptions[0]?.disabled) vdSel.value = 'int8';
  });

  // Version gating for DnA --ref-cache (requires tela >= 0.4.9)
  ['stRefCache', 'psRefCache'].forEach(id => {
    const rcSel = document.getElementById(id);
    if (!rcSel) return;
    for (const opt of rcSel.options) {
      opt.disabled = caps.ref_cache === false && opt.value !== 'off';
    }
    if (rcSel.selectedOptions[0]?.disabled) rcSel.value = 'off';
  });

  enforceManualFoolproofing();
}

function updateImgEngineBadge() {
  const m = appStatus?.models || {};
  const ckpt = document.getElementById('stImgCkpt')?.value || 'auto';
  const isAuto = ckpt === 'auto';
  const hitsH3Img = isAuto ? !!m.has_h3_image_dit : ckpt.toLowerCase().includes('image');
  const hasAny = (m.available_dit || []).length > 0;
  ['stImgEngineBadge', 'bImgEngineBadge', 'pImgEngineBadge'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (hitsH3Img) {
      el.className = 'badge b-green';
      el.textContent = I18n.t('badge.imgNative');
    } else if (hasAny) {
      el.className = 'badge b-amber';
      el.textContent = isAuto ? I18n.t('badge.imgFallbackAuto') : I18n.t('badge.imgFallbackMan');
    } else {
      el.className = 'badge b-red';
      el.textContent = I18n.t('badge.imgNone');
    }
  });
  ['bImgEngineNote', 'pImgEngineNote'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (hitsH3Img) {
      el.style.color = 'var(--ink-3)';
      el.innerHTML = I18n.t('hint.imgNative');
    } else if (hasAny) {
      el.style.color = 'var(--amber)';
      el.innerHTML = isAuto ? I18n.t('hint.imgFallbackAuto') : I18n.t('hint.imgFallbackMan');
    } else {
      el.style.color = 'var(--red)';
      el.innerHTML = I18n.t('hint.imgNone');
    }
  });
}

/* ================= MODE, TASK & STAGE MOUNTING ================= */
function mountStage() {
  const host = document.getElementById(mode === 'beginner' ? 'begStageHost' : 'proStageHost');
  const other = document.getElementById(mode === 'beginner' ? 'proStageHost' : 'begStageHost');
  if (other) other.innerHTML = '';
  const tpl = document.getElementById('tplStage');
  if (host && tpl) host.innerHTML = tpl.innerHTML;
  ['swap', 'video', 'image'].forEach(k => document.getElementById('st-' + k)?.classList.toggle('hidden', k !== task));
  renderActiveStage();
  renderGallery();
}

function renderProRail() {
  const rails = {
    video: [
      ['01', '流派与底座', '配方 · DiT · LoRA', 'pv-1'],
      ['02', '素材与剧本', '参考 · AI写词 · 音轨', 'pv-2'],
      ['03', '画布与分段', '官方像素 · 长视频', 'pv-3'],
      ['04', '采样与防冲突', 'Sigmas · Spark · 实验', 'pv-4']
    ],
    swap: [
      ['01', '人物替换/编辑引擎', 'Ref2VA · Viggle · 缓存', 'ps-1'],
      ['02', '素材与指令', '角色 · 锚点 · AI识别', 'ps-2'],
      ['03', '画幅与防爆', '分段 · 试片 · 羽化VAE', 'ps-3']
    ],
    image: [
      ['01', '生图底座', 'H3-Image · 2D VAE', 'pi-1'],
      ['02', '画面与参考图', 'AI写词 · 1–9张合拍', 'pi-2'],
      ['03', '像素与采样', '4K/5K · 步数 · 种子', 'pi-3']
    ]
  }[task];
  const rail = document.getElementById('proRail');
  if (!rail || !rails) return;
  rail.innerHTML = `<div class="rail-cap">管线执行顺序</div>` + rails.map(r => `
    <button type="button" class="rail-btn" data-step="${r[3]}" onclick="expandStep('${r[3]}')">
      <span class="rail-num mono">${r[0]}</span>
      <div><div class="rail-t">${r[1]}</div><div class="rail-s">${r[2]}</div></div>
    </button>`).join('');
  syncRailFromDom();
  updateStepSummaries();
}

const DEFAULT_STEP = { swap: 'ps-2', video: 'pv-2', image: 'pi-2' };

function stepCardsOf(taskKey) {
  const box = document.getElementById('p-' + taskKey);
  return box ? Array.from(box.children).filter(c => c.classList.contains('card')) : [];
}

function syncRailActive(id) {
  document.querySelectorAll('#proRail .rail-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.step === id);
  });
}

function syncRailFromDom() {
  const open = stepCardsOf(task).find(c => !c.classList.contains('collapsed'));
  syncRailActive(open ? open.id : '');
}

function expandStep(id, doScroll = true) {
  const card = document.getElementById(id);
  if (!card) return;
  const box = card.parentElement;
  Array.from(box.children).forEach(c => {
    if (c.classList.contains('card')) c.classList.toggle('collapsed', c.id !== id);
  });
  syncRailActive(id);
  updateStepSummaries();
  if (doScroll) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resetSteps(taskKey) {
  const def = DEFAULT_STEP[taskKey];
  if (!def) return;
  stepCardsOf(taskKey).forEach(c => c.classList.toggle('collapsed', c.id !== def));
  syncRailFromDom();
  updateStepSummaries();
}

function setCardSummary(cardId, text) {
  const card = document.getElementById(cardId);
  if (!card) return;
  const hd = card.querySelector(':scope > .pipe-hd');
  if (!hd) return;
  let pill = hd.querySelector(':scope > .step-sum');
  if (!pill) {
    pill = document.createElement('span');
    pill.className = 'step-sum mono';
    hd.appendChild(pill);
  }
  pill.textContent = text || '';
}

function updateStepSummaries() {
  // Swap cards
  const engLbl = state.swap.engine === 'viggle_edit' ? 'Viggle Edit' : (state.swap.engine === 'viggle_swap' ? 'Viggle 6步' : 'Ref2VA');
  const psCkpt = document.getElementById('psCkpt')?.value || 'auto';
  setCardSummary('ps-1', `${engLbl} · ${psCkpt === 'auto' ? 'Auto' : psCkpt.slice(0, 18)}`);
  const swapMatParts = [];
  swapMatParts.push(state.swap.rolePath ? '参考图 ✓' : '缺参考图');
  swapMatParts.push(state.swap.vidPath ? (state.swap.vidMeta?.duration ? `原片 ${state.swap.vidMeta.duration}s` : '原视频 ✓') : '缺原视频');
  if (state.swap.extraRefs?.length) swapMatParts.push(`+${state.swap.extraRefs.length}图`);
  setCardSummary('ps-2', swapMatParts.join(' · '));
  setCardSummary('ps-3', `${state.swap.aspect || 'auto'} · ${state.swap.mp || '0.5'}MP · ${state.swap.durMode === 'preview_5s' ? '5s试片' : '全长'}`);

  // Video cards
  const activeR = recipes.find(r => r.id === activeRecipeId);
  const pvCkpt = document.getElementById('stCkpt')?.value || 'auto';
  setCardSummary('pv-1', activeR ? (activeR.short_name || activeR.name) : (pvCkpt === 'auto' ? 'Auto' : pvCkpt.slice(0, 22)));
  const vidParts = [];
  if (state.video.submode === 'multiref') vidParts.push(`多参 ${(state.video.multiItems || []).length}项`);
  else if (state.video.submode === 'fl2va') vidParts.push(`首尾帧 ${(state.video.firstPath ? 1 : 0) + (state.video.lastPath ? 1 : 0)}/2`);
  else vidParts.push(state.video.singlePath ? '单图 ✓' : '纯文生');
  vidParts.push(state.video.prompt?.trim() ? '提示词 ✓' : '待写词');
  setCardSummary('pv-2', vidParts.join(' · '));
  const vSize = VIDEO_SIZES[state.video.mp]?.[state.video.aspect] || '';
  setCardSummary('pv-3', `${vSize ? vSize + ' · ' : ''}${state.video.mp}MP · ${state.video.seconds}s`);
  const pvSamp = document.getElementById('stSampler')?.value || 'auto';
  const pvSteps = Number(document.getElementById('stSteps')?.value || 0);
  const pvKnotsRaw = (document.getElementById('stSigmaCustom')?.value || '').trim();
  const pvKnotPts = pvKnotsRaw ? pvKnotsRaw.split(/[\s,，]+/).filter(Boolean).length : 0;
  const pvStepTxt = pvKnotPts >= 2 ? `${pvKnotPts - 1}步(Sigmas)` : (pvSteps > 0 ? `${pvSteps}步` : '自动步');
  const pvCfg = document.getElementById('stCfg')?.value || '1.0';
  setCardSummary('pv-4', `${pvSamp} · ${pvStepTxt} · CFG ${pvCfg}`);

  // Image cards
  const piCkpt = document.getElementById('piCkpt')?.value || 'auto';
  setCardSummary('pi-1', piCkpt === 'auto' ? 'H3-Image · Auto' : piCkpt.slice(0, 22));
  const imgRefsCnt = (state.image.refs || []).length;
  setCardSummary('pi-2', `${imgRefsCnt ? `参考 ${imgRefsCnt}图 · ` : ''}${state.image.prompt?.trim() ? '提示词 ✓' : '待写词'}`);
  const iSize = IMAGE_SIZES[`${state.image.aspect}|${state.image.mp}`] || '';
  setCardSummary('pi-3', `${iSize ? iSize + ' · ' : ''}${(state.image.mp || '4mp').toUpperCase()}`);
}

document.addEventListener('click', (e) => {
  const hd = e.target.closest('#proView .card > .pipe-hd');
  if (!hd) return;
  const op = e.target.closest('button, a, select, input, summary, label');
  if (op && hd.contains(op)) return;
  const card = hd.parentElement;
  if (card.classList.contains('collapsed')) {
    expandStep(card.id, false);
  } else {
    card.classList.add('collapsed');
    syncRailFromDom();
    updateStepSummaries();
  }
});

function setMode(m, persist = false) {
  mode = m;
  document.getElementById('btn-beg')?.classList.toggle('active', m === 'beginner');
  document.getElementById('btn-pro')?.classList.toggle('active', m === 'pro');
  document.getElementById('beginnerView')?.classList.toggle('hidden', m !== 'beginner');
  document.getElementById('proView')?.classList.toggle('hidden', m !== 'pro');
  const proStack = document.querySelector('#proView .p-layout > .stack');
  if (proStack) proStack.classList.toggle('is-video', task === 'video' && m === 'pro');
  mountStage();
  if (m === 'pro') { renderProRail(); renderRecipePills(); drawSig(); resetSteps(task); }
  syncBeginnerRecipeSelect();
  updateBeginnerSyncBanner();
  schedulePreview(true);
  if (task === 'upscale') {
    document.getElementById('beginnerView')?.classList.add('hidden');
    document.getElementById('proView')?.classList.add('hidden');
    document.getElementById('upscaleView')?.classList.remove('hidden');
    if (typeof stRenderUpQueue === 'function') stRenderUpQueue();
    if (typeof loadGallery === 'function') loadGallery().then(() => { if (typeof stRenderUpLib === 'function') stRenderUpLib(); }).catch(() => {});
  }
  if (persist) apiJson('/api/settings', { method: 'POST', body: JSON.stringify({ user_ui_mode: m }) }).catch(() => {});
}

function getSwapCtaLabel() {
  if (state.swap.engine === 'viggle_swap') return '开始 Viggle 人物替换';
  if (state.swap.engine === 'viggle_edit') return '开始 Viggle 视频编辑';
  return '开始人物替换';
}

/* ================= UPSCALE TASK (RelayVSR / SeedVR2) ================= */
function stOnUpscaleChange() {
  const g = id => document.getElementById(id)?.value ?? '';
  const u = state.upscale;
  u.upscaler = g('upUpscaler') || 'relayvsr';
  u.scale = Number(g('upScale')) || 2;
  u.quant = g('upQuant') || 'auto';
  u.colorFix = g('upColorFix') || 'lab';
  u.detail = Number(g('upDetail'));
  u.interval = Number(g('upInterval')) || 0;
  u.batchSize = Number(g('upBatch')) || 0;
  u.overlap = Number(g('upOverlap')) || 0;
  u.tile = Number(g('upTile')) || 0;
  u.tileOverlap = Number(g('upTileOverlap')) || 0;
  u.noise = Number(g('upNoise'));
  u.seed = Number(g('upSeed')) || -1;
  u.crf = Number(g('upCrf')) || 16;
  // 放大器变了 → 配套 VAE 联动切换；倍率按底座自动锁定 / 未下载灰化。
  if (typeof renderUpscaleModelStatus === 'function') renderUpscaleModelStatus();
  schedulePreview(true);
}

function stSyncUpscaleUI() {
  const u = state.upscale;
  const s = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined && v !== null) el.value = v; };
  s('upUpscaler', u.upscaler); s('upScale', u.scale);
  s('upQuant', u.quant); s('upColorFix', u.colorFix); s('upDetail', u.detail);
  s('upInterval', u.interval); s('upBatch', u.batchSize); s('upOverlap', u.overlap);
  s('upTile', u.tile); s('upTileOverlap', u.tileOverlap); s('upNoise', u.noise);
  s('upSeed', u.seed); s('upCrf', u.crf);
  renderUpscaleModelStatus();
  if (typeof stRenderUpLib === 'function') stRenderUpLib();
}

// 放大器底座 → 配套 VAE / catalog id。tela 只接收「底座:modifier」，VAE 按底座自动配对，
// 因此 VAE 下拉是联动只读展示，不做自由选择（选错底座/VAE 组合会导致引擎加载失败）。
const UP_PRESETS = [
  { value: 'relayvsr',    dit: 'relayvsr_x2_dit',    vae: 'relayvsr_x2_vae',  label: { zh: 'RelayVSR ×2（极速 · 推荐）', en: 'RelayVSR x2 (fastest · recommended)' } },
  { value: 'relayvsr-x4', dit: 'relayvsr_x4_dit',    vae: 'relayvsr_x4_vae',  label: { zh: 'RelayVSR ×4（原生 4 倍 · tela 0.5.20）', en: 'RelayVSR x4 (native 4x · tela 0.5.20)' } },
  { value: 'seedvr2',     dit: 'seedvr2_3b_dit',     vae: 'seedvr2_ema_vae',  label: { zh: 'SeedVR2 3B（质感时序）', en: 'SeedVR2 3B (texture & temporal)' } },
  { value: 'seedvr2-7b',  dit: 'seedvr2_7b_sharp_dit', vae: 'seedvr2_ema_vae', label: { zh: 'SeedVR2 7B Sharp（旗舰锐度）', en: 'SeedVR2 7B Sharp (flagship clarity)' } },
];
function upPreset(v) { return UP_PRESETS.find(p => p.value === v) || UP_PRESETS[0]; }
function upModelById(cat, id) { return (cat || []).find(c => c.id === id); }
// 模型清单双语：优先取 *_en 字段（英文界面），否则退回中文字段。
// 新增模型时按 name/desc/badge + name_en/desc_en/badge_en 成对准备即可。
function catField(c, field) {
  if (!c) return '';
  const en = I18n.language === 'en';
  const v = en ? c[field + '_en'] : c[field];
  return v || c[field] || '';
}

function renderUpscaleModelStatus() {
  const en = I18n.language === 'en';
  // appStatus 是模块级 let（非 window 属性），必须直接引用；否则 catalog 恒空、永远显示未下载。
  const cat = (appStatus?.models?.catalog || mgrScan?.catalog || []);
  const pick = state.upscale.upscaler || 'relayvsr';
  const preset = upPreset(pick);
  const vaeItem = upModelById(cat, preset.vae);
  const vaeOk = !!(vaeItem?.installed);
  const needed = [preset.dit, preset.vae];
  const missing = needed.filter(id => id && !(upModelById(cat, id)?.installed));

  // —— 放大器底座下拉：已下载/未下载分组，选项文本带状态标记 + 模型全名 ——
  const ampSel = document.getElementById('upUpscaler');
  if (ampSel) {
    const opt = (p) => {
      const ok = !!upModelById(cat, p.dit)?.installed;
      const full = catField(upModelById(cat, p.dit), 'name');
      const mark = ok ? '⭐' : '⬇';
      return `<option value="${esc(p.value)}" data-i18n-skip>${mark} ${esc(p.label[en ? 'en' : 'zh'])}${full ? ' · ' + esc(full) : ''}</option>`;
    };
    const okGroup = UP_PRESETS.filter(p => !!upModelById(cat, p.dit)?.installed);
    const noGroup = UP_PRESETS.filter(p => !upModelById(cat, p.dit)?.installed);
    const grp = (label, arr) => arr.length ? `<optgroup label="${esc(label)}">${arr.map(opt).join('')}</optgroup>` : '';
    ampSel.innerHTML = grp(en ? 'Downloaded' : '已下载', okGroup) + grp(en ? 'Not downloaded' : '未下载', noGroup);
    if ([...ampSel.options].some(o => o.value === pick)) ampSel.value = pick;
  }

  // —— 配套 VAE 下拉：当前底座配对的那一个，联动只读（带状态标记） ——
  const vaeSel = document.getElementById('upVae');
  if (vaeSel) {
    const vLabel = catField(vaeItem, 'name') || (en ? 'Bundled VAE' : '配套 VAE');
    const vMark = vaeOk ? '⭐' : '⬇';
    vaeSel.innerHTML = `<option value="${esc(preset.vae)}" data-i18n-skip>${vMark} ${esc(vLabel)}${vaeItem ? ' · ' + esc(vaeItem.size_gb || '') + 'GB' : ''}</option>`;
    vaeSel.value = preset.vae;
    vaeSel.disabled = false;
  }

  // —— 量化 / 放大倍率联动 ——
  // relayvsr 的倍率由底座决定（×2→2、×4→4），自动锁死；seedvr2 才允许手动改。
  // 未下载模型（底座或 VAE 缺任一）时量化与倍率都灰化，VAE 下拉保持原宽，右侧露出「获取模型」按钮。
  const isRelay = preset.value.startsWith('relayvsr');
  const needModel = missing.length > 0;
  const quantSel = document.getElementById('upQuant');
  const scaleSel = document.getElementById('upScale');
  if (quantSel) quantSel.disabled = needModel;
  if (scaleSel) {
    scaleSel.disabled = needModel || isRelay;
    if (isRelay) {
      const matched = preset.value === 'relayvsr-x4' ? '4' : '2';
      scaleSel.value = matched;
      state.upscale.scale = Number(matched);
    }
  }
  // VAE 下拉不再缩短；获取模型按钮固定在整行最右，按缺模型状态显示。

  // 记录当前放大器缺哪些模型，供「获取模型」按钮跳转后高亮定位（底座 + 配套 VAE）。
  window.__upMissingModels = missing;
  const getBtn = document.getElementById('upGetModel');
  if (getBtn) getBtn.classList.toggle('hidden', !needModel);
}

/* ---- 超分页：资产库快选 + 放大任务队列（多选上传 / 循环放大） ---- */
let _upLibExpanded = false;
let _upTaskNo = 0;

// 构造超分共享参数（只含 UpscaleReq 字段，绝不掺入视频字段）。
function stBuildUpscalePayload() {
  const u = state.upscale;
  const pick = UP_PRESETS.some(p => p.value === u.upscaler) ? u.upscaler : UP_PRESETS[0].value;
  return {
    upscaler: pick,
    latent_upscaler: '',
    latent_steps: 2,
    latent_split: '',
    scale: u.scale, quant: u.quant, detail: u.detail,
    interval: u.interval, color_fix: u.colorFix, batch_size: u.batchSize,
    overlap: u.overlap, tile: u.tile, tile_overlap: u.tileOverlap, noise: u.noise,
    seed: u.seed, crf: u.crf, pix_fmt: u.pixFmt, extra_args: u.extraArgs,
    source_page: 'upscale'
  };
}

// 加入一条放大任务（按 path 去重）；status: pending | running | done | error。
function stAddUpTask(item) {
  const path = (item.path || '').trim();
  if (!path) return false;
  const q = state.upscale.tasks;
  if (q.some(t => t.path === path)) {
    toast(I18n.language === 'en' ? 'Already in the upscale list' : '该媒体已在任务列表中');
    return false;
  }
  q.push({
    id: ++_upTaskNo, name: item.name || path.split(/[\\/]/).pop(), path,
    url: item.url || '', source: item.source || 'upload',
    status: 'pending', progress: 0, outName: '', outUrl: '', err: ''
  });
  stRenderUpQueue();
  return true;
}
function stRemoveUpTask(id) {
  const q = state.upscale.tasks;
  const t = q.find(x => x.id === id);
  if (!t) return;
  if (t.status === 'running') return toast(I18n.language === 'en' ? 'Cannot remove a running task' : '正在处理的任务不能移除');
  state.upscale.tasks = q.filter(x => x.id !== id);
  stRenderUpQueue();
}
