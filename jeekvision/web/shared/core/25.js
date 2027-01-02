function stMediaFloatOutside(e) {
  const fl = document.getElementById('stMediaFloat');
  if (!fl) return;
  if (fl.contains(e.target) || e.target.closest?.('.st-media-more')) return;
  stToggleMediaFloat();
}
function stRenderMediaFloat() {
  const fl = document.getElementById('stMediaFloat'); if (!fl) return;
  const gridId = 'stMediaFloatGrid';
  const used = stUsedPaths();
  fl.innerHTML = `<div class="st-media-float-hd"><span>全部媒体 · ${stMedia.length} 项 · 点格子加入素材库</span><button type="button" class="st-btn" onclick="stToggleMediaFloat()" title="收起面板">收起</button></div><div class="st-media-float-grid" id="${gridId}"></div>`;
  const grid = document.getElementById(gridId);
  grid.innerHTML = stMedia.length ? stMedia.map((m, i) => {
    const thumb = m.media_type === 'audio' ? `<div class="st-audio-art">${ST_AUDIO_WAVE}</div>` : `<img src="${esc(stThumbUrl(m))}" alt="" />`;
    return `<div class="st-media-item${used.has(m.path) ? ' used' : ''}" data-mi="${i}" draggable="true" ondragstart="stMediaDragStart(event,${i},this)" ondragover="stMediaDragOver(event,this)" ondrop="stMediaDrop(event,${i})" ondragend="stMediaDragEnd()" onmouseenter="stPreviewMedia(this,${i},true)" onmouseleave="stPreviewMedia(this,${i},false)" onclick="stAddMediaToSlot(${i})" data-tip="点击加入素材库 · 拖动调整顺序" title="${esc(m.name || '')} · 拖动调整顺序">${thumb}<span class="st-media-typ">${esc(m.name || '')}</span><button type="button" class="st-media-x" data-tip="移除" onclick="event.stopPropagation();stRemoveMedia(${i})">×</button></div>`;
  }).join('') : '<div class="st-hint" style="grid-column:1/-1;">还没有媒体，先导入图片/视频/音频</div>';
}
async function stRemoveMedia(i) {
  const m = stMedia[i]; if (!m) return;
  try {
    const res = await apiJson('/api/media/remove', { method: 'POST', body: JSON.stringify({ path: m.path }) });
    const removed = new Set((res.deleted && res.deleted.length) ? res.deleted : [m.path]);
    stCloseFloatPreview();
    for (let k = stMedia.length - 1; k >= 0; k--) {
      if (removed.has(stMedia[k].path)) stMedia.splice(k, 1);
    }
    stSaveMediaOrder();
    for (const kind of ['image', 'video', 'audio']) {
      stSlots[kind] = stSlots[kind].filter(x => !removed.has(x.path));
    }
    // 预处理图是独立缓存文件，原素材移除时后端会连带删除；这里同步清掉生图页的引用。
    if (Array.isArray(state.image?.refs)) {
      state.image.refs = state.image.refs.filter(x => !removed.has(x.path));
      stRenderImgRefs?.();
    }
    stRenderMedia();
    stRenderMediaFloat?.();
    stRenderImgMedia();
    stRenderSlots();
    stSyncSlotsToState();
    toast('已从媒体库移除并删除缓存文件');
  } catch (err) {
    toast(`移除失败：${err.message || err}`);
  }
}

async function stClearMedia(scope) {
  const isImg = scope === 'image';
  const ok = await jvConfirm(
    I18n.t(isImg ? 'media.clearImagesTitle' : 'media.clearMediaTitle'),
    I18n.t(isImg ? 'media.clearImagesDesc' : 'media.clearMediaDesc'),
    I18n.t(isImg ? 'media.clearImages' : 'media.clearMedia'),
    I18n.t('media.clearCancel')
  );
  if (!ok) return;
  try {
    const res = await apiJson('/api/media/clear', {
      method: 'POST',
      body: JSON.stringify({ media_type: isImg ? 'image' : '' })
    });
    const gone = new Set((res.deleted || []).filter(x => typeof x === 'string'));
    const match = m => !isImg || m.media_type === 'image' || gone.has(m.path);
    stCloseFloatPreview();
    for (let k = stMedia.length - 1; k >= 0; k--) if (match(stMedia[k])) stMedia.splice(k, 1);
    stSaveMediaOrder();
    for (const kind of ['image', 'video', 'audio']) {
      stSlots[kind] = stSlots[kind].filter(x => !gone.has(x.path) && !(isImg && kind === 'image'));
    }
    if (Array.isArray(state.image?.refs)) {
      state.image.refs = isImg ? [] : state.image.refs.filter(x => !gone.has(x.path));
      stRenderImgRefs?.();
    }
    if (Array.isArray(stShotWorkbench)) {
      stShotWorkbench.forEach(w => {
        const ms = w?.modeSlots;
        if (!ms) return;
        ['ref', 'fl'].forEach(mode => {
          ['image', 'video', 'audio'].forEach(kind => {
            if (!Array.isArray(ms[mode]?.[kind])) return;
            ms[mode][kind] = ms[mode][kind].filter(x => !gone.has(x?.path) && !(isImg && kind === 'image'));
          });
        });
      });
    }
    stRenderMedia();
    stRenderMediaFloat?.();
    stRenderImgMedia();
    stRenderSlots();
    stSyncSlotsToState();
    wfPersistTemp?.();
    toast(I18n.t(isImg ? 'media.clearImagesDone' : 'media.clearMediaDone'));
  } catch (err) {
    toast(`${I18n.t(isImg ? 'media.clearImages' : 'media.clearMedia')}失败：${err.message || err}`);
  }
}

