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
  globe: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>',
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
};

const SITE_KIND_BADGE = { '正版原站': 'accent', '资源站': 'warn', '电子书库': 'ok', '书评社区': '' };

async function api(url, opts = {}) {
  const init = { method: opts.method || (opts.body !== undefined || opts.raw ? 'POST' : 'GET'), headers: { 'X-NovelReader': '1' }, keepalive: !!opts.keepalive };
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
  if (!res.ok) throw new Error((data && data.error) || res.statusText);
  return data;
}

let toastTimer;
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), isErr ? 5200 : 2800);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { console.error(e); toast(e.message, true); } };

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
  settings: {}, dataDir: '', hasSample: false,
  lib: null, books: [], findings: [], sites: [], progress: {}, git: null,
  view: 'library', selBook: null, selFind: null, tag: null, filter: 'all', siteKind: 'all',
  newKeys: new Set(), knownKeys: null,
  reader: null, prompt: {},
};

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

function coverHtml(b, size = '') {
  const tone = hashTone((b.id || '') + (b.title || ''));
  const fmt = b.file ? b.format.toUpperCase() : '原站';
  return `<div class="book-cover tone-${tone} ${size}" aria-hidden="true">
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
  $('#setTheme').value = s.theme;
  $('#setFamily').value = s.fontFamily;

  $$('#themePicker .theme-tile, #rThemeSwatches .dot-swatch').forEach((el) => {
    el.classList.toggle('active', el.dataset.theme === s.theme);
  });
  $$('#familyPicker button, #rFamilySwatches button').forEach((el) => {
    el.classList.toggle('active', el.dataset.family === s.fontFamily);
  });
}

let settingsTimer;
function updateSettings(patch) {
  const ratio = S.reader ? currentRatio() : null;
  Object.assign(S.settings, patch);
  applySettings();
  if (S.reader && ratio !== null) setRatio(ratio);
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(guard(async () => { S.settings = (await api('/api/settings', { body: patch })).settings; }), 300);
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
  renderSites();
  renderFindings();
  renderFindDetail();
  renderSettingsExtra();
}

function renderOnboarding() {
  $('#onboardSampleBtn').classList.toggle('hidden', !S.hasSample);
  const recents = S.settings.recentRemotes || [];
  $('#onboardRecents').innerHTML = recents.map((u) => `<span class="badge tag" data-remote="${esc(u)}">${esc(u)}</span>`).join('');
}

async function syncPullOrScan() {
  const btn = $('#rescanBtn');
  btn.classList.add('spinning');
  try {
    const before = new Set(S.books.map((b) => b.key));
    if (S.git && S.git.remoteUrl) {
      const r = await api('/api/library/sync/pull', { body: {} });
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
  S.selBook = null; S.selFind = null; S.knownKeys = null;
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
  S.selBook = null; S.selFind = null; S.knownKeys = null;
  setLibrary(r.library);
  renderAll();
  switchView('library');
  toast(`已创建书库「${r.library.name}」`);
}

async function openSampleLibrary() {
  const r = await api('/api/library/open-sample', { body: {} });
  S.settings = r.settings;
  S.selBook = null; S.selFind = null; S.knownKeys = null;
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
    .filter((b) => b.file && b.fileExists && S.progress[b.key])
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
      <div class="continue-eyebrow">继续阅读</div>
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
    .map(([t, n]) => `<span class="badge tag ${S.tag === t ? 'on' : ''}" data-tag="${esc(t)}">${esc(t)} <span style="opacity:.65">${n}</span></span>`).join('');
}

function visibleBooks() {
  const q = $('#search').value.trim();
  const f = S.filter;
  return S.books.filter((b) => {
    if (f === 'local' && !(b.file && b.fileExists)) return false;
    if (f === 'nolocal' && b.file) return false;
    if (f === 'uncataloged' && !b.uncataloged) return false;
    if (S.tag && !(b.tags || []).includes(S.tag)) return false;
    return bookMatches(b, q);
  }).sort((a, b) => {
    const pa = S.progress[a.key], pb = S.progress[b.key];
    if (pa && pb) return pb.updatedAt.localeCompare(pa.updatedAt);
    if (pa || pb) return pa ? -1 : 1;
    return a.title.localeCompare(b.title, 'zh-CN');
  });
}

function renderBooks() {
  if (!S.lib) return;
  const list = visibleBooks();
  $('#bookCountBar').innerHTML = `<span>共 ${list.length} 本${list.length !== S.books.length ? `（总计 ${S.books.length} 本）` : ''}</span><span class="muted">单击查看详情 · 双击直接阅读</span>`;
  if (!list.length) {
    $('#bookList').innerHTML = `<li class="empty-state">
      <div class="empty-icon">${IC.bookOpen}</div>
      <h3>${S.books.length ? '没有找到匹配的书目' : '书库里还没有书'}</h3>
      <p>${S.books.length ? '试试清空搜索词或切换筛选条件。' : '点右上角「新增书目」录入第一本书，或去「资源站」「找书」发掘想看的小说。'}</p>
    </li>`;
    return;
  }

  $('#bookList').innerHTML = list.map((b) => {
    const p = S.progress[b.key];
    const pct = p ? Math.min(100, Math.max(0, Math.round(p.percent || 0))) : 0;
    const flags = [
      b.file && !b.fileExists ? '<span class="badge warn">正文缺失</span>' : '',
      b.uncataloged ? '<span class="badge warn">未编目</span>' : '',
      !b.file ? '<span class="badge">仅原站</span>' : '',
      S.newKeys.has(b.key) ? '<span class="badge new">新</span>' : '',
      ...(b.tags || []).slice(0, 2).map((t) => `<span class="badge">${esc(t)}</span>`),
    ].filter(Boolean).join('');

    return `<li class="book-card ${S.selBook === b.key ? 'active' : ''}" data-key="${esc(b.key)}">
      ${coverHtml(b)}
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
  const searchable = S.sites.filter((s) => s.searchUrl);
  if (!searchable.length) {
    return emptyHint ? `<div class="muted" style="font-size:12.5px">尚未配置搜索资源站，前往 <a href="#" data-go="sites">资源站</a> 添加常用原站或资源站。</div>` : '';
  }
  return `<div class="quick-search-chips">${searchable.map((s) =>
    `<button type="button" class="quick-chip" data-site-search="${esc(s.id)}" data-q="${esc(query)}">${IC.search}<span>${esc(s.name)}</span></button>`
  ).join('')}</div>`;
}

