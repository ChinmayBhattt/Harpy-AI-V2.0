/**
 * Browser entry for the Version Control UI plugin (`@deepseek-ai/dsh-client-ui-version-control`).
 * Registers the `Version Control` sidebar entry directly below `Automation tasks` (`order: 20`)
 * and its full-page workspace in the `main` slot.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { en, zh, type VersionControlKey } from './locales.ts'
import { VersionControlIcon } from './VersionControlIcon.tsx'
import { VersionControlPage } from './VersionControlPage.tsx'

const NS = 'vcs.ui'
const PANEL_ID = 'version-control' as MainPanelId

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
}
