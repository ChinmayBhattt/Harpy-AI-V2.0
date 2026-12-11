/**
 * Cloudflare Workers AI LLM plugin for DeepSeek Harness / Harpy AI.
 *
 * Registers `cloudflare-workers-ai` as a first-class provider using server-side
 * `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and `CLOUDFLARE_MODEL`.
 *
 * @module @deepseek-ai/dsh-llm-cloudflare
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-llm'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import z from '@deepseek-ai/schemastery'
import {
  CLOUDFLARE_MODELS,
  CLOUDFLARE_PROVIDER_ID,
  CLOUDFLARE_PROVIDER_NAME,
  CloudflareWorkersAiAdapter,
  DEFAULT_CLOUDFLARE_MODEL,
  DEFAULT_CLOUDFLARE_TIMEOUT_MS,
  SECONDARY_CLOUDFLARE_MODEL,
} from './adapter.ts'
import type { CloudflareResolvedOptions } from './adapter.ts'

export {
  CLOUDFLARE_MODELS,
  CLOUDFLARE_PROVIDER_ID,
  CLOUDFLARE_PROVIDER_NAME,
  CloudflareWorkersAiAdapter,
  DEFAULT_CLOUDFLARE_MODEL,
  DEFAULT_CLOUDFLARE_TIMEOUT_MS,
  SECONDARY_CLOUDFLARE_MODEL,
}
export type { CloudflareResolvedOptions }

export const name = 'llm-cloudflare'
export const inject = ['llm']

/** Plugin configuration; credentials always resolve from server environment variables. */
export interface Config {
  /** Override default Cloudflare model ID (defaults to `CLOUDFLARE_MODEL` or `@cf/google/gemma-4-26b-a4b-it`). */
  model?: string
  /** Optional custom Cloudflare AI v1 base URL. */
  baseURL?: string
  /** Request timeout in milliseconds. */
  timeoutMs?: number
}

export const Config = z.object({
  model: z.string(),
  baseURL: z.string(),
  timeoutMs: z.number().min(1000).max(300_000),
})

/**
 * Resolve Cloudflare runtime options from server environment variables and plugin config.
 * @param config - Plugin configuration.
 * @param env - Process/launch environment map.
 * @returns Resolved options without exposing secrets to clients.
 */
export function resolveCloudflareOptions(
  config: Config,
  env: {
    readonly CLOUDFLARE_ACCOUNT_ID?: string | undefined
    readonly CLOUDFLARE_API_TOKEN?: string | undefined
    readonly CLOUDFLARE_MODEL?: string | undefined
    readonly CLOUDFLARE_BASE_URL?: string | undefined
    readonly CLOUDFLARE_TIMEOUT_MS?: string | undefined
  },
): CloudflareResolvedOptions {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() || undefined
  const apiToken = env.CLOUDFLARE_API_TOKEN?.trim() || undefined
  const envModel = env.CLOUDFLARE_MODEL?.trim() || undefined
  const envBaseURL = env.CLOUDFLARE_BASE_URL?.trim() || undefined
  const envTimeout = env.CLOUDFLARE_TIMEOUT_MS ? Number(env.CLOUDFLARE_TIMEOUT_MS) : undefined
  return {
    accountId,
    apiToken,
    defaultModel: config.model?.trim() || envModel || DEFAULT_CLOUDFLARE_MODEL,
    baseURL: config.baseURL?.trim() || envBaseURL,
    timeoutMs: config.timeoutMs ?? (Number.isFinite(envTimeout) && envTimeout! > 0 ? envTimeout! : DEFAULT_CLOUDFLARE_TIMEOUT_MS),
  }
}

/** Register the Cloudflare Workers AI adapter on `ctx.llm`. */
export function apply(ctx: Context, config: Config): void {
  const adapter = new CloudflareWorkersAiAdapter(() => {
    const snap = launchEnvironmentOf(ctx)
    return resolveCloudflareOptions(config, {
      CLOUDFLARE_ACCOUNT_ID: snap.get('CLOUDFLARE_ACCOUNT_ID')?.value ?? process.env['CLOUDFLARE_ACCOUNT_ID'],
      CLOUDFLARE_API_TOKEN: snap.get('CLOUDFLARE_API_TOKEN')?.value ?? process.env['CLOUDFLARE_API_TOKEN'],
      CLOUDFLARE_MODEL: snap.get('CLOUDFLARE_MODEL')?.value ?? process.env['CLOUDFLARE_MODEL'],
      CLOUDFLARE_BASE_URL: snap.get('CLOUDFLARE_BASE_URL')?.value ?? process.env['CLOUDFLARE_BASE_URL'],
      CLOUDFLARE_TIMEOUT_MS: snap.get('CLOUDFLARE_TIMEOUT_MS')?.value ?? process.env['CLOUDFLARE_TIMEOUT_MS'],
    })
  }, () => ctx.get('attachments'))
  ctx.llm.registerAdapter([CLOUDFLARE_PROVIDER_ID], adapter)
  ctx.llm.registerConfigurableProviders([
    {
      provider: CLOUDFLARE_PROVIDER_ID,
      displayName: CLOUDFLARE_PROVIDER_NAME,
      settingsNs: name,
      settingsPath: [],
    },
  ])
}
