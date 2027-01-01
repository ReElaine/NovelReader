'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

const txt = require('../app/lib/txt');
const epub = require('../app/lib/epub');
const finder = require('../app/lib/finder');
const { Library, guessFromFilename } = require('../app/lib/library');
const { createApp } = require('../app/server');
const { buildEpub } = require('../tools/build-sample-library');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(ROOT, '.tmp-test');

function freshDir(name) {
  const d = path.join(TMP, name);
  fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function copySample(name) {
  const d = freshDir(name);
  fs.cpSync(path.join(ROOT, 'sample-library'), d, { recursive: true });
  return d;
}

test('TXT：GBK 解码与章节识别', () => {
  // 「第一章 你好」GBK 编码 + 正文
  const gbk = Buffer.from([0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xc4, 0xe3, 0xba, 0xc3, 0x0a, 0xd5, 0xfd, 0xce, 0xc4, 0x0a]);
  const d = txt.decodeText(gbk);
  assert.strictEqual(d.encoding, 'gb18030');
  assert.ok(d.text.startsWith('第一章 你好'));
  const lines = ['书名', '', '第1章 开始', '内容', '第二十三章：转折', '内容', '第一次见面的时候，我们都很年轻。', '番外 小故事', '内容'];
  const r = txt.splitChapters(lines);
  assert.deepStrictEqual(r.units.map((u) => u.title), ['开头', '第1章 开始', '第二十三章：转折', '番外 小故事']);
  assert.ok(!txt.isHeading('第三章的内容很长，我们以后再说。'));
  assert.ok(txt.isHeading('第一百零八章 黑龙'));
  assert.ok(txt.isHeading('Chapter 12 The Dragon'));
});

test('TXT：没有章节标题时按长度分段', () => {
  const lines = Array.from({ length: 300 }, (_, i) => '这是一行没有章节标题的文字，用来测试自动分段。'.repeat(2) + i);
  const r = txt.splitChapters(lines);
  assert.ok(r.units.length > 1);
  assert.strictEqual(r.units[0].title, '第 1 部分');
});

test('EPUB：nav 目录、spine 与资源', () => {
  const e = epub.parseEpub(buildEpub());
  assert.strictEqual(e.title, '雾港灯塔');
  assert.strictEqual(e.units.length, 5);
  assert.strictEqual(e.units[1].title, '第一章 雾里的港口');
  assert.ok(e.toc.some((t) => t.level === 1 && t.title === '第三章 重新点灯'));
  assert.ok(e.zip.read('OEBPS/images/lighthouse.svg').toString().includes('<svg'));
});

test('书库：文件名猜测书名作者', () => {
  assert.deepStrictEqual(guessFromFilename('books/星砂旅人 - 示例作者甲.txt'), { title: '星砂旅人', author: '示例作者甲' });
  assert.deepStrictEqual(guessFromFilename('books/《某书》作者：某人.txt'), { title: '某书', author: '某人' });
  assert.deepStrictEqual(guessFromFilename('books/子目录/单名.epub'), { title: '单名', author: '' });
});

test('找书：提示词与 AI 回复解析', () => {
  const lib = new Library(path.join(ROOT, 'sample-library'));
  const rec = lib.getFinding('q-sample-bingshuo');
  const p = finder.buildPrompt(rec);
  assert.ok(p.includes('【确定】前期有冰、火两个手下'));
  assert.ok(p.includes('【模糊记忆，可能记错】有黑龙'));
  assert.ok(p.includes('不要编造'));
  assert.ok(p.includes('具体章节'));
  const reply = '检索结果如下。\n```json\n{"candidates":[{"title":"测试书","author":"某人","sources":[{"url":"https://fanqienovel.com/page/1"}],"evidence":[{"clue":"冰火手下","chapter":"第3章","detail":"收服冰灵"}],"confidence":"中"}]}\n```';
  const cands = finder.parseAiReply(reply);
  assert.strictEqual(cands.length, 1);
  assert.strictEqual(cands[0].status, '待核实');
  assert.strictEqual(cands[0].sources[0].platform, '番茄小说');
  assert.throws(() => finder.parseAiReply('我没找到。'), /JSON/);
});

// ---------- HTTP 端到端 ----------
// 直接调用 HTTP handler（不占用端口），与真实服务走同一套路由
const PORT = 17999;
async function startApp(dataDir, libraryPath) {
  const app = createApp({ dataDir, libraryPath });
  app.setPort(PORT);
  return { app, port: app, server: { close() {} } };
}

function req(app, method, url, body, headers = {}) {
  const data = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  const hdrs = { host: `127.0.0.1:${PORT}`, 'x-novelreader': '1', ...(data && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {}) };
  for (const [k, v] of Object.entries(headers)) hdrs[k.toLowerCase()] = v;
  const reqStream = Readable.from(data ? [data] : []);
  Object.assign(reqStream, { method, url, headers: hdrs });
  return new Promise((resolve, reject) => {
    const res = {
      headersSent: false, statusCode: 200, headers: {},
      writeHead(status, h) { this.statusCode = status; this.headers = h; this.headersSent = true; },
      end(buf) {
        buf = buf || Buffer.alloc(0);
        const isJson = String(this.headers['Content-Type'] || '').includes('json');
        const out = isJson ? JSON.parse(buf.toString('utf8')) : buf;
        if (this.statusCode >= 400) reject(Object.assign(new Error(isJson ? out.error : String(this.statusCode)), { status: this.statusCode, data: isJson ? out : undefined }));
        else resolve(out);
      },
    };
    app.handler(reqStream, res).catch(reject);
  });
}

test('端到端：阅读、进度恢复、重新扫描、找书转正', async () => {
  const libDir = copySample('e2e-lib');
  const dataDir = freshDir('e2e-data');
  let { server, port } = await startApp(dataDir, libDir);
  try {
    const st = await req(port, 'GET', '/api/state');
    assert.strictEqual(st.library.books.length, 3);
    assert.ok(!fs.existsSync(path.join(libDir, 'progress.json')));

    // TXT
    const key = 'bk-sample-xingsha';
    const info = await req(port, 'GET', `/api/book/info?key=${key}`);
    assert.strictEqual(info.format, 'txt');
    const ch = await req(port, 'GET', `/api/book/txt?key=${key}&i=3`);
    assert.strictEqual(ch.title, '第三章 失路');
    assert.ok(ch.paragraphs.length > 10);
    await req(port, 'POST', '/api/progress', { key, unit: 3, ratio: 0.42, title: ch.title, percent: 50 });

    // EPUB
    const einfo = await req(port, 'GET', '/api/book/info?key=bk-sample-wugang');
    assert.strictEqual(einfo.format, 'epub');
    const html = await req(port, 'GET', `/api/book/epub?key=bk-sample-wugang&p=${encodeURIComponent(einfo.units[2].path)}`);
    assert.ok(html.toString('utf8').includes('守塔人的日记'));

    // 安全：POST 必须带自定义头，Host 必须是本机
    await assert.rejects(req(port, 'POST', '/api/progress', { key }, { 'X-NovelReader': '0' }), /缺少请求头/);
    await assert.rejects(req(port, 'GET', '/api/state', undefined, { Host: 'evil.example:80' }), /Forbidden/);
    // 静态页面
    const page = await req(port, 'GET', '/');
    assert.ok(page.toString('utf8').includes('NovelReader'));
  } finally {
    server.close();
  }

  // 重启后进度仍在（保存在阅读器数据目录，而不是书库）
  ({ server, port } = await startApp(dataDir));
  try {
    const info = await req(port, 'GET', '/api/book/info?key=bk-sample-xingsha');
    assert.strictEqual(info.progress.unit, 3);
    assert.strictEqual(info.progress.ratio, 0.42);
    assert.ok(fs.existsSync(path.join(dataDir, 'progress.json')));

    // 模拟 git pull：新增正文 + 书目，以及一个未编目的文件
    fs.copyFileSync(path.join(libDir, 'books', '星砂旅人 - 示例作者甲.txt'), path.join(libDir, 'books', '新到的书 - 某作者.txt'));
    fs.writeFileSync(path.join(libDir, 'catalog', 'bk-pulled.json'), JSON.stringify({ id: 'bk-pulled', title: '拉取来的书', author: '远端', file: 'books/拉取来的书.txt' }));
    fs.writeFileSync(path.join(libDir, 'books', '拉取来的书.txt'), '第一章 你好\n内容\n');
    const scan = await req(port, 'GET', '/api/library/scan');
    const keys = scan.books.map((b) => b.key);
    assert.ok(keys.includes('bk-pulled'));
    assert.ok(keys.includes('file:books/新到的书 - 某作者.txt'));
    assert.strictEqual(scan.progress['bk-sample-xingsha'].unit, 3);

    // 未编目文件：先读一下产生进度，再加入书目，进度迁移到新 ID
    const fkey = 'file:books/新到的书 - 某作者.txt';
    await req(port, 'POST', '/api/progress', { key: fkey, unit: 2, ratio: 0.1, title: '第二章 星砂', percent: 20 });
    const saved = await req(port, 'POST', '/api/book/save', { title: '新到的书', author: '某作者', file: 'books/新到的书 - 某作者.txt', fromKey: fkey });
    assert.strictEqual(saved.library.progress[saved.book.id].unit, 2);
    assert.ok(!saved.library.books.some((b) => b.key === fkey));

    // 导入 GBK TXT 到只有原站链接的书，转为 UTF-8
    const gbk = Buffer.from([0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x0d, 0x0a, 0xd5, 0xfd, 0xce, 0xc4, 0x0d, 0x0a]);
    const imp = await req(port, 'POST', '/api/book/import?id=bk-sample-chaoxi', gbk, { 'X-Filename': encodeURIComponent('潮汐.txt'), 'Content-Type': 'application/octet-stream' });
    assert.strictEqual(imp.book.file, 'books/潮汐图书馆 - 示例作者丙.txt');
    assert.strictEqual(fs.readFileSync(path.join(libDir, imp.book.file), 'utf8'), '第一章\n正文\n');

    // 找书：保存 AI 回复为待核实 → 排除一个 → 转正一个
    const reply = '```json\n' + JSON.stringify({ candidates: [
      { title: '示例候选甲', author: '虚构作者', sources: [{ platform: '番茄小说', url: 'https://example.com/fanqie/1' }], evidence: [{ clue: '冰火手下', chapter: '第5章 冰与火', detail: '主角收服冰灵和火灵' }], confidence: '中' },
      { title: '示例候选乙', author: '虚构作者2', sources: ['https://example.com/2'] },
    ] }) + '\n```';
    let r = await req(port, 'POST', '/api/find/reply', { id: 'q-sample-bingshuo', text: reply, source: '测试' });
    assert.strictEqual(r.added, 2);
    assert.strictEqual(r.record.status, '有候选');
    assert.ok(r.record.candidates.every((c) => c.status === '待核实'));
    assert.ok(!r.library.books.some((b) => b.title === '示例候选甲'));
    const [ca, cb] = r.record.candidates;

    r = await req(port, 'POST', '/api/find/reject', { id: 'q-sample-bingshuo', candidateId: cb.id, reason: '没有冰火手下' });
    assert.ok(r.record.excluded.some((e) => e.title === '示例候选乙'));
    const prompt2 = await req(port, 'GET', '/api/find/prompt?id=q-sample-bingshuo');
    assert.ok(prompt2.prompt.includes('《示例候选乙》'));

    await assert.rejects(req(port, 'POST', '/api/find/confirm', { id: 'q-sample-bingshuo', candidateId: ca.id }), /核对/);
    r = await req(port, 'POST', '/api/find/confirm', { id: 'q-sample-bingshuo', candidateId: ca.id, verified: true });
    assert.strictEqual(r.record.status, '已确认');
    assert.strictEqual(r.record.resolvedBookId, r.book.id);
    const cat = JSON.parse(fs.readFileSync(path.join(libDir, 'catalog', r.book.id + '.json'), 'utf8'));
    assert.strictEqual(cat.title, '示例候选甲');
    assert.strictEqual(cat.sources[0].url, 'https://example.com/fanqie/1');
    assert.strictEqual(cat.foundVia, 'to-find/q-sample-bingshuo.json');
  } finally {
    server.close();
  }
});

test('远端仓库托管同步（免选本地目录）+ 网络资源站', async () => {
  const { execFileSync } = require('child_process');
  const { pathToFileURL } = require('url');
  const git = require('../app/lib/git');

  assert.throws(() => git.validateRemoteUrl('--upload-pack=evil'), /无效/);
  assert.throws(() => git.validateRemoteUrl('not-a-url'), /有效/);

  const bareDir = freshDir('remote-bare.git');
  execFileSync('git', ['init', '--bare', bareDir], { windowsHide: true });
  const remoteUrl = pathToFileURL(bareDir).href;

  // 设备 A：首次启动，免选本地目录，直接连接空远端仓库并自动初始化
  const dataA = freshDir('sync-data-a');
  const a = await startApp(dataA);
  const st0 = await req(a.port, 'GET', '/api/state');
  assert.strictEqual(st0.library, null);
  assert.strictEqual(st0.hasSample, true);

  const connA = await req(a.port, 'POST', '/api/library/connect', { url: remoteUrl });
  assert.ok(connA.library.root.startsWith(path.join(dataA, 'libraries')));
  assert.strictEqual(connA.library.git.remoteUrl, remoteUrl);
  assert.ok(connA.library.git.dirtyCount > 0);

  // 添加资源站 + 导入常用预设 + 新增一本书
  const s1 = await req(a.port, 'POST', '/api/sites/save', {
    name: '自建测试资源站',
    kind: '资源站',
    homeUrl: 'https://example.org/',
    searchUrl: 'https://example.org/search?q={q}',
    note: '找精排 EPUB',
  });
  assert.strictEqual(s1.library.sites.length, 1);
  const bk = await req(a.port, 'POST', '/api/book/save', {
    title: '远端同步测试书',
    author: '同步作者',
    sources: [{ platform: '示例站', url: 'https://example.com/1', kind: '正版原站' }],
  });
  assert.strictEqual(bk.book.sources[0].kind, '正版原站');

  // 推送到远端（确保测试仓库有 git 作者信息）
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: connA.library.root, windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: connA.library.root, windowsHide: true });
  const pushed = await req(a.port, 'POST', '/api/library/sync/push', {});
  assert.strictEqual(pushed.committed, true);
  assert.strictEqual(pushed.library.git.dirtyCount, 0);

  // 设备 B：换一台新电脑，全新 dataDir，只输入远端地址一键同步拿到全部书目与资源站
  const dataB = freshDir('sync-data-b');
  const b = await startApp(dataB);
  const connB = await req(b.port, 'POST', '/api/library/connect', { url: remoteUrl });
  assert.ok(connB.library.books.some((x) => x.title === '远端同步测试书'));
  assert.ok(connB.library.sites.some((x) => x.name === '自建测试资源站'));
  // 确保进度和设置文件没有混进托管书库目录
  assert.ok(!fs.existsSync(path.join(connB.library.root, 'progress.json')));
  assert.ok(!fs.existsSync(path.join(connB.library.root, 'settings.json')));

  // 在设备 B 删除一个资源站测试
  const del = await req(b.port, 'POST', '/api/sites/delete', { id: s1.site.id });
  assert.ok(!del.library.sites.some((x) => x.id === s1.site.id));

  // 设备 A 再加一本书并推送，设备 B 记录阅读进度后点 Pull，拉取到新书且原进度不丢
  await req(b.port, 'POST', '/api/progress', { key: bk.book.id, unit: 1, ratio: 0.25, title: '第一章', percent: 25 });
  await req(a.port, 'POST', '/api/book/save', { title: '第二本新书', author: '作者二' });
  await req(a.port, 'POST', '/api/library/sync/push', {});

  const pulled = await req(b.port, 'POST', '/api/library/sync/pull', {});
  assert.ok(pulled.library.books.some((x) => x.title === '第二本新书'));
  assert.strictEqual(pulled.library.progress[bk.book.id].ratio, 0.25);
});

test('站内挑书引擎：GBK编码、OPDS 1.2/2.0 解析与一键收书入库', async () => {
  const sources = require('../app/lib/sources');
  assert.strictEqual(sources.encodeGbkPercent('天官赐福'), '%CC%EC%B9%D9%B4%CD%B8%A3');

  const opdsXml = `<?xml version="1.0" encoding="utf-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <title>雾港灯塔</title>
      <author><name>示例作者乙</name></author>
      <category term="奇幻" label="奇幻"/>
      <summary>自编 OPDS 测试简介</summary>
      <link rel="alternate" type="text/html" href="/books/1"/>
      <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="/dl/1.epub"/>
      <link rel="http://opds-spec.org/acquisition" type="text/plain" href="/dl/1.txt"/>
    </entry>
  </feed>`;
  const xmlItems = sources.parseOpdsXml(opdsXml, 'https://opds.example.com/feed', { id: 's1', name: '示例OPDS', kind: '电子书库' });
  assert.strictEqual(xmlItems.length, 1);
  assert.strictEqual(xmlItems[0].title, '雾港灯塔');
  assert.strictEqual(xmlItems[0].author, '示例作者乙');
  assert.strictEqual(xmlItems[0].downloads.length, 2);
  assert.strictEqual(xmlItems[0].downloads[0].url, 'https://opds.example.com/dl/1.epub');

  const opds2 = {
    publications: [{
      metadata: { title: '星砂旅人', author: [{ name: '示例作者甲' }], description: 'OPDS2 测试', subject: ['旅行'] },
      links: [{ href: '/files/xingsha.epub', type: 'application/epub+zip' }],
    }],
  };
  const jItems = sources.parseOpdsJson(opds2, 'https://opds2.example.com/pub', { id: 's2', name: 'OPDS2', kind: '电子书库' });
  assert.strictEqual(jItems.length, 1);
  assert.strictEqual(jItems[0].downloads[0].format, 'epub');

  // 批量导入书源 JSON + 一键挑书入库（重复挑同一本只合并来源不重复建书）
  const libDir = copySample('pick-lib');
  const dataDir = freshDir('pick-data');
  const app = await startApp(dataDir, libDir);
  const imp = await req(app.port, 'POST', '/api/sites/import-json', {
    json: JSON.stringify([{ name: '自建OPDS', kind: '电子书库', driver: 'opds', feedUrl: 'https://opds.example.com/opds' }]),
  });
  assert.ok(imp.library.sites.some((s) => s.name === '自建OPDS' && s.driver === 'opds'));

  const p1 = await req(app.port, 'POST', '/api/discover/pick', {
    title: '新挑的奇幻小说',
    author: '作者丙',
    status: '连载',
    tags: ['西幻'],
    summary: '在软件内一键挑入书库',
    url: 'https://example.com/book/99',
    sourceName: '示例原站',
    sourceKind: '正版原站',
  });
  assert.strictEqual(p1.existed, false);
  const p2 = await req(app.port, 'POST', '/api/discover/pick', {
    title: '新挑的奇幻小说',
    author: '作者丙',
    url: 'https://example.org/book/99',
    sourceName: '另一站点',
    sourceKind: '资源站',
  });
  assert.strictEqual(p2.existed, true);
  assert.strictEqual(p2.book.id, p1.book.id);
  assert.strictEqual(p2.book.sources.length, 2);
});

test('软件自动更新：检查更新、脏工作区保护、一键更新与重启回调', async () => {
  const { execFileSync } = require('child_process');
  const { pathToFileURL } = require('url');
  const g = (args, cwd) => execFileSync('git', args, { cwd, windowsHide: true });

  const bareDir = freshDir('app-remote.git');
  g(['init', '--bare', '-b', 'main', bareDir], ROOT);
  const remoteUrl = pathToFileURL(bareDir).href;

  // 构造模拟发版源仓库（提交 v0.1.0）
  const devDir = freshDir('app-dev');
  g(['init', '-b', 'main'], devDir);
  g(['config', 'user.name', 'Dev'], devDir);
  g(['config', 'user.email', 'dev@example.com'], devDir);
  fs.writeFileSync(path.join(devDir, 'package.json'), JSON.stringify({ name: 'novel-reader', version: '0.1.0' }, null, 2) + '\n');
  g(['add', '.'], devDir);
  g(['commit', '-m', 'chore: release v0.1.0'], devDir);
  g(['remote', 'add', 'origin', remoteUrl], devDir);
  g(['push', '-u', 'origin', 'main'], devDir);

  // 克隆一份作为模拟的「本机安装目录」
  const instDir = freshDir('app-install');
  fs.rmSync(instDir, { recursive: true, force: true });
  g(['clone', remoteUrl, instDir], ROOT);

  // 远端发布新版本 v0.2.0
  fs.writeFileSync(path.join(devDir, 'package.json'), JSON.stringify({ name: 'novel-reader', version: '0.2.0' }, null, 2) + '\n');
  fs.writeFileSync(path.join(devDir, 'CHANGELOG.txt'), 'new feature\n');
  g(['add', '.'], devDir);
  g(['commit', '-m', 'feat: release v0.2.0'], devDir);
  g(['push', 'origin', 'main'], devDir);

  let restarted = false;
  const dataDir = freshDir('app-upd-data');
  const app = createApp({ dataDir, appRoot: instDir, onRestart: () => { restarted = true; } });
  app.setPort(PORT);

  // 检查更新：应发现落后 1 个提交
  const chk = await req(app, 'GET', '/api/app/update/check');
  assert.strictEqual(chk.supported, true);
  assert.strictEqual(chk.hasUpdate, true);
  assert.strictEqual(chk.behindCount, 1);
  assert.strictEqual(chk.commits[0].subject, 'feat: release v0.2.0');

  // 如果本机有未提交改动，拒绝自动覆盖
  fs.writeFileSync(path.join(instDir, 'local-edit.tmp'), 'dirty');
  await assert.rejects(req(app, 'POST', '/api/app/update/apply', {}), /未提交/);
  fs.unlinkSync(path.join(instDir, 'local-edit.tmp'));

  // 清理后应用更新：应快进到 v0.2.0 并安排重启
  const applied = await req(app, 'POST', '/api/app/update/apply', {});
  assert.strictEqual(applied.updated, true);
  assert.strictEqual(applied.version, '0.2.0');
  assert.strictEqual(applied.restarting, true);
  assert.ok(fs.existsSync(path.join(instDir, 'CHANGELOG.txt')));

  await new Promise((r) => setTimeout(r, 380));
  assert.strictEqual(restarted, true);

  // 再次检查：已是最新
  const chk2 = await req(app, 'GET', '/api/app/update/check');
  assert.strictEqual(chk2.hasUpdate, false);
  assert.strictEqual(chk2.version, '0.2.0');
});

test('一步导入 TXT / EPUB：智能清洗书名、提取作者简介、GBK转UTF-8与同名保留进度', async () => {
  assert.deepStrictEqual(guessFromFilename('books/星海纪元（精校全本）(作者：木子).txt'), { title: '星海纪元', author: '木子' });
  assert.deepStrictEqual(guessFromFilename('books/黑龙与冰火[完结TXT] by 佚名君.txt'), { title: '黑龙与冰火', author: '佚名君' });

  const libDir = copySample('quick-import-lib');
  const dataDir = freshDir('quick-import-data');
  const app = await startApp(dataDir, libDir);

  // 构造带头部作者/简介的 TXT（使用 UTF-8 验证完整提取）
  const txtBody = Buffer.from('冰与火之歌测试\n作者：风清扬\n内容简介：\n主角是反派，前期收服冰火双灵。\n\n第一章 初遇\n正文第一段。\n\n第二章 历险\n正文第二段。\n', 'utf8');
  const q1 = await req(app.port, 'POST', '/api/book/quick-import?filename=' + encodeURIComponent('冰火奇缘(精校全本).txt') + '&tags=' + encodeURIComponent('西幻、完结') + '&status=' + encodeURIComponent('完结'), txtBody, { 'Content-Type': 'application/octet-stream' });
  assert.strictEqual(q1.skipped, false);
  assert.strictEqual(q1.book.title, '冰火奇缘');
  assert.strictEqual(q1.book.author, '风清扬');
  assert.ok(q1.book.summary.includes('冰火双灵'));
  assert.strictEqual(q1.chapterCount, 3);
  assert.strictEqual(q1.book.file, 'books/冰火奇缘 - 风清扬.txt');

  // 记录进度后，再次导入同名新版（onDuplicate=replace），进度和 ID 必须保留
  await req(app.port, 'POST', '/api/progress', { key: q1.book.id, unit: 2, ratio: 0.6, title: '第二章 历险', percent: 80 });
  const q2 = await req(app.port, 'POST', '/api/book/quick-import?filename=' + encodeURIComponent('冰火奇缘(精校全本).txt') + '&onDuplicate=replace', Buffer.from('第一章 初遇\n新版内容\n\n第二章 历险\n新版第二章\n\n第三章 终局\n完结\n', 'utf8'), { 'Content-Type': 'application/octet-stream' });
  assert.strictEqual(q2.replaced, true);
  assert.strictEqual(q2.book.id, q1.book.id);
  assert.strictEqual(q2.chapterCount, 3);
  assert.strictEqual(q2.library.progress[q1.book.id].ratio, 0.6);

  // onDuplicate=skip 跳过
  const q3 = await req(app.port, 'POST', '/api/book/quick-import?filename=' + encodeURIComponent('冰火奇缘.txt') + '&onDuplicate=skip', txtBody, { 'Content-Type': 'application/octet-stream' });
  assert.strictEqual(q3.skipped, true);

  // 一步导入 EPUB：自动读取 OPF 内书名与作者
  const epubBuf = buildEpub();
  const qe = await req(app.port, 'POST', '/api/book/quick-import?filename=' + encodeURIComponent('随手命名.epub') + '&onDuplicate=new', epubBuf, { 'Content-Type': 'application/octet-stream' });
  assert.strictEqual(qe.book.title, '雾港灯塔');
  assert.strictEqual(qe.book.author, '示例作者乙');
  assert.strictEqual(qe.chapterCount, 5);
});

