function renderUpdateModal() {
  const info = updateInfo || {};
  const localMeta = appStatus?.update || {};
  const curVer = info.current_version || localMeta.current_version || appStatus?.version || (window.JVMeta?.getVersion() ?? '') || '0.2.0';
  const latVer = info.latest_version || '';
  const avail = !!info.update_available;
  const skipped = !!info.skipped;
  const gitManaged = !!(info.git_managed ?? localMeta.git_managed);
  const supervised = !!(info.supervised ?? localMeta.supervised);
  const pendingApply = !!(info.pending_apply ?? localMeta.pending_apply);

  document.getElementById('updCurVer').textContent = 'v' + curVer;
  document.getElementById('updLatVer').textContent = latVer ? ('v' + latVer) : (updateChecking ? '...' : '--');
  document.getElementById('updCheckTime').textContent = info.checked_at ? `上次检查 ${info.checked_at}` : '';

  const appCard = document.getElementById('updAppCard');
  const badge = document.getElementById('updStatusBadge');
  const summary = document.getElementById('updSummaryTxt');

  appCard.className = 'upd-card upd-app';
  if (updateChecking) {
    badge.className = 'badge b-blue';
    badge.textContent = '检查中';
    summary.textContent = '正在向 GitHub 查询最新正式版与官方 SHA-256 校验值...';
  } else if (info.status === 'not_configured') {
    badge.className = 'badge';
    badge.textContent = '未配置仓库';
    summary.textContent = info.error || '未配置发布仓库，自动更新检查暂不可用。';
  } else if (info.ok === false) {
    appCard.classList.add('warn');
    badge.className = 'badge b-amber';
    badge.textContent = '网络暂不可达';
    summary.textContent = info.error || '暂时无法连接 GitHub，请检查网络或代理后重试。';
  } else if (avail) {
    appCard.classList.add(gitManaged ? 'warn' : 'info');
    badge.className = 'badge ' + (gitManaged ? 'b-amber' : 'b-blue');
    badge.textContent = gitManaged ? 'Git 仓库模式' : '发现新版';
    if (info.block_reason) {
      summary.textContent = info.block_reason;
    } else {
      const sz = info.asset_size ? `（约 ${(info.asset_size / 1024).toFixed(0)} KB` : '（';
      const shaHint = info.expected_sha256 ? ` · SHA-256 ${info.expected_sha256.slice(0, 10)}…）` : '）';
      summary.textContent = `检测到新版本 吉客视界 v${latVer} ${sz}${shaHint}，可一键校验下载并自动重启生效。`;
    }
  } else if (info.ok === true) {
    appCard.classList.add('ok');
    badge.className = 'badge b-green';
    badge.textContent = '已是最新版本';
    summary.textContent = `当前 吉客视界 v${curVer} 已是最新正式版本。`;
  } else {
    badge.className = 'badge';
    badge.textContent = '尚未检查';
    summary.textContent = '点击「立即检查」可向 GitHub 获取最新正式版与校验信息。';
  }

  const notesWrap = document.getElementById('updNotesWrap');
  const notesBox = document.getElementById('updNotesBox');
  const hasNotes = !!(info.release_notes && info.release_notes.trim());
  notesWrap.classList.toggle('hidden', !hasNotes);
  // 全文存全局供弹窗读取；卡片只显示单行标题，避免长日志把设置窗口撑得极高。
  window._jvFullReleaseNotes = hasNotes ? info.release_notes : '';
  const notesTitle = document.getElementById('updNotesTitle');
  if (notesTitle) notesTitle.textContent = hasNotes ? jvNotesHeadline(info.release_notes) : '';
  if (hasNotes && notesBox) notesBox.textContent = info.release_notes;

  document.getElementById('btnApplyUpdate').classList.toggle('hidden', !info.can_self_update || pendingApply);
  document.getElementById('btnApplyPending').classList.toggle('hidden', !pendingApply || gitManaged);
  document.getElementById('btnSkipUpdate').classList.toggle('hidden', !(avail && !skipped));
  document.getElementById('btnUnskipUpdate').classList.toggle('hidden', !(avail && skipped));
  const relLink = document.getElementById('updReleaseLink');
  if (relLink) {
    const releaseUrl = info.release_url || localMeta.releases_url || '';
    relLink.href = releaseUrl;
    relLink.classList.toggle('hidden', !releaseUrl);
  }

  // Best Compatible Tela Engine Card
  const tc = info.tela_compat || localMeta.tela_compat || {};
  const telaCard = document.getElementById('updTelaCard');
  telaCard.className = 'upd-card upd-tela upd-tela-card';
  const stMap = {
    optimal: 'ok',
    compatible_upgradable: 'info',
    upgrade_required: 'warn',
    missing: 'err',
    unknown: 'warn',
  };
  if (stMap[tc.status]) telaCard.classList.add(stMap[tc.status]);
  // 「当前版本」必须显示本机实际安装的引擎版本，而不是本程序开发适配的版本。
  // 旧版这里误填 dev_version：本机装 0.5.21 却显示 0.5.20，导致用户误判版本。
  const devEl = document.getElementById('updTelaDev');
  const localV = tc.local_version || (appStatus?.env?.doctor?.tela_version || '');
  if (devEl) devEl.textContent = localV ? 'v' + localV : '未检测到';
  const devHintEl = document.getElementById('updTelaDevHint');
  if (devHintEl) devHintEl.textContent = 'v' + (tc.dev_version || '0.6.3');
  const latestEl = document.getElementById('updTelaLatest');
  if (latestEl) latestEl.textContent = window._telaLatest || '--';
  renderTelaRecommendation(tc);
  const tLink = document.getElementById('updTelaLink');
  if (tLink && tc.releases_url) tLink.href = tc.releases_url;

  // Local Backups for 1-click Rollback
  const backups = info.backups || localMeta.backups || [];
  const bakWrap = document.getElementById('updBackupsWrap');
  const bakList = document.getElementById('updBackupsList');
  bakWrap.classList.toggle('hidden', backups.length === 0 || gitManaged);
  if (backups.length && !gitManaged) {
    bakList.innerHTML = backups.map(b => `
      <div class="upd-bak-row">
        <div style="min-width:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="badge b-blue mono" data-i18n-skip>v${esc(b.version || '?')}</span>
          <span class="sub mono" data-i18n-skip>${esc(b.created_at || b.name)} · ${b.size_kb} KB</span>
        </div>
        <button type="button" class="btn btn-sm" data-backup="${esc(b.name)}" onclick="rollbackAppUpdate(this.dataset.backup)">回滚并重启</button>
      </div>`).join('');
  }

  const modeNote = document.getElementById('updModeNote');
  if (modeNote) {
    modeNote.textContent = gitManaged
      ? 'Git 仓库保护模式：已禁用自动覆盖'
      : (supervised ? '托管重启模式：更新后自动重启并刷新页面' : '独立进程模式：更新写入后请手动重启服务');
  }
}

