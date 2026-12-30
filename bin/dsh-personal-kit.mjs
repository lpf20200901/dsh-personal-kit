#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { createPersonalKitService } from '../src/host/service.mjs';
import { validateLibrary } from '../src/core/library.mjs';
import { readPersonalKitConfig } from '../src/core/config.mjs';

function help() {
  console.log(`dsh-personal-kit 1.0.0 — 私有 Git 个人技能/插件库的离线检查工具

用法：
  dsh-personal-kit status [--json] [--workspace <目录>]
  dsh-personal-kit init [目录] [--name <库名称>] [--json]
  dsh-personal-kit validate [目录] [--json]
  dsh-personal-kit help

说明：
  - 这些命令只读写本机文件并操作 Git，不会调用 DSH 插件管理器。
  - 安装技能/插件、存入库和拉取远端请在 DSH 的「个人技能」设置页或「个人库」侧栏中操作。
  - 仓库地址与令牌由本机 Git 凭据决定；本工具不保存访问令牌。
`);
}

function flagValue(argv, name) {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  return argv[index + 1];
}

function positional(argv) {
  const result = [];
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item || item.startsWith('-')) {
      if (item === '--name' || item === '--workspace') index += 1;
      continue;
    }
    result.push(item);
  }
  return result;
}

function makeService(workspace) {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  const agentsHome = process.env.DSH_AGENTS_HOME || path.join(os.homedir(), '.agents');
  const profileDir = process.env.DSH_PROFILE_DIR || null;
  return createPersonalKitService({
    home,
    agentsHome,
    profileDir,
    workspace: workspace ? path.resolve(workspace) : process.cwd(),
  });
}

function printStatus(state) {
  console.log('DSH 个人库状态');
  console.log(`  个人库：${state.library.connected ? state.library.name : '未连接'}`);
  if (state.library.dir) console.log(`  目录：${state.library.dir}`);
  if (state.library.error) console.log(`  问题：${state.library.error}`);
  if (state.git) {
    console.log(`  Git：${state.git.clean ? '干净' : `有 ${state.git.changed?.length || 0} 项未提交改动`}${state.git.branch ? `，分支 ${state.git.branch}` : ''}`);
    if (state.git.remote?.ok) console.log(`  与远端：ahead ${state.git.remote.ahead} / behind ${state.git.remote.behind}`);
    else if (state.config?.remote) console.log('  与远端：还没有可用于比较的远端分支（先 fetch）');
  }
  if (state.config?.remote) console.log(`  远端：${state.config.remote}`);
  if (state.librarySkills.length || state.libraryPlugins.length) {
    console.log(`  库内容：${state.librarySkills.length} 个技能，${state.libraryPlugins.length} 个插件快照`);
  }
  if (state.librarySkills.some((item) => !item.valid)) console.log('  注意：个人库中有无效的技能条目，请到面板查看错误');
  if (state.effectiveError) console.log(`  提示：${state.effectiveError}`);
  if (state.pluginError) console.log(`  提示：${state.pluginError}`);
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0] || 'help';
  const json = args.includes('--json');
  if (command === 'help' || command === '--help' || command === '-h') {
    help();
    return 0;
  }
  const workspace = flagValue(args, '--workspace');
  const service = makeService(workspace);

  if (command === 'status') {
    return service.getState({ workspace: workspace ? path.resolve(workspace) : process.cwd() })
      .then((state) => {
        if (json) console.log(JSON.stringify(state, null, 2));
        else printStatus(state);
        return 0;
      });
  }

  if (command === 'init') {
    const dir = positional(args.slice(1))[0];
    const name = flagValue(args, '--name');
    return service.createLibrary({ dir, name }).then((result) => {
      if (json) console.log(JSON.stringify(result, null, 2));
      else {
        console.log(`已创建个人库：${result.repoDir}`);
        console.log(result.initialCommit?.committed ? '初始提交已完成。' : `初始提交未完成：${result.initialCommit?.message || '请检查 Git 身份'}`);
      }
      return 0;
    });
  }

  if (command === 'validate') {
    const explicit = positional(args.slice(1))[0];
    let dir = explicit ? path.resolve(explicit) : null;
    if (!dir) {
      const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
      const config = readPersonalKitConfig({ home });
      dir = config.repoDir;
    }
    if (!dir) throw new Error('还没有配置个人库；请先 init 或在命令后给目录');
    const result = validateLibrary(dir);
    if (json) console.log(JSON.stringify({ dir, ...result }, null, 2));
    else if (result.ok) console.log(`有效个人库：${dir}（${result.meta?.name || '未命名'}）`);
    else console.log(`个人库无效：${result.error}`);
    return result.ok ? 0 : 1;
  }

  console.error(`未知命令：${command}`);
  help();
  return 1;
}

main().then((code) => {
  process.exitCode = code ?? 1;
}).catch((error) => {
  console.error(error?.message || String(error));
  process.exitCode = 1;
});
