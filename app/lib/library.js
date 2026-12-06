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
- 所有路径都是相对本文件夹的路径，使用 \`/\` 分隔。

换电脑：\`git clone\` / \`git pull\` 后，在阅读器里选择本文件夹或点「重新扫描」。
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
  const files = { 'README.md': LIB_README, '.gitattributes': LIB_GITATTRIBUTES };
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
}

module.exports = { Library, isLibrary, initLibrary, guessFromFilename, normalizeCandidate, formatOf, normRel };
