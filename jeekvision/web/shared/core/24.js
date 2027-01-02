function stRenderStoryboard() {
  const box = document.getElementById('stTimeline');
  const axis = document.getElementById('stTimelineAxis');
  const hint = document.getElementById('stStoryHint');
  if (!box) return;
  if (typeof stSyncWinCfgVisibility === 'function') stSyncWinCfgVisibility();
  const sec = Number(document.getElementById('stSeconds')?.value || 5);
  const mode = document.getElementById('stWinMode')?.value || 'auto';
  // Storyboard mode: top level = shots (each has its own prompt); inner = multi-diffusion segments.
  if (state.video.shotsMode && (state.video.shots || []).length) {
    box.classList.add('shots');
    box.onmousedown = stTimelineDragStart;
    const shots = state.video.shots;
    const shotFrames = shots.map(s => secToFrames(Math.max(2.5, Number(s.seconds) || 5)));
    const totalFrames = shotFrames.reduce((a, b) => a + b, 0);
    const pct = n => (n / Math.max(1, totalFrames) * 100).toFixed(3);
    const totalSec = totalFrames / 24;
    let wf = jvSnapWinFrames(document.getElementById('stWinF')?.value || 141);
    let wo = jvSnapWinOverlap(document.getElementById('stWinO')?.value || jvDefaultOverlap(wf), wf);
    const winMode = document.getElementById('stWinMode')?.value || 'auto';
    const colors = [
      ['rgba(124,58,237,.14)', 'rgba(124,58,237,.55)'],
      ['rgba(5,150,105,.13)', 'rgba(5,150,105,.5)'],
      ['rgba(217,119,6,.13)', 'rgba(217,119,6,.5)'],
      ['rgba(124,58,237,.13)', 'rgba(124,58,237,.5)']
    ];
    const totalTxt = shots.map((s, i) => `[ 视频${i + 1} ${shotFrames[i]}帧 ]`).join(' · ');
    let html = `<div class="st-tl-total">总帧数 ${totalFrames}帧 ${totalTxt}</div>`;
    const boxPx = Math.max(320, box.clientWidth || 1000);   // 用于分段胶囊按实际像素降级
    let cursor = 0;
    shotFrames.forEach((sf, i) => {
      const s0 = cursor, s1 = cursor + sf;
      const [bg, edge] = colors[i % colors.length];
      const cardPx = sf / Math.max(1, totalFrames) * boxPx;
      // 所见即所得：智能/关闭模式下后端 shots 每镜都是整段直出，不做自动编排；
      // 只有手动模式才按用户设置的分段帧数滚动，时间轴与引擎实际行为一致。
      const useWindow = winMode === 'manual' && sf > wf;
      let segHtml = '';
      if (useWindow) {
        const step = Math.max(17, wf - wo);
        const wins = [];
        let ws = 0;
        while (ws < sf) {
          const we = Math.min(sf, ws + wf);
          wins.push({ start: ws, end: we });
          if (we >= sf) break;
          ws += step;
        }
        wins.forEach((w, k) => {
          const lp = (w.start / sf * 100), lw = ((w.end - w.start) / sf * 100);
          const segPx = (w.end - w.start) / Math.max(1, totalFrames) * boxPx;
          const centerPct = lp + lw / 2;
          const secTxt = `${((w.end - w.start) / 24).toFixed(1)}s`, fTxt = `${w.end - w.start}f`;
          segHtml += stSegCapsule(segPx, centerPct, k + 1, secTxt, fTxt);
          if (k > 0) {
            segHtml += `<span class="st-tl-seg-div" style="left:${lp.toFixed(2)}%;"></span>`;
            const ovS = Math.max(wins[k - 1].start, w.start), ovE = Math.min(wins[k - 1].end, w.end);
            if (ovE > ovS) {
              const ovPx = (ovE - ovS) / Math.max(1, totalFrames) * boxPx;
              const fadeLbl = ovPx >= 30 ? `<span class="st-tl-fade-lbl">${ovE - ovS}f</span>` : '';
              segHtml += `<span class="st-tl-fade" style="left:${(ovS / sf * 100).toFixed(2)}%;width:${((ovE - ovS) / sf * 100).toFixed(2)}%;">${fadeLbl}</span>`;
            }
          }
        });
      } else {
        segHtml += stSegCapsule(cardPx, 50, 1, `${(sf / 24).toFixed(1)}s`, `${sf}f`);
      }
      html += `<div class="st-tl-shot${i === (state.video.activeShot || 0) ? ' active' : ''}" data-shot="${i}" style="left:${pct(s0)}%;width:${pct(sf)}%;--sc-bg:${bg};--sc-edge:${edge};" title="视频${i + 1} · ${(sf / 24).toFixed(1)}s · ${sf}帧\n单击选中 · 拖动换位 · 拖左右缘改时长">
        <div class="st-tl-shot-segs">${segHtml}</div>
        <div class="st-tl-shot-foot">视频 ${i + 1} · ${(sf / 24).toFixed(1)}s · ${sf}帧</div>
        <span class="st-tl-grip left" title="向左拖动增加本片段时长，向右拖动减少"></span>
        <span class="st-tl-grip right" title="向右拖动增加本片段时长，向左拖动减少"></span>
      </div>`;
      // 视频片段之间的承接过渡：不再显示颜色块
      cursor = s1;
    });
    box.innerHTML = html;
    if (hint) hint.textContent = `${stGetSize().size} · ${shots.length} 镜连拍 · ${totalFrames}帧 · ${totalSec.toFixed(1)}s`;
    if (axis) axis.innerHTML = Array.from({ length: 6 }, (_, i) => {
      const pos = i === 0 ? 0 : i === 5 ? 100 : i * 20;
      const tf = i === 0 ? 'none' : i === 5 ? 'translateX(-100%)' : 'translateX(-50%)';
      return `<span style="left:${pos}%;transform:${tf};">${(totalSec * i / 5).toFixed(1)}s</span>`;
    }).join('');
    return;
  }
  // 单视频片段与多视频片段共用同一套卡片排版，保证时间轴尺寸/观感一致（仅不启用拖动换位）。
  box.classList.add('shots');
  box.onmousedown = null;
  const total = secToFrames(sec);
  let wf = jvSnapWinFrames(document.getElementById('stWinF')?.value || 141);
  let wo = jvSnapWinOverlap(document.getElementById('stWinO')?.value || jvDefaultOverlap(wf), wf);
  // 所见即所得：智能模式直接采用后端 preview 的权威预测（段数/窗口帧/重叠帧），
  // 后端 preview 与 worker 共用同一套判据，时间轴显示的就是实际生成值；
  // 手动模式严格按用户配置的窗口帧数滚动；关闭模式整段直出。
  let useWindow = false, modeLabel = '整段直出';
  let segReason = '';
  const autoSeg = (mode === 'auto') ? jvAutoSegFromPreview() : null;
  if (mode === 'manual') { useWindow = true; modeLabel = '手动分段'; }
  else if (mode === 'auto' && autoSeg && autoSeg.beats >= 2) {
    wf = autoSeg.wf; wo = autoSeg.wo;
    useWindow = true; modeLabel = `智能分段（${autoSeg.beats} 段）`;
    segReason = autoSeg.note || '';
  } else if (mode === 'auto' && autoSeg) {
    segReason = autoSeg.note || '';
  }
  // 智能反推或手动输入可能超出滑块值域，钳制后再画时间轴与回填，保证显示值=实际发送值。
  wf = Math.min(389, Math.max(73, wf));
  wo = Math.min(107, Math.max(22, Math.min(wo, wf - 17)));
  const windows = [];
  if (useWindow) {
    const step = Math.max(17, wf - wo);
    let start = 0;
    while (start < total) {
      const end = Math.min(total, start + wf);
      windows.push({ start, end });
      if (end >= total) break;
      start += step;
    }
  } else {
    windows.push({ start: 0, end: total });
  }
  const pct = n => (n / Math.max(1, total) * 100).toFixed(3);
  const boxPx = Math.max(320, box.clientWidth || 1000);
  const totalTip = I18n.t('tip.timeline.total', { frames: total, sec: sec.toFixed(1) });
  let html = `<div class="st-tl-total" title="${totalTip}">${I18n.t('ui.totalFramesShort', { frames: total, sec: sec.toFixed(1) })}</div>`;
  // 单片段头也用与多视频片段一致的卡片 + 分段胶囊排版，观感统一。
  const [bg, edge] = ['rgba(124,58,237,.14)', 'rgba(124,58,237,.55)'];
  let segHtml = '';
  windows.forEach((w, i) => {
    const segPx = (w.end - w.start) / Math.max(1, total) * boxPx;
    const centerPct = ((w.start + w.end) / 2 / Math.max(1, total) * 100);
    const secTxt = `${((w.end - w.start) / 24).toFixed(1)}s`, fTxt = `${w.end - w.start}f`;
    segHtml += stSegCapsule(segPx, centerPct, i + 1, secTxt, fTxt);
    if (i > 0) {
      segHtml += `<span class="st-tl-seg-div" style="left:${pct(w.start)}%;"></span>`;
      const ovS = Math.max(windows[i - 1].start, w.start), ovE = Math.min(windows[i - 1].end, w.end);
      if (ovE > ovS) {
        const ovPx = (ovE - ovS) / Math.max(1, total) * boxPx;
        const fadeLbl = ovPx >= 30 ? `<span class="st-tl-fade-lbl">${ovE - ovS}f</span>` : '';
        segHtml += `<span class="st-tl-fade" style="left:${pct(ovS)}%;width:${pct(ovE - ovS)}%;">${fadeLbl}</span>`;
      }
    }
  });
  html += `<div class="st-tl-shot single" style="left:0;width:100%;--sc-bg:${bg};--sc-edge:${edge};" title="单片段头 · ${sec.toFixed(1)}s · ${total}帧">
    <div class="st-tl-shot-segs">${segHtml}</div>
    <div class="st-tl-shot-foot">单片段头 · ${sec.toFixed(1)}s · ${total}帧</div>
  </div>`;
  box.innerHTML = html;
  const frac = (n) => `${(n / 24).toFixed(1)}s`;
  const curSize = stGetSize().size;
  if (hint) {
    hint.textContent = `${curSize} · ${modeLabel} · ${windows.length} 段${useWindow ? ` · 每段 ${frac(wf)} / 重叠 ${frac(wo)}` : ''}`;
    hint.title = segReason || hint.textContent;
  }
  if (axis) axis.innerHTML = Array.from({length: 6}, (_, i) => {
    const pos = i === 0 ? 0 : i === 5 ? 100 : i * 20;
    const tf = i === 0 ? 'none' : i === 5 ? 'translateX(-100%)' : 'translateX(-50%)';
    return `<span style="left:${pos}%;transform:${tf};">${(sec * i / 5).toFixed(1)}s</span>`;
  }).join('');
  // 智能模式按配置自动回填窗口帧数与重叠帧数，让滑块与实际分段一致。
  if (useWindow) {
    const wfEl = document.getElementById('stWinF'), woEl = document.getElementById('stWinO');
    if (wfEl) wfEl.value = String(wf);
    if (woEl) woEl.value = String(wo);
    const pF = document.getElementById('stWinF'), pO = document.getElementById('stWinO');
    if (pF) pF.value = String(wf);
    if (pO) pO.value = String(wo);
  }
}

