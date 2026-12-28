import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { toPosix } from './paths.mjs';

/** Directory names that never travel in a library snapshot. */
export const EXCLUDED_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.cache',
  '.npm',
  '.pnpm-store',
  '.turbo',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  'coverage',
]);

const SECRET_FILE_RE = /^(?:\.env(?:\..*)?|\.npmrc|\.yarnrc(?:\.yml)?|\.pypirc|\.netrc|id_rsa|id_ed25519|id_ecdsa|id_dsa)$/i;
const SECRET_EXT_RE = /\.(?:pem|key|p12|pfx|crt|cer|der)$/i;

export function excludedFileReason(name) {
  if (SECRET_FILE_RE.test(name)) return '可能是凭据或环境变量文件';
  if (SECRET_EXT_RE.test(name)) return '可能是证书或私钥文件';
  return '';
}

/**
 * Collect regular files without following symlinks.
 * Paths returned in `files` are relative POSIX paths, sorted.
 */
export function collectFiles(root, options = {}) {
  const result = { files: [], skipped: [] };
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return result;
    throw error;
  }
  const walk = (dir, relDir) => {
    const names = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of names) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const abs = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        result.skipped.push({ path: rel, reason: '不跟随符号链接' });
        continue;
      }
      if (entry.isDirectory()) {
        if (EXCLUDED_DIR_NAMES.has(entry.name)) {
          result.skipped.push({ path: `${rel}/`, reason: '依赖、版本库或缓存目录' });
          continue;
        }
        walk(abs, rel);
        continue;
      }
      if (!entry.isFile()) {
        result.skipped.push({ path: rel, reason: '不是普通文件' });
        continue;
      }
      if (options.skipSecrets !== false) {
        const reason = excludedFileReason(entry.name);
        if (reason) {
          result.skipped.push({ path: rel, reason });
          continue;
        }
      }
      result.files.push(toPosix(rel));
    }
  };
  walk(root, '');
  result.files.sort();
  return result;
}

export function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function sha256File(file) {
  return sha256(fs.readFileSync(file));
}

export function fileManifest(root, options = {}) {
  const { files, skipped } = collectFiles(root, options);
  const entries = files.map((rel) => {
    const abs = path.join(root, ...rel.split('/'));
    const stat = fs.statSync(abs);
    return {
      path: rel,
      size: stat.size,
      sha256: sha256File(abs),
    };
  });
  return {
    entries,
    skipped,
    hash: hashEntries(entries),
  };
}

export function hashEntries(entries) {
  const normalized = [...entries]
    .map((entry) => `${entry.path}\0${entry.sha256}`)
    .sort()
    .join('\n');
  return sha256(Buffer.from(normalized, 'utf8'));
}

/** Copy regular files (and empty directories are intentionally not preserved). */
export function copyTree(src, dest, options = {}) {
  const { files, skipped } = collectFiles(src, options);
  fs.mkdirSync(dest, { recursive: true });
  for (const rel of files) {
    const from = path.join(src, ...rel.split('/'));
    const to = path.join(dest, ...rel.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  return { files, skipped };
}

/** Copy one file to a directory as SKILL.md. */
export function copyFlatSkill(srcFile, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  fs.copyFileSync(srcFile, path.join(destDir, 'SKILL.md'));
}

export function compareManifests(left, right) {
  const leftMap = new Map(left.entries.map((e) => [e.path, e.sha256]));
  const rightMap = new Map(right.entries.map((e) => [e.path, e.sha256]));
  const added = [...rightMap.keys()].filter((p) => !leftMap.has(p)).sort();
  const removed = [...leftMap.keys()].filter((p) => !rightMap.has(p)).sort();
  const changed = [...leftMap.keys()].filter((p) => rightMap.has(p) && leftMap.get(p) !== rightMap.get(p)).sort();
  return {
    equal: added.length === 0 && removed.length === 0 && changed.length === 0,
    added,
    removed,
    changed,
  };
}

export function readJson(file, fallback = undefined) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}
