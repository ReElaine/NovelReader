'use strict';
// 本地托管书库的 Git 远端同步（零第三方依赖，全部通过 execFile 调用 git，避免 shell 注入）。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { sanitizeFilename, str } = require('./util');
const { gitEnv } = require('./proxy');
const { isCloudMetadataHost } = require('./script-sandbox');

function httpError(status, msg) {
  return Object.assign(new Error(msg), { status });
}

function runGit(args, cwd, timeout = 120000) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, timeout, windowsHide: true, env: gitEnv() },
      (err, stdout, stderr) => {
        if (err) {
          const detail = (stderr || stdout || err.message || '').trim();
          const msg = err.code === 'ENOENT'
            ? '未找到 git 命令，请先安装 Git for Windows'
            : detail || err.message;
          reject(Object.assign(new Error(msg), { code: err.code, stderr, stdout }));
        } else {
          resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
        }
      }
    );
  });
}

function validateRemoteUrl(raw, { remoteMode = false } = {}) {
  const url = str(raw).replace(/^["']|["']$/g, '');
  if (!url) throw httpError(400, '请输入远端 Git 仓库地址');
  if (url.startsWith('-') || /[\r\n\0]/.test(url)) throw httpError(400, '无效的仓库地址');
  if (remoteMode && /^file:\/\//i.test(url)) {
    throw httpError(400, '服务端模式下禁止连接本机 file:// 仓库地址');
  }
  const ok = /^(https?:\/\/|ssh:\/\/|file:\/\/)/i.test(url) || /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:.+/.test(url);
  if (!ok) throw httpError(400, '请输入有效的 Git 仓库地址（例如 https://github.com/用户名/仓库名.git 或 git@github.com:用户名/仓库名.git）');
  if (/^https?:\/\//i.test(url)) {
    try {
      const u = new URL(url);
      if (isCloudMetadataHost(u.hostname)) throw httpError(403, '禁止连接云元数据服务地址');
    } catch (e) {
      if (e && e.status) throw e;
      throw httpError(400, '无效的 HTTP(S) 仓库地址');
    }
  }
  return url;
}

function repoSlug(url) {
  const clean = url.replace(/\/+$/, '').replace(/\.git$/i, '');
  const parts = clean.split(/[/:\\]/).filter(Boolean);
  const tail = parts.slice(-2).join('-') || 'library';
  const hash = crypto.createHash('sha1').update(url.toLowerCase()).digest('hex').slice(0, 6);
  return sanitizeFilename(tail).slice(0, 48) + '-' + hash;
}

function repoDisplayName(url) {
  const clean = url.replace(/\/+$/, '').replace(/\.git$/i, '');
  const parts = clean.split(/[/:\\]/).filter(Boolean);
  return parts[parts.length - 1] || '我的小说库';
}

function isGitRepo(dir) {
  try {
    return fs.existsSync(path.join(dir, '.git'));
  } catch {
    return false;
  }
}

async function getStatus(dir) {
  const base = { isGit: false, remoteUrl: '', branch: '', ahead: 0, behind: 0, dirtyCount: 0, changes: [] };
  if (!dir || !isGitRepo(dir)) return base;
  const info = { ...base, isGit: true };
  try {
    const r = await runGit(['remote', 'get-url', 'origin'], dir, 8000);
    info.remoteUrl = r.stdout.trim();
  } catch { /* no origin yet */ }
  try {
    const s = await runGit(['status', '--porcelain=v1', '-b'], dir, 15000);
    const lines = s.stdout.split(/\r?\n/).filter(Boolean);
    if (lines[0] && lines[0].startsWith('## ')) {
      const head = lines[0].slice(3);
      const bm = /^No commits yet on ([^\s.]+)|^([^.\s]+)/.exec(head);
      if (bm) info.branch = bm[1] || bm[2] || '';
      const am = /ahead (\d+)/.exec(head);
      const dm = /behind (\d+)/.exec(head);
      if (am) info.ahead = Number(am[1]);
      if (dm) info.behind = Number(dm[1]);
    }
    const files = lines.slice(1).map((l) => l.slice(3).trim()).filter(Boolean);
    info.dirtyCount = files.length;
    info.changes = files.slice(0, 20);
  } catch { /* ignore */ }
  return info;
}

async function ensureRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  if (!isGitRepo(dir)) {
    try {
      await runGit(['init', '-b', 'main'], dir, 15000);
    } catch {
      await runGit(['init'], dir, 15000);
    }
  }
}

async function bindRemote(dir, rawUrl, opts = {}) {
  const url = validateRemoteUrl(rawUrl, opts);
  await ensureRepo(dir);
  try {
    await runGit(['remote', 'get-url', 'origin'], dir, 8000);
    await runGit(['remote', 'set-url', 'origin', url], dir, 8000);
  } catch {
    await runGit(['remote', 'add', 'origin', url], dir, 8000);
  }
  return url;
}

async function cloneRemote(rawUrl, librariesRoot, opts = {}) {
  const url = validateRemoteUrl(rawUrl, opts);
  fs.mkdirSync(librariesRoot, { recursive: true });
  const target = path.join(librariesRoot, repoSlug(url));
  if (fs.existsSync(target)) {
    if (isGitRepo(target)) {
      await bindRemote(target, url, opts);
      return { dir: target, cloned: false, url, name: repoDisplayName(url) };
    }
    if (fs.readdirSync(target).length === 0) fs.rmSync(target, { recursive: true, force: true });
    else throw httpError(409, '托管目录已存在非 Git 文件，无法克隆');
  }
  try {
    await runGit(['clone', '--', url, target], librariesRoot, 180000);
  } catch (e) {
    fs.rmSync(target, { recursive: true, force: true });
    throw httpError(502, '克隆远端仓库失败：' + e.message);
  }
  return { dir: target, cloned: true, url, name: repoDisplayName(url) };
}

async function hasHeadCommit(dir) {
  try {
    await runGit(['rev-parse', '--verify', 'HEAD'], dir, 8000);
    return true;
  } catch {
    return false;
  }
}

async function pickDefaultRemoteBranch(dir, preferred, remoteBranches) {
  if (preferred && remoteBranches.includes(`origin/${preferred}`)) return preferred;
  try {
    const sym = await runGit(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], dir, 8000);
    const headName = sym.stdout.trim().replace(/^origin\//, '');
    if (headName && remoteBranches.includes(`origin/${headName}`)) return headName;
  } catch { /* origin/HEAD may not be set */ }
  for (const name of ['main', 'master']) {
    if (remoteBranches.includes(`origin/${name}`)) return name;
  }
  return remoteBranches[0].replace(/^origin\//, '');
}

async function pull(dir) {
  const st = await getStatus(dir);
  if (!st.isGit || !st.remoteUrl) throw httpError(400, '当前书库还没有绑定远端 Git 仓库');
  try {
    await runGit(['fetch', '--prune', 'origin'], dir, 120000);
  } catch (e) {
    throw httpError(502, '拉取远端失败：' + e.message);
  }
  // 检查远端是否已有分支（刚建好的空仓库还没有提交）
  const refs = await runGit(['branch', '-r'], dir, 10000);
  const remoteBranches = refs.stdout.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.includes('->'));
  if (!remoteBranches.length) {
    return { status: await getStatus(dir), note: '远端仓库目前为空，可以先点「推送更改」上传初始书库' };
  }
  const hasHead = await hasHeadCommit(dir);
  if (!hasHead) {
    const first = await pickDefaultRemoteBranch(dir, st.branch || 'main', remoteBranches);
    await runGit(['checkout', '-B', first, '--track', `origin/${first}`], dir, 30000);
    return { status: await getStatus(dir), note: `已检出远端分支 ${first}` };
  }
  const targetRef = await pickDefaultRemoteBranch(dir, st.branch || 'main', remoteBranches);
  const args = st.dirtyCount > 0
    ? ['pull', '--rebase', '--autostash', 'origin', targetRef]
    : ['pull', '--rebase', 'origin', targetRef];
  try {
    const out = await runGit(args, dir, 120000);
    const upToDate = /already up to date|is up to date/i.test(out.stdout + out.stderr);
    return { status: await getStatus(dir), note: upToDate ? '已是最新，没有远端更新' : '已从远端拉取最新内容' };
  } catch (e) {
    // 若 rebase 冲突，中止以保持工作区可用
    try { await runGit(['rebase', '--abort'], dir, 10000); } catch { /* ignore */ }
    throw httpError(409, '拉取时存在冲突，已取消合并以保护本地内容：' + e.message);
  }
}

async function resolveConflict(dir, strategy = 'theirs') {
  const st = await getStatus(dir);
  if (!st.isGit || !st.remoteUrl) throw httpError(400, '当前书库还没有绑定远端 Git 仓库');
  try { await runGit(['rebase', '--abort'], dir, 8000); } catch { /* ignore */ }
  try { await runGit(['merge', '--abort'], dir, 8000); } catch { /* ignore */ }
  try {
    await runGit(['fetch', '--prune', 'origin'], dir, 120000);
  } catch (e) {
    throw httpError(502, '连接远端失败：' + e.message);
  }
  const refs = await runGit(['branch', '-r'], dir, 10000);
  const remoteBranches = refs.stdout.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.includes('->'));
  if (!remoteBranches.length) throw httpError(400, '远端仓库为空，可直接推送本地改动');
  const targetRef = await pickDefaultRemoteBranch(dir, st.branch || 'main', remoteBranches);

  if (strategy === 'ours') {
    await runGit(['add', '-A'], dir, 30000);
    const dirty = (await runGit(['status', '--porcelain'], dir, 15000)).stdout.trim();
    if (dirty) {
      await runGit(['commit', '-m', `sync: save local before conflict merge (${new Date().toISOString().slice(0, 10)})`], dir, 30000);
    }
    try {
      await runGit(['merge', '-X', 'ours', '--no-edit', `origin/${targetRef}`], dir, 60000);
    } catch (e) {
      try { await runGit(['merge', '--abort'], dir, 8000); } catch { /* ignore */ }
      throw httpError(409, '自动合并失败（可能存在文件删除或重命名冲突），建议改选「以云端为准」：' + e.message);
    }
    return { status: await getStatus(dir), note: '已保留本机修改并完成合并，点「推送更改」即可同步到云端' };
  }

  // 默认 strategy === 'theirs'：先在本地建一个备份分支保留当前提交与未提交改动，再重置到远端
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupBranch = `backup/local-${stamp}`;
  if (await hasHeadCommit(dir)) {
    try { await runGit(['branch', backupBranch], dir, 10000); } catch { /* ignore */ }
  }
  const dirty = (await runGit(['status', '--porcelain'], dir, 15000)).stdout.trim();
  if (dirty) {
    try { await runGit(['stash', 'push', '-u', '-m', `novelreader-conflict-backup-${stamp}`], dir, 30000); } catch { /* ignore */ }
  }
  await runGit(['reset', '--hard', `origin/${targetRef}`], dir, 30000);
  return {
    status: await getStatus(dir),
    backupBranch,
    note: `已以云端为准完成同步（原本地状态已备份在分支 ${backupBranch} / git stash）`,
  };
}