/* 时间轴卡片交互：单击选中、拖动卡片换位、拖右缘改时长。 */
let _stDrag = null;
function stTimelineDragStart(e) {
  if (e.button !== 0) return;
  const box = document.getElementById('stTimeline');
  const card = e.target.closest?.('.st-tl-shot');
  if (!box || !card) return;
  const i = Number(card.dataset.shot);
  const shot = state.video.shots?.[i];
  if (!shot) return;
  e.preventDefault();
  const gripEl = e.target.closest?.('.st-tl-grip');
  const edge = !!gripEl;
  const edgeLeft = !!gripEl?.classList.contains('left');
  const startSec = Number(shot.seconds) || 5;
  const totalSec = (state.video.shots || []).reduce((a, s) => a + (Number(s.seconds) || 5), 0);
  const pxPerSec = box.getBoundingClientRect().width / Math.max(1, totalSec);
  const ghost = document.createElement('div');
  ghost.className = 'st-tl-ghost';
  ghost.style.left = `${card.offsetLeft}px`;
  ghost.style.width = `${card.offsetWidth}px`;
  ghost.textContent = edge ? `视频 ${i + 1} · ${startSec.toFixed(1)}s` : `视频 ${i + 1} → `;
  box.appendChild(ghost);
  _stDrag = {
    i, box, card, ghost, edge, edgeLeft,
    startX: e.clientX, startY: e.clientY,
    startSec, pxPerSec, cardLeft: card.offsetLeft, cardW: card.offsetWidth,
    newSec: startSec, moved: false, target: i
  };
  document.addEventListener('mousemove', stTimelineDragMove);
  document.addEventListener('mouseup', stTimelineDragEnd, { once: true });
}
function stTimelineDragMove(e) {
  if (!_stDrag) return;
  const d = _stDrag;
  const dx = e.clientX - d.startX;
  if (!d.moved && Math.abs(dx) < 3 && Math.abs(e.clientY - d.startY) < 3) return;
  d.moved = true;
  if (d.edge) {
    // 左缘：向左拖(dx<0)=增加本片段帧数，向右拖(dx>0)=减少；右缘相反。
    // 无论左右缘，都只改当前视频片段，绝不触碰相邻视频片段。
    const deltaSec = d.edgeLeft ? -dx / d.pxPerSec : dx / d.pxPerSec;
    const sec = Math.round(Math.max(2.5, Math.min(60, d.startSec + deltaSec)) * 2) / 2;
    d.newSec = sec;
    const newW = Math.max(24, sec * d.pxPerSec);
    if (d.edgeLeft) {
      // 左缘拉伸：右边界固定，只移动左边界
      d.ghost.style.left = `${d.cardLeft + d.cardW - newW}px`;
    } else {
      // 右缘拉伸：左边界固定，只移动右边界
      d.ghost.style.left = `${d.cardLeft}px`;
    }
    d.ghost.style.width = `${newW}px`;
    d.ghost.textContent = `视频 ${d.i + 1} · ${sec.toFixed(1)}s`;
  } else {
    const rect = d.box.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const cards = [...d.box.querySelectorAll('.st-tl-shot')];
    let target = cards.findIndex(c => relX < c.offsetLeft + c.offsetWidth / 2);
    if (target < 0) target = cards.length - 1;
    d.target = Math.max(0, Math.min(cards.length - 1, target));
    const maxLeft = Math.max(0, d.box.clientWidth - d.card.offsetWidth);
    d.ghost.style.left = `${Math.max(0, Math.min(maxLeft, d.card.offsetLeft + dx))}px`;
    d.ghost.style.width = `${d.card.offsetWidth}px`;
    d.ghost.textContent = `视频 ${d.i + 1} → ${d.target + 1}`;
  }
}
function stTimelineDragEnd() {
  document.removeEventListener('mousemove', stTimelineDragMove);
  if (!_stDrag) return;
  const d = _stDrag;
  _stDrag = null;
  d.ghost.remove();
  if (!d.moved) { stSelectShot(d.i); return; }
  if (d.edge) {
    if (Math.abs(d.newSec - d.startSec) >= 0.01) stSetShotSeconds(d.i, d.newSec);
    return;
  }
  if (d.target !== d.i) {
    const shots = state.video.shots || [];
    const moved = shots.splice(d.i, 1)[0];
    shots.splice(d.target, 0, moved);
    state.video.activeShot = d.target;
    stRenderShotTabs();
    stRenderShots();
    stOnCanvas();
    schedulePreview?.();
  } else {
    stSelectShot(d.i);
  }
}

