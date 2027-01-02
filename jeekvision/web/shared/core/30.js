async function stRunSelfCheck(kind, payload) {
  let groups = { prompt: [], model: [], config: [] };
  // Load the live custom-model audit if the model manager has not been opened yet.
  if (!customAudit) {
    try { customAudit = await apiJson('/api/custom-models'); } catch (e) { customAudit = null; }
  }
  // 1) prompt references without matching material
  scPromptRefIssues(kind, payload).forEach(tag => {
    groups.prompt.push({ severity: 'error', message: `提示词引用了 <${tag}>，但参考素材里没有对应素材，请先上传并加入槽位，或删除该引用` });
  });
  // 2) model / acceleration usability from live audit
  scModelIssues(kind, payload).forEach(x => groups.model.push(x));
  // 3) config conflicts + hardware readiness (reuse server-side single source of truth)
  try {
    const pre = await apiJson('/api/preview-cmd', {
      method: 'POST',
      body: JSON.stringify({ task: kind === 'swap' ? 'swap' : (kind === 'image' ? 'image' : 'video'), mode: 'pro', fresh: true, params: payload })
    });
    renderConflictsAndVram(pre);
    (pre.conflicts || []).forEach(c => groups[scConflictGroup(c)].push({
      // 🔴 保留 info 为蓝色：三方同开/Sigma 优先等为蓝色说明，不降级成黄色警告。
      severity: c.severity === 'error' ? 'error' : (c.severity === 'info' ? 'info' : 'warn'),
      message: c.message || ''
    }));
    const vp = pre.vram_plan || {};
    // stream_floor_tight 已由 conflict small_vram_single_pass_tight 详细呈现，
    // 不再叠加 vram_plan.summary，避免同一问题弹两条雷同警告。
    if (vp.level === 'warn' && !vp.stream_floor_tight) groups.config.push({ severity: 'warn', message: vp.summary || '显存紧张，已自动降低负载' });
  } catch (e) {
    groups.config.push({ severity: 'warn', message: '配置自检接口暂不可用：' + (e?.message || e) });
  }
  scConfigIssues(appStatus?.env).forEach(x => groups.config.push(x));
  // 永久忽略的提醒先从集合里剔除，计数与放行判断都基于剔除后的结果。
  groups = scFilterIgnored(groups);
  const total = Object.values(groups).reduce((n, a) => n + a.length, 0);
  if (total) openSelfCheckModal(groups, { payload, kind });
  return total === 0;
}

/* ---------- right rail: real data ---------- */
function jvFmtDur(sec) {
  const n = Math.floor(Number(sec || 0));
  if (!n || !isFinite(n)) return '—';
  const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = n % 60;
  return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
}
/* 缩略图视频角标：纯展示；图像/视频/音频历史类型图标。
   成品 kind 可能是 upscale（超分视频/超分图片），不能只看 kind——
   必须和 stOpenDetail 一致按扩展名判断，否则超分 mp4 会被当成图片、不显示播放角标。 */
