function onVideoDwdChange() {
  const dwdVal = document.getElementById('stDwd')?.value || '';
  if (dwdVal && !expertOverride) {
    const dits = appStatus?.models?.available_dit || [];
    const fl2vaInt8 = dits.find(d => d.role === 'fl2va' && d.precision === 'int8');
    if (fl2vaInt8) document.getElementById('stCkpt').value = fl2vaInt8.filename;
    syncVidField('lora', 'none', { skipAlign: true });
    state.video.adv.lora2 = '';
    document.getElementById('stDitQuant').value = 'auto';
    document.getElementById('stSampler').value = 'piflow';
    document.getElementById('stSteps').value = 0;
    document.getElementById('stSigmaCustom').value = '';
    document.getElementById('stShift').value = '';
    document.getElementById('stCfg').value = 1.0;
    document.getElementById('pvNegWrap')?.classList.add('hidden');
    document.getElementById('stStepCache').value = 'off';
    document.getElementById('stSpark').value = 'on';
    document.getElementById('stTau').value = '';
    document.getElementById('stWarm').value = '';
    document.getElementById('stMinRows').value = '';
    document.getElementById('stWinMode').value = 'off';
    document.getElementById('pvWinManualRow').classList.add('hidden');
    activeRecipeId = 'builtin_pih3_dwd';
    state.video.proCustomized = false;
    refreshCompatibilitySelects();
    renderRecipePills();
    syncBeginnerRecipeSelect();
    updateBeginnerSyncBanner();
    drawSig();
    toast('已联动切换至 pi-H3 4步 DWD (FL2VA INT8 + piflow 4步 + 单次直出)');
  } else if (!dwdVal && activeRecipeId === 'builtin_pih3_dwd') {
    activeRecipeId = '';
    if (!expertOverride) {
      document.getElementById('stSampler').value = 'auto';
      document.getElementById('stSteps').value = 0;
      document.getElementById('stWinMode').value = 'auto';
    }
    renderRecipePills();
    syncBeginnerRecipeSelect();
    updateBeginnerSyncBanner();
  }
  schedulePreview();
}

function markProCustom() {
  if (task === 'video') {
    activeRecipeId = '';
    state.video.proCustomized = true;
    renderRecipePills();
    syncBeginnerRecipeSelect();
    updateBeginnerSyncBanner();
  }
}

function onStepsInput() {
  // 🔴 优先级：自定义 Sigmas > 手动步数。步数框仅保留数值，不再清空用户填的 Sigmas；
  // 真正以谁为准由后端按优先级裁决（有 Sigmas 时步数框数值被忽略但原样保留给用户看）。
  markProCustom();
  schedulePreview();
}

function onKnotsInput() {
  // 🔴 自定义 Sigmas 优先级最高：填了就以它为准，忽略步数框与 DWD，但两者数值都原样保留给用户看，
  // 不再清零步数、也不再弹"不能填"的拦截（加速 LoRA 仍正常生效）。
  const raw = document.getElementById('stSigmaCustom')?.value.trim() || '';
  if (raw) {
    if (!expertOverride) {
      const fam = inferLoraFamilyJs(state.video.lora);
      const hasDwd = !!(document.getElementById('stDwd')?.value);
      if (hasDwd && fam !== 'none' && fam !== 'auto') {
        toast('ℹ 已填自定义 Sigmas：本次忽略 DWD 与步数框，按加速 LoRA + Sigmas 生成');
      } else {
        toast('ℹ 已填自定义 Sigmas：本次以 Sigmas 为准，步数框数值已忽略（保留未改动）');
      }
    }
  }
  drawSig();
  markProCustom();
  enforceManualFoolproofing();
  schedulePreview();
}

