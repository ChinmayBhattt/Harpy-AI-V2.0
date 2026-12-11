/**
 * Host HTTP API routes for `Projects` (saved projects + `/<username>/<project>/code[<id>]`
 * live shareable links) and `Your library` (images, PDFs, DOCX, sheets, slides, canvases).
 */

import { randomBytes } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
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

async function listExplorerDir(projectRoot: string, relDir: string): Promise<Array<{ name: string; path: string; type: 'dir' | 'file'; ext: string; size: number }>> {
  const cleanDir = relDir.replace(/^\/+/, '').replace(/\/+$/, '')
  const targetDir = cleanDir ? resolve(projectRoot, cleanDir) : resolve(projectRoot)
  if (relative(resolve(projectRoot), targetDir).startsWith('..')) return []
  let entries: import('node:fs').Dirent[] = []
  try {
    entries = await readdir(targetDir, { withFileTypes: true })
  } catch {
    return []
  }
  const filtered = entries
    .filter(e => e.name !== 'node_modules' && e.name !== '.git' && !e.name.startsWith('.DS_Store'))
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    .slice(0, 200)

  const results: Array<{ name: string; path: string; type: 'dir' | 'file'; ext: string; size: number }> = []
  for (const entry of filtered) {
    const relPath = cleanDir ? `${cleanDir}/${entry.name}` : entry.name
    const isDir = entry.isDirectory()
    let size = 0
    if (!isDir) {
      try {
        const st = await stat(join(targetDir, entry.name))
        size = st.size
      } catch {
        size = 0
      }
    }
    results.push({
      name: entry.name,
      path: relPath,
      type: isDir ? 'dir' : 'file',
      ext: isDir ? 'dir' : (extname(entry.name).slice(1).toLowerCase() || 'txt'),
      size,
    })
  }
  return results
}

function detectLanguageLabel(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  const map: Record<string, string> = {
    '.ts': 'TypeScript',
    '.tsx': 'TSX',
    '.js': 'JavaScript',
    '.jsx': 'JSX',
    '.mjs': 'JavaScript',
    '.cjs': 'JavaScript',
    '.json': 'JSON',
    '.md': 'Markdown',
    '.html': 'HTML',
    '.css': 'CSS',
    '.scss': 'SCSS',
    '.yml': 'YAML',
    '.yaml': 'YAML',
    '.py': 'Python',
    '.sh': 'Shell',
    '.svg': 'SVG',
    '.txt': 'Text',
  }
  return map[ext] ?? (ext ? ext.slice(1).toUpperCase() : 'Text')
}

async function pickDefaultCodeFile(projectRoot: string): Promise<string | undefined> {
  const candidates = [
    'src/app/page.tsx',
    'src/App.tsx',
    'src/index.ts',
    'src/index.tsx',
    'index.html',
    'package.json',
    'README.md',
  ]
  for (const c of candidates) {
    if (await existsFile(join(projectRoot, c))) return c
  }
  const rootEntries = await listExplorerDir(projectRoot, '')
  const firstFile = rootEntries.find(e => e.type === 'file')
  return firstFile?.path
}

