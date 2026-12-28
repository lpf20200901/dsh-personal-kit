# dsh-personal-kit

A **private Git-backed library for your DSH skills and plugin snapshots**. Put your own skills and DSH plugin package snapshots in a private repository, then inspect and install them on demand on any machine with DSH.

This is **v0.1.0 local development** (same feature scope as the future v1.0.0). It does not own your assets or create repositories for other people; it is a reviewable bridge between your machines and your private repository.

## What v0.1.0 does

- **Settings → Personal skills**: list local skills per global/project scope, show effective status, origin, shadowing and invalid reasons; save a local skill into the library or install from it (global/current project), backing up before overwrites.
- **Sidebar → Personal library**: browse library skills and plugin snapshots; browse local skills and installed plugin bundles; create/clone/use a library; manually refresh with fast-forward only.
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
| Library contents | `kit.json`, `skills/`, `projects/<key>/skills/`, `plugins/` |

The local library has a `.gitattributes` file (`* -text`) so byte hashes of skills and snapshots remain stable across OS line-ending settings.

## Safety

- No tokens are stored; a repository URL containing userinfo is rejected.
- The library should itself be private. v0.1.0 does not verify that on GitHub.
- Copying/hashing skips `node_modules`, `.git`, caches, symlinks and common credential filenames (`.env*`, `.npmrc`, private keys, certificates, etc.).
- Pulls are fast-forward-only; a dirty work tree, divergence or local-only commits produce a clear message instead of a destructive action.
- Private repositories may still contain sensitive text; review the preview.

## Development

Requires Node.js >=20, Git, zero runtime dependencies. Develop baseline: DSH 0.3.0-rc.4.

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
- Not ready to be called stable until real-machine acceptance passes. The first public release will be **v1.0.0**, per project convention.

## License

MIT.

## Acknowledgements

The product shape and interaction ideas draw on [MichengAI/dsh-skills-manager](https://github.com/MichengAI/dsh-skills-manager) (Apache-2.0) and [dsh-skillpie](https://github.com/skillpie/dsh-plugins/tree/main/dsh-skillpie) (MIT). This repository is an independent implementation and does not share their code or storage format. The direction differs: they are a local skill manager / public skill marketplace, while this project is a private Git library for your own assets. These projects and DSH are unaffiliated with this project and do not endorse it. Any future embedding of third-party code or media will carry its own attribution and license text.
