function stUpQueueApply(st) {
  const q = state.upscale.tasks;
  if (!q.length) return;
  const idxs = window.__upSubmitIdx;
  if (!Array.isArray(idxs) || !idxs.length) return;   // 非本次提交（如残留任务）不动队列
  const meta = st.run_meta || {};
  const isBatch = meta.kind === 'upscale_batch';
  // tela 的视频超分不返回帧级百分比，时间估算会长期停在 96% 左右。
  // 任务列表只表达「运行中 / 已完成」，不再用不可靠的数值驱动子进度条。
  let changed = false;

  if (isBatch && Array.isArray(meta.batch_results)) {
    // 逐项：batch_results[k] 对应第 k+1 个提交项。
    meta.batch_results.forEach((r, k) => {
      const t = q[idxs[k]]; if (!t) return;
      if (r.ok) {
        if (t.status !== 'done') changed = true;
        t.status = 'done'; t.progress = 100; t.outName = r.name || ''; t.outUrl = r.url || ''; t.err = '';
      } else {
        if (t.status !== 'error') changed = true;
        t.status = 'error'; t.err = r.err || '';
      }
    });
    // 当前正在处理项（batch_index 从 1 起；已完成的跳过）。
    const cur = Number(meta.batch_index) || 0;
    if (st.running && cur >= 1) {
      const t = q[idxs[cur - 1]];
      if (t && t.status === 'pending') { t.status = 'running'; changed = true; }
    }
  } else {
    // 单任务：本轮只有 1 项。运行中 → running；完成 → done（回填 last_result）。
    const t = q[idxs[0]];
    if (t) {
      if (st.running) {
        if (t.status === 'pending') { t.status = 'running'; changed = true; }
      } else if (!st.last_error && st.last_result && ['upscale', 'upscale_batch'].includes(st.last_result.kind)) {
        t.status = 'done'; t.progress = 100;
        t.outName = st.last_result.name || ''; t.outUrl = st.last_result.url || ''; changed = true;
      } else if (st.last_error) {
        t.status = 'error'; t.err = st.last_error; changed = true;
      }
    }
  }
  if (changed) { stRenderRunTasks(); stRenderUpQueue(); }

  // 底部总进度按任务数等分：每完成一个任务亮一格，运行中的格子用彩虹条表示。
  const submitCount = idxs.length;
  const finished = idxs.reduce((n, i) => n + (q[i] && (q[i].status === 'done' || q[i].status === 'error') ? 1 : 0), 0);
  stRenderTotalBar(submitCount, finished, !!st.running);
  const finish = document.getElementById('upFinishBtn');
  if (finish) finish.classList.toggle('hidden', !(submitCount > 0 && finished === submitCount));

  // 面板状态文字：只显示语义化双语标签，不再把后端 [CMD]/[ENV] 原始行塞进标题，
  // 避免 I18n.taskText 的保护令牌在界面上显示成 179 这类私有字符。
  const status = document.getElementById('upTaskStatus');
  if (status) {
    if (st.running) {
      const bi = Number(meta.batch_index) || 0;
      const bt = Number(meta.batch_total) || 0;
      status.textContent = bt > 1 && bi > 0
        ? `${I18n.t('up.taskRunning')} · ${bi}/${bt}`
        : I18n.t('up.taskRunning');
    } else {
      status.textContent = st.last_error ? I18n.t('up.taskStopped') : I18n.t('up.taskDone');
    }
  }

  // 全部完成 → 成品自动进资产库（刷新一次即可）。
  if (!st.running && !window.__upAssetsRefreshed) {
    const done = q.filter(t => t.status === 'done');
    if (done.length && typeof loadGallery === 'function') {
      window.__upAssetsRefreshed = true;
      Promise.resolve(loadGallery()).then(() => {
        if (typeof stRenderUpLib === 'function') stRenderUpLib();
        if (typeof stRefreshGalleryAndAssets === 'function') stRefreshGalleryAndAssets();
      }).catch(() => {});
    }
  }
}

