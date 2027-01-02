function stSysPromptOptions(customLabel) {
  const L = s => (window.I18n?.text ? I18n.text(s) : s);
  const P = s => (window.I18n?.protect ? I18n.protect(s) : s);   // 文件名是数据，禁止被 i18n 翻译
  const items = _stSysPromptItems || [];
  const defaults = items.filter(f => f.official).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const customs = items.filter(f => !f.official).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const dTag = L('默认'), cTag = L('自定义');
  const opts = [];
  defaults.forEach(f => opts.push({ v: f.name, t: `[${dTag}] ${P(f.name)}` }));
  customs.forEach(f => opts.push({ v: f.name, t: `[${cTag}] ${P(f.name)}` }));
  opts.push({ v: '__custom__', t: customLabel });
  return opts;
}
function stMaxTokensInput() {
  const n = Number(document.getElementById('stAiMaxTokens')?.value || 8192);
  return Number.isFinite(n) ? Math.max(512, Math.min(32768, Math.round(n))) : 8192;
}
let _stSysPromptItems = [];
async function stLoadSysPromptOptions() {
  try {
    const res = await apiJson('/api/system-prompts');
    _stSysPromptItems = res?.items || [];
    const sel = document.getElementById('stAiSysPrompt');
    if (!sel) return;
    const saved = stNormSys((appStatus?.config || {}).llm_system_prompt);
    const opts = stSysPromptOptions('自定义（文本框输入）');
    stFillSelect(sel, opts, opts.some(o => o.v === saved) ? saved : JV_DEFAULT_SYS_PROMPT);
    if (saved === '__custom__' && (appStatus?.config || {}).llm_custom_system_prompt) {
      window._stCustomSysPrompt = appStatus.config.llm_custom_system_prompt;
    }
  } catch (e) { /* 保留默认项 */ }
}

function stOnSysPromptChange() {
  const sel = document.getElementById('stAiSysPrompt');
  if (sel?.value === '__custom__' && !window._stCustomSysPrompt) {
    toast('可在「管理」窗口里输入自定义系统提示词');
  }
}

async function stOpenSysPromptModal() {
  document.getElementById('stSysPromptModal').classList.remove('hidden');
  const tip = document.getElementById('stSysDirTip');
  try {
    const res = await apiJson('/api/system-prompts');
    _stSysPromptItems = res?.items || [];
    if (tip) tip.textContent = `提示词目录：${res.dir}。把自己写的 .txt/.md 放进去，点「刷新列表」后下拉里会出现（名称即文件名）。`;
  } catch (e) {}
  const pick = document.getElementById('stSysPromptPick');
  const cur = document.getElementById('stAiSysPrompt')?.value || JV_DEFAULT_SYS_PROMPT;
  const opts = stSysPromptOptions('自定义（在下方输入）');
  stFillSelect(pick, opts, opts.some(o => o.v === cur) ? cur : JV_DEFAULT_SYS_PROMPT);
  stLoadSysPromptForEdit();
}
function stCloseSysPromptModal() { document.getElementById('stSysPromptModal').classList.add('hidden'); }

async function stLoadSysPromptForEdit() {
  const name = document.getElementById('stSysPromptPick')?.value || '';
  const editor = document.getElementById('stSysPromptEditor');
  const saveBtn = document.getElementById('stSysPromptSaveBtn');
  if (!editor) return;
  if (name === '__custom__') {
    editor.value = window._stCustomSysPrompt || '';
    if (saveBtn) saveBtn.classList.add('hidden');
    return;
  }
  if (saveBtn) saveBtn.classList.remove('hidden');
  try {
    const res = await apiJson('/api/system-prompt/content?name=' + encodeURIComponent(name));
    editor.value = res.content || '';
  } catch (e) { editor.value = ''; toast(e.message); }
}

async function stSaveSysPrompt() {
  const name = document.getElementById('stSysPromptPick')?.value || '';
  const content = document.getElementById('stSysPromptEditor')?.value || '';
  const msg = document.getElementById('stSysPromptMsg');
  if (!name || name.startsWith('__')) { if (msg) msg.textContent = '请选择具体文件后再保存'; return; }
  try {
    await apiJson('/api/system-prompt/save', { method: 'POST', body: JSON.stringify({ name, content }) });
    if (msg) msg.textContent = `✓ 已保存：${name}`;
    toast('系统提示词已保存');
  } catch (e) { if (msg) msg.textContent = '✗ ' + e.message; }
}

