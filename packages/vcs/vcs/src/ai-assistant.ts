/**
 * AI-powered Version Control assistant: generates commit messages and PR
 * descriptions from real Git diffs, analyzes repositories and conflicts,
 * and executes multi-step Git/GitHub workflows via streaming SSE events with
 * explicit confirmation gates for destructive operations.
 */

import { randomUUID } from 'node:crypto'
import { access, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type { RequestMessage } from '@deepseek-ai/dsh-llm'
import {
  analyzeLocalRepository,
  commitChanges,
  createBranch,
  deleteBranch,
  fetchUpdates,
  getConflictedFiles,
  getGitDiff,
  getGitLog,
  getGitStatus,
  initRepository,
  mergeBranch,
  parseGitHubFullName,
  pullChanges,
  pushChanges,
  setRemoteOrigin,
  stageFiles,
  switchBranch,
} from './git-exec.ts'
import {
  createPullRequest,
  createRepository,
  listPullRequestFiles,
  listPullRequests,
  listRepositories,
  mergePullRequest,
} from './github-api.ts'
import type { VcsStore } from './store.ts'
import type { VcsAiStreamEvent } from './types.ts'

interface LlmCompletionOptions {
  ctx?: Context | undefined
  system: string
  user: string
  history?: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }> | undefined
  maxTokens?: number | undefined
  onDelta?: ((text: string) => void) | undefined
}

/**
 * Call Harpy AI's configured `ctx.llm` service (e.g. Cloudflare Workers AI,
 * DeepSeek, OpenAI, etc.) and stream token deltas when `onDelta` is provided.
 * Falls back to `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` env vars if `ctx.llm`
 * is not mounted.
 */
