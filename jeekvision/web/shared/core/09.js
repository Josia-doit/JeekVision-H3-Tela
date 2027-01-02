function jvDropHintFor(target) {
  const en = window.I18n?.language === 'en';
  const t = String(target || '');
  if (t === 'jvSwPin') return en ? 'Drop first-frame pin image' : '松手上传首帧画面';
if (t === 'jvSwAudio') return en ? 'Drop audio here' : '松手导入音频';
if (t === 'jvSwVid' || ['swapVid','rmVid','veVid','exVid','duVid'].includes(t)) return en ? 'Drop video here' : '松手导入视频';
if (t === 'jvExVid') return en ? 'Drop source video / latent file' : '松手导入续写原片视频 / Latent 文件';
  if (t === 'jvSwReplace') return en ? 'Drop to replace main image' : '松手替换主图';
  if (t === 'jvSwRefs' || t === 'jvSwRefsAdd') return en ? 'Drop to add reference images' : '松手添加参考图';
  if (t === 'stMedia') return en ? 'Drop images / videos / audio' : '松手导入图片 / 视频 / 音频';
  if (t === 'stImgMedia' || t === 'stImgRefSlots' || t === 'imageCanvas' || t === 'imageMask') return en ? 'Drop images here' : '松手导入图片';
  if (t === 'controlImage') return en ? 'Drop guide image / video' : '松手导入控制图';
  if (t === 'extendFile') return en ? 'Drop anchor video / latent' : '松手选择续写锚点';
  if (t === 'duAudio' || t === 'vidAudio') return en ? 'Drop audio here' : '松手导入音频';
  if (t.startsWith('stSlots:')) return en ? 'Drop to add media' : '松手导入并加入槽位';
  return en ? 'Drop file here' : '松手导入文件';
}
let _jvDropZone = null;
function jvDropSetHover(info) {
  if (!info) return;
  if (_jvDropZone && _jvDropZone !== info.zone) _jvDropZone.classList.remove('jv-drop-hover');
  _jvDropZone = info.zone;
  info.zone.dataset.dropHint = jvDropHintFor(info.target);
  info.zone.classList.add('jv-drop-hover');
  if (info.zone.id === 'jvSwPicStack' || info.zone.id === 'jvSwThumbs') jvSwThumbsHover?.(true);
}
function jvDropClearHover() {
  _jvDropZone?.classList.remove('jv-drop-hover');
  _jvDropZone = null;
}
function jvDropHasFiles(e) {
  return !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
}
document.addEventListener('dragenter', e => {
  if (!jvDropHasFiles(e)) return;
  const info = jvDropZoneInfo(e.target);
  if (!info) return;
  e.preventDefault();
  jvDropSetHover(info);
});
document.addEventListener('dragover', e => {
  if (!jvDropHasFiles(e)) return;
  const info = jvDropZoneInfo(e.target);
  if (!info) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  jvDropSetHover(info);
});
document.addEventListener('dragleave', e => {
  if (!_jvDropZone) return;
  if (e.relatedTarget && _jvDropZone.contains(e.relatedTarget)) return;
  jvDropClearHover();
});
document.addEventListener('drop', async e => {
  const files = Array.from(e.dataTransfer?.files || []);
  if (!files.length) return; // 站内排序拖拽（text/plain）交给原有 drop 处理
  const info = jvDropZoneInfo(e.target);
  if (!info) return;
  e.preventDefault();
  e.stopPropagation();
  jvDropClearHover();
  const picked = files.filter(f => jvDropMatches(f, info.accept));
  if (!picked.length) {
    toast(window.I18n?.language === 'en' ? 'Unsupported file type for this area' : '拖入的文件类型不支持此区域');
    return;
  }
  await jvDropHandle(info.target, picked);
});
async function jvDropHandle(target, files) {
  if (target === 'jvExVid') return jvExSetVideoFromUpload(files[0]);
  if (target === 'jvExMedia') return jvExImportFiles(files, 'any');
  if (target === 'stMedia' || target === 'stImgMedia') return stImportFiles(files, target === 'stImgMedia' ? 'image' : 'any');
  if (target === 'stImgRefSlots') {
    const paths = await stImportFiles(files, 'image');
    for (const p of paths) {
      const i = stMedia.findIndex(x => x.path === p);
      if (i >= 0) await stAddImgRef(i);
    }
    return;
  }
  if (String(target || '').startsWith('stSlots:')) {
    const kind = target.split(':')[1];
    const paths = await stImportFiles(files, kind);
    for (const p of paths) {
      const i = stMedia.findIndex(x => x.path === p);
      if (i >= 0) await stAddMediaToSlot(i);
    }
    return;
  }
  // 空主图区拖入多张图时与点击一致：作为参考图依次添加；已有主图时替换主图。
  if (target === 'jvSwReplace' && !(jvSw.refs || []).length) return handleUploadFiles('jvSwRefs', files);
  return handleUploadFiles(target, files);
}

