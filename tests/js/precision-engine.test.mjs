import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  classifyEngineTask,
  engineCallAction,
  engineCatalogView,
  engineHelpView,
  findContractEngineOperation,
  getEngineCatalog,
  getEngineInfo,
  getEngineOperation,
  hashJson,
  runBuildEngineChecks,
  verifyEngineRuntime,
} from '../../src/engine.js'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'

const EXPECTED_FAMILIES = ['reference', 'fit', 'planning', 'audit', 'assembly', 'visual']
const EXPECTED_COUNTS = { reference: 10, fit: 1, planning: 10, audit: 9, assembly: 3, visual: 6 }
const EXPECTED_CONTRACT_OPS = [
  'audit_mesh', 'audit_scene', 'audit_duplicates', 'audit_connectivity',
  'audit_gate', 'audit_overlap', 'audit_interference',
  'clear_check', 'asm_scan', 'asm_gate',
]
const NON_CONTRACT_OPS = ['audit_measure', 'audit_drift', 'visualreport_report', 'qc_compare', 'img_probe', 'shapesolve_solve', 'human_measure', 'img_digest']

test('getEngineCatalog exposes six families, ten contract operations and denyArgs', () => {
  const catalog = getEngineCatalog()
  assert.equal(catalog.schemaVersion, 1)
  assert.deepEqual(Object.keys(catalog.families), EXPECTED_FAMILIES)
  assert.deepEqual(Object.fromEntries(Object.entries(catalog.families).map(([name, family]) => [name, Object.keys(family.ops).length])), EXPECTED_COUNTS)
  assert.deepEqual(catalog.denyArgs, ['file', 'file_a', 'file_b', 'manifest'])
  assert.match(catalog.buildOnly.note, /not available through this engine tool/)
  assert.ok(Array.isArray(catalog.buildOnly.examples) && catalog.buildOnly.examples.length > 0)
  const contractOps = []
  let total = 0
  for (const [familyName, family] of Object.entries(catalog.families)) {
    assert.equal(typeof family.description, 'string')
    for (const [op, entry] of Object.entries(family.ops)) {
      total += 1
      if (entry.contract !== true) continue
      contractOps.push(op)
      assert.equal(entry.mode, 'scene', op + ' must read the saved scene')
      assert.equal(typeof entry.verdict, 'string', op + ' must have a verdict rule')
      assert.equal(entry.outputs, undefined, op + ' must not write managed outputs')
      assert.match(entry.address, /^[a-z0-9_]+\.[a-z0-9_]+$/)
      assert.equal(typeof entry.signature, 'string')
      assert.equal(typeof entry.summary, 'string')
      assert.ok(['audit', 'assembly'].includes(familyName), op + ' must be an audit/assembly read-only check')
    }
  }
  assert.equal(total, 39)
  assert.deepEqual(contractOps.sort(), [...EXPECTED_CONTRACT_OPS].sort())
  assert.equal(contractOps.length, 10)
  for (const op of EXPECTED_CONTRACT_OPS) {
    const entry = findContractEngineOperation(op)
    assert.ok(entry, 'missing contract op ' + op)
    assert.equal(entry.name, op)
    assert.equal(entry.contract, true)
    assert.equal(entry.verdict, op === 'audit_scene' ? 'audit_clean' : op)
    assert.ok(catalog.families[entry.family].ops[op])
  }
  const mesh = findContractEngineOperation('audit_mesh')
  assert.equal(mesh.family, 'audit')
  assert.equal(mesh.address, 'workflow.audit')
  assert.equal(mesh.op, 'mesh')
  assert.equal(mesh.mode, 'scene')
  const clearance = findContractEngineOperation('clear_check')
  assert.equal(clearance.family, 'assembly')
  assert.equal(clearance.address, 'assembly.clearance')
  assert.equal(clearance.op, 'check')
  const gate = findContractEngineOperation('asm_gate')
  assert.equal(gate.family, 'assembly')
  assert.equal(gate.address, 'assembly.assembly')
  assert.equal(gate.op, 'gate')
  for (const op of [...NON_CONTRACT_OPS, 'not_an_op']) {
    assert.equal(findContractEngineOperation(op), null, op + ' must not be a contract operation')
  }
})

