async function applyEnvFromCard(mode) {
  const card = document.querySelector(`#envWizardBody .env-opt[data-env-mode="${mode}"]`);
  if (!card) return;
  const typed = ((card.querySelector('input[type="text"]')?.value) || '').trim();
  const path = typed || card.dataset.envPath || '';
  const btn = card.querySelector('.env-opt-apply');
  if (btn) { btn.disabled = true; btn.textContent = EV('正在应用...', 'Applying...'); }
  try {
    const res = await apiJson('/api/env/apply', {
      method: 'POST',
      body: JSON.stringify({ mode, path })
    });
    if (btn) btn.textContent = EV('应用为运行环境', 'Apply as runtime');
    toast(EV('运行环境已应用，识别到模型：', 'Runtime applied, models detected: ') + (res.scan?.available_dit?.length || 0));
    // 持久化已应用环境（供卡片配色长期保持）
    try { localStorage.setItem(ENV_APPLIED_KEY, JSON.stringify({ mode, path, user_mode: res?.config?.user_mode || mode })); } catch {}
    if (envInfo) { envInfo.user_mode = res?.config?.user_mode || mode; }
    await loadStatus();
    renderEnvWizard();
    envApplyAppliedStyle();
    envGuideAfterApply(mode);
  } catch (err) {
    toast(err.message);
    if (btn) { btn.disabled = false; btn.textContent = EV('应用为运行环境', 'Apply as runtime'); }
  }
}

/* 应用环境后：日志写显眼引导 + 自动滚到引擎卡片 + 展开下载面板 + 闪烁 5 次
   引导文本按环境配色、上下加分隔线、去掉方括号开头，切换环境时不会混在一起 */
function envGuideAfterApply(mode) {
  const labelZh = { comfyui: '现成的 ComfyUI', python: '系统 Python', builtin: '项目内置独立环境' }[mode] || mode;
  const labelEn = { comfyui: 'Existing ComfyUI', python: 'System Python', builtin: 'Built-in standalone environment' }[mode] || mode;
  const cls = `env-log-guide env-guide-${mode}`;
  const bar = '════════════════════════════════════════';
  envLogLine({ raw: true, msg: `\n${bar}`, msg_en: `\n${bar}`, cls });
  envLogLine({ raw: true, msg: `运行环境已应用：${labelZh}`, msg_en: `Runtime applied: ${labelEn}`, cls });
  envLogLine({ raw: true, msg: '1. 已选定环境目录，但使用前必须先安装 Tela 引擎，否则无法正常使用。', msg_en: '1. Environment directory selected. You must install the Tela engine before use.', cls });
  envLogLine({ raw: true, msg: '2. 一键下载：选择引擎版本并点击下载，会自动解压到项目引擎目录。', msg_en: '2. One-click download: pick an engine version and download; it extracts into the project engine folder automatically.', cls });
  envLogLine({ raw: true, msg: '3. 手动下载：复制文件链接可以自行下载引擎文件，建议解压到项目引擎目录（.\\engines）。', msg_en: '3. Manual download: copy the link and download the engine yourself, then extract into the project engine folder (.\\engines).', cls });
  envLogLine({ raw: true, msg: '4. 引擎是 C++ 程序，目录必须纯英文、无中文/空格，中文目录可能启动失败或读不到模型。', msg_en: '4. The engine is a C++ program: its path must be ASCII-only (no Chinese or spaces); Chinese paths may fail to launch or load models.', cls });
  envLogLine({ raw: true, msg: '5. 如果是手动安装引擎，解压后点「浏览 tela.exe」选择引擎主程序（支持嵌套文件夹，但仍需避开中文目录），或点引擎卡片右上角「刷新版本」自动识别。', msg_en: '5. For a manual install, click Browse tela.exe to pick the engine executable (nested folders OK, still avoid Chinese paths), or click Refresh version on the engine card to auto-detect.', cls });
  envLogLine({ raw: true, msg: `${bar}\n`, msg_en: `${bar}\n`, cls });
  // 展开下载面板并滚动到引擎卡片
  const dl = document.getElementById('envEngineDownloads');
  if (dl) dl.classList.remove('hidden');
  const scroll = document.getElementById('envScroll');
  const card = document.getElementById('envEngineCard');
  if (scroll && card) scroll.scrollTo({ top: Math.max(0, card.offsetTop - scroll.offsetTop - 8), behavior: 'smooth' });
  // 闪烁 5 次
  if (card) {
    card.classList.remove('env-engine-flash');
    void card.offsetWidth;
    card.classList.add('env-engine-flash');
    setTimeout(() => card.classList.remove('env-engine-flash'), 2700);
  }
}

