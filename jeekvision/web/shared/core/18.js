function stSyncRefSizeLimit(sizeId, uncapId) {
  const inp = document.getElementById(sizeId);
  if (!inp) return;
  inp.max = String(stRefSizeMax(sizeId, uncapId));
  const v = Number(inp.value);
  if (!isFinite(v) || v < 0.2) inp.value = '1.0';
  else if (v > Number(inp.max)) inp.value = Number(inp.max).toFixed(1);
}
/* 数值统一显示一位小数（1 / 1.5 → 1.0 / 1.5）；失焦时格式化，不打断输入。 */
function stFmtRefSize(inp) {
  if (!inp) return;
  const v = Number(inp.value);
  inp.value = (isFinite(v) && v > 0 ? v : 1).toFixed(1);
}
/* 参考图缩放模式：none=按素材原尺寸 / custom=手动 MP / auto=tela 推荐（≤2张 0.92MP，>2张 0.5MP）。
   none/auto 时禁用数值框、突破2MP像素、允许放大，避免与模式冲突。 */
function stRefScaleMode(page) {
  const id = page === 'vid' ? 'stRefScaleMode' : 'stImgRefScaleMode';
  return document.getElementById(id)?.value || 'custom';
}
function stApplyRefScaleUI(page) {
  const ctlId = page === 'vid' ? 'stRefSizeCtl' : 'stImgRefSizeCtl';
  const ctl = document.getElementById(ctlId);
  if (ctl) ctl.classList.toggle('disabled', stRefScaleMode(page) !== 'custom');
}
function stOnRefScaleMode(page) {
  stApplyRefScaleUI(page);
  stRefreshSlotRes(page);
  if (page === 'vid') stOnVramManualChange();
  else stSyncImage();
}
/* 调整参考图尺寸设置时：只重绘格子上的分辨率文字（按当前设置实时算），不触碰缓存文件。
   视频页重绘 stSlots 的 image 格，图像页重绘 state.image.refs 格。 */