function onCfgInput() {
  const el = document.getElementById('stCfg');
  if (!el) return;
  let val = Number(el.value || 1.0);
  if (val > 1.0 && !expertOverride) {
    const fam = inferLoraFamilyJs(state.video.lora);
    const hasDwd = !!(document.getElementById('stDwd')?.value);
    const wm = document.getElementById('stWinMode')?.value || 'auto';
    if (hasDwd || fam === 'pika' || fam === 'pika_8step' || fam === 'lightx2v') {
      el.value = '1.0';
      val = 1.0;
      toast('⛔ 防呆拦截：蒸馏 LoRA / pi-H3 DWD 仅支持 CFG=1.0（拉高会过曝崩坏，开启「自由实验模式」可强制解锁）');
    } else if (wm === 'manual') {
      el.value = '1.0';
      val = 1.0;
      toast('⛔ 防呆拦截：手动分段与 CFG > 1.0 引擎级互斥，请先关闭分段再调高 CFG');
    }
  }
  document.getElementById('pvNegWrap')?.classList.toggle('hidden', val <= 1);
  markProCustom();
  enforceManualFoolproofing();
  schedulePreview();
}

function onSamplerChange() {
  markProCustom();
  enforceManualFoolproofing();
  schedulePreview();
}

function onStepCacheChange() {
  const sc = document.getElementById('stStepCache')?.value || 'off';
  if (sc !== 'off' && !expertOverride) {
    const fam = inferLoraFamilyJs(state.video.lora);
    const hasDwd = !!(document.getElementById('stDwd')?.value);
    if (hasDwd || fam === 'pika' || fam === 'pika_8step' || fam === 'lightx2v') {
      document.getElementById('stStepCache').value = 'off';
      toast('⛔ 防呆拦截：4~8 步蒸馏加速流禁用 TeaCache 跳步，避免残影掉细节');
    }
  }
  markProCustom();
  enforceManualFoolproofing();
  schedulePreview();
}

// Viggle Remake 底座内置 6 步曲线：锁定 LoRA / DWD 区域并展示提示，避免额外叠加加速 LoRA 崩坏。
function stApplyRemakeLock() {
  const on = !!document.getElementById('stRemakeMode')?.value;
  ['stLoraCard', 'stDwdCard'].forEach(id => document.getElementById(id)?.classList.toggle('jv-remake-locked', on));
  document.getElementById('stRemakeLockNote')?.classList.toggle('show', on);
}

// 视频页详细参数开启 Viggle Remake 人物替换：与多分镜、Spectral 互斥，自动收敛。
function stOnRemakeModeChange() {
  const sel = document.getElementById('stRemakeMode');
  const val = sel?.value || '';
  if (val && (state.video.shotsMode || (state.video.shots || []).length > 1)) {
    sel.value = '';
    stApplyRemakeLock();
    return toast('人物替换模式不支持多分镜，请先关闭多分镜');
  }
  if (val) {
    const sp = document.getElementById('stSpectral');
    if (sp && sp.value !== 'off') sp.value = 'off';
  }
  stApplyRemakeLock();
  markProCustom();
  enforceManualFoolproofing();
  if (typeof stOnVramManualChange === 'function') stOnVramManualChange();
  schedulePreview();
}

// *0.5.24 Spectral 独占模式：on / 效率模式(speed) 都与长视频分段互斥（不是只有 speed）。
// 正向：开 Spectral 时若当前已分段，先弹确认，确认后关分段再开启；取消则回滚。
async function stOnSpectralChange() {
  const sel = document.getElementById('stSpectral');
  const mode = sel?.value || 'off';
  if (mode !== 'off' && !expertOverride) {
    const wm = document.getElementById('stWinMode');
    const segActive = !!(wm && wm.value !== 'off');
    if (segActive) {
      const ok = await jvConfirm('Spectral 与视频分段互斥',
        'Spectral 谱追踪提速（开启 / 效率模式）与长视频分段互斥，两者不能同时生效。\n\n继续将关闭长视频分段（改为整段一次直出），再开启 Spectral。确定吗？',
        '关闭分段并开启', '取消');
      if (!ok) { sel.value = 'off'; return; }
      wm.value = 'off';
    }
    const shut = [];
    if (segActive) shut.push('分段');
    const offIfSet = (id, label) => { const e = document.getElementById(id); if (e && ((e.value||'').trim() && e.value !== 'off' && e.value !== 'auto')) { e.value = 'off'; shut.push(label); } };
    offIfSet('stGuidance', 'guidance');
    offIfSet('stSlg', 'slg');
    offIfSet('stControlnet', 'ControlNet');
    if (shut.length) toast('⚡ Spectral 独占：已自动关闭 ' + shut.join('、'));
  }
  markProCustom();
  enforceManualFoolproofing();
  if (typeof stSyncWinCfgVisibility === 'function') stSyncWinCfgVisibility();
  schedulePreview();
}