/* ================= @ REFERENCE AUTOCOMPLETE & LIGHTBOX ================= */
function getRefCandidatesForInput(el) {
  const id = el?.id || '';
  const out = [];
  const add = (tag, name, url, kind = 'image') => out.push({ tag, name: name || '', url: url || '', kind });
  if (id === 'bVidPrompt' || id === 'pVidPrompt') {
    const v = state.video;
    if (v.submode === 'multiref') {
      let p = 0, vi = 0, au = 0;
      (v.multiItems || []).forEach(it => {
        if (it.media_type === 'video') add(`<Video ${++vi}>`, it.name, '', 'video');
        else if (it.media_type === 'audio') add(`<Audio ${++au}>`, it.name, '', 'audio');
        else add(`<Picture ${++p}>`, it.name, it.url, 'image');
      });
    } else if (v.submode === 'fl2va') {
      if (v.firstUrl) add('<Picture 1>', '首帧 · ' + v.firstName, v.firstUrl, 'image');
      if (v.lastUrl) add('<Picture 2>', '尾帧 · ' + v.lastName, v.lastUrl, 'image');
    } else if (v.singleUrl) {
      add('<Picture 1>', v.singleName, v.singleUrl, 'image');
    }
  } else if (id === 'bSwapEditPrompt' || id === 'pSwapCustomPrompt') {
    if (state.swap.roleUrl) add('<Picture 1>', state.swap.roleName || '角色图', state.swap.roleUrl, 'image');
    (state.swap.extraRefs || []).forEach((x, i) => add(`<Picture ${i + 2}>`, x.name, x.url, 'image'));
    if (state.swap.vidUrl) add('<Video 1>', state.swap.vidName || '原视频', '', 'video');
  } else if (id === 'bImgPrompt' || id === 'pImgPrompt') {
    (state.image.refs || []).forEach((x, i) => add(`<Picture ${i + 1}>`, x.name, x.url, 'image'));
  }
  return out;
}

const refPopState = { el: null, at: 0, items: [], idx: 0 };

function hideRefPop() {
  const box = document.getElementById('refPop');
  if (box) box.classList.remove('show');
  refPopState.el = null; refPopState.items = []; refPopState.idx = 0;
}

function renderRefPop() {
  const box = document.getElementById('refPop');
  if (!box || !refPopState.el) return;
  const items = refPopState.items;
  const head = items[0]?.off ? '' : '<div class="rh">插入素材引用 · ↑↓ 选择，Enter 确认，Esc 取消</div>';
  box.innerHTML = head + items.map((it, i) => {
    if (it.off) return `<div class="ri off"><span class="nm">${esc(it.name)}</span></div>`;
    const sw = it.url
      ? `<img src="${esc(it.url)}" alt="" />`
      : `<div class="swatch" style="min-width:26px;height:26px;padding:0 5px;font-size:10px;background:${it.kind === 'video' ? '#0EA5E9' : '#7C3AED'};">${it.kind === 'video' ? '视频' : '音频'}</div>`;
    return `<div class="ri${i === refPopState.idx ? ' on' : ''}" data-i="${i}">${sw}<span class="tg mono" data-i18n-skip>${esc(it.tag)}</span><span class="nm" data-i18n-skip>${esc(it.name)}</span></div>`;
  }).join('');
  box.classList.add('show');
  const r = refPopState.el.getBoundingClientRect();
  const bh = Math.min(box.offsetHeight || 160, 260);
  const bw = Math.min(box.offsetWidth || 320, 380);
  box.style.left = Math.round(Math.max(10, Math.min(r.left + 8, window.innerWidth - bw - 12))) + 'px';
  const below = r.bottom + 5;
  const topPos = (below + bh + 10 <= window.innerHeight) ? below : Math.max(64, r.top - bh - 5);
  box.style.top = Math.round(topPos) + 'px';
  box.querySelectorAll('.ri[data-i]').forEach(node => {
    node.addEventListener('mousedown', ev => { ev.preventDefault(); pickRefItem(Number(node.dataset.i)); });
  });
}

