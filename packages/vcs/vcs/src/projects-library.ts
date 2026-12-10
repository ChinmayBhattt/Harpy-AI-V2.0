/**
 * Host HTTP API routes for `Projects` (saved projects + `/<username>/<project>/code[<id>]`
 * live shareable links) and `Your library` (images, PDFs, DOCX, sheets, slides, canvases).
 */

import { randomBytes } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { userInfo } from 'node:os'
import { basename, extname, join, relative, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-working-directory'
import { resolveDshHome } from './storage-routes.ts'

export interface ProjectLiveLink {
  readonly code: string
  readonly username: string
  readonly projectSlug: string
  readonly urlPath: string
  readonly createdAt: string
}

export interface SavedProject {
  readonly id: string
  readonly name: string
  readonly slug: string
  readonly path: string
  readonly description?: string | undefined
  readonly kind: 'web' | 'app' | 'project'
  readonly updatedAt: string
  readonly liveLink?: ProjectLiveLink | undefined
}

export type LibraryCategory = 'image' | 'pdf' | 'docx' | 'sheet' | 'slides' | 'canvas'

export interface LibraryItem {
  readonly id: string
  readonly name: string
  readonly category: LibraryCategory
  readonly ext: string
  readonly bytes: number
  readonly updatedAt: string
  readonly path: string
  readonly source: string
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=utf-8',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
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

export function slugifySegment(value: string, fallback: string): string {
  const slug = value
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, 48)
  return slug || fallback
}

export function generateLiveCode(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = randomBytes(14)
  let out = ''
  for (const b of bytes) {
    out += chars[b % chars.length]
  }
  return out
}

function defaultUsername(): string {
  try {
    const name = userInfo().username
    if (name?.trim()) return slugifySegment(name, 'user')
  } catch {
    // Fallback if userInfo is unavailable.
  }
  return 'user'
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

async function existsDir(dirPath: string): Promise<boolean> {
  try {
    return (await lstat(dirPath)).isDirectory()
  } catch {
    return false
  }
}

async function existsFile(filePath: string): Promise<boolean> {
  try {
    return (await lstat(filePath)).isFile()
  } catch {
    return false
  }
}

async function detectProjectRoot(projectDir: string): Promise<string> {
  for (const candidate of ['dist', 'build', 'out', 'public']) {
    const sub = join(projectDir, candidate)
    if (await existsFile(join(sub, 'index.html'))) {
      return sub
    }
  }
  return projectDir
}

async function detectProjectKind(projectDir: string): Promise<'web' | 'app' | 'project'> {
  if (
    await existsFile(join(projectDir, 'index.html'))
    || await existsFile(join(projectDir, 'dist', 'index.html'))
  ) {
    return 'web'
  }
  if (await existsFile(join(projectDir, 'package.json'))) {
    return 'app'
  }
  return 'project'
}

async function serveProjectStaticOrExplorer(
  project: SavedProject,
  subPath: string,
  res: ServerResponse,
): Promise<void> {
  const serveRoot = await detectProjectRoot(project.path)
  const cleanRel = subPath.replace(/^\/+/, '').split('?')[0] ?? ''
  const candidatePath = cleanRel ? resolve(serveRoot, cleanRel) : resolve(serveRoot, 'index.html')

  if (candidatePath.startsWith(serveRoot) && await existsFile(candidatePath)) {
    const ext = extname(candidatePath).toLowerCase()
    const mime = MIME_TYPES[ext] ?? 'application/octet-stream'
    const data = await readFile(candidatePath)
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' })
    res.end(data)
    return
  }

  // Fallback: render a clean Live Project Explorer page listing project files
  let entries: import('node:fs').Dirent[] = []
  try {
    entries = await readdir(project.path, { withFileTypes: true })
  } catch {
    entries = []
  }
  const visible = entries
    .filter(e => !e.name.startsWith('.') && e.name !== 'node_modules')
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    .slice(0, 80)

  const rowsHtml = visible.map((entry) => {
    const label = entry.isDirectory() ? `${entry.name}/` : entry.name
    const badge = entry.isDirectory() ? 'DIR' : (extname(entry.name).slice(1).toUpperCase() || 'FILE')
    return `<div class="row"><span class="badge">${escapeHtml(badge)}</span><span class="name">${escapeHtml(label)}</span></div>`
  }).join('')

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(project.name)} — Harpy AI Live Project</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #121010; color: #f2e9d8; padding: 32px 20px; }
    .wrap { max-width: 820px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
    .card { padding: 20px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.03); }
    h1 { margin: 0 0 6px; font-size: 22px; font-weight: 600; }
    .meta { font-size: 13px; color: rgba(242,233,216,0.65); }
    .list { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
    .row { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 8px; background: rgba(255,255,255,0.025); border: 1px solid rgba(255,255,255,0.06); }
    .badge { font-size: 10px; font-weight: 600; padding: 2px 6px; border-radius: 5px; background: rgba(212,165,116,0.18); color: #e2b98b; }
    .name { font-size: 13px; font-family: ui-monospace, monospace; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1>${escapeHtml(project.name)}</h1>
      <div class="meta">Shared via Harpy AI Live Link · ${escapeHtml(project.path)}</div>
      ${project.description ? `<p style="margin:10px 0 0;font-size:13px;">${escapeHtml(project.description)}</p>` : ''}
    </div>
    <div class="card">
      <div class="meta">Project files</div>
      <div class="list">${rowsHtml || '<div class="meta">No files found in project directory.</div>'}</div>
    </div>
  </div>
</body>
</html>`

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(html)
}

export class ProjectsStore {
  private readonly filePath: string
  constructor(dshHome?: string) {
    this.filePath = join(resolveDshHome(dshHome), 'vcs', 'projects.json')
  }

  async load(): Promise<SavedProject[]> {
    try {
      const raw = await readFile(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as unknown
      return Array.isArray(parsed) ? (parsed as SavedProject[]) : []
    } catch {
      return []
    }
  }

  async save(projects: SavedProject[]): Promise<void> {
    await mkdir(join(this.filePath, '..'), { recursive: true })
    await writeFile(this.filePath, JSON.stringify(projects, null, 2), 'utf8')
  }
}

async function getWorkspacePaths(ctx: Context, dshHomeOverride?: string): Promise<string[]> {
  const dirs = new Set<string>()
  const wd = ctx.get('workingDirectory')
  if (wd?.defaultDirectory) dirs.add(wd.defaultDirectory)

  const dshHome = resolveDshHome(dshHomeOverride)
  try {
    const raw = await readFile(join(dshHome, 'storages', 'workspace.json'), 'utf8')
    const parsed = JSON.parse(raw) as {
      tables?: { workspaces?: Record<string, { path?: string }> }
    }
    const workspaces = parsed.tables?.workspaces
    if (workspaces && typeof workspaces === 'object') {
      for (const ws of Object.values(workspaces)) {
        if (typeof ws?.path === 'string' && ws.path.trim()) {
          dirs.add(ws.path.trim())
        }
      }
    }
  } catch {
    // workspace.json may not exist in fresh environments.
  }

  return Array.from(dirs)
}

function classifyLibraryFile(fileName: string, folderName: string): LibraryCategory | null {
  const ext = extname(fileName).toLowerCase()
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return 'image'
  if (ext === '.pdf') return 'pdf'
  if (ext === '.docx') return 'docx'
  if (ext === '.xlsx' || ext === '.csv') return 'sheet'
  if (ext === '.pptx') return 'slides'
  if ((ext === '.html' || ext === '.svg') && (folderName === 'generated-documents' || folderName === 'generated-images')) {
    return ext === '.svg' ? 'image' : 'canvas'
  }
  return null
}

async function scanLibraryDir(
  dirPath: string,
  sourceLabel: string,
  items: Map<string, LibraryItem>,
): Promise<void> {
  let entries: import('node:fs').Dirent[]
  try {
    entries = await readdir(dirPath, { withFileTypes: true })
  } catch {
    return
  }
  const folderName = basename(dirPath)
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const category = classifyLibraryFile(entry.name, folderName)
    if (!category) continue
    const fullPath = resolve(dirPath, entry.name)
    if (items.has(fullPath)) continue
    try {
      const st = await lstat(fullPath)
      items.set(fullPath, {
        id: fullPath,
        name: entry.name,
        category,
        ext: extname(entry.name).toLowerCase(),
        bytes: st.size,
        updatedAt: new Date(st.mtimeMs).toISOString(),
        path: fullPath,
        source: sourceLabel,
      })
    } catch {
      // Skip unreadable file.
    }
  }
}

export async function listLibraryItems(ctx: Context, dshHomeOverride?: string): Promise<LibraryItem[]> {
  const items = new Map<string, LibraryItem>()
  const dshHome = resolveDshHome(dshHomeOverride)
  const roots = await getWorkspacePaths(ctx, dshHomeOverride)

  for (const root of roots) {
    const label = basename(root) || root
    await scanLibraryDir(join(root, 'generated-images'), label, items)
    await scanLibraryDir(join(root, 'generated-documents'), label, items)
    await scanLibraryDir(root, label, items)
  }

  await scanLibraryDir(join(dshHome, 'generated-images'), 'Harpy AI', items)
  await scanLibraryDir(join(dshHome, 'generated-documents'), 'Harpy AI', items)

  return Array.from(items.values()).sort((a, b) => (
    a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0
  ))
}

/** Register `/api/vcs/projects/*`, `/api/vcs/library/*`, and dynamic `/<user>/<project>/code[<id>]` live routes. */
export function registerProjectsAndLibraryRoutes(ctx: Context): void {
  const webServer = ctx.get('webServer')
  if (!webServer) return

  const store = new ProjectsStore()
  const liveRouteDisposers = new Map<string, () => void>()

  const mountLiveLinkRoute = (projectId: string, link: ProjectLiveLink): void => {
    liveRouteDisposers.get(projectId)?.()
    const dispose = webServer.register({
      kind: 'prefix',
      path: link.urlPath,
      auth: 'anonymous',
      async handler(request, response) {
        const current = (await store.load()).find(p => p.id === projectId)
        if (!current) {
          response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          response.end('Live project not found or link revoked.')
          return
        }
        const url = new URL(request.url ?? '/', 'http://dsh.invalid')
        const subPath = url.pathname.startsWith(link.urlPath)
          ? url.pathname.slice(link.urlPath.length)
          : ''
        await serveProjectStaticOrExplorer(current, subPath, response)
      },
    })
    liveRouteDisposers.set(projectId, dispose)
  }

  ctx.effect(() => {
    void store.load().then((projects) => {
      for (const p of projects) {
        if (p.liveLink) mountLiveLinkRoute(p.id, p.liveLink)
      }
    })
    return () => {
      for (const dispose of liveRouteDisposers.values()) dispose()
      liveRouteDisposers.clear()
    }
  }, 'vcs: live project link routes')

  const route = (
    path: string,
    method: 'GET' | 'POST',
    auth: 'required' | 'anonymous',
    kind: 'exact' | 'prefix',
    handler: (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>,
  ): void => {
    ctx.effect(() => webServer.register({
      kind,
      path,
      auth,
      async handler(request, response) {
        if (request.method !== method) {
          sendJson(response, 405, { error: `Method ${request.method ?? 'UNKNOWN'} not allowed` })
          return
        }
        const url = new URL(request.url ?? '/', 'http://dsh.invalid')
        await handler(request, response, url)
      },
    }), `vcs: route ${path}`)
  }

  // ── Projects & Live Links ────────────────────────────────────────────────

  route('/api/vcs/projects', 'GET', 'required', 'exact', async (_req, res) => {
    const saved = await store.load()
    const existingPaths = new Set(saved.map(p => resolve(p.path)))
    const discovered: SavedProject[] = [...saved]
    const workspaceRoots = await getWorkspacePaths(ctx)

    // Auto-discover top-level project folders inside active workspaces
    for (const wsRoot of workspaceRoots) {
      if (!await existsDir(wsRoot)) continue
      if (!existingPaths.has(resolve(wsRoot))) {
        const hasProjectFile = (
          await existsFile(join(wsRoot, 'package.json'))
          || await existsFile(join(wsRoot, 'index.html'))
        )
        if (hasProjectFile) {
          existingPaths.add(resolve(wsRoot))
          const name = basename(wsRoot) || 'Workspace Project'
          discovered.push({
            id: `ws-${slugifySegment(wsRoot, 'project')}`,
            name,
            slug: slugifySegment(name, 'project'),
            path: resolve(wsRoot),
            kind: await detectProjectKind(wsRoot),
            updatedAt: new Date().toISOString(),
          })
        }
      }
      const children = await readdir(wsRoot, { withFileTypes: true }).catch(() => [])
      for (const child of children) {
        if (!child.isDirectory() || child.name.startsWith('.') || child.name === 'node_modules') continue
        const childPath = resolve(wsRoot, child.name)
        if (existingPaths.has(childPath)) continue
        const isProj = (
          await existsFile(join(childPath, 'package.json'))
          || await existsFile(join(childPath, 'index.html'))
        )
        if (!isProj) continue
        existingPaths.add(childPath)
        discovered.push({
          id: `auto-${slugifySegment(childPath, 'project')}`,
          name: child.name,
          slug: slugifySegment(child.name, 'project'),
          path: childPath,
          kind: await detectProjectKind(childPath),
          updatedAt: new Date().toISOString(),
        })
      }
    }

    sendJson(res, 200, {
      projects: discovered,
      defaultWorkspacePath: workspaceRoots[0] ?? process.cwd(),
      username: defaultUsername(),
    })
  })

  route('/api/vcs/projects/add', 'POST', 'required', 'exact', async (req, res) => {
    try {
      const body = await readJsonBody(req)
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : ''
      const rawPath = typeof body.path === 'string' && body.path.trim() ? body.path.trim() : ''
      if (!name || !rawPath) {
        sendJson(res, 400, { error: 'Project name and path are required.' })
        return
      }
      const absPath = resolve(rawPath)
      if (!await existsDir(absPath)) {
        sendJson(res, 400, { error: `Directory does not exist: ${absPath}` })
        return
      }
      const projects = await store.load()
      const project: SavedProject = {
        id: `proj-${Date.now().toString(36)}`,
        name,
        slug: slugifySegment(name, 'project'),
        path: absPath,
        description: typeof body.description === 'string' ? body.description.trim() || undefined : undefined,
        kind: await detectProjectKind(absPath),
        updatedAt: new Date().toISOString(),
      }
      projects.unshift(project)
      await store.save(projects)
      sendJson(res, 200, { ok: true, project })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/projects/remove', 'POST', 'required', 'exact', async (req, res) => {
    try {
      const body = await readJsonBody(req)
      const id = typeof body.id === 'string' ? body.id.trim() : ''
      const projects = await store.load()
      const filtered = projects.filter(p => p.id !== id)
      await store.save(filtered)
      liveRouteDisposers.get(id)?.()
      liveRouteDisposers.delete(id)
      sendJson(res, 200, { ok: true })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/projects/live-link', 'POST', 'required', 'exact', async (req, res) => {
    try {
      const body = await readJsonBody(req)
      const id = typeof body.id === 'string' ? body.id.trim() : ''
      const nameOverride = typeof body.name === 'string' ? body.name.trim() : ''
      const pathOverride = typeof body.path === 'string' ? body.path.trim() : ''
      const rawUser = typeof body.username === 'string' && body.username.trim()
        ? body.username.trim()
        : defaultUsername()

      const projects = await store.load()
      let idx = projects.findIndex(p => p.id === id)
      if (idx === -1 && pathOverride) {
        const absPath = resolve(pathOverride)
        const name = nameOverride || basename(absPath) || 'Project'
        const created: SavedProject = {
          id: id || `proj-${Date.now().toString(36)}`,
          name,
          slug: slugifySegment(name, 'project'),
          path: absPath,
          kind: await detectProjectKind(absPath),
          updatedAt: new Date().toISOString(),
        }
        projects.unshift(created)
        idx = 0
      }
      if (idx === -1) {
        sendJson(res, 404, { error: 'Project not found.' })
        return
      }

      const target = projects[idx]!
      const username = slugifySegment(rawUser, 'user')
      const projectSlug = slugifySegment(target.name, 'project')
      const code = generateLiveCode()
      const urlPath = `/${username}/${projectSlug}/code[${code}]`
      const liveLink: ProjectLiveLink = {
        code,
        username,
        projectSlug,
        urlPath,
        createdAt: new Date().toISOString(),
      }
      const updated: SavedProject = {
        ...target,
        updatedAt: new Date().toISOString(),
        liveLink,
      }
      projects[idx] = updated
      await store.save(projects)
      mountLiveLinkRoute(updated.id, liveLink)
      sendJson(res, 200, { ok: true, project: updated })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/projects/revoke-link', 'POST', 'required', 'exact', async (req, res) => {
    try {
      const body = await readJsonBody(req)
      const id = typeof body.id === 'string' ? body.id.trim() : ''
      const projects = await store.load()
      const idx = projects.findIndex(p => p.id === id)
      if (idx !== -1) {
        const { liveLink: _removed, ...rest } = projects[idx]!
        projects[idx] = { ...rest, updatedAt: new Date().toISOString() }
        await store.save(projects)
      }
      liveRouteDisposers.get(id)?.()
      liveRouteDisposers.delete(id)
      sendJson(res, 200, { ok: true })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/projects/preview', 'GET', 'anonymous', 'prefix', async (_req, res, url) => {
    const rest = url.pathname.replace(/^\/api\/vcs\/projects\/preview\/?/, '')
    const [rawId, ...subParts] = rest.split('/')
    const id = decodeURIComponent(rawId ?? '')
    const pathParam = url.searchParams.get('path')
    const saved = await store.load()
    let project = saved.find(p => p.id === id)
    if (!project && pathParam) {
      const absPath = resolve(pathParam)
      if (await existsDir(absPath)) {
        project = {
          id,
          name: basename(absPath) || 'Project',
          slug: slugifySegment(basename(absPath) || 'project', 'project'),
          path: absPath,
          kind: await detectProjectKind(absPath),
          updatedAt: new Date().toISOString(),
        }
      }
    }
    if (!project) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Project not found.')
      return
    }
    await serveProjectStaticOrExplorer(project, subParts.join('/'), res)
  })

  // ── Library ──────────────────────────────────────────────────────────────

  route('/api/vcs/library', 'GET', 'required', 'exact', async (_req, res) => {
    try {
      const items = await listLibraryItems(ctx)
      sendJson(res, 200, { items })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/library/file', 'GET', 'required', 'exact', async (_req, res, url) => {
    try {
      const rawPath = url.searchParams.get('path') ?? ''
      if (!rawPath) {
        sendJson(res, 400, { error: 'path query parameter is required' })
        return
      }
      const absPath = resolve(rawPath)
      const allowedRoots = [...(await getWorkspacePaths(ctx)), resolveDshHome()].map(r => resolve(r))
      const isAllowed = allowedRoots.some(root => !relative(root, absPath).startsWith('..'))
      if (!isAllowed || !await existsFile(absPath)) {
        sendJson(res, 404, { error: 'File not found' })
        return
      }
      const ext = extname(absPath).toLowerCase()
      const mime = MIME_TYPES[ext] ?? 'application/octet-stream'
      const data = await readFile(absPath)
      const headers: Record<string, string> = {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
      }
      if (url.searchParams.get('download') === '1') {
        headers['Content-Disposition'] = `attachment; filename="${basename(absPath)}"`
      }
      res.writeHead(200, headers)
      res.end(data)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/library/delete', 'POST', 'required', 'exact', async (req, res) => {
    try {
      const body = await readJsonBody(req)
      const rawPath = typeof body.path === 'string' ? body.path : ''
      if (!rawPath) {
        sendJson(res, 400, { error: 'path is required' })
        return
      }
      const absPath = resolve(rawPath)
      const allowedRoots = [...(await getWorkspacePaths(ctx)), resolveDshHome()].map(r => resolve(r))
      const isAllowed = allowedRoots.some(root => !relative(root, absPath).startsWith('..'))
      if (!isAllowed) {
        sendJson(res, 403, { error: 'Path is outside allowed workspace roots' })
        return
      }
      await rm(absPath, { force: true })
      sendJson(res, 200, { ok: true })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
  })
}
