/**
 * Zero-dependency document and image readers (`read_document`, `analyze_image`)
 * so Harpy AI can scan, OCR, and analyze PDFs (including scanned PDFs), DOCX,
 * XLSX, PPTX, CSV, and image files without external Python packages.
 */

import { execFile, spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { inflateRawSync, inflateSync } from 'node:zlib'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import { extractZipEntries } from './zip.ts'

const execFileAsync = promisify(execFile)

function runSwiftScript(swiftScript: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn('/usr/bin/swift', ['-', ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      rejectPromise(new Error(`Swift script timed out after ${timeoutMs}ms`))
    }, timeoutMs)

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk))
    child.on('error', (err) => {
      clearTimeout(timer)
      rejectPromise(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) {
        resolvePromise(Buffer.concat(stdoutChunks).toString('utf8'))
      } else {
        rejectPromise(new Error(`Swift exited with code ${code}: ${Buffer.concat(stderrChunks).toString('utf8')}`))
      }
    })
    child.stdin.end(swiftScript)
  })
}

const DEFAULT_MAX_CHARS = 60_000
const DEFAULT_VISION_MODEL = '@cf/google/gemma-4-26b-a4b-it'

const OBJECT_OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
} as const

function decodeXmlEntities(text: string): string {
  return text
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replaceAll(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
}

function unescapePdfLiteral(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!
    if (ch !== '\\') {
      out += ch
      continue
    }
    const next = raw[i + 1]
    if (next === undefined) break
    i++
    if (next === 'n') out += '\n'
    else if (next === 'r') out += '\r'
    else if (next === 't') out += '\t'
    else if (next === 'b') out += '\b'
    else if (next === 'f') out += '\f'
    else if (next === '(' || next === ')' || next === '\\') out += next
    else if (next === '\r') {
      if (raw[i + 1] === '\n') i++
    } else if (next === '\n') {
      // line continuation
    } else if (next >= '0' && next <= '7') {
      let oct = next
      for (let k = 0; k < 2 && i + 1 < raw.length; k++) {
        const d = raw[i + 1]!
        if (d >= '0' && d <= '7') {
          oct += d
          i++
        } else break
      }
      out += String.fromCharCode(Number.parseInt(oct, 8))
    } else {
      out += next
    }
  }
  return out
}

function decodePdfHex(hex: string): string {
  const clean = hex.replaceAll(/\s+/g, '')
  if (clean.length === 0) return ''
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean
  // Check if UTF-16BE (BOM FEFF or alternating 00 bytes)
  if (padded.length >= 4 && padded.toUpperCase().startsWith('FEFF')) {
    let out = ''
    for (let i = 4; i + 3 < padded.length; i += 4) {
      out += String.fromCharCode(Number.parseInt(padded.slice(i, i + 4), 16))
    }
    return out
  }
  let out = ''
  for (let i = 0; i + 1 < padded.length; i += 2) {
    const code = Number.parseInt(padded.slice(i, i + 2), 16)
    if (code >= 32 && code <= 126) out += String.fromCharCode(code)
    else if (code === 10 || code === 13 || code === 9) out += String.fromCharCode(code)
  }
  return out
}