let _stAudioPlayTimer = null, _stPreviewHideTimer = null;
function stCloseFloatPreview() {
  clearTimeout(_stAudioPlayTimer); _stAudioPlayTimer = null;
  clearTimeout(_stPreviewHideTimer); _stPreviewHideTimer = null;
  const p = document.getElementById('stFloatPreview');
  if (p) { p.querySelectorAll('audio,video').forEach(el => { try { el.pause(); } catch {} }); p.remove(); }
}
function stPreviewMedia(el, i, show, videoSound) {
  if (_stMediaDragging) return;  // 拖拽排序期间不弹悬停预览，避免浮窗挡住落点
  if (!show) {
    // 延迟移除：让鼠标有机会从格子移到浮窗上操作播放器。
    clearTimeout(_stAudioPlayTimer); _stAudioPlayTimer = null;
    clearTimeout(_stPreviewHideTimer);
    _stPreviewHideTimer = setTimeout(stCloseFloatPreview, 260);
    return;
  }
  clearTimeout(_stAudioPlayTimer); _stAudioPlayTimer = null;
  clearTimeout(_stPreviewHideTimer); _stPreviewHideTimer = null;
  const old = document.getElementById('stFloatPreview'); if (old) old.remove();
  const m = stMedia[i]; if (!m) return;
  const d = document.createElement('div');
  d.id = 'stFloatPreview';
  // 大预览长边封顶 550（即使窗口最大化），只占缩略图旁边，不盖住鼠标指向的图。
  d.style.cssText = 'position:fixed;z-index:300;pointer-events:none;max-width:550px;max-height:80vh;background:#fff;border-radius:10px;box-shadow:0 12px 40px rgba(30,24,51,.3);padding:5px;';
  const inner = 'max-width:540px;max-height:min(540px,78vh);display:block;';
  if (m.media_type === 'audio') {
    // 音频：静态波形装饰 + 播放器；悬停 1 秒后才播放，鼠标掠过不发声。
    d.style.pointerEvents = 'auto';
    d.innerHTML = `<div class="st-float-audio"><div class="wave">${ST_AUDIO_WAVE}</div><audio controls preload="metadata" src="${esc(m.url)}"></audio><div class="cap">${esc(m.name)}</div></div>`;
  } else if (m.media_type === 'video') {
    // 视频：左上叠加文件名与真实分辨率（元数据就绪后回填）。
    d.innerHTML = `<div class="st-float-cap"><span class="nm">${esc(m.name || '')}</span><span class="res">—</span></div>`
      + `<video src="${esc(m.url)}" controls autoplay muted style="${inner}"></video>`;
    const v = d.querySelector('video');
    const fill = () => {
      if (!v?.videoWidth) return;
      const r = d.querySelector('.st-float-cap .res');
      if (r) r.textContent = `${v.videoWidth}×${v.videoHeight}`;
    };
    if (v?.readyState >= 1) fill(); else v?.addEventListener('loadedmetadata', fill, { once: true });
    if (videoSound) {
      // 超分页资产库快选：悬停后延迟 1 秒取消静音播放，鼠标掠过不发声。
      d.style.pointerEvents = 'auto';
      _stAudioPlayTimer = setTimeout(() => { stPlayVideoUnmuted(v); _stAudioPlayTimer = null; }, 1000);
    }
  } else {
    // 图片：左上叠加文件名与真实分辨率（图片解码后回填）。
    d.innerHTML = `<div class="st-float-cap"><span class="nm">${esc(m.name || '')}</span><span class="res">—</span></div>`
      + `<img src="${esc(m.url)}" style="${inner}" />`;
    const im = d.querySelector('img');
    const fill = () => {
      if (!im?.naturalWidth) return;
      const r = d.querySelector('.st-float-cap .res');
      if (r) r.textContent = `${im.naturalWidth}×${im.naturalHeight}`;
    };
    if (im?.complete && im.naturalWidth) fill(); else im?.addEventListener('load', fill, { once: true });
  }
  document.body.appendChild(d);
  d.addEventListener('mouseenter', () => { clearTimeout(_stPreviewHideTimer); _stPreviewHideTimer = null; });
  d.addEventListener('mouseleave', () => { clearTimeout(_stPreviewHideTimer); _stPreviewHideTimer = setTimeout(stCloseFloatPreview, 260); });
  if (m.media_type === 'audio') {
    const audio = d.querySelector('audio');
    if (audio) _stAudioPlayTimer = setTimeout(() => { audio.play().catch(() => {}); _stAudioPlayTimer = null; }, 1000);
  }
  // 躲避策略：优先缩略图右侧（竖版图也从右边出现，不挡鼠标），右侧放不下再左侧，最后才上下。
  const rect = (el && el.getBoundingClientRect) ? el.getBoundingClientRect() : (event?.currentTarget?.getBoundingClientRect?.());
  if (rect) {
    const pw = d.offsetWidth, ph = d.offsetHeight, gap = 12, pad = 8;
    const vw = window.innerWidth, vh = window.innerHeight;
    let left, top;
    const rightSpace = vw - rect.right - gap - pad;
    const leftSpace = rect.left - gap - pad;
    if (rightSpace >= pw) {                       // 右侧够宽 → 出现于右边（首选）
      left = rect.right + gap;
      top = rect.top;
    } else if (leftSpace >= pw) {                 // 右侧不够 → 出现于左边
      left = rect.left - pw - gap;
      top = rect.top;
    } else {                                       // 左右都不够 → 上下躲避
      left = rect.left + rect.width / 2 - pw / 2;
      top = rect.top - ph - gap;
      if (top < pad) top = rect.bottom + gap;
    }
    left = Math.max(pad, Math.min(left, vw - pw - pad));
    top = Math.max(pad, Math.min(top, vh - ph - pad));
    d.style.left = Math.round(left) + 'px';
    d.style.top = Math.round(top) + 'px';
  }
}

