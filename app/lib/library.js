'use strict';
// 书库：独立文件夹（可单独做成 Git 仓库），结构见 README。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  stripBom, readJson, writeJson, writeFileAtomic, today, genId, sanitizeFilename, toList, normSources, str,
} = require('./util');
const { decodeText } = require('./txt');

const BOOK_EXTS = ['.txt', '.epub'];
const BOOK_ORDER = ['id', 'title', 'author', 'aliases', 'tags', 'status', 'summary', 'sources', 'file', 'foundVia', 'notes', 'addedAt', 'updatedAt'];
const FIND_ORDER = ['id', 'title', 'status', 'genre', 'platformHints', 'clues', 'evidenceRequired', 'excluded', 'candidates', 'resolvedBookId', 'notes', 'aiReplies', 'createdAt', 'updatedAt'];
const SITE_ORDER = ['id', 'name', 'kind', 'driver', 'homeUrl', 'feedUrl', 'searchUrl', 'rule', 'note'];
const SITE_KINDS = ['正版原站', '资源站', '电子书库', '书评社区'];
const SITE_DRIVERS = ['link', 'opds', 'json', 'html', 'gutendex', 'zongheng', 'jjwxc', 'sfacg', 'wikisource'];

const PRESET_SITES = [
  { id: 'site-gutenberg-zh', name: 'Gutenberg 中文公版', kind: '电子书库', driver: 'gutendex', homeUrl: 'https://www.gutenberg.org/', rule: { languages: 'zh' }, note: '免费中文古典公版电子书，支持站内逛书单与一键下载 EPUB/TXT' },
  { id: 'site-zongheng', name: '纵横中文网', kind: '正版原站', driver: 'zongheng', homeUrl: 'https://www.zongheng.com/', searchUrl: 'https://search.zongheng.com/s?keyword={q}', note: '站内直连搜书，玄幻、武侠、奇幻' },
  { id: 'site-jjwxc', name: '晋江文学城', kind: '正版原站', driver: 'jjwxc', homeUrl: 'https://www.jjwxc.net/', searchUrl: 'https://www.jjwxc.net/search.php?kw={q}&t=1', note: '站内直连搜书，言情、幻想、无限流' },
  { id: 'site-sfacg', name: 'SF轻小说', kind: '正版原站', driver: 'sfacg', homeUrl: 'https://book.sfacg.com/', searchUrl: 'https://s.sfacg.com/?Key={q}&S=1&SS=0', note: '站内直连搜书，轻小说、西幻、二次元' },
  { id: 'site-wikisource', name: '中文维基文库', kind: '电子书库', driver: 'wikisource', homeUrl: 'https://zh.wikisource.org/', searchUrl: 'https://zh.wikisource.org/w/index.php?search={q}', note: '站内直连检索中文公版古典小说与文献' },
  { id: 'site-gutenberg-en', name: 'Gutenberg 英文原著', kind: '电子书库', driver: 'gutendex', homeUrl: 'https://www.gutenberg.org/', rule: { languages: 'en' }, note: '7万+ 公版英文原著，支持站内逛书单与一键下载 EPUB/TXT' },
  { id: 'site-fanqie', name: '番茄小说', kind: '正版原站', driver: 'link', homeUrl: 'https://fanqienovel.com/', searchUrl: 'https://fanqienovel.com/search/{q}', note: '原站有风控限制，暂支持快捷跳转' },
  { id: 'site-qidian', name: '起点中文网', kind: '正版原站', driver: 'link', homeUrl: 'https://www.qidian.com/', searchUrl: 'https://www.qidian.com/so/{q}.html', note: '原站有防爬验证，暂支持快捷跳转' },
];

const toPosix = (p) => p.split(path.sep).join('/');
const formatOf = (f) => (path.extname(f || '').toLowerCase() === '.epub' ? 'epub' : 'txt');

function normRel(p) {
  return toPosix(String(p || '').trim()).replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '');
}

function ordered(obj, order) {
  const out = {};
  for (const k of order) if (obj[k] !== undefined) out[k] = obj[k];
  for (const k of Object.keys(obj)) if (!(k in out) && obj[k] !== undefined) out[k] = obj[k];
  return out;
}

function isLibrary(root) {
  try {
    if (!fs.statSync(root).isDirectory()) return false;
  } catch {
    return false;
  }
  return ['library.json', 'catalog', 'books'].some((n) => fs.existsSync(path.join(root, n)));
}

