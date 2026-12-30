import fs from 'node:fs';
import path from 'node:path';
import {
  fileManifest,
  hashEntries,
  sha256,
  sha256File,
  compareManifests,
} from './files.mjs';
import {
  findProjectRoot,
  isPathInside,
  isValidSkillName,
  projectKeyForWorkspace,
  toPosix,
} from './paths.mjs';

function unquoteScalar(value) {
  let result = value.trim();
  if (result.length >= 2 && result.startsWith("'") && result.endsWith("'")) {
    return result.slice(1, -1).replace(/''/g, "'");
  }
  if (result.length >= 2 && result.startsWith('"') && result.endsWith('"')) {
    return result.slice(1, -1)
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  return result.replace(/\s+#.*$/u, '').trim();
}

function dedent(lines) {
  const nonEmpty = lines.filter((line) => line.trim().length > 0);
  const margin = nonEmpty.length
    ? Math.min(...nonEmpty.map((line) => (line.match(/^\s*/u)?.[0].length ?? 0)))
    : 0;
  return lines.map((line) => line.slice(margin));
}

/** A deliberately small frontmatter reader: enough for SKILL.md name/description. */
export function parseFrontmatter(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  if (lines[0]?.trim() !== '---') {
    return { data: null, error: 'SKILL.md 第一行必须是 ---（frontmatter 开头）' };
  }
  let end = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') {
      end = i;
      break;
    }
  }
  if (end < 0) return { data: null, error: 'frontmatter 缺少结束的 ---' };
  const data = {};
  let i = 1;
  while (i < end) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith('#') || /^\s+/u.test(line)) {
      i += 1;
      continue;
    }
    const match = /^([A-Za-z0-9_-]+):(?:\s*(.*))?$/u.exec(line);
    if (!match) {
      i += 1;
      continue;
    }
    const key = match[1];
    const rest = (match[2] ?? '').trim();
    i += 1;
    if (/^[|>][+-]?$/u.test(rest) || rest === '') {
      const block = [];
      while (i < end && (/^\s+/u.test(lines[i]) || lines[i].trim() === '')) {
        block.push(lines[i]);
        i += 1;
      }
      const cleaned = dedent(block);
      if (rest === '' && cleaned.some((entry) => entry.trim().startsWith('- '))) {
        data[key] = cleaned.filter((entry) => entry.trim()).map((entry) => entry.trim().slice(2).trim());
      } else if (rest.startsWith('>')) {
        data[key] = cleaned.join(' ').replace(/\s+/gu, ' ').trim();
      } else if (rest.startsWith('|')) {
        data[key] = cleaned.join('\n').replace(/\n+$/u, '');
      } else if (cleaned.some((entry) => entry.trim())) {
        data[key] = cleaned.join('\n').trim();
      } else {
        data[key] = '';
      }
    } else {
      data[key] = unquoteScalar(rest);
    }
  }
  return { data, error: null };
}

function normalizeInvocation(data) {
  const isFalse = (value) => value === false || value === 'false';
  const isTrue = (value) => value === true || value === 'true';
  const userInvocable = !isFalse(data?.['user-invocable']) && !isFalse(data?.userInvocable);
  const modelInvocable = !isTrue(data?.['disable-model-invocation']) && !isTrue(data?.disableModelInvocation);
  return { userInvocable, modelInvocable };
}

/**
 * Read one DSH-recognised skill: <name>/SKILL.md or a flat <name>.md.
 * Does not decide precedence; that belongs to the root comparison.
 */