test('engineCatalogView and engineHelpView expose contract metadata without starting Blender', () => {
  const info = getEngineInfo()
  const view = engineCatalogView({})
  assert.equal(view.ok, true)
  assert.equal(view.action, 'catalog')
  assert.match(view.summary, /39 operation\(s\)/)
  assert.deepEqual(Object.keys(view.families), EXPECTED_FAMILIES)
  assert.equal(view.engine.treeDigest, info.treeDigest)
  assert.deepEqual(view.buildOnly, getEngineCatalog().buildOnly)
  assert.equal(Object.keys(view.families.audit.ops).length, 9)
  assert.equal(view.families.audit.ops.audit_mesh.mode, 'scene')
  assert.equal(view.families.audit.ops.audit_mesh.contract, true)
  assert.equal(view.families.audit.ops.audit_mesh.verdict, 'audit_mesh')
  assert.equal(typeof view.families.audit.ops.audit_mesh.summary, 'string')
  assert.equal(view.families.audit.ops.audit_measure.contract, false)
  assert.equal(view.families.audit.ops.audit_measure.verdict, null)
  assert.equal(view.families.reference.ops.img_probe.contract, false)
  assert.equal(view.families.visual.ops.visualreport_report.verdict, 'visualreport')
  assert.equal(view.families.visual.ops.visualreport_report.contract, false)
  assert.throws(() => engineCatalogView({ family: 'nope' }), /Unknown engine family "nope"/)
  const auditOnly = engineCatalogView({ family: 'audit' })
  assert.deepEqual(Object.keys(auditOnly.families), ['audit'])
  assert.match(auditOnly.summary, /9 operation\(s\)/)
  const help = engineHelpView({ family: 'audit', op: 'audit_mesh' })
  assert.equal(help.ok, true)
  assert.equal(help.action, 'help')
  assert.match(help.summary, /^audit\.audit_mesh: /)
  assert.equal(help.operation.name, 'audit.audit_mesh')
  assert.equal(help.operation.family, 'audit')
  assert.equal(help.operation.address, 'workflow.audit')
  assert.equal(help.operation.contract, true)
  assert.equal(help.operation.mode, 'scene')
  assert.equal(help.operation.verdict, 'audit_mesh')
  assert.equal(typeof help.operation.signature, 'string')
  assert.match(help.usage.call, /action=call/)
  assert.match(help.usage.scene, /read-only/)
  assert.equal(engineHelpView({ op: 'audit_mesh' }).operation.family, 'audit')
  const familyHelp = engineHelpView({ family: 'audit' })
  assert.equal(familyHelp.family.name, 'audit')
  assert.equal(Object.keys(familyHelp.family.ops).length, 9)
  assert.match(familyHelp.summary, /Engine family audit: 9 operation\(s\)/)
  const topHelp = engineHelpView({})
  assert.deepEqual(topHelp.families, EXPECTED_COUNTS)
  assert.deepEqual(topHelp.denyArgs, ['file', 'file_a', 'file_b', 'manifest'])
  assert.match(topHelp.usage.catalog, /action=catalog/)
  assert.match(topHelp.usage.receipts, /evidence\/engine\/call-NN-<op>\.json/)
  assert.match(topHelp.usage.verdicts, /gate operations report execution=completed\/failed\/unavailable and verdict=pass\/fail/)
  assert.match(topHelp.usage.generation, /build\.py/)
  assert.throws(() => engineHelpView({ op: 'nope' }), /Unknown engine operation "nope"/)
  assert.throws(() => engineHelpView({ family: 'nope' }), /Unknown engine family "nope"/)
  assert.throws(() => engineHelpView({ family: 'audit', op: 'img_probe' }), /Unknown engine operation audit\.img_probe/)
})

const GATE_CASES = [
  { rule: 'audit_mesh', pass: { ok: true, clean: true, state: 'pass', analysis: { incomplete_objects: 0 } }, fail: { ok: true, clean: false, verdict: 'fail', reason: 'open boundaries' }, failError: 'open boundaries' },
  { rule: 'audit_clean', pass: { ok: true, clean: true, verdict: 'pass' }, fail: { ok: true, clean: false, state: 'fail', reason: 'loose geometry' }, failError: 'loose geometry' },
  { rule: 'audit_duplicates', pass: { ok: true, count: { materials: 0, meshes: 0 } }, fail: { ok: true, count: { materials: 1, meshes: 0 }, reason: 'duplicate datablocks' }, failError: 'duplicate datablocks' },
  { rule: 'audit_connectivity', pass: { ok: true, analyzed: true, gate: { ok: true, state: 'pass' } }, fail: { ok: true, analyzed: true, gate: { ok: false, state: 'fail', reason: 'island detected' } }, failError: 'island detected' },
  { rule: 'audit_connectivity', pass: { ok: true, per_object: true, verdict: 'pass', failed_objects: [], degraded_objects: [] }, fail: { ok: true, per_object: true, verdict: 'fail', failed_objects: ['Base'], degraded_objects: [], reason: 'one part disconnected' }, failError: 'one part disconnected' },
  { rule: 'audit_gate', pass: { ok: true, state: 'pass' }, fail: { ok: true, state: 'fail', reason: 'gate failed' }, failError: 'gate failed' },
  { rule: 'audit_overlap', pass: { ok: true, analyzed: true, pair_count: 0 }, fail: { ok: true, analyzed: true, pair_count: 4, reason: 'overlap found' }, failError: 'overlap found' },
  { rule: 'audit_interference', pass: { ok: true, analyzed: true, verdict: 'refuted' }, fail: { ok: true, analyzed: true, verdict: 'supported', reason: 'intersects' }, failError: 'interference verdict is supported; intersects' },
  { rule: 'clear_check', pass: { ok: true, verdict: 'pass', pairs: [] }, fail: { ok: true, verdict: 'fail', pairs: [{ a: 1 }], reason: 'clearance 0.2 mm' }, failError: 'clearance 0.2 mm' },
  { rule: 'asm_scan', pass: { ok: true, analyzed: true, verdict: 'pass', readonly: true }, fail: { ok: true, analyzed: true, verdict: 'fail', readonly: true, reason: 'unregistered part' }, failError: 'unregistered part' },
  { rule: 'asm_gate', pass: { ok: true, analyzed: true, verdict: 'pass', export_allowed: true }, fail: { ok: true, analyzed: true, verdict: 'pass', export_allowed: false, reason: 'not exportable' }, failError: 'not exportable' },
  { rule: 'visualreport', pass: { verdict: 'pass' }, fail: { ok: true, verdict: 'fail', reason: 'visible drift' }, failError: 'visible drift' },
]