/* 按持久化的已应用环境给卡片上色：选中卡浅色多色渐变，其余浅灰灰字 */
function envApplyAppliedStyle() {
  const wrap = document.getElementById('envWrap');
  const applied = JSON.parse(localStorage.getItem(ENV_APPLIED_KEY) || 'null');
  const mode = (applied?.user_mode || applied?.mode || (envInfo?.user_mode || '')).toLowerCase();
  const cards = document.querySelectorAll('#envWizardBody .env-opt');
  if (!wrap) return;
  wrap.classList.toggle('has-applied', !!mode);
  cards.forEach(c => {
    const hit = c.dataset.envMode === mode;
    c.classList.toggle('applied', hit);
    c.classList.toggle('faded', !!mode && !hit);
    if (hit) c.classList.add('selected');
  });
}

function envBadge(ok) {
  return ok ? `<span class="env-status-ok">${EV('✓ 可用', '✓ Available')}</span>`
            : `<span class="env-status-no">${EV('○ 未检测到', '○ Not detected')}</span>`;
}

/* 环境信息三卡片（只读展示，不再是运行环境选择器）：
   A=本程序版本  B=当前 Python 版本/来源路径  C=识别到的 ComfyUI + 一键并入附加模型目录。
   运行环境选择机制（user_mode / 应用为运行环境）已彻底移除。 */
function renderEnvWizard() {
  const body = document.getElementById('envWizardBody');
  if (!envInfo) return;
  const comfy = envInfo.comfyui?.[0];
  const ap = envInfo.active_python || {};
  const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const appVerRaw = (appStatus?.version || (window.JVMeta?.getVersion() ?? '') || '0.2.0');
  const appVer = String(appVerRaw).startsWith('v') ? appVerRaw : 'v' + appVerRaw;
  const pyVer = ap.version || '—';
  const pyPath = ap.display_path || ap.path || '';
  const pySrc = ap.portable
    ? EV('绿色版 Python（随本程序附带）', 'Portable Python (bundled)')
    : EV('系统 Python', 'System Python');
  const pyPathLabel = ap.portable
    ? EV('本程序路径', 'Program path')
    : EV('安装位置', 'Install location');

  // ComfyUI 只看「模型目录」，不再展示安装路径/可用状态，也不再当运行环境。
  const modelsDir = comfy?.models_dir || '';
  const modelsAdded = modelsDir && (appStatus?.config?.model_dirs || []).some(d => String(d).toLowerCase() === String(modelsDir).toLowerCase());
  const addBtn = modelsDir
    ? (modelsAdded
      ? `<button class="btn btn-sm" disabled>✓ ${EV('已添加', 'Added')}</button>`
      : `<button class="btn btn-sm btn-blue" onclick="envAddComfyModels()" ${envInfo.__adding ? 'disabled' : ''}>➕ ${EV('一键添加模型目录到附加目录', 'Add model folder to extra dirs')}</button>`)
    : '';
  const comfyLine = modelsDir
    ? `${EV('识别到 ComfyUI 模型目录', 'ComfyUI model folder detected')}：<code>${esc(modelsDir)}</code> ${addBtn}`
    : `${EV('未识别到 ComfyUI 模型目录', 'No ComfyUI model folder detected')} <span class="sub">${EV('（不影响使用本程序自带模型目录）', '(built-in model folder still works)')}</span>`;
  const pyLine1 = `${EV('版本', 'Version')} <b>${esc(pyVer)}</b> · ${esc(pySrc)}`;
  const pyLine2 = `${esc(pyPathLabel)}：<code>${esc(pyPath) || '—'}</code>`;

  body.innerHTML = `
    <div class="env-info-card">
      <div class="eic-block">
        <div class="eic-title"><span class="eic-ico">🟣</span>${EV('吉客视界前端版本', 'JeekVision frontend version')}</div>
        <div class="eic-body">JeekVision-H3-Tela <b class="eic-em">${esc(appVer)}</b></div>
      </div>
      <div class="eic-block">
        <div class="eic-title"><span class="eic-ico">🐍</span>${EV('Python 环境', 'Python environment')}</div>
        <div class="eic-body"><span class="eic-sub">${pyLine1}</span><span class="eic-sub">${pyLine2}</span></div>
      </div>
      <div class="eic-block">
        <div class="eic-title"><span class="eic-ico">🗂</span>${EV('ComfyUI 模型目录', 'ComfyUI model folder')}</div>
        <div class="eic-body">${comfyLine}</div>
      </div>
    </div>`;
  const cnt = document.getElementById('envDetectedCount');
  if (cnt) cnt.textContent = EV('环境信息已识别', 'Environment info detected');
}