// 反向：Spectral 已开启时，若用户把分段模式从 off 改回 auto/manual（即将分段），
// 弹确认，确认后关 Spectral 再分段；取消则回滚分段模式为 off。拉时长本身在 mode=off 下不会分段，
// 真正的冲突触发点就是这里主动启用分段。
async function stOnWinModeChange() {
  const wm = document.getElementById('stWinMode');
  const sp = document.getElementById('stSpectral');
  const mode = wm?.value || 'auto';
  if (mode !== 'off' && sp && sp.value !== 'off' && !expertOverride) {
    const ok = await jvConfirm('Spectral 与视频分段互斥',
      'Spectral 谱追踪提速已开启，它与长视频分段互斥，两者不能同时生效。\n\n继续将关闭 Spectral，再启用长视频分段。确定吗？',
      '关闭 Spectral 并分段', '取消');
    if (!ok) wm.value = 'off';
    else { sp.value = 'off'; toast('已关闭 Spectral，启用长视频分段'); }
  }
  stOnSampling();
}

function setFieldHint(id, msg, level = '') {
  const el = document.getElementById(id);
  if (!el) return;
  if (!msg) {
    el.textContent = '';
    el.className = 'field-hint hidden';
  } else {
    el.textContent = msg;
    el.className = 'field-hint' + (level ? ' ' + level : '');
  }
}

