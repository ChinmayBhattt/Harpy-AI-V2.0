# Architecture Overview

DeepSeek Harness / **Harpy AI** (`@deepseek-ai/dsh-root`) is an all-plugin **Cordis** agent harness monorepo. Every feature—from the agent loop and session persistence to LLM providers, sandboxing, and the Web/Desktop GUI—is implemented as a composable Cordis plugin rather than a monolithic core.

## 1. Core Architectural Principles

1. **Everything is a Cordis Plugin (`docs/architecture.md`)**:
   - Plugins contribute services, typed events (via TypeScript declaration merging on `Context` and event maps), and reversible effects (`ctx.effect()`, `ctx.on()`).
   - There is no privileged core; registrations unwind cleanly when a plugin unloads.
   - Waterfall listeners (`agent/pre-step`, `agent/request`, `llm/stream`, `tools/*`) must call `next()` to delegate down the chain.

2. **Capability Seams (Three-Role Pattern)**:
   - Every capability is split into **Service Definition** (declares interface & events), **Service Provider** (implements the service), and **Consumer** (model-facing tool, UI, or orchestrator).
   - Extension plugins depend only on Service Definitions (e.g. `@deepseek-ai/dsh-agent`), never on concrete providers (e.g. `@deepseek-ai/dsh-agent-loop`), keeping implementations swappable.

3. **Three Event Domains**:
   - **Session Events**: Durable append-only `SessionEvent` log broadcast via `session/event`. Rule: **model-visible ⟺ logged**.
   - **Agent Events**: Live `Agent` lifecycle and interception hooks (`agent/*`).
   - **Capability Events**: Subsystem events (`fs/*`, `tools/*`, `telemetry/*`).

4. **Strict Plane Separation**:
   - **Host vs. Client Compiler Faces**: Root `tsconfig.json` is a solution file referencing `tsconfig.host.json` and `tsconfig.client.json` so Host and Client `Context` declaration merges never collide.
   - **Source Plane vs. Artifact Plane**: Static gates and tests resolve workspace imports via `tsconfig` `paths` to `src/`; built packages emit `lib/` and `types/` via `tsc` / `tsdown`.

## 2. High-Level System Diagram

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                          User Surfaces (Apps)                           │
│  apps/cli (dsh) │ apps/web (React SPA) │ apps/desktop (Electron 44)     │
│  platform-website (Next.js Docs/Landing)                                │
└────────┬────────────────────┬─────────────────────────┬─────────────────┘
         │                    │ HTTP / WS / JSON-RPC    │
         ▼                    ▼                         ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                     Boot, Profiles & Bundles Layer                      │
│  packages/boot/app-boot  │  packages/bundle/{base,web-app,headless,...} │
│  packages/preset/{agent-preset,agent-preset-registry,persona}           │
└────────────────────────────────────┬────────────────────────────────────┘
                                     ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                       Cordis Core & Agent Loop                          │
│  dsh-agent-loop ──▶ dsh-agent ──▶ dsh-session ──▶ dsh-system-prompt     │
│  dsh-tools (native / ptc) ──▶ dsh-scope                                 │
└──────┬───────────────────┬─────────────────────┬────────────────────────┘
       │                   │                     │
       ▼                   ▼                     ▼
┌──────────────┐   ┌──────────────────┐   ┌───────────────────────────────┐
│ LLM & Tools  │   │   Persistence    │   │     Security & Confinement    │
│ packages/llm │   │ session-sqlite   │   │ sandbox-{local,windows-acl}   │
│ packages/mcp │   │ session-jsonl    │   │ guard/{repeat-tool,timeout}   │
│ fs, shell,   │   │ storage-sqlite   │   │ credentials-local             │
│ terminal,ssh │   │ session-query    │   │ deepseek-account / auth       │
└──────────────┘   └──────────────────┘   └───────────────────────────────┘
```

## 3. Agent Turn Execution Flow (`packages/core/agent-loop/`)

1. `turn/start` → claim user input.
2. Snapshot active model + `ToolStep` + assemble system prompt (`ctx.systemPrompt`).
3. `agent/pre-step` waterfall (plugins may reject or `enter`).
4. `step/start` → `agent/request` → `prepareCall`.
5. Commit `system/message`, `user/message`, `request/header`, and `request/context` to `ctx.sessions`.
6. `deriveMessages()` reconstructs prompt messages from the durable session log.
7. `llm/stream` + `agent/assistant-stream` (`start` / `chunk*` / `end`).
8. Commit `assistant/message` or `assistant/attempt`.
9. Execute `tool/call*` via `tools/pre-execute` → `tools/execute` → `tools/post-execute` → commit `tool/result*`.
10. `step/end` → loop if more steps are owed → `agent/turn-stopping` → `turn/end`.

## 4. Application Assemblies (`apps/`)

| App | Package | Role |
|---|---|---|
| `apps/cli` | `@deepseek-ai/dsh` | Sole supported Node launcher (`dsh`); boots profiles (`web`, `headless`, `sdk`, `sdk-minimal`, `acp`) and manages plugins. |
| `apps/web` | `@deepseek-ai/dsh-web-frontend` | Vite + React 19 SPA (`AppWebEntry`) served by `dsh-host-frontend-static` or loaded inside Electron. |
| `apps/desktop` | `@deepseek-ai/dsh-desktop` | Electron 44 shell managing `$DSH_HOME/profiles/desktop`, spawning `apps/desktop-host` with `ELECTRON_RUN_AS_NODE=1`. |
| `apps/desktop-host` | `@deepseek-ai/dsh-desktop-host` | Node-mode host process invoked by Electron; bridges auth, updates, and shared textures. |
| `platform-website` | `harpy-platform-website` | Next.js 15 landing, documentation, and interactive tool catalog portal. |
