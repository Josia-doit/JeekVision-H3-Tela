/* 环境检测补齐按钮与筛选：必备依赖 / 全部依赖（含可选 WebView2） */
function envCheckRepairButtons(requiredMissing, optionalMissing) {
  const t = k => (window.I18n?.t ? I18n.t(k) : k);
  const btn = (cls, key, fn) =>
    `<button class="btn ${cls} btn-sm" onclick="${fn}">🔧 ${t(key)}</button>`;
  if (requiredMissing > 0 && optionalMissing > 0) {
    return btn('btn-primary', 'envCheck.fixRequired', 'envRepairFromCheck(false)') +
           btn('', 'envCheck.fixAll', 'envRepairFromCheck(true)');
  }
  if (requiredMissing > 0) {
    return btn('btn-primary', 'envCheck.fixRequired', 'envRepairFromCheck(false)');
  }
  if (optionalMissing > 0) {
    return btn('btn-primary', 'envCheck.fixAll', 'envRepairFromCheck(true)') +
           `<button class="btn btn-sm" onclick="closeEnvCheckModal()">${t('envCheck.gotIt')}</button>`;
  }
  return `<button class="btn btn-primary btn-sm" onclick="closeEnvCheckModal()">✅ ${t('envCheck.gotIt')}</button>`;
}

function envCheckRepairItems(includeOptional) {
  return includeOptional ? envCheckItems : envCheckItems.filter(x => !x.optional);
}
