/**
 * Browser entry for the Version Control UI plugin (`@deepseek-ai/dsh-client-ui-version-control`).
 * Registers the `Version Control` sidebar entry directly below `Automation tasks` (`order: 20`)
 * and its full-page workspace in the `main` slot.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { en, zh, type VersionControlKey } from './locales.ts'
import { EffortLevelOption, EffortLevelPane } from './EffortLevelMenu.tsx'
import { LibraryIcon } from './LibraryIcon.tsx'
import { LibraryPage } from './LibraryPage.tsx'
import { ProjectsIcon } from './ProjectsIcon.tsx'
import { ProjectsPage } from './ProjectsPage.tsx'
import { SkillsTab } from './SkillsTab.tsx'
import { StorageIcon } from './StorageIcon.tsx'
import { StorageSection } from './StorageSection.tsx'
import { VersionControlIcon } from './VersionControlIcon.tsx'
import { VersionControlPage } from './VersionControlPage.tsx'

const NS = 'vcs.ui'
const PANEL_ID = 'version-control' as MainPanelId
const PROJECTS_PANEL_ID = 'projects' as MainPanelId
const LIBRARY_PANEL_ID = 'library' as MainPanelId

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Version Control UI workspace copy. */
    'vcs.ui': VersionControlKey
  }
}

/** Required browser services for slots, locale, and sidebar/main registration. */
export const inject = ['slots', 'locale'] as const

/**
 * Mount the Version Control sidebar entry and full-page workspace.
 * @param ctx - browser Cordis context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'ui-version-control: dictionaries')
  const t = ctx.locale.bind(NS)

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
  }, VersionControlPage))

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 20,
    locale: NS,
    label: () => t('panel'),
  }, VersionControlIcon))

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PROJECTS_PANEL_ID,
    locale: NS,
  }, ProjectsPage))

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PROJECTS_PANEL_ID,
    order: 3,
    locale: NS,
    label: () => t('projects.panel'),
  }, ProjectsIcon))

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: LIBRARY_PANEL_ID,
    locale: NS,
  }, LibraryPage))

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: LIBRARY_PANEL_ID,
    order: 6,
    locale: NS,
    label: () => t('library.panel'),
  }, LibraryIcon))

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'storage',
    order: 45,
    locale: NS,
    label: () => t('storage.nav'),
  }, StorageSection))

  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon',
    id: 'storage',
    locale: NS,
  }, StorageIcon))

  ctx.slots.inject('conversation.input.model.options', () => ctx.slots.register({
    name: 'conversation.input.model.options',
    id: 'effort-level',
    order: 5,
    locale: NS,
  }, EffortLevelOption))

  ctx.slots.inject('conversation.input.model.pane', () => ctx.slots.register({
    name: 'conversation.input.model.pane',
    key: 'effort-level',
    locale: NS,
  }, EffortLevelPane))

  ctx.slots.inject('plugins.tab', () => ctx.slots.register({
    name: 'plugins.tab',
    id: 'skills',
    order: 30,
    locale: NS,
    label: () => 'Skills',
  }, SkillsTab))
}
