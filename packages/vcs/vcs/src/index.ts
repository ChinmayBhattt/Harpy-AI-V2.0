/**
 * Host Version Control System plugin (`@deepseek-ai/dsh-vcs`).
 * Mounts `/api/vcs/*` endpoints on `ctx.webServer` when available and
 * registers model-facing `vcs_*` tools on `ctx.tools` when available.
 * @module @deepseek-ai/dsh-vcs
 */

import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { registerBrowserOpen } from './browser-open.ts'
import { registerDesktopDownloadRoutes } from './desktop-download.ts'
import { registerDocGen } from './doc-gen.ts'
import { registerDocRead } from './doc-read.ts'
import { registerEffortRoutes } from './effort-routes.ts'
import { registerImageGen } from './image-gen.ts'
import { registerProjectsAndLibraryRoutes } from './projects-library.ts'
import { registerSkillsRoutes } from './skills-routes.ts'
import { registerStorageRoutes } from './storage-routes.ts'
import { registerVcsRoutes } from './routes.ts'
import { resolveVcsStateDir, VcsStore } from './store.ts'
import { registerVcsTools } from './tools.ts'
import type { Config as VcsConfig } from './types.ts'

export type {
  CreateRepositoryInput,
  GitBranchEntry,
  GitCommitEntry,
  GitFileChange,
  GitHubPullRequest,
  GitHubPullRequestComment,
  GitHubPullRequestFile,
  GitHubRepository,
  GitHubUserProfile,
  GitStatusSummary,
  TrackedRepository,
  VcsActivityEntry,
  VcsAiStreamEvent,
  VcsConnectionStatus,
} from './types.ts'

/** Cordis plugin name. */
export const name = 'vcs'

/** Optional Host services consumed when mounted. */
export const inject = {
  webServer: { required: false },
  tools: { required: false },
  llm: { required: false },
  agentDefaultModel: { required: false },
  systemPrompt: { required: false },
  workingDirectory: { required: false },
}

/** Plugin configuration accepted from `cordis.yml` / profile patches. */
export type Config = VcsConfig

/** Validated configuration schema for `cordis.yml` / profile patches. */
export const Config: Schema<VcsConfig> = Schema.object({
  githubClientId: Schema.string().description('GitHub OAuth App Client ID (falls back to GITHUB_CLIENT_ID env var).'),
  githubClientSecret: Schema.string().description('GitHub OAuth App Client Secret (falls back to GITHUB_CLIENT_SECRET env var).'),
  githubScopes: Schema.string().description('Space-separated GitHub OAuth scopes.').default('repo read:user user:email'),
  gitTimeoutMs: Schema.number().min(1000).max(300_000).description('Timeout in ms for local git commands.').default(30_000),
  githubTimeoutMs: Schema.number().min(1000).max(120_000).description('Timeout in ms for GitHub API requests.').default(20_000),
  stateDirName: Schema.string().description('Directory name under $DSH_HOME for VCS state and cloned repos.').default('vcs'),
})

/**
 * Activate the Host Version Control plugin.
 * @param ctx - Cordis plugin context.
 * @param config - Validated plugin configuration.
 */
export function apply(ctx: Context, config: VcsConfig = {}): void {
  const store = new VcsStore(resolveVcsStateDir(config.stateDirName))
  registerVcsRoutes(ctx, store, config)
  registerStorageRoutes(ctx)
  registerProjectsAndLibraryRoutes(ctx)
  registerDesktopDownloadRoutes(ctx)
  registerEffortRoutes(ctx)
  registerSkillsRoutes(ctx)
  registerVcsTools(ctx, store)
  registerImageGen(ctx)
  registerDocGen(ctx)
  registerDocRead(ctx)
  registerBrowserOpen(ctx)
}
