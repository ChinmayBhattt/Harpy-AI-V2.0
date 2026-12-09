/**
 * Backend-only persistence for per-user GitHub credentials, active repository
 * preferences, tracked repositories, and operation activity logs.
 * Access tokens are encrypted with a host-local key before writing to disk and
 * are never returned in any HTTP response.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { GitHubUserProfile, TrackedRepository, VcsActivityEntry } from './types.ts'

/** Stored credential record (never serialized to client responses). */
export interface StoredGitHubAccount {
  readonly accessToken: string
  readonly authMethod: 'oauth' | 'token' | 'gh-cli'
  readonly scopes: readonly string[]
  readonly user: GitHubUserProfile
  readonly connectedAt: string
}

interface PersistedUserVcsState {
  encryptedAccount?: {
    iv: string
    tag: string
    ciphertext: string
  } | undefined
  activeRepoPath?: string | undefined
  activeRepoFullName?: string | undefined
  trackedRepos: TrackedRepository[]
  activities: VcsActivityEntry[]
}

const MAX_ACTIVITIES = 100

/** Resolve the host-local VCS state directory under `$DSH_HOME` or `~/.dsh`. */
export function resolveVcsStateDir(stateDirName = 'vcs'): string {
  const home = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  return resolve(home, stateDirName)
}

function sanitizeUserKey(userId: string): string {
  const cleaned = userId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return cleaned.length > 0 ? cleaned.slice(0, 64) : 'local'
}

/** Derive a deterministic 256-bit host-local key from a secret file in the VCS directory. */
async function ensureHostCipherKey(stateDir: string): Promise<Buffer> {
  const keyPath = join(stateDir, '.host-key')
  try {
    const existing = (await readFile(keyPath, 'utf8')).trim()
    if (existing.length >= 32) {
      return createHash('sha256').update(existing).digest()
    }
  } catch {
    // Key file does not exist yet; create one below.
  }
  await mkdir(stateDir, { recursive: true, mode: 0o700 })
  const secret = randomBytes(32).toString('hex')
  await writeFile(keyPath, secret, { mode: 0o600 })
  return createHash('sha256').update(secret).digest()
}

function encryptSecret(key: Buffer, plaintext: string): { iv: string; tag: string; ciphertext: string } {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: encrypted.toString('base64'),
  }
}

function decryptSecret(key: Buffer, payload: { iv: string; tag: string; ciphertext: string }): string | undefined {
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64'))
    decipher.setAuthTag(Buffer.from(payload.tag, 'base64'))
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(payload.ciphertext, 'base64')),
      decipher.final(),
    ])
    return decrypted.toString('utf8')
  } catch {
    return undefined
  }
}

/** Backend store managing per-user VCS state and operation logs. */
export class VcsStore {
  private readonly stateDir: string
  private readonly writeLocks = new Map<string, Promise<void>>()

  constructor(stateDir: string) {
    this.stateDir = stateDir
  }

  private userFilePath(userId: string): string {
    return join(this.stateDir, `user-${sanitizeUserKey(userId)}.json`)
  }