async function serveProjectStaticOrExplorer(
  project: SavedProject,
  subPath: string,
  url: URL,
  res: ServerResponse,
): Promise<void> {
  const reqFile = url.searchParams.get('file')
  const reqDir = url.searchParams.get('dir')
  const isJson = url.searchParams.get('json') === '1'
  const isRaw = url.searchParams.get('raw') === '1'
  const projectRoot = resolve(project.path)

  // JSON directory listing for interactive sidebar tree
  if (isJson && reqDir !== null) {
    const entries = await listExplorerDir(projectRoot, reqDir)
    sendJson(res, 200, { dir: reqDir, entries })
    return
  }

  // Raw file serving (for image preview / download)
  if (isRaw && reqFile) {
    const target = resolve(projectRoot, reqFile)
    if (!relative(projectRoot, target).startsWith('..') && await existsFile(target)) {
      const ext = extname(target).toLowerCase()
      const mime = MIME_TYPES[ext] ?? 'application/octet-stream'
      const data = await readFile(target)
      const headers: Record<string, string> = { 'Content-Type': mime, 'Cache-Control': 'no-store' }
      if (url.searchParams.get('download') === '1') {
        headers['Content-Disposition'] = `attachment; filename="${basename(target)}"`
      }
      res.writeHead(200, headers)
      res.end(data)
      return
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('File not found.')
    return
  }

  // JSON file content for code viewer
  if (isJson && reqFile) {
    const target = resolve(projectRoot, reqFile)
    if (relative(projectRoot, target).startsWith('..') || !await existsFile(target)) {
      sendJson(res, 404, { error: 'File not found' })
      return
    }
    const ext = extname(target).toLowerCase()
    const st = await stat(target)
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico'].includes(ext)) {
      sendJson(res, 200, { kind: 'image', path: reqFile, size: st.size, language: ext.slice(1).toUpperCase() })
      return
    }
    if (['.pdf', '.zip', '.dmg', '.exe', '.woff', '.woff2', '.ttf', '.eot'].includes(ext)) {
      sendJson(res, 200, { kind: 'binary', path: reqFile, size: st.size, language: ext.slice(1).toUpperCase() })
      return
    }
    const maxBytes = 512 * 1024
    const buf = await readFile(target)
    const truncated = buf.length > maxBytes
    const content = (truncated ? buf.subarray(0, maxBytes) : buf).toString('utf8')
    sendJson(res, 200, {
      kind: 'text',
      path: reqFile,
      size: st.size,
      language: detectLanguageLabel(reqFile),
      lines: content.split('\n').length,
      truncated,
      content,
    })
    return
  }

  const serveRoot = await detectProjectRoot(project.path)
  const cleanRel = subPath.replace(/^\/+/, '').split('?')[0] ?? ''
  const candidatePath = cleanRel ? resolve(serveRoot, cleanRel) : resolve(serveRoot, 'index.html')

  if (url.searchParams.get('view') !== 'code' && candidatePath.startsWith(serveRoot) && await existsFile(candidatePath)) {
    const ext = extname(candidatePath).toLowerCase()
    const mime = MIME_TYPES[ext] ?? 'application/octet-stream'
    const data = await readFile(candidatePath)
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' })
    res.end(data)
    return
  }

  // Workspace-style Code Explorer
  const rootEntries = await listExplorerDir(projectRoot, '')
  const initialFile = reqFile || await pickDefaultCodeFile(projectRoot) || ''
  let initialPayload: Record<string, unknown> | null = null
  if (initialFile) {
    const target = resolve(projectRoot, initialFile)
    if (!relative(projectRoot, target).startsWith('..') && await existsFile(target)) {
      const ext = extname(target).toLowerCase()
      const st = await stat(target)
      if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico'].includes(ext)) {
        initialPayload = { kind: 'image', path: initialFile, size: st.size, language: ext.slice(1).toUpperCase() }
      } else {
        const buf = await readFile(target)
        const maxBytes = 512 * 1024
        const truncated = buf.length > maxBytes
        const content = (truncated ? buf.subarray(0, maxBytes) : buf).toString('utf8')
        initialPayload = {
          kind: 'text',
          path: initialFile,
          size: st.size,
          language: detectLanguageLabel(initialFile),
          lines: content.split('\n').length,
          truncated,
          content,
        }
      }
    }
  }

  const bootstrapJson = JSON.stringify({
    projectName: project.name,
    projectPath: project.path,
    projectKind: project.kind,
    rootEntries,
    initialFile: initialPayload,
  }).replaceAll('<', '\\u003c')

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(project.name)} — Harpy AI Workspace</title>
  <style>
    :root {
      --bg: #0f0e0d;
      --panel: #161412;
      --panel-2: #1c1917;
      --border: rgba(242, 233, 216, 0.09);
      --text: #f2e9d8;
      --muted: rgba(242, 233, 216, 0.56);
      --accent: #d4a574;
      --accent-soft: rgba(212, 165, 116, 0.14);
    }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, sans-serif; }
    .app { display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
    .topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 10px 16px; background: var(--panel); border-bottom: 1px solid var(--border); flex-shrink: 0;
    }
    .brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .title { font-size: 14px; font-weight: 600; white-space: nowrap; }
    .pill { font-size: 10px; font-weight: 600; text-transform: uppercase; padding: 2px 7px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); letter-spacing: 0.04em; }
    .path-sub { font-size: 12px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, monospace; }
    .actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .btn {
      appearance: none; border: 1px solid var(--border); background: rgba(255,255,255,0.04); color: var(--text);
      font-size: 12px; padding: 6px 11px; border-radius: 7px; cursor: pointer; font-weight: 500;
    }
    .btn:hover { background: rgba(255,255,255,0.08); }
    .btn.primary { background: var(--accent-soft); border-color: rgba(212,165,116,0.35); color: var(--accent); }
    .workspace { display: flex; flex: 1; min-height: 0; }
    .sidebar {
      width: 280px; min-width: 220px; max-width: 380px; background: var(--panel);
      border-right: 1px solid var(--border); display: flex; flex-direction: column; min-height: 0;
    }
    .sidebar-head { padding: 10px 12px; border-bottom: 1px solid var(--border); }
    .search {
      width: 100%; padding: 6px 10px; border-radius: 7px; border: 1px solid var(--border);
      background: var(--bg); color: var(--text); font-size: 12px; outline: none;
    }
    .search:focus { border-color: rgba(212,165,116,0.5); }
    .tree { flex: 1; overflow: auto; padding: 8px 6px; font-size: 12.5px; }
    .tree-item {
      display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 6px;
      cursor: pointer; user-select: none; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .tree-item:hover { background: rgba(255,255,255,0.05); }
    .tree-item.active { background: var(--accent-soft); color: var(--accent); font-weight: 500; }
    .caret { width: 12px; display: inline-flex; justify-content: center; color: var(--muted); font-size: 10px; flex-shrink: 0; }
    .ext-tag {
      font-size: 9.5px; font-weight: 600; padding: 1px 5px; border-radius: 4px;
      background: rgba(255,255,255,0.06); color: var(--muted); font-family: ui-monospace, monospace; flex-shrink: 0;
    }
    .editor { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--bg); }
    .editor-head {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 8px 16px; background: var(--panel-2); border-bottom: 1px solid var(--border); font-size: 12px;
    }
    .file-crumb { font-family: ui-monospace, monospace; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .file-meta { display: flex; align-items: center; gap: 10px; color: var(--muted); flex-shrink: 0; }
    .code-scroll { flex: 1; overflow: auto; padding: 12px 0; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12.5px; line-height: 1.55; }
    .code-table { width: 100%; border-collapse: collapse; }
    .ln {
      width: 52px; padding: 0 14px 0 12px; text-align: right; color: rgba(242,233,216,0.3);
      user-select: none; vertical-align: top; font-variant-numeric: tabular-nums;
    }
    .lc { padding: 0 18px 0 6px; white-space: pre; tab-size: 2; color: #ece3d5; }
    .tr:hover .lc, .tr:hover .ln { background: rgba(255,255,255,0.025); }
    .empty { padding: 48px 24px; text-align: center; color: var(--muted); font-size: 13px; }
    .img-wrap { flex: 1; display: flex; align-items: center; justify-content: center; padding: 24px; overflow: auto; }
    .img-wrap img { max-width: 100%; max-height: 100%; border-radius: 10px; border: 1px solid var(--border); }
    @media (max-width: 760px) {
      .workspace { flex-direction: column; }
      .sidebar { width: 100%; max-width: none; height: 220px; border-right: none; border-bottom: 1px solid var(--border); }
    }
  </style>
</head>
<body>
  <div class="app">
    <header class="topbar">
      <div class="brand">
        <span class="title" id="projName"></span>
        <span class="pill" id="projKind"></span>
        <span class="path-sub" id="projPath"></span>
      </div>
      <div class="actions">
        <button class="btn" id="copyBtn" type="button">Copy code</button>
        <a class="btn primary" id="downloadBtn" href="#" download>Download file</a>
      </div>
    </header>
    <div class="workspace">
      <aside class="sidebar">
        <div class="sidebar-head">
          <input class="search" id="treeSearch" type="search" placeholder="Filter files..." />
        </div>
        <div class="tree" id="tree"></div>
      </aside>
      <main class="editor">
        <div class="editor-head">
          <div class="file-crumb" id="fileCrumb">Select a file from the explorer</div>
          <div class="file-meta" id="fileMeta"></div>
        </div>
        <div class="code-scroll" id="codeView"></div>
      </main>
    </div>
  </div>
  <script>
    const BOOT = ${bootstrapJson};
    const expandedDirs = new Set();
    const dirCache = new Map([['', BOOT.rootEntries]]);
    let activeFile = BOOT.initialFile?.path || '';
    let activeText = BOOT.initialFile?.content || '';
    let filterText = '';

    document.getElementById('projName').textContent = BOOT.projectName;
    document.getElementById('projKind').textContent = BOOT.projectKind;
    document.getElementById('projPath').textContent = BOOT.projectPath;

    function baseQuery(params) {
      const u = new URL(window.location.href);
      for (const [k, v] of Object.entries(params)) {
        if (v === null) u.searchParams.delete(k);
        else u.searchParams.set(k, v);
      }
      return u.toString();
    }

    async function loadDir(dirPath) {
      if (dirCache.has(dirPath)) return dirCache.get(dirPath);
      const res = await fetch(baseQuery({ dir: dirPath, json: '1', file: null, raw: null }));
      const data = await res.json();
      const entries = Array.isArray(data.entries) ? data.entries : [];
      dirCache.set(dirPath, entries);
      return entries;
    }

    function renderTreeList(entries, depth, container) {
      for (const entry of entries) {
        if (filterText && entry.type === 'file' && !entry.path.toLowerCase().includes(filterText)) {
          continue;
        }
        const row = document.createElement('div');
        row.className = 'tree-item' + (entry.path === activeFile ? ' active' : '');
        row.style.paddingLeft = (8 + depth * 14) + 'px';

        const caret = document.createElement('span');
        caret.className = 'caret';
        if (entry.type === 'dir') {
          caret.textContent = expandedDirs.has(entry.path) ? '▾' : '▸';
        }
        row.appendChild(caret);

        const badge = document.createElement('span');
        badge.className = 'ext-tag';
        badge.textContent = entry.type === 'dir' ? 'DIR' : entry.ext.toUpperCase();
        row.appendChild(badge);

        const label = document.createElement('span');
        label.textContent = entry.type === 'dir' ? entry.name + '/' : entry.name;
        row.appendChild(label);

        row.addEventListener('click', async () => {
          if (entry.type === 'dir') {
            if (expandedDirs.has(entry.path)) {
              expandedDirs.delete(entry.path);
            } else {
              expandedDirs.add(entry.path);
              await loadDir(entry.path);
            }
            renderTree();
          } else {
            await openFile(entry.path);
          }
        });
        container.appendChild(row);

        if (entry.type === 'dir' && expandedDirs.has(entry.path)) {
          const children = dirCache.get(entry.path) || [];
          renderTreeList(children, depth + 1, container);
        }
      }
    }

    function renderTree() {
      const treeEl = document.getElementById('tree');
      treeEl.innerHTML = '';
      renderTreeList(dirCache.get('') || [], 0, treeEl);
    }

    function formatBytes(bytes) {
      if (!bytes) return '0 B';
      if (bytes < 1024) return bytes + ' B';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
      return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    }

    function renderFile(payload) {
      const crumb = document.getElementById('fileCrumb');
      const meta = document.getElementById('fileMeta');
      const view = document.getElementById('codeView');
      const dl = document.getElementById('downloadBtn');

      if (!payload) {
        crumb.textContent = 'Select a file from the explorer';
        meta.textContent = '';
        view.innerHTML = '<div class="empty">Click any file in the left explorer to view its code.</div>';
        return;
      }

      activeFile = payload.path;
      activeText = payload.content || '';
      crumb.textContent = payload.path;
      dl.href = baseQuery({ raw: '1', file: payload.path, download: '1', json: null, dir: null });

      if (payload.kind === 'image') {
        meta.textContent = payload.language + ' · ' + formatBytes(payload.size);
        const src = baseQuery({ raw: '1', file: payload.path, json: null, dir: null, download: null });
        view.innerHTML = '<div class="img-wrap"><img src="' + src + '" alt="" /></div>';
        renderTree();
        return;
      }

      if (payload.kind === 'binary') {
        meta.textContent = payload.language + ' · ' + formatBytes(payload.size);
        view.innerHTML = '<div class="empty">Binary file (' + formatBytes(payload.size) + '). Use Download file to open locally.</div>';
        renderTree();
        return;
      }

      meta.textContent = payload.language + ' · ' + payload.lines + ' lines · ' + formatBytes(payload.size);
      const table = document.createElement('table');
      table.className = 'code-table';
      const lines = activeText.split('\\n');
      const frag = document.createDocumentFragment();
      for (let i = 0; i < lines.length; i++) {
        const tr = document.createElement('tr');
        tr.className = 'tr';
        const tdNum = document.createElement('td');
        tdNum.className = 'ln';
        tdNum.textContent = String(i + 1);
        const tdCode = document.createElement('td');
        tdCode.className = 'lc';
        tdCode.textContent = lines[i] || ' ';
        tr.appendChild(tdNum);
        tr.appendChild(tdCode);
        frag.appendChild(tr);
      }
      table.appendChild(frag);
      view.innerHTML = '';
      view.appendChild(table);
      renderTree();
    }

    async function openFile(filePath) {
      const nextUrl = baseQuery({ file: filePath, json: null, dir: null, raw: null, download: null });
      window.history.replaceState(null, '', nextUrl);
      const res = await fetch(baseQuery({ file: filePath, json: '1', dir: null, raw: null, download: null }));
      const payload = await res.json();
      renderFile(payload);
    }

    document.getElementById('treeSearch').addEventListener('input', (e) => {
      filterText = (e.target.value || '').trim().toLowerCase();
      renderTree();
    });

    document.getElementById('copyBtn').addEventListener('click', async () => {
      if (!activeText) return;
      await navigator.clipboard.writeText(activeText);
      const btn = document.getElementById('copyBtn');
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = 'Copy code'; }, 1400);
    });

    renderTree();
    renderFile(BOOT.initialFile);
  </script>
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
        await serveProjectStaticOrExplorer(current, subPath, url, response)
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
    await serveProjectStaticOrExplorer(project, subParts.join('/'), url, res)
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
