function stAtTokenFrom(range) {
  let node = range?.startContainer, off = range?.startOffset;
  if (!node || off == null) return null;
  // 光标可能落在元素节点上（execCommand 插入文本后常见），回退到前一个文本节点。
  if (node.nodeType !== Node.TEXT_NODE) {
    const prev = node.childNodes[off - 1];
    if (!prev || prev.nodeType !== Node.TEXT_NODE) return null;
    node = prev; off = prev.nodeValue.length;
  }
  const m = /@([^@\s]*)$/.exec(node.nodeValue.slice(0, off));
  return m ? { node, start: off - m[0].length, end: off, query: m[1] } : null;
}
function stAtTokenAt(range) {
  const token = stAtTokenFrom(range);
  // 图片 10-12 的快捷键是 0 / - / =，token 校验放行这三个符号
  return token && /^[a-z0-9=\-]{1,2}$/i.test(token.query) ? token : null;
}
// @ 菜单数据源与快捷键统一走「含公共素材的全局视图排号」：
// 公共素材占每种类型的头部，@1 即公共第 1 个素材，独立素材顺延；公共编辑视图只列公共素材。
function stAtMenuSource(kind, which = 'shot') {
  if (which === 'common') return stCommonSlots[kind] || [];
  if (!commonOnSafe() && stCommonActive()) return stViewSlots(kind);
  return stSlots[kind] || [];
}
function stMatchAtKey(query, which = 'shot') {
  for (const kind of ['image', 'video', 'audio']) {
    const src = stAtMenuSource(kind, which);
    const i = src.findIndex((_, idx) => (ST_SLOT_KEYS[kind][idx] || '').toLowerCase() === String(query).toLowerCase());
    if (i >= 0) return { kind, n: i + 1 };
  }
  return null;
}
// 输入 @ 后紧跟已占用快捷键，直接插入对应素材标签并吃掉 @。
function stTryAutoAt(which = 'shot') {
  const rich = stEditorEl(which);
  if (!rich) return false;
  const token = stAtTokenAt(stCaretRange(rich));
  if (!token) return false;
  const hit = stMatchAtKey(token.query, which);
  if (!hit) return false;
  _stAtCaret = stCaretRange(rich);
  stInsertRefTag(hit.kind, hit.n, which);
  return true;
}

function stPromptRichToText(root) {
  const rich = root || document.getElementById('stPromptRich');
  if (!rich) return '';
  // 遍历 DOM：标签 span 用 data-tag 的规范文本，其余取文本节点。
  const walk = (node) => {
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) out += child.nodeValue;
      else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.classList?.contains('st-ref-tag')) out += child.dataset.tag || '';
        else if (child.tagName === 'BR') out += '\n';
        else if (child.tagName === 'DIV' || child.tagName === 'P') out += '\n' + walk(child);
        else out += walk(child);
      }
    }
    return out;
  };
  return walk(rich).replace(/\n{3,}/g, '\n\n').trim();
}
// 旧版工作流把 promptRich 存成带缩略图/文件名的 HTML；这里抽取回「纯 <Picture N> 序号文本」，
// 让跨机器分享只传引用序号，显示时再用本机素材库重建彩色标签（不含对方文件名/URL）。
function stPromptHtmlToText(html) {
  if (typeof html !== 'string' || !html) return '';
  // <Picture N>/<Subject N>/<Audio N>/<d> 等是提示词语义标记，必须原样保留。
  // 先用占位符护住非 HTML 标记，避免 innerHTML 把它们当成未知标签连同正文一起吃掉。
  const REAL_HTML = /^(span|div|p|br|b|strong|i|em|u|s|strike|font|mark|sub|sup|img|a|ul|ol|li|table|thead|tbody|tr|td|th|h[1-6]|pre|code|hr|input|button|section|article)\b/i;
  const marks = [];
  const guarded = html.replace(/<\/?([A-Za-z][\w:-]*)[^>]*>/g, (m, name) => {
    if (REAL_HTML.test(name)) return m;
    marks.push(m);
    return `\uE000${marks.length - 1}\uE001`;
  });
  let out = guarded;
  if (/<\/?[A-Za-z][\w:-]*[^>]*>/.test(guarded)) {
    const box = document.createElement('div');
    box.innerHTML = guarded;
    out = stPromptRichToText(box).trim();
  }
  return out.replace(/\uE000(\d+)\uE001/g, (_, i) => marks[Number(i)] || '');
}

