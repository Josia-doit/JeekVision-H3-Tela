/* JeekVision 共享元数据层：版本号等通用字段的语义单一来源。
 *
 * 后端 /api/status 返回 version 后调用 JVMeta.setVersion(v)，
 * 所有带 data-jv-version / data-jv-version-prefix 的节点与 document.title
 * 统一刷新；页面内不再散落硬编码版本号。
 *  - data-jv-version          节点文本 = 纯版本号（如 0.2.0）
 *  - data-jv-version-prefix="v"  节点文本 = 前缀 + 版本号（如 v0.2.0）
 */
window.JVMeta = (function () {
  'use strict';
  let version = '';

  function documentTitle() {
    const brand = (window.I18n && typeof I18n.t === 'function')
      ? (I18n.t('brand.title') || '') : '';
    return brand ? (brand + (version ? ' v' + version : '')) : document.title;
  }

  function setVersion(v) {
    if (!v || typeof v !== 'string') return;
    const next = v.trim();
    if (!next || next === version) return;
    version = next;
    document.querySelectorAll('[data-jv-version]').forEach(el => { el.textContent = version; });
    document.querySelectorAll('[data-jv-version-prefix]').forEach(el => {
      const prefix = el.getAttribute('data-jv-version-prefix') || '';
      el.textContent = prefix + version;
    });
    document.title = documentTitle();
  }

  function getVersion() { return version; }

  return { setVersion, getVersion, documentTitle };
})();
