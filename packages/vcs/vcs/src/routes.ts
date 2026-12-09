/**
 * Host HTTP API routes for the Version Control System, registered on `ctx.webServer`.
 * All endpoints validate inputs, isolate state per authenticated user, and never
 * expose GitHub OAuth or PAT tokens to the browser.
 */

import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import {
  executeConfirmedAction,
  generateCommitMessage,
  generatePullRequestText,
  runAiVersionControlChat,
  suggestConflictResolution,
} from './ai-assistant.ts'
import {
  cloneRepository,
  commitChanges,
  createBranch,
  deleteBranch,
  fetchUpdates,
  getConflictedFiles,
  getGitDiff,
  getGitLog,
  getGitStatus,
  listBranches,
  mergeBranch,
  parseGitHubFullName,
  pullChanges,
  pushChanges,
  resolveConflict,
  stageFiles,
  switchBranch,
  unstageFiles,
} from './git-exec.ts'
import {
  addPullRequestComment,
  createPullRequest,
  createRepository,
  exchangeOAuthCode,
  fetchAuthenticatedUser,
  getPullRequest,
  GitHubApiError,
  listPullRequestComments,
  listPullRequestFiles,
  listPullRequests,
  listRepositories,
  mergePullRequest,
  submitPullRequestReview,
} from './github-api.ts'
import type { VcsStore } from './store.ts'
import type { Config, VcsConnectionStatus } from './types.ts'

const execFileAsync = promisify(execFile)

interface OAuthStateEntry {
  readonly userId: string
  readonly redirectUri: string
  readonly createdAt: number
}

const oauthStates = new Map<string, OAuthStateEntry>()
const OAUTH_STATE_TTL_MS = 10 * 60_000

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer)
    total += buf.length
    if (total > 2 * 1024 * 1024) throw new Error('Request body too large')
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  const parsed = JSON.parse(text) as unknown
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('JSON body must be an object')
  }
  return parsed as Record<string, unknown>
}

/** Resolve user ID from Harpy AI's `dsh_profile` cookie when present, falling back to `local`. */
function resolveRequestUserId(req: IncomingMessage): string {
  const raw = typeof req.headers.cookie === 'string' ? req.headers.cookie : ''
  const match = /(?:^|;\s*)dsh_profile=([^;]+)/.exec(raw)
  if (match?.[1]) {
    try {
      const json = Buffer.from(decodeURIComponent(match[1]), 'base64url').toString('utf8')
      const parsed = JSON.parse(json) as { id?: unknown; email?: unknown }
      if (typeof parsed.id === 'string' && parsed.id.trim()) return parsed.id.trim()
      if (typeof parsed.email === 'string' && parsed.email.trim()) return parsed.email.trim()
    } catch {
      // Malformed profile cookie falls back to local user scope.
    }
  }
  return 'local'
}

function getOAuthCredentials(config: Config): { clientId?: string | undefined; clientSecret?: string | undefined; scopes: string } {
  const clientId = config.githubClientId?.trim() || process.env.GITHUB_CLIENT_ID?.trim() || undefined
  const clientSecret = config.githubClientSecret?.trim() || process.env.GITHUB_CLIENT_SECRET?.trim() || undefined
  const scopes = config.githubScopes?.trim() || 'repo read:user user:email'
  return { clientId, clientSecret, scopes }
}

function handleError(res: ServerResponse, err: unknown): void {
  if (err instanceof GitHubApiError) {
    writeJson(res, err.status >= 400 && err.status < 600 ? err.status : 502, {
      error: err.message,
      rateLimited: err.rateLimited,
    })
    return
  }
  const message = err instanceof Error ? err.message : String(err)
  writeJson(res, 400, { error: message })
}