function startTaskWatch(resume = false) {
  taskLogText = '';
  userCollapsedLog = false;
  // 自救关闭只针对当前任务：新任务恢复预览。
  gwPreviewOff = false;
  gwSimReset();
  _lastImgStepKey = ''; _hudLastAt = 0; _hudPending = null;
  _clearHudOutputs();
  const pvBtn = document.getElementById('gwPvToggle');
  if (pvBtn) {
    pvBtn.textContent = I18n.language === 'en' ? 'Pause preview' : '关闭预览';
    pvBtn.setAttribute('data-i18n-key', 'gwPvClose');
  }
  const term0 = document.getElementById('termBox'); if (term0) term0.textContent = '';
  renderTelaHud([]);
  renderTelaHudStatus('');
  renderTaskSamples();
  syncToggleLogBtn();
  // 超分走浮层面板，不再显示底部横幅 / 底部日志面板。
  if (!resume && task !== 'upscale') showRunningTask({ title: '正在启动任务...', progress_text: '' });

  if (sseSource) sseSource.close();
  sseSource = new EventSource('/api/logs/stream');
  sseSource.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.clear_hud) { renderTelaHud([]); renderTelaHudStatus(''); }
      if (msg.hud_lines) { renderTelaHud(msg.hud_lines); }
      if (Object.prototype.hasOwnProperty.call(msg, 'hud_status')) { renderTelaHudStatus(msg.hud_status); }
      if (msg.line) {
        const tb = document.getElementById('termBox');
        taskLogText += (/\[(?:PROMPT UTF-8|CMD|ENV)\]/.test(msg.line) ? I18n.protect(msg.line) : msg.line) + '\n';
        if (tb) {
          tb.textContent = taskLogText;
          tb.scrollTop = tb.scrollHeight;   // 日志自动滚屏到最新
        }
        // 更新任务：把阶段日志同步到居中悬浮进度窗
        if (updProgActive) updProgAppendLog(msg.line);
        // 超分内嵌面板同步收集日志（仅超分页可见时写入，避免无关页累积）
        if (task === 'upscale' && !stUpTaskPanel().classList.contains('hidden')) stAppendUpTaskLog(msg.line);
        // 视频续写独立页在本窗口收集运行日志
        if (window.jvEx?.running && window.stSpCurPane === 'extend') jvExAppendLog(msg.line);
        if (window.jvNb?.running) {
          window.jvNb.lastLogLine = msg.line;
          const nbLogEl = document.getElementById('jvNbProgLog');
          if (nbLogEl) nbLogEl.textContent = msg.line;
        }
      }
    } catch {}
  };

  clearInterval(taskPollTimer);
  taskPollTimer = setInterval(async () => {
    try {
      const st = await apiJson('/api/task');
      // 新手模式一页工作台：同步大预览框进度与生成完成/失败回填（切页也保持状态跟踪）
      const wasJvNbTask = !!(window.jvNb?.running && (!window.jvNb.runSeq || Number(st.run_seq) === window.jvNb.runSeq));
      if (wasJvNbTask && typeof jvNbTickTask === 'function') jvNbTickTask(st);
      // 视频续写独立页：同步预览窗 spinner、进度条状态与成品播放器
      if (window.jvEx?.running && window.stSpCurPane === 'extend' && (!window.jvEx.runSeq || Number(st.run_seq) === window.jvEx.runSeq)) {
        const exPct = Number(st.progress_pct ?? st.progress ?? 0);
        const exText = (window.I18n?.taskText ? I18n.taskText(st.progress_text) : st.progress_text)
          || (st.running ? (I18n.language === 'en' ? 'Generating…' : '正在生成') : '');
        jvExSetProgress(exPct, exText);
        const exTime = document.getElementById('jvExProgTime');
        if (exTime) exTime.textContent = st.elapsed_text || '';
        if (!st.running) {
          window.jvEx.running = false;
          window.jvEx.runSeq = 0;
          if (typeof jvExSyncGenBtn === 'function') jvExSyncGenBtn();
          if (st.last_error) {
            jvExSetProgress(0, (I18n.language === 'en' ? 'Failed: ' : '生成失败：') + st.last_error);
            jvExSetStatus((I18n.language === 'en' ? 'Failed: ' : '生成失败：') + st.last_error, 'error');
            jvExSetBarState('idle');
            jvExAppendLog('[Error] ' + st.last_error);
          } else if (st.last_result?.url && ['video', 'image'].includes(st.last_result.kind)) {
            jvExSetProgress(100, I18n.language === 'en' ? 'Done' : '生成完毕');
            jvExSetStatus(I18n.language === 'en' ? 'Done' : '生成完毕', '');
            jvExSetBarState('idle');
            jvExShowOutput(st.last_result.url);
          } else {
            jvExSyncStatus();
          }
        }
      }
      // 「运行视窗」按钮：任务运行时点亮，关掉生成窗后仍能一眼看到可重开的入口
      if (typeof jvSyncRunWinBtns === 'function') jvSyncRunWinBtns(st.running);
      const banner = document.getElementById('taskBanner');
      if (banner) {
        document.getElementById('taskTitle').textContent = st.title || '任务执行中';
        document.getElementById('taskProg').textContent = I18n.taskText(st.progress_text) || '';
      }
      // 更新任务：同步居中悬浮进度窗的百分比与阶段文字
      if (updProgActive && st.task_type === 'update') updProgSync(st);
      // 超分：用任务状态精确驱动队列每条任务的进度/完成标签。
      if (task === 'upscale' && typeof stUpQueueApply === 'function') stUpQueueApply(st);
      if (!st.running) {
        clearInterval(taskPollTimer);
        if (sseSource) { sseSource.close(); sseSource = null; }
        if (banner) {
          document.getElementById('taskSpin').classList.add('hidden');
          document.getElementById('btnCancelTask').classList.add('hidden');
          document.getElementById('btnDismissTask').classList.remove('hidden');
          document.getElementById('taskSampleStrip')?.classList.add('hidden');
        }
        ['bCta', 'pCta'].forEach(id => { const el = document.getElementById(id); if (el) el.disabled = false; });
        // 超分：隐藏停止按钮（完成按钮由任务队列自己控制），不弹监控/预览窗。
        if (task === 'upscale') document.getElementById('upTaskCancel')?.classList.add('hidden');

        if (st.last_error) {
          // 更新任务失败：悬浮进度窗转为错误态，保留日志供排查（即使用户先前点了「关闭」也要弹出告知）。
          if (st.task_type === 'update') {
            updProgFail(st.last_error);
          }
          if (banner && task !== 'upscale') {
            document.getElementById('taskTitle').textContent = EV('任务已停止，详情见日志', 'Task stopped — see logs');
            document.getElementById('taskProg').textContent = st.elapsed_text ? `总耗时 ${st.elapsed_text} · 已中止` : '';
            document.getElementById('logPanel').classList.remove('hidden');
            userCollapsedLog = false;
            syncToggleLogBtn();
          }
          if (st.task_type !== 'update') toast(st.last_error);
        } else {
          if (banner) {
            document.getElementById('taskTitle').textContent = '✅ 任务完成：' + st.title;
            document.getElementById('taskProg').textContent = st.elapsed_text ? `总耗时 ${st.elapsed_text}` : '';
          }
          if (task === 'upscale') {
            toast(I18n.language === 'en'
              ? `Upscaling done · ${st.elapsed_text || ''} · results added to the asset library`
              : `放大完成 · ${st.elapsed_text || ''} · 成品已加入资产库`);
          } else if (st.task_type !== 'update') {
            toast(st.last_result?.kind === 'latent'
              ? (I18n.language === 'en'
                ? `Latent saved · ${st.last_result.name} · decode it in the "Latent File Decode" panel`
                : `Latent 已保存 · ${st.last_result.name} · 可在「Latent 文件解码」面板中解码`)
              : (st.elapsed_text ? `任务已完成 · 总耗时 ${st.elapsed_text} · 成品见右侧预览` : '任务已完成 · 成品见右侧预览'));
          }
          if (task !== 'upscale' && st.last_result && ['video', 'image'].includes(st.last_result.kind)) {
            const onSwapPage = (typeof _stCurPage !== 'undefined' && _stCurPage === 'swap') || document.getElementById('stPageSwap')?.classList.contains('active');
            const onExtendPane = onSwapPage && window.stSpCurPane === 'extend' && !!window.jvEx?.taskPayload;
            if (wasJvNbTask) {
              // 新手模式全程在本页大预览框出片：只刷新画廊与资产库，不跳转到视频生成页
              await stRefreshGalleryAndAssets();
              stBroadcastGalleryUpdate();
            } else if (typeof jvSw !== 'undefined' && jvSw && jvSw.runSeq > 0 && onSwapPage) {
              // 其他玩法-人物替换全程在本窗口完成：刷新画廊与侧栏/资产库，但不切到视频生成页
              await stRefreshGalleryAndAssets();
              stBroadcastGalleryUpdate();
            } else if (onExtendPane) {
              // 视频续写全程在本窗口完成：刷新画廊与资产库，不切到视频生成页
              await stRefreshGalleryAndAssets();
              stBroadcastGalleryUpdate();
            } else {
              await stRefreshGalleryAndAssets();
              stBroadcastGalleryUpdate();
              const found = galleryItems.find(x => x.name === st.last_result.name) || st.last_result;
              selectGalleryItem(found);
            }
          } else if (st.last_result && st.last_result.kind === 'update') {
            if (st.last_result.ready_to_restart) {
              // 就绪态留在居中进度窗，用户点「立即重启」再走确认框（避免进度窗与确认框叠在一起）。
              updProgReady(st.last_result);
            } else {
              // 已是最新版本：关闭进度窗并刷新状态。
              closeUpdateProgress();
              await loadStatus();
              if (document.getElementById('settingsModal')?.classList.contains('open')) renderUpdateModal();
            }
          } else {
            await loadStatus();
            if (document.getElementById('modelsModal').classList.contains('open')) renderModelManager();
          }
        }
      }
    } catch {}
  }, 800);
}

