/**
 * Zero-dependency document generators (`create_pdf`, `create_docx`, `create_sheet`,
 * `create_slides`, `create_canvas`) and system-prompt guidance so Harpy AI can
 * generate real PDF, Word, Excel, PowerPoint, and interactive Canvas files.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, extname, relative, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import { buildZip, escapeXml, type ZipEntry } from './zip.ts'

const OBJECT_OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
} as const

function slugify(text: string, fallback: string): string {
  const slug = text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, 48)
  return slug || fallback
}

async function resolveOutputPath(
  outputDir: string,
  filename: string | undefined,
  title: string,
  defaultExt: string,
  fallbackBase: string,
): Promise<{ path: string; absolutePath: string }> {
  const raw = filename?.trim()
  let target: string
  if (raw) {
    const hasExt = extname(raw).toLowerCase() === defaultExt
    const normalized = hasExt ? raw : `${raw}${defaultExt}`
    target = normalized.includes('/') || normalized.includes('\\')
      ? resolve(outputDir, normalized)
      : resolve(outputDir, 'generated-documents', normalized)
  } else {
    const base = `${slugify(title, fallbackBase)}-${Date.now()}${defaultExt}`
    target = resolve(outputDir, 'generated-documents', base)
  }
  await mkdir(dirname(target), { recursive: true })
  const rel = relative(outputDir, target) || target
  return { path: rel, absolutePath: target }
}

// ---------------------------------------------------------------------------
// 1. Pure PDF 1.4 Generator
// ---------------------------------------------------------------------------

function sanitizePdfText(text: string): string {
  return text
    .replaceAll('\u2018', "'")
    .replaceAll('\u2019', "'")
    .replaceAll('\u201C', '"')
    .replaceAll('\u201D', '"')
    .replaceAll('\u2013', '-')
    .replaceAll('\u2014', '--')
    .replaceAll('\u2022', '*')
    .replaceAll('\u2026', '...')
    .replaceAll(/[^\x20-\x7E]/g, ' ')
}

function escapePdfString(text: string): string {
  return sanitizePdfText(text)
    .replaceAll('\\', '\\\\')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)')
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = sanitizePdfText(text).trim()
  if (!clean) return ['']
  const words = clean.split(/\s+/)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    if (!current) {
      current = word
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`
    } else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines
}

function stripInlineMarkdown(text: string): string {
  return text
    .replaceAll(/\*\*(.+?)\*\*/g, '$1')
    .replaceAll(/__(.+?)__/g, '$1')
    .replaceAll(/`(.+?)`/g, '$1')
}

interface PdfLine {
  text: string
  font: 'F1' | 'F2' | 'F3'
  size: number
  leading: number
  indent: number
  color?: string
  ruleBefore?: boolean
  spaceBefore?: number
}

function buildPdfLines(title: string, subtitle: string | undefined, content: string): PdfLine[] {
  const lines: PdfLine[] = []
  for (const wrapped of wrapText(title, 52)) {
    lines.push({ text: wrapped, font: 'F2', size: 20, leading: 26, indent: 0, color: '0.10 0.14 0.22' })
  }
  if (subtitle?.trim()) {
    for (const wrapped of wrapText(subtitle, 74)) {
      lines.push({ text: wrapped, font: 'F1', size: 11, leading: 16, indent: 0, color: '0.38 0.43 0.52' })
    }
  }
  lines.push({ text: '', font: 'F1', size: 10, leading: 10, indent: 0, ruleBefore: true, spaceBefore: 6 })

  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      lines.push({ text: '', font: 'F1', size: 10, leading: 10, indent: 0 })
      continue
    }
    if (/^---+$/.test(trimmed)) {
      lines.push({ text: '', font: 'F1', size: 10, leading: 10, indent: 0, ruleBefore: true, spaceBefore: 6 })
      continue
    }
    if (trimmed.startsWith('### ')) {
      const heading = stripInlineMarkdown(trimmed.slice(4))
      for (const [idx, w] of wrapText(heading, 68).entries()) {
        lines.push({
          text: w,
          font: 'F2',
          size: 12,
          leading: 17,
          indent: 0,
          color: '0.14 0.18 0.27',
          spaceBefore: idx === 0 ? 6 : 0,
        })
      }
      continue
    }
    if (trimmed.startsWith('## ')) {
      const heading = stripInlineMarkdown(trimmed.slice(3))
      for (const [idx, w] of wrapText(heading, 60).entries()) {
        lines.push({
          text: w,
          font: 'F2',
          size: 14,
          leading: 20,
          indent: 0,
          color: '0.11 0.16 0.26',
          spaceBefore: idx === 0 ? 8 : 0,
        })
      }
      continue
    }
    if (trimmed.startsWith('# ')) {
      const heading = stripInlineMarkdown(trimmed.slice(2))
      for (const [idx, w] of wrapText(heading, 54).entries()) {
        lines.push({
          text: w,
          font: 'F2',
          size: 16,
          leading: 22,
          indent: 0,
          color: '0.09 0.13 0.22',
          spaceBefore: idx === 0 ? 10 : 0,
        })
      }
      continue
    }
    if (/^[-*]\s+/.test(trimmed)) {
      const body = stripInlineMarkdown(trimmed.replace(/^[-*]\s+/, ''))
      const wrapped = wrapText(body, 76)
      for (const [idx, w] of wrapped.entries()) {
        lines.push({
          text: idx === 0 ? `*  ${w}` : `   ${w}`,
          font: 'F1',
          size: 10.5,
          leading: 15.5,
          indent: 14,
          color: '0.16 0.18 0.22',
        })
      }
      continue
    }
    const numMatch = /^(\d+\.)\s+(.*)$/.exec(trimmed)
    if (numMatch) {
      const prefix = numMatch[1] ?? '1.'
      const body = stripInlineMarkdown(numMatch[2] ?? '')
      const wrapped = wrapText(body, 74)
      for (const [idx, w] of wrapped.entries()) {
        lines.push({
          text: idx === 0 ? `${prefix} ${w}` : `${' '.repeat(prefix.length + 1)}${w}`,
          font: 'F1',
          size: 10.5,
          leading: 15.5,
          indent: 14,
          color: '0.16 0.18 0.22',
        })
      }
      continue
    }
    const body = stripInlineMarkdown(trimmed)
    for (const w of wrapText(body, 82)) {
      lines.push({ text: w, font: 'F1', size: 10.5, leading: 15.5, indent: 0, color: '0.16 0.18 0.22' })
    }
  }
  return lines
}