// Direct shortcuts: @1-9 = image N, @q/w/e = video 1/2/3, @a/s/d = audio 1/2/3.
const REF_SHORTCUTS = { q: ['video', 0], w: ['video', 1], e: ['video', 2], a: ['audio', 0], s: ['audio', 1], d: ['audio', 2] };

function tryQuickRef(ta) {
  const pos = ta.selectionStart ?? 0;
  const m = ta.value.slice(0, pos).match(/@([1-9qweasd])$/i);
  if (!m) return false;
  const key = m[1].toLowerCase();
  const all = getRefCandidatesForInput(ta);
  let target = null;
  if (/^[1-9]$/.test(key)) {
    target = all.filter(x => x.kind === 'image')[Number(key) - 1];
  } else {
    const [kind, idx] = REF_SHORTCUTS[key];
    target = all.filter(x => x.kind === kind)[idx];
  }
  if (!target) return false;
  const at = pos - 2;
  const txt = ta.value.slice(0, at) + target.tag + ' ' + ta.value.slice(pos);
  hideRefPop();
  if (ta.id === 'bVidPrompt' || ta.id === 'pVidPrompt') syncVidField('prompt', txt);
  else if (ta.id === 'bSwapEditPrompt' || ta.id === 'pSwapCustomPrompt') syncSwapField('customPrompt', txt);
  else if (ta.id === 'bImgPrompt' || ta.id === 'pImgPrompt') syncImgField('prompt', txt);
  else ta.value = txt;
  ta.focus();
  const np = at + target.tag.length + 1;
  ta.setSelectionRange(np, np);
  return true;
}

function updateRefPop(ta) {
  if (tryQuickRef(ta)) return;
  const pos = ta.selectionStart ?? 0;
  const m = ta.value.slice(0, pos).match(/(^|[^\w@])@([^\s\n@]{0,20})$/u);
  if (!m) { hideRefPop(); return; }
  const at = pos - m[2].length - 1;
  const all = getRefCandidatesForInput(ta);
  const q = m[2].toLowerCase();
  let items = q ? all.filter(x => (x.tag + ' ' + x.name).toLowerCase().includes(q)) : all.slice();
  if (!all.length) items = [{ tag: '', name: '当前尚未上传参考素材，请先在上方添加图片或视频', url: '', off: true }];
  else if (!items.length) { hideRefPop(); return; }
  refPopState.el = ta; refPopState.at = at; refPopState.items = items; refPopState.idx = 0;
  renderRefPop();
}

function pickRefItem(i) {
  const it = refPopState.items[i], ta = refPopState.el;
  if (!it || it.off || !ta) return;
  const at = refPopState.at, pos = ta.selectionStart ?? ta.value.length;
  const txt = ta.value.slice(0, at) + it.tag + ' ' + ta.value.slice(pos);
  hideRefPop();
  if (ta.id === 'bVidPrompt' || ta.id === 'pVidPrompt') syncVidField('prompt', txt);
  else if (ta.id === 'bSwapEditPrompt' || ta.id === 'pSwapCustomPrompt') syncSwapField('customPrompt', txt);
  else if (ta.id === 'bImgPrompt' || ta.id === 'pImgPrompt') syncImgField('prompt', txt);
  else ta.value = txt;
  ta.focus();
  const np = at + it.tag.length + 1;
  ta.setSelectionRange(np, np);
}

