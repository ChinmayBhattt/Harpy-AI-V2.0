# Product Requirements Document (PRD) — Harpy AI

## 1. Product Vision

**Harpy AI** is a modular, plugin-first agentic engineering platform built on the DeepSeek Harness (Cordis) runtime. It gives developers, teams, and automated pipelines a unified operating layer—combining durable sessions, sandboxed execution, multi-provider LLMs, and interactive steering—accessible via CLI, Web Dashboard, Desktop App, and SDKs.

## 2. Target Users & Surfaces

1. **Developers (Interactive GUI)**: Use the Web (`dsh web`) or Electron Desktop (`apps/desktop`) workspace to collaborate with agents, inspect file diffs, run terminals, and review plans.
2. **CLI & Automation Engineers**: Run one-shot headless tasks (`dsh --profile headless "task"`) or integrate via ACP (`--profile acp`).
3. **Platform & SDK Builders**: Embed Harpy AI via TypeScript (`@deepseek-ai/dsh-sdk-client`) or Python (`deepseek-harness-sdk`) over JSON-RPC stdio.
4. **New Visitors & Evaluators**: Land on `platform-website/` (Next.js portal) to explore architecture, security guarantees, and the skill/tool catalog before launching the dashboard chat.

## 3. Core Functional Requirements

### A. Workspace & Session Lifecycle
- Directory-scoped workspaces (`ui-workspace`, `directory-picker-*`).
- Durable, append-only session logs with full-text search (`session-query-sqlite`), archiving, pinning, forking, and deterministic replay/recovery.
- "Open in App" (`ui-open-in-app`) to jump directly into local IDEs/editors.

### B. Interactive Agent Conversation & Steering
- Streaming responses (`ui-conversation`, `ui-chat`) with inline `@file`, `@session`, `@skill` references and `/` command triggers.
- **Plan & Goal Modes**: Visual planning (`ui-plan`), goal tracking (`ui-goal`), interactive user questions (`ui-user-questions`), and alternate trajectory inspection (`ui-trajectory`).
- **Tool Execution & Approvals**: Live tool-call trees, file diffs (`ui-deliverables`), permission presets (`ui-permission-presets`), and explicit approval gates (`ui-approval`).

### C. Multi-Agent, Workflows & Background Automation
- **Subagents (`ui-subagent`)**: Isolated specialist subagents (research, browser, code review) with child transcripts.
- **Agent Teams (`ui-agent-team`)**: Shared task coordination across multiple autonomous agents.
- **Background Jobs & Schedules**: Long-running background tasks (`ui-jobs`) and cron/one-shot scheduled follow-ups (`ui-schedule`).
- **PTC (`ptc-runtime`)**: Programmatic Tool Calling via `run_code` and generated TypeScript SDKs.

### D. Right-Sidebar Docking Workspace (`ui-sidebar-right`, `ui-dockkit`)
- Workspace file explorer (`ui-sidebar-files`)
- Document & Office preview (`ui-sidebar-documentpreview`)
- Persistent interactive terminal (`ui-sidebar-terminal`)
- Sandboxed in-app browser (`ui-sidebar-browser`)

### E. Extensibility, Models & Localization
- **Multi-Provider LLMs**: Native DeepSeek (`deepseek-flash`, `deepseek-v4-pro`) + 42 `pi-ai` providers + custom OpenAI/Anthropic/Google endpoints.
- **Plugin & MCP Ecosystem**: Runtime Plugin Manager & Market (`ui-plugin-manager`, `ui-plugin-market`) and live MCP server management (`ctx.mcpManager`).
- **Internationalization**: 8 locales (`en`, `zh`, `ja`, `de`, `es`, `fr`, `ru`, `pt`) in `packages/client/locale`.

## 4. Non-Functional Requirements

- **Security**: Fail-closed OS-level process sandboxing (`bwrap`/`landlock` on Linux, `seatbelt` on macOS, `WRITE_RESTRICTED` ACLs on Windows), secret redaction on all wire APIs, and `0o600` local credential storage.
- **Reliability**: Checkpoint flushes before every LLM stream or tool execution; strict TypeScript (`strict: true`) and 100% per-file unit test coverage gate on `packages/*/*/src`.
