import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const script = path.join(repo, 'scripts', 'optional-sculta.mjs')

function run(args, extraEnv = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, SCULTA_PATH: '', ...extraEnv },
  })
}

test('optional Sculta probe soft-skips when absent or disabled', () => {
  const result = run(['--json'], { BA_SCULTA_DISABLE: '1' })
  assert.equal(result.status, 0, result.stderr)
  const payload = JSON.parse(result.stdout)
  assert.equal(payload.available, false)
  assert.equal(payload.skipped, true)
  assert.match(payload.reason, /BA_SCULTA_DISABLE/)
})

test('optional Sculta probe reports an explicit bad path as an error, not a skip', () => {
  const result = run(['--json', '--path', path.join(os.tmpdir(), 'does-not-exist-sculta.mjs')])
  assert.equal(result.status, 1)
  const payload = JSON.parse(result.stdout)
  assert.equal(payload.available, false)
  assert.equal(payload.skipped, false)
  assert.match(payload.reason, /does not point to a file/)
})

test('optional Sculta probe reads the version from a local .mjs CLI path', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sculta-probe-'))
  try {
    const fake = path.join(dir, 'sculta.mjs')
    writeFileSync(fake, 'console.log("sculta 9.9.9")\n', 'utf8')
    const result = run(['--json', '--path', fake])
    assert.equal(result.status, 0, result.stderr)
    const payload = JSON.parse(result.stdout)
    assert.equal(payload.available, true)
    assert.equal(payload.skipped, false)
    assert.equal(payload.version, '9.9.9')
    assert.equal(payload.path, fake)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
