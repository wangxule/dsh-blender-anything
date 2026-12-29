import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'
import { ENGINE_RUNTIME_ENV } from '../../src/engine.js'

test('doctor labels shared runtime failures and lists both environment and engine failures', async () => {
  const signal = new AbortController().signal
  const previous = process.env[ENGINE_RUNTIME_ENV]
  process.env[ENGINE_RUNTIME_ENV] = path.join(os.tmpdir(), 'ba-missing-shared-runtime-doctor')
  try {
    const config = normalizeConfig({ blenderPath: path.join(os.tmpdir(), 'ba-missing-blender-doctor') })
    const run = createTools(config).find((tool) => tool.name === 'blender_anything_run')
    const doctor = await run.execute({ action: 'doctor' }, { signal })
    assert.equal(doctor.ok, false)
    const engine = doctor.checks.find((check) => check.name === 'precisionEngine')
    assert.ok(engine)
    assert.equal(engine.required, true)
    assert.equal(engine.ok, false)
    assert.match(engine.detail, /^shared runtime could not be loaded: Shared precision runtime not found/)
    const names = doctor.checks.map((check) => check.name)
    assert.ok(names.includes('script:ba_local_metrics.py'))
    assert.ok(names.includes('script:ba_camera.py'))
    assert.equal(names.includes('script:ba_compare.py'), true)
    assert.match(doctor.summary, /precisionEngine/)
    assert.match(doctor.summary, /blender/)
    assert.ok(doctor.warnings.some((warning) => /Precision engine runtime could not be loaded/.test(warning)))
    assert.ok(doctor.nextSteps.some((step) => step.includes('BLENDER_ANYTHING_ENGINE_RUNTIME')))
  } finally {
    if (previous === undefined) delete process.env[ENGINE_RUNTIME_ENV]
    else process.env[ENGINE_RUNTIME_ENV] = previous
  }
})
