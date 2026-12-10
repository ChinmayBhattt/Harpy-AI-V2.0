/**
 * Host HTTP API routes for Storage management (`/api/vcs/storage/*`),
 * allowing users to inspect chat history, storage usage, clear cache/logs,
 * delete individual chats, or delete all chats.
 */

import { lstat, readdir, rm } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'

export interface StorageChatEntry {
  readonly id: string
  readonly workspace: string
  readonly title: string
  readonly bytes: number
  readonly updatedAt: string
  readonly archived: boolean
}

export interface StorageSummary {
  readonly dshHome: string
  readonly totalBytes: number
  readonly breakdown: {
    readonly sessionsBytes: number
    readonly attachmentsBytes: number
    readonly cacheBytes: number
    readonly logsBytes: number
    readonly storagesBytes: number
    readonly vcsBytes: number
  }
  readonly sessionCount: number
  readonly sessions: StorageChatEntry[]
}

export function resolveDshHome(override?: string): string {
  return override?.trim() || process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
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
    if (total > 1024 * 1024) throw new Error('Request body too large')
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

async function measureDirBytes(dirPath: string): Promise<{ bytes: number; mtimeMs: number }> {
  let bytes = 0
  let mtimeMs = 0
  let entries: import('node:fs').Dirent[]
  try {
    entries = await readdir(dirPath, { withFileTypes: true })
  } catch {
    return { bytes: 0, mtimeMs: 0 }
  }
  for (const entry of entries) {
    const full = join(dirPath, entry.name)
    try {
      if (entry.isDirectory()) {
        const sub = await measureDirBytes(full)
        bytes += sub.bytes
        if (sub.mtimeMs > mtimeMs) mtimeMs = sub.mtimeMs
      } else {
        const st = await lstat(full)
        bytes += st.size
        if (st.mtimeMs > mtimeMs) mtimeMs = st.mtimeMs
      }
    } catch {
      // Skip transient or unreadable files.
    }
  }
  return { bytes, mtimeMs }
}

function formatWorkspaceLabel(folderName: string): string {
  const trimmed = folderName.replace(/^--+|--+$/g, '')
  if (!trimmed) return 'Workspace'
  const parts = trimmed.split('-').filter(Boolean)
  return parts[parts.length - 1] ?? folderName
}

interface WorkspaceSessionMeta {
  title?: string | undefined
  archived?: boolean | undefined
}

function readWorkspaceSessionMeta(ctx: Context): Map<string, WorkspaceSessionMeta> {
  const map = new Map<string, WorkspaceSessionMeta>()
  try {
    const registry = (ctx as unknown as {
      get?: (key: string) => {
        archivedSessionIds?: readonly string[]
        listWorkspaces?: () => Array<{ sessions?: Array<{ id?: string; title?: string }> }>
      } | undefined
    }).get?.('workspaceRegistry')
    if (!registry) return map
    const archivedSet = new Set(registry.archivedSessionIds ?? [])
    for (const id of archivedSet) {
      map.set(id, { archived: true })
    }
    const workspaces = registry.listWorkspaces?.() ?? []
    for (const ws of workspaces) {
      for (const s of ws.sessions ?? []) {
        if (!s.id) continue
        const prev = map.get(s.id)
        map.set(s.id, {
          title: s.title,
          archived: prev?.archived ?? false,
        })
      }
    }
  } catch {
    // Workspace registry metadata is optional.
  }
  return map
}

async function tryArchiveSessionInRegistry(ctx: Context, sessionId: string): Promise<void> {
  try {
    const registry = (ctx as unknown as {
      get?: (key: string) => {
        archiveSession?: (id: string, opts?: { stopActivity?: boolean }) => Promise<void>
      } | undefined
    }).get?.('workspaceRegistry')
    if (registry?.archiveSession) {
      await registry.archiveSession(sessionId, { stopActivity: true }).catch(() => {})
    }
  } catch {
    // Best-effort registry notification.
  }
}

export async function inspectStorage(ctx: Context, dshHomeOverride?: string): Promise<StorageSummary> {
  const dshHome = resolveDshHome(dshHomeOverride)
  const sessionsRoot = join(dshHome, 'sessions')
  const metaMap = readWorkspaceSessionMeta(ctx)
  const sessions: StorageChatEntry[] = []

  let workspaceDirs: import('node:fs').Dirent[] = []
  try {
    workspaceDirs = await readdir(sessionsRoot, { withFileTypes: true })
  } catch {
    workspaceDirs = []
  }

  for (const wsDir of workspaceDirs) {
    if (!wsDir.isDirectory()) continue
    const wsPath = join(sessionsRoot, wsDir.name)
    const wsLabel = formatWorkspaceLabel(wsDir.name)
    let sessionDirs: import('node:fs').Dirent[] = []
    try {
      sessionDirs = await readdir(wsPath, { withFileTypes: true })
    } catch {
      continue
    }
    for (const sDir of sessionDirs) {
      if (!sDir.isDirectory()) continue
      const sessionId = sDir.name
      const fullPath = join(wsPath, sessionId)
      const { bytes, mtimeMs } = await measureDirBytes(fullPath)
      const stat = await lstat(fullPath).catch(() => null)
      const updatedMs = mtimeMs || stat?.mtimeMs || Date.now()
      const meta = metaMap.get(sessionId)
      sessions.push({
        id: sessionId,
        workspace: wsLabel,
        title: meta?.title?.trim() || sessionId,
        bytes,
        updatedAt: new Date(updatedMs).toISOString(),
        archived: meta?.archived ?? false,
      })
    }
  }

  sessions.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))

  const [sessionsMeasure, attachmentsMeasure, cacheMeasure, logsMeasure, storagesMeasure, vcsMeasure] = await Promise.all([
    measureDirBytes(join(dshHome, 'sessions')),
    measureDirBytes(join(dshHome, 'attachments')),
    measureDirBytes(join(dshHome, 'cache')),
    measureDirBytes(join(dshHome, 'logs')),
    measureDirBytes(join(dshHome, 'storages')),
    measureDirBytes(join(dshHome, 'vcs')),
  ])

  const breakdown = {
    sessionsBytes: sessionsMeasure.bytes,
    attachmentsBytes: attachmentsMeasure.bytes,
    cacheBytes: cacheMeasure.bytes,
    logsBytes: logsMeasure.bytes,
    storagesBytes: storagesMeasure.bytes,
    vcsBytes: vcsMeasure.bytes,
  }
  const totalBytes =
    breakdown.sessionsBytes
    + breakdown.attachmentsBytes
    + breakdown.cacheBytes
    + breakdown.logsBytes
    + breakdown.storagesBytes
    + breakdown.vcsBytes

  return {
    dshHome,
    totalBytes,
    breakdown,
    sessionCount: sessions.length,
    sessions,
  }
}

