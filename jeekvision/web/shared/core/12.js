function renderDeviceMonitor(d) {
  renderSpecCard(d);
  const cpu = d.cpu || {}, mem = d.memory || {}, disk = d.disk || {}, gpu = d.gpu || {};
  const tempPct = t => Math.min(100, Math.max(0, Number(t) || 0));
  const cpuItems = getDevMetrics('cpu').map(() => ({ name: 'CPU', val: `${(cpu.usage ?? 0).toFixed(0)}%`, pct: cpu.usage ?? 0, w: PCT_PROBE, title: ML('CPU 占用率') }));
  paintDevGroup('cpu', 'CPU', cpuItems);

  const memOpts = getDevMetrics('memory'), pfOpts = getDevMetrics('pagefile'), virtualOn = pfOpts.includes('virtualmem'), spillOn = pfOpts.includes('spill');
  const virtualmemItem = () => { const used = Number(mem.pagefile_used_gb) || 0, total = Number(mem.pagefile_gb) || 0;
    return { name: ML('虚拟内存'), val: `${fmtGb(used)}/${fmtGb(total)} GB`, pct: total ? Math.min(100, used / total * 100) : 0,
             w: fracGbProbe(total), compact: true, dev: 'memory', title: ML('Windows 系统页面文件已用/设定，物理内存不足时的系统级兜底；Tela 换页目录不计入') }; };
  const spillItem = () => { const used = Number(mem.spill_used_gb) || 0, pool = (Number(gpu.vram_total_gb) || 0) + (Number(mem.total_gb) || 0);
    return { name: ML('换页文件'), val: `${used.toFixed(1)} GB`, pct: pool ? Math.min(100, used / pool * 100) : 0,
             w: GB_PROBE, compact: true, dev: 'memory', title: ML('显存和内存装不下时，引擎把模型权重切片暂存到 --spill-dir；占用即内存缺口，走磁盘所以会变慢') }; };
  const memItems = memOpts.map(m => {
    if (m === 'used') return { name: ML('内存用量'), val: `${(mem.used_gb ?? 0).toFixed(1)} GB`, pct: mem.usage ?? 0, w: GB_PROBE, title: ML('已用物理内存') };
    return { name: ML('内存'), val: `${(mem.usage ?? 0).toFixed(0)}%`, pct: mem.usage ?? 0, w: PCT_PROBE, title: ML('物理内存占用率') };
  });
  paintDevGroup('memory', ML('内存'), memItems);

  const dSel = String(disk.drive || devCfg.diskDrive || 'disk2');
  const dIdx = /^disk(\d+)$/i.exec(dSel)?.[1] ?? '';
  const dLabel = dIdx !== ''
    ? ML('磁盘') + dIdx
    : (String(disk.letters || '').split(',').filter(Boolean)[0] || ML('硬盘'));
  const diskOpts = getDevMetrics('disk');
  const diskItems = [];
  if (diskOpts.includes('active')) {
    diskItems.push({ name: dLabel, val: `${(disk.active ?? 0).toFixed(0)}%`, pct: disk.active ?? 0, w: PCT_PROBE, title: ML('磁盘忙碌时间占比') });
  }
  if (diskOpts.includes('rw')) {
    diskItems.push({ name: ML('读'), val: formatDiskSpeed(disk.read_mbps ?? 0), w: SPEED_PROBE, gold: true, compact: true, title: ML('磁盘读取速度') });
    diskItems.push({ name: ML('写'), val: formatDiskSpeed(disk.write_mbps ?? 0), w: SPEED_PROBE, gold: true, compact: true, title: ML('磁盘写入速度') });
  }
  paintDevGroup('disk', dLabel, diskItems);

  const tail = [...(spillOn ? [spillItem()] : []), ...(virtualOn ? [virtualmemItem()] : [])];
  if (!gpu.ok && !gpu.name) {
    paintDevGroup('gpu', 'GPU', [{ name: 'GPU', val: ML('未检测到'), pct: 0, title: ML('未检测到可用显卡') }, ...tail]); layoutDevStrip(); return;
  }
  const gpuItems = getDevMetrics('gpu').map(m => {
    if (m === 'vram') {
      const used = Number(gpu.vram_used_gb) || 0, total = Number(gpu.vram_total_gb) || 0;
      const pct = total ? (used / total * 100) : 0;
      return { name: ML('显存用量'), val: `${fmtGb(used)}/${fmtGb(total)} GB`, pct,
               w: fracGbProbe(total), compact: true, title: ML('显存已用/总量') };
    }
    if (m === 'totalmem') {
      const vUsed = Number(gpu.vram_used_gb) || 0, vTotal = Number(gpu.vram_total_gb) || 0;
      const mUsed = Number(mem.used_gb) || 0, mTotal = Number(mem.total_gb) || 0;
      const used = vUsed + mUsed, total = vTotal + mTotal;
      const pct = total ? (used / total * 100) : 0;
      return { name: ML('综合内存用量'), val: `${fmtGb(used)}/${fmtGb(total)} GB`, pct, w: fracGbProbe(total), title: ML('显存 + 物理内存合计') };
    }
    if (m === 'temp') {
      const t = Number(gpu.temp_c ?? 0);
      return { name: ML('温度'), val: t > 0 ? `${t.toFixed(0)}°C` : '—', pct: tempPct(t), w: TEMP_PROBE, title: ML('显卡温度') };
    }
    if (m === 'cuda') {
      const cu = Number(gpu.cuda_usage ?? 0) || 0;
      return { name: 'CUDA', val: `${cu.toFixed(0)}%`, pct: cu, w: PCT_PROBE, title: ML('CUDA 核心占用率') };
    }
    return { name: 'GPU', val: `${(gpu.usage ?? 0).toFixed(0)}%`, pct: gpu.usage ?? 0, w: PCT_PROBE, title: ML('显卡占用率') };
  });
  if (tail.length) { const at = gpuItems.findIndex(x => x.name === ML('综合内存用量')); gpuItems.splice(at >= 0 ? at + 1 : gpuItems.length, 0, ...tail); }
  paintDevGroup('gpu', 'GPU', gpuItems);
  layoutDevStrip();
}

