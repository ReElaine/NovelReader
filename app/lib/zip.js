'use strict';
// 极简 ZIP 读写（无第三方依赖），足够处理 EPUB。
const zlib = require('zlib');

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function decodeName(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('gb18030').decode(buf);
  }
}

const MAX_ENTRY_UNCOMPRESSED = 64 * 1024 * 1024;

class ZipReader {
  constructor(buf) {
    this.buf = buf;
    this.entries = new Map();
    this._readCentral();
  }

  _readCentral() {
    const b = this.buf;
    if (!Buffer.isBuffer(b) || b.length < 22) throw new Error('不是有效的 ZIP/EPUB 文件');
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 ZIP/EPUB 文件');
    const count = b.readUInt16LE(eocd + 10);
    let off = b.readUInt32LE(eocd + 16);
    for (let n = 0; n < count; n++) {
      if (off < 0 || off + 46 > b.length || b.readUInt32LE(off) !== 0x02014b50) throw new Error('ZIP 中央目录损坏');
      const flags = b.readUInt16LE(off + 8);
      const method = b.readUInt16LE(off + 10);
      const csize = b.readUInt32LE(off + 20);
      const usize = b.readUInt32LE(off + 24);
      const nlen = b.readUInt16LE(off + 28);
      const elen = b.readUInt16LE(off + 30);
      const clen = b.readUInt16LE(off + 32);
      const lho = b.readUInt32LE(off + 42);
      if (off + 46 + nlen + elen + clen > b.length) throw new Error('ZIP 中央目录越界');
      const nameBuf = b.subarray(off + 46, off + 46 + nlen);
      const name = flags & 0x800 ? nameBuf.toString('utf8') : decodeName(nameBuf);
      this.entries.set(name, { name, method, csize, usize, lho });
      off += 46 + nlen + elen + clen;
    }
  }

  has(name) {
    return this.entries.has(name);
  }

  read(name) {
    const e = this.entries.get(name);
    if (!e) return null;
    const b = this.buf;
    const o = e.lho;
    if (o < 0 || o + 30 > b.length || b.readUInt32LE(o) !== 0x04034b50) throw new Error('ZIP 本地文件头损坏');
    const start = o + 30 + b.readUInt16LE(o + 26) + b.readUInt16LE(o + 28);
    if (start < 0 || start + e.csize > b.length) throw new Error('ZIP 条目数据越界');
    const data = b.subarray(start, start + e.csize);
    if (e.method === 0) {
      if (data.length > MAX_ENTRY_UNCOMPRESSED) throw new Error('ZIP 条目体积超过上限');
      return Buffer.from(data);
    }
    if (e.method === 8) {
      if (e.usize > MAX_ENTRY_UNCOMPRESSED) throw new Error('ZIP 解压体积超过上限');
      return zlib.inflateRawSync(data, { maxOutputLength: MAX_ENTRY_UNCOMPRESSED });
    }
    throw new Error('不支持的 ZIP 压缩方式：' + e.method);
  }
}

/** files: [{ name, data: Buffer|string, store?: boolean }] */
function createZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const crc = crc32(raw);
    const method = f.store ? 0 : 8;
    const data = f.store ? raw : zlib.deflateRawSync(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0x21, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    parts.push(lh, name, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x21, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

module.exports = { ZipReader, createZip, crc32 };
