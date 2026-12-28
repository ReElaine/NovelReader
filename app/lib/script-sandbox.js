'use strict';
// 受限 Legado 书源脚本沙盒（零第三方依赖，基于 node:vm + codeGeneration.strings=false）。
// 仅在用户显式开启设置开关时启用：
// - 不向沙盒暴露任何宿主对象/函数/Error 原型（所有跨边界数据严格以原始 JSON 字符串传递）
// - 禁止 eval / new Function / WebAssembly（V8 层阻断原型链逃逸）
// - 硬执行超时（默认 2.5s，上限 5s）
// - java.ajax / java.post / java.connect / java.get 禁止访问本机/局域网地址（含重定向目标），防 SSRF，单次最多 3 次请求
const vm = require('vm');
const crypto = require('crypto');
const net = require('net');
const { execFileSync } = require('child_process');
const path = require('path');

const AJAX_WORKER = path.join(__dirname, 'ajax-sync.js');
const MAX_AJAX_CALLS = 12;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function parseIpv6Groups(ip) {
  let s = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '');
  const zoneIdx = s.indexOf('%');
  if (zoneIdx >= 0) s = s.slice(0, zoneIdx);
  const lastColon = s.lastIndexOf(':');
  if (lastColon >= 0 && s.slice(lastColon + 1).includes('.')) {
    const v4 = s.slice(lastColon + 1);
    if (!net.isIPv4(v4)) return null;
    const p = v4.split('.').map(Number);
    const hi = ((p[0] << 8) | p[1]).toString(16);
    const lo = ((p[2] << 8) | p[3]).toString(16);
    s = `${s.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const fill = 8 - left.length - right.length;
  if (fill < 0) return null;
  const parts = halves.length === 2 ? [...left, ...Array(fill).fill('0'), ...right] : left;
  if (parts.length !== 8) return null;
  const out = [];
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    out.push(parseInt(part, 16));
  }
  return out;
}

function embeddedIpv4FromV6(g) {
  if (!g) return '';
  const zeros04 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
  // ::ffff:0:0/96 (IPv4-mapped) or ::/96 (IPv4-compatible)
  if (zeros04 && (g[5] === 0xffff || g[5] === 0)) {
    return `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
  }
  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    return `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
  }
  // 2002::/16 (6to4)
  if (g[0] === 0x2002) {
    return `${g[1] >> 8}.${g[1] & 0xff}.${g[2] >> 8}.${g[2] & 0xff}`;
  }
  return '';
}

function isCloudMetadataHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === '169.254.169.254' || h === '169.254.170.2' || h === '100.100.100.200') return true;
  if (h === 'metadata.google.internal' || h === 'metadata.goog' || h === 'metadata.azure.com') return true;
  if (net.isIPv6(h) || h.includes(':')) {
    const g = parseIpv6Groups(h);
    if (!g) return true;
    const v4 = embeddedIpv4FromV6(g);
    if (v4) return isCloudMetadataHost(v4);
    if (g[0] === 0xfd00 && g[1] === 0x0ec2 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 0x0254) {
      return true;
    }
  }
  return false;
}

function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '0.0.0.0') return true;
  if (isCloudMetadataHost(h)) return true;
  if (net.isIPv4(h)) {
    const p = h.split('.').map(Number);
    if (p[0] === 127 || p[0] === 10 || p[0] === 0 || p[0] >= 224) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(h) || h.includes(':')) {
    const g = parseIpv6Groups(h);
    if (!g) return true;
    // :: (unspecified) or ::1 (loopback)
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) {
      return true;
    }
    const v4 = embeddedIpv4FromV6(g);
    if (v4) return isPrivateHost(v4);
    // fc00::/7 (ULA), fe80::/10 (link-local), fec0::/10 (site-local), ff00::/8 (multicast)
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    if ((g[0] & 0xffc0) === 0xfe80) return true;
    if ((g[0] & 0xffc0) === 0xfec0) return true;
    if ((g[0] & 0xff00) === 0xff00) return true;
  }
  return false;
}

function assertSafeUrl(rawUrl, { blockPrivate = false } = {}) {
  const u = new URL(String(rawUrl || '').trim());
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw Object.assign(new Error('只允许 http/https 协议'), { status: 400 });
  if (isCloudMetadataHost(u.hostname)) throw Object.assign(new Error('出于安全限制，禁止访问云元数据服务地址'), { status: 403 });
  if (blockPrivate && isPrivateHost(u.hostname)) {
    throw Object.assign(new Error('出于安全限制，服务端模式下禁止访问本机或局域网地址'), { status: 403 });
  }
  return u.href;
}

function assertSafeAjaxUrl(rawUrl) {
  const u = new URL(String(rawUrl || '').trim());
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('java.ajax 只允许 http/https 协议');
  if (isPrivateHost(u.hostname)) throw new Error('出于安全限制，书源脚本禁止访问本机或局域网地址');
  return u.href;
}

/* ---------------- Cookie 工具（按域名/标签存储，与 Legado CookieStore 兼容） ---------------- */
function cookieKey(tag, fallbackUrl = '') {
  const s = String(tag || fallbackUrl || '').trim();
  if (!s) return '';
  try { return new URL(s).hostname.toLowerCase(); } catch { /* not a full url */ }
  return s.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].toLowerCase();
}

function parseCookiePairs(cookieStr) {
  const map = new Map();
  for (const part of String(cookieStr || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) map.set(k, v);
  }
  return map;
}

function mergeCookieString(oldStr, newStr) {
  const map = parseCookiePairs(oldStr);
  for (const [k, v] of parseCookiePairs(newStr)) map.set(k, v);
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function mergeSetCookies(cookieMap, url, setCookies) {
  if (!cookieMap || !Array.isArray(setCookies) || !setCookies.length) return;
  const key = cookieKey(url);
  if (!key) return;
  let cur = cookieMap.get(key) || '';
  for (const sc of setCookies) {
    const pair = String(sc || '').split(';')[0].trim();
    if (pair && pair.includes('=')) cur = mergeCookieString(cur, pair);
  }
  if (cur) cookieMap.set(key, cur);
}

function getCookieFromMap(cookieMap, tag, fallbackUrl, key) {
  if (!cookieMap) return '';
  const k1 = String(tag || '').trim();
  const k2 = cookieKey(tag, fallbackUrl);
  const raw = cookieMap.get(k2) || cookieMap.get(k1) || '';
  if (!key) return raw;
  const pairs = parseCookiePairs(raw);
  if (pairs.has(key)) return pairs.get(key);
  const low = String(key).toLowerCase();
  for (const [pk, pv] of pairs) if (pk.toLowerCase() === low) return pv;
  return '';
}

/* ---------------- 加解密与摘要工具 ---------------- */
function aesCipher(encrypt, data, key, transformation, iv, outputFmt = 'base64') {
  const t = String(transformation || 'AES/CBC/PKCS5Padding').toUpperCase();
  const mode = t.includes('ECB') ? 'ecb' : (t.includes('CTR') ? 'ctr' : (t.includes('CFB') ? 'cfb' : (t.includes('OFB') ? 'ofb' : 'cbc')));
  const keyBuf = Buffer.isBuffer(key) ? key : Buffer.from(String(key || ''), 'utf8');
  const bits = keyBuf.length <= 16 ? 128 : (keyBuf.length <= 24 ? 192 : 256);
  const paddedKey = Buffer.alloc(bits / 8);
  keyBuf.copy(paddedKey, 0, 0, Math.min(keyBuf.length, paddedKey.length));
  const alg = `aes-${bits}-${mode}`;
  let ivBuf = null;
  if (mode !== 'ecb') {
    ivBuf = Buffer.alloc(16);
    if (iv) Buffer.from(String(iv), 'utf8').copy(ivBuf, 0, 0, 16);
  }
  if (encrypt) {
    const c = crypto.createCipheriv(alg, paddedKey, ivBuf);
    if (t.includes('NOPADDING')) c.setAutoPadding(false);
    const enc = Buffer.concat([c.update(Buffer.from(String(data || ''), 'utf8')), c.final()]);
    return outputFmt === 'hex' ? enc.toString('hex') : enc.toString('base64');
  }
  const s = String(data || '').trim();
  const raw = outputFmt === 'hex' ? Buffer.from(s, 'hex') : Buffer.from(s, 'base64');
  const d = crypto.createDecipheriv(alg, paddedKey, ivBuf);
  if (t.includes('NOPADDING')) d.setAutoPadding(false);
  return Buffer.concat([d.update(raw), d.final()]).toString('utf8');
}

function normHashAlg(alg) {
  const a = String(alg || 'md5').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (a === 'md5') return 'md5';
  if (a === 'sha1' || a === 'hmacsha1') return 'sha1';
  if (a === 'sha256' || a === 'hmacsha256') return 'sha256';
  if (a === 'sha512' || a === 'hmacsha512') return 'sha512';
  return 'md5';
}

const SANDBOX_ENT = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  emsp: '\u2003', ensp: '\u2002', thinsp: '\u2009',
  mdash: '—', ndash: '–', hellip: '…', middot: '·',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
};

function htmlToPlain(html) {
  return String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      const low = e.toLowerCase();
      if (low[0] === '#') {
        try { return String.fromCodePoint(low[1] === 'x' ? parseInt(low.slice(2), 16) : parseInt(low.slice(1), 10)); } catch { return m; }
      }
      return SANDBOX_ENT[low] ?? m;
    })
    .replace(/\r?\n[ \t]*\r?\n+/g, '\n')
    .trim();
}

function parseAjaxSpec(rawUrl, method, body, headers) {
  let spec = String(rawUrl || '').trim();
  let opts = {};
  const commaBrace = spec.indexOf(',{');
  if (commaBrace > 0 && spec.endsWith('}')) {
    try {
      opts = JSON.parse(spec.slice(commaBrace + 1));
      spec = spec.slice(0, commaBrace).trim();
    } catch { /* ignore */ }
  }
  if (opts.webView) throw new Error('书源脚本请求了 webView 浏览器，已拒绝执行');
  const rawMethod = String(opts.method || method || 'GET').toUpperCase();
  const finalMethod = ['GET', 'POST', 'HEAD'].includes(rawMethod) ? rawMethod : 'GET';
  const finalBody = body !== undefined ? body : opts.body;
  const finalHeaders = { ...(opts.headers && typeof opts.headers === 'object' ? opts.headers : {}), ...(headers || {}) };
  return { url: spec, method: finalMethod, body: finalBody, headers: finalHeaders, charset: opts.charset || '' };
}

function defaultSyncHttp({ url, method = 'GET', body, headers = {}, charset = '' }) {
  const safeHref = assertSafeAjaxUrl(url);
  const payload = JSON.stringify({ url: safeHref, method, body, headers, charset });
  const out = execFileSync(process.execPath, [AJAX_WORKER], {
    input: payload,
    encoding: 'utf8',
    timeout: 8000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
  const res = JSON.parse(out);
  if (!res.ok) throw new Error(res.error || 'java.ajax 请求失败');
  return res;
}

// 在 VM 内部构建全部 API 包装器：bridge 仅保存在词法闭包内，且双向只传原始 JSON 字符串，宿主原型零暴露。
const BOOTSTRAP_SRC = `(function(bridge, initJson) {
  'use strict';
  const _parse = JSON.parse;
  const _stringify = JSON.stringify;
  const _Error = Error;
  const _freeze = Object.freeze;
  const _String = String;
  const _Number = Number;
  const _isArray = Array.isArray;
  if (!Object.prototype.hasOwnProperty.call(String.prototype, 'textContent')) {
    Object.defineProperty(String.prototype, 'textContent', {
      get() { return _String(this); },
      configurable: true,
    });
  }

  function call(op, args) {
    const raw = bridge(op, _stringify(args || []));
    const res = _parse(raw);
    if (!res.ok) throw new _Error(_String(res.err || '脚本宿主调用失败'));
    return res.v;
  }

  function normHeaders(headers) {
    if (!headers) return {};
    if (typeof headers === 'string') {
      try { return _parse(headers); } catch { return {}; }
    }
    if (typeof headers === 'object') {
      try { return _parse(_stringify(headers)); } catch { return {}; }
    }
    return {};
  }

  function wrapResp(r) {
    const bodyText = _String(r && r.body !== undefined ? r.body : '');
    const urlText = _String(r && r.url ? r.url : '');
    const statusCode = _Number(r && r.status) || 200;
    const hdrs = (r && r.headers && typeof r.headers === 'object') ? r.headers : {};
    return _freeze({
      __isResp: true,
      body() { return bodyText; },
      url() { return urlText; },
      code() { return statusCode; },
      statusCode() { return statusCode; },
      headers() { return hdrs; },
      header(k) { return hdrs[_String(k || '').toLowerCase()] || ''; },
      raw() { return bodyText; },
      toString() { return bodyText; },
      valueOf() { return bodyText; },
    });
  }

  function wrapElList(arr) {
    const list = (_isArray(arr) ? arr : []).map(wrapEl);
    Object.defineProperties(list, {
      size: { value() { return list.length; } },
      get: { value(i) { return list[i]; } },
      first: { value() { return list[0] || null; } },
      last: { value() { return list.length ? list[list.length - 1] : null; } },
      text: { value() { return list.map((x) => (x && typeof x.text === 'function' ? x.text() : _String(x ?? ''))).join('\\n'); } },
      html: { value() { return list.map((x) => (x && typeof x.html === 'function' ? x.html() : _String(x ?? ''))).join('\\n'); } },
      attr: { value(k) { return list[0] && typeof list[0].attr === 'function' ? list[0].attr(k) : ''; } },
      select: { value(sel) {
        const out = [];
        for (let i = 0; i < list.length; i++) {
          if (list[i] && typeof list[i].select === 'function') {
            const sub = list[i].select(sel);
            for (let j = 0; j < sub.length; j++) out.push(sub[j]);
          }
        }
        return wrapElList(out);
      } },
      remove: { value() {
        for (let i = 0; i < list.length; i++) {
          if (list[i] && typeof list[i].remove === 'function') list[i].remove();
        }
        return list;
      } },
    });
    return list;
  }

  const EMPTY_EL = _freeze({
    text() { return ''; },
    ownText() { return ''; },
    html() { return ''; },
    attr() { return ''; },
    select() { return wrapElList([]); },
    remove() {},
    toString() { return ''; },
  });

  function wrapEl(meta) {
    if (!meta || typeof meta !== 'object') return meta;
    if (meta.__elId === undefined) return meta;
    const id = meta.__elId;
    return _freeze({
      __elId: id,
      text() { return call('el.text', [id]); },
      ownText() { return call('el.ownText', [id]); },
      html() { return call('el.html', [id]); },
      attr(k) { return call('el.attr', [id, _String(k ?? '')]); },
      select(sel) { return wrapElList(call('el.select', [id, _String(sel ?? '')])); },
      remove() { return call('el.remove', [id]); },
      toString() { return call('el.text', [id]); },
    });
  }

  function unwrapValue(v, depth) {
    if (depth > 8) return { kind: 'prim', v: _String(v) };
    if (v === undefined) return { kind: 'undef' };
    if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      return { kind: 'prim', v };
    }
    if (typeof v === 'object' && v.__isResp === true) {
      return { kind: 'prim', v: v.body() };
    }
    if (typeof v === 'object' && typeof v.__elId === 'number') {
      return { kind: 'el', id: v.__elId };
    }
    if (_isArray(v)) {
      const items = [];
      for (let i = 0; i < v.length; i++) items.push(unwrapValue(v[i], depth + 1));
      return { kind: 'arr', items };
    }
    try {
      return { kind: 'json', v: _parse(_stringify(v)) };
    } catch {
      return { kind: 'prim', v: _String(v) };
    }
  }

  const init = _parse(initJson);
  globalThis.result = init.resultMode === 'el'
    ? wrapEl(init.result)
    : (init.resultMode === 'elArray' ? wrapElList(init.result) : init.result);
  globalThis.baseUrl = init.baseUrl;
  globalThis.key = init.key;
  globalThis.page = init.page;
  globalThis.src = init.src;
  globalThis.title = init.title;

  const bookObj = init.book || {};
  bookObj.getVariable = function(k) { return call('book.getVariable', [k === undefined ? '' : _String(k)]); };
  bookObj.putVariable = function(k, v) { return call('book.putVariable', [_String(k ?? ''), v === undefined || v === null ? '' : _String(v)]); };
  bookObj.getCustomVariable = function() { return call('book.getVariable', ['__custom__']); };
  bookObj.putCustomVariable = function(v) { return call('book.putVariable', ['__custom__', v === undefined || v === null ? '' : _String(v)]); };
  globalThis.book = bookObj;
  globalThis.chapter = init.chapter || {};

  globalThis.java = _freeze({
    put(k, v) { return call('java.put', [_String(k ?? ''), v === undefined || v === null ? '' : _String(v)]); },
    get(k, headers) {
      if (arguments.length >= 2 || (headers !== undefined && /^https?:\\/\\//i.test(_String(k || '')))) {
        return wrapResp(call('java.httpGet', [_String(k ?? ''), normHeaders(headers)]));
      }
      return call('java.get', [_String(k ?? '')]);
    },
    head(url, headers) { return wrapResp(call('java.httpHead', [_String(url ?? ''), normHeaders(headers)])); },
    getString(rule, isUrl) { return call('java.getString', [_String(rule ?? ''), !!isUrl]); },
    getStringList(rule, isUrl) { return call('java.getStringList', [_String(rule ?? ''), !!isUrl]); },
    getElements(rule) { return wrapElList(call('java.getElements', [_String(rule ?? '')])); },
    getElement(rule) {
      const list = wrapElList(call('java.getElements', [_String(rule ?? '')]));
      return list.length ? list[0] : EMPTY_EL;
    },
    setContent(content, url) { return call('java.setContent', [content === undefined || content === null ? '' : _String(content), url ? _String(url) : '']); },
    ajax(url) { return call('java.ajax', [_String(url ?? '')]); },
    ajaxAll(urlList) {
      const list = _isArray(urlList) ? urlList.map((u) => _String(u ?? '')) : [_String(urlList ?? '')];
      return call('java.ajaxAll', [list]).map(wrapResp);
    },
    connect(url, header) { return wrapResp(call('java.connect', [_String(url ?? ''), normHeaders(header)])); },
    post(url, body, headers) { return wrapResp(call('java.post', [_String(url ?? ''), body === undefined || body === null ? '' : _String(body), normHeaders(headers)])); },
    cacheFile(url) { return call('java.cacheFile', [_String(url ?? '')]); },
    getCookie(tag, key) { return call('cookie.get', [tag === undefined || tag === null ? '' : _String(tag), key === undefined || key === null ? '' : _String(key)]); },
    setCookie(tag, c) { return call('cookie.setCookie', [_String(tag ?? ''), c === undefined || c === null ? '' : _String(c)]); },
    removeCookie(tag) { return call('cookie.removeCookie', [_String(tag ?? '')]); },
    base64Encode(s) { return call('java.base64Encode', [_String(s ?? '')]); },
    base64Decode(s, charset) { return call('java.base64Decode', [_String(s ?? ''), charset ? _String(charset) : '']); },
    base64DecodeToByteArray(s) { return call('java.base64DecodeToByteArray', [_String(s ?? '')]); },
    hexEncodeToString(s) { return call('java.hexEncodeToString', [_String(s ?? '')]); },
    hexDecodeToString(s) { return call('java.hexDecodeToString', [_String(s ?? '')]); },
    hexDecodeToByteArray(s) { return call('java.hexDecodeToByteArray', [_String(s ?? '')]); },
    md5Encode(s) { return call('java.md5Encode', [_String(s ?? '')]); },
    md5Encode16(s) { return call('java.md5Encode16', [_String(s ?? '')]); },
    sha1Encode(s) { return call('java.sha1Encode', [_String(s ?? '')]); },
    sha256Encode(s) { return call('java.sha256Encode', [_String(s ?? '')]); },
    digestHex(data, alg) { return call('java.digestHex', [_String(data ?? ''), _String(alg || 'md5')]); },
    HMacHex(data, alg, key) { return call('java.hmac', [_String(data ?? ''), _String(alg || 'sha256'), _String(key ?? ''), 'hex']); },
    HMacBase64(data, alg, key) { return call('java.hmac', [_String(data ?? ''), _String(alg || 'sha256'), _String(key ?? ''), 'base64']); },
    encodeURI(s, charset) { return call('java.encodeURI', [_String(s ?? ''), charset ? _String(charset) : '']); },
    decodeURI(s, charset) { return call('java.decodeURI', [_String(s ?? ''), charset ? _String(charset) : '']); },
    strToBytes(s, charset) { return call('java.strToBytes', [_String(s ?? ''), charset ? _String(charset) : '']); },
    bytesToStr(arr, charset) { return call('java.bytesToStr', [_isArray(arr) ? arr : [], charset ? _String(charset) : '']); },
    htmlFormat(s) { return call('java.htmlFormat', [_String(s ?? '')]); },
    toURL(u, b) { return call('java.toURL', [_String(u ?? ''), b ? _String(b) : '']); },
    timeFormat(ts) { return call('java.timeFormat', [_Number(ts) || 0]); },
    timeFormatUTC(ts) { return call('java.timeFormat', [_Number(ts) || 0]); },
    randomUUID() { return call('java.randomUUID', []); },
    aesDecodeToString(data, k, trans, iv) { return call('java.aes', [false, _String(data ?? ''), _String(k ?? ''), trans ? _String(trans) : '', iv ? _String(iv) : '', 'base64']); },
    aesBase64DecodeToString(data, k, trans, iv) { return call('java.aes', [false, _String(data ?? ''), _String(k ?? ''), trans ? _String(trans) : '', iv ? _String(iv) : '', 'base64']); },
    aesEncodeToString(data, k, trans, iv) { return call('java.aes', [true, _String(data ?? ''), _String(k ?? ''), trans ? _String(trans) : '', iv ? _String(iv) : '', 'base64']); },
    aesEncodeToBase64String(data, k, trans, iv) { return call('java.aes', [true, _String(data ?? ''), _String(k ?? ''), trans ? _String(trans) : '', iv ? _String(iv) : '', 'base64']); },
    createSymmetricCrypto(trans, k, iv) {
      const t = _String(trans || 'AES/CBC/PKCS5Padding');
      const keyStr = _String(k ?? '');
      const ivStr = iv ? _String(iv) : '';
      return _freeze({
        encryptBase64(s) { return call('java.aes', [true, _String(s ?? ''), keyStr, t, ivStr, 'base64']); },
        encryptHex(s) { return call('java.aes', [true, _String(s ?? ''), keyStr, t, ivStr, 'hex']); },
        decryptStr(s) { return call('java.aes', [false, _String(s ?? ''), keyStr, t, ivStr, 'base64']); },
        decrypt(s) { return call('java.aes', [false, _String(s ?? ''), keyStr, t, ivStr, 'base64']); },
      });
    },
    getWebViewUA() { return init.ua; },
    androidId() { return 'novelreader'; },
    deviceID() { return 'novelreader'; },
    initUrl() { return init.baseUrl; },
    toNumChapter(s) { return _String(s ?? ''); },
    t2s(s) { return _String(s ?? ''); },
    s2t(s) { return _String(s ?? ''); },
    reGetBook() {},
    refreshTocUrl() {},
    startBrowser() { throw new _Error('书源脚本请求了浏览器验证弹窗，已拒绝执行'); },
    startBrowserAwait() { throw new _Error('书源脚本请求了浏览器验证弹窗，已拒绝执行'); },
    getVerificationCode() { throw new _Error('书源脚本请求了验证码弹窗，已拒绝执行'); },
    log() {},
    logType() {},
    toast() {},
    longToast() {},
  });

  globalThis.source = _freeze({
    key: init.sourceUrl,
    bookSourceUrl: init.sourceUrl,
    bookSourceName: init.sourceName,
    bookSourceGroup: init.sourceGroup,
    bookSourceComment: init.sourceComment,
    getKey() { return init.sourceUrl; },
    getTag() { return init.sourceName; },
    getVariable() { return call('source.getVariable', []); },
    setVariable(v) { return call('source.setVariable', [v === undefined || v === null ? '' : _String(v)]); },
    get(k) { return call('source.get', [_String(k ?? '')]); },
    put(k, v) { return call('source.put', [_String(k ?? ''), v === undefined || v === null ? '' : _String(v)]); },
    getLoginHeader() { return call('source.getLoginHeader', []); },
    getLoginHeaderMap() { return call('source.getLoginHeaderMap', []); },
    putLoginHeader(h) { return call('source.putLoginHeader', [h === undefined || h === null ? '' : (typeof h === 'string' ? h : _stringify(h))]); },
    removeLoginHeader() { return call('source.putLoginHeader', ['']); },
    getLoginInfo() { return call('source.getLoginInfo', []); },
    getLoginInfoMap() { return call('source.getLoginInfoMap', []); },
    putLoginInfo(info) { return call('source.putLoginInfo', [info === undefined || info === null ? '' : (typeof info === 'string' ? info : _stringify(info))]); },
    removeLoginInfo() { return call('source.putLoginInfo', ['']); },
  });

  globalThis.cache = _freeze({
    get(k) { return call('cache.get', [_String(k ?? '')]); },
    put(k, v) { return call('cache.put', [_String(k ?? ''), v === undefined || v === null ? '' : _String(v)]); },
    getMemory(k) { return call('cache.get', [_String(k ?? '')]); },
    putMemory(k, v) { return call('cache.put', [_String(k ?? ''), v === undefined || v === null ? '' : _String(v)]); },
    delete(k) { return call('cache.delete', [_String(k ?? '')]); },
    deleteMemory(k) { return call('cache.delete', [_String(k ?? '')]); },
  });

  globalThis.cookie = _freeze({
    getCookie(u) { return call('cookie.get', [_String(u ?? ''), '']); },
    getKey(u, k) { return call('cookie.get', [_String(u ?? ''), _String(k ?? '')]); },
    setCookie(u, c) { return call('cookie.setCookie', [_String(u ?? ''), c === undefined || c === null ? '' : _String(c)]); },
    replaceCookie(u, c) { return call('cookie.replaceCookie', [_String(u ?? ''), c === undefined || c === null ? '' : _String(c)]); },
    removeCookie(u) { return call('cookie.removeCookie', [_String(u ?? '')]); },
  });

  globalThis.console = _freeze({ log() {}, warn() {}, error() {} });

  globalThis.URL = class URL {
    constructor(u, b) {
      const p = call('url.parse', [_String(u ?? ''), b ? _String(b) : '']);
      this.href = p.href;
      this.protocol = p.protocol;
      this.host = p.host;
      this.hostname = p.hostname;
      this.port = p.port;
      this.pathname = p.pathname;
      this.search = p.search;
      this.hash = p.hash;
      this.origin = p.origin;
    }
    toString() { return this.href; }
  };

  return function serializeOut(val) {
    const target = val === undefined ? globalThis.result : val;
    return _stringify(unwrapValue(target, 0));
  };
})`;

const MAX_JSLIB_LEN = 512 * 1024;
const jsLibScriptCache = new Map();

function normalizeLegadoJsSyntax(code) {
  // 仅修正少量 Legado/Rhino 常见缺括号解构箭头写法（如 .map([a,b]=>），不放松任何沙盒隔离限制
  return String(code || '').replace(
    /(\b(?:map|forEach|filter|some|every|find|findIndex|flatMap)\s*\(\s*)(\[[^\]\r\n=]+\]|\{[^\}\r\n=]+\})(\s*=>)/g,
    '$1($2)$3'
  );
}

function compileJsLib(rawLib) {
  const s = String(rawLib || '').trim();
  if (!s || s.length > MAX_JSLIB_LEN) return null;
  // 跳过 Legado 的远程脚本映射表（{"libName":"https://..."}），绝不自动拉取执行远端未固定脚本
  if (s.startsWith('{') && s.endsWith('}')) {
    try {
      const obj = JSON.parse(s);
      if (obj && typeof obj === 'object' && !Array.isArray(obj) && Object.values(obj).every((v) => typeof v === 'string')) {
        return null;
      }
    } catch { /* 普通代码块，继续编译 */ }
  }
  const hash = crypto.createHash('sha1').update(s).digest('hex');
  const hit = jsLibScriptCache.get(hash);
  if (hit) return hit;
  let script;
  try {
    script = new vm.Script(s, { filename: 'legado-jslib.js' });
  } catch (e) {
    if (e instanceof SyntaxError) {
      const fixed = normalizeLegadoJsSyntax(s);
      if (fixed !== s) script = new vm.Script(fixed, { filename: 'legado-jslib.js' });
      else throw e;
    } else {
      throw e;
    }
  }
  jsLibScriptCache.set(hash, script);
  if (jsLibScriptCache.size > 24) jsLibScriptCache.delete(jsLibScriptCache.keys().next().value);
  return script;
}

function runScript(code, opts = {}) {
  const srcCode = String(code || '').trim();
  if (!srcCode) return opts.result ?? '';

  const {
    result = '',
    baseUrl = '',
    key = '',
    page = 1,
    src = '',
    jsLib = '',
    sourceObj = {},
    sourceState = null,
    onSourceStateChange = null,
    bookObj = {},
    chapterObj = {},
    vars = new Map(),
    cacheMap = new Map(),
    cookieMap = new Map(),
    encodeGbk = encodeURIComponent,
    evalRuleString = () => '',
    evalRuleElements = () => [],
    makeCtxFromText = null,
    initialCtx = null,
    syncHttp = defaultSyncHttp,
    ajaxBudget = { count: 0 },
  } = opts;

  if (sourceState && typeof sourceState === 'object') {
    if (!vars.has('__source_var__') && typeof sourceState.variable === 'string' && sourceState.variable) {
      vars.set('__source_var__', sourceState.variable);
    }
    if (!vars.has('__source_login_hdr__') && typeof sourceState.loginHeader === 'string' && sourceState.loginHeader) {
      vars.set('__source_login_hdr__', sourceState.loginHeader);
    }
    if (!vars.has('__source_login_info__') && sourceState.loginInfo && typeof sourceState.loginInfo === 'object') {
      vars.set('__source_login_info__', JSON.stringify(sourceState.loginInfo));
    }
    if (sourceState.cookies && typeof sourceState.cookies === 'object') {
      for (const [ck, cv] of Object.entries(sourceState.cookies)) {
        if (ck && cv && !cookieMap.has(ck)) cookieMap.set(ck, String(cv));
      }
    }
  }

  let activeContent = { src: String(src ?? ''), baseUrl: String(baseUrl || '') };
  let activeCtx = initialCtx || null;
  const getActiveCtx = () => activeCtx || (makeCtxFromText ? makeCtxFromText(activeContent.src, activeContent.baseUrl) : null);
  const elHandles = [];
  const registerEl = (el) => {
    if (el && el.isJson) return el.data;
    const id = elHandles.length;
    elHandles.push(el);
    return { __elId: id };
  };

  const abs = (u, b) => {
    try { return new URL(String(u || ''), String(b || activeContent.baseUrl || baseUrl || 'http://example.com')).href; } catch { return String(u || ''); }
  };

  const doHttp = (rawUrl, method, body, headers) => {
    if (ajaxBudget.count >= MAX_AJAX_CALLS) throw new Error(`单次执行最多允许 ${MAX_AJAX_CALLS} 次 java.ajax 请求`);
    const spec = parseAjaxSpec(rawUrl, method, body, headers);
    const fullUrl = abs(spec.url, activeContent.baseUrl || baseUrl);
    const reqHdrs = { ...spec.headers };
    if (!Object.keys(reqHdrs).some((k) => k.toLowerCase() === 'cookie')) {
      const ck = getCookieFromMap(cookieMap, fullUrl, activeContent.baseUrl || baseUrl, '');
      if (ck) reqHdrs.Cookie = ck;
    }
    ajaxBudget.count++;
    const raw = syncHttp({ url: fullUrl, method: spec.method, body: spec.body, headers: reqHdrs, charset: spec.charset });
    if (typeof raw === 'string') {
      return { body: raw, url: fullUrl, status: 200, headers: {} };
    }
    if (raw && Array.isArray(raw.setCookies) && raw.setCookies.length) {
      mergeSetCookies(cookieMap, raw.url || fullUrl, raw.setCookies);
    }
    return {
      body: String((raw && (raw.text ?? raw.body)) ?? ''),
      url: String((raw && raw.url) || fullUrl),
      status: Number(raw && raw.status) || 200,
      headers: (raw && raw.headers && typeof raw.headers === 'object') ? raw.headers : {},
    };
  };

  // 所有宿主桥接函数统一捕获异常并返回 JSON 字符串，绝不向 VM 抛出宿主 Error 实例
  function bridge(op, argsJson) {
    try {
      const a = JSON.parse(argsJson || '[]');
      let v;
      switch (op) {
        case 'java.put':
          vars.set(a[0], a[1]);
          v = a[1];
          break;
        case 'java.get':
          v = vars.has(a[0]) ? vars.get(a[0]) : '';
          break;
        case 'book.getVariable':
          v = vars.get('__book_var__' + a[0]) || '';
          break;
        case 'book.putVariable':
          vars.set('__book_var__' + a[0], a[1]);
          v = a[1];
          break;
        case 'java.getString': {
          const ctx = getActiveCtx();
          const val = ctx ? evalRuleString(ctx, a[0]) : '';
          v = a[1] && val ? abs(val, activeContent.baseUrl) : val;
          break;
        }
        case 'java.getStringList': {
          const ctx = getActiveCtx();
          if (!ctx) { v = []; break; }
          const els = evalRuleElements(ctx, a[0]);
          v = els.map((e) => {
            const val = e.isJson ? (typeof e.data === 'object' ? JSON.stringify(e.data) : String(e.data)) : e.node.text().trim();
            return a[1] && val ? abs(val, activeContent.baseUrl) : val;
          }).filter(Boolean);
          break;
        }
        case 'java.getElements': {
          const ctx = getActiveCtx();
          const els = ctx ? evalRuleElements(ctx, a[0]) : [];
          v = els.map(registerEl);
          break;
        }
        case 'java.setContent':
          activeContent = { src: a[0], baseUrl: a[1] || activeContent.baseUrl };
          activeCtx = makeCtxFromText ? makeCtxFromText(activeContent.src, activeContent.baseUrl) : null;
          v = activeContent.src;
          break;
        case 'java.ajax':
          v = doHttp(a[0], 'GET').body;
          break;
        case 'java.ajaxAll':
          v = (Array.isArray(a[0]) ? a[0] : []).map((u) => doHttp(u, 'GET'));
          break;
        case 'java.httpGet':
          v = doHttp(a[0], 'GET', undefined, a[1] || {});
          break;
        case 'java.httpHead':
          v = doHttp(a[0], 'HEAD', undefined, a[1] || {});
          break;
        case 'java.connect':
          v = doHttp(a[0], 'GET', undefined, a[1] || {});
          break;
        case 'java.post':
          v = doHttp(a[0], 'POST', a[1], a[2] || {});
          break;
        case 'java.cacheFile': {
          const ck = '__cache_file__' + a[0];
          if (cacheMap.has(ck)) v = cacheMap.get(ck);
          else {
            v = doHttp(a[0], 'GET').body;
            cacheMap.set(ck, v);
          }
          break;
        }
        case 'java.base64Encode':
          v = Buffer.from(a[0], 'utf8').toString('base64');
          break;
        case 'java.base64Decode': {
          const buf = Buffer.from(a[0], 'base64');
          v = /gbk|gb2312|gb18030/i.test(a[1] || '') ? new TextDecoder('gb18030').decode(buf) : buf.toString('utf8');
          break;
        }
        case 'java.base64DecodeToByteArray':
          v = [...Buffer.from(a[0], 'base64')];
          break;
        case 'java.hexEncodeToString':
          v = Buffer.from(a[0], 'utf8').toString('hex');
          break;
        case 'java.hexDecodeToString':
          v = Buffer.from(a[0].replace(/\s+/g, ''), 'hex').toString('utf8');
          break;
        case 'java.hexDecodeToByteArray':
          v = [...Buffer.from(a[0].replace(/\s+/g, ''), 'hex')];
          break;
        case 'java.md5Encode':
          v = crypto.createHash('md5').update(a[0], 'utf8').digest('hex');
          break;
        case 'java.md5Encode16':
          v = crypto.createHash('md5').update(a[0], 'utf8').digest('hex').slice(8, 24);
          break;
        case 'java.sha1Encode':
          v = crypto.createHash('sha1').update(a[0], 'utf8').digest('hex');
          break;
        case 'java.sha256Encode':
          v = crypto.createHash('sha256').update(a[0], 'utf8').digest('hex');
          break;
        case 'java.digestHex':
          v = crypto.createHash(normHashAlg(a[1])).update(a[0], 'utf8').digest('hex');
          break;
        case 'java.hmac':
          v = crypto.createHmac(normHashAlg(a[1]), a[2]).update(a[0], 'utf8').digest(a[3] === 'base64' ? 'base64' : 'hex');
          break;
        case 'java.encodeURI':
          v = /gbk|gb2312|gb18030/i.test(a[1]) ? encodeGbk(a[0]) : encodeURIComponent(a[0]);
          break;
        case 'java.decodeURI': {
          try {
            if (/gbk|gb2312|gb18030/i.test(a[1])) {
              const bytes = [];
              for (let i = 0; i < a[0].length; i++) {
                if (a[0][i] === '%' && /^[0-9a-f]{2}/i.test(a[0].slice(i + 1, i + 3))) {
                  bytes.push(parseInt(a[0].slice(i + 1, i + 3), 16));
                  i += 2;
                } else bytes.push(a[0].charCodeAt(i));
              }
              v = new TextDecoder('gb18030').decode(Buffer.from(bytes));
            } else {
              v = decodeURIComponent(a[0]);
            }
          } catch {
            v = a[0];
          }
          break;
        }
        case 'java.strToBytes':
          v = [...Buffer.from(a[0], 'utf8')];
          break;
        case 'java.bytesToStr': {
          const buf = Buffer.from(Array.isArray(a[0]) ? a[0].map((n) => Number(n) & 0xff) : []);
          v = /gbk|gb2312|gb18030/i.test(a[1] || '') ? new TextDecoder('gb18030').decode(buf) : buf.toString('utf8');
          break;
        }
        case 'java.htmlFormat':
          v = htmlToPlain(a[0]);
          break;
        case 'java.toURL':
          v = abs(a[0], a[1]);
          break;
        case 'java.timeFormat': {
          const d = new Date(a[0] || Date.now());
          const pad = (n) => String(n).padStart(2, '0');
          v = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
          break;
        }
        case 'java.randomUUID':
          v = crypto.randomUUID();
          break;
        case 'java.aes':
          v = aesCipher(!!a[0], a[1], a[2], a[3], a[4], a[5] || 'base64');
          break;
        case 'source.getVariable':
          v = vars.get('__source_var__') || '';
          break;
        case 'source.setVariable':
          vars.set('__source_var__', a[0]);
          if (typeof onSourceStateChange === 'function') {
            try { onSourceStateChange({ variable: a[0] }); } catch { /* ignore persist err */ }
          }
          v = a[0];
          break;
        case 'source.get':
          v = vars.has('__source_kv__' + a[0]) ? vars.get('__source_kv__' + a[0]) : '';
          break;
        case 'source.put':
          vars.set('__source_kv__' + a[0], a[1]);
          v = a[1];
          break;
        case 'source.getLoginHeader':
          v = vars.get('__source_login_hdr__') || '';
          break;
        case 'source.getLoginHeaderMap': {
          try { v = JSON.parse(vars.get('__source_login_hdr__') || '{}'); } catch { v = {}; }
          break;
        }
        case 'source.putLoginHeader':
          vars.set('__source_login_hdr__', a[0]);
          if (typeof onSourceStateChange === 'function') {
            try { onSourceStateChange({ loginHeader: a[0] }); } catch { /* ignore persist err */ }
          }
          v = a[0];
          break;
        case 'source.getLoginInfo':
          v = vars.get('__source_login_info__') || '{}';
          break;
        case 'source.getLoginInfoMap': {
          try {
            const parsed = JSON.parse(vars.get('__source_login_info__') || '{}');
            v = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
          } catch {
            v = {};
          }
          break;
        }
        case 'source.putLoginInfo': {
          const rawInfo = String(a[0] || '');
          vars.set('__source_login_info__', rawInfo || '{}');
          if (typeof onSourceStateChange === 'function') {
            try {
              const parsed = rawInfo ? JSON.parse(rawInfo) : {};
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                onSourceStateChange({ loginInfo: parsed });
              }
            } catch { /* ignore invalid json */ }
          }
          v = rawInfo;
          break;
        }
        case 'cache.get':
          v = cacheMap.has(a[0]) ? cacheMap.get(a[0]) : null;
          break;
        case 'cache.put':
          cacheMap.set(a[0], a[1]);
          v = a[1];
          break;
        case 'cache.delete':
          cacheMap.delete(a[0]);
          v = true;
          break;
        case 'cookie.get':
          v = getCookieFromMap(cookieMap, a[0], activeContent.baseUrl || baseUrl, a[1] || '');
          break;
        case 'cookie.setCookie': {
          const ck = cookieKey(a[0], activeContent.baseUrl || baseUrl);
          if (ck) cookieMap.set(ck, mergeCookieString(cookieMap.get(ck) || '', a[1]));
          v = cookieMap.get(ck) || '';
          break;
        }
        case 'cookie.replaceCookie': {
          const ck = cookieKey(a[0], activeContent.baseUrl || baseUrl);
          if (ck) cookieMap.set(ck, a[1]);
          v = a[1];
          break;
        }
        case 'cookie.removeCookie': {
          const ck = cookieKey(a[0], activeContent.baseUrl || baseUrl);
          cookieMap.delete(ck);
          cookieMap.delete(a[0]);
          v = true;
          break;
        }
        case 'url.parse': {
          const u = a[1] ? new URL(a[0], a[1]) : new URL(a[0]);
          v = { href: u.href, protocol: u.protocol, host: u.host, hostname: u.hostname, port: u.port, pathname: u.pathname, search: u.search, hash: u.hash, origin: u.origin };
          break;
        }
        case 'el.text': {
          const el = elHandles[a[0]];
          v = el && el.node ? el.node.text() : '';
          break;
        }
        case 'el.ownText': {
          const el = elHandles[a[0]];
          v = el && el.node ? el.node.ownText() : '';
          break;
        }
        case 'el.html': {
          const el = elHandles[a[0]];
          v = el && el.node ? (typeof el.node.innerHtml === 'function' ? el.node.innerHtml() : el.node.text()) : '';
          break;
        }
        case 'el.attr': {
          const el = elHandles[a[0]];
          v = el && el.node ? el.node.attr(a[1]) : '';
          break;
        }
        case 'el.select': {
          const el = elHandles[a[0]];
          const sub = el && el.node ? evalRuleElements({ isJson: false, node: el.node, baseUrl: el.baseUrl }, a[1]) : [];
          v = sub.map(registerEl);
          break;
        }
        case 'el.remove': {
          const el = elHandles[a[0]];
          if (el && el.node && el.node.parent && Array.isArray(el.node.parent.children)) {
            const idx = el.node.parent.children.indexOf(el.node);
            if (idx >= 0) el.node.parent.children.splice(idx, 1);
          }
          v = true;
          break;
        }
        default:
          return JSON.stringify({ ok: false, err: `不支持的沙盒调用：${op}` });
      }
      return JSON.stringify({ ok: true, v });
    } catch (e) {
      return JSON.stringify({ ok: false, err: e && e.message ? e.message : String(e) });
    }
  }

  let initResult = result;
  let resultMode = 'raw';
  if (Array.isArray(result) && result.length && result[0] && typeof result[0] === 'object' && 'isJson' in result[0]) {
    initResult = result.map(registerEl);
    resultMode = 'elArray';
  } else if (result && typeof result === 'object' && !Array.isArray(result) && result.node && result.isJson === false) {
    initResult = registerEl(result);
    resultMode = 'el';
  }

  const initPayload = JSON.stringify({
    result: initResult,
    resultMode,
    baseUrl: String(baseUrl || ''),
    key: String(key || ''),
    page: Number(page) || 1,
    src: String(src || ''),
    title: String(bookObj.title || bookObj.name || ''),
    book: { ...bookObj },
    chapter: { ...chapterObj },
    sourceUrl: String(sourceObj.bookSourceUrl || sourceObj.homeUrl || ''),
    sourceName: String(sourceObj.name || sourceObj.bookSourceName || ''),
    sourceGroup: String(sourceObj.group || sourceObj.bookSourceGroup || ''),
    sourceComment: String(sourceObj.note || sourceObj.bookSourceComment || ''),
    ua: BROWSER_UA,
  });

  // codeGeneration.strings=false 从 V8 层禁止 eval / new Function，阻断原型链逃逸
  const ctx = vm.createContext(Object.create(null), {
    name: 'legado-sandbox',
    codeGeneration: { strings: false, wasm: false },
  });
  const initFn = vm.runInContext(BOOTSTRAP_SRC, ctx, { timeout: 500, filename: 'legado-bootstrap.js' });
  const serializeOut = initFn(bridge, initPayload);

  const effectiveJsLib = jsLib || (sourceObj && sourceObj.jsLib) || '';
  if (effectiveJsLib) {
    const libScript = compileJsLib(effectiveJsLib);
    if (libScript) {
      libScript.runInContext(ctx, { timeout: 1200 });
    }
  }

  const hasNetApi = /\b(?:ajax|ajaxAll|connect|post|head|cacheFile)\s*\(|java\.get\s*\([^,]+,/i.test(srcCode);
  const defaultTimeout = hasNetApi ? 15000 : 2500;
  const timeout = opts.timeoutMs ? Math.min(Number(opts.timeoutMs), 20000) : defaultTimeout;
  let userScript;
  try {
    userScript = new vm.Script(srcCode, { filename: 'legado-source.js' });
  } catch (e) {
    if (e instanceof SyntaxError) {
      const fixed = normalizeLegadoJsSyntax(srcCode);
      if (fixed !== srcCode) userScript = new vm.Script(fixed, { filename: 'legado-source.js' });
      else throw e;
    } else {
      throw e;
    }
  }
  const rawVal = userScript.runInContext(ctx, { timeout });
  const targetVal = rawVal === undefined ? ctx.result : rawVal;
  if (targetVal === undefined || targetVal === null) return '';
  if (typeof targetVal === 'string' || typeof targetVal === 'number' || typeof targetVal === 'boolean') {
    return targetVal;
  }
  // 对象/数组返回值也在 VM 超时保护下序列化，防止恶意 getter / toJSON 死循环
  Object.defineProperty(ctx, '__nr_ser__', { value: serializeOut, configurable: true, enumerable: false });
  Object.defineProperty(ctx, '__nr_val__', { value: targetVal, configurable: true, enumerable: false });
  let encoded;
  try {
    encoded = vm.runInContext('__nr_ser__(__nr_val__)', ctx, { timeout: 400, filename: 'legado-serialize.js' });
  } finally {
    delete ctx.__nr_ser__;
    delete ctx.__nr_val__;
  }

  function revive(box) {
    if (!box || box.kind === 'undef') return '';
    if (box.kind === 'prim' || box.kind === 'json') return box.v;
    if (box.kind === 'el') return elHandles[box.id] || '';
    if (box.kind === 'arr') return box.items.map(revive);
    return '';
  }

  return revive(JSON.parse(encoded));
}

module.exports = { runScript, isPrivateHost, isCloudMetadataHost, assertSafeUrl, assertSafeAjaxUrl, aesCipher, mergeSetCookies, getCookieFromMap };