/* 一键把识别到的 ComfyUI 模型目录并入附加模型目录（create:false 不改动其目录结构）。 */
async function envAddComfyModels() {
  const dir = envInfo?.comfyui?.[0]?.models_dir;
  if (!dir) return toast(EV('未找到 ComfyUI 模型目录', 'ComfyUI models folder not found'));
  try {
    envInfo.__adding = true;
    await apiJson('/api/model-dirs', { method: 'POST', body: JSON.stringify({ path: dir, create: false }) });
    await loadStatus();
    toast(EV('已添加到附加模型目录', 'Added to extra model dirs'));
  } catch (e) { toast(e.message); }
  finally { envInfo.__adding = false; renderEnvWizard(); }
}

async function loadEnvWizard() {
  const body = document.getElementById('envWizardBody');
  body.innerHTML = `<div class="sub">${EV('正在检测本机环境...', 'Detecting local environment...')}</div>`;
  try {
    envInfo = await apiJson('/api/env/detect');
    // 首次识别结果写缓存，之后进入环境管理直接复用，不再重复扫描
    try { localStorage.setItem(ENV_SCAN_CACHE_KEY, JSON.stringify(envInfo)); } catch {}
    renderEnvWizard();
    envSetRefreshLabel();
    const cnt = document.getElementById('envDetectedCount');
    if (cnt) cnt.textContent = EV('环境信息已识别', 'Environment info detected');
    envRefreshEngineCard();
    envRefreshHwInfo();
  } catch (err) {
    body.innerHTML = '<div class="sub" style="color:var(--red);">' + escHtml(err.message) + '</div>';
  }
}

/* ---------- environment check + one-click repair ---------- */
let envCheckItems = [];
let envRepairCursor = 0;
let envRepairTimer = null;
let envCheckFromEngine = false;   // 面板由「引擎识别成功」自动弹出，还是用户手动点检测
let envRepairAfterCheck = false;  // 补齐完成后是否回到面板显示「环境完整」并弹恭喜窗
let envRepairRunning = false;     // 补齐/下载依赖进行中：此时点检测不得误判「环境已准备好」

function envLogLine(line) {
  const box = document.getElementById('envLog');
  if (!box) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const span = document.createElement('span');
  if (line.cls) span.className = line.cls;
  // 后端日志带 msg_en（中英一比一）。中英原文都存进 data 属性，切语言时整体重绘。
  const zh = String(line.msg ?? '');
  const en = String(line.msg_en ?? zh);
  span.setAttribute('data-zh', zh);
  span.setAttribute('data-en', en);
  span.setAttribute('data-raw', line.raw ? '1' : '0');
  span.setAttribute('data-time', String(line.t ?? ''));
  span.textContent = _jpLogText(zh, en, line.raw, line.t) + '\n';
  box.appendChild(span);
  if (near) box.scrollTop = box.scrollHeight;
}

/* 顶部「环境检测」按钮：弹出浮动面板显示检测结果（不再写日志） */
function envOpenCheckModal() {
  envCheckFromEngine = false;
  document.getElementById('envCheckModal')?.classList.add('open');
  envRunCheck();
}
function closeEnvCheckModal() {
  document.getElementById('envCheckModal')?.classList.remove('open');
}
/* 引擎识别成功后：自动弹出同一个检测面板，跑一次检测 */
function envCheckAfterEngine() {
  envCheckFromEngine = true;
  document.getElementById('envCheckModal')?.classList.add('open');
  envRunCheck();
}

async function envRunCheck() {
  const status = document.getElementById('envCheckStatus');
  const list = document.getElementById('envCheckList');
  const actions = document.getElementById('envCheckActions');
  if (status) { status.className = 'env-check-status'; status.textContent = EV('正在检测本机依赖…', 'Checking local dependencies...'); }
  if (list) list.innerHTML = '';
  if (actions) actions.innerHTML = '';
  try {
    const res = await apiJson('/api/env/check');
    envRepairRunning = !!res.repair_running;
    envCheckItems = res.items || [];
    if (list) {
      const en = window.I18n?.language === 'en';
      list.innerHTML = envCheckItems.map(x =>
        `<div class="env-check-row"><span class="ecr-ico">${x.ok ? '✅' : '❎'}</span>` +
        `<span><span class="ecr-name">${escHtml(en && x.name_en ? x.name_en : x.name)}</span>：<span class="ecr-detail">${escHtml(en && x.detail_en ? x.detail_en : x.detail)}${x.optional ? I18n.t('envCheck.optional') : ''}${x.fixable && !x.ok ? EV('（可自动补齐）', ' (auto-fixable)') : ''}</span></span></div>`
      ).join('');
    }
    // 可补齐的缺失项才需要补齐；optional 项（WebView2）不阻塞首次启动流程
    const fixableMissing = envCheckItems.filter(x => x.fixable && !x.ok);
    envRenderCheckResult(fixableMissing.filter(x => !x.optional).length,
                         fixableMissing.filter(x => x.optional).length);
  } catch (e) {
    if (status) { status.className = 'env-check-status missing'; status.textContent = EV('检测失败：', 'Check failed: ') + e.message; }
  }
  await envRefreshEngineCard();
}

