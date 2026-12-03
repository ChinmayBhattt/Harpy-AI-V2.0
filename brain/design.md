# Design System, Frontend Architecture & Branding

## 1. Frontend Architecture

### A. Chat Dashboard (`apps/web/` & `packages/client/`)
- **Stack**: React 19 + Vite 6 + TypeScript + Cordis DI + CSS Modules (no Tailwind or external UI component library).
- **Boot Flow**: `apps/web/src/main.ts` mounts `AppWebEntry` (`@deepseek-ai/dsh-client-web`) on `#root`, reading Host-injected `window.__DSH_BOOT__` (or Electron preload `dshDesktopBoot`), initializing `ClientModuleSystem`, and handing off to `@deepseek-ai/dsh-client-ui-renderer`.
- **Three-Layer Client Stack (`packages/client/AGENTS.md`)**:
  1. **Data Object Layer** (React-free): `client/connection`, `client/store` (`defineStore`, `createSnapshotStore`), `api/*-controller/client`.
  2. **Render Machinery**: `ui-renderer`, `ui-slots` (`ctx.slots.register`, `registerFactory`, `inject`), `ui-session`.
  3. **Presentation Plugins**: `packages/client/ui-*` receiving derived props (`PropsRuntime`, `PropsRenderSlots`, `PropsStore`, `inject`); shared controls live in `@deepseek-ai/dsh-client-ui-primitives`.

### B. Desktop Shell (`apps/desktop/`)
- **Electron 44**: Wraps `apps/web` (`dsh-app://app/`), spawns `apps/desktop-host` with `ELECTRON_RUN_AS_NODE=1`, uses `WebContentsView` for embedded Platform docs, `shared-texture` N-API addons for GPU frame forwarding, macOS vibrancy/`hiddenInset` traffic lights, and `electron-updater`.

### C. Platform Landing & Docs Portal (`platform-website/`)
- **Next.js 15 + React 19 (App Router)**: Landing page and interactive tool/skill catalog (`CatalogSection.tsx`, `HeroCanvas.tsx`, `CopyButton.tsx`) designed so visitors see Harpy AI documentation, architecture, and catalog before entering `/app` (the chat dashboard).

## 2. Design Tokens & Theme (`packages/client/ui-theme/`)

- **`design-platform.css`**: Defines `--dsw-static-*` palette tokens and `--dsw-alias-*` semantic tokens for light (`body`) and dark (`body[data-ds-dark-theme]`) modes:
  - **Warm Neutrals**: Ivory/parchment (`rgb(250, 246, 238)`) to deep obsidian/espresso (`rgb(20, 17, 15)`).
  - **Brand Gold Accents**: `--dsw-static-deepseek-100..900` (e.g. `rgb(212, 176, 106)` / `rgb(184, 145, 70)`).
- **`base.css` & `theme-settings.ts`**:
  - Typography: `--dsh-font-family-text-default`, `--dsw-font-family-brand` (bundled `Montserrat` WOFF2), `--dsh-font-family-code-default`.
  - Configurable font sizes (`text` 10–22px, `code` 10–16px, `terminal` 10–20px) and `preference` (`light | dark | system`).
  - Radii: `--dsw-radius-xs: 4px` through `--dsw-radius-panel: 28px`.
- **`platform-website/src/app/globals.css`**: Matches the dark obsidian-gold palette (`--bg: #110f0d`, `--surface: #1b1814`, `--accent: #d4af63`, `--accent-2: #b88c42`, `--text: #f4efe6`, `--text-muted: #9e9589`).

## 3. Layout & Harpy AI Branding

- **App Frame (`packages/client/ui-layout/`)**: Three-column `AppFrame` — collapsible left sidebar (264–420px / 56px rail / mobile drawer `<768px`), center `main` conversation slot, and right `rightbar` docking track (`ui-sidebar-right`, `ui-dockkit`: files, document/Office preview, terminal, sandboxed browser).
- **Harpy AI Identity**:
  - `apps/web/index.html`, `apps/web/vite.config.ts`, `apps/web/public/manifest.webmanifest`: Title and PWA name set to `Harpy AI`.
  - `packages/client/locale/src/locales/*.ts`: `'brand.localBuild': 'Harpy AI'` across all 8 locales (`en`, `zh`, `ja`, `de`, `es`, `fr`, `ru`, `pt`).
  - `packages/client/ui-brand-official/`: Official brand slots and interactive hero artwork (`'// Harpy AI — Autonomous Agent'`, `'Harpy.takeFlight()'`).
  - `platform-website/public/`: Circular Harpy emblem (`harpy-logo.png`) and classical *Harpy of Lorch* engraving (`harpy-art.jpg`).