test('Legado 声明式书源解析：安全过滤、CSS/Jsoup/JSONPath 规则与全链路拉取存 TXT', async () => {
  const http = require('http');
  const legado = require('../app/lib/legado');
  const sources = require('../app/lib/sources');

  // 1. 规则求值器单元测试
  const doc = {
    isJson: false,
    baseUrl: 'https://demo.example.com/',
    node: legado.parseHtml('<div class="list"><div class="item"><h3><a href="/b/1">星砂[广告]</a></h3><span class="au">作者：甲</span></div><div class="item"><h3><a href="/b/2">雾港</a></h3></div></div>'),
  };
  const items = legado.evalElements(doc, 'class.list@class.item');
  assert.strictEqual(items.length, 2);
  assert.strictEqual(legado.evalString(items[0], 'tag.h3@tag.a@text##\\[广告\\]##'), '星砂');
  assert.strictEqual(legado.evalString(items[0], 'span.missing||span.au@text##作者：##'), '甲');
  assert.strictEqual(legado.evalElements(doc, 'div.item!0').length, 1);

  const jCtx = { isJson: true, data: { data: { list: [{ name: '测试书', id: 7 }] } } };
  assert.strictEqual(legado.evalString(jCtx, '$.data.list[0].name'), '测试书');

  const postSpec = legado.parseLegadoUrlSpec('/s.php,{"method":"POST","body":"kw={{key}}&p={{page}}","charset":"gbk"}', 'https://demo.example.com', { key: '天官', page: 2 }, sources.encodeGbkPercent);
  assert.strictEqual(postSpec.method, 'POST');
  assert.strictEqual(postSpec.body, 'kw=%CC%EC%B9%D9&p=2');

  // 单引号 URL 参数解析 & @onclick@js 属性提取
  const looseSpec = legado.parseLegadoUrlSpec("/s.php,{'method':'POST','body':'kw={{key}}','charset':'gbk','headers':{'Referer':'https://demo.example.com/'}}", 'https://demo.example.com', { key: '天官', page: 1 }, sources.encodeGbkPercent);
  assert.strictEqual(looseSpec.method, 'POST');
  assert.strictEqual(looseSpec.body, 'kw=%CC%EC%B9%D9');
  assert.strictEqual(looseSpec.headers.Referer, 'https://demo.example.com/');

  const clickDoc = { isJson: false, baseUrl: 'https://demo.example.com/', node: legado.parseHtml('<div class="v-list-item" onclick="go(\'/book/99\')">书名</div>') };
  const clickEls = legado.evalElements(clickDoc, '.v-list-item');
  assert.strictEqual(legado.evalString(clickEls[0], "@onclick@js:result.match(/\\('(.*?)'\\)/)[1]", { allowScripts: true }), '/book/99');

  // 2. 启动本地模拟站点，测试导入过滤 + 搜索 + 预览目录 + 试读章节 + 合并存 UTF-8 TXT
  const mockServer = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    if (u.pathname === '/bundle.json') {
      mres.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      mres.end(JSON.stringify({
        code: 0,
        data: {
          list: [
            {
              bookSourceName: '远程链接自编源',
              bookSourceUrl: `http://127.0.0.1:${mockServer.address().port}`,
              searchUrl: '/search?q={{key}}',
              ruleSearch: { bookList: 'div.results div.book', name: 'a.name@text', author: 'span.author@text', bookUrl: 'a.name@href', coverUrl: '@js:java.ajax("x")' },
            },
            {
              bookSourceName: 'Legado2扁平测试源',
              bookSourceUrl: `http://127.0.0.1:${mockServer.address().port}`,
              ruleSearchUrl: '/search?q={{key}}',
              ruleSearchList: 'div.results div.book',
              ruleSearchName: 'a.name@text',
              ruleSearchAuthor: 'span.author@text',
              ruleSearchNoteUrl: 'a.name@href',
              ruleChapterList: 'id.chapters@tag.li',
              ruleChapterName: 'tag.a@text',
              ruleContentUrl: 'tag.a@href',
              ruleBookContent: 'id.content@text',
            },
            {
              bookSourceName: '远程含脚本源',
              bookSourceUrl: 'https://unsafe2.example.com',
              searchUrl: '/s?q={{key}}',
              ruleSearch: { bookList: 'div', name: '<js>1+1</js>' },
            },
          ],
        },
      }));
      return;
    }
    if (u.pathname === '/html-page') {
      mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      mres.end('<!doctype html><html><body>Just a webpage</body></html>');
      return;
    }
    if (u.pathname === '/err502') {
      mres.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
      mres.end('<html><title>502 Bad Gateway</title></html>');
      return;
    }
    mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (u.pathname === '/search') {
      mres.end(`<div class="results"><div class="book">
        <a class="name" href="/book/101">星海示例传</a>
        <span class="author">作者：自编测试</span>
        <span class="kind">西幻,完结</span>
        <p class="intro">一段用来测试 Legado 声明式规则的自编简介。</p>
      </div></div>`);
    } else if (u.pathname === '/book/101') {
      mres.end(`<div class="info"><a class="toc-link" href="/toc/101">查看目录</a></div>`);
    } else if (u.pathname === '/toc/101') {
      mres.end(`<ul id="chapters"><li><a href="/ch/1">第一章 启程</a></li><li><a href="/ch/2">第二章 星河</a></li></ul>`);
    } else if (u.pathname === '/ch/1') {
      mres.end(`<div id="content"><p>&emsp;&emsp;第一段文字&mdash;&mdash;测试&hellip;</p><p>去广告标记&ensp;第二段文字。</p></div>`);
    } else if (u.pathname === '/ch/2') {
      mres.end(`<div id="content"><p>第二章正文内容。</p></div>`);
    } else {
      mres.end('not found');
    }
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockServer.address().port}`;
  try {
    const libDir = copySample('legado-lib');
    const dataDir = freshDir('legado-data');
    const app = await startApp(dataDir, libDir);

    const bundle = [
      {
        bookSourceName: '自编测试声明式源',
        bookSourceUrl: baseUrl,
        bookSourceGroup: '自编测试',
        searchUrl: '/search?q={{key}}',
        ruleSearch: { bookList: 'div.results div.book', name: 'a.name@text', author: 'span.author@text', kind: 'span.kind@text', intro: 'p.intro@text', bookUrl: 'a.name@href' },
        ruleBookInfo: { tocUrl: 'a.toc-link@href' },
        ruleToc: { chapterList: 'id.chapters@tag.li', chapterName: 'tag.a@text', chapterUrl: 'tag.a@href' },
        ruleContent: { content: 'id.content@text', replaceRegex: '##去广告标记##' },
      },
      {
        bookSourceName: '带脚本的不安全源',
        bookSourceUrl: 'https://unsafe.example.com',
        searchUrl: '/s?q={{key}}',
        ruleSearch: { bookList: 'div.a', name: '@js:result.toUpperCase()' },
      },
      {
        bookSourceName: '需要WebView的源',
        bookSourceUrl: 'https://wv.example.com',
        searchUrl: '/s?q={{key}},{"webView":true}',
        ruleSearch: { bookList: 'div.a', name: 'a@text' },
      },
    ];

    const imp = await req(app.port, 'POST', '/api/sites/import-json', { json: JSON.stringify(bundle) });
    assert.strictEqual(imp.added, 1);
    assert.strictEqual(imp.skippedCount, 2);
    assert.ok(imp.skippedSample.some((x) => x.reasons.join('').includes('脚本')));
    assert.ok(imp.skippedSample.some((x) => x.reasons.join('').includes('webView')));

    const site = imp.library.sites.find((s) => s.name === '自编测试声明式源');
    assert.strictEqual(site.driver, 'legado');

    const sr = await req(app.port, 'GET', `/api/discover/search?q=${encodeURIComponent('星海')}&siteId=${encodeURIComponent(site.id)}`);
    assert.strictEqual(sr.results.length, 1);
    assert.strictEqual(sr.results[0].title, '星海示例传');
    assert.strictEqual(sr.results[0].author, '自编测试');
    assert.strictEqual(sr.results[0].canPullChapters, true);

    const searchOnly = { ...bundle[0], bookSourceName: '自编测试仅搜索源',
      ruleContent: { content: '@js:result' } };
    const partial = await req(app.port, 'POST', '/api/sites/import-json', {
      json: JSON.stringify([searchOnly, bundle[1], bundle[2]]), allowSearchOnly: true,
    });
    assert.strictEqual(partial.added, 1);
    assert.strictEqual(partial.searchOnlyCount, 1);
    assert.strictEqual(partial.skippedCount, 2);
    const partialSite = partial.library.sites.find((s) => s.name === searchOnly.bookSourceName);
    const partialSearch = await req(app.port, 'GET', `/api/discover/search?q=星海&siteId=${encodeURIComponent(partialSite.id)}`);
    assert.strictEqual(partialSearch.results[0].url, baseUrl + '/book/101');
    assert.strictEqual(partialSearch.results[0].canPullChapters, false);

    const toc = await req(app.port, 'GET', `/api/discover/toc?siteId=${encodeURIComponent(site.id)}&bookUrl=${encodeURIComponent(sr.results[0].url)}`);
    assert.strictEqual(toc.chapters.length, 2);

    const ch1 = await req(app.port, 'GET', `/api/discover/chapter?siteId=${encodeURIComponent(site.id)}&chapterUrl=${encodeURIComponent(toc.chapters[0].url)}`);
    assert.strictEqual(ch1.text, '第一段文字——测试…\n\n第二段文字。');
    assert.ok(!ch1.text.includes('&emsp;'));
    assert.ok(!ch1.text.includes('去广告标记'));

    const picked = await req(app.port, 'POST', '/api/discover/pick', {
      sourceId: site.id,
      sourceName: site.name,
      sourceKind: site.kind,
      title: sr.results[0].title,
      author: sr.results[0].author,
      status: sr.results[0].status,
      tags: sr.results[0].tags,
      summary: sr.results[0].summary,
      url: sr.results[0].url,
      pullChapters: true,
      maxChapters: 50,
    });
    assert.strictEqual(picked.downloaded, true);
    assert.strictEqual(picked.chapterStats.fetched, 2);
    assert.strictEqual(picked.book.file, 'books/星海示例传 - 自编测试.txt');

    // 验证合并后的 TXT 可以直接用内置阅读器按章打开
    const binfo = await req(app.port, 'GET', '/api/book/info?key=' + encodeURIComponent(picked.book.id));
    assert.ok(binfo.units.some((u) => u.title === '第一章 启程'));
    assert.ok(binfo.units.some((u) => u.title === '第二章 星河'));

    // 3. 测试从远程包裹 JSON 链接（{code,data:{list:[...]}} + Legado 2.0 扁平字段 + 可选字段安全剥离）导入
    const urlImp = await req(app.port, 'POST', '/api/sites/import-json', { url: `${baseUrl}/bundle.json` });
    assert.strictEqual(urlImp.added, 2);
    assert.strictEqual(urlImp.skippedCount, 1);
    const sRemote = urlImp.library.sites.find((s) => s.name === '远程链接自编源');
    assert.ok(sRemote);
    assert.strictEqual(sRemote.rule.ruleSearch.coverUrl, undefined); // 含脚本的可选字段已安全剥离
    const sV2 = urlImp.library.sites.find((s) => s.name === 'Legado2扁平测试源');
    assert.ok(sV2 && sV2.rule.ruleToc && sV2.rule.ruleContent);

    // 远程返回 HTML 网页时给出明确提示
    await assert.rejects(req(app.port, 'POST', '/api/sites/import-json', { url: `${baseUrl}/html-page` }), /网页（HTML）/);

    // 把 URL 直接填在 json 字段里也能自动识别
    const urlImp2 = await req(app.port, 'POST', '/api/sites/import-json', { json: `${baseUrl}/bundle.json` });
    assert.strictEqual(urlImp2.updated, 2);

    // 站点返回 HTTP 502 时，搜索状态应明确报错而非静默返回 0 本
    const errSite = await req(app.port, 'POST', '/api/sites/import-json', {
      json: JSON.stringify([{ bookSourceName: '故障测试源', bookSourceUrl: baseUrl, searchUrl: '/err502?q={{key}}', ruleSearch: { bookList: 'div.a', name: 'a@text', bookUrl: 'a@href' } }]),
    });
    const s502 = errSite.library.sites.find((s) => s.name === '故障测试源');
    const sr502 = await req(app.port, 'GET', `/api/discover/search?q=x&siteId=${encodeURIComponent(s502.id)}`);
    assert.strictEqual(sr502.statuses[0].ok, false);
    assert.match(sr502.statuses[0].error, /HTTP 502/);

    const cleared = await req(app.port, 'POST', '/api/sites/clear', { driver: 'legado' });
    assert.ok(cleared.removed >= 3);
    assert.ok(!cleared.library.sites.some((s) => s.driver === 'legado'));
  } finally {
    mockServer.close();
  }
});

test('书源脚本沙盒安全：禁止逃逸、超时终止与内网 SSRF 防护', () => {
  const { runScript, isPrivateHost, aesCipher } = require('../app/lib/script-sandbox');
  const sources = require('../app/lib/sources');

  // 基础隔离：不暴露 Node 宿主全局
  assert.strictEqual(runScript('typeof process + "," + typeof require + "," + typeof global'), 'undefined,undefined,undefined');

  // 阻断各种原型链逃逸（宿主 Function / eval / 宿主 Error / 宿主 API .constructor）
  const escapes = [
    'eval("1+1")',
    'new Function("return 1")()',
    'this.constructor.constructor("return process")()',
    'Object.constructor.constructor("return process")()',
    'java.md5Encode.constructor("return process")()',
    'source.getKey.constructor("return process")()',
    'try { java.ajax("http://127.0.0.1/"); } catch (e) { e.constructor.constructor("return process")(); }',
  ];
  for (const payload of escapes) {
    assert.throws(() => runScript(payload), /disallowed|EvalError|TypeError|安全限制/);
  }

  // 死循环硬超时（含返回值恶意 getter 死循环）
  assert.throws(() => runScript('while (true) {}', { timeoutMs: 120 }), /timed out/i);
  assert.throws(() => runScript('({ get x() { while (true) {} } })', { timeoutMs: 150 }), /timed out/i);

  // SSRF 校验：覆盖本机 / 私有网段 / IPv6 / IPv4-mapped IPv6
  for (const h of ['localhost', 'a.localhost', '127.0.0.1', '10.0.0.5', '172.16.1.1', '192.168.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1']) {
    assert.strictEqual(isPrivateHost(h), true, `${h} 应被识别为内网/本机`);
  }
  assert.strictEqual(isPrivateHost('example.com'), false);
  assert.throws(() => runScript('java.ajax("http://127.0.0.1:17890/api/ping")'), /安全限制/);
  assert.throws(() => runScript('java.ajax("file:///C:/Windows/win.ini")'), /http\/https/);

  // 工具 API 与单次请求配额上限
  const vars = new Map();
  assert.strictEqual(runScript('java.put("k", "v"); java.get("k")', { vars }), 'v');
  assert.strictEqual(runScript('java.encodeURI("天官赐福", "gbk")', { encodeGbk: sources.encodeGbkPercent }), '%CC%EC%B9%D9%B4%CD%B8%A3');
  assert.strictEqual(runScript('java.base64Decode(java.base64Encode("你好世界"))'), '你好世界');
  assert.strictEqual(runScript('java.md5Encode("abc")'), '900150983cd24fb0d6963f7d28e17f72');
  const enc = aesCipher(true, '密文正文测试', '1234567890123456', 'AES/CBC/PKCS5Padding', 'abcdef1234567890');
  assert.strictEqual(
    runScript('java.aesDecodeToString(result, "1234567890123456", "AES/CBC/PKCS5Padding", "abcdef1234567890")', { result: enc }),
    '密文正文测试'
  );
  const aesRes = runScript('var c = java.createSymmetricCrypto("AES/CBC/PKCS5Padding", "1234567890123456", "abcdef1234567890"); c.decryptStr(c.encryptBase64("对称加密"))');
  assert.strictEqual(aesRes, '对称加密');

  // java.getCookie / cookie.getKey / Set-Cookie 自动同步 / java.post(.body 与字符串强转)
  const cookieMap = new Map();
  const ckHttp = ({ url, method }) => ({
    text: JSON.stringify({ ok: true, method, url }),
    url,
    status: 200,
    headers: { 'content-type': 'application/json' },
    setCookies: ['sid=abc123; Path=/', 'tk=xyz999; HttpOnly'],
  });
  const ckOut = runScript(
    'var r = java.post("https://ck.example.com/login", "a=1", {}); java.getCookie("https://ck.example.com", "sid") + "|" + cookie.getKey("https://ck.example.com", "tk") + "|" + JSON.parse(r).method + "|" + JSON.parse(r.body()).ok',
    { syncHttp: ckHttp, cookieMap }
  );
  assert.strictEqual(ckOut, 'abc123|xyz999|POST|true');
  assert.strictEqual(runScript('java.getCookie("https://ck.example.com/other", "sid")', { cookieMap }), 'abc123');
  assert.strictEqual(runScript('java.htmlFormat("<p>第一行</p><br><span>第二行</span>")'), '第一行\n第二行');
  assert.strictEqual(runScript('java.hexDecodeToString(java.hexEncodeToString("星光"))'), '星光');
  assert.throws(() => runScript('java.getCookie.constructor("return process")()'), /disallowed|EvalError|TypeError/);

  // Jsoup getElement / Elements.size / .get / .remove 与 JSONPath 过滤谓词
  const legadoMod = require('../app/lib/legado');
  const htmlDoc = { isJson: false, baseUrl: 'https://h.example.com', node: legadoMod.parseHtml('<div id="c"><p class="dp">正<i>杂音</i>文一</p><p class="dp">正文二</p></div>') };
  const jsoupOut = runScript(
    'var e = java.getElement("id.c"); var ps = e.select("p.dp"); var out = []; for (var i = 0; i < ps.size(); i++) { var p = ps.get(i); p.select("i").remove(); out.push(p.text().trim()); } out.join("|");',
    {
      initialCtx: htmlDoc,
      evalRuleElements: (c, r) => legadoMod.evalElements(c, r),
    }
  );
  assert.strictEqual(jsoupOut, '正文一|正文二');

  // JSONPath 过滤谓词 & 递归下降 & 倒序前缀 & Jsoup 自匹配
  const fpCtx = { isJson: true, data: { portions: [{ title: '卷一', leafNode: false }, { title: '第一章', leafNode: true }, { title: '第二章', leafNode: true }] } };
  const leaves = legadoMod.evalElements(fpCtx, '$.portions[?(@.leafNode == true)]');
  assert.deepStrictEqual(leaves.map((x) => x.data.title), ['第一章', '第二章']);
  const revLeaves = legadoMod.evalElements(fpCtx, '-$.portions[?(@.leafNode == true)]');
  assert.deepStrictEqual(revLeaves.map((x) => x.data.title), ['第二章', '第一章']);
  const selfNode = legadoMod.evalElements({ isJson: false, baseUrl: 'https://a.example.com', node: legadoMod.parseHtml('<a href="/b/1">自匹配书名</a>') }, 'tag.a');
  assert.strictEqual(legadoMod.evalString(selfNode[0], 'tag.a@text'), '自匹配书名');

  const ajaxBudget = { count: 0 };
  const mockHttp = ({ url }) => `ok:${url}`;
  assert.strictEqual(
    runScript('for (var i = 1; i <= 12; i++) java.ajax("https://a.example.com/" + i); "done"', { syncHttp: mockHttp, ajaxBudget }),
    'done'
  );
  assert.throws(
    () => runScript('java.ajax("https://a.example.com/13")', { syncHttp: mockHttp, ajaxBudget }),
    /最多允许/
  );
});

test('Legado 书源脚本开关：默认关闭、开启后端到端执行与关闭后运行时拒执', async () => {
  const http = require('http');
  const crypto = require('crypto');
  const { aesCipher } = require('../app/lib/script-sandbox');

  const aesKey = '1234567890123456';
  const aesIv = 'abcdef1234567890';
  const ch1B64 = Buffer.from('&emsp;&emsp;第一章正文（Base64 脚本解码成功）。\n&emsp;&emsp;第二段内容&hellip;', 'utf8').toString('base64');
  const ch2Aes = aesCipher(true, '第二章正文（AES 脚本解密成功）。', aesKey, 'AES/CBC/PKCS5Padding', aesIv);

  const mockServer = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    if (u.pathname === '/api/search') {
      const q = u.searchParams.get('q') || '';
      const sign = u.searchParams.get('sign') || '';
      const expected = crypto.createHash('md5').update(q, 'utf8').digest('hex').slice(8, 24);
      if (sign !== expected || mreq.headers['x-source-token'] !== 'nr-token-ok') {
        mres.writeHead(400, { 'Content-Type': 'application/json' });
        mres.end(JSON.stringify({ error: 'bad sign or header' }));
        return;
      }
      mres.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      mres.end(JSON.stringify({
        data: {
          items: [
            { id: '77', rawTitle: '【测试】星光脚本传', author: '沙盒作者' },
          ],
        },
      }));
      return;
    }
    if (u.pathname === '/book-js/77') {
      mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      // 故意倒序输出目录，验证 @js:result.reverse()
      mres.end(`<ul class="chs">
        <li><a href="/ch-js/2">第二章 密文解密</a></li>
        <li><a href="/ch-js/1">第一章 沙盒初启</a></li>
      </ul>`);
      return;
    }
    if (u.pathname === '/ch-js/1') {
      mres.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      mres.end(JSON.stringify({ mode: 'b64', payload: ch1B64 }));
      return;
    }
    if (u.pathname === '/ch-js/2') {
      mres.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      mres.end(JSON.stringify({ mode: 'aes', payload: ch2Aes }));
      return;
    }
    mres.writeHead(404);
    mres.end('not found');
  });

  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockServer.address().port}`;
  try {
    const libDir = copySample('legado-js-lib');
    const dataDir = freshDir('legado-js-data');
    const app = await startApp(dataDir, libDir);

    // 1. 开关默认必须关闭
    const st0 = await req(app.port, 'GET', '/api/state');
    assert.strictEqual(st0.settings.enableSourceScripts, false);

    const scriptSource = {
      bookSourceName: '自编脚本书源',
      bookSourceUrl: baseUrl,
      header: '<js>JSON.stringify({"X-Source-Token": "nr-token-ok"})</js>',
      searchUrl: '<js>baseUrl + "/api/search?q=" + encodeURIComponent(key) + "&sign=" + java.md5Encode16(key)</js>',
      ruleSearch: {
        bookList: '$.data.items',
        name: '$.rawTitle@js:java.put("bid", java.getString("$.id")); result.replace(/^【测试】/, "")',
        author: '$.author',
        bookUrl: '@js:"/book-js/" + java.get("bid")',
        coverUrl: '@js:book.origin + "/cov/" + java.get("bid") + ".jpg"',
      },
      ruleToc: {
        chapterList: 'ul.chs li@js:result.reverse()',
        chapterName: 'a@text',
        chapterUrl: 'a@href',
      },
      ruleContent: {
        content: `<js>var j = JSON.parse(result); j.mode === "b64" ? java.base64Decode(j.payload) : java.aesDecodeToString(j.payload, "${aesKey}", "AES/CBC/PKCS5Padding", "${aesIv}");</js>`,
      },
    };
    const webViewSource = {
      bookSourceName: 'WebView反爬源',
      bookSourceUrl: 'https://wv2.example.com',
      searchUrl: '/s?q={{key}},{"webView":true}',
      ruleSearch: { bookList: 'div', name: 'a@text' },
    };

    // 2. 默认关闭时，导入脚本源被跳过
    const impOff = await req(app.port, 'POST', '/api/sites/import-json', { json: JSON.stringify([scriptSource, webViewSource]) });
    assert.strictEqual(impOff.added, 0);
    assert.strictEqual(impOff.skippedCount, 2);

    // 3. 开启本地脚本开关（写入 dataDir，不污染书库目录）
    const setOn = await req(app.port, 'POST', '/api/settings', { enableSourceScripts: true });
    assert.strictEqual(setOn.settings.enableSourceScripts, true);
    assert.ok(!fs.existsSync(path.join(libDir, 'settings.json')));

    // 开启后允许导入脚本源，但仍坚决拒绝 webView 源
    const impOn = await req(app.port, 'POST', '/api/sites/import-json', { json: JSON.stringify([scriptSource, webViewSource]) });
    assert.strictEqual(impOn.added, 1);
    assert.strictEqual(impOn.scriptSourceCount, 1);
    assert.strictEqual(impOn.skippedCount, 1);
    const site = impOn.library.sites.find((s) => s.name === '自编脚本书源');
    assert.strictEqual(site.hasScript, true);

    // 4. 端到端搜书 + 目录反转 + 章节解密 + 合并存 UTF-8 TXT
    const sr = await req(app.port, 'GET', `/api/discover/search?q=${encodeURIComponent('星光')}&siteId=${encodeURIComponent(site.id)}`);
    assert.strictEqual(sr.results.length, 1);
    assert.strictEqual(sr.results[0].title, '星光脚本传');
    assert.strictEqual(sr.results[0].url, `${baseUrl}/book-js/77`);
    assert.strictEqual(sr.results[0].coverUrl, `${baseUrl}/cov/77.jpg`);
    assert.strictEqual(sr.results[0].canPullChapters, true);

    const toc = await req(app.port, 'GET', `/api/discover/toc?siteId=${encodeURIComponent(site.id)}&bookUrl=${encodeURIComponent(sr.results[0].url)}`);
    assert.deepStrictEqual(toc.chapters.map((c) => c.title), ['第一章 沙盒初启', '第二章 密文解密']);

    const ch1 = await req(app.port, 'GET', `/api/discover/chapter?siteId=${encodeURIComponent(site.id)}&chapterUrl=${encodeURIComponent(toc.chapters[0].url)}`);
    assert.strictEqual(ch1.text, '第一章正文（Base64 脚本解码成功）。\n\n第二段内容…');
    assert.ok(!ch1.text.includes('&emsp;'));
    const ch2 = await req(app.port, 'GET', `/api/discover/chapter?siteId=${encodeURIComponent(site.id)}&chapterUrl=${encodeURIComponent(toc.chapters[1].url)}`);
    assert.ok(ch2.text.includes('AES 脚本解密成功'));

    const picked = await req(app.port, 'POST', '/api/discover/pick', {
      sourceId: site.id,
      sourceName: site.name,
      sourceKind: site.kind,
      title: sr.results[0].title,
      author: sr.results[0].author,
      url: sr.results[0].url,
      pullChapters: true,
      maxChapters: 20,
    });
    assert.strictEqual(picked.downloaded, true);
    assert.strictEqual(picked.chapterStats.fetched, 2);
    const savedTxt = fs.readFileSync(path.join(libDir, picked.book.file), 'utf8');
    assert.ok(savedTxt.includes('Base64 脚本解码成功'));
    assert.ok(savedTxt.includes('AES 脚本解密成功'));

    // 5. 关闭开关后，即使 sites.json 中已有该脚本书源（例如从 Git 拉取而来），运行时必须立即拒绝执行
    await req(app.port, 'POST', '/api/settings', { enableSourceScripts: false });
    const srBlocked = await req(app.port, 'GET', `/api/discover/search?q=${encodeURIComponent('星光')}&siteId=${encodeURIComponent(site.id)}`);
    assert.strictEqual(srBlocked.results.length, 0);
    assert.strictEqual(srBlocked.statuses[0].ok, false);
    assert.match(srBlocked.statuses[0].error, /脚本开关已关闭/);
    await assert.rejects(
      req(app.port, 'GET', `/api/discover/toc?siteId=${encodeURIComponent(site.id)}&bookUrl=${encodeURIComponent(sr.results[0].url)}`),
      /脚本开关已关闭/
    );
    await assert.rejects(
      req(app.port, 'GET', `/api/discover/chapter?siteId=${encodeURIComponent(site.id)}&chapterUrl=${encodeURIComponent(toc.chapters[0].url)}`),
      /脚本开关已关闭/
    );
  } finally {
    mockServer.close();
  }
});