function bindRefAutocomplete(ta) {
  if (!ta) return;
  ta.addEventListener('input', () => updateRefPop(ta));
  ta.addEventListener('click', () => updateRefPop(ta));
  ta.addEventListener('keydown', e => {
    const box = document.getElementById('refPop');
    if (!box?.classList.contains('show') || refPopState.el !== ta) return;
    if (refPopState.items[0]?.off) { if (e.key === 'Escape') { e.preventDefault(); hideRefPop(); } return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = refPopState.items.length;
      refPopState.idx = (refPopState.idx + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      renderRefPop();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault(); pickRefItem(refPopState.idx);
    } else if (e.key === 'Escape') {
      e.preventDefault(); hideRefPop();
    }
  });
  ta.addEventListener('blur', () => setTimeout(hideRefPop, 150));
}

function previewBySrc(src, name) {
  if (!src) return;
  document.getElementById('imgLightboxImg').src = src;
  document.getElementById('imgLightboxName').textContent = name || '';
  document.getElementById('imgLightbox').classList.add('show');
}

function thumbAttrs(url, name) {
  return `src="${esc(url)}" data-nm="${esc(name || '')}" onclick="event.stopPropagation();previewBySrc(this.src,this.dataset.nm)" title="点击查看大图"`;
}

function closePreview() {
  const box = document.getElementById('imgLightbox');
  if (!box || !box.classList.contains('show')) return;
  box.classList.remove('show');
  document.getElementById('imgLightboxImg').src = '';
}
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const mv = document.getElementById('stMediaViewer');
  if (mv && !mv.classList.contains('hidden')) { stCloseMediaViewer(); return; }
  const lb = document.getElementById('imgLightbox');
  if (lb?.classList.contains('show')) { closePreview(); return; }
  const openMasks = [...document.querySelectorAll('.mask.open, .jv-page-notice.open')];
  if (openMasks.length) {
    const mid = openMasks[openMasks.length - 1].id;
    if (mid === 'upNoticeModal' && typeof stCloseUpNotice === 'function') stCloseUpNotice();
    else if (mid === 'imgNoticeModal' && typeof stCloseImgNotice === 'function') stCloseImgNotice();
    else closeModal(mid);
  }
});

function renderSwapDrops() {
  const isEdit = state.swap.engine === 'viggle_edit';
  const rHtml = state.swap.roleUrl
    ? `<img class="drop-thumb" ${thumbAttrs(state.swap.roleUrl, state.swap.roleName)} /><span class="drop-replace" onclick="event.stopPropagation();pickFile('swapRole')">更换</span><div style="font-size:12px;font-weight:600;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(state.swap.roleName)}</div>`
    : (isEdit
        ? `<div class="swatch" style="background:#7C3AED;">关键帧</div><div style="font-size:13px;font-weight:600;">编辑参考图 #1</div><div class="sub">修图后的关键帧</div>`
        : `<div class="swatch" style="background:#7C3AED;" data-i18n-key="badge.character">角色</div><div style="font-size:13px;font-weight:600;">新角色照片</div><div class="sub">正面全身 / 半身</div>`);
  const durStr = state.swap.vidMeta?.duration ? `${state.swap.vidMeta.width}×${state.swap.vidMeta.height} · ${state.swap.vidMeta.duration}s` : 'MP4 / MOV';
  const vHtml = state.swap.vidUrl
    ? `<video class="drop-thumb" src="${esc(state.swap.vidUrl)}" muted style="cursor:pointer;"></video><span class="drop-replace" onclick="event.stopPropagation();pickFile('swapVid')">更换</span><div style="font-size:12px;font-weight:600;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(state.swap.vidName)}</div><div class="sub mono">${durStr}</div>`
    : `<div class="swatch" style="background:#0EA5E9;">视频</div><div style="font-size:13px;font-weight:600;">${isEdit ? '待编辑原视频' : '原动作视频'}</div><div class="sub">MP4 / MOV</div>`;
  ['bSwapRoleDrop', 'pSwapRoleDrop'].forEach(id => { const el = document.getElementById(id); if (el) { el.innerHTML = rHtml; el.classList.toggle('filled', !!state.swap.roleUrl); } });
  ['bSwapVidDrop', 'pSwapVidDrop'].forEach(id => { const el = document.getElementById(id); if (el) { el.innerHTML = vHtml; el.classList.toggle('filled', !!state.swap.vidUrl); } });
  updateStepSummaries();
}