function stIsVideoKind(it) {
  if (!it) return false;
  if (typeof it === 'string') return it === 'video' || it === 'swap'; // 兼容旧的字符串调用
  const n = String(it.name || it.url || '').split('?')[0];
  if (/\.(mp4|mov|mkv|webm|m4v)$/i.test(n)) return true;    // 视频后缀（含超分 mp4）
  if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(n)) return false; // 图片后缀（超分 webp/png）
  return it.kind === 'video' || it.kind === 'swap';          // 无后缀时按 kind 兜底
}
function stPlayBadgeHtml() {
  return '<span class="st-play-badge" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 4.8c0-1 1.1-1.6 1.9-1.1l10 6.4a1.4 1.4 0 0 1 0 2.3l-10 6.4c-.8.5-1.9-.1-1.9-1.1V4.8Z" rx="3"/></svg></span>';
}
function stKindIconHtml(it) {
  const k = typeof it === 'string'
    ? (it === 'video' || it === 'swap' ? 'video' : it === 'audio' ? 'audio' : 'image')
    : (stIsVideoKind(it) ? 'video' : it?.kind === 'audio' ? 'audio' : 'image');
  let inner = '';
  if (k === 'video') inner = '<svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10 9.2 15 12l-5 2.8z" fill="currentColor" stroke="none"/></svg>';
  else if (k === 'audio') inner = '<svg viewBox="0 0 24 24"><path d="M9 17V5l11-2v12"/><circle cx="6" cy="17.5" r="3"/><circle cx="17" cy="15.5" r="3"/></svg>';
  else inner = '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9" r="1.6"/><path d="M21 15l-5-5L5 20"/></svg>';
  return `<span class="st-kind-ico ${k}" aria-hidden="true">${inner}</span>`;
}
function jvWorkTime(it) {
  if (it?.created_at) {
    const d = new Date(it.created_at);
    if (!isNaN(d.getTime())) {
      const p2 = x => String(x).padStart(2, '0');
      return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
    }
  }
  return it?.time_str || '—';
}
/* 视频时长文案（秒→如 5s / 11.5s）；来源与新手模式历史栏一致：seconds 优先，换人类视频用 duration。 */
function stDurTxt(it) {
  const dur = Number(it?.meta?.seconds ?? it?.meta?.duration ?? 0);
  return dur > 0 ? (Math.round(dur * 10) / 10).toFixed(1).replace(/\.0$/, '') + 's' : '';
}
/* 生成耗时文案（分钟:秒，分钟可超过 60，不折成小时），与新手模式历史栏一致。 */
function stElapsedTxt(it) {
  const raw = Number(it?.meta?.elapsed_sec ?? it?.elapsed_sec ?? 0);
  if (!isFinite(raw) || raw < 1) return '';
  const total = Math.floor(raw);
  return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}
/* 怀表图标（图像条目第三行用，样式对齐新手模式历史栏）。 */
const ST_WATCH_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6.5V4M9.5 4h5"/><circle cx="12" cy="14" r="7.3"/><path d="M12 14V10M12 14l2.8 1.7"/></svg>';
function stRenderSide() {
  const all = galleryItems || [];
  // 图像生成页右侧栏只展示图像作品（按扩展名过滤掉视频）；其余页面展示全部。
  const onImagePage = task === 'image';
  const items = onImagePage ? all.filter(x => !stIsVideoKind(x)) : all;
  const ev = (zh, en) => (window.I18n?.language === 'en') ? en : zh;
  const outHtmlOf = (n) => n
    ? `<span class="st-thumb-wrap"><img class="st-last-thumb" src="${esc(n.thumb || n.url)}" data-name="${esc(n.name)}" onclick="stOpenDetail(this.dataset.name)" title="点击查看大图" alt="${esc(n.name)}" />${stIsVideoKind(n) ? stPlayBadgeHtml() : ''}</span>`
    : '<div class="st-out-empty">尚无成品<br/>生成后可在此预览</div>';
  const infoHtmlOf = (n) => {
    if (!n) return '';
    return `
        <div class="st-side-kv"><span>${esc(ev('生成时间', 'Created'))}</span><b>${esc(jvWorkTime(n))}</b></div>
        <div class="st-side-kv"><span>${esc(ev('生成用时', 'Elapsed'))}</span><b>${esc(jvFmtDur(n.meta?.elapsed_sec ?? n.elapsed_sec))}</b></div>
        <div class="st-side-kv"><span>${esc(ev('视频时长', 'Video length'))}</span><b>${esc(stDurTxt(n) || '—')}</b></div>
        <div class="st-side-kv"><span>${esc(ev('文件名', 'File name'))}</span><b title="${esc(n.name)}">${esc(n.name)}</b></div>`;
  };
  /* 历史记录每条：第一行文件名（无图标），第二行生成日期，第三行按类型区分：
     视频=类型图标+时长+空格+怀表+生成耗时；图像=图像图标+img+怀表+生成耗时。 */
  const histHtmlOf = (list) => (list.length ? list.slice(0, 20).map(it => {
    const third = stIsVideoKind(it)
      ? `${stKindIconHtml(it)}${stDurTxt(it) ? `<span class="st-hist-dur">${esc(stDurTxt(it))}</span>` : ''}<span class="st-hist-hg">${ST_WATCH_SVG}</span><span class="st-hist-el">${esc(stElapsedTxt(it) || '—')}</span>`
      : `${stKindIconHtml(it)}<span class="st-hist-imgtxt">img</span><span class="st-hist-hg">${ST_WATCH_SVG}</span><span class="st-hist-el">${esc(stElapsedTxt(it) || '—')}</span>`;
    return `
      <div class="st-hist-row" data-name="${esc(it.name)}" onclick="stOpenDetail(this.dataset.name)">
        <img class="st-hist-thumb" src="${esc(it.thumb || it.url)}" loading="lazy" alt="" />
        <div class="st-hist-txt">
          <div class="st-hist-name" title="${esc(it.name)}">${esc(it.name)}</div>
          <div class="st-hist-sub">${esc(jvWorkTime(it))}</div>
          <div class="st-hist-meta">${third}</div>
        </div>
        ${stAddBtnHtml(it.kind || 'video', it.name)}
      </div>`;
  }).join('') : '暂无记录');
  const newest = items[0];
  const out = document.getElementById('stOutBlock');
  if (out) out.innerHTML = outHtmlOf(newest);
  const info = document.getElementById('stGenInfo');
  if (info) info.innerHTML = infoHtmlOf(newest);
  const hist = document.getElementById('stHistory');
  if (hist) hist.innerHTML = histHtmlOf(items);
  // 超分页右侧栏（upSide）独立渲染，不受图像页过滤影响，始终展示全部作品。
  const upHist = document.getElementById('upHistory');
  if (upHist) upHist.innerHTML = histHtmlOf(all);
  const upOut = document.getElementById('upOutBlock');
  if (upOut) upOut.innerHTML = outHtmlOf(all[0]);
  const upInfo = document.getElementById('upGenInfo');
  if (upInfo) upInfo.innerHTML = infoHtmlOf(all[0]);
}

