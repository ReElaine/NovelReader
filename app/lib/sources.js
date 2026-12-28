'use strict';
// 站内书源引擎（零第三方依赖）：支持内置公开站点、OPDS 1.2/2.0 电子书库、自定义 JSON/HTML 规则。
// 遵循公开访问原则：遇到验证码/反爬拦截时直接报告状态，绝不尝试绕过。
const { str, toList } = require('./util');
const { getProxyUrl, fetchWithProxy, stripCrossOriginHeaders } = require('./proxy');
const legado = require('./legado');
const { assertSafeAjaxUrl, assertSafeUrl } = require('./script-sandbox');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const APP_UA = 'NovelReader/0.2 (Personal local ebook reader)';

const ENT = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  emsp: '\u2003', ensp: '\u2002', thinsp: '\u2009',
  mdash: '—', ndash: '–', hellip: '…', middot: '·', bull: '•',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  laquo: '«', raquo: '»', copy: '©', reg: '®', trade: '™',
  times: '×', divide: '÷', deg: '°',
};
function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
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

function assertHttpUrl(raw, blockPrivate = false) {
  return assertSafeUrl(raw, { blockPrivate });
}

function formatNetError(e) {
  if (!e) return '网络请求失败';
  if (e.name === 'AbortError') return '请求超时，请检查网络或代理设置后重试';
  const cause = e.cause;
  const code = (cause && cause.code) || e.code || '';
  const detail = (cause && cause.message) || e.message || String(e);
  if (/ECONNRESET|TLS|SSL|socket disconnected/i.test(`${code} ${detail}`)) {
    return `远端 TLS 连接中断（${code || 'ECONNRESET'}）：目标站点或当前代理节点不稳定，可重试、切换代理节点，或在浏览器打开该链接保存为 .json 后本地导入`;
  }
  if (/ENOTFOUND/i.test(`${code} ${detail}`)) return `无法解析域名（ENOTFOUND），请检查链接或网络`;
  if (/ECONNREFUSED/i.test(`${code} ${detail}`)) return `目标地址拒绝连接（ECONNREFUSED）`;
  if (/ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT/i.test(`${code} ${detail}`)) return `连接超时（${code || 'ETIMEDOUT'}），请稍后重试`;
  return code ? `网络请求失败（${code}：${detail}）` : detail;
}