test('Legado 封面/简介详情补全、发现分类排行（exploreUrl）与封面代理 SSRF 防护', async () => {
  const http = require('http');

  const mockServer = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (u.pathname === '/rank/hot/1' || u.pathname === '/rank/hot/2') {
      const p = u.pathname.endsWith('/2') ? '2' : '1';
      mres.end(`<div class="rank">
        <div class="item">
          <a class="tit" href="/book/88">星辰榜首第${p}页</a>
          <span class="au">榜首作者</span>
          <img class="cv" src="https://img.example.com/c${p}.jpg"/>
          <p class="desc">简介：第${p}页推荐简介内容。</p>
          <span class="last">第100章 大结局</span>
        </div>
      </div>`);
    } else if (u.pathname === '/book/88') {
      mres.end(`<div class="detail">
        <h1>星辰榜首</h1>
        <span class="author">作者：榜首作者</span>
        <img class="big-cover" src="https://img.example.com/big88.jpg"/>
        <div class="intro">来自详情页的完整长简介，包含世界观与主线。</div>
        <span class="kind">奇幻,完结</span>
      </div>`);
    } else {
      mres.end('ok');
    }
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockServer.address().port}`;
  try {
    const libDir = copySample('explore-lib');
    const dataDir = freshDir('explore-data');
    const app = await startApp(dataDir, libDir);

    const src = {
      bookSourceName: '自编发现源',
      bookSourceUrl: baseUrl,
      searchUrl: '/search?q={{key}}',
      exploreUrl: '——排行榜——::\n热销榜::/rank/hot/{{page}}\n玄幻分类::/sort/1/{{page}}',
      ruleSearch: { bookList: 'div.rank div.item', name: 'a.tit@text', author: 'span.au@text', bookUrl: 'a.tit@href', coverUrl: 'img.cv@src', intro: 'p.desc@text', lastChapter: 'span.last@text' },
      ruleBookInfo: { name: 'h1@text', author: 'span.author@text', coverUrl: 'img.big-cover@src', intro: 'div.intro@text', kind: 'span.kind@text' },
    };

    // 纯声明式 exploreUrl 在脚本关闭时也应保留并可用
    const imp = await req(app.port, 'POST', '/api/sites/import-json', { json: JSON.stringify([src]) });
    assert.strictEqual(imp.added, 1);
    const site = imp.library.sites.find((s) => s.name === '自编发现源');
    assert.ok(site.rule.exploreUrl);

    // 解析分类与分组
    const catsRes = await req(app.port, 'GET', `/api/discover/explore-cats?siteId=${encodeURIComponent(site.id)}`);
    assert.strictEqual(catsRes.categories.length, 3);
    assert.strictEqual(catsRes.categories[0].isGroup, true);
    assert.strictEqual(catsRes.categories[1].title, '热销榜');

    // 拉取第 1 页与第 2 页发现书单（带封面、简介、最新章）
    const p1 = await req(app.port, 'GET', `/api/discover/explore?siteId=${encodeURIComponent(site.id)}&url=${encodeURIComponent(catsRes.categories[1].url)}&page=1`);
    assert.strictEqual(p1.results.length, 1);
    assert.strictEqual(p1.hasMore, true);
    assert.strictEqual(p1.results[0].title, '星辰榜首第1页');
    assert.strictEqual(p1.results[0].coverUrl, 'https://img.example.com/c1.jpg');
    assert.strictEqual(p1.results[0].summary, '第1页推荐简介内容。');
    assert.strictEqual(p1.results[0].lastChapter, '第100章 大结局');

    const p2 = await req(app.port, 'GET', `/api/discover/explore?siteId=${encodeURIComponent(site.id)}&url=${encodeURIComponent(catsRes.categories[1].url)}&page=2`);
    assert.strictEqual(p2.page, 2);
    assert.strictEqual(p2.results[0].title, '星辰榜首第2页');

    // 书籍详情补全封面与完整简介
    const infoRes = await req(app.port, 'GET', `/api/discover/info?siteId=${encodeURIComponent(site.id)}&bookUrl=${encodeURIComponent(p1.results[0].url)}`);
    assert.strictEqual(infoRes.info.coverUrl, 'https://img.example.com/big88.jpg');
    assert.ok(infoRes.info.summary.includes('来自详情页的完整长简介'));
    assert.strictEqual(infoRes.info.status, '完结');

    // 加入书库应持久化 coverUrl 到 catalog JSON
    const picked = await req(app.port, 'POST', '/api/discover/pick', {
      sourceId: site.id,
      sourceName: site.name,
      title: '星辰榜首',
      author: '榜首作者',
      summary: infoRes.info.summary,
      coverUrl: infoRes.info.coverUrl,
      url: p1.results[0].url,
    });
    assert.strictEqual(picked.book.coverUrl, 'https://img.example.com/big88.jpg');

    // 封面代理 SSRF 防护：禁止代理本机/内网地址
    await assert.rejects(req(app.port, 'GET', `/api/cover?url=${encodeURIComponent('http://127.0.0.1:17890/api/ping')}`), /安全限制/);
  } finally {
    mockServer.close();
  }
});

test('挑书仅加入书架，书架支持在线阅读、缓存复用、下载 TXT 与文件导出', async () => {
  const http = require('http');
  const hits = { ch1: 0, ch2: 0 };
  const mockServer = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (u.pathname === '/search') {
      mres.end(`<div class="list"><div class="bk">
        <a class="name" href="/book/88">云港夜航</a>
        <span class="author">夜航测试</span>
        <img class="cv" src="https://img.example.com/yh88.jpg">
        <p class="intro">先加书架，再在书架里在线看或下载 TXT。</p>
      </div></div>`);
    } else if (u.pathname === '/book/88') {
      mres.end(`<ul id="toc"><li><a href="/ch/1">第一章 雾笛</a></li><li><a href="/ch/2">第二章 灯塔</a></li></ul>`);
    } else if (u.pathname === '/ch/1') {
      hits.ch1++;
      mres.end(`<div id="content"><p>&emsp;&emsp;第一章在线正文。</p><p>雾笛响起。</p></div>`);
    } else if (u.pathname === '/ch/2') {
      hits.ch2++;
      mres.end(`<div id="content"><p>第二章在线正文内容。</p></div>`);
    } else {
      mres.end('not found');
    }
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockServer.address().port}`;
  try {
    const libDir = copySample('shelf-online-lib');
    const dataDir = freshDir('shelf-online-data');
    const app = await startApp(dataDir, libDir);

    const src = {
      bookSourceName: '自编书架在线源',
      bookSourceUrl: baseUrl,
      searchUrl: '/search?q={{key}}',
      ruleSearch: { bookList: 'div.list div.bk', name: 'a.name@text', author: 'span.author@text', bookUrl: 'a.name@href', coverUrl: 'img.cv@src', intro: 'p.intro@text' },
      ruleToc: { chapterList: 'id.toc@tag.li', chapterName: 'tag.a@text', chapterUrl: 'tag.a@href' },
      ruleContent: { content: 'id.content@text' },
    };
    const imp = await req(app.port, 'POST', '/api/sites/import-json', { json: JSON.stringify([src]) });
    assert.strictEqual(imp.added, 1);
    const site = imp.library.sites.find((s) => s.name === '自编书架在线源');

    // 1. 挑书页仅加入书架（不拉取文件）
    const sr = await req(app.port, 'GET', `/api/discover/search?q=云港&siteId=${encodeURIComponent(site.id)}`);
    assert.strictEqual(sr.results.length, 1);
    const item = sr.results[0];
    const picked = await req(app.port, 'POST', '/api/discover/pick', {
      sourceId: item.sourceId,
      sourceName: item.sourceName,
      title: item.title,
      author: item.author,
      summary: item.summary,
      coverUrl: item.coverUrl,
      url: item.url,
    });
    assert.strictEqual(picked.downloaded, false);
    assert.strictEqual(picked.book.file, undefined);
    assert.strictEqual(picked.book.canReadOnline, true);
    assert.strictEqual(picked.book.onlineSourceId, site.id);
    assert.strictEqual(picked.book.sources[0].sourceId, site.id);

    // 2. 在书目编辑中不传 sourceId 仅传 url，应保留原有 sourceId 绑定
    const saved = await req(app.port, 'POST', '/api/book/save', {
      id: picked.book.id,
      title: picked.book.title,
      author: picked.book.author,
      sources: [{ platform: item.sourceName, url: item.url }],
      notes: '补充备注',
    });
    assert.strictEqual(saved.book.sources[0].sourceId, site.id);
    assert.strictEqual(saved.book.canReadOnline, true);

    // 3. 在线打开阅读目录：缓存仅写入 dataDir，绝不写入书库目录
    const infoOnline = await req(app.port, 'GET', `/api/book/info?key=${encodeURIComponent(picked.book.id)}`);
    assert.strictEqual(infoOnline.format, 'online');
    assert.strictEqual(infoOnline.units.length, 2);
    assert.strictEqual(infoOnline.units[0].title, '第一章 雾笛');
    const cacheDir = path.join(dataDir, 'cache', 'online');
    assert.ok(fs.existsSync(cacheDir));
    assert.ok(!fs.existsSync(path.join(libDir, 'cache')));

    // 4. 在线加载第 1 章：首次走网络，第二次走本机缓存
    const c1a = await req(app.port, 'GET', `/api/book/online-chapter?key=${encodeURIComponent(picked.book.id)}&i=0`);
    assert.strictEqual(c1a.cached, false);
    assert.deepStrictEqual(c1a.paragraphs, ['第一章在线正文。', '雾笛响起。']);
    assert.strictEqual(hits.ch1, 1);

    const c1b = await req(app.port, 'GET', `/api/book/online-chapter?key=${encodeURIComponent(picked.book.id)}&i=0`);
    assert.strictEqual(c1b.cached, true);
    assert.strictEqual(hits.ch1, 1);

    // 保存阅读进度（按 book.id）
    await req(app.port, 'POST', '/api/progress', {
      key: picked.book.id, unit: 1, ratio: 0.4, title: '第二章 灯塔', percent: 70,
    });

    // 5. 在书架下载 TXT 到书库：应复用已缓存的第 1 章（hits.ch1 仍为 1），仅拉取第 2 章
    const pulled = await req(app.port, 'POST', '/api/book/pull-txt', {
      id: picked.book.id,
      sourceId: site.id,
      maxChapters: 100,
    });
    assert.strictEqual(pulled.downloaded, true);
    assert.strictEqual(pulled.chapterStats.total, 2);
    assert.strictEqual(pulled.chapterStats.fetched, 2);
    assert.strictEqual(hits.ch1, 1);
    assert.strictEqual(hits.ch2, 1);
    assert.ok(pulled.book.file && pulled.book.file.endsWith('.txt'));

    // 下载 TXT 后改为本地阅读，且进度依然按 book.id 完整保留
    const infoTxt = await req(app.port, 'GET', `/api/book/info?key=${encodeURIComponent(picked.book.id)}`);
    assert.strictEqual(infoTxt.format, 'txt');
    assert.ok(infoTxt.units.some((u) => u.title === '第一章 雾笛'));
    assert.ok(infoTxt.units.some((u) => u.title === '第二章 灯塔'));
    assert.strictEqual(infoTxt.progress.title, '第二章 灯塔');

    // 6. 导出本地 TXT 文件
    const dlRes = await new Promise((resolve, reject) => {
      const reqStream = Readable.from([]);
      Object.assign(reqStream, { method: 'GET', url: `/api/book/download?key=${encodeURIComponent(picked.book.id)}`, headers: { host: `127.0.0.1:${PORT}` } });
      const res = {
        headersSent: false, statusCode: 200, headers: {},
        writeHead(status, h) { this.statusCode = status; this.headers = h; this.headersSent = true; },
        end(buf) { resolve({ status: this.statusCode, headers: this.headers, body: (buf || Buffer.alloc(0)).toString('utf8') }); },
      };
      app.app.handler(reqStream, res).catch(reject);
    });
    assert.strictEqual(dlRes.status, 200);
    assert.ok(String(dlRes.headers['Content-Type']).includes('text/plain'));
    assert.ok(String(dlRes.headers['Content-Disposition']).includes('attachment'));
    assert.ok(String(dlRes.headers['Content-Disposition']).includes("filename*=UTF-8''"));
    assert.ok(dlRes.body.includes('第二章在线正文内容。'));
  } finally {
    mockServer.close();
  }
});

test('书架删除：清理编目书目、本地正文、未编目文件、进度与在线缓存并校验路径边界', async () => {
  const libDir = copySample('delete-lib');
  const dataDir = freshDir('delete-data');
  const app = await startApp(dataDir, libDir);

  // 1. 删除仅在 catalog 中登记（无本地正文）的书目，同步清理 progress 与在线缓存
  const onlineSaved = await req(app.port, 'POST', '/api/book/save', {
    title: '在线待删书',
    author: '测试作者',
    sources: [{ platform: '示例站', url: 'https://example.com/book/999' }],
  });
  const onlineId = onlineSaved.book.id;
  const catFileOnline = path.join(libDir, onlineSaved.book.catalogPath);
  assert.ok(fs.existsSync(catFileOnline));

  await req(app.port, 'POST', '/api/progress', {
    key: onlineId, unit: 2, ratio: 0.5, title: '第三章', percent: 30,
  });
  const onlineCacheDir = path.join(dataDir, 'cache', 'online', onlineId);
  fs.mkdirSync(onlineCacheDir, { recursive: true });
  fs.writeFileSync(path.join(onlineCacheDir, 'toc.json'), '{}', 'utf8');

  const delOnline = await req(app.port, 'POST', '/api/book/delete', { id: onlineId, key: onlineId });
  assert.strictEqual(delOnline.deleted, true);
  assert.strictEqual(delOnline.fileDeleted, false);
  assert.ok(!fs.existsSync(catFileOnline));
  assert.ok(!fs.existsSync(onlineCacheDir));
  assert.strictEqual(delOnline.library.books.some((b) => b.key === onlineId), false);
  assert.strictEqual(delOnline.library.progress[onlineId], undefined);

  // 2. 删除已编目且带本地 TXT 的书目：必须同时删除 books/ 下独占正文，不能变成未编目幽灵书
  const imp = await req(app.port, 'POST', '/api/book/quick-import?filename=' + encodeURIComponent('可删小传 - 测试.txt'), Buffer.from('可删小传\n\n第一章 起\n正文内容。', 'utf8'));
  const localBook = imp.book;
  const localCatAbs = path.join(libDir, localBook.catalogPath);
  const localTxtAbs = path.join(libDir, localBook.file);
  assert.ok(fs.existsSync(localCatAbs));
  assert.ok(fs.existsSync(localTxtAbs));

  await req(app.port, 'POST', '/api/progress', {
    key: localBook.id, unit: 0, ratio: 0.2, title: '第一章 起', percent: 20,
  });

  const delLocal = await req(app.port, 'POST', '/api/book/delete', { id: localBook.id, key: localBook.id });
  assert.strictEqual(delLocal.deleted, true);
  assert.strictEqual(delLocal.fileDeleted, true);
  assert.ok(!fs.existsSync(localCatAbs));
  assert.ok(!fs.existsSync(localTxtAbs));
  assert.strictEqual(delLocal.library.books.some((b) => b.key === localBook.id || b.file === localBook.file), false);
  assert.strictEqual(delLocal.library.progress[localBook.id], undefined);

  // 3. 删除未编目本地正文（key: file:books/...）
  const rawRel = 'books/未编目待删.txt';
  const rawAbs = path.join(libDir, rawRel);
  fs.writeFileSync(rawAbs, '第一章 测试\n正文', 'utf8');
  await req(app.port, 'POST', '/api/progress', {
    key: 'file:' + rawRel, unit: 0, ratio: 0.1, title: '第一章 测试', percent: 10, file: rawRel,
  });
  const delUncat = await req(app.port, 'POST', '/api/book/delete', { key: 'file:' + rawRel });
  assert.strictEqual(delUncat.deleted, true);
  assert.strictEqual(delUncat.fileDeleted, true);
  assert.ok(!fs.existsSync(rawAbs));
  assert.strictEqual(delUncat.library.books.some((b) => b.key === 'file:' + rawRel), false);
  assert.strictEqual(delUncat.library.progress['file:' + rawRel], undefined);

  // 4. 路径越权与非正文扩展名拒绝
  await assert.rejects(req(app.port, 'POST', '/api/book/delete', { key: 'file:../library.json' }), /超出书库范围/);
  await assert.rejects(req(app.port, 'POST', '/api/book/delete', { key: 'file:library.json' }), /只能删除 books/);
  assert.ok(fs.existsSync(path.join(libDir, 'library.json')));
});

test('后台下载任务进度/取消、在线章节并发去重与 cachedIndices 缓存标记', async () => {
  const http = require('http');
  const hits = { ch1: 0, ch2: 0, ch3: 0 };
  let slowDelayMs = 0;

  const mockServer = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    const respond = (status, ct, body) => {
      mres.writeHead(status, { 'Content-Type': ct });
      mres.end(body);
    };
    if (u.pathname === '/book/91') {
      respond(200, 'text/html; charset=utf-8', '<ul id="toc"><li><a href="/ch/1">第一章 雾起</a></li><li><a href="/ch/2">第二章 夜航</a></li><li><a href="/ch/3">第三章 晨钟</a></li></ul>');
      return;
    }
    if (u.pathname === '/ch/1') {
      hits.ch1++;
      setTimeout(() => respond(200, 'text/html; charset=utf-8', '<div id="content"><p>第一章合并测试正文。</p></div>'), 60);
      return;
    }
    if (u.pathname === '/ch/2') {
      hits.ch2++;
      setTimeout(() => respond(200, 'text/html; charset=utf-8', '<div id="content"><p>第二章正文。</p></div>'), slowDelayMs);
      return;
    }
    if (u.pathname === '/ch/3') {
      hits.ch3++;
      setTimeout(() => respond(200, 'text/html; charset=utf-8', '<div id="content"><p>第三章正文。</p></div>'), slowDelayMs);
      return;
    }
    respond(404, 'text/plain', 'not found');
  });

  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockServer.address().port}`;
  try {
    const libDir = copySample('bg-dl-lib');
    const dataDir = freshDir('bg-dl-data');
    const app = await startApp(dataDir, libDir);

    const imp = await req(app.port, 'POST', '/api/sites/import-json', {
      json: JSON.stringify([{
        bookSourceName: '自编后台测试源',
        bookSourceUrl: baseUrl,
        searchUrl: '/search?q={{key}}',
        ruleSearch: { bookList: 'div', name: 'a@text' },
        ruleToc: { chapterList: 'id.toc@tag.li', chapterName: 'tag.a@text', chapterUrl: 'tag.a@href' },
        ruleContent: { content: 'id.content@text' },
      }]),
    });
    const site = imp.library.sites.find((s) => s.name === '自编后台测试源');

    const picked = await req(app.port, 'POST', '/api/discover/pick', {
      sourceId: site.id,
      sourceName: site.name,
      title: '后台进度测试',
      author: '测试君',
      url: `${baseUrl}/book/91`,
    });
    const bookId = picked.book.id;

    // 1. 初始 cachedIndices 为空
    const info0 = await req(app.port, 'GET', `/api/book/info?key=${encodeURIComponent(bookId)}`);
    assert.deepStrictEqual(info0.cachedIndices, []);

    // 2. 同一未缓存章节并发请求两次，上游仅命中一次（in-flight 去重）
    const [r1a, r1b] = await Promise.all([
      req(app.port, 'GET', `/api/book/online-chapter?key=${encodeURIComponent(bookId)}&i=0`),
      req(app.port, 'GET', `/api/book/online-chapter?key=${encodeURIComponent(bookId)}&i=0`),
    ]);
    assert.strictEqual(hits.ch1, 1);
    assert.deepStrictEqual(r1a.paragraphs, ['第一章合并测试正文。']);
    assert.deepStrictEqual(r1b.paragraphs, ['第一章合并测试正文。']);

    // cachedIndices 立即反映第 0 章已缓存
    const info1 = await req(app.port, 'GET', `/api/book/info?key=${encodeURIComponent(bookId)}`);
    assert.deepStrictEqual(info1.cachedIndices, [0]);

    // 3. 启动慢速下载后立即取消，验证状态转为 cancelled 且不写入本地文件
    slowDelayMs = 150;
    const cancelStart = await req(app.port, 'POST', '/api/book/pull-txt/start', { id: bookId, sourceId: site.id, maxChapters: 10 });
    assert.strictEqual(cancelStart.job.status, 'running');
    await req(app.port, 'POST', '/api/jobs/cancel', { id: cancelStart.job.id });
    let cancelledJob = null;
    for (let t = 0; t < 30; t++) {
      const jl = await req(app.port, 'GET', '/api/jobs');
      cancelledJob = jl.jobs.find((j) => j.id === cancelStart.job.id);
      if (cancelledJob && cancelledJob.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.strictEqual(cancelledJob.status, 'cancelled');
    const scanAfterCancel = await req(app.port, 'GET', '/api/library/scan');
    assert.strictEqual(scanAfterCancel.books.find((b) => b.id === bookId).file, undefined);

    // 4. 启动后台下载（不传 maxChapters 默认拉取全书）并等待完成，验证复用缓存与扫描更新
    slowDelayMs = 10;
    const st = await req(app.port, 'POST', '/api/book/pull-txt/start', { id: bookId, sourceId: site.id });
    assert.strictEqual(st.job.status, 'running');
    // 同一本书重复启动返回 alreadyRunning
    const dup = await req(app.port, 'POST', '/api/book/pull-txt/start', { id: bookId, sourceId: site.id });
    if (dup.job.status === 'running') {
      assert.strictEqual(dup.alreadyRunning, true);
      assert.strictEqual(dup.job.id, st.job.id);
    }

    let finalJob = null;
    for (let t = 0; t < 40; t++) {
      const jl = await req(app.port, 'GET', '/api/jobs');
      finalJob = jl.jobs.find((j) => j.id === st.job.id);
      if (finalJob && finalJob.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.strictEqual(finalJob.status, 'done');
    assert.strictEqual(finalJob.fetched, 3);
    assert.strictEqual(finalJob.truncated, false);
    assert.ok(finalJob.cached >= 1);
    assert.strictEqual(hits.ch1, 1);
    assert.ok(finalJob.file && finalJob.file.endsWith('.txt'));

    const scanDone = await req(app.port, 'GET', '/api/library/scan');
    const savedBook = scanDone.books.find((b) => b.id === bookId);
    assert.ok(savedBook.file && savedBook.fileExists);
    assert.ok(fs.existsSync(path.join(libDir, savedBook.file)));
    const catObj = JSON.parse(fs.readFileSync(path.join(libDir, savedBook.catalogPath), 'utf8'));
    assert.strictEqual(catObj.file, savedBook.file);

    // 完整下载后直接从本地 TXT 读取（无需网络缓存），且冗余在线缓存目录已自动清理
    const localInfo = await req(app.port, 'GET', `/api/book/info?key=${encodeURIComponent(bookId)}`);
    assert.strictEqual(localInfo.format, 'txt');
    assert.ok(localInfo.units.some((u) => u.title === '第三章 晨钟'));
    assert.strictEqual(fs.existsSync(path.join(dataDir, 'cache', 'online', bookId)), false);

    const dismissed = await req(app.port, 'POST', '/api/jobs/dismiss', {});
    assert.strictEqual(dismissed.jobs.length, 0);
  } finally {
    mockServer.close();
  }
});

test('书目完整元数据自动补全与本地封面保存、读取、替换及随书删除（无需本地正文）', async () => {
  const http = require('http');
  const mockServer = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (u.pathname === '/book/101') {
      mres.end(`<div class="detail">
        <h1>星港秘闻</h1>
        <span class="author">作者：星海测试</span>
        <img class="cv" src="https://img.example.com/cov101.png"/>
        <div class="intro">从详情页补全的完整简介，哪怕没有本地正文也必须存进 catalog。</div>
        <span class="kind">科幻,完结</span>
        <span class="words">188万字</span>
        <span class="last">第500章 终章</span>
      </div>`);
    } else {
      mres.end('ok');
    }
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockServer.address().port}`;
  try {
    const libDir = copySample('cover-meta-lib');
    const dataDir = freshDir('cover-meta-data');
    const app = await startApp(dataDir, libDir);

    const imp = await req(app.port, 'POST', '/api/sites/import-json', {
      json: JSON.stringify([{
        bookSourceName: '自编详情补全源',
        bookSourceUrl: baseUrl,
        searchUrl: '/search?q={{key}}',
        ruleSearch: { bookList: 'div', name: 'a@text' },
        ruleBookInfo: {
          name: 'h1@text',
          author: 'span.author@text',
          coverUrl: 'img.cv@src',
          intro: 'div.intro@text',
          kind: 'span.kind@text',
          wordCount: 'span.words@text',
          lastChapter: 'span.last@text',
        },
        ruleToc: { chapterList: 'ul li', chapterName: 'a@text', chapterUrl: 'a@href' },
        ruleContent: { content: 'div.c@text' },
      }]),
    });
    const site = imp.library.sites.find((s) => s.name === '自编详情补全源');

    // 1. 搜索结果仅传书名与详情链接（无本地正文），pick 时应自动补全并落盘完整 catalog/*.json
    const picked = await req(app.port, 'POST', '/api/discover/pick', {
      sourceId: site.id,
      sourceName: site.name,
      title: '星港秘闻',
      url: `${baseUrl}/book/101`,
    });
    const bk = picked.book;
    assert.strictEqual(bk.file, undefined);
    const catFile = path.join(libDir, bk.catalogPath);
    const cat = JSON.parse(fs.readFileSync(catFile, 'utf8'));
    assert.strictEqual(cat.title, '星港秘闻');
    assert.strictEqual(cat.author, '星海测试');
    assert.strictEqual(cat.status, '完结');
    assert.deepStrictEqual(cat.tags, ['科幻', '完结']);
    assert.strictEqual(cat.wordCount, '188万字');
    assert.strictEqual(cat.lastChapter, '第500章 终章');
    assert.ok(cat.summary.includes('哪怕没有本地正文也必须存进 catalog'));
    assert.strictEqual(cat.coverUrl, 'https://img.example.com/cov101.png');

    // 2. 保存本地封面到 covers/<id>.png（无本地正文也能保存），扫描和读取接口均可用
    const pngBuf = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
    const covRes = await req(app.port, 'POST', `/api/book/cover?id=${encodeURIComponent(bk.id)}`, pngBuf, { 'Content-Type': 'image/png' });
    assert.strictEqual(covRes.book.cover, `covers/${bk.id}.png`);
    assert.strictEqual(covRes.book.coverExists, true);
    const pngAbs = path.join(libDir, covRes.book.cover);
    assert.ok(fs.existsSync(pngAbs));
    assert.strictEqual(JSON.parse(fs.readFileSync(catFile, 'utf8')).cover, `covers/${bk.id}.png`);

    const gotCover = await req(app.port, 'GET', `/api/book/cover?key=${encodeURIComponent(bk.id)}`);
    assert.deepStrictEqual(gotCover, pngBuf);

    // 3. 更换为 JPEG 封面，自动清理旧 PNG 文件
    const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
    const covRes2 = await req(app.port, 'POST', `/api/book/cover?id=${encodeURIComponent(bk.id)}`, jpgBuf, { 'Content-Type': 'application/octet-stream' });
    assert.strictEqual(covRes2.book.cover, `covers/${bk.id}.jpg`);
    assert.ok(!fs.existsSync(pngAbs));
    const jpgAbs = path.join(libDir, covRes2.book.cover);
    assert.ok(fs.existsSync(jpgAbs));

    // 4. 删除书籍时同步删除 catalog 与 covers/<id>.jpg
    await req(app.port, 'POST', '/api/book/delete', { id: bk.id, key: bk.id });
    assert.ok(!fs.existsSync(catFile));
    assert.ok(!fs.existsSync(jpgAbs));
  } finally {
    mockServer.close();
  }
});