function generatePdfBuffer(title: string, subtitle: string | undefined, content: string): Buffer {
  const pageWidth = 595.28
  const pageHeight = 841.89
  const marginX = 54
  const topY = 786
  const bottomY = 58

  const allLines = buildPdfLines(title, subtitle, content)
  const pages: string[][] = []
  let currentOps: string[] = []
  let y = topY

  const pushPage = () => {
    pages.push(currentOps)
    currentOps = []
    y = topY
  }

  for (const line of allLines) {
    const needed = (line.spaceBefore ?? 0) + line.leading
    if (y - needed < bottomY && currentOps.length > 0) {
      pushPage()
    }
    y -= line.spaceBefore ?? 0
    if (line.ruleBefore) {
      currentOps.push(`0.82 0.85 0.90 RG 0.8 w ${marginX} ${y.toFixed(2)} m ${(pageWidth - marginX).toFixed(2)} ${y.toFixed(2)} l S`)
    }
    if (line.text) {
      const color = line.color ?? '0.15 0.15 0.15'
      const x = marginX + line.indent
      currentOps.push(`BT /${line.font} ${line.size} Tf ${color} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${escapePdfString(line.text)}) Tj ET`)
    }
    y -= line.leading
  }
  if (currentOps.length > 0 || pages.length === 0) {
    pages.push(currentOps)
  }

  const totalPages = pages.length
  const pageStreams = pages.map((ops, index) => {
    const footerTitle = escapePdfString(sanitizePdfText(title).slice(0, 60))
    const footerPage = `Page ${index + 1} of ${totalPages}`
    const footer = [
      `0.88 0.90 0.94 RG 0.6 w ${marginX} 42 m ${(pageWidth - marginX).toFixed(2)} 42 l S`,
      `BT /F1 8.5 Tf 0.45 0.49 0.56 rg 1 0 0 1 ${marginX} 28 Tm (${footerTitle}) Tj ET`,
      `BT /F1 8.5 Tf 0.45 0.49 0.56 rg 1 0 0 1 ${(pageWidth - marginX - 55).toFixed(2)} 28 Tm (${footerPage}) Tj ET`,
    ]
    return [...ops, ...footer].join('\n')
  })

  // PDF Objects:
  // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold, 5: F3 Courier
  // Then for each page i: (6 + i*2) Page, (7 + i*2) Content stream
  const objects: string[] = []
  const pageRefs: string[] = []
  for (let i = 0; i < pageStreams.length; i++) {
    pageRefs.push(`${6 + i * 2} 0 R`)
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj')
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pageStreams.length} >>\nendobj`)
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj')
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj')
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\nendobj')

  for (let i = 0; i < pageStreams.length; i++) {
    const pageObjId = 6 + i * 2
    const streamObjId = 7 + i * 2
    const stream = pageStreams[i] ?? ''
    const streamLen = Buffer.byteLength(stream, 'utf8')
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${streamObjId} 0 R >>\nendobj`,
    )
    objects.push(
      `${streamObjId} 0 obj\n<< /Length ${streamLen} >>\nstream\n${stream}\nendstream\nendobj`,
    )
  }

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = [0]
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'))
    pdf += `${obj}\n`
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf, 'utf8')
}

// ---------------------------------------------------------------------------
// 2. Pure DOCX Generator
// ---------------------------------------------------------------------------

function buildDocxParagraphs(content: string): string {
  const parts: string[] = []
  const lines = content.split(/\r?\n/)
  let i = 0

  while (i < lines.length) {
    const trimmed = (lines[i] ?? '').trim()
    if (!trimmed) {
      i++
      continue
    }

    // Markdown table support
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const tableRows: string[][] = []
      while (i < lines.length) {
        const rowLine = (lines[i] ?? '').trim()
        if (!rowLine.startsWith('|')) break
        if (!/^\|[\s:-]+\|/.test(rowLine)) {
          const cells = rowLine.slice(1, -1).split('|').map(c => c.trim())
          tableRows.push(cells)
        }
        i++
      }
      if (tableRows.length > 0) {
        const xmlRows = tableRows.map((row, rowIdx) => {
          const cellsXml = row.map((cell) => {
            const fill = rowIdx === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="1F2937"/>' : ''
            const rPr = rowIdx === 0 ? '<w:rPr><w:b/><w:color w:val="FFFFFF"/></w:rPr>' : ''
            return `<w:tc><w:tcPr>${fill}</w:tcPr><w:p><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(stripInlineMarkdown(cell))}</w:t></w:r></w:p></w:tc>`
          }).join('')
          return `<w:tr>${cellsXml}</w:tr>`
        }).join('')
        parts.push(`<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="D1D5DB"/><w:bottom w:val="single" w:sz="4" w:color="D1D5DB"/><w:insideH w:val="single" w:sz="4" w:color="E5E7EB"/><w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr>${xmlRows}</w:tbl>`)
      }
      continue
    }

    if (trimmed.startsWith('### ')) {
      parts.push(`<w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(stripInlineMarkdown(trimmed.slice(4)))}</w:t></w:r></w:p>`)
    } else if (trimmed.startsWith('## ')) {
      parts.push(`<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(stripInlineMarkdown(trimmed.slice(3)))}</w:t></w:r></w:p>`)
    } else if (trimmed.startsWith('# ')) {
      parts.push(`<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(stripInlineMarkdown(trimmed.slice(2)))}</w:t></w:r></w:p>`)
    } else if (/^[-*]\s+/.test(trimmed)) {
      const text = stripInlineMarkdown(trimmed.replace(/^[-*]\s+/, ''))
      parts.push(`<w:p><w:pPr><w:ind w:left="360"/></w:pPr><w:r><w:t xml:space="preserve">•  ${escapeXml(text)}</w:t></w:r></w:p>`)
    } else if (/^---+$/.test(trimmed)) {
      parts.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D1D5DB"/></w:pBdr></w:pPr></w:p>')
    } else {
      parts.push(`<w:p><w:r><w:t xml:space="preserve">${escapeXml(stripInlineMarkdown(trimmed))}</w:t></w:r></w:p>`)
    }
    i++
  }

  return parts.join('')
}

