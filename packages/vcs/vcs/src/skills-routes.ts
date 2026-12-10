/**
 * Host HTTP API routes for custom Skills (`/api/vcs/skills/*`), supporting
 * creating skills, uploading `SKILL.md` or `.zip` skill bundles into
 * `$DSH_HOME/skills/`, listing/deleting skills, and injecting prompt guidance
 * so `/skill-name` invocations in chat execute the skill instructions.
 */

import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { basename, join, normalize, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { resolveDshHome } from './storage-routes.ts'
import { extractZipEntries } from './zip.ts'

export interface CustomSkillEntry {
  readonly name: string
  readonly description: string
  readonly path: string
  readonly content: string
  readonly updatedAt: string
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
    if (total > 15 * 1024 * 1024) throw new Error('Request body too large (max 15 MB)')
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

export function normalizeSkillName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]+/g, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, 64)
  return cleaned || 'custom-skill'
}

function parseFrontmatter(md: string): { name?: string; description?: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md)
  if (!match?.[1]) return {}
  const block = match[1]
  const nameMatch = /^name:\s*(.+)$/m.exec(block)
  const descMatch = /^description:\s*(.+)$/m.exec(block)
  return {
    ...(nameMatch?.[1] ? { name: nameMatch[1].trim().replaceAll(/^['"]|['"]$/g, '') } : {}),
    ...(descMatch?.[1] ? { description: descMatch[1].trim().replaceAll(/^['"]|['"]$/g, '') } : {}),
  }
}

function ensureFrontmatter(name: string, description: string, body: string): string {
  const trimmed = body.trim()
  if (/^---\r?\n[\s\S]*?\r?\n---/.test(trimmed)) {
    return `${trimmed}\n`
  }
  return [
    '---',
    `name: ${name}`,
    `description: ${description || `Custom skill ${name}`}`,
    '---',
    '',
    trimmed,
    '',
  ].join('\n')
}

export async function listCustomSkills(dshHomeOverride?: string): Promise<CustomSkillEntry[]> {
  const skillsRoot = join(resolveDshHome(dshHomeOverride), 'skills')
  let dirs: import('node:fs').Dirent[] = []
  try {
    dirs = await readdir(skillsRoot, { withFileTypes: true })
  } catch {
    return []
  }
  const skills: CustomSkillEntry[] = []
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue
    const skillMdPath = join(skillsRoot, dir.name, 'SKILL.md')
    try {
      const [content, st] = await Promise.all([
        readFile(skillMdPath, 'utf8'),
        lstat(skillMdPath),
      ])
      const fm = parseFrontmatter(content)
      skills.push({
        name: fm.name || dir.name,
        description: fm.description || 'Custom skill',
        path: skillMdPath,
        content,
        updatedAt: new Date(st.mtimeMs).toISOString(),
      })
    } catch {
      // Skip directories without SKILL.md.
    }
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name))
}

export async function createCustomSkill(input: {
  name: string
  description: string
  instructions: string
  dshHome?: string
}): Promise<CustomSkillEntry> {
  const skillName = normalizeSkillName(input.name)
  const skillDir = join(resolveDshHome(input.dshHome), 'skills', skillName)
  await mkdir(skillDir, { recursive: true })
  const skillMdPath = join(skillDir, 'SKILL.md')
  const content = ensureFrontmatter(skillName, input.description.trim(), input.instructions)
  await writeFile(skillMdPath, content, 'utf8')
  const st = await lstat(skillMdPath)
  return {
    name: skillName,
    description: input.description.trim() || `Custom skill ${skillName}`,
    path: skillMdPath,
    content,
    updatedAt: new Date(st.mtimeMs).toISOString(),
  }
}

export async function uploadCustomSkill(input: {
  filename: string
  contentBase64: string
  dshHome?: string
}): Promise<CustomSkillEntry> {
  const rawBuf = Buffer.from(input.contentBase64, 'base64')
  const lower = input.filename.toLowerCase()
  const skillsRoot = join(resolveDshHome(input.dshHome), 'skills')

  if (lower.endsWith('.zip')) {
    const entries = extractZipEntries(rawBuf)
    if (entries.length === 0) {
      throw new Error('ZIP archive is empty or invalid.')
    }
    const skillMdEntry = entries.find(e => basename(e.name).toLowerCase() === 'skill.md')
    const baseName = skillMdEntry
      ? parseFrontmatter(skillMdEntry.data.toString('utf8')).name
      : undefined
    const fallbackName = input.filename.replace(/\.zip$/i, '')
    const skillName = normalizeSkillName(baseName || fallbackName)
    const skillDir = resolve(skillsRoot, skillName)
    await mkdir(skillDir, { recursive: true })

    // Strip common top-level wrapper folder if all entries share one
    const firstSegments = new Set(entries.map(e => e.name.split('/')[0]).filter(Boolean))
    const stripPrefix = firstSegments.size === 1 && entries.every(e => e.name.includes('/'))
      ? `${Array.from(firstSegments)[0]}/`
      : ''

    for (const entry of entries) {
      const relRaw = stripPrefix && entry.name.startsWith(stripPrefix)
        ? entry.name.slice(stripPrefix.length)
        : entry.name
      const safeRel = normalize(relRaw).replace(/^(\.\.(\/|\\|$))+/, '')
      if (!safeRel || safeRel.startsWith('/')) continue
      const target = resolve(skillDir, safeRel)
      if (!target.startsWith(skillDir)) continue
      await mkdir(resolve(target, '..'), { recursive: true })
      await writeFile(target, entry.data)
    }

    const expectedMd = join(skillDir, 'SKILL.md')
    let mdContent = ''
    try {
      mdContent = await readFile(expectedMd, 'utf8')
    } catch {
      mdContent = ensureFrontmatter(skillName, `Uploaded from ${input.filename}`, `Follow the resources in ${skillName}.`)
      await writeFile(expectedMd, mdContent, 'utf8')
    }
    const fm = parseFrontmatter(mdContent)
    const st = await lstat(expectedMd)
    return {
      name: fm.name || skillName,
      description: fm.description || `Uploaded from ${input.filename}`,
      path: expectedMd,
      content: mdContent,
      updatedAt: new Date(st.mtimeMs).toISOString(),
    }
  }

  // Markdown / SKILL.md upload
  const text = rawBuf.toString('utf8')
  const fm = parseFrontmatter(text)
  const fallbackName = input.filename.replace(/\.(md|markdown|txt)$/i, '')
  const skillName = normalizeSkillName(fm.name || (fallbackName.toLowerCase() === 'skill' ? `skill-${Date.now().toString(36)}` : fallbackName))
  const skillDir = resolve(skillsRoot, skillName)
  await mkdir(skillDir, { recursive: true })
  const skillMdPath = join(skillDir, 'SKILL.md')
  const finalContent = ensureFrontmatter(skillName, fm.description || `Uploaded skill ${skillName}`, text)
  await writeFile(skillMdPath, finalContent, 'utf8')
  const st = await lstat(skillMdPath)
  return {
    name: skillName,
    description: fm.description || `Uploaded skill ${skillName}`,
    path: skillMdPath,
    content: finalContent,
    updatedAt: new Date(st.mtimeMs).toISOString(),
  }
}

export async function deleteCustomSkill(name: string, dshHome?: string): Promise<void> {
  const skillName = normalizeSkillName(name)
  const skillsRoot = resolve(resolveDshHome(dshHome), 'skills')
  const target = resolve(skillsRoot, skillName)
  if (!target.startsWith(skillsRoot)) return
  await rm(target, { recursive: true, force: true })
}

/** Register `/api/vcs/skills/*` routes and system prompt guidance for custom `/skill` commands. */
export function registerSkillsRoutes(ctx: Context): void {
  const systemPrompt = ctx.get('systemPrompt')
  if (systemPrompt) {
    systemPrompt.section({
      name: 'tool:custom-skills',
      order: systemPrompt.getSectionOrder('TOOL_GOAL') + 3,
      text: [
        '## Custom User Skills (`/skill-name`)',
        'When a user message begins with `/<skill-name>` (a custom skill saved in `$DSH_HOME/skills/<skill-name>/SKILL.md`), read that `SKILL.md` file (or use `skill` if available) and follow its instructions to fulfill the user request.',
      ].join('\n'),
      retirement: 'Custom skills guidance is no longer active.',
    })
  }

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

  route('/api/vcs/skills', 'GET', async (_req, res) => {
    try {
      const skills = await listCustomSkills()
      sendJson(res, 200, { skills })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/skills/create', 'POST', async (req, res) => {
    try {
      const body = await readJsonBody(req)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      const description = typeof body.description === 'string' ? body.description.trim() : ''
      const instructions = typeof body.instructions === 'string' ? body.instructions : ''
      if (!name || !instructions.trim()) {
        sendJson(res, 400, { error: 'Skill name and instructions are required.' })
        return
      }
      const skill = await createCustomSkill({ name, description, instructions })
      sendJson(res, 200, { ok: true, skill })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/skills/upload', 'POST', async (req, res) => {
    try {
      const body = await readJsonBody(req)
      const filename = typeof body.filename === 'string' ? body.filename.trim() : ''
      const contentBase64 = typeof body.contentBase64 === 'string' ? body.contentBase64 : ''
      if (!filename || !contentBase64) {
        sendJson(res, 400, { error: 'filename and contentBase64 are required.' })
        return
      }
      const skill = await uploadCustomSkill({ filename, contentBase64 })
      sendJson(res, 200, { ok: true, skill })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/skills/delete', 'POST', async (req, res) => {
    try {
      const body = await readJsonBody(req)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!name) {
        sendJson(res, 400, { error: 'Skill name is required.' })
        return
      }
      await deleteCustomSkill(name)
      sendJson(res, 200, { ok: true })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
  })

  route('/api/vcs/transcribe', 'POST', async (req, res) => {
    try {
      const body = await readJsonBody(req)
      const audioB64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : ''
      if (!audioB64) {
        sendJson(res, 400, { error: 'audioBase64 is required.' })
        return
      }
      const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
      const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim()
      if (!accountId || !apiToken) {
        sendJson(res, 400, { error: 'Cloudflare Workers AI is not configured in .env.' })
        return
      }
      const audioBytes = Buffer.from(audioB64, 'base64')
      // Try Whisper Large v3 Turbo first (accepts base64 audio JSON), fallback to Whisper (uint8 array JSON)
      let cfRes = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/@cf/openai/whisper-large-v3-turbo`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ audio: audioB64 }),
        },
      )
      if (!cfRes.ok) {
        cfRes = await fetch(
          `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/@cf/openai/whisper`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ audio: Array.from(audioBytes) }),
          },
        )
      }
      const cfJson = await cfRes.json().catch(() => ({})) as {
        success?: boolean
        errors?: Array<{ message?: string }>
        result?: { text?: string }
      }
      if (!cfRes.ok || cfJson.success === false) {
        const msg = cfJson.errors?.map(e => e.message).filter(Boolean).join('; ') || `Transcription failed (${cfRes.status})`
        sendJson(res, 502, { error: msg })
        return
      }
      const text = (cfJson.result?.text ?? '').trim()
      sendJson(res, 200, { text })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
  })
}
