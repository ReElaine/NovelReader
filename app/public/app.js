'use strict';
/* NovelReader 前端：原生 JS，无构建步骤。 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
  toastTimer = setTimeout(() => (t.className = ''), isErr ? 5000 : 2600);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { console.error(e); toast(e.message, true); } };

const S = {
  settings: {}, dataDir: '', lib: null, books: [], findings: [], progress: {},
  view: 'library', selBook: null, selFind: null, tag: null, newKeys: new Set(), knownKeys: null,
  reader: null, prompt: {},
};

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
  $('#themeBtn').textContent = $('#rTheme').textContent = s.theme === 'dark' ? '☀️' : '🌙';
  $('#rFontVal').textContent = s.fontSize;
  $('#setFont').value = s.fontSize; $('#setFontVal').textContent = s.fontSize + 'px';
  $('#setLine').value = s.lineHeight; $('#setLineVal').textContent = s.lineHeight;
  $('#setWidth').value = s.contentWidth; $('#setWidthVal').textContent = s.contentWidth + 'px';
  $('#setTheme').value = s.theme;
  $('#setFamily').value = s.fontFamily;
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

/* ---------------- 书库加载 ---------------- */
function setLibrary(lib) {
  S.lib = lib;
  if (!lib) {
    S.books = []; S.findings = []; S.progress = {};
    $('#libLabel').textContent = '未选择书库';
    $('#setupBanner').classList.remove('hidden');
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
  S.findings = lib.findings;
  S.progress = lib.progress || {};
  $('#libLabel').textContent = `${lib.name} · ${lib.root}`;
  $('#libLabel').title = lib.root;
  $('#setupBanner').classList.add('hidden');
  $('#libPath').value = lib.root;
  $('#scanErrors').innerHTML = (lib.errors || []).map((e) => `<div>⚠ ${esc(e)}</div>`).join('');
}

function renderAll() {
  renderTags();
  renderBooks();
  renderBookDetail();
  renderFindings();
  renderFindDetail();
  renderSettingsExtra();
}

async function rescan() {
  const before = new Set(S.books.map((b) => b.key));
  const lib = await api('/api/library/scan');
  setLibrary(lib);
  renderAll();
  const added = lib.books.filter((b) => !before.has(b.key));
  toast(added.length ? `扫描完成，新增 ${added.length} 本：${added.map((b) => b.title).join('、')}` : `扫描完成，共 ${lib.books.length} 本，没有新增`);
}

/* ---------------- 书目列表 ---------------- */
function bookMatches(b, q) {
  if (!q) return true;
  const hay = [b.title, b.author, ...(b.aliases || []), ...(b.tags || []), ...(b.sources || []).map((s) => s.platform), b.file].join('\n').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

function progressText(b) {
  const p = S.progress[b.key];
  return p ? `读到 ${p.title || '第 ' + (p.unit + 1) + ' 章'} · ${Math.round(p.percent)}%` : '';
}

function renderTags() {
  const tags = new Map();
  for (const b of S.books) for (const t of b.tags || []) tags.set(t, (tags.get(t) || 0) + 1);
  $('#tagBar').innerHTML = [...tags.entries()].sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `<span class="badge tag ${S.tag === t ? 'on' : ''}" data-tag="${esc(t)}">${esc(t)} ${n}</span>`).join('');
}

function visibleBooks() {
  const q = $('#search').value.trim();
  const f = $('#filter').value;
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
  const list = visibleBooks();
  $('#bookList').innerHTML = list.length ? list.map((b) => `
    <li data-key="${esc(b.key)}" class="${S.selBook === b.key ? 'active' : ''}">
      <div class="t">${esc(b.title)}
        ${b.file ? `<span class="badge">${b.format.toUpperCase()}</span>` : '<span class="badge warn">仅原站</span>'}
        ${b.file && !b.fileExists ? '<span class="badge warn">正文缺失</span>' : ''}
        ${b.uncataloged ? '<span class="badge warn">未编目</span>' : ''}
        ${S.newKeys.has(b.key) ? '<span class="badge new">新</span>' : ''}
      </div>
      <div class="sub">${esc(b.author || '佚名')}${b.aliases && b.aliases.length ? ' · 又名 ' + esc(b.aliases.join('、')) : ''}</div>
      ${progressText(b) ? `<div class="sub">${esc(progressText(b))}</div>` : ''}
    </li>`).join('') : `<li class="empty">${S.lib ? '没有符合条件的书' : '请先在「设置」里选择书库'}</li>`;
}

function renderBookDetail() {
  const el = $('#bookDetail');
  const b = S.books.find((x) => x.key === S.selBook);
  if (!b) {
    el.innerHTML = `<div class="empty">${S.lib ? `共 ${S.books.length} 本书。选择左侧一本书查看详情。` : ''}</div>`;
    return;
  }
  const p = S.progress[b.key];
  el.innerHTML = `
    <h1>${esc(b.title)}</h1>
    <div class="meta">${esc(b.author || '佚名')}${b.status ? ' · ' + esc(b.status) : ''}</div>
    ${b.uncataloged ? '<div class="notice">这个文件在 books/ 里，但还没有书目。点「加入书目」生成 catalog 记录，阅读进度会自动保留。</div>' : ''}
    <div class="actions">
      ${b.file && b.fileExists ? `<button class="primary" data-act="read">${p ? '继续阅读' : '开始阅读'}</button>` : ''}
      ${b.uncataloged ? '<button class="primary" data-act="catalog">加入书目</button>' : '<button data-act="edit">编辑书目</button>'}
      ${!b.uncataloged ? `<button data-act="import">${b.file ? '替换正文…' : '导入正文…'}</button>` : ''}
    </div>
    ${p ? `<div class="muted">上次读到：${esc(p.title)} · ${Math.round(p.percent)}% · ${new Date(p.updatedAt).toLocaleString()}</div>` : ''}
    <h3>原站入口</h3>
    ${b.sources && b.sources.length ? `<ul class="sources">${b.sources.map((s, i) => `
      <li><span class="badge">${esc(s.platform || '链接')}</span>
        <button data-act="open" data-i="${i}">打开原站</button>
        <span class="url">${esc(s.url)}</span>${s.note ? `<span class="muted">${esc(s.note)}</span>` : ''}</li>`).join('')}</ul>`
      : '<div class="muted">还没有记录原站链接。</div>'}
    <h3>信息</h3>
    <div class="kv">
      <div>书籍 ID</div><div><code>${esc(b.id || '（未编目）')}</code></div>
      <div>别名</div><div>${esc((b.aliases || []).join('、') || '—')}</div>
      <div>标签</div><div>${(b.tags || []).map((t) => `<span class="badge">${esc(t)}</span>`).join(' ') || '—'}</div>
      <div>本地正文</div><div>${b.file ? `<code>${esc(b.file)}</code>` : '—'}</div>
      ${b.catalogPath ? `<div>书目文件</div><div><code>${esc(b.catalogPath)}</code></div>` : ''}
      ${b.foundVia ? `<div>找书记录</div><div><code>${esc(b.foundVia)}</code></div>` : ''}
    </div>
    ${b.summary ? `<h3>简介</h3><div class="pre">${esc(b.summary)}</div>` : ''}
    ${b.notes ? `<h3>备注</h3><div class="pre muted">${esc(b.notes)}</div>` : ''}`;
}

/* ---------------- 表单弹窗 ---------------- */
function openForm(title, html, onOk, okText = '保存') {
  const dlg = $('#modal');
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = html;
  $('#modalOk').textContent = okText;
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

const sourcesToText = (arr) => (arr || []).map((s) => [s.platform, s.url, s.note].filter((x, i) => i < 2 || x).join(' | ')).join('\n');
function textToSources(t) {
  return String(t || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const parts = l.split(/\s*[|｜]\s*/);
    const urlIdx = parts.findIndex((p) => /^https?:\/\//i.test(p));
    if (urlIdx < 0) return parts.length >= 2 ? { platform: parts[0], url: parts[1], note: parts[2] || '' } : { url: parts[0] };
    return { platform: urlIdx > 0 ? parts[0] : '', url: parts[urlIdx], note: parts.slice(urlIdx + 1).join(' ') };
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
    <label>原站入口（每行一个：平台 | 链接 | 备注；只写链接也可以，平台会自动识别）</label>
    <textarea name="sources" rows="4">${esc(sourcesToText(b.sources))}</textarea>
    <label>本地正文路径（相对书库，例如 books/书名.txt；一般用「导入正文」自动填写）</label>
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
      if (!confirm(`《${book.title}》已有正文 ${book.file}。\n替换后旧文件会从书库删除（Git 历史里仍可找回），继续吗？`)) return;
      replace = true;
    }
    toast('正在导入…');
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

/* ---------------- 阅读器 ---------------- */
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

async function openBook(key) {
  const info = await api('/api/book/info?key=' + encodeURIComponent(key));
  S.reader = { key, info, unit: 0, pathIndex: new Map((info.units || []).map((u, i) => [u.path, i])) };
  $('#reader').classList.remove('hidden');
  $('#rToc').classList.add('hidden');
  $('#rBook').textContent = info.title;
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
  const pct = ((r.unit + currentRatio()) / r.info.units.length) * 100;
  $('#rPercent').textContent = pct.toFixed(1) + '%';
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
  renderBooks();
  renderBookDetail();
}

/* ---------------- 找书 ---------------- */
const STATUS_BADGE = { '寻找中': 'warn', '有候选': 'warn', '已确认': 'ok', '放弃': '' };

function renderFindings() {
  const list = [...S.findings].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  $('#findList').innerHTML = list.length ? list.map((r) => {
    const pending = r.candidates.filter((c) => c.status === '待核实').length;
    return `<li data-id="${esc(r.id)}" class="${S.selFind === r.id ? 'active' : ''}">
      <div class="t">${esc(r.title)} <span class="badge ${STATUS_BADGE[r.status] || ''}">${esc(r.status)}</span></div>
      <div class="sub">${esc(r.genre || '')}${r.platformHints.length ? ' · ' + esc(r.platformHints.join('、')) : ''} · ${r.clues.length} 条线索${pending ? ` · ${pending} 个待核实` : ''}</div>
    </li>`;
  }).join('') : `<li class="empty">${S.lib ? '还没有待找记录' : '请先选择书库'}</li>`;
}

function renderFindDetail() {
  const el = $('#findDetail');
  const r = S.findings.find((x) => x.id === S.selFind);
  if (!r) {
    el.innerHTML = `<div class="empty">记录剧情线索 → 生成提示词交给联网 AI → 粘贴 AI 回复保存为待核实候选 → 亲自核对后转为正式书目。<br><br>不需要模型账号或 API Key。</div>`;
    return;
  }
  const prompt = S.prompt[r.id];
  const resolved = r.resolvedBookId && S.books.find((b) => b.id === r.resolvedBookId);
  el.innerHTML = `
    <h1>${esc(r.title)}</h1>
    <div class="meta"><span class="badge ${STATUS_BADGE[r.status] || ''}">${esc(r.status)}</span>
      ${esc(r.genre || '')}${r.platformHints.length ? ' · 可能在 ' + esc(r.platformHints.join('、')) : ''} · <code>${esc(r.recordPath)}</code></div>
    ${resolved ? `<div class="notice" style="background:var(--accent-weak);color:var(--accent)">已转为正式书目：<a href="#" data-act="gobook" data-id="${esc(resolved.id)}">《${esc(resolved.title)}》</a></div>` : ''}
    <div class="actions">
      <button data-act="editfind">编辑线索</button>
      <button class="primary" data-act="prompt">生成搜索提示词</button>
      <button data-act="addcand">手动添加候选</button>
    </div>
    <h3>剧情线索</h3>
    <ul class="clues">${r.clues.map((c) => `<li class="${c.certainty === '模糊' ? 'fuzzy' : ''}"><span class="badge ${c.certainty === '模糊' ? 'warn' : 'ok'}">${esc(c.certainty)}</span> ${esc(c.text)}</li>`).join('') || '<li class="muted">还没有线索</li>'}</ul>
    ${r.evidenceRequired.length ? `<h3>要求候选提供章节证据</h3><ul>${r.evidenceRequired.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
    <h3>已排除</h3>
    <ul>${r.excluded.map((e) => `<li>《${esc(e.title)}》${e.author ? esc(' ' + e.author) : ''}${e.reason ? ` <span class="muted">— ${esc(e.reason)}</span>` : ''}</li>`).join('') || '<li class="muted">无</li>'}</ul>
    ${r.notes ? `<h3>备注</h3><div class="pre">${esc(r.notes)}</div>` : ''}
    ${prompt !== undefined ? `
      <h3>搜索提示词（复制给任意联网 AI：ChatGPT、Gemini、Kimi、豆包、Perplexity…）</h3>
      <textarea id="promptBox" rows="12" readonly>${esc(prompt)}</textarea>
      <div class="actions"><button data-act="copyprompt" class="primary">复制提示词</button></div>` : ''}
    <h3>粘贴 AI 的回复</h3>
    <textarea id="replyBox" rows="6" placeholder="把 AI 的完整回复粘贴到这里（需要包含提示词要求的 JSON 代码块）。解析出的候选只会保存为「待核实」。"></textarea>
    <div class="actions"><input type="text" id="replySource" placeholder="来源，如 Gemini / Kimi（可选）"><button data-act="reply" class="primary">解析并保存为待核实候选</button></div>
    <h3>候选（${r.candidates.length}）</h3>
    ${r.candidates.length ? '<div class="notice">⚠ 候选来自 AI 或手动记录，尚未核实。请打开原站核对书名、作者和证据章节，确认无误后再转为正式书目。</div>' : ''}
    ${r.candidates.map(candCard).join('') || '<div class="muted">暂无候选</div>'}
    ${r.aiReplies && r.aiReplies.length ? `<h3>AI 回复存档（${r.aiReplies.length}）</h3>${r.aiReplies.map((a) => `<details class="card"><summary>${esc(a.at)} · ${esc(a.source || 'AI')}</summary><div class="pre muted">${esc(a.text)}</div></details>`).join('')}` : ''}`;
}

function candCard(c) {
  const cls = c.status === '已排除' ? 'rejected' : c.status === '已确认' ? 'confirmed' : '';
  const badge = c.status === '已确认' ? 'ok' : 'warn';
  return `<div class="card ${cls}">
    <div class="head"><b>《${esc(c.title)}》</b><span>${esc(c.author || '作者未知')}</span>
      <span class="badge ${badge}">${esc(c.status)}</span>
      ${c.confidence ? `<span class="badge">AI 可信度：${esc(c.confidence)}</span>` : ''}
      <span class="badge">${c.origin === 'ai' ? 'AI 提供' : '手动添加'}</span></div>
    ${c.sources.length ? `<ul class="sources">${c.sources.map((s) => `<li><span class="badge">${esc(s.platform || '链接')}</span><button data-act="openurl" data-url="${esc(s.url)}">打开</button><span class="url">${esc(s.url)}</span></li>`).join('')}</ul>` : '<div class="muted">没有原站链接</div>'}
    ${c.evidence.length ? `<div><b>证据</b><ul>${c.evidence.map((e) => `<li>${e.clue ? `<span class="badge">${esc(e.clue)}</span> ` : ''}${e.chapter ? `<b>${esc(e.chapter)}</b> ` : ''}${esc(e.detail || '')}${e.url ? ` <a href="#" data-act="openurl" data-url="${esc(e.url)}">章节链接</a>` : ''}</li>`).join('')}</ul></div>` : '<div class="muted">没有章节证据</div>'}
    ${c.matched.length ? `<div class="muted">吻合：${esc(c.matched.join('；'))}</div>` : ''}
    ${c.unmatched.length ? `<div class="muted">不吻合/未核实：${esc(c.unmatched.join('；'))}</div>` : ''}
    ${c.note ? `<div class="muted">说明：${esc(c.note)}</div>` : ''}
    ${c.rejectReason ? `<div class="muted">排除原因：${esc(c.rejectReason)}</div>` : ''}
    ${c.status === '待核实' ? `<div class="actions">
      <button class="primary" data-act="confirm" data-cid="${esc(c.id)}">已核对，转为正式书目</button>
      <button class="danger" data-act="reject" data-cid="${esc(c.id)}">排除</button></div>` : ''}
  </div>`;
}

function editFinding(r) {
  r = r || { clues: [], excluded: [], evidenceRequired: [], platformHints: [] };
  openForm(r.id ? '编辑待找记录' : '新建待找记录', `
    <label>一句话概括 *</label><input type="text" name="title" required value="${esc(r.title || '')}" placeholder="例如：西幻反派主角，冰火两个手下">
    <label>类型/题材</label><input type="text" name="genre" value="${esc(r.genre || '')}" placeholder="西幻">
    <label>可能的平台（逗号分隔）</label><input type="text" name="platformHints" value="${esc(r.platformHints.join('、'))}" placeholder="番茄小说">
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
    <label>证据（每行：章节 | 说明 | 章节链接）</label><textarea name="evidence" rows="3"></textarea>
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

/* ---------------- 事件绑定 ---------------- */
function switchView(v) {
  S.view = v;
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $$('.view').forEach((el) => el.classList.toggle('hidden', el.id !== 'view-' + v));
}

function renderSettingsExtra() {
  $('#dataDir').textContent = S.dataDir;
  $('#recentLibs').innerHTML = (S.settings.recentLibraries || []).map((p) => `<span class="badge tag" data-path="${esc(p)}">${esc(p)}</span>`).join('');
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

function bind() {
  $('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) switchView(b.dataset.view); };
  $('#rescanBtn').onclick = guard(rescan);
  const toggleTheme = () => updateSettings({ theme: S.settings.theme === 'dark' ? 'light' : 'dark' });
  $('#themeBtn').onclick = toggleTheme;
  $('#rTheme').onclick = toggleTheme;
  $('#search').oninput = renderBooks;
  $('#filter').onchange = renderBooks;
  $('#tagBar').onclick = (e) => { const t = e.target.closest('[data-tag]'); if (!t) return; S.tag = S.tag === t.dataset.tag ? null : t.dataset.tag; renderTags(); renderBooks(); };
  $('#bookList').onclick = (e) => {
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
  $('#newBookBtn').onclick = () => S.lib ? editBook(null) : toast('请先选择书库', true);
  $('#bookDetail').onclick = guard(async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const b = S.books.find((x) => x.key === S.selBook);
    if (!b) return;
    const act = btn.dataset.act;
    if (act === 'read') await openBook(b.key);
    else if (act === 'edit') editBook(b);
    else if (act === 'catalog') editBook({ title: b.title, author: b.author, file: b.file }, b.key);
    else if (act === 'import') importBody(b);
    else if (act === 'open') await openUrl(b.sources[Number(btn.dataset.i)].url);
  });

  $('#newFindBtn').onclick = () => S.lib ? editFinding(null) : toast('请先选择书库', true);
  $('#findList').onclick = (e) => {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    S.selFind = li.dataset.id;
    renderFindings(); renderFindDetail();
  };
  $('#findDetail').onclick = guard(async (e) => {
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
      $('#promptBox').scrollIntoView({ block: 'center' });
    } else if (act === 'copyprompt') {
      const box = $('#promptBox');
      try { await navigator.clipboard.writeText(box.value); } catch { box.select(); document.execCommand('copy'); }
      toast('提示词已复制，粘贴给联网 AI 吧');
    } else if (act === 'reply') {
      const text = $('#replyBox').value;
      const res = await api('/api/find/reply', { body: { id: r.id, text, source: $('#replySource').value } });
      setLibrary(res.library);
      renderAll();
      toast(`解析完成：新增 ${res.added} 个候选，合并 ${res.merged} 个，跳过已排除 ${res.skipped} 个（均为待核实）`);
    } else if (act === 'openurl') await openUrl(btn.dataset.url);
    else if (act === 'reject') {
      const reason = prompt('排除原因（会写入已排除列表，下次提示词会告诉 AI 不要再推荐）：', '核对后不符');
      if (reason === null) return;
      const res = await api('/api/find/reject', { body: { id: r.id, candidateId: btn.dataset.cid, reason } });
      setLibrary(res.library); renderAll(); toast('已排除');
    } else if (act === 'confirm') {
      const c = r.candidates.find((x) => x.id === btn.dataset.cid);
      if (!confirm(`确认《${c.title}》就是要找的书？\n\n请确保你已经亲自打开原站，核对了书名、作者和证据章节。确认后会在 catalog/ 生成正式书目。`)) return;
      const res = await api('/api/find/confirm', { body: { id: r.id, candidateId: c.id, verified: true } });
      setLibrary(res.library);
      S.selBook = res.book.id;
      renderAll();
      toast(`已转为正式书目：${res.book.catalogPath}`);
    } else if (act === 'gobook') {
      S.selBook = btn.dataset.id; switchView('library'); renderBooks(); renderBookDetail();
    }
  });

  $('#pickBtn').onclick = guard(async () => {
    toast('正在打开文件夹对话框…（可能在窗口后面）');
    const r = await api('/api/library/pick', { body: {} });
    if (r.path) $('#libPath').value = r.path;
  });
  $('#openLibBtn').onclick = guard(() => openLibrary($('#libPath').value, $('#initLib').checked));
  $('#recentLibs').onclick = guard(async (e) => { const t = e.target.closest('[data-path]'); if (t) await openLibrary(t.dataset.path, false); });
  $('#revealBtn').onclick = guard(() => api('/api/library/reveal', { body: {} }));
  $('#setFont').oninput = (e) => updateSettings({ fontSize: Number(e.target.value) });
  $('#setLine').oninput = (e) => updateSettings({ lineHeight: Number(e.target.value) });
  $('#setWidth').oninput = (e) => updateSettings({ contentWidth: Number(e.target.value) });
  $('#setTheme').onchange = (e) => updateSettings({ theme: e.target.value });
  $('#setFamily').onchange = (e) => updateSettings({ fontFamily: e.target.value });

  $('#rBack').onclick = guard(closeReader);
  $('#rTocBtn').onclick = () => {
    const t = $('#rToc');
    t.classList.toggle('hidden');
    const cur = $('#rToc li.current');
    if (cur) cur.scrollIntoView({ block: 'center' });
  };
  $('#rToc').onclick = guard(async (e) => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    const t = S.reader.info.toc[Number(li.dataset.i)];
    $('#rToc').classList.add('hidden');
    await gotoUnit(t.index, { anchor: t.anchor });
  });
  $('#rPrev').onclick = guard(() => gotoUnit(S.reader.unit - 1));
  $('#rNext').onclick = guard(() => gotoUnit(S.reader.unit + 1));
  $('#rFontDown').onclick = () => updateSettings({ fontSize: Math.max(12, S.settings.fontSize - 1) });
  $('#rFontUp').onclick = () => updateSettings({ fontSize: Math.min(40, S.settings.fontSize + 1) });
  $('#rPage').addEventListener('scroll', () => { if (S.reader && !S.reader.restoring) { updatePercent(); saveProgress(); } });
  $('#rContent').onclick = guard(async (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.ext) await openUrl(a.dataset.ext);
    else if (a.dataset.unit !== undefined) await gotoUnit(Number(a.dataset.unit), { anchor: a.dataset.anchor });
  });
  document.addEventListener('keydown', (e) => {
    if (!S.reader || $('#modal').open) return;
    if (e.key === 'ArrowRight') gotoUnit(S.reader.unit + 1);
    else if (e.key === 'ArrowLeft') gotoUnit(S.reader.unit - 1);
    else if (e.key === 'Escape') {
      if (!$('#rToc').classList.contains('hidden')) $('#rToc').classList.add('hidden');
      else closeReader();
    }
  });
  window.addEventListener('pagehide', () => { if (S.reader) saveProgress(true); });
}

async function boot() {
  bind();
  const st = await api('/api/state');
  S.settings = st.settings;
  S.dataDir = st.dataDir;
  applySettings();
  setLibrary(st.library);
  renderAll();
  if (!st.library) {
    switchView('settings');
    if (st.settings.libraryPath) toast(`上次的书库不可用：${st.libraryError}`, true);
  }
}

boot().catch((e) => toast('启动失败：' + e.message, true));
