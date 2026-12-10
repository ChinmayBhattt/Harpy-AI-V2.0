import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import {
  clearCacheAndLogs,
  deleteAllChats,
  deleteChatSession,
  inspectStorage,
} from '../src/storage-routes.ts'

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

const fakeCtx = {} as unknown as Context

describe('storage-routes', () => {
  it('inspects sessions, deletes a single chat, clears cache/logs, and deletes all chats', async () => {
    const dshHome = await makeTempDir('dsh-storage-test-')
    const wsDir = join(dshHome, 'sessions', '--Users-test-MyProject--')
    const s1 = join(wsDir, 'session-111')
    const s2 = join(wsDir, 'session-222')
    const cacheDir = join(dshHome, 'cache')
    const logsDir = join(dshHome, 'logs')

    await mkdir(s1, { recursive: true })
    await mkdir(s2, { recursive: true })
    await mkdir(cacheDir, { recursive: true })
    await mkdir(logsDir, { recursive: true })

    await writeFile(join(s1, 'session.v4.jsonl.zstd'), Buffer.alloc(1200, 1))
    await writeFile(join(s2, 'session.v4.jsonl.zstd'), Buffer.alloc(2400, 2))
    await writeFile(join(cacheDir, 'tmp.bin'), Buffer.alloc(500, 3))
    await writeFile(join(logsDir, 'app.log'), 'hello log\n')

    const initial = await inspectStorage(fakeCtx, dshHome)
    expect(initial.sessionCount).toBe(2)
    expect(initial.breakdown.sessionsBytes).toBe(3600)
    expect(initial.breakdown.cacheBytes).toBe(500)
    expect(initial.breakdown.logsBytes).toBe(10)
    expect(initial.sessions.map(s => s.id).sort()).toEqual(['session-111', 'session-222'])
    expect(initial.sessions[0]?.workspace).toBe('MyProject')

    const delOne = await deleteChatSession(fakeCtx, 'session-111', dshHome)
    expect(delOne.deleted).toBe(true)
    expect(delOne.freedBytes).toBe(1200)

    const afterOne = await inspectStorage(fakeCtx, dshHome)
    expect(afterOne.sessionCount).toBe(1)
    expect(afterOne.sessions[0]?.id).toBe('session-222')

    const cleared = await clearCacheAndLogs(dshHome)
    expect(cleared.freedBytes).toBe(510)

    const delAll = await deleteAllChats(fakeCtx, dshHome)
    expect(delAll.deletedCount).toBe(1)
    expect(delAll.freedBytes).toBe(2400)

    const finalState = await inspectStorage(fakeCtx, dshHome)
    expect(finalState.sessionCount).toBe(0)
    expect(finalState.totalBytes).toBe(0)
  })
})