// 按编辑器来源取素材：公共提示词区的 <Picture N> 指向 stCommonSlots[N-1]；
// 视频片段提示词区仍走视图 slots（公共在前 + 自己的），保持原有统一排号。
function stEditorItem(kind, n, which) {
  if (which === 'common') return (stCommonSlots[kind] || [])[Number(n) - 1] || null;
  return stViewItem(kind, n);
}
function stTagHasItem(type, n, which) {
  const kind = { Picture: 'image', Video: 'video', Audio: 'audio' }[type] || 'image';
  return Boolean(stEditorItem(kind, Number(n), which));
}
// 钉帧占用的图：提示词里指向它的卡片改为紫色「请替换素材」，区别于红色的素材丢失「缺素材」。
function stTagPinTaken(type, n, which) {
  if (type !== 'Picture' || !stPinState.enabled) return false;
  const item = stEditorItem('image', Number(n), which);
  if (!item) return false;
  return stPinState.cards.some(c => !c.pending && c.path === item.path);
}
function stRefTagHtml(type, n, which) {
  const map = { Picture: 'image', Video: 'video', Audio: 'audio' };
  const kind = map[type] || 'image';
  const item = stEditorItem(kind, n, which);
  const thumb = item?.url
    ? (kind === 'audio' ? '<span class="at-ph">♪</span>' : `<img src="${esc(stThumbUrl({ media_type: kind, url: item.url, name: item.name }))}" alt="" />`)
    : `<span class="at-ph">${kind === 'audio' ? '♪' : '?'}</span>`;
  const isPub = !!(item && item._common) && !commonOnSafe();
  return `<span class="st-ref-tag type-${kind}${isPub ? ' tag-common' : ''}" contenteditable="false" data-tag="&lt;${type} ${n}&gt;">${thumb}<span>&lt;${type} ${n}&gt;</span></span>`;
}
// Invalid reference: red-cross thumbnail + struck-through red tag, kept as a real tag so text round-trips.
function stBadTagHtml(type, n) {
  const cross = '<span class="at-bad"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg></span>';
  const missLbl = (window.I18n?.t) ? I18n.t('tag.missing') : '缺素材';
  return `<span class="st-ref-tag type-image bad" contenteditable="false" data-tag="&lt;${type} ${n}&gt;">${cross}<span>&lt;${type} ${n}&gt;</span><span class="tag-key">${esc(missLbl)}</span></span>`;
}
// 被钉帧征用的图：紫色 📌 + 「请替换素材」，提示词里不能再引用它，需换一张普通图。
function stPinTakenTagHtml(type, n) {
  const pinLbl = (window.I18n?.t) ? I18n.t('tag.pinReplace') : '请替换素材';
  return `<span class="st-ref-tag type-image pin-taken" contenteditable="false" data-tag="&lt;${type} ${n}&gt;"><span class="at-pin">📌</span><span>&lt;${type} ${n}&gt;</span><span class="tag-key">${esc(pinLbl)}</span></span>`;
}

