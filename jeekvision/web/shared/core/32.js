async function stCopyCli(event) {
  event?.stopPropagation?.();
  const pre = document.getElementById('gwCli');
  const text = pre?.textContent || '';
  const btn = document.getElementById('gwCliCopy');
  const label = btn?.querySelector('span');
  try {
    await navigator.clipboard.writeText(text);
    if (label) { const old = label.textContent; label.textContent = '已复制'; setTimeout(() => label.textContent = old, 1400); }
  } catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta);
    ta.select(); try { document.execCommand('copy'); if (label) label.textContent = '已复制'; } catch {}
    ta.remove();
  }
}

/* Fill the task-info panel from the authoritative preview plan. Every value shown
   here is what tela will actually run (resolved sampler/steps, real VRAM budget,
   resolved model/precision/size, device name) — not a HUD best-guess. */
function stApplyEffectiveToInfo(plan) {
  const eff = (plan && plan.effective) || {};
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el && val != null && String(val).trim()) el.textContent = val;
  };
  // 采样器：能解析出具体名字就显示，否则显示「自动」（不写「引擎默认」）。
  const samplerRaw = String(eff.sampler_resolved_raw || '').trim();
  const concrete = samplerRaw && samplerRaw !== 'auto' && samplerRaw !== '引擎默认' ? samplerRaw : '';
  set('gwSampler', concrete || '自动');
  if (eff.steps_resolved_raw) set('gwSteps', String(eff.steps_resolved_raw).split(/\s/)[0] + ' 步');
  else if (eff.steps_resolved) set('gwSteps', eff.steps_resolved);
  // 最终分辨率：显示成品宽×高（如 544×928），绝不写「X MP」。
  // run_meta.out_size 已到时以真实成品尺寸为准，preview 的默认档位（如 0.98MP）不得覆盖它。
  if (eff.size && !window.__jvGwOutSize) set('gwMp', String(eff.size).replace(/x/i, '×'));
  // Segmentation: window frames / overlap, or "整段直出".
  // run_meta 已给出真实段数时（含引擎内部自动切窗），preview 的整段/分窗预测不得覆盖它。
  const _authSegs = Number(window.__jvGwRunMeta?.segments || 0);
  if (eff.use_window && _authSegs < 2) {
    set('gwRes', `${eff.window_frames || '—'}/${eff.window_overlap || '—'}f`);
  } else if (eff.use_window === false && _authSegs < 2) {
    set('gwRes', '整段直出');
  }
  // Keep the resolved values on window for the done-view and later HUD ticks.
  window.__jvGwEffective = eff;
}