  private async withUserLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.writeLocks.get(userId) ?? Promise.resolve()
    let release!: () => void
    const next = new Promise<void>((res) => { release = res })
    this.writeLocks.set(userId, prev.then(() => next))
    await prev
    try {
      return await fn()
    } finally {
      release()
    }
  }

  private async readRaw(userId: string): Promise<PersistedUserVcsState> {
    try {
      const text = await readFile(this.userFilePath(userId), 'utf8')
      const parsed = JSON.parse(text) as Partial<PersistedUserVcsState>
      return {
        encryptedAccount: parsed.encryptedAccount,
        activeRepoPath: typeof parsed.activeRepoPath === 'string' ? parsed.activeRepoPath : undefined,
        activeRepoFullName: typeof parsed.activeRepoFullName === 'string' ? parsed.activeRepoFullName : undefined,
        trackedRepos: Array.isArray(parsed.trackedRepos) ? parsed.trackedRepos : [],
        activities: Array.isArray(parsed.activities) ? parsed.activities : [],
      }
    } catch {
      return { trackedRepos: [], activities: [] }
    }
  }

  private async writeRaw(userId: string, state: PersistedUserVcsState): Promise<void> {
    const filePath = this.userFilePath(userId)
    await mkdir(dirname(filePath), { recursive: true, mode: 0o700 })
    const tmpPath = `${filePath}.${randomUUID()}.tmp`
    await writeFile(tmpPath, JSON.stringify(state, null, 2), { mode: 0o600 })
    await rename(tmpPath, filePath)
  }

  /** Read the connected GitHub account (including backend-only accessToken) for a user. */
  async getAccount(userId: string): Promise<StoredGitHubAccount | undefined> {
    const state = await this.readRaw(userId)
    if (!state.encryptedAccount) return undefined
    const key = await ensureHostCipherKey(this.stateDir)
    const decrypted = decryptSecret(key, state.encryptedAccount)
    if (!decrypted) return undefined
    try {
      return JSON.parse(decrypted) as StoredGitHubAccount
    } catch {
      return undefined
    }
  }

  /** Save or update the connected GitHub account for a user. */
  async setAccount(userId: string, account: StoredGitHubAccount): Promise<void> {
    await this.withUserLock(userId, async () => {
      const state = await this.readRaw(userId)
      const key = await ensureHostCipherKey(this.stateDir)
      state.encryptedAccount = encryptSecret(key, JSON.stringify(account))
      await this.writeRaw(userId, state)
    })
  }

  /** Remove the connected GitHub account for a user. */
  async clearAccount(userId: string): Promise<void> {
    await this.withUserLock(userId, async () => {
      const state = await this.readRaw(userId)
      delete state.encryptedAccount
      await this.writeRaw(userId, state)
    })
  }

  /** Get active repository selection and tracked repositories for a user. */
  async getPreferences(userId: string): Promise<{
    activeRepoPath?: string | undefined
    activeRepoFullName?: string | undefined
    trackedRepos: readonly TrackedRepository[]
    activities: readonly VcsActivityEntry[]
  }> {
    const state = await this.readRaw(userId)
    return {
      activeRepoPath: state.activeRepoPath,
      activeRepoFullName: state.activeRepoFullName,
      trackedRepos: state.trackedRepos,
      activities: state.activities,
    }
  }

  /** Set the active repository path and optional GitHub `owner/name`. */
  async setActiveRepo(userId: string, localPath: string, fullName?: string): Promise<void> {
    const normalized = resolve(localPath)
    await this.withUserLock(userId, async () => {
      const state = await this.readRaw(userId)
      state.activeRepoPath = normalized
      if (fullName !== undefined) state.activeRepoFullName = fullName
      else delete state.activeRepoFullName
      const exists = state.trackedRepos.some(repo => resolve(repo.localPath) === normalized)
      if (!exists) {
        const name = fullName ?? (normalized.split('/').pop() || normalized)
        state.trackedRepos.unshift({
          localPath: normalized,
          ...fullName ? { fullName } : {},
          name,
          addedAt: new Date().toISOString(),
        })
      }
      await this.writeRaw(userId, state)
    })
  }

  /** Append an entry to the user's VCS operation activity timeline. */
  async recordActivity(
    userId: string,
    entry: Omit<VcsActivityEntry, 'id' | 'timestamp'>,
  ): Promise<VcsActivityEntry> {
    const full: VcsActivityEntry = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      ...entry,
    }
    await this.withUserLock(userId, async () => {
      const state = await this.readRaw(userId)
      state.activities = [full, ...state.activities].slice(0, MAX_ACTIVITIES)
      await this.writeRaw(userId, state)
    })
    return full
  }

  /** Directory where cloned repositories are placed by default. */
  defaultCloneParent(): string {
    return join(this.stateDir, 'repos')
  }
}