// 扫描当前富文本里的裸 <Picture N> 文本，转成带色标签（AI 强化粘贴后自动对应缩略图）。
function stHighlightTags(which) {
  const rich = stEditorEl(which || 'shot');
  if (!rich) return;
  const walker = document.createTreeWalker(rich, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (node.parentElement?.closest?.('.st-ref-tag')) return NodeFilter.FILTER_REJECT;
      return /<(Picture|Video|Audio)\s*(\d+)>/i.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }
  });
  ST_TAG_RE.lastIndex = 0;
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    ST_TAG_RE.lastIndex = 0;
    while ((m = ST_TAG_RE.exec(text)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      // 大小写/无空格写法统一规范成官方 <Picture N> 形式，保证下发给 tela 的文本干净。
      const canon = { picture: 'Picture', video: 'Video', audio: 'Audio' }[m[1].toLowerCase()] || m[1];
      const holder = document.createElement('span');
      holder.innerHTML = stTagHasItem(canon, Number(m[2]), which)
        ? stRefTagHtml(canon, Number(m[2]), which)
        : stBadTagHtml(canon, Number(m[2]));
      frag.appendChild(holder.firstChild);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }
}

// 素材槽变化后全量重扫标签（原本正常的标签也要能转成缺素材），并同步槽位红光。
function stRefreshPromptTags() {
  const rich = document.getElementById('stPromptRich');
  if (!rich) return;
  const tags = [...rich.querySelectorAll('.st-ref-tag')];
  tags.forEach(s => {
    const t = document.createTextNode(s.dataset.tag || '');
    s.parentNode.replaceChild(t, s);
  });
  stHighlightTags();
  stSyncPromptFromRich();
  stMarkMissingSlots();
}

// 从外部（AI 强化 / 模板 / 初始化）设置提示词纯文本并自动高亮标签。
function stSetPromptText(text) {
  const rich = document.getElementById('stPromptRich');
  if (!rich) return;
  rich.textContent = text || '';
  stHighlightTags();
  stSyncPromptFromRich();
  stMarkMissingSlots();
  stRichRecord('shot'); // 整体替换（AI 填入/模板）记为一条；_stRichApplying 时自动跳过
}

function stSyncPromptFromRich(which = 'shot') {
  if (which !== 'shot') return; // 公共区走 stOnCommonPromptInput 自己的持久化，不写隐藏镜像
  const v = stPromptRichToText();
  const ta = document.getElementById('stPrompt');
  if (ta) ta.value = v;
  document.getElementById('stPromptCount').textContent = `${v.length} 字符 · @ 引用素材`;
  syncVidField('prompt', v);
  if (document.getElementById('stWinMode')?.value === 'auto' && document.getElementById('stTimeline')) stRenderStoryboard();
}

// 粘贴一律走纯文本：颜色、字号、加粗、斜体等富文本属性不得进入提示词框。
function stOnPromptRichPaste(e, which) {
  which = which || 'shot';
  e.preventDefault();
  const rich = stEditorEl(which);
  if (!rich) return;
  let text = '';
  try { text = e.clipboardData?.getData('text/plain') ?? ''; } catch { text = ''; }
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  if (!rich.contains(range.commonAncestorContainer)) return;
  range.deleteContents();
  const frag = document.createDocumentFragment();
  String(text).replace(/\r\n?/g, '\n').split('\n').forEach((line, i) => {
    if (i) frag.appendChild(document.createElement('br'));
    if (line) frag.appendChild(document.createTextNode(line));
  });
  const last = frag.lastChild;
  if (last) {
    range.insertNode(frag);
    range.setStartAfter(last);
  }
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
  stStripPromptStyles(true, which);
  if (which === 'common') stOnCommonPromptInput(true); // 公共区：粘贴不当 @ 触发，延时卡片化
  else stOnPromptRichInput(true, which); // 粘贴：@ 只作普通文本，不触发快捷键引用；<Picture N> 仍会转义成卡片
  stMarkMissingSlots();
}

