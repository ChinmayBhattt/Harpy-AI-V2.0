import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, { LlmError } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, MessageId, StreamChunk, ToolCallId } from '@deepseek-ai/dsh-llm'
import * as cloudflarePlugin from '../src/index.ts'
import {
  CLOUDFLARE_PROVIDER_ID,
  CloudflareWorkersAiAdapter,
  DEFAULT_CLOUDFLARE_MODEL,
  SECONDARY_CLOUDFLARE_MODEL,
  resolveCloudflareOptions,
} from '../src/index.ts'

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

function sseResponse(events: unknown[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const evt of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`))
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

describe('llm-cloudflare', () => {
  it('resolves server environment options without exposing secrets in metadata', () => {
    const resolved = resolveCloudflareOptions({}, {
      CLOUDFLARE_ACCOUNT_ID: 'acc_123',
      CLOUDFLARE_API_TOKEN: 'secret_tok',
      CLOUDFLARE_MODEL: SECONDARY_CLOUDFLARE_MODEL,
    })
    expect(resolved.accountId).toBe('acc_123')
    expect(resolved.apiToken).toBe('secret_tok')
    expect(resolved.defaultModel).toBe(SECONDARY_CLOUDFLARE_MODEL)
    expect(resolved.timeoutMs).toBe(60_000)

    const adapter = new CloudflareWorkersAiAdapter(() => resolved)
    expect(JSON.stringify(adapter.providerInfo(CLOUDFLARE_PROVIDER_ID))).not.toContain('secret_tok')
  })

  it('registers on ctx.llm and advertises verified Gemma 4 and Qwen 3.8 models', async () => {
    const ctx = new Context()
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(cloudflarePlugin, {})

    expect(CLOUDFLARE_PROVIDER_ID).toBe('cloudflare')
    const providers = ctx.llm.listProviders()
    expect(providers.some(p => p.id === CLOUDFLARE_PROVIDER_ID)).toBe(true)

    const configurable = ctx.llm.listConfigurableProviders()
    expect(configurable.some(p => p.provider === CLOUDFLARE_PROVIDER_ID)).toBe(true)

    const models = await ctx.llm.listModels(CLOUDFLARE_PROVIDER_ID)
    expect(models.map(m => m.id)).toContain(DEFAULT_CLOUDFLARE_MODEL)
    expect(models.map(m => m.id)).toContain(SECONDARY_CLOUDFLARE_MODEL)
    await ctx.fiber.dispose()
  })

  it('fails with MISSING_CREDENTIAL when account or token is absent', async () => {
    const adapter = new CloudflareWorkersAiAdapter(() => ({
      defaultModel: DEFAULT_CLOUDFLARE_MODEL,
      timeoutMs: 5000,
    }))
    const req: GenerateOptions = {
      provider: CLOUDFLARE_PROVIDER_ID,
      model: DEFAULT_CLOUDFLARE_MODEL,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    }
    await expect(collect(adapter.stream(req))).rejects.toMatchObject({
      code: 'MISSING_CREDENTIAL',
    })
  })

  it('classifies 401/403 as INVALID_CREDENTIAL and 429/quota as QUOTA', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const adapter = new CloudflareWorkersAiAdapter(() => ({
      accountId: 'acc',
      apiToken: 'tok',
      defaultModel: DEFAULT_CLOUDFLARE_MODEL,
      timeoutMs: 5000,
    }))
    const req: GenerateOptions = {
      provider: CLOUDFLARE_PROVIDER_ID,
      model: DEFAULT_CLOUDFLARE_MODEL,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    }

    fetchSpy.mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }))
    await expect(collect(adapter.stream(req))).rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' })

    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ errors: [{ message: 'Free tier neurons quota exceeded' }] }), { status: 429 }))
    try {
      await collect(adapter.stream(req))
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(LlmError)
      expect((err as LlmError).code).toBe('QUOTA')
      expect((err as LlmError).message).toContain('temporarily unavailable')
    }

    fetchSpy.mockResolvedValueOnce(new Response('Too many requests', {
      status: 429,
      headers: { 'retry-after': '3' },
    }))
    try {
      await collect(adapter.stream(req))
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(LlmError)
      expect((err as LlmError).code).toBe('RATE_LIMIT')
      expect((err as LlmError).failure.providerRetryAfterMs).toBe(3000)
    }
    fetchSpy.mockRestore()
  })

  it('skips malformed SSE frames and normalizes tool-call finish reason', async () => {
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {not-valid-json}\n\n'))
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({
          choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'ls', arguments: '{}' } }] } }],
        })}\n\n`))
        controller.enqueue(encoder.encode('data: [DONE]\n\n'))
        controller.close()
      },
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    )
    const adapter = new CloudflareWorkersAiAdapter(() => ({
      accountId: 'acc',
      apiToken: 'tok',
      defaultModel: DEFAULT_CLOUDFLARE_MODEL,
      timeoutMs: 5000,
    }))
    const chunks = await collect(adapter.stream({
      provider: CLOUDFLARE_PROVIDER_ID,
      model: DEFAULT_CLOUDFLARE_MODEL,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'list files' }] }],
    }))
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'tool-calls' } })
    fetchSpy.mockRestore()
  })

  it('throws EMPTY_RESPONSE when a stream finishes with no visible output', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(sseResponse([
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ]))
    const adapter = new CloudflareWorkersAiAdapter(() => ({
      accountId: 'acc',
      apiToken: 'tok',
      defaultModel: DEFAULT_CLOUDFLARE_MODEL,
      timeoutMs: 5000,
    }))
    await expect(collect(adapter.stream({
      provider: CLOUDFLARE_PROVIDER_ID,
      model: DEFAULT_CLOUDFLARE_MODEL,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    }))).rejects.toMatchObject({ code: 'EMPTY_RESPONSE' })
    fetchSpy.mockRestore()
  })

  it('throws EMPTY_RESPONSE when a stream finishes with only reasoning and no visible output', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(sseResponse([
      { choices: [{ delta: { reasoning: 'Still thinking about the next step...' }, finish_reason: 'stop' }] },
    ]))
    const adapter = new CloudflareWorkersAiAdapter(() => ({
      accountId: 'acc',
      apiToken: 'tok',
      defaultModel: DEFAULT_CLOUDFLARE_MODEL,
      timeoutMs: 5000,
    }))
    await expect(collect(adapter.stream({
      provider: CLOUDFLARE_PROVIDER_ID,
      model: DEFAULT_CLOUDFLARE_MODEL,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'continue' }] }],
    }))).rejects.toMatchObject({ code: 'EMPTY_RESPONSE' })
    fetchSpy.mockRestore()
  })

  it('throws INVALID_TOOL_ARGUMENTS when Gemma leaks a raw <|tool_call> inside reasoning', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(sseResponse([
      { choices: [{ delta: { reasoning: '<|tool_call>call:bash{command:<|"|>ls<|"|>}<tool_call|>' }, finish_reason: 'stop' }] },
    ]))
    const adapter = new CloudflareWorkersAiAdapter(() => ({
      accountId: 'acc',
      apiToken: 'tok',
      defaultModel: DEFAULT_CLOUDFLARE_MODEL,
      timeoutMs: 5000,
    }))
    await expect(collect(adapter.stream({
      provider: CLOUDFLARE_PROVIDER_ID,
      model: DEFAULT_CLOUDFLARE_MODEL,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'list files' }] }],
    }))).rejects.toMatchObject({ code: 'INVALID_TOOL_ARGUMENTS' })
    fetchSpy.mockRestore()
  })

  it('classifies mid-stream read errors as retryable TRANSPORT', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new TypeError('network connection lost'))
      },
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    )
    const adapter = new CloudflareWorkersAiAdapter(() => ({
      accountId: 'acc',
      apiToken: 'tok',
      defaultModel: DEFAULT_CLOUDFLARE_MODEL,
      timeoutMs: 5000,
    }))
    await expect(collect(adapter.stream({
      provider: CLOUDFLARE_PROVIDER_ID,
      model: DEFAULT_CLOUDFLARE_MODEL,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    }))).rejects.toMatchObject({ code: 'TRANSPORT' })
    fetchSpy.mockRestore()
  })

  it('streams reasoning, text, and multiple parallel tool calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(sseResponse([
      { choices: [{ delta: { reasoning: 'Thinking...' } }] },
      { choices: [{ delta: { content: 'Checking files.' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'read_file', arguments: '{"path":' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"a.ts"}' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_2', function: { name: 'read_file', arguments: '{"path":"b.ts"}' } }] }, finish_reason: 'tool_calls' }] },
      { choices: [], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } },
    ]))

    const adapter = new CloudflareWorkersAiAdapter(() => ({
      accountId: 'acc',
      apiToken: 'tok',
      defaultModel: DEFAULT_CLOUDFLARE_MODEL,
      timeoutMs: 5000,
    }))

    const chunks = await collect(adapter.stream({
      provider: CLOUDFLARE_PROVIDER_ID,
      model: DEFAULT_CLOUDFLARE_MODEL,
      system: 'Be concise.',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Read a.ts and b.ts' }] },
        {
          role: 'assistant',
          id: brandString<MessageId>('m1'),
          source: { kind: 'model', provider: CLOUDFLARE_PROVIDER_ID, model: DEFAULT_CLOUDFLARE_MODEL },
          content: [{ type: 'tool-call', id: brandString<ToolCallId>('prev'), name: 'ls', arguments: '{}' }],
        },
        {
          role: 'tool',
          id: brandString<MessageId>('m2'),
          source: { kind: 'tool', callId: brandString<ToolCallId>('prev') },
          toolCallId: brandString<ToolCallId>('prev'),
          isError: false,
          content: [{ type: 'text', text: 'a.ts\nb.ts' }],
        },
      ],
      tools: [{ name: 'read_file', description: 'Read a file', parameters: { type: 'object' } }],
    }))

    expect(chunks.some(c => c.type === 'reasoning-delta' && c.text === 'Thinking...')).toBe(true)
    expect(chunks.some(c => c.type === 'text-delta' && c.text === 'Checking files.')).toBe(true)
    const toolEnds = chunks.filter(c => c.type === 'block-end' && c.block.type === 'tool-call')
    expect(toolEnds).toHaveLength(2)
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'tool-calls' } })
    fetchSpy.mockRestore()
  })

  it('propagates AbortSignal cancellation as ABORTED', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))

    const adapter = new CloudflareWorkersAiAdapter(() => ({
      accountId: 'acc',
      apiToken: 'tok',
      defaultModel: DEFAULT_CLOUDFLARE_MODEL,
      timeoutMs: 5000,
    }))
    await expect(collect(adapter.stream({
      provider: CLOUDFLARE_PROVIDER_ID,
      model: DEFAULT_CLOUDFLARE_MODEL,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      signal: controller.signal,
    }))).rejects.toMatchObject({ code: 'ABORTED' })
    fetchSpy.mockRestore()
  })
})