function generateDocxBuffer(title: string, subtitle: string | undefined, content: string): Buffer {
  const titleXml = `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(title)}</w:t></w:r></w:p>`
  const subtitleXml = subtitle?.trim()
    ? `<w:p><w:pPr><w:pStyle w:val="Subtitle"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(subtitle.trim())}</w:t></w:r></w:p>`
    : ''
  const bodyXml = buildDocxParagraphs(content)

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${titleXml}
    ${subtitleXml}
    ${bodyXml}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:color w:val="1F2937"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/><w:color w:val="111827"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:sz w:val="24"/><w:color w:val="6B7280"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="111827"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:color w:val="1F2937"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:spacing w:before="160" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/><w:color w:val="374151"/></w:rPr></w:style>
</w:styles>`

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`

  const wordRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`

  return buildZip([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: relsXml },
    { name: 'word/_rels/document.xml.rels', data: wordRelsXml },
    { name: 'word/styles.xml', data: stylesXml },
    { name: 'word/document.xml', data: documentXml },
  ])
}

// ---------------------------------------------------------------------------
// 3. Pure XLSX / CSV Sheet Generator
// ---------------------------------------------------------------------------

export interface SheetInput {
  name: string
  headers: string[]
  rows: Array<Array<string | number | boolean | null>>
}

function columnLetter(index: number): string {
  let n = index + 1
  let result = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    result = String.fromCharCode(65 + rem) + result
    n = Math.floor((n - 1) / 26)
  }
  return result
}

function encodeXlsxCell(ref: string, value: string | number | boolean | null, isHeader: boolean): string {
  const styleAttr = isHeader ? ' s="1"' : ''
  if (value === null || value === undefined) {
    return `<c r="${ref}"${styleAttr}/>`
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"${styleAttr}><v>${value}</v></c>`
  }
  if (typeof value === 'boolean') {
    return `<c r="${ref}" t="b"${styleAttr}><v>${value ? 1 : 0}</v></c>`
  }
  const str = String(value)
  if (!isHeader && str.startsWith('=') && str.length > 1) {
    return `<c r="${ref}"${styleAttr}><f>${escapeXml(str.slice(1))}</f></c>`
  }
  return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escapeXml(str)}</t></is></c>`
}

function generateXlsxBuffer(sheets: SheetInput[]): Buffer {
  const normalizedSheets = sheets.map((s, idx) => ({
    name: (s.name?.trim() || `Sheet${idx + 1}`).replaceAll(/[\\/?*[\]:]/g, '').slice(0, 31) || `Sheet${idx + 1}`,
    headers: s.headers ?? [],
    rows: s.rows ?? [],
  }))

  const entries: ZipEntry[] = []
  const sheetOverrides: string[] = []
  const workbookSheets: string[] = []
  const workbookRels: string[] = []

  normalizedSheets.forEach((sheet, idx) => {
    const sheetNum = idx + 1
    const allRows: Array<Array<string | number | boolean | null>> = sheet.headers.length > 0
      ? [sheet.headers, ...sheet.rows]
      : sheet.rows
    const colWidths = new Map<number, number>()
    for (const row of allRows) {
      row.forEach((cell, cIdx) => {
        const len = String(cell ?? '').length + 4
        const prev = colWidths.get(cIdx) ?? 12
        if (len > prev) colWidths.set(cIdx, Math.min(len, 48))
      })
    }
    const colsXml = colWidths.size > 0
      ? `<cols>${Array.from(colWidths.entries()).map(([cIdx, width]) => `<col min="${cIdx + 1}" max="${cIdx + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>`
      : ''

    const rowsXml = allRows.map((row, rIdx) => {
      const rowNum = rIdx + 1
      const isHeader = sheet.headers.length > 0 && rIdx === 0
      const cellsXml = row.map((cell, cIdx) => encodeXlsxCell(`${columnLetter(cIdx)}${rowNum}`, cell, isHeader)).join('')
      return `<row r="${rowNum}">${cellsXml}</row>`
    }).join('')

    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`

    entries.push({ name: `xl/worksheets/sheet${sheetNum}.xml`, data: sheetXml })
    sheetOverrides.push(`<Override PartName="/xl/worksheets/sheet${sheetNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    workbookSheets.push(`<sheet name="${escapeXml(sheet.name)}" sheetId="${sheetNum}" r:id="rId${sheetNum}"/>`)
    workbookRels.push(`<Relationship Id="rId${sheetNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetNum}.xml"/>`)
  })

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1F2937"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${workbookSheets.join('')}</sheets>
</workbook>`

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${workbookRels.join('')}
  <Relationship Id="rId${normalizedSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheetOverrides.join('')}
</Types>`

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`

  entries.push(
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: relsXml },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRelsXml },
    { name: 'xl/styles.xml', data: stylesXml },
    { name: 'xl/workbook.xml', data: workbookXml },
  )
  return buildZip(entries)
}

function generateCsv(sheet: SheetInput): string {
  const escapeCsv = (val: string | number | boolean | null): string => {
    const s = val === null || val === undefined ? '' : String(val)
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  const allRows = sheet.headers.length > 0 ? [sheet.headers, ...sheet.rows] : sheet.rows
  return `${allRows.map(row => row.map(escapeCsv).join(',')).join('\n')}\n`
}

// ---------------------------------------------------------------------------
// 4. Pure PPTX Slides Generator
// ---------------------------------------------------------------------------

export interface SlideInput {
  title: string
  subtitle?: string | undefined
  bullets?: string[] | undefined
  notes?: string | undefined
}

function generatePptxBuffer(
  deckTitle: string,
  deckSubtitle: string | undefined,
  slides: SlideInput[],
  themeMode: 'dark' | 'light' = 'dark',
): Buffer {
  const isDark = themeMode !== 'light'
  const bgColor = isDark ? '0F172A' : 'F8FAFC'
  const titleColor = isDark ? 'F8FAFC' : '0F172A'
  const textColor = isDark ? 'CBD5E1' : '334155'
  const accentColor = 'D4A574'

  const allSlides: Array<{ isCover: boolean; title: string; subtitle?: string | undefined; bullets: string[]; notes?: string | undefined }> = [
    { isCover: true, title: deckTitle, subtitle: deckSubtitle, bullets: [] },
    ...slides.map(s => ({ isCover: false, title: s.title, subtitle: s.subtitle, bullets: s.bullets ?? [], notes: s.notes })),
  ]

  const entries: ZipEntry[] = []
  const overrides: string[] = []
  const sldIdLst: string[] = []
  const presRels: string[] = []

  allSlides.forEach((slide, idx) => {
    const num = idx + 1
    const titleY = slide.isCover ? 2200000 : 500000
    const titleFontSize = slide.isCover ? 4000 : 2800
    const subtitleBlock = slide.subtitle?.trim()
      ? `<p:sp>
          <p:nvSpPr><p:cNvPr id="3" name="Subtitle"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="914400" y="${slide.isCover ? 3400000 : 1200000}"/><a:ext cx="10363200" cy="700000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
          <p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1800"><a:solidFill><a:srgbClr val="${accentColor}"/></a:solidFill></a:rPr><a:t>${escapeXml(slide.subtitle.trim())}</a:t></a:r></a:p></p:txBody>
        </p:sp>`
      : ''

    const bulletsXml = slide.bullets.length > 0
      ? `<p:sp>
          <p:nvSpPr><p:cNvPr id="4" name="Content"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="914400" y="${slide.subtitle?.trim() ? 1950000 : 1450000}"/><a:ext cx="10363200" cy="4300000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
          <p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${slide.bullets.map(b => `<a:p><a:pPr marL="285750" indent="-285750"><a:spcBef><a:spcPts val="800"/></a:spcBef></a:pPr><a:r><a:rPr lang="en-US" sz="2000"><a:solidFill><a:srgbClr val="${textColor}"/></a:solidFill></a:rPr><a:t>•  ${escapeXml(stripInlineMarkdown(b))}</a:t></a:r></a:p>`).join('')}</p:txBody>
        </p:sp>`
      : ''

    const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bgColor}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="5" name="AccentBar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="${slide.isCover ? 2000000 : 400000}"/><a:ext cx="900000" cy="60000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${accentColor}"/></a:solidFill></p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="${titleY}"/><a:ext cx="10363200" cy="950000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
        <p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="${titleFontSize}" b="1"><a:solidFill><a:srgbClr val="${titleColor}"/></a:solidFill></a:rPr><a:t>${escapeXml(slide.title)}</a:t></a:r></a:p></p:txBody>
      </p:sp>
      ${subtitleBlock}
      ${bulletsXml}
    </p:spTree>
  </p:cSld>
</p:sld>`

    entries.push({ name: `ppt/slides/slide${num}.xml`, data: slideXml })
    entries.push({
      name: `ppt/slides/_rels/slide${num}.xml.rels`,
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`,
    })
    overrides.push(`<Override PartName="/ppt/slides/slide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`)
    sldIdLst.push(`<p:sldId id="${255 + num}" r:id="rId${num}"/>`)
    presRels.push(`<Relationship Id="rId${num}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${num}.xml"/>`)
  })

  const masterId = allSlides.length + 1
  const layoutXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldLayout>`

  const masterXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`

  const presentationXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId${masterId}"/></p:sldMasterIdLst>
  <p:sldIdLst>${sldIdLst.join('')}</p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`

  const presentationRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${presRels.join('')}
  <Relationship Id="rId${masterId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
</Relationships>`

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  ${overrides.join('')}
</Types>`

  entries.push(
    { name: '[Content_Types].xml', data: contentTypesXml },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>',
    },
    { name: 'ppt/presentation.xml', data: presentationXml },
    { name: 'ppt/_rels/presentation.xml.rels', data: presentationRelsXml },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: masterXml },
    {
      name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>',
    },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: layoutXml },
    {
      name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>',
    },
  )
  return buildZip(entries)
}

// ---------------------------------------------------------------------------
// 5. Interactive HTML5 / SVG Visual Canvas Generator
// ---------------------------------------------------------------------------

export interface CanvasNode {
  id: string
  label: string
  sublabel?: string | undefined
  x?: number | undefined
  y?: number | undefined
  color?: string | undefined
}

export interface CanvasEdge {
  from: string
  to: string
  label?: string | undefined
}

function layoutCanvasNodes(nodes: CanvasNode[], edges: CanvasEdge[]): Array<CanvasNode & { x: number; y: number; w: number; h: number; color: string }> {
  const NODE_H = 76
  const GAP_X = 48
  const GAP_Y = 54

  const sized = nodes.map((node) => {
    const labelLen = node.label.length
    const subLen = node.sublabel?.length ?? 0
    const w = Math.max(190, Math.min(280, Math.max(labelLen * 8.2, subLen * 6.8) + 44))
    return {
      ...node,
      w: Math.round(w),
      h: NODE_H,
      color: node.color ?? '#d4a574',
    }
  })

  const hasExplicitCoords = sized.every(n => typeof n.x === 'number' && typeof n.y === 'number')
  let positioned = sized.map((n, idx) => {
    const cols = Math.max(1, Math.ceil(Math.sqrt(Math.max(sized.length, 1))))
    return {
      ...n,
      x: n.x ?? 80 + (idx % cols) * 280,
      y: n.y ?? 80 + Math.floor(idx / cols) * 150,
    }
  })

  // If explicit coordinates overlap (common when LLMs place nodes too close), resolve collisions cleanly
  if (hasExplicitCoords) {
    let anyOverlap = false
    for (let i = 0; i < positioned.length && !anyOverlap; i++) {
      for (let j = i + 1; j < positioned.length; j++) {
        const a = positioned[i]!
        const b = positioned[j]!
        if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 24 && Math.abs(a.y - b.y) < NODE_H + 20) {
          anyOverlap = true
          break
        }
      }
    }

    if (anyOverlap) {
      // Group into horizontal rows by approximate Y coordinate (within 60px) and re-space each row
      const sorted = [...positioned].sort((a, b) => a.y - b.y || a.x - b.x)
      const rows: typeof positioned[] = []
      for (const node of sorted) {
        const lastRow = rows[rows.length - 1]
        if (lastRow && Math.abs(node.y - lastRow[0]!.y) < 60) {
          lastRow.push(node)
        } else {
          rows.push([node])
        }
      }
      // If all nodes fell into 1 row or still collide, compute a clean layered layout from edges
      if (rows.length === 1 && positioned.length > 3 && edges.length > 0) {
        const byId = new Map(positioned.map(n => [n.id, n]))
        const inDegree = new Map<string, number>(positioned.map(n => [n.id, 0]))
        const adj = new Map<string, string[]>(positioned.map(n => [n.id, []]))
        for (const e of edges) {
          if (byId.has(e.from) && byId.has(e.to)) {
            adj.get(e.from)!.push(e.to)
            inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1)
          }
        }
        const level = new Map<string, number>()
        const queue = positioned.filter(n => (inDegree.get(n.id) ?? 0) === 0).map(n => n.id)
        if (queue.length === 0 && positioned[0]) queue.push(positioned[0].id)
        for (const id of queue) level.set(id, 0)
        let qi = 0
        while (qi < queue.length) {
          const cur = queue[qi++]!
          const curLvl = level.get(cur) ?? 0
          for (const next of adj.get(cur) ?? []) {
            if (!level.has(next)) {
              level.set(next, curLvl + 1)
              queue.push(next)
            }
          }
        }
        for (const n of positioned) {
          if (!level.has(n.id)) level.set(n.id, 0)
        }
        const byLvl = new Map<number, typeof positioned>()
        for (const n of positioned) {
          const l = level.get(n.id) ?? 0
          const list = byLvl.get(l) ?? []
          list.push(n)
          byLvl.set(l, list)
        }
        rows.length = 0
        for (const l of [...byLvl.keys()].sort((a, b) => a - b)) {
          rows.push(byLvl.get(l)!)
        }
      }

      const maxRowWidth = Math.max(
        ...rows.map(r => r.reduce((acc, n) => acc + n.w, 0) + Math.max(0, r.length - 1) * GAP_X),
      )
      const relayout = new Map<string, { x: number; y: number }>()
      rows.forEach((row, rIdx) => {
        row.sort((a, b) => a.x - b.x)
        const rowWidth = row.reduce((acc, n) => acc + n.w, 0) + Math.max(0, row.length - 1) * GAP_X
        let curX = 60 + Math.round((maxRowWidth - rowWidth) / 2)
        const curY = 60 + rIdx * (NODE_H + GAP_Y)
        for (const n of row) {
          relayout.set(n.id, { x: curX, y: curY })
          curX += n.w + GAP_X
        }
      })
      positioned = positioned.map((n) => {
        const next = relayout.get(n.id)
        return next ? { ...n, x: next.x, y: next.y } : n
      })
    }
  }

  return positioned
}

function generateCanvasHtml(options: {
  title: string
  subtitle?: string | undefined
  width: number
  height: number
  svg?: string | undefined
  html?: string | undefined
  nodes?: CanvasNode[] | undefined
  edges?: CanvasEdge[] | undefined
}): string {
  const safeTitle = escapeXml(options.title)
  const safeSubtitle = options.subtitle ? escapeXml(options.subtitle) : ''

  let innerContent = ''
  if (options.html?.trim()) {
    innerContent = options.html
  } else if (options.svg?.trim()) {
    innerContent = options.svg
  } else {
    const nodes = options.nodes ?? []
    const edges = options.edges ?? []
    const positioned = layoutCanvasNodes(nodes, edges)
    const byId = new Map(positioned.map(n => [n.id, n]))

    const minX = positioned.length > 0 ? Math.min(...positioned.map(n => n.x)) : 0
    const minY = positioned.length > 0 ? Math.min(...positioned.map(n => n.y)) : 0
    const maxX = positioned.length > 0 ? Math.max(...positioned.map(n => n.x + n.w)) : options.width
    const maxY = positioned.length > 0 ? Math.max(...positioned.map(n => n.y + n.h)) : options.height
    const pad = 64
    const vbX = minX - pad
    const vbY = minY - pad
    const vbW = Math.max(400, (maxX - minX) + pad * 2)
    const vbH = Math.max(300, (maxY - minY) + pad * 2)

    const edgeSvg = edges.map((edge) => {
      const a = byId.get(edge.from)
      const b = byId.get(edge.to)
      if (!a || !b) return ''
      const acx = a.x + a.w / 2
      const acy = a.y + a.h / 2
      const bcx = b.x + b.w / 2
      const bcy = b.y + b.h / 2
      const vertical = Math.abs(bcy - acy) >= Math.abs(bcx - acx) * 0.55

      let x1 = acx
      let y1 = acy
      let x2 = bcx
      let y2 = bcy
      let pathD = ''

      if (vertical) {
        const down = bcy >= acy
        y1 = down ? a.y + a.h : a.y
        y2 = down ? b.y : b.y + b.h
        const dy = Math.max(36, Math.abs(y2 - y1) * 0.45)
        const c1y = down ? y1 + dy : y1 - dy
        const c2y = down ? y2 - dy : y2 + dy
        pathD = `M ${x1} ${y1} C ${x1} ${c1y}, ${x2} ${c2y}, ${x2} ${y2}`
      } else {
        const right = bcx >= acx
        x1 = right ? a.x + a.w : a.x
        x2 = right ? b.x : b.x + b.w
        const dx = Math.max(36, Math.abs(x2 - x1) * 0.45)
        const c1x = right ? x1 + dx : x1 - dx
        const c2x = right ? x2 - dx : x2 + dx
        pathD = `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`
      }

      const mx = (x1 + x2) / 2
      const my = (y1 + y2) / 2
      const labelW = edge.label ? Math.max(64, edge.label.length * 7 + 20) : 0
      const label = edge.label
        ? `<rect x="${mx - labelW / 2}" y="${my - 11}" width="${labelW}" height="22" rx="6" fill="#18181b" stroke="#3f3f46"/><text x="${mx}" y="${my + 4}" text-anchor="middle" fill="#e4e4e7" font-size="11" font-family="system-ui, sans-serif">${escapeXml(edge.label)}</text>`
        : ''
      return `<path d="${pathD}" fill="none" stroke="#64748b" stroke-width="2" marker-end="url(#arrow)"/>${label}`
    }).join('')

    const nodeSvg = positioned.map((node) => {
      const cx = node.x + node.w / 2
      const sub = node.sublabel
        ? `<text x="${cx}" y="${node.y + 52}" text-anchor="middle" fill="#94a3b8" font-size="11.5" font-family="system-ui, sans-serif">${escapeXml(node.sublabel.slice(0, 38))}</text>`
        : ''
      return `<g>
        <rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="12" fill="#14161d" stroke="${escapeXml(node.color)}" stroke-width="2"/>
        <text x="${cx}" y="${node.y + (node.sublabel ? 32 : 43)}" text-anchor="middle" fill="#f8fafc" font-size="14" font-weight="600" font-family="system-ui, sans-serif">${escapeXml(node.label.slice(0, 34))}</text>
        ${sub}
      </g>`
    }).join('')

    innerContent = `<svg id="canvasSvg" xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" preserveAspectRatio="xMidYMid meet">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/>
        </marker>
      </defs>
      ${edgeSvg}
      ${nodeSvg}
    </svg>`
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #09090b; color: #f4f4f5; overflow: hidden; }
    body { display: flex; flex-direction: column; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 18px; border-bottom: 1px solid #27272a; background: #111113; flex-shrink: 0; }
    h1 { margin: 0; font-size: 14px; font-weight: 600; }
    .sub { font-size: 12px; color: #a1a1aa; margin-top: 2px; }
    .controls { display: flex; gap: 6px; flex-shrink: 0; }
    button { background: #18181b; color: #e4e4e7; border: 1px solid #3f3f46; border-radius: 7px; padding: 5px 10px; font-size: 12px; cursor: pointer; }
    button:hover { background: #27272a; }
    main {
      flex: 1; position: relative; overflow: hidden; cursor: grab;
      background-color: #0b0f17;
      background-image: radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px);
      background-size: 22px 22px;
      display: flex; align-items: center; justify-content: center;
    }
    main:active { cursor: grabbing; }
    #stage { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; transform-origin: center center; transition: transform 0.08s ease-out; }
    #stage > svg { width: 100%; height: 100%; display: block; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>${safeTitle}</h1>
      ${safeSubtitle ? `<div class="sub">${safeSubtitle}</div>` : ''}
    </div>
    <div class="controls">
      <button onclick="zoomBy(1.18)">Zoom +</button>
      <button onclick="zoomBy(0.85)">Zoom -</button>
      <button onclick="resetView()">Fit View</button>
    </div>
  </header>
  <main id="viewport">
    <div id="stage">${innerContent}</div>
  </main>
  <script>
    let scale = 1, panX = 0, panY = 0, dragging = false, startX = 0, startY = 0;
    const viewport = document.getElementById('viewport');
    const stage = document.getElementById('stage');
    function applyTransform() {
      stage.style.transform = 'translate(' + panX + 'px, ' + panY + 'px) scale(' + scale + ')';
    }
    function zoomBy(factor) {
      scale = Math.min(4, Math.max(0.35, scale * factor));
      applyTransform();
    }
    function resetView() {
      scale = 1; panX = 0; panY = 0;
      applyTransform();
    }
    viewport.addEventListener('wheel', function(e) {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.09 : 0.92);
    }, { passive: false });
    viewport.addEventListener('mousedown', function(e) {
      dragging = true; startX = e.clientX - panX; startY = e.clientY - panY;
    });
    window.addEventListener('mousemove', function(e) {
      if (!dragging) return;
      panX = e.clientX - startX; panY = e.clientY - startY;
      applyTransform();
    });
    window.addEventListener('mouseup', function() { dragging = false; });
  </script>
</body>
</html>
`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseCellValue(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  return JSON.stringify(value)
}

