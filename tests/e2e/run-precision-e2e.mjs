/** End-to-end precision contract workflow through all five DSH tool definitions. */
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'
import { sha256File } from '../../src/util.js'

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const fixture = path.join(root, 'tests', 'fixtures', 'precision', 'calibration-square.png')
const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'blender-anything-precision-e2e-'))
const projectDir = path.join(tempRoot, 'project')
const drawing = path.join(tempRoot, 'calibration-square.png')
const deliverablesDir = path.join(projectDir, 'deliverables')
const signal = new AbortController().signal
const log = (message) => console.log(message)
const exists = async (file) => { try { await stat(file); return true } catch { return false } }

async function main() {
  await copyFile(fixture, drawing)
  const config = normalizeConfig({
    ...(process.env.BLENDER_PATH ? { blenderPath: process.env.BLENDER_PATH } : {}),
    renderViews: ['front', 'right'], renderSize: 280,
  })
  const definitions = createTools(config)
  assert.deepEqual(definitions.map((item) => item.name), ['blender_anything_ingest', 'blender_anything_plan', 'blender_anything_engine', 'blender_anything_run', 'blender_anything_review'])
  const byName = new Map(definitions.map((item) => [item.name, item]))
  async function call(name, args) {
    const definition = byName.get(name)
    assert.ok(definition, 'missing tool ' + name)
    const value = await definition.execute(args, { signal })
    log('[' + name + (args.action ? ' ' + args.action : '') + '] ok=' + value.ok + ': ' + value.summary)
    if (value.ok === false) log((value.logTail || '').slice(0, 1200))
    return value
  }

  log('\n=== 1. Doctor and vendored engine ===')
  const doctor = await call('blender_anything_run', { action: 'doctor' })
  assert.equal(doctor.ok, true, 'doctor failed; install Blender/Python or set BLENDER_PATH: ' + doctor.summary)
  const engineCheck = doctor.checks.find((item) => item.name === 'precisionEngine')
  assert.ok(engineCheck && engineCheck.required && engineCheck.ok, 'precisionEngine must be a required passing doctor check')
  assert.match(engineCheck.detail, /dsh_blender_runtime|sha256:/)
  assert.match(doctor.precisionEngine.treeDigest, /^sha256:[0-9a-f]{64}$/)
  log('   precision engine ' + doctor.precisionEngine.version + ' verified (' + doctor.precisionEngine.fileCount + ' files)')

  log('\n=== 2. Ingest, calibrate and tag measurements ===')
  const ingest = await call('blender_anything_ingest', { project_dir: projectDir, inputs: [drawing], title: 'Precision contract E2E' })
  assert.equal(ingest.ok, true, ingest.summary)
  assert.equal(ingest.counts.images, 1)
  const imageId = ingest.sources[0].id
  assert.ok(imageId)
  const calibration = await call('blender_anything_plan', {
    project_dir: projectDir, action: 'calibrate', image: imageId, known_mm: 120,
    p1: [20, 20], p2: [260, 20], label: 'square width', plane: 'front elevation',
  })
  assert.equal(calibration.ok, true)
  assert.equal(calibration.calibration.confidence, 'measured')
  assert.ok(Math.abs(calibration.calibration.pxPerMm - 2) < 1e-6)
  const measured = await call('blender_anything_plan', {
    project_dir: projectDir, action: 'measure', calibration: calibration.calibration.id,
    pairs: [
      { label: 'base width x', p1: [20, 20], p2: [260, 20], part: 'base', dimension: 'x' },
      { label: 'base width y', p1: [20, 260], p2: [260, 260], part: 'base', dimension: 'y' },
      { label: 'base height z', p1: [260, 20], p2: [260, 260], part: 'base', dimension: 'z' },
    ],
  })
  assert.equal(measured.ok, true)
  assert.equal(measured.measurements.length, 3)
  assert.deepEqual(measured.measurements.map((item) => item.dimension), ['x', 'y', 'z'])
  assert.ok(measured.measurements.every((item) => item.part === 'base' && item.confidence === 'measured' && Math.abs(item.mm - 120) < 0.01))

  log('\n=== 3. Save plan and build with contract checks ===')
  const evidenceItems = [...calibration.planEvidence, ...measured.planEvidence]
  const evidenceIds = evidenceItems.map((item) => item.id)
  const plan = {
    title: 'Precision contract E2E cube',
    summary: 'A measured 120 mm cube exercising every v0.8 contract check.',
    scale: { status: 'known', basis: 'synthetic reference drawing calibrated at 120 mm wide', unit: 'm' },
    evidence: evidenceItems,
    parts: [{ id: 'base', name: 'Base cube', confidence: 'measured', evidence: evidenceIds, dimensions_m: [0.12, 0.12, 0.12], objects: ['Base'] }],
    buildInputs: ['build_params.json'],
    assumptions: [],
    contract: {
      version: 1, acceptance: 'strict',
      requiredChecks: ['dimensions', 'builtDimensions', 'meshAudit', 'review', 'critic', 'ledger', 'engine'],
      toleranceMm: 2.0, requiredParts: ['base'], requiredReferences: [imageId], minComparePairs: 2, maxOpenP0P1: 0,
      engineChecks: [
        { id: 'mesh', op: 'audit_mesh', args: { self_intersect: true } },
        { id: 'visual', op: 'visualreport_report', stage: 'review', pair: 1, args: { label: 'front', iou_pass: 0.01, iou_fail: 0.001, max_missing_frac: 0.99, max_extra_frac: 0.99, save_images: true } },
      ],
    },
  }
  await writeFile(path.join(projectDir, 'build_params.json'), JSON.stringify({ size_m: 0.12 }, null, 2) + '\n', 'utf8')
  const buildScript = [
    'import json',
    'import os',
    'import bpy',
    'with open(os.path.join(os.environ["BA_PROJECT_DIR"], "build_params.json"), "r", encoding="utf-8") as handle:',
    '    params = json.load(handle)',
    'size = float(params["size_m"])',
    'bpy.ops.mesh.primitive_cube_add(size=size, location=(0.0, 0.0, size / 2.0))',
    'base = bpy.context.active_object',
    'base.name = "Base"',
    'base.data.name = "BaseMesh"',
    'mat = bpy.data.materials.new("BaseMaterial")',
    'mat.use_nodes = True',
    'bsdf = mat.node_tree.nodes.get("Principled BSDF")',
    'if bsdf is not None:',
    '    bsdf.inputs["Base Color"].default_value = (0.45, 0.25, 0.1, 1.0)',
    'mat.diffuse_color = (0.45, 0.25, 0.1, 1.0)',
    'base.data.materials.append(mat)',
    'print("PRECISION_E2E_BUILT")',
    '',
  ].join('\n')
  await writeFile(path.join(projectDir, 'build.py'), buildScript, 'utf8')
  const saved = await call('blender_anything_plan', { project_dir: projectDir, action: 'save', plan })
  assert.equal(saved.ok, true, saved.summary)
  assert.equal(saved.plan.contract.version, 1)

  const build = await call('blender_anything_run', { action: 'build', project_dir: projectDir, views: ['front', 'right'], size: 280 })
  assert.equal(build.ok, true, build.summary)
  assert.equal(build.engineChecks.length, 1)
  assert.equal(build.engineChecks[0].verdict, 'pass')
  assert.equal(build.engineChecks[0].execution, 'completed')
  assert.equal(build.lock.path, 'evidence/lock.json')
  assert.ok(await exists(path.join(projectDir, build.lock.path)))
  assert.equal(build.renders.length, 2)

  const engineCall = await call('blender_anything_engine', { project_dir: projectDir, action: 'call', family: 'audit', op: 'audit_measure' })
  assert.equal(engineCall.ok, true, engineCall.summary)
  assert.equal(engineCall.execution, 'completed')
  assert.equal(engineCall.verdict, null)
  assert.equal(engineCall.sceneUnchanged, true, 'engine scene call must leave scene.blend unchanged')
  assert.ok(await exists(path.join(projectDir, engineCall.receipt)), 'engine call receipt missing')
  assert.equal(engineCall.result?.ok, true)

  log('\n=== 4. Compare, then confirm strict export blocks missing evidence ===')
  const pairs = [{ reference: imageId, render: 'front', label: 'front' }, { reference: imageId, render: 'right', label: 'right' }]
  const comparison = await call('blender_anything_review', { project_dir: projectDir, action: 'compare', pairs })
  assert.equal(comparison.ok, true)
  assert.equal(comparison.reviewBinding.pairRefs.length, 2)
  assert.ok(comparison.reviewBinding.lockSha256)
  assert.equal(comparison.reviewEngineChecks.length, 1, 'review-stage engine check should run during compare')
  assert.equal(comparison.reviewEngineChecks[0].stage, 'review')
  assert.equal(comparison.reviewEngineChecks[0].pair, 1)
  assert.equal(comparison.reviewEngineChecks[0].verdict, 'pass', JSON.stringify(comparison.reviewEngineChecks[0]))
  assert.ok(await exists(path.join(projectDir, comparison.reviewEngineChecks[0].receipt.path)), 'review engine receipt missing')
  assert.equal(comparison.reviewBinding.reviewEngineChecks.length, 1)
  const blockedByCritic = await call('blender_anything_run', { action: 'export', project_dir: projectDir })
  assert.equal(blockedByCritic.ok, false)
  assert.equal(blockedByCritic.code, 'CONTRACT_NOT_MET')
  assert.equal(await exists(deliverablesDir), false, 'blocked export must not create deliverables')
  const beforeCritic = await call('blender_anything_review', { project_dir: projectDir, action: 'status' })
  assert.equal(beforeCritic.contract.ok, false)
  assert.equal(beforeCritic.contract.checks.find((item) => item.name === 'critic').ok, false)
  assert.equal(beforeCritic.contract.checks.find((item) => item.name === 'dimensions').ok, true)
  assert.equal(beforeCritic.contract.checks.find((item) => item.name === 'builtDimensions').ok, true)
  assert.equal(beforeCritic.contract.checks.find((item) => item.name === 'meshAudit').ok, true)
  assert.equal(beforeCritic.contract.checks.find((item) => item.name === 'engine').ok, true)

  log('\n=== 5. Blind critic with hidden control and ledger round ===')
  const prepared = await call('blender_anything_review', { project_dir: projectDir, action: 'critic_prepare', pairs, controls: 1 })
  assert.equal(prepared.ok, true)
  assert.equal(prepared.realPairCount, 2)
  assert.equal(prepared.controlCount, 1)
  assert.equal(prepared.pairs.length, 3)
  const verdict = { packetId: prepared.packetId, reviewer: 'precision-e2e-critic', independent: true, reviewSession: 'precision-e2e-independent-session', summary: 'No blocking differences in the blind packet.', defects: [] }
  const recorded = await call('blender_anything_review', { project_dir: projectDir, action: 'critic_record', packet: prepared.packetId, verdict })
  assert.equal(recorded.ok, true)
  assert.equal(recorded.health.status, 'healthy')
  assert.equal(recorded.health.ok, true)
  const blockedByLedger = await call('blender_anything_run', { action: 'export', project_dir: projectDir })
  assert.equal(blockedByLedger.ok, false)
  assert.equal(blockedByLedger.code, 'CONTRACT_NOT_MET')
  assert.equal(await exists(deliverablesDir), false)
  const ledger = await call('blender_anything_review', { project_dir: projectDir, action: 'ledger', iteration: build.iteration, defects: [], summary: 'Clean precision E2E round.', carry_forward: true })
  assert.equal(ledger.ok, true)
  assert.equal(ledger.openAcrossP0P1, 0)
  assert.ok(ledger.openAcrossRounds)

  log('\n=== 5b. Team handoff snapshot ===')
  const handoff = await call('blender_anything_review', { project_dir: projectDir, action: 'handoff' })
  assert.equal(handoff.ok, true)
  assert.equal(handoff.handoffId, 'handoff-01')
  assert.ok(await exists(path.join(projectDir, handoff.handoffPath)), 'handoff JSON missing')
  assert.ok(await exists(path.join(projectDir, handoff.markdownPath)), 'handoff markdown missing')
  const handoffSnapshot = JSON.parse(await readFile(path.join(projectDir, handoff.handoffPath), 'utf8'))
  assert.equal(handoffSnapshot.kind, 'handoff')
  assert.equal(handoffSnapshot.contract.ok, true, 'handoff should capture the contract state after compare/critic/ledger')
  assert.ok(handoffSnapshot.evidence.lock?.sha256)
  assert.equal(handoffSnapshot.reviewEngineChecks.length, 1)
  assert.equal(handoffSnapshot.openDefects.counts.total, 0)
  assert.ok(handoffSnapshot.artifacts.some((artifact) => artifact.role === 'evidenceLock' && artifact.exists === true))

  log('\n=== 6. Strict export and manifest/report provenance ===')
  const exported = await call('blender_anything_run', { action: 'export', project_dir: projectDir })
  assert.equal(exported.ok, true, exported.summary)
  assert.equal(exported.contract.ok, true)
  for (const file of Object.values(exported.deliverables)) assert.ok(await exists(file), 'missing deliverable ' + file)
  const manifestPath = path.join(deliverablesDir, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  assert.equal(manifest.contract.ok, true)
  assert.equal(manifest.evidence.lock.path, 'evidence/lock.json')
  assert.ok(manifest.evidence.lock.sha256)
  assert.equal(manifest.evidence.precisionEngine.treeDigest, doctor.precisionEngine.treeDigest)
  assert.equal(manifest.evidence.review.pairRefs.length, 2)
  assert.equal(manifest.evidence.engineChecks.length, 1)
  assert.equal(manifest.evidence.engineChecks[0].verdict, 'pass')
  assert.equal(manifest.evidence.files.buildInputs.length, 1)
  const report = await readFile(path.join(deliverablesDir, 'REPORT.md'), 'utf8')
  assert.match(report, /## Plan contract/)
  assert.match(report, /## Evidence lock/)
  assert.match(report, /Not held by this contract|not held/i)

  log('\n=== 7. Stale build input blocks strict export without overwriting ===')
  const manifestHashBefore = await sha256File(manifestPath)
  const paramsPath = path.join(projectDir, 'build_params.json')
  const original = await readFile(paramsPath, 'utf8')
  await writeFile(paramsPath, original + '\n', 'utf8')
  const staleStatus = await call('blender_anything_review', { project_dir: projectDir, action: 'status' })
  assert.equal(staleStatus.contract.ok, false)
  assert.equal(staleStatus.contract.checks.find((item) => item.name === 'evidenceCurrent').ok, false)
  const staleExport = await call('blender_anything_run', { action: 'export', project_dir: projectDir })
  assert.equal(staleExport.ok, false)
  assert.equal(staleExport.code, 'CONTRACT_NOT_MET')
  assert.equal(await sha256File(manifestPath), manifestHashBefore, 'blocked export must not overwrite existing deliverables')
  await writeFile(paramsPath, original, 'utf8')
  const restored = await call('blender_anything_review', { project_dir: projectDir, action: 'status' })
  assert.equal(restored.contract.ok, true, 'contract should pass after restoring the build input')
  const reviewReceiptPath = path.join(projectDir, comparison.reviewEngineChecks[0].receipt.path)
  const reviewReceiptOriginal = await readFile(reviewReceiptPath)
  await writeFile(reviewReceiptPath, reviewReceiptOriginal.toString('utf8') + '\n', 'utf8')
  const tamperedReview = await call('blender_anything_review', { project_dir: projectDir, action: 'status' })
  assert.equal(tamperedReview.contract.ok, false)
  assert.equal(tamperedReview.contract.checks.find((item) => item.name === 'engine').ok, false)
  const tamperedExport = await call('blender_anything_run', { action: 'export', project_dir: projectDir })
  assert.equal(tamperedExport.ok, false)
  assert.equal(tamperedExport.code, 'CONTRACT_NOT_MET')
  assert.equal(await sha256File(manifestPath), manifestHashBefore, 'review receipt tampering must not overwrite deliverables')
  await writeFile(reviewReceiptPath, reviewReceiptOriginal)
  const restoredReview = await call('blender_anything_review', { project_dir: projectDir, action: 'status' })
  assert.equal(restoredReview.contract.ok, true, 'contract should pass after restoring the review receipt')
  assert.equal(restored.state.readyForExport, true)
  const criticView = await call('blender_anything_review', { project_dir: projectDir, action: 'status' })
  assert.equal(criticView.criticReview.latestVerdict.health.ok, true)
  assert.equal(criticView.criticReview.latestVerdict.independent, true)
  log('\nPRECISION_E2E_PASS')
}

try {
  await main()
} finally {
  await rm(tempRoot, { recursive: true, force: true })
}

