/**
 * Incremental Server-Sent Events (SSE) parser for OpenAI-compatible streams.
 *
 * @module @deepseek-ai/dsh-llm-cloudflare/sse
 */

/**
 * Parse a `ReadableStream<Uint8Array>` of `text/event-stream` frames into JSON payloads.
 * @param body - Response body stream.
 * @returns Async iterable of parsed JSON event objects.
 */
export async function* parseSseJsonStream(body: ReadableStream<Uint8Array>): AsyncIterable<Record<string, unknown>> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    for (;;) {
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
            yield JSON.parse(payload) as Record<string, unknown>
          }
        }
        newlineIndex = buffer.indexOf('\n')
      }
    }

    const trailing = buffer.trim()
    if (trailing.startsWith('data:')) {
      const payload = trailing.slice(5).trim()
      if (payload.length > 0 && payload !== '[DONE]') {
        yield JSON.parse(payload) as Record<string, unknown>
      }
    }
  } finally {
    reader.releaseLock()
  }
}
