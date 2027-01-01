'use strict';
/* NovelReader 前端：原生 JS，无构建步骤。 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const IC = {
  sun: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
  moon: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  cloud: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>',
  folder: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
  search: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
  bookOpen: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>',
  close: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  ext: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  edit: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>',
  trash: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>',
  upload: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
  copy: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>',
  sparkles: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/></svg>',
  alert: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>',
  check: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  chev: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
  plus: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
  download: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
  more: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>',
};

const SITE_KIND_BADGE = { '正版原站': 'accent', '资源站': 'warn', '电子书库': 'ok', '书评社区': '' };

async function api(url, opts = {}) {
  const init = { method: opts.method || (opts.body !== undefined || opts.raw ? 'POST' : 'GET'), headers: { 'X-NovelReader': '1' }, keepalive: !!opts.keepalive };
  if (opts.signal) init.signal = opts.signal;
  if (opts.raw) {
    init.body = opts.raw;
    init.headers['Content-Type'] = 'application/octet-stream';
    Object.assign(init.headers, opts.headers || {});
  } else if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body);
    init.headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, init);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    const msg = (data && data.error) || res.statusText;
    if (res.status === 401 && data && data.authRequired) {
      showAuthGate(msg);
      throw Object.assign(new Error(msg), { status: res.status, data });
    }
    if (res.status === 404 && msg === '未知接口') {
      throw Object.assign(new Error('后台服务版本不匹配，请重启 NovelReader 后重试'), { status: res.status, data });
    }
    throw Object.assign(new Error(msg), { status: res.status, data });
  }
  return data;
}

let toastTimer;
function toast(msg, isErr) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  if (typeof t.showPopover === 'function') {
    try {
      if (t.matches(':popover-open')) t.hidePopover();
      t.showPopover();
    } catch { /* fallback to fixed z-index */ }
  }
  t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.className = '';
    if (typeof t.hidePopover === 'function') {
      try { if (t.matches(':popover-open')) t.hidePopover(); } catch {}
    }
  }, isErr ? 5200 : 2800);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { if (e && e.name === 'AbortError') return; console.error(e); toast(e.message, true); } };

function scrollWithinContainer(el, { block = 'center', behavior = 'smooth', offset = 16 } = {}) {
  if (!el) return;
  let box = el.parentElement;
  while (box && box !== document.body && box !== document.documentElement) {
    const oy = getComputedStyle(box).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && box.scrollHeight > box.clientHeight + 1) break;
    box = box.parentElement;
  }
  if (!box || box === document.body || box === document.documentElement) return;
  const bRect = box.getBoundingClientRect();
  const eRect = el.getBoundingClientRect();
  const relTop = eRect.top - bRect.top + box.scrollTop;
  let top = relTop - offset;
  if (block === 'center') top = relTop - (box.clientHeight - eRect.height) / 2;
  else if (block === 'nearest') {
    if (eRect.top >= bRect.top && eRect.bottom <= bRect.bottom) return;
    top = eRect.top < bRect.top ? relTop - offset : relTop - box.clientHeight + eRect.height + offset;
  }
  top = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, top));
  box.scrollTo({ top, behavior });
}

function openSettingsSection(selector, block = 'start') {
  switchView('settings');
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const target = $(selector);
      if (!target) return;
      scrollWithinContainer(target, { block, behavior: 'auto', offset: 20 });
      target.classList.remove('highlight-pulse');
      void target.offsetWidth;
      target.classList.add('highlight-pulse');
    });
  });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

const S = {
  settings: {}, dataDir: '', hasSample: false, bootId: '', appUpdate: null,
  lib: null, books: [], findings: [], sites: [], progress: {}, git: null,
  view: 'library', selBook: null, selFind: null, tag: null, filter: 'all', bookSort: 'recent', siteKind: 'all',
  siteMode: 'discover', discoverSiteId: '', discoverLoading: false, discoverResults: [], discoverStatuses: [], discoverTouched: false,
  discoverSeq: 0, discoverCtrl: null, previewSeq: 0, previewCtrl: null,
  discoverFilter: 'all', discoverSort: 'default', discoverStatusOpen: false, siteManageQuery: '',
  siteChecks: {}, siteChecking: false, siteCheckStop: false, siteCheckMsg: '',
  exploreCats: {}, exploreActive: null, exploreExpanded: false, exploreFilter: '', detectingExploreId: '',
  newKeys: new Set(), knownKeys: null,
  reader: null, prompt: {}, aiAsking: false, aiAskCtrl: null, aiSummary: {}, aiError: {}, quickFindDraft: { query: '', genre: '', platform: '' },
  aiModels: [], aiModelsSig: '', aiModelsLoading: false, aiModelsSeq: 0,
  jobs: [], jobHandled: new Set(), jobPollTimer: null,
  authRequired: false, remoteMode: false, wakeLock: null,
};
const PREFETCH_AHEAD = 5;
const runningJobFor = (bookId) => (bookId ? S.jobs.find((j) => j.bookId === bookId && j.status === 'running') || null : null);

