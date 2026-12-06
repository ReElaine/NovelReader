'use strict';
// 生成示例书库 sample-library/（全部为自编内容）。用法：node tools/build-sample-library.js [目标目录]
const fs = require('fs');
const path = require('path');
const { createZip } = require('../app/lib/zip');
const { writeJson, writeFileAtomic } = require('../app/lib/util');
const { initLibrary } = require('../app/lib/library');

const target = path.resolve(process.argv[2] || path.join(__dirname, '..', 'sample-library'));

function fill(seed, n) {
  // 用若干自编句子拼出足够长的段落，方便测试滚动和进度恢复
  const pool = [
    '风从沙丘背面翻过来，带着细碎的星砂，在夜里闪着微光。',
    '她把地图摊在膝上，用指尖顺着那条早已褪色的墨线慢慢往前描。',
    '驼铃声断断续续，像有人在很远的地方数着他们走过的步子。',
    '没有人知道这条路通向哪里，只知道每一个走过的人都留下了一盏灯。',
    '他低声说，等天亮了就能看到那座塔，可天亮总是比想象中更远。',
    '营火噼啪作响，火星飞起来，混进头顶那片密得发亮的星河。',
    '远处传来低沉的潮声，明明身在沙海，却像站在岸边。',
    '她忽然笑了，说这一路最值钱的，大概是那些没用上的备用水囊。',
  ];
  const out = [];
  for (let i = 0; i < n; i++) {
    let p = '';
    for (let k = 0; k < 4; k++) p += pool[(seed * 7 + i * 3 + k) % pool.length];
    out.push(p);
  }
  return out;
}

function buildTxt() {
  const L = ['星砂旅人', '作者：示例作者甲', '', '内容简介：', '　　一个自编的示例故事，用来演示 TXT 章节识别、目录和阅读进度。', ''];
  const chapters = [
    ['第一卷 沙海', null],
    ['第一章 拾灯的人', ['　　林栖第一次见到那盏灯，是在沙海边缘的废弃驿站里。灯罩裂了一道缝，灯芯却还亮着。', '　　“别碰它。”角落里的老人说，“拿起来，就得一直走下去。”']],
    ['第二章 星砂', ['　　夜里的沙子会发光。老人说那是星星落下来的碎屑，林栖不信，却还是装了一小瓶。']],
    ['第三章 失路', ['　　第三天，指南针开始乱转。林栖把星砂倒在掌心，它们竟然朝着同一个方向缓缓流动。']],
    ['第二卷 潮声', null],
    ['第四章 沙海里的潮汐', ['　　他们听见了潮声。在离海最远的地方，沙丘像浪一样起伏。']],
    ['第五章 灯塔', ['　　塔顶没有灯。林栖把那盏旧灯放上去，整片沙海一下子亮了起来。']],
    ['尾声', ['　　后来，每个在沙海迷路的人，抬头都能看见一点光。']],
  ];
  chapters.forEach(([title, body], i) => {
    L.push(title, '');
    if (body) {
      L.push(...body);
      L.push(...fill(i, 24).map((p) => '　　' + p));
      L.push('');
    }
  });
  return L.join('\n') + '\n';
}

