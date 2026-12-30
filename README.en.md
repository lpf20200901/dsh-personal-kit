# dsh-personal-kit

A **private Git-backed library for your DSH skills and plugin snapshots**. Put your own skills and DSH plugin package snapshots in a private repository, then inspect and install them on demand on any machine with DSH.

This is **v1.0.0**, the first public release. It does not own your assets or create repositories for other people; it is a reviewable bridge between your machines and your private repository.

## Install

```bash
# From npm
dsh plugin --profile desktop add dsh-personal-kit   # use `web` for the community build
```

After the market entry is merged, you can also search for `dsh-personal-kit` in the DSH plugin market. Once installed, **Settings → Personal skills** and **Personal library** in the sidebar become available.

## Compatibility

**Supported: DSH 0.3.0-rc.1 and newer (covers 0.3.x and 0.4.x). DSH 0.1.x and 0.2.x are not supported; the host rejects the plugin at load time with a message.** The manifest declares `engines.dsh >=0.2.3` (and the same peer range); the currently shipped 0.1.x and 0.2.x prereleases fall below that bound.

## What v1.0.0 does

- **Settings → Personal skills**: an independent local skill manager that only manages skills actually present on this machine. It does not depend on the personal library configuration. Three tabs: **Global skills** (global root and other read-only local roots), **Project skills** (the current project's `.dsh/skills` and `.agents/skills`), and **Trash**. Pick the current project context under the **Project skills** tab; inspect effective status, origin, shadowing, invalid reasons and read-only state; skills provided by a plugin name that plugin, while other skills name their global or project root. Move a skill from a managed root to the local trash, restore it, or permanently delete that trash entry. Restore never overwrites an existing skill at the original path. Trash stays local and never changes the library or its remote. The summary strip follows the active tab (local skills, DSH-loaded skills, disabled skills and diagnostics; a note also checks each Agent preset). Trash has no summary strip. Filter by status (including disabled), group by source root with collapsible sections, and search by name, description or path.
- **Details and invocation switches**: click a skill name or **Details** to see the full `SKILL.md`, its path, size, modified time and the presets that load it. A managed skill has a one-click row switch; inside Details, **Model auto-invocation** and **/ command available** can be toggled independently. These actions only edit the two frontmatter switches, back up the file first, and never touch the body.
- **Create and import**: **New / Import…** creates a skill, or imports one from a local folder or ZIP into Global or the current project. Existing names are never overwritten. ZIPs are capped at 32 MB and 64 MB after expansion.
- **Sidebar → Personal library**: one merged catalog where library skills/plugin snapshots and local skills/installed plugins appear once per item, instead of switching between separate library and local-assets pages. Top-level **Skills / Plugins** tabs separate the two asset types; each renders as a standalone card with its own accent, icon and type chip. Only **skills** have a **Global / Current project** switch, on the Skills section header; the project-context picker is shown only under Current project. Plugins are profile-level, live under the **Plugins** tab, and show neither the skill scope nor the project-context picker. Each row carries a state-driven action: synced/installed, installable, save-to-library, changed/upgrade, library-older, etc.; plugin rows compare local and library versions. Click a card for a **read-only detail** view: skills show the description, paths, library-vs-local differences and both texts; plugins show the version comparison, description and snapshot file list. Cards stay compact (title, description, state and action) and do not show local absolute paths; edits still live under **Personal skills**. Create/clone/connect a library and manually refresh with fast-forward only.
- Both **Personal skills** and **Personal library** end with a **Plugin info** card: plugin name and version, the GitHub repository, a welcome-Star link and a one-line description.
- **Batch actions**: the toolbar offers **One-click install (N)** and **One-click sync (N)**. Install lists only valid items present in the library but missing locally for the current skill scope (or for Plugins), lets you tick a subset, then installs them sequentially. Sync previews its plan, installs library-only items, saves local-only items into the library, and skips changed, upgradeable, library-older and invalid entries. It never overwrites differences and does not roll back items already completed. Global and Current project are handled separately.
- **Plugin snapshots**: save an installed profile plugin's package files (without `node_modules`) and install snapshots through the official `pluginManager.installBundle()`. No direct edits to `node_modules` or `cordis.patch.yml`.
- **Zero-token design**: never store access tokens. Git authentication stays with the local Git credential helper/SSH agent. Embedded-credential remote URLs are rejected.
- **Preview and backup**: every write is preceded by a preview; overwritten skills are backed up; no automatic merge, rebase, force push or automatic remote deletions.
- **CLI**: `dsh-personal-kit status|init|validate`.

## Layout

| Item | Location |
| --- | --- |
| Private library | `~/.dsh/personal-kit` by default |
| Config | `~/.dsh/storages/dsh-personal-kit/config.json` |
| Backups | `~/.dsh/storages/dsh-personal-kit/backups/` |
| Local skill trash | `~/.dsh/storages/dsh-personal-kit/trash/` (not part of the library) |
| Library contents | `kit.json`, `skills/`, `projects/<key>/skills/`, `plugins/` |

The local library has a `.gitattributes` file (`* -text`) so byte hashes of skills and snapshots remain stable across OS line-ending settings.

## Safety

- No tokens are stored; a repository URL containing userinfo is rejected.
- Only one DSH Connection-authenticated same-origin RPC route is registered: `POST /api/dsh-personal-kit/rpc`. No separate `webServer.register` route and no hand-written loopback/Origin check.
- The library should itself be private. The plugin does not verify that on GitHub.
- Copying/hashing skips `node_modules`, `.git`, caches, symlinks and common credential filenames (`.env*`, `.npmrc`, private keys, certificates, etc.).
- Pulls are fast-forward-only; a dirty work tree, divergence or local-only commits produce a clear message instead of a destructive action.
- Private repositories may still contain sensitive text; review the preview.
- The settings page manages local skills and the local trash only; moving a skill there does not sync it into the library. Use the personal-library sidebar to save it for other machines.

## Development

Requires Node.js >=20, Git, zero runtime dependencies. Verified on DSH 0.3.0-rc.4 and 0.4.0-rc.1.

```powershell
node --check src/host/index.mjs
node test/run-tests.mjs
node test/run-tests.mjs --core
```

Design: [docs/design.md](docs/design.md). Manual acceptance checklist: [docs/acceptance.md](docs/acceptance.md).

## Known limits

- Only skills and DSH plugin packages — not whole-workbench sync (settings, sessions, credentials).
- One local library and one DSH profile; manual fast-forward only; no automatic sync.
- Plugin snapshot files do not include pnpm-resolved dependencies; complex plugins may need an npm/git source to install.
## License

MIT.

## Acknowledgements

The product shape and interaction ideas draw on [MichengAI/dsh-skills-manager](https://github.com/MichengAI/dsh-skills-manager) (Apache-2.0) and [dsh-skillpie](https://github.com/skillpie/dsh-plugins/tree/main/dsh-skillpie) (MIT). This repository is an independent implementation and does not share their code or storage format. The direction differs: they are a local skill manager / public skill marketplace, while this project is a private Git library for your own assets. These projects and DSH are unaffiliated with this project and do not endorse it. Any future embedding of third-party code or media will carry its own attribution and license text.
