/**
 * Cloudflare Workers AI adapter using the OpenAI-compatible `/ai/v1/chat/completions` endpoint.
 *
 * @module @deepseek-ai/dsh-llm-cloudflare/adapter
 */

import { brandString } from '@deepseek-ai/dsh-brand'
import {
  LlmAdapter,
  LlmError,
} from '@deepseek-ai/dsh-llm'
import type {
  ContentBlock,
  FinishReason,
  GenerateOptions,
  LlmModelInfo,
  LlmProviderInfo,
  LlmResolvedModelInfo,
  Message,
  RequestMessage,
  StreamChunk,
  TokenUsage,
  ToolCallId,
} from '@deepseek-ai/dsh-llm'
import { parseSseJsonStream } from './sse.ts'

export const CLOUDFLARE_PROVIDER_ID = 'cloudflare'
export const CLOUDFLARE_PROVIDER_NAME = 'Cloudflare Workers AI (Default)'
export const DEFAULT_CLOUDFLARE_MODEL = '@cf/google/gemma-4-26b-a4b-it'
export const SECONDARY_CLOUDFLARE_MODEL = '@cf/qwen/qwen3.8-27b'
export const DEFAULT_CLOUDFLARE_TIMEOUT_MS = 60_000

/** Verified Cloudflare Workers AI models with function calling, reasoning, and streaming. */
export const CLOUDFLARE_MODELS: readonly LlmModelInfo[] = [
  {
    provider: CLOUDFLARE_PROVIDER_ID,
    id: DEFAULT_CLOUDFLARE_MODEL,
    name: 'Gemma 4 26B A4B IT (Default)',
    inputModalities: ['text', 'image'],
  },
  {
    provider: CLOUDFLARE_PROVIDER_ID,
    id: SECONDARY_CLOUDFLARE_MODEL,
    name: 'Qwen 3.8 27B',
    inputModalities: ['text', 'image'],
  },
]

/** Runtime options resolved from environment and plugin config. */
export interface CloudflareResolvedOptions {
  readonly accountId?: string | undefined
  readonly apiToken?: string | undefined
  readonly defaultModel: string
  readonly baseURL?: string | undefined
  readonly timeoutMs: number
}

interface OpenAiToolCallDelta {
  index?: number
  id?: string
  function?: {
    name?: string
    arguments?: string
  }
}

type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | OpenAiContentPart[] | null
  tool_call_id?: string
  tool_calls?: {
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }[]
}

export interface CloudflareAttachmentReader {
  readImageRequest(
    ref: Extract<ContentBlock, { type: 'image' }>['attachment'],
    target: { width: number; height: number; maxImageBytes: number; imageTargetBytes: number },
    signal?: AbortSignal,
  ): Promise<{ data: Uint8Array; mediaType: string }>
}

function textFromBlocks(blocks: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    if (block.type === 'text') {
      parts.push(block.text)
    } else if (block.type === 'image') {
      parts.push(block.attachment.name ? `[image: ${block.attachment.name}]` : '[image attachment]')
    } else if (block.type === 'file') {
      parts.push(`[file: ${block.attachment.name}]`)
    }
  }
  return parts.join('\n')
}

async function serializeUserContent(
  blocks: readonly ContentBlock[],
  attachments: CloudflareAttachmentReader | undefined,
  signal: AbortSignal | undefined,
): Promise<string | OpenAiContentPart[]> {
  const hasImage = blocks.some(b => b.type === 'image' && b.offloaded !== true)
  if (!hasImage || !attachments) {
    return textFromBlocks(blocks)
  }

  const parts: OpenAiContentPart[] = []
  for (const block of blocks) {
    if (block.type === 'text') {
      if (block.text.length > 0) parts.push({ type: 'text', text: block.text })
    } else if (block.type === 'image') {
      if (block.offloaded === true) {
        parts.push({ type: 'text', text: block.attachment.name ? `[image offloaded: ${block.attachment.name}]` : '[image offloaded]' })
        continue
      }
      try {
        const version = await attachments.readImageRequest(
          block.attachment,
          {
            width: Math.min(block.attachment.width || 2048, 2048),
            height: Math.min(block.attachment.height || 2048, 2048),
            maxImageBytes: 4 * 1024 * 1024,
            imageTargetBytes: 2 * 1024 * 1024,
          },
          signal,
        )
        const dataUrl = `data:${version.mediaType};base64,${Buffer.from(version.data).toString('base64')}`
        parts.push({ type: 'image_url', image_url: { url: dataUrl } })
      } catch {
        parts.push({ type: 'text', text: block.attachment.name ? `[image: ${block.attachment.name}]` : '[image attachment]' })
      }
    } else if (block.type === 'file') {
      parts.push({ type: 'text', text: `[file: ${block.attachment.name}]` })
    }
  }

  return parts.length > 0 ? parts : textFromBlocks(blocks)
}