let _sysData = null;
async function refreshDeviceMonitor(force = false) {
  try {
    const d = await apiJson('/api/sys/monitor?disk=' + encodeURIComponent(devCfg.diskDrive || 'disk2'));
    _sysData = d;
    renderDeviceMonitor(d);
  } catch (e) {
    if (force) console.warn('device monitor:', e);
  }
}

function startDeviceMonitor() {
  refreshDeviceMonitor();
  if (devTimer) clearInterval(devTimer);
  devTimer = setInterval(() => refreshDeviceMonitor(), 1600);
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => layoutDevStrip());
    document.querySelectorAll('.dev-strip').forEach(strip => ro.observe(strip));
  }
}

/* ================= ANSI TRUECOLOR HUD RENDERER ================= */
const ANSI_16 = [
  '#1e293b', '#ef4444', '#22c55e', '#eab308', '#3b82f6', '#a855f7', '#06b6d4', '#e2e8f0',
  '#64748b', '#f87171', '#4ade80', '#facc15', '#60a5fa', '#c084fc', '#22d3ee', '#ffffff'
];

function ansi256ToCss(n) {
  if (n < 16) return ANSI_16[n] || '#e2e8f0';
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return `rgb(${v},${v},${v})`;
  }
  const idx = n - 16;
  const r = Math.floor(idx / 36), g = Math.floor((idx % 36) / 6), b = idx % 6;
  const cv = x => (x === 0 ? 0 : 55 + x * 40);
  return `rgb(${cv(r)},${cv(g)},${cv(b)})`;
}

function ansiToHtml(raw) {
  const s = String(raw ?? '').replace(/\x1b\[[0-9;?]*[A-Za-ln-z]/g, '');
  const re = /\x1b\[([0-9;]*)m/g;
  let out = '';
  let last = 0;
  let fg = '', bg = '', bold = false, dim = false;
  function emitSpan(text) {
    if (!text) return;
    const escaped = esc(text);
    const styles = [];
    if (fg) styles.push(`color:${fg}`);
    if (bg) styles.push(`background:${bg}`);
    if (bold) styles.push('font-weight:700');
    if (dim) styles.push('opacity:0.72');
    out += styles.length ? `<span style="${styles.join(';')}">${escaped}</span>` : escaped;
  }
  let m;
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) emitSpan(s.slice(last, m.index));
    last = re.lastIndex;
    const parts = (m[1] === '' ? ['0'] : m[1].split(';')).map(x => parseInt(x || '0', 10));
    for (let i = 0; i < parts.length; i++) {
      const c = parts[i];
      if (c === 0) { fg = ''; bg = ''; bold = false; dim = false; }
      else if (c === 1) bold = true;
      else if (c === 2) dim = true;
      else if (c === 22) { bold = false; dim = false; }
      else if (c === 39) fg = '';
      else if (c === 49) bg = '';
      else if (c >= 30 && c <= 37) fg = ANSI_16[c - 30];
      else if (c >= 90 && c <= 97) fg = ANSI_16[c - 90 + 8];
      else if (c >= 40 && c <= 47) bg = ANSI_16[c - 40];
      else if (c >= 100 && c <= 107) bg = ANSI_16[c - 100 + 8];
      else if (c === 38 && parts[i + 1] === 2 && i + 4 < parts.length) {
        fg = `rgb(${parts[i + 2]},${parts[i + 3]},${parts[i + 4]})`; i += 4;
      } else if (c === 48 && parts[i + 1] === 2 && i + 4 < parts.length) {
        bg = `rgb(${parts[i + 2]},${parts[i + 3]},${parts[i + 4]})`; i += 4;
      } else if (c === 38 && parts[i + 1] === 5 && i + 2 < parts.length) {
        fg = ansi256ToCss(parts[i + 2]); i += 2;
      } else if (c === 48 && parts[i + 1] === 5 && i + 2 < parts.length) {
        bg = ansi256ToCss(parts[i + 2]); i += 2;
      }
    }
  }
  if (last < s.length) emitSpan(s.slice(last));
  return out;
}

let userCollapsedLog = false;
let gwHudText = '', gwHudStatusText = '';
// 普通日志行（含 tela 的 "step N/M"、"encode"/"decode" 进度）单独累积：
// tela 的进度走 stdout 普通行而不是 HUD 色块，只靠 gwHudText 会永远卡在"等待进度"。
let gwPlainLog = '', gwProgressText = '';

