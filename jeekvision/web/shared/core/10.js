function applyRecipe(id, opts = {}) {
  const r = recipes.find(x => x.id === id);
  if (!r) return;
  activeRecipeId = id;
  state.video.proCustomized = false;
  const p = r.params || {};
  const dits = (appStatus?.models?.available_dit || []).filter(d => d.role !== 'image');
  const loras = appStatus?.models?.available_loras || [];
  const dwds = appStatus?.models?.available_dwd_adapters || [];

  // L1 + L2: Resolve target role & checkpoint cleanly
  let wantRole = p.prefer_role || '';
  if (wantRole === 'auto_submode') {
    wantRole = (state.video.submode === 'multiref' || (state.video.submode === 'standard' && state.video.singlePath)) ? 'ref2va' : 'fl2va';
  }
  if (wantRole) {
    let matchDit = null;
    if (p.prefer_precision) {
      matchDit = dits.find(d => d.role === wantRole && d.precision === p.prefer_precision);
    }
    if (!matchDit) matchDit = dits.find(d => d.role === wantRole);
    document.getElementById('stCkpt').value = matchDit ? matchDit.filename : 'auto';
  } else {
    document.getElementById('stCkpt').value = 'auto';
  }
  document.getElementById('stDitQuant').value = 'auto';
  state.video.adv.lora_mode = 'auto';
  state.video.adv.lora2 = '';

  // DWD adapter (explicitly cleared unless recipe requests one!)
  const dwdEl = document.getElementById('stDwd');
  if (dwdEl) {
    if (p.dwd_adapter === 'auto_pih3') {
      dwdEl.value = dwds[0]?.filename || '';
    } else if (p.dwd_adapter && [...dwdEl.options].some(o => o.value === p.dwd_adapter)) {
      dwdEl.value = p.dwd_adapter;
    } else {
      dwdEl.value = '';
    }
  }

  refreshCompatibilitySelects();

  // L3: LoRA & Sampling (ALWAYS reset every sampling field so zero stale parameters survive!)
  const targetRole = inferVideoTargetRoleJs();
  let chosenLora = 'none';
  if (p.lora === 'none') chosenLora = 'none';
  else if (p.lora === 'auto_lightx2v') {
    const lx = loras.find(l => l.filename.toLowerCase().includes('fl2v_turbo_8step'));
    chosenLora = lx ? lx.filename : 'auto';
  } else if (p.lora === 'auto_pika') {
    const pk = loras.find(l => l.filename.toLowerCase().includes('pika') && l.role === targetRole)
            || loras.find(l => l.filename.toLowerCase().includes('pika'));
    chosenLora = pk ? pk.filename : 'auto';
  } else if (p.lora) {
    const sel = document.getElementById('pvLora');
    chosenLora = [...sel.options].some(o => o.value === p.lora && !o.disabled) ? p.lora : 'auto';
  }
  syncVidField('lora', chosenLora, { skipAlign: true });
  syncVidField('loraStr', p.lora_strength != null ? p.lora_strength : 1.0);

  document.getElementById('stSampler').value = p.sampler || 'auto';
  document.getElementById('stSteps').value = p.knots ? 0 : (p.steps ?? 0);
  document.getElementById('stShift').value = p.shift || '';
  document.getElementById('stCfg').value = p.cfg ?? 1.0;
  document.getElementById('pvNegWrap')?.classList.toggle('hidden', Number(p.cfg || 1) <= 1);
  document.getElementById('stSigmaCustom').value = p.knots || '';
  document.getElementById('stSpark').value = p.spark_mode || 'auto';
  document.getElementById('stTau').value = p.spark_tau ?? '';
  document.getElementById('stWarm').value = p.spark_warmup ?? '';
  document.getElementById('stMinRows').value = p.spark_min_rows ?? '';
  document.getElementById('stStepCache').value = p.step_cache || 'off';
  const wm = p.window_mode || 'auto';
  document.getElementById('stWinMode').value = wm;
  document.getElementById('pvWinManualRow').classList.toggle('hidden', wm !== 'manual');

  if (p.text_encoder) {
    const teSel = document.getElementById('stTextEnc');
    if ([...teSel.options].some(o => o.value === p.text_encoder)) teSel.value = p.text_encoder;
  }
  if (!opts.preserveCanvas) {
    if (p.aspect) syncVidField('aspect', p.aspect);
    if (p.mp) syncVidField('mp', p.mp);
    if (p.seconds) {
      const durOpts = ['2.5','3','5','10','15','20','30','45','60','90','120'];
      const sStr = String(p.seconds);
      if (durOpts.includes(sStr)) onVidDurPreset('p', sStr);
      else { onVidDurPreset('p', 'custom'); syncVidField('seconds', p.seconds); }
    }
  }
  renderRecipePills();
  updateBeginnerSyncBanner();
  drawSig();
  schedulePreview(true);
  toast('已应用流派：' + (r.builtin ? r.name : I18n.protect(r.name)));
}