// 清掉普通文字上的内联格式；@媒体标签靠 CSS class 着色，不走内联样式，故不受影响。
function stStripPromptStyles(unwrap = false, which) {
  const rich = stEditorEl(which || 'shot');
  if (!rich) return;
  rich.removeAttribute('style');
  const els = rich.querySelectorAll('[style], b, strong, i, em, u, s, strike, font, mark, sub, sup');
  els.forEach(el => {
    if (el.closest?.('.st-ref-tag')) return;
    el.removeAttribute('style');
    // 纯格式标签拆包，避免 b/i 等继续影响后续键入的文字。
    if (unwrap && /^(B|STRONG|I|EM|U|S|STRIKE|FONT|MARK|SUB|SUP)$/i.test(el.tagName)) {
      const parent = el.parentNode;
      if (!parent) return;
      while (el.firstChild) parent.insertBefore(el.firstChild, el);
      parent.removeChild(el);
    }
  });
}

// 引用卡片按原子单元处理：Chromium 对 contenteditable=false 的 span 已有跳过/整删的原生行为，
// 但删空文字后会在卡片前补一个 <br> 占位，导致卡片被挤到第二行、光标却留在第一行。
// 这里把「卡片紧邻的前一个 <br>」和「框首尾多余的 <br>」清掉，卡片永远跟光标同一行。
function stNormalizePromptBr(which) {
  const rich = stEditorEl(which || 'shot');
  if (!rich) return;
  const sel = window.getSelection();
  const caret = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  let changed = false;
  // 卡片前一个兄弟若是 <br>，且它前面没有其它可见内容（行首/另一 <br>），删掉这个占位 br。
  rich.querySelectorAll('.st-ref-tag').forEach(tag => {
    let prev = tag.previousSibling;
    while (prev && prev.nodeType === Node.TEXT_NODE && !prev.nodeValue.trim()) prev = prev.previousSibling;
    if (prev && prev.nodeName === 'BR') {
      const before = prev.previousSibling;
      if (!before || before.nodeName === 'BR') { prev.remove(); changed = true; }
    }
  });
  // 框开头/结尾单独的 <br> 若没有实际文本支撑，也清掉（末尾留一个给占位符即可）。
  while (rich.firstChild && rich.firstChild.nodeName === 'BR' && !rich.firstChild.nextSibling) {
    rich.firstChild.remove(); changed = true;
  }
  if (changed && caret && rich.contains(caret.startContainer)) {
    // 光标若落在被删节点上，挪到卡片前，避免失焦跳到开头。
    try { sel.removeAllRanges(); sel.addRange(caret); } catch (_) {}
  }
  return changed;
}

let _stTagHighlightTimer = null;
// fromPaste=true（粘贴路径）：@ 只当普通文本，绝不触发快捷键引用，也不弹 @ 菜单；
// 只有 <Picture N>/<Video N>/<Audio N> 由下面的 stHighlightTags 转义成卡片。
// 手动键入（oninput 默认 false）才保留「输入 @ 后用快捷键选引用」。这样邮箱/账号里的 @q、@1 不再误引用。
function stOnPromptRichInput(fromPaste = false, which = 'shot') {
  stRichRecordDebounced(which); // 撤销历史：连续打字合并为一条
  const rich = stEditorEl(which);
  if (rich && !rich.isComposing) stStripPromptStyles(true, which);
  stNormalizePromptBr(which);
  stSyncPromptFromRich(which);
  if (fromPaste) { stHideAtMenu(); }
  else {
    if (stTryAutoAt(which)) return;
    stDetectAtMenu(which);
  }
  // 手动粘贴/输入完整标签后自动着色：停顿一会儿再处理，避免打断正在输入的光标。
  clearTimeout(_stTagHighlightTimer);
  _stTagHighlightTimer = setTimeout(() => {
    const el = stEditorEl(which);
    const sel = window.getSelection();
    const editable = !!(el && sel?.anchorNode && !sel.anchorNode.parentElement?.closest?.('.st-ref-tag'));
    if (editable && /<(Picture|Video|Audio)\s*(\d+)>/i.test(stPromptRichToText(el))) { stHighlightTags(which); stSyncPromptFromRich(which); }
    stMarkMissingSlots();
  }, 600);
  if (which === 'shot') {
    clearTimeout(_stWbInputTimer);
    _stWbInputTimer = setTimeout(() => stSaveWorkbench(state.video.activeShot || 0), 400);
  }
}
let _stWbInputTimer = null;