function stLoraOptionsHtml() {
  const loras = appStatus?.models?.available_loras || [];
  const role = inferVideoTargetRoleJs();
  const html = buildGroupedLoraHtml(loras, role, true, false);
  return html.replace(/<option value="/g, '<option value="');
}

// 视频主 LoRA 槽：只列加速/蒸馏 LoRA（自动匹配 + 4/8 步 + pika），不含风格 LoRA。
function stLoraPrimaryOptionsHtml() {
  // 主 LoRA 行开放全部已安装 LoRA，分组仅提示匹配度，不隐藏任何用户自装 LoRA。
  const loras = appStatus?.models?.available_loras || [];
  const role = inferVideoTargetRoleJs();
  return buildGroupedLoraHtml(loras, role, true, false);
}

// 视频叠加 LoRA 行：同样开放全部已安装 LoRA，供自由搭配测试。
function stLoraStyleOptionsHtml() {
  const loras = appStatus?.models?.available_loras || [];
  return `<option value="none">不使用</option>` +
    loras.map(l => `<option value="${esc(l.filename)}" data-i18n-skip title="${esc(l.desc || (window.I18n?.text ? I18n.text(loraPurposeJs(l)) : loraPurposeJs(l)))}">${loraOptionLabelJs(l, true)}</option>`).join('');
}

// 切换视频底座后实时重算 LoRA"匹配当前底座"分组。
// 只重建下拉 option，不触碰 stLoras 里的选择值，也不改精度/采样器门禁。
function stRefreshLoraGroups() {
  const m = appStatus?.models || {};
  const loras = m.available_loras || [];
  const wantRole = inferVideoTargetRoleJs();

  // 主工作台：stLoraRows 每一行下拉
  const rows = document.getElementById('stLoraRows');
  if (rows) {
    const primaryHtml = stLoraPrimaryOptionsHtml();
    const styleHtml = stLoraStyleOptionsHtml();
    rows.querySelectorAll('select[data-st-lora-row]').forEach(sel => {
      const prev = sel.value;
      const i = Number(sel.dataset.stLoraRow);
      sel.innerHTML = (i === 0 ? primaryHtml : styleHtml);
      if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
    });
  }

  // 旧版/新手 select 注册表：同样按新底座重分组，但保留各自选中值。
  const vidHtml = buildGroupedLoraHtml(loras, wantRole, true, false);
  ['bVidLora', 'pvLora'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = vidHtml;
    if (prev && [...el.options].some(o => o.value === prev)) el.value = prev;
  });
}