function stSelectGallery(name) {
  stOpenDetail(name);
}

// 作品一键加入素材库：后端把成品复制进 uploads，前端刷新媒体库。
async function stAddToLibrary(kind, name, btn) {
  if (btn) { btn.disabled = true; }
  try {
    const res = await apiJson('/api/media/add-from-output', { method: 'POST', body: JSON.stringify({ kind, name }) });
    const item = { path: res.path, url: res.url, name: res.name || name, filename: res.filename || name, media_type: res.media_type || 'image' };
    if (!stMedia.some(x => x.path === item.path)) { stMedia.push(item); stSaveMediaOrder(); }
    stRenderMedia(); stRenderImgMedia();
    toast(res.dedup ? '素材库已有相同素材' : '已添加到素材库');
  } catch (e) { toast('添加失败：' + (e.message || e)); }
  finally { if (btn) btn.disabled = false; }
}
function stAddBtnHtml(kind, name) {
  return `<button class="st-add-lib" data-tip="添加到素材库" aria-label="添加到素材库" onclick="event.stopPropagation();stAddToLibrary('${esc(kind)}','${esc(name)}',this)"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M12 10v6m0-6-2.5 2.5M12 10l2.5 2.5"/></svg></button>`;
}
function stAssetCols() {
  let n = Number(localStorage.getItem('jvAssetCols') || 4);
  return Number.isFinite(n) ? Math.min(6, Math.max(2, Math.round(n))) : 4;
}
// 窄屏兜底最多 2 列（列数由 JS 决定，不再依赖 CSS 媒体查询）。
function stAssetActualCols() {
  const n = stAssetCols();
  return window.innerWidth < 1350 ? Math.min(n, 2) : n;
}
function stOnAssetCols(value) {
  const n = Math.min(6, Math.max(2, Number(value) || 4));
  localStorage.setItem('jvAssetCols', String(n));
  const label = document.getElementById('stAssetColsLabel');
  if (label) label.textContent = String(n);
  stRenderAssets();  // 列数变化要重建列容器并重新测量卡片高度
}
function stOnAssetFilter() {
  const checked = document.querySelector('input[name="stAssetFilter"]:checked');
  localStorage.setItem('jvAssetFilter', checked?.value || 'all');
  stRenderAssets();
}
/* ==== 资产库删除：缩略图左上复选框多选 + 右上垃圾桶单删 + 工具栏批量删 ==== */
// 卡片整体点击仍打开详情；但点复选框/按钮时它们各自 stopPropagation，不会走到这里。
function stOnAssetCardClick(e, card) {
  if (e && e.target.closest('.st-asset-sel, .st-asset-del, .st-add-lib')) return;
  if (card?.dataset?.name) stOpenDetail(card.dataset.name);
}
function stAssetSelChange(chk) {
  const card = chk?.closest('.st-asset-card');
  if (card) card.classList.toggle('selected', !!chk.checked);
  stAssetSyncBatchBtn();
}
function stAssetSelectedCards() {
  const box = document.getElementById('stAssetGrid');
  return box ? Array.from(box.querySelectorAll('.st-asset-card.selected')) : [];
}
function stAssetSyncBatchBtn() {
  const btn = document.getElementById('stAssetBatchDel');
  if (!btn) return;
  const n = stAssetSelectedCards().length;
  btn.disabled = n === 0;
  btn.title = n
    ? ((window.I18n?.text ? I18n.text('删除选中的') : '删除选中的') + ' ' + n + ' ' + (window.I18n?.text ? I18n.text('项资产') : '项资产'))
    : (window.I18n?.text ? I18n.text('先勾选缩略图左上角的复选框，再点此批量删除') : '先勾选缩略图左上角的复选框，再点此批量删除');
}
async function stAssetDeleteCards(cards) {
  if (!cards.length) return;
  const t = window.I18n?.text ? I18n.text : (s => s);
  const names = cards.map(c => c.dataset.name).filter(Boolean);
  const many = cards.length > 1;
  const desc = many
    ? t('确定删除选中的资产？配套元数据文件会一并删除，此操作不可撤销。') + '\n' + names.slice(0, 8).join('\n') + (names.length > 8 ? '\n…' : '')
    : t('确定删除该资产？配套元数据文件会一并删除，此操作不可撤销。') + '\n' + (window.I18n?.protect ? I18n.protect(names[0] || '') : (names[0] || ''));
  if (!(await jvConfirm(many ? t('批量删除资产') : t('删除资产'), desc, t('删除'), t('取消')))) return;
  let ok = 0; const fails = [];
  for (const c of cards) {
    const kind = c.dataset.kind || 'image';
    const name = c.dataset.name;
    if (!name) continue;
    try {
      await apiJson('/api/gallery/delete', { method: 'POST', body: JSON.stringify({ kind, name }) });
      ok++;
    } catch (e) { fails.push(name + '：' + apiErrText(e && e.message, '失败')); }
  }
  if (activeStageItem && names.includes(activeStageItem.name)) activeStageItem = null;
  await stRefreshGalleryAndAssets();
  toast && toast(t('已删除') + ' ' + ok + ' ' + t('项资产') + (fails.length ? ' · ' + fails.length + ' ' + t('项删除失败') : ''));
}
function stAssetDeleteOne(card) {
  if (!card) return;
  stAssetDeleteCards([card]);
}
function stAssetBatchDelete() {
  const cards = stAssetSelectedCards();
  if (!cards.length) return;
  stAssetDeleteCards(cards);
}
function stOpenOutputs() {
  apiJson('/api/open-folder', { method: 'POST' }).catch(e => toast(e.message));
}
function stLocateDetailFile() {
  const it = window.__jvDetailItem;
  if (!it?.path) return toast('找不到作品文件');
  apiJson('/api/open-folder', { method: 'POST', body: JSON.stringify({ path: it.path, select: true }) })
    .then(res => { if (!res?.ok) toast('打开文件位置失败'); })
    .catch(e => toast(e.message));
}
function stRenderAssets() {
  const box = document.getElementById('stAssetGrid');
  if (!box) return;
  const rawFilter = localStorage.getItem('jvAssetFilter') || 'all';
  const filter = ['all', 'video', 'image'].includes(rawFilter) ? rawFilter : 'all';
  document.querySelectorAll('input[name="stAssetFilter"]').forEach(r => { r.checked = r.value === filter; });
  const nCols = stAssetCols();
  const slider = document.getElementById('stAssetCols');
  if (slider) slider.value = String(nCols);
  const label = document.getElementById('stAssetColsLabel');
  if (label) label.textContent = String(nCols);
  let items = galleryItems || [];
  // 按扩展名判断而非 kind：超分成品 kind=upscale，其中的 mp4 归视频、webp/png 归图片。
  const cnt = document.getElementById('stAssetCount');
  if (cnt) cnt.textContent = String(
    filter === 'video' ? items.filter(x => stIsVideoKind(x)).length
      : filter === 'image' ? items.filter(x => !stIsVideoKind(x)).length
        : items.length
  );
  if (filter === 'video') items = items.filter(x => stIsVideoKind(x));
  else if (filter === 'image') items = items.filter(x => !stIsVideoKind(x));
  window.__jvAssetRelayout = null;
  if (!items.length) {
    box.innerHTML = `<p class="st-hint">${I18n.t('ui.noAssets')}</p>`;
    return;
  }
  const n = stAssetActualCols();
  window.__jvAssetLastCols = n;
  // 每条资产先建成独立卡片节点；图片高度决定卡片高度，故按"当前最短列"贪心落入，
  // 后续卡片自然接在上一张底部，而不是整行重新对齐（CSS Grid 的固有缺陷）。
  const cards = items.map(it => {
    const prompt = String(it.meta?.prompt || '').replace(/\s+/g, ' ').trim();
    const card = document.createElement('div');
    card.className = 'st-asset-card';
    card.dataset.name = it.name;
    card.dataset.kind = it.kind || 'image';
    card.setAttribute('onclick', 'stOnAssetCardClick(event,this)');
    card.innerHTML = `
      <input type="checkbox" class="st-asset-sel" title="${(window.I18n?.text ? I18n.text('选中以便批量删除') : '选中以便批量删除')}" onclick="event.stopPropagation();stAssetSelChange(this)" />
      <button class="st-asset-del" onclick="event.stopPropagation();stAssetDeleteOne(this.closest('.st-asset-card'))" title="${(window.I18n?.text ? I18n.text('删除此资产') : '删除此资产')}" aria-label="删除此资产"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6m4-6v6"/></svg></button>
      ${stAddBtnHtml(it.kind || 'image', it.name)}
      <span class="st-thumb-wrap"><img class="st-asset-media" src="${esc(it.thumb || it.url)}" alt="${esc(it.name)}" />${stIsVideoKind(it) ? stPlayBadgeHtml() : ''}</span>
      <div class="st-asset-meta">
        <div class="nm" title="${esc(it.name)}">${esc(it.name)}</div>
        <div>${esc(jvWorkTime(it))} · ${esc(jvFmtDur(it.meta?.elapsed_sec ?? it.elapsed_sec))}</div>
        <div title="${esc(prompt)}">${esc(prompt.slice(0, 36) || '—')}</div>
      </div>`;
    return card;
  });
  // 建 n 个等宽列容器：flex 横向排列，每列内部纵向堆叠。
  box.innerHTML = '';
  const cols = [];
  for (let i = 0; i < n; i++) {
    const col = document.createElement('div');
    col.className = 'st-asset-col';
    box.appendChild(col);
    cols.push(col);
  }
  let raf = 0;
  const relayout = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      raf = 0;
      const heights = new Array(n).fill(0);
      cards.forEach(card => {
        let min = 0;
        for (let i = 1; i < n; i++) if (heights[i] < heights[min]) min = i;
        cols[min].appendChild(card);
        // 卡片已在 DOM 中，读取真实高度作为下一次贪心的权重（隐藏视图时为 0，保留旧值）。
        const h = card.offsetHeight;
        if (h > 20) card.__h = h;
        heights[min] += (card.__h || 140) + 10;
      });
      stAssetSyncBatchBtn(); // 卡片已全部入 DOM，按当前选中态刷新批量按钮
    });
  };
  window.__jvAssetRelayout = relayout;
  // 高度测量必须发生在卡片插入 DOM 之后：缓存图 / data URI 的 img.complete 会立即为 true，
  // 若在插入前读取 offsetHeight 恒为 0，会退化成默认高度、造成奇偶交替与列高失衡。
  // ResizeObserver 在插入后即回调一次给出真实高度，图片异步加载完成后再次回调触发重排；
  // 重排只移动节点、列宽固定不变，不会因观察回调本身造成循环。
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => relayout());
    cards.forEach(card => ro.observe(card));
  } else {
    cards.forEach(card => {
      const img = card.querySelector('img');
      if (img && !img.complete) img.addEventListener('load', () => relayout(), { once: true });
      img?.addEventListener('error', () => relayout(), { once: true });
    });
  }
  relayout();
  // 窗口宽度跨过窄屏阈值时列数会变，需重建并重新测量。
  if (!window.__jvAssetResizeBound) {
    window.__jvAssetResizeBound = true;
    let t = 0;
    window.addEventListener('resize', () => {
      const want = stAssetActualCols();
      if (want === window.__jvAssetLastCols) return;
      clearTimeout(t);
      t = setTimeout(() => { window.__jvAssetLastCols = want; stRenderAssets(); }, 120);
    });
  }
}