test('Legado 沙盒 textContent 兼容与损坏可选元数据规则容错', async () => {
  const http = require('http');
  const mockServer = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (u.pathname === '/book/202') {
      mres.end(`<div class="detail">
        <h1>容错测试传</h1>
        <span class="words">总共 520000 字</span>
        <ul id="toc"><li><a href="/ch/1">第一章 稳健运行</a></li></ul>
      </div>`);
    } else if (u.pathname === '/book/203') {
      mres.end(`<div class="detail">
        <h1>缺字数传</h1>
        <ul id="toc"><li><a href="/ch/1">第一章 依然可读</a></li></ul>
      </div>`);
    } else {
      mres.end('ok');
    }
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockServer.address().port}`;
  try {
    const libDir = copySample('safe-meta-lib');
    const dataDir = freshDir('safe-meta-data');
    const app = await startApp(dataDir, libDir);
    await req(app.port, 'POST', '/api/settings', { enableSourceScripts: true });

    const imp = await req(app.port, 'POST', '/api/sites/import-json', {
      json: JSON.stringify([{
        bookSourceName: '自编textContent容错源',
        bookSourceUrl: baseUrl,
        searchUrl: '/search?q={{key}}',
        ruleSearch: { bookList: 'div', name: 'a@text' },
        ruleBookInfo: {
          name: 'h1@text',
          wordCount: 'span.words@text@js:let num = result.textContent.match(/\\d+/)[0]; Math.round(parseInt(num)/10000)+"万字"',
        },
        ruleToc: { chapterList: 'id.toc@tag.li', chapterName: 'tag.a@text', chapterUrl: 'tag.a@href' },
        ruleContent: { content: 'div.c@text' },
      }]),
    });
    const site = imp.library.sites.find((s) => s.name === '自编textContent容错源');

    // 1. result.textContent.match(...) 正常兼容
    const p1 = await req(app.port, 'POST', '/api/discover/pick', {
      sourceId: site.id, sourceName: site.name, title: '容错测试传', url: `${baseUrl}/book/202`,
    });
    assert.strictEqual(p1.book.wordCount, '52万字');
    const info1 = await req(app.port, 'GET', `/api/book/info?key=${encodeURIComponent(p1.book.id)}`);
    assert.strictEqual(info1.units[0].title, '第一章 稳健运行');

    // 2. 当页面缺少 span.words 导致脚本 match() 返回 null 抛错时，依然能正常打开目录
    const p2 = await req(app.port, 'POST', '/api/discover/pick', {
      sourceId: site.id, sourceName: site.name, title: '缺字数传', url: `${baseUrl}/book/203`,
    });
    const info2 = await req(app.port, 'GET', `/api/book/info?key=${encodeURIComponent(p2.book.id)}`);
    assert.strictEqual(info2.units[0].title, '第一章 依然可读');
  } finally {
    mockServer.close();
  }
});

test('Legado 多页目录 nextTocUrl（:not）与多页章节 nextContentUrl（XPath）自动拼接与旧缓存升级', async () => {
  const http = require('http');
  const mockServer = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (u.pathname === '/book/301') {
      mres.end(`
        <div id="list"><a href="/ch/301_1">第一章 四页合璧</a></div>
        <div id="pages"><a class="gl" href="#">上一页</a><a class="gr" href="/book/301_p2">下一页</a></div>
      `);
    } else if (u.pathname === '/book/301_p2') {
      mres.end(`
        <div id="list"><a href="/ch/301_2">第二章 新的征程</a></div>
        <div id="pages"><a class="gl" href="/book/301">上一页</a><a class="gr" href="#">下一页</a></div>
      `);
    } else if (u.pathname === '/ch/301_1') {
      mres.end(`<div class="con"><p>第一页正文。</p></div>
        <div class="prenext"><span><a href="/book/301">上一章</a></span><span><a href="/ch/301_1_2">下一页</a></span></div>`);
    } else if (u.pathname === '/ch/301_1_2') {
      mres.end(`<div class="con"><p>第二页正文。</p></div>
        <div class="prenext"><span><a href="/ch/301_1">上一页</a></span><span><a href="/ch/301_1_3">下一页</a></span></div>`);
    } else if (u.pathname === '/ch/301_1_3') {
      mres.end(`<div class="con"><p>第三页正文。</p></div>
        <div class="prenext"><span><a href="/ch/301_1_2">上一页</a></span><span><a href="/ch/301_1_4">下一页</a></span></div>`);
    } else if (u.pathname === '/ch/301_1_4') {
      mres.end(`<div class="con"><p>第四页完结段。</p></div>
        <div class="prenext"><span><a href="/ch/301_1_3">上一页</a></span><span><a href="/ch/301_2">下一章</a></span></div>`);
    } else if (u.pathname === '/ch/301_2') {
      mres.end(`<div class="con"><p>第二章独立正文。</p></div>
        <div class="prenext"><span><a href="/ch/301_1_4">上一章</a></span><span><a href="/book/301">回目录</a></span></div>`);
    } else {
      mres.end('not found');
    }
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockServer.address().port}`;
  try {
    const libDir = copySample('paginate-lib');
    const dataDir = freshDir('paginate-data');
    const app = await startApp(dataDir, libDir);

    const imp = await req(app.port, 'POST', '/api/sites/import-json', {
      json: JSON.stringify([{
        bookSourceName: '自编分页源',
        bookSourceUrl: baseUrl,
        searchUrl: '/search?q={{key}}',
        ruleSearch: { bookList: 'div', name: 'a@text' },
        ruleToc: {
          chapterList: 'id.list@tag.a',
          chapterName: 'text',
          chapterUrl: 'href',
          nextTocUrl: "@css:#pages .gr:not([href='#'])@href",
        },
        ruleContent: {
          content: 'class.con.0@html',
          nextContentUrl: "//div[@class='prenext']/span/a[text()='下一页']/@href",
        },
      }]),
    });
    const site = imp.library.sites.find((s) => s.name === '自编分页源');
    const picked = await req(app.port, 'POST', '/api/discover/pick', {
      sourceId: site.id, sourceName: site.name, title: '分页合璧', url: `${baseUrl}/book/301`,
    });
    const bookId = picked.book.id;

    // 1. 多页目录应正确拼出 2 章
    const info = await req(app.port, 'GET', `/api/book/info?key=${encodeURIComponent(bookId)}`);
    assert.deepStrictEqual(info.units.map((u) => u.title), ['第一章 四页合璧', '第二章 新的征程']);

    // 2. 写入不含 v: 2 的旧版单页缓存，打开第一章应自动忽略旧缓存并拼出全部 4 页
    const crypto = require('crypto');
    const staleHash = crypto.createHash('sha1').update(`${baseUrl}/ch/301_1`).digest('hex').slice(0, 16);
    const cacheDir = path.join(dataDir, 'cache', 'online', bookId);
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, `ch-${staleHash}.json`), JSON.stringify({
      title: '第一章 四页合璧',
      url: `${baseUrl}/ch/301_1`,
      paragraphs: ['第一页正文。'],
    }), 'utf8');

    const infoWithStale = await req(app.port, 'GET', `/api/book/info?key=${encodeURIComponent(bookId)}`);
    assert.deepStrictEqual(infoWithStale.cachedIndices, []);

    const ch1Fresh = await req(app.port, 'GET', `/api/book/online-chapter?key=${encodeURIComponent(bookId)}&i=0`);
    assert.strictEqual(ch1Fresh.cached, false);
    assert.deepStrictEqual(ch1Fresh.paragraphs, ['第一页正文。', '第二页正文。', '第三页正文。', '第四页完结段。']);

    // 3. 升级为 v: 2 后第二次读取命中缓存
    const ch1Cached = await req(app.port, 'GET', `/api/book/online-chapter?key=${encodeURIComponent(bookId)}&i=0`);
    assert.strictEqual(ch1Cached.cached, true);
    assert.deepStrictEqual(ch1Cached.paragraphs, ['第一页正文。', '第二页正文。', '第三页正文。', '第四页完结段。']);

    // 4. 全本下载也包含全部 4 页内容
    const pulled = await req(app.port, 'POST', '/api/book/pull-txt', { id: bookId, sourceId: site.id });
    const txtContent = fs.readFileSync(path.join(libDir, pulled.book.file), 'utf8');
    assert.ok(txtContent.includes('第一页正文。'));
    assert.ok(txtContent.includes('第四页完结段。'));
    assert.ok(txtContent.includes('第二章独立正文。'));
  } finally {
    mockServer.close();
  }
});

test('VPS 远程模式：密码登录 Cookie 鉴权、限流、Host 白名单与本机操作禁用', async () => {
  const libDir = copySample('vps-lib');
  const dataDir = freshDir('vps-data');
  const app = createApp({
    dataDir,
    libraryPath: libDir,
    password: 'test-vps-secret-123',
    remoteMode: true,
    allowedHosts: 'novel.example.com,127.0.0.1',
    trustProxy: true,
  });

  const callRemote = (method, url, body, headers = {}) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const hdrs = {
      host: 'novel.example.com',
      'x-novelreader': '1',
      ...(data ? { 'content-type': 'application/json' } : {}),
    };
    for (const [k, v] of Object.entries(headers)) hdrs[k.toLowerCase()] = v;
    const reqStream = Readable.from(data ? [data] : []);
    Object.assign(reqStream, { method, url, headers: hdrs, socket: { remoteAddress: '10.0.0.1' } });
    return new Promise((resolve, reject) => {
      const res = {
        headersSent: false, statusCode: 200, headers: {},
        writeHead(status, h) { this.statusCode = status; this.headers = h; this.headersSent = true; },
        end(buf) {
          buf = buf || Buffer.alloc(0);
          const isJson = String(this.headers['Content-Type'] || '').includes('json');
          const out = isJson ? JSON.parse(buf.toString('utf8')) : buf;
          resolve({ status: this.statusCode, headers: this.headers, data: out });
        },
      };
      app.handler(reqStream, res).catch(reject);
    });
  };

  // 1. /api/ping 与 /api/auth/status 在未登录时可访问
  const ping = await callRemote('GET', '/api/ping');
  assert.strictEqual(ping.status, 200);
  assert.deepStrictEqual(ping.data, { app: 'novelreader', ok: true, remoteMode: true });

  const statusAnon = await callRemote('GET', '/api/auth/status');
  assert.strictEqual(statusAnon.status, 200);
  assert.deepStrictEqual(statusAnon.data, { authRequired: true, authenticated: false, remoteMode: true });

  // 2. 未登录访问受保护接口返回 401 且包含 authRequired
  const unauthState = await callRemote('GET', '/api/state');
  assert.strictEqual(unauthState.status, 401);
  assert.strictEqual(unauthState.data.authRequired, true);

  // 3. Host 白名单校验（禁止不在名单的 Host）
  const badHost = await callRemote('GET', '/api/auth/status', undefined, { Host: 'evil.example.net' });
  assert.strictEqual(badHost.status, 403);
  const okHostWithPort = await callRemote('GET', '/api/auth/status', undefined, { Host: '127.0.0.1:17890' });
  assert.strictEqual(okHostWithPort.status, 200);

  // 4. 错误密码 10 次触发单 IP 限流 (429)
  for (let i = 0; i < 10; i++) {
    const wrong = await callRemote('POST', '/api/auth/login', { password: 'wrong' }, { 'X-Forwarded-For': '203.0.113.5' });
    assert.strictEqual(wrong.status, 401);
  }
  const limited = await callRemote('POST', '/api/auth/login', { password: 'test-vps-secret-123' }, { 'X-Forwarded-For': '203.0.113.5' });
  assert.strictEqual(limited.status, 429);

  // 5. 换另一个 IP + HTTPS 反代头正确登录，签发 HttpOnly + Secure Cookie
  const okLogin = await callRemote(
    'POST',
    '/api/auth/login',
    { password: 'test-vps-secret-123' },
    { 'X-Forwarded-For': '203.0.113.9', 'X-Forwarded-Proto': 'https' }
  );
  assert.strictEqual(okLogin.status, 200);
  const setCookie = String(okLogin.headers['Set-Cookie'] || '');
  assert.ok(setCookie.includes('nr_session='));
  assert.ok(setCookie.includes('HttpOnly'));
  assert.ok(setCookie.includes('SameSite=Lax'));
  assert.ok(setCookie.includes('Secure'));
  assert.ok(fs.existsSync(path.join(dataDir, 'server-secret.key')));
  assert.ok(!fs.existsSync(path.join(libDir, 'server-secret.key')));

  const cookiePair = setCookie.split(';')[0];

  // 6. 携带 Cookie 可访问 /api/auth/status 与 /api/state
  const statusAuthed = await callRemote('GET', '/api/auth/status', undefined, { Cookie: cookiePair });
  assert.strictEqual(statusAuthed.status, 200);
  assert.strictEqual(statusAuthed.data.authenticated, true);

  const st = await callRemote('GET', '/api/state', undefined, { Cookie: cookiePair });
  assert.strictEqual(st.status, 200);
  assert.strictEqual(st.data.authRequired, true);
  assert.strictEqual(st.data.remoteMode, true);
  assert.strictEqual(st.data.library.books.length, 3);

  // 7. 服务端模式下禁用本机桌面操作
  for (const [m, u, b] of [
    ['POST', '/api/library/pick', {}],
    ['POST', '/api/library/reveal', {}],
    ['POST', '/api/open-url', { url: 'https://example.com' }],
    ['POST', '/api/app/shutdown', {}],
    ['POST', '/api/app/update/apply', {}],
  ]) {
    const blocked = await callRemote(m, u, b, { Cookie: cookiePair });
    assert.strictEqual(blocked.status, 403, `Expected 403 for ${m} ${u}`);
  }

  // 8. 退出登录清除 Cookie
  const logout = await callRemote('POST', '/api/auth/logout', {}, { Cookie: cookiePair });
  assert.strictEqual(logout.status, 200);
  assert.ok(String(logout.headers['Set-Cookie'] || '').includes('Max-Age=0'));

  const afterLogout = await callRemote('GET', '/api/state');
  assert.strictEqual(afterLogout.status, 401);
});

test('安装版内部更新：GitHub Releases 版本检查、SHA-256 防篡改校验与触发安装', async () => {
  const http = require('http');
  const crypto = require('crypto');
  const { createZip } = require('../app/lib/zip');
  const updater = require('../app/lib/updater');

  const appInstallDir = freshDir('rel-app-root');
  const dataDir = freshDir('rel-data');
  fs.writeFileSync(path.join(appInstallDir, 'package.json'), JSON.stringify({ name: 'novel-reader', version: '0.1.0', repository: 'ReElaine/NovelReader' }, null, 2));
  fs.writeFileSync(path.join(appInstallDir, 'install-meta.json'), JSON.stringify({ channel: 'release', mode: 'bundled-node', repo: 'ReElaine/NovelReader', version: '0.1.0' }, null, 2));
  fs.mkdirSync(path.join(appInstallDir, 'app'), { recursive: true });
  fs.writeFileSync(path.join(appInstallDir, 'app', 'dummy.txt'), 'v1');

  const exeName = `NovelReader-Setup-v0.2.0-win-${process.arch}.exe`;
  const exeBuf = Buffer.from('MZ-FAKE-SETUP-BINARY-v0.2.0');
  const zipName = `NovelReader-app-v0.2.0-win-${process.arch}.zip`;
  const zipBuf = createZip([
    { name: 'package.json', data: JSON.stringify({ name: 'novel-reader', version: '0.2.0', repository: 'ReElaine/NovelReader' }) },
    { name: 'app/dummy.txt', data: 'v2-updated' },
  ]);

  let currentAssetMode = 'exe';
  let serveTamperedSha = false;
  let releaseBase = '';

  const mockSrv = http.createServer((mreq, mres) => {
    if (mreq.url === '/repos/ReElaine/NovelReader/releases/latest') {
      const activeAsset = currentAssetMode === 'exe'
        ? { name: exeName, size: exeBuf.length, browser_download_url: `${releaseBase}/dl/${exeName}` }
        : { name: zipName, size: zipBuf.length, browser_download_url: `${releaseBase}/dl/${zipName}` };
      mres.writeHead(200, { 'Content-Type': 'application/json' });
      mres.end(JSON.stringify({
        tag_name: 'v0.2.0',
        name: 'NovelReader v0.2.0',
        body: '- 新增桌面安装包\n- 支持内部 SHA-256 更新',
        html_url: 'https://github.com/ReElaine/NovelReader/releases/tag/v0.2.0',
        published_at: '2026-12-10T10:00:00Z',
        assets: [
          activeAsset,
          { name: 'SHA256SUMS.txt', size: 128, browser_download_url: `${releaseBase}/dl/SHA256SUMS.txt` },
        ],
      }));
      return;
    }
    if (mreq.url === `/dl/${exeName}`) {
      mres.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      mres.end(exeBuf);
      return;
    }
    if (mreq.url === `/dl/${zipName}`) {
      mres.writeHead(200, { 'Content-Type': 'application/zip' });
      mres.end(zipBuf);
      return;
    }
    if (mreq.url === '/dl/SHA256SUMS.txt') {
      const targetBuf = currentAssetMode === 'exe' ? exeBuf : zipBuf;
      const targetName = currentAssetMode === 'exe' ? exeName : zipName;
      const hash = serveTamperedSha ? '0'.repeat(64) : crypto.createHash('sha256').update(targetBuf).digest('hex');
      mres.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      mres.end(`${hash}  ${targetName}\n`);
      return;
    }
    mres.writeHead(404);
    mres.end('not found');
  });
  await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r));
  releaseBase = `http://127.0.0.1:${mockSrv.address().port}`;

  try {
    let launched = null;
    let shutdownCalled = false;
    const app = createApp({
      dataDir,
      appRoot: appInstallDir,
      updateApiBase: releaseBase,
      launchInstaller: async (dest, args) => { launched = { dest, args }; },
      onShutdown: () => { shutdownCalled = true; },
    });
    app.setPort(PORT);

    // 1. 获取当前版本与更新通道
    const info = await req(app, 'GET', '/api/app/update/info');
    assert.strictEqual(info.channel, 'release');
    assert.strictEqual(info.supported, true);
    assert.strictEqual(info.version, '0.1.0');

    // 2. 检查最新版本
    const chk = await req(app, 'GET', '/api/app/update/check');
    assert.strictEqual(chk.hasUpdate, true);
    assert.strictEqual(chk.latestVersion, '0.2.0');
    assert.strictEqual(chk.assetName, exeName);
    assert.ok(chk.releaseNotes.includes('SHA-256'));

    // 3. SHA-256 不匹配时拒绝执行更新
    serveTamperedSha = true;
    await assert.rejects(req(app, 'POST', '/api/app/update/apply', {}), /SHA-256 不匹配/);
    assert.strictEqual(launched, null);

    // 4. 校验通过后下载 .exe 并触发静默升级与退出回调
    serveTamperedSha = false;
    const applied = await req(app, 'POST', '/api/app/update/apply', {});
    assert.strictEqual(applied.updated, true);
    assert.strictEqual(applied.mode, 'installer');
    assert.strictEqual(applied.restarting, true);
    assert.ok(launched && launched.dest.endsWith(exeName));
    assert.ok(launched.args.includes('/S'));
    assert.ok(launched.args.includes(`/DIR=${path.resolve(appInstallDir)}`));
    assert.ok(launched.args.includes('/RELAUNCH'));
    assert.deepStrictEqual(fs.readFileSync(launched.dest), exeBuf);
    await new Promise((r) => setTimeout(r, 420));
    assert.strictEqual(shutdownCalled, true);

    // 5. ZIP 增量解压更新通道同样工作（无 exe 时降级用 zip）
    currentAssetMode = 'zip';
    const zipApplied = await updater.applyUpdate(appInstallDir, { dataDir, apiBase: releaseBase });
    assert.strictEqual(zipApplied.updated, true);
    assert.strictEqual(zipApplied.mode, 'zip');
    assert.strictEqual(zipApplied.version, '0.2.0');
    assert.strictEqual(fs.readFileSync(path.join(appInstallDir, 'app', 'dummy.txt'), 'utf8'), 'v2-updated');
  } finally {
    mockSrv.close();
  }
});