async function checkAppUpdate(force = false, opts = {}) {
  if (updateChecking) return;
  updateChecking = true;
  const btn = document.getElementById('btnCheckUpdate');
  if (btn) btn.disabled = true;
  if (document.getElementById('settingsModal')?.classList.contains('open')) renderUpdateModal();
  try {
    const res = await apiJson(`/api/update/check?force=${force ? '1' : '0'}`);
    updateInfo = res;
    renderTopUpdatePill();
    if (document.getElementById('settingsModal')?.classList.contains('open')) renderUpdateModal();
    if (!opts.silent) {
      if (res.ok === false) toast(res.error || '暂时无法连接 GitHub');
      else if (res.update_available) toast(`发现新版本 吉客视界 v${res.latest_version}`);
      else toast(`当前已是最新版本 v${res.current_version}`);
    }
  } catch (err) {
    if (!opts.silent) toast('检查更新失败：' + err.message);
  } finally {
    updateChecking = false;
    if (btn) btn.disabled = false;
    if (document.getElementById('settingsModal')?.classList.contains('open')) renderUpdateModal();
  }
}

/* ===== 更新下载/安装进度窗（始终居中悬浮） =====
   数据来自 /api/task 的 progress_pct / progress_text + SSE 日志行；
   下载百分比由后端 updater.download_release_archive → _worker_prepare_update 写入。 */