async function stNewSysPrompt() {
  const name = await jvPrompt(I18n.text('新建提示词文件'),
    I18n.text('新提示词文件名（.txt 或 .md）：'), '我的提示词.txt', I18n.text('创建'));
  if (!name) return;
  try {
    await apiJson('/api/system-prompt/save', { method: 'POST', body: JSON.stringify({ name, content: '' }) });
    await stOpenSysPromptModal();
    const pick = document.getElementById('stSysPromptPick'); if (pick) pick.value = name;
    stLoadSysPromptForEdit();
    toast('已新建：' + name);
  } catch (e) { toast(e.message); }
}

async function stOpenSysPromptDir() {
  try {
    const res = await apiJson('/api/system-prompts');
    await apiJson('/api/open-folder', { method: 'POST', body: JSON.stringify({ path: res.dir }) });
  } catch (e) { toast(e.message); }
}

async function stRefreshSysPromptList() {
  await stOpenSysPromptModal();
  toast('列表已刷新');
}

function stUseSysPromptSelection() {
  const name = document.getElementById('stSysPromptPick')?.value || JV_DEFAULT_SYS_PROMPT;
  const sel = document.getElementById('stAiSysPrompt');
  if (sel) {
    const opts = stSysPromptOptions('自定义（文本框输入）');
    stFillSelect(sel, opts, opts.some(o => o.v === name) ? name : JV_DEFAULT_SYS_PROMPT);
  }
  if (name === '__custom__') window._stCustomSysPrompt = document.getElementById('stSysPromptEditor')?.value || '';
  stCloseSysPromptModal();
  toast('已选择系统提示词');
}

function stApplyLocalLlm(kind) {
  const base = document.getElementById('stAiBaseUrl');
  const key = document.getElementById('stAiKey');
  if (kind === 'ollama') {
    if (base) base.value = 'http://127.0.0.1:11434/v1';
    if (key) key.value = '';
    stSyncAiModelSelect('qwen2.5-vl');
  } else {
    if (base) base.value = 'http://127.0.0.1:8080/v1';
    if (key) key.value = '';
    stSyncAiModelSelect('local-model');
  }
  // Ollama 对齐预设以拿到 visionModels；llama.cpp 走自定义（无预设）。
  // 不能直接调 stApplyAiProvider()——它会用预设 baseUrl 覆盖刚填好的本地地址。
  const sel = document.getElementById('stAiProvider');
  const want = kind === 'ollama' ? 'ollama' : 'custom';
  if (sel && [...sel.options].some(o => o.value === want)) sel.value = want;
}

async function stSaveAiSettings() {
  try {
    const key = (document.getElementById('stAiKey')?.value || '').trim();
    await apiJson('/api/settings', {
      method: 'POST',
      body: JSON.stringify({
        llm_api_base: (document.getElementById('stAiBaseUrl')?.value || '').trim(),
        llm_api_key: key || null,
        llm_model: stGetAiModel(),
        llm_provider: (document.getElementById('stAiProvider')?.value || '').trim(),
        llm_media_mode: (document.getElementById('stAiMediaMode')?.value || 'off'),
        llm_system_prompt: stNormSys(document.getElementById('stAiSysPrompt')?.value),
        llm_custom_system_prompt: (window._stCustomSysPrompt || ''),
        llm_max_tokens: stMaxTokensInput()
      })
    });
    await loadStatus();
    const st = document.getElementById('stAiStatus');
    if (st) st.textContent = '✓ 接口设置已保存';
    toast('AI 接口设置已保存');
  } catch (e) { toast(e.message); }
}