function extractTextFromPdfContentStream(streamText: string): string {
  const chunks: string[] = []
  const btRegex = /BT\b([\s\S]*?)\bET\b/g
  let btMatch: RegExpExecArray | null
  while ((btMatch = btRegex.exec(streamText)) !== null) {
    const block = btMatch[1] ?? ''
    const blockParts: string[] = []
    // Match TJ arrays [...] TJ or single strings (...) Tj / '...' / "..."
    let i = 0
    while (i < block.length) {
      const ch = block[i]!
      if (ch === '(') {
        let depth = 1
        let j = i + 1
        let buf = ''
        while (j < block.length && depth > 0) {
          const c = block[j]!
          if (c === '\\' && j + 1 < block.length) {
            buf += c + block[j + 1]!
            j += 2
            continue
          }
          if (c === '(') depth++
          else if (c === ')') {
            depth--
            if (depth === 0) {
              j++
              break
            }
          }
          buf += c
          j++
        }
        const after = block.slice(j, j + 12)
        if (/^\s*(?:Tj|'|")/.test(after)) {
          blockParts.push(unescapePdfLiteral(buf))
        }
        i = j
        continue
      }
      if (ch === '<' && block[i + 1] !== '<') {
        const end = block.indexOf('>', i + 1)
        if (end !== -1) {
          const after = block.slice(end + 1, end + 13)
          if (/^\s*(?:Tj|'|")/.test(after)) {
            blockParts.push(decodePdfHex(block.slice(i + 1, end)))
          }
          i = end + 1
          continue
        }
      }
      if (ch === '[') {
        let j = i + 1
        let arrText = ''
        while (j < block.length && block[j] !== ']') {
          if (block[j] === '(') {
            let depth = 1
            let k = j + 1
            let lit = ''
            while (k < block.length && depth > 0) {
              const c = block[k]!
              if (c === '\\' && k + 1 < block.length) {
                lit += c + block[k + 1]!
                k += 2
                continue
              }
              if (c === '(') depth++
              else if (c === ')') {
                depth--
                if (depth === 0) {
                  k++
                  break
                }
              }
              lit += c
              k++
            }
            arrText += unescapePdfLiteral(lit)
            j = k
            continue
          }
          if (block[j] === '<' && block[j + 1] !== '<') {
            const end = block.indexOf('>', j + 1)
            if (end !== -1) {
              arrText += decodePdfHex(block.slice(j + 1, end))
              j = end + 1
              continue
            }
          }
          j++
        }
        const after = block.slice(j + 1, j + 12)
        if (/^\s*TJ\b/.test(after) && arrText.length > 0) {
          blockParts.push(arrText)
        }
        i = j + 1
        continue
      }
      i++
    }
    const joined = blockParts.join(' ').replaceAll(/\s+/g, ' ').trim()
    if (joined) chunks.push(joined)
  }
  return chunks.join('\n')
}

/**
 * Pure-Node PDF text extractor for uncompressed and `/FlateDecode` PDF streams.
 * @param pdfBuf - Raw PDF file bytes.
 * @returns Extracted text across streams, or empty string if scanned/unreadable.
 */
export function extractTextFromPdfBuffer(pdfBuf: Buffer): string {
  const raw = pdfBuf.toString('latin1')
  const texts: string[] = []
  let searchFrom = 0

  while (true) {
    const streamIdx = raw.indexOf('stream', searchFrom)
    if (streamIdx === -1) break
    let dataStart = streamIdx + 'stream'.length
    if (raw[dataStart] === '\r' && raw[dataStart + 1] === '\n') dataStart += 2
    else if (raw[dataStart] === '\n' || raw[dataStart] === '\r') dataStart += 1
    else {
      searchFrom = dataStart
      continue
    }

    const endIdx = raw.indexOf('endstream', dataStart)
    if (endIdx === -1) break

    const headerSlice = raw.slice(Math.max(0, streamIdx - 400), streamIdx)
    const isFlate = /\/FlateDecode\b/.test(headerSlice)
    let streamBytes = pdfBuf.subarray(dataStart, endIdx)
    // Trim trailing CRLF/LF before endstream
    if (streamBytes.length >= 2 && streamBytes[streamBytes.length - 2] === 0x0d && streamBytes[streamBytes.length - 1] === 0x0a) {
      streamBytes = streamBytes.subarray(0, streamBytes.length - 2)
    } else if (streamBytes.length >= 1 && (streamBytes[streamBytes.length - 1] === 0x0a || streamBytes[streamBytes.length - 1] === 0x0d)) {
      streamBytes = streamBytes.subarray(0, streamBytes.length - 1)
    }

    let decoded = ''
    if (isFlate) {
      try {
        decoded = inflateSync(streamBytes).toString('latin1')
      } catch {
        try {
          decoded = inflateRawSync(streamBytes).toString('latin1')
        } catch {
          decoded = ''
        }
      }
    } else {
      decoded = streamBytes.toString('latin1')
    }

    if (decoded.includes('BT') && (decoded.includes('Tj') || decoded.includes('TJ'))) {
      const extracted = extractTextFromPdfContentStream(decoded)
      if (extracted.trim().length > 0) {
        texts.push(extracted)
      }
    }
    searchFrom = endIdx + 'endstream'.length
  }

  return texts.join('\n\n')
}

function parsePageRange(pagesSpec: string | undefined, totalPages: number): number[] {
  if (!pagesSpec || !pagesSpec.trim()) {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }
  const selected = new Set<number>()
  for (const part of pagesSpec.split(',')) {
    const trimmed = part.trim()
    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(trimmed)
    if (rangeMatch) {
      const start = Math.max(1, Number.parseInt(rangeMatch[1]!, 10))
      const end = Math.min(totalPages, Number.parseInt(rangeMatch[2]!, 10))
      for (let p = start; p <= end; p++) selected.add(p)
    } else if (/^\d+$/.test(trimmed)) {
      const p = Number.parseInt(trimmed, 10)
      if (p >= 1 && p <= totalPages) selected.add(p)
    }
  }
  return [...selected].sort((a, b) => a - b)
}

export async function extractPdfWithMacOsVision(pdfPath: string, pagesSpec?: string): Promise<{ text: string; pages: number; method: string } | undefined> {
  if (process.platform !== 'darwin') return undefined
  const swiftScript = `
import Foundation
import PDFKit
import Vision
import AppKit

let args = CommandLine.arguments
guard args.count >= 2 else { exit(1) }
let url = URL(fileURLWithPath: args[1])
guard let doc = PDFDocument(url: url) else { exit(2) }
let totalPages = doc.pageCount
let spec = args.count >= 3 ? args[2] : ""

var targetPages: [Int] = []
if spec.isEmpty {
  targetPages = Array(1...max(1, totalPages))
} else {
  for part in spec.split(separator: ",") {
    let s = part.trimmingCharacters(in: .whitespaces)
    if s.contains("-") {
      let bounds = s.split(separator: "-").compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }
      if bounds.count == 2 {
        for p in max(1, bounds[0])...min(totalPages, bounds[1]) { targetPages.append(p) }
      }
    } else if let p = Int(s), p >= 1 && p <= totalPages {
      targetPages.append(p)
    }
  }
}
if totalPages == 0 { targetPages = [] }

var outputParts: [String] = []
var usedOcr = false

for pNum in targetPages {
  guard let page = doc.page(at: pNum - 1) else { continue }
  let embedded = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
  if embedded.count >= 25 {
    outputParts.append("--- Page \\(pNum) of \\(totalPages) ---\\n\\(embedded)")
    continue
  }
  usedOcr = true
  let bounds = page.bounds(for: .mediaBox)
  let scale: CGFloat = 2.0
  let width = max(1, Int(bounds.width * scale))
  let height = max(1, Int(bounds.height * scale))
  guard let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: width,
    pixelsHigh: height,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  ) else { continue }
  NSGraphicsContext.saveGraphicsState()
  if let ctx = NSGraphicsContext(bitmapImageRep: rep) {
    NSGraphicsContext.current = ctx
    let cg = ctx.cgContext
    cg.setFillColor(NSColor.white.cgColor)
    cg.fill(CGRect(x: 0, y: 0, width: width, height: height))
    cg.scaleBy(x: scale, y: scale)
    page.draw(with: .mediaBox, to: cg)
  }
  NSGraphicsContext.restoreGraphicsState()

  guard let cgImage = rep.cgImage else { continue }
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
  try? handler.perform([request])
  let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
  let ocrText = lines.joined(separator: "\\n")
  outputParts.append("--- Page \\(pNum) of \\(totalPages) (OCR) ---\\n\\(ocrText)")
}

let result: [String: Any] = [
  "pages": totalPages,
  "method": usedOcr ? "macos-pdfkit-vision-ocr" : "macos-pdfkit",
  "text": outputParts.joined(separator: "\\n\\n")
]
if let data = try? JSONSerialization.data(withJSONObject: result),
   let str = String(data: data, encoding: .utf8) {
  print(str)
}
`
  try {
    const args = [pdfPath]
    if (pagesSpec) args.push(pagesSpec)
    const stdout = await runSwiftScript(swiftScript, args, 60_000)
    const parsed = JSON.parse(stdout.trim()) as { pages: number; method: string; text: string }
    return parsed
  } catch {
    return undefined
  }
}

async function ocrImageWithMacOsVision(imagePath: string): Promise<string | undefined> {
  if (process.platform !== 'darwin') return undefined
  const swiftScript = `
import Foundation
import Vision
import AppKit

let args = CommandLine.arguments
guard args.count >= 2 else { exit(1) }
guard let nsImage = NSImage(contentsOfFile: args[1]),
      let cgImage = nsImage.cgImage(forProposedRect: nil, context: nil, hints: nil) else { exit(2) }
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true
let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
try? handler.perform([request])
let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
print(lines.joined(separator: "\\n"))
`
  try {
    const stdout = await runSwiftScript(swiftScript, [imagePath], 30_000)
    const text = stdout.trim()
    return text.length > 0 ? text : undefined
  } catch {
    return undefined
  }
}

/**
 * Extract readable text from a `.docx` ZIP buffer.
 * @param buf - Raw DOCX bytes.
 * @returns Plain text with paragraphs and table rows separated cleanly.
 */
export function extractTextFromDocxBuffer(buf: Buffer): string {
  const entries = extractZipEntries(buf)
  const docParts = entries
    .filter(e => /^word\/(document|header\d*|footer\d*)\.xml$/.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name))

  const sections: string[] = []
  for (const part of docParts) {
    const xml = part.data.toString('utf8')
    const paragraphs: string[] = []
    const pMatches = xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)
    for (const m of pMatches) {
      const inner = m[1] ?? ''
      const runs: string[] = []
      for (const tMatch of inner.matchAll(/<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g)) {
        runs.push(decodeXmlEntities(tMatch[1] ?? ''))
      }
      const line = runs.join('').trim()
      if (line) paragraphs.push(line)
    }
    if (paragraphs.length > 0) {
      sections.push(paragraphs.join('\n'))
    }
  }
  return sections.join('\n\n')
}

