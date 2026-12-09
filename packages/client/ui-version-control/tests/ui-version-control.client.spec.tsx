import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as UiVersionControl from '../src/client/index.ts'

describe('ui-version-control client plugin', () => {
  it('registers Version Control sidebar entry below Automation tasks (order 20) and main slot', () => {
    const registeredSlots: Array<{ name: string; id?: string; key?: string; order?: number; label?: () => string }> = []
    const registeredLocales: string[] = []

    const ctx = new Context()
    ctx.provide('locale')
    ctx.provide('slots')
    ctx.set('locale', {
      register: (ns: string) => {
        registeredLocales.push(ns)
        return () => {}
      },
      bind: () => (key: string) => (key === 'panel' ? 'Version Control' : key),
    })
    ctx.set('slots', {
      inject: (_name: string, factory: () => () => void) => factory(),
      register: (opts: { name: string; id?: string; key?: string; order?: number; label?: () => string }) => {
        registeredSlots.push(opts)
        return () => {}
      },
    })

    UiVersionControl.apply(ctx)

    expect(registeredLocales).toContain('vcs.ui')
    const mainSlot = registeredSlots.find(s => s.name === 'main')
    expect(mainSlot?.key).toBe('version-control')

    const sidebarSlot = registeredSlots.find(s => s.name === 'sidebar.panellist')
    expect(sidebarSlot?.id).toBe('version-control')
    expect(sidebarSlot?.order).toBe(20)
    expect(sidebarSlot?.label?.()).toBe('Version Control')
  })
})
