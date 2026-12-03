'use client'

import { useMemo, useState } from 'react'

type Category = 'core' | 'security' | 'workflow' | 'ui'

interface CatalogItem {
  id: string
  name: string
  type: 'Skill' | 'Package' | 'Workflow'
  category: Category
  description: string
}

const CATALOG_ITEMS: CatalogItem[] = [
  { id: 'dsh-core', name: 'Core Agent Loop', type: 'Package', category: 'core', description: 'Durable session lifecycle, tool dispatch, and typed event projections.' },
  { id: 'dsh-sandbox', name: 'Process Sandbox', type: 'Package', category: 'security', description: 'Confined execution with strict filesystem and network boundaries.' },
  { id: 'dsh-plan', name: 'Plan Canvas', type: 'Skill', category: 'workflow', description: 'Visual multi-step planning and dependency steering before edits.' },
  { id: 'dsh-guard', name: 'Loop & Tool Guards', type: 'Package', category: 'security', description: 'Runtime policy checks for permissions, secrets, and MCP calls.' },
  { id: 'dsh-subagent', name: 'Subagent Delegation', type: 'Workflow', category: 'workflow', description: 'Spawn isolated specialist agents for research, browser, or code review.' },
  { id: 'dsh-session', name: 'Session Projections', type: 'Package', category: 'core', description: 'Deterministic replay and recovery from structured session logs.' },
  { id: 'dsh-ui', name: 'Client UI & UX', type: 'Skill', category: 'ui', description: 'Responsive, locale-owned interface primitives and accessibility checks.' },
  { id: 'dsh-docs', name: 'Docs & Snapshots', type: 'Skill', category: 'ui', description: 'Keyless recorded-session snapshots and live documentation projection.' },
  { id: 'dsh-mcp', name: 'MCP Bridge', type: 'Package', category: 'core', description: 'Connect external tools and services through typed capability seams.' },
]

const PRESETS: { id: 'all' | Category; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'core', label: 'Core' },
  { id: 'security', label: 'Security' },
  { id: 'workflow', label: 'Workflows' },
  { id: 'ui', label: 'UI & Docs' },
]

export function CatalogSection() {
  const [preset, setPreset] = useState<'all' | Category>('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [copied, setCopied] = useState(false)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return CATALOG_ITEMS.filter((item) => {
      const matchesPreset = preset === 'all' || item.category === preset
      const matchesQuery =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      return matchesPreset && matchesQuery
    })
  }, [preset, query])

  const toggleItem = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const command = `pnpm dsh --profile ${preset === 'all' ? 'core' : preset}${selected.length ? ` --with ${selected.join(',')}` : ''}`

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <>
      <section id="catalog" className="section section-alt">
        <div className="container">
          <div className="section-eyebrow">Interactive Documentation &amp; Catalog</div>
          <h2 className="section-title">Start from a profile, then customize.</h2>
          <p className="section-lead">
            Select a preset or filter by capability to explore Harpy AI&apos;s skills, tools, and packages.
          </p>

          <div className="preset-row" role="tablist" aria-label="Profile presets">
            {PRESETS.map((p) => {
              const count = p.id === 'all' ? CATALOG_ITEMS.length : CATALOG_ITEMS.filter((i) => i.category === p.id).length
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`preset-pill ${preset === p.id ? 'active' : ''}`}
                  onClick={() => setPreset(p.id)}
                >
                  {p.label} <span>{count}</span>
                </button>
              )
            })}
          </div>

          <div className="catalog-search-wrap">
            <input
              id="catalog-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search skills, packages, or docs..."
              aria-label="Search catalog"
            />
          </div>

          <div className="catalog-grid">
            {filtered.map((item) => {
              const isSelected = selected.includes(item.id)
              return (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  className={`cat-card ${isSelected ? 'selected' : ''}`}
                  onClick={() => toggleItem(item.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      toggleItem(item.id)
                    }
                  }}
                >
                  <div className="cat-top">
                    <span className="cat-type">{item.type}</span>
                    <span className="cat-id">{item.id}</span>
                  </div>
                  <h4>{item.name}</h4>
                  <p>{item.description}</p>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {selected.length > 0 && (
        <div className="selection-bar">
          <div className="container selection-inner">
            <span>{selected.length} {selected.length === 1 ? 'item' : 'items'} selected</span>
            <code>{command}</code>
            <div className="selection-actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={copyCommand}>
                {copied ? 'Copied!' : 'Copy'}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected([])}>
                Clear
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
