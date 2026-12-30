import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import {
  KIT_SCHEMA,
  expandHome,
  findProjectRoot,
  isPathInside,
  isValidPackageName,
  isValidSkillName,
  projectKeyForWorkspace,
  toPosix,
} from '../src/core/paths.mjs';
import {
  backupDirectory,
  backupFile,
  createLibrarySkeleton,
  validateLibrary,
} from '../src/core/library.mjs';
import {
  clearPersonalKitConfig,
  personalKitConfigPath,
  readPersonalKitConfig,
  validateBranchName,
  writePersonalKitConfig,
} from '../src/core/config.mjs';
import {
  collectFiles,
  compareManifests,
  copyTree,
  fileManifest,
  hashEntries,
  readJson,
  writeJson,
} from '../src/core/files.mjs';
import {
  buildLocalSkillView,
  compareSkills,
  localSkillRoots,
  parseFrontmatter,
  readSkillAt,
  scanLibrarySkills,
  scanSkillRoot,
  skillManifest,
  validateLibrarySkillName,
} from '../src/core/skills.mjs';
import {
  formatPluginItem,
  installedPluginDir,
  pluginAssetDir,
  readPluginPackage,
  scanLibraryPlugins,
  snapshotPluginToDir,
} from '../src/core/plugins.mjs';
import {
  addRemote,
  cloneRepo,
  commitAll,
  commitPaths,
  divergence,
  fastForward,
  fetchOrigin,
  gitOrigin,
  gitRaw,
  gitStatus,
  initGitRepo,
  isGitRepo,
  pushBranch,
} from '../src/core/git.mjs';
import {
  listTrash,
  moveSkillToTrash,
  purgeTrashEntry,
  restoreTrashEntry,
} from '../src/core/trash.mjs';
import {
  changeSkillInvocationText,
  createSkillDocument,
  unpackSkillZip,
} from '../src/core/skill-admin.mjs';
import { createPersonalKitService } from '../src/host/service.mjs';
import { apply as applyHost } from '../src/host/index.mjs';

const TESTS = [];

function test(name, fn, area) {
  if (!area) {
    area = /^(service:|host:|client and manifest)/.test(name) ? 'integration' : 'core';
  }
  TESTS.push({ name, fn, area });
}

async function withTemp(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-personal-kit-test-'));
  try {
    return await fn(root);
  } finally {
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Windows can keep a transient handle open; the test result is already known.
    }
  }
}

function writeSkill(dir, { name, description = 'test skill', body = '', extra = '' } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n${extra}---\n${body || `# ${name}\n`}`,
    'utf8',
  );
}

function writePlugin(dir, manifest = {}, files = { 'index.js': 'export function apply() {}\n' }) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'tiny-plugin',
    version: '1.2.3',
    description: 'A tiny fixture plugin',
    main: './index.js',
    ...manifest,
  }, null, 2), 'utf8');
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content, 'utf8');
  }
}

function gitFixture(dir, args) {
  const result = gitRaw(args, { cwd: dir });
  assert.equal(result.ok, true, `git ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

function makeBareRemote(root) {
  fs.mkdirSync(root, { recursive: true });
  const remote = path.join(root, 'remote.git');
  const init = gitRaw(['init', '--bare', remote], { cwd: root });
  assert.equal(init.ok, true, init.stderr);
  const head = gitRaw(['symbolic-ref', 'HEAD', 'refs/heads/main'], { cwd: remote });
  assert.equal(head.ok, true, head.stderr);
  return remote;
}

function makeStoreZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const content = Buffer.from(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    chunks.push(local, nameBytes, content);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(0x0800, 8);
    record.writeUInt16LE(0, 10);
    record.writeUInt32LE(content.length, 20);
    record.writeUInt32LE(content.length, 24);
    record.writeUInt16LE(nameBytes.length, 28);
    record.writeUInt32LE(offset, 42);
    central.push(record, nameBytes);
    offset += local.length + nameBytes.length + content.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cd, end]);
}

// Keep commit tests deterministic even on a machine without global Git identity.
if (!process.env.GIT_AUTHOR_NAME) process.env.GIT_AUTHOR_NAME = 'DSH Personal Kit Test';
if (!process.env.GIT_AUTHOR_EMAIL) process.env.GIT_AUTHOR_EMAIL = 'dsh-personal-kit@example.invalid';
if (!process.env.GIT_COMMITTER_NAME) process.env.GIT_COMMITTER_NAME = 'DSH Personal Kit Test';
if (!process.env.GIT_COMMITTER_EMAIL) process.env.GIT_COMMITTER_EMAIL = 'dsh-personal-kit@example.invalid';

// ---------------------------------------------------------------------------
// Core: paths, files, skills, library, config
// ---------------------------------------------------------------------------

test('paths: basic validation and containment', () => {
  assert.equal(toPosix('a\\b/c'), 'a/b/c');
  assert.equal(isValidSkillName('my-skill'), true);
  assert.equal(isValidSkillName('MySkill'), false);
  assert.equal(isValidSkillName('a--b'), false);
  assert.equal(isValidSkillName('a'.repeat(65)), false);
  assert.equal(isValidPackageName('@scope/my-plugin'), true);
  assert.equal(isValidPackageName('Bad Name'), false);
  assert.equal(isPathInside('C:\\work\\kit', 'C:\\work\\kit\\skills'), true);
  assert.equal(isPathInside('C:\\work\\kit', 'C:\\work\\kit2\\evil'), false);
  assert.equal(projectKeyForWorkspace('C:\\work\\My Project!!'), 'my-project');
  assert.equal(expandHome('~/x', 'C:\\Users\\demo'), path.resolve('C:\\Users\\demo', 'x'));
  assert.equal(expandHome('"~/x"', 'C:\\Users\\demo'), path.resolve('C:\\Users\\demo', 'x'));
  assert.equal(expandHome('"C:\\work\\kit"', 'C:\\Users\\demo'), path.resolve('C:\\work\\kit'));
});

test('frontmatter: plain, quoted and block scalars', () => {
  const parsed = parseFrontmatter('---\nname: my-skill\ndescription: >\n  hello\n  world\ntags:\n  - a\n  - b\n---\n# body\n');
  assert.equal(parsed.error, null);
  assert.equal(parsed.data.name, 'my-skill');
  assert.equal(parsed.data.description, 'hello world');
  assert.deepEqual(parsed.data.tags, ['a', 'b']);
  const quoted = parseFrontmatter("---\nname: 'my-skill'\ndescription: \"a \\\"quote\\\"\"\n---\n");
  assert.equal(quoted.data.name, 'my-skill');
  assert.equal(quoted.data.description, 'a "quote"');
  assert.equal(parseFrontmatter('no frontmatter').error.includes('第一行'), true);
  assert.equal(parseFrontmatter('---\nname: x\ndescription: x\n').error.includes('结束'), true);
  assert.equal(parseFrontmatter('\uFEFF---\r\nname: x\r\ndescription: ok\r\n---\r\n').data.name, 'x');
});

test('skills: scan directory and flat forms, reject malformed skills', () => withTemp(async (root) => {
  const skillRoot = path.join(root, 'skills');
  writeSkill(path.join(skillRoot, 'good-skill'), { name: 'good-skill', description: 'Good' });
  writeSkill(path.join(skillRoot, 'bad-name'), { name: 'Bad Name' });
  fs.mkdirSync(path.join(skillRoot, 'no-manifest'), { recursive: true });
  fs.writeFileSync(path.join(skillRoot, 'README.md'), '# not a skill\n', 'utf8');
  fs.writeFileSync(path.join(skillRoot, 'flat-skill.md'), '---\nname: flat-skill\ndescription: Flat one\n---\nbody\n', 'utf8');
  const scan = scanSkillRoot(skillRoot);
  assert.equal(scan.exists, true);
  const candidates = scan.skills.map((item) => item.id).sort();
  assert.deepEqual(candidates, ['bad-name', 'flat-skill', 'good-skill', 'no-manifest']);
  const good = scan.skills.find((item) => item.id === 'good-skill');
  assert.equal(good.valid, true);
  assert.equal(good.kind, 'dir');
  const flat = scan.skills.find((item) => item.id === 'flat-skill');
  assert.equal(flat.valid, true);
  assert.equal(flat.kind, 'flat');
  assert.equal(scan.skills.find((item) => item.id === 'bad-name').valid, false);
  const missing = scan.skills.find((item) => item.id === 'no-manifest');
  assert.equal(missing.valid, false);
  assert.equal(missing.errors.some((message) => message.includes('缺少 SKILL.md')), true);
  assert.equal(scanSkillRoot(path.join(root, 'absent')).exists, false);
  assert.equal(readSkillAt(path.join(root, 'absent')).valid, false);
}));