function xhtml(title, bodyHtml) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN" xml:lang="zh-CN">
<head><meta charset="UTF-8"/><title>${title}</title><link rel="stylesheet" type="text/css" href="../styles/book.css"/></head>
<body>
${bodyHtml}
</body>
</html>
`;
}

function buildEpub() {
  const chapters = [
    { id: 'c1', title: '第一章 雾里的港口', paras: ['港口终年起雾。守塔人说，雾是海在做梦。', '阿澄来到雾港的那天，灯塔已经熄了三年。'] },
    { id: 'c2', title: '第二章 守塔人的日记', paras: ['日记的最后一页只写了一句话：灯不是用来照船的，是用来让人记得回家。'] },
    { id: 'c3', title: '第三章 重新点灯', paras: ['阿澄爬上塔顶，雾在脚下翻涌。她划亮火柴，光沿着螺旋楼梯一层层亮起来。'] },
    { id: 'c4', title: '后记', paras: ['这是一本自编的示例 EPUB，用来演示 EPUB 自带目录、图片和阅读进度。'] },
  ];
  const files = [];
  files.push({ name: 'mimetype', data: 'application/epub+zip', store: true });
  files.push({ name: 'META-INF/container.xml', data: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
` });
  files.push({ name: 'OEBPS/styles/book.css', data: 'h1{text-align:center}.center{text-align:center}p{text-indent:2em}\n' });
  files.push({ name: 'OEBPS/images/lighthouse.svg', data: `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="200" viewBox="0 0 240 200">
<rect width="240" height="200" fill="#9fb3c8"/><polygon points="105,180 135,180 128,60 112,60" fill="#f4f1ea" stroke="#556"/>
<rect x="108" y="44" width="24" height="18" fill="#ffd36b" stroke="#556"/><polygon points="120,44 104,44 120,30 136,44" fill="#c0392b"/>
<polygon points="132,52 240,20 240,84" fill="#fff6c9" opacity=".6"/><rect y="176" width="240" height="24" fill="#3d5a73"/></svg>
` });
  files.push({ name: 'OEBPS/text/cover.xhtml', data: xhtml('雾港灯塔', `<h1>雾港灯塔</h1>
<p class="center">示例作者乙</p>
<div class="center"><img src="../images/lighthouse.svg" alt="灯塔插图"/></div>
<p class="center"><a href="chapter-2.xhtml#diary">直接跳到守塔人的日记</a></p>`) });
  chapters.forEach((c, i) => {
    const long = fill(i + 3, 22).map((p) => `<p>${p.replace(/沙海|沙丘|沙子/g, '雾海')}</p>`).join('\n');
    const anchor = c.id === 'c2' ? ' id="diary"' : '';
    files.push({ name: `OEBPS/text/chapter-${i + 1}.xhtml`, data: xhtml(c.title, `<h2${anchor}>${c.title}</h2>\n${c.paras.map((p) => `<p>${p}</p>`).join('\n')}\n${long}`) });
  });
  const navItems = chapters.map((c, i) => `      <li><a href="text/chapter-${i + 1}.xhtml">${c.title}</a></li>`).join('\n');
  files.push({ name: 'OEBPS/nav.xhtml', data: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN">
<head><meta charset="UTF-8"/><title>目录</title></head>
<body>
  <nav epub:type="toc" id="toc"><h1>目录</h1>
    <ol>
      <li><a href="text/cover.xhtml">封面</a></li>
      <li><a href="text/chapter-1.xhtml">正文</a>
        <ol>
${navItems}
        </ol>
      </li>
    </ol>
  </nav>
</body>
</html>
` });
  const ncxPoints = [['封面', 'text/cover.xhtml'], ...chapters.map((c, i) => [c.title, `text/chapter-${i + 1}.xhtml`])]
    .map(([t, src], i) => `    <navPoint id="np${i}" playOrder="${i + 1}"><navLabel><text>${t}</text></navLabel><content src="${src}"/></navPoint>`).join('\n');
  files.push({ name: 'OEBPS/toc.ncx', data: `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:sample-fog-harbor"/></head>
  <docTitle><text>雾港灯塔</text></docTitle>
  <navMap>
${ncxPoints}
  </navMap>
</ncx>
` });
  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="css" href="styles/book.css" media-type="text/css"/>',
    '<item id="img" href="images/lighthouse.svg" media-type="image/svg+xml"/>',
    '<item id="cover" href="text/cover.xhtml" media-type="application/xhtml+xml"/>',
    ...chapters.map((c, i) => `<item id="${c.id}" href="text/chapter-${i + 1}.xhtml" media-type="application/xhtml+xml"/>`),
  ].map((s) => '    ' + s).join('\n');
  const spine = ['cover', ...chapters.map((c) => c.id)].map((id) => `    <itemref idref="${id}"/>`).join('\n');
  files.push({ name: 'OEBPS/content.opf', data: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="zh-CN">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:sample-fog-harbor</dc:identifier>
    <dc:title>雾港灯塔</dc:title>
    <dc:creator>示例作者乙</dc:creator>
    <dc:language>zh-CN</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
${manifest}
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>
` });
  return createZip(files);
}