/* 按必备/可选缺失数量渲染面板状态文案与按钮；可选缺失不阻塞进主界面 */
function envRenderCheckResult(missingCount, optionalMissing = 0) {
  const status = document.getElementById('envCheckStatus');
  const actions = document.getElementById('envCheckActions');
  // 补齐任务还在跑（下载依赖未完成）：即使此刻检测显示齐全，也不能弹「环境已准备好」。
  if (envRepairRunning) {
    if (status) {
      status.className = 'env-check-status';
      status.textContent = EV('⏳ 依赖正在安装/下载中，检测可能尚未反映最新状态。请等待补齐完成后再检测。',
                              '⏳ Dependencies are being installed/downloaded; this check may not reflect the final state. Wait for repair to finish, then check again.');
    }
    if (actions) actions.innerHTML =
      `<button class="btn btn-sm" onclick="closeEnvCheckModal()">${EV('稍后再说', 'Later')}</button>`;
    return;
  }
  if (missingCount > 0 || optionalMissing > 0) {
    if (status) {
      status.className = missingCount > 0 ? 'env-check-status missing' : 'env-check-status complete';
      status.textContent = missingCount > 0
        ? (optionalMissing > 0
            ? I18n.t('envCheck.statusBoth', { r: missingCount, o: optionalMissing })
            : I18n.t('envCheck.statusRequired', { n: missingCount }))
        : I18n.t('envCheck.statusOptional', { n: optionalMissing });
    }
    if (actions) actions.innerHTML = envCheckRepairButtons(missingCount, optionalMissing);
    if (missingCount === 0) {
      envMarkReady();
      if (envCheckFromEngine) setTimeout(() => envEnterFromCheck(), 350);
    }
  } else {
    if (status) {
      status.className = 'env-check-status complete';
      status.textContent = EV('✅ 环境检测完成：环境完整，所有依赖已就绪，可以直接开始使用。', '✅ Environment check complete: everything is ready. You can start using it now.');
    }
    if (actions) actions.innerHTML =
      `<button class="btn btn-primary btn-sm" onclick="closeEnvCheckModal()">✅ ${EV('我知道了', 'Got it')}</button>`;
    // 环境检测全绿：立即同步前端就绪态并显示环境管理右上角关闭按钮（避免首次启动后再进环境管理卡死）。
    envMarkReady();
    // 引擎识别触发的场景：环境已完整 → 直接弹恭喜窗进主界面
    if (envCheckFromEngine) setTimeout(() => envEnterFromCheck(), 350);
  }
}

/* 引擎识别触发时自动弹恭喜窗（确认后关掉环境管理回主 UI） */
function envEnterFromCheck() {
  envShowSuccessModal({ version: (envInfo?.engine_version || '') });
}

/* 面板里点补齐按钮：关闭面板 → 后台补齐 → 日志刷进度 → 成功后回面板显示完整并弹恭喜窗 */
async function envRepairFromCheck(includeOptional = false) {
  envRepairAfterCheck = true;
  closeEnvCheckModal();
  await envRunRepair(includeOptional);
}

function envShowEngineDownloads() {
  const box = document.getElementById('envEngineDownloads');
  if (box) box.classList.toggle('hidden');
}

