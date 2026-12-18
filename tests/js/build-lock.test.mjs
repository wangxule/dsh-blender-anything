import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { acquireBuildLock, buildLockPath, BuildBusyError, releaseBuildLock } from '../../src/build-lock.js'

test('build lock is exclusive and releases cleanly', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ba-lock-'))
  try {
    const first = await acquireBuildLock(dir, { timeoutMs: 60_000 })
    assert.equal(first.acquired, true)
    assert.equal((await readFile(first.path, 'utf8')).includes('token'), true)
    await assert.rejects(
      () => acquireBuildLock(dir, { timeoutMs: 60_000 }),
      (error) => error instanceof BuildBusyError && error.code === 'BUILD_BUSY' && /BUILD_BUSY/.test(error.message),
    )
    assert.equal(await first.release(), undefined)
    assert.equal(JSON.parse(await readFile(first.path, 'utf8').catch(() => 'null')), null)
    const again = await acquireBuildLock(dir, { timeoutMs: 60_000 })
    assert.equal(again.acquired, true)
    await again.release()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a stale lock is reclaimed after twice the build timeout', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ba-lock-'))
  try {
    const lockPath = buildLockPath(dir)
    await writeFile(lockPath, JSON.stringify({ pid: 999999, token: 'stale', acquiredAt: '2020-01-01T00:00:00.000Z' }))
    const old = new Date(Date.now() - 10 * 60_000)
    await utimes(lockPath, old, old)
    const lock = await acquireBuildLock(dir, { timeoutMs: 60_000 })
    assert.equal(lock.acquired, true)
    await lock.release()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('release with a different token leaves the newer lock alone', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ba-lock-'))
  try {
    const lock = await acquireBuildLock(dir, { timeoutMs: 60_000 })
    await writeFile(lock.path, JSON.stringify({ pid: 1, token: 'newer-owner' }))
    const released = await releaseBuildLock(lock)
    assert.equal(released, false)
    assert.equal((await stat(lock.path)).isFile(), true)
    assert.equal(JSON.parse(await readFile(lock.path, 'utf8')).token, 'newer-owner')
    await rm(lock.path, { force: true })
  } finally { await rm(dir, { recursive: true, force: true }) }
})