function toggleLogBox() {
  const p = document.getElementById('logPanel');
  if (!p) return;
  const h = p.classList.toggle('hidden');
  userCollapsedLog = h;
  syncToggleLogBtn();
}
function dismissTaskBanner() {
  document.getElementById('taskBanner')?.classList.add('hidden');
}
async function openLastTaskLog() {
  try {
    const res = await apiJson('/api/logs/full');
    const lines = res.lines || [];
    if (!lines.length && !taskLogText.trim()) {
      return toast('本次运行暂无任务日志');
    }
    if (lines.length) {
      taskLogText = lines.map(ln => (/\[(?:PROMPT UTF-8|CMD|ENV)\]/.test(ln) ? I18n.protect(ln) : ln)).join('\n') + '\n';
      const tb = document.getElementById('termBox');
      if (tb) { tb.textContent = taskLogText; tb.scrollTop = tb.scrollHeight; }
    }
    const banner = document.getElementById('taskBanner');
    if (banner) {
      if (banner.closest('#modelsModal')) document.querySelector('.topbar').after(banner);
      banner.classList.remove('hidden');
    }
    const st = await apiJson('/api/task').catch(() => null);
    if (banner && st && !st.running) {
      document.getElementById('taskSpin')?.classList.add('hidden');
      document.getElementById('btnCancelTask')?.classList.add('hidden');
      document.getElementById('btnDismissTask')?.classList.remove('hidden');
      document.getElementById('taskSampleStrip')?.classList.add('hidden');
      if (st.title) {
        document.getElementById('taskTitle').textContent = st.last_error ? EV('任务失败，详情见日志', 'Task failed — see logs') : ('✅ 任务完成：' + st.title);
      }
      if (st.elapsed_text) document.getElementById('taskProg').textContent = `总耗时 ${st.elapsed_text}`;
    }
    const lp = document.getElementById('logPanel');
    if (lp) {
      lp.classList.remove('hidden');
      userCollapsedLog = false;
      syncToggleLogBtn();
    }
    banner?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    toast('读取日志失败：' + err.message);
  }
}
async function copyTaskLogs() {
  try {
    const res = await apiJson('/api/logs/full').catch(() => ({ lines: [] }));
    const raw = (res.lines && res.lines.length) ? res.lines.join('\n') : (document.getElementById('termBox')?.textContent || '').trim();
    if (!raw.trim()) return toast('暂无可复制的日志');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(raw);
    } else {
      const ta = document.createElement('textarea');
      ta.value = raw;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast('已复制完整日志');
  } catch {
    toast('复制失败，可查看 outputs/latest_debug.log');
  }
}
async function cancelTask() {
  await apiJson('/api/task/cancel', { method: 'POST' }).catch(() => {});
  toast('正在停止任务...');
}