const JV_PARAM_LABELS = {
  prompt: '提示词', prompt_neg: '反向提示词', aspect: '画面比例', mp: '分辨率档位', megapixels: '像素档位',
  seconds: '时长(秒)', frames: '帧数', checkpoint: '主模型', text_encoder: '文本编码器', dit_quant: 'DiT 精度',
  vae_dec_quant: 'VAE 解码精度', attn_quant: '注意力精度', lora: 'LoRA', lora_strength: 'LoRA 强度',
  loras: 'LoRA 栈', lora_mode: 'LoRA 模式', lora2: '第二 LoRA', lora2_strength: '第二 LoRA 强度',
  sampler: '采样器', steps: '步数', knots: 'Sigmas', shift: 'Shift', cfg: 'CFG', seed: '随机种子',
  spark_mode: 'Spark', spark_tau: 'Spark Tau', spark_warmup: 'Spark 预热', spark_min_rows: 'Spark 最小行数',
  window_mode: '分段模式', window_frames: '分段帧数', window_overlap: '分段重叠', window_blend: '分段混合',
  window_rope: '分段 RoPE', step_cache: '步缓存', crf: 'CRF', pix_fmt: '像素格式', cuda_graph: 'CUDA Graph',
  audio_mode: '音频模式', keep_raw_prompt: '保留原始提示词', extra_args: '额外参数',
  video_submode: '视频子模式', ref_cache: '参考缓存', dwd_adapter: 'DWD 加速',
  scale: '放大倍率', family: '放大器族', upscaler: '放大器', input: '输入文件', started_at: '开始时间',
  out_ext: '输出格式', detail: '细节', interval: '间隔', color_fix: '色彩校正', batch_size: '批大小',
  tile_overlap: '分块重叠', noise: '噪声',
  swap_engine: '人物替换引擎', role_desc: '角色描述', target_desc: '目标描述', custom_prompt: '自定义提示词',
  pins: '关键帧号', keyframe_until: '关键帧释放', duration_mode: '时长模式', start_sec: '起始秒数',
  is_turnaround: '环绕视角', char_type: '角色类型', prompt_style: '提示词风格', keep_bg: '保留背景',
  blur_mode: '模糊模式', guide_mp: '引导分辨率', ref_tokens: '参考 Token', image_vae: '图像 VAE',
  first_frame: '首帧素材', last_frame: '尾帧素材', guide_video: '引导视频', ref_images: '参考图片',
  audio_path: '音频素材', refmod: 'RefMod', facefix: '面部修复', canvas: '画布'
};
function jvParamLabel(k) { return JV_PARAM_LABELS[k] || k; }
function jvParamVal(v) {
  if (v == null || v === '') return '—';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (Array.isArray(v)) return v.map(x => (x && typeof x === 'object') ? (x.name || x.filename || x.path || JSON.stringify(x)) : x).join('、') || '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
function jvDetailRows(rows) {
  return rows.map(([k, v]) => {
    const s = jvParamVal(v);
    const isPrompt = k === '提示词';
    const cls = isPrompt ? ' st-detail-prompt' : '';
    const tip = esc(I18n.t('复制提示词'));
    const copyBtn = isPrompt && s && s !== '—'
      ? `<button type="button" class="st-detail-copy" onclick="stCopyDetailPrompt(event)" data-tip="${tip}" aria-label="${tip}">📋 ${tip}</button>`
      : '';
    return `<div class="st-detail-kv${cls}"><span>${esc(k)}</span><span title="${esc(s)}">${esc(s)}</span>${copyBtn}</div>`;
  }).join('');
}
async function stCopyDetailPrompt(event) {
  const raw = String(window.__jvDetailItem?.meta?.prompt || '').trim();
  if (!raw) return toast(I18n.t('暂无提示词'));
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(raw);
    } else {
      const ta = document.createElement('textarea');
      ta.value = raw; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    toast(I18n.t('已复制'));
    const btn = event?.currentTarget;
    if (btn) {
      const old = btn.textContent;
      btn.textContent = '✅ ' + I18n.t('已复制');
      setTimeout(() => { btn.textContent = old; }, 1200);
    }
  } catch { toast(I18n.t('复制失败')); }
}