function colRefToIndex(ref: string): number {
  const letters = ref.replaceAll(/[^A-Z]/gi, '').toUpperCase()
  let idx = 0
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64)
  }
  return Math.max(0, idx - 1)
}

/**
 * Extract readable spreadsheet data from an `.xlsx` ZIP buffer.
 * @param buf - Raw XLSX bytes.
 * @returns Markdown/tabbed representation of all sheets.
 */
export function extractTextFromXlsxBuffer(buf: Buffer): string {
  const entries = extractZipEntries(buf)
  const sharedEntry = entries.find(e => e.name === 'xl/sharedStrings.xml')
  const sharedStrings: string[] = []
  if (sharedEntry) {
    const xml = sharedEntry.data.toString('utf8')
    for (const si of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      const parts: string[] = []
      for (const t of (si[1] ?? '').matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)) {
        parts.push(decodeXmlEntities(t[1] ?? ''))
      }
      sharedStrings.push(parts.join(''))
    }
  }

  const sheetNames: string[] = []
  const wbEntry = entries.find(e => e.name === 'xl/workbook.xml')
  if (wbEntry) {
    const wbXml = wbEntry.data.toString('utf8')
    for (const s of wbXml.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)) {
      sheetNames.push(decodeXmlEntities(s[1] ?? ''))
    }
  }

  const sheetEntries = entries
    .filter(e => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name))
    .sort((a, b) => {
      const na = Number.parseInt(/sheet(\d+)\.xml$/.exec(a.name)?.[1] ?? '0', 10)
      const nb = Number.parseInt(/sheet(\d+)\.xml$/.exec(b.name)?.[1] ?? '0', 10)
      return na - nb
    })

  const out: string[] = []
  for (const [idx, sheet] of sheetEntries.entries()) {
    const xml = sheet.data.toString('utf8')
    const title = sheetNames[idx] ?? `Sheet ${idx + 1}`
    const rowsOut: string[] = [`## ${title}`]
    for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = []
      for (const cellMatch of (rowMatch[1] ?? '').matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cellMatch[1] ?? ''
        const body = cellMatch[2] ?? ''
        const refMatch = /\br="([A-Z]+\d+)"/.exec(attrs)
        const colIdx = refMatch ? colRefToIndex(refMatch[1]!) : cells.length
        const typeMatch = /\bt="([^"]*)"/.exec(attrs)
        const cellType = typeMatch?.[1] ?? ''

        let val = ''
        if (cellType === 'inlineStr') {
          const tMatch = /<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/.exec(body)
          val = decodeXmlEntities(tMatch?.[1] ?? '')
        } else {
          const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body)
          const rawVal = vMatch?.[1] ?? ''
          if (cellType === 's') {
            const sIdx = Number.parseInt(rawVal, 10)
            val = sharedStrings[sIdx] ?? rawVal
          } else {
            val = decodeXmlEntities(rawVal)
          }
        }
        while (cells.length < colIdx) cells.push('')
        cells[colIdx] = val.replaceAll(/\r?\n/g, ' ')
      }
      if (cells.some(c => c.length > 0)) {
        rowsOut.push(cells.join('\t'))
      }
    }
    out.push(rowsOut.join('\n'))
  }
  return out.join('\n\n')
}

