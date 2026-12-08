'use strict';
// 零第三方依赖的 Legado (阅读 3.0) 书源解析引擎。
// 默认仅解析纯声明式 CSS/Jsoup/JSONPath/正则规则；<js>/@js:/{{expr}} 脚本仅在用户显式开启设置开关时于隔离沙盒内执行；绝不绕过 webView/验证码。
const { str, toList } = require('./util');
const { getProxyUrl, fetchWithProxy } = require('./proxy');
const { runScript, mergeSetCookies, getCookieFromMap } = require('./script-sandbox');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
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
    const low = e.toLowerCase();
    if (low[0] === '#') {
      try { return String.fromCodePoint(low[1] === 'x' ? parseInt(low.slice(2), 16) : parseInt(low.slice(1), 10)); } catch { return m; }
    }
    return ENT[low] ?? m;
  });
}

function absUrl(href, base) {
  const h = str(href);
  if (!h || /^(javascript|mailto|tel|data):/i.test(h)) return '';
  try { return new URL(h, base).href; } catch { return ''; }
}

/* ---------------- 轻量容错 HTML DOM 解析器 ---------------- */
class Node {
  constructor(tag, attrs = {}, parent = null) {
    this.tag = tag; // '#root', '#text', 或小写标签名
    this.attrs = attrs;
    this.parent = parent;
    this.children = [];
    this.data = ''; // 仅 #text 使用
  }

  attr(name) {
    return this.attrs[String(name || '').toLowerCase()] || '';
  }

  hasClass(cls) {
    const c = this.attrs.class || '';
    if (!c) return false;
    return c.split(/\s+/).includes(cls);
  }

  text() {
    if (this.tag === '#text') return this.data;
    if (this.tag === 'br') return '\n';
    let out = '';
    for (const ch of this.children) {
      if (ch.tag === 'script' || ch.tag === 'style' || ch.tag === 'noscript') continue;
      out += ch.text();
      if (ch.tag === 'p' || ch.tag === 'div' || ch.tag === 'li' || /^h[1-6]$/.test(ch.tag)) out += '\n';
    }
    return out;
  }

  ownText() {
    return this.children
      .filter((c) => c.tag === '#text')
      .map((c) => c.data)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  textNodes() {
    return this.children
      .filter((c) => c.tag === '#text' || c.tag === 'br')
      .map((c) => (c.tag === 'br' ? '\n' : c.data))
      .join('')
      .trim();
  }

  elements() {
    return this.children.filter((c) => c.tag !== '#text');
  }

  descendants(out = []) {
    for (const c of this.children) {
      if (c.tag === '#text') continue;
      out.push(c);
      c.descendants(out);
    }
    return out;
  }

  innerHtml() {
    if (this.tag === '#text') return this.data;
    return this.children.map((c) => c.outerHtml()).join('');
  }

  outerHtml() {
    if (this.tag === '#text') return this.data;
    if (this.tag === '#root') return this.innerHtml();
    const attrs = Object.entries(this.attrs || {})
      .map(([k, v]) => ` ${k}="${String(v).replace(/"/g, '&quot;')}"`)
      .join('');
    if (VOID_TAGS.has(this.tag)) return `<${this.tag}${attrs}>`;
    return `<${this.tag}${attrs}>${this.innerHtml()}</${this.tag}>`;
  }
}

function parseAttrs(raw) {
  const attrs = {};
  const re = /([^\s=/>"'`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(raw || ''))) {
    const k = m[1].toLowerCase();
    const v = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
    attrs[k] = decodeEntities(v);
  }
  return attrs;
}

function parseHtml(html) {
  const src = String(html || '');
  const root = new Node('#root');
  const stack = [root];
  const len = src.length;
  let i = 0;

  while (i < len) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      const t = decodeEntities(src.slice(i));
      if (t) { const n = new Node('#text', {}, stack[stack.length - 1]); n.data = t; stack[stack.length - 1].children.push(n); }
      break;
    }
    if (lt > i) {
      const t = decodeEntities(src.slice(i, lt));
      if (t) { const n = new Node('#text', {}, stack[stack.length - 1]); n.data = t; stack[stack.length - 1].children.push(n); }
    }
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end >= 0 ? end + 3 : len;
      continue;
    }
    if (src.startsWith('<!', lt) || src.startsWith('<?', lt)) {
      const gt = src.indexOf('>', lt + 2);
      i = gt >= 0 ? gt + 1 : len;
      continue;
    }
    // 找到闭合的 >（跳过引号内的 >）
    let gt = lt + 1;
    let quote = '';
    while (gt < len) {
      const ch = src[gt];
      if (quote) { if (ch === quote) quote = ''; }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
      gt++;
    }
    if (gt >= len) break;
    const raw = src.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!raw) continue;

    if (raw[0] === '/') {
      const closeTag = raw.slice(1).trim().split(/\s/)[0].toLowerCase();
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].tag === closeTag) { stack.length = k; break; }
      }
      continue;
    }

    const selfClose = raw.endsWith('/');
    const clean = selfClose ? raw.slice(0, -1).trim() : raw;
    const sp = clean.search(/[\s/]/);
    const tag = (sp < 0 ? clean : clean.slice(0, sp)).toLowerCase();
    if (!/^[a-z][a-z0-9:-]*$/i.test(tag)) continue;
    const attrStr = sp < 0 ? '' : clean.slice(sp + 1);
    const parent = stack[stack.length - 1];
    const el = new Node(tag, parseAttrs(attrStr), parent);
    parent.children.push(el);

    if (tag === 'script' || tag === 'style') {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      const rest = src.slice(i);
      const cm = closeRe.exec(rest);
      i = cm ? i + cm.index + cm[0].length : len;
      continue;
    }
    if (!selfClose && !VOID_TAGS.has(tag)) stack.push(el);
  }
  return root;
}

/* ---------------- 安全检查：识别 Legado 书源及不支持的脚本/反爬特性 ---------------- */
const JS_RE = /<js>|<\/js>|@js:|java\./i;
const JS_TAG_RE = /<js>([\s\S]*?)<\/js>/gi;
const AT_JS_RE = /@js:/i;
const WEBVIEW_RE = /["']?webView["']?\s*:\s*true/i;
const SCRIPT_DISABLED_ERR = '该书源包含动态脚本，当前脚本开关已关闭。如需使用，请先前往「设置 → 书源与安全」开启「启用 Legado 书源脚本」。';

function scriptDisabledError() {
  return Object.assign(new Error(SCRIPT_DISABLED_ERR), { status: 403 });
}

function hasScriptInUrl(spec) {
  const s = str(spec);
  if (!s) return false;
  if (JS_RE.test(s)) return true;
  const cleaned = s.replace(/\{\{\s*(?:key|page)\s*\}\}/gi, '');
  return /\{\{[^}]+\}\}/.test(cleaned);
}

function isTemplateJsExpr(inner) {
  const s = String(inner || '').trim();
  if (!s) return false;
  if (/^(?:key|page)$/i.test(s)) return false;
  if (/^(?:@@|@css:|@json:|@xpath:|\$\.|\$\[)/i.test(s)) return false;
  return /^(?:@js:|java\.|source\.|cache\.|cookie\.|baseUrl\b|result\b|key\b|page\b|book\b|chapter\b)|java\.|encodeURI|encodeURIComponent|JSON\.|String\(|Number\(/i.test(s);
}

function sourceHasScript(site) {
  if (!site || typeof site !== 'object') return false;
  if (site.hasScript === true) return true;
  if (hasScriptInUrl(site.searchUrl)) return true;
  const r = site.rule;
  if (!r || typeof r !== 'object') return false;
  if (r.headerScript) return true;
  const blob = flattenStrings({
    headers: r.headers,
    exploreUrl: r.exploreUrl,
    ruleExplore: r.ruleExplore,
    ruleSearch: r.ruleSearch,
    ruleBookInfo: r.ruleBookInfo,
    ruleToc: r.ruleToc,
    ruleContent: r.ruleContent,
  }).join('\n');
  if (JS_RE.test(blob)) return true;
  if (hasScriptInUrl(r.exploreUrl)) return true;
  for (const m of blob.matchAll(/\{\{([^}]+)\}\}/g)) {
    if (isTemplateJsExpr(m[1])) return true;
  }
  return false;
}

function flattenStrings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) flattenStrings(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) flattenStrings(x, out);
  return out;
}

function isLegadoSource(obj) {
  return !!(obj && typeof obj === 'object' && obj.bookSourceName && obj.bookSourceUrl);
}

// 兼容 Legado 2.0 扁平字段（ruleSearchUrl/ruleSearchList/ruleChapterList/ruleBookContent）→ 标准化为 3.0 结构
function normalizeLegadoRaw(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const searchUrl = str(raw.searchUrl || raw.ruleSearchUrl);
  let ruleSearch = raw.ruleSearch;
  if (!ruleSearch && (raw.ruleSearchList || raw.ruleSearchName)) {
    ruleSearch = {
      bookList: raw.ruleSearchList,
      name: raw.ruleSearchName,
      author: raw.ruleSearchAuthor,
      kind: raw.ruleSearchKind,
      lastChapter: raw.ruleSearchLastChapter,
      coverUrl: raw.ruleSearchCoverUrl,
      bookUrl: raw.ruleSearchNoteUrl,
      intro: raw.ruleSearchIntroduce,
    };
  }
  let ruleBookInfo = raw.ruleBookInfo;
  if (!ruleBookInfo && (raw.ruleChapterUrl || raw.ruleIntroduce || raw.ruleBookName)) {
    ruleBookInfo = {
      name: raw.ruleBookName,
      author: raw.ruleBookAuthor,
      intro: raw.ruleIntroduce,
      tocUrl: raw.ruleChapterUrl,
    };
  }
  let ruleToc = raw.ruleToc;
  if (!ruleToc && (raw.ruleChapterList || raw.ruleChapterName)) {
    ruleToc = {
      chapterList: raw.ruleChapterList,
      chapterName: raw.ruleChapterName,
      chapterUrl: raw.ruleContentUrl,
    };
  }
  let ruleContent = raw.ruleContent;
  if (!ruleContent && raw.ruleBookContent) {
    ruleContent = {
      content: raw.ruleBookContent,
      replaceRegex: raw.ruleContentReplace,
    };
  }
  const exploreUrl = typeof raw.exploreUrl === 'string'
    ? raw.exploreUrl.trim()
    : (Array.isArray(raw.exploreUrl) ? JSON.stringify(raw.exploreUrl) : str(raw.ruleFindUrl));
  let ruleExplore = raw.ruleExplore;
  if (!ruleExplore && (raw.ruleFindList || raw.ruleFindName)) {
    ruleExplore = {
      bookList: raw.ruleFindList,
      name: raw.ruleFindName,
      author: raw.ruleFindAuthor,
      kind: raw.ruleFindKind,
      lastChapter: raw.ruleFindLastChapter,
      coverUrl: raw.ruleFindCoverUrl,
      bookUrl: raw.ruleFindNoteUrl,
      intro: raw.ruleFindIntroduce,
    };
  }
  return { ...raw, searchUrl, exploreUrl, ruleExplore, ruleSearch, ruleBookInfo, ruleToc, ruleContent };
}