function stRefreshSlotRes(page) {
  if (typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(() => {
    if (page === 'vid') { if (typeof stRenderSlots === 'function') stRenderSlots(); }
    else { if (typeof stRenderImgRefs === 'function') stRenderImgRefs(); }
  });
}
function stOnRefUncap(sizeId, uncapId) {
  stSyncRefSizeLimit(sizeId, uncapId);
  stFmtRefSize(document.getElementById(sizeId));
  stOnVramManualChange();
  if (sizeId === 'stImgRefSize') stSyncImage();
  stRefreshSlotRes(sizeId === 'stRefSize' ? 'vid' : 'image');
}
function stOnRefSizeInput(sizeId, uncapId) {
  const inp = document.getElementById(sizeId);
  if (!inp) return;
  const mx = stRefSizeMax(sizeId, uncapId);
  const v = Number(inp.value);
  if (isFinite(v) && v > mx) inp.value = mx.toFixed(1);
  if (sizeId === 'stRefSize') stOnVramManualChange(); else stSyncImage();
  stRefreshSlotRes(sizeId === 'stRefSize' ? 'vid' : 'image');
}
function stRefSizePayload(sizeId, uncapId, modeId) {
  // 缩放模式：none=原图（下发 none）/ auto=tela 推荐（≤2张 0.92mp、>2张 0.5mp）/ custom=数值 MP。
  const mode = document.getElementById(modeId)?.value || 'custom';
  if (mode === 'none') return 'none';
  if (mode === 'auto') return 'auto';
  const inp = document.getElementById(sizeId);
  const v = Number(inp?.value);
  const mx = stRefSizeMax(sizeId, uncapId);
  if (!isFinite(v) || v <= 0) return 'auto';
  const mp = Math.round(Math.max(0.2, Math.min(mx, v)) * 10) / 10;
  return `${mp}mp`;
}
function stOnVramManualChange() {
  const sel = document.getElementById('stVramPolicy');
  if (sel && sel.value === 'custom') return;
  if (sel) sel.value = 'custom';
  const hint = document.getElementById('stVramPolicyHint');
  if (hint) hint.textContent = '自定义：按你手动选择的模型与参数执行，策略显示为「自定义」。';
  stPersistVramSettings();
}
/* 用户手动改动模型 / LoRA / 任一参数时，搭配策略自动切到「自定义」。
   只监听真实用户事件，初始化与能力探测的程序赋值不会误触发。 */
let _stPolicyMarkersBound = false;
function bindPolicyCustomMarkers() {
  if (_stPolicyMarkersBound) return;
  _stPolicyMarkersBound = true;
  const ids = [
    'stCkpt','stTextEnc','stDitQuant','stVaeDec','stSwigluQuant',
    'stSampler','stSteps','stShift','stCfg','stSeed','stSigmaCustom','stStepCache','stPreviewScale',
    'stDials','stControlnet','stControlImage','stControlnetSchedule','stPlatoKey','stSparkReblock',
    'stDwd','stRefCache','stMinRows','stTau','stWarm','stAspect','stMp','stWidth','stHeight','stSeconds','stCrf',
    'stWinMode','stWinBlend','stWinF','stWinO','stShotOv','stImgCkpt','stImgVae','stImgSampler',
    'stRefScaleMode','stImgRefScaleMode','swDitQuant','swAttnQuant','swRefCache','swSpark','swAudio','swCudaGraph',
    'stVideoCodec','stVideoPreset','stSpectral','stSpectralDelta','stSpectralMin',
    'stLatentMode','stLatentModel','stLatentScale','stLatentLiftW','stLatentLiftH','stLatentS1','stLatentS2','stLatentSplitSigma','stLatentDenoise','stLatentRefineSteps',
    'stImgCanvas','stImgMask','stImgDenoise','stImgSnapback','stImgDiffDiff','stRemakeMode',
    'stExtendPath','stExtendDirection','stExtendFrames','stPrefixNoiseAug',
    'stGpuLimit','stQkvChunk','stPreloadCodecs','stStrictFastpath','stSaveRequest'
  ];
  ids.forEach(id => document.getElementById(id)?.addEventListener('change', stOnVramManualChange));
  document.getElementById('stLoraRows')?.addEventListener('change', stOnVramManualChange);
}

async function stPersistVramSettings() {
  const policy = document.getElementById('stVramPolicy')?.value || 'auto';
  await apiJson('/api/settings', {
    method: 'POST',
    body: JSON.stringify({
      vram_policy: policy
    })
  }).catch(() => {});
}

let _settingsSaveTimer = null;
async function persistSettings() {
  const body = {
    gpu_device: Math.max(0, Number(document.getElementById('cfgGpuSel')?.value || 0)),
    auto_check_update: document.getElementById('cfgAutoCheckUpdate')?.checked !== false,
    vram_budget_mode: cfgVramBudgetMode || 'off',
    vram_budget_custom_gb: Number(document.getElementById('cfgVramCustomGb')?.value || 0),
    ram_budget_mode: cfgRamBudgetMode || 'off',
    ram_budget_auto: cfgRamBudgetMode === 'auto',
    ram_budget_custom_gb: Number(document.getElementById('cfgRamCustomGb')?.value || 0),
    spill_dir: (document.getElementById('cfgSpillDir')?.value || '').trim(),
    engine_mode: document.getElementById('cfgEngineMode')?.value === 'serve' ? 'serve' : 'render'
  };
  try {
    const res = await apiJson('/api/settings', { method: 'POST', body: JSON.stringify(body) });
    // 后端返回最新 config，必须同步回内存：否则关闭再打开设置页时
    // fillSettingsModal 读到旧的 appStatus.config，自动开关状态会回弹。
    if (res && res.config) {
      if (!appStatus) appStatus = {};
      appStatus.config = { ...(appStatus.config || {}), ...res.config };
    }
  } catch (err) { console.warn('settings persist:', err); }
}
function scheduleSettingsPersist() {
  clearTimeout(_settingsSaveTimer);
  _settingsSaveTimer = setTimeout(persistSettings, 180);
}
function bindInstantSettings() {
  ['cfgAutoCheckUpdate', 'cfgSpillDir'].forEach(id => {
    const el = document.getElementById(id);
    if (!el || el.dataset.instantBound) return;
    el.dataset.instantBound = '1';
    el.addEventListener('change', scheduleSettingsPersist);
    el.addEventListener('input', scheduleSettingsPersist);
  });
}

/* ================= AUTO UPDATE & TELA COMPATIBILITY ================= */
let updateInfo = null;
let updateChecking = false;

function syncUpdateMetaFromStatus() {
  const u = appStatus?.update;
  if (!u) return;
  if (!updateInfo) {
    updateInfo = {
      ok: null,
      status: 'idle',
      current_version: u.current_version || appStatus.version || (window.JVMeta?.getVersion() ?? '') || '0.2.0',
      latest_version: '',
      update_available: false,
      git_managed: !!u.git_managed,
      supervised: !!u.supervised,
      pending_apply: !!u.pending_apply,
      backups: u.backups || [],
      tela_compat: u.tela_compat || null,
      release_url: u.releases_url || '',
    };
  } else {
    updateInfo.current_version = u.current_version || updateInfo.current_version;
    updateInfo.git_managed = !!u.git_managed;
    updateInfo.supervised = !!u.supervised;
    updateInfo.pending_apply = !!u.pending_apply;
    updateInfo.backups = u.backups || updateInfo.backups || [];
    if (!updateInfo.update_available && u.tela_compat) {
      updateInfo.tela_compat = u.tela_compat;
    }
  }
  renderTopUpdatePill();
  renderTelaRecommendation(updateInfo?.tela_compat || appStatus?.update?.tela_compat || {});
  if (document.getElementById('settingsModal')?.classList.contains('open')) renderUpdateModal();

  if (u.unseen_result && !window._updateResultNotified) {
    window._updateResultNotified = true;
    const r = u.unseen_result;
    if (r.ok) {
      toast(r.action === 'rollback'
        ? `已成功回滚至 吉客视界 v${r.to_version}`
        : `已成功更新至 吉客视界 v${r.to_version}`);
    } else if (r.error) {
      toast(r.error);
    }
    apiJson('/api/update/ack-result', { method: 'POST' }).catch(() => {});
  }
}

function renderTopUpdatePill() {
  const tag = document.getElementById('verTag');
  if (!tag) return;
  const cur = updateInfo?.current_version || appStatus?.version || (window.JVMeta?.getVersion() ?? '') || '0.2.0';
  const avail = !!(updateInfo?.update_available && updateInfo?.latest_version && !updateInfo?.skipped);
  tag.textContent = avail ? `v${cur} → v${updateInfo.latest_version}` : `v${cur}`;
  tag.classList.toggle('has-update', avail);
}

function jvVerTuple(v) {
  const m = String(v || '').replace(/^v/i, '').trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function renderTelaRecommendation(tc) {
  const el = document.getElementById('updTelaBadge');
  const sum = document.getElementById('updTelaSummary');
  if (!el) return;
  tc = tc || {};
  // 开发版本＝吉客视界开发时使用的引擎；当前版本＝用户本机引擎；最新版本＝Tela 官方最新
  const dev = jvVerTuple(tc.dev_version || '0.6.3');
  const local = jvVerTuple(tc.local_version || '');
  const latest = jvVerTuple(window._telaLatest || '');

  // 「前往环境管理下载适配引擎」按钮：本机引擎落后于本程序适配版时才出现。
  // 下载版本永远跟随本程序适配版，不跟官方最新版，避免老程序适配新引擎失配。
  const gotoBtn = document.getElementById('btnGotoEngineDl');
  if (gotoBtn) {
    const _cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    const behindDev = !!(dev && local && _cmp(dev, local) > 0) || !!tc.behind_dev || !local;
    gotoBtn.classList.toggle('hidden', !behindDev);
  }
  const isEn = localStorage.getItem('tela.ui.language') === 'en';
  const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const dv = dev ? dev.join('.') : '0.6.3';
  const lv = local ? local.join('.') : '';
  const tv = latest ? latest.join('.') : '';
  const set = (txt, cls) => { el.textContent = txt; el.className = 'badge' + (cls ? ' ' + cls : ''); };
  const say = (txt) => { if (sum) sum.textContent = txt; };
  // 两段式生成与解码（Latent 兜底）需 tela 0.6.1+：经由更新程序升级前端、本机引擎仍偏旧时在此提示。
  const hint = document.getElementById('updTwoPassEngineHint');
  if (hint) {
    const need = [0, 6, 1];
    const old = !local || cmp(local, need) < 0;
    hint.classList.toggle('hidden', !old);
    if (old) hint.textContent = isEn
      ? `Two-pass generation & decoding (Latent fallback) requires Tela v0.6.1+ (current: ${lv ? 'v' + lv : 'not detected'}). Use the download button below to install the matching engine.`
      : `新版「两段式生成与解码（Latent 兜底）」需要 Tela v0.6.1+；当前引擎 ${lv ? 'v' + lv : '未检测到'}，请点下方按钮下载适配引擎。`;
  }
  const base = isEn
    ? `This JeekVision-H3-Tela was developed with Tela v${dv}. `
    : `当前吉客视界版本基于 Tela v${dv} 引擎开发，`;

  // 尚未查到官方最新版 → 检测中
  if (!latest) {
    set(isEn ? 'Checking' : '检测中', '');
    say(isEn
      ? `This JeekVision-H3-Tela was developed with Tela v${dv}. Checking the latest Tela version...`
      : `当前吉客视界版本基于 Tela v${dv} 引擎开发，正在核对 Tela 最新版本...`);
    return;
  }
  const dl = (dev && local) ? cmp(dev, local) : null; // 开发 vs 当前
  const lt = local ? cmp(local, latest) : null;       // 当前 vs 最新

  // 开发＝当前＝最新 → 兼容版本
  if (dl === 0 && lt === 0) {
    set(isEn ? 'Compatible' : '兼容版本', 'b-green');
    say(base + (isEn
      ? `your v${lv} matches the latest version — fully compatible.`
      : `你当前使用的 v${lv} 与官方最新版一致，完全兼容。`));
    return;
  }
  // 开发＞当前＜最新 → 推荐v{开发}版
  if (dl !== null && dl > 0 && lt !== null && lt < 0) {
    set(isEn ? `Recommend v${dv}` : `推荐v${dv}版`, 'b-blue');
    say(base + (isEn
      ? `you are on v${lv}; install v${dv} for the intended experience.`
      : `你当前使用 v${lv}；建议安装 v${dv} 版以获得完整功能。`));
    return;
  }
  // 开发＞当前＝最新 → 推荐安装
  if (dl !== null && dl > 0 && lt === 0) {
    set(isEn ? 'Install recommended' : '推荐安装', 'b-blue');
    say(base + (isEn
      ? `your v${lv} is the latest, but a newer v${dv} is used at development — install recommended.`
      : `你当前使用的 v${lv} 已是官方最新版，但开发时使用的是更高的 v${dv}，推荐安装该版本。`));
    return;
  }
  // 开发＝当前＜最新 → 不保证兼容性
  if (dl === 0 && lt !== null && lt < 0) {
    set(isEn ? 'Not guaranteed' : '不保证兼容性', 'b-amber');
    say(base + (isEn
      ? `you are on v${lv}, the version used at development; the latest is v${tv}, upgrading will not guarantee compatibility.`
      : `你当前使用的正是开发时的 v${lv}，官方最新版为 v${tv}，如果升级新版将不能保证兼容性。`));
    return;
  }
  // 兜底：当前版本超前于开发版本或数据不全 → 不保证兼容性
  set(isEn ? 'Not guaranteed' : '不保证兼容性', 'b-amber');
  say(base + (isEn
    ? `current engine: ${lv ? 'v' + lv : 'not detected'}; compatibility not guaranteed.`
    : `本机引擎：${lv ? 'v' + lv : '未检测到'}；兼容性不作保证。`));
}

function warnTwoPassEngineIfOld() {
  try {
    if (sessionStorage.getItem('jvTwoPassEngineWarned')) return;
    const tc = appStatus?.update?.tela_compat || {};
    const local = jvVerTuple(tc.local_version || '');
    if (!local) return;
    const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    if (cmp(local, [0, 6, 1]) >= 0) return;
    sessionStorage.setItem('jvTwoPassEngineWarned', '1');
    const isEn = localStorage.getItem('tela.ui.language') === 'en';
    toast(isEn
      ? `Two-pass generation & decoding needs Tela v0.6.1+ (current v${local.join('.')}). Update the engine in Settings → Update.`
      : `新版两段式生成与解码需 Tela v0.6.1+（当前 v${local.join('.')}），请到「设置 → 更新」下载适配引擎。`);
  } catch {}
}

async function checkTelaLatest(opts = {}) {
  const silent = !!opts.silent;
  const btn = document.getElementById('btnCheckTelaUpdate');
  const el = document.getElementById('updTelaLatest');
  if (btn && !silent) { btn.disabled = true; btn.textContent = '检查中…'; }
  if (el) el.textContent = '...';
  try {
    const resp = await fetch('https://api.github.com/repos/sfumato-ai/tela/releases/latest');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    const tag = String(data.tag_name || '').replace(/^v/i, '');
    window._telaLatest = tag || '--';
    if (el) el.textContent = window._telaLatest;
    const tc = updateInfo?.tela_compat || appStatus?.update?.tela_compat || {};
    renderTelaRecommendation(tc);
  } catch (e) {
    if (el) el.textContent = '--';
    if (!silent) toast('查询 Tela 最新版失败：' + e.message + '（可稍后重试或点官方 Releases 查看）');
  } finally {
    if (btn && !silent) { btn.disabled = false; btn.textContent = '检查更新'; }
  }
}

/* ---- 轻量 Markdown 渲染（仅用于本地/Check更新日志，先转义再解析防注入） ----
   支持：# 标题、-/* 列表、**粗体**、`代码`、> 引用、--- 分隔线、裸链接、段落。 */
function jvMdToHtml(md) {
  const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const inline = s => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(https?:\/\/[^\s<]+)/g, m => `<a href="${m}" target="_blank" rel="noopener">${m}</a>`);
  const lines = String(md || '').replace(/\r\n?/g,'\n').split('\n');
  const out = []; let list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of lines) {
    const t = raw.trim();
    if (!t) { closeList(); continue; }
    if (/^---+$/.test(t)) { closeList(); out.push('<hr>'); continue; }
    const h = t.match(/^(#{1,6})\s+(.*)$/);
    if (h) { closeList(); const n = h[1].length; out.push(`<h${n}>${inline(h[2])}</h${n}>`); continue; }
    const ul = t.match(/^[-*+]\s+(.*)$/);
    if (ul) { if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(ul[1])}</li>`); continue; }
    const ol = t.match(/^\d+\.\s+(.*)$/);
    if (ol) { if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(ol[1])}</li>`); continue; }
    const q = t.match(/^>\s?(.*)$/);
    if (q) { closeList(); out.push(`<blockquote>${inline(q[1])}</blockquote>`); continue; }
    closeList(); out.push(`<p>${inline(t)}</p>`);
  }
  closeList();
  return out.join('');
}

