import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  extractTextFromDocxBuffer,
  extractTextFromPdfBuffer,
  extractTextFromPptxBuffer,
  extractTextFromXlsxBuffer,
} from '../src/doc-read.ts'
import { buildZip } from '../src/zip.ts'

describe('doc-read extractors', () => {
  it('extracts text from uncompressed and FlateDecode PDF streams', () => {
    const streamContent = 'BT /F1 12 Tf 72 720 Td (Hello Harpy PDF) Tj [(Second ) 20 (Line)] TJ ET'
    const compressed = deflateSync(Buffer.from(streamContent, 'latin1'))
    const pdfBuf = Buffer.concat([
      Buffer.from('%PDF-1.4\n1 0 obj << /Length ' + compressed.length + ' /Filter /FlateDecode >>\nstream\n', 'latin1'),
      compressed,
      Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
    ])

    const text = extractTextFromPdfBuffer(pdfBuf)
    expect(text).toContain('Hello Harpy PDF')
    expect(text).toContain('Second Line')
  })

  it('extracts paragraphs from DOCX zip archive', () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>Project Proposal &amp; Overview</w:t></w:r></w:p>
          <w:p><w:r><w:t>Budget: $5000</w:t></w:r></w:p>
        </w:body>
      </w:document>`
    const zip = buildZip([{ name: 'word/document.xml', data: Buffer.from(docXml, 'utf8') }])
    const text = extractTextFromDocxBuffer(zip)
    expect(text).toContain('Project Proposal & Overview')
    expect(text).toContain('Budget: $5000')
  })

  it('extracts sheets and sharedStrings from XLSX zip archive', () => {
    const sharedStrings = `<?xml version="1.0" encoding="UTF-8"?>
      <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <si><t>Item</t></si>
        <si><t>Cost</t></si>
        <si><t>Server</t></si>
      </sst>`
    const workbook = `<?xml version="1.0" encoding="UTF-8"?>
      <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheets><sheet name="Summary" sheetId="1" r:id="rId1"/></sheets>
      </workbook>`
    const sheet1 = `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
          <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>42</v></c></row>
        </sheetData>
      </worksheet>`
    const zip = buildZip([
      { name: 'xl/sharedStrings.xml', data: Buffer.from(sharedStrings, 'utf8') },
      { name: 'xl/workbook.xml', data: Buffer.from(workbook, 'utf8') },
      { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet1, 'utf8') },
    ])
    const text = extractTextFromXlsxBuffer(zip)
    expect(text).toContain('## Summary')
    expect(text).toContain('Item\tCost')
    expect(text).toContain('Server\t42')
  })

  it('extracts slide text from PPTX zip archive', () => {
    const slide1 = `<?xml version="1.0" encoding="UTF-8"?>
      <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <p:cSld><p:spTree><p:sp><p:txBody>
          <a:p><a:r><a:t>Quarter 1 Roadmap</a:t></a:r></a:p>
          <a:p><a:r><a:t>Launch Vision Support</a:t></a:r></a:p>
        </p:txBody></p:sp></p:spTree></p:cSld>
      </p:sld>`
    const zip = buildZip([{ name: 'ppt/slides/slide1.xml', data: Buffer.from(slide1, 'utf8') }])
    const text = extractTextFromPptxBuffer(zip)
    expect(text).toContain('--- Slide 1 ---')
    expect(text).toContain('Quarter 1 Roadmap')
    expect(text).toContain('Launch Vision Support')
  })
})