async function callConfiguredLlm(options: LlmCompletionOptions): Promise<string | undefined> {
  const llm = options.ctx?.get('llm')
  const defaultModel = options.ctx?.get('agentDefaultModel')?.currentSelection()
  if (llm && defaultModel) {
    try {
      const historyBlock = (options.history ?? []).length > 0
        ? `Previous conversation:\n${(options.history ?? []).map(h => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text}`).join('\n')}\n\n`
        : ''
      const messages: RequestMessage[] = [
        { role: 'user', content: [{ type: 'text', text: `${historyBlock}${options.user}` }] },
      ]
      let full = ''
      for await (const chunk of llm.stream({
        provider: defaultModel.provider,
        model: defaultModel.model,
        ...defaultModel.reasoningEffort !== undefined ? { reasoningEffort: defaultModel.reasoningEffort } : {},
        system: options.system,
        messages,
        maxTokens: options.maxTokens ?? 1200,
      })) {
        if (chunk.type === 'text-delta' && chunk.text) {
          full += chunk.text
          options.onDelta?.(chunk.text)
        }
      }
      if (full.trim().length > 0) return full.trim()
    } catch {
      // Fall through to env-key fallback if host LLM call fails.
    }
  }

  const apiKey = process.env.DEEPSEEK_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) return undefined
  const baseUrl = (process.env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com').replace(/\/+$/, '')
  const model = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-chat'
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, 25_000)
  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: options.maxTokens ?? 700,
        messages: [
          { role: 'system', content: options.system },
          ...(options.history ?? []).map(h => ({ role: h.role, content: h.text })),
          { role: 'user', content: options.user },
        ],
      }),
    })
    if (!resp.ok) return undefined
    const json = await resp.json() as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const text = json.choices?.[0]?.message?.content?.trim() || undefined
    if (text) options.onDelta?.(text)
    return text
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

/** Deterministic commit message fallback derived from actual changed file paths and diff text. */
function heuristicCommitMessage(
  files: ReadonlyArray<{ path: string; status: string }>,
  diffText: string,
  conventional: boolean,
): string {
  const paths = files.map(f => f.path)
  const lower = `${paths.join(' ')}\n${diffText.slice(0, 4000)}`.toLowerCase()
  let type = 'chore'
  if (paths.every(p => p.endsWith('.md') || p.includes('docs/'))) type = 'docs'
  else if (lower.includes('fix') || lower.includes('bug') || lower.includes('error') || lower.includes('timeout')) type = 'fix'
  else if (files.some(f => f.status === 'added' || f.status === 'untracked')) type = 'feat'
  else if (lower.includes('refactor') || lower.includes('cleanup')) type = 'refactor'
  else if (paths.some(p => p.includes('test') || p.includes('.spec.'))) type = 'test'

  const firstPath = paths[0] ?? 'changes'
  const area = paths.length === 1
    ? basename(firstPath)
    : paths.length <= 3
      ? paths.map(p => basename(p)).join(', ')
      : `${paths.length} files`

  const action = files.every(f => f.status === 'added' || f.status === 'untracked')
    ? `add ${area}`
    : files.every(f => f.status === 'deleted')
      ? `remove ${area}`
      : `update ${area}`

  return conventional ? `${type}: ${action}` : action.charAt(0).toUpperCase() + action.slice(1)
}

/** Generate a meaningful commit message by analyzing staged/unstaged Git diffs. */
export async function generateCommitMessage(
  repoPath: string,
  conventional = true,
  ctx?: Context,
): Promise<{ message: string; category: string; analyzedFiles: number }> {
  const status = await getGitStatus(repoPath)
  const stagedDiff = await getGitDiff(repoPath, { staged: true })
  const unstagedDiff = stagedDiff.trim().length > 0 ? '' : await getGitDiff(repoPath, { staged: false })
  const diffSample = (stagedDiff || unstagedDiff).slice(0, 12_000)
  const filesSummary = status.files.map(f => `${f.status}: ${f.path}`).join('\n')

  if (status.files.length === 0) {
    return { message: '', category: 'none', analyzedFiles: 0 }
  }

  const llmReply = await callConfiguredLlm({
    ctx,
    system: [
      'You are an expert software engineer writing a single concise Git commit message.',
      conventional
        ? 'Use Conventional Commits format: <type>(optional-scope): <imperative summary> (types: feat, fix, refactor, docs, test, chore, perf, ci).'
        : 'Use imperative mood, under 72 characters.',
      'Return ONLY the commit message line (and optionally a short bullet body after a blank line). No markdown fences.',
    ].join(' '),
    user: `Changed files:\n${filesSummary}\n\nDiff:\n${diffSample || '(new untracked files only)'}`,
    maxTokens: 200,
  })

  const message = llmReply || heuristicCommitMessage(status.files, diffSample, conventional)
  const prefixMatch = /^([a-z]+)(?:\([^)]+\))?:/i.exec(message)
  const category = prefixMatch?.[1] ? prefixMatch[1].toLowerCase() : (status.files.some(f => f.status === 'added') ? 'feat' : 'update')
  return { message, category, analyzedFiles: status.files.length }
}

/** Generate a PR title and Markdown description from recent commits and branch diff. */
export async function generatePullRequestText(options: {
  ctx?: Context | undefined
  repoPath?: string
  headBranch: string
  baseBranch: string
}): Promise<{ title: string; body: string }> {
  let commitsText = ''
  let diffText = ''
  if (options.repoPath) {
    const commits = await getGitLog(options.repoPath, 12)
    commitsText = commits.map(c => `- ${c.shortHash} ${c.subject}`).join('\n')
    diffText = (await getGitDiff(options.repoPath, { staged: false })).slice(0, 8000)
  }

  const llmReply = await callConfiguredLlm({
    ctx: options.ctx,
    system: 'Generate a concise Pull Request title on the first line (`TITLE: ...`) followed by a clear Markdown description with ## Summary and ## Changes.',
    user: `Source branch: ${options.headBranch}\nTarget branch: ${options.baseBranch}\nRecent commits:\n${commitsText || '(none)'}\n\nDiff sample:\n${diffText || '(none)'}`,
    maxTokens: 500,
  })

  if (llmReply) {
    const lines = llmReply.split(/\r?\n/)
    const titleLine = lines.find(l => l.startsWith('TITLE:'))
    if (titleLine) {
      const title = titleLine.replace(/^TITLE:\s*/, '').trim()
      const body = lines.filter(l => l !== titleLine).join('\n').trim()
      return { title, body }
    }
  }

  const cleanHead = options.headBranch.replace(/[-_/]/g, ' ')
  return {
    title: `Merge ${options.headBranch} into ${options.baseBranch}`,
    body: [
      '## Summary',
      `Merges changes from \`${options.headBranch}\` (${cleanHead}) into \`${options.baseBranch}\`.`,
      '',
      '## Recent Commits',
      commitsText || '- No local commits recorded',
    ].join('\n'),
  }
}