// 日志自动滚屏：默认跟随最新；用户上翻查看旧日志时暂停，滚回底部自动恢复。
function gwLogAutoScroll(log) {
  if (!log) return;
  if (log.dataset.follow !== '0') log.scrollTop = log.scrollHeight;
}
function gwLogOnScroll(log) {
  if (!log) return;
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 32;
  log.dataset.follow = nearBottom ? '1' : '0';
}

const HUD_STAGE_CN = {
  loading: '加载中', decode: '解码', encode: '文本编码', vae: '解码',
  cond: '条件编码', sampling: '采样', gen: '生成'
};
// tela 0.5.19 阶段按 stdout 顺序推进：loading → encode(文本编码) → step(采样) → decode → done。
// 只认引擎阶段行 / HUD 状态头，取最后出现的阶段；避免把 [tela:perf] 统计里的
// "encode_prompt" 或汇总行里的 "render/decode 35.4 s" 误判成当前阶段。
const TELA_STAGE_CN = {
  loading: '加载模型', model: '加载模型', checkpoint: '加载模型',
  cond: '条件编码', encode: '文本编码',
  step: '采样', sampling: '采样', sample: '采样',
  decode: '解码', vae: '解码',
  audio: '音频生成', upscale: '超分放大',
  done: '封装输出', saved: '封装输出', save: '封装输出'
};
function stDetectStage(raw) {
  let stage = '';
  for (const line of String(raw || '').split('\n')) {
    const s = line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim()
      .replace(/^\[\d\d:\d\d:\d\d\]\s*/, '') // 去掉日志时间戳
      .replace(/^\[Tela\]\s*/, '')      // 去掉引擎行前缀
      .replace(/^[░▒▓█▪▫\s]+/, '');      // 去掉进度块图形
    // 中文阶段里程碑（[Tela] 开始文本编码 / 文本编码完成 / 开始解码 / 解码完成）
    if (/^开始文本编码|^文本编码完成|^开始编码|^编码完成/.test(s)) { stage = '文本编码'; continue; }
    if (/^开始解码/.test(s)) { stage = '解码'; continue; }
    if (/^解码完成/.test(s)) { stage = '封装输出'; continue; }
    if (/^loading\b/i.test(s)) { stage = '加载模型'; continue; }
    if (/^step\s+\d+\s*\/\s*\d+/i.test(s) || /^采样\s+\d+\s*\/\s*\d+\s*步/.test(s)) { stage = '采样'; continue; }
    if (/^done\s+\d+\s*\/\s*\d+/i.test(s) || /^采样完成\s+\d+\s*\/\s*\d+\s*步/.test(s)) { stage = '封装输出'; continue; }
    const m = /^([A-Za-z]+)\b/.exec(s);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (Object.prototype.hasOwnProperty.call(TELA_STAGE_CN, key)) stage = TELA_STAGE_CN[key];
  }
  return stage;
}

function stHudPlainText() {
  const rows = (gwHudText ? gwHudText.split('\n') : []).filter(ln => !ln.includes('▀'));
  return [rows.join('\n'), gwHudStatusText, gwPlainLog, gwProgressText].join('\n').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
}

