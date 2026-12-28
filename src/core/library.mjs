import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson } from './files.mjs';
import { KIT_SCHEMA, nonEmptyDir, nowStamp } from './paths.mjs';

const LIBRARY_GITIGNORE = [
  'node_modules/',
  '.env',
  '.env.*',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.crt',
  '*.cer',
  'id_rsa',
  'id_ed25519',
  '.DS_Store',
  '*.log',
].join('\n') + '\n';

export function libraryReadme(name) {
  return [
    `# ${name || '我的个人库'}`,
    '',
    '这是给 DSH 个人技能与插件库（dsh-personal-kit）使用的私有资产库。',
    '',
    '## 目录',
    '',
    '- `skills/`：可跨项目复用的全局技能',
    '- `projects/<project-key>/skills/`：属于某个项目的技能',
    '- `plugins/`：可安装的 DSH 插件包快照（不含 node_modules）',
    '- `kit.json`：库的身份文件，不要删除',
    '',
    '技能目录用 DSH 原生的 `<name>/SKILL.md` 结构；插件目录根有 `package.json`。',
    '个人内容由 dsh-personal-kit 保存和安装；这里不放本机绝对路径、令牌或密钥。',
    '',
  ].join('\n');
}

export function createLibrarySkeleton(dir, { name = '我的个人库' } = {}) {
  const target = path.resolve(dir);
  if (fs.existsSync(target) && !fs.statSync(target).isDirectory()) {
    throw new Error(`目标路径不是目录：${target}`);
  }
  if (fs.existsSync(target) && nonEmptyDir(target)) {
    throw new Error(`目标目录不是空目录：${target}`);
  }
  fs.mkdirSync(target, { recursive: true });
  for (const sub of ['skills', 'projects', 'plugins']) {
    fs.mkdirSync(path.join(target, sub), { recursive: true });
  }
  writeJson(path.join(target, 'kit.json'), { schema: KIT_SCHEMA, name });
  fs.writeFileSync(path.join(target, 'README.md'), libraryReadme(name), 'utf8');
  fs.writeFileSync(path.join(target, '.gitignore'), LIBRARY_GITIGNORE, 'utf8');
  // Keep snapshots byte-stable across Windows/macOS/Linux checkouts. Hashing
  // raw working-tree bytes is intentional: a CRLF conversion would otherwise
  // make an identical skill look different after cloning on another machine.
  fs.writeFileSync(path.join(target, '.gitattributes'), '* -text\n', 'utf8');
  return target;
}

export function validateLibrary(repoDir) {
  const root = path.resolve(repoDir || '.');
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return { ok: false, repoDir: root, error: '本地库目录不存在' };
  }
  let meta;
  try {
    meta = readJson(path.join(root, 'kit.json'));
  } catch (error) {
    return {
      ok: false,
      repoDir: root,
      error: error?.code === 'ENOENT'
        ? '这个目录还不是个人库（缺少 kit.json）'
        : `kit.json 读不了：${error?.message ?? error}`,
    };
  }
  if (meta?.schema !== KIT_SCHEMA) {
    return { ok: false, repoDir: root, error: `不支持的个人库格式：${String(meta?.schema ?? '缺失')}` };
  }
  if (typeof meta?.name !== 'string' || !meta.name.trim()) {
    return { ok: false, repoDir: root, error: 'kit.json 缺少库名 name' };
  }
  return { ok: true, repoDir: root, meta: { schema: meta.schema, name: meta.name } };
}

export function backupDirectory(src, backupRoot, { prefix = 'backup' } = {}) {
  if (!fs.existsSync(src)) return null;
  const stamp = `${nowStamp()}-${Math.random().toString(36).slice(2, 7)}`;
  const dest = path.join(backupRoot, `${prefix}-${stamp}`);
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true, dereference: false, force: true });
  return dest;
}

export function backupFile(src, backupRoot, { prefix = 'backup' } = {}) {
  if (!fs.existsSync(src)) return null;
  const stamp = `${nowStamp()}-${Math.random().toString(36).slice(2, 7)}`;
  const dest = path.join(backupRoot, `${prefix}-${stamp}${path.extname(src)}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return dest;
}