function stSyncLorasToState() {
  const first = stLoras[0] || { file: 'auto', strength: 1.0 };
  state.video.lora = first.file || 'auto';
  state.video.loraStr = Number(first.strength) || 1.0;
  state.video.loraStack = stLoras.slice(1)
    .filter(l => l.file && l.file !== 'none')
    .map(l => ({ file: l.file, strength: Number(l.strength) || 0.8 }));
  const sigEl = document.getElementById('stLoraSigma');
  const blkEl = document.getElementById('stLoraBlocks');
  if (sigEl) sigEl.value = state.video.loraSigma || '';
  if (blkEl) blkEl.value = state.video.loraBlocks || '';
}

// 0.6.3 LoRA 门控：:sigma=<lo>..<hi> 与 :blocks=<spec> 随工作流快照保存，留空不注入。
function stOnLoraGateChange() {
  state.video.loraSigma = (document.getElementById('stLoraSigma')?.value || '').trim();
  state.video.loraBlocks = (document.getElementById('stLoraBlocks')?.value || '').trim();
  if (typeof wfPersistTemp === 'function') wfPersistTemp();
}

function stRenderLoras() {
  const box = document.getElementById('stLoraRows');
  if (!box) return;
  const primaryHtml = stLoraPrimaryOptionsHtml();
  const styleHtml = stLoraStyleOptionsHtml();
  box.innerHTML = stLoras.map((l, i) => `
    <div class="st-lora-row">
      <select class="st-select" data-st-lora-row="${i}" onchange="stLoraChange(${i},'file',this.value)">${i === 0 ? primaryHtml : styleHtml}</select>
      <input class="st-input" type="number" step="0.1" min="0" max="2" value="${Number.isInteger(Number(l.strength)) ? Number(l.strength).toFixed(1) : l.strength}" oninput="stLoraChange(${i},'strength',parseFloat(this.value)||1.0)" />
      <button class="st-btn ghost" onclick="stRemoveLora(${i})">移除</button>
    </div>`).join('');
  box.querySelectorAll('select[data-st-lora-row]').forEach(sel => {
    const row = stLoras[Number(sel.dataset.stLoraRow)];
    if (row && [...sel.options].some(o => o.value === row.file)) sel.value = row.file;
  });
  stSyncLorasToState();
  stApplyTips();
}