async function envRefreshHwInfo() {
  const box = document.getElementById('envHwBox');
  if (!box) return;
  try {
    const s = await apiJson('/api/status');
    const e = s.env || {};
    const g = (e.gpus || [])[0] || {};
    const nv = navigator.userAgent.includes('Windows') ? 'Windows' : (navigator.platform || EV('未知系统', 'Unknown OS'));
    const cpuName = e.cpu_name || '';
    const cpuCores = e.cpu_cores || 0;
    const gpu = g.name || g.gpu_name || EV('未检测到 NVIDIA GPU', 'No NVIDIA GPU detected');
    const cc = g.gpu_cc || g.compute_capability || g.cc || '';
    const vram = g.vram_total_gb || g.memory_total_gb || 0;
    const ram = e.ram_total_gb || 0;
    const driver = g.driver_version || e.driver || '';
    // tela 引擎自带 CUDA 运行库，系统无需另装 CUDA。这里只表达「显卡支持哪个 tela 引擎 CUDA 版本」。
    const ccNum = parseInt(String(cc), 10) || 0;
    const cudaSupport = ccNum === 75
      ? EV('20 系显卡引擎（sm75）', 'RTX 20-series engine (sm75)')
      : ccNum >= 80
        ? EV('CUDA 13.4 / 12.8', 'CUDA 13.4 / 12.8')
        : EV('按驱动选择引擎版本', 'Pick engine build by driver');
    const cpuLine = `<div>🖥 ${EV('CPU', 'CPU')}：<b>${escHtml(cpuName || EV('未检测到', 'Not detected'))}</b>${cpuCores ? ` · ${cpuCores}${EV('核', ' cores')}` : ''}　💾 ${EV('内存', 'RAM')}：<b>${Number(ram).toFixed(1)} GB</b></div>`;
    const gpuLine = `<div>🎮 ${EV('显卡', 'GPU')}：<b>${escHtml(gpu)}</b>${cc ? ` <span class="sub">sm_${escHtml(String(cc))}</span>` : ''} · ${EV('显存', 'VRAM')} <b>${Number(vram).toFixed(1)} GB</b>${driver ? ` · ${EV('驱动', 'Driver')} <b>${escHtml(String(driver))}</b>` : ''} · <span class="sub" data-tip="${EV('引擎内置 CUDA 运行库，系统无需单独安装 CUDA；此处仅表示显卡驱动可运行的引擎 CUDA 版本。', 'The engine bundles its CUDA runtime; no system-wide CUDA install is needed. This only shows which engine CUDA builds the GPU driver can run.')}">${EV('支持 tela', 'tela build')} <b>${cudaSupport}</b></span></div>`;
    box.innerHTML =
      `<div>${EV('操作系统', 'OS')}：<b>${escHtml(nv)}</b>　${EV('浏览器', 'Browser')}：<b>${escHtml(navigator.userAgent.match(/(Edge|Chrome|Firefox)\/[\d.]+/)?.[0] || EV('未知', 'Unknown'))}</b></div>` +
      cpuLine + gpuLine;
  } catch (err) {
    box.textContent = EV('读取失败：', 'Read failed: ') + err.message;
  }
}

async function envRefreshEngineCard() {
  try {
    const info = await apiJson('/api/env/engine/info');
    const input = document.getElementById('envTelaExeInput');
    if (input && !input.value.trim()) input.value = info.exe || '';
    const badge = document.getElementById('envTelaBadge');
    if (badge) {
      badge.textContent = info.missing ? EV('未安装', 'Not installed') : (info.version ? 'v' + info.version : EV('已就绪', 'Ready'));
      badge.className = 'badge' + (info.missing ? ' b-red' : ' b-green');
    }
    // 下载面板锁定的适配版本（来自后端 BEST_TELA_VERSION，单一来源）。
    if (info.pinned_version) {
      ['envPinVer134', 'envPinVer128', 'envPinVerNote'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = 'v' + info.pinned_version;
      });
    }
    const box = document.getElementById('envTelaBox');
    if (box) {
      const v = info.version ? 'v' + info.version : EV('未知版本', 'Unknown version');
      const disk = info.missing
        ? `<span style="color:var(--red);font-weight:700;">✗ ${EV('找不到 tela.exe', 'tela.exe not found')}</span>`
        : `<span style="color:var(--green);font-weight:700;">✓ ${escHtml(info.exe)}</span>`;
      const sm75Now = !!(info.engine_profile && info.engine_profile.sm75);
      const cudaTip = sm75Now
        ? EV('当前为 20 系显卡引擎（sm75，基于官方 tela v0.6.3 / CUDA 13.4 编译），适用于 RTX 20 系显卡；官方预编译包未编入 sm_75 内核，需驱动 R580+。', 'Currently the RTX 20-series engine (sm75, built from official tela v0.6.3 / CUDA 13.4) for RTX 20-series GPUs; official prebuilt packages omit the sm_75 kernel, driver R580+ required.')
        : info.cuda_variant === 'cu128'
          ? EV('当前为 CUDA 12.8 构建，驱动 R570+ 可用，适用于 RTX 30/40/50 系（不含 20 系：官方包未编 sm_75 内核）。', 'CUDA 12.8 build, driver R570+, for RTX 30/40/50-series (not 20-series: official builds omit sm_75).')
          : info.cuda_variant === 'cu134'
            ? EV('当前为 CUDA 13.4 构建，需驱动 R580+，适用于 RTX 30/40/50 系（不含 20 系：官方包未编 sm_75 内核）。', 'CUDA 13.4 build, requires driver R580+, for RTX 30/40/50-series (not 20-series: official builds omit sm_75).')
            : EV('引擎版本信息未知。20 系显卡需用 20 系显卡引擎（sm75，官方包未编 sm_75 内核）；30~50 系按驱动选 CUDA 13.4（R580+）或 CUDA 12.8（R570+）。', 'Engine version unknown. RTX 20-series needs the sm75 engine (official builds omit the sm_75 kernel); 30-50-series pick CUDA 13.4 (R580+) or CUDA 12.8 (R570+) by driver.');
      const gpuTip = cudaTip;
      box.innerHTML = `<div>${EV('引擎版本', 'Engine version')}：<b>${v}</b>${info.custom ? ` <span class="sub">${EV('（手动指定）', '(manually set)')}</span>` : ''}</div>` +
        `<div>${EV('路径', 'Path')}：${disk}</div><div class="sub" style="line-height:1.6;">${gpuTip}</div>`;
    }
    const warn = document.getElementById('envPathWarn');
    if (warn) {
      const bad = info.unsafe_path || info.project_unsafe_path;
      warn.classList.toggle('hidden', !bad);
      if (bad) warn.innerHTML = EV('⚠️ 检测到程序或引擎路径含中文 / 空格 / 特殊符号 / 中文标点。', '⚠️ Program or engine path contains Chinese characters / spaces / special symbols.') +
        '<br>' + EV('tela 在这些目录下可能出现启动失败或模型读取异常，请把程序与引擎移动到<b>纯英文、无空格</b>的目录（例如 <code>E:\\JeekVision-H3-Tela\\</code>）。', 'tela may fail to start or load models in such paths. Move the app and engine to an <b>ASCII-only, space-free</b> folder (e.g. <code>E:\\JeekVision-H3-Tela\\</code>).');
    }
    const cand = document.getElementById('envTelaCandidates');
    if (cand) {
      const list = info.candidates || [];
      cand.innerHTML = list.length
        ? EV('项目内检测到引擎：', 'Engines detected in project: ') + list.map(c => `<button class="btn btn-sm" onclick="envPickTelaPath(${JSON.stringify(c.path).replace(/"/g, '&quot;')})">${escHtml(c.version || '?')} · ${escHtml(c.path)}</button>`).join(' ')
        : EV('项目内未检测到其他引擎，可通过「浏览 tela.exe」手动指定（支持嵌套目录，路径请勿含中文）。', 'No other engines detected in the project. Use Browse tela.exe to specify one manually (nested folders OK, avoid Chinese paths).');
    }
  } catch (e) { toast(e.message); }
}