function cleanRuleFields(obj, { stripJs = true, requiredKeys = [] } = {}) {
  if (!obj || typeof obj !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const s = str(v);
    if (!s) continue;
    if (stripJs && !requiredKeys.includes(k) && JS_RE.test(s)) continue; // 开关关闭时，非核心展示字段含脚本安全剔除，不执行
    out[k] = s;
  }
  return Object.keys(out).length ? out : undefined;
}

function inspectLegadoSource(input, { allowScripts = false } = {}) {
  const raw = normalizeLegadoRaw(input);
  const reasons = [];
  if (!isLegadoSource(raw)) return { ok: false, reasons: ['不是标准 Legado 书源对象（缺少 bookSourceName 或 bookSourceUrl）'], hasScript: false };
  if (raw.enabled === false) reasons.push('书源本身标记为已禁用');
  if (raw.bookSourceType && Number(raw.bookSourceType) !== 0) reasons.push('非文本小说类书源（仅支持小说类型 0）');
  if (!str(raw.searchUrl)) reasons.push('缺少 searchUrl');
  if (!raw.ruleSearch || !str(raw.ruleSearch.bookList) || !str(raw.ruleSearch.name)) reasons.push('缺少 ruleSearch 书单规则');

  const coreBlob = flattenStrings({
    searchUrl: raw.searchUrl,
    header: raw.header,
    rsList: raw.ruleSearch && raw.ruleSearch.bookList,
    rsName: raw.ruleSearch && raw.ruleSearch.name,
    rsUrl: raw.ruleSearch && raw.ruleSearch.bookUrl,
    tocUrl: raw.ruleBookInfo && raw.ruleBookInfo.tocUrl,
    tocList: raw.ruleToc && raw.ruleToc.chapterList,
    tocName: raw.ruleToc && raw.ruleToc.chapterName,
    tocChUrl: raw.ruleToc && raw.ruleToc.chapterUrl,
    content: raw.ruleContent && raw.ruleContent.content,
  }).join('\n');

  const fullBlob = flattenStrings({
    searchUrl: raw.searchUrl,
    header: raw.header,
    ruleSearch: raw.ruleSearch,
    ruleBookInfo: raw.ruleBookInfo,
    ruleToc: raw.ruleToc,
    ruleContent: raw.ruleContent,
  }).join('\n');

  const urlHasJs = hasScriptInUrl(raw.searchUrl);
  const coreHasJs = JS_RE.test(coreBlob) || urlHasJs;
  const anyHasJs = JS_RE.test(fullBlob) || urlHasJs;

  if (!allowScripts && coreHasJs) {
    reasons.push('核心规则含 <js>/@js: 动态脚本（可在「设置 → 书源与安全」开启脚本开关后导入）');
  }
  if (WEBVIEW_RE.test(fullBlob)) reasons.push('依赖 webView 无头浏览器（不绕过站点反爬验证）');
  return { ok: reasons.length === 0, reasons, normalized: raw, hasScript: anyHasJs };
}

function convertLegadoSource(input, { allowScripts = false } = {}) {
  const check = inspectLegadoSource(input, { allowScripts });
  if (!check.ok) return { ok: false, name: str(input && input.bookSourceName) || '未命名书源', reasons: check.reasons };
  const raw = check.normalized;
  let headers = {};
  let headerScript = '';
  if (raw.header) {
    if (typeof raw.header === 'string') {
      let parsedHdr = null;
      try {
        const j = JSON.parse(raw.header);
        if (j && typeof j === 'object' && !Array.isArray(j)) parsedHdr = j;
      } catch { /* not JSON */ }
      if (parsedHdr) headers = parsedHdr;
      else if (allowScripts && JS_RE.test(raw.header)) headerScript = str(raw.header);
    } else if (typeof raw.header === 'object') {
      headers = raw.header;
    }
  }
  const stripJs = !allowScripts;
  const ruleSearch = cleanRuleFields(raw.ruleSearch, { stripJs, requiredKeys: ['bookList', 'name', 'bookUrl'] });
  const ruleBookInfo = cleanRuleFields(raw.ruleBookInfo, { stripJs, requiredKeys: ['tocUrl'] });
  const ruleToc = cleanRuleFields(raw.ruleToc, { stripJs, requiredKeys: ['chapterList', 'chapterName', 'chapterUrl'] });
  const ruleContent = cleanRuleFields(raw.ruleContent, { stripJs, requiredKeys: ['content'] });
  // 发现/推荐/分类/排行（exploreUrl & ruleExplore）：开关关闭时若无脚本也一并保留，含脚本则安全剔除
  let exploreUrl = '';
  let ruleExplore;
  const rawExploreStr = str(raw.exploreUrl);
  if (rawExploreStr && !WEBVIEW_RE.test(rawExploreStr)) {
    const exploreHasJs = hasScriptInUrl(rawExploreStr);
    const reBlob = flattenStrings(raw.ruleExplore).join('\n');
    const reHasJs = JS_RE.test(reBlob);
    if (allowScripts || (!exploreHasJs && !reHasJs)) {
      exploreUrl = rawExploreStr;
      ruleExplore = cleanRuleFields(raw.ruleExplore, { stripJs });
    }
  }
  const rule = {
    bookSourceUrl: str(raw.bookSourceUrl),
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(headerScript ? { headerScript } : {}),
    ...(exploreUrl ? { exploreUrl } : {}),
    ...(ruleExplore ? { ruleExplore } : {}),
    ruleSearch,
    ...(ruleBookInfo ? { ruleBookInfo } : {}),
    ...(ruleToc ? { ruleToc } : {}),
    ...(ruleContent ? { ruleContent } : {}),
  };
  const hasScript = allowScripts && (check.hasScript || !!headerScript || hasScriptInUrl(exploreUrl) || JS_RE.test(flattenStrings(ruleExplore).join('\n')));
  const group = str(raw.bookSourceGroup);
  return {
    ok: true,
    site: {
      name: str(raw.bookSourceName),
      kind: '资源站',
      driver: 'legado',
      ...(hasScript ? { hasScript: true } : {}),
      homeUrl: str(raw.bookSourceUrl),
      searchUrl: str(raw.searchUrl),
      rule,
      note: [group ? `分组：${group}` : '', str(raw.bookSourceComment).slice(0, 80)].filter(Boolean).join(' · ')
        || (hasScript ? 'Legado 书源（含脚本）' : 'Legado 声明式书源'),
    },
  };
}

function convertLegadoSearchOnly(input) {
  const raw = normalizeLegadoRaw(input);
  if (!isLegadoSource(raw) || raw.enabled === false || Number(raw.bookSourceType || 0) !== 0) return null;
  const isStatic = (value) => !JS_RE.test(value) && !WEBVIEW_RE.test(value);
  const searchUrl = str(raw.searchUrl);
  const header = flattenStrings(raw.header).join('\n');
  if (!searchUrl || !isStatic(searchUrl) || !isStatic(header)) return null;
  const templates = searchUrl.replace(/\{\{\s*(?:key|page)\s*\}\}/g, '');
  if (/\{\{|\}\}/.test(templates)) return null;
  const ruleSearch = {};
  for (const key of ['bookList', 'name', 'bookUrl', 'author', 'coverUrl', 'intro', 'kind', 'lastChapter']) {
    const value = str(raw.ruleSearch && raw.ruleSearch[key]);
    if (value && isStatic(value)) ruleSearch[key] = value;
  }
  if (!ruleSearch.bookList || !ruleSearch.name || !ruleSearch.bookUrl) return null;
  const source = convertLegadoSource({
    bookSourceName: raw.bookSourceName,
    bookSourceUrl: raw.bookSourceUrl,
    bookSourceGroup: raw.bookSourceGroup,
    header: raw.header,
    searchUrl,
    ruleSearch,
  });
  if (!source.ok) return null;
  source.site.note = '仅搜书 · 在原站阅读正文';
  return source.site;
}

/* ---------------- 声明式规则求值器（CSS / Jsoup / JSONPath / 正则） ---------------- */
function applyRegexSuffix(val, spec) {
  if (!spec) return val;
  const parts = spec.split('##');
  const pattern = parts[0];
  if (!pattern || pattern.length > 260) return val;
  const replacement = parts[1] || '';
  const onlyFirst = parts.length >= 3 && parts[2] === '';
  try {
    const re = new RegExp(pattern, onlyFirst ? '' : 'g');
    return String(val || '').replace(re, replacement);
  } catch {
    return val;
  }
}

function splitRuleAndRegex(rule) {
  const s = String(rule || '').trim();
  const idx = s.indexOf('##');
  if (idx < 0) return { expr: s, regexSpec: '' };
  return { expr: s.slice(0, idx).trim(), regexSpec: s.slice(idx + 2) };
}

