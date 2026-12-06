'use strict';
// 安全、零第三方依赖的 Legado (阅读 3.0) 声明式书源解析引擎子集。
// 仅解析纯声明式 CSS/Jsoup/JSONPath/正则规则；绝不执行 <js>/@js: 脚本，绝不绕过 webView/验证码。
const { str, toList } = require('./util');
const { getProxyUrl, fetchWithProxy } = require('./proxy');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };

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
const WEBVIEW_RE = /["']?webView["']?\s*:\s*true/i;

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
  return { ...raw, searchUrl, ruleSearch, ruleBookInfo, ruleToc, ruleContent };
}

function stripOptionalJsFields(obj, requiredKeys = []) {
  if (!obj || typeof obj !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const s = str(v);
    if (!s) continue;
    if (!requiredKeys.includes(k) && JS_RE.test(s)) continue; // 非核心展示字段含脚本时安全剔除，不执行
    out[k] = s;
  }
  return Object.keys(out).length ? out : undefined;
}

function inspectLegadoSource(input) {
  const raw = normalizeLegadoRaw(input);
  const reasons = [];
  if (!isLegadoSource(raw)) return { ok: false, reasons: ['不是标准 Legado 书源对象（缺少 bookSourceName 或 bookSourceUrl）'] };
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

  if (JS_RE.test(coreBlob)) reasons.push('核心规则含 <js>/@js: 动态脚本（出于安全不执行远程脚本）');
  if (WEBVIEW_RE.test(coreBlob)) reasons.push('依赖 webView 无头浏览器（不绕过站点反爬验证）');
  return { ok: reasons.length === 0, reasons, normalized: raw };
}

