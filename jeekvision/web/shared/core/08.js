function stSyncImage() {
  const v = id => document.getElementById(id)?.value ?? '';
  const a = state.image.adv;
  if (typeof stRefreshPreviewHint === 'function') stRefreshPreviewHint();
  state.image.prompt = v('stImgPrompt');
  // 负向提示词由独立面板写入 state.image.prompt_neg，此处不再从已移除的输入框覆盖。
  state.image.aspect = v('stImgAspect') || '9:16';
  state.image.mp = v('stImgMp') || '4mp';
  // 图像 LoRA 全部走 loraStack 叠加；主 lora 槽固定 none（引擎 --lora none 打底）。
  state.image.lora = 'none';
  state.image.loraStr = 0.8;
  a.ckpt = v('stImgCkpt') || 'auto';
  stRefreshImgTeOptions();
  if (typeof stSyncPlatoKeyUI === 'function') stSyncPlatoKeyUI();
  a.image_vae = v('stImgVae') || 'auto';
  a.text_encoder = v('stImgTextEnc');
  a.keep_raw_prompt = !!document.getElementById('stImgKeepRaw')?.checked;
  a.sampler = v('stImgSampler') || 'auto';
  a.steps = numOr(v('stImgSteps'), 0);
  a.cfg = numOr(v('stImgCfg'), 1.0);
  // 图像生成无音频、引擎默认单帧噪声调度，已移除 Shift 控件；保持字段为空不注入 --shift。
  a.shift = '';
  a.knots = v('stImgKnots');
  a.seed = numOr(v('stImgSeed'), -1);
  a.extra_args = v('stImgExtra');
  // *0.5.24 图像编辑（Ideogram masked inpaint / H3 i2i）
  a.canvas = v('stImgCanvas');
  a.mask = v('stImgMask');
  a.denoise = document.getElementById('stImgCanvas')?.value ? numOr(v('stImgDenoise'), 0.9) : null;
  a.diff_diffusion = v('stImgDiffDiff') || 'auto';
  a.snapback = v('stImgSnapback');
  stUpdateImgSizePill();
}

function stUpdateImgSizePill() {
  const pill = document.getElementById('stImgSizePill');
  if (!pill) return;
  const asp = document.getElementById('stImgAspect')?.value || '9:16';
  const mp = document.getElementById('stImgMp')?.value || '4mp';
  const size = String(getImageSize(asp, mp));
  const [w, h] = size.split('x');
  pill.textContent = w && h ? `${w}×${h}` : size;
}

function stRenderImgMedia() {
  const box = document.getElementById('stImgMediaStrip');
  if (!box) return;
  const items = stMedia.filter(m => m.media_type === 'image');
  if (!items.length) {
    box.innerHTML = '<div class="st-media-empty" data-tip="导入图片作为参考素材">导入图片</div>';
    return;
  }
  box.innerHTML = items.map(m => {
    const idx = stMedia.indexOf(m);
    return `<div class="st-media-item" data-tip="点击加入生图参考图" onclick="stAddImgRef(${idx})">`
      + `<img src="${esc(m.url)}" />`
      + `<span class="st-media-typ">${esc(m.name || '')}</span>`
      + `<button type="button" class="st-media-x" data-tip="从媒体库移除并删除缓存文件" onclick="event.stopPropagation();stRemoveMedia(${idx})">×</button>`
      + `</div>`;
  }).join('');
}

function stRenderImgRefs() {
  const box = document.getElementById('stImgRefSlots');
  if (!box) return;
  let html = '';
  for (let i = 0; i < 9; i++) {
    const it = state.image.refs[i];
    if (!it) {
      html += `<div class="st-slot" data-tip="${I18n.t('ui.refImageSlot', { n: i + 1 })}"><span class="st-slot-empty-ico">${ST_SLOT_ICONS.image}<b>&lt;Picture ${i + 1}&gt;</b></span></div>`;
      continue;
    }
    const disp = stItemDispRes(it, 'image');
    const resTxt = disp ? `${Math.round(disp.w)}×${Math.round(disp.h)}` : '';
    const resHtml = resTxt ? `<span class="st-slot-res">${esc(resTxt)}</span>` : '';
    html += `<div class="st-slot filled" data-tip="参考图 ${i + 1} · ${esc(it.name)}${resTxt ? ' · ' + resTxt : ''}"><img src="${esc(it.url)}" /><span class="st-slot-filled-view" data-tip="点击查看大图" onclick="stOpenImgRefViewer(${i})"></span><span class="st-slot-n">&lt;Picture ${i + 1}&gt;</span>${resHtml}<span class="st-slot-x" data-tip="移除该参考图" onclick="event.stopPropagation();stRemoveImgRef(${i})">×</span></div>`;
  }
  box.innerHTML = html;
}