function stAddLora() {
  if (stLoras.length >= 8) return toast('最多 8 个 LoRA');
  stLoras.push({ file: 'none', strength: 0.8 });
  stRenderLoras();
}

function stRemoveLora(i) {
  if (stLoras.length <= 1) return toast('至少保留一个 LoRA 行');
  stLoras.splice(i, 1);
  stRenderLoras();
}

function stLoraChange(i, field, value) {
  if (!stLoras[i]) return;
  stLoras[i][field] = value;
  stSyncLorasToState();
  // 加速 LoRA 的具体步数在生成时按模型自动分配，步数框始终保持 0（自动），不在此回填。
  if (i === 0 && field === 'file' && !value) stLoras[0].file = 'auto';
  schedulePreview();
}

function stPickMedia(kind) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = kind === 'image' ? 'image/*' : (kind === 'video' ? 'video/*' : 'audio/*');
  inp.multiple = true;
  inp.onchange = () => { stImportFiles(Array.from(inp.files || []), kind); };
  inp.click();
}
async function stImportFiles(files, kind) {
  let ok = 0, dup = 0;
  const added = [];
  for (const f of files || []) {
    try {
      // Upload needs multipart/form-data; apiJson always forces application/json.
      const fd = new FormData(); fd.append('file', f);
      const resp = await fetch('/api/upload', { method: 'POST', body: fd });
      const res = await resp.json();
      if (!resp.ok) throw new Error(res.detail || '上传失败');
      if (kind !== 'any' && res.media_type && res.media_type !== kind) {
        toast(window.I18n?.language === 'en' ? `Only ${kind} files are supported here` : `此处仅支持导入${kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'}素材`);
        continue;
      }
      const path = res.path || res.file_path || '';
      if (stMedia.some(x => x.path === path)) { dup++; continue; }
      stMedia.push({ path, url: res.url || '', name: res.orig_name || f.name, media_type: res.media_type || (kind === 'any' ? 'image' : kind) });
      added.push(path);
      ok++;
    } catch (err) {
      toast(`导入 ${f.name} 失败：${err.message || err}`);
    }
  }
  if (ok) stSaveMediaOrder();
  stRenderMedia();
  stRenderImgMedia();
  stRenderSlots();
  if (ok || dup) toast(`已导入 ${ok} 个素材${dup ? `，${dup} 个重复素材已复用缓存` : ''}，点缩略图加入槽位`);
  return added;
}

