/**
 * Browser-side API client for `/api/vcs/*`. Uses `credentials: 'same-origin'`
 * and never stores or reads GitHub tokens in the browser.
 */

export interface GitHubUserProfile {
  readonly id: number
  readonly login: string
  readonly name: string | null
  readonly avatarUrl: string
  readonly htmlUrl: string
}

export interface GitHubRepository {
  readonly id: number
  readonly name: string
  readonly fullName: string
  readonly owner: string
  readonly description: string | null
  readonly private: boolean
  readonly defaultBranch: string
  readonly updatedAt: string
  readonly language: string | null
  readonly stargazersCount: number
  readonly htmlUrl: string
  readonly cloneUrl: string
}

export interface GitFileChange {
  readonly path: string
  readonly status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted'
  readonly staged: boolean
  readonly unstaged: boolean
}

export interface GitStatusSummary {
  readonly isGitRepo: boolean
  readonly repoPath: string
  readonly branch: string
  readonly ahead: number
  readonly behind: number
  readonly upstream?: string
  readonly remoteUrl?: string
  readonly files: readonly GitFileChange[]
  readonly stagedCount: number
  readonly unstagedCount: number
  readonly untrackedCount: number
  readonly conflictedCount: number
  readonly clean: boolean
}

export interface GitCommitEntry {
  readonly hash: string
  readonly shortHash: string
  readonly authorName: string
  readonly authorEmail: string
  readonly date: string
  readonly subject: string
}

export interface GitBranchEntry {
  readonly name: string
  readonly current: boolean
  readonly remote: boolean
  readonly commit?: string
}

export interface GitHubPullRequest {
  readonly number: number
  readonly title: string
  readonly body: string | null
  readonly state: 'open' | 'closed'
  readonly merged: boolean
  readonly draft: boolean
  readonly htmlUrl: string
  readonly headRef: string
  readonly baseRef: string
  readonly authorLogin: string
  readonly authorAvatarUrl: string
  readonly createdAt: string
  readonly updatedAt: string
}

export interface GitHubPullRequestFile {
  readonly filename: string
  readonly status: string
  readonly additions: number
  readonly deletions: number
  readonly patch?: string
}

export interface GitHubPullRequestComment {
  readonly id: number
  readonly authorLogin: string
  readonly authorAvatarUrl: string
  readonly body: string
  readonly createdAt: string
}

export interface VcsActivityEntry {
  readonly id: string
  readonly timestamp: string
  readonly operation: string
  readonly status: 'success' | 'error' | 'pending'
  readonly summary: string
  readonly repo?: string
}

export interface VcsDashboardData {
  readonly connected: boolean
  readonly user?: GitHubUserProfile
  readonly oauthConfigured?: boolean
  readonly totalRepositories: number
  readonly activeRepoPath?: string
  readonly activeRepoFullName?: string
  readonly gitStatus: GitStatusSummary
  readonly recentCommits: readonly GitCommitEntry[]
  readonly openPullRequests: readonly GitHubPullRequest[]
  readonly activities: readonly VcsActivityEntry[]
}

export type VcsAiStreamEvent =
  | { readonly type: 'status'; readonly message: string }
  | { readonly type: 'tool_start'; readonly id: string; readonly tool: string; readonly summary: string }
  | { readonly type: 'tool_result'; readonly id: string; readonly tool: string; readonly ok: boolean; readonly summary: string; readonly output?: unknown }
  | { readonly type: 'confirm_required'; readonly actionId: string; readonly title: string; readonly description: string; readonly command: string }
  | { readonly type: 'delta'; readonly text: string }
  | { readonly type: 'done'; readonly summary: string }
  | { readonly type: 'error'; readonly message: string }

/** Perform a JSON request against `/api/vcs/*`. */
export async function vcsFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const response = await fetch(`./api/vcs${path}`, {
    ...init,
    credentials: 'same-origin',
    cache: 'no-store',
    headers,
  })
  const text = await response.text()
  const parsed = text ? JSON.parse(text) as Record<string, unknown> : {}
  if (!response.ok) {
    const errMsg = typeof parsed.error === 'string' ? parsed.error : `Request failed (${response.status})`
    throw new Error(errMsg)
  }
  return parsed as T
}

/** Stream SSE events from `/api/vcs/ai/chat`. */
export async function streamVcsAiChat(
  prompt: string,
  repoPath: string | undefined,
  onEvent: (event: VcsAiStreamEvent) => void,
  history?: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>,
): Promise<void> {
  const response = await fetch('./api/vcs/ai/chat', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, repoPath, history }),
  })
  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => 'AI request failed')
    throw new Error(errText)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop() ?? ''
    for (const part of parts) {
      const line = part.split('\n').find(l => l.startsWith('data: '))
      if (!line) continue
      try {
        const event = JSON.parse(line.slice(6)) as VcsAiStreamEvent
        onEvent(event)
      } catch {
        // Ignore malformed partial SSE frames.
      }
    }
  }
}