async function stAddMediaToSlot(i) {
  const m = stMedia[i]; if (!m) return;
  const common = stCommonOn();
  if (!common && stRefMode === 'fl' && m.media_type !== 'image') return toast('首尾帧模式只支持图片素材');
  const arr = common ? stCommonSlots[m.media_type] : stSlots[m.media_type];
  const cap = common ? stCommonBase[m.media_type] : stCapFor(m.media_type);
  if (arr.length >= cap) return toast(`${common ? '公共' : ''}${m.media_type === 'image' ? '图片' : m.media_type === 'video' ? '视频' : '音频'}参考槽已满（${cap}）`);
  if (m._prepping) return toast('正在处理这张图片，请稍候');
  let slotItem = { path: m.path, url: m.url, name: m.name, w: m.w || 0, h: m.h || 0, srcPath: m.path, srcUrl: m.url };
  // 图片参考先按视频页预处理参数缩放对齐，避免 4K 原图直接吃显存。
  if (m.media_type === 'image') {
    const s = stImgPrepSettings('vid');
    m._prepping = true;
    const btn = document.querySelectorAll('#stMediaStrip .st-media-item')[i];
    if (btn) btn.classList.add('prepping');
    try {
      const blob = await stPrepImageBlob(m, s);
      const fd = new FormData();
      fd.append('scope', 'prep');
      fd.append('src', m.path || '');
      fd.append('file', blob, (m.name || 'ref').replace(/\.[^.]+$/, '') + '_prep.png');
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const res = await resp.json();
      if (!resp.ok) throw new Error(res.detail || '上传失败');
      const meta = blob._prepMeta || {};
      slotItem = { path: res.path, url: res.url, name: res.orig_name || m.name, w: meta.w || 0, h: meta.h || 0,
        srcPath: m.path, srcUrl: m.url, srcW: meta.srcW, srcH: meta.srcH, prepSig: meta.sig };
    } catch (e) { toast('参考图预处理失败，改用原图：' + e.message); }
    finally { m._prepping = false; if (btn) btn.classList.remove('prepping'); }
    if (slotItem.w && slotItem.h && stRefMode === 'fl' && document.getElementById('stFirstFrameRatio')?.checked) stOnFirstFrameRatio();
  }
  arr.push(slotItem);
  // 该文件此前若被判过丢失（删除后又重新导入），清缓存让它重新探测，避免误报。
  if (slotItem.url && typeof _stFileAlive !== 'undefined') _stFileAlive.delete(slotItem.url);
  // 首帧图像比例需要首图宽高：异步探测后回填（本地 URL 立即可读）。
  if (m.media_type === 'image' && !slotItem.w && !slotItem.h && m.url) {
    const probe = new Image();
    probe.onload = () => {
      slotItem.w = probe.naturalWidth; slotItem.h = probe.naturalHeight;
      m.w = slotItem.w; m.h = slotItem.h;
      if (stRefMode === 'fl' && document.getElementById('stFirstFrameRatio')?.checked) stOnFirstFrameRatio();
    };
    probe.src = m.url;
  }
  stRenderSlots();
  if (common) {
    stPersistCommonSlots();
  } else {
    stSyncSlotsToState();
    stSaveWorkbench(state.video.activeShot || 0);
  }
  stRenderMediaFloat?.();
  const label = stRefMode === 'fl' && m.media_type === 'image'
    ? (arr.length === 1 ? '首帧' : '尾帧')
    : `<${m.media_type === 'image' ? 'Picture' : m.media_type === 'video' ? 'Video' : 'Audio'} ${arr.length}>`;
  toast(`已加入${common ? '公共' : ''}${stRefMode === 'fl' ? '首尾帧' : '参考'}槽 ${label}`);
}

