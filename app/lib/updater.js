'use strict';
// 阅读器自身自动更新（安装版走 GitHub Releases 校验升级，源码版保留 Git fast-forward）。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { readJson, writeJson, writeFileAtomic, nowIso, sanitizeFilename } = require('./util');
const { gitEnv, getProxyUrl, maskProxyUrl, fetchWithProxy, stripCrossOriginHeaders } = require('./proxy');
const { ZipReader } = require('./zip');

const DEFAULT_REPO = 'ReElaine/NovelReader';

function httpError(status, msg) {
  return Object.assign(new Error(msg), { status });
}

function runGit(args, cwd, timeout = 30000) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, timeout, windowsHide: true, env: gitEnv() },
      (err, stdout, stderr) => {
        if (err) {
          const msg = err.code === 'ENOENT' ? '未找到 git 命令' : ((stderr || stdout || err.message || '').trim());
          reject(new Error(msg));
        } else {
          resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
        }
      }
    );
  });
}

function isGitRepo(dir) {
  try { return fs.existsSync(path.join(dir, '.git')); } catch { return false; }
}

function readPkg(appRoot) {
  return readJson(path.join(appRoot, 'package.json'), {});
}

function readVersion(appRoot) {
  const pkg = readPkg(appRoot);
  return pkg.version || '0.0.0';
}

function normalizeRepoSlug(raw) {
  if (!raw) return '';
  let s = typeof raw === 'string' ? raw : (raw.url || '');
  s = String(s).trim().replace(/^git\+/i, '').replace(/\.git$/i, '');
  const m = /github\.com[:/]([^/\s]+\/[^/\s]+)$/i.exec(s);
  if (m) return m[1];
  if (/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(s)) return s;
  return '';
}

function compareSemver(a, b) {
  const parse = (v) => {
    const clean = String(v || '').trim().replace(/^v/i, '');
    const [core, pre = ''] = clean.split('-', 2);
    const nums = core.split('.').map((n) => (Number.isFinite(Number(n)) ? Number(n) : 0));
    while (nums.length < 3) nums.push(0);
    return { nums, pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.nums.length, pb.nums.length);
  for (let i = 0; i < len; i++) {
    const da = pa.nums[i] || 0;
    const db = pb.nums[i] || 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre === pb.pre) return 0;
  return pa.pre > pb.pre ? 1 : -1;
}

function parseSha256Sums(text) {
  const map = Object.create(null);
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([a-fA-F0-9]{64})\s+\*?(.+?)\s*$/.exec(line.trim());
    if (m) map[path.posix.basename(m[2].replace(/\\/g, '/'))] = m[1].toLowerCase();
  }
  return map;
}

const ALLOWED_UPDATE_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
]);

function allowedLocalOrigin(opts = {}) {
  const raw = String(opts.apiBase || process.env.NOVELREADER_UPDATE_API || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
      return u.origin;
    }
  } catch { /* ignore */ }
  return '';
}

function isAllowedUpdateUrl(url, localOrigin = '') {
  try {
    const u = new URL(String(url || '').trim());
    if (u.protocol === 'https:') {
      const h = u.hostname.toLowerCase();
      return ALLOWED_UPDATE_HOSTS.has(h) || h.endsWith('.release-assets.githubusercontent.com');
    }
    return !!(localOrigin && u.protocol === 'http:' && u.origin === localOrigin);
  } catch {
    return false;
  }
}

async function httpGetBuf(url, { headers = {}, timeoutMs = 20000, maxBytes = 16 * 1024 * 1024, localOrigin = '' } = {}) {
  const checkUrl = (u) => {
    if (!isAllowedUpdateUrl(u, localOrigin)) throw httpError(400, `不安全的更新下载地址：${u}`);
  };
  checkUrl(url);
  const reqHeaders = { 'User-Agent': 'NovelReader-Updater/1.0', ...headers };
  const parsed = new URL(String(url).trim());
  const isLocal = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  const viaProxy = isLocal ? null : await fetchWithProxy(url, {
    headers: reqHeaders,
    timeoutMs,
    maxBytes,
    onRedirect: (nextUrl) => checkUrl(nextUrl),
  });
  if (viaProxy) {
    return { status: viaProxy.status, buf: viaProxy.buf, headers: viaProxy.headers || {} };
  }
  let cur = url;
  let curHeaders = reqHeaders;
  for (let hop = 0; hop < 6; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(cur, { headers: curHeaders, signal: ctrl.signal, redirect: 'manual' });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (loc) {
          const prevOrigin = new URL(cur).origin;
          cur = new URL(loc, cur).href;
          checkUrl(cur);
          if (new URL(cur).origin !== prevOrigin) curHeaders = stripCrossOriginHeaders(curHeaders);
          continue;
        }
      }
      const cl = Number(res.headers.get('content-length') || 0);
      if (cl > maxBytes) throw httpError(502, `更新包体积超过上限 (${Math.round(maxBytes / 1024 / 1024)} MB)`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes) throw httpError(502, '更新包体积超过上限');
      return { status: res.status, buf, headers: res.headers };
    } finally {
      clearTimeout(timer);
    }
  }
  throw httpError(502, '更新下载重定向次数过多');
}

