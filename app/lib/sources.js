'use strict';
// 站内书源引擎（零第三方依赖）：支持内置公开站点、OPDS 1.2/2.0 电子书库、自定义 JSON/HTML 规则。
// 遵循公开访问原则：遇到验证码/反爬拦截时直接报告状态，绝不尝试绕过。
const { str, toList } = require('./util');
const { getProxyUrl, fetchWithProxy } = require('./proxy');
const legado = require('./legado');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const APP_UA = 'NovelReader/0.2 (Personal local ebook reader)';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => {
    e = e.toLowerCase();
    if (e[0] === '#') {
      try { return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)); } catch { return m; }
    }
    return ENT[e] ?? m;
  });
}

function stripHtml(s) {
  return decodeEntities(String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanLine(s) {
  return stripHtml(s).replace(/\s+/g, ' ').trim();
}

function absUrl(href, base) {
  const h = str(href);
  if (!h) return '';
  try { return new URL(h, base).href; } catch { return ''; }
}

// 懒构建 GBK 编码表，零第三方依赖支持 GBK 搜索参数（如晋江）
let gbkMap = null;
function encodeGbkPercent(input) {
  if (!gbkMap) {
    gbkMap = new Map();
    const dec = new TextDecoder('gb18030');
    const pair = Buffer.allocUnsafe(2);
    for (let hi = 0x81; hi <= 0xfe; hi++) {
      pair[0] = hi;
      for (let lo = 0x40; lo <= 0xfe; lo++) {
        if (lo === 0x7f) continue;
        pair[1] = lo;
        const ch = dec.decode(pair);
        if (ch.length === 1 && ch !== '\ufffd' && !gbkMap.has(ch)) {
          gbkMap.set(ch, `%${hi.toString(16).toUpperCase()}%${lo.toString(16).toUpperCase()}`);
        }
      }
    }
  }
  let out = '';
  for (const ch of String(input || '')) {
    const code = ch.charCodeAt(0);
    if ((code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || '-_.~'.includes(ch)) {
      out += ch;
    } else if (code < 0x80) {
      out += '%' + code.toString(16).toUpperCase().padStart(2, '0');
    } else {
      out += gbkMap.get(ch) || encodeURIComponent(ch);
    }
  }
  return out;
}

function assertHttpUrl(raw) {
  const u = new URL(String(raw || '').trim());
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('只支持 http/https 链接');
  return u.href;
}

async function httpFetch(url, { ua = BROWSER_UA, headers = {}, timeoutMs = 15000, maxBytes = 8 * 1024 * 1024 } = {}) {
  const safeUrl = assertHttpUrl(url);
  const fullHeaders = {
    'User-Agent': ua,
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.7',
    ...headers,
  };
  const host = new URL(safeUrl).hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (!isLocal && getProxyUrl()) {
    try {
      const pr = await fetchWithProxy(safeUrl, { headers: fullHeaders, timeoutMs, maxBytes });
      if (pr) return pr;
    } catch {
      // 代理不可用时自动回退直连
    }
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(safeUrl, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: fullHeaders,
    });
    const len = Number(res.headers.get('content-length') || 0);
    if (len > maxBytes) throw new Error(`响应体积过大（超过 ${Math.round(maxBytes / 1024 / 1024)} MB）`);
    const chunks = [];
    let total = 0;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) { reader.cancel().catch(() => {}); throw new Error(`响应体积超过上限（${Math.round(maxBytes / 1024 / 1024)} MB）`); }
        chunks.push(Buffer.from(value));
      }
    } else {
      const b = Buffer.from(await res.arrayBuffer());
      if (b.length > maxBytes) throw new Error('响应体积超过上限');
      chunks.push(b);
    }
    return { status: res.status, url: res.url || safeUrl, contentType: res.headers.get('content-type') || '', buf: Buffer.concat(chunks) };
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtmlBuf(buf, contentType, forcedCharset) {
  if (forcedCharset) {
    try { return new TextDecoder(forcedCharset).decode(buf); } catch { /* fallback */ }
  }
  const m = /charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(contentType || '');
  if (m) {
    const cs = /gb2312|gbk/i.test(m[1]) ? 'gb18030' : m[1];
    try { return new TextDecoder(cs).decode(buf); } catch { /* fallback */ }
  }
  const head = buf.toString('latin1', 0, Math.min(buf.length, 1024));
  const mm = /charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(head);
  if (mm && /gb2312|gbk|gb18030/i.test(mm[1])) return new TextDecoder('gb18030').decode(buf);
  return buf.toString('utf8');
}

function isAntiBotPage(status, text) {
  if (status === 202 || status === 403 || status === 429) return true;
  const head = String(text || '').slice(0, 2500);
  if (/<title>[^<]*(验证码|安全验证|人机验证|Just a moment|Attention Required)/i.test(head)) return true;
  if (/probe\.js|cf-challenge|turnstile|man-machine-verify/i.test(head)) return true;
  return false;
}

function normalizeResult(site, item) {
  const title = cleanLine(item.title);
  if (!title) return null;
  const downloads = (Array.isArray(item.downloads) ? item.downloads : [])
    .filter((d) => d && /^https?:\/\//i.test(d.url || ''))
    .map((d) => ({
      format: d.format === 'epub' ? 'epub' : 'txt',
      url: d.url,
      label: d.label || (d.format === 'epub' ? 'EPUB' : 'TXT'),
    }));
  return {
    sourceId: site.id,
    sourceName: site.name,
    sourceKind: site.kind || '资源站',
    title,
    author: cleanLine(item.author),
    status: cleanLine(item.status),
    tags: toList(item.tags).slice(0, 6),
    summary: stripHtml(item.summary).slice(0, 420),
    url: item.url && /^https?:\/\//i.test(item.url) ? item.url : '',
    coverUrl: item.coverUrl && /^https?:\/\//i.test(item.coverUrl) ? item.coverUrl : '',
    downloads,
  };
}

function extractAttrs(s) {
  const o = {};
  const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(s || ''))) o[m[1]] = decodeEntities(m[3] !== undefined ? m[3] : m[4]);
  return o;
}