function renderSwapExtraList() {
  const isRemake = state.swap.engine === 'viggle_swap' || state.swap.engine === 'viggle_edit';
  const html = state.swap.extraRefs.map((x, i) => `
    <div class="ref-chip">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;">
        <img ${thumbAttrs(x.url, x.name)} /><span class="badge b-blue mono">${isRemake ? 'Ref #' + (i + 2) : '&lt;Picture ' + (i + 2) + '&gt;'}</span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(x.name)}</span>
      </div>
      <button class="btn btn-sm" onclick="state.swap.extraRefs.splice(${i},1);renderSwapExtraList();updateCli()">×</button>
    </div>`).join('');
  ['bSwapExtraList', 'pSwapExtraList'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = html;
  });
  updateSwapPinsHint();
  updateStepSummaries();
}

function renderVidDrops() {
  const sHtml = state.video.singleUrl
    ? `<img class="drop-thumb" ${thumbAttrs(state.video.singleUrl, state.video.singleName)} /><span class="drop-replace" onclick="event.stopPropagation();pickFile('vidSingle')">更换</span><div style="display:flex;align-items:center;gap:8px;width:100%;justify-content:space-between;"><span style="font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(state.video.singleName)}</span><button class="btn btn-sm" onclick="event.stopPropagation();state.video.singlePath='';state.video.singleUrl='';state.video.singleName='';renderVidDrops();updateCli()">清除</button></div>`
    : `<div style="font-size:13px;font-weight:600;">拖入一张首帧图（可选）</div><div class="sub">不传图就是纯文字生成有声视频</div>`;
  ['bVidRefDrop', 'pVidRefDrop'].forEach(id => { const el = document.getElementById(id); el.innerHTML = sHtml; el.classList.toggle('filled', !!state.video.singleUrl); });

  const fHtml = state.video.firstUrl
    ? `<img class="drop-thumb" ${thumbAttrs(state.video.firstUrl, state.video.firstName)} /><span class="drop-replace" onclick="event.stopPropagation();pickFile('vidFirst')">更换</span><div style="display:flex;align-items:center;gap:6px;width:100%;justify-content:space-between;"><span style="font-size:11.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">首帧：<span data-i18n-skip>${esc(state.video.firstName)}</span></span><button type="button" class="btn btn-sm" onclick="event.stopPropagation();state.video.firstPath='';state.video.firstUrl='';state.video.firstName='';renderVidDrops();updateCli()">清除</button></div>`
    : `<div style="font-weight:600;">起始首帧图</div><div class="sub">画面起点</div>`;
  const lHtml = state.video.lastUrl
    ? `<img class="drop-thumb" ${thumbAttrs(state.video.lastUrl, state.video.lastName)} /><span class="drop-replace" onclick="event.stopPropagation();pickFile('vidLast')">更换</span><div style="display:flex;align-items:center;gap:6px;width:100%;justify-content:space-between;"><span style="font-size:11.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">尾帧：<span data-i18n-skip>${esc(state.video.lastName)}</span></span><button type="button" class="btn btn-sm" onclick="event.stopPropagation();state.video.lastPath='';state.video.lastUrl='';state.video.lastName='';renderVidDrops();updateCli()">清除</button></div>`
    : `<div style="font-weight:600;">结束尾帧图</div><div class="sub">画面终点</div>`;
  ['bVidFirstDrop', 'pVidFirstDrop'].forEach(id => { const el = document.getElementById(id); el.innerHTML = fHtml; el.classList.toggle('filled', !!state.video.firstUrl); });
  ['bVidLastDrop', 'pVidLastDrop'].forEach(id => { const el = document.getElementById(id); el.innerHTML = lHtml; el.classList.toggle('filled', !!state.video.lastUrl); });
  refreshCompatibilitySelects();
  updateStepSummaries();
}