async function stLoadGwCli() {
  const pre = document.getElementById('gwCli');
  if (!pre || typeof apiJson !== 'function') return;
  const gwTask = window.__jvGwTask;
  try {
    const isSwap = gwTask?.kind === 'swap';
    const isLatent = gwTask?.kind === 'latent_decode';
    const params = isSwap
      ? { ...(gwTask?.payload || {}), clip_duration: Number(gwTask?.payload?.clip_duration || 0) }
      : (gwTask?.payload || buildTaskPayload(false));
    const plan = await apiJson('/api/preview-cmd', {
      method: 'POST',
      body: JSON.stringify({ task: isLatent ? 'latent_decode' : (isSwap ? 'swap' : (gwTask?.kind === 'image' ? 'image' : 'video')), mode: 'pro', params })
    });
    pre.textContent = plan.cmd_display || '（无参数）';
    window.__jvGwPlan = plan;
    // Authoritative values from the resolved plan (sampler/steps/device/vram/size…).
    if (!isLatent) stApplyEffectiveToInfo(plan);
    // preview 已给出预测段数：立即按该段数重画生成窗进度条（run_meta 到达后会再校准）。
    if (typeof stRenderGwTimeline === 'function') stRenderGwTimeline();
    // 自动采样在 CLI 里会落到具体采样器；从真实命令里取出来展示，不写「自动采样」。
    const sm = /--sampler\s+([^\s"]+)/.exec(pre.textContent || '');
    const realSampler = sm ? sm[1] : '';
    if (realSampler) {
      window.__jvGwRealSampler = realSampler;
      const rs = document.getElementById('gwSampler');
      if (rs) rs.textContent = realSampler;
    }
  } catch (err) {
    pre.textContent = 'CLI 参数加载失败：' + (err?.message || err);
  }
}

let gwPollTimer = null, gwSse = null, gwStartedAt = 0;

function gwFmtElapsed(sec) {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = n % 60;
  return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
}

async function stGwStart() {
  const btn = document.getElementById('gwStartBtn');
  const cancel = document.getElementById('gwCancelBtn');
  const log = document.getElementById('gwLog');
  const status = document.getElementById('gwStatus');
  const stage = document.getElementById('gwStage');
  const isLatentDecode = window.__jvGwTask?.kind === 'latent_decode';
  try {
    // Check whether the main window already submitted a running task.
    let st = await apiJson('/api/task');
    if (!st.running) {
      // No active task: submit from the handed-over payload (if any).
      const gwTask = window.__jvGwTask;
      if (!gwTask?.payload) return toast('未找到解码参数，请重新打开 Latent 文件解码面板');
      const endpoint = isLatentDecode
        ? '/api/latents/decode'
        : (gwTask.kind === 'image' ? '/api/generate/image' : '/api/generate/video');
      const gwBody = isLatentDecode
        ? { source_page: 'latent_decode', ...(gwTask.payload || {}) }
        : gwTask.payload;
      await apiJson(endpoint, {
        method: 'POST', body: JSON.stringify(gwBody)
      });
      st = await apiJson('/api/task');
    }
    if (btn) { btn.disabled = true; btn.textContent = isLatentDecode ? '解码中…' : '生成中…'; }
    if (cancel) cancel.style.display = '';
    if (status) status.textContent = '运行中';
    if (stage) stage.textContent = '准备中';
    stSetGwBar(null); // unknown progress: scrolling rainbow until the engine reports a count
    window.__jvGwRunMeta = null; // 清掉上一任务的权威元数据，避免沿用旧成品名/分辨率
    window.__jvGwOutName = '';   // 清掉上一任务的输出名，等待后端 run_meta 推本次成品名
    window.__jvGwOutSize = '';   // 清掉上一任务的最终分辨率，等待后端 run_meta 推本次成品尺寸
    const gwFileEl = document.getElementById('gwFile'); if (gwFileEl) gwFileEl.textContent = '—';
    const gwPct0 = document.getElementById('gwPct'); if (gwPct0) gwPct0.textContent = '0%';
    document.getElementById('gwInfoRunning')?.classList.remove('hidden');
    document.getElementById('gwInfoEmbed')?.classList.remove('hidden');
    document.getElementById('gwInfoDone')?.classList.add('hidden');
    // 复位预览窗：分段进度条重新显示，成品媒体让位给实时预览。
    document.getElementById('gwTimeline')?.classList.remove('hidden');
    document.getElementById('gwResult')?.classList.add('hidden');
    document.getElementById('gwPlaceholder')?.classList.remove('hidden');
    const titleEl = document.getElementById('gwInfoTitle'); if (titleEl) titleEl.textContent = '任务信息';
    const modeTag = document.getElementById('gwInfoMode'); if (modeTag) modeTag.textContent = '生成中';
    if (log) log.textContent = (log.textContent || '').replace(/等待任务/, '任务已启动');
    gwStartedAt = Date.now();
    const eta0 = document.getElementById('gwEta'); if (eta0) eta0.textContent = '00:00:00';
    const pt0 = document.getElementById('gwPhaseTime'); if (pt0) pt0.textContent = '加载模型 00:00:00';
    stGwWatch();
  } catch (err) {
    toast('启动失败：' + (err?.message || err));
    if (btn) { btn.disabled = false; btn.textContent = isLatentDecode ? '▶ 开始解码' : '▶ 开始生成'; }
  }
}

function stGwCancel() {
  apiJson('/api/task/cancel', { method: 'POST' }).catch(() => {});
  toast('正在停止任务…');
}

/* Show the finished clip inside the preview area; HUD is hidden once output exists. */
function stGwShowResult(lastResult) {
  const box = document.getElementById('gwResult');
  if (!box) return;
  const latentOnly = lastResult?.kind === 'latent';
  const kind = window.__jvGwTask?.kind === 'image' ? 'image' : 'video';
  const wanted = window.__jvTaskResultName || '';
  const item = latentOnly
    ? { kind: 'latent', name: lastResult.name, url: '' }
    : (galleryItems.find(x => x.name === wanted)
      || galleryItems.find(x => x.kind === kind)
      || galleryItems[0]);
  if (!item) return;
  const isImg = item.kind === 'image' || /\.(png|jpe?g|webp)$/i.test(item.name);
  // 预览窗只显示成品媒体，不叠加任何文字；点击成品即可在新窗口打开原图/原片。
  box.innerHTML = latentOnly
    ? `<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:28px;text-align:center;color:var(--ink-2);">`
      + `<div style="font-size:20px;font-weight:700;color:var(--purple);">${I18n.language === 'en' ? 'Latent Saved' : '💾 Latent 已保存'}</div>`
      + `<div class="mono" style="font-size:12px;word-break:break-all;">${esc(item.name)}</div>`
      + `<div class="sub" style="font-size:11.5px;line-height:1.55;">${I18n.language === 'en' ? 'No video was decoded for this run. Open the "Latent File Decode" panel in the main window to decode it anytime.' : '本次未解码视频。可回到主界面打开「Latent 文件解码」面板，随时解码出片。'}</div></div>`
    : (isImg
      ? `<img src="${esc(item.url)}" alt="成品" onclick="window.open('${esc(item.url)}','_blank')" style="cursor:zoom-in;" title="点击打开原图" />`
      : `<video src="${esc(item.url)}" controls autoplay playsinline loop muted></video>`);
  if (!isImg && !latentOnly) stPlayVideoUnmuted(box.querySelector('video'));
  box.classList.remove('hidden');
  document.getElementById('gwPlaceholder')?.classList.add('hidden');
  jvSwPvEl('gwPicBox')?.classList.add('hidden');
  // 完成后：分段进度条、任务信息卡收起，预览窗只显示成品媒体。右栏显示媒体信息。
  document.getElementById('gwTimeline')?.classList.add('hidden');
  document.getElementById('gwInfoEmbed')?.classList.add('hidden');
  document.getElementById('gwInfoDone')?.classList.remove('hidden');
  const set = (id, val) => { const el = document.getElementById(id); if (el && val != null) el.textContent = val; };
  set('gwDoneName', item.name);
  const stage = document.getElementById('gwStage'); if (stage) stage.textContent = latentOnly ? (I18n.language === 'en' ? 'Latent Saved' : 'Latent 已保存') : '成品已就绪';
  const plan = window.__jvGwPlan || {};
  const eff = plan.effective || {};
  // 模型：底座文件名（去扩展名），保持不变。
  const ckpt = eff.checkpoint ? String(eff.checkpoint).split(/[\\/]/).pop().replace(/\.safetensors$/i, '') : '';
  set('gwDoneCkpt', ckpt || '—');
  // 采样器位置改为 LORA：显示本次实际使用的加速 LoRA（auto/none 也如实写）。
  const loraRaw = eff.lora || 'none';
  const loraName = String(loraRaw) === 'none' ? '无' : (String(loraRaw).split(/[\\/]/).pop().replace(/\.safetensors$/i, '') || '无');
  set('gwDoneLora', loraName);
  // 步数只写数字，不带「（实测）」等后缀；优先取引擎实测 step 分母，其次 preview 解析值。
  const stepTxt = document.getElementById('gwSteps')?.textContent || '';
  const num = /(\d+)/.exec(stepTxt);
  const stepsNum = Number((eff.steps_resolved_raw || (num ? num[1] : 0))) || 0;
  set('gwDoneSteps', stepsNum ? String(stepsNum) : '—');
  set('gwDoneSize', eff.size || '—');
  set('gwDoneEta', document.getElementById('gwEta')?.textContent || '—');
  window.__jvGwResult = item;
}

function stGwWatch() {
  if (gwPollTimer) clearInterval(gwPollTimer);
  if (gwSse) { gwSse.close(); gwSse = null; }
  gwHudText = ''; gwHudStatusText = ''; gwPlainLog = ''; gwProgressText = '';
  gwSimReset();
  try {
    gwSse = new EventSource('/api/logs/stream');
    gwSse.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.clear_hud) { renderTelaHud([]); renderTelaHudStatus(''); }
        if (msg.type === 'serve_preview' && msg.png) paintServePng(msg.png);
        if (msg.hud_lines) renderTelaHud(msg.hud_lines);
        if (Object.prototype.hasOwnProperty.call(msg, 'hud_status')) renderTelaHudStatus(msg.hud_status);
        if (msg.run_meta) stApplyRunMeta(msg.run_meta);
        if (msg.line) {
          const log = document.getElementById('gwLog');
          if (log) {
            log.textContent += msg.line + '\n';
            gwLogAutoScroll(log);   // 用户未在翻看旧日志时自动滚屏
          }
          // 普通行（尤其 [Tela] step N/M）同步进进度解析源。
          const clean = String(msg.line).replace(/^\[\d\d:\d\d:\d\d\]\s*/, '');
          gwPlainLog = (gwPlainLog + '\n' + clean).slice(-12000);
          stApplyHudProgress();
        }
      } catch {}
    };
  } catch {}

  const framesTotal = (() => {
    const t = window.__jvGwTask;
    const s = Number(t?.seconds ?? t?.payload?.seconds ?? 5);
    try { return secToFrames(s); } catch { return Math.round(s * 24); }
  })();
  gwPollTimer = setInterval(async () => {
    try {
      const st = await apiJson('/api/task');
      const status = document.getElementById('gwStatus');
      const stage = document.getElementById('gwStage');
      const log = document.getElementById('gwLog');
      const eta = document.getElementById('gwEta');
      // 独立墙钟计时：总用时 + 当前阶段用时，均为 HH:MM:SS。
      if (eta) {
        const localSec = gwStartedAt ? (Date.now() - gwStartedAt) / 1000 : 0;
        eta.textContent = st.elapsed_text || gwFmtElapsed(localSec);
      }
      const phaseTimeEl = document.getElementById('gwPhaseTime');
      if (phaseTimeEl) {
        phaseTimeEl.textContent = st.phase_label
          ? `${st.phase_label} ${st.phase_elapsed_text || '00:00:00'}`
          : '—';
      }
      // 完成判定必须优先于进度解析：后端一旦结束就收敛终态并停止轮询，
      // 绝不再让 progress_text / HUD 残留行把界面写回「运行中 / 97% / 等待生成」。
      // 且整个完成收敛不依赖进度解析是否抛异常。
      if (!st.running) {
        clearInterval(gwPollTimer); gwPollTimer = null;
        if (gwSse) { gwSse.close(); gwSse = null; }
        const btn = document.getElementById('gwStartBtn');
        const cancel = document.getElementById('gwCancelBtn');
        if (btn) {
          btn.disabled = false;
          btn.textContent = window.__jvGwTask?.kind === 'latent_decode' ? '▶ 再次解码' : '▶ 再次生成';
        }
        if (cancel) cancel.style.display = 'none';
        const pct = document.getElementById('gwPct');
        if (st.last_error) {
          gwSimReset();
          if (status) status.textContent = '失败';
          if (stage) stage.textContent = '已中止';
          const phase = document.getElementById('gwPhase'); if (phase) phase.textContent = '已中止';
          if (log) { log.textContent += '\n❌ ' + st.last_error + '\n'; log.scrollTop = log.scrollHeight; }
        } else {
          if (status) status.textContent = '已完成';
          gwSimOnDone();   // 真正完成才把进度条推到 100%
          if (pct) pct.textContent = '100%';
          stUpdateGwShotProgress(1, 1, true);   // 任务真正结束（解码+封装完成）才标记生成完毕
          if (log) { log.textContent += '\n✅ 任务完成。\n'; log.scrollTop = log.scrollHeight; }
          if (st.last_result?.name) window.__jvTaskResultName = st.last_result.name;
          try { await stRefreshGalleryAndAssets(); stBroadcastGalleryUpdate(); } catch {}
          stGwShowResult(st.last_result);
        }
        return;
      }
      // 运行中才更新进度；单独 try/catch，解析异常不影响下一轮完成判定。
      try {
        if (st.progress_text) { gwProgressText = String(st.progress_text); stApplyHudProgress(); }
        if (st.run_meta) stApplyRunMeta(st.run_meta);
        // Backend progress_text carries raw HUD block characters (▓░█…) — never mirror it
        // into the stage line. The rainbow bar below carries progress instead.
        if (status && status.textContent === '就绪') status.textContent = '运行中';
      } catch {}
    } catch {}
  }, 800);
}

