import fs from 'node:fs';
import path from 'node:path';
import {
  compareManifests,
  copyTree,
  fileManifest,
  readJson,
  sha256,
} from './files.mjs';
import {
  assertPackageName,
  isPathInside,
  isValidPackageName,
  toPosix,
} from './paths.mjs';

export function pluginAssetDir(repoDir, packageName) {
  assertPackageName(packageName);
  return path.join(repoDir, 'plugins', ...packageName.split('/'));
}

export function installedPluginDir(profileDir, packageName) {
  assertPackageName(packageName);
  return path.join(profileDir, 'node_modules', ...packageName.split('/'));
}

export function readPluginPackage(dir) {
  const packageFile = path.join(dir, 'package.json');
  let packageJson;
  try {
    packageJson = readJson(packageFile);
  } catch (error) {
    return {
      valid: false,
      errors: [error?.code === 'ENOENT' ? '缺少 package.json' : `package.json 读不了：${error?.message ?? error}`],
      packageJson: null,
    };
  }
  const errors = [];
  const name = typeof packageJson?.name === 'string' ? packageJson.name : '';
  const version = typeof packageJson?.version === 'string' ? packageJson.version : '';
  if (!name) errors.push('package.json 缺少 name');
  else if (!isValidPackageName(name)) errors.push('package.json 的 name 不是合法包名');
  if (!version) errors.push('package.json 缺少 version');
  return {
    valid: errors.length === 0,
    errors,
    packageJson,
    name,
    version,
    description: typeof packageJson?.description === 'string' ? packageJson.description : '',
  };
}

export function readPluginAsset(dir) {
  const meta = readPluginPackage(dir);
  const manifest = meta.valid ? fileManifest(dir) : null;
  return {
    ...meta,
    kind: 'plugin',
    dir,
    hash: manifest?.hash ?? null,
    fileCount: manifest?.entries.length ?? 0,
    files: manifest?.entries ?? [],
  };
}

/** Scan plugins/<name> and plugins/@scope/<name>. */
export function scanLibraryPlugins(repoDir) {
  const root = path.join(repoDir, 'plugins');
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const dirs = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    if (entry.name.startsWith('@')) {
      for (const child of fs.readdirSync(path.join(root, entry.name), { withFileTypes: true })) {
        if (child.isDirectory() && !child.name.startsWith('.')) {
          dirs.push(path.join(root, entry.name, child.name));
        }
      }
    } else {
      dirs.push(path.join(root, entry.name));
    }
  }
  return dirs.map((dir) => {
    const asset = readPluginAsset(dir);
    const relative = toPosix(path.relative(repoDir, dir));
    return {
      ...asset,
      assetId: `plugin:${asset.name || relative}`,
      libraryPath: relative,
    };
  });
}

export function pluginManifestFromDir(dir) {
  return fileManifest(dir);
}

export function comparePluginDirs(localDir, libraryDir) {
  return compareManifests(fileManifest(localDir), fileManifest(libraryDir));
}

export function snapshotPluginToDir(srcDir, destDir, expectedName) {
  const meta = readPluginPackage(srcDir);
  if (!meta.valid) throw new Error(`不能保存插件快照：${meta.errors.join('；')}`);
  if (expectedName && meta.name !== expectedName) {
    throw new Error(`插件包名不一致：源目录是 ${meta.name}，用户选择的是 ${expectedName}`);
  }
  assertPackageName(meta.name);
  if (isPathInside(srcDir, destDir)) throw new Error('插件快照目标不能位于源目录内部');
  if (fs.existsSync(destDir)) fs.rmSync(destDir, { recursive: true, force: true });
  const copied = copyTree(srcDir, destDir);
  return {
    ...meta,
    dir: destDir,
    files: copied.files,
    skipped: copied.skipped,
  };
}

export function formatPluginItem(plugin, index) {
  return {
    localId: sha256(`${plugin.name ?? plugin.assetId ?? ''}|${index ?? ''}`).slice(0, 16),
    ...plugin,
  };
}
