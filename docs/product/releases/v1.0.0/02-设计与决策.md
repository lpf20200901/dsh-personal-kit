# dsh-personal-kit 设计

> 状态：v1.0.0（2026-12-30；功能范围与已验证的 v0.1.0 相同）。
> 本地开发从 v0.1.0 开始；用户确认可用后，按约定以同一功能范围作为 **v1.0.0** 首次公开发布。

## 1. 目标

给一个人在几台电脑、几个项目之间，稳定地转移两类私有资产：

- 自己或团队写的 **DSH 技能**（`SKILL.md`）。
- 自己或团队写的 **DSH 插件包快照**（能装回 profile 的包文件）。

载体是一个用户自己拥有的 **私有 Git 仓库**。DSH 里提供一个设置页和一个侧栏页，让「从私有库安装到本机」和「把本机改动存回私有库」变成几个明确、可预览的动作。

不做「又一个公共技能市场」。公开市场负责发现，这个项目负责你自己的东西。

## 2. v1.0.0 范围（同 v0.1.0 本地开发版）

### 做

- 「设置 → 个人技能」：独立的本机技能管理器，管理本机文件与 DSH 的技能状态，但**不依赖个人库配置**。三个标签：全局技能（全局根与其他本机只读根）、项目技能（当前项目 `.dsh/skills` 与 `.agents/skills`）、回收站（本机回收站）；当前项目上下文选择器只在「项目技能」标签下显示。显示生效状态、来源、覆盖关系、无效原因与只读原因；列表顶部统计**跟随当前标签**（全局 / 项目），显示本机技能、DSH 已加载、已停用、诊断异常（回收站不显示统计），并逐个 Agent 预设核对当前标签里哪些本机技能至少被一个预设加载（未加载数写在核对行）；支持状态筛选（含已停用）、按来源根分组折叠与按名称/描述/路径搜索。可管理根里的单个技能可移入回收站，并可恢复或彻底删除；可查看技能详情（完整 SKILL.md、路径、大小、修改时间、加载它的预设），可一键启用/停用（两个调用开关一起改），也可在详情里分别切换「模型自动调用」「/ 命令可用」。可新建技能，或从本地文件夹 / ZIP 导入到全局/当前项目；同名不覆盖，ZIP 最大 32 MB、解压后不超过 64 MB。
- 技能双向（在个人库侧栏）：本机 → 个人库（全局 / 项目范围），个人库 → 本机（全局 / 当前项目）。覆盖前备份。
- 个人库侧栏：不再拆「个人库 / 本机资产」两页，而是把库内技能、插件快照与本机技能、已安装插件合成同一个目录。顶部用「技能 / 插件」两个主标签分开两类资产，都是独立卡片（不同的左侧色条、图标与类型 chip），仍保持同一目录内的合并与按状态给动作。**只有技能主标签**按「全局 / 当前项目」两个范围切换，切换器放在技能区标题行，当前项目上下文选择器只附在当前项目范围。插件是 profile 级资产，放在「插件」主标签里，不受技能范围影响，也不显示作用域或项目选择器。每条按状态只给一个或两个明确动作：已同步 / 已安装（禁用）、可安装、可入库、有差异、可升级、库版本较旧；插件额外比较本地与库内版本。
- 个人库条目只读详情：卡片保持简短（标题、描述、状态与动作），点开 `library-detail` RPC 的 `LibraryDetailModal`。技能显示说明、个人库路径、本机路径、来源、库与本机的文件差异和两份正文；插件显示版本比较、说明、快照文件列表与安装来源。超过 1 MB 的文件不预览正文；详情不提供编辑或写入。
- 个人库批量操作：工具栏提供「一键安装（N）」与「一键同步（N）」。一键安装只取当前类别与作用域下 valid、asset 存在且状态为 `library-only` 的条目，在 `BatchInstallModal` 中逐项勾选（默全选）后顺序调用现有安装 RPC；一键同步先在确认框预览，再安装 `library-only`、存入 `local-only`，跳过 `different` / `upgrade` / `outdated` / invalid。按顺序执行、单项失败继续、不回滚已完成项，不自动覆盖冲突；保存项若无远端或 push 失败只在结果中说明。插件安装返回 `restart-required` 时同样计入成功并提示重启。技能按当前 scope 分开执行，插件为 profile 级一栏。
- 个人技能来源标签：来自插件包的技能按生效路径里的 `node_modules/<包名>/` 写出 `来自插件：<包名>`；其他技能显示全局 / 项目根或 DSH 内置来源。`effectiveProvider` 只是 DSH 当前统一的 provider（不能区分插件），不用于来源标签。
- 插件信息：设置 → 个人技能与侧栏 → 个人库的底部都渲染 `pluginInfoCard()`（`插件信息` 标题、欢迎 Star 的仓库链接、插件名与版本、GitHub 行、一句话简介）。`PLUGIN_INFO.version` 必须与 `package.json` 的版本一致，由客户端/清单测试钉住；不引外部图片或依赖。
- 私有仓库创建、克隆、连接已有目录、绑定远端、手动刷新（fast-forward）。
- 插件双向：把已安装的 profile 插件存成包快照；从个人库用官方 `pluginManager.installBundle()` 安装。
- 插件展示信息：`locale/zh.json` 与 `locale/en.json` 的 `meta.title` / `description` / `detail`，以及 `icon.svg`、`docs/DETAIL*.md`；插件详情的预览图用 `docs/preview.svg`。
- 所有写操作先预览、确认；返回清晰的错误与备份位置。
- CLI 的离线只读/初始化/校验：`status`、`init`、`validate`。