function renderBookDetail() {
  const el = $('#bookDetail');
  const b = S.books.find((x) => x.key === S.selBook);
  if (!b) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  const p = S.progress[b.key];
  const pct = p ? Math.min(100, Math.max(0, Math.round(p.percent || 0))) : 0;

  el.innerHTML = `
    <div class="inspector-top">
      <span class="inspector-top-label">书目详情</span>
      <button class="icon-btn sm" data-act="close" title="关闭详情 (Esc)">${IC.close}</button>
    </div>

    <div class="inspector-hero">
      ${coverHtml(b, 'lg')}
      <div style="min-width:0;flex:1">
        <h1>${esc(b.title)}</h1>
        <div class="inspector-meta">${esc(b.author || '佚名')}${b.status ? ' · ' + esc(b.status) : ''}</div>
        ${b.aliases && b.aliases.length ? `<div class="inspector-meta">又名：${esc(b.aliases.join('、'))}</div>` : ''}
        ${(b.tags || []).length ? `<div class="book-badges" style="margin-top:10px">${b.tags.map((t) => `<span class="badge">${esc(t)}</span>`).join('')}</div>` : ''}
      </div>
    </div>

    ${b.uncataloged ? `<div class="callout warn">${IC.alert}<div>该正文位于 <code>books/</code> 但尚未编目。点击「加入书目」生成 catalog 记录，阅读进度会自动迁移保留。</div></div>` : ''}

    <div class="inspector-actions">
      ${b.file && b.fileExists ? `<button class="btn primary lg" data-act="read">${IC.bookOpen}<span>${p ? '继续阅读' : '开始阅读'}</span></button>` : ''}
      ${b.uncataloged ? `<button class="btn primary" data-act="catalog">${IC.plus}<span>加入书目</span></button>` : `<button class="btn" data-act="edit">${IC.edit}<span>编辑</span></button>`}
      ${!b.uncataloged ? `<button class="btn" data-act="import">${IC.upload}<span>${b.file ? '替换正文' : '导入正文'}</span></button>` : ''}
    </div>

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
        : '<div class="muted" style="font-size:13px">暂无站点入口，可点上方「编辑」补充。</div>'}
    </div>

    <div class="inspector-section">
      <h3>在网络资源站搜索本书</h3>
      ${quickSearchChipsHtml(b.title, true)}
    </div>

    ${b.notes ? `<div class="inspector-section"><h3>备注</h3><div class="pre muted" style="font-size:13px">${esc(b.notes)}</div></div>` : ''}

    <details class="tech-details">
      <summary><span>文件与索引信息</span>${IC.chev}</summary>
      <div class="kv">
        <div>书籍 ID</div><div><code>${esc(b.id || '（未编目）')}</code></div>
        <div>本地正文</div><div>${b.file ? `<code>${esc(b.file)}</code>` : '—'}</div>
        ${b.catalogPath ? `<div>书目文件</div><div><code>${esc(b.catalogPath)}</code></div>` : ''}
        ${b.foundVia ? `<div>找书记录</div><div><code>${esc(b.foundVia)}</code></div>` : ''}
      </div>
    </details>`;
}

/* ---------------- 网络资源站视图 ---------------- */
function visibleSites() {
  return S.sites.filter((s) => S.siteKind === 'all' || s.kind === S.siteKind);
}