test('skills: rejects a SKILL.md symlink inside a skill directory', () => withTemp(async (root) => {
  const skillDir = path.join(root, 'skills', 'linked-skill');
  writeSkill(skillDir, { name: 'linked-skill', description: 'looks valid' });
  const manifest = path.join(skillDir, 'SKILL.md');
  const realLstat = fs.lstatSync;
  fs.lstatSync = function (value, ...args) {
    if (path.resolve(value) === manifest) return { isSymbolicLink: () => true };
    return realLstat.call(fs, value, ...args);
  };
  try {
    const read = readSkillAt(skillDir);
    assert.equal(read.valid, false);
    assert.equal(read.kind, 'symlink');
    assert.equal(read.errors.includes('不跟随符号链接技能文件'), true);
    const scan = scanSkillRoot(path.join(root, 'skills'));
    assert.equal(scan.skills[0].valid, false);
  } finally {
    fs.lstatSync = realLstat;
  }
}));

test('skills: root precedence and effective status', () => withTemp(async (root) => {
  const home = path.join(root, 'home');
  const agents = path.join(root, 'agents');
  const project = path.join(root, 'project');
  const workspace = path.join(project, 'subdir');
  fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  const projectSkill = path.join(project, '.dsh', 'skills', 'shared');
  const globalSkill = path.join(home, 'skills', 'shared');
  writeSkill(projectSkill, { name: 'shared', description: 'project wins', body: 'project body\n' });
  writeSkill(globalSkill, { name: 'shared', description: 'global loses', body: 'global body\n' });
  writeSkill(path.join(project, '.agents', 'skills', 'readonly'), { name: 'readonly' });
  writeSkill(path.join(home, 'skills', 'broken'), { name: 'Bad Name' });
  const found = localSkillRoots({ home, agentsHome: agents, projectRoot: undefined, workspace });
  assert.equal(findProjectRoot(workspace), path.resolve(project));
  assert.equal(found.projectRoot, path.resolve(project));
  assert.deepEqual(found.roots.map((item) => item.rank), [100, 200, 400, 500]);
  assert.equal(found.roots[1].managed, false);
  assert.equal(found.roots[1].readOnly, undefined);
  const effective = [
    { name: 'shared', description: 'project wins', path: projectSkill, source: 'project' },
    { name: 'external-tool', description: 'comes from somewhere else', path: path.join(root, 'outside', 'external-tool') },
  ];
  const view = buildLocalSkillView({
    home,
    agentsHome: agents,
    projectRoot: project,
    workspace,
    effective,
  });
  assert.equal(view.effectiveAvailable, true);
  const projectItem = view.items.find((item) => item.path === projectSkill);
  const globalItem = view.items.find((item) => item.path === globalSkill);
  assert.equal(projectItem.status, 'effective');
  assert.equal(projectItem.managed, true);
  assert.equal(globalItem.status, 'overridden');
  assert.equal(globalItem.effective, false);
  assert.equal(view.items.find((item) => item.id === 'broken').status, 'invalid');
  const external = view.items.find((item) => item.kind === 'external');
  assert.equal(external.readOnly, true);
  assert.equal(external.effective, true);
  assert.equal(view.items.find((item) => item.id === 'readonly').readOnly, true);
}));

test('skills: manifests compare flat and directory forms', () => withTemp(async (root) => {
  const flat = path.join(root, 'flat', 'flat-skill.md');
  fs.mkdirSync(path.dirname(flat), { recursive: true });
  fs.writeFileSync(flat, '---\nname: flat-skill\ndescription: x\n---\nbody\n', 'utf8');
  const dir = path.join(root, 'dir', 'flat-skill');
  writeSkill(dir, { name: 'flat-skill', description: 'x', body: 'body\n' });
  const flatRead = readSkillAt(flat);
  const dirRead = readSkillAt(dir);
  const diff = compareSkills(flatRead, dirRead);
  // A flat skill's file is canonicalised to the same SKILL.md path as a directory.
  assert.equal(diff.equal, true);
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.changed, []);
  fs.appendFileSync(path.join(dir, 'SKILL.md'), '\nmore\n', 'utf8');
  assert.deepEqual(compareSkills(flatRead, dirRead).changed, ['SKILL.md']);
  fs.appendFileSync(path.join(dir, 'REFERENCE.md'), 'extra\n', 'utf8');
  assert.equal(skillManifest(dirRead).entries.some((entry) => entry.path === 'REFERENCE.md'), true);
  assert.equal(validateLibrarySkillName(dirRead), 'flat-skill');
  assert.throws(() => validateLibrarySkillName({ valid: false, errors: ['bad'] }), /技能无效/);
  assert.throws(() => validateLibrarySkillName({ valid: true, name: 'x', id: 'y' }), /不一致/);
}));

test('skill-admin: invocation flags preserve bytes; create a document and unpack a ZIP', () => withTemp(async (root) => {
  const original = '\uFEFF---\r\nname: flag-skill\r\ndescription: x\r\n---\r\n# Body\r\n';
  const disabled = changeSkillInvocationText(original, { modelInvocable: false });
  assert.equal(
    disabled,
    '\uFEFF---\r\nname: flag-skill\r\ndescription: x\r\ndisable-model-invocation: true\r\n---\r\n# Body\r\n',
  );
  const both = changeSkillInvocationText(disabled, { userInvocable: false });
  assert.equal(both.includes('disable-model-invocation: true\r\nuser-invocable: false\r\n'), true);
  const reopened = changeSkillInvocationText(both, { modelInvocable: true, userInvocable: true });
  assert.equal(reopened.includes('disable-model-invocation: false\r\nuser-invocable: true\r\n'), true);
  assert.equal(reopened.startsWith('\uFEFF'), true);
  assert.equal(reopened.includes('\r\n'), true);
  assert.equal(changeSkillInvocationText(original, {}), original);
  assert.throws(() => changeSkillInvocationText('# no frontmatter\n', { modelInvocable: false }), /frontmatter/);
  assert.throws(() => changeSkillInvocationText('---\nname: x\n', { modelInvocable: false }), /结束/);

  const dir = path.join(root, 'created', 'new-skill');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), createSkillDocument({
    name: 'new-skill',
    description: 'hello: world',
    whenToUse: 'use when needed',
    body: '# New skill\n\nSteps here.\n',
  }), 'utf8');
  const read = readSkillAt(dir);
  assert.equal(read.valid, true);
  assert.equal(read.description, 'hello: world');
  assert.equal(read.whenToUse, 'use when needed');
  assert.deepEqual(read.invocation, { userInvocable: true, modelInvocable: true });
  assert.throws(() => createSkillDocument({ name: 'Bad Name', description: 'x' }), /技能名不合法/);

  const skillText = '---\nname: zip-skill\ndescription: from zip\n---\n# Zip skill\n';
  const zip = makeStoreZip([
    { name: 'wrapped-skill/SKILL.md', data: skillText },
    { name: 'wrapped-skill/notes.txt', data: 'notes\n' },
  ]);
  const unpacked = unpackSkillZip(zip);
  try {
    const zipped = readSkillAt(unpacked.skillDir);
    assert.equal(zipped.valid, true);
    assert.equal(zipped.name, 'zip-skill');
    assert.equal(fs.readFileSync(path.join(unpacked.skillDir, 'notes.txt'), 'utf8'), 'notes\n');
  } finally {
    fs.rmSync(unpacked.stageDir, { recursive: true, force: true });
  }
  assert.throws(() => unpackSkillZip(makeStoreZip([{ name: '../evil.md', data: 'x' }])), /越界/);
  assert.throws(() => unpackSkillZip(makeStoreZip([
    { name: 'one/SKILL.md', data: skillText },
    { name: 'two/SKILL.md', data: skillText },
  ])), /根目录或单个文件夹/);
  assert.throws(() => unpackSkillZip(Buffer.from('not a zip')), /ZIP/);
}));

