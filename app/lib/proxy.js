'use strict';
// 自动检测本机代理（环境变量 + Windows 系统代理），提供零依赖 HTTP/HTTPS 代理请求与 Git 代理环境。
const http = require('http');
const https = require('https');
const path = require('path');
const tls = require('tls');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

let cachedWinProxy = { at: 0, value: '' };

function normalizeProxy(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  // Windows ProxyServer 可能是 "http=127.0.0.1:7897;https=127.0.0.1:7897"
  if (s.includes('=')) {
    const map = {};
    for (const part of s.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) map[part.slice(0, idx).trim().toLowerCase()] = part.slice(idx + 1).trim();
    }
    s = map.https || map.http || map.socks || '';
  }
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'http://' + s;
  try {
    const u = new URL(s);
    return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href.replace(/\/$/, '') : '';
  } catch {
    return '';
  }
}

function readWindowsProxy(force = false) {
  if (process.platform !== 'win32') return '';
  const now = Date.now();
  if (!force && now - cachedWinProxy.at < 5000) return cachedWinProxy.value;
  let val = '';
  try {
    const regExe = process.env.WINDIR ? path.join(process.env.WINDIR, 'System32', 'reg.exe') : 'reg.exe';
    const out = execFileSync(
      regExe,
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { encoding: 'utf8', timeout: 2000, windowsHide: true }
    );
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(out);
    if (enabled) {
      const m = /ProxyServer\s+REG_SZ\s+(.+)/i.exec(out);
      if (m) val = normalizeProxy(m[1]);
    }
  } catch { /* ignore */ }
  cachedWinProxy = { at: now, value: val };
  return val;
}

function maskProxyUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.username || u.password) {
      u.username = '';
      u.password = '';
    }
    return u.href.replace(/\/$/, '');
  } catch {
    return '';
  }
}

function stripCrossOriginHeaders(headers) {
  if (!headers || typeof headers !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    const low = k.toLowerCase();
    if (low === 'authorization' || low === 'cookie' || low === 'referer' || low === 'proxy-authorization') continue;
    out[k] = v;
  }
  return out;
}

function getProxyUrl(opts = {}) {
  const fromEnv = normalizeProxy(
    process.env.HTTPS_PROXY || process.env.https_proxy ||
    process.env.HTTP_PROXY || process.env.http_proxy ||
    process.env.ALL_PROXY || process.env.all_proxy
  );
  return fromEnv || readWindowsProxy(!!(opts && opts.fresh));
}

function gitEnv() {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
  const proxy = getProxyUrl();
  if (proxy) {
    if (!env.HTTP_PROXY && !env.http_proxy) env.HTTP_PROXY = proxy;
    if (!env.HTTPS_PROXY && !env.https_proxy) env.HTTPS_PROXY = proxy;
  }
  return env;
}

function decodeBody(buf, encoding) {
  const enc = String(encoding || '').toLowerCase().trim();
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buf);
    if (enc === 'deflate') return zlib.inflateSync(buf);
    if (enc === 'br') return zlib.brotliDecompressSync(buf);
  } catch { /* return raw if invalid */ }
  return buf;
}

