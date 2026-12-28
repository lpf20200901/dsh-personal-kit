# dsh-personal-kit

给 DSH 用的**私有 Git 个人技能与插件库**：把你自己的技能和 DSH 插件包快照放进一个私有仓库，在任意一台装了 DSH 的电脑上按需查看、安装、更新。

当前是 **v0.1.0 本地开发版**（功能范围与将来的 v1.0.0 相同）。它不拥有你的技能和插件，也不替别人建库；只是在你和你的私有仓库之间做一层可审阅的桥。

## 它解决什么

- 技能散落在「全局 / 项目」两个位置，换台电脑、换个项目就要重装一遍。
- 自己改过的技能和插件包只存在一台电脑的 `~/.dsh` 或某个 profile 里，Git 不跟踪它们。
- 公开市场适合发现，不适合放「只给自己和小团队用」的东西。

v0.1.0 的做法是：**一个私有 Git 仓库 = 一份目录 + 可选的本地安装**。仓库本身可以直接看、可以直接用 Git 备份，不把内容锁进某个服务。

## v0.1.0 能做什么

- **个人技能设置页**（设置 → 个人技能）
  - 独立的本机技能管理器：只读这台电脑上实际存在的技能，不依赖个人库配置，也不会读取/修改个人库或远端。
  - 三个标签：**全局技能**（全局根与其他本机只读根）、**项目技能**（当前项目 `.dsh/skills` 与 `.agents/skills`）、**回收站**；当前项目上下文选择器在「项目技能」标签下。
  - 显示每个技能的实际生效状态（生效 / 被更高优先级覆盖 / 无效 / 只读）、来源、覆盖关系和无效原因。
    顶部给本机技能、DSH 生效中、被覆盖/未识别与诊断异常的数量；可按状态筛选、按来源根分组折叠，也可按名称、描述或路径搜索。
  - 可管理根里的技能可「移入回收站」；回收站里可「恢复」或「彻底删除」。恢复不覆盖原位置已有的同名技能；彻底删除只删本机回收站里的这一条，不碰个人库。
  - 存入个人库、从个人库安装，仍在「个人库」侧栏里；设置页不承担个人库流程。
- **个人库侧栏**（侧栏 → 个人库）
  - 打开时默认落在「个人库」页；这里才是浏览、安装和保存插件快照的完整工作台。
  - 「个人库」页：浏览私有仓库里的技能和插件快照，按需安装。
  - 「本机资产」页：浏览本机技能和 profile 里已装的 DSH bundle 插件，按需保存快照。
  - 创建/克隆/连接一个已有的个人库；手动刷新远端，只做 **fast-forward**。
  - 所有写入都先给出预览/确认（目标、文件差异计数、是否覆盖、是否提交推送）。
- **命令行**（不启动 DSH 也能用的离线部分）
  - `dsh-personal-kit status [--json] [--workspace <目录>]`
  - `dsh-personal-kit init [目录] [--name <库名称>] [--json]`
  - `dsh-personal-kit validate [目录] [--json]`

安装/卸载插件不由本插件直接操作：插件快照的安装走 DSH 官方的 `pluginManager.installBundle()`，由官方决定何时生效、何时需要重启。

## 装到哪里

| 东西 | 位置 |
| --- | --- |
| 个人库（私有 Git 仓库） | 默认 `~/.dsh/personal-kit`，可在面板中改 |
| 本插件本地配置 | `~/.dsh/storages/dsh-personal-kit/config.json` |
| 覆盖前的备份 | `~/.dsh/storages/dsh-personal-kit/backups/` |
| 全局技能 | `~/.dsh/skills/<name>/SKILL.md`（或扁平 `<name>.md`） |
| 当前项目技能 | `<项目根>/.dsh/skills/<name>/SKILL.md` |
| 本机技能回收站 | `~/.dsh/storages/dsh-personal-kit/trash/`（不进入个人库） |

个人库的目录：

```
kit.json
skills/<name>/SKILL.md              # 跨项目技能
projects/<project-key>/skills/...   # 属于某个项目的技能
plugins/<package-name>/             # DSH 插件包快照，不含 node_modules
```

`<project-key>` 默认取项目目录名的可移植小写写法（如 `My App` → `my-app`），只使用名字，不写本机绝对路径。

## 安全边界

- **不保存访问令牌**。仓库配置里只有仓库目录、远端地址、分支；认证交给本机 Git 凭据（SSH key、credential manager 等）。`https://user:token@...` 这种把凭据写进 URL 的地址会被拒绝。
- 个人库本身应当是**私有仓库**。v0.1.0 不会替你检查仓库在 GitHub 上是否真的是 private。
- 复制/哈希时跳过：`node_modules`、`.git` 等版本库与缓存目录、符号链接、常见凭据文件名（`.env`、`.npmrc`、`*id_rsa*`、`*.pem`、`*.key`、`*.p12` 等）。
- 不直接改 profile 的 `node_modules`、`package.json` 或 `cordis.patch.yml`；插件安装交给官方插件管理器。
- 不自动合并、不 rebase、不 force push。远端与本地分叉时直接报错，由你用 Git 处理。
- 不会自动删除远端内容；拉取会因本地未提交改动而失败，不会偷盖掉你的工作。

> 私有仓库里仍可能有你不希望上传的文本。保存前请先看面板里的文件预览；工具会跳过明显的凭据文件，但不能保证识别所有敏感内容。

## 开发

零运行时依赖（只使用 Node 内置模块和 DSH 宿主/客户端提供的 API）。

```powershell
node --check src/host/index.mjs
node test/run-tests.mjs
node test/run-tests.mjs --core
```

测试覆盖 frontmatter 解析、技能根优先级、生效状态、文件收集与差异、Git 提交/推送/快进、服务层保存/安装/备份、本机技能回收站、插件快照、宿主路由分发和客户端静态契约。Git 相关测试在 `node` 子进程能调用 `git` 的环境里运行。

- 设计（范围、决策、验收）：[docs/design.md](docs/design.md)
- 实机验收步骤：[docs/acceptance.md](docs/acceptance.md)

## 已知边界（v0.1.0）

- 只做技能和 DSH **插件包**；不同步完整工作台（settings、会话、凭据）。
- 只支持**一个**本地个人库。
- 同步只有手动、fast-forward；没有自动定时同步。
- 不提供公共市场、评分、评论，也不自动修改公开市场。
- 「设置 → 个人技能」只管理本机技能与本地回收站，不替你同步这些操作到个人库；要跨机带走请用侧栏「个人库」存入。
- 插件包快照包含安装包文件（如 lib、README、资源）；`node_modules`、缓存、构建产物不保证能跨机重建，复杂构建请走 npm/git 源。
- 未在实机上走完验收前，不应把 v0.1.0 当成已发行的稳定版。首次正式公开发布按项目约定用 v1.0.0。

## 许可

MIT。

## 借鉴与致谢

产品形态和交互分区参考了 [MichengAI/dsh-skills-manager](https://github.com/MichengAI/dsh-skills-manager)（Apache-2.0）和 [dsh-skillpie](https://github.com/skillpie/dsh-plugins/tree/main/dsh-skillpie)（MIT）。本仓库独立实现，不共享它们的代码或存储格式。方向不同：它们是本机技能管理/公开技能市场，本项目是私有 Git 个人库，只做自己的资产。这些项目及 DSH 官方与本项目无关联，也不构成背书。若将来嵌入任何第三方代码或素材，会按对应许可单独署名并保留许可文本。