/* ================= STAGE & GALLERY & HANDOFF ================= */
function selectGalleryItem(item) {
  activeStageItem = item;
  if (item.kind && item.kind !== task) setTask(item.kind);
  else renderActiveStage();
  renderGallery();
}

/* 视频回看一律自动播放：先尝试有声，若浏览器自动播放策略拒绝则退回静音起播，保证成品一定会动起来；
   媒体尚未就绪时 play() 可能被 load() 中断，loadeddata 后再补播一次（用户已暂停则不打扰）。 */
/* 全局视频播放偏好（设置页可改，localStorage 持久化）：控制所有页面成品视频的循环/静音方式。
   默认「循环有声」。jvAssetVolumePref 为资产库视频播放默认音量（0~1），同样持久化。 */
const JV_PLAYBACK_PREFS = {
  'once-sound': { loop: false, muted: false },
  'once-mute':  { loop: false, muted: true },
  'loop-sound': { loop: true,  muted: false },
  'loop-mute':  { loop: true,  muted: true }
};
function jvPlaybackPref() {
  const p = JV_PLAYBACK_PREFS[localStorage.getItem('jvPlaybackPref')];
  return p || JV_PLAYBACK_PREFS['loop-sound'];
}
function jvAssetVolumePref() {
  const raw = localStorage.getItem('jvAssetVolume');
  const n = Number(raw);
  return (raw !== null && raw !== '' && Number.isFinite(n) && n >= 0 && n <= 1) ? n : 1;
}
function jvSetPlaybackPref(v) { if (JV_PLAYBACK_PREFS[v]) { localStorage.setItem('jvPlaybackPref', v); } }
function jvSetAssetVolume(v) {
  const n = Math.max(0, Math.min(100, Number(v) || 0));
  localStorage.setItem('jvAssetVolume', String(n / 100));
  const lab = document.getElementById('cfgAssetVolumeVal');
  if (lab) lab.textContent = n + '%';
}
function stPlayVideoUnmuted(v) {
  if (!v) return;
  const pref = jvPlaybackPref();
  try { v.loop = !!pref.loop; } catch {}
  const playWith = (unmuted) => {
    try {
      if (unmuted) { v.muted = false; v.defaultMuted = false; v.removeAttribute('muted'); }
      else { v.muted = true; v.defaultMuted = true; }
    } catch {}
    // 只有浏览器自动播放策略拒绝才退静音；加载中断（AbortError）交给 loadeddata 补播，避免误永久静音。
    const onErr = (err) => { if (unmuted && (!err || err.name === 'NotAllowedError')) playWith(false); };
    try {
      const p = v.play();
      if (p && typeof p.catch === 'function') p.catch(onErr);
    } catch (err) { onErr(err); }
  };
  if (pref.muted) playWith(false); else playWith(true);
  if (v.readyState < 2) {
    v.addEventListener('loadeddata', () => { if (v.paused && !v.ended) playWith(!v.muted); }, { once: true });
  }
}
/* 暂停的视频进入原生全屏后，Chromium 常丢弃当前已解码帧的合成层，约 1~2 秒后整屏变黑；
   播放态有持续帧刷新所以正常，暂停后重新播放也会恢复——与用户现象一致。这里在任意 <video>
   进入全屏时若处于暂停态，强制解码并重绘一次当前帧（时间位置不变），把画面刷回来。
   全局监听一处覆盖详情弹窗、主预览等所有原生全屏视频。 */