function selectReleaseAssets(assets, arch) {
  const list = Array.isArray(assets) ? assets : [];
  const winSetup = list.find((a) => new RegExp(`Setup.*win[-_]?${arch}\\.exe$`, 'i').test(a.name))
    || list.find((a) => /Setup.*\.exe$/i.test(a.name))
    || list.find((a) => /\.exe$/i.test(a.name));
  const winZip = list.find((a) => new RegExp(`app.*win[-_]?${arch}\\.zip$`, 'i').test(a.name))
    || list.find((a) => /\.zip$/i.test(a.name));
  const sha = list.find((a) => /^SHA256SUMS(\.txt)?$/i.test(a.name));
  const preferred = process.platform === 'win32' ? (winSetup || winZip) : (winZip || winSetup);
  return { asset: preferred || null, shaAsset: sha || null };
}

async function getInfo(appRoot, opts = {}) {
  const pkg = readPkg(appRoot);
  const version = pkg.version || '0.0.0';
  const installMeta = readJson(path.join(appRoot, 'install-meta.json'), null);
  const preferRelease = (installMeta && installMeta.channel === 'release') || !isGitRepo(appRoot);

  if (preferRelease) {
    const repo = normalizeRepoSlug(opts.repo || (installMeta && installMeta.repo) || pkg.repository || DEFAULT_REPO) || DEFAULT_REPO;
    return {
      version,
      channel: 'release',
      supported: !!repo,
      repo,
      arch: process.arch,
      installMode: (installMeta && installMeta.mode) || 'portable',
      branch: '',
      remoteUrl: `https://github.com/${repo}`,
      currentHash: `v${version}`,
      currentDate: installMeta && installMeta.installedAt ? String(installMeta.installedAt).slice(0, 10) : '',
      currentSubject: '',
      dirty: false,
      proxy: maskProxyUrl(getProxyUrl()),
    };
  }

  const base = {
    version,
    channel: 'git',
    supported: false,
    branch: '',
    remoteUrl: '',
    currentHash: '',
    currentDate: '',
    currentSubject: '',
    dirty: false,
    proxy: maskProxyUrl(getProxyUrl()),
  };
  const info = { ...base };
  try {
    info.remoteUrl = (await runGit(['remote', 'get-url', 'origin'], appRoot, 8000)).stdout.trim();
  } catch {
    return { ...base, reason: '未配置 origin 远端仓库' };
  }
  if (!info.remoteUrl) return { ...base, reason: '未配置 origin 远端仓库' };
  info.supported = true;
  try {
    info.branch = (await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], appRoot, 8000)).stdout.trim();
  } catch { info.branch = 'main'; }
  try {
    const log = (await runGit(['log', '-1', '--format=%h%x1f%cs%x1f%s'], appRoot, 8000)).stdout.trim();
    const [h, d, s] = log.split('\x1f');
    info.currentHash = h || '';
    info.currentDate = d || '';
    info.currentSubject = s || '';
  } catch { /* ignore */ }
  try {
    const st = (await runGit(['status', '--porcelain'], appRoot, 10000)).stdout.trim();
    info.dirty = !!st;
  } catch { /* ignore */ }
  return info;
}

