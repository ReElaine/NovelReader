'use strict';
// 书库：独立文件夹（可单独做成 Git 仓库），结构见 README。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  stripBom, readJson, writeJson, writeFileAtomic, today, genId, sanitizeFilename, toList, normSources, str,
} = require('./util');
const { decodeText, splitChapters, isHeading } = require('./txt');
const { parseEpub } = require('./epub');
const legado = require('./legado');

const BOOK_EXTS = ['.txt', '.epub'];
const COVER_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp'];
const MIME_TO_COVER_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
};
const BOOK_ORDER = ['id', 'title', 'author', 'aliases', 'tags', 'status', 'wordCount', 'lastChapter', 'summary', 'cover', 'coverUrl', 'sources', 'file', 'foundVia', 'notes', 'addedAt', 'updatedAt'];
const FIND_ORDER = ['id', 'title', 'status', 'genre', 'platformHints', 'clues', 'evidenceRequired', 'excluded', 'candidates', 'resolvedBookId', 'notes', 'aiReplies', 'createdAt', 'updatedAt'];
const SITE_ORDER = ['id', 'name', 'kind', 'group', 'driver', 'hasScript', 'homeUrl', 'feedUrl', 'searchUrl', 'rule', 'note'];
const SITE_KINDS = ['正版原站', '资源站', '电子书库', '书评社区'];
const SITE_DRIVERS = ['link', 'opds', 'json', 'html', 'legado'];
const HAS_ERR_COMMENT_RE = /\/\/\s*Error:|"error:|\berror\s*:\s*org\.mozilla/i;

function siteUrlKey(s) {
  return str((s && s.rule && s.rule.bookSourceUrl) || (s && s.homeUrl)).toLowerCase();
}

function splitSiteGroups(raw) {
  return str(raw).split(/[,，;；]/).map((x) => x.trim()).filter(Boolean);
}

function disambiguateSiteName(baseName, rawUrl, usedNamesLower) {
  const base = str(baseName) || '未命名书源';
  if (!usedNamesLower.has(base.toLowerCase())) return base;
  const u = str(rawUrl);
  const hashIdx = u.indexOf('#');
  if (hashIdx >= 0) {
    const tag = u.slice(hashIdx + 1).trim();
    if (tag && tag.length <= 16 && !/\s/.test(tag)) {
      const cand = `${base} · ${tag}`;
      if (!usedNamesLower.has(cand.toLowerCase())) return cand;
    }
  }
  try {
    const host = new URL(u).hostname.replace(/^www\./i, '');
    if (host && host.length <= 28) {
      const cand = `${base} (${host})`;
      if (!usedNamesLower.has(cand.toLowerCase())) return cand;
    }
  } catch { /* ignore invalid URL */ }
  for (let n = 2; n < 999; n++) {
    const cand = `${base} (${n})`;
    if (!usedNamesLower.has(cand.toLowerCase())) return cand;
  }
  return `${base} (${crypto.randomBytes(2).toString('hex')})`;
}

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
- \`covers/\`：小说封面图片（与书目绑定，随仓库同步，离线可读）。
- \`catalog/\`：每本书一个 JSON 书目文件（\`<id>.json\`），记录书名、作者、封面、简介、状态、字数、标签、原站链接和本地正文路径。
- \`to-find/\`：还没确认的小说：剧情线索、AI 候选、证据链接和已排除作品。
- \`sites.json\`：常用正版原站与网络资源站清单（支持 \`{q}\` 一键搜书，随仓库同步）。
- 所有路径都是相对本文件夹的路径，使用 \`/\` 分隔。

换电脑：在阅读器里输入本仓库的远端 Git 地址，一键连接同步即可。
`;