function parseSheets(input: unknown): SheetInput[] {
  if (!Array.isArray(input)) return []
  const result: SheetInput[] = []
  for (const item of input) {
    if (!isRecord(item)) continue
    const name = typeof item.name === 'string' ? item.name : `Sheet${result.length + 1}`
    const headers = Array.isArray(item.headers) ? item.headers.map(h => String(h ?? '')) : []
    const rows = Array.isArray(item.rows)
      ? item.rows.filter(Array.isArray).map(row => row.map(parseCellValue))
      : []
    result.push({ name, headers, rows })
  }
  return result
}

function parseSlides(input: unknown): SlideInput[] {
  if (!Array.isArray(input)) return []
  const result: SlideInput[] = []
  for (const item of input) {
    if (!isRecord(item) || typeof item.title !== 'string') continue
    result.push({
      title: item.title,
      subtitle: typeof item.subtitle === 'string' ? item.subtitle : undefined,
      bullets: Array.isArray(item.bullets) ? item.bullets.map(b => String(b ?? '')) : undefined,
      notes: typeof item.notes === 'string' ? item.notes : undefined,
    })
  }
  return result
}

function parseCanvasNodes(input: unknown): CanvasNode[] | undefined {
  if (!Array.isArray(input)) return undefined
  const result: CanvasNode[] = []
  for (const item of input) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.label !== 'string') continue
    result.push({
      id: item.id,
      label: item.label,
      sublabel: typeof item.sublabel === 'string' ? item.sublabel : undefined,
      x: typeof item.x === 'number' ? item.x : undefined,
      y: typeof item.y === 'number' ? item.y : undefined,
      color: typeof item.color === 'string' ? item.color : undefined,
    })
  }
  return result
}