const LIB_README = `# 我的小说库

这个文件夹是一个独立的小说库，可以单独作为（私有）Git 仓库同步。阅读器只读写这里的书目和正文，
阅读进度、界面设置和缓存保存在阅读器自己的本地数据目录，不会进入本仓库。

- \`books/\`：正文。纯文字用 UTF-8 TXT，排版好的 EPUB 保留原文件。一本书保留一个主版本。
- \`catalog/\`：每本书一个 JSON 书目文件（\`<id>.json\`），记录书名、作者、别名、标签、原站链接和本地正文路径。
- \`to-find/\`：还没确认的小说：剧情线索、AI 候选、证据链接和已排除作品。
- \`sites.json\`：常用正版原站与网络资源站清单（支持 \`{q}\` 一键搜书，随仓库同步）。
- 所有路径都是相对本文件夹的路径，使用 \`/\` 分隔。

换电脑：在阅读器里输入本仓库的远端 Git 地址，一键连接同步即可。
`;

const LIB_GITATTRIBUTES = `*.json text eol=lf
*.md text eol=lf
*.txt text eol=lf
*.epub binary
`;

function initLibrary(root, name) {
  for (const d of ['', 'books', 'catalog', 'to-find']) fs.mkdirSync(path.join(root, d), { recursive: true });
  const metaFile = path.join(root, 'library.json');
  if (!fs.existsSync(metaFile)) {
    writeJson(metaFile, {
      format: 'novel-library',
      version: 1,
      id: 'lib-' + crypto.randomBytes(4).toString('hex'),
      name: name || path.basename(path.resolve(root)),
    });
  }
  const files = { 'README.md': LIB_README, '.gitattributes': LIB_GITATTRIBUTES, 'sites.json': '[]\n' };
  for (const [f, c] of Object.entries(files)) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) writeFileAtomic(p, c);
  }
}

function guessFromFilename(rel) {
  let base = path.posix.basename(rel).replace(/\.(txt|epub)$/i, '').trim();
  let author = '';
  let m = /^《(.+?)》\s*(?:作者[:：]?)?\s*(.*)$/.exec(base);
  if (m) return { title: m[1].trim(), author: m[2].trim() };
  m = /^(.+?)\s*(?:\s[-—_]\s|作者[:：])\s*(.+)$/.exec(base);
  if (m) { base = m[1]; author = m[2]; }
  return { title: base.trim(), author: author.trim() };
}

function normalizeBook(data, catalogPath) {
  const b = {
    ...data,
    id: str(data.id),
    title: str(data.title) || '（未命名）',
    author: str(data.author),
    aliases: toList(data.aliases),
    tags: toList(data.tags),
    sources: normSources(data.sources),
  };
  if (data.file) b.file = normRel(data.file);
  else delete b.file;
  b.catalogPath = catalogPath;
  return b;
}

function normalizeCandidate(c, origin) {
  const ev = Array.isArray(c.evidence) ? c.evidence : c.evidence ? [c.evidence] : [];
  return {
    id: str(c.id) || 'c-' + crypto.randomBytes(3).toString('hex'),
    title: str(c.title || c.name || c['书名']),
    author: str(c.author || c['作者']),
    sources: normSources(c.sources || c.links || c.url || c['链接']),
    evidence: ev.map((e) => (typeof e === 'string' ? { detail: e } : e)).map((e) => {
      const o = {};
      for (const k of ['clue', 'chapter', 'detail', 'url']) if (str(e[k])) o[k] = str(e[k]);
      if (!o.detail && str(e.quote || e.excerpt || e.description)) o.detail = str(e.quote || e.excerpt || e.description);
      return o;
    }).filter((e) => Object.keys(e).length),
    matched: toList(c.matched),
    unmatched: toList(c.unmatched),
    confidence: str(c.confidence),
    note: str(c.note || c.reason),
    status: ['待核实', '已排除', '已确认'].includes(c.status) ? c.status : '待核实',
    ...(c.rejectReason ? { rejectReason: str(c.rejectReason) } : {}),
    origin: c.origin || origin || 'manual',
    addedAt: c.addedAt || today(),
  };
}

