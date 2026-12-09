/**
 * Real GitHub REST and GraphQL API client with rate-limit handling and typed responses.
 */

import type {
  CreateRepositoryInput,
  GitHubPullRequest,
  GitHubPullRequestComment,
  GitHubPullRequestFile,
  GitHubRepository,
  GitHubUserProfile,
} from './types.ts'

const GITHUB_API_BASE = 'https://api.github.com'
const DEFAULT_TIMEOUT_MS = 20_000

/** Structured error thrown when a GitHub API call fails. */
export class GitHubApiError extends Error {
  readonly status: number
  readonly rateLimited: boolean

  constructor(message: string, status: number, rateLimited = false) {
    super(message)
    this.name = 'GitHubApiError'
    this.status = status
    this.rateLimited = rateLimited
  }
}

async function githubFetch(
  pathOrUrl: string,
  token: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{ data: unknown; headers: Headers }> {
  const url = pathOrUrl.startsWith('https://') ? pathOrUrl : `${GITHUB_API_BASE}${pathOrUrl}`
  const controller = new AbortController()
  const timer = setTimeout(() =>{  controller.abort() }, timeoutMs)
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/vnd.github+json')
  headers.set('Authorization', `Bearer ${token}`)
  headers.set('User-Agent', 'Harpy-AI-VCS/1.0')
  headers.set('X-GitHub-Api-Version', '2022-11-28')
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers,
    })
    const remaining = response.headers.get('x-ratelimit-remaining')
    const resetAt = response.headers.get('x-ratelimit-reset')
    const text = await response.text()
    let parsed: unknown = undefined
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = text
      }
    }
    if (!response.ok) {
      const rateLimited = response.status === 403 && remaining === '0'
      const msg = typeof parsed === 'object' && parsed !== null && 'message' in parsed && typeof (parsed).message === 'string'
        ? (parsed as { message: string }).message
        : `GitHub API error (${response.status})`
      const suffix = rateLimited && resetAt
        ? ` (rate limit resets at ${new Date(Number(resetAt) * 1000).toISOString()})`
        : ''
      throw new GitHubApiError(`${msg}${suffix}`, response.status, rateLimited)
    }
    return { data: parsed, headers: response.headers }
  } finally {
    clearTimeout(timer)
  }
}

interface RawGitHubUser {
  id: number
  login: string
  name: string | null
  avatar_url: string
  html_url: string
}

interface RawGitHubRepo {
  id: number
  name: string
  full_name: string
  owner: { login: string }
  description: string | null
  private: boolean
  default_branch: string
  updated_at: string
  language: string | null
  stargazers_count: number
  html_url: string
  clone_url: string
  ssh_url: string
  permissions?: {
    admin: boolean
    push: boolean
    pull: boolean
  }
}

interface RawGitHubPr {
  number: number
  title: string
  body: string | null
  state: 'open' | 'closed'
  merged?: boolean
  merged_at?: string | null
  draft?: boolean
  html_url: string
  head: { ref: string }
  base: { ref: string }
  user: { login: string; avatar_url: string }
  created_at: string
  updated_at: string
  mergeable_state?: string
  additions?: number
  deletions?: number
  changed_files?: number
}

function mapRepo(raw: RawGitHubRepo): GitHubRepository {
  return {
    id: raw.id,
    name: raw.name,
    fullName: raw.full_name,
    owner: raw.owner.login,
    description: raw.description,
    private: raw.private,
    defaultBranch: raw.default_branch,
    updatedAt: raw.updated_at,
    language: raw.language,
    stargazersCount: raw.stargazers_count,
    htmlUrl: raw.html_url,
    cloneUrl: raw.clone_url,
    sshUrl: raw.ssh_url,
    ...raw.permissions ? { permissions: raw.permissions } : {},
  }
}

function mapPr(raw: RawGitHubPr): GitHubPullRequest {
  return {
    number: raw.number,
    title: raw.title,
    body: raw.body,
    state: raw.state,
    merged: Boolean(raw.merged || raw.merged_at),
    draft: Boolean(raw.draft),
    htmlUrl: raw.html_url,
    headRef: raw.head.ref,
    baseRef: raw.base.ref,
    authorLogin: raw.user.login,
    authorAvatarUrl: raw.user.avatar_url,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    ...raw.mergeable_state ? { mergeableState: raw.mergeable_state } : {},
    ...raw.additions !== undefined ? { additions: raw.additions } : {},
    ...raw.deletions !== undefined ? { deletions: raw.deletions } : {},
    ...raw.changed_files !== undefined ? { changedFiles: raw.changed_files } : {},
  }
}

/** Exchange a GitHub OAuth authorization code for an access token. */
export async function exchangeOAuthCode(options: {
  clientId: string
  clientSecret: string
  code: string
  redirectUri: string
  timeoutMs?: number
}): Promise<{ accessToken: string; scopes: string[] }> {
  const controller = new AbortController()
  const timer = setTimeout(() =>{  controller.abort() }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  try {
    const response = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: options.clientId,
        client_secret: options.clientSecret,
        code: options.code,
        redirect_uri: options.redirectUri,
      }),
    })
    const body = await response.json() as {
      access_token?: string
      scope?: string
      error?: string
      error_description?: string
    }
    if (!response.ok || !body.access_token) {
      throw new GitHubApiError(
        body.error_description || body.error || 'GitHub OAuth token exchange failed',
        response.status || 400,
      )
    }
    const scopes = body.scope ? body.scope.split(',').map(s => s.trim()).filter(Boolean) : []
    return { accessToken: body.access_token, scopes }
  } finally {
    clearTimeout(timer)
  }
}

