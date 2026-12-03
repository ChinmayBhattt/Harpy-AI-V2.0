# System Runtime, Boot & Profiles

## 1. Application Launch Policy

Only `dsh` (`apps/cli`, `@deepseek-ai/dsh`) launches supported Node applications (`apps/cli/src/bin.ts` in source, `lib/bin.js` built). `apps/desktop-host` invokes `loadProfileDirectory()` and `runProfile()` from `@deepseek-ai/dsh/profile-boot`.

## 2. Boot & Profile Composition (`packages/boot/`, `packages/bundle/`)

Profiles live at `$DSH_HOME/profiles/<name>` (with `package.json` `dsh.profile.bundles` and `cordis.patch.yml`).

### Shipped Profile Templates
| Profile | Bundles | Purpose |
|---|---|---|
| `web` | `dsh-base` + `dsh-web-app` | Browser GUI (`dsh web`), serving `apps/web/dist` over `ctx.webServer`. |
| `desktop` | Electron-managed (`$DSH_HOME/profiles/desktop`) | Desktop shell (`apps/desktop` + `apps/desktop-host`). |
| `headless` | `dsh-base` + `dsh-headless` | One-shot CLI task execution (`dsh --profile headless "job"`). |
| `sdk` | `dsh-base` + `dsh-sdk-app` | JSON-RPC over stdio server for TS/Python SDKs. |
| `sdk-minimal` | `dsh-sdk-minimal` | Standalone minimal SDK agent tree without `dsh-base` or Web. |
| `acp` | `dsh-base` + `dsh-acp-app` | Automation-only ACP v1 stdio server. |

### Composition Order
1. Ordered bundles in `dsh.profile.bundles` (`dsh.bundle.patch` layers over empty root).
2. Profile `cordis.patch.yml`.
3. Global `$DSH_HOME/cordis.patch.yml`.
4. CLI `--patch <file.yml>` overlays.

### Boot Services (`packages/boot/`)
- **`app-boot`**: `boot()`, `loadLayeredEnv()`, `loadProfileDirectory()`, `recomposeProfile()`, `reconcileProfilePatches()`, `generateConfigSchema()`, `installFailLoud()`, and `engines.dsh` / `@deepseek-ai/dsh*` compatibility checks.
- **`cmdline`**: Forwards post-launcher CLI flags verbatim to app plugins.
- **`hmr`**: Watches profile manifest, `cordis.patch.yml`, and `--patch` overlays for serialized config reloads.
- **`config-editor`**: Persists active profile configuration via Loader reconciliation.
- **`plugin-manager` & `plugin-market`**: Installs/removes/manages out-of-tree plugins and reads configured plugin market indexes.

## 3. Presets & Personas (`packages/preset/`)

- **`agent-preset-registry` (`ctx.agentPresets`)**: Manages declarative preset definitions and runtime revisions (active agents retain their revision until disposed).
- **`agent-preset`**: Declarative `EntryGroup` row registering child plugins with `ctx.agentPresets`.
- **`persona`**: Composable `prefix`/`suffix` system-prompt sections (`complete`, `includeRuntimeContext`).

## 4. Host & Execution Subsystems

- **Web Server (`packages/host/webserver/`, `frontend-static/`)**: Node HTTP/HTTPS + WebSocket upgrade server (`ctx.webServer`) with exact/longest-prefix/fallback routing, gzip, and optional TLS.
- **Execution Providers**:
  - `packages/shell/`, `packages/subprocess/`, `packages/terminal/`, `packages/ssh/`: Local and remote shell/terminal execution.
  - `packages/ptc-runtime/` & `packages/core/tool-registry-ptc/`: Programmatic Tool Calling (PTC) runtime exposing `run_code` with a generated TypeScript SDK.
  - `packages/subagent/`, `packages/team/`, `packages/jobs/`, `packages/workflow/`, `packages/schedule/`: Multi-agent delegation, shared task teams, background jobs, durable workflows, and cron schedules.
