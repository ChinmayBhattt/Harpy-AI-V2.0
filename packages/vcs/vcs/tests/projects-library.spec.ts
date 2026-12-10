import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import {
  generateLiveCode,
  listLibraryItems,
  ProjectsStore,
  slugifySegment,
} from '../src/projects-library.ts'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('projects-library', () => {
  it('persists projects and builds live link format /username/project/code[...]', async () => {
    const dshHome = await makeTempDir('dsh-proj-test-')
    const store = new ProjectsStore(dshHome)
    const code = generateLiveCode()
    expect(code).toMatch(/^[a-z0-9]{14}$/)
    expect(slugifySegment('My Awesome App!', 'app')).toBe('my-awesome-app')

    const urlPath = `/${slugifySegment('chinmay', 'user')}/${slugifySegment('My Awesome App!', 'app')}/code[${code}]`
    expect(urlPath).toMatch(/^\/chinmay\/my-awesome-app\/code\[[a-z0-9]{14}\]$/)

    await store.save([{
      id: 'proj-1',
      name: 'My Awesome App',
      slug: 'my-awesome-app',
      path: dshHome,
      kind: 'web',
      updatedAt: new Date().toISOString(),
      liveLink: {
        code,
        username: 'chinmay',
        projectSlug: 'my-awesome-app',
        urlPath,
        createdAt: new Date().toISOString(),
      },
    }])

    const loaded = await store.load()
    expect(loaded).toHaveLength(1)
    expect(loaded[0]?.liveLink?.urlPath).toBe(urlPath)
  })

  it('discovers generated images, pdfs, docx, sheets, slides, and canvases in library', async () => {
    const workspace = await makeTempDir('dsh-lib-ws-')
    const dshHome = await makeTempDir('dsh-lib-home-')
    await mkdir(join(workspace, 'generated-images'), { recursive: true })
    await mkdir(join(workspace, 'generated-documents'), { recursive: true })

    await writeFile(join(workspace, 'generated-images', 'hero.png'), 'png')
    await writeFile(join(workspace, 'generated-documents', 'proposal.pdf'), 'pdf')
    await writeFile(join(workspace, 'generated-documents', 'brief.docx'), 'docx')
    await writeFile(join(workspace, 'generated-documents', 'budget.xlsx'), 'xlsx')
    await writeFile(join(workspace, 'generated-documents', 'deck.pptx'), 'pptx')
    await writeFile(join(workspace, 'generated-documents', 'diagram.html'), '<html></html>')

    const fakeCtx = {
      get(key: string) {
        if (key === 'workingDirectory') return { defaultDirectory: workspace }
        return undefined
      },
    } as unknown as Context

    const items = await listLibraryItems(fakeCtx, dshHome)
    const categories = items.map(i => i.category).sort()
    expect(categories).toEqual(['canvas', 'docx', 'image', 'pdf', 'sheet', 'slides'])
  })
})