function renderVidMultiList() {
  let pIdx = 0, vIdx = 0, aIdx = 0;
  const html = state.video.multiItems.map((it, idx) => {
    let tag = '';
    if (it.media_type === 'video') tag = `<Video ${++vIdx}>`;
    else if (it.media_type === 'audio') tag = `<Audio ${++aIdx}>`;
    else tag = `<Picture ${++pIdx}>`;
    const thumb = it.media_type === 'image' ? `<img ${thumbAttrs(it.url, it.name)} />` : `<div class="swatch" style="background:${it.media_type==='video'?'#0EA5E9':'#7C3AED'};">${it.media_type==='video'?'视频':'音频'}</div>`;
    return `<div class="ref-chip">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;">${thumb}<span class="badge b-blue mono">${esc(tag)}</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(it.name)}</span></div>
      <button class="btn btn-sm" onclick="state.video.multiItems.splice(${idx},1);renderVidMultiList();updateCli()">×</button>
    </div>`;
  }).join('');
  document.getElementById('bVidMultiList').innerHTML = html;
  document.getElementById('pVidMultiList').innerHTML = html;
  updateStepSummaries();
}

function renderImgRefList() {
  const html = state.image.refs.map((x, i) => `
    <div class="ref-chip">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;">
        <img ${thumbAttrs(x.url, x.name)} /><span class="badge b-blue mono">&lt;Picture ${i+1}&gt;</span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-i18n-skip>${esc(x.name)}</span>
      </div>
      <button class="btn btn-sm" onclick="state.image.refs.splice(${i},1);renderImgRefList();updateCli()">×</button>
    </div>`).join('');
  document.getElementById('bImgRefList').innerHTML = html;
  document.getElementById('pImgRefList').innerHTML = html;
  updateStepSummaries();
}

/* ================= AI PROMPT ASSISTANTS ================= */
async function aiAnalyzeSwap(kind, btn) {
  const origTxt = btn ? I18n.sourceText(btn) : '';
  if (btn) { btn.disabled = true; btn.textContent = '识别中...'; }
  try {
    const body = kind === 'role' ? { role_image: state.swap.rolePath } : { guide_video: state.swap.vidPath };
    if (kind === 'role' && !state.swap.rolePath) throw new Error('请先上传角色参考图');
    if (kind === 'video' && !state.swap.vidPath) throw new Error('请先上传原动作视频');
    const res = await apiJson('/api/analyze-media', { method: 'POST', body: JSON.stringify(body) });
    if (kind === 'role') {
      syncSwapField('role', res.role_desc || '');
      if (res.char_type) setSwapCharType(res.char_type);
      syncSwapField('turn', !!res.is_turnaround);
      toast(res.crop_warning || 'AI 已识别角色外观');
    } else {
      syncSwapField('target', res.target_desc || '');
      stSetText('bSwapShotNote', res.shot_note || '');
      toast(res.shot_note || 'AI 已分析原视频主体');
    }
  } catch (err) {
    toast(err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = origTxt; }
  }
}

async function aiPolishSwap(btn) {
  const raw = state.swap.customPrompt || state.swap.roleDesc;
  if (!raw.trim()) return toast('请先输入或识别新角色特征');
  const orig = I18n.sourceText(btn);
  btn.disabled = true; btn.textContent = '扩写中...';
  try {
    // 新人物替换页以 state.swap.adv 为唯一数据源；先同步控件值，再读参数，
    // 不再读取重构后已删除的旧控件 pSwapStyle / psKeepBg / psBlur。
    if (typeof swSyncAll === 'function') swSyncAll();
    const a = state.swap.adv || {};
    const res = await apiJson('/api/polish-prompt', {
      method: 'POST',
      body: JSON.stringify({
        mode: 'swap',
        raw_text: raw,
        target_desc: state.swap.target,
        char_type: state.swap.charType,
        prompt_style: a.prompt_style || 'concise',
        is_turnaround: state.swap.isTurnaround,
        keep_bg: a.keep_bg !== false,
        blur_mode: a.blur_mode || 'none',
        extra_ref_count: state.swap.extraRefs.length
      })
    });
    rememberPrompt('swap', state.swap.customPrompt || '');
    syncSwapField('customPrompt', res.prompt);
    captureDraftPrompt('swap', res.prompt, 'ai');
    toast('AI 已生成完整人物替换提示词');
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; btn.textContent = orig; }
}