document.addEventListener('fullscreenchange', () => {
  const v = document.fullscreenElement;
  if (!v || v.tagName !== 'VIDEO' || !v.paused) return;
  requestAnimationFrame(() => {
    if (!v.paused || document.fullscreenElement !== v) return;
    const t = v.currentTime;
    const wasMuted = v.muted;
    const restore = () => { v.muted = wasMuted; };
    try {
      v.muted = true; // 刷帧期间静音，避免一帧杂音
      const p = v.play();
      if (p && typeof p.then === 'function') {
        p.then(() => { v.pause(); try { v.currentTime = t; } catch (_) {} restore(); })
         .catch(() => { try { v.currentTime = t + 0.001; } catch (_) {} restore(); });
      } else {
        v.pause(); try { v.currentTime = t; } catch (_) {} restore();
      }
    } catch (_) { restore(); }
  });
});
function renderActiveStage() {
  const it = activeStageItem;
  // setMode/mountStage 切换视图时会短暂卸载节点，统一安全写入以免中断工作流恢复。
  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  const setProp = (id, k, v) => { const el = document.getElementById(id); if (el) el[k] = v; };
  if (task === 'swap') {
    // 人物替换成片已合并为 video；meta.kind 保留 swap 作为任务来源标记。
    const has = it && it.kind === 'video' && it.meta?.kind === 'swap';
    document.getElementById('stSwapEmpty')?.classList.toggle('hidden', has);
    document.getElementById('stSwapMedia')?.classList.toggle('hidden', !has);
    document.getElementById('stSwapDl')?.classList.toggle('hidden', !has);
    document.getElementById('stSwapReuse')?.classList.toggle('hidden', !(has && jvCanReuseWork(it)));
    if (has) {
      setText('stSwapMeta', `${it.meta?.size || ''} · ${it.time_str || ''}`);
      setProp('stSwapDl', 'href', it.url);
      setProp('vidSwapOut', 'src', it.url);
      stPlayVideoUnmuted(document.getElementById('vidSwapOut'));
    }
  } else if (task === 'video') {
    const has = it && it.kind === 'video';
    document.getElementById('stVidEmpty')?.classList.toggle('hidden', has);
    document.getElementById('stVidMedia')?.classList.toggle('hidden', !has);
    document.getElementById('stVidDl')?.classList.toggle('hidden', !has);
    document.getElementById('stVidReuse')?.classList.toggle('hidden', !(has && jvCanReuseWork(it)));
    if (has) {
      setText('stVidMeta', `${it.meta?.size || ''} · ${it.meta?.seconds ? it.meta.seconds + 's' : ''} · ${it.size_mb || ''}MB`);
      setProp('stVidDl', 'href', it.url);
      setProp('vidMainOut', 'src', it.url);
      stPlayVideoUnmuted(document.getElementById('vidMainOut'));
    }
  } else {
    const has = it && it.kind === 'image';
    document.getElementById('stImgEmpty')?.classList.toggle('hidden', has);
    document.getElementById('stImgMedia')?.classList.toggle('hidden', !has);
    ['stImgToSwap', 'stImgToVid', 'stImgDl'].forEach(id => document.getElementById(id)?.classList.toggle('hidden', !has));
    document.getElementById('stImgReuse')?.classList.toggle('hidden', !(has && jvCanReuseWork(it)));
    if (has) {
      setText('stImgMeta', `${it.meta?.size || ''} · ${it.meta?.used_h3_image_dit ? 'H3-Image' : '单帧'} · ${it.size_mb || ''}MB`);
      setProp('stImgDl', 'href', it.url);
      setProp('imgMainOut', 'src', it.url);
    }
  }
}