function normalizeFinding(data, recPath) {
  const r = {
    ...data,
    id: str(data.id),
    title: str(data.title) || '（未命名线索）',
    status: str(data.status) || '寻找中',
    genre: str(data.genre),
    platformHints: toList(data.platformHints),
    clues: (Array.isArray(data.clues) ? data.clues : []).map((c) =>
      typeof c === 'string' ? { text: c, certainty: '确定' } : { text: str(c.text), certainty: c.certainty === '模糊' ? '模糊' : '确定' }
    ).filter((c) => c.text),
    evidenceRequired: toList(Array.isArray(data.evidenceRequired) ? data.evidenceRequired : String(data.evidenceRequired || '').split('\n')),
    excluded: (Array.isArray(data.excluded) ? data.excluded : []).map((e) =>
      typeof e === 'string' ? { title: e } : { title: str(e.title), author: str(e.author), reason: str(e.reason) }
    ).filter((e) => e.title),
    candidates: (Array.isArray(data.candidates) ? data.candidates : []).map((c) => normalizeCandidate(c)).filter((c) => c.title),
    notes: str(data.notes),
  };
  r.recordPath = recPath;
  return r;
}

class Library {
  constructor(root) {
    this.root = path.resolve(root);
    this.meta = readJson(path.join(this.root, 'library.json'), {});
  }

  get id() {
    return this.meta.id || 'path:' + this.root.toLowerCase();
  }

  resolveRel(rel) {
    const abs = path.resolve(this.root, normRel(rel));
    const base = this.root.endsWith(path.sep) ? this.root : this.root + path.sep;
    if (!abs.startsWith(base)) throw Object.assign(new Error('路径超出书库范围：' + rel), { status: 400 });
    return abs;
  }