// 图像提示词 @ 引用：从已加入的参考图（state.image.refs）里选，支持 @1–@9 数字快选。
function stOnImgPromptInput(e) {
  stSyncImage();
  const ta = document.getElementById('stImgPrompt');
  if (!ta) return;
  const before = ta.value.slice(0, ta.selectionStart);
  const m = /@([0-9]{1,2})$/.exec(before);
  if (m) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 9 && state.image.refs[n - 1]) { stInsertImgRefTag(n); return; }
  }
  const m2 = /@([^@\s]*)$/.exec(before);
  // 只有光标前真的输入了 @ 才弹引用菜单；普通字符输入直接收起，避免误弹挡住输入。
  if (m2) stShowImgAtMenu(m2[1]); else stHideImgAtMenu();
}
function stShowImgAtMenu(query = '') {
  const menu = document.getElementById('stImgAtMenu');
  if (!menu) return;
  const refs = state.image.refs;
  const q = (query || '').toLowerCase();
  const list = refs.map((it, i) => ({ it, n: i + 1 })).filter(x => !q || String(x.n) === q || (x.it.name || '').toLowerCase().includes(q));
  if (!list.length) {
    menu.innerHTML = '<div class="st-at-empty">' + (refs.length ? '没有匹配的参考图' : '先在上方媒体库点图片加入参考图，再输入 @ 引用') + '</div>';
  } else {
    menu.innerHTML = list.map(x => `<div class="st-at-item ${x.n === 1 ? 'at-active' : ''}" data-n="${x.n}" onclick="stInsertImgRefTag(${x.n})" title="${esc(x.it.name)}"><span class="at-key">@${x.n}</span><img src="${esc(x.it.url || '')}" alt="" /><span>&lt;Picture ${x.n}&gt;</span></div>`).join('');
  }
  menu.classList.remove('hidden');
}
function stHideImgAtMenu() { const m = document.getElementById('stImgAtMenu'); if (m) m.classList.add('hidden'); }
function stOnImgPromptKey(e) {
  const menu = document.getElementById('stImgAtMenu');
  if (!menu || menu.classList.contains('hidden')) return;
  const items = [...menu.querySelectorAll('.st-at-item')];
  if (e.key === 'Escape') { stHideImgAtMenu(); return; }
  if (!items.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const cur = menu.querySelector('.st-at-item.at-active') || items[0];
    cur.classList.remove('at-active');
    const next = e.key === 'ArrowDown' ? (cur.nextElementSibling || items[0]) : (cur.previousElementSibling || items[items.length - 1]);
    next.classList.add('at-active'); next.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    (menu.querySelector('.st-at-item.at-active') || items[0]).click();
  }
}
function stInsertImgRefTag(n) {
  const ta = document.getElementById('stImgPrompt');
  if (!ta || !state.image.refs[n - 1]) return;
  const pos = ta.selectionStart;
  const before = ta.value.slice(0, pos);
  const after = ta.value.slice(ta.selectionEnd);
  const m = /@([^@\s]*)$/.exec(before);
  const start = m ? pos - m[0].length : pos;
  const tag = `<Picture ${n}>`;
  ta.value = ta.value.slice(0, start) + tag + after;
  const caret = start + tag.length;
  ta.focus(); ta.setSelectionRange(caret, caret);
  stHideImgAtMenu();
  stSyncImage();
}
/* ---- Reference-image preprocessing: scale to target MP + pixel-align, shared by image ("img") and video ("vid").
   Target size is derived purely from the reference-size control; composition (ratio/crop) removed. */