test('Legado 进阶：jsLib 沙盒、source-state 隔离持久化、loginUi 脱敏、bodyJs 与语法兼容', async () => {
  const http = require('http');
  const sandbox = require('../app/lib/script-sandbox');
  const legado = require('../app/lib/legado');

  // 1. jsLib 沙盒执行 + 缓存 + 禁止 eval/Function + 忽略远程 URL JSON 映射 + Rhino 解构箭头兼容
  const libCode = 'function addOne(n) { return Number(n) + 1; }';
  assert.strictEqual(sandbox.runScript('String(addOne(41))', { jsLib: libCode }), '42');
  assert.strictEqual(sandbox.runScript('String(addOne(9))', { jsLib: libCode }), '10');
  assert.throws(() => sandbox.runScript('eval("1+1")', { jsLib: libCode }), /Code generation|eval/i);
  assert.throws(() => sandbox.runScript('new Function("return 2")()', { jsLib: libCode }), /Code generation/i);
  assert.strictEqual(
    sandbox.runScript('String(123)', { jsLib: JSON.stringify({ remote: 'https://cdn.example.com/lib.js' }) }),
    '123'
  );
  assert.strictEqual(
    sandbox.runScript('[[1,2],[3,4]].map([a,b]=>a+b).join(",")', {}),
    '3,7'
  );
  assert.throws(() => sandbox.runScript('java.startBrowser("https://example.com", "x")', {}), /不支持|拒绝|浏览器/);

  // 2. 端到端验证 source-state 隔离持久化、loginUi (chars + @js:)、密码脱敏、{{page-1}} 与 bodyJs
  let lastReq = null;
  const mockSrv = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    lastReq = { path: u.pathname, query: Object.fromEntries(u.searchParams.entries()), headers: mreq.headers };
    mres.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    // 返回 base64 编码的 JSON，由 bodyJs 调用 jsLib 中的 decodeResp(result) 解包
    const payload = JSON.stringify({
      data: [{ name: '星海漫游', author: '作者乙', url: '/b/9', kind: '科幻,9.4分,完结', words: '1200000' }],
    });
    mres.end('WRAP:' + Buffer.from(payload, 'utf8').toString('base64'));
  });
  await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockSrv.address().port}`;
  try {
    const libDir = copySample('state-lib');
    const dataDir = freshDir('state-data');
    const app = await startApp(dataDir, libDir);
    await req(app.port, 'POST', '/api/settings', { enableSourceScripts: true });

    const src = {
      bookSourceName: '自编jsLib筛选源',
      bookSourceUrl: baseUrl,
      bookSourceGroup: '正版小说 书源',
      jsLib: `
        function myFilter(raw) {
          var obj = typeof raw === 'string' ? JSON.parse(raw || '{}') : (raw || {});
          return '&sort=' + encodeURIComponent(obj['排序'] || '默认');
        }
        function decodeResp(s) {
          return String(s).startsWith('WRAP:') ? java.base64Decode(String(s).slice(5)) : s;
        }
        function buildUi() {
          return JSON.stringify([
            { name: '动态频道', type: 'select', chars: ['男频', '女频'], default: '男频' }
          ]);
        }
      `,
      loginUi: JSON.stringify([
        { name: '排序', type: 'select', chars: ['默认', '高分', '最新'], default: '默认' },
        { name: '备注', type: 'text' },
        { name: '刷新路线', type: 'button', action: 'switchRoute()' },
      ]),
      loginUrl: 'https://home.example.com/',
      variableComment: '填写渠道标记',
      searchUrl: '/s?q={{key}}',
      exploreUrl: '热榜::/rank?p={{page-1}}{{myFilter(source.getLoginInfo())}}&v={{source.getVariable()}},{"bodyJs":"decodeResp(result)"}',
      ruleSearch: { bookList: '$.data[*]', name: '$.name', author: '$.author', bookUrl: '$.url', kind: '$.kind', wordCount: '$.words' },
      ruleExplore: { bookList: '$.data[*]', name: '$.name', author: '$.author', bookUrl: '$.url', kind: '$.kind', wordCount: '$.words' },
    };
    const imp = await req(app.port, 'POST', '/api/sites/import-json', { json: JSON.stringify([src]) });
    assert.strictEqual(imp.added, 1);
    const site = imp.library.sites.find((s) => s.name === '自编jsLib筛选源');
    assert.strictEqual(site.group, '正版小说 书源');
    assert.strictEqual(site.kind, '正版原站');

    // 保存状态：验证落盘在 dataDir 而非 libDir，且 sites.json 不含敏感头
    await req(app.port, 'POST', '/api/sites/state', {
      siteId: site.id,
      variable: 'vipchan',
      loginInfo: { '排序': '高分', '备注': '自用' },
      loginHeader: '{"X-Custom-Auth":"tok123"}',
    });
    const stateFile = path.join(dataDir, 'source-state.json');
    assert.ok(fs.existsSync(stateFile));
    assert.ok(!fs.existsSync(path.join(libDir, 'source-state.json')));
    const sitesRaw = fs.readFileSync(path.join(libDir, 'sites.json'), 'utf8');
    assert.ok(!sitesRaw.includes('tok123'));

    // GET /api/sites/state 返回 chars 解析结果并隐藏请求头原文
    const st1 = await req(app.port, 'GET', `/api/sites/state?siteId=${encodeURIComponent(site.id)}`);
    assert.strictEqual(st1.loginUi.length, 3);
    assert.deepStrictEqual(st1.loginUi[0].options, ['默认', '高分', '最新']);
    assert.strictEqual(st1.loginInfo['排序'], '高分');
    assert.strictEqual(st1.hasLoginHeader, true);
    assert.strictEqual(st1.variableComment, '填写渠道标记');

    // 更新排序并保持已保存请求头不变
    await req(app.port, 'POST', '/api/sites/state', {
      siteId: site.id,
      variable: 'vipchan',
      loginInfo: { '排序': '最新' },
    });
    const savedRaw = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.strictEqual(savedRaw[baseUrl].loginInfo['排序'], '最新');

    // 发现请求 page=2 -> {{page-1}}=1、loginInfo、variable、loginHeader 与 bodyJs 均生效
    const cats = await req(app.port, 'GET', `/api/discover/explore-cats?siteId=${encodeURIComponent(site.id)}`);
    assert.strictEqual(cats.categories.length, 1);
    const ex = await req(app.port, 'GET', `/api/discover/explore?siteId=${encodeURIComponent(site.id)}&url=${encodeURIComponent(cats.categories[0].url)}&page=2`);
    assert.strictEqual(lastReq.query.p, '1');
    assert.strictEqual(lastReq.query.sort, '最新');
    assert.strictEqual(lastReq.query.v, 'vipchan');
    assert.strictEqual(lastReq.headers['x-custom-auth'], 'tok123');
    assert.strictEqual(ex.hasMore, true);
    assert.strictEqual(ex.results.length, 1);
    assert.strictEqual(ex.results[0].title, '星海漫游');
    assert.strictEqual(ex.results[0].wordCountNum, 1200000);
    assert.strictEqual(ex.results[0].rating, 9.4);

    // @js: 动态 loginUi 解析
    const dynSite = { ...site, rule: { ...site.rule, loginUi: '@js:buildUi()' } };
    const dynUi = legado.parseLegadoLoginUi(dynSite, encodeURIComponent, { allowScripts: true });
    assert.strictEqual(dynUi.length, 1);
    assert.deepStrictEqual(dynUi[0].options, ['男频', '女频']);

    // 清空状态
    await req(app.port, 'POST', '/api/sites/state', { siteId: site.id, clear: true });
    const afterClear = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.strictEqual(afterClear[baseUrl], undefined);
  } finally {
    mockSrv.close();
  }
});

test('Legado 进阶：宽松 JSON、超 120 频道、仅发现源、挑书信号、文件源、分卷/VIP 目录、书评与预览去重', async () => {
  const http = require('http');
  const legado = require('../app/lib/legado');

  // 1. 宽松 JSON 与 >120 频道保留（150 个频道）
  const looseItems = Array.from({ length: 150 }, (_, i) => `{title:'频道${i + 1}',url:'/c/${i + 1}'}`).join(',\n');
  const looseExplore = `[\n  // 注释行\n  ${looseItems},\n]`;
  const parsedCats = legado.parseLegadoExploreCategories(
    { driver: 'legado', homeUrl: 'https://example.com', rule: { bookSourceUrl: 'https://example.com', exploreUrl: looseExplore } },
    encodeURIComponent,
    { allowScripts: false }
  );
  assert.strictEqual(parsedCats.length, 150);

  // 2. Mock 服务器覆盖挑书信号、书评、分卷/VIP/付费目录与 type=3 文件直链源
  const mockSrv = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (u.pathname === '/rank') {
      mres.end(`<div class="item">
        <a class="t" href="/book/1">深空回响</a>
        <span class="a">测试作者</span>
        <span class="k">科幻,连载,9.2分,23.5万人在读,2026-12-01,硬核,群像</span>
        <span class="w">180.5万字</span>
        <span class="lc">第100章 回响</span>
        <p class="intro">一部充满星光的科幻长篇。</p>
      </div>`);
    } else if (u.pathname === '/reviews') {
      mres.end(`<ul class="rv">
        <li><span class="u">读者A</span><span class="d">2026-12-01</span><p class="c">设定扎实，节奏明快。</p></li>
        <li><span class="u">读者B</span><span class="d">2026-12-02</span><p class="c">后半段非常精彩！</p></li>
      </ul>`);
    } else if (u.pathname === '/book/1') {
      mres.end(`<ul class="toc">
        <li data-vol="1"><span>第一卷 启程</span></li>
        <li><a href="/ch/1">第一章 登船</a><em class="t">2026-11-01</em></li>
        <li data-vip="true" data-pay="1"><a href="/ch/2">第二章 跃迁</a><em class="t">2026-11-02</em></li>
      </ul>`);
    } else if (u.pathname === '/ch/1') {
      mres.end('<div class="txt"><p>第一章正文内容。</p></div>');
    } else if (u.pathname === '/ch/2') {
      mres.end('<div class="txt"><p>第二章正文内容。</p></div>');
    } else if (u.pathname === '/ebook/1') {
      mres.end('<div class="eb"><h1>电子书精校版</h1><a class="dl" href="/files/book1.epub">下载 EPUB</a></div>');
    } else {
      mres.end('ok');
    }
  });
  await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockSrv.address().port}`;
  try {
    const libDir = copySample('rich-lib');
    const dataDir = freshDir('rich-data');
    const app = await startApp(dataDir, libDir);

    const bundle = [
      {
        bookSourceName: '仅发现推书源',
        bookSourceUrl: `${baseUrl}/#explore`,
        bookSourceGroup: '特殊 书源,推书',
        exploreUrl: '总榜::/rank',
        ruleExplore: {
          bookList: 'div.item', name: 'a.t@text', bookUrl: 'a.t@href',
          author: 'span.a@text', kind: 'span.k@text', wordCount: 'span.w@text',
          lastChapter: 'span.lc@text', intro: 'p.intro@text',
        },
        ruleToc: {
          chapterList: 'ul.toc li',
          chapterName: 'a@text||span@text',
          chapterUrl: 'a@href',
          isVolume: '@data-vol',
          updateTime: 'em.t@text',
        },
        ruleContent: { content: 'div.txt@html' },
        ruleReview: {
          reviewUrl: '/reviews',
          reviewList: 'ul.rv li',
          reviewAuthor: 'span.u@text',
          reviewTime: 'span.d@text',
          reviewContent: 'p.c@text',
        },
      },
      {
        bookSourceName: '文件直链书源',
        bookSourceUrl: `${baseUrl}/#ebook`,
        bookSourceType: 3,
        bookSourceGroup: '电子书',
        searchUrl: '/s?q={{key}}',
        ruleSearch: { bookList: 'div.item', name: 'a.t@text', bookUrl: 'a.t@href' },
        ruleBookInfo: { name: 'h1@text', downloadUrls: 'a.dl@href' },
      },
      {
        bookSourceName: '同名镜像源',
        bookSourceUrl: 'https://mirror-a.example.com',
        bookSourceGroup: '小说',
        searchUrl: '/s?q={{key}}',
        ruleSearch: { bookList: 'div', name: 'a@text' },
      },
      {
        bookSourceName: '同名镜像源',
        bookSourceUrl: 'https://mirror-b.example.com',
        bookSourceGroup: '小说',
        searchUrl: '/s?q={{key}}',
        ruleSearch: { bookList: 'div', name: 'a@text' },
      },
      {
        bookSourceName: '失效备注源',
        bookSourceUrl: 'https://broken.example.com',
        bookSourceComment: '// Error: connection timeout',
        searchUrl: '/s?q={{key}}',
        ruleSearch: { bookList: 'div', name: 'a@text' },
      },
    ];

    // 3. 预览接口与标记检查
    const prev = await req(app.port, 'POST', '/api/sites/import-preview', { json: JSON.stringify(bundle) });
    assert.ok(prev.previewToken);
    assert.strictEqual(prev.total, 5);
    assert.strictEqual(prev.items[0].ok, true);
    assert.strictEqual(prev.items[0].isExploreOnly, true);
    assert.strictEqual(prev.items[1].ok, true);
    assert.strictEqual(prev.items[1].sourceType, 3);
    assert.strictEqual(prev.items[1].hasDownload, true);
    assert.strictEqual(prev.items[4].hasErrorComment, true);
    assert.ok(prev.groups.some((g) => g.name === '推书' && g.count === 1));

    // 4. 按 previewToken 选择性导入（跳过 index 4），验证同名不同 URL 去重共存
    const imp = await req(app.port, 'POST', '/api/sites/import-json', {
      previewToken: prev.previewToken,
      selectedIndices: [0, 1, 2, 3],
    });
    assert.strictEqual(imp.added, 4);
    const mirrors = imp.library.sites.filter((s) => s.name.startsWith('同名镜像源'));
    assert.strictEqual(mirrors.length, 2);
    assert.notStrictEqual(mirrors[0].name, mirrors[1].name);

    // 同 URL 再次导入应原地更新（含已消歧的第二个镜像源）而非重复添加；skipErrorComment 跳过第 5 条
    const impAgain = await req(app.port, 'POST', '/api/sites/import-json', {
      json: JSON.stringify([bundle[2], bundle[3], bundle[4]]),
      skipErrorComment: true,
    });
    assert.strictEqual(impAgain.updated, 2);
    assert.strictEqual(impAgain.added, 0);
    assert.strictEqual(impAgain.skippedCount, 1);
    const mirrorsAfter = impAgain.library.sites.filter((s) => s.name.startsWith('同名镜像源'));
    assert.strictEqual(mirrorsAfter.length, 2);
    assert.notStrictEqual(mirrorsAfter[0].name, mirrorsAfter[1].name);

    const exploreSite = impAgain.library.sites.find((s) => s.name === '仅发现推书源');
    const ebookSite = impAgain.library.sites.find((s) => s.name === '文件直链书源');

    // 5. 仅发现源：关键词搜索返回友好提示；发现模式返回完整挑书信号
    const sr = await req(app.port, 'GET', `/api/discover/search?siteId=${encodeURIComponent(exploreSite.id)}&q=%E6%B7%B1%E7%A9%BA`);
    assert.strictEqual(sr.results.length, 0);
    assert.ok(sr.statuses[0].note && sr.statuses[0].note.includes('不支持关键词搜索'));

    const ex = await req(app.port, 'GET', `/api/discover/explore?siteId=${encodeURIComponent(exploreSite.id)}&url=${encodeURIComponent('/rank')}&page=1`);
    assert.strictEqual(ex.results.length, 1);
    const card = ex.results[0];
    assert.strictEqual(card.rating, 9.2);
    assert.strictEqual(card.ratingText, '9.2分');
    assert.strictEqual(card.popularity, '23.5万人在读');
    assert.strictEqual(card.updatedAt, '2026-12-01');
    assert.strictEqual(card.wordCountNum, 1805000);
    assert.strictEqual(card.status, '连载');
    assert.strictEqual(card.hasReviews, true);
    assert.ok(card.tags.length >= 5);

    // 6. 书评接口
    const revs = await req(app.port, 'GET', `/api/discover/reviews?siteId=${encodeURIComponent(exploreSite.id)}&bookUrl=${encodeURIComponent(`${baseUrl}/book/1`)}`);
    assert.strictEqual(revs.reviews.length, 2);
    assert.strictEqual(revs.reviews[0].author, '读者A');

    // 7. 入库并验证分卷/VIP/付费目录与在线章节索引对齐
    const picked = await req(app.port, 'POST', '/api/discover/pick', {
      sourceId: exploreSite.id,
      sourceName: exploreSite.name,
      title: card.title,
      author: card.author,
      url: `${baseUrl}/book/1`,
    });
    const info = await req(app.port, 'GET', `/api/book/info?key=${encodeURIComponent(picked.book.id)}`);
    assert.strictEqual(info.units.length, 2);
    assert.strictEqual(info.toc.length, 3);
    assert.strictEqual(info.toc[0].isVolume, true);
    assert.strictEqual(info.toc[0].index, -1);
    assert.strictEqual(info.toc[1].index, 0);
    assert.strictEqual(info.toc[2].index, 1);
    assert.strictEqual(info.toc[2].updateTime, '2026-11-02');

    const ch0 = await req(app.port, 'GET', `/api/book/online-chapter?key=${encodeURIComponent(picked.book.id)}&i=0`);
    assert.strictEqual(ch0.title, '第一章 登船');
    assert.deepStrictEqual(ch0.paragraphs, ['第一章正文内容。']);

    // 8. 全本下载跳过分卷行但保留卷名标题
    const pulled = await req(app.port, 'POST', '/api/book/pull-txt', { id: picked.book.id, sourceId: exploreSite.id });
    const txtOut = fs.readFileSync(path.join(libDir, pulled.book.file), 'utf8');
    assert.ok(txtOut.includes('第一卷 启程'));
    assert.ok(txtOut.includes('第一章正文内容。'));
    assert.ok(txtOut.includes('第二章正文内容。'));
    assert.strictEqual(pulled.chapterStats.failed, 0);

    // 9. 文件直链源 (bookSourceType === 3) 入库自动合并 downloadUrls
    const ebPicked = await req(app.port, 'POST', '/api/discover/pick', {
      sourceId: ebookSite.id,
      sourceName: ebookSite.name,
      title: '电子书精校版',
      url: `${baseUrl}/ebook/1`,
    });
    assert.ok(Array.isArray(ebPicked.book.directDownloads) && ebPicked.book.directDownloads.length === 1);
    assert.strictEqual(ebPicked.book.directDownloads[0].url, `${baseUrl}/files/book1.epub`);
    assert.strictEqual(ebPicked.book.directDownloads[0].format, 'epub');
  } finally {
    mockSrv.close();
  }
});

test('Legado 受限书源过滤：webView、验证码、登录墙与付费墙在导入预览与运行时直接过滤', async () => {
  const http = require('http');
  const legado = require('../app/lib/legado');
  const base = (name, url, extra = {}) => ({
    bookSourceName: name,
    bookSourceUrl: url,
    searchUrl: '/s?q={{key}}',
    ruleSearch: { bookList: 'div.item', name: 'a@text', bookUrl: 'a@href' },
    ...extra,
  });

  let reqCount = 0;
  const mockSrv = http.createServer((mreq, mres) => {
    reqCount++;
    const u = new URL(mreq.url, 'http://127.0.0.1');
    if (u.pathname === '/s-clean') {
      mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      mres.end('<div class="item"><a href="/b/1">免费可读传</a></div>');
    } else if (u.pathname === '/s-401') {
      mres.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
      mres.end('unauthorized');
    } else if (u.pathname === '/s-402') {
      mres.writeHead(402, { 'Content-Type': 'text/plain; charset=utf-8' });
      mres.end('payment required');
    } else if (u.pathname === '/s-challenge') {
      mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      mres.end('<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>');
    } else {
      mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      mres.end('ok');
    }
  });
  await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockSrv.address().port}`;

  try {
    const libDir = copySample('gate-lib');
    const dataDir = freshDir('gate-data');
    const app = await startApp(dataDir, libDir);
    await req(app.port, 'POST', '/api/settings', { enableSourceScripts: true });

    const blocked = [
      base('WV-search', 'https://wv1.example.com', { searchUrl: '/s?q={{key}}@js:java.webView(null,baseUrl,"")' }),
      base('WV-jsLib', 'https://wv2.example.com', { jsLib: 'function f(){ java.startBrowserAwait("https://x.example.com","登录"); }' }),
      base('WV-loginCheck', 'https://wv3.example.com', { loginCheckJs: 'java.startBrowserAwait(baseUrl,"验证")' }),
      base('CAP-code', 'https://cap1.example.com', { jsLib: 'function f(){ return java.getVerificationCode("x"); }' }),
      base('CAP-turnstile', 'https://cap2.example.com', { jsLib: 'if(window.turnstile){}' }),
      base('CAP-comment', 'https://cap3.example.com', { bookSourceComment: '遇反爬需手动验证后使用' }),
      base('LOGIN-url', 'https://lg1.example.com', { loginUrl: 'https://lg1.example.com/login.php' }),
      base('LOGIN-pwd', 'https://lg2.example.com', { loginUi: JSON.stringify([{ name: '口令', type: 'password' }]) }),
      base('LOGIN-btn', 'https://lg3.example.com', { loginUi: JSON.stringify([{ name: '网页登录', type: 'button' }]) }),
      base('LOGIN-comment', 'https://lg4.example.com', { bookSourceComment: '需登录后才可搜索' }),
      base('PAY-vip', 'https://pay1.example.com', { ruleToc: { chapterList: 'li', chapterName: 'a@text', isVip: '$.vip' } }),
      base('PAY-pay', 'https://pay2.example.com', { ruleToc: { chapterList: 'li', chapterName: 'a@text', isPay: '$.paid' } }),
      base('PAY-action', 'https://pay3.example.com', { ruleContent: { content: 'p@text', payAction: '/buy' } }),
      base('PAY-comment', 'https://pay4.example.com', { bookSourceComment: 'VIP章节要登录购买' }),
      base('NONNOVEL-comic', 'https://cm1.example.com', { bookSourceGroup: '漫画 书源' }),
      base('DEAD-err', 'https://d1.example.com', { bookSourceComment: '// Error: 搜索失效' }),
      base('DEAD-note', 'https://d2.example.com', { bookSourceComment: '寄了，这回彻底寄了' }),
      base('JVM-jsoup', 'https://j1.example.com', { searchUrl: '/s?q={{key}}@js:org.jsoup.Jsoup.parse(result)' }),
      base('JVM-pkg', 'https://j2.example.com', { jsLib: 'var x = new JavaImporter();' }),
    ];
    const allowed = [
      base('CLEAN-negated', `${baseUrl}/#clean`, {
        searchUrl: '/s-clean?q={{key}}',
        bookSourceComment: '免费小说站，无需登录，无验证码，无需付费，全本免费阅读。',
        loginUrl: 'https://android.example.com/',
        loginUi: JSON.stringify([{ name: '排序', type: 'select', chars: ['热门', '最新'] }]),
      }),
      base('CLEAN-empty', `${baseUrl}/#empty`, { searchUrl: '/s-empty?q={{key}}' }),
      base('CLEAN-401', `${baseUrl}/#rt401`, { searchUrl: '/s-401?q={{key}}' }),
      base('CLEAN-402', `${baseUrl}/#rt402`, { searchUrl: '/s-402?q={{key}}' }),
      base('CLEAN-cap', `${baseUrl}/#rtcap`, { searchUrl: '/s-challenge?q={{key}}' }),
    ];

    // 1. 预览全部受限源均 ok=false 且带有对应 gates；干净源（含否定句备注）均 ok=true
    const prev = await req(app.port, 'POST', '/api/sites/import-preview', {
      json: JSON.stringify([...blocked, ...allowed]),
      allowSearchOnly: true,
    });
    for (let i = 0; i < blocked.length; i++) {
      assert.strictEqual(prev.items[i].ok, false, `expected blocked: ${blocked[i].bookSourceName}`);
      assert.ok(prev.items[i].gates.length >= 1, `expected gates on: ${blocked[i].bookSourceName}`);
    }
    assert.ok(prev.items[0].gates.includes('webView'));
    assert.ok(prev.items[3].gates.includes('captcha'));
    assert.ok(prev.items[6].gates.includes('login'));
    assert.ok(prev.items[10].gates.includes('paywall'));
    for (let i = blocked.length; i < blocked.length + allowed.length; i++) {
      assert.strictEqual(prev.items[i].ok, true, `expected allowed: ${prev.items[i].name} -> ${prev.items[i].reasons}`);
    }

    // 2. 即使 allowSearchOnly=true + allowScripts=true，受限源也不会被导入
    const imp = await req(app.port, 'POST', '/api/sites/import-json', {
      json: JSON.stringify([...blocked, ...allowed]),
      allowSearchOnly: true,
    });
    assert.strictEqual(imp.added, allowed.length);
    assert.strictEqual(imp.skippedCount, blocked.length);

    // 3. 预标准化 JSON 导入也会拦截受限 Legado 源
    const impNorm = await req(app.port, 'POST', '/api/sites/import-json', {
      json: JSON.stringify([{
        name: '预标准化付费源',
        driver: 'legado',
        homeUrl: 'https://prepay.example.com',
        searchUrl: '/s?q={{key}}',
        rule: { bookSourceUrl: 'https://prepay.example.com', ruleToc: { chapterList: 'li', chapterName: 'a@text', isVip: '$.vip' } },
      }]),
    });
    assert.strictEqual(impNorm.added, 0);
    assert.strictEqual(impNorm.skippedCount, 1);

    // 4. 历史已存在的受限源（直接写入 sites.json）：scanPayload 标出 gates，全搜自动跳过不发请求，单搜返回过滤原因
    const sitesFile = path.join(libDir, 'sites.json');
    const curSites = JSON.parse(fs.readFileSync(sitesFile, 'utf8'));
    curSites.push({
      id: 'site-legacy-pay',
      name: '历史付费源',
      kind: '正版原站',
      driver: 'legado',
      homeUrl: `${baseUrl}/#legacy`,
      searchUrl: '/legacy?q={{key}}',
      rule: {
        bookSourceUrl: `${baseUrl}/#legacy`,
        ruleSearch: { bookList: 'div', name: 'a@text' },
        ruleToc: { chapterList: 'li', chapterName: 'a@text', chapterUrl: 'a@href', isVip: '$.vip' },
        ruleContent: { content: 'p@text' },
      },
    });
    fs.writeFileSync(sitesFile, JSON.stringify(curSites, null, 2), 'utf8');

    const st = await req(app.port, 'GET', '/api/state');
    const legacy = st.library.sites.find((s) => s.id === 'site-legacy-pay');
    assert.deepStrictEqual(legacy.gates, ['paywall']);

    reqCount = 0;
    const singleLegacy = await req(app.port, 'GET', '/api/discover/search?siteId=site-legacy-pay&q=test');
    assert.strictEqual(reqCount, 0);
    assert.strictEqual(singleLegacy.statuses[0].ok, false);
    assert.ok(singleLegacy.statuses[0].error.includes('付费墙'));

    const allSearch = await req(app.port, 'GET', '/api/discover/search?q=test');
    assert.ok(!allSearch.statuses.some((x) => x.id === 'site-legacy-pay'));
    assert.ok(allSearch.results.some((x) => x.title === '免费可读传'));

    // 5. 运行时 HTTP 401/402 与验证码页被识别拦截
    const s401 = allSearch.statuses.find((x) => x.name === 'CLEAN-401');
    const s402 = allSearch.statuses.find((x) => x.name === 'CLEAN-402');
    const sCap = allSearch.statuses.find((x) => x.name === 'CLEAN-cap');
    assert.strictEqual(s401.ok, false);
    assert.ok(s401.error.includes('401') || s401.error.includes('登录墙'));
    assert.strictEqual(s402.ok, false);
    assert.ok(s402.error.includes('402') || s402.error.includes('付费墙'));
    assert.strictEqual(sCap.ok, false);
    assert.ok(sCap.error.includes('验证码'));

    // 6. POST /api/sites/check 测活与 POST /api/sites/delete-many 批量清理
    const chkRes = await req(app.port, 'POST', '/api/sites/check', {
      siteIds: st.library.sites.filter((s) => s.driver === 'legado').map((s) => s.id),
      timeoutMs: 3000,
    });
    const byName = new Map(chkRes.results.map((r) => [r.name, r]));
    assert.strictEqual(byName.get('CLEAN-negated').ok, true);
    assert.strictEqual(byName.get('CLEAN-negated').count, 1);
    assert.strictEqual(byName.get('CLEAN-empty').ok, false);
    assert.strictEqual(byName.get('CLEAN-empty').empty, true);
    assert.strictEqual(byName.get('CLEAN-401').ok, false);
    assert.strictEqual(byName.get('历史付费源').ok, false);

    const dropIds = chkRes.results.filter((r) => !r.ok).map((r) => r.id);
    const delRes = await req(app.port, 'POST', '/api/sites/delete-many', { ids: dropIds });
    assert.strictEqual(delRes.removed, dropIds.length);
    assert.ok(!delRes.library.sites.some((s) => s.name === 'CLEAN-empty' || s.name === '历史付费源'));
    assert.ok(delRes.library.sites.some((s) => s.name === 'CLEAN-negated'));

    // 7. detectSourceGates 对非 Legado 源返回空数组
    assert.deepStrictEqual(legado.detectSourceGates({ driver: 'opds', homeUrl: 'https://opds.example.com/login' }), []);
  } finally {
    mockSrv.close();
  }
});