/**
 * Extract readable slide text from a `.pptx` ZIP buffer.
 * @param buf - Raw PPTX bytes.
 * @returns Slide-by-slide extracted text.
 */
export function extractTextFromPptxBuffer(buf: Buffer): string {
  const entries = extractZipEntries(buf)
  const slideEntries = entries
    .filter(e => /^ppt\/slides\/slide\d+\.xml$/.test(e.name))
    .sort((a, b) => {
      const na = Number.parseInt(/slide(\d+)\.xml$/.exec(a.name)?.[1] ?? '0', 10)
      const nb = Number.parseInt(/slide(\d+)\.xml$/.exec(b.name)?.[1] ?? '0', 10)
      return na - nb
    })

  const out: string[] = []
  for (const [idx, slide] of slideEntries.entries()) {
    const xml = slide.data.toString('utf8')
    const lines: string[] = []
    for (const pMatch of xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)) {
      const runs: string[] = []
      for (const tMatch of (pMatch[1] ?? '').matchAll(/<a:t(?:\s+[^>]*)?>([\s\S]*?)<\/a:t>/g)) {
        runs.push(decodeXmlEntities(tMatch[1] ?? ''))
      }
      const line = runs.join('').trim()
      if (line) lines.push(line)
    }
    out.push(`--- Slide ${idx + 1} ---\n${lines.join('\n')}`)
  }
  return out.join('\n\n')
}