function stRemoveSlot(kind, i) {
  stSlots[kind].splice(i, 1);
  stRenderSlots();
  stSyncSlotsToState();
  stSaveWorkbench(state.video.activeShot || 0);
  stRenderMediaFloat?.();
}

function stCapFor(kind) {
  if (stRefMode === 'fl') return kind === 'image' ? 2 : 0;
  return stSlotCaps[kind] || ST_CAP_RANGE[kind].base;   // 基础九宫格 + 用户通过 +/− 扩展的格子
}

function stSetRefMode(mode) {
  if (!['fl', 'ref'].includes(mode)) return;
  if (mode === 'fl' && typeof stPinDisable === 'function') stPinDisable();
  const i = state.video.activeShot || 0;
  // 切换模式不清空：把当前模式素材存进工作台，再恢复目标模式各自的素材。
  stEnsureWorkbench(i + 1);
  const w = stShotWorkbench[i];
  w.modeSlots[stRefMode] = stCloneSlots();
  stRefMode = mode;
  w.refMode = mode;
  const src = w.modeSlots[mode] || { image: [], video: [], audio: [] };
  stSlots.image = (src.image || []).map(x => ({ ...x }));
  stSlots.video = (src.video || []).map(x => ({ ...x }));
  stSlots.audio = (src.audio || []).map(x => ({ ...x }));
  stPersistWorkbench();
  document.querySelectorAll('#stRefModes .st-ref-mode').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  const hint = document.getElementById('stRefModeHint');
  if (hint) hint.textContent = mode === 'fl' ? '首尾帧：可只放首帧或尾帧' : '不添加任何素材即为文生视频';
  const flOpt = document.getElementById('stFlOptions');
  if (flOpt) flOpt.classList.toggle('hidden', mode !== 'fl');
  stRenderSlots();
  stOnFirstFrameRatio();
  stSyncSlotsToState();
}

// 首帧图像比例：按首图宽高比 + 上方分辨率档位（百万像素）算尺寸；自定义宽高失效。
function stOnFirstFrameRatio() {
  const on = document.getElementById('stFirstFrameRatio')?.checked === true && stRefMode === 'fl';
  const wEl = document.getElementById('stWidth'), hEl = document.getElementById('stHeight');
  const mpEl = document.getElementById('stMp');
  if (wEl) wEl.disabled = on;
  if (hEl) hEl.disabled = on;
  if (mpEl) mpEl.disabled = on;
  if (on) {
    const first = stSlots.image[0];
    if (first?.w && first?.h) {
      const mp = Number(document.getElementById('stMp')?.value || 0.98);
      const scale = Math.sqrt(mp * 1e6 / (first.w * first.h));
      const w = stSnap32(first.w * scale, true);
      const h = stSnap32(first.h * scale, true);
      if (wEl) wEl.value = String(w);
      if (hEl) hEl.value = String(h);
    }
  }
  stOnCanvas();
}

/* 提示词真正引用的素材编号（按类型分组）。红光只由「引用 + 槽位是否为空」决定，
   与素材是否仍在媒体库无关，避免未被引用的格子误报、被引用的空格子漏报。 */
