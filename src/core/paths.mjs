import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const KIT_SCHEMA = 'dsh-personal-kit/v1';
export const KIT_BRANCH = 'main';

const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;

export function toPosix(value) {
  return String(value).split(path.sep).join('/');
}

export function isPathInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function assertInside(parent, child, label = '路径') {
  if (!isPathInside(parent, child)) {
    throw new Error(`${label}不在允许的目录内：${child}`);
  }
  return path.resolve(child);
}

export function isValidSkillName(name) {
  return typeof name === 'string' && name.length <= 64 && SKILL_NAME_RE.test(name);
}

export function assertSkillName(name) {
  if (!isValidSkillName(name)) {
    throw new Error(`技能名不合法：${JSON.stringify(name)}（只能是小写字母、数字和单连字符，例如 my-skill）`);
  }
  return name;
}

export function isValidPackageName(name) {
  return typeof name === 'string' && name.length <= 214 && PACKAGE_NAME_RE.test(name);
}

export function assertPackageName(name) {
  if (!isValidPackageName(name)) {
    throw new Error(`插件包名不合法：${JSON.stringify(name)}`);
  }
  return name;
}

export function expandHome(input, home = os.homedir()) {
  let value = String(input ?? '').trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1);
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    value = value.slice(1, -1);
  }
  if (value === '~') return path.resolve(home);
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return path.resolve(home, value.slice(2));
  }
  return path.resolve(value);
}

/** Same rule as DSH's skill-filesystem provider: nearest ancestor containing .git, else cwd. */
export function findProjectRoot(start = process.cwd()) {
  let current = path.resolve(start);
  try {
    if (fs.statSync(current).isFile()) current = path.dirname(current);
  } catch {
    // A path that does not exist yet is still useful while creating a project.
    if (path.extname(current)) current = path.dirname(current);
  }
  const initial = current;
  while (true) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return initial;
    current = parent;
  }
}

/**
 * Repository project groups are portable slugs. A Chinese directory name is
 * kept (Git and DSH handle it), separators and whitespace become hyphens.
 */
export function projectKeyForWorkspace(workspace) {
  const base = path.basename(path.resolve(workspace || '.'));
  const key = base
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 64);
  return key || 'project';
}

export function normalizeRepoDir(value, home = os.homedir()) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) throw new Error('请填写私有库在本地要放的位置');
  return expandHome(trimmed, home);
}

export function nonEmptyDir(dir) {
  try {
    return fs.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

export function pathExists(value) {
  try {
    fs.lstatSync(value);
    return true;
  } catch {
    return false;
  }
}

export function nowStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}
