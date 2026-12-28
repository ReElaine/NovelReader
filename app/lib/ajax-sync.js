'use strict';
// 供 script-sandbox 的 java.ajax / java.post / java.connect / java.get 使用的独立短生命周期同步 HTTP 请求助手。
// 初始地址与每次重定向跳转均校验 isPrivateHost，防止通过 302 绕过 SSRF 防护。
const fs = require('fs');
const { getProxyUrl, fetchWithProxy, stripCrossOriginHeaders } = require('./proxy');
const { assertSafeAjaxUrl } = require('./script-sandbox');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function decodeBody(buf, contentType, hintCharset) {
  const isGbk = /gbk|gb2312|gb18030/i.test(`${contentType || ''} ${hintCharset || ''}`);
  return new TextDecoder(isGbk ? 'gb18030' : 'utf-8').decode(buf);
}

function formatErr(e) {
  const cause = e && e.cause;
  const code = cause && (cause.code || cause.message);
  return code ? `${e.message || '请求失败'} (${code})` : (e && e.message) || String(e);
}

(async () => {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    const req = JSON.parse(raw || '{}');
    let url = assertSafeAjaxUrl(req.url);
    const rawMethod = String(req.method || 'GET').toUpperCase();
    let method = ['GET', 'POST', 'HEAD'].includes(rawMethod) ? rawMethod : 'GET';
    let body = method === 'POST' && req.body !== undefined ? String(req.body) : undefined;
    const origin = new URL(url).origin + '/';
    const userHeaders = req.headers || {};
    const hasKey = (name) => Object.keys(userHeaders).some((k) => k.toLowerCase() === name);
    const headers = {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      ...(!hasKey('referer') ? { Referer: origin } : {}),
      ...userHeaders,
    };
    const hintCharset = String(req.charset || '');

    if (getProxyUrl()) {
      try {
        const pr = await fetchWithProxy(url, {
          method,
          body,
          headers,
          timeoutMs: 10000,
          maxBytes: 6 * 1024 * 1024,
          onRedirect: (nextUrl) => assertSafeAjaxUrl(nextUrl),
        });
        if (pr) {
          const text = method === 'HEAD' ? '' : decodeBody(pr.buf, pr.contentType, hintCharset);
          const hdrObj = {};
          for (const [k, v] of Object.entries(pr.headers || {})) hdrObj[k.toLowerCase()] = Array.isArray(v) ? v.join('; ') : String(v);
          process.stdout.write(JSON.stringify({ ok: true, status: pr.status, url: pr.url, headers: hdrObj, setCookies: pr.setCookies || [], text }));
          return;
        }
      } catch (e) {
        if (/安全限制|只允许/.test(e.message || '')) throw e;
        /* fallback direct */
      }
    }

    let curHeaders = headers;
    const allCookies = [];
    for (let hop = 0; hop < 6; hop++) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10000);
      let res;
      try {
        res = await fetch(url, {
          method,
          body,
          headers: curHeaders,
          redirect: 'manual',
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(t);
      }
      const sc = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      if (sc.length) allCookies.push(...sc);
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (loc) {
          const prevOrigin = new URL(url).origin;
          url = assertSafeAjaxUrl(new URL(loc, url).href);
          if (new URL(url).origin !== prevOrigin) curHeaders = stripCrossOriginHeaders(curHeaders);
          if (res.status === 301 || res.status === 302 || res.status === 303) {
            method = 'GET';
            body = undefined;
          }
          continue;
        }
      }
      const buf = method === 'HEAD' ? Buffer.alloc(0) : Buffer.from(await res.arrayBuffer());
      if (buf.length > 6 * 1024 * 1024) throw new Error('java.ajax 响应体积超过 6 MB 上限');
      const ct = res.headers.get('content-type') || '';
      const text = method === 'HEAD' ? '' : decodeBody(buf, ct, hintCharset);
      const hdrObj = {};
      res.headers.forEach((v, k) => { hdrObj[k.toLowerCase()] = v; });
      process.stdout.write(JSON.stringify({ ok: true, status: res.status, url, headers: hdrObj, setCookies: allCookies, text }));
      return;
    }
    throw new Error('java.ajax 重定向次数过多');
  } catch (e) {
    process.stdout.write(JSON.stringify({ ok: false, error: formatErr(e) }));
  }
})();