async function saveCurrentAsRecipe() {
  const name = await jvPrompt(I18n.text('保存采样配方'),
    I18n.text('给当前专业采样配方起个名字：'),
    I18n.text('我的自定义配方') + ' ' + (recipes.filter(x => !x.builtin).length + 1),
    I18n.text('保存'));
  if (!name || !name.trim()) return;
  const params = {
    prefer_role: inferVideoTargetRoleJs(),
    lora: state.video.lora, lora_strength: state.video.loraStr,
    loras: state.video.loraStack || [],
    dwd_adapter: document.getElementById('stDwd').value,
    sampler: document.getElementById('stSampler').value,
    steps: Number(document.getElementById('stSteps').value) || 0,
    cfg: Number(document.getElementById('stCfg').value) || 1.0,
    shift: document.getElementById('stShift').value.trim(),
    knots: document.getElementById('stSigmaCustom').value.trim(),
    spark_mode: document.getElementById('stSpark').value,
    spark_tau: document.getElementById('stTau').value ? Number(document.getElementById('stTau').value) : null,
    spark_warmup: document.getElementById('stWarm').value ? Number(document.getElementById('stWarm').value) : null,
    spark_min_rows: document.getElementById('stMinRows').value ? Number(document.getElementById('stMinRows').value) : null,
    step_cache: document.getElementById('stStepCache').value,
    window_mode: document.getElementById('stWinMode').value,
    text_encoder: document.getElementById('stTextEnc').value,
    aspect: state.video.aspect, mp: state.video.mp, seconds: state.video.seconds
  };
  try {
    const res = await apiJson('/api/recipes', { method: 'POST', body: JSON.stringify({ name: name.trim(), params }) });
    recipes = res.recipes;
    activeRecipeId = res.recipe.id;
    state.video.proCustomized = false;
    renderRecipePills();
    updateBeginnerSyncBanner();
    toast('已永久保存到 jeekvision_recipes.json：' + I18n.protect(res.recipe.name));
  } catch (err) { toast(err.message); }
}

async function deleteRecipe(id) {
  try {
    const res = await apiJson('/api/recipes/' + encodeURIComponent(id), { method: 'DELETE' });
    recipes = res.recipes;
    if (activeRecipeId === id) activeRecipeId = '';
    renderRecipePills();
    updateBeginnerSyncBanner();
    toast('已删除自定义配方');
  } catch (err) { toast(err.message); }
}

