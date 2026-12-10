import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { registerDocGen } from '../src/doc-gen.ts'

interface RegisteredTool {
  name: string
  execute: (args: Record<string, unknown>, exec: { cwd?: string }) => Promise<Record<string, unknown>>
}

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function setupDocTools(defaultDir?: string): { tools: Map<string, RegisteredTool>; promptSections: string[] } {
  const tools = new Map<string, RegisteredTool>()
  const promptSections: string[] = []
  const fakeCtx = {
    get(key: string) {
      if (key === 'systemPrompt') {
        return {
          getSectionOrder: () => 10,
          section: (def: { text: string }) => { promptSections.push(def.text) },
        }
      }
      if (key === 'tools') {
        return {
          register: (tool: RegisteredTool) => { tools.set(tool.name, tool) },
        }
      }
      if (key === 'workingDirectory' && defaultDir) {
        return { defaultDirectory: defaultDir }
      }
      return undefined
    },
  } as unknown as Context

  registerDocGen(fakeCtx)
  return { tools, promptSections }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('registerDocGen', () => {
  it('registers all 5 document tools and system prompt guidance', () => {
    const { tools, promptSections } = setupDocTools()
    expect(Array.from(tools.keys())).toEqual([
      'create_pdf',
      'create_docx',
      'create_sheet',
      'create_slides',
      'create_canvas',
    ])
    expect(promptSections.length).toBe(1)
    expect(promptSections[0]).toContain('create_pdf')
    expect(promptSections[0]).toContain('create_canvas')
  })

  it('creates a valid multi-page PDF file', async () => {
    const dir = await makeTempDir('dsh-doc-pdf-')
    const { tools } = setupDocTools(dir)
    const tool = tools.get('create_pdf')!
    const longParagraph = Array.from({ length: 65 }, (_, i) => `Line ${i + 1}: Hackathon sponsorship benefits and deliverables.`).join('\n')
    const result = await tool.execute({
      title: 'Hackathon Sponsorship Proposal',
      subtitle: 'Prepared for Partner Sponsors',
      content: `# Overview\n\n${longParagraph}\n\n- Tier 1: Gold\n- Tier 2: Silver`,
      filename: 'sponsorship.pdf',
    }, { cwd: dir })

    expect(result.format).toBe('pdf')
    const buf = await readFile(String(result.absolutePath))
    const text = buf.toString('utf8')
    expect(text.startsWith('%PDF-1.4\n')).toBe(true)
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(text).toContain('Hackathon Sponsorship Proposal')
    expect(text).toContain('Page 2 of 2')
  })

  it('creates a valid DOCX archive', async () => {
    const dir = await makeTempDir('dsh-doc-docx-')
    const { tools } = setupDocTools(dir)
    const tool = tools.get('create_docx')!
    const result = await tool.execute({
      title: 'Project Brief',
      subtitle: 'Q4 Launch',
      content: '# Goals\n\n- Ship v2\n\n| Tier | Amount |\n| --- | --- |\n| Gold | $5,000 |',
      filename: 'brief.docx',
    }, { cwd: dir })

    expect(result.format).toBe('docx')
    const buf = await readFile(String(result.absolutePath))
    expect(buf[0]).toBe(0x50) // 'P'
    expect(buf[1]).toBe(0x4b) // 'K'
    const raw = buf.toString('latin1')
    expect(raw).toContain('word/document.xml')
    expect(raw).toContain('word/styles.xml')
    expect(raw).toContain('[Content_Types].xml')
  })

  it('creates valid XLSX and CSV spreadsheets', async () => {
    const dir = await makeTempDir('dsh-doc-sheet-')
    const { tools } = setupDocTools(dir)
    const tool = tools.get('create_sheet')!

    const xlsxResult = await tool.execute({
      title: 'Budget',
      sheets: [{
        name: 'Expenses',
        headers: ['Item', 'Cost'],
        rows: [['Venue', 1200], ['Prizes', 800], ['Total', '=SUM(B2:B3)']],
      }],
      filename: 'budget.xlsx',
    }, { cwd: dir })

    expect(xlsxResult.format).toBe('xlsx')
    const xlsxBuf = await readFile(String(xlsxResult.absolutePath))
    expect(xlsxBuf[0]).toBe(0x50)
    expect(xlsxBuf[1]).toBe(0x4b)
    expect(xlsxBuf.toString('latin1')).toContain('xl/worksheets/sheet1.xml')

    const csvResult = await tool.execute({
      title: 'Budget CSV',
      format: 'csv',
      sheets: [{
        name: 'Expenses',
        headers: ['Item', 'Cost'],
        rows: [['Venue, Main', 1200]],
      }],
      filename: 'budget.csv',
    }, { cwd: dir })

    expect(csvResult.format).toBe('csv')
    const csvText = await readFile(String(csvResult.absolutePath), 'utf8')
    expect(csvText).toBe('Item,Cost\n"Venue, Main",1200\n')
  })

  it('creates a valid PPTX presentation', async () => {
    const dir = await makeTempDir('dsh-doc-slides-')
    const { tools } = setupDocTools(dir)
    const tool = tools.get('create_slides')!
    const result = await tool.execute({
      title: 'Harpy AI Pitch',
      subtitle: 'Developer Workspace',
      slides: [
        { title: 'Problem', bullets: ['Context switching', 'Manual Git workflows'] },
        { title: 'Solution', bullets: ['AI-native VCS', 'Instant document creation'] },
      ],
      filename: 'pitch.pptx',
    }, { cwd: dir })

    expect(result.format).toBe('pptx')
    expect(result.slideCount).toBe(3)
    const buf = await readFile(String(result.absolutePath))
    expect(buf[0]).toBe(0x50)
    expect(buf[1]).toBe(0x4b)
    const raw = buf.toString('latin1')
    expect(raw).toContain('ppt/presentation.xml')
    expect(raw).toContain('ppt/slides/slide1.xml')
    expect(raw).toContain('ppt/slides/slide3.xml')
  })

  it('creates an interactive HTML visual canvas', async () => {
    const dir = await makeTempDir('dsh-doc-canvas-')
    const { tools } = setupDocTools(dir)
    const tool = tools.get('create_canvas')!
    const result = await tool.execute({
      title: 'System Architecture',
      subtitle: 'Client to Host flow',
      nodes: [
        { id: 'ui', label: 'Web Client' },
        { id: 'host', label: 'Host Server' },
      ],
      edges: [{ from: 'ui', to: 'host', label: 'JSON-RPC' }],
      filename: 'architecture.html',
    }, { cwd: dir })

    expect(result.format).toBe('html')
    const html = await readFile(String(result.absolutePath), 'utf8')
    expect(html).toContain('System Architecture')
    expect(html).toContain('Web Client')
    expect(html).toContain('JSON-RPC')
    expect(html).toContain('Zoom +')
  })
})