/* ---------- Hover tooltips: plain-language hints for every control ---------- */
const ST_TIPS = {
  'btnLang': 'tip.btnLang',
  // model card
  'stCkpt': 'tip.stCkpt',
  'stTextEnc': 'tip.stTextEnc',
  'stDitQuant': 'tip.stDitQuant',
  'stVaeDec': 'tip.stVaeDec',
  // sampling
  'stSampler': 'tip.stSampler',
  'stSteps': 'tip.stSteps',
  'stShift': 'tip.stShift',
  'stCfg': 'tip.stCfg',
  'stSeed': 'tip.stSeed',
  'stStepCache': 'tip.stStepCache',
  'stSigmaCustom': 'tip.stSigmaCustom',
  'stPreviewOn': 'tip.stPreviewOn',
  'stPreviewScale': 'tip.stPreviewScale',
  'stSpark': 'tip.stSpark',
  'stTau': 'tip.stTau',
  'stWarm': 'tip.stWarm',
  'stMinRows': 'tip.stMinRows',
  'stRefCache': 'tip.stRefCache',
  // canvas
  'stAspect': 'tip.stAspect',
  'stMp': 'tip.stMp',
  'stWidth': 'tip.stWidth',
  'stHeight': 'tip.stHeight',
  'stSeconds': 'tip.stSeconds',
  'stWinMode': 'tip.stWinMode',
  'stWinBlend': 'tip.stWinBlend',
  'stWinRope': 'tip.stWinRope',
  'stShotOv': 'tip.stShotOv',
  'stWinF': 'tip.stWinF',
  'stWinO': 'tip.stWinO',
  'stCrf': 'tip.stCrf',
  'stTol': 'tip.stTol',
  'stFirstFrameRatio': 'tip.stFirstFrameRatio',
  // storyboard / lora / media / prompt
  'stTimeline': 'tip.stTimeline',
  'stLoraRows': 'tip.stLoraRows',
  'stMediaStrip': 'tip.stMediaStrip',
  'stRefModes': 'tip.stRefModes',
  'stImgSlots': 'tip.stImgSlots',
  'stVidSlots': 'tip.stVidSlots',
  'stAudSlots': 'tip.stAudSlots',
  'stFlOptions': 'tip.stFlOptions',
  'stPrompt': 'tip.stPrompt',
  'gwCliBar': 'tip.gwCliBar',
  'gwStartBtn': 'tip.gwStartBtn',
};

