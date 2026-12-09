/**
 * Safe local Git CLI execution layer. Uses `execFile` (no shell interpolation)
 * and a short-lived `GIT_ASKPASS` script when authenticating HTTPS remotes so
 * credentials never appear in process arguments, `.git/config`, or logs.
 */

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { GitBranchEntry, GitCommitEntry, GitFileChange, GitStatusSummary } from './types.ts'

const execFileAsync = promisify(execFile)
const DEFAULT_GIT_TIMEOUT_MS = 30_000
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024

/** Structured error thrown when a local `git` command fails. */
export class GitExecError extends Error {
  readonly exitCode: number | string | undefined
  readonly stderr: string

  constructor(message: string, stderr = '', exitCode?: number | string) {
    super(message)
    this.name = 'GitExecError'
    this.stderr = stderr
    this.exitCode = exitCode
  }
}

async function runGit(
  cwd: string,
  args: readonly string[],
  options: { token?: string | undefined; timeoutMs?: number | undefined } = {},
): Promise<{ stdout: string; stderr: string }> {
  const timeout = options.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS
  let askPassPath: string | undefined
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
  }
  if (options.token) {
    askPassPath = join(tmpdir(), `dsh-git-askpass-${randomUUID()}.sh`)
    const script = [
      '#!/bin/sh',
      'case "$1" in',
      '  *Username*|*username*) printf "%s\\n" "x-access-token" ;;',
      '  *) printf "%s\\n" "$DSH_GIT_ASKPASS_TOKEN" ;;',
      'esac',
      '',
    ].join('\n')
    await writeFile(askPassPath, script, { mode: 0o700 })
    env.GIT_ASKPASS = askPassPath
    env.DSH_GIT_ASKPASS_TOKEN = options.token
  }

  try {
    const result = await execFileAsync('git', [...args], {
      cwd,
      env,
      timeout,
      maxBuffer: MAX_OUTPUT_BYTES,
    })
    return { stdout: result.stdout, stderr: result.stderr }
  } catch (err: unknown) {
    const e = err as { message?: string; stderr?: string; stdout?: string; code?: number | string }
    const detail = (e.stderr || e.stdout || e.message || 'git command failed').trim()
    const sanitized = options.token ? detail.split(options.token).join('***') : detail
    throw new GitExecError(sanitized, sanitized, e.code)
  } finally {
    if (askPassPath) {
      await rm(askPassPath, { force: true }).catch(() => {})
    }
  }
}

/** Extract `owner/repo` from a GitHub HTTPS or SSH remote URL. */
export function parseGitHubFullName(remoteUrl: string | undefined): string | undefined {
  if (!remoteUrl) return undefined
  const trimmed = remoteUrl.trim()
  const httpsMatch = /^https?:\/\/(?:[^@]+@)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(trimmed)
  if (httpsMatch) return `${httpsMatch[1]}/${httpsMatch[2]}`
  const sshMatch = /^(?:ssh:\/\/)?git@github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(trimmed)
  if (sshMatch) return `${sshMatch[1]}/${sshMatch[2]}`
  return undefined
}

function classifyStatus(indexCode: string, worktreeCode: string): GitFileChange['status'] {
  if (indexCode === 'U' || worktreeCode === 'U' || (indexCode === 'A' && worktreeCode === 'A') || (indexCode === 'D' && worktreeCode === 'D')) {
    return 'conflicted'
  }
  if (indexCode === '?' && worktreeCode === '?') return 'untracked'
  if (indexCode === 'A' || worktreeCode === 'A') return 'added'
  if (indexCode === 'D' || worktreeCode === 'D') return 'deleted'
  if (indexCode === 'R' || worktreeCode === 'R') return 'renamed'
  return 'modified'
}