### 不做（v1.0.0）

- 不同步完整工作台（settings、会话、凭据、窗口布局）。
- 不保存访问令牌；不实现 GitHub 登录/建仓 API。
- 不自动合并、不 rebase、不 force push，不做后台自动同步。
- 不支持多个本地库或切换多个 DSH profile。
- 不做公共库、评分/评论、公开市场上架。
- 不做在线编辑技能或插件源码。
- 不启用/禁用/卸载已安装插件（只做快照保存与安装）。
- 不把 npm 包依赖一起快照；`node_modules` 不进入仓库。

## 3. 关键决定与理由

| 决定 | 理由 |
| --- | --- |
| 私有 Git 仓库，而不是自建云服务 | 零账号、零服务器，用户退出也能用；Git 本身就是备份、历史和异地副本。 |
| 首发先只做技能和插件包，不做完整工作台 | 会话、settings、凭据涉及隐私和大量格式兼容；先把「资产目录 + 安装」闭环做小做对。完整工作台同步已有多个社区实现，且不是当前最小验证点。 |
| 插件安装委托官方 `pluginManager` | 不重建 profile 投影、不手改 `node_modules` / `cordis.patch.yml`，避免和插件管理器抢状态。 |
| 插件保存的是包文件快照 | `listBundles` 给的来源可能是 registry 版本或 git 地址；快照让「本机改过的包」也能带走，但依赖和构建产物不保证可重建。 |
| 只做 fast-forward | 不做隐式合并，失败时让用户自己处理 Git；不会因为点了刷新就产生不可解释的提交。 |
| 一个本地库 | 减少「我现在刷的是哪个库」的心智负担；api 保留 repoDir 字段，未来可以扩展多库。 |
| 库按项目名分目录，不写本机绝对路径 | 个人库可跨机器、跨用户使用；项目身份用可读的 project key，而不是哈希路径。 |
| `.gitattributes` 写 `* -text` | 技能/插件比较基于文件内容 hash；锁定字节不变，避免 Windows autocrlf 让同一文件在克隆后显示不同。 |
| 默认库目录 `~/.dsh/personal-kit` | 在 DSH 的数据目录内，不污染用户主目录；用户可在面板中改造其他位置。 |
| 先做 CLI 核心、再做宿主与 UI | 核心文件、Git、技能扫描都能无 DSH 运行和单测；UI 只是调用服务层。 |

## 4. 数据布局

```
<个人库>/
  kit.json                    # {schema:"dsh-personal-kit/v1", name}
  skills/<name>/SKILL.md      # 跨项目技能
  projects/<project-key>/skills/...
  plugins/<package-name>/     # 插件包快照（文件来自插件目录，跳过敏感/依赖/VCS）
  .gitignore                  # 忽略 .DS_Store、备份、临时文件
  .gitattributes              # * -text
  README.md
```

本机配置默认存 `~/.dsh/storages/dsh-personal-kit/config.json`：

```json
{ "repoDir": "...", "remote": "git@github.com:me/my-kit.git", "branch": "main" }
```

本机覆盖前备份在 `~/.dsh/storages/dsh-personal-kit/backups/`。本机技能回收站在
`~/.dsh/storages/dsh-personal-kit/trash/`（每条含 `meta.json` 与 `payload/`），只属于这台电脑，
不进入个人库，也不被远端同步。

### 技能的发现顺序

从高到低：当前项目 `.dsh/skills` → 项目 `.agents/skills` → 配置里的自定义根 → 用户 `~/.dsh/skills` → `~/.agents/skills`。其中项目 `.dsh` 和用户 `.dsh` 目录属于「本插件可管理的根」；其他根只读展示。若同名技能出现在多个根，只展示最高优先级的一份生效视图，其余标记为被覆盖。

技能名称必须是 kebab-case；目录形式与单文件形式都支持。只有一层扫描，不递归子目录（与 DSH 的发现一致）。