// Per-option explanations. When hovering a <select>, the tooltip lists every
// option together with its plain-language meaning, so English-only values stay
// understandable. Model/model-derived lists are described generically instead.
const ST_OPTION_TIPS = {
  'stSampler': {
    'auto': 'opt.stSampler.auto', 'euler': 'opt.stSampler.euler',
    'lcm': 'opt.stSampler.lcm', 'piflow': 'opt.stSampler.piflow',
    'res_multistep': 'opt.stSampler.res_multistep', 'res_2s': 'opt.stSampler.res_2s',
    'er_sde': 'opt.stSampler.er_sde', 'euler_ancestral': 'opt.stSampler.euler_ancestral',
    'dpmpp_2m': 'opt.stSampler.dpmpp_2m', 'dpmpp_2m_sde': 'opt.stSampler.dpmpp_2m_sde',
    'dpmpp_3m_sde': 'opt.stSampler.dpmpp_3m_sde'
  },
  'stStepCache': {
    'off': 'opt.stStepCache.off', 'tea': 'opt.stStepCache.tea',
    'taylor': 'opt.stStepCache.taylor', 'reuse': 'opt.stStepCache.reuse',
    'reuse+tea': 'opt.stStepCache.reuse+tea',
    'reuse+taylor': 'opt.stStepCache.reuse+taylor', 'liteca': 'opt.stStepCache.liteca'
  },
  'stSpark': {
    'auto': 'opt.stSpark.auto', 'on': 'opt.stSpark.on',
    'off': 'opt.stSpark.off'
  },
  'stRefCache': {
    'off': 'opt.stRefCache.off', 'auto': 'opt.stRefCache.auto', 'dna': 'opt.stRefCache.dna'
  },
  'stDitQuant': {
    'auto': 'opt.stDitQuant.auto', 'int8': 'opt.stDitQuant.int8',
    'nvfp4': 'opt.stDitQuant.nvfp4', 'int4': 'opt.stDitQuant.int4'
  },
  'stVaeDec': {
    'auto': 'opt.stVaeDec.auto', 'int8': 'opt.stVaeDec.int8',
    'fp16': 'opt.stVaeDec.fp16', 'fp32': 'opt.stVaeDec.fp32'
  },
  'stAspect': {
    '16:9': 'opt.stAspect.16:9', '9:16': 'opt.stAspect.9:16',
    '4:3': 'opt.stAspect.4:3', '3:4': 'opt.stAspect.3:4', '1:1': 'opt.stAspect.1:1'
  },
  'stMp': {
    '0.4': 'opt.stMp.0.4', '0.5': 'opt.stMp.0.5',
    '0.7': 'opt.stMp.0.7', '0.98': 'opt.stMp.0.98',
    '1.5': 'opt.stMp.1.5', '2.0': 'opt.stMp.2.0',
    'custom': 'opt.stMp.custom'
  },
  'stImgMp': {
    '4mp': 'opt.stImgMp.4mp', '8mp': 'opt.stImgMp.8mp', '16mp': 'opt.stImgMp.16mp'
  },
  'stWinMode': {
    'auto': 'opt.stWinMode.auto',
    'off': 'opt.stWinMode.off',
    'manual': 'opt.stWinMode.manual'
  },
  'stWinBlend': {
    'auto': 'opt.stWinBlend.auto', 'average': 'opt.stWinBlend.average',
    'pin': 'opt.stWinBlend.pin', 'warmup': 'opt.stWinBlend.warmup'
  },
  'stWinRope': {
    'local': 'opt.stWinRope.local', 'global': 'opt.stWinRope.global'
  },
  'stCrf': {
    '12': 'opt.stCrf.12', '14': 'opt.stCrf.14', '16': 'opt.stCrf.16',
    '18': 'opt.stCrf.18', '20': 'opt.stCrf.20', '23': 'opt.stCrf.23'
  },
  'stTol': {
    'yuv420p': 'opt.stTol.yuv420p', 'yuv444p': 'opt.stTol.yuv444p'
  },
  'stExtendDirection': {
    'after': 'opt.stExtendDirection.after', 'before': 'opt.stExtendDirection.before'
  },
  'stExtendFrames': {
    '22': 'opt.stExtendFrames.22', '39': 'opt.stExtendFrames.39',
    '56': 'opt.stExtendFrames.56'
  }
};