let updProgActive = false;      // 本轮更新任务是否在进行（轮询/SSE 是否喂数据）
let updProgFinished = false;    // 任务是否已结束
window.__updLastResult = null;  // 完成后供「立即重启」按钮使用

function updProgSetVisible(show) {
  const ov = document.getElementById('updProgressOverlay');
  if (ov) ov.classList.toggle('hidden', !show);
}
function updProgSetPct(pct) {
  const n = Math.max(0, Math.min(100, Number(pct) || 0));
  const fill = document.getElementById('updProgFill');
  const lbl = document.getElementById('updProgPct');
  if (fill) fill.style.width = n + '%';
  if (lbl) lbl.textContent = Math.round(n) + '%';
}
function updProgSetStage(text) {
  const el = document.getElementById('updProgStage');
  if (el) el.textContent = text || '';
}
function updProgAppendLog(line) {
  const box = document.getElementById('updProgLog');
  if (!box) return;
  box.textContent += line + '\n';
  const lines = box.textContent.split('\n');
  if (lines.length > 160) box.textContent = lines.slice(-160).join('\n');
  box.scrollTop = box.scrollHeight;
}
function openUpdateProgress() {
  updProgActive = true;
  updProgFinished = false;
  window.__updLastResult = null;
  const box = document.getElementById('updProgLog'); if (box) box.textContent = '';
  const fill = document.getElementById('updProgFill'); if (fill) fill.classList.remove('err');
  const icon = document.getElementById('updProgIcon'); if (icon) icon.textContent = '⬇';
  const title = document.getElementById('updProgTitle');
  if (title) title.textContent = EV('正在下载并安装更新', 'Downloading & installing update');
  const fromV = appStatus?.version || updateInfo?.current_version || '';
  const toV = updateInfo?.latest_version || '';
  const ver = document.getElementById('updProgVersion');
  if (ver) ver.textContent = (fromV ? 'v' + fromV : '') + (toV ? ' → v' + toV : '');
  updProgSetPct(1);
  updProgSetStage(EV('正在连接 GitHub 核对版本与校验值…', 'Contacting GitHub for version and checksum…'));
  const hideBtn = document.getElementById('updProgHideBtn');
  const closeBtn = document.getElementById('updProgCloseBtn');
  const restartBtn = document.getElementById('updProgRestartBtn');
  if (hideBtn) { hideBtn.textContent = EV('后台运行', 'Run in background'); hideBtn.classList.remove('hidden'); }
  if (closeBtn) { closeBtn.textContent = EV('关闭', 'Close'); closeBtn.classList.add('hidden'); }
  if (restartBtn) { restartBtn.textContent = EV('立即重启', 'Restart now'); restartBtn.classList.add('hidden'); }
  updProgSetVisible(true);
}
function hideUpdateProgress() { updProgSetVisible(false); }              // 后台运行：窗口隐藏，任务照常
function closeUpdateProgress() { updProgSetVisible(false); updProgActive = false; }
function updProgSync(st) {
  if (!updProgActive || updProgFinished) return;
  updProgSetPct(st.progress_pct);
  if (st.progress_text) updProgSetStage(st.progress_text);
}
function updProgFail(msg) {
  updProgFinished = true;
  const fill = document.getElementById('updProgFill'); if (fill) fill.classList.add('err');
  const icon = document.getElementById('updProgIcon'); if (icon) icon.textContent = '⚠';
  const title = document.getElementById('updProgTitle');
  if (title) title.textContent = EV('更新失败', 'Update failed');
  updProgSetStage(msg || EV('发生错误，请查看下方日志', 'An error occurred — see the log below'));
  document.getElementById('updProgHideBtn')?.classList.add('hidden');
  document.getElementById('updProgCloseBtn')?.classList.remove('hidden');
  document.getElementById('updProgRestartBtn')?.classList.add('hidden');
  updProgSetVisible(true);   // 即便点了「后台运行」，失败也要弹出告知
}
function updProgReady(result) {
  updProgFinished = true;
  window.__updLastResult = result;
  updProgSetPct(100);
  const icon = document.getElementById('updProgIcon'); if (icon) icon.textContent = '✅';
  const title = document.getElementById('updProgTitle');
  if (title) title.textContent = EV('下载与校验完成', 'Download & verification complete');
  updProgSetStage(EV('新版本已就绪，点「立即重启」完成安装', 'New version is ready — click "Restart now" to finish'));
  document.getElementById('updProgHideBtn')?.classList.add('hidden');
  document.getElementById('updProgCloseBtn')?.classList.remove('hidden');
  document.getElementById('updProgRestartBtn')?.classList.remove('hidden');
  updProgSetVisible(true);
}
function updProgGoRestart() {
  const result = window.__updLastResult;
  closeUpdateProgress();
  triggerUpdateRestart(result);
}

