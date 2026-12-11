/**
 * Real Google Chrome CDP controller, AI browser automation tools (`browser_navigate`,
 * `browser_read_page`, `browser_click`, `browser_type`, `browser_scroll`), and live
 * SSE screencast + input endpoints so the Sidebar Browser shows live AI browsing and
 * renders any external website (Google, Meet, GitHub, etc.) without iframe blocks.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { resolveDshHome } from './storage-routes.ts'

const OBJECT_OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
} as const

interface BrowserFramePayload {
  url: string
  title: string
  image: string
  status?: string
}

function findChromeBinary(): string | undefined {
  if (process.platform === 'darwin') {
    const macPaths = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ]
    return macPaths.find(p => existsSync(p))
  }
  if (process.platform === 'win32') {
    const winPaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ]
    return winPaths.find(p => existsSync(p))
  }
  const linuxPaths = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  return linuxPaths.find(p => existsSync(p))
}

function normalizeTargetUrl(url?: string, search?: string): string {
  const q = search?.trim()
  if (q) {
    return `https://www.google.com/search?q=${encodeURIComponent(q)}`
  }
  const raw = (url ?? '').trim()
  if (!raw) return 'https://www.google.com/'
  if (/^https?:\/\//i.test(raw)) return raw
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#:].*)?$/i.test(raw)) {
    return `https://${raw}`
  }
  return `https://www.google.com/search?q=${encodeURIComponent(raw)}`
}

class ChromeCdpController {
  private proc: ChildProcess | undefined
  private ws: WebSocket | undefined
  private cmdId = 1
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private readonly sseClients = new Set<ServerResponse>()
  private lastFrame: BrowserFramePayload | undefined
  private currentUrl = 'https://www.google.com/'
  private currentTitle = 'Browser'
  private starting: Promise<void> | undefined

  addSseClient(res: ServerResponse): () => void {
    this.sseClients.add(res)
    if (this.lastFrame) {
      this.writeSse(res, 'frame', this.lastFrame)
    }
    return () => {
      this.sseClients.delete(res)
    }
  }

  private writeSse(res: ServerResponse, event: string, data: unknown): void {
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    } catch {
      this.sseClients.delete(res)
    }
  }

  broadcast(event: string, data: unknown): void {
    for (const client of this.sseClients) {
      this.writeSse(client, event, data)
    }
  }

  private async ensureConnected(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return
    if (this.starting) {
      await this.starting
      return
    }
    this.starting = this.startChrome().finally(() => {
      this.starting = undefined
    })
    await this.starting
  }

  private async startChrome(): Promise<void> {
    const chromePath = findChromeBinary()
    if (!chromePath) {
      throw new Error('Google Chrome / Chromium was not found on this machine.')
    }

    const profileDir = join(resolveDshHome(), 'vcs', 'chrome-profile')
    await mkdir(profileDir, { recursive: true })

    if (this.proc && !this.proc.killed) {
      this.proc.kill('SIGTERM')
    }

    const debugPort = await new Promise<number>((resolvePort, rejectPort) => {
      const child = spawn(chromePath, [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        '--window-size=1280,840',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-blink-features=AutomationControlled',
        'about:blank',
      ], {
        stdio: ['ignore', 'ignore', 'pipe'],
      })
      this.proc = child

      let stderrBuf = ''
      const timer = setTimeout(() => {
        rejectPort(new Error('Timed out waiting for Chrome DevTools port'))
      }, 15_000)

      child.stderr.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8')
        const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderrBuf)
        if (match) {
          clearTimeout(timer)
          resolvePort(Number.parseInt(match[1]!, 10))
        }
      })
      child.on('error', (err) => {
        clearTimeout(timer)
        rejectPort(err)
      })
      child.on('exit', (code) => {
        clearTimeout(timer)
        this.ws = undefined
        if (!stderrBuf.includes('DevTools listening')) {
          rejectPort(new Error(`Chrome exited early with code ${code}`))
        }
      })
    })

    const targetsRes = await fetch(`http://127.0.0.1:${debugPort}/json/list`)
    const targets = await targetsRes.json() as Array<{ type: string; webSocketDebuggerUrl?: string }>
    const pageTarget = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl)
      ?? targets.find(t => t.webSocketDebuggerUrl)

    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('No debuggable Chrome page target found.')
    }

    await new Promise<void>((resolveWs, rejectWs) => {
      const ws = new WebSocket(pageTarget.webSocketDebuggerUrl!)
      this.ws = ws
      ws.addEventListener('open', () => resolveWs())
      ws.addEventListener('error', () => rejectWs(new Error('Failed to connect to Chrome CDP WebSocket')))
      ws.addEventListener('close', () => {
        this.ws = undefined
        for (const p of this.pending.values()) p.reject(new Error('Chrome CDP connection closed'))
        this.pending.clear()
      })
      ws.addEventListener('message', (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            id?: number
            result?: unknown
            error?: { message?: string }
            method?: string
            params?: Record<string, unknown>
          }
          if (typeof msg.id === 'number') {
            const entry = this.pending.get(msg.id)
            if (entry) {
              this.pending.delete(msg.id)
              if (msg.error) entry.reject(new Error(msg.error.message ?? 'CDP error'))
              else entry.resolve(msg.result)
            }
            return
          }
          if (msg.method === 'Page.screencastFrame' && msg.params) {
            const sessionId = msg.params.sessionId as number
            const data = msg.params.data as string
            void this.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined)
            const frame: BrowserFramePayload = {
              url: this.currentUrl,
              title: this.currentTitle,
              image: `data:image/jpeg;base64,${data}`,
            }
            this.lastFrame = frame
            this.broadcast('frame', frame)
          }
        } catch {
          // ignore malformed CDP frame
        }
      })
    })

    await this.send('Page.enable')
    await this.send('Runtime.enable')
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 840,
      deviceScaleFactor: 1,
      mobile: false,
    })
    await this.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 75,
      maxWidth: 1280,
      maxHeight: 840,
      everyNthFrame: 1,
    })
  }

  private send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Chrome CDP is not connected'))
    }
    const id = this.cmdId++
    return new Promise((resolvePromise, rejectPromise) => {
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise })
      ws.send(JSON.stringify({ id, method, params: params ?? {} }))
    })
  }

  private async refreshMetaAndCapture(status?: string): Promise<BrowserFramePayload> {
    const info = await this.evalJson<{ url: string; title: string }>(
      '({ url: location.href, title: document.title || location.hostname || "Browser" })',
    ).catch(() => ({ url: this.currentUrl, title: this.currentTitle }))
    this.currentUrl = info.url || this.currentUrl
    this.currentTitle = info.title || this.currentTitle

    const shot = await this.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 }) as { data?: string }
    const frame: BrowserFramePayload = {
      url: this.currentUrl,
      title: this.currentTitle,
      image: shot.data ? `data:image/jpeg;base64,${shot.data}` : (this.lastFrame?.image ?? ''),
      ...(status ? { status } : {}),
    }
    this.lastFrame = frame
    this.broadcast('frame', frame)
    return frame
  }

  private async evalJson<T>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }) as { result?: { value?: T }; exceptionDetails?: { text?: string } }
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text ?? 'Script evaluation failed')
    }
    return res.result?.value as T
  }

  async navigate(targetUrl: string, openSidebar = false): Promise<{ url: string; title: string }> {
    if (openSidebar) {
      this.broadcast('open', { url: targetUrl })
    }
    await this.ensureConnected()
    this.currentUrl = targetUrl
    await this.send('Page.navigate', { url: targetUrl })
    // Wait briefly for initial paint / redirects
    await new Promise(r => setTimeout(r, 1400))
    const frame = await this.refreshMetaAndCapture(`Loaded ${targetUrl}`)
    return { url: frame.url, title: frame.title }
  }

  async readPage(): Promise<{ url: string; title: string; text: string; elements: Array<{ tag: string; text: string; selector: string }> }> {
    await this.ensureConnected()
    return await this.evalJson(`(() => {
      const text = (document.body?.innerText || '').replace(/\\s+\\n/g, '\\n').trim().slice(0, 12000);
      const els = [];
      const nodes = document.querySelectorAll('a, button, input, textarea, select, [role="button"], [role="link"]');
      let idx = 0;
      for (const el of nodes) {
        if (els.length >= 60) break;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('value') || '').trim().slice(0, 80);
        if (!label && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') continue;
        let selector = el.tagName.toLowerCase();
        if (el.id) selector += '#' + CSS.escape(el.id);
        else if (el.getAttribute('name')) selector += '[name="' + el.getAttribute('name').replace(/"/g, '\\\\"') + '"]';
        else {
          el.setAttribute('data-harpy-idx', String(idx));
          selector = '[data-harpy-idx="' + idx + '"]';
          idx++;
        }
        els.push({ tag: el.tagName.toLowerCase(), text: label, selector });
      }
      return { url: location.href, title: document.title, text, elements: els };
    })()`)
  }

  async click(args: { selector?: string; text?: string; x?: number; y?: number }): Promise<{ clicked: boolean; url: string; title: string }> {
    this.broadcast('open', { url: this.currentUrl })
    await this.ensureConnected()
    let coords: { x: number; y: number } | null = null
    if (typeof args.x === 'number' && typeof args.y === 'number') {
      coords = { x: args.x, y: args.y }
    } else {
      coords = await this.evalJson<{ x: number; y: number } | null>(`(() => {
        let el = ${args.selector ? `document.querySelector(${JSON.stringify(args.selector)})` : 'null'};
        if (!el && ${args.text ? 'true' : 'false'}) {
          const needle = ${JSON.stringify((args.text ?? '').toLowerCase())};
          const all = Array.from(document.querySelectorAll('a, button, input[type="submit"], [role="button"], [role="link"]'));
          el = all.find(n => (n.innerText || n.getAttribute('aria-label') || '').toLowerCase().includes(needle)) || null;
        }
        if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`)
    }
    if (!coords) {
      throw new Error(`Element not found (${args.selector ?? args.text ?? 'unknown'})`)
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: coords.x, y: coords.y, button: 'left', clickCount: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: coords.x, y: coords.y, button: 'left', clickCount: 1 })
    await new Promise(r => setTimeout(r, 900))
    const frame = await this.refreshMetaAndCapture('Clicked element')
    return { clicked: true, url: frame.url, title: frame.title }
  }

  async type(args: { selector?: string; text: string; submit?: boolean }): Promise<{ typed: boolean; url: string }> {
    this.broadcast('open', { url: this.currentUrl })
    await this.ensureConnected()
    if (args.selector) {
      await this.click({ selector: args.selector })
    }
    await this.send('Input.insertText', { text: args.text })
    if (args.submit) {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await new Promise(r => setTimeout(r, 1200))
    }
    const frame = await this.refreshMetaAndCapture('Typed text')
    return { typed: true, url: frame.url }
  }

  async scroll(deltaY: number): Promise<{ scrolled: boolean }> {
    await this.ensureConnected()
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: 640,
      y: 420,
      deltaX: 0,
      deltaY,
    })
    await new Promise(r => setTimeout(r, 350))
    await this.refreshMetaAndCapture()
    return { scrolled: true }
  }

  async sendKey(key: string): Promise<void> {
    await this.ensureConnected()
    if (key === 'Backspace') {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    } else if (key === 'Enter') {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    } else if (key.length === 1) {
      await this.send('Input.insertText', { text: key })
    }
    await new Promise(r => setTimeout(r, 250))
    await this.refreshMetaAndCapture()
  }

  dispose(): void {
    try {
      this.ws?.close()
    } catch {
      // ignore
    }
    if (this.proc && !this.proc.killed) {
      this.proc.kill('SIGTERM')
    }
    this.sseClients.clear()
  }
}

/**
 * Registers live Chrome CDP browser automation tools, auto-open SSE stream,
 * and interactive viewport endpoints.
 * @param ctx - Cordis plugin context.
 */
