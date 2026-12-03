# Technology Stack

## 1. Runtime & Package Management

- **Node.js**: `^24.22.3 || >=26.13.1` (`engines.node` in root `package.json`)
- **Package Manager**: `pnpm@11.28.5` (`pnpm-workspace.yaml` managing 450+ workspace projects across `packages/*/*`, `vendor/*`, `apps/*`, `native/*`, `website`, `benchmarks`, `python/sdk-runtime`)
- **Module System**: Pure ESM everywhere (`"type": "module"`)
- **Plugin Framework**: Vendored Cordis (`@deepseek-ai/cordis`, `@deepseek-ai/cosmokit`, `@deepseek-ai/schemastery` in `vendor/`)

## 2. Language, Typechecking & Validation

- **TypeScript**: `^6.0.3` (`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, `noImplicitOverride: true`, `target: "es2024"`, `moduleResolution: "bundler"`)
- **Schema Validation**: `zod` (`4.6.6`) for storage/API boundaries and `schemastery` for Cordis plugin configuration schemas
- **Native Addons**: `@deepseek-ai/node-addon-system` (`native/system/`) for OS-level sandboxing (Linux Landlock, Windows ACL, etc.) and `apps/desktop/native/shared-texture/` for Electron GPU frame forwarding

## 3. Build & Bundling

- **Library & Artifact Builds**: `tsdown` (`^0.22.2`) + `tsc` orchestrated by `scripts/build.ts`
- **Source Execution**: `tsx` (`^4.23.13`) — `dsh` runs from source via `node --import tsx/esm`
- **Web Frontend (`apps/web`)**: `vite` (`^6.4.3`), `@vitejs/plugin-react` (`^4.7.0`), `react` / `react-dom` (`^19.3.1`), CSS Modules
- **Desktop Shell (`apps/desktop`)**: `electron` (`^44.11.5`), `electron-builder` (`^26.17.0`)
- **Platform Portal (`platform-website`)**: `next` (`^15.3.0`), `react` (`^19.0.0`), App Router
- **Repo Docs (`website`)**: `vitepress` (`^1.6.4`), `mermaid` (`11.17.2`), `vue` (`3.5.42`)

## 4. Persistence & Data

- **Session & KV Storage**: SQLite (`better-sqlite3` / Node SQLite bindings), SQLite FTS5 (`unicode61`), and atomic JSONL / `.jsonl.zstd` logs
- **Configuration**: YAML (`cordis.yml`, `cordis.patch.yml`, `.credentials.yaml`)

## 5. Testing, Linting & Quality Gates

- **Test Runner**: `vitest` (`^4.1.11`) + `@vitest/coverage-v8` (CI requires 100% per-file coverage on `packages/*/*/src`)
- **Linter**: `oxlint` (`1.81.0`) + `oxlint-tsgolint` (`7.0.2001`)
- **Duplication & Hygiene**: `jscpd` (`^5.1.2`), `publint` (`^0.3.24`), `lefthook` (`^2.1.12`)
- **Test Modes**:
  - `pnpm run test` / `test:coverage`: Unit tests
  - `pnpm run test:snapshot`: Keyless recorded-session replay across shipped profiles
  - `pnpm run test:e2e`: Real-API tests (require `DEEPSEEK_API_KEY`)
  - `pnpm run test:expected`: Owner-local process expectations