function matchesSimpleSelector(node, sel) {
  if (!node || node.tag === '#text' || node.tag === '#root') return false;
  let s = sel.trim();
  if (!s || s === '*') return true;
  // 先提取 :not(...) 与 :contains(...)，避免内部 [attr] 被当成正向匹配
  const negChecks = [];
  s = s.replace(/:not\(([^()]+(?:\([^()]*\)[^()]*)*)\)/gi, (_, inner) => {
    if (inner.trim()) negChecks.push(inner.trim());
    return '';
  });
  const containsChecks = [];
  s = s.replace(/:contains\((['"]?)([^)'"]*)\1\)/gi, (_, __, txt) => {
    if (txt) containsChecks.push(txt);
    return '';
  });
  // 提取属性匹配 [k=v] / [k]
  const attrChecks = [];
  s = s.replace(/\[([^\]]+)\]/g, (_, inner) => {
    const m = /^([\w:-]+)\s*(?:([*^$~|]?=)\s*["']?([^"']*)["']?)?$/.exec(inner.trim());
    if (m) attrChecks.push({ k: m[1].toLowerCase(), op: m[2] || '', v: m[3] ?? '' });
    return '';
  });
  // 去掉其余伪类
  s = s.replace(/:[a-z-]+(?:\([^)]*\))?/gi, '');
  let tag = '';
  let id = '';
  const classes = [];
  for (const tok of s.matchAll(/([.#]?)([^.#]+)/g)) {
    if (tok[1] === '#') id = tok[2];
    else if (tok[1] === '.') classes.push(tok[2]);
    else tag = tok[2].toLowerCase();
  }
  if (tag && tag !== '*' && node.tag !== tag) return false;
  if (id && node.attr('id') !== id) return false;
  for (const c of classes) if (!node.hasClass(c)) return false;
  for (const a of attrChecks) {
    const actual = node.attr(a.k);
    if (!a.op) { if (!(a.k in node.attrs)) return false; }
    else if (a.op === '=') { if (actual !== a.v) return false; }
    else if (a.op === '*=') { if (!actual.includes(a.v)) return false; }
    else if (a.op === '^=') { if (!actual.startsWith(a.v)) return false; }
    else if (a.op === '$=') { if (!actual.endsWith(a.v)) return false; }
    else if (a.op === '~=') { if (!actual.split(/\s+/).includes(a.v)) return false; }
  }
  for (const sub of containsChecks) {
    if (!node.text().includes(sub)) return false;
  }
  for (const neg of negChecks) {
    const subs = neg.split(',').map((x) => x.trim()).filter(Boolean);
    if (subs.some((sub) => matchesSimpleSelector(node, sub))) return false;
  }
  return true;
}

function isXPathExpr(s) {
  return /^(?:@xpath:|\/\/|\/(?![/*])|\.\.?\/)/i.test(String(s || '').trim());
}

function unquoteXPathLit(s) {
  const t = String(s || '').trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
    return t.slice(1, -1);
  }
  return t;
}

function evalXPathAtom(node, expr) {
  const t = String(expr || '').trim();
  if (!t) return '';
  if (t.startsWith('@')) return node.attr(t.slice(1).toLowerCase());
  if (/^text\(\)$/i.test(t) || t === '.') return node.text().trim();
  const normM = /^normalize-space\(([^)]*)\)$/i.exec(t);
  if (normM) {
    const inner = normM[1].trim();
    const raw = (!inner || inner === '.' || /^text\(\)$/i.test(inner)) ? node.text() : evalXPathAtom(node, inner);
    return raw.replace(/\s+/g, ' ').trim();
  }
  if (/^string\(([^)]*)\)$/i.test(t)) return node.text().trim();
  return unquoteXPathLit(t);
}

function splitOutsideQuotes(s, keywordRe) {
  const parts = [];
  let quote = '';
  let depth = 0;
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === '[' || ch === '(') { depth++; continue; }
    if (ch === ']' || ch === ')') { depth = Math.max(0, depth - 1); continue; }
    if (depth === 0) {
      const m = keywordRe.exec(s.slice(i));
      if (m && m.index === 0) {
        parts.push(s.slice(last, i).trim());
        i += m[0].length - 1;
        last = i + 1;
      }
    }
  }
  parts.push(s.slice(last).trim());
  return parts;
}

function matchXPathPredicate(node, pred) {
  const p = String(pred || '').trim();
  if (!p) return true;
  const orParts = splitOutsideQuotes(p, /^\s+or\s+/i);
  if (orParts.length > 1) return orParts.some((sub) => matchXPathPredicate(node, sub));
  const andParts = splitOutsideQuotes(p, /^\s+and\s+/i);
  if (andParts.length > 1) return andParts.every((sub) => matchXPathPredicate(node, sub));

  const notM = /^not\(([\s\S]+)\)$/i.exec(p);
  if (notM) return !matchXPathPredicate(node, notM[1]);

  const containsM = /^(contains|starts-with)\(\s*([^,]+)\s*,\s*(['"][^'"]*['"])\s*\)$/i.exec(p);
  if (containsM) {
    const hay = evalXPathAtom(node, containsM[2]);
    const needle = unquoteXPathLit(containsM[3]);
    return containsM[1].toLowerCase() === 'contains' ? hay.includes(needle) : hay.startsWith(needle);
  }

  const cmpParts = splitOutsideQuotes(p, /^(!=|=)/);
  if (cmpParts.length === 2) {
    const lhs = evalXPathAtom(node, cmpParts[0]);
    const rhs = unquoteXPathLit(cmpParts[1]);
    const isNeq = p.slice(cmpParts[0].length).trim().startsWith('!=');
    return isNeq ? lhs !== rhs : lhs === rhs;
  }

  if (/^@([\w:-]+)$/.test(p)) return p.slice(1).toLowerCase() in (node.attrs || {});
  return !!node.elements().some((c) => c.tag === p.toLowerCase());
}

function splitXPathSteps(expr) {
  const steps = [];
  let i = 0;
  let axis = '/';
  while (i < expr.length) {
    if (expr.startsWith('//', i)) { axis = '//'; i += 2; }
    else if (expr[i] === '/') { axis = '/'; i += 1; }
    let start = i;
    let depth = 0;
    let quote = '';
    while (i < expr.length) {
      const ch = expr[i];
      if (quote) {
        if (ch === quote) quote = '';
        i++;
        continue;
      }
      if (ch === "'" || ch === '"') { quote = ch; i++; continue; }
      if (ch === '[') { depth++; i++; continue; }
      if (ch === ']') { depth = Math.max(0, depth - 1); i++; continue; }
      if (depth === 0 && ch === '/') break;
      i++;
    }
    const raw = expr.slice(start, i).trim();
    if (raw) steps.push({ axis, raw });
  }
  return steps;
}

function evalXPath(roots, rawExpr) {
  let expr = String(rawExpr || '').trim().replace(/^@xpath:/i, '').trim();
  if (!expr) return { nodes: [], prop: '' };
  let prop = '';
  const attrM = /\/@([\w:-]+)$/.exec(expr);
  if (attrM) {
    prop = attrM[1].toLowerCase();
    expr = expr.slice(0, -attrM[0].length);
  } else if (/\/text\(\)$/i.test(expr)) {
    prop = 'text';
    expr = expr.slice(0, -'/text()'.length);
  }

  const steps = splitXPathSteps(expr);
  let cur = roots;
  for (const st of steps) {
    if (st.raw === '.') continue;
    if (st.raw === '..') {
      const next = [];
      const seen = new Set();
      for (const n of cur) if (n.parent && !seen.has(n.parent)) { seen.add(n.parent); next.push(n.parent); }
      cur = next;
      continue;
    }
    // 解析 tag 与零个或多个 [...] 谓词
    const preds = [];
    let tagPart = st.raw;
    const brIdx = st.raw.indexOf('[');
    if (brIdx >= 0) {
      tagPart = st.raw.slice(0, brIdx).trim();
      let rest = st.raw.slice(brIdx);
      while (rest.startsWith('[')) {
        let depth = 0;
        let quote = '';
        let end = -1;
        for (let k = 0; k < rest.length; k++) {
          const ch = rest[k];
          if (quote) { if (ch === quote) quote = ''; continue; }
          if (ch === "'" || ch === '"') { quote = ch; continue; }
          if (ch === '[') depth++;
          else if (ch === ']') { depth--; if (depth === 0) { end = k; break; } }
        }
        if (end < 0) break;
        preds.push(rest.slice(1, end).trim());
        rest = rest.slice(end + 1).trim();
      }
    }
    const tag = (tagPart || '*').toLowerCase();
    const matched = [];
    const seen = new Set();
    for (const r of cur) {
      const pool = st.axis === '//' ? r.descendants() : r.elements();
      for (const el of pool) {
        if (!seen.has(el) && el.tag !== '#text' && el.tag !== '#root' && (tag === '*' || el.tag === tag)) {
          seen.add(el);
          matched.push(el);
        }
      }
    }
    let filtered = matched;
    for (const p of preds) {
      if (/^\d+$/.test(p)) {
        const idx = Number(p) - 1;
        filtered = idx >= 0 && idx < filtered.length ? [filtered[idx]] : [];
      } else if (/^last\(\)(?:\s*-\s*(\d+))?$/i.test(p)) {
        const lm = /^last\(\)(?:\s*-\s*(\d+))?$/i.exec(p);
        const idx = filtered.length - 1 - Number((lm && lm[1]) || 0);
        filtered = idx >= 0 && idx < filtered.length ? [filtered[idx]] : [];
      } else {
        filtered = filtered.filter((n) => matchXPathPredicate(n, p));
      }
    }
    cur = filtered;
    if (!cur.length) break;
  }
  return { nodes: cur, prop };
}

function queryCssSingle(roots, selector) {
  // 支持逗号并集、> 直接子代、空格后代
  const unions = selector.split(',').map((x) => x.trim()).filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const u of unions) {
    const parts = u.replace(/\s*>\s*/g, ' > ').split(/\s+/).filter(Boolean);
    let cur = roots;
    let direct = false;
    for (const p of parts) {
      if (p === '>') { direct = true; continue; }
      const next = [];
      const localSeen = new Set();
      for (const r of cur) {
        const pool = direct ? r.elements() : (r.tag === '#root' ? r.descendants() : [r, ...r.descendants()]);
        for (const el of pool) {
          if (!localSeen.has(el) && matchesSimpleSelector(el, p)) {
            localSeen.add(el);
            next.push(el);
          }
        }
      }
      cur = next;
      direct = false;
    }
    for (const el of cur) {
      if (!seen.has(el)) { seen.add(el); out.push(el); }
    }
  }
  return out;
}

function applyIndexFilter(arr, spec) {
  if (!spec || !arr.length) return arr;
  // 排除模式：!0:1 或 !0
  if (spec.startsWith('!')) {
    const drop = new Set();
    for (const p of spec.slice(1).split(':')) {
      const n = Number(p);
      if (!Number.isInteger(n)) continue;
      drop.add(n < 0 ? arr.length + n : n);
    }
    return arr.filter((_, i) => !drop.has(i));
  }
  // 切片 [start:end] 或 [0,2] 或单索引 .0 / .-1
  const clean = spec.replace(/^\[|\]$/g, '').trim();
  if (clean.includes(':')) {
    const [a, b] = clean.split(':');
    const start = a === '' ? 0 : (Number(a) < 0 ? Math.max(0, arr.length + Number(a)) : Number(a));
    const end = b === '' ? arr.length : (Number(b) < 0 ? arr.length + Number(b) + 1 : Number(b) + 1);
    return arr.slice(start, end);
  }
  const out = [];
  for (const p of clean.split(',')) {
    const n = Number(p.trim());
    if (!Number.isInteger(n)) continue;
    const idx = n < 0 ? arr.length + n : n;
    if (idx >= 0 && idx < arr.length) out.push(arr[idx]);
  }
  return out;
}

function selectElementsStep(nodes, step) {
  let s = step.trim();
  if (!s) return nodes;
  if (s === 'children') {
    const out = [];
    for (const n of nodes) out.push(...n.elements());
    return out;
  }

  // 解析末尾的 Legado 索引：如 .0 / .-1 / !0:1 / [0:5]
  let indexSpec = '';
  const excl = s.indexOf('!');
  if (excl > 0) { indexSpec = s.slice(excl); s = s.slice(0, excl); }
  else {
    const bm = /(\[-?\d+(?:[:,-]\d*)*\])$/.exec(s);
    if (bm) { indexSpec = bm[1]; s = s.slice(0, -bm[1].length); }
    else {
      const dm = /\.(-?\d+)$/.exec(s);
      if (dm) { indexSpec = dm[1]; s = s.slice(0, -dm[0].length); }
    }
  }

  // 转换 Jsoup 前缀：class.xxx / id.xxx / tag.xxx
  let css = s;
  if (s.startsWith('class.')) {
    css = s.slice(6).trim().split(/\s+/).filter(Boolean).map((c) => '.' + c).join('');
  } else if (s.startsWith('id.')) {
    css = '#' + s.slice(3).trim();
  } else if (s.startsWith('tag.')) {
    css = s.slice(4).trim();
  }

  const matched = queryCssSingle(nodes, css);
  return indexSpec ? applyIndexFilter(matched, indexSpec) : matched;
}

function evalJsonFilter(arr, filterExpr) {
  if (!Array.isArray(arr)) return [];
  const inner = String(filterExpr || '').trim().replace(/^\?\s*\(([\s\S]*)\)$/, '$1').trim();
  const cmp = /^@\.([\w.$-]+)\s*(==|!=|>=|<=|>|<)\s*(.+)$/.exec(inner);
  if (cmp) {
    const fieldPath = cmp[1].split('.');
    const op = cmp[2];
    let rhsRaw = cmp[3].trim();
    let rhs;
    if ((rhsRaw.startsWith("'") && rhsRaw.endsWith("'")) || (rhsRaw.startsWith('"') && rhsRaw.endsWith('"'))) {
      rhs = rhsRaw.slice(1, -1);
    } else if (rhsRaw === 'true') rhs = true;
    else if (rhsRaw === 'false') rhs = false;
    else if (rhsRaw === 'null') rhs = null;
    else if (!Number.isNaN(Number(rhsRaw))) rhs = Number(rhsRaw);
    else rhs = rhsRaw;
    return arr.filter((item) => {
      let cur = item;
      for (const f of fieldPath) { if (cur == null) return false; cur = cur[f]; }
      if (op === '==') return cur == rhs; // eslint-disable-line eqeqeq
      if (op === '!=') return cur != rhs; // eslint-disable-line eqeqeq
      if (op === '>') return Number(cur) > Number(rhs);
      if (op === '<') return Number(cur) < Number(rhs);
      if (op === '>=') return Number(cur) >= Number(rhs);
      if (op === '<=') return Number(cur) <= Number(rhs);
      return false;
    });
  }
  const truthy = /^@\.([\w.$-]+)$/.exec(inner);
  if (truthy) {
    const fieldPath = truthy[1].split('.');
    return arr.filter((item) => {
      let cur = item;
      for (const f of fieldPath) { if (cur == null) return false; cur = cur[f]; }
      return Boolean(cur);
    });
  }
  return arr;
}

function collectRecursive(node, key, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const x of node) collectRecursive(x, key, out);
    return out;
  }
  if (key in node && node[key] !== undefined && node[key] !== null) out.push(node[key]);
  for (const v of Object.values(node)) collectRecursive(v, key, out);
  return out;
}

function evalJsonPath(data, pathExpr) {
  let p = String(pathExpr || '').trim().replace(/^@?json:/i, '');
  if (p === '$' || p === '' || p === '$.') return Array.isArray(data) ? data : [data];
  p = p.replace(/^\$/, '');
  if (!p) return Array.isArray(data) ? data : [data];
  let cur = [data];
  // 词法切分：支持 ..key 递归搜索、.key、['key']、[*]、[0:5]、[?(@.a == true)]
  const tokens = [];
  let i = 0;
  while (i < p.length) {
    if (p.startsWith('..', i)) {
      i += 2;
      let j = i;
      while (j < p.length && p[j] !== '.' && p[j] !== '[') j++;
      tokens.push({ type: 'deep', key: p.slice(i, j) });
      i = j;
    } else if (p[i] === '.') {
      i++;
      let j = i;
      while (j < p.length && p[j] !== '.' && p[j] !== '[') j++;
      const k = p.slice(i, j);
      if (k) tokens.push({ type: 'prop', key: k });
      i = j;
    } else if (p[i] === '[') {
      let depth = 1;
      let j = i + 1;
      while (j < p.length && depth > 0) {
        if (p[j] === '[') depth++;
        else if (p[j] === ']') depth--;
        j++;
      }
      const inner = p.slice(i + 1, j - 1).trim();
      tokens.push({ type: 'bracket', inner });
      i = j;
    } else {
      let j = i;
      while (j < p.length && p[j] !== '.' && p[j] !== '[') j++;
      tokens.push({ type: 'prop', key: p.slice(i, j) });
      i = j;
    }
  }
  for (const tok of tokens) {
    const next = [];
    for (const item of cur) {
      if (item === null || item === undefined) continue;
      if (tok.type === 'deep') {
        if (tok.key) next.push(...collectRecursive(item, tok.key));
      } else if (tok.type === 'prop') {
        if (tok.key === '*') {
          if (Array.isArray(item)) next.push(...item);
          else if (typeof item === 'object') next.push(...Object.values(item));
        } else {
          const val = item[tok.key];
          if (val !== undefined && val !== null) next.push(val);
        }
      } else if (tok.type === 'bracket') {
        const inner = tok.inner;
        if ((inner.startsWith("'") && inner.endsWith("'")) || (inner.startsWith('"') && inner.endsWith('"'))) {
          const val = item[inner.slice(1, -1)];
          if (val !== undefined && val !== null) next.push(val);
        } else if (inner === '*' || inner === '') {
          if (Array.isArray(item)) next.push(...item);
          else if (typeof item === 'object') next.push(...Object.values(item));
        } else if (inner.startsWith('?')) {
          if (Array.isArray(item)) next.push(...evalJsonFilter(item, inner));
        } else if (Array.isArray(item)) {
          next.push(...applyIndexFilter(item, `[${inner}]`));
        }
      }
    }
    cur = next;
  }
  if (cur.length === 1 && Array.isArray(cur[0])) return cur[0];
  return cur;
}

/* ---------------- 脚本分段与受控运行时 ---------------- */
function pushTextOrAtJs(segs, chunk) {
  const idx = chunk.search(AT_JS_RE);
  if (idx < 0) {
    segs.push({ type: 'rule', code: chunk });
    return;
  }
  const left = chunk.slice(0, idx).trim();
  const right = chunk.slice(idx + 4).trim();
  if (left) segs.push({ type: 'rule', code: left });
  if (right) segs.push({ type: 'js', code: right });
}

function splitRuleSegments(rawRule) {
  const s = String(rawRule || '').trim();
  if (!s) return [];
  const firstTag = s.search(/<js>/i);
  const firstAt = s.search(AT_JS_RE);
  if (firstAt >= 0 && (firstTag < 0 || firstAt < firstTag)) {
    const segs = [];
    const left = s.slice(0, firstAt).trim();
    const right = s.slice(firstAt + 4).trim();
    if (left) segs.push({ type: 'rule', code: left });
    if (right) segs.push({ type: 'js', code: right });
    return segs;
  }
  const segs = [];
  let last = 0;
  JS_TAG_RE.lastIndex = 0;
  let m;
  while ((m = JS_TAG_RE.exec(s))) {
    const before = s.slice(last, m.index).trim();
    if (before) pushTextOrAtJs(segs, before);
    const code = m[1].trim();
    if (code) segs.push({ type: 'js', code });
    last = m.index + m[0].length;
  }
  const tail = s.slice(last).trim();
  if (tail) pushTextOrAtJs(segs, tail);
  return segs;
}

function createRuntime(site, encodeGbk, opts = {}) {
  return {
    allowScripts: !!opts.allowScripts,
    site: site || {},
    encodeGbk: typeof encodeGbk === 'function' ? encodeGbk : encodeURIComponent,
    vars: opts.vars || new Map(),
    cacheMap: opts.cacheMap || new Map(),
    cookieMap: opts.cookieMap || new Map(),
    ajaxBudget: opts.ajaxBudget || { count: 0 },
    syncHttp: opts.syncHttp,
    key: opts.key || '',
    page: Number(opts.page) || 1,
    book: opts.book || {},
    chapter: opts.chapter || {},
    jsDepth: Number(opts.jsDepth) || 0,
  };
}

function textFromCtx(ctx) {
  if (!ctx) return '';
  if (ctx.rawText !== undefined) return ctx.rawText;
  if (ctx.isJson) return typeof ctx.data === 'string' ? ctx.data : JSON.stringify(ctx.data ?? '');
  return ctx.node ? ctx.node.text() : '';
}

function execLegadoJs(code, ctx, rt, currentResult) {
  if (!rt || !rt.allowScripts) throw scriptDisabledError();
  if ((rt.jsDepth || 0) >= 3) throw new Error('书源脚本嵌套调用深度超过上限');
  const nextRt = { ...rt, jsDepth: (rt.jsDepth || 0) + 1 };
  const srcText = textFromCtx(ctx);
  const baseUrl = (ctx && ctx.baseUrl) || (rt.site && (rt.site.rule?.bookSourceUrl || rt.site.homeUrl)) || '';
  return runScript(code, {
    result: currentResult,
    baseUrl,
    key: rt.key || '',
    page: rt.page || 1,
    src: srcText,
    sourceObj: { ...(rt.site || {}), ...(rt.site?.rule || {}) },
    bookObj: rt.book || {},
    chapterObj: rt.chapter || {},
    vars: rt.vars,
    cacheMap: rt.cacheMap,
    cookieMap: rt.cookieMap,
    encodeGbk: rt.encodeGbk,
    initialCtx: ctx || null,
    makeCtxFromText: (text, url) => makeDocCtx({ text: String(text ?? ''), url: url || baseUrl, contentType: '' }),
    evalRuleString: (c, r) => evalString(c, r, nextRt),
    evalRuleElements: (c, r) => evalElements(c, r, nextRt),
    ...(rt.syncHttp ? { syncHttp: rt.syncHttp } : {}),
    ajaxBudget: rt.ajaxBudget,
  });
}

function evalDeclarativeElements(ctx, s) {
  // 先支持 || 回退
  for (const branch of s.split('||')) {
    let r = branch.trim();
    if (!r) continue;
    let reverse = false;
    if (r.startsWith('-')) { reverse = true; r = r.slice(1).trim(); }
    else if (r.startsWith('+')) { r = r.slice(1).trim(); }
    if (ctx.isJson || r.startsWith('$.') || r.startsWith('$[') || /^@?json:/i.test(r)) {
      const data = ctx.isJson ? ctx.data : (() => { try { return JSON.parse(ctx.rawText || ''); } catch { return null; } })();
      if (data !== null) {
        const res = evalJsonPath(data, r);
        if (res.length) {
          const out = res.map((d) => ({ isJson: true, data: d, baseUrl: ctx.baseUrl }));
          return reverse ? out.reverse() : out;
        }
      }
      continue;
    }
    if (isXPathExpr(r)) {
      const xp = evalXPath([ctx.node], r);
      if (xp.nodes.length) {
        const out = xp.nodes.map((n) => ({ isJson: false, node: n, baseUrl: ctx.baseUrl }));
        return reverse ? out.reverse() : out;
      }
      continue;
    }
    const clean = r.replace(/^@?(?:css|xpath):/i, '').replace(/^@@/, '');
    const steps = clean.split('@').map((x) => x.trim()).filter(Boolean);
    let nodes = [ctx.node];
    for (const st of steps) {
      nodes = selectElementsStep(nodes, st);
      if (!nodes.length) break;
    }
    if (nodes.length) {
      const out = nodes.map((n) => ({ isJson: false, node: n, baseUrl: ctx.baseUrl }));
      return reverse ? out.reverse() : out;
    }
  }
  return [];
}

function wrapJsArrayItem(item, baseUrl) {
  if (item && typeof item === 'object' && 'isJson' in item) return item;
  if (typeof item === 'string') {
    const t = item.trim();
    if (t.startsWith('{') || t.startsWith('[')) {
      try { return { isJson: true, data: JSON.parse(t), rawText: item, baseUrl }; } catch { /* fall through */ }
    }
    if (t.startsWith('<')) return { isJson: false, node: parseHtml(item), rawText: item, baseUrl };
  }
  return { isJson: true, data: item, baseUrl };
}

function evalElements(ctx, rawRule, rt) {
  const s = String(rawRule || '').trim();
  if (!s) return [];
  const segs = splitRuleSegments(s);
  if (!segs.some((seg) => seg.type === 'js')) return evalDeclarativeElements(ctx, s);
  if (!rt || !rt.allowScripts) throw scriptDisabledError();

  let curCtx = ctx;
  let curEls = null;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg.type === 'rule') {
      curEls = evalDeclarativeElements(curCtx, seg.code);
    } else {
      const input = curEls !== null ? curEls : textFromCtx(curCtx);
      const out = execLegadoJs(seg.code, curCtx, rt, input);
      if (Array.isArray(out)) {
        curEls = out.map((item) => wrapJsArrayItem(item, curCtx.baseUrl));
      } else {
        const txt = typeof out === 'object' && out !== null ? JSON.stringify(out) : String(out ?? '');
        curCtx = makeDocCtx({ text: txt, url: curCtx.baseUrl, contentType: '' });
        if (i === segs.length - 1 && curCtx.isJson && Array.isArray(curCtx.data)) {
          curEls = curCtx.data.map((d) => wrapJsArrayItem(d, curCtx.baseUrl));
        } else {
          curEls = null;
        }
      }
    }
  }
  return Array.isArray(curEls) ? curEls : [];
}