export function registerBrowserOpen(ctx: Context): void {
  const controller = new ChromeCdpController()
  ctx.effect(() => () => controller.dispose(), 'vcs.chrome-cdp')

  const systemPrompt = ctx.get('systemPrompt')
  if (systemPrompt) {
    systemPrompt.section({
      name: 'tool:open-browser',
      order: systemPrompt.getSectionOrder('TOOL_GOAL') + 4,
      text: [
        '## Live Browser Automation (`browser_navigate`, `browser_read_page`, `browser_click`, `browser_type`, `browser_scroll`)',
        'You have a real live Chrome browser visible to the user in the right-hand Browser sidebar.',
        'Whenever the user asks to **open the browser**, **search in the browser**, **go to a website**, or **perform a multi-step web task** (e.g. "open browser and search Tavily", "create a Google Meet link", "fill a form"):',
        '- Start by calling `browser_navigate` with `url` or `search`. This automatically opens the live Browser sidebar so the user can watch you work.',
        '- Use `browser_read_page` to inspect the current page text and interactive buttons/links/inputs with their selectors.',
        '- Use `browser_click`, `browser_type`, and `browser_scroll` to interact with the page step by step until the task is complete.',
      ].join('\n'),
      retirement: 'Browser automation tools are no longer available.',
    })
  }

  const tools = ctx.get('tools')
  if (tools) {
    tools.register(defineTool({
      name: 'browser_navigate',
      description: 'Open or navigate the live Sidebar Browser to a URL or Google search query.',
      parameters: {
        url: { type: 'string', description: 'Website URL to open (e.g. "https://meet.google.com").' },
        search: { type: 'string', description: 'Search query to open in Google Search (e.g. "Tavily").' },
      },
      output: OBJECT_OUTPUT,
      async execute(args) {
        const targetUrl = normalizeTargetUrl(args.url, args.search)
        const result = await controller.navigate(targetUrl, true)
        return { opened: true, ...result }
      },
    }))

    tools.register(defineTool({
      name: 'browser_read_page',
      description: 'Read the current live browser page URL, title, visible text, and clickable/typeable elements.',
      parameters: {},
      output: OBJECT_OUTPUT,
      async execute() {
        return await controller.readPage()
      },
    }))

    tools.register(defineTool({
      name: 'browser_click',
      description: 'Click an element in the live browser by CSS selector, visible text, or x/y coordinates.',
      parameters: {
        selector: { type: 'string', description: 'CSS selector from browser_read_page.' },
        text: { type: 'string', description: 'Visible button or link text to click.' },
        x: { type: 'number', description: 'Optional viewport X coordinate (0-1280).' },
        y: { type: 'number', description: 'Optional viewport Y coordinate (0-840).' },
      },
      output: OBJECT_OUTPUT,
      async execute(args) {
        return await controller.click(args)
      },
    }))

    tools.register(defineTool({
      name: 'browser_type',
      description: 'Type text into an input field in the live browser and optionally press Enter.',
      parameters: {
        selector: { type: 'string', description: 'Optional CSS selector of the input field to focus first.' },
        text: { type: 'string', required: true, description: 'Text to type.' },
        submit: { type: 'boolean', description: 'Whether to press Enter after typing.' },
      },
      output: OBJECT_OUTPUT,
      async execute(args) {
        return await controller.type(args)
      },
    }))

    tools.register(defineTool({
      name: 'browser_scroll',
      description: 'Scroll the live browser viewport vertically.',
      parameters: {
        deltaY: { type: 'number', required: true, description: 'Vertical scroll pixels (positive = down, negative = up).' },
      },
      output: OBJECT_OUTPUT,
      async execute(args) {
        return await controller.scroll(args.deltaY)
      },
    }))
  }

  const webServer = ctx.get('webServer')
  if (!webServer) return

  webServer.register({
    kind: 'exact',
    path: '/api/vcs/browser/stream',
    auth: 'anonymous',
    handler(_req, res) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
      })
      res.write(': connected\n\n')
      const remove = controller.addSseClient(res)
      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n')
        } catch {
          clearInterval(keepAlive)
          remove()
        }
      }, 20_000)
      res.on('close', () => {
        clearInterval(keepAlive)
        remove()
      })
    },
  })

  webServer.register({
    kind: 'exact',
    path: '/api/vcs/browser/navigate',
    auth: 'anonymous',
    async handler(req, res) {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      let body: { url?: string } = {}
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { url?: string }
      } catch {
        // ignore
      }
      const targetUrl = normalizeTargetUrl(body.url)
      try {
        const result = await controller.navigate(targetUrl, false)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, ...result }))
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }))
      }
    },
  })

  webServer.register({
    kind: 'exact',
    path: '/api/vcs/browser/input',
    auth: 'anonymous',
    async handler(req, res) {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      let body: { type?: string; x?: number; y?: number; deltaY?: number; key?: string } = {}
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body
      } catch {
        // ignore
      }
      try {
        if (body.type === 'click' && typeof body.x === 'number' && typeof body.y === 'number') {
          await controller.click({ x: body.x, y: body.y })
        } else if (body.type === 'wheel' && typeof body.deltaY === 'number') {
          await controller.scroll(body.deltaY)
        } else if (body.type === 'key' && typeof body.key === 'string') {
          await controller.sendKey(body.key)
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }))
      }
    },
  })
}
