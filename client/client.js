window.__ModuleLoader__.load({
  id: 'dsh-personal-kit',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useMemo, useState } = React;

    const ROUTE = '/api/dsh-personal-kit/rpc';
    const PANEL_KEY = 'personal-kit';
    const WORKSPACE_STORAGE_KEY = 'dsh-personal-kit.workspace';
    const PAGE_SIZE = 12;
    let workspacesStore = null;
    const workspaceListeners = new Set();

    function notifyWorkspaceListeners() {
      for (const listener of [...workspaceListeners]) {
        try { listener(); } catch { /* the panel will refresh on its next tick */ }
      }
    }

    function readWorkspaces() {
      try {
        const snapshot = workspacesStore?.getSnapshot?.();
        const items = Array.isArray(snapshot?.items) ? snapshot.items : [];
        return items
          .filter((item) => item && (item.path || item.workspaceId || item.title))
          .map((item) => ({
            id: item.workspaceId || item.id || item.path || '',
            path: item.path || '',
            title: item.title || item.path || item.workspaceId || '',
          }));
      } catch {
        return [];
      }
    }

    function useWorkspaces() {
      const [items, setItems] = useState(() => readWorkspaces());
      useEffect(() => {
        let stopped = false;
        const update = () => {
          if (stopped) return;
          const next = readWorkspaces();
          setItems((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
        };
        workspaceListeners.add(update);
        const timer = setInterval(update, 1500);
        const subscription = (() => {
          try {
            return typeof workspacesStore?.subscribe === 'function' ? workspacesStore.subscribe(update) : null;
          } catch {
            return null;
          }
        })();
        update();
        return () => {
          stopped = true;
          clearInterval(timer);
          workspaceListeners.delete(update);
          try { if (typeof subscription === 'function') subscription(); } catch { /* ignore */ }
        };
      }, []);
      return items;
    }

    function readStored(key) {
      try { return window.localStorage.getItem(key) || ''; } catch { return ''; }
    }

    function storeValue(key, value) {
      try { window.localStorage.setItem(key, value); } catch { /* localStorage is optional */ }
    }

    function messageOf(error) {
      if (!error) return '未知错误';
      if (typeof error === 'string') return error;
      if (error.message) return String(error.message);
      if (error.code) return String(error.code);
      try { return JSON.stringify(error); } catch { return String(error); }
    }

    function basename(file) {
      const value = String(file || '').replace(/[\\/]+$/u, '');
      const bits = value.split(/[\\/]/u);
      return bits[bits.length - 1] || value;
    }

    function shortPath(file) {
      const value = String(file || '');
      if (value.length <= 58) return value;
      return `…${value.slice(-57)}`;
    }

    function formatTime(value) {
      if (!value) return '从未';
      try {
        const date = new Date(Number(value));
        if (Number.isNaN(date.getTime())) return '未知';
        return `${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      } catch {
        return '未知';
      }
    }

    function roleName(role) {
      const names = {
        global: '全局',
        project: '项目',
        other: '其他',
      };
      return names[role] || role || '未知';
    }

    function stateLabel(state) {
      const names = {
        local: ['仅本机', 'muted'],
        'only-local': ['仅本机', 'muted'],
        synced: ['已同步', 'ok'],
        different: ['有差异', 'warn'],
        'only-library': ['仅在库', 'info'],
        invalid: ['无效', 'error'],
        'read-only': ['只读根', 'muted'],
      };
      return names[state] || [state || '未知', 'muted'];
    }

    function badge(text, tone = 'muted', key) {
      return h('span', { className: `dpk-chip dpk-chip-${tone}`, key }, text);
    }

    function statusBadge(item) {
      const labels = {
        effective: ['DSH 生效中', 'ok'],
        overridden: ['被优先级覆盖', 'warn'],
        'not-discovered': ['DSH 未识别', 'warn'],
        invalid: ['无效', 'error'],
      };
      const row = labels[item?.status];
      return row ? badge(row[0], row[1]) : null;
    }

    function diffCounts(diff) {
      if (!diff) return '';
      const added = Array.isArray(diff.added) ? diff.added : [];
      const removed = Array.isArray(diff.removed) ? diff.removed : [];
      const changed = Array.isArray(diff.changed) ? diff.changed : [];
      const examples = [
        ...added.slice(0, 3).map((file) => `+ ${file}`),
        ...removed.slice(0, 3).map((file) => `- ${file}`),
        ...changed.slice(0, 3).map((file) => `~ ${file}`),
      ].slice(0, 5);
      const counts = `库独有 ${added.length} 个 · 本机独有 ${removed.length} 个 · 内容不同 ${changed.length} 个`;
      return examples.length ? `${counts}（${examples.join('；')}）` : counts;
    }

    function changeResultText(result) {
      if (!result) return '插件管理器没有返回详情。';
      const application = result.application || result.status || 'unknown';
      let text;
      if (application === 'applied') text = '插件已安装并启用。';
      else if (application === 'restart-required') {
        text = `插件已安装，但需要重启 DSH 后才会生效${result.restartReason ? `（${result.restartReason}）` : ''}。`;
      } else if (application === 'failed') {
        text = `插件管理器安装失败${result.error ? `：${messageOf(result.error)}` : ''}。`;
      } else if (application === 'cancelled') {
        text = '插件管理器取消了这次安装。';
      } else if (application === 'overridden') {
        text = '这次安装被另一条操作覆盖。';
      } else {
        text = `插件管理器返回：${application}。`;
      }
      if (Array.isArray(result.warnings) && result.warnings.length) {
        text += ` 提示：${result.warnings.join('；')}`;
      }
      return text;
    }

    async function rpc(type, payload = {}) {
      let response;
      try {
        response = await fetch(ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type, payload }),
        });
      } catch (error) {
        throw new Error(`无法连接 DSH 内的个人库服务：${messageOf(error)}`);
      }
      const text = await response.text();
      let data = null;
      try { data = JSON.parse(text); } catch { /* handled below */ }
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || `个人库服务返回 HTTP ${response.status}`);
      }
      return data.result;
    }

    function intro(surface) {
      const skillsSurface = surface === 'skills';
      return h('div', { className: 'dpk-intro' },
        h('div', { className: 'dpk-kicker' }, 'DSH PERSONAL KIT · 0.1.0'),
        h('h2', { className: 'dpk-heading' }, skillsSurface ? '个人技能' : '个人技能与插件库'),
        h('p', { className: 'dpk-muted' },
          skillsSurface
            ? '查看本机技能的生效状态、来源与无效原因；把可管理的技能存回你的个人库。'
            : '一个由你自己的私有 Git 仓库托管的目录：收纳全局/项目技能与 DSH 插件快照，换电脑时只安装需要的部分。'),
      );
    }

    function Onboarding({ data, busy, onRequest, onCancel, connectedBefore }) {
      const [mode, setMode] = useState('create');
      const [dir, setDir] = useState('');
      const [name, setName] = useState('我的个人库');
      const [remote, setRemote] = useState('');
      const [branch, setBranch] = useState('main');

      function submit(event) {
        event.preventDefault();
        if (busy) return;
        if (mode === 'create') {
          onRequest('create-library', { dir: dir.trim(), name: name.trim() || undefined });
        } else if (mode === 'clone-library') {
          onRequest('clone-library', { dir: dir.trim(), remote: remote.trim(), branch: branch.trim() || 'main' });
        } else {
          onRequest('use-existing', { dir: dir.trim(), remote: remote.trim(), branch: branch.trim() || 'main' });
        }
      }

      const modeButton = (id, label) => h('button', {
        key: id,
        type: 'button',
        className: `dpk-segment ${mode === id ? 'dpk-segment-active' : ''}`,
        onClick: () => setMode(id),
      }, label);

      return h('div', { className: 'dpk-card dpk-onboarding' },
        h('div', { className: 'dpk-card-title-row' },
          h('h3', { className: 'dpk-subheading' }, connectedBefore ? '连接另一个个人库' : '先连接到你的个人库'),
          connectedBefore && onCancel
            ? h('button', { type: 'button', className: 'dpk-btn dpk-btn-ghost', onClick: onCancel }, '返回当前库')
            : null,
        ),
        h('p', { className: 'dpk-muted' },
          'v0.1.0 只用 Git，不需要 GitHub API、插件内令牌或云服务；能否访问私有仓库由本机 Git 凭据决定。'),
        h('div', { className: 'dpk-segments', role: 'tablist' },
          modeButton('create', '新建本地库'),
          modeButton('clone-library', '克隆私有仓库'),
          modeButton('use-existing', '连接本地已有库'),
        ),
        h('form', { className: 'dpk-form', onSubmit: submit },
          h('label', { className: 'dpk-field' },
            h('span', { className: 'dpk-field-label' }, '本地目录'),
            h('input', {
              className: 'dpk-input',
              type: 'text',
              value: dir,
              placeholder: data?.defaults?.repoDir || '留空使用默认目录',
              onChange: (event) => setDir(event.target.value),
              spellCheck: false,
            }),
          ),
          mode === 'create'
            ? h('label', { className: 'dpk-field' },
                h('span', { className: 'dpk-field-label' }, '库名称（只用于 kit.json）'),
                h('input', {
                  className: 'dpk-input',
                  type: 'text',
                  value: name,
                  onChange: (event) => setName(event.target.value),
                }),
              )
            : null,
          mode !== 'create'
            ? h('label', { className: 'dpk-field' },
                h('span', { className: 'dpk-field-label' },
                  mode === 'clone-library' ? '私有仓库地址（必填）' : '远端地址（可选）'),
                h('input', {
                  className: 'dpk-input',
                  type: 'text',
                  value: remote,
                  placeholder: 'git@github.com:you/dsh-personal-kit.git',
                  onChange: (event) => setRemote(event.target.value),
                  spellCheck: false,
                }),
              )
            : null,
          mode !== 'create'
            ? h('label', { className: 'dpk-field' },
                h('span', { className: 'dpk-field-label' }, '分支'),
                h('input', {
                  className: 'dpk-input',
                  type: 'text',
                  value: branch,
                  placeholder: 'main',
                  onChange: (event) => setBranch(event.target.value),
                  spellCheck: false,
                }),
              )
            : null,
          h('p', { className: 'dpk-note' },
            'Git 地址里不要写用户名、密码或令牌；HTTPS 凭据交给系统/ Git 凭据管理器，或使用 SSH 地址。'),
          mode === 'clone-library'
            ? h('p', { className: 'dpk-note' }, '克隆前请确认远端已有 kit.json；本地目录必须为空或不存在。')
            : null,
          h('div', { className: 'dpk-form-actions' },
            h('button', {
              type: 'submit',
              className: 'dpk-btn dpk-btn-primary',
              disabled: busy || (mode === 'clone-library' && !remote.trim()),
            }, busy ? '处理中…' : '预览并确认'),
          ),
        ),
        h('details', { className: 'dpk-help' },
          h('summary', null, '第一次用 GitHub 私有仓库？三步走'),
          h('ol', { className: 'dpk-steps' },
            h('li', null, '在 GitHub 打开 New repository，选 Private；不要勾 README、.gitignore 或 license，让仓库为空。'),
            h('li', null, '复制仓库地址。新建本地库后，在下方「远端设置」里粘贴地址并首次推送；或者直接选「克隆私有仓库」填已有库的地址。'),
            h('li', null, '本工具不会替你登录 GitHub，也不会保存令牌；首次推送由本机 git 凭据管理器完成。'),
          ),
        ),
      );
    }

    function ConfirmModal({ modal, busy, onConfirm, onCancel }) {
      if (!modal) return null;
      return h('div', {
        className: 'dpk-backdrop',
        role: 'dialog',
        'aria-modal': 'true',
        onMouseDown: (event) => { if (event.target === event.currentTarget && !busy) onCancel(); },
      },
        h('div', { className: 'dpk-modal' },
          h('div', { className: 'dpk-modal-head' },
            h('h3', { className: 'dpk-subheading' }, modal.title),
            h('button', {
              type: 'button',
              className: 'dpk-icon-btn',
              'aria-label': '关闭',
              disabled: busy,
              onClick: onCancel,
            }, '×'),
          ),
          h('div', { className: 'dpk-modal-body' },
            ...(modal.lines || []).map((line, index) => h('div', { key: index, className: 'dpk-modal-line' }, line)),
          ),
          h('div', { className: 'dpk-modal-actions' },
            h('button', { type: 'button', className: 'dpk-btn dpk-btn-ghost', disabled: busy, onClick: onCancel }, '取消'),
            h('button', { type: 'button', className: 'dpk-btn dpk-btn-primary', disabled: busy, onClick: onConfirm }, busy ? '处理中…' : (modal.confirmLabel || '确认')),
          ),
        ),
      );
    }

    function AssetRow({ title, subtitle, badges, actions, children }) {
      return h('div', { className: 'dpk-row' },
        h('div', { className: 'dpk-row-main' },
          h('div', { className: 'dpk-row-title' }, title),
          badges?.length
            ? h('div', { className: 'dpk-row-badges' }, ...badges.filter(Boolean).map((item, index) => (
                item && React.isValidElement(item) ? React.cloneElement(item, { key: `${index}-${item.key || 'b'}` }) : item
              )))
            : null,
          subtitle ? h('div', { className: 'dpk-row-subtitle' }, subtitle) : null,
          children,
        ),
        actions ? h('div', { className: 'dpk-row-actions' }, actions) : null,
      );
    }

    function PersonalKitSection({ surface = 'library' } = {}) {
      const skillsSurface = surface === 'skills';
      const workspaces = useWorkspaces();
      const [workspace, setWorkspace] = useState(() => readStored(WORKSPACE_STORAGE_KEY));
      const [data, setData] = useState(null);
      const [loading, setLoading] = useState(true);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const [notice, setNotice] = useState(null);
      const [tab, setTab] = useState(skillsSurface ? 'local' : 'library');
      const [targetScope, setTargetScope] = useState('global');
      const [query, setQuery] = useState('');
      const [modal, setModal] = useState(null);
      const [showOnboarding, setShowOnboarding] = useState(false);
      const [showRemote, setShowRemote] = useState(false);
      const [remoteInput, setRemoteInput] = useState('');
      const [reloadToken, setReloadToken] = useState(0);

      useEffect(() => {
        if (workspace) return;
        const saved = readStored(WORKSPACE_STORAGE_KEY);
        const chosen = workspaces.find((item) => item.path === saved)?.path || workspaces[0]?.path || saved;
        if (chosen) setWorkspace(chosen);
      }, [workspaces]);

      useEffect(() => {
        let stopped = false;
        setLoading(true);
        setError('');
        rpc('state', { workspace: workspace || undefined })
          .then((state) => {
            if (stopped) return;
            setData(state);
            setLoading(false);
          })
          .catch((reason) => {
            if (stopped) return;
            setError(messageOf(reason));
            setLoading(false);
          });
        return () => { stopped = true; };
      }, [workspace, reloadToken]);

      async function refresh() {
        try {
          const state = await rpc('state', { workspace: workspace || undefined });
          setData(state);
          setError('');
          return state;
        } catch (reason) {
          setError(messageOf(reason));
          return null;
        }
      }

      function chooseWorkspace(path) {
        setWorkspace(path);
        storeValue(WORKSPACE_STORAGE_KEY, path);
        setNotice(null);
        setModal(null);
        setShowRemote(false);
        setTab(skillsSurface ? 'local' : 'library');
      }

      function ask(config) {
        if (busy) return;
        setModal(config);
      }

      async function confirmModal() {
        const current = modal;
        if (!current || busy) return;
        setBusy(true);
        try {
          const result = await current.run();
          setModal(null);
          const text = typeof current.success === 'function'
            ? current.success(result)
            : (current.success || '操作完成。');
          setNotice({ kind: 'ok', text });
          try { current.onSuccess?.(); } catch { /* optional UI side effect */ }
          await refresh();
        } catch (reason) {
          setModal(null);
          setNotice({ kind: 'err', text: messageOf(reason) });
        } finally {
          setBusy(false);
        }
      }

      function askSync() {
        if (!data) return;
        const remote = data.config?.remote || '';
        ask({
          title: '拉取远端更新',
          confirmLabel: '拉取',
          lines: [
            `仓库：${shortPath(data.config?.repoDir || '')}`,
            `远端：${remote || '尚无远端地址'}`,
            '只执行 fast-forward：本地有未推送提交、两边分叉或工作树不干净时会停止。',
            '不会自动 merge、rebase、强制推送或删除你的本地提交。',
          ],
          run: () => rpc('sync-library', {}),
          success: (result) => result?.message || (result?.changed ? '已快进到远端最新提交。' : '已经是最新的。'),
        });
      }

      function askAttachRemote() {
        const value = remoteInput.trim();
        if (!value) {
          setNotice({ kind: 'err', text: '请先填写远端 Git 地址。' });
          return;
        }
        ask({
          title: '连接并首次推送远端',
          confirmLabel: '连接远端',
          lines: [
            `远端地址：${value}`,
            '会执行 git remote add/set-url，然后尝试把当前分支推送到远端。',
            '首次推送失败时，远端地址仍会保存，本地提交不会丢；v0.1.0 不会替你拉取或合并远端。',
            'Git 地址不能包含用户名或令牌，请交给本机 Git 凭据管理器。',
          ],
          run: () => rpc('attach-remote', { remote: value, branch: data.config?.branch || 'main' }),
          success: (result) => result?.message || '已连接远端。',
          onSuccess: () => { setShowRemote(false); setRemoteInput(''); },
        });
      }

      function askOnboarding(type, payload) {
        if (!data) return;
        if (type === 'create-library') {
          ask({
            title: '新建个人库',
            confirmLabel: '创建并初始化',
            lines: [
              `本地目录：${payload.dir || data.defaults.repoDir}`,
              `库名：${payload.name || '我的个人库'}`,
              '会写入 kit.json、skills/、plugins/、projects/ 的基本骨架，并初始化 Git 仓库。',
              '目录中已有的同名骨架文件会被保留/覆盖前备份；已有个人库不会被清空。',
            ],
            run: () => rpc('create-library', { ...payload, workspace: data.workspace.workspace }),
            success: (result) => {
              const initial = result?.initialCommit;
              if (initial?.committed) return '个人库已创建并完成初始提交。';
              return `个人库已创建，但初始提交未完成：${initial?.message || '请配置 git user.name / user.email 后手动提交。'}`;
            },
            onSuccess: () => setShowOnboarding(false),
          });
        } else if (type === 'clone-library') {
          ask({
            title: '克隆私有仓库',
            confirmLabel: '克隆并连接',
            lines: [
              `远端地址：${payload.remote}`,
              `分支：${payload.branch || 'main'}`,
              `本地目录：${payload.dir || '默认目录（~/.dsh/personal-kit）'}`,
              '目录必须为空或不存在；克隆后会检查 kit.json，只有有效的个人库才会被写进配置。',
            ],
            run: () => rpc('clone-library', { ...payload, workspace: data.workspace.workspace }),
            success: () => '已从远端克隆并连接个人库。',
            onSuccess: () => setShowOnboarding(false),
          });
        } else if (type === 'use-existing') {
          ask({
            title: '连接本地已有库',
            confirmLabel: '连接这个库',
            lines: [
              `本地目录：${payload.dir || data.defaults.repoDir}`,
              payload.remote ? `额外远端地址：${payload.remote}` : '远端地址：留空则不修改 origin',
              '目录必须已经含有有效的 kit.json；如果还不是 Git 仓库，会先初始化 Git。',
              '不会清空目录；只把它写为当前个人库。',
            ],
            run: () => rpc('use-existing', { ...payload, workspace: data.workspace.workspace }),
            success: () => '已连接本地已有个人库。',
            onSuccess: () => setShowOnboarding(false),
          });
        }
      }

      function askSaveSkill(item) {
        const isUpdate = item.libraryState === 'different';
        const scope = item.scope === 'global' ? 'skills' : 'projects/项目/skills';
        const lines = [
          `技能：${item.name}`,
          `作用域：${roleName(item.scope)}`,
          `库内位置：${scope}/${item.name}/SKILL.md`,
          '只保存这个技能；会保留它的目录结构。',
          isUpdate && item.diff ? `与库现有副本对比：${diffCounts(item.diff)}` : '库中目前没有相同作用域的同名技能。',
          '若库中已有同名技能，会先备份旧版本，再只提交这个技能；有远端时提交后会尝试 push。',
        ];
        ask({
          title: isUpdate ? '覆盖库中的技能副本' : '把技能存入库',
          confirmLabel: isUpdate ? '备份并覆盖库副本' : '存入库',
          lines,
          run: () => rpc('save-skill', {
            localId: item.localId,
            workspace: data.workspace.workspace,
          }),
          success: (result) => {
            if (!result) return '技能已处理。';
            let text = `已保存技能「${result.name}」到库：${result.target}。`;
            if (result.commit?.committed === false) text += ' 没有新文件变化，未产生提交。';
            if (result.pushed) text += ' 已推送到远端。';
            else if (result.pushError) text += ` 但推送到远端失败：${result.pushError}`;
            return text;
          },
        });
      }

      function askInstallSkill(asset) {
        const scopeText = targetScope === 'global'
          ? '全局 ~/.dsh/skills'
          : `当前项目 ${basename(data.workspace.projectRoot)}/.dsh/skills`;
        const lines = [
          `技能：${asset.name}`,
          `来源：个人库 / ${asset.libraryPath}`,
          `安装到：${scopeText}`,
          '如果目标位置已有同名技能（含旧式单文件），会先备份，再替换为目标技能。',
        ];
        if (asset.localDiff) lines.push(`与当前生效副本对比：${diffCounts(asset.localDiff)}`);
        if (asset.otherProject && targetScope === 'project') lines.push('这是个人库里其他项目作用域的技能，不能安装到当前项目。');
        if (asset.otherProject) lines.push('提示：它是为另一个项目收纳的技能；安装到全局会让它在所有项目可用，请确认这是你想要的。');
        const sameName = data.localSkills.filter((item) => item.name === asset.name && item.status === 'effective');
        if (sameName.length && !sameName.some((item) => item.scope === (targetScope === 'global' ? 'global' : 'project'))) {
          lines.push(`注意：本机现在还有同名且生效的技能（${sameName.map((item) => item.origin).join('、')}）；安装后会新增一个同名副本并影响优先级。`);
        }
        ask({
          title: '从个人库安装技能',
          confirmLabel: asset.localDiff ? '备份并覆盖安装' : '安装技能',
          lines,
          run: () => rpc('install-skill', {
            assetId: asset.assetId,
            targetScope,
            workspace: data.workspace.workspace,
            projectRoot: data.workspace.projectRoot,
          }),
          success: (result) => `已安装技能「${result.name}」到 ${result.displayRoot}。${result.backups?.length ? ` 旧版本已备份（${result.backups.length} 个）。` : ''}`,
        });
      }

      function askSavePlugin(item) {
        const isUpdate = item.libraryState === 'different';
        const lines = [
          `插件：${item.name}${item.version ? `@${item.version}` : ''}`,
          `本机目录：${shortPath(item.dir || '未知')}`,
          '将把 package.json 和运行所需文件复制成个人库中的插件快照。',
          '快照会跳过 node_modules、.git、缓存/日志等目录；它不是整个 node_modules 的备份。',
          isUpdate && item.diff ? `与库现有快照对比：${diffCounts(item.diff)}` : '库中目前没有同名插件快照。',
          '若已有快照，会先备份旧快照，再只提交这个插件目录。',
        ];
        ask({
          title: isUpdate ? '覆盖插件快照' : '把插件存入库',
          confirmLabel: isUpdate ? '备份并覆盖快照' : '存入库',
          lines,
          run: () => rpc('save-plugin', { name: item.name }),
          success: (result) => {
            let text = `已保存插件「${result.name}@${result.version}」快照（${result.fileCount} 个文件）。`;
            if (result.skipped?.length) text += ` 跳过 ${result.skipped.length} 类被排除的文件。`;
            if (result.pushed) text += ' 已推送到远端。';
            else if (result.pushError) text += ` 但推送到远端失败：${result.pushError}`;
            return text;
          },
        });
      }

      function askInstallPlugin(asset) {
        ask({
          title: '从个人库安装插件',
          confirmLabel: '交给 DSH 安装',
          lines: [
            `插件：${asset.name}@${asset.version}`,
            `快照来源：${asset.libraryPath}（${asset.fileCount} 个文件）`,
            '会调用 DSH 官方插件管理器安装这个本地目录，不直接改 node_modules、package.json 或 cordis.patch.yml。',
            '管理器的安装是破坏性的替换；如果返回 restart-required，需要按提示重启 DSH 才会生效。',
            '不会替你启停其他插件，也不会删除插件；只安装这一个快照。',
          ],
          run: () => rpc('install-plugin', { assetId: asset.assetId, workspace: data.workspace.workspace }),
          success: (result) => `插件「${result.name}@${result.version}」：${changeResultText(result.install)}`,
        });
      }

      const filtered = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        function matches(...parts) {
          if (!keyword) return true;
          return parts.filter(Boolean).join(' ').toLowerCase().includes(keyword);
        }
        return {
          librarySkills: (data?.librarySkills || []).filter((item) => matches(item.name, item.description, item.id, item.projectKey)),
          localSkills: (data?.localSkills || []).filter((item) => matches(item.name, item.description, item.origin)),
          libraryPlugins: (data?.libraryPlugins || []).filter((item) => matches(item.name, item.description, item.version)),
          localPlugins: (data?.localPlugins || []).filter((item) => matches(item.name, item.description, item.version)),
        };
      }, [data, query]);

      if (loading && !data) {
        return h('div', { className: 'dpk-root' },
          h('div', { className: 'dpk-top' }, intro(surface)),
          h('div', { className: 'dpk-scroll' }, h('div', { className: 'dpk-empty' }, '正在读取个人库与本机资产…')),
        );
      }

      if (!data) {
        return h('div', { className: 'dpk-root' },
          h('div', { className: 'dpk-top' }, intro(surface)),
          h('div', { className: 'dpk-scroll' },
            h('div', { className: 'dpk-notice dpk-notice-err' }, error || '读取个人库状态失败。'),
            h('div', { className: 'dpk-actions' },
              h('button', { type: 'button', className: 'dpk-btn dpk-btn-primary', onClick: () => setReloadToken((value) => value + 1) }, '重试'),
            ),
          ),
        );
      }

      const connected = Boolean(data.library?.connected);
      const git = data.git;
      const remoteCount = git?.remote?.ok ? git.remote : null;
      const configRemote = data.config?.remote || '';
      const statusBits = [];
      if (git) {
        if (git.error) statusBits.push(`Git：${git.error}`);
        else {
          statusBits.push(git.clean ? '工作树干净' : `工作树有 ${git.changed?.length || 0} 项改动`);
          if (git.branch) statusBits.push(`分支 ${git.branch}`);
          if (git.upstreamGone) statusBits.push('上游分支不存在');
          if (remoteCount) statusBits.push(`ahead ${remoteCount.ahead} / behind ${remoteCount.behind}`);
        }
      }
      if (configRemote) statusBits.push(`远端 ${configRemote}`);
      else if (git && !git.error) statusBits.push('未连接远端，只在本机保存');
      if (!git && connected) statusBits.push('还没有 Git 状态');

      const workspacePicker = h('div', { className: 'dpk-workspacebar' },
        h('div', { className: 'dpk-workspace-label' }, '当前项目上下文'),
        workspaces.length
          ? h('select', {
              className: 'dpk-select dpk-workspace-select',
              value: workspace,
              onChange: (event) => chooseWorkspace(event.target.value),
              title: '用于读取/安装“项目级”技能以及确定库里的 projects/<key>',
            },
            workspaces.map((item) => h('option', { key: item.id || item.path, value: item.path },
              `${item.title}${item.path ? ` · ${item.path}` : ''}`,
            )),
          )
          : h('input', {
              className: 'dpk-input dpk-workspace-select',
              type: 'text',
              value: workspace,
              placeholder: '没有发现工作区；可填入当前项目根目录',
              onChange: (event) => setWorkspace(event.target.value),
              onBlur: (event) => { if (event.target.value.trim()) storeValue(WORKSPACE_STORAGE_KEY, event.target.value.trim()); },
              spellCheck: false,
            }),
        h('div', { className: 'dpk-workspace-path', title: data.workspace.projectRoot || '' },
          `项目根：${data.workspace.projectRoot || '（未确定）'}`),
      );

      return h('div', { className: 'dpk-root' },
        h('div', { className: 'dpk-top' },
          intro(surface),
          h('div', { className: 'dpk-top-actions' },
            h('button', {
              type: 'button',
              className: 'dpk-btn dpk-btn-ghost',
              onClick: () => { refresh(); },
              disabled: busy || loading,
              title: '重新扫描本地与个人库；不会自动安装或修改任何东西',
            }, '刷新'),
          ),
        ),
        workspacePicker,
        h('div', { className: 'dpk-scroll' },
          notice
            ? h('div', { className: `dpk-notice dpk-notice-${notice.kind}` },
                h('span', { className: 'dpk-notice-text' }, notice.text),
                h('button', { type: 'button', className: 'dpk-icon-btn', onClick: () => setNotice(null), 'aria-label': '关闭提示' }, '×'),
              )
            : null,
          error ? h('div', { className: 'dpk-notice dpk-notice-err' }, error) : null,
          data.configError ? h('div', { className: 'dpk-notice dpk-notice-err' }, `配置读取失败：${data.configError}`) : null,
          data.effectiveError ? h('div', { className: 'dpk-notice dpk-notice-warn' }, data.effectiveError) : null,
          data.pluginError ? h('div', { className: 'dpk-notice dpk-notice-warn' }, data.pluginError) : null,

          !connected || showOnboarding
            ? h(Onboarding, {
                data,
                busy,
                connectedBefore: connected && showOnboarding,
                onCancel: connected ? () => setShowOnboarding(false) : undefined,
                onRequest: askOnboarding,
              })
            : null,

          connected && !showOnboarding
            ? h('div', { className: 'dpk-stack' },
                h('div', { className: 'dpk-card dpk-repo-card' },
                  h('div', { className: 'dpk-card-title-row' },
                    h('div', null,
                      h('div', { className: 'dpk-kicker' }, '我的个人库'),
                      h('h3', { className: 'dpk-subheading' }, `${data.library.name || '未命名'} · ${basename(data.config.repoDir)}`),
                    ),
                    h('div', { className: 'dpk-inline-actions' },
                      h('button', { type: 'button', className: 'dpk-btn dpk-btn-ghost', onClick: () => setShowRemote((value) => !value), disabled: busy }, '远端设置'),
                      h('button', { type: 'button', className: 'dpk-btn dpk-btn-ghost', onClick: () => setShowOnboarding(true), disabled: busy }, '连接另一个库'),
                    ),
                  ),
                  h('div', { className: 'dpk-path', title: data.config.repoDir }, data.config.repoDir),
                  h('div', { className: 'dpk-statusbar' }, statusBits.map((text, index) => h('span', { key: index, className: 'dpk-status-pill' }, text))),
                  data.library.warning ? h('div', { className: 'dpk-notice dpk-notice-warn' }, data.library.warning) : null,
                  data.library.error ? h('div', { className: 'dpk-notice dpk-notice-err' }, data.library.error) : null,
                  data.gitIdentity && !data.gitIdentity.complete
                    ? h('div', { className: 'dpk-note dpk-note-warn' },
                        '这个仓库还没有完整的 Git 身份（user.name / user.email）；保存时会先保留文件，但提交可能失败。请在本机用 git config 配置身份后再试。')
                    : null,
                  h('div', { className: 'dpk-repo-actions' },
                    h('button', {
                      type: 'button', className: 'dpk-btn', disabled: busy,
                      onClick: askSync,
                      title: '只做 fast-forward，不会自动 merge 或 force push',
                    }, '从远端拉取（快进）'),
                    h('span', { className: 'dpk-muted dpk-small' },
                      git?.fetchedAt ? `上次 fetch：${formatTime(git.fetchedAt)}` : '尚未 fetch；点击“从远端拉取”会先 fetch。'),
                  ),
                  showRemote
                    ? h('div', { className: 'dpk-inline-form' },
                        h('label', { className: 'dpk-field dpk-grow' },
                          h('span', { className: 'dpk-field-label' }, configRemote ? '更换远端地址' : '填写远端地址（推荐 SSH 或已配置凭据的 HTTPS）'),
                          h('input', {
                            className: 'dpk-input', type: 'text', value: remoteInput,
                            placeholder: 'git@github.com:you/dsh-personal-kit.git',
                            onChange: (event) => setRemoteInput(event.target.value),
                            spellCheck: false,
                          }),
                        ),
                        h('button', { type: 'button', className: 'dpk-btn dpk-btn-primary', disabled: busy || !remoteInput.trim(), onClick: askAttachRemote }, '预览并连接'),
                        h('div', { className: 'dpk-help-inline' }, '首次连接会尝试推送当前分支；失败不会丢本地提交。'),
                      )
                    : null,
                ),

                skillsSurface ? null : h('div', { className: 'dpk-tabs' },
                  h('button', { type: 'button', className: `dpk-tab ${tab === 'library' ? 'dpk-tab-active' : ''}`, onClick: () => setTab('library') },
                    '个人库', h('span', { className: 'dpk-count' }, (data.librarySkills?.length || 0) + (data.libraryPlugins?.length || 0))),
                  h('button', { type: 'button', className: `dpk-tab ${tab === 'local' ? 'dpk-tab-active' : ''}`, onClick: () => setTab('local') },
                    '本机资产', h('span', { className: 'dpk-count' }, (data.localSkills?.length || 0) + (data.localPlugins?.length || 0))),
                ),

                h('div', { className: 'dpk-toolbar' },
                  h('input', {
                    className: 'dpk-input dpk-search',
                    type: 'search',
                    value: query,
                    placeholder: '按名称、描述或路径筛选…',
                    onChange: (event) => setQuery(event.target.value),
                  }),
                  skillsSurface ? null : h('div', { className: 'dpk-target' },
                    h('span', { className: 'dpk-target-label' }, '技能安装目标'),
                    h('div', { className: 'dpk-segments dpk-segments-small' },
                      h('button', { type: 'button', className: `dpk-segment ${targetScope === 'global' ? 'dpk-segment-active' : ''}`, onClick: () => setTargetScope('global') }, '全局'),
                      h('button', { type: 'button', className: `dpk-segment ${targetScope === 'project' ? 'dpk-segment-active' : ''}`, onClick: () => setTargetScope('project') }, '当前项目'),
                    ),
                  ),
                ),

                !skillsSurface && tab === 'library'
                  ? h('div', { className: 'dpk-stack' },
                      h('div', { className: 'dpk-section-head' },
                        h('h3', { className: 'dpk-subheading' }, '技能'),
                        h('span', { className: 'dpk-muted dpk-small' }, '从库安装到全局 ~/.dsh/skills 或当前项目 .dsh/skills'),
                      ),
                      filtered.librarySkills.length === 0
                        ? h('div', { className: 'dpk-empty' }, query ? '个人库里没有匹配的技能。' : '个人库还没有技能。可以在「本机资产」里把本机技能存进来。')
                        : filtered.librarySkills.map((asset) => {
                            const state = stateLabel(asset.libraryState);
                            const projectBlocked = targetScope === 'project' && asset.otherProject;
                            const synced = asset.libraryState === 'synced' && !asset.localDiff;
                            const rows = [
                              badge(`库 ${roleName(asset.scope)}`, 'info'),
                              badge(state[0], state[1]),
                            ];
                            if (asset.otherProject) rows.push(badge('其他项目', 'warn'));
                            if (!asset.valid) rows.push(badge('无效', 'error'));
                            return h(AssetRow, {
                              key: asset.assetId,
                              title: `${asset.name}${asset.version ? ` @${asset.version}` : ''}`,
                              badges: rows,
                              actions: asset.valid
                                ? h('button', {
                                    type: 'button',
                                    className: 'dpk-btn dpk-btn-primary dpk-btn-small',
                                    disabled: busy || synced || projectBlocked,
                                    onClick: () => askInstallSkill(asset),
                                    title: projectBlocked ? '这是其他项目的技能，不能安装到当前项目' : (synced ? '本机已经有相同副本' : '先看预览，再决定是否安装'),
                                  }, synced ? '已同步' : (projectBlocked ? '项目不匹配' : '安装…'))
                                : null,
                            },
                              asset.description ? h('div', { className: 'dpk-row-subtitle' }, asset.description) : null,
                              asset.valid
                                ? h('div', { className: 'dpk-row-meta' },
                                    asset.libraryPath,
                                    asset.localDiff ? h('span', { className: 'dpk-diff-inline' }, ` · 本机对照：${diffCounts(asset.localDiff)}`) : null,
                                  )
                                : h('div', { className: 'dpk-errors' }, (asset.errors || []).join('；')),
                            );
                          }),
                      h('div', { className: 'dpk-section-head dpk-section-gap' },
                        h('h3', { className: 'dpk-subheading' }, '插件快照'),
                        h('span', { className: 'dpk-muted dpk-small' }, '安装走 DSH 官方插件管理器；快照不含 node_modules'),
                      ),
                      filtered.libraryPlugins.length === 0
                        ? h('div', { className: 'dpk-empty' }, query ? '个人库里没有匹配的插件快照。' : '个人库还没有插件快照。在「本机资产」里保存已安装的插件。')
                        : filtered.libraryPlugins.map((asset) => {
                            const state = stateLabel(asset.libraryState);
                            const synced = asset.libraryState === 'synced' && !asset.localDiff;
                            return h(AssetRow, {
                              key: asset.assetId,
                              title: `${asset.name}${asset.version ? ` @${asset.version}` : ''}`,
                              badges: [badge('插件', 'info'), badge(state[0], state[1]), !asset.valid ? badge('无效', 'error') : null],
                              actions: asset.valid
                                ? h('button', {
                                    type: 'button',
                                    className: 'dpk-btn dpk-btn-primary dpk-btn-small',
                                    disabled: busy || synced,
                                    onClick: () => askInstallPlugin(asset),
                                    title: synced ? '本机已经有相同快照' : '先看预览，再交给 DSH 插件管理器',
                                  }, synced ? '已同步' : '安装…')
                                : null,
                            },
                              asset.description ? h('div', { className: 'dpk-row-subtitle' }, asset.description) : null,
                              asset.valid
                                ? h('div', { className: 'dpk-row-meta' },
                                    `${asset.libraryPath} · ${asset.fileCount} 个文件`,
                                    asset.localDiff ? h('span', { className: 'dpk-diff-inline' }, ` · 本机对照：${diffCounts(asset.localDiff)}`) : null,
                                  )
                                : h('div', { className: 'dpk-errors' }, (asset.errors || []).join('；')),
                            );
                          }),
                    )
                  : h('div', { className: 'dpk-stack' },
                      h('div', { className: 'dpk-section-head' },
                        h('h3', { className: 'dpk-subheading' }, '本机技能'),
                        h('span', { className: 'dpk-muted dpk-small' }, '按 DSH 优先级列出全局与当前项目可见的技能根'),
                      ),
                      filtered.localSkills.length === 0
                        ? h('div', { className: 'dpk-empty' }, query ? '没有匹配的本机技能。' : '还没有扫描到本机技能。')
                        : filtered.localSkills.map((item) => {
                            const state = stateLabel(item.libraryState);
                            const inLibrary = Boolean(item.libraryState !== 'local' && item.libraryState !== 'only-local' && item.libraryState !== 'read-only' && item.libraryState !== 'invalid');
                            const canWrite = item.valid && item.managed && !item.readOnly;
                            const synced = item.libraryState === 'synced';
                            return h(AssetRow, {
                              key: item.localId,
                              title: `${item.name}${item.version ? ` @${item.version}` : ''}`,
                              badges: [
                                badge(item.scope === 'other' ? '其他根' : roleName(item.scope), 'muted'),
                                item.libraryState && item.libraryState !== 'local' ? badge(state[0], state[1]) : null,
                                item.status && item.status !== 'invalid' ? statusBadge(item) : null,
                                !item.managed || item.readOnly ? badge('只读', 'muted') : null,
                              ],
                              actions: canWrite
                                ? h('button', {
                                    type: 'button',
                                    className: 'dpk-btn dpk-btn-small',
                                    disabled: busy || !connected || synced,
                                    onClick: () => askSaveSkill(item),
                                    title: !connected ? '先连接个人库' : (synced ? '库中已有相同副本' : '预览后把本机技能写入个人库'),
                                  }, synced ? '已同步' : (item.libraryState === 'different' ? '更新库副本…' : '存入库…'))
                                : null,
                            },
                              item.description ? h('div', { className: 'dpk-row-subtitle' }, item.description) : null,
                              h('div', { className: 'dpk-row-meta' },
                                item.origin,
                                item.path ? ` · ${item.path}` : '',
                                item.diff ? h('span', { className: 'dpk-diff-inline' }, ` · 库对照：${diffCounts(item.diff)}`) : null,
                              ),
                              !item.valid ? h('div', { className: 'dpk-errors' }, (item.errors || []).join('；')) : null,
                              item.status === 'overridden' && item.effectivePath
                                ? h('div', { className: 'dpk-row-meta' }, `实际生效副本：${item.effectivePath}`)
                                : null,
                            );
                          }),

                      ...(skillsSurface ? [] : [h('div', { className: 'dpk-section-head dpk-section-gap' },
                        h('h3', { className: 'dpk-subheading' }, '本机插件'),
                        h('span', { className: 'dpk-muted dpk-small' }, '只保存可装回的 DSH bundle 插件快照'),
                      ),
                      filtered.localPlugins.length === 0
                        ? h('div', { className: 'dpk-empty' }, query ? '没有匹配的本机插件。' : '没有读到当前 profile 的已装插件。')
                        : filtered.localPlugins.map((item) => {
                            const state = stateLabel(item.libraryState);
                            const synced = item.libraryState === 'synced';
                            return h(AssetRow, {
                              key: item.localId,
                              title: `${item.name}${item.version ? ` @${item.version}` : ''}`,
                              badges: [
                                badge('插件', 'info'),
                                item.enabled ? badge('已启用', 'ok') : badge('未启用', 'muted'),
                                item.libraryState && item.libraryState !== 'local' ? badge(state[0], state[1]) : null,
                                item.valid ? null : badge('不是可保存的包', 'error'),
                              ],
                              actions: h('button', {
                                type: 'button',
                                className: 'dpk-btn dpk-btn-small',
                                disabled: busy || !connected || !item.valid || synced,
                                onClick: () => askSavePlugin(item),
                                title: !item.valid ? '缺少合法 package.json 或 bundle 标记' : (synced ? '库中已有相同快照' : '预览后保存插件快照'),
                              }, synced ? '已同步' : (item.libraryState === 'different' ? '更新库快照…' : '存入库…')),
                            },
                              item.description ? h('div', { className: 'dpk-row-subtitle' }, item.description) : null,
                              h('div', { className: 'dpk-row-meta' }, item.dir || ''),
                              !item.valid ? h('div', { className: 'dpk-errors' }, (item.errors || []).join('；')) : null,
                              item.source ? h('div', { className: 'dpk-row-meta' }, `来源写法：${item.source}`) : null,
                              item.diff ? h('div', { className: 'dpk-row-meta' }, `库对照：${diffCounts(item.diff)}`) : null,
                            );
                          }),
                      ]),
                    ),
              )
            : null,

          h('div', { className: 'dpk-footnote' },
            'v0.1.0 边界：只手动同步一个私有库；不自动 pull/push，不自动合并，不删除远端条目，不搬工作台配置，不管理多个 profile。',
          ),
        ),
        h(ConfirmModal, {
          modal,
          busy,
          onConfirm: confirmModal,
          onCancel: () => { if (!busy) setModal(null); },
        }),
      );
    }

    /**
     * 设置 → 个人技能：只看本机技能。这里不读个人库、远端或插件状态；
     * 个人库的同步和安装入口留在侧栏「个人库」。
     */
    function PersonalSkillsSection() {
      const workspaces = useWorkspaces();
      const [workspace, setWorkspace] = useState(() => readStored(WORKSPACE_STORAGE_KEY));
      const [data, setData] = useState(null);
      const [loading, setLoading] = useState(true);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const [notice, setNotice] = useState(null);
      const [tab, setTab] = useState('global');
      const [query, setQuery] = useState('');
      const [statusFilter, setStatusFilter] = useState('all');
      const [collapsedGroups, setCollapsedGroups] = useState({});
      const [modal, setModal] = useState(null);
      const [reloadToken, setReloadToken] = useState(0);

      useEffect(() => {
        if (workspace) return;
        const saved = readStored(WORKSPACE_STORAGE_KEY);
        const chosen = workspaces.find((item) => item.path === saved)?.path || workspaces[0]?.path || saved;
        if (chosen) setWorkspace(chosen);
      }, [workspaces]);

      useEffect(() => {
        let stopped = false;
        setLoading(true);
        setError('');
        rpc('local-skills', { workspace: workspace || undefined })
          .then((state) => {
            if (stopped) return;
            setData(state);
            setLoading(false);
          })
          .catch((reason) => {
            if (stopped) return;
            setError(messageOf(reason));
            setLoading(false);
          });
        return () => { stopped = true; };
      }, [workspace, reloadToken]);

      async function refresh() {
        try {
          const state = await rpc('local-skills', { workspace: workspace || undefined });
          setData(state);
          setError('');
          return state;
        } catch (reason) {
          setError(messageOf(reason));
          return null;
        }
      }

      function chooseWorkspace(path) {
        setWorkspace(path);
        storeValue(WORKSPACE_STORAGE_KEY, path);
        setNotice(null);
        setModal(null);
        setTab('global');
        setStatusFilter('all');
        setCollapsedGroups({});
      }

      function ask(config) {
        if (busy) return;
        setModal(config);
      }

      async function confirmModal() {
        const current = modal;
        if (!current || busy) return;
        setBusy(true);
        try {
          const result = await current.run();
          setModal(null);
          const text = typeof current.success === 'function'
            ? current.success(result)
            : (current.success || '操作完成。');
          setNotice({ kind: 'ok', text });
          await refresh();
        } catch (reason) {
          setModal(null);
          setNotice({ kind: 'err', text: messageOf(reason) });
        } finally {
          setBusy(false);
        }
      }

      function askTrash(item) {
        const label = item.name || item.id || basename(item.path);
        ask({
          title: '移入回收站',
          confirmLabel: '移入回收站',
          lines: [
            `技能：${label}`,
            `位置：${item.path}`,
            '只移动这一个技能（目录或单文件）到 DSH 的本地回收站；不会改动个人库或远端。',
            '之后可以在「回收站」恢复，或彻底删除。',
          ],
          run: () => rpc('trash-local-skill', { localId: item.localId, workspace: data.workspace.workspace }),
          success: (result) => `已把技能「${result.name || label}」移入回收站。`,
        });
      }

      function askRestore(entry) {
        ask({
          title: '从回收站恢复',
          confirmLabel: '恢复',
          lines: [
            `技能：${entry.name || '未命名技能'}`,
            `原位置：${entry.originalPath}`,
            '会恢复到原来的位置；如果原位置已经出现同名文件或技能，会停止而不会覆盖。',
          ],
          run: () => rpc('restore-trash-entry', { id: entry.id }),
          success: (result) => `已把技能「${result.name || entry.name}」恢复到原位置。`,
        });
      }

      function askPurge(entry) {
        ask({
          title: '彻底删除回收站条目',
          confirmLabel: '彻底删除',
          lines: [
            `技能：${entry.name || '未命名技能'}`,
            `原位置：${entry.originalPath}`,
            '彻底删除后无法从本工具恢复；只影响回收站里的这一条，不会动个人库或远端。',
          ],
          run: () => rpc('purge-trash-entry', { id: entry.id }),
          success: (result) => `已彻底删除回收站里的技能「${result.name || entry.name}」。`,
        });
      }

      const stats = useMemo(() => {
        const all = data?.localSkills || [];
        const effectiveAvailable = data?.effectiveAvailable !== false;
        return {
          total: all.length,
          effective: effectiveAvailable ? all.filter((item) => item.status === 'effective').length : '—',
          inactive: effectiveAvailable
            ? all.filter((item) => item.status === 'overridden' || item.status === 'not-discovered').length
            : '—',
          invalid: all.filter((item) => item.valid === false).length,
        };
      }, [data]);

      const groups = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        function matches(...parts) {
          if (!keyword) return true;
          return parts.filter(Boolean).join(' ').toLowerCase().includes(keyword);
        }
        function statusMatches(item) {
          if (data?.effectiveAvailable === false) return true;
          return statusFilter === 'all' || item.status === statusFilter;
        }
        const skills = data?.localSkills || [];
        return {
          global: skills.filter((item) => (item.scope === 'global' || item.scope === 'other')
            && statusMatches(item)
            && matches(item.name, item.description, item.origin, item.path, item.projectRoot)),
          project: skills.filter((item) => item.scope === 'project'
            && statusMatches(item)
            && matches(item.name, item.description, item.origin, item.path, item.projectRoot)),
          trash: (data?.trash || []).filter((entry) => matches(
            entry.name, entry.description, entry.origin, entry.originalPath, entry.scope,
          )),
        };
      }, [data, query, statusFilter]);

      if (loading && !data) {
        return h('div', { className: 'dpk-root' },
          h('div', { className: 'dpk-top' },
            h('div', { className: 'dpk-intro' },
              h('div', { className: 'dpk-kicker' }, 'DSH PERSONAL KIT · 0.1.0'),
              h('h2', { className: 'dpk-heading' }, '个人技能'),
            ),
          ),
          h('div', { className: 'dpk-scroll' }, h('div', { className: 'dpk-empty' }, '正在扫描这台电脑上的技能…')),
        );
      }

      if (!data) {
        return h('div', { className: 'dpk-root' },
          h('div', { className: 'dpk-top' },
            h('div', { className: 'dpk-intro' },
              h('div', { className: 'dpk-kicker' }, 'DSH PERSONAL KIT · 0.1.0'),
              h('h2', { className: 'dpk-heading' }, '个人技能'),
            ),
          ),
          h('div', { className: 'dpk-scroll' },
            h('div', { className: 'dpk-notice dpk-notice-err' }, error || '读取本机技能失败。'),
            h('div', { className: 'dpk-actions' },
              h('button', { type: 'button', className: 'dpk-btn dpk-btn-primary', onClick: () => setReloadToken((value) => value + 1) }, '重试'),
            ),
          ),
        );
      }

      const skills = data.localSkills || [];
      const globalTotal = skills.filter((item) => item.scope === 'global' || item.scope === 'other').length;
      const projectTotal = skills.filter((item) => item.scope === 'project').length;
      const workspacePicker = h('div', { className: 'dpk-workspacebar dpk-workspacebar-inline' },
        h('div', { className: 'dpk-workspace-label' }, '当前项目上下文'),
        workspaces.length
          ? h('select', {
              className: 'dpk-select dpk-workspace-select',
              value: workspace,
              onChange: (event) => chooseWorkspace(event.target.value),
              title: '用于确定「项目技能」是哪一个项目的 .dsh/skills 与 .agents/skills',
            },
            workspaces.map((item) => h('option', { key: item.id || item.path, value: item.path },
              `${item.title}${item.path ? ` · ${item.path}` : ''}`,
            )),
          )
          : h('input', {
              className: 'dpk-input dpk-workspace-select',
              type: 'text',
              value: workspace,
              placeholder: '没有发现工作区；可填入当前项目根目录',
              onChange: (event) => setWorkspace(event.target.value),
              onBlur: (event) => { if (event.target.value.trim()) storeValue(WORKSPACE_STORAGE_KEY, event.target.value.trim()); },
              spellCheck: false,
            }),
        h('div', { className: 'dpk-workspace-path', title: data.workspace.projectRoot || '' },
          `项目根：${data.workspace.projectRoot || '（未确定）'}`),
      );

      function skillRow(item) {
        const label = item.name || item.id || basename(item.path);
        const canTrash = Boolean(item.canTrash);
        return h(AssetRow, {
          key: item.localId,
          title: `${label}${item.version ? ` @${item.version}` : ''}`,
          badges: [statusBadge(item)],
          actions: canTrash
            ? h('button', {
                type: 'button',
                className: 'dpk-btn dpk-btn-small',
                disabled: busy,
                onClick: () => askTrash(item),
              }, '移入回收站…')
            : null,
          },
          item.description ? h('div', { className: 'dpk-row-subtitle' }, item.description) : null,
          item.path ? h('div', { className: 'dpk-row-meta' }, item.path) : null,
          item.valid === false ? h('div', { className: 'dpk-errors' }, (item.errors || []).join('；')) : null,
          item.status === 'overridden' && item.effectivePath
            ? h('div', { className: 'dpk-row-meta' }, `实际生效副本：${item.effectivePath}`)
            : null,
        );
      }

      function trashRow(entry) {
        return h(AssetRow, {
          key: entry.id,
          title: entry.name || '未命名技能',
          badges: [
            badge(entry.scope === 'global' ? '全局' : (entry.scope === 'project' ? '项目' : '本地'), 'muted'),
            badge(entry.wasValid ? '有效技能' : '无效技能', entry.wasValid ? 'ok' : 'error'),
          ],
          actions: h('div', { className: 'dpk-inline-actions' },
            h('button', { type: 'button', className: 'dpk-btn dpk-btn-small', disabled: busy, onClick: () => askRestore(entry) }, '恢复'),
            h('button', { type: 'button', className: 'dpk-btn dpk-btn-small', disabled: busy, onClick: () => askPurge(entry) }, '彻底删除…'),
          ),
        },
          entry.description ? h('div', { className: 'dpk-row-subtitle' }, entry.description) : null,
          h('div', { className: 'dpk-row-meta' }, `原位置：${entry.originalPath}`),
          h('div', { className: 'dpk-row-meta' }, `移入时间：${formatTime(Date.parse(entry.deletedAt))}`),
        );
      }

      let list;
      if (tab === 'trash') {
        list = groups.trash.length === 0
          ? h('div', { className: 'dpk-empty' }, query ? '回收站里没有匹配的技能。' : '回收站是空的。')
          : groups.trash.map(trashRow);
      } else {
        const items = tab === 'global' ? groups.global : groups.project;
        const emptyText = tab === 'global' ? '没有发现全局技能。' : '当前项目没有发现项目技能。';
        list = items.length === 0
          ? h('div', { className: 'dpk-empty' }, query ? '没有匹配的技能。' : emptyText)
          : (() => {
              const sourceGroups = new Map();
              for (const item of items) {
                const rootKey = item.rootKey || 'unknown';
                const key = rootKey === 'external' ? `external:${item.origin || ''}` : rootKey;
                if (!sourceGroups.has(key)) {
                  sourceGroups.set(key, {
                    key,
                    rootKey,
                    title: item.origin || '其他来源',
                    path: item.root || '',
                    readOnly: true,
                    items: [],
                  });
                }
                const group = sourceGroups.get(key);
                group.items.push(item);
                if (!item.readOnly) group.readOnly = false;
              }
              const rootOrder = {
                'project-dsh': 0,
                'project-agents': 1,
                'user-dsh': 2,
                'user-agents': 3,
                external: 4,
              };
              return [...sourceGroups.values()]
                .sort((a, b) => (rootOrder[a.rootKey] ?? 9) - (rootOrder[b.rootKey] ?? 9)
                  || a.title.localeCompare(b.title))
                .map((group) => {
                  const collapsed = collapsedGroups[group.key] === true;
                  return h('div', { className: 'dpk-source-group', key: group.key },
                    h('div', { className: 'dpk-source-head' },
                      h('button', {
                        type: 'button',
                        className: 'dpk-group-toggle',
                        'aria-expanded': !collapsed,
                        'aria-label': `${collapsed ? '展开' : '收起'} ${group.title}`,
                        title: collapsed ? '展开来源' : '收起来源',
                        onClick: () => setCollapsedGroups((previous) => ({
                          ...previous,
                          [group.key]: !previous[group.key],
                        })),
                      }, collapsed ? '▸' : '▾'),
                      h('span', { className: 'dpk-source-title' }, group.title),
                      h('span', { className: 'dpk-count' }, group.items.length),
                      group.readOnly ? badge('只读', 'muted') : null,
                      h('span', {
                        className: 'dpk-source-path',
                        title: group.path || group.title,
                      }, group.path || 'DSH 提供'),
                    ),
                    collapsed
                      ? null
                      : h('div', { className: 'dpk-source-body' }, ...group.items.map(skillRow)),
                  );
                });
            })();
      }

      return h('div', { className: 'dpk-root' },
        h('div', { className: 'dpk-top' },
          h('div', { className: 'dpk-intro' },
            h('div', { className: 'dpk-kicker' }, 'DSH PERSONAL KIT · 0.1.0'),
            h('h2', { className: 'dpk-heading' }, '个人技能'),
            h('p', { className: 'dpk-muted' },
              '只管理这台电脑上实际存在的技能。个人库、远端和同步只在侧栏「个人库」里处理。'),
          ),
          h('div', { className: 'dpk-top-actions' },
            h('button', {
              type: 'button',
              className: 'dpk-btn dpk-btn-ghost',
              onClick: () => { refresh(); },
              disabled: busy || loading,
              title: '重新扫描本机技能和回收站；不会读取或修改个人库',
            }, '刷新'),
          ),
        ),
        h('div', { className: 'dpk-scroll' },
          notice
            ? h('div', { className: `dpk-notice dpk-notice-${notice.kind}` },
                h('span', { className: 'dpk-notice-text' }, notice.text),
                h('button', { type: 'button', className: 'dpk-icon-btn', onClick: () => setNotice(null), 'aria-label': '关闭提示' }, '×'),
              )
            : null,
          error ? h('div', { className: 'dpk-notice dpk-notice-err' }, error) : null,
          data.effectiveError ? h('div', { className: 'dpk-notice dpk-notice-warn' }, data.effectiveError) : null,

          h('div', { className: 'dpk-tabs' },
            h('button', { type: 'button', className: `dpk-tab ${tab === 'global' ? 'dpk-tab-active' : ''}`, onClick: () => setTab('global') },
              '全局技能', h('span', { className: 'dpk-count' }, globalTotal)),
            h('button', { type: 'button', className: `dpk-tab ${tab === 'project' ? 'dpk-tab-active' : ''}`, onClick: () => setTab('project') },
              '项目技能', h('span', { className: 'dpk-count' }, projectTotal)),
            h('button', { type: 'button', className: `dpk-tab ${tab === 'trash' ? 'dpk-tab-active' : ''}`, onClick: () => { setTab('trash'); setNotice(null); } },
              '回收站', h('span', { className: 'dpk-count' }, data.trash?.length || 0)),
          ),
          tab === 'project' ? workspacePicker : null,

          h('div', { className: 'dpk-stats', 'aria-label': '本机技能概览' },
            h('div', { className: 'dpk-stat' },
              h('div', { className: 'dpk-stat-value' }, stats.total),
              h('div', { className: 'dpk-stat-label' }, '本机技能'),
            ),
            h('div', { className: 'dpk-stat' },
              h('div', { className: 'dpk-stat-value' }, stats.effective),
              h('div', { className: 'dpk-stat-label' }, 'DSH 生效中'),
            ),
            h('div', { className: 'dpk-stat' },
              h('div', { className: 'dpk-stat-value' }, stats.inactive),
              h('div', { className: 'dpk-stat-label' }, '被覆盖 / 未识别'),
            ),
            h('div', { className: `dpk-stat${stats.invalid ? ' dpk-stat-warn' : ''}` },
              h('div', { className: 'dpk-stat-value' }, stats.invalid),
              h('div', { className: 'dpk-stat-label' }, '诊断异常'),
            ),
          ),

          h('div', { className: 'dpk-toolbar' },
            tab !== 'trash'
              ? h('select', {
                  className: 'dpk-select dpk-status-select',
                  value: statusFilter,
                  'aria-label': '按 DSH 生效状态筛选',
                  disabled: data.effectiveAvailable === false,
                  title: data.effectiveAvailable === false
                    ? 'DSH 技能快照不可用，无法按生效状态筛选'
                    : '按 DSH 当前生效快照筛选',
                  onChange: (event) => setStatusFilter(event.target.value),
                },
                h('option', { value: 'all' }, '全部状态'),
                h('option', { value: 'effective' }, 'DSH 生效中'),
                h('option', { value: 'overridden' }, '被优先级覆盖'),
                h('option', { value: 'not-discovered' }, 'DSH 未识别'),
                h('option', { value: 'invalid' }, '无效'),
              )
              : null,
            h('input', {
              className: 'dpk-input dpk-search',
              type: 'search',
              value: query,
              placeholder: '按名称、描述或路径筛选…',
              onChange: (event) => setQuery(event.target.value),
            }),
          ),

          h('div', { className: 'dpk-stack' },
            tab === 'trash'
              ? h('div', { className: 'dpk-section-head' },
                  h('h3', { className: 'dpk-subheading' }, '回收站'),
                  h('span', { className: 'dpk-muted dpk-small' }, '只在本机；恢复时不会覆盖原位置已有的同名技能'),
                )
              : null,
            list,
          ),

          h('div', { className: 'dpk-footnote' },
            '个人技能只看本机文件；个人库的拉取、保存、安装和远端同步不在这里。',
          ),
        ),
        h(ConfirmModal, {
          modal,
          busy,
          onConfirm: confirmModal,
          onCancel: () => { if (!busy) setModal(null); },
        }),
      );
    }

    function PersonalKitGlyph({ size = 18 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M5 4.5h10.5a2 2 0 0 1 2 2V19H7a2 2 0 0 1-2-2V4.5Z', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round' }),
        h('path', { d: 'M5 18.5a2 2 0 0 1 2-2h10.5', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
        h('path', { d: 'M9 8.5h5M9 11.5h3.5', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
      );
    }

    const CSS = `
      .dpk-root { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); display:flex; flex-direction:column; min-height:0; height:100%; font-size:13px; line-height:1.55; }
      .dpk-top { padding:14px 14px 8px; display:flex; gap:10px; align-items:flex-start; justify-content:space-between; }
      .dpk-kicker { color:var(--dsw-alias-brand-primary); font-size:10px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; margin-bottom:2px; }
      .dpk-heading { margin:0; font-size:18px; line-height:1.3; font-weight:650; }
      .dpk-subheading { margin:0; font-size:14px; line-height:1.4; font-weight:650; }
      .dpk-muted { color:var(--dsw-alias-label-secondary); }
      .dpk-small { font-size:11px; }
      .dpk-intro p { margin:5px 0 0; max-width:64ch; }
      .dpk-top-actions, .dpk-inline-actions { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
      .dpk-workspacebar { margin:0 14px; padding:8px 10px; border:1px solid var(--dsw-alias-border-l1); border-radius:10px; background:var(--dsw-alias-bg-layer-1); display:flex; flex-wrap:wrap; gap:6px 10px; align-items:center; }
      .dpk-workspace-label { font-size:11px; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
      .dpk-workspace-select { flex:1; min-width:180px; }
      .dpk-workspace-path { flex-basis:100%; font-size:11px; color:var(--dsw-alias-label-tertiary); overflow-wrap:anywhere; }
      .dpk-workspacebar-inline { margin:10px 0 0; }
      .dpk-scroll { flex:1; min-height:0; overflow:auto; padding:12px 14px 18px; }
      .dpk-stack { display:flex; flex-direction:column; gap:8px; }
      .dpk-card { border:1px solid var(--dsw-alias-border-l1); border-radius:12px; padding:12px; background:var(--dsw-alias-bg-layer-1); }
      .dpk-card-title-row { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
      .dpk-onboarding { border-color:var(--dsw-alias-border-l2); }
      .dpk-onboarding p { margin:6px 0 8px; }
      .dpk-segments { display:flex; gap:4px; flex-wrap:wrap; margin:8px 0 10px; }
      .dpk-segments-small { margin:0; }
      .dpk-segment { border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); padding:5px 9px; border-radius:8px; cursor:pointer; font:inherit; font-size:12px; }
      .dpk-segment:hover { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
      .dpk-segment-active { background:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); color:var(--dsw-alias-brand-primary-invert); }
      .dpk-form { display:flex; flex-direction:column; gap:8px; }
      .dpk-field { display:flex; flex-direction:column; gap:3px; }
      .dpk-field-label { font-size:11px; color:var(--dsw-alias-label-secondary); }
      .dpk-input, .dpk-select { width:100%; box-sizing:border-box; border:1px solid var(--dsw-alias-border-l2); border-radius:8px; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); padding:6px 8px; font:inherit; font-size:12px; outline:none; }
      .dpk-input:focus, .dpk-select:focus { border-color:var(--dsw-alias-brand-primary); box-shadow:0 0 0 2px var(--dsw-alias-brand-primary-tertiary, transparent); }
      .dpk-input::placeholder { color:var(--dsw-alias-label-tertiary); }
      .dpk-note { font-size:11px; color:var(--dsw-alias-label-secondary); margin:0; }
      .dpk-note-warn { color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); background:var(--dsw-alias-state-warn-tertiary); padding:6px 8px; border-radius:8px; margin:7px 0; }
      .dpk-form-actions { display:flex; justify-content:flex-end; gap:6px; margin-top:2px; }
      .dpk-help { margin-top:10px; font-size:11px; color:var(--dsw-alias-label-secondary); }
      .dpk-help summary { cursor:pointer; }
      .dpk-steps { margin:6px 0 0; padding-left:18px; }
      .dpk-steps li { margin:3px 0; }
      .dpk-btn { border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); padding:5px 9px; border-radius:8px; cursor:pointer; font:inherit; font-size:12px; line-height:1.35; white-space:nowrap; }
      .dpk-btn:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); }
      .dpk-btn:disabled { opacity:.45; cursor:default; }
      .dpk-btn-primary { background:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); color:var(--dsw-alias-brand-primary-invert); }
      .dpk-btn-primary:hover:not(:disabled) { filter:brightness(1.06); background:var(--dsw-alias-brand-primary); }
      .dpk-btn-ghost { background:transparent; }
      .dpk-btn-small { padding:4px 8px; font-size:11px; }
      .dpk-icon-btn { border:0; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; font:inherit; font-size:16px; line-height:1; padding:2px 5px; border-radius:5px; }
      .dpk-icon-btn:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
      .dpk-icon-btn:disabled { opacity:.45; cursor:default; }
      .dpk-path { font-size:11px; color:var(--dsw-alias-label-tertiary); overflow-wrap:anywhere; margin-top:6px; font-family:ui-monospace, SFMono-Regular, Consolas, monospace; }
      .dpk-statusbar { display:flex; flex-wrap:wrap; gap:5px; margin:8px 0 2px; }
      .dpk-status-pill { font-size:11px; padding:2px 6px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }
      .dpk-repo-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-top:8px; }
      .dpk-inline-form { margin-top:10px; padding-top:10px; border-top:1px dashed var(--dsw-alias-border-l1); display:flex; flex-wrap:wrap; gap:8px; align-items:flex-end; }
      .dpk-grow { flex:1; min-width:200px; }
      .dpk-help-inline { flex-basis:100%; font-size:11px; color:var(--dsw-alias-label-secondary); }
      .dpk-tabs { display:flex; gap:2px; padding:3px; border:1px solid var(--dsw-alias-border-l1); border-radius:10px; margin-top:12px; background:var(--dsw-alias-bg-layer-1); }
      .dpk-tab { flex:1; min-width:0; display:inline-flex; align-items:center; justify-content:center; gap:4px; background:transparent; border:0; color:var(--dsw-alias-label-secondary); padding:6px 8px; font:inherit; font-size:12px; cursor:pointer; border-radius:7px; white-space:nowrap; }
      .dpk-tab:hover { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
      .dpk-tab-active { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-base); box-shadow:0 0 0 1px var(--dsw-alias-border-l2); font-weight:600; }
      .dpk-tab .dpk-count { margin-left:0; }
      .dpk-count { display:inline-block; margin-left:4px; min-width:16px; padding:0 4px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); font-size:10px; text-align:center; color:var(--dsw-alias-label-secondary); }
      .dpk-stats { display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); margin:10px 0 0; border:1px solid var(--dsw-alias-border-l1); border-radius:10px; overflow:hidden; background:var(--dsw-alias-bg-layer-1); }
      .dpk-stat { min-width:0; padding:7px 10px; }
      .dpk-stat + .dpk-stat { border-left:1px solid var(--dsw-alias-border-l1); }
      .dpk-stat-value { font-size:16px; line-height:1.25; font-weight:650; font-variant-numeric:tabular-nums; }
      .dpk-stat-label { margin-top:1px; font-size:10px; color:var(--dsw-alias-label-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .dpk-stat-warn .dpk-stat-value { color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
      .dpk-toolbar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin:10px 0 12px; }
      .dpk-status-select { flex:0 0 auto; width:auto; min-width:106px; max-width:170px; }
      .dpk-search { flex:1; min-width:150px; }
      .dpk-target { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
      .dpk-target-label { font-size:11px; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
      .dpk-section-head { display:flex; align-items:baseline; gap:8px; flex-wrap:wrap; margin-top:2px; }
      .dpk-section-gap { margin-top:14px; }
      .dpk-row { border:1px solid var(--dsw-alias-border-l1); border-radius:10px; background:var(--dsw-alias-bg-base); padding:9px 10px; display:flex; gap:10px; align-items:flex-start; justify-content:space-between; }
      .dpk-row:hover { border-color:var(--dsw-alias-border-l2); }
      .dpk-row-main { min-width:0; flex:1; }
      .dpk-row-title { font-weight:600; font-size:12px; overflow-wrap:anywhere; }
      .dpk-row-badges { display:flex; gap:4px; flex-wrap:wrap; margin-top:3px; }
      .dpk-chip { display:inline-block; padding:1px 5px; border-radius:999px; font-size:10px; line-height:1.5; white-space:nowrap; border:1px solid transparent; }
      .dpk-chip-muted { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); }
      .dpk-chip-ok { background:var(--dsw-alias-state-success-tertiary); color:var(--dsw-alias-state-success-primary); }
      .dpk-chip-info { background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-state-business-primary); }
      .dpk-chip-warn { background:var(--dsw-alias-state-warn-tertiary); color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
      .dpk-chip-error { background:var(--dsw-alias-state-error-tertiary); color:var(--dsw-alias-state-error-primary); }
      .dpk-row-subtitle { margin-top:4px; color:var(--dsw-alias-label-secondary); font-size:11px; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
      .dpk-row-meta { margin-top:4px; color:var(--dsw-alias-label-tertiary); font-size:10px; overflow-wrap:anywhere; }
      .dpk-diff-inline { color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
      .dpk-errors { margin-top:4px; color:var(--dsw-alias-state-error-primary); font-size:10px; overflow-wrap:anywhere; }
      .dpk-row-actions { display:flex; align-items:flex-start; flex-shrink:0; }
      .dpk-source-group { border:1px solid var(--dsw-alias-border-l1); border-radius:10px; overflow:hidden; background:var(--dsw-alias-bg-layer-1); }
      .dpk-source-head { display:flex; align-items:center; gap:6px; padding:7px 9px; min-width:0; }
      .dpk-group-toggle { border:0; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; font:inherit; font-size:12px; line-height:1; padding:2px 4px; border-radius:5px; flex:0 0 auto; }
      .dpk-group-toggle:hover { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
      .dpk-source-title { font-weight:600; font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0; }
      .dpk-source-head .dpk-count { margin-left:0; flex:0 0 auto; }
      .dpk-source-path { flex:1; min-width:70px; text-align:right; font-size:10px; color:var(--dsw-alias-label-tertiary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .dpk-source-body { border-top:1px solid var(--dsw-alias-border-l1); }
      .dpk-source-body .dpk-row { border:0; border-radius:0; background:transparent; padding:9px 10px; }
      .dpk-source-body .dpk-row + .dpk-row { border-top:1px solid var(--dsw-alias-border-l1); }
      .dpk-source-body .dpk-row:hover { background:var(--dsw-alias-bg-layer-2); border-color:transparent; }
      .dpk-empty { color:var(--dsw-alias-label-secondary); font-size:12px; padding:14px 10px; text-align:center; border:1px dashed var(--dsw-alias-border-l1); border-radius:10px; }
      .dpk-notice { display:flex; gap:8px; align-items:flex-start; padding:7px 9px; border-radius:8px; margin:0 0 8px; font-size:12px; overflow-wrap:anywhere; }
      .dpk-notice-ok { background:var(--dsw-alias-state-success-tertiary); color:var(--dsw-alias-state-success-primary); }
      .dpk-notice-err { background:var(--dsw-alias-state-error-tertiary); color:var(--dsw-alias-state-error-primary); }
      .dpk-notice-warn { background:var(--dsw-alias-state-warn-tertiary); color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
      .dpk-notice-text { flex:1; white-space:pre-wrap; }
      .dpk-backdrop { position:fixed; inset:0; z-index:20000; background:rgba(0,0,0,.48); display:flex; align-items:center; justify-content:center; padding:20px; box-sizing:border-box; }
      .dpk-modal { width:min(520px, 100%); max-height:84vh; overflow:auto; border:1px solid var(--dsw-alias-border-l2); border-radius:14px; background:var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-2)); color:var(--dsw-alias-label-primary); box-shadow:0 18px 60px rgba(0,0,0,.35); padding:14px; box-sizing:border-box; }
      .dpk-modal-head { display:flex; justify-content:space-between; align-items:center; gap:10px; }
      .dpk-modal-body { margin:9px 0 12px; display:flex; flex-direction:column; gap:5px; }
      .dpk-modal-line { font-size:12px; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; white-space:pre-wrap; }
      .dpk-modal-actions { display:flex; justify-content:flex-end; gap:6px; }
      .dpk-footnote { margin-top:16px; font-size:10px; color:var(--dsw-alias-label-tertiary); line-height:1.5; }
      @media (max-width:620px) {
        .dpk-row { flex-direction:column; }
        .dpk-row-actions { align-self:flex-end; }
        .dpk-top { flex-wrap:wrap; }
        .dpk-stats { grid-template-columns:repeat(2, minmax(0, 1fr)); }
        .dpk-stat:nth-child(3) { border-left:0; }
        .dpk-stat:nth-child(n+3) { border-top:1px solid var(--dsw-alias-border-l1); }
        .dpk-source-path { display:none; }
        .dpk-tab { padding:6px 4px; font-size:11px; }
      }
    `;

    function PersonalKitPanelRoot() {
      return h(PersonalKitSection, { surface: 'library' });
    }

    function PersonalKitSettingsRoot() {
      return h(PersonalSkillsSection);
    }

    return {
      name: 'dsh-personal-kit',
      inject: ['slots'],
      apply(ctx) {
        if (typeof document !== 'undefined') {
          ctx.effect(() => {
            let style = document.getElementById('dsh-personal-kit-style');
            if (!style) {
              style = document.createElement('style');
              style.id = 'dsh-personal-kit-style';
              document.head.appendChild(style);
            }
            style.textContent = CSS;
            return () => { try { style.remove(); } catch { /* ignore */ } };
          }, 'dsh-personal-kit: styles');
        }

        try {
          if (typeof ctx.inject === 'function') {
            ctx.inject(['workspaces'], (scope) => {
              const list = scope?.workspaces?.list;
              if (list && typeof list.getSnapshot === 'function') {
                workspacesStore = list;
                notifyWorkspaceListeners();
              }
            });
          }
        } catch { /* the panel still has a manual project path field */ }

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
        }, PersonalKitPanelRoot));

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 24,
          label: '个人库',
        }, PersonalKitGlyph));

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'dsh-personal-kit',
          order: 46,
          label: '个人技能',
          icon: 'skill',
        }, PersonalKitSettingsRoot));
      },
    };
  },
});