async function envPickTelaPath(p) {
  const input = document.getElementById('envTelaExeInput');
  if (input) input.value = p;
  await envApplyTelaPath();
}

async function envApplyTelaPath() {
  const input = document.getElementById('envTelaExeInput');
  const p = (input?.value || '').trim();
  try {
    await apiJson('/api/env/engine/path', { method: 'POST', body: JSON.stringify({ exe_path: p }) });
    toast(EV('引擎路径已锁定', 'Engine path locked'));
    await envRefreshEngineCard();
    await loadStatus();
    // 识别成功 → 弹环境检测面板：有缺失提示补齐，齐全则进主界面
    try {
      const info = await apiJson('/api/env/engine/info');
      if (info && !info.missing && info.version) envCheckAfterEngine();
    } catch {}
  } catch (e) { toast(e.message); }
}

async function envResetTelaPath() {
  try {
    await apiJson('/api/env/engine/path', { method: 'POST', body: JSON.stringify({ exe_path: '' }) });
    const input = document.getElementById('envTelaExeInput');
    if (input) input.value = '';
    toast(EV('已恢复项目内默认引擎', 'Restored default in-project engine'));
    await envRefreshEngineCard();
    await loadStatus();
  } catch (e) { toast(e.message); }
}

/* 手动装好引擎后刷新版本：后端重新扫描项目内 tela.exe 并清 doctor 缓存，免浏览选择。
   不做额外引导；实际使用仍建议点「浏览 tela.exe」以兼容嵌套目录（路径勿含中文）。 */
async function envRescanEngine() {
  try {
    const info = await apiJson('/api/env/engine/rescan', { method: 'POST' });
    const input = document.getElementById('envTelaExeInput');
    if (input && !input.value.trim() && info.exe) input.value = info.exe;
    await envRefreshEngineCard();
    toast(info.missing ? EV('仍未识别到引擎，请确认已解压 tela.exe（可点浏览选择）', 'Engine still not detected. Make sure tela.exe is extracted (or click Browse).') : EV(`已识别引擎 v${info.version || '?'}（路径请避开中文目录）`, `Engine v${info.version || '?'} detected (avoid Chinese paths)`));
    if (!info.missing && info.version) envCheckAfterEngine();
  } catch (e) { toast(e.message); }
}