async function aiVideoPrompt(btn) {
  const orig = I18n.sourceText(btn);
  btn.disabled = true; btn.textContent = '生成中...';
  try {
    let imgs = [], otherRefs = [], frameRole = '';
    if (state.video.submode === 'multiref') {
      imgs = state.video.multiItems.filter(x => x.media_type === 'image').map(x => x.path);
      let v = 0, a = 0;
      state.video.multiItems.forEach(x => { if (x.media_type === 'video') otherRefs.push(`<Video ${++v}>`); if (x.media_type === 'audio') otherRefs.push(`<Audio ${++a}>`); });
    } else if (state.video.submode === 'fl2va') {
      if (state.video.firstPath) imgs.push(state.video.firstPath);
      if (state.video.lastPath) imgs.push(state.video.lastPath);
      if (imgs.length === 1) frameRole = state.video.firstPath ? 'first' : 'last';
    } else if (state.video.singlePath) {
      imgs = [state.video.singlePath];
    }

    const rawPrompt = state.video.prompt || '';
    rememberPrompt('video', rawPrompt);
    let windowBeats = 1;
    if (rawPrompt.includes('||')) {
      windowBeats = Math.max(1, rawPrompt.split('||').map(s => s.trim()).filter(Boolean).length);
    } else if (mode === 'pro' && document.getElementById('stWinMode')?.value === 'manual') {
      const totalF = secToFrames(state.video.seconds || 5);
      const wf = Number(document.getElementById('stWinF')?.value || 141);
      const wo = Number(document.getElementById('stWinO')?.value || 39);
      if (totalF > wf) {
        windowBeats = 1 + Math.ceil((totalF - wf) / Math.max(17, wf - wo));
      }
    }

    let res;
    if (imgs.length > 0) {
      res = await apiJson('/api/ai-write-prompt', {
        method: 'POST',
        body: JSON.stringify({
          mode: state.video.submode === 'multiref' ? 'video_multiref' : (state.video.submode === 'fl2va' ? 'video_fl2va' : 'video_standard'),
          images: imgs, frame_role: frameRole, other_refs: otherRefs, user_text: rawPrompt,
          seconds: state.video.seconds || 5, window_beats: windowBeats
        })
      });
    } else {
      res = await apiJson('/api/polish-prompt', {
        method: 'POST',
        body: JSON.stringify({
          mode: state.video.submode === 'multiref' ? 'video_multiref' : 'video_base',
          raw_text: rawPrompt, seconds: state.video.seconds || 5, window_beats: windowBeats
        })
      });
    }
    syncVidField('prompt', res.prompt);
    captureDraftPrompt('video', res.prompt, 'ai');
    const outBeats = Number(res.window_beats || 1);
    toast(outBeats >= 2
      ? `AI 已按 ${outBeats} 段 || 分段写入提示词`
      : `AI 提示词已写入（${state.video.seconds || 5}s 单次整段节奏）`);
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; btn.textContent = orig; }
}

async function aiImagePrompt(btn) {
  const orig = I18n.sourceText(btn);
  btn.disabled = true; btn.textContent = '生成中...';
  const beforeImage = state.image.prompt || '';
  try {
    let res;
    if (state.image.refs.length > 0) {
      res = await apiJson('/api/ai-write-prompt', {
        method: 'POST',
        body: JSON.stringify({ mode: 'image', images: state.image.refs.map(x => x.path), user_text: state.image.prompt })
      });
    } else {
      res = await apiJson('/api/polish-prompt', {
        method: 'POST',
        body: JSON.stringify({ mode: 'image', raw_text: state.image.prompt })
      });
    }
    rememberPrompt('image', beforeImage);
    syncImgField('prompt', res.prompt);
    captureDraftPrompt('image', res.prompt, 'ai');
    toast('AI 摄影提示词已写入');
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; btn.textContent = orig; }
}

function insertCutSymbol() {
  syncVidField('prompt', (state.video.prompt ? state.video.prompt.trimEnd() + '\n|| ' : '第一段画面描述...\n|| 第二段画面描述...'));
}
function fillVidTemplate() {
  syncVidField('prompt', 'integrated_multimodal_description:\n[Shot 1] Medium cinematic tracking shot, ...\n\noverall_soundscape:\nNatural ambient environment sounds and crisp physical foley.\n\nnon_diegetic_music:\nN/A');
}
function fillImgTemplate() {
  syncImgField('prompt', 'Medium close-up studio editorial portrait, shot on 35mm lens f/1.8, soft natural window side lighting, crisp fabric weave and natural skin pores, subtle film grain.');
}

