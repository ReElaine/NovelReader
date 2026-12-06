'use strict';
// 阅读器自身自动更新（基于 Git fast-forward，零第三方依赖）。
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { readJson, nowIso } = require('./util');
const { gitEnv, getProxyUrl } = require('./proxy');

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

function readVersion(appRoot) {
  const pkg = readJson(path.join(appRoot, 'package.json'), {});
  return pkg.version || '0.0.0';
}

async function getInfo(appRoot) {
  const version = readVersion(appRoot);
  const base = {
    version,
    supported: false,
    branch: '',
    remoteUrl: '',
    currentHash: '',
    currentDate: '',
    currentSubject: '',
    dirty: false,
    proxy: getProxyUrl(),
  };
  if (!isGitRepo(appRoot)) return { ...base, reason: '当前安装目录不是 Git 仓库，无法自动检查更新' };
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

async function checkUpdate(appRoot) {
  const info = await getInfo(appRoot);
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

async function applyUpdate(appRoot) {
  const info = await getInfo(appRoot);
  if (!info.supported) throw httpError(400, info.reason || '当前环境不支持自动更新');
  if (info.dirty) throw httpError(409, '阅读器源码目录存在未提交的本地修改，已取消自动更新以防覆盖改动');
  const branch = info.branch && info.branch !== 'HEAD' ? info.branch : 'main';
  try {
    await runGit(['fetch', '--prune', 'origin'], appRoot, 30000);
    await runGit(['merge', '--ff-only', `origin/${branch}`], appRoot, 30000);
  } catch (e) {
    throw httpError(409, '应用更新失败（可能存在分支分叉或网络错误）：' + e.message);
  }
  const after = await getInfo(appRoot);
  return {
    updated: after.currentHash !== info.currentHash,
    previousHash: info.currentHash,
    currentHash: after.currentHash,
    version: after.version,
    currentSubject: after.currentSubject,
    info: after,
  };
}

module.exports = { getInfo, checkUpdate, applyUpdate, readVersion };
