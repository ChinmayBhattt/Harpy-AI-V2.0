/**
 * Full-page `Projects` workspace: lists saved & auto-discovered websites/apps,
 * lets users open any project, and generates shareable `/username/project/code[...]` live links.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import styles from './ProjectsLibrary.module.css'

interface ProjectLiveLink {
  code: string
  username: string
  projectSlug: string
  urlPath: string
  createdAt: string
}

interface SavedProject {
  id: string
  name: string
  slug: string
  path: string
  description?: string
  kind: 'web' | 'app' | 'project'
  updatedAt: string
  liveLink?: ProjectLiveLink
}

export type ProjectsPageProps = PropsRuntime<'main'> & PropsLocale<'vcs.ui'>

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

/** Render the Projects workspace page. */
export function ProjectsPage({ t }: ProjectsPageProps) {
  const [projects, setProjects] = useState<SavedProject[]>([])
  const [defaultPath, setDefaultPath] = useState('')
  const [username, setUsername] = useState('user')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPath, setNewPath] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiJson<{
        projects: SavedProject[]
        defaultWorkspacePath: string
        username: string
      }>('/api/vcs/projects')
      setProjects(data.projects)
      setDefaultPath(data.defaultWorkspacePath)
      setUsername(data.username)
      setNewPath(prev => prev || data.defaultWorkspacePath)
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
    if (!q) return projects
    return projects.filter(p =>
      p.name.toLowerCase().includes(q)
      || p.path.toLowerCase().includes(q)
      || (p.description ?? '').toLowerCase().includes(q),
    )
  }, [projects, search])

  const handleAddProject = async () => {
    if (!newName.trim() || !newPath.trim()) return
    setBusyId('add')
    setError(null)
    try {
      await apiJson('/api/vcs/projects/add', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          path: newPath.trim(),
          description: newDesc.trim() || undefined,
        }),
      })
      setNewName('')
      setNewDesc('')
      setShowAdd(false)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  const handleCreateLiveLink = async (project: SavedProject) => {
    setBusyId(project.id)
    setError(null)
    try {
      const res = await apiJson<{ project: SavedProject }>('/api/vcs/projects/live-link', {
        method: 'POST',
        body: JSON.stringify({
          id: project.id,
          name: project.name,
          path: project.path,
          username,
        }),
      })
      setProjects(prev => prev.map(p => (p.id === project.id || p.path === project.path ? res.project : p)))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  const handleRevokeLink = async (project: SavedProject) => {
    setBusyId(project.id)
    setError(null)
    try {
      await apiJson('/api/vcs/projects/revoke-link', {
        method: 'POST',
        body: JSON.stringify({ id: project.id }),
      })
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  const handleRemove = async (project: SavedProject) => {
    setBusyId(project.id)
    setError(null)
    try {
      await apiJson('/api/vcs/projects/remove', {
        method: 'POST',
        body: JSON.stringify({ id: project.id }),
      })
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  const copyLiveUrl = async (project: SavedProject) => {
    if (!project.liveLink) return
    const fullUrl = `${window.location.origin}${project.liveLink.urlPath}`
    await navigator.clipboard.writeText(fullUrl).catch(() => {})
    setCopiedId(project.id)
    setTimeout(() => { setCopiedId(prev => (prev === project.id ? null : prev)) }, 2000)
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>{t('projects.title')}</h1>
          <p className={styles.subtitle}>{t('projects.subtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={() => {
              setNewPath(prev => prev || defaultPath)
              setShowAdd(v => !v)
            }}
          >
            + {t('projects.addBtn')}
          </button>
          <button type="button" className={styles.btn} onClick={() => { void refresh() }} disabled={loading}>
            {t('common.refresh')}
          </button>
        </div>
      </header>

      <div className={styles.body}>
        {error && <div className={styles.errorBanner}>{error}</div>}

        {showAdd && (
          <div className={styles.formCard}>
            <div className={styles.cardTitle}>{t('projects.addTitle')}</div>
            <div className={styles.formGrid}>
              <input
                className={styles.input}
                placeholder={t('projects.namePlaceholder')}
                value={newName}
                onChange={(e) => { setNewName(e.target.value) }}
              />
              <input
                className={styles.input}
                placeholder={t('projects.pathPlaceholder')}
                value={newPath}
                onChange={(e) => { setNewPath(e.target.value) }}
              />
              <input
                className={styles.input}
                placeholder={t('projects.descPlaceholder')}
                value={newDesc}
                onChange={(e) => { setNewDesc(e.target.value) }}
              />
            </div>
            <div className={styles.cardActions}>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={busyId === 'add' || !newName.trim() || !newPath.trim()}
                onClick={() => { void handleAddProject() }}
              >
                {t('projects.saveBtn')}
              </button>
              <button type="button" className={styles.btn} onClick={() => { setShowAdd(false) }}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        )}

        <div className={styles.toolbar}>
          <input
            className={styles.input}
            placeholder={t('projects.searchPlaceholder')}
            value={search}
            onChange={(e) => { setSearch(e.target.value) }}
          />
        </div>

        {loading && projects.length === 0 ? (
          <div className={styles.emptyState}>{t('common.loading')}</div>
        ) : filtered.length === 0 ? (
          <div className={styles.emptyState}>{t('projects.empty')}</div>
        ) : (
          <div className={styles.projectsGrid}>
            {filtered.map((project) => {
              const liveUrl = project.liveLink ? `${window.location.origin}${project.liveLink.urlPath}` : null
              const previewUrl = `/api/vcs/projects/preview/${encodeURIComponent(project.id)}?path=${encodeURIComponent(project.path)}`
              const isSaved = !project.id.startsWith('ws-') && !project.id.startsWith('auto-')
              return (
                <div key={project.id} className={styles.card}>
                  <div className={styles.cardTop}>
                    <div className={styles.titleBlock}>
                      <div className={styles.cardTitleRow}>
                        <span className={styles.cardTitle}>{project.name}</span>
                        <span className={styles.badge}>{project.kind.toUpperCase()}</span>
                      </div>
                      <span className={styles.pathText} title={project.path}>{project.path}</span>
                    </div>
                  </div>

                  {project.description && (
                    <div className={styles.metaText}>{project.description}</div>
                  )}

                  <div className={styles.cardActions}>
                    <a
                      href={previewUrl}
                      target="_blank"
                      rel="noreferrer"
                      className={styles.btnLink}
                    >
                      {t('projects.openProject')}
                    </a>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnPrimary}`}
                      disabled={busyId === project.id}
                      onClick={() => { void handleCreateLiveLink(project) }}
                    >
                      {project.liveLink ? t('projects.regenerateLink') : t('projects.createLiveLink')}
                    </button>
                    {isSaved && (
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnDanger}`}
                        disabled={busyId === project.id}
                        onClick={() => { void handleRemove(project) }}
                      >
                        {t('projects.remove')}
                      </button>
                    )}
                  </div>

                  {liveUrl && (
                    <div className={styles.liveBox}>
                      <div className={styles.liveHeader}>
                        <span className={styles.liveStatus}>
                          <span className={styles.liveDot} />
                          LIVE
                        </span>
                        <div className={styles.cardActions}>
                          <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => { void copyLiveUrl(project) }}>
                            {copiedId === project.id ? t('projects.copied') : t('projects.copyLink')}
                          </button>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnSm} ${styles.btnDanger}`}
                            disabled={busyId === project.id}
                            onClick={() => { void handleRevokeLink(project) }}
                          >
                            {t('projects.revokeLink')}
                          </button>
                        </div>
                      </div>
                      <a
                        href={liveUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.liveUrl}
                        title={liveUrl}
                      >
                        {liveUrl}
                      </a>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
