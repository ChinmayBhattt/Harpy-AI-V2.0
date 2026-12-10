/**
 * Command UI plugin, browser half: CommandUiRuntime (`ctx.commandUi`) owning the
 * capability-keyed directory cache, the '/' command source, the client
 * contribution registry, and the per-session popupSelect controllers; the
 * popupSelect shell self-registers into conversation.input.overlay with
 * per-session resolution.
 */
import { createElement } from 'react'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: pulls the 'conversation.input.overlay' SlotMap declaration (the
// key's owner) into this program so the overlay registration below typechecks
// against the real declaration — no runtime edge to ui-conversation.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { CommandUiRuntime } from './service.ts'
import type { PopupSelectInjected } from './PopupSelectView.tsx'
import { PopupSelectView } from './PopupSelectView.tsx'
import { en, ja, es, fr, de, ru, pt, zh, type CommandKey } from './locales.ts'

export { CommandUiRuntime } from './service.ts'
export { CommandDirectory } from './directory.ts'
export type { CommandDescriptor, DirectoryStatus } from './directory.ts'
export { filterOptions, PopupSelectController } from './popup.ts'
export type { PopupSelectDeps, PopupSpec, PopupState, TokenSegment } from './popup.ts'
export type { PopupSelectInjected, PopupSelectViewProps } from './PopupSelectView.tsx'
export type {
  ActionSpec, CommandContribution, CommandDecoration, CommandUiContract, CommandUiSpec, PopupSearchLabels, PopupSelectSpec,
  SelectConfirmation, SelectOption, SelectOptionGroup,
} from './contract.ts'
export type { CommandKey } from './locales.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    commandUi: CommandUiRuntime
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The menu rows' and the popupSelect shell's copy. */
    command: CommandKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'command'

/** Required services: the '/' source registry, session scopes, commands Remote, and locale registry. */
export const inject = ['inputTriggers', 'sessions', 'remote', 'remote.commands', 'locale']

/** Decorative image icon for the Create Image entry in the Add menu. */
function CreateImageIcon({ size = 16, className }: IconProps) {
  return createElement(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.75,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      className,
      'aria-hidden': true,
    },
    createElement('rect', { x: 3, y: 3, width: 18, height: 18, rx: 3 }),
    createElement('circle', { cx: 8.5, cy: 8.5, r: 1.5 }),
    createElement('path', { d: 'm21 15-5-5L5 21' }),
  )
}

/**
 * Mount the command service and its per-session popupSelect overlay.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-commands: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.plugin(CommandUiRuntime)
  ctx.inject(['slots', 'commandUi', 'sessions'], (scope: ClientContext) => {
    const command = scope.commandUi
    const sessions = scope.get('sessions') as ISessions
    const createActions: ReadonlyArray<{ name: string; labelKey: CommandKey; descKey: CommandKey }> = [
      { name: 'create-image', labelKey: 'label.createImage', descKey: 'description.createImage' },
      { name: 'create-pdf', labelKey: 'label.createPdf', descKey: 'description.createPdf' },
      { name: 'create-docx', labelKey: 'label.createDocx', descKey: 'description.createDocx' },
      { name: 'create-sheet', labelKey: 'label.createSheet', descKey: 'description.createSheet' },
      { name: 'create-slides', labelKey: 'label.createSlides', descKey: 'description.createSlides' },
      { name: 'create-canvas', labelKey: 'label.createCanvas', descKey: 'description.createCanvas' },
    ]
    for (const action of createActions) {
      scope.effect(() => command.register({
        name: action.name,
        label: () => t(action.labelKey),
        description: () => t(action.descKey),
        icon: CreateImageIcon,
        available: () => true,
        ui: { kind: 'action', run: () => {} },
      }), `ui-commands: ${action.name} action`)
    }

    scope.effect(() => {
      let active = true
      let disposers: Array<() => void> = []
      const loadSkills = (): void => {
        void fetch('/api/vcs/skills', { credentials: 'include', cache: 'no-store' })
          .then(async res => (res.ok ? await res.json() as { skills?: Array<{ name: string; description: string }> } : undefined))
          .then((data) => {
            if (!active || !data?.skills) return
            for (const dispose of disposers) dispose()
            disposers = data.skills.map(skill => command.register({
              name: skill.name,
              label: () => `/${skill.name}`,
              description: () => skill.description,
              icon: CreateImageIcon,
              available: () => true,
              ui: { kind: 'action', run: () => {} },
            }))
          })
          .catch(() => {})
      }
      loadSkills()
      window.addEventListener('harpy:skills-updated', loadSkills)
      return () => {
        active = false
        window.removeEventListener('harpy:skills-updated', loadSkills)
        for (const dispose of disposers) dispose()
        disposers = []
      }
    }, 'ui-commands: custom skills')
    scope.slots.inject('conversation.input.overlay', () => scope.slots.register({
      name: 'conversation.input.overlay',
      id: 'command-popup',
      order: 1,
      locale: NS,
      inject: (sessionId): PopupSelectInjected => {
        const actx = sessions.scope(sessionId)
        if (actx === undefined) throw new Error(`ui-commands: session "${String(sessionId)}" resolved no scope`)
        return { popup: command.popupFor(actx) }
      },
    }, PopupSelectView))
  })
}