async function httpFetchOnce(safeUrl, fullHeaders, isLocal, timeoutMs, maxBytes, blockPrivate = false) {
  let proxyErr = null;
  if (!isLocal && getProxyUrl()) {
    try {
      const pr = await fetchWithProxy(safeUrl, {
        headers: fullHeaders,
        timeoutMs,
        maxBytes,
        onRedirect: (nextUrl) => assertHttpUrl(nextUrl, blockPrivate),
      });
      if (pr) return pr;
    } catch (e) {
      if (e && (e.status === 400 || e.status === 403)) throw e;
      proxyErr = e;
    }
  }
  let cur = safeUrl;
  let curHeaders = fullHeaders;
  for (let hop = 0; hop < 6; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(cur, {
        redirect: 'manual',
        signal: ctrl.signal,
        headers: curHeaders,
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (loc) {
          const prevOrigin = new URL(cur).origin;
          cur = assertHttpUrl(new URL(loc, cur).href, blockPrivate);
          if (new URL(cur).origin !== prevOrigin) curHeaders = stripCrossOriginHeaders(curHeaders);
          continue;
        }
      }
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
      return { status: res.status, url: res.url || cur, contentType: res.headers.get('content-type') || '', buf: Buffer.concat(chunks) };
    } catch (e) {
      if (e && (e.status === 400 || e.status === 403)) throw e;
      throw e || proxyErr;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('重定向次数过多');
}

async function httpFetch(url, { ua = BROWSER_UA, headers = {}, timeoutMs = 15000, maxBytes = 8 * 1024 * 1024, retries = 2, blockPrivate = false } = {}) {
  const safeUrl = assertHttpUrl(url, blockPrivate);
  const fullHeaders = {
    'User-Agent': ua,
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.7',
    ...headers,
  };
  const host = new URL(safeUrl).hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const maxAttempts = isLocal ? 1 : Math.max(1, Number(retries) || 1);
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await httpFetchOnce(safeUrl, fullHeaders, isLocal, timeoutMs, maxBytes, blockPrivate);
    } catch (e) {
      if (e && (e.status === 400 || e.status === 403)) throw e;
      lastErr = e;
      const msg = `${e && e.code || ''} ${e && e.cause && e.cause.code || ''} ${e && e.message || ''}`;
      const retryable = /ECONNRESET|ETIMEDOUT|UND_ERR_SOCKET|TLS|socket disconnected/i.test(msg);
      if (!retryable || attempt >= maxAttempts) break;
      await new Promise((r) => setTimeout(r, 600 * attempt));
    }
  }
  throw new Error(formatNetError(lastErr));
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
  if (status === 202 || status === 401 || status === 402 || status === 403 || status === 429) return true;
  const head = String(text || '').slice(0, 2600);
  if (/<title>[^<]*(验证码|安全验证|人机验证|Just a moment|Attention Required|Access denied)/i.test(head)) return true;
  if (/probe\.js|cf-challenge|turnstile|man-machine-verify|g-recaptcha|h-captcha|geetest|Checking your browser|Verifying you are human/i.test(head)) return true;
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

async function runOpds(site, query, opts = {}) {
  const q = str(query);
  const feedUrl = q && site.searchUrl
    ? (site.searchUrl.includes('{q}') ? site.searchUrl.replace(/\{q\}/g, encodeURIComponent(q)) : site.searchUrl + encodeURIComponent(q))
    : (site.feedUrl || site.homeUrl || site.searchUrl);
  if (!feedUrl) throw new Error('OPDS 书源未配置 Feed 地址');
  const headers = (site.rule && site.rule.headers && typeof site.rule.headers === 'object') ? site.rule.headers : {};
  const r = await httpFetch(feedUrl, { ua: APP_UA, headers, timeoutMs: 15000, blockPrivate: !!opts.blockPrivate });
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

async function runCustomJson(site, query, opts = {}) {
  const q = str(query);
  const rule = site.rule || {};
  const baseTpl = q ? (site.searchUrl || site.feedUrl) : (site.feedUrl || site.searchUrl);
  if (!baseTpl) throw new Error('自定义 JSON 书源未配置接口地址');
  if (!q && baseTpl.includes('{q}')) return [];
  const url = baseTpl.replace(/\{q\}/g, encodeURIComponent(q));
  const r = await httpFetch(url, { headers: rule.headers || {}, timeoutMs: 15000, blockPrivate: !!opts.blockPrivate });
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

async function runCustomHtml(site, query, opts = {}) {
  const q = str(query);
  const rule = site.rule || {};
  const tpl = q ? (site.searchUrl || site.homeUrl) : (site.feedUrl || '');
  if (!tpl) return [];
  const encQ = /gb/i.test(rule.queryCharset || '') ? encodeGbkPercent(q) : encodeURIComponent(q);
  const url = tpl.replace(/\{q\}/g, encQ);
  const r = await httpFetch(url, { headers: rule.headers || {}, timeoutMs: 15000, blockPrivate: !!opts.blockPrivate });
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

function canDirectSearch(site) {
  const d = site && site.driver;
  if (!d) return false;
  if (d === 'legado') return !!str(site.searchUrl);
  return d === 'opds' || d === 'json' || d === 'html';
}

function canBrowse(site) {
  const d = site && site.driver;
  if (d === 'opds') return true;
  if ((d === 'json' || d === 'html') && site.feedUrl) return true;
  if (d === 'legado' && site.rule && site.rule.exploreUrl) return true;
  return false;
}

async function queryOneSite(site, query, opts = {}) {
  const d = site.driver || 'link';
  if (d === 'opds') return runOpds(site, query, opts);
  if (d === 'json') return runCustomJson(site, query, opts);
  if (d === 'html') return runCustomHtml(site, query, opts);
  if (d === 'legado') {
    const legadoOpts = (typeof opts.getSourceState === 'function' || typeof opts.onSourceStateChange === 'function')
      ? {
        ...opts,
        sourceState: typeof opts.getSourceState === 'function' ? opts.getSourceState(site) : opts.sourceState,
        onSourceStateChange: typeof opts.onSourceStateChange === 'function'
          ? (patch) => opts.onSourceStateChange(site, patch)
          : opts.onSourceStateChange,
      }
      : opts;
    return legado.searchLegado(site, query, encodeGbkPercent, legadoOpts);
  }
  return [];
}

/** 并发检索多个站内书源（受控并发，防止导入大批书源时打爆网络），返回 { results, statuses } */
async function searchSites(sites, query, siteId, opts = {}) {
  const scoped = (sites || []).filter((s) => !siteId || s.id === siteId);
  const gated = scoped.filter((s) => s.driver === 'legado' && legado.detectSourceGates(s).length > 0);
  const cleanScoped = scoped.filter((s) => !(s.driver === 'legado' && legado.detectSourceGates(s).length > 0));
  if (siteId && gated.length && !cleanScoped.length) {
    return {
      results: [],
      statuses: gated.map((s) => ({
        id: s.id,
        name: s.name,
        driver: s.driver,
        ok: false,
        count: 0,
        error: legado.detectSourceGates(s).map((g) => legado.GATE_REASONS[g]).join('；'),
      })),
    };
  }
  const targets = cleanScoped.filter(canDirectSearch);
  const q = str(query);
  const pool = q ? targets : cleanScoped.filter(canBrowse);
  if (!pool.length) {
    if (q && siteId) {
      const browseOnly = cleanScoped.filter((s) => !canDirectSearch(s) && canBrowse(s));
      if (browseOnly.length) {
        return {
          results: [],
          statuses: browseOnly.map((s) => ({
            id: s.id,
            name: s.name,
            driver: s.driver,
            ok: true,
            count: 0,
            note: '该书源仅支持推荐/分类浏览，不支持关键词搜索',
          })),
        };
      }
    }
    return {
      results: [],
      statuses: targets.map((s) => ({ id: s.id, name: s.name, ok: true, count: 0, note: '请输入关键词检索' })),
    };
  }
  const MAX_MULTI = 12;
  const truncatedCount = !siteId && pool.length > MAX_MULTI ? pool.length - MAX_MULTI : 0;
  const orderedPool = !siteId
    ? [...pool].sort((a, b) => ((a.hasScript ? 1 : 0) - (b.hasScript ? 1 : 0)))
    : pool;
  const active = truncatedCount ? orderedPool.slice(0, MAX_MULTI) : orderedPool;

  const settled = new Array(active.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < active.length) {
      const idx = cursor++;
      const s = active[idx];
      try {
        const list = await queryOneSite(s, q, opts);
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

/** 探测单个书源是否实际可用且能返回书目（用于书源管理一键测活与清理无效源） */
async function probeSite(site, opts = {}) {
  const started = Date.now();
  const base = { id: site && site.id, name: site && site.name, driver: site && site.driver };
  if (!site || !site.driver || site.driver === 'link') {
    return { ...base, ok: true, skipped: true, count: 0, ms: 0, reason: '外链导航跳过测活' };
  }
  if (site.driver === 'legado') {
    const gates = legado.detectSourceGates(site);
    if (gates.length) {
      return { ...base, ok: false, count: 0, ms: 0, gates, reason: gates.map((g) => legado.GATE_REASONS[g]).join('；') };
    }
    if (site.hasScript && !opts.allowScripts) {
      return { ...base, ok: false, count: 0, ms: 0, reason: '脚本开关未开启' };
    }
  }
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Math.max(2500, Math.min(15000, Number(opts.timeoutMs))) : 7500;
  const query = str(opts.query) || '天';
  const probeOpts = {
    ...opts,
    timeoutMs,
    ...(typeof opts.getSourceState === 'function' ? { sourceState: opts.getSourceState(site) } : {}),
    onSourceStateChange: null,
  };
  let lastErr = '';
  try {
    if (site.driver === 'legado' && site.rule && site.rule.exploreUrl) {
      try {
        const cats = legado.parseLegadoExploreCategories(site, encodeGbkPercent, probeOpts);
        const first = cats.find((c) => !c.isGroup && c.url);
        if (first) {
          const ex = await legado.fetchLegadoExplore(site, first.url, 1, encodeGbkPercent, probeOpts);
          if (ex && Array.isArray(ex.results) && ex.results.length > 0) {
            return { ...base, ok: true, count: ex.results.length, via: 'explore', ms: Date.now() - started };
          }
        }
      } catch (e) {
        lastErr = e.message || String(e);
      }
    }
    if (canDirectSearch(site)) {
      try {
        const list = await queryOneSite(site, query, probeOpts);
        if (Array.isArray(list) && list.length > 0) {
          return { ...base, ok: true, count: list.length, via: 'search', ms: Date.now() - started };
        }
      } catch (e) {
        lastErr = e.message || String(e);
      }
    }
  } catch (e) {
    lastErr = e.message || String(e);
  }
  return {
    ...base,
    ok: false,
    empty: !lastErr,
    count: 0,
    ms: Date.now() - started,
    reason: lastErr ? lastErr.slice(0, 80) : '返回 0 本（无内容或规则失效）',
  };
}

/** 并发探测一批书源（受控并发 4） */
async function probeSites(sites, opts = {}) {
  const list = Array.isArray(sites) ? sites : [];
  const results = new Array(list.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const i = cursor++;
      results[i] = await probeSite(list[i], opts);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
  return results;
}

/** 从远程 HTTP/HTTPS URL 拉取书源 JSON 原文（自动支持系统代理，绝不执行脚本） */
async function fetchJsonText(url, opts = {}) {
  const r = await httpFetch(url, {
    ua: BROWSER_UA,
    headers: { Accept: 'application/json, text/plain;q=0.9, */*;q=0.5' },
    timeoutMs: 45000,
    maxBytes: 12 * 1024 * 1024,
    retries: 3,
    blockPrivate: !!(opts && opts.blockPrivate),
  });
  if (r.status === 403 || r.status === 429) {
    throw new Error(`远程书源接口拒绝访问（HTTP ${r.status}，可能启用了防爬验证或限流）`);
  }
  if (r.status >= 400) throw new Error(`拉取书源链接失败（HTTP ${r.status}）`);
  const text = r.buf.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!text) throw new Error('远程链接返回内容为空');
  if (/^<!doctype html|^<html/i.test(text) || (r.contentType.toLowerCase().includes('text/html') && !text.startsWith('[') && !text.startsWith('{'))) {
    throw new Error('远程链接返回的是网页（HTML）而不是 JSON，可能是网页地址、需要浏览器验证，或链接已失效');
  }
  return text;
}

/** 安全下载 EPUB 或 TXT 直链并校验内容格式 */
async function downloadEbook(url, preferredFormat, headers = {}, opts = {}) {
  const r = await httpFetch(url, {
    ua: APP_UA,
    headers,
    timeoutMs: 35000,
    maxBytes: 120 * 1024 * 1024,
    blockPrivate: !!(opts && opts.blockPrivate),
  });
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

const coverCache = new Map();

function detectRasterMime(buf, contentType) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') return 'image/avif';
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (/^image\/(?:jpeg|jpg|png|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$/.test(ct)) {
    return ct === 'image/jpg' ? 'image/jpeg' : ct;
  }
  return '';
}

/** 安全代理拉取外部书籍封面图（防 SSRF / 防防盗链 Referer / 仅允许常见位图 / 内存 LRU 缓存） */
async function fetchCoverImage(rawUrl, rawReferer = '', opts = {}) {
  const timeoutMs = Math.max(1000, Math.min(Number(opts && opts.timeoutMs) || 10000, 20000));
  const safeUrl = assertSafeAjaxUrl(rawUrl);
  let refHeader = '';
  if (rawReferer) {
    try {
      const ru = new URL(String(rawReferer).trim());
      if (ru.protocol === 'http:' || ru.protocol === 'https:') refHeader = ru.origin + '/';
    } catch { /* ignore */ }
  }
  if (!refHeader) refHeader = new URL(safeUrl).origin + '/';

  const cacheKey = `${safeUrl}|${refHeader}`;
  const hit = coverCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit;

  const headers = {
    'User-Agent': BROWSER_UA,
    Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    Referer: refHeader,
  };
  const maxBytes = 2 * 1024 * 1024;
  let buf = null;
  let ct = '';
  let status = 0;

  if (getProxyUrl()) {
    try {
      const pr = await fetchWithProxy(safeUrl, {
        headers,
        timeoutMs,
        maxBytes,
        onRedirect: (nextUrl) => assertSafeAjaxUrl(nextUrl),
      });
      if (pr) {
        status = pr.status;
        ct = pr.contentType || '';
        buf = pr.buf;
      }
    } catch (e) {
      if (/安全限制|只允许/.test(e.message || '')) throw e;
    }
  }

  if (!buf) {
    let cur = safeUrl;
    for (let hop = 0; hop < 5; hop++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      let res;
      try {
        res = await fetch(cur, { headers, redirect: 'manual', signal: ctrl.signal });
      } finally {
        clearTimeout(timer);
      }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (loc) {
          cur = assertSafeAjaxUrl(new URL(loc, cur).href);
          continue;
        }
      }
      status = res.status;
      ct = res.headers.get('content-type') || '';
      const arr = Buffer.from(await res.arrayBuffer());
      if (arr.length > maxBytes) throw Object.assign(new Error('封面图片过大'), { status: 413 });
      buf = arr;
      break;
    }
  }

  if (!buf || status >= 400) throw Object.assign(new Error(`封面拉取失败（HTTP ${status || 502}）`), { status: 404 });
  const mime = detectRasterMime(buf, ct);
  if (!mime) throw Object.assign(new Error('不是有效的图片格式'), { status: 415 });

  const entry = { buf, mime, at: Date.now() };
  coverCache.set(cacheKey, entry);
  if (coverCache.size > 80) coverCache.delete(coverCache.keys().next().value);
  return entry;
}

module.exports = {
  encodeGbkPercent,
  parseOpdsXml,
  parseOpdsJson,
  canDirectSearch,
  canBrowse,
  searchSites,
  probeSite,
  probeSites,
  downloadEbook,
  fetchJsonText,
  fetchCoverImage,
  detectRasterMime,
  detectSourceGates: legado.detectSourceGates,
  parseLegadoExploreCategories: (site, opts) => legado.parseLegadoExploreCategories(site, encodeGbkPercent, opts),
  parseLegadoLoginUi: (site, opts) => legado.parseLegadoLoginUi(site, encodeGbkPercent, opts),
  fetchLegadoExplore: (site, url, page, opts) => legado.fetchLegadoExplore(site, url, page, encodeGbkPercent, opts),
  detectLegadoExplore: (site, opts) => legado.detectLegadoExplore(site, encodeGbkPercent, opts),
  fetchLegadoBookInfo: (site, bookUrl, opts) => legado.fetchLegadoBookInfo(site, bookUrl, encodeGbkPercent, opts),
  fetchLegadoReviews: (site, bookUrl, opts) => legado.fetchLegadoReviews(site, bookUrl, encodeGbkPercent, opts),
  fetchLegadoToc: (site, bookUrl, opts) => legado.fetchLegadoToc(site, bookUrl, encodeGbkPercent, opts),
  fetchLegadoChapter: (site, chapterUrl, opts) => legado.fetchLegadoChapter(site, chapterUrl, encodeGbkPercent, opts),
  pullLegadoBookToTxt: (site, pullOpts, rtOpts) => legado.pullLegadoBookToTxt(site, pullOpts, encodeGbkPercent, rtOpts),
};