const GATE_LABELS = { webView: 'webView', captcha: '验证码', login: '登录墙', paywall: '付费墙', nonNovel: '非小说', dead: '已失效', jvm: '不兼容' };
const isGatedSite = (s) => !!(s && Array.isArray(s.gates) && s.gates.length);
const isBadCheckedSite = (s) => !!(s && S.siteChecks[s.id] && !S.siteChecks[s.id].ok && !S.siteChecks[s.id].skipped);
const isUsableSite = (s) => isDirectSite(s) && !isGatedSite(s) && !isBadCheckedSite(s);
const isDirectSite = (s) => !!(s && s.driver && s.driver !== 'link');
const hasExplore = (s) => !!(s && s.driver === 'legado' && s.rule && s.rule.exploreUrl);
const canDetectExplore = (s) => !!(s && s.driver === 'legado' && !hasExplore(s) && !isGatedSite(s) && (!s.hasScript || S.settings.enableSourceScripts) && (s.homeUrl || (s.rule && s.rule.bookSourceUrl)));
const isExploreOnlySite = (s) => !!(s && s.driver === 'legado' && hasExplore(s) && !s.searchUrl);
const isAiConfigured = () => {
  const s = S.settings || {};
  if (!String(s.aiModel || '').trim()) return false;
  if (s.aiHasApiKey) return true;
  return /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i.test(String(s.aiBaseUrl || '').trim());
};
const AI_PRESETS = {
  openai: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  deepseek: { provider: 'openai', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  kimi: { provider: 'openai', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  gemini: { provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash' },
  vertex: { provider: 'vertex', baseUrl: 'https://aiplatform.googleapis.com/v1', model: 'gemini-4-carbon' },
  claude: { provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-20250514' },
  ollama: { provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b' },
};
const hasSourceVarsUi = (s) => !!(s && s.driver === 'legado' && s.rule && (s.rule.loginUi || s.rule.variableComment || s.rule.loginUrl));
const isBrowsableSite = (s) => !!(s && (s.driver === 'opds' || hasExplore(s) || ((s.driver === 'json' || s.driver === 'html') && s.feedUrl)));
const hasLocalFile = (b) => !!(b && b.file && b.fileExists);
const isReadableBook = (b) => hasLocalFile(b) || !!(b && b.canReadOnline);

function downloadLocalBook(key) {
  const a = document.createElement('a');
  a.href = `/api/book/download?key=${encodeURIComponent(key)}`;
  a.download = '';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/* ---------------- 封面与工具 ---------------- */
function hashTone(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  return Math.abs(h) % 6;
}

function firstGlyph(title) {
  const m = String(title || '书').match(/[\u4e00-\u9fa5A-Za-z0-9]/);
  return m ? m[0].toUpperCase() : '书';
}

function coverProxyUrl(coverUrl, refUrl) {
  const u = String(coverUrl || '').trim();
  if (!/^https?:\/\//i.test(u)) return '';
  const ref = refUrl && /^https?:\/\//i.test(refUrl) ? '&ref=' + encodeURIComponent(refUrl) : '';
  return `/api/cover?url=${encodeURIComponent(u)}${ref}`;
}

function coverHtml(b, size = '', fmtOverride = '') {
  const tone = hashTone((b.id || b.sourceId || '') + (b.title || ''));
  const fmt = fmtOverride || (b.file ? b.format.toUpperCase() : (b.canReadOnline ? '在线' : '原站'));
  const refUrl = b.url || (b.sources && b.sources[0] && b.sources[0].url) || '';
  const imgSrc = (b.cover && b.coverExists)
    ? `/api/book/cover?key=${encodeURIComponent(b.key || b.id)}&v=${encodeURIComponent((b.cover || '') + '-' + (b.updatedAt || ''))}`
    : coverProxyUrl(b.coverUrl, refUrl);
  return `<div class="book-cover tone-${tone} ${size} ${imgSrc ? 'has-img' : ''}" aria-hidden="true">
    <span class="cover-spine"></span>
    <span class="cover-orn">✦</span>
    ${imgSrc ? `<img class="cover-img" src="${esc(imgSrc)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentElement.classList.remove('has-img');this.remove()">` : ''}
    <span class="cover-glyph">${esc(firstGlyph(b.title))}</span>
    <span class="cover-fmt">${esc(fmt)}</span>
  </div>`;
}

function hostOf(url) {
  try { return new URL(url).hostname; } catch { return url || ''; }
}

function buildSearchUrl(site, query) {
  const q = String(query || '').trim();
  if (q && site.searchUrl) {
    if (site.searchUrl.includes('{q}')) return site.searchUrl.replace(/\{q\}/g, encodeURIComponent(q));
    return site.searchUrl + encodeURIComponent(q);
  }
  return site.homeUrl || site.searchUrl;
}

/* ---------------- 设置与主题 ---------------- */
const isNativeShell = () => !!(window.__NOVELREADER_SHELL__ || (window.chrome && window.chrome.webview));
function postShell(msg) {
  try {
    if (window.chrome && window.chrome.webview) window.chrome.webview.postMessage(String(msg));
  } catch { /* ignore */ }
}

function syncThemeColor() {
  const theme = (S.settings && S.settings.theme) || 'light';
  const map = S.reader
    ? { light: '#faf8f4', sepia: '#f5edd9', dark: '#12141f' }
    : { light: '#f6f5f9', sepia: '#f2eadc', dark: '#0f111a' };
  const hex = map[theme] || '#f6f5f9';
  const meta = $('#themeColorMeta');
  if (meta) meta.setAttribute('content', hex);
  const appleMeta = $('#appleStatusBarMeta');
  if (appleMeta) appleMeta.setAttribute('content', theme === 'dark' ? 'black-translucent' : 'default');
  if (isNativeShell()) postShell(`theme:${hex}:${theme === 'dark' ? '1' : '0'}`);
}

function showAuthGate(errMsg) {
  const gate = $('#authGate');
  if (!gate) return;
  gate.classList.remove('hidden');
  const errEl = $('#authError');
  if (errEl) {
    errEl.textContent = errMsg || '';
    errEl.classList.toggle('hidden', !errMsg);
  }
  if (window.innerWidth > 720) {
    setTimeout(() => { try { $('#authPassword').focus(); } catch {} }, 60);
  }
}

function hideAuthGate() {
  const gate = $('#authGate');
  if (gate) gate.classList.add('hidden');
  const inp = $('#authPassword');
  if (inp) inp.value = '';
  const errEl = $('#authError');
  if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }
}

function applyRemoteMode() {
  document.body.classList.toggle('remote-mode', !!S.remoteMode);
  const logoutBtn = $('#logoutBtn');
  if (logoutBtn) logoutBtn.classList.toggle('hidden', !S.authRequired);
  if (S.remoteMode) {
    $('#revealBtn').classList.add('hidden');
    $('#pickBtn').classList.add('hidden');
    $('#applyUpdateBtn').classList.add('hidden');
  } else {
    $('#revealBtn').classList.remove('hidden');
    $('#pickBtn').classList.remove('hidden');
  }
}

async function acquireWakeLock() {
  if (!('wakeLock' in navigator) || !navigator.wakeLock || S.wakeLock) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    S.wakeLock = lock;
    lock.addEventListener('release', () => {
      if (S.wakeLock === lock) S.wakeLock = null;
    });
  } catch { /* ignore unsupported or denied */ }
}

function releaseWakeLock() {
  const lock = S.wakeLock;
  S.wakeLock = null;
  if (lock) {
    try { lock.release().catch(() => {}); } catch {}
  }
}

function setReaderChromeHidden(hidden) {
  const el = $('#reader');
  if (el) el.classList.toggle('reader-chrome-hidden', !!hidden);
}

function syncReaderNavDisabled(prevDisabled, nextDisabled) {
  $('#rPrev').disabled = !!prevDisabled;
  $('#rNext').disabled = !!nextDisabled;
  if ($('#rbPrev')) $('#rbPrev').disabled = !!prevDisabled;
  if ($('#rbNext')) $('#rbNext').disabled = !!nextDisabled;
}

function applySettings() {
  const s = S.settings;
  document.body.classList.toggle('dark', s.theme === 'dark');
  document.body.classList.toggle('sepia', s.theme === 'sepia');
  document.body.classList.toggle('sans', s.fontFamily === 'sans');
  const st = document.documentElement.style;
  st.setProperty('--font-size', s.fontSize + 'px');
  st.setProperty('--line-height', s.lineHeight);
  st.setProperty('--content-width', s.contentWidth + 'px');

  const icon = s.theme === 'dark' ? IC.sun : IC.moon;
  $('#themeBtn').innerHTML = icon;
  $('#rTheme').innerHTML = icon;
  if ($('#rbThemeBtn')) $('#rbThemeBtn').innerHTML = `${icon}<span>${s.theme === 'dark' ? '浅色' : '深色'}</span>`;

  $('#rFontVal').textContent = s.fontSize;
  $('#setFont').value = s.fontSize;
  $('#setFontVal').textContent = s.fontSize + 'px';
  $('#setLine').value = s.lineHeight;
  $('#setLineVal').textContent = s.lineHeight;
  $('#rLineSlider').value = s.lineHeight;
  $('#rLineVal').textContent = s.lineHeight;
  $('#setWidth').value = s.contentWidth;
  $('#setWidthVal').textContent = s.contentWidth + 'px';
  $('#rWidthSlider').value = s.contentWidth;
  $('#rWidthVal').textContent = s.contentWidth + 'px';
  $('#setAutoCheck').checked = s.autoCheckUpdate !== false;
  $('#setAutoApply').checked = !!s.autoApplyUpdate;
  const scriptsOn = !!s.enableSourceScripts;
  $('#setEnableScripts').checked = scriptsOn;
  const scriptBadge = $('#scriptStatusBadge');
  scriptBadge.className = 'badge ' + (scriptsOn ? 'warn' : 'ok');
  scriptBadge.textContent = scriptsOn ? '已开启' : '已关闭';

  const aiReady = isAiConfigured();
  const aiBadge = $('#aiStatusBadge');
  if (aiBadge) {
    aiBadge.className = 'badge ' + (aiReady ? 'ok' : '');
    aiBadge.textContent = aiReady ? `已配置 · ${s.aiModel}` : '未配置';
  }
  const aiProv = $('#setAiProvider');
  if (aiProv && document.activeElement !== aiProv) aiProv.value = s.aiProvider || 'openai';
  const aiUrl = $('#setAiBaseUrl');
  if (aiUrl && document.activeElement !== aiUrl) aiUrl.value = s.aiBaseUrl || '';
  const aiModel = $('#setAiModel');
  if (aiModel && document.activeElement !== aiModel) aiModel.value = s.aiModel || '';
  const aiWs = $('#setAiWebSearch');
  if (aiWs) aiWs.checked = !!s.aiWebSearch;
  syncAiWebSearchVisibility();
  const aiKey = $('#setAiApiKey');
  if (aiKey) {
    const isVertex = (aiProv && aiProv.value === 'vertex') || s.aiProvider === 'vertex';
    aiKey.placeholder = s.aiHasApiKey
      ? `已保存（${s.aiApiKeyMasked || '••••••'}），留空保持不变`
      : (isVertex ? '粘贴 Vertex AQ. 密钥，或点右侧「导入 JSON」选择 GCP 服务账号密钥' : 'sk-…（本地 Ollama 可留空）');
  }
  const clearKeyBtn = $('#clearAiKeyBtn');
  if (clearKeyBtn) clearKeyBtn.classList.toggle('hidden', !s.aiHasApiKey);

  $$('#themePicker .theme-tile, #rThemeSwatches .dot-swatch').forEach((el) => {
    el.classList.toggle('active', el.dataset.theme === s.theme);
  });
  $$('#familyPicker button, #rFamilySwatches button').forEach((el) => {
    el.classList.toggle('active', el.dataset.family === s.fontFamily);
  });
  syncThemeColor();
}

function syncAiWebSearchVisibility() {
  const row = $('#aiWebSearchRow');
  const prov = $('#setAiProvider');
  if (!prov) return;
  const v = prov.value;
  if (row) row.classList.toggle('hidden', v !== 'gemini' && v !== 'vertex');
  const cap = $('#aiKeyCaption');
  if (cap) cap.textContent = v === 'vertex' ? 'GCP API Key（AQ.）或服务账号 JSON（仅保存在本机）' : 'API Key（仅保存在本机）';
  const impBtn = $('#importVertexJsonBtn');
  if (impBtn) impBtn.classList.toggle('hidden', v !== 'vertex');
  const aiKey = $('#setAiApiKey');
  if (aiKey && !S.settings.aiHasApiKey) {
    aiKey.placeholder = v === 'vertex'
      ? '粘贴 Vertex AQ. 密钥，或点右侧「导入 JSON」选择 GCP 服务账号密钥'
      : 'sk-…（本地 Ollama 可留空）';
  }
}

function currentAiSig() {
  const p = ($('#setAiProvider') && $('#setAiProvider').value) || 'openai';
  const u = (($('#setAiBaseUrl') && $('#setAiBaseUrl').value) || '').trim().replace(/\/+$/, '');
  return `${p}|${u}`;
}

function clearAiModelsUi() {
  S.aiModels = [];
  S.aiModelsSig = '';
  const dl = $('#aiModelDatalist');
  if (dl) dl.innerHTML = '';
  const row = $('#aiModelPickerRow');
  if (row) row.classList.add('hidden');
  const sel = $('#aiModelSelect');
  if (sel) sel.innerHTML = '';
}

function readAiForm() {
  const rawKey = ($('#setAiApiKey') && $('#setAiApiKey').value.trim()) || '';
  const provider = ($('#setAiProvider') && $('#setAiProvider').value) || 'openai';
  return {
    aiProvider: provider,
    aiBaseUrl: (($('#setAiBaseUrl') && $('#setAiBaseUrl').value) || '').trim(),
    aiModel: (($('#setAiModel') && $('#setAiModel').value) || '').trim(),
    aiWebSearch: (provider === 'gemini' || provider === 'vertex') ? !!($('#setAiWebSearch') && $('#setAiWebSearch').checked) : false,
    ...(rawKey ? { aiApiKey: rawKey } : {}),
  };
}

async function fetchAiModels({ silent = false } = {}) {
  const btn = $('#fetchAiModelsBtn');
  const out = $('#aiTestResult');
  const sig = currentAiSig();
  const seq = ++S.aiModelsSeq;
  S.aiModelsLoading = true;
  if (btn) { btn.disabled = true; btn.textContent = '检测中…'; }
  if (!silent && out) out.textContent = '正在获取可用模型…';
  try {
    const r = await api('/api/ai/models', { body: readAiForm() });
    if (seq !== S.aiModelsSeq) return null;
    const list = Array.isArray(r.models) ? r.models : [];
    S.aiModels = list;
    S.aiModelsSig = sig;
    const inp = $('#setAiModel');
    if (list.length && inp && !inp.value.trim()) {
      inp.value = list[0].id;
    }
    renderAiModelPicker();
    if (list.length) {
      const msg = r.verifiedAuth
        ? `GCP 服务账号鉴权通过（${r.projectId || 'Vertex AI'}），可选 ${list.length} 个常用模型`
        : `已检测到 ${list.length} 个可用模型`;
      if (out && (!silent || !out.textContent)) out.textContent = msg;
      if (!silent) toast(msg);
    } else if (!silent) {
      if (out) out.textContent = '接口未返回模型列表，请手动填写模型名称';
      toast('未检测到可用模型，请手动输入模型名称', true);
    }
    return list;
  } catch (e) {
    if (seq !== S.aiModelsSeq) return null;
    if (!silent) {
      if (out) out.textContent = `获取模型失败：${e.message}`;
      throw e;
    }
    return null;
  } finally {
    if (seq === S.aiModelsSeq) {
      S.aiModelsLoading = false;
      if (btn) { btn.disabled = false; btn.textContent = '获取模型'; }
    }
  }
}

function renderAiModelPicker() {
  const dl = $('#aiModelDatalist');
  const row = $('#aiModelPickerRow');
  const sel = $('#aiModelSelect');
  const inp = $('#setAiModel');
  if (!dl || !row || !sel || !inp) return;
  const list = Array.isArray(S.aiModels) ? S.aiModels : [];
  if (!list.length || S.aiModelsSig !== currentAiSig()) {
    dl.innerHTML = '';
    row.classList.add('hidden');
    sel.innerHTML = '';
    return;
  }
  dl.innerHTML = list.map((m) => `<option value="${esc(m.id)}">${esc(m.label || m.id)}</option>`).join('');
  const cur = inp.value.trim();
  const hasCur = list.some((m) => m.id === cur);
  sel.innerHTML = [
    `<option value="" ${!hasCur ? 'selected' : ''}>已检测到 ${list.length} 个可用模型，点击选择…</option>`,
    ...list.map((m) => {
      const txt = m.label ? `${m.id}（${m.label}）` : m.id;
      return `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(txt)}</option>`;
    }),
  ].join('');
  row.classList.remove('hidden');
}

let settingsTimer;
let pendingSettingsPatch = {};
let settingsFlushInFlight = null;
let settingsWaiters = [];

function flushSettingsQueue() {
  if (settingsFlushInFlight) return settingsFlushInFlight;
  if (!Object.keys(pendingSettingsPatch).length) return Promise.resolve(S.settings);
  const batch = pendingSettingsPatch;
  pendingSettingsPatch = {};
  const waiters = settingsWaiters;
  settingsWaiters = [];
  settingsFlushInFlight = (async () => {
    try {
      const res = await api('/api/settings', { body: batch });
      S.settings = { ...res.settings, ...pendingSettingsPatch };
      waiters.forEach((w) => w.resolve(S.settings));
      return S.settings;
    } catch (e) {
      waiters.forEach((w) => w.reject(e));
      throw e;
    } finally {
      settingsFlushInFlight = null;
      if (Object.keys(pendingSettingsPatch).length) {
        clearTimeout(settingsTimer);
        settingsTimer = setTimeout(() => { flushSettingsQueue().catch((err) => toast(err.message, true)); }, 50);
      }
    }
  })();
  return settingsFlushInFlight;
}

function updateSettings(patch, immediate = false) {
  const ratio = S.reader ? currentRatio() : null;
  Object.assign(S.settings, patch);
  Object.assign(pendingSettingsPatch, patch);
  applySettings();
  if (S.reader && ratio !== null) setRatio(ratio);
  clearTimeout(settingsTimer);
  if (immediate) {
    return new Promise((resolve, reject) => {
      settingsWaiters.push({ resolve, reject });
      if (settingsFlushInFlight) {
        settingsFlushInFlight.then(() => flushSettingsQueue()).catch(() => {});
      } else {
        flushSettingsQueue().catch(() => {});
      }
    });
  }
  settingsTimer = setTimeout(() => {
    flushSettingsQueue().catch((e) => toast('保存设置失败：' + e.message, true));
  }, 300);
}

/* ---------------- 书库加载与同步状态 ---------------- */
function setLibrary(lib) {
  S.lib = lib;
  if (!lib) {
    S.books = []; S.findings = []; S.sites = []; S.progress = {}; S.git = null;
    $('#libPillIcon').innerHTML = IC.cloud;
    $('#libLabel').textContent = '连接远端书库';
    $('#libPill').title = '点击连接远端 Git 书库';
    $('#syncPushBtn').classList.add('hidden');
    $('#rescanBtn').title = '刷新书库';
    $('#setupBanner').classList.remove('hidden');
    $('#onboarding').classList.remove('hidden');
    $('#libraryBody').classList.add('hidden');
    $('#bookDetail').classList.add('hidden');
    return;
  }
  const keys = new Set(lib.books.map((b) => b.key));
  if (S.knownKeys && S.knownKeys.root === lib.root) {
    for (const k of keys) if (!S.knownKeys.keys.has(k)) S.newKeys.add(k);
  } else {
    S.newKeys.clear();
  }
  S.knownKeys = { root: lib.root, keys };
  S.books = lib.books;
  S.findings = lib.findings || [];
  S.sites = lib.sites || [];
  S.progress = lib.progress || {};
  S.git = lib.git || { isGit: false, remoteUrl: '', dirtyCount: 0, ahead: 0, behind: 0, changes: [] };

  const hasRemote = !!(S.git && S.git.remoteUrl);
  $('#libPillIcon').innerHTML = hasRemote ? IC.cloud : IC.folder;
  $('#libLabel').textContent = lib.name;
  $('#libPill').title = hasRemote ? `${lib.name} · ${S.git.remoteUrl}` : `${lib.name}（尚未绑定远端仓库）`;

  const pendingPush = (S.git.dirtyCount || 0) + (S.git.ahead || 0);
  const pushBtn = $('#syncPushBtn');
  if (hasRemote && pendingPush > 0) {
    pushBtn.classList.remove('hidden');
    $('#syncPushLabel').textContent = `推送 ${pendingPush}`;
  } else {
    pushBtn.classList.add('hidden');
  }
  $('#rescanBtn').title = hasRemote ? '从远端拉取更新并刷新书库 (Git Pull)' : '重新扫描书库';

  $('#setupBanner').classList.add('hidden');
  $('#onboarding').classList.add('hidden');
  $('#libraryBody').classList.remove('hidden');
  $('#libPath').value = lib.root;
  $('#libPathDisplay').textContent = lib.root;
  if (S.git.remoteUrl && !$('#remoteUrlInput').value) $('#remoteUrlInput').value = S.git.remoteUrl;
  $('#scanErrors').innerHTML = (lib.errors || []).map((e) => `<div>${esc(e)}</div>`).join('');

  const hasPendingFind = S.findings.some((r) => r.candidates.some((c) => c.status === '待核实'));
  $('#findCountDot').classList.toggle('hidden', !hasPendingFind);
  if (S.selBook && !S.books.some((b) => b.key === S.selBook)) S.selBook = null;
  if (S.selFind && !S.findings.some((f) => f.id === S.selFind)) S.selFind = null;
}

function renderAll() {
  renderOnboarding();
  renderContinue();
  renderTags();
  renderBooks();
  renderBookDetail();
  renderDiscover();
  renderSites();
  renderFindings();
  renderFindDetail();
  renderSettingsExtra();
  renderAppUpdate();
}

/* ---------------- 软件自动更新 ---------------- */
const fmtBytes = (n) => (!n ? '' : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function renderAppUpdate() {
  const u = S.appUpdate;
  const topBtn = $('#appUpdateBtn');
  const badge = $('#updateStatusBadge');
  const sum = $('#updateSummary');
  const box = $('#updateCommitsBox');
  const applyBtn = $('#applyUpdateBtn');
  const checkBtn = $('#checkUpdateBtn');
  if (S.remoteMode) {
    topBtn.classList.add('hidden');
    if (checkBtn) checkBtn.classList.add('hidden');
    applyBtn.classList.add('hidden');
    box.classList.add('hidden');
    badge.className = 'badge';
    badge.textContent = '服务端模式';
    sum.innerHTML = '<div class="muted" style="font-size:12.5px">当前运行在服务端模式，应用升级由服务器或容器镜像统一管理。</div>';
    return;
  }
  if (checkBtn) checkBtn.classList.remove('hidden');
  if (!u) {
    topBtn.classList.add('hidden');
    badge.className = 'badge';
    badge.textContent = '未知';
    sum.innerHTML = '<div class="muted">正在读取版本信息…</div>';
    box.classList.add('hidden');
    applyBtn.classList.add('hidden');
    return;
  }

  const isRelease = u.channel === 'release';
  const hasUpdate = !!u.hasUpdate;
  topBtn.classList.toggle('hidden', !hasUpdate);
  if (hasUpdate) {
    $('#appUpdateLabel').textContent = isRelease ? `新版本 v${u.latestVersion}` : `新版本 (${u.behindCount || 1})`;
  }

  if (!u.supported) {
    badge.className = 'badge';
    badge.textContent = `v${u.version || '0.1.0'}`;
    sum.innerHTML = `<div class="rs-row"><strong>NovelReader v${esc(u.version || '0.1.0')}</strong></div>
      <div class="muted" style="font-size:12.5px">${esc(u.reason || '当前目录不支持自动更新')}</div>`;
    box.classList.add('hidden');
    applyBtn.classList.add('hidden');
    return;
  }

  if (hasUpdate) {
    badge.className = 'badge accent';
    badge.textContent = isRelease ? `发现 v${u.latestVersion}` : `有 ${u.behindCount} 个新提交`;
  } else if (u.checkedAt) {
    badge.className = 'badge ok';
    badge.textContent = '已是最新';
  } else {
    badge.className = 'badge';
    badge.textContent = `v${u.version || '0.1.0'}`;
  }

  sum.innerHTML = `
    <div class="rs-row">
      <strong>NovelReader v${esc(u.version || '0.1.0')}</strong>
      <span class="muted" style="font-size:12px">${isRelease ? '桌面版' : '源码运行'}</span>
    </div>
    ${u.note ? `<div class="muted" style="font-size:12.5px">${esc(u.note)}</div>` : ''}
    ${u.dirty ? '<div class="muted" style="font-size:12px;color:var(--warn)">检测到当前源码目录有未提交改动，无法自动覆盖更新。</div>' : ''}
    <details class="tech-details" style="margin-top:8px;padding-top:8px"><summary><span>版本与网络详情</span>${IC.chev}</summary><div class="kv">${isRelease ? `<div>仓库</div><div><code>${esc(u.repo || 'ReElaine/NovelReader')}</code></div>` : `<div>分支</div><div><code>${esc(u.branch || 'main')} · ${esc(u.currentHash || '—')}</code></div>`}<div>网络代理</div><div><code>${esc(u.proxy || '直连（未检测到系统代理）')}</code></div></div></details>`;

  if (hasUpdate && isRelease) {
    box.classList.remove('hidden');
    const sizeText = u.assetSize ? ` · ${fmtBytes(u.assetSize)}` : '';
    const pubDate = u.publishedAt ? ` · ${String(u.publishedAt).slice(0, 10)}` : '';
    box.innerHTML = `<div><strong>新版本 v${esc(u.latestVersion)}${esc(pubDate)}${esc(sizeText)}</strong>${u.assetName ? ` <span class="muted">(${esc(u.assetName)})</span>` : ''}</div>
      ${u.releaseNotes ? `<div class="update-notes">${esc(u.releaseNotes)}</div>` : '<div class="muted" style="margin-top:4px">包含最新桌面体验与问题修复。</div>'}
      ${u.releaseUrl ? `<div style="margin-top:8px"><button type="button" class="link-btn" data-open-release="${esc(u.releaseUrl)}">前往 GitHub Releases 手动下载 ↗</button></div>` : ''}`;
  } else if (hasUpdate && u.commits && u.commits.length) {
    box.classList.remove('hidden');
    box.innerHTML = `<div><strong>可更新内容（最新 ${esc(u.remoteHash || '')}）</strong></div>
      <ul>${u.commits.map((c) => `<li><span class="c-hash">${esc(c.hash)}</span><span>${esc(c.subject)}</span><span class="c-date">${esc(c.date)}</span></li>`).join('')}</ul>`;
  } else {
    box.classList.add('hidden');
  }
  applyBtn.classList.toggle('hidden', !hasUpdate);
  applyBtn.disabled = !!u.dirty || (isRelease && !u.assetUrl);
}

async function checkAppUpdate(silent = false) {
  const btn = $('#checkUpdateBtn');
  if (!silent) btn.disabled = true;
  try {
    const res = await api('/api/app/update/check');
    S.appUpdate = res;
    renderAppUpdate();
    if (res.hasUpdate) {
      const label = res.channel === 'release' ? `v${res.latestVersion}` : `${res.behindCount} 个新版本提交`;
      if (silent && S.settings.autoApplyUpdate && !res.dirty && (res.channel !== 'release' || res.assetUrl)) {
        toast(`发现 ${label}，正在自动更新…`);
        await applyAppUpdate();
      } else if (!silent) {
        toast(`发现新版本 ${label}，可点击「立即更新并重启」`);
      }
    } else if (!silent) {
      toast(res.note || '当前已是最新版本');
    }
  } catch (e) {
    if (!silent) toast(e.message, true);
  } finally {
    if (!silent) btn.disabled = false;
  }
}

async function waitForRestartAndReload(oldBootId, maxSteps = 90) {
  for (let i = 0; i < maxSteps; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      const r = await fetch('/api/ping', { cache: 'no-store' });
      if (r.ok) {
        const d = await r.json();
        if (d && d.app === 'novelreader' && d.bootId && d.bootId !== oldBootId) {
          window.location.reload();
          return;
        }
      }
    } catch { /* 服务正在重启或升级覆盖中，继续等待 */ }
  }
  toast('重启等待超时，请手动刷新或重新打开 NovelReader', true);
}

async function applyAppUpdate() {
  const btns = [$('#applyUpdateBtn'), $('#appUpdateBtn')];
  btns.forEach((b) => { if (b) b.disabled = true; });
  const isRel = S.appUpdate && S.appUpdate.channel === 'release';
  toast(isRel ? '正在下载安装包并校验（SHA-256），请稍候…' : '正在从远端拉取最新版本…');
  try {
    const oldBootId = S.bootId;
    const res = await api('/api/app/update/apply', { body: {} });
    if (!res.updated) {
      S.appUpdate = { ...res.info, hasUpdate: false, behindCount: 0, commits: [], checkedAt: new Date().toISOString() };
      renderAppUpdate();
      toast('当前已经是最新版本');
      return;
    }
    if (res.restarting) {
      toast(res.mode === 'installer'
        ? `已启动 v${res.version} 安装程序，稍后将自动覆盖升级并重新打开…`
        : `已更新至 ${res.currentHash}，正在自动重启并刷新界面…`);
      await waitForRestartAndReload(oldBootId, res.mode === 'installer' ? 100 : 40);
    } else {
      S.appUpdate = { ...res.info, hasUpdate: false, behindCount: 0, commits: [], checkedAt: new Date().toISOString() };
      renderAppUpdate();
      toast(`已更新至 ${res.currentHash}，请重启应用以生效`);
    }
  } finally {
    btns.forEach((b) => { if (b) b.disabled = false; });
  }
}

function showUpdateModal() {
  const u = S.appUpdate;
  if (!u || !u.hasUpdate) { switchView('settings'); return; }
  const isRel = u.channel === 'release';
  const summaryHtml = isRel
    ? `<p class="confirm-msg">检测到 NovelReader 新版本：<code>v${esc(u.version)}</code> → <code>v${esc(u.latestVersion)}</code>${u.assetSize ? `（${esc(fmtBytes(u.assetSize))}）` : ''}。</p>
       ${u.releaseNotes ? `<div class="update-commits"><div class="update-notes">${esc(u.releaseNotes)}</div></div>` : ''}
       ${!u.assetUrl ? '<p class="confirm-sub" style="margin-top:10px;color:var(--warn)">该版本未找到 Windows 安装包，请前往 GitHub Releases 手动下载。</p>' : '<p class="confirm-sub" style="margin-top:10px">点击「立即更新并重启」会自动下载并校验 SHA-256，静默覆盖程序文件后重新打开，你的书库与阅读进度不会受影响。</p>'}
       ${u.releaseUrl ? `<p class="confirm-sub" style="margin-top:6px"><button type="button" class="link-btn" data-open-release="${esc(u.releaseUrl)}">若自动下载受网络影响，点此前往 GitHub Releases 手动下载 ↗</button></p>` : ''}`
    : `<p class="confirm-msg">检测到 NovelReader 新版本（落后 <strong>${u.behindCount}</strong> 个提交，<code>${esc(u.currentHash)}</code> → <code>${esc(u.remoteHash)}</code>）。</p>
       ${u.commits && u.commits.length ? `<div class="update-commits"><ul>${u.commits.map((c) => `<li><span class="c-hash">${esc(c.hash)}</span><span>${esc(c.subject)}</span><span class="c-date">${esc(c.date)}</span></li>`).join('')}</ul></div>` : ''}
       ${u.dirty ? '<p class="confirm-sub" style="margin-top:10px;color:var(--warn)">阅读器本地目录有未提交修改，无法自动覆盖；请先提交或还原本地修改。</p>' : '<p class="confirm-sub" style="margin-top:10px">更新完成后会自动重启并刷新当前页面，你的书库与阅读进度不会受影响。</p>'}`;
  openForm('发现新版本', summaryHtml, async () => {
    if (u.dirty) throw new Error('本地源码目录有未提交修改，请先处理后再更新');
    if (isRel && !u.assetUrl) throw new Error('该版本未找到适用于当前系统的安装包');
    await applyAppUpdate();
  }, '立即更新并重启', 'accent');
}

function resetDiscoverFilters() {
  S.discoverFilter = 'all';
  S.discoverSort = 'default';
  S.discoverStatusOpen = false;
}

function resetDiscover() {
  S.discoverSiteId = '';
  S.discoverResults = [];
  S.discoverStatuses = [];
  S.discoverTouched = false;
  S.discoverLoading = false;
  S.siteChecks = {};
  S.siteCheckMsg = '';
  resetDiscoverFilters();
  S.exploreCats = {};
  S.exploreActive = null;
  S.exploreExpanded = false;
  S.exploreFilter = '';
}

function renderOnboarding() {
  $('#onboardSampleBtn').classList.toggle('hidden', !S.hasSample);
  const recents = S.settings.recentRemotes || [];
  $('#onboardRecents').innerHTML = recents.map((u) => `<span class="badge tag" data-remote="${esc(u)}">${esc(u)}</span>`).join('');
}

function openGitConflictModal(errMsg) {
  openForm(
    '同步存在冲突',
    `<div class="callout warn" style="margin:0 0 12px">${IC.alert}<div>${esc(errMsg || '本机与云端仓库同时修改了相同文件，无法自动合并。')}</div></div>
    <p class="confirm-sub" style="margin:0 0 12px">请选择处理方式：</p>
    <label style="display:flex;gap:8px;align-items:flex-start;margin:0 0 10px;cursor:pointer">
      <input type="radio" name="strategy" value="theirs" checked style="width:auto;margin-top:3px">
      <span><strong>以云端为准（推荐）</strong><br><span class="muted" style="font-size:12.5px">先将本机改动自动备份到 <code>backup/local-*</code> 分支和 git stash，再重置为云端最新内容。</span></span>
    </label>
    <label style="display:flex;gap:8px;align-items:flex-start;margin:0;cursor:pointer">
      <input type="radio" name="strategy" value="ours" style="width:auto;margin-top:3px">
      <span><strong>保留本机改动并合并</strong><br><span class="muted" style="font-size:12.5px">以本机修改优先合并云端更改，完成后再点「推送更改」同步到远端。</span></span>
    </label>`,
    async (fd) => {
      const strategy = fd.get('strategy') === 'ours' ? 'ours' : 'theirs';
      const r = await api('/api/library/sync/resolve', { body: { strategy } });
      setLibrary(r.library);
      renderAll();
      toast(r.note || '冲突已处理');
    },
    '执行处理',
    'primary'
  );
}

async function syncPullOrScan() {
  const btn = $('#rescanBtn');
  btn.classList.add('spinning');
  try {
    const before = new Set(S.books.map((b) => b.key));
    if (S.git && S.git.remoteUrl) {
      let r;
      try {
        r = await api('/api/library/sync/pull', { body: {} });
      } catch (e) {
        if (e && e.status === 409) {
          openGitConflictModal(e.message);
          return;
        }
        throw e;
      }
      setLibrary(r.library);
      renderAll();
      const added = r.library.books.filter((b) => !before.has(b.key));
      toast(added.length ? `${r.note}，新增 ${added.length} 本：${added.map((b) => b.title).join('、')}` : r.note);
    } else {
      const lib = await api('/api/library/scan');
      setLibrary(lib);
      renderAll();
      const added = lib.books.filter((b) => !before.has(b.key));
      toast(added.length ? `扫描完成，新增 ${added.length} 本：${added.map((b) => b.title).join('、')}` : `扫描完成，共 ${lib.books.length} 本`);
    }
  } finally {
    setTimeout(() => btn.classList.remove('spinning'), 300);
  }
}

async function syncPush() {
  const pushBtns = [$('#syncPushBtn'), $('#setPushBtn')];
  pushBtns.forEach((b) => (b.disabled = true));
  toast('正在提交并推送到远端仓库…');
  try {
    const r = await api('/api/library/sync/push', { body: {} });
    setLibrary(r.library);
    renderAll();
    toast(r.note);
  } finally {
    pushBtns.forEach((b) => (b.disabled = false));
  }
}

async function connectRemote(url) {
  const clean = String(url || '').trim();
  if (!clean) { toast('请输入远端 Git 仓库地址', true); return; }
  toast('正在连接远端仓库并同步，请稍候…');
  const r = await api('/api/library/connect', { body: { url: clean } });
  S.settings = r.settings;
  S.selBook = null; S.selFind = null; S.knownKeys = null; resetDiscover();
  setLibrary(r.library);
  $('#remoteUrlInput').value = clean;
  renderAll();
  switchView('library');
  toast(r.note || `已连接书库：${r.library.name}`);
}

async function createManagedLibrary() {
  const name = await openPrompt('新建托管书库', '书库名称（自动托管，无需选择本地目录，之后可随时绑定远端仓库）', '我的小说库', '立即创建');
  if (name === null) return;
  const r = await api('/api/library/create-managed', { body: { name: name.trim() || '我的小说库' } });
  S.settings = r.settings;
  S.selBook = null; S.selFind = null; S.knownKeys = null; resetDiscover();
  setLibrary(r.library);
  renderAll();
  switchView('library');
  toast(`已创建书库「${r.library.name}」`);
}

async function openSampleLibrary() {
  const r = await api('/api/library/open-sample', { body: {} });
  S.settings = r.settings;
  S.selBook = null; S.selFind = null; S.knownKeys = null; resetDiscover();
  setLibrary(r.library);
  renderAll();
  switchView('library');
  toast('已切换到内置示例书库');
}

/* ---------------- 书架列表与详情 ---------------- */
function bookMatches(b, q) {
  if (!q) return true;
  const hay = [b.title, b.author, ...(b.aliases || []), ...(b.tags || []), ...(b.sources || []).map((s) => s.platform), b.file].join('\n').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

function renderContinue() {
  const el = $('#continueCard');
  const q = $('#search').value.trim();
  if (!S.lib || q || S.filter !== 'all' || S.tag) {
    el.classList.add('hidden');
    return;
  }
  const latest = S.books
    .filter((b) => isReadableBook(b) && S.progress[b.key])
    .sort((a, b) => S.progress[b.key].updatedAt.localeCompare(S.progress[a.key].updatedAt))[0];
  if (!latest) {
    el.classList.add('hidden');
    return;
  }
  const p = S.progress[latest.key];
  const pct = Math.min(100, Math.max(0, Math.round(p.percent || 0)));
  el.classList.remove('hidden');
  el.innerHTML = `
    ${coverHtml(latest, 'sm')}
    <div class="continue-info">
      <div class="continue-eyebrow">✦ 继续阅读${latest.author ? ` · ${esc(latest.author)}` : ''}</div>
      <div class="continue-title">${esc(latest.title)}</div>
      <div class="continue-sub">
        <span>${esc(p.title || '第 ' + (p.unit + 1) + ' 章')}</span>
        <span class="continue-bar"><i style="width:${pct}%"></i></span>
        <span>${pct}%</span>
      </div>
    </div>
    <button class="btn primary" data-continue="${esc(latest.key)}">${IC.bookOpen}<span>继续阅读</span></button>`;
}

function renderTags() {
  const tags = new Map();
  for (const b of S.books) for (const t of b.tags || []) tags.set(t, (tags.get(t) || 0) + 1);
  $('#tagBar').innerHTML = [...tags.entries()].sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `<span class="badge tag ${S.tag === t ? 'on' : ''}" data-tag="${esc(t)}" role="button" tabindex="0">${esc(t)} <span style="opacity:.65">${n}</span></span>`).join('');
}

function visibleBooks() {
  const q = $('#search').value.trim();
  const f = S.filter;
  const sort = S.bookSort || 'recent';
  return S.books.filter((b) => {
    if (f === 'local' && !(b.file && b.fileExists)) return false;
    if (f === 'nolocal' && (b.file && b.fileExists)) return false;
    if (f === 'uncataloged' && !b.uncataloged) return false;
    if (S.tag && !(b.tags || []).includes(S.tag)) return false;
    return bookMatches(b, q);
  }).sort((a, b) => {
    if (sort === 'title') {
      return a.title.localeCompare(b.title, 'zh-CN');
    }
    if (sort === 'added') {
      const da = String(a.updatedAt || a.createdAt || '');
      const db = String(b.updatedAt || b.createdAt || '');
      if (da !== db) return db.localeCompare(da);
      return a.title.localeCompare(b.title, 'zh-CN');
    }
    const pa = S.progress[a.key], pb = S.progress[b.key];
    if (pa && pb) return pb.updatedAt.localeCompare(pa.updatedAt);
    if (pa || pb) return pa ? -1 : 1;
    return a.title.localeCompare(b.title, 'zh-CN');
  });
}

function renderBooks() {
  if (!S.lib) return;
  const list = visibleBooks();
  $('#bookCountBar').innerHTML = `<span>共 ${list.length} 本${list.length !== S.books.length ? `（全部 ${S.books.length} 本）` : ''}</span>
    <select id="bookSort" class="discover-mini-select" aria-label="书架排序">
      <option value="recent" ${S.bookSort === 'recent' ? 'selected' : ''}>最近阅读</option>
      <option value="added" ${S.bookSort === 'added' ? 'selected' : ''}>最近添加</option>
      <option value="title" ${S.bookSort === 'title' ? 'selected' : ''}>按书名</option>
    </select>`;
  if (!list.length) {
    $('#bookList').innerHTML = `<li class="empty-state">
      <div class="empty-icon">${IC.bookOpen}</div>
      <h3>${S.books.length ? '没有找到匹配的书目' : '书架里还没有书'}</h3>
      <p>${S.books.length ? '试试清空搜索词或切换筛选条件。' : '将 .txt 或 .epub 拖进窗口，或点击下方按钮导入书籍。'}</p>
      ${S.books.length ? '' : `<button class="btn primary" data-empty-import="1">${IC.upload}<span>导入 TXT / EPUB</span></button>`}
    </li>`;
    return;
  }

  $('#bookList').innerHTML = list.map((b) => {
    const p = S.progress[b.key];
    const pct = p ? Math.min(100, Math.max(0, Math.round(p.percent || 0))) : 0;
    const dlJob = b.id ? runningJobFor(b.id) : null;
    const dlPct = dlJob && dlJob.total > 0 ? Math.min(100, Math.round((dlJob.done / dlJob.total) * 100)) : 0;
    const statusNorm = String(b.status || '').trim();
    const cleanTags = (b.tags || []).filter((t) => {
      const s = String(t || '').trim();
      if (!s) return false;
      if (statusNorm && (s === statusNorm || s.replace(/中$/, '') === statusNorm.replace(/中$/, ''))) return false;
      return true;
    }).slice(0, 2);
    const flags = [
      dlJob ? `<span class="badge accent">${dlJob.cancelling ? '取消中…' : (dlJob.total > 0 ? `下载中 ${dlPct}%` : '下载中…')}</span>` : '',
      b.file && !b.fileExists ? '<span class="badge warn">正文缺失</span>' : '',
      b.uncataloged ? '<span class="badge warn">未编目</span>' : '',
      S.newKeys.has(b.key) ? '<span class="badge new">新</span>' : '',
      ...cleanTags.map((t) => `<span class="badge">${esc(t)}</span>`),
    ].filter(Boolean).join('');

    const readable = isReadableBook(b);
    return `<li class="book-card ${S.selBook === b.key ? 'active' : ''}" data-key="${esc(b.key)}" tabindex="0">
      <div class="book-cover-wrap">
        ${coverHtml(b)}
        <button type="button" class="cover-del-btn" data-quick-del="${esc(b.key)}" title="从书架删除" aria-label="从书架删除">${IC.trash}</button>
        ${readable ? `<button type="button" class="cover-read-pill" data-quick-read="${esc(b.key)}" title="直接打开阅读">${IC.bookOpen}<span>${p ? '继续' : '阅读'}</span></button>` : ''}
        ${dlJob ? `<div class="cover-dl-track"><i class="${dlJob.total > 0 ? '' : 'indeterminate'}" style="width:${dlJob.total > 0 ? dlPct : 40}%"></i></div>` : ''}
      </div>
      <div class="book-body">
        <div class="book-title-row">
          <div class="book-title">${esc(b.title)}</div>
        </div>
        <div class="book-author">${esc(b.author || '佚名')}${b.status ? ' · ' + esc(b.status) : ''}</div>
        ${flags ? `<div class="book-badges">${flags}</div>` : ''}
        ${p ? `<div class="book-progress">
          <div class="prog-row"><span>${esc(p.title || '第 ' + (p.unit + 1) + ' 章')}</span><span>${pct}%</span></div>
          <div class="prog-track"><div class="prog-fill" style="width:${pct}%"></div></div>
        </div>` : ''}
      </div>
    </li>`;
  }).join('');
}

function quickSearchChipsHtml(query, emptyHint) {
  const usable = S.sites.filter((s) => isDirectSite(s) || s.searchUrl);
  if (!usable.length) {
    return emptyHint ? `<div class="muted" style="font-size:12.5px">尚未配置书源，前往 <a href="#" data-go="sites">挑书</a> 导入或添加书源。</div>` : '';
  }
  return `<div class="quick-search-chips">${usable.map((s) =>
    `<button type="button" class="quick-chip" data-site-search="${esc(s.id)}" data-q="${esc(query)}">${isDirectSite(s) ? IC.search : IC.ext}<span>${esc(s.name)}</span></button>`
  ).join('')}</div>`;
}

function renderBookDetail() {
  const el = $('#bookDetail');
  const backdrop = $('#inspectorBackdrop');
  const b = S.books.find((x) => x.key === S.selBook);
  if (!b) {
    el.classList.add('hidden');
    if (backdrop) backdrop.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  if (backdrop) backdrop.classList.remove('hidden');
  const p = S.progress[b.key];
  const pct = p ? Math.min(100, Math.max(0, Math.round(p.percent || 0))) : 0;

  const localOk = hasLocalFile(b);
  const readable = isReadableBook(b);
  const direct0 = b.directDownloads && b.directDownloads[0];
  const dlJob = b.id ? runningJobFor(b.id) : null;
  const dlPct = dlJob && dlJob.total > 0 ? Math.min(100, Math.round((dlJob.done / dlJob.total) * 100)) : 0;

  let primaryBtn = '';
  if (readable) {
    primaryBtn = `<button class="btn primary lg" data-act="read">${IC.bookOpen}<span>${p ? '继续阅读' : (localOk ? '开始阅读' : '在线阅读')}</span></button>`;
  } else if (b.uncataloged) {
    primaryBtn = `<button class="btn primary lg" data-act="catalog">${IC.plus}<span>加入书目</span></button>`;
  } else {
    primaryBtn = `<button class="btn primary lg" data-act="import">${IC.upload}<span>导入正文</span></button>`;
  }

  let secondaryBtn = '';
  if (b.uncataloged && readable) {
    secondaryBtn = `<button class="btn" data-act="catalog">${IC.plus}<span>加入书目</span></button>`;
  } else if (!localOk && b.canReadOnline) {
    secondaryBtn = `<button class="btn" data-act="pull-txt" ${dlJob ? 'disabled' : ''}>${IC.download}<span>${dlJob ? (dlJob.total > 0 ? `下载中 ${dlPct}%` : '下载中…') : '下载到本地'}</span></button>`;
  } else if (!localOk && direct0) {
    secondaryBtn = `<button class="btn" data-act="pull-direct" ${dlJob ? 'disabled' : ''}>${IC.download}<span>${dlJob ? '下载中…' : '下载到本地'}</span></button>`;
  } else if (localOk) {
    secondaryBtn = `<button class="btn" data-act="export">${IC.download}<span>导出 ${esc((b.format || 'txt').toUpperCase())}</span></button>`;
  }

  const hasCatalogTargets = b.uncataloged && S.books.some((x) => !x.uncataloged);
  const menuItems = [
    !b.uncataloged ? `<button type="button" data-act="edit">${IC.edit}<span>编辑书目信息</span></button>` : '',
    hasCatalogTargets ? `<button type="button" data-act="link-existing">${IC.plus}<span>关联到已有书目</span></button>` : '',
    !b.uncataloged && localOk && b.canReadOnline ? `<button type="button" data-act="pull-txt" ${dlJob ? 'disabled' : ''}>${IC.download}<span>更新本地正文</span></button>` : '',
    !b.uncataloged && (readable || b.file) ? `<button type="button" data-act="import">${IC.upload}<span>${b.file ? '替换本地正文' : '导入本地正文'}</span></button>` : '',
    !b.uncataloged ? `<button type="button" data-act="upload-cover">${IC.upload}<span>${b.cover && b.coverExists ? '更换封面图片' : '上传封面图片'}</span></button>` : '',
    p ? `<button type="button" data-act="reset-progress">${IC.close}<span>重置阅读进度</span></button>` : '',
    !b.uncataloged && ((b.cover && b.coverExists) || b.coverUrl) ? `<button type="button" data-act="clear-cover">${IC.trash}<span>移除自定义封面</span></button>` : '',
    !b.uncataloged && localOk && (b.canReadOnline || (b.sources && b.sources.length)) ? `<button type="button" data-act="clear-file">${IC.trash}<span>仅移除本地正文</span></button>` : '',
    '<div class="more-menu-sep"></div>',
    `<button type="button" class="danger" data-act="delete">${IC.trash}<span>移出书架</span></button>`,
  ].filter(Boolean).join('');

  el.innerHTML = `
    <div class="inspector-hero-card">
      <div class="inspector-top">
        <span class="inspector-top-label">书目详情</span>
        <button class="icon-btn sm" data-act="close" title="关闭详情 (Esc)">${IC.close}</button>
      </div>

      <div class="inspector-hero">
        ${coverHtml(b, 'lg')}
        <div style="min-width:0;flex:1">
          <h1>${esc(b.title)}</h1>
          <div class="inspector-meta">${esc([b.author || '佚名', b.status, b.wordCount].filter(Boolean).join(' · '))}</div>
          ${b.lastChapter ? `<div class="inspector-meta">最新：${esc(b.lastChapter)}</div>` : ''}
          ${b.aliases && b.aliases.length ? `<div class="inspector-meta">又名：${esc(b.aliases.join('、'))}</div>` : ''}
          ${(b.tags || []).length ? `<div class="book-badges" style="margin-top:10px">${b.tags.map((t) => `<span class="badge">${esc(t)}</span>`).join('')}</div>` : ''}
        </div>
      </div>
    </div>

    ${b.uncataloged ? `<div class="callout warn">${IC.alert}<div>该文件尚未建立书目信息。点击「加入书目」后可补充作者、封面与标签，已有阅读进度会自动保留。</div></div>` : ''}

    <div class="inspector-actions">
      ${primaryBtn}
      ${secondaryBtn}
      <details class="more-menu">
        <summary class="btn" title="更多操作" aria-label="更多操作">${IC.more}</summary>
        <div class="more-menu-panel">${menuItems}</div>
      </details>
    </div>

    ${dlJob ? `<div class="inspector-dl-box">
      <div class="idl-top">
        <span>${esc(jobStatusLabel(dlJob))}</span>
        <button type="button" class="btn ghost sm" data-act="cancel-dl" data-job-id="${esc(dlJob.id)}" ${dlJob.cancelling ? 'disabled' : ''}>${dlJob.cancelling ? '正在取消…' : '取消下载'}</button>
      </div>
      <div class="prog-track"><div class="prog-fill ${dlJob.total > 0 ? '' : 'indeterminate'}" style="width:${dlJob.total > 0 ? dlPct : 42}%"></div></div>
      ${dlJob.currentTitle ? `<div class="idl-sub">${esc(dlJob.currentTitle)}</div>` : ''}
    </div>` : ''}

    ${p ? `<div class="progress-card">
      <div class="pc-top"><span>${esc(p.title || '第 ' + (p.unit + 1) + ' 章')}</span><strong>${pct}%</strong></div>
      <div class="prog-track"><div class="prog-fill" style="width:${pct}%"></div></div>
      <div class="pc-time">上次阅读：${new Date(p.updatedAt).toLocaleString()}</div>
    </div>` : ''}

    ${b.summary ? `<div class="inspector-section"><h3>简介</h3><div class="pre" style="font-size:13.5px;color:var(--text-2)">${esc(b.summary)}</div></div>` : ''}

    <div class="inspector-section">
      <h3>原站与资源入口</h3>
      ${b.sources && b.sources.length ? `<ul class="source-list">${b.sources.map((s, i) => `
        <li class="source-item">
          <div class="source-meta">
            <div class="source-platform">${esc(s.platform || '原站链接')}${s.kind ? ` <span class="badge ${SITE_KIND_BADGE[s.kind] || ''}">${esc(s.kind)}</span>` : ''}${s.note ? ` <span class="muted" style="font-weight:400">· ${esc(s.note)}</span>` : ''}</div>
            <div class="source-url">${esc(s.url)}</div>
          </div>
          <button class="btn sm" data-act="open" data-i="${i}">${IC.ext}<span>打开</span></button>
        </li>`).join('')}</ul>`
        : '<div class="muted" style="font-size:13px">暂无站点入口</div>'}
    </div>

    <div class="inspector-section">
      <h3>在书源中搜索本书</h3>
      ${quickSearchChipsHtml(b.title, true)}
    </div>

    ${b.notes ? `<div class="inspector-section"><h3>备注</h3><div class="pre muted" style="font-size:13px">${esc(b.notes)}</div></div>` : ''}

    <details class="tech-details">
      <summary><span>文件与索引信息</span>${IC.chev}</summary>
      <div class="kv">
        <div>书籍 ID</div><div><code>${esc(b.id || '（未编目）')}</code></div>
        <div>本地正文</div><div>${b.file ? `<code>${esc(b.file)}</code>` : '—'}</div>
        <div>本地封面</div><div>${b.cover ? `<code>${esc(b.cover)}</code>${b.coverExists ? '' : '（缺失）'}` : '—'}</div>
        ${b.onlineSourceName ? `<div>在线书源</div><div>${esc(b.onlineSourceName)}</div>` : ''}
        ${b.catalogPath ? `<div>书目文件</div><div><code>${esc(b.catalogPath)}</code></div>` : ''}
        ${b.foundVia ? `<div>找书记录</div><div><code>${esc(b.foundVia)}</code></div>` : ''}
      </div>
    </details>`;
}

/* ---------------- 站内挑书 & 书源管理 ---------------- */
function setSiteMode(mode) {
  S.siteMode = mode;
  $$('#siteModeTabs button').forEach((b) => b.classList.toggle('active', b.dataset.smode === mode));
  $('#discoverPane').classList.toggle('hidden', mode !== 'discover');
  $('#manageSitesPane').classList.toggle('hidden', mode !== 'manage');
  const form = $('#discoverForm');
  if (form) form.classList.toggle('hidden', mode !== 'discover');
  const bar = $('.sites-top-bar');
  if (bar) bar.classList.toggle('manage-mode', mode === 'manage');
}

function renderExploreChipsHtml(site, cats) {
  const q = String(S.exploreFilter || '').trim().toLowerCase();
  const isExpanded = !!S.exploreExpanded || !!q;
  const filtered = q
    ? cats.filter((c) => !c.isGroup && String(c.title || '').toLowerCase().includes(q))
    : (isExpanded ? cats : cats.filter((c) => !c.isGroup).slice(0, 14));
  const activeUrl = S.exploreActive && S.exploreActive.siteId === site.id ? S.exploreActive.url : '';
  if (!filtered.length) {
    return '<span class="muted" style="font-size:12px">无匹配频道</span>';
  }
  return filtered.map((c) => c.isGroup
    ? `<span class="explore-group">${esc(c.title)}</span>`
    : `<button type="button" class="explore-chip ${activeUrl === c.url ? 'active' : ''}" data-ex-url="${esc(c.url)}" data-ex-title="${esc(c.title)}">${esc(c.title)}</button>`
  ).join('');
}

function updateExploreChipsOnly() {
  const bar = $('#discoverExploreBar');
  const site = S.discoverSiteId ? S.sites.find((s) => s.id === S.discoverSiteId) : null;
  const entry = site && S.exploreCats[site.id];
  const wrap = bar && $('[data-ex-chips]', bar);
  if (!site || !entry || !wrap) return;
  const cats = entry.categories || [];
  const q = String(S.exploreFilter || '').trim();
  const isExpanded = !!S.exploreExpanded || !!q;
  wrap.classList.toggle('expanded', isExpanded);
  wrap.classList.toggle('has-groups', isExpanded && !q && cats.some((c) => c.isGroup));
  wrap.innerHTML = renderExploreChipsHtml(site, cats);
}

function renderExploreBar() {
  const bar = $('#discoverExploreBar');
  const site = S.discoverSiteId ? S.sites.find((s) => s.id === S.discoverSiteId) : null;
  if (!S.lib || !site || isGatedSite(site)) {
    bar.classList.add('hidden');
    bar.classList.remove('is-open');
    bar.innerHTML = '';
    return;
  }
  const varsBtn = hasSourceVarsUi(site)
    ? '<button type="button" class="btn ghost sm" data-ex-vars="1" title="源筛选与变量">筛选</button>'
    : '';
  if (!hasExplore(site)) {
    if (canDetectExplore(site)) {
      const busy = S.detectingExploreId === site.id;
      bar.classList.remove('hidden');
      bar.classList.remove('is-open');
      bar.innerHTML = `<div class="explore-row"><span class="muted" style="font-size:12.5px">该书源未写分类规则</span><button type="button" class="btn sm" data-ex-detect="${esc(site.id)}" ${busy ? 'disabled' : ''}>${busy ? '探测分类中…' : '自动探测分类'}</button>${varsBtn}</div>`;
    } else {
      bar.classList.add('hidden');
      bar.classList.remove('is-open');
      bar.innerHTML = '';
    }
    return;
  }
  bar.classList.remove('hidden');
  const entry = S.exploreCats[site.id];
  if (!entry || entry.loading) {
    bar.classList.remove('is-open');
    bar.innerHTML = `<div class="explore-row"><span class="muted" style="font-size:12px">加载频道…</span>${varsBtn}</div>`;
    return;
  }
  if (entry.error) {
    bar.classList.remove('is-open');
    bar.innerHTML = `<div class="explore-row"><span class="muted" style="font-size:12px">${esc(entry.error)}</span>${varsBtn}</div>`;
    return;
  }
  const cats = entry.categories || [];
  const channelCount = cats.filter((c) => !c.isGroup).length;
  if (!channelCount) {
    if (varsBtn) {
      bar.classList.remove('is-open');
      bar.innerHTML = `<div class="explore-row">${varsBtn}</div>`;
    } else {
      bar.classList.add('hidden');
      bar.classList.remove('is-open');
      bar.innerHTML = '';
    }
    return;
  }
  const q = String(S.exploreFilter || '').trim();
  const isExpanded = !!S.exploreExpanded || !!q;
  bar.classList.toggle('is-open', isExpanded);
  if (!isExpanded) {
    bar.innerHTML = `
      <div class="explore-row">
        <div class="explore-chips" data-ex-chips="1">${renderExploreChipsHtml(site, cats)}</div>
        <div class="explore-bar-actions">
          ${channelCount > 14 ? `<button type="button" class="btn ghost sm" data-ex-toggle="1">全部 (${channelCount})</button>` : ''}
          ${varsBtn}
        </div>
      </div>`;
    return;
  }
  const hasGroups = !q && cats.some((c) => c.isGroup);
  bar.innerHTML = `
    <div class="explore-bar-head">
      <span class="muted">${esc(site.name)} · ${channelCount} 个频道</span>
      <div class="explore-bar-actions">
        ${channelCount > 24 ? `<input type="search" class="explore-filter-input" data-ex-filter="1" value="${esc(S.exploreFilter)}" placeholder="搜频道…">` : ''}
        ${varsBtn}
        <button type="button" class="btn ghost sm" data-ex-toggle="1">收起</button>
      </div>
    </div>
    <div class="explore-chips expanded${hasGroups ? ' has-groups' : ''}" data-ex-chips="1">
      ${renderExploreChipsHtml(site, cats)}
    </div>`;
}

async function loadExploreCats(siteId) {
  const site = S.sites.find((s) => s.id === siteId);
  if (!site || !hasExplore(site)) return [];
  const cached = S.exploreCats[siteId];
  if (cached && cached.loaded) return cached.categories;
  S.exploreCats[siteId] = { loaded: false, loading: true, categories: [], error: '' };
  renderExploreBar();
  try {
    const data = await api('/api/discover/explore-cats?siteId=' + encodeURIComponent(siteId));
    S.exploreCats[siteId] = { loaded: true, loading: false, categories: data.categories || [], error: '' };
  } catch (e) {
    S.exploreCats[siteId] = { loaded: false, loading: false, categories: [], error: e.message };
  }
  renderExploreBar();
  return (S.exploreCats[siteId] && S.exploreCats[siteId].categories) || [];
}

async function detectSiteExplore(siteId, { autoBrowse = true } = {}) {
  if (!S.lib || !siteId || S.detectingExploreId) return;
  S.detectingExploreId = siteId;
  renderExploreBar();
  renderSites();
  try {
    const res = await api('/api/sites/detect-explore', { body: { siteId } });
    setLibrary(res.library);
    const cats = res.categories || [];
    S.exploreCats[siteId] = { loaded: true, loading: false, categories: cats, error: '' };
    toast(`已探测到 ${cats.length} 个分类${res.supportsPaging ? '（支持翻页）' : ''}，抽样验证 ${res.sampleCount} 本`);
    renderAll();
    if (autoBrowse && cats.length) {
      const first = cats.find((c) => !c.isGroup && c.url);
      if (first) {
        if (S.siteMode !== 'discover') setSiteMode('discover');
        S.discoverSiteId = siteId;
        await runExplore(siteId, first.url, first.title, 1);
      }
    }
  } finally {
    S.detectingExploreId = '';
    renderExploreBar();
    renderSites();
  }
}

async function runExplore(siteId, url, title, pageNum = 1) {
  if (!S.lib || !siteId || !url) return;
  if (S.discoverCtrl) { try { S.discoverCtrl.abort(); } catch {} }
  const ctrl = new AbortController();
  S.discoverCtrl = ctrl;
  const seq = ++S.discoverSeq;
  S.discoverSiteId = siteId;
  S.exploreActive = { siteId, url, title, page: pageNum, hasMore: false };
  S.discoverLoading = true;
  S.discoverTouched = true;
  resetDiscoverFilters();
  renderDiscover();
  try {
    const params = new URLSearchParams({ siteId, url, page: String(pageNum) });
    const data = await api('/api/discover/explore?' + params.toString(), { signal: ctrl.signal });
    if (seq !== S.discoverSeq) return [];
    S.discoverResults = data.results || [];
    S.exploreActive = { siteId, url, title, page: data.page || pageNum, hasMore: !!data.hasMore };
    S.discoverStatuses = [{ id: siteId, name: `${data.siteName} · ${title}`, ok: true, count: S.discoverResults.length }];
    return S.discoverResults;
  } catch (e) {
    if ((e && e.name === 'AbortError') || seq !== S.discoverSeq) return [];
    S.discoverResults = [];
    S.discoverStatuses = [{ id: siteId, name: title || '加载失败', ok: false, count: 0, error: e.message }];
    return [];
  } finally {
    if (seq === S.discoverSeq) {
      if (S.discoverCtrl === ctrl) S.discoverCtrl = null;
      S.discoverLoading = false;
      renderDiscover();
    }
  }
}

function dedupPickTags(it, limit = 5) {
  const skip = new Set(
    [it.status, it.ratingText, it.popularity, it.wordCount]
      .map((x) => String(x || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const out = [];
  const seen = new Set();
  for (const raw of it.tags || []) {
    const t = String(raw || '').trim();
    const k = t.toLowerCase();
    if (!t || skip.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

function getFilteredDiscoverEntries() {
  const f = S.discoverFilter || 'all';
  const entries = [];
  for (let i = 0; i < S.discoverResults.length; i++) {
    const it = S.discoverResults[i];
    const st = String(it.status || '');
    const tags = Array.isArray(it.tags) ? it.tags : [];
    const dls = Array.isArray(it.downloads) ? it.downloads : [];
    if (f === 'done' && !/完结|完本/.test(st) && !tags.some((t) => /完结|完本/.test(t))) continue;
    if (f === 'serial' && !/连载/.test(st) && !tags.some((t) => /连载/.test(t))) continue;
    if (f === 'rated' && !(Number.isFinite(Number(it.rating)) && it.rating !== null && it.rating !== '')) continue;
    if (f === 'read' && !it.canPullChapters) continue;
    if (f === 'dl' && !dls.length) continue;
    entries.push({ it, origIdx: i });
  }
  if (S.discoverSort === 'rating') {
    entries.sort((a, b) => {
      const ra = a.it.rating !== null && a.it.rating !== undefined && a.it.rating !== '' ? Number(a.it.rating) : -1;
      const rb = b.it.rating !== null && b.it.rating !== undefined && b.it.rating !== '' ? Number(b.it.rating) : -1;
      return (rb - ra) || (a.origIdx - b.origIdx);
    });
  } else if (S.discoverSort === 'words') {
    entries.sort((a, b) => ((Number(b.it.wordCountNum) || 0) - (Number(a.it.wordCountNum) || 0)) || (a.origIdx - b.origIdx));
  }
  return entries;
}

function renderDiscoverMetaBar(shownCount) {
  const metaBar = $('#discoverMetaBar');
  const statusEl = $('#discoverStatuses');
  const realStatuses = (S.discoverStatuses || []).filter((st) => st.id !== '_more');
  const badCount = realStatuses.filter((st) => !st.ok || (st.count === 0 && !st.note)).length;
  const noteStatus = realStatuses.length === 1 && realStatuses[0].note ? realStatuses[0].note : '';
  const hasResults = S.discoverResults.length > 0;
  if (!S.lib || S.discoverLoading || (!hasResults && !realStatuses.length)) {
    metaBar.classList.add('hidden');
    statusEl.classList.add('hidden');
    metaBar.innerHTML = '';
    statusEl.innerHTML = '';
    return;
  }
  const parts = [];
  if (hasResults) {
    parts.push(shownCount === S.discoverResults.length ? `共 ${shownCount} 本` : `显示 ${shownCount} / ${S.discoverResults.length} 本`);
  } else if (noteStatus) {
    parts.push(noteStatus);
  }
  if (badCount > 0 && !noteStatus) {
    parts.push(`${badCount} 个源无结果或失败`);
  }
  const selSite = S.discoverSiteId ? S.sites.find((s) => s.id === S.discoverSiteId) : null;
  const inlineVars = selSite && hasSourceVarsUi(selSite) && !hasExplore(selSite)
    ? `<button type="button" class="link-btn" data-dvars="${esc(selSite.id)}">源筛选</button>`
    : '';
  metaBar.classList.remove('hidden');
  metaBar.innerHTML = `
    <div class="discover-meta-left">
      <span>${esc(parts.join(' · ') || '暂无结果')}</span>
      ${realStatuses.length > 1 || (realStatuses.length === 1 && !realStatuses[0].ok) ? `<button type="button" class="link-btn" data-dstat-toggle="1">${S.discoverStatusOpen ? '收起' : '详情'}</button>` : ''}
      ${badCount > 0 ? '<button type="button" class="link-btn" data-dact="goto-check">检测并清理</button>' : ''}
      ${inlineVars}
    </div>
    ${hasResults ? `<div class="discover-meta-right">
      <select class="discover-mini-select" data-dfilter-sel="1" aria-label="筛选">
        <option value="all" ${S.discoverFilter === 'all' ? 'selected' : ''}>全部</option>
        <option value="done" ${S.discoverFilter === 'done' ? 'selected' : ''}>完结</option>
        <option value="serial" ${S.discoverFilter === 'serial' ? 'selected' : ''}>连载</option>
        <option value="rated" ${S.discoverFilter === 'rated' ? 'selected' : ''}>有评分</option>
        <option value="read" ${S.discoverFilter === 'read' ? 'selected' : ''}>可直读</option>
        <option value="dl" ${S.discoverFilter === 'dl' ? 'selected' : ''}>有直链</option>
      </select>
      <select class="discover-mini-select" data-dsort="1" aria-label="排序">
        <option value="default" ${S.discoverSort === 'default' ? 'selected' : ''}>默认排序</option>
        <option value="rating" ${S.discoverSort === 'rating' ? 'selected' : ''}>按评分</option>
        <option value="words" ${S.discoverSort === 'words' ? 'selected' : ''}>按字数</option>
      </select>
    </div>` : ''}`;

  statusEl.classList.toggle('hidden', !S.discoverStatusOpen);
  statusEl.innerHTML = S.discoverStatusOpen ? S.discoverStatuses.map((st) =>
    st.ok
      ? `<span class="badge ${st.count ? 'ok' : ''}">${esc(st.name)}${st.note && !st.count ? ` · ${esc(st.note)}` : (st.id === '_more' ? '' : ` · ${st.count}`)}</span>`
      : `<span class="badge warn" title="${esc(st.error || '')}">${esc(st.name)} · ${esc((st.error || '不可用').slice(0, 24))}</span>`
  ).join('') : '';
}

function renderDiscoverList() {
  const listEl = $('#discoverList');
  const entries = getFilteredDiscoverEntries();
  renderDiscoverMetaBar(entries.length);
  if (!entries.length) {
    listEl.innerHTML = `<li class="empty-state">
      <h3>当前筛选条件下暂无结果</h3>
      <p>切回「全部」试试。</p>
    </li>`;
    return;
  }
  listEl.innerHTML = entries.map(({ it, origIdx: idx }) => {
    const dls = Array.isArray(it.downloads) ? it.downloads : [];
    const fmt = dls[0] ? dls[0].format.toUpperCase() : (it.canPullChapters ? '在线' : '原站');
    let mainBtn = '';
    if (it.existingBookId) {
      if (it.existingHasFile || it.existingCanReadOnline) {
        mainBtn = `<button class="btn primary sm" data-dact="read-book" data-bid="${esc(it.existingBookId)}">阅读</button>`;
      } else {
        mainBtn = `<button class="btn sm" data-dact="goto-book" data-bid="${esc(it.existingBookId)}">已在书架</button>`;
      }
    } else {
      mainBtn = `<button class="btn sm" data-dact="pick" data-idx="${idx}">${IC.plus}<span>加入书架</span></button>`;
    }

    const authorLine = [it.author || '佚名', it.status, it.wordCount].filter(Boolean).join(' · ');
    const shownTags = dedupPickTags(it, 2);

    return `<li class="pick-card" data-idx="${idx}">
      <div class="pick-cover-wrap" data-dact="preview" data-idx="${idx}">${coverHtml(it, '', fmt)}</div>
      <div class="pick-body">
        <div class="pick-head">
          <div class="pick-title" data-dact="preview" data-idx="${idx}" title="${esc(it.title)}">${esc(it.title)}</div>
          <div class="pick-head-act">${mainBtn}</div>
        </div>
        <div class="pick-author">${esc(authorLine)}${it.ratingText ? ` <span class="pick-rating">★ ${esc(it.ratingText)}</span>` : ''}</div>
        ${it.summary ? `<div class="pick-summary" data-dact="preview" data-idx="${idx}">${esc(it.summary)}</div>` : ''}
        <div class="pick-foot">
          <span class="badge">${esc(it.sourceName)}</span>
          ${shownTags.map((t) => `<span class="badge">${esc(t)}</span>`).join('')}
          <span class="spacer"></span>
          ${it.url ? `<button class="icon-btn sm" data-dact="open-ext" data-url="${esc(it.url)}" title="原页">${IC.ext}</button>` : ''}
        </div>
      </div>
    </li>`;
  }).join('');
}

function renderDiscover() {
  const usableCount = S.lib ? S.sites.filter(isUsableSite).length : 0;
  $('#siteCountBadge').textContent = S.lib ? (usableCount === S.sites.length ? `${S.sites.length}` : `${usableCount}/${S.sites.length}`) : '';
  const chipBar = $('#discoverSourceBar');
  const srcSelect = $('#discoverSourceSelect');
  const listEl = $('#discoverList');
  const pagerEl = $('#discoverPager');

  if (!S.lib) {
    chipBar.innerHTML = '';
    srcSelect.classList.add('hidden');
    $('#discoverExploreBar').classList.add('hidden');
    renderDiscoverMetaBar(0);
    pagerEl.classList.add('hidden');
    listEl.innerHTML = `<li class="empty-state">
      <h3>请先连接书库</h3>
      <button class="btn primary" data-go="library">连接书库</button>
    </li>`;
    return;
  }

  const directSites = S.sites.filter(isUsableSite);
  if (S.discoverSiteId && !directSites.some((s) => s.id === S.discoverSiteId)) S.discoverSiteId = '';

  if (directSites.length > 8) {
    chipBar.innerHTML = '';
    srcSelect.classList.remove('hidden');
    srcSelect.innerHTML = [
      `<option value="">全部书源 (${directSites.length})</option>`,
      ...directSites.map((s) => `<option value="${esc(s.id)}" ${S.discoverSiteId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`),
    ].join('');
  } else {
    srcSelect.classList.add('hidden');
    const selSite = S.discoverSiteId ? directSites.find((s) => s.id === S.discoverSiteId) : null;
    chipBar.innerHTML = directSites.length ? [
      `<button type="button" class="source-chip ${!S.discoverSiteId ? 'active' : ''}" data-dsite="">全部</button>`,
      ...directSites.map((s) => `<button type="button" class="source-chip ${S.discoverSiteId === s.id ? 'active' : ''}" data-dsite="${esc(s.id)}">${esc(s.name)}</button>`),
      ...(selSite && hasSourceVarsUi(selSite) && !hasExplore(selSite)
        ? [`<button type="button" class="btn ghost sm" data-dvars="${esc(selSite.id)}">筛选</button>`]
        : []),
    ].join('') : '';
  }

  renderExploreBar();

  if (S.discoverLoading) {
    renderDiscoverMetaBar(0);
    pagerEl.classList.add('hidden');
    listEl.innerHTML = `<li class="loading-state"><div class="spinner"></div><div>${S.exploreActive ? `正在加载「${esc(S.exploreActive.title)}」…` : '搜索中…'}</div></li>`;
    return;
  }

  if (!directSites.length) {
    renderDiscoverMetaBar(0);
    pagerEl.classList.add('hidden');
    const hasOld = S.sites.length > 0;
    listEl.innerHTML = `<li class="empty-state">
      <h3>${hasOld ? '当前没有可用书源' : '还没有添加书源'}</h3>
      <p>${hasOld ? '已有书源已失效或被过滤，可在书源页清理或重新导入。' : '导入书源链接、JSON 文件，或手动添加你的电子书库即可开始挑书。'}</p>
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
        <button class="btn primary" data-dact="import-json">导入书源</button>
        ${hasOld ? '<button class="btn" data-dact="goto-check">管理书源</button>' : '<button class="btn" data-dact="add-opds">手动添加</button>'}
      </div>
    </li>`;
    return;
  }

  if (!S.discoverResults.length) {
    renderDiscoverMetaBar(0);
    pagerEl.classList.add('hidden');
    const hasBrowse = directSites.some(isBrowsableSite);
    listEl.innerHTML = `<li class="empty-state">
      <h3>${S.discoverTouched ? '没有找到结果' : '搜一本想看的书'}</h3>
      <p>${S.discoverTouched ? '换个关键词、切换书源，或检测清理无效源。' : '输入书名或作者检索，也可以随便逛逛。'}</p>
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
        ${!S.discoverTouched && hasBrowse ? '<button class="btn primary" data-dact="browse-now">随便逛逛</button>' : ''}
        ${S.discoverTouched ? '<button class="btn" data-dact="goto-check">检测并清理无效源</button>' : ''}
      </div>
    </li>`;
    return;
  }

  renderDiscoverList();

  if (S.exploreActive && (S.exploreActive.page > 1 || S.exploreActive.hasMore)) {
    pagerEl.classList.remove('hidden');
    pagerEl.innerHTML = `
      <button type="button" class="btn sm" data-ex-page="${S.exploreActive.page - 1}" ${S.exploreActive.page <= 1 ? 'disabled' : ''}>上一页</button>
      <span class="muted">第 ${S.exploreActive.page} 页</span>
      <button type="button" class="btn sm" data-ex-page="${S.exploreActive.page + 1}" ${!S.exploreActive.hasMore ? 'disabled' : ''}>下一页</button>`;
  } else {
    pagerEl.classList.add('hidden');
    pagerEl.innerHTML = '';
  }
}

async function runDiscover(query, siteId) {
  if (!S.lib) { toast('请先连接书库', true); return; }
  if (S.discoverCtrl) { try { S.discoverCtrl.abort(); } catch {} }
  const ctrl = new AbortController();
  S.discoverCtrl = ctrl;
  const seq = ++S.discoverSeq;
  const q = String(query ?? $('#siteQuery').value).trim();
  const sid = siteId !== undefined ? siteId : S.discoverSiteId;
  S.discoverSiteId = sid;
  S.exploreActive = null;
  S.discoverLoading = true;
  S.discoverTouched = true;
  resetDiscoverFilters();
  renderDiscover();
  const btn = $('#discoverSearchBtn');
  if (btn) btn.textContent = '搜索中…';
  try {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (sid) params.set('siteId', sid);
    const data = await api('/api/discover/search?' + params.toString(), { signal: ctrl.signal });
    if (seq !== S.discoverSeq) return;
    S.discoverResults = data.results || [];
    S.discoverStatuses = data.statuses || [];
  } catch (e) {
    if ((e && e.name === 'AbortError') || seq !== S.discoverSeq) return;
    throw e;
  } finally {
    if (seq === S.discoverSeq) {
      if (S.discoverCtrl === ctrl) S.discoverCtrl = null;
      S.discoverLoading = false;
      if (btn) btn.textContent = '搜索';
      renderDiscover();
    }
  }
}

async function pickResult(idx, btnEl) {
  const it = S.discoverResults[idx];
  if (!it) return;
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = '加入中…';
  }
  try {
    const r = await api('/api/discover/pick', {
      body: {
        sourceId: it.sourceId,
        sourceName: it.sourceName,
        sourceKind: it.sourceKind,
        title: it.title,
        author: it.author,
        status: it.status,
        tags: it.tags,
        summary: it.summary,
        coverUrl: it.coverUrl || '',
        wordCount: it.wordCount || '',
        lastChapter: it.lastChapter || '',
        url: it.url,
        downloads: it.downloads || [],
        existingBookId: it.existingBookId,
      },
    });
    setLibrary(r.library);
    for (const row of S.discoverResults) {
      if (row.title === it.title && (row.author || '') === (it.author || '')) {
        row.existingBookId = r.book.id;
        row.existingHasFile = !!(r.book.file && r.book.fileExists);
        row.existingCanReadOnline = !!r.book.canReadOnline;
      }
    }
    renderAll();
    toast(`《${r.book.title}》已加入书架，回到书架即可阅读或下载 TXT`);
  } catch (e) {
    renderDiscover();
    throw e;
  }
}

function previewResult(idx) {
  const it = S.discoverResults[idx];
  if (!it) return;
  const fmtOf = () => {
    const d0 = it.downloads && it.downloads[0];
    return d0 ? (d0.label || d0.format.toUpperCase()) : (it.canPullChapters ? '在线' : '原站');
  };
  const metaTextOf = () => [it.author || '佚名', it.status, it.wordCount, `来源：${it.sourceName}`].filter(Boolean).join(' · ');
  const tagsHtmlOf = () => [
    it.ratingText ? `<span class="badge rating">★ ${esc(it.ratingText)}</span>` : '',
    it.popularity ? `<span class="badge hot">${esc(it.popularity)}</span>` : '',
    ...dedupPickTags(it, 20).map((t) => `<span class="badge">${esc(t)}</span>`),
  ].join('');
  const extraHtmlOf = () => {
    const lines = [];
    const lastCh = [it.lastChapter, it.updatedAt].filter(Boolean).join(' · ');
    if (lastCh) lines.push(`<div class="muted" style="font-size:12.5px;margin-bottom:6px">最新章节：${esc(lastCh)}</div>`);
    if (it.downloads && it.downloads.length) {
      lines.push(`<div class="muted" style="font-size:12.5px;margin-bottom:6px">可用直链：${it.downloads.map((d) => esc(d.label || d.format.toUpperCase())).join(' / ')}</div>`);
    }
    return lines.join('');
  };
  const html = `
    <div style="display:flex;gap:14px;align-items:flex-start;margin-bottom:14px">
      <div id="previewCoverSlot">${coverHtml(it, 'lg', fmtOf())}</div>
      <div style="min-width:0;flex:1">
        <div style="font-size:18px;font-weight:650;margin-bottom:4px">${esc(it.title)}</div>
        <div id="previewMetaSlot" class="muted" style="font-size:13px;margin-bottom:8px">${esc(metaTextOf())}</div>
        <div id="previewTagsSlot" class="pick-tags">${tagsHtmlOf()}</div>
      </div>
    </div>
    <div id="previewSummarySlot">${it.summary ? `<div class="pre" style="font-size:13.5px;color:var(--text-2);margin-bottom:12px">${esc(it.summary)}</div>` : `<div class="muted" style="margin-bottom:12px">${it.hasBookInfo && !it._infoLoaded ? '正在从详情页补全封面与简介…' : '暂无简介'}</div>`}</div>
    <div data-preview-extra="1">${extraHtmlOf()}</div>
    ${it.hasReviews ? '<div data-preview-reviews="1" style="margin-top:12px"><button type="button" class="btn sm" data-load-reviews="1">加载站内书评</button></div>' : ''}`;
  const canReadNow = !!(it.existingBookId && (it.existingHasFile || it.existingCanReadOnline));
  const okText = canReadNow ? '立即阅读' : (it.existingBookId ? '去书架查看' : '加入书架');
  if (S.previewCtrl) { try { S.previewCtrl.abort(); } catch {} }
  const previewCtrl = new AbortController();
  S.previewCtrl = previewCtrl;
  const pSeq = ++S.previewSeq;
  openForm('书目预览', html, async () => {
    if (canReadNow) await openBook(it.existingBookId);
    else if (it.existingBookId) { S.selBook = it.existingBookId; switchView('library'); renderBooks(); renderBookDetail(); }
    else await pickResult(idx);
  }, okText, 'primary');
  const dlg = $('#modal');
  dlg.onclose = () => {
    if (S.previewCtrl === previewCtrl) {
      try { previewCtrl.abort(); } catch {}
      S.previewCtrl = null;
    }
  };

  const bodyEl = $('#modalBody');
  const revBtn = $('[data-load-reviews]', bodyEl);
  if (revBtn) {
    revBtn.onclick = async () => {
      const slot = $('[data-preview-reviews]', bodyEl);
      revBtn.disabled = true;
      revBtn.textContent = '正在加载书评…';
      try {
        const r = await api(`/api/discover/reviews?siteId=${encodeURIComponent(it.sourceId)}&bookUrl=${encodeURIComponent(it.url)}`, { signal: previewCtrl.signal });
        if (pSeq !== S.previewSeq || !dlg.open) return;
        const list = (r && r.reviews) || [];
        if (!slot) return;
        if (!list.length) {
          slot.innerHTML = '<div class="muted" style="font-size:12.5px">暂无可解析的站内书评</div>';
          return;
        }
        slot.innerHTML = `<div class="field-caption" style="margin-bottom:6px">站内书评（${list.length}）</div><div class="preview-review-list">${list.map((rv) => `
          <div class="preview-review-item">
            <div class="preview-review-head"><strong>${esc(rv.author || '书友')}</strong>${rv.time ? `<span class="muted">${esc(rv.time)}</span>` : ''}</div>
            <div class="preview-review-body">${esc(rv.content)}</div>
          </div>`).join('')}</div>`;
      } catch (e) {
        if ((e && e.name === 'AbortError') || pSeq !== S.previewSeq || !dlg.open) return;
        if (slot) slot.innerHTML = `<div class="muted" style="font-size:12.5px;color:var(--warn)">书评加载失败：${esc(e.message)}</div>`;
      }
    };
  }

  const loadPreviewInfo = () => {
    const sSlotInit = $('#previewSummarySlot');
    if (sSlotInit && !it.summary) sSlotInit.innerHTML = '<div class="muted" style="margin-bottom:12px">正在从详情页补全封面与简介…</div>';
    api(`/api/discover/info?siteId=${encodeURIComponent(it.sourceId)}&bookUrl=${encodeURIComponent(it.url)}`, { signal: previewCtrl.signal }).then((r) => {
      const info = r && r.info;
      it._infoLoaded = true;
      if (info) {
        if (info.coverUrl && !it.coverUrl) it.coverUrl = info.coverUrl;
        if (info.summary && (!it.summary || info.summary.length > it.summary.length)) it.summary = info.summary;
        if (info.author && !it.author) it.author = info.author;
        if (info.status && !it.status) it.status = info.status;
        if (info.wordCount && !it.wordCount) it.wordCount = info.wordCount;
        if (info.wordCountNum && !it.wordCountNum) it.wordCountNum = info.wordCountNum;
        if (info.rating !== null && info.rating !== undefined && (it.rating === null || it.rating === undefined)) it.rating = info.rating;
        if (info.ratingText && !it.ratingText) it.ratingText = info.ratingText;
        if (info.popularity && !it.popularity) it.popularity = info.popularity;
        if (info.updatedAt && !it.updatedAt) it.updatedAt = info.updatedAt;
        if (info.lastChapter && !it.lastChapter) it.lastChapter = info.lastChapter;
        if (Array.isArray(info.tags) && info.tags.length) {
          it.tags = [...new Set([...(it.tags || []), ...info.tags])];
        }
        if (Array.isArray(info.downloads) && info.downloads.length) {
          const seen = new Set((it.downloads || []).map((d) => d.url));
          it.downloads = [...(it.downloads || [])];
          for (const d of info.downloads) {
            if (d && d.url && !seen.has(d.url)) { seen.add(d.url); it.downloads.push(d); }
          }
        }
      }
      if (pSeq !== S.previewSeq || !dlg.open) return;
      const cSlot = $('#previewCoverSlot');
      const mSlot = $('#previewMetaSlot');
      const tSlot = $('#previewTagsSlot');
      const sSlot = $('#previewSummarySlot');
      const eSlot = $('[data-preview-extra]', $('#modalBody'));
      if (cSlot) cSlot.innerHTML = coverHtml(it, 'lg', fmtOf());
      if (mSlot) mSlot.textContent = metaTextOf();
      if (tSlot) tSlot.innerHTML = tagsHtmlOf();
      if (sSlot) sSlot.innerHTML = it.summary ? `<div class="pre" style="font-size:13.5px;color:var(--text-2);margin-bottom:12px">${esc(it.summary)}</div>` : '<div class="muted" style="margin-bottom:12px">暂无简介</div>';
      if (eSlot) eSlot.innerHTML = extraHtmlOf();
      renderDiscoverList();
    }).catch((e) => {
      if ((e && e.name === 'AbortError') || pSeq !== S.previewSeq || !dlg.open) return;
      const sSlot = $('#previewSummarySlot');
      if (sSlot && !it.summary) {
        sSlot.innerHTML = '<div class="muted" style="margin-bottom:12px">详情加载失败 <button type="button" class="link-btn" data-retry-info="1">重试</button></div>';
        const rb = $('[data-retry-info]', sSlot);
        if (rb) rb.onclick = loadPreviewInfo;
      }
    });
  };

  if (it.hasBookInfo && !it._infoLoaded && (!it.coverUrl || !it.summary || !it.author || (!it.wordCount && !(it.downloads && it.downloads.length)))) {
    loadPreviewInfo();
  }
}

async function openSourceVarsModal(site) {
  if (!site) return;
  const st = await api('/api/sites/state?siteId=' + encodeURIComponent(site.id));
  const savedPwd = new Set(st.savedPasswords || []);
  const uiControls = Array.isArray(st.loginUi) ? st.loginUi : [];
  const controlsHtml = uiControls.length ? uiControls.map((c) => {
    const curVal = st.loginInfo && Object.prototype.hasOwnProperty.call(st.loginInfo, c.name) ? st.loginInfo[c.name] : c.defaultValue;
    if (c.type === 'select') {
      const opts = c.options.length ? c.options : (curVal ? [curVal] : []);
      const hasCur = opts.includes(curVal);
      return `<label>${esc(c.name)}</label><select data-li-name="${esc(c.name)}">${!hasCur && curVal ? `<option value="${esc(curVal)}" selected>${esc(curVal)}</option>` : ''}${opts.map((o) => `<option value="${esc(o)}" ${o === curVal ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    }
    if (c.type === 'password') {
      return `<label>${esc(c.name)}</label><input type="password" autocomplete="off" data-li-name="${esc(c.name)}" value="" placeholder="${savedPwd.has(c.name) ? '已保存，留空保持不变' : '留空不填'}">`;
    }
    if (c.type === 'button') {
      return `<div style="margin:8px 0"><button type="button" class="btn sm" disabled title="不内置登录浏览器，如需登录请在原站登录后将 Cookie 填入下方请求头">${esc(c.name)} · 原站动作（不内置浏览器）</button></div>`;
    }
    return `<label>${esc(c.name)}</label><input type="text" data-li-name="${esc(c.name)}" value="${esc(curVal || '')}" placeholder="留空使用默认">`;
  }).join('') : '';

  const html = `
    <p class="form-hint" style="margin:0 0 10px">以下筛选选项与请求头仅保存在本机。${st.loginUrl ? ` <a href="#" data-sv-open-url="${esc(st.loginUrl)}">打开原站</a>` : ''}</p>
    ${controlsHtml}
    <label>源变量（<code>source.variable</code>）${st.variableComment ? ` <span class="muted">— ${esc(st.variableComment.slice(0, 120))}</span>` : ''}</label>
    <textarea data-sv-var="1" rows="3" placeholder="留空表示不设置">${esc(st.variable || '')}</textarea>
    <label>Cookie / 请求头 JSON（可选，覆盖请求头）</label>
    <input type="text" autocomplete="off" data-sv-header="1" value="" placeholder="${st.hasLoginHeader ? '已保存，留空保持不变' : '如：Cookie: sid=... 或 {&quot;Cookie&quot;:&quot;...&quot;}'}">
    ${st.hasLoginHeader ? '<label><input type="checkbox" data-sv-clear-hdr="1"> 清除已保存的 Cookie / 请求头</label>' : ''}
    <div style="margin-top:12px"><button type="button" class="btn ghost sm" data-sv-clear-all="1">清空本源全部状态</button></div>`;

  openForm(`${site.name} · 筛选 / 变量`, html, async () => {
    const bodyEl = $('#modalBody');
    const loginInfo = {};
    for (const el of $$('[data-li-name]', bodyEl)) {
      loginInfo[el.dataset.liName] = el.value;
    }
    const varEl = $('[data-sv-var]', bodyEl);
    const hdrEl = $('[data-sv-header]', bodyEl);
    const clrHdrEl = $('[data-sv-clear-hdr]', bodyEl);
    await api('/api/sites/state', {
      body: {
        siteId: site.id,
        variable: varEl ? varEl.value : '',
        loginInfo,
        loginHeader: hdrEl ? hdrEl.value.trim() : '',
        clearHeader: !!(clrHdrEl && clrHdrEl.checked),
      },
    });
    delete S.exploreCats[site.id];
    if (S.discoverSiteId === site.id && hasExplore(site)) {
      loadExploreCats(site.id);
    }
    toast(`已保存「${site.name}」的本地筛选与变量`);
  }, '保存配置', 'primary');

  const bodyEl = $('#modalBody');
  const openLink = $('[data-sv-open-url]', bodyEl);
  if (openLink) {
    openLink.onclick = (e) => { e.preventDefault(); openUrl(openLink.dataset.svOpenUrl); };
  }
  const clearAllBtn = $('[data-sv-clear-all]', bodyEl);
  if (clearAllBtn) {
    clearAllBtn.onclick = guard(async () => {
      await api('/api/sites/state', { body: { siteId: site.id, clear: true } });
      delete S.exploreCats[site.id];
      $('#modal').close('cancel');
      if (S.discoverSiteId === site.id && hasExplore(site)) loadExploreCats(site.id);
      toast(`已清空「${site.name}」的本地状态`);
    });
  }
}

function visibleSites() {
  const q = String(S.siteManageQuery || '').trim().toLowerCase();
  return S.sites.filter((s) => {
    if (S.siteKind !== 'all' && s.kind !== S.siteKind) return false;
    if (!q) return true;
    const hay = `${s.name || ''} ${s.group || ''} ${s.note || ''} ${s.homeUrl || ''}`.toLowerCase();
    return hay.includes(q);
  });
}

function invalidSiteIds() {
  return S.sites.filter((s) => isGatedSite(s) || isBadCheckedSite(s)).map((s) => s.id);
}

function updateSiteCheckControls(progressText) {
  if (progressText !== undefined) S.siteCheckMsg = progressText;
  const pruneBtn = $('#pruneSitesBtn');
  const checkBtn = $('#checkSitesBtn');
  const bar = $('#siteCheckBar');
  const bad = invalidSiteIds();
  if (pruneBtn) {
    pruneBtn.classList.toggle('hidden', !bad.length || S.siteChecking);
    pruneBtn.textContent = `清理无效 (${bad.length})`;
  }
  if (checkBtn) {
    checkBtn.disabled = S.siteChecking;
    checkBtn.textContent = S.siteChecking ? '检测中…' : '检测可用性';
  }
  if (bar) {
    if (S.siteChecking || S.siteCheckMsg) {
      bar.classList.remove('hidden');
      bar.innerHTML = `<span>${esc(S.siteCheckMsg)}</span>${S.siteChecking ? '<button type="button" class="btn ghost sm" data-check-stop="1">停止</button>' : ''}`;
    } else {
      bar.classList.add('hidden');
      bar.innerHTML = '';
    }
  }
}

async function runSitesHealthCheck() {
  if (!S.lib || S.siteChecking) return;
  const targets = S.sites.filter((s) => s.driver && s.driver !== 'link');
  if (!targets.length) { toast('没有可检测的书源'); return; }
  S.siteChecking = true;
  S.siteCheckStop = false;
  S.siteChecks = {};
  S.siteCheckMsg = '';
  let done = 0;
  let okCnt = 0;
  let badCnt = 0;
  updateSiteCheckControls(`正在检测 0 / ${targets.length}…`);
  renderSites();
  const BATCH = 8;
  try {
    for (let i = 0; i < targets.length; i += BATCH) {
      if (S.siteCheckStop) break;
      const chunk = targets.slice(i, i + BATCH).map((s) => s.id);
      const r = await api('/api/sites/check', { body: { siteIds: chunk, timeoutMs: 7500 } });
      for (const item of (r && r.results) || []) {
        S.siteChecks[item.id] = item;
        if (!item.skipped) {
          if (item.ok) okCnt++;
          else badCnt++;
        }
      }
      done += chunk.length;
      updateSiteCheckControls(`正在检测 ${Math.min(done, targets.length)} / ${targets.length} · 可用 ${okCnt} · 无效 ${badCnt}`);
      renderSites();
      renderDiscover();
    }
    const stopped = S.siteCheckStop;
    S.siteChecking = false;
    const summary = stopped
      ? `已停止：已检测 ${done} / ${targets.length}，可用 ${okCnt}，无效 ${badCnt}`
      : `检测完成：可用 ${okCnt} 个，无效 ${badCnt} 个`;
    updateSiteCheckControls(badCnt > 0 ? summary : '');
    toast(summary, badCnt > 0 && okCnt === 0);
  } catch (e) {
    S.siteChecking = false;
    updateSiteCheckControls('');
    throw e;
  }
}

async function pruneInvalidSites() {
  const ids = invalidSiteIds();
  if (!ids.length) { toast('当前没有需要清理的无效书源'); return; }
  const ok = await openConfirm('清理无效书源', `确定移除这 ${ids.length} 个失效、空结果或被过滤的书源吗？`, '只会从 sites.json 移除书源，不影响书架里已保存的书目。', '确认清理', 'danger');
  if (!ok) return;
  const r = await api('/api/sites/delete-many', { body: { ids } });
  for (const id of ids) delete S.siteChecks[id];
  S.siteCheckMsg = '';
  setLibrary(r.library);
  renderAll();
  toast(`已清理 ${r.removed} 个无效书源`);
}

function renderSites() {
  const el = $('#siteList');
  updateSiteCheckControls();
  if (!S.lib) {
    el.innerHTML = `<li class="empty-state">
      <h3>请先连接书库</h3>
      <button class="btn primary" data-go="library">连接书库</button>
    </li>`;
    return;
  }
  const list = visibleSites();
  if (!list.length) {
    el.innerHTML = `<li class="empty-state">
      <h3>${S.sites.length ? '没有匹配的书源' : '还没有书源'}</h3>
      ${S.sites.length ? '<p>试试清空筛选关键词或切换分类。</p>' : `<p>导入书源链接或文件，即可在站内直接搜索和浏览小说。</p>
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
        <button class="btn primary" data-empty-import-sites="1">导入书源</button>
        <button class="btn" data-empty-new-site="1">添加书源</button>
      </div>`}
    </li>`;
    return;
  }
  el.innerHTML = list.map((s) => {
    const tone = hashTone(s.id + s.name);
    const badgeCls = SITE_KIND_BADGE[s.kind] || '';
    const chk = S.siteChecks[s.id];
    const direct = isDirectSite(s) && !isGatedSite(s);
    let statusBadge = '';
    if (isGatedSite(s)) {
      statusBadge = `<span class="badge warn" title="已自动过滤，不再请求">已过滤：${esc(s.gates.map((g) => GATE_LABELS[g] || g).join('/'))}</span>`;
    } else if (chk && !chk.skipped) {
      statusBadge = chk.ok
        ? `<span class="badge ok">可用 · ${chk.count}本</span>`
        : `<span class="badge warn" title="${esc(chk.reason || '')}">${chk.empty ? '空结果' : '失效'}</span>`;
    }
    const noteText = (chk && !chk.ok && !chk.skipped && chk.reason)
      ? chk.reason
      : (s.note || '');
    return `<li class="site-card" data-sid="${esc(s.id)}">
      <div class="site-card-top">
        <div class="site-avatar tone-${tone}">${esc(firstGlyph(s.name))}</div>
        <div style="min-width:0;flex:1">
          <div class="site-card-title">${esc(s.name)} <span class="badge ${badgeCls}">${esc(s.kind)}</span></div>
          <div class="site-card-host" style="display:flex;flex-wrap:wrap;align-items:center;gap:4px">${statusBadge}${isExploreOnlySite(s) ? '<span class="badge">仅发现</span>' : ''}${s.hasScript ? '<span class="badge">脚本</span>' : ''}<span>${esc(hostOf(s.feedUrl || s.homeUrl || s.searchUrl))}</span></div>
        </div>
      </div>
      ${noteText ? `<div class="site-card-note">${esc(noteText)}</div>` : ''}
      <div class="site-card-actions">
        ${direct ? '<button class="btn sm" data-sact="discover">挑书</button>' : ''}
        ${canDetectExplore(s) ? `<button class="btn ghost sm" data-sact="detect-explore" ${S.detectingExploreId === s.id ? 'disabled' : ''}>${S.detectingExploreId === s.id ? '探测中…' : '探测分类'}</button>` : ''}
        ${hasSourceVarsUi(s) && !isGatedSite(s) ? '<button class="btn ghost sm" data-sact="vars">筛选</button>' : ''}
        <span class="spacer"></span>
        ${s.homeUrl ? `<button class="icon-btn sm" data-sact="home" title="首页">${IC.ext}</button>` : ''}
        <button class="icon-btn sm" data-sact="edit" title="编辑">${IC.edit}</button>
        <button class="icon-btn sm" data-sact="del" title="删除">${IC.trash}</button>
      </div>
    </li>`;
  }).join('');
}

function editSite(site) {
  site = site || { kind: '电子书库', driver: 'opds' };
  const ruleText = site.rule ? JSON.stringify(site.rule, null, 2) : '';
  openForm(site.id ? '编辑书源' : '添加书源', `
    <div class="form-grid-2">
      <div><label>站点名称 *</label><input type="text" name="name" required value="${esc(site.name || '')}" placeholder="如：我的 Calibre / 某电子书库"></div>
      <div><label>分类</label><select name="kind">${['电子书库', '正版原站', '资源站', '书评社区'].map((k) => `<option ${site.kind === k ? 'selected' : ''} value="${k}">${k}</option>`).join('')}</select></div>
    </div>
    <label>站内解析驱动</label>
    <select name="driver">${[
      ['opds', 'OPDS 1.2 / 2.0 电子书库（Calibre-Web / Kavita / Komga，可逛书单并直下 EPUB/TXT）'],
      ['legado', 'Legado 3.0 书源（支持声明式规则；含脚本需在「设置 → 书源与安全」开启）'],
      ['json', '自定义 JSON 接口（配置提取规则，站内直接出书卡）'],
      ['html', '自定义 HTML 规则（正则解析页面，站内直接出书卡）'],
      ['link', '仅外链书签（外部浏览器打开）'],
    ].map(([v, t]) => `<option ${(site.driver || 'link') === v ? 'selected' : ''} value="${v}">${t}</option>`).join('')}</select>
    <label>OPDS / 书单 Feed 地址（OPDS 或支持直接逛书单时填）</label>
    <input type="text" name="feedUrl" value="${esc(site.feedUrl || '')}" placeholder="https://my-calibre.example.com/opds">
    <label>搜索接口 / 搜索页模板（用 {q} 表示搜索词）</label>
    <input type="text" name="searchUrl" value="${esc(site.searchUrl || '')}" placeholder="https://example.com/api/search?q={q}">
    <label>站点首页链接（可选）</label>
    <input type="text" name="homeUrl" value="${esc(site.homeUrl || '')}" placeholder="https://example.com/">
    <label>解析规则 / 请求头 JSON（自定义 JSON、HTML 或需要认证头的 OPDS 时填写，可选）</label>
    <textarea name="rule" rows="4" placeholder='JSON示例：{"listPath":"data.list","title":"name","author":"author","url":"url","downloadUrl":"epub"}&#10;OPDS认证示例：{"headers":{"Authorization":"Basic ..."}}'>${esc(ruleText)}</textarea>
    <label>备注</label><input type="text" name="note" value="${esc(site.note || '')}" placeholder="可选说明">`,
  async (fd) => {
    const rawRule = String(fd.get('rule') || '').trim();
    let rule = null;
    if (rawRule) {
      try { rule = JSON.parse(rawRule); } catch (e) { throw new Error('解析规则不是有效的 JSON：' + e.message); }
    }
    const payload = {
      id: site.id || undefined,
      name: fd.get('name'),
      kind: fd.get('kind'),
      driver: fd.get('driver'),
      feedUrl: fd.get('feedUrl'),
      searchUrl: fd.get('searchUrl'),
      homeUrl: fd.get('homeUrl'),
      rule,
      note: fd.get('note'),
    };
    const r = await api('/api/sites/save', { body: payload });
    if (r.site && r.site.id) delete S.siteChecks[r.site.id];
    setLibrary(r.library);
    renderAll();
    toast(`已保存书源「${r.site.name}」`);
  });
}

function importSitesJsonModal() {
  const scriptsOn = !!S.settings.enableSourceScripts;
  const scriptBanner = scriptsOn
    ? ''
    : `<div class="callout warn" style="margin:0 0 10px">${IC.alert}<div>当前未开启书源脚本，含脚本的条目将自动跳过。需要兼容更多书源可前往 <a href="#" id="goScriptSettingLink"><strong>设置 → 书源安全</strong></a> 开启。</div></div>`;
  let previewState = null;

  openForm('导入书源', `
    ${scriptBanner}
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;flex-wrap:wrap">
      <label style="margin:0">书源链接或 JSON 内容</label>
      <div style="display:flex;gap:8px;align-items:center">
        <span id="siteJsonFileHint" class="muted" style="font-size:12px"></span>
        <button type="button" id="pickSiteJsonFileBtn" class="btn sm">${IC.upload}<span>选择 .json 文件</span></button>
        <input type="file" id="siteJsonFileInput" accept=".json,.txt" hidden>
      </div>
    </div>
    <textarea name="json" id="siteJsonTextarea" rows="5" placeholder="粘贴 https:// 远程书源链接，或直接粘贴书源 JSON 内容…"></textarea>
    <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:8px 0">
      <label style="margin:0"><input type="checkbox" name="allowSearchOnly"> 包含仅支持搜书的源</label>
      <span class="spacer"></span>
      <button type="button" class="btn sm" data-imp-preview="1">${IC.search}<span>预览并勾选</span></button>
    </div>
    <div class="import-preview-box hidden" data-imp-box="1"></div>`,
  async (fd) => {
    const okBtn = $('#modalOk');
    const rawInput = String(fd.get('json') || '').trim();
    const isUrl = /^https?:\/\/\S+$/i.test(rawInput);
    const url = isUrl ? rawInput : '';
    const json = isUrl ? '' : rawInput;
    const allowSearchOnly = fd.has('allowSearchOnly');
    if (previewState) {
      if (!previewState.selected.size) throw new Error('请至少勾选 1 个要导入的书源');
      okBtn.disabled = true;
      okBtn.textContent = '正在导入已选…';
      try {
        const r = await api('/api/sites/import-json', {
          body: { previewToken: previewState.token, selectedIndices: [...previewState.selected], allowSearchOnly },
        });
        S.siteChecks = {};
        setLibrary(r.library);
        renderAll();
        const msg = `已选 ${previewState.selected.size} 条：新增 ${r.added} 条${r.updated ? `，更新 ${r.updated} 条` : ''}${r.skippedCount ? `，跳过 ${r.skippedCount} 条` : ''}`;
        toast(msg, r.added === 0 && r.updated === 0 && r.skippedCount > 0);
      } finally {
        okBtn.disabled = false;
        okBtn.textContent = previewState ? `导入已选 (${previewState.selected.size})` : '导入书源';
      }
      return;
    }
    if (!url && !json) throw new Error('请粘贴书源链接、JSON 内容，或选择本地 .json 文件');
    okBtn.disabled = true;
    okBtn.textContent = url ? '正在拉取并解析…' : '正在解析…';
    try {
      const r = await api('/api/sites/import-json', { body: { url, json, allowSearchOnly, skipErrorComment: true } });
      S.siteChecks = {};
      setLibrary(r.library);
      renderAll();
      const msg = `导入完成：新增 ${r.added} 条${r.updated ? `，更新 ${r.updated} 条` : ''}${r.skippedCount ? `，跳过 ${r.skippedCount} 条` : ''}`;
      toast(msg, r.added === 0 && r.updated === 0 && r.skippedCount > 0);
      if (r.skippedCount > 0 && r.skippedSample && r.skippedSample.length) {
        setTimeout(() => {
          openConfirm(
            '书源导入汇总',
            msg,
            '部分已跳过条目原因：\n' + r.skippedSample.map((s) => `• ${s.name}：${s.reasons.join('；')}`).join('\n'),
            '知道了',
            'primary'
          );
        }, 120);
      }
    } finally {
      okBtn.disabled = false;
      okBtn.textContent = '导入书源';
    }
  }, '导入书源', 'primary', true);

  const bodyEl = $('#modalBody');
  const boxEl = $('[data-imp-box]', bodyEl);
  const previewBtn = $('[data-imp-preview]', bodyEl);
  const allowSoEl = $('[name="allowSearchOnly"]', bodyEl);

  const syncOkBtn = () => {
    const okBtn = $('#modalOk');
    if (!okBtn) return;
    okBtn.textContent = previewState ? `导入已选 (${previewState.selected.size})` : '导入书源';
  };
  const clearPreview = () => {
    if (!previewState) return;
    previewState = null;
    if (boxEl) { boxEl.classList.add('hidden'); boxEl.innerHTML = ''; }
    syncOkBtn();
  };
  const matchPreviewItem = (it) => {
    if (!previewState) return false;
    if (previewState.onlyOk && !it.ok) return false;
    if (previewState.skipErr && it.hasErrorComment) return false;
    if (previewState.onlyExplore && !it.hasExplore) return false;
    if (previewState.group) {
      const tokens = String(it.group || '').split(/[,，;；]/).map((x) => x.trim()).filter(Boolean);
      const hit = tokens.length ? tokens.includes(previewState.group) : previewState.group === '未分组';
      if (!hit) return false;
    }
    if (previewState.query) {
      const q = previewState.query.toLowerCase();
      const hay = `${it.name} ${it.group} ${it.url}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };
  const renderPreviewRows = () => {
    if (!previewState || !boxEl) return;
    const filtered = previewState.items.filter(matchPreviewItem);
    const okTotal = previewState.items.filter((x) => x.ok).length;
    const sumEl = $('[data-imp-summary]', boxEl);
    if (sumEl) {
      sumEl.textContent = `总计 ${previewState.total} · 可导入 ${okTotal} · 跳过 ${previewState.total - okTotal} · 当前显示 ${filtered.length} · 已勾选 ${previewState.selected.size}`;
    }
    const listEl = $('[data-imp-list]', boxEl);
    if (listEl) {
      listEl.innerHTML = filtered.length ? filtered.map((it) => {
        const checked = previewState.selected.has(it.index) ? ' checked' : '';
        const dis = !it.ok ? ' disabled' : '';
        const badges = [];
        if (it.isUpdate) badges.push('<span class="badge accent">更新</span>');
        if (it.hasDownload) badges.push('<span class="badge ok">直下</span>');
        else if (it.hasExplore) badges.push('<span class="badge ok">有榜单</span>');
        if (it.hasScript && it.ok) badges.push('<span class="badge warn">脚本</span>');
        if (!it.ok) {
          const reason = (Array.isArray(it.gates) && it.gates.length)
            ? it.gates.map((g) => GATE_LABELS[g] || g).join('/')
            : ((it.reasons && it.reasons[0]) || '跳过');
          badges.push(`<span class="badge warn" title="${esc((it.reasons || []).join('；'))}">${esc(reason.slice(0, 22))}</span>`);
        }
        return `<label class="import-preview-row${it.ok ? '' : ' disabled'}">
          <input type="checkbox" data-imp-idx="${it.index}"${checked}${dis}>
          <span class="import-preview-main">
            <span class="import-preview-name">${esc(it.name)}${it.group ? ` <span class="muted">· ${esc(it.group)}</span>` : ''}</span>
            <span class="import-preview-badges">${badges.slice(0, 3).join('')}</span>
          </span>
        </label>`;
      }).join('') : '<div class="muted" style="padding:18px;text-align:center;font-size:12.5px">当前筛选条件下没有书源</div>';
    }
    syncOkBtn();
  };
  const renderPreviewShell = () => {
    if (!previewState || !boxEl) return;
    boxEl.classList.remove('hidden');
    const topGroups = previewState.groups.slice(0, 32);
    boxEl.innerHTML = `
      <div class="import-preview-head">
        <span class="muted" style="font-size:12px" data-imp-summary="1"></span>
        <div style="display:flex;gap:6px">
          <button type="button" class="btn ghost sm" data-imp-selall="1">全选当前</button>
          <button type="button" class="btn ghost sm" data-imp-selnone="1">取消全选</button>
        </div>
      </div>
      <div class="import-preview-groups">
        <button type="button" class="explore-chip ${!previewState.group ? 'active' : ''}" data-imp-grp="">全部分组</button>
        ${topGroups.map((g) => `<button type="button" class="explore-chip ${previewState.group === g.name ? 'active' : ''}" data-imp-grp="${esc(g.name)}">${esc(g.name)} (${g.count})</button>`).join('')}
      </div>
      <div class="import-preview-tools">
        <input type="search" data-imp-q="1" value="${esc(previewState.query)}" placeholder="搜索书源名称 / 分组 / 域名…">
        <label><input type="checkbox" data-imp-onlyok="1"${previewState.onlyOk ? ' checked' : ''}> 仅看可导入</label>
        <label><input type="checkbox" data-imp-skiperr="1"${previewState.skipErr ? ' checked' : ''}> 排除含 Error 备注</label>
        <label><input type="checkbox" data-imp-onlyex="1"${previewState.onlyExplore ? ' checked' : ''}> 仅看有发现/榜单</label>
      </div>
      <div class="import-preview-list" data-imp-list="1"></div>`;
    renderPreviewRows();
  };

  boxEl.onclick = (e) => {
    if (!previewState) return;
    const grp = e.target.closest('[data-imp-grp]');
    if (grp) {
      previewState.group = grp.dataset.impGrp;
      $$('[data-imp-grp]', boxEl).forEach((b) => b.classList.toggle('active', b.dataset.impGrp === previewState.group));
      renderPreviewRows();
      return;
    }
    if (e.target.closest('[data-imp-selall]')) {
      for (const it of previewState.items) if (it.ok && matchPreviewItem(it)) previewState.selected.add(it.index);
      renderPreviewRows();
      return;
    }
    if (e.target.closest('[data-imp-selnone]')) {
      for (const it of previewState.items) if (matchPreviewItem(it)) previewState.selected.delete(it.index);
      renderPreviewRows();
    }
  };
  boxEl.onchange = (e) => {
    if (!previewState) return;
    const cb = e.target.closest('[data-imp-idx]');
    if (cb) {
      const idx = Number(cb.dataset.impIdx);
      if (cb.checked) previewState.selected.add(idx);
      else previewState.selected.delete(idx);
      const okTotal = previewState.items.filter((x) => x.ok).length;
      const filteredCount = previewState.items.filter(matchPreviewItem).length;
      const sumEl = $('[data-imp-summary]', boxEl);
      if (sumEl) sumEl.textContent = `总计 ${previewState.total} · 可导入 ${okTotal} · 跳过 ${previewState.total - okTotal} · 当前显示 ${filteredCount} · 已勾选 ${previewState.selected.size}`;
      syncOkBtn();
      return;
    }
    if (e.target.matches('[data-imp-onlyok]')) { previewState.onlyOk = e.target.checked; renderPreviewRows(); }
    else if (e.target.matches('[data-imp-skiperr]')) { previewState.skipErr = e.target.checked; renderPreviewRows(); }
    else if (e.target.matches('[data-imp-onlyex]')) { previewState.onlyExplore = e.target.checked; renderPreviewRows(); }
  };
  boxEl.oninput = (e) => {
    if (!previewState) return;
    if (e.target.matches('[data-imp-q]')) { previewState.query = e.target.value; renderPreviewRows(); }
  };

  previewBtn.onclick = guard(async () => {
    const rawInput = $('#siteJsonTextarea').value.trim();
    if (!rawInput) throw new Error('请先粘贴书源链接、JSON 内容，或选择本地 .json 文件');
    const isUrl = /^https?:\/\/\S+$/i.test(rawInput);
    const url = isUrl ? rawInput : '';
    const json = isUrl ? '' : rawInput;
    previewBtn.disabled = true;
    const origHtml = previewBtn.innerHTML;
    previewBtn.textContent = '正在拉取并解析…';
    try {
      const r = await api('/api/sites/import-preview', {
        body: { url, json, allowSearchOnly: !!(allowSoEl && allowSoEl.checked) },
      });
      const okClean = (r.items || []).filter((x) => x.ok && !x.hasErrorComment);
      const selected = new Set(okClean.length <= 30 ? okClean.map((x) => x.index) : []);
      previewState = {
        token: r.previewToken,
        total: r.total || 0,
        groups: r.groups || [],
        items: r.items || [],
        selected,
        group: '',
        query: '',
        onlyOk: true,
        skipErr: true,
        onlyExplore: false,
      };
      renderPreviewShell();
      if (okClean.length > 30) {
        toast(`共解析 ${r.total} 条（可导入 ${okClean.length} 条），请按分组勾选后再导入`);
      }
    } finally {
      previewBtn.disabled = false;
      previewBtn.innerHTML = origHtml;
    }
  });

  $('#siteJsonTextarea').oninput = clearPreview;
  if (allowSoEl) allowSoEl.onchange = clearPreview;

  const goLink = $('#goScriptSettingLink');
  if (goLink) {
    goLink.onclick = (e) => {
      e.preventDefault();
      $('#modal').close('cancel');
      openSettingsSection('#setEnableScripts', 'center');
    };
  }
  $('#pickSiteJsonFileBtn').onclick = () => $('#siteJsonFileInput').click();
  $('#siteJsonFileInput').onchange = async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    $('#siteJsonTextarea').value = await f.text();
    $('#siteJsonFileHint').textContent = `已加载 ${f.name}（${formatBytes(f.size)}）`;
    clearPreview();
  };
}

/* ---------------- 现代弹窗（表单 / 确认 / 输入） ---------------- */
function setModalError(msg) {
  const errEl = $('#modalError');
  if (!errEl) return;
  const text = String(msg || '').trim();
  errEl.textContent = text;
  errEl.classList.toggle('hidden', !text);
}

function openForm(title, html, onOk, okText = '保存', okClass = 'primary', wide = false) {
  const dlg = $('#modal');
  dlg.classList.toggle('wide', !!wide);
  dlg._busy = false;
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = html;
  setModalError('');
  const okBtn = $('#modalOk');
  const cancelBtn = $('#modalCancelBtn');
  okBtn.textContent = okText;
  okBtn.className = 'btn ' + okClass;
  okBtn.disabled = false;
  cancelBtn.textContent = '取消';
  cancelBtn.disabled = false;
  cancelBtn.onclick = () => { if (!dlg._busy) dlg.close('cancel'); };
  dlg.returnValue = '';
  dlg.onclose = null;
  dlg.oncancel = (ev) => { if (dlg._busy) ev.preventDefault(); };
  let submitting = false;
  const form = $('#modalForm');
  $('#modalBody').oninput = () => setModalError('');
  $('#modalBody').onchange = () => setModalError('');
  form.onsubmit = async (ev) => {
    if (ev.submitter && ev.submitter.value === 'cancel') return;
    ev.preventDefault();
    if (submitting) return;
    submitting = true;
    const prevDisabled = okBtn.disabled;
    okBtn.disabled = true;
    setModalError('');
    try {
      await onOk(new FormData(form));
      dlg._busy = false;
      dlg.close('ok');
    } catch (e) {
      setModalError((e && e.message) || String(e));
    } finally {
      submitting = false;
      if (dlg.open && !dlg._busy) okBtn.disabled = prevDisabled;
    }
  };
  dlg.showModal();
  const first = $('#modalBody input, #modalBody textarea');
  if (first) first.focus();
}

function openConfirm(title, msg, sub, okText = '确认', okClass = 'primary') {
  return new Promise((resolve) => {
    const dlg = $('#modal');
    openForm(title, `<p class="confirm-msg">${esc(msg)}</p>${sub ? `<p class="confirm-sub">${esc(sub)}</p>` : ''}`,
      () => resolve(true), okText, okClass);
    dlg.onclose = () => { if (dlg.returnValue !== 'ok') resolve(false); };
  });
}

function openPrompt(title, label, defaultVal = '', okText = '确认') {
  return new Promise((resolve) => {
    const dlg = $('#modal');
    openForm(title, `<label>${esc(label)}</label><input type="text" name="val" value="${esc(defaultVal)}">`,
      (fd) => resolve(String(fd.get('val') ?? '')), okText);
    dlg.onclose = () => { if (dlg.returnValue !== 'ok') resolve(null); };
  });
}

const sourcesToText = (arr) => (arr || []).map((s) => [s.platform, s.url, s.kind || '', s.note || ''].filter((x, i) => i < 2 || x).join(' | ')).join('\n');
function textToSources(t) {
  const kinds = new Set(['正版原站', '资源站', '电子书库', '书评社区']);
  return String(t || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const parts = l.split(/\s*[|｜]\s*/);
    const urlIdx = parts.findIndex((p) => /^https?:\/\//i.test(p));
    if (urlIdx < 0) return parts.length >= 2 ? { platform: parts[0], url: parts[1], note: parts[2] || '' } : { url: parts[0] };
    const rest = parts.slice(urlIdx + 1);
    let kind = '';
    if (rest[0] && kinds.has(rest[0])) kind = rest.shift();
    return { platform: urlIdx > 0 ? parts[0] : '', url: parts[urlIdx], ...(kind ? { kind } : {}), note: rest.join(' ') };
  });
}

function editBook(b, fromKey) {
  b = b || {};
  openForm(b.id ? '编辑书目' : '新增书目', `
    <label>书名 *</label><input type="text" name="title" required value="${esc(b.title)}">
    <label>作者</label><input type="text" name="author" value="${esc(b.author)}">
    <label>别名（用逗号或顿号分隔）</label><input type="text" name="aliases" value="${esc((b.aliases || []).join('、'))}">
    <label>标签</label><input type="text" name="tags" value="${esc((b.tags || []).join('、'))}">
    <label>状态</label><select name="status">${['', '连载', '完结', '断更'].map((s) => `<option ${b.status === s ? 'selected' : ''} value="${s}">${s || '未知'}</option>`).join('')}</select>
    <label>原站 / 资源站入口（每行一个：平台 | 链接 | 类型或备注；只写链接会自动识别平台）</label>
    <textarea name="sources" rows="4">${esc(sourcesToText(b.sources))}</textarea>
    <label>本地正文路径（相对书库，如 books/书名.txt；通常用「导入正文」自动生成）</label>
    <input type="text" name="file" value="${esc(b.file || '')}">
    <label>封面图片链接（可选，https://…，保存时自动下载到书库 covers/）</label>
    <input type="text" name="coverUrl" value="${esc(b.coverUrl || '')}" placeholder="https://example.com/cover.jpg">
    <label>简介</label><textarea name="summary" rows="3">${esc(b.summary || '')}</textarea>
    <label>备注</label><textarea name="notes" rows="2">${esc(b.notes || '')}</textarea>`,
  async (fd) => {
    const payload = {
      id: b.id || undefined, fromKey,
      title: fd.get('title'), author: fd.get('author'), aliases: fd.get('aliases'), tags: fd.get('tags'),
      status: fd.get('status'), sources: textToSources(fd.get('sources')), file: fd.get('file'),
      coverUrl: fd.get('coverUrl'), summary: fd.get('summary'), notes: fd.get('notes'),
    };
    const r = await api('/api/book/save', { body: payload });
    setLibrary(r.library);
    S.selBook = r.book.id;
    renderAll();
    toast(`已保存书目《${r.book.title}》`);
  });
}

function importBody(book) {
  const input = $('#fileInput');
  input.value = '';
  input.onchange = guard(async () => {
    const f = input.files[0];
    if (!f) return;
    let replace = false;
    if (book.file) {
      const ok = await openConfirm(
        '替换已有正文',
        `《${book.title}》已有正文 ${book.file}，确定用新文件替换吗？`,
        '替换后旧文件会从书库移除（若已同步至 Git，可在历史提交中找回）。',
        '确认替换',
        'danger'
      );
      if (!ok) return;
      replace = true;
    }
    toast('正在导入正文…');
    const r = await api(`/api/book/import?id=${encodeURIComponent(book.id)}${replace ? '&replace=1' : ''}`, {
      raw: await f.arrayBuffer(), headers: { 'X-Filename': encodeURIComponent(f.name) },
    });
    setLibrary(r.library);
    renderAll();
    toast(`已存入 ${r.book.file}`);
  });
  input.click();
}

function uploadCover(book) {
  if (!book || !book.id) return;
  const input = $('#coverFileInput');
  input.value = '';
  input.onchange = guard(async () => {
    const f = input.files[0];
    if (!f) return;
    toast('正在上传并保存封面…');
    const r = await api(`/api/book/cover?id=${encodeURIComponent(book.id)}`, {
      raw: await f.arrayBuffer(),
      headers: { 'Content-Type': f.type || 'application/octet-stream' },
    });
    setLibrary(r.library);
    renderAll();
    toast(`封面已保存到 ${r.book.cover}`);
  });
  input.click();
}

function jobStatusLabel(j) {
  if (!j) return '';
  if (j.cancelling) return '正在取消下载…';
  if (j.status === 'done') {
    if (j.mode === 'direct') return '已存入书库并绑定本书';
    return `已存入书库 · ${j.fetched}/${j.totalChapters || j.total} 章`;
  }
  if (j.status === 'cancelled') return '已取消下载';
  if (j.status === 'error') return '下载失败';
  if (j.phase === 'toc') return '正在获取目录…';
  if (j.phase === 'downloading') return '正在下载正文文件…';
  if (j.phase === 'saving') return '正在写入书架…';
  if (j.total > 0) {
    const pct = Math.min(100, Math.round((j.done / j.total) * 100));
    return `正在下载 ${j.done}/${j.total} 章 (${pct}%)`;
  }
  return '准备下载…';
}

function renderDownloadDock() {
  const dock = $('#downloadDock');
  if (!dock) return;
  if (!S.jobs.length) {
    dock.classList.add('hidden');
    dock.innerHTML = '';
    return;
  }
  dock.classList.remove('hidden');
  dock.innerHTML = S.jobs.slice(0, 4).map((j) => {
    const pct = j.status === 'done' ? 100 : (j.total > 0 ? Math.min(100, Math.round((j.done / j.total) * 100)) : 40);
    const indet = j.status === 'running' && j.total === 0;
    const sub = j.status === 'error'
      ? (j.error || '未知错误')
      : (j.status === 'running' ? (j.currentTitle || (j.cached ? `已复用缓存 ${j.cached} 章` : '')) : (j.file || ''));
    return `<div class="dl-card ${esc(j.status)}">
      <div class="dl-head">
        <div class="dl-title" title="${esc(j.title)}">${esc(j.title)}</div>
        <div class="dl-head-actions">
          ${j.status === 'running'
            ? `<button type="button" class="btn ghost sm" data-job-cancel="${esc(j.id)}" ${j.cancelling ? 'disabled' : ''}>${j.cancelling ? '取消中' : '取消'}</button>`
            : `<button type="button" class="icon-btn sm" data-job-dismiss="${esc(j.id)}" title="关闭">${IC.close}</button>`}
        </div>
      </div>
      <div class="dl-meta"><span>${esc(jobStatusLabel(j))}</span>${j.status === 'done' && j.truncated ? '<span class="muted">· 按上限截断</span>' : ''}${j.status === 'done' && j.incompleteToc ? `<span class="badge warn" style="margin-left:4px">目录不完整（${j.failedTocPages || 1} 页失败）</span>` : ''}</div>
      <div class="dl-bar"><i class="${indet ? 'indeterminate' : ''}" style="width:${pct}%"></i></div>
      ${sub ? `<div class="dl-sub" title="${esc(sub)}">${esc(sub)}</div>` : ''}
      ${j.status === 'done' ? `<div class="dl-actions">
        <button type="button" class="btn primary sm" data-job-read="${esc(j.bookKey)}">${IC.bookOpen}<span>立即阅读</span></button>
      </div>` : ''}
    </div>`;
  }).join('');
}

function mergeJob(job) {
  if (!job) return;
  const list = S.jobs.filter((x) => x.id !== job.id);
  list.unshift(job);
  applyJobs(list);
}

function applyJobs(jobs, { fromBoot = false } = {}) {
  const prevRunning = new Set(S.jobs.filter((j) => j.status === 'running').map((j) => j.id));
  S.jobs = Array.isArray(jobs) ? jobs : [];
  if (fromBoot) {
    for (const j of S.jobs) {
      if (j.status !== 'running') S.jobHandled.add(j.id);
    }
  } else {
    let needRefresh = false;
    for (const j of S.jobs) {
      if (j.status === 'running' || S.jobHandled.has(j.id)) continue;
      S.jobHandled.add(j.id);
      if (j.status === 'done') {
        needRefresh = true;
        const tocWarn = j.incompleteToc ? `（注意：目录有 ${j.failedTocPages || 1} 页抓取失败，可能缺章）` : '';
        toast(`《${j.title}》已存入书库并绑定本书${tocWarn}`, !!j.incompleteToc);
      } else if (j.status === 'error') {
        toast(`《${j.title}》下载失败：${j.error}`, true);
      } else if (j.status === 'cancelled') {
        toast(`已取消下载《${j.title}》`);
      }
    }
    if (needRefresh && S.lib) {
      api('/api/library/scan').then((lib) => { setLibrary(lib); renderAll(); }).catch(() => {});
    }
  }
  renderDownloadDock();
  if (S.view === 'library' && S.lib && (S.jobs.some((j) => j.status === 'running') || prevRunning.size)) {
    renderBooks();
    renderBookDetail();
  }
  ensureJobPolling();
}

function ensureJobPolling() {
  const hasRunning = S.jobs.some((j) => j.status === 'running');
  if (hasRunning && !S.jobPollTimer) {
    S.jobPollTimer = setInterval(async () => {
      try {
        const r = await api('/api/jobs');
        applyJobs(r.jobs || []);
      } catch { /* ignore transient poll error */ }
    }, 750);
  } else if (!hasRunning && S.jobPollTimer) {
    clearInterval(S.jobPollTimer);
    S.jobPollTimer = null;
  }
}

async function cancelDownloadJob(jobId) {
  if (!jobId) return;
  const r = await api('/api/jobs/cancel', { body: { id: jobId } });
  if (r.job) mergeJob(r.job);
}

async function dismissDownloadJob(jobId) {
  const r = await api('/api/jobs/dismiss', { body: { id: jobId || '' } });
  applyJobs(r.jobs || [], { fromBoot: true });
}

async function startBookTxtDownload(book) {
  if (!book || !book.id) return;
  const running = runningJobFor(book.id);
  if (running) {
    toast('这本书正在后台下载中');
    return;
  }
  const r = await api('/api/book/pull-txt/start', {
    body: { id: book.id, sourceId: book.onlineSourceId || '', maxChapters: 0 },
  });
  mergeJob(r.job);
  toast(r.alreadyRunning ? `《${book.title}》已在后台下载中` : `《${book.title}》已开始后台下载全部章节到书库`);
}

async function pullDirectBook(book, dl) {
  if (!book || !book.id || !dl) return;
  const r = await api('/api/book/pull-txt/start', {
    body: { id: book.id, sourceId: dl.sourceId || '', downloadUrl: dl.url, downloadFormat: dl.format },
  });
  mergeJob(r.job);
  toast(r.alreadyRunning ? `《${book.title}》已在后台下载中` : `《${book.title}》已开始后台下载`);
}

/* ---------------- 拖拽与批量导入 TXT / EPUB ---------------- */
function formatBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(2) + ' MB';
}

function guessClientFileMeta(name) {
  const noise = /[(（【\[][^()（）【】\[\]]*(?:精校|校对|全本|完本|完结|无错|未删节|完整版|珍藏版|精排|TXT|EPUB|实体版|番外|下载)[^()（）【】\[\]]*[)）】\]]/gi;
  const clean = (s) => String(s || '').replace(noise, ' ').replace(/\s+/g, ' ').trim();
  let base = String(name || '').replace(/\.(txt|epub)$/i, '').trim();
  let author = '';
  const pa = /[（(【\[]\s*作者[:：]\s*([^)）】\]]+?)\s*[)）】\]]/.exec(base);
  if (pa) {
    author = pa[1].trim();
    base = (base.slice(0, pa.index) + ' ' + base.slice(pa.index + pa[0].length)).trim();
  }
  base = clean(base);
  let m = /^《(.+?)》\s*(?:作者[:：]?)?\s*(.*)$/.exec(base);
  if (m) return { title: clean(m[1]), author: clean(m[2]) || author };
  m = /^(.+?)\s*(?:\s[-—_]\s|作者[:：]|\s+by\s+)\s*(.+)$/i.exec(base);
  if (m) return { title: clean(m[1]), author: clean(m[2]) || author };
  return { title: base || '未命名', author };
}

async function probeLocalFile(file) {
  const ext = /\.epub$/i.test(file.name) ? 'epub' : 'txt';
  const g = guessClientFileMeta(file.name);
  let title = g.title;
  let author = g.author;
  let encoding = '';
  if (ext === 'txt') {
    try {
      const slice = new Uint8Array(await file.slice(0, 16384).arrayBuffer());
      let text = '';
      if (slice.length >= 2 && slice[0] === 0xff && slice[1] === 0xfe) {
        encoding = 'UTF-16LE'; text = new TextDecoder('utf-16le').decode(slice.subarray(2));
      } else if (slice.length >= 2 && slice[0] === 0xfe && slice[1] === 0xff) {
        encoding = 'UTF-16BE'; text = new TextDecoder('utf-16be').decode(slice.subarray(2));
      } else {
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(slice);
          encoding = 'UTF-8';
        } catch {
          text = new TextDecoder('gb18030').decode(slice);
          encoding = 'GBK/GB18030';
        }
      }
      if (!author) {
        for (const raw of text.split(/\r?\n/).slice(0, 35)) {
          const line = raw.replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
          if (!line) continue;
          if (/^第[\s0-9零〇一二两三四五六七八九十百千万]+[章节回卷]/.test(line)) break;
          const am = /^(?:【?作者】?|著|文)\s*[:：]?\s*([^\s，。；！？、/|]{1,24})$/.exec(line);
          if (am && !/^(?:简介|文案|目录|内容简介)$/.test(am[1])) {
            author = am[1].replace(/^[:：\s]+/, '').trim();
            break;
          }
        }
      }
    } catch { /* ignore preview errors */ }
  }
  const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
  const existing = S.books.find((b) => b.id && norm(b.title) === norm(title) && (!author || !b.author || norm(b.author) === norm(author)));
  return { file, ext, title, author, encoding, existing, onDuplicate: existing ? 'replace' : 'new' };
}

async function openBatchImport(fileList) {
  if (!S.lib) { toast('请先连接远端书库或新建书库，再导入电子书', true); return; }
  const all = [...(fileList || [])];
  const valid = all.filter((f) => /\.(txt|epub)$/i.test(f.name));
  if (!valid.length) { toast('只支持导入 .txt 或 .epub 文件', true); return; }
  if (valid.length < all.length) toast(`已忽略 ${all.length - valid.length} 个非 TXT/EPUB 文件`);

  const items = (await Promise.all(valid.map(probeLocalFile))).map((it) => ({ ...it, status: 'pending', msg: '' }));
  let importing = false;
  let cancelRequested = false;

  const pendingItems = () => items.filter((it) => it.status === 'pending' || it.status === 'error');
  const syncBatchTitleAndBtn = () => {
    const titleEl = $('#modalTitle');
    if (titleEl) titleEl.textContent = `导入 TXT / EPUB（${items.length} 本）`;
    const okBtn = $('#modalOk');
    if (!okBtn || importing) return;
    const rem = pendingItems();
    const hasErr = items.some((it) => it.status === 'error');
    if (!rem.length) okBtn.textContent = '完成';
    else okBtn.textContent = hasErr ? `重试失败项 (${rem.length})` : `导入 ${rem.length} 本书`;
  };

  const renderRows = () => {
    const listEl = $('#batchImportRows');
    if (!listEl) return;
    listEl.innerHTML = items.map((it, i) => `
      <div class="import-row${it.status === 'done' ? ' done' : (it.status === 'error' ? ' err' : '')}" data-bi="${i}">
        <div class="import-row-head">
          <span class="badge accent">${it.ext.toUpperCase()}</span>
          ${it.encoding ? `<span class="badge">${esc(it.encoding)}${it.encoding !== 'UTF-8' ? ' → UTF-8' : ''}</span>` : ''}
          <span class="badge">${formatBytes(it.file.size)}</span>
          ${it.existing ? '<span class="badge warn">书架已有同名书</span>' : ''}
          <span class="fname" title="${esc(it.file.name)}">${esc(it.file.name)}</span>
          ${items.length > 1 && it.status !== 'done' ? `<button type="button" class="icon-btn sm" data-bi-del="${i}" title="移出">${IC.close}</button>` : ''}
        </div>
        <div class="import-row-fields">
          <input type="text" data-bi-title="${i}" value="${esc(it.title)}" placeholder="书名 *" required ${it.status === 'done' || it.status === 'skipped' ? 'disabled' : ''}>
          <input type="text" data-bi-author="${i}" value="${esc(it.author)}" placeholder="作者（可选）" ${it.status === 'done' || it.status === 'skipped' ? 'disabled' : ''}>
          ${it.existing ? `<select data-bi-dup="${i}" ${it.status === 'done' || it.status === 'skipped' ? 'disabled' : ''}>
            <option value="replace" ${it.onDuplicate === 'replace' ? 'selected' : ''}>更新正文</option>
            <option value="skip" ${it.onDuplicate === 'skip' ? 'selected' : ''}>跳过</option>
            <option value="new" ${it.onDuplicate === 'new' ? 'selected' : ''}>另存新书</option>
          </select>` : '<span class="muted" style="font-size:12px">新建书目</span>'}
        </div>
        <div class="import-row-status${it.msg ? '' : ' hidden'}" data-bi-status="${i}">${esc(it.msg || '')}</div>
      </div>`).join('');
    syncBatchTitleAndBtn();
  };

  openForm(
    `导入 TXT / EPUB（${items.length} 本）`,
    `<div class="import-meta-bar">
      <div><label>统一标签（可选，顿号或逗号分隔）</label><input type="text" id="biTags" placeholder="例如：完结、西幻"></div>
      <div><label>状态</label><select id="biStatus"><option value="">自动/未知</option><option value="完结" selected>完结</option><option value="连载">连载</option></select></div>
    </div>
    <div id="batchImportRows" class="import-list"></div>`,
    async () => {
      if (importing || !items.length) return;
      const toRun = items.map((it, idx) => ({ it, idx })).filter(({ it }) => it.status === 'pending' || it.status === 'error');
      if (!toRun.length) return;
      const dlg = $('#modal');
      importing = true;
      cancelRequested = false;
      dlg._busy = true;
      const okBtn = $('#modalOk');
      const cancelBtn = $('#modalCancelBtn');
      okBtn.disabled = true;
      cancelBtn.disabled = false;
      cancelBtn.textContent = '停止导入';
      cancelBtn.onclick = () => {
        if (!importing) { dlg.close('cancel'); return; }
        cancelRequested = true;
        cancelBtn.disabled = true;
        cancelBtn.textContent = '正在停止…';
      };
      const tags = $('#biTags').value.trim();
      const status = $('#biStatus').value;
      let lastBookId = null;

      for (let step = 0; step < toRun.length; step++) {
        if (cancelRequested) break;
        const { it, idx: i } = toRun[step];
        const row = $(`.import-row[data-bi="${i}"]`);
        const stEl = $(`[data-bi-status="${i}"]`);
        if (row) row.classList.remove('err', 'done');
        it.msg = '正在上传并转换编码…';
        if (stEl) { stEl.classList.remove('hidden'); stEl.textContent = it.msg; }
        okBtn.textContent = `导入中 (${step + 1}/${toRun.length})…`;
        try {
          const qs = new URLSearchParams({
            filename: it.file.name,
            title: it.title.trim(),
            author: it.author.trim(),
            tags,
            status,
            onDuplicate: it.onDuplicate,
          });
          const res = await api('/api/book/quick-import?' + qs.toString(), {
            raw: await it.file.arrayBuffer(),
            headers: { 'X-Filename': encodeURIComponent(it.file.name) },
          });
          setLibrary(res.library);
          if (res.skipped) {
            it.status = 'skipped';
            it.msg = '已跳过（书架已有同名书）';
          } else {
            it.status = 'done';
            lastBookId = res.book.id;
            if (row) row.classList.add('done');
            const encTip = res.sourceEncoding && res.sourceEncoding !== 'utf-8' ? ` · ${res.sourceEncoding.toUpperCase()}→UTF-8` : '';
            it.msg = `✓ ${res.replaced ? '已更新正文' : '已入库'} · 识别 ${res.chapterCount} 章${encTip}`;
          }
          if (stEl) stEl.textContent = it.msg;
        } catch (e) {
          it.status = 'error';
          it.msg = '✗ ' + e.message;
          if (row) row.classList.add('err');
          if (stEl) stEl.textContent = it.msg;
        }
      }

      importing = false;
      dlg._busy = false;
      okBtn.disabled = false;
      cancelBtn.disabled = false;
      cancelBtn.textContent = '关闭';
      cancelBtn.onclick = () => dlg.close('cancel');
      renderRows();
      if (lastBookId) S.selBook = lastBookId;
      renderAll();
      switchView('library');

      const doneTotal = items.filter((it) => it.status === 'done').length;
      const skipTotal = items.filter((it) => it.status === 'skipped').length;
      const errTotal = items.filter((it) => it.status === 'error').length;
      const pendTotal = items.filter((it) => it.status === 'pending').length;
      const syncHint = S.git && S.git.remoteUrl ? '（点右上角「推送」即可同步到远端）' : '';
      if (cancelRequested && (pendTotal || errTotal)) {
        throw new Error(`已停止导入（已完成 ${doneTotal} 本，未完成 ${pendTotal + errTotal} 本，可点击下方按钮继续）`);
      }
      if (errTotal) {
        throw new Error(`有 ${errTotal} 本导入失败（已成功 ${doneTotal} 本），请修正后点击「重试失败项」`);
      }
      toast(`已成功导入 ${doneTotal} 本${skipTotal ? `（跳过 ${skipTotal} 本）` : ''}${syncHint}`);
    },
    `导入 ${items.length} 本书`,
    'primary',
    true
  );

  renderRows();
  $('#batchImportRows').oninput = (e) => {
    if (e.target.dataset.biTitle !== undefined) items[Number(e.target.dataset.biTitle)].title = e.target.value;
    if (e.target.dataset.biAuthor !== undefined) items[Number(e.target.dataset.biAuthor)].author = e.target.value;
  };
  $('#batchImportRows').onchange = (e) => {
    if (e.target.dataset.biDup !== undefined) items[Number(e.target.dataset.biDup)].onDuplicate = e.target.value;
  };
  $('#batchImportRows').onclick = (e) => {
    const del = e.target.closest('[data-bi-del]');
    if (!del || importing) return;
    items.splice(Number(del.dataset.biDel), 1);
    renderRows();
  };
}

async function openUrl(url) {
  if (S.remoteMode) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  try {
    await api('/api/open-url', { body: { url } });
  } catch (e) {
    window.open(url, '_blank', 'noopener');
  }
}

/* ---------------- 沉浸式阅读器 ---------------- */
const page = () => $('#rPage');
function currentRatio() {
  const p = page();
  const max = p.scrollHeight - p.clientHeight;
  return max > 0 ? p.scrollTop / max : 0;
}
function setRatio(r) {
  const p = page();
  p.scrollTop = r * (p.scrollHeight - p.clientHeight);
}

function setTocOpen(open) {
  $('#rToc').classList.toggle('hidden', !open);
  $('#rTocBackdrop').classList.toggle('hidden', !open);
  if (open) {
    setReaderChromeHidden(false);
    $('#rPopover').classList.add('hidden');
    const cur = $('#rToc li.current');
    if (cur) scrollWithinContainer(cur, { block: 'center', behavior: 'auto' });
  }
}

function renderReaderSourceBar(r) {
  const bar = $('#rTocSourceBar');
  const sel = $('#rSourceSelect');
  if (!bar || !sel) return;
  const list = r && r.info && r.info.format === 'online' && Array.isArray(r.info.onlineSources) ? r.info.onlineSources : [];
  if (list.length <= 1) {
    bar.classList.add('hidden');
    sel.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  sel.innerHTML = list.map((s) => `<option value="${esc(s.id)}" ${s.id === r.sourceId ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
}

async function openBook(key, { sourceId = '' } = {}) {
  if (S.reader) closeReader();
  const b = S.books.find((x) => x.key === key);
  const r = {
    key,
    info: null,
    sourceId: sourceId || '',
    unit: 0,
    loadSeq: 0,
    chapterReady: false,
    openCtrl: new AbortController(),
    loadCtrl: null,
    prefetchCtrl: null,
    prefetchSeq: 0,
    cachedSet: new Set(),
    pathIndex: new Map(),
  };
  S.reader = r;
  syncThemeColor();
  setReaderChromeHidden(false);
  acquireWakeLock();
  $('#reader').classList.remove('hidden');
  $('#rTocRefreshBtn').classList.add('hidden');
  renderReaderSourceBar(null);
  setTocOpen(false);
  $('#rPopover').classList.add('hidden');
  $('#rBook').textContent = (b && b.title) || '正在打开…';
  $('#rChap').textContent = '正在加载目录…';
  $('#rPercent').textContent = '';
  $('#rProgressFill').style.width = '0%';
  syncReaderNavDisabled(true, true);
  $('#rTocCount').textContent = '';
  $('#rToc ul').innerHTML = '';
  $('#rContent').className = 'txt';
  $('#rContent').innerHTML = `<div class="loading-state" style="padding:56px 0">
    <div class="spinner"></div>
    <div>正在加载目录…</div>
    <div class="muted" style="font-size:12.5px;margin-top:8px">可随时点击左上角「书架」或按 Esc 返回</div>
  </div>`;

  let info;
  try {
    const srcQ = sourceId ? '&sourceId=' + encodeURIComponent(sourceId) : '';
    info = await api('/api/book/info?key=' + encodeURIComponent(key) + srcQ, { signal: r.openCtrl.signal });
  } catch (e) {
    if ((e && e.name === 'AbortError') || S.reader !== r) return;
    $('#rChap').textContent = '加载失败';
    $('#rContent').innerHTML = `<div class="callout warn" style="margin:24px 0">${IC.alert}<div>打开书籍失败：${esc(e.message)}</div></div>
      <div style="display:flex;gap:8px">
        <button type="button" class="btn primary sm" data-open-retry="${esc(key)}">重新加载</button>
        <button type="button" class="btn sm" data-close-reader="1">返回书架</button>
      </div>`;
    return;
  }
  if (S.reader !== r) return;
  r.openCtrl = null;
  if (!info.units || !info.units.length) {
    $('#rChap').textContent = '无章节';
    $('#rContent').innerHTML = `<div class="callout warn" style="margin:24px 0">${IC.alert}<div>该书没有可阅读的章节。</div></div>
      <div><button type="button" class="btn sm" data-close-reader="1">返回书架</button></div>`;
    return;
  }
  r.info = info;
  r.sourceId = info.sourceId || '';
  r.cachedSet = new Set(Array.isArray(info.cachedIndices) ? info.cachedIndices : []);
  r.pathIndex = new Map((info.units || []).map((u, i) => [u.path, i]));
  $('#rTocRefreshBtn').classList.toggle('hidden', info.format !== 'online');
  renderReaderSourceBar(r);
  $('#rBook').textContent = info.title;
  $('#rTocCount').textContent = `${info.toc.length} 项`;
  renderToc();
  const p = info.progress;
  let unit = 0, ratio = 0;
  if (p) {
    unit = p.unit < info.units.length ? p.unit : info.units.length - 1;
    if (p.title && info.units[unit] && info.units[unit].title !== p.title) {
      const j = info.units.findIndex((u) => u.title === p.title);
      if (j >= 0) unit = j;
    }
    ratio = p.ratio || 0;
  }
  await gotoUnit(unit, { ratio });
  if (p && S.reader === r && r.chapterReady) toast(`已恢复到 ${info.units[unit].title}`);
}

function markTocCached(idx) {
  const el = $(`#rToc li[data-unit-idx="${idx}"]`);
  if (el) el.classList.add('cached');
}

function findActiveTocIndex(r) {
  if (!r || !r.info || !Array.isArray(r.info.toc)) return -1;
  const toc = r.info.toc;
  if (r.anchor) {
    const exact = toc.findIndex((t) => !t.isVolume && t.index === r.unit && t.anchor === r.anchor);
    if (exact >= 0) return exact;
  }
  const plain = toc.findIndex((t) => !t.isVolume && t.index === r.unit && !t.anchor);
  if (plain >= 0) return plain;
  return toc.findIndex((t) => !t.isVolume && t.index === r.unit);
}

function updateTocActive() {
  const r = S.reader;
  if (!r || !r.info) return;
  const activeIdx = findActiveTocIndex(r);
  const prev = $('#rToc li.current');
  if (prev) prev.classList.remove('current');
  if (activeIdx >= 0) {
    const next = $(`#rToc li[data-i="${activeIdx}"]`);
    if (next) next.classList.add('current');
  }
}

function renderToc() {
  const r = S.reader;
  if (!r || !r.info) { $('#rToc ul').innerHTML = ''; return; }
  const isOnline = r.info.format === 'online';
  const activeIdx = findActiveTocIndex(r);
  $('#rToc ul').innerHTML = r.info.toc.map((t, i) => {
    if (t.isVolume || t.index < 0) {
      return `<li class="toc-vol">${esc(t.title)}</li>`;
    }
    const cached = isOnline && r.cachedSet.has(t.index) ? ' cached' : '';
    const tags = [
      t.isVip ? '<span class="toc-tag vip">VIP</span>' : '',
      t.isPay ? '<span class="toc-tag vip">付费</span>' : '',
    ].join('');
    const titleAttr = t.updateTime ? ` title="更新：${esc(t.updateTime)}"` : '';
    return `<li class="lv${Math.min(t.level, 3)}${i === activeIdx ? ' current' : ''}${cached}" data-i="${i}" data-unit-idx="${t.index}" tabindex="0"${titleAttr}>${esc(t.title)}${tags}</li>`;
  }).join('');
}

function abortReaderFetches(r) {
  if (!r) return;
  for (const k of ['openCtrl', 'loadCtrl', 'prefetchCtrl']) {
    if (r[k]) {
      try { r[k].abort(); } catch {}
      r[k] = null;
    }
  }
}

function startPrefetchWindow(r, startIdx) {
  if (!r || S.reader !== r || !r.info || r.info.format !== 'online') return;
  if (r.prefetchCtrl) {
    try { r.prefetchCtrl.abort(); } catch {}
  }
  const ctrl = new AbortController();
  r.prefetchCtrl = ctrl;
  const seq = ++r.prefetchSeq;
  const maxIdx = Math.min(r.info.units.length - 1, startIdx + PREFETCH_AHEAD);
  const queue = [];
  for (let idx = startIdx + 1; idx <= maxIdx; idx++) {
    if (!r.cachedSet.has(idx)) queue.push(idx);
  }
  if (!queue.length) return;
  (async () => {
    for (const idx of queue) {
      if (ctrl.signal.aborted || S.reader !== r || r.prefetchSeq !== seq) return;
      try {
        const srcQ = r.sourceId ? `&sourceId=${encodeURIComponent(r.sourceId)}` : '';
        await api(`/api/book/online-chapter?key=${encodeURIComponent(r.key)}&i=${idx}${srcQ}`, { signal: ctrl.signal });
        if (ctrl.signal.aborted || S.reader !== r || r.prefetchSeq !== seq) return;
        r.cachedSet.add(idx);
        markTocCached(idx);
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
      if (ctrl.signal.aborted || S.reader !== r || r.prefetchSeq !== seq) return;
      await new Promise((res) => setTimeout(res, 180));
    }
  })();
}

async function gotoUnit(i, { ratio = 0, anchor = '', refresh = false } = {}) {
  const r = S.reader;
  if (!r || !r.info) return;
  if (r.loadCtrl) { try { r.loadCtrl.abort(); } catch {} }
  if (r.prefetchCtrl) { try { r.prefetchCtrl.abort(); } catch {} r.prefetchCtrl = null; }
  const ctrl = new AbortController();
  r.loadCtrl = ctrl;
  i = Math.max(0, Math.min(r.info.units.length - 1, i));
  r.unit = i;
  r.anchor = anchor || '';
  r.restoring = true;
  r.chapterReady = false;
  const seq = ++r.loadSeq;
  const content = $('#rContent');
  const unit = r.info.units[i];
  $('#rChap').textContent = unit.title;
  syncReaderNavDisabled(i === 0, i === r.info.units.length - 1);
  updateTocActive();

  try {
    if (r.info.format === 'online') {
      content.className = 'txt';
      if (!r.cachedSet.has(i) || refresh) {
        content.innerHTML = `<div class="loading-state" style="padding:48px 0">
          <div class="spinner"></div>
          <div>正在加载「${esc(unit.title)}」…</div>
          <div class="muted" style="font-size:12.5px;margin-top:8px">可随时点击左上角「书架」或按 Esc 返回</div>
        </div>`;
        page().scrollTop = 0;
      }
      const srcQ = r.sourceId ? `&sourceId=${encodeURIComponent(r.sourceId)}` : '';
      const ch = await api(`/api/book/online-chapter?key=${encodeURIComponent(r.key)}&i=${i}${srcQ}${refresh ? '&refresh=1' : ''}`, { signal: ctrl.signal });
      if (S.reader !== r || r.loadSeq !== seq) return;
      r.cachedSet.add(i);
      markTocCached(i);
      content.className = 'txt';
      content.innerHTML = `<h2 class="chap">${esc(ch.title || unit.title)}</h2>`
        + (ch.paragraphs && ch.paragraphs.length ? ch.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('') : '<p class="muted">（本章正文解析为空）</p>');
      startPrefetchWindow(r, i);
    } else if (r.info.format === 'txt') {
      const ch = await api(`/api/book/txt?key=${encodeURIComponent(r.key)}&i=${i}`, { signal: ctrl.signal });
      if (S.reader !== r || r.loadSeq !== seq) return;
      content.className = 'txt';
      content.innerHTML = `<h2 class="chap">${esc(ch.title)}</h2>` + ch.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('');
    } else {
      const html = await api(`/api/book/epub?key=${encodeURIComponent(r.key)}&p=${encodeURIComponent(unit.path)}`, { signal: ctrl.signal });
      if (S.reader !== r || r.loadSeq !== seq) return;
      content.className = 'epub';
      renderEpub(html, unit.path, content);
      await waitImages(content);
      if (S.reader !== r || r.loadSeq !== seq) return;
    }
  } catch (e) {
    if ((e && e.name === 'AbortError') || S.reader !== r || r.loadSeq !== seq) return;
    r.restoring = false;
    if (r.info.format === 'online') {
      content.className = 'txt';
      content.innerHTML = `<h2 class="chap">${esc(unit.title)}</h2>
        <div class="callout warn" style="margin:24px 0">${IC.alert}<div>章节加载失败：${esc(e.message)}</div></div>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn primary sm" data-online-retry="${i}">重新加载本章</button>
          <button type="button" class="btn sm" data-close-reader="1">返回书架</button>
        </div>`;
      return;
    }
    throw e;
  }
  if (r.loadCtrl === ctrl) r.loadCtrl = null;

  const target = anchor && content.querySelector(`[id="${CSS.escape(anchor)}"]`);
  if (target) scrollWithinContainer(target, { block: 'start', behavior: 'auto', offset: 12 });
  else setRatio(ratio);
  r.chapterReady = true;
  updatePercent();
  saveProgress();
  setTimeout(() => { if (S.reader === r && r.loadSeq === seq) r.restoring = false; }, 100);
}

function waitImages(root) {
  const imgs = $$('img', root).filter((im) => !im.complete);
  if (!imgs.length) return Promise.resolve();
  return Promise.race([
    Promise.all(imgs.map((im) => new Promise((res) => { im.onload = im.onerror = res; }))),
    new Promise((res) => setTimeout(res, 1500)),
  ]);
}

function resolveIn(base, href) {
  const u = new URL(href, 'http://epub.local/' + base.split('/').map(encodeURIComponent).join('/'));
  return { path: decodeURIComponent(u.pathname.slice(1)), anchor: decodeURIComponent(u.hash.slice(1)) };
}

function renderEpub(text, chapterPath, container) {
  let doc = new DOMParser().parseFromString(text, 'application/xhtml+xml');
  if (doc.querySelector('parsererror') || !doc.body) doc = new DOMParser().parseFromString(text, 'text/html');
  const body = doc.body || doc.documentElement;
  body.querySelectorAll('script,style,link,meta,iframe,object,embed,form,input,button,textarea,select,base,foreignObject,animate,set').forEach((n) => n.remove());
  const res = (p) => `/api/book/epub?key=${encodeURIComponent(S.reader.key)}&p=${encodeURIComponent(p)}`;
  const isDangerousUrl = (v) => /^\s*(?:javascript|vbscript|file):/i.test(v || '') || /^\s*data:(?!image\/(?:png|jpeg|jpg|gif|webp);base64,)/i.test(v || '');
  for (const el of body.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      const an = a.name.toLowerCase();
      if (/^on/i.test(an) || an === 'srcdoc' || an === 'formaction') el.removeAttribute(a.name);
    }
    if (el.style) for (const p of ['color', 'background', 'background-color', 'font-family', 'font-size', 'line-height']) el.style.removeProperty(p);
    const tag = el.localName;
    if (tag === 'img' && el.getAttribute('src')) {
      const s = el.getAttribute('src');
      if (isDangerousUrl(s) || /^https?:/i.test(s)) el.removeAttribute('src');
      else if (!/^data:image\//i.test(s)) el.setAttribute('src', res(resolveIn(chapterPath, s).path));
    } else if (tag === 'image') {
      const h = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      el.removeAttribute('href');
      el.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
      if (h && !isDangerousUrl(h) && !/^https?:/i.test(h)) {
        const v = /^data:image\//i.test(h) ? h : res(resolveIn(chapterPath, h).path);
        el.setAttribute('href', v);
        el.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', v);
      }
    } else if (tag === 'a') {
      const h = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
      el.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
      if (h) {
        el.setAttribute('href', '#');
        if (/^https?:/i.test(h)) el.dataset.ext = h;
        else if (isDangerousUrl(h)) el.removeAttribute('href');
        else {
          const t = h.startsWith('#') ? { path: chapterPath, anchor: h.slice(1) } : resolveIn(chapterPath, h);
          const idx = S.reader.pathIndex.get(t.path);
          if (idx !== undefined) { el.dataset.unit = idx; el.dataset.anchor = t.anchor; }
        }
      }
    } else {
      const hrefVal = el.getAttribute('href');
      const xlinkVal = el.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      if (hrefVal && (isDangerousUrl(hrefVal) || /^https?:/i.test(hrefVal))) el.removeAttribute('href');
      if (xlinkVal && (isDangerousUrl(xlinkVal) || /^https?:/i.test(xlinkVal))) el.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
    }
  }
  container.innerHTML = '';
  for (const n of [...body.childNodes]) container.appendChild(document.importNode(n, true));
}

function updatePercent() {
  const r = S.reader;
  if (!r || !r.info || !r.info.units.length) return 0;
  const pct = Math.min(100, Math.max(0, ((r.unit + currentRatio()) / r.info.units.length) * 100));
  $('#rPercent').textContent = pct.toFixed(1) + '%';
  $('#rProgressFill').style.width = pct.toFixed(2) + '%';
  return pct;
}

let saveTimer;
function saveProgress(immediate) {
  const r = S.reader;
  if (!r || !r.info || !r.info.units || !r.info.units[r.unit] || !r.chapterReady) return;
  clearTimeout(saveTimer);
  const doSave = () => {
    if (!r.info || !r.info.units[r.unit]) return;
    const data = {
      key: r.key,
      unit: r.unit,
      ratio: currentRatio(),
      title: r.info.units[r.unit].title,
      percent: updatePercent(),
      ...(r.sourceId ? { sourceId: r.sourceId } : {}),
    };
    S.progress[r.key] = { ...data, updatedAt: new Date().toISOString() };
    return api('/api/progress', { body: data, keepalive: true }).catch((e) => console.warn(e));
  };
  if (immediate) return doSave();
  saveTimer = setTimeout(doSave, 600);
}

function closeReader() {
  const r = S.reader;
  if (!r) return;
  abortReaderFetches(r);
  clearTimeout(saveTimer);
  if (r.info && r.info.units && r.info.units[r.unit] && r.chapterReady) {
    saveProgress(true);
  }
  releaseWakeLock();
  setReaderChromeHidden(false);
  S.reader = null;
  syncThemeColor();
  $('#reader').classList.add('hidden');
  renderReaderSourceBar(null);
  setTocOpen(false);
  $('#rPopover').classList.add('hidden');
  renderContinue();
  renderBooks();
  renderBookDetail();
}

/* ---------------- 找书工作区 ---------------- */
const STATUS_BADGE = { '寻找中': 'warn', '有候选': 'warn', '已确认': 'ok', '放弃': '' };

function renderFindings() {
  const list = [...S.findings].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  if (!S.selFind && list.length) S.selFind = list[0].id;
  $('#findList').innerHTML = list.length ? list.map((r) => {
    const pending = r.candidates.filter((c) => c.status === '待核实').length;
    const tone = STATUS_BADGE[r.status] || '';
    return `<li data-id="${esc(r.id)}" class="${S.selFind === r.id ? 'active' : ''}" tabindex="0">
      <div class="f-row">
        <span class="status-dot ${tone}"></span>
        <div class="f-title">${esc(r.title)}</div>
      </div>
      <div class="f-sub">${esc(r.status)}${r.genre ? ' · ' + esc(r.genre) : ''} · ${r.clues.length} 条线索${pending ? ` · ${pending} 待确认` : ''}</div>
    </li>`;
  }).join('') : `<li class="empty-item">${S.lib ? '还没有找书记录' : '请先连接书库'}</li>`;
}

function renderFindDetail() {
  const el = $('#findDetail');
  const r = S.findings.find((x) => x.id === S.selFind);
  const aiReady = isAiConfigured();
  const aiModelLabel = aiReady ? `${S.settings.aiModel}` : '';
  if (!r) {
    if (!S.lib) {
      el.innerHTML = `<div class="empty-state">
        <div class="empty-icon">${IC.sparkles}</div>
        <h3>凭记忆找小说</h3>
        <p>连接书库后，即可输入模糊情节让 AI 帮你检索候选书目，核对后再加入书架。</p>
        <button class="btn primary" data-go="library">先连接书库</button>
      </div>`;
      return;
    }
    el.innerHTML = `<div class="panel-card quick-find-card">
      <div class="panel-head">
        <h3>${IC.sparkles}<span>用线索找小说</span></h3>
        ${aiReady
          ? `<span class="badge ok">${esc(aiModelLabel)}</span>`
          : `<button class="btn sm" data-act="goto-ai-settings">配置 API</button>`}
      </div>
      <p class="muted" style="margin:0 0 10px;font-size:13px">每行写一条记得的设定或情节，不太确定的线索可在行首加 <code>?</code>。</p>
      <textarea id="quickFindQuery" rows="5" placeholder="例如：&#10;主角是西幻反派，手下有一冰一火两个强力部下&#10;? 好像在番茄或起点看过，后期有黑龙出场">${esc(S.quickFindDraft.query || '')}</textarea>
      <div class="form-grid-2" style="margin-top:8px">
        <input type="text" id="quickFindGenre" value="${esc(S.quickFindDraft.genre || '')}" placeholder="题材（可选，如 西幻 / 都市）">
        <input type="text" id="quickFindPlatform" value="${esc(S.quickFindDraft.platform || '')}" placeholder="可能平台（可选，如 起点、番茄）">
      </div>
      <div class="reply-actions" style="margin-top:12px">
        <button class="btn primary" data-act="quick-askai" ${S.aiAsking ? 'disabled' : ''}>${IC.sparkles}<span>${S.aiAsking ? 'AI 检索中…' : 'AI 帮我找'}</span></button>
        <button class="btn danger sm${S.aiAsking ? '' : ' hidden'}" data-act="cancel-askai">取消</button>
        <button class="btn" id="emptyNewFindBtn">${IC.plus}<span>新建详细记录</span></button>
        <span class="spacer"></span>
        <button class="btn sm" data-act="goto-ai-settings">${aiReady ? '接口设置' : '配置 API'}</button>
      </div>
      <div class="muted${S.aiAsking ? '' : ' hidden'}" data-ai-status="1" style="margin-top:10px;font-size:12.5px">正在调用 ${esc(aiModelLabel || 'AI')} 检索（思考/联网模型可能需要 20~120 秒），请稍候…</div>
      ${S.aiError._quick ? `<div class="callout err" style="margin-top:10px">${IC.alert}<div style="flex:1;min-width:0"><strong>检索失败：</strong>${esc(S.aiError._quick)}</div><button type="button" class="btn ghost sm" data-act="dismiss-ai-err" data-ekey="_quick" title="关闭提示">${IC.close}</button></div>` : ''}
    </div>`;
    return;
  }
  const prompt = S.prompt[r.id];
  const aiSummary = S.aiSummary[r.id] || '';
  const aiErr = S.aiError[r.id] || '';
  const resolved = r.resolvedBookId && S.books.find((b) => b.id === r.resolvedBookId);
  const hasPendingCands = r.candidates.some((c) => c.status === '待核实');
  el.innerHTML = `<div class="find-inner">
    <div class="find-hero">
      <div style="min-width:0">
        <h1>${esc(r.title)}</h1>
        <div class="meta">
          <span class="badge ${STATUS_BADGE[r.status] || ''}">${esc(r.status)}</span>
          ${r.genre ? `<span class="badge">${esc(r.genre)}</span>` : ''}
          ${r.platformHints.length ? `<span>${esc(r.platformHints.join('、'))}</span>` : ''}
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-shrink:0">
        <button class="btn" data-act="editfind">${IC.edit}<span>编辑</span></button>
        <button class="btn danger sm" data-act="delfind" title="删除这条找书记录">${IC.trash}<span>删除</span></button>
      </div>
    </div>

    ${resolved ? `<div class="callout info">${IC.check}<div>已加入书架：<a href="#" data-act="gobook" data-id="${esc(resolved.id)}"><strong>《${esc(resolved.title)}》</strong></a></div></div>` : ''}

    <div class="panel-card">
      <div class="panel-head">
        <h3>记忆线索</h3>
      </div>
      <ul class="clue-list">
        ${r.clues.map((c) => `<li class="${c.certainty === '模糊' ? 'fuzzy' : ''}"><span class="badge ${c.certainty === '模糊' ? 'warn' : 'ok'}">${esc(c.certainty)}</span><span>${esc(c.text)}</span></li>`).join('') || '<li class="muted">还没有线索</li>'}
      </ul>
      ${r.evidenceRequired.length ? `<div class="sub-block"><div class="sub-label">希望核对的关键情节</div><ul class="clue-list">${r.evidenceRequired.map((e) => `<li>• ${esc(e)}</li>`).join('')}</ul></div>` : ''}
      ${r.excluded.length ? `<div class="sub-block"><div class="sub-label">已排除</div><div class="excluded-chips">${r.excluded.map((e) => `<span class="excluded-chip"><s>《${esc(e.title)}》</s>${e.author ? ' ' + esc(e.author) : ''}${e.reason ? ' · ' + esc(e.reason) : ''}</span>`).join('')}</div></div>` : ''}
      ${r.notes ? `<div class="sub-block"><div class="sub-label">备注</div><div class="pre muted" style="font-size:13px">${esc(r.notes)}</div></div>` : ''}
    </div>

    <div class="panel-card">
      <div class="panel-head">
        <h3>AI 检索</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          ${aiReady ? `<span class="badge ok">${esc(aiModelLabel)}</span>` : '<span class="badge">未配置</span>'}
          <button class="btn sm" data-act="goto-ai-settings">${aiReady ? '接口设置' : '配置 API'}</button>
          <button class="btn sm" data-act="addcand">${IC.plus}<span>手动添加</span></button>
        </div>
      </div>

      <div class="ai-ask-row">
        <input type="text" id="aiExtraNote" placeholder="补充追问细节（可选，如：主角不是穿越者）…">
        <button class="btn primary" data-act="askai" ${S.aiAsking ? 'disabled' : ''}>${IC.sparkles}<span>${S.aiAsking ? '检索中…' : 'AI 找书'}</span></button>
        <button class="btn danger sm${S.aiAsking ? '' : ' hidden'}" data-act="cancel-askai">取消</button>
      </div>
      <div class="muted${S.aiAsking ? '' : ' hidden'}" data-ai-status="1" style="margin-top:8px;font-size:12.5px">正在调用 ${esc(aiModelLabel || 'AI')} 分析线索（思考/联网模型可能需要 20~120 秒）…</div>
      ${aiErr ? `<div class="callout err" style="margin-top:10px">${IC.alert}<div style="flex:1;min-width:0"><strong>上次检索失败：</strong>${esc(aiErr)}</div><button type="button" class="btn ghost sm" data-act="dismiss-ai-err" data-ekey="${esc(r.id)}" title="关闭提示">${IC.close}</button></div>` : ''}
      ${aiSummary ? `<div class="ai-summary-box"><div class="sub-label" style="margin-bottom:4px">AI 分析</div>${esc(aiSummary)}</div>` : ''}

      <details class="tech-details" style="margin-top:12px" ${prompt !== undefined ? 'open' : ''}>
        <summary><span>手动复制提示词 / 粘贴外部 AI 回复</span><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg></summary>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
          <button class="btn sm" data-act="prompt">${IC.sparkles}<span>${prompt !== undefined ? '重新生成提示词' : '生成提示词'}</span></button>
          ${prompt !== undefined ? `<button data-act="copyprompt" class="btn accent sm">${IC.copy}<span>复制提示词</span></button>` : ''}
        </div>
        ${prompt !== undefined ? `<div class="prompt-area"><textarea id="promptBox" rows="8" readonly>${esc(prompt)}</textarea></div>` : ''}
        <div class="sub-block">
          <div class="sub-label">粘贴外部 AI 回复</div>
          <textarea id="replyBox" rows="4" placeholder="粘贴包含 JSON 候选列表的 AI 完整回复…"></textarea>
          <div class="reply-actions">
            <input type="text" id="replySource" placeholder="来源（可选，如 Gemini / Kimi）">
            <button data-act="reply" class="btn sm">解析候选</button>
          </div>
        </div>
      </details>
    </div>

    <div class="find-section">
      <div class="find-section-head">
        <h3>候选结果（${r.candidates.length}）</h3>
      </div>
      ${hasPendingCands ? `<div class="callout warn">${IC.alert}<div>请打开原站或在站内书源核对后再确认加入书架。</div></div>` : (!r.candidates.length ? '<div class="muted" style="font-size:13px">暂无候选结果。</div>' : '')}
      ${r.candidates.map(candCard).join('')}
    </div>

    ${r.aiReplies && r.aiReplies.length ? `<div class="find-section">
      <div class="find-section-head"><h3>历史回复（${r.aiReplies.length}）</h3></div>
      ${r.aiReplies.map((a, idx) => `<details class="archive-item"><summary><span>${esc(a.at)} · ${esc(a.source || 'AI')}</span><button type="button" class="btn ghost sm" data-act="del-reply" data-ridx="${idx}" title="删除这条存档">删除</button></summary><div class="pre muted">${esc(a.text)}</div></details>`).join('')}
    </div>` : ''}
  </div>`;
}

function candCard(c) {
  const cls = c.status === '已排除' ? 'rejected' : c.status === '已确认' ? 'confirmed' : '';
  const badge = c.status === '已确认' ? 'ok' : 'warn';
  const statusText = c.status === '待核实' ? '待确认' : c.status;
  const verifyChips = quickSearchChipsHtml(c.title, false);
  return `<div class="cand-card ${cls}">
    <div class="cand-head">
      <span class="cand-title">《${esc(c.title)}》</span>
      <span class="cand-author">${esc(c.author || '作者未知')}</span>
      <span class="badge ${badge}">${esc(statusText)}</span>
      ${c.confidence ? `<span class="badge accent">匹配度：${esc(c.confidence)}</span>` : ''}
    </div>

    ${c.sources.length ? `<ul class="source-list" style="margin-bottom:10px">${c.sources.map((s) => `
      <li class="source-item">
        <div class="source-meta">
          <div class="source-platform">${esc(s.platform || '原站链接')}</div>
          <div class="source-url">${esc(s.url)}</div>
        </div>
        <button class="btn sm" data-act="openurl" data-url="${esc(s.url)}">${IC.ext}<span>打开原站</span></button>
      </li>`).join('')}</ul>` : '<div class="muted" style="font-size:12.5px;margin-bottom:8px">未附原站链接</div>'}

    ${c.evidence.length ? `<div class="evidence-box">
      <strong style="font-size:12.5px">章节线索</strong>
      <ul>${c.evidence.map((e) => `<li>${e.clue ? `<span class="badge">${esc(e.clue)}</span> ` : ''}${e.chapter ? `<strong>${esc(e.chapter)}</strong> ` : ''}${esc(e.detail || '')}${e.url ? ` <a href="#" data-act="openurl" data-url="${esc(e.url)}">打开章节</a>` : ''}</li>`).join('')}</ul>
    </div>` : ''}

    <div class="cand-meta-lines">
      ${c.matched.length ? `<div>吻合：${esc(c.matched.join('；'))}</div>` : ''}
      ${c.unmatched.length ? `<div>差异：${esc(c.unmatched.join('；'))}</div>` : ''}
      ${c.note ? `<div>说明：${esc(c.note)}</div>` : ''}
      ${c.rejectReason ? `<div>排除原因：${esc(c.rejectReason)}</div>` : ''}
    </div>

    ${verifyChips ? `<div class="sub-block" style="margin-top:10px;padding-top:10px"><div class="sub-label">交叉核实</div>${verifyChips}</div>` : ''}

    <div class="cand-actions">
      ${S.sites.some(isUsableSite) ? `<button class="btn sm" data-act="discover-cand" data-q="${esc(c.title)}">${IC.search}<span>站内书源搜此书</span></button>` : ''}
      ${c.status === '待核实' ? `<button class="btn primary sm" data-act="confirm" data-cid="${esc(c.id)}">${IC.check}<span>确认加入书架</span></button>
      <button class="btn danger sm" data-act="reject" data-cid="${esc(c.id)}">排除</button>` : ''}
      ${c.status === '已排除' ? `<button class="btn sm" data-act="unreject" data-cid="${esc(c.id)}">恢复候选</button>` : ''}
    </div>
  </div>`;
}

function setFindAskingUi(asking) {
  const root = $('#findDetail');
  if (!root) return;
  const quickBtn = $('[data-act="quick-askai"]', root);
  if (quickBtn) {
    quickBtn.disabled = !!asking;
    const sp = $('span', quickBtn);
    if (sp) sp.textContent = asking ? 'AI 检索中…' : 'AI 帮我找';
  }
  const askBtn = $('[data-act="askai"]', root);
  if (askBtn) {
    askBtn.disabled = !!asking;
    const sp = $('span', askBtn);
    if (sp) sp.textContent = asking ? '检索中…' : 'AI 找书';
  }
  const cancelBtn = $('[data-act="cancel-askai"]', root);
  if (cancelBtn) cancelBtn.classList.toggle('hidden', !asking);
  const st = $('[data-ai-status]', root);
  if (st) st.classList.toggle('hidden', !asking);
}

async function askAiFind(payload) {
  if (!S.lib) { toast('请先连接书库', true); return; }
  if (!isAiConfigured()) {
    toast('请先在「设置 → AI 找书 API」配置模型和 API Key', true);
    openSettingsSection('#aiSettingsCard', 'start');
    return;
  }
  if (S.aiAsking) return;
  const errKey = payload && payload.id ? payload.id : '_quick';
  delete S.aiError[errKey];
  const ctrl = new AbortController();
  S.aiAskCtrl = ctrl;
  S.aiAsking = true;
  setFindAskingUi(true);
  try {
    const res = await api('/api/find/ask', { body: payload, signal: ctrl.signal });
    setLibrary(res.library);
    S.selFind = res.record.id;
    delete S.aiError[res.record.id];
    delete S.aiError._quick;
    if (!payload || !payload.id) S.quickFindDraft = { query: '', genre: '', platform: '' };
    if (res.summary) S.aiSummary[res.record.id] = res.summary;
    S.aiAsking = false;
    S.aiAskCtrl = null;
    renderAll();
    if (res.parseError) {
      toast('AI 已返回分析（未解析出结构化候选，完整回复已存档）', true);
    } else if (res.added + res.merged === 0) {
      toast(`AI 检索完成（${res.model}）：暂无新候选，回复已存档`);
    } else {
      toast(`检索完成（${res.model}）：新增 ${res.added} 个候选${res.merged ? `、合并 ${res.merged} 个` : ''}`);
    }
  } catch (e) {
    S.aiAsking = false;
    if (S.aiAskCtrl === ctrl) S.aiAskCtrl = null;
    setFindAskingUi(false);
    if (e && e.name === 'AbortError') {
      toast('已取消本次 AI 检索');
      return;
    }
    const data = e && e.data;
    if (data && data.library) setLibrary(data.library);
    if (data && data.record && data.record.id) {
      S.selFind = data.record.id;
      S.aiError[data.record.id] = (e && e.message) || String(e);
      delete S.aiError._quick;
    } else {
      S.aiError[errKey] = (e && e.message) || String(e);
    }
    renderAll();
    throw e;
  }
}

function editFinding(r) {
  r = r || { clues: [], excluded: [], evidenceRequired: [], platformHints: [] };
  openForm(r.id ? '编辑待找记录' : '新建待找记录', `
    <label>一句话概括 *</label><input type="text" name="title" required value="${esc(r.title || '')}" placeholder="例如：西幻反派主角，冰火两个手下">
    <label>类型 / 题材</label><input type="text" name="genre" value="${esc(r.genre || '')}" placeholder="西幻">
    <label>可能的平台（逗号或顿号分隔）</label><input type="text" name="platformHints" value="${esc(r.platformHints.join('、'))}" placeholder="番茄小说">
    <label>剧情线索（每行一条；行首加 ? 表示模糊记忆）</label>
    <textarea name="clues" rows="6" placeholder="主角是反派&#10;? 黑龙">${esc(r.clues.map((c) => (c.certainty === '模糊' ? '? ' : '') + c.text).join('\n'))}</textarea>
    <label>要求候选提供章节证据的线索（每行一条，可留空）</label>
    <textarea name="evidenceRequired" rows="2">${esc(r.evidenceRequired.join('\n'))}</textarea>
    <label>已排除的作品（每行：书名 | 作者 | 原因）</label>
    <textarea name="excluded" rows="3">${esc(r.excluded.map((e) => [e.title, e.author || '', e.reason || ''].join(' | ')).join('\n'))}</textarea>
    <label>备注</label><textarea name="notes" rows="2">${esc(r.notes || '')}</textarea>
    ${!r.id && isAiConfigured() ? `<label style="display:flex;align-items:center;gap:8px;margin-top:10px;cursor:pointer"><input type="checkbox" name="askNow" checked style="width:auto"><span>保存后立即调用 AI（${esc(S.settings.aiModel)}）检索</span></label>` : ''}`,
  async (fd) => {
    const lines = (k) => String(fd.get(k) || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const payload = {
      ...(r.id ? { id: r.id } : {}),
      title: fd.get('title'), genre: fd.get('genre'), platformHints: fd.get('platformHints'), notes: fd.get('notes'),
      clues: lines('clues').map((l) => /^[?？]/.test(l) ? { text: l.replace(/^[?？]\s*/, ''), certainty: '模糊' } : { text: l, certainty: '确定' }),
      evidenceRequired: lines('evidenceRequired'),
      excluded: lines('excluded').map((l) => { const [title, author, reason] = l.split(/\s*[|｜]\s*/); return { title, author, reason }; }),
    };
    const res = await api('/api/find/save', { body: payload });
    setLibrary(res.library);
    S.selFind = res.record.id;
    delete S.prompt[res.record.id];
    renderAll();
    toast('已保存找书记录');
    if (!r.id && fd.has('askNow') && isAiConfigured()) {
      askAiFind({ id: res.record.id }).catch((e) => toast(e.message, true));
    }
  });
}

function addCandidate(r) {
  openForm('手动添加候选', `
    <label>书名 *</label><input type="text" name="title" required>
    <label>作者</label><input type="text" name="author">
    <label>原站链接（每行：平台 | 链接）</label><textarea name="sources" rows="3"></textarea>
    <label>章节证据（每行：章节 | 说明 | 章节链接）</label><textarea name="evidence" rows="3"></textarea>
    <label>说明</label><input type="text" name="note">`,
  async (fd) => {
    const evidence = String(fd.get('evidence') || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [chapter, detail, url] = l.split(/\s*[|｜]\s*/);
      return { chapter, detail, url };
    });
    const res = await api('/api/find/candidate', { body: { id: r.id, candidate: { title: fd.get('title'), author: fd.get('author'), sources: textToSources(fd.get('sources')), evidence, note: fd.get('note') } } });
    setLibrary(res.library);
    renderAll();
    toast('已添加候选书目');
  });
}

/* ---------------- 设置页状态 ---------------- */
function switchView(v) {
  S.view = v;
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $$('.view').forEach((el) => el.classList.toggle('hidden', el.id !== 'view-' + v));
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  if (v === 'settings') {
    refreshCacheInfo();
    if (isAiConfigured() && S.aiModelsSig !== currentAiSig() && !S.aiModelsLoading) {
      fetchAiModels({ silent: true });
    }
  }
  // 首次切入「挑书」且已有可逛书单源时，自动载入首批书单或首个推荐频道
  if (v === 'sites' && S.lib && !S.discoverTouched && !S.discoverLoading && S.sites.some(isBrowsableSite)) {
    const feedSites = S.sites.filter((s) => s.driver === 'opds' || ((s.driver === 'json' || s.driver === 'html') && s.feedUrl));
    if (feedSites.length) {
      runDiscover('', S.discoverSiteId).catch((e) => toast(e.message, true));
    } else {
      const exSite = S.sites.find((s) => hasExplore(s) && (!s.hasScript || S.settings.enableSourceScripts));
      if (exSite) {
        S.discoverSiteId = exSite.id;
        loadExploreCats(exSite.id).then((cats) => {
          const first = cats.find((c) => !c.isGroup && c.url);
          if (first) return runExplore(exSite.id, first.url, first.title, 1);
        }).catch((e) => toast(e.message, true));
      }
    }
  }
}

async function refreshCacheInfo() {
  const lbl = $('#cacheSizeLabel');
  if (!lbl) return;
  try {
    const info = await api('/api/cache/info');
    if (!info || !info.bytes) {
      lbl.textContent = '当前无缓存';
    } else {
      lbl.textContent = `当前缓存 ${formatBytes(info.bytes)}（${info.files} 个文件）`;
    }
  } catch {
    lbl.textContent = '';
  }
}

function linkUncatalogedModal(b) {
  if (!b || !b.uncataloged || !b.file) return;
  const targets = S.books
    .filter((x) => !x.uncataloged && x.id)
    .sort((a, c) => {
      const ha = a.file && a.fileExists ? 1 : 0;
      const hc = c.file && c.fileExists ? 1 : 0;
      if (ha !== hc) return ha - hc;
      return a.title.localeCompare(c.title, 'zh-CN');
    });
  if (!targets.length) { toast('书架里还没有已编目的书目', true); return; }
  openForm(
    '关联到已有书目',
    `<p class="confirm-sub" style="margin:0 0 10px">将未编目文件 <code>${esc(b.file)}</code> 绑定到下面的书目，阅读进度会自动迁移。</p>
    <label>目标书目</label>
    <select name="targetId">${targets.map((t) => {
      const hasFile = t.file && t.fileExists;
      const label = `${t.title}${t.author ? ' · ' + t.author : ''}${hasFile ? '（已有正文，关联将替换）' : ''}`;
      return `<option value="${esc(t.id)}">${esc(label)}</option>`;
    }).join('')}</select>`,
    async (fd) => {
      const targetId = String(fd.get('targetId') || '').trim();
      if (!targetId) throw new Error('请选择目标书目');
      const r = await api('/api/book/link-uncataloged', { body: { targetId, file: b.file } });
      setLibrary(r.library);
      S.selBook = r.book.id;
      renderAll();
      toast(`已关联到《${r.book.title}》`);
    },
    '确认关联',
    'primary'
  );
}

function renderSettingsExtra() {
  const dataDirDetails = $('#dataDirDetails');
  if (dataDirDetails) dataDirDetails.classList.toggle('hidden', !S.dataDir);
  if ($('#dataDir')) $('#dataDir').textContent = S.dataDir || '';
  $('#openSampleBtn').classList.toggle('hidden', !S.hasSample);

  const recRemotes = S.settings.recentRemotes || [];
  $('#recentRemotesWrap').classList.toggle('hidden', recRemotes.length === 0);
  $('#recentRemotes').innerHTML = recRemotes.map((u) => `<span class="badge tag" data-remote="${esc(u)}">${esc(u)}</span>`).join('');

  const recLibs = S.settings.recentLibraries || [];
  $('#recentLibsWrap').classList.toggle('hidden', recLibs.length === 0);
  $('#recentLibs').innerHTML = recLibs.map((p) => `<span class="badge tag" data-path="${esc(p)}">${esc(p)}</span>`).join('');

  const g = S.git;
  const badge = $('#gitStatusBadge');
  const box = $('#currentRemoteBox');
  const hasLib = !!S.lib;
  const hasRemote = !!(g && g.remoteUrl);

  $('#bindRemoteBtn').classList.toggle('hidden', !hasLib);
  $('#setPullBtn').disabled = !hasRemote;
  $('#setPushBtn').disabled = !hasRemote;

  if (!hasLib) {
    badge.className = 'badge warn';
    badge.textContent = '未连接';
    box.classList.add('hidden');
    $('#libPathDisplay').textContent = '—';
  } else if (hasRemote) {
    const pending = (g.dirtyCount || 0) + (g.ahead || 0);
    badge.className = pending > 0 ? 'badge accent' : 'badge ok';
    badge.textContent = pending > 0 ? `待推送 ${pending} 项` : '已与远端同步';
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="rs-row"><strong>${esc(S.lib.name)}</strong><span class="badge">${esc(g.branch || 'main')} 分支</span></div>
      <div class="rs-url">${esc(g.remoteUrl)}</div>
      ${g.dirtyCount > 0 ? `<div class="muted" style="font-size:12px">本地有 ${g.dirtyCount} 个文件待提交推送${g.changes && g.changes.length ? '：' + esc(g.changes.slice(0, 3).join('、')) + (g.changes.length > 3 ? '…' : '') : ''}</div>` : ''}`;
  } else {
    badge.className = 'badge';
    badge.textContent = '未绑定远端';
    box.classList.add('hidden');
  }
}

async function openLibrary(p, init) {
  const r = await api('/api/library/open', { body: { path: p, init } });
  S.settings = r.settings;
  S.selBook = null; S.selFind = null; S.knownKeys = null; resetDiscover();
  setLibrary(r.library);
  renderAll();
  switchView('library');
  toast(`已打开书库：${r.library.name}（${r.library.books.length} 本）`);
}

function setFilter(val) {
  S.filter = val;
  $$('#filterGroup .pill').forEach((b) => b.classList.toggle('active', b.dataset.filter === val));
  renderContinue();
  renderBooks();
}

async function searchOnSite(siteId, query) {
  const site = S.sites.find((s) => s.id === siteId);
  if (!site) return;
  if (isDirectSite(site)) {
    switchView('sites');
    setSiteMode('discover');
    $('#siteQuery').value = query || '';
    await runDiscover(query || '', site.id);
    return;
  }
  const url = buildSearchUrl(site, query);
  if (!url) { toast('该站点未配置有效链接', true); return; }
  await openUrl(url);
}

/* ---------------- 事件绑定 ---------------- */
async function deleteBook(b) {
  if (!b) return;
  let sub;
  if (b.uncataloged) {
    sub = `将删除本地正文文件 ${b.file} 及对应的阅读进度（未编目文件不会保留备份）。`;
  } else if (b.file && b.fileExists) {
    sub = `将删除书目记录、本地正文文件 ${b.file}，以及本机阅读进度与在线缓存（如有 Git 同步，推送后同步到远端）。`;
  } else {
    sub = '将删除书目记录，以及本机阅读进度与在线缓存（如有 Git 同步，推送后同步到远端）。';
  }
  const ok = await openConfirm('移出书架', `确定从书架删除《${b.title}》吗？`, sub, '确认删除', 'danger');
  if (!ok) return;
  const r = await api('/api/book/delete', { body: { id: b.id || '', key: b.key } });
  if (S.selBook === b.key) S.selBook = null;
  if (b.id && Array.isArray(S.discoverResults)) {
    for (const row of S.discoverResults) {
      if (row.existingBookId === b.id) {
        row.existingBookId = null;
        row.existingHasFile = false;
        row.existingCanReadOnline = false;
      }
    }
  }
  setLibrary(r.library);
  renderAll();
  toast(`已从书架删除《${b.title}》`);
}

function bind() {
  $('#modalCloseBtn').onclick = () => { const d = $('#modal'); if (!d._busy) d.close('cancel'); };
  $('#modalCancelBtn').onclick = () => { const d = $('#modal'); if (!d._busy) d.close('cancel'); };
  $('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) switchView(b.dataset.view); };
  $('#libPill').onclick = () => switchView('settings');
  $('#rescanBtn').onclick = guard(syncPullOrScan);
  $('#syncPushBtn').onclick = guard(syncPush);
  $('#appUpdateBtn').onclick = () => showUpdateModal();
  $('#checkUpdateBtn').onclick = guard(() => checkAppUpdate(false));
  $('#applyUpdateBtn').onclick = guard(applyAppUpdate);
  document.addEventListener('click', guard(async (e) => {
    const relBtn = e.target.closest('[data-open-release]');
    if (relBtn && relBtn.dataset.openRelease) {
      e.preventDefault();
      await openUrl(relBtn.dataset.openRelease);
    }
  }));
  $('#setAutoCheck').onchange = guard((e) => updateSettings({ autoCheckUpdate: e.target.checked }, true));
  $('#setAutoApply').onchange = guard((e) => updateSettings({ autoApplyUpdate: e.target.checked }, true));
  $('#setEnableScripts').onchange = guard(async (e) => {
    const wantOn = e.target.checked;
    if (wantOn) {
      const ok = await openConfirm(
        '开启 Legado 书源脚本',
        '确定开启书源脚本执行吗？',
        '脚本将在隔离沙盒中运行（禁止本地文件、本机/局域网访问及 webView），但仍建议只导入你信任的书源。此开关仅保存在本机，不会同步到 Git 书库。',
        '确认开启',
        'accent'
      );
      if (!ok) {
        e.target.checked = false;
        return;
      }
    }
    await updateSettings({ enableSourceScripts: wantOn }, true);
    S.siteChecks = {};
    renderSites();
    renderDiscover();
    toast(wantOn ? '已开启 Legado 书源脚本（仅本机生效）' : '已关闭 Legado 书源脚本');
  });

  // AI 找书 API 设置（仅存本机 settings.json）
  $('#aiPresetBar').onclick = (e) => {
    const b = e.target.closest('[data-ai-preset]');
    if (!b) return;
    const key = b.dataset.aiPreset;
    const p = AI_PRESETS[key];
    if (!p) return;
    $('#setAiProvider').value = p.provider;
    $('#setAiBaseUrl').value = p.baseUrl;
    $('#setAiModel').value = p.model;
    $('#aiTestResult').textContent = '';
    clearAiModelsUi();
    syncAiWebSearchVisibility();
    if (key === 'ollama') {
      toast('已填充本地 Ollama 模板，正在自动检测本地模型…');
      fetchAiModels({ silent: true });
    } else if (key === 'vertex') {
      toast('已填充 Vertex AI 模板，可粘贴 AQ. 密钥或点「导入 JSON」选择 GCP 服务账号密钥');
    } else {
      toast(`已填充 ${b.textContent} 模板，填好 API Key 后可自动检测可用模型`);
    }
  };
  $('#importVertexJsonBtn').onclick = () => {
    const inp = $('#vertexJsonFileInput');
    if (inp) { inp.value = ''; inp.click(); }
  };
  $('#vertexJsonFileInput').onchange = guard(async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const text = (await f.text()).trim();
    let parsed;
    try { parsed = JSON.parse(text); } catch {
      throw new Error('所选文件不是有效的 JSON');
    }
    if (!parsed || typeof parsed !== 'object' || !parsed.client_email || !parsed.private_key) {
      throw new Error('该 JSON 不是有效的 GCP 服务账号密钥文件（缺少 client_email 或 private_key）');
    }
    $('#setAiProvider').value = 'vertex';
    syncAiWebSearchVisibility();
    if (!$('#setAiBaseUrl').value.trim()) $('#setAiBaseUrl').value = AI_PRESETS.vertex.baseUrl;
    if (!$('#setAiModel').value.trim()) $('#setAiModel').value = AI_PRESETS.vertex.model;
    $('#setAiApiKey').value = text;
    const proj = parsed.project_id ? `（项目 ${parsed.project_id}）` : '';
    toast(`已加载服务账号 ${parsed.client_email}${proj}，请点「保存配置」或「测试连接」`);
    fetchAiModels({ silent: true });
  });
  $('#setAiProvider').onchange = () => {
    clearAiModelsUi();
    syncAiWebSearchVisibility();
  };
  $('#setAiBaseUrl').onchange = () => {
    if (S.aiModelsSig !== currentAiSig()) clearAiModelsUi();
  };
  $('#setAiApiKey').onchange = () => {
    const k = $('#setAiApiKey').value.trim();
    if (k.length >= 8 && !S.aiModelsLoading) {
      fetchAiModels({ silent: true });
    }
  };
  $('#setAiModel').oninput = () => {
    const sel = $('#aiModelSelect');
    if (!sel || !S.aiModels.length) return;
    const cur = $('#setAiModel').value.trim();
    sel.value = S.aiModels.some((m) => m.id === cur) ? cur : '';
  };
  $('#aiModelSelect').onchange = (e) => {
    if (e.target.value) $('#setAiModel').value = e.target.value;
  };
  $('#fetchAiModelsBtn').onclick = guard(() => fetchAiModels({ silent: false }));
  $('#saveAiBtn').onclick = guard(async () => {
    const patch = readAiForm();
    await updateSettings(patch, true);
    $('#setAiApiKey').value = '';
    applySettings();
    renderFindDetail();
    toast('AI 接口配置已保存');
    if (S.aiModelsSig !== currentAiSig()) fetchAiModels({ silent: true });
  });
  $('#clearAiKeyBtn').onclick = guard(async () => {
    await updateSettings({ aiClearApiKey: true }, true);
    $('#setAiApiKey').value = '';
    $('#aiTestResult').textContent = '';
    clearAiModelsUi();
    applySettings();
    renderFindDetail();
    toast('已清除本机保存的 API Key');
  });
  $('#testAiBtn').onclick = guard(async () => {
    const btn = $('#testAiBtn');
    const out = $('#aiTestResult');
    btn.disabled = true;
    out.textContent = '连接测试中…';
    try {
      const r = await api('/api/ai/test', { body: readAiForm() });
      out.textContent = `连接成功 · ${r.model} · ${r.latencyMs}ms`;
      toast(`AI 接口连接成功（${r.latencyMs}ms）`);
      if (S.aiModelsSig !== currentAiSig()) fetchAiModels({ silent: true });
    } catch (e) {
      out.textContent = `失败：${e.message}`;
      throw e;
    } finally {
      btn.disabled = false;
    }
  });
  const toggleTheme = () => updateSettings({ theme: S.settings.theme === 'dark' ? 'light' : 'dark' });
  $('#themeBtn').onclick = toggleTheme;
  $('#rTheme').onclick = toggleTheme;
  $('#rbThemeBtn').onclick = toggleTheme;

  $('#authForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#authSubmitBtn');
    const errEl = $('#authError');
    const pwd = $('#authPassword').value;
    if (errEl) errEl.classList.add('hidden');
    btn.disabled = true;
    try {
      await api('/api/auth/login', { body: { password: pwd } });
      hideAuthGate();
      await loadInitialState();
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || '登录失败';
        errEl.classList.remove('hidden');
      }
    } finally {
      btn.disabled = false;
    }
  };
  $('#logoutBtn').onclick = guard(async () => {
    await api('/api/auth/logout', { body: {} });
    if (S.jobPollTimer) { clearInterval(S.jobPollTimer); S.jobPollTimer = null; }
    closeReader();
    showAuthGate('已退出登录');
  });

  // 首次远端接入卡片
  $('#onboardForm').onsubmit = guard(async (e) => {
    e.preventDefault();
    await connectRemote($('#onboardUrl').value);
  });
  $('#onboardRecents').onclick = guard(async (e) => {
    const t = e.target.closest('[data-remote]');
    if (t) await connectRemote(t.dataset.remote);
  });
  $('#onboardCreateBtn').onclick = guard(createManagedLibrary);
  $('#onboardSampleBtn').onclick = guard(openSampleLibrary);

  // 书库搜索与筛选
  $('#search').oninput = () => { renderContinue(); renderBooks(); };
  $('#filterGroup').onclick = (e) => { const b = e.target.closest('[data-filter]'); if (b) setFilter(b.dataset.filter); };
  $('#bookCountBar').onchange = (e) => {
    if (e.target && e.target.id === 'bookSort') {
      S.bookSort = e.target.value || 'recent';
      try { localStorage.setItem('nr.bookSort', S.bookSort); } catch {}
      renderBooks();
    }
  };
  const bindEnterSpace = (root, sel) => {
    if (!root) return;
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test((e.target && e.target.tagName) || '')) return;
      const target = e.target.closest(sel);
      if (!target) return;
      e.preventDefault();
      target.click();
    });
  };
  bindEnterSpace($('#bookList'), 'li[data-key]');
  bindEnterSpace($('#tagBar'), '[data-tag]');
  bindEnterSpace($('#findList'), 'li[data-id]');
  bindEnterSpace($('#rToc'), 'li[data-i]');
  $('#tagBar').onclick = (e) => {
    const t = e.target.closest('[data-tag]');
    if (!t) return;
    S.tag = S.tag === t.dataset.tag ? null : t.dataset.tag;
    renderContinue(); renderTags(); renderBooks();
  };
  $('#continueCard').onclick = guard(async (e) => {
    const btn = e.target.closest('[data-continue]');
    if (btn) await openBook(btn.dataset.continue);
  });

  $('#bookList').onclick = (e) => {
    const qd = e.target.closest('[data-quick-del]');
    if (qd) {
      e.stopPropagation();
      const target = S.books.find((x) => x.key === qd.dataset.quickDel);
      if (target) deleteBook(target).catch((err) => { console.error(err); toast(err.message, true); });
      return;
    }
    const qr = e.target.closest('[data-quick-read]');
    if (qr) {
      e.stopPropagation();
      openBook(qr.dataset.quickRead).catch((err) => { console.error(err); toast(err.message, true); });
      return;
    }
    if (e.target.closest('[data-empty-import]')) { $('#importFilesBtn').click(); return; }
    const go = e.target.closest('[data-go]');
    if (go) { switchView(go.dataset.go); return; }
    const li = e.target.closest('li[data-key]');
    if (!li) return;
    S.selBook = li.dataset.key;
    S.newKeys.delete(li.dataset.key);
    renderBooks(); renderBookDetail();
  };
  $('#bookList').ondblclick = guard(async (e) => {
    if (e.target.closest('button')) return;
    const li = e.target.closest('li[data-key]');
    const b = li && S.books.find((x) => x.key === li.dataset.key);
    if (b && isReadableBook(b)) await openBook(b.key);
  });
  $('#importFilesBtn').onclick = () => {
    if (!S.lib) { toast('请先连接远端书库或新建书库', true); return; }
    const inp = $('#batchFileInput');
    inp.value = '';
    inp.click();
  };
  $('#batchFileInput').onchange = guard(async (e) => {
    if (e.target.files && e.target.files.length) await openBatchImport(e.target.files);
  });

  // 全窗口拖拽 TXT / EPUB 导入
  let dragDepth = 0;
  const isFileDrag = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  document.addEventListener('dragenter', (e) => {
    if (!isFileDrag(e) || S.reader || $('#modal').open) return;
    e.preventDefault();
    dragDepth++;
    $('#dropOverlay').classList.remove('hidden');
  });
  document.addEventListener('dragover', (e) => {
    if (!isFileDrag(e) || S.reader || $('#modal').open) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('dragleave', (e) => {
    if (!isFileDrag(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) $('#dropOverlay').classList.add('hidden');
  });
  document.addEventListener('drop', guard(async (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth = 0;
    $('#dropOverlay').classList.add('hidden');
    if (S.reader || $('#modal').open) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length) await openBatchImport(e.dataTransfer.files);
  }));

  $('#newBookBtn').onclick = () => S.lib ? editBook(null) : toast('请先连接书库', true);

  const inspBackdrop = $('#inspectorBackdrop');
  if (inspBackdrop) {
    inspBackdrop.onclick = () => { S.selBook = null; renderBooks(); renderBookDetail(); };
  }
  $('#bookDetail').onclick = guard(async (e) => {
    const openMenu = $('details.more-menu[open]', $('#bookDetail'));
    if (openMenu && !e.target.closest('details.more-menu')) openMenu.removeAttribute('open');
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); switchView(go.dataset.go); return; }
    const chip = e.target.closest('[data-site-search]');
    if (chip) { await searchOnSite(chip.dataset.siteSearch, chip.dataset.q); return; }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (openMenu && btn.closest('details.more-menu')) openMenu.removeAttribute('open');
    const act = btn.dataset.act;
    if (act === 'close') { S.selBook = null; renderBooks(); renderBookDetail(); return; }
    const b = S.books.find((x) => x.key === S.selBook);
    if (!b) return;
    if (act === 'read') await openBook(b.key);
    else if (act === 'pull-txt') await startBookTxtDownload(b);
    else if (act === 'pull-direct') await pullDirectBook(b, b.directDownloads && b.directDownloads[0]);
    else if (act === 'cancel-dl') await cancelDownloadJob(btn.dataset.jobId);
    else if (act === 'export') downloadLocalBook(b.key);
    else if (act === 'edit') editBook(b);
    else if (act === 'catalog') editBook({ title: b.title, author: b.author, file: b.file }, b.key);
    else if (act === 'import') importBody(b);
    else if (act === 'upload-cover') uploadCover(b);
    else if (act === 'link-existing') linkUncatalogedModal(b);
    else if (act === 'reset-progress') {
      const ok = await openConfirm('重置阅读进度', `确定重置《${b.title}》的阅读进度吗？`, '只清空本机保存的阅读章节与进度百分比，不影响正文和书目信息。', '确认重置', 'danger');
      if (!ok) return;
      const r = await api('/api/progress/reset', { body: { key: b.key, id: b.id || '', file: b.file || '' } });
      setLibrary(r.library);
      renderAll();
      toast(`已重置《${b.title}》的阅读进度`);
    } else if (act === 'clear-cover') {
      const ok = await openConfirm('移除自定义封面', `确定移除《${b.title}》的自定义封面吗？`, '会删除书库 covers/ 下的对应图片并恢复为文字封面。', '确认移除', 'danger');
      if (!ok) return;
      const r = await api('/api/book/clear-asset', { body: { id: b.id, kind: 'cover' } });
      setLibrary(r.library);
      renderAll();
      toast('已移除自定义封面');
    } else if (act === 'clear-file') {
      const ok = await openConfirm('仅移除本地正文', `确定删除《${b.title}》的本地正文文件 ${b.file} 吗？`, '书目记录、原站入口与在线阅读能力将保留，后续可随时重新下载或导入。', '确认移除', 'danger');
      if (!ok) return;
      const r = await api('/api/book/clear-asset', { body: { id: b.id, kind: 'file' } });
      setLibrary(r.library);
      renderAll();
      toast('已移除本地正文，书目记录已保留');
    } else if (act === 'delete') await deleteBook(b);
    else if (act === 'open') await openUrl(b.sources[Number(btn.dataset.i)].url);
  });

  // 站内挑书 & 书源管理
  $('#siteModeTabs').onclick = (e) => { const b = e.target.closest('[data-smode]'); if (b) setSiteMode(b.dataset.smode); };
  $('#discoverForm').onsubmit = guard(async (e) => {
    e.preventDefault();
    await runDiscover($('#siteQuery').value, S.discoverSiteId);
  });
  const switchDiscoverSite = async (sid) => {
    S.discoverSiteId = sid;
    S.exploreExpanded = false;
    S.exploreFilter = '';
    S.exploreActive = null;
    S.discoverStatusOpen = false;
    renderDiscover();
    const q = $('#siteQuery').value.trim();
    const site = S.sites.find((s) => s.id === S.discoverSiteId);
    if (site && hasExplore(site)) {
      const cats = await loadExploreCats(site.id);
      if (q && !isExploreOnlySite(site)) {
        await runDiscover(q, site.id);
      } else {
        const first = cats.find((x) => !x.isGroup && x.url);
        if (first) await runExplore(site.id, first.url, first.title, 1);
        else if (q) await runDiscover(q, site.id);
      }
      return;
    }
    if (q || !S.discoverSiteId || isBrowsableSite(site)) await runDiscover(q, S.discoverSiteId);
  };
  const browseNow = async () => {
    $('#siteQuery').value = '';
    const selSite = S.discoverSiteId ? S.sites.find((s) => s.id === S.discoverSiteId) : null;
    if (selSite && hasExplore(selSite) && !isGatedSite(selSite)) {
      const cats = await loadExploreCats(selSite.id);
      const first = cats.find((c) => !c.isGroup && c.url);
      if (first) { await runExplore(selSite.id, first.url, first.title, 1); return; }
    }
    const browsable = S.sites.filter((s) => isBrowsableSite(s) && !isGatedSite(s) && !isBadCheckedSite(s));
    if (!browsable.length) { toast('没有可浏览的书源', true); return; }
    const feedOnly = browsable.filter((s) => !hasExplore(s));
    if (feedOnly.length && !selSite) {
      await runDiscover('', '');
      return;
    }
    const candidates = browsable
      .filter((s) => hasExplore(s) && (!s.hasScript || S.settings.enableSourceScripts))
      .sort((a, b) => ((S.siteChecks[b.id]?.ok ? 1 : 0) - (S.siteChecks[a.id]?.ok ? 1 : 0)));
    const pool = candidates.length ? candidates : browsable;
    for (const target of pool.slice(0, 4)) {
      if (!hasExplore(target)) { await runDiscover('', target.id); return; }
      S.discoverSiteId = target.id;
      S.exploreExpanded = false;
      S.exploreFilter = '';
      const cats = await loadExploreCats(target.id);
      const first = cats.find((c) => !c.isGroup && c.url);
      if (!first) continue;
      const got = await runExplore(target.id, first.url, first.title, 1);
      if (got && got.length) return;
    }
    toast('前几个书源均无内容，可在「书源」页点「检测可用性」清理无效源', true);
  };
  $('#discoverBrowseBtn').onclick = guard(browseNow);
  $('#discoverSourceSelect').onchange = guard(async (e) => {
    await switchDiscoverSite(e.target.value);
  });
  $('#discoverSourceBar').onclick = guard(async (e) => {
    const vBtn = e.target.closest('[data-dvars]');
    if (vBtn) {
      const vs = S.sites.find((s) => s.id === vBtn.dataset.dvars);
      if (vs) await openSourceVarsModal(vs);
      return;
    }
    const c = e.target.closest('[data-dsite]');
    if (c) await switchDiscoverSite(c.dataset.dsite);
  });
  $('#discoverExploreBar').onclick = guard(async (e) => {
    const detectBtn = e.target.closest('[data-ex-detect]');
    if (detectBtn) {
      await detectSiteExplore(detectBtn.dataset.exDetect, { autoBrowse: true });
      return;
    }
    if (e.target.closest('[data-ex-vars]')) {
      const site = S.sites.find((s) => s.id === S.discoverSiteId);
      if (site) await openSourceVarsModal(site);
      return;
    }
    if (e.target.closest('[data-ex-toggle]')) {
      S.exploreExpanded = !S.exploreExpanded;
      renderExploreBar();
      return;
    }
    const chip = e.target.closest('[data-ex-url]');
    if (!chip || !S.discoverSiteId) return;
    $('#siteQuery').value = '';
    await runExplore(S.discoverSiteId, chip.dataset.exUrl, chip.dataset.exTitle, 1);
  });
  $('#discoverExploreBar').oninput = (e) => {
    if (e.target.matches('[data-ex-filter]')) {
      S.exploreFilter = e.target.value;
      updateExploreChipsOnly();
    }
  };
  $('#discoverMetaBar').onclick = guard(async (e) => {
    if (e.target.closest('[data-dstat-toggle]')) {
      S.discoverStatusOpen = !S.discoverStatusOpen;
      renderDiscoverMetaBar(getFilteredDiscoverEntries().length);
      return;
    }
    const vBtn = e.target.closest('[data-dvars]');
    if (vBtn) {
      const vs = S.sites.find((s) => s.id === vBtn.dataset.dvars);
      if (vs) await openSourceVarsModal(vs);
      return;
    }
    if (e.target.closest('[data-dact="goto-check"]')) {
      setSiteMode('manage');
      renderSites();
      if (!S.siteChecking && !Object.keys(S.siteChecks).length) await runSitesHealthCheck();
    }
  });
  $('#discoverMetaBar').onchange = (e) => {
    if (e.target.matches('[data-dfilter-sel]')) {
      S.discoverFilter = e.target.value;
      renderDiscoverList();
    } else if (e.target.matches('[data-dsort]')) {
      S.discoverSort = e.target.value;
      renderDiscoverList();
    }
  };
  $('#discoverPager').onclick = guard(async (e) => {
    const btn = e.target.closest('[data-ex-page]');
    if (!btn || btn.disabled || !S.exploreActive) return;
    const nextPage = Math.max(1, Number(btn.dataset.exPage) || 1);
    await runExplore(S.exploreActive.siteId, S.exploreActive.url, S.exploreActive.title, nextPage);
    scrollWithinContainer($('#discoverList'), { block: 'start', offset: 12 });
  });
  $('#discoverList').onclick = guard(async (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { switchView(go.dataset.go); return; }
    const actEl = e.target.closest('[data-dact]');
    if (!actEl) return;
    const act = actEl.dataset.dact;
    if (act === 'import-json') importSitesJsonModal();
    else if (act === 'add-opds') { setSiteMode('manage'); editSite({ kind: '电子书库', driver: 'opds' }); }
    else if (act === 'browse-now') await browseNow();
    else if (act === 'goto-check') { setSiteMode('manage'); renderSites(); if (!S.siteChecking) await runSitesHealthCheck(); }
    else if (act === 'pick') await pickResult(Number(actEl.dataset.idx), actEl);
    else if (act === 'preview') previewResult(Number(actEl.dataset.idx));
    else if (act === 'read-book') await openBook(actEl.dataset.bid);
    else if (act === 'goto-book') { S.selBook = actEl.dataset.bid; switchView('library'); renderBooks(); renderBookDetail(); }
    else if (act === 'open-ext') await openUrl(actEl.dataset.url);
  });

  $('#checkSitesBtn').onclick = guard(runSitesHealthCheck);
  $('#pruneSitesBtn').onclick = guard(pruneInvalidSites);
  $('#siteCheckBar').onclick = (e) => {
    if (e.target.closest('[data-check-stop]')) { S.siteCheckStop = true; }
  };
  $('#newSiteBtn').onclick = () => S.lib ? editSite(null) : toast('请先连接书库', true);
  $('#importSitesJsonBtn').onclick = () => S.lib ? importSitesJsonModal() : toast('请先连接书库', true);
  $('#exportSitesBtn').onclick = () => {
    if (!S.lib) { toast('请先连接书库', true); return; }
    if (!S.sites.length) { toast('当前没有可导出的书源'); return; }
    const a = document.createElement('a');
    a.href = '/api/sites/export';
    a.download = 'novelreader-sites.json';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  $('#clearSitesBtn').onclick = guard(async () => {
    if (!S.lib) { toast('请先连接书库', true); return; }
    if (!S.sites.length) { toast('书源列表已经是空的'); return; }
    const ok = await openConfirm('清空全部书源', `确定移除当前全部 ${S.sites.length} 个书源吗？`, '只清空 sites.json，不影响你书架里已经保存的书目和本地正文。', '全部清空', 'danger');
    if (!ok) return;
    const r = await api('/api/sites/clear', { body: {} });
    setLibrary(r.library);
    resetDiscover();
    renderAll();
    toast(`已清空 ${r.removed} 个书源`);
  });
  $('#siteKindGroup').onclick = (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    S.siteKind = b.dataset.kind;
    $$('#siteKindGroup .pill').forEach((p) => p.classList.toggle('active', p.dataset.kind === S.siteKind));
    renderSites();
  };
  $('#siteManageSearch').oninput = (e) => {
    S.siteManageQuery = e.target.value;
    renderSites();
  };
  $('#siteList').onclick = guard(async (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { switchView(go.dataset.go); return; }
    if (e.target.closest('[data-empty-import-sites]')) { importSitesJsonModal(); return; }
    if (e.target.closest('[data-empty-new-site]')) { editSite(null); return; }
    const btn = e.target.closest('[data-sact]');
    if (!btn) return;
    const card = btn.closest('[data-sid]');
    const site = card && S.sites.find((s) => s.id === card.dataset.sid);
    if (!site) return;
    const act = btn.dataset.sact;
    if (act === 'home') await openUrl(site.homeUrl);
    else if (act === 'detect-explore') await detectSiteExplore(site.id, { autoBrowse: false });
    else if (act === 'vars') await openSourceVarsModal(site);
    else if (act === 'discover') {
      setSiteMode('discover');
      S.discoverSiteId = site.id;
      S.exploreExpanded = false;
      S.exploreFilter = '';
      S.exploreActive = null;
      renderDiscover();
      if (hasExplore(site)) {
        const cats = await loadExploreCats(site.id);
        const first = cats.find((x) => !x.isGroup && x.url);
        if ($('#siteQuery').value.trim() && !isExploreOnlySite(site)) await runDiscover($('#siteQuery').value.trim(), site.id);
        else if (first) await runExplore(site.id, first.url, first.title, 1);
      } else if (isBrowsableSite(site) || $('#siteQuery').value.trim()) {
        await runDiscover($('#siteQuery').value.trim(), site.id);
      } else {
        $('#siteQuery').focus();
      }
    } else if (act === 'edit') editSite(site);
    else if (act === 'del') {
      const ok = await openConfirm('删除书源', `确定删除「${site.name}」吗？`, '删除只会从 sites.json 移除该书源，不影响已有书目。', '删除', 'danger');
      if (!ok) return;
      const r = await api('/api/sites/delete', { body: { id: site.id } });
      setLibrary(r.library);
      renderAll();
      toast(`已删除「${site.name}」`);
    }
  });

  // 找书
  $('#newFindBtn').onclick = () => S.lib ? editFinding(null) : toast('请先连接书库', true);
  $('#findList').onclick = (e) => {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    S.selFind = li.dataset.id;
    renderFindings(); renderFindDetail();
  };
  $('#findDetail').onclick = guard(async (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { switchView(go.dataset.go); return; }
    if (e.target.closest('#emptyNewFindBtn')) { editFinding(null); return; }
    const chip = e.target.closest('[data-site-search]');
    if (chip) { await searchOnSite(chip.dataset.siteSearch, chip.dataset.q); return; }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    e.preventDefault();
    const r = S.findings.find((x) => x.id === S.selFind);
    const act = btn.dataset.act;
    if (act === 'goto-ai-settings') {
      openSettingsSection('#aiSettingsCard', 'start');
    } else if (act === 'cancel-askai') {
      if (S.aiAskCtrl) { try { S.aiAskCtrl.abort(); } catch {} }
    } else if (act === 'dismiss-ai-err') {
      const ek = btn.dataset.ekey || '_quick';
      if (ek === '_quick') {
        const qEl = $('#quickFindQuery');
        const gEl = $('#quickFindGenre');
        const pEl = $('#quickFindPlatform');
        if (qEl) S.quickFindDraft.query = qEl.value;
        if (gEl) S.quickFindDraft.genre = gEl.value;
        if (pEl) S.quickFindDraft.platform = pEl.value;
      }
      delete S.aiError[ek];
      renderFindDetail();
    } else if (act === 'quick-askai') {
      const qEl = $('#quickFindQuery');
      const query = qEl ? qEl.value.trim() : '';
      const genre = $('#quickFindGenre') ? $('#quickFindGenre').value.trim() : '';
      const platformHints = $('#quickFindPlatform') ? $('#quickFindPlatform').value.trim() : '';
      S.quickFindDraft = { query: qEl ? qEl.value : '', genre, platform: platformHints };
      if (!query) { toast('请先输入你记得的小说线索', true); return; }
      await askAiFind({ query, genre, platformHints });
    } else if (act === 'askai') {
      const extraEl = $('#aiExtraNote');
      const extraNote = extraEl ? extraEl.value.trim() : '';
      await askAiFind({ id: r.id, extraNote });
    } else if (act === 'discover-cand') {
      const q = btn.dataset.q || '';
      if (!q) return;
      switchView('sites');
      setSiteMode('discover');
      $('#siteQuery').value = q;
      await runDiscover(q, '');
    } else if (act === 'editfind') editFinding(r);
    else if (act === 'delfind') {
      if (!r) return;
      const ok = await openConfirm('删除待找记录', `确定删除「${r.title}」吗？`, '删除后将移除该条找书线索、候选与 AI 回复存档（不会影响已转正的正式书目）。', '确认删除', 'danger');
      if (!ok) return;
      const res = await api('/api/find/delete', { body: { id: r.id } });
      delete S.prompt[r.id];
      delete S.aiSummary[r.id];
      if (S.selFind === r.id) S.selFind = null;
      setLibrary(res.library);
      renderAll();
      toast(`已删除待找记录「${r.title}」`);
    } else if (act === 'addcand') addCandidate(r);
    else if (act === 'prompt') {
      S.prompt[r.id] = (await api('/api/find/prompt?id=' + encodeURIComponent(r.id))).prompt;
      renderFindDetail();
      scrollWithinContainer($('#promptBox'), { block: 'center' });
    } else if (act === 'copyprompt') {
      await copyText($('#promptBox').value);
      toast('提示词已复制，粘贴给联网 AI 吧');
    } else if (act === 'reply') {
      const text = $('#replyBox').value;
      const res = await api('/api/find/reply', { body: { id: r.id, text, source: $('#replySource').value } });
      setLibrary(res.library);
      renderAll();
      toast(`已解析：新增 ${res.added} 个候选，合并 ${res.merged} 个${res.skipped ? `，跳过已排除 ${res.skipped} 个` : ''}`);
    } else if (act === 'openurl') await openUrl(btn.dataset.url);
    else if (act === 'reject') {
      const reason = await openPrompt('排除候选作品', '排除原因（下次找书时将自动排除）', '核对后不符', '确认排除');
      if (reason === null) return;
      const res = await api('/api/find/reject', { body: { id: r.id, candidateId: btn.dataset.cid, reason } });
      setLibrary(res.library); renderAll(); toast('已加入排除列表');
    } else if (act === 'unreject') {
      const res = await api('/api/find/unreject', { body: { id: r.id, candidateId: btn.dataset.cid } });
      setLibrary(res.library); renderAll(); toast('已恢复为候选');
    } else if (act === 'del-reply') {
      e.stopPropagation();
      const idx = Number(btn.dataset.ridx);
      const ok = await openConfirm('删除回复存档', '确定删除这条 AI 回复存档吗？', '已提取的候选作品不受影响。', '删除', 'danger');
      if (!ok) return;
      const res = await api('/api/find/delete-reply', { body: { id: r.id, index: idx } });
      setLibrary(res.library); renderAll(); toast('已删除该条 AI 回复存档');
    } else if (act === 'confirm') {
      const c = r.candidates.find((x) => x.id === btn.dataset.cid);
      const ok = await openConfirm(
        '转为正式书目',
        `确认《${c.title}》就是要找的小说？`,
        '请确保已亲自打开原站核对书名、作者与证据章节。确认后将在书架生成或合并正式书目。',
        '确认转正',
        'accent'
      );
      if (!ok) return;
      const res = await api('/api/find/confirm', { body: { id: r.id, candidateId: c.id, verified: true } });
      setLibrary(res.library);
      S.selBook = res.book.id;
      renderAll();
      toast(res.merged ? `已合并到书架已有书目《${res.book.title}》` : `已转为正式书目《${res.book.title}》`);
    } else if (act === 'gobook') {
      S.selBook = btn.dataset.id; switchView('library'); renderBooks(); renderBookDetail();
    }
  });

  // 设置页：远端书库与同步
  $('#connectRemoteBtn').onclick = guard(() => connectRemote($('#remoteUrlInput').value));
  $('#bindRemoteBtn').onclick = guard(async () => {
    const url = $('#remoteUrlInput').value.trim();
    const r = await api('/api/library/bind-remote', { body: { url } });
    S.settings = r.settings;
    setLibrary(r.library);
    renderAll();
    toast('已绑定远端仓库，现在可以一键拉取或推送了');
  });
  $('#setPullBtn').onclick = guard(syncPullOrScan);
  $('#setPushBtn').onclick = guard(syncPush);
  $('#createManagedBtn').onclick = guard(createManagedLibrary);
  $('#openSampleBtn').onclick = guard(openSampleLibrary);
  $('#recentRemotes').onclick = guard(async (e) => {
    const t = e.target.closest('[data-remote]');
    if (t) { $('#remoteUrlInput').value = t.dataset.remote; await connectRemote(t.dataset.remote); }
  });

  // 高级：本地目录兼容
  $('#pickBtn').onclick = guard(async () => {
    toast('正在打开文件夹选择框…');
    const r = await api('/api/library/pick', { body: {} });
    if (r.path) $('#libPath').value = r.path;
  });
  $('#openLibBtn').onclick = guard(() => openLibrary($('#libPath').value, $('#initLib').checked));
  $('#recentLibs').onclick = guard(async (e) => { const t = e.target.closest('[data-path]'); if (t) await openLibrary(t.dataset.path, false); });
  $('#revealBtn').onclick = guard(() => api('/api/library/reveal', { body: {} }));
  $('#copyDataDirBtn').onclick = guard(async () => { await copyText(S.dataDir); toast('已复制本地数据路径'); });
  $('#clearCacheBtn').onclick = guard(async () => {
    const ok = await openConfirm('清除阅读缓存', '确定清除全部在线章节缓存和 TXT 目录索引缓存吗？', '只会释放本机缓存目录空间，不会影响书库正文、阅读进度、书源或设置。', '确认清除', 'danger');
    if (!ok) return;
    const r = await api('/api/cache/clear', { body: {} });
    await refreshCacheInfo();
    toast(r.freedBytes ? `已清除阅读缓存（释放 ${formatBytes(r.freedBytes)}）` : '缓存目录已是空的');
  });

  // 排版设置
  $('#themePicker').onclick = (e) => { const b = e.target.closest('[data-theme]'); if (b) updateSettings({ theme: b.dataset.theme }); };
  $('#familyPicker').onclick = (e) => { const b = e.target.closest('[data-family]'); if (b) updateSettings({ fontFamily: b.dataset.family }); };
  $('#setFont').oninput = (e) => updateSettings({ fontSize: Number(e.target.value) });
  $('#setLine').oninput = (e) => updateSettings({ lineHeight: Number(e.target.value) });
  $('#setWidth').oninput = (e) => updateSettings({ contentWidth: Number(e.target.value) });

  // 后台下载悬浮窗
  $('#downloadDock').onclick = guard(async (e) => {
    const c = e.target.closest('[data-job-cancel]');
    if (c) { await cancelDownloadJob(c.dataset.jobCancel); return; }
    const d = e.target.closest('[data-job-dismiss]');
    if (d) { await dismissDownloadJob(d.dataset.jobDismiss); return; }
    const rd = e.target.closest('[data-job-read]');
    if (rd) { await openBook(rd.dataset.jobRead); }
  });

  // 阅读器
  $('#rBack').onclick = () => closeReader();
  $('#rTocBtn').onclick = () => { if (S.reader && S.reader.info) setTocOpen($('#rToc').classList.contains('hidden')); };
  $('#rTocBackdrop').onclick = () => setTocOpen(false);
  $('#rSourceSelect').onchange = guard(async (e) => {
    const r = S.reader;
    const nextSid = e.target.value;
    if (!r || !r.info || r.info.format !== 'online' || !nextSid || nextSid === r.sourceId) return;
    const sel = e.target;
    const prevSid = r.sourceId;
    const prevTitle = (r.info.units[r.unit] && r.info.units[r.unit].title) || '';
    const prevUnit = r.unit;
    sel.disabled = true;
    try {
      const fresh = await api(`/api/book/info?key=${encodeURIComponent(r.key)}&sourceId=${encodeURIComponent(nextSid)}`);
      if (S.reader !== r) return;
      if (!fresh.units || !fresh.units.length) throw new Error('该书源未返回有效章节目录');
      r.info = fresh;
      r.sourceId = fresh.sourceId || nextSid;
      r.cachedSet = new Set(Array.isArray(fresh.cachedIndices) ? fresh.cachedIndices : []);
      if (r.prefetchCtrl) { try { r.prefetchCtrl.abort(); } catch {} r.prefetchCtrl = null; }
      const normTitle = (t) => String(t || '').replace(/[\s　·•\-—_:：()（）【】\[\]]+/g, '').toLowerCase();
      let targetIdx = fresh.units.findIndex((u) => u.title === prevTitle);
      if (targetIdx < 0 && prevTitle) {
        const nt = normTitle(prevTitle);
        if (nt) targetIdx = fresh.units.findIndex((u) => normTitle(u.title) === nt);
      }
      if (targetIdx < 0) targetIdx = Math.max(0, Math.min(prevUnit, fresh.units.length - 1));
      $('#rTocCount').textContent = `${fresh.toc.length} 项`;
      renderReaderSourceBar(r);
      renderToc();
      setTocOpen(false);
      await gotoUnit(targetIdx, { ratio: 0 });
      toast(`已切换至「${fresh.sourceName || '新书源'}」`);
    } catch (err) {
      if (S.reader === r) sel.value = prevSid;
      throw err;
    } finally {
      sel.disabled = false;
    }
  });
  $('#rToc').onclick = guard(async (e) => {
    if (e.target.closest('#rTocRefreshBtn')) {
      const r = S.reader;
      if (!r || !r.info || r.info.format !== 'online') return;
      const btn = $('#rTocRefreshBtn');
      btn.disabled = true;
      try {
        const srcQ = r.sourceId ? `&sourceId=${encodeURIComponent(r.sourceId)}` : '';
        const fresh = await api('/api/book/info?key=' + encodeURIComponent(r.key) + srcQ + '&refresh=1');
        if (S.reader !== r) return;
        r.info.units = fresh.units;
        r.info.toc = fresh.toc;
        r.cachedSet = new Set(Array.isArray(fresh.cachedIndices) ? fresh.cachedIndices : []);
        if (r.prefetchCtrl) { try { r.prefetchCtrl.abort(); } catch {} r.prefetchCtrl = null; }
        if (r.unit >= r.info.units.length) r.unit = Math.max(0, r.info.units.length - 1);
        $('#rTocCount').textContent = `${r.info.toc.length} 项`;
        syncReaderNavDisabled(r.unit === 0, r.unit >= r.info.units.length - 1);
        renderToc();
        startPrefetchWindow(r, r.unit);
        toast(`目录已更新（共 ${fresh.units.length} 章）`);
      } finally {
        btn.disabled = false;
      }
      return;
    }
    const li = e.target.closest('li[data-i]');
    if (!li || !S.reader || !S.reader.info) return;
    const t = S.reader.info.toc[Number(li.dataset.i)];
    if (!t || t.isVolume || t.index < 0) return;
    setTocOpen(false);
    await gotoUnit(t.index, { anchor: t.anchor });
  });
  const toggleReaderAa = (e) => {
    e.stopPropagation();
    setReaderChromeHidden(false);
    setTocOpen(false);
    $('#rPopover').classList.toggle('hidden');
  };
  $('#rAaBtn').onclick = toggleReaderAa;
  $('#rbAaBtn').onclick = toggleReaderAa;
  $('#rbTocBtn').onclick = () => { if (S.reader && S.reader.info) setTocOpen($('#rToc').classList.contains('hidden')); };
  $('#rThemeSwatches').onclick = (e) => { const b = e.target.closest('[data-theme]'); if (b) updateSettings({ theme: b.dataset.theme }); };
  $('#rFamilySwatches').onclick = (e) => { const b = e.target.closest('[data-family]'); if (b) updateSettings({ fontFamily: b.dataset.family }); };
  $('#rLineSlider').oninput = (e) => updateSettings({ lineHeight: Number(e.target.value) });
  $('#rWidthSlider').oninput = (e) => updateSettings({ contentWidth: Number(e.target.value) });
  const goPrevUnit = guard(() => {
    if (!S.reader || !S.reader.info) return;
    if (S.reader.unit <= 0) { toast('已经是第一章了'); return; }
    return gotoUnit(S.reader.unit - 1);
  });
  const goNextUnit = guard(() => {
    if (!S.reader || !S.reader.info) return;
    if (S.reader.unit >= S.reader.info.units.length - 1) { toast('已经是最后一章了'); return; }
    return gotoUnit(S.reader.unit + 1);
  });
  $('#rPrev').onclick = goPrevUnit;
  $('#rNext').onclick = goNextUnit;
  $('#rbPrev').onclick = goPrevUnit;
  $('#rbNext').onclick = goNextUnit;
  $('#rFontDown').onclick = () => updateSettings({ fontSize: Math.max(12, S.settings.fontSize - 1) });
  $('#rFontUp').onclick = () => updateSettings({ fontSize: Math.min(40, S.settings.fontSize + 1) });
  $('#rPage').addEventListener('scroll', () => { if (S.reader && !S.reader.restoring) { updatePercent(); saveProgress(); } });
  $('#rPage').addEventListener('click', (e) => {
    if (!$('#rPopover').classList.contains('hidden') && !e.target.closest('#rPopover')) {
      $('#rPopover').classList.add('hidden');
      return;
    }
    if (!S.reader) return;
    if (e.target.closest('a, button, input, select, textarea, .r-nav')) return;
    const sel = window.getSelection && window.getSelection().toString();
    if (sel) return;
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (window.innerWidth <= 900 || coarse) {
      const h = window.innerHeight || document.documentElement.clientHeight || 800;
      if (e.clientY >= h * 0.18 && e.clientY <= h * 0.82) {
        $('#reader').classList.toggle('reader-chrome-hidden');
      }
    }
  });
  let touchStart = null;
  $('#rPage').addEventListener('touchstart', (e) => {
    if (!S.reader || !e.touches || e.touches.length !== 1) { touchStart = null; return; }
    const t = e.touches[0];
    touchStart = { x: t.clientX, y: t.clientY, t: Date.now() };
  }, { passive: true });
  $('#rPage').addEventListener('touchend', (e) => {
    if (!touchStart || !S.reader || !S.reader.info) { touchStart = null; return; }
    const t = e.changedTouches && e.changedTouches[0];
    const s = touchStart;
    touchStart = null;
    if (!t || Date.now() - s.t > 600) return;
    if (!$('#rToc').classList.contains('hidden') || !$('#rPopover').classList.contains('hidden')) return;
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy) * 2.5) {
      if (dx < 0) goNextUnit();
      else goPrevUnit();
    }
  }, { passive: true });
  $('#rContent').onclick = guard(async (e) => {
    const closeBtn = e.target.closest('[data-close-reader]');
    if (closeBtn) { closeReader(); return; }
    const openRetry = e.target.closest('[data-open-retry]');
    if (openRetry) { await openBook(openRetry.dataset.openRetry); return; }
    const retry = e.target.closest('[data-online-retry]');
    if (retry) { await gotoUnit(Number(retry.dataset.onlineRetry), { refresh: true }); return; }
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.ext) await openUrl(a.dataset.ext);
    else if (a.dataset.unit !== undefined) await gotoUnit(Number(a.dataset.unit), { anchor: a.dataset.anchor });
  });

  document.addEventListener('keydown', (e) => {
    if ($('#modal').open) return;
    const authGate = $('#authGate');
    if (authGate && !authGate.classList.contains('hidden')) return;
    if (S.reader) {
      if (e.key === 'Escape') {
        if (!$('#rPopover').classList.contains('hidden')) $('#rPopover').classList.add('hidden');
        else if (!$('#rToc').classList.contains('hidden')) setTocOpen(false);
        else closeReader();
        return;
      }
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') || e.ctrlKey || e.metaKey || e.altKey) return;
      const tocOpen = !$('#rToc').classList.contains('hidden');
      const scrollTarget = tocOpen ? $('#rToc ul') : page();
      if (e.key === 'ArrowRight' && S.reader.info) {
        e.preventDefault();
        goNextUnit();
      } else if (e.key === 'ArrowLeft' && S.reader.info) {
        e.preventDefault();
        goPrevUnit();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.repeat ? 90 : Math.max(120, Math.round(scrollTarget.clientHeight * 0.18));
        scrollTarget.scrollBy({ top: e.key === 'ArrowDown' ? step : -step, behavior: e.repeat ? 'auto' : 'smooth' });
      } else if (e.key === 'PageDown' || e.key === 'PageUp' || e.key === ' ') {
        e.preventDefault();
        const up = e.key === 'PageUp' || (e.key === ' ' && e.shiftKey);
        const step = Math.round(scrollTarget.clientHeight * 0.85);
        scrollTarget.scrollBy({ top: up ? -step : step, behavior: 'smooth' });
      } else if (!tocOpen && (e.key === 'Home' || e.key === 'End')) {
        e.preventDefault();
        page().scrollTo({ top: e.key === 'Home' ? 0 : page().scrollHeight, behavior: 'smooth' });
      } else if (e.key.toLowerCase() === 't' && S.reader.info) {
        setTocOpen(!tocOpen);
      }
      return;
    }
    if (e.key === 'Escape' && S.view === 'library' && S.selBook) {
      S.selBook = null; renderBooks(); renderBookDetail();
    }
  });
  window.addEventListener('pagehide', () => { if (S.reader && S.reader.chapterReady) saveProgress(true); });
  let lastFgSync = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (S.reader) {
      acquireWakeLock();
      return;
    }
    const authGate = $('#authGate');
    if (S.lib && (!authGate || authGate.classList.contains('hidden')) && Date.now() - lastFgSync > 10000) {
      lastFgSync = Date.now();
      api('/api/library/scan').then((lib) => {
        if (!S.reader && lib) {
          setLibrary(lib);
          renderContinue();
          renderBooks();
          renderBookDetail();
        }
      }).catch(() => {});
    }
  });

  if (isNativeShell()) {
    document.body.classList.add('native-shell');
    try {
      window.chrome.webview.addEventListener('message', (e) => {
        if (e.data === 'state:max') document.body.classList.add('win-maximized');
        else if (e.data === 'state:normal') document.body.classList.remove('win-maximized');
      });
    } catch { /* ignore */ }
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-win]');
      if (btn) postShell('win:' + btn.dataset.win);
    });
    for (const bar of [$('#topbar'), $('.reader-bar')]) {
      if (!bar) continue;
      bar.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('button, a, input, select, textarea, [data-win]')) return;
        e.preventDefault();
        postShell(e.detail >= 2 ? 'win:max' : 'win:drag');
      });
    }
  }
}

async function loadInitialState() {
  const st = await api('/api/state');
  S.settings = st.settings;
  S.dataDir = st.dataDir;
  S.hasSample = !!st.hasSample;
  S.bootId = st.bootId || '';
  S.appUpdate = st.appInfo || null;
  S.authRequired = !!st.authRequired;
  S.remoteMode = !!st.remoteMode;
  applySettings();
  applyRemoteMode();
  try {
    const savedSort = localStorage.getItem('nr.bookSort');
    if (savedSort === 'recent' || savedSort === 'added' || savedSort === 'title') S.bookSort = savedSort;
  } catch {}
  setLibrary(st.library);
  applyJobs(st.jobs || [], { fromBoot: true });
  renderAll();
  refreshCacheInfo();
  if (Array.isArray(st.warnings) && st.warnings.length) {
    toast(st.warnings.join('；'), true);
  } else if (!st.library && st.settings.libraryPath) {
    toast(`上次的书库不可用：${st.libraryError}`, true);
  }
  if (!S.remoteMode && S.settings.autoCheckUpdate !== false && S.appUpdate && S.appUpdate.supported) {
    setTimeout(() => { checkAppUpdate(true); }, 1200);
  }
}

async function boot() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  bind();
  try {
    const auth = await api('/api/auth/status');
    S.authRequired = !!auth.authRequired;
    S.remoteMode = !!auth.remoteMode;
    applyRemoteMode();
    if (auth.authRequired && !auth.authenticated) {
      showAuthGate();
      return;
    }
  } catch { /* older server or offline fallback */ }
  await loadInitialState();
}

boot().catch((e) => toast('启动失败：' + e.message, true));