async function startAppUpdate() {
  try {
    await apiJson('/api/update/prepare', { method: 'POST', body: JSON.stringify({}) });
    openUpdateProgress();
    startTaskWatch();
  } catch (err) {
    toast(err.message);
  }
}

async function rollbackAppUpdate(backupName) {
  if (!backupName) return;
  try {
    const res = await apiJson('/api/update/rollback', {
      method: 'POST',
      body: JSON.stringify({ backup_name: backupName })
    });
    if (res.ready_to_restart) {
      
      await triggerUpdateRestart(res);
    }
  } catch (err) {
    toast(err.message);
  }
}

async function skipAppUpdate() {
  if (!updateInfo?.latest_version) return;
  try {
    await apiJson('/api/update/skip', {
      method: 'POST',
      body: JSON.stringify({ version: updateInfo.latest_version })
    });
    updateInfo.skipped = true;
    renderTopUpdatePill();
    renderUpdateModal();
    toast(`已跳过 v${updateInfo.latest_version} 的顶栏提醒`);
  } catch (err) { toast(err.message); }
}

async function unskipAppUpdate() {
  try {
    await apiJson('/api/update/skip', { method: 'POST', body: JSON.stringify({ version: '' }) });
    if (updateInfo) updateInfo.skipped = false;
    renderTopUpdatePill();
    renderUpdateModal();
    toast('已恢复新版本提醒');
  } catch (err) { toast(err.message); }
}