function stImgPrepSettings(p) {
  p = p || 'img';
  // 缩放模式：none/auto 前端不缩放（保留原图，由 tela 端按推荐 size 决定）；custom 走数值 MP。
  const mode = stRefScaleMode(p === 'vid' ? 'vid' : 'image');
  if (mode !== 'custom') {
    return { scaleMode: 'raw', scaleVal: 0, allowUpscale: false, uncap: false, align: 0, mode };
  }
  // 参考图尺寸统一驱动预处理缩放：视频页读 stRefSize，图像页读 stImgRefSize。
  const sizeId = p === 'vid' ? 'stRefSize' : 'stImgRefSize';
  const uncapId = p === 'vid' ? 'stRefUncap' : 'stImgRefUncap';
  const upId = p === 'vid' ? 'stRefUpscale' : 'stImgRefUpscale';
  return {
    scaleMode: 'mp',
    scaleVal: Math.max(0.2, Number(document.getElementById(sizeId)?.value) || 1.0),
    allowUpscale: !!document.getElementById(upId)?.checked,
    uncap: !!document.getElementById(uncapId)?.checked,
    align: 32,   // 固定对齐 32 像素
    mode: 'custom',
  };
}
/* 预处理签名：由缩放设置生成。缓存文件按签名生成；签名变化时表示需要重新处理缓存。 */
function stPrepSigOf(s) { return `${s.mode || 'custom'}|${s.scaleMode}|${s.scaleVal}|${s.allowUpscale ? 1 : 0}|${s.align}`; }
/* 纯计算：给定原图尺寸与预处理设置，得出缩放对齐后的目标尺寸。
   与 stPrepImageBlob 内的缩放算法保持一致，用于格子分辨率实时跟随显示（不触碰缓存文件）。 */
function stCalcPrepSize(sw, sh, s) {
  let w = sw, h = sh;
  if (s.scaleMode === 'mp') {
    const k = Math.sqrt((s.scaleVal * 1e6) / Math.max(1, w * h));
    if (k < 1 || s.allowUpscale) { w = Math.round(w * k); h = Math.round(h * k); }
  } else if (s.scaleMode === 'factor') { const k = s.allowUpscale ? s.scaleVal : Math.min(1, s.scaleVal); w = Math.round(w * k); h = Math.round(h * k); }
  else if (s.scaleMode === 'long') { const k = s.scaleVal / Math.max(w, h); if (k < 1 || s.allowUpscale) { w = Math.round(w * k); h = Math.round(h * k); } }
  else if (s.scaleMode === 'short') { const k = s.scaleVal / Math.min(w, h); if (k < 1 || s.allowUpscale) { w = Math.round(w * k); h = Math.round(h * k); } }
  if (s.align > 0) { w = Math.max(s.align, Math.round(w / s.align) * s.align); h = Math.max(s.align, Math.round(h / s.align) * s.align); }
  return { w: Math.max(8, Math.min(8192, w)), h: Math.max(8, Math.min(8192, h)) };
}
/* 格子显示的分辨率：用媒体库里保存的原图尺寸 + 当前设置实时计算，不读取缓存文件。 */
function stItemDispRes(item, page) {
  if (!item) return null;
  const ow = item.srcW || item.origW || item.w, oh = item.srcH || item.origH || item.h;
  if (!ow || !oh) return null;
  const d = stCalcPrepSize(ow, oh, stImgPrepSettings(page));
  return { w: d.w, h: d.h };
}
/* Draw a processed copy of the media item to a Blob, honouring scale + pixel-align.
   Composition (ratio/crop) removed; target size shared with stCalcPrepSize. */
async function stPrepImageBlob(m, s) {
  const img = new Image();
  img.decoding = 'async';
  await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('图片解码失败')); img.src = m.url || m.path; });
  const sw = img.naturalWidth, sh = img.naturalHeight;
  if (!sw || !sh) throw new Error('图片尺寸无效');
  const { w, h } = stCalcPrepSize(sw, sh, s);
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, sw, sh, 0, 0, w, h);
  const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('图片导出失败');
  blob._prepMeta = { srcW: sw, srcH: sh, w, h, sig: stPrepSigOf(s) };
  return blob;
}
async function stAddImgRef(i) {
  const m = stMedia[i];
  if (!m || m.media_type !== 'image') return toast('生图只支持图片素材');
  if (state.image.refs.length >= 9 && !state.image.refs.some(x => x.path === m.path)) return toast('参考图最多 9 张');
  if (state.image.refs.some(x => x.path === m.path)) return;
  const s = stImgPrepSettings('img');
  let ref = { path: m.path, url: m.url, name: m.name, srcPath: m.path, srcUrl: m.url };
  try {
    const blob = await stPrepImageBlob(m, s);
    const fd = new FormData();
    fd.append('scope', 'prep');
    fd.append('src', m.path || '');
    fd.append('file', blob, (m.name || 'ref').replace(/\.[^.]+$/, '') + '_prep.png');
    const resp = await fetch('/api/upload', { method: 'POST', body: fd });
    const res = await resp.json();
    if (!resp.ok) throw new Error(res.detail || '上传失败');
    ref = { path: res.path, url: res.url, name: res.orig_name || '参考图(已处理)', srcPath: m.path, srcUrl: m.url };
    if (blob._prepMeta) { ref.srcW = blob._prepMeta.srcW; ref.srcH = blob._prepMeta.srcH; ref.prepSig = blob._prepMeta.sig; }
  } catch (e) { toast('参考图预处理失败，改用原图：' + e.message); }
  state.image.refs.push(ref);
  stRenderImgRefs();
  schedulePreview();
}

