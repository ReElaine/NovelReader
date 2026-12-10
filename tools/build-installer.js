'use strict';
// 构建桌面端 Windows 安装包（零第三方依赖：csc.exe + 内置 ZIP 打包 + 可选内置 Node.js）。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { createZip } = require('../app/lib/zip');
const winShell = require('../app/lib/win-shell');
const { readJson } = require('../app/lib/util');

const ROOT = path.resolve(__dirname, '..');

function rmDirSafe(dir) {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) rmDirSafe(p);
    else fs.unlinkSync(p);
  }
  fs.rmdirSync(dir);
}

function buildIcoFromPng(pngBufs) {
  const count = pngBufs.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(count, 4);

  let offset = 6 + count * 16;
  const entries = [];
  const images = [];
  for (const png of pngBufs) {
    const w = png.readUInt32BE(16);
    const h = png.readUInt32BE(20);
    const e = Buffer.alloc(16);
    e[0] = w >= 256 ? 0 : w;
    e[1] = h >= 256 ? 0 : h;
    e[2] = 0; // palette colors
    e[3] = 0;
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bpp
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    entries.push(e);
    images.push(png);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...images]);
}

function collectFiles(absDir, prefix, out) {
  for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (ent.name === '.DS_Store' || ent.name === 'Thumbs.db') continue;
    const abs = path.join(absDir, ent.name);
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      collectFiles(abs, rel, out);
    } else {
      out.push({ name: rel, data: fs.readFileSync(abs) });
    }
  }
}

function compileCs(csc, { arch, target = 'winexe', outExe, iconPath, refs = [], sources }) {
  const args = [
    '/nologo',
    `/target:${target}`,
    '/optimize+',
    `/platform:${arch}`,
    `/out:${outExe}`,
    ...(iconPath ? [`/win32icon:${iconPath}`] : []),
    ...refs.map((r) => `/reference:${r}`),
    ...sources,
  ];
  execFileSync(csc, args, { windowsHide: true, encoding: 'utf8' });
}

function parseCli(argv) {
  const opts = { light: false, outDir: path.join(ROOT, 'dist') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--light') opts.light = true;
    else if (a === '--out') opts.outDir = path.resolve(argv[++i]);
  }
  return opts;
}