function enforceManualFoolproofing() {
  const fam = inferLoraFamilyJs(state.video.lora);
  const hasDwd = !!(document.getElementById('stDwd')?.value);
  const cfgVal = Number(document.getElementById('stCfg')?.value || 1.0);
  const winMode = document.getElementById('stWinMode')?.value || 'auto';
  const knotsRaw = (document.getElementById('stSigmaCustom')?.value || '').trim();

  // 1. pvSampler: disable illegal samplers when !expertOverride
  const sampSel = document.getElementById('stSampler');
  if (sampSel) {
    let sampHint = '';
    for (const opt of sampSel.options) {
      const v = opt.value;
      let dis = false;
      if (!expertOverride && v !== 'auto') {
        if (hasDwd && v !== 'piflow') dis = true;
        else if (!hasDwd && fam === 'pika' && v !== 'lcm') dis = true;
        else if (!hasDwd && (fam === 'lightx2v' || fam === 'pika_8step' || fam === 'none') && v !== 'euler') dis = true;
      }
      opt.disabled = dis;
    }
    if (hasDwd) sampHint = 'DWD 锁定 piflow';
    else if (fam === 'pika') sampHint = 'Pika 6步仅配 lcm';
    else if (fam === 'lightx2v') sampHint = 'LightX2V 仅配 euler';
    else if (fam === 'none') sampHint = '无加速 LoRA 走 euler';
    setFieldHint('pvSamplerHint', !expertOverride ? sampHint : '');
  }

  // 2. pvStepCache: disable TeaCache on <=8-step distilled pipelines when !expertOverride
  const scSel = document.getElementById('stStepCache');
  const isShortDistill = hasDwd || fam === 'pika' || fam === 'pika_8step' || fam === 'lightx2v';
  if (scSel) {
    for (const opt of scSel.options) {
      opt.disabled = !expertOverride && isShortDistill && opt.value !== 'off';
    }
    if (!expertOverride && scSel.selectedOptions[0]?.disabled) scSel.value = 'off';
  }

  // 3. pvWinMode: disable manual windowing when DWD or CFG > 1.0
  const wmSel = document.getElementById('stWinMode');
  if (wmSel) {
    for (const opt of wmSel.options) {
      opt.disabled = !expertOverride && opt.value === 'manual' && (hasDwd || cfgVal > 1.0);
    }
  }

  // 4. pvCfg inline hint
  if (hasDwd) setFieldHint('pvCfgHint', 'DWD 仅支持 CFG=1.0', 'warn');
  else if (fam === 'pika' || fam === 'lightx2v' || fam === 'pika_8step') setFieldHint('pvCfgHint', '蒸馏 LoRA 锁定 1.0', '');
  else if (winMode === 'manual') setFieldHint('pvCfgHint', '分段与 CFG>1 互斥', 'warn');
  else setFieldHint('pvCfgHint', '');

  // 5. pvKnots inline hint —— 🔴 自定义 Sigmas 优先级最高，忽略 DWD 与步数框，加速 LoRA 仍生效。
  if (knotsRaw && hasDwd && fam !== 'none' && fam !== 'auto') {
    setFieldHint('pvKnotsHint', 'ℹ 自定义 Sigmas 生效：本次忽略 DWD 与步数框，按加速 LoRA + Sigmas 生成', '');
  } else if (knotsRaw) {
    setFieldHint('pvKnotsHint', 'ℹ 自定义 Sigmas 优先于「步数」框与 DWD，步数框数值保留但本次忽略', '');
  } else {
    setFieldHint('pvKnotsHint', '');
  }

  // 6. Spark / Warmup high-load hint
  const mpNum = parseFloat(state.video.mp) || 0.98;
  const mpSec = mpNum * (state.video.seconds || 5);
  const spVal = document.getElementById('stSpark')?.value || 'auto';
  const warmVal = Number(document.getElementById('stWarm')?.value || 0);
  if (mpSec >= 6.0 && (spVal === 'off' || warmVal >= 0.1)) {
    setFieldHint('pvSparkHint', `⚠ 当前 ${state.video.mp}MP × ${state.video.seconds}s 属于高负载，关闭 Spark 或 warmup=${warmVal} 会让前几步走 Dense 注意力大幅抬高显存与耗时。`, 'warn');
  } else {
    setFieldHint('pvSparkHint', '');
  }

  // 7. Swap psRefTokens vs psWinMode & codec_gazer foolproofing
  const psWm = document.getElementById('psWinMode')?.value || 'auto';
  const psRt = document.getElementById('psRefTokens');
  const noCodecGazer = appStatus?.env?.doctor?.codec_gazer === false;
  if (psRt) {
    for (const opt of psRt.options) {
      let dis = !expertOverride && psWm === 'manual' && opt.value !== 'full';
      if (!expertOverride && noCodecGazer && opt.value === 'codec') dis = true;
      opt.disabled = dis;
    }
    if (!expertOverride && psRt.selectedOptions[0]?.disabled) psRt.value = 'full';
    if (psWm === 'manual') {
      setFieldHint('psRefTokHint', '手动分段下仅支持 full（引擎互斥）', 'warn');
    } else if (noCodecGazer) {
      setFieldHint('psRefTokHint', 'Windows 版未内置 CodecOPSD 分析器，请用右侧 DnA 参考缓存', '');
    } else if (lastPreviewPlan?.effective?.use_window && task === 'swap' && psRt.value !== 'full') {
      setFieldHint('psRefTokHint', '当前长片已自动分段，执行时自动回退 full', 'warn');
    } else {
      setFieldHint('psRefTokHint', '');
    }
  }
}