/** Register all `/api/vcs/*` endpoints on `ctx.webServer`. */
export function registerVcsRoutes(ctx: Context, store: VcsStore, config: Config): void {
  if (!ctx.get('webServer')) return
  const webServer = ctx.webServer

  const route = (
    path: string,
    auth: 'required' | 'anonymous',
    handler: (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void> | void,
  ): void => {
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path,
      auth,
      async handler(request, response) {
        const url = new URL(request.url ?? '/', 'http://dsh.invalid')
        try {
          await handler(request, response, url)
        } catch (err: unknown) {
          if (!response.headersSent) handleError(response, err)
        }
      },
    }), `vcs: route ${path}`)
  }

  // ── GitHub Account & OAuth ──────────────────────────────────────────────

  route('/api/vcs/status', 'required', async (req, res) => {
    const userId = resolveRequestUserId(req)
    const [account, prefs] = await Promise.all([
      store.getAccount(userId),
      store.getPreferences(userId),
    ])
    const { clientId, clientSecret } = getOAuthCredentials(config)
    const status: VcsConnectionStatus = {
      connected: Boolean(account),
      ...account ? { user: account.user, authMethod: account.authMethod, scopes: account.scopes } : {},
      oauthConfigured: Boolean(clientId && clientSecret),
      ...prefs.activeRepoPath ? { activeRepoPath: prefs.activeRepoPath } : {},
      ...prefs.activeRepoFullName ? { activeRepoFullName: prefs.activeRepoFullName } : {},
    }
    writeJson(res, 200, {
      ...status,
      trackedRepos: prefs.trackedRepos,
      activities: prefs.activities,
    })
  })

  route('/api/vcs/github/oauth', 'required', (req, res) => {
    const { clientId, clientSecret, scopes } = getOAuthCredentials(config)
    if (!clientId || !clientSecret) {
      writeJson(res, 400, {
        error: 'GitHub OAuth is not configured on this server (set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or connect with a Personal Access Token / gh CLI).',
      })
      return
    }
    const userId = resolveRequestUserId(req)
    const host = req.headers.host ?? '127.0.0.1:3080'
    const proto = webServer.protocol === 'https:' ? 'https' : 'http'
    const redirectUri = `${proto}://${host}/api/vcs/github/callback`
    const state = randomBytes(24).toString('hex')
    oauthStates.set(state, { userId, redirectUri, createdAt: Date.now() })
    const authorizeUrl = new URL('https://github.com/login/oauth/authorize')
    authorizeUrl.searchParams.set('client_id', clientId)
    authorizeUrl.searchParams.set('redirect_uri', redirectUri)
    authorizeUrl.searchParams.set('scope', scopes)
    authorizeUrl.searchParams.set('state', state)
    res.writeHead(302, { Location: authorizeUrl.toString(), 'Cache-Control': 'no-store' })
    res.end()
  })

  route('/api/vcs/github/callback', 'anonymous', async (_req, res, url) => {
    const code = url.searchParams.get('code') ?? ''
    const state = url.searchParams.get('state') ?? ''
    const entry = oauthStates.get(state)
    oauthStates.delete(state)
    if (!entry || Date.now() - entry.createdAt > OAUTH_STATE_TTL_MS || !code) {
      res.writeHead(302, { Location: '/?vcs=oauth_error', 'Cache-Control': 'no-store' })
      res.end()
      return
    }
    const { clientId, clientSecret } = getOAuthCredentials(config)
    if (!clientId || !clientSecret) {
      res.writeHead(302, { Location: '/?vcs=oauth_error', 'Cache-Control': 'no-store' })
      res.end()
      return
    }
    const exchanged = await exchangeOAuthCode({
      clientId,
      clientSecret,
      code,
      redirectUri: entry.redirectUri,
      ...config.githubTimeoutMs !== undefined ? { timeoutMs: config.githubTimeoutMs } : {},
    })
    const { user, scopes } = await fetchAuthenticatedUser(exchanged.accessToken, config.githubTimeoutMs)
    await store.setAccount(entry.userId, {
      accessToken: exchanged.accessToken,
      authMethod: 'oauth',
      scopes: scopes.length > 0 ? scopes : exchanged.scopes,
      user,
      connectedAt: new Date().toISOString(),
    })
    await store.recordActivity(entry.userId, {
      operation: 'github.connect',
      status: 'success',
      summary: `Connected GitHub account @${user.login} via OAuth`,
    })
    res.writeHead(302, { Location: '/?vcs=connected', 'Cache-Control': 'no-store' })
    res.end()
  })

  route('/api/vcs/github/connect-token', 'required', async (req, res) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    const mode = body.mode === 'gh-cli' ? 'gh-cli' : 'token'
    let token = typeof body.token === 'string' ? body.token.trim() : ''

    if (mode === 'gh-cli') {
      const { stdout } = await execFileAsync('gh', ['auth', 'token'], { timeout: 10_000 })
      token = stdout.trim()
      if (!token) {
        writeJson(res, 400, { error: 'No active GitHub CLI session found. Run "gh auth login" first or paste a Personal Access Token.' })
        return
      }
    }
    if (!token) {
      writeJson(res, 400, { error: 'GitHub token is required.' })
      return
    }
    const { user, scopes } = await fetchAuthenticatedUser(token, config.githubTimeoutMs)
    await store.setAccount(userId, {
      accessToken: token,
      authMethod: mode,
      scopes,
      user,
      connectedAt: new Date().toISOString(),
    })
    await store.recordActivity(userId, {
      operation: 'github.connect',
      status: 'success',
      summary: `Connected GitHub account @${user.login}`,
    })
    writeJson(res, 200, { ok: true, user, scopes, authMethod: mode })
  })

  route('/api/vcs/github/disconnect', 'required', async (req, res) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const existing = await store.getAccount(userId)
    await store.clearAccount(userId)
    await store.recordActivity(userId, {
      operation: 'github.disconnect',
      status: 'success',
      summary: existing ? `Disconnected @${existing.user.login}` : 'Disconnected GitHub account',
    })
    writeJson(res, 200, { ok: true })
  })

  // ── Dashboard ───────────────────────────────────────────────────────────

  route('/api/vcs/dashboard', 'required', async (req, res) => {
    const userId = resolveRequestUserId(req)
    const [account, prefs] = await Promise.all([
      store.getAccount(userId),
      store.getPreferences(userId),
    ])
    const activePath = prefs.activeRepoPath || process.cwd()
    const [gitStatus, recentCommits] = await Promise.all([
      getGitStatus(activePath, config.gitTimeoutMs),
      getGitLog(activePath, 8, config.gitTimeoutMs),
    ])
    const fullName = prefs.activeRepoFullName || parseGitHubFullName(gitStatus.remoteUrl)
    const repos = account
      ? await listRepositories(account.accessToken, config.githubTimeoutMs).catch(() => [])
      : []
    let openPullRequests = [] as Awaited<ReturnType<typeof listPullRequests>>
    if (account && fullName) {
      const [owner = '', repo = ''] = fullName.split('/')
      if (owner && repo) {
        openPullRequests = await listPullRequests(account.accessToken, owner, repo, 'open', config.githubTimeoutMs).catch(() => [])
      }
    }
    writeJson(res, 200, {
      connected: Boolean(account),
      user: account?.user,
      totalRepositories: repos.length,
      activeRepoPath: activePath,
      activeRepoFullName: fullName,
      gitStatus,
      recentCommits,
      openPullRequests,
      activities: prefs.activities,
    })
  })

  // ── Repositories ────────────────────────────────────────────────────────

  route('/api/vcs/repos', 'required', async (req, res) => {
    const userId = resolveRequestUserId(req)
    const [account, prefs] = await Promise.all([
      store.getAccount(userId),
      store.getPreferences(userId),
    ])
    if (!account) {
      writeJson(res, 200, { connected: false, repositories: [], trackedRepos: prefs.trackedRepos })
      return
    }
    const repositories = await listRepositories(account.accessToken, config.githubTimeoutMs)
    writeJson(res, 200, { connected: true, repositories, trackedRepos: prefs.trackedRepos })
  })

  route('/api/vcs/repos/create', 'required', async (req, res) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const account = await store.getAccount(userId)
    if (!account) { writeJson(res, 401, { error: 'Connect your GitHub account first.' }); return }
    const body = await readJsonBody(req)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) { writeJson(res, 400, { error: 'Repository name is required.' }); return }
    const created = await createRepository(account.accessToken, {
      name,
      ...typeof body.description === 'string' ? { description: body.description } : {},
      private: Boolean(body.private),
      autoInit: body.autoInit !== false,
      ...typeof body.gitignoreTemplate === 'string' ? { gitignoreTemplate: body.gitignoreTemplate } : {},
      ...typeof body.licenseTemplate === 'string' ? { licenseTemplate: body.licenseTemplate } : {},
    }, config.githubTimeoutMs)

    let clonedPath: string | undefined
    if (body.cloneAndActivate) {
      clonedPath = await cloneRepository({
        cloneUrl: created.cloneUrl,
        targetParentDir: typeof body.targetDir === 'string' && body.targetDir.trim()
          ? body.targetDir.trim()
          : store.defaultCloneParent(),
        folderName: created.name,
        token: account.accessToken,
      })
      await store.setActiveRepo(userId, clonedPath, created.fullName)
    }

    await store.recordActivity(userId, {
      operation: 'repo.create',
      status: 'success',
      summary: `Created ${created.fullName}${clonedPath ? ' and cloned locally' : ''}`,
      repo: created.fullName,
    })
    writeJson(res, 201, { repository: created, clonedPath })
  })

  route('/api/vcs/repos/clone', 'required', async (req, res) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const account = await store.getAccount(userId)
    const body = await readJsonBody(req)
    const cloneUrl = typeof body.cloneUrl === 'string' ? body.cloneUrl.trim() : ''
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : parseGitHubFullName(cloneUrl)
    if (!cloneUrl) { writeJson(res, 400, { error: 'cloneUrl is required.' }); return }
    const targetParentDir = typeof body.targetDir === 'string' && body.targetDir.trim()
      ? body.targetDir.trim()
      : store.defaultCloneParent()
    const localPath = await cloneRepository({
      cloneUrl,
      targetParentDir,
      folderName: typeof body.folderName === 'string' ? body.folderName : undefined,
      token: account?.accessToken,
    })
    await store.setActiveRepo(userId, localPath, fullName)
    await store.recordActivity(userId, {
      operation: 'repo.clone',
      status: 'success',
      summary: `Cloned ${fullName ?? cloneUrl} to ${localPath}`,
      ...fullName !== undefined ? { repo: fullName } : {},
    })
    writeJson(res, 200, { ok: true, localPath, fullName })
  })

  route('/api/vcs/repos/select', 'required', async (req, res) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    const localPath = typeof body.localPath === 'string' ? body.localPath.trim() : ''
    if (!localPath) { writeJson(res, 400, { error: 'localPath is required.' }); return }
    const status = await getGitStatus(localPath, config.gitTimeoutMs)
    const fullName = typeof body.fullName === 'string' && body.fullName.trim()
      ? body.fullName.trim()
      : parseGitHubFullName(status.remoteUrl)
    await store.setActiveRepo(userId, localPath, fullName)
    await store.recordActivity(userId, {
      operation: 'repo.select',
      status: 'success',
      summary: `Selected active repository ${fullName ?? localPath}`,
      repo: fullName ?? localPath,
    })
    writeJson(res, 200, { ok: true, activeRepoPath: status.repoPath, activeRepoFullName: fullName, status })
  })

  // ── Local Git Operations ────────────────────────────────────────────────

  async function resolveRepoPath(req: IncomingMessage, url: URL, body?: Record<string, unknown>): Promise<string> {
    const explicit = (typeof body?.repoPath === 'string' ? body.repoPath : url.searchParams.get('repoPath'))?.trim()
    if (explicit) return explicit
    const prefs = await store.getPreferences(resolveRequestUserId(req))
    return prefs.activeRepoPath || process.cwd()
  }

  route('/api/vcs/git/status', 'required', async (req, res, url) => {
    const repoPath = await resolveRepoPath(req, url)
    writeJson(res, 200, await getGitStatus(repoPath, config.gitTimeoutMs))
  })

  route('/api/vcs/git/diff', 'required', async (req, res, url) => {
    const repoPath = await resolveRepoPath(req, url)
    const staged = url.searchParams.get('staged') === 'true'
    const filePath = url.searchParams.get('file') || undefined
    const diff = await getGitDiff(repoPath, { staged, filePath, timeoutMs: config.gitTimeoutMs })
    writeJson(res, 200, { diff })
  })

  route('/api/vcs/git/log', 'required', async (req, res, url) => {
    const repoPath = await resolveRepoPath(req, url)
    const limit = Number(url.searchParams.get('limit') || '30')
    writeJson(res, 200, { commits: await getGitLog(repoPath, limit, config.gitTimeoutMs) })
  })

  route('/api/vcs/git/branches', 'required', async (req, res, url) => {
    const repoPath = await resolveRepoPath(req, url)
    writeJson(res, 200, { branches: await listBranches(repoPath, config.gitTimeoutMs) })
  })

  route('/api/vcs/git/conflicts', 'required', async (req, res, url) => {
    const repoPath = await resolveRepoPath(req, url)
    writeJson(res, 200, { conflicts: await getConflictedFiles(repoPath, config.gitTimeoutMs) })
  })

  route('/api/vcs/git/stage', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const files = Array.isArray(body.files) ? body.files.filter((f): f is string => typeof f === 'string') : undefined
    await stageFiles(repoPath, files, config.gitTimeoutMs)
    writeJson(res, 200, await getGitStatus(repoPath, config.gitTimeoutMs))
  })

  route('/api/vcs/git/unstage', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const files = Array.isArray(body.files) ? body.files.filter((f): f is string => typeof f === 'string') : undefined
    await unstageFiles(repoPath, files, config.gitTimeoutMs)
    writeJson(res, 200, await getGitStatus(repoPath, config.gitTimeoutMs))
  })

  route('/api/vcs/git/commit', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (!message) { writeJson(res, 400, { error: 'Commit message is required.' }); return }
    const result = await commitChanges(repoPath, message, { timeoutMs: config.gitTimeoutMs })
    await store.recordActivity(userId, {
      operation: 'git.commit',
      status: 'success',
      summary: `Committed ${result.hash}: ${message.split('\n')[0]}`,
      repo: repoPath,
    })
    writeJson(res, 200, { ...result, status: await getGitStatus(repoPath, config.gitTimeoutMs) })
  })

  route('/api/vcs/git/push', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const account = await store.getAccount(userId)
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const force = Boolean(body.force)
    if (force && !body.confirmed) {
      writeJson(res, 400, { error: 'Explicit confirmation is required for force push.' })
      return
    }
    const output = await pushChanges(repoPath, {
      remote: typeof body.remote === 'string' ? body.remote : 'origin',
      branch: typeof body.branch === 'string' ? body.branch : undefined,
      setUpstream: body.setUpstream !== false,
      force,
      token: account?.accessToken,
      timeoutMs: config.gitTimeoutMs,
    })
    await store.recordActivity(userId, {
      operation: force ? 'git.push.force' : 'git.push',
      status: 'success',
      summary: force ? 'Force-pushed changes to origin' : 'Pushed changes to origin',
      repo: repoPath,
    })
    writeJson(res, 200, { ok: true, output, status: await getGitStatus(repoPath, config.gitTimeoutMs) })
  })

  route('/api/vcs/git/pull', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const account = await store.getAccount(userId)
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const output = await pullChanges(repoPath, {
      remote: typeof body.remote === 'string' ? body.remote : 'origin',
      branch: typeof body.branch === 'string' ? body.branch : undefined,
      rebase: Boolean(body.rebase),
      token: account?.accessToken,
      timeoutMs: config.gitTimeoutMs,
    })
    await store.recordActivity(userId, {
      operation: 'git.pull',
      status: 'success',
      summary: 'Pulled latest changes from remote',
      repo: repoPath,
    })
    writeJson(res, 200, { ok: true, output, status: await getGitStatus(repoPath, config.gitTimeoutMs) })
  })

  route('/api/vcs/git/fetch', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const account = await store.getAccount(userId)
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const output = await fetchUpdates(repoPath, { token: account?.accessToken, timeoutMs: config.gitTimeoutMs })
    await store.recordActivity(userId, {
      operation: 'git.fetch',
      status: 'success',
      summary: 'Fetched remote updates',
      repo: repoPath,
    })
    writeJson(res, 200, { ok: true, output, status: await getGitStatus(repoPath, config.gitTimeoutMs) })
  })

  route('/api/vcs/git/branch/create', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) { writeJson(res, 400, { error: 'Branch name is required.' }); return }
    await createBranch(repoPath, name, {
      checkout: body.checkout !== false,
      from: typeof body.from === 'string' ? body.from : undefined,
      timeoutMs: config.gitTimeoutMs,
    })
    await store.recordActivity(userId, { operation: 'branch.create', status: 'success', summary: `Created branch ${name}`, repo: repoPath })
    writeJson(res, 200, { ok: true, status: await getGitStatus(repoPath, config.gitTimeoutMs) })
  })

  route('/api/vcs/git/branch/switch', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) { writeJson(res, 400, { error: 'Branch name is required.' }); return }
    await switchBranch(repoPath, name, config.gitTimeoutMs)
    await store.recordActivity(userId, { operation: 'branch.switch', status: 'success', summary: `Switched to branch ${name}`, repo: repoPath })
    writeJson(res, 200, { ok: true, status: await getGitStatus(repoPath, config.gitTimeoutMs) })
  })

  route('/api/vcs/git/branch/merge', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const sourceBranch = typeof body.sourceBranch === 'string' ? body.sourceBranch.trim() : ''
    if (!sourceBranch) { writeJson(res, 400, { error: 'sourceBranch is required.' }); return }
    const output = await mergeBranch(repoPath, sourceBranch, config.gitTimeoutMs)
    await store.recordActivity(userId, { operation: 'branch.merge', status: 'success', summary: `Merged ${sourceBranch}`, repo: repoPath })
    writeJson(res, 200, { ok: true, output, status: await getGitStatus(repoPath, config.gitTimeoutMs) })
  })

  route('/api/vcs/git/branch/delete', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    if (!body.confirmed) { writeJson(res, 400, { error: 'Explicit confirmation is required to delete a branch.' }); return }
    const repoPath = await resolveRepoPath(req, url, body)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) { writeJson(res, 400, { error: 'Branch name is required.' }); return }
    await deleteBranch(repoPath, name, Boolean(body.force), config.gitTimeoutMs)
    await store.recordActivity(userId, { operation: 'branch.delete', status: 'success', summary: `Deleted branch ${name}`, repo: repoPath })
    writeJson(res, 200, { ok: true })
  })

  route('/api/vcs/git/conflicts/resolve', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const filePath = typeof body.filePath === 'string' ? body.filePath.trim() : ''
    if (!filePath) { writeJson(res, 400, { error: 'filePath is required.' }); return }
    if (body.strategy === 'ours' || body.strategy === 'theirs') {
      await resolveConflict(repoPath, filePath, { strategy: body.strategy }, config.gitTimeoutMs)
    } else if (typeof body.content === 'string') {
      await resolveConflict(repoPath, filePath, { strategy: 'manual', content: body.content }, config.gitTimeoutMs)
    } else {
      writeJson(res, 400, { error: 'Provide strategy ("ours" | "theirs") or manual content.' })
      return
    }
    await store.recordActivity(userId, { operation: 'git.conflict.resolve', status: 'success', summary: `Resolved conflict in ${filePath}`, repo: repoPath })
    writeJson(res, 200, { ok: true, status: await getGitStatus(repoPath, config.gitTimeoutMs) })
  })

  // ── Pull Requests ───────────────────────────────────────────────────────

  async function resolveOwnerRepo(
    req: IncomingMessage,
    url: URL,
    body?: Record<string, unknown>,
  ): Promise<{ token: string; owner: string; repo: string; fullName: string }> {
    const userId = resolveRequestUserId(req)
    const account = await store.getAccount(userId)
    if (!account) throw new GitHubApiError('Connect your GitHub account first.', 401)
    const prefs = await store.getPreferences(userId)
    let fullName = (typeof body?.ownerRepo === 'string' ? body.ownerRepo : url.searchParams.get('ownerRepo'))?.trim() || prefs.activeRepoFullName
    if (!fullName && prefs.activeRepoPath) {
      const st = await getGitStatus(prefs.activeRepoPath, config.gitTimeoutMs)
      fullName = parseGitHubFullName(st.remoteUrl)
    }
    if (!fullName || !fullName.includes('/')) {
      throw new Error('Select a GitHub repository first.')
    }
    const [owner = '', repo = ''] = fullName.split('/')
    if (!owner || !repo) throw new Error('Select a GitHub repository first.')
    return { token: account.accessToken, owner, repo, fullName }
  }

  route('/api/vcs/prs', 'required', async (req, res, url) => {
    const { token, owner, repo } = await resolveOwnerRepo(req, url)
    const stateParam = url.searchParams.get('state')
    const state = stateParam === 'open' || stateParam === 'closed' ? stateParam : 'all'
    const pullRequests = await listPullRequests(token, owner, repo, state, config.githubTimeoutMs)
    writeJson(res, 200, { pullRequests })
  })

  route('/api/vcs/prs/detail', 'required', async (req, res, url) => {
    const number = Number(url.searchParams.get('number'))
    if (!Number.isSafeInteger(number) || number <= 0) {
      writeJson(res, 400, { error: 'Valid PR number is required.' })
      return
    }
    const { token, owner, repo } = await resolveOwnerRepo(req, url)
    const [pullRequest, files, comments] = await Promise.all([
      getPullRequest(token, owner, repo, number, config.githubTimeoutMs),
      listPullRequestFiles(token, owner, repo, number, config.githubTimeoutMs),
      listPullRequestComments(token, owner, repo, number, config.githubTimeoutMs),
    ])
    writeJson(res, 200, { pullRequest, files, comments })
  })

  route('/api/vcs/prs/create', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    const { token, owner, repo, fullName } = await resolveOwnerRepo(req, url, body)
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const head = typeof body.head === 'string' ? body.head.trim() : ''
    const base = typeof body.base === 'string' ? body.base.trim() : ''
    if (!title || !head || !base) {
      writeJson(res, 400, { error: 'title, head, and base are required.' })
      return
    }
    const pullRequest = await createPullRequest(token, owner, repo, {
      title,
      body: typeof body.body === 'string' ? body.body : '',
      head,
      base,
      draft: Boolean(body.draft),
    }, config.githubTimeoutMs)
    await store.recordActivity(userId, {
      operation: 'pr.create',
      status: 'success',
      summary: `Created PR #${pullRequest.number}: ${pullRequest.title}`,
      repo: fullName,
    })
    writeJson(res, 201, { pullRequest })
  })

  route('/api/vcs/prs/comment', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const body = await readJsonBody(req)
    const { token, owner, repo } = await resolveOwnerRepo(req, url, body)
    const number = Number(body.number)
    const text = typeof body.body === 'string' ? body.body.trim() : ''
    if (!Number.isSafeInteger(number) || number <= 0 || !text) {
      writeJson(res, 400, { error: 'Valid PR number and comment body are required.' })
      return
    }
    const comment = await addPullRequestComment(token, owner, repo, number, text, config.githubTimeoutMs)
    writeJson(res, 201, { comment })
  })

  route('/api/vcs/prs/review', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    const { token, owner, repo, fullName } = await resolveOwnerRepo(req, url, body)
    const number = Number(body.number)
    const event = body.event === 'APPROVE' || body.event === 'REQUEST_CHANGES' ? body.event : 'COMMENT'
    const text = typeof body.body === 'string' ? body.body : ''
    if (!Number.isSafeInteger(number) || number <= 0) {
      writeJson(res, 400, { error: 'Valid PR number is required.' })
      return
    }
    const review = await submitPullRequestReview(token, owner, repo, number, event, text, config.githubTimeoutMs)
    await store.recordActivity(userId, {
      operation: 'pr.review',
      status: 'success',
      summary: `Submitted ${event} review on PR #${number}`,
      repo: fullName,
    })
    writeJson(res, 200, { review })
  })

  route('/api/vcs/prs/merge', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    if (!body.confirmed) {
      writeJson(res, 400, { error: 'Explicit confirmation is required to merge a pull request.' })
      return
    }
    const { token, owner, repo, fullName } = await resolveOwnerRepo(req, url, body)
    const number = Number(body.number)
    const method = body.mergeMethod === 'squash' || body.mergeMethod === 'rebase' ? body.mergeMethod : 'merge'
    const result = await mergePullRequest(
      token,
      owner,
      repo,
      number,
      method,
      typeof body.commitTitle === 'string' ? body.commitTitle : undefined,
      config.githubTimeoutMs,
    )
    await store.recordActivity(userId, {
      operation: 'pr.merge',
      status: 'success',
      summary: `Merged PR #${number} (${method})`,
      repo: fullName,
    })
    writeJson(res, 200, result)
  })

  // ── AI Assistant Endpoints ──────────────────────────────────────────────

  route('/api/vcs/ai/commit-message', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const conventional = body.conventional !== false
    writeJson(res, 200, await generateCommitMessage(repoPath, conventional, ctx))
  })

  route('/api/vcs/ai/pr-description', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const headBranch = typeof body.head === 'string' ? body.head.trim() : 'HEAD'
    const baseBranch = typeof body.base === 'string' ? body.base.trim() : 'main'
    writeJson(res, 200, await generatePullRequestText({ ctx, repoPath, headBranch, baseBranch }))
  })

  route('/api/vcs/ai/conflict-suggest', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const body = await readJsonBody(req)
    const repoPath = await resolveRepoPath(req, url, body)
    const filePath = typeof body.filePath === 'string' ? body.filePath.trim() : ''
    if (!filePath) { writeJson(res, 400, { error: 'filePath is required.' }); return }
    writeJson(res, 200, await suggestConflictResolution(repoPath, filePath, ctx))
  })

  route('/api/vcs/ai/confirm', 'required', async (req, res) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    const actionId = typeof body.actionId === 'string' ? body.actionId.trim() : ''
    if (!actionId) { writeJson(res, 400, { error: 'actionId is required.' }); return }
    writeJson(res, 200, await executeConfirmedAction({ actionId, userId, store }))
  })

  route('/api/vcs/ai/chat', 'required', async (req, res, url) => {
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'Method not allowed' }); return }
    const userId = resolveRequestUserId(req)
    const body = await readJsonBody(req)
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
    if (!prompt) { writeJson(res, 400, { error: 'prompt is required.' }); return }
    const repoPath = await resolveRepoPath(req, url, body)
    const history = Array.isArray(body.history)
      ? body.history.filter(
          (item): item is { role: 'user' | 'assistant'; text: string } =>
            typeof item === 'object' && item !== null
            && ((item as { role?: unknown }).role === 'user' || (item as { role?: unknown }).role === 'assistant')
            && typeof (item as { text?: unknown }).text === 'string',
        )
      : undefined

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    })
    await runAiVersionControlChat({
      ctx,
      prompt,
      history,
      userId,
      store,
      repoPath,
      emit: (event) => {
        res.write(`data: ${JSON.stringify(event)}\n\n`)
      },
    })
    res.end()
  })
}