/** Read local Git status, branch, ahead/behind, and file changes. */
export async function getGitStatus(repoPath: string, timeoutMs?: number): Promise<GitStatusSummary> {
  const resolved = resolve(repoPath)
  try {
    await runGit(resolved, ['rev-parse', '--is-inside-work-tree'], { timeoutMs })
  } catch {
    return {
      isGitRepo: false,
      repoPath: resolved,
      branch: '',
      ahead: 0,
      behind: 0,
      files: [],
      stagedCount: 0,
      unstagedCount: 0,
      untrackedCount: 0,
      conflictedCount: 0,
      clean: true,
    }
  }

  const { stdout } = await runGit(resolved, ['status', '--porcelain=v1', '-b'], { timeoutMs })
  const lines = stdout.split(/\r?\n/).filter(Boolean)
  let branch = 'HEAD'
  let upstream: string | undefined
  let ahead = 0
  let behind = 0
  const files: GitFileChange[] = []

  for (const line of lines) {
    if (line.startsWith('## ')) {
      const header = line.slice(3)
      const [branchPart = '', countsPart] = header.split(' [')
      if (branchPart.includes('...')) {
        const [localB = 'HEAD', upB = ''] = branchPart.split('...')
        branch = localB.trim()
        upstream = upB.trim() || undefined
      } else {
        branch = branchPart.replace(/^No commits yet on /, '').trim()
      }
      if (countsPart) {
        const aheadMatch = /ahead (\d+)/.exec(countsPart)
        const behindMatch = /behind (\d+)/.exec(countsPart)
        if (aheadMatch?.[1]) ahead = Number(aheadMatch[1])
        if (behindMatch?.[1]) behind = Number(behindMatch[1])
      }
      continue
    }
    if (line.length < 4) continue
    const indexCode = line[0] ?? ' '
    const worktreeCode = line[1] ?? ' '
    const rawPath = line.slice(3)
    const path = rawPath.includes(' -> ') ? (rawPath.split(' -> ').pop() ?? rawPath) : rawPath
    const status = classifyStatus(indexCode, worktreeCode)
    const untracked = indexCode === '?' && worktreeCode === '?'
    const conflicted = status === 'conflicted'
    const staged = !untracked && !conflicted && indexCode !== ' '
    const unstaged = !untracked && !conflicted && worktreeCode !== ' '
    files.push({ path, status, staged, unstaged, indexCode, worktreeCode })
  }

  let remoteUrl: string | undefined
  try {
    const remoteRes = await runGit(resolved, ['remote', 'get-url', 'origin'], { timeoutMs })
    remoteUrl = remoteRes.stdout.trim() || undefined
  } catch {
    remoteUrl = undefined
  }

  const stagedCount = files.filter(f => f.staged).length
  const unstagedCount = files.filter(f => f.unstaged).length
  const untrackedCount = files.filter(f => f.status === 'untracked').length
  const conflictedCount = files.filter(f => f.status === 'conflicted').length

  return {
    isGitRepo: true,
    repoPath: resolved,
    branch,
    ahead,
    behind,
    ...upstream ? { upstream } : {},
    ...remoteUrl ? { remoteUrl } : {},
    files,
    stagedCount,
    unstagedCount,
    untrackedCount,
    conflictedCount,
    clean: files.length === 0,
  }
}

/** Read staged or unstaged Git diff (optionally scoped to one file). */
export async function getGitDiff(
  repoPath: string,
  options: { staged?: boolean | undefined; filePath?: string | undefined; timeoutMs?: number | undefined } = {},
): Promise<string> {
  const args = ['diff', '--no-color']
  if (options.staged) args.push('--cached')
  if (options.filePath) args.push('--', options.filePath)
  const { stdout } = await runGit(resolve(repoPath), args, { timeoutMs: options.timeoutMs })
  return stdout
}

/** Read recent commit history for the repository. */
export async function getGitLog(
  repoPath: string,
  limit = 25,
  timeoutMs?: number,
): Promise<GitCommitEntry[]> {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)))
  try {
    const { stdout } = await runGit(
      resolve(repoPath),
      ['log', `-n${safeLimit}`, '--pretty=format:%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s%x1e'],
      { timeoutMs },
    )
    return stdout
      .split('\x1e')
      .map(chunk => chunk.trim())
      .filter(Boolean)
      .map((record) => {
        const [hash, shortHash, authorName, authorEmail, date, subject] = record.split('\x1f')
        return {
          hash: hash ?? '',
          shortHash: shortHash ?? '',
          authorName: authorName ?? '',
          authorEmail: authorEmail ?? '',
          date: date ?? '',
          subject: subject ?? '',
        }
      })
  } catch {
    return []
  }
}

/** Clone a GitHub repository into `targetParentDir/<repoName>`. */
export async function cloneRepository(options: {
  cloneUrl: string
  targetParentDir: string
  folderName?: string | undefined
  token?: string | undefined
  timeoutMs?: number | undefined
}): Promise<string> {
  const parent = resolve(options.targetParentDir)
  await mkdir(parent, { recursive: true })
  const folder = options.folderName?.trim() || basename(options.cloneUrl, '.git')
  const dest = join(parent, folder)
  await runGit(parent, ['clone', options.cloneUrl, dest], {
    token: options.token,
    timeoutMs: options.timeoutMs ?? 120_000,
  })
  return dest
}

