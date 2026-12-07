'use strict';
// Windows 11 原生无边框 WebView2 窗口壳自动编译与启动器（零 npm 依赖）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawn } = require('child_process');
const proxy = require('./proxy');
const { ZipReader } = require('./zip');
const { readJson, writeJson, writeFileAtomic } = require('./util');

const WEBVIEW2_VER = '1.0.2903.40';
const NUPKG_URL = `https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${WEBVIEW2_VER}/microsoft.web.webview2.${WEBVIEW2_VER}.nupkg`;

function findCsc() {
  if (process.platform !== 'win32') return null;
  const win = process.env.WINDIR || 'C:\\Windows';
  for (const dir of ['Framework64', 'Framework']) {
    const p = path.join(win, 'Microsoft.NET', dir, 'v4.0.30319', 'csc.exe');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function hasWebView2Runtime() {
  if (process.platform !== 'win32') return false;
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  for (const root of roots) {
    const base = path.join(root, 'Microsoft', 'EdgeWebView', 'Application');
    try {
      const entries = fs.readdirSync(base, { withFileTypes: true });
      if (entries.some((e) => e.isDirectory() && /^\d+\./.test(e.name))) return true;
    } catch { /* ignore */ }
  }
  return false;
}

function archPair() {
  if (process.arch === 'arm64') return { nupkg: 'arm64', csc: 'arm64' };
  if (process.arch === 'ia32') return { nupkg: 'x86', csc: 'x86' };
  return { nupkg: 'x64', csc: 'x64' };
}

function themeBgHex(theme) {
  return ({ light: '#f6f5f9', sepia: '#f2eadc', dark: '#0f111a' })[theme] || '#f6f5f9';
}

async function downloadNupkgOnce(url, timeoutMs) {
  const viaProxy = await proxy.fetchWithProxy(url, { timeoutMs, maxBytes: 30 * 1024 * 1024 });
  if (viaProxy) {
    if (viaProxy.status >= 400) throw new Error(`下载 WebView2 运行库失败（HTTP ${viaProxy.status}）`);
    return viaProxy.buf;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`下载 WebView2 运行库失败（HTTP ${res.status}）`);
    return Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

async function downloadNupkg(url) {
  let lastErr;
  for (let i = 0; i < 2; i++) {
    try {
      return await downloadNupkgOnce(url, 120000);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

async function ensureShellExe(appRoot, dataDir) {
  if (process.platform !== 'win32') return null;
  const csc = findCsc();
  if (!csc || !hasWebView2Runtime()) return null;

  const srcPath = path.join(appRoot, 'app', 'win-shell', 'NovelReaderShell.cs');
  if (!fs.existsSync(srcPath)) return null;

  const { nupkg: nupkgArch, csc: cscArch } = archPair();
  const shellDir = path.join(dataDir, 'shell');
  fs.mkdirSync(shellDir, { recursive: true });

  const coreDll = path.join(shellDir, 'Microsoft.Web.WebView2.Core.dll');
  const winformsDll = path.join(shellDir, 'Microsoft.Web.WebView2.WinForms.dll');
  const loaderDll = path.join(shellDir, 'WebView2Loader.dll');
  const exePath = path.join(shellDir, 'NovelReaderShell.exe');
  const metaPath = path.join(shellDir, 'shell-meta.json');

  const hash = crypto
    .createHash('sha1')
    .update(fs.readFileSync(srcPath))
    .update(`|${WEBVIEW2_VER}|${process.arch}`)
    .digest('hex')
    .slice(0, 12);

  const meta = readJson(metaPath, null);
  const allReady = [exePath, coreDll, winformsDll, loaderDll].every((p) => fs.existsSync(p));
  if (allReady && meta && meta.hash === hash) return exePath;

  const needDlls = ![coreDll, winformsDll, loaderDll].every((p) => fs.existsSync(p));
  if (needDlls) {
    console.log(`[NovelReader] 正在准备微软官方 WebView2 窗口组件 (${WEBVIEW2_VER})…`);
    const buf = await downloadNupkg(NUPKG_URL);
    const zip = new ZipReader(buf);
    const files = [
      ['lib/net462/Microsoft.Web.WebView2.Core.dll', coreDll],
      ['lib/net462/Microsoft.Web.WebView2.WinForms.dll', winformsDll],
      [`runtimes/win-${nupkgArch}/native/WebView2Loader.dll`, loaderDll],
    ];
    for (const [entryName, outPath] of files) {
      const data = zip.read(entryName);
      if (!data) throw new Error(`WebView2 包内缺少文件：${entryName}`);
      writeFileAtomic(outPath, data);
    }
  }

  console.log('[NovelReader] 正在编译无边框阅读器窗口…');
  execFileSync(
    csc,
    [
      '/nologo',
      '/target:winexe',
      '/optimize+',
      `/platform:${cscArch}`,
      `/out:${exePath}`,
      '/reference:System.Windows.Forms.dll',
      '/reference:System.Drawing.dll',
      `/reference:${coreDll}`,
      `/reference:${winformsDll}`,
      srcPath,
    ],
    { windowsHide: true, encoding: 'utf8' }
  );

  writeJson(metaPath, { hash, version: WEBVIEW2_VER, arch: process.arch, builtAt: new Date().toISOString() });
  return exePath;
}

async function launchNativeWindow({ url, appRoot, dataDir, theme }) {
  if (process.platform !== 'win32') return false;
  try {
    const exePath = await ensureShellExe(appRoot, dataDir);
    if (!exePath) return false;
    const profileDir = path.join(dataDir, 'webview2-profile');
    spawn(exePath, [url, profileDir, themeBgHex(theme)], { detached: true, stdio: 'ignore' }).unref();
    return true;
  } catch (e) {
    console.warn('[NovelReader] 原生窗口壳不可用，已回退到浏览器窗口：', e.message);
    return false;
  }
}

module.exports = { findCsc, hasWebView2Runtime, themeBgHex, ensureShellExe, launchNativeWindow, WEBVIEW2_VER };