/** Analyze a conflicted file and suggest a resolution. */
export async function suggestConflictResolution(
  repoPath: string,
  filePath: string,
  ctx?: Context,
): Promise<{ suggestion: string; explanation: string }> {
  const conflicts = await getConflictedFiles(repoPath)
  const target = conflicts.find(c => c.path === filePath)
  if (!target) {
    throw new Error(`No conflict found for ${filePath}`)
  }
  const llmReply = await callConfiguredLlm({
    ctx,
    system: 'You are resolving a Git merge conflict. Return the clean resolved file content inside a single ```resolved code block, followed by a brief explanation.',
    user: `File: ${filePath}\n\n${target.content.slice(0, 14_000)}`,
    maxTokens: 1500,
  })
  if (llmReply) {
    const match = /```(?:resolved|[a-z]*)\n([\s\S]*?)```/.exec(llmReply)
    if (match?.[1] !== undefined) {
      return {
        suggestion: match[1],
        explanation: llmReply.replace(match[0], '').trim() || 'Combined changes cleanly.',
      }
    }
  }
  return {
    suggestion: target.content,
    explanation: 'Review the <<<<<<< / ======= / >>>>>>> markers and choose or combine the sections above.',
  }
}

/** Pending destructive action awaiting explicit user confirmation. */
export interface PendingConfirmation {
  readonly actionId: string
  readonly userId: string
  readonly kind: 'force_push' | 'delete_branch' | 'merge_pr'
  readonly repoPath?: string
  readonly payload: Record<string, unknown>
  readonly createdAt: number
}

const pendingConfirmations = new Map<string, PendingConfirmation>()

function buildDefaultGitignore(topLevelEntries: readonly string[]): string {
  const lines = ['# OS & Editor', '.DS_Store', '.vscode/', '.idea/', '*.log', '.env', '.env.local']
  if (topLevelEntries.includes('package.json')) {
    lines.push('', '# Node / JS', 'node_modules/', 'dist/', 'build/', '.next/')
  }
  if (topLevelEntries.some(e => e.endsWith('.py') || e === 'pyproject.toml' || e === 'requirements.txt')) {
    lines.push('', '# Python', '__pycache__/', '*.py[cod]', '.venv/', 'venv/')
  }
  return `${lines.join('\n')}\n`
}

/** Execute a confirmed destructive action that was paused by AI chat. */
export async function executeConfirmedAction(options: {
  actionId: string
  userId: string
  store: VcsStore
}): Promise<{ ok: boolean; summary: string }> {
  const pending = pendingConfirmations.get(options.actionId)
  if (!pending || pending.userId !== options.userId) {
    return { ok: false, summary: 'Confirmation request expired or not found.' }
  }
  pendingConfirmations.delete(options.actionId)
  const account = await options.store.getAccount(options.userId)

  if (pending.kind === 'delete_branch' && pending.repoPath) {
    const branch = String(pending.payload.branch)
    await deleteBranch(pending.repoPath, branch, Boolean(pending.payload.force))
    await options.store.recordActivity(options.userId, {
      operation: 'branch.delete',
      status: 'success',
      summary: `Deleted branch ${branch}`,
      repo: pending.repoPath,
    })
    return { ok: true, summary: `Deleted branch \`${branch}\`.` }
  }

  if (pending.kind === 'force_push' && pending.repoPath) {
    const out = await pushChanges(pending.repoPath, {
      force: true,
      token: account?.accessToken,
      branch: typeof pending.payload.branch === 'string' ? pending.payload.branch : undefined,
    })
    await options.store.recordActivity(options.userId, {
      operation: 'git.push.force',
      status: 'success',
      summary: 'Force-pushed (--force-with-lease) changes to origin',
      repo: pending.repoPath,
    })
    return { ok: true, summary: `Force-pushed changes:\n${out}` }
  }

  if (pending.kind === 'merge_pr') {
    if (!account) return { ok: false, summary: 'GitHub account not connected.' }
    const owner = String(pending.payload.owner)
    const repo = String(pending.payload.repo)
    const number = Number(pending.payload.number)
    const res = await mergePullRequest(account.accessToken, owner, repo, number, 'merge')
    await options.store.recordActivity(options.userId, {
      operation: 'pr.merge',
      status: 'success',
      summary: `Merged PR #${number} in ${owner}/${repo}`,
      repo: `${owner}/${repo}`,
    })
    return { ok: res.merged, summary: res.message }
  }

  return { ok: false, summary: 'Unsupported confirmation action.' }
}

