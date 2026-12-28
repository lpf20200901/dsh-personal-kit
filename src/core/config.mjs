import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJson, writeJson } from './files.mjs';

export function personalKitStateDir({ home = os.homedir(), stateDir } = {}) {
  return path.resolve(stateDir || path.join(home, 'storages', 'dsh-personal-kit'));
}

export function personalKitConfigPath(options = {}) {
  return path.join(personalKitStateDir(options), 'config.json');
}

function cleanConfig(raw = {}) {
  return {
    repoDir: typeof raw.repoDir === 'string' && raw.repoDir.trim() ? path.resolve(raw.repoDir) : null,
    remote: typeof raw.remote === 'string' ? raw.remote.trim() : '',
    branch: typeof raw.branch === 'string' && raw.branch.trim() ? raw.branch.trim() : 'main',
  };
}

export function readPersonalKitConfig(options = {}) {
  const file = personalKitConfigPath(options);
  let raw;
  try {
    raw = readJson(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return cleanConfig();
    throw new Error(`读取本地配置失败（${file}）：${error?.message ?? error}`);
  }
  return cleanConfig(raw);
}

export function writePersonalKitConfig(options, config) {
  const clean = cleanConfig(config);
  const file = personalKitConfigPath(options);
  writeJson(file, clean);
  return clean;
}

export function clearPersonalKitConfig(options) {
  const file = personalKitConfigPath(options);
  try {
    fs.rmSync(file, { force: true });
  } catch {
    // A missing file is the desired state.
  }
}

export function validateBranchName(branch) {
  const value = String(branch ?? '').trim();
  if (!value) throw new Error('分支名不能为空');
  if (!/^[A-Za-z0-9._/-]+$/u.test(value) || value.includes('..') || value.startsWith('/') || value.endsWith('/')) {
    throw new Error(`分支名不合法：${value}`);
  }
  return value;
}