// Model-file selects (checkpoint / text encoder / LoRA / VAE / DWD / RefMod / AI model):
// their options are only file names, so the hover tip explains the control's purpose only.
const ST_MODEL_TIPS = {
  ckpt: 'tip.model.ckpt', textenc: 'tip.model.textenc', lora: 'tip.model.lora',
  dwd: 'tip.model.dwd', imgvae: 'tip.model.imgvae', refmod: 'tip.model.refmod',
  aimodel: 'tip.model.aimodel'
};
function stIsModelSelect(el) {
  if (!el || el.tagName !== 'SELECT') return false;
  if (el.hasAttribute('data-st-lora-row') || el.hasAttribute('data-model-select')) return true;
  const id = el.id || '';
  if (/(?:VaeDec|VaeEnc|LoraMode|DitQuant|AttnQuant)/.test(id)) return false;
  return /(?:Ckpt|TextEnc|Lora|Dwd|ImgVae|Refmod|AiModel)\d*$/.test(id);
}
function stModelSelectTip(el) {
  const T = s => (window.I18n?.t) ? window.I18n.t(s) : s;
  const id = (el.id || '').toLowerCase();
  if (el.hasAttribute('data-st-lora-row')) return T(ST_MODEL_TIPS.lora);
  for (const k of Object.keys(ST_MODEL_TIPS)) if (id.includes(k)) return T(ST_MODEL_TIPS[k]);
  return T('tip.model.fallback');
}

