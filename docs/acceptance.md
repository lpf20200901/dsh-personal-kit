# v0.1.0 实机验收清单

> 状态：**部分执行（2026-12-28）**。全部通过前，只能称「测试通过」，不能称「实机验收通过」。
> 开发基线：DSH 0.3.0-rc.4（Windows 桌面版）。验收时记录 DSH 版本、profile、日期、结果和证据路径。

## 0. 自动化与静态检查

- [ ] `node test/run-tests.mjs` 全绿。
- [ ] `node test/run-tests.mjs --core` 全绿。
- [ ] `node --check src/host/index.mjs`、`service.mjs`、`client/client.js`、`bin/dsh-personal-kit.mjs` 全部通过。
- [ ] 无运行时依赖；package.json 的 `files` 中没有临时文件/本机路径。

## 1. 装进真实 DSH（不污染真实个人库）

- [ ] 先备份当前 profile 的 `package.json` / `cordis.patch.yml` 或确认可用官方插件管理器卸载恢复。
- [ ] 从本地目录安装到 DSH；确认加载日志没有 preload / peer / slot 错误。
- [ ] 刷新后设置页出现「个人技能」，侧栏出现「个人库」；面板可打开，无控制台异常。
- [ ] 卸载后无残留路由导致启动报错（若做此步，先确认卸载不会丢用户数据）。

## 2. 不碰真实数据的库流程

用临时目录、临时裸仓库和测试技能验收（不要拿真实 `~/.dsh/personal-kit` 或真实技能开头）：

- [ ] 新建空库：`kit.json`、`.gitattributes`、README、三个目录生成；非空目录报错而不是覆盖。
- [ ] 初始化 Git 后创建本地提交；从另一份克隆发出新提交，面板刷新得到 fast-forward。
- [ ] 本地有未提交改动时刷新：报明确错误，改动仍在；不做 merge/rebase/force push。
- [ ] 本地与远端分叉时刷新：报明确错误，不动本地分支。
- [ ] 连接已有库目录后能读到库内技能/插件；无效 `kit.json` 报错。

## 3. 技能闭环

- [ ] 设置页显示全局与当前项目根、技能有效/被覆盖/无效状态和来源。
- [ ] 把测试技能保存到库的全局范围；库侧栏能看到它，用 Git 查看确实提交。
- [ ] 从库安装到当前项目；`<项目根>/.dsh/skills` 出现目标文件，内容与库内一致。
- [ ] 再次安装同名技能覆盖前生成备份；备份位置可读，覆盖结果正确。
- [ ] 覆盖只读根/无效/名字与目录不一致的技能被拒绝，界面给出原因。
- [ ] 改一个技能名/正文/扩展 frontmatter，保存后库里旧版被替换，扩展字段保留。

## 4. 插件闭环

- [ ] 本机插件列表只列真正已安装且可用的 profile bundle；显示版本、来源。
- [ ] 把一个测试插件（最小的 `dsh.bundle.patch` 插件即可）存为快照：仓库中有其文件，无 `node_modules`、`.git`、符号链接、明显凭据文件。
- [ ] 从库里安装该快照：调用官方 `pluginManager.installBundle`；界面反馈真实结果（立即生效/需重启/失败原因），不谎报成功。
- [ ] 安装后插件能在 DSH 中加载；若要求重启，重启后再验证。
- [ ] 记录装回失败时的可见错误与官方日志；不直接写 profile 的 `node_modules` 或 `cordis.patch.yml`。

## 5. 安全

- [ ] 配置文件中没有 token、密码、Authorization 头；remote 为普通 SSH/HTTPS 地址。
- [ ] 含 `https://user:token@host/repo.git` 的输入被拒绝。
- [ ] 含 `.env`、`.npmrc`、`*.pem`、`*.key` 的测试目录复制时被跳过，预览/结果列出跳过项。
- [ ] 路径穿越（`../`、绝对路径、符号链接跳出）在技能名、项目 key、包名等边界被拒绝。
- [ ] 卸载/退出 DSH 后任何 host 路由/定时器都不再响应；不留下后台进程。

## 6. 记录

- [ ] 在 README 或交付说明中记录实机版本、通过项、未通过项、未测项。
- [ ] 失败项先修后重跑；修完重跑本清单受影响部分并追加记录。

## 2026-12-28 执行记录（部分）

环境：DSH Desktop `0.3.0-rc.4`，Windows，profile `desktop`；插件以
`file:<本插件源码目录>` 装进该 profile。以下只记录真正跑过的项，
其余保持未勾选，不代表已验收。

已通过：

- 自动化：`node test/run-tests.mjs` **17 passed / 0 failed**，`--core` **12 passed / 0 failed**；
  `node --check` 检查全部入口文件通过。Git 用例须完全权限（沙箱下 Git 子进程会 EPERM）。
- 安全加固：`skills` 技能目录内的 `SKILL.md` 若是符号链接也明确拒绝并标为无效，不能借它读取目录外文件；
  新回归用例通过（Windows 本机无创建文件符号链接的权限，用 `lstat` 分支桩验证）。