// 媒体库拖拽顺序持久化：存到项目目录 uploads/.media_order.json（随项目走，换机器也有效）。
// 后端 /api/media/library 已按该顺序返回，前端拖拽后异步上报即可。
function stSaveMediaOrder() {
  const names = stMedia.map(x => x.filename || (x.path || '').split(/[\\/]/).pop()).filter(Boolean);
  apiJson('/api/media/library/order', { method: 'POST', body: JSON.stringify({ names }) })
    .catch(() => {});
}

async function stLoadMediaLibrary() {
  try {
    const res = await apiJson('/api/media/library');
    for (const item of res.items || []) {
      if (!stMedia.some(x => x.path === item.path)) stMedia.push(item);
    }
    stRenderMedia();
    stRenderImgMedia();
    // 关闭重开 / 打开工作流后，媒体库就绪时把工作台槽位里已记录的素材重新补齐。
    stRehydrateWorkbenchSlots?.();
  } catch (e) { console.warn('媒体库载入失败', e); }
}

// 工作台槽位只缓存 path，恢复时若媒体库尚未就绪会漏填；媒体库就绪后按完整对象回填并刷新。
function stRehydrateWorkbenchSlots() {
  if (!stShotWorkbench.length) return;
  let changed = false;
  const byPath = new Map((galleryItems || []).map(x => [x.path, x]).concat(stMedia.map(x => [x.path, x])));
  stShotWorkbench.forEach(w => {
    if (!w?.modeSlots) return;
    ['ref', 'fl'].forEach(mode => {
      ['image', 'video', 'audio'].forEach(kind => {
        const arr = w.modeSlots[mode]?.[kind];
        if (!Array.isArray(arr)) return;
        arr.forEach((slot, idx) => {
          // 已恢复完整对象则跳过；仅剩 path 的按媒体库补全 url/name 等字段。
          if (slot && slot.url) return;
          const p = typeof slot === 'string' ? slot : slot?.path;
          const full = p && byPath.get(p);
          if (full) { arr[idx] = { ...full }; changed = true; }
        });
      });
    });
  });
  const active = state.video.activeShot || 0;
  stLoadWorkbench?.(active);
  stRenderSlots?.();
  stPersistWorkbench?.();
  if (changed) stSaveWorkbench?.(active);
}

