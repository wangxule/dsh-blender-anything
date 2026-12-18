import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'
import { findScultaCli, probeSculta } from '../../src/sculta.js'

function makeGlb(triangleCount = 2) {
  const json = {
    asset: { version: '2.0', generator: 'fake sculta test' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [{ count: 3 }, { count: triangleCount * 3 }],
    materials: [{ name: 'fake' }],
  }
  const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8')
  const padded = Buffer.concat([jsonBytes, Buffer.alloc((4 - (jsonBytes.length % 4)) % 4, 0x20)])
  const bin = Buffer.alloc(16)
  const length = 12 + 8 + padded.length + 8 + bin.length
  const out = Buffer.alloc(length)
  out.write('glTF', 0, 'ascii')
  out.writeUInt32LE(2, 4)
  out.writeUInt32LE(length, 8)
  out.writeUInt32LE(padded.length, 12)
  out.write('JSON', 16, 'ascii')
  padded.copy(out, 20)
  const offset = 20 + padded.length
  out.writeUInt32LE(bin.length, offset)
  out.write('BIN\0', offset + 4, 'ascii')
  bin.copy(out, offset + 8)
  return out
}

function fakeCliSource(logFile, glbBase64) {
  return [
    "import { writeFileSync, appendFileSync, readFileSync } from 'node:fs'",
    'const args = process.argv.slice(2)',
    "if (args.includes('--version')) { console.log('sculta 0.4.8-test'); process.exit(0) }",
    'appendFileSync(' + JSON.stringify(logFile) + ', JSON.stringify(args) + "\\n")',
    'const script = args[args.length - 1]',
    "const text = readFileSync(script, 'utf8')",
    "if (text.includes('STRICT_FAIL')) { console.error('ERR: line 1: invariant violation on demo: non-manifold result'); process.exit(3) }",
    "if (text.includes('SLEEP_FOREVER')) { await new Promise((resolve) => setTimeout(resolve, 10000)); process.exit(0) }",
    "const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : null",
    "if (text.includes('BAD_GLB')) { if (out) writeFileSync(out, 'not a glb'); process.exit(0) }",
    'const glb = Buffer.from(' + JSON.stringify(glbBase64) + ", 'base64')",
    'if (out) writeFileSync(out, glb)',
    "const png = args.includes('--render') ? args[args.indexOf('--render') + 1] : null",
    "if (png) writeFileSync(png, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))",
    "const svg = args.includes('--draw') ? args[args.indexOf('--draw') + 1] : null",
    "if (svg) writeFileSync(svg, '<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>')",
    'process.exit(0)',
    '',
  ].join('\n')
}

async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-sculta-'))
  await mkdir(path.join(dir, 'sculta'), { recursive: true })
  const fake = path.join(dir, 'sculta-fake.mjs')
  const log = path.join(dir, 'sculta-calls.log')
  await writeFile(fake, fakeCliSource(log, makeGlb(2).toString('base64')), 'utf8')
  const script = path.join(dir, 'sculta', 'main.sculta')
  await writeFile(script, 'units("mm")\nflange = box(80, 40, 8) | cut(cyl(10, 20))\n', 'utf8')
  const config = normalizeConfig({ scultaPath: fake })
  const definitions = createTools(config)
  const run = definitions.find((definition) => definition.name === 'blender_anything_run')
  const review = definitions.find((definition) => definition.name === 'blender_anything_review')
  const signal = new AbortController().signal
  const callRun = (args) => run.execute({ project_dir: dir, ...args }, { signal })
  const callReview = (args) => review.execute({ project_dir: dir, ...args }, { signal })
  const cleanup = () => rm(dir, { recursive: true, force: true })
  return { dir, fake, log, script, config, callRun, callReview, cleanup }
}

