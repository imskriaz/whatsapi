/* WhatsApi i18n engine — dictionary-based DOM translation overlay.
 *
 * Design: English is the source language. Dictionaries map exact English
 * strings (and `{param}`-templated strings) to translations. A debounced
 * MutationObserver + text-node walker translates EVERYTHING rendered into
 * the DOM (static HTML and JS-generated views alike) without touching the
 * 40k lines of view code. Message bodies carry skip-classes so user content
 * is never rewritten. Missing translations fall back to English transparently.
 *
 * Usage:
 *   I18N.t('Sign in')                     -> 'Iniciar sesión' (es) | 'Sign in' (en/missing)
 *   I18N.t('{n} unread', { n: 3 })        -> '3 no leídas'
 *   I18N.setLang('ar')                    -> persists + reload (dir=rtl applied)
 */
(function () {
  'use strict';

  const LANGS = [
    { code: 'en', name: 'English', native: 'English', rtl: false },
    { code: 'es', name: 'Spanish', native: 'Español', rtl: false },
    { code: 'pt', name: 'Portuguese', native: 'Português (Brasil)', rtl: false },
    { code: 'fr', name: 'French', native: 'Français', rtl: false },
    { code: 'de', name: 'German', native: 'Deutsch', rtl: false },
    { code: 'ru', name: 'Russian', native: 'Русский', rtl: false },
    { code: 'hi', name: 'Hindi', native: 'हिन्दी', rtl: false },
    { code: 'bn', name: 'Bengali', native: 'বাংলা', rtl: false },
    { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia', rtl: false },
    { code: 'ar', name: 'Arabic', native: 'العربية', rtl: true },
  ];
  const LANG_BY_CODE = new Map(LANGS.map((l) => [l.code, l]));
  const STORE_KEY = 'wa_lang';
  const PREFS_KEY = 'saas_prefs';
  const TRANSLATABLE_ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'data-title', 'data-placeholder'];
  /* User-authored content is never translated: */
  const SKIP_SELECTOR = '[data-no-i18n], .message-text, .message-quoted-text, .chat-item-preview, .msg-caption, .status-caption, .event-desc';

  function readStoredLang() {
    try {
      const urlLang = new URLSearchParams(location.search).get('lang');
      if (urlLang && LANG_BY_CODE.has(urlLang)) return urlLang;
    } catch {}
    try {
      const stored = localStorage.getItem(STORE_KEY);
      if (stored && LANG_BY_CODE.has(stored)) return stored;
    } catch {}
    try {
      const prefsRaw = localStorage.getItem(PREFS_KEY);
      const prefs = prefsRaw ? JSON.parse(prefsRaw) : null;
      if (prefs && prefs.language && LANG_BY_CODE.has(prefs.language)) return prefs.language;
    } catch {}
    const nav = String(navigator.language || navigator.userLanguage || '').toLowerCase();
    const base = nav.split('-')[0];
    if (LANG_BY_CODE.has(base)) return base;
    if (base === 'pt') return 'pt';
    return 'en';
  }

  const state = {
    lang: readStoredLang(),
    dict: null,          // EN -> translation
    templates: [],       // {re, key, out} for parameterized strings
    ready: false,
    observer: null,
    pending: false,
  };

  function locale() {
    const map = { en: 'en', es: 'es', pt: 'pt-BR', fr: 'fr', de: 'de', ru: 'ru', hi: 'hi', bn: 'bn', id: 'id', ar: 'ar' };
    return map[state.lang] || 'en';
  }

  function applyDocumentDirection() {
    const def = LANG_BY_CODE.get(state.lang);
    document.documentElement.lang = state.lang;
    document.documentElement.dir = def && def.rtl ? 'rtl' : 'ltr';
  }

  function escapeRe(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function buildTemplates(dict) {
    const templates = [];
    for (const [key, out] of Object.entries(dict || {})) {
      if (!key.includes('{') || !key.includes('}')) continue;
      const placeholders = [...key.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      if (!placeholders.length) continue;
      const pattern = '^' + escapeRe(key).replace(/\\\{(\w+)\\\}/g, () => '(.+?)') + '$';
      try {
        templates.push({ re: new RegExp(pattern), vars: placeholders, out: String(out) });
      } catch {}
      if (templates.length > 120) break;
    }
    return templates;
  }

  function interpolate(template, params) {
    return String(template).replace(/\{(\w+)\}/g, (m, name) => (params && Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m));
  }

  function t(text, params) {
    const key = String(text == null ? '' : text);
    if (!key) return key;
    if (state.dict) {
      const direct = state.dict[key];
      if (direct != null) return params ? interpolate(direct, params) : direct;
    }
    if (params) return interpolate(key, params);
    return key;
  }

  function translateRenderedText(text) {
    const trimmed = text.trim();
    if (!trimmed) return null;
    let out = state.dict ? state.dict[trimmed] : undefined;
    if (out != null) return out;
    if (state.templates.length && trimmed.length < 160) {
      for (const tpl of state.templates) {
        const m = trimmed.match(tpl.re);
        if (m) {
          const params = {};
          tpl.vars.forEach((name, i) => { params[name] = m[i + 1]; });
          return interpolate(tpl.out, params);
        }
      }
    }
    return null;
  }

  function translateTree(root) {
    if (!root || !state.dict) return;
    applyDocumentDirection();
    /* text nodes */
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
        if (parent.tagName === 'SCRIPT' || parent.tagName === 'STYLE') return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let node;
    let touched = 0;
    while ((node = walker.nextNode())) {
      const value = node.nodeValue;
      const translated = translateRenderedText(value);
      if (translated != null && translated !== value.trim()) {
        const lead = value.match(/^\s*/)[0];
        const trail = value.match(/\s*$/)[0];
        node.nodeValue = lead + translated + trail;
        touched++;
      }
    }
    /* attributes */
    const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (const el of all) {
      if (el.closest(SKIP_SELECTOR)) continue;
      for (const attr of TRANSLATABLE_ATTRS) {
        const value = el.getAttribute(attr);
        if (!value || !value.trim()) continue;
        const translated = translateRenderedText(value);
        if (translated != null && translated !== value.trim()) el.setAttribute(attr, translated);
      }
    }
    return touched;
  }

  let flushTimer = null;
  function scheduleTranslation() {
    if (state.pending) return;
    state.pending = true;
    flushTimer = setTimeout(() => {
      state.pending = false;
      try { translateTree(document.body); } catch {}
    }, 120);
  }

  function startObserver() {
    if (state.observer || !document.body || typeof MutationObserver === 'undefined') return;
    state.observer = new MutationObserver((mutations) => {
      let relevant = false;
      for (const m of mutations) {
        if (m.type === 'childList' && m.addedNodes.length) { relevant = true; break; }
        if (m.type === 'attributes' && TRANSLATABLE_ATTRS.includes(m.attributeName)) { relevant = true; break; }
      }
      if (relevant) scheduleTranslation();
    });
    state.observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: TRANSLATABLE_ATTRS,
    });
  }

  function persistLang(lang) {
    try { localStorage.setItem(STORE_KEY, lang); } catch {}
    try {
      const prefsRaw = localStorage.getItem(PREFS_KEY);
      const prefs = prefsRaw ? JSON.parse(prefsRaw) : {};
      prefs.language = lang;
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {}
  }

  function setLang(lang, { reload = true } = {}) {
    if (!LANG_BY_CODE.has(lang)) return false;
    persistLang(lang);
    if (!reload) {
      state.lang = lang;
      loadDictionary().then(() => { translateTree(document.body); });
      return true;
    }
    const url = new URL(location.href);
    url.searchParams.set('lang', lang);
    location.href = url.toString();
    return true;
  }

  function loadDictionary() {
    if (state.lang === 'en') {
      state.dict = {};
      state.templates = [];
      state.ready = true;
      applyDocumentDirection();
      return Promise.resolve();
    }
    return fetch('/i18n/' + state.lang + '.json', { cache: 'no-cache' })
      .then((response) => (response.ok ? response.json() : {}))
      .then((dict) => {
        state.dict = dict || {};
        state.templates = buildTemplates(state.dict);
        state.ready = true;
        applyDocumentDirection();
      })
      .catch(() => {
        state.dict = {};
        state.templates = [];
        state.ready = true;
      });
  }

  function localizedNumber(value, options) {
    try {
      return new Intl.NumberFormat(locale(), options).format(value);
    } catch {
      return String(value);
    }
  }

  function localizedDate(value, options) {
    try {
      return new Intl.DateTimeFormat(locale(), options).format(value instanceof Date ? value : new Date(value));
    } catch {
      return String(value);
    }
  }

  const I18N = {
    t,
    get lang() { return state.lang; },
    get ready() { return state.ready; },
    get rtl() { const def = LANG_BY_CODE.get(state.lang); return !!(def && def.rtl); },
    langs: LANGS,
    locale,
    setLang,
    translateTree,
    scheduleTranslation,
    localizedNumber,
    localizedDate,
    number: localizedNumber,
    date: localizedDate,
    init() { return loadDictionary().then(() => { translateTree(document.body); startObserver(); }); },
  };

  window.I18N = I18N;

  /* Auto-boot: translate as soon as the DOM is ready. */
  function boot() {
    applyDocumentDirection();
    I18N.init();
    document.addEventListener('DOMContentLoaded', () => {
      translateTree(document.body);
      startObserver();
    });
    if (document.readyState === 'interactive' || document.readyState === 'complete') {
      translateTree(document.body);
      startObserver();
    }
  }
  boot();
})();