function truncateText(text: string, maxChars: number): { text: string; truncated: boolean; totalChars: number } {
  const totalChars = text.length
  if (totalChars <= maxChars) return { text, truncated: false, totalChars }
  return {
    text: `${text.slice(0, maxChars)}\n\n...[truncated; ${totalChars - maxChars} more characters available]`,
    truncated: true,
    totalChars,
  }
}

async function analyzeImageWithCloudflare(
  imagePath: string,
  prompt: string,
  signal: AbortSignal,
): Promise<{ analysis: string; model: string } | undefined> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim()
  if (!accountId || !apiToken) return undefined

  let ext = extname(imagePath).toLowerCase()
  let bytes: Buffer
  let tempDir: string | undefined

  try {
    if ((ext === '.bmp' || ext === '.tif' || ext === '.tiff' || ext === '.heic') && process.platform === 'darwin') {
      tempDir = await mkdtemp(join(tmpdir(), 'harpy-img-'))
      const pngPath = join(tempDir, 'converted.png')
      await execFileAsync('/usr/bin/sips', ['-s', 'format', 'png', imagePath, '--out', pngPath])
      bytes = await readFile(pngPath)
      ext = '.png'
    } else {
      bytes = await readFile(imagePath)
    }

    const mime = ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg'
      : ext === '.webp'
        ? 'image/webp'
        : ext === '.gif'
          ? 'image/gif'
          : 'image/png'

    const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`
    const model = process.env.CLOUDFLARE_MODEL?.trim() || DEFAULT_VISION_MODEL
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1/chat/completions`

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
      signal,
    })

    if (!res.ok) return undefined
    const json = await res.json() as { choices?: Array<{ message?: { content?: string } }> }
    const content = json.choices?.[0]?.message?.content?.trim()
    if (!content) return undefined
    return { analysis: content, model }
  } catch {
    return undefined
  } finally {
    if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * Registers `read_document` and `analyze_image` tools plus system-prompt guidance.
 * @param ctx - Cordis plugin context.
 */
export function registerDocRead(ctx: Context): void {
  const systemPrompt = ctx.get('systemPrompt')
  if (systemPrompt) {
    systemPrompt.section({
      name: 'tool:read-documents',
      order: systemPrompt.getSectionOrder('TOOL_GOAL') + 3,
      text: [
        '## Reading & Scanning PDFs, Office Documents, and Images',
        'Whenever the user attaches, references, or asks to read, scan, OCR, or analyze a document or image:',
        '- **PDF / DOCX / XLSX / PPTX / CSV**: ALWAYS call `read_document` with `path` (and optional `pages` like `"1-5"`). NEVER call `read` on `.pdf`/`.docx`/`.xlsx`/`.pptx` (it fails on binary files) and NEVER run `python3` / `pip` / `venv` to parse documents.',
        '- **Images (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`)**: Call `analyze_image` with `path` and your analysis/OCR `prompt` when inspecting an image file on disk.',
      ].join('\n'),
      retirement: 'Document and image reading tools are no longer available.',
    })
  }

  const tools = ctx.get('tools')
  if (!tools) return

  const wd = ctx.get('workingDirectory')
  type AgentArg = Parameters<NonNullable<typeof wd>['ensure']>[0]
  const resolveInputPath = async (agent: AgentArg | undefined, signal: AbortSignal, rawPath: string): Promise<string> => {
    if (isAbsolute(rawPath)) return rawPath
    const base = wd && agent
      ? await wd.ensure(agent, signal).catch(() => process.cwd())
      : (wd?.defaultDirectory ?? process.cwd())
    return resolve(base, rawPath)
  }

  tools.register(defineTool({
    name: 'read_document',
    description: 'Read, extract text, and OCR (for scanned pages) from PDF, DOCX, XLSX, PPTX, CSV, and text files.',
    parameters: {
      path: { type: 'string', required: true, description: 'Absolute or workspace-relative path to the document.' },
      pages: { type: 'string', description: 'Optional PDF page range, e.g. "1-5" or "1,3".' },
      maxChars: { type: 'number', description: 'Maximum characters to return (defaults to 60000).' },
    },
    output: OBJECT_OUTPUT,
    async execute(args, exec) {
      const targetPath = await resolveInputPath(exec.agent, exec.signal, args.path)
      const info = await stat(targetPath)
      const maxChars = typeof args.maxChars === 'number' && args.maxChars > 0 ? args.maxChars : DEFAULT_MAX_CHARS
      const ext = extname(targetPath).toLowerCase()

      if (ext === '.pdf') {
        const buf = await readFile(targetPath)
        let text = extractTextFromPdfBuffer(buf)
        let method = 'node-pdf-stream'
        let pages: number | undefined

        const meaningfulChars = text.replaceAll(/[^a-zA-Z0-9]/g, '').length
        if (meaningfulChars < 40 || args.pages) {
          const macResult = await extractPdfWithMacOsVision(targetPath, args.pages)
          if (macResult && macResult.text.trim().length > 0) {
            text = macResult.text
            method = macResult.method
            pages = macResult.pages
          }
        } else if (args.pages) {
          const pageChunks = text.split(/\n{2,}/)
          const selected = parsePageRange(args.pages, pageChunks.length)
          text = selected.map(p => pageChunks[p - 1] ?? '').join('\n\n')
        }

        if (!text.trim()) {
          return {
            path: targetPath,
            format: 'pdf',
            bytes: info.size,
            method,
            text: '',
            warning: 'No extractable text found in PDF. If this is a scanned PDF on non-macOS, render pages or use analyze_image.',
          }
        }
        const out = truncateText(text, maxChars)
        return {
          path: targetPath,
          format: 'pdf',
          bytes: info.size,
          ...(pages !== undefined ? { pages } : {}),
          method,
          ...out,
        }
      }

      if (ext === '.docx') {
        const buf = await readFile(targetPath)
        const text = extractTextFromDocxBuffer(buf)
        const out = truncateText(text, maxChars)
        return { path: targetPath, format: 'docx', bytes: info.size, ...out }
      }

      if (ext === '.xlsx') {
        const buf = await readFile(targetPath)
        const text = extractTextFromXlsxBuffer(buf)
        const out = truncateText(text, maxChars)
        return { path: targetPath, format: 'xlsx', bytes: info.size, ...out }
      }

      if (ext === '.pptx') {
        const buf = await readFile(targetPath)
        const text = extractTextFromPptxBuffer(buf)
        const out = truncateText(text, maxChars)
        return { path: targetPath, format: 'pptx', bytes: info.size, ...out }
      }

      const rawText = await readFile(targetPath, 'utf8')
      const out = truncateText(rawText, maxChars)
      return { path: targetPath, format: ext.slice(1) || 'text', bytes: info.size, ...out }
    },
  }))

  tools.register(defineTool({
    name: 'analyze_image',
    description: 'Scan, OCR, and visually analyze an image file (.png, .jpg, .jpeg, .webp, .gif, .bmp, .tiff) using vision AI and local OCR.',
    parameters: {
      path: { type: 'string', required: true, description: 'Absolute or workspace-relative path to the image file.' },
      prompt: { type: 'string', description: 'Question or instructions for analyzing the image (defaults to full OCR + visual description).' },
    },
    output: OBJECT_OUTPUT,
    async execute(args, exec) {
      const targetPath = await resolveInputPath(exec.agent, exec.signal, args.path)
      const info = await stat(targetPath)
      const prompt = args.prompt?.trim()
        || 'Extract all text (OCR) accurately and describe the contents, structure, tables, diagrams, and key details of this image.'

      const visionResult = await analyzeImageWithCloudflare(targetPath, prompt, exec.signal)
      if (visionResult) {
        return {
          path: targetPath,
          bytes: info.size,
          method: 'cloudflare-vision',
          model: visionResult.model,
          analysis: visionResult.analysis,
        }
      }

      const ocrText = await ocrImageWithMacOsVision(targetPath)
      if (ocrText) {
        return {
          path: targetPath,
          bytes: info.size,
          method: 'macos-vision-ocr',
          analysis: ocrText,
        }
      }

      return {
        path: targetPath,
        bytes: info.size,
        method: 'unavailable',
        error: 'Unable to analyze image: Cloudflare Vision credentials are not configured and local Vision OCR is unavailable.',
      }
    },
  }))
}