function extractValueFromNodes(nodes, prop) {
  const p = (prop || 'text').toLowerCase();
  if (p === 'text' || p === 'all') {
    return nodes.map((n) => n.text()).join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  if (p === 'textnodes') return nodes.map((n) => n.textNodes()).join('\n').trim();
  if (p === 'owntext') return nodes.map((n) => n.ownText()).filter(Boolean).join('\n').trim();
  if (p === 'html') return nodes.map((n) => n.innerHtml()).join('\n').trim();
  return nodes.map((n) => n.attr(p)).filter(Boolean)[0] || '';
}

function evalSingleRuleString(ctx, rule, rt) {
  const { expr, regexSpec } = splitRuleAndRegex(rule);
  if (!expr) return '';
  let val = '';
  if (expr.includes('{{') && expr.includes('}}')) {
    val = expr.replace(/\{\{([^}]+)\}\}/g, (_, inner) => {
      const trimmed = String(inner || '').trim();
      if (isTemplateJsExpr(trimmed)) {
        if (!rt || !rt.allowScripts) throw scriptDisabledError();
        const code = trimmed.replace(/^@js:/i, '');
        const out = execLegadoJs(code, ctx, rt, textFromCtx(ctx));
        return out === undefined || out === null ? '' : String(out);
      }
      return evalString(ctx, inner, rt);
    });
  } else if (ctx.isJson || expr.startsWith('$.') || expr.startsWith('@json:')) {
    const data = ctx.isJson ? ctx.data : (() => { try { return JSON.parse(ctx.rawText || ''); } catch { return null; } })();
    if (data !== null) {
      const arr = evalJsonPath(data, expr);
      val = arr.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join('\n');
    }
  } else if (isXPathExpr(expr)) {
    const xp = evalXPath([ctx.node], expr);
    if (xp.nodes.length) val = extractValueFromNodes(xp.nodes, xp.prop || 'text');
  } else {
    const clean = expr.replace(/^@css:/i, '').replace(/^@@/, '');
    const leadingAt = clean.startsWith('@');
    const parts = clean.split('@').map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return '';
    const last = parts[parts.length - 1];
    const isAttr = (leadingAt && parts.length === 1)
      || /^(text|textnodes|owntext|html|all|href|src|title|alt|content|value|onclick|onchange|onmousedown|action|rel|target|id|class|name|style|poster|original|srcset|data-[\w-]+|aria-[\w-]+)$/i.test(last);
    const selSteps = isAttr ? parts.slice(0, -1) : parts;
    const prop = isAttr ? last : 'text';
    let nodes = [ctx.node];
    for (const st of selSteps) {
      nodes = selectElementsStep(nodes, st);
      if (!nodes.length) break;
    }
    if (nodes.length) val = extractValueFromNodes(nodes, prop);
  }
  return applyRegexSuffix(val, regexSpec).trim();
}

