'use strict';
// NovelReader 本地服务：只监听 127.0.0.1，界面用 Edge/Chrome 应用窗口打开。
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { Store } = require('./lib/store');
const { Library, isLibrary, initLibrary, formatOf, normRel } = require('./lib/library');
const txt = require('./lib/txt');
const epub = require('./lib/epub');
const finder = require('./lib/finder');
const { str, today } = require('./lib/util');

const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_PORT = 17890;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.xhtml': 'application/xhtml+xml; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ncx': 'application/xml', '.opf': 'application/xml', '.xml': 'application/xml',
};

function httpError(status, msg) {
  return Object.assign(new Error(msg), { status });
}

function sendJson(res, obj, status = 200) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': b.length });
  res.end(b);
}

function sendBuf(res, buf, type, extra = {}) {
  res.writeHead(200, { 'Content-Type': type || 'application/octet-stream', 'Content-Length': buf.length, ...extra });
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
  let lib = null;
  let lastScan = null;
  const epubCache = new Map();
  let allowedHosts = null;

  function getLib() {
    if (lib) return lib;
    const p = store.settings.libraryPath;
    if (p && isLibrary(p)) return (lib = new Library(p));
    throw httpError(409, '尚未选择书库，请先在「设置」里选择书库文件夹');
  }

  function scanPayload() {
    const l = getLib();
    lastScan = l.scan();
    const prog = store.getProgress(lastScan.libraryId);
    // 未编目时按文件记录的进度，编目后（例如 git pull 带来了书目）自动迁移到书籍 ID
    for (const b of lastScan.books) {
      if (b.id && b.file && !prog[b.id] && prog['file:' + b.file]) store.moveProgress(lastScan.libraryId, 'file:' + b.file, b.id);
    }
    return { ...lastScan, progress: store.getProgress(lastScan.libraryId) };
  }

  function findBook(key) {
    if (!key) throw httpError(400, '缺少 key');
    if (key.startsWith('file:')) {
      const rel = normRel(key.slice(5));
      return { key, file: rel, format: formatOf(rel), title: path.posix.basename(rel) };
    }
    let b = lastScan && lastScan.books.find((x) => x.key === key);
    if (!b) { lastScan = getLib().scan(); b = lastScan.books.find((x) => x.key === key); }
    if (!b) throw httpError(404, '书目不存在：' + key);
    return b;
  }

  function bookAbs(b) {
    if (!b.file) throw httpError(404, '这本书还没有本地正文');
    const abs = getLib().resolveRel(b.file);
    if (!fs.existsSync(abs)) throw httpError(404, '正文文件不存在：' + b.file);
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

  const routes = {
    'GET /api/ping': () => ({ app: 'novelreader' }),

    'GET /api/state': () => {
      let library = null;
      let libraryError = null;
      try { library = scanPayload(); } catch (e) { libraryError = e.message; }
      return { settings: store.settings, dataDir: store.dir, library, libraryError };
    },

    'POST /api/settings': ({ body }) => ({ settings: store.saveSettings(body || {}) }),

    'POST /api/library/open': ({ body }) => {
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
      store.saveSettings({ libraryPath: p });
      return { settings: store.settings, library: scanPayload() };
    },

    'POST /api/library/pick': async () => ({ path: await pickFolder() }),

    'POST /api/library/reveal': () => {
      const root = getLib().root;
      if (process.platform === 'win32') spawn('explorer.exe', [root], { detached: true, stdio: 'ignore' }).unref();
      return { ok: true };
    },

    'GET /api/library/scan': () => scanPayload(),

    'GET /api/book/info': ({ q }) => {
      const b = findBook(q.get('key'));
      const abs = bookAbs(b);
      const libId = getLib().id;
      const progress = store.getProgress(libId)[b.key] || null;
      if (b.format === 'epub') {
        const e = openEpub(abs);
        return { key: b.key, title: b.title || e.title, format: 'epub', units: e.units.map((u) => ({ title: u.title, path: u.path })), toc: e.toc, progress };
      }
      const t = txt.loadTxt(abs, store.cacheDir);
      return { key: b.key, title: b.title, format: 'txt', encoding: t.encoding, units: t.units.map((u) => ({ title: u.title })), toc: t.toc, progress };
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
      sendBuf(res, data, MIME[path.extname(p).toLowerCase()] || 'application/octet-stream', { 'Cache-Control': 'max-age=300' });
      return undefined;
    },

    'POST /api/book/save': ({ body }) => {
      const l = getLib();
      const fromKey = str(body.fromKey);
      const book = l.saveBook(body);
      if (fromKey && fromKey !== book.id) store.moveProgress(l.id, fromKey, book.id);
      return { book, library: scanPayload() };
    },

    'POST /api/book/import': async ({ q, req }) => {
      const id = q.get('id');
      const name = decodeURIComponent(req.headers['x-filename'] || '');
      const buf = await readBody(req, 512 * 1024 * 1024);
      const book = getLib().importFile(id, name, buf, q.get('replace') === '1');
      return { book, library: scanPayload() };
    },

    'POST /api/progress': ({ body }) => {
      const l = getLib();
      if (!body.key) throw httpError(400, '缺少 key');
      return { progress: store.setProgress(l.id, String(body.key), body) };
    },

    'POST /api/open-url': ({ body }) => {
      const url = str(body.url);
      if (!/^https?:\/\//i.test(url)) throw httpError(400, '只能打开 http/https 链接');
      openExternal(url);
      return { ok: true };
    },

    'POST /api/find/save': ({ body }) => ({ record: getLib().saveFinding(body), library: scanPayload() }),

    'GET /api/find/prompt': ({ q }) => ({ prompt: finder.buildPrompt(getLib().getFinding(q.get('id'))) }),

    'POST /api/find/reply': ({ body }) => {
      const l = getLib();
      const rec = l.getFinding(body.id);
      const cands = finder.parseAiReply(body.text);
      const stat = finder.mergeCandidates(rec, cands);
      rec.aiReplies = [...(Array.isArray(rec.aiReplies) ? rec.aiReplies : []), { at: today(), source: str(body.source) || 'AI', text: String(body.text) }];
      const saved = l.saveFinding(rec);
      return { record: saved, ...stat, library: scanPayload() };
    },

    'POST /api/find/candidate': ({ body }) => {
      const l = getLib();
      const rec = l.getFinding(body.id);
      const c = { ...(body.candidate || {}), status: '待核实', origin: 'manual' };
      if (!str(c.title)) throw httpError(400, '候选书名不能为空');
      const stat = finder.mergeCandidates(rec, [require('./lib/library').normalizeCandidate(c, 'manual')]);
      if (stat.skipped) throw httpError(409, '这部作品已在排除列表里');
      return { record: l.saveFinding(rec), library: scanPayload() };
    },

    'POST /api/find/reject': ({ body }) => {
      const l = getLib();
      const rec = l.getFinding(body.id);
      const c = rec.candidates.find((x) => x.id === body.candidateId);
      if (!c) throw httpError(404, '候选不存在');
      c.status = '已排除';
      c.rejectReason = str(body.reason);
      if (!rec.excluded.some((e) => e.title === c.title && (e.author || '') === c.author)) {
        rec.excluded.push({ title: c.title, author: c.author, reason: c.rejectReason || '核对后不符' });
      }
      return { record: l.saveFinding(rec), library: scanPayload() };
    },

    'POST /api/find/confirm': ({ body }) => {
      const l = getLib();
      if (body.verified !== true) throw httpError(400, '请先亲自核对原站和章节证据，再确认');
      const rec = l.getFinding(body.id);
      const c = rec.candidates.find((x) => x.id === body.candidateId);
      if (!c) throw httpError(404, '候选不存在');
      const evidence = c.evidence.map((e) => [e.clue, e.chapter, e.detail, e.url].filter(Boolean).join('｜')).join('\n');
      const book = l.saveBook({
        title: c.title,
        author: c.author,
        tags: [rec.genre].filter(Boolean),
        sources: c.sources,
        foundVia: rec.recordPath,
        notes: evidence ? `找书证据（已人工核对）：\n${evidence}` : '',
      });
      c.status = '已确认';
      rec.status = '已确认';
      rec.resolvedBookId = book.id;
      return { record: l.saveFinding(rec), book, library: scanPayload() };
    },
  };

  async function handler(req, res) {
    try {
      const host = req.headers.host || '';
      if (allowedHosts && !allowedHosts.includes(host)) throw httpError(403, 'Forbidden host');
      const u = new URL(req.url, 'http://localhost');
      if (u.pathname.startsWith('/api/')) {
        const fn = routes[`${req.method} ${u.pathname}`];
        if (!fn) throw httpError(404, '未知接口');
        if (req.method === 'POST' && req.headers['x-novelreader'] !== '1') throw httpError(403, '缺少请求头');
        let body = {};
        if (req.method === 'POST' && (req.headers['content-type'] || '').includes('application/json')) {
          const raw = (await readBody(req, 20 * 1024 * 1024)).toString('utf8');
          body = raw ? JSON.parse(raw) : {};
        }
        const out = await fn({ req, res, q: u.searchParams, body });
        if (out !== undefined) sendJson(res, out);
        return;
      }
      let rel = decodeURIComponent(u.pathname);
      if (rel === '/') rel = '/index.html';
      const abs = path.join(PUBLIC_DIR, path.normalize(rel));
      if (!abs.startsWith(PUBLIC_DIR) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) throw httpError(404, 'Not found');
      sendBuf(res, fs.readFileSync(abs), MIME[path.extname(abs)] || 'application/octet-stream', { 'Cache-Control': 'no-cache' });
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error(e);
      if (!res.headersSent) sendJson(res, { error: e.message || String(e) }, status);
      else res.end();
    }
  }

  function setPort(port) {
    allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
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

function openWindow(url) {
  if (process.platform !== 'win32') return openExternal(url);
  const browser = findBrowser();
  if (browser) spawn(browser, [`--app=${url}`, '--window-size=1280,860'], { detached: true, stdio: 'ignore' }).unref();
  else openExternal(url);
}

function ping(port) {
  return new Promise((resolve) => {
    const r = http.get({ host: '127.0.0.1', port, path: '/api/ping', timeout: 1500 }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve(d.includes('novelreader')));
    });
    r.on('error', () => resolve(false));
    r.on('timeout', () => { r.destroy(); resolve(false); });
  });
}

function parseArgs(argv) {
  const a = { open: false, port: DEFAULT_PORT };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--open') a.open = true;
    else if (k === '--port') a.port = Number(argv[++i]);
    else if (k === '--data') a.dataDir = argv[++i];
    else if (k === '--library') a.libraryPath = argv[++i];
  }
  return a;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (await ping(args.port)) {
    const url = `http://127.0.0.1:${args.port}/`;
    console.log(`NovelReader 已在运行：${url}`);
    if (args.open) openWindow(url);
    return;
  }
  const app = createApp({ dataDir: args.dataDir, libraryPath: args.libraryPath });
  const server = http.createServer(app.handler);
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `端口 ${args.port} 被其他程序占用，可用 --port 指定其他端口` : e);
    process.exit(1);
  });
  server.listen(args.port, '127.0.0.1', () => {
    const port = server.address().port;
    app.setPort(port);
    const url = `http://127.0.0.1:${port}/`;
    console.log(`NovelReader 已启动：${url}`);
    console.log(`本地数据目录：${app.store.dir}`);
    console.log('关闭这个窗口即可退出阅读器。');
    if (args.open) openWindow(url);
  });
}

if (require.main === module) main();

module.exports = { createApp };
