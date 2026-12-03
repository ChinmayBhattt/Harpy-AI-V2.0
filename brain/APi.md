# APIs, Protocols & LLM Integration

Harpy AI exposes four integration surfaces: the **Remote BFF API** (Web/Desktop), **JSON-RPC SDK** (TypeScript & Python), **ACP** (Agent Client Protocol), and **MCP** (Model Context Protocol).

## 1. Remote BFF API (`packages/api/`)

- **Transport & Gateway (`@deepseek-ai/dsh-api-gateway`)**:
  - **Host (`TypertGatewayService`, `ctx.typertGateway`)**: Dispatches unary Typert `@Remote` / `@RemoteScope` calls over `/api` RPC and multiplexes bidirectional logical streams over WebSocket at `/api/remote.mux` (`REMOTE_STREAM_MUX_PATH`) with heartbeat pings.
  - **Client (`ClientRemote`, `ctx.remote`)**: Mounts generated `/remote` namespaces, opens `$stream()` (`RemoteSnapshotStream`, `RemoteJournalStream`), and subscribes to forwarded Host events (`$on`) over `$events`.
  - **Access Control (`@deepseek-ai/dsh-api-remote-access`)**: Gates non-owner `PeerScope` calls and broadcast events via `ctx.remoteAccess`.
- **BFF Assembly (`@deepseek-ai/dsh-api-remotes`)**:
  - Forwards 31 allowlisted `emit` and `waterfall` Cordis events (`API_REMOTE_FORWARDED_EVENTS`, e.g. `approval/request`, `user-questions/request`, `llm/models-updated`, `plugin-manager/*`).
  - Client namespaces: `session`, `workspace`, `workspaceFiles`, `terminal`, `job`, `settings`, `credentials`, `account`, `commands`, `goals`, `schedule`, `llm`, `dynamic`, `pluginManager`, `mcpManager`, `pluginMarket`, `pluginInventory`, `subagents`, `web`, `permissionPresets`, `userQuestions`, `officeKit`, `actionCards`, `pluginRecommendations`, `messageFeedback`, `sessionFeedback`, `fileUploads`, `sessionReferences`, `sessionStatus`, `toolResults`, `connectorAccounts`, `productAnalytics`, `agentPresets`, `agentTeams`.
- **Key Controllers**:
  - `session-controller` (`session`): `list`, `search`, `create`, `selectModel`, `modelCatalog`, `openWorkspacePath`, `rename`, `fork`, `prompt`, `attachment`, `updateQueue`, `cancel`, `page`, `projections`.
  - `workspace-controller` (`workspace`): `create`, `initializeDefault`, `rename`, `delete`, `insertBefore`, `insertSessionBefore`, `archiveSession`, `unarchiveSession`, `pinSession`, `unpinSession`.
  - `workspace-files`: `stat`, paged `read`, `list`, `search`, `changes` stream.
  - `terminal-controller` (`terminal`): Session-owned shells and output streams.
  - `job-controller` (`job`): Background job streams and `kill`.
  - `settings-controller` (`settings`, `credentials`): Redacted reads and path-addressed writes.

## 2. JSON-RPC SDK (`packages/sdk/` & `python/`)

- **Protocol (`@deepseek-ai/dsh-sdk-protocol`)**: Newline-delimited JSON-RPC over stdio (`JsonRpcLineTransport`, `serverInfo.name = 'deepseek-harness-sdk-runtime'`).
  - **Client → Server Requests**: `initialize`, `session/prompt`, `session/query`, `session/resume`, `session/wait`, `session/working-directory/get`, `session/working-directory/set`, `shutdown`.
  - **Server → Client Requests**: `approval/request`, `user-question/ask`.
  - **Notifications**: `session.event`, `session.status`, `session.query.completed`, `subagent.started`, `subagent.finished`, `user-question.cancelled`.
- **TypeScript Client (`@deepseek-ai/dsh-sdk-client`)**: `DeepSeekHarness` & `HarnessClient` spawn `dsh --profile sdk`.
- **Python SDK (`python/README.md`)**: `deepseek-harness-sdk` (`deepseek_harness`) and `deepseek-harness-runtime-bin` speak the same stdio JSON-RPC protocol.

## 3. Agent Client Protocol (`packages/acp/`)

- **`@deepseek-ai/dsh-acp`**: Automation-only ACP v1 JSON-RPC stdio server launched via `pnpm dsh --profile acp` (`agentInfo.name = 'deepseek-harness-acp'`).
- Supports concurrent isolated sessions per connection: `initialize`, `authenticate`, `session/new`, `session/list`, `session/resume`, `session/close`, `session/set_config_option` (`model`, `reasoning_effort`), `session/prompt`, `session/cancel`, and `session/request_permission`.

## 4. MCP External Tool Integration (`packages/mcp/`)

- **`@deepseek-ai/dsh-mcp-client`**: Connects to external MCP servers via `stdio` or `streamable-http`; registers tools on `ctx.tools` as `mcp__<serverName>__<rawName>`, with `eager` or `on-demand` (`load_tools`) loading, `${credential:REF}` expansion, OAuth, and auto-reconnect.
- **`@deepseek-ai/dsh-mcp-manager`**: Manages live `dsh-mcp-client` fleets (`enable`/`disable`/`restart`/`probe`/`watch`).
- **`@deepseek-ai/dsh-mcp-resources`**: Registers `list_mcp_resources`, `list_mcp_resource_templates`, and `read_mcp_resource`.

## 5. LLM Provider Layer (`packages/llm/`)

- **Core (`@deepseek-ai/dsh-llm`, `ctx.llm`)**: `LlmRuntime` + `LlmAdapter` (`stream()`, `prepareCall()`, `listModels()`, `resolveModel()`), interceptable via `llm/stream`.
- **DeepSeek Native (`@deepseek-ai/dsh-llm-deepseek`)**:
  - Anthropic-compatible `/v1/messages` & `/v1/files` transport; default base URL `https://api.deepseek.com/anthropic` (overridable via `DEEPSEEK_BASE_URL`).
  - Default catalog: `deepseek-flash` (`DeepSeek-V4.1-Flash`, 1M context, text + image) and `deepseek-v4-pro` (`DeepSeek-V4-Pro`, 1M context, text-only), plus pass-through for unlisted model IDs.
  - Auth routes: `deepseek-official` (`x-api-key`) and `deepseek-account` (`x-dsh-auth-token`).
- **Multi-Provider (`@deepseek-ai/dsh-llm-pi-ai`)**:
  - 42 built-in providers (`anthropic`, `openai`, `google`, `openrouter`, `groq`, `mistral`, `xai`, `amazon-bedrock`, `azure`, etc.) plus custom routes across 4 wire protocols: `openai-completions`, `openai-responses`, `anthropic-messages`, `google-generative-ai`.