export function readSkillAt(skillPath) {
  let stat;
  try {
    stat = fs.lstatSync(skillPath);
  } catch (error) {
    return {
      id: path.basename(skillPath).replace(/\.md$/i, ''),
      name: null,
      description: '',
      whenToUse: '',
      valid: false,
      errors: [`读不到技能：${error?.message ?? error}`],
      skillPath,
      file: '',
      kind: 'missing',
      invocation: { userInvocable: true, modelInvocable: true },
    };
  }
  if (stat.isSymbolicLink()) {
    return {
      id: path.basename(skillPath).replace(/\.md$/i, ''),
      name: null,
      description: '',
      whenToUse: '',
      valid: false,
      errors: ['不跟随符号链接技能'],
      skillPath,
      file: '',
      kind: 'symlink',
      invocation: { userInvocable: true, modelInvocable: true },
    };
  }
  let kind = 'dir';
  let file = path.join(skillPath, 'SKILL.md');
  if (stat.isFile()) {
    kind = 'flat';
    file = skillPath;
  } else if (!stat.isDirectory()) {
    return {
      id: path.basename(skillPath).replace(/\.md$/i, ''),
      name: null,
      description: '',
      whenToUse: '',
      valid: false,
      errors: ['不是普通技能文件或目录'],
      skillPath,
      file: '',
      kind: 'other',
      invocation: { userInvocable: true, modelInvocable: true },
    };
  }
  const id = kind === 'dir' ? path.basename(skillPath) : path.basename(skillPath).replace(/\.md$/i, '');
  try {
    if (fs.lstatSync(file).isSymbolicLink()) {
      return {
        id,
        name: null,
        description: '',
        whenToUse: '',
        valid: false,
        errors: ['不跟随符号链接技能文件'],
        skillPath,
        file,
        kind: 'symlink',
        invocation: { userInvocable: true, modelInvocable: true },
      };
    }
  } catch {
    // 缺失或不可读的情况交给下面 readFileSync 的原错误分支处理。
  }
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return {
      id,
      name: null,
      description: '',
      whenToUse: '',
      valid: false,
      errors: [kind === 'dir' ? '技能目录缺少 SKILL.md' : `读不到技能文件：${error?.code ?? error}`],
      skillPath,
      file,
      kind,
      invocation: { userInvocable: true, modelInvocable: true },
    };
  }
  const parsed = parseFrontmatter(text);
  const errors = [];
  if (parsed.error) errors.push(parsed.error);
  const data = parsed.data ?? {};
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const description = typeof data.description === 'string' ? data.description.trim() : '';
  const whenToUse = typeof data.whenToUse === 'string'
    ? data.whenToUse.trim()
    : (typeof data.when_to_use === 'string' ? data.when_to_use.trim() : '');
  if (!parsed.error) {
    if (!name) errors.push('frontmatter 缺少 name');
    else if (!isValidSkillName(name)) errors.push('技能名不合法（必须是 kebab-case）');
    if (!description) errors.push('frontmatter 缺少 description');
  }
  return {
    id,
    name: name || null,
    description,
    whenToUse,
    valid: errors.length === 0,
    errors,
    skillPath,
    file,
    kind,
    invocation: normalizeInvocation(data),
  };
}

/** Scan a skill root at exactly one level, matching DSH's layout. */
export function scanSkillRoot(root) {
  const skills = [];
  let names;
  try {
    names = fs.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return { skills, exists: false };
    throw error;
  }
  names.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of names) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isSymbolicLink()) {
      skills.push({
        id: path.basename(entry.name).replace(/\.md$/i, ''),
        name: null,
        description: '',
        whenToUse: '',
        valid: false,
        errors: ['不跟随符号链接技能'],
        skillPath: path.join(root, entry.name),
        file: '',
        kind: 'symlink',
        invocation: { userInvocable: true, modelInvocable: true },
      });
      continue;
    }
    if (entry.isDirectory()) {
      const skill = readSkillAt(path.join(root, entry.name));
      skills.push(skill);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md') && entry.name.toLowerCase() !== 'readme.md') {
      if (!fs.existsSync(path.join(root, entry.name))) continue;
      skills.push(readSkillAt(path.join(root, entry.name)));
    }
  }
  return { skills, exists: true };
}

/**
 * Build all local skill roots in DSH priority order.
 * Only user-dsh and project-dsh are managed; the two .agents roots are read-only.
 */
export function localSkillRoots({ home, agentsHome, projectRoot, workspace }) {
  const resolvedWorkspace = path.resolve(workspace || projectRoot || '.');
  const project = projectRoot ? path.resolve(projectRoot) : findProjectRoot(resolvedWorkspace);
  const roots = [
    {
      key: 'project-dsh',
      root: path.join(project, '.dsh', 'skills'),
      scope: 'project',
      rank: 100,
      managed: true,
      origin: '项目 .dsh/skills',
      projectRoot: project,
    },
    {
      key: 'project-agents',
      root: path.join(project, '.agents', 'skills'),
      scope: 'project',
      rank: 200,
      managed: false,
      origin: '项目 .agents/skills（只读）',
      projectRoot: project,
    },
    {
      key: 'user-dsh',
      root: path.join(home, 'skills'),
      scope: 'global',
      rank: 400,
      managed: true,
      origin: '全局 ~/.dsh/skills',
    },
    {
      key: 'user-agents',
      root: path.join(agentsHome, 'skills'),
      scope: 'global',
      rank: 500,
      managed: false,
      origin: '全局 ~/.agents/skills（只读）',
    },
  ];
  for (const root of roots) {
    const scan = scanSkillRoot(root.root);
    root.exists = scan.exists;
    root.skills = scan.skills;
  }
  return { workspace: resolvedWorkspace, projectRoot: project, roots };
}

export function sameEffectivePath(localSkillPath, effectivePath) {
  if (!effectivePath) return false;
  const a = path.resolve(localSkillPath);
  const b = path.resolve(effectivePath);
  if (a === b) return true;
  if (path.basename(b) === 'SKILL.md') return path.dirname(b) === a;
  if (path.basename(a) === 'SKILL.md') return path.dirname(a) === b;
  return false;
}

function effectiveLooksExternal(effective, roots) {
  const effectivePath = effective?.path;
  if (!effectivePath) return true;
  return !roots.some((root) => isPathInside(root.root, effectivePath));
}

/**
 * Present every local skill together with DSH's actual effective snapshot.
 * `effective` is the result of ctx.skills.snapshot/list; it may be omitted for pure-core tests.
 */