async function stTestAiConn() {
  const btn = document.getElementById('stAiTestBtn');
  if (!btn) return;
  const orig = btn.textContent;
  btn.disabled = true; btn.textContent = '测试中…';
  try {
    const res = await apiJson('/api/llm/test', {
      method: 'POST',
      body: JSON.stringify({
        llm_api_base: (document.getElementById('stAiBaseUrl')?.value || '').trim(),
        llm_api_key: (document.getElementById('stAiKey')?.value || '').trim(),
        llm_model: stGetAiModel()
      })
    });
    const st = document.getElementById('stAiStatus');
    if (st) st.textContent = `✅ ${res.model || '连接成功'} ${res.latency_ms ? '(' + res.latency_ms + 'ms)' : ''}`;
  } catch (e) {
    const st = document.getElementById('stAiStatus');
    if (st) st.textContent = '❌ ' + e.message;
  } finally { btn.disabled = false; btn.textContent = orig; }
}

/* 弹窗内文本框独立历史：关闭窗口即清空，不跨会话保留。 */
const _stAiHist = {};
function stAiHistPush(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const h = (_stAiHist[id] ||= { past: [], future: [], last: el.value });
  if (h.last === el.value) return;
  h.past.push(h.last);
  if (h.past.length > 40) h.past.shift();
  h.future = [];
  h.last = el.value;
}
function stAiHistSet(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  const h = (_stAiHist[id] ||= { past: [], future: [], last: el.value });
  if (h.last !== value) { h.past.push(h.last); if (h.past.length > 40) h.past.shift(); }
  h.future = [];
  el.value = value;
  h.last = value;
}
function stAiHistKey(e, id) {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  const h = _stAiHist[id];
  if (!h) return;
  if (k === 'z' && !e.shiftKey && h.past.length) {
    e.preventDefault();
    e.stopPropagation();
    h.future.push(h.last);
    const v = h.past.pop();
    document.getElementById(id).value = v;
    h.last = v;
  } else if ((k === 'y' || (k === 'z' && e.shiftKey)) && h.future.length) {
    e.preventDefault();
    e.stopPropagation();
    h.past.push(h.last);
    const v = h.future.pop();
    document.getElementById(id).value = v;
    h.last = v;
  }
}
function stCloseAiExpand() {
  document.getElementById('stAiModal').classList.add('hidden');
  for (const id of Object.keys(_stAiHist)) delete _stAiHist[id];
}

async function stRunAiExpand() {
  const btn = document.getElementById('stAiRunBtn');
  const orig = btn.textContent;
  btn.disabled = true; btn.textContent = '强化中…';
  try {
    const raw = document.getElementById('stAiSource').value.trim();
    if (!raw) throw new Error('请先输入原始提示词');
    // 收集当前任务已选参考素材（对应主 UI 参考素材区的槽位内容）。
    let images = [], videos = [];
    const pageImage = document.getElementById('stPageImage')?.classList.contains('active');
    if (pageImage && typeof state !== 'undefined' && state.image?.refs?.length) {
      images = state.image.refs.map(x => x.path).filter(Boolean);
    } else if (typeof state !== 'undefined') {
      const v = state.video || {};
      if (v.submode === 'multiref') {
        images = (v.multiItems || []).filter(x => x.media_type === 'image').map(x => x.path).filter(Boolean);
        videos = (v.multiItems || []).filter(x => x.media_type === 'video').map(x => x.path).filter(Boolean);
      } else if (v.submode === 'fl2va') {
        images = [v.firstPath, v.lastPath].filter(Boolean);
      } else if (v.singlePath) {
        images = [v.singlePath];
      }
    }
    // 带素材时本地预检纯文本模型，避免白跑一趟拿到 1210。
    const mediaMode = (document.getElementById('stAiMediaMode')?.value || 'off');
    const curModel = stGetAiModel().toLowerCase();
    const textOnly = ['glm-4-flash','glm-4.5','glm-4.6','glm-4.7','deepseek','moonshot','qwen-plus','qwen-max','qwen-turbo','ernie','baichuan','step-','hunyuan','gpt-3.5','gpt-4.1-mini'];
    const hasVisuals = mediaMode !== 'off' && (images.length || videos.length);
    if (hasVisuals && textOnly.some(x => curModel.startsWith(x))) {
      throw new Error('当前模型是纯文本模型，不能看图。请换成视觉模型（智谱如 glm-4.6v-flash），或把素材上传设为「不上传」。');
    }
    const res = await apiJson('/api/polish-prompt', {
      method: 'POST',
      body: JSON.stringify({
        mode: pageImage ? 'image' : 'video_base', raw_text: raw,
        seconds: Number(document.getElementById('stSeconds')?.value || 5),
        window_beats: Math.max(1, document.querySelectorAll('#stTimeline .st-tl-block').length),
        system_prompt: stNormSys(document.getElementById('stAiSysPrompt')?.value),
        llm_max_tokens: stMaxTokensInput(),
        custom_system_prompt: window._stCustomSysPrompt || '',
        llm_media_mode: mediaMode,
        images, videos
      })
    });
    stAiHistSet('stAiResult', res.prompt || '');
    document.getElementById('stAiApplyBtn').disabled = !res.prompt;
    toast('AI 强化完成');
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; btn.textContent = orig; }
}

