import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createCustomSkill,
  deleteCustomSkill,
  listCustomSkills,
  uploadCustomSkill,
} from '../src/skills-routes.ts'
import { buildZip } from '../src/zip.ts'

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

describe('skills-routes', () => {
  it('creates, lists, uploads SKILL.md & ZIP, and deletes custom skills', async () => {
    const dshHome = await makeTempDir('dsh-skills-test-')

    const created = await createCustomSkill({
      name: 'Code Reviewer',
      description: 'Reviews PRs for bugs',
      instructions: '# Instructions\nCheck edge cases.',
      dshHome,
    })
    expect(created.name).toBe('code-reviewer')

    const mdUpload = await uploadCustomSkill({
      filename: 'api-tester.md',
      contentBase64: Buffer.from('---\nname: api-tester\ndescription: Tests REST endpoints\n---\nRun curl checks.', 'utf8').toString('base64'),
      dshHome,
    })
    expect(mdUpload.name).toBe('api-tester')

    const zipBuf = buildZip([
      {
        name: 'my-zip-skill/SKILL.md',
        data: '---\nname: zip-skill\ndescription: Packed in zip\n---\nFollow zip instructions.',
      },
      { name: 'my-zip-skill/notes.txt', data: 'extra file' },
    ])
    const zipUpload = await uploadCustomSkill({
      filename: 'my-zip-skill.zip',
      contentBase64: zipBuf.toString('base64'),
      dshHome,
    })
    expect(zipUpload.name).toBe('zip-skill')

    const listed = await listCustomSkills(dshHome)
    expect(listed.map(s => s.name)).toEqual(['api-tester', 'code-reviewer', 'zip-skill'])

    await deleteCustomSkill('api-tester', dshHome)
    const afterDelete = await listCustomSkills(dshHome)
    expect(afterDelete.map(s => s.name)).toEqual(['code-reviewer', 'zip-skill'])
  })
})
