/**
 * Host HTTP API routes for Model Effort Level (`low` | `medium` | `high` | `extra`),
 * persisting the user's choice in `$DSH_HOME/vcs/effort-level.json` and updating
 * `process.env.DSH_EFFORT_LEVEL` so LLM adapters apply the corresponding token budget.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { resolveDshHome } from './storage-routes.ts'

export type EffortLevel = 'low' | 'medium' | 'high' | 'extra'

export const EFFORT_TOKEN_BUDGETS: Readonly<Record<EffortLevel, number>> = {
  low: 1024,
  medium: 4096,
  high: 8192,
  extra: 16384,
}

export function normalizeEffortLevel(value: unknown): EffortLevel {
  if (value === 'low' || value === 'medium' || value === 'high' || value === 'extra') {
    return value
  }
  return 'medium'
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer)
    total += buf.length
    if (total > 256 * 1024) throw new Error('Request body too large')
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  const parsed = JSON.parse(text) as unknown
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('JSON body must be an object')
  }
  return parsed as Record<string, unknown>
}

function effortFilePath(dshHome?: string): string {
  return join(resolveDshHome(dshHome), 'vcs', 'effort-level.json')
}

export async function readEffortLevel(dshHome?: string): Promise<EffortLevel> {
  try {
    const raw = await readFile(effortFilePath(dshHome), 'utf8')
    const parsed = JSON.parse(raw) as { level?: unknown }
    return normalizeEffortLevel(parsed.level)
  } catch {
    return normalizeEffortLevel(process.env.DSH_EFFORT_LEVEL)
  }
}

export async function writeEffortLevel(level: EffortLevel, dshHome?: string): Promise<EffortLevel> {
  const normalized = normalizeEffortLevel(level)
  const path = effortFilePath(dshHome)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify({ level: normalized, maxTokens: EFFORT_TOKEN_BUDGETS[normalized] }, null, 2), 'utf8')
  process.env.DSH_EFFORT_LEVEL = normalized
  return normalized
}

/** Register `/api/vcs/effort` on `ctx.webServer` and hydrate `DSH_EFFORT_LEVEL` on boot. */
export function registerEffortRoutes(ctx: Context): void {
  void readEffortLevel().then((level) => {
    process.env.DSH_EFFORT_LEVEL = level
  })

  const webServer = ctx.get('webServer')
  if (!webServer) return

  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: '/api/vcs/effort',
    auth: 'required',
    async handler(request: IncomingMessage, response: ServerResponse) {
      if (request.method === 'GET') {
        const level = await readEffortLevel()
        process.env.DSH_EFFORT_LEVEL = level
        sendJson(response, 200, { level, maxTokens: EFFORT_TOKEN_BUDGETS[level] })
        return
      }
      if (request.method === 'POST') {
        try {
          const body = await readJsonBody(request)
          const level = normalizeEffortLevel(body.level)
          await writeEffortLevel(level)
          sendJson(response, 200, { ok: true, level, maxTokens: EFFORT_TOKEN_BUDGETS[level] })
        } catch (err) {
          sendJson(response, 400, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
      sendJson(response, 405, { error: `Method ${request.method ?? 'UNKNOWN'} not allowed` })
    },
  }), 'vcs: route /api/vcs/effort')
}