async function parseComfyJson() {
  const raw = document.getElementById('comfyJsonInput').value.trim();
  if (!raw) return toast('请先粘贴或打开 ComfyUI JSON 文件');
  try {
    const res = await apiJson('/api/recipes/parse-comfy', { method: 'POST', body: JSON.stringify({ raw_json: raw }) });
    parsedComfyCache = res;
    const out = document.getElementById('comfyParseResult');
    out.innerHTML = `
      <div style="background:var(--green-s);border:1px solid var(--green-l);border-radius:10px;padding:11px 13px;">
        <strong style="color:var(--green);">已提取的高价值画质参数 (${res.highlights.length} 项)</strong>
        <div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;color:var(--ink-2);">
          ${res.highlights.map(h => `<div>• <b>${esc(h.key)}</b>：${esc(h.value)}</div>`).join('')}
        </div>
      </div>
      ${res.mapped.length ? `<div style="background:var(--blue-s);border:1px solid var(--blue-l);border-radius:10px;padding:10px 13px;color:var(--blue);"><strong>自动映射说明</strong>${res.mapped.map(m => `<div style="margin-top:3px;">• ${esc(m)}</div>`).join('')}</div>` : ''}
      ${res.ignored.length ? `<div style="background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 13px;color:var(--ink-3);"><strong>已自动跳过 (无需在 Tela 使用)</strong>${res.ignored.map(m => `<div style="margin-top:3px;">• ${esc(m)}</div>`).join('')}</div>` : ''}
    `;
    document.getElementById('comfyRecipeName').value = res.suggested_name || '导入的 ComfyUI 配方';
    document.getElementById('comfySaveNameWrap').classList.remove('hidden');
    document.getElementById('btnSaveComfyRecipe').disabled = false;
  } catch (err) { toast(err.message); }
}

async function saveParsedComfyRecipe() {
  if (!parsedComfyCache) return;
  const name = document.getElementById('comfyRecipeName').value.trim() || '导入的 ComfyUI 配方';
  try {
    const res = await apiJson('/api/recipes', {
      method: 'POST',
      body: JSON.stringify({ name, source: 'comfyui', badge: 'ComfyUI导入', desc: '从 ComfyUI JSON 提取保存', params: parsedComfyCache.params })
    });
    recipes = res.recipes;
    if (document.getElementById('comfyImportPrompt').checked) {
      if (parsedComfyCache.extracted_prompt) syncVidField('prompt', parsedComfyCache.extracted_prompt);
      if (parsedComfyCache.params?.seed >= 0) document.getElementById('stSeed').value = parsedComfyCache.params.seed;
    }
    applyRecipe(res.recipe.id);
    closeModal('comfyModal');
  } catch (err) { toast(err.message); }
}