async function main() {
  if (process.platform !== 'win32') {
    throw new Error('Windows 安装包构建需要在 Windows 系统上运行（需要 .NET csc.exe）');
  }
  const csc = winShell.findCsc();
  if (!csc) {
    throw new Error('未找到 .NET Framework csc.exe，无法编译桌面启动器与安装程序');
  }

  const opts = parseCli(process.argv.slice(2));
  const pkg = readJson(path.join(ROOT, 'package.json'), {});
  const version = pkg.version || '0.1.0';
  const arch = process.arch === 'arm64' ? 'arm64' : (process.arch === 'ia32' ? 'x86' : 'x64');
  const repoSlug = (typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository && pkg.repository.url) || 'ReElaine/NovelReader')
    .replace(/^git\+/i, '')
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '') || 'ReElaine/NovelReader';

  const stageDir = path.join(ROOT, '.tmp-build');
  rmDirSafe(stageDir);
  fs.mkdirSync(stageDir, { recursive: true });
  fs.mkdirSync(opts.outDir, { recursive: true });

  const localDataDir = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'NovelReader') : '';
  const seedShellDir = localDataDir ? path.join(localDataDir, 'shell') : '';

  try {
    console.log(`[1/5] 生成应用图标 (NovelReader v${version})…`);
    const icon192 = fs.readFileSync(path.join(ROOT, 'app', 'public', 'icon-192.png'));
    const icoPath = path.join(stageDir, 'app-icon.ico');
    const icoBuf = buildIcoFromPng([icon192]);
    fs.writeFileSync(icoPath, icoBuf);

    console.log('[2/5] 准备并编译 WebView2 无边框窗口壳…');
    const shellOutDir = path.join(stageDir, 'shell');
    const { coreDll, winformsDll } = await winShell.ensureWebView2Dlls(shellOutDir, seedShellDir);
    const shellExe = path.join(shellOutDir, 'NovelReaderShell.exe');
    const shellCs = path.join(ROOT, 'app', 'win-shell', 'NovelReaderShell.cs');
    compileCs(csc, {
      arch,
      outExe: shellExe,
      iconPath: icoPath,
      refs: ['System.Windows.Forms.dll', 'System.Drawing.dll', coreDll, winformsDll],
      sources: [shellCs],
    });
    const shellHash = crypto
      .createHash('sha1')
      .update(fs.readFileSync(shellCs))
      .update(`|${winShell.WEBVIEW2_VER}|${process.arch}`)
      .digest('hex')
      .slice(0, 12);
    fs.writeFileSync(
      path.join(shellOutDir, 'shell-meta.json'),
      JSON.stringify({ hash: shellHash, version: winShell.WEBVIEW2_VER, arch: process.arch, builtAt: new Date().toISOString() }, null, 2) + '\n'
    );

    console.log('[3/5] 编译原生启动器、安装向导与卸载程序…');
    const launcherExe = path.join(stageDir, 'NovelReader.exe');
    const uninstallExe = path.join(stageDir, 'Uninstall.exe');
    const setupStubExe = path.join(stageDir, 'NovelReaderSetupStub.exe');

    compileCs(csc, {
      arch,
      outExe: launcherExe,
      iconPath: icoPath,
      refs: ['System.Windows.Forms.dll', 'System.Drawing.dll'],
      sources: [path.join(ROOT, 'app', 'win-shell', 'NovelReaderLauncher.cs')],
    });
    compileCs(csc, {
      arch,
      outExe: uninstallExe,
      iconPath: icoPath,
      refs: ['System.Windows.Forms.dll', 'System.Drawing.dll'],
      sources: [path.join(ROOT, 'app', 'win-shell', 'NovelReaderUninstall.cs')],
    });
    compileCs(csc, {
      arch,
      outExe: setupStubExe,
      iconPath: icoPath,
      refs: ['System.Windows.Forms.dll', 'System.Drawing.dll', 'System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll'],
      sources: [path.join(ROOT, 'app', 'win-shell', 'NovelReaderSetup.cs')],
    });

    console.log(`[4/5] 打包应用载荷 (${opts.light ? '轻量版 · 不含 Node.js' : '完整版 · 内置 Node.js ' + process.version})…`);
    const payloadFiles = [
      { name: 'NovelReader.exe', data: fs.readFileSync(launcherExe) },
      { name: 'Uninstall.exe', data: fs.readFileSync(uninstallExe) },
      { name: 'app-icon.ico', data: icoBuf },
      { name: 'package.json', data: fs.readFileSync(path.join(ROOT, 'package.json')) },
      {
        name: 'install-meta.json',
        data: Buffer.from(JSON.stringify({
          channel: 'release',
          mode: opts.light ? 'light' : 'bundled-node',
          repo: repoSlug,
          version,
          arch,
          installedAt: new Date().toISOString(),
        }, null, 2) + '\n', 'utf8'),
      },
    ];
    collectFiles(path.join(ROOT, 'app'), 'app', payloadFiles);
    collectFiles(path.join(ROOT, 'sample-library'), 'sample-library', payloadFiles);
    collectFiles(shellOutDir, 'shell', payloadFiles);

    if (!opts.light) {
      payloadFiles.push({ name: 'runtime/node.exe', data: fs.readFileSync(process.execPath) });
    }

    const zipName = `NovelReader-app-v${version}-win-${arch}${opts.light ? '-light' : ''}.zip`;
    const zipPath = path.join(opts.outDir, zipName);
    const zipBuf = createZip(payloadFiles);
    fs.writeFileSync(zipPath, zipBuf);

    const setupName = `NovelReader-Setup-v${version}-win-${arch}${opts.light ? '-light' : ''}.exe`;
    const setupPath = path.join(opts.outDir, setupName);
    const stubBuf = fs.readFileSync(setupStubExe);
    const footer = Buffer.alloc(24);
    Buffer.from('NRSETUP1', 'ascii').copy(footer, 0);
    footer.writeBigInt64LE(BigInt(stubBuf.length), 8);
    footer.writeBigInt64LE(BigInt(zipBuf.length), 16);
    fs.writeFileSync(setupPath, Buffer.concat([stubBuf, zipBuf, footer]));

    console.log('[5/5] 生成 SHA256SUMS.txt 校验清单…');
    const sumLines = [];
    for (const [name, p] of [[setupName, setupPath], [zipName, zipPath]]) {
      const hash = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
      sumLines.push(`${hash}  ${name}`);
    }
    const sumPath = path.join(opts.outDir, 'SHA256SUMS.txt');
    fs.writeFileSync(sumPath, sumLines.join('\n') + '\n', 'utf8');

    const mb = (p) => (fs.statSync(p).size / 1024 / 1024).toFixed(2) + ' MB';
    console.log('\n构建完成：');
    console.log(`  安装程序：${setupPath} (${mb(setupPath)})`);
    console.log(`  更新压缩包：${zipPath} (${mb(zipPath)})`);
    console.log(`  校验清单：${sumPath}`);
  } finally {
    rmDirSafe(stageDir);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