function main() {
  initLibrary(target, '示例小说库');
  writeJson(path.join(target, 'library.json'), { format: 'novel-library', version: 1, id: 'lib-sample-0001', name: '示例小说库' });
  writeFileAtomic(path.join(target, 'books', '星砂旅人 - 示例作者甲.txt'), buildTxt());
  fs.writeFileSync(path.join(target, 'books', '雾港灯塔 - 示例作者乙.epub'), buildEpub());

  writeJson(path.join(target, 'catalog', 'bk-sample-xingsha.json'), {
    id: 'bk-sample-xingsha',
    title: '星砂旅人',
    author: '示例作者甲',
    aliases: ['沙海拾灯'],
    tags: ['奇幻', '旅行', '完结', '示例'],
    status: '完结',
    summary: '自编示例：一个在沙海里拾到旧灯的人，一路走到灯塔。',
    sources: [
      { platform: '示例平台A', url: 'https://example.com/novel/xingsha', note: '示例链接' },
      { platform: '示例平台B', url: 'https://example.org/book/1001' },
    ],
    file: 'books/星砂旅人 - 示例作者甲.txt',
    addedAt: '2026-12-06',
    updatedAt: '2026-12-06',
  });
  writeJson(path.join(target, 'catalog', 'bk-sample-wugang.json'), {
    id: 'bk-sample-wugang',
    title: '雾港灯塔',
    author: '示例作者乙',
    aliases: [],
    tags: ['治愈', '完结', '示例'],
    status: '完结',
    summary: '自编示例 EPUB：雾港、守塔人的日记和重新点亮的灯。',
    sources: [{ platform: '示例平台A', url: 'https://example.com/novel/wugang' }],
    file: 'books/雾港灯塔 - 示例作者乙.epub',
    addedAt: '2026-12-06',
    updatedAt: '2026-12-06',
  });
  writeJson(path.join(target, 'catalog', 'bk-sample-chaoxi.json'), {
    id: 'bk-sample-chaoxi',
    title: '潮汐图书馆',
    author: '示例作者丙',
    aliases: ['退潮时开放'],
    tags: ['奇幻', '连载', '示例'],
    status: '连载',
    summary: '自编示例：只记录了原站入口、还没有本地正文的书。',
    sources: [
      { platform: '示例平台A', url: 'https://example.com/novel/chaoxi' },
      { platform: '示例平台C', url: 'https://example.net/b/42', note: '另一个平台的入口' },
    ],
    addedAt: '2026-12-06',
    updatedAt: '2026-12-06',
  });
  writeJson(path.join(target, 'to-find', 'q-sample-bingshuo.json'), {
    id: 'q-sample-bingshuo',
    title: '西幻：反派主角，前期有冰火两个手下',
    status: '寻找中',
    genre: '西幻',
    platformHints: ['番茄小说'],
    clues: [
      { text: '主角是反派', certainty: '确定' },
      { text: '前期有冰、火两个手下', certainty: '确定' },
      { text: '女主跟着主角四处历险', certainty: '确定' },
      { text: '有黑龙', certainty: '模糊' },
      { text: '有化形情节', certainty: '模糊' },
    ],
    evidenceRequired: ['前期有冰、火两个手下（请给出具体章节）'],
    excluded: [],
    candidates: [],
    notes: '可能是在番茄上看的，记不清书名。',
    createdAt: '2026-12-06',
    updatedAt: '2026-12-06',
  });
  writeJson(path.join(target, 'sites.json'), [
    {
      id: 'site-sample-a',
      name: '示例原站 A',
      kind: '正版原站',
      homeUrl: 'https://example.com/',
      searchUrl: 'https://example.com/search?q={q}',
      note: '自编示例原站，可点击「导入常用原站」一键添加真实常用站点',
    },
    {
      id: 'site-sample-b',
      name: '示例资源站 B',
      kind: '资源站',
      homeUrl: 'https://example.org/',
      searchUrl: 'https://example.org/s/{q}',
      note: '自编示例电子书资源站',
    },
    {
      id: 'site-sample-c',
      name: '示例书评站 C',
      kind: '书评社区',
      homeUrl: 'https://example.net/',
      searchUrl: 'https://example.net/find?kw={q}',
      note: '自编示例书评检索站',
    },
  ]);
  console.log('示例书库已生成：' + target);
}

if (require.main === module) main();
module.exports = { buildTxt, buildEpub };