function drawSig() {
  const el = document.getElementById('stSigmaCustom');
  if (!el) return;
  const raw = el.value.trim();
  const vals = raw ? raw.split(/[\s,，]+/).filter(Boolean).map(Number) : [];
  const svg = document.getElementById('pvSigSvg');
  const st = document.getElementById('pvSigSt');
  if (!svg || !st) return;
  let valid = vals.length >= 2 && vals.every(n => !Number.isNaN(n) && n >= 0 && n <= 1);
  for (let i = 1; i < vals.length; i++) if (!(vals[i] < vals[i - 1])) valid = false;
  let h = `<line x1="24" y1="8" x2="390" y2="8" stroke="#E5E7EB" stroke-dasharray="3 3"/><line x1="24" y1="50" x2="390" y2="50" stroke="#E5E7EB"/>
           <text x="2" y="12" fill="#9CA3AF" font-size="9.5" class="mono">1.0</text><text x="2" y="53" fill="#9CA3AF" font-size="9.5" class="mono">0.0</text>`;
  if (!raw || !valid) {
    st.style.color = raw ? 'var(--red)' : 'var(--ink-3)';
    st.textContent = raw ? '需 0~1 严格递减' : '自动步数';
    svg.innerHTML = h; return;
  }
  st.style.color = 'var(--green)'; st.textContent = `${vals.length - 1} 步`;
  const pts = vals.map((v, i) => [24 + (366 * i) / (vals.length - 1), 50 - v * 42]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  h += `<path d="${d} L390,50 L24,50 Z" fill="rgba(124,58,237,0.10)"/><path d="${d}" fill="none" stroke="#7C3AED" stroke-width="2"/>`;
  pts.forEach(p => { h += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.4" fill="#7C3AED"/>`; });
  svg.innerHTML = h;
}

function buildTaskPayload(forSubmit = false, taskOverride = '') {
  // 🔴 显式任务类型优先：生成流程必须按「当前点击的页面」取参数分支，
  // 杜绝残留的全局 task 把图像页 6 步 / 超分页放大参数串进视频请求。
  if (taskOverride && ['video', 'image', 'swap', 'upscale'].includes(taskOverride)) task = taskOverride;
  const isPro = mode === 'pro';
  if (task === 'upscale') {
    const u = state.upscale;
    const pick = UP_PRESETS.some(p => p.value === u.upscaler) ? u.upscaler : UP_PRESETS[0].value;
    return {
      input_path: u.inputPath,
      upscaler: pick,
      latent_upscaler: '',
      latent_steps: 2,
      latent_split: '',
      scale: u.scale,
      quant: u.quant,
      detail: u.detail,
      interval: u.interval,
      color_fix: u.colorFix,
      batch_size: u.batchSize,
      overlap: u.overlap,
      tile: u.tile,
      tile_overlap: u.tileOverlap,
      noise: u.noise,
      seed: u.seed,
      crf: u.crf,
      pix_fmt: u.pixFmt,
      extra_args: u.extraArgs,
      source_page: 'upscale'
    };
  }
  if (task === 'swap') {
    const clipDur = state.swap.durMode === 'preview_5s' ? 5.0 : (state.swap.vidMeta?.duration || 15.0);
    const isRemake = state.swap.engine === 'viggle_swap' || state.swap.engine === 'viggle_edit';
    const a = state.swap.adv;
    const refTok = (!isRemake) ? a.ref_tokens : 'full';
    const body = {
      swap_engine: state.swap.engine || 'ref2va',
      checkpoint: a.ckpt,
      lora: isRemake ? 'none' : state.swap.lora,
      lora_strength: state.swap.loraStr,
      dit_quant: a.dit_quant,
      attn_quant: a.attn_quant,
      vae_dec_quant: a.vae_dec,
      text_encoder: a.text_enc,
      ref_tokens: refTok,
      use_codecopsd: !isRemake && refTok === 'codec',
      ref_cache: a.ref_cache,
      pins: isRemake ? (state.swap.pins || '') : '',
      keyframe_until: isRemake ? (state.swap.keyframeUntil ?? 0.9) : 0.9,
      ref_mask: state.swap.maskPath,
      role_image: state.swap.rolePath || (forSubmit ? '' : '<role_image>'),
      extra_ref_images: state.swap.extraRefs.map(x => x.path),
      guide_video: state.swap.vidPath || (forSubmit ? '' : '<guide_video>'),
      role_desc: state.swap.roleDesc,
      target_desc: state.swap.target,
      custom_prompt: state.swap.customPrompt,
      char_type: state.swap.charType,
      prompt_style: a.prompt_style,
      is_turnaround: state.swap.isTurnaround,
      keep_bg: a.keep_bg,
      blur_mode: a.blur_mode,
      guide_mp: a.guide_mp,
      duration_mode: state.swap.durMode,
      start_sec: state.swap.startSec,
      aspect: state.swap.aspect,
      mp: state.swap.mp,
      steps: a.steps,
      spark_mode: a.spark,
      window_mode: a.win_mode,
      window_frames: a.win_f,
      window_overlap: a.win_o,
      audio_mode: a.audio,
      audio_slice: isPro ? (document.getElementById('stAudioSlice')?.value || '').trim() : '',
      crf: a.crf,
      pix_fmt: a.pix_fmt,
      cuda_graph: a.cuda_graph,
      seed: a.seed,
      extra_args: a.extra_args,
      name_template: (document.getElementById('stNameTemplate')?.value || '').trim(),
      pane: state.swap.pane || 'swap',
      source_page: (typeof _stCurPage !== 'undefined' && _stCurPage === 'swap')
        ? ('special/' + (['swap', 'remake', 'avatar'].includes(state.swap.pane) ? state.swap.pane : 'swap'))
        : 'pro/swap',
      expert_override: isPro && expertOverride,
      ...(isPro ? stCollectCompatFields('swap') : {})
    };
    if (!forSubmit) body.clip_duration = clipDur;
    return body;
  }
  if (task === 'video') {
    // Seamless Beginner <-> Pro interoperability:
    // If Beginner chose a pipeline/recipe OR inherited Pro parameters, honor its sampling recipe while enforcing safe auto window/quant!
    const carrySampling = isPro || !!activeRecipeId || state.video.proCustomized;
    const el = id => document.getElementById(id);
    const dwdVal = carrySampling ? (el('stDwd')?.value || '') : '';
    const ckptVal = isPro
      ? (el('stCkpt')?.value || 'auto')
      : (dwdVal ? (el('stCkpt')?.value || 'auto') : 'auto');
    // Validate advanced params against live data (no legacy DOM reads).
    const adv = state.video.adv;
    const availLoras = (appStatus?.models?.available_loras || []).filter(l => l.role !== 'codecopsd' && !l.is_dwd_adapter);
    const lora2Val = adv.lora2 && availLoras.some(l => l.filename === adv.lora2) ? adv.lora2 : '';
    const gpuCc = appStatus?.env?.doctor?.gpu_cc || 0;
    const caps = appStatus?.env?.doctor?.tela_caps || {};
    const attnFp4Ok = caps.attn_fp4 !== false && (gpuCc === 0 || gpuCc >= 120);
    const attnQ = adv.attn_quant === 'fp4' && !attnFp4Ok ? 'auto' : adv.attn_quant;
    const payload = {
      checkpoint: ckptVal,
      lora: state.video.lora, lora_strength: state.video.loraStr,
      lora_mode: isPro ? adv.lora_mode : 'auto',
      lora_sigma: state.video.loraSigma || '',
      lora_blocks: state.video.loraBlocks || '',
      lora2: isPro ? lora2Val : '',
      lora2_strength: isPro ? adv.lora2_strength : 0.8,
      loras: isPro ? (state.video.loraStack || []) : [],
      dwd_adapter: dwdVal,
      text_encoder: isPro ? (el('stTextEnc')?.value || '') : '',
      dit_quant: isPro ? (el('stDitQuant')?.value || 'auto') : 'auto',
      attn_quant: isPro ? attnQ : 'auto',
      vae_enc_quant: isPro ? adv.vae_enc_quant : 'auto',
      vae_dec_quant: isPro ? (el('stVaeDec')?.value || 'auto') : 'auto',
      video_vae: isPro ? (el('stVaeVideo')?.value || 'auto') : 'auto',
      audio_vae: isPro ? (el('stVaeAudio')?.value || 'auto') : 'auto',
      cuda_graph: isPro ? state.video.adv.cuda_graph : 'auto',
      ref_vlm_drop: isPro ? state.video.adv.ref_vlm_drop : 'auto',
      ref_cache: isPro ? (el('stRefCache')?.value || 'auto') : 'auto',
      crf: numOr(state.video.crf, 16),
      pix_fmt: state.video.pix_fmt || state.video.adv.pix_fmt,
      prompt: state.video.prompt,
      prompt_neg: carrySampling ? state.video.adv.prompt_neg : '',
      keep_raw_prompt: isPro ? state.video.adv.keep_raw_prompt : false,
      video_submode: state.video.shotsMode ? 'shots' : state.video.submode,
      remake_mode: isPro ? (el('stRemakeMode')?.value || '') : '',
      shots: state.video.shotsMode ? (state.video.shots || []) : [],
      shots_follow_first: true,
      refmod: (stRefmodRowsState.find(r => r.name) || {}).name || '',
      refmod_strength: (stRefmodRowsState.find(r => r.name) || {}).strength ?? 1.0,
      refmod_copies: 1,
      refmods: stRefmodRowsState.filter(r => r.name).map(r => ({ name: r.name, strength: Math.max(0, Math.min(1, Number(r.strength) || 0)) })),
      ref_image: state.video.singlePath,
      ref_items: state.video.multiItems.map(x => x.path),
      pins: (typeof stPinCsv === 'function' ? stPinCsv() : ''),
      ref_size: stRefSizePayload('stRefSize', 'stRefUncap', 'stRefScaleMode'),
      first_frame: state.video.firstPath,
      last_frame: state.video.lastPath,
      audio_file: state.video.audioPath,
      aspect: state.video.aspect,
      mp: state.video.mp,
      size: state.video.size || '',
      seconds: state.video.seconds,
      sampler: carrySampling ? (el('stSampler')?.value || 'auto') : 'auto',
      steps: carrySampling ? (Number(el('stSteps')?.value) || 0) : 0,
      cfg: carrySampling ? (Number(el('stCfg')?.value) || 1.0) : 1.0,
      shift: carrySampling ? (el('stShift')?.value || '').trim() : '',
      knots: carrySampling ? (el('stSigmaCustom')?.value || '').trim() : '',
      spark_mode: carrySampling ? (el('stSpark')?.value || 'auto') : 'auto',
      spark_tau: carrySampling && el('stTau')?.value ? Number(el('stTau').value) : null,
      spark_warmup: carrySampling && el('stWarm')?.value ? Number(el('stWarm').value) : null,
      spark_min_rows: carrySampling && el('stMinRows')?.value ? Number(el('stMinRows').value) : null,
      step_cache: carrySampling ? (el('stStepCache')?.value || 'off') : 'off',
      window_mode: dwdVal ? 'off' : (el('stWinMode')?.value || 'auto'),
      window_frames: Number(el('stWinF')?.value || 141) || 141,
      window_overlap: Number(el('stWinO')?.value || 39) || 39,
      window_blend: el('stWinBlend')?.value || 'warmup',
      window_rope: el('stWinRope')?.value || 'local',
      audio_mode: state.video.audioMode === 'auto' ? 'generate' : state.video.audioMode,
      audio_slice: isPro ? (el('stAudioSlice')?.value || '').trim() : '',
      seed: isPro ? numOr(el('stSeed')?.value, -1) : -1,
      extra_args: isPro ? state.video.adv.extra_args : '',
      name_template: (el('stNameTemplate')?.value || '').trim(),
      expert_override: isPro && expertOverride,
      source_page: 'pro/video',
      ...(isPro ? stCollectCompatFields() : {})
    };
    // 公共素材（多视频片段）：前置公共 ref + 注入 subject_definitions 公共块 + 视频片段标签偏移
    const withCommon = stApplyCommonToShots(payload);
    // 「仅引用注入」：提交副本里剔除未引用的素材并重编号标签（不动 state/UI）
    return stFilterRefsInPayload(withCommon);
  }
  const a = state.image.adv;
  const el = id => document.getElementById(id);
  return {
    checkpoint: el('stImgCkpt')?.value || a.ckpt,
    lora: state.image.lora, lora_strength: state.image.loraStr,
    loras: (state.image.loraStack || []).filter(l => l.file && l.file !== 'none'),
    image_vae: el('stImgVae')?.value || a.image_vae,
    text_encoder: el('stImgTextEnc')?.value || a.text_encoder,
    prompt: state.image.prompt,
    prompt_neg: state.image.prompt_neg,
    keep_raw_prompt: a.keep_raw_prompt,
    aspect: state.image.aspect,
    megapixels: state.image.mp,
    ref_images: state.image.refs.map(x => x.path),
    ref_size: stRefSizePayload('stImgRefSize', 'stImgRefUncap', 'stImgRefScaleMode'),
    sampler: a.sampler,
    steps: a.steps,
    cfg: a.cfg,
    shift: a.shift,
    knots: a.knots,
    seed: a.seed,
    extra_args: a.extra_args,
    // *0.5.24 图像编辑字段
    canvas: a.canvas || '',
    mask: a.mask || '',
    denoise: a.denoise ?? null,
    diff_diffusion: a.diff_diffusion || 'auto',
    snapback: a.snapback || '',
    name_template: (el('stNameTemplate')?.value || '').trim(),
    expert_override: isPro && expertOverride,
    source_page: 'image',
    ...(isPro ? stCollectCompatFields() : {})
  };
}

function schedulePreview(immediate = false) {
  updateStepSummaries();
  clearTimeout(previewTimer);
  previewTimer = setTimeout(runLivePreview, immediate ? 15 : 130);
}

function updateCli() {
  schedulePreview();
}

function applyFixPatch(patch) {
  if (!patch || typeof patch !== 'object') return;
  if (patch.recipe_id) {
    applyRecipe(patch.recipe_id, { preserveCanvas: true });
    return;
  }
  if (task === 'video') {
    if (patch.checkpoint != null) document.getElementById('stCkpt').value = patch.checkpoint;
    if (patch.dit_quant != null) document.getElementById('stDitQuant').value = patch.dit_quant;
    if (patch.attn_quant != null) state.video.adv.attn_quant = patch.attn_quant;
    if (patch.vae_dec_quant != null) document.getElementById('stVaeDec').value = patch.vae_dec_quant;
    if (patch.ref_cache != null) document.getElementById('stRefCache').value = patch.ref_cache;
    if (patch.lora_mode != null) state.video.adv.lora_mode = patch.lora_mode;
    if (patch.lora2 != null) state.video.adv.lora2 = patch.lora2;
    if (patch.dwd_adapter != null) document.getElementById('stDwd').value = patch.dwd_adapter;
    refreshCompatibilitySelects();
    if (patch.lora != null) syncVidField('lora', patch.lora, { skipAlign: true });
    if (patch.sampler != null) document.getElementById('stSampler').value = patch.sampler;
    if (patch.steps != null) document.getElementById('stSteps').value = patch.steps;
    if (patch.knots != null) document.getElementById('stSigmaCustom').value = patch.knots;
    if (patch.shift != null) document.getElementById('stShift').value = patch.shift;
    if (patch.cfg != null) {
      document.getElementById('stCfg').value = patch.cfg;
      document.getElementById('pvNegWrap')?.classList.toggle('hidden', Number(patch.cfg) <= 1);
    }
    if (patch.step_cache != null) document.getElementById('stStepCache').value = patch.step_cache;
    if (patch.spark_mode != null) document.getElementById('stSpark').value = patch.spark_mode;
    if ('spark_tau' in patch) document.getElementById('stTau').value = patch.spark_tau ?? '';
    if ('spark_warmup' in patch) document.getElementById('stWarm').value = patch.spark_warmup ?? '';
    if ('spark_min_rows' in patch) document.getElementById('stMinRows').value = patch.spark_min_rows ?? '';
    if (patch.window_mode != null) {
      document.getElementById('stWinMode').value = patch.window_mode;
      document.getElementById('pvWinManualRow').classList.toggle('hidden', patch.window_mode !== 'manual');
    }
    if (patch.window_frames != null) document.getElementById('stWinF').value = patch.window_frames;
    if (patch.window_overlap != null) document.getElementById('stWinO').value = patch.window_overlap;
    if (patch.mp != null) syncVidField('mp', patch.mp);
    if (patch.extra_args != null) state.video.adv.extra_args = patch.extra_args;
    if (patch.remake_mode != null) { stSetValue('stRemakeMode', patch.remake_mode); stApplyRemakeLock(); }
    drawSig();
  } else if (task === 'swap') {
    const a = state.swap.adv;
    if (patch.swap_engine != null) { state.swap.engine = patch.swap_engine; if (typeof swSetEngine === 'function') swSetEngine(patch.swap_engine); setSwapEngine(patch.swap_engine, { preserveCkpt: patch.checkpoint == null, preserveMp: true, silent: true }); }
    if (patch.checkpoint != null) a.ckpt = patch.checkpoint;
    if (patch.dit_quant != null) a.dit_quant = patch.dit_quant;
    if (patch.attn_quant != null) a.attn_quant = patch.attn_quant;
    if (patch.vae_dec_quant != null) a.vae_dec = patch.vae_dec_quant;
    if (patch.ref_cache != null) a.ref_cache = patch.ref_cache;
    if (patch.pins != null) syncSwapField('pins', patch.pins);
    if (patch.duration_mode != null) syncSwapField('dur', patch.duration_mode);
    if (patch.lora != null) syncSwapField('lora', patch.lora);
    if (patch.ref_tokens != null) a.ref_tokens = patch.ref_tokens;
    if (patch.steps != null) a.steps = patch.steps;
    if (patch.window_mode != null) a.win_mode = patch.window_mode;
    if (patch.window_frames != null) a.win_f = patch.window_frames;
    if (patch.window_overlap != null) a.win_o = patch.window_overlap;
    if (patch.mp != null) syncSwapField('mp', patch.mp);
    if (patch.extra_args != null) a.extra_args = patch.extra_args;
    refreshCompatibilitySelects();
    if (typeof swFillFromState === 'function') swFillFromState();
  } else {
    if (patch.checkpoint != null) stSetValue('stImgCkpt', patch.checkpoint);
    refreshCompatibilitySelects();
    if (patch.lora != null) syncImgField('lora', patch.lora);
    if (patch.sampler != null) stSetValue('stImgSampler', patch.sampler);
    if (patch.steps != null) stSetValue('stImgSteps', patch.steps);
    if (patch.cfg != null) stSetValue('stImgCfg', patch.cfg);
    // 图像页已移除 Shift 控件：忽略旧快照/预设里的 shift，避免注入 --shift。
    if (patch.knots != null) stSetValue('stImgKnots', patch.knots);
    if (patch.seed != null) stSetValue('stImgSeed', patch.seed);
    if (patch.extra_args != null) stSetValue('stImgExtra', patch.extra_args);
    stSyncImage();
  }
  toast('已一键修复参数冲突');
  schedulePreview(true);
}

function renderConflictsAndVram(plan) {
  lastPreviewPlan = plan;
  renderTimeline(plan);
  // 所见即所得：预览拿到后端权威分段后用其重绘画布视频片段时间轴（智能模式段数来自预测）。
  if (document.getElementById('stTimeline') && typeof stRenderStoryboard === 'function') stRenderStoryboard();
  const out = document.getElementById('pCliOut');
  if (out && plan.cmd_display) out.textContent = plan.cmd_display;

  // Render VRAM bar identically in Beginner & Pro
  const vp = plan.vram_plan || {};
  const bar = document.getElementById(mode === 'beginner' ? 'bOomBar' : 'pOomBar');
  const txt = document.getElementById(mode === 'beginner' ? 'bOomTxt' : 'pOomTxt');
  const fix = document.getElementById(mode === 'beginner' ? 'bOomFix' : 'pOomFix');
  if (bar && txt) {
    bar.className = 'oom-bar' + (vp.level === 'warn' ? ' warn' : '');
    txt.textContent = vp.summary || '硬件就绪';
    if (fix) fix.classList.toggle('hidden', !(vp.stream_floor_tight || (vp.level === 'warn' && vp.anti_wddm_triggered && task !== 'image')));
  }

  // Render L0-L6 conflicts in BOTH Beginner & Pro boxes
  const conflicts = plan.conflicts || [];
  applyFieldHighlights(conflicts);
  enforceManualFoolproofing();
  const box = document.getElementById(mode === 'beginner' ? 'bConflictBox' : 'pConflictBox');
  const otherBox = document.getElementById(mode === 'beginner' ? 'pConflictBox' : 'bConflictBox');
  if (otherBox) otherBox.classList.add('hidden');
  if (box) {
    if (!conflicts.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
    } else {
      box.classList.remove('hidden');
      box.innerHTML = conflicts.map((c, idx) => {
        const cls = c.severity === 'error' ? 'err' : (c.severity === 'warn' ? 'warn' : 'info');
        const icon = c.severity === 'error' ? '⛔' : (c.severity === 'warn' ? '⚠' : 'ℹ');
        const hasFix = c.fix_label && c.fix_patch && Object.keys(c.fix_patch).length > 0;
        return `<div class="conflict-item ${cls}">
          <div class="conflict-msg">
            <span class="layer-tag mono">${esc(c.layer || 'L3')}</span>
            <span>${icon} ${esc(c.message)}</span>
          </div>
          ${hasFix ? `<button class="btn btn-sm" onclick="applyFixPatch(lastPreviewPlan.conflicts[${idx}].fix_patch)">${esc(c.fix_label)}</button>` : ''}
        </div>`;
      }).join('');
    }
  }
}

async function runLivePreview() {
  if (!appStatus) return;
  const seq = ++previewSeq;
  try {
    const plan = await apiJson('/api/preview-cmd', {
      method: 'POST',
      body: JSON.stringify({ task, mode, params: buildTaskPayload(false, task) })
    });
    if (seq !== previewSeq) return;
    renderConflictsAndVram(plan);
  } catch (err) {
    // Non-fatal fallback
  }
}

/* ================= PRE-FLIGHT CHECK MODAL & SUBMIT ================= */
let preflightPlan = null;