test('Legado 分页选择器：text.下一页、:eq(2)、### 仅首匹配提取与 @js replaceRegex', async () => {
  const http = require('http');
  const legado = require('../app/lib/legado');
  const mockSrv = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (u.pathname === '/c/1') {
      mres.end(`<div class="top"><a href="/c/1_2">下一页</a></div>
        <div class="con"><p>「第一段」</p></div>
        <div class="prenext"><span><a href="/b">上一章</a></span><span><a href="/b">目录</a></span><span><a href="/c/1_2">下一页</a></span></div>`);
    } else if (u.pathname === '/c/1_2') {
      mres.end(`<div class="con"><p>「第二段」</p></div>
        <div class="prenext"><span><a href="/c/1">上一页</a></span><span><a href="/b">目录</a></span><span><a href="/c/1_3">下一页</a></span></div>`);
    } else if (u.pathname === '/c/1_3') {
      mres.end(`<div class="con"><p>「第三段」</p></div>
        <div class="prenext"><span><a href="/c/1_2">上一页</a></span><span><a href="/b">目录</a></span><span><a href="/c/1_4">下一页</a></span></div>`);
    } else if (u.pathname === '/c/1_4') {
      mres.end(`<div class="con"><p>「第四段」(本章完)</p></div>
        <div class="prenext"><span><a href="/c/1_3">上一页</a></span><span><a href="/b">目录</a></span><span><a href="/c/2">下一章</a></span></div>`);
    } else if (u.pathname === '/r/1') {
      mres.end('<div class="con"><p>正则第一页</p></div><script>var url_next="/r/1_2";</script>');
    } else if (u.pathname === '/r/1_2') {
      mres.end('<div class="con"><p>正则第二页</p></div><script>var url_next="/r/2";</script>');
    } else {
      mres.end('ok');
    }
  });
  await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockSrv.address().port}`;
  try {
    // 1. text.下一页@href（含顶部/底部重复按钮）+ @js replaceRegex
    const sText = {
      driver: 'legado',
      homeUrl: baseUrl,
      rule: {
        bookSourceUrl: baseUrl,
        ruleContent: {
          content: '.con@html',
          nextContentUrl: 'text.下一页@href',
          replaceRegex: '##\\(本章完\\)\n@js:result.replace(/「/g,"“").replace(/」/g,"”")',
        },
      },
    };
    const out1 = await legado.fetchLegadoChapter(sText, `${baseUrl}/c/1`, encodeURIComponent, {
      allowScripts: true,
      book: { bookUrl: `${baseUrl}/b` },
      nextChapterUrl: `${baseUrl}/c/2`,
    });
    assert.strictEqual(out1, '“第一段”\n\n“第二段”\n\n“第三段”\n\n“第四段”');

    // 2. @css:.prenext span:eq(2) a@href（第4页为下一章，应自动停在 nextChapterUrl 前）
    const sEq = {
      driver: 'legado',
      homeUrl: baseUrl,
      rule: {
        bookSourceUrl: baseUrl,
        ruleContent: {
          content: '@css:.con p@text',
          nextContentUrl: '@css:.prenext span:eq(2) a@href',
        },
      },
    };
    const out2 = await legado.fetchLegadoChapter(sEq, `${baseUrl}/c/1`, encodeURIComponent, {
      book: { bookUrl: `${baseUrl}/b` },
      nextChapterUrl: `${baseUrl}/c/2`,
    });
    assert.strictEqual(out2, '「第一段」\n\n「第二段」\n\n「第三段」\n\n「第四段」(本章完)');

    // 3. 纯正则 ### 提取首匹配（##var url_next="([^"]*)"##$1###）
    const sRe = {
      driver: 'legado',
      homeUrl: baseUrl,
      rule: {
        bookSourceUrl: baseUrl,
        ruleContent: {
          content: '.con@html',
          nextContentUrl: '##var url_next="([^"]*)"##$1###',
        },
      },
    };
    const out3 = await legado.fetchLegadoChapter(sRe, `${baseUrl}/r/1`, encodeURIComponent, {
      book: { bookUrl: `${baseUrl}/b` },
      nextChapterUrl: `${baseUrl}/r/2`,
    });
    assert.strictEqual(out3, '正则第一页\n\n正则第二页');
  } finally {
    mockSrv.close();
  }
});

test('Legado <第1页,后续页> 分页、详情兜底元数据、重导保留分类与按需自动探测分类', async () => {
  const http = require('http');
  const legado = require('../app/lib/legado');

  // 1. <a,b> 分页模板与 splitUrlAndOptions 不被 ,{{page}} 误截断
  const u1 = legado.parseLegadoUrlSpec('/dushi/<,{{page}}.html>', 'https://demo.example.com', { page: 1 }, encodeURIComponent, {});
  const u2 = legado.parseLegadoUrlSpec('/dushi/<,{{page}}.html>', 'https://demo.example.com', { page: 2 }, encodeURIComponent, {});
  assert.strictEqual(u1.url, 'https://demo.example.com/dushi/');
  assert.strictEqual(u2.url, 'https://demo.example.com/dushi/2.html');

  const u3 = legado.parseLegadoUrlSpec('/sort/<index.html,index_{{page}}.html>,{"headers":{"X-Test":"ok"}}', 'https://demo.example.com', { page: 1 }, encodeURIComponent, {});
  const u4 = legado.parseLegadoUrlSpec('/sort/<index.html,index_{{page}}.html>,{"headers":{"X-Test":"ok"}}', 'https://demo.example.com', { page: 3 }, encodeURIComponent, {});
  assert.strictEqual(u3.url, 'https://demo.example.com/sort/index.html');
  assert.strictEqual(u3.headers['X-Test'], 'ok');
  assert.strictEqual(u4.url, 'https://demo.example.com/sort/index_3.html');

  const u5 = legado.parseLegadoUrlSpec('/p/<first,second,{{page}}>.html', 'https://demo.example.com', { page: 2 }, encodeURIComponent, {});
  assert.strictEqual(u5.url, 'https://demo.example.com/p/second.html');

  // 2. 启动本地模拟站点，测试按需自动探测分类、分页翻页、详情兜底元数据、重导不覆盖已有分类
  const mockSrv = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (u.pathname === '/') {
      mres.end(`<html><body>
        <div class="header"><ul class="menu">
          <li><a href="/">首页</a></li>
          <li><a href="/fenlei/">分类</a></li>
          <li><a href="/paihang/">排行</a></li>
          <li><a href="/wanjie/">完结</a></li>
        </ul></div>
        <div class="container"><h2><a href="/paihang/">阅读排行</a></h2></div>
      </body></html>`);
    } else if (u.pathname === '/fenlei/') {
      mres.end(`<html><body>
        <div class="fenlei"><ul>
          <li><a href="/dushi/">都市小说(88部)</a></li>
          <li><a href="/xuanhuan/">玄幻小说(66部)</a></li>
          <li><a href="/kehuan/">科幻小说(42部)</a></li>
        </ul></div>
      </body></html>`);
    } else if (u.pathname === '/dushi/') {
      mres.end(`<html><body><div class="container">
        <div class="item"><a href="/101/"><img src="/c/101.jpg"></a><div class="itemtxt"><h3><a href="/101/">星港笔记</a></h3><p><span>连载中</span><span>都市小说</span><span>10万阅读</span></p><p><a href="/101/">作者：示例作者甲</a></p><ul><li><a href="/101/1.html">第1章 启航</a></li></ul></div></div>
        <div class="item"><a href="/102/"><img src="/c/102.jpg"></a><div class="itemtxt"><h3><a href="/102/">海风书店</a></h3><p><span>已完结</span><span>都市小说</span><span>5.2万阅读</span></p><p><a href="/102/">作者：示例作者乙</a></p><ul><li><a href="/102/1.html">第90章 尾声</a></li></ul></div></div>
        <div class="item"><a href="/103/"><img src="/c/103.jpg"></a><div class="itemtxt"><h3><a href="/103/">雨夜行船</a></h3><p><span>连载中</span><span>都市小说</span><span>980阅读</span></p><p><a href="/103/">作者：示例作者丙</a></p><ul><li><a href="/103/1.html">第12章 迷雾</a></li></ul></div></div>
        <div class="page"><a href="/dushi/2.html">下一页</a></div>
      </div></body></html>`);
    } else if (u.pathname === '/dushi/2.html') {
      mres.end(`<html><body><div class="container">
        <div class="item"><a href="/104/"><img src="/c/104.jpg"></a><div class="itemtxt"><h3><a href="/104/">次页新书</a></h3><p><span>连载中</span><span>都市小说</span><span>120阅读</span></p><p><a href="/104/">作者：示例作者丁</a></p><ul><li><a href="/104/1.html">第2章 续篇</a></li></ul></div></div>
      </div></body></html>`);
    } else if (u.pathname === '/101/') {
      mres.end(`<html><body>
        <div class="header"><ul class="menu"><li><a href="/wanjie/">完结</a></li></ul></div>
        <div class="container">
          <div class="item"><div class="itemtxt"><h1><i>245.5万字</i><a href="/101/">星港笔记</a></h1><p><span>连载中</span><span>都市小说</span><span>10万阅读</span></p><p><a href="/101/">作者：示例作者甲</a></p></div></div>
          <div class="des"><p>一部用于测试的虚构示例简介。</p></div>
          <h2 id="dir"><span>更新时间：2026-12-20 10:00:00</span>全部章节</h2>
          <div id="list"><ul><li><a href="/101/1.html">第1章 启航</a></li></ul></div>
        </div>
      </body></html>`);
    } else {
      mres.end('<html><body>empty</body></html>');
    }
  });
  await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockSrv.address().port}`;

  try {
    const libDir = copySample('detect-explore-lib');
    const dataDir = freshDir('detect-explore-data');
    const app = await startApp(dataDir, libDir);

    const rawSource = {
      bookSourceName: '模拟无分类站',
      bookSourceUrl: baseUrl,
      bookSourceGroup: '小说',
      searchUrl: `${baseUrl}/so?q={{key}}`,
      enabledExplore: true,
      exploreUrl: '',
      ruleSearch: {
        bookList: '@css:div.container div.item',
        name: 'tag.h3@tag.a@text',
        author: 'tag.p.1@tag.a@text##作者：',
        bookUrl: 'tag.h3@tag.a@href',
        coverUrl: 'tag.a@tag.img@src',
        kind: 'tag.p.0@tag.span@text',
        lastChapter: 'tag.ul@tag.li.0@tag.a@text',
      },
      ruleBookInfo: {
        name: 'class.itemtxt@tag.h1@tag.a@text',
        author: 'class.itemtxt@tag.p.1@tag.a@text##作者：',
        intro: 'class.des@text',
      },
      ruleToc: {
        chapterList: 'id.list@tag.li@tag.a',
        chapterName: 'text',
        chapterUrl: 'href',
      },
      ruleContent: { content: 'p@text' },
    };

    const imp1 = await req(app.port, 'POST', '/api/sites/import-json', { json: JSON.stringify([rawSource]) });
    assert.strictEqual(imp1.added, 1);
    const site = imp1.library.sites.find((s) => s.name === '模拟无分类站');
    assert.ok(site);
    assert.ok(!site.rule.exploreUrl);

    // 触发按需自动探测分类
    const det = await req(app.port, 'POST', '/api/sites/detect-explore', { siteId: site.id });
    assert.strictEqual(det.supportsPaging, true);
    assert.strictEqual(det.usedFallbackRule, false);
    assert.ok(det.categories.some((c) => c.title === '都市小说' && c.url === '/dushi/<,{{page}}.html>'));
    assert.ok(det.categories.some((c) => c.title === '阅读排行' && c.url === '/paihang/<,{{page}}.html>'));
    assert.ok(det.categories.some((c) => c.title === '玄幻小说'));

    // 用探测出的规则拉取第 1 页与第 2 页 + 校验阅读量热度识别
    const ex1 = await req(app.port, 'GET', `/api/discover/explore?siteId=${encodeURIComponent(site.id)}&url=${encodeURIComponent('/dushi/<,{{page}}.html>')}&page=1`);
    assert.strictEqual(ex1.results.length, 3);
    assert.strictEqual(ex1.hasMore, true);
    assert.strictEqual(ex1.results[0].title, '星港笔记');
    assert.strictEqual(ex1.results[0].popularity, '10万阅读');

    const ex2 = await req(app.port, 'GET', `/api/discover/explore?siteId=${encodeURIComponent(site.id)}&url=${encodeURIComponent('/dushi/<,{{page}}.html>')}&page=2`);
    assert.strictEqual(ex2.results.length, 1);
    assert.strictEqual(ex2.results[0].title, '次页新书');

    // 详情页未配 wordCount / status / updatedAt 时，自动兜底提取且不受导航栏「完结」误干扰
    const infoRes = await req(app.port, 'GET', `/api/discover/info?siteId=${encodeURIComponent(site.id)}&bookUrl=${encodeURIComponent(`${baseUrl}/101/`)}`);
    assert.strictEqual(infoRes.info.wordCount, '245.5万字');
    assert.strictEqual(infoRes.info.status, '连载');
    assert.strictEqual(infoRes.info.updatedAt, '2026-12-20');

    // 重新导入原始空 exploreUrl 书源链接时，自动保留已探测到的分类
    const imp2 = await req(app.port, 'POST', '/api/sites/import-json', { json: JSON.stringify([rawSource]) });
    assert.strictEqual(imp2.added, 0);
    assert.strictEqual(imp2.updated, 1);
    const afterSite = imp2.library.sites.find((s) => s.id === site.id);
    assert.ok(afterSite.rule.exploreUrl.includes('/dushi/<,{{page}}.html>'));
  } finally {
    mockSrv.close();
  }
});

test('自接 AI API 找书：密钥本机存储脱敏、多协议构建、连接测试与待核实入库', async () => {
  const ai = require('../app/lib/ai');

  // 1. 三种协议请求格式校验
  const rOpen = ai.buildRequest(
    ai.normalizeAiConfig({ aiProvider: 'openai', aiBaseUrl: 'https://relay.example.com/v1', aiModel: 'deepseek-chat', aiApiKey: 'sk-open' }),
    { system: 'sys', prompt: 'hi' }
  );
  assert.strictEqual(rOpen.url, 'https://relay.example.com/v1/chat/completions');
  assert.strictEqual(rOpen.headers.Authorization, 'Bearer sk-open');

  const rGem = ai.buildRequest(
    ai.normalizeAiConfig({ aiProvider: 'gemini', aiModel: 'gemini-2.5-flash', aiApiKey: 'gm-key', aiWebSearch: true }),
    { system: 'sys', prompt: 'hi' }
  );
  assert.strictEqual(rGem.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.strictEqual(rGem.headers['x-goog-api-key'], 'gm-key');
  assert.ok(JSON.parse(rGem.body).tools[0].google_search);

  const rAnt = ai.buildRequest(
    ai.normalizeAiConfig({ aiProvider: 'anthropic', aiModel: 'claude-sonnet-4-20250514', aiApiKey: 'ak-key' }),
    { system: 'sys', prompt: 'hi' }
  );
  assert.strictEqual(rAnt.url, 'https://api.anthropic.com/v1/messages');
  assert.strictEqual(rAnt.headers['x-api-key'], 'ak-key');

  // 2. 端到端测试（注入 mock aiFetch，不发外网请求）
  const libDir = copySample('ai-find-lib');
  const dataDir = freshDir('ai-find-data');
  const calls = [];
  let replyMode = 'ok';
  const app = createApp({
    dataDir,
    libraryPath: libDir,
    aiFetch: async (url, init) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      if (replyMode === 'test') {
        return { status: 200, text: JSON.stringify({ choices: [{ message: { content: 'OK' } }] }) };
      }
      if (replyMode === 'proseOnly') {
        return { status: 200, text: JSON.stringify({ choices: [{ message: { content: '暂未找到完全匹配的作品，建议补充更多配角或金手指细节。' } }] }) };
      }
      const content = [
        '根据你提供的线索，最有可能是《星砂旅人》：',
        '```json',
        JSON.stringify({
          candidates: [{
            title: '星海守灯人',
            author: '示例作者丙',
            sources: [{ platform: '示例站', url: 'https://books.example.org/star-keeper' }],
            evidence: [{ clue: '主角守护雾港灯塔', chapter: '第3章 点灯', detail: '主角在雾夜重新点亮灯塔' }],
            matched: ['主角守护雾港灯塔'],
            unmatched: ['不确定是否完结'],
            confidence: '高',
            note: '待人工核对原站章节',
          }],
        }, null, 2),
        '```',
      ].join('\n');
      return { status: 200, text: JSON.stringify({ choices: [{ message: { content } }] }) };
    },
  });
  app.setPort(PORT);

  // 保存 AI 配置并验证脱敏（绝不返回明文 Key，也不写入书库目录）
  const saveRes = await req(app, 'POST', '/api/settings', {
    aiProvider: 'openai',
    aiBaseUrl: 'https://api.example.com/v1',
    aiModel: 'mock-finder-1',
    aiApiKey: 'sk-secret-99887766abcd',
  });
  assert.strictEqual(saveRes.settings.aiApiKey, '');
  assert.strictEqual(saveRes.settings.aiHasApiKey, true);
  assert.strictEqual(saveRes.settings.aiApiKeyMasked, 'sk-s••••abcd');

  // 修改无关设置不会清空已保存的 API Key
  const fontRes = await req(app, 'POST', '/api/settings', { fontSize: 22 });
  assert.strictEqual(fontRes.settings.aiHasApiKey, true);
  assert.strictEqual(fontRes.settings.aiApiKey, '');

  // GET /api/state 同样脱敏，且书库目录中不包含密钥
  const stateRes = await req(app, 'GET', '/api/state');
  assert.strictEqual(stateRes.settings.aiApiKey, '');
  assert.strictEqual(stateRes.settings.aiHasApiKey, true);
  const libFiles = fs.readdirSync(libDir).map((f) => path.join(libDir, f)).filter((p) => fs.statSync(p).isFile());
  for (const lf of libFiles) {
    assert.ok(!fs.readFileSync(lf, 'utf8').includes('sk-secret-99887766abcd'));
  }

  // 测试连接
  replyMode = 'test';
  const testRes = await req(app, 'POST', '/api/ai/test', {});
  assert.strictEqual(testRes.ok, true);
  assert.strictEqual(testRes.model, 'mock-finder-1');
  assert.strictEqual(calls[0].headers.Authorization, 'Bearer sk-secret-99887766abcd');

  // 快速模式直接 AI 找书（仅传 query，不传 id）-> 候选必须以「待核实」存入 to-find/，不能写入 catalog/
  replyMode = 'ok';
  const catalogBefore = fs.readdirSync(path.join(libDir, 'catalog')).length;
  const askRes = await req(app, 'POST', '/api/find/ask', {
    query: '主角守护雾港灯塔\n? 不确定是否完结',
    genre: '奇幻',
  });
  assert.strictEqual(askRes.added, 1);
  assert.strictEqual(askRes.parseError, '');
  assert.strictEqual(askRes.record.candidates.length, 1);
  assert.strictEqual(askRes.record.candidates[0].title, '星海守灯人');
  assert.strictEqual(askRes.record.candidates[0].status, '待核实');
  assert.strictEqual(askRes.record.candidates[0].origin, 'ai');
  assert.strictEqual(fs.readdirSync(path.join(libDir, 'catalog')).length, catalogBefore);
  assert.ok(fs.existsSync(path.join(libDir, askRes.record.recordPath)));

  // AI 回复不含 JSON 时仍安全存档，不丢回复也不崩溃
  replyMode = 'proseOnly';
  const ask2 = await req(app, 'POST', '/api/find/ask', { id: askRes.record.id, extraNote: '主角是女性' });
  assert.ok(ask2.parseError);
  assert.strictEqual(ask2.record.aiReplies.length, 2);
  assert.ok(ask2.summary.includes('暂未找到'));

  // 清除 API Key
  const clrRes = await req(app, 'POST', '/api/settings', { aiClearApiKey: true });
  assert.strictEqual(clrRes.settings.aiHasApiKey, false);
  assert.strictEqual(clrRes.settings.aiApiKeyMasked, '');
});