// 视频素材格子只显示首帧静态图：避免把播放器塞进格子导致叉按钮点不到。
function stThumbUrl(m) {
  const url = m.url || '';
  if (m.media_type !== 'video') return url;
  // uploads 里的落盘名带时间戳前缀，与 m.name(原始名)不一致；从 url 末段取落盘名才找得到文件。
  const fn = (url.split('/').pop() || m.name || '').split('?')[0];
  let kind = 'upload';
  if (url.includes('/outputs/videos/')) kind = 'video';
  else if (url.includes('/outputs/images/')) kind = 'image';
  return '/api/gallery/thumb?kind=' + kind + '&name=' + encodeURIComponent(fn);
}
// 固定波形装饰（生成真实波形成本高，用静态图形即可）。
const ST_AUDIO_WAVE = '<svg viewBox="0 0 120 36" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true"><g fill="#7C3AED">' +
  [3,7,11,6,15,9,20,13,26,17,30,12,24,8,18,11,22,14,28,9,16,6,12,19,25,10,14,7,11,5].map((h,i) =>
    `<rect x="${i*4}" y="${(36-h)/2}" width="2.4" height="${h}" rx="1.2" />`).join('') + '</g></svg>';
const ST_MEDIA_CELL = 58;
/* 媒体库拖拽排序：主媒体条与「全部媒体」浮层共用同一 stMedia 数组，拖后一起重绘即联动。
   注意：图片/视频元素要 pointer-events:none，否则浏览器原生拖拽图片会抢走 div 的 dragstart。 */
let _stMediaDragFrom = -1, _stMediaDragging = false;
function stMediaDragStart(e, i, el) {
  _stMediaDragFrom = i; _stMediaDragging = true;
  stCloseFloatPreview?.();
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', String(i)); } catch (_) {}
  el?.classList.add('dragging');
}
function stMediaDragOver(e, el) {
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('#stMediaStrip .st-media-item, #stMediaFloatGrid .st-media-item').forEach(c => c.classList.remove('dragover'));
  el?.classList.add('dragover');
}
function stMediaDrop(e, i) {
  e.preventDefault();
  const from = _stMediaDragFrom; _stMediaDragFrom = -1;
  if (from < 0 || from === i || from >= stMedia.length || i >= stMedia.length) { stMediaDragEnd(); return; }
  const item = stMedia.splice(from, 1)[0];
  stMedia.splice(i, 0, item);
  stMediaDragEnd();
  stSaveMediaOrder();
  stRenderMedia();
  stRenderMediaFloat?.();       // 浮层开着就一起重绘，两处顺序始终一致
}
function stMediaDragEnd() {
  _stMediaDragFrom = -1; _stMediaDragging = false;
  document.querySelectorAll('#stMediaStrip .st-media-item, #stMediaFloatGrid .st-media-item').forEach(c => c.classList.remove('dragover', 'dragging'));
}
function stMediaCellHtml(m, i) {
  const thumb = m.media_type === 'audio'
    ? `<div class="st-audio-art">${ST_AUDIO_WAVE}</div>`
    : `<img src="${esc(stThumbUrl(m))}" alt="" />`;
  return `<div class="st-media-item" data-mi="${i}" draggable="true" ondragstart="stMediaDragStart(event,${i},this)" ondragover="stMediaDragOver(event,this)" ondrop="stMediaDrop(event,${i})" ondragend="stMediaDragEnd()" onmouseenter="stPreviewMedia(this,${i},true)" onmouseleave="stPreviewMedia(this,${i},false)" onclick="stAddMediaToSlot(${i})" data-tip="点击加入素材库 · 拖动排序">${thumb}<span class="st-media-typ">${esc(m.name || '')}</span><button type="button" class="st-media-x" data-tip="从媒体库移除并删除缓存文件" draggable="false" onclick="event.stopPropagation();stRemoveMedia(${i})">×</button></div>`;
}
function stRenderMedia() {
  const box = document.getElementById('stMediaStrip');
  if (!box) return;
  if (!stMedia.length) {
    box.innerHTML = '<div class="st-media-empty" data-tip="导入图片、视频或音频作为参考素材">导入素材</div>';
    return;
  }
  // 一行能放几个正方形格子（格子 58px + 固定间隙 7px），与 .st-media-strip 的 gap 保持一致。
  const w = box.clientWidth || 560;
  const maxN = Math.max(1, Math.floor((w + 7) / (ST_MEDIA_CELL + 7)));
  let html = '';
  if (stMedia.length > maxN) {
    const show = Math.max(1, maxN - 1);
    for (let i = 0; i < show; i++) html += stMediaCellHtml(stMedia[i], i);
    html += `<div class="st-media-more" onclick="stToggleMediaFloat()" data-tip="${I18n.t('tip.media.expandAll', { n: stMedia.length })}">+${stMedia.length - show}</div>`;
  } else {
    html = stMedia.map((m, i) => stMediaCellHtml(m, i)).join('');
  }
  box.innerHTML = html;
  stMarkUsedMedia?.();
}