/* ---- 图片查看器：缩放 / 拖动 / 自适应 / 原始大小 / 本地打开 ---- */
const JV_IMG_SVG = {
  out: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M8 11h6M16.5 16.5 21 21"/></svg>',
  in: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M8 11h6M11 8v6M16.5 16.5 21 21"/></svg>',
  fit: '<svg viewBox="0 0 24 24"><path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/></svg>',
  local: '<svg viewBox="0 0 24 24"><path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M12 10v6m0-6-2.5 2.5M12 10l2.5 2.5"/></svg>'
};
function stImgToolsHtml() {
  const t = k => esc(I18n.t(k));
  return `<button type="button" data-act="out" data-tip="${t('img.zoomOut')}" aria-label="${t('img.zoomOut')}">${JV_IMG_SVG.out}</button>`
    + `<span class="st-img-pct" data-act="fit" data-tip="${t('img.fit')}">100%</span>`
    + `<button type="button" data-act="in" data-tip="${t('img.zoomIn')}" aria-label="${t('img.zoomIn')}">${JV_IMG_SVG.in}</button>`
    + `<span class="st-img-sep"></span>`
    + `<button type="button" data-act="fit" data-tip="${t('img.fit')}" aria-label="${t('img.fit')}">${JV_IMG_SVG.fit}</button>`
    + `<button type="button" data-act="actual" data-tip="${t('img.actual')}" aria-label="${t('img.actual')}" style="font-size:11px;font-weight:700;">1:1</button>`
    + `<span class="st-img-sep"></span>`
    + `<button type="button" data-act="local" data-tip="${t('img.openLocal')}" aria-label="${t('img.openLocal')}">${JV_IMG_SVG.local}</button>`;
}
function stBindImgZoom(stage, img, path) {
  if (!stage || !img) return;
  // 同一个舞台会被反复打开/关闭；先解绑上一轮，避免滚轮、拖动和「本地打开」被叠加触发多次。
  if (typeof stage.__jvImgZoomCleanup === 'function') stage.__jvImgZoomCleanup();
  const tools = stage.querySelector('.st-img-tools');
  if (tools) tools.innerHTML = stImgToolsHtml();
  const z = { scale: 1, tx: 0, ty: 0, fit: 1, naturalW: 0, naturalH: 0 };
  const cleanups = [];
  const on = (el, type, fn, opt) => {
    if (!el) return;
    el.addEventListener(type, fn, opt);
    cleanups.push(() => el.removeEventListener(type, fn, opt));
  };
  const apply = () => {
    img.style.transform = `translate(${z.tx}px,${z.ty}px) scale(${z.scale})`;
    // 语言切换会重建工具栏，百分比节点要现取，避免闭包持有已移除的旧节点。
    const pct = stage.querySelector('.st-img-pct');
    if (pct) pct.textContent = Math.round(z.scale * 100) + '%';
  };
  const center = () => {
    z.tx = (stage.clientWidth - z.naturalW * z.scale) / 2;
    z.ty = (stage.clientHeight - z.naturalH * z.scale) / 2;
  };
  const fit = () => {
    if (!z.naturalW || !z.naturalH || stage.clientWidth < 40 || stage.clientHeight < 40) return;
    const sw = Math.max(1, stage.clientWidth - 24), sh = Math.max(1, stage.clientHeight - 24);
    // 允许放大到填满舞台（不再限制 <=1），让素材库/作品大图真正铺满并居中。
    z.fit = Math.max(0.01, Math.min(sw / z.naturalW, sh / z.naturalH));
    z.scale = z.fit;
    center(); apply();
  };
  const zoom = (factor, cx, cy) => {
    const px = cx ?? stage.clientWidth / 2, py = cy ?? stage.clientHeight / 2;
    const next = Math.max(0.02, Math.min(20, z.scale * factor));
    const k = next / z.scale;
    z.tx = px - (px - z.tx) * k;
    z.ty = py - (py - z.ty) * k;
    z.scale = next; apply();
  };
  let measured = false;
  let stageW = 0, stageH = 0;
  const measure = () => {
    z.naturalW = img.naturalWidth || img.width;
    z.naturalH = img.naturalHeight || img.height;
    if (!z.naturalW || !z.naturalH || stage.clientWidth < 40 || stage.clientHeight < 40) return;
    stageW = stage.clientWidth; stageH = stage.clientHeight;
    fit(); measured = true;
  };
  const scheduleMeasure = () => requestAnimationFrame(() => requestAnimationFrame(measure));
  if (img.complete && img.naturalWidth) scheduleMeasure();
  else on(img, 'load', scheduleMeasure, { once: true });
  // 弹层布局（右侧信息栏、窗口尺寸）会在显示后稍微变化；只要舞台尺寸变了就重新适配。
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      if (Math.abs(stage.clientWidth - stageW) > 2 || Math.abs(stage.clientHeight - stageH) > 2) measure();
    });
    ro.observe(stage);
    cleanups.push(() => ro.disconnect());
  }
  on(tools, 'click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'in') zoom(1.2);
    else if (act === 'out') zoom(1 / 1.2);
    else if (act === 'fit') fit();
    else if (act === 'actual') { z.scale = 1; center(); apply(); }
    else if (act === 'local') {
      if (!path) return toast(I18n.language === 'en' ? 'No local path for this image' : '该图片没有本地路径');
      apiJson('/api/open-image', { method: 'POST', body: JSON.stringify({ path }) })
        .catch(err => toast(err.message));
    }
  });
  on(stage, 'wheel', e => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
  on(stage, 'mousedown', e => {
    if (e.target.closest('.st-img-tools')) return;
    dragging = true; sx = e.clientX; sy = e.clientY; ox = z.tx; oy = z.ty;
    stage.classList.add('dragging'); e.preventDefault();
  });
  on(window, 'mousemove', e => {
    if (!dragging) return;
    z.tx = ox + (e.clientX - sx); z.ty = oy + (e.clientY - sy); apply();
  });
  on(window, 'mouseup', () => { dragging = false; stage.classList.remove('dragging'); });
  stage.__jvImgZoomCleanup = () => {
    cleanups.forEach(fn => { try { fn(); } catch {} });
    delete stage.__jvImgZoomCleanup;
  };
}

