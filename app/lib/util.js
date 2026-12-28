'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function stripBom(s) {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function readJson(file, fallback, opts = {}) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (fallback !== undefined) return fallback;
    throw e;
  }
  try {
    return JSON.parse(stripBom(raw));
  } catch (e) {
    if (opts && opts.backupCorrupt) {
      const backup = `${file}.corrupt.${Date.now()}`;
      try {
        fs.copyFileSync(file, backup);
        console.error(`[NovelReader] JSON 文件损坏，已备份至 ${backup}：${e.message}`);
        if (typeof opts.onCorrupt === 'function') opts.onCorrupt(backup, e);
      } catch { /* ignore backup error */ }
    }
    if (fallback !== undefined) return fallback;
    throw e;
  }
}

function writeFileAtomic(file, data, opts = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    if (opts && opts.mode) {
      fs.writeFileSync(tmp, data, { mode: opts.mode });
      try { fs.chmodSync(tmp, opts.mode); } catch { /* ignore on non-POSIX */ }
    } else {
      fs.writeFileSync(tmp, data);
    }
    fs.renameSync(tmp, file);
  } catch (e) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore cleanup error */ }
    throw e;
  }
}

function writeJson(file, obj, opts) {
  writeFileAtomic(file, JSON.stringify(obj, null, 2) + '\n', opts);
}

const pad = (n) => String(n).padStart(2, '0');
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function nowIso() {
  return new Date().toISOString();
}
function genId(prefix) {
  return `${prefix}-${today().replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex')}`;
}

function sanitizeFilename(name) {
  let s = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '');
  if (!s) s = 'untitled';
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = '_' + s;
  return s.slice(0, 80);
}

const PLATFORMS = [
  [/fanqienovel\.com|changdunovel|fqnovel/i, '番茄小说'],
  [/qidian\.com/i, '起点中文网'],
  [/jjwxc\.(net|com)/i, '晋江文学城'],
  [/zongheng\.com/i, '纵横中文网'],
  [/17k\.com/i, '17K小说网'],
  [/ciweimao\.com/i, '刺猬猫'],
  [/sfacg\.com/i, 'SF轻小说'],
  [/faloo\.com/i, '飞卢小说网'],
  [/qimao\.com/i, '七猫小说'],
  [/book\.qq\.com|yuewen/i, 'QQ阅读'],
  [/hongxiu\.com/i, '红袖添香'],
  [/xxsy\.net/i, '潇湘书院'],
  [/read\.douban\.com/i, '豆瓣阅读'],
  [/zhihu\.com/i, '知乎'],
  [/bilibili\.com/i, '哔哩哔哩'],
  [/lofter\.com/i, 'LOFTER'],
  [/archiveofourown\.org/i, 'AO3'],
  [/example\.(com|org|net)/i, '示例平台'],
];

function guessPlatform(url) {
  for (const [re, name] of PLATFORMS) if (re.test(url)) return name;
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function toList(v) {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(/[,，、;；\n]/).map((s) => s.trim()).filter(Boolean);
  return [];
}

function normDownloads(v) {
  const arr = Array.isArray(v) ? v : [];
  const out = [];
  const seen = new Set();
  for (const d of arr) {
    if (!d || typeof d !== 'object') continue;
    const url = str(d.url);
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    const fmt = str(d.format).toLowerCase() === 'epub' ? 'epub' : 'txt';
    const label = str(d.label);
    out.push({ format: fmt, url, ...(label ? { label } : {}) });
  }
  return out;
}

function normSources(v) {
  const arr = Array.isArray(v) ? v : v ? [v] : [];
  const byUrl = new Map();
  for (let s of arr) {
    if (typeof s === 'string') s = { url: s };
    if (!s || typeof s !== 'object') continue;
    const url = String(s.url || s.link || '').trim();
    if (!url) continue;
    const platform = String(s.platform || s.site || '').trim() || guessPlatform(url);
    const kind = String(s.kind || '').trim();
    const note = String(s.note || '').trim();
    const sourceId = str(s.sourceId);
    const downloads = normDownloads(s.downloads);

    const prev = byUrl.get(url);
    if (prev) {
      if (!prev.kind && kind) prev.kind = kind;
      if (!prev.note && note) prev.note = note;
      if (!prev.sourceId && sourceId) prev.sourceId = sourceId;
      if (downloads.length) {
        const mergedDl = normDownloads([...(prev.downloads || []), ...downloads]);
        if (mergedDl.length) prev.downloads = mergedDl;
      }
      continue;
    }

    const o = { platform, url };
    if (kind) o.kind = kind;
    if (note) o.note = note;
    if (sourceId) o.sourceId = sourceId;
    if (downloads.length) o.downloads = downloads;
    byUrl.set(url, o);
  }
  return [...byUrl.values()];
}

function str(v) {
  return v === undefined || v === null ? '' : String(v).trim();
}

module.exports = {
  stripBom, readJson, writeJson, writeFileAtomic, today, nowIso, genId,
  sanitizeFilename, guessPlatform, toList, normSources, str,
};
