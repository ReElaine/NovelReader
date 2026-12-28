'use strict';
// TXT 解码（UTF-8 / GB18030 / UTF-16 / Big5）与章节识别。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson } = require('./util');

const CACHE_VERSION = 2;

function decodeText(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: buf.subarray(3).toString('utf8'), encoding: 'utf-8' };
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf-16le' };
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'utf-16be' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch { /* not utf-8 */ }
  for (const enc of ['gb18030', 'big5']) {
    try {
      return { text: new TextDecoder(enc, { fatal: true }).decode(buf), encoding: enc };
    } catch { /* try next */ }
  }
  return { text: new TextDecoder('gb18030').decode(buf), encoding: 'gb18030' };
}

const NUM = '[0-9０-９零〇一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+';
const SEP = '[\\s\u3000:：、.．\\-—_]';
const HEAD_RE = new RegExp(
  '^(?:' +
    `(?:正文${SEP}*)?第${SEP}*${NUM}${SEP}*[章节回卷集部篇幕话](?:${SEP}+.{0,40}|[^\\s\u3000，。！？,!?]{0,30})?` +
    `|(?:序章|序言|序幕|楔子|引子|前言|尾声|后记|终章|番外|完本感言)(?:${SEP}*.{0,40})?` +
    '|序' +
    '|chapter\\s*\\d+.{0,40}' +
  ')$',
  'i'
);
const VOLUME_RE = new RegExp(`^(?:正文${SEP}*)?第${SEP}*${NUM}${SEP}*[卷集部]`);

function isHeading(line) {
  const s = line.trim();
  return s.length > 0 && s.length <= 50 && HEAD_RE.test(s);
}

/** 返回 { units: [{title,start,end}], toc: [{title,level,index}] }，start 为正文首行，end 不含 */
function splitChapters(lines) {
  const heads = [];
  for (let i = 0; i < lines.length; i++) {
    if (isHeading(lines[i])) {
      const title = lines[i].trim().replace(/[\s\u3000]+/g, ' ');
      const prev = heads[heads.length - 1];
      if (prev && prev.title === title && i - prev.i <= 3) continue; // 重复标题
      heads.push({ i, title });
    }
  }
  const hasText = (a, b) => {
    for (let k = a; k < b; k++) if (lines[k].trim()) return true;
    return false;
  };
  if (heads.length === 0) return chunk(lines);

  const units = [];
  const toc = [];
  if (hasText(0, heads[0].i)) {
    units.push({ title: '开头', start: 0, end: heads[0].i });
    toc.push({ title: '开头', level: 1, index: 0 });
  }
  const volumes = heads.some((h) => VOLUME_RE.test(h.title));
  heads.forEach((h, k) => {
    const end = k + 1 < heads.length ? heads[k + 1].i : lines.length;
    const isVol = VOLUME_RE.test(h.title);
    const level = isVol ? 0 : volumes ? 1 : 0;
    if (isVol && !hasText(h.i + 1, end)) {
      toc.push({ title: h.title, level, index: units.length, pending: true });
      return;
    }
    toc.push({ title: h.title, level, index: units.length });
    units.push({ title: h.title, start: h.i + 1, end });
  });
  if (!units.length) return chunk(lines);
  for (const t of toc) {
    if (t.index >= units.length) t.index = units.length - 1;
    delete t.pending;
  }
  return { units, toc };
}

function chunk(lines) {
  const units = [];
  let start = 0;
  let chars = 0;
  for (let i = 0; i < lines.length; i++) {
    chars += lines[i].length;
    if (chars >= 6000 || i === lines.length - 1) {
      units.push({ title: `第 ${units.length + 1} 部分`, start, end: i + 1 });
      start = i + 1;
      chars = 0;
    }
  }
  if (!units.length) units.push({ title: '全文', start: 0, end: lines.length });
  return { units, toc: units.map((u, index) => ({ title: u.title, level: 0, index })) };
}

const mem = new Map();

function loadTxt(abs, cacheDir) {
  const st = fs.statSync(abs);
  const sig = `${st.size}-${st.mtimeMs}`;
  const hit = mem.get(abs);
  if (hit && hit.sig === sig) return hit;
  const { text, encoding } = decodeText(fs.readFileSync(abs));
  const lines = text.split(/\r\n|\r|\n/);
  let parsed = null;
  let cacheFile = null;
  if (cacheDir) {
    const h = crypto.createHash('sha1').update(`${abs}|${sig}|${CACHE_VERSION}`).digest('hex');
    cacheFile = path.join(cacheDir, 'txt-index', h + '.json');
    const c = readJson(cacheFile, null);
    if (c && c.v === CACHE_VERSION) parsed = c.parsed;
  }
  if (!parsed) {
    parsed = splitChapters(lines);
    if (cacheFile) {
      try { writeJson(cacheFile, { v: CACHE_VERSION, file: abs, encoding, parsed }); } catch { /* cache optional */ }
    }
  }
  const entry = { sig, lines, encoding, units: parsed.units, toc: parsed.toc };
  mem.set(abs, entry);
  if (mem.size > 3) mem.delete(mem.keys().next().value);
  return entry;
}

function getChapter(entry, i) {
  const u = entry.units[i];
  if (!u) return null;
  const paragraphs = [];
  for (let k = u.start; k < u.end; k++) {
    const s = entry.lines[k].replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
    if (s) paragraphs.push(s);
  }
  return { index: i, title: u.title, paragraphs };
}

module.exports = { decodeText, splitChapters, isHeading, loadTxt, getChapter };
