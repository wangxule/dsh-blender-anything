import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getEngineInfo, verifyEngineRuntime, ENGINE_RUNTIME_ENV } from '../../src/engine.js'

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const vendorPython = path.join(root, 'vendor', 'python')
const vendorPackage = path.join(vendorPython, 'dsh_blender_runtime')

function withRuntimeEnv(value, run) {
  const previous = process.env[ENGINE_RUNTIME_ENV]
  if (value === undefined) delete process.env[ENGINE_RUNTIME_ENV]
  else process.env[ENGINE_RUNTIME_ENV] = value
  try { return run() } finally {
    if (previous === undefined) delete process.env[ENGINE_RUNTIME_ENV]
    else process.env[ENGINE_RUNTIME_ENV] = previous
    getEngineInfo(true)
  }
}

test('shared runtime selection matches the vendored provenance and verifies source files', () => {
  const vendored = withRuntimeEnv(undefined, () => { const info = getEngineInfo(true); return info })
  assert.equal(vendored.source, 'vendored')
  assert.equal(typeof vendored.manifestSha256, 'string')
  const shared = withRuntimeEnv(vendorPython, () => {
    const info = getEngineInfo(true)
    const verification = verifyEngineRuntime()
    return { info, verification }
  })
  assert.equal(shared.info.source, 'shared')
  assert.equal(shared.info.name, 'dsh_blender_runtime')
  assert.equal(shared.info.treeDigest, vendored.treeDigest)
  assert.equal(shared.info.fileCount, vendored.fileCount)
  assert.equal(shared.info.manifestSha256, null)
  assert.equal(shared.info.sourcePackage, 'shared-runtime')
  assert.equal(shared.info.license, null)
  assert.equal(shared.info.runtimePath, vendorPackage.split(path.sep).join('/'))
  assert.equal(typeof shared.info.kernelVersion, 'string')
  assert.equal(shared.verification.ok, true)
  assert.equal(shared.verification.shared, true)
  assert.equal(shared.verification.treeDigest, vendored.treeDigest)
})

test('relative shared runtime paths resolve against the repository root, not the caller cwd', () => {
  const relativeRoot = path.relative(root, vendorPython)
  const info = withRuntimeEnv(relativeRoot, () => getEngineInfo(true))
  assert.equal(info.source, 'shared')
  assert.equal(info.runtimePath, vendorPackage.split(path.sep).join('/'))
  assert.equal(verifyEngineRuntime().ok, true)
})

test('shared runtime accepts the package directory itself as the env value', () => {
  const info = withRuntimeEnv(vendorPackage, () => getEngineInfo(true))
  assert.equal(info.source, 'shared')
  assert.equal(info.runtimePath, vendorPackage.split(path.sep).join('/'))
})

test('shared runtime provenance is recomputed when runtime files change in place', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-shared-runtime-'))
  try {
    const runtimeCopy = path.join(dir, 'python')
    await cp(vendorPython, runtimeCopy, {
      recursive: true,
      filter: (source) => !source.includes('__pycache__') && !/\.py[co]$/.test(source),
    })
    const first = withRuntimeEnv(runtimeCopy, () => getEngineInfo())
    assert.equal(first.source, 'shared')
    const target = path.join(runtimeCopy, 'dsh_blender_runtime', 'kernel', 'kit.py')
    await writeFile(target, (await readFile(target, 'utf8')) + '\n# review cache probe\n', 'utf8')
    const second = withRuntimeEnv(runtimeCopy, () => getEngineInfo())
    assert.equal(second.fileCount, first.fileCount)
    assert.notEqual(second.treeDigest, first.treeDigest)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('invalid shared runtime paths fail with a direct remedy and vendor remains the default', () => {
  const missing = path.join(root, '.tmp', 'does-not-exist-runtime')
  withRuntimeEnv(missing, () => {
    assert.throws(() => getEngineInfo(true), /Shared precision runtime not found/)
    const verification = verifyEngineRuntime()
    assert.equal(verification.ok, false)
    assert.match(verification.errors[0], /Shared precision runtime not found/)
  })
  const fallback = withRuntimeEnv(undefined, () => { getEngineInfo(true); return verifyEngineRuntime() })
  assert.equal(fallback.ok, true)
  assert.equal(Boolean(fallback.shared), false)
})