function renderSites() {
  const el = $('#siteList');
  if (!S.lib) {
    el.innerHTML = `<li class="empty-state">
      <div class="empty-icon">${IC.globe}</div>
      <h3>请先连接书库</h3>
      <p>资源站清单保存在你的远端书库 <code>sites.json</code> 中，连接书库后即可维护并多端同步。</p>
      <button class="btn primary" data-go="library">前往连接书库</button>
    </li>`;
    return;
  }
  const list = visibleSites();
  const q = $('#siteQuery').value.trim();
  if (!list.length) {
    el.innerHTML = `<li class="empty-state">
      <div class="empty-icon">${IC.globe}</div>
      <h3>${S.sites.length ? '该分类下暂无资源站' : '还没有配置网络资源站'}</h3>
      <p>${S.sites.length ? '切换到「全部」或添加一个新的站点。' : '点击「导入常用原站」一键加入番茄、起点、晋江等常用平台，或手动添加你自己的电子书资源站。'}</p>
    </li>`;
    return;
  }
  el.innerHTML = list.map((s) => {
    const tone = hashTone(s.id + s.name);
    const badgeCls = SITE_KIND_BADGE[s.kind] || '';
    return `<li class="site-card" data-sid="${esc(s.id)}">
      <div class="site-card-top">
        <div class="site-avatar tone-${tone}">${esc(firstGlyph(s.name))}</div>
        <div style="min-width:0;flex:1">
          <div class="site-card-title">${esc(s.name)} <span class="badge ${badgeCls}">${esc(s.kind)}</span></div>
          <div class="site-card-host">${esc(hostOf(s.homeUrl || s.searchUrl))}</div>
        </div>
      </div>
      <div class="site-card-note">${esc(s.note || (s.searchUrl ? '支持输入书名一键跳转搜索' : '仅配置了站点首页入口'))}</div>
      <div class="site-card-actions">
        ${s.searchUrl ? `<button class="btn primary sm" data-sact="search">${IC.search}<span>${q ? `搜「${esc(q.slice(0, 8))}${q.length > 8 ? '…' : ''}」` : '搜索'}</span></button>` : ''}
        ${s.homeUrl ? `<button class="btn sm" data-sact="home">${IC.ext}<span>首页</span></button>` : ''}
        <span class="spacer"></span>
        <button class="icon-btn sm" data-sact="edit" title="编辑站点">${IC.edit}</button>
        <button class="icon-btn sm" data-sact="del" title="删除站点">${IC.trash}</button>
      </div>
    </li>`;
  }).join('');
}

function editSite(site) {
  site = site || { kind: '资源站' };
  openForm(site.id ? '编辑网络资源站' : '添加网络资源站', `
    <label>站点名称 *</label><input type="text" name="name" required value="${esc(site.name || '')}" placeholder="例如：番茄小说 / 某电子书资源站">
    <label>分类</label><select name="kind">${['正版原站', '资源站', '电子书库', '书评社区'].map((k) => `<option ${site.kind === k ? 'selected' : ''} value="${k}">${k}</option>`).join('')}</select>
    <label>站点首页链接</label><input type="text" name="homeUrl" value="${esc(site.homeUrl || '')}" placeholder="https://example.com/">
    <label>搜索模板链接（用 {q} 代表书名/关键词，可选）</label><input type="text" name="searchUrl" value="${esc(site.searchUrl || '')}" placeholder="https://example.com/search?q={q}">
    <label>备注</label><input type="text" name="note" value="${esc(site.note || '')}" placeholder="例如：西幻多、可找精排 EPUB">`,
  async (fd) => {
    const payload = {
      id: site.id || undefined,
      name: fd.get('name'),
      kind: fd.get('kind'),
      homeUrl: fd.get('homeUrl'),
      searchUrl: fd.get('searchUrl'),
      note: fd.get('note'),
    };
    const r = await api('/api/sites/save', { body: payload });
    setLibrary(r.library);
    renderAll();
    toast(`已保存资源站「${r.site.name}」`);
  });
}

