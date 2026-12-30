import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  personalKitStateDir,
  readPersonalKitConfig,
  writePersonalKitConfig,
  validateBranchName,
} from '../core/config.mjs';
import {
  backupDirectory,
  backupFile,
  createLibrarySkeleton,
  validateLibrary,
} from '../core/library.mjs';
import {
  cloneRepo,
  addRemote,
  commitAll,
  commitPaths,
  divergence,
  fastForward,
  fetchOrigin,
  gitIdentity,
  gitOrigin,
  gitStatus,
  initGitRepo,
  isGitRepo,
  pushBranch,
} from '../core/git.mjs';
import {
  fileManifest,
} from '../core/files.mjs';
import {
  buildLocalSkillView,
  compareSkills,
  localSkillRoots,
  readSkillAt,
  sameEffectivePath,
  scanLibrarySkills,
  skillManifest,
  validateLibrarySkillName,
} from '../core/skills.mjs';
import {
  comparePluginDirs,
  installedPluginDir,
  pluginAssetDir,
  readPluginPackage,
  scanLibraryPlugins,
  snapshotPluginToDir,
} from '../core/plugins.mjs';
import {
  assertSkillName,
  expandHome,
  findProjectRoot,
  isPathInside,
  normalizeRepoDir,
  projectKeyForWorkspace,
  toPosix,
} from '../core/paths.mjs';
import { copyFlatSkill, copyTree } from '../core/files.mjs';
import {
  changeSkillInvocationText,
  createSkillDocument,
  unpackSkillZip,
} from '../core/skill-admin.mjs';
import {
  listTrash,
  moveSkillToTrash,
  purgeTrashEntry,
  restoreTrashEntry,
} from '../core/trash.mjs';

const DEFAULT_BRANCH = 'main';

function optionValue(value, ...args) {
  return typeof value === 'function' ? value(...args) : value;
}

function messageOf(error) {
  return error?.message ? String(error.message) : String(error);
}

function validateRemote(remote) {
  const value = String(remote ?? '').trim();
  if (!value) throw new Error('请填写私有库的 Git 地址');
  if (/^https?:\/\//iu.test(value)) {
    try {
      const url = new URL(value);
      if (url.username || url.password) {
        throw new Error('不要把账号、密码或令牌写进 Git 地址；请交给本机 Git 凭据管理器处理');
      }
    } catch (error) {
      if (/不要把账号/u.test(messageOf(error))) throw error;
    }
  }
  return value;
}

function cleanMessage(value, fallback) {
  const message = String(value ?? '').trim();
  return (message || fallback).slice(0, 500);
}

function sameSkillLocation(localSkill, librarySkill) {
  if (!localSkill?.valid || !librarySkill?.valid) return false;
  if (!localSkill.managed || localSkill.readOnly) return false;
  if (localSkill.scope !== librarySkill.scope) return false;
  if (localSkill.name !== librarySkill.name) return false;
  if (librarySkill.scope === 'global') return localSkill.rootKey === 'user-dsh';
  if (librarySkill.scope === 'project') {
    return localSkill.rootKey === 'project-dsh' && localSkill.projectKey === librarySkill.projectKey;
  }
  return false;
}

function safeManifestHash(dir) {
  try {
    if (!fs.existsSync(dir)) return null;
    return fileManifest(dir).hash;
  } catch {
    return null;
  }
}

function sameHash(left, right) {
  return typeof left === 'string' && typeof right === 'string' && left === right;
}

