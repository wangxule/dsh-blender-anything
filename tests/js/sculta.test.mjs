import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'
import { findScultaCli, probeSculta } from '../../src/sculta.js'

const SUCCESS_SCRIPT = 'units("mm")\nplate = box(64, 32, 6) | cut(cyl(6, 20)) | bevel(vertical, 1.5) | mat("aluminum", color=(0.62, 0.68, 0.72), metallic=0.6, roughness=0.35)\n'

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

function fakeCliSource(logFile, glbBase64, zeroBase64) {
  return [
    "import { writeFileSync, appendFileSync, readFileSync } from 'node:fs'",
    'const args = process.argv.slice(2)',
    "if (args.includes('--version')) { console.log('sculta 0.4.8-test'); process.exit(0) }",
    'appendFileSync(' + JSON.stringify(logFile) + ', JSON.stringify(args) + "\\n")',
    'const script = args[args.length - 1]',
    "const text = readFileSync(script, 'utf8')",
    "const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : null",
    "const png = args.includes('--render') ? args[args.indexOf('--render') + 1] : null",
    "const svg = args.includes('--draw') ? args[args.indexOf('--draw') + 1] : null",
    'const glb = Buffer.from(' + JSON.stringify(glbBase64) + ", 'base64')",
    'const zeroGlb = Buffer.from(' + JSON.stringify(zeroBase64) + ", 'base64')",
    "if (text.includes('STRICT_FAIL_AFTER')) { if (out) writeFileSync(out, glb); if (png) writeFileSync(png, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])); if (svg) writeFileSync(svg, '<svg></svg>'); console.error('ERR: line 1: invariant violation on demo: non-manifold result'); process.exit(3) }",
    "if (text.includes('STRICT_FAIL')) { console.error('ERR: line 1: invariant violation on demo: non-manifold result'); process.exit(3) }",
    "if (text.includes('SLEEP_FOREVER')) { await new Promise((resolve) => setTimeout(resolve, 10000)); process.exit(0) }",
    "if (text.includes('FAIL_EXIT')) { console.error('ERR: simulated Sculta failure'); process.exit(1) }",
    "if (text.includes('BAD_GLB')) { if (out) writeFileSync(out, 'not a glb'); process.exit(0) }",
    'if (out) writeFileSync(out, text.includes("ZERO_GLB") ? zeroGlb : glb)',
    "if (png && !text.includes('NO_PNG')) writeFileSync(png, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))",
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
  await writeFile(fake, fakeCliSource(log, makeGlb(2).toString('base64'), makeGlb(0).toString('base64')), 'utf8')
  const script = path.join(dir, 'sculta', 'main.sculta')
  await writeFile(script, SUCCESS_SCRIPT, 'utf8')
  const config = normalizeConfig({ scultaPath: fake })
  const definitions = createTools(config)
  const run = definitions.find((definition) => definition.name === 'blender_anything_run')
  const review = definitions.find((definition) => definition.name === 'blender_anything_review')
  const signal = new AbortController().signal
  const callRun = (args) => run.execute({ project_dir: dir, ...args }, { signal })
  const callReview = (args) => review.execute({ project_dir: dir, ...args }, { signal })
  const cleanup = () => rm(dir, { recursive: true, force: true })
  return { dir, fake, log, script, config, run, callRun, callReview, cleanup }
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
    assert.match(findScultaCli({ scultaPath: cmd }).reason, /shims cannot be launched|\.cmd/)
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
    assert.ok(Number.isFinite(result.durationMs))
    assert.equal(await readFile(result.scriptSnapshot, 'utf8'), SUCCESS_SCRIPT)
    const calls = (await readFile(ctx.log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
    assert.equal(calls.length, 1)
    assert.ok(calls[0].includes('--strict'))
    assert.ok(calls[0].includes('--critique'))
    assert.ok(calls[0].includes('--scene'))
    assert.ok(!calls[0].includes('--no-strict'))
    assert.equal(calls[0].at(-1), result.scriptSnapshot, 'Sculta runs the frozen snapshot, not a possibly changed source file')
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
    await writeFile(path.join(ctx.dir, '..dotname.sculta'), 'units("mm")\nbox(1, 1, 1)\n', 'utf8')
    const dotted = await ctx.callRun({ action: 'sculta', script: '..dotname.sculta', out: ['glb'] })
    assert.equal(dotted.ok, true, 'a project-root filename beginning with .. is still inside the project: ' + dotted.summary)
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
    assert.ok(Number.isFinite(bad.durationMs))
    await writeFile(ctx.script, 'STRICT_FAIL_AFTER = box(1, 1, 1)\n', 'utf8')
    const wroteThenFailed = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta' })
    assert.equal(wroteThenFailed.ok, false)
    assert.equal(wroteThenFailed.code, 'SCULTA_STRICT_FAILED')
    for (const name of ['model.glb', 'preview.png', 'blueprint.svg']) assert.equal(await stat(path.join(wroteThenFailed.runDir, name)).then(() => true, () => false), false, name + ' must not remain after strict failure')
    assert.equal(await stat(path.join(wroteThenFailed.runDir, '.staging')).then(() => true, () => false), false, 'staging directory must be removed on failure')
    assert.equal(await stat(wroteThenFailed.logPath).then((s) => s.isFile(), () => false), true)
  } finally { await ctx.cleanup() }
})

test('readback failure, timeout and unavailable CLI return clear failures', async () => {
  const ctx = await setup()
  try {
    await writeFile(ctx.script, 'BAD_GLB = box(1, 1, 1)\n', 'utf8')
    const bad = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta' })
    assert.equal(bad.ok, false)
    assert.equal(bad.code, 'SCULTA_READBACK_FAILED')
    assert.ok(Number.isFinite(bad.durationMs))
    await writeFile(ctx.script, 'FAIL_EXIT = box(1, 1, 1)\n', 'utf8')
    const failed = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta' })
    assert.equal(failed.ok, false)
    assert.equal(failed.code, 'SCULTA_FAILED')
    assert.equal(failed.exitCode, 1)
    await writeFile(ctx.script, 'ZERO_GLB = box(1, 1, 1)\n', 'utf8')
    const zero = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta' })
    assert.equal(zero.ok, false)
    assert.equal(zero.code, 'SCULTA_READBACK_FAILED')
    await writeFile(ctx.script, 'NO_PNG = box(1, 1, 1)\n', 'utf8')
    const missingOutput = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta' })
    assert.equal(missingOutput.ok, false)
    assert.equal(missingOutput.code, 'SCULTA_OUTPUT_MISSING')
    assert.match(missingOutput.error, /png/)
    assert.equal(await stat(path.join(missingOutput.runDir, 'model.glb')).then(() => true, () => false), false, 'a missing format must suppress all outputs')
    await writeFile(ctx.script, 'SLEEP_FOREVER = box(1, 1, 1)\n', 'utf8')
    const timeout = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta', timeout_ms: 1000 })
    assert.equal(timeout.ok, false)
    assert.equal(timeout.code, 'SCULTA_TIMEOUT')
    await writeFile(ctx.script, SUCCESS_SCRIPT, 'utf8')
    const availableAgain = await ctx.callRun({ action: 'sculta', script: 'sculta/main.sculta' })
    assert.equal(availableAgain.ok, true, 'sanity: original setup should still be available after the failed attempts')
    const missingConfig = normalizeConfig({ scultaPath: path.join(ctx.dir, 'nope.mjs') })
    const missingRun = createTools(missingConfig).find((definition) => definition.name === 'blender_anything_run')
    const missing = await missingRun.execute({ action: 'sculta', project_dir: ctx.dir, script: 'sculta/main.sculta' }, { signal: new AbortController().signal })
    assert.equal(missing.ok, false)
    assert.equal(missing.code, 'SCULTA_UNAVAILABLE')
    assert.match(missing.summary, /unavailable/i)
    assert.ok(Number.isFinite(missing.durationMs))
  } finally { await ctx.cleanup() }
})

test('abort rejects with signal.reason instead of returning an install hint or failure result', async () => {
  const ctx = await setup()
  try {
    const before = new AbortController()
    before.abort(new Error('stop-before-probe'))
    await assert.rejects(() => ctx.run.execute({ action: 'sculta', project_dir: ctx.dir, script: 'sculta/main.sculta' }, { signal: before.signal }), (error) => error?.message === 'stop-before-probe')
    await writeFile(ctx.script, 'SLEEP_FOREVER = box(1, 1, 1)\n', 'utf8')
    const during = new AbortController()
    const reason = new Error('stop-during-run')
    const pending = ctx.run.execute({ action: 'sculta', project_dir: ctx.dir, script: 'sculta/main.sculta', timeout_ms: 30000 }, { signal: during.signal })
    setTimeout(() => during.abort(reason), 150)
    await assert.rejects(pending, (error) => error === reason)
  } finally { await ctx.cleanup() }
})

test('SCULTA_PATH discovery works and Windows npm shims get an actionable diagnostic instead of ENOENT', async () => {
  const ctx = await setup()
  const previousScul = process.env.SCULTA_PATH
  const previousPath = process.env.PATH
  const previousDisable = process.env.BA_SCULTA_DISABLE
  try {
    delete process.env.BA_SCULTA_DISABLE
    process.env.SCULTA_PATH = ctx.fake
    const envFound = findScultaCli({})
    assert.equal(envFound.path, ctx.fake)
    assert.equal(envFound.command, process.execPath)
    const envProbe = await probeSculta({})
    assert.equal(envProbe.available, true, 'SCULTA_PATH .mjs CLI must work on every platform, including Windows')
    const binDir = path.join(ctx.dir, 'path-bin')
    await mkdir(binDir)
    delete process.env.SCULTA_PATH
    if (process.platform === 'win32') {
      await writeFile(path.join(binDir, 'sculta'), '#!/bin/sh\n', 'utf8')
      await writeFile(path.join(binDir, 'sculta.cmd'), '@echo off\n', 'utf8')
      process.env.PATH = binDir
      const found = findScultaCli({})
      assert.match(found.path, /sculta\.cmd$/)
      assert.match(found.reason, /shims cannot be launched/)
      assert.equal(found.command, undefined, 'a Windows .cmd shim must not be treated as a native executable')
      const probed = await probeSculta({})
      assert.equal(probed.available, false)
      assert.match(probed.reason, /shims cannot be launched/)
    } else {
      const candidate = path.join(binDir, 'sculta')
      await writeFile(candidate, '#!' + process.execPath + '\nconsole.log("sculta 7.7.7")\n', 'utf8')
      await chmod(candidate, 0o755)
      process.env.PATH = binDir + path.delimiter + previousPath
      const found = findScultaCli({})
      assert.equal(found.path, candidate)
      const probed = await probeSculta({})
      assert.equal(probed.available, true)
      assert.equal(probed.version, '7.7.7')
    }
  } finally {
    if (previousScul === undefined) delete process.env.SCULTA_PATH
    else process.env.SCULTA_PATH = previousScul
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
    if (previousDisable === undefined) delete process.env.BA_SCULTA_DISABLE
    else process.env.BA_SCULTA_DISABLE = previousDisable
    await ctx.cleanup()
  }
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
    const missingProject = await ctx.callRun({ action: 'doctor', project_dir: path.join(ctx.dir, 'not-created-yet') })
    assert.equal(missingProject.sculta.available, true, 'doctor probe must not use a non-existent project_dir as cwd')
    assert.equal(missingProject.sculta.version, '0.4.8-test')
  } finally { await ctx.cleanup() }
})