function stApplyAiExpand() {
  const v = document.getElementById('stAiResult').value;
  if (!v) return;
  if (_stAiFromExtend) {
    jvExSetPromptText(v);
    _stAiFromExtend = false;
    stCloseAiExpand();
    toast(window.I18n?.language === 'en' ? 'AI prompt applied' : 'AI 强化完成');
    return;
  }
  const pageImage = document.getElementById('stPageImage').classList.contains('active');
  const kind = pageImage ? 'image' : 'video';
  // 独立历史：把替换前的原文压栈，Ctrl+Z 可撤回到手动输入的内容。
  if (typeof rememberPrompt === 'function') rememberPrompt(kind, getPromptTextByKind(kind));
  const target = pageImage ? 'stImgPrompt' : 'stPrompt';
  const ta = document.getElementById(target);
  if (pageImage) {
    if (typeof syncImgField === 'function') syncImgField('prompt', v);
    else if (ta) ta.value = v;
  } else {
    // 写回打开强化时所在的视频片段（中途切镜也不影响）
    if ((state.video.activeShot || 0) !== _stAiTargetShot && typeof stSelectShot === 'function') {
      stSaveWorkbench?.(state.video.activeShot || 0);
      stSelectShot(_stAiTargetShot);
    }
    if (typeof stSetPromptText === 'function') stSetPromptText(v);
    else if (ta) ta.value = v;
    if (typeof stOnPrompt === 'function') stOnPrompt();
    stSaveWorkbench?.(_stAiTargetShot);
    stPersistWorkbench?.();
  }
  stCloseAiExpand();
  _stUndoArmed = true;
  toast('已应用到提示词（Ctrl+Z 可撤销）');
}