test('classifyEngineTask evaluates every gate rule for pass and fail', () => {
  const run = { executed: true }
  for (const gateCase of GATE_CASES) {
    const entry = { verdict: gateCase.rule }
    const passed = classifyEngineTask(run, { executed: true, result: gateCase.pass }, entry)
    assert.deepEqual(passed, { execution: 'completed', verdict: 'pass', error: null }, gateCase.rule + ' pass')
    const failed = classifyEngineTask(run, { executed: true, result: gateCase.fail }, entry)
    assert.equal(failed.execution, 'completed', gateCase.rule + ' fail execution')
    assert.equal(failed.verdict, 'fail', gateCase.rule + ' fail verdict')
    assert.equal(failed.error, gateCase.failError, gateCase.rule + ' fail reason')
  }
})

test('classifyEngineTask gate rules reject results missing required fields or contradicting pass fields', () => {
  const run = { executed: true }
  const cases = [
    [{ verdict: 'audit_mesh' }, { ok: true, clean: true, state: 'pass', analysis: { incomplete_objects: 2 } }, 'completed', 'mesh audit reported defects'],
    [{ verdict: 'audit_clean' }, { ok: true, clean: true }, 'completed', 'scene audit reported defects'],
    [{ verdict: 'audit_duplicates' }, { ok: true }, 'failed', 'result did not include the fields required for this verdict'],
    [{ verdict: 'audit_duplicates' }, { ok: true, count: { materials: 0, meshes: 1 } }, 'completed', 'duplicate-named datablocks were found'],
    [{ verdict: 'audit_connectivity' }, { ok: true, analyzed: false, gate: { ok: true, state: 'pass' } }, 'completed', 'connectivity gate did not pass'],
    [{ verdict: 'audit_connectivity' }, { ok: true, per_object: true, verdict: 'pass' }, 'failed', 'result did not include the fields required for this verdict'],
    [{ verdict: 'audit_connectivity' }, { ok: true, per_object: true, verdict: 'pass', failed_objects: ['Base'], degraded_objects: [] }, 'completed', 'per-object connectivity analysis reported failed or degraded objects'],
    [{ verdict: 'audit_connectivity' }, { ok: true, per_object: true, verdict: 'pass', failed_objects: [], degraded_objects: ['Base'] }, 'completed', 'per-object connectivity analysis reported failed or degraded objects'],
    [{ verdict: 'audit_gate' }, { ok: true, state: 'pass', ship_ok: false }, 'completed', 'audit gate did not pass'],
    [{ verdict: 'audit_overlap' }, { ok: true, analyzed: false, pair_count: 0 }, 'completed', 'overlapping triangle pairs were found or analysis was incomplete'],
    [{ verdict: 'audit_interference' }, { ok: true, analyzed: false, verdict: 'refuted' }, 'completed', 'interference verdict is refuted; no interference was not established'],
    [{ verdict: 'clear_check' }, { ok: true, verdict: 'pass', pairs: 'not-an-array' }, 'failed', 'result did not include the fields required for this verdict'],
    [{ verdict: 'asm_scan' }, { ok: true, analyzed: true, verdict: 'pass', readonly: false }, 'completed', 'assembly scan verdict is pass'],
    [{ verdict: 'asm_gate' }, { ok: true, analyzed: true, verdict: 'pass', export_allowed: false }, 'completed', 'assembly gate verdict is pass'],
    [{ verdict: 'visualreport' }, { ok: false, verdict: 'pass', reason: 'report failed' }, 'completed', 'report failed'],
    [{ verdict: 'not_a_rule' }, { ok: true }, 'failed', 'result did not include the fields required for this verdict'],
  ]
  for (const [entry, result, execution, error] of cases) {
    assert.deepEqual(classifyEngineTask(run, { executed: true, result }, entry), { execution, verdict: 'fail', error }, JSON.stringify({ entry, result }))
  }
})