test('files: excludes dependencies, VCS and obvious secrets', () => withTemp(async (root) => {
  const src = path.join(root, 'src');
  fs.mkdirSync(path.join(src, 'node_modules', 'pkg'), { recursive: true });
  fs.mkdirSync(path.join(src, '.git'), { recursive: true });
  fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(src, 'keep.txt'), 'keep\n', 'utf8');
  fs.writeFileSync(path.join(src, 'node_modules', 'pkg', 'index.js'), 'evil\n', 'utf8');
  fs.writeFileSync(path.join(src, '.env'), 'SECRET=1\n', 'utf8');
  fs.writeFileSync(path.join(src, 'id_rsa'), 'secret key\n', 'utf8');
  fs.writeFileSync(path.join(src, '.git', 'config'), 'secret\n', 'utf8');
  fs.writeFileSync(path.join(src, 'sub', 'another.txt'), 'another\n', 'utf8');
  fs.writeFileSync(path.join(src, 'sub', 'key.pem'), 'key\n', 'utf8');
  const collected = collectFiles(src);
  assert.deepEqual(collected.files.sort(), ['keep.txt', 'sub/another.txt']);
  assert.equal(collected.skipped.some((entry) => entry.reason.includes('依赖')), true);
  assert.equal(collected.skipped.some((entry) => entry.reason.includes('凭据')), true);
  assert.equal(collected.skipped.some((entry) => entry.reason.includes('私钥')), true);
  const manifest = fileManifest(src);
  assert.equal(manifest.entries.length, 2);
  assert.equal(manifest.hash, hashEntries(manifest.entries));
  const dest = path.join(root, 'dest');
  const copied = copyTree(src, dest);
  assert.deepEqual(copied.files.sort(), ['keep.txt', 'sub/another.txt']);
  assert.equal(fs.existsSync(path.join(dest, 'node_modules', 'pkg', 'index.js')), false);
  assert.equal(fs.existsSync(path.join(dest, 'keep.txt')), true);
  assert.equal(fs.existsSync(path.join(dest, '.env')), false);
}));

test('files: manifest diff reports added, removed and changed', () => withTemp(async (root) => {
  const left = path.join(root, 'left');
  const right = path.join(root, 'right');
  for (const dir of [left, right]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(left, 'same.txt'), 'same\n', 'utf8');
  fs.writeFileSync(path.join(left, 'removed.txt'), 'left\n', 'utf8');
  fs.writeFileSync(path.join(left, 'changed.txt'), 'left\n', 'utf8');
  fs.writeFileSync(path.join(right, 'same.txt'), 'same\n', 'utf8');
  fs.writeFileSync(path.join(right, 'added.txt'), 'right\n', 'utf8');
  fs.writeFileSync(path.join(right, 'changed.txt'), 'right\n', 'utf8');
  const diff = compareManifests(fileManifest(left), fileManifest(right));
  assert.equal(diff.equal, false);
  assert.deepEqual(diff.added, ['added.txt']);
  assert.deepEqual(diff.removed, ['removed.txt']);
  assert.deepEqual(diff.changed, ['changed.txt']);
  assert.equal(compareManifests(fileManifest(left), fileManifest(left)).equal, true);
  const sameAgain = compareManifests(fileManifest(left), fileManifest(right));
  assert.equal(sameAgain.added.includes('same.txt'), false);
}));

test('library: create, validate and backup', () => withTemp(async (root) => {
  const repository = path.join(root, 'my-kit');
  const created = createLibrarySkeleton(repository, { name: '测试库' });
  assert.equal(created, path.resolve(repository));
  assert.equal(readJson(path.join(repository, 'kit.json')).schema, KIT_SCHEMA);
  assert.equal(fs.existsSync(path.join(repository, 'skills')), true);
  assert.equal(fs.existsSync(path.join(repository, 'projects')), true);
  assert.equal(fs.existsSync(path.join(repository, 'plugins')), true);
  assert.equal(fs.readFileSync(path.join(repository, '.gitattributes'), 'utf8'), '* -text\n');
  assert.equal(validateLibrary(repository).ok, true);
  assert.equal(validateLibrary(repository).meta.name, '测试库');
  assert.throws(() => createLibrarySkeleton(repository), /不是空目录/);
  const notLibrary = path.join(root, 'not-a-library');
  fs.mkdirSync(notLibrary);
  assert.equal(validateLibrary(notLibrary).ok, false);
  assert.match(validateLibrary(notLibrary).error, /kit.json/);
  const backupRoot = path.join(root, 'backups');
  const backup = backupDirectory(repository, backupRoot, { prefix: 'repo' });
  assert.equal(fs.existsSync(path.join(backup, 'kit.json')), true);
  assert.match(path.basename(backup), /^repo-/);
  const fileBackup = backupFile(path.join(repository, 'kit.json'), backupRoot, { prefix: 'kit' });
  assert.equal(fs.readFileSync(fileBackup, 'utf8'), fs.readFileSync(path.join(repository, 'kit.json'), 'utf8'));
  assert.equal(backupDirectory(path.join(root, 'missing'), backupRoot), null);
}));

test('config: missing defaults, write/read, invalid branch rejected', () => withTemp(async (root) => {
  const home = path.join(root, 'home');
  const before = readPersonalKitConfig({ home });
  assert.deepEqual(before, { repoDir: null, remote: '', branch: 'main' });
  const written = writePersonalKitConfig({ home }, {
    repoDir: path.join(root, 'repo'),
    remote: 'git@github.com:me/kit.git',
    branch: 'main',
  });
  assert.equal(written.remote, 'git@github.com:me/kit.git');
  assert.equal(fs.existsSync(personalKitConfigPath({ home })), true);
  assert.deepEqual(readPersonalKitConfig({ home }), written);
  assert.equal(validateBranchName('release/v1'), 'release/v1');
  assert.throws(() => validateBranchName('bad..branch'), /不合法/);
  assert.throws(() => validateBranchName(''), /不能为空/);
  clearPersonalKitConfig({ home });
  assert.equal(readPersonalKitConfig({ home }).repoDir, null);
  writeJson(path.join(root, 'x.json'), { hello: 'world' });
  assert.deepEqual(readJson(path.join(root, 'x.json')), { hello: 'world' });
  assert.equal(readJson(path.join(root, 'missing.json'), 'fallback'), 'fallback');
}));