test('Sculta probe reports a fake CLI version and keeps absence non-fatal', async () => {
  const ctx = await setup()
  try {
    const found = findScultaCli(ctx.config)
    assert.equal(found.path, ctx.fake)
    assert.equal(found.skipped, false)
    const probe = await probeSculta(ctx.config)
    assert.equal(probe.available, true)
    assert.equal(probe.version, '0.4.8-test')
    assert.equal(probe.skipped, false)
    const missing = await probeSculta(normalizeConfig({ scultaPath: path.join(ctx.dir, 'missing-sculta.mjs') }))
    assert.equal(missing.available, false)
    assert.equal(missing.skipped, false)
    const cmd = path.join(ctx.dir, 'sculta.cmd')
    await writeFile(cmd, 'echo hi\n', 'utf8')
    assert.match(findScultaCli({ scultaPath: cmd }).reason, /\.cmd\/\.bat/)
    const previous = process.env.BA_SCULTA_DISABLE
    process.env.BA_SCULTA_DISABLE = '1'
    try {
      const disabled = await probeSculta(ctx.config)
      assert.equal(disabled.available, false)
      assert.equal(disabled.skipped, true)
      assert.match(disabled.reason, /BA_SCULTA_DISABLE/)
    } finally {
      if (previous === undefined) delete process.env.BA_SCULTA_DISABLE
      else process.env.BA_SCULTA_DISABLE = previous
    }
  } finally { await ctx.cleanup() }
})