/* ---------- start generate: open preview window WITHOUT generating ---------- */
async function stStartGenerate(kind) {
  // 超分页的「开始生成」只走超分链路；任何误传都要在这里兜住，绝不进入视频/生图提交。
  if ((kind || task) === 'upscale') return stSubmitUpscaleTasks();
  const btn = event?.currentTarget;
  if (btn && btn.disabled) return;
  try {
    // 0) 开始前先把所有「显示分辨率已变、缓存文件未重做」的参考图一次性刷新到当前尺寸，
    //    确保送模型的缓存文件与格子显示的分辨率一致。
    if (kind === 'image') await stFlushStaleCaches('image');
    else if (kind !== 'swap') await stFlushStaleCaches('vid');
    // 1) 把工作台界面状态写入 payload 数据源。
    if (kind === 'swap') {
      if (typeof swSyncAll === 'function') swSyncAll();
    } else {
      stSyncSlotsToState();
      stOnSampling();
      // 旧临时工作流可能存着 audioMode='auto'；提交前归一，避免不经 syncVidField 的路径漏网。
      if (state.video.audioMode === 'auto') state.video.audioMode = 'generate';
    }
    if (kind === 'image' && typeof stSyncImage === 'function') stSyncImage();
    // 🔴 显式把本次目标页传给 payload 构建，绝不依赖可能残留的全局 task。
    //    视频页 CTA 与浮动工具条都会传入明确 kind；kind 缺省时用当前全局 task 兜底。
    const payload = buildTaskPayload(true, kind || task);

    // 2) Guard: swap 需素材；其它需提示词。
    if (kind === 'swap') {
      if (!state.swap.rolePath || !state.swap.vidPath) return toast(state.swap.engine === 'viggle_edit' ? '请先上传编辑参考图和待编辑原视频' : '请先上传角色参考图和原动作视频');
      if (state.swap.engine === 'viggle_edit' && !String(state.swap.customPrompt || '').trim()) return toast('请输入视频编辑指令');
    } else if (!String(payload.prompt || '').trim()) {
      // 提示词框可见但状态未同步时，以可见内容为准回填再校验。
      const visible = kind === 'image'
        ? document.getElementById('stImgPrompt')?.value
        : (typeof stPromptRichToText === 'function' ? stPromptRichToText() : document.getElementById('stPrompt')?.value);
      if (String(visible || '').trim()) {
        if (kind === 'image') syncImgField('prompt', visible);
        else syncVidField('prompt', visible);
        payload.prompt = String(visible);
      }
      if (!String(payload.prompt || '').trim()) return toast('请先输入提示词');
    }

    // 2.5) 生成后放大（链式放大）若选了模型但本机未安装，前端先行拦截并提示下载，
    //      与后端 resolve_chain_upscaler_spec 的 hard error 对齐，避免白跑一趟。
    if (typeof stUpscalerModelState === 'function') {
      const us = stUpscalerModelState();
      if (us.up && !us.installed) {
        toast('生成后放大所选模型未安装：请先到「模型管理 → 高清超分」下载，或将放大设为「不使用」。');
        if (btn) btn.disabled = false;
        return;
      }
    }

    // 2.6) *Latent 二采/放大所选上采样器若本机未安装，前端先行拦截（对齐后端 resolve_latent_upscale_spec）。
    if (typeof stLatentModelState === 'function') {
      const lm = stLatentModelState();
      if (lm.mode && !lm.installed) {
        toast(`Latent 放大所需模型「${lm.needName}」未安装：请先到「模型管理 → Latent 放大（二采）」下载，或将模式设为「关闭」。`);
        if (btn) btn.disabled = false;
        return;
      }
    }

    // 3) Mandatory self-check: prompt refs / model & acceleration / config & settings.
    if (!(await stRunSelfCheck(kind || 'video', payload))) return;

    await stSubmitPayload(payload, kind || 'video');
  } catch (err) {
    toast('提交生成失败：' + (err?.message || err));
    if (btn) { btn.disabled = false; }
  }
}

/* Submit a fully-built payload and open the standalone generation window. */
async function stSubmitPayload(payload, kind) {
  try {
    // 把当前完整工作流随生成请求落进作品 .meta.json，复用参数时可按「打开工作流」整体恢复。
    if (typeof wfSnapshot === 'function') payload.workflow = wfSnapshot();
    const endpoint = kind === 'swap' ? '/api/generate/swap' : (kind === 'image' ? '/api/generate/image' : '/api/generate/video');
    await apiJson(endpoint, { method: 'POST', body: JSON.stringify(payload) });
    // Hand task metadata to the standalone generation window via localStorage.
    try {
      localStorage.setItem('jv_gw_task', JSON.stringify({
        ts: Date.now(), kind, payload,
        pane: payload.pane || (kind === 'swap' ? (window.stSpCurPane || 'swap') : undefined),
        seconds: payload.seconds, aspect: payload.aspect, mp: payload.mp,
        submode: payload.video_submode || 'standard', mode: stRefMode
      }));
    } catch {}
    if (_stCurPage === 'swap') {
      // 其他玩法全部在本窗口完成生成与预览，不弹独立生成窗口
      startTaskWatch();
    } else {
      const url = location.pathname + '?preview=1';
      const w = window.open(url, 'jeekvision-preview', 'width=1600,height=900,menubar=no,toolbar=no,location=no');
      if (w) w.focus(); else toast('预览窗口被浏览器拦截，请允许弹窗');
    }
    window.__jvPendingSubmit = null;
    startTaskWatch();
    loadGallery();
  } catch (err) {
    toast('提交生成失败：' + (err?.message || err));
  }
}

/* ========== PRE-GENERATION SELF-CHECK ==========
   Collects three groups of issues before launch:
   1) prompt reference tags with no matching material, 2) model / acceleration usability,
   3) hardware config vs. current settings. Every launch must pass this gate. */