function stRemoveImgRef(i) {
  state.image.refs.splice(i, 1);
  stRenderImgRefs();
  schedulePreview();
}

function onWinModeChange(prefix) {
  const m = document.getElementById(prefix + 'WinMode').value;
  document.getElementById(prefix + 'WinManualRow').classList.toggle('hidden', m !== 'manual');
  if (prefix === 'pv' && m !== 'auto') state.video.proCustomized = true;
  enforceManualFoolproofing();
  updateBeginnerSyncBanner();
  schedulePreview();
}

function syncBeginnerRecipeSelect() {
  const sel = document.getElementById('bVidRecipe');
  if (!sel) return;
  const html = `<option value="">自动推荐（省心防爆）</option>` +
    recipes.map(r => `<option value="${esc(r.id)}">${esc(r.builtin ? r.name : I18n.protect(r.name))}${r.builtin ? '' : ' [自定义]'}</option>`).join('');
  sel.innerHTML = html;
  sel.value = activeRecipeId && recipes.some(r => r.id === activeRecipeId) ? activeRecipeId : '';
}

function updateBeginnerSyncBanner() {
  const box = document.getElementById('bProSyncNote');
  const txt = document.getElementById('bProSyncTxt');
  if (!box || !txt) return;
  if (task !== 'video' || mode !== 'beginner') {
    box.classList.add('hidden');
    return;
  }
  const activeR = recipes.find(r => r.id === activeRecipeId);
  if (state.video.proCustomized) {
    txt.textContent = '已继承专业模式的自定义采样参数（新手模式自动保护显存与分段安全）';
    box.classList.remove('hidden');
  } else if (activeR) {
    txt.textContent = `当前流派：${activeR.builtin ? activeR.name : I18n.protect(activeR.name)}（与专业模式同步，已开启防爆保护）`;
    box.classList.remove('hidden');
  } else {
    box.classList.add('hidden');
  }
}

function onBeginnerRecipeChange(rid) {
  if (!rid) {
    resetVideoToAuto();
    return;
  }
  applyRecipe(rid, { preserveCanvas: true });
}

function resetVideoToAuto() {
  activeRecipeId = '';
  state.video.proCustomized = false;
  document.getElementById('stCkpt').value = 'auto';
  document.getElementById('stDitQuant').value = 'auto';
  document.getElementById('pvAttnQuant').value = 'auto';
  document.getElementById('stVaeDec').value = 'int8';
  document.getElementById('stRefCache').value = 'auto';
  state.video.adv.lora_mode = 'auto';
  state.video.adv.lora2 = '';
  document.getElementById('stDwd').value = '';
  document.getElementById('stSampler').value = 'auto';
  document.getElementById('stSteps').value = 0;
  document.getElementById('stShift').value = '';
  document.getElementById('stCfg').value = 1.0;
  document.getElementById('pvNegWrap')?.classList.add('hidden');
  document.getElementById('stSigmaCustom').value = '';
  document.getElementById('stSpark').value = 'auto';
  document.getElementById('stTau').value = '';
  document.getElementById('stWarm').value = '';
  document.getElementById('stMinRows').value = '';
  document.getElementById('stStepCache').value = 'off';
  document.getElementById('stWinMode').value = 'auto';
  document.getElementById('pvWinManualRow').classList.add('hidden');
  document.getElementById('pvExtra').value = '';
  refreshCompatibilitySelects();
  syncVidField('lora', 'auto', { skipAlign: true });
  renderRecipePills();
  syncBeginnerRecipeSelect();
  updateBeginnerSyncBanner();
  drawSig();
  schedulePreview(true);
  toast('已恢复自动推荐配置');
}