/** Fetch the authenticated GitHub user profile and granted OAuth scopes. */
export async function fetchAuthenticatedUser(
  token: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{ user: GitHubUserProfile; scopes: string[] }> {
  const { data, headers } = await githubFetch('/user', token, {}, timeoutMs)
  const userObj = data as RawGitHubUser
  const rawScopes = headers.get('x-oauth-scopes') ?? ''
  const scopes = rawScopes.split(',').map(s => s.trim()).filter(Boolean)
  return {
    user: {
      id: userObj.id,
      login: userObj.login,
      name: userObj.name,
      avatarUrl: userObj.avatar_url,
      htmlUrl: userObj.html_url,
    },
    scopes,
  }
}

/** List all repositories accessible to the authenticated user. */
export async function listRepositories(
  token: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<GitHubRepository[]> {
  const { data } = await githubFetch(
    '/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member',
    token,
    {},
    timeoutMs,
  )
  return (data as RawGitHubRepo[]).map(mapRepo)
}

/** Create a new GitHub repository for the authenticated user. */
export async function createRepository(
  token: string,
  input: CreateRepositoryInput,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<GitHubRepository> {
  const payload: Record<string, unknown> = {
    name: input.name.trim(),
    private: Boolean(input.private),
  }
  if (input.description?.trim()) payload.description = input.description.trim()
  if (input.autoInit !== undefined) payload.auto_init = input.autoInit
  if (input.gitignoreTemplate?.trim()) payload.gitignore_template = input.gitignoreTemplate.trim()
  if (input.licenseTemplate?.trim()) payload.license_template = input.licenseTemplate.trim()
  const { data } = await githubFetch('/user/repos', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, timeoutMs)
  return mapRepo(data as RawGitHubRepo)
}

/** List pull requests for a repository. */
export async function listPullRequests(
  token: string,
  owner: string,
  repo: string,
  state: 'open' | 'closed' | 'all' = 'all',
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<GitHubPullRequest[]> {
  const { data } = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=${state}&per_page=50`,
    token,
    {},
    timeoutMs,
  )
  return (data as RawGitHubPr[]).map(mapPr)
}

/** Get full details for a single pull request. */
export async function getPullRequest(
  token: string,
  owner: string,
  repo: string,
  number: number,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<GitHubPullRequest> {
  const { data } = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}`,
    token,
    {},
    timeoutMs,
  )
  return mapPr(data as RawGitHubPr)
}

/** List changed files and patches for a pull request. */
export async function listPullRequestFiles(
  token: string,
  owner: string,
  repo: string,
  number: number,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<GitHubPullRequestFile[]> {
  const { data } = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/files?per_page=100`,
    token,
    {},
    timeoutMs,
  )
  return data as GitHubPullRequestFile[]
}

/** List issue/conversation comments on a pull request. */
export async function listPullRequestComments(
  token: string,
  owner: string,
  repo: string,
  number: number,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<GitHubPullRequestComment[]> {
  interface RawComment {
    id: number
    user: { login: string; avatar_url: string }
    body: string
    created_at: string
  }
  const { data } = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${number}/comments?per_page=100`,
    token,
    {},
    timeoutMs,
  )
  return (data as RawComment[]).map(c => ({
    id: c.id,
    authorLogin: c.user.login,
    authorAvatarUrl: c.user.avatar_url,
    body: c.body,
    createdAt: c.created_at,
  }))
}

/** Create a new pull request on GitHub. */
export async function createPullRequest(
  token: string,
  owner: string,
  repo: string,
  input: { title: string; body?: string; head: string; base: string; draft?: boolean },
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<GitHubPullRequest> {
  const { data } = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: input.title.trim(),
        body: input.body ?? '',
        head: input.head.trim(),
        base: input.base.trim(),
        draft: Boolean(input.draft),
      }),
    },
    timeoutMs,
  )
  return mapPr(data as RawGitHubPr)
}

/** Add a comment to a pull request. */
export async function addPullRequestComment(
  token: string,
  owner: string,
  repo: string,
  number: number,
  body: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<GitHubPullRequestComment> {
  const { data } = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${number}/comments`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    },
    timeoutMs,
  )
  const comment = data as { id: number; user: { login: string; avatar_url: string }; body: string; created_at: string }
  return {
    id: comment.id,
    authorLogin: comment.user.login,
    authorAvatarUrl: comment.user.avatar_url,
    body: comment.body,
    createdAt: comment.created_at,
  }
}

/** Submit a pull request review (`APPROVE`, `REQUEST_CHANGES`, or `COMMENT`). */
export async function submitPullRequestReview(
  token: string,
  owner: string,
  repo: string,
  number: number,
  event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT',
  body: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{ id: number; state: string }> {
  const { data } = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/reviews`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, body }),
    },
    timeoutMs,
  )
  return data as { id: number; state: string }
}

/** Merge a pull request on GitHub. */
export async function mergePullRequest(
  token: string,
  owner: string,
  repo: string,
  number: number,
  mergeMethod: 'merge' | 'squash' | 'rebase' = 'merge',
  commitTitle?: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{ merged: boolean; message: string; sha?: string }> {
  const { data } = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/merge`,
    token,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        merge_method: mergeMethod,
        ...commitTitle?.trim() ? { commit_title: commitTitle.trim() } : {},
      }),
    },
    timeoutMs,
  )
  return data as { merged: boolean; message: string; sha?: string }
}

/** Execute a GitHub GraphQL query. */
export async function graphqlQuery<T = unknown>(
  token: string,
  query: string,
  variables: Record<string, unknown> = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const { data } = await githubFetch(
    'https://api.github.com/graphql',
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    },
    timeoutMs,
  )
  const payload = data as { data?: T; errors?: Array<{ message: string }> }
  if (payload.errors && payload.errors.length > 0) {
    throw new GitHubApiError(payload.errors.map(e => e.message).join('; '), 400)
  }
  return payload.data as T
}
