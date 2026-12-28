import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { nonEmptyDir } from './paths.mjs';

function gitEnv(extra = {}) {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    ...extra,
  };
}

export function gitRaw(args, options = {}) {
  const executable = options.git || process.env.DSH_GIT_PATH || 'git';
  const result = spawnSync(executable, args, {
    cwd: options.cwd,
    env: gitEnv(options.env),
    encoding: 'utf8',
    timeout: options.timeout ?? 120000,
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  return {
    ok: result.status === 0,
    code: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error ?? null,
  };
}

function gitError(result, fallback) {
  const detail = (result.stderr || result.stdout || result.error?.message || '').trim();
  return new Error(detail ? `${fallback}：${detail.split(/\r?\n/).slice(-8).join('\n')}` : fallback);
}

export function gitOk(args, options = {}) {
  const result = gitRaw(args, options);
  if (!result.ok) throw gitError(result, options.fallback || `git ${args[0]} 失败`);
  return result.stdout.trim();
}

export function isGitRepo(dir) {
  try {
    return fs.statSync(path.join(dir, '.git')).isDirectory()
      || fs.statSync(path.join(dir, '.git')).isFile();
  } catch {
    return false;
  }
}

export function initGitRepo(dir, branch = 'main') {
  fs.mkdirSync(dir, { recursive: true });
  if (!isGitRepo(dir)) {
    const result = gitRaw(['init'], { cwd: dir, fallback: 'git init 失败' });
    if (!result.ok) throw gitError(result, 'git init 失败');
  }
  const head = gitRaw(['symbolic-ref', 'HEAD', `refs/heads/${branch}`], { cwd: dir });
  if (!head.ok) throw gitError(head, '设置默认分支失败');
  return dir;
}

export function gitStatus(repoDir) {
  if (!isGitRepo(repoDir)) return { isRepo: false, clean: true, changed: [], branch: null, ahead: 0, behind: 0 };
  const raw = gitRaw(['status', '--porcelain=v1', '--branch'], { cwd: repoDir });
  if (!raw.ok) throw gitError(raw, '读取 git 状态失败');
  const lines = raw.stdout.split(/\r?\n/).filter(Boolean);
  const header = lines.find((line) => line.startsWith('## ')) || '';
  const changed = lines.filter((line) => !line.startsWith('## '));
  const branch = gitRaw(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoDir }).stdout.trim();
  const ahead = Number(/ahead (\d+)/u.exec(header)?.[1] ?? 0);
  const behind = Number(/behind (\d+)/u.exec(header)?.[1] ?? 0);
  return {
    isRepo: true,
    clean: changed.length === 0,
    changed,
    branch,
    ahead,
    behind,
    upstreamGone: header.includes('gone'),
    fetchedAt: latestFetchTime(repoDir),
  };
}

export function latestFetchTime(repoDir) {
  try {
    return fs.statSync(path.join(repoDir, '.git', 'FETCH_HEAD')).mtimeMs;
  } catch {
    return null;
  }
}

export function gitIdentity(repoDir) {
  const name = gitRaw(['config', 'user.name'], { cwd: repoDir }).stdout.trim();
  const email = gitRaw(['config', 'user.email'], { cwd: repoDir }).stdout.trim();
  return { name, email, complete: Boolean(name && email) };
}

export function gitOrigin(repoDir) {
  const result = gitRaw(['remote', 'get-url', 'origin'], { cwd: repoDir });
  return result.ok ? result.stdout.trim() : '';
}

export function cloneRepo({ remote, dir, branch = 'main' }) {
  const url = String(remote || '').trim();
  if (!url) throw new Error('请填写私有库的 Git 地址');
  if (fs.existsSync(dir) && nonEmptyDir(dir)) throw new Error(`目标目录不是空目录：${dir}`);
  const parent = path.dirname(path.resolve(dir));
  fs.mkdirSync(parent, { recursive: true });
  if (fs.existsSync(dir)) fs.rmdirSync(dir);
  const result = gitRaw(['clone', '--branch', branch, '--single-branch', url, dir], { timeout: 180000 });
  if (!result.ok) throw gitError(result, 'clone 私有库失败；请检查地址、网络和 Git 凭据');
  return dir;
}

export function addRemote(repoDir, remote) {
  const url = String(remote || '').trim();
  if (!url) throw new Error('请填写远端地址');
  const existing = gitOrigin(repoDir);
  if (existing) {
    const set = gitRaw(['remote', 'set-url', 'origin', url], { cwd: repoDir });
    if (!set.ok) throw gitError(set, '修改 origin 失败');
  } else {
    const add = gitRaw(['remote', 'add', 'origin', url], { cwd: repoDir });
    if (!add.ok) throw gitError(add, '添加 origin 失败');
  }
  return url;
}

export function fetchOrigin(repoDir, branch = 'main') {
  const result = gitRaw(['fetch', 'origin', branch], { cwd: repoDir, timeout: 180000 });
  if (!result.ok) throw gitError(result, 'git fetch 失败；请检查远端和 Git 凭据');
  return gitRaw(['rev-list', '--left-right', '--count', `HEAD...origin/${branch}`], { cwd: repoDir });
}

export function divergence(repoDir, branch = 'main') {
  const result = gitRaw(['rev-list', '--left-right', '--count', `HEAD...origin/${branch}`], { cwd: repoDir });
  if (!result.ok) return { ok: false, ahead: 0, behind: 0, error: result.stderr.trim() || '找不到远端分支' };
  const [aheadText, behindText] = result.stdout.trim().split(/\s+/u);
  return { ok: true, ahead: Number(aheadText || 0), behind: Number(behindText || 0) };
}

export function commitPaths(repoDir, relativePaths, message) {
  const cleanMessage = String(message ?? '').trim();
  if (!cleanMessage) throw new Error('commit message 不能为空');
  const paths = [...new Set(relativePaths.map((p) => String(p).replace(/\\/g, '/')))];
  if (paths.length === 0) throw new Error('没有要提交的文件');
  const add = gitRaw(['add', '--', ...paths], { cwd: repoDir });
  if (!add.ok) throw gitError(add, 'git add 失败');
  const diff = gitRaw(['diff', '--cached', '--quiet', '--', ...paths], { cwd: repoDir });
  if (diff.code === 0) return { committed: false, message: '没有文件变化，不产生空提交' };
  const commit = gitRaw(['commit', '--only', '-m', cleanMessage, '--', ...paths], { cwd: repoDir });
  if (!commit.ok) {
    if (/Please tell me who you are|Author identity unknown|user\.email/u.test(commit.stderr)) {
      throw new Error('Git 身份还没有配置。请先设置 user.name 和 user.email 后重试');
    }
    throw gitError(commit, 'git commit 失败');
  }
  return { committed: true, message: cleanMessage };
}

export function commitAll(repoDir, message) {
  const cleanMessage = String(message ?? '').trim();
  if (!cleanMessage) throw new Error('commit message 不能为空');
  const add = gitRaw(['add', '-A'], { cwd: repoDir });
  if (!add.ok) throw gitError(add, 'git add 失败');
  const diff = gitRaw(['diff', '--cached', '--quiet'], { cwd: repoDir });
  if (diff.code === 0) return { committed: false, message: '没有文件变化，不产生空提交' };
  const commit = gitRaw(['commit', '-m', cleanMessage], { cwd: repoDir });
  if (!commit.ok) {
    if (/Please tell me who you are|Author identity unknown|user\.email/u.test(commit.stderr)) {
      throw new Error('Git 身份还没有配置。请先设置 user.name 和 user.email 后重试');
    }
    throw gitError(commit, 'git commit 失败');
  }
  return { committed: true, message: cleanMessage };
}

export function pushBranch(repoDir, branch = 'main') {
  const result = gitRaw(['push', '-u', 'origin', `HEAD:${branch}`], { cwd: repoDir, timeout: 180000 });
  if (!result.ok) throw gitError(result, 'git push 失败；commit 已在本地，请检查网络和凭据后重试');
  return true;
}

export function fastForward(repoDir, branch = 'main') {
  const before = divergence(repoDir, branch);
  if (!before.ok) throw new Error(`找不到 origin/${branch}，请先刷新远端`);
  if (before.ahead > 0 && before.behind > 0) {
    throw new Error('本地分支和远端已经分叉；v0.1.0 只做快进，不会 merge/rebase/force push');
  }
  // A fetch can be a no-op, but a dirty working tree still makes the
  // operation unsafe to report as a successful sync. Keep the promise of
  // "fetch -> fast-forward only" explicit even when behind === 0.
  const status = gitStatus(repoDir);
  if (!status.clean) throw new Error('工作树有未提交改动；请先处理这些改动再拉取');
  if (before.behind === 0) {
    return {
      changed: false,
      before,
      message: before.ahead > 0 ? '本地有尚未推送的提交；远端没有新内容，无需拉取' : '已经是最新的',
    };
  }
  const merge = gitRaw(['merge', '--ff-only', `origin/${branch}`], { cwd: repoDir });
  if (!merge.ok) throw gitError(merge, '快进失败');
  return { changed: true, before, after: divergence(repoDir, branch), message: '已快进到远端最新提交' };
}
