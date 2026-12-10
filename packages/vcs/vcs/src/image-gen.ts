/**
 * AI Image Generation tool (`generate_image`) backed by Cloudflare Workers AI
 * and system-prompt guidance for `@Create_Image` prompts.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'

const DEFAULT_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell'
const OBJECT_OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
} as const

/** Generate an image via Cloudflare Workers AI and save it to disk. */
async function generateCloudflareImage(options: {
  prompt: string
  model?: string | undefined
  outputDir: string
}): Promise<{ path: string; absolutePath: string; model: string; bytes: number }> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim()
  if (!accountId || !apiToken) {
    throw new Error('Cloudflare Workers AI is not configured. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in .env.')
  }
  const model = options.model?.trim() || DEFAULT_IMAGE_MODEL
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, 60_000)

  try {
    const response = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt: options.prompt }),
    })

    const contentType = response.headers.get('content-type') ?? ''
    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      throw new Error(`Cloudflare image generation failed (${response.status}): ${errText || response.statusText}`)
    }

    let imageBuffer: Buffer
    if (contentType.startsWith('image/')) {
      imageBuffer = Buffer.from(await response.arrayBuffer())
    } else {
      const json = await response.json() as {
        success?: boolean
        errors?: Array<{ message?: string }>
        result?: { image?: string }
      }
      if (json.success === false) {
        const msg = json.errors?.map(e => e.message).filter(Boolean).join('; ') || 'Image generation failed'
        throw new Error(msg)
      }
      const b64 = json.result?.image
      if (!b64) {
        throw new Error('Cloudflare image generation returned no image data.')
      }
      imageBuffer = Buffer.from(b64, 'base64')
    }

    const dir = resolve(options.outputDir, 'generated-images')
    await mkdir(dir, { recursive: true })
    const ext = contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : 'png'
    const fileName = `image-${Date.now()}.${ext}`
    const absolutePath = join(dir, fileName)
    await writeFile(absolutePath, imageBuffer)
    const rel = relative(options.outputDir, absolutePath) || fileName
    return { path: rel, absolutePath, model, bytes: imageBuffer.length }
  } finally {
    clearTimeout(timer)
  }
}

/** Register `generate_image` tool and `@Create_Image` prompt instructions. */
export function registerImageGen(ctx: Context): void {
  const systemPrompt = ctx.get('systemPrompt')
  if (systemPrompt) {
    systemPrompt.section({
      name: 'tool:generate-image',
      order: systemPrompt.getSectionOrder('TOOL_GOAL') + 1,
      text: [
        '## Image Generation (`@Create_Image`)',
        'When the user message contains `@Create_Image` (or asks to generate/create an image), extract the image description from the prompt and call `generate_image` with `prompt`.',
        'After `generate_image` succeeds and returns `path` / `absolutePath`, call `present` on that file path if `present` is available so the generated image is shown directly in the conversation, and briefly confirm the generated image path.',
      ].join('\n'),
      retirement: 'The generate_image tool is no longer available.',
    })
  }

  const tools = ctx.get('tools')
  if (!tools) return

  tools.register(defineTool({
    name: 'generate_image',
    description: 'Generate an image from a text prompt using Cloudflare Workers AI and save it into the workspace.',
    parameters: {
      prompt: {
        type: 'string',
        required: true,
        description: 'Detailed text description of the image to generate.',
      },
      model: {
        type: 'string',
        description: `Optional Cloudflare Workers AI image model (default: ${DEFAULT_IMAGE_MODEL}).`,
      },
    },
    output: OBJECT_OUTPUT,
    async execute(args, exec) {
      const workingDirectory = ctx.get('workingDirectory')
      const workspaceDir = workingDirectory && exec.agent
        ? await workingDirectory.ensure(exec.agent, exec.signal).catch(() => process.cwd())
        : process.cwd()
      const result = await generateCloudflareImage({
        prompt: args.prompt,
        model: args.model,
        outputDir: workspaceDir,
      })
      return {
        ok: true,
        ...result,
        prompt: args.prompt,
      }
    },
    presentCall: args => ({ card: 'generic', title: 'Generate image', kind: 'other', detail: args.prompt }),
  }))
}