function parseCanvasEdges(input: unknown): CanvasEdge[] | undefined {
  if (!Array.isArray(input)) return undefined
  const result: CanvasEdge[] = []
  for (const item of input) {
    if (!isRecord(item) || typeof item.from !== 'string' || typeof item.to !== 'string') continue
    result.push({
      from: item.from,
      to: item.to,
      label: typeof item.label === 'string' ? item.label : undefined,
    })
  }
  return result
}

// ---------------------------------------------------------------------------
// Tool & System Prompt Registration
// ---------------------------------------------------------------------------

/** Register `create_pdf`, `create_docx`, `create_sheet`, `create_slides`, and `create_canvas` tools. */
export function registerDocGen(ctx: Context): void {
  const systemPrompt = ctx.get('systemPrompt')
  if (systemPrompt) {
    systemPrompt.section({
      name: 'tool:create-documents',
      order: systemPrompt.getSectionOrder('TOOL_GOAL') + 2,
      text: [
        '## Document, Spreadsheet, Slides, and Canvas Creation (`@Create_PDF`, `@Create_Docx`, `@Create_Sheet`, `@Create_Slides`, `@Create_Canvas`)',
        'Whenever the user asks to create, generate, or export a PDF, Word document (`.docx`), spreadsheet/Excel sheet (`.xlsx`/`.csv`), presentation/slides (`.pptx`), or visual canvas/diagram (`.html`/SVG), call the corresponding tool directly instead of searching for external CLI tools or failing on missing Python packages:',
        '- **PDF**: call `create_pdf` with `title`, optional `subtitle`, and full structured `content` (headings `#`, `##`, `###`, bullets `- `, numbered items, paragraphs).',
        '- **Word / DOCX**: call `create_docx` with `title`, optional `subtitle`, and full structured `content` (supports headings, bullets, and Markdown tables).',
        '- **Sheet / Excel**: call `create_sheet` with `sheets` (`name`, `headers`, `rows`, supporting numbers, strings, booleans, and `=SUM(...)` formulas).',
        '- **Slides / PowerPoint**: call `create_slides` with `title`, optional `subtitle`, and `slides` (`title`, `subtitle`, `bullets`).',
        '- **Canvas / Visual Board**: call `create_canvas` with `title` and `nodes`/`edges`, `svg`, or `html` to create an interactive visual canvas.',
        'After the tool succeeds and returns `path` / `absolutePath`, call `present` on that file path if `present` is available so the user can open/download it directly, and briefly summarize what was created.',
      ].join('\n'),
      retirement: 'Document creation tools are no longer available.',
    })
  }

  const tools = ctx.get('tools')
  if (!tools) return

  const wd = ctx.get('workingDirectory')
  type AgentArg = Parameters<NonNullable<typeof wd>['ensure']>[0]
  const resolveWorkspaceDir = async (agent: AgentArg | undefined, signal: AbortSignal): Promise<string> => {
    if (wd && agent) {
      return await wd.ensure(agent, signal).catch(() => process.cwd())
    }
    return wd?.defaultDirectory ?? process.cwd()
  }

  tools.register(defineTool({
    name: 'create_pdf',
    description: 'Create a formatted multi-page PDF document from a title and structured markdown-like content.',
    parameters: {
      title: { type: 'string', required: true, description: 'Document title.' },
      content: { type: 'string', required: true, description: 'Full document body (supports # headings, - bullets, numbered lists, --- dividers).' },
      subtitle: { type: 'string', description: 'Optional subtitle or metadata line.' },
      filename: { type: 'string', description: 'Optional output filename or relative path (defaults to generated-documents/<slug>.pdf).' },
    },
    output: OBJECT_OUTPUT,
    async execute(args, exec) {
      const outputDir = await resolveWorkspaceDir(exec.agent, exec.signal)
      const { path, absolutePath } = await resolveOutputPath(outputDir, args.filename, args.title, '.pdf', 'document')
      const buffer = generatePdfBuffer(args.title, args.subtitle, args.content)
      await writeFile(absolutePath, buffer)
      return { path, absolutePath, format: 'pdf', bytes: buffer.length }
    },
  }))

  tools.register(defineTool({
    name: 'create_docx',
    description: 'Create a Microsoft Word (.docx) document from a title and structured content (headings, bullets, tables, paragraphs).',
    parameters: {
      title: { type: 'string', required: true, description: 'Document title.' },
      content: { type: 'string', required: true, description: 'Full document body (supports # headings, - bullets, and | col | tables).' },
      subtitle: { type: 'string', description: 'Optional subtitle or author/date line.' },
      filename: { type: 'string', description: 'Optional output filename or relative path (defaults to generated-documents/<slug>.docx).' },
    },
    output: OBJECT_OUTPUT,
    async execute(args, exec) {
      const outputDir = await resolveWorkspaceDir(exec.agent, exec.signal)
      const { path, absolutePath } = await resolveOutputPath(outputDir, args.filename, args.title, '.docx', 'document')
      const buffer = generateDocxBuffer(args.title, args.subtitle, args.content)
      await writeFile(absolutePath, buffer)
      return { path, absolutePath, format: 'docx', bytes: buffer.length }
    },
  }))

  tools.register(defineTool({
    name: 'create_sheet',
    description: 'Create an Excel (.xlsx) or CSV (.csv) spreadsheet with one or more sheets, styled headers, and formulas.',
    parameters: {
      title: { type: 'string', description: 'Optional spreadsheet title used for default filename.' },
      sheets: {
        type: 'array',
        required: true,
        description: 'Array of worksheets: [{ name, headers, rows }].',
      },
      format: { type: 'string', description: 'Optional format: "xlsx" (default) or "csv".' },
      filename: { type: 'string', description: 'Optional output filename or relative path.' },
    },
    output: OBJECT_OUTPUT,
    async execute(args, exec) {
      const outputDir = await resolveWorkspaceDir(exec.agent, exec.signal)
      const sheets = parseSheets(args.sheets)
      if (sheets.length === 0) {
        throw new Error('create_sheet requires at least one sheet in `sheets`.')
      }
      const fmt = args.format === 'csv' ? 'csv' : 'xlsx'
      const ext = fmt === 'csv' ? '.csv' : '.xlsx'
      const baseTitle = args.title?.trim() || sheets[0]?.name || 'spreadsheet'
      const { path, absolutePath } = await resolveOutputPath(outputDir, args.filename, baseTitle, ext, 'sheet')
      const data = fmt === 'csv' ? Buffer.from(generateCsv(sheets[0]!), 'utf8') : generateXlsxBuffer(sheets)
      await writeFile(absolutePath, data)
      return { path, absolutePath, format: fmt, sheets: sheets.length, bytes: data.length }
    },
  }))

  tools.register(defineTool({
    name: 'create_slides',
    description: 'Create a 16:9 PowerPoint (.pptx) presentation deck with a cover slide and content slides.',
    parameters: {
      title: { type: 'string', required: true, description: 'Presentation cover title.' },
      subtitle: { type: 'string', description: 'Optional cover subtitle.' },
      slides: {
        type: 'array',
        required: true,
        description: 'Array of slides: [{ title, subtitle?, bullets?, notes? }].',
      },
      theme: { type: 'string', description: 'Optional slide theme: "dark" (default) or "light".' },
      filename: { type: 'string', description: 'Optional output filename or relative path.' },
    },
    output: OBJECT_OUTPUT,
    async execute(args, exec) {
      const outputDir = await resolveWorkspaceDir(exec.agent, exec.signal)
      const slides = parseSlides(args.slides)
      const themeMode = args.theme === 'light' ? 'light' : 'dark'
      const { path, absolutePath } = await resolveOutputPath(outputDir, args.filename, args.title, '.pptx', 'presentation')
      const buffer = generatePptxBuffer(args.title, args.subtitle, slides, themeMode)
      await writeFile(absolutePath, buffer)
      return { path, absolutePath, format: 'pptx', slideCount: slides.length + 1, bytes: buffer.length }
    },
  }))

  tools.register(defineTool({
    name: 'create_canvas',
    description: 'Create an interactive visual Canvas/diagram/board (.html with zoom controls) from nodes & edges, SVG, or HTML.',
    parameters: {
      title: { type: 'string', required: true, description: 'Canvas title.' },
      subtitle: { type: 'string', description: 'Optional subtitle.' },
      nodes: { type: 'array', description: 'Optional diagram nodes: [{ id, label, sublabel?, x?, y?, color? }].' },
      edges: { type: 'array', description: 'Optional diagram edges: [{ from, to, label? }].' },
      svg: { type: 'string', description: 'Optional raw SVG markup to render on the canvas.' },
      html: { type: 'string', description: 'Optional custom HTML/CSS/Canvas markup to render on the canvas.' },
      width: { type: 'number', description: 'Optional canvas width in pixels (default 1200).' },
      height: { type: 'number', description: 'Optional canvas height in pixels (default 800).' },
      filename: { type: 'string', description: 'Optional output filename or relative path.' },
    },
    output: OBJECT_OUTPUT,
    async execute(args, exec) {
      const outputDir = await resolveWorkspaceDir(exec.agent, exec.signal)
      const { path, absolutePath } = await resolveOutputPath(outputDir, args.filename, args.title, '.html', 'canvas')
      const html = generateCanvasHtml({
        title: args.title,
        subtitle: args.subtitle,
        width: typeof args.width === 'number' && args.width > 0 ? args.width : 1200,
        height: typeof args.height === 'number' && args.height > 0 ? args.height : 800,
        svg: args.svg,
        html: args.html,
        nodes: parseCanvasNodes(args.nodes),
        edges: parseCanvasEdges(args.edges),
      })
      const buffer = Buffer.from(html, 'utf8')
      await writeFile(absolutePath, buffer)
      return { path, absolutePath, format: 'html', bytes: buffer.length }
    },
  }))
}