test('action=sculta runs strict Sculta, publishes files, reads the GLB and records state/timeline', async () => {
  const ctx = await setup()
  try {
    const result = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta' })
    assert.equal(result.ok, true, result.summary + ' ' + (result.logTail || ''))
    assert.equal(result.action, 'sculta')
    assert.match(result.runId, /^sculta-/)
    assert.equal(result.glbReadback.ok, true)
    assert.equal(result.glbReadback.triangleCount, 2)
    assert.deepEqual(Object.keys(result.outputs).sort(), ['glb', 'png', 'svg'])
    for (const file of Object.values(result.outputs)) assert.equal((await stat(file)).isFile(), true)
    assert.equal((await stat(result.scriptSnapshot)).isFile(), true)
    assert.equal(result.scriptSha256.length, 64)
    const calls = (await readFile(ctx.log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
    assert.equal(calls.length, 1)
    assert.ok(calls[0].includes('--strict'))
    assert.ok(calls[0].includes('--critique'))
    assert.ok(calls[0].includes('--scene'))
    assert.ok(!calls[0].includes('--no-strict'))
    const state = JSON.parse(await readFile(path.join(ctx.dir, 'project.json'), 'utf8'))
    assert.equal(state.latestSculta.runId, result.runId)
    assert.equal(state.latestSculta.glbReadback.triangleCount, 2)
    assert.equal(state.latestSculta.outputs.glb, 'sculta/runs/' + result.runId + '/model.glb')
    assert.equal(state.timeline.at(-1).kind, 'sculta')
    assert.equal(state.timeline.at(-1).ok, true)
    assert.equal(state.timeline.at(-1).data.triangleCount, 2)
    const status = await ctx.callReview({ action: 'status' })
    assert.equal(status.state.sculta.runId, result.runId)
    assert.equal(status.acceptance.ok, false, 'Sculta must not change the six-check acceptance gate')
  } finally { await ctx.cleanup() }
})

test('action=sculta out subset requires glb and does not request omitted formats', async () => {
  const ctx = await setup()
  try {
    const result = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta', out: ['glb'] })
    assert.equal(result.ok, true, result.summary)
    assert.deepEqual(Object.keys(result.outputs), ['glb'])
    const args = JSON.parse((await readFile(ctx.log, 'utf8')).trim().split('\n')[0])
    assert.ok(!args.includes('--render'))
    assert.ok(!args.includes('--draw'))
    await assert.rejects(() => ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta', out: ['png'] }), /include glb/)
    await assert.rejects(() => ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta', out: ['glb', 'glb'] }), /duplicates/)
    await assert.rejects(() => ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta', out: ['glb', 'obj'] }), /must be one of|unsupported format/)
    await assert.rejects(() => ctx.callRun({ action: 'sculta', script: '../outside.sculta' }), /inside the project/)
    await assert.rejects(() => ctx.callRun({ action: 'sculta', script: 'sculta/missing.sculta' }), /not found/)
  } finally { await ctx.cleanup() }
})

test('strict failure publishes no outputs, leaves log/summary and preserves latestSculta', async () => {
  const ctx = await setup()
  try {
    const good = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta' })
    assert.equal(good.ok, true)
    await writeFile(ctx.script, 'STRICT_FAIL = box(1, 1, 1)\n', 'utf8')
    const bad = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta' })
    assert.equal(bad.ok, false)
    assert.equal(bad.code, 'SCULTA_STRICT_FAILED')
    assert.match(bad.summary, /strict evaluation failed/i)
    assert.match(bad.error, /invariant violation/)
    assert.equal(await stat(path.join(bad.runDir, 'model.glb')).then(() => true, () => false), false)
    assert.equal(await stat(path.join(bad.runDir, 'preview.png')).then(() => true, () => false), false)
    assert.equal(await stat(path.join(bad.runDir, 'blueprint.svg')).then(() => true, () => false), false)
    assert.equal(await stat(bad.logPath).then((s) => s.isFile(), () => false), true)
    assert.equal(await stat(bad.summaryPath).then((s) => s.isFile(), () => false), true)
    const summary = JSON.parse(await readFile(bad.summaryPath, 'utf8'))
    assert.equal(summary.ok, false)
    assert.equal(summary.code, 'SCULTA_STRICT_FAILED')
    const state = JSON.parse(await readFile(path.join(ctx.dir, 'project.json'), 'utf8'))
    assert.equal(state.latestSculta.runId, good.runId)
    assert.equal(state.timeline.at(-1).kind, 'sculta')
    assert.equal(state.timeline.at(-1).ok, false)
  } finally { await ctx.cleanup() }
})

test('readback failure, timeout and unavailable CLI return clear failures', async () => {
  const ctx = await setup()
  try {
    await writeFile(ctx.script, 'BAD_GLB = box(1, 1, 1)\n', 'utf8')
    const bad = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta' })
    assert.equal(bad.ok, false)
    assert.equal(bad.code, 'SCULTA_READBACK_FAILED')
    await writeFile(ctx.script, 'SLEEP_FOREVER = box(1, 1, 1)\n', 'utf8')
    const timeout = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta', timeout_ms: 1000 })
    assert.equal(timeout.ok, false)
    assert.equal(timeout.code, 'SCULTA_TIMEOUT')
    await writeFile(ctx.script, 'units("mm")\nflange = box(80, 40, 8)\n', 'utf8')
    const availableAgain = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta' })
    assert.equal(availableAgain.ok, true, 'sanity: original setup should still be available after the failed attempts')
    const missingConfig = normalizeConfig({ scultaPath: path.join(ctx.dir, 'nope.mjs') })
    const missingRun = createTools(missingConfig).find((definition) => definition.name === 'blender_anything_run')
    const missing = await missingRun.execute({ action: 'sculta', project_dir: ctx.dir, script: 'sculta/main.sculta' }, { signal: new AbortController().signal })
    assert.equal(missing.ok, false)
    assert.equal(missing.code, 'SCULTA_UNAVAILABLE')
    assert.match(missing.summary, /unavailable/i)
  } finally { await ctx.cleanup() }
})

test('doctor adds sculta as an optional check and does not change required ok', async () => {
  const ctx = await setup()
  try {
    const doctor = await ctx.callRun({ action: 'doctor' })
    assert.equal(doctor.sculta.available, true)
    assert.equal(doctor.sculta.version, '0.4.8-test')
    const check = doctor.checks.find((item) => item.name === 'sculta')
    assert.ok(check)
    assert.equal(check.required, false)
    assert.equal(check.ok, true)
    const requiredOk = doctor.checks.filter((item) => item.required).every((item) => item.ok)
    assert.equal(doctor.ok, requiredOk)
  } finally { await ctx.cleanup() }
})