/* ---------------- 现代弹窗（表单 / 确认 / 输入） ---------------- */
function openForm(title, html, onOk, okText = '保存', okClass = 'primary') {
  const dlg = $('#modal');
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = html;
  const okBtn = $('#modalOk');
  okBtn.textContent = okText;
  okBtn.className = 'btn ' + okClass;
  dlg.returnValue = '';
  dlg.onclose = null;
  const form = $('#modalForm');
  form.onsubmit = async (ev) => {
    if (ev.submitter && ev.submitter.value === 'cancel') return;
    ev.preventDefault();
    try {
      await onOk(new FormData(form));
      dlg.close('ok');
    } catch (e) {
      toast(e.message, true);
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
    <label>简介</label><textarea name="summary" rows="3">${esc(b.summary || '')}</textarea>
    <label>备注</label><textarea name="notes" rows="2">${esc(b.notes || '')}</textarea>`,
  async (fd) => {
    const payload = {
      id: b.id || undefined, fromKey,
      title: fd.get('title'), author: fd.get('author'), aliases: fd.get('aliases'), tags: fd.get('tags'),
      status: fd.get('status'), sources: textToSources(fd.get('sources')), file: fd.get('file'),
      summary: fd.get('summary'), notes: fd.get('notes'),
    };
    const r = await api('/api/book/save', { body: payload });
    setLibrary(r.library);
    S.selBook = r.book.id;
    renderAll();
    toast(`已保存到 ${r.book.catalogPath}`);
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

async function openUrl(url) {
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
    $('#rPopover').classList.add('hidden');
    const cur = $('#rToc li.current');
    if (cur) cur.scrollIntoView({ block: 'center' });
  }
}

async function openBook(key) {
  const info = await api('/api/book/info?key=' + encodeURIComponent(key));
  S.reader = { key, info, unit: 0, pathIndex: new Map((info.units || []).map((u, i) => [u.path, i])) };
  $('#reader').classList.remove('hidden');
  setTocOpen(false);
  $('#rPopover').classList.add('hidden');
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
  if (p) toast(`已恢复到 ${info.units[unit].title}`);
}

function renderToc() {
  const r = S.reader;
  $('#rToc ul').innerHTML = r.info.toc.map((t, i) =>
    `<li class="lv${Math.min(t.level, 3)} ${t.index === r.unit ? 'current' : ''}" data-i="${i}">${esc(t.title)}</li>`).join('');
}

async function gotoUnit(i, { ratio = 0, anchor = '' } = {}) {
  const r = S.reader;
  if (!r) return;
  i = Math.max(0, Math.min(r.info.units.length - 1, i));
  r.unit = i;
  r.restoring = true;
  const content = $('#rContent');
  const unit = r.info.units[i];
  if (r.info.format === 'txt') {
    const ch = await api(`/api/book/txt?key=${encodeURIComponent(r.key)}&i=${i}`);
    content.className = 'txt';
    content.innerHTML = `<h2 class="chap">${esc(ch.title)}</h2>` + ch.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('');
  } else {
    const html = await api(`/api/book/epub?key=${encodeURIComponent(r.key)}&p=${encodeURIComponent(unit.path)}`);
    content.className = 'epub';
    renderEpub(html, unit.path, content);
    await waitImages(content);
  }
  $('#rChap').textContent = unit.title;
  $('#rPrev').disabled = i === 0;
  $('#rNext').disabled = i === r.info.units.length - 1;
  renderToc();
  const target = anchor && content.querySelector(`[id="${CSS.escape(anchor)}"]`);
  if (target) target.scrollIntoView();
  else setRatio(ratio);
  updatePercent();
  saveProgress();
  setTimeout(() => { r.restoring = false; }, 100);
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
  body.querySelectorAll('script,style,link,meta,iframe,object,embed,form,input,button,textarea,select,base').forEach((n) => n.remove());
  const res = (p) => `/api/book/epub?key=${encodeURIComponent(S.reader.key)}&p=${encodeURIComponent(p)}`;
  for (const el of body.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      if (/^on/i.test(a.name)) el.removeAttribute(a.name);
    }
    if (el.style) for (const p of ['color', 'background', 'background-color', 'font-family', 'font-size', 'line-height']) el.style.removeProperty(p);
    const tag = el.localName;
    if (tag === 'img' && el.getAttribute('src')) el.setAttribute('src', res(resolveIn(chapterPath, el.getAttribute('src')).path));
    if (tag === 'image') {
      const h = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      if (h) { const v = res(resolveIn(chapterPath, h).path); el.setAttribute('href', v); el.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', v); }
    }
    if (tag === 'a' && el.hasAttribute('href')) {
      const h = el.getAttribute('href');
      el.setAttribute('href', '#');
      if (/^https?:/i.test(h)) el.dataset.ext = h;
      else if (/^(javascript|data):/i.test(h)) el.removeAttribute('href');
      else {
        const t = h.startsWith('#') ? { path: chapterPath, anchor: h.slice(1) } : resolveIn(chapterPath, h);
        const idx = S.reader.pathIndex.get(t.path);
        if (idx !== undefined) { el.dataset.unit = idx; el.dataset.anchor = t.anchor; }
      }
    }
  }
  container.innerHTML = '';
  for (const n of [...body.childNodes]) container.appendChild(document.importNode(n, true));
}

function updatePercent() {
  const r = S.reader;
  if (!r) return 0;
  const pct = Math.min(100, Math.max(0, ((r.unit + currentRatio()) / r.info.units.length) * 100));
  $('#rPercent').textContent = pct.toFixed(1) + '%';
  $('#rProgressFill').style.width = pct.toFixed(2) + '%';
  return pct;
}

let saveTimer;
function saveProgress(immediate) {
  const r = S.reader;
  if (!r) return;
  clearTimeout(saveTimer);
  const doSave = () => {
    const data = { key: r.key, unit: r.unit, ratio: currentRatio(), title: r.info.units[r.unit].title, percent: updatePercent() };
    S.progress[r.key] = { ...data, updatedAt: new Date().toISOString() };
    return api('/api/progress', { body: data, keepalive: true }).catch((e) => console.warn(e));
  };
  if (immediate) return doSave();
  saveTimer = setTimeout(doSave, 600);
}

async function closeReader() {
  if (!S.reader) return;
  await saveProgress(true);
  S.reader = null;
  $('#reader').classList.add('hidden');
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
    return `<li data-id="${esc(r.id)}" class="${S.selFind === r.id ? 'active' : ''}">
      <div class="f-row">
        <span class="status-dot ${tone}"></span>
        <div class="f-title">${esc(r.title)}</div>
      </div>
      <div class="f-sub">${esc(r.status)}${r.genre ? ' · ' + esc(r.genre) : ''} · ${r.clues.length} 条线索${pending ? ` · ${pending} 待核实` : ''}</div>
    </li>`;
  }).join('') : `<li class="empty-item">${S.lib ? '还没有待找记录' : '请先连接书库'}</li>`;
}

function renderFindDetail() {
  const el = $('#findDetail');
  const r = S.findings.find((x) => x.id === S.selFind);
  if (!r) {
    el.innerHTML = `<div class="empty-state">
      <div class="empty-icon">${IC.sparkles}</div>
      <h3>AI 辅助找书</h3>
      <p>记录记忆线索 → 一键生成提示词交给任意联网 AI → 粘贴回复保存为待核实候选 → 核对无误后转为正式书目。无需 API Key。</p>
      ${S.lib ? `<button class="btn primary" id="emptyNewFindBtn">${IC.plus}<span>新建待找记录</span></button>` : `<button class="btn primary" data-go="library">先连接书库</button>`}
    </div>`;
    return;
  }
  const prompt = S.prompt[r.id];
  const resolved = r.resolvedBookId && S.books.find((b) => b.id === r.resolvedBookId);
  el.innerHTML = `<div class="find-inner">
    <div class="find-hero">
      <div style="min-width:0">
        <h1>${esc(r.title)}</h1>
        <div class="meta">
          <span class="badge ${STATUS_BADGE[r.status] || ''}">${esc(r.status)}</span>
          ${r.genre ? `<span class="badge">${esc(r.genre)}</span>` : ''}
          ${r.platformHints.length ? `<span>可能在 ${esc(r.platformHints.join('、'))}</span>` : ''}
          <code>${esc(r.recordPath)}</code>
        </div>
      </div>
      <button class="btn" data-act="editfind">${IC.edit}<span>编辑线索</span></button>
    </div>

    ${resolved ? `<div class="callout info">${IC.check}<div>已转为正式书目：<a href="#" data-act="gobook" data-id="${esc(resolved.id)}"><strong>《${esc(resolved.title)}》</strong></a></div></div>` : ''}

    <div class="panel-card">
      <div class="panel-head">
        <h3><span class="step-num">1</span>记忆线索</h3>
      </div>
      <ul class="clue-list">
        ${r.clues.map((c) => `<li class="${c.certainty === '模糊' ? 'fuzzy' : ''}"><span class="badge ${c.certainty === '模糊' ? 'warn' : 'ok'}">${esc(c.certainty)}</span><span>${esc(c.text)}</span></li>`).join('') || '<li class="muted">还没有线索</li>'}
      </ul>
      ${r.evidenceRequired.length ? `<div class="sub-block"><div class="sub-label">要求候选提供具体章节证据</div><ul class="clue-list">${r.evidenceRequired.map((e) => `<li>• ${esc(e)}</li>`).join('')}</ul></div>` : ''}
      ${r.excluded.length ? `<div class="sub-block"><div class="sub-label">已排除（生成提示词时自动告知 AI 不再推荐）</div><div class="excluded-chips">${r.excluded.map((e) => `<span class="excluded-chip"><s>《${esc(e.title)}》</s>${e.author ? ' ' + esc(e.author) : ''}${e.reason ? ' · ' + esc(e.reason) : ''}</span>`).join('')}</div></div>` : ''}
      ${r.notes ? `<div class="sub-block"><div class="sub-label">补充说明</div><div class="pre muted" style="font-size:13px">${esc(r.notes)}</div></div>` : ''}
    </div>

    <div class="panel-card">
      <div class="panel-head">
        <h3><span class="step-num">2</span>交给联网 AI 检索</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn primary sm" data-act="prompt">${IC.sparkles}<span>${prompt !== undefined ? '重新生成提示词' : '生成搜索提示词'}</span></button>
          <button class="btn sm" data-act="addcand">${IC.plus}<span>手动添加候选</span></button>
        </div>
      </div>

      ${prompt !== undefined ? `<div class="prompt-area">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <span class="muted" style="font-size:12px">复制给 ChatGPT、Gemini、Kimi、豆包、Perplexity 等任意联网 AI</span>
          <button data-act="copyprompt" class="btn accent sm">${IC.copy}<span>复制提示词</span></button>
        </div>
        <textarea id="promptBox" rows="9" readonly>${esc(prompt)}</textarea>
      </div>` : '<p class="muted" style="margin:0 0 12px;font-size:13px">点击上方「生成搜索提示词」复制给任意联网 AI，再把 AI 的回复粘贴到下方解析。</p>'}

      <div class="sub-block">
        <div class="sub-label">粘贴 AI 回复（需包含提示词要求的 JSON 代码块，仅存为待核实候选）</div>
        <textarea id="replyBox" rows="5" placeholder="粘贴 AI 的完整回复…"></textarea>
        <div class="reply-actions">
          <input type="text" id="replySource" placeholder="来源（可选，如 Gemini / Kimi）">
          <button data-act="reply" class="btn primary">解析并保存为待核实</button>
        </div>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-head">
        <h3><span class="step-num">3</span>候选核实（${r.candidates.length}）</h3>
      </div>
      ${r.candidates.length ? `<div class="callout warn">${IC.alert}<div>候选尚未核实。请亲自打开原站核对书名、作者与证据章节，确认无误后再转为正式书目。</div></div>` : '<div class="muted" style="font-size:13px">暂无候选记录。</div>'}
      ${r.candidates.map(candCard).join('')}
    </div>

    ${r.aiReplies && r.aiReplies.length ? `<div class="panel-card">
      <div class="panel-head"><h3>AI 回复存档（${r.aiReplies.length}）</h3></div>
      ${r.aiReplies.map((a) => `<details class="archive-item"><summary>${esc(a.at)} · ${esc(a.source || 'AI')}</summary><div class="pre muted">${esc(a.text)}</div></details>`).join('')}
    </div>` : ''}
  </div>`;
}

function candCard(c) {
  const cls = c.status === '已排除' ? 'rejected' : c.status === '已确认' ? 'confirmed' : '';
  const badge = c.status === '已确认' ? 'ok' : 'warn';
  const verifyChips = quickSearchChipsHtml(c.title, false);
  return `<div class="cand-card ${cls}">
    <div class="cand-head">
      <span class="cand-title">《${esc(c.title)}》</span>
      <span class="cand-author">${esc(c.author || '作者未知')}</span>
      <span class="badge ${badge}">${esc(c.status)}</span>
      ${c.confidence ? `<span class="badge accent">可信度：${esc(c.confidence)}</span>` : ''}
      <span class="badge">${c.origin === 'ai' ? 'AI 提供' : '手动添加'}</span>
    </div>

    ${c.sources.length ? `<ul class="source-list" style="margin-bottom:10px">${c.sources.map((s) => `
      <li class="source-item">
        <div class="source-meta">
          <div class="source-platform">${esc(s.platform || '原站链接')}</div>
          <div class="source-url">${esc(s.url)}</div>
        </div>
        <button class="btn sm" data-act="openurl" data-url="${esc(s.url)}">${IC.ext}<span>打开原站</span></button>
      </li>`).join('')}</ul>` : '<div class="muted" style="font-size:12.5px;margin-bottom:8px">没有原站链接</div>'}

    ${c.evidence.length ? `<div class="evidence-box">
      <strong style="font-size:12.5px">章节证据</strong>
      <ul>${c.evidence.map((e) => `<li>${e.clue ? `<span class="badge">${esc(e.clue)}</span> ` : ''}${e.chapter ? `<strong>${esc(e.chapter)}</strong> ` : ''}${esc(e.detail || '')}${e.url ? ` <a href="#" data-act="openurl" data-url="${esc(e.url)}">打开章节</a>` : ''}</li>`).join('')}</ul>
    </div>` : '<div class="muted" style="font-size:12.5px">未提供章节证据</div>'}

    <div class="cand-meta-lines">
      ${c.matched.length ? `<div>吻合：${esc(c.matched.join('；'))}</div>` : ''}
      ${c.unmatched.length ? `<div>未核实/不吻合：${esc(c.unmatched.join('；'))}</div>` : ''}
      ${c.note ? `<div>说明：${esc(c.note)}</div>` : ''}
      ${c.rejectReason ? `<div>排除原因：${esc(c.rejectReason)}</div>` : ''}
    </div>

    ${verifyChips ? `<div class="sub-block" style="margin-top:10px;padding-top:10px"><div class="sub-label">去资源站交叉核实</div>${verifyChips}</div>` : ''}

    ${c.status === '待核实' ? `<div class="cand-actions">
      <button class="btn primary sm" data-act="confirm" data-cid="${esc(c.id)}">${IC.check}<span>已核对，转为正式书目</span></button>
      <button class="btn danger sm" data-act="reject" data-cid="${esc(c.id)}">排除</button>
    </div>` : ''}
  </div>`;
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
    <label>备注</label><textarea name="notes" rows="2">${esc(r.notes || '')}</textarea>`,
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
    toast(`已保存到 ${res.record.recordPath}`);
  });
}

