/**
 * Full-page `Your library` workspace: displays all generated images, PDFs,
 * Word documents, spreadsheets, slides, and interactive canvases with preview and download.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import styles from './ProjectsLibrary.module.css'

type LibraryCategory = 'image' | 'pdf' | 'docx' | 'sheet' | 'slides' | 'canvas'
type FilterCategory = 'all' | LibraryCategory

interface LibraryItem {
  id: string
  name: string
  category: LibraryCategory
  ext: string
  bytes: number
  updatedAt: string
  path: string
  source: string
}

export type LibraryPageProps = PropsRuntime<'main'> & PropsLocale<'vcs.ui'>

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

function categoryBadge(cat: LibraryCategory): string {
  switch (cat) {
    case 'image': return 'IMAGE'
    case 'pdf': return 'PDF'
    case 'docx': return 'DOCX'
    case 'sheet': return 'SHEET'
    case 'slides': return 'SLIDES'
    case 'canvas': return 'CANVAS'
  }
}

/** Render the Your library workspace page. */
export function LibraryPage({ t }: LibraryPageProps) {
  const [items, setItems] = useState<LibraryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [category, setCategory] = useState<FilterCategory>('all')
  const [search, setSearch] = useState('')
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/vcs/library', { credentials: 'include' })
      const data = await response.json().catch(() => ({})) as { items?: LibraryItem[]; error?: string }
      if (!response.ok) throw new Error(data.error || `Failed (${response.status})`)
      setItems(data.items ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter((item) => {
      if (category !== 'all' && item.category !== category) return false
      if (!q) return true
      return item.name.toLowerCase().includes(q) || item.source.toLowerCase().includes(q)
    })
  }, [items, category, search])

  const handleDelete = async (item: LibraryItem) => {
    try {
      const response = await fetch('/api/vcs/library/delete', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: item.path }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string }
        throw new Error(data.error || 'Delete failed')
      }
      setItems(prev => prev.filter(x => x.id !== item.id))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const counts = useMemo(() => {
    const map: Record<FilterCategory, number> = {
      all: items.length,
      image: 0,
      pdf: 0,
      docx: 0,
      sheet: 0,
      slides: 0,
      canvas: 0,
    }
    for (const item of items) map[item.category] += 1
    return map
  }, [items])

  const tabs: ReadonlyArray<{ id: FilterCategory; label: string }> = [
    { id: 'all', label: t('library.filterAll') },
    { id: 'image', label: t('library.filterImages') },
    { id: 'pdf', label: t('library.filterPdf') },
    { id: 'docx', label: t('library.filterDocs') },
    { id: 'sheet', label: t('library.filterSheets') },
    { id: 'slides', label: t('library.filterSlides') },
    { id: 'canvas', label: t('library.filterCanvas') },
  ]

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>{t('library.title')}</h1>
          <p className={styles.subtitle}>{t('library.subtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <button type="button" className={styles.btn} onClick={() => { void refresh() }} disabled={loading}>
            {t('common.refresh')}
          </button>
        </div>
      </header>

      <div className={styles.tabs}>
        {tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            className={`${styles.tab} ${category === tab.id ? styles.tabActive : ''}`}
            onClick={() => { setCategory(tab.id) }}
          >
            <span>{tab.label}</span>
            <span className={styles.tabCount}>{counts[tab.id]}</span>
          </button>
        ))}
      </div>

      <div className={styles.body}>
        {error && <div className={styles.errorBanner}>{error}</div>}

        <div className={styles.toolbar}>
          <input
            className={styles.input}
            placeholder={t('library.searchPlaceholder')}
            value={search}
            onChange={(e) => { setSearch(e.target.value) }}
          />
        </div>

        {loading && items.length === 0 ? (
          <div className={styles.emptyState}>{t('common.loading')}</div>
        ) : filtered.length === 0 ? (
          <div className={styles.emptyState}>{t('library.empty')}</div>
        ) : (
          <div className={styles.libraryGrid}>
            {filtered.map((item) => {
              const fileUrl = `/api/vcs/library/file?path=${encodeURIComponent(item.path)}`
              const downloadUrl = `${fileUrl}&download=1`
              return (
                <div key={item.id} className={styles.card}>
                  {item.category === 'image' ? (
                    <a href={fileUrl} target="_blank" rel="noreferrer" className={styles.thumbLink}>
                      <img src={fileUrl} alt={item.name} className={styles.thumbImg} />
                    </a>
                  ) : (
                    <div className={styles.docPreview}>
                      <span className={styles.badge}>{categoryBadge(item.category)}</span>
                    </div>
                  )}

                  <div className={styles.titleBlock}>
                    <span className={styles.cardTitle} title={item.name}>
                      {item.name}
                    </span>
                    <span className={styles.metaText}>
                      {item.source} · {formatBytes(item.bytes)}
                    </span>
                  </div>

                  <div className={styles.cardActions}>
                    <a href={fileUrl} target="_blank" rel="noreferrer" className={`${styles.btnLink} ${styles.btnSm}`}>
                      {t('library.open')}
                    </a>
                    <a href={downloadUrl} className={`${styles.btnLink} ${styles.btnPrimary} ${styles.btnSm}`}>
                      {t('library.download')}
                    </a>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnDanger} ${styles.btnSm}`}
                      onClick={() => { void handleDelete(item) }}
                    >
                      {t('library.delete')}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