function evalDeclarativeString(ctx, s, rt) {
  // || 回退
  for (const orBranch of s.split('||')) {
    // && 合并
    const andParts = orBranch.split('&&').map((x) => x.trim()).filter(Boolean);
    const pieces = andParts.map((p) => evalSingleRuleString(ctx, p, rt)).filter(Boolean);
    if (pieces.length) return pieces.join('\n').trim();
  }
  return '';
}

function evalString(ctx, rawRule, rt) {
  const s = String(rawRule || '').trim();
  if (!s) return '';
  const segs = splitRuleSegments(s);
  if (!segs.some((seg) => seg.type === 'js')) return evalDeclarativeString(ctx, s, rt);
  if (!rt || !rt.allowScripts) throw scriptDisabledError();

  let curCtx = ctx;
  let curVal = textFromCtx(ctx);
  for (const seg of segs) {
    if (seg.type === 'rule') {
      if (seg.code.startsWith('##')) curVal = applyRegexSuffix(curVal, seg.code.slice(2));
      else curVal = evalDeclarativeString(curCtx, seg.code, rt);
    } else {
      const out = execLegadoJs(seg.code, curCtx, rt, curVal);
      if (out && typeof out === 'object' && !Array.isArray(out) && out.node) {
        curCtx = out;
        curVal = out.node.text();
      } else if (typeof out === 'object' && out !== null) {
        curVal = JSON.stringify(out);
        curCtx = makeDocCtx({ text: curVal, url: curCtx.baseUrl, contentType: 'application/json' });
      } else {
        curVal = String(out ?? '');
        curCtx = makeDocCtx({ text: curVal, url: curCtx.baseUrl, contentType: '' });
      }
    }
  }
  return String(curVal ?? '').trim();
}

/* ---------------- 请求构造与执行 ---------------- */
function resolveSiteHeaders(rule, baseUrl, rt) {
  const out = {};
  const emptyCtx = { isJson: false, node: parseHtml(''), rawText: '', baseUrl };
  if (rule && rule.headers && typeof rule.headers === 'object') {
    for (const [k, v] of Object.entries(rule.headers)) {
      if (typeof v === 'string' && (JS_RE.test(v) || (v.includes('{{') && v.includes('}}')))) {
        if (!rt || !rt.allowScripts) throw scriptDisabledError();
        const resolved = evalString(emptyCtx, v, rt);
        if (resolved) out[k] = resolved;
      } else if (v !== undefined && v !== null && String(v) !== '') {
        out[k] = String(v);
      }
    }
  }
  if (rule && rule.headerScript) {
    if (!rt || !rt.allowScripts) throw scriptDisabledError();
    const raw = evalString(emptyCtx, rule.headerScript, rt);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') Object.assign(out, parsed);
      } catch { /* ignore invalid header JSON */ }
    }
  }
  return out;
}