async function triggerUpdateRestart(prepResult = null) {
  const T = s => (window.I18n?.text) ? window.I18n.text(s) : s;
  const targetVer = prepResult?.to_version ? ` v${prepResult.to_version}` : '';
  // 统一风格确认框：重启会关闭当前窗口，先让用户确认（禁止浏览器原生 confirm）
  const ok = await jvConfirm(
    T('确认重启并更新'),
    T('更新已下载并校验完成，即将关闭当前窗口、应用更新并自动重新打开。请确保已保存正在进行的工作。'),
    T('立即重启'),
    T('取消')
  );
  if (!ok) return;

  const overlay = document.getElementById('restartOverlay');
  const titleEl = document.getElementById('restartTitle');
  const descEl = document.getElementById('restartDesc');
  const spinEl = document.getElementById('restartSpin');
  const reloadBtn = document.getElementById('btnManualReload');
  if (overlay) overlay.classList.remove('hidden');
  if (spinEl) spinEl.classList.remove('hidden');
  if (reloadBtn) reloadBtn.classList.add('hidden');
  if (titleEl) titleEl.textContent = `正在应用更新${targetVer}并重启 吉客视界...`;
  if (descEl) descEl.textContent = '正在关闭当前窗口，更新完成后会自动打开新窗口，请勿关闭黑色终端窗口。';

  try {
    const res = await apiJson('/api/update/restart', { method: 'POST' });
    if (!res.supervised) {
      if (spinEl) spinEl.classList.add('hidden');
      if (titleEl) titleEl.textContent = '更新文件已安装完成';
      if (descEl) descEl.textContent = res.message || '请在终端重新启动 吉客视界 后点击下方刷新页面。';
      if (reloadBtn) reloadBtn.classList.remove('hidden');
      return;
    }
    // 托管重启：后端会精确关闭本程序的前端窗口，supervisor 应用更新后重新拉起并开窗。
    // 窗口被关后本页 JS 随即终止，无需再轮询；保留手动刷新按钮作兜底。
    if (res.close_window) {
      if (titleEl) titleEl.textContent = '正在关闭窗口并重启...';
      if (descEl) descEl.textContent = '新版本就绪后会自动打开一个新窗口，请稍候几秒。';
      setTimeout(() => {
        if (spinEl) spinEl.classList.add('hidden');
        if (reloadBtn) reloadBtn.classList.remove('hidden');
      }, 3000);
      return;
    }
  } catch (err) {
    if (overlay) overlay.classList.add('hidden');
    toast('触发重启失败：' + err.message);
    return;
  }

  // 兼容旧后端（不关窗口）：等待旧 worker 退出再轮询到新 worker 响应后原地刷新
  const deadline = Date.now() + 50000;
  let sawDown = false;
  await new Promise(r => setTimeout(r, 1200));
  while (Date.now() < deadline) {
    try {
      const resp = await fetch('/api/status', { cache: 'no-store' });
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        if (sawDown || (prepResult?.to_version && data?.version === prepResult.to_version)) {
          window.__jvAllowUnload = true;
          window.location.reload();
          return;
        }
      } else {
        sawDown = true;
      }
    } catch {
      sawDown = true;
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  if (spinEl) spinEl.classList.add('hidden');
  if (titleEl) titleEl.textContent = '等待服务重启超时';
  if (descEl) descEl.textContent = '请检查终端窗口状态；若服务已启动，请点击下方按钮手动刷新。';
  if (reloadBtn) reloadBtn.classList.remove('hidden');
}

/* ================= FIRST-RUN ENVIRONMENT WIZARD ================= */
let envInfo = null;
let envWizardDismissable = true;
let pendingEnv = null;
const ENV_SCAN_CACHE_KEY = 'jvEnvScanCache';   // 首次识别结果缓存：之后进入环境管理直接复用，不再重复扫描
const ENV_APPLIED_KEY = 'jvEnvApplied';        // 已应用环境模式 + 路径，持久化卡片配色
const UI_LANG_KEY = 'tela.ui.language';        // 与 i18n.js 的 storageKey 保持一致

/* 环境是否尚未配置完成：首次启动、或用户关掉重开但仍没配好，都算未配好。以服务端 onboarding_done 为准。 */
function isEnvSetupPending() {
  return appStatus?.config?.onboarding_done !== true;
}
/* 用户是否已选过界面语言：选过一次就不强制再弹语言蒙版，但环境管理右上角仍保留语言按钮 */
function hasChosenLanguage() {
  try { return !!localStorage.getItem(UI_LANG_KEY); } catch { return false; }
}
function envLangGateShow() {
  const gate = document.getElementById('envLangGate');
  if (!gate) return;
  const cur = window.I18n?.language || 'zh-CN';
  gate.querySelectorAll('.env-lang-opt').forEach(b => b.classList.toggle('active', b.dataset.language === cur));
  gate.classList.add('open');
}
function envLangGateHide() {
  document.getElementById('envLangGate')?.classList.remove('open');
}
function envLangGatePick(lang) {
  window.I18n?.setLanguage(lang);   // 内部写 localStorage 并重绘 DOM（不刷新整页）
  stSyncLangButton();
  envSyncLangButton();
  envLangGateHide();
  // 语言蒙版关闭后弹出首启信息窗（sessionStorage 去重，重复调用安全）。
  if (typeof envMaybeShowFirstInfo === 'function') envMaybeShowFirstInfo();
}

/* ===== 首次启动信息窗 =====
   语言选完、环境管理打开后弹出一次（一次会话只弹一次）：展示前端版本 / Python / 引擎状态。
   缺引擎时点「开始下载」→ 进入环境管理页面并定位到引擎下载区；已有引擎时点确认 → 环境检测。
   注意：这里只负责进入环境配置流程，不提前标记 onboarding 完成（环境检测全绿才算完成）。 */
const ENV_FIRSTINFO_KEY = 'jvFirstInfoShown';
function envMaybeShowFirstInfo() {
  // 仅首次引导阶段（onboarding 未完成）弹；已完成环境的手动打开不打扰。
  if (!isEnvSetupPending()) return;
  try { if (sessionStorage.getItem(ENV_FIRSTINFO_KEY) === '1') return; } catch {}
  const modal = document.getElementById('envFirstInfoModal');
  if (!modal) return;
  // 数据可能还在异步检测中，稍等让 envInfo / appStatus 到位。
  setTimeout(() => {
    const ver = appStatus?.version || (window.JVMeta?.getVersion() ? 'v' + JVMeta.getVersion() : '') || 'v0.2.0';
    const ap = envInfo?.active_python || {};
    const pyLine = ap.version
      ? `Python ${ap.version} · ${ap.portable ? EV('绿色版', 'Portable') : EV('系统 Python', 'System Python')}`
      : (EV('Python', 'Python') + ' ' + (ap.version || '—'));
    const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    set('envFiTitle', EV('欢迎使用 JeekVision', 'Welcome to JeekVision'));
    set('envFiSub', EV('环境已识别，首次使用请先安装 Tela 引擎。', 'Environment detected. Install the Tela engine before first use.'));
    set('envFiK1', EV('前端版本', 'App version'));
    set('envFiK2', 'Python');
    set('envFiK3', EV('Tela 引擎', 'Tela engine'));
    set('envFiConfirm', EV('开始下载 →', 'Start download →'));
    set('envFiVersion', ver);
    set('envFiPython', pyLine);
    set('envFiEngine', EV('检测中…', 'Detecting…'));
    modal.classList.add('open');
    // 引擎状态异步补齐（不阻塞弹窗出现）
    apiJson('/api/env/engine/info').then(info => {
      const ready = !!(info && !info.missing && info.version);
      set('envFiEngine', info?.missing
        ? EV('⚠ 缺少引擎，需下载', '⚠ Engine missing — download required')
        : (info?.version ? 'v' + info.version + ' · ' + EV('已就绪', 'Ready') : EV('已就绪', 'Ready')));
      if (ready) {
        set('envFiSub', EV('环境已识别，引擎已就绪，点击开始环境检测。', 'Environment detected and engine ready. Click to start the environment check.'));
        set('envFiConfirm', EV('确认，开始环境检测 →', 'Confirm, start environment check →'));
      }
    }).catch(() => set('envFiEngine', EV('检测失败，请在下方查看', 'Detection failed — see below')));
  }, 260);
}

async function envConfirmFirstInfo() {
  const modal = document.getElementById('envFirstInfoModal');
  try { sessionStorage.setItem(ENV_FIRSTINFO_KEY, '1'); } catch {}
  if (modal) modal.classList.remove('open');
  // 点「开始下载」进入环境管理页面（确保环境管理弹窗已打开）
  document.getElementById('envWizard')?.classList.add('open');
  // 整合包自带引擎时直接弹环境检测窗，别让用户误以为还要下载引擎、卡在下载区。
  let engReady = false;
  try { const eng = await apiJson('/api/env/engine/info'); engReady = !!(eng && !eng.missing && eng.version); } catch {}
  if (engReady) { envCheckAfterEngine(); return; }
  // 缺引擎 → 跳到引擎下载区：展开下载面板 + 滚动到引擎卡片 + 闪烁提示
  const dl = document.getElementById('envEngineDownloads');
  if (dl) dl.classList.remove('hidden');
  const scroll = document.getElementById('envScroll');
  const card = document.getElementById('envEngineCard');
  if (scroll && card) scroll.scrollTo({ top: Math.max(0, card.offsetTop - scroll.offsetTop - 8), behavior: 'smooth' });
  if (card) {
    card.classList.remove('env-engine-flash');
    void card.offsetWidth;
    card.classList.add('env-engine-flash');
    setTimeout(() => card.classList.remove('env-engine-flash'), 2700);
  }
}
/* 环境管理右上角语言按钮：显示/高亮当前语言，未配好环境时才露出 */
function envSyncLangButton() {
  const btn = document.getElementById('envWizardLangBtn');
  if (!btn) return;
  const en = window.I18n?.language === 'en';
  btn.dataset.lang = en ? 'en' : 'zh-CN';
  btn.innerHTML = `<span style="font-size:14px;">🌐</span> ${en ? '中 / EN' : '中文 / EN'}`;
}

/* 识别按钮文案：首次「识别环境」，缓存存在后「重新识别」 */
function envSetRefreshLabel() {
  const btn = document.getElementById('envWizardRefresh');
  if (!btn) return;
  const cached = !!localStorage.getItem(ENV_SCAN_CACHE_KEY);
  const T = s => (window.I18n?.t) ? window.I18n.t(s) : s;
  btn.textContent = T(cached ? 'btn.rescanAgain' : 'btn.rescanFirst');
}

function closeEnvWizard() {
  document.getElementById('envWizard').classList.remove('open');
  envLangGateHide();
  document.getElementById('envFirstInfoModal')?.classList.remove('open');
  pendingEnv = null;
  if (envRepairTimer) { clearInterval(envRepairTimer); envRepairTimer = null; }
  const card = document.getElementById('envEngineCard');
  if (card) card.classList.remove('env-engine-flash');
  // 首启流程完成（环境已配好、引导已标记完成）才显示主界面并进入新手模式首页；
  // 环境未配好时关闭环境管理不会露出新手模式页面。
  if (!isEnvSetupPending() && document.body.classList.contains('jv-firstrun-env')) {
    document.body.classList.remove('jv-firstrun-env');
    if (typeof stSwitchPage === 'function') stSwitchPage('newbie');
  }
}

/* 环境检测无误（全绿）时调用：把前端 onboarding 状态同步成已完成，并立即显示环境管理右上角关闭按钮。
   根因：首次启动后端已标记 onboarding-done，但 appStatus 是启动时拉的快照、未随之刷新；
   openEnvWizard 里 pending=isEnvSetupPending() 仍为 true → 从主界面再次进环境管理时关闭按钮被隐藏、卡死出不去。
   幂等：重复调用安全。 */
function envMarkReady() {
  const wasPending = isEnvSetupPending();
  try {
    if (appStatus) {
      if (!appStatus.config) appStatus.config = {};
      appStatus.config.onboarding_done = true;
    }
  } catch {}
  document.getElementById('envWizardClose')?.classList.remove('hidden');
  document.getElementById('envWizardLangBtn')?.classList.add('hidden');
  // 环境检测全绿（引擎已装 + 依赖齐全）才算首启完成：此时才把 onboarding 完成持久化到后端，
  // 中途点「开始下载」或关掉重开仍会重新走首启配置流程。
  if (wasPending) {
    apiJson('/api/env/onboarding-done', { method: 'POST' }).catch(() => {});
  }
}

/* 环境文案一比一对照：EV(中文, English)。所有环境页动态文案走这里，
   切换语言时由 setLanguage 钩子重渲染，绝不依赖逐块机器翻译。 */
function EV(zh, en) { return (window.I18n?.language === 'en') ? en : zh; }

/* 环境就绪后：居中浮动庆祝弹窗（一次会话只弹一次，确认后关闭环境管理回主UI） */
let envSuccessShown = false;
function envShowSuccessModal(info) {
  if (envSuccessShown) return;
  envSuccessShown = true;
  // 环境配置成功窗口出现即视作环境就绪：同步状态 + 显示关闭按钮，双保险。
  envMarkReady();
  const detail = document.getElementById('envSuccessDetail');
  const ver = info?.version || '';
  if (detail) detail.textContent = ver
    ? EV(`已识别 Tela 引擎 v${ver}，环境已就绪，接下来可以开始创作了。`, `Tela engine v${ver} detected. Environment is ready — you can start creating now.`)
    : EV('环境已就绪，所需依赖齐全，接下来可以开始创作了。', 'Environment is ready with all dependencies. You can start creating now.');
  document.getElementById('envCheckModal')?.classList.remove('open');
  document.getElementById('envSuccessModal')?.classList.add('open');
}
function closeEnvSuccessModal() {
  document.getElementById('envSuccessModal')?.classList.remove('open');
  closeEnvWizard();
}

function openEnvWizard(manual = false) {
  envWizardDismissable = !!manual;
  const title = document.getElementById('envWizardTitle');
  if (title) title.textContent = EV('环境管理', 'Environment');
  /* 未配好环境：右上角显示语言按钮（代替关闭按钮），并强制弹语言蒙版让用户先选语言。
     配好后恢复关闭按钮。用户看不懂关掉重开、但环境仍没配好，同样走这条分支。 */
  const pending = isEnvSetupPending();
  document.getElementById('envWizardClose')?.classList.toggle('hidden', pending || !manual);
  const langBtn = document.getElementById('envWizardLangBtn');
  langBtn?.classList.toggle('hidden', !pending);
  if (pending) {
    envSyncLangButton();
    // 启动首启（manual=false）一定先弹语言选择窗；手动打开环境管理时选过语言就不再重复弹
    if (!manual || !hasChosenLanguage()) envLangGateShow();
  } else {
    envLangGateHide();
  }
  pendingEnv = null;
  envCheckItems = [];
  const logBox = document.getElementById('envLog');
  if (logBox) logBox.textContent = EV('[就绪] 下方展示当前环境信息；首次使用需下载 Tela 引擎，下载面板在下方引擎卡片。\n', '[Ready] Current environment is shown below. First run needs the Tela engine — the download panel is in the engine card below.\n');
  document.getElementById('envWizard').classList.add('open');
  envSetRefreshLabel();
  // 首次启动自动识别一次并把结果写入缓存；之后直接进入缓存，避免每次刷新 UI。
  const cached = localStorage.getItem(ENV_SCAN_CACHE_KEY);
  if (cached) {
    try { envInfo = JSON.parse(cached); renderEnvWizard(); } catch { loadEnvWizard(); }
  } else {
    loadEnvWizard();
  }
  envRefreshEngineCard();
  envRefreshHwInfo();
  // 语言选择窗显示时先不弹引擎状态窗，选完语言（envLangGatePick）再弹，保证首启顺序：语言 → 缺少/已有引擎
  if (!document.getElementById('envLangGate')?.classList.contains('open')) envMaybeShowFirstInfo();
}

function selectEnvOption(card) {
  document.querySelectorAll('#envWizardBody .env-opt').forEach(c => c.classList.remove('selected'));
  card.classList.add('selected');
  pendingEnv = { mode: card.dataset.envMode, path: card.dataset.envPath || '' };
}

/* 卡片右下角「应用为运行环境」：应用选中环境，不关闭弹窗，引导去下载引擎 */