/* 打开引擎手动安装目录（engines/），目录内附《引擎安装说明.txt》。 */
async function envOpenInstallDir(variant) {
  try {
    const r = await apiJson('/api/env/open-install-dir', { method: 'POST', body: JSON.stringify({ variant: variant || 'cu134' }) });
    toast(EV('已打开引擎安装目录：', 'Opened engine install folder: ') + (r.install_dir || ''));
  } catch (e) { toast(e.message); }
}

let envEngCursor = 0;
let envEngTimer = null;

// CUDA 版本切换标签：切换下方对应面板（复用项目 .seg 标签风格）。
function envSwitchCudaTab(variant) {
  document.querySelectorAll('#envEngineCudaSeg .seg-item').forEach(b => b.classList.toggle('active', b.dataset.cuda === variant));
  document.querySelectorAll('.env-cuda-pane').forEach(p => p.classList.toggle('hidden', p.dataset.cudaPane !== variant));
}

// 复制引擎下载地址到剪贴板，成功有 toast 提示。
async function envCopyEngineLink(variant, source) {
  try {
    const r = await apiJson(`/api/env/engine/download-url?variant=${encodeURIComponent(variant)}&source=${encodeURIComponent(source)}`);
    const url = r.url || '';
    if (!url) throw new Error(EV('未获取到下载地址', 'No download URL available'));
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } finally { ta.remove(); }
    }
    toast(source === 'proxy' ? EV('gh-proxy 加速链接已复制', 'gh-proxy accelerated link copied')
      : source === 'pan' ? EV('网盘分享链接已复制', 'Pan share link copied')
      : EV('GitHub 下载链接已复制', 'GitHub download link copied'));
  } catch (e) { toast(e.message); }
}

// 在新标签页打开引擎下载页（sm75 网盘分享等）：地址统一从后端取。
async function envOpenEngineLink(variant) {
  try {
    const r = await apiJson(`/api/env/engine/download-url?variant=${encodeURIComponent(variant)}&source=pan`);
    const url = r.url || '';
    if (!url) throw new Error(EV('未获取到下载地址', 'No download URL available'));
    window.open(url, '_blank', 'noopener');
  } catch (e) { toast(e.message); }
}

async function envEngineDownload(variant, useProxy = false) {
  try {
    await apiJson('/api/env/engine/download/start', { method: 'POST', body: JSON.stringify({ variant, use_proxy: !!useProxy }) });
    envEngCursor = 0;
    // 两处「切换源 + 停止」按钮同时显示（引擎卡片区 + 日志框头部）。
    ['envEngineDlSwitch', 'envEngineDlStop', 'envLogSwitchDl', 'envLogStopDl'].forEach(id => document.getElementById(id)?.classList.remove('hidden'));
    const dlName = variant === 'sm75' ? EV('20 系显卡引擎', 'RTX 20-series engine') : (variant === 'cu12' ? 'CUDA 12.8' : 'CUDA 13.4');
    envLogLine({ t: new Date().toTimeString().slice(0, 8), msg: `开始下载 ${dlName} 引擎包，将并行测速 5 个源并选最快…`, msg_en: `Downloading ${dlName} engine package; testing 5 sources in parallel and picking the fastest...` });
    if (envEngTimer) clearInterval(envEngTimer);
    envEngTimer = setInterval(envPollEngineDl, 600);
    envPollEngineDl();
  } catch (e) { toast(e.message); }
}

async function envEngineDownloadStop() {
  try {
    await apiJson('/api/env/engine/download/stop', { method: 'POST' });
    toast(EV('已停止下载并清理碎片文件', 'Download stopped and partial files cleaned'));
  } catch (e) { toast(e.message); }
}

async function envEngineDownloadSwitch() {
  try {
    await apiJson('/api/env/engine/download/switch', { method: 'POST' });
    toast(EV('正在中断当前源，切换到下一个测速源…', 'Interrupting current source, switching to the next...'));
  } catch (e) { toast(e.message); }
}

// 引擎安装成功后，用户选择保留或永久删除带版本后缀的压缩包。
async function envDecideArchive(keep) {
  try {
    const r = await apiJson('/api/env/engine/download/archive-decision', {
      method: 'POST', body: JSON.stringify({ keep: !!keep })
    });
    const ask = document.getElementById('envArchiveAsk');
    if (ask) ask.classList.add('hidden');
    const en = window.I18n?.language === 'en';
    if (keep) toast(en ? 'Installer kept' : '压缩包已保留');
    else toast(r.removed
      ? (en ? 'Installer permanently deleted (not to Recycle Bin)' : '压缩包已永久删除（未进回收站）')
      : (en ? 'Nothing to delete' : '没有可删除的压缩包'));
    envLogLine({ raw: true, msg: keep
      ? '📦 已保留安装包'
      : '🗑 已永久删除安装包（不进回收站）', cls: 'info' });
  } catch (e) { toast(e.message); }
}