function stOnPrompt() {
  // textarea 只读镜像：外部代码若直接改了它，同步回富文本。
  const ta = document.getElementById('stPrompt');
  const rich = document.getElementById('stPromptRich');
  if (ta && rich && ta.value !== stPromptRichToText()) { stSetPromptText(ta.value); return; }
  stSyncPromptFromRich();
}

// Enter 必须在 keydown 阶段拦截：keyup 时浏览器已插入换行，preventDefault 无效，
// 会变成「换行 + 菜单点击插入引用」双重触发，表现为每次回车在新行开头多出一个引用标签。
function stOnPromptRichKeyDown(e) {
  if (e.isComposing || e.keyCode === 229) return; // 输入法确认候选词不拦截
  if (e.key === 'Escape') { stHideAtMenu(); return; }
  const menu = document.getElementById('stAtMenu');
  if (!menu || menu.classList.contains('hidden')) return; // Home/End 交回浏览器原生：跳行首/行尾，不以素材卡片为目标
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const items = menu.querySelectorAll('.st-at-item');
    if (!items.length) return;
    e.preventDefault();
    const cur = menu.querySelector('.st-at-item.at-active') || items[0];
    cur.classList.remove('at-active');
    const next = e.key === 'ArrowDown' ? (cur.nextElementSibling || items[0]) : (cur.previousElementSibling || items[items.length - 1]);
    next.classList.add('at-active'); next.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (e.key === 'Enter') {
    const active = menu.querySelector('.st-at-item.at-active');
    if (!active) return;
    e.preventDefault();
    active.click();
  }
}

// 引用卡片像浏览器里的图片一样：点击即整块选中（变蓝），不再弹提示。
// user-select:all 让拖过卡片时也整块进入选区；这里用 selectNode 保证单击也整块高亮。
// 选中后走原生 copy/cut（stOnPromptRichCopy 还原成 <Picture N>）与 paste（纯文本回贴后重新高亮）。
function stOnPromptRichClick(e) {
  const tag = e.target.closest?.('.st-ref-tag');
  if (!tag) return;
  const sel = window.getSelection();
  if (!sel) return;
  const r = document.createRange();
  r.selectNode(tag);
  sel.removeAllRanges();
  sel.addRange(r);
}

function stDetectAtMenu(which = 'shot') {
  const rich = stEditorEl(which);
  if (!rich) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sel.isCollapsed) { stHideAtMenu(); return; }
  const node = sel.anchorNode;
  if (!node || node.nodeType !== Node.TEXT_NODE) { stHideAtMenu(); return; }
  const before = node.nodeValue.slice(0, sel.anchorOffset);
  const m = /@([^@\s]*)$/.exec(before);
  if (!m) { stHideAtMenu(); return; }
  _stAtCaret = sel.getRangeAt(0).cloneRange();
  stShowAtMenu(m[1], which);
}

