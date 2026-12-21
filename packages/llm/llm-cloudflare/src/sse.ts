/**
 * Incremental Server-Sent Events (SSE) parser for OpenAI-compatible streams.
 *
 * @module @deepseek-ai/dsh-llm-cloudflare/sse
 */

function parsePayload(payload: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(payload)
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return undefined
  } catch (_error: unknown) {
    // Ignore malformed or truncated keepalive SSE frames so the rest of the stream completes.
    return undefined
  }
}

/**
 * Parse a `ReadableStream<Uint8Array>` of `text/event-stream` frames into JSON payloads.
 * @param body - Response body stream.
 * @param signal - Optional cancellation signal checked between reads.
 * @returns Async iterable of parsed JSON event objects.
 */
export async function* parseSseJsonStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncIterable<Record<string, unknown>> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    for (;;) {
      signal?.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      let newlineIndex = buffer.indexOf('\n')
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex).replace(/\r$/, '')
        buffer = buffer.slice(newlineIndex + 1)
        if (line.startsWith('data:')) {
          const payload = line.slice(5).trim()
          if (payload === '[DONE]') return
          if (payload.length > 0) {
            const parsed = parsePayload(payload)
            if (parsed !== undefined) yield parsed
          }
        }
        newlineIndex = buffer.indexOf('\n')
      }
    }

    const trailing = buffer.trim()
    if (trailing.startsWith('data:')) {
      const payload = trailing.slice(5).trim()
      if (payload.length > 0 && payload !== '[DONE]') {
        const parsed = parsePayload(payload)
        if (parsed !== undefined) yield parsed
      }
    }
  } finally {
    reader.releaseLock()
  }
}