function firstTagText(xml, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = re.exec(xml);
  if (!m) return '';
  return m[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1');
}

/* ---------------- OPDS 1.2 (Atom XML) & OPDS 2.0 (JSON) 解析 ---------------- */
function parseOpdsXml(xml, baseUrl, site) {
  const items = [];
  for (const m of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    const e = m[1];
    const title = cleanLine(firstTagText(e, 'title'));
    if (!title) continue;
    const authors = [...e.matchAll(/<author\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi)]
      .map((a) => cleanLine(a[1])).filter(Boolean);
    const summary = stripHtml(firstTagText(e, 'summary') || firstTagText(e, 'content'));
    const tags = [...e.matchAll(/<category\b([^>]*?)\/?>/gi)]
      .map((c) => { const a = extractAttrs(c[1]); return cleanLine(a.label || a.term); }).filter(Boolean);
    let url = '';
    let coverUrl = '';
    const downloads = [];
    for (const lm of e.matchAll(/<link\b([^>]*?)\/?>/gi)) {
      const a = extractAttrs(lm[1]);
      const href = absUrl(a.href, baseUrl);
      if (!href) continue;
      const rel = (a.rel || '').toLowerCase();
      const type = (a.type || '').toLowerCase();
      if (rel.includes('acquisition') || type.includes('epub') || type.startsWith('text/plain')) {
        if (type.includes('epub') || /\.epub(\?|$)/i.test(href)) downloads.push({ format: 'epub', url: href, label: 'EPUB' });
        else if (type.startsWith('text/plain') || /\.txt(\?|$)/i.test(href)) downloads.push({ format: 'txt', url: href, label: 'TXT' });
      } else if (rel.includes('image') && !coverUrl) {
        coverUrl = href;
      } else if ((rel === 'alternate' || type.includes('text/html')) && !url) {
        url = href;
      }
    }
    if (!url && downloads[0]) url = downloads[0].url;
    const norm = normalizeResult(site, { title, author: authors.join('、'), summary, tags, url, coverUrl, downloads });
    if (norm) items.push(norm);
  }
  return items;
}

function parseOpdsJson(data, baseUrl, site) {
  const pubs = Array.isArray(data && data.publications) ? data.publications : [];
  const items = [];
  for (const p of pubs) {
    const md = p.metadata || {};
    const title = typeof md.title === 'string' ? md.title : (md.title && Object.values(md.title)[0]) || '';
    const authorArr = Array.isArray(md.author) ? md.author : md.author ? [md.author] : [];
    const author = authorArr.map((a) => (typeof a === 'string' ? a : (a && (typeof a.name === 'string' ? a.name : Object.values(a.name || {})[0])))).filter(Boolean).join('、');
    const tags = (Array.isArray(md.subject) ? md.subject : []).map((s) => (typeof s === 'string' ? s : s && s.name)).filter(Boolean);
    const downloads = [];
    let url = '';
    for (const l of (p.links || [])) {
      const href = absUrl(l.href, baseUrl);
      const t = (l.type || '').toLowerCase();
      if (!href) continue;
      if (t.includes('epub') || /\.epub(\?|$)/i.test(href)) downloads.push({ format: 'epub', url: href, label: 'EPUB' });
      else if (t.startsWith('text/plain') || /\.txt(\?|$)/i.test(href)) downloads.push({ format: 'txt', url: href, label: 'TXT' });
      else if (!url && (t.includes('html') || l.rel === 'alternate')) url = href;
    }
    const coverUrl = p.images && p.images[0] ? absUrl(p.images[0].href, baseUrl) : '';
    const norm = normalizeResult(site, { title, author, summary: md.description || '', tags, url: url || (downloads[0] && downloads[0].url), coverUrl, downloads });
    if (norm) items.push(norm);
  }
  return items;
}

async function runOpds(site, query) {
  const q = str(query);
  const feedUrl = q && site.searchUrl
    ? (site.searchUrl.includes('{q}') ? site.searchUrl.replace(/\{q\}/g, encodeURIComponent(q)) : site.searchUrl + encodeURIComponent(q))
    : (site.feedUrl || site.homeUrl || site.searchUrl);
  if (!feedUrl) throw new Error('OPDS 书源未配置 Feed 地址');
  const headers = (site.rule && site.rule.headers && typeof site.rule.headers === 'object') ? site.rule.headers : {};
  const r = await httpFetch(feedUrl, { ua: APP_UA, headers, timeoutMs: 15000 });
  if (r.status === 401 || r.status === 403) throw new Error(`该 OPDS 书库需要认证或拒绝访问（HTTP ${r.status}）`);
  if (r.status >= 400) throw new Error(`OPDS 请求失败（HTTP ${r.status}）`);
  const text = r.buf.toString('utf8');
  let items = [];
  if (r.contentType.includes('json') || text.trim().startsWith('{')) {
    items = parseOpdsJson(JSON.parse(text), r.url, site);
  } else {
    items = parseOpdsXml(text, r.url, site);
  }
  // 如果没有专门的 searchUrl 但用户输了关键词，就在当前 Feed 结果中本地过滤一次
  if (q && !site.searchUrl) {
    const low = q.toLowerCase();
    items = items.filter((x) => `${x.title} ${x.author} ${x.summary} ${x.tags.join(' ')}`.toLowerCase().includes(low));
  }
  return items.slice(0, 24);
}

/* ---------------- 自定义声明式 JSON / HTML 书源 ---------------- */
function getByPath(obj, p) {
  if (!p) return obj;
  let cur = obj;
  for (const seg of String(p).split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[seg];
  }
  return cur;
}

function renderTemplate(tpl, obj) {
  const s = String(tpl || '');
  if (!s) return '';
  if (s.includes('{')) return s.replace(/\{([\w.]+)\}/g, (_, k) => { const v = getByPath(obj, k); return v === undefined || v === null ? '' : String(v); });
  const v = getByPath(obj, s);
  return v === undefined || v === null ? '' : (Array.isArray(v) ? v.join('、') : String(v));
}

async function runCustomJson(site, query) {
  const q = str(query);
  const rule = site.rule || {};
  const baseTpl = q ? (site.searchUrl || site.feedUrl) : (site.feedUrl || site.searchUrl);
  if (!baseTpl) throw new Error('自定义 JSON 书源未配置接口地址');
  if (!q && baseTpl.includes('{q}')) return [];
  const url = baseTpl.replace(/\{q\}/g, encodeURIComponent(q));
  const r = await httpFetch(url, { headers: rule.headers || {}, timeoutMs: 15000 });
  if (r.status >= 400) throw new Error(`接口返回 HTTP ${r.status}`);
  const data = JSON.parse(r.buf.toString('utf8'));
  const list = rule.listPath ? getByPath(data, rule.listPath) : data;
  if (!Array.isArray(list)) return [];
  const items = [];
  for (const row of list.slice(0, 24)) {
    const dlUrl = rule.downloadUrl ? absUrl(renderTemplate(rule.downloadUrl, row), r.url) : '';
    const dlFmt = rule.downloadFormat === 'epub' || /\.epub(\?|$)/i.test(dlUrl) ? 'epub' : 'txt';
    const norm = normalizeResult(site, {
      title: renderTemplate(rule.title || 'title', row),
      author: renderTemplate(rule.author || 'author', row),
      summary: renderTemplate(rule.summary || 'summary', row),
      status: rule.status ? renderTemplate(rule.status, row) : '',
      tags: rule.tags ? toList(getByPath(row, rule.tags) ?? renderTemplate(rule.tags, row)) : [],
      url: absUrl(renderTemplate(rule.url || 'url', row), r.url),
      coverUrl: rule.coverUrl ? absUrl(renderTemplate(rule.coverUrl, row), r.url) : '',
      downloads: dlUrl ? [{ format: dlFmt, url: dlUrl }] : [],
    });
    if (norm) items.push(norm);
  }
  return items;
}

function safeRegex(pattern, flags = 'i') {
  if (!pattern || String(pattern).length > 300) return null;
  return new RegExp(pattern, flags);
}

async function runCustomHtml(site, query) {
  const q = str(query);
  const rule = site.rule || {};
  const tpl = q ? (site.searchUrl || site.homeUrl) : (site.feedUrl || '');
  if (!tpl) return [];
  const encQ = /gb/i.test(rule.queryCharset || '') ? encodeGbkPercent(q) : encodeURIComponent(q);
  const url = tpl.replace(/\{q\}/g, encQ);
  const r = await httpFetch(url, { headers: rule.headers || {}, timeoutMs: 15000 });
  const html = decodeHtmlBuf(r.buf, r.contentType, rule.charset);
  if (isAntiBotPage(r.status, html)) throw new Error('该站点启用了防爬或人机验证，无法直连解析');
  const itemRe = safeRegex(rule.itemRegex, 'gi');
  if (!itemRe) throw new Error('自定义 HTML 书源需要配置 itemRegex');
  const titleRe = safeRegex(rule.titleRegex, 'i');
  const authorRe = safeRegex(rule.authorRegex, 'i');
  const urlRe = safeRegex(rule.urlRegex, 'i');
  const summaryRe = safeRegex(rule.summaryRegex, 'i');
  const dlRe = safeRegex(rule.downloadRegex, 'i');
  const items = [];
  for (const m of html.matchAll(itemRe)) {
    const block = m[0];
    const pick = (re) => { if (!re) return ''; const x = re.exec(block); return x ? (x[1] ?? x[0]) : ''; };
    const dlUrl = absUrl(pick(dlRe), r.url);
    const norm = normalizeResult(site, {
      title: pick(titleRe),
      author: pick(authorRe),
      summary: pick(summaryRe),
      url: absUrl(pick(urlRe), r.url),
      downloads: dlUrl ? [{ format: /\.epub(\?|$)/i.test(dlUrl) ? 'epub' : 'txt', url: dlUrl }] : [],
    });
    if (norm) items.push(norm);
    if (items.length >= 24) break;
  }
  return items;
}

/* ---------------- 内置已实测公开书源适配器 ---------------- */
const BUILTIN_DRIVERS = {
  // Project Gutenberg / Gutendex（公版电子书，带免费合法 EPUB / TXT 直链，支持空关键词逛书单）
  async gutendex(site, query) {
    const q = str(query);
    const lang = (site.rule && site.rule.languages) || '';
    const params = new URLSearchParams();
    if (lang) params.set('languages', lang);
    if (q) params.set('search', q);
    const url = 'https://gutendex.com/books/' + (params.toString() ? '?' + params.toString() : '');
    const r = await httpFetch(url, { ua: APP_UA, timeoutMs: 18000 });
    if (r.status >= 400) throw new Error(`Gutendex 请求失败（HTTP ${r.status}）`);
    const data = JSON.parse(r.buf.toString('utf8'));
    const out = [];
    for (const b of (data.results || []).slice(0, 20)) {
      const f = b.formats || {};
      const downloads = [];
      const epubUrl = f['application/epub+zip'];
      const txtUrl = f['text/plain; charset=utf-8'] || f['text/plain; charset=us-ascii'] || f['text/plain'];
      if (epubUrl) downloads.push({ format: 'epub', url: epubUrl, label: 'EPUB' });
      if (txtUrl) downloads.push({ format: 'txt', url: txtUrl, label: 'TXT' });
      const norm = normalizeResult(site, {
        title: b.title,
        author: (b.authors || []).map((a) => a.name).join('、'),
        status: '完结',
        tags: [
          ...(b.languages || []).map((l) => (l === 'zh' ? '中文公版' : l.toUpperCase())),
          ...(b.bookshelves || []).map((s) => String(s).replace(/^Category:\s*/i, '').trim()).slice(0, 2),
        ],
        summary: (b.summaries && b.summaries[0]) || (b.subjects || []).slice(0, 3).join(' · '),
        url: `https://www.gutenberg.org/ebooks/${b.id}`,
        coverUrl: f['image/jpeg'] || '',
        downloads,
      });
      if (norm) out.push(norm);
    }
    return out;
  },

  // 纵横中文网公开搜索接口
  async zongheng(site, query) {
    const q = str(query);
    if (!q) return [];
    const url = `https://search.zongheng.com/search/book?keyword=${encodeURIComponent(q)}&pageNo=1&pageNum=15`;
    const r = await httpFetch(url, { timeoutMs: 12000 });
    if (r.status >= 400) throw new Error(`纵横搜索失败（HTTP ${r.status}）`);
    const data = JSON.parse(r.buf.toString('utf8'));
    const list = (data && data.data && data.data.datas && data.data.datas.list) || [];
    return list.map((b) => normalizeResult(site, {
      title: b.name,
      author: b.authorName,
      status: b.serialStatus === 1 ? '完结' : '连载',
      tags: [b.catePName, ...toList(b.keyword)].filter(Boolean),
      summary: b.description,
      url: `https://book.zongheng.com/book/${b.bookId}.html`,
      coverUrl: b.coverUrl ? `https://static.zongheng.com/upload${b.coverUrl.startsWith('/') ? '' : '/'}${b.coverUrl}` : '',
      downloads: [],
    })).filter(Boolean);
  },

  // 晋江文学城公开搜索页（GB18030 查询词与页面）
  async jjwxc(site, query) {
    const q = str(query);
    if (!q) return [];
    const url = `https://www.jjwxc.net/search.php?kw=${encodeGbkPercent(q)}&t=1`;
    const r = await httpFetch(url, { timeoutMs: 15000 });
    const html = decodeHtmlBuf(r.buf, r.contentType, 'gb18030');
    if (isAntiBotPage(r.status, html)) throw new Error('晋江暂时需要验证，请稍后重试');
    const out = [];
    const re = /<h3\s+class="title"[^>]*>([\s\S]*?)<\/h3>\s*<div\s+class="intro"[^>]*>([\s\S]*?)<\/div>\s*<div\s+class="info"[^>]*>([\s\S]*?)<\/div>/gi;
    for (const m of html.matchAll(re)) {
      const linkM = /<a\b[^>]*href=["']([^"']*onebook\.php\?novelid=\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i.exec(m[1]);
      if (!linkM) continue;
      const info = cleanLine(m[3]);
      const authorM = /作者[：:]\s*([^\s┃|]+)/.exec(info);
      const statusM = /进度[：:]\s*([^\s┃|]+)/.exec(info);
      const typeM = /文章类型[：:]\s*([^\s┃|]+)/.exec(info);
      const tags = typeM ? typeM[1].split('-').filter((x) => x && x !== '原创') : [];
      const norm = normalizeResult(site, {
        title: linkM[2],
        author: authorM ? authorM[1] : '',
        status: statusM ? (statusM[1].includes('完结') ? '完结' : '连载') : '',
        tags,
        summary: m[2],
        url: absUrl(linkM[1], 'https://www.jjwxc.net/'),
      });
      if (norm) out.push(norm);
      if (out.length >= 15) break;
    }
    return out;
  },

  // SF 轻小说公开搜索页
  async sfacg(site, query) {
    const q = str(query);
    if (!q) return [];
    const url = `https://s.sfacg.com/?Key=${encodeURIComponent(q)}&S=1&SS=0`;
    const r = await httpFetch(url, { timeoutMs: 15000 });
    const html = decodeHtmlBuf(r.buf, r.contentType, 'utf-8');
    if (isAntiBotPage(r.status, html)) throw new Error('SF 轻小说暂时需要验证');
    const out = [];
    const re = /<ul\s+style="width:100%"[^>]*>([\s\S]*?)<\/ul>/gi;
    for (const m of html.matchAll(re)) {
      const block = m[1];
      const linkM = /<a\b[^>]*href=["']([^"']*\/Novel\/\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i.exec(block);
      if (!linkM) continue;
      const coverM = /<img\b[^>]*src=["']([^"']+)["']/i.exec(block);
      const text = stripHtml(block);
      const infoM = /综合信息[：:]\s*([^/\n]+)/.exec(text);
      const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
      const infoIdx = lines.findIndex((l) => l.startsWith('综合信息'));
      const summary = infoIdx >= 0 ? lines.slice(infoIdx + 1).join('\n') : '';
      const norm = normalizeResult(site, {
        title: linkM[2],
        author: infoM ? infoM[1].trim() : '',
        tags: ['轻小说'],
        summary,
        url: absUrl(linkM[1], 'https://s.sfacg.com/'),
        coverUrl: coverM ? absUrl(coverM[1], 'https://s.sfacg.com/') : '',
      });
      if (norm) out.push(norm);
      if (out.length >= 15) break;
    }
    return out;
  },

  // 中文维基文库公开 API（古典公版小说）
  async wikisource(site, query) {
    const q = str(query);
    if (!q) return [];
    const url = `https://zh.wikisource.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&srlimit=12`;
    const r = await httpFetch(url, { ua: APP_UA, timeoutMs: 12000 });
    if (r.status >= 400) throw new Error(`维基文库请求失败（HTTP ${r.status}）`);
    const data = JSON.parse(r.buf.toString('utf8'));
    return ((data.query && data.query.search) || []).map((it) => normalizeResult(site, {
      title: it.title,
      author: '维基文库',
      tags: ['公版文献'],
      summary: it.snippet,
      url: `https://zh.wikisource.org/wiki/${encodeURIComponent(it.title)}`,
    })).filter(Boolean);
  },
};

function canDirectSearch(site) {
  const d = site && site.driver;
  return !!(d && (d === 'opds' || d === 'json' || d === 'html' || d === 'legado' || BUILTIN_DRIVERS[d]));
}

function canBrowse(site) {
  const d = site && site.driver;
  if (d === 'gutendex' || d === 'opds') return true;
  if ((d === 'json' || d === 'html') && site.feedUrl) return true;
  return false;
}

async function queryOneSite(site, query) {
  const d = site.driver || 'link';
  if (BUILTIN_DRIVERS[d]) return BUILTIN_DRIVERS[d](site, query);
  if (d === 'opds') return runOpds(site, query);
  if (d === 'json') return runCustomJson(site, query);
  if (d === 'html') return runCustomHtml(site, query);
  if (d === 'legado') return legado.searchLegado(site, query, encodeGbkPercent);
  return [];
}

/** 并发检索多个站内书源（受控并发，防止导入大批书源时打爆网络），返回 { results, statuses } */
async function searchSites(sites, query, siteId) {
  const targets = (sites || []).filter((s) => (!siteId || s.id === siteId) && canDirectSearch(s));
  const q = str(query);
  const pool = q ? targets : targets.filter(canBrowse);
  if (!pool.length) {
    return {
      results: [],
      statuses: targets.map((s) => ({ id: s.id, name: s.name, ok: true, count: 0, note: '请输入关键词检索' })),
    };
  }
  const MAX_MULTI = 12;
  const truncatedCount = !siteId && pool.length > MAX_MULTI ? pool.length - MAX_MULTI : 0;
  const active = truncatedCount ? pool.slice(0, MAX_MULTI) : pool;

  const settled = new Array(active.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < active.length) {
      const idx = cursor++;
      const s = active[idx];
      try {
        const list = await queryOneSite(s, q);
        settled[idx] = { site: s, ok: true, list };
      } catch (e) {
        settled[idx] = { site: s, ok: false, list: [], error: e.message || String(e) };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, active.length) }, worker));

  const results = [];
  const statuses = [];
  for (const r of settled) {
    statuses.push({
      id: r.site.id,
      name: r.site.name,
      driver: r.site.driver,
      ok: r.ok,
      count: r.list.length,
      ...(r.error ? { error: r.error } : {}),
    });
    results.push(...r.list);
  }
  if (truncatedCount > 0) {
    statuses.push({ id: '_more', name: `另有 ${truncatedCount} 个书源未参与全搜`, ok: true, count: 0 });
  }
  return { results, statuses };
}

/** 从远程 HTTP/HTTPS URL 拉取书源 JSON 原文（自动支持系统代理，绝不执行脚本） */
async function fetchJsonText(url) {
  const r = await httpFetch(url, { ua: APP_UA, timeoutMs: 25000, maxBytes: 12 * 1024 * 1024 });
  if (r.status >= 400) throw new Error(`拉取书源链接失败（HTTP ${r.status}）`);
  const text = r.buf.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!text) throw new Error('远程链接返回内容为空');
  return text;
}