function stShowAtMenu(query = '', which = 'shot') {
  const menu = document.getElementById('stAtMenu');
  if (!menu) return;
  const all = [];
  const commonEdit = which === 'common';      // 公共编辑视图：@ 只列公共素材
  const menuCommon = !commonOnSafe() && stCommonActive();
  for (const kind of ['image', 'video', 'audio']) {
    const src = stAtMenuSource(kind, which);
    const c = commonEdit ? 0 : (menuCommon ? stCommonCount(kind) : 0);
    src.forEach((item, i) => {
      // 快捷键按全局视图序号分配，与 <Picture N>/<Video N>/<Audio N>、卡片编号、下发 ref 完全一致：
      // 有公共素材时 @1 = 公共第 1 个素材，独立素材顺延；公共编辑视图 @1 = 公共第 1 个素材。
      const key = ST_SLOT_KEYS[kind][i] || '';
      all.push({ kind, n: i + 1, key, item, common: commonEdit || (menuCommon && i < c), type: kind === 'image' ? 'Picture' : kind === 'video' ? 'Video' : 'Audio' });
    });
  }
  const q = (query || '').toLowerCase();
  // 优先按快捷键精确匹配（@a 应命中音频 a 键），没有再按名称模糊匹配。
  const byKey = q ? all.filter(x => x.key.toLowerCase() === q) : all;
  const list = (!q || byKey.length) ? byKey : all.filter(x => (x.item.name || '').toLowerCase().includes(q));
  if (!list.length) {
    menu.innerHTML = '<div class="st-at-empty">还没导入参考素材，或没有匹配的素材</div>';
  } else {
    // 两列竖排：左列图像(最多9)，右列视频(最多3)+音频(最多3)。视频缩略图必须走 stThumbUrl，
    // 直接把 .mp4 当 <img src> 会破图（与素材槽 stRenderSlots 的写法保持一致）。
    const cell = x => {
      const thumb = x.kind === 'audio' ? '<span class="at-ph">♪</span>'
        : `<img src="${esc(stThumbUrl({ media_type: x.kind, url: x.item.url, name: x.item.name }))}" alt="" />`;
      return `<div class="st-at-item ${list[0] === x ? 'at-active' : ''}${x.common ? ' at-common' : ''}" data-kind="${x.kind}" data-n="${x.n}" onclick="stInsertRefTag('${x.kind}',${x.n},'${which}')" title="${esc(x.item.name + (x.common ? '（公共素材）' : ''))}">${x.key ? `<span class="at-key">@${esc(x.key)}</span>` : ''}${thumb}<span>&lt;${x.type} ${x.n}&gt;</span></div>`;
    };
    const pics = list.filter(x => x.kind === 'image');
    const avs = list.filter(x => x.kind !== 'image');
    menu.innerHTML = (pics.length ? `<div class="st-at-col pic">${pics.map(cell).join('')}</div>` : '')
                   + (avs.length ? `<div class="st-at-col av">${avs.map(cell).join('')}</div>` : '');
  }
  menu.classList.remove('hidden');
  stPlaceAtMenuNearCaret(which);
}

// 让 @ 菜单出现在光标正下方（贴近输入位置），放不下时上翻、右侧溢出时左移。
function stPlaceAtMenuNearCaret(which = 'shot') {
  const menu = document.getElementById('stAtMenu');
  const rich = stEditorEl(which);
  if (!menu || !rich || menu.classList.contains('hidden')) return;
  const sel = window.getSelection();
  let x = 8, y = 34; // 默认：框内左上偏移
  if (sel && sel.rangeCount) {
    const r = sel.getRangeAt(0).cloneRange();
    r.collapse(true);
    const cr = r.getBoundingClientRect();
    // 折叠 range 在某些浏览器返回全 0，回退到光标所在元素的矩形
    if (cr && (cr.top || cr.left)) {
      const host = menu.parentElement.getBoundingClientRect();
      x = cr.left - host.left;
      y = cr.bottom - host.top + 4;
    }
  }
  menu.style.left = '';
  menu.style.top = '';
  const box = menu.parentElement.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  x = Math.max(4, Math.min(x, box.width - mw - 4));
  if (y + mh > box.height - 2) y = Math.max(4, y - mh - 26); // 下方空间不足则翻到光标上方
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
}

// 复制/剪切：把选区序列化成纯文本，引用卡片还原为 <Picture N> 而不是卡片 UI 字符。
function stOnPromptRichCopy(e, which = 'shot') {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const rich = stEditorEl(which);
  if (!rich) return;
  const range = sel.getRangeAt(0);
  if (!rich.contains(range.commonAncestorContainer)) return;
  const frag = range.cloneContents();
  const walk = (node) => {
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) out += child.nodeValue;
      else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.classList?.contains('st-ref-tag')) out += child.dataset.tag || '';
        else if (child.tagName === 'BR') out += '\n';
        else if (child.tagName === 'DIV' || child.tagName === 'P') out += '\n' + walk(child);
        else out += walk(child);
      }
    }
    return out;
  };
  const text = walk(frag).replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n');
  e.preventDefault();
  e.clipboardData.setData('text/plain', text);
  if (e.type === 'cut') {
    range.deleteContents();
    stNormalizePromptBr(which);
    stSyncPromptFromRich(which);
    if (which === 'common') stOnCommonPromptInput(true);
  }
}