function applyFieldHighlights(conflicts) {
  const allIds = [
    'stCkpt','stDitQuant','pvAttnQuant','pvLora','pvLoraMode','stDwd','stVaeDec','stRefCache',
    'stSampler','stSteps','stSigmaCustom','stShift','stCfg','stStepCache','stSpark','stWarm','stWinMode','pvExtra','pVidPrompt','pVidMp',
    'psCkpt','psDitQuant','psAttnQuant','psLora','psRefTokens','psRefCache','psVaeDec','psPins','bSwapPins','psKeyframeUntil','psWinMode','psExtra','pSwapMp',
    'stImgCkpt','stSpectral','stVideoCodec','stLatentMode','stLatentS1','stLatentS2','stSteps','stLatentScale','stLatentLiftW','stLatentLiftH','stRemakeMode',
    'stExtendPath','stPrefixNoiseAug','stGpuLimit','stQkvChunk'
  ];
  allIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.classList.remove('field-err', 'field-warn'); }
  });
  const mapIds = (c) => {
    const id = c.id || '';
    const t = [];
    if (id.includes('nvfp4') || id.includes('w4a4') || id.includes('quant_mismatch')) t.push('stCkpt','stDitQuant','psCkpt','psDitQuant');
    if (id.includes('attn_fp4')) t.push('pvAttnQuant','psAttnQuant');
    if (id.includes('vae_dec')) t.push('stVaeDec','psVaeDec');
    if (id.includes('ref_cache')) t.push('stRefCache','psRefCache');
    if (id.includes('pins')) t.push('psPins','bSwapPins','psKeyframeUntil');
    if (id.includes('remake') || id.includes('image_ckpt') || id.includes('submode') || id.includes('swap_fl2va')) t.push('stCkpt','psCkpt','stRemakeMode');
    if (id.includes('lowbit_lora_fold')) t.push('pvLoraMode');
    if (id.includes('dwd_requires')) t.push('stDwd','stCkpt');
    if (id.includes('dwd_with_lora')) t.push('stDwd','pvLora');
    if (id.includes('dwd_sampling')) t.push('stDwd','stSampler','stSteps','stSigmaCustom');
    if (id.includes('lora_ckpt_role') || id.includes('special_adapter')) t.push('pvLora','psLora');
    if (id.includes('video_lora_on_image')) t.push('stImgCkpt');
    if (id.includes('pika_sampling') || id.includes('lightx2v_sampling') || id.includes('native_too_few')) t.push('stSampler','stSigmaCustom','stSteps');
    if (id.includes('native_wrong_sampler')) t.push('stSampler');
    if (id.includes('invalid_knots')) t.push('stSigmaCustom');
    if (id.includes('cfg')) t.push('stCfg','stWinMode');
    if (id.includes('teacache')) t.push('stStepCache');
    if (id.includes('spectral')) t.push('stSpectral');
    if (id.includes('latent_')) t.push('stLatentMode','stLatentS1','stLatentS2','stSteps','stLatentScale','stLatentLiftW','stLatentLiftH');
    if (id.includes('window_dwd') || id.includes('dwd_ignores_prompt')) t.push('stWinMode','stDwd');
    if (id.includes('window_without_prompt') || id.includes('window_beat_count') || id.includes('single_pass_with_prompt')) t.push('stWinMode','pVidPrompt');
    if (id.includes('window_reftokens') || id.includes('codecopsd')) t.push('psRefTokens','psWinMode');
    if (id.includes('small_vram')) t.push('pVidMp','pSwapMp');
    if (id.includes('dense_attn')) t.push('stSpark','stWarm');
    if (id.includes('forced_single_pass')) t.push('stWinMode','psWinMode');
    if (id.includes('extra_')) t.push('pvExtra','psExtra');
    // 0.6.0 新增控件：续写 / 前缀加噪 / 显存上限
    if (id.startsWith('extend')) t.push('stExtendPath','stExtendDirection','stExtendFrames');
    if (id.startsWith('prefix_noise_aug')) t.push('stPrefixNoiseAug');
    if (id.startsWith('gpu_limit')) t.push('stGpuLimit');
    if (id.includes('spectral')) t.push('stExtendPath','stPrefixNoiseAug');
    return t;
  };
  for (const c of (conflicts || [])) {
    const cls = c.severity === 'error' ? 'field-err' : (c.severity === 'warn' ? 'field-warn' : '');
    if (!cls) continue;
    for (const fid of mapIds(c)) {
      const el = document.getElementById(fid);
      if (!el) continue;
      if (cls === 'field-err') { el.classList.remove('field-warn'); el.classList.add('field-err'); }
      else if (!el.classList.contains('field-err')) el.classList.add('field-warn');
    }
  }
}