/**
 * Process a natural-language Version Control instruction and emit streaming
 * `VcsAiStreamEvent` updates backed by real Git and GitHub API operations.
 */
export async function runAiVersionControlChat(options: {
  ctx?: Context | undefined
  prompt: string
  history?: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }> | undefined
  userId: string
  store: VcsStore
  repoPath?: string
  emit: (event: VcsAiStreamEvent) => void
}): Promise<void> {
  const { ctx, prompt, history, userId, store, emit } = options
  const lower = prompt.toLowerCase()
  const prefs = await store.getPreferences(userId)
  const account = await store.getAccount(userId)
  const repoPath = options.repoPath || prefs.activeRepoPath

  const step = async <T>(tool: string, summary: string, fn: () => Promise<T>): Promise<T> => {
    const id = randomUUID()
    emit({ type: 'tool_start', id, tool, summary })
    try {
      const res = await fn()
      emit({ type: 'tool_result', id, tool, ok: true, summary: `${summary} — done`, output: res })
      return res
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      emit({ type: 'tool_result', id, tool, ok: false, summary: `${summary} — failed: ${msg}` })
      throw err
    }
  }

  try {
    emit({ type: 'status', message: 'Analyzing repository and instruction…' })

    // 1. Destructive checks first: delete branch / force push / merge PR
    if (/\bdelete\s+branch\b/i.test(prompt) && repoPath) {
      const branchMatch = /delete\s+branch\s+([^\s]+)/i.exec(prompt)
      const branch = branchMatch?.[1]
      if (!branch) throw new Error('Specify the branch name to delete.')
      const actionId = randomUUID()
      pendingConfirmations.set(actionId, {
        actionId,
        userId,
        kind: 'delete_branch',
        repoPath,
        payload: { branch, force: /\bforce\b/i.test(prompt) },
        createdAt: Date.now(),
      })
      emit({
        type: 'confirm_required',
        actionId,
        title: `Delete branch "${branch}"?`,
        description: `This will delete local branch "${branch}" in ${repoPath}.`,
        command: `git branch -d ${branch}`,
      })
      emit({ type: 'done', summary: 'Awaiting confirmation before deleting branch.' })
      return
    }

    if (/\bforce\s+push\b/i.test(prompt) && repoPath) {
      const actionId = randomUUID()
      pendingConfirmations.set(actionId, {
        actionId,
        userId,
        kind: 'force_push',
        repoPath,
        payload: {},
        createdAt: Date.now(),
      })
      emit({
        type: 'confirm_required',
        actionId,
        title: 'Confirm force push (--force-with-lease)?',
        description: 'Force pushing can overwrite remote commits.',
        command: 'git push --force-with-lease origin',
      })
      emit({ type: 'done', summary: 'Awaiting confirmation before force pushing.' })
      return
    }

    // 2. End-to-end: "Create a new repository for my current project and push all the files"
    if (/\bcreate\b.*\brepo/i.test(lower) && (/\bpush\b/i.test(lower) || /\bcurrent project\b/i.test(lower))) {
      if (!account) throw new Error('Connect your GitHub account first before creating a repository.')
      const targetPath = repoPath || process.cwd()
      const projectAnalysis = await step('analyze_project', 'Analyzing current project structure', () =>
        analyzeLocalRepository(targetPath),
      )

      const nameMatch = /(?:named|called)\s+([a-z0-9._-]+)/i.exec(prompt)
      const repoName = nameMatch?.[1] || basename(targetPath).replace(/[^a-z0-9._-]/gi, '-') || 'harpy-project'
      const isPrivate = /\bprivate\b/i.test(lower)

      const status = await step('git_status', 'Checking Git status', () => getGitStatus(targetPath))
      const created = await step('github_create_repo', `Creating GitHub repository ${repoName}`, () =>
        createRepository(account.accessToken, { name: repoName, private: isPrivate }),
      )

      if (!status.isGitRepo) {
        await step('git_init', 'Initializing local Git repository', () => initRepository(targetPath, created.defaultBranch || 'main'))
      }

      await step('git_remote', `Configuring origin remote (${created.fullName})`, () =>
        setRemoteOrigin(targetPath, created.cloneUrl),
      )

      const gitignorePath = join(resolve(targetPath), '.gitignore')
      let hasGitignore = true
      try {
        await access(gitignorePath)
      } catch {
        hasGitignore = false
      }
      if (!hasGitignore) {
        await step('create_gitignore', 'Creating .gitignore for project', () =>
          writeFile(gitignorePath, buildDefaultGitignore(projectAnalysis.topLevelEntries), 'utf8'),
        )
      }

      await step('git_stage', 'Staging project files', () => stageFiles(targetPath))
      const commitDraft = await step('ai_commit_message', 'Generating initial commit message', () =>
        generateCommitMessage(targetPath, true),
      )
      const commitMsg = commitDraft.message || 'chore: initial commit'
      const committed = await step('git_commit', `Committing changes (${commitMsg})`, () =>
        commitChanges(targetPath, commitMsg),
      )

      const updatedStatus = await getGitStatus(targetPath)
      await step('git_push', `Pushing ${updatedStatus.branch || 'main'} to GitHub`, () =>
        pushChanges(targetPath, {
          remote: 'origin',
          branch: updatedStatus.branch || 'main',
          setUpstream: true,
          token: account.accessToken,
        }),
      )

      await store.setActiveRepo(userId, targetPath, created.fullName)
      await store.recordActivity(userId, {
        operation: 'ai.repo_init_and_push',
        status: 'success',
        summary: `Created ${created.fullName} and pushed commit ${committed.hash}`,
        repo: created.fullName,
      })

      const summary = [
        `Created repository **[${created.fullName}](${created.htmlUrl})** (${created.private ? 'Private' : 'Public'}) and pushed initial commit \`${committed.hash}\` (\`${commitMsg}\`).`,
      ].join('\n')
      emit({ type: 'delta', text: summary })
      emit({ type: 'done', summary })
      return
    }

    // 3. Create repository only
    if (/\bcreate\b.*\brepo/i.test(lower)) {
      if (!account) throw new Error('Connect your GitHub account first.')
      const nameMatch = /(?:named|called)\s+([a-z0-9._-]+)/i.exec(prompt)
      const repoName = nameMatch?.[1]
      if (!repoName) throw new Error('Specify the repository name, e.g. "Create a new repository named Harpy-AI-Backend".')
      const isPrivate = /\bprivate\b/i.test(lower)
      const pyIgnore = /\bpython\b/i.test(lower) ? 'Python' : /\bnode\b|\bnext\.?js\b/i.test(lower) ? 'Node' : undefined
      const created = await step('github_create_repo', `Creating repository ${repoName}`, () =>
        createRepository(account.accessToken, {
          name: repoName,
          private: isPrivate,
          autoInit: true,
          ...pyIgnore ? { gitignoreTemplate: pyIgnore } : {},
        }),
      )
      await store.recordActivity(userId, {
        operation: 'repo.create',
        status: 'success',
        summary: `Created ${created.fullName}`,
        repo: created.fullName,
      })
      const text = `Created repository **[${created.fullName}](${created.htmlUrl})** (${created.private ? 'Private' : 'Public'}).`
      emit({ type: 'delta', text })
      emit({ type: 'done', summary: text })
      return
    }

    // All remaining repository operations require an active local repo
    if (!repoPath) {
      throw new Error('No active repository selected. Select or clone a repository first.')
    }

    // 4. Commit automation
    if (/\bcommit\b/i.test(lower)) {
      const status = await step('git_status', 'Checking modified files', () => getGitStatus(repoPath))
      if (status.clean) {
        const msg = 'Working tree is clean — there are no changes to commit.'
        emit({ type: 'delta', text: msg })
        emit({ type: 'done', summary: msg })
        return
      }
      const draft = await step('ai_commit_message', 'Analyzing diff and generating commit message', () =>
        generateCommitMessage(repoPath, true),
      )
      if (/\bgenerate\b|\bsuggest\b/i.test(lower) && !/\bcommit these\b|\bcommit all\b|\band commit\b/i.test(lower)) {
        const msg = `Suggested commit message (${draft.category}, ${draft.analyzedFiles} files):\n\n\`${draft.message}\``
        emit({ type: 'delta', text: msg })
        emit({ type: 'done', summary: msg })
        return
      }
      await step('git_stage', 'Staging changes', () => stageFiles(repoPath))
      const committed = await step('git_commit', `Committing: ${draft.message}`, () =>
        commitChanges(repoPath, draft.message),
      )
      await store.recordActivity(userId, {
        operation: 'ai.commit',
        status: 'success',
        summary: `Committed ${committed.hash}: ${draft.message}`,
        repo: repoPath,
      })
      const msg = `Committed **${committed.hash}** with message: \`${draft.message}\``
      emit({ type: 'delta', text: msg })
      emit({ type: 'done', summary: msg })
      return
    }

    // 5. Push / Pull / Fetch / Behind check
    if (/\bpush\b/i.test(lower)) {
      const out = await step('git_push', 'Pushing changes to GitHub', () =>
        pushChanges(repoPath, { setUpstream: true, token: account?.accessToken }),
      )
      await store.recordActivity(userId, {
        operation: 'git.push',
        status: 'success',
        summary: 'Pushed commits to remote',
        repo: repoPath,
      })
      const msg = `Push complete:\n\`\`\`\n${out}\n\`\`\``
      emit({ type: 'delta', text: msg })
      emit({ type: 'done', summary: 'Push complete' })
      return
    }

    if (/\bpull\b/i.test(lower)) {
      const branchMatch = /from\s+(?:the\s+)?([a-z0-9._/-]+)(?:\s+branch)?/i.exec(prompt)
      const out = await step('git_pull', 'Pulling latest changes', () =>
        pullChanges(repoPath, {
          remote: 'origin',
          branch: branchMatch?.[1],
          token: account?.accessToken,
        }),
      )
      await store.recordActivity(userId, {
        operation: 'git.pull',
        status: 'success',
        summary: `Pulled latest changes${branchMatch?.[1] ? ` from ${branchMatch[1]}` : ''}`,
        repo: repoPath,
      })
      const msg = `Pull complete:\n\`\`\`\n${out}\n\`\`\``
      emit({ type: 'delta', text: msg })
      emit({ type: 'done', summary: 'Pull complete' })
      return
    }

    if (/\bbehind\b|\bfetch\b|\bsync\b/i.test(lower)) {
      await step('git_fetch', 'Fetching remote updates', () =>
        fetchUpdates(repoPath, { token: account?.accessToken }),
      )
      const status = await step('git_status', 'Comparing local and remote branches', () => getGitStatus(repoPath))
      const msg = `Branch \`${status.branch}\` is **${status.ahead} ahead** and **${status.behind} behind** ${status.upstream ?? 'origin'}.`
      emit({ type: 'delta', text: msg })
      emit({ type: 'done', summary: msg })
      return
    }

    // 6. Pull request creation / review
    if (/\bpull request\b|\bpr\b/i.test(lower)) {
      if (!account) throw new Error('Connect your GitHub account first.')
      const status = await getGitStatus(repoPath)
      const fullName = prefs.activeRepoFullName || parseGitHubFullName(status.remoteUrl)
      if (!fullName) throw new Error('Could not determine GitHub owner/repo from origin remote.')
      const [owner = '', repo = ''] = fullName.split('/')

      if (/\breview\b/i.test(lower)) {
        const prs = await step('github_list_prs', `Fetching open pull requests for ${fullName}`, () =>
          listPullRequests(account.accessToken, owner, repo, 'open'),
        )
        const numMatch = /#?(\d+)/.exec(prompt)
        const targetPr = numMatch ? prs.find(p => p.number === Number(numMatch[1])) : prs[0]
        if (!targetPr) throw new Error('No open pull request found to review.')
        const files = await step('github_pr_files', `Reading changed files for PR #${targetPr.number}`, () =>
          listPullRequestFiles(account.accessToken, owner, repo, targetPr.number),
        )
        const patchSummary = files.map(f => `${f.filename} (+${f.additions}/-${f.deletions})\n${(f.patch || '').slice(0, 1500)}`).join('\n\n')
        const llmReview = await callConfiguredLlm({
          system: 'Review this pull request diff concisely. Identify potential bugs, edge cases, security concerns, and missing tests.',
          user: `PR #${targetPr.number}: ${targetPr.title}\n\n${patchSummary.slice(0, 12_000)}`,
          maxTokens: 700,
        })
        const msg = llmReview || `PR #${targetPr.number} (**${targetPr.title}**) touches ${files.length} file(s): ${files.map(f => `\`${f.filename}\``).join(', ')}.`
        emit({ type: 'delta', text: msg })
        emit({ type: 'done', summary: `Reviewed PR #${targetPr.number}` })
        return
      }

      const branchPair = /from\s+([a-z0-9._/-]+)\s+to\s+([a-z0-9._/-]+)/i.exec(prompt)
      const head = branchPair?.[1] || status.branch
      const base = branchPair?.[2] || 'main'
      const draft = await step('ai_pr_description', 'Generating PR title and description', () =>
        generatePullRequestText({ repoPath, headBranch: head, baseBranch: base }),
      )
      const pr = await step('github_create_pr', `Creating PR ${head} -> ${base}`, () =>
        createPullRequest(account.accessToken, owner, repo, {
          title: draft.title,
          body: draft.body,
          head,
          base,
        }),
      )
      await store.recordActivity(userId, {
        operation: 'pr.create',
        status: 'success',
        summary: `Opened PR #${pr.number}: ${pr.title}`,
        repo: fullName,
      })
      const msg = `Created Pull Request **[#${pr.number}: ${pr.title}](${pr.htmlUrl})** (\`${head}\` → \`${base}\`).`
      emit({ type: 'delta', text: msg })
      emit({ type: 'done', summary: msg })
      return
    }

    // 7. Repository analysis / recent commits / dependencies / security / general Q&A
    const analysis = await step('analyze_repository', 'Inspecting repository structure, commits, and status', () =>
      analyzeLocalRepository(repoPath),
    )
    let readmeSnippet = ''
    try {
      readmeSnippet = (await readFile(join(resolve(repoPath), 'README.md'), 'utf8')).slice(0, 2000)
    } catch {
      readmeSnippet = ''
    }
    const repos = account
      ? await step('github_repos', 'Checking GitHub metadata', () => listRepositories(account.accessToken)).catch(() => [])
      : []

    let streamedAny = false
    const llmAnswer = await callConfiguredLlm({
      ctx,
      history,
      system: 'You are Harpy AI Version Control Assistant. Answer the user accurately and helpfully using ONLY the observed repository data below. Never invent files or results.',
      user: [
        `User request: ${prompt}`,
        `Active repo path: ${repoPath}`,
        `Branch: ${analysis.status.branch || '(none)'} (ahead ${analysis.status.ahead}, behind ${analysis.status.behind})`,
        `Uncommitted files (${analysis.status.files.length}): ${analysis.status.files.map(f => `${f.status}:${f.path}`).join(', ') || 'clean'}`,
        `Top-level entries: ${analysis.topLevelEntries.join(', ') || '(none)'}`,
        `Recent commits:\n${analysis.recentCommits.map(c => `${c.shortHash} ${c.date} ${c.authorName}: ${c.subject}`).join('\n') || '(none)'}`,
        analysis.packageJson ? `package.json: ${JSON.stringify({ name: analysis.packageJson.name, scripts: analysis.packageJson.scripts, dependencies: analysis.packageJson.dependencies, devDependencies: analysis.packageJson.devDependencies })}` : '',
        readmeSnippet ? `README.md excerpt:\n${readmeSnippet}` : '',
        repos.length > 0 ? `Accessible GitHub repos count: ${repos.length}` : '',
      ].filter(Boolean).join('\n\n'),
      maxTokens: 1200,
      onDelta: (chunkText) => {
        streamedAny = true
        emit({ type: 'delta', text: chunkText })
      },
    })

    if (!streamedAny) {
      const fallback = [
        `### Repository Analysis (\`${basename(repoPath)}\`)`,
        `- **Branch:** \`${analysis.status.branch || 'N/A'}\` (${analysis.status.ahead} ahead, ${analysis.status.behind} behind)`,
        `- **Working tree:** ${analysis.status.clean ? 'Clean' : `${analysis.status.files.length} changed file(s)`}`,
        `- **Top-level structure:** ${analysis.topLevelEntries.slice(0, 20).map(e => `\`${e}\``).join(', ') || 'No files found'}`,
        analysis.recentCommits.length > 0
          ? `- **Recent commits:**\n${analysis.recentCommits.slice(0, 5).map(c => `  - \`${c.shortHash}\` ${c.subject} (${c.authorName})`).join('\n')}`
          : '- **Recent commits:** None',
      ].join('\n')
      emit({ type: 'delta', text: fallback })
    }
    emit({ type: 'done', summary: llmAnswer ? 'Response complete' : 'Analysis complete' })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    emit({ type: 'error', message })
  }
}

export { mergeBranch, switchBranch, createBranch }
