import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'

const SCULTA = process.env.SCULTA_PATH || ''
const skip = SCULTA ? false : 'SCULTA_PATH is not set (optional live Sculta smoke)'

async function liveProject(scriptText) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-sculta-live-'))
  await mkdir(path.join(dir, 'sculta'), { recursive: true })
  await writeFile(path.join(dir, 'sculta', 'main.sculta'), scriptText, 'utf8')
  const run = createTools(normalizeConfig({ scultaPath: SCULTA })).find((definition) => definition.name === 'blender_anything_run')
  const signal = new AbortController().signal
  return { dir, run, signal }
}

test('real Sculta: a plate produces a watertight GLB, PNG and SVG', { skip }, async () => {
  const ctx = await liveProject('units("mm")\nplate = box(64, 32, 6) | cut(cyl(6, 20)) | bevel(vertical, 1.5) | mat("aluminum", color=(0.62, 0.68, 0.72), metallic=0.6, roughness=0.35)\n')
  try {
    const result = await ctx.run.execute({ action: 'sculta', project_dir: ctx.dir, script: 'sculta/main.sculta' }, { signal: ctx.signal })
    assert.equal(result.ok, true, result.summary + ' ' + (result.logTail || ''))
    assert.equal(result.glbReadback.ok, true)
    assert.ok(result.glbReadback.triangleCount > 0)
    assert.equal(result.sculta.version.length > 0, true)
    for (const file of Object.values(result.outputs)) assert.equal((await stat(file)).isFile(), true)
    assert.equal(await stat(result.logPath).then((s) => s.isFile(), () => false), true)
  } finally { await rm(ctx.dir, { recursive: true, force: true }) }
})

test('real Sculta: a shifted Boolean fails strict mode with no published outputs', { skip }, async () => {
  const ctx = await liveProject('body = box(2, 2, 2)\nplug = box(1, 1, 1) | rot(0, 0, 0.00000005)\nbody | add(plug, at=(1.499999, 1, 1.5))\n')
  try {
    const result = await ctx.run.execute({ action: 'sculta', project_dir: ctx.dir, script: 'sculta/main.sculta' }, { signal: ctx.signal })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'SCULTA_STRICT_FAILED')
    assert.equal(result.exitCode, 3)
    assert.match(result.error, /SCULTA_BOOLEAN_APPROXIMATE/)
    assert.equal(await stat(path.join(result.runDir, 'model.glb')).then(() => true, () => false), false)
    assert.equal(await stat(result.logPath).then((s) => s.isFile(), () => false), true)
  } finally { await rm(ctx.dir, { recursive: true, force: true }) }
})
