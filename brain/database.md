# Database & Persistence Architecture

Harpy AI separates durable **Session Logs**, derived **Full-Text Search Indexes**, **Non-Session KV/Domain Storage**, and **Session Projection Caches**.

## 1. Session Persistence (`packages/session/`)

- **Logical Format**: Current version is `4` (`packages/session/session-format-catalog/src/generated.ts`). Static adjacent migration chain `v0 → v1 → v2 → v3 → v4`.
- **Persistence Seam (`packages/session/session-persistence/`)**:
  - `SessionPersistence` (`ctx.sessionPersistence`) and `SessionHandle` (`read`, `append`, `flush`, `close`).
  - Enforces `access: 'read' | 'write'` (single active writer per session), `SESSION_FORMAT_VERSION` validation, and `validateStoredEvents` (rejects unknown event types unless `ignorable: true`).
- **Checkpoint Policy (`packages/session/session-checkpoint-policy/`)**:
  - Wraps `llm/stream`, top-level `tools/execute`, and `agent/pre-step` to call `ctx.sessions.flush(session)` fail-closed before model dispatch or tool side effects.

### A. SQLite Segment Store (`packages/session/session-persistence-sqlite/`)
- **DB Location**: `<root>/.segments/sessions.sqlite` with atomic `0o600` routing markers at `<root>/.segments/<sha256(id)>.json`.
- **Metadata**: `SCHEMA_VERSION = 3`, `APPLICATION_ID = 0x44535043`.
- **Core Tables**:
  - `sessions`: Session metadata with virtual generated columns (`created_at`, `cwd`, `parent_session`, `origin`, `agent_preset`) extracted from JSON `header`, plus `last_opened_at` (added in `v3.sql`).
  - `segments`: Segment tree nodes with `segments_by_parent` index.
  - `segment_paths`: Materialized ancestor closure table.
  - `events`: Event-per-row append-only log (`UNIQUE(segment_id, seq)`), protected by `events_no_update` triggers. Supports inline (`codec IN (0, 1)`) and cold archived payloads (`codec = 254`).
  - `cold_segments`: Archive metadata (`segment_id`, `archive`, `sha256`, `bytes`).
- **Views**: `segment_extents`, `session_heads`, `session_segments`, `session_events`, `session_summary`.
- **Legacy Migration**: Lazily migrates legacy JSONL sessions via `LegacySessionMigration`.

### B. JSONL Backend (`packages/session/session-persistence-jsonl/`)
- Groups sessions by `projectKey(cwd)` (`--<slug>--` or `_no-cwd`) with injective `SessionId` encoding.
- Writes `.jsonl` or `.jsonl.zstd`, batches live writes up to `LIVE_WRITE_BATCH_MAX_DELAY_MS = 200` ms, acquires cross-process `SessionWriteLease`, and recovers torn tails.

## 2. Full-Text Query Index (`packages/session-query/session-query-sqlite/`)

- Disposable derived SQLite FTS5 index (`SCHEMA_VERSION = 8`, `APPLICATION_ID = 0x44534851`).
- **Persistent Tables**: `search_state`, `persisted_sessions`, `persisted_docs` (FTS5 `unicode61`).
- **Temp Tables**: `live_sessions`, `temp.live_docs` (FTS5). Incompatible schema versions reset derived tables in place.

## 3. Non-Session Storage (`packages/storage/`)

- **Storage Hub (`packages/storage/storage/`)**: `StorageBackend`, `KvFacet`, `KvUnit` (`single` vs `per-record` layouts, `compatibleVersions`).
- **SQLite KV (`packages/storage/storage-sqlite/`)**: `STORAGE_SQLITE_SCHEMA_VERSION = 1`, `0o600` file / `0o700` dir, `PRAGMA foreign_keys = ON`, `WAL` journal mode, `units` & `unit_globals` metadata tables, and per-table `u_<unit>_<table>` (`key`, `value` JSON).
- **JSON Atomic (`packages/storage/storage-json/`)**: Atomic whole-file replacement via `0o600` temp file (`wx`), `fsync`, `rename`, and directory `fsync`.
- **Domain Layer (`packages/storage/storage-domain/`)**: Zod-validated `defineDomain` / `domainTable` specs with `invalidRecords: 'backup-and-skip'` for disposable derived data.
- **Workspace Domain (`packages/workspace/workspace/`)**: `workspaceDomainSpec` (`version: 2`) storing `WorkspaceRecord` (`path`, `title`, `sessionIds`, `createdAt`, `updatedAt`) and global state (`defaultWorkspaceId`, `archivedSessionIds`, `pinnedSessionIds`, `pendingMutation`).

## 4. Session Projections & Cache (`packages/session/session-projection*`)

- **`SessionProjectionRegistry` (`ctx.sessionProjections`)**: Synchronous fold units (`sessionStats`, `turnOutline`, `sandboxMode`) updated on `session/event` with `Object.is` identity checks and `restoreFloor` truncation detection.
- **`SessionProjectionCache` (`ctx.sessionProjectionCache`)**: `session_projcache` domain (`version: 7`, `compatibleVersions: [3..6]`) bound to `CheckpointIdentity`; flushes `ctx.sessions` before writing to prevent cache-ahead-of-log.