test('Phase 1 安全加固回归：路径越界、EPUB XSS 头、Key 防外泄、会话吊销、IPv6 SSRF 与强制 SHA-256 更新', async () => {
  const http = require('http');
  const { Library } = require('../app/lib/library');
  const { isPrivateHost, isCloudMetadataHost } = require('../app/lib/script-sandbox');
  const { maskProxyUrl } = require('../app/lib/proxy');
  const updater = require('../app/lib/updater');

  // 1. 书库路径穿越与任意文件读取阻断
  const libDir = copySample('sec-p0-lib');
  const dataDir = freshDir('sec-p0-data');
  fs.mkdirSync(path.join(libDir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(libDir, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n');
  const libObj = new Library(libDir);
  assert.throws(() => libObj.saveBook({ id: '../evil', title: '恶意书' }), /无效的书目 id/);
  assert.throws(() => libObj.saveBook({ title: '越界正文', file: '../secret.txt' }), /路径超出书库范围/);
  assert.throws(() => libObj.saveBook({ title: '越界目录正文', file: 'library.json' }), /路径必须位于 books\//);
  assert.throws(() => libObj.saveBook({ title: '越界封面', cover: 'books/test.png' }), /路径必须位于 covers\//);
  assert.throws(() => libObj.saveFinding({ id: '../../escape', title: '越界找书' }), /无效的.*id/i);

  let aiExfilCalls = 0;
  const app = createApp({
    dataDir,
    libraryPath: libDir,
    aiFetch: async (url, opts) => {
      aiExfilCalls++;
      return { status: 200, text: JSON.stringify({ choices: [{ message: { content: 'OK:' + (opts.headers.Authorization || '') } }] }) };
    },
  });
  app.setPort(PORT);

  // 阻断 file:.git/config 与 file:library.json 下载
  await assert.rejects(req(app, 'GET', '/api/book/download?key=file:.git/config'), /books\/|越界|无效|允许/);
  await assert.rejects(req(app, 'GET', '/api/book/download?key=file:library.json'), /books\/|越界|无效|允许/);

  // 2. GET /api/book/epub 强制 text/plain + CSP sandbox 防同源 XSS
  const rawCall = (targetApp, method, url, body, headers = {}) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const hdrs = {
      host: `127.0.0.1:${PORT}`,
      'x-novelreader': '1',
      ...(data ? { 'content-type': 'application/json' } : {}),
    };
    for (const [k, v] of Object.entries(headers)) hdrs[k.toLowerCase()] = v;
    const reqStream = Readable.from(data ? [data] : []);
    const remoteAddress = headers._remoteAddr || '127.0.0.1';
    delete hdrs._remoteaddr;
    Object.assign(reqStream, { method, url, headers: hdrs, socket: { remoteAddress } });
    return new Promise((resolve, reject) => {
      const res = {
        headersSent: false, statusCode: 200, headers: {},
        writeHead(status, h) { this.statusCode = status; this.headers = h; this.headersSent = true; },
        end(buf) {
          buf = buf || Buffer.alloc(0);
          const isJson = String(this.headers['Content-Type'] || '').includes('json');
          resolve({ status: this.statusCode, headers: this.headers, data: isJson ? JSON.parse(buf.toString('utf8')) : buf });
        },
      };
      targetApp.handler(reqStream, res).catch(reject);
    });
  };
  const scan = await req(app, 'GET', '/api/library/scan');
  const epubBook = scan.books.find((b) => b.format === 'epub');
  const epubInfo = await req(app, 'GET', `/api/book/info?key=${encodeURIComponent(epubBook.key)}`);
  const epubRes = await rawCall(app, 'GET', `/api/book/epub?key=${encodeURIComponent(epubBook.key)}&p=${encodeURIComponent(epubInfo.units[0].path)}`);
  assert.strictEqual(epubRes.status, 200);
  assert.strictEqual(epubRes.headers['Content-Type'], 'text/plain; charset=utf-8');
  assert.ok(String(epubRes.headers['Content-Security-Policy'] || '').includes("default-src 'none'"));
  assert.ok(String(epubRes.headers['Content-Security-Policy'] || '').includes('sandbox'));
  assert.strictEqual(epubRes.headers['X-Content-Type-Options'], 'nosniff');

  // 3. POST /api/ai/test 禁止把已保存 Key 发往不同源 Base URL
  await req(app, 'POST', '/api/settings', {
    aiProvider: 'openai',
    aiBaseUrl: 'https://api.example.com/v1',
    aiModel: 'mock-1',
    aiApiKey: 'sk-keep-me-private-9999',
  });
  await assert.rejects(
    req(app, 'POST', '/api/ai/test', { aiBaseUrl: 'https://evil.example.net/v1' }),
    /密钥安全|重新填写 API Key/
  );
  assert.strictEqual(aiExfilCalls, 0);

  // 4. GET /api/sites/state 在关闭脚本时依然脱敏密码/Token 字段
  await req(app, 'POST', '/api/settings', { enableSourceScripts: true });
  const impState = await req(app, 'POST', '/api/sites/import-json', {
    json: JSON.stringify([{
      bookSourceName: '动态登录UI测试源',
      bookSourceUrl: 'https://dynlogin.example.com',
      loginUi: '@js:JSON.stringify([{name:"线路",type:"text"}])',
      searchUrl: '/s?q={{key}}',
      ruleSearch: { bookList: 'div', name: 'a@text' },
      ruleToc: { chapterList: 'li', chapterName: 'a@text', chapterUrl: 'a@href' },
      ruleContent: { content: 'div.c@text' },
    }]),
  });
  const dynSite = impState.library.sites.find((s) => s.name === '动态登录UI测试源');
  assert.ok(dynSite);
  app.store.saveSourceState('https://dynlogin.example.com', {
    loginInfo: { '用户名': 'alice', '密码': 'super-secret-pwd', apiToken: 'tok-abc' },
  });
  await req(app, 'POST', '/api/settings', { enableSourceScripts: false });
  const stResp = await req(app, 'GET', `/api/sites/state?siteId=${encodeURIComponent(dynSite.id)}`);
  assert.strictEqual(stResp.loginInfo['用户名'], 'alice');
  assert.strictEqual(stResp.loginInfo['密码'], undefined);
  assert.strictEqual(stResp.loginInfo.apiToken, undefined);
  assert.ok(stResp.savedPasswords.includes('密码'));
  assert.ok(stResp.savedPasswords.includes('apiToken'));

  // 5. Proxy 凭据脱敏 + IPv6 SSRF 校验
  assert.strictEqual(maskProxyUrl('http://alice:s3cr3t@127.0.0.1:7897'), 'http://127.0.0.1:7897');
  assert.strictEqual(isPrivateHost('::ffff:7f00:1'), true);
  assert.strictEqual(isPrivateHost('[::ffff:a9fe:a9fe]'), true);
  assert.strictEqual(isPrivateHost('0:0:0:0:0:ffff:7f00:1'), true);
  assert.strictEqual(isPrivateHost('fe80::1'), true);
  assert.strictEqual(isPrivateHost('febf::1'), true);
  assert.strictEqual(isPrivateHost('ff02::1'), true);
  assert.strictEqual(isCloudMetadataHost('169.254.169.254'), true);
  assert.strictEqual(isCloudMetadataHost('::ffff:a9fe:a9fe'), true);
  assert.strictEqual(isCloudMetadataHost('metadata.google.internal'), true);
  assert.strictEqual(isPrivateHost('93.184.216.34'), false);
  assert.strictEqual(isPrivateHost('2606:2800:220:1:248:1893:25c8:1946'), false);

  // 6. 服务端模式深度加固：会话吊销、XFF 最右侧 IP 限流、Host 健康检查豁免、桌面接口/路径屏蔽与 SSRF
  const remoteApp = createApp({
    dataDir: freshDir('sec-remote-data'),
    libraryPath: libDir,
    password: 'p0-remote-password',
    remoteMode: true,
    allowedHosts: 'novel.example.com',
    trustProxy: true,
  });

  // 6a. 仅配置域名时，本机回环健康检查 /api/ping 仍放行；外部伪造 Host: 127.0.0.1 拒绝
  const localPing = await rawCall(remoteApp, 'GET', '/api/ping', undefined, { Host: '127.0.0.1:17890', _remoteAddr: '127.0.0.1' });
  assert.strictEqual(localPing.status, 200);
  const spoofPing = await rawCall(remoteApp, 'GET', '/api/ping', undefined, { Host: '127.0.0.1:17890', _remoteAddr: '10.0.0.5' });
  assert.strictEqual(spoofPing.status, 403);

  // 6b. 伪造 X-Forwarded-For 左侧 IP 无法绕过 10 次限流（取最右侧反代追加 IP）
  for (let i = 0; i < 10; i++) {
    const r = await rawCall(remoteApp, 'POST', '/api/auth/login', { password: 'bad' }, {
      Host: 'novel.example.com',
      'X-Forwarded-For': `198.51.100.${i + 1}, 203.0.113.77`,
    });
    assert.strictEqual(r.status, 401);
  }
  const rateBlocked = await rawCall(remoteApp, 'POST', '/api/auth/login', { password: 'p0-remote-password' }, {
    Host: 'novel.example.com',
    'X-Forwarded-For': '198.51.100.99, 203.0.113.77',
  });
  assert.strictEqual(rateBlocked.status, 429);

  // 6c. 正常登录 -> 隐藏 dataDir -> 屏蔽 libraryPath/open/update/file:// -> 退出后吊销旧 Cookie
  const loginOk = await rawCall(remoteApp, 'POST', '/api/auth/login', { password: 'p0-remote-password' }, {
    Host: 'novel.example.com',
    'X-Forwarded-For': '203.0.113.88',
  });
  assert.strictEqual(loginOk.status, 200);
  const cookiePair = String(loginOk.headers['Set-Cookie'] || '').split(';')[0];

  const remState = await rawCall(remoteApp, 'GET', '/api/state', undefined, { Host: 'novel.example.com', Cookie: cookiePair });
  assert.strictEqual(remState.status, 200);
  assert.strictEqual(remState.data.dataDir, '');

  const prevLibPath = remoteApp.store.settings.libraryPath;
  await rawCall(remoteApp, 'POST', '/api/settings', { libraryPath: '/etc', fontSize: 22 }, { Host: 'novel.example.com', Cookie: cookiePair });
  assert.strictEqual(remoteApp.store.settings.libraryPath, prevLibPath);
  assert.strictEqual(remoteApp.store.settings.fontSize, 22);

  for (const [m, u, b] of [
    ['POST', '/api/library/open', { path: libDir }],
    ['GET', '/api/app/update/info', undefined],
    ['GET', '/api/app/update/check', undefined],
  ]) {
    const r = await rawCall(remoteApp, m, u, b, { Host: 'novel.example.com', Cookie: cookiePair });
    assert.strictEqual(r.status, 403, `remoteMode should block ${m} ${u}`);
  }
  const fileGit = await rawCall(remoteApp, 'POST', '/api/library/connect', { url: 'file:///etc/passwd' }, { Host: 'novel.example.com', Cookie: cookiePair });
  assert.strictEqual(fileGit.status, 400);

  const ssrfPreview = await rawCall(remoteApp, 'POST', '/api/sites/import-preview', { url: 'http://127.0.0.1:1/secret.json' }, { Host: 'novel.example.com', Cookie: cookiePair });
  assert.strictEqual(ssrfPreview.status, 403);

  const logoutRes = await rawCall(remoteApp, 'POST', '/api/auth/logout', {}, { Host: 'novel.example.com', Cookie: cookiePair });
  assert.strictEqual(logoutRes.status, 200);
  const replay = await rawCall(remoteApp, 'GET', '/api/state', undefined, { Host: 'novel.example.com', Cookie: cookiePair });
  assert.strictEqual(replay.status, 401);

  // 7. 自动更新强制要求 SHA256SUMS 且限制官方 GitHub 域名
  const updRoot = freshDir('sec-upd-root');
  fs.writeFileSync(path.join(updRoot, 'package.json'), JSON.stringify({ name: 'novel-reader', version: '0.1.0', repository: 'ReElaine/NovelReader' }));
  fs.writeFileSync(path.join(updRoot, 'install-meta.json'), JSON.stringify({ channel: 'release', repo: 'ReElaine/NovelReader', version: '0.1.0' }));
  let mode = 'no-sha';
  let srvBase = '';
  const updSrv = http.createServer((mreq, mres) => {
    mres.writeHead(200, { 'Content-Type': 'application/json' });
    const assetUrl = mode === 'bad-host' ? 'https://evil.example.com/NovelReader-Setup.exe' : `${srvBase}/dl/setup.exe`;
    const assets = [{ name: `NovelReader-Setup-v0.2.0-win-${process.arch}.exe`, size: 12, browser_download_url: assetUrl }];
    if (mode === 'bad-host') assets.push({ name: 'SHA256SUMS.txt', size: 64, browser_download_url: `${srvBase}/dl/SHA256SUMS.txt` });
    mres.end(JSON.stringify({ tag_name: 'v0.2.0', assets }));
  });
  await new Promise((r) => updSrv.listen(0, '127.0.0.1', r));
  srvBase = `http://127.0.0.1:${updSrv.address().port}`;
  try {
    await assert.rejects(
      updater.applyUpdate(updRoot, { dataDir: freshDir('sec-upd-data1'), apiBase: srvBase }),
      /缺少 SHA256SUMS/
    );
    mode = 'bad-host';
    await assert.rejects(
      updater.applyUpdate(updRoot, { dataDir: freshDir('sec-upd-data2'), apiBase: srvBase }),
      /不安全的更新下载地址/
    );
  } finally {
    updSrv.close();
  }
});

test('Phase 2 健壮性与找书管理回归：JSON 损坏备份告警、找书删改/撤销/合并、多页目录缺页标记与并发隔离', async () => {
  const http = require('http');

  // 1. 损坏 progress.json 自动备份且 GET /api/state 返回告警，不静默清空
  const libDir = copySample('p2-lib');
  const libDir2 = copySample('p2-lib-2');
  const dataDir = freshDir('p2-data');
  fs.writeFileSync(path.join(dataDir, 'progress.json'), '{broken-json', 'utf8');

  let aiShouldFail = true;
  const app = createApp({
    dataDir,
    libraryPath: libDir,
    aiFetch: async () => {
      if (aiShouldFail) return { status: 429, text: JSON.stringify({ error: { message: 'rate limited' } }) };
      return {
        status: 200,
        text: JSON.stringify({
          choices: [{
            message: {
              content: '找到一本：\n```json\n' + JSON.stringify({
                candidates: [{
                  title: '星海守望者',
                  author: '示例作者甲',
                  sources: [{ platform: '示例站', url: 'https://books.example.com/star-watcher' }],
                  evidence: [{ clue: '星海', chapter: '第1章', detail: '吻合' }],
                }],
              }) + '\n```',
            },
          }],
        }),
      };
    },
  });
  app.setPort(PORT);

  const st0 = await req(app, 'GET', '/api/state');
  assert.ok(Array.isArray(st0.warnings) && st0.warnings.length >= 1);
  assert.ok(st0.warnings[0].includes('progress.json'));
  const corruptFiles = fs.readdirSync(dataDir).filter((f) => f.startsWith('progress.json.corrupt.'));
  assert.strictEqual(corruptFiles.length, 1);

  // 2. 快速 AI 找书失败时不留下孤儿 to-find 记录
  await req(app, 'POST', '/api/settings', {
    aiProvider: 'openai',
    aiBaseUrl: 'https://api.example.com/v1',
    aiModel: 'mock-p2',
    aiApiKey: 'sk-test-p2-1234',
  });
  const beforeFinds = fs.readdirSync(path.join(libDir, 'to-find')).length;
  await assert.rejects(req(app, 'POST', '/api/find/ask', { query: '孤儿防呆测试线索' }), /429|rate limited/);
  assert.strictEqual(fs.readdirSync(path.join(libDir, 'to-find')).length, beforeFinds);

  // 3. 找书完整 CRUD：成功创建 -> 排除 -> 撤销排除 -> 删回复存档 -> 转正合并已有书 -> 幂等重确认 -> 删除待找记录
  aiShouldFail = false;
  const askOk = await req(app, 'POST', '/api/find/ask', { query: '星海守望者线索', genre: '科幻' });
  const findId = askOk.record.id;
  const candId = askOk.record.candidates[0].id;
  assert.strictEqual(askOk.record.aiReplies.length, 1);

  const rej = await req(app, 'POST', '/api/find/reject', { id: findId, candidateId: candId, reason: '误点排除' });
  assert.strictEqual(rej.record.candidates[0].status, '已排除');
  assert.strictEqual(rej.record.excluded.length, 1);

  const unrej = await req(app, 'POST', '/api/find/unreject', { id: findId, candidateId: candId });
  assert.strictEqual(unrej.record.candidates[0].status, '待核实');
  assert.strictEqual(unrej.record.excluded.length, 0);

  const delRep = await req(app, 'POST', '/api/find/delete-reply', { id: findId, index: 0 });
  assert.strictEqual(delRep.record.aiReplies.length, 0);
  assert.strictEqual(delRep.record.candidates.length, 1);

  // 先在书架建同名同作者书，确认转正时自动合并而非新建重复书
  const preBook = await req(app, 'POST', '/api/book/save', { title: '星海守望者', author: '示例作者甲' });
  const booksBeforeConfirm = preBook.library.books.length;
  const conf1 = await req(app, 'POST', '/api/find/confirm', { id: findId, candidateId: candId, verified: true });
  assert.strictEqual(conf1.merged, true);
  assert.strictEqual(conf1.book.id, preBook.book.id);
  assert.strictEqual(conf1.library.books.length, booksBeforeConfirm);

  // 幂等重复确认不会报错也不会重复建书
  const conf2 = await req(app, 'POST', '/api/find/confirm', { id: findId, candidateId: candId, verified: true });
  assert.strictEqual(conf2.book.id, preBook.book.id);

  // 删除待找记录
  const delFind = await req(app, 'POST', '/api/find/delete', { id: findId });
  assert.strictEqual(delFind.deleted, true);
  assert.ok(!delFind.library.findings.some((f) => f.id === findId));
  assert.ok(!fs.existsSync(path.join(libDir, askOk.record.recordPath)));

  // 4. POST /api/settings 修改 libraryPath 立即刷新服务端书库缓存
  await req(app, 'POST', '/api/settings', { libraryPath: libDir2 });
  const scan2 = await req(app, 'GET', '/api/library/scan');
  assert.strictEqual(path.resolve(scan2.root), path.resolve(libDir2));
  await req(app, 'POST', '/api/settings', { libraryPath: libDir });

  // 5. 多页目录第 2 页失败显式标记 incompleteToc，且并发拉取章节 vars 相互隔离不串章
  const mockSrv = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    if (u.pathname === '/toc/p1') {
      mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      mres.end(`
        <ul id="list">
          <li><a href="/ch/1">第一章 甲</a></li>
          <li><a href="/ch/2">第二章 乙</a></li>
          <li><a href="/ch/3">第三章 丙</a></li>
        </ul>
        <a class="next" href="/toc/p2">下一页</a>
      `);
      return;
    }
    if (u.pathname === '/toc/p2') {
      mres.writeHead(500, { 'Content-Type': 'text/plain' });
      mres.end('server error');
      return;
    }
    if (u.pathname.startsWith('/ch/')) {
      const n = u.pathname.slice(4);
      setTimeout(() => {
        mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        mres.end(`<div class="c" data-id="${n}">正文-${n}</div>`);
      }, n === '1' ? 60 : 10);
      return;
    }
    mres.writeHead(404);
    mres.end('not found');
  });
  await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockSrv.address().port}`;
  try {
    await req(app, 'POST', '/api/settings', { enableSourceScripts: true });
    const imp = await req(app, 'POST', '/api/sites/import-json', {
      json: JSON.stringify([{
        bookSourceName: '并发隔离与缺页目录测试源',
        bookSourceUrl: baseUrl,
        searchUrl: '/s?q={{key}}',
        ruleSearch: { bookList: 'div', name: 'a@text' },
        ruleToc: {
          chapterList: 'id.list@tag.li',
          chapterName: 'tag.a@text',
          chapterUrl: 'tag.a@href',
          nextTocUrl: '@css:a.next@href',
        },
        ruleContent: {
          content: 'div.c@text@js:java.put("ch", result); java.get("ch") + "::" + chapter.title',
        },
      }]),
    });
    const site = imp.library.sites.find((s) => s.name === '并发隔离与缺页目录测试源');
    const picked = await req(app, 'POST', '/api/discover/pick', {
      sourceId: site.id, sourceName: site.name, title: '并发隔离传', url: `${baseUrl}/toc/p1`,
    });
    const pulled = await req(app, 'POST', '/api/book/pull-txt', { id: picked.book.id, sourceId: site.id });
    assert.strictEqual(pulled.chapterStats.incompleteToc, true);
    assert.strictEqual(pulled.chapterStats.failedTocPages, 1);
    const txtText = fs.readFileSync(path.join(libDir, pulled.book.file), 'utf8');
    assert.ok(txtText.includes('正文-1::第一章 甲'));
    assert.ok(txtText.includes('正文-2::第二章 乙'));
    assert.ok(txtText.includes('正文-3::第三章 丙'));
  } finally {
    mockSrv.close();
  }
});

test('Phase 4 功能补齐与边界收尾回归：换源阅读、资产清理/关联、缓存管理、书源导出、Git 冲突恢复与解析边界', async () => {
  const http = require('http');
  const { execFileSync } = require('child_process');
  const { pathToFileURL } = require('url');
  const epub = require('../app/lib/epub');
  const txt = require('../app/lib/txt');
  const { ZipReader } = require('../app/lib/zip');

  // 1. 解析器边界兜底：非法数字实体不抛错、仅卷标题 TXT 退化分块、损坏 ZIP 明确拒绝
  assert.doesNotThrow(() => epub.textOf('<em>星光&#99999999;书目&#x110000;</em>'));
  assert.ok(epub.textOf('<em>星光&#99999999;书目</em>').includes('星光'));
  const volOnly = txt.splitChapters(['第一卷 序幕', '', '第二卷 终章']);
  assert.ok(volOnly.units.length >= 1);
  assert.throws(() => new ZipReader(Buffer.from('not a valid zip file')), /ZIP|EOCD|格式|无效/i);

  // 2. 在线多书源换源 + 缓存统计与清理 + 资产清理/关联 + 进度重置 + 书源导出 + 死接口移除
  const mockSrv = http.createServer((mreq, mres) => {
    const u = new URL(mreq.url, 'http://127.0.0.1');
    mres.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (u.pathname === '/a/book') {
      mres.end('<ul id="list"><li><a href="/a/ch1">第1章 初遇</a></li><li><a href="/a/ch2">第2章 启程</a></li></ul>');
      return;
    }
    if (u.pathname === '/a/ch1') { mres.end('<div class="c">来自源甲的第一章正文。</div>'); return; }
    if (u.pathname === '/a/ch2') { mres.end('<div class="c">来自源甲的第二章正文。</div>'); return; }
    if (u.pathname === '/b/book') {
      mres.end('<ul id="list"><li><a href="/b/ch1">第1章 初遇</a></li><li><a href="/b/ch2">第2章 启程</a></li></ul>');
      return;
    }
    if (u.pathname === '/b/ch1') { mres.end('<div class="c">来自源乙的第一章精校正文。</div>'); return; }
    if (u.pathname === '/b/ch2') { mres.end('<div class="c">来自源乙的第二章精校正文。</div>'); return; }
    mres.writeHead(404);
    mres.end('not found');
  });
  await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${mockSrv.address().port}`;

  const libDir = copySample('p4-lib');
  const dataDir = freshDir('p4-data');
  const app = createApp({ dataDir, libraryPath: libDir });
  app.setPort(PORT);

  const rawCall = (method, url, body) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const reqStream = Readable.from(data ? [data] : []);
    Object.assign(reqStream, {
      method,
      url,
      headers: {
        host: `127.0.0.1:${PORT}`,
        'x-novelreader': '1',
        ...(data ? { 'content-type': 'application/json' } : {}),
      },
      socket: { remoteAddress: '127.0.0.1' },
    });
    return new Promise((resolve, reject) => {
      const res = {
        headersSent: false, statusCode: 200, headers: {},
        writeHead(status, h) { this.statusCode = status; this.headers = h; this.headersSent = true; },
        end(buf) { resolve({ status: this.statusCode, headers: this.headers, buf: buf || Buffer.alloc(0) }); },
      };
      app.handler(reqStream, res).catch(reject);
    });
  };

  try {
    // 已移除死接口 POST /api/sites/presets
    const deadPreset = await rawCall('POST', '/api/sites/presets', {});
    assert.strictEqual(deadPreset.status, 404);

    // 导入两个在线书源（用不同 host 别名避免 URL 合并：127.0.0.1 与 localhost）
    const baseUrlB = `http://localhost:${mockSrv.address().port}`;
    const imp = await req(app, 'POST', '/api/sites/import-json', {
      json: JSON.stringify([
        {
          bookSourceName: '测试源甲',
          bookSourceUrl: baseUrl,
          searchUrl: '/a/s?q={{key}}',
          ruleSearch: { bookList: 'div', name: 'a@text' },
          ruleToc: { chapterList: 'id.list@tag.li', chapterName: 'tag.a@text', chapterUrl: 'tag.a@href' },
          ruleContent: { content: 'div.c@text' },
        },
        {
          bookSourceName: '测试源乙',
          bookSourceUrl: baseUrlB,
          searchUrl: '/b/s?q={{key}}',
          ruleSearch: { bookList: 'div', name: 'a@text' },
          ruleToc: { chapterList: 'id.list@tag.li', chapterName: 'tag.a@text', chapterUrl: 'tag.a@href' },
          ruleContent: { content: 'div.c@text' },
        },
      ]),
    });
    const siteA = imp.library.sites.find((s) => s.name === '测试源甲');
    const siteB = imp.library.sites.find((s) => s.name === '测试源乙');
    assert.ok(siteA && siteB);

    // 创建绑定双在线源的书籍
    const saved = await req(app, 'POST', '/api/book/save', {
      title: '双源换读记',
      author: '示例作者',
      sources: [
        { platform: '测试源甲', url: `${baseUrl}/a/book` },
        { platform: '测试源乙', url: `${baseUrlB}/b/book` },
      ],
    });
    const bookId = saved.book.id;
    assert.strictEqual(saved.book.onlineSources.length, 2);

    // 默认打开为源甲
    const infoA = await req(app, 'GET', `/api/book/info?key=${encodeURIComponent(bookId)}`);
    assert.strictEqual(infoA.format, 'online');
    assert.strictEqual(infoA.sourceId, siteA.id);
    assert.strictEqual(infoA.onlineSources.length, 2);
    const chA = await req(app, 'GET', `/api/book/online-chapter?key=${encodeURIComponent(bookId)}&i=0`);
    assert.ok(chA.paragraphs[0].includes('来自源甲'));

    // 切换到源乙并记住偏好
    const infoB = await req(app, 'GET', `/api/book/info?key=${encodeURIComponent(bookId)}&sourceId=${encodeURIComponent(siteB.id)}`);
    assert.strictEqual(infoB.sourceId, siteB.id);
    const chB = await req(app, 'GET', `/api/book/online-chapter?key=${encodeURIComponent(bookId)}&i=0`);
    assert.ok(chB.paragraphs[0].includes('来自源乙'));

    // 保存阅读进度 -> 缓存统计大于 0 -> 清缓存保留进度
    await req(app, 'POST', '/api/progress', { key: bookId, unit: 1, ratio: 0.5, title: '第2章 启程', percent: 75, sourceId: siteB.id });
    const cacheBefore = await req(app, 'GET', '/api/cache/info');
    assert.ok(cacheBefore.bytes > 0 && cacheBefore.files >= 1);
    const cacheCleared = await req(app, 'POST', '/api/cache/clear', {});
    assert.strictEqual(cacheCleared.cleared, true);
    assert.ok(cacheCleared.freedBytes > 0);
    const cacheAfter = await req(app, 'GET', '/api/cache/info');
    assert.strictEqual(cacheAfter.bytes, 0);
    const scanAfterCache = await req(app, 'GET', '/api/library/scan');
    assert.strictEqual(scanAfterCache.progress[bookId].unit, 1);
    assert.strictEqual(scanAfterCache.progress[bookId].sourceId, siteB.id);

    // 重置阅读进度
    const resetRes = await req(app, 'POST', '/api/progress/reset', { key: bookId, id: bookId });
    assert.strictEqual(resetRes.ok, true);
    assert.strictEqual(resetRes.library.progress[bookId], undefined);

    // 上传自定义封面 -> 移除自定义封面
    const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    const upCov = await new Promise((resolve, reject) => {
      const r = Readable.from([png1x1]);
      Object.assign(r, {
        method: 'POST',
        url: `/api/book/cover?id=${encodeURIComponent(bookId)}`,
        headers: { host: `127.0.0.1:${PORT}`, 'x-novelreader': '1', 'content-type': 'image/png' },
        socket: { remoteAddress: '127.0.0.1' },
      });
      const res = {
        headersSent: false, statusCode: 200, headers: {},
        writeHead(status, h) { this.statusCode = status; this.headers = h; this.headersSent = true; },
        end(buf) { resolve({ status: this.statusCode, data: JSON.parse(buf.toString('utf8')) }); },
      };
      app.handler(r, res).catch(reject);
    });
    assert.strictEqual(upCov.status, 200);
    assert.ok(upCov.data.book.coverExists);
    const covAbs = path.join(libDir, upCov.data.book.cover);
    assert.ok(fs.existsSync(covAbs));

    const clrCov = await req(app, 'POST', '/api/book/clear-asset', { id: bookId, kind: 'cover' });
    assert.strictEqual(clrCov.removed, true);
    assert.ok(!clrCov.book.cover);
    assert.ok(!fs.existsSync(covAbs));

    // 未编目文件关联到已有书目并迁移进度 -> 仅移除本地正文保留书目与在线源
    fs.writeFileSync(path.join(libDir, 'books', 'unbound-p4.txt'), '第一章 未编目\n\n测试正文内容。\n', 'utf8');
    const uncatKey = 'file:books/unbound-p4.txt';
    await req(app, 'POST', '/api/progress', { key: uncatKey, unit: 0, ratio: 0.4, title: '第一章 未编目', percent: 40 });
    const linked = await req(app, 'POST', '/api/book/link-uncataloged', { targetId: bookId, file: 'books/unbound-p4.txt' });
    assert.strictEqual(linked.book.file, 'books/unbound-p4.txt');
    assert.strictEqual(linked.library.progress[bookId].title, '第一章 未编目');
    assert.strictEqual(linked.library.progress[uncatKey], undefined);

    const clrFile = await req(app, 'POST', '/api/book/clear-asset', { id: bookId, kind: 'file' });
    assert.strictEqual(clrFile.removed, true);
    assert.ok(!clrFile.book.file);
    assert.strictEqual(clrFile.book.canReadOnline, true);
    assert.ok(!fs.existsSync(path.join(libDir, 'books', 'unbound-p4.txt')));

    // 导出书源 JSON
    const exp = await rawCall('GET', '/api/sites/export');
    assert.strictEqual(exp.status, 200);
    assert.ok(String(exp.headers['Content-Disposition'] || '').includes('novelreader-sites.json'));
    const expSites = JSON.parse(exp.buf.toString('utf8'));
    assert.ok(Array.isArray(expSites) && expSites.some((s) => s.id === siteA.id));
  } finally {
    mockSrv.close();
  }

  // 3. Git 同步冲突检测 (409) 与一键恢复（theirs 备份恢复 + ours 合并保留）
  const g = (args, cwd) => execFileSync('git', args, { cwd, windowsHide: true });
  const bareDir = freshDir('p4-git-bare.git');
  g(['init', '--bare', '-b', 'main', bareDir], ROOT);
  const remoteUrl = pathToFileURL(bareDir).href;

  const dataA = freshDir('p4-git-data-a');
  const dataB = freshDir('p4-git-data-b');
  const appA = createApp({ dataDir: dataA });
  const appB = createApp({ dataDir: dataB });
  appA.setPort(PORT);
  appB.setPort(PORT);

  const cA = await req(appA, 'POST', '/api/library/connect', { url: remoteUrl, name: '冲突测试库' });
  g(['config', 'user.name', 'DevA'], cA.library.root);
  g(['config', 'user.email', 'a@example.com'], cA.library.root);
  await req(appA, 'POST', '/api/library/sync/push', { message: 'init' });

  const cB = await req(appB, 'POST', '/api/library/connect', { url: remoteUrl });
  g(['config', 'user.name', 'DevB'], cB.library.root);
  g(['config', 'user.email', 'b@example.com'], cB.library.root);

  // A 修改 library.json 并推送；B 修改同一行产生冲突
  fs.writeFileSync(path.join(cA.library.root, 'library.json'), JSON.stringify({ name: '云端新版名', version: 1 }, null, 2) + '\n', 'utf8');
  await req(appA, 'POST', '/api/library/sync/push', { message: 'remote change' });

  fs.writeFileSync(path.join(cB.library.root, 'library.json'), JSON.stringify({ name: '本地旧版改动', version: 1 }, null, 2) + '\n', 'utf8');
  g(['add', 'library.json'], cB.library.root);
  g(['commit', '-m', 'local conflict'], cB.library.root);

  await assert.rejects(req(appB, 'POST', '/api/library/sync/pull', {}), /冲突/);

  // 策略 1：以云端为准（自动备份分支）
  const resTheirs = await req(appB, 'POST', '/api/library/sync/resolve', { strategy: 'theirs' });
  assert.ok(resTheirs.backupBranch && resTheirs.backupBranch.startsWith('backup/local-'));
  assert.strictEqual(resTheirs.library.name, '云端新版名');
  const branches = g(['branch', '--list', 'backup/*'], cB.library.root).toString('utf8');
  assert.ok(branches.includes(resTheirs.backupBranch));

  // 策略 2：再次制造冲突，选择保留本机并合并
  fs.writeFileSync(path.join(cA.library.root, 'library.json'), JSON.stringify({ name: '云端第三版', version: 1 }, null, 2) + '\n', 'utf8');
  await req(appA, 'POST', '/api/library/sync/push', { message: 'remote change 2' });

  fs.writeFileSync(path.join(cB.library.root, 'library.json'), JSON.stringify({ name: '本机优先版', version: 1 }, null, 2) + '\n', 'utf8');
  g(['add', 'library.json'], cB.library.root);
  g(['commit', '-m', 'local conflict 2'], cB.library.root);

  const resOurs = await req(appB, 'POST', '/api/library/sync/resolve', { strategy: 'ours' });
  assert.strictEqual(resOurs.library.name, '本机优先版');
  await req(appB, 'POST', '/api/library/sync/push', { message: 'push ours' });
});