function parseLooseJsonObject(raw) {
  const s = String(raw || '').trim();
  if (!s) return {};
  try {
    const parsed = JSON.parse(s);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { /* fallback to lenient parser */ }

  let out = '';
  let i = 0;
  const len = s.length;
  while (i < len) {
    const ch = s[i];
    if (ch === "'" || ch === '"') {
      const q = ch;
      out += '"';
      i++;
      while (i < len) {
        const c = s[i];
        if (c === '\\' && i + 1 < len) {
          const next = s[i + 1];
          if (q === "'" && next === "'") out += "'";
          else if (q === "'" && next === '"') out += '\\"';
          else out += '\\' + next;
          i += 2;
          continue;
        }
        if (c === q) {
          i++;
          break;
        }
        if (c === '"' && q === "'") out += '\\"';
        else if (c === '\n') out += '\\n';
        else if (c === '\r') out += '\\r';
        else if (c === '\t') out += '\\t';
        else out += c;
        i++;
      }
      out += '"';
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[\w$-]/.test(s[j])) j++;
      const ident = s.slice(i, j);
      let k = j;
      while (k < len && /\s/.test(s[k])) k++;
      if (s[k] === ':') {
        const prev = out.trimEnd().slice(-1);
        if (prev === '{' || prev === ',') {
          out += '"' + ident + '"';
          i = j;
          continue;
        }
      }
      out += ident;
      i = j;
      continue;
    }
    if (ch === ',') {
      let k = i + 1;
      while (k < len && /\s/.test(s[k])) k++;
      if (s[k] === '}' || s[k] === ']') {
        i++;
        continue;
      }
    }
    out += ch;
    i++;
  }
  try {
    const parsed = JSON.parse(out);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function splitUrlAndOptions(rawSpec) {
  const spec = String(rawSpec || '').trim();
  const m = /,\s*\{/.exec(spec);
  if (m && m.index > 0 && spec.endsWith('}')) {
    const braceStart = m.index + m[0].length - 1;
    return {
      urlPart: spec.slice(0, m.index).trim(),
      optsPart: spec.slice(braceStart),
    };
  }
  return { urlPart: spec, optsPart: '' };
}

function parseLegadoUrlSpec(rawSpec, baseUrl, vars, encodeGbk, rt) {
  let spec = String(rawSpec || '').trim();
  const segs = splitRuleSegments(spec);
  if (segs.some((seg) => seg.type === 'js')) {
    if (!rt || !rt.allowScripts) throw scriptDisabledError();
    const urlRt = { ...rt, key: vars.key ?? rt.key ?? '', page: vars.page ?? rt.page ?? 1 };
    let cur = '';
    for (const seg of segs) {
      if (seg.type === 'rule') {
        const filled = seg.code
          .replace(/\{\{\s*key\s*\}\}|\{q\}/gi, String(urlRt.key || ''))
          .replace(/\{\{\s*page\s*\}\}/gi, String(urlRt.page || 1));
        cur = cur ? cur + filled : filled;
      } else {
        const out = execLegadoJs(seg.code, { isJson: false, node: parseHtml(''), rawText: '', baseUrl }, urlRt, cur);
        cur = typeof out === 'object' && out !== null ? JSON.stringify(out) : String(out ?? '');
      }
    }
    spec = cur.trim();
  }

  let opts = {};
  // Legado 格式：/search.php,{"method":"POST","body":"key={{key}}","charset":"gbk"}（支持单引号与非严格 JSON）
  const split = splitUrlAndOptions(spec);
  if (split.optsPart) {
    spec = split.urlPart;
    opts = parseLooseJsonObject(split.optsPart);
  }
  if (opts.webView) throw new Error('该书源要求使用 webView 浏览器，已跳过以遵循反爬限制');
  const cs = String(opts.charset || 'utf-8').toLowerCase();
  const isGbk = /gbk|gb2312|gb18030/.test(cs);
  const encodeVal = (v) => (isGbk ? encodeGbk(v) : encodeURIComponent(v));
  const fill = (tpl, encodeKey) => {
    let out = String(tpl || '')
      .replace(/\{\{\s*key\s*\}\}|\{q\}/gi, encodeKey ? encodeVal(vars.key || '') : (vars.key || ''))
      .replace(/\{\{\s*page\s*\}\}/gi, String(vars.page || 1));
    if (out.includes('{{') && out.includes('}}')) {
      if (!rt || !rt.allowScripts) throw scriptDisabledError();
      const urlRt = { ...rt, key: vars.key ?? rt.key ?? '', page: vars.page ?? rt.page ?? 1 };
      out = out.replace(/\{\{([^}]+)\}\}/g, (_, expr) => {
        const v = execLegadoJs(expr, { isJson: false, node: parseHtml(''), rawText: '', baseUrl }, urlRt, '');
        return v === undefined || v === null ? '' : String(v);
      });
    }
    return out;
  };

  const url = absUrl(fill(spec, true), baseUrl);
  if (!url || !/^https?:\/\//i.test(url)) throw new Error('书源生成的请求地址无效');
  const method = String(opts.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
  const body = opts.body ? fill(opts.body, !String(opts.body).trim().startsWith('{')) : undefined;
  const headers = {};
  if (opts.headers && typeof opts.headers === 'object') {
    for (const [hk, hv] of Object.entries(opts.headers)) {
      headers[hk] = typeof hv === 'string' && hv.includes('{{') ? fill(hv, false) : hv;
    }
  }
  if (method === 'POST' && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = body && body.trim().startsWith('{')
      ? 'application/json; charset=utf-8'
      : 'application/x-www-form-urlencoded; charset=' + (isGbk ? 'gbk' : 'utf-8');
  }
  return { url, method, body, headers, charset: isGbk ? 'gb18030' : 'utf-8' };
}

function decodeBuf(buf, contentType, hintCharset) {
  const m = /charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(contentType || '');
  const csFromHeader = m ? (/gb2312|gbk/i.test(m[1]) ? 'gb18030' : m[1]) : '';
  const head = buf.toString('latin1', 0, Math.min(buf.length, 1024));
  const mm = /charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(head);
  const csFromMeta = mm && /gb2312|gbk|gb18030/i.test(mm[1]) ? 'gb18030' : '';
  const cs = csFromHeader || csFromMeta || hintCharset || 'utf-8';
  try { return new TextDecoder(cs).decode(buf); } catch { return buf.toString('utf8'); }
}

function formatFetchError(e) {
  if (!e) return '网络请求失败';
  if (e.name === 'AbortError') return '请求超时';
  const cause = e.cause;
  const detail = cause && (cause.code || cause.message);
  return detail ? `连接失败 (${detail})` : (e.message || String(e));
}

async function fetchPage({ url, method = 'GET', body, headers = {}, charset = 'utf-8', timeoutMs = 15000, cookieMap = null }) {
  const parsedUrl = new URL(url);
  const hasHdr = (name) => Object.keys(headers || {}).some((k) => k.toLowerCase() === name);
  const cookieVal = (!hasHdr('cookie') && cookieMap) ? getCookieFromMap(cookieMap, url, parsedUrl.origin, '') : '';
  const fullHeaders = {
    'User-Agent': BROWSER_UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    ...(!hasHdr('referer') ? { Referer: parsedUrl.origin + '/' } : {}),
    ...(cookieVal ? { Cookie: cookieVal } : {}),
    ...headers,
  };
  const host = parsedUrl.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  // 检测到系统代理时（GET 与 POST 均支持）优先走 proxy.js 隧道
  if (!isLocal && getProxyUrl()) {
    try {
      const pr = await fetchWithProxy(url, { method, body, headers: fullHeaders, timeoutMs, maxBytes: 8 * 1024 * 1024 });
      if (pr) {
        if (cookieMap && pr.setCookies && pr.setCookies.length) mergeSetCookies(cookieMap, pr.url || url, pr.setCookies);
        const text = decodeBuf(pr.buf, pr.contentType, charset);
        return { status: pr.status, url: pr.url, contentType: pr.contentType, text };
      }
    } catch { /* fallback to direct */ }
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method, body, headers: fullHeaders, redirect: 'follow', signal: ctrl.signal });
    const sc = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    if (cookieMap && sc.length) mergeSetCookies(cookieMap, res.url || url, sc);
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, url: res.url || url, contentType: ct, text: decodeBuf(buf, ct, charset) };
  } catch (e) {
    throw new Error(formatFetchError(e));
  } finally {
    clearTimeout(timer);
  }
}

function makeDocCtx(page) {
  const trimmed = page.text.trim();
  if (page.contentType.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return { isJson: true, data: JSON.parse(trimmed), rawText: page.text, baseUrl: page.url };
    } catch { /* treat as html */ }
  }
  return { isJson: false, node: parseHtml(page.text), rawText: page.text, baseUrl: page.url };
}

function checkBlocked(page) {
  if (page.status === 202 || page.status === 403 || page.status === 429) {
    throw new Error(`站点返回 HTTP ${page.status}（可能触发防爬或访问限制）`);
  }
  if (page.status === 404) {
    throw new Error('页面不存在（HTTP 404，书源地址可能已失效）');
  }
  if (page.status >= 500) {
    throw new Error(`站点服务器异常（HTTP ${page.status}）`);
  }
  const head = page.text.slice(0, 2200);
  if (/<title>[^<]*(验证码|安全验证|人机验证|Just a moment|Attention Required)/i.test(head) || /cf-challenge|turnstile/i.test(head)) {
    throw new Error('站点触发了验证码或人机验证，已停止请求');
  }
}

/* ---------------- 对外操作：搜书 / 发现分类排行 / 书籍详情 / 目录 / 单章正文 / 合并为 TXT ---------------- */
function cleanIntroText(raw) {
  return decodeEntities(String(raw || ''))
    .replace(/^\s*(?:内容简介|作品简介|简介|文案)[：:]\s*/i, '')
    .replace(/\r?\n[ \t]*\r?\n+/g, '\n')
    .trim();
}

function safeEvalStr(ctx, rule, rt) {
  if (!rule) return '';
  try {
    return evalString(ctx, rule, rt);
  } catch (e) {
    if (e && e.status === 403) throw e;
    return '';
  }
}

function extractBookCards(ctx, pageUrl, site, rowRule, fallbackRule, rt, limit = 24) {
  const rule = site.rule || {};
  const pickRule = (k) => (rowRule && rowRule[k]) || (fallbackRule && fallbackRule[k]) || '';
  const listRule = pickRule('bookList');
  const nameRule = pickRule('name');
  if (!listRule || !nameRule) return [];
  let workCtx = ctx;
  const initRule = pickRule('init');
  if (initRule) {
    const initVal = evalString(workCtx, initRule, rt);
    if (initVal) workCtx = makeDocCtx({ text: initVal, url: pageUrl, contentType: '' });
  }
  const rows = evalElements(workCtx, listRule, rt);
  const hasToc = !!(rule.ruleToc && rule.ruleToc.chapterList && rule.ruleContent && rule.ruleContent.content);
  const hasBookInfo = !!(rule.ruleBookInfo && (rule.ruleBookInfo.intro || rule.ruleBookInfo.coverUrl || rule.ruleBookInfo.author));
  const origin = String(rule.bookSourceUrl || site.homeUrl || '').replace(/\/+$/, '');
  const out = [];
  for (const row of rows.slice(0, limit)) {
    rt.book = { origin };
    const title = safeEvalStr(row, nameRule, rt).replace(/\s+/g, ' ').trim();
    if (!title) continue;
    rt.book.name = title;
    rt.book.title = title;
    const author = safeEvalStr(row, pickRule('author'), rt).replace(/^作者[：:]\s*/, '').replace(/\s+/g, ' ').trim();
    rt.book.author = author;
    const rawBookUrl = safeEvalStr(row, pickRule('bookUrl'), rt);
    const url = splitUrlAndOptions(rawBookUrl).optsPart ? rawBookUrl : absUrl(rawBookUrl, pageUrl);
    rt.book.bookUrl = url;
    const coverUrl = absUrl(safeEvalStr(row, pickRule('coverUrl'), rt), pageUrl);
    const intro = cleanIntroText(safeEvalStr(row, pickRule('intro'), rt));
    const kind = safeEvalStr(row, pickRule('kind'), rt);
    const lastCh = safeEvalStr(row, pickRule('lastChapter'), rt).replace(/\s+/g, ' ').trim();
    const wordCount = safeEvalStr(row, pickRule('wordCount'), rt).replace(/\s+/g, ' ').trim().slice(0, 40);
    out.push({
      sourceId: site.id,
      sourceName: site.name,
      sourceKind: site.kind || '资源站',
      title,
      author,
      status: /完结|完本/.test(kind) ? '完结' : (/连载/.test(kind) ? '连载' : ''),
      tags: toList(kind).slice(0, 5),
      summary: intro.slice(0, 420),
      lastChapter: lastCh.slice(0, 120),
      wordCount,
      url,
      coverUrl,
      downloads: [],
      canPullChapters: hasToc && !!url,
      hasBookInfo: hasBookInfo && !!url,
    });
  }
  return out;
}

async function searchLegado(site, query, encodeGbk, opts = {}) {
  const q = str(query);
  if (!q) return [];
  const rt = createRuntime(site, encodeGbk, { ...opts, key: q, page: 1 });
  if (!rt.allowScripts && sourceHasScript(site)) throw scriptDisabledError();
  const rule = site.rule || {};
  const rs = rule.ruleSearch || {};
  if (!rs.bookList || !rs.name) throw new Error('书源缺少 ruleSearch.bookList 或 name 规则');
  const baseUrl = rule.bookSourceUrl || site.homeUrl || site.searchUrl;
  const siteHeaders = resolveSiteHeaders(rule, baseUrl, rt);
  const reqSpec = parseLegadoUrlSpec(site.searchUrl, baseUrl, { key: q, page: 1 }, rt.encodeGbk, rt);
  reqSpec.headers = { ...siteHeaders, ...reqSpec.headers };
  const page = await fetchPage({ ...reqSpec, cookieMap: rt.cookieMap });
  checkBlocked(page);
  const ctx = makeDocCtx(page);
  return extractBookCards(ctx, page.url, site, rs, null, rt, 20);
}