function convertLegadoSource(input) {
  const check = inspectLegadoSource(input);
  if (!check.ok) return { ok: false, name: str(input && input.bookSourceName) || '未命名书源', reasons: check.reasons };
  const raw = check.normalized;
  let headers = {};
  if (raw.header) {
    if (typeof raw.header === 'string') {
      try { headers = JSON.parse(raw.header); } catch { /* ignore */ }
    } else if (typeof raw.header === 'object') {
      headers = raw.header;
    }
  }
  const ruleSearch = stripOptionalJsFields(raw.ruleSearch, ['bookList', 'name', 'bookUrl']);
  const ruleBookInfo = stripOptionalJsFields(raw.ruleBookInfo, ['tocUrl']);
  const ruleToc = stripOptionalJsFields(raw.ruleToc, ['chapterList', 'chapterName', 'chapterUrl']);
  const ruleContent = stripOptionalJsFields(raw.ruleContent, ['content']);
  const rule = {
    bookSourceUrl: str(raw.bookSourceUrl),
    ...(Object.keys(headers).length ? { headers } : {}),
    ruleSearch,
    ...(ruleBookInfo ? { ruleBookInfo } : {}),
    ...(ruleToc ? { ruleToc } : {}),
    ...(ruleContent ? { ruleContent } : {}),
  };
  const group = str(raw.bookSourceGroup);
  return {
    ok: true,
    site: {
      name: str(raw.bookSourceName),
      kind: '资源站',
      driver: 'legado',
      homeUrl: str(raw.bookSourceUrl),
      searchUrl: str(raw.searchUrl),
      rule,
      note: [group ? `分组：${group}` : '', str(raw.bookSourceComment).slice(0, 80)].filter(Boolean).join(' · ') || 'Legado 声明式书源',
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
  // 提取属性匹配 [k=v] / [k]
  const attrChecks = [];
  s = s.replace(/\[([^\]]+)\]/g, (_, inner) => {
    const m = /^([\w:-]+)\s*(?:([*^$~|]?=)\s*["']?([^"']*)["']?)?$/.exec(inner.trim());
    if (m) attrChecks.push({ k: m[1].toLowerCase(), op: m[2] || '', v: m[3] ?? '' });
    return '';
  });
  // 去掉伪类（常见 :first-child / :nth-child 简化略过或留给切片）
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
  return true;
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
        const pool = direct ? r.elements() : r.descendants();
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

function evalJsonPath(data, pathExpr) {
  let p = String(pathExpr || '').trim().replace(/^@json:/i, '').replace(/^\$\.?/, '');
  if (!p) return Array.isArray(data) ? data : [data];
  let cur = [data];
  const tokens = p.split(/\.(?![^\[]*\])/).filter(Boolean);
  for (const tok of tokens) {
    const next = [];
    const m = /^([^[]*)(?:\[(.*)\])?$/.exec(tok);
    const key = m ? m[1] : tok;
    const idx = m && m[2] !== undefined ? m[2].trim() : null;
    for (const item of cur) {
      if (item === null || item === undefined) continue;
      const val = key ? item[key] : item;
      if (val === undefined || val === null) continue;
      if (idx === null) {
        if (Array.isArray(val) && key === '') next.push(...val);
        else next.push(val);
      } else if (idx === '*' || idx === '') {
        if (Array.isArray(val)) next.push(...val);
        else if (typeof val === 'object') next.push(...Object.values(val));
      } else if (Array.isArray(val)) {
        next.push(...applyIndexFilter(val, `[${idx}]`));
      }
    }
    cur = next;
  }
  // 展开单层数组
  if (cur.length === 1 && Array.isArray(cur[0])) return cur[0];
  return cur;
}

function evalElements(ctx, rawRule) {
  const s = String(rawRule || '').trim();
  if (!s) return [];
  // 先支持 || 回退
  for (const branch of s.split('||')) {
    const r = branch.trim();
    if (!r) continue;
    if (ctx.isJson || r.startsWith('$.') || r.startsWith('@json:')) {
      const data = ctx.isJson ? ctx.data : (() => { try { return JSON.parse(ctx.rawText || ''); } catch { return null; } })();
      if (data !== null) {
        const res = evalJsonPath(data, r);
        if (res.length) return res.map((d) => ({ isJson: true, data: d, baseUrl: ctx.baseUrl }));
      }
      continue;
    }
    const clean = r.replace(/^@(?:css|xpath):/i, '').replace(/^@@/, '');
    const steps = clean.split('@').map((x) => x.trim()).filter(Boolean);
    let nodes = [ctx.node];
    for (const st of steps) {
      nodes = selectElementsStep(nodes, st);
      if (!nodes.length) break;
    }
    if (nodes.length) return nodes.map((n) => ({ isJson: false, node: n, baseUrl: ctx.baseUrl }));
  }
  return [];
}

function extractValueFromNodes(nodes, prop) {
  const p = (prop || 'text').toLowerCase();
  if (p === 'text' || p === 'all') {
    return nodes.map((n) => n.text()).join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  if (p === 'textnodes') return nodes.map((n) => n.textNodes()).join('\n').trim();
  if (p === 'owntext') return nodes.map((n) => n.ownText()).filter(Boolean).join('\n').trim();
  if (p === 'html') return nodes.map((n) => n.text()).join('\n').trim();
  return nodes.map((n) => n.attr(p)).filter(Boolean)[0] || '';
}

function evalSingleRuleString(ctx, rule) {
  const { expr, regexSpec } = splitRuleAndRegex(rule);
  if (!expr) return '';
  let val = '';
  if (expr.includes('{{') && expr.includes('}}')) {
    val = expr.replace(/\{\{([^}]+)\}\}/g, (_, inner) => evalString(ctx, inner));
  } else if (ctx.isJson || expr.startsWith('$.') || expr.startsWith('@json:')) {
    const data = ctx.isJson ? ctx.data : (() => { try { return JSON.parse(ctx.rawText || ''); } catch { return null; } })();
    if (data !== null) {
      const arr = evalJsonPath(data, expr);
      val = arr.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join('\n');
    }
  } else {
    const clean = expr.replace(/^@css:/i, '').replace(/^@@/, '');
    const parts = clean.split('@').map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return '';
    const last = parts[parts.length - 1];
    const isAttr = /^(text|textnodes|owntext|html|all|href|src|title|alt|content|value|data-[\w-]+)$/i.test(last);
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

function evalString(ctx, rawRule) {
  const s = String(rawRule || '').trim();
  if (!s) return '';
  // || 回退
  for (const orBranch of s.split('||')) {
    // && 合并
    const andParts = orBranch.split('&&').map((x) => x.trim()).filter(Boolean);
    const pieces = andParts.map((p) => evalSingleRuleString(ctx, p)).filter(Boolean);
    if (pieces.length) return pieces.join('\n').trim();
  }
  return '';
}

/* ---------------- 请求构造与执行 ---------------- */
function parseLegadoUrlSpec(rawSpec, baseUrl, vars, encodeGbk) {
  let spec = String(rawSpec || '').trim();
  let opts = {};
  // Legado 格式：/search.php,{"method":"POST","body":"key={{key}}","charset":"gbk"}
  const commaBrace = spec.indexOf(',{');
  if (commaBrace > 0 && spec.endsWith('}')) {
    const jsonPart = spec.slice(commaBrace + 1);
    spec = spec.slice(0, commaBrace).trim();
    try { opts = JSON.parse(jsonPart); } catch { /* ignore */ }
  }
  if (opts.webView) throw new Error('该书源要求使用 webView 浏览器，已跳过以遵循反爬限制');
  const cs = String(opts.charset || 'utf-8').toLowerCase();
  const isGbk = /gbk|gb2312|gb18030/.test(cs);
  const encodeVal = (v) => (isGbk ? encodeGbk(v) : encodeURIComponent(v));
  const fill = (tpl, encodeKey) => String(tpl || '')
    .replace(/\{\{\s*key\s*\}\}|\{q\}/gi, encodeKey ? encodeVal(vars.key || '') : (vars.key || ''))
    .replace(/\{\{\s*page\s*\}\}/gi, String(vars.page || 1));

  const url = absUrl(fill(spec, true), baseUrl);
  if (!url || !/^https?:\/\//i.test(url)) throw new Error('书源生成的请求地址无效');
  const method = String(opts.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
  const body = opts.body ? fill(opts.body, !String(opts.body).trim().startsWith('{')) : undefined;
  const headers = (opts.headers && typeof opts.headers === 'object') ? { ...opts.headers } : {};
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

async function fetchPage({ url, method = 'GET', body, headers = {}, charset = 'utf-8', timeoutMs = 15000 }) {
  const fullHeaders = {
    'User-Agent': BROWSER_UA,
    'Accept-Language': 'zh-CN,zh;q=0.9',
    ...headers,
  };
  const host = new URL(url).hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  // GET 且检测到系统代理时走 proxy.js 隧道（POST 或本地直接用原生 fetch）
  if (method === 'GET' && !isLocal && getProxyUrl()) {
    try {
      const pr = await fetchWithProxy(url, { headers: fullHeaders, timeoutMs, maxBytes: 8 * 1024 * 1024 });
      if (pr) {
        const text = decodeBuf(pr.buf, pr.contentType, charset);
        return { status: pr.status, url: pr.url, contentType: pr.contentType, text };
      }
    } catch { /* fallback to direct */ }
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method, body, headers: fullHeaders, redirect: 'follow', signal: ctrl.signal });
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, url: res.url || url, contentType: ct, text: decodeBuf(buf, ct, charset) };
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
  const head = page.text.slice(0, 2200);
  if (/<title>[^<]*(验证码|安全验证|人机验证|Just a moment|Attention Required)/i.test(head) || /cf-challenge|turnstile/i.test(head)) {
    throw new Error('站点触发了验证码或人机验证，已停止请求');
  }
}

/* ---------------- 对外四阶段操作：搜书 / 详情与目录 / 单章正文 / 合并为 TXT ---------------- */
async function searchLegado(site, query, encodeGbk) {
  const q = str(query);
  if (!q) return [];
  const rule = site.rule || {};
  const rs = rule.ruleSearch || {};
  if (!rs.bookList || !rs.name) throw new Error('书源缺少 ruleSearch.bookList 或 name 规则');
  const baseUrl = rule.bookSourceUrl || site.homeUrl || site.searchUrl;
  const reqSpec = parseLegadoUrlSpec(site.searchUrl, baseUrl, { key: q, page: 1 }, encodeGbk);
  reqSpec.headers = { ...(rule.headers || {}), ...reqSpec.headers };
  const page = await fetchPage(reqSpec);
  checkBlocked(page);
  const ctx = makeDocCtx(page);
  const rows = evalElements(ctx, rs.bookList);
  const hasToc = !!(rule.ruleToc && rule.ruleToc.chapterList && rule.ruleContent && rule.ruleContent.content);
  const out = [];
  for (const row of rows.slice(0, 20)) {
    const title = evalString(row, rs.name).replace(/\s+/g, ' ').trim();
    if (!title) continue;
    const author = evalString(row, rs.author).replace(/^作者[：:]\s*/, '').replace(/\s+/g, ' ').trim();
    const url = absUrl(evalString(row, rs.bookUrl), page.url);
    const coverUrl = absUrl(evalString(row, rs.coverUrl), page.url);
    const intro = evalString(row, rs.intro);
    const kind = evalString(row, rs.kind);
    const lastCh = evalString(row, rs.lastChapter);
    out.push({
      sourceId: site.id,
      sourceName: site.name,
      sourceKind: site.kind || '资源站',
      title,
      author,
      status: /完结|完本/.test(kind) ? '完结' : (/连载/.test(kind) ? '连载' : ''),
      tags: toList(kind).slice(0, 5),
      summary: [intro, lastCh ? `最新：${lastCh}` : ''].filter(Boolean).join('\n').slice(0, 420),
      url,
      coverUrl,
      downloads: [],
      canPullChapters: hasToc && !!url,
    });
  }
  return out;
}

async function fetchLegadoToc(site, bookUrl, encodeGbk) {
  const rule = site.rule || {};
  const rt = rule.ruleToc || {};
  const rb = rule.ruleBookInfo || {};
  if (!rt.chapterList || !rt.chapterName) throw new Error('书源缺少 ruleToc 目录规则');
  const headers = rule.headers || {};
  const bookPage = await fetchPage({ url: bookUrl, headers });
  checkBlocked(bookPage);
  let tocPage = bookPage;
  let tocCtx = makeDocCtx(bookPage);
  const meta = {
    title: rb.name ? evalString(tocCtx, rb.name) : '',
    author: rb.author ? evalString(tocCtx, rb.author).replace(/^作者[：:]\s*/, '') : '',
    summary: rb.intro ? evalString(tocCtx, rb.intro) : '',
  };
  if (rb.tocUrl) {
    const nextRaw = evalString(tocCtx, rb.tocUrl);
    if (nextRaw) {
      const reqSpec = parseLegadoUrlSpec(nextRaw, bookPage.url, {}, encodeGbk);
      reqSpec.headers = { ...headers, ...reqSpec.headers };
      if (reqSpec.url !== bookPage.url) {
        tocPage = await fetchPage(reqSpec);
        checkBlocked(tocPage);
        tocCtx = makeDocCtx(tocPage);
      }
    }
  }
  const rows = evalElements(tocCtx, rt.chapterList);
  const chapters = [];
  const seen = new Set();
  for (const row of rows) {
    const title = evalString(row, rt.chapterName).replace(/\s+/g, ' ').trim();
    const url = absUrl(evalString(row, rt.chapterUrl || 'href'), tocPage.url);
    if (!title || !url || seen.has(url)) continue;
    seen.add(url);
    chapters.push({ title, url });
  }
  return { meta, chapters, tocUrl: tocPage.url };
}

async function fetchLegadoChapter(site, chapterUrl) {
  const rule = site.rule || {};
  const rc = rule.ruleContent || {};
  if (!rc.content) throw new Error('书源缺少 ruleContent.content 正文规则');
  const page = await fetchPage({ url: chapterUrl, headers: rule.headers || {} });
  checkBlocked(page);
  const ctx = makeDocCtx(page);
  let text = evalString(ctx, rc.content);
  if (rc.replaceRegex) {
    for (const line of String(rc.replaceRegex).split('\n')) {
      const spec = line.trim().replace(/^##/, '');
      if (spec) text = applyRegexSuffix(text, spec);
    }
  }
  const paras = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s\u3000]+|[\s\u3000]+$/g, ''))
    .filter(Boolean);
  return paras.join('\n\n');
}

async function pullLegadoBookToTxt(site, { title, author, bookUrl, maxChapters = 200 }, encodeGbk) {
  const { meta, chapters } = await fetchLegadoToc(site, bookUrl, encodeGbk);
  if (!chapters.length) throw new Error('目录解析结果为空，请检查该书源的 ruleToc 规则');
  const limit = Math.max(1, Math.min(Number(maxChapters) || 200, 1000));
  const target = chapters.slice(0, limit);
  const lines = [title || meta.title || '未命名'];
  if (author || meta.author) lines.push(`作者：${author || meta.author}`);
  if (meta.summary) lines.push('', '内容简介：', meta.summary);
  lines.push('');

  let okCount = 0;
  let failCount = 0;
  // 温和串行/小并发（并发 2 + 间隔），尊重站点不刷爆对方服务器
  const results = new Array(target.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < target.length) {
      const idx = cursor++;
      try {
        results[idx] = { ok: true, text: await fetchLegadoChapter(site, target[idx].url) };
        okCount++;
      } catch (e) {
        results[idx] = { ok: false, error: e.message };
        failCount++;
      }
      if (cursor < target.length) await new Promise((r) => setTimeout(r, 120));
    }
  };
  await Promise.all([worker(), worker()]);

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
    failedChapters: failCount,
    truncated: chapters.length > target.length,
    meta,
  };
}

module.exports = {
  parseHtml,
  isLegadoSource,
  inspectLegadoSource,
  convertLegadoSource,
  convertLegadoSearchOnly,
  evalElements,
  evalString,
  parseLegadoUrlSpec,
  searchLegado,
  fetchLegadoToc,
  fetchLegadoChapter,
  pullLegadoBookToTxt,
};