/* ================= RECIPES & COMFYUI EXTRACTOR ================= */
function showRecipeHover(id) {
  const tip = document.getElementById('recipeHoverTip');
  if (!tip) return;
  if (!id) {
    const active = recipes.find(x => x.id === activeRecipeId);
    if (active) {
      tip.innerHTML = `<strong>当前流派 · ${esc(active.builtin ? active.name : I18n.protect(active.name))}：</strong>${esc(active.desc || '')}`;
    } else if (state.video.proCustomized) {
      tip.innerHTML = `<strong>手动调参模式：</strong>当前未使用预设流派，防呆引擎正在实时拦截采样器 / LoRA / CFG / 分段等参数冲突。`;
    } else {
      tip.innerHTML = `<strong>自动省心模式：</strong>按当前硬件与子模式自动匹配最佳底座与 LoRA；鼠标悬停上方 6 张卡片可查看各流派详情。`;
    }
    return;
  }
  if (id === '__auto__') {
    tip.innerHTML = `<strong>自动 / 重置默认：</strong>清空所有手动残留（Sigmas / Warmup / DWD / Shift），回到省心自动匹配与显存防爆状态。`;
    return;
  }
  const r = recipes.find(x => x.id === id);
  if (r) {
    tip.innerHTML = `<strong>${esc(r.builtin ? r.name : I18n.protect(r.name))}：</strong>${esc(r.desc || '')}`;
  }
}

function renderRecipePills() {
  const row = document.getElementById('recipePillRow');
  const builtins = recipes.filter(r => r.builtin);
  const customs = recipes.filter(r => !r.builtin);
  if (row) {
    const cards = builtins.map(r => {
      const title = r.short_name || r.name;
      const sub = r.short_sub || r.badge || '';
      const isAct = activeRecipeId === r.id;
      return `<button class="rcard ${isAct ? 'active' : ''}" title="${esc((r.name || '') + '：' + (r.desc || ''))}"
        onmouseenter="showRecipeHover('${esc(r.id)}')" onfocus="showRecipeHover('${esc(r.id)}')" onmouseleave="showRecipeHover('')"
        onclick="applyRecipe('${esc(r.id)}')">
        <div class="rcard-top"><span class="rcard-t">${esc(title)}</span>${r.badge ? `<span class="rcard-tag">${esc(r.badge)}</span>` : ''}</div>
        <div class="rcard-s">${esc(sub)}</div>
      </button>`;
    });
    const isAutoAct = !activeRecipeId;
    cards.push(`<button class="rcard ${isAutoAct ? 'active' : ''}" title="清空全部自定义残留，恢复自动推荐配置"
      onmouseenter="showRecipeHover('__auto__')" onfocus="showRecipeHover('__auto__')" onmouseleave="showRecipeHover('')"
      onclick="resetVideoToAuto()">
      <div class="rcard-top"><span class="rcard-t">${state.video.proCustomized ? '手动调参中' : '自动默认'}</span><span class="rcard-tag">重置</span></div>
      <div class="rcard-s">清空残留 · 省心防爆</div>
    </button>`);
    row.innerHTML = cards.join('');
  }
  const custWrap = document.getElementById('customRecipeWrap');
  const custSel = document.getElementById('customRecipeSel');
  if (custWrap && custSel) {
    custWrap.classList.toggle('hidden', customs.length === 0);
    custSel.innerHTML = `<option value="">选择已保存的自定义 / ComfyUI 配方 (${customs.length})...</option>` +
      customs.map(r => `<option value="${esc(r.id)}" data-i18n-skip>${esc(r.name)}</option>`).join('');
    if (customs.some(r => r.id === activeRecipeId)) custSel.value = activeRecipeId;
  }
  showRecipeHover('');
  syncBeginnerRecipeSelect();
}

function deleteSelectedCustomRecipe() {
  const id = document.getElementById('customRecipeSel')?.value;
  if (!id) return toast('请先在下拉菜单选择要删除的自定义配方');
  deleteRecipe(id);
}

