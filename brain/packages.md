# Package & Directory Reference

Monorepo root: `@deepseek-ai/dsh-root` (`pnpm-workspace.yaml` with 450+ workspace projects).

## 1. Top-Level Directories

| Directory | Purpose |
|---|---|
| `apps/` | Application assemblies (`cli`, `web`, `desktop`, `desktop-host`, `desktop-publisher`, `plugin-market-generator`). |
| `packages/` | `@deepseek-ai/dsh-*` modular Cordis plugins and libraries grouped by capability family. |
| `vendor/` | Pinned vendored Cordis packages (`@deepseek-ai/cordis`, `cosmokit`, `schemastery`). |
| `native/` | `@deepseek-ai/node-addon-system` native OS bindings (Landlock, Windows ACL, etc.). |
| `python/` | Python SDK (`deepseek-harness-sdk`) and bundled runtime wheel (`deepseek-harness-runtime-bin`). |
| `platform-website/` | Next.js 15 Harpy AI landing, docs, and interactive tool catalog portal. |
| `website/` | VitePress repository documentation site (`@deepseek-ai/website`). |
| `docs/` | Canonical Markdown architecture, testing, cookbook, and defensive-pattern docs. |
| `scripts/` | Build orchestrator (`build.ts`), quality gates (`run-gates.ts`), and doc projectors. |
| `snapshots/` | Keyless recorded-session replay snapshots across shipped profiles. |

## 2. Capability Groups in `packages/`

- **Core & Agent**: `core/` (`agent`, `agent-loop`, `session`, `system-prompt`, `tools`, `tool-registry-native`, `tool-registry-ptc`, `scope`), `preset/` (`agent-preset`, `agent-preset-registry`, `persona`), `context/`, `compaction/`, `deliverables/`.
- **Execution & Environment**: `fs/`, `shell/`, `subprocess/`, `terminal/`, `ssh/`, `ptc-runtime/`, `lsp/`, `web/`, `computer-use/`, `browser-use/`, `skill/`, `mcp/`.
- **Orchestration**: `subagent/`, `team/`, `jobs/`, `workflow/`, `todo/`, `plan/`, `goal/`, `schedule/`, `extensions/`.
- **API & Protocols**: `api/` (`gateway`, `remotes`, `remote-access`, `*-controller`), `typert/`, `sdk/` (`protocol`, `client`, `server`), `acp/`.
- **Persistence & State**: `session/` (`session-format*`, `session-persistence*`, `session-projection*`, `session-checkpoint-policy`, `session-stats`, `session-turn-outline`), `session-query/`, `storage/` (`storage`, `storage-sqlite`, `storage-json`, `storage-domain`), `workspace/`, `attachment/`, `spill/`.
- **Security & Identity**: `sandbox/` (`sandbox`, `sandbox-policy`, `sandbox-local`, `sandbox-windows-acl`), `guard/` (`repeat-tool-reminder`, `timeout-policy`), `credentials/`, `account/`, `settings/`, `identity/`, `feedback/`.
- **Boot & Packaging**: `boot/` (`app-boot`, `cmdline`, `hmr`, `config-editor`, `plugin-manager`, `plugin-market`), `bundle/` (`base`, `web-app`, `headless`, `sdk-app`, `sdk-minimal`, `acp-app`).
- **Host & Client UI**: `host/` (`webserver`, `frontend-static`, `directory-picker*`, `open-in-app`, `authentication-*`), `client/` (`web`, `modules`, `connection`, `store`, `locale`, `ui-*`), `interaction/`, `experimental/`, `test-support/`, `util/`.
