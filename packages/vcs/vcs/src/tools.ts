/**
 * Model-facing Version Control tools registered on `ctx.tools` so Harpy AI's
 * main agent can inspect status, manage GitHub repositories, run Git workflows,
 * and create/review/merge Pull Requests.
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  commitChanges,
  createBranch,
  fetchUpdates,
  getGitDiff,
  getGitLog,
  getGitStatus,
  mergeBranch,
  parseGitHubFullName,
  pullChanges,
  pushChanges,
  stageFiles,
  switchBranch,
} from './git-exec.ts'
import {
  addPullRequestComment,
  createPullRequest,
  createRepository,
  listPullRequests,
  listRepositories,
  mergePullRequest,
} from './github-api.ts'
import type { VcsStore } from './store.ts'

const DEFAULT_USER = 'local'
const OBJECT_OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
} as const

/** Register the four Version Control tools on `ctx.tools`. */
export function registerVcsTools(ctx: Context, store: VcsStore): void {
  if (!ctx.get('tools')) return

  ctx.tools.register(defineTool({
    name: 'vcs_status',
    description: 'Inspect Git status, active branch, ahead/behind counts, uncommitted files, and GitHub connection status.',
    parameters: {
      repoPath: {
        type: 'string',
        description: 'Optional local repository path; defaults to the active Version Control repository.',
      },
    },
    output: OBJECT_OUTPUT,
    async execute(args) {
      const prefs = await store.getPreferences(DEFAULT_USER)
      const account = await store.getAccount(DEFAULT_USER)
      const target = args.repoPath || prefs.activeRepoPath || process.cwd()
      const [status, commits] = await Promise.all([
        getGitStatus(target),
        getGitLog(target, 10),
      ])
      return {
        githubConnected: Boolean(account),
        ...account ? { githubUser: account.user.login } : {},
        status,
        recentCommits: commits,
      }
    },
    presentCall: () => ({ card: 'generic', title: 'Inspect VCS status', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'vcs_repos',
    description: 'List accessible GitHub repositories or create a new GitHub repository.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        description: 'Operation: "list" or "create".',
      },
      name: {
        type: 'string',
        description: 'Repository name when action is "create".',
      },
      description: {
        type: 'string',
        description: 'Optional repository description.',
      },
      isPrivate: {
        type: 'boolean',
        description: 'Whether the new repository is private.',
      },
      gitignoreTemplate: {
        type: 'string',
        description: 'Optional .gitignore template name (e.g. Node, Python).',
      },
    },
    output: OBJECT_OUTPUT,
    async execute(args) {
      const account = await store.getAccount(DEFAULT_USER)
      if (!account) {
        return { ok: false, error: 'No GitHub account is connected. Connect GitHub in Version Control first.' }
      }
      if (args.action === 'list') {
        const repos = await listRepositories(account.accessToken)
        return { ok: true, count: repos.length, repositories: repos }
      }
      if (args.action === 'create') {
        if (!args.name) return { ok: false, error: 'Repository name is required.' }
        const created = await createRepository(account.accessToken, {
          name: args.name,
          ...args.description !== undefined ? { description: args.description } : {},
          ...args.isPrivate !== undefined ? { private: args.isPrivate } : {},
          autoInit: true,
          ...args.gitignoreTemplate !== undefined ? { gitignoreTemplate: args.gitignoreTemplate } : {},
        })
        await store.recordActivity(DEFAULT_USER, {
          operation: 'repo.create',
          status: 'success',
          summary: `Created ${created.fullName}`,
          repo: created.fullName,
        })
        return { ok: true, repository: created }
      }
      return { ok: false, error: `Unsupported vcs_repos action: ${args.action}` }
    },
    presentCall: args => ({ card: 'generic', title: `GitHub repos (${args.action})`, kind: args.action === 'list' ? 'read' : 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'vcs_git_op',
    description: 'Execute local Git operations: diff, stage, commit, push, pull, fetch, create_branch, switch_branch, or merge_branch.',
    parameters: {
      operation: {
        type: 'string',
        required: true,
        description: 'One of: diff, stage, commit, push, pull, fetch, create_branch, switch_branch, merge_branch.',
      },
      repoPath: {
        type: 'string',
        description: 'Optional local repository path.',
      },
      message: {
        type: 'string',
        description: 'Commit message when operation is "commit".',
      },
      branch: {
        type: 'string',
        description: 'Branch name for branch/push/pull/merge operations.',
      },
      staged: {
        type: 'boolean',
        description: 'Read staged diff when operation is "diff".',
      },
    },
    output: OBJECT_OUTPUT,
    async execute(args) {
      const prefs = await store.getPreferences(DEFAULT_USER)
      const account = await store.getAccount(DEFAULT_USER)
      const repoPath = args.repoPath || prefs.activeRepoPath || process.cwd()

      switch (args.operation) {
        case 'diff':
          return { ok: true, diff: await getGitDiff(repoPath, { staged: args.staged }) }
        case 'stage':
          await stageFiles(repoPath)
          return { ok: true, status: await getGitStatus(repoPath) }
        case 'commit': {
          if (!args.message) return { ok: false, error: 'Commit message is required.' }
          const res = await commitChanges(repoPath, args.message)
          await store.recordActivity(DEFAULT_USER, {
            operation: 'git.commit',
            status: 'success',
            summary: `Committed ${res.hash}: ${args.message}`,
            repo: repoPath,
          })
          return { ok: true, ...res }
        }
        case 'push': {
          const out = await pushChanges(repoPath, { branch: args.branch, setUpstream: true, token: account?.accessToken })
          await store.recordActivity(DEFAULT_USER, { operation: 'git.push', status: 'success', summary: 'Pushed to origin', repo: repoPath })
          return { ok: true, output: out }
        }
        case 'pull': {
          const out = await pullChanges(repoPath, { branch: args.branch, token: account?.accessToken })
          await store.recordActivity(DEFAULT_USER, { operation: 'git.pull', status: 'success', summary: 'Pulled from origin', repo: repoPath })
          return { ok: true, output: out }
        }
        case 'fetch': {
          const out = await fetchUpdates(repoPath, { token: account?.accessToken })
          return { ok: true, output: out }
        }
        case 'create_branch':
          if (!args.branch) return { ok: false, error: 'Branch name is required.' }
          await createBranch(repoPath, args.branch, { checkout: true })
          return { ok: true, branch: args.branch }
        case 'switch_branch':
          if (!args.branch) return { ok: false, error: 'Branch name is required.' }
          await switchBranch(repoPath, args.branch)
          return { ok: true, branch: args.branch }
        case 'merge_branch':
          if (!args.branch) return { ok: false, error: 'Source branch name is required.' }
          return { ok: true, output: await mergeBranch(repoPath, args.branch) }
        default:
          return { ok: false, error: `Unsupported operation: ${args.operation}` }
      }
    },
    presentCall: args => ({ card: 'generic', title: `Git ${args.operation}`, kind: args.operation === 'diff' ? 'read' : 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'vcs_pull_request',
    description: 'List, create, comment on, or merge GitHub Pull Requests.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        description: 'One of: list, create, comment, merge.',
      },
      ownerRepo: {
        type: 'string',
        description: 'GitHub "owner/repo". Defaults to active repository origin.',
      },
      number: {
        type: 'number',
        description: 'Pull Request number for comment/merge.',
      },
      title: {
        type: 'string',
        description: 'PR title for create.',
      },
      body: {
        type: 'string',
        description: 'PR description or comment body.',
      },
      head: {
        type: 'string',
        description: 'Source branch for create.',
      },
      base: {
        type: 'string',
        description: 'Target branch for create.',
      },
    },
    output: OBJECT_OUTPUT,
    async execute(args) {
      const account = await store.getAccount(DEFAULT_USER)
      if (!account) return { ok: false, error: 'No GitHub account connected.' }
      const prefs = await store.getPreferences(DEFAULT_USER)
      let fullName = args.ownerRepo || prefs.activeRepoFullName
      if (!fullName && prefs.activeRepoPath) {
        const st = await getGitStatus(prefs.activeRepoPath)
        fullName = parseGitHubFullName(st.remoteUrl)
      }
      if (!fullName) return { ok: false, error: 'Could not resolve GitHub owner/repo.' }
      const [owner = '', repo = ''] = fullName.split('/')
      if (!owner || !repo) return { ok: false, error: 'Invalid owner/repo format.' }

      if (args.action === 'list') {
        return { ok: true, pullRequests: await listPullRequests(account.accessToken, owner, repo, 'all') }
      }
      if (args.action === 'create') {
        if (!args.title || !args.head || !args.base) {
          return { ok: false, error: 'title, head, and base are required to create a PR.' }
        }
        const pr = await createPullRequest(account.accessToken, owner, repo, {
          title: args.title,
          ...args.body !== undefined ? { body: args.body } : {},
          head: args.head,
          base: args.base,
        })
        await store.recordActivity(DEFAULT_USER, { operation: 'pr.create', status: 'success', summary: `Created PR #${pr.number}`, repo: fullName })
        return { ok: true, pullRequest: pr }
      }
      if (args.action === 'comment') {
        if (!args.number || !args.body) return { ok: false, error: 'number and body are required.' }
        return { ok: true, comment: await addPullRequestComment(account.accessToken, owner, repo, args.number, args.body) }
      }
      if (args.action === 'merge') {
        if (!args.number) return { ok: false, error: 'number is required.' }
        const res = await mergePullRequest(account.accessToken, owner, repo, args.number)
        await store.recordActivity(DEFAULT_USER, { operation: 'pr.merge', status: 'success', summary: `Merged PR #${args.number}`, repo: fullName })
        return { ok: true, ...res }
      }
      return { ok: false, error: `Unsupported action: ${args.action}` }
    },
    presentCall: args => ({ card: 'generic', title: `GitHub PR (${args.action})`, kind: args.action === 'list' ? 'read' : 'other' }),
  }))
}