async function push(dir, message) {
  const st = await getStatus(dir);
  if (!st.isGit || !st.remoteUrl) throw httpError(400, '当前书库还没有绑定远端 Git 仓库');
  await runGit(['add', '-A'], dir, 30000);
  const check = await runGit(['status', '--porcelain'], dir, 15000);
  let committed = false;
  if (check.stdout.trim()) {
    const msg = str(message) || `sync: update library (${new Date().toISOString().slice(0, 10)})`;
    try {
      await runGit(['commit', '-m', msg], dir, 30000);
      committed = true;
    } catch (e) {
      throw httpError(500, '提交改动失败（请确认本机已配置 git user.name 和 user.email）：' + e.message);
    }
  }
  if (!(await hasHeadCommit(dir))) {
    return { status: await getStatus(dir), committed: false, note: '书库里还没有任何可推送的文件' };
  }
  try {
    const cur = await getStatus(dir);
    const branch = cur.branch || 'main';
    await runGit(['push', '-u', 'origin', branch], dir, 120000);
    return { status: await getStatus(dir), committed, note: committed ? '已提交并推送到远端仓库' : '已推送到远端仓库' };
  } catch (e) {
    throw httpError(502, '推送到远端失败（可先点「从远端拉取」同步后再试）：' + e.message);
  }
}

module.exports = {
  validateRemoteUrl, repoSlug, repoDisplayName, isGitRepo, getStatus,
  ensureRepo, bindRemote, cloneRemote, pull, push, resolveConflict,
};