function parseLegadoExploreCategories(site, encodeGbk, opts = {}) {
  const rule = site && site.rule ? site.rule : {};
  let raw = str(rule.exploreUrl);
  if (!raw) return [];
  const rt = createRuntime(site, encodeGbk, opts);
  const baseUrl = rule.bookSourceUrl || site.homeUrl || '';
  if (JS_RE.test(raw)) {
    if (!rt.allowScripts) throw scriptDisabledError();
    raw = evalString({ isJson: false, node: parseHtml(''), rawText: '', baseUrl }, raw, rt);
  }
  const trimmed = String(raw || '').trim();
  if (!trimmed) return [];
  const cats = [];
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (!item || typeof item !== 'object') continue;
          const title = str(item.title);
          const url = str(item.url);
          if (!title) continue;
          cats.push({ title, url, isGroup: !url });
          if (cats.length >= 120) break;
        }
        return cats;
      }
    } catch { /* fall through to text lines */ }
  }
  for (const line of trimmed.split(/\r?\n|&&/)) {
    const s = line.trim();
    if (!s) continue;
    const sep = s.indexOf('::');
    if (sep < 0) {
      cats.push({ title: s, url: '', isGroup: true });
    } else {
      const title = s.slice(0, sep).trim();
      const url = s.slice(sep + 2).trim();
      if (title) cats.push({ title, url, isGroup: !url });
    }
    if (cats.length >= 120) break;
  }
  return cats;
}

async function fetchLegadoExplore(site, exploreUrl, pageNum = 1, encodeGbk, opts = {}) {
  const rt = createRuntime(site, encodeGbk, { ...opts, page: Math.max(1, Number(pageNum) || 1) });
  if (!rt.allowScripts && (sourceHasScript(site) || hasScriptInUrl(exploreUrl))) throw scriptDisabledError();
  const rule = site.rule || {};
  const re = rule.ruleExplore || {};
  const rs = rule.ruleSearch || {};
  if (!(re.bookList || rs.bookList) || !(re.name || rs.name)) {
    throw new Error('书源缺少 ruleExplore / ruleSearch 列表解析规则');
  }
  const baseUrl = rule.bookSourceUrl || site.homeUrl || '';
  const siteHeaders = resolveSiteHeaders(rule, baseUrl, rt);
  const reqSpec = parseLegadoUrlSpec(exploreUrl, baseUrl, { key: '', page: rt.page }, rt.encodeGbk, rt);
  reqSpec.headers = { ...siteHeaders, ...reqSpec.headers };
  const page = await fetchPage({ ...reqSpec, cookieMap: rt.cookieMap });
  checkBlocked(page);
  const ctx = makeDocCtx(page);
  const results = extractBookCards(ctx, page.url, site, re, rs, rt, 24);
  const supportsPaging = /\{\{\s*page\s*\}\}|<js>|@js:/i.test(String(exploreUrl || ''));
  return { results, page: rt.page, hasMore: results.length > 0 && supportsPaging };
}

function extractBookMeta(ctx, pageUrl, rb, rt) {
  if (!rb) return { title: '', author: '', summary: '', coverUrl: '', kind: '', tags: [], status: '', wordCount: '', lastChapter: '' };
  const title = safeEvalStr(ctx, rb.name, rt).replace(/\s+/g, ' ').trim();
  const author = safeEvalStr(ctx, rb.author, rt).replace(/^作者[：:]\s*/, '').replace(/\s+/g, ' ').trim();
  const summary = rb.intro ? cleanIntroText(safeEvalStr(ctx, rb.intro, rt)).slice(0, 800) : '';
  const coverUrl = rb.coverUrl ? absUrl(safeEvalStr(ctx, rb.coverUrl, rt), pageUrl) : '';
  const kind = safeEvalStr(ctx, rb.kind, rt);
  const wordCount = safeEvalStr(ctx, rb.wordCount, rt).replace(/\s+/g, ' ').trim().slice(0, 40);
  const lastChapter = safeEvalStr(ctx, rb.lastChapter, rt).replace(/\s+/g, ' ').trim().slice(0, 120);
  return {
    title,
    author,
    summary,
    coverUrl,
    kind,
    tags: toList(kind).slice(0, 5),
    status: /完结|完本/.test(kind) ? '完结' : (/连载/.test(kind) ? '连载' : ''),
    wordCount,
    lastChapter,
  };
}

async function fetchLegadoBookInfo(site, bookUrl, encodeGbk, opts = {}) {
  const rule = site.rule || {};
  const origin = String(rule.bookSourceUrl || site.homeUrl || '').replace(/\/+$/, '');
  const rt = createRuntime(site, encodeGbk, { ...opts, book: { origin, ...(opts.book || { bookUrl }) } });
  if (!rt.allowScripts && sourceHasScript(site)) throw scriptDisabledError();
  const rb = rule.ruleBookInfo || {};
  const baseUrl = rule.bookSourceUrl || site.homeUrl || bookUrl;
  const headers = resolveSiteHeaders(rule, baseUrl, rt);
  const bookReq = resolveUrlMaybeSpec(bookUrl, baseUrl, rt.encodeGbk, rt, headers);
  const bookPage = await fetchPage({ ...bookReq, cookieMap: rt.cookieMap });
  checkBlocked(bookPage);
  let ctx = makeDocCtx(bookPage);
  if (rb.init) {
    const initVal = evalString(ctx, rb.init, rt);
    if (initVal) ctx = makeDocCtx({ text: initVal, url: bookPage.url, contentType: '' });
  }
  return extractBookMeta(ctx, bookPage.url, rb, rt);
}

function resolveUrlMaybeSpec(rawUrl, baseUrl, encodeGbk, rt, defaultHeaders) {
  const split = splitUrlAndOptions(rawUrl);
  if (split.optsPart) {
    const spec = parseLegadoUrlSpec(rawUrl, baseUrl, {}, encodeGbk, rt);
    spec.headers = { ...defaultHeaders, ...spec.headers };
    return spec;
  }
  return { url: absUrl(split.urlPart, baseUrl) || split.urlPart, method: 'GET', headers: defaultHeaders };
}

function htmlContentToText(html) {
  const s = String(html || '');
  if (!/<(?:p|br|div|span|a|h[1-6]|li|section|article|script|style)\b/i.test(s)) return decodeEntities(s);
  return parseHtml(s).text();
}

function evalUrlCandidates(ctx, rawRule, rt) {
  const s = String(rawRule || '').trim();
  if (!s) return [];
  const segs = splitRuleSegments(s);
  if (segs.some((seg) => seg.type === 'js') || s.includes('{{')) {
    const single = safeEvalStr(ctx, s, rt);
    return single ? single.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : [];
  }
  const out = [];
  for (const branch of s.split('||')) {
    const { expr, regexSpec } = splitRuleAndRegex(branch.trim());
    if (!expr) continue;
    let items = [];
    if (isXPathExpr(expr)) {
      const xp = evalXPath([ctx.node], expr);
      const prop = xp.prop || 'href';
      items = xp.nodes.map((n) => (prop === 'text' ? n.text() : n.attr(prop)));
    } else if (ctx.isJson || expr.startsWith('$.') || expr.startsWith('@json:')) {
      const val = safeEvalStr(ctx, branch, rt);
      items = val ? val.split(/\r?\n/) : [];
    } else {
      const clean = expr.replace(/^@css:/i, '').replace(/^@@/, '');
      const parts = clean.split('@').map((x) => x.trim()).filter(Boolean);
      const last = parts[parts.length - 1] || '';
      const isAttr = /^(href|src|url|text|html|all|title|data-[\w-]+)$/i.test(last);
      const selSteps = isAttr ? parts.slice(0, -1) : parts;
      const prop = isAttr ? last.toLowerCase() : 'href';
      let nodes = [ctx.node];
      for (const st of selSteps) {
        nodes = selectElementsStep(nodes, st);
        if (!nodes.length) break;
      }
      items = nodes.map((n) => (prop === 'text' ? n.text() : n.attr(prop)));
    }
    const cleanItems = items.map((v) => applyRegexSuffix(v, regexSpec).trim()).filter(Boolean);
    if (cleanItems.length) {
      out.push(...cleanItems);
      break;
    }
  }
  return out;
}