export async function deleteChatSession(
  ctx: Context,
  sessionId: string,
  dshHomeOverride?: string,
): Promise<{ deleted: boolean; freedBytes: number }> {
  const cleanId = basename(sessionId.trim())
  if (!cleanId) throw new Error('sessionId is required')
  const dshHome = resolveDshHome(dshHomeOverride)
  const sessionsRoot = resolve(dshHome, 'sessions')
  let freedBytes = 0
  let deleted = false

  let workspaceDirs: import('node:fs').Dirent[] = []
  try {
    workspaceDirs = await readdir(sessionsRoot, { withFileTypes: true })
  } catch {
    workspaceDirs = []
  }

  for (const wsDir of workspaceDirs) {
    if (!wsDir.isDirectory()) continue
    const target = resolve(sessionsRoot, wsDir.name, cleanId)
    if (!target.startsWith(sessionsRoot)) continue
    try {
      const { bytes } = await measureDirBytes(target)
      await tryArchiveSessionInRegistry(ctx, cleanId)
      await rm(target, { recursive: true, force: true })
      freedBytes += bytes
      deleted = true
    } catch {
      // Not present in this workspace directory.
    }
  }

  return { deleted, freedBytes }
}

export async function deleteAllChats(
  ctx: Context,
  dshHomeOverride?: string,
): Promise<{ deletedCount: number; freedBytes: number }> {
  const dshHome = resolveDshHome(dshHomeOverride)
  const sessionsRoot = resolve(dshHome, 'sessions')
  let deletedCount = 0
  let freedBytes = 0

  let workspaceDirs: import('node:fs').Dirent[] = []
  try {
    workspaceDirs = await readdir(sessionsRoot, { withFileTypes: true })
  } catch {
    return { deletedCount: 0, freedBytes: 0 }
  }

  for (const wsDir of workspaceDirs) {
    if (!wsDir.isDirectory()) continue
    const wsPath = resolve(sessionsRoot, wsDir.name)
    let sessionDirs: import('node:fs').Dirent[] = []
    try {
      sessionDirs = await readdir(wsPath, { withFileTypes: true })
    } catch {
      continue
    }
    for (const sDir of sessionDirs) {
      if (!sDir.isDirectory()) continue
      const target = resolve(wsPath, sDir.name)
      const { bytes } = await measureDirBytes(target)
      await tryArchiveSessionInRegistry(ctx, sDir.name)
      await rm(target, { recursive: true, force: true })
      freedBytes += bytes
      deletedCount += 1
    }
  }

  return { deletedCount, freedBytes }
}

export async function clearCacheAndLogs(dshHomeOverride?: string): Promise<{ freedBytes: number }> {
  const dshHome = resolveDshHome(dshHomeOverride)
  let freedBytes = 0
  for (const folder of ['cache', 'logs']) {
    const dirPath = resolve(dshHome, folder)
    let entries: import('node:fs').Dirent[] = []
    try {
      entries = await readdir(dirPath, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const target = resolve(dirPath, entry.name)
      const measured = entry.isDirectory()
        ? (await measureDirBytes(target)).bytes
        : (await lstat(target).catch(() => ({ size: 0 }))).size
      await rm(target, { recursive: true, force: true })
      freedBytes += measured
    }
  }
  return { freedBytes }
}

/** Register `/api/vcs/storage/*` endpoints on `ctx.webServer`. */
export function registerStorageRoutes(ctx: Context): void {
  const webServer = ctx.get('webServer')
  if (!webServer) return

  const route = (
    path: string,
    method: 'GET' | 'POST',
    handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  ): void => {
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path,
      auth: 'required',
      async handler(request, response) {
        if (request.method !== method) {
          sendJson(response, 405, { error: `Method ${request.method ?? 'UNKNOWN'} not allowed` })
          return
        }
        await handler(request, response)
      },
    }), `vcs: route ${path}`)
  }

  route('/api/vcs/storage', 'GET', async (_req, res) => {
    try {
      const summary = await inspectStorage(ctx)
      sendJson(res, 200, summary)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/storage/delete-chat', 'POST', async (req, res) => {
    try {
      const body = await readJsonBody(req)
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
      const result = await deleteChatSession(ctx, sessionId)
      sendJson(res, 200, { ok: true, sessionId, ...result })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/storage/delete-all-chats', 'POST', async (_req, res) => {
    try {
      const result = await deleteAllChats(ctx)
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/storage/clear-cache', 'POST', async (_req, res) => {
    try {
      const result = await clearCacheAndLogs()
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
  })
}