// Build the hover text for a <select>: intro line + every option with meaning.
function stSelectTip(el) {
  // Plato 校准模型走「自动」选择，不需要选项说明 tooltip。
  if (/^st(?:Img)?PlatoKey$/.test(el.id || '')) return '';
  const intro = el.getAttribute('data-tip') || '';
  if (stIsModelSelect(el)) return stModelSelectTip(el);
  const T = s => (window.I18n?.t) ? window.I18n.t(s) : s;
  const map = ST_OPTION_TIPS[el.id] || {};
  const fixed = Object.keys(map).length > 0;
  const lines = [];
  for (const opt of el.options || []) {
    const val = opt.value;
    const label = (opt.textContent || val).trim();
    const desc = map[val];
    if (fixed) {
      lines.push('• ' + label + (desc ? T('ui.colon') + T(desc) : ''));
    } else {
      // Dynamic lists (models / presets / providers): show the actual names.
      if (val === '' || /选择|请选择|全部|^choose|^select|^all/i.test(label)) continue;
      lines.push('• ' + label);
    }
  }
  // Keep dynamic model lists short so the tooltip does not cover the screen.
  if (!fixed && lines.length > 10) {
    const n = lines.length;
    lines.length = 10;
    lines.push('… ' + T('ui.moreOptions', { n: n - 10 }));
  }
  if (!lines.length) return intro || T('ui.selectFallback');
  const head = T('ui.optionListIntro');
  return (intro ? intro + '\n' + head + '\n' : head + '\n') + lines.join('\n');
}