async function fetchLegadoToc(site, bookUrl, encodeGbk, opts = {}) {
  const rule = site.rule || {};
  const origin = String(rule.bookSourceUrl || site.homeUrl || '').replace(/\/+$/, '');
  const rt = createRuntime(site, encodeGbk, { ...opts, book: { origin, ...(opts.book || { bookUrl }) } });
  if (!rt.allowScripts && sourceHasScript(site)) throw scriptDisabledError();
  const rtoc = rule.ruleToc || {};
  const rb = rule.ruleBookInfo || {};
  if (!rtoc.chapterList || !rtoc.chapterName) throw new Error('书源缺少 ruleToc 目录规则');
  const baseUrl = rule.bookSourceUrl || site.homeUrl || bookUrl;
  const headers = resolveSiteHeaders(rule, baseUrl, rt);
  const bookReq = resolveUrlMaybeSpec(bookUrl, baseUrl, rt.encodeGbk, rt, headers);
  const bookPage = await fetchPage({ ...bookReq, cookieMap: rt.cookieMap });
  checkBlocked(bookPage);
  let tocPage = bookPage;
  let tocCtx = makeDocCtx(bookPage);
  if (rb.init) {
    const initVal = evalString(tocCtx, rb.init, rt);
    if (initVal) tocCtx = makeDocCtx({ text: initVal, url: bookPage.url, contentType: '' });
  }
  const meta = extractBookMeta(tocCtx, bookPage.url, rb, rt);
  rt.book = { ...rt.book, ...meta, name: meta.title || rt.book.name || '' };
  if (rb.tocUrl) {
    const nextRaw = evalString(tocCtx, rb.tocUrl, rt);
    if (nextRaw) {
      const reqSpec = parseLegadoUrlSpec(nextRaw, bookPage.url, {}, rt.encodeGbk, rt);
      reqSpec.headers = { ...headers, ...reqSpec.headers };
      if (reqSpec.url !== bookPage.url) {
        tocPage = await fetchPage({ ...reqSpec, cookieMap: rt.cookieMap });
        checkBlocked(tocPage);
        tocCtx = makeDocCtx(tocPage);
      }
    }
  }

  const chapters = [];
  const seen = new Set();
  const seenTocUrls = new Set([tocPage.url]);
  const tocQueue = [];
  const MAX_TOC_PAGES = 30;
  let tocPagesFetched = 0;

  const collectTocPage = (pageObj, ctxObj) => {
    let workCtx = ctxObj;
    if (rtoc.init) {
      const initVal = evalString(workCtx, rtoc.init, rt);
      if (initVal) workCtx = makeDocCtx({ text: initVal, url: pageObj.url, contentType: '' });
    }
    const rows = evalElements(workCtx, rtoc.chapterList, rt);
    for (const row of rows) {
      const title = evalString(row, rtoc.chapterName, rt).replace(/\s+/g, ' ').trim();
      const rawChUrl = evalString(row, rtoc.chapterUrl || 'href', rt);
      const url = splitUrlAndOptions(rawChUrl).optsPart ? rawChUrl : absUrl(rawChUrl, pageObj.url);
      if (!title || !url || seen.has(url)) continue;
      seen.add(url);
      chapters.push({ title, url });
    }
    if (rtoc.nextTocUrl) {
      for (const nextRaw of evalUrlCandidates(workCtx, rtoc.nextTocUrl, rt)) {
        if (!nextRaw || nextRaw === '#' || /^javascript:/i.test(nextRaw)) continue;
        const reqSpec = resolveUrlMaybeSpec(nextRaw, pageObj.url, rt.encodeGbk, rt, headers);
        if (!reqSpec.url || seenTocUrls.has(reqSpec.url)) continue;
        seenTocUrls.add(reqSpec.url);
        tocQueue.push(reqSpec);
      }
    }
  };

  collectTocPage(tocPage, tocCtx);
  tocPagesFetched = 1;
  while (tocQueue.length && tocPagesFetched < MAX_TOC_PAGES) {
    const nextSpec = tocQueue.shift();
    try {
      const nextPage = await fetchPage({ ...nextSpec, cookieMap: rt.cookieMap });
      checkBlocked(nextPage);
      collectTocPage(nextPage, makeDocCtx(nextPage));
      tocPagesFetched++;
    } catch { /* ignore failing trailing TOC page */ }
  }
  return { meta, chapters, tocUrl: tocPage.url };
}

function cleanChapterParagraphs(rawText, rc) {
  let text = String(rawText || '');
  if (rc && rc.replaceRegex) {
    for (const line of String(rc.replaceRegex).split('\n')) {
      const spec = line.trim().replace(/^##/, '');
      if (spec) text = applyRegexSuffix(text, spec);
    }
  }
  text = htmlContentToText(text);
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s\u3000\u2000-\u200b\ufeff]+|[\s\u3000\u2000-\u200b\ufeff]+$/g, ''))
    .filter(Boolean);
}

async function fetchLegadoChapter(site, chapterUrl, encodeGbk, opts = {}) {
  const rule = site.rule || {};
  const origin = String(rule.bookSourceUrl || site.homeUrl || '').replace(/\/+$/, '');
  const rt = createRuntime(site, encodeGbk, { ...opts, book: { origin, ...(opts.book || {}) }, chapter: opts.chapter || { url: chapterUrl } });
  if (!rt.allowScripts && sourceHasScript(site)) throw scriptDisabledError();
  const rc = rule.ruleContent || {};
  if (!rc.content) throw new Error('书源缺少 ruleContent.content 正文规则');
  const baseUrl = rule.bookSourceUrl || site.homeUrl || chapterUrl;
  const headers = resolveSiteHeaders(rule, baseUrl, rt);
  const bookPageUrl = (opts.book && opts.book.bookUrl) || '';
  const nextChapterUrl = opts.nextChapterUrl || '';

  const pageParts = [];
  const seenUrls = new Set();
  const MAX_CONTENT_PAGES = 20;
  let curReq = resolveUrlMaybeSpec(chapterUrl, baseUrl, rt.encodeGbk, rt, headers);

  for (let pageNo = 0; pageNo < MAX_CONTENT_PAGES; pageNo++) {
    if (typeof opts.isCancelled === 'function' && opts.isCancelled()) {
      throw Object.assign(new Error('已取消下载'), { code: 'CANCELLED' });
    }
    const page = await fetchPage({ ...curReq, cookieMap: rt.cookieMap });
    checkBlocked(page);
    seenUrls.add(page.url);
    let ctx = makeDocCtx(page);
    if (rc.init) {
      const initVal = evalString(ctx, rc.init, rt);
      if (initVal) ctx = makeDocCtx({ text: initVal, url: page.url, contentType: '' });
    }
    const raw = evalString(ctx, rc.content, rt);
    pageParts.push(...cleanChapterParagraphs(raw, rc));

    if (!rc.nextContentUrl) break;
    const nextRaw = safeEvalStr(ctx, rc.nextContentUrl, rt);
    if (!nextRaw || nextRaw === '#' || /^javascript:/i.test(nextRaw)) break;
    const nextReq = resolveUrlMaybeSpec(nextRaw, page.url, rt.encodeGbk, rt, headers);
    if (!nextReq.url || seenUrls.has(nextReq.url) || (bookPageUrl && nextReq.url === bookPageUrl) || (nextChapterUrl && nextReq.url === nextChapterUrl)) {
      break;
    }
    curReq = nextReq;
    await new Promise((r) => setTimeout(r, 40));
  }
  return pageParts.join('\n\n');
}

async function pullLegadoBookToTxt(site, { title, author, bookUrl, maxChapters = 0 }, encodeGbk, opts = {}) {
  if (!opts.allowScripts && sourceHasScript(site)) throw scriptDisabledError();
  const checkCancelled = () => {
    if (typeof opts.isCancelled === 'function' && opts.isCancelled()) {
      throw Object.assign(new Error('已取消下载'), { code: 'CANCELLED' });
    }
  };
  const emitProgress = (payload) => {
    if (typeof opts.onProgress === 'function') {
      try { opts.onProgress(payload); } catch { /* ignore progress callback error */ }
    }
  };

  checkCancelled();
  emitProgress({ phase: 'toc', total: 0, totalChapters: 0, done: 0, fetched: 0, cached: 0, failed: 0, currentTitle: '' });

  const origin = String((site.rule && site.rule.bookSourceUrl) || site.homeUrl || '').replace(/\/+$/, '');
  const shared = {
    allowScripts: !!opts.allowScripts,
    vars: new Map(),
    cacheMap: new Map(),
    cookieMap: new Map(),
    syncHttp: opts.syncHttp,
    book: { origin, title: title || '', name: title || '', author: author || '', bookUrl },
  };
  const tocRes = await fetchLegadoToc(site, bookUrl, encodeGbk, shared);
  checkCancelled();
  const { meta, chapters } = tocRes;
  if (typeof opts.onTocFetched === 'function') {
    try { opts.onTocFetched(tocRes); } catch { /* ignore cache hook error */ }
  }
  if (!chapters.length) throw new Error('目录解析结果为空，请检查该书源的 ruleToc 规则');
  const reqMax = Number(maxChapters);
  const limit = reqMax > 0 ? Math.min(reqMax, 20000) : Math.min(chapters.length, 20000);
  const target = chapters.slice(0, limit);
  const lines = [title || meta.title || '未命名'];
  if (author || meta.author) lines.push(`作者：${author || meta.author}`);
  if (meta.summary) lines.push('', '内容简介：', meta.summary);
  lines.push('');

  let okCount = 0;
  let cachedCount = 0;
  let failCount = 0;
  let doneCount = 0;
  emitProgress({
    phase: 'chapters',
    total: target.length,
    totalChapters: chapters.length,
    done: 0,
    fetched: 0,
    cached: 0,
    failed: 0,
    currentTitle: '',
  });

  // 温和串行/小并发（并发 2 + 间隔），尊重站点不刷爆对方服务器
  const results = new Array(target.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < target.length) {
      if (typeof opts.isCancelled === 'function' && opts.isCancelled()) break;
      const idx = cursor++;
      const ch = target[idx];
      if (typeof opts.getCachedChapter === 'function') {
        try {
          const cached = opts.getCachedChapter(ch);
          if (typeof cached === 'string' && cached.trim()) {
            results[idx] = { ok: true, text: cached };
            okCount++;
            cachedCount++;
            doneCount++;
            emitProgress({
              phase: 'chapters',
              total: target.length,
              totalChapters: chapters.length,
              done: doneCount,
              fetched: okCount,
              cached: cachedCount,
              failed: failCount,
              currentTitle: ch.title,
            });
            continue;
          }
        } catch { /* ignore cache read error */ }
      }
      try {
        const nextChapterUrl = target[idx + 1] ? target[idx + 1].url : (chapters[idx + 1] ? chapters[idx + 1].url : '');
        const text = await fetchLegadoChapter(site, ch.url, encodeGbk, {
          ...shared,
          chapter: ch,
          nextChapterUrl,
          isCancelled: opts.isCancelled,
          ajaxBudget: { count: 0 },
        });
        results[idx] = { ok: true, text };
        okCount++;
        if (text && typeof opts.onChapterFetched === 'function') {
          try { opts.onChapterFetched(ch, text); } catch { /* ignore cache write error */ }
        }
      } catch (e) {
        results[idx] = { ok: false, error: e.message };
        failCount++;
      }
      doneCount++;
      emitProgress({
        phase: 'chapters',
        total: target.length,
        totalChapters: chapters.length,
        done: doneCount,
        fetched: okCount,
        cached: cachedCount,
        failed: failCount,
        currentTitle: ch.title,
      });
      if (typeof opts.isCancelled === 'function' && opts.isCancelled()) break;
      if (cursor < target.length) await new Promise((r) => setTimeout(r, 80));
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  checkCancelled();

  for (let i = 0; i < target.length; i++) {
    lines.push(target[i].title, '');
    if (results[i] && results[i].ok && results[i].text) lines.push(results[i].text, '');
    else lines.push(`（本章获取失败：${(results[i] && results[i].error) || '未知错误'}）`, '');
  }
  if (!okCount) throw new Error('所有章节正文获取均失败，请检查该书源的 ruleContent 规则或站点访问状态');

  return {
    buf: Buffer.from(lines.join('\n'), 'utf8'),
    totalChapters: chapters.length,
    fetchedChapters: okCount,
    cachedChapters: cachedCount,
    failedChapters: failCount,
    truncated: chapters.length > target.length,
    meta,
  };
}

module.exports = {
  parseHtml,
  isLegadoSource,
  sourceHasScript,
  inspectLegadoSource,
  convertLegadoSource,
  convertLegadoSearchOnly,
  evalElements,
  evalString,
  parseLegadoUrlSpec,
  searchLegado,
  parseLegadoExploreCategories,
  fetchLegadoExplore,
  fetchLegadoBookInfo,
  fetchLegadoToc,
  fetchLegadoChapter,
  pullLegadoBookToTxt,
  SCRIPT_DISABLED_ERR,
};