function stPromptRefSet() {
  const rich = document.getElementById('stPromptRich');
  const out = { image: new Set(), video: new Set(), audio: new Set() };
  if (!rich) return out;
  const map = { Picture: 'image', Video: 'video', Audio: 'audio' };
  const re = /<(Picture|Video|Audio)\s*(\d+)>/gi;
  let m;
  while ((m = re.exec(rich.textContent || '')) !== null) {
    const kind = map[m[1]];
    if (kind) out[kind].add(Number(m[2]));
  }
  return out;
}
// 不重建槽位 DOM 的轻量刷新：输入/粘贴后即时同步红光，不打断正在输入的光标。
function stMarkMissingSlots() {
  // 公共素材模式：主格子显示的是公共素材，不参与提示词 @ 引用，清掉红光/绿标后返回。
  if (typeof stCommonOn === 'function' && stCommonOn()) {
    ['stImgSlots','stVidSlots','stAudSlots'].forEach(id => {
      const box = document.getElementById(id); if (!box) return;
      [...box.children].filter(c => c.classList?.contains('st-slot')).forEach(el => {
        el.classList.remove('st-missing', 'st-ref-used');
        const w = el.querySelector(':scope > .st-slot-missing'); if (w) w.remove();
      });
    });
    return;
  }
  const refs = stPromptRefSet();
  // 每个容器用 [kind, id, 起始序号] 描述；悬浮附加面板的格子从 base 起，序号要加偏移。
  const boxes = [['image','stImgSlots',0], ['image','stFlSlots',0], ['video','stVidSlots',0], ['audio','stAudSlots',0]];
  ST_EXTRA_KINDS.forEach(k => {
    const p = document.getElementById('stExtraPanel-' + k);
    if (p && !p.classList.contains('hidden')) boxes.push([k, 'stExtraPanelGrid-' + k, ST_CAP_RANGE[k].base]);
  });
  boxes.forEach(([kind, id, start]) => {
    const box = document.getElementById(id);
    if (!box) return;
    [...box.children].filter(c => c.classList?.contains('st-slot')).forEach((el, i) => {
      const n = start + i + 1;
      const missing = !el.classList.contains('filled') && refs[kind].has(n);
      el.classList.toggle('st-missing', missing);
      // 仅引用注入：输入/删除引用标记后即时同步绿色高亮（不重建 DOM）。
      el.classList.toggle('st-ref-used', stOnlyRefOn() && el.classList.contains('filled') && refs[kind].has(n));
      let w = el.querySelector(':scope > .st-slot-missing');
      if (missing && !w) {
        w = document.createElement('span');
        w.className = 'st-slot-missing';
        w.textContent = (window.I18n?.t) ? I18n.t('slot.missing') : '⚠️ 缺少素材';
        el.appendChild(w);
      } else if (!missing && w) w.remove();
    });
  });
}

const ST_SLOT_ICONS = {
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9" r="1.6"/><path d="M21 15l-5-5L5 20"/></svg>',
  video: '<svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10 9.2 15 12l-5 2.8z" fill="currentColor" stroke="none"/></svg>',
  audio: '<svg viewBox="0 0 24 24"><path d="M9 17V5l11-2v12"/><circle cx="6" cy="17.5" r="3"/><circle cx="17" cy="15.5" r="3"/></svg>'
};
/* 素材「有记录但文件丢失」检测：探测 item.url 是否真实可达。
   不用 path 是否在媒体库判定——预处理后的图会用新的上传 url，按 path 判会误报。
   别人工作流带来的 url 在本机 404 → 判定丢失，格子换成破图占位 + 闪烁红光 + ⚠️ 警告。 */
