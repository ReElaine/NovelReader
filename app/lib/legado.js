'use strict';
// 零第三方依赖的 Legado (阅读 3.0) 书源解析引擎。
// 默认仅解析纯声明式 CSS/Jsoup/JSONPath/正则规则；<js>/@js:/{{expr}} 脚本仅在用户显式开启设置开关时于隔离沙盒内执行；绝不绕过 webView/验证码。
const { str, toList } = require('./util');
const { getProxyUrl, fetchWithProxy, stripCrossOriginHeaders } = require('./proxy');
const { runScript, mergeSetCookies, getCookieFromMap, assertSafeUrl } = require('./script-sandbox');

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
const WEBVIEW_RE = /["']?webView["']?\s*[:=]\s*true|\bjava\.webView(?:GetSource|GetOverrideUrl)?\s*\(|\bstartBrowser(?:Await)?\s*\(|\bwebViewJs\b|\bwebJs\b\s*[:=]/i;
const CAPTCHA_CODE_RE = /\bgetVerificationCode\s*\(|\bverifyCode\b|\bcaptcha\b|\bturnstile\b|\bcf-challenge\b|\brecaptcha\b|\bhcaptcha\b|\bgeetest\b|Checking your browser|Performing security verification|Verifying you are human|<title>\s*Just a moment|['"]Just a moment|\/[^/\n]*Just a moment/i;
const CAPTCHA_PAGE_RE = /<title>[^<]*(?:验证码|安全验证|人机验证|Just a moment|Attention Required|Access denied)|cf-challenge|turnstile|g-recaptcha|h-captcha|geetest|Checking your browser|Performing security verification|Verifying you are human|滑块验证|点选验证|五秒盾/i;
const NEGATED_CMT_RE = /(?:无需|不用|不必|不需要|免于|免|没有|无|不需)\s*(?:任何)?(?:验证码|人机验证|安全验证|滑块验证|点选验证|图形验证|验证|登录|登入|注册|账号|付费|收费|购买|订阅|VIP|会员|试读)|全本免费|永久免费|免费阅读|免费小说/gi;
const CAPTCHA_CMT_RE = /验证码|滑块验证|点选验证|人机验证|图形验证|安全验证|手动验证|过验证|五秒盾|过盾|CF盾|cloudflare\s*(?:盾|验证)/i;
const LOGIN_URL_PATH_RE = /(?:^|[/?.&])(?:login|signin|sign-in|register|regist|passport|oauth|userlogin|mlogin|member\.php|auth\/me)(?:[./?&=#]|$)|(?:action|mod)=log(?:in|ging)|\/my\/profile|\/user\/login/i;
const LOGIN_JS_API_RE = /\b(?:getLoginInfoMap|getLoginHeaderMap|putLoginHeader|putLoginInfo)\s*\(/i;
const LOGIN_JS_CRED_RE = /\b(?:user(?:name)?|pass(?:word)?|pwd|passwd|token|cookie|auth|signin|login\.php)\b|账号|帐号|用户名|密码|手机号|登录|登入/i;
const LOGIN_BROWSER_RE = /\bstartBrowser(?:Await)?\s*\([^)]*(?:登录|登入|验证|login|captcha|cookie|auth|register)/i;
const LOGIN_CHECK_RE = /\b(?:getLoginHeader|getLoginInfo|putLoginHeader)\b|请先登录|需要登录|未登录|登录失效|\/login\b/i;
const LOGIN_UI_PWD_RE = /["']?type["']?\s*:\s*["']password["']/i;
const LOGIN_UI_AUTH_RE = /["']?name["']?\s*:\s*["'][^"']*(?:登录|登入|账号|帐号|用户名|密码|手机号|注册|cookie|token|鉴权)[^"']*["']/i;
const LOGIN_CMT_RE = /(?:需要|必须|需|要|请先|须|仅限|先)\s*(?:在[^\s，。、；]{1,10})?(?:登录|登入|注册)|(?:登录|登入)(?:后才|后可|后使用|后查看|后更新|后阅读|后搜索|阅读|可见|才能|方可|购买)/i;
const PAY_CMT_RE = /(?:VIP|vip|付费|收费)\s*(?:章节|章|内容|阅读|才)|(?:需要|必须|需|要)\s*(?:付费|购买|订阅|充值|开会员)|付费墙|购买章节|仅免费章|付费试读|仅限试读/i;
const NON_NOVEL_GROUP_RE = /漫画|听书|有声|影视|视频|电影|音乐|游戏|广播剧|图片|壁纸/;
const DEAD_CMT_RE = /\/\/\s*Error:|"error:|\berror\s*:\s*org\.mozilla|(?:^|[\s，。、；！：:])(?:寄了|彻底寄了|已失效|彻底失效|书源失效|搜索失效|发现失效|目录失效|搜索目录失效|无法访问|网站打不开|站点打不开|打不开|已关闭|已关站|已停运|已停服|已废弃|已挂|挂了|已跑路)(?:$|[\s，。、；！])/i;
const UNSUPPORTED_JVM_RE = /\bPackages\.[a-zA-Z_]|\bimportClass\s*\(|\bimportPackage\s*\(|\bJavaImporter\s*\(|\borg\.jsoup\.Jsoup\b|\bjavax\.crypto\.|\bjava\.(?:security|io|net|nio|util|lang)\.[A-Z]|\bandroid\.[a-z]+\./;
const GATE_REASONS = {
  webView: '依赖 webView 无头浏览器（已自动过滤）',
  captcha: '包含验证码 / 人机验证（已自动过滤）',
  login: '需要登录（登录墙，已自动过滤）',
  paywall: '包含 VIP / 付费墙规则（已自动过滤）',
  nonNovel: '非小说类分组（漫画/听书/影视等，已自动过滤）',
  dead: '备注标记为失效或异常（已自动过滤）',
  jvm: '依赖 Android/Java 专属接口（已自动过滤）',
};
const SCRIPT_DISABLED_ERR = '该书源包含动态脚本，当前脚本开关已关闭。如需使用，请先前往「设置 → 书源与安全」开启「启用 Legado 书源脚本」。';

function isActiveRuleValue(v) {
  const s = str(v).toLowerCase();
  return !!s && s !== 'false' && s !== '0' && s !== 'null';
}

function detectSourceGates(input) {
  if (!input || typeof input !== 'object') return [];
  if (input.driver && input.driver !== 'legado') return [];
  const raw = (input.driver === 'legado' && input.rule && typeof input.rule === 'object')
    ? {
      ...input.rule,
      searchUrl: input.searchUrl || input.rule.searchUrl,
      bookSourceGroup: input.group || input.rule.bookSourceGroup || '',
      bookSourceComment: input.rule.bookSourceComment || input.note || '',
    }
    : input;
  const gates = [];
  const mainBlob = flattenStrings({
    searchUrl: raw.searchUrl,
    exploreUrl: raw.exploreUrl,
    header: raw.header,
    headerScript: raw.headerScript,
    jsLib: raw.jsLib,
    loginCheckJs: raw.loginCheckJs,
    loginUi: raw.loginUi,
    ruleSearch: raw.ruleSearch,
    ruleExplore: raw.ruleExplore,
    ruleBookInfo: raw.ruleBookInfo,
    ruleToc: raw.ruleToc,
    ruleContent: raw.ruleContent,
    ruleReview: raw.ruleReview,
  }).join('\n');
  const loginUrl = str(raw.loginUrl);
  const loginCheckJs = str(raw.loginCheckJs);
  const loginUi = typeof raw.loginUi === 'string' ? raw.loginUi : (Array.isArray(raw.loginUi) ? JSON.stringify(raw.loginUi) : '');
  const cleanUi = loginUi.replace(NEGATED_CMT_RE, '');
  const cleanCmt = str(raw.bookSourceComment).replace(NEGATED_CMT_RE, '');

  if (WEBVIEW_RE.test(mainBlob) || /["']?webView["']?\s*[:=]\s*true/i.test(loginUrl) || LOGIN_BROWSER_RE.test(loginUrl)) {
    gates.push('webView');
  }
  if (CAPTCHA_CODE_RE.test(mainBlob) || CAPTCHA_CODE_RE.test(loginUrl) || CAPTCHA_CMT_RE.test(cleanCmt)) {
    gates.push('captcha');
  }
  const hasLoginUrlGate = loginUrl && (
    LOGIN_URL_PATH_RE.test(loginUrl)
    || (LOGIN_JS_API_RE.test(loginUrl) && LOGIN_JS_CRED_RE.test(loginUrl))
  );
  const hasLoginUiGate = cleanUi && (LOGIN_UI_PWD_RE.test(cleanUi) || LOGIN_UI_AUTH_RE.test(cleanUi));
  const hasLoginCheckGate = loginCheckJs && LOGIN_CHECK_RE.test(loginCheckJs);
  if (hasLoginUrlGate || hasLoginUiGate || hasLoginCheckGate || LOGIN_CMT_RE.test(cleanCmt)) {
    gates.push('login');
  }
  const hasPayRule = isActiveRuleValue(raw.ruleToc && raw.ruleToc.isVip)
    || isActiveRuleValue(raw.ruleToc && raw.ruleToc.isPay)
    || isActiveRuleValue(raw.ruleContent && raw.ruleContent.payAction);
  if (hasPayRule || PAY_CMT_RE.test(cleanCmt)) {
    gates.push('paywall');
  }
  if (NON_NOVEL_GROUP_RE.test(str(raw.bookSourceGroup))) {
    gates.push('nonNovel');
  }
  if (DEAD_CMT_RE.test(str(raw.bookSourceComment))) {
    gates.push('dead');
  }
  const codeNoUrls = mainBlob.replace(/https?:\/\/[^\s"'`<>)]+/gi, '');
  if (UNSUPPORTED_JVM_RE.test(codeNoUrls)) {
    gates.push('jvm');
  }
  return gates;
}

function assertSourceNotGated(site) {
  const gates = detectSourceGates(site);
  if (gates.length) {
    throw Object.assign(new Error(gates.map((g) => GATE_REASONS[g]).join('；')), {
      status: 403,
      code: 'SOURCE_GATED',
      gates,
    });
  }
}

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
  return /^(?:@js:|java\.|source\.|cache\.|cookie\.|baseUrl\b|result\b|key\b|page\b|book\b|chapter\b)|\b(?:java|source|cache|cookie|book|chapter)\.|^[a-zA-Z_$][\w$]*\(|encodeURI|encodeURIComponent|JSON\.|String\(|Number\(/i.test(s);
}

function sourceHasScript(site) {
  if (!site || typeof site !== 'object') return false;
  if (site.hasScript === true) return true;
  if (hasScriptInUrl(site.searchUrl)) return true;
  const r = site.rule;
  if (!r || typeof r !== 'object') return false;
  if (r.headerScript || str(r.jsLib)) return true;
  const blob = flattenStrings({
    headers: r.headers,
    exploreUrl: r.exploreUrl,
    exploreScreen: r.exploreScreen,
    loginUi: r.loginUi,
    ruleExplore: r.ruleExplore,
    ruleSearch: r.ruleSearch,
    ruleBookInfo: r.ruleBookInfo,
    ruleToc: r.ruleToc,
    ruleContent: r.ruleContent,
    ruleReview: r.ruleReview,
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

function hasRealReviewRule(rr) {
  if (!rr || typeof rr !== 'object') return false;
  return ['reviewUrl', 'reviewList', 'reviewContent', 'reviewAuthor', 'contentRule', 'listRule'].some((k) => !!str(rr[k]));
}

function inferLegadoKind(raw, sourceType) {
  const group = str(raw && raw.bookSourceGroup);
  const name = str(raw && raw.bookSourceName);
  const label = `${group} ${name}`;
  if (/正版/.test(group)) return '正版原站';
  if (sourceType === 3 || /电子书|精校|藏书|书盘|（导/.test(label)) return '电子书库';
  if (/书评|推书|推書|书单|书荒|豆瓣|优书|青花鱼评/.test(label) || hasRealReviewRule(raw && raw.ruleReview)) return '书评社区';
  return '资源站';
}

function inspectLegadoSource(input, { allowScripts = false } = {}) {
  const raw = normalizeLegadoRaw(input);
  const reasons = [];
  if (!isLegadoSource(raw)) return { ok: false, reasons: ['不是标准 Legado 书源对象（缺少 bookSourceName 或 bookSourceUrl）'], hasScript: false };
  if (raw.enabled === false) reasons.push('书源本身标记为已禁用');
  const sourceType = Number(raw.bookSourceType || 0);
  const hasDownloadRule = !!(raw.ruleBookInfo && str(raw.ruleBookInfo.downloadUrls));
  if (sourceType !== 0 && !(sourceType === 3 && hasDownloadRule)) {
    reasons.push(sourceType === 3 ? '文件类书源缺少 downloadUrls 直链规则' : '非文本小说类书源（仅支持小说类型 0 及带直链的文件源 3）');
  }

  const hasSearchUrl = !!str(raw.searchUrl);
  const hasExploreUrl = !!str(raw.exploreUrl);
  const hasSearchRule = !!(raw.ruleSearch && str(raw.ruleSearch.bookList) && str(raw.ruleSearch.name));
  const hasExploreRule = !!(raw.ruleExplore && str(raw.ruleExplore.bookList) && str(raw.ruleExplore.name));
  const isExploreOnly = !hasSearchUrl && hasExploreUrl && (hasExploreRule || hasSearchRule);

  if (!hasSearchUrl && !isExploreOnly) reasons.push('缺少 searchUrl');
  if (!hasSearchRule && !(isExploreOnly && hasExploreRule)) reasons.push('缺少 ruleSearch 书单规则');

  const coreBlob = flattenStrings({
    searchUrl: raw.searchUrl,
    header: raw.header,
    rsList: raw.ruleSearch && raw.ruleSearch.bookList,
    rsName: raw.ruleSearch && raw.ruleSearch.name,
    rsUrl: raw.ruleSearch && raw.ruleSearch.bookUrl,
    ...(isExploreOnly ? {
      exploreUrl: raw.exploreUrl,
      reList: raw.ruleExplore && raw.ruleExplore.bookList,
      reName: raw.ruleExplore && raw.ruleExplore.name,
    } : {}),
    tocUrl: raw.ruleBookInfo && raw.ruleBookInfo.tocUrl,
    ...(sourceType === 3 ? { downloadUrls: raw.ruleBookInfo && raw.ruleBookInfo.downloadUrls } : {}),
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
    ...(isExploreOnly ? { exploreUrl: raw.exploreUrl, ruleExplore: raw.ruleExplore } : {}),
  }).join('\n');

  const hasJsLib = !!str(raw.jsLib);
  const urlHasJs = hasScriptInUrl(raw.searchUrl) || (isExploreOnly && hasScriptInUrl(raw.exploreUrl));
  const coreHasJs = JS_RE.test(coreBlob) || urlHasJs || hasJsLib;
  const anyHasJs = JS_RE.test(fullBlob) || urlHasJs || hasJsLib;

  if (!allowScripts && coreHasJs) {
    reasons.push('核心规则含 <js>/@js:/jsLib 动态脚本（可在「设置 → 书源与安全」开启脚本开关后导入）');
  }
  const gates = detectSourceGates(raw);
  for (const g of gates) reasons.push(GATE_REASONS[g]);
  return { ok: reasons.length === 0, reasons, gates, normalized: raw, hasScript: anyHasJs, sourceType, isExploreOnly };
}

function convertLegadoSource(input, { allowScripts = false } = {}) {
  const check = inspectLegadoSource(input, { allowScripts });
  if (!check.ok) return { ok: false, name: str(input && input.bookSourceName) || '未命名书源', reasons: check.reasons, gates: check.gates || [] };
  const raw = check.normalized;
  let headers = {};
  let headerScript = '';
  if (raw.header) {
    if (typeof raw.header === 'string') {
      const parsedHdr = parseLooseJsonObject(raw.header);
      if (Object.keys(parsedHdr).length) headers = parsedHdr;
      else if (allowScripts && JS_RE.test(raw.header)) headerScript = str(raw.header);
    } else if (typeof raw.header === 'object') {
      headers = raw.header;
    }
  }
  const stripJs = !allowScripts;
  const ruleSearch = cleanRuleFields(raw.ruleSearch, { stripJs, requiredKeys: ['bookList', 'name', 'bookUrl'] });
  const ruleBookInfo = cleanRuleFields(raw.ruleBookInfo, { stripJs, requiredKeys: check.sourceType === 3 ? ['downloadUrls', 'tocUrl'] : ['tocUrl'] });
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
  const rawExploreScreen = str(raw.exploreScreen);
  const exploreScreen = rawExploreScreen && !WEBVIEW_RE.test(rawExploreScreen) && (allowScripts || !JS_RE.test(rawExploreScreen))
    ? rawExploreScreen : '';

  const rawJsLib = str(raw.jsLib);
  const jsLib = allowScripts && rawJsLib && rawJsLib.length <= 512 * 1024 ? rawJsLib : '';

  const rawLoginUi = typeof raw.loginUi === 'string'
    ? raw.loginUi.trim()
    : (Array.isArray(raw.loginUi) ? JSON.stringify(raw.loginUi) : '');
  let loginUi = '';
  if (rawLoginUi && rawLoginUi.length <= 24 * 1024 && !WEBVIEW_RE.test(rawLoginUi)) {
    if (JS_RE.test(rawLoginUi)) {
      if (allowScripts) loginUi = rawLoginUi;
    } else {
      const parsedUi = parseLooseJson(rawLoginUi, null);
      if (Array.isArray(parsedUi) && parsedUi.length) loginUi = JSON.stringify(parsedUi);
    }
  }
  const rawLoginUrl = str(raw.loginUrl);
  const loginUrl = /^https?:\/\//i.test(rawLoginUrl) ? rawLoginUrl.slice(0, 1024) : '';
  const variableComment = str(raw.variableComment).slice(0, 600);

  let ruleReview;
  if (hasRealReviewRule(raw.ruleReview)) {
    const cleanedReview = cleanRuleFields(raw.ruleReview, { stripJs });
    if (cleanedReview && hasRealReviewRule(cleanedReview)) ruleReview = cleanedReview;
  }

  const rule = {
    bookSourceUrl: str(raw.bookSourceUrl),
    ...(check.sourceType === 3 ? { sourceType: 3 } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(headerScript ? { headerScript } : {}),
    ...(jsLib ? { jsLib } : {}),
    ...(exploreUrl ? { exploreUrl } : {}),
    ...(exploreScreen ? { exploreScreen } : {}),
    ...(ruleExplore ? { ruleExplore } : {}),
    ...(loginUi ? { loginUi } : {}),
    ...(loginUrl ? { loginUrl } : {}),
    ...(variableComment ? { variableComment } : {}),
    ...(ruleSearch ? { ruleSearch } : {}),
    ...(ruleBookInfo ? { ruleBookInfo } : {}),
    ...(ruleToc ? { ruleToc } : {}),
    ...(ruleContent ? { ruleContent } : {}),
    ...(ruleReview ? { ruleReview } : {}),
  };
  const hasScript = allowScripts && (
    check.hasScript || !!headerScript || !!jsLib || hasScriptInUrl(exploreUrl)
    || JS_RE.test(flattenStrings({ ruleExplore, exploreScreen, loginUi, ruleReview }).join('\n'))
  );
  const group = str(raw.bookSourceGroup);
  const kind = inferLegadoKind(raw, check.sourceType);
  return {
    ok: true,
    site: {
      name: str(raw.bookSourceName),
      kind,
      ...(group ? { group } : {}),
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
  if (detectSourceGates(raw).length) return null;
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
  let s = String(spec);
  const onlyFirst = s.endsWith('###');
  if (onlyFirst) s = s.slice(0, -3);
  const parts = s.split('##');
  const pattern = parts[0];
  if (!pattern || pattern.length > 260) return val;
  const replacement = parts[1] ?? '';
  try {
    if (onlyFirst) {
      const re = new RegExp(pattern);
      const m = re.exec(String(val || ''));
      return m ? m[0].replace(re, replacement) : '';
    }
    const re = new RegExp(pattern, 'g');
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
  const containsOwnChecks = [];
  s = s.replace(/:containsOwn\((['"]?)([^)'"]*)\1\)/gi, (_, __, txt) => {
    if (txt) containsOwnChecks.push(txt);
    return '';
  });
  const posChecks = [];
  s = s.replace(/:(eq|lt|gt|nth-child|nth-of-type)\(\s*(\d+)\s*\)/gi, (_, fn, num) => {
    posChecks.push({ fn: fn.toLowerCase(), n: Number(num) });
    return '';
  });
  s = s.replace(/:(first-child|last-child)(?![a-z-])/gi, (_, fn) => {
    posChecks.push({ fn: fn.toLowerCase(), n: 0 });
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
  for (const sub of containsOwnChecks) {
    if (!node.ownText().includes(sub)) return false;
  }
  if (posChecks.length) {
    const sibs = node.parent ? node.parent.elements() : [node];
    const sibIdx = sibs.indexOf(node);
    for (const pc of posChecks) {
      if (pc.fn === 'eq' && sibIdx !== pc.n) return false;
      if (pc.fn === 'lt' && !(sibIdx < pc.n)) return false;
      if (pc.fn === 'gt' && !(sibIdx > pc.n)) return false;
      if (pc.fn === 'nth-child' && sibIdx + 1 !== pc.n) return false;
      if (pc.fn === 'first-child' && sibIdx !== 0) return false;
      if (pc.fn === 'last-child' && sibIdx !== sibs.length - 1) return false;
      if (pc.fn === 'nth-of-type') {
        const sameTag = sibs.filter((x) => x.tag === node.tag);
        if (sameTag.indexOf(node) + 1 !== pc.n) return false;
      }
    }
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

  // 转换 Jsoup 前缀：class.xxx / id.xxx / tag.xxx / text.xxx（匹配自身文本包含）
  if (s.startsWith('text.')) {
    const needle = s.slice(5).trim();
    const matched = [];
    const seen = new Set();
    if (needle) {
      for (const r of nodes) {
        const pool = r.tag === '#root' ? r.descendants() : [r, ...r.descendants()];
        for (const el of pool) {
          if (!seen.has(el) && el.tag !== '#text' && el.tag !== '#root' && el.ownText().includes(needle)) {
            seen.add(el);
            matched.push(el);
          }
        }
      }
    }
    return indexSpec ? applyIndexFilter(matched, indexSpec) : matched;
  }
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
    sourceState: opts.sourceState || null,
    onSourceStateChange: opts.onSourceStateChange || null,
    ajaxBudget: opts.ajaxBudget || { count: 0 },
    syncHttp: opts.syncHttp,
    key: opts.key || '',
    page: Number(opts.page) || 1,
    book: opts.book || {},
    chapter: opts.chapter || {},
    jsDepth: Number(opts.jsDepth) || 0,
    timeoutMs: Number(opts.timeoutMs) > 0 ? Math.max(2000, Math.min(30000, Number(opts.timeoutMs))) : 15000,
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
  if ((rt.jsDepth || 0) >= 4) throw new Error('书源脚本嵌套调用深度超过上限');
  const nextRt = { ...rt, jsDepth: (rt.jsDepth || 0) + 1 };
  const srcText = textFromCtx(ctx);
  const baseUrl = (ctx && ctx.baseUrl) || (rt.site && (rt.site.rule?.bookSourceUrl || rt.site.homeUrl)) || '';
  return runScript(code, {
    result: currentResult,
    baseUrl,
    key: rt.key || '',
    page: rt.page || 1,
    src: srcText,
    jsLib: (rt.site && rt.site.rule && rt.site.rule.jsLib) || '',
    sourceObj: { ...(rt.site || {}), ...(rt.site?.rule || {}) },
    sourceState: rt.sourceState || null,
    onSourceStateChange: rt.onSourceStateChange || null,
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
  if (!expr) return regexSpec ? applyRegexSuffix(textFromCtx(ctx), regexSpec).trim() : '';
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
  const loginHdr = rt && ((rt.vars && rt.vars.get('__source_login_hdr__')) || (rt.sourceState && rt.sourceState.loginHeader));
  if (loginHdr && typeof loginHdr === 'string') {
    const trimmed = loginHdr.trim();
    if (trimmed.startsWith('{')) {
      const parsed = parseLooseJsonObject(trimmed);
      for (const [k, v] of Object.entries(parsed)) {
        if (v !== undefined && v !== null && String(v) !== '') out[k] = String(v);
      }
    } else if (trimmed.includes('=')) {
      out.Cookie = out.Cookie ? `${out.Cookie}; ${trimmed}` : trimmed;
    }
  }
  return out;
}

function parseLooseJson(raw, fallback = null) {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  try {
    return JSON.parse(s);
  } catch { /* fallback to lenient parser */ }

  let out = '';
  let i = 0;
  const len = s.length;
  while (i < len) {
    const ch = s[i];
    if (ch === '/' && s[i + 1] === '/') {
      i += 2;
      while (i < len && s[i] !== '\n') i++;
      continue;
    }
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
          else if ('"\\/bfnrtu'.includes(next)) out += '\\' + next;
          else out += next;
          i += 2;
          continue;
        }
        if (c === q) {
          i++;
          break;
        }
        const code = c.charCodeAt(0);
        if (c === '"' && q === "'") out += '\\"';
        else if (c === '\n') out += '\\n';
        else if (c === '\r') out += '\\r';
        else if (c === '\t') out += '\\t';
        else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, '0')}`;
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
    return JSON.parse(out);
  } catch {
    return fallback;
  }
}

function parseLooseJsonObject(raw) {
  const parsed = parseLooseJson(raw, null);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

function splitUrlAndOptions(rawSpec) {
  const spec = String(rawSpec || '').trim();
  if (!spec.endsWith('}')) return { urlPart: spec, optsPart: '' };
  let angle = 0;
  let tpl = 0;
  for (let i = 0; i < spec.length; i++) {
    const ch = spec[i];
    if (ch === '{' && spec[i + 1] === '{') { tpl++; i++; continue; }
    if (ch === '}' && spec[i + 1] === '}' && tpl > 0) { tpl--; i++; continue; }
    if (tpl === 0) {
      if (ch === '<') { angle++; continue; }
      if (ch === '>' && angle > 0) { angle--; continue; }
      if (angle === 0 && ch === ',' && i > 0) {
        let j = i + 1;
        while (j < spec.length && /\s/.test(spec[j])) j++;
        if (spec[j] === '{' && spec[j + 1] !== '{') {
          return { urlPart: spec.slice(0, i).trim(), optsPart: spec.slice(j) };
        }
      }
    }
  }
  return { urlPart: spec, optsPart: '' };
}

function expandLegadoPageAngle(tpl, pageNum) {
  const p = Math.max(1, Number(pageNum) || 1);
  return String(tpl || '').replace(/<([^<>]*,[^<>]*)>/g, (full, inner) => {
    if (/^\s*\/?\s*(?:js|script)\b/i.test(inner)) return full;
    const parts = inner.split(',');
    return parts[Math.min(p - 1, parts.length - 1)] ?? '';
  });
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
        const filled = expandLegadoPageAngle(seg.code, urlRt.page)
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
    const pageNum = vars.page ?? 1;
    let out = expandLegadoPageAngle(tpl, pageNum)
      .replace(/\{\{\s*key\s*\}\}|\{q\}/gi, encodeKey ? encodeVal(vars.key || '') : (vars.key || ''))
      .replace(/\{\{\s*page\s*\}\}/gi, String(pageNum));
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
  const bodyJs = opts.bodyJs ? String(opts.bodyJs).trim() : '';
  return { url, method, body, headers, charset: isGbk ? 'gb18030' : 'utf-8', ...(bodyJs ? { bodyJs } : {}) };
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

async function fetchPage({ url, method = 'GET', body, headers = {}, charset = 'utf-8', timeoutMs = 15000, cookieMap = null, blockPrivate = false }) {
  const safeInitial = assertSafeUrl(url, { blockPrivate });
  const parsedUrl = new URL(safeInitial);
  const hasHdr = (name) => Object.keys(headers || {}).some((k) => k.toLowerCase() === name);
  const cookieVal = (!hasHdr('cookie') && cookieMap) ? getCookieFromMap(cookieMap, safeInitial, parsedUrl.origin, '') : '';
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
      const pr = await fetchWithProxy(safeInitial, {
        method,
        body,
        headers: fullHeaders,
        timeoutMs,
        maxBytes: 8 * 1024 * 1024,
        onRedirect: (nextUrl) => assertSafeUrl(nextUrl, { blockPrivate }),
      });
      if (pr) {
        if (cookieMap && pr.setCookies && pr.setCookies.length) mergeSetCookies(cookieMap, pr.url || safeInitial, pr.setCookies);
        const text = decodeBuf(pr.buf, pr.contentType, charset);
        return { status: pr.status, url: pr.url, contentType: pr.contentType, text };
      }
    } catch (e) {
      if (e && (e.status === 400 || e.status === 403)) throw e;
      /* fallback to direct */
    }
  }
  let cur = safeInitial;
  let curMethod = method;
  let curBody = body;
  let curHeaders = fullHeaders;
  for (let hop = 0; hop < 6; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(cur, { method: curMethod, body: curBody, headers: curHeaders, redirect: 'manual', signal: ctrl.signal });
      const sc = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      if (cookieMap && sc.length) mergeSetCookies(cookieMap, res.url || cur, sc);
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (loc) {
          const prevOrigin = new URL(cur).origin;
          cur = assertSafeUrl(new URL(loc, cur).href, { blockPrivate });
          if (new URL(cur).origin !== prevOrigin) curHeaders = stripCrossOriginHeaders(curHeaders);
          if (res.status === 301 || res.status === 302 || res.status === 303) {
            curMethod = 'GET';
            curBody = undefined;
          }
          continue;
        }
      }
      const buf = Buffer.from(await res.arrayBuffer());
      const ct = res.headers.get('content-type') || '';
      return { status: res.status, url: res.url || cur, contentType: ct, text: decodeBuf(buf, ct, charset) };
    } catch (e) {
      if (e && (e.status === 400 || e.status === 403)) throw e;
      throw new Error(formatFetchError(e));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('重定向次数过多');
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
  if (page.status === 401) {
    throw new Error('站点需要登录（登录墙，HTTP 401），已自动过滤');
  }
  if (page.status === 402) {
    throw new Error('站点需要付费或订阅（付费墙，HTTP 402），已自动过滤');
  }
  if (page.status === 202 || page.status === 403 || page.status === 429) {
    throw new Error(`站点返回 HTTP ${page.status}（可能触发防爬、登录或访问限制）`);
  }
  if (page.status === 404) {
    throw new Error('页面不存在（HTTP 404，书源地址可能已失效）');
  }
  if (page.status >= 500) {
    throw new Error(`站点服务器异常（HTTP ${page.status}）`);
  }
  const head = page.text.slice(0, 2600);
  if (CAPTCHA_PAGE_RE.test(head)) {
    throw new Error('站点触发了验证码或人机验证，已自动过滤');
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

async function fetchPageWithRuntime(reqSpec, rt) {
  const page = await fetchPage({
    timeoutMs: rt && rt.timeoutMs ? rt.timeoutMs : 15000,
    blockPrivate: !!(rt && rt.blockPrivate),
    ...reqSpec,
    cookieMap: rt.cookieMap,
  });
  checkBlocked(page);
  if (reqSpec.bodyJs && rt && rt.allowScripts) {
    try {
      const transformed = execLegadoJs(reqSpec.bodyJs, makeDocCtx(page), rt, page.text);
      if (typeof transformed === 'string' && transformed.length) {
        return { ...page, text: transformed };
      }
      if (transformed && typeof transformed === 'object') {
        return { ...page, text: JSON.stringify(transformed) };
      }
    } catch { /* bodyJs failed; keep original text */ }
  }
  return page;
}

function parseWordCountNum(raw) {
  const s = String(raw || '').replace(/[,，\s]/g, '').trim();
  if (!s) return 0;
  const m = /(\d+(?:\.\d+)?)\s*(亿|万|w|k|千)?/i.exec(s);
  if (!m) return 0;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return 0;
  const unit = (m[2] || '').toLowerCase();
  if (unit === '亿') return Math.round(n * 1e8);
  if (unit === '万' || unit === 'w') return Math.round(n * 1e4);
  if (unit === 'k' || unit === '千') return Math.round(n * 1e3);
  return Math.round(n);
}

function formatWordCount(raw) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (/^\d{4,}$/.test(s)) {
    const n = Number(s);
    if (n >= 10000) return `${(n / 10000).toFixed(n >= 1000000 ? 0 : 1)}万字`;
    return `${n}字`;
  }
  return s.slice(0, 40);
}

function extractBookSignals({ kind = '', intro = '', wordCount = '' } = {}) {
  const kindStr = String(kind || '');
  const blob = `${kindStr}\n${String(intro || '').slice(0, 260)}`;
  let rating = null;
  let ratingText = '';
  const rm = /(?:评分|打分|得分)[：:\s]*(\d+(?:\.\d+)?)\s*分?|\b(\d(?:\.\d{1,2})?|10(?:\.0)?)\s*分(?![钟秒卷])/i.exec(blob);
  if (rm) {
    const val = Number(rm[1] ?? rm[2]);
    if (Number.isFinite(val) && val > 0 && val <= 10) {
      rating = val;
      ratingText = `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1)}分`;
    }
  }
  let popularity = '';
  const pm = /(\d+(?:\.\d+)?\s*[万亿wW]?\+?\s*(?:人在读|在读|万人气|人气|人收藏|收藏|点赞|追读|订阅|推荐|点击|热度|人阅读|次阅读|阅读))|(?:热度|人气|在读|阅读)[：:\s]*(\d+(?:\.\d+)?\s*[万亿wW]?\+?)/i.exec(kindStr)
    || /(\d+(?:\.\d+)?\s*[万亿wW]\+?\s*(?:人在读|在读|人气|收藏|热度|阅读))/i.exec(String(intro || '').slice(0, 200));
  if (pm) {
    popularity = (pm[1] || `${pm[0]}`).replace(/\s+/g, '').slice(0, 24);
  }
  let updatedAt = '';
  const dm = /\b(20\d{2}[-/.]\d{1,2}[-/.]\d{1,2})\b/.exec(kindStr);
  if (dm) updatedAt = dm[1];

  const status = /完结|完本|全本/.test(kindStr) ? '完结' : (/连载/.test(kindStr) ? '连载' : '');
  const formattedWc = formatWordCount(wordCount);
  const wordCountNum = parseWordCountNum(wordCount || '');
  return { rating, ratingText, popularity, updatedAt, status, wordCount: formattedWc, wordCountNum };
}

function extractDownloadLinks(ctx, rawRule, pageUrl, rt) {
  if (!rawRule) return [];
  const rawList = evalUrlCandidates(ctx, rawRule, rt);
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    for (const part of String(item || '').split(/[\r\n,，]+/)) {
      const clean = part.trim();
      if (!clean) continue;
      const href = absUrl(splitUrlAndOptions(clean).urlPart, pageUrl);
      if (!href || !/^https?:\/\//i.test(href) || seen.has(href)) continue;
      seen.add(href);
      const isEpub = /\.epub(\?|$)/i.test(href);
      const isZip = /\.zip(\?|$)/i.test(href);
      out.push({
        format: isEpub ? 'epub' : 'txt',
        url: href,
        label: isEpub ? 'EPUB' : (isZip ? 'ZIP/TXT' : 'TXT'),
      });
      if (out.length >= 6) return out;
    }
  }
  return out;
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
  const hasBookInfo = !!(rule.ruleBookInfo && (rule.ruleBookInfo.intro || rule.ruleBookInfo.coverUrl || rule.ruleBookInfo.author || rule.ruleBookInfo.wordCount || rule.ruleBookInfo.downloadUrls));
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
    const rawWc = safeEvalStr(row, pickRule('wordCount'), rt).replace(/\s+/g, ' ').trim();
    const sig = extractBookSignals({ kind, intro, wordCount: rawWc });
    out.push({
      sourceId: site.id,
      sourceName: site.name,
      sourceKind: site.kind || '资源站',
      title,
      author,
      status: sig.status,
      tags: toList(kind).slice(0, 6),
      summary: intro.slice(0, 420),
      lastChapter: lastCh.slice(0, 120),
      wordCount: sig.wordCount,
      wordCountNum: sig.wordCountNum,
      rating: sig.rating,
      ratingText: sig.ratingText,
      popularity: sig.popularity,
      updatedAt: sig.updatedAt,
      url,
      coverUrl,
      downloads: [],
      canPullChapters: hasToc && !!url,
      hasBookInfo: hasBookInfo && !!url,
      hasReviews: hasRealReviewRule(rule.ruleReview) && !!url,
    });
  }
  return out;
}

async function searchLegado(site, query, encodeGbk, opts = {}) {
  const q = str(query);
  if (!q) return [];
  assertSourceNotGated(site);
  const rt = createRuntime(site, encodeGbk, { ...opts, key: q, page: 1 });
  if (!rt.allowScripts && sourceHasScript(site)) throw scriptDisabledError();
  const rule = site.rule || {};
  const rs = rule.ruleSearch || {};
  if (!site.searchUrl) return [];
  if (!rs.bookList || !rs.name) throw new Error('书源缺少 ruleSearch.bookList 或 name 规则');
  const baseUrl = rule.bookSourceUrl || site.homeUrl || site.searchUrl;
  const siteHeaders = resolveSiteHeaders(rule, baseUrl, rt);
  const reqSpec = parseLegadoUrlSpec(site.searchUrl, baseUrl, { key: q, page: 1 }, rt.encodeGbk, rt);
  reqSpec.headers = { ...siteHeaders, ...reqSpec.headers };
  const page = await fetchPageWithRuntime(reqSpec, rt);
  const ctx = makeDocCtx(page);
  return extractBookCards(ctx, page.url, site, rs, null, rt, 24);
}

const MAX_EXPLORE_CATS = 1000;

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
    const arr = parseLooseJson(trimmed, null);
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const title = str(item.title);
        const url = str(item.url);
        if (!title) continue;
        const basis = item.style && Number(item.style.layout_flexBasisPercent);
        cats.push({ title, url, isGroup: !url || (basis >= 0.95 && !url) });
        if (cats.length >= MAX_EXPLORE_CATS) break;
      }
      return cats;
    }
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
    if (cats.length >= MAX_EXPLORE_CATS) break;
  }
  return cats;
}

function parseLegadoLoginUi(site, encodeGbk, opts = {}) {
  const rule = site && site.rule ? site.rule : {};
  let raw = str(rule.loginUi);
  if (!raw) return [];
  if (JS_RE.test(raw)) {
    if (!opts.allowScripts) return [];
    try {
      const rt = createRuntime(site, encodeGbk, opts);
      const baseUrl = rule.bookSourceUrl || site.homeUrl || '';
      raw = evalString({ isJson: false, node: parseHtml(''), rawText: '', baseUrl }, raw, rt);
    } catch {
      return [];
    }
  }
  const arr = parseLooseJson(raw, null);
  if (!Array.isArray(arr)) return [];
  const controls = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const name = str(item.name);
    const type = str(item.type).toLowerCase() || 'text';
    if (!name || !['text', 'password', 'select', 'button'].includes(type)) continue;
    const optsRaw = item.chars || item.options;
    const options = Array.isArray(optsRaw) ? optsRaw.map((x) => str(x)).filter(Boolean).slice(0, 60) : [];
    const defaultValue = item.default !== undefined && item.default !== null ? String(item.default) : '';
    const action = str(item.action);
    controls.push({ type, name, options, defaultValue, ...(action ? { action } : {}) });
    if (controls.length >= 40) break;
  }
  return controls;
}

async function fetchLegadoExplore(site, exploreUrl, pageNum = 1, encodeGbk, opts = {}) {
  assertSourceNotGated(site);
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
  const page = await fetchPageWithRuntime(reqSpec, rt);
  const ctx = makeDocCtx(page);
  const results = extractBookCards(ctx, page.url, site, re, rs, rt, 24);
  const supportsPaging = /\{\{\s*page(?:\s*[-+]\s*\d+)?\s*\}\}|<[^<>]*,[^<>]*>|<js>|@js:/i.test(String(exploreUrl || ''));
  return { results, page: rt.page, hasMore: results.length > 0 && supportsPaging };
}

const SKIP_META_CONTAINER_RE = /(?:^|[\s_-])(?:nav|navbar|topbar|menu|header|footer|breadcrumb|copyright|sidebar)(?:$|[\s_-])/i;

function extractHtmlFallbackMeta(node) {
  const out = { wordCount: '', wordCountNum: 0, status: '', updatedAt: '' };
  if (!node) return out;
  const desc = node.descendants();
  for (const el of desc) {
    if (el.tag !== 'meta') continue;
    const prop = String(el.attrs.property || el.attrs.name || '').toLowerCase();
    const content = str(el.attrs.content);
    if (!prop || !content) continue;
    if (!out.status && prop === 'og:novel:status') {
      if (/完结|完本|全本/.test(content)) out.status = '完结';
      else if (/连载/.test(content)) out.status = '连载';
    } else if (!out.updatedAt && (prop === 'og:novel:update_time' || prop === 'og:novel:updatetime')) {
      const dm = /(20\d{2}[-/.]\d{1,2}[-/.]\d{1,2})/.exec(content);
      if (dm) out.updatedAt = dm[1];
    } else if (!out.wordCount && (prop === 'og:novel:word_count' || prop === 'og:novel:wordcount')) {
      const n = parseWordCountNum(content);
      if (n >= 100) {
        out.wordCount = formatWordCount(content);
        out.wordCountNum = n;
      }
    }
  }
  if (out.wordCount && out.status && out.updatedAt) return out;

  const chunks = [];
  let charCount = 0;
  const walk = (n) => {
    if (charCount >= 2200) return;
    if (n.tag === '#text') {
      const t = String(n.data || '').replace(/\s+/g, ' ').trim();
      if (t) {
        chunks.push(t);
        charCount += t.length + 1;
      }
      return;
    }
    if (n.tag === 'script' || n.tag === 'style' || n.tag === 'head' || n.tag === 'nav' || n.tag === 'header' || n.tag === 'footer') return;
    const idCls = `${n.attrs?.id || ''} ${n.attrs?.class || ''}`;
    if (idCls.trim() && SKIP_META_CONTAINER_RE.test(idCls)) return;
    for (const c of n.children || []) {
      walk(c);
      if (charCount >= 2200) break;
    }
  };
  walk(node);
  const headText = chunks.join(' ');
  if (!out.wordCount) {
    const wm = /(?:字\s*数[：:\s]*)(\d+(?:\.\d+)?\s*[万亿wWkK千]?\s*字?)|(\d+(?:\.\d+)?\s*[万亿wW]\s*字)/i.exec(headText);
    const raw = wm ? (wm[1] || wm[2] || '').trim() : '';
    const n = parseWordCountNum(raw);
    if (raw && n >= 100) {
      out.wordCount = formatWordCount(raw);
      out.wordCountNum = n;
    }
  }
  if (!out.status) {
    const sm = /(?:状\s*态|进\s*度)[：:\s]*(连载中?|已?完结|已?完本|全本)|(连载中|已完结|已完本|全本完结)/.exec(headText);
    const rawS = sm ? (sm[1] || sm[2] || '') : '';
    if (/完结|完本|全本/.test(rawS)) out.status = '完结';
    else if (/连载/.test(rawS)) out.status = '连载';
  }
  if (!out.updatedAt) {
    const dm = /(?:最后更新|更新时间|最新更新|更新)[：:\s]*(20\d{2}[-/.]\d{1,2}[-/.]\d{1,2})/.exec(headText);
    if (dm) out.updatedAt = dm[1];
  }
  return out;
}

function extractBookMeta(ctx, pageUrl, rb, rt) {
  if (!rb) {
    return { title: '', author: '', summary: '', coverUrl: '', kind: '', tags: [], status: '', wordCount: '', wordCountNum: 0, rating: null, ratingText: '', popularity: '', updatedAt: '', lastChapter: '', downloads: [] };
  }
  const title = safeEvalStr(ctx, rb.name, rt).replace(/\s+/g, ' ').trim();
  const author = safeEvalStr(ctx, rb.author, rt).replace(/^作者[：:]\s*/, '').replace(/\s+/g, ' ').trim();
  const summary = rb.intro ? cleanIntroText(safeEvalStr(ctx, rb.intro, rt)).slice(0, 1200) : '';
  const coverUrl = rb.coverUrl ? absUrl(safeEvalStr(ctx, rb.coverUrl, rt), pageUrl) : '';
  const kind = safeEvalStr(ctx, rb.kind, rt);
  const rawWc = safeEvalStr(ctx, rb.wordCount, rt).replace(/\s+/g, ' ').trim();
  const lastChapter = safeEvalStr(ctx, rb.lastChapter, rt).replace(/\s+/g, ' ').trim().slice(0, 120);
  const sig = extractBookSignals({ kind, intro: summary, wordCount: rawWc });
  if (!ctx.isJson && ctx.node && (!sig.wordCount || !sig.status || !sig.updatedAt)) {
    const fb = extractHtmlFallbackMeta(ctx.node);
    if (!sig.wordCount && fb.wordCount) {
      sig.wordCount = fb.wordCount;
      sig.wordCountNum = fb.wordCountNum;
    }
    if (!sig.status && fb.status) sig.status = fb.status;
    if (!sig.updatedAt && fb.updatedAt) sig.updatedAt = fb.updatedAt;
  }
  const downloads = rb.downloadUrls ? extractDownloadLinks(ctx, rb.downloadUrls, pageUrl, rt) : [];
  return {
    title,
    author,
    summary,
    coverUrl,
    kind,
    tags: toList(kind).slice(0, 6),
    status: sig.status,
    wordCount: sig.wordCount,
    wordCountNum: sig.wordCountNum,
    rating: sig.rating,
    ratingText: sig.ratingText,
    popularity: sig.popularity,
    updatedAt: sig.updatedAt,
    lastChapter,
    downloads,
  };
}

async function fetchLegadoBookInfo(site, bookUrl, encodeGbk, opts = {}) {
  assertSourceNotGated(site);
  const rule = site.rule || {};
  const origin = String(rule.bookSourceUrl || site.homeUrl || '').replace(/\/+$/, '');
  const rt = createRuntime(site, encodeGbk, { ...opts, book: { origin, ...(opts.book || { bookUrl }) } });
  if (!rt.allowScripts && sourceHasScript(site)) throw scriptDisabledError();
  const rb = rule.ruleBookInfo || {};
  const baseUrl = rule.bookSourceUrl || site.homeUrl || bookUrl;
  const headers = resolveSiteHeaders(rule, baseUrl, rt);
  const bookReq = resolveUrlMaybeSpec(bookUrl, baseUrl, rt.encodeGbk, rt, headers);
  const bookPage = await fetchPageWithRuntime(bookReq, rt);
  let ctx = makeDocCtx(bookPage);
  if (rb.init) {
    const initVal = evalString(ctx, rb.init, rt);
    if (initVal) ctx = makeDocCtx({ text: initVal, url: bookPage.url, contentType: '' });
  }
  return extractBookMeta(ctx, bookPage.url, rb, rt);
}

async function fetchLegadoReviews(site, bookUrl, encodeGbk, opts = {}) {
  assertSourceNotGated(site);
  const rule = site.rule || {};
  const rr = rule.ruleReview;
  if (!hasRealReviewRule(rr)) return [];
  const origin = String(rule.bookSourceUrl || site.homeUrl || '').replace(/\/+$/, '');
  const rt = createRuntime(site, encodeGbk, { ...opts, book: { origin, ...(opts.book || { bookUrl }) } });
  if (!rt.allowScripts && sourceHasScript(site)) throw scriptDisabledError();
  const baseUrl = rule.bookSourceUrl || site.homeUrl || bookUrl;
  const headers = resolveSiteHeaders(rule, baseUrl, rt);
  const rawRevUrl = str(rr.reviewUrl);
  let reqSpec;
  if (rawRevUrl && /^(?:https?:\/\/|\/(?!\/))/i.test(rawRevUrl) && !AT_JS_RE.test(rawRevUrl) && !/<js>/i.test(rawRevUrl)) {
    reqSpec = parseLegadoUrlSpec(rawRevUrl, bookUrl || baseUrl, {}, rt.encodeGbk, rt);
    reqSpec.headers = { ...headers, ...reqSpec.headers };
  } else {
    const targetUrl = rawRevUrl ? safeEvalStr({ isJson: false, node: parseHtml(''), rawText: '', baseUrl: bookUrl }, rawRevUrl, rt) || bookUrl : bookUrl;
    reqSpec = resolveUrlMaybeSpec(targetUrl, bookUrl || baseUrl, rt.encodeGbk, rt, headers);
  }
  const page = await fetchPageWithRuntime(reqSpec, rt);
  const ctx = makeDocCtx(page);
  const listRule = rr.reviewList || rr.listRule;
  const contentRule = rr.reviewContent || rr.contentRule;
  if (!listRule || !contentRule) return [];
  const rows = evalElements(ctx, listRule, rt);
  const out = [];
  for (const row of rows.slice(0, 30)) {
    const content = cleanIntroText(safeEvalStr(row, contentRule, rt)).slice(0, 800);
    if (!content) continue;
    out.push({
      author: safeEvalStr(row, rr.reviewAuthor || rr.authorRule, rt).slice(0, 40),
      time: safeEvalStr(row, rr.reviewTime || rr.timeRule, rt).slice(0, 40),
      content,
    });
  }
  return out;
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
    if (!single) return [];
    if (single.startsWith('[')) {
      try {
        const arr = JSON.parse(single);
        if (Array.isArray(arr)) return arr.map((x) => String(x || '').trim()).filter(Boolean);
      } catch { /* fall through */ }
    }
    return single.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  }
  const out = [];
  for (const branch of s.split('||')) {
    const { expr, regexSpec } = splitRuleAndRegex(branch.trim());
    if (!expr) {
      if (regexSpec) {
        const v = applyRegexSuffix(textFromCtx(ctx), regexSpec).trim();
        if (v) { out.push(v); break; }
      }
      continue;
    }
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
  assertSourceNotGated(site);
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
  const bookPage = await fetchPageWithRuntime(bookReq, rt);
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
        tocPage = await fetchPageWithRuntime(reqSpec, rt);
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

  const isTruthyFlag = (v) => {
    const s = String(v || '').trim().toLowerCase();
    return !!s && s !== 'false' && s !== '0' && s !== 'null' && s !== 'undefined';
  };

  const collectTocPage = (pageObj, ctxObj) => {
    let workCtx = ctxObj;
    if (rtoc.init) {
      const initVal = evalString(workCtx, rtoc.init, rt);
      if (initVal) workCtx = makeDocCtx({ text: initVal, url: pageObj.url, contentType: '' });
    }
    const rows = evalElements(workCtx, rtoc.chapterList, rt);
    for (const row of rows) {
      const title = evalString(row, rtoc.chapterName, rt).replace(/\s+/g, ' ').trim();
      if (!title) continue;
      const isVolume = rtoc.isVolume ? isTruthyFlag(safeEvalStr(row, rtoc.isVolume, rt)) : false;
      const rawChUrl = evalString(row, rtoc.chapterUrl || 'href', rt);
      const url = rawChUrl ? (splitUrlAndOptions(rawChUrl).optsPart ? rawChUrl : absUrl(rawChUrl, pageObj.url)) : '';
      if (isVolume) {
        chapters.push({ title, url: '', isVolume: true });
        continue;
      }
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const isVip = rtoc.isVip ? isTruthyFlag(safeEvalStr(row, rtoc.isVip, rt)) : false;
      const isPay = rtoc.isPay ? isTruthyFlag(safeEvalStr(row, rtoc.isPay, rt)) : false;
      if (isVip || isPay) continue;
      const updateTime = rtoc.updateTime ? safeEvalStr(row, rtoc.updateTime, rt).replace(/\s+/g, ' ').trim().slice(0, 40) : '';
      chapters.push({
        title,
        url,
        ...(updateTime ? { updateTime } : {}),
      });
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
  let failedTocPages = 0;
  let lastTocError = '';
  while (tocQueue.length && tocPagesFetched < MAX_TOC_PAGES) {
    const nextSpec = tocQueue.shift();
    try {
      const nextPage = await fetchPageWithRuntime(nextSpec, rt);
      collectTocPage(nextPage, makeDocCtx(nextPage));
      tocPagesFetched++;
    } catch (e) {
      failedTocPages++;
      lastTocError = (e && e.message) || String(e);
    }
  }
  const incompleteToc = failedTocPages > 0 || tocQueue.length > 0;
  return {
    meta,
    chapters,
    tocUrl: tocPage.url,
    incompleteToc,
    failedTocPages,
    ...(lastTocError ? { tocError: lastTocError } : {}),
  };
}

function cleanChapterParagraphs(rawText, rc, ctx, rt) {
  let text = String(rawText || '');
  if (rc && rc.replaceRegex) {
    const rawRep = String(rc.replaceRegex);
    const segs = splitRuleSegments(rawRep);
    const hasJs = segs.some((seg) => seg.type === 'js');
    if (hasJs) {
      for (const seg of segs) {
        if (seg.type === 'rule') {
          for (const line of seg.code.split('\n')) {
            const spec = line.trim().replace(/^##/, '');
            if (spec) text = applyRegexSuffix(text, spec);
          }
        } else if (rt && rt.allowScripts) {
          try {
            const out = execLegadoJs(seg.code, ctx || makeDocCtx({ text, url: '', contentType: '' }), rt, text);
            if (typeof out === 'string') text = out;
          } catch { /* ignore failing replaceRegex script */ }
        }
      }
    } else {
      for (const line of rawRep.split('\n')) {
        const spec = line.trim().replace(/^##/, '');
        if (spec) text = applyRegexSuffix(text, spec);
      }
    }
  }
  text = htmlContentToText(text);
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s\u3000\u2000-\u200b\ufeff]+|[\s\u3000\u2000-\u200b\ufeff]+$/g, ''))
    .filter(Boolean);
}

async function fetchLegadoChapter(site, chapterUrl, encodeGbk, opts = {}) {
  assertSourceNotGated(site);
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
    const page = await fetchPageWithRuntime(curReq, rt);
    seenUrls.add(page.url);
    let ctx = makeDocCtx(page);
    if (rc.init) {
      const initVal = evalString(ctx, rc.init, rt);
      if (initVal) ctx = makeDocCtx({ text: initVal, url: page.url, contentType: '' });
    }
    const raw = evalString(ctx, rc.content, rt);
    pageParts.push(...cleanChapterParagraphs(raw, rc, ctx, rt));

    if (!rc.nextContentUrl) break;
    const candidates = evalUrlCandidates(ctx, rc.nextContentUrl, rt);
    let nextReq = null;
    for (const cand of candidates) {
      if (!cand || cand === '#' || /^javascript:/i.test(cand)) continue;
      const spec = resolveUrlMaybeSpec(cand, page.url, rt.encodeGbk, rt, headers);
      if (!spec.url || seenUrls.has(spec.url) || (bookPageUrl && spec.url === bookPageUrl) || (nextChapterUrl && spec.url === nextChapterUrl)) {
        continue;
      }
      nextReq = spec;
      break;
    }
    if (!nextReq) break;
    curReq = nextReq;
    await new Promise((r) => setTimeout(r, 40));
  }
  return pageParts.join('\n\n');
}

async function pullLegadoBookToTxt(site, { title, author, bookUrl, maxChapters = 0 }, encodeGbk, opts = {}) {
  assertSourceNotGated(site);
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
    sourceState: opts.sourceState || null,
    onSourceStateChange: opts.onSourceStateChange || null,
    syncHttp: opts.syncHttp,
    book: { origin, title: title || '', name: title || '', author: author || '', bookUrl },
  };
  const tocRes = await fetchLegadoToc(site, bookUrl, encodeGbk, shared);
  checkCancelled();
  const tocVarsSnapshot = new Map(shared.vars);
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
      if (ch.isVolume || !ch.url) {
        results[idx] = { ok: true, isVolume: true, text: '' };
        doneCount++;
        continue;
      }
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
          vars: new Map(tocVarsSnapshot),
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
    if (results[i] && results[i].isVolume) {
      lines.push(target[i].title, '');
      continue;
    }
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
    incompleteToc: !!tocRes.incompleteToc,
    failedTocPages: tocRes.failedTocPages || 0,
    ...(tocRes.tocError ? { tocError: tocRes.tocError } : {}),
    meta,
  };
}

/* ---------------- 按需自动探测发现分类（纯 HTML 启发式，仅在用户触发时调用，绝不绕过反爬/登录） ---------------- */
const DETECT_SKIP_PATH_RE = /(?:^|\/)(?:login|signin|register|regist|passport|user|member|account|bookcase|bookshelf|shelf|jilu|history|record|search|so|find|pifu|skin|help|about|contact|privacy|terms|app|download|down|txt|wap|feedback|comment|forum|bbs)(?:\/|\.|$)|\.(?:apk|ipa|zip|rar|txt|epub|pdf|jpg|jpeg|png|gif|webp|svg|ico|css|js|xml|json)(?:$|\?)/i;
const DETECT_HUB_TEXT_RE = /^(?:全部分类|小说分类|分类大全|分类|作品分类|书库|全部书库|全站书库|全部小说|书单|频道)$/;
const DETECT_TOP_TEXT_RE = /^(?:阅读排行|总排行榜|小说排行榜|排行榜|排行|热门排行|点击榜|推荐榜|人气榜|热榜|总榜|月榜|周榜|最新更新|最近更新|最新小说|最新入库|新书榜|完结小说|完本小说|全本小说|完本排行|完结排行|完结|完本|全本|热门小说|精品推荐|精选推荐|全部小说|全部作品|书库)$/;
const DETECT_GENRE_TEXT_RE = /^(?:玄幻|奇幻|武侠|仙侠|修真|都市|历史|军事|科幻|灵异|悬疑|游戏|竞技|体育|言情|现言|古言|现代言情|古代言情|幻想言情|浪漫青春|轻小说|二次元|同人|诸天无限|诸天|无限|女生|女频|男生|男频|耽美|纯爱|穿越|重生|官场|职场|现实|校园|末世|网游|短篇|侦探|推理|恐怖|惊悚|种田|豪门|总裁|青春|文学|名著|经典|科幻末世|玄幻奇幻|武侠仙侠|都市言情|历史军事|游戏竞技|悬疑灵异|其他|其它)(?:小说|奇幻|仙侠|历史|科幻|悬疑|竞技|言情|类|频道|专区)?$/;
const DETECT_CAT_PATH_HINT_RE = /^\/(?:sort|fenlei|class|category|cate|list|type|channel|tag|quanben|wanben|wanjie|top|rank|paihang|shuku|zuixin|xuanhuan|xianxia|dushi|lishi|kehuan|youxi|qihuan|xuanyi|junshi|yanqing|qing|wuxia|lingyi|wangyou|tongren|zhutian|nvsheng|nansheng)(?:\/|_|-|\d|\.|$)/i;
const DETECT_NAV_CLASS_RE = /(?:^|[\s_-])(?:nav|navbar|menu|fenlei|sort|class|category|cate|channel|topbar|header|list|tabs?)(?:$|[\s_-])/i;
const DETECT_PAGER_CLASS_RE = /(?:^|[\s_-])(?:page|pages|pager|pagelink|pagination|pagelist|turnpage|nextpage)(?:$|[\s_-])/i;

const FALLBACK_EXPLORE_RULES = [
  {
    name: 'card-item',
    rule: {
      bookList: '@css:div.container div.item',
      name: 'tag.h3@tag.a@text||tag.h4@tag.a@text||tag.a.0@text',
      bookUrl: 'tag.h3@tag.a@href||tag.h4@tag.a@href||tag.a.0@href',
      author: 'tag.p.1@tag.a@text||tag.p.1@text##作者[：:]?',
      coverUrl: 'tag.a.0@tag.img@src||tag.img@src',
      kind: 'tag.p.0@tag.span@text',
      lastChapter: 'tag.ul@tag.li.0@tag.a@text',
    },
  },
  {
    name: 'jieqi-s-list',
    rule: {
      bookList: '@css:#newscontent .l ul li||@css:div.l ul li||@css:.novelslist2 ul li||@css:.txt-list li',
      name: '@css:.s2 a@text||tag.a.0@text',
      bookUrl: '@css:.s2 a@href||tag.a.0@href',
      author: '@css:.s4@text||@css:.s5@text##作者[：:]?',
      kind: '@css:.s1@text##[\\[\\]【】]',
      lastChapter: '@css:.s3 a@text',
    },
  },
  {
    name: 'bookbox',
    rule: {
      bookList: '@css:.bookbox||@css:.book-item||@css:.list-item||@css:.book_list li||@css:.book-list li',
      name: '@css:h4 a@text||@css:h3 a@text||@css:.bookname a@text||@css:.title a@text||tag.a.0@text',
      bookUrl: '@css:h4 a@href||@css:h3 a@href||@css:.bookname a@href||@css:.title a@href||tag.a.0@href',
      author: '@css:.author@text||@css:.writer@text##作者[：:]?',
      coverUrl: 'tag.img@data-original||tag.img@data-src||tag.img@src',
      intro: '@css:.intro@text||@css:.desc@text||@css:.uptime@text',
      lastChapter: '@css:.update a@text||@css:.last a@text',
    },
  },
  {
    name: 'jieqi-grid-table',
    rule: {
      bookList: '@css:table.grid tr!0||@css:.grid tr!0',
      name: 'tag.td.0@tag.a@text',
      bookUrl: 'tag.td.0@tag.a@href',
      author: 'tag.td.2@text',
      lastChapter: 'tag.td.1@tag.a@text',
      wordCount: 'tag.td.3@text',
    },
  },
  {
    name: 'dl-card',
    rule: {
      bookList: '@css:#main dl||@css:.content dl||@css:.hot dl||@css:dl.book',
      name: 'tag.dt@tag.a@text||tag.h3@tag.a@text',
      bookUrl: 'tag.dt@tag.a@href||tag.h3@tag.a@href',
      author: 'tag.dt@tag.span@text||@css:.author@text##作者[：:]?',
      coverUrl: 'tag.img@src',
      intro: 'tag.dd@text',
    },
  },
];

function cleanCategoryLabel(raw) {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/\s*[([（【]\s*\d+\s*[部本篇条个]?\s*[)\]）】]\s*$/, '')
    .trim();
}

function isInsideTagOrClass(node, tagSet, classRe) {
  let cur = node;
  let depth = 0;
  while (cur && depth < 6) {
    if (tagSet.has(cur.tag)) return true;
    const idCls = `${cur.attrs?.id || ''} ${cur.attrs?.class || ''}`;
    if (idCls.trim() && classRe.test(idCls)) return true;
    cur = cur.parent;
    depth++;
  }
  return false;
}

function collectExploreLinksFromDoc(node, pageUrl, originUrl, { allowBroad = false } = {}) {
  const hubs = [];
  const topLinks = [];
  const genreLinks = [];
  const seenKey = new Map();
  const anchors = node.descendants().filter((el) => el.tag === 'a' && el.attrs && el.attrs.href);

  for (const a of anchors) {
    const rawHref = str(a.attrs.href);
    if (!rawHref || rawHref.startsWith('#') || /^(?:javascript|mailto|tel):/i.test(rawHref)) continue;
    let u;
    try {
      u = new URL(rawHref, pageUrl);
    } catch {
      continue;
    }
    if (u.origin !== originUrl.origin) continue;
    if ((u.pathname === '/' || u.pathname === '') && !u.search) continue;
    const rel = u.pathname + u.search;
    if (DETECT_SKIP_PATH_RE.test(u.pathname)) continue;
    // 纯数字路径 /123/ 或 /123/456.html 通常是书籍详情/章节，而非分类
    if (/^\/\d+\/?$/.test(u.pathname) || /^\/\d+\/\d+\.html?$/i.test(u.pathname)) continue;
    if (/^\/(?:book|novel|xs|info|biquge|read|chapter)\/\d+/i.test(u.pathname)) continue;

    const label = cleanCategoryLabel(a.text());
    if (!label || label.length > 14) continue;
    if (/^(?:首页|主页|返回|上一页|下一页|末页|尾页|全部|更多|展开|收起|登录|注册|书架|阅读记录|看过|换肤|报错)$/i.test(label)) continue;

    const isHub = DETECT_HUB_TEXT_RE.test(label);
    const isTop = DETECT_TOP_TEXT_RE.test(label);
    const isGenre = DETECT_GENRE_TEXT_RE.test(label);
    const inNav = allowBroad || isInsideTagOrClass(a.parent, new Set(['nav', 'header']), DETECT_NAV_CLASS_RE);
    const pathLooksCat = DETECT_CAT_PATH_HINT_RE.test(u.pathname);

    if (isHub && !isTop && (pathLooksCat || inNav)) {
      if (!hubs.some((h) => h.rel === rel)) hubs.push({ title: label, rel, href: u.href });
      continue;
    }
    if (!isTop && !isGenre) {
      if (!(inNav && pathLooksCat && /^[\u4e00-\u9fa5]{2,6}$/.test(label))) continue;
    }
    const kind = isTop && !isGenre ? 'top' : 'genre';
    const existing = seenKey.get(rel);
    if (existing) {
      if (label.length > existing.title.length && label.length <= 8) existing.title = label;
      continue;
    }
    const item = { title: label, rel, href: u.href, kind };
    seenKey.set(rel, item);
    if (kind === 'top') topLinks.push(item);
    else genreLinks.push(item);
  }
  return { hubs, topLinks, genreLinks };
}

function inferPaginationTransform(sampleHref, sampleNode, originUrl) {
  let sampleUrl;
  try { sampleUrl = new URL(sampleHref); } catch { return null; }
  const anchors = sampleNode.descendants().filter((el) => el.tag === 'a' && el.attrs && el.attrs.href);
  let nextUrl = null;
  for (const pass of [0, 1]) {
    for (const a of anchors) {
      const txt = str(a.text()).replace(/\s+/g, '');
      const isNextText = /^(?:下一页|下页|下頁|next|›|»|>)$/i.test(txt);
      const isPage2 = txt === '2' && isInsideTagOrClass(a.parent, new Set(['nav']), DETECT_PAGER_CLASS_RE);
      if (pass === 0 ? !isNextText : !isPage2) continue;
      let u;
      try { u = new URL(str(a.attrs.href), sampleUrl.href); } catch { continue; }
      if (u.origin !== originUrl.origin) continue;
      if (u.pathname === sampleUrl.pathname && u.search === sampleUrl.search) continue;
      if (DETECT_SKIP_PATH_RE.test(u.pathname)) continue;
      nextUrl = u;
      break;
    }
    if (nextUrl) break;
  }
  if (!nextUrl) return null;

  const sPath = sampleUrl.pathname;
  const nPath = nextUrl.pathname;
  const sSearch = sampleUrl.search;
  const nSearch = nextUrl.search;

  // 1) 同路径，仅 query 参数变化（如 ?page=2 / &p=2）
  if (sPath === nPath && sSearch !== nSearch) {
    const sp = new URLSearchParams(sSearch);
    const np = new URLSearchParams(nSearch);
    for (const [k, v] of np.entries()) {
      if (v === '2' && sp.get(k) !== '2') {
        const param = k;
        return (rel) => {
          const u = new URL(rel, originUrl.origin);
          if (u.searchParams.has(param)) {
            const pairs = [];
            for (const [pk, pv] of u.searchParams.entries()) {
              pairs.push(`${encodeURIComponent(pk)}=${pk === param ? '{{page}}' : encodeURIComponent(pv)}`);
            }
            return `${u.pathname}?${pairs.join('&')}`;
          }
          const sep = u.search ? '&' : '?';
          return `${u.pathname}${u.search}<,${sep}${encodeURIComponent(param)}={{page}}>`;
        };
      }
    }
  }

  // 2) 目录形式：/dushi/ -> /dushi/2.html、/dushi/index_2.html、/dushi/2/
  if (sPath.endsWith('/') && nPath.startsWith(sPath) && nPath.length > sPath.length) {
    const rem = nPath.slice(sPath.length);
    const idx2 = rem.lastIndexOf('2');
    if (idx2 >= 0 && !rem.slice(0, idx2).includes('/')) {
      const pageRem = rem.slice(0, idx2) + '{{page}}' + rem.slice(idx2 + 1);
      return (rel) => {
        if (rel.includes('?') || !rel.endsWith('/')) return rel;
        return `${rel}<,${pageRem}>`;
      };
    }
  }

  // 3) 末尾数字 1 -> 2（如 /sort/1/1.html -> /sort/1/2.html，/fenlei/1/1/ -> /fenlei/1/2/）
  const tail1 = /^(.*?)([/_-])1(\.html?|\/)?$/i.exec(sPath);
  if (tail1) {
    const expect2 = `${tail1[1]}${tail1[2]}2${tail1[3] || ''}`;
    if (nPath.toLowerCase() === expect2.toLowerCase()) {
      const sep = tail1[2];
      const ext = tail1[3] || '';
      const escSep = sep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const escExt = ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pat = new RegExp(`${escSep}1${escExt}$`, 'i');
      return (rel) => {
        const [p, qs] = rel.split('?');
        if (!pat.test(p)) return rel;
        return p.replace(pat, `${sep}{{page}}${ext}`) + (qs ? '?' + qs : '');
      };
    }
  }

  // 4) 扩展名前追加 -2 / _2（如 /paihang/dushi.html -> /paihang/dushi-2.html）
  const extM = /^(.*)(\.html?)$/i.exec(sPath);
  if (extM) {
    for (const sep of ['-', '_']) {
      if (nPath.toLowerCase() === `${extM[1]}${sep}2${extM[2]}`.toLowerCase()) {
        const ext = extM[2];
        const pat = new RegExp(`${ext.replace('.', '\\.')}$`, 'i');
        return (rel) => {
          const [p, qs] = rel.split('?');
          if (!pat.test(p)) return rel;
          return p.replace(pat, `<${ext},${sep}{{page}}${ext}>`) + (qs ? '?' + qs : '');
        };
      }
    }
  }

  return null;
}

function validateDetectedCards(cards, sampleHref, originUrl) {
  const seen = new Set();
  const valid = [];
  for (const c of cards || []) {
    const title = str(c.title);
    const url = str(c.url);
    if (!title || title.length > 60 || !url) continue;
    if (/^(?:首页|主页|上一页|下一页|末页|尾页|分类|排行|完结|登录|注册)$/.test(title)) continue;
    let u;
    try { u = new URL(url); } catch { continue; }
    if (u.origin !== originUrl.origin) continue;
    if (u.href === sampleHref) continue;
    if (DETECT_SKIP_PATH_RE.test(u.pathname)) continue;
    if (seen.has(u.href)) continue;
    seen.add(u.href);
    valid.push(c);
  }
  return valid;
}

function synthesizeRepeatingListRule(sampleNode, sampleHref, originUrl) {
  const containers = sampleNode.descendants().filter((el) => el.tag === 'ul' || el.tag === 'div' || el.tag === 'tbody');
  let best = null;
  for (const box of containers) {
    if (isInsideTagOrClass(box, new Set(['nav', 'header', 'footer']), DETECT_PAGER_CLASS_RE)) continue;
    const kids = box.elements().filter((c) => c.tag === 'li' || c.tag === 'div' || c.tag === 'tr' || c.tag === 'dl');
    if (kids.length < 5 || kids.length > 80) continue;
    const tagCounts = new Map();
    for (const k of kids) tagCounts.set(k.tag, (tagCounts.get(k.tag) || 0) + 1);
    let dominantTag = '';
    let dominantCount = 0;
    for (const [t, cnt] of tagCounts.entries()) {
      if (cnt > dominantCount) { dominantTag = t; dominantCount = cnt; }
    }
    if (dominantCount < 5) continue;
    const rows = kids.filter((k) => k.tag === dominantTag);
    let hits = 0;
    for (const row of rows) {
      const a = row.descendants().find((el) => {
        if (el.tag !== 'a' || !el.attrs?.href) return false;
        const t = str(el.text());
        if (t.length < 2 || t.length > 45) return false;
        try {
          const u = new URL(el.attrs.href, sampleHref);
          return u.origin === originUrl.origin && u.href !== sampleHref && !DETECT_SKIP_PATH_RE.test(u.pathname);
        } catch { return false; }
      });
      if (a) hits++;
    }
    if (hits < Math.max(5, Math.ceil(rows.length * 0.6))) continue;
    let sel = '';
    const id = str(box.attrs?.id);
    const cls = str(box.attrs?.class).split(/\s+/).find((c) => c && /^[a-zA-Z_-][a-zA-Z0-9_-]{1,30}$/.test(c) && !/^(?:clear|clearfix|container|wrap|wrapper|box|row|col|main)$/i.test(c));
    if (id && /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(id)) sel = `@css:#${id} > ${dominantTag}`;
    else if (cls) sel = `@css:.${cls} > ${dominantTag}`;
    else continue;
    const score = hits + (id ? 3 : 0);
    if (!best || score > best.score) {
      best = {
        score,
        rule: {
          bookList: sel,
          name: '@css:h3 a@text||@css:h4 a@text||@css:h2 a@text||tag.a.0@text',
          bookUrl: '@css:h3 a@href||@css:h4 a@href||@css:h2 a@href||tag.a.0@href',
          author: '@css:.author@text||tag.span.1@text##作者[：:]?',
          coverUrl: 'tag.img@src',
        },
      };
    }
  }
  return best ? best.rule : null;
}

function pickExploreRuleForPage(sampleCtx, sampleHref, originUrl, site, rt) {
  const rule = site.rule || {};
  const rs = rule.ruleSearch || {};
  // 1) 优先尝试直接复用书源自带的 ruleSearch
  if (rs.bookList && rs.name) {
    const cards = extractBookCards(sampleCtx, sampleHref, site, {}, rs, rt, 24);
    const valid = validateDetectedCards(cards, sampleHref, originUrl);
    if (valid.length >= 3) {
      return { ruleExplore: null, usedFallback: false, sampleCount: valid.length, sampleTitles: valid.slice(0, 3).map((x) => x.title) };
    }
  }
  // 2) 尝试常见中文小说站模板
  for (const tpl of FALLBACK_EXPLORE_RULES) {
    const cards = extractBookCards(sampleCtx, sampleHref, site, tpl.rule, {}, rt, 24);
    const valid = validateDetectedCards(cards, sampleHref, originUrl);
    if (valid.length >= 3) {
      return { ruleExplore: tpl.rule, usedFallback: true, templateName: tpl.name, sampleCount: valid.length, sampleTitles: valid.slice(0, 3).map((x) => x.title) };
    }
  }
  // 3) 通用重复列表容器兜底
  const synth = synthesizeRepeatingListRule(sampleCtx.node, sampleHref, originUrl);
  if (synth) {
    const cards = extractBookCards(sampleCtx, sampleHref, site, synth, {}, rt, 24);
    const valid = validateDetectedCards(cards, sampleHref, originUrl);
    if (valid.length >= 3) {
      return { ruleExplore: synth, usedFallback: true, templateName: 'auto-list', sampleCount: valid.length, sampleTitles: valid.slice(0, 3).map((x) => x.title) };
    }
  }
  return null;
}

async function detectLegadoExplore(site, encodeGbk, opts = {}) {
  assertSourceNotGated(site);
  const rule = site.rule || {};
  const rawOrigin = String(rule.bookSourceUrl || site.homeUrl || '').replace(/#.*$/, '').replace(/\*+$/, '').trim();
  let originUrl;
  try {
    originUrl = new URL(rawOrigin);
  } catch {
    throw Object.assign(new Error('书源缺少有效的网站首页地址，无法自动探测分类'), { status: 400 });
  }
  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
    throw Object.assign(new Error('仅支持 http/https 网页书源自动探测分类'), { status: 400 });
  }
  const rt = createRuntime(site, encodeGbk, { timeoutMs: 10000, ...opts });
  if (!rt.allowScripts && sourceHasScript(site)) throw scriptDisabledError();

  const headers = resolveSiteHeaders(rule, originUrl.origin, rt);
  const homeUrl = originUrl.origin + '/';
  const homePage = await fetchPageWithRuntime({ url: homeUrl, method: 'GET', headers, charset: 'utf-8' }, rt);
  const homeCtx = makeDocCtx(homePage);
  if (homeCtx.isJson || !homeCtx.node) {
    throw Object.assign(new Error('该书源返回的是 JSON/API 数据而非网页，无法从页面导航自动识别分类'), { status: 422 });
  }
  const finalOrigin = new URL(homePage.url);
  const homeHarvest = collectExploreLinksFromDoc(homeCtx.node, homePage.url, finalOrigin);

  const combinedMap = new Map();
  const ordered = [];
  const pushItem = (it) => {
    const existing = combinedMap.get(it.rel);
    if (existing) {
      if (it.title.length > existing.title.length && it.title.length <= 8) existing.title = it.title;
      return;
    }
    const copy = { ...it };
    combinedMap.set(copy.rel, copy);
    ordered.push(copy);
  };

  for (const it of homeHarvest.topLinks) pushItem(it);
  for (const it of homeHarvest.genreLinks) pushItem(it);

  // 首页分类不足 4 个且有「分类」总入口时，跟进 1 次分类总页（例如 /fenlei/）
  if (homeHarvest.genreLinks.length < 4 && homeHarvest.hubs.length) {
    try {
      const hub = homeHarvest.hubs[0];
      const hubPage = await fetchPageWithRuntime({ url: hub.href, method: 'GET', headers, charset: 'utf-8' }, rt);
      const hubCtx = makeDocCtx(hubPage);
      if (!hubCtx.isJson && hubCtx.node) {
        const hubHarvest = collectExploreLinksFromDoc(hubCtx.node, hubPage.url, finalOrigin, { allowBroad: true });
        for (const it of hubHarvest.genreLinks) pushItem(it);
        for (const it of hubHarvest.topLinks) pushItem(it);
      }
    } catch { /* ignore hub failure and keep homepage links */ }
  }

  // 如果仍然没有任何候选，把 hub 本身也作为候选尝试（例如 /shuku/ 本身就是书库列表）
  if (!ordered.length && homeHarvest.hubs.length) {
    for (const h of homeHarvest.hubs.slice(0, 3)) {
      pushItem({ title: h.title, rel: h.rel, href: h.href, kind: 'top' });
    }
  }

  const candidates = ordered.slice(0, 24);
  if (!candidates.length) {
    throw Object.assign(new Error('未在站点首页/分类页发现可识别的分类导航链接，该站可能仅支持搜索'), { status: 422 });
  }

  // 抽样测试 1~2 个候选分类页（优先题材分类，其次榜单），验证列表规则并反推翻页模板
  const samplePool = [
    ...candidates.filter((c) => c.kind === 'genre').slice(0, 1),
    ...candidates.filter((c) => c.kind === 'top').slice(0, 1),
    ...candidates.slice(0, 2),
  ].filter((c, i, arr) => arr.findIndex((x) => x.rel === c.rel) === i).slice(0, 2);

  let matched = null;
  let pageTransform = null;
  for (const sample of samplePool) {
    let samplePage;
    try {
      samplePage = await fetchPageWithRuntime({ url: sample.href, method: 'GET', headers, charset: 'utf-8' }, rt);
    } catch {
      continue;
    }
    const sampleCtx = makeDocCtx(samplePage);
    if (sampleCtx.isJson || !sampleCtx.node) continue;
    const hit = pickExploreRuleForPage(sampleCtx, samplePage.url, finalOrigin, site, rt);
    if (hit) {
      matched = { ...hit, sampleTitle: sample.title };
      pageTransform = inferPaginationTransform(samplePage.url, sampleCtx.node, finalOrigin);
      break;
    }
  }

  if (!matched) {
    throw Object.assign(
      new Error(`发现了 ${candidates.length} 个疑似分类链接，但无法自动匹配列表解析规则；你仍可直接搜书，或手动编辑书源的 ruleExplore`),
      { status: 422 }
    );
  }

  const categories = candidates.map((c) => {
    const url = pageTransform ? pageTransform(c.rel) : c.rel;
    return { title: c.title, url };
  });
  const exploreUrl = categories.map((c) => `${c.title}::${c.url}`).join('\n');

  return {
    exploreUrl,
    ruleExplore: matched.ruleExplore || undefined,
    usedFallbackRule: !!matched.usedFallback,
    categories,
    sampleCount: matched.sampleCount,
    sampleTitle: matched.sampleTitle,
    sampleTitles: matched.sampleTitles,
    supportsPaging: !!pageTransform,
  };
}

module.exports = {
  parseHtml,
  parseLooseJson,
  isLegadoSource,
  sourceHasScript,
  detectSourceGates,
  GATE_REASONS,
  hasRealReviewRule,
  inspectLegadoSource,
  convertLegadoSource,
  convertLegadoSearchOnly,
  evalElements,
  evalString,
  parseLegadoUrlSpec,
  searchLegado,
  parseLegadoExploreCategories,
  parseLegadoLoginUi,
  fetchLegadoExplore,
  fetchLegadoBookInfo,
  fetchLegadoReviews,
  fetchLegadoToc,
  fetchLegadoChapter,
  pullLegadoBookToTxt,
  detectLegadoExplore,
  SCRIPT_DISABLED_ERR,
};
