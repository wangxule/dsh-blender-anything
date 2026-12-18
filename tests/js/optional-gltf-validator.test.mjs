import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

test('optional glTF validator soft-skips when gltf-validator is absent', () => {
  const result = spawnSync(process.execPath, [path.join(repo, 'scripts', 'optional-gltf-validator.mjs'), 'missing.glb', '--json'], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, BA_GLTF_VALIDATOR_DISABLE: '1' },
  })
  assert.equal(result.status, 0, result.stderr)
  const payload = JSON.parse(result.stdout)
  assert.equal(payload.available, false)
  assert.equal(payload.skipped, true)
  assert.match(payload.reason, /gltf-validator is not installed/)
})
