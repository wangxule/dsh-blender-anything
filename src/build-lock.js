/** Project-local O_EXCL build lock with stale-lock recovery. */
import { randomBytes } from 'node:crypto'
import { open, readFile, stat, unlink } from 'node:fs/promises'
import path from 'node:path'

export const BUILD_LOCK_FILE = '.build.lock'
const MIN_STALE_MS = 60_000

export class BuildBusyError extends Error {
  constructor(message, details = {}) {
    super(message)
    this.name = 'BuildBusyError'
    this.code = 'BUILD_BUSY'
    this.details = details
  }
}

export function buildLockPath(projectDir) {
  return path.join(projectDir, BUILD_LOCK_FILE)
}

/**
 * Acquire the per-project build lock with O_EXCL, reclaim only a lock older than
 * 2x the build timeout (minimum 60 s), and otherwise raise BUILD_BUSY.
 * @param {string} projectDir Project directory.
 * @param {{timeoutMs?: number}} [options] Build timeout used for the stale threshold.
 * @returns {Promise<{path: string, token: string, acquired: true, release: () => Promise<void>}>}
 */
export async function acquireBuildLock(projectDir, { timeoutMs = 480_000 } = {}) {
  const lockPath = buildLockPath(projectDir)
  const staleMs = Math.max(MIN_STALE_MS, 2 * Math.max(1, Number(timeoutMs) || 0))
  const token = randomBytes(8).toString('hex')
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let handle = null
    try {
      handle = await open(lockPath, 'wx')
      await handle.writeFile(JSON.stringify({ pid: process.pid, token, acquiredAt: new Date().toISOString(), projectDir }), 'utf8')
      await handle.close()
      handle = null
      const lock = {
        path: lockPath,
        token,
        acquired: true,
        async release() {
          await releaseBuildLock(lock)
        },
      }
      return lock
    } catch (error) {
      if (handle) {
        try { await handle.close() } catch { /* best-effort close */ }
      }
      if (error?.code !== 'EEXIST') throw error
    }
    let ageMs = 0
    let info = null
    try {
      const fileStat = await stat(lockPath)
      ageMs = Math.max(0, Date.now() - fileStat.mtimeMs)
      try { info = JSON.parse(await readFile(lockPath, 'utf8')) } catch { info = null }
    } catch {
      continue
    }
    if (ageMs > staleMs) {
      try { await unlink(lockPath) } catch { /* another process may have released it */ }
      continue
    }
    throw new BuildBusyError(
      `BUILD_BUSY: another build is in progress (lock age ${Math.round(ageMs / 1000)} s; pid ${info?.pid ?? 'unknown'}). Wait for it to finish, then retry.`,
      { lockPath, ageMs: Math.round(ageMs), pid: info?.pid ?? null, acquiredAt: info?.acquiredAt ?? null, staleMs },
    )
  }
  throw new BuildBusyError('BUILD_BUSY: could not acquire the project build lock after reclaiming a stale lock.', { lockPath, staleMs })
}

/** Remove the lock only when its token still belongs to this acquisition. */
export async function releaseBuildLock(lock) {
  if (!lock?.path || !lock?.token) return false
  try {
    const current = JSON.parse(await readFile(lock.path, 'utf8'))
    if (current?.token !== lock.token) return false
    await unlink(lock.path)
    return true
  } catch {
    return false
  }
}