async function serializeMessages(
  system: string | undefined,
  messages: readonly RequestMessage[],
  attachments: CloudflareAttachmentReader | undefined,
  signal: AbortSignal | undefined,
): Promise<OpenAiMessage[]> {
  const result: OpenAiMessage[] = []
  if (system !== undefined && system.length > 0) {
    result.push({ role: 'system', content: system })
  }

  for (const msg of messages) {
    if (msg.role === 'system' || msg.role === 'developer') {
      const content = typeof msg.content === 'string' ? msg.content : textFromBlocks(msg.content)
      if (content.length > 0) result.push({ role: 'system', content })
      continue
    }

    if (msg.role === 'user') {
      const projected = typeof msg.content === 'string'
        ? msg.content
        : await serializeUserContent(msg.content, attachments, signal)
      result.push({ role: 'user', content: projected })
      continue
    }

    if (msg.role === 'assistant') {
      const textParts: string[] = []
      const toolCalls: NonNullable<OpenAiMessage['tool_calls']> = []
      for (const block of (msg as Extract<Message, { role: 'assistant' }>).content) {
        if (block.type === 'text') textParts.push(block.text)
        if (block.type === 'tool-call') {
          toolCalls.push({
            id: String(block.id),
            type: 'function',
            function: {
              name: block.name,
              arguments: typeof block.arguments === 'string' ? block.arguments : JSON.stringify(block.arguments ?? {}),
            },
          })
        }
      }
      result.push({
        role: 'assistant',
        content: textParts.length > 0 ? textParts.join('') : null,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      })
      continue
    }

    if (msg.role === 'tool') {
      const text = textFromBlocks(msg.content)
      result.push({
        role: 'tool',
        tool_call_id: String(msg.toolCallId),
        content: text.length > 0 ? text : (msg.isError ? 'Tool execution failed.' : 'OK'),
      })
    }
  }

  return result
}

function isQuotaExhaustedMessage(text: string): boolean {
  const lower = text.toLowerCase()
  return (
    lower.includes('quota')
    || lower.includes('neurons')
    || lower.includes('free tier')
    || lower.includes('exceeded')
    || lower.includes('billing')
  )
}

function isRateLimitMessage(text: string): boolean {
  const lower = text.toLowerCase()
  return (
    lower.includes('rate limit')
    || lower.includes('rate_limit')
    || lower.includes('too many requests')
  )
}

function parseRetryAfterMs(headers: Headers | undefined): number | undefined {
  const raw = headers?.get('retry-after')?.trim()
  if (!raw) return undefined
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds * 1000)
  }
  const timestamp = Date.parse(raw)
  if (Number.isFinite(timestamp)) {
    const delta = timestamp - Date.now()
    if (delta > 0) return delta
  }
  return undefined
}

function classifyHttpError(status: number, bodyText: string, headers?: Headers): LlmError {
  if (status === 401 || status === 403) {
    return new LlmError(
      'Cloudflare Workers AI authentication failed. Check CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.',
      'INVALID_CREDENTIAL',
      { status },
    )
  }
  if (status === 402 || isQuotaExhaustedMessage(bodyText)) {
    return new LlmError(
      'The default AI service (Cloudflare Workers AI) is temporarily unavailable because the free quota or rate limit was reached. Wait a moment or configure your own custom API key in Settings -> Models.',
      'QUOTA',
      { status },
    )
  }
  if (status === 429 || isRateLimitMessage(bodyText)) {
    const retryAfterMs = parseRetryAfterMs(headers)
    return new LlmError(
      'Cloudflare Workers AI rate limit reached. Retrying automatically.',
      'RATE_LIMIT',
      {
        status,
        ...(retryAfterMs !== undefined ? { providerRetryAfterMs: retryAfterMs } : {}),
      },
    )
  }
  if (status >= 500) {
    return new LlmError(`Cloudflare Workers AI upstream error (HTTP ${status}).`, 'SERVER', { status })
  }
  return new LlmError(`Cloudflare Workers AI request failed (HTTP ${status}).`, 'INVALID_REQUEST', { status })
}

function mapFinishReason(raw: unknown): FinishReason {
  if (raw === 'tool_calls') return { kind: 'tool-calls' }
  if (raw === 'length') return { kind: 'max-tokens' }
  return { kind: 'stop' }
}

/**
 * First-class {@link LlmAdapter} for Cloudflare Workers AI.
 * Reads credentials strictly from server-side environment variables.
 */
