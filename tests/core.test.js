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
        if (this.statusCode >= 400) reject(Object.assign(new Error(isJson ? out.error : String(this.statusCode)), { status: this.statusCode }));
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
      mres.end(`<div id="content"><p>第一段文字。</p><p>去广告标记第二段文字。</p></div>`);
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
    assert.ok(ch1.text.includes('第一段文字'));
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

    const cleared = await req(app.port, 'POST', '/api/sites/clear', { driver: 'legado' });
    assert.ok(cleared.removed >= 3);
    assert.ok(!cleared.library.sites.some((s) => s.driver === 'legado'));
  } finally {
    mockServer.close();
  }
});