function snapWindowInputs(prefix) {
  const fEl = document.getElementById(prefix + 'WinF');
  const oEl = document.getElementById(prefix + 'WinO');
  if (!fEl || !oEl) return;
  const wf = Math.max(4, Math.round(((Number(fEl.value) || 141) - 5) / 17)) * 17 + 5;
  const maxJ = Math.max(1, Math.floor((wf - 5) / 17) - 1);
  const wo = Math.max(1, Math.min(maxJ, Math.round(((Number(oEl.value) || jvDefaultOverlap(wf)) - 5) / 17))) * 17 + 5;
  if (Number(fEl.value) !== wf || Number(oEl.value) !== wo) {
    fEl.value = wf;
    oEl.value = wo;
    toast(`分段已对齐 MiniMax-H3 17k+5 相位网格：${wf} 帧 / 重叠 ${wo} 帧`);
  }
  schedulePreview();
}

function toggleExpertOverride(on) {
  expertOverride = !!on;
  const pill = document.getElementById('pvExpertPill');
  const lbl = document.getElementById('pvExpertLbl');
  const chk = document.getElementById('pvExpertOverride');
  if (chk) chk.checked = expertOverride;
  if (pill) pill.classList.toggle('on', expertOverride);
  if (lbl) lbl.textContent = expertOverride ? '🔓 自由实验模式' : '防呆联动中';
  refreshCompatibilitySelects();
  enforceManualFoolproofing();
  schedulePreview(true);
}

function onVidDurPreset(prefix, val) {
  const isCust = val === 'custom';
  stSetValue('bVidDurPreset', val);
  stSetValue('pVidDurPreset', val);
  document.getElementById('bVidCustomSecWrap')?.classList.toggle('hidden', !isCust);
  document.getElementById('pVidCustomSecRow')?.classList.toggle('hidden', !isCust);
  if (!isCust) {
    syncVidField('seconds', parseFloat(val));
  } else {
    const inEl = document.getElementById(prefix === 'b' ? 'bVidCustomSec' : 'pVidCustomSec');
    const cur = parseFloat(inEl?.value || document.getElementById('stSeconds')?.value) || 2.5;
    syncVidField('seconds', cur);
  }
}

/* ================= STACKED LORAS ================= */
function stackLoraOptions(selected) {
  const loras = appStatus?.models?.available_loras || [];
  return `<option value="">— ${I18n.language === 'en' ? 'choose LoRA' : '选择 LoRA'} —</option>` +
    loras.map(l => `<option value="${esc(l.filename)}" data-i18n-skip title="${esc(l.desc || (window.I18n?.text ? I18n.text(loraPurposeJs(l)) : loraPurposeJs(l)))}" ${l.filename === selected ? 'selected' : ''}>${loraOptionLabelJs(l)}</option>`).join('');
}

function renderStackLora() {
  const box = document.getElementById('pvLoraStack');
  if (!box) return;
  const items = state.video.loraStack || [];
  box.innerHTML = items.map((it, i) => `
    <div style="display:flex;gap:5px;align-items:center;">
      <select data-i18n-skip onchange="stackLoraChange(${i},'file',this.value)" style="flex:1;">${stackLoraOptions(it.file)}</select>
      <input type="number" class="mono" min="0" max="2" step="0.1" value="${it.strength}" data-i18n-skip
             onchange="stackLoraChange(${i},'strength',this.value)" style="width:56px;" title="strength" />
      <button type="button" class="btn btn-sm" onclick="removeStackLora(${i})" title="${I18n.language === 'en' ? 'Remove' : '移除'}">✕</button>
    </div>`).join('');
}