test('plugins: scan package names, skip excluded files, validate bundle metadata', () => withTemp(async (root) => {
  const repo = path.join(root, 'repo');
  fs.mkdirSync(path.join(repo, 'plugins'), { recursive: true });
  const packageDir = pluginAssetDir(repo, 'tiny-plugin');
  writePlugin(packageDir, { name: 'tiny-plugin', dsh: { bundle: { patch: './cordis.patch.yml' } } });
  const scoped = pluginAssetDir(repo, '@scope/scoped-plugin');
  writePlugin(scoped, { name: '@scope/scoped-plugin' });
  const scanned = scanLibraryPlugins(repo);
  assert.equal(scanned.length, 2);
  assert.equal(scanned.some((item) => item.name === '@scope/scoped-plugin'), true);
  const tiny = scanned.find((item) => item.name === 'tiny-plugin');
  assert.equal(tiny.valid, true);
  assert.equal(tiny.files.some((entry) => entry.path.includes('node_modules')), false);
  assert.equal(readPluginPackage(packageDir).version, '1.2.3');
  assert.equal(readPluginPackage(path.join(root, 'missing')).valid, false);
  const snapshotTarget = pluginAssetDir(repo, 'copied-plugin');
  fs.mkdirSync(path.join(packageDir, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(packageDir, 'node_modules', 'ignored.js'), 'ignored\n', 'utf8');
  const copied = snapshotPluginToDir(packageDir, snapshotTarget, 'tiny-plugin');
  assert.equal(copied.name, 'tiny-plugin');
  assert.equal(copied.files.includes('index.js'), true);
  assert.equal(fs.existsSync(path.join(snapshotTarget, 'node_modules')), false);
  assert.throws(() => snapshotPluginToDir(packageDir, path.join(packageDir, 'inner'), 'tiny-plugin'), /内部/);
  assert.equal(formatPluginItem({ name: 'tiny-plugin' }, 0).localId.length, 16);
}));

// ---------------------------------------------------------------------------
// Core: Git round trip against a local bare repository
// ---------------------------------------------------------------------------

test('git: commit, push, clone, fetch and fast-forward', () => withTemp(async (root) => {
  const repo = path.join(root, 'repo');
  assert.equal(isGitRepo(repo), false);
  initGitRepo(repo, 'main');
  configureIdentity(repo, 'Test One');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n', 'utf8');
  const committed = commitPaths(repo, ['a.txt'], 'first');
  assert.equal(committed.committed, true);
  assert.equal(gitStatus(repo).clean, true);
  assert.equal(gitStatus(repo).branch, 'main');
  assert.equal(commitPaths(repo, ['a.txt'], 'noop').committed, false);
  const remote = makeBareRemote(root);
  addRemote(repo, remote);
  assert.equal(gitOrigin(repo), remote);
  pushBranch(repo, 'main');
  assert.equal(divergence(repo, 'main').ahead, 0);

  const clone = path.join(root, 'clone');
  cloneRepo({ remote, dir: clone, branch: 'main' });
  configureIdentity(clone, 'Test Two');
  // The clone is made before the fixture disables autocrlf; re-checkout once
  // with the fixture's config so later clean-tree checks compare LF to LF.
  // Real personal-kit repositories avoid this via their `.gitattributes`.
  assert.equal(gitRaw(['checkout', '--', '.'], { cwd: clone }).ok, true);
  assert.equal(fs.readFileSync(path.join(clone, 'a.txt'), 'utf8'), 'one\n');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n', 'utf8');
  assert.equal(commitPaths(repo, ['a.txt'], 'second').committed, true);
  pushBranch(repo, 'main');
  fetchOrigin(clone, 'main');
  const move = fastForward(clone, 'main');
  assert.equal(move.changed, true);
  assert.equal(fs.readFileSync(path.join(clone, 'a.txt'), 'utf8'), 'two\n');
  assert.equal(fastForward(clone, 'main').changed, false);

  // Even when the remote has nothing new, a dirty worktree must be reported
  // rather than disguised as a clean "already up to date" result.
  fs.writeFileSync(path.join(clone, 'a.txt'), 'uncommitted\n', 'utf8');
  assert.throws(() => fastForward(clone, 'main'), /未提交改动/);
  assert.equal(gitRaw(['checkout', '--', 'a.txt'], { cwd: clone }).ok, true);

  fs.writeFileSync(path.join(clone, 'a.txt'), 'local\n', 'utf8');
  commitPaths(clone, ['a.txt'], 'local ahead');
  const localOnly = fastForward(clone, 'main');
  assert.equal(localOnly.changed, false);
  assert.match(localOnly.message, /尚未推送/);
  fs.writeFileSync(path.join(repo, 'b.txt'), 'remote\n', 'utf8');
  commitPaths(repo, ['b.txt'], 'remote diverges');
  pushBranch(repo, 'main');
  fetchOrigin(clone, 'main');
  assert.throws(() => fastForward(clone, 'main'), /分叉/);
}));

// ---------------------------------------------------------------------------
// Host service: skills and plugin snapshots through a fake DSH context
// ---------------------------------------------------------------------------

function serviceFixture(root) {
  const home = path.join(root, 'home');
  const agentsHome = path.join(root, 'agents');
  const profileDir = path.join(root, 'profile');
  const stateDir = path.join(root, 'state');
  const project = path.join(root, 'project');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  return { home, agentsHome, profileDir, stateDir, project };
}

function installTestPlugin(profileDir) {
  const dir = installedPluginDir(profileDir, 'tiny-plugin');
  writePlugin(dir, {
    name: 'tiny-plugin',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }, {
    'index.js': 'export function apply() {}\n',
    'node_modules/inner/index.js': 'ignored\n',
  });
  return dir;
}

function makeFakePluginManager(installed) {
  const calls = [];
  const bundles = installed
    ? [{
      name: 'tiny-plugin',
      installed: true,
      availability: 'profile',
      enabled: true,
      version: '1.2.3',
      description: 'A tiny fixture plugin',
      official: false,
      removable: true,
      source: '',
    }]
    : [];
  return {
    calls,
    pluginManager: {
      async listBundles() { return bundles; },
      async installBundle(spec, options) {
        calls.push({ spec, options });
        return { application: 'applied', bundle: 'tiny-plugin' };
      },
    },
  };
}

function snapshotFor(project, home) {
  const projectSkill = path.join(project, '.dsh', 'skills', 'proj-skill');
  const globalSkill = path.join(home, 'skills', 'glob-skill');
  return [
    { name: 'proj-skill', description: 'project skill', path: projectSkill, source: 'project' },
    { name: 'glob-skill', description: 'global skill', path: globalSkill, source: 'user' },
  ];
}

test('trash: moves skills intact, restores without overwrite and purges', () => withTemp(async (root) => {
  const home = path.join(root, 'home');
  const agentsHome = path.join(root, 'agents');
  const project = path.join(root, 'project');
  fs.mkdirSync(project, { recursive: true });
  const skillDir = path.join(home, 'skills', 'glob-one');
  writeSkill(skillDir, { name: 'glob-one', description: 'global one' });
  fs.writeFileSync(path.join(skillDir, 'extra.txt'), 'kept with the skill', 'utf8');
  fs.writeFileSync(path.join(skillDir, '.env'), 'LOCAL_ONLY=1\n', 'utf8');
  const flatPath = path.join(home, 'skills', 'flat-one.md');
  fs.mkdirSync(path.dirname(flatPath), { recursive: true });
  fs.writeFileSync(flatPath, '---\nname: flat-one\ndescription: flat one\n---\n# flat one\n', 'utf8');
  const view = buildLocalSkillView({ home, agentsHome, projectRoot: project, workspace: project });
  const item = view.items.find((entry) => entry.name === 'glob-one');
  const flat = view.items.find((entry) => entry.name === 'flat-one');
  const trashRoot = path.join(root, 'trash');

  const moved = moveSkillToTrash({ trashRoot, skill: item });
  assert.equal(fs.existsSync(skillDir), false);
  assert.equal(moved.name, 'glob-one');
  assert.equal(moved.originalPath, item.path);
  assert.equal(listTrash(trashRoot).length, 1);
  assert.equal(fs.readFileSync(path.join(trashRoot, moved.id, 'payload', 'extra.txt'), 'utf8'), 'kept with the skill');
  assert.equal(fs.readFileSync(path.join(trashRoot, moved.id, 'payload', '.env'), 'utf8'), 'LOCAL_ONLY=1\n');

  const restored = restoreTrashEntry({ trashRoot, id: moved.id });
  assert.equal(restored.restoredTo, item.path);
  assert.equal(fs.existsSync(skillDir), true);
  assert.equal(listTrash(trashRoot).length, 0);

  const movedAgain = moveSkillToTrash({ trashRoot, skill: item });
  writeSkill(skillDir, { name: 'glob-one', description: 'new local copy' });
  assert.throws(() => restoreTrashEntry({ trashRoot, id: movedAgain.id }), /原位置已有同名/);
  assert.equal(listTrash(trashRoot).length, 1);
  assert.equal(fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8').includes('new local copy'), true);
  assert.throws(() => purgeTrashEntry({ trashRoot, id: '../outside' }), /不合法/);
  const purged = purgeTrashEntry({ trashRoot, id: movedAgain.id });
  assert.equal(purged.name, 'glob-one');
  assert.equal(listTrash(trashRoot).length, 0);

  const flatMoved = moveSkillToTrash({ trashRoot, skill: flat });
  assert.equal(fs.existsSync(flatPath), false);
  assert.equal(listTrash(trashRoot)[0].kind, 'flat');
  restoreTrashEntry({ trashRoot, id: flatMoved.id });
  assert.equal(fs.existsSync(flatPath), true);
  assert.throws(() => moveSkillToTrash({ trashRoot, skill: { ...item, path: path.join(root, 'outside') } }), /根目录内/);
}));

test('service: personal skills stay local and independent from a personal library', () => withTemp(async (root) => {
  const env = serviceFixture(root);
  fs.mkdirSync(path.join(env.project, '.git'), { recursive: true });
  const globalSkill = path.join(env.home, 'skills', 'glob-skill');
  const projectSkill = path.join(env.project, '.dsh', 'skills', 'proj-skill');
  const readOnlySkill = path.join(env.project, '.agents', 'skills', 'ro-skill');
  writeSkill(globalSkill, { name: 'glob-skill', description: 'global skill' });
  writeSkill(projectSkill, { name: 'proj-skill', description: 'project skill' });
  writeSkill(readOnlySkill, { name: 'ro-skill', description: 'read only skill' });

  const service = createPersonalKitService({
    ...env,
    workspace: env.project,
    skillsService: {
      async snapshot() {
        return {
          skills: [
            { name: 'glob-skill', description: 'global skill', path: globalSkill, source: 'user' },
            { name: 'proj-skill', description: 'project skill', path: projectSkill, source: 'project' },
            { name: 'ro-skill', description: 'read only skill', path: readOnlySkill, source: 'project' },
          ],
        };
      },
    },
  });

  // No personal library exists. This page must still load, and it must not even include library state.
  let state = await service.getLocalSkillsState({ workspace: env.project });
  assert.equal(state.localSkills.length, 3);
  assert.deepEqual(state.trash, []);
  assert.equal('library' in state, false);
  assert.equal(state.localSkills.find((item) => item.name === 'glob-skill').status, 'effective');
  assert.equal(state.localSkills.find((item) => item.name === 'ro-skill').canTrash, false);

  const globalItem = state.localSkills.find((item) => item.name === 'glob-skill');
  const moved = await service.trashLocalSkill({ localId: globalItem.localId, workspace: env.project });
  assert.equal(fs.existsSync(globalSkill), false);
  assert.equal(moved.name, 'glob-skill');
  state = await service.getLocalSkillsState({ workspace: env.project });
  assert.equal(state.localSkills.length, 2);
  assert.equal(state.trash.length, 1);
  assert.equal(state.trash[0].id, moved.id);

  const ro = state.localSkills.find((item) => item.name === 'ro-skill');
  await assert.rejects(
    () => service.trashLocalSkill({ localId: ro.localId, workspace: env.project }),
    /只读技能根/,
  );

  await service.restoreTrashSkill({ id: moved.id });
  assert.equal(fs.existsSync(globalSkill), true);
  state = await service.getLocalSkillsState({ workspace: env.project });
  assert.equal(state.trash.length, 0);
  assert.equal(state.localSkills.length, 3);

  const movedAgain = await service.trashLocalSkill({ localId: globalItem.localId, workspace: env.project });
  await service.purgeTrashSkill({ id: movedAgain.id });
  state = await service.getLocalSkillsState({ workspace: env.project });
  assert.equal(state.trash.length, 0);
  assert.equal(fs.existsSync(globalSkill), false);
}));

test('service: local skill detail, invocation switches, create and imports stay local', () => withTemp(async (root) => {
  const env = serviceFixture(root);
  fs.mkdirSync(path.join(env.project, '.git'), { recursive: true });
  const globalSkill = path.join(env.home, 'skills', 'glob-skill');
  writeSkill(globalSkill, { name: 'glob-skill', description: 'global skill' });
  const disposed = [];
  const service = createPersonalKitService({
    ...env,
    workspace: env.project,
    skillsService: {
      async snapshot(options = {}) {
        if (!options.scope || options.scope.id === 'p-one') {
          return { skills: [{ name: 'glob-skill', path: globalSkill }] };
        }
        return { skills: [] };
      },
    },
    agentPresets: {
      async list() {
        return [{ id: 'p-one', name: '默认预设' }, { id: 'p-two', name: '另一个预设' }];
      },
      async acquireScope(id) {
        return {
          key: { id },
          async [Symbol.asyncDispose]() { disposed.push(id); },
        };
      },
    },
  });

  let state = await service.getLocalSkillsState({ workspace: env.project });
  const globalItem = state.localSkills.find((item) => item.name === 'glob-skill');
  assert.equal(state.loadCheck.available, true);
  assert.equal(state.loadCheck.checked, 2);
  assert.equal(state.loadCheck.total, 2);
  assert.equal(state.loadCheck.matched, 1);
  assert.deepEqual(globalItem.loadedPresets, ['默认预设']);
  assert.deepEqual(disposed.sort(), ['p-one', 'p-two']);

  const detail = await service.getLocalSkillDetail({ localId: globalItem.localId, workspace: env.project });
  assert.equal(detail.valid, true);
  assert.equal(detail.content.includes('# glob-skill'), true);
  assert.equal(detail.canEdit, true);
  assert.equal(detail.invocation.modelInvocable, true);

  const changed = await service.setLocalSkillInvocation({
    localId: globalItem.localId,
    workspace: env.project,
    modelInvocable: false,
  });
  assert.equal(changed.changed, true);
  assert.equal(changed.invocation.modelInvocable, false);
  assert.equal(changed.invocation.userInvocable, true);
  assert.equal(fs.existsSync(changed.backup), true);
  assert.match(fs.readFileSync(path.join(globalSkill, 'SKILL.md'), 'utf8'), /disable-model-invocation: true/);
  const sameAgain = await service.setLocalSkillInvocation({
    localId: globalItem.localId,
    workspace: env.project,
    modelInvocable: false,
  });
  assert.equal(sameAgain.changed, false);
  await service.setLocalSkillInvocation({
    localId: globalItem.localId,
    workspace: env.project,
    userInvocable: false,
  });
  state = await service.getLocalSkillsState({ workspace: env.project });
  const stopped = state.localSkills.find((item) => item.name === 'glob-skill');
  assert.equal(stopped.invocation.modelInvocable, false);
  assert.equal(stopped.invocation.userInvocable, false);
  assert.deepEqual(stopped.loadedPresets, ['默认预设']);
  await assert.rejects(() => service.setLocalSkillInvocation({
    localId: globalItem.localId,
    workspace: env.project,
    modelInvocable: 'yes',
  }), /布尔值/);
  await assert.rejects(() => service.getLocalSkillDetail({
    localId: 'not-a-local-id',
    workspace: env.project,
  }), /找不到这个本地技能/);

  const created = await service.createLocalSkill({
    name: 'created-skill',
    description: 'made here',
    whenToUse: 'only in tests',
    body: '# Created\n',
    scope: 'global',
    workspace: env.project,
  });
  assert.equal(created.name, 'created-skill');
  assert.equal(fs.existsSync(path.join(env.home, 'skills', 'created-skill', 'SKILL.md')), true);
  assert.match(fs.readFileSync(path.join(env.home, 'skills', 'created-skill', 'SKILL.md'), 'utf8'), /whenToUse: "only in tests"/);
  await assert.rejects(() => service.createLocalSkill({
    name: 'created-skill',
    description: 'again',
    scope: 'global',
    workspace: env.project,
  }), /已经存在/);

  const folderSource = path.join(root, 'folder-source');
  writeSkill(folderSource, { name: 'folder-skill', description: 'folder import', body: '# Folder\n' });
  const imported = await service.importLocalSkill({
    sourcePath: folderSource,
    scope: 'project',
    workspace: env.project,
  });
  assert.equal(imported.name, 'folder-skill');
  assert.equal(imported.files >= 1, true);
  assert.equal(fs.existsSync(path.join(env.project, '.dsh', 'skills', 'folder-skill', 'SKILL.md')), true);
  await assert.rejects(() => service.importLocalSkill({
    sourcePath: folderSource,
    scope: 'project',
    workspace: env.project,
  }), /已经存在/);

  const zip = makeStoreZip([{
    name: 'bundle/SKILL.md',
    data: '---\nname: zip-skill\ndescription: zip import\n---\n# Zip\n',
  }]);
  const zipImported = await service.importLocalSkillZip({
    zipBase64: zip.toString('base64'),
    scope: 'project',
    workspace: env.project,
  });
  assert.equal(zipImported.name, 'zip-skill');
  assert.equal(fs.existsSync(path.join(env.project, '.dsh', 'skills', 'zip-skill', 'SKILL.md')), true);
  await assert.rejects(() => service.importLocalSkillZip({
    zipBase64: zip.toString('base64'),
    scope: 'project',
    workspace: env.project,
  }), /已经存在/);
  await assert.rejects(() => service.importLocalSkillZip({
    zipBase64: Buffer.from('not a zip').toString('base64'),
    scope: 'global',
    workspace: env.project,
  }), /ZIP/);
}));

test('service: state, save skill, install with backup, plugin snapshot and install', () => withTemp(async (root) => {
  const env = serviceFixture(root);
  fs.mkdirSync(path.join(env.project, '.git'), { recursive: true });
  const projectSkill = path.join(env.project, '.dsh', 'skills', 'proj-skill');
  const globalSkill = path.join(env.home, 'skills', 'glob-skill');
  writeSkill(projectSkill, { name: 'proj-skill', description: 'project skill initial', extra: 'user-invocable: true\n' });
  writeSkill(globalSkill, { name: 'glob-skill', description: 'global skill initial', extra: 'disable-model-invocation: true\n' });
  const localPluginDir = installTestPlugin(env.profileDir);
  const fakePlugins = makeFakePluginManager(true);
  const skillsService = { async snapshot() { return { skills: snapshotFor(env.project, env.home) }; } };
  const service = createPersonalKitService({
    ...env,
    workspace: env.project,
    defaultRepoDir: path.join(root, 'repo'),
    pluginManager: fakePlugins.pluginManager,
    skillsService,
  });
  const empty = await service.getState({ workspace: env.project });
  assert.equal(empty.library.connected, false);
  assert.equal(empty.localSkills.length, 2);
  assert.equal(empty.localSkills.find((item) => item.name === 'proj-skill').status, 'effective');
  assert.equal(empty.localSkills.find((item) => item.name === 'glob-skill').status, 'effective');
  assert.equal(empty.localPlugins.length, 1);
  assert.equal(empty.localPlugins[0].libraryState, 'local');

  const created = await service.createLibrary({ name: '测试个人库' });
  assert.equal(created.initialCommit.committed, true, JSON.stringify(created));
  assert.equal(created.repoDir, path.join(root, 'repo'));
  assert.equal(validateLibrary(created.repoDir).ok, true);
  let state = await service.getState({ workspace: env.project });
  assert.equal(state.library.connected, true);
  assert.equal(state.library.name, '测试个人库');
  assert.equal(state.librarySkills.length, 0);
  assert.equal(state.localSkills.find((item) => item.name === 'glob-skill').libraryState, 'only-local');
  assert.equal(state.localPlugins[0].libraryState, 'only-local');

  // Save the global and project skills.
  const globalItem = state.localSkills.find((item) => item.name === 'glob-skill');
  const savedGlobal = await service.saveSkill({ localId: globalItem.localId, workspace: env.project });
  assert.equal(savedGlobal.commit.committed, true);
  assert.equal(fs.existsSync(path.join(created.repoDir, 'skills', 'glob-skill', 'SKILL.md')), true);
  const projectItem = state.localSkills.find((item) => item.name === 'proj-skill');
  const savedProject = await service.saveSkill({ localId: projectItem.localId, workspace: env.project });
  assert.equal(savedProject.commit.committed, true);
  assert.equal(fs.existsSync(path.join(created.repoDir, 'projects', 'project', 'skills', 'proj-skill', 'SKILL.md')), true);

  state = await service.getState({ workspace: env.project });
  assert.equal(state.localSkills.find((item) => item.name === 'glob-skill').libraryState, 'synced');
  assert.equal(state.librarySkills.length, 2);
  assert.equal(state.librarySkills.find((item) => item.name === 'proj-skill').projectKey, 'project');
  const savedGlobalAsset = state.librarySkills.find((item) => item.name === 'glob-skill');
  assert.equal(savedGlobalAsset.targets.global.synced, true);
  assert.equal(savedGlobalAsset.targets.project.exists, false);
  await service.installSkill({
    assetId: savedGlobalAsset.assetId,
    targetScope: 'project',
    workspace: env.project,
  });
  state = await service.getState({ workspace: env.project });
  assert.equal(state.librarySkills.find((item) => item.name === 'glob-skill').targets.project.synced, true);
  assert.equal(state.localPlugins[0].libraryState, 'only-local');

  // Local edit shows as different, and saving again clears the diff.
  fs.writeFileSync(path.join(globalSkill, 'SKILL.md'), fs.readFileSync(path.join(globalSkill, 'SKILL.md'), 'utf8').replace('initial', 'changed'), 'utf8');
  state = await service.getState({ workspace: env.project });
  const changedLocal = state.localSkills.find((item) => item.name === 'glob-skill');
  assert.equal(changedLocal.libraryState, 'different');
  assert.deepEqual(changedLocal.diff.changed, ['SKILL.md']);
  const changedAsset = state.librarySkills.find((item) => item.name === 'glob-skill');
  const skillDiff = await service.getLibraryDetail({
    kind: 'skill',
    assetId: changedAsset.assetId,
    workspace: env.project,
  });
  assert.equal(skillDiff.asset.name, 'glob-skill');
  assert.equal(skillDiff.local.name, 'glob-skill');
  assert.equal(skillDiff.diff.changed.includes('SKILL.md'), true);
  assert.match(skillDiff.content, /initial/);
  assert.match(skillDiff.localContent, /changed/);
  await service.saveSkill({ localId: changedLocal.localId, workspace: env.project });
  state = await service.getState({ workspace: env.project });
  assert.equal(state.localSkills.find((item) => item.name === 'glob-skill').libraryState, 'synced');

  // Overwrite with the library version; a backup must exist.
  fs.writeFileSync(path.join(globalSkill, 'SKILL.md'), fs.readFileSync(path.join(globalSkill, 'SKILL.md'), 'utf8').replace('changed', 'local-only'), 'utf8');
  const installed = await service.installSkill({
    assetId: 'skill:global:glob-skill',
    targetScope: 'global',
    workspace: env.project,
  });
  assert.equal(installed.backups.length, 1);
  assert.equal(fs.existsSync(installed.backups[0]), true);
  assert.match(fs.readFileSync(path.join(installed.backups[0], 'SKILL.md'), 'utf8'), /local-only/);
  assert.match(fs.readFileSync(path.join(globalSkill, 'SKILL.md'), 'utf8'), /changed/);
  const projectRestored = await service.installSkill({
    assetId: 'skill:project:project:proj-skill',
    targetScope: 'project',
    workspace: env.project,
  });
  assert.equal(projectRestored.backups.length, 1);
  assert.match(fs.readFileSync(path.join(projectSkill, 'SKILL.md'), 'utf8'), /initial/);

  // Plugin snapshot: dependency directory is omitted, then installed via the official manager.
  const savedPlugin = await service.savePlugin({ name: 'tiny-plugin' });
  assert.equal(savedPlugin.commit.committed, true);
  const storedPlugin = path.join(created.repoDir, 'plugins', 'tiny-plugin');
  assert.equal(fs.existsSync(path.join(storedPlugin, 'package.json')), true);
  assert.equal(fs.existsSync(path.join(storedPlugin, 'node_modules')), false);
  assert.equal(fs.existsSync(path.join(localPluginDir, 'node_modules', 'inner', 'index.js')), true);
  state = await service.getState({ workspace: env.project });
  assert.equal(state.localPlugins[0].libraryState, 'synced');
  assert.equal(state.libraryPlugins[0].libraryState, 'synced');
  assert.equal(state.libraryPlugins[0].assetId, 'plugin:tiny-plugin');
  const pluginDetail = await service.getLibraryDetail({
    kind: 'plugin',
    assetId: 'plugin:tiny-plugin',
    workspace: env.project,
  });
  assert.equal(pluginDetail.asset.version, '1.2.3');
  assert.equal(pluginDetail.local.name, 'tiny-plugin');
  assert.equal(pluginDetail.localMeta.name, 'tiny-plugin');
  assert.equal(pluginDetail.localFiles.some((entry) => entry.path === 'package.json'), true);
  assert.equal(pluginDetail.localDetailError, '');
  await assert.rejects(() => service.getLibraryDetail({
    kind: 'skill',
    assetId: 'skill:missing',
    workspace: env.project,
  }), /找不到这个个人库技能/);
  await assert.rejects(() => service.getLibraryDetail({
    kind: 'plugin',
    assetId: 'plugin:missing',
    workspace: env.project,
  }), /找不到这个个人库插件/);
  await assert.rejects(() => service.getLibraryDetail({
    kind: 'what',
    assetId: 'x',
    workspace: env.project,
  }), /详情类型必须是/);
  const installedPlugin = await service.installPlugin({ assetId: 'plugin:tiny-plugin', workspace: env.project });
  assert.equal(fakePlugins.calls.length, 1);
  assert.equal(fakePlugins.calls[0].spec, storedPlugin);
  assert.equal(fakePlugins.calls[0].options.enabled, true);
  assert.deepEqual(fakePlugins.calls[0].options.expected, { name: 'tiny-plugin', version: '1.2.3' });
  assert.equal(installedPlugin.install.application, 'applied');

  // A package without dsh.bundle.patch is not accepted as a plugin snapshot.
  const notBundle = installedPluginDir(env.profileDir, 'not-bundle');
  writePlugin(notBundle, { name: 'not-bundle', version: '1.0.0' });
  await assert.rejects(() => service.savePlugin({ name: 'not-bundle' }), /不是 DSH bundle 插件/);
  await assert.rejects(() => service.installSkill({ assetId: 'missing', targetScope: 'global', workspace: env.project }), /找不到/);
  await assert.rejects(() => service.saveSkill({ localId: 'missing', workspace: env.project }), /找不到/);
}));

test('service: clone, attach remote and fast-forward library', () => withTemp(async (root) => {
  const envA = serviceFixture(root);
  const serviceA = createPersonalKitService({
    ...envA,
    workspace: envA.project,
    defaultRepoDir: path.join(root, 'repo-a'),
    pluginManager: makeFakePluginManager(false).pluginManager,
  });
  const created = await serviceA.createLibrary({ name: '远程库' });
  assert.equal(created.initialCommit.committed, true);
  const remote = makeBareRemote(root);
  const attached = await serviceA.attachRemote({ remote, branch: 'main' });
  assert.equal(attached.pushed, true, attached.message);
  const configA = readPersonalKitConfig({ home: envA.home, stateDir: envA.stateDir });
  assert.equal(configA.remote, remote);

  const envB = serviceFixture(root);
  const serviceB = createPersonalKitService({
    ...envB,
    workspace: envB.project,
    defaultRepoDir: path.join(root, 'repo-b'),
    pluginManager: makeFakePluginManager(false).pluginManager,
  });
  const cloneDir = path.join(root, 'repo-clone');
  const cloned = await serviceB.cloneLibrary({ remote, dir: cloneDir, branch: 'main' });
  assert.equal(cloned.repoDir, cloneDir);
  let stateB = await serviceB.getState({ workspace: envB.project });
  assert.equal(stateB.library.connected, true);
  assert.equal(stateB.library.name, '远程库');

  // A new commit in A goes to the remote; B gets it with an explicit sync.
  fs.mkdirSync(path.join(created.repoDir, 'skills', 'new-skill'), { recursive: true });
  fs.writeFileSync(path.join(created.repoDir, 'skills', 'new-skill', 'SKILL.md'), '---\nname: new-skill\ndescription: from A\n---\nbody\n', 'utf8');
  const commitA = commitAll(created.repoDir, 'add a skill');
  assert.equal(commitA.committed, true);
  pushBranch(created.repoDir, 'main');
  const synced = await serviceB.syncLibrary();
  assert.equal(synced.changed, true);
  stateB = await serviceB.getState({ workspace: envB.project });
  assert.equal(stateB.librarySkills.some((item) => item.name === 'new-skill'), true);

  // A dirty worktree must not be overwritten by a pull.
  fs.mkdirSync(path.join(created.repoDir, 'skills', 'third-skill'), { recursive: true });
  fs.writeFileSync(path.join(created.repoDir, 'skills', 'third-skill', 'SKILL.md'), '---\nname: third-skill\ndescription: from A\n---\n', 'utf8');
  commitAll(created.repoDir, 'add a third skill');
  pushBranch(created.repoDir, 'main');
  fs.writeFileSync(path.join(cloneDir, 'README.md'), 'dirty\n', 'utf8');
  await assert.rejects(() => serviceB.syncLibrary(), /未提交改动/);
  gitRaw(['checkout', '--', 'README.md'], { cwd: cloneDir });
  const syncedAgain = await serviceB.syncLibrary();
  assert.equal(syncedAgain.changed, true);

  // A remote that contains no kit.json is not accepted as a connected library.
  const invalidRemote = makeBareRemote(path.join(root, 'invalid-remote-parent'));
  await assert.rejects(() => serviceB.cloneLibrary({ remote: invalidRemote, dir: path.join(root, 'invalid-clone') }), /不是个人库|kit\.json|clone/);
}));

test('service: clone rejects credentials embedded in remote URLs', () => withTemp(async (root) => {
  const env = serviceFixture(root);
  const service = createPersonalKitService({ ...env, defaultRepoDir: path.join(root, 'repo') });
  await assert.rejects(
    () => service.cloneLibrary({ remote: 'https://user:secret@example.test/me/kit.git', dir: path.join(root, 'repo') }),
    /不要把账号、密码或令牌写进 Git 地址/,
  );
}));

// ---------------------------------------------------------------------------
// Host route: DSH connection.fetch contract and JSON envelope
// ---------------------------------------------------------------------------

test('host: registers authenticated fetch route and dispatches RPC', () => withTemp(async (root) => {
  const env = serviceFixture(root);
  const routes = [];
  const effects = [];
  let disposed = false;
  const services = new Map();
  const connection = {
    fetch: {
      register(route) {
        routes.push(route);
        return () => { disposed = true; };
      },
    },
  };
  services.set('connection', connection);
  services.set('dshHomePath', () => env.home);
  services.set('profileContext', { dir: env.profileDir });
  services.set('skills', { async snapshot() { return { skills: [] }; } });
  services.set('pluginManager', makeFakePluginManager(false).pluginManager);
  const scope = {
    get(name) { return services.get(name); },
    effect(fn) { const result = fn(); effects.push(result); return result; },
  };
  const ctx = {
    get(name) { return services.get(name); },
    inject(deps, cb) { assert.deepEqual(deps, ['connection']); cb(scope); },
    logger: { warn() {}, debug() {} },
  };
  const oldProfile = process.env.DSH_PROFILE_DIR;
  delete process.env.DSH_PROFILE_DIR;
  try {
    const teardown = applyHost(ctx);
    assert.equal(routes.length, 1);
    assert.equal(effects.length, 1);
    assert.equal(routes[0].path, '/api/dsh-personal-kit/rpc');
    assert.deepEqual(routes[0].methods, ['POST']);
    assert.equal(routes[0].requestBody, 'buffered');
    assert.equal(typeof routes[0].fetch, 'function');
    const good = await routes[0].fetch(new Request('http://127.0.0.1/api/dsh-personal-kit/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'state', payload: { workspace: env.project } }),
    }));
    assert.equal(good.status, 200);
    const body = await good.json();
    assert.equal(body.ok, true);
    assert.equal(body.result.workspace.workspace, path.resolve(env.project));
    assert.equal(body.result.library.connected, false);
    const bad = await routes[0].fetch(new Request('http://127.0.0.1/api/dsh-personal-kit/rpc', {
      method: 'POST',
      body: JSON.stringify({ type: 'does-not-exist' }),
    }));
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).ok, false);
    const invalid = await routes[0].fetch(new Request('http://127.0.0.1/api/dsh-personal-kit/rpc', {
      method: 'POST',
      body: '{not json',
    }));
    assert.equal(invalid.status, 400);
    assert.match((await invalid.json()).error, /有效的 JSON/);
    teardown?.();
    assert.equal(disposed, true);
  } finally {
    if (oldProfile === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = oldProfile;
  }
}));