test('classifyEngineTask separates unavailable, failed and completed analysis tasks', () => {
  assert.deepEqual(classifyEngineTask(undefined, undefined, {}), { execution: 'unavailable', verdict: null, error: 'engine process did not run' })
  assert.deepEqual(classifyEngineTask({ executed: false }, undefined, { verdict: 'audit_mesh' }), { execution: 'unavailable', verdict: 'unavailable', error: 'engine process did not run' })
  assert.deepEqual(classifyEngineTask({ executed: false, error: 'spawn failed' }, undefined, { verdict: 'audit_mesh' }), { execution: 'unavailable', verdict: 'unavailable', error: 'spawn failed' })
  assert.deepEqual(classifyEngineTask({ executed: true }, { executed: false, error: 'task crashed' }, { verdict: 'audit_mesh' }), { execution: 'failed', verdict: 'fail', error: 'task crashed' })
  assert.deepEqual(classifyEngineTask({ executed: true, error: 'runner error' }, { executed: false }, {}), { execution: 'failed', verdict: null, error: 'runner error' })
  assert.deepEqual(classifyEngineTask({ executed: true }, undefined, { verdict: 'audit_mesh' }), { execution: 'failed', verdict: 'fail', error: 'engine task did not execute' })
  assert.deepEqual(classifyEngineTask({ executed: true }, { executed: true, result: null }, { verdict: 'audit_mesh' }), { execution: 'failed', verdict: 'fail', error: 'engine task returned no object result' })
  assert.deepEqual(classifyEngineTask({ executed: true }, { executed: true, result: [] }, {}), { execution: 'failed', verdict: null, error: 'engine task returned no object result' })
  assert.deepEqual(classifyEngineTask({ executed: true }, { executed: true, result: { ok: true, count: 3 } }, {}), { execution: 'completed', verdict: null, error: null })
  assert.deepEqual(classifyEngineTask({ executed: true }, { executed: true, result: { ok: true, verdict: 'fail' } }, { verdict: null }), { execution: 'completed', verdict: null, error: null }, 'analysis tasks ignore result.verdict')
  assert.deepEqual(classifyEngineTask({ executed: true }, { executed: true, result: { ok: true, error: 'ignored' } }, undefined), { execution: 'completed', verdict: null, error: null })
  assert.deepEqual(classifyEngineTask({ executed: true }, { executed: true, result: { ok: false, error: 'bad input' } }, {}), { execution: 'failed', verdict: null, error: 'bad input' })
  assert.deepEqual(classifyEngineTask({ executed: true }, { executed: true, result: { error: 'only error' } }, {}), { execution: 'failed', verdict: null, error: 'only error' })
  assert.deepEqual(classifyEngineTask({ executed: true }, { executed: true, result: { ok: false } }, {}), { execution: 'failed', verdict: null, error: 'engine operation returned ok=false' })
  assert.deepEqual(classifyEngineTask({ executed: true }, { executed: true, result: { ok: false, reason: 'reported reason' } }, {}), { execution: 'failed', verdict: null, error: 'reported reason' })
  assert.deepEqual(classifyEngineTask({ executed: true }, { executed: true, result: { ok: true, clean: true, state: 'pass' } }, { verdict: 'audit_mesh' }), { execution: 'completed', verdict: 'pass', error: null })
})

test('verifyEngineRuntime and getEngineInfo agree on the vendored runtime; hashJson is canonical', () => {
  const runtime = verifyEngineRuntime()
  assert.equal(runtime.ok, true, runtime.errors.join('; '))
  assert.deepEqual(runtime.errors, [])
  assert.equal(runtime.manifest.schemaVersion, 1)
  assert.equal(runtime.manifest.name, 'dsh_blender_runtime')
  assert.ok(Array.isArray(runtime.manifest.files) && runtime.manifest.files.length > 0)
  assert.equal(runtime.manifest.fileCount, runtime.manifest.files.length)
  assert.match(runtime.treeDigest, /^sha256:[0-9a-f]{64}$/)
  const info = getEngineInfo()
  assert.equal(info.name, 'dsh_blender_runtime')
  assert.equal(typeof info.version, 'string')
  assert.equal(info.license, 'BSD-3-Clause')
  assert.equal(info.treeDigest, runtime.treeDigest)
  assert.match(info.manifestSha256, /^[0-9a-f]{64}$/)
  assert.equal(info.runtimePath, 'vendor/python/dsh_blender_runtime')
  assert.equal(info.fileCount, runtime.manifest.fileCount)
  assert.equal(info.sourcePackage, runtime.manifest.upstream.package)
  const copy = getEngineInfo()
  copy.treeDigest = 'mutated'
  assert.equal(getEngineInfo().treeDigest, runtime.treeDigest, 'getEngineInfo returns a defensive copy')
  assert.equal(hashJson({ b: 1, a: { d: 2, c: 3 } }), hashJson({ a: { c: 3, d: 2 }, b: 1 }))
  assert.notEqual(hashJson({ a: 1 }), hashJson({ a: 2 }))
  assert.notEqual(hashJson([1, 2]), hashJson([2, 1]))
  assert.match(hashJson({}), /^[0-9a-f]{64}$/)
})