export function createPersonalKitService(options = {}) {
  function environment() {
    const homeValue = optionValue(options.home)
      ?? process.env.DSH_HOME
      ?? path.join(os.homedir(), '.dsh');
    const home = path.resolve(homeValue);
    const agentsValue = optionValue(options.agentsHome)
      ?? process.env.DSH_AGENTS_HOME
      ?? path.join(os.homedir(), '.agents');
    const agentsHome = path.resolve(agentsValue);
    const row = optionValue(options.stateDir);
    const domainHome = row ? path.resolve(row) : (options.home !== undefined ? personalKitStateDir({ home }) : personalKitStateDir({ home }));
    const fromEnv = optionValue(options.profileDir) ?? process.env.DSH_PROFILE_DIR ?? null;
    const profileDir = fromEnv ? path.resolve(fromEnv) : null;
    const defaultRepoDir = path.resolve(
      optionValue(options.defaultRepoDir) ?? path.join(home, 'personal-kit'),
    );
    return {
      home,
      agentsHome,
      domainHome,
      backupRoot: path.join(domainHome, 'backups'),
      trashDir: path.join(domainHome, 'trash'),
      profileDir,
      defaultRepoDir,
    };
  }

  function workspaceInfo(workspace) {
    const fallback = optionValue(options.workspace) ?? process.cwd();
    const given = typeof workspace === 'string' && workspace.trim() ? workspace.trim() : fallback;
    const pathValue = path.resolve(given);
    const projectRoot = findProjectRoot(pathValue);
    return {
      workspace: pathValue,
      projectRoot,
      projectKey: projectKeyForWorkspace(projectRoot),
    };
  }

  function loadConfig(env) {
    try {
      return { config: readPersonalKitConfig({ home: env.home, stateDir: env.domainHome }), error: null };
    } catch (error) {
      return {
        config: { repoDir: null, remote: '', branch: DEFAULT_BRANCH },
        error: messageOf(error),
      };
    }
  }

  async function pluginManager() {
    try {
      return optionValue(options.pluginManager) ?? null;
    } catch {
      return null;
    }
  }

  async function skillsService() {
    try {
      return optionValue(options.skillsService) ?? null;
    } catch {
      return null;
    }
  }

  async function agentPresetsService() {
    try {
      return optionValue(options.agentPresets) ?? null;
    } catch {
      return null;
    }
  }

  async function collectPresetLoads(skills, cwd) {
    const registry = await agentPresetsService();
    if (!registry || typeof registry.list !== 'function' || typeof registry.acquireScope !== 'function') {
      return { available: false, checked: 0, total: 0, loads: [], errors: [] };
    }
    let presets;
    try {
      presets = await registry.list();
    } catch (error) {
      return { available: false, checked: 0, total: 0, loads: [], errors: [messageOf(error)] };
    }
    const list = Array.isArray(presets) ? presets.filter((preset) => preset && typeof preset.id === 'string') : [];
    const loads = [];
    const errors = [];
    let checked = 0;
    for (const preset of list) {
      let lease = null;
      try {
        lease = await registry.acquireScope(preset.id);
        const snapshot = await skills.snapshot({ cwd, scope: lease?.key });
        loads.push({
          id: preset.id,
          name: typeof preset.name === 'string' && preset.name ? preset.name : preset.id,
          skills: Array.isArray(snapshot?.skills) ? snapshot.skills : [],
        });
        checked += 1;
      } catch (error) {
        errors.push(`${typeof preset.name === 'string' && preset.name ? preset.name : preset.id}: ${messageOf(error)}`);
      } finally {
        try {
          if (typeof lease?.[Symbol.asyncDispose] === 'function') await lease[Symbol.asyncDispose]();
          else if (typeof lease?.dispose === 'function') await lease.dispose();
        } catch {
          // A failed release should not hide the actual snapshot result.
        }
      }
    }
    return { available: checked > 0, checked, total: list.length, loads, errors };
  }

  function annotatePresetLoads(items, collected) {
    if (!collected.checked) {
      return {
        items: items.map((item) => ({ ...item, loadedPresets: [] })),
        loadCheck: {
          available: false,
          checked: 0,
          total: collected.total,
          matched: 0,
          errors: collected.errors,
        },
      };
    }
    const annotated = items.map((item) => {
      const loadedPresets = item.valid
        ? collected.loads
          .filter((preset) => preset.skills.some(
            (entry) => entry?.name === item.name && sameEffectivePath(item.path, entry?.path),
          ))
          .map((preset) => preset.name)
        : [];
      return { ...item, loadedPresets };
    });
    return {
      items: annotated,
      loadCheck: {
        available: true,
        checked: collected.checked,
        total: collected.total,
        matched: annotated.filter((item) => item.loadedPresets.length > 0).length,
        errors: collected.errors,
      },
    };
  }

  async function readLocalPlugins(env) {
    const manager = await pluginManager();
    if (!manager || typeof manager.listBundles !== 'function') {
      return { items: [], error: 'DSH 插件管理器暂时不可用，无法读取当前 profile 的插件' };
    }
    if (!env.profileDir) {
      return { items: [], error: '不知道当前 DSH profile 的目录，无法读取已装插件' };
    }
    try {
      const bundles = await manager.listBundles();
      const items = [];
      for (const bundle of Array.isArray(bundles) ? bundles : []) {
        if (!bundle?.installed || bundle.availability !== 'profile' || !bundle.name) continue;
        const dir = installedPluginDir(env.profileDir, bundle.name);
        let hash = null;
        let meta = null;
        try {
          if (fs.existsSync(dir)) {
            meta = readPluginPackage(dir);
            hash = meta.valid ? fileManifest(dir).hash : null;
          }
        } catch {
          // The official listing is still useful when a package directory cannot be read.
        }
        items.push({
          localId: `plugin:${bundle.name}`,
          assetId: `plugin:${bundle.name}`,
          kind: 'plugin',
          name: bundle.name,
          version: bundle.version ?? meta?.version ?? '',
          description: bundle.description ?? meta?.description ?? '',
          enabled: Boolean(bundle.enabled),
          availability: bundle.availability,
          source: bundle.source ?? '',
          official: Boolean(bundle.official),
          removable: Boolean(bundle.removable),
          dir,
          hash,
          valid: Boolean(meta?.valid),
          errors: meta && !meta.valid ? meta.errors : [],
        });
      }
      items.sort((a, b) => a.name.localeCompare(b.name));
      return { items, error: null };
    } catch (error) {
      return { items: [], error: `读取 DSH 插件列表失败：${messageOf(error)}` };
    }
  }

  function readLibraryAssets(repoDir, env, ws) {
    const skills = scanLibrarySkills(repoDir).map((skill) => {
      let manifest = null;
      let hash = null;
      try {
        manifest = skillManifestSafe(skill);
        hash = manifest?.hash ?? null;
      } catch {
        hash = null;
      }
      return {
        ...skill,
        kind: 'skill',
        manifestHash: hash,
        libraryState: skill.valid ? 'only-library' : 'invalid',
      };
    });
    const plugins = scanLibraryPlugins(repoDir).map((plugin) => ({
      ...plugin,
      localId: plugin.assetId,
      libraryState: plugin.valid ? 'only-library' : 'invalid',
    }));
    return { skills, plugins, projectKey: ws.projectKey };
  }

  function skillManifestSafe(skill) {
    // Imported lazily here to keep the service's top-level exports tidy for tests.
    return skillManifest(skill);
  }

  async function getState({ workspace } = {}) {
    const env = environment();
    const ws = workspaceInfo(workspace);
    const loaded = loadConfig(env);
    const config = loaded.config;
    const state = {
      ok: true,
      config,
      configError: loaded.error,
      defaults: { repoDir: env.defaultRepoDir, branch: DEFAULT_BRANCH },
      workspace: ws,
      library: {
        connected: false,
        ok: false,
        name: null,
        dir: config.repoDir,
        error: null,
      },
      git: null,
      gitIdentity: null,
      localSkills: [],
      librarySkills: [],
      localPlugins: [],
      libraryPlugins: [],
      effectiveAvailable: false,
      effectiveError: null,
      pluginError: null,
      backupRoot: env.backupRoot,
    };

    if (!config.repoDir) {
      state.library.error = '还没有连接私有库';
    } else {
      const validated = validateLibrary(config.repoDir);
      if (!validated.ok) {
        state.library.error = validated.error;
      } else {
        state.library.connected = true;
        state.library.ok = true;
        state.library.name = validated.meta.name;
        if (!isGitRepo(config.repoDir)) {
          state.library.warning = '这个目录还没有初始化 Git；请重新建立或连接私有库';
        } else {
          try {
            const status = gitStatus(config.repoDir);
            const remote = divergence(config.repoDir, config.branch);
            state.git = {
              ...status,
              head: status.branch,
              checkedOutBranch: status.branch,
              targetBranch: config.branch,
              remote,
            };
            state.gitIdentity = gitIdentity(config.repoDir);
          } catch (error) {
            state.git = {
              isRepo: true,
              clean: false,
              changed: [],
              branch: null,
              ahead: 0,
              behind: 0,
              error: messageOf(error),
            };
          }
        }
        try {
          const assets = readLibraryAssets(config.repoDir, env, ws);
          state.librarySkills = assets.skills;
          state.libraryPlugins = assets.plugins;
        } catch (error) {
          state.library.error = `读取私有库失败：${messageOf(error)}`;
        }
      }
    }

    let effective = null;
    const skills = await skillsService();
    if (skills && typeof skills.snapshot === 'function') {
      try {
        const snapshot = await skills.snapshot({ cwd: ws.workspace });
        effective = Array.isArray(snapshot?.skills) ? snapshot.skills : [];
      } catch (error) {
        state.effectiveError = `读取 DSH 实际生效技能失败：${messageOf(error)}`;
      }
    } else {
      state.effectiveError = 'DSH 技能服务暂时不可用；本机技能只按目录扫描显示';
    }

    const localView = buildLocalSkillView({
      home: env.home,
      agentsHome: env.agentsHome,
      projectRoot: ws.projectRoot,
      workspace: ws.workspace,
      effective,
    });
    state.effectiveAvailable = localView.effectiveAvailable;
    state.localSkills = localView.items.map((item) => {
      const match = item.valid
        ? state.librarySkills.find((asset) => sameSkillLocation(item, asset))
        : null;
      let libraryState = 'local';
      let diff = null;
      if (!item.valid) libraryState = 'invalid';
      else if (!item.managed) libraryState = 'read-only';
      else if (match) {
        diff = compareSkills(item, match);
        libraryState = diff.equal ? 'synced' : 'different';
        if (diff.equal) diff = null;
      } else if (state.library.connected) {
        libraryState = 'only-local';
      }
      return {
        ...item,
        canSave: Boolean(item.valid && item.managed && !item.readOnly),
        libraryAssetId: match?.assetId ?? null,
        libraryState,
        diff,
      };
    });
    state.librarySkills = state.librarySkills.map((asset) => {
      if (!asset.valid) return asset;
      const targetFor = (scope) => {
        const localTarget = state.localSkills.find((item) => (
          item.valid
          && item.name === asset.name
          && item.scope === scope
          && (scope === 'global' || item.projectKey === ws.projectKey)
        ));
        if (!localTarget) return { exists: false, synced: false, diff: null };
        const targetDiff = compareSkills(localTarget, asset);
        return {
          exists: true,
          synced: targetDiff.equal,
          diff: targetDiff.equal ? null : targetDiff,
        };
      };
      const targets = { global: targetFor('global'), project: targetFor('project') };
      const localMatch = state.localSkills.find((item) => sameSkillLocation(item, asset));
      if (!localMatch) {
        return {
          ...asset,
          libraryState: 'only-library',
          installable: true,
          targetScope: asset.scope,
          otherProject: asset.scope === 'project' && asset.projectKey !== ws.projectKey,
          targets,
        };
      }
      const diff = compareSkills(localMatch, asset);
      return {
        ...asset,
        libraryState: diff.equal ? 'synced' : 'different',
        localDiff: diff.equal ? null : diff,
        installable: true,
        targetScope: asset.scope,
        otherProject: asset.scope === 'project' && asset.projectKey !== ws.projectKey,
        targets,
      };
    });

    const localPlugins = await readLocalPlugins(env);
    state.pluginError = localPlugins.error;
    state.localPlugins = localPlugins.items.map((item) => {
      const match = state.libraryPlugins.find((asset) => asset.valid && asset.name === item.name);
      if (!match) {
        return {
          ...item,
          libraryAssetId: null,
          libraryState: state.library.connected ? 'only-local' : 'local',
          diff: null,
        };
      }
      let diff;
      try {
        const localDir = item.dir;
        diff = localDir && fs.existsSync(localDir)
          ? comparePluginDirsSafe(localDir, match.dir)
          : null;
      } catch {
        diff = null;
      }
      const synced = sameHash(item.hash, match.hash);
      return {
        ...item,
        libraryAssetId: match.assetId,
        libraryState: synced ? 'synced' : 'different',
        diff: synced ? null : diff,
      };
    });
    state.libraryPlugins = state.libraryPlugins.map((asset) => {
      if (!asset.valid) return asset;
      const localMatch = state.localPlugins.find((item) => item.name === asset.name);
      if (!localMatch) {
        return { ...asset, libraryState: 'only-library', installable: true };
      }
      const synced = sameHash(localMatch.hash, asset.hash);
      return {
        ...asset,
        libraryState: synced ? 'synced' : 'different',
        localDiff: synced ? null : comparePluginDirsSafe(localMatch.dir, asset.dir),
        installable: true,
      };
    });

    return state;
  }

  function readDetailText(file) {
    if (!file) return { content: '', bytes: 0, error: '这个条目没有可直接读取的文件' };
    try {
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) return { content: '', bytes: 0, error: '不跟随符号链接文件' };
      if (!stat.isFile()) return { content: '', bytes: 0, error: '这个路径不是单个文件' };
      if (stat.size > 1024 * 1024) {
        return { content: '', bytes: stat.size, error: '文件超过 1 MB，不在面板里展开预览' };
      }
      return { content: fs.readFileSync(file, 'utf8'), bytes: stat.size, error: '' };
    } catch (error) {
      return { content: '', bytes: 0, error: messageOf(error) };
    }
  }

  /**
   * Read-only view used by the library card detail modal. This never edits
   * either the working tree or the local installation.
   */
  async function getLibraryDetail({ kind, assetId, workspace } = {}) {
    const state = await getState({ workspace });
    const wanted = String(assetId || '');
    if (kind === 'skill') {
      const asset = state.librarySkills.find((item) => item.assetId === wanted);
      if (!asset) throw new Error('找不到这个个人库技能（可能已被移动或删除），请刷新后再试');
      const local = state.localSkills.find((item) => item.libraryAssetId === asset.assetId) || null;
      const libraryText = asset.valid === false
        ? { content: '', bytes: 0, error: '这个技能文件无效，不能预览正文' }
        : readDetailText(asset.file);
      const localText = local
        ? (local.valid === false
            ? { content: '', bytes: 0, error: '本机这个技能文件无效，不能预览正文' }
            : readDetailText(local.file))
        : { content: '', bytes: 0, error: '' };
      return {
        ok: true,
        kind,
        asset,
        local,
        diff: asset.localDiff || null,
        content: libraryText.content,
        contentBytes: libraryText.bytes,
        contentError: libraryText.error,
        localContent: localText.content,
        localContentBytes: localText.bytes,
        localContentError: localText.error,
      };
    }
    if (kind === 'plugin') {
      const asset = state.libraryPlugins.find((item) => item.assetId === wanted);
      if (!asset) throw new Error('找不到这个个人库插件（可能已被移动或删除），请刷新后再试');
      const local = state.localPlugins.find((item) => item.name === asset.name) || null;
      let localMeta = null;
      let localFiles = null;
      let localDetailError = '';
      if (local?.dir) {
        try {
          localMeta = readPluginPackage(local.dir).packageJson || null;
          localFiles = fileManifest(local.dir).entries;
        } catch (error) {
          localDetailError = messageOf(error);
        }
      }
      return {
        ok: true,
        kind,
        asset,
        local,
        diff: asset.localDiff || null,
        localMeta,
        localFiles,
        localDetailError,
      };
    }
    throw new Error('详情类型必须是 skill 或 plugin');
  }

  function requireLibrary(env) {
    const loaded = loadConfig(env);
    if (loaded.error) throw new Error(loaded.error);
    const config = loaded.config;
    if (!config.repoDir) throw new Error('还没有连接私有库');
    const validated = validateLibrary(config.repoDir);
    if (!validated.ok) throw new Error(validated.error);
    if (!isGitRepo(config.repoDir)) throw new Error('私有库目录还没有初始化 Git');
    return { config, validated };
  }

  async function createLibrary({ dir, name, workspace } = {}) {
    const env = environment();
    const target = dir ? normalizeRepoDir(dir, env.home) : env.defaultRepoDir;
    const cleanName = String(name ?? '').trim() || '我的个人库';
    createLibrarySkeleton(target, { name: cleanName });
    initGitRepo(target, DEFAULT_BRANCH);
    let initialCommit = { committed: false, message: '' };
    try {
      initialCommit = commitAll(target, 'chore: 初始化个人库');
    } catch (error) {
      // Leave the skeleton in place so the person can configure Git and retry.
      initialCommit = { committed: false, message: messageOf(error) };
    }
    writePersonalKitConfig({ home: env.home, stateDir: env.domainHome }, {
      repoDir: target,
      remote: '',
      branch: DEFAULT_BRANCH,
    });
    return { repoDir: target, branch: DEFAULT_BRANCH, initialCommit };
  }

  async function cloneLibrary({ remote, dir, branch, workspace } = {}) {
    const env = environment();
    const url = validateRemote(remote);
    const target = dir ? normalizeRepoDir(dir, env.home) : path.join(env.home, 'personal-kit');
    const branchName = validateBranchName(branch || DEFAULT_BRANCH);
    cloneRepo({ remote: url, dir: target, branch: branchName });
    const validated = validateLibrary(target);
    if (!validated.ok) throw new Error(`${validated.error}（已 clone，但不会把无效目录当作个人库）`);
    const origin = gitOrigin(target) || url;
    writePersonalKitConfig({ home: env.home, stateDir: env.domainHome }, {
      repoDir: target,
      remote: origin,
      branch: branchName,
    });
    return { repoDir: target, branch: branchName };
  }

  async function useExisting({ dir, remote, branch } = {}) {
    const env = environment();
    const target = dir ? normalizeRepoDir(dir, env.home) : env.defaultRepoDir;
    const validated = validateLibrary(target);
    if (!validated.ok) throw new Error(validated.error);
    if (!isGitRepo(target)) initGitRepo(target, branch || DEFAULT_BRANCH);
    let url = String(remote ?? '').trim();
    if (url) {
      url = validateRemote(url);
      addRemote(target, url);
    } else {
      url = gitOrigin(target);
    }
    const branchName = validateBranchName(branch || DEFAULT_BRANCH);
    writePersonalKitConfig({ home: env.home, stateDir: env.domainHome }, {
      repoDir: target,
      remote: url,
      branch: branchName,
    });
    return { repoDir: target, branch: branchName };
  }

  async function attachRemote({ remote, branch } = {}) {
    const env = environment();
    const { config } = requireLibrary(env);
    const url = validateRemote(remote);
    const branchName = validateBranchName(branch || config.branch || DEFAULT_BRANCH);
    addRemote(config.repoDir, url);
    writePersonalKitConfig({ home: env.home, stateDir: env.domainHome }, { ...config, remote: url, branch: branchName });
    let pushed = false;
    let pushMessage = '已连接远端';
    try {
      if (isGitRepo(config.repoDir)) {
        // Push only the current committed state. A non-fast-forward push stays
        // intact locally and is reported to the user for an explicit pull.
        pushBranch(config.repoDir, branchName);
        pushed = true;
        pushMessage = '已连接远端并推送当前分支';
      }
    } catch (error) {
      pushMessage = `已保存远端地址，但首次推送未完成：${messageOf(error)}`;
      if (isGitRepo(config.repoDir)) {
        try {
          fetchOrigin(config.repoDir, branchName);
        } catch {
          // Keep the original push error as the useful message for the UI.
        }
      }
    }
    return { repoDir: config.repoDir, branch: branchName, pushed, message: pushMessage };
  }

  async function syncLibrary() {
    const env = environment();
    const { config } = requireLibrary(env);
    if (!config.remote && !gitOrigin(config.repoDir)) throw new Error('还没有配置远端地址');
    fetchOrigin(config.repoDir, config.branch || DEFAULT_BRANCH);
    const result = fastForward(config.repoDir, config.branch || DEFAULT_BRANCH);
    return result;
  }

  async function saveSkill({ localId, workspace, message } = {}) {
    const env = environment();
    const { config } = requireLibrary(env);
    const ws = workspaceInfo(workspace);
    const effective = await readEffectiveSkills(ws.workspace);
    const { items } = buildLocalSkillView({
      home: env.home,
      agentsHome: env.agentsHome,
      projectRoot: ws.projectRoot,
      workspace: ws.workspace,
      effective,
    });
    const local = items.find((item) => item.localId === localId);
    if (!local) throw new Error('找不到要保存的本机技能（可能刚被改动，请刷新后重试）');
    if (!local.valid) throw new Error(`技能无效，不能存入：${local.errors.join('；')}`);
    if (!local.managed || local.readOnly) throw new Error('这个技能位于只读技能根，不能由本工具直接修改');
    validateLibrarySkillName(local);
    const projectKey = local.scope === 'project'
      ? projectKeyForWorkspace(local.projectRoot || ws.projectRoot)
      : null;
    const root = local.scope === 'global'
      ? path.join(config.repoDir, 'skills')
      : path.join(config.repoDir, 'projects', projectKey, 'skills');
    const targetDir = path.join(root, local.name);
    const oldFlat = path.join(root, `${local.name}.md`);
    const touched = [];
    if (fs.existsSync(targetDir)) {
      const backup = backupDirectory(targetDir, env.backupRoot, { prefix: `skill-${local.name}` });
      fs.rmSync(targetDir, { recursive: true, force: true });
      touched.push(path.relative(config.repoDir, targetDir));
      if (backup) touched.push(path.relative(config.repoDir, targetDir));
    }
    if (fs.existsSync(oldFlat)) {
      backupFile(oldFlat, env.backupRoot, { prefix: `skill-${local.name}` });
      fs.rmSync(oldFlat, { force: true });
      touched.push(path.relative(config.repoDir, oldFlat));
    }
    if (local.kind === 'flat') copyFlatSkill(local.skillPath, targetDir);
    else copyTree(local.skillPath, targetDir);
    touched.push(path.relative(config.repoDir, targetDir));
    const relative = [...new Set(touched.map((p) => toPosix(p)))];
    const commit = commitPaths(
      config.repoDir,
      relative,
      cleanMessage(message, `chore: 保存技能 ${local.name}`),
    );
    let pushed = false;
    let pushError = null;
    if (commit.committed && (config.remote || gitOrigin(config.repoDir))) {
      try {
        pushBranch(config.repoDir, config.branch || DEFAULT_BRANCH);
        pushed = true;
      } catch (error) {
        pushError = messageOf(error);
      }
    }
    return {
      kind: 'skill',
      name: local.name,
      target: toPosix(path.relative(config.repoDir, targetDir)),
      commit,
      pushed,
      pushError,
    };
  }

  async function readEffectiveSkills(workspace) {
    const skills = await skillsService();
    if (!skills || typeof skills.snapshot !== 'function') return null;
    try {
      const snapshot = await skills.snapshot({ cwd: workspace });
      return Array.isArray(snapshot?.skills) ? snapshot.skills : [];
    } catch {
      return null;
    }
  }

  async function installSkill({ assetId, targetScope, workspace, projectRoot: wantedProjectRoot } = {}) {
    const env = environment();
    const { config } = requireLibrary(env);
    const ws = workspaceInfo(workspace);
    const asset = scanLibrarySkills(config.repoDir).find((item) => item.assetId === assetId);
    if (!asset) throw new Error('私有库里找不到这个技能');
    if (!asset.valid) throw new Error(`技能无效，不能安装：${asset.errors.join('；')}`);
    validateLibrarySkillName(asset);
    if (targetScope !== 'global' && targetScope !== 'project') throw new Error('安装目标只能是全局或当前项目');
    let root;
    let displayRoot;
    if (targetScope === 'global') {
      root = path.join(env.home, 'skills');
      displayRoot = '全局 ~/.dsh/skills';
    } else {
      const projectRoot = wantedProjectRoot ? path.resolve(wantedProjectRoot) : ws.projectRoot;
      root = path.join(projectRoot, '.dsh', 'skills');
      displayRoot = `当前项目 ${path.basename(projectRoot)}/.dsh/skills`;
    }
    const targetDir = path.join(root, asset.name);
    const oldFlat = path.join(root, `${asset.name}.md`);
    const backups = [];
    if (fs.existsSync(targetDir)) {
      const backup = backupDirectory(targetDir, env.backupRoot, { prefix: `skill-${asset.name}` });
      if (backup) backups.push(backup);
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    if (fs.existsSync(oldFlat)) {
      const backup = backupFile(oldFlat, env.backupRoot, { prefix: `skill-${asset.name}` });
      if (backup) backups.push(backup);
      fs.rmSync(oldFlat, { force: true });
    }
    if (asset.kind === 'flat') copyFlatSkill(asset.file, targetDir);
    else copyTree(asset.skillPath, targetDir);
    return {
      kind: 'skill',
      name: asset.name,
      targetScope,
      targetDir,
      displayRoot,
      backups,
    };
  }

  async function savePlugin({ name, message } = {}) {
    const env = environment();
    const { config } = requireLibrary(env);
    if (!name) throw new Error('缺少插件包名');
    if (!env.profileDir) throw new Error('不知道当前 DSH profile 的目录');
    const srcDir = installedPluginDir(env.profileDir, name);
    const meta = readPluginPackage(srcDir);
    if (!meta.valid) throw new Error(`本机已装插件缺少可用包：${meta.errors.join('；')}`);
    if (!meta.packageJson?.dsh?.bundle?.patch) {
      throw new Error('这个包不是 DSH bundle 插件（缺少 dsh.bundle.patch），v0.1.0 只保存可装回的插件包');
    }
    const targetDir = pluginAssetDir(config.repoDir, name);
    const backups = [];
    if (fs.existsSync(targetDir)) {
      const backup = backupDirectory(targetDir, env.backupRoot, { prefix: `plugin-${name.replace(/[@/]/gu, '-')}` });
      if (backup) backups.push(backup);
    }
    const snapshot = snapshotPluginToDir(srcDir, targetDir, name);
    const relative = toPosix(path.relative(config.repoDir, targetDir));
    const commit = commitPaths(
      config.repoDir,
      [relative],
      cleanMessage(message, `chore: 保存插件 ${name}`),
    );
    let pushed = false;
    let pushError = null;
    if (commit.committed && (config.remote || gitOrigin(config.repoDir))) {
      try {
        pushBranch(config.repoDir, config.branch || DEFAULT_BRANCH);
        pushed = true;
      } catch (error) {
        pushError = messageOf(error);
      }
    }
    return {
      kind: 'plugin',
      name,
      version: meta.version,
      target: relative,
      fileCount: snapshot.files.length,
      skipped: snapshot.skipped,
      backups,
      commit,
      pushed,
      pushError,
    };
  }

  async function installPlugin({ assetId, workspace } = {}) {
    const env = environment();
    const { config } = requireLibrary(env);
    const asset = scanLibraryPlugins(config.repoDir).find((item) => item.assetId === assetId);
    if (!asset) throw new Error('私有库里找不到这个插件');
    if (!asset.valid) throw new Error(`插件快照无效：${asset.errors.join('；')}`);
    const manager = await pluginManager();
    if (!manager || typeof manager.installBundle !== 'function') {
      throw new Error('DSH 插件管理器暂时不可用，无法安装插件');
    }
    const result = await manager.installBundle(asset.dir, {
      enabled: true,
      expected: { name: asset.name, version: asset.version },
    });
    return {
      kind: 'plugin',
      name: asset.name,
      version: asset.version,
      install: result,
    };
  }

  /**
   * Local-only skill management for "设置 → 个人技能".
   * Deliberately does not read the personal library config, git status, or plugin state.
   */
  async function getLocalSkillsState({ workspace } = {}) {
    const env = environment();
    const ws = workspaceInfo(workspace);
    let effective = null;
    let effectiveError = null;
    const skills = await skillsService();
    if (skills && typeof skills.snapshot === 'function') {
      try {
        const snapshot = await skills.snapshot({ cwd: ws.workspace });
        effective = Array.isArray(snapshot?.skills) ? snapshot.skills : [];
      } catch (error) {
        effectiveError = `读取 DSH 实际生效技能失败：${messageOf(error)}`;
      }
    } else {
      effectiveError = 'DSH 技能服务暂时不可用；本机技能只按目录扫描显示';
    }
    const view = buildLocalSkillView({
      home: env.home,
      agentsHome: env.agentsHome,
      projectRoot: ws.projectRoot,
      workspace: ws.workspace,
      effective,
    });
    const presetLoads = skills && typeof skills.snapshot === 'function'
      ? await collectPresetLoads(skills, ws.workspace)
      : { available: false, checked: 0, total: 0, loads: [], errors: [] };
    const annotated = annotatePresetLoads(view.items, presetLoads);
    return {
      ok: true,
      workspace: ws,
      localSkills: annotated.items.map((item) => ({
        ...item,
        canTrash: Boolean(item.managed && !item.readOnly && item.path),
      })),
      trash: listTrash(env.trashDir),
      effectiveAvailable: view.effectiveAvailable,
      effectiveError,
      loadCheck: annotated.loadCheck,
    };
  }

  function localSkillFor(env, ws, localId) {
    if (!localId) throw new Error('缺少技能编号');
    const view = buildLocalSkillView({
      home: env.home,
      agentsHome: env.agentsHome,
      projectRoot: ws.projectRoot,
      workspace: ws.workspace,
    });
    const item = view.items.find((candidate) => candidate.localId === localId);
    if (!item) throw new Error('找不到这个本地技能（可能已被移动或删除），请刷新后再试');
    return item;
  }

  function managedRootFor(env, ws, scope) {
    if (scope !== 'global' && scope !== 'project') {
      throw new Error('请选择把技能放到全局，还是当前项目');
    }
    const rootData = localSkillRoots({
      home: env.home,
      agentsHome: env.agentsHome,
      projectRoot: ws.projectRoot,
      workspace: ws.workspace,
    });
    const root = rootData.roots.find((candidate) => candidate.key === (scope === 'global' ? 'user-dsh' : 'project-dsh'));
    if (!root?.managed || !root.root) throw new Error('没有找到可写入的技能目录');
    return root;
  }

  function ensureSkillNameFree(root, name) {
    assertSkillName(name);
    const dir = path.join(root.root, name);
    const flat = path.join(root.root, `${name}.md`);
    if (fs.existsSync(dir) || fs.existsSync(flat)) {
      throw new Error(`「${name}」已经存在，不会覆盖；请换个技能名或先移走旧技能`);
    }
    return { dir, flat };
  }

  function copyImportedSkill(env, ws, scope, sourceDir, info) {
    const root = managedRootFor(env, ws, scope);
    const target = ensureSkillNameFree(root, info.name);
    if (isPathInside(sourceDir, target.dir)) {
      throw new Error('不能把技能导入到它自己的子目录里');
    }
    fs.mkdirSync(root.root, { recursive: true });
    fs.mkdirSync(target.dir);
    try {
      const copied = copyTree(sourceDir, target.dir);
      const check = readSkillAt(target.dir);
      if (!check.valid) throw new Error(`导入后的技能无效：${check.errors.join('；')}`);
      return {
        ok: true,
        name: check.name,
        scope,
        path: target.dir,
        file: check.file,
        files: copied.files.length,
        skipped: copied.skipped,
      };
    } catch (error) {
      fs.rmSync(target.dir, { recursive: true, force: true });
      throw error;
    }
  }

  async function getLocalSkillDetail({ localId, workspace } = {}) {
    const env = environment();
    const ws = workspaceInfo(workspace);
    const item = localSkillFor(env, ws, localId);
    let content = '';
    let bytes = 0;
    let modifiedAt = null;
    let detailError = '';
    try {
      if (!item.file) throw new Error('这个技能没有可直接读取的本地文件');
      const stat = fs.lstatSync(item.file);
      if (stat.isSymbolicLink()) throw new Error('不跟随符号链接的技能文件');
      if (!stat.isFile()) throw new Error('这个技能不是单个 SKILL.md 文件');
      bytes = stat.size;
      modifiedAt = stat.mtimeMs;
      if (bytes > 1024 * 1024) throw new Error('SKILL.md 超过 1 MB，不在面板里展开预览');
      content = fs.readFileSync(item.file, 'utf8');
    } catch (error) {
      detailError = messageOf(error);
    }
    return {
      ok: true,
      localId: item.localId,
      name: item.name,
      path: item.path,
      file: item.file || null,
      scope: item.scope,
      kind: item.kind,
      status: item.status,
      valid: item.valid,
      errors: item.errors || [],
      invocation: item.invocation || { modelInvocable: true, userInvocable: true },
      description: item.description || '',
      whenToUse: item.whenToUse || '',
      effectivePath: item.effectivePath || null,
      content,
      bytes,
      modifiedAt,
      detailError,
      canEdit: Boolean(item.valid && item.managed && !item.readOnly),
      canTrash: Boolean(item.managed && !item.readOnly && item.path),
    };
  }

  async function setLocalSkillInvocation({ localId, workspace, modelInvocable, userInvocable } = {}) {
    const env = environment();
    const ws = workspaceInfo(workspace);
    const modelGiven = modelInvocable !== undefined;
    const userGiven = userInvocable !== undefined;
    if ((modelGiven && typeof modelInvocable !== 'boolean') || (userGiven && typeof userInvocable !== 'boolean')) {
      throw new Error('启用状态必须是布尔值');
    }
    const wantsModel = modelGiven;
    const wantsUser = userGiven;
    if (!wantsModel && !wantsUser) throw new Error('没有指定要修改的启用状态');
    const item = localSkillFor(env, ws, localId);
    if (!item.valid) throw new Error(`这个技能文件无效：${(item.errors || []).join('；')}`);
    if (!item.managed || item.readOnly) throw new Error('这个技能来自只读技能根，不能在个人技能里修改启用状态');
    if (!item.file) throw new Error('找不到这个技能的 SKILL.md 文件');
    const before = fs.readFileSync(item.file, 'utf8');
    const after = changeSkillInvocationText(before, {
      modelInvocable: wantsModel ? modelInvocable : undefined,
      userInvocable: wantsUser ? userInvocable : undefined,
    });
    if (after === before) {
      return { changed: false, localId: item.localId, name: item.name, invocation: item.invocation };
    }
    const backup = backupFile(item.file, env.backupRoot, { prefix: `skill-${item.id}` });
    fs.writeFileSync(item.file, after, 'utf8');
    const reread = readSkillAt(item.path);
    if (!reread.valid) {
      fs.writeFileSync(item.file, before, 'utf8');
      throw new Error(`修改启用状态后技能校验失败，已回滚：${reread.errors.join('；')}`);
    }
    return {
      changed: true,
      localId: item.localId,
      name: reread.name,
      invocation: reread.invocation,
      backup,
    };
  }

  async function createLocalSkill({ name, description, whenToUse, body, scope, workspace } = {}) {
    const env = environment();
    const ws = workspaceInfo(workspace);
    const id = String(name ?? '').trim();
    assertSkillName(id);
    const root = managedRootFor(env, ws, scope);
    const target = ensureSkillNameFree(root, id);
    const text = createSkillDocument({ name: id, description, whenToUse, body });
    fs.mkdirSync(root.root, { recursive: true });
    fs.mkdirSync(target.dir);
    try {
      fs.writeFileSync(path.join(target.dir, 'SKILL.md'), text, { encoding: 'utf8', flag: 'wx' });
      const check = readSkillAt(target.dir);
      if (!check.valid) throw new Error(`新建的技能无效：${check.errors.join('；')}`);
      return { ok: true, name: check.name, scope, path: target.dir, file: check.file };
    } catch (error) {
      fs.rmSync(target.dir, { recursive: true, force: true });
      throw error;
    }
  }

  async function importLocalSkill({ sourcePath, scope, workspace } = {}) {
    const env = environment();
    const ws = workspaceInfo(workspace);
    const source = expandHome(String(sourcePath ?? ''), env.home);
    if (!String(sourcePath ?? '').trim()) throw new Error('请填写要导入的文件夹路径');
    let stat;
    try {
      stat = fs.lstatSync(source);
    } catch {
      throw new Error(`找不到要导入的文件夹：${source}`);
    }
    if (stat.isSymbolicLink()) throw new Error('请选择文件夹本身，不要选择符号链接');
    if (!stat.isDirectory()) throw new Error('要导入的路径必须是一个文件夹（里面直接有 SKILL.md）');
    const info = readSkillAt(source);
    if (!info.valid) throw new Error(`要导入的技能无效：${(info.errors || []).join('；')}`);
    return copyImportedSkill(env, ws, scope, source, info);
  }

  async function importLocalSkillZip({ zipBase64, scope, workspace } = {}) {
    const env = environment();
    const ws = workspaceInfo(workspace);
    const value = String(zipBase64 ?? '');
    if (!value) throw new Error('请选择一个 ZIP 文件');
    if (value.length > 46 * 1024 * 1024) throw new Error('ZIP 文件超过 32 MB 上限');
    const unpacked = unpackSkillZip(Buffer.from(value, 'base64'));
    try {
      const info = readSkillAt(unpacked.skillDir);
      if (!info.valid) throw new Error(`ZIP 里的技能无效：${(info.errors || []).join('；')}`);
      return copyImportedSkill(env, ws, scope, unpacked.skillDir, info);
    } finally {
      fs.rmSync(unpacked.stageDir, { recursive: true, force: true });
    }
  }

  async function trashLocalSkill({ localId, workspace } = {}) {
    if (!localId) throw new Error('缺少要移入回收站的技能编号');
    const env = environment();
    const ws = workspaceInfo(workspace);
    const view = buildLocalSkillView({
      home: env.home,
      agentsHome: env.agentsHome,
      projectRoot: ws.projectRoot,
      workspace: ws.workspace,
    });
    const item = view.items.find((candidate) => candidate.localId === localId);
    if (!item) throw new Error('找不到这个本地技能（可能已被移动或删除），请刷新后再试');
    if (!item.managed || item.readOnly) {
      throw new Error('这个技能来自只读技能根，不能在个人技能里移入回收站');
    }
    const entry = moveSkillToTrash({ trashRoot: env.trashDir, skill: item });
    return { kind: 'skill', localId, id: entry.id, name: entry.name, scope: entry.scope, trash: entry };
  }

  async function restoreTrashSkill({ id } = {}) {
    const env = environment();
    const entry = restoreTrashEntry({ trashRoot: env.trashDir, id });
    return { kind: 'skill', id: entry.id, name: entry.name, restoredTo: entry.restoredTo, trash: entry };
  }

  async function purgeTrashSkill({ id } = {}) {
    const env = environment();
    const entry = purgeTrashEntry({ trashRoot: env.trashDir, id });
    return { kind: 'skill', id: entry.id, name: entry.name, purged: true };
  }

  return {
    environment,
    getState,
    getLibraryDetail,
    createLibrary,
    cloneLibrary,
    useExisting,
    attachRemote,
    syncLibrary,
    saveSkill,
    installSkill,
    savePlugin,
    installPlugin,
    getLocalSkillsState,
    getLocalSkillDetail,
    setLocalSkillInvocation,
    createLocalSkill,
    importLocalSkill,
    importLocalSkillZip,
    trashLocalSkill,
    restoreTrashSkill,
    purgeTrashSkill,
  };
}

function comparePluginDirsSafe(localDir, libraryDir) {
  try {
    return comparePluginDirsLocal(localDir, libraryDir);
  } catch {
    return null;
  }
}

function comparePluginDirsLocal(localDir, libraryDir) {
  return comparePluginDirs(localDir, libraryDir);
}