## 5. 核心流程

1. **初始化 / 连接**
   - 新建：在可写目录里生成空库骨架（只接受空目录），`git init`，配置 origin；用户可选已存在的私有仓库。
   - 克隆：`git clone --branch <branch> <remote> <dir>`，不把令牌存进 config。
   - 已有目录：校验 `kit.json` 后保存 `repoDir`。
2. **查看**
   - 本机技能：读当前项目的 `.dsh/skills` 与用户 `.dsh/skills`，加只读根和 DSH skills 服务提供的其他根（若有）。
   - 本机插件：`pluginManager.listBundles()` 中 `enabled` 且有 package/目录来源的项，优先按包名读取已安装目录的 `package.json`。
   - 个人库：扫描 `skills`、`projects/*/skills`、`plugins`（含 `@scope` 目录）。
3. **保存技能**：选本机技能 → 选库内范围/是否覆盖 → 预览差异 → 备份→复制→提交→远程已是快进则推送。保留原始 frontmatter（含 `metadata` 等扩展），不重写正文。
4. **安装技能**：选库内技能 → 全局或当前项目 → 目标已存在则先备份 → 原子写入（临时目录再 rename）。项目根通过 `findProjectRoot` 获取（最近的 `.git` 祖先；没有则用给定项目目录）。
5. **保存插件**：`pluginManager.listBundles()` → 已安装的 bundle → 读其包目录的 `package.json` + 文件 → 复制到 `plugins/<name>/`。必须 `dsh.bundle.patch` 存在。
6. **安装插件**：个人库插件 → 用包目录作为 spec 调 `pluginManager.installBundle(assetDir, { enabled: true, expected: {name, version} })`。返回结果原样告知用户（含是否需要重启/是否已生效）。
7. **刷新**：`git fetch origin <branch>` → 仅在本地分支可 fast-forward 时 `merge --ff-only`；分叉、脏工作树、本地未推提交均给出明确错误，不覆盖。
8. **本机技能回收站**（设置 → 个人技能）：
   - 只列出本机实际存在的技能与回收站条目；读取 DSH 技能服务的生效快照只为显示状态，不读取个人库配置、Git 状态或插件状态。
   - 移入：只允许可管理根（项目 `.dsh/skills` 与用户 `.dsh/skills`）里的单个技能；目录或单文件整体移到本机回收站，不做远端写入。只读根与无法确认来源的条目没有这个按钮。
   - 恢复：放回记录的原位置；原位置已有同名文件/技能时明确拒绝，不覆盖。
   - 彻底删除：只删除本机回收站里选中的这一条，不影响原位置、个人库或远端。
9. **本机技能详情、启停与新建/导入**（设置 → 个人技能）：
   - 详情只读 `SKILL.md`；超过 1 MB 时拒绝预览。逐个 Agent 预设使用 `agentPresets.list()` → `acquireScope(id)` → `skills.snapshot({ cwd, scope })` 核对，用完释放租约；拿不到预设服务时明确标注未能核对，不伪装成已核对。
   - 启停只改官方调用开关：`disable-model-invocation`（模型自动调用）与 `user-invocable`（`/` 命令）。行内开关同时切换两者；详情里可分别切换。只动目标键，保留 BOM 与 CRLF；写前 `backupFile()`，写后重新扫描校验，无效则回滚。
   - 新建：技能名按 DSH 规则校验；写 `name`、`description`、可选 `whenToUse` 与正文，目标已存在则拒绝（不覆盖）。
   - 导入：文件夹或 ZIP 只能进可管理根；ZIP 自己解析中央目录（store/deflate），拒绝 ZIP64、加密条目、绝对路径、`..`、符号链接、超过 2000 个条目、解压后超过 64 MB，只接受根目录或单个文件夹里的 `SKILL.md`；先解到系统临时目录再原子复制进目标，重名拒绝。
   - 设置页仍然只做本机技能管理：不调用个人库 RPC，不在个人库里拉取、保存或安装。

## 6. 结构

```
src/core/       无 DSH 依赖：路径、frontmatter、技能、文件、Git、个人库、配置、本机技能回收站、新建/导入、调用开关
src/host/       DSH 插件入口 + 服务层
client/client.js 手写、零构建的 Web 客户端（window.__ModuleLoader__.load）
bin/             CLI
test/            零依赖测试（core / integration 两组）
```