/* Extract engine fields from the status text and lay them out in the task panel. */
function stParseHudInfo() {
  const raw = stHudPlainText();
  const out = { stage: '', dev: '', prec: '', mp: '', frames: '', arch: '', vram: '', res: '', resBlock: '', ring: '', tops: '', compute: '', step: '', speed: '', phaseTime: '', file: '' };
  const na = x => (!x || /^-+$/.test(String(x).trim())) ? '—' : String(x).trim();
  let m;
  const head = /^\s*([A-Za-z]+)/.exec(gwHudStatusText);
  if (head) out.stage = HUD_STAGE_CN[head[1].toLowerCase()] || '';
  if ((m = /\b((?:RTX|GTX|Arc|Radeon|NVIDIA)[^|\n·]{0,28}?)(?=\s*(?:\||·|$))/i.exec(raw))) out.dev = m[1].trim().replace(/\s*\([^)]*\)\s*$/, '').trim();
  if ((m = /\b(sm[_ ]?\d+)\b/i.exec(raw))) out.arch = m[1].replace(/\s+/g, '_').toLowerCase();
  if ((m = /\b(W4A8|NVFP4|BF16|INT8|INT4|FP16|fp4)\b/i.exec(raw))) out.prec = m[1].toUpperCase();
  else if ((m = /DIT\s+(\S+)/i.exec(raw))) out.prec = m[1];
  if ((m = /(\d+(?:\.\d+)?)\s*MP\b/i.exec(raw))) out.mp = m[1] + ' MP';
  if ((m = /\b(\d+)\s*f\b/i.exec(raw))) out.frames = m[1] + 'f';
  if ((m = /vram\s*([\d.]+\s*\/\s*[\d.]+\s*GB)/i.exec(raw))) out.vram = m[1].trim();
  if ((m = /(\d+)\s*\/\s*(\d+)\s*res\b/i.exec(raw))) { out.res = `${m[1]}/${m[2]}`; out.resBlock = `${m[1]}/${m[2]}`; }
  if ((m = /ring\s+([\d.]+\s*GB\/s|active|inactive)/i.exec(raw))) out.ring = m[1].trim();
  if ((m = /([\d.]+\s*TOPS)/i.exec(raw))) out.tops = m[1].trim();
  if ((m = /compute\s+([A-Za-z0-9_.+-]+)/i.exec(raw))) out.compute = m[1];
  // tela 原生收尾行的三段耗时：enc / dit / dec 用中文标签、原文数值呈现。
  const tmEnc = /(?:enc(?:ode)?)\s+([\d.]*|-+)\s*s\b/i.exec(raw);
  const tmDit = /dit\s+([\d.]*|-+)\s*s\b/i.exec(raw);
  const tmDec = /(?:dec(?:ode)?)\s+([\d.]*|-+)\s*(?:s\b|\))/i.exec(raw);
  if (tmEnc || tmDit || tmDec) {
    out.phaseTime = `编码 ${na(tmEnc?.[1])}s · dit ${na(tmDit?.[1])}s · 解码 ${na(tmDec?.[1])}`;
  }
  // 取最新的 step N/M（step 行，不是 done 汇总），供进度模拟器与步数显示。
  const stepLines = raw.split('\n').filter(l => /\bstep\s+\d+\s*\/\s*\d+/i.test(l));
  const lastStep = stepLines.length ? stepLines[stepLines.length - 1] : '';
  if ((m = /\bstep\s+(\d+)\s*\/\s*(\d+)/i.exec(lastStep))) out.step = `${m[1]}/${m[2]}`;
  // 速度口径（从第一步起算）：tela 收尾行给 "60.2 s/step" 时它是权威；运行中则用
  // step 行之间的累计秒差（见 gwSimAvgStepSec）算真实单步均速。绝不拿 step 行的
  // 累计秒（如 "108.2 s / ~139 s" 里的 108.2）当速度——那是到当前步的总耗时。
  if ((m = /([\d.]+)\s*s\s*\/\s*step/i.exec(raw))) out.speed = `${m[1]} 秒/步`;
  else {
    const avg = (typeof gwSimAvgStepSec === 'function') ? gwSimAvgStepSec() : 0;
    if (avg > 0) out.speed = `${avg.toFixed(1)} 秒/步`;
  }
  // 日志正则兜底（灰度/旧后端）：仅在后端尚未给出权威 out_name 时才用它。
  // 注意这里常抓到输入素材名（xxxx.png），故一旦有权威名必须被 stApplyHudInfo 覆盖。
  if ((m = /([A-Za-z0-9_\-]+\.(?:png|jpe?g|webp|mp4|wav))\b/i.exec(raw))) out.file = m[1];
  return out;
}

/* HUD carries block/step counters. The single rainbow bar serves every stage:
   estimated progress fills it, unknown progress leaves a scrolling rainbow loop. */
/* 任务信息卡行距自适应：三列网格里可见字段越多，行距越紧，避免撑出滚动条把用时挤到下一页。
   字段少（<=6，两行以内）保持宽松；超过 6 个（三行及以上）切 dense。 */
function stGwAutoTight() {
  const grid = document.getElementById('gwHudGrid');
  const bd = grid?.closest('.gw-info-bd');
  if (!grid || !bd) return;
  const visible = [...grid.children].filter(el => {
    if (el.style.display === 'none') return false;
    const row = el.closest('.st-ikv');
    return !row || row.style.display !== 'none';
  }).length;
  bd.classList.toggle('dense', visible > 6);
}

function stSetGwBar(pct) {
  const track = document.querySelector('#gwInfoRunning .st-ibar');
  const bar = document.getElementById('gwBar');
  if (!bar) return;
  if (pct == null) {
    track?.classList.add('indeterminate');
    bar.style.width = '';
  } else {
    track?.classList.remove('indeterminate');
    bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
  }
}

/* ===== 采样进度模拟器 =====
   tela 的 "step N/M" 在每个步「开始」时打印一次，N/M 直接当进度会在最后一步
   刚开始就跳到 100%（真实最后一步 + decode 还要跑几十秒）。
   实测数据：step 行自带累计秒与预计总秒（"108.2 s / ~139 s"），相邻 step 的
   累计秒差就是真实单步耗时。策略：
   1) 引擎实际进度优先：用 elapsed/eta 作为采样阶段的真实完成度参考；
   2) 步内平滑：已完成步=N-1（step N 刚起步），当前步按实测步均速用 rAF 平滑逼近，
      但永远停在"本步将完成"的位置之前，直到下一步行到达才真正推进；
   3) 逐级减速：接近 100% 时曲线变缓（80%/90%/95% 分段降速），避免视觉突跳；
   4) 采样封顶 94%（不宣布完成），decode 阶段推到 97%，任务真正结束才 100%；
   5) 多段：每段独立维护步序/步耗时，段切换时重置。
   速度口径：只统计从第 1 步起的步间耗时（stepStarts 相邻差），不含加载/编码时间。 */
