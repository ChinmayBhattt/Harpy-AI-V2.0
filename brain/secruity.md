# Security Model

Harpy AI enforces defense-in-depth across process execution, tool loops, credentials, and wire redaction.

## 1. Process Sandboxing (`packages/sandbox/`)

- **Confinement Seam (`packages/sandbox/sandbox/`)**: `SandboxProvider` (`ctx.sandbox`) exposes `confine(argv, policy, signal)` for modes:
  - `read-only` (default)
  - `workspace-write`
  - `danger-full-access`
  - **Fail-closed guarantee**: Throws `SandboxUnavailableError` (`SANDBOX_UNAVAILABLE`) or `SandboxPreparationError` rather than silently falling back to unconfined execution.
- **Policy Resolver (`packages/sandbox/sandbox-policy/`)**: `SandboxPolicyService` (`ctx.sandboxPolicy`) resolves per-call `SandboxExecutionPolicy` (`explicit override > sandbox/mode projection > deployment default`) and `workspaceRoot`.
- **OS Backends (`packages/sandbox/sandbox-local/`, `sandbox-windows-acl/`)**:
  - **Linux**: Probes `bwrap` (`--ro-bind / / --dev /dev --unshare-pid --proc /proc --die-with-parent`, `--bind` for writable roots) then `landlock` (`@deepseek-ai/node-addon-system/landlock-run`).
  - **macOS**: `seatbelt` (`sandbox-exec -p` SBPL profile denying `file-write*` except `/dev/null` and explicit `writableRoots`).
  - **Windows**: `AclSandbox` (`WRITE_RESTRICTED` Win32 token at Low integrity, deterministic `workspaceWriteSid` DACL ACEs, and revocable per-session `tempWriteSid`).

## 2. Loop & Tool Guards (`packages/guard/`)

- **Repeat-Tool Reminder (`packages/guard/repeat-tool-reminder/`)**: Advisory `tools/post-execute` observer; canonicalizes arguments via deep key-sort, tracks consecutive identical calls per `Agent`, and injects a `UserMessage` at configurable `thresholds` (default `[3, 5, 8]`).
- **Timeout Policy (`packages/guard/timeout-policy/`)**: Wraps `tools/execute` for tools declaring `timeoutMs` using `deadline(exec.signal, timeoutMs, 'TOOL_TIMEOUT')`, returning a structured `TOOL_TIMEOUT` result on expiry.

## 3. Credentials, Auth & Secret Redaction

- **Credential Seam (`packages/credentials/credentials/`)**: `CredentialProvider` (`ctx.credentials`) separates `CredentialRef` (env var) from `CredentialKey` (`<scope>/<id>`). UIs call `describe()` / `listRecords()`, which never return secret values.
- **Local Credential Store (`packages/credentials/credentials-local/`)**:
  - Persists `DOCUMENT_VERSION = 1` at `$DSH_HOME/.credentials.yaml` (`0o600` file, `0o700` dir).
  - Precedence: `.credentials.yaml` (`file`) > process `env` > `<cwd>/.env` (`project-env`) > `$DSH_HOME/.env` (`user-env`).
  - Refuses files readable by group/others (`assertOwnerOnly`), serializes writes via `withFileLock` + `writeFileAtomic`, and strips offending lines from YAML parse errors.
- **Interactive Authorization (`packages/credentials/authorization/`)**: `AuthorizationService` (`ctx.authorization`) serializes human auth attempts per `CredentialKey` and verifies `credentials/record-updated` commit before reporting `authorized`.
- **DeepSeek Account & Auth (`packages/account/`)**:
  - `DeepSeekAccount` stores platform grants in `ctx.credentials`, marks `requestHeaders` as `.role('secret')`, and restricts inference token release to `inferenceOrigin`.
  - `DeepSeekAuth` (`ctx.deepseekAuth`) rejects embedded URL credentials and omits secrets from `DeepSeekAuthError`.
- **Settings Redaction (`packages/settings/settings/`)**: `redactSecrets(schema, value)` strips all Schemastery `role('secret')` fields before wire responses and emits a `secrets` sidecar; UIs mutate via path-addressed `SettingsPathOp` (`set`/`unset`) so redacted reads never overwrite stored secrets.
- **Desktop & Web Auth**:
  - Desktop (`apps/desktop`) authenticates Host HTTP/WS via a per-launch random `desktop-auth` credential (`dsh-desktop-session` cookie).
  - Web supports tokenized URL auto-login and browser pairing (`Settings → Remote connection`).