function selectGalleryByName(name) {
  const g = (galleryItems || []).find(x => x.name === name);
  if (g) selectGalleryItem(g);
}

function renderGallery() {
  const row = document.getElementById('galRow');
  if (!row) return;
  const titles = { swap: '最近视频', video: '最近视频', image: '最近生图' };
  const empties = {
    swap: '暂无视频作品，生成后会自动展示在这里',
    video: '暂无视频作品，生成后会自动展示在这里',
    image: '暂无生图作品，生成后会自动展示在这里'
  };
  const titleEl = document.getElementById('galTitle');
  if (titleEl) titleEl.textContent = `${titles[task] || '最近作品'}（${task === 'swap' ? '点击回看' : '点击回看 / 复用参数'}）`;
  // 人物替换成片已合并为 video：人物替换页与视频页都展示视频类作品。
  const gKind = task === 'swap' ? 'video' : task;
  const list = (galleryItems || []).filter(g => g.kind === gKind);
  if (!list.length) {
    row.innerHTML = `<div class="sub" style="grid-column:1/-1;text-align:center;padding:14px;">${empties[task] || '暂无历史作品，生成后会自动展示在这里'}</div>`;
    return;
  }
  const tagMap = { video: '视频', image: '图片' };
  row.innerHTML = list.slice(0, 12).map(g => `
    <div class="gal-card ${activeStageItem?.name === g.name ? 'active' : ''}" data-name="${esc(g.name)}" onclick="selectGalleryByName(this.dataset.name)">
      <div class="gal-th">
        ${g.kind === 'image' ? `<img src="${esc(g.url)}" loading="lazy" />` : `<video src="${esc(g.url)}" muted preload="metadata" onmouseenter="this.play().catch(()=>{})" onmouseleave="this.pause();this.currentTime=0" title="悬停抽帧预览"></video>`}
        <span class="gal-t">${tagMap[g.kind] || g.kind}</span>
        <button class="gal-x" title="删除作品" data-kind="${esc(g.kind)}" data-name="${esc(g.name)}" onclick="event.stopPropagation();deleteGallery(this.dataset.kind,this.dataset.name)">×</button>
      </div>
      <div data-i18n-skip class="gal-n mono" title="${esc(g.name)}">${esc(g.name)}</div>
    </div>`).join('');
}