test('自动更新网络容错：瞬断自动重试成功，持续失败返回清晰中文原因而非裸 fetch failed', async () => {
  const http = require('http');
  const crypto = require('crypto');
  const updater = require('../app/lib/updater');

  assert.ok(updater.describeNetError(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) })).includes('ECONNRESET'));

  const appDir = freshDir('upd-retry-root');
  const dataDir = freshDir('upd-retry-data');
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'novel-reader', version: '0.1.0', repository: 'ReElaine/NovelReader' }));
  fs.writeFileSync(path.join(appDir, 'install-meta.json'), JSON.stringify({ channel: 'release', repo: 'ReElaine/NovelReader', version: '0.1.0' }));

  const exeName = `NovelReader-Setup-v0.2.0-win-${process.arch}.exe`;
  const exeBuf = Buffer.from('MZ-fake-retry-installer-payload');
  const exeSha = crypto.createHash('sha256').update(exeBuf).digest('hex');

  let dlHits = 0;
  let alwaysDrop = false;
  let srvBase = '';
  const srv = http.createServer((mreq, mres) => {
    if (mreq.url === '/repos/ReElaine/NovelReader/releases/latest') {
      mres.writeHead(200, { 'Content-Type': 'application/json' });
      mres.end(JSON.stringify({
        tag_name: 'v0.2.0',
        assets: [
          { name: exeName, size: exeBuf.length, browser_download_url: `${srvBase}/dl/${exeName}` },
          { name: 'SHA256SUMS.txt', size: 128, browser_download_url: `${srvBase}/dl/SHA256SUMS.txt` },
        ],
      }));
      return;
    }
    if (mreq.url === '/dl/SHA256SUMS.txt') {
      mres.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      mres.end(`${exeSha}  ${exeName}\n`);
      return;
    }
    if (mreq.url === `/dl/${exeName}`) {
      dlHits++;
      if (alwaysDrop || dlHits === 1) {
        mreq.socket.destroy();
        return;
      }
      mres.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      mres.end(exeBuf);
      return;
    }
    mres.writeHead(404);
    mres.end('not found');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  srvBase = `http://127.0.0.1:${srv.address().port}`;

  try {
    // 1. 首次下载中途断连 -> 自动重试第 2 次成功
    let launchedPath = '';
    const ok = await updater.applyUpdate(appDir, {
      dataDir,
      apiBase: srvBase,
      launchInstaller: async (p) => { launchedPath = p; },
    });
    assert.strictEqual(ok.updated, true);
    assert.strictEqual(dlHits, 2);
    assert.ok(launchedPath && fs.existsSync(launchedPath));

    // 2. 持续断连 -> 抛出清晰中文 502 错误（包含「下载安装包失败」，绝不是裸 fetch failed）
    alwaysDrop = true;
    await assert.rejects(
      updater.applyUpdate(appDir, { dataDir, apiBase: srvBase, launchInstaller: async () => {} }),
      (err) => err && err.status === 502 && /下载安装包失败/.test(err.message) && !/^fetch failed$/i.test(err.message)
    );
  } finally {
    srv.close();
  }
});

test('AI 模型自动检测：支持 OpenAI / Gemini / Anthropic 解析过滤，且跨源禁止泄露已存 API Key', async () => {
  const ai = require('../app/lib/ai');

  // 1. 三协议模型列表 URL 与鉴权头构建校验
  const mOpen = ai.buildModelsRequest(ai.normalizeAiConfig({ aiProvider: 'openai', aiBaseUrl: 'https://relay.example.com/v1/chat/completions', aiApiKey: 'sk-open' }));
  assert.strictEqual(mOpen.url, 'https://relay.example.com/v1/models');
  assert.strictEqual(mOpen.headers.Authorization, 'Bearer sk-open');

  const mGem = ai.buildModelsRequest(ai.normalizeAiConfig({ aiProvider: 'gemini', aiApiKey: 'gm-key' }));
  assert.strictEqual(mGem.url, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100');
  assert.strictEqual(mGem.headers['x-goog-api-key'], 'gm-key');

  const mAnt = ai.buildModelsRequest(ai.normalizeAiConfig({ aiProvider: 'anthropic', aiApiKey: 'ak-key' }));
  assert.strictEqual(mAnt.url, 'https://api.anthropic.com/v1/models?limit=100');
  assert.strictEqual(mAnt.headers['x-api-key'], 'ak-key');

  // 2. 解析与非对话模型过滤校验（Gemini 过滤 embedding 并按新版本优先排序）
  const gemParsed = ai.parseModelsResponse('gemini', {
    models: [
      { name: 'models/text-embedding-004', displayName: 'Text Embedding', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-1.5-pro', displayName: 'Gemini 1.5 Pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
    ],
  });
  assert.strictEqual(gemParsed.length, 2);
  assert.strictEqual(gemParsed[0].id, 'gemini-2.5-flash');
  assert.strictEqual(gemParsed[0].label, 'Gemini 2.5 Flash');

  const openParsed = ai.parseModelsResponse('openai', {
    data: [{ id: 'text-embedding-3-small' }, { id: 'whisper-1' }, { id: 'gpt-4o-mini' }, { id: 'deepseek-chat' }],
  });
  assert.deepStrictEqual(openParsed.map((x) => x.id), ['deepseek-chat', 'gpt-4o-mini']);

  // 3. 端到端 POST /api/ai/models（无需预填 model 字段，并强制同源 Key 保护）
  const libDir = copySample('ai-models-lib');
  const dataDir = freshDir('ai-models-data');
  let fetchCalls = 0;
  const app = createApp({
    dataDir,
    libraryPath: libDir,
    aiFetch: async (url, init) => {
      fetchCalls++;
      assert.strictEqual(init.method, 'GET');
      if (url.includes('generativelanguage.googleapis.com')) {
        assert.strictEqual(init.headers['x-goog-api-key'], 'gm-saved-secret');
        return {
          status: 200,
          text: JSON.stringify({
            models: [
              { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
        };
      }
      return { status: 200, text: JSON.stringify({ data: [{ id: 'qwen2.5:14b' }] }) };
    },
  });
  app.setPort(PORT);

  await req(app, 'POST', '/api/settings', {
    aiProvider: 'gemini',
    aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    aiModel: '',
    aiApiKey: 'gm-saved-secret',
  });

  // 同源调用使用已保存 Key，不要求已填 model
  const rGem = await req(app, 'POST', '/api/ai/models', { aiProvider: 'gemini', aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta', aiModel: '' });
  assert.strictEqual(rGem.ok, true);
  assert.strictEqual(rGem.count, 2);
  assert.strictEqual(rGem.models[0].id, 'gemini-2.5-flash');

  // 跨源调用禁止复用已保存 Key
  const callsBefore = fetchCalls;
  await assert.rejects(
    req(app, 'POST', '/api/ai/models', { aiProvider: 'openai', aiBaseUrl: 'https://evil.example.net/v1' }),
    /密钥安全|重新填写 API Key/
  );
  assert.strictEqual(fetchCalls, callsBefore);

  // 本地 Ollama 无需 API Key 也可列举模型
  const rLocal = await req(app, 'POST', '/api/ai/models', { aiProvider: 'openai', aiBaseUrl: 'http://127.0.0.1:11434/v1' });
  assert.strictEqual(rLocal.count, 1);
  assert.strictEqual(rLocal.models[0].id, 'qwen2.5:14b');
});

test('Google Vertex AI（GCP 服务账号 JSON）：RS256 JWT 签发、OAuth2 换取令牌、脱敏存储、全球/区域端点与安全限制', async () => {
  const crypto = require('crypto');
  const ai = require('../app/lib/ai');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  const saObj = {
    type: 'service_account',
    project_id: 'demo-gcp-proj-123',
    private_key_id: 'kid-demo-1',
    private_key: privateKey,
    client_email: 'novelreader-ai@demo-gcp-proj-123.iam.gserviceaccount.com',
    token_uri: 'https://oauth2.googleapis.com/token',
  };
  const saJson = JSON.stringify(saObj);

  // 1. JWT 签名真实验证 + 脱敏不泄露私钥
  const parsedSa = ai.parseServiceAccountStrict(saJson);
  const jwt = ai.signServiceAccountJwt(parsedSa);
  const [h64, p64, s64] = jwt.split('.');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${h64}.${p64}`);
  verifier.end();
  assert.strictEqual(verifier.verify(publicKey, Buffer.from(s64.replace(/-/g, '+').replace(/_/g, '/'), 'base64')), true);
  const masked = ai.maskSecret(saJson);
  assert.ok(masked.includes('GCP 服务账号') && masked.includes('demo-gcp-proj-123') && !masked.includes('BEGIN PRIVATE KEY'));

  // 2. Global 与 Regional Vertex AI URL 解析
  assert.strictEqual(
    ai.resolveVertexModelUrl('https://aiplatform.googleapis.com/v1', 'gemini-2.5-flash', 'demo-gcp-proj-123'),
    'https://aiplatform.googleapis.com/v1/projects/demo-gcp-proj-123/locations/global/publishers/google/models/gemini-2.5-flash:generateContent'
  );
  assert.strictEqual(
    ai.resolveVertexModelUrl('https://us-central1-aiplatform.googleapis.com/v1', 'gemini-2.5-pro', 'demo-gcp-proj-123'),
    'https://us-central1-aiplatform.googleapis.com/v1/projects/demo-gcp-proj-123/locations/us-central1/publishers/google/models/gemini-2.5-pro:generateContent'
  );

  // 3. 安全限制：拦截非法 token_uri 与非 Google Vertex 主机
  const evilSa = JSON.stringify({ ...saObj, token_uri: 'https://evil.example.com/token' });
  assert.throws(() => ai.parseServiceAccountStrict(evilSa), /token_uri/);
  assert.throws(() => ai.validateAiConfig(ai.normalizeAiConfig({
    aiProvider: 'vertex',
    aiBaseUrl: 'https://evil.example.com/v1',
    aiModel: 'gemini-2.5-flash',
    aiApiKey: saJson,
  })), /aiplatform\.googleapis\.com/);

  // 4. 端到端测试：保存服务账号 JSON -> 脱敏 -> OAuth2 令牌交换 + 缓存复用 -> test + models + googleSearch
  const libDir = copySample('vertex-ai-lib');
  const dataDir = freshDir('vertex-ai-data');
  let oauthHits = 0;
  let genHits = 0;
  let lastGenReq = null;
  const app = createApp({
    dataDir,
    libraryPath: libDir,
    aiFetch: async (url, init) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        oauthHits++;
        assert.ok(String(init.body || '').includes('jwt-bearer'));
        return { status: 200, text: JSON.stringify({ access_token: 'ya29.mock-gcp-token', expires_in: 3600, token_type: 'Bearer' }) };
      }
      genHits++;
      lastGenReq = { url, headers: init.headers, body: JSON.parse(init.body) };
      return { status: 200, text: JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }) };
    },
  });
  app.setPort(PORT);

  const saved = await req(app, 'POST', '/api/settings', {
    aiProvider: 'vertex',
    aiBaseUrl: 'https://aiplatform.googleapis.com/v1',
    aiModel: 'gemini-2.5-flash',
    aiWebSearch: true,
    aiApiKey: saJson,
  });
  assert.strictEqual(saved.settings.aiProvider, 'vertex');
  assert.strictEqual(saved.settings.aiHasApiKey, true);
  assert.strictEqual(saved.settings.aiApiKey, '');
  assert.ok(saved.settings.aiApiKeyMasked.includes('demo-gcp-proj-123'));

  const modelsRes = await req(app, 'POST', '/api/ai/models', { aiProvider: 'vertex', aiBaseUrl: 'https://aiplatform.googleapis.com/v1' });
  assert.strictEqual(modelsRes.ok, true);
  assert.strictEqual(modelsRes.verifiedAuth, true);
  assert.ok(modelsRes.models.some((m) => m.id === 'gemini-2.5-flash'));
  assert.strictEqual(oauthHits, 1);

  const testRes = await req(app, 'POST', '/api/ai/test', {});
  assert.strictEqual(testRes.ok, true);
  assert.strictEqual(oauthHits, 1); // 命中内存令牌缓存，未重复请求 OAuth2
  assert.strictEqual(genHits, 1);
  assert.strictEqual(lastGenReq.headers.Authorization, 'Bearer ya29.mock-gcp-token');
  assert.strictEqual(
    lastGenReq.url,
    'https://aiplatform.googleapis.com/v1/projects/demo-gcp-proj-123/locations/global/publishers/google/models/gemini-2.5-flash:generateContent'
  );
  // 连通性测试关闭联网搜索且给足 maxOutputTokens >= 1024（避免思考模型触发 MAX_TOKENS）
  assert.strictEqual(lastGenReq.body.tools, undefined);
  assert.ok(lastGenReq.body.generationConfig.maxOutputTokens >= 1024);

  // 真实调用开启 webSearch 时应携带 googleSearch 工具
  const callRes = await ai.callAi({
    aiProvider: 'vertex',
    aiBaseUrl: 'https://aiplatform.googleapis.com/v1',
    aiModel: 'gemini-2.5-flash',
    aiWebSearch: true,
    aiApiKey: saJson,
  }, {
    prompt: '帮找小说',
    fetchImpl: async (url, init) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        return { status: 200, text: JSON.stringify({ access_token: 'ya29.mock-gcp-token', expires_in: 3600 }) };
      }
      lastGenReq = { url, headers: init.headers, body: JSON.parse(init.body) };
      return { status: 200, text: JSON.stringify({ candidates: [{ content: { parts: [{ thought: true, text: 'thinking' }, { text: '找到候选' }] } }] }) };
    },
  });
  assert.strictEqual(callRes.text, '找到候选');
  assert.ok(lastGenReq.body.tools && lastGenReq.body.tools[0].googleSearch);

  // 5. Vertex AI 同时兼容 AQ. Express API Key（使用 x-goog-api-key + /v1/publishers/google）
  let expReq = null;
  const expTest = await ai.testAiConnection({
    aiProvider: 'vertex',
    aiBaseUrl: 'https://aiplatform.googleapis.com/v1',
    aiModel: 'gemini-2.5-flash',
    aiApiKey: 'AQ.mock-express-key-123',
  }, {
    fetchImpl: async (url, init) => {
      expReq = { url, headers: init.headers, body: JSON.parse(init.body) };
      return { status: 200, text: JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }) };
    },
  });
  assert.strictEqual(expTest.ok, true);
  assert.strictEqual(expReq.headers['x-goog-api-key'], 'AQ.mock-express-key-123');
  assert.strictEqual(expReq.url, 'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent');
});

test('AI 找书稳定性：429 瞬时限流自动重试、代理超时不静默回退直连、四代模型列表与报错前先保存线索', async () => {
  const http = require('http');
  const ai = require('../app/lib/ai');

  // 1. Vertex 默认模型列表包含四代模型，且 gemini 协议指向 aiplatform.googleapis.com 时自动使用 googleSearch
  const listRes = await ai.listAiModels({
    aiProvider: 'vertex',
    aiBaseUrl: 'https://aiplatform.googleapis.com/v1',
    aiApiKey: 'AQ.mock-g4-key',
  });
  const ids = listRes.models.map((m) => m.id);
  assert.ok(ids.includes('gemini-4-carbon') && ids.includes('gemini-4-neon') && ids.includes('gemini-4-hydrogen'));
  const vReq = ai.buildRequest(ai.normalizeAiConfig({
    aiProvider: 'gemini',
    aiBaseUrl: 'https://aiplatform.googleapis.com/v1/publishers/google',
    aiModel: 'gemini-4-carbon',
    aiApiKey: 'AQ.mock-g4-key',
    aiWebSearch: true,
  }), { prompt: '测试' });
  assert.deepStrictEqual(JSON.parse(vReq.body).tools, [{ googleSearch: {} }]);

  // 2. callAi 遇到 429 瞬时限流自动退避重试；testAiConnection 不重试
  let attempts = 0;
  const retried = await ai.callAi({
    aiProvider: 'vertex',
    aiBaseUrl: 'https://aiplatform.googleapis.com/v1',
    aiModel: 'gemini-4-carbon',
    aiApiKey: 'AQ.mock-g4-key',
  }, {
    prompt: '找书',
    retries: 2,
    retryBaseMs: 5,
    fetchImpl: async () => {
      attempts++;
      if (attempts < 3) return { status: 429, text: JSON.stringify({ error: { message: 'Resource exhausted.' } }) };
      return { status: 200, text: JSON.stringify({ candidates: [{ content: { parts: [{ text: '找到啦' }] } }] }) };
    },
  });
  assert.strictEqual(attempts, 3);
  assert.strictEqual(retried.text, '找到啦');

  let pingAttempts = 0;
  await assert.rejects(
    ai.testAiConnection({
      aiProvider: 'vertex',
      aiBaseUrl: 'https://aiplatform.googleapis.com/v1',
      aiModel: 'gemini-4-neon',
      aiApiKey: 'AQ.mock-g4-key',
    }, {
      fetchImpl: async () => {
        pingAttempts++;
        return { status: 429, text: JSON.stringify({ error: { message: 'Resource exhausted.' } }) };
      },
    }),
    /HTTP 429/
  );
  assert.strictEqual(pingAttempts, 1);

  // 3. /api/find/ask 快速找书遇到 429 不在书库留下孤儿记录；已有记录重试遇到 429 保持原有记录完整
  const libDir = copySample('ai-err-preserve-lib');
  const dataDir = freshDir('ai-err-preserve-data');
  let mockFail = true;
  const app = createApp({
    dataDir,
    libraryPath: libDir,
    aiRetries: 0,
    aiFetch: async () => {
      if (mockFail) return { status: 429, text: JSON.stringify({ error: { message: 'Resource exhausted.' } }) };
      return {
        status: 200,
        text: JSON.stringify({
          candidates: [{ content: { parts: [{ text: '```json\n{"candidates":[{"title":"雾城旧梦","author":"示例作者","confidence":"高"}]}\n```' }] } }],
        }),
      };
    },
  });
  app.setPort(PORT);
  await req(app, 'POST', '/api/settings', {
    aiProvider: 'vertex',
    aiBaseUrl: 'https://aiplatform.googleapis.com/v1',
    aiModel: 'gemini-4-carbon',
    aiApiKey: 'AQ.mock-g4-key',
  });
  const beforeFiles = fs.readdirSync(path.join(libDir, 'to-find')).length;
  await assert.rejects(
    req(app, 'POST', '/api/find/ask', { query: '主角在雾城成立神秘聚会\n? 可能是克苏鲁风格', genre: '玄幻' }),
    (e) => e && e.status === 400 && /HTTP 429/.test(e.message)
  );
  assert.strictEqual(fs.readdirSync(path.join(libDir, 'to-find')).length, beforeFiles);

  // 手动保存的找书记录在 AI 失败时不会被破坏，恢复后可继续检索
  const savedRec = (await req(app, 'POST', '/api/find/save', {
    title: '雾城神秘聚会',
    clues: [{ text: '主角在雾城成立神秘聚会', certainty: '确定' }],
  })).record;
  await assert.rejects(req(app, 'POST', '/api/find/ask', { id: savedRec.id }), /HTTP 429/);
  mockFail = false;
  const okAsk = await req(app, 'POST', '/api/find/ask', { id: savedRec.id });
  assert.strictEqual(okAsk.added, 1);
  assert.strictEqual(okAsk.record.candidates[0].title, '雾城旧梦');

  // 4. 代理连接成功但上游超时时直接报 504 超时，不静默回退直连
  const slowProxy = http.createServer((_req, _res) => {
    // 故意挂起响应，触发代理超时
  });
  await new Promise((r) => slowProxy.listen(0, '127.0.0.1', r));
  const proxyPort = slowProxy.address().port;
  const savedEnv = {
    HTTP_PROXY: process.env.HTTP_PROXY,
    HTTPS_PROXY: process.env.HTTPS_PROXY,
    http_proxy: process.env.http_proxy,
    https_proxy: process.env.https_proxy,
    ALL_PROXY: process.env.ALL_PROXY,
    all_proxy: process.env.all_proxy,
  };
  try {
    process.env.HTTP_PROXY = `http://127.0.0.1:${proxyPort}`;
    process.env.HTTPS_PROXY = `http://127.0.0.1:${proxyPort}`;
    delete process.env.http_proxy;
    delete process.env.https_proxy;
    delete process.env.ALL_PROXY;
    delete process.env.all_proxy;
    const t0 = Date.now();
    await assert.rejects(
      ai.callAi({
        aiProvider: 'openai',
        aiBaseUrl: 'http://198.51.100.1/v1',
        aiModel: 'gpt-4o-mini',
        aiApiKey: 'sk-test-proxy',
      }, { prompt: 'ping', timeoutMs: 200, retries: 0 }),
      (e) => e && e.status === 504 && /AI 接口请求超时/.test(e.message)
    );
    assert.ok(Date.now() - t0 < 2500, '代理超时后不应静默回退直连造成长时间挂起');
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    slowProxy.close();
  }
});