function envRenderEngineDlProgress(s) {
  const wrap = document.getElementById('envDlProgressWrap');
  const bar = document.getElementById('envDlProgressBar');
  const txt = document.getElementById('envDlProgressTxt');
  if (!wrap) return;
  const active = !!s.running;
  wrap.hidden = !active;
  if (!active) return;
  const mb = n => (Number(n) || 0) / 1024 / 1024;
  const pct = Math.min(100, Number(s.percent) || 0);
  if (bar) bar.style.width = `${pct}%`;
  const threads = Math.max(1, Number(s.threads) || 1);
  const en = window.I18n?.language === 'en';
  const srcTip = Number(s.source_total) > 0 ? (en ? ` · src${s.source_index}/${s.source_total}` : ` · 源${s.source_index}/${s.source_total}`) : '';
  if (txt) {
    txt.innerHTML = `<span class="p1">${esc(s.current_file || EV('Tela 引擎包', 'Tela engine package'))}</span>` +
      `<span class="p2">${esc(s.phase || EV('下载中', 'Downloading'))}${srcTip} · ${Number(s.total_bytes) > 0
        ? `${mb(s.done_bytes).toFixed(0)} / ${mb(s.total_bytes).toFixed(0)} MB · ${pct.toFixed(1)}%`
        : `${mb(s.done_bytes).toFixed(0)} MB · ${EV('总大小未知', 'total size unknown')}`} · ${mb(s.speed).toFixed(1)} MB/s · ${threads} ${en ? 'threads' : EV('线程', 'threads')}</span>`;
  }
}

async function envPollEngineDl() {
  try {
    const s = await apiJson('/api/env/engine/download/status?since=' + envEngCursor);
    envEngCursor = s.log_cursor || 0;
    (s.logs || []).forEach(envLogLine);
    envRenderEngineDlProgress(s);
    // 引擎安装成功且后端在等用户决定压缩包去留 → 显示询问卡片。
    const ask = document.getElementById('envArchiveAsk');
    if (ask) {
      if (!s.running && s.done_status === 'success' && s.await_archive_choice) {
        const name = s.archive_name || ((window.I18n?.language === 'en') ? 'engine package' : '引擎安装包');
        const askTxt = document.getElementById('envArchiveAskTxt');
        if (askTxt) askTxt.textContent = (window.I18n?.language === 'en')
          ? `New engine installed. Keep the downloaded archive ${name}? (Delete = permanent, not to Recycle Bin)`
          : `新版引擎已安装完成。下载的安装包 ${name} 是否保留？（删除为永久删除，不进回收站）`;
        ask.classList.remove('hidden');
      } else if (s.running) {
        ask.classList.add('hidden');
      }
    }
    if (!s.running && s.done_status && s.done_status !== 'idle') {
      if (envEngTimer) { clearInterval(envEngTimer); envEngTimer = null; }
      ['envEngineDlSwitch', 'envEngineDlStop', 'envLogSwitchDl', 'envLogStopDl'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
      envRefreshEngineCard();
    }
  } catch (e) { /* keep polling */ }
}

async function envRunRepair(includeOptional = false) {
  if (!envCheckItems.length) {
    const box = document.getElementById('envLog');
    if (box) box.textContent = '';
    try {
      const res = await apiJson('/api/env/check');
      envCheckItems = res.items || [];
      const en = window.I18n?.language === 'en';
      envCheckItems.forEach(x => envLogLine({ t: '  ', msg: `${x.ok ? '✅' : '❎'} ${en && x.name_en ? x.name_en : x.name}：${en && x.detail_en ? x.detail_en : x.detail}` }));
    } catch (e) { return toast(e.message); }
  }
  try {
    await apiJson('/api/env/repair/start', { method: 'POST', body: JSON.stringify({ items: envCheckRepairItems(includeOptional) }) });
    envRepairRunning = true;
    envRepairCursor = 0;
    document.getElementById('envRepairStop')?.classList.remove('hidden');
    if (envRepairTimer) clearInterval(envRepairTimer);
    envRepairTimer = setInterval(envPollRepair, 600);
    envPollRepair();
  } catch (e) { toast(e.message); }
}

/* 补齐/下载依赖的进度条：复用环境日志区顶部进度条（引擎下载也用它）。
   后端 env_fix 在下载 ffmpeg/ffprobe 时上报 progress，这里按语言渲染。 */
