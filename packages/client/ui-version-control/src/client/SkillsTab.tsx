/**
 * `Skills` tab contributed to the Plugins page (`plugins.tab` slot):
 * lets users create custom skills, upload `SKILL.md` or `.zip` skill bundles,
 * and invoke them in chat via `/<skill-name>`.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import styles from './ProjectsLibrary.module.css'

interface CustomSkillEntry {
  name: string
  description: string
  path: string
  content: string
  updatedAt: string
}

export type SkillsTabProps = PropsRuntime<'plugins.tab'> & PropsLocale<'vcs.ui'>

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

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const idx = result.indexOf(',')
      resolve(idx >= 0 ? result.slice(idx + 1) : result)
    }
    reader.onerror = () => { reject(new Error('Failed to read file')) }
    reader.readAsDataURL(file)
  })
}

/** Render the Skills management tab inside Plugins. */
export function SkillsTab(_props: SkillsTabProps) {
  const [skills, setSkills] = useState<CustomSkillEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [instructions, setInstructions] = useState('')
  const [search, setSearch] = useState('')
  const [copiedName, setCopiedName] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const notifySkillsUpdated = () => {
    window.dispatchEvent(new Event('harpy:skills-updated'))
  }

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiJson<{ skills: CustomSkillEntry[] }>('/api/vcs/skills')
      setSkills(data.skills)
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
    if (!q) return skills
    return skills.filter(s =>
      s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
    )
  }, [skills, search])

  const handleCreate = async () => {
    if (!name.trim() || !instructions.trim()) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await apiJson<{ skill: CustomSkillEntry }>('/api/vcs/skills/create', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          instructions,
        }),
      })
      setName('')
      setDescription('')
      setInstructions('')
      setShowCreate(false)
      setNotice(`Created skill /${res.skill.name}. Type /${res.skill.name} in chat to use it.`)
      notifySkillsUpdated()
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleUploadChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const contentBase64 = await fileToBase64(file)
      const res = await apiJson<{ skill: CustomSkillEntry }>('/api/vcs/skills/upload', {
        method: 'POST',
        body: JSON.stringify({ filename: file.name, contentBase64 }),
      })
      setNotice(`Added skill /${res.skill.name} from ${file.name}. Type /${res.skill.name} in chat to use it.`)
      notifySkillsUpdated()
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (skillName: string) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await apiJson('/api/vcs/skills/delete', {
        method: 'POST',
        body: JSON.stringify({ name: skillName }),
      })
      notifySkillsUpdated()
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const copyCommand = async (skillName: string) => {
    await navigator.clipboard.writeText(`/${skillName} `).catch(() => {})
    setCopiedName(skillName)
    setTimeout(() => { setCopiedName(prev => (prev === skillName ? null : prev)) }, 1800)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 4 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div className={styles.titleBlock}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>Custom Skills</div>
          <div className={styles.metaText}>
            Create skills or upload SKILL.md / .zip bundles. Invoke any skill in chat using <code style={{ color: '#e2b98b' }}>/skill-name</code>.
          </div>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={busy}
            onClick={() => { setShowCreate(v => !v) }}
          >
            + Create skill
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={busy}
            onClick={() => { fileInputRef.current?.click() }}
          >
            Upload SKILL.md / .zip
          </button>
          <button type="button" className={styles.btn} disabled={loading || busy} onClick={() => { void refresh() }}>
            Refresh
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.txt,.zip"
            style={{ display: 'none' }}
            onChange={(e) => { void handleUploadChange(e) }}
          />
        </div>
      </div>

      {notice && (
        <div style={{ padding: '9px 12px', borderRadius: 8, border: '1px solid rgba(212, 165, 116, 0.35)', background: 'rgba(212, 165, 116, 0.1)', fontSize: 12.5 }}>
          {notice}
        </div>
      )}
      {error && <div className={styles.errorBanner}>{error}</div>}

      {showCreate && (
        <div className={styles.formCard}>
          <div className={styles.cardTitle}>Create new skill</div>
          <div className={styles.formGrid}>
            <input
              className={styles.input}
              placeholder="Skill name (e.g. code-reviewer)"
              value={name}
              onChange={(e) => { setName(e.target.value) }}
            />
            <input
              className={styles.input}
              placeholder="Short description"
              value={description}
              onChange={(e) => { setDescription(e.target.value) }}
            />
          </div>
          <textarea
            className={styles.input}
            style={{ height: 130, padding: '10px 12px', resize: 'vertical', fontFamily: 'ui-monospace, monospace', fontSize: 12 }}
            placeholder="Write skill instructions (Markdown / SKILL.md body)..."
            value={instructions}
            onChange={(e) => { setInstructions(e.target.value) }}
          />
          <div className={styles.cardActions}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={busy || !name.trim() || !instructions.trim()}
              onClick={() => { void handleCreate() }}
            >
              Save skill
            </button>
            <button type="button" className={styles.btn} onClick={() => { setShowCreate(false) }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className={styles.toolbar}>
        <input
          className={styles.input}
          placeholder="Search skills..."
          value={search}
          onChange={(e) => { setSearch(e.target.value) }}
        />
      </div>

      {loading && skills.length === 0 ? (
        <div className={styles.emptyState}>Loading skills…</div>
      ) : filtered.length === 0 ? (
        <div className={styles.emptyState}>
          No custom skills yet. Click <strong>+ Create skill</strong> or <strong>Upload SKILL.md / .zip</strong> to add one.
        </div>
      ) : (
        <div className={styles.projectsGrid}>
          {filtered.map(skill => (
            <div key={skill.name} className={styles.card}>
              <div className={styles.cardTop}>
                <div className={styles.titleBlock}>
                  <div className={styles.cardTitleRow}>
                    <span className={styles.cardTitle}>{skill.name}</span>
                    <span className={styles.badge}>/{skill.name}</span>
                  </div>
                  <div className={styles.metaText}>{skill.description}</div>
                </div>
              </div>
              <div className={styles.pathText} title={skill.path}>{skill.path}</div>
              <div className={styles.cardActions}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSm} ${styles.btnPrimary}`}
                  onClick={() => { void copyCommand(skill.name) }}
                >
                  {copiedName === skill.name ? 'Copied' : `Copy /${skill.name}`}
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSm} ${styles.btnDanger}`}
                  disabled={busy}
                  onClick={() => { void handleDelete(skill.name) }}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
