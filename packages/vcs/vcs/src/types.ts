/**
 * Shared types for the Version Control System service, GitHub API client,
 * local Git runner, AI assistant, and HTTP API.
 * @module @deepseek-ai/dsh-vcs
 */

/** Plugin configuration accepted from `cordis.yml` / profile patches. */
export interface Config {
  /** GitHub OAuth App Client ID (falls back to `GITHUB_CLIENT_ID` env var). */
  githubClientId?: string
  /** GitHub OAuth App Client Secret (falls back to `GITHUB_CLIENT_SECRET` env var). */
  githubClientSecret?: string
  /** OAuth scopes requested from GitHub. */
  githubScopes?: string
  /** Timeout in milliseconds for local `git` CLI commands. */
  gitTimeoutMs?: number
  /** Timeout in milliseconds for GitHub HTTP requests. */
  githubTimeoutMs?: number
  /** Directory under `$DSH_HOME` for cloned repositories and VCS state. */
  stateDirName?: string
}

/** Public metadata for a connected GitHub user (never includes access tokens). */
export interface GitHubUserProfile {
  /** GitHub numeric user ID. */
  readonly id: number
  /** GitHub username (`login`). */
  readonly login: string
  /** Display name if configured on GitHub. */
  readonly name: string | null
  /** Avatar image URL. */
  readonly avatarUrl: string
  /** GitHub profile URL. */
  readonly htmlUrl: string
}

/** Public connection status returned to the browser. */
export interface VcsConnectionStatus {
  /** Whether a GitHub account is currently connected for this user. */
  readonly connected: boolean
  /** Connected GitHub user profile when `connected` is true. */
  readonly user?: GitHubUserProfile
  /** Authentication method used (`oauth`, `token`, or `gh-cli`). */
  readonly authMethod?: 'oauth' | 'token' | 'gh-cli'
  /** Granted OAuth scopes when reported by GitHub. */
  readonly scopes?: readonly string[]
  /** Whether GitHub OAuth App credentials are configured on the server. */
  readonly oauthConfigured: boolean
  /** Currently selected local repository path. */
  readonly activeRepoPath?: string
  /** Currently selected GitHub `owner/name` repository. */
  readonly activeRepoFullName?: string
}

/** Repository metadata returned from GitHub REST API. */
export type GitHubRepository = {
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
  readonly sshUrl: string
  readonly permissions?: {
    readonly admin: boolean
    readonly push: boolean
    readonly pull: boolean
  }
}

/** Options for creating a new GitHub repository. */
export interface CreateRepositoryInput {
  readonly name: string
  readonly description?: string
  readonly private?: boolean
  readonly autoInit?: boolean
  readonly gitignoreTemplate?: string
  readonly licenseTemplate?: string
}

/** A single changed file in local Git status. */
export type GitFileChange = {
  readonly path: string
  readonly status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted'
  readonly staged: boolean
  readonly unstaged: boolean
  readonly indexCode: string
  readonly worktreeCode: string
}

/** Local Git repository status summary. */
export type GitStatusSummary = {
  readonly isGitRepo: boolean
  readonly repoPath: string
  readonly branch: string
  readonly ahead: number
  readonly behind: number
  readonly upstream?: string
  readonly remoteUrl?: string
  readonly files: GitFileChange[]
  readonly stagedCount: number
  readonly unstagedCount: number
  readonly untrackedCount: number
  readonly conflictedCount: number
  readonly clean: boolean
}

/** A local Git commit summary. */
export type GitCommitEntry = {
  readonly hash: string
  readonly shortHash: string
  readonly authorName: string
  readonly authorEmail: string
  readonly date: string
  readonly subject: string
}

/** Local and remote branch information. */
export interface GitBranchEntry {
  readonly name: string
  readonly current: boolean
  readonly remote: boolean
  readonly commit?: string
}

/** GitHub Pull Request summary and detail. */
export type GitHubPullRequest = {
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
  readonly mergeableState?: string
  readonly additions?: number
  readonly deletions?: number
  readonly changedFiles?: number
}

/** Changed file inside a GitHub Pull Request. */
export interface GitHubPullRequestFile {
  readonly filename: string
  readonly status: string
  readonly additions: number
  readonly deletions: number
  readonly changes: number
  readonly patch?: string
}

/** Comment on a GitHub Pull Request or Issue. */
export type GitHubPullRequestComment = {
  readonly id: number
  readonly authorLogin: string
  readonly authorAvatarUrl: string
  readonly body: string
  readonly createdAt: string
}

/** One entry in the Version Control operation activity timeline. */
export interface VcsActivityEntry {
  readonly id: string
  readonly timestamp: string
  readonly operation: string
  readonly status: 'success' | 'error' | 'pending'
  readonly summary: string
  readonly repo?: string
}

/** One persisted workspace repository entry imported or tracked by Harpy AI. */
export interface TrackedRepository {
  readonly localPath: string
  readonly fullName?: string
  readonly name: string
  readonly addedAt: string
}

/** Streaming event emitted by `/api/vcs/ai/chat`. */
export type VcsAiStreamEvent =
  | { readonly type: 'status'; readonly message: string }
  | { readonly type: 'tool_start'; readonly id: string; readonly tool: string; readonly summary: string }
  | { readonly type: 'tool_result'; readonly id: string; readonly tool: string; readonly ok: boolean; readonly summary: string; readonly output?: unknown }
  | { readonly type: 'confirm_required'; readonly actionId: string; readonly title: string; readonly description: string; readonly command: string }
  | { readonly type: 'delta'; readonly text: string }
  | { readonly type: 'done'; readonly summary: string }
  | { readonly type: 'error'; readonly message: string }