async function deleteGallery(kind, name) {
  if (!(await jvConfirm(I18n.text('删除作品'),
      I18n.text('确定删除该作品？') + '\n' + I18n.protect(name),
      I18n.text('删除'), I18n.text('取消')))) return;
  try {
    await apiJson('/api/gallery/delete', { method: 'POST', body: JSON.stringify({ kind, name }) });
    if (activeStageItem?.name === name) activeStageItem = null;
    await loadGallery();
    renderActiveStage();
    toast('已删除');
  } catch (err) { toast(err.message); }
}

function handoffImage(dest) {
  if (!activeStageItem || activeStageItem.kind !== 'image' || !activeStageItem.path) return;
  if (dest === 'swap') {
    state.swap.rolePath = activeStageItem.path;
    state.swap.roleUrl = activeStageItem.url;
    state.swap.roleName = activeStageItem.name;
    renderSwapDrops();
    setTask('swap');
    toast('已将此图直接设为「视频人物替换」角色图');
  } else {
    state.video.singlePath = activeStageItem.path;
    state.video.singleUrl = activeStageItem.url;
    state.video.singleName = activeStageItem.name;
    setVidSubmode('standard');
    renderVidDrops();
    setTask('video');
    toast('已将此图直接设为「视频生成」首帧图');
  }
}

