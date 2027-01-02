/* JeekVision 模块模板注册表：版式相同的模块共用一份主模板，改一次全站同步。
 *
 * 用法：
 *   JVTemplates.register('myCard', ({ title, body }) => `<div class="st-card">...</div>`);
 *   const html = JVTemplates.render('myCard', { title: '标题', body: '内容' });
 *   // 静态节点也可声明模板，调用 JVTemplates.sync() 自动按最新主模板重渲染：
 *   // <div data-jv-template="myCard" data-jv-template-data='{"title":"..."}'></div>
 */
window.JVTemplates = (function () {
  'use strict';
  const registry = Object.create(null);

  function register(name, renderFn) {
    if (!name || typeof renderFn !== 'function') return false;
    registry[name] = renderFn;
    return true;
  }

  function render(name, data) {
    const fn = registry[name];
    if (!fn) throw new Error('[JVTemplates] 未注册模板: ' + name);
    return fn(data || {});
  }

  function has(name) { return Object.prototype.hasOwnProperty.call(registry, name); }
  function names() { return Object.keys(registry); }

  function sync(root) {
    const scope = root || document;
    scope.querySelectorAll('[data-jv-template]').forEach(el => {
      let data = {};
      try { data = JSON.parse(el.getAttribute('data-jv-template-data') || '{}'); } catch (e) {}
      el.outerHTML = render(el.getAttribute('data-jv-template'), data);
    });
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* 主模板 1：工作台通用卡片（.st-card / .st-card-hd / .st-card-bd） */
  register('stCard', function ({ title = '', hint = '', body = '', cls = '', tight = false }) {
    const hintHtml = hint ? `<span class="st-hint">${esc(hint)}</span>` : '';
    return `<div class="st-card${cls ? ' ' + esc(cls) : ''}">`
      + (title ? `<div class="st-card-hd"><span>${esc(title)}</span>${hintHtml}</div>` : '')
      + `<div class="st-card-bd${tight ? ' tight' : ''}">${body}</div></div>`;
  });

  /* 主模板 2：通用字段（label + 控件 + 提示） */
  register('stField', function ({ label = '', control = '', tip = '', cls = '' }) {
    const tipHtml = tip ? ` data-tip="${esc(tip)}"` : '';
    const lblHtml = label ? `<span class="lbl"${tipHtml}>${esc(label)}</span>` : '';
    return `<div class="st-field${cls ? ' ' + esc(cls) : ''}">${lblHtml}${control}</div>`;
  });

  /* 主模板 3：设置面板色板按钮（theme.js 动态皮肤使用同一版式） */
  register('paletteButton', function ({ id = '', name = '', active = false }) {
    return `<button type="button" class="st-btn${active ? ' primary' : ''}"`
      + ` data-set-palette="${esc(id)}" data-i18n-skip`
      + ` onclick="stSetPalette('${esc(id)}')">${esc(name)}</button>`;
  });

  return { register, render, has, names, sync, esc };
})();
