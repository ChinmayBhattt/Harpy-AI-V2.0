/**
 * Storage settings section (`Manage storage`): displays local chat history,
 * storage usage breakdown, cache cleanup, and individual / Delete All Chats actions.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import styles from './StorageSection.module.css'

interface StorageChatEntry {
  id: string
  workspace: string
  title: string
  bytes: number
  updatedAt: string
  archived: boolean
}

interface StorageSummary {
  dshHome: string
  totalBytes: number
  breakdown: {
    sessionsBytes: number
    attachmentsBytes: number
    cacheBytes: number
    logsBytes: number
    storagesBytes: number
    vcsBytes: number
  }
  sessionCount: number
  sessions: StorageChatEntry[]
}

export type StorageSectionProps = PropsRuntime<'settings.section'> & PropsLocale<'vcs.ui'>

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let idx = 0
  let value = bytes
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return iso
  }
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  })
  const data = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`)
  }
  return data
}

/** Render the Manage Storage settings panel. */
export function StorageSection({ t }: StorageSectionProps) {
  const [summary, setSummary] = useState<StorageSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false)
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiJson<StorageSummary>('/api/vcs/storage')
      setSummary(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const filteredSessions = useMemo(() => {
    const list = summary?.sessions ?? []
    const q = search.trim().toLowerCase()
    if (!q) return list
    return list.filter(s =>
      s.title.toLowerCase().includes(q)
      || s.workspace.toLowerCase().includes(q)
      || s.id.toLowerCase().includes(q),
    )
  }, [summary, search])

  const handleDeleteChat = async (sessionId: string) => {
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      const res = await apiJson<{ freedBytes: number }>('/api/vcs/storage/delete-chat', {
        method: 'POST',
        body: JSON.stringify({ sessionId }),
      })
      setNotice(t('storage.deletedOne', { size: formatBytes(res.freedBytes) }))
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteAll = async () => {
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      const res = await apiJson<{ deletedCount: number; freedBytes: number }>('/api/vcs/storage/delete-all-chats', {
        method: 'POST',
        body: '{}',
      })
      setConfirmDeleteAll(false)
      setNotice(t('storage.deletedAll', { count: String(res.deletedCount), size: formatBytes(res.freedBytes) }))
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleClearCache = async () => {
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      const res = await apiJson<{ freedBytes: number }>('/api/vcs/storage/clear-cache', {
        method: 'POST',
        body: '{}',
      })
      setNotice(t('storage.clearedCache', { size: formatBytes(res.freedBytes) }))
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.section}>
      <div className={styles.headerRow}>
        <div>
          <h2 className={styles.heading}>{t('storage.title')}</h2>
          <p className={styles.subheading}>{t('storage.subtitle')}</p>
        </div>
        <button type="button" className={styles.btn} disabled={loading || busy} onClick={() => { void refresh() }}>
          {t('common.refresh')}
        </button>
      </div>

      {notice && <div className={styles.notice}>{notice}</div>}
      {error && <div className={styles.error}>{error}</div>}

      <div className={styles.card}>
        <div className={styles.statsGrid}>
          <div className={styles.statBox}>
            <span className={styles.statLabel}>{t('storage.totalUsed')}</span>
            <span className={styles.statValue}>{summary ? formatBytes(summary.totalBytes) : '—'}</span>
          </div>
          <div className={styles.statBox}>
            <span className={styles.statLabel}>{t('storage.chatHistory')}</span>
            <span className={styles.statValue}>
              {summary ? `${summary.sessionCount} (${formatBytes(summary.breakdown.sessionsBytes)})` : '—'}
            </span>
          </div>
          <div className={styles.statBox}>
            <span className={styles.statLabel}>{t('storage.attachments')}</span>
            <span className={styles.statValue}>{summary ? formatBytes(summary.breakdown.attachmentsBytes) : '—'}</span>
          </div>
          <div className={styles.statBox}>
            <span className={styles.statLabel}>{t('storage.cacheLogs')}</span>
            <span className={styles.statValue}>
              {summary ? formatBytes(summary.breakdown.cacheBytes + summary.breakdown.logsBytes) : '—'}
            </span>
          </div>
        </div>

        <div className={styles.actionsBar}>
          <div className={styles.btnGroup}>
            <button type="button" className={styles.btn} disabled={busy || loading} onClick={() => { void handleClearCache() }}>
              {t('storage.clearCache')}
            </button>
          </div>
          <div className={styles.btnGroup}>
            <button
              type="button"
              className={`${styles.btn} ${styles.dangerBtn}`}
              disabled={busy || loading || (summary?.sessionCount ?? 0) === 0}
              onClick={() => { setConfirmDeleteAll(true) }}
            >
              {t('storage.deleteAll')}
            </button>
          </div>
        </div>

        {confirmDeleteAll && (
          <div className={styles.confirmBanner}>
            <span>{t('storage.confirmDeleteAll')}</span>
            <div className={styles.btnGroup}>
              <button type="button" className={styles.btn} disabled={busy} onClick={() => { setConfirmDeleteAll(false) }}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.dangerBtn}`}
                disabled={busy}
                onClick={() => { void handleDeleteAll() }}
              >
                {t('storage.confirmDeleteAllAction')}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className={styles.card}>
        <div className={styles.listHeader}>
          <h3 className={styles.listTitle}>{t('storage.chatsHeading')}</h3>
          <input
            type="text"
            className={styles.searchInput}
            placeholder={t('storage.searchPlaceholder')}
            value={search}
            onChange={(e) => { setSearch(e.target.value) }}
          />
        </div>

        {loading && !summary ? (
          <div className={styles.empty}>{t('common.loading')}</div>
        ) : filteredSessions.length === 0 ? (
          <div className={styles.empty}>{t('storage.empty')}</div>
        ) : (
          <div className={styles.chatList}>
            {filteredSessions.map((chat) => (
              <div key={chat.id} className={styles.chatRow}>
                <div className={styles.chatMeta}>
                  <span className={styles.chatTitle}>{chat.title}</span>
                  <span className={styles.chatSub}>
                    {chat.workspace} · {formatBytes(chat.bytes)} · {formatDate(chat.updatedAt)}
                  </span>
                </div>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.dangerBtn}`}
                  disabled={busy}
                  onClick={() => { void handleDeleteChat(chat.id) }}
                >
                  {t('storage.deleteOne')}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
