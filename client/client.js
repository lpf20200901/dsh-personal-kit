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
    // 与其它四个插件相同的「插件信息」卡数据；version 必须与 package.json 一致。
    const PLUGIN_INFO = {
      name: 'dsh-personal-kit',
      version: '1.0.0',
      github: 'lpf20200901/dsh-personal-kit',
      slogan: '私有 Git 管好你的技能与插件快照 · 欢迎 Star ⭐',
    };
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

    function compareVersions(left, right) {
      function parse(value) {
        const text = String(value ?? '').trim().replace(/^v/iu, '').split('+')[0];
        const dash = text.indexOf('-');
        const core = (dash >= 0 ? text.slice(0, dash) : text).split('.').map((part) => {
          const number = Number.parseInt(part, 10);
          return Number.isFinite(number) ? number : 0;
        });
        const pre = dash >= 0 ? text.slice(dash + 1).split('.') : [];
        return { core, pre };
      }
      const a = parse(left);
      const b = parse(right);
      for (let i = 0; i < 3; i += 1) {
        const x = a.core[i] || 0;
        const y = b.core[i] || 0;
        if (x !== y) return x < y ? -1 : 1;
      }
      if (!a.pre.length && b.pre.length) return 1;
      if (a.pre.length && !b.pre.length) return -1;
      for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i += 1) {
        const x = a.pre[i];
        const y = b.pre[i];
        if (x === undefined) return -1;
        if (y === undefined) return 1;
        if (x === y) continue;
        const nx = /^\d+$/u.test(x) ? Number(x) : null;
        const ny = /^\d+$/u.test(y) ? Number(y) : null;
        if (nx !== null && ny !== null) return nx < ny ? -1 : 1;
        return x < y ? -1 : 1;
      }
      return 0;
    }

    function catalogState(state) {
      const names = {
        synced: ['已同步', 'ok'],
        'library-only': ['可安装', 'info'],
        'local-only': ['可入库', 'muted'],
        different: ['有差异', 'warn'],
        upgrade: ['可升级', 'warn'],
        outdated: ['库版本较旧', 'warn'],
        invalid: ['无效', 'error'],
      };
      return names[state] || stateLabel(state);
    }

    function catalogBucket(state) {
      if (state === 'synced') return 'synced';
      if (state === 'library-only') return 'available';
      if (state === 'local-only') return 'local';
      if (state === 'invalid') return 'invalid';
      return 'different';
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

    function skillPluginName(item) {
      const source = String(item?.effectiveSource || '');
      if (source.startsWith('plugin-')) return source.slice(7);
      const file = String(item?.effectivePath || item?.path || '').replace(/\\/gu, '/');
      const match = file.match(/\/node_modules\/((?:@[^/]+\/)?[^/]+)\//u);
      return match ? match[1] : '';
    }

    function skillSourceText(item) {
      const plugin = skillPluginName(item);
      if (plugin) return `来自插件：${plugin}`;
      if (item?.effectiveSource === 'bundled') return '来源：DSH 内置（bundled）';
      if (item?.effectiveSource === 'runtime') return '来源：DSH 运行时';
      if (item?.origin) return `来源：${item.origin}`;
      return '';
    }

    function lineDiff(before, after) {
      const a = String(before ?? '').replace(/\r\n?/gu, '\n').split('\n');
      const b = String(after ?? '').replace(/\r\n?/gu, '\n').split('\n');
      if (a.length > 900 || b.length > 900) return null;
      const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
      for (let i = a.length - 1; i >= 0; i -= 1) {
        for (let j = b.length - 1; j >= 0; j -= 1) {
          table[i][j] = a[i] === b[j]
            ? table[i + 1][j + 1] + 1
            : Math.max(table[i + 1][j], table[i][j + 1]);
        }
      }
      const rows = [];
      let i = 0;
      let j = 0;
      while (i < a.length && j < b.length) {
        if (a[i] === b[j]) {
          rows.push({ kind: 'same', text: a[i] });
          i += 1;
          j += 1;
        } else if (table[i + 1][j] >= table[i][j + 1]) {
          rows.push({ kind: 'removed', text: a[i] });
          i += 1;
        } else {
          rows.push({ kind: 'added', text: b[j] });
          j += 1;
        }
      }
      while (i < a.length) {
        rows.push({ kind: 'removed', text: a[i] });
        i += 1;
      }
      while (j < b.length) {
        rows.push({ kind: 'added', text: b[j] });
        j += 1;
      }
      return rows;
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
        h('div', { className: 'dpk-kicker' }, 'DSH PERSONAL KIT · 1.0.0'),
        h('h2', { className: 'dpk-heading' }, skillsSurface ? '个人技能' : '个人库'),
        h('p', { className: 'dpk-muted' },
          skillsSurface
            ? '查看本机技能的生效状态、来源与无效原因；把可管理的技能存回你的个人库。'
            : '你的私有 Git 目录里的技能与插件快照，与本机已装资产合在一起看：缺的安装，有的同步，有差异的逐条处理。'),
      );
    }

    function pluginInfoCard() {
      const repo = 'https://github.com/' + PLUGIN_INFO.github;
      const row = (key, label, value, href, title) => h('a', {
        key, className: 'dpk-info-row', href, target: '_blank', rel: 'noreferrer', title: title || '',
      }, [
        h('span', { key: 'l', className: 'dpk-info-label' }, label),
        h('span', { key: 'v', className: 'dpk-info-value' }, value),
      ]);
      return h('div', { key: 'plugin-info', className: 'dpk-info' },
        h('div', { className: 'dpk-info-head' },
          h('span', { className: 'dpk-info-title' }, '插件信息'),
          h('a', {
            className: 'dpk-info-slogan', href: repo, target: '_blank', rel: 'noreferrer',
          }, PLUGIN_INFO.slogan),
        ),
        row('name', '插件', `${PLUGIN_INFO.name} (v${PLUGIN_INFO.version})`, `${repo}#readme`, '到 GitHub 看这个插件'),
        row('gh', 'GitHub', PLUGIN_INFO.github, repo, PLUGIN_INFO.github),
        h('div', { className: 'dpk-info-desc' },
          '一个私有 Git 仓库，集中管理个人技能与插件快照；安装到本机时仍由你逐条确认。'),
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
          'v1.0.0 只用 Git，不需要 GitHub API、插件内令牌或云服务；能否访问私有仓库由本机 Git 凭据决定。'),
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

    function BatchInstallModal({ batch, busy, onClose, onToggle, onToggleAll, onConfirm }) {
      if (!batch) return null;
      const selected = new Set(batch.selected || []);
      const allSelected = batch.candidates.length > 0 && selected.size === batch.candidates.length;
      return h('div', {
        className: 'dpk-backdrop',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': batch.title,
        onMouseDown: (event) => { if (event.target === event.currentTarget && !busy) onClose(); },
      },
        h('div', { className: 'dpk-modal dpk-modal-wide dpk-batch-modal' },
          h('div', { className: 'dpk-modal-head' },
            h('h3', { className: 'dpk-subheading' }, batch.title),
            h('button', {
              type: 'button',
              className: 'dpk-icon-btn',
              'aria-label': '关闭',
              disabled: busy,
              onClick: onClose,
            }, '×'),
          ),
          h('div', { className: 'dpk-modal-body' },
            h('div', { className: 'dpk-modal-line' }, batch.note),
            h('label', { className: 'dpk-batch-checkall' },
              h('input', {
                type: 'checkbox',
                checked: allSelected,
                disabled: busy,
                onChange: onToggleAll,
              }),
              h('span', null, `全选（${batch.candidates.length}）`),
            ),
            h('div', { className: 'dpk-batch-list' },
              batch.candidates.map((entry) => h('label', { key: entry.key, className: 'dpk-batch-row' },
                h('input', {
                  type: 'checkbox',
                  checked: selected.has(entry.key),
                  disabled: busy,
                  onChange: () => onToggle(entry.key),
                  'aria-label': `选择 ${entry.name}`,
                }),
                h('span', { className: 'dpk-batch-copy' },
                  h('span', { className: 'dpk-batch-name' }, `${entry.name}${entry.version ? ` @${entry.version}` : ''}`),
                  entry.description ? h('span', { className: 'dpk-batch-desc' }, entry.description) : null,
                ),
              )),
            ),
          ),
          h('div', { className: 'dpk-modal-actions' },
            h('button', { type: 'button', className: 'dpk-btn dpk-btn-ghost', disabled: busy, onClick: onClose }, '取消'),
            h('button', {
              type: 'button',
              className: 'dpk-btn dpk-btn-primary',
              disabled: busy || selected.size === 0,
              onClick: onConfirm,
            }, busy ? '处理中…' : `安装所选（${selected.size}）`),
          ),
        ),
      );
    }

    function fileSizeText(bytes) {
      const n = Number(bytes || 0);
      if (!Number.isFinite(n) || n < 0) return '';
      if (n < 1024) return `${n} B`;
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
      return `${(n / 1024 / 1024).toFixed(1)} MB`;
    }

    function invocationNotice(name, invocation) {
      const model = Boolean(invocation?.modelInvocable);
      const user = Boolean(invocation?.userInvocable);
      if (model && user) return `已启用技能「${name}」。`;
      if (!model && !user) return `已停用技能「${name}」；技能文件仍在原位置。`;
      return `「${name}」现在是部分启用：模型${model ? '可' : '不可'}自动调用，/ 命令${user ? '可' : '不可'}用。`;
    }

    function InvocationSwitch({ checked, label, title, disabled, onClick }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': Boolean(checked),
        'aria-label': title,
        title,
        disabled,
        onClick,
        className: `dpk-switch ${checked ? 'dpk-switch-on' : ''}`,
      },
        h('span', { className: 'dpk-switch-track' }, h('span', { className: 'dpk-switch-thumb' })),
        label ? h('span', { className: 'dpk-switch-label' }, label) : null,
      );
    }

    function SkillDetailModal({ detail, busy, onClose, onToggle, onTrash }) {
      if (!detail) return null;
      const item = detail.item;
      const inv = item.invocation || { modelInvocable: true, userInvocable: true };
      const canEdit = Boolean(item.canEdit) && !detail.loading && !detail.error;
      const loadedPresets = Array.isArray(item.loadedPresets) ? item.loadedPresets : [];
      return h('div', {
        className: 'dpk-backdrop',
        role: 'dialog',
        'aria-modal': 'true',
        onMouseDown: (event) => { if (event.target === event.currentTarget && !busy) onClose(); },
      },
        h('div', { className: 'dpk-modal dpk-modal-wide' },
          h('div', { className: 'dpk-modal-head' },
            h('div', { className: 'dpk-detail-heading' },
              h('h3', { className: 'dpk-subheading' }, item.name || item.id || '未命名技能'),
              h('div', { className: 'dpk-row-badges' },
                badge(item.scope === 'project' ? '当前项目' : (item.scope === 'global' ? '全局' : '其他来源'), 'muted'),
                statusBadge(item),
                item.readOnly ? badge('只读', 'muted') : null,
                item.valid === false ? badge('诊断异常', 'error') : null,
              ),
            ),
            h('button', {
              type: 'button',
              className: 'dpk-icon-btn',
              'aria-label': '关闭详情',
              disabled: busy,
              onClick: onClose,
            }, '×'),
          ),
          h('div', { className: 'dpk-modal-body' },
            detail.error ? h('div', { className: 'dpk-notice dpk-notice-err' }, detail.error) : null,
            item.path ? h('div', { className: 'dpk-detail-path' }, item.path) : null,
            detail.loading
              ? h('div', { className: 'dpk-empty' }, '正在读取 SKILL.md…')
              : null,
            !detail.loading && item.detailError
              ? h('div', { className: 'dpk-notice dpk-notice-warn' }, item.detailError)
              : null,
            !detail.loading && !item.detailError
              ? h('div', { className: 'dpk-detail-meta' },
                  `SKILL.md · ${fileSizeText(item.bytes)}${item.modifiedAt ? ` · 最后修改 ${formatTime(item.modifiedAt)}` : ''}`)
              : null,
            item.valid === false
              ? h('div', { className: 'dpk-errors' }, (item.errors || []).join('；'))
              : null,

            h('div', { className: 'dpk-detail-section' },
              h('div', { className: 'dpk-detail-section-title' }, '调用权限'),
              h('p', { className: 'dpk-note' },
                '只改 SKILL.md 里的调用开关，不删除文件，也不改正文。改动前会备份原文件。'),
              h('div', { className: 'dpk-detail-switch-row' },
                h('div', { className: 'dpk-detail-switch-copy' },
                  h('div', { className: 'dpk-detail-switch-title' }, '模型自动调用'),
                  h('div', { className: 'dpk-note' }, '允许模型根据描述主动加载这个技能'),
                ),
                h(InvocationSwitch, {
                  checked: inv.modelInvocable,
                  label: inv.modelInvocable ? '开' : '关',
                  title: inv.modelInvocable ? '关闭模型自动调用' : '开启模型自动调用',
                  disabled: busy || !canEdit,
                  onClick: () => onToggle({ modelInvocable: !inv.modelInvocable }),
                }),
              ),
              h('div', { className: 'dpk-detail-switch-row' },
                h('div', { className: 'dpk-detail-switch-copy' },
                  h('div', { className: 'dpk-detail-switch-title' }, '/ 命令可用'),
                  h('div', { className: 'dpk-note' }, '允许在输入框里用 /技能名 主动调用'),
                ),
                h(InvocationSwitch, {
                  checked: inv.userInvocable,
                  label: inv.userInvocable ? '开' : '关',
                  title: inv.userInvocable ? '关闭 / 命令调用' : '开启 / 命令调用',
                  disabled: busy || !canEdit,
                  onClick: () => onToggle({ userInvocable: !inv.userInvocable }),
                }),
              ),
              !canEdit
                ? h('div', { className: 'dpk-note dpk-detail-readonly' },
                    item.valid === false ? '这个技能文件无效，先修复后才能修改调用权限。' : '这是只读来源，不能在个人技能里修改调用权限。')
                : null,
            ),

            loadedPresets.length
              ? h('div', { className: 'dpk-detail-presets' }, `已在 ${loadedPresets.length} 个预设中加载：${loadedPresets.join('、')}`)
              : null,

            !detail.loading && item.content
              ? h('div', { className: 'dpk-detail-section' },
                  h('div', { className: 'dpk-detail-section-title' }, 'SKILL.md'),
                  h('pre', { className: 'dpk-skill-code' }, item.content),
                )
              : null,
          ),
          h('div', { className: 'dpk-modal-actions dpk-detail-actions' },
            item.canTrash && !detail.loading
              ? h('button', {
                  type: 'button',
                  className: 'dpk-btn dpk-btn-small',
                  disabled: busy,
                  onClick: () => onTrash(item),
                }, '移入回收站…')
              : null,
            h('button', {
              type: 'button',
              className: 'dpk-btn dpk-btn-small',
              disabled: busy,
              onClick: onClose,
            }, '关闭'),
          ),
        ),
      );
    }

    function LibraryDetailModal({ state, onClose }) {
      if (!state) return null;
      const { entry, loading, error, detail } = state;
      const kind = entry.kind || detail?.kind || 'skill';
      const isPlugin = kind === 'plugin';
      const asset = detail?.asset || entry.asset || null;
      const local = detail?.local || entry.local || null;
      const libraryText = typeof detail?.content === 'string' ? detail.content : '';
      const localText = typeof detail?.localContent === 'string' ? detail.localContent : '';
      const diff = detail?.diff || asset?.localDiff || null;
      const fileEntries = Array.isArray(asset?.files) ? asset.files : [];
      const fileNames = fileEntries.map((file) => (typeof file === 'string' ? file : file?.path)).filter(Boolean);
      const badges = [badge(isPlugin ? '插件' : '技能', isPlugin ? 'plugin' : 'skill'), badge('只读', 'muted')];
      if (entry.state) {
        const stateInfo = isPlugin && entry.state === 'synced' ? ['已安装', 'ok'] : catalogState(entry.state);
        badges.push(badge(stateInfo[0], stateInfo[1]));
      }
      if (!isPlugin && local?.status && local.valid !== false) badges.push(statusBadge(local));
      if (isPlugin && local && local.enabled !== undefined) {
        badges.push(badge(local.enabled ? '已启用' : '未启用', local.enabled ? 'ok' : 'muted'));
      }
      if (isPlugin) {
        if (asset?.version) badges.push(badge(`库 @${asset.version}`, 'info'));
        if (local?.version) badges.push(badge(`本机 @${local.version}`, 'muted'));
      }
      const added = Array.isArray(diff?.added) ? diff.added : [];
      const removed = Array.isArray(diff?.removed) ? diff.removed : [];
      const changed = Array.isArray(diff?.changed) ? diff.changed : [];
      const changeRows = [
        ...added.map((file) => h('div', { key: `a:${file}`, className: 'dpk-diff-file dpk-diff-file-add' }, `+ ${file}`)),
        ...removed.map((file) => h('div', { key: `r:${file}`, className: 'dpk-diff-file dpk-diff-file-del' }, `− ${file}`)),
        ...changed.map((file) => h('div', { key: `c:${file}`, className: 'dpk-diff-file dpk-diff-file-change' }, `~ ${file}`)),
      ];
      const textsDiffer = Boolean(libraryText && localText && libraryText !== localText);
      const lineRows = !isPlugin && textsDiffer
        ? lineDiff(localText, libraryText)
        : null;

      let versionBlock = null;
      if (isPlugin && (asset || local)) {
        const assetVersion = asset?.version || '—';
        const localVersion = local?.version || '—';
        let summary;
        let tone = 'dpk-version-same';
        if (asset && local) {
          const cmp = compareVersions(asset.version, local.version);
          if (cmp > 0) {
            summary = `个人库较新：本机 @${localVersion} → 个人库 @${assetVersion}`;
            tone = 'dpk-version-newer';
          } else if (cmp < 0) {
            summary = `本机较新：个人库 @${assetVersion} → 本机 @${localVersion}`;
            tone = 'dpk-version-local';
          } else {
            summary = entry.state === 'synced'
              ? `版本一致：@${assetVersion}，快照内容也一致。`
              : `版本一致：@${assetVersion}，但两边快照内容不同。`;
          }
        } else if (asset) {
          summary = `本机未安装；个人库版本 @${assetVersion}。`;
        } else {
          summary = `个人库尚无此插件；本机版本 @${localVersion}。`;
        }
        versionBlock = h('div', { className: 'dpk-detail-section' },
          h('div', { className: 'dpk-detail-section-title' }, '版本比较'),
          h('div', { className: `dpk-version-box ${tone}` }, summary),
          asset && local && entry.state === 'different'
            ? h('div', { className: 'dpk-note' }, '版本号不同时以较新的版本为准；版本号相同时则比较快照文件。')
            : null,
        );
      }

      const basic = h('div', { className: 'dpk-detail-section' },
        h('div', { className: 'dpk-detail-section-title' }, isPlugin ? '插件信息' : '技能信息'),
        (entry.description || asset?.description || local?.description)
          ? h('p', { className: 'dpk-note dpk-detail-description' }, entry.description || asset?.description || local?.description)
          : null,
        !isPlugin && (asset?.whenToUse || local?.whenToUse)
          ? h('div', { className: 'dpk-detail-meta' }, `适用时机：${asset?.whenToUse || local?.whenToUse}`)
          : null,
        asset?.libraryPath ? h('div', { className: 'dpk-detail-meta' }, `个人库路径：${asset.libraryPath}`) : null,
        local?.path || local?.dir
          ? h('div', { className: 'dpk-detail-meta' }, `本机路径：${local.path || local.dir}`)
          : null,
        !isPlugin && local ? h('div', { className: 'dpk-detail-meta' }, skillSourceText(local)) : null,
        !isPlugin && local?.effectivePath && local.status === 'overridden'
          ? h('div', { className: 'dpk-detail-meta' }, `实际生效副本：${local.effectivePath}`)
          : null,
        isPlugin && local?.source ? h('div', { className: 'dpk-detail-meta' }, `安装来源：${local.source}`) : null,
        isPlugin && local?.official ? h('div', { className: 'dpk-detail-meta' }, '这是 DSH 官方自带或官方分发的插件') : null,
      );

      const diffBlock = !isPlugin && asset && local
        ? h('div', { className: 'dpk-detail-section' },
            h('div', { className: 'dpk-detail-section-title' }, '内容差异'),
            changeRows.length
              ? h('div', { className: 'dpk-detail-meta' }, `库独有 ${added.length} · 本机独有 ${removed.length} · 内容不同 ${changed.length}`)
              : h('div', { className: 'dpk-version-box dpk-version-same' }, '本机与个人库内容一致。'),
            changeRows.length ? h('div', { className: 'dpk-diff-files' }, ...changeRows) : null,
            lineRows
              ? h('div', { className: 'dpk-line-diff' },
                  h('div', { className: 'dpk-diff-legend' }, 'SKILL.md（− 本机 / + 个人库）'),
                  ...lineRows.map((row, index) => h('div', {
                    key: `line:${index}`,
                    className: `dpk-line-row dpk-line-${row.kind}`,
                  }, `${row.kind === 'added' ? '+' : (row.kind === 'removed' ? '−' : ' ')} ${row.text}`)),
                )
              : null,
            textsDiffer && !lineRows
              ? h('div', { className: 'dpk-note' }, 'SKILL.md 文本过长或只有一侧存在，未展开行级比较；上方文件清单仍可用于定位差异。')
              : null,
          )
        : null;

      const textSection = (!isPlugin || libraryText || localText)
        ? h('div', { className: 'dpk-detail-section' },
            h('div', { className: 'dpk-detail-section-title' }, isPlugin ? '插件文件' : 'SKILL.md'),
            detail?.contentError || detail?.localContentError
              ? h('div', { className: 'dpk-notice dpk-notice-warn' }, detail.contentError || detail.localContentError)
              : null,
            !isPlugin && libraryText
              ? h('div', null,
                  h('div', { className: 'dpk-detail-meta' }, `个人库 SKILL.md${detail?.contentBytes ? ` · ${fileSizeText(detail.contentBytes)}` : ''}`),
                  h('pre', { className: 'dpk-skill-code' }, libraryText),
                )
              : null,
            !isPlugin && !asset && localText
              ? h('div', null,
                  h('div', { className: 'dpk-detail-meta' }, `本机 SKILL.md${detail?.localContentBytes ? ` · ${fileSizeText(detail.localContentBytes)}` : ''}`),
                  h('pre', { className: 'dpk-skill-code' }, localText),
                )
              : null,
          )
        : null;

      const pluginFiles = isPlugin
        ? h('div', { className: 'dpk-detail-section' },
            h('div', { className: 'dpk-detail-section-title' }, '快照内容'),
            asset
              ? h('div', { className: 'dpk-detail-meta' }, `个人库快照：${asset.fileCount || fileNames.length} 个文件（不包含 node_modules）`)
              : h('div', { className: 'dpk-detail-meta' }, '这个插件还没有个人库快照。'),
            fileNames.length
              ? h('pre', { className: 'dpk-file-list' }, `${fileNames.slice(0, 80).join('\n')}${fileNames.length > 80 ? `\n…另有 ${fileNames.length - 80} 个文件` : ''}`)
              : null,
            detail?.localFiles?.length
              ? h('div', { className: 'dpk-detail-meta' }, `本机文件数：${detail.localFiles.length}`)
              : null,
            detail?.localDetailError
              ? h('div', { className: 'dpk-notice dpk-notice-warn' }, `本机插件包读取失败：${detail.localDetailError}`)
              : null,
          )
        : null;

      return h('div', {
        className: 'dpk-backdrop',
        role: 'dialog',
        'aria-modal': 'true',
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose(); },
      },
        h('div', { className: 'dpk-modal dpk-modal-wide dpk-library-detail' },
          h('div', { className: 'dpk-modal-head' },
            h('div', { className: 'dpk-detail-heading' },
              h('h3', { className: 'dpk-subheading' }, entry.name || (isPlugin ? '未命名插件' : '未命名技能')),
              h('div', { className: 'dpk-row-badges' }, ...badges.filter(Boolean)),
            ),
            h('button', { type: 'button', className: 'dpk-icon-btn', 'aria-label': '关闭详情', onClick: onClose }, '×'),
          ),
          h('div', { className: 'dpk-modal-body' },
            h('div', { className: 'dpk-note dpk-detail-readonly-hint' },
              isPlugin
                ? '这是个人库条目的只读详情；插件的安装、升级与卸载仍由 DSH 官方插件管理器负责。'
                : '这是个人库条目的只读详情；这里不修改技能。要修改本机技能，请到「个人技能」。'),
            error ? h('div', { className: 'dpk-notice dpk-notice-err' }, error) : null,
            loading ? h('div', { className: 'dpk-empty' }, '正在读取详情…') : null,
            !loading ? basic : null,
            !loading ? versionBlock : null,
            !loading ? diffBlock : null,
            !loading ? textSection : null,
            !loading ? pluginFiles : null,
            !loading && asset?.errors?.length
              ? h('div', { className: 'dpk-errors' }, asset.errors.join('；'))
              : null,
            !loading && local?.errors?.length
              ? h('div', { className: 'dpk-errors' }, local.errors.join('；'))
              : null,
          ),
          h('div', { className: 'dpk-modal-actions' },
            h('button', { type: 'button', className: 'dpk-btn dpk-btn-small', onClick: onClose }, '关闭'),
          ),
        ),
      );
    }

    function fileToBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const text = String(reader.result || '');
          const comma = text.indexOf(',');
          resolve(comma >= 0 ? text.slice(comma + 1) : text);
        };
        reader.onerror = () => reject(new Error('读取 ZIP 文件失败'));
        reader.readAsDataURL(file);
      });
    }

    function AddSkillModal({ defaultScope, projectRoot, busy, onClose, onSubmit }) {
      const [kind, setKind] = useState('new');
      const [scope, setScope] = useState(defaultScope);
      const [name, setName] = useState('');
      const [description, setDescription] = useState('');
      const [whenToUse, setWhenToUse] = useState('');
      const [body, setBody] = useState('');
      const [folder, setFolder] = useState('');
      const [zipFile, setZipFile] = useState(null);
      const [error, setError] = useState('');
      const [localBusy, setLocalBusy] = useState(false);
      const locked = busy || localBusy;

      async function submit(event) {
        event.preventDefault();
        if (locked) return;
        setError('');
        setLocalBusy(true);
        try {
          let payload;
          if (kind === 'new') {
            payload = { kind, name, description, whenToUse, body, scope };
          } else if (kind === 'folder') {
            payload = { kind, sourcePath: folder, scope };
          } else {
            if (!zipFile) throw new Error('请先选择一个 ZIP 文件');
            if (zipFile.size > 32 * 1024 * 1024) throw new Error('ZIP 文件超过 32 MB 上限');
            payload = { kind, zipBase64: await fileToBase64(zipFile), scope };
          }
          await onSubmit(payload);
        } catch (reason) {
          setError(messageOf(reason));
        } finally {
          setLocalBusy(false);
        }
      }

      return h('div', {
        className: 'dpk-backdrop',
        role: 'dialog',
        'aria-modal': 'true',
        onMouseDown: (event) => { if (event.target === event.currentTarget && !locked) onClose(); },
      },
        h('form', { className: 'dpk-modal dpk-modal-wide', onSubmit: submit },
          h('div', { className: 'dpk-modal-head' },
            h('div', null,
              h('h3', { className: 'dpk-subheading' }, '新建 / 导入技能'),
              h('div', { className: 'dpk-note' }, '只会写入本机的全局目录或当前项目的 .dsh/skills，不会动个人库。'),
            ),
            h('button', {
              type: 'button',
              className: 'dpk-icon-btn',
              'aria-label': '关闭新建技能',
              disabled: locked,
              onClick: onClose,
            }, '×'),
          ),
          h('div', { className: 'dpk-modal-body' },
            error ? h('div', { className: 'dpk-notice dpk-notice-err' }, error) : null,
            h('div', { className: 'dpk-add-grid' },
              h('label', { className: 'dpk-field' },
                h('span', { className: 'dpk-field-label' }, '方式'),
                h('select', {
                  className: 'dpk-select',
                  value: kind,
                  onChange: (event) => { setKind(event.target.value); setError(''); },
                },
                  h('option', { value: 'new' }, '新建技能'),
                  h('option', { value: 'folder' }, '从文件夹导入'),
                  h('option', { value: 'zip' }, '从 ZIP 导入'),
                ),
              ),
              h('label', { className: 'dpk-field' },
                h('span', { className: 'dpk-field-label' }, '安装位置'),
                h('select', {
                  className: 'dpk-select',
                  value: scope,
                  onChange: (event) => setScope(event.target.value),
                },
                  h('option', { value: 'global' }, '全局 · ~/.dsh/skills'),
                  h('option', { value: 'project', disabled: !projectRoot }, '当前项目 · .dsh/skills'),
                ),
              ),
            ),
            h('div', { className: 'dpk-note dpk-add-target' },
              scope === 'project'
                ? `目标目录：${projectRoot || '当前项目'}/.dsh/skills`
                : '目标目录：~/.dsh/skills',
            ),

            kind === 'new'
              ? h('div', { className: 'dpk-add-fields' },
                  h('label', { className: 'dpk-field' },
                    h('span', { className: 'dpk-field-label' }, '技能名（小写字母、数字、单连字符）'),
                    h('input', {
                      className: 'dpk-input',
                      type: 'text',
                      value: name,
                      placeholder: '例如 release-checklist',
                      spellCheck: false,
                      autoFocus: true,
                      onChange: (event) => setName(event.target.value),
                    }),
                  ),
                  h('label', { className: 'dpk-field' },
                    h('span', { className: 'dpk-field-label' }, '一句话描述（模型靠它判断何时用）'),
                    h('input', {
                      className: 'dpk-input',
                      type: 'text',
                      value: description,
                      placeholder: '例如 发布前逐项检查版本、附件和渠道状态',
                      onChange: (event) => setDescription(event.target.value),
                    }),
                  ),
                  h('label', { className: 'dpk-field' },
                    h('span', { className: 'dpk-field-label' }, '什么时候用（可选）'),
                    h('input', {
                      className: 'dpk-input',
                      type: 'text',
                      value: whenToUse,
                      placeholder: '可选，写给模型看的补充说明',
                      onChange: (event) => setWhenToUse(event.target.value),
                    }),
                  ),
                  h('label', { className: 'dpk-field' },
                    h('span', { className: 'dpk-field-label' }, '正文（Markdown，可留空后用编辑器补）'),
                    h('textarea', {
                      className: 'dpk-input dpk-textarea',
                      value: body,
                      rows: 6,
                      placeholder: '写下步骤、判据和注意事项…',
                      onChange: (event) => setBody(event.target.value),
                    }),
                  ),
                )
              : kind === 'folder'
                ? h('label', { className: 'dpk-field dpk-add-fields' },
                    h('span', { className: 'dpk-field-label' }, '技能文件夹路径（里面直接有 SKILL.md）'),
                    h('input', {
                      className: 'dpk-input',
                      type: 'text',
                      value: folder,
                      placeholder: '例如 D:\\my-skills\\release-checklist',
                      spellCheck: false,
                      onChange: (event) => setFolder(event.target.value),
                    }),
                    h('span', { className: 'dpk-note' }, '文件夹会复制进技能目录；同名技能已存在时不会覆盖。'),
                  )
                : h('div', { className: 'dpk-add-fields' },
                    h('label', { className: 'dpk-field' },
                      h('span', { className: 'dpk-field-label' }, 'ZIP 文件（根目录或单个文件夹里有 SKILL.md）'),
                      h('input', {
                        className: 'dpk-input',
                        type: 'file',
                        accept: '.zip,application/zip',
                        onChange: (event) => setZipFile(event.target.files?.[0] || null),
                      }),
                    ),
                    h('span', { className: 'dpk-note' }, zipFile ? `已选择：${zipFile.name}（${fileSizeText(zipFile.size)}）` : '最大 32 MB；不会跟随符号链接或越界路径。'),
                  ),
          ),
          h('div', { className: 'dpk-modal-actions' },
            h('button', {
              type: 'button',
              className: 'dpk-btn dpk-btn-small',
              disabled: locked,
              onClick: onClose,
            }, '取消'),
            h('button', {
              type: 'submit',
              className: 'dpk-btn dpk-btn-primary dpk-btn-small',
              disabled: locked,
            }, locked ? '处理中…' : (kind === 'new' ? '创建技能' : '导入技能')),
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

    function KindGlyph({ kind }) {
      if (kind === 'plugin') {
        return h('svg', { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M9 3.5v4.2M15 3.5v4.2M7 7.7h10v3.1a5 5 0 0 1-10 0V7.7ZM12 15.8v4.7', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        );
      }
      return h('svg', { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M12 3.2l1.8 4.8 4.8 1.8-4.8 1.8L12 16.4l-1.8-4.8L5.4 9.8l4.8-1.8L12 3.2Z', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' }),
        h('path', { d: 'M18.6 14.4l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8.8-2.1Z', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }),
      );
    }

    function CatalogCard({ kind, title, badges, actions, children, onOpen }) {
      return h('div', {
        className: `dpk-cat-card dpk-cat-card-${kind}${onOpen ? ' dpk-cat-clickable' : ''}`,
        ...(onOpen
          ? {
              title: '点击查看只读详情',
              onClick: (event) => {
                if (event.target?.closest?.('button')) return;
                onOpen();
              },
            }
          : {}),
      },
        h('div', { className: 'dpk-cat-icon', 'aria-hidden': 'true' }, h(KindGlyph, { kind })),
        h('div', { className: 'dpk-cat-main' },
          h('div', { className: 'dpk-cat-head' },
            h('div', { className: 'dpk-cat-title' }, title),
            badges?.length
              ? h('div', { className: 'dpk-row-badges dpk-cat-badges' }, ...badges.filter(Boolean).map((item, index) => (
                  item && React.isValidElement(item) ? React.cloneElement(item, { key: `${index}-${item.key || 'b'}` }) : item
                )))
              : null,
          ),
          ...children,
        ),
        actions ? h('div', { className: 'dpk-cat-actions' }, actions) : null,
      );
    }

    function PersonalKitSection({ surface = 'library' } = {}) {
      const workspaces = useWorkspaces();
      const [workspace, setWorkspace] = useState(() => readStored(WORKSPACE_STORAGE_KEY));
      const [data, setData] = useState(null);
      const [loading, setLoading] = useState(true);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const [notice, setNotice] = useState(null);
      const [targetScope, setTargetScope] = useState('global');
      const [assetKind, setAssetKind] = useState('skills');
      const [assetFilter, setAssetFilter] = useState('all');
      const [query, setQuery] = useState('');
      const [modal, setModal] = useState(null);
      const [showOnboarding, setShowOnboarding] = useState(false);
      const [showRemote, setShowRemote] = useState(false);
      const [remoteInput, setRemoteInput] = useState('');
      const [reloadToken, setReloadToken] = useState(0);
      const [libraryDetail, setLibraryDetail] = useState(null);
      const [batch, setBatch] = useState(null);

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
        setBatch(null);
        setLibraryDetail(null);
        setShowRemote(false);
        setAssetFilter('all');
      }

      function chooseScope(scope) {
        setTargetScope(scope);
        setAssetFilter('all');
        setNotice(null);
        setBatch(null);
        setLibraryDetail(null);
      }

      function chooseAssetKind(kind) {
        setAssetKind(kind);
        setAssetFilter('all');
        setNotice(null);
        setBatch(null);
        setLibraryDetail(null);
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
            '首次推送失败时，远端地址仍会保存，本地提交不会丢；v1.0.0 不会替你拉取或合并远端。',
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
        const target = asset.targets?.[targetScope];
        const targetDiff = target ? target.diff : (asset.scope === targetScope ? asset.localDiff : null);
        const lines = [
          `技能：${asset.name}`,
          `来源：个人库 / ${asset.libraryPath}`,
          `安装到：${scopeText}`,
          '如果目标位置已有同名技能（含旧式单文件），会先备份，再替换为目标技能。',
        ];
        if (targetDiff) lines.push(`与目标位置的现有副本对比：${diffCounts(targetDiff)}`);
        if (asset.otherProject && targetScope === 'project') lines.push('这是个人库里其他项目作用域的技能，不能安装到当前项目。');
        if (asset.otherProject) lines.push('提示：它是为另一个项目收纳的技能；安装到全局会让它在所有项目可用，请确认这是你想要的。');
        const sameName = data.localSkills.filter((item) => item.name === asset.name && item.status === 'effective');
        if (sameName.length && !sameName.some((item) => item.scope === (targetScope === 'global' ? 'global' : 'project'))) {
          lines.push(`注意：本机现在还有同名且生效的技能（${sameName.map((item) => item.origin).join('、')}）；安装后会新增一个同名副本并影响优先级。`);
        }
        ask({
          title: '从个人库安装技能',
          confirmLabel: targetDiff ? '备份并覆盖安装' : '安装技能',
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

      function batchCandidates() {
        const entries = assetKind === 'plugins' ? catalog.allPlugins : catalog.allSkills;
        return entries.filter((entry) => (
          entry.valid && entry.asset && entry.state === 'library-only'
        ));
      }

      function batchScopeLabel() {
        if (assetKind === 'plugins') return 'profile';
        return targetScope === 'global'
          ? '全局'
          : `当前项目（${basename(data.workspace.projectRoot || data.workspace.workspace || '')}）`;
      }

      function batchNames(entries) {
        const names = entries.slice(0, 10).map((entry) => entry.name);
        return `${names.join('、')}${entries.length > names.length ? ` 等 ${entries.length} 个` : ''}`;
      }

      function batchFailures(failed) {
        return `${failed.slice(0, 3).map((item) => `${item.name}：${item.message}`).join('；')}${failed.length > 3 ? `；另有 ${failed.length - 3} 个失败` : ''}`;
      }

      function openBatchInstall() {
        if (!data || busy) return;
        const candidates = batchCandidates();
        if (!candidates.length) {
          setNotice({ kind: 'warn', text: '当前这一栏没有「本机缺失、个人库已有」的可安装条目。' });
          return;
        }
        const kindLabel = assetKind === 'plugins' ? '插件' : '技能';
        const scope = assetKind === 'skills' ? ` · ${batchScopeLabel()}` : '';
        setBatch({
          kind: assetKind,
          title: `一键安装${kindLabel}${scope}`,
          note: assetKind === 'skills'
            ? `从个人库安装到「${batchScopeLabel()}」；列表里只有本机当前没有、个人库已有的技能。`
            : '从个人库安装插件快照；列表里只有本机当前没有的插件。',
          candidates,
          selected: candidates.map((entry) => entry.key),
        });
      }

      function toggleBatchEntry(key) {
        setBatch((previous) => {
          if (!previous) return previous;
          const selected = new Set(previous.selected);
          if (selected.has(key)) selected.delete(key);
          else selected.add(key);
          return { ...previous, selected: [...selected] };
        });
      }

      function toggleBatchAll() {
        setBatch((previous) => {
          if (!previous) return previous;
          const allSelected = previous.selected.length === previous.candidates.length;
          return { ...previous, selected: allSelected ? [] : previous.candidates.map((entry) => entry.key) };
        });
      }

      async function runBatchOperation(entry, direction) {
        if (entry.kind === 'plugin') {
          if (direction === 'install') {
            const result = await rpc('install-plugin', {
              assetId: entry.asset.assetId,
              workspace: data.workspace.workspace,
            });
            const application = result?.install?.application;
            if (application === 'failed' || application === 'cancelled' || application === 'overridden') {
              throw new Error(changeResultText(result.install));
            }
            return result;
          }
          return rpc('save-plugin', { name: entry.local.name });
        }
        if (direction === 'install') {
          return rpc('install-skill', {
            assetId: entry.asset.assetId,
            targetScope,
            workspace: data.workspace.workspace,
            projectRoot: data.workspace.projectRoot,
          });
        }
        return rpc('save-skill', {
          localId: entry.local.localId,
          workspace: data.workspace.workspace,
        });
      }

      async function runBatch(entries, direction) {
        const failed = [];
        let done = 0;
        let pushFailed = 0;
        let restartRequired = 0;
        for (const entry of entries) {
          try {
            const result = await runBatchOperation(entry, direction);
            done += 1;
            if (direction === 'save' && result?.pushError) pushFailed += 1;
            if (entry.kind === 'plugin' && direction === 'install' && result?.install?.application === 'restart-required') {
              restartRequired += 1;
            }
          } catch (reason) {
            failed.push({ name: entry.name, message: messageOf(reason) });
          }
        }
        return { done, failed, pushFailed, restartRequired };
      }

      async function confirmBatchInstall() {
        const current = batch;
        if (!current || busy) return;
        const entries = current.candidates.filter((entry) => current.selected.includes(entry.key));
        if (!entries.length) {
          setNotice({ kind: 'warn', text: '先勾选至少一个要安装的条目。' });
          return;
        }
        setBusy(true);
        setBatch(null);
        try {
          const result = await runBatch(entries, 'install');
          let text = `一键安装完成：成功 ${result.done} 个`;
          if (result.restartRequired) text += `（其中 ${result.restartRequired} 个需重启 DSH 后生效）`;
          if (result.failed.length) text += `，失败 ${result.failed.length} 个（${batchFailures(result.failed)}）`;
          text += '。';
          setNotice({ kind: result.failed.length ? 'warn' : 'ok', text });
          await refresh();
        } catch (reason) {
          setNotice({ kind: 'err', text: messageOf(reason) });
        } finally {
          setBusy(false);
        }
      }

      function askSyncAll() {
        if (!data || busy) return;
        const entries = assetKind === 'plugins' ? catalog.allPlugins : catalog.allSkills;
        const installable = entries.filter((entry) => entry.valid && entry.asset && entry.state === 'library-only');
        const saveable = entries.filter((entry) => entry.valid && entry.local && entry.state === 'local-only');
        const manual = entries.filter((entry) => (
          !entry.valid || ['different', 'upgrade', 'outdated'].includes(entry.state)
        ));
        const total = installable.length + saveable.length;
        if (!total) {
          setNotice({
            kind: 'warn',
            text: manual.length
              ? `这一栏没有可以直接同步的条目；还有 ${manual.length} 个有差异 / 需升级 / 无效的条目，请逐条处理。`
              : '这一栏没有需要一键同步的条目。',
          });
          return;
        }
        const lines = [];
        if (installable.length) lines.push(`安装到本机：${installable.length} 个（${batchNames(installable)}）`);
        if (saveable.length) lines.push(`保存进个人库：${saveable.length} 个（${batchNames(saveable)}）`);
        if (manual.length) lines.push(`跳过 ${manual.length} 个有差异 / 可升级 / 库版本较旧 / 无效的条目；它们需要逐条决定，不会自动覆盖。`);
        if (assetKind === 'skills') {
          lines.push(`技能范围：${batchScopeLabel()}。只处理这一栏；切换“全局 / 当前项目”请分别执行。`);
        } else {
          lines.push('插件是 profile 级资产，不分全局 / 当前项目。');
        }
        lines.push('只同步当前这一栏；顺序执行，失败不会回滚已完成的条目。有远端时，每次保存都会提交并尝试 push。');
        ask({
          title: `一键同步 · ${assetKind === 'plugins' ? '插件' : `技能 · ${batchScopeLabel()}`}`,
          confirmLabel: `开始同步（${total}）`,
          lines,
          run: async () => {
            const installed = await runBatch(installable, 'install');
            const saved = await runBatch(saveable, 'save');
            return {
              installed: installed.done,
              saved: saved.done,
              failed: [...installed.failed, ...saved.failed],
              pushFailed: saved.pushFailed,
              restartRequired: installed.restartRequired,
            };
          },
          success: (result) => {
            let text = `一键同步完成：安装 ${result.installed} 个，保存 ${result.saved} 个`;
            if (result.restartRequired) text += `；其中 ${result.restartRequired} 个插件需重启 DSH 后生效`;
            if (result.pushFailed) text += `；其中 ${result.pushFailed} 个已入库但推送远端失败`;
            if (result.failed.length) text += `；失败 ${result.failed.length} 个（${batchFailures(result.failed)}）`;
            return `${text}。`;
          },
        });
      }

      async function openLibraryDetail(entry) {
        if (!entry || busy) return;
        const initial = {
          entry,
          loading: Boolean(entry.asset || (entry.kind === 'skill' && entry.local)),
          error: '',
          detail: null,
        };
        setLibraryDetail(initial);
        try {
          let result;
          if (entry.kind === 'plugin' && entry.asset) {
            result = await rpc('library-detail', {
              kind: 'plugin',
              assetId: entry.asset.assetId,
              workspace: data.workspace.workspace,
            });
          } else if (entry.kind === 'plugin') {
            result = {
              ok: true,
              kind: 'plugin',
              asset: null,
              local: entry.local,
              diff: null,
              localMeta: null,
              localFiles: null,
              localDetailError: '',
            };
          } else if (entry.asset) {
            result = await rpc('library-detail', {
              kind: 'skill',
              assetId: entry.asset.assetId,
              workspace: data.workspace.workspace,
            });
          } else {
            const local = await rpc('local-skill-detail', {
              localId: entry.local.localId,
              workspace: data.workspace.workspace,
            });
            result = {
              ok: true,
              kind: 'skill',
              asset: null,
              local: entry.local,
              diff: null,
              content: '',
              contentBytes: 0,
              contentError: '',
              localContent: local.content || '',
              localContentBytes: local.bytes || 0,
              localContentError: local.detailError || '',
            };
          }
          setLibraryDetail((previous) => previous && previous.entry.key === entry.key
            ? { ...previous, loading: false, detail: result }
            : previous);
        } catch (reason) {
          setLibraryDetail((previous) => previous && previous.entry.key === entry.key
            ? { ...previous, loading: false, error: messageOf(reason) }
            : previous);
        }
      }

      const catalog = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        const scope = targetScope;
        const projectKey = data?.workspace?.projectKey;
        const localSkillByAsset = new Map(
          (data?.localSkills || [])
            .filter((item) => item.libraryAssetId)
            .map((item) => [item.libraryAssetId, item]),
        );
        const usedLocalSkillIds = new Set();
        const scopedSkills = [];

        for (const asset of data?.librarySkills || []) {
          if (asset.scope !== scope) continue;
          if (scope === 'project' && asset.projectKey !== projectKey) continue;
          const local = localSkillByAsset.get(asset.assetId) || null;
          if (local) usedLocalSkillIds.add(local.localId);
          let state = asset.valid === false ? 'invalid' : 'library-only';
          if (asset.valid !== false && local) {
            if (local.valid === false) state = 'invalid';
            else state = local.libraryState === 'synced' ? 'synced' : 'different';
          }
          const text = [asset.name, asset.description, asset.libraryPath, local?.path, local?.description]
            .filter(Boolean).join(' ').toLowerCase();
          scopedSkills.push({
            key: `skill:${asset.assetId}`,
            kind: 'skill',
            name: asset.name,
            description: asset.description || local?.description || '',
            state,
            bucket: catalogBucket(state),
            asset,
            local,
            valid: asset.valid !== false && local?.valid !== false,
            text,
          });
        }

        for (const item of data?.localSkills || []) {
          if (item.scope !== scope) continue;
          if (scope === 'project' && item.projectKey !== projectKey) continue;
          if (usedLocalSkillIds.has(item.localId)) continue;
          if (!item.managed || item.readOnly) continue;
          const state = item.valid === false ? 'invalid' : 'local-only';
          const text = [item.name, item.description, item.origin, item.path]
            .filter(Boolean).join(' ').toLowerCase();
          scopedSkills.push({
            key: `skill:${item.localId}`,
            kind: 'skill',
            name: item.name,
            description: item.description || '',
            state,
            bucket: catalogBucket(state),
            asset: null,
            local: item,
            valid: item.valid !== false,
            text,
          });
        }

        const scopedPlugins = [];
        {
          const usedLocalPluginIds = new Set();
          const localPluginByName = new Map((data?.localPlugins || []).map((item) => [item.name, item]));
          for (const asset of data?.libraryPlugins || []) {
            const local = localPluginByName.get(asset.name) || null;
            if (local) usedLocalPluginIds.add(local.localId);
            let state = asset.valid === false ? 'invalid' : 'library-only';
            if (asset.valid !== false && local) {
              if (local.valid === false) state = 'invalid';
              else if (asset.libraryState === 'synced') state = 'synced';
              else {
                const cmp = compareVersions(asset.version, local.version);
                state = cmp > 0 ? 'upgrade' : (cmp < 0 ? 'outdated' : 'different');
              }
            }
            const text = [asset.name, asset.description, asset.version, asset.libraryPath, local?.version, local?.dir]
              .filter(Boolean).join(' ').toLowerCase();
            scopedPlugins.push({
              key: `plugin:${asset.assetId}`,
              kind: 'plugin',
              name: asset.name,
              version: asset.version || '',
              description: asset.description || local?.description || '',
              state,
              bucket: catalogBucket(state),
              asset,
              local,
              valid: asset.valid !== false && local?.valid !== false,
              text,
            });
          }
          for (const item of data?.localPlugins || []) {
            if (usedLocalPluginIds.has(item.localId)) continue;
            const state = item.valid === false ? 'invalid' : 'local-only';
            const text = [item.name, item.description, item.version, item.dir]
              .filter(Boolean).join(' ').toLowerCase();
            scopedPlugins.push({
              key: `plugin:${item.localId}`,
              kind: 'plugin',
              name: item.name,
              version: item.version || '',
              description: item.description || '',
              state,
              bucket: catalogBucket(state),
              asset: null,
              local: item,
              valid: item.valid !== false,
              text,
            });
          }
        }

        const activeEntries = assetKind === 'plugins' ? scopedPlugins : scopedSkills;
        const counts = { all: activeEntries.length, synced: 0, available: 0, local: 0, different: 0, invalid: 0 };
        for (const entry of activeEntries) counts[entry.bucket] += 1;
        const visible = (entry) => {
          if (keyword && !entry.text.includes(keyword)) return false;
          if (assetFilter !== 'all' && entry.bucket !== assetFilter) return false;
          return true;
        };
        const order = {
          synced: 0, upgrade: 1, different: 2, outdated: 3,
          'library-only': 4, 'local-only': 5, invalid: 6,
        };
        const byName = (a, b) => (
          (order[a.state] ?? 9) - (order[b.state] ?? 9)
          || String(a.name).localeCompare(String(b.name))
        );
        return {
          skills: scopedSkills.filter(visible).sort(byName),
          plugins: scopedPlugins.filter(visible).sort(byName),
          allSkills: [...scopedSkills].sort(byName),
          allPlugins: [...scopedPlugins].sort(byName),
          counts,
        };
      }, [data, query, targetScope, assetKind, assetFilter]);
      const bulkEntries = assetKind === 'plugins' ? catalog.allPlugins : catalog.allSkills;
      const bulkInstallCount = bulkEntries.filter((entry) => (
        entry.valid && entry.asset && entry.state === 'library-only'
      )).length;
      const bulkSyncCount = bulkEntries.filter((entry) => (
        entry.valid && (entry.state === 'library-only' || entry.state === 'local-only')
      )).length;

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

      const workspacePicker = h('div', { className: 'dpk-workspacebar dpk-workspacebar-inline' },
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

      function renderSkill(entry) {
        const asset = entry.asset;
        const local = entry.local;
        const state = catalogState(entry.state);
        const rows = [badge('技能', 'skill'), badge(state[0], state[1])];
        if (local?.valid && local.status) rows.push(statusBadge(local));
        if (local?.valid && local.invocation && !local.invocation.modelInvocable && !local.invocation.userInvocable) {
          rows.push(badge('已停用', 'muted'));
        }
        let actions = null;
        if (entry.valid) {
          const buttons = [];
          if (asset) {
            if (entry.state === 'synced') {
              buttons.push(h('button', {
                key: 'synced', type: 'button', className: 'dpk-btn dpk-btn-small', disabled: true,
              }, '已同步'));
            } else if (asset.valid) {
              buttons.push(h('button', {
                key: 'install',
                type: 'button',
                className: 'dpk-btn dpk-btn-primary dpk-btn-small',
                disabled: busy,
                onClick: () => askInstallSkill(asset),
                title: '先看预览，再决定是否安装或覆盖本机副本',
              }, entry.state === 'different' ? '安装库版本…' : '安装…'));
            }
            if (entry.state === 'different' && local) {
              buttons.push(h('button', {
                key: 'save', type: 'button', className: 'dpk-btn dpk-btn-small', disabled: busy,
                onClick: () => askSaveSkill(local),
                title: '把本机这个版本存回个人库（会先预览，再备份覆盖）',
              }, '存入库…'));
            }
          } else if (local) {
            buttons.push(h('button', {
              key: 'save', type: 'button', className: 'dpk-btn dpk-btn-primary dpk-btn-small',
              disabled: busy || !connected,
              onClick: () => askSaveSkill(local),
              title: !connected ? '先连接个人库' : '预览后把本机技能写入个人库',
            }, '存入库…'));
          }
          actions = buttons.length ? h('div', { className: 'dpk-inline-actions' }, ...buttons) : null;
        }
        return h(CatalogCard, {
          kind: 'skill',
          key: entry.key,
          title: entry.name,
          badges: rows,
          actions,
          onOpen: () => openLibraryDetail(entry),
        },
          entry.description ? h('div', { className: 'dpk-row-subtitle' }, entry.description) : null,
          skillPluginName(local)
            ? h('div', { className: 'dpk-row-meta dpk-plugin-origin' }, `来自插件：${skillPluginName(local)}`)
            : null,
          entry.valid
            ? null
            : h('div', { className: 'dpk-errors' },
                [...(asset?.errors || []), ...(local?.errors || [])].join('；') || '这个条目无效'),
        );
      }

      function renderPlugin(entry) {
        const asset = entry.asset;
        const local = entry.local;
        const state = catalogState(entry.state);
        const rows = [badge('插件', 'plugin'), entry.state === 'synced' ? badge('已安装', 'ok') : badge(state[0], state[1])];
        if (local) rows.push(badge(local.enabled ? '已启用' : '未启用', local.enabled ? 'ok' : 'muted'));
        let actions = null;
        if (entry.valid) {
          const buttons = [];
          if (entry.state === 'synced') {
            buttons.push(h('button', {
              key: 'installed', type: 'button', className: 'dpk-btn dpk-btn-small', disabled: true,
            }, '已安装'));
          } else if (entry.state === 'upgrade' && asset) {
            buttons.push(h('button', {
              key: 'upgrade', type: 'button', className: 'dpk-btn dpk-btn-primary dpk-btn-small', disabled: busy,
              onClick: () => askInstallPlugin(asset),
              title: '先看预览，再交给 DSH 官方插件管理器升级',
            }, `升级到 ${asset.version}…`));
          } else if (entry.state === 'outdated' && local) {
            buttons.push(h('button', {
              key: 'save', type: 'button', className: 'dpk-btn dpk-btn-primary dpk-btn-small', disabled: busy,
              onClick: () => askSavePlugin(local),
              title: '本机版本比库里的新，先预览快照再存入库',
            }, '更新库快照…'));
          } else if (entry.state === 'different' && asset && local) {
            buttons.push(h('button', {
              key: 'install', type: 'button', className: 'dpk-btn dpk-btn-primary dpk-btn-small', disabled: busy,
              onClick: () => askInstallPlugin(asset),
              title: '先看预览，再交给 DSH 官方插件管理器安装库里的同版本快照',
            }, '安装库版本…'));
            buttons.push(h('button', {
              key: 'save', type: 'button', className: 'dpk-btn dpk-btn-small', disabled: busy,
              onClick: () => askSavePlugin(local),
              title: '把本机快照存回个人库（会先预览）',
            }, '用本机更新库…'));
          } else if (entry.state === 'library-only' && asset) {
            buttons.push(h('button', {
              key: 'install', type: 'button', className: 'dpk-btn dpk-btn-primary dpk-btn-small', disabled: busy,
              onClick: () => askInstallPlugin(asset),
              title: '先看预览，再交给 DSH 官方插件管理器',
            }, '安装…'));
          } else if (entry.state === 'local-only' && local) {
            buttons.push(h('button', {
              key: 'save', type: 'button', className: 'dpk-btn dpk-btn-primary dpk-btn-small', disabled: busy,
              onClick: () => askSavePlugin(local),
              title: '预览后保存这个已安装插件的快照',
            }, '存入库…'));
          }
          actions = buttons.length ? h('div', { className: 'dpk-inline-actions' }, ...buttons) : null;
        }
        return h(CatalogCard, {
          kind: 'plugin',
          key: entry.key,
          title: `${entry.name}${entry.version ? ` @${entry.version}` : ''}`,
          badges: rows,
          actions,
          onOpen: () => openLibraryDetail(entry),
        },
          entry.description ? h('div', { className: 'dpk-row-subtitle' }, entry.description) : null,
          entry.valid
            ? null
            : h('div', { className: 'dpk-errors' },
                [...(asset?.errors || []), ...(local?.errors || [])].join('；') || '这个条目无效'),
        );
      }

      const scopeCounts = targetScope === 'global'
        ? { label: '全局', note: '跨项目可用的技能，查看个人库的全局技能与本机全局根。' }
        : { label: '当前项目', note: '只影响当前项目的 .dsh/skills；项目上下文跟这里走。' };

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

                h('div', { className: 'dpk-tabs dpk-main-tabs', role: 'tablist', 'aria-label': '个人库资产类型' },
                  h('button', {
                    type: 'button', role: 'tab', 'aria-selected': assetKind === 'skills',
                    'data-kind': 'skills',
                    className: `dpk-tab ${assetKind === 'skills' ? 'dpk-tab-active' : ''}`,
                    onClick: () => chooseAssetKind('skills'),
                  }, '技能'),
                  h('button', {
                    type: 'button', role: 'tab', 'aria-selected': assetKind === 'plugins',
                    'data-kind': 'plugins',
                    className: `dpk-tab ${assetKind === 'plugins' ? 'dpk-tab-active' : ''}`,
                    onClick: () => chooseAssetKind('plugins'),
                  }, '插件'),
                ),

                h('div', { className: 'dpk-toolbar' },
                  h('input', {
                    className: 'dpk-input dpk-search',
                    type: 'search',
                    value: query,
                    placeholder: '搜索名称、描述、版本或路径…',
                    onChange: (event) => setQuery(event.target.value),
                  }),
                  h('select', {
                    className: 'dpk-select dpk-status-select',
                    value: assetFilter,
                    onChange: (event) => setAssetFilter(event.target.value),
                    'aria-label': '按状态筛选',
                  },
                    h('option', { value: 'all' }, `全部状态（${catalog.counts.all}）`),
                    h('option', { value: 'available' }, `可安装（${catalog.counts.available}）`),
                    h('option', { value: 'local' }, `可入库（${catalog.counts.local}）`),
                    h('option', { value: 'different' }, `有差异 / 可更新（${catalog.counts.different}）`),
                    h('option', { value: 'synced' }, `已同步 / 已安装（${catalog.counts.synced}）`),
                    h('option', { value: 'invalid' }, `无效（${catalog.counts.invalid}）`),
                  ),
                  h('div', { className: 'dpk-bulk-actions' },
                    h('button', {
                      type: 'button',
                      className: 'dpk-btn dpk-btn-small',
                      disabled: busy || loading,
                      onClick: openBatchInstall,
                      title: '只列出本机没有、个人库已有的技能或插件；勾选后一次安装',
                    }, `一键安装（${bulkInstallCount}）`),
                    h('button', {
                      type: 'button',
                      className: 'dpk-btn dpk-btn-small',
                      disabled: busy || loading,
                      onClick: askSyncAll,
                      title: '把当前栏里可安装的装入本机、仅本机的存进个人库；有差异的不会自动处理',
                    }, `一键同步（${bulkSyncCount}）`),
                  ),
                ),

                h('div', { className: 'dpk-note dpk-detail-hint' },
                  '点击卡片查看只读详情；右侧按钮仍可直接安装或存入个人库。'),

                assetKind === 'skills'
                  ? h('div', { className: 'dpk-note dpk-scope-row' },
                      h('span', { className: 'dpk-scope-note' }, `${scopeCounts.label} · ${scopeCounts.note}`),
                      h('div', { className: 'dpk-scope-switch', role: 'tablist', 'aria-label': '技能作用域' },
                        h('button', {
                          type: 'button', role: 'tab', 'aria-selected': targetScope === 'global',
                          className: `dpk-tab ${targetScope === 'global' ? 'dpk-tab-active' : ''}`,
                          onClick: () => chooseScope('global'),
                        }, '全局'),
                        h('button', {
                          type: 'button', role: 'tab', 'aria-selected': targetScope === 'project',
                          className: `dpk-tab ${targetScope === 'project' ? 'dpk-tab-active' : ''}`,
                          onClick: () => chooseScope('project'),
                        }, '当前项目'),
                      ),
                    )
                  : h('div', { className: 'dpk-note dpk-plugin-note' },
                      'profile 级资产，不分全局 / 当前项目；安装走 DSH 官方插件管理器，快照不含 node_modules'),

                assetKind === 'skills' && targetScope === 'project' ? workspacePicker : null,

                h('div', { className: 'dpk-stack' },
                  assetKind === 'skills'
                    ? (catalog.skills.length === 0
                        ? h('div', { className: 'dpk-empty' },
                            query || assetFilter !== 'all'
                              ? '没有匹配当前筛选的技能。'
                              : (connected ? '还没有可查看的技能。' : '先连接个人库。'))
                        : catalog.skills.map(renderSkill))
                    : (catalog.plugins.length === 0
                        ? h('div', { className: 'dpk-empty' },
                            query || assetFilter !== 'all' ? '没有匹配当前筛选的插件。' : '还没有可查看的插件快照。')
                        : catalog.plugins.map(renderPlugin)),
                ),
              )
            : null,

          h('div', { className: 'dpk-footnote' },
            'v1.0.0 边界：只手动同步一个私有库；不自动 pull/push，不自动合并，不删除远端条目，不搬工作台配置，不管理多个 profile。',
          ),
          pluginInfoCard(),
        ),
        h(ConfirmModal, {
          modal,
          busy,
          onConfirm: confirmModal,
          onCancel: () => { if (!busy) setModal(null); },
        }),
        h(LibraryDetailModal, {
          state: libraryDetail,
          onClose: () => setLibraryDetail(null),
        }),
        h(BatchInstallModal, {
          batch,
          busy,
          onClose: () => { if (!busy) setBatch(null); },
          onToggle: toggleBatchEntry,
          onToggleAll: toggleBatchAll,
          onConfirm: confirmBatchInstall,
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
      const [detail, setDetail] = useState(null);
      const [adminOpen, setAdminOpen] = useState(false);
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

      async function openDetail(item) {
        if (busy) return;
        setDetail({ item, loading: true, error: '' });
        try {
          const result = await rpc('local-skill-detail', {
            localId: item.localId,
            workspace: data.workspace.workspace,
          });
          setDetail((previous) => previous && previous.item.localId === item.localId
            ? { item: { ...item, ...result }, loading: false, error: '' }
            : previous);
        } catch (reason) {
          setDetail((previous) => previous && previous.item.localId === item.localId
            ? { ...previous, loading: false, error: messageOf(reason) }
            : previous);
        }
      }

      async function toggleInvocation(item, patch) {
        if (busy) return;
        setBusy(true);
        setNotice(null);
        try {
          const result = await rpc('set-skill-invocation', {
            localId: item.localId,
            workspace: data.workspace.workspace,
            ...patch,
          });
          const next = await refresh();
          const fresh = next?.localSkills?.find((candidate) => candidate.localId === item.localId);
          setDetail((previous) => {
            if (!previous || previous.item.localId !== item.localId) return previous;
            return fresh ? { ...previous, item: { ...previous.item, ...fresh } } : null;
          });
          setNotice({
            kind: 'ok',
            text: result.changed
              ? invocationNotice(result.name || item.name, result.invocation)
              : '启用状态没有变化。',
          });
        } catch (reason) {
          setNotice({ kind: 'err', text: messageOf(reason) });
        } finally {
          setBusy(false);
        }
      }

      async function createOrImport(payload) {
        setBusy(true);
        setNotice(null);
        try {
          const workspacePath = data.workspace.workspace;
          const scopeLabel = payload.scope === 'global' ? '全局' : '当前项目';
          let result;
          let text;
          if (payload.kind === 'new') {
            result = await rpc('create-local-skill', {
              name: payload.name,
              description: payload.description,
              whenToUse: payload.whenToUse,
              body: payload.body,
              scope: payload.scope,
              workspace: workspacePath,
            });
            text = `已在${scopeLabel}新建技能「${result.name}」。`;
          } else if (payload.kind === 'folder') {
            result = await rpc('import-local-skill', {
              sourcePath: payload.sourcePath,
              scope: payload.scope,
              workspace: workspacePath,
            });
            text = `已把技能「${result.name}」导入${scopeLabel}（${result.files} 个文件）。`;
          } else {
            result = await rpc('import-local-skill-zip', {
              zipBase64: payload.zipBase64,
              scope: payload.scope,
              workspace: workspacePath,
            });
            text = `已从 ZIP 把技能「${result.name}」导入${scopeLabel}（${result.files} 个文件）。`;
          }
          setDetail(null);
          setStatusFilter('all');
          setQuery('');
          setTab(payload.scope === 'global' ? 'global' : 'project');
          await refresh();
          setAdminOpen(false);
          if (result.skipped?.length) text += ` 已跳过 ${result.skipped.length} 个敏感、依赖或链接路径。`;
          setNotice({ kind: 'ok', text });
          return result;
        } finally {
          setBusy(false);
        }
      }

      const stats = useMemo(() => {
        const all = (data?.localSkills || []).filter((item) => {
          if (tab === 'global') return item.scope === 'global' || item.scope === 'other';
          if (tab === 'project') return item.scope === 'project';
          return false;
        });
        const effectiveAvailable = data?.effectiveAvailable !== false;
        const presetChecked = Number(data?.loadCheck?.checked) > 0;
        const loaded = presetChecked
          ? all.filter((item) => item.valid !== false && item.loadedPresets?.length > 0).length
          : (effectiveAvailable ? all.filter((item) => item.status === 'effective').length : '—');
        const unloaded = presetChecked
          ? all.filter((item) => item.valid !== false && !(item.loadedPresets?.length > 0)).length
          : all.filter((item) => item.status === 'overridden' || item.status === 'not-discovered').length;
        const disabled = all.filter((item) => item.valid !== false
          && item.invocation?.modelInvocable === false
          && item.invocation?.userInvocable === false).length;
        return {
          total: all.length,
          effective: loaded,
          effectiveLabel: presetChecked ? 'DSH 已加载' : 'DSH 生效中',
          disabled,
          unloaded,
          invalid: all.filter((item) => item.valid === false).length,
        };
      }, [data, tab]);

      const groups = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        function matches(...parts) {
          if (!keyword) return true;
          return parts.filter(Boolean).join(' ').toLowerCase().includes(keyword);
        }
        function statusMatches(item) {
          if (statusFilter === 'disabled') {
            return item.valid !== false
              && item.invocation?.modelInvocable === false
              && item.invocation?.userInvocable === false;
          }
          if (statusFilter !== 'all' && data?.effectiveAvailable === false) return false;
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
              h('div', { className: 'dpk-kicker' }, 'DSH PERSONAL KIT · 1.0.0'),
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
              h('div', { className: 'dpk-kicker' }, 'DSH PERSONAL KIT · 1.0.0'),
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
        const canEdit = Boolean(item.valid !== false && item.managed && !item.readOnly);
        const inv = item.invocation || { modelInvocable: true, userInvocable: true };
        const fullyEnabled = inv.modelInvocable === true && inv.userInvocable === true;
        const switchLabel = fullyEnabled ? '已启用' : (!inv.modelInvocable && !inv.userInvocable ? '已停用' : '部分启用');
        const rowBadges = [statusBadge(item)];
        if (item.valid !== false) {
          if (!fullyEnabled) rowBadges.push(badge(switchLabel, inv.modelInvocable || inv.userInvocable ? 'warn' : 'muted'));
          if (data.loadCheck?.checked) {
            rowBadges.push(badge(
              item.loadedPresets?.length ? `预设加载 ×${item.loadedPresets.length}` : '预设未加载',
              item.loadedPresets?.length ? 'ok' : 'warn',
            ));
          }
        }
        return h(AssetRow, {
          key: item.localId,
          title: h('button', {
            type: 'button',
            className: 'dpk-skill-title-btn',
            disabled: busy,
            title: '查看技能详情',
            onClick: () => openDetail(item),
          }, `${label}${item.version ? ` @${item.version}` : ''}`),
          badges: rowBadges,
          actions: h('div', { className: 'dpk-inline-actions' },
            canEdit ? h(InvocationSwitch, {
              checked: fullyEnabled,
              label: switchLabel,
              title: fullyEnabled
                ? '停用这个技能（同时关闭模型与 / 命令调用）'
                : '启用这个技能（同时打开模型与 / 命令调用）',
              disabled: busy,
              onClick: () => toggleInvocation(item, {
                modelInvocable: !fullyEnabled,
                userInvocable: !fullyEnabled,
              }),
            }) : null,
            h('button', {
              type: 'button',
              className: 'dpk-btn dpk-btn-small',
              disabled: busy,
              onClick: () => openDetail(item),
            }, '详情'),
            canTrash
              ? h('button', {
                  type: 'button',
                  className: 'dpk-btn dpk-btn-small',
                  disabled: busy,
                  onClick: () => askTrash(item),
                }, '移入回收站…')
              : null,
          ),
          },
          item.description ? h('div', { className: 'dpk-row-subtitle' }, item.description) : null,
          skillSourceText(item) ? h('div', { className: 'dpk-row-meta dpk-plugin-origin' }, skillSourceText(item)) : null,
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
            h('div', { className: 'dpk-kicker' }, 'DSH PERSONAL KIT · 1.0.0'),
            h('h2', { className: 'dpk-heading' }, '个人技能'),
            h('p', { className: 'dpk-muted' },
              '只管理这台电脑上实际存在的技能。个人库、远端和同步只在侧栏「个人库」里处理。'),
          ),
          h('div', { className: 'dpk-top-actions' },
            h('button', {
              type: 'button',
              className: 'dpk-btn dpk-btn-primary',
              onClick: () => setAdminOpen(true),
              disabled: busy || loading,
              title: '在本机新建或导入一个技能；不涉及个人库',
            }, '新建 / 导入…'),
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

          tab !== 'trash'
            ? h('div', { className: 'dpk-stats', 'aria-label': '当前标签的本机技能概览' },
                h('div', { className: 'dpk-stat' },
                  h('div', { className: 'dpk-stat-value' }, stats.total),
                  h('div', { className: 'dpk-stat-label' }, '本机技能'),
                ),
                h('div', { className: 'dpk-stat' },
                  h('div', { className: 'dpk-stat-value' }, stats.effective),
                  h('div', { className: 'dpk-stat-label' }, stats.effectiveLabel),
                ),
                h('div', { className: 'dpk-stat' },
                  h('div', { className: 'dpk-stat-value' }, stats.disabled),
                  h('div', { className: 'dpk-stat-label' }, '已停用'),
                ),
                h('div', { className: `dpk-stat${stats.invalid ? ' dpk-stat-warn' : ''}` },
                  h('div', { className: 'dpk-stat-value' }, stats.invalid),
                  h('div', { className: 'dpk-stat-label' }, '诊断异常'),
                ),
              )
            : null,
          tab !== 'trash' && (data.loadCheck?.checked || data.loadCheck?.errors?.length)
            ? h('div', {
                className: `dpk-note dpk-loadcheck${data.loadCheck.checked ? '' : ' dpk-note-warn'}`,
                title: (data.loadCheck.errors || []).join('\n'),
              },
                data.loadCheck.checked
                  ? `已按 ${data.loadCheck.checked}/${data.loadCheck.total} 个 Agent 预设核对：${stats.effective} 个技能至少被一个预设加载`
                    + (stats.unloaded ? `，${stats.unloaded} 个未被任何预设加载` : '')
                    + (data.loadCheck.errors?.length ? `；${data.loadCheck.errors.length} 个预设读取失败` : '')
                  : `未能逐个预设核对加载状态：${data.loadCheck.errors?.[0] || '未知原因'}`)
            : null,

          h('div', { className: 'dpk-toolbar' },
            tab !== 'trash'
              ? h('select', {
                  className: 'dpk-select dpk-status-select',
                  value: statusFilter,
                  'aria-label': '按 DSH 生效状态筛选',
                  title: '按 DSH 当前快照或调用开关筛选',
                  onChange: (event) => setStatusFilter(event.target.value),
                },
                h('option', { value: 'all' }, '全部状态'),
                h('option', { value: 'effective' }, 'DSH 生效中'),
                h('option', { value: 'disabled' }, '已停用'),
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
          pluginInfoCard(),
        ),
        h(ConfirmModal, {
          modal,
          busy,
          onConfirm: confirmModal,
          onCancel: () => { if (!busy) setModal(null); },
        }),
        h(SkillDetailModal, {
          detail,
          busy,
          onClose: () => { if (!busy) setDetail(null); },
          onToggle: (patch) => { if (detail) toggleInvocation(detail.item, patch); },
          onTrash: (item) => { setDetail(null); askTrash(item); },
        }),
        adminOpen ? h(AddSkillModal, {
          defaultScope: tab === 'project' ? 'project' : 'global',
          projectRoot: data.workspace.projectRoot,
          busy,
          onClose: () => { if (!busy) setAdminOpen(false); },
          onSubmit: createOrImport,
        }) : null,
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
      .dpk-root { color: var(--dsw-alias-label-primary); background-color: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1)); background-image: linear-gradient(var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1)), var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1))); display:flex; flex-direction:column; min-height:0; height:100%; font-size:13px; line-height:1.55; }
      .dpk-top { padding:14px 14px 8px; display:flex; gap:10px; align-items:flex-start; justify-content:space-between; }
      .dpk-top > .dpk-intro { flex:1 1 auto; min-width:0; }
      .dpk-top > .dpk-top-actions { flex:0 0 auto; flex-wrap:nowrap; }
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
      .dpk-scope-switch { display:flex; gap:2px; padding:2px; margin-left:auto; align-self:center; flex:0 0 auto; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; background:var(--dsw-alias-bg-layer-1); }
      .dpk-scope-switch .dpk-tab { flex:0 0 auto; padding:4px 10px; font-size:11px; }
      .dpk-scope-note { margin:2px 0 0; }
      .dpk-scope-row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin:10px 1px 0; }
      .dpk-scope-row .dpk-scope-note { margin:0; flex:1; min-width:150px; }
      .dpk-plugin-note { margin:10px 1px 0; }
      .dpk-tab { flex:1; min-width:0; display:inline-flex; align-items:center; justify-content:center; gap:4px; background:transparent; border:0; color:var(--dsw-alias-label-secondary); padding:6px 8px; font:inherit; font-size:12px; cursor:pointer; border-radius:7px; white-space:nowrap; }
      .dpk-tab:hover { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
      .dpk-tab-active { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-base); box-shadow:0 0 0 1px var(--dsw-alias-border-l2); font-weight:600; }
      .dpk-main-tabs .dpk-tab-active[data-kind="skills"] { color:var(--dsw-alias-state-business-primary); background:var(--dsw-alias-state-business-tertiary); box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary); }
      .dpk-main-tabs .dpk-tab-active[data-kind="plugins"] { color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); background:var(--dsw-alias-state-warn-tertiary); box-shadow:inset 0 0 0 1px var(--dsw-alias-state-warn-primary); }
      .dpk-tab .dpk-count { margin-left:0; }
      .dpk-count { display:inline-block; margin-left:4px; min-width:16px; padding:0 4px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); font-size:10px; text-align:center; color:var(--dsw-alias-label-secondary); }
      .dpk-stats { display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); margin:10px 0 0; border:1px solid var(--dsw-alias-border-l1); border-radius:10px; overflow:hidden; background:var(--dsw-alias-bg-layer-1); }
      .dpk-stat { min-width:0; padding:7px 10px; }
      .dpk-stat + .dpk-stat { border-left:1px solid var(--dsw-alias-border-l1); }
      .dpk-stat-value { font-size:16px; line-height:1.25; font-weight:650; font-variant-numeric:tabular-nums; }
      .dpk-stat-label { margin-top:1px; font-size:10px; color:var(--dsw-alias-label-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .dpk-stat-warn .dpk-stat-value { color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
      .dpk-loadcheck { margin:6px 2px 0; overflow-wrap:anywhere; }
      .dpk-toolbar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin:10px 0 12px; }
      .dpk-status-select { flex:0 0 auto; width:auto; min-width:106px; max-width:170px; }
      .dpk-search { flex:1; min-width:150px; }
      .dpk-bulk-actions { display:flex; flex-wrap:wrap; gap:6px; margin-left:auto; }
      .dpk-target { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
      .dpk-target-label { font-size:11px; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
      .dpk-section-head { display:flex; align-items:baseline; gap:8px; flex-wrap:wrap; margin-top:2px; }
      .dpk-section-gap { margin-top:14px; }
      .dpk-row { border:1px solid var(--dsw-alias-border-l1); border-radius:10px; background:var(--dsw-alias-bg-base); padding:9px 10px; display:flex; gap:10px; align-items:flex-start; justify-content:space-between; }
      .dpk-row:hover { border-color:var(--dsw-alias-border-l2); }
      .dpk-cat-card { display:flex; align-items:flex-start; gap:11px; padding:12px 13px 12px 11px; border:1px solid var(--dsw-alias-border-l1); border-left:3px solid var(--dsw-alias-border-l2); border-radius:12px; background:var(--dsw-alias-bg-layer-1); min-width:0; }
      .dpk-cat-card-skill { border-left-color:var(--dsw-alias-state-business-primary); background-image:linear-gradient(90deg, var(--dsw-alias-state-business-tertiary) 0, transparent 46%); }
      .dpk-cat-card-plugin { border-left-color:var(--dsw-alias-state-warn-primary); background-image:linear-gradient(90deg, var(--dsw-alias-state-warn-tertiary) 0, transparent 46%); }
      .dpk-cat-card:hover { border-color:var(--dsw-alias-border-l2); border-left-color:var(--dsw-alias-state-business-primary); }
      .dpk-cat-card-plugin:hover { border-left-color:var(--dsw-alias-state-warn-primary); }
      .dpk-cat-icon { flex:0 0 34px; width:34px; height:34px; display:flex; align-items:center; justify-content:center; border-radius:10px; margin-top:1px; }
      .dpk-cat-card-skill .dpk-cat-icon { background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-state-business-primary); }
      .dpk-cat-card-plugin .dpk-cat-icon { background:var(--dsw-alias-state-warn-tertiary); color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
      .dpk-cat-main { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }
      .dpk-cat-head { display:flex; align-items:center; flex-wrap:wrap; gap:7px; min-width:0; }
      .dpk-cat-title { font-weight:650; font-size:13px; line-height:1.45; overflow-wrap:anywhere; }
      .dpk-cat-badges { margin-top:0; }
      .dpk-cat-actions { flex:0 0 auto; max-width:45%; display:flex; justify-content:flex-end; }
      .dpk-cat-actions .dpk-inline-actions { justify-content:flex-end; }
      .dpk-cat-card .dpk-row-subtitle { margin-top:3px; }
      .dpk-cat-card .dpk-row-meta { margin-top:2px; }
      .dpk-cat-card .dpk-errors { margin-top:3px; }
      .dpk-row-main { min-width:0; flex:1; }
      .dpk-row-title { font-weight:600; font-size:12px; overflow-wrap:anywhere; }
      .dpk-skill-title-btn { border:0; padding:0; background:transparent; color:inherit; font:inherit; font-weight:inherit; text-align:left; cursor:pointer; overflow-wrap:anywhere; }
      .dpk-skill-title-btn:hover:not(:disabled) { text-decoration:underline; }
      .dpk-skill-title-btn:disabled { cursor:default; }
      .dpk-row-badges { display:flex; gap:4px; flex-wrap:wrap; margin-top:3px; }
      .dpk-chip { display:inline-block; padding:1px 5px; border-radius:999px; font-size:10px; line-height:1.5; white-space:nowrap; border:1px solid transparent; }
      .dpk-chip-muted { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); }
      .dpk-chip-ok { background:var(--dsw-alias-state-success-tertiary); color:var(--dsw-alias-state-success-primary); }
      .dpk-chip-info { background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-state-business-primary); }
      .dpk-chip-skill { background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-state-business-primary); font-weight:650; }
      .dpk-chip-plugin { background:var(--dsw-alias-state-warn-tertiary); color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); font-weight:650; }
      .dpk-chip-warn { background:var(--dsw-alias-state-warn-tertiary); color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
      .dpk-chip-error { background:var(--dsw-alias-state-error-tertiary); color:var(--dsw-alias-state-error-primary); }
      .dpk-row-subtitle { margin-top:4px; color:var(--dsw-alias-label-secondary); font-size:11px; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
      .dpk-row-meta { margin-top:4px; color:var(--dsw-alias-label-tertiary); font-size:10px; overflow-wrap:anywhere; }
      .dpk-diff-inline { color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
      .dpk-plugin-origin { color:var(--dsw-alias-state-business-primary); }
      .dpk-cat-clickable { cursor:pointer; }
      .dpk-cat-clickable:hover { box-shadow:0 0 0 1px var(--dsw-alias-border-l2); }
      .dpk-detail-hint { margin:2px 0 0; }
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
      .dpk-modal-wide { width:min(760px, 100%); }
      .dpk-batch-modal .dpk-modal-body { gap:10px; }
      .dpk-batch-checkall { display:flex; align-items:center; gap:6px; font-size:12px; color:var(--dsw-alias-label-secondary); cursor:pointer; }
      .dpk-batch-list { display:flex; flex-direction:column; max-height:42vh; overflow:auto; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; background:var(--dsw-alias-bg-base); }
      .dpk-batch-row { display:flex; align-items:flex-start; gap:9px; padding:8px 9px; cursor:pointer; }
      .dpk-batch-row + .dpk-batch-row { border-top:1px solid var(--dsw-alias-border-l1); }
      .dpk-batch-row:hover { background:var(--dsw-alias-interactive-bg-hover); }
      .dpk-batch-row input { margin-top:2px; flex:0 0 auto; }
      .dpk-batch-copy { display:flex; flex-direction:column; gap:2px; min-width:0; }
      .dpk-batch-name { font-size:12px; font-weight:600; overflow-wrap:anywhere; }
      .dpk-batch-desc { font-size:11px; line-height:1.5; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }
      .dpk-modal-head { display:flex; justify-content:space-between; align-items:center; gap:10px; }
      .dpk-modal-body { margin:9px 0 12px; display:flex; flex-direction:column; gap:5px; }
      .dpk-modal-line { font-size:12px; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; white-space:pre-wrap; }
      .dpk-modal-actions { display:flex; justify-content:flex-end; gap:6px; }
      .dpk-detail-actions { justify-content:space-between; }
      .dpk-detail-actions > .dpk-btn:last-child { margin-left:auto; }
      .dpk-detail-heading { min-width:0; display:flex; flex-direction:column; gap:4px; }
      .dpk-detail-heading .dpk-row-badges { margin-top:0; }
      .dpk-detail-path { font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:11px; color:var(--dsw-alias-label-tertiary); overflow-wrap:anywhere; margin-bottom:6px; }
      .dpk-detail-meta { font-size:10px; color:var(--dsw-alias-label-tertiary); margin:0 0 4px; }
      .dpk-detail-section { border-top:1px solid var(--dsw-alias-border-l1); margin-top:10px; padding-top:10px; display:flex; flex-direction:column; gap:6px; }
      .dpk-detail-section-title { font-size:12px; font-weight:650; }
      .dpk-detail-switch-row { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:6px 8px; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; background:var(--dsw-alias-bg-layer-1); }
      .dpk-detail-switch-copy { min-width:0; display:flex; flex-direction:column; gap:1px; }
      .dpk-detail-switch-title { font-size:12px; }
      .dpk-detail-readonly { margin-top:2px; }
      .dpk-detail-presets { font-size:11px; color:var(--dsw-alias-label-secondary); margin-top:8px; overflow-wrap:anywhere; }
      .dpk-skill-code { margin:0; padding:10px; max-height:300px; overflow:auto; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:11px; line-height:1.55; white-space:pre-wrap; overflow-wrap:anywhere; }
      .dpk-detail-description { font-size:12px; line-height:1.55; }
      .dpk-detail-readonly-hint { margin:0; }
      .dpk-version-box { padding:7px 9px; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; font-size:12px; line-height:1.5; overflow-wrap:anywhere; }
      .dpk-version-newer { background:var(--dsw-alias-state-warn-tertiary); color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
      .dpk-version-local { background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-state-business-primary); }
      .dpk-version-same { background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-secondary); }
      .dpk-diff-files { display:flex; flex-direction:column; gap:2px; max-height:150px; overflow:auto; padding:5px 7px; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; background:var(--dsw-alias-bg-base); font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:11px; line-height:1.5; }
      .dpk-diff-file-add { color:var(--dsw-alias-state-success-primary); }
      .dpk-diff-file-del { color:var(--dsw-alias-state-error-primary); }
      .dpk-diff-file-change { color:var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
      .dpk-line-diff { margin:0; max-height:300px; overflow:auto; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; background:var(--dsw-alias-bg-base); padding:5px 0; }
      .dpk-diff-legend { padding:0 8px 4px; color:var(--dsw-alias-label-secondary); font-size:10px; }
      .dpk-line-row { padding:1px 8px; white-space:pre-wrap; overflow-wrap:anywhere; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:11px; line-height:1.55; }
      .dpk-line-added { background:var(--dsw-alias-state-success-tertiary); color:var(--dsw-alias-state-success-primary); }
      .dpk-line-removed { background:var(--dsw-alias-state-error-tertiary); color:var(--dsw-alias-state-error-primary); }
      .dpk-line-same { color:var(--dsw-alias-label-secondary); }
      .dpk-file-list { margin:0; padding:10px; max-height:190px; overflow:auto; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:11px; line-height:1.55; white-space:pre-wrap; overflow-wrap:anywhere; }
      .dpk-switch { display:inline-flex; align-items:center; gap:5px; border:0; padding:0; background:transparent; color:var(--dsw-alias-label-secondary); font:inherit; font-size:11px; cursor:pointer; white-space:nowrap; }
      .dpk-switch:disabled { opacity:.55; cursor:default; }
      .dpk-switch-track { display:inline-block; position:relative; width:26px; height:15px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l2); box-sizing:border-box; transition:background .12s; }
      .dpk-switch-thumb { position:absolute; top:1px; left:1px; width:11px; height:11px; border-radius:50%; background:var(--dsw-alias-label-tertiary); transition:transform .12s, background .12s; }
      .dpk-switch-on .dpk-switch-track { background:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); }
      .dpk-switch-on .dpk-switch-thumb { transform:translateX(11px); background:var(--dsw-alias-brand-primary-invert); }
      .dpk-switch-label { line-height:1.3; }
      .dpk-add-grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
      .dpk-add-fields { display:flex; flex-direction:column; gap:8px; margin-top:8px; }
      .dpk-add-target { margin-top:7px; }
      .dpk-textarea { resize:vertical; min-height:100px; line-height:1.55; }
      .dpk-footnote { margin-top:16px; font-size:10px; color:var(--dsw-alias-label-tertiary); line-height:1.5; }
      .dpk-info { margin-top:10px; border:1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35)); border-radius:10px; background:var(--dsw-alias-bg-layer-1, rgba(128,128,128,.06)); padding:9px 11px; }
      .dpk-info-head { display:flex; align-items:baseline; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:4px; }
      .dpk-info-title { font-weight:600; }
      .dpk-info-slogan { color:var(--dsw-alias-brand-primary, #4da3ff); font-size:12px; text-decoration:none; }
      .dpk-info-slogan:hover { text-decoration:underline; }
      .dpk-info-row { display:flex; align-items:baseline; gap:10px; padding:2px 0; color:inherit; text-decoration:none; cursor:pointer; }
      .dpk-info-row:hover .dpk-info-value { text-decoration:underline; }
      .dpk-info-label { width:64px; flex:none; opacity:.65; }
      .dpk-info-value { word-break:break-all; }
      .dpk-info-desc { margin-top:4px; font-size:11px; color:var(--dsw-alias-label-tertiary); line-height:1.5; }
      @media (max-width:620px) {
        .dpk-row { flex-direction:column; }
        .dpk-row-actions { align-self:flex-end; }
        .dpk-top { flex-wrap:wrap; }
        .dpk-stats { grid-template-columns:repeat(2, minmax(0, 1fr)); }
        .dpk-stat:nth-child(odd) { border-left:0; }
        .dpk-stat:nth-child(n+3) { border-top:1px solid var(--dsw-alias-border-l1); }
        .dpk-add-grid { grid-template-columns:1fr; }
        .dpk-source-path { display:none; }
        .dpk-tab { padding:6px 4px; font-size:11px; }
        .dpk-bulk-actions { margin-left:0; }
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