- 安装与加载：官方 `plugin_manager` 安装成功；侧栏出现「个人库」并能打开面板。
- 设置页：账号菜单 → 设置 → 个人技能能打开，显示版本、项目上下文与入库入口；未见控制台异常。
  入口区分复验：设置 → 个人技能显示标题「个人技能」、只有「本机技能」区（无个人库/本机资产标签、无安装目标切换），
  侧栏「个人库」默认选中「个人库」标签并显示技能与插件快照两区；两边都能打开且没有控制台异常。
- 新建本地库：在设置页填入临时目录和库名，预览确认后提示
  「个人库已创建并完成初始提交」；磁盘上有 `kit.json`、初始 Git 提交和 `main` 分支。
- 克隆并连接：在「克隆私有仓库」表单填临时目录、本地裸仓库地址和 `main` 分支，预览后提示
  「已从远端克隆并连接个人库」，面板显示「验收同步源 · repo-b」及 `ahead 0 / behind 0`。
- 远端快进：源库提交并推送新技能后，面板「从远端拉取（快进）」先预览再确认，提示
  「已快进到远端最新提交」并出现新技能。远端有新提交而本地工作树有未提交改动时，面板拒绝拉取并提示
  「工作树有未提交改动；请先处理这些改动再拉取」；恢复干净后再次拉取成功。
- 修复后复验（behind=0 + 脏树）：临时库与远端对齐但工作树有未提交文件时，点「从远端拉取（快进）」→
  确认「拉取」，面板提示「工作树有未提交改动；请先处理这些改动再拉取」；没有提示「已经是最新的」，
  也没有推进任何提交。已通过 UI 确认修复后的 early-return 顺序。
- 连接已有库：连接临时本地库 `library`，显示「验收测试库 · library」和库内条目。
- 技能入库：选择全局 `coding-standards` 保存进库，库侧栏出现它，Git 有新提交。
- 技能安装：从库把测试技能 `demo-skill` 安装到当前项目 `.dsh/skills`，
  界面提示成功，随后 DSH 技能目录出现 `demo-skill` 且磁盘文件存在。
- 插件快照：把本插件 `dsh-personal-kit@0.1.0` 存成快照，提示 18 个文件，快照目录不含
  `node_modules`。
- 插件装回成功：从库安装测试 bundle，界面提示「插件已安装并启用」，
  `plugin_manager` 列表显示 installed/enabled。
- 插件装回失败：故意缺 `dsh.bundle` 时返回 `not-bundle`，界面曾显示 `[object Object]`；
  修复后用同一条失败路径复验，提示「插件管理器安装失败：not-bundle。」，未谎报成功。
- 清理：测试用的临时库、测试技能、测试配置和测试 bundle 已移除；真实个人库未被读写。
- 修复后重装与 reload：`fastForward` 修复后用官方插件管理器卸载并重新安装本地目录，
  插件 `application: applied`；刷新页面后侧栏仍有「个人库」，配置已清空时显示连接初始库的 onboarding。
- 干净 profile（同一安装，不是第二台机器）：临时 `DSH_HOME` 下用 CLI 从官方 web 模板新建
  `kitclean` profile；在该 shell 把随安装分发的同版本 pnpm 加进 PATH 后，
  `dsh plugin --profile kitclean add file:<本插件源码目录>` 安装成功，profile 的依赖和
  bundles 清单都出现 `dsh-personal-kit`；用 `--no-open --port <临时端口>` 启动新版 Web 服务，
  新浏览器标签的侧栏出现「个人库」，点击能打开面板并显示初始 onboarding，无控制台错误。
  验证后停止测试服务、关闭标签并删除临时 `DSH_HOME`。干净 profile 的「个人技能」设置页本轮未再点开。
- npm 包形态与重启/卸载：`npm pack` 得到 `dsh-personal-kit-0.1.0.tgz`（18 文件、49,985 字节）；
  另建全新的 `kitpkg` 干净 profile，通过 `dsh plugin --profile kitpkg add file:<tgz>` 安装成功。
  启动后侧栏与「个人库」onboarding 正常；停掉整个测试服务再启动同一 profile，入口与面板仍在。
  随后用 `dsh plugin --profile kitpkg remove dsh-personal-kit` 卸载（package.json 的依赖与
  bundles 中均已移除）；再次启动后侧栏按钮、面板节点和标题全部消失。测试 profile 已删除。

服务层有自动化测试覆盖、但尚未在 UI 实机逐项走的：

- UI 绑定旧库的远端设置；覆盖前备份与覆盖流程；`kit.json`/名称/路径等错误分支。

本轮未测：

- 真实 GitHub 私有仓库的创建、凭据引导、push/pull（本轮只用了本地临时库）。
- 第二台机器（真实不同主机）：本轮只验证了同一安装下的全新 `DSH_HOME`/`kitclean` profile。
- 正式日常 `desktop` profile 的完整重启与卸载残留；本轮只在干净 `kitpkg` profile 验证了重启后仍在、CLI 卸载后入口与面板消失。
- 含凭据的 URL、敏感文件、路径穿越等安全项的 UI 端到端验收（自动化只覆盖可离线测试的部分）。