test('createTools exposes five tools with the engine schema and contract-aware descriptions', () => {
  const tools = createTools(normalizeConfig({}))
  assert.deepEqual(tools.map((tool) => tool.name), [
    'blender_anything_ingest', 'blender_anything_plan', 'blender_anything_engine', 'blender_anything_run', 'blender_anything_review',
  ])
  for (const tool of tools) {
    assert.equal(typeof tool.description, 'string')
    assert.equal(tool.parameters.type, 'object')
    assert.ok(Array.isArray(tool.parameters.required))
    assert.equal(typeof tool.output.render, 'function')
    assert.equal(typeof tool.execute, 'function')
  }
  const engine = tools[2]
  assert.deepEqual(engine.parameters.required, ['action'])
  assert.deepEqual(engine.parameters.properties.action.enum, ['catalog', 'help', 'call'])
  assert.equal(engine.parameters.properties.action.type, 'string')
  assert.match(engine.parameters.properties.family.description, /reference, fit, planning, audit, assembly, visual/)
  assert.match(engine.parameters.properties.family.description, /Required for call/)
  assert.equal(engine.parameters.properties.op.type, 'string')
  assert.match(engine.parameters.properties.op.description, /Operation name within the family/)
  assert.ok(engine.parameters.properties.args)
  assert.match(engine.parameters.properties.args.description, /out\/out_dir/)
  assert.equal(engine.parameters.properties.project_dir.type, 'string')
  assert.match(engine.parameters.properties.project_dir.description, /Required for call/)
  assert.equal(engine.parameters.properties.timeout_ms.type, 'integer')
  assert.match(engine.parameters.properties.timeout_ms.description, /1000-600000/)
  const engineDescription = engine.description
  assert.match(engineDescription, /Read-only reference analysis/)
  assert.match(engineDescription, /action=catalog lists families and operations without Blender/)
  assert.match(engineDescription, /action=help returns signatures, modes and constraints/)
  assert.match(engineDescription, /action=call runs one operation in a fresh headless Blender process/)
  assert.match(engineDescription, /Gate operations report a verdict \(pass\/fail\)/)
  assert.match(engineDescription, /analysis operations report completion and numbers but no quality verdict/)
  assert.match(engineDescription, /evidence\/engine\/call-NN-<op>\.json/)
  assert.match(engineDescription, /scene operations read scene\.blend read-only and verify its hash/)
  assert.match(engineDescription, /build-only/)
  assert.match(engineDescription, /args must be a JSON object/)
  assert.match(engineDescription, /output-path arguments and file selectors are rejected/)
  assert.match(engineDescription, /1000-600000 \(default 120000\)/)
  const plan = tools[1]
  assert.match(plan.description, /contract\?:/)
  assert.match(plan.description, /engineChecks\?:/)
  assert.match(plan.description, /Tag a measured pair with both part and dimension/)
  assert.match(plan.parameters.properties.pairs.description, /part and dimension must be supplied together/)
  assert.match(plan.parameters.properties.pairs.description, /up to 16/)
  const run = tools[3]
  assert.match(run.description, /runs automatic AABB plus part-frame OBB measurement and build-stage plan\.contract engineChecks/)
  assert.match(run.description, /writes an evidence lock binding plan, references, build inputs\/script, scene, renders, engine receipts and toolchain/)
  assert.match(run.description, /plan\.contract exists it is evaluated before any deliverable is created/)
  assert.match(run.description, /CONTRACT_NOT_MET with no deliverables written/)
  assert.match(run.description, /advisory failures only warn/)
  const review = tools[4]
  assert.match(review.description, /action=status reports the checklist \(including meshAudit and, when plan\.contract exists, the evaluated contract with per-check results\)/)
  assert.match(review.description, /pair refs bound to the current evidence lock/)
  assert.match(review.description, /critic_prepare builds an immutable blind critic packet/)
  assert.match(review.description, /controls are recorded only in reviews\/critic-provenance\.json/)
  assert.match(review.description, /critic_record validates and records an independent reviewer verdict/)
  assert.match(review.description, /carry_forward snapshots all open defects into the round/)
  assert.match(review.description, /bound to the current lock\/review/)
  assert.equal(review.parameters.properties.carry_forward.type, 'boolean')
  assert.match(review.parameters.properties.carry_forward.description, /Default false/)
  assert.equal(review.parameters.properties.controls.type, 'integer')
  assert.match(review.parameters.properties.controls.description, /0-2/)
  assert.deepEqual(review.parameters.properties.metrics.items.enum, ['ssim', 'lpips', 'clip'])
})