function addCandidate(r) {
  openForm('手动添加候选（保存为待核实）', `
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
    toast('候选已保存为「待核实」');
  });
}

/* ---------------- 设置页状态 ---------------- */
function switchView(v) {
  S.view = v;
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $$('.view').forEach((el) => el.classList.toggle('hidden', el.id !== 'view-' + v));
}

function renderSettingsExtra() {
  $('#dataDir').textContent = S.dataDir;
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
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="rs-row"><strong>${esc(S.lib.name)}</strong><span class="muted" style="font-size:12px">仅本地托管</span></div>
      <div class="muted" style="font-size:12.5px">在下方输入你的 GitHub 私有仓库地址，点击「绑定到此仓库」即可开启一键拉取与推送。</div>`;
  }
}

async function openLibrary(p, init) {
  const r = await api('/api/library/open', { body: { path: p, init } });
  S.settings = r.settings;
  S.selBook = null; S.selFind = null; S.knownKeys = null;
  setLibrary(r.library);
  renderAll();
  switchView('library');
  toast(`已打开书库：${r.library.name}（${r.library.books.length} 本）`);
}

function setFilter(val) {
  S.filter = val;
  $('#filter').value = val;
  $$('#filterGroup .pill').forEach((b) => b.classList.toggle('active', b.dataset.filter === val));
  renderContinue();
  renderBooks();
}

