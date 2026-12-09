/**
 * Full-page Version Control workspace: Dashboard, Repositories, Source Control
 * (Git operations & diffs), Pull Requests, and streaming AI Git Assistant.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  streamVcsAiChat,
  vcsFetch,
  type GitBranchEntry,
  type GitCommitEntry,
  type GitHubPullRequest,
  type GitHubPullRequestComment,
  type GitHubPullRequestFile,
  type GitHubRepository,
  type GitStatusSummary,
  type VcsAiStreamEvent,
  type VcsDashboardData,
} from './api.ts'
import type {} from './locales.ts'
import css from './VersionControlPage.module.css'

type VcsTab = 'dashboard' | 'repositories' | 'git' | 'prs' | 'ai'

interface ChatItem {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly text: string
  readonly tools?: readonly { id: string; tool: string; summary: string; ok?: boolean }[]
  readonly confirmation?: { actionId: string; title: string; description: string; command: string }
}

/**
 * Render the Version Control workspace page inside Harpy AI's main panel.
 * @param props - runtime slot props including localized `t` translator.
 * @returns Version Control page element.
 */
export function VersionControlPage({ t }: PropsRuntime<'main'> & PropsLocale<'vcs.ui'>) {
  const [tab, setTab] = useState<VcsTab>('dashboard')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [dashboard, setDashboard] = useState<VcsDashboardData | null>(null)
  const [repos, setRepos] = useState<GitHubRepository[]>([])
  const [repoSearch, setRepoSearch] = useState('')
  const [repoFilter, setRepoFilter] = useState<'all' | 'public' | 'private'>('all')
  const [importPath, setImportPath] = useState('')

  // Connect modal
  const [tokenModalOpen, setTokenModalOpen] = useState(false)
  const [patInput, setPatInput] = useState('')

  // Create repo modal
  const [createRepoOpen, setCreateRepoOpen] = useState(false)
  const [newRepoName, setNewRepoName] = useState('')
  const [newRepoDesc, setNewRepoDesc] = useState('')
  const [newRepoPrivate, setNewRepoPrivate] = useState(false)
  const [newRepoInit, setNewRepoInit] = useState(true)
  const [newRepoGitignore, setNewRepoGitignore] = useState('')
  const [newRepoLicense, setNewRepoLicense] = useState('')
  const [newRepoClone, setNewRepoClone] = useState(true)

  // Git state
  const [gitStatus, setGitStatus] = useState<GitStatusSummary | null>(null)
  const [branches, setBranches] = useState<GitBranchEntry[]>([])
  const [commits, setCommits] = useState<GitCommitEntry[]>([])
  const [conflicts, setConflicts] = useState<Array<{ path: string; content: string }>>([])
  const [selectedDiff, setSelectedDiff] = useState<string>('')
  const [commitMessage, setCommitMessage] = useState('')
  const [conventional, setConventional] = useState(true)
  const [newBranchName, setNewBranchName] = useState('')

  // Pull Requests state
  const [prs, setPrs] = useState<GitHubPullRequest[]>([])
  const [prFilter, setPrFilter] = useState<'all' | 'open' | 'closed'>('all')
  const [selectedPr, setSelectedPr] = useState<{
    pullRequest: GitHubPullRequest
    files: GitHubPullRequestFile[]
    comments: GitHubPullRequestComment[]
  } | null>(null)
  const [createPrOpen, setCreatePrOpen] = useState(false)
  const [prHead, setPrHead] = useState('')
  const [prBase, setPrBase] = useState('main')
  const [prTitle, setPrTitle] = useState('')
  const [prBody, setPrBody] = useState('')
  const [prCommentText, setPrCommentText] = useState('')

  // AI Chat state
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiStreaming, setAiStreaming] = useState(false)
  const [chatItems, setChatItems] = useState<ChatItem[]>([])

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [statusRes, dashRes] = await Promise.all([
        vcsFetch<{ oauthConfigured: boolean }>('/status'),
        vcsFetch<VcsDashboardData>('/dashboard'),
      ])
      setDashboard({ ...dashRes, oauthConfigured: statusRes.oauthConfigured })
      setGitStatus(dashRes.gitStatus)
      setCommits([...dashRes.recentCommits])
      if (dashRes.gitStatus.branch) setPrHead(dashRes.gitStatus.branch)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  const loadRepositories = useCallback(async () => {
    try {
      const res = await vcsFetch<{ repositories: GitHubRepository[] }>('/repos')
      setRepos(res.repositories)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  const loadGitDetails = useCallback(async () => {
    try {
      const [st, br, lg, cf] = await Promise.all([
        vcsFetch<GitStatusSummary>('/git/status'),
        vcsFetch<{ branches: GitBranchEntry[] }>('/git/branches'),
        vcsFetch<{ commits: GitCommitEntry[] }>('/git/log'),
        vcsFetch<{ conflicts: Array<{ path: string; content: string }> }>('/git/conflicts'),
      ])
      setGitStatus(st)
      setBranches(br.branches)
      setCommits(lg.commits)
      setConflicts(cf.conflicts)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  const loadPullRequests = useCallback(async () => {
    try {
      const res = await vcsFetch<{ pullRequests: GitHubPullRequest[] }>(`/prs?state=${prFilter}`)
      setPrs(res.pullRequests)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [prFilter])

  useEffect(() => {
    void loadDashboard()
  }, [loadDashboard])

  useEffect(() => {
    if (tab === 'repositories') void loadRepositories()
    if (tab === 'git') void loadGitDetails()
    if (tab === 'prs') void loadPullRequests()
  }, [tab, loadRepositories, loadGitDetails, loadPullRequests])

  const filteredRepos = useMemo(() => {
    const q = repoSearch.trim().toLowerCase()
    return repos.filter((r) => {
      if (repoFilter === 'public' && r.private) return false
      if (repoFilter === 'private' && !r.private) return false
      if (!q) return true
      return (
        r.fullName.toLowerCase().includes(q)
        || (r.description ?? '').toLowerCase().includes(q)
        || (r.language ?? '').toLowerCase().includes(q)
      )
    })
  }, [repos, repoSearch, repoFilter])

  async function runAction(fn: () => Promise<void>, successMessage?: string) {
    setBusy(true)
    setError(null)
    try {
      await fn()
      if (successMessage) setNotice(successMessage)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleConnectToken() {
    await runAction(async () => {
      await vcsFetch('/github/connect-token', {
        method: 'POST',
        body: JSON.stringify({ mode: 'token', token: patInput }),
      })
      setPatInput('')
      setTokenModalOpen(false)
      await loadDashboard()
      if (tab === 'repositories') await loadRepositories()
    })
  }

  async function handleConnectGhCli() {
    await runAction(async () => {
      await vcsFetch('/github/connect-token', {
        method: 'POST',
        body: JSON.stringify({ mode: 'gh-cli' }),
      })
      setTokenModalOpen(false)
      await loadDashboard()
    })
  }

  async function handleDisconnect() {
    await runAction(async () => {
      await vcsFetch('/github/disconnect', { method: 'POST', body: '{}' })
      setRepos([])
      setPrs([])
      await loadDashboard()
    })
  }

  async function handleCreateRepo() {
    await runAction(async () => {
      await vcsFetch('/repos/create', {
        method: 'POST',
        body: JSON.stringify({
          name: newRepoName,
          description: newRepoDesc,
          private: newRepoPrivate,
          autoInit: newRepoInit,
          gitignoreTemplate: newRepoGitignore || undefined,
          licenseTemplate: newRepoLicense || undefined,
          cloneAndActivate: newRepoClone,
        }),
      })
      setCreateRepoOpen(false)
      setNewRepoName('')
      setNewRepoDesc('')
      await Promise.all([loadDashboard(), loadRepositories()])
    })
  }

  async function handleOpenDiff(filePath: string, staged: boolean) {
    await runAction(async () => {
      const res = await vcsFetch<{ diff: string }>(
        `/git/diff?staged=${String(staged)}&file=${encodeURIComponent(filePath)}`,
      )
      setSelectedDiff(res.diff || '(empty diff)')
    })
  }

  async function handleSendAiChat(promptOverride?: string) {
    const prompt = (promptOverride ?? aiPrompt).trim()
    if (!prompt || aiStreaming) return
    if (!promptOverride) setAiPrompt('')

    const userId = `u-${Date.now()}`
    const aiId = `a-${Date.now()}`
    setChatItems(prev => [
      ...prev,
      { id: userId, role: 'user', text: prompt },
      { id: aiId, role: 'assistant', text: '', tools: [] },
    ])
    setAiStreaming(true)
    setError(null)

    const updateAi = (updater: (item: ChatItem) => ChatItem) => {
      setChatItems(prev => prev.map(item => (item.id === aiId ? updater(item) : item)))
    }

    const history = chatItems
      .filter(item => item.text.trim().length > 0)
      .slice(-10)
      .map(item => ({ role: item.role, text: item.text }))

    try {
      await streamVcsAiChat(prompt, dashboard?.activeRepoPath, (ev: VcsAiStreamEvent) => {
        if (ev.type === 'tool_start') {
          updateAi(item => ({
            ...item,
            tools: [...(item.tools ?? []), { id: ev.id, tool: ev.tool, summary: ev.summary }],
          }))
        } else if (ev.type === 'tool_result') {
          updateAi(item => ({
            ...item,
            tools: (item.tools ?? []).map(tl => (tl.id === ev.id ? { ...tl, summary: ev.summary, ok: ev.ok } : tl)),
          }))
        } else if (ev.type === 'delta') {
          updateAi(item => ({ ...item, text: `${item.text}${ev.text}` }))
        } else if (ev.type === 'confirm_required') {
          updateAi(item => ({
            ...item,
            confirmation: {
              actionId: ev.actionId,
              title: ev.title,
              description: ev.description,
              command: ev.command,
            },
          }))
        } else if (ev.type === 'error') {
          updateAi(item => ({ ...item, text: ev.message }))
        }
      }, history)
      await loadDashboard()
    } catch (err: unknown) {
      updateAi(item => ({ ...item, text: err instanceof Error ? err.message : String(err) }))
    } finally {
      setAiStreaming(false)
    }
  }

  async function handleConfirmAiAction(actionId: string) {
    await runAction(async () => {
      const res = await vcsFetch<{ ok: boolean; summary: string }>('/ai/confirm', {
        method: 'POST',
        body: JSON.stringify({ actionId }),
      })
      setChatItems(prev => [
        ...prev,
        { id: `c-${Date.now()}`, role: 'assistant', text: res.summary },
      ])
      await loadDashboard()
    })
  }

  return (
    <div className={css.page}>
      <header className={css.header}>
        <div className={css.titleBlock}>
          <h1 className={css.title}>{t('title')}</h1>
          <p className={css.subtitle}>{t('subtitle')}</p>
        </div>

        <div className={css.headerActions}>
          <div className={css.accountPill}>
            <span className={`${css.statusDot} ${dashboard?.connected ? '' : css.statusDotOff}`} />
            {dashboard?.connected && dashboard.user ? (
              <>
                {dashboard.user.avatarUrl && (
                  <img className={css.avatar} src={dashboard.user.avatarUrl} alt={dashboard.user.login} />
                )}
                <span>@{dashboard.user.login}</span>
                <button type="button" className={css.btn} onClick={() =>{  setTokenModalOpen(true) }} disabled={busy}>
                  {t('auth.reconnect')}
                </button>
                <button type="button" className={`${css.btn} ${css.btnDanger}`} onClick={() => void handleDisconnect()} disabled={busy}>
                  {t('auth.disconnect')}
                </button>
              </>
            ) : (
              <>
                <span>{t('auth.disconnected')}</span>
                {dashboard?.oauthConfigured && (
                  <button
                    type="button"
                    className={`${css.btn} ${css.btnPrimary}`}
                    onClick={() => { window.location.assign('./api/vcs/github/oauth') }}
                  >
                    {t('auth.connectOAuth')}
                  </button>
                )}
                <button type="button" className={`${css.btn} ${css.btnPrimary}`} onClick={() =>{  setTokenModalOpen(true) }}>
                  {t('auth.connectToken')}
                </button>
              </>
            )}
          </div>

          <button type="button" className={css.btn} onClick={() => void loadDashboard()} disabled={loading || busy}>
            {t('common.refresh')}
          </button>
        </div>
      </header>

      <nav className={css.tabs} aria-label={t('title')}>
        {(['dashboard', 'repositories', 'git', 'prs', 'ai'] as const).map(key => (
          <button
            key={key}
            type="button"
            className={`${css.tabBtn} ${tab === key ? css.tabBtnActive : ''}`}
            onClick={() =>{  setTab(key) }}
          >
            {t(`tab.${key}`)}
          </button>
        ))}
      </nav>

      <main className={css.body}>
        {error && (
          <div className={css.bannerError} role="alert">
            <span>{error}</span>
            <button type="button" className={css.btn} onClick={() =>{  setError(null) }}>{t('common.close')}</button>
          </div>
        )}
        {notice && (
          <div className={css.bannerSuccess}>
            <span>{notice}</span>
            <button type="button" className={css.btn} onClick={() =>{  setNotice(null) }}>{t('common.close')}</button>
          </div>
        )}

        {loading && !dashboard ? (
          <p>{t('common.loading')}</p>
        ) : null}

        {tab === 'dashboard' && dashboard && (
          <>
            <div className={css.grid}>
              <div className={css.card}>
                <span className={css.cardLabel}>{t('dash.account')}</span>
                <span className={css.cardValue}>
                  {dashboard.connected && dashboard.user ? `@${dashboard.user.login}` : t('auth.disconnected')}
                </span>
              </div>
              <div className={css.card}>
                <span className={css.cardLabel}>{t('dash.totalRepos')}</span>
                <span className={css.cardValue}>{dashboard.totalRepositories}</span>
              </div>
              <div className={css.card}>
                <span className={css.cardLabel}>{t('dash.activeRepo')}</span>
                <span className={css.cardValue}>
                  {dashboard.activeRepoFullName || dashboard.activeRepoPath || t('dash.noRepo')}
                </span>
              </div>
              <div className={css.card}>
                <span className={css.cardLabel}>{t('dash.currentBranch')}</span>
                <span className={css.cardValue}>{dashboard.gitStatus.branch || '—'}</span>
              </div>
              <div className={css.card}>
                <span className={css.cardLabel}>{t('dash.latestCommit')}</span>
                <span className={css.cardValue}>
                  {dashboard.recentCommits[0]
                    ? `${dashboard.recentCommits[0].shortHash} · ${dashboard.recentCommits[0].subject}`
                    : '—'}
                </span>
              </div>
              <div className={css.card}>
                <span className={css.cardLabel}>{t('dash.pendingChanges')}</span>
                <span className={css.cardValue}>
                  {dashboard.gitStatus.clean ? t('dash.clean') : `${dashboard.gitStatus.files.length}`}
                </span>
              </div>
              <div className={css.card}>
                <span className={css.cardLabel}>{t('dash.openPrs')}</span>
                <span className={css.cardValue}>{dashboard.openPullRequests.length}</span>
              </div>
              <div className={css.card}>
                <span className={css.cardLabel}>{t('dash.syncStatus')}</span>
                <span className={css.cardValue}>
                  {t('dash.aheadBehind', {
                    ahead: String(dashboard.gitStatus.ahead),
                    behind: String(dashboard.gitStatus.behind),
                  })}
                </span>
              </div>
            </div>

            <div className={css.sectionGrid}>
              <section className={css.panel}>
                <h2 className={css.panelTitle}>{t('dash.recentCommits')}</h2>
                <div className={css.list}>
                  {dashboard.recentCommits.map(commit => (
                    <div key={commit.hash} className={css.listItem}>
                      <span>
                        <span className={css.mono}>{commit.shortHash}</span> {commit.subject}
                      </span>
                      <span className={css.cardLabel}>{commit.authorName}</span>
                    </div>
                  ))}
                  {dashboard.recentCommits.length === 0 && <span className={css.cardLabel}>—</span>}
                </div>
              </section>

              <section className={css.panel}>
                <h2 className={css.panelTitle}>{t('dash.uncommittedFiles')}</h2>
                <div className={css.list}>
                  {dashboard.gitStatus.files.map(file => (
                    <div key={`${file.path}-${file.staged}`} className={css.listItem}>
                      <span className={css.mono}>{file.path}</span>
                      <span className={css.badge}>{file.status}</span>
                    </div>
                  ))}
                  {dashboard.gitStatus.clean && <span className={css.cardLabel}>{t('dash.clean')}</span>}
                </div>
              </section>

              <section className={css.panel}>
                <h2 className={css.panelTitle}>{t('dash.activityTimeline')}</h2>
                <div className={css.list}>
                  {dashboard.activities.map(item => (
                    <div key={item.id} className={css.listItem}>
                      <span>{item.summary}</span>
                      <span className={css.cardLabel}>{new Date(item.timestamp).toLocaleTimeString()}</span>
                    </div>
                  ))}
                  {dashboard.activities.length === 0 && (
                    <span className={css.cardLabel}>{t('dash.noActivity')}</span>
                  )}
                </div>
              </section>
            </div>
          </>
        )}

        {tab === 'repositories' && (
          <>
            <div className={css.row}>
              <input
                className={css.input}
                value={importPath}
                onChange={(e) =>{  setImportPath(e.target.value) }}
                placeholder={t('repos.importPathPlaceholder')}
              />
              <button
                type="button"
                className={css.btn}
                disabled={busy || !importPath.trim()}
                onClick={() => void runAction(async () => {
                  await vcsFetch('/repos/select', {
                    method: 'POST',
                    body: JSON.stringify({ localPath: importPath.trim() }),
                  })
                  setImportPath('')
                  await loadDashboard()
                }, 'Active repository updated')}
              >
                {t('repos.importBtn')}
              </button>
              <button type="button" className={`${css.btn} ${css.btnPrimary}`} onClick={() =>{  setCreateRepoOpen(true) }}>
                {t('repos.newRepo')}
              </button>
            </div>

            <div className={css.row}>
              <input
                className={css.input}
                value={repoSearch}
                onChange={(e) =>{  setRepoSearch(e.target.value) }}
                placeholder={t('repos.searchPlaceholder')}
              />
              {(['all', 'public', 'private'] as const).map(f => (
                <button
                  key={f}
                  type="button"
                  className={`${css.btn} ${repoFilter === f ? css.btnPrimary : ''}`}
                  onClick={() =>{  setRepoFilter(f) }}
                >
                  {t(f === 'all' ? 'repos.filterAll' : f === 'public' ? 'repos.filterPublic' : 'repos.filterPrivate')}
                </button>
              ))}
            </div>

            <div className={css.list}>
              {filteredRepos.map(repo => (
                <div key={repo.id} className={css.listItem}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div className={css.row}>
                      <strong>{repo.fullName}</strong>
                      <span className={css.badge}>{repo.private ? t('common.private') : t('common.public')}</span>
                      {repo.language && <span className={css.badge}>{repo.language}</span>}
                      <span className={css.cardLabel}>★ {repo.stargazersCount}</span>
                      <span className={css.cardLabel}>{repo.defaultBranch}</span>
                    </div>
                    {repo.description && <span className={css.cardLabel}>{repo.description}</span>}
                  </div>
                  <div className={css.row}>
                    <button
                      type="button"
                      className={css.btn}
                      disabled={busy}
                      onClick={() => void runAction(async () => {
                        await vcsFetch('/repos/clone', {
                          method: 'POST',
                          body: JSON.stringify({ cloneUrl: repo.cloneUrl, fullName: repo.fullName }),
                        })
                        await loadDashboard()
                      }, `Cloned and activated ${repo.fullName}`)}
                    >
                      {t('repos.cloneBtn')}
                    </button>
                    <a className={css.btn} href={repo.htmlUrl} target="_blank" rel="noreferrer">
                      {t('repos.openGitHub')}
                    </a>
                  </div>
                </div>
              ))}
              {filteredRepos.length === 0 && <span className={css.cardLabel}>{t('repos.empty')}</span>}
            </div>
          </>
        )}

        {tab === 'git' && gitStatus && (
          <>
            <div className={css.row}>
              <button
                type="button"
                className={css.btn}
                disabled={busy}
                onClick={() => {
                  void runAction(async () => {
                    const res = await vcsFetch<{ output?: string }>('/git/fetch', {
                      method: 'POST',
                      body: JSON.stringify({ repoPath: dashboard?.activeRepoPath }),
                    })
                    await Promise.all([loadGitDetails(), loadDashboard()])
                    setNotice(res.output || 'Fetched remote updates')
                  })
                }}
              >
                {t('git.fetch')}
              </button>
              <button
                type="button"
                className={css.btn}
                disabled={busy}
                onClick={() => {
                  void runAction(async () => {
                    const res = await vcsFetch<{ output?: string }>('/git/pull', {
                      method: 'POST',
                      body: JSON.stringify({ repoPath: dashboard?.activeRepoPath }),
                    })
                    await Promise.all([loadGitDetails(), loadDashboard()])
                    setNotice(res.output || 'Pulled latest changes')
                  })
                }}
              >
                {t('git.pull')}
              </button>
              <button
                type="button"
                className={`${css.btn} ${css.btnPrimary}`}
                disabled={busy}
                onClick={() => {
                  void runAction(async () => {
                    const res = await vcsFetch<{ output?: string }>('/git/push', {
                      method: 'POST',
                      body: JSON.stringify({ repoPath: dashboard?.activeRepoPath }),
                    })
                    await Promise.all([loadGitDetails(), loadDashboard()])
                    setNotice(res.output || 'Pushed to origin')
                  })
                }}
              >
                {t('git.push')}
              </button>
              <button
                type="button"
                className={css.btn}
                disabled={busy}
                onClick={() => {
                  void runAction(async () => {
                    const st = await vcsFetch<GitStatusSummary>('/git/stage', {
                      method: 'POST',
                      body: JSON.stringify({ repoPath: dashboard?.activeRepoPath }),
                    })
                    await Promise.all([loadGitDetails(), loadDashboard()])
                    setNotice(`Staged changes (${st.stagedCount} staged)`)
                  })
                }}
              >
                {t('git.stageAll')}
              </button>
              <button
                type="button"
                className={css.btn}
                disabled={busy}
                onClick={() => {
                  void runAction(async () => {
                    await vcsFetch<GitStatusSummary>('/git/unstage', {
                      method: 'POST',
                      body: JSON.stringify({ repoPath: dashboard?.activeRepoPath }),
                    })
                    await Promise.all([loadGitDetails(), loadDashboard()])
                    setNotice('Unstaged all changes')
                  })
                }}
              >
                {t('git.unstageAll')}
              </button>
            </div>

            <div className={css.sectionGrid}>
              <section className={css.panel}>
                <h2 className={css.panelTitle}>{t('git.commitBtn')}</h2>
                <textarea
                  className={css.textarea}
                  value={commitMessage}
                  onChange={(e) =>{  setCommitMessage(e.target.value) }}
                  placeholder={t('git.commitMessage')}
                />
                <div className={css.row}>
                  <label className={css.row}>
                    <input type="checkbox" checked={conventional} onChange={(e) =>{  setConventional(e.target.checked) }} />
                    <span>{t('git.conventional')}</span>
                  </label>
                  <button
                    type="button"
                    className={css.btn}
                    disabled={busy}
                    onClick={() => void runAction(async () => {
                      const res = await vcsFetch<{ message: string }>('/ai/commit-message', {
                        method: 'POST',
                        body: JSON.stringify({ conventional }),
                      })
                      if (res.message) setCommitMessage(res.message)
                    })}
                  >
                    {t('git.aiCommit')}
                  </button>
                  <button
                    type="button"
                    className={`${css.btn} ${css.btnPrimary}`}
                    disabled={busy || !commitMessage.trim()}
                    onClick={() => void runAction(async () => {
                      await vcsFetch('/git/commit', {
                        method: 'POST',
                        body: JSON.stringify({ message: commitMessage }),
                      })
                      setCommitMessage('')
                      await loadGitDetails()
                    }, 'Committed changes')}
                  >
                    {t('git.commitBtn')}
                  </button>
                </div>

                <h3 className={css.panelTitle}>{t('git.staged')}</h3>
                <div className={css.list}>
                  {gitStatus.files.filter(f => f.staged).map(file => (
                    <div key={`s-${file.path}`} className={css.listItem}>
                      <button type="button" className={css.btn} onClick={() => void handleOpenDiff(file.path, true)}>
                        {file.path}
                      </button>
                      <button
                        type="button"
                        className={css.btn}
                        onClick={() => void runAction(async () => {
                          await vcsFetch('/git/unstage', { method: 'POST', body: JSON.stringify({ files: [file.path] }) })
                          await loadGitDetails()
                        })}
                      >
                        -
                      </button>
                    </div>
                  ))}
                </div>

                <h3 className={css.panelTitle}>{t('git.unstaged')}</h3>
                <div className={css.list}>
                  {gitStatus.files.filter(f => !f.staged && f.status !== 'conflicted').map(file => (
                    <div key={`u-${file.path}`} className={css.listItem}>
                      <button type="button" className={css.btn} onClick={() => void handleOpenDiff(file.path, false)}>
                        {file.path}
                      </button>
                      <button
                        type="button"
                        className={css.btn}
                        onClick={() => void runAction(async () => {
                          await vcsFetch('/git/stage', { method: 'POST', body: JSON.stringify({ files: [file.path] }) })
                          await loadGitDetails()
                        })}
                      >
                        +
                      </button>
                    </div>
                  ))}
                </div>

                {conflicts.length > 0 && (
                  <>
                    <h3 className={css.panelTitle}>{t('git.conflicts')}</h3>
                    <div className={css.list}>
                      {conflicts.map(c => (
                        <div key={c.path} className={css.listItem}>
                          <span className={css.mono}>{c.path}</span>
                          <div className={css.row}>
                            <button
                              type="button"
                              className={css.btn}
                              onClick={() => void runAction(async () => {
                                await vcsFetch('/git/conflicts/resolve', {
                                  method: 'POST',
                                  body: JSON.stringify({ filePath: c.path, strategy: 'ours' }),
                                })
                                await loadGitDetails()
                              })}
                            >
                              {t('git.resolveOurs')}
                            </button>
                            <button
                              type="button"
                              className={css.btn}
                              onClick={() => void runAction(async () => {
                                await vcsFetch('/git/conflicts/resolve', {
                                  method: 'POST',
                                  body: JSON.stringify({ filePath: c.path, strategy: 'theirs' }),
                                })
                                await loadGitDetails()
                              })}
                            >
                              {t('git.resolveTheirs')}
                            </button>
                            <button
                              type="button"
                              className={css.btn}
                              onClick={() => void runAction(async () => {
                                const res = await vcsFetch<{ suggestion: string; explanation: string }>('/ai/conflict-suggest', {
                                  method: 'POST',
                                  body: JSON.stringify({ filePath: c.path }),
                                })
                                setSelectedDiff(`${res.explanation}\n\n${res.suggestion}`)
                              })}
                            >
                              {t('git.aiSuggest')}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </section>

              <section className={css.panel}>
                <h2 className={css.panelTitle}>{t('git.diffTitle')}</h2>
                <pre className={css.diffBox}>{selectedDiff || t('git.noDiff')}</pre>

                <h2 className={css.panelTitle}>{t('git.branches')}</h2>
                <div className={css.row}>
                  <input
                    className={css.input}
                    value={newBranchName}
                    onChange={(e) =>{  setNewBranchName(e.target.value) }}
                    placeholder={t('git.newBranchPlaceholder')}
                  />
                  <button
                    type="button"
                    className={css.btn}
                    disabled={busy || !newBranchName.trim()}
                    onClick={() => void runAction(async () => {
                      await vcsFetch('/git/branch/create', {
                        method: 'POST',
                        body: JSON.stringify({ name: newBranchName.trim() }),
                      })
                      setNewBranchName('')
                      await loadGitDetails()
                    })}
                  >
                    {t('git.createBranch')}
                  </button>
                </div>
                <div className={css.list}>
                  {branches.filter(b => !b.remote).map(b => (
                    <div key={b.name} className={css.listItem}>
                      <button
                        type="button"
                        className={css.btn}
                        disabled={b.current || busy}
                        onClick={() => void runAction(async () => {
                          await vcsFetch('/git/branch/switch', { method: 'POST', body: JSON.stringify({ name: b.name }) })
                          await loadGitDetails()
                        })}
                      >
                        {b.current ? `* ${b.name}` : b.name}
                      </button>
                      {!b.current && (
                        <div className={css.row}>
                          <button
                            type="button"
                            className={css.btn}
                            disabled={busy}
                            onClick={() => void runAction(async () => {
                              await vcsFetch('/git/branch/merge', { method: 'POST', body: JSON.stringify({ sourceBranch: b.name }) })
                              await loadGitDetails()
                            })}
                          >
                            {t('git.mergeIntoCurrent')}
                          </button>
                          <button
                            type="button"
                            className={`${css.btn} ${css.btnDanger}`}
                            disabled={busy}
                            onClick={() => void runAction(async () => {
                              await vcsFetch('/git/branch/delete', {
                                method: 'POST',
                                body: JSON.stringify({ name: b.name, confirmed: true }),
                              })
                              await loadGitDetails()
                            })}
                          >
                            {t('git.deleteBranch')}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <h2 className={css.panelTitle}>{t('git.history')}</h2>
                <div className={css.list}>
                  {commits.map(c => (
                    <div key={c.hash} className={css.listItem}>
                      <span><span className={css.mono}>{c.shortHash}</span> {c.subject}</span>
                      <span className={css.cardLabel}>{c.authorName}</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </>
        )}

        {tab === 'prs' && (
          <>
            <div className={css.row}>
              {(['all', 'open', 'closed'] as const).map(st => (
                <button
                  key={st}
                  type="button"
                  className={`${css.btn} ${prFilter === st ? css.btnPrimary : ''}`}
                  onClick={() =>{  setPrFilter(st) }}
                >
                  {t(st === 'all' ? 'prs.filterAll' : st === 'open' ? 'prs.filterOpen' : 'prs.filterClosed')}
                </button>
              ))}
              <button type="button" className={`${css.btn} ${css.btnPrimary}`} onClick={() =>{  setCreatePrOpen(true) }}>
                {t('prs.newPr')}
              </button>
            </div>

            <div className={css.sectionGrid}>
              <section className={css.panel}>
                <div className={css.list}>
                  {prs.map(pr => (
                    <div key={pr.number} className={css.listItem}>
                      <button
                        type="button"
                        className={css.btn}
                        onClick={() => void runAction(async () => {
                          const detail = await vcsFetch<{
                            pullRequest: GitHubPullRequest
                            files: GitHubPullRequestFile[]
                            comments: GitHubPullRequestComment[]
                          }>(`/prs/detail?number=${pr.number}`)
                          setSelectedPr(detail)
                        })}
                      >
                        #{pr.number} {pr.title}
                      </button>
                      <span
                        className={`${css.badge} ${pr.merged ? css.badgeMerged : pr.state === 'open' ? css.badgeOpen : css.badgeClosed}`}
                      >
                        {pr.merged ? t('common.merged') : pr.state === 'open' ? t('common.open') : t('common.closed')}
                      </span>
                    </div>
                  ))}
                  {prs.length === 0 && <span className={css.cardLabel}>{t('prs.empty')}</span>}
                </div>
              </section>

              {selectedPr && (
                <section className={css.panel}>
                  <div className={css.panelHeader}>
                    <h2 className={css.panelTitle}>#{selectedPr.pullRequest.number} {selectedPr.pullRequest.title}</h2>
                    {selectedPr.pullRequest.state === 'open' && !selectedPr.pullRequest.merged && (
                      <div className={css.row}>
                        <button
                          type="button"
                          className={css.btn}
                          disabled={busy}
                          onClick={() => void runAction(async () => {
                            await vcsFetch('/prs/review', {
                              method: 'POST',
                              body: JSON.stringify({ number: selectedPr.pullRequest.number, event: 'APPROVE', body: 'Approved from Harpy AI' }),
                            })
                          }, 'Review approved')}
                        >
                          {t('prs.approve')}
                        </button>
                        <button
                          type="button"
                          className={`${css.btn} ${css.btnPrimary}`}
                          disabled={busy}
                          onClick={() => void runAction(async () => {
                            await vcsFetch('/prs/merge', {
                              method: 'POST',
                              body: JSON.stringify({ number: selectedPr.pullRequest.number, confirmed: true }),
                            })
                            await loadPullRequests()
                          }, 'Pull request merged')}
                        >
                          {t('prs.merge')}
                        </button>
                      </div>
                    )}
                  </div>

                  <p className={css.cardLabel}>
                    {selectedPr.pullRequest.headRef} → {selectedPr.pullRequest.baseRef}
                  </p>
                  {selectedPr.pullRequest.body && <p>{selectedPr.pullRequest.body}</p>}

                  <h3 className={css.panelTitle}>{t('prs.filesChanged')} ({selectedPr.files.length})</h3>
                  {selectedPr.files.map(f => (
                    <div key={f.filename}>
                      <div className={css.row}>
                        <span className={css.mono}>{f.filename}</span>
                        <span className={css.cardLabel}>+{f.additions} / -{f.deletions}</span>
                      </div>
                      {f.patch && <pre className={css.diffBox}>{f.patch}</pre>}
                    </div>
                  ))}

                  <h3 className={css.panelTitle}>{t('prs.comments')}</h3>
                  <div className={css.list}>
                    {selectedPr.comments.map(c => (
                      <div key={c.id} className={css.listItem}>
                        <span><strong>@{c.authorLogin}:</strong> {c.body}</span>
                      </div>
                    ))}
                  </div>
                  <div className={css.row}>
                    <input
                      className={css.input}
                      value={prCommentText}
                      onChange={(e) =>{  setPrCommentText(e.target.value) }}
                      placeholder={t('prs.commentPlaceholder')}
                    />
                    <button
                      type="button"
                      className={css.btn}
                      disabled={busy || !prCommentText.trim()}
                      onClick={() => void runAction(async () => {
                        const res = await vcsFetch<{ comment: GitHubPullRequestComment }>('/prs/comment', {
                          method: 'POST',
                          body: JSON.stringify({ number: selectedPr.pullRequest.number, body: prCommentText }),
                        })
                        setPrCommentText('')
                        setSelectedPr(prev => prev ? { ...prev, comments: [...prev.comments, res.comment] } : null)
                      })}
                    >
                      {t('prs.addComment')}
                    </button>
                  </div>
                </section>
              )}
            </div>
          </>
        )}

        {tab === 'ai' && (
          <section className={css.panel}>
            <h2 className={css.panelTitle}>{t('ai.title')}</h2>
            <p className={css.cardLabel}>{t('ai.subtitle')}</p>

            <div className={css.row} style={{ flexWrap: 'wrap' }}>
              {(['ai.quickRepoPush', 'ai.quickCommit', 'ai.quickBehind', 'ai.quickAnalyze'] as const).map(key => (
                <button
                  key={key}
                  type="button"
                  className={css.btn}
                  disabled={aiStreaming}
                  onClick={() => void handleSendAiChat(t(key))}
                >
                  {t(key)}
                </button>
              ))}
            </div>

            <div className={css.chatStream}>
              {chatItems.map(item => (
                <div key={item.id} className={item.role === 'user' ? css.chatMsgUser : css.chatMsgAi}>
                  {item.tools && item.tools.map(tl => (
                    <div key={tl.id} className={css.toolStep}>
                      <span>{tl.ok === true ? '✓' : tl.ok === false ? '✕' : '⋯'}</span>
                      <span>{tl.summary}</span>
                    </div>
                  ))}
                  {item.text && <div>{item.text}</div>}
                  {item.confirmation && (() => {
                    const conf = item.confirmation
                    return (
                      <div className={css.panel} style={{ marginTop: 8 }}>
                        <strong>{t('ai.confirmTitle')}: {conf.title}</strong>
                        <span className={css.cardLabel}>{conf.description}</span>
                        <code className={css.mono}>{conf.command}</code>
                        <button
                          type="button"
                          className={`${css.btn} ${css.btnDanger}`}
                          onClick={() => void handleConfirmAiAction(conf.actionId)}
                        >
                          {t('ai.confirmBtn')}
                        </button>
                      </div>
                    )
                  })()}
                </div>
              ))}
            </div>

            <div className={css.row}>
              <input
                className={css.input}
                value={aiPrompt}
                onChange={(e) =>{  setAiPrompt(e.target.value) }}
                placeholder={t('ai.placeholder')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void handleSendAiChat()
                  }
                }}
              />
              <button
                type="button"
                className={`${css.btn} ${css.btnPrimary}`}
                disabled={aiStreaming || !aiPrompt.trim()}
                onClick={() => void handleSendAiChat()}
              >
                {aiStreaming ? t('ai.running') : t('ai.send')}
              </button>
            </div>
          </section>
        )}
      </main>

      {tokenModalOpen && (
        <div className={css.modalBackdrop}>
          <div className={css.modal} role="dialog" aria-modal="true">
            <h2 className={css.panelTitle}>{t('auth.connectToken')}</h2>
            <p className={css.cardLabel}>{t('auth.tokenHelp')}</p>
            <input
              type="password"
              className={css.input}
              value={patInput}
              onChange={(e) =>{  setPatInput(e.target.value) }}
              placeholder={t('auth.tokenPlaceholder')}
            />
            <div className={css.row} style={{ justifyContent: 'flex-end' }}>
              <button type="button" className={css.btn} onClick={() =>{  setTokenModalOpen(false) }}>{t('auth.cancel')}</button>
              <button type="button" className={css.btn} onClick={() => void handleConnectGhCli()} disabled={busy}>
                {t('auth.connectGhCli')}
              </button>
              <button type="button" className={`${css.btn} ${css.btnPrimary}`} onClick={() => void handleConnectToken()} disabled={busy || !patInput.trim()}>
                {t('auth.submitToken')}
              </button>
            </div>
          </div>
        </div>
      )}

      {createRepoOpen && (
        <div className={css.modalBackdrop}>
          <div className={css.modal} role="dialog" aria-modal="true">
            <h2 className={css.panelTitle}>{t('repos.createTitle')}</h2>
            <input className={css.input} value={newRepoName} onChange={(e) =>{  setNewRepoName(e.target.value) }} placeholder={t('repos.nameLabel')} />
            <input className={css.input} value={newRepoDesc} onChange={(e) =>{  setNewRepoDesc(e.target.value) }} placeholder={t('repos.descLabel')} />
            <select className={css.select} value={newRepoPrivate ? 'private' : 'public'} onChange={(e) =>{  setNewRepoPrivate(e.target.value === 'private') }}>
              <option value="public">{t('common.public')}</option>
              <option value="private">{t('common.private')}</option>
            </select>
            <input className={css.input} value={newRepoGitignore} onChange={(e) =>{  setNewRepoGitignore(e.target.value) }} placeholder={t('repos.gitignoreLabel')} />
            <input className={css.input} value={newRepoLicense} onChange={(e) =>{  setNewRepoLicense(e.target.value) }} placeholder={t('repos.licenseLabel')} />
            <label className={css.row}>
              <input type="checkbox" checked={newRepoInit} onChange={(e) =>{  setNewRepoInit(e.target.checked) }} />
              <span>{t('repos.initReadme')}</span>
            </label>
            <label className={css.row}>
              <input type="checkbox" checked={newRepoClone} onChange={(e) =>{  setNewRepoClone(e.target.checked) }} />
              <span>{t('repos.cloneAfter')}</span>
            </label>
            <div className={css.row} style={{ justifyContent: 'flex-end' }}>
              <button type="button" className={css.btn} onClick={() =>{  setCreateRepoOpen(false) }}>{t('common.cancel')}</button>
              <button type="button" className={`${css.btn} ${css.btnPrimary}`} onClick={() => void handleCreateRepo()} disabled={busy || !newRepoName.trim()}>
                {t('repos.createSubmit')}
              </button>
            </div>
          </div>
        </div>
      )}

      {createPrOpen && (
        <div className={css.modalBackdrop}>
          <div className={css.modal} role="dialog" aria-modal="true">
            <h2 className={css.panelTitle}>{t('prs.newPr')}</h2>
            <input className={css.input} value={prHead} onChange={(e) =>{  setPrHead(e.target.value) }} placeholder={t('prs.sourceBranch')} />
            <input className={css.input} value={prBase} onChange={(e) =>{  setPrBase(e.target.value) }} placeholder={t('prs.targetBranch')} />
            <input className={css.input} value={prTitle} onChange={(e) =>{  setPrTitle(e.target.value) }} placeholder={t('prs.titlePlaceholder')} />
            <textarea className={css.textarea} value={prBody} onChange={(e) =>{  setPrBody(e.target.value) }} placeholder={t('prs.bodyPlaceholder')} />
            <button
              type="button"
              className={css.btn}
              disabled={busy}
              onClick={() => void runAction(async () => {
                const res = await vcsFetch<{ title: string; body: string }>('/ai/pr-description', {
                  method: 'POST',
                  body: JSON.stringify({ head: prHead, base: prBase }),
                })
                setPrTitle(res.title)
                setPrBody(res.body)
              })}
            >
              {t('prs.aiGenerate')}
            </button>
            <div className={css.row} style={{ justifyContent: 'flex-end' }}>
              <button type="button" className={css.btn} onClick={() =>{  setCreatePrOpen(false) }}>{t('common.cancel')}</button>
              <button
                type="button"
                className={`${css.btn} ${css.btnPrimary}`}
                disabled={busy || !prTitle.trim() || !prHead.trim() || !prBase.trim()}
                onClick={() => void runAction(async () => {
                  await vcsFetch('/prs/create', {
                    method: 'POST',
                    body: JSON.stringify({ title: prTitle, body: prBody, head: prHead, base: prBase }),
                  })
                  setCreatePrOpen(false)
                  setPrTitle('')
                  setPrBody('')
                  await loadPullRequests()
                }, 'Pull request created')}
              >
                {t('prs.createSubmit')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