function addStackLora() {
  state.video.loraStack = state.video.loraStack || [];
  if (state.video.loraStack.length >= 6) return toast(I18n.language === 'en' ? 'Max 6 stacked LoRAs' : '最多叠加 6 个 LoRA');
  state.video.loraStack.push({ file: '', strength: 0.8 });
  renderStackLora();
  schedulePreview();
}

function stackLoraChange(index, field, value) {
  const it = state.video.loraStack?.[index];
  if (!it) return;
  it[field] = field === 'strength' ? numOr(value, 0.8) : value;
  schedulePreview();
}

function removeStackLora(index) {
  state.video.loraStack?.splice(index, 1);
  renderStackLora();
  schedulePreview();
}

function syncVidField(field, val, opts = {}) {
  if (field === 'prompt') { state.video.prompt = val; stSetValue('bVidPrompt', val); stSetValue('pVidPrompt', val); }
  if (field === 'aspect') { state.video.aspect = val; stSetValue('bVidAspect', val); stSetValue('pVidAspect', val); }
  if (field === 'mp') { state.video.mp = val; stSetValue('bVidMp', val); stSetValue('pVidMp', val); }
  if (field === 'seconds') {
    const parsed = parseFloat(val);
    if (!Number.isNaN(parsed) && parsed > 0) {
      state.video.seconds = Math.round(Math.max(0.5, Math.min(600, parsed)) * 100) / 100;
      const bIn = document.getElementById('bVidCustomSec');
      const pIn = document.getElementById('pVidCustomSec');
      if (bIn && document.activeElement !== bIn) bIn.value = state.video.seconds;
      if (pIn && document.activeElement !== pIn) pIn.value = state.video.seconds;
      // 新工作台的 stSeconds 是生成前 stSyncSlotsToState() 的权威读数；旧控件必须同步它，
      // 否则在旧时长框改成 10s 后，提交时又被新滑块残留的 5s 覆盖。
      const slider = document.getElementById('stSeconds');
      if (slider && document.activeElement !== slider) slider.value = String(state.video.seconds);
      if (state.video.shots?.[state.video.activeShot || 0]) {
        state.video.shots[state.video.activeShot || 0].seconds = state.video.seconds;
      }
    }
  }
  if (field === 'audio') {
    // tela 0.5.19 不接受 --audio auto（会误当成参考路径解析）；旧配方里的 auto 统一落为 generate。
    state.video.audioMode = val === 'auto' ? 'generate' : val;
    if (['generate', 'forced', 'none'].includes(state.video.audioMode)) stSetValue('bVidAudio', state.video.audioMode);
    stSetValue('pVidAudio', state.video.audioMode);
    document.getElementById('pvAudioFileWrap')?.classList.toggle('hidden', state.video.audioMode !== 'custom_file');
  }
  if (field === 'lora') {
    state.video.lora = val;
    if (stLoras[0]) stLoras[0].file = val;
    const bEl = document.getElementById('bVidLora');
    const pEl = document.getElementById('pvLora');
    if (bEl) bEl.value = val;
    if (pEl) pEl.value = val;
    document.getElementById('bVidLoraStr')?.classList.toggle('hidden', val === 'none');
    if (typeof stRenderLoras === 'function' && document.getElementById('stLoraRows')) stRenderLoras();
    if (!opts.skipAlign) alignSamplingForLora(val, !!opts.silent);
  }
  if (field === 'loraStr') {
    state.video.loraStr = numOr(val, 1.0);
    if (stLoras[0]) stLoras[0].strength = state.video.loraStr;
    stSetValue('bVidLoraStr', val);
    stSetValue('pvLoraStr', val);
    if (typeof stRenderLoras === 'function' && document.getElementById('stLoraRows')) stRenderLoras();
  }

  const sz = getVideoSize(state.video.aspect, state.video.mp);
  const f = secToFrames(state.video.seconds);
  const realSec = (f / 24).toFixed(2);
  const bPill = document.getElementById('bVidSizePill');
  if (bPill) bPill.textContent = `${sz} · ${f}f (${realSec}s)`;
  const bSnap = document.getElementById('bVidCustomSnapLbl');
  if (bSnap) bSnap.textContent = `→ ${f}f (${realSec}s)`;
  const geo = document.getElementById('pvGeoInfo');
  if (geo) geo.textContent = `${sz} · ${state.video.mp}MP · ${f} 帧 (${realSec}s)`;
  const pfLbl = document.getElementById('pVidCustomFramesLbl');
  if (pfLbl) pfLbl.textContent = `目标 ${state.video.seconds}s → 贴合最近 17k+5 网格：${f} 帧 (实际 ${realSec}s)`;
  schedulePreview();
}

