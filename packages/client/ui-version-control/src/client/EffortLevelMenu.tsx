/**
 * Effort level selector (`Low` | `Medium` | `High` | `Extra`) inside the
 * conversation composer's model & reasoning menu.
 */

import { useEffect, useState } from 'react'
import { IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import css from './EffortLevelMenu.module.css'

export type EffortLevel = 'low' | 'medium' | 'high' | 'extra'

const STORAGE_KEY = 'harpy.effortLevel.v1'

const EFFORT_OPTIONS: ReadonlyArray<{
  level: EffortLevel
  label: string
  desc: string
  tokensLabel: string
}> = [
  { level: 'low', label: 'Low', desc: 'Fast, concise replies', tokensLabel: '1K tok' },
  { level: 'medium', label: 'Medium', desc: 'Balanced speed & depth', tokensLabel: '4K tok' },
  { level: 'high', label: 'High', desc: 'Detailed, thorough reasoning', tokensLabel: '8K tok' },
  { level: 'extra', label: 'Extra', desc: 'Maximum depth & detail', tokensLabel: '16K tok' },
]

const listeners = new Set<(level: EffortLevel) => void>()

function readCachedEffort(): EffortLevel {
  try {
    const val = localStorage.getItem(STORAGE_KEY)
    if (val === 'low' || val === 'medium' || val === 'high' || val === 'extra') return val
  } catch {
    // Ignore storage errors.
  }
  return 'medium'
}

function broadcastEffort(level: EffortLevel): void {
  try {
    localStorage.setItem(STORAGE_KEY, level)
  } catch {
    // Ignore storage errors.
  }
  for (const fn of listeners) fn(level)
}

function useEffortLevel(): [EffortLevel, (next: EffortLevel) => Promise<void>] {
  const [level, setLevel] = useState<EffortLevel>(readCachedEffort)

  useEffect(() => {
    listeners.add(setLevel)
    void fetch('/api/vcs/effort', { credentials: 'include', cache: 'no-store' })
      .then(async res => (res.ok ? await res.json() as { level?: EffortLevel } : undefined))
      .then((data) => {
        if (data?.level) broadcastEffort(data.level)
      })
      .catch(() => {})
    return () => {
      listeners.delete(setLevel)
    }
  }, [])

  const update = async (next: EffortLevel): Promise<void> => {
    broadcastEffort(next)
    const response = await fetch('/api/vcs/effort', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level: next }),
    })
    if (!response.ok) {
      throw new Error(`Failed to save effort level (${response.status})`)
    }
  }

  return [level, update]
}

export type EffortLevelOptionProps = PropsRuntime<'conversation.input.model.options'> & PropsLocale<'vcs.ui'>
export type EffortLevelPaneProps = PropsRuntime<'conversation.input.model.pane'> & PropsLocale<'vcs.ui'>

/** Summary row rendered inside the composer's model menu. */
export function EffortLevelOption({ locked, openPane }: EffortLevelOptionProps) {
  const [level] = useEffortLevel()
  const label = EFFORT_OPTIONS.find(o => o.level === level)?.label ?? 'Medium'

  return (
    <button
      type="button"
      role="menuitem"
      className={css.summary}
      data-model-menu-pane="effort-level"
      disabled={locked}
      onClick={() => { openPane({ key: 'effort-level', title: 'Effort level' }) }}
    >
      <span className={css.summaryLabel}>Effort level</span>
      <span className={css.state}>{label}</span>
      <IconChevronRightOutlineRegular className={css.chevron} aria-hidden="true" />
    </button>
  )
}

/** Sub-pane rendered when clicking Effort level in the model menu. */
export function EffortLevelPane({ locked, dismiss, reportFailure }: EffortLevelPaneProps) {
  const [level, update] = useEffortLevel()
  const [saving, setSaving] = useState(false)

  const select = (next: EffortLevel): void => {
    setSaving(true)
    void update(next)
      .then(() => { dismiss() })
      .catch((err: unknown) => {
        reportFailure(err instanceof Error ? err.message : String(err))
      })
      .finally(() => { setSaving(false) })
  }

  return (
    <div className={css.pane} role="radiogroup" aria-label="Effort level">
      {EFFORT_OPTIONS.map((opt) => {
        const active = opt.level === level
        return (
          <button
            key={opt.level}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={locked || saving}
            className={`${css.option} ${active ? css.optionActive : ''}`}
            onClick={() => { select(opt.level) }}
          >
            <div className={css.optionInfo}>
              <span className={css.optionTitle}>{opt.label}</span>
              <span className={css.optionDesc}>{opt.desc}</span>
            </div>
            <span className={css.optionTokens}>{opt.tokensLabel}</span>
          </button>
        )
      })}
    </div>
  )
}
