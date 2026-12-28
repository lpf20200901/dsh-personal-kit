import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isPathInside } from './paths.mjs';
import { readJson, writeJson } from './files.mjs';

const ENTRY_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

function entryPath(trashRoot, id) {
  if (typeof id !== 'string' || !ENTRY_NAME_RE.test(id)) {
    throw new Error(`回收站条目编号不合法：${JSON.stringify(id)}`);
  }
  const root = path.resolve(trashRoot);
  const entry = path.resolve(root, id);
  if (entry === root || !isPathInside(root, entry)) {
    throw new Error('回收站条目路径越界');
  }
  return entry;
}

function exists(target) {
  try {
    fs.lstatSync(target);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

/** Copy without following links. This is a move, not a snapshot: secrets are kept too. */
function copyRaw(source, destination) {
  const stat = fs.lstatSync(source);
  if (stat.isSymbolicLink()) {
    let type = 'file';
    try {
      if (fs.statSync(source).isDirectory()) type = 'junction';
    } catch {
      // A broken link is still a link; either way we only copy the link itself.
    }
    fs.symlinkSync(fs.readlinkSync(source), destination, type);
    return;
  }
  if (stat.isDirectory()) {
    fs.mkdirSync(destination, { recursive: true });
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      copyRaw(path.join(source, entry.name), path.join(destination, entry.name));
    }
    return;
  }
  if (stat.isFile()) {
    fs.copyFileSync(source, destination);
    return;
  }
  throw new Error(`不支持移动这种文件类型：${source}`);
}

function removeRaw(target) {
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink() || stat.isFile()) fs.unlinkSync(target);
  else fs.rmSync(target, { recursive: true, force: true });
}

/** Rename first (fast, atomic on one volume); fall back to a raw copy for cross-volume moves. */
function moveRaw(source, destination) {
  try {
    fs.renameSync(source, destination);
    return;
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error;
  }
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  try {
    copyRaw(source, destination);
    removeRaw(source);
  } catch (error) {
    try { fs.rmSync(destination, { recursive: true, force: true }); } catch { /* best effort */ }
    throw error;
  }
}

function readEntry(trashRoot, id) {
  const entry = entryPath(trashRoot, id);
  let meta;
  try {
    meta = readJson(path.join(entry, 'meta.json'), null);
  } catch (error) {
    throw new Error(`回收站条目损坏：${error?.message ?? error}`);
  }
  if (!meta || typeof meta !== 'object') throw new Error('回收站条目不存在或缺少元数据');
  const payload = path.join(entry, 'payload');
  if (!exists(payload)) throw new Error('回收站条目缺少原文件内容');
  return { entry, meta, payload };
}

/**
 * Move one local skill (directory or flat .md file) out of its managed skill root.
 * `skill` is an item returned by buildLocalSkillView; its path/root are checked again here.
 */
export function moveSkillToTrash({ trashRoot, skill, now = new Date(), id } = {}) {
  if (!trashRoot) throw new Error('缺少回收站目录');
  const source = path.resolve(String(skill?.path ?? ''));
  const root = path.resolve(String(skill?.root ?? ''));
  if (!skill?.root || !skill?.path) throw new Error('缺少要移入回收站的本地技能路径');
  if (!isPathInside(root, source) || source === root) {
    throw new Error('只允许移动技能根目录内的技能');
  }
  if (!exists(source)) throw new Error('技能已经不在原位置，请刷新后再试');
  const entryId = id ?? crypto.randomUUID();
  const entry = entryPath(trashRoot, entryId);
  if (exists(entry)) throw new Error(`回收站条目已存在：${entryId}`);

  fs.mkdirSync(entry, { recursive: true });
  const payload = path.join(entry, 'payload');
  const meta = {
    schema: 'dsh-personal-kit/trash-v1',
    id: entryId,
    name: skill.name || skill.id || path.basename(source).replace(/\.md$/iu, ''),
    description: skill.description || '',
    kind: skill.kind || 'dir',
    scope: skill.scope || '',
    origin: skill.origin || '',
    root,
    rootKey: skill.rootKey || '',
    projectRoot: skill.projectRoot || null,
    projectKey: skill.projectKey || null,
    originalPath: source,
    deletedAt: now.toISOString(),
    wasValid: Boolean(skill.valid),
    errors: Array.isArray(skill.errors) ? skill.errors : [],
  };

  try {
    moveRaw(source, payload);
    writeJson(path.join(entry, 'meta.json'), meta);
  } catch (error) {
    try {
      if (exists(payload) && !exists(source)) moveRaw(payload, source);
    } catch { /* the original error is more useful */ }
    try { fs.rmSync(entry, { recursive: true, force: true }); } catch { /* best effort */ }
    throw error;
  }
  return { ...meta, id: entryId };
}

/** Newest first. Entries missing their payload are left on disk but not shown. */
export function listTrash(trashRoot) {
  let entries;
  try {
    entries = fs.readdirSync(trashRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const result = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !ENTRY_NAME_RE.test(entry.name)) continue;
    const payload = path.join(trashRoot, entry.name, 'payload');
    let meta;
    try {
      meta = readJson(path.join(trashRoot, entry.name, 'meta.json'), null);
    } catch {
      continue;
    }
    if (!meta || typeof meta !== 'object' || !exists(payload)) continue;
    result.push({ ...meta, id: entry.name });
  }
  result.sort((a, b) => String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')));
  return result;
}

/** Restore to the exact original path. Never overwrite something that appeared there meanwhile. */
export function restoreTrashEntry({ trashRoot, id } = {}) {
  const { entry, meta, payload } = readEntry(trashRoot, id);
  const target = path.resolve(String(meta.originalPath ?? ''));
  const root = path.resolve(String(meta.root ?? ''));
  if (!meta.originalPath || !meta.root || target === root || !isPathInside(root, target)) {
    throw new Error('回收站条目记录的原始路径不可信，已拒绝恢复');
  }
  if (exists(target)) throw new Error(`原位置已有同名文件或技能，暂不能恢复：${target}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  moveRaw(payload, target);
  try { fs.rmSync(entry, { recursive: true, force: true }); } catch { /* hidden by listTrash if meta-only remains */ }
  return { ...meta, id, restoredTo: target };
}

/** Permanently delete one recycle-bin entry (never touches live skills). */
export function purgeTrashEntry({ trashRoot, id } = {}) {
  const { entry, meta } = readEntry(trashRoot, id);
  fs.rmSync(entry, { recursive: true, force: true });
  return { ...meta, id };
}
