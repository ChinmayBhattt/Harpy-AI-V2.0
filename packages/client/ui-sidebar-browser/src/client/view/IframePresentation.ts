/** Iframe DOM and revision-tagged load observations. */
import type { BrowserTarget } from '../browser/url.ts'
import type { BrowserPresentation } from './BrowserPresentation.ts'
import css from './Browser.module.css'

/** Fixed iframe policy; top navigation and downloads are not granted directly. */
export const WEB_BROWSER_SANDBOX = 'allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox'

interface IframeDocument {
  readonly target: BrowserTarget
  readonly revision: number
  readonly sandboxed: boolean
}

/** Reports only what an iframe can observe without inspecting cross-origin content. */
export interface IframePresentationEvents {
  readonly loaded: (revision: number) => void
  readonly failed: (revision: number) => void
  readonly remounted: () => void
}

/** Owns the iframe or live Chrome CDP viewport; navigation and history remain in IframeImpl. */
export class IframePresentation implements BrowserPresentation {
  private host: HTMLElement | undefined
  private element: HTMLIFrameElement | HTMLDivElement | undefined
  private document: IframeDocument | undefined
  private rendered = false
  private liveStream: EventSource | undefined
  private lastNavigatedUrl: string | undefined

  /** @param events - provider-owned load and remount callbacks. */
  constructor(private readonly events: IframePresentationEvents) {}

  /** @param viewportId - mounted placeholder. @returns removes only the iframe presentation. */
  mount(viewportId: string): () => void {
    const host = document.getElementById(viewportId)
    if (host === null) throw new Error('iframe presentation: viewport is not mounted')
    this.element?.remove()
    this.element = undefined
    this.host = host
    if (this.rendered) this.events.remounted()
    else this.render()
    return () => {
      if (this.host !== host) return
      this.liveStream?.close()
      this.liveStream = undefined
      this.element?.remove()
      this.element = undefined
      this.host = undefined
    }
  }

  /**
   * Retain the prepared document and render it when a container is mounted.
   * @param value - prepared document and event generation.
   */
  show(value: IframeDocument): void {
    this.document = value
    this.render()
  }

  /** Remove the owned DOM and retained presentation data. */
  dispose(): void {
    this.liveStream?.close()
    this.liveStream = undefined
    this.element?.remove()
    this.element = undefined
    this.host = undefined
    this.document = undefined
  }

  private render(): void {
    const current = this.document
    const host = this.host
    if (current === undefined || host === undefined) return
    this.liveStream?.close()
    this.liveStream = undefined
    this.element?.remove()

    const parsedUrl = new URL(current.target.url)
    const isLocal = parsedUrl.hostname === '127.0.0.1' || parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '::1'
    if (isLocal) {
      const element = document.createElement('iframe')
      element.className = css.frame as string
      element.src = current.target.url
      element.title = current.target.title
      element.referrerPolicy = 'no-referrer'
      element.dataset.sidebarBrowserFrame = 'iframe'
      if (current.sandboxed) element.setAttribute('sandbox', WEB_BROWSER_SANDBOX)
      element.addEventListener('load', () => {
        if (this.element === element) this.events.loaded(current.revision)
      })
      element.addEventListener('error', () => {
        if (this.element === element) this.events.failed(current.revision)
      })
      this.element = element
      this.rendered = true
      host.append(element)
      return
    }

    // External URLs: stream live headless Chrome CDP viewport so sites like Google/Meet render & respond interactively
    const container = document.createElement('div')
    container.className = css.frame as string
    container.style.cssText = 'position:relative;width:100%;height:100%;background:#121010;overflow:hidden;display:flex;flex-direction:column;'
    container.tabIndex = 0

    const statusBadge = document.createElement('div')
    statusBadge.style.cssText = 'position:absolute;top:10px;right:12px;z-index:2;padding:4px 9px;border-radius:999px;background:rgba(18,16,16,0.82);border:1px solid rgba(212,165,116,0.35);color:#e2b98b;font-size:11px;pointer-events:none;'
    statusBadge.textContent = 'Connecting live browser...'

    const img = document.createElement('img')
    img.style.cssText = 'width:100%;height:100%;object-fit:contain;background:#fff;cursor:pointer;display:block;'
    img.alt = current.target.title
    img.draggable = false

    container.append(statusBadge, img)

    const sendInput = (payload: Record<string, unknown>): void => {
      void fetch('/api/vcs/browser/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => undefined)
    }

    img.addEventListener('click', (e) => {
      const rect = img.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const x = Math.round(((e.clientX - rect.left) / rect.width) * 1280)
      const y = Math.round(((e.clientY - rect.top) / rect.height) * 840)
      container.focus()
      sendInput({ type: 'click', x, y })
    })

    container.addEventListener('wheel', (e) => {
      e.preventDefault()
      sendInput({ type: 'wheel', deltaY: Math.round(e.deltaY) })
    }, { passive: false })

    container.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Backspace' || e.key.length === 1) {
        e.preventDefault()
        sendInput({ type: 'key', key: e.key })
      }
    })

    const es = new EventSource('/api/vcs/browser/stream')
    this.liveStream = es
    es.addEventListener('frame', (ev) => {
      try {
        const frame = JSON.parse((ev as MessageEvent<string>).data) as { url?: string; image?: string; status?: string }
        if (frame.image) {
          img.src = frame.image
          statusBadge.textContent = frame.status ? `Live · ${frame.status}` : 'Live Browser'
        }
      } catch {
        // ignore
      }
    })

    if (this.lastNavigatedUrl !== current.target.url) {
      this.lastNavigatedUrl = current.target.url
      void fetch('/api/vcs/browser/navigate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: current.target.url }),
      })
        .then(() => {
          if (this.element === container) this.events.loaded(current.revision)
        })
        .catch(() => {
          if (this.element === container) this.events.failed(current.revision)
        })
    } else {
      this.events.loaded(current.revision)
    }

    this.element = container
    this.rendered = true
    host.append(container)
  }
}
