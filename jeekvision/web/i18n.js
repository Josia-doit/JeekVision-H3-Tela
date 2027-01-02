/* Presentation-only localization. Never pass configuration or generation inputs here. */
(() => {
  'use strict';
  const storageKey = 'tela.ui.language';
  const languages = { 'zh-CN': '中文', en: 'English' };
  const han = /[\u3400-\u9fff]+/g;
  const attributes = ['title', 'placeholder', 'data-placeholder', 'aria-label', 'alt', 'label', 'data-tip'];
  const excluded = 'script,style,[data-i18n-skip],[contenteditable="true"],#pCliOut,#hudPre';
  const records = new WeakMap();
  const missing = new Set();
  let language = 'zh-CN';
  let dictionaries = {};
  let messagePatterns = {};
  let observer;
  const protectedValues = new Map();
  const protectedTokens = new Map();
  function protect(value) {
    value = String(value ?? '');
    if (protectedTokens.has(value)) return protectedTokens.get(value);
    const token = `\ue000${protectedValues.size}\ue001`;
    protectedValues.set(token, value);
    protectedTokens.set(value, token);
    return token;
  }
  function restore(value) {
    return value.replace(/\ue000\d+\ue001/g, token => protectedValues.get(token) ?? token);
  }
  try {
    const saved = localStorage.getItem(storageKey);
    if (Object.hasOwn(languages, saved)) language = saved;
  } catch { /* Storage may be disabled; switching still works for this session. */ }

  function text(source, strict) {
    if (typeof source !== 'string') return source;
    if (language === 'zh-CN') return restore(source);
    const dictionary = dictionaries[language] || {};
    const trimmed = source.trim();
    if (Object.hasOwn(dictionary, trimmed)) return restore(source.replace(trimmed, dictionary[trimmed]));
    // Inside text-frozen containers only whole-string dictionary hits are safe:
    // partial matching would corrupt dynamic data such as work names.
    if (strict) return source;
    // File paths and filenames are data, even when they contain Chinese UI words.
    const saved = [];
    source = source.replace(/(?:[A-Za-z]:[\\/]|https?:\/\/)[^\s<>"'）)]+|[^\s<>"'\\/]+\.(?:safetensors|gguf|json|png|jpg|jpeg|webp|mp4|mov|mkv|wav|mp3|flac|m4a|ogg)\b/gi,
      value => { saved.push(value); return `\ue002${saved.length - 1}\ue003`; });
    // Prefer complete contextual messages, including when surrounded by icons or punctuation.
    const pattern = messagePatterns[language];
    if (pattern) source = source.replace(pattern, message => dictionary[message]);
    // Technical terms, numbers and model identifiers stay intact between translated clauses.
    return restore(source.replace(han, phrase => {
      if (Object.hasOwn(dictionary, phrase)) return ` ${dictionary[phrase]} `;
      missing.add(phrase);
      return phrase;
    }).replace(/，/g, ', ').replace(/。/g, '. ').replace(/：/g, ': ')
      .replace(/；/g, '; ').replace(/！/g, '!').replace(/？/g, '?')
      .replace(/[（「『]/g, '(').replace(/[）」』]/g, ')')
      .replace(/、/g, ', ').replace(/[^\S\r\n]+/g, ' ')
      .replace(/ +([,.;:!?)])/g, '$1').replace(/([(]) +/g, '$1')
      .replace(/^ | $/g, '')).replace(/\ue002(\d+)\ue003/g, (_, index) => saved[index]);
  }

  function update(node, key, read, write, strict) {
    const current = read();
    let slots = records.get(node);
    if (!slots) { slots = {}; records.set(node, slots); }
    let entry = slots[key];
    if (!entry || current !== entry.rendered) entry = { source: current };
    entry.rendered = text(entry.source, strict);
    slots[key] = entry;
    if (current !== entry.rendered) write(entry.rendered);
  }

  function visit(root, textFrozen) {
    if (root.nodeType === 3) {
      const key = root.parentElement?.getAttribute('data-i18n-key');
      if (key) {
        const val = dictionaries[language]?.[key];
        if (val) root.nodeValue = val;
      } else if (!textFrozen && !root.parentElement?.closest(excluded + ',textarea')) {
        update(root, 'text', () => root.nodeValue, v => { root.nodeValue = v; });
      }
      return;
    }
    if (root.nodeType !== 1) return;
    // Skip containers freeze their dynamic text (works names, prompts), but their
    // descendants' tooltips/aria-labels are static UI and must still localize.
    const freeze = textFrozen || root.matches(excluded);
    // One tooltip source only: move native title into the styled tooltip channel.
    if (root.hasAttribute('title')) {
      if (!root.hasAttribute('data-tip')) root.setAttribute('data-tip', root.getAttribute('title'));
      root.removeAttribute('title');
    }
    for (const attr of attributes) {
      if (root.hasAttribute(attr)) {
        update(root, attr, () => root.getAttribute(attr), v => root.setAttribute(attr, v), freeze);
      }
    }
    // Template contents are inert and must retain their Chinese source for later cloning.
    if (root.tagName !== 'TEXTAREA' && root.tagName !== 'TEMPLATE') {
      for (const child of root.childNodes) visit(child, freeze);
    }
  }

  function observe() {
    observer.observe(document.body, { subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: attributes });
  }

  function refresh() {
    observer?.disconnect();
    visit(document.body);
    document.documentElement.lang = language;
    document.title = (window.JVMeta && JVMeta.getVersion())
      ? JVMeta.documentTitle()
      : (dictionaries[language]?.['brand.title'] || '吉客视界');
    document.querySelectorAll('[data-language]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.language === language));
    });
    if (observer) observe();
  }

  function setLanguage(next) {
    if (!Object.hasOwn(languages, next)) return;
    language = next;
    try { localStorage.setItem(storageKey, language); } catch { /* Session-only fallback. */ }
    refresh();
    // JS-managed labels marked [data-i18n-skip] are not touched by refresh();
    // give hosts a stable hook to re-render those after a language switch.
    document.dispatchEvent(new CustomEvent('i18n:change', { detail: { language } }));
  }

  // Exact semantic-key lookup. All dynamic UI text (tooltips, option hints,
  // buttons) is authored as I18n.t('key') so switching language is a pure
  // dictionary swap with no machine translation of source strings.
  // Missing keys fall back to zh-CN, then to the key itself (never leaks a
  // hardcoded translation from program code).
  function t(key, vars) {
    const dict = dictionaries[language] || {};
    const base = dictionaries['zh-CN'] || {};
    let out = Object.hasOwn(dict, key) ? dict[key]
      : (Object.hasOwn(base, key) ? base[key] : key);
    if (out == null) out = key;
    if (vars) for (const [k, v] of Object.entries(vars)) out = out.split('{' + k + '}').join(String(v));
    return out;
  }

  // Original (zh) source of an attribute, before runtime translation.
  function sourceAttr(element, attr) {
    return records.get(element)?.[attr]?.source ?? element.getAttribute(attr);
  }

  // Read source labels before temporarily replacing a button's label during asynchronous work.
  function sourceText(element) {
    return [...element.childNodes].map(node =>
      records.get(node)?.text?.source ?? node.textContent).join('');
  }
  function taskText(value) {
    return /\[(?:PROMPT UTF-8|CMD|ENV)\]/.test(value || '') ? protect(value) : value;
  }

  const ready = Promise.all(Object.keys(languages).map(async locale => {
    const response = await fetch(`/static/locales/${locale}.json?v=${Date.now()}`);
    if (!response.ok) throw new Error(`Could not load ${locale} translations`);
    dictionaries[locale] = await response.json();
    const messages = Object.keys(dictionaries[locale]).filter(key => /[\u3400-\u9fff]/.test(key) && /[^\u3400-\u9fff]/.test(key));
    messages.sort((a, b) => b.length - a.length);
    if (messages.length) messagePatterns[locale] = new RegExp(messages.map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
  })).catch(error => {
    console.error(error);
    language = 'zh-CN';
  });

  window.I18n = { ready, text, t, protect, restore, taskText, setLanguage, sourceText, sourceAttr, refresh, missing,
    get language() { return language; } };
  document.addEventListener('DOMContentLoaded', async () => {
    await ready;
    observer = new MutationObserver(changes => {
      observer.disconnect();
      // Only inspect changed subtrees, not the whole application on every log update.
      const roots = new Set();
      for (const change of changes) {
        if (change.type === 'childList') change.addedNodes.forEach(node => roots.add(node));
        else roots.add(change.target);
      }
      // Pass only the node: forEach would leak the array index as `textFrozen`,
      // freezing text nodes whenever more than one mutation arrives in a batch.
      roots.forEach(node => visit(node));
      observe();
    });
    refresh();
  });
})();