function syncImgField(field, val) {
  if (field === 'prompt') { state.image.prompt = val; stSetValue('stImgPrompt', val); }
  else if (field === 'aspect') state.image.aspect = val;
  else if (field === 'mp') { state.image.mp = val; stSetValue('stImgMp', val); }
  else if (field === 'lora') state.image.lora = val;
  else if (field === 'loraStr') state.image.loraStr = numOr(val, 0.8);
  schedulePreview();
}

function stSetValue(id, val) {
  const el = document.getElementById(id);
  if (el && el.value !== String(val)) el.value = String(val);
}

/* New image page writes straight into state.image; no hidden-control hand-off. */
// 图像模式缓存的 option HTML（populateModelSelectors 填充），供叠加行/底座切换复用。
let stImgTeHtml = '';
let stImgTeIdeogramHtml = '';
let stImgLoraHtml = '';

function stImgLoraOptionsHtml() {
  return stImgLoraHtml || '<option value="none">不使用</option>';
}

// 图像底座切换：Ideogram 底座时 TE 下拉切到 8B 组，其余切回 H3 32B 组。
function stRefreshImgTeOptions() {
  const ckpt = (document.getElementById('stImgCkpt')?.value || 'auto').toLowerCase();
  const isIdeogram = ckpt.includes('ideogram');
  const el = document.getElementById('stImgTextEnc');
  if (!el) return;
  const html = isIdeogram ? stImgTeIdeogramHtml : stImgTeHtml;
  const prev = el.value;
  el.innerHTML = html;
  if (prev && [...el.options].some(o => o.value === prev)) el.value = prev;
  else el.value = '';
}

function stRenderImgLoras() {
  const box = document.getElementById('stImgLoraRows');
  if (!box) return;
  const list = state.image.loraStack || (state.image.loraStack = []);
  const html = stImgLoraOptionsHtml();
  box.innerHTML = list.map((l, i) => `
    <div class="st-row" style="gap:6px;margin-bottom:5px;">
      <select class="st-select" data-st-img-lora-row="${i}" onchange="stImgLoraChange(${i},'file',this.value)" style="flex:1;min-width:0;">${html}</select>
      <input class="st-input mono" type="number" step="0.1" min="0" max="2" value="${Number(l.strength) || 0.8}" oninput="stImgLoraChange(${i},'strength',parseFloat(this.value)||0.8)" style="width:62px;" title="LoRA 强度" />
      <button class="st-btn ghost" onclick="stRemoveImgLora(${i})" title="移除">✕</button>
    </div>`).join('');
  box.querySelectorAll('select[data-st-img-lora-row]').forEach(sel => {
    const row = list[Number(sel.dataset.stImgLoraRow)];
    if (row && [...sel.options].some(o => o.value === row.file)) sel.value = row.file;
  });
}

function stAddImgLora() {
  state.image.loraStack = state.image.loraStack || [];
  if (state.image.loraStack.length >= 8) return toast('最多 8 个 LoRA');
  state.image.loraStack.push({ file: 'none', strength: 0.8 });
  stRenderImgLoras();
}

function stRemoveImgLora(i) {
  if (!state.image.loraStack || !state.image.loraStack.length) return;
  state.image.loraStack.splice(i, 1);
  stRenderImgLoras();
}

function stImgLoraChange(i, field, value) {
  const it = state.image.loraStack?.[i];
  if (!it) return;
  it[field] = field === 'strength' ? (Number(value) || 0.8) : value;
}