function stApplyTips() {
  const T = s => (window.I18n?.t) ? window.I18n.t(s) : s;
  Object.entries(ST_TIPS).forEach(([id, tip]) => {
    const el = document.getElementById(id);
    if (el && !el.getAttribute('data-tip')) {
      el.setAttribute('data-tip', T(tip)); el.setAttribute('data-tip-dyn', '1');
    }
  });
  // Mark every select so the tooltip engine expands all options on hover.
  document.querySelectorAll('select.st-select').forEach(s => {
    if (!s.hasAttribute('data-tip-options')) s.setAttribute('data-tip-options', '1');
  });
  const navTips = {
    newbie: 'tip.nav.newbie', video: 'tip.nav.video', image: 'tip.nav.image', special: 'tip.nav.special',
    assets: 'tip.nav.assets', env: 'tip.nav.env', models: 'tip.nav.models', settings: 'tip.nav.settings'
  };
  document.querySelectorAll('#stNav .st-nav-btn').forEach(b => {
    if (b.dataset.tip) return;
    const page = b.dataset.page;
    const onclick = b.getAttribute('onclick') || '';
    const key = page || (onclick.includes('EnvWizard') ? 'env'
      : onclick.includes('modelsModal') ? 'models'
      : onclick.includes('settingsModal') ? 'settings' : '');
    if (navTips[key]) { b.dataset.tip = T(navTips[key]); b.dataset.tipDyn = '1'; }
  });
  document.querySelectorAll('.st-card-hd').forEach(hd => {
    const titleEl = hd.querySelector('span');
    const title = (titleEl?.textContent || '').trim() || '';
    const srcTitle = (titleEl && window.I18n?.sourceText) ? I18n.sourceText(titleEl).trim() : title;
    const map = {
      '模型设置': 'tip.card.模型设置', '采样设置': 'tip.card.采样设置',
      '画布设置': 'tip.card.画布设置', '视频片段': 'tip.card.视频片段',
      'LoRA 配置': 'tip.card.LoRA 配置', '媒体库': 'tip.card.媒体库',
      '提示词输入区': 'tip.card.提示词输入区', '实时预览': 'tip.card.实时预览',
      '任务信息': 'tip.card.任务信息', '运行日志': 'tip.card.运行日志'
    };
    if (map[srcTitle] && !hd.hasAttribute('data-tip')) {
      hd.setAttribute('data-tip', T(map[srcTitle])); hd.setAttribute('data-tip-dyn', '1');
    } else if (title && !hd.hasAttribute('data-tip')) {
      const hintEl = hd.querySelector('.st-hint');
      const hint = (hintEl?.textContent || '').trim() || '';
      hd.setAttribute('data-tip', hint ? title + T('ui.colon') + hint : title);
      hd.setAttribute('data-tip-dyn', '1');
    }
  });
  // Every visible control gets one hover hint, using the same tooltip channel.
  const common = {
    '关闭': 'tip.common.关闭', '取消': 'tip.common.取消', '确定': 'tip.common.确定', '保存': 'tip.common.保存',
    '删除': 'tip.common.删除', '移除': 'tip.common.移除', '添加': 'tip.common.添加', '下载': 'tip.common.下载',
    '浏览': 'tip.common.浏览', '选择文件': 'tip.common.选择文件', '打开目录': 'tip.common.打开目录',
    '复制': 'tip.common.复制', '刷新': 'tip.common.刷新', '停止': 'tip.common.停止',
    '开始生成': 'tip.common.开始生成', '重试': 'tip.common.重试'
  };
  document.querySelectorAll('button, input, select, textarea').forEach(el => {
    // 新手模式：选项文案本身已说明用途，不再自动套同文案 tooltip 遮挡界面；
    // 仅保留显式写了额外解释的 data-tip（CFG / 步数 / 有声无声 / 智能分段等）。
    if (el.closest?.('#stPageNewbie')) {
      if (el.hasAttribute('data-tip-dyn')) { el.removeAttribute('data-tip'); el.removeAttribute('data-tip-dyn'); }
      return;
    }
    // Model selects: explain the control only, never transcribe the file-name options.
    if (stIsModelSelect(el)) {
      el.setAttribute('data-tip', stModelSelectTip(el)); el.setAttribute('data-tip-dyn', '1'); return;
    }
    if (el.hasAttribute('data-tip') || el.hasAttribute('title')) return;
    const lblEl = el.closest('.st-field')?.querySelector('.lbl');
    // 真实说明常写在同 field 的 .lbl 上；控件自身没写时直接继承，
    // 避免落成「XX：点击或输入以调整该项」这种没信息量的兜底文案。
    const lblTip = lblEl?.getAttribute('data-tip');
    if (lblTip) {
      el.setAttribute('data-tip', lblTip); el.setAttribute('data-tip-dyn', '1');
      return;
    }
    const src = (a) => (window.I18n?.sourceAttr) ? I18n.sourceAttr(el, a) : el.getAttribute(a);
    const srcTxt = (node) => (node && window.I18n?.sourceText) ? I18n.sourceText(node) : (node?.textContent || '');
    const cleanSrc = (src('aria-label') || srcTxt(el) || srcTxt(lblEl) || src('placeholder') || '').trim().replace(/\s+/g, ' ');
    const clean = (el.getAttribute('aria-label') || el.textContent || lblEl?.textContent || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ');
    const mapped = common[cleanSrc];
    // 兜底提示直接用控件自身的标签文字（按钮如「清空」「停止任务」本身就说明用途），
    // 绝不拼「点击或输入以调整该项」这类无信息量后缀；无标签控件用通用说明。
    const raw = mapped ? T(mapped) : (clean || T('ui.controlGeneric'));
    el.setAttribute('data-tip', window.I18n?.protect ? I18n.protect(raw) : raw);
    el.setAttribute('data-tip-dyn', '1');
  });
}

