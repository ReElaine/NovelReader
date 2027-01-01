'use strict';
// NovelReader 本地服务：只监听 127.0.0.1，界面用 Edge/Chrome 应用窗口打开。
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { Store } = require('./lib/store');
const { Library, isLibrary, initLibrary, formatOf, normRel } = require('./lib/library');
const git = require('./lib/git');
const sources = require('./lib/sources');
const updater = require('./lib/updater');
const txt = require('./lib/txt');
const epub = require('./lib/epub');
const finder = require('./lib/finder');
const ai = require('./lib/ai');
const winShell = require('./lib/win-shell');
const { str, today, nowIso, toList, sanitizeFilename, readJson, writeJson } = require('./lib/util');

const APP_ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SAMPLE_DIR = path.resolve(__dirname, '..', 'sample-library');
const RESTART_EXIT_CODE = 75;

function computeCodeHash() {
  const h = crypto.createHash('sha1');
  try {
    const files = [__filename, ...fs.readdirSync(path.join(__dirname, 'lib')).sort().map((f) => path.join(__dirname, 'lib', f))];
    for (const f of files) {
      if (f.endsWith('.js') && fs.existsSync(f)) h.update(fs.readFileSync(f));
    }
  } catch { /* ignore */ }
  return h.digest('hex').slice(0, 12);
}
const CODE_HASH = computeCodeHash();
const DEFAULT_PORT = 17890;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.xhtml': 'application/xhtml+xml; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ncx': 'application/xml', '.opf': 'application/xml', '.xml': 'application/xml',
};

function httpError(status, msg, extra) {
  return Object.assign(new Error(msg), { status, ...(extra ? { extra } : {}) });
}

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
};

function sendJson(res, obj, status = 200, extraHeaders = {}) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    ...SEC_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': b.length,
    ...extraHeaders,
  });
  res.end(b);
}

const isLoopbackHost = (h) => ['127.0.0.1', 'localhost', '::1'].includes(String(h || '').trim().toLowerCase());

function parseAllowedHosts(val) {
  if (val === undefined || val === null) return null;
  if (val === '*') return '*';
  const arr = Array.isArray(val) ? val : String(val).split(',');
  const cleaned = arr.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
  if (!cleaned.length) return null;
  if (cleaned.includes('*')) return '*';
  return cleaned;
}

function splitHostPort(hostHeader) {
  const incoming = String(hostHeader || '').trim().toLowerCase();
  if (!incoming) return { full: '', name: '' };
  if (incoming.startsWith('[')) {
    const end = incoming.indexOf(']');
    if (end > 0) return { full: incoming, name: incoming.slice(0, end + 1) };
  }
  const idx = incoming.lastIndexOf(':');
  return idx > 0 ? { full: incoming, name: incoming.slice(0, idx) } : { full: incoming, name: incoming };
}

function isHostAllowed(hostHeader, allowed) {
  if (!allowed || allowed === '*') return true;
  const { full, name } = splitHostPort(hostHeader);
  if (!full) return false;
  return allowed.some((entry) => {
    if (entry === full) return true;
    const hasPort = entry.startsWith('[') ? entry.includes(']:') : entry.includes(':');
    if (!hasPort && entry === name) return true;
    if (entry === `${name}:80` || entry === `${name}:443`) return full === name || full === entry;
    return false;
  });
}

function loadOrCreateSecret(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const keyFile = path.join(dir, 'server-secret.key');
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
  } catch { /* recreate below */ }
  const secret = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(keyFile, secret + '\n', { encoding: 'utf8', mode: 0o600 });
  } catch {
    fs.writeFileSync(keyFile, secret + '\n', 'utf8');
  }
  return secret;
}