async function searchOnSite(siteId, query) {
  const site = S.sites.find((s) => s.id === siteId);
  if (!site) return;
  const url = buildSearchUrl(site, query);
  if (!url) { toast('该站点未配置有效链接', true); return; }
  await openUrl(url);
}

/* ---------------- 事件绑定 ---------------- */
function bind() {
  $('#modalCloseBtn').onclick = () => $('#modal').close('cancel');
  $('#modalCancelBtn').onclick = () => $('#modal').close('cancel');
  $('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) switchView(b.dataset.view); };
  $('#libPill').onclick = () => switchView('settings');
  $('#rescanBtn').onclick = guard(syncPullOrScan);
  $('#syncPushBtn').onclick = guard(syncPush);
  const toggleTheme = () => updateSettings({ theme: S.settings.theme === 'dark' ? 'light' : 'dark' });
  $('#themeBtn').onclick = toggleTheme;
  $('#rTheme').onclick = toggleTheme;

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
  $('#filter').onchange = (e) => setFilter(e.target.value);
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
    const go = e.target.closest('[data-go]');
    if (go) { switchView(go.dataset.go); return; }
    const li = e.target.closest('li[data-key]');
    if (!li) return;
    S.selBook = li.dataset.key;
    S.newKeys.delete(li.dataset.key);
    renderBooks(); renderBookDetail();
  };
  $('#bookList').ondblclick = guard(async (e) => {
    const li = e.target.closest('li[data-key]');
    const b = li && S.books.find((x) => x.key === li.dataset.key);
    if (b && b.file && b.fileExists) await openBook(b.key);
  });
  $('#newBookBtn').onclick = () => S.lib ? editBook(null) : toast('请先连接书库', true);

  $('#bookDetail').onclick = guard(async (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); switchView(go.dataset.go); return; }
    const chip = e.target.closest('[data-site-search]');
    if (chip) { await searchOnSite(chip.dataset.siteSearch, chip.dataset.q); return; }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'close') { S.selBook = null; renderBooks(); renderBookDetail(); return; }
    const b = S.books.find((x) => x.key === S.selBook);
    if (!b) return;
    if (act === 'read') await openBook(b.key);
    else if (act === 'edit') editBook(b);
    else if (act === 'catalog') editBook({ title: b.title, author: b.author, file: b.file }, b.key);
    else if (act === 'import') importBody(b);
    else if (act === 'open') await openUrl(b.sources[Number(btn.dataset.i)].url);
  });

  // 网络资源站视图
  $('#newSiteBtn').onclick = () => S.lib ? editSite(null) : toast('请先连接书库', true);
  $('#presetSitesBtn').onclick = guard(async () => {
    if (!S.lib) { toast('请先连接书库', true); return; }
    const r = await api('/api/sites/presets', { body: {} });
    setLibrary(r.library);
    renderAll();
    toast(r.added > 0 ? `已导入 ${r.added} 个常用中文小说原站` : '常用原站已在列表中');
  });
  $('#siteQuery').oninput = renderSites;
  const doSearchAllSites = guard(async () => {
    const q = $('#siteQuery').value.trim();
    if (!q) { toast('请先输入想搜的书名或作者', true); $('#siteQuery').focus(); return; }
    const targets = visibleSites().filter((s) => s.searchUrl);
    if (!targets.length) { toast('当前筛选下没有配置搜索模板的站点', true); return; }
    const batch = targets.slice(0, 5);
    for (const s of batch) await openUrl(buildSearchUrl(s, q));
    toast(targets.length > 5 ? `已打开前 5 个资源站搜索「${q}」` : `已在 ${batch.length} 个资源站打开「${q}」搜索`);
  });
  $('#searchAllSitesBtn').onclick = doSearchAllSites;
  $('#siteQuery').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearchAllSites(); } };
  $('#siteKindGroup').onclick = (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    S.siteKind = b.dataset.kind;
    $$('#siteKindGroup .pill').forEach((p) => p.classList.toggle('active', p.dataset.kind === S.siteKind));
    renderSites();
  };
  $('#siteList').onclick = guard(async (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { switchView(go.dataset.go); return; }
    const btn = e.target.closest('[data-sact]');
    if (!btn) return;
    const card = btn.closest('[data-sid]');
    const site = card && S.sites.find((s) => s.id === card.dataset.sid);
    if (!site) return;
    const act = btn.dataset.sact;
    if (act === 'home') await openUrl(site.homeUrl);
    else if (act === 'search') await searchOnSite(site.id, $('#siteQuery').value.trim());
    else if (act === 'edit') editSite(site);
    else if (act === 'del') {
      const ok = await openConfirm('删除资源站', `确定删除「${site.name}」吗？`, '删除只会从 sites.json 移除该站点条目，不影响已有书目里的原站链接。', '删除', 'danger');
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
    if (act === 'editfind') editFinding(r);
    else if (act === 'addcand') addCandidate(r);
    else if (act === 'prompt') {
      S.prompt[r.id] = (await api('/api/find/prompt?id=' + encodeURIComponent(r.id))).prompt;
      renderFindDetail();
      $('#promptBox').scrollIntoView({ block: 'center', behavior: 'smooth' });
    } else if (act === 'copyprompt') {
      await copyText($('#promptBox').value);
      toast('提示词已复制，粘贴给联网 AI 吧');
    } else if (act === 'reply') {
      const text = $('#replyBox').value;
      const res = await api('/api/find/reply', { body: { id: r.id, text, source: $('#replySource').value } });
      setLibrary(res.library);
      renderAll();
      toast(`已解析：新增 ${res.added} 个候选，合并 ${res.merged} 个，跳过已排除 ${res.skipped} 个（待核实）`);
    } else if (act === 'openurl') await openUrl(btn.dataset.url);
    else if (act === 'reject') {
      const reason = await openPrompt('排除候选作品', '排除原因（会加入已排除列表，下次生成提示词时告知 AI 不再推荐）', '核对后不符', '确认排除');
      if (reason === null) return;
      const res = await api('/api/find/reject', { body: { id: r.id, candidateId: btn.dataset.cid, reason } });
      setLibrary(res.library); renderAll(); toast('已加入排除列表');
    } else if (act === 'confirm') {
      const c = r.candidates.find((x) => x.id === btn.dataset.cid);
      const ok = await openConfirm(
        '转为正式书目',
        `确认《${c.title}》就是要找的小说？`,
        '请确保已亲自打开原站核对书名、作者与证据章节。确认后将在 catalog/ 生成正式书目。',
        '确认转正',
        'accent'
      );
      if (!ok) return;
      const res = await api('/api/find/confirm', { body: { id: r.id, candidateId: c.id, verified: true } });
      setLibrary(res.library);
      S.selBook = res.book.id;
      renderAll();
      toast(`已转为正式书目：${res.book.catalogPath}`);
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

  // 排版设置
  $('#themePicker').onclick = (e) => { const b = e.target.closest('[data-theme]'); if (b) updateSettings({ theme: b.dataset.theme }); };
  $('#familyPicker').onclick = (e) => { const b = e.target.closest('[data-family]'); if (b) updateSettings({ fontFamily: b.dataset.family }); };
  $('#setFont').oninput = (e) => updateSettings({ fontSize: Number(e.target.value) });
  $('#setLine').oninput = (e) => updateSettings({ lineHeight: Number(e.target.value) });
  $('#setWidth').oninput = (e) => updateSettings({ contentWidth: Number(e.target.value) });
  $('#setTheme').onchange = (e) => updateSettings({ theme: e.target.value });
  $('#setFamily').onchange = (e) => updateSettings({ fontFamily: e.target.value });

  // 阅读器
  $('#rBack').onclick = guard(closeReader);
  $('#rTocBtn').onclick = () => setTocOpen($('#rToc').classList.contains('hidden'));
  $('#rTocBackdrop').onclick = () => setTocOpen(false);
  $('#rToc').onclick = guard(async (e) => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    const t = S.reader.info.toc[Number(li.dataset.i)];
    setTocOpen(false);
    await gotoUnit(t.index, { anchor: t.anchor });
  });
  $('#rAaBtn').onclick = (e) => {
    e.stopPropagation();
    setTocOpen(false);
    $('#rPopover').classList.toggle('hidden');
  };
  $('#rThemeSwatches').onclick = (e) => { const b = e.target.closest('[data-theme]'); if (b) updateSettings({ theme: b.dataset.theme }); };
  $('#rFamilySwatches').onclick = (e) => { const b = e.target.closest('[data-family]'); if (b) updateSettings({ fontFamily: b.dataset.family }); };
  $('#rLineSlider').oninput = (e) => updateSettings({ lineHeight: Number(e.target.value) });
  $('#rWidthSlider').oninput = (e) => updateSettings({ contentWidth: Number(e.target.value) });
  $('#rPrev').onclick = guard(() => gotoUnit(S.reader.unit - 1));
  $('#rNext').onclick = guard(() => gotoUnit(S.reader.unit + 1));
  $('#rFontDown').onclick = () => updateSettings({ fontSize: Math.max(12, S.settings.fontSize - 1) });
  $('#rFontUp').onclick = () => updateSettings({ fontSize: Math.min(40, S.settings.fontSize + 1) });
  $('#rPage').addEventListener('scroll', () => { if (S.reader && !S.reader.restoring) { updatePercent(); saveProgress(); } });
  $('#rPage').addEventListener('click', (e) => {
    if (!$('#rPopover').classList.contains('hidden') && !e.target.closest('#rPopover')) $('#rPopover').classList.add('hidden');
  });
  $('#rContent').onclick = guard(async (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.ext) await openUrl(a.dataset.ext);
    else if (a.dataset.unit !== undefined) await gotoUnit(Number(a.dataset.unit), { anchor: a.dataset.anchor });
  });

  document.addEventListener('keydown', (e) => {
    if ($('#modal').open) return;
    if (S.reader) {
      if (e.key === 'ArrowRight') gotoUnit(S.reader.unit + 1);
      else if (e.key === 'ArrowLeft') gotoUnit(S.reader.unit - 1);
      else if (e.key.toLowerCase() === 't' && !e.ctrlKey && !e.metaKey) setTocOpen($('#rToc').classList.contains('hidden'));
      else if (e.key === 'Escape') {
        if (!$('#rPopover').classList.contains('hidden')) $('#rPopover').classList.add('hidden');
        else if (!$('#rToc').classList.contains('hidden')) setTocOpen(false);
        else closeReader();
      }
      return;
    }
    if (e.key === 'Escape' && S.view === 'library' && S.selBook) {
      S.selBook = null; renderBooks(); renderBookDetail();
    }
  });
  window.addEventListener('pagehide', () => { if (S.reader) saveProgress(true); });
}

async function boot() {
  bind();
  const st = await api('/api/state');
  S.settings = st.settings;
  S.dataDir = st.dataDir;
  S.hasSample = !!st.hasSample;
  applySettings();
  setLibrary(st.library);
  renderAll();
  if (!st.library && st.settings.libraryPath) {
    toast(`上次的书库不可用：${st.libraryError}`, true);
  }
}

boot().catch((e) => toast('启动失败：' + e.message, true));