/** Initialize a Git repository if not already initialized. */
export async function initRepository(repoPath: string, defaultBranch = 'main', timeoutMs?: number): Promise<void> {
  const resolved = resolve(repoPath)
  await mkdir(resolved, { recursive: true })
  await runGit(resolved, ['init', '-b', defaultBranch], { timeoutMs })
}

/** Configure or update the `origin` remote URL. */
export async function setRemoteOrigin(repoPath: string, remoteUrl: string, timeoutMs?: number): Promise<void> {
  const resolved = resolve(repoPath)
  try {
    await runGit(resolved, ['remote', 'get-url', 'origin'], { timeoutMs })
    await runGit(resolved, ['remote', 'set-url', 'origin', remoteUrl], { timeoutMs })
  } catch {
    await runGit(resolved, ['remote', 'add', 'origin', remoteUrl], { timeoutMs })
  }
}

/** Stage specific files or all changes. */
export async function stageFiles(repoPath: string, files?: readonly string[], timeoutMs?: number): Promise<void> {
  const args = files && files.length > 0 ? ['add', '--', ...files] : ['add', '-A']
  await runGit(resolve(repoPath), args, { timeoutMs })
}

/** Unstage specific files or all staged changes. */
export async function unstageFiles(repoPath: string, files?: readonly string[], timeoutMs?: number): Promise<void> {
  const args = files && files.length > 0 ? ['reset', 'HEAD', '--', ...files] : ['reset', 'HEAD']
  await runGit(resolve(repoPath), args, { timeoutMs })
}

/** Create a Git commit with the given message. */
export async function commitChanges(
  repoPath: string,
  message: string,
  options: { authorName?: string | undefined; authorEmail?: string | undefined; timeoutMs?: number | undefined } = {},
): Promise<{ hash: string; summary: string }> {
  const trimmed = message.trim()
  if (!trimmed) throw new GitExecError('Commit message must not be empty')
  const resolved = resolve(repoPath)
  const prefixArgs: string[] = []
  if (options.authorName) prefixArgs.push('-c', `user.name=${options.authorName}`)
  if (options.authorEmail) prefixArgs.push('-c', `user.email=${options.authorEmail}`)
  const { stdout } = await runGit(resolved, [...prefixArgs, 'commit', '-m', trimmed], {
    timeoutMs: options.timeoutMs,
  })
  const rev = await runGit(resolved, ['rev-parse', '--short', 'HEAD'], { timeoutMs: options.timeoutMs })
  return { hash: rev.stdout.trim(), summary: stdout.trim() }
}

/** Push local commits to remote (blocks force-push unless `force: true` is explicitly passed). */
export async function pushChanges(
  repoPath: string,
  options: {
    remote?: string | undefined
    branch?: string | undefined
    setUpstream?: boolean | undefined
    force?: boolean | undefined
    token?: string | undefined
    timeoutMs?: number | undefined
  } = {},
): Promise<string> {
  const remote = options.remote ?? 'origin'
  const args = ['push']
  if (options.force) args.push('--force-with-lease')
  if (options.setUpstream) args.push('-u')
  args.push(remote)
  if (options.branch) args.push(options.branch)
  const { stdout, stderr } = await runGit(resolve(repoPath), args, {
    token: options.token,
    timeoutMs: options.timeoutMs ?? 60_000,
  })
  return (stdout || stderr || 'Push completed').trim()
}

/** Pull latest changes from remote. */
export async function pullChanges(
  repoPath: string,
  options: {
    remote?: string | undefined
    branch?: string | undefined
    rebase?: boolean | undefined
    token?: string | undefined
    timeoutMs?: number | undefined
  } = {},
): Promise<string> {
  const args = ['pull']
  if (options.rebase) args.push('--rebase')
  if (options.remote) args.push(options.remote)
  if (options.branch) args.push(options.branch)
  const { stdout, stderr } = await runGit(resolve(repoPath), args, {
    token: options.token,
    timeoutMs: options.timeoutMs ?? 60_000,
  })
  return (stdout || stderr || 'Pull completed').trim()
}

/** Fetch updates from all remotes. */
export async function fetchUpdates(
  repoPath: string,
  options: { token?: string | undefined; timeoutMs?: number | undefined } = {},
): Promise<string> {
  const { stdout, stderr } = await runGit(resolve(repoPath), ['fetch', '--all', '--prune'], {
    token: options.token,
    timeoutMs: options.timeoutMs ?? 60_000,
  })
  return (stdout || stderr || 'Fetch completed').trim()
}