/* ---- 更新日志：提取单行标题 + 中英分版（供折叠卡片与全文弹窗共用） ----
   暗号标记（发 release 时按任一写法加，前端即可精确分版）：
     <a id="chinese">…</a> / <a id="english">…</a>   （现有 CHANGELOG 用法）
     ## 🇨🇳 中文 / ## 🇬🇧 English
     <!-- CN --> … <!-- EN -->  或  [CN] … [EN] 或 【中文】…【English】
   无标记时按每行 CJK 字符占比自动归类，混合行按主导语言。 */
function jvNotesHeadline(raw) {
  const en = (typeof I18n !== 'undefined' && I18n.language === 'en');
  const parts = jvSplitReleaseNotes(raw || '');
  if (en && !parts.en) return 'See release notes';
  const text = (en ? parts.en : (parts.zh || parts.en)) || '';
  // 取首个"有实质内容"的行做标题：跳过纯分隔线、纯语言标记行（## 🇨🇳 中文 / ## 🇬🇧 English）
  const isLangTag = s => {
    const t = s.replace(/^#{1,6}\s*/, '').replace(/[\p{S}\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\s]/gu, '');
    return /^(中文|chinese|english)$/i.test(t);
  };
  const line = text.split('\n').map(s => s.trim()).find(s => s && !/^[-=—]{3,}$/.test(s) && !isLangTag(s));
  if (!line) return en ? 'Release notes available' : '点击查看完整更新日志';
  let h = line.replace(/^#{1,6}\s*/, '').replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').trim();
  if (en && /[\u3400-\u9fff]/.test(h)) return 'See release notes';
  return h.length > 42 ? h.slice(0, 42) + '…' : h;
}
function jvSplitReleaseNotes(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return { zh: '', en: '' };
  // 1) 显式锚点分段：<a id="chinese"> / <a id="english">（CHANGELOG 现有风格）
  const anchorRe = /<a\s+id=["']?(chinese|english|cn|en|zh)["']?\s*>\s*<\/a>/gi;
  const anchors = [...text.matchAll(anchorRe)];
  if (anchors.length >= 2) {
    const cut = anchors.map(a => ({ lang: /chinese|cn|zh/i.test(a[1]) ? 'zh' : 'en', at: a.index, end: a.index + a[0].length }));
    const zh = [], en = [];
    for (let i = 0; i < cut.length; i++) {
      const seg = text.slice(cut[i].end, i + 1 < cut.length ? cut[i + 1].at : text.length);
      (cut[i].lang === 'zh' ? zh : en).push(seg.trim());
    }
    // 锚点之前的前言（标题/nav）不计入正文
    return { zh: zh.join('\n\n').trim(), en: en.join('\n\n').trim() };
  }
  // 2) markdown 语言标题分段：## 🇨🇳 中文 / ## 🇬🇧 English
  const mdRe = /^#{1,4}\s*(?:[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]\s*)?(中文|chinese|english|english(?:\s+version)?)\s*$/gimu;
  const mdHits = [...text.matchAll(mdRe)];
  if (mdHits.length >= 2) {
    const cut = mdHits.map(a => ({ lang: /中文|chinese/i.test(a[1]) ? 'zh' : 'en', at: a.index, end: a.index + a[0].length }));
    const zh = [], en = [];
    for (let i = 0; i < cut.length; i++) {
      const seg = text.slice(cut[i].end, i + 1 < cut.length ? cut[i + 1].at : text.length);
      (cut[i].lang === 'zh' ? zh : en).push(seg.trim());
    }
    return { zh: zh.join('\n\n').trim(), en: en.join('\n\n').trim() };
  }
  // 3) 行内注释标记：<!-- CN --> ... <!-- EN --> / [CN] ... [EN] / 【中文】...【English】
  const tagRe = /^\s*(?:<!--\s*(CN|EN|中文|English)\s*-->|\[(CN|EN|中文|English)\]|【(中文|English)】)\s*$/gi;
  const tagHits = [...text.matchAll(tagRe)];
  if (tagHits.length >= 2) {
    const langOf = m => /cn|中文/i.test(m[1] || m[2] || m[3] || '') ? 'zh' : 'en';
    const cut = tagHits.map(a => ({ lang: langOf(a), at: a.index, end: a.index + a[0].length }));
    const zh = [], en = [];
    for (let i = 0; i < cut.length; i++) {
      const seg = text.slice(cut[i].end, i + 1 < cut.length ? cut[i + 1].at : text.length);
      (cut[i].lang === 'zh' ? zh : en).push(seg.trim());
    }
    return { zh: zh.join('\n\n').trim(), en: en.join('\n\n').trim() };
  }
  // 4) 兜底：按行 CJK 占比分类（连续的同类行合并为段），无中文则全归英文。
  const lines = text.split('\n');
  const zh = [], en = [];
  let curLang = null, cur = [];
  const flush = () => { if (!cur.length) return; (curLang === 'zh' ? zh : en).push(cur.join('\n').trim()); cur = []; };
  const cjkRe = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g;
  for (const ln of lines) {
    const cjk = (ln.match(cjkRe) || []).length;
    const letters = (ln.match(/[A-Za-z]/g) || []).length;
    const lang = cjk > letters ? 'zh' : 'en';
    if (!ln.trim()) { cur.push(ln); continue; }
    if (curLang !== null && lang !== curLang) flush();
    curLang = lang; cur.push(ln);
  }
  flush();
  return { zh: zh.filter(Boolean).join('\n\n').trim(), en: en.filter(Boolean).join('\n\n').trim() };
}
function openFullReleaseNotes() {
  const raw = window._jvFullReleaseNotes || '';
  const parts = jvSplitReleaseNotes(raw);
  const en = (typeof I18n !== 'undefined' && I18n.language === 'en');
  const tabs = document.getElementById('fullNotesTabs');
  const body = document.getElementById('fullNotesBody');
  const title = document.getElementById('fullNotesTitle');
  if (!tabs || !body) return;
  if (title) title.textContent = en ? 'Full Release Notes' : '完整更新日志';
  // 两种语言都有内容才显示切换 tab；否则直接展示唯一可用版本。
  const both = !!(parts.zh && parts.en);
  const render = lang => {
    let md = (lang === 'en' ? (parts.en || parts.zh) : (parts.zh || parts.en)) || '';
    // 清掉 release body 里的语言锚点标签与顶部语言导航行（弹窗自带切换 tab）
    md = md.replace(/<a\s+id=["']?(?:chinese|english|cn|en|zh)["']?\s*>\s*<\/a>/gi, '')
           .replace(/^\s*\[[^\]]*(中文|chinese|english)[^\]]*\]\([^)]*\)(\s*[·|/]\s*\[[^\]]*\]\([^)]*\))?\s*$/gim, '');
    if (!md.trim()) {
      body.textContent = en ? 'No release notes.' : '暂无更新日志。';
    } else {
      body.innerHTML = jvMdToHtml(md);
      body.scrollTop = 0;
    }
    tabs.querySelectorAll('.upd-notes-tab').forEach(t => t.classList.toggle('active', t.dataset.lang === lang));
  };
  tabs.innerHTML = both
    ? `<button type="button" class="upd-notes-tab" data-lang="zh">🇨🇳 中文</button>`
      + `<button type="button" class="upd-notes-tab" data-lang="en">🇬🇧 English</button>`
    : '';
  if (both) {
    tabs.querySelectorAll('.upd-notes-tab').forEach(t => t.classList.toggle('active', t.dataset.lang === (en ? 'en' : 'zh')));
    tabs.querySelectorAll('.upd-notes-tab').forEach(t => t.addEventListener('click', () => render(t.dataset.lang)));
  }
  render(en ? 'en' : 'zh');
  openModal('fullNotesModal');
}