test('client and manifest: expected slot/route declarations, no prebuilt dependency', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const client = fs.readFileSync(path.join(root, 'client', 'client.js'), 'utf8');
  const host = fs.readFileSync(path.join(root, 'src', 'host', 'index.mjs'), 'utf8');
  assert.equal(pkg.name, 'dsh-personal-kit');
  assert.equal(pkg.version, '1.0.0');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dependencies, undefined);
  assert.match(client, /window\.__ModuleLoader__\.load/);
  assert.match(client, /name: 'main'/);
  assert.match(client, /name: 'sidebar\.panellist'/);
  assert.match(client, /name: 'settings\.section'/);
  assert.match(client, /surface: 'library'/);
  assert.match(client, /PersonalKitPanelRoot/);
  assert.match(client, /PersonalKitSettingsRoot/);
  assert.match(client, /function PersonalSkillsSection\(/);
  assert.match(client, /function PersonalKitSettingsRoot\(\) \{\s*return h\(PersonalSkillsSection\)/);
  const pluginInfo = client.match(/const PLUGIN_INFO = \{([\s\S]*?)\n\s*\};/);
  assert.ok(pluginInfo, 'personal kit should declare plugin info metadata');
  assert.equal(pluginInfo[1].includes(`version: '${pkg.version}'`), true, 'client plugin version must match package.json');
  assert.match(pluginInfo[1], /github: 'lpf20200901\/dsh-personal-kit'/);
  assert.match(pluginInfo[1], /slogan: '.*欢迎 Star/);
  assert.match(client, /function pluginInfoCard\(/);
  assert.equal(client.split('pluginInfoCard(),').length - 1 >= 2, true, 'plugin info card should render in both surfaces');
  assert.match(client, /插件信息/);
  assert.match(client, /GitHub/);
  const settingsStart = client.indexOf('function PersonalSkillsSection(');
  const settingsEnd = client.indexOf('function PersonalKitGlyph', settingsStart);
  assert.notEqual(settingsStart, -1);
  assert.notEqual(settingsEnd, -1);
  const settingsClient = client.slice(settingsStart, settingsEnd);
  for (const type of [
    'local-skills',
    'local-skill-detail',
    'set-skill-invocation',
    'create-local-skill',
    'import-local-skill',
    'import-local-skill-zip',
    'trash-local-skill',
    'restore-trash-entry',
    'purge-trash-entry',
  ]) {
    assert.match(settingsClient, new RegExp(`rpc\\('${type}'`));
  }
  for (const tied of ["rpc('state'", "rpc('save-skill'", "rpc('install-skill'", "rpc('sync-library'", "rpc('save-plugin'"]) {
    assert.equal(settingsClient.includes(tied), false, `personal skills must not call ${tied}`);
  }
  assert.match(client, /全局技能/);
  assert.match(client, /项目技能/);
  assert.match(client, /移入回收站/);
  for (const label of ['全部状态', 'DSH 生效中', '已停用', '被优先级覆盖', 'DSH 未识别', '诊断异常']) {
    assert.match(settingsClient, new RegExp(label), `personal skills should expose ${label}`);
  }
  for (const marker of ['dpk-stats', 'dpk-source-group', 'collapsedGroups', 'const sourceGroups = new Map']) {
    assert.equal(settingsClient.includes(marker), true, `personal skills should include ${marker}`);
  }
  assert.match(settingsClient, /tab === 'project' \? workspacePicker : null/);
  assert.match(client, /function SkillDetailModal\(/);
  assert.match(client, /function LibraryDetailModal\(/);
  assert.match(client, /function skillPluginName\(/);
  assert.match(client, /function lineDiff\(/);
  assert.match(client, /来自插件：/);
  assert.match(client, /rpc\('library-detail'/);
  assert.match(client, /这是个人库条目的只读详情/);
  assert.match(host, /case 'library-detail'/);
  assert.match(client, /function AddSkillModal\(/);
  assert.match(client, /新建 \/ 导入…/);
  assert.match(client, /模型自动调用/);
  assert.match(client, /SKILL\.md/);
  assert.match(client, /function BatchInstallModal\(/);
  assert.match(client, /function openBatchInstall\(/);
  assert.match(client, /function confirmBatchInstall\(/);
  assert.match(client, /function askSyncAll\(/);
  assert.match(client, /function runBatchOperation\(/);
  assert.match(client, /一键安装（\$\{bulkInstallCount\}）/);
  assert.match(client, /一键同步（\$\{bulkSyncCount\}）/);
  assert.match(client, /entry\.valid && entry\.asset && entry\.state === 'library-only'/);
  assert.match(client, /entry\.valid && \(entry\.state === 'library-only' \|\| entry\.state === 'local-only'\)/);
  assert.match(client, /不会自动覆盖/);
  assert.match(settingsClient, /data\.loadCheck/);
  assert.match(settingsClient, /loadedPresets/);
  assert.equal(client.includes('dpk-main-tabs'), true, 'library should have a Skills / Plugins tab bar');
  assert.equal(client.includes("assetKind === 'plugins' ? scopedPlugins : scopedSkills"), true);
  assert.equal(client.includes("if (tab === 'global') return item.scope === 'global' || item.scope === 'other';"), true);
  assert.equal(client.includes("tab !== 'trash'"), true, 'personal skills stats should follow the active tab');
  const settingsReturnStart = settingsClient.lastIndexOf("return h('div', { className: 'dpk-root' }");
  const settingsScrollStart = settingsClient.indexOf("h('div', { className: 'dpk-scroll' }", settingsReturnStart);
  assert.notEqual(settingsReturnStart, -1);
  assert.notEqual(settingsScrollStart, -1);
  assert.equal(
    settingsClient.slice(settingsReturnStart, settingsScrollStart).includes('workspacePicker'),
    false,
    'project context picker should not sit above the tab strip',
  );
  assert.equal(
    settingsClient.indexOf("tab === 'project' ? workspacePicker : null") > settingsClient.indexOf("className: 'dpk-tabs'"),
    true,
    'project context picker should follow the tab strip',
  );
  const chooseWorkspaceStart = settingsClient.indexOf('function chooseWorkspace(path)');
  const chooseWorkspaceEnd = settingsClient.indexOf('function ask(', chooseWorkspaceStart);
  assert.notEqual(chooseWorkspaceStart, -1);
  assert.notEqual(chooseWorkspaceEnd, -1);
  assert.equal(
    settingsClient.slice(chooseWorkspaceStart, chooseWorkspaceEnd).includes("setTab('global')"),
    false,
    'switching project context must stay on the project skills tab',
  );
  assert.match(client, /api\/dsh-personal-kit\/rpc/);
  assert.match(host, /connection\.fetch\.register/);
  assert.match(host, /case 'local-skills'/);
  assert.match(host, /case 'local-skill-detail'/);
  assert.match(host, /case 'set-skill-invocation'/);
  assert.match(host, /case 'create-local-skill'/);
  assert.match(host, /case 'import-local-skill'/);
  assert.match(host, /case 'import-local-skill-zip'/);
  assert.match(host, /case 'trash-local-skill'/);
  assert.match(host, /case 'restore-trash-entry'/);
  assert.match(host, /case 'purge-trash-entry'/);
  assert.equal(host.includes('webServer.register'), false);
  assert.equal(client.includes('dangerouslySetInnerHTML'), false);
  assert.equal(fs.existsSync(path.join(root, 'cordis.patch.yml')), true);
  assert.equal(fs.existsSync(path.join(root, 'README.md')), true);
});

function configureIdentity(dir, name) {
  assert.equal(gitRaw(['config', 'user.name', name], { cwd: dir }).ok, true);
  assert.equal(gitRaw(['config', 'user.email', 'test@example.invalid'], { cwd: dir }).ok, true);
  assert.equal(gitRaw(['config', 'core.autocrlf', 'false'], { cwd: dir }).ok, true);
}

async function main() {
  const coreOnly = process.argv.includes('--core');
  const gitCheck = spawnSync('git', ['--version'], { encoding: 'utf8' });
  let passed = 0;
  let failed = 0;
  const failures = [];
  for (const entry of TESTS) {
    if (coreOnly && entry.area !== 'core') continue;
    const started = Date.now();
    try {
      await entry.fn();
      passed += 1;
      console.log(`ok   ${entry.name} (${Date.now() - started}ms)`);
    } catch (error) {
      failed += 1;
      failures.push({ name: entry.name, error });
      console.log(`FAIL ${entry.name}`);
      console.log(error?.stack || String(error));
    }
  }
  if (!gitCheck || gitCheck.status !== 0) {
    console.log('note: git was not available; Git-backed tests may have failed above');
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});