/** List local and remote branches. */
export async function listBranches(repoPath: string, timeoutMs?: number): Promise<GitBranchEntry[]> {
  try {
    const { stdout } = await runGit(
      resolve(repoPath),
      ['branch', '-a', '--format=%(HEAD)\t%(refname:short)\t%(refname)\t%(objectname:short)'],
      { timeoutMs },
    )
    return stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [head, shortName, fullRef, commit] = line.split('\t')
        return {
          name: shortName ?? '',
          current: head === '*',
          remote: (fullRef ?? '').startsWith('refs/remotes/'),
          ...commit ? { commit } : {},
        }
      })
      .filter(b => b.name && !b.name.endsWith('/HEAD'))
  } catch {
    return []
  }
}

/** Create a new branch and optionally check it out. */
export async function createBranch(
  repoPath: string,
  name: string,
  options: { checkout?: boolean | undefined; from?: string | undefined; timeoutMs?: number | undefined } = {},
): Promise<void> {
  const args = options.checkout !== false ? ['checkout', '-b', name] : ['branch', name]
  if (options.from) args.push(options.from)
  await runGit(resolve(repoPath), args, { timeoutMs: options.timeoutMs })
}

/** Switch to an existing branch. */
export async function switchBranch(repoPath: string, name: string, timeoutMs?: number): Promise<void> {
  await runGit(resolve(repoPath), ['checkout', name], { timeoutMs })
}

/** Merge a branch into the current branch. */
export async function mergeBranch(repoPath: string, sourceBranch: string, timeoutMs?: number): Promise<string> {
  const { stdout, stderr } = await runGit(resolve(repoPath), ['merge', sourceBranch], { timeoutMs })
  return (stdout || stderr || 'Merge completed').trim()
}

/** Delete a local branch. */
export async function deleteBranch(
  repoPath: string,
  name: string,
  force = false,
  timeoutMs?: number,
): Promise<void> {
  await runGit(resolve(repoPath), ['branch', force ? '-D' : '-d', name], { timeoutMs })
}

/** Read conflicted files and their contents with conflict markers. */
export async function getConflictedFiles(
  repoPath: string,
  timeoutMs?: number,
): Promise<Array<{ path: string; content: string }>> {
  const status = await getGitStatus(repoPath, timeoutMs)
  const conflicted = status.files.filter(f => f.status === 'conflicted')
  const resolved = resolve(repoPath)
  const results: Array<{ path: string; content: string }> = []
  for (const file of conflicted) {
    try {
      const content = await readFile(join(resolved, file.path), 'utf8')
      results.push({ path: file.path, content })
    } catch {
      results.push({ path: file.path, content: '' })
    }
  }
  return results
}

/** Resolve a merge conflict by choosing `ours`, `theirs`, or writing resolved content, then staging. */
export async function resolveConflict(
  repoPath: string,
  filePath: string,
  resolution: { strategy: 'ours' | 'theirs' } | { strategy: 'manual'; content: string },
  timeoutMs?: number,
): Promise<void> {
  const resolved = resolve(repoPath)
  if (resolution.strategy === 'manual') {
    await writeFile(join(resolved, filePath), resolution.content, 'utf8')
  } else {
    await runGit(resolved, ['checkout', `--${resolution.strategy}`, '--', filePath], { timeoutMs })
  }
  await runGit(resolved, ['add', '--', filePath], { timeoutMs })
}

/** Gather a concise structural summary of a local repository for AI analysis. */
export async function analyzeLocalRepository(repoPath: string): Promise<{
  topLevelEntries: string[]
  packageJson?: Record<string, unknown> | undefined
  recentCommits: GitCommitEntry[]
  status: GitStatusSummary
}> {
  const resolved = resolve(repoPath)
  const entries = await readdir(resolved, { withFileTypes: true }).catch(() => [])
  const topLevelEntries = entries
    .filter(e => e.name !== '.git' && e.name !== 'node_modules')
    .map(e => (e.isDirectory() ? `${e.name}/` : e.name))
    .slice(0, 60)
  let packageJson: Record<string, unknown> | undefined
  try {
    const pkgText = await readFile(join(resolved, 'package.json'), 'utf8')
    packageJson = JSON.parse(pkgText) as Record<string, unknown>
  } catch {
    packageJson = undefined
  }
  const [recentCommits, status] = await Promise.all([
    getGitLog(resolved, 10),
    getGitStatus(resolved),
  ])
  return { topLevelEntries, packageJson, recentCommits, status }
}