const gwSim = {
  total: 0, step: 0,            // 当前段总步数 / 最新 step N（N 起步）
  stepAt: [],                   // 每步开始的 performance.now()，索引 = N-1
  elapsed: [],                  // 每步行的引擎累计秒，索引 = N-1
  eta: 0,                       // 引擎预计总秒
  segIdx: 0, segCount: 1,       // 当前段 / 总段数
  base: 0,                      // 已完成段累计的进度份额（0..94 之前）
  shown: 0,                     // 当前显示的百分比（单调不回退）
  phase: 'idle',                // idle|sampling|post|done  (post = 编码/解码/封装)
  raf: 0, lastTick: 0,
  postAt: 0, postFrom: 0, postEstSec: 0,  // B39: 后期阶段进度依据（进入时刻/起点/预估时长）
  finRaf: 0,                    // 完成时快速涨满动画的 rAF
};
function gwSimReset() {
  if (gwSim.raf) { cancelAnimationFrame(gwSim.raf); gwSim.raf = 0; }
  if (gwSim.finRaf) { cancelAnimationFrame(gwSim.finRaf); gwSim.finRaf = 0; }
  Object.assign(gwSim, { total: 0, step: 0, stepAt: [], elapsed: [], eta: 0,
    segIdx: 0, segCount: 1, base: 0, shown: 0, phase: 'idle', raf: 0, lastTick: 0,
    postAt: 0, postFrom: 0, postEstSec: 0, finRaf: 0 });
}
// 从已完成步的"步间耗时"算均速（秒/步），严格从第 1 步开始算，不含加载/编码。
// 需要至少 2 个 step 锚点：step1→step2 的差即第 1 步真实耗时。引擎最终给 X s/step 以引擎为准。
function gwSimAvgStepSec() {
  const e = gwSim.elapsed;
  if (e.length < 2) return 0;
  let sum = 0, n = 0;
  for (let i = 1; i < e.length; i++) { const d = e[i] - e[i - 1]; if (d > 0) { sum += d; n++; } }
  return n ? sum / n : 0;
}
// 采样阶段真实完成度（0..1）：优先引擎 elapsed/eta；否则用已完成步数比例。
function gwSimEngineRatio() {
  const avg = gwSimAvgStepSec(), e = gwSim.elapsed;
  const done = Math.max(0, gwSim.step - 1);       // step N 刚起步 → 已完成 N-1 步
  const byStep = gwSim.total > 0 ? done / gwSim.total : 0;
  if (!e.length || !gwSim.eta || gwSim.eta <= 0) return byStep;
  const elapsedNow = e[e.length - 1] + (gwSim.phase === 'sampling' && gwSim.lastTick
    ? (performance.now() - gwSim.lastTick) / 1000 * 0 : 0);
  const byEngine = elapsedNow / gwSim.eta;
  // 引擎 ETA 在早期波动大（195→139），取与步数比例的较大者，避免倒退。
  return Math.max(byStep, Math.min(1, byEngine));
}
// 步内当前已用秒 ÷ 预计单步秒 → 本步完成度（0..1，不含本步之前）。
function gwSimInStep(now) {
  if (!gwSim.total || gwSim.step < 1) return 0;
  const pred = gwSimAvgStepSec();
  const started = gwSim.stepAt[gwSim.step - 1] || now;
  if (!pred) return 0.45;                          // 首步尚无实测：给中性占位，避免跳变
  return Math.max(0, Math.min(1, (now - started) / 1000 / pred));
}
// 分段减速曲线：把线性进度 t 映射到更保守的显示值，越接近满分增长越慢。
function gwSimEase(t) {
  t = Math.max(0, Math.min(1, t));
  if (t <= 0.8) return t;                          // 0–80% 线性
  if (t <= 0.9) return 0.8 + (t - 0.8) * 0.6;      // 80–90% 速度 60%
  if (t <= 0.95) return 0.86 + (t - 0.9) * 0.5;    // 90–95% 速度 50%
  return 0.885 + (t - 0.95) * 0.3;                 // 95–100% 速度 30%
}
// B39: 编码/解码/封装阶段没有逐帧百分比（tela 的色块行只在首尾出现），改用「时间缓动」：
// 依据 = 进入 post 阶段时刻 + 预估时长（按采样实测步速推算，见 gwSimOnDecode），
// 让百分比缓慢逼近 96% 软上限（渐近、不宣布完成），完成时再由动画快速涨满 100%。
// 这样既不会瞬间跳 97% 卡死，也让进度增长有可解释的速度依据。
function gwSimPostPct(now) {
  const cap = 96;
  if (!gwSim.postEstSec || gwSim.postEstSec <= 0) return Math.max(gwSim.shown, cap - 1);
  const elapsed = Math.max(0, (now - gwSim.postAt) / 1000);
  const ratio = Math.max(0, Math.min(1, elapsed / gwSim.postEstSec));
  // 缓出曲线：前期快、后期慢，永远逼近但不到 cap。
  const eased = 1 - Math.pow(1 - ratio, 2.2);
  return Math.max(gwSim.shown, gwSim.postFrom + (cap - gwSim.postFrom) * eased);
}
function gwSimComputePct(now) {
  if (gwSim.phase === 'done') return 100;
  if (gwSim.phase === 'post') return gwSimPostPct(now);
  if (gwSim.phase !== 'sampling' || !gwSim.total) return null;
  const done = Math.max(0, gwSim.step - 1);
  const inStep = gwSimInStep(now);
  // 线性完成度 = (已完成步 + 本步平滑份额) / 总步数，本步只占一步份额且逼近不到 1。
  const linear = (done + Math.min(0.97, inStep)) / gwSim.total;
  const eased = gwSimEase(linear);
  return gwSim.base + eased * 94;                  // 采样封顶 94，不宣布完成
}
function gwSimTick() {
  gwSim.raf = 0;
  if (gwSim.phase === 'idle' || gwSim.phase === 'done') return;
  const now = performance.now();
  const pct = gwSimComputePct(now);
  if (pct != null && pct > gwSim.shown) {
    gwSim.shown = Math.min(pct, gwSim.phase === 'post' ? 96 : 94);
    stSetGwBar(gwSim.shown);
    const pe = document.getElementById('gwPct'); if (pe) pe.textContent = Math.round(gwSim.shown) + '%';
  }
  gwSim.lastTick = now;
  if (gwSim.phase === 'sampling' || gwSim.phase === 'post') gwSim.raf = requestAnimationFrame(gwSimTick);
}
function gwSimEnsureTick() { if (!gwSim.raf) gwSim.raf = requestAnimationFrame(gwSimTick); }
// 收到一条 step 里程碑：step N/M ... 累计s / ~预计s
function gwSimOnStep(n, total, elapsedSec, etaSec, now) {
  if (!(n >= 1 && total >= 1)) return;
  // 段切换：step 号回退（新段从 1 重新开始）且上一段已有进度 → 结算上一段
  if (n < gwSim.step && gwSim.base < 94) {
    gwSim.base += 94 / gwSim.segCount * (gwSim.step - 1) / Math.max(1, gwSim.total);
    gwSim.step = 0; gwSim.stepAt = []; gwSim.elapsed = []; gwSim.eta = 0;
  }
  gwSim.total = total;
  if (etaSec > 0) gwSim.eta = etaSec;
  if (n > gwSim.step) {
    gwSim.step = n;
    gwSim.stepAt[n - 1] = now;
    gwSim.elapsed[n - 1] = elapsedSec > 0 ? elapsedSec : (gwSim.elapsed[n - 2] || 0);
  }
  if (gwSim.phase === 'idle') gwSim.phase = 'sampling';
  gwSimEnsureTick();
}
// B39: 进入编码/解码/封装阶段。记录起点与预估时长作为进度增长依据。
// 预估时长依据：采样阶段引擎给出的预计总秒 eta（step 行的 ~Xs），后期 enc+dec 经验约占 8%~12%，
// 取 10% 并夹到 [8,120] 秒；无 eta 时用已累积采样秒的 12%。仅用于驱动缓动速度，不影响出片。
function gwSimOnDecode() {
  if (gwSim.phase === 'post' || gwSim.phase === 'done') return;
  gwSim.phase = 'post';
  gwSim.postAt = performance.now();
  gwSim.postFrom = gwSim.shown;
  const sampledSec = gwSim.eta > 0 ? gwSim.eta
    : (gwSim.elapsed.length ? gwSim.elapsed[gwSim.elapsed.length - 1] : 0);
  gwSim.postEstSec = sampledSec > 0 ? Math.max(8, Math.min(120, sampledSec * 0.10)) : 0;
  if (gwSim.postEstSec > 0) {
    const pe = document.getElementById('gwPct');
    // 依据提示写进阶段文案，让用户知道进度速度是估算的（不假装精确）。
    const ph = document.getElementById('gwPhase');
    if (ph && !ph.dataset.postHint) {
      ph.dataset.postHint = '1';
      ph.title = `编码阶段按已用时间估算进度：预计约 ${Math.round(gwSim.postEstSec)} 秒（依据采样阶段预计总时长 ${Math.round(sampledSec)} 秒的约 10%）；实际完成以任务结束为准。`;
    }
    if (pe) pe.title = ph?.title || '';
  }
  gwSimEnsureTick();
}
// B39: 任务真正完成时用短动画快速涨满 100%，不再瞬间跳到头。
function gwSimOnDone() {
  if (gwSim.finRaf) cancelAnimationFrame(gwSim.finRaf);
  if (gwSim.raf) { cancelAnimationFrame(gwSim.raf); gwSim.raf = 0; }
  const from = gwSim.shown;
  const start = performance.now();
  const DUR = 480;  // 不到半秒涨满，既"快速"又有可见过程
  gwSim.phase = 'done';
  const pe = document.getElementById('gwPct');
  const step = (now) => {
    const t = Math.max(0, Math.min(1, (now - start) / DUR));
    const eased = 1 - Math.pow(1 - t, 3);
    gwSim.shown = from + (100 - from) * eased;
    stSetGwBar(gwSim.shown);
    if (pe) pe.textContent = Math.round(gwSim.shown) + '%';
    if (t < 1) gwSim.finRaf = requestAnimationFrame(step);
    else { gwSim.shown = 100; stSetGwBar(100); if (pe) pe.textContent = '100%'; gwSim.finRaf = 0; }
  };
  gwSim.finRaf = requestAnimationFrame(step);
}
function stApplyHudProgress() {
  // 任务已确认完成后，SSE 还会推来收尾日志行（退出码/✅任务完成/完整日志/RESULT SUMMARY）。
  // 这些行绝不能回写进度——否则会把已写好的 100% 与「生成完毕」重新覆盖成 97%/等待生成，
  // 出现「日志已完成、进度条却还停在 97%」的假运行中。终态由 /api/task 完成分支一次性写入并保持。
  if (gwSim.phase === 'done') return;
  const plain = stHudPlainText();
  // Before the engine emits anything, leave the bar as an empty container.
  if (!gwHudText.trim() && !gwHudStatusText.trim() && !gwPlainLog.trim() && !gwProgressText.trim()) return;
  const info = stParseHudInfo();
  // tela HUD 在加载阶段逐块输出 `N/50 blocks`（50 个 DiT 权重块），自带行内进度条与预估秒数。
  // 先单独提取，让加载阶段由块计数驱动进度条与阶段名，不被 HUD 里的 encode 空行抢成「编码中」。
  let loadBlocks = null;
  for (const m of plain.matchAll(/(\d+)\s*\/\s*(\d+)\s*blocks?/gi)) {
    const done = Number(m[1]), total = Number(m[2]);
    if (total > 0 && done <= total && (!loadBlocks || done > loadBlocks.done)) loadBlocks = { done, total };
  }
  // tela 的 step N/M 经后端择优后落为 "[Tela] 采样 N/M 步 · 累计 X s · 预计 ~Y s"；
  // 兼容旧格式 "[Tela] step N/M … 108.2 s / ~139 s"。取最新一条 step 行喂给模拟器。
  let best = null, unit = '步';
  const stepLines = plain.split('\n').filter(l =>
    /\bstep\s+\d+\s*\/\s*\d+/i.test(l) || /采样(?:\s+完成)?\s+\d+\s*\/\s*\d+\s*步/.test(l));
  const lastStepLine = stepLines.length ? stepLines[stepLines.length - 1] : '';
  let sm = /\bstep\s+(\d+)\s*\/\s*(\d+)/i.exec(lastStepLine)
    || /采样(?:\s+完成)?\s+(\d+)\s*\/\s*(\d+)\s*步/.exec(lastStepLine);
  if (sm) {
    const done = Number(sm[1]);
    const total = Number(sm[2]);
    // 累计秒 / ~预计秒：兼容 "108.2 s / ~139 s"、"累计 X s · 预计 ~Y s" 与老格式 "47.5 s"。
    const et = /([\d.]+)\s*s\s*\/\s*~([\d.]+)\s*s/i.exec(lastStepLine)
      || /累计\s+([\d.]+)\s*s(?:\s*·\s*预计\s*~([\d.]+)\s*s)?/i.exec(lastStepLine);
    const elapsedSec = et ? Number(et[1]) : 0;
    const etaSec = et?.[2] ? Number(et[2]) : 0;
    if (total > 0) {
      best = { done, total };
      gwSimOnStep(done, total, elapsedSec, etaSec, performance.now());
    }
  }
  if (!best && loadBlocks) best = { ...loadBlocks, unit: '块' };
  // 进入解码/封装阶段后由模拟器接管推进，不再显示采样百分比。
  // B38：只认引擎真正打印的 [Tela] decode 阶段行，不能用 /\bdecode\b/ 扫累积日志——
  // 命令行里的 --decode off（两阶段 latent 兜底）/ --quant vae-video-dec 等都会命中，
  // 导致任务刚进编码阶段就被误判成 decode、主条瞬间跳 97%、三段小条跟着跑满。
  // 加载块计数尚在且模拟器未启动时，同样不让 decode 抢先推进。
  const decodeStart = !(gwSim.phase === 'idle' && loadBlocks)
    && /^\s*(?:\[\d\d:\d\d:\d\d\]\s*)?\[Tela\]\s+(?:decode\s+[█▓▒░·]|开始解码)/im.test(plain);
  if (decodeStart) gwSimOnDecode();
  // 当前阶段：按引擎真实阶段行推进（加载模型→编码→采样→解码→封装输出）。
  // 先取 HUD status 头，再取顺序解析结果，最后才退回旧的关键词猜测；取最后出现的阶段。
  let stageName = stDetectStage(plain) || info.stage;
  // blocks 计数（如 50/50）只属于加载模型阶段，且此时还没有 step 行；强制归位，
  // 免得它被日志里残留的 step 关键词误判成采样而写出"采样完成"。
  if (best && best.unit === '块') stageName = '加载模型';
  if (!stageName) {
    // B38：阶段行必须带 [Tela] 前缀，避免命令行里的 --decode off / vae-video-dec 误判阶段。
    if (/^\s*(?:\[\d\d:\d\d:\d\d\]\s*)?\[Tela\]\s+(?:decode|开始解码)/mi.test(plain)) stageName = '解码';
    else if (/^\s*(?:\[\d\d:\d\d:\d\d\]\s*)?\[Tela\]\s+(?:encode|开始文本编码|开始编码)/mi.test(plain)) stageName = '文本编码';
    else if (/\bsampl/i.test(plain)) stageName = '采样';
    else if (/\bload/i.test(plain)) stageName = '加载模型';
  }
  const stage = document.getElementById('gwStage');
  if (stage && stageName) {
    stage.textContent = (best && best.unit === '块')
      ? `${stageName} ${best.done}/${best.total} 块` : stageName;
  }
  const phase = document.getElementById('gwPhase');
  if (phase && stageName) phase.textContent = stageName + '中';

  // HUD fields are optional in tela 0.5.19 (many arrive as plain stdout instead of
  // color-block status). Only overwrite a field when the HUD actually carries a
  // value, so the authoritative values injected from /api/preview-cmd stay visible.
  const set = (id, val, hideWhenEmpty) => {
    const el = document.getElementById(id);
    if (!el) return;
    const text = val == null ? '' : String(val).trim();
    const row = el.closest('.st-ikv');
    if (text) { el.textContent = val; el.style.display = ''; if (row) row.style.display = ''; }
    else if (hideWhenEmpty) { el.textContent = ''; if (row) row.style.display = 'none'; }
  };
  // 设备与精度不在任务信息卡显示，完整模型和完整设备信息记在运行日志头。
  // 分辨率不取日志里的「X MP」：最终宽×高由 preview(eff.size) 与后端 run_meta(out_size) 权威给出，
  // 这里若再写回 MP 会把已显示的最终分辨率覆盖掉。
  // 分段字段由 run_meta（真实编排段数）权威填充，HUD 的 "N/M res" 不再覆盖它。
  // run_meta 未到时，preview 已预测多段也要守住（否则 HUD 的 "1/1 res" 会把预演段数刷掉）。
  const _rm = window.__jvGwRunMeta || {};
  const _hasMetaSeg = Object.prototype.hasOwnProperty.call(_rm, 'segments');
  const _pe = window.__jvGwEffective || {};
  const _multi = (_hasMetaSeg && Number(_rm.segments) >= 2)
    || (!_hasMetaSeg && _pe.use_window && Number(_pe.actual_windows) >= 2);
  if (!_multi) set('gwRes', info.res);
  // 文件名独占一行，按任务类型加 emoji，不再写 ↓ 下箭头。
  // 优先显示后端 run_meta.out_name（真正的成品文件名）；日志正则抓到的 info.file
  // 常是输入素材（xxxx.png），只作为无权威名时的兜底。
  const fileIcon = gwTaskKindIsImage() ? '🖼️ ' : '🎬 ';
  const authoritativeFile = window.__jvGwOutName || '';
  set('gwFile', authoritativeFile ? fileIcon + authoritativeFile : (info.file ? fileIcon + info.file : ''));
  // 速度只显示真实秒/步；无数据就收起该行，绝不拿进度 N/M 冒充速度。
  set('gwSpeed', info.speed, true);
  // 采样步数 = 每段步数，恒为权威值，不被 HUD 分母覆盖。
  // 分段模式下 tela 的 step N/M 分母 M 是「每段步数×段数」的全片采样次数（如 4 步×3 段=12），
  // 不是「采样步数」；拿它覆盖会把 4 步错写成 12 步。全片次数改由分段字段单独表述。
  // 仅单段直出时用 HUD 分母纠正 preview 推断（如 auto 推 4、引擎实跑 6）。
  const stepMM = /(\d+)\s*\/\s*(\d+)/.exec(info.step || '');
  if (stepMM && Number(stepMM[2]) > 0 && !_multi) {
    const stepsEl = document.getElementById('gwSteps');
    if (stepsEl) stepsEl.textContent = `${stepMM[2]} 步`;
  }
  stGwAutoTight();

  // 进度条由模拟器驱动（平滑、逐级减速、采样封顶 94%），不再用 step N/M 直接跳。
  // 模拟器尚未拿到 step 时保持滚动彩虹；块计数阶段沿用旧的 N/M 直接显示。
  if (gwSim.phase === 'sampling' || gwSim.phase === 'post') {
    gwSimEnsureTick();
    stSetGwBar(gwSim.shown);
    const pctEl = document.getElementById('gwPct'); if (pctEl) pctEl.textContent = Math.round(gwSim.shown) + '%';
    // 视频片段/分段条用平滑后的百分比反推比例，运行中一律非终态：
    // step 跑满只代表采样完成，真正的"生成完毕"要等后端确认任务结束后才写。
    // 解码阶段日志可能已无 step 行（best=null），用模拟器记录的 total 兜底，
    // 否则 best.total 抛 TypeError 会中断本次进度同步、留下卡住的中间态。
    const segTotal = best?.total || gwSim.total || 1;
    // B39: 进入 post（编码/解码/封装）后强制用"解码"阶段名驱动分段条，使其冻结显示等待，
    // 不再随主条百分比一起跑满；采样阶段仍用引擎解析出的真实 stageName。
    const barStage = gwSim.phase === 'post' ? '解码' : stageName;
    stUpdateGwShotProgress(gwSim.shown / 100 * segTotal, segTotal, false, barStage);
    return;
  }
  if (!best) {
    // No estimate yet: leave a full scrolling rainbow; percentage stays at 0%.
    stSetGwBar(null);
    const pctEl = document.getElementById('gwPct'); if (pctEl) pctEl.textContent = '0%';
    return;
  }
  // 块计数（加载模型）阶段：N/M 直接显示即可，与采样平滑逻辑无关。
  const pct = Math.round(best.done / best.total * 100);
  stSetGwBar(pct);
  const pctEl = document.getElementById('gwPct'); if (pctEl) pctEl.textContent = pct + '%';
  stUpdateGwShotProgress(best.done, best.total, false, stageName);
}

/* 人物替换与动作迁移共用 Viggle Remake 底座，任务标识必须按玩法页区分，
   不能因为 swap_engine='viggle_swap' 就把动作迁移显示成「人物替换」，
   也不能因为几何来源按参考图对齐就把人物替换显示成「动作迁移」。
   以提交时的任务快照 pane 为准，避免残留的 run_meta 串到新任务。 */