async function checkUpdate(appRoot, opts = {}) {
  const info = await getInfo(appRoot, opts);
  if (info.channel === 'release') {
    const apiBase = String(opts.apiBase || process.env.NOVELREADER_UPDATE_API || 'https://api.github.com').replace(/\/$/, '');
    const localOrigin = allowedLocalOrigin(opts);
    const apiUrl = `${apiBase}/repos/${info.repo}/releases/latest`;
    let res;
    try {
      res = await httpGetBuf(apiUrl, { headers: { Accept: 'application/vnd.github+json' }, timeoutMs: 20000, maxBytes: 2 * 1024 * 1024, localOrigin });
    } catch (e) {
      if (e && e.status) throw e;
      throw httpError(502, '检查更新失败（无法连接 GitHub Releases）：' + e.message);
    }
    if (res.status === 404) {
      return { ...info, hasUpdate: false, behindCount: 0, commits: [], checkedAt: nowIso(), note: '暂未发布正式安装包版本' };
    }
    if (res.status >= 400) {
      throw httpError(502, `检查更新失败（GitHub API HTTP ${res.status}）`);
    }
    let rel;
    try {
      rel = JSON.parse(res.buf.toString('utf8'));
    } catch {
      throw httpError(502, 'GitHub Release 响应格式异常');
    }
    const tag = String(rel.tag_name || '').trim();
    const latestVersion = tag.replace(/^v/i, '');
    const hasUpdate = !!latestVersion && compareSemver(latestVersion, info.version) > 0;
    const { asset, shaAsset } = selectReleaseAssets(rel.assets, info.arch);
    return {
      ...info,
      hasUpdate,
      behindCount: hasUpdate ? 1 : 0,
      latestVersion: latestVersion || info.version,
      releaseTag: tag,
      releaseName: strVal(rel.name) || tag,
      releaseNotes: String(rel.body || '').trim(),
      releaseUrl: strVal(rel.html_url) || `${info.remoteUrl}/releases`,
      publishedAt: strVal(rel.published_at),
      assetName: asset ? String(asset.name || '') : '',
      assetUrl: asset ? String(asset.browser_download_url || '') : '',
      assetSize: asset ? Number(asset.size || 0) : 0,
      shaSumsUrl: shaAsset ? String(shaAsset.browser_download_url || '') : '',
      commits: [],
      checkedAt: nowIso(),
    };
  }

  if (!info.supported) return { ...info, hasUpdate: false, behindCount: 0, commits: [], checkedAt: nowIso() };
  const branch = info.branch && info.branch !== 'HEAD' ? info.branch : 'main';
  try {
    await runGit(['fetch', '--prune', 'origin'], appRoot, 25000);
  } catch (e) {
    throw httpError(502, '检查更新失败（无法连接远端仓库）：' + e.message);
  }
  const ref = `origin/${branch}`;
  let remoteHash = '';
  try {
    remoteHash = (await runGit(['rev-parse', '--short', ref], appRoot, 8000)).stdout.trim();
  } catch {
    return { ...info, hasUpdate: false, behindCount: 0, commits: [], checkedAt: nowIso(), note: `远端不存在分支 ${branch}` };
  }
  if (!info.currentHash) {
    return { ...info, branch, remoteHash, hasUpdate: false, behindCount: 0, commits: [], checkedAt: nowIso(), note: '本地尚未检出提交' };
  }
  const logOut = (await runGit(['log', `HEAD..${ref}`, '--max-count=15', '--format=%h%x1f%cs%x1f%s'], appRoot, 10000)).stdout.trim();
  const commits = logOut
    ? logOut.split(/\r?\n/).filter(Boolean).map((line) => {
        const [hash, date, subject] = line.split('\x1f');
        return { hash: hash || '', date: date || '', subject: subject || '' };
      })
    : [];
  let behindCount = commits.length;
  try {
    const cnt = (await runGit(['rev-list', '--count', `HEAD..${ref}`], appRoot, 8000)).stdout.trim();
    if (/^\d+$/.test(cnt)) behindCount = Number(cnt);
  } catch { /* keep commits.length */ }

  return {
    ...info,
    branch,
    remoteHash,
    hasUpdate: behindCount > 0,
    behindCount,
    commits,
    checkedAt: nowIso(),
  };
}

function strVal(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function applyZipUpdate(appRoot, buf, latestVersion, repo) {
  const zip = new ZipReader(buf);
  const resolvedRoot = path.resolve(appRoot);
  const allowedPrefixes = ['app/', 'sample-library/', 'package.json'];
  for (const entryName of zip.entries.keys()) {
    const norm = entryName.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!norm || norm.endsWith('/')) continue;
    if (!allowedPrefixes.some((p) => norm === p || norm.startsWith(p))) continue;
    if (norm.split('/').includes('..')) throw httpError(502, `更新包包含非法路径：${norm}`);
    const target = path.resolve(resolvedRoot, norm);
    if (!target.startsWith(resolvedRoot + path.sep) && target !== resolvedRoot) {
      throw httpError(502, `更新包路径越界：${norm}`);
    }
    const data = zip.read(entryName);
    if (data !== null) writeFileAtomic(target, data);
  }
  const metaPath = path.join(resolvedRoot, 'install-meta.json');
  const prevMeta = readJson(metaPath, {});
  writeJson(metaPath, { ...prevMeta, channel: 'release', repo, version: latestVersion, updatedAt: nowIso() });
}