function scValidRefs(kind) {
  const out = { Picture: new Set(), Video: new Set(), Audio: new Set() };
  if (kind === 'swap') {
    if (state.swap.roleUrl) out.Picture.add(1);
    (state.swap.extraRefs || []).forEach((_, i) => out.Picture.add(i + 2));
    if (state.swap.vidUrl) out.Video.add(1);
  } else if (kind === 'image') {
    (state.image.refs || []).forEach((_, i) => out.Picture.add(i + 1));
  } else {
    // 与卡片编号、@ 菜单、下发 ref 统一走「含公共素材的视图排号」，
    // 否则有公共素材时提示词里的 <Picture 2> 会被误判为缺素材。
    (stAtMenuSource('image', 'shot') || []).forEach((_, i) => out.Picture.add(i + 1));
    (stAtMenuSource('video', 'shot') || []).forEach((_, i) => out.Video.add(i + 1));
    (stAtMenuSource('audio', 'shot') || []).forEach((_, i) => out.Audio.add(i + 1));
  }
  return out;
}
const SC_REF_RE = /<(Picture|Video|Audio)\s*(\d+)>/gi;
function scPromptRefIssues(kind, payload) {
  const text = kind === 'swap' ? (payload.custom_prompt || '') : (payload.prompt || '');
  if (!text) return [];
  const valid = scValidRefs(kind);
  const issues = [], seen = new Set();
  SC_REF_RE.lastIndex = 0;
  let m;
  while ((m = SC_REF_RE.exec(text)) !== null) {
    const tag = `${m[1]} ${m[2]}`;
    if (seen.has(tag)) continue;
    seen.add(tag);
    if (!valid[m[1]]?.has(Number(m[2]))) issues.push(tag);
  }
  return issues;
}
function scModelIssues(kind, payload) {
  const issues = [];
  const ckpt = payload.checkpoint || '';
  if (ckpt && ckpt !== 'auto') {
    const badCustom = (customAudit?.models || []).filter(x => !x.usable && (x.path === ckpt || x.filename === ckpt));
    if (badCustom.length) {
      const r = badCustom[0];
      issues.push({ severity: 'error', message: `模型「${ckpt.split(/[\\/]/).pop()}」结构审查未通过：${r.reason || '当前配置不可用'}` });
    }
  }
  const lora = payload.lora || '';
  if (lora && lora !== 'none') {
    const badLora = (customAudit?.models || []).filter(x => !x.usable && (x.path === lora || x.filename === lora));
    if (badLora.length) issues.push({ severity: 'error', message: `加速 LoRA「${lora.split(/[\\/]/).pop()}」审查未通过：${badLora[0].reason || '当前配置不可用'}` });
  }
  return issues;
}
function scConfigIssues(env) {
  const issues = [];
  if (env && !env.tela_exe_ok) issues.push({ severity: 'error', message: 'Tela 引擎程序缺失或路径错误，无法启动渲染' });
  if (env && !env.cublas_ok) issues.push({ severity: 'error', message: 'CUDA/cuBLAS 运行库不完整，GPU 推理会失败' });
  if (env && !env.ffmpeg_ok) issues.push({ severity: 'warn', message: 'FFmpeg 未就绪，出片后可能无法封装视频' });
  const d = env?.doctor || {};
  if (d.tela_caps && d.tela_caps.contract_ok === false) issues.push({ severity: 'error', message: '引擎与模型 ABI 契约不匹配' });
  return issues;
}
function scConflictGroup(c) {
  const id = (c.id || '').toLowerCase();
  return /ckpt|lora|dwd|quant|attn|vae|remake|role|adapter|codecopsd|nvfp4|w4a|special_adapter|lowbit/.test(id)
    ? 'model' : 'config';
}
let scPending = null;
// 永久忽略：只存「提示类」提醒的稳定签名（severity != error）；error 是继续生成会报错终止的硬阻断，不给忽略按钮。
const SC_IGNORE_KEY = 'jvSelfCheckIgnored';
function scIgnoreLoad() {
  try { const v = JSON.parse(localStorage.getItem(SC_IGNORE_KEY) || '[]'); return Array.isArray(v) ? v : []; }
  catch (_) { return []; }
}
function scIgnoreSave(list) {
  try { localStorage.setItem(SC_IGNORE_KEY, JSON.stringify(list)); } catch (_) {}
}
function scSig(it) {
  // 用「分组 + 严重级别 + 规范化文案」做签名，文案里的数字/空白不影响匹配。
  const norm = String(it.message || '').replace(/\d+(?:\.\d+)?/g, '#').replace(/\s+/g, ' ').trim();
  return `${it.group || ''}|${it.severity || ''}|${norm}`;
}
function scIgnorable(it) { return it.severity !== 'error'; }
function scFilterIgnored(groups) {
  const ignored = new Set(scIgnoreLoad());
  const out = {};
  for (const [g, arr] of Object.entries(groups)) {
    out[g] = arr.filter(it => {
      const withGroup = { ...it, group: g };
      return !scIgnorable(withGroup) || !ignored.has(scSig(withGroup));
    });
  }
  return out;
}
function scIgnoreOne(btn) {
  const sig = btn?.dataset?.sig || '';
  if (!sig) return;
  const list = scIgnoreLoad();
  if (!list.includes(sig)) { list.push(sig); scIgnoreSave(list); }
  // 从当前弹窗即时移除；error 项没有按钮，不会走到这里。
  btn.closest('.sc-item')?.remove();
  const box = document.getElementById('scGroups');
  if (box && !box.querySelector('.sc-item')) {
    // 全部提醒都被忽略了，等同「继续生成」。
    selfCheckContinue();
  }
}
function openSelfCheckModal(groups, meta) {
  scPending = { payload: meta.payload, kind: meta.kind };
  groups = scFilterIgnored(groups);
  const total = Object.values(groups).reduce((n, a) => n + a.length, 0);
  if (!total) {
    // 提醒全被永久忽略过：直接放行，不再弹窗。
    const p = scPending; scPending = null;
    if (p) stSubmitPayload(p.payload, p.kind);
    return;
  }
  const hasErr = Object.values(groups).some(a => a.some(x => x.severity === 'error'));
  document.getElementById('scTitle').textContent = hasErr
    ? I18n.text('生成前自检：发现阻断点')
    : I18n.text('生成前自检：发现提醒');
  document.getElementById('scSub').textContent = I18n.text(`共 ${total} 项，建议修改后再生成；如确认无误可直接继续`);
  const labels = { prompt: '提示词与参考素材', model: '模型与加速方案', config: '电脑配置与当前设置' };
  const box = document.getElementById('scGroups');
  box.innerHTML = Object.entries(groups).filter(([, arr]) => arr.length).map(([key, arr]) => {
    const rows = arr.map(it => {
      const err = it.severity === 'error';
      const info = it.severity === 'info';
      const cls = err ? 'err' : (info ? 'info' : 'warn');
      const ico = err ? '⛔' : (info ? 'ℹ' : '⚠');
      const canIgnore = scIgnorable(it);
      const sig = esc(scSig({ ...it, group: key }));
      const ignoreBtn = canIgnore
        ? `<button type="button" class="sc-ignore-btn" data-sig="${sig}" data-i18n-skip onclick="scIgnoreOne(this)" title="${esc(I18n.text('永久忽略此提醒，之后不再提示'))}">${esc(I18n.text('永久忽略'))}</button>`
        : '';
      return `<div class="sc-item ${cls}"><span class="sc-ico">${ico}</span><span class="sc-msg">${esc(I18n.text(it.message))}</span>${ignoreBtn}</div>`;
    }).join('');
    return `<div class="sc-group"><div class="sc-group-h"><span>${esc(I18n.text(labels[key]))}</span><span class="sc-n">${arr.length} ${esc(I18n.text('项'))}</span></div><div class="sc-group-b">${rows}</div></div>`;
  }).join('');
  openModal('selfCheckModal');
}
function selfCheckBack() {
  scPending = null;
  closeModal('selfCheckModal');
}
function selfCheckContinue() {
  closeModal('selfCheckModal');
  const p = scPending; scPending = null;
  if (p) stSubmitPayload(p.payload, p.kind);
}