function stHideAtMenu() {
  const menu = document.getElementById('stAtMenu');
  if (!menu) return;
  menu.classList.add('hidden');
  menu.innerHTML = ''; // 清掉残留 at-active，避免隐藏后回车仍命中旧菜单项
}

function stInsertRefTag(kind, n, which = 'shot') {
  const rich = stEditorEl(which);
  if (!rich) return;
  rich.focus();
  // 用输入 @ 时保存的光标位置：菜单点击会抢走焦点，现取选区会落到文本开头。
  let range = _stAtCaret ? _stAtCaret.cloneRange() : stCaretRange(rich);
  if (!range || !rich.contains(range.startContainer)) {
    range = document.createRange();
    range.selectNodeContents(rich); range.collapse(false);
  }
  // 替换掉刚输入的 @xxx，而不是把它留在文本里。
  const token = stAtTokenFrom(range);
  if (token && rich.contains(token.node)) {
    const r = document.createRange();
    r.setStart(token.node, token.start); r.setEnd(token.node, token.end);
    r.deleteContents();
    range.setStart(token.node, token.start); range.collapse(true);
  }
  const type = kind === 'image' ? 'Picture' : kind === 'video' ? 'Video' : 'Audio';
  const holder = document.createElement('span');
  holder.innerHTML = stRefTagHtml(type, n, which);
  const tagNode = holder.firstChild;
  if (!tagNode) return;
  range.insertNode(tagNode);
  range.setStartAfter(tagNode); range.collapse(true);
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(range);
  _stAtCaret = null;
  stHideAtMenu();
  if (which === 'common') stOnCommonPromptInput(true);
  else { stSyncPromptFromRich(); stRichRecordImmediate('shot'); }
}

/* ===== 关键帧钉帧（单段 · 纯图像参考） =====
   tela 的 --pins 按 --ref 图片出现顺序逐项对应：none=不钉，数字=钉到第 N 帧（0 起算）。
   钉过的图统一挪到素材格最前面并锁色，提示词里的 <Picture N> 按图片身份自动改号。 */
const stPinState = { enabled: false, cards: [], orig: [] };  // cards: {frame, path, name, url, pending}
let _stPinBusy = false;

function stPinAvailable() {
  const shots = !!(state.video.shotsMode || (state.video.shots || []).length > 1);
  // 钉帧只与 tela 的 --shots / 首尾帧互斥；参考视频/音频是独立 --ref 项，与 --pins 不冲突，允许共存。
  return stRefMode === 'ref' && !shots;
}
function stPinTotalFrames() { return secToFrames(document.getElementById('stSeconds')?.value || state.video.seconds || 5); }
function stPinMaxFrame() { return Math.max(0, stPinTotalFrames() - 1); }
function stPinClampFrame(n) { return Math.max(0, Math.min(stPinMaxFrame(), Math.round(Number(n) || 0))); }
function stPinTimeLabel(frame) { return `📍${(Number(frame) / 24).toFixed(2)}s / ${Number(frame)}f`; }
function stPinCardTime(frame) { return `${(Number(frame) / 24).toFixed(2)}s/${Number(frame)}f`; }