const LIB_GITATTRIBUTES = `*.json text eol=lf
*.md text eol=lf
*.txt text eol=lf
*.epub binary
*.jpg binary
*.jpeg binary
*.png binary
*.webp binary
*.gif binary
*.avif binary
*.bmp binary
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

const NOISE_BRACKET = /[(（【\[][^()（）【】\[\]]*(?:精校|校对|全本|完本|完结|无错|未删节|完整版|珍藏版|精排|TXT|EPUB|实体版|番外|下载)[^()（）【】\[\]]*[)）】\]]/gi;

function cleanBookName(s) {
  return String(s || '').replace(NOISE_BRACKET, ' ').replace(/\s+/g, ' ').trim();
}

function guessFromFilename(rel) {
  let base = path.posix.basename(String(rel || '').replace(/\\/g, '/')).replace(/\.(txt|epub)$/i, '').trim();
  let author = '';
  // 先抽出括号里的「作者：xxx」
  const parenAuthor = /[（(【\[]\s*作者[:：]\s*([^)）】\]]+?)\s*[)）】\]]/.exec(base);
  if (parenAuthor) {
    author = parenAuthor[1].trim();
    base = (base.slice(0, parenAuthor.index) + ' ' + base.slice(parenAuthor.index + parenAuthor[0].length)).trim();
  }
  base = cleanBookName(base);
  let m = /^《(.+?)》\s*(?:作者[:：]?)?\s*(.*)$/.exec(base);
  if (m) return { title: cleanBookName(m[1]), author: cleanBookName(m[2]) || author };
  m = /^(.+?)\s*(?:\s[-—_]\s|作者[:：]|\s+by\s+)\s*(.+)$/i.exec(base);
  if (m) return { title: cleanBookName(m[1]), author: cleanBookName(m[2]) || author };
  return { title: base.trim() || '未命名', author: author.trim() };
}

function extractTxtMeta(text, filename) {
  const g = guessFromFilename(filename);
  const lines = String(text || '').split(/\r\n|\r|\n/).slice(0, 45);
  let author = g.author;
  let summary = '';
  let inSummary = false;
  const sumLines = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
    if (!line) {
      if (inSummary && sumLines.length) break;
      continue;
    }
    if (isHeading(line)) break;
    if (!author) {
      const am = /^(?:【?作者】?|著|文)\s*[:：]?\s*([^\s，。；！？、/|]{1,24})$/.exec(line);
      if (am && !/^(?:简介|文案|目录|内容简介)$/.test(am[1])) {
        author = am[1].replace(/^[:：\s]+/, '').trim();
        continue;
      }
    }
    const sm = /^(?:【?(?:内容简介|简介|文案|作品简介)】?)\s*[:：]?\s*(.*)$/.exec(line);
    if (sm) {
      inSummary = true;
      if (sm[1].trim()) sumLines.push(sm[1].trim());
      continue;
    }
    if (inSummary) {
      if (sumLines.length >= 4 || sumLines.join('\n').length >= 260) break;
      sumLines.push(line);
    }
  }
  if (sumLines.length) summary = sumLines.join('\n').slice(0, 320);
  return { title: g.title, author, summary };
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
  const cu = str(data.coverUrl);
  if (cu && /^https?:\/\//i.test(cu)) b.coverUrl = cu;
  else delete b.coverUrl;
  if (data.cover) b.cover = normRel(data.cover);
  else delete b.cover;
  if (str(data.wordCount)) b.wordCount = str(data.wordCount);
  else delete b.wordCount;
  if (str(data.lastChapter)) b.lastChapter = str(data.lastChapter);
  else delete b.lastChapter;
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
    const raw = String(rel || '');
    if (raw.includes('\0')) throw Object.assign(new Error('无效路径'), { status: 400 });
    const abs = path.resolve(this.root, normRel(raw));
    const cmp = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const base = this.root.endsWith(path.sep) ? this.root : this.root + path.sep;
    if (!cmp(abs).startsWith(cmp(base))) throw Object.assign(new Error('路径超出书库范围：' + rel), { status: 400 });
    if (fs.existsSync(this.root)) {
      const rootReal = fs.realpathSync(this.root);
      const rootRealBase = rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep;
      let cur = abs;
      while (!fs.existsSync(cur)) {
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
      }
      if (fs.existsSync(cur)) {
        const realCur = fs.realpathSync(cur);
        if (cmp(realCur) !== cmp(rootReal) && !cmp(realCur).startsWith(cmp(rootRealBase))) {
          throw Object.assign(new Error('路径符号链接超出书库范围：' + rel), { status: 400 });
        }
      }
    }
    return abs;
  }

  resolveInSubdir(rel, subDir, exts = null) {
    const abs = this.resolveRel(rel);
    const sub = path.resolve(this.root, subDir);
    const prefix = sub.endsWith(path.sep) ? sub : sub + path.sep;
    const cmp = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    if (!cmp(abs).startsWith(cmp(prefix))) {
      throw Object.assign(new Error(`路径必须位于 ${subDir}/ 目录下：${rel}`), { status: 400 });
    }
    if (Array.isArray(exts) && exts.length) {
      const ext = path.extname(abs).toLowerCase();
      if (!exts.includes(ext)) {
        throw Object.assign(new Error(`不支持的文件类型（仅允许 ${exts.join(' / ')}）：${rel}`), { status: 400 });
      }
    }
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
    this.meta = readJson(path.join(this.root, 'library.json'), this.meta || {});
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
      if (b.cover) {
        try { b.coverExists = fs.existsSync(this.resolveRel(b.cover)); } catch { b.coverExists = false; }
      }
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
    if (id && !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) {
      throw Object.assign(new Error('无效的书目 id（仅允许字母、数字、下划线与连字符）'), { status: 400 });
    }
    const hit = id ? index.get(id) : null;
    if (!id) do { id = genId('bk'); } while (index.has(id));
    const rel = hit ? hit.rel : `catalog/${id}.json`;
    const targetAbs = this.resolveInSubdir(rel, 'catalog', ['.json']);
    const prev = hit ? hit.data : {};
    const title = str(input.title ?? prev.title);
    if (!title) throw Object.assign(new Error('书名不能为空'), { status: 400 });
    const merged = { ...prev, ...input };
    let nextSources = merged.sources;
    if (input.sources !== undefined && Array.isArray(prev.sources)) {
      const prevByUrl = new Map(prev.sources.filter((x) => x && x.url).map((x) => [str(x.url), x]));
      const rawArr = Array.isArray(merged.sources) ? merged.sources : merged.sources ? [merged.sources] : [];
      nextSources = rawArr.map((item) => {
        const entry = typeof item === 'string' ? { url: item } : (item && typeof item === 'object' ? { ...item } : null);
        if (!entry) return entry;
        const old = prevByUrl.get(str(entry.url || entry.link));
        if (old) {
          if (!str(entry.sourceId) && str(old.sourceId)) entry.sourceId = str(old.sourceId);
          if ((!Array.isArray(entry.downloads) || !entry.downloads.length) && Array.isArray(old.downloads) && old.downloads.length) {
            entry.downloads = old.downloads;
          }
        }
        return entry;
      });
    }
    const book = {
      ...merged,
      id,
      title,
      author: str(merged.author),
      aliases: toList(merged.aliases),
      tags: toList(merged.tags),
      status: str(merged.status) || undefined,
      wordCount: str(merged.wordCount) || undefined,
      lastChapter: str(merged.lastChapter) || undefined,
      summary: str(merged.summary) || undefined,
      cover: merged.cover ? normRel(merged.cover) : undefined,
      coverUrl: (str(merged.coverUrl) && /^https?:\/\//i.test(str(merged.coverUrl))) ? str(merged.coverUrl) : undefined,
      sources: normSources(nextSources),
      file: merged.file ? normRel(merged.file) : undefined,
      foundVia: str(merged.foundVia) || undefined,
      notes: str(merged.notes) || undefined,
      addedAt: prev.addedAt || today(),
      updatedAt: today(),
    };
    for (const k of ['key', 'catalogPath', 'fileExists', 'coverExists', 'format', 'uncataloged', 'fromKey', 'canReadOnline', 'onlineSourceId', 'onlineSourceName', 'onlineBookUrl', 'directDownloads']) delete book[k];
    if (book.file) this.resolveInSubdir(book.file, 'books', BOOK_EXTS);
    if (book.cover) this.resolveInSubdir(book.cover, 'covers', COVER_EXTS);
    writeJson(targetAbs, ordered(book, BOOK_ORDER));
    return normalizeBook(book, rel);
  }

  _deleteCoverFile(rel) {
    if (!rel) return false;
    const abs = this.resolveRel(rel);
    const coversDir = path.resolve(this.root, 'covers');
    const prefix = coversDir.endsWith(path.sep) ? coversDir : coversDir + path.sep;
    const cmp = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const ext = path.extname(abs).toLowerCase();
    if (!cmp(abs).startsWith(cmp(prefix)) || !COVER_EXTS.includes(ext)) return false;
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return false;
    fs.unlinkSync(abs);
    return true;
  }

  /** 将封面图片保存到 covers/<id>.<ext> 并绑定到书目（不管是否有本地正文都保存）。 */
  saveCover(id, buf, mime) {
    const book = this.getBook(id);
    if (!book) throw Object.assign(new Error('书目不存在：' + id), { status: 404 });
    if (!Buffer.isBuffer(buf) || !buf.length) throw Object.assign(new Error('封面内容为空'), { status: 400 });
    if (buf.length > 5 * 1024 * 1024) throw Object.assign(new Error('封面图片不能超过 5 MB'), { status: 413 });
    const ext = MIME_TO_COVER_EXT[String(mime || '').toLowerCase()];
    if (!ext) throw Object.assign(new Error('不支持的封面图片格式：' + mime), { status: 415 });
    const rel = `covers/${sanitizeFilename(id)}${ext}`;
    const abs = this.resolveRel(rel);
    writeFileAtomic(abs, buf);
    if (book.cover && normRel(book.cover).toLowerCase() !== rel.toLowerCase()) {
      const oldRel = normRel(book.cover);
      const index = this._catalogIndex();
      let shared = false;
      for (const [otherId, other] of index.entries()) {
        if (otherId !== id && other.data && other.data.cover && normRel(other.data.cover).toLowerCase() === oldRel.toLowerCase()) {
          shared = true;
          break;
        }
      }
      if (!shared) {
        try { this._deleteCoverFile(oldRel); } catch { /* ignore old cover cleanup */ }
      }
    }
    return this.saveBook({ id, cover: rel });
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
    const abs = this.resolveInSubdir(rel, 'books', BOOK_EXTS);
    writeFileAtomic(abs, data);
    const cmp = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    if (hasOld && cmp(oldAbs) !== cmp(abs)) {
      const booksPrefix = path.resolve(this.root, 'books') + path.sep;
      const inBooks = cmp(oldAbs).startsWith(cmp(booksPrefix)) && BOOK_EXTS.includes(path.extname(oldAbs).toLowerCase());
      let shared = false;
      if (inBooks) {
        for (const [otherId, entry] of this._catalogIndex().entries()) {
          if (otherId === id || !entry.data || !entry.data.file) continue;
          try {
            if (cmp(this.resolveRel(entry.data.file)) === cmp(oldAbs)) { shared = true; break; }
          } catch { /* ignore */ }
        }
      }
      if (inBooks && !shared) {
        try { fs.unlinkSync(oldAbs); } catch { /* ignore */ }
      }
    }
    return this.saveBook({ id, file: rel });
  }

  _deleteBookFile(rel, { requireExists = false } = {}) {
    const abs = this.resolveRel(rel);
    const booksDir = path.resolve(this.root, 'books');
    const prefix = booksDir.endsWith(path.sep) ? booksDir : booksDir + path.sep;
    const cmp = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const ext = path.extname(abs).toLowerCase();
    if (!cmp(abs).startsWith(cmp(prefix)) || !BOOK_EXTS.includes(ext)) {
      throw Object.assign(new Error('只能删除 books/ 目录下的 .txt / .epub 正文文件'), { status: 400 });
    }
    if (!fs.existsSync(abs)) {
      if (requireExists) throw Object.assign(new Error('本地正文文件不存在：' + rel), { status: 404 });
      return { fileDeleted: false, absDeleted: null };
    }
    if (!fs.statSync(abs).isFile()) {
      throw Object.assign(new Error('目标路径不是文件：' + rel), { status: 400 });
    }
    fs.unlinkSync(abs);
    return { fileDeleted: true, absDeleted: abs };
  }

  /** 从书库删除书目（及其独占的本地正文）或未编目正文文件。 */
  deleteBook({ id, key } = {}) {
    const rawId = str(id);
    const rawKey = str(key);
    if (!rawId && !rawKey) throw Object.assign(new Error('缺少要删除的书籍标识'), { status: 400 });

    const cmp = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const index = this._catalogIndex();

    const removeCataloged = (bookId) => {
      const hit = index.get(bookId);
      if (!hit) throw Object.assign(new Error('书目不存在：' + bookId), { status: 404 });
      const catAbs = this.resolveRel(hit.rel);
      const catDir = path.resolve(this.root, 'catalog');
      const catPrefix = catDir.endsWith(path.sep) ? catDir : catDir + path.sep;
      if (!cmp(catAbs).startsWith(cmp(catPrefix)) || !catAbs.toLowerCase().endsWith('.json')) {
        throw Object.assign(new Error('无效的书目文件路径：' + hit.rel), { status: 400 });
      }
      const fileRel = hit.data && hit.data.file ? normRel(hit.data.file) : '';
      let fileDeleted = false;
      let absDeleted = null;
      if (fileRel) {
        let shared = false;
        for (const [otherId, other] of index.entries()) {
          if (otherId !== bookId && other.data && other.data.file && normRel(other.data.file).toLowerCase() === fileRel.toLowerCase()) {
            shared = true;
            break;
          }
        }
        if (!shared) {
          ({ fileDeleted, absDeleted } = this._deleteBookFile(fileRel, { requireExists: false }));
        }
      }
      const coverRel = hit.data && hit.data.cover ? normRel(hit.data.cover) : '';
      if (coverRel) {
        let coverShared = false;
        for (const [otherId, other] of index.entries()) {
          if (otherId !== bookId && other.data && other.data.cover && normRel(other.data.cover).toLowerCase() === coverRel.toLowerCase()) {
            coverShared = true;
            break;
          }
        }
        if (!coverShared) {
          try { this._deleteCoverFile(coverRel); } catch { /* ignore cover cleanup */ }
        }
      }
      if (fs.existsSync(catAbs)) fs.unlinkSync(catAbs);
      return {
        deleted: true,
        id: bookId,
        key: bookId,
        title: str(hit.data && hit.data.title) || bookId,
        file: fileRel,
        fileDeleted,
        absDeleted,
      };
    };

    if (rawId || !rawKey.startsWith('file:')) {
      return removeCataloged(rawId || rawKey);
    }

    const rel = normRel(rawKey.slice(5));
    // 先校验路径落在 books/ 且扩展名合法，再检查是否已有 catalog 引用
    const abs = this.resolveRel(rel);
    const booksDir = path.resolve(this.root, 'books');
    const prefix = booksDir.endsWith(path.sep) ? booksDir : booksDir + path.sep;
    if (!cmp(abs).startsWith(cmp(prefix)) || !BOOK_EXTS.includes(path.extname(abs).toLowerCase())) {
      throw Object.assign(new Error('只能删除 books/ 目录下的 .txt / .epub 正文文件'), { status: 400 });
    }
    for (const [cid, entry] of index.entries()) {
      if (entry.data && entry.data.file && normRel(entry.data.file).toLowerCase() === rel.toLowerCase()) {
        return removeCataloged(cid);
      }
    }
    const { fileDeleted, absDeleted } = this._deleteBookFile(rel, { requireExists: true });
    return {
      deleted: true,
      id: null,
      key: rawKey,
      title: guessFromFilename(rel).title,
      file: rel,
      fileDeleted,
      absDeleted,
    };
  }

  /** 一步导入独立 TXT / EPUB：自动探测书名、作者、简介、编码，建/更书目并把正文存进 books/。 */
  importStandaloneBook({ filename, buf, title, author, tags, status, summary, onDuplicate = 'replace' }) {
    const ext = path.extname(filename || '').toLowerCase();
    if (!BOOK_EXTS.includes(ext)) throw Object.assign(new Error('只支持导入 .txt 和 .epub 文件'), { status: 400 });
    if (!Buffer.isBuffer(buf) || !buf.length) throw Object.assign(new Error('文件内容为空'), { status: 400 });

    let meta = guessFromFilename(filename);
    let chapterCount = 0;
    let sourceEncoding = '';
    if (ext === '.txt') {
      const dec = decodeText(buf);
      sourceEncoding = dec.encoding;
      const normalized = dec.text.replace(/\r\n?/g, '\n');
      meta = extractTxtMeta(normalized, filename);
      chapterCount = splitChapters(normalized.split('\n')).units.length;
    } else {
      const parsed = parseEpub(buf);
      chapterCount = parsed.units.length;
      if (parsed.title) meta.title = parsed.title;
      if (parsed.author) meta.author = parsed.author;
    }

    const finalTitle = str(title) || meta.title || '未命名';
    const finalAuthor = str(author) || meta.author || '';
    const finalSummary = str(summary) || meta.summary || '';
    const tagList = toList(tags);

    const existingList = this.scan().books.filter((b) => b.id);
    const norm = (s) => str(s).replace(/\s+/g, '').toLowerCase();
    const existing = existingList.find((b) =>
      norm(b.title) === norm(finalTitle) && (!finalAuthor || !b.author || norm(b.author) === norm(finalAuthor))
    );

    if (existing && onDuplicate === 'skip') {
      return { book: existing, skipped: true, replaced: false, chapterCount, sourceEncoding };
    }

    let book;
    let replaced = false;
    if (existing && onDuplicate === 'replace') {
      const mergedTags = [...new Set([...(existing.tags || []), ...tagList])];
      this.saveBook({
        id: existing.id,
        author: existing.author || finalAuthor,
        tags: mergedTags,
        status: existing.status || str(status) || undefined,
        summary: existing.summary || finalSummary || undefined,
      });
      book = this.importFile(existing.id, filename, buf, true);
      replaced = true;
    } else {
      const created = this.saveBook({
        title: finalTitle,
        author: finalAuthor,
        tags: tagList,
        status: str(status) || undefined,
        summary: finalSummary || undefined,
      });
      book = this.importFile(created.id, filename, buf, false);
    }

    return { book, skipped: false, replaced, chapterCount, sourceEncoding };
  }

  listFindings(errors = []) {
    return this._readRecords('to-find', errors).map(({ rel, data }) => normalizeFinding(data, rel));
  }

  getFinding(id) {
    const r = this.listFindings().find((x) => x.id === id);
    if (!r) throw Object.assign(new Error('待找记录不存在：' + id), { status: 404 });
    return r;
  }

  deleteFinding(id) {
    const rec = this.getFinding(id);
    const abs = this.resolveInSubdir(rec.recordPath, 'to-find', ['.json']);
    if (fs.existsSync(abs)) fs.unlinkSync(abs);
    return { id: rec.id, title: rec.title, recordPath: rec.recordPath };
  }

  saveFinding(input) {
    const all = this.listFindings();
    let id = str(input.id);
    if (id && !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) {
      throw Object.assign(new Error('无效的待找记录 id（仅允许字母、数字、下划线与连字符）'), { status: 400 });
    }
    const prev = id ? all.find((x) => x.id === id) : null;
    if (!id) do { id = genId('q'); } while (all.some((x) => x.id === id));
    const rel = prev ? prev.recordPath : `to-find/${id}.json`;
    const targetAbs = this.resolveInSubdir(rel, 'to-find', ['.json']);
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
    writeJson(targetAbs, ordered(out, FIND_ORDER));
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
      kind: SITE_KINDS.includes(s.kind) ? s.kind : (driver === 'opds' ? '电子书库' : '资源站'),
      driver,
    };
    const group = str(s.group);
    if (group) out.group = group;
    if (homeUrl) out.homeUrl = homeUrl;
    if (feedUrl) out.feedUrl = feedUrl;
    if (searchUrl) out.searchUrl = searchUrl;
    if (s.rule && typeof s.rule === 'object' && Object.keys(s.rule).length) out.rule = s.rule;
    if (s.hasScript === true || (driver === 'legado' && legado.sourceHasScript(out))) out.hasScript = true;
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
    if (driver === 'legado' && !homeUrl) throw Object.assign(new Error('Legado 书源需要填写站点根地址（bookSourceUrl）'), { status: 400 });
    const urlsToCheck = driver === 'legado' ? [homeUrl, feedUrl].filter(Boolean) : [homeUrl, feedUrl, searchUrl].filter(Boolean);
    for (const u of urlsToCheck) {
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

  deleteSites(ids) {
    const drop = new Set((Array.isArray(ids) ? ids : []).map((x) => str(x)).filter(Boolean));
    const list = this.listSites();
    if (!drop.size) return { removed: 0, sites: list };
    const next = list.filter((x) => !drop.has(x.id));
    const removed = list.length - next.length;
    if (removed > 0) this._writeSites(next);
    return { removed, sites: next };
  }

  patchSiteExplore(id, { exploreUrl, ruleExplore } = {}) {
    const list = this.listSites();
    const idx = list.findIndex((x) => x.id === id);
    if (idx < 0) throw Object.assign(new Error('未找到对应的书源'), { status: 404 });
    const cur = list[idx];
    if (cur.driver !== 'legado' || !cur.rule) {
      throw Object.assign(new Error('仅 Legado 书源支持写入发现分类规则'), { status: 400 });
    }
    const nextRule = { ...cur.rule };
    if (typeof exploreUrl === 'string' && exploreUrl.trim()) {
      nextRule.exploreUrl = exploreUrl.trim();
    }
    if (ruleExplore && typeof ruleExplore === 'object' && Object.values(ruleExplore).some((v) => str(v))) {
      nextRule.ruleExplore = { ...ruleExplore };
    }
    const hasScript = !!(cur.hasScript || legado.sourceHasScript({ rule: nextRule }));
    const updated = this._normalizeSite({ ...cur, rule: nextRule, hasScript });
    list[idx] = updated;
    this._writeSites(list);
    return updated;
  }

  clearBookAsset(id, kind) {
    const b = this.getBook(id);
    if (!b) throw Object.assign(new Error('书目不存在：' + id), { status: 404 });
    const cmp = (s) => (process.platform === 'win32' ? String(s || '').toLowerCase() : String(s || ''));
    let absRemoved = '';
    if (kind === 'file') {
      if (!b.file) return { book: b, removed: false, absRemoved: '' };
      const oldRel = normRel(b.file);
      const oldAbs = this.resolveInSubdir(oldRel, 'books', BOOK_EXTS);
      const shared = [...this._catalogIndex().values()].some((x) => x.data.id !== b.id && x.data.file && cmp(normRel(x.data.file)) === cmp(oldRel));
      if (!shared && fs.existsSync(oldAbs)) {
        fs.unlinkSync(oldAbs);
        absRemoved = oldAbs;
      }
      const updated = this.saveBook({ id: b.id, file: '' });
      return { book: updated, removed: true, absRemoved };
    }
    if (kind === 'cover') {
      if (!b.cover && !b.coverUrl) return { book: b, removed: false, absRemoved: '' };
      if (b.cover) {
        try {
          const oldRel = normRel(b.cover);
          const oldAbs = this.resolveInSubdir(oldRel, 'covers', COVER_EXTS);
          const shared = [...this._catalogIndex().values()].some((x) => x.data.id !== b.id && x.data.cover && cmp(normRel(x.data.cover)) === cmp(oldRel));
          if (!shared && fs.existsSync(oldAbs)) {
            fs.unlinkSync(oldAbs);
            absRemoved = oldAbs;
          }
        } catch { /* ignore invalid old cover path */ }
      }
      const updated = this.saveBook({ id: b.id, cover: '', coverUrl: '' });
      return { book: updated, removed: true, absRemoved };
    }
    throw Object.assign(new Error('不支持的资源类型：' + kind), { status: 400 });
  }

  linkUncatalogedFile(targetId, rawRelFile) {
    const b = this.getBook(targetId);
    if (!b) throw Object.assign(new Error('目标书目不存在：' + targetId), { status: 404 });
    const cmp = (s) => (process.platform === 'win32' ? String(s || '').toLowerCase() : String(s || ''));
    const rel = normRel(rawRelFile);
    const abs = this.resolveInSubdir(rel, 'books', BOOK_EXTS);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      throw Object.assign(new Error('待关联文件不存在：' + rel), { status: 404 });
    }
    if (b.file && cmp(normRel(b.file)) !== cmp(rel)) {
      const oldRel = normRel(b.file);
      try {
        const oldAbs = this.resolveInSubdir(oldRel, 'books', BOOK_EXTS);
        const shared = [...this._catalogIndex().values()].some((x) => x.data.id !== b.id && x.data.file && cmp(normRel(x.data.file)) === cmp(oldRel));
        if (!shared && fs.existsSync(oldAbs)) fs.unlinkSync(oldAbs);
      } catch { /* ignore */ }
    }
    return this.saveBook({ id: b.id, file: rel });
  }

  clearSites(driver) {
    const list = this.listSites();
    const next = driver ? list.filter((x) => x.driver !== driver) : [];
    const removed = list.length - next.length;
    this._writeSites(next);
    return { removed, sites: next };
  }

  _extractSourceArray(parsed, depth = 0) {
    if (depth > 3 || parsed === null || parsed === undefined) return null;
    if (typeof parsed === 'string') {
      try { return this._extractSourceArray(JSON.parse(parsed), depth + 1); } catch { return null; }
    }
    if (Array.isArray(parsed)) return parsed;
    if (typeof parsed !== 'object') return null;
    for (const k of ['sites', 'bookSources', 'sources', 'list', 'items', 'rows', 'data', 'result']) {
      if (parsed[k] !== undefined) {
        const inner = this._extractSourceArray(parsed[k], depth + 1);
        if (Array.isArray(inner)) return inner;
      }
    }
    return [parsed];
  }

  _buildSiteLookup(list) {
    const byId = new Map();
    const byUrl = new Map();
    const byName = new Map();
    const usedNamesLower = new Set();
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      if (x.id) byId.set(x.id, i);
      const uk = siteUrlKey(x);
      if (uk) {
        if (!byUrl.has(uk)) byUrl.set(uk, []);
        byUrl.get(uk).push(i);
      }
      const nk = x.name.toLowerCase();
      usedNamesLower.add(nk);
      if (!byName.has(nk)) byName.set(nk, []);
      byName.get(nk).push(i);
    }
    return { byId, byUrl, byName, usedNamesLower };
  }

  _matchExistingSite(list, lookup, { id, name, urlKey, isLegado }) {
    if (id && lookup.byId.has(id)) return lookup.byId.get(id);
    const nk = str(name).toLowerCase();
    if (isLegado && urlKey && lookup.byUrl.has(urlKey)) {
      const urlHits = lookup.byUrl.get(urlKey);
      for (const idx of urlHits) {
        const xNk = list[idx].name.toLowerCase();
        if (!nk || xNk === nk || xNk.startsWith(nk + ' (') || xNk.startsWith(nk + ' · ')) return idx;
      }
    }
    const nameHits = nk ? lookup.byName.get(nk) : null;
    if (nameHits) {
      for (const idx of nameHits) {
        const xUk = siteUrlKey(list[idx]);
        if (!urlKey || !xUk || xUk === urlKey) return idx;
      }
    }
    return -1;
  }

  previewSitesJson(raw, { allowSearchOnly = false, allowScripts = false } = {}) {
    const parsed = typeof raw === 'string' ? JSON.parse(stripBom(raw)) : raw;
    const arr = this._extractSourceArray(parsed);
    if (!arr) throw Object.assign(new Error('书源 JSON 必须是对象或数组'), { status: 400 });
    const list = this.listSites();
    const lookup = this._buildSiteLookup(list);
    const groupCounts = new Map();
    const items = [];
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      const isLeg = legado.isLegadoSource(item);
      let name = '';
      let url = '';
      let group = '';
      let kind = '';
      let sourceType = 0;
      let ok = false;
      let searchOnly = false;
      let isExploreOnly = false;
      let hasScript = false;
      let hasExplore = false;
      let hasJsLib = false;
      let hasLoginUi = false;
      let hasDownload = false;
      let hasErrorComment = false;
      let gates = [];
      let reasons = [];
      let explicitId = str(item && item.id);

      if (isLeg) {
        const check = legado.inspectLegadoSource(item, { allowScripts });
        gates = Array.isArray(check.gates) ? check.gates : [];
        const rawItem = check.normalized || item || {};
        name = str(rawItem.bookSourceName) || '未命名书源';
        url = str(rawItem.bookSourceUrl);
        group = str(rawItem.bookSourceGroup);
        sourceType = Number(check.sourceType || rawItem.bookSourceType || 0);
        isExploreOnly = !!check.isExploreOnly;
        hasExplore = !!str(rawItem.exploreUrl);
        hasJsLib = !!str(rawItem.jsLib);
        hasLoginUi = !!(typeof rawItem.loginUi === 'string'
          ? rawItem.loginUi.trim()
          : (Array.isArray(rawItem.loginUi) && rawItem.loginUi.length));
        hasDownload = !!(rawItem.ruleBookInfo && str(rawItem.ruleBookInfo.downloadUrls));
        hasErrorComment = HAS_ERR_COMMENT_RE.test(str(rawItem.bookSourceComment));
        if (check.ok) {
          const conv = legado.convertLegadoSource(item, { allowScripts });
          ok = !!conv.ok;
          if (conv.ok && conv.site) {
            kind = conv.site.kind || '';
            hasScript = !!conv.site.hasScript;
            hasExplore = !!(conv.site.rule && conv.site.rule.exploreUrl);
            hasJsLib = !!(conv.site.rule && conv.site.rule.jsLib);
            hasLoginUi = !!(conv.site.rule && conv.site.rule.loginUi);
          } else {
            reasons = conv.reasons || check.reasons || [];
          }
        } else {
          hasScript = !!check.hasScript;
          reasons = check.reasons || [];
          if (allowSearchOnly) {
            const so = legado.convertLegadoSearchOnly(item);
            if (so) {
              ok = true;
              searchOnly = true;
              kind = so.kind || '';
              hasScript = !!so.hasScript;
              reasons = [];
            }
          }
        }
        explicitId = '';
      } else {
        const s = this._normalizeSite(item);
        name = str(item && (item.name || item.bookSourceName)) || '未知项';
        url = s ? (s.homeUrl || s.feedUrl || s.searchUrl || '') : '';
        group = s ? (s.group || '') : str(item && item.group);
        if (!s) {
          reasons = ['缺少名称或有效地址'];
        } else if (s.driver === 'legado' && legado.detectSourceGates(s).length) {
          gates = legado.detectSourceGates(s);
          kind = s.kind || '';
          hasScript = !!s.hasScript;
          reasons = gates.map((g) => legado.GATE_REASONS[g]);
        } else if (!allowScripts && s.hasScript) {
          hasScript = true;
          kind = s.kind || '';
          reasons = ['包含动态脚本（请在「设置 → 书源与安全」开启脚本开关后再导入）'];
        } else {
          ok = true;
          kind = s.kind || '';
          hasScript = !!s.hasScript;
          hasExplore = !!(s.feedUrl || s.driver === 'opds');
        }
      }

      const urlKey = url.toLowerCase();
      const existIdx = this._matchExistingSite(list, lookup, { id: explicitId, name, urlKey, isLegado: isLeg });
      const isUpdate = existIdx >= 0;
      if (searchOnly && existIdx >= 0 && list[existIdx].rule?.ruleToc) {
        ok = false;
        reasons = ['已存在支持目录的书源，保留原规则'];
      }
      const tokens = splitSiteGroups(group);
      if (tokens.length) {
        for (const t of new Set(tokens)) groupCounts.set(t, (groupCounts.get(t) || 0) + 1);
      } else {
        groupCounts.set('未分组', (groupCounts.get('未分组') || 0) + 1);
      }
      items.push({
        index: i,
        name,
        url,
        group,
        kind,
        sourceType,
        ok,
        searchOnly,
        isExploreOnly,
        hasScript,
        hasExplore,
        hasJsLib,
        hasLoginUi,
        hasDownload,
        hasErrorComment,
        gates,
        reasons,
        isUpdate,
      });
    }
    const groups = [...groupCounts.entries()]
      .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0], 'zh-CN'))
      .map(([name, count]) => ({ name, count }));
    return { total: arr.length, groups, items };
  }

  importSitesJson(raw, { allowSearchOnly = false, allowScripts = false, selectedIndices = null, groups = null, skipErrorComment = false } = {}) {
    const parsed = typeof raw === 'string' ? JSON.parse(stripBom(raw)) : raw;
    const arr = this._extractSourceArray(parsed);
    if (!arr) throw Object.assign(new Error('书源 JSON 必须是对象或数组'), { status: 400 });
    const selSet = Array.isArray(selectedIndices) ? new Set(selectedIndices.map((n) => Number(n))) : null;
    const grpSet = Array.isArray(groups) && groups.length ? new Set(groups.map((g) => str(g)).filter(Boolean)) : null;
    const list = this.listSites();
    const lookup = this._buildSiteLookup(list);
    let added = 0;
    let updated = 0;
    let searchOnlyCount = 0;
    let scriptSourceCount = 0;
    const skipped = [];
    for (let i = 0; i < arr.length; i++) {
      if (selSet && !selSet.has(i)) continue;
      const item = arr[i];
      const isLeg = legado.isLegadoSource(item);
      if (grpSet) {
        const rawGroup = isLeg ? str(item && item.bookSourceGroup) : str(item && item.group);
        const tokens = splitSiteGroups(rawGroup);
        const matched = tokens.length ? tokens.some((t) => grpSet.has(t)) : grpSet.has('未分组');
        if (!matched) continue;
      }
      if (skipErrorComment && isLeg && HAS_ERR_COMMENT_RE.test(str(item && item.bookSourceComment))) {
        skipped.push({ name: str(item && item.bookSourceName) || '未命名书源', reasons: ['备注包含 Error 错误标记（已跳过）'] });
        continue;
      }
      let candidate = item;
      let searchOnly = false;
      const hadExplicitId = !isLeg && !!str(item && item.id);
      if (isLeg) {
        const conv = legado.convertLegadoSource(item, { allowScripts });
        candidate = conv.ok ? conv.site : allowSearchOnly && legado.convertLegadoSearchOnly(item);
        if (!candidate) {
          skipped.push({ name: conv.name, reasons: conv.reasons });
          continue;
        }
        searchOnly = !conv.ok;
      }
      const s = this._normalizeSite(candidate);
      if (!s) {
        skipped.push({ name: str(item && (item.name || item.bookSourceName)) || '未知项', reasons: ['缺少名称或有效地址'] });
        continue;
      }
      if (!allowScripts && s.hasScript) {
        skipped.push({ name: s.name, reasons: ['包含动态脚本（请在「设置 → 书源与安全」开启脚本开关后再导入）'] });
        continue;
      }
      if (!isLeg && s.driver === 'legado') {
        const g = legado.detectSourceGates(s);
        if (g.length) {
          skipped.push({ name: s.name, reasons: g.map((k) => legado.GATE_REASONS[k]) });
          continue;
        }
      }
      const urlKey = siteUrlKey(s);
      const idx = this._matchExistingSite(list, lookup, {
        id: hadExplicitId ? s.id : '',
        name: s.name,
        urlKey,
        isLegado: s.driver === 'legado',
      });
      if (searchOnly && idx >= 0 && list[idx].rule?.ruleToc) {
        skipped.push({ name: s.name, reasons: ['已存在支持目录的书源，保留原规则'] });
        continue;
      }
      if (searchOnly) searchOnlyCount++;
      if (s.hasScript) scriptSourceCount++;
      if (idx >= 0) {
        const prev = list[idx];
        const prevNk = prev.name.toLowerCase();
        const nextSite = { ...s, id: prev.id };
        if (prev.driver === 'legado' && nextSite.driver === 'legado' && prev.rule && nextSite.rule) {
          const hasFields = (obj) => !!(obj && typeof obj === 'object' && Object.values(obj).some((v) => str(v)));
          const mergedRule = { ...nextSite.rule };
          let mergedChanged = false;
          if (!str(mergedRule.exploreUrl) && str(prev.rule.exploreUrl)) {
            const prevExploreRule = hasFields(prev.rule.ruleExplore) ? prev.rule.ruleExplore : undefined;
            const exploreNeedsScript = legado.sourceHasScript({ rule: { exploreUrl: prev.rule.exploreUrl, ruleExplore: prevExploreRule } });
            if (allowScripts || !exploreNeedsScript) {
              mergedRule.exploreUrl = prev.rule.exploreUrl;
              if (!hasFields(mergedRule.ruleExplore) && prevExploreRule) {
                mergedRule.ruleExplore = { ...prevExploreRule };
              }
              mergedChanged = true;
            }
          }
          if (prev.rule.ruleBookInfo && str(prev.rule.ruleBookInfo.wordCount) && !(mergedRule.ruleBookInfo && str(mergedRule.ruleBookInfo.wordCount))) {
            const wcNeedsScript = legado.sourceHasScript({ rule: { ruleBookInfo: { wordCount: prev.rule.ruleBookInfo.wordCount } } });
            if (allowScripts || !wcNeedsScript) {
              mergedRule.ruleBookInfo = { ...(mergedRule.ruleBookInfo || {}), wordCount: prev.rule.ruleBookInfo.wordCount };
              mergedChanged = true;
            }
          }
          if (mergedChanged) {
            nextSite.rule = mergedRule;
            if (legado.sourceHasScript({ rule: mergedRule })) nextSite.hasScript = true;
          }
        }
        if (nextSite.name.toLowerCase() !== prevNk && lookup.usedNamesLower.has(nextSite.name.toLowerCase())) {
          nextSite.name = prev.name;
        }
        list[idx] = nextSite;
        if (prevNk !== nextSite.name.toLowerCase()) {
          const prevArr = lookup.byName.get(prevNk);
          if (prevArr) lookup.byName.set(prevNk, prevArr.filter((x) => x !== idx));
          const nk = nextSite.name.toLowerCase();
          if (!lookup.byName.has(nk)) lookup.byName.set(nk, []);
          lookup.byName.get(nk).push(idx);
          lookup.usedNamesLower.add(nk);
        }
        if (urlKey) {
          if (!lookup.byUrl.has(urlKey)) lookup.byUrl.set(urlKey, []);
          if (!lookup.byUrl.get(urlKey).includes(idx)) lookup.byUrl.get(urlKey).push(idx);
        }
        updated++;
      } else {
        const rawUrl = str((s.rule && s.rule.bookSourceUrl) || s.homeUrl);
        s.name = disambiguateSiteName(s.name, rawUrl, lookup.usedNamesLower);
        const newIdx = list.length;
        list.push(s);
        lookup.byId.set(s.id, newIdx);
        if (urlKey) {
          if (!lookup.byUrl.has(urlKey)) lookup.byUrl.set(urlKey, []);
          lookup.byUrl.get(urlKey).push(newIdx);
        }
        const nk = s.name.toLowerCase();
        lookup.usedNamesLower.add(nk);
        if (!lookup.byName.has(nk)) lookup.byName.set(nk, []);
        lookup.byName.get(nk).push(newIdx);
        added++;
      }
    }
    if (added > 0 || updated > 0) this._writeSites(list);
    return { added, updated, searchOnlyCount, scriptSourceCount, skippedCount: skipped.length, skippedSample: skipped.slice(0, 12), total: arr.length, sites: list };
  }
}

module.exports = { Library, isLibrary, initLibrary, guessFromFilename, extractTxtMeta, normalizeCandidate, formatOf, normRel, SITE_KINDS, SITE_DRIVERS };