function requestViaHttpProxy(targetUrl, proxyUrl, { method = 'GET', body, headers = {}, timeoutMs = 15000, idleTimeoutMs = 0, maxBytes = 8 * 1024 * 1024 } = {}) {
  const target = new URL(targetUrl);
  const proxy = new URL(proxyUrl);
  const proxyPort = Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80);
  const targetPort = Number(target.port) || (target.protocol === 'https:' ? 443 : 80);
  const proxyAuth = proxy.username
    ? 'Basic ' + Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password || '')}`).toString('base64')
    : '';
  const verb = String(method || 'GET').toUpperCase();
  const bodyBuf = (verb !== 'GET' && verb !== 'HEAD' && body !== undefined)
    ? (Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'))
    : null;

  return new Promise((resolve, reject) => {
    let settled = false;
    let activeReq = null;
    let tunnelSock = null;
    let idleTimer = null;
    const effectiveIdle = idleTimeoutMs > 0 ? Math.min(timeoutMs, idleTimeoutMs) : Math.min(timeoutMs, 35000);
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (idleTimer) clearTimeout(idleTimer);
      if (err) {
        try { if (activeReq) activeReq.destroy(); } catch { /* ignore */ }
        try { if (tunnelSock) tunnelSock.destroy(); } catch { /* ignore */ }
        reject(err);
      } else {
        resolve(val);
      }
    };
    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => done(Object.assign(new Error('连接或下载长时间无响应'), { code: 'ETIMEDOUT' })), effectiveIdle);
    };
    const timer = setTimeout(() => done(Object.assign(new Error('请求超时'), { code: 'ETIMEDOUT' })), timeoutMs);
    resetIdle();

    const handleRes = (res) => {
      resetIdle();
      const len = Number(res.headers['content-length'] || 0);
      if (len > maxBytes) return done(new Error(`响应体积过大（超过 ${Math.round(maxBytes / 1024 / 1024)} MB）`));
      const chunks = [];
      let total = 0;
      res.on('data', (c) => {
        resetIdle();
        total += c.length;
        if (total > maxBytes) { res.destroy(); done(new Error('响应体积超过上限')); return; }
        chunks.push(c);
      });
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const buf = decodeBody(raw, res.headers['content-encoding']);
        done(null, {
          status: res.statusCode || 0,
          headers: res.headers,
          setCookies: Array.isArray(res.headers['set-cookie']) ? res.headers['set-cookie'] : (res.headers['set-cookie'] ? [res.headers['set-cookie']] : []),
          contentType: String(res.headers['content-type'] || ''),
          location: res.headers.location ? String(res.headers.location) : '',
          buf,
        });
      });
      res.on('error', (e) => done(e));
    };

    const reqHeaders = { 'Accept-Encoding': 'gzip, deflate, br', ...headers };
    if (bodyBuf && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-length')) {
      reqHeaders['Content-Length'] = bodyBuf.length;
    }

    const markProxyErr = (e) => {
      if (e && (e.code === 'ECONNREFUSED' || e.code === 'EHOSTUNREACH')) e.isProxyConnectError = true;
      return e;
    };

    if (target.protocol === 'http:') {
      if (proxyAuth) reqHeaders['Proxy-Authorization'] = proxyAuth;
      reqHeaders.Host = target.host;
      activeReq = http.request({
        host: proxy.hostname,
        port: proxyPort,
        method: verb,
        path: target.href,
        headers: reqHeaders,
      }, handleRes);
      activeReq.on('error', (e) => done(markProxyErr(e)));
      if (bodyBuf) activeReq.write(bodyBuf);
      activeReq.end();
      return;
    }

    // HTTPS：先通过代理建立 CONNECT 隧道，再在隧道上做 TLS 请求
    const connectHeaders = { Host: `${target.hostname}:${targetPort}` };
    if (proxyAuth) connectHeaders['Proxy-Authorization'] = proxyAuth;
    const conn = http.request({
      host: proxy.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      headers: connectHeaders,
    });
    activeReq = conn;
    conn.on('connect', (res, socket) => {
      resetIdle();
      tunnelSock = socket;
      if (res.statusCode !== 200) {
        return done(new Error(`代理 CONNECT 失败（HTTP ${res.statusCode}）`));
      }
      const tlsSock = tls.connect({ socket, servername: target.hostname });
      tunnelSock = tlsSock;
      tlsSock.on('error', (e) => done(e));
      const agent = new https.Agent();
      agent.createConnection = () => tlsSock;
      const inner = https.request({
        host: target.hostname,
        port: targetPort,
        path: target.pathname + target.search,
        method: verb,
        headers: { Host: target.host, ...reqHeaders },
        agent,
      }, handleRes);
      activeReq = inner;
      inner.on('error', (e) => done(e));
      if (bodyBuf) inner.write(bodyBuf);
      inner.end();
    });
    conn.on('error', (e) => done(markProxyErr(e)));
    conn.end();
  });
}

async function fetchWithProxy(url, opts = {}) {
  const proxy = getProxyUrl({ fresh: !!(opts && opts.freshProxy) });
  if (!proxy) return null;
  let cur = url;
  let curOpts = { ...opts };
  const allCookies = [];
  for (let hop = 0; hop < 6; hop++) {
    const r = await requestViaHttpProxy(cur, proxy, curOpts);
    if (r.setCookies && r.setCookies.length) allCookies.push(...r.setCookies);
    if (r.status >= 300 && r.status < 400 && r.location) {
      const prevOrigin = new URL(cur).origin;
      cur = new URL(r.location, cur).href;
      if (typeof opts.onRedirect === 'function') opts.onRedirect(cur);
      const crossOrigin = new URL(cur).origin !== prevOrigin;
      const nextHeaders = crossOrigin ? stripCrossOriginHeaders(curOpts.headers) : curOpts.headers;
      if (r.status === 301 || r.status === 302 || r.status === 303) {
        curOpts = { ...curOpts, headers: nextHeaders, method: 'GET', body: undefined };
      } else if (crossOrigin) {
        curOpts = { ...curOpts, headers: nextHeaders };
      }
      continue;
    }
    return { status: r.status, url: cur, headers: r.headers, setCookies: allCookies, contentType: r.contentType, buf: r.buf };
  }
  throw new Error('重定向次数过多');
}

module.exports = { getProxyUrl, maskProxyUrl, stripCrossOriginHeaders, gitEnv, fetchWithProxy, normalizeProxy };
