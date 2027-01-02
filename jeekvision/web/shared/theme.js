/* JeekVision 主题皮肤接口：在内置色板（vivid / ocean / sunset）之外，
 * 允许任何代码在启动时注入自定义全站色板。
 *
 * 用法（任意时机，建议 DOMContentLoaded 前）：
 *   JVTheme.registerPalette({
 *     id: 'mint',                       // 唯一 ID，写入 html[data-palette="mint"]
 *     name: { zh: '薄荷绿', en: 'Mint green' },
 *     light: { '--bg': '#F2FBF6', ... },   // 亮色变量覆盖集
 *     dark:  { '--bg': '#0E1B14', ... },   // 暗色变量覆盖集（可选）
 *   });
 * 注册后动态生成 <style> 作用域规则并加入设置面板「外观主题」按钮组，
 * 与明暗主题正交组合，localStorage 持久化与内置色板完全一致。
 */
window.JVTheme = (function () {
  'use strict';
  const BUILTIN = [
    { id: 'vivid',  name: { zh: '各页独立', en: 'Per-page' },   builtin: true },
    { id: 'ocean',  name: { zh: '海洋蓝',   en: 'Ocean blue' }, builtin: true },
    { id: 'sunset', name: { zh: '日落橙',   en: 'Sunset orange' }, builtin: true },
  ];
  const custom = [];

  function currentLang() {
    return (window.I18n && I18n.language) || 'zh-CN';
  }

  function nameOf(def) {
    const lang = currentLang();
    return (def.name && (def.name[lang] || def.name.zh)) || def.id;
  }

  function varsToCss(vars) {
    return Object.entries(vars || {})
      .map(([k, v]) => `${k}:${v};`).join('');
  }

  function renderCustomButtons() {
    const box = document.getElementById('setPaletteCustom');
    if (!box || !custom.length) return;
    box.innerHTML = '';
    custom.forEach(def => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'st-btn';
      btn.setAttribute('data-set-palette', def.id);
      btn.setAttribute('data-i18n-skip', '');
      btn.textContent = nameOf(def);
      btn.onclick = () => window.stSetPalette && stSetPalette(def.id);
      box.appendChild(btn);
    });
    // 新按钮要与当前选中态同步
    if (typeof window.stApplyPalette === 'function') {
      stApplyPalette(document.documentElement.dataset.palette || 'vivid');
    }
  }

  function registerPalette(def) {
    if (!def || !def.id || typeof def.id !== 'string') return false;
    if (/[^a-z0-9_-]/i.test(def.id)) return false;
    if (all().some(p => p.id === def.id)) return false;
    const style = document.createElement('style');
    style.id = 'jv-palette-' + def.id;
    const lightVars = varsToCss(def.light);
    const darkVars = varsToCss(def.dark);
    style.textContent =
      (lightVars ? `html[data-palette="${def.id}"]{${lightVars}}` : '')
      + (darkVars ? `\nhtml[data-theme="dark"][data-palette="${def.id}"]{${darkVars}}` : '');
    document.head.appendChild(style);
    custom.push(def);
    renderCustomButtons();
    return true;
  }

  function all() { return BUILTIN.concat(custom); }

  function isValid(id) { return all().some(p => p.id === id); }

  document.addEventListener('i18n:change', renderCustomButtons);
  document.addEventListener('DOMContentLoaded', renderCustomButtons);

  return { registerPalette, all, isValid, nameOf };
})();

/* 接口示范：薄荷绿皮肤经 registerPalette 注入（与内置色板同一条链路），
 * 证明自定义皮肤机制可用；后续皮肤包/用户自定义都走这一入口。 */
window.JVTheme.registerPalette({
  id: 'mint',
  name: { zh: '薄荷绿', en: 'Mint green' },
  light: {
    '--bg': '#F2FBF6', '--surface': '#FFFFFF', '--soft': '#E6F7EE',
    '--line': '#CFEBDD', '--line-hover': '#86D8AC',
    '--ink': '#12301F', '--ink-2': '#4A6B58', '--ink-3': '#7FA190',
    '--stripe': '#F7FDFA',
    '--purple': '#059669', '--blue': '#059669', '--blue-h': '#047857',
    '--blue-s': '#D9F5E7', '--blue-l': '#A7E8C9',
    '--grp-dit': '#059669', '--grp-dit-s': '#D9F5E7',
    '--sw-accent-rgb': '5, 150, 105', '--sw-shadow-rgb': '18, 48, 31',
    '--sh-sm': '0 1px 2px rgba(5, 150, 105, 0.06)',
    '--sh': '0 4px 20px rgba(5, 150, 105, 0.08)',
  },
  dark: {
    '--bg': '#0E1B14', '--surface': '#14261C', '--soft': '#1C3628',
    '--line': '#2B4A39', '--line-hover': '#4E8A67',
    '--ink': '#EAF7F0', '--ink-2': '#B8D9C8', '--ink-3': '#8AAE9C',
    '--stripe': '#11231A',
    '--purple': '#34D399', '--blue': '#34D399', '--blue-h': '#6EE7B7',
    '--blue-s': '#16342A', '--blue-l': '#245C48',
    '--grp-dit': '#34D399', '--grp-dit-s': '#16342A',
    '--sw-accent-rgb': '52, 211, 153', '--sw-shadow-rgb': '14, 27, 20',
  },
});