const _stFileAlive = new Map();   // url -> true/false（探测结果缓存，避免重复请求）
const ST_BROKEN_ICON = '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 4l18 16M8.5 9.5h.01"/><path d="M21 15l-5-5-4 4-2-2-5 6"/></svg>';
function stFileLost(item) {
  if (!item || !item.url) return false;
  return _stFileAlive.get(item.url) === false;
}
function stProbeSlotFiles() {
  const todo = [];
  for (const kind of ['image', 'video', 'audio']) {
    (stSlots[kind] || []).forEach((item, i) => {
      if (!item || !item.url) return;
      const url = item.url;
      if (!_stFileAlive.has(url)) {
        _stFileAlive.set(url, null);   // null = 探测中
        todo.push({ kind, i, url });
      }
    });
  }
  todo.forEach(({ url }) => {
    fetch(url, { method: 'HEAD', cache: 'no-store' })
      .then(r => _stFileAlive.set(url, !!r.ok))
      .catch(() => _stFileAlive.set(url, false))
      .finally(() => stApplyFileLostCells());
  });
}
// 探测回来后只改格子的丢失样式与占位，不整表重建（避免打断交互）。
function stApplyFileLostCells() {
  const boxes = [['image','stImgSlots',0], ['image','stFlSlots',0], ['video','stVidSlots',0], ['audio','stAudSlots',0]];
  ST_EXTRA_KINDS.forEach(k => {
    const p = document.getElementById('stExtraPanel-' + k);
    if (p && !p.classList.contains('hidden')) boxes.push([k, 'stExtraPanelGrid-' + k, ST_CAP_RANGE[k].base]);
  });
  boxes.forEach(([kind, id, start]) => {
    const box = document.getElementById(id);
    if (!box) return;
    [...box.children].filter(c => c.classList?.contains('st-slot')).forEach((el, i) => {
      const src = (typeof stCommonOn === 'function' && stCommonOn()) ? stCommonSlots
        : (stCommonActive() ? { image: stViewSlots('image'), video: stViewSlots('video'), audio: stViewSlots('audio') } : stSlots);
      const item = (src[kind] || [])[start + i];
      if (!item || !el.classList.contains('filled')) return;
      const lost = stFileLost(item);
      el.classList.toggle('st-filelost', lost);
      let ph = el.querySelector(':scope > .st-slot-broken');
      const realThumb = el.querySelector(':scope > img, :scope > .st-audio-art');
      if (lost) {
        if (realThumb) realThumb.style.display = 'none';
        if (!ph) {
          ph = document.createElement('span');
          ph.className = 'st-slot-broken';
          ph.innerHTML = ST_BROKEN_ICON + '<b>⚠️ 素材丢失</b>';
          el.insertBefore(ph, el.firstChild);
        }
      } else {
        if (ph) ph.remove();
        if (realThumb) realThumb.style.display = '';
      }
    });
  });
}
/* 单个素材格 HTML：主九宫格与悬浮附加面板共用，i 为全局序号（决定 <Picture N> 标签与引用号）。 */
function stSlotHtml(kind, i, bigFl, opt) {
  opt = opt || {};
  const fl = stRefMode === 'fl' && !opt.common;
  const types = { image: 'Picture', video: 'Video', audio: 'Audio' };
  const refs = stPromptRefSet();
  const item = (opt.slots || stSlots)[kind][i];
  // 公共投影格：橙色锁定、不可移除、不可被提示词引用高亮改动；其余保持原行为。
  const isProj = !!(item && item._common && !opt.common);
  const removeFn = opt.remove || 'stRemoveSlot';
  const viewerFn = opt.viewer || 'stOpenMediaViewer';
  const label = `<${types[kind]} ${i + 1}>`;
  const flName = i === 0 ? 'First frame' : 'Last frame';
  const emptyText = fl && bigFl ? flName : label;
  const Tk = k => (window.I18n?.t) ? window.I18n.t(k) : k;
  const tip = `${fl && bigFl ? flName : types[kind] + ' ' + (i + 1)}（${label}）${Tk('tip.slot.addHint')}`;
  if (!item) {
    const missing = !opt.common && refs[kind].has(i + 1);
    const warn = missing ? `<span class="st-slot-missing">⚠️ ${Tk('tip.slot.short')}</span>` : '';
    const mTip = missing ? ' ' + Tk('tip.slot.missing', { label }) : '';
    return `<div class="st-slot${missing ? ' st-missing' : ''}${fl && bigFl ? ' st-fl-slot' : ''}" data-tip="${esc(tip + mTip)}"><span class="st-slot-empty-ico">${ST_SLOT_ICONS[kind]}<b>${esc(emptyText)}</b></span>${warn}</div>`;
  }
  const lost = stFileLost(item);
  const thumb = kind === 'audio'
    ? `<div class="st-audio-art"${lost ? ' style="display:none"' : ''}>${ST_AUDIO_WAVE}</div>`
    : `<img src="${esc(stThumbUrl({ media_type: kind, url: item.url, name: item.name }))}" alt=""${lost ? ' style="display:none"' : ''} />`;
  const broken = lost ? `<span class="st-slot-broken">${ST_BROKEN_ICON}<b>⚠️ ${Tk('tip.slot.broken')}</b></span>` : '';
  const lostTip = lost ? Tk('tip.slot.lost') : '';
  const disp = (kind === 'image') ? stItemDispRes(item, 'vid') : null;
  const resTxt = disp ? `${Math.round(disp.w)}×${Math.round(disp.h)}` : '';
  const resHtml = resTxt ? `<span class="st-slot-res">${esc(resTxt)}</span>` : '';
  const pinned = !opt.common && !isProj && stPinState.enabled && !bigFl && stPinState.cards.some(c => !c.pending && c.path === item.path);
  const refUsed = !opt.common && !isProj && stOnlyRefOn() && !bigFl && refs[kind].has(i + 1);
  const projTip = isProj ? ' · 公共素材（各视频片段复用，只能在公共素材区修改或移除）' : '';
  const removeHtml = isProj ? '' : `<span class="st-slot-x" data-tip="移除该参考素材" onclick="event.stopPropagation();${removeFn}('${kind}',${i})">×</span>`;
  const viewerHtml = isProj
    ? `<span class="st-slot-filled-view" data-tip="点击查看大图" onclick="event.stopPropagation();stPreviewCommonMedia('${kind}',${i})"></span>`
    : `<span class="st-slot-filled-view" data-tip="点击查看大图" onclick="${viewerFn}('${kind}',${i})"></span>`;
  return `<div class="st-slot filled${isProj ? ' st-common-proj' : ''}${fl && bigFl ? ' st-fl-slot' : ''}${lost ? ' st-filelost' : ''}${pinned ? ' st-pinned' : ''}${refUsed ? ' st-ref-used' : ''}" data-tip="${esc(tip + ' · ' + item.name + (resTxt ? ' · ' + resTxt : '') + lostTip + projTip + (pinned ? ' · 已钉帧，可同时被提示词引用' : '') + (refUsed ? ' · 已被提示词引用，将注入' : ''))}">${broken}${thumb}${viewerHtml}<span class="st-slot-n">${esc(fl && bigFl ? flName : label)}</span>${resHtml}${removeHtml}</div>`;
}
function stRenderSlots() {
  if (typeof stPinReconcile === 'function') stPinReconcile();
  const common = typeof stCommonOn === 'function' && stCommonOn();
  const fl = stRefMode === 'fl' && !common;   // 公共素材模式不走首尾帧，始终三组九宫格
  // 首帧模式：显示两个等宽大格 + 比例开关，隐藏三组九宫格
  const imgGroup = document.getElementById('stImgGroup'), vidGroup = document.getElementById('stVidGroup'), audGroup = document.getElementById('stAudGroup'), flGroup = document.getElementById('stFlGroup');
  if (imgGroup) imgGroup.style.display = fl ? 'none' : '';
  if (vidGroup) vidGroup.style.display = fl ? 'none' : '';
  if (audGroup) audGroup.style.display = fl ? 'none' : '';
  if (flGroup) flGroup.classList.toggle('hidden', !fl);
  if (fl) {
    const flBox = document.getElementById('stFlSlots');
    if (flBox) flBox.innerHTML = [0, 1].map(i => stSlotHtml('image', i, true)).join('');
  } else {
    // 公共素材编辑视图：主格子渲染 stCommonSlots（1:1 同位置，仅配色不同）。
    // 视频片段视图（含开关关闭但已配置公共素材）：渲染「公共投影 + 自己的素材」，统一排号，
    //   公共投影格橙色锁定、不可移除；编号即全局编号，提示词/@菜单/下发 ref 共用同一套。
    let opt = {};
    if (common) {
      opt = { slots: stCommonSlots, common: true, remove: 'stRemoveCommonSlot', viewer: 'stOpenCommonMediaViewer' };
    } else if (stCommonActive()) {
      const vm = {};
      ST_EXTRA_KINDS.forEach(k => { vm[k] = stViewSlots(k); });
      // 视图含公共锁定格 + 自己的素材：普通格移除/预览必须把视图排号映射回本地索引。
      opt = { slots: vm, remove: 'stRemoveViewSlot', viewer: 'stOpenViewMediaViewer' };
    }
    [['image','stImgSlots'], ['video','stVidSlots'], ['audio','stAudSlots']].forEach(([kind, id]) => {
      const box = document.getElementById(id); if (!box) return;
      const base = common ? stCommonBase[kind] : ST_CAP_RANGE[kind].base;
      let html = '';
      for (let i = 0; i < base; i++) html += stSlotHtml(kind, i, false, opt);
      box.innerHTML = html;
    });
    if (!common) ST_EXTRA_KINDS.forEach(k => { if (typeof stRenderExtraPanel === 'function') stRenderExtraPanel(k); });
  }
  stMarkUsedMedia?.();
  if (typeof stRefreshPromptTags === 'function') stRefreshPromptTags();
  if (typeof stRenderCommonPromptCard === 'function') stRenderCommonPromptCard();
  if (typeof stProbeSlotFiles === 'function') stProbeSlotFiles();
}