export function buildLocalSkillView({ home, agentsHome, projectRoot, workspace, effective = null }) {
  const rootData = localSkillRoots({ home, agentsHome, projectRoot, workspace });
  const effectiveList = Array.isArray(effective)
    ? effective
    : (Array.isArray(effective?.skills) ? effective.skills : []);
  const byName = new Map(effectiveList.map((item) => [item.name, item]));
  const items = [];
  const seenPaths = new Set();
  for (const root of rootData.roots) {
    for (const skill of root.skills) {
      const fullPath = path.resolve(skill.skillPath);
      if (seenPaths.has(fullPath)) continue;
      seenPaths.add(fullPath);
      const eff = skill.valid ? byName.get(skill.name) : null;
      let status;
      if (!skill.valid) status = 'invalid';
      else if (effective === null) status = 'effective';
      else if (eff && sameEffectivePath(fullPath, eff.path)) status = 'effective';
      else if (eff) status = 'overridden';
      else status = 'not-discovered';
      items.push({
        localId: sha256(fullPath).slice(0, 16),
        ...skill,
        path: fullPath,
        root: root.root,
        rootKey: root.key,
        scope: root.scope,
        origin: root.origin,
        rank: root.rank,
        managed: root.managed,
        readOnly: !root.managed,
        projectRoot: root.projectRoot,
        projectKey: root.projectRoot ? projectKeyForWorkspace(root.projectRoot) : undefined,
        status,
        effective: status === 'effective',
        effectivePath: eff?.path || null,
        effectiveSource: eff?.source || null,
        effectiveProvider: eff?.provider || null,
      });
    }
  }
  // Custom and bundled roots known to DSH but not represented by the four roots above.
  for (const eff of effectiveList) {
    const already = items.some((item) => sameEffectivePath(item.path, eff.path) || (item.name === eff.name && item.status === 'effective'));
    if (already) continue;
    if (eff.path && !effectiveLooksExternal(eff, rootData.roots)) continue;
    const identity = `${eff.source ?? ''}|${eff.provider ?? ''}|${eff.path ?? eff.name}`;
    items.push({
      localId: sha256(identity).slice(0, 16),
      id: eff.name,
      name: eff.name,
      description: eff.description ?? '',
      whenToUse: eff.whenToUse ?? '',
      valid: true,
      errors: [],
      kind: 'external',
      path: eff.path ?? '',
      file: eff.path ?? '',
      skillPath: eff.path ?? eff.name,
      root: '',
      rootKey: 'external',
      scope: 'other',
      origin: `其他技能根（${eff.source ?? eff.provider ?? '内置或自定义'}）`,
      rank: 1000,
      managed: false,
      readOnly: true,
      status: 'effective',
      effective: true,
      effectivePath: eff.path ?? null,
      effectiveSource: eff.source ?? null,
      effectiveProvider: eff.provider ?? null,
    });
  }
  items.sort((a, b) => {
    if (a.scope !== b.scope) return a.scope === 'global' ? -1 : b.scope === 'global' ? 1 : 0;
    return a.name?.localeCompare(b.name ?? '') ?? 0;
  });
  return { ...rootData, items, effectiveAvailable: effective !== null };
}

/** Content manifest of one skill in canonical form: a flat file becomes SKILL.md. */
export function skillManifest(skill) {
  if (skill.kind === 'flat') {
    const entry = { path: 'SKILL.md', size: fs.statSync(skill.skillPath).size, sha256: sha256File(skill.skillPath) };
    return { entries: [entry], skipped: [], hash: hashEntries([entry]) };
  }
  return fileManifest(skill.skillPath);
}

export function compareSkills(localSkill, librarySkill) {
  return compareManifests(skillManifest(localSkill), skillManifest(librarySkill));
}

/** Scan the skills in a library directory. Does not validate kit.json. */
export function scanLibrarySkills(repoDir) {
  const skills = [];
  const globalRoot = path.join(repoDir, 'skills');
  for (const skill of scanSkillRoot(globalRoot).skills) {
    skills.push({
      ...skill,
      assetId: `skill:global:${skill.id}`,
      scope: 'global',
      projectKey: null,
      libraryPath: toPosix(path.relative(repoDir, skill.skillPath)),
    });
  }
  const projectsRoot = path.join(repoDir, 'projects');
  let projectDirs = [];
  try {
    projectDirs = fs.readdirSync(projectsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  for (const projectKey of projectDirs) {
    for (const skill of scanSkillRoot(path.join(projectsRoot, projectKey, 'skills')).skills) {
      skills.push({
        ...skill,
        assetId: `skill:project:${projectKey}:${skill.id}`,
        scope: 'project',
        projectKey,
        libraryPath: toPosix(path.relative(repoDir, skill.skillPath)),
      });
    }
  }
  return skills;
}

export function validateLibrarySkillName(skill) {
  if (!skill.valid) throw new Error(`技能无效，不能入库或安装：${skill.errors.join('；')}`);
  if (!isValidSkillName(skill.name)) throw new Error(`技能名不合法：${skill.name}`);
  if (skill.name !== skill.id) {
    throw new Error(`技能目录名与 frontmatter name 不一致：${skill.id} ≠ ${skill.name}`);
  }
  return skill.name;
}