async function makeProjectFixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-engine-tool-'))
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'project.json'), JSON.stringify({ schemaVersion: 1, title: 'Engine fixture', iteration: 1, timeline: [] }) + '\n')
  return dir
}

test('engine tool validates parameters and serves catalog/help without starting Blender', async () => {
  const dir = await makeProjectFixture()
  const signal = new AbortController().signal
  try {
    const tools = createTools(normalizeConfig({}))
    const engine = tools.find((tool) => tool.name === 'blender_anything_engine')
    const catalog = await engine.execute({ action: 'catalog' }, { signal })
    assert.equal(catalog.ok, true)
    assert.equal(catalog.action, 'catalog')
    assert.match(catalog.summary, /39 operation\(s\)/)
    assert.deepEqual(Object.keys(catalog.families), EXPECTED_FAMILIES)
    const auditCatalog = await engine.execute({ action: 'catalog', family: 'audit' }, { signal })
    assert.deepEqual(Object.keys(auditCatalog.families), ['audit'])
    assert.equal(auditCatalog.families.audit.ops.audit_mesh.contract, true)
    const help = await engine.execute({ action: 'help', family: 'audit', op: 'audit_mesh' }, { signal })
    assert.equal(help.action, 'help')
    assert.equal(help.operation.contract, true)
    assert.equal(help.operation.verdict, 'audit_mesh')
    assert.equal(typeof help.operation.signature, 'string')
    await assert.rejects(() => engine.execute({}, { signal }), /missing required property "action"/)
    await assert.rejects(() => engine.execute({ action: 'bogus' }, { signal }), /"action" must be one of/)
    await assert.rejects(() => engine.execute({ action: 'catalog', family: 'nope' }, { signal }), /Unknown engine family "nope"/)
    await assert.rejects(() => engine.execute({ action: 'help', op: 'nope' }, { signal }), /Unknown engine operation "nope"/)
    await assert.rejects(() => engine.execute({ action: 'call', project_dir: dir, op: 'audit_mesh' }, { signal }), /action=call requires family/)
    await assert.rejects(() => engine.execute({ action: 'call', project_dir: dir, family: 'audit' }, { signal }), /action=call requires op/)
    await assert.rejects(() => engine.execute({ action: 'call', project_dir: dir, family: 'reference', op: 'img_probe', args: 'not-an-object' }, { signal }), /args must be a JSON object for action=call/)
    await assert.rejects(() => engine.execute({ action: 'call', project_dir: dir, family: 'reference', op: 'img_probe', args: {}, timeout_ms: 999 }, { signal }), /timeout_ms must be an integer between 1000 and 600000/)
    await assert.rejects(() => engine.execute({ action: 'call', project_dir: dir, family: 'audit', op: 'audit_mesh', args: {} }, { signal }), /requires an existing scene\.blend/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('engineCallAction rejects unsafe arguments and missing project state before running Blender', async () => {
  const dir = await makeProjectFixture()
  const empty = await mkdtemp(path.join(os.tmpdir(), 'ba-engine-empty-'))
  try {
    const reject = async (options, pattern) => {
      await assert.rejects(() => engineCallAction(options), pattern)
    }
    const base = { projectDir: dir, family: 'reference', op: 'img_probe', args: {} }
    await reject({ family: 'reference', op: 'img_probe', args: {} }, /project_dir is required for engine action=call/)
    await reject({ ...base, projectDir: path.join(dir, 'missing') }, /Project directory not found/)
    await reject({ ...base, projectDir: empty }, /No project\.json in/)
    await reject({ ...base, family: 'nope' }, /Unknown engine family "nope"/)
    await reject({ ...base, op: 'nope' }, /Unknown engine operation reference\.nope/)
    await reject({ ...base, args: [] }, /engine args must be a JSON object/)
    await reject({ ...base, args: { file: 'other.blend' } }, /does not accept the "file" file-selection argument/)
    await reject({ ...base, args: { meta: { file_a: 'a.png' } } }, /does not accept the "file_a" file-selection argument/)
    await reject({ ...base, args: { list: [{ file_b: 'b.png' }] } }, /does not accept the "file_b" file-selection argument/)
    await reject({ ...base, args: { manifest: 'assembly.json' } }, /does not accept the "manifest" file-selection argument/)
    await reject({ ...base, args: { meta: { manifest: 'assembly.json' } } }, /does not accept the "manifest" file-selection argument/)
    await reject({ ...base, args: { out_dir: 'somewhere' } }, /manages output paths; omit "out_dir"/)
    await reject({ ...base, op: 'img_crop', args: { out: 'somewhere' } }, /manages output paths; omit "out"/)
    await reject({ ...base, args: { out: 'somewhere' } }, /manages output paths; omit "out"/)
    await reject({ ...base, timeoutMs: 999 }, /timeout_ms must be an integer between 1000 and 600000/)
    await reject({ ...base, timeoutMs: 600001 }, /timeout_ms must be an integer between 1000 and 600000/)
    await reject({ ...base, family: 'audit', op: 'audit_mesh' }, /requires an existing scene\.blend/)
    const emptyChecks = await runBuildEngineChecks({ projectDir: dir, scenePath: path.join(dir, 'scene.blend'), buildRunId: 'run-1', iteration: 1, checks: [], blenderPath: 'not-used' })
    assert.deepEqual(emptyChecks.summaries, [])
    assert.equal(emptyChecks.run, null)
    assert.equal(emptyChecks.precisionEngine, null)
    assert.deepEqual(emptyChecks.warnings, [])
    const unavailable = await runBuildEngineChecks({
      projectDir: dir,
      scenePath: path.join(dir, 'scene.blend'),
      buildRunId: 'run-1',
      iteration: 1,
      checks: [{ id: 'measure', op: 'audit_measure', args: {} }],
      blenderPath: 'not-used',
    })
    assert.equal(unavailable.summaries.length, 1)
    assert.equal(unavailable.summaries[0].id, 'measure')
    assert.equal(unavailable.summaries[0].op, 'audit_measure')
    assert.equal(unavailable.summaries[0].execution, 'failed')
    assert.equal(unavailable.summaries[0].verdict, 'fail')
    assert.equal(unavailable.summaries[0].receipt, null)
    assert.match(unavailable.summaries[0].reason, /not available in the engine catalog/)
    assert.equal(unavailable.run.executed, false)
    assert.ok(unavailable.warnings.some((warning) => /not available in the engine catalog/.test(warning)))
  } finally {
    await rm(dir, { recursive: true, force: true })
    await rm(empty, { recursive: true, force: true })
  }
})

function schemaTypeMatches(schema, value) {
  switch (schema.type) {
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value)
    case 'array': return Array.isArray(value)
    case 'string': return typeof value === 'string'
    case 'boolean': return typeof value === 'boolean'
    case 'integer': return Number.isInteger(value)
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    default: return true
  }
}

function describeSchemaValue(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

/** Minimal JSON-schema type/required/items checker for the tool output.schema subset used by src/tools.js. */
function collectSchemaErrors(schema, value, where = '$') {
  const errors = []
  if (!schema || typeof schema !== 'object') return errors
  if (typeof schema.type === 'string' && !schemaTypeMatches(schema, value)) {
    return [`${where}: expected ${schema.type}, got ${describeSchemaValue(value)}`]
  }
  if (schema.type === 'object' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const properties = schema.properties && typeof schema.properties === 'object' ? schema.properties : {}
    const required = new Set(Array.isArray(schema.required) ? schema.required : [])
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (propertySchema && propertySchema.required === true) required.add(key)
    }
    for (const key of required) {
      if (!Object.hasOwn(value, key) || value[key] === undefined) errors.push(`${where}.${key}: required property is missing`)
    }
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (!Object.hasOwn(value, key) || value[key] === undefined) continue
      errors.push(...collectSchemaErrors(propertySchema, value[key], `${where}.${key}`))
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) if (!Object.hasOwn(properties, key)) errors.push(`${where}.${key}: additional property is not allowed`)
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    value.forEach((item, index) => errors.push(...collectSchemaErrors(schema.items, item, `${where}[${index}]`)))
  }
  return errors
}

test('only the engine tool output schema declares engine as an object', () => {
  const tools = createTools(normalizeConfig({}))
  assert.deepEqual(tools.map((tool) => tool.name), [
    'blender_anything_ingest', 'blender_anything_plan', 'blender_anything_engine', 'blender_anything_run', 'blender_anything_review',
  ])
  const expectedEngineTypes = {
    blender_anything_ingest: 'string',
    blender_anything_plan: 'string',
    blender_anything_engine: 'object',
    blender_anything_run: 'string',
    blender_anything_review: 'string',
  }
  for (const tool of tools) {
    const schema = tool.output.schema
    assert.equal(schema.type, 'object', tool.name + ' output schema')
    assert.deepEqual(schema.required, ['ok', 'summary'], tool.name + ' required properties')
    assert.equal(schema.properties.ok.type, 'boolean', tool.name + ' ok type')
    assert.equal(schema.properties.summary.type, 'string', tool.name + ' summary type')
    assert.equal(schema.properties.engine.type, expectedEngineTypes[tool.name], tool.name + ' engine output type')
    if (expectedEngineTypes[tool.name] === 'object') assert.equal(schema.properties.engine.additionalProperties, true)
  }
  const nonEngine = tools.filter((tool) => tool.name !== 'blender_anything_engine')
  assert.equal(nonEngine.length, 4)
  assert.ok(nonEngine.every((tool) => tool.output.schema.properties.engine.type === 'string'))
  assert.equal(nonEngine.some((tool) => tool.output.schema.properties.engine.type === 'object'), false)
  const engine = tools.find((tool) => tool.name === 'blender_anything_engine')
  assert.deepEqual(engine.output.schema.properties.engine, { type: 'object', additionalProperties: true })
  assert.equal(tools.filter((tool) => tool.output.schema.properties.engine.type === 'object').length, 1)
})

test('engine tool catalog and help return runtime engine objects that satisfy the engine output schema', async () => {
  const engineTools = createTools(normalizeConfig({})).filter((tool) => tool.name === 'blender_anything_engine')
  assert.equal(engineTools.length, 1)
  const engineTool = engineTools[0]
  const schema = engineTool.output.schema
  assert.equal(schema.properties.engine.type, 'object')
  const signal = new AbortController().signal
  const invocations = [
    { args: { action: 'catalog' }, action: 'catalog' },
    { args: { action: 'catalog', family: 'audit' }, action: 'catalog' },
    { args: { action: 'help' }, action: 'help' },
    { args: { action: 'help', family: 'audit', op: 'audit_mesh' }, action: 'help' },
  ]
  for (const { args, action } of invocations) {
    const value = await engineTool.execute(args, { signal })
    assert.equal(typeof value, 'object', JSON.stringify(args) + ' result must be an object')
    assert.notEqual(value, null)
    assert.equal(Array.isArray(value), false)
    assert.equal(value.ok, true, JSON.stringify(args) + ' ok')
    assert.equal(typeof value.summary, 'string')
    assert.ok(value.summary.length > 0)
    assert.equal(value.action, action)
    assert.equal(typeof value.engine, 'object', JSON.stringify(args) + ' engine must be a runtime object')
    assert.notEqual(value.engine, null)
    assert.equal(Array.isArray(value.engine), false)
    const errors = collectSchemaErrors(schema, value)
    assert.deepEqual(errors, [], JSON.stringify(args) + ' must satisfy engine output.schema: ' + errors.join('; '))
    assert.equal(value.engine.name, 'dsh_blender_runtime')
    assert.equal(typeof value.engine.version, 'string')
    assert.match(value.engine.treeDigest, /^sha256:[0-9a-f]{64}$/)
    assert.match(value.engine.manifestSha256, /^[0-9a-f]{64}$/)
    assert.equal(typeof value.engine.fileCount, 'number')
    if (action === 'catalog') {
      assert.equal(typeof value.families, 'object')
      const expectedFamilies = args.family ? [args.family] : EXPECTED_FAMILIES
      assert.deepEqual(Object.keys(value.families), expectedFamilies)
    } else {
      assert.equal(typeof value.usage, 'object')
      if (args.op) assert.equal(value.operation.name, args.family + '.' + args.op)
    }
  }
  const schemaFailure = collectSchemaErrors(schema, { ok: true, summary: 'runtime provenance', engine: 'dsh_blender_runtime' })
  assert.ok(schemaFailure.some((error) => /\$\.engine: expected object, got string/.test(error)), JSON.stringify(schemaFailure))
  const missingSummary = collectSchemaErrors(schema, { ok: true, engine: {} })
  assert.ok(missingSummary.some((error) => /\$\.summary: required property is missing/.test(error)), JSON.stringify(missingSummary))
})

test('catalog lookup helpers reject prototype-chain names', () => {
  assert.equal(getEngineOperation('constructor', 'audit_mesh'), null)
  assert.equal(getEngineOperation('audit', 'constructor'), null)
  assert.equal(getEngineOperation('audit', '__proto__'), null)
  assert.equal(getEngineOperation('__proto__', 'audit_mesh'), null)
  assert.throws(() => engineHelpView({ family: 'constructor' }), /Unknown engine family "constructor"/)
  assert.throws(() => engineHelpView({ family: 'audit', op: '__proto__' }), /Unknown engine operation audit\.__proto__/)
})

test('engine action=call rejects prototype family names before touching the project', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-engine-proto-'))
  const signal = new AbortController().signal
  try {
    const engine = createTools(normalizeConfig({})).find((tool) => tool.name === 'blender_anything_engine')
    for (const family of ['constructor', '__proto__', 'toString']) {
      await assert.rejects(() => engine.execute({ action: 'call', project_dir: dir, family, op: 'audit_mesh', args: {} }, { signal }), new RegExp('Unknown engine family "' + family + '"'))
    }
    await assert.rejects(() => engine.execute({ action: 'call', project_dir: dir, family: 'audit', op: 'constructor', args: {} }, { signal }), /Unknown engine operation audit\.constructor/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