function stPinSyncInputs(frame) {
  const f = stPinClampFrame(frame);
  const rng = document.getElementById('stPinFrame'), sec = document.getElementById('stPinSec'), num = document.getElementById('stPinFrameNo');
  if (rng) { rng.max = String(stPinMaxFrame()); rng.value = String(f); }
  if (sec) sec.value = (f / 24).toFixed(2);
  if (num) num.value = String(f);
  const lab = document.getElementById('stPinTimeLabel');
  if (lab) lab.textContent = stPinTimeLabel(f);
  return f;
}
function stPinOnDurationChange() {
  if (!stPinState.enabled) return;
  stPinSyncInputs(document.getElementById('stPinFrame')?.value || 0);
  const max = stPinMaxFrame();
  let clamped = false;
  stPinState.cards.forEach(c => { if (c.frame > max) { c.frame = max; clamped = true; } });
  if (clamped) { stPinRender(); toast('时长变化，钉帧号已收敛到当前时长内'); }
}
function stOnPinRange() { stPinSyncInputs(document.getElementById('stPinFrame')?.value || 0); }
function stOnPinSecInput() { stPinSyncInputs(Math.round((Number(document.getElementById('stPinSec')?.value) || 0) * 24)); }
function stOnPinFrameInput() { stPinSyncInputs(document.getElementById('stPinFrameNo')?.value || 0); }

function stPinOrderPaths() {
  const pinned = stPinState.cards.filter(c => !c.pending && c.path).map(c => c.path);
  const set = new Set(pinned);
  return pinned.concat(stPinState.orig.filter(x => !set.has(x.path)).map(x => x.path));
}
function stPinRemapPrompt(oldPaths, newPaths) {
  const rich = document.getElementById('stPromptRich');
  if (!rich) return;
  const map = new Map();
  oldPaths.forEach((p, i) => { if (p) map.set(i + 1, newPaths.indexOf(p) + 1); });
  let changed = false;
  rich.querySelectorAll('.st-ref-tag').forEach(tag => {
    const m = /^<Picture\s+(\d+)>$/.exec(tag.dataset.tag || '');
    if (!m) return;
    const oldN = Number(m[1]), n = map.get(oldN);
    if (!n || n === oldN) return;
    tag.dataset.tag = `<Picture ${n}>`;
    tag.querySelectorAll('span').forEach(sp => {
      if (new RegExp(`^<Picture\\s+${oldN}>$`).test(sp.textContent || '')) sp.textContent = `<Picture ${n}>`;
      else if ((sp.textContent || '') === `@${oldN}`) sp.textContent = `@${n}`;
    });
    changed = true;
  });
  if (changed) stSyncPromptFromRich();
}
function stPinApplyOrder(renumber) {
  if (!stPinState.enabled || _stPinBusy) return;
  _stPinBusy = true;
  try {
    const paths = stPinOrderPaths();
    const oldPaths = stSlots.image.map(x => x.path);
    if (renumber && paths.some((p, i) => p !== oldPaths[i])) stPinRemapPrompt(oldPaths, paths);
    stSlots.image = paths.map(p => stSlots.image.find(x => x.path === p) || stPinState.orig.find(x => x.path === p)).filter(Boolean);
  } finally { _stPinBusy = false; }
}
// 把当前素材顺序固化为新的原始基线：编辑/删除卡片后，已挪到前面的图片停在原地，不再跳回最初位置。
function stPinFreezeOrder() {
  if (!stPinState.enabled) return;
  const byPath = new Map(stPinState.orig.map(x => [x.path, x]));
  stSlots.image.forEach((x, i) => { if (!byPath.has(x.path)) byPath.set(x.path, stSlots.image[i]); });
  stPinState.orig = stSlots.image.map(x => byPath.get(x.path)).filter(Boolean);
}
function stPinResetOrder() {
  const oldPaths = stSlots.image.map(x => x.path);
  const newPaths = stPinState.orig.map(x => x.path);
  if (newPaths.length && newPaths.some((p, i) => p !== oldPaths[i])) stPinRemapPrompt(oldPaths, newPaths);
  stSlots.image = newPaths.map(p => stSlots.image.find(x => x.path === p) || stPinState.orig.find(x => x.path === p)).filter(Boolean);
  stPinState.cards = [];
}
// 素材增删后维持「钉帧图在前、其余保持原始顺序」的不变量。