  listFiles(dirRel, exts) {
    const out = [];
    const walk = (abs) => {
      let items;
      try { items = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
      for (const it of items) {
        if (it.name.startsWith('.')) continue;
        const p = path.join(abs, it.name);
        if (it.isDirectory()) walk(p);
        else if (exts.includes(path.extname(it.name).toLowerCase())) out.push(toPosix(path.relative(this.root, p)));
      }
    };
    walk(path.join(this.root, dirRel));
    return out.sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }

  _readRecords(dir, errors) {
    const recs = [];
    for (const rel of this.listFiles(dir, ['.json'])) {
      try {
        const data = JSON.parse(stripBom(fs.readFileSync(path.join(this.root, rel), 'utf8')));
        if (!data || typeof data !== 'object' || !data.id) { errors.push(`${rel}：缺少 id，已跳过`); continue; }
        recs.push({ rel, data });
      } catch (e) {
        errors.push(`${rel}：JSON 解析失败（${e.message}）`);
      }
    }
    return recs;
  }

  scan() {
    const errors = [];
    const seen = new Map();
    const books = [];
    for (const { rel, data } of this._readRecords('catalog', errors)) {
      if (seen.has(data.id)) { errors.push(`${rel}：id「${data.id}」与 ${seen.get(data.id)} 重复，已跳过`); continue; }
      seen.set(data.id, rel);
      const b = normalizeBook(data, rel);
      b.key = b.id;
      books.push(b);
    }
    const files = this.listFiles('books', BOOK_EXTS);
    const referenced = new Set();
    for (const b of books) {
      if (!b.file) continue;
      referenced.add(b.file.toLowerCase());
      b.format = formatOf(b.file);
      try { b.fileExists = fs.existsSync(this.resolveRel(b.file)); } catch { b.fileExists = false; }
      if (!b.fileExists) errors.push(`《${b.title}》的正文不存在：${b.file}`);
    }
    for (const f of files) {
      if (referenced.has(f.toLowerCase())) continue;
      const g = guessFromFilename(f);
      books.push({
        key: 'file:' + f, id: null, title: g.title, author: g.author, aliases: [], tags: [], sources: [],
        file: f, fileExists: true, format: formatOf(f), uncataloged: true,
      });
    }
    return {
      root: this.root,
      libraryId: this.id,
      name: this.meta.name || path.basename(this.root),
      books,
      findings: this.listFindings(errors),
      sites: this.listSites(errors),
      errors,
    };
  }

  _catalogIndex() {
    const map = new Map();
    for (const { rel, data } of this._readRecords('catalog', [])) if (!map.has(data.id)) map.set(data.id, { rel, data });
    return map;
  }

  getBook(id) {
    const hit = this._catalogIndex().get(id);
    return hit ? normalizeBook(hit.data, hit.rel) : null;
  }

  saveBook(input) {
    const index = this._catalogIndex();
    let id = str(input.id);
    const hit = id ? index.get(id) : null;
    if (!id) do { id = genId('bk'); } while (index.has(id));
    const rel = hit ? hit.rel : `catalog/${id}.json`;
    const prev = hit ? hit.data : {};
    const title = str(input.title ?? prev.title);
    if (!title) throw Object.assign(new Error('书名不能为空'), { status: 400 });
    const merged = { ...prev, ...input };
    const book = {
      ...merged,
      id,
      title,
      author: str(merged.author),
      aliases: toList(merged.aliases),
      tags: toList(merged.tags),
      status: str(merged.status) || undefined,
      summary: str(merged.summary) || undefined,
      sources: normSources(merged.sources),
      file: merged.file ? normRel(merged.file) : undefined,
      foundVia: str(merged.foundVia) || undefined,
      notes: str(merged.notes) || undefined,
      addedAt: prev.addedAt || today(),
      updatedAt: today(),
    };
    for (const k of ['key', 'catalogPath', 'fileExists', 'format', 'uncataloged', 'fromKey']) delete book[k];
    if (book.file) this.resolveRel(book.file);
    writeJson(path.join(this.root, rel), ordered(book, BOOK_ORDER));
    return normalizeBook(book, rel);
  }

  /** 把上传的正文存进 books/：TXT 统一转为 UTF-8，EPUB 原样保留。 */
  importFile(id, filename, buf, replace) {
    const book = this.getBook(id);
    if (!book) throw Object.assign(new Error('书目不存在：' + id), { status: 404 });
    const ext = path.extname(filename || '').toLowerCase();
    if (!BOOK_EXTS.includes(ext)) throw Object.assign(new Error('只支持 .txt 和 .epub'), { status: 400 });
    const oldAbs = book.file ? this.resolveRel(book.file) : null;
    const hasOld = oldAbs && fs.existsSync(oldAbs);
    if (hasOld && !replace) throw Object.assign(new Error('这本书已有正文，确认替换后再导入'), { status: 409 });
    const base = sanitizeFilename(book.author ? `${book.title} - ${book.author}` : book.title);
    let rel = `books/${base}${ext}`;
    for (let n = 2; ; n++) {
      const abs = this.resolveRel(rel);
      if (!fs.existsSync(abs) || (oldAbs && abs.toLowerCase() === oldAbs.toLowerCase())) break;
      rel = `books/${base} (${n})${ext}`;
    }
    let data = buf;
    if (ext === '.txt') {
      const text = decodeText(buf).text.replace(/\r\n?/g, '\n');
      data = Buffer.from(text, 'utf8');
    }
    const abs = this.resolveRel(rel);
    writeFileAtomic(abs, data);
    if (hasOld && oldAbs.toLowerCase() !== abs.toLowerCase()) fs.unlinkSync(oldAbs);
    return this.saveBook({ id, file: rel });
  }

  listFindings(errors = []) {
    return this._readRecords('to-find', errors).map(({ rel, data }) => normalizeFinding(data, rel));
  }

  getFinding(id) {
    const r = this.listFindings().find((x) => x.id === id);
    if (!r) throw Object.assign(new Error('待找记录不存在：' + id), { status: 404 });
    return r;
  }

  saveFinding(input) {
    const all = this.listFindings();
    let id = str(input.id);
    const prev = id ? all.find((x) => x.id === id) : null;
    if (!id) do { id = genId('q'); } while (all.some((x) => x.id === id));
    const rel = prev ? prev.recordPath : `to-find/${id}.json`;
    const rec = normalizeFinding({ ...(prev || {}), ...input, id }, rel);
    rec.createdAt = (prev && prev.createdAt) || today();
    rec.updatedAt = today();
    if (rec.status !== '已确认' && rec.status !== '放弃') {
      rec.status = rec.candidates.some((c) => c.status === '待核实') ? '有候选' : '寻找中';
    }
    if (!rec.resolvedBookId) delete rec.resolvedBookId;
    const out = { ...rec };
    delete out.recordPath;
    if (!out.notes) delete out.notes;
    writeJson(path.join(this.root, rel), ordered(out, FIND_ORDER));
    return rec;
  }

  _normalizeSite(s) {
    if (!s || typeof s !== 'object') return null;
    const name = str(s.name);
    const driver = SITE_DRIVERS.includes(s.driver) ? s.driver : 'link';
    const homeUrl = str(s.homeUrl || s.url);
    const feedUrl = str(s.feedUrl);
    const searchUrl = str(s.searchUrl);
    if (!name) return null;
    if (driver === 'link' && !homeUrl && !searchUrl) return null;
    if (driver === 'opds' && !feedUrl && !homeUrl && !searchUrl) return null;
    const out = {
      id: str(s.id) || 'site-' + crypto.randomBytes(3).toString('hex'),
      name,
      kind: SITE_KINDS.includes(s.kind) ? s.kind : (driver === 'opds' || driver === 'gutendex' ? '电子书库' : '资源站'),
      driver,
    };
    if (homeUrl) out.homeUrl = homeUrl;
    if (feedUrl) out.feedUrl = feedUrl;
    if (searchUrl) out.searchUrl = searchUrl;
    if (s.rule && typeof s.rule === 'object' && Object.keys(s.rule).length) out.rule = s.rule;
    const note = str(s.note);
    if (note) out.note = note;
    return ordered(out, SITE_ORDER);
  }

  listSites(errors = []) {
    const file = path.join(this.root, 'sites.json');
    if (!fs.existsSync(file)) return [];
    try {
      const raw = JSON.parse(stripBom(fs.readFileSync(file, 'utf8')));
      const list = Array.isArray(raw) ? raw : Array.isArray(raw && raw.sites) ? raw.sites : [];
      return list.map((s) => this._normalizeSite(s)).filter(Boolean);
    } catch (e) {
      errors.push(`sites.json：JSON 解析失败（${e.message}）`);
      return [];
    }
  }

  _writeSites(list) {
    writeJson(path.join(this.root, 'sites.json'), list.map((s) => ordered(s, SITE_ORDER)));
  }

  saveSite(input) {
    const list = this.listSites();
    const id = str(input && input.id);
    const name = str(input && input.name);
    const driver = SITE_DRIVERS.includes(input && input.driver) ? input.driver : 'link';
    const homeUrl = str(input && input.homeUrl);
    const feedUrl = str(input && input.feedUrl);
    const searchUrl = str(input && input.searchUrl);
    if (!name) throw Object.assign(new Error('站点名称不能为空'), { status: 400 });
    if (driver === 'link' && !homeUrl && !searchUrl) throw Object.assign(new Error('首页链接和搜索链接至少填写一个'), { status: 400 });
    if (driver === 'opds' && !feedUrl && !homeUrl && !searchUrl) throw Object.assign(new Error('OPDS 书源需要填写 Feed 地址'), { status: 400 });
    if ((driver === 'json' || driver === 'html') && !searchUrl && !feedUrl) throw Object.assign(new Error('自定义书源需要填写搜索接口或书单 Feed 地址'), { status: 400 });
    for (const u of [homeUrl, feedUrl, searchUrl].filter(Boolean)) {
      if (!/^https?:\/\//i.test(u)) throw Object.assign(new Error('站点链接必须以 http:// 或 https:// 开头'), { status: 400 });
    }
    const idx = id ? list.findIndex((x) => x.id === id) : -1;
    const prev = idx >= 0 ? list[idx] : {};
    const merged = { ...prev, ...input, driver, id: idx >= 0 ? prev.id : (id || genId('site')) };
    if (input && input.rule === null) delete merged.rule;
    const site = this._normalizeSite(merged);
    if (idx >= 0) list[idx] = site;
    else list.push(site);
    this._writeSites(list);
    return site;
  }

  deleteSite(id) {
    const list = this.listSites();
    const next = list.filter((x) => x.id !== id);
    if (next.length === list.length) throw Object.assign(new Error('资源站不存在：' + id), { status: 404 });
    this._writeSites(next);
    return next;
  }

  importPresetSites() {
    const list = this.listSites();
    let added = 0;
    let upgraded = 0;
    for (const p of PRESET_SITES) {
      const hit = list.find((s) => s.name.toLowerCase() === p.name.toLowerCase());
      if (hit) {
        if ((!hit.driver || hit.driver === 'link') && p.driver !== 'link') {
          Object.assign(hit, this._normalizeSite({ ...hit, driver: p.driver, rule: p.rule || hit.rule, note: p.note }));
          upgraded++;
        }
        continue;
      }
      list.push(this._normalizeSite(p));
      added++;
    }
    if (added > 0 || upgraded > 0) this._writeSites(list);
    return { added, upgraded, sites: list };
  }

  importSitesJson(raw) {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed && parsed.sites) ? parsed.sites : (parsed && typeof parsed === 'object' ? [parsed] : null);
    if (!arr) throw Object.assign(new Error('书源 JSON 必须是对象或数组'), { status: 400 });
    const list = this.listSites();
    let added = 0;
    for (const item of arr) {
      const s = this._normalizeSite(item);
      if (!s) continue;
      const idx = list.findIndex((x) => x.id === s.id || x.name.toLowerCase() === s.name.toLowerCase());
      if (idx >= 0) list[idx] = s;
      else { list.push(s); added++; }
    }
    this._writeSites(list);
    return { added, total: arr.length, sites: list };
  }
}

module.exports = { Library, isLibrary, initLibrary, guessFromFilename, normalizeCandidate, formatOf, normRel, PRESET_SITES, SITE_KINDS, SITE_DRIVERS };