/* ===== 公共素材（多视频片段共用的角色/声音） =====
   开关开启后素材库与提示词区切换为公共编辑视图；公共提示词 subject_definitions: 之后的内容
   在提交副本里注入每个视频片段的 subject_definitions: 之后，公共素材前置到每镜 ref，
   视频片段自身标签按公共素材数量偏移重编号。不改 state / 视频片段富文本 UI。 */
const ST_COMMON_ON_KEY = 'jvCommonOn';
const ST_COMMON_PROMPT_KEY = 'jvCommonPrompt';
const ST_COMMON_SLOTS_KEY = 'jvCommonSlots';
const stCommonBase = { image: 9, video: 3, audio: 3 };
const stCommonSlots = { image: [], video: [], audio: [] };
function stCommonOn() {
  const el = document.getElementById('stCommonOn');
  return !!(el && el.checked);
}
const ST_COMMON_PROMPT_DEFAULT = 'subject_definitions:\n<Subject N>可复用视频主体，由<Picture N>定义外形，<Video N>提供动态运动参考，<Audio N>绑定对应声效时序，确保跨帧特征稳定统一。';
function stOnCommonToggle() {
  const on = stCommonOn();
  try { localStorage.setItem(ST_COMMON_ON_KEY, on ? '1' : '0'); } catch (e) {}
  // 原地切换：素材库/提示词区整块背景变橘黄，标题改「公共」，格子1:1原位重渲染。无动画无覆盖层。
  const left = document.getElementById('stHubLeft'), right = document.getElementById('stHubRight');
  if (left) left.classList.toggle('st-common-mode', on);
  if (right) right.classList.toggle('st-common-mode', on);
  const hubTitle = document.getElementById('stHubTitle');
  if (hubTitle) hubTitle.textContent = on ? '公共素材库' : '素材库';
  const capIds = [['stImgCapText','参考图像'], ['stVidCapText','参考视频'], ['stAudCapText','参考音频']];
  capIds.forEach(([id, base]) => { const el = document.getElementById(id); if (el) el.textContent = on ? ('公共' + base) : base; });
  const pTitle = document.getElementById('stPromptTitleText');
  if (pTitle) pTitle.textContent = on ? '公共提示词输入区' : '提示词输入区';
  const rich = document.getElementById('stPromptRich'), commonTa = document.getElementById('stCommonPrompt');
  if (rich) rich.classList.toggle('hidden', on);
  if (commonTa) commonTa.classList.toggle('hidden', !on);
  // 互斥：开启公共素材自动关闭关键帧钉帧。
  if (on && typeof stPinDisable === 'function') stPinDisable();
  if (on && typeof stSetEditorWhich === 'function') stSetEditorWhich('common');
  if (typeof stRichUpdateButtons === 'function') stRichUpdateButtons();
  if (typeof stRenderSlots === 'function') stRenderSlots();
  if (typeof wfPersistTemp === 'function') wfPersistTemp();
}
/* 双编辑器上下文：公共提示词区与视频片段提示词区共用卡片化引擎，靠 which 区分。 */
let _stEditorWhich = 'shot';
function stSetEditorWhich(which) { _stEditorWhich = which === 'common' ? 'common' : 'shot'; }
function stEditorEl(which) {
  const w = which || _stEditorWhich;
  return document.getElementById(w === 'common' ? 'stCommonPrompt' : 'stPromptRich');
}
function stCommonPromptText() {
  const el = document.getElementById('stCommonPrompt');
  return el ? stPromptRichToText(el) : '';
}
// 从纯文本设置公共提示词（恢复/快照/重置用）：先写纯文本，再全量卡片化。
function stSetCommonPromptText(text) {
  const el = document.getElementById('stCommonPrompt');
  if (!el) return;
  el.textContent = String(text || '');
  stHighlightTags('common');
  stRenderCommonPromptCard();
  stRichRecord('common'); // 整体替换记为一条；_stRichApplying 时自动跳过
}
let _stCommonHighlightTimer = null;
function stOnCommonPromptInput(fromPaste = false) {
  stRichRecordDebounced('common'); // 撤销历史：连续打字合并为一条
  try { localStorage.setItem(ST_COMMON_PROMPT_KEY, stCommonPromptText()); } catch (e) {}
  // 与视频片段提示词一致：输入 @ 弹引用菜单；粘贴只当普通文本，不弹菜单。
  if (fromPaste) { stHideAtMenu(); }
  else { stDetectAtMenu('common'); }
  // 输入完整 <Picture N>（大小写/无空格均可）后延时转卡片，不打断光标。
  clearTimeout(_stCommonHighlightTimer);
  _stCommonHighlightTimer = setTimeout(() => {
    const el = document.getElementById('stCommonPrompt');
    if (!el) return;
    const sel = window.getSelection();
    const editable = !!(sel && sel.anchorNode && !sel.anchorNode.parentElement?.closest?.('.st-ref-tag'));
    const txt = stPromptRichToText(el);
    if (editable && /<(Picture|Video|Audio)\s*(\d+)>/i.test(txt)) {
      stHighlightTags('common');
      try { localStorage.setItem(ST_COMMON_PROMPT_KEY, stCommonPromptText()); } catch (e) {}
    }
    stRenderCommonPromptCard();
  }, 600);
  stRenderCommonPromptCard();
  if (typeof wfPersistTemp === 'function') wfPersistTemp();
}
// 视频片段视图顶部的「公共提示词只读卡片」：整段公共提示词，标签渲染成缩略图卡片，不可编辑。
