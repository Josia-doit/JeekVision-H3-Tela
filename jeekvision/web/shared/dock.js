/* Floating scroll dock: available on every page/tab (main UI, upscale, logs and
   the preview window all share this document). The grip drags the dock left/right;
   the two arrows scroll whatever container is currently the active scroller. */
(function () {
  const dock = document.getElementById('jvScrollDock');
  const grip = document.getElementById('jvDockGrip');
  if (!dock || !grip) return;
  let half = dock.offsetWidth / 2;
  // 位置按页面各自记在内存里（不落盘）：每次启动所有页都从居中开始，互不干扰。
  const pageX = Object.create(null);
  let curPage = 'video';
  let anchorLeft = 0; // 折叠圆锚定的左边缘（供 applyPage 与各页共用）

  // 活动范围严格限制在中间内容容器 #stMain 内：左侧 .st-nav 与右侧 .stSide（历史栏）都在其外，
  // 因此用 stMain 的实际左右边界 clamp 即可保证按钮不会压到两侧栏上。
  function bounds() {
    const main = document.getElementById('stMain');
    let min = half + 8, max = window.innerWidth - half - 8;
    if (main && main.getClientRects().length) {
      const r = main.getBoundingClientRect();
      min = r.left + half + 6;
      max = r.right - half - 6;
    }
    if (max < min) { const mid = (min + max) / 2; min = max = mid; }
    return { min, max };
  }
  function center() { const b = bounds(); return (b.min + b.max) / 2; }
  function clampX(x) { const b = bounds(); return Math.max(b.min, Math.min(b.max, x)); }
  function place(x) {
    const cx = clampX(x);
    dock.style.left = cx + 'px';
    dock.style.transform = 'translateX(-50%)';
    return cx;
  }
  // 悬浮栏在四个标签生成页出现：视频 / 图像 / 超分 / 其他玩法；独立生成窗口隐藏。
  // 其他玩法页的生成按钮严格按当前子玩法分发，占位页禁用，绝不误触发其它生成链路。
  const GEN_PAGES = { video: 1, image: 1, upscale: 1 };
  function applyPage(page) {
    curPage = page || 'video';
    const standalone = (typeof PREVIEW_MODE !== 'undefined' && PREVIEW_MODE)
      || (typeof MONITOR_MODE !== 'undefined' && MONITOR_MODE);
    if (standalone || !GEN_PAGES[curPage]) {
      dock.style.display = 'none';
      return;
    }
    dock.style.display = '';
    if (dock.classList.contains('folded')) {
      // 折叠态：圆直径 H，左边缘锚定 anchorLeft；中心 clamp 到可视区后回写锚点，不随切页跳回居中。
      const H = expandedH || dock.offsetHeight;
      const cx = clampX(anchorLeft + H / 2);
      anchorLeft = cx - H / 2;
      dock.style.left = cx + 'px';
    } else {
      place(typeof pageX[curPage] === 'number' ? pageX[curPage] : center());
    }
  }
  window.jvDockApplyPage = applyPage;
  // 暴露当前页给种子区等附属组件读（写操作统一走 jvDockSetPageSeed）。
  window.jvDockCurPage = function () { return curPage; };
  // 后续若再往悬浮栏加按钮，一律用此函数插到"开始生成"胶囊左边（运行视窗入口已在顶栏）。
  window.jvDockInsertBeforeGen = function (el) {
    const gen = document.getElementById('jvDockGenBtn');
    if (gen && gen.parentNode) gen.parentNode.insertBefore(el, gen);
  };
  // 生成胶囊文案：按当前页面 + 当前玩法显示，未开放玩法禁用并提示开发中。
  const GEN_DONE_PANES = { swap: 1, remake: 1, avatar: 1, extend: 1 };  // 已可生成的子页：人物替换 / 动作迁移 / 数字人 / 视频续写
  const GEN_LABEL = { video: '开始生成', image: '生成图片', upscale: '开始放大' };
  window.jvDockSyncGen = function () {
    const gen = document.getElementById('jvDockGenBtn');
    if (!gen) return;
    let label, disabled = false, tip = '按当前参数开始生成';
    if (curPage === 'swap') {
      const pane = window.stSpCurPane || 'swap';
      disabled = !GEN_DONE_PANES[pane];
      label = GEN_DONE_PANES[pane]
        ? (pane === 'remake' ? '开始动作迁移' : (pane === 'avatar' ? '开始数字人' : (pane === 'extend' ? '开始视频续写' : '开始人物替换')))
        : I18n.t('sp.wipInDev');
      if (disabled) tip = I18n.t('sp.wipGenTip');
    } else {
      label = GEN_LABEL[curPage] || '开始生成';
    }
    // 只改文字与禁用态，不覆盖 svg 图标。
    const svg = gen.querySelector('svg');
    gen.textContent = label;
    if (svg) gen.insertBefore(svg, gen.firstChild);
    gen.disabled = disabled;
    gen.setAttribute('data-tip', tip);
  };
  // 释放本程序临时缓存并回收内存（生成中后端会拒绝）。
  window.jvDockCleanProgram = async function () {
    try {
      const r = await apiJson('/api/sys/clean/program', { method: 'POST' });
      const parts = [];
      if (r.service_stopped) parts.push('已关闭常驻服务');
      if (r.cache_freed_mb > 0) parts.push('清缓存 ' + r.cache_freed_mb + ' MB');
      parts.push('可用内存 +' + r.avail_gain_mb + ' MB');
      toast(parts.join(' · ') || '清理完成');
    } catch (e) { toast(apiErrText(e.message || e)); }
  };
  // 系统内存加速：清空各进程工作集，临时腾出可用内存（效果短暂，可能卡顿）。
  window.jvDockCleanSystem = async function () {
    try {
      const r = await apiJson('/api/sys/clean/system', { method: 'POST' });
      if (!r.ok) throw new Error(r.error || '清理失败');
      toast('已清理 ' + r.processes_trimmed + ' 个进程 · 可用内存 +' + r.avail_gain_mb + ' MB（临时效果）');
    } catch (e) { toast(apiErrText(e.message || e)); }
  };
  // 生成胶囊：严格按当前页面 / 玩法转发，绝不在别的页调用其他生成链路。
  window.jvDockGenerate = function () {
    if ((typeof PREVIEW_MODE !== 'undefined' && PREVIEW_MODE) || (typeof MONITOR_MODE !== 'undefined' && MONITOR_MODE)) {
      if (typeof stGwStart === 'function') stGwStart();
      return;
    }
    if (curPage === 'upscale') {
      if (typeof stSubmitUpscaleTasks === 'function') stSubmitUpscaleTasks();
      return;
    }
    if (curPage === 'swap') {
      const pane = window.stSpCurPane || 'swap';
      if (!GEN_DONE_PANES[pane]) {
        toast(I18n.language === 'en' ? 'This mode is still in development' : '该玩法界面开发中，暂不可生成');
        return;
      }
      if (pane === 'extend') {
        if (typeof jvExStart === 'function') jvExStart();
        return;
      }
      if (typeof stStartGenerate !== 'function') return;
      setTimeout(() => stStartGenerate('swap'), 0);
      return;
    }
    if (typeof stStartGenerate !== 'function') return;
    const kind = curPage === 'image' || curPage === 'video' ? curPage : 'video';
    // 脱离本次 click 的全局 event，避免把胶囊本身当成生成按钮做 disabled 切换。
    setTimeout(() => stStartGenerate(kind), 0);
  };
  // 首帧等布局稳定后再居中，避免容器尺寸尚未确定。
  requestAnimationFrame(() => { half = dock.offsetWidth / 2; applyPage('video'); });
  window.addEventListener('resize', () => {
    half = dock.offsetWidth / 2;
    applyPage(curPage);
  });

  let dragging = false, moved = false, startX = 0, originLeft = 0;
  grip.addEventListener('pointerdown', (e) => {
    dragging = true; moved = false;
    startX = e.clientX;
    originLeft = parseFloat(dock.style.left) || center();
    dock.classList.add('dragging');
    grip.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  grip.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 3) moved = true;
    place(originLeft + dx);
  });
  function endDrag(e) {
    if (!dragging) return;
    dragging = false;
    dock.classList.remove('dragging');
    try { grip.releasePointerCapture?.(e.pointerId); } catch {}
    if (moved) pageX[curPage] = parseFloat(dock.style.left);
  }
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', endDrag);

  // ==== 折叠圆拖动：收起成圆后按住圆左右拖动即可改水平位置（双击依旧展开）====
  // grip 在折叠态被 CSS 设为 pointer-events:none，故拖动改绑在折叠圆本身。
  // 折叠态 dock 用 translateX(-50%)，style.left 即圆心；拖完同步 anchorLeft，切页/展开都不跳回。
  let foldDrag = false, foldMoved = false, foldStartX = 0, foldOriginCx = 0, foldDragEndAt = 0;
  const foldCircle = document.getElementById('jvDockFoldJ');
  if (foldCircle) {
    foldCircle.addEventListener('pointerdown', (e) => {
      if (!dock.classList.contains('folded')) return;
      foldDrag = true; foldMoved = false;
      foldStartX = e.clientX;
      foldOriginCx = parseFloat(dock.style.left) || center();
      dock.classList.add('dragging');
      dock.classList.remove('fold-anim'); // 拖动禁用折叠过渡，跟手
      try { foldCircle.setPointerCapture?.(e.pointerId); } catch {}
      e.preventDefault();
    });
    foldCircle.addEventListener('pointermove', (e) => {
      if (!foldDrag) return;
      const dx = e.clientX - foldStartX;
      if (Math.abs(dx) > 3) foldMoved = true;
      const cx = place(foldOriginCx + dx);
      anchorLeft = cx - (expandedH || dock.offsetHeight) / 2; // 同步圆锚点
    });
    const endFoldDrag = (e) => {
      if (!foldDrag) return;
      foldDrag = false;
      dock.classList.remove('dragging');
      try { foldCircle.releasePointerCapture?.(e.pointerId); } catch {}
      if (foldMoved) foldDragEndAt = Date.now(); // 抑制拖动后短时间内误触发展开
    };
    foldCircle.addEventListener('pointerup', endFoldDrag);
    foldCircle.addEventListener('pointercancel', endFoldDrag);
  }

  // Pick the element that actually scrolls for the visible page.
  window.jvActiveScroller = function () {
    const visible = (el) => {
      if (!el || el.classList?.contains('hidden')) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    };
    const candidates = [
      document.getElementById('stMain'),
      document.getElementById('upscaleView'),
      document.getElementById('stPageLogs'),
      document.querySelector('#stMain .st-page.active'),
      document.getElementById('gwWinRoot'),
      document.querySelector('.jv-shell'),
      document.documentElement,
      document.body
    ];
    let best = null, bestOver = 0;
    for (const el of candidates) {
      if (!visible(el)) continue;
      const cs = getComputedStyle(el);
      const canScroll = /auto|scroll/.test(cs.overflowY) || el === document.documentElement || el === document.body;
      if (!canScroll) continue;
      const over = el.scrollHeight - el.clientHeight;
      if (over > 4 && over > bestOver) { best = el; bestOver = over; }
    }
    return best;
  };
  window.jvScrollTo = function (where) {
    const el = window.jvActiveScroller();
    if (el) {
      el.scrollTo({ top: where === 'top' ? 0 : el.scrollHeight, behavior: 'smooth' });
      return;
    }
    window.scrollTo({ top: where === 'top' ? 0 : document.body.scrollHeight, behavior: 'smooth' });
  };

  // ==== 双击手柄：工具条自身向左收缩成圆 / 双击圆向右展开还原 ====
  // dock 用 translateX(-50%)（left=中心）。核心：折叠/展开全程"左边缘"恒锚在 anchorLeft。
  // 时刻 t 的中心 = anchorLeft + width(t)/2，左缘 = 中心 - width/2 = anchorLeft（恒定）。
  // 折叠：width 由 W→H（H=悬浮条高度=圆直径），left 同步由 anchorLeft+W/2 → anchorLeft+H/2；
  //       视觉上右缘从最右一路向左收拢，左端 grip 不动，最终整条收成左端的圆形。
  // 展开：width H→W、left 同步右移，右缘从左向右还原整条；无裁剪、无独立蒙版层、无平移。
  const foldJ = document.getElementById('jvDockFoldJ');
  let expandedW = 0, expandedH = 0; // 展开态尺寸
  let foldAnim = false, foldTimer = null;
  function endFoldAnim() {
    if (!foldAnim) return;
    foldAnim = false;
    dock.classList.remove('fold-anim');
    dock.removeEventListener('transitionend', onFoldEnd);
    clearTimeout(foldTimer);
    if (!dock.classList.contains('folded')) {
      // 展开收尾：清掉固定宽高、恢复自适应，重算半宽供拖动/定位使用。
      dock.style.width = ''; dock.style.height = '';
      half = dock.offsetWidth / 2;
    } else {
      // 折叠收尾：保持固定宽高＝圆直径，半宽同步为圆半径。
      half = dock.offsetHeight / 2;
    }
  }
  function onFoldEnd(e) { if (e.target === dock && e.propertyName === 'width') endFoldAnim(); }
  function armFoldAnim() {
    if (!foldAnim) {
      foldAnim = true;
      dock.classList.add('fold-anim');
      dock.addEventListener('transitionend', onFoldEnd);
    }
    clearTimeout(foldTimer);
    foldTimer = setTimeout(endFoldAnim, 420); // transitionend 未触发时兜底
  }
  function setFolded(on) {
    if (dock.classList.contains('folded') === on) return;
    if (on) {
      expandedW = dock.offsetWidth;
      expandedH = dock.offsetHeight;
      const H = expandedH;
      const cx = parseFloat(dock.style.left) || center();
      anchorLeft = cx - expandedW / 2; // 折叠圆左缘＝展开态左缘
      seedHideBubble && seedHideBubble();
      armFoldAnim();
      // 固化展开态起点宽度 → 强制回流锁定 → 再设为圆直径 H，width 才会真正过渡到 H（缩成圆而非椭圆）。
      dock.style.width = expandedW + 'px';
      dock.style.height = H + 'px';
      void dock.offsetWidth;
      dock.classList.add('folded');
      dock.style.width = H + 'px';               // width: W → H，右缘向左收拢
      dock.style.left = (anchorLeft + H / 2) + 'px'; // left 与 width 同曲线 → 左缘锚定
    } else {
      const W = expandedW || dock.offsetWidth, H = expandedH || dock.offsetHeight;
      armFoldAnim();
      dock.classList.remove('folded');
      dock.style.width = W + 'px';
      dock.style.height = H + 'px';
      dock.style.left = (anchorLeft + W / 2) + 'px'; // 左缘锚定，右缘向右展开
    }
  }
  grip.addEventListener('dblclick', (e) => { e.preventDefault(); setFolded(true); });
  if (foldJ) foldJ.addEventListener('dblclick', (e) => {
    e.preventDefault();
    // 拖动折叠圆松手后浏览器可能补发 dblclick；短时间内不据此展开，避免误触。
    if (Date.now() - foldDragEndAt < 350) return;
    setFolded(false);
  });

  // ==== 液晶七段数码管：每位 5×9 网格内画 7 段，极小像素仍清晰 ====
  // 段位命名 a=顶 b=右上 c=右下 d=底 e=左下 f=左上 g=中；段宽 1 格、段间留 1 格 = 液晶断口。
  const PX_W = 5, PX_H = 9, PX_CELL = 1;
  // f(左上竖)/b(右上竖) 用 2 格高分段，e/c 同理；a/d/g 为 3 格横段，端点留 1 格断口。
  const SEG = {
    a: [1,0,3,1], g: [1,4,3,1], d: [1,8,3,1],
    f: [0,1,1,3], b: [4,1,1,3], e: [0,5,1,3], c: [4,5,1,3],
  };
  const DIGIT_SEGS = {
    '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc',
    '5': 'afgcd', '6': 'afgecd', '7': 'abc', '8': 'abcdefg', '9': 'abfgcd', '-': 'g',
  };
  function pixelDigit(ch) {
    if (ch === '…') return pixelEllipsis();
    const on = DIGIT_SEGS[ch] || '';
    let body = '';
    // 先画全暗七段作底（液晶未点亮的淡残影），再叠加点亮段，层次更像真实液晶。
    for (const k in SEG) {
      const [x, y, w, h] = SEG[k];
      body += `<rect class="px-off" x="${x*PX_CELL}" y="${y*PX_CELL}" width="${w*PX_CELL}" height="${h*PX_CELL}"/>`;
    }
    for (const k of on) {
      const seg = SEG[k];
      if (!seg) continue;
      const [x, y, w, h] = seg;
      body += `<rect class="px-on" x="${x*PX_CELL}" y="${y*PX_CELL}" width="${w*PX_CELL}" height="${h*PX_CELL}"/>`;
    }
    return body;
  }
  // 自绘省略号：三个方点，宽度与一位数字相同，垂直居中在数字腰部（g 段中线 y≈4），非文字、非底部对齐。
  function pixelEllipsis() {
    let body = '';
    [0, 2, 4].forEach((x) => {
      body += `<rect class="px-on" x="${x}" y="4" width="1" height="1"/>`;
    });
    return body;
  }
  function pixelString(str) {
    const chars = String(str).split('');
    const per = PX_W + 1;
    let out = `<svg viewBox="0 0 ${chars.length*per-1} ${PX_H}" preserveAspectRatio="xMidYMid meet">`;
    chars.forEach((c, i) => { out += `<g transform="translate(${i*per},0)">${pixelDigit(c)}</g>`; });
    return out + '</svg>';
  }

  // ==== 种子：按页定位输入框，读写并触发对应回调 ====
  function seedInput() {
    const page = (window.jvDockCurPage && window.jvDockCurPage()) || 'video';
    const id = page === 'image' ? 'stImgSeed' : page === 'upscale' ? 'upSeed' : 'stSeed';
    return document.getElementById(id);
  }
  function seedValue() {
    const el = seedInput();
    const n = el ? parseInt(el.value, 10) : -1;
    return Number.isFinite(n) ? n : -1;
  }
  function fireSeed(el) {
    if (!el) return;
    // 触发页面各自的变更回调，保证主流程参数同步。
    el.dispatchEvent(new Event('input', { bubbles: true }));
    if (el.getAttribute('onchange')) el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function setSeed(v) {
    const el = seedInput();
    if (!el) return;
    el.value = String(v);
    fireSeed(el);
    renderSeed();
  }
  const valBox = document.getElementById('jvDockSeedVal');
  const pxBox = document.getElementById('jvDockSeedPx');
  const bubble = document.getElementById('jvSeedBubble');
  const bubbleText = document.getElementById('jvSeedBubbleText');
  const bubbleInput = document.getElementById('jvSeedBubbleInput');
  let editing = false;

  function renderSeed() {
    if (!pxBox) return;
    const v = seedValue();
    const s = String(v);
    if (s.length > 5) {
      // 最多显示 5 位：保留前 4 位数字 + 自绘三点省略号（共占 5 位宽，腰部对齐）
      pxBox.innerHTML = pixelString(s.slice(0, 4) + '…');
    } else {
      pxBox.innerHTML = pixelString(s);
    }
  }

  // ==== 气泡：hover 显示完整种子；箭头指向数字框 ====
  function showBubble() {
    if (editing || !valBox || !bubble) return;
    const v = seedValue();
    bubbleText.textContent = String(v);
    bubbleText.style.display = '';
    bubbleInput.style.display = 'none';
    placeBubble();
    bubble.classList.add('show');
  }
  function placeBubble() {
    if (!valBox || !bubble) return;
    const r = valBox.getBoundingClientRect();
    const bw = bubble.offsetWidth || 60;
    let left = r.left + r.width / 2 - bw / 2;
    left = Math.max(6, Math.min(left, window.innerWidth - bw - 6));
    bubble.style.left = left + 'px';
    bubble.style.top = (r.top - bubble.offsetHeight - 12) + 'px';
    // 箭头对准数字框中心（相对气泡自身的横向位置）
    const arrowX = (r.left + r.width / 2) - left;
    bubble.style.setProperty('--arrow-x', Math.max(10, Math.min(bw - 10, arrowX)) + 'px');
  }
  var seedHideBubble = function () { if (bubble && !editing) bubble.classList.remove('show'); };
  if (valBox) {
    valBox.addEventListener('mouseenter', showBubble);
    valBox.addEventListener('mouseleave', () => { if (!editing) setTimeout(seedHideBubble, 120); });
    valBox.addEventListener('click', beginEdit);
  }
  function beginEdit(e) {
    if (e) e.stopPropagation();
    editing = true;
    const v = seedValue();
    bubbleText.style.display = 'none';
    bubbleInput.style.display = '';
    bubbleInput.value = String(v);
    placeBubble();
    bubble.classList.add('show');
    bubbleInput.focus();
    bubbleInput.select(); // 默认全选，输入直接替换
  }
  function commitEdit() {
    if (!editing) return;
    let n = parseInt(bubbleInput.value, 10);
    if (!Number.isFinite(n)) n = seedValue();
    editing = false;
    // 先恢复文字节点再淡出：beginEdit 把 bubbleText 设为 none，若关闭时不恢复，
    // 气泡会瞬间变成只剩边框的空胶囊，箭头(--arrow-x 固定 px)相对收缩后的气泡错位，
    // 在 .15s 淡出过渡里就闪一下。恢复文字并清掉自定义箭头位置后再移除 show。
    bubbleText.textContent = String(n);
    bubbleText.style.display = '';
    bubbleInput.style.display = 'none';
    bubble.style.removeProperty('--arrow-x'); // 箭头回落到 CSS 默认 50%
    bubble.classList.remove('show');
    setSeed(n); // 实时生效 + 像素同步
  }
  if (bubbleInput) {
    bubbleInput.addEventListener('input', () => {
      const n = parseInt(bubbleInput.value, 10);
      if (Number.isFinite(n) && seedInput()) { seedInput().value = String(n); fireSeed(seedInput()); renderSeed(); }
    });
    bubbleInput.addEventListener('blur', commitEdit);
    bubbleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); bubbleInput.blur(); }
      else if (e.key === 'Escape') {
        editing = false;
        // 同 commitEdit：取消编辑也要恢复文字节点再淡出，避免空胶囊闪烁 + 箭头错位。
        bubbleText.textContent = String(seedValue());
        bubbleText.style.display = '';
        bubbleInput.style.display = 'none';
        bubble.style.removeProperty('--arrow-x');
        bubble.classList.remove('show');
      }
    });
  }

  // ==== 三按钮：− / 随机(-1) / + ；-1 状态下点±先随机 ====
  function randomSeed() { return Math.floor(Math.random() * 2147483647); }
  const minusBtn = document.getElementById('jvDockSeedMinus');
  const plusBtn = document.getElementById('jvDockSeedPlus');
  const rndBtn = document.getElementById('jvDockSeedRnd');
  if (minusBtn) minusBtn.addEventListener('click', (e) => { e.stopPropagation(); const v = seedValue(); setSeed(v < 0 ? randomSeed() : v - 1); });
  if (plusBtn) plusBtn.addEventListener('click', (e) => { e.stopPropagation(); const v = seedValue(); setSeed(v < 0 ? randomSeed() : v + 1); });
  if (rndBtn) rndBtn.addEventListener('click', (e) => { e.stopPropagation(); setSeed(-1); });

  // 页面切换后重绘种子（切到别的页输入框不同）；首帧绘制一次。
  const _origApply = window.jvDockApplyPage;
  window.jvDockApplyPage = function (page) {
    if (_origApply) _origApply(page);
    renderSeed();
    if (typeof window.jvDockSyncGen === 'function') window.jvDockSyncGen();
    if (!dock.classList.contains('folded')) requestAnimationFrame(placeBubble);
  };
  requestAnimationFrame(renderSeed);
  window.addEventListener('resize', () => { if (bubble && bubble.classList.contains('show')) placeBubble(); });
})();