function resetBeginnerAuto() {
  resetVideoToAuto();
}

/* ================= REAL-HARDWARE OOM & LIVE L0-L6 CONFLICT GUARD ================= */
function refreshOom() {
  schedulePreview();
}

function autoFixOom() {
  const vp = lastPreviewPlan?.vram_plan;
  if (task === 'video') {
    if (document.getElementById('stWinMode')?.value === 'off' && !document.getElementById('stDwd')?.value) {
      document.getElementById('stWinMode').value = 'auto';
      document.getElementById('pvWinManualRow').classList.add('hidden');
      toast('已切回「自动分段」，防止长视频爆显存');
    } else {
      syncVidField('mp', '0.5');
      toast('已调整为 0.5 MP 安全档位');
    }
  } else if (task === 'swap') {
    if (document.getElementById('psWinMode')?.value === 'off') {
      stSetValue('psWinMode', 'auto');
      document.getElementById('psWinManualRow')?.classList.add('hidden');
      toast('人物替换已切回「自动分段」');
    } else {
      syncSwapField('mp', '0.5');
      toast('已调整为 0.5 MP 安全档位');
    }
  } else {
    openModal('settingsModal');
    toast('可在设置中开启 text=int4 减压');
  }
  schedulePreview(true);
}

/* ================= FILE UPLOADS ================= */
function pickFile(target) {
  filePickTarget = target;
  const inp = document.getElementById('globalFileInput');
  inp.value = '';
  inp.multiple = (target === 'vidMulti' || target === 'imgRef' || target === 'swapExtra' || target === 'upscaleMulti' || target === 'rmExtra');
  const _spVideo = ['rmVid','veVid','exVid','duVid'].includes(target);
  const _spAudio = (target === 'duAudio');
  const _spMedia = (target === 'ffMedia');
  if (target === 'comfyJson') inp.accept = '.json,application/json';
  else if (target === 'swapVid' || _spVideo) inp.accept = 'video/*';
  else if (target === 'vidAudio' || _spAudio) inp.accept = '.wav,.mp3,.m4a,.flac,.ogg,audio/*';
  else if (_spMedia) inp.accept = 'image/*,video/*';
  else if (target === 'controlImage') inp.accept = 'image/*,video/*';
  else if (target === 'extendFile') inp.accept = 'video/*,.safetensors';
  else if (target === 'vidMulti') inp.accept = 'image/*,video/*,.wav,.mp3,.m4a,.flac,.ogg';
  else if (target === 'upscaleInput' || target === 'upscaleMulti') inp.accept = 'image/*,video/*';
  else inp.accept = 'image/*';
  inp.click();
}

async function onFileInputChange(e) {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  await handleUploadFiles(filePickTarget, files);
}
async function handleUploadFiles(target, files) {
  if (target === 'jvSwPin' || target === 'jvSwAudio') {
    const fd = new FormData(); fd.append('file', files[0]);
    try {
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || '上传失败');
      if (target === 'jvSwPin') { if (typeof jvSwApplyPin === 'function') jvSwApplyPin(data); }
      else if (typeof jvSwApplyAudio === 'function') jvSwApplyAudio(data);
    } catch (err) { toast(err.message); }
    return;
  }
  if (target === 'jvSwVid') {
    const fd = new FormData(); fd.append('file', files[0]);
    try {
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || '上传失败');
      if (typeof jvSwApplyVideo === 'function') jvSwApplyVideo(data);
    } catch (err) { toast(err.message); }
    return;
  }
  if (target === 'jvSwReplace') {
    const fd = new FormData(); fd.append('file', files[0]);
    try {
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || '上传失败');
      if (typeof jvSwReplaceRefItem === 'function') jvSwReplaceRefItem(data);
    } catch (err) { toast(err.message); }
    return;
  }
  if (target === 'jvSwRefs') {
    if (typeof jvSwAddRefs === 'function') {
      const room = Math.max(0, 9 - (jvSw.refs?.length || 0));
      const picked = files.slice(0, room);
      const out = [];
      for (const f of picked) {
        try {
          const fd = new FormData(); fd.append('file', f);
          const resp = await fetch('/api/upload', { method: 'POST', body: fd });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.detail || '上传失败');
          out.push(data);
        } catch (err) { toast(err.message); }
      }
      if (out.length) jvSwAddRefs(out);
      if (files.length > picked.length) toast('最多 9 张参考图，多余的未上传');
    }
    return;
  }
  if (target === 'comfyJson') {
    const txt = await files[0].text();
    document.getElementById('comfyJsonInput').value = txt;
    parseComfyJson();
    return;
  }
  for (const f of files) {
    try {
      const fd = new FormData();
      fd.append('file', f);
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || '上传失败');
      applyUploadedFile(target, data);
    } catch (err) {
      toast(err.message);
    }
  }
}