- **宿主入口**：`src/host/index.mjs`。通过 `ctx.inject(['connection'], ...)` 等连接服务就绪后，用 `connection.fetch.register({ path: '/api/dsh-personal-kit/rpc', methods: ['POST'], requestBody: 'buffered', ... })` 注册一个需要 DSH 会话鉴权的同源路由。没有自写的 loopback/header 鉴权，也不使用 `webServer.register`。
- **RPC**：只接受 `{ type, payload }`，类型：`state`、`create-library`、`clone-library`、`use-existing`、`attach-remote`、`sync-library`、`save-skill`、`install-skill`、`save-plugin`、`install-plugin`、`local-skills`、`local-skill-detail`、`set-skill-invocation`、`create-local-skill`、`import-local-skill`、`trash-local-skill`、`restore-trash-entry`、`purge-trash-entry`。成功返回 `{ ok: true, result }`，失败返回 `{ ok: false, error: { message, code? } }`。
- **服务层**：`createPersonalKitService({ home, git, ... })` 可注入临时目录与假服务测试，不依赖正在运行的 DSH。
- **客户端**：由宿主 `package.json` 的 `dsh.client` 声明；纯 Web，手写插件工厂，不引入 React 构建。注册 `settings.section`（设置 → 个人技能）与 `sidebar.panellist` + keyed `main`（侧栏 → 个人库）两个入口。设置页使用独立的 `PersonalSkillsSection`，只调用本机技能 RPC（状态、详情、启停、新建/导入、回收站），不调用个人库 RPC；没有个人库/本机资产标签、安装目标切换或存入库入口。技能列表按来源根分组折叠，组内显示生效/停用/预设加载徽标；顶部是四个统计格（本机技能、DSH 已加载、已停用、诊断异常），下方是状态筛选与搜索；详情与新建/导入都是同一页内的宽弹层。侧栏才负责个人库、存入库、插件快照和远端。视图在 JS 里全是 React `createElement`，无 `dangerouslySetInnerHTML`。
- **错误策略**：所有写操作失败时不留下半写目标；能回滚的做备份/清理；返回错误让 UI 显示，而不是静默改用未请求的目录或默认值。

## 7. 安全与隐私

- 不读、不写访问令牌；不把 remote URL 中的 userinfo 写入配置；拒绝 `https://user:pass@host/...` 形式的地址。
- 复制函数跳过 `node_modules`、`.git` 等依赖/版本库目录、缓存目录、符号链接与常见凭据文件名（`.env*`、`.npmrc`、私钥、证书等）。技能扫描也不跟随技能目录或其中 `SKILL.md` 的符号链接，遇到时标为无效而不是读取目标。仍提醒用户检查预览。
- 个人库本身不做「是否 private」的在线验证（README 明确提示）。
- 插件安装只走官方 pluginManager，不直接写 profile 的 node_modules、package.json 或 cordis.patch.yml。
- UI 不显示 token/绝对 home 路径以外的凭据；操作前有预览。

## 8. 版本与发布

- v0.1.0 是本地开发版，未发布到 npm；2026-12-30 起按用户约定以 **v1.0.0** 首次公开发布。
- v0.1.0 / v1.0.0 功能范围相同；v1.0.0 只是经过实机验收、文档与发布流程的同一功能。
- 发布前必须：全套测试绿、真实 DSH 中安装 + 打开面板 + 保存/安装技能与插件 + fast-forward 拉取通过。验收步骤见 `docs/acceptance.md`。
- 旧 A 线（`dsh-plugin-preflight` 技能 + 检查脚本）已暂停；本仓库不并入旧 A 线代码。旧方案文档仍在工作区，仅作历史。

## 9. 借鉴与边界

- 产品形态和交互思路参考了已公开的 DSH 社区插件 [MichengAI/dsh-skills-manager](https://github.com/MichengAI/dsh-skills-manager)（Apache-2.0）和 [dsh-skillpie](https://github.com/skillpie/dsh-plugins/tree/main/dsh-skillpie)（MIT，公开的「技能市场」接入方式）；只参考了界面分区、技能根发现和接入 DSH 槽位的公开做法。
- 本仓库的代码为本项目独立实现，**不共享它们的代码或存储格式**。它只管理私有 Git 个人库，不做公开市场、评分或外部服务目录，方向和范围不同；这些项目及 DSH 官方与本项目无关联，不构成背书。
- 若未来直接嵌入任何第三方代码或素材，会按相应许可单独署名并保留许可文本。
- DSH 的插件/技能 API 以当前运行安装（开发基线 0.3.0-rc.4）为准；不复制 DSH 内部模块。

## 10. 已知限制 / 后续

- 插件包快照是文件快照，不含 pnpm 解析出的依赖；复杂插件可能需要从 registry/git 源重新安装依赖。
- 仅一个库、一个 profile；无自动同步；不做三方合并。
- 完整工作台同步、公共库、自动建仓（GitHub API / `gh`）是未来候选，不属于 v1.0.0。
- 实机验收已通过；2026-12-30 用户确认可用并进入 v1.0.0 首发。