/** 安全下载 EPUB 或 TXT 直链并校验内容格式 */
async function downloadEbook(url, preferredFormat, headers = {}) {
  const r = await httpFetch(url, { ua: APP_UA, headers, timeoutMs: 35000, maxBytes: 120 * 1024 * 1024 });
  if (r.status >= 400) throw new Error(`下载正文失败（HTTP ${r.status}）`);
  const ct = r.contentType.toLowerCase();
  const isZip = r.buf.length >= 4 && r.buf[0] === 0x50 && r.buf[1] === 0x4b;
  let format = preferredFormat === 'epub' ? 'epub' : 'txt';
  if (isZip || ct.includes('epub')) format = 'epub';
  if (format === 'epub' && !isZip) {
    throw new Error('下载到的不是有效的 EPUB 文件（可能原站需要登录或返回了网页）');
  }
  if (format === 'txt') {
    const head = r.buf.toString('utf8', 0, Math.min(r.buf.length, 300)).trim();
    if (ct.includes('text/html') || /^<!doctype html|^<html/i.test(head)) {
      throw new Error('该链接返回的是网页而不是纯文本 TXT，无法直接导入正文');
    }
  }
  return { buf: r.buf, format, ext: format === 'epub' ? '.epub' : '.txt' };
}

module.exports = {
  encodeGbkPercent,
  parseOpdsXml,
  parseOpdsJson,
  canDirectSearch,
  canBrowse,
  searchSites,
  downloadEbook,
  fetchJsonText,
  fetchLegadoToc: (site, bookUrl) => legado.fetchLegadoToc(site, bookUrl, encodeGbkPercent),
  fetchLegadoChapter: (site, chapterUrl) => legado.fetchLegadoChapter(site, chapterUrl),
  pullLegadoBookToTxt: (site, opts) => legado.pullLegadoBookToTxt(site, opts, encodeGbkPercent),
  BUILTIN_DRIVERS: Object.keys(BUILTIN_DRIVERS),
};
