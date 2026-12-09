import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { generateCommitMessage, generatePullRequestText } from '../src/ai-assistant.ts'
import {
  commitChanges,
  createBranch,
  deleteBranch,
  getGitDiff,
  getGitLog,
  getGitStatus,
  initRepository,
  listBranches,
  mergeBranch,
  parseGitHubFullName,
  stageFiles,
  switchBranch,
} from '../src/git-exec.ts'
import { VcsStore } from '../src/store.ts'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('VcsStore', () => {
  it('encrypts GitHub tokens on disk and persists repo preferences and activity logs', async () => {
    const dir = await makeTempDir('dsh-vcs-store-')
    const store = new VcsStore(dir)

    await store.setAccount('user_1', {
      accessToken: 'ghp_super_secret_token_12345',
      authMethod: 'token',
      scopes: ['repo', 'read:user'],
      user: {
        id: 42,
        login: 'octocat',
        name: 'The Octocat',
        avatarUrl: 'https://avatars.githubusercontent.com/u/42',
        htmlUrl: 'https://github.com/octocat',
      },
      connectedAt: '2026-12-09T00:00:00.000Z',
    })

    const rawFile = await readFile(join(dir, 'user-user_1.json'), 'utf8')
    expect(rawFile).not.toContain('ghp_super_secret_token_12345')

    const loaded = await store.getAccount('user_1')
    expect(loaded?.accessToken).toBe('ghp_super_secret_token_12345')
    expect(loaded?.user.login).toBe('octocat')

    await store.setActiveRepo('user_1', '/tmp/my-repo', 'octocat/my-repo')
    await store.recordActivity('user_1', {
      operation: 'git.commit',
      status: 'success',
      summary: 'Committed initial files',
      repo: 'octocat/my-repo',
    })

    const prefs = await store.getPreferences('user_1')
    expect(prefs.activeRepoFullName).toBe('octocat/my-repo')
    expect(prefs.trackedRepos).toHaveLength(1)
    expect(prefs.activities[0]?.summary).toBe('Committed initial files')

    await store.clearAccount('user_1')
    expect(await store.getAccount('user_1')).toBeUndefined()
  })
})

describe('git-exec & AI helpers', () => {
  it('parses GitHub HTTPS and SSH remote URLs', () => {
    expect(parseGitHubFullName('https://github.com/ChinmayBhattt/Harpy-AI-V2.0.git')).toBe('ChinmayBhattt/Harpy-AI-V2.0')
    expect(parseGitHubFullName('git@github.com:octocat/hello-world.git')).toBe('octocat/hello-world')
    expect(parseGitHubFullName('https://gitlab.com/org/repo.git')).toBeUndefined()
  })

  it('executes init, stage, diff, commit, branch, merge, and AI commit/PR generation on a real git repo', async () => {
    const repoDir = await makeTempDir('dsh-vcs-git-')
    await initRepository(repoDir, 'main')

    await writeFile(join(repoDir, 'README.md'), '# Harpy Test\n', 'utf8')
    const beforeStage = await getGitStatus(repoDir)
    expect(beforeStage.isGitRepo).toBe(true)
    expect(beforeStage.untrackedCount).toBe(1)

    await stageFiles(repoDir, ['README.md'])
    const diff = await getGitDiff(repoDir, { staged: true })
    expect(diff).toContain('Harpy Test')

    const commitDraft = await generateCommitMessage(repoDir, true)
    expect(commitDraft.message.length).toBeGreaterThan(0)
    expect(commitDraft.analyzedFiles).toBe(1)

    const committed = await commitChanges(repoDir, commitDraft.message, {
      authorName: 'Harpy Test',
      authorEmail: 'test@harpy.local',
    })
    expect(committed.hash.length).toBeGreaterThanOrEqual(7)

    await createBranch(repoDir, 'feature/auth', { checkout: true })
    await writeFile(join(repoDir, 'auth.ts'), 'export const auth = true\n', 'utf8')
    await stageFiles(repoDir)
    await commitChanges(repoDir, 'feat: add auth module', {
      authorName: 'Harpy Test',
      authorEmail: 'test@harpy.local',
    })

    const prDraft = await generatePullRequestText({
      repoPath: repoDir,
      headBranch: 'feature/auth',
      baseBranch: 'main',
    })
    expect(prDraft.title).toContain('feature/auth')

    await switchBranch(repoDir, 'main')
    await mergeBranch(repoDir, 'feature/auth')
    await deleteBranch(repoDir, 'feature/auth')

    const branches = await listBranches(repoDir)
    expect(branches.map(b => b.name)).toEqual(['main'])

    const log = await getGitLog(repoDir, 10)
    expect(log).toHaveLength(2)
  })
})
