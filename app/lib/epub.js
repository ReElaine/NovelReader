'use strict';
// EPUB 解析：OPF 元数据、spine 阅读顺序、EPUB3 nav / EPUB2 NCX 目录。
const pp = require('path').posix;
const { ZipReader } = require('./zip');

function attrs(s) {
  const o = {};
  const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(s || ''))) o[m[1]] = m[3] !== undefined ? m[3] : m[4];
  return o;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => {
    e = e.toLowerCase();
    if (e[0] === '#') {
      try {
        return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      } catch {
        return m;
      }
    }
    return ENT[e];
  });
}

function textOf(s) {
  return decodeEntities(String(s || '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

function resolveHref(baseDir, href) {
  const hashAt = href.indexOf('#');
  const p = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const anchor = hashAt >= 0 ? href.slice(hashAt + 1) : '';
  let dp = p;
  try { dp = decodeURIComponent(p); } catch { /* keep raw */ }
  const full = p ? pp.normalize(pp.join(baseDir || '.', dp)).replace(/^\/+/, '') : null;
  return { path: full, anchor };
}

function parseNav(xhtml, baseDir) {
  const navs = [...xhtml.matchAll(/<nav\b([^>]*)>([\s\S]*?)<\/nav>/gi)];
  if (!navs.length) return [];
  const tocNav = navs.find((m) => /type\s*=\s*["'][^"']*\btoc\b/i.test(m[1])) || navs[0];
  const out = [];
  let depth = 0;
  const re = /<(\/?)(ol|ul)\b[^>]*>|<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(tocNav[2]))) {
    if (m[2]) {
      depth += m[1] ? -1 : 1;
    } else {
      const a = attrs(m[3]);
      if (!a.href) continue;
      const r = resolveHref(baseDir, a.href);
      out.push({ title: textOf(m[4]) || '（无标题）', level: Math.max(0, depth - 1), path: r.path, anchor: r.anchor });
    }
  }
  return out;
}

function parseNcx(xml, baseDir) {
  const out = [];
  let depth = 0;
  let label = '';
  const re = /<navPoint\b[^>]*>|<\/navPoint>|<navLabel\b[^>]*>\s*<text\b[^>]*>([\s\S]*?)<\/text>|<content\b([^>]*)\/?>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const t = m[0];
    if (/^<navPoint/i.test(t)) depth++;
    else if (/^<\/navPoint/i.test(t)) depth--;
    else if (m[1] !== undefined) label = textOf(m[1]);
    else if (m[2] !== undefined) {
      const a = attrs(m[2]);
      if (!a.src) continue;
      const r = resolveHref(baseDir, a.src);
      out.push({ title: label || '（无标题）', level: Math.max(0, depth - 1), path: r.path, anchor: r.anchor });
      label = '';
    }
  }
  return out;
}

function dirOf(p) {
  const d = pp.dirname(p);
  return d === '.' ? '' : d;
}

function parseEpub(buf) {
  const zip = new ZipReader(buf);
  const cx = zip.read('META-INF/container.xml');
  if (!cx) throw new Error('EPUB 缺少 META-INF/container.xml');
  const rm = /<rootfile\b[^>]*full-path\s*=\s*["']([^"']+)["']/i.exec(cx.toString('utf8'));
  if (!rm) throw new Error('EPUB container.xml 中没有 rootfile');
  const opfPath = rm[1];
  const opfBuf = zip.read(opfPath);
  if (!opfBuf) throw new Error('找不到 OPF：' + opfPath);
  const opf = opfBuf.toString('utf8');
  const opfDir = dirOf(opfPath);

  const title = textOf((/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opf) || [])[1]);
  const author = textOf((/<dc:creator\b[^>]*>([\s\S]*?)<\/dc:creator>/i.exec(opf) || [])[1]);

  const manifest = new Map();
  for (const m of opf.matchAll(/<item\b([^>]*?)\/?>/gi)) {
    const a = attrs(m[1]);
    if (!a.id || !a.href) continue;
    manifest.set(a.id, {
      id: a.id,
      path: resolveHref(opfDir, a.href).path,
      type: a['media-type'] || '',
      props: a.properties || '',
    });
  }
  const spineAttrs = attrs((/<spine\b([^>]*)>/i.exec(opf) || [])[1]);
  const units = [];
  for (const m of opf.matchAll(/<itemref\b([^>]*?)\/?>/gi)) {
    const a = attrs(m[1]);
    const it = manifest.get(a.idref);
    if (it && zip.has(it.path)) units.push({ path: it.path, title: '' });
  }
  if (!units.length) throw new Error('EPUB spine 为空');

  let rawToc = [];
  const navItem = [...manifest.values()].find((i) => /(^|\s)nav(\s|$)/.test(i.props));
  if (navItem && zip.has(navItem.path)) rawToc = parseNav(zip.read(navItem.path).toString('utf8'), dirOf(navItem.path));
  if (!rawToc.length) {
    const ncx = manifest.get(spineAttrs.toc) || [...manifest.values()].find((i) => i.type === 'application/x-dtbncx+xml');
    if (ncx && zip.has(ncx.path)) rawToc = parseNcx(zip.read(ncx.path).toString('utf8'), dirOf(ncx.path));
  }

  const indexOf = new Map(units.map((u, i) => [u.path, i]));
  let toc = rawToc
    .filter((t) => indexOf.has(t.path))
    .map((t) => ({ title: t.title, level: t.level, index: indexOf.get(t.path), anchor: t.anchor }));
  const lv = new Map();
  for (const t of toc) {
    // 同一文件有多个目录项时，用层级最深的（例如「正文」下的「第一章」）
    if (!units[t.index].title || (!t.anchor && t.level > lv.get(t.index))) {
      units[t.index].title = t.title;
      lv.set(t.index, t.level);
    }
  }
  units.forEach((u, i) => {
    if (u.title) return;
    const html = zip.read(u.path).toString('utf8');
    const h = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html) || /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    u.title = (h && textOf(h[1])) || `第 ${i + 1} 节`;
  });
  if (!toc.length) toc = units.map((u, index) => ({ title: u.title, level: 0, index, anchor: '' }));
  return { zip, title, author, units, toc };
}

module.exports = { parseEpub, parseNav, parseNcx, resolveHref, textOf };