function applyUploadedFile(target, d) {
  if (target === 'swapRole') {
    state.swap.rolePath = d.path; state.swap.roleUrl = d.url; state.swap.roleName = d.orig_name;
    renderSwapDrops();
    if (typeof swRenderMaterials === 'function') swRenderMaterials();
    updateSwapPinsHint();
    if (state.swap.engine !== 'viggle_edit' && appStatus?.llm_enabled && appStatus?.config?.llm_auto_analyze) aiAnalyzeSwap('role');
  } else if (target === 'swapVid') {
    state.swap.vidPath = d.path; state.swap.vidUrl = d.url; state.swap.vidName = d.orig_name; state.swap.vidMeta = d.meta;
    renderSwapDrops();
    if (typeof swRenderMaterials === 'function') swRenderMaterials();
    syncSwapField('aspect', state.swap.aspect);
    if (typeof swSyncField === 'function') swSyncField('aspect', state.swap.aspect);
    if (state.swap.engine !== 'viggle_edit' && appStatus?.llm_enabled && appStatus?.config?.llm_auto_analyze) aiAnalyzeSwap('video');
  } else if (target === 'swapExtra') {
    if (state.swap.extraRefs.length < 6) state.swap.extraRefs.push({ path: d.path, url: d.url, name: d.orig_name });
    renderSwapExtraList();
    if (typeof swRenderMaterials === 'function') swRenderMaterials();
  } else if (target === 'swapMask') {
    state.swap.maskPath = d.path; state.swap.maskName = d.orig_name;
    stSetText('psMaskBtn', d.orig_name);
    document.getElementById('psMaskClr')?.classList.remove('hidden');
    if (typeof swRenderMaterials === 'function') swRenderMaterials();
  } else if (target === 'vidSingle') {
    state.video.singlePath = d.path; state.video.singleUrl = d.url; state.video.singleName = d.orig_name;
    renderVidDrops();
  } else if (target === 'vidMulti') {
    const caps = { image: 9, video: 3, audio: 3 };
    const kind = d.media_type || 'image';
    const used = (state.video.multiItems || []).filter(x => x.media_type === kind).length;
    if (used >= caps[kind]) {
      toast(`素材库上限：${caps[kind]} 个${kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'}`);
      return;
    }
    state.video.multiItems.push({ path: d.path, url: d.url, name: d.orig_name, media_type: kind });
    renderVidMultiList();
  } else if (target === 'vidFirst') {
    state.video.firstPath = d.path; state.video.firstUrl = d.url; state.video.firstName = d.orig_name;
    renderVidDrops();
  } else if (target === 'vidLast') {
    state.video.lastPath = d.path; state.video.lastUrl = d.url; state.video.lastName = d.orig_name;
    renderVidDrops();
  } else if (target === 'vidAudio') {
    state.video.audioPath = d.path; state.video.audioName = d.orig_name;
    document.getElementById('pvAudioBtn').textContent = d.orig_name;
  } else if (target === 'imgRef') {
    if (state.image.refs.length < 9) state.image.refs.push({ path: d.path, url: d.url, name: d.orig_name });
    renderImgRefList();
  } else if (target === 'controlImage') {
    const inp = document.getElementById('stControlImage');
    if (inp) { inp.value = d.path; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    toast('已选择控制引导图：' + d.orig_name);
    return;
  } else if (target === 'extendFile') {
    const inp = document.getElementById('stExtendPath');
    if (inp) { inp.value = d.path; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    if (typeof stOnCompatChange === 'function') stOnCompatChange();
    toast('已选择续写锚点：' + d.orig_name);
    return;
  } else if (target === 'imageCanvas' || target === 'imageMask') {
    // *0.5.24 图像编辑（Ideogram masked inpaint / H3 i2i）：底图与遮罩。
    const inp = document.getElementById(target === 'imageCanvas' ? 'stImgCanvas' : 'stImgMask');
    if (inp) { inp.value = d.path; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    stSyncImage();
    toast('已选择' + (target === 'imageCanvas' ? '编辑底图' : '遮罩图') + '：' + d.orig_name);
    return;
  } else if (target === 'upscaleInput' || target === 'upscaleMulti') {
    // 多选上传：每个文件作为一条独立任务加入队列。
    stAddUpTask({ name: d.orig_name || d.path.split(/[\\/]/).pop(), path: d.path, url: d.url, source: 'upload' });
    return;
  } else if (target === 'rmExtra') {
    if ((state.sp.rm.extraRefs || []).length < 8) state.sp.rm.extraRefs.push({ path:d.path, url:d.url, name:d.orig_name });
    spRenderExtra();
    return;
  } else if (['rmRole','rmVid','veVid','veRef','exVid','duVid','duAudio','ffMedia','ffMask'].includes(target)) {
    // 其他玩法单槽上传。
    const MAP = {
      rmRole:['rm','role'], rmVid:['rm','vid'], veVid:['ve','vid'], veRef:['ve','ref'],
      exVid:['ex','vid'], duVid:['du','vid'], duAudio:['du','audio'], ffMedia:['ff','media'], ffMask:['ff','mask']
    };
    const [pane, key] = MAP[target];
    const slot = state.sp[pane][key];
    slot.path = d.path; slot.url = d.url; slot.name = d.orig_name;
    if (typeof spRenderAll === 'function') spRenderAll();
    return;
  }
  updateCli();
}

function clearSwapMask() {
  state.swap.maskPath = ''; state.swap.maskName = '';
  stSetText('psMaskBtn', '选择掩码图');
  document.getElementById('psMaskClr')?.classList.add('hidden');
  updateCli();
}

/* ================= LOCAL FILE DRAG & DROP UPLOAD ================= */
// 全站拖入上传：与点击「选择 / + / 更换」复用同一上传与落位函数，不另起一套逻辑。
const JV_DROP_ACCEPT = {
  jvSwVid: 'video/*', jvSwReplace: 'image/*', jvSwRefs: 'image/*',
  jvExVid: 'video/*,.safetensors', jvExMedia: 'image/*,video/*,audio/*',
  stMedia: 'image/*,video/*,audio/*', stImgMedia: 'image/*', stImgRefSlots: 'image/*',
  controlImage: 'image/*,video/*', extendFile: 'video/*,.safetensors',
  imageCanvas: 'image/*', imageMask: 'image/*',
  comfyJson: '.json,application/json', upscaleInput: 'image/*,video/*', upscaleMulti: 'image/*,video/*',
  swapVid: 'video/*', swapRole: 'image/*', swapExtra: 'image/*', swapMask: 'image/*',
  vidSingle: 'image/*', vidFirst: 'image/*', vidLast: 'image/*', vidAudio: 'audio/*',
  vidMulti: 'image/*,video/*,audio/*', imgRef: 'image/*',
  rmRole: 'image/*', rmVid: 'video/*', rmExtra: 'image/*',
  veVid: 'video/*', veRef: 'image/*', exVid: 'video/*',
  duVid: 'video/*', duAudio: 'audio/*', ffMedia: 'image/*,video/*', ffMask: 'image/*'
};
function jvDropAcceptFor(target) {
  return JV_DROP_ACCEPT[target] || (String(target || '').startsWith('stSlots:') ? 'image/*' : 'image/*');
}
function jvDropMatches(file, accept) {
  const rules = String(accept || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!rules.length) return true;
  const name = String(file.name || '').toLowerCase();
  const type = String(file.type || '').toLowerCase();
  return rules.some(r => {
    if (r.startsWith('.')) return name.endsWith(r);
    if (r.endsWith('/*')) return type.startsWith(r.slice(0, -1));
    return type === r || name.endsWith(r);
  });
}
function jvDropZoneInfo(el) {
  let cur = el;
  while (cur && cur !== document.documentElement) {
    if (cur.dataset?.drop) {
      return { zone: cur, target: cur.dataset.drop, accept: cur.dataset.dropAccept || jvDropAcceptFor(cur.dataset.drop) };
    }
    // 兼容经典面板里 onclick="pickFile('target')" 的上传槽
    const m = /pickFile\(\s*['"]([^'"]+)['"]\s*\)/.exec(cur.getAttribute?.('onclick') || '');
    if (m) return { zone: cur, target: m[1], accept: jvDropAcceptFor(m[1]) };
    cur = cur.parentElement;
  }
  return null;
}