/* 媒体浮层：一行占位在主 UI，点击折叠按钮在浮层展开全部媒体，点击加入素材格，已加入标记 ✅ */
function stUsedPaths() {
  const set = new Set();
  // 图片参考会先预处理：槽位 path 是临时预处理文件，原始素材路径在 srcPath。
  // 媒体库格子用原始 path，故两者都要计入，否则图片的「已加入」✅ 判定失败。
  Object.values(stSlots).forEach(arr => arr.forEach(x => {
    if (x.path) set.add(x.path);
    if (x.srcPath) set.add(x.srcPath);
  }));
  return set;
}
function stMarkUsedMedia() {
  const used = stUsedPaths();
  document.querySelectorAll('#stMediaStrip .st-media-item').forEach((el) => {
    const m = stMedia[Number(el.dataset.mi)];
    el.classList.toggle('used', !!(m && used.has(m.path)));
  });
  document.querySelectorAll('#stMediaFloatGrid .st-media-item').forEach((el) => {
    const m = stMedia[Number(el.dataset.mi)];
    el.classList.toggle('used', !!(m && used.has(m.path)));
  });
}
let _stMediaFloatOpen = false;
function stToggleMediaStrip() {
  const strip = document.getElementById('stMediaStrip');
  const btn = document.getElementById('stMediaFold');
  if (!strip) return;
  const open = strip.classList.toggle('expanded');
  btn?.classList.toggle('open', open);
  btn && (btn.title = open ? '收起媒体库' : '展开媒体库');
}
function stToggleMediaFloat() {
  const fl = document.getElementById('stMediaFloat');
  if (fl) { fl.remove(); _stMediaFloatOpen = false; document.removeEventListener('mousedown', stMediaFloatOutside, true); return; }
  const main = document.querySelector('.st-main');
  const strip = document.getElementById('stMediaStrip');
  const mediaCard = strip?.closest('.st-card');
  const rmCard = document.getElementById('stRefmodList')?.closest('.st-card');
  if (!main || !mediaCard || !rmCard) return;
  // 用相对 .st-main 的 content 坐标定位：面板是 .st-main 子元素，滚动时随内容一起翻页。
  const mr = mediaCard.getBoundingClientRect(), rr = rmCard.getBoundingClientRect(), sr = strip.getBoundingClientRect();
  const w = Math.round(rr.width), h = Math.round(rr.height * 2);
  const panel = document.createElement('div');
  panel.id = 'stMediaFloat'; panel.className = 'st-media-float jv-dropzone';
  panel.dataset.drop = 'stMedia'; panel.dataset.dropAccept = 'image/*,video/*,audio/*';
  panel.style.width = w + 'px';
  panel.style.height = h + 'px';
  // 顶部与媒体库卡片顶部对齐；横向放到媒体库右边（RefMod 卡片左侧）。
  panel.style.top = (mr.top - main.getBoundingClientRect().top + main.scrollTop) + 'px';
  const gapLeft = mr.right - main.getBoundingClientRect().left + main.scrollLeft + 10;
  panel.style.left = Math.max(0, gapLeft) + 'px';
  main.appendChild(panel);
  _stMediaFloatOpen = true;
  stRenderMediaFloat();
  document.addEventListener('mousedown', stMediaFloatOutside, true);
}