export class CloudflareWorkersAiAdapter extends LlmAdapter {
  constructor(
    private readonly getOptions: () => CloudflareResolvedOptions,
    private readonly resolveAttachments?: () => CloudflareAttachmentReader | undefined,
  ) {
    super()
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: CLOUDFLARE_PROVIDER_NAME }
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const { defaultModel } = this.getOptions()
    const models = CLOUDFLARE_MODELS.map(m => ({ ...m, provider }))
    if (!models.some(m => m.id === defaultModel)) {
      models.unshift({
        provider,
        id: defaultModel,
        name: `${defaultModel} (Default)`,
        inputModalities: ['text'],
      })
    }
    return models
  }

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    const list = await this.listModels(provider)
    const found = list.find(m => m.id === model)
    return found ?? { provider, id: model, name: model, inputModalities: ['text'] }
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const cfg = this.getOptions()
    if (!cfg.accountId || !cfg.apiToken) {
      throw new LlmError(
        'Cloudflare Workers AI is not configured. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN on the server, or select a custom provider in Settings -> Models.',
        'MISSING_CREDENTIAL',
      )
    }

    const baseURL = cfg.baseURL ?? `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/ai/v1`
    const endpoint = `${baseURL.replace(/\/+$/, '')}/chat/completions`
    const startedAt = Date.now()

    const effort = (process.env.DSH_EFFORT_LEVEL ?? 'medium').toLowerCase()
    const effortMaxTokens = effort === 'low'
      ? 1024
      : effort === 'high'
        ? 8192
        : effort === 'extra'
          ? 16384
          : 8192
    const effortInstruction = effort === 'low'
      ? '\n\n[Response Effort: Low — Keep your answer concise, direct, and focused on essentials.]'
      : effort === 'high'
        ? '\n\n[Response Effort: High — Provide thorough, detailed reasoning and comprehensive coverage.]'
        : effort === 'extra'
          ? '\n\n[Response Effort: Extra — Provide maximum depth, exhaustive detail, edge cases, and complete examples.]'
          : ''

    const systemWithEffort = options.system ? `${options.system}${effortInstruction}` : (effortInstruction.trim() || undefined)
    const attachments = this.resolveAttachments?.()
    const body: Record<string, unknown> = {
      model: options.model || cfg.defaultModel,
      messages: await serializeMessages(systemWithEffort, options.messages, attachments, options.signal),
      stream: true,
      max_tokens: effortMaxTokens,
    }
    if (options.temperature !== undefined) body['temperature'] = options.temperature
    if (options.maxTokens !== undefined && process.env.DSH_EFFORT_LEVEL === undefined) {
      body['max_tokens'] = options.maxTokens
    }
    if (options.stop !== undefined && options.stop.length > 0) body['stop'] = options.stop
    if (options.tools !== undefined && options.tools.length > 0) {
      body['tools'] = options.tools.map(t => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }))
    }

    const timeoutSignal = AbortSignal.timeout(cfg.timeoutMs)
    const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal

    let response: Response
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${cfg.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal,
      })
    } catch (error) {
      if (options.signal?.aborted) {
        throw new LlmError('Cloudflare Workers AI request aborted.', 'ABORTED', { cause: error })
      }
      if (timeoutSignal.aborted) {
        throw new LlmError(`Cloudflare Workers AI request timed out after ${cfg.timeoutMs}ms.`, 'TIMEOUT', { cause: error })
      }
      throw new LlmError('Failed to reach Cloudflare Workers AI endpoint.', 'TRANSPORT', { cause: error })
    }

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '')
      console.warn('[llm-cloudflare]', { model: body['model'], status: response.status, durationMs: Date.now() - startedAt })
      throw classifyHttpError(response.status, errorBody, response.headers)
    }

    if (!response.body) {
      throw new LlmError('Cloudflare Workers AI returned an empty response body.', 'EMPTY_RESPONSE')
    }

    let nextBlockIndex = 0
    let textBlockIndex: number | undefined
    let textBuffer = ''
    let reasoningBlockIndex: number | undefined
    let reasoningBuffer = ''
    const toolBuffers = new Map<number, { blockIndex: number; id: ToolCallId; name: string; args: string }>()
    let finishReason: FinishReason = { kind: 'stop' }
    let usage: TokenUsage | undefined

    try {
      for await (const chunk of parseSseJsonStream(response.body, signal)) {
        const choices = Array.isArray(chunk['choices']) ? chunk['choices'] as Record<string, unknown>[] : []
        const first = choices[0]
        if (first) {
          const delta = (first['delta'] ?? {}) as Record<string, unknown>

          const reasoningPiece = typeof delta['reasoning'] === 'string'
            ? delta['reasoning']
            : typeof delta['reasoning_content'] === 'string'
              ? delta['reasoning_content']
              : undefined
          if (reasoningPiece && reasoningPiece.length > 0) {
            if (reasoningBlockIndex === undefined) {
              reasoningBlockIndex = nextBlockIndex++
              yield { type: 'block-start', index: reasoningBlockIndex, blockType: 'reasoning' }
            }
            reasoningBuffer += reasoningPiece
            yield { type: 'reasoning-delta', index: reasoningBlockIndex, text: reasoningPiece }
          }

          const contentPiece = typeof delta['content'] === 'string' ? delta['content'] : undefined
          if (contentPiece && contentPiece.length > 0) {
            if (textBlockIndex === undefined) {
              textBlockIndex = nextBlockIndex++
              yield { type: 'block-start', index: textBlockIndex, blockType: 'text' }
            }
            textBuffer += contentPiece
            yield { type: 'text-delta', index: textBlockIndex, text: contentPiece }
          }

          const toolDeltas = Array.isArray(delta['tool_calls']) ? delta['tool_calls'] as OpenAiToolCallDelta[] : []
          for (const tc of toolDeltas) {
            const idx = tc.index ?? 0
            let entry = toolBuffers.get(idx)
            if (!entry) {
              const blockIndex = nextBlockIndex++
              const id = brandString<ToolCallId>(tc.id ?? `cf_call_${idx}`)
              const name = tc.function?.name ?? ''
              entry = { blockIndex, id, name, args: '' }
              toolBuffers.set(idx, entry)
              yield { type: 'block-start', index: blockIndex, blockType: 'tool-call' }
            }
            if (tc.function?.name) entry.name = tc.function.name
            const argsDelta = tc.function?.arguments ?? ''
            entry.args += argsDelta
            yield {
              type: 'tool-call-delta',
              index: entry.blockIndex,
              id: entry.id,
              ...(tc.function?.name ? { name: tc.function.name } : {}),
              argumentsDelta: argsDelta,
            }
          }

          if (first['finish_reason'] !== undefined && first['finish_reason'] !== null) {
            finishReason = mapFinishReason(first['finish_reason'])
          }
        }

        const rawUsage = chunk['usage'] as Record<string, unknown> | undefined
        if (rawUsage && typeof rawUsage['prompt_tokens'] === 'number' && typeof rawUsage['completion_tokens'] === 'number') {
          usage = {
            inputTokens: rawUsage['prompt_tokens'],
            outputTokens: rawUsage['completion_tokens'],
            ...(typeof rawUsage['total_tokens'] === 'number' ? { totalTokens: rawUsage['total_tokens'] } : {}),
          }
        }
      }
    } catch (error) {
      if (options.signal?.aborted) {
        throw new LlmError('Cloudflare Workers AI request aborted.', 'ABORTED', { cause: error })
      }
      if (timeoutSignal.aborted) {
        throw new LlmError(`Cloudflare Workers AI stream timed out after ${cfg.timeoutMs}ms.`, 'TIMEOUT', { cause: error })
      }
      throw new LlmError('Cloudflare Workers AI stream interrupted.', 'TRANSPORT', { cause: error })
    }

    const leakedToolCall = (value: string): boolean =>
      value.includes('<|tool_call>') || value.includes('<tool_call|>')

    const hasVisibleOutput = textBuffer.trim().length > 0 || toolBuffers.size > 0
    if (toolBuffers.size === 0 && (leakedToolCall(reasoningBuffer) || leakedToolCall(textBuffer))) {
      throw new LlmError(
        'Cloudflare Workers AI emitted a raw tool call instead of structured tool_calls. Retrying.',
        'INVALID_TOOL_ARGUMENTS',
      )
    }
    if (!hasVisibleOutput && finishReason.kind === 'stop') {
      throw new LlmError('Cloudflare Workers AI returned no visible output.', 'EMPTY_RESPONSE')
    }
    if (toolBuffers.size > 0 && finishReason.kind === 'stop') {
      finishReason = { kind: 'tool-calls' }
    }

    if (reasoningBlockIndex !== undefined) {
      yield { type: 'block-end', index: reasoningBlockIndex, block: { type: 'reasoning', text: reasoningBuffer } }
    }
    if (textBlockIndex !== undefined) {
      yield { type: 'block-end', index: textBlockIndex, block: { type: 'text', text: textBuffer } }
    }
    for (const entry of toolBuffers.values()) {
      yield {
        type: 'block-end',
        index: entry.blockIndex,
        block: { type: 'tool-call', id: entry.id, name: entry.name, arguments: entry.args || '{}' },
      }
    }

    if (usage) {
      yield { type: 'usage', usage }
    }

    console.info('[llm-cloudflare]', {
      model: body['model'],
      durationMs: Date.now() - startedAt,
      finish: finishReason.kind,
      inputTokens: usage?.inputTokens,
      outputTokens: usage?.outputTokens,
    })

    yield { type: 'finish', reason: finishReason }
  }
}