function parseCookies(req) {
  const out = Object.create(null);
  const raw = String((req && req.headers && req.headers.cookie) || '');
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

function isHttpsReq(req, trustProxy) {
  if (req && req.socket && req.socket.encrypted) return true;
  if (!trustProxy || !req || !req.headers) return false;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function clientIp(req, trustProxy) {
  if (trustProxy && req && req.headers && req.headers['x-forwarded-for']) {
    const parts = String(req.headers['x-forwarded-for']).split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return (req && req.socket && req.socket.remoteAddress) || 'unknown';
}

function safePasswordEqual(input, expected) {
  const a = crypto.createHash('sha256').update(String(input ?? '')).digest();
  const b = crypto.createHash('sha256').update(String(expected ?? '')).digest();
  return crypto.timingSafeEqual(a, b);
}

function sendBuf(res, buf, type, extra = {}) {
  res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': type || 'application/octet-stream', 'Content-Length': buf.length, ...extra });
  res.end(buf);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > limit) { reject(httpError(413, '内容过大')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function openExternal(url) {
  if (process.platform === 'win32') spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref();
  else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
}

function pickFolder() {
  if (process.platform !== 'win32') return Promise.reject(httpError(501, '仅 Windows 支持系统文件夹对话框，请手动输入路径'));
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$owner = New-Object System.Windows.Forms.Form -Property @{TopMost=$true; ShowInTaskbar=$false; WindowState="Minimized"}',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
    "$d.Description = '选择小说库文件夹（可以是空文件夹）'",
    '$d.ShowNewFolderButton = $true',
    'if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }',
  ].join('; ');
  const encoded = Buffer.from(ps, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', encoded], { encoding: 'utf8', windowsHide: true }, (err, out) => {
      if (err) reject(httpError(500, '无法打开文件夹对话框：' + err.message));
      else resolve(out.trim() || null);
    });
  });
}

function createApp(opts = {}) {
  const store = new Store(opts.dataDir);
  if (opts.libraryPath) store.saveSettings({ libraryPath: path.resolve(opts.libraryPath) });
  const appRoot = path.resolve(opts.appRoot || APP_ROOT);
  const bootId = crypto.randomBytes(6).toString('hex');
  const password = str(opts.password);
  const authRequired = !!password;
  const remoteMode = !!opts.remoteMode;
  const trustProxy = !!opts.trustProxy;
  const sessionKey = authRequired
    ? crypto.createHmac('sha256', loadOrCreateSecret(store.dir)).update(password).digest()
    : null;
  const SESSION_TTL_SEC = 30 * 24 * 3600;
  const LOGIN_WINDOW_MS = 15 * 60 * 1000;
  const LOGIN_MAX_FAILS = 10;
  const loginAttempts = new Map();
  const revokedSessions = new Map();

  let lib = null;
  let lastScan = null;
  const epubCache = new Map();
  const inFlightOnlineChapters = new Map();
  const downloadJobs = new Map();
  const importPreviewCache = new Map();
  const libraryLocks = new Map();
  const IMPORT_PREVIEW_TTL_MS = 10 * 60 * 1000;
  let allowedHosts = opts.allowedHosts !== undefined ? parseAllowedHosts(opts.allowedHosts) : null;

  function withLibraryLock(root, fn) {
    const key = path.resolve(String(root || '')).toLowerCase();
    const prev = libraryLocks.get(key) || Promise.resolve();
    let release;
    const next = new Promise((r) => { release = r; });
    const tail = prev.then(() => next);
    libraryLocks.set(key, tail);
    return prev.then(async () => {
      try {
        return await fn();
      } finally {
        release();
        if (libraryLocks.get(key) === tail) libraryLocks.delete(key);
      }
    });
  }

  function putImportPreview(rawText) {
    const now = Date.now();
    for (const [k, v] of importPreviewCache.entries()) {
      if (now - v.at > IMPORT_PREVIEW_TTL_MS) importPreviewCache.delete(k);
    }
    const token = crypto.randomBytes(8).toString('hex');
    importPreviewCache.set(token, { raw: rawText, at: now });
    while (importPreviewCache.size > 2) {
      importPreviewCache.delete(importPreviewCache.keys().next().value);
    }
    return token;
  }

  function getImportPreview(token) {
    const t = str(token);
    if (!t) return null;
    const hit = importPreviewCache.get(t);
    if (!hit) return null;
    if (Date.now() - hit.at > IMPORT_PREVIEW_TTL_MS) {
      importPreviewCache.delete(t);
      return null;
    }
    return hit.raw;
  }

  function pruneRevokedSessions(now = Date.now()) {
    if (revokedSessions.size < 200) return;
    for (const [sid, exp] of revokedSessions.entries()) {
      if (exp <= now) revokedSessions.delete(sid);
    }
    while (revokedSessions.size > 2000) {
      revokedSessions.delete(revokedSessions.keys().next().value);
    }
  }

  function signSession() {
    const exp = Date.now() + SESSION_TTL_SEC * 1000;
    const sid = crypto.randomBytes(12).toString('hex');
    const payload = `${exp}.${sid}`;
    const sig = crypto.createHmac('sha256', sessionKey).update(payload).digest('hex');
    return `${payload}.${sig}`;
  }

  function parseVerifiedSession(token) {
    if (!authRequired || !token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [expStr, sid, sig] = parts;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || exp <= Date.now() || !/^[a-f0-9]{24}$/.test(sid)) return null;
    if (revokedSessions.has(sid)) return null;
    const expected = crypto.createHmac('sha256', sessionKey).update(`${expStr}.${sid}`).digest('hex');
    if (sig.length !== expected.length) return null;
    try {
      return crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expected, 'utf8')) ? { exp, sid } : null;
    } catch {
      return null;
    }
  }

  function verifySession(token) {
    return !!parseVerifiedSession(token);
  }

  function isAuthenticated(req) {
    if (!authRequired) return true;
    return verifySession(parseCookies(req).nr_session);
  }

  function sessionCookieHeader(req, token, maxAge) {
    const attrs = [
      `nr_session=${encodeURIComponent(token || '')}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      `Max-Age=${maxAge}`,
    ];
    if (isHttpsReq(req, trustProxy)) attrs.push('Secure');
    return attrs.join('; ');
  }

  function assertDesktopAllowed() {
    if (remoteMode) throw httpError(403, '服务端模式下已禁用本机桌面操作');
  }

  function getLib() {
    if (lib) return lib;
    const p = store.settings.libraryPath;
    if (p && isLibrary(p)) return (lib = new Library(p));
    throw httpError(409, '尚未连接书库，请先输入远端 Git 仓库地址或新建书库');
  }

  async function scanPayload() {
    const l = getLib();
    lastScan = l.scan();
    const prog = store.getProgress(lastScan.libraryId);
    // 未编目时按文件记录的进度，编目后（例如 git pull 带来了书目）自动迁移到书籍 ID
    for (const b of lastScan.books) {
      if (b.id && b.file && !prog[b.id] && prog['file:' + b.file]) store.moveProgress(lastScan.libraryId, 'file:' + b.file, b.id);
      const prefSid = prog[b.key] && prog[b.key].sourceId ? prog[b.key].sourceId : '';
      const allOnline = resolveBookOnlineSources(b, lastScan.sites);
      const online = resolveBookOnlineSource(b, lastScan.sites, prefSid);
      const directDownloads = collectBookDirectDownloads(b);
      b.canReadOnline = !!online;
      if (online) {
        b.onlineSourceId = online.site.id;
        b.onlineSourceName = online.site.name;
        b.onlineBookUrl = online.url;
        b.onlineSources = allOnline.map((x) => ({ id: x.site.id, name: x.site.name, url: x.url }));
      }
      if (directDownloads.length) b.directDownloads = directDownloads;
    }
    const gitStatus = await git.getStatus(l.root);
    const sites = lastScan.sites.map((s) => {
      const gates = s.driver === 'legado' ? sources.detectSourceGates(s) : [];
      return gates.length ? { ...s, gates } : s;
    });
    return { ...lastScan, sites, progress: store.getProgress(lastScan.libraryId), git: gitStatus };
  }

  function findBook(key) {
    if (!key) throw httpError(400, '缺少 key');
    if (key.startsWith('file:')) {
      const rel = normRel(key.slice(5));
      getLib().resolveInSubdir(rel, 'books', ['.txt', '.epub']);
      return { key, file: rel, format: formatOf(rel), title: path.posix.basename(rel) };
    }
    let b = lastScan && lastScan.books.find((x) => x.key === key);
    if (!b) { lastScan = getLib().scan(); b = lastScan.books.find((x) => x.key === key); }
    if (!b) throw httpError(404, '书目不存在：' + key);
    return b;
  }

  function bookAbs(b) {
    if (!b.file) throw httpError(404, '这本书还没有本地正文');
    const abs = getLib().resolveInSubdir(b.file, 'books', ['.txt', '.epub']);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw httpError(404, '正文文件不存在：' + b.file);
    return abs;
  }

  function openEpub(abs) {
    const st = fs.statSync(abs);
    const sig = `${st.size}-${st.mtimeMs}`;
    const c = epubCache.get(abs);
    if (c && c.sig === sig) return c.book;
    const book = epub.parseEpub(fs.readFileSync(abs));
    epubCache.set(abs, { sig, book });
    if (epubCache.size > 3) epubCache.delete(epubCache.keys().next().value);
    return book;
  }

  const sourceStateKey = (site) => str((site && site.rule && site.rule.bookSourceUrl) || (site && site.homeUrl) || (site && site.id));
  const isLegadoUrlArg = (u) => {
    const s = str(u);
    return /^https?:\/\//i.test(s) || (s.startsWith('/') && s.includes(',{'));
  };

  const scriptOpts = (site) => {
    const base = { allowScripts: !!store.settings.enableSourceScripts, blockPrivate: remoteMode };
    if (!site) {
      return {
        ...base,
        getSourceState: (s) => store.getSourceState(sourceStateKey(s)),
        onSourceStateChange: (s, patch) => store.saveSourceState(sourceStateKey(s), { mergeLoginInfo: true, ...patch }),
      };
    }
    const sk = sourceStateKey(site);
    return {
      ...base,
      sourceState: sk ? store.getSourceState(sk) : null,
      onSourceStateChange: sk ? (patch) => store.saveSourceState(sk, { mergeLoginInfo: true, ...patch }) : null,
    };
  };

  function buildOnlineTocView(chapters) {
    const readable = [];
    const toc = [];
    for (const c of chapters || []) {
      if (!c) continue;
      if (c.isVip || c.isPay) continue;
      if (c.isVolume || !c.url) {
        toc.push({ title: c.title, index: -1, level: 0, isVolume: true });
        continue;
      }
      const unitIdx = readable.length;
      readable.push(c);
      toc.push({
        title: c.title,
        index: unitIdx,
        level: 0,
        ...(c.isVip ? { isVip: true } : {}),
        ...(c.isPay ? { isPay: true } : {}),
        ...(c.updateTime ? { updateTime: c.updateTime } : {}),
      });
    }
    return { readable, toc };
  }

  async function ensureBookLocalCover(l, book, refererUrl, { force = false } = {}) {
    if (!book || !book.id || !book.coverUrl) return book;
    if (!force && book.cover) {
      try {
        if (fs.existsSync(l.resolveRel(book.cover))) return book;
      } catch { /* fall through to re-download */ }
    }
    try {
      const img = await sources.fetchCoverImage(book.coverUrl, refererUrl || '', { timeoutMs: 2500 });
      return l.saveCover(book.id, img.buf, img.mime);
    } catch {
      return book;
    }
  }

  async function enrichBookMetaFromLegado(site, url, current = {}) {
    if (!site || site.driver !== 'legado' || !site.rule || !site.rule.ruleBookInfo) return null;
    if (site.hasScript && !store.settings.enableSourceScripts) return null;
    if (sources.detectSourceGates(site).length) return null;
    if (!isLegadoUrlArg(url)) return null;
    const wantsDl = !!(site.rule.ruleBookInfo.downloadUrls && !collectBookDirectDownloads({ sources: [{ downloads: current.downloads }] }).length);
    const needsEnrich = wantsDl || !str(current.summary) || !str(current.coverUrl) || !str(current.status)
      || !str(current.wordCount) || !str(current.lastChapter) || !toList(current.tags).length;
    if (!needsEnrich) return null;
    try {
      return await sources.fetchLegadoBookInfo(site, url, scriptOpts(site));
    } catch {
      return null;
    }
  }

  function applyMetaPatch(l, curBook, meta) {
    if (!curBook || !curBook.id || !meta) return curBook;
    const mergedTags = [...new Set([...toList(curBook.tags), ...toList(meta.tags)])];
    const patch = {};
    if (!curBook.author && str(meta.author)) patch.author = str(meta.author);
    if (!curBook.coverUrl && str(meta.coverUrl)) patch.coverUrl = str(meta.coverUrl);
    if (!curBook.summary && str(meta.summary)) patch.summary = str(meta.summary);
    if (!curBook.status && str(meta.status)) patch.status = str(meta.status);
    if (!curBook.wordCount && str(meta.wordCount)) patch.wordCount = str(meta.wordCount);
    if (!curBook.lastChapter && str(meta.lastChapter)) patch.lastChapter = str(meta.lastChapter);
    if (mergedTags.length > toList(curBook.tags).length) patch.tags = mergedTags;
    if (!Object.keys(patch).length) return curBook;
    return l.saveBook({ id: curBook.id, ...patch });
  }

  const isLegadoReadable = (site) => !!(
    site && site.driver === 'legado' && site.rule
    && !sources.detectSourceGates(site).length
    && site.rule.ruleToc && site.rule.ruleToc.chapterList && site.rule.ruleToc.chapterName
    && site.rule.ruleContent && site.rule.ruleContent.content
  );

  function siteOriginHost(url) {
    try {
      const u = new URL(String(url || '').trim());
      return { origin: u.origin.toLowerCase(), host: u.hostname.toLowerCase() };
    } catch {
      return null;
    }
  }

  function resolveBookOnlineSources(book, sites) {
    const readableSites = (sites || []).filter(isLegadoReadable);
    if (!readableSites.length || !book || !Array.isArray(book.sources) || !book.sources.length) return [];

    const matchSiteUrl = (site, srcUrl) => {
      const target = siteOriginHost(srcUrl);
      if (!target) return false;
      for (const candidateUrl of [site.rule && site.rule.bookSourceUrl, site.homeUrl]) {
        const ref = siteOriginHost(candidateUrl);
        if (ref && (ref.origin === target.origin || ref.host === target.host)) return true;
      }
      return false;
    };

    const candidates = [];
    const seen = new Set();
    for (const s of book.sources) {
      if (!s || !/^https?:\/\//i.test(s.url || '')) continue;
      if (s.sourceId) {
        const exact = readableSites.find((st) => st.id === s.sourceId);
        if (exact) {
          const dedupKey = `${exact.id}|${s.url}`;
          if (!seen.has(dedupKey)) {
            seen.add(dedupKey);
            candidates.push({
              site: exact,
              url: s.url,
              source: s,
              exactId: true,
              runnable: !exact.hasScript || !!store.settings.enableSourceScripts,
            });
          }
          continue;
        }
      }
      for (const st of readableSites) {
        if (matchSiteUrl(st, s.url)) {
          const dedupKey = `${st.id}|${s.url}`;
          if (!seen.has(dedupKey)) {
            seen.add(dedupKey);
            candidates.push({
              site: st,
              url: s.url,
              source: s,
              exactId: false,
              runnable: !st.hasScript || !!store.settings.enableSourceScripts,
            });
          }
        }
      }
    }
    candidates.sort((a, b) => ((b.exactId ? 1 : 0) - (a.exactId ? 1 : 0)) || ((b.runnable ? 1 : 0) - (a.runnable ? 1 : 0)));
    return candidates.map(({ site, url, source }) => ({ site, url, source }));
  }

  function resolveBookOnlineSource(book, sites, preferredSourceId) {
    const all = resolveBookOnlineSources(book, sites);
    if (!all.length) return null;
    if (preferredSourceId) {
      const hit = all.find((x) => x.site.id === preferredSourceId);
      if (hit) return hit;
    }
    return all[0];
  }

  function collectBookDirectDownloads(book) {
    const out = [];
    const seen = new Set();
    for (const s of (book && book.sources) || []) {
      for (const d of (s && s.downloads) || []) {
        if (!d || !/^https?:\/\//i.test(d.url || '') || seen.has(d.url)) continue;
        seen.add(d.url);
        const fmt = String(d.format || 'txt').toLowerCase() === 'epub' ? 'epub' : 'txt';
        out.push({
          format: fmt,
          url: d.url,
          label: d.label || fmt.toUpperCase(),
          sourceId: s.sourceId || '',
          platform: s.platform || '',
        });
      }
    }
    return out;
  }

  // 在线目录与章节缓存严格写入 store.cacheDir，绝不污染书库目录
  function rmDirSafe(dir) {
    if (!fs.existsSync(dir)) return;
    for (const it of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, it.name);
      if (it.isDirectory()) rmDirSafe(p);
      else fs.unlinkSync(p);
    }
    fs.rmdirSync(dir);
  }

  function dirStats(dir) {
    let bytes = 0;
    let files = 0;
    if (!fs.existsSync(dir)) return { bytes, files };
    const walk = (d) => {
      for (const it of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, it.name);
        if (it.isDirectory()) walk(p);
        else {
          files++;
          try { bytes += fs.statSync(p).size; } catch { /* ignore */ }
        }
      }
    };
    try { walk(dir); } catch { /* ignore */ }
    return { bytes, files };
  }

  function onlineBookCacheDir(bookKey) {
    const raw = String(bookKey || 'book');
    if (raw.startsWith('file:')) {
      const libHash = crypto.createHash('sha1').update(String((lib && lib.id) || '')).digest('hex').slice(0, 8);
      return path.join(store.cacheDir, 'online', `${libHash}-${sanitizeFilename(raw)}`);
    }
    return path.join(store.cacheDir, 'online', sanitizeFilename(raw));
  }

  function onlineTocPath(bookKey) {
    return path.join(onlineBookCacheDir(bookKey), 'toc.json');
  }

  function onlineChapterFileName(chUrl) {
    const hash = crypto.createHash('sha1').update(String(chUrl || '')).digest('hex').slice(0, 16);
    return `ch-${hash}.json`;
  }

  function onlineChapterPath(bookKey, chUrl) {
    return path.join(onlineBookCacheDir(bookKey), onlineChapterFileName(chUrl));
  }

  const ONLINE_CACHE_VERSION = 3;

  function needsPaginatedCache(online) {
    return !!(online && online.site && online.site.rule && online.site.rule.ruleContent && online.site.rule.ruleContent.nextContentUrl);
  }

  function isCacheEntryFresh(cached, requireV2) {
    return !!(cached && Array.isArray(cached.paragraphs) && cached.paragraphs.length && (!requireV2 || Number(cached.v) >= ONLINE_CACHE_VERSION));
  }

  function listOnlineCachedIndices(bookKey, chapters, online) {
    const dir = onlineBookCacheDir(bookKey);
    let names;
    try { names = new Set(fs.readdirSync(dir)); } catch { return []; }
    const requireV2 = needsPaginatedCache(online);
    const out = [];
    for (let i = 0; i < (chapters || []).length; i++) {
      const fn = onlineChapterFileName(chapters[i].url);
      if (!names.has(fn)) continue;
      if (requireV2) {
        const cached = readJson(path.join(dir, fn), null);
        if (!isCacheEntryFresh(cached, true)) continue;
      }
      out.push(i);
    }
    return out;
  }

  async function fetchOnlineChapterShared(book, online, ch, refresh, nextChapterUrl = '') {
    const bookKey = book.id || book.key;
    const cachePath = onlineChapterPath(bookKey, ch.url);
    const requireV2 = needsPaginatedCache(online);
    if (!refresh) {
      const cached = readJson(cachePath, null);
      if (isCacheEntryFresh(cached, requireV2)) {
        return { paragraphs: cached.paragraphs, cached: true };
      }
    }
    const flightKey = `${bookKey}::${ch.url}`;
    if (!refresh && inFlightOnlineChapters.has(flightKey)) {
      const paragraphs = await inFlightOnlineChapters.get(flightKey);
      return { paragraphs, cached: false };
    }
    const task = (async () => {
      const text = await sources.fetchLegadoChapter(online.site, ch.url, {
        ...scriptOpts(online.site),
        book: { title: book.title, name: book.title, author: book.author || '', bookUrl: online.url },
        chapter: ch,
        nextChapterUrl,
      });
      const paragraphs = String(text || '').split(/\n\n+/).map((s) => s.trim()).filter(Boolean);
      if (paragraphs.length) {
        writeJson(cachePath, { v: ONLINE_CACHE_VERSION, title: ch.title, url: ch.url, paragraphs, fetchedAt: nowIso() });
      }
      return paragraphs;
    })().finally(() => {
      if (inFlightOnlineChapters.get(flightKey) === task) inFlightOnlineChapters.delete(flightKey);
    });
    if (!refresh) inFlightOnlineChapters.set(flightKey, task);
    const paragraphs = await task;
    return { paragraphs, cached: false };
  }

  function publicJob(j) {
    if (!j) return null;
    const { _cancelled, ...rest } = j;
    return rest;
  }

  function listPublicJobs() {
    return [...downloadJobs.values()].reverse().map(publicJob);
  }

  function pruneJobs() {
    if (downloadJobs.size <= 20) return;
    for (const [jid, j] of downloadJobs.entries()) {
      if (downloadJobs.size <= 20) break;
      if (j.status !== 'running') downloadJobs.delete(jid);
    }
  }

  function resolvePullPlan(l, id, body) {
    const book = id ? l.getBook(id) : null;
    if (!book) throw httpError(404, '书目不存在：' + id);
    const sites = l.listSites();
    const preferredSourceId = str(body && body.sourceId);
    const explicitDlUrl = str(body && body.downloadUrl);
    const online = resolveBookOnlineSource(book, sites, preferredSourceId);
    const directs = collectBookDirectDownloads(book);
    if (explicitDlUrl || (!online && directs.length)) {
      const dlUrl = explicitDlUrl || directs[0].url;
      if (!/^https?:\/\//i.test(dlUrl)) throw httpError(400, '无效的下载链接');
      const dlFmt = str(body && body.downloadFormat) || (!explicitDlUrl && directs[0].format) || (/\.epub(\?|$)/i.test(dlUrl) ? 'epub' : 'txt');
      const sid = preferredSourceId || (!explicitDlUrl && directs[0].sourceId) || '';
      const site = sid ? sites.find((s) => s.id === sid) : null;
      const headers = (site && site.rule && site.rule.headers && typeof site.rule.headers === 'object') ? site.rule.headers : {};
      return { mode: 'direct', book, dlUrl, dlFmt, headers };
    }
    if (!online) throw httpError(400, '这本书未绑定可拉取章节的书源');
    return { mode: 'txt', book, online, maxChapters: Number(body && body.maxChapters) > 0 ? Number(body.maxChapters) : 0 };
  }

  async function executeBookPull(l, plan, { onProgress, isCancelled } = {}) {
    const ensureActive = () => {
      if (typeof isCancelled === 'function' && isCancelled()) {
        throw Object.assign(new Error('已取消下载'), { code: 'CANCELLED' });
      }
      if (!l.getBook(plan.book.id)) {
        throw Object.assign(new Error('书籍已从书架移除'), { code: 'CANCELLED' });
      }
    };
    ensureActive();
    let curBook = plan.book;

    if (plan.mode === 'direct') {
      if (onProgress) onProgress({ phase: 'downloading', total: 0, done: 0 });
      const file = await sources.downloadEbook(plan.dlUrl, plan.dlFmt, plan.headers, { blockPrivate: remoteMode });
      ensureActive();
      if (onProgress) onProgress({ phase: 'saving' });
      curBook = await withLibraryLock(l.root, () => {
        ensureActive();
        return l.importFile(curBook.id, `${curBook.title}${file.ext}`, file.buf, !!curBook.file);
      });
      try { rmDirSafe(onlineBookCacheDir(curBook.id)); } catch {}
      return { book: curBook, chapterStats: null };
    }

    const pulled = await sources.pullLegadoBookToTxt(plan.online.site, {
      title: curBook.title,
      author: curBook.author,
      bookUrl: plan.online.url,
      maxChapters: plan.maxChapters,
    }, {
      ...scriptOpts(plan.online.site),
      isCancelled,
      onProgress,
      onTocFetched: (res) => {
        if (res && Array.isArray(res.chapters) && res.chapters.length) {
          writeJson(onlineTocPath(curBook.id), {
            sourceId: plan.online.site.id,
            bookUrl: plan.online.url,
            updatedAt: nowIso(),
            meta: res.meta || {},
            chapters: res.chapters,
          });
        }
      },
      getCachedChapter: (ch) => {
        const cached = readJson(onlineChapterPath(curBook.id, ch.url), null);
        return isCacheEntryFresh(cached, needsPaginatedCache(plan.online)) ? cached.paragraphs.join('\n\n') : null;
      },
      onChapterFetched: (ch, text) => {
        const paragraphs = String(text || '').split(/\n\n+/).map((s) => s.trim()).filter(Boolean);
        if (paragraphs.length) {
          writeJson(onlineChapterPath(curBook.id, ch.url), {
            v: ONLINE_CACHE_VERSION,
            title: ch.title,
            url: ch.url,
            paragraphs,
            fetchedAt: nowIso(),
          });
        }
      },
    });
    ensureActive();
    if (onProgress) {
      onProgress({
        phase: 'saving',
        total: pulled.fetchedChapters + pulled.failedChapters,
        totalChapters: pulled.totalChapters,
        done: pulled.fetchedChapters + pulled.failedChapters,
        fetched: pulled.fetchedChapters,
        cached: pulled.cachedChapters || 0,
        failed: pulled.failedChapters,
        truncated: pulled.truncated,
        incompleteToc: !!pulled.incompleteToc,
        failedTocPages: pulled.failedTocPages || 0,
      });
    }
    curBook = await withLibraryLock(l.root, async () => {
      ensureActive();
      const latest = l.getBook(curBook.id) || curBook;
      let updated = applyMetaPatch(l, latest, pulled.meta);
      updated = await ensureBookLocalCover(l, updated, plan.online.url);
      return l.importFile(updated.id, `${updated.title}.txt`, pulled.buf, !!updated.file);
    });
    if (!pulled.truncated && !pulled.incompleteToc && pulled.failedChapters === 0) {
      try { rmDirSafe(onlineBookCacheDir(curBook.id)); } catch {}
    }
    return {
      book: curBook,
      chapterStats: {
        total: pulled.totalChapters,
        fetched: pulled.fetchedChapters,
        cached: pulled.cachedChapters || 0,
        failed: pulled.failedChapters,
        truncated: pulled.truncated,
        incompleteToc: !!pulled.incompleteToc,
        failedTocPages: pulled.failedTocPages || 0,
      },
    };
  }

  async function loadOnlineToc(book, online, refresh) {
    const bookKey = book.id || book.key;
    const tocFile = onlineTocPath(bookKey);
    if (!refresh) {
      const cached = readJson(tocFile, null);
      if (cached && cached.sourceId === online.site.id && cached.bookUrl === online.url && Array.isArray(cached.chapters) && cached.chapters.length) {
        return cached;
      }
    }
    const res = await sources.fetchLegadoToc(online.site, online.url, {
      ...scriptOpts(online.site),
      book: { title: book.title, name: book.title, author: book.author || '', bookUrl: online.url },
    });
    if (!res.chapters || !res.chapters.length) throw httpError(404, '未能从书源解析出章节目录，请检查书源规则');
    const payload = {
      sourceId: online.site.id,
      bookUrl: online.url,
      updatedAt: new Date().toISOString(),
      meta: res.meta || {},
      chapters: res.chapters,
    };
    writeJson(tocFile, payload);
    return payload;
  }

  function attachExistingBooks(scan, list) {
    const normKey = (t, a) => `${str(t)}|${str(a)}`.replace(/\s+/g, '').toLowerCase();
    const byKey = new Map();
    const byTitle = new Map();
    for (const b of scan.books) {
      if (!b.id) continue;
      byKey.set(normKey(b.title, b.author), b);
      const tk = str(b.title).replace(/\s+/g, '').toLowerCase();
      if (!byTitle.has(tk)) byTitle.set(tk, b);
    }
    return (list || []).map((it) => {
      const hit = byKey.get(normKey(it.title, it.author)) || byTitle.get(str(it.title).replace(/\s+/g, '').toLowerCase());
      return {
        ...it,
        existingBookId: hit ? hit.id : null,
        existingHasFile: !!(hit && hit.file && hit.fileExists),
        existingCanReadOnline: !!(hit && resolveBookOnlineSource(hit, scan.sites)),
      };
    });
  }

  function resolveEffectiveAiConfig(body) {
    const b = body && typeof body === 'object' ? body : {};
    const eff = {
      ...store.settings,
      ...(b.aiProvider !== undefined ? { aiProvider: b.aiProvider } : {}),
      ...(b.aiBaseUrl !== undefined ? { aiBaseUrl: b.aiBaseUrl } : {}),
      ...(b.aiModel !== undefined ? { aiModel: b.aiModel } : {}),
      ...(b.aiWebSearch !== undefined ? { aiWebSearch: b.aiWebSearch } : {}),
      ...(b.aiTemperature !== undefined ? { aiTemperature: b.aiTemperature } : {}),
    };
    const storedCfg = ai.normalizeAiConfig(store.settings);
    const effCfg = ai.normalizeAiConfig(eff);
    const sameOrigin = (a, c) => {
      try { return new URL(a).origin === new URL(c).origin; } catch { return false; }
    };
    const allowStoredKey = sameOrigin(effCfg.baseUrl, storedCfg.baseUrl);
    if (b.aiClearApiKey === true) eff.aiApiKey = '';
    else if (str(b.aiApiKey)) eff.aiApiKey = str(b.aiApiKey);
    else if (!allowStoredKey) {
      eff.aiApiKey = '';
      if (store.settings.aiApiKey) {
        let isLocal = false;
        try {
          const h = new URL(effCfg.baseUrl).hostname.toLowerCase();
          isLocal = h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
        } catch { /* let validateAiConfig report bad URL */ }
        if (!isLocal) throw httpError(400, '切换 AI 接口地址或服务商时，为保护密钥安全，请重新填写 API Key');
      }
    }
    return eff;
  }

  const routes = {
    'GET /api/ping': () => (remoteMode
      ? { app: 'novelreader', ok: true, remoteMode: true }
      : { app: 'novelreader', bootId, codeHash: CODE_HASH, version: updater.readVersion(appRoot) }),

    'GET /api/auth/status': ({ req }) => ({
      authRequired,
      authenticated: isAuthenticated(req),
      remoteMode,
    }),

    'POST /api/auth/login': ({ req, res, body }) => {
      if (!authRequired) return { ok: true, authRequired: false };
      const ip = clientIp(req, trustProxy);
      const now = Date.now();
      const recent = (loginAttempts.get(ip) || []).filter((t) => now - t < LOGIN_WINDOW_MS);
      if (recent.length >= LOGIN_MAX_FAILS) {
        loginAttempts.set(ip, recent);
        throw httpError(429, '登录失败次数过多，请 15 分钟后再试');
      }
      if (!safePasswordEqual(body && body.password, password)) {
        recent.push(now);
        loginAttempts.delete(ip);
        loginAttempts.set(ip, recent);
        if (loginAttempts.size > 500) {
          for (const [k, arr] of loginAttempts.entries()) {
            const kept = arr.filter((t) => now - t < LOGIN_WINDOW_MS);
            if (kept.length) loginAttempts.set(k, kept);
            else loginAttempts.delete(k);
          }
          while (loginAttempts.size > 500) {
            loginAttempts.delete(loginAttempts.keys().next().value);
          }
        }
        throw httpError(401, '访问密码错误');
      }
      loginAttempts.delete(ip);
      const token = signSession();
      sendJson(res, { ok: true }, 200, { 'Set-Cookie': sessionCookieHeader(req, token, SESSION_TTL_SEC) });
      return undefined;
    },

    'POST /api/auth/logout': ({ req, res }) => {
      const parsed = parseVerifiedSession(parseCookies(req).nr_session);
      if (parsed) {
        revokedSessions.set(parsed.sid, parsed.exp);
        pruneRevokedSessions();
      }
      sendJson(res, { ok: true }, 200, { 'Set-Cookie': sessionCookieHeader(req, '', 0) });
      return undefined;
    },

    'POST /api/app/shutdown': () => {
      assertDesktopAllowed();
      if (typeof opts.onShutdown === 'function') {
        setTimeout(() => { try { opts.onShutdown(); } catch { /* ignore */ } }, 80);
        return { ok: true };
      }
      return { ok: false };
    },

    'GET /api/state': async () => {
      let library = null;
      let libraryError = null;
      try { library = await scanPayload(); } catch (e) { libraryError = e.message; }
      const updaterOpts = { dataDir: store.dir, apiBase: opts.updateApiBase, launchInstaller: opts.launchInstaller };
      const appInfo = remoteMode ? { supported: false, remoteMode: true } : await updater.getInfo(appRoot, updaterOpts);
      return {
        settings: store.publicSettings(),
        dataDir: remoteMode ? '' : store.dir,
        library,
        libraryError,
        hasSample: isLibrary(SAMPLE_DIR),
        bootId,
        appInfo,
        jobs: listPublicJobs(),
        authRequired,
        remoteMode,
        warnings: store.corruptWarnings.slice(),
      };
    },

    'GET /api/app/update/info': async () => {
      assertDesktopAllowed();
      return updater.getInfo(appRoot, { dataDir: store.dir, apiBase: opts.updateApiBase });
    },

    'GET /api/app/update/check': async () => {
      assertDesktopAllowed();
      return updater.checkUpdate(appRoot, { dataDir: store.dir, apiBase: opts.updateApiBase });
    },

    'POST /api/app/update/apply': async () => {
      assertDesktopAllowed();
      const updaterOpts = { dataDir: store.dir, apiBase: opts.updateApiBase, launchInstaller: opts.launchInstaller };
      const res = await updater.applyUpdate(appRoot, updaterOpts);
      const isInstaller = !!(res.updated && res.mode === 'installer');
      const willRestart = !!(res.updated && (isInstaller ? typeof opts.onShutdown === 'function' : typeof opts.onRestart === 'function'));
      if (willRestart) {
        setTimeout(() => {
          try {
            if (isInstaller) opts.onShutdown();
            else opts.onRestart();
          } catch (e) { console.error(e); }
        }, isInstaller ? 350 : 280);
      }
      return { ...res, restarting: willRestart };
    },

    'POST /api/settings': ({ body }) => {
      const patch = body && typeof body === 'object' ? { ...body } : {};
      if (remoteMode) delete patch.libraryPath;
      const prevPath = store.settings.libraryPath;
      store.saveSettings(patch);
      if ('libraryPath' in patch && store.settings.libraryPath !== prevPath) {
        lib = null;
        lastScan = null;
      }
      return { settings: store.publicSettings() };
    },

    'POST /api/ai/test': async ({ body }) => {
      const eff = resolveEffectiveAiConfig(body);
      return ai.testAiConnection(eff, { fetchImpl: opts.aiFetch });
    },

    'POST /api/ai/models': async ({ body }) => {
      const eff = resolveEffectiveAiConfig(body);
      return ai.listAiModels(eff, { fetchImpl: opts.aiFetch });
    },

    'POST /api/library/connect': async ({ body }) => {
      const url = git.validateRemoteUrl(body && body.url, { remoteMode });
      const res = await git.cloneRemote(url, store.librariesDir, { remoteMode });
      let note = res.cloned ? '已从远端仓库克隆并打开书库' : '已连接到本地同步副本';
      if (!isLibrary(res.dir)) {
        initLibrary(res.dir, str(body && body.name) || res.name);
        note = '远端仓库为空，已自动初始化书库结构，可随时点击推送';
      } else if (!res.cloned) {
        try {
          const pr = await git.pull(res.dir);
          note = pr.note;
        } catch (e) {
          note = '已打开本地副本（同步提醒：' + e.message + '）';
        }
      }
      lib = new Library(res.dir);
      store.saveSettings({ libraryPath: res.dir, remoteUrl: url });
      return { settings: store.publicSettings(), library: await scanPayload(), note };
    },

    'POST /api/library/create-managed': async ({ body }) => {
      const name = str(body && body.name) || '我的小说库';
      const remoteUrl = str(body && body.remoteUrl);
      const dirName = sanitizeFilename(name) + '-' + Date.now().toString(36).slice(-4);
      const dir = path.join(store.librariesDir, dirName);
      initLibrary(dir, name);
      await git.ensureRepo(dir);
      let boundUrl = '';
      if (remoteUrl) boundUrl = await git.bindRemote(dir, remoteUrl, { remoteMode });
      lib = new Library(dir);
      store.saveSettings({ libraryPath: dir, ...(boundUrl ? { remoteUrl: boundUrl } : {}) });
      return { settings: store.publicSettings(), library: await scanPayload() };
    },

    'POST /api/library/open-sample': async () => {
      if (!isLibrary(SAMPLE_DIR)) throw httpError(404, '未找到内置示例书库');
      lib = new Library(SAMPLE_DIR);
      store.saveSettings({ libraryPath: SAMPLE_DIR });
      return { settings: store.publicSettings(), library: await scanPayload() };
    },

    'POST /api/library/bind-remote': async ({ body }) => {
      const root = getLib().root;
      const url = await withLibraryLock(root, () => git.bindRemote(root, body && body.url, { remoteMode }));
      store.saveSettings({ remoteUrl: url });
      return { settings: store.publicSettings(), library: await scanPayload(), url };
    },

    'POST /api/library/sync/pull': async () => {
      const root = getLib().root;
      const res = await withLibraryLock(root, () => git.pull(root));
      return { library: await scanPayload(), note: res.note };
    },

    'POST /api/library/sync/push': async ({ body }) => {
      const root = getLib().root;
      const res = await withLibraryLock(root, () => git.push(root, body && body.message));
      return { library: await scanPayload(), note: res.note, committed: res.committed };
    },

    'POST /api/library/sync/resolve': async ({ body }) => {
      const root = getLib().root;
      const strategy = str(body && body.strategy) === 'ours' ? 'ours' : 'theirs';
      const res = await withLibraryLock(root, () => git.resolveConflict(root, strategy));
      return { library: await scanPayload(), note: res.note, backupBranch: res.backupBranch || '' };
    },

    'GET /api/cache/info': () => {
      const online = dirStats(path.join(store.cacheDir, 'online'));
      const txtIdx = dirStats(path.join(store.cacheDir, 'txt-index'));
      return {
        bytes: online.bytes + txtIdx.bytes,
        files: online.files + txtIdx.files,
        onlineBytes: online.bytes,
        txtIndexBytes: txtIdx.bytes,
      };
    },

    'POST /api/cache/clear': () => {
      const before = dirStats(store.cacheDir);
      for (const sub of ['online', 'txt-index']) {
        try { rmDirSafe(path.join(store.cacheDir, sub)); } catch { /* ignore */ }
      }
      epubCache.clear();
      return { cleared: true, freedBytes: before.bytes, freedFiles: before.files };
    },

    'POST /api/library/open': async ({ body }) => {
      assertDesktopAllowed();
      const raw = str(body && body.path).replace(/^"|"$/g, '');
      if (!raw) throw httpError(400, '请输入书库路径');
      const p = path.resolve(raw);
      if (!isLibrary(p)) {
        const empty = fs.existsSync(p) && fs.statSync(p).isDirectory() && fs.readdirSync(p).length === 0;
        if (body.init || empty) initLibrary(p, body.name);
        else if (!fs.existsSync(p)) throw httpError(404, '文件夹不存在。勾选「初始化为新书库」可以直接创建。');
        else throw httpError(400, '这个文件夹里没有 books/、catalog/ 或 library.json。勾选「初始化为新书库」会在其中创建书库结构（不会删除已有文件）。');
      }
      lib = new Library(p);
      const st = await git.getStatus(p);
      store.saveSettings({ libraryPath: p, ...(st.remoteUrl ? { remoteUrl: st.remoteUrl } : {}) });
      return { settings: store.publicSettings(), library: await scanPayload() };
    },

    'POST /api/library/pick': async () => {
      assertDesktopAllowed();
      return { path: await pickFolder() };
    },

    'POST /api/library/reveal': () => {
      assertDesktopAllowed();
      const root = getLib().root;
      if (process.platform === 'win32') spawn('explorer.exe', [root], { detached: true, stdio: 'ignore' }).unref();
      return { ok: true };
    },

    'GET /api/library/scan': async () => scanPayload(),

    'GET /api/book/info': async ({ q }) => {
      const b = findBook(q.get('key'));
      const libId = getLib().id;
      const progress = store.getProgress(libId)[b.key] || null;
      let abs = null;
      if (b.file) {
        try {
          const p = getLib().resolveRel(b.file);
          if (fs.existsSync(p)) abs = p;
        } catch { /* ignore invalid path, fall back to online check */ }
      }
      if (abs) {
        if (b.format === 'epub') {
          const e = openEpub(abs);
          return { key: b.key, title: b.title || e.title, format: 'epub', units: e.units.map((u) => ({ title: u.title, path: u.path })), toc: e.toc, progress };
        }
        const t = txt.loadTxt(abs, store.cacheDir);
        return { key: b.key, title: b.title, format: 'txt', encoding: t.encoding, units: t.units.map((u) => ({ title: u.title })), toc: t.toc, progress };
      }
      const sites = getLib().listSites();
      const reqSourceId = str(q.get('sourceId'));
      const prefSid = reqSourceId || (progress && progress.sourceId) || '';
      const allOnline = resolveBookOnlineSources(b, sites);
      const online = resolveBookOnlineSource(b, sites, prefSid);
      if (!online) throw httpError(404, '这本书还没有本地正文，也未绑定可在线阅读的书源');
      if (reqSourceId && online.site.id === reqSourceId) {
        store.setPreferredSource(libId, b.key, online.site.id);
      }
      const tocData = await loadOnlineToc(b, online, q.get('refresh') === '1');
      const { readable, toc } = buildOnlineTocView(tocData.chapters);
      return {
        key: b.key,
        title: b.title,
        format: 'online',
        sourceId: online.site.id,
        sourceName: online.site.name,
        bookUrl: online.url,
        onlineSources: allOnline.map((x) => ({ id: x.site.id, name: x.site.name, url: x.url })),
        units: readable.map((c) => ({ title: c.title })),
        toc,
        cachedIndices: listOnlineCachedIndices(b.id || b.key, readable, online),
        progress: store.getProgress(libId)[b.key] || null,
      };
    },

    'GET /api/book/online-chapter': async ({ q }) => {
      const b = findBook(q.get('key'));
      const libId = getLib().id;
      const progress = store.getProgress(libId)[b.key] || null;
      const prefSid = str(q.get('sourceId')) || (progress && progress.sourceId) || '';
      const online = resolveBookOnlineSource(b, getLib().listSites(), prefSid);
      if (!online) throw httpError(404, '未找到该书对应的在线书源');
      const tocData = await loadOnlineToc(b, online, false);
      const readable = (tocData.chapters || []).filter((c) => c && !c.isVolume && !c.isVip && !c.isPay && c.url);
      const idx = Number(q.get('i')) || 0;
      const ch = readable[idx];
      if (!ch) throw httpError(404, '章节不存在');
      const nextChUrl = readable[idx + 1] ? readable[idx + 1].url : '';
      const { paragraphs, cached } = await fetchOnlineChapterShared(b, online, ch, q.get('refresh') === '1', nextChUrl);
      return { index: idx, title: ch.title, paragraphs, cached };
    },

    'POST /api/book/pull-txt': async ({ body }) => {
      const l = getLib();
      const plan = resolvePullPlan(l, str(body && body.id), body);
      const result = await executeBookPull(l, plan);
      const library = await scanPayload();
      const enriched = library.books.find((x) => x.id === result.book.id) || result.book;
      return {
        book: enriched,
        downloaded: true,
        chapterStats: result.chapterStats,
        library,
      };
    },

    'POST /api/book/pull-txt/start': async ({ body }) => {
      const l = getLib();
      const plan = resolvePullPlan(l, str(body && body.id), body);
      const running = [...downloadJobs.values()].find((j) => j.bookId === plan.book.id && j.status === 'running');
      if (running) return { job: publicJob(running), alreadyRunning: true };

      const job = {
        id: 'job-' + crypto.randomBytes(4).toString('hex'),
        bookId: plan.book.id,
        bookKey: plan.book.id,
        title: plan.book.title,
        mode: plan.mode,
        status: 'running',
        phase: plan.mode === 'direct' ? 'downloading' : 'toc',
        total: 0,
        totalChapters: 0,
        done: 0,
        fetched: 0,
        cached: 0,
        failed: 0,
        truncated: false,
        incompleteToc: false,
        failedTocPages: 0,
        currentTitle: '',
        exportAfter: !!(body && body.exportAfter),
        error: '',
        file: '',
        cancelling: false,
        startedAt: nowIso(),
        finishedAt: '',
        _cancelled: false,
      };
      downloadJobs.set(job.id, job);
      pruneJobs();

      (async () => {
        try {
          const result = await executeBookPull(l, plan, {
            isCancelled: () => job._cancelled,
            onProgress: (p) => {
              if (!p) return;
              if (p.phase !== undefined) job.phase = p.phase;
              if (p.total !== undefined) job.total = p.total;
              if (p.totalChapters !== undefined) job.totalChapters = p.totalChapters;
              if (p.done !== undefined) job.done = p.done;
              if (p.fetched !== undefined) job.fetched = p.fetched;
              if (p.cached !== undefined) job.cached = p.cached;
              if (p.failed !== undefined) job.failed = p.failed;
              if (p.truncated !== undefined) job.truncated = !!p.truncated;
              if (p.incompleteToc !== undefined) job.incompleteToc = !!p.incompleteToc;
              if (p.failedTocPages !== undefined) job.failedTocPages = Number(p.failedTocPages) || 0;
              if (p.currentTitle !== undefined) job.currentTitle = p.currentTitle;
            },
          });
          job.status = 'done';
          job.phase = 'done';
          job.file = result.book.file || '';
          if (result.chapterStats) {
            job.total = result.chapterStats.fetched + result.chapterStats.failed;
            job.totalChapters = result.chapterStats.total;
            job.done = job.total;
            job.fetched = result.chapterStats.fetched;
            job.cached = result.chapterStats.cached || 0;
            job.failed = result.chapterStats.failed;
            job.truncated = !!result.chapterStats.truncated;
            job.incompleteToc = !!result.chapterStats.incompleteToc;
            job.failedTocPages = Number(result.chapterStats.failedTocPages) || 0;
          } else {
            job.total = 1;
            job.done = 1;
          }
          job.cancelling = false;
          job.finishedAt = nowIso();
        } catch (e) {
          if (job._cancelled || (e && e.code === 'CANCELLED')) {
            job.status = 'cancelled';
            job.phase = 'cancelled';
            job.error = '';
          } else {
            job.status = 'error';
            job.phase = 'error';
            job.error = (e && e.message) || String(e);
          }
          job.cancelling = false;
          job.finishedAt = nowIso();
        }
      })();

      return { job: publicJob(job), alreadyRunning: false };
    },

    'GET /api/jobs': () => ({ jobs: listPublicJobs() }),

    'POST /api/jobs/cancel': ({ body }) => {
      const id = str(body && body.id);
      const job = id ? downloadJobs.get(id) : null;
      if (!job) throw httpError(404, '下载任务不存在');
      if (job.status === 'running') {
        job._cancelled = true;
        job.cancelling = true;
      }
      return { ok: true, job: publicJob(job) };
    },

    'POST /api/jobs/dismiss': ({ body }) => {
      const id = str(body && body.id);
      if (id) {
        const job = downloadJobs.get(id);
        if (job && job.status !== 'running') downloadJobs.delete(id);
      } else {
        for (const [jid, j] of downloadJobs.entries()) {
          if (j.status !== 'running') downloadJobs.delete(jid);
        }
      }
      return { jobs: listPublicJobs() };
    },

    'GET /api/book/download': ({ q, res }) => {
      const b = findBook(q.get('key'));
      const abs = bookAbs(b);
      const filename = path.basename(abs).replace(/[\r\n"]/g, '');
      const ext = path.extname(abs).toLowerCase();
      const asciiFallback = ext === '.epub' ? 'book.epub' : 'book.txt';
      const mime = ext === '.epub' ? 'application/epub+zip' : 'text/plain; charset=utf-8';
      sendBuf(res, fs.readFileSync(abs), mime, {
        'Cache-Control': 'private, no-store',
        'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      });
      return undefined;
    },

    'GET /api/book/txt': ({ q }) => {
      const b = findBook(q.get('key'));
      const ch = txt.getChapter(txt.loadTxt(bookAbs(b), store.cacheDir), Number(q.get('i')) || 0);
      if (!ch) throw httpError(404, '章节不存在');
      return ch;
    },

    'GET /api/book/epub': ({ q, res }) => {
      const b = findBook(q.get('key'));
      const e = openEpub(bookAbs(b));
      const p = q.get('p') || '';
      const data = e.zip.read(p);
      if (!data) throw httpError(404, 'EPUB 内找不到资源：' + p);
      const ext = path.extname(p).toLowerCase();
      const activeTextExts = new Set(['.html', '.htm', '.xhtml', '.xml', '.ncx', '.opf', '.js', '.mjs']);
      const mime = activeTextExts.has(ext)
        ? 'text/plain; charset=utf-8'
        : (MIME[ext] || 'application/octet-stream');
      sendBuf(res, data, mime, {
        'Cache-Control': 'private, max-age=300',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
      });
      return undefined;
    },

    'POST /api/book/save': async ({ body }) => {
      const l = getLib();
      const fromKey = str(body.fromKey);
      const prevBook = body.id ? l.getBook(str(body.id)) : null;
      let book = l.saveBook(body);
      if (fromKey && fromKey !== book.id) store.moveProgress(l.id, fromKey, book.id);
      if (book.coverUrl) {
        const ref = (book.sources && book.sources[0] && book.sources[0].url) || '';
        const changed = !prevBook || prevBook.coverUrl !== book.coverUrl;
        book = await ensureBookLocalCover(l, book, ref, { force: changed });
      }
      const library = await scanPayload();
      const enriched = library.books.find((x) => x.id === book.id) || book;
      return { book: enriched, library };
    },

    'GET /api/book/cover': ({ q, res }) => {
      const l = getLib();
      const id = str(q.get('id'));
      const b = id ? (l.getBook(id) || findBook(id)) : findBook(q.get('key'));
      if (!b || !b.cover) throw httpError(404, '这本书还没有保存本地封面');
      const abs = l.resolveInSubdir(b.cover, 'covers', ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp']);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        throw httpError(404, '本地封面文件不存在：' + b.cover);
      }
      const buf = fs.readFileSync(abs);
      const ext = path.extname(abs).toLowerCase();
      const mime = sources.detectRasterMime(buf, MIME[ext]) || MIME[ext] || 'application/octet-stream';
      sendBuf(res, buf, mime, {
        'Cache-Control': authRequired ? 'private, max-age=86400' : 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
      });
      return undefined;
    },

    'POST /api/book/cover': async ({ q, req }) => {
      const id = str(q.get('id'));
      if (!id) throw httpError(400, '缺少书籍 id');
      const buf = await readBody(req, 5 * 1024 * 1024);
      const mime = sources.detectRasterMime(buf, req.headers['content-type'] || '');
      if (!mime) throw httpError(415, '请上传有效的图片文件（JPG / PNG / WebP / GIF / AVIF / BMP）');
      const book = getLib().saveCover(id, buf, mime);
      const library = await scanPayload();
      const enriched = library.books.find((x) => x.id === book.id) || book;
      return { book: enriched, library };
    },

    'POST /api/book/delete': async ({ body }) => {
      const l = getLib();
      const id = str(body && body.id);
      const key = str(body && body.key);
      if (!id && !key) throw httpError(400, '缺少书籍 id 或 key');
      const res = await withLibraryLock(l.root, () => l.deleteBook({ id, key }));
      if (res.id) {
        for (const j of downloadJobs.values()) {
          if (j.bookId === res.id && j.status === 'running') {
            j._cancelled = true;
            j.cancelling = true;
          }
        }
      }
      const progKeys = [res.key, res.id, res.file ? 'file:' + res.file : ''].filter(Boolean);
      store.deleteProgress(l.id, progKeys);
      for (const ck of [res.id, res.key].filter(Boolean)) {
        try { rmDirSafe(onlineBookCacheDir(ck)); } catch {}
      }
      if (res.absDeleted) epubCache.delete(res.absDeleted);
      return {
        deleted: true,
        id: res.id,
        key: res.key,
        title: res.title,
        fileDeleted: res.fileDeleted,
        library: await scanPayload(),
      };
    },

    'POST /api/book/clear-asset': async ({ body }) => {
      const l = getLib();
      const id = str(body && body.id);
      const kind = str(body && body.kind);
      if (!id) throw httpError(400, '缺少书籍 id');
      const res = await withLibraryLock(l.root, () => l.clearBookAsset(id, kind));
      if (res.absRemoved) epubCache.delete(res.absRemoved);
      const library = await scanPayload();
      const enriched = library.books.find((x) => x.id === id) || res.book;
      return { book: enriched, removed: res.removed, library };
    },

    'POST /api/book/link-uncataloged': async ({ body }) => {
      const l = getLib();
      const targetId = str(body && body.targetId);
      const file = str(body && body.file);
      if (!targetId || !file) throw httpError(400, '缺少目标书目或文件路径');
      const book = await withLibraryLock(l.root, () => l.linkUncatalogedFile(targetId, file));
      const fromKey = 'file:' + normRel(file);
      const prog = store.getProgress(l.id);
      if (!prog[book.id] && prog[fromKey]) store.moveProgress(l.id, fromKey, book.id);
      else store.deleteProgress(l.id, fromKey);
      const library = await scanPayload();
      const enriched = library.books.find((x) => x.id === book.id) || book;
      return { book: enriched, library };
    },

    'POST /api/progress/reset': async ({ body }) => {
      const l = getLib();
      const key = str(body && body.key);
      const id = str(body && body.id);
      const file = str(body && body.file);
      const keys = [key, id, file ? 'file:' + normRel(file) : ''].filter(Boolean);
      if (!keys.length) throw httpError(400, '缺少书籍 key');
      store.deleteProgress(l.id, keys);
      return { ok: true, library: await scanPayload() };
    },

    'POST /api/book/import': async ({ q, req }) => {
      const l = getLib();
      const id = q.get('id');
      const name = decodeURIComponent(req.headers['x-filename'] || '');
      const buf = await readBody(req, 512 * 1024 * 1024);
      const book = await withLibraryLock(l.root, () => l.importFile(id, name, buf, q.get('replace') === '1'));
      return { book, library: await scanPayload() };
    },

    'POST /api/book/quick-import': async ({ q, req }) => {
      const l = getLib();
      const filename = q.get('filename') || decodeURIComponent(req.headers['x-filename'] || '');
      const buf = await readBody(req, 512 * 1024 * 1024);
      const res = await withLibraryLock(l.root, () => l.importStandaloneBook({
        filename,
        buf,
        title: q.get('title') || '',
        author: q.get('author') || '',
        tags: q.get('tags') || '',
        status: q.get('status') || '',
        onDuplicate: q.get('onDuplicate') || 'replace',
      }));
      return { ...res, library: await scanPayload() };
    },

    'POST /api/sites/save': async ({ body }) => ({ site: getLib().saveSite(body), library: await scanPayload() }),

    'POST /api/sites/delete': async ({ body }) => {
      getLib().deleteSite(str(body && body.id));
      return { library: await scanPayload() };
    },

    'POST /api/sites/delete-many': async ({ body }) => {
      const res = getLib().deleteSites(body && body.ids);
      return { removed: res.removed, library: await scanPayload() };
    },

    'POST /api/sites/check': async ({ body }) => {
      const all = getLib().listSites();
      const ids = Array.isArray(body && body.siteIds) ? new Set(body.siteIds.map((x) => str(x)).filter(Boolean)) : null;
      const targets = (ids ? all.filter((s) => ids.has(s.id)) : all).slice(0, 20);
      const results = await sources.probeSites(targets, {
        ...scriptOpts(),
        query: str(body && body.query),
        timeoutMs: Number(body && body.timeoutMs) || 7500,
      });
      return { results };
    },

    'POST /api/sites/detect-explore': async ({ body }) => {
      const l = getLib();
      const siteId = str(body && body.siteId);
      const site = l.listSites().find((s) => s.id === siteId);
      if (!site || site.driver !== 'legado') throw httpError(404, '未找到对应的 Legado 书源');
      const detected = await sources.detectLegadoExplore(site, scriptOpts(site));
      const updatedSite = l.patchSiteExplore(site.id, {
        exploreUrl: detected.exploreUrl,
        ruleExplore: detected.ruleExplore,
      });
      return {
        site: updatedSite,
        categories: detected.categories,
        sampleCount: detected.sampleCount,
        sampleTitle: detected.sampleTitle,
        usedFallbackRule: detected.usedFallbackRule,
        supportsPaging: detected.supportsPaging,
        library: await scanPayload(),
      };
    },

    'GET /api/sites/export': ({ res }) => {
      const sites = getLib().listSites();
      const buf = Buffer.from(JSON.stringify(sites, null, 2) + '\n', 'utf8');
      sendBuf(res, buf, 'application/json; charset=utf-8', {
        'Cache-Control': 'private, no-store',
        'Content-Disposition': 'attachment; filename="novelreader-sites.json"',
      });
      return undefined;
    },

    'POST /api/sites/import-preview': async ({ body }) => {
      let rawJson = body && body.json;
      let url = str(body && body.url);
      if (!url && typeof rawJson === 'string' && /^https?:\/\/\S+$/i.test(rawJson.trim())) {
        url = rawJson.trim();
        rawJson = '';
      }
      if (url) {
        try {
          rawJson = await sources.fetchJsonText(url, { blockPrivate: remoteMode });
        } catch (e) {
          throw httpError((e && e.status) || 502, e.message);
        }
      }
      if (rawJson === undefined || rawJson === null || (typeof rawJson === 'string' && !rawJson.trim())) {
        throw httpError(400, '请填写远程链接，或粘贴/选择书源 JSON 内容');
      }
      let preview;
      try {
        preview = getLib().previewSitesJson(rawJson, {
          allowSearchOnly: body?.allowSearchOnly === true,
          allowScripts: !!store.settings.enableSourceScripts,
        });
      } catch (e) {
        throw httpError(400, '书源 JSON 格式错误：' + e.message);
      }
      const rawText = typeof rawJson === 'string' ? rawJson : JSON.stringify(rawJson);
      const previewToken = putImportPreview(rawText);
      return { previewToken, ...preview };
    },

    'POST /api/sites/import-json': async ({ body }) => {
      let rawJson = body && body.json;
      let url = str(body && body.url);
      const previewToken = str(body && body.previewToken);
      if (previewToken) {
        const cachedRaw = getImportPreview(previewToken);
        if (cachedRaw === null) throw httpError(410, '预览缓存已过期，请重新预览或直接导入');
        rawJson = cachedRaw;
        url = '';
      }
      // 如果用户直接把 http(s) 链接贴进了 JSON 框，也自动识别为远程 JSON URL
      if (!url && typeof rawJson === 'string' && /^https?:\/\/\S+$/i.test(rawJson.trim())) {
        url = rawJson.trim();
        rawJson = '';
      }
      if (url) {
        try {
          rawJson = await sources.fetchJsonText(url, { blockPrivate: remoteMode });
        } catch (e) {
          throw httpError((e && e.status) || 502, e.message);
        }
      }
      let res;
      try {
        res = getLib().importSitesJson(rawJson, {
          allowSearchOnly: body?.allowSearchOnly === true,
          allowScripts: !!store.settings.enableSourceScripts,
          selectedIndices: Array.isArray(body?.selectedIndices) ? body.selectedIndices : null,
          groups: Array.isArray(body?.groups) ? body.groups : null,
          skipErrorComment: body?.skipErrorComment === true,
        });
      } catch (e) {
        throw httpError(400, '书源 JSON 格式错误：' + e.message);
      }
      return {
        added: res.added,
        updated: res.updated,
        searchOnlyCount: res.searchOnlyCount,
        scriptSourceCount: res.scriptSourceCount,
        skippedCount: res.skippedCount,
        skippedSample: res.skippedSample,
        total: res.total,
        library: await scanPayload(),
      };
    },

    'GET /api/sites/state': ({ q }) => {
      const siteId = str(q.get('siteId'));
      const site = getLib().listSites().find((s) => s.id === siteId);
      if (!site || site.driver !== 'legado') throw httpError(404, '未找到对应的 Legado 书源');
      const sk = sourceStateKey(site);
      const st = sk ? store.getSourceState(sk) : { variable: '', loginInfo: {}, loginHeader: '', cookies: {} };
      const loginUi = sources.parseLegadoLoginUi(site, scriptOpts(site));
      const pwdNames = new Set(loginUi.filter((c) => c.type === 'password').map((c) => c.name));
      const SENSITIVE_KEY_RE = /pass|pwd|secret|token|cookie|auth|key|密码|口令|密钥|令牌/i;
      const maskedLoginInfo = {};
      const savedPasswords = [];
      for (const [k, v] of Object.entries(st.loginInfo || {})) {
        if (pwdNames.has(k) || SENSITIVE_KEY_RE.test(k)) {
          if (v !== undefined && v !== null && String(v) !== '') savedPasswords.push(k);
        } else {
          maskedLoginInfo[k] = v;
        }
      }
      return {
        siteId: site.id,
        siteName: site.name,
        loginUi,
        variableComment: str(site.rule && site.rule.variableComment),
        loginUrl: str(site.rule && site.rule.loginUrl),
        variable: st.variable,
        loginInfo: maskedLoginInfo,
        savedPasswords,
        hasLoginHeader: !!st.loginHeader,
        hasScript: !!site.hasScript,
      };
    },

    'POST /api/sites/state': ({ body }) => {
      const siteId = str(body && body.siteId);
      const site = getLib().listSites().find((s) => s.id === siteId);
      if (!site || site.driver !== 'legado') throw httpError(404, '未找到对应的 Legado 书源');
      const sk = sourceStateKey(site);
      if (!sk) throw httpError(400, '该书源缺少可用标识');
      if (body && body.clear === true) {
        store.clearSourceState(sk);
        return { ok: true };
      }
      const patch = {};
      if (body && 'variable' in body) patch.variable = String(body.variable ?? '');
      if (body && body.clearHeader === true) patch.loginHeader = '';
      else if (body && 'loginHeader' in body && str(body.loginHeader)) patch.loginHeader = str(body.loginHeader);
      if (body && body.loginInfo && typeof body.loginInfo === 'object' && !Array.isArray(body.loginInfo)) {
        const cur = store.getSourceState(sk);
        const loginUi = sources.parseLegadoLoginUi(site, scriptOpts(site));
        const pwdNames = new Set(loginUi.filter((c) => c.type === 'password').map((c) => c.name));
        const SENSITIVE_KEY_RE = /pass|pwd|secret|token|cookie|auth|key|密码|口令|密钥|令牌/i;
        const nextInfo = { ...(cur.loginInfo || {}) };
        for (const [k, v] of Object.entries(body.loginInfo)) {
          if ((pwdNames.has(k) || SENSITIVE_KEY_RE.test(k)) && (v === '' || v === null || v === undefined)) continue;
          if (v === '' || v === null || v === undefined) delete nextInfo[k];
          else nextInfo[k] = String(v);
        }
        patch.loginInfo = nextInfo;
        patch.mergeLoginInfo = false;
      }
      store.saveSourceState(sk, patch);
      return { ok: true };
    },

    'POST /api/sites/clear': async ({ body }) => {
      const res = getLib().clearSites(str(body && body.driver) || undefined);
      return { removed: res.removed, library: await scanPayload() };
    },

    'GET /api/cover': async ({ q, res }) => {
      const url = str(q.get('url'));
      const ref = str(q.get('ref'));
      if (!url) throw httpError(400, '缺少封面链接');
      const img = await sources.fetchCoverImage(url, ref);
      sendBuf(res, img.buf, img.mime, {
        'Cache-Control': authRequired ? 'private, max-age=86400' : 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
      });
      return undefined;
    },

    'GET /api/discover/info': async ({ q }) => {
      const l = getLib();
      const siteId = str(q.get('siteId'));
      const bookUrl = str(q.get('bookUrl'));
      const site = l.listSites().find((s) => s.id === siteId);
      if (!site || site.driver !== 'legado') throw httpError(404, '未找到对应的 Legado 书源');
      if (!isLegadoUrlArg(bookUrl)) throw httpError(400, '无效的书籍链接');
      const info = await sources.fetchLegadoBookInfo(site, bookUrl, scriptOpts(site));
      return { info };
    },

    'GET /api/discover/reviews': async ({ q }) => {
      const l = getLib();
      const siteId = str(q.get('siteId'));
      const bookUrl = str(q.get('bookUrl'));
      const site = l.listSites().find((s) => s.id === siteId);
      if (!site || site.driver !== 'legado') throw httpError(404, '未找到对应的 Legado 书源');
      if (!isLegadoUrlArg(bookUrl)) throw httpError(400, '无效的书籍链接');
      const reviews = await sources.fetchLegadoReviews(site, bookUrl, scriptOpts(site));
      return { reviews };
    },

    'GET /api/discover/explore-cats': ({ q }) => {
      const l = getLib();
      const siteId = str(q.get('siteId'));
      const site = l.listSites().find((s) => s.id === siteId);
      if (!site || site.driver !== 'legado') throw httpError(404, '未找到对应的 Legado 书源');
      const categories = sources.parseLegadoExploreCategories(site, scriptOpts(site));
      return { siteId: site.id, siteName: site.name, categories };
    },

    'GET /api/discover/explore': async ({ q }) => {
      const l = getLib();
      const scan = l.scan();
      const siteId = str(q.get('siteId'));
      const url = str(q.get('url'));
      const pageNum = Math.max(1, Number(q.get('page')) || 1);
      const site = scan.sites.find((s) => s.id === siteId);
      if (!site || site.driver !== 'legado') throw httpError(404, '未找到对应的 Legado 书源');
      if (!url) throw httpError(400, '缺少发现分类地址');
      const data = await sources.fetchLegadoExplore(site, url, pageNum, scriptOpts(site));
      return {
        siteId: site.id,
        siteName: site.name,
        page: data.page,
        hasMore: data.hasMore,
        results: attachExistingBooks(scan, data.results),
      };
    },

    'GET /api/discover/toc': async ({ q }) => {
      const l = getLib();
      const siteId = str(q.get('siteId'));
      const bookUrl = str(q.get('bookUrl'));
      const site = l.listSites().find((s) => s.id === siteId);
      if (!site || site.driver !== 'legado') throw httpError(404, '未找到对应的 Legado 书源');
      if (!isLegadoUrlArg(bookUrl)) throw httpError(400, '无效的书籍链接');
      return sources.fetchLegadoToc(site, bookUrl, scriptOpts(site));
    },

    'GET /api/discover/chapter': async ({ q }) => {
      const l = getLib();
      const siteId = str(q.get('siteId'));
      const chapterUrl = str(q.get('chapterUrl'));
      const site = l.listSites().find((s) => s.id === siteId);
      if (!site || site.driver !== 'legado') throw httpError(404, '未找到对应的 Legado 书源');
      if (!isLegadoUrlArg(chapterUrl)) throw httpError(400, '无效的章节链接');
      const text = await sources.fetchLegadoChapter(site, chapterUrl, scriptOpts(site));
      return { text };
    },

    'GET /api/discover/search': async ({ q }) => {
      const l = getLib();
      const scan = l.scan();
      const query = str(q.get('q'));
      const siteId = str(q.get('siteId'));
      const data = await sources.searchSites(scan.sites, query, siteId || undefined, scriptOpts());
      return { query, results: attachExistingBooks(scan, data.results), statuses: data.statuses };
    },

    'POST /api/discover/pick': async ({ body }) => {
      const l = getLib();
      const title = str(body && body.title);
      if (!title) throw httpError(400, '缺少书名');
      const author = str(body && body.author);
      const url = str(body && body.url);
      const sourceName = str(body && body.sourceName);
      const sourceKind = str(body && body.sourceKind);
      const downloadUrl = str(body && body.downloadUrl);
      const downloadFormat = str(body && body.downloadFormat) || 'epub';
      const sourceId = str(body && body.sourceId);

      // 若书库已有同名同作者书目，合并入口而不重复建书
      const scan = l.scan();
      let existing = body.existingBookId ? l.getBook(str(body.existingBookId)) : null;
      if (!existing) {
        const k = `${title}|${author}`.replace(/\s+/g, '').toLowerCase();
        existing = scan.books.find((b) => b.id && `${b.title}|${b.author}`.replace(/\s+/g, '').toLowerCase() === k) || null;
      }

      const incomingDownloads = Array.isArray(body && body.downloads) ? body.downloads : [];
      const site = sourceId ? scan.sites.find((s) => s.id === sourceId) : null;
      const incomingMeta = {
        author: existing ? (existing.author || author) : author,
        status: (existing && existing.status) || str(body.status),
        tags: [...new Set([...(existing ? toList(existing.tags) : []), ...toList(body.tags)])],
        summary: (existing && existing.summary) || str(body.summary),
        coverUrl: (existing && existing.coverUrl) || str(body.coverUrl),
        wordCount: (existing && existing.wordCount) || str(body.wordCount),
        lastChapter: (existing && existing.lastChapter) || str(body.lastChapter),
        downloads: incomingDownloads,
      };
      const detailMeta = await enrichBookMetaFromLegado(site, url, incomingMeta);
      const mergedDownloads = [];
      const seenDlUrls = new Set();
      for (const d of [...incomingDownloads, ...((detailMeta && Array.isArray(detailMeta.downloads)) ? detailMeta.downloads : [])]) {
        if (!d || !d.url || seenDlUrls.has(d.url)) continue;
        seenDlUrls.add(d.url);
        mergedDownloads.push(d);
      }
      const incomingSource = url ? [{
        platform: sourceName,
        url,
        ...(sourceKind ? { kind: sourceKind } : {}),
        ...(sourceId ? { sourceId } : {}),
        ...(mergedDownloads.length ? { downloads: mergedDownloads } : {}),
      }] : [];
      const mergedTags = [...new Set([...incomingMeta.tags, ...(detailMeta ? toList(detailMeta.tags) : [])])];
      const finalAuthor = incomingMeta.author || (detailMeta && str(detailMeta.author)) || '';
      const finalStatus = incomingMeta.status || (detailMeta && str(detailMeta.status)) || undefined;
      const finalSummary = incomingMeta.summary || (detailMeta && str(detailMeta.summary)) || undefined;
      const finalCoverUrl = incomingMeta.coverUrl || (detailMeta && str(detailMeta.coverUrl)) || undefined;
      const finalWordCount = incomingMeta.wordCount || (detailMeta && str(detailMeta.wordCount)) || undefined;
      const finalLastChapter = incomingMeta.lastChapter || (detailMeta && str(detailMeta.lastChapter)) || undefined;

      let book;
      if (existing) {
        const mergedSources = [...(existing.sources || []), ...incomingSource];
        book = l.saveBook({
          id: existing.id,
          author: finalAuthor,
          sources: mergedSources,
          tags: mergedTags,
          summary: finalSummary,
          coverUrl: finalCoverUrl,
          status: finalStatus,
          wordCount: finalWordCount,
          lastChapter: finalLastChapter,
        });
      } else {
        book = l.saveBook({
          title,
          author: finalAuthor,
          status: finalStatus,
          tags: mergedTags,
          summary: finalSummary,
          coverUrl: finalCoverUrl,
          wordCount: finalWordCount,
          lastChapter: finalLastChapter,
          sources: incomingSource,
        });
      }
      book = await ensureBookLocalCover(l, book, url);

      let downloaded = false;
      let chapterStats = null;
      if (downloadUrl) {
        const headers = (site && site.rule && site.rule.headers && typeof site.rule.headers === 'object') ? site.rule.headers : {};
        const file = await sources.downloadEbook(downloadUrl, downloadFormat, headers, { blockPrivate: remoteMode });
        book = l.importFile(book.id, `${book.title}${file.ext}`, file.buf, !!book.file);
        downloaded = true;
      } else if (body.pullChapters && url && sourceId) {
        if (!site || site.driver !== 'legado') throw httpError(400, '该书源不支持章节拉取');
        const pulled = await sources.pullLegadoBookToTxt(site, {
          title: book.title,
          author: book.author,
          bookUrl: url,
          maxChapters: Number(body.maxChapters) > 0 ? Number(body.maxChapters) : 0,
        }, scriptOpts(site));
        book = applyMetaPatch(l, book, pulled.meta);
        book = await ensureBookLocalCover(l, book, url);
        book = l.importFile(book.id, `${book.title}.txt`, pulled.buf, !!book.file);
        downloaded = true;
        chapterStats = {
          total: pulled.totalChapters,
          fetched: pulled.fetchedChapters,
          failed: pulled.failedChapters,
          truncated: pulled.truncated,
        };
      }

      const library = await scanPayload();
      const enriched = library.books.find((x) => x.id === book.id) || book;
      return { book: enriched, downloaded, existed: !!existing, chapterStats, library };
    },

    'POST /api/progress': ({ body }) => {
      const l = getLib();
      if (!body.key) throw httpError(400, '缺少 key');
      return { progress: store.setProgress(l.id, String(body.key), body) };
    },

    'POST /api/open-url': ({ body }) => {
      assertDesktopAllowed();
      const url = str(body.url);
      if (!/^https?:\/\//i.test(url)) throw httpError(400, '只能打开 http/https 链接');
      openExternal(url);
      return { ok: true };
    },

    'POST /api/find/save': async ({ body }) => ({ record: getLib().saveFinding(body), library: await scanPayload() }),

    'GET /api/find/prompt': ({ q }) => ({ prompt: finder.buildPrompt(getLib().getFinding(q.get('id'))) }),

    'POST /api/find/reply': async ({ body }) => {
      const l = getLib();
      const rec = l.getFinding(body.id);
      const cands = finder.parseAiReply(body.text);
      const stat = finder.mergeCandidates(rec, cands);
      rec.aiReplies = [...(Array.isArray(rec.aiReplies) ? rec.aiReplies : []), { at: today(), source: str(body.source) || 'AI', text: String(body.text) }];
      const saved = l.saveFinding(rec);
      return { record: saved, ...stat, library: await scanPayload() };
    },

    'POST /api/find/ask': async ({ body }) => {
      const l = getLib();
      ai.validateAiConfig(ai.normalizeAiConfig(store.settings));
      let rec;
      const id = str(body && body.id);
      if (id) {
        rec = l.getFinding(id);
      } else {
        const query = str(body && body.query);
        if (!query) throw httpError(400, '请输入小说线索描述');
        const lines = query.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
        const firstLine = lines[0] || query;
        const title = str(body && body.title) || (firstLine.length > 36 ? firstLine.slice(0, 36) + '…' : firstLine);
        const clues = lines.map((line) => (
          /^[?？]/.test(line)
            ? { text: line.replace(/^[?？]\s*/, ''), certainty: '模糊' }
            : { text: line, certainty: '确定' }
        ));
        rec = {
          title,
          genre: str(body && body.genre),
          platformHints: toList(body && body.platformHints),
          clues,
          evidenceRequired: [],
          excluded: [],
          candidates: [],
          aiReplies: [],
          notes: str(body && body.notes),
        };
      }
      const extraNote = str(body && body.extraNote);
      const prompt = finder.buildPrompt(rec, {
        extraNote,
        apiMode: true,
        webSearch: !!store.settings.aiWebSearch,
      });
      const res = await ai.callAi(store.settings, {
        system: finder.AI_FIND_SYSTEM_PROMPT,
        prompt,
        timeoutMs: 180000,
        retries: opts.aiRetries !== undefined ? opts.aiRetries : 2,
        retryBaseMs: opts.aiRetryBaseMs !== undefined ? opts.aiRetryBaseMs : 2000,
        fetchImpl: opts.aiFetch,
      });
      rec.aiReplies = [
        ...(Array.isArray(rec.aiReplies) ? rec.aiReplies : []),
        { at: today(), source: `${res.model} (${res.provider})`, text: res.text },
      ];
      let stat = { added: 0, merged: 0, skipped: 0 };
      let parseError = '';
      try {
        const cands = finder.parseAiReply(res.text);
        stat = finder.mergeCandidates(rec, cands);
      } catch (e) {
        parseError = (e && e.message) || String(e);
      }
      const saved = l.saveFinding(rec);
      return {
        record: saved,
        ...stat,
        parseError,
        summary: finder.extractProseSummary(res.text),
        model: res.model,
        provider: res.provider,
        latencyMs: res.latencyMs,
        library: await scanPayload(),
      };
    },

    'POST /api/find/delete': async ({ body }) => {
      const l = getLib();
      const id = str(body && body.id);
      if (!id) throw httpError(400, '缺少待找记录 id');
      const res = l.deleteFinding(id);
      return { deleted: true, ...res, library: await scanPayload() };
    },

    'POST /api/find/candidate': async ({ body }) => {
      const l = getLib();
      const rec = l.getFinding(body.id);
      const c = { ...(body.candidate || {}), status: '待核实', origin: 'manual' };
      if (!str(c.title)) throw httpError(400, '候选书名不能为空');
      const stat = finder.mergeCandidates(rec, [require('./lib/library').normalizeCandidate(c, 'manual')]);
      if (stat.skipped) throw httpError(409, '这部作品已在排除列表里');
      return { record: l.saveFinding(rec), library: await scanPayload() };
    },

    'POST /api/find/reject': async ({ body }) => {
      const l = getLib();
      const rec = l.getFinding(body.id);
      const c = rec.candidates.find((x) => x.id === body.candidateId);
      if (!c) throw httpError(404, '候选不存在');
      c.status = '已排除';
      c.rejectReason = str(body.reason);
      if (!rec.excluded.some((e) => e.title === c.title && (e.author || '') === c.author)) {
        rec.excluded.push({ title: c.title, author: c.author, reason: c.rejectReason || '核对后不符' });
      }
      return { record: l.saveFinding(rec), library: await scanPayload() };
    },

    'POST /api/find/unreject': async ({ body }) => {
      const l = getLib();
      const rec = l.getFinding(body.id);
      const c = rec.candidates.find((x) => x.id === body.candidateId);
      if (!c) throw httpError(404, '候选不存在');
      c.status = '待核实';
      delete c.rejectReason;
      const norm = (s) => str(s).replace(/\s+/g, '').toLowerCase();
      rec.excluded = (rec.excluded || []).filter((e) => !(norm(e.title) === norm(c.title) && (!e.author || !c.author || norm(e.author) === norm(c.author))));
      return { record: l.saveFinding(rec), library: await scanPayload() };
    },

    'POST /api/find/delete-reply': async ({ body }) => {
      const l = getLib();
      const rec = l.getFinding(body.id);
      const idx = Number(body && body.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= (rec.aiReplies || []).length) {
        throw httpError(404, '指定的 AI 回复不存在');
      }
      rec.aiReplies.splice(idx, 1);
      return { record: l.saveFinding(rec), library: await scanPayload() };
    },

    'POST /api/find/confirm': async ({ body }) => {
      const l = getLib();
      if (body.verified !== true) throw httpError(400, '请先亲自核对原站和章节证据，再确认');
      const rec = l.getFinding(body.id);
      const c = rec.candidates.find((x) => x.id === body.candidateId);
      if (!c) throw httpError(404, '候选不存在');
      if (c.status === '已确认' && rec.resolvedBookId) {
        const existingResolved = l.getBook(rec.resolvedBookId);
        if (existingResolved) return { record: rec, book: existingResolved, merged: true, library: await scanPayload() };
      }
      const evidence = c.evidence.map((e) => [e.clue, e.chapter, e.detail, e.url].filter(Boolean).join('｜')).join('\n');
      const normKey = (t, a) => `${str(t)}|${str(a)}`.replace(/\s+/g, '').toLowerCase();
      const scan = l.scan();
      const existing = scan.books.find((b) => b.id && (
        normKey(b.title, b.author) === normKey(c.title, c.author)
        || ((!b.author || !c.author) && str(b.title).replace(/\s+/g, '').toLowerCase() === str(c.title).replace(/\s+/g, '').toLowerCase())
      ));
      let book;
      if (existing) {
        const mergedNotes = [existing.notes, evidence ? `找书证据（已人工核对）：\n${evidence}` : ''].filter(Boolean).join('\n\n');
        book = l.saveBook({
          id: existing.id,
          author: existing.author || c.author,
          tags: [...new Set([...(existing.tags || []), ...[rec.genre].filter(Boolean)])],
          sources: [...(existing.sources || []), ...(c.sources || [])],
          foundVia: existing.foundVia || rec.recordPath,
          notes: mergedNotes,
        });
      } else {
        book = l.saveBook({
          title: c.title,
          author: c.author,
          tags: [rec.genre].filter(Boolean),
          sources: c.sources,
          foundVia: rec.recordPath,
          notes: evidence ? `找书证据（已人工核对）：\n${evidence}` : '',
        });
      }
      c.status = '已确认';
      rec.status = '已确认';
      rec.resolvedBookId = book.id;
      return { record: l.saveFinding(rec), book, merged: !!existing, library: await scanPayload() };
    },
  };

  async function handler(req, res) {
    try {
      const host = req.headers.host || '';
      let u;
      try {
        u = new URL(req.url, 'http://localhost');
      } catch {
        throw httpError(400, '无效请求路径');
      }
      const remoteAddr = String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
      const isLoopbackHealthPing = req.method === 'GET'
        && u.pathname === '/api/ping'
        && isLoopbackHost(splitHostPort(host).name)
        && isLoopbackHost(remoteAddr);
      if (!isLoopbackHealthPing && !isHostAllowed(host, allowedHosts)) throw httpError(403, 'Forbidden host');
      if (u.pathname.startsWith('/api/')) {
        const fn = routes[`${req.method} ${u.pathname}`];
        if (!fn) throw httpError(404, '未知接口');
        if (req.method === 'POST' && req.headers['x-novelreader'] !== '1') throw httpError(403, '缺少请求头');
        const isPublicApi = u.pathname === '/api/ping' || u.pathname.startsWith('/api/auth/');
        if (authRequired && !isPublicApi && !isAuthenticated(req)) {
          throw httpError(401, '请先登录', { authRequired: true });
        }
        let body = {};
        if (req.method === 'POST' && (req.headers['content-type'] || '').includes('application/json')) {
          const raw = (await readBody(req, 20 * 1024 * 1024)).toString('utf8');
          body = raw ? JSON.parse(raw) : {};
        }
        const out = await fn({ req, res, q: u.searchParams, body });
        if (out !== undefined) sendJson(res, out);
        return;
      }
      let rel;
      try {
        rel = decodeURIComponent(u.pathname);
      } catch {
        throw httpError(400, '无效文件路径');
      }
      if (rel === '/') rel = '/index.html';
      const abs = path.resolve(PUBLIC_DIR, '.' + path.posix.normalize('/' + rel.replace(/\\/g, '/')));
      const pubPrefix = PUBLIC_DIR.endsWith(path.sep) ? PUBLIC_DIR : PUBLIC_DIR + path.sep;
      const inPublic = process.platform === 'win32'
        ? abs.toLowerCase().startsWith(pubPrefix.toLowerCase())
        : abs.startsWith(pubPrefix);
      if (!inPublic || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) throw httpError(404, 'Not found');
      sendBuf(res, fs.readFileSync(abs), MIME[path.extname(abs)] || 'application/octet-stream', { 'Cache-Control': 'no-cache' });
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error(e);
      if (!res.headersSent) sendJson(res, { error: e.message || String(e), ...(e.extra || {}) }, status);
      else res.end();
    }
  }

  function setPort(port) {
    if (allowedHosts === null) allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  }

  return { handler, store, setPort };
}

function findBrowser() {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const rels = [['Microsoft', 'Edge', 'Application', 'msedge.exe'], ['Google', 'Chrome', 'Application', 'chrome.exe']];
  for (const r of rels) for (const root of roots) {
    const f = path.join(root, ...r);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

async function openWindow(url, opts = {}) {
  if (process.platform !== 'win32') return openExternal(url);
  if (opts.dataDir) {
    const launched = await winShell.launchNativeWindow({
      url,
      appRoot: APP_ROOT,
      dataDir: opts.dataDir,
      theme: opts.theme || 'light',
    });
    if (launched) return;
  }
  const browser = findBrowser();
  if (browser) spawn(browser, [`--app=${url}`, '--window-size=1280,860'], { detached: true, stdio: 'ignore' }).unref();
  else openExternal(url);
}

function pingInfo(port) {
  return new Promise((resolve) => {
    const r = http.get({ host: '127.0.0.1', port, path: '/api/ping', timeout: 1500 }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        try {
          const j = JSON.parse(d);
          resolve(j && j.app === 'novelreader' ? j : null);
        } catch {
          resolve(null);
        }
      });
    });
    r.on('error', () => resolve(null));
    r.on('timeout', () => { r.destroy(); resolve(null); });
  });
}

function requestOldShutdown(port) {
  return new Promise((resolve) => {
    const r = http.request({
      host: '127.0.0.1', port, method: 'POST', path: '/api/app/shutdown', timeout: 1500,
      headers: { 'X-NovelReader': '1', 'Content-Type': 'application/json', 'Content-Length': 2 },
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode === 200));
    });
    r.on('error', () => resolve(false));
    r.on('timeout', () => { r.destroy(); resolve(false); });
    r.end('{}');
  });
}

function isTruthyEnv(v) {
  return ['1', 'true', 'yes', 'on'].includes(String(v || '').trim().toLowerCase());
}

function parseArgs(argv) {
  const a = {
    open: false,
    managedRestart: false,
    host: str(process.env.NOVELREADER_HOST) || '127.0.0.1',
    port: Number(process.env.NOVELREADER_PORT) || DEFAULT_PORT,
    dataDir: str(process.env.NOVELREADER_DATA) || undefined,
    libraryPath: str(process.env.NOVELREADER_LIBRARY) || undefined,
    password: str(process.env.NOVELREADER_PASSWORD) || '',
    allowedHosts: str(process.env.NOVELREADER_ALLOWED_HOSTS) || '',
    trustProxy: isTruthyEnv(process.env.NOVELREADER_TRUST_PROXY),
    remote: isTruthyEnv(process.env.NOVELREADER_REMOTE),
    allowInsecureNoAuth: isTruthyEnv(process.env.NOVELREADER_ALLOW_INSECURE_NO_AUTH),
  };
  for (let i = 0; i < argv.length; i++) {
    let k = argv[i];
    let inlineVal;
    const eq = k.indexOf('=');
    if (eq > 0 && k.startsWith('--')) {
      inlineVal = k.slice(eq + 1);
      k = k.slice(0, eq);
    }
    const next = () => (inlineVal !== undefined ? inlineVal : argv[++i]);
    if (k === '--open') a.open = true;
    else if (k === '--managed-restart') a.managedRestart = true;
    else if (k === '--host') a.host = str(next()) || a.host;
    else if (k === '--port') a.port = Number(next());
    else if (k === '--data') a.dataDir = next();
    else if (k === '--library') a.libraryPath = next();
    else if (k === '--password') a.password = String(next() ?? '');
    else if (k === '--allowed-hosts') a.allowedHosts = String(next() ?? '');
    else if (k === '--trust-proxy') a.trustProxy = true;
    else if (k === '--remote') a.remote = true;
    else if (k === '--allow-insecure-no-auth') a.allowInsecureNoAuth = true;
  }
  return a;
}

async function main() {
  const rawArgv = process.argv.slice(2);
  const args = parseArgs(rawArgv);
  const nonLoopback = !isLoopbackHost(args.host);
  const remoteMode = !!(args.remote || nonLoopback || args.password || args.allowedHosts);

  if (nonLoopback && !args.password && !args.allowInsecureNoAuth) {
    console.error(`安全限制：监听非本机地址 (${args.host}) 必须设置访问密码（NOVELREADER_PASSWORD 或 --password）。`);
    console.error('如确认处于可信内网隧道中，可显式传入 --allow-insecure-no-auth。');
    process.exit(1);
  }

  if (!remoteMode && !nonLoopback) {
    const running = await pingInfo(args.port);
    if (running) {
      const url = `http://127.0.0.1:${args.port}/`;
      if (running.codeHash && running.codeHash === CODE_HASH) {
        console.log(`NovelReader 已在运行：${url}`);
        if (args.open) {
          const s = new Store(args.dataDir);
          await openWindow(url, { dataDir: s.dir, theme: s.settings.theme });
        }
        return;
      }
      // 发现端口上跑的是旧版本后台进程，尝试优雅替换
      console.log('检测到旧版 NovelReader 正在运行，正在切换为最新版本…');
      const asked = await requestOldShutdown(args.port);
      let freed = false;
      if (asked) {
        for (let i = 0; i < 15; i++) {
          await new Promise((r) => setTimeout(r, 200));
          if (!(await pingInfo(args.port))) { freed = true; break; }
        }
      }
      if (!freed) {
        console.error(`端口 ${args.port} 仍被旧版 NovelReader 占用，请先关闭旧的命令行窗口后再重新启动。`);
        process.exit(1);
      }
    }
  }
  let server;
  let restarting = false;
  const closeAndExit = (code) => {
    const finish = () => process.exit(code);
    if (server) {
      server.close(finish);
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      setTimeout(finish, 1200).unref();
    } else finish();
  };
  const triggerRestart = () => {
    if (restarting) return;
    restarting = true;
    console.log('正在重启 NovelReader 以应用更新…');
    const finish = () => {
      if (args.managedRestart) {
        process.exit(RESTART_EXIT_CODE);
      } else {
        const nextArgs = [__filename, ...rawArgv.filter((x) => x !== '--open')];
        spawn(process.execPath, nextArgs, { cwd: APP_ROOT, detached: true, stdio: 'inherit' }).unref();
        process.exit(0);
      }
    };
    if (server) {
      server.close(finish);
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      setTimeout(finish, 1500).unref();
    } else {
      finish();
    }
  };

  const app = createApp({
    dataDir: args.dataDir,
    libraryPath: args.libraryPath,
    password: args.password,
    remoteMode,
    trustProxy: args.trustProxy,
    allowedHosts: remoteMode ? (args.allowedHosts || '*') : undefined,
    onRestart: triggerRestart,
    onShutdown: () => closeAndExit(0),
  });
  server = http.createServer(app.handler);
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `端口 ${args.port} 被其他程序占用，可用 --port 指定其他端口` : e);
    process.exit(1);
  });
  server.listen(args.port, args.host, () => {
    const port = server.address().port;
    app.setPort(port);
    const displayHost = args.host.includes(':') ? `[${args.host}]` : args.host;
    const url = `http://${displayHost}:${port}/`;
    if (remoteMode) {
      console.log(`NovelReader 服务端已启动：${url}`);
      console.log(`访问认证：${args.password ? '已启用密码保护' : '无密码（已显式允许）'} · AllowedHosts: ${args.allowedHosts || '*'}${args.trustProxy ? ' · TrustProxy' : ''}`);
      console.log(`数据目录：${app.store.dir}`);
    } else {
      console.log(`NovelReader 已启动：${url}`);
      console.log(`本地数据目录：${app.store.dir}`);
      console.log('关闭这个窗口即可退出阅读器。');
    }
    if (args.open && !remoteMode) {
      openWindow(url, { dataDir: app.store.dir, theme: app.store.settings.theme }).catch((e) => console.error(e));
    }
  });
}

if (require.main === module) main();

module.exports = { createApp };