async function applyUpdate(appRoot, opts = {}) {
  const info = await getInfo(appRoot, opts);
  if (info.channel === 'release') {
    const chk = await checkUpdate(appRoot, opts);
    if (!chk.hasUpdate) {
      return { updated: false, channel: 'release', version: chk.version, currentHash: chk.currentHash, info: chk };
    }
    if (!chk.assetUrl || !chk.assetName) {
      throw httpError(404, '该版本未附带适用于当前系统的安装包');
    }
    if (!chk.shaSumsUrl) {
      throw httpError(502, '该版本缺少 SHA256SUMS 校验清单，出于安全考虑已拒绝自动安装');
    }
    const localOrigin = allowedLocalOrigin(opts);
    const dl = await httpGetBuf(chk.assetUrl, { timeoutMs: 180000, maxBytes: 150 * 1024 * 1024, localOrigin });
    if (dl.status >= 400) throw httpError(502, `下载安装包失败（HTTP ${dl.status}）`);

    const shaRes = await httpGetBuf(chk.shaSumsUrl, { timeoutMs: 20000, maxBytes: 512 * 1024, localOrigin });
    if (shaRes.status >= 400) throw httpError(502, `下载校验清单失败（HTTP ${shaRes.status}）`);
    const sums = parseSha256Sums(shaRes.buf.toString('utf8'));
    const expected = sums[chk.assetName];
    if (!expected) throw httpError(502, `SHA256SUMS 中缺少 ${chk.assetName} 的校验值`);
    const actual = crypto.createHash('sha256').update(dl.buf).digest('hex').toLowerCase();
    if (actual !== expected) throw httpError(502, '安装包校验失败（SHA-256 不匹配），已取消更新');

    const updatesDir = path.join(opts.dataDir || appRoot, 'updates');
    fs.mkdirSync(updatesDir, { recursive: true });
    const safeName = sanitizeFilename(chk.assetName);
    const destPath = path.join(updatesDir, safeName);
    writeFileAtomic(destPath, dl.buf);

    if (/\.exe$/i.test(safeName)) {
      const installArgs = ['/S', `/DIR=${path.resolve(appRoot)}`, `/WAITPID=${process.pid}`, '/RELAUNCH'];
      if (typeof opts.launchInstaller === 'function') {
        await opts.launchInstaller(destPath, installArgs, chk);
      } else {
        if (process.platform !== 'win32') throw httpError(400, 'EXE 安装包仅支持 Windows 系统');
        spawn(destPath, installArgs, { detached: true, stdio: 'ignore', windowsHide: false }).unref();
      }
      return {
        updated: true,
        channel: 'release',
        mode: 'installer',
        previousVersion: info.version,
        version: chk.latestVersion,
        currentHash: `v${chk.latestVersion}`,
        installerPath: destPath,
        info: chk,
      };
    }

    if (/\.zip$/i.test(safeName)) {
      applyZipUpdate(appRoot, dl.buf, chk.latestVersion, info.repo);
      const after = await getInfo(appRoot, opts);
      return {
        updated: true,
        channel: 'release',
        mode: 'zip',
        previousVersion: info.version,
        version: after.version,
        currentHash: after.currentHash,
        info: after,
      };
    }

    throw httpError(400, `不支持的更新包格式：${safeName}`);
  }

  if (!info.supported) throw httpError(400, info.reason || '当前环境不支持自动更新');
  if (info.dirty) throw httpError(409, '阅读器源码目录存在未提交的本地修改，已取消自动更新以防覆盖改动');
  const branch = info.branch && info.branch !== 'HEAD' ? info.branch : 'main';
  try {
    await runGit(['fetch', '--prune', 'origin'], appRoot, 30000);
    await runGit(['merge', '--ff-only', `origin/${branch}`], appRoot, 30000);
  } catch (e) {
    throw httpError(409, '应用更新失败（可能存在分支分叉或网络错误）：' + e.message);
  }
  const after = await getInfo(appRoot, opts);
  return {
    updated: after.currentHash !== info.currentHash,
    channel: 'git',
    mode: 'git',
    previousHash: info.currentHash,
    currentHash: after.currentHash,
    version: after.version,
    currentSubject: after.currentSubject,
    info: after,
  };
}

module.exports = {
  getInfo,
  checkUpdate,
  applyUpdate,
  readVersion,
  compareSemver,
  parseSha256Sums,
};
