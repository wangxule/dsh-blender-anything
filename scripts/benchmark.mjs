/** Known-truth benchmark for the public five-tool workflow. Run: npm run benchmark */
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTools } from '../src/tools.js'
import { normalizeConfig } from '../src/config.js'
import { sha256File } from '../src/util.js'
import { CAMERA_THRESHOLDS, evaluateCameraGate } from './benchmark_camera_gate.mjs'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const fixture = path.join(root, 'tests', 'fixtures', 'precision', 'calibration-square.png')
const args = process.argv.slice(2)
const outIndex = args.indexOf('--out')
const outDir = path.resolve(outIndex >= 0 && args[outIndex + 1] ? args[outIndex + 1] : path.join(root, '.tmp', 'benchmark'))
const keep = args.includes('--keep')
const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'blender-anything-benchmark-'))
const projectDir = path.join(tempRoot, 'project')
const drawing = path.join(tempRoot, 'reference.png')
const signal = new AbortController().signal
const timings = []

function log(message) { console.log(message) }
async function timed(name, run) {
  const started = Date.now()
  const result = await run()
  timings.push({ name, durationMs: Date.now() - started })
  return result
}

async function main() {
  await copyFile(fixture, drawing)
  const config = normalizeConfig({
    ...(process.env.BLENDER_PATH ? { blenderPath: process.env.BLENDER_PATH } : {}),
    renderViews: ['front', 'right'], renderSize: 280,
  })
  const byName = new Map(createTools(config).map((tool) => [tool.name, tool]))
  async function call(name, toolArgs) {
    const tool = byName.get(name)
    if (!tool) throw new Error('missing tool ' + name)
    const value = await timed(`${name}${toolArgs.action ? ':' + toolArgs.action : ''}`, () => tool.execute(toolArgs, { signal }))
    log(`[${name}${toolArgs.action ? ' ' + toolArgs.action : ''}] ok=${value.ok}: ${value.summary}`)
    if (value.ok === false) throw new Error(`${name} ${toolArgs.action || ''} failed: ${value.summary}${value.logTail ? '\n' + String(value.logTail).slice(0, 1200) : ''}`)
    return value
  }

  log('\n=== Doctor ===')
  const doctor = await call('blender_anything_run', { action: 'doctor' })
  if (!doctor.ok) throw new Error('doctor failed: ' + doctor.summary)

  log('\n=== Reference ingest, calibration and tagged measurements ===')
  const ingest = await call('blender_anything_ingest', { project_dir: projectDir, inputs: [drawing], title: 'Known-truth yawed cube benchmark' })
  const imageId = ingest.sources[0].id
  const cameraWorldPoints = [[-0.06, -0.06, 0], [0.06, -0.06, 0], [0.06, 0.06, 0], [-0.06, 0.06, 0], [0, 0, 0], [0, 0.04, 0]]
  const cameraImagePoints = cameraWorldPoints.map(([x, y]) => [800 * x + 320, -800 * y + 240])
  const cameraCall = await call('blender_anything_engine', {
    action: 'call', project_dir: projectDir, family: 'reference', op: 'planar_pose',
    args: { image_points: cameraImagePoints, world_points: cameraWorldPoints, focal_px: 400, principal_point: [320, 240], image_width: 640, image_height: 480 },
  })
  const calibration = await call('blender_anything_plan', { project_dir: projectDir, action: 'calibrate', image: imageId, known_mm: 120, p1: [20, 20], p2: [260, 20], label: 'reference square width', plane: 'front elevation' })
  const measured = await call('blender_anything_plan', { project_dir: projectDir, action: 'measure', calibration: calibration.calibration.id, pairs: [
    { label: 'width x', p1: [20, 20], p2: [260, 20], part: 'base', dimension: 'x' },
    { label: 'width y', p1: [20, 260], p2: [260, 260], part: 'base', dimension: 'y' },
    { label: 'height z', p1: [260, 20], p2: [260, 260], part: 'base', dimension: 'z' },
  ] })
  const evidence = [...calibration.planEvidence, ...measured.planEvidence]
  const evidenceIds = evidence.map((item) => item.id)
  const truthMm = [120, 120, 120]
  const toleranceMm = 2
  const yawDeg = 30
  const plan = {
    title: 'Known-truth yawed cube benchmark',
    summary: 'A measured 120 mm cube yawed 30 degrees to compare declared part-frame OBB extents with world-axis AABB extents.',
    scale: { status: 'known', basis: 'synthetic reference square calibrated to 120 mm', unit: 'm' },
    evidence,
    parts: [{ id: 'base', name: 'Yawed base cube', confidence: 'measured', evidence: evidenceIds, dimensions_m: [0.12, 0.12, 0.12], objects: ['Base'], rotation_deg: [0, 0, yawDeg] }],
    buildInputs: ['build_params.json'],
    assumptions: ['The cube is yawed only around world Z so its local Z extent equals 120 mm.'],
    contract: {
      version: 1, acceptance: 'strict', builtDimensionsMode: 'auto', toleranceMm,
      requiredChecks: ['dimensions', 'builtDimensions', 'meshAudit', 'review', 'critic', 'ledger', 'engine'],
      requiredParts: ['base'], requiredReferences: [imageId], minComparePairs: 2, maxOpenP0P1: 0,
      engineChecks: [
        { id: 'mesh', op: 'audit_mesh', args: { self_intersect: true } },
        { id: 'visual', op: 'visualreport_report', stage: 'review', pair: 1, args: { label: 'front', iou_pass: 0.01, iou_fail: 0.001, max_missing_frac: 0.99, max_extra_frac: 0.99, save_images: true } },
      ],
    },
  }
  await writeFile(path.join(projectDir, 'build_params.json'), JSON.stringify({ size_m: 0.12, yaw_deg: yawDeg }, null, 2) + '\n', 'utf8')
  const buildScript = [
    'import json',
    'import math',
    'import os',
    'import bpy',
    'with open(os.path.join(os.environ["BA_PROJECT_DIR"], "build_params.json"), "r", encoding="utf-8") as handle:',
    '    params = json.load(handle)',
    'size = float(params["size_m"])',
    'yaw = math.radians(float(params["yaw_deg"]))',
    'bpy.ops.mesh.primitive_cube_add(size=size, location=(0.0, 0.0, size / 2.0), rotation=(0.0, 0.0, yaw))',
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
    'print("BENCHMARK_YAWED_CUBE_BUILT")',
    '',
  ].join('\n')
  await writeFile(path.join(projectDir, 'build.py'), buildScript, 'utf8')
  const savedPlan = await call('blender_anything_plan', { project_dir: projectDir, action: 'save', plan })
  if (!savedPlan.ok) throw new Error('plan validation failed')

  log('\n=== Build, engine measurement and review gate ===')
  const build = await call('blender_anything_run', { action: 'build', project_dir: projectDir, views: ['front', 'right'], size: 280 })
  const receipt = JSON.parse(await readFile(path.join(projectDir, 'evidence', 'engine', 'iter-01-measure.json'), 'utf8'))
  const worldItem = Array.isArray(receipt.result?.items) ? receipt.result.items.find((item) => item.name === 'Base') : null
  const orientedPart = Array.isArray(receipt.oriented?.result?.parts) ? receipt.oriented.result.parts.find((part) => part.id === 'base') : null
  if (!worldItem || !orientedPart) throw new Error('benchmark receipt is missing world or oriented extents')
  const pairs = [{ reference: imageId, render: 'front', label: 'front' }, { reference: imageId, render: 'right', label: 'right' }]
  const comparison = await call('blender_anything_review', { project_dir: projectDir, action: 'compare', pairs })
  const prepared = await call('blender_anything_review', { project_dir: projectDir, action: 'critic_prepare', pairs, controls: 1 })
  const verdict = { packetId: prepared.packetId, reviewer: 'benchmark-critic', independent: true, reviewSession: 'benchmark-independent-session', summary: 'No blocking visual differences in the known-truth packet.', defects: [] }
  const criticRecorded = await call('blender_anything_review', { project_dir: projectDir, action: 'critic_record', packet: prepared.packetId, verdict })
  await call('blender_anything_review', { project_dir: projectDir, action: 'ledger', iteration: build.iteration, defects: [], summary: 'Clean known-truth benchmark round.', carry_forward: true })
  const exported = await call('blender_anything_run', { action: 'export', project_dir: projectDir })
  const manifest = JSON.parse(await readFile(path.join(projectDir, 'deliverables', 'manifest.json'), 'utf8'))
  const status = await call('blender_anything_review', { project_dir: projectDir, action: 'status' })

  const round3 = (value) => Math.round(value * 1000) / 1000
  const worldMm = worldItem.size_mm.map(round3)
  const orientedMm = orientedPart.size_mm.map(round3)
  const worldError = worldMm.map((value, index) => round3(value - truthMm[index]))
  const orientedError = orientedMm.map((value, index) => round3(value - truthMm[index]))
  const durationTotalMs = timings.reduce((sum, item) => sum + item.durationMs, 0)
  const expectedCameraPosition = [0, 0, 0.5]
  const expectedRotation = [[1, 0, 0], [0, -1, 0], [0, 0, -1]]
  const cameraPosition = cameraCall.result?.pose?.cameraPositionWorld || null
  const cameraRotation = cameraCall.result?.pose?.R || null
  const cameraPositionErrorM = cameraPosition ? Math.hypot(...cameraPosition.map((value, index) => value - expectedCameraPosition[index])) : null
  const cameraRotationMaxAbsError = cameraRotation ? Math.max(...cameraRotation.flatMap((row, rowIndex) => row.map((value, columnIndex) => Math.abs(value - expectedRotation[rowIndex][columnIndex])))) : null
  const cameraMetrics = {
    engineCallOk: cameraCall.ok === true, execution: cameraCall.execution, verdict: cameraCall.verdict ?? null, receipt: cameraCall.receipt || null,
    homographyRmsPx: cameraCall.result?.reprojectionRmsPx ?? null, expectedCameraPositionM: expectedCameraPosition,
    recoveredCameraPositionM: cameraPosition, cameraPositionErrorM, cameraRotationMaxAbsError,
    suggestedPlanCamera: cameraCall.result?.suggestedPlanCamera || null,
    thresholds: { ...CAMERA_THRESHOLDS },
    gateFailures: [],
    gateOk: false,
  }
  const cameraGate = evaluateCameraGate({
    engineCallOk: cameraCall.ok === true, homographyRmsPx: cameraMetrics.homographyRmsPx,
    cameraPosition, cameraRotation, cameraPositionErrorM, cameraRotationMaxAbsError,
  })
  cameraMetrics.gateFailures = cameraGate.failures
  cameraMetrics.gateOk = cameraGate.ok
  const report = {
    schemaVersion: 1,
    scenario: 'known-truth-yawed-cube',
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version, platform: process.platform, blenderPath: doctor.runtime?.blenderPath || null, blenderVersion: doctor.runtime?.blenderVersion || null,
      precisionEngine: doctor.precisionEngine || null, engineSource: doctor.precisionEngine?.source || 'vendored',
    },
    truth: { dimensionsMm: truthMm, yawDeg, toleranceMm },
    measurements: { worldAabbMm: worldMm, worldAabbErrorMm: worldError, orientedPartFrameMm: orientedMm, orientedErrorMm: orientedError },
    camera: cameraMetrics,
    checks: {
      doctorOk: doctor.ok === true,
      buildOk: build.ok === true,
      buildEngineCheck: build.engineChecks?.[0] || null,
      contractOk: exported.contract?.ok === true,
      acceptanceOk: status.acceptance?.ok === true,
      reviewEngineChecks: comparison.reviewEngineChecks || [],
      criticHealth: criticRecorded.health?.status || 'unknown',
      criticControls: criticRecorded.health?.controlCount ?? null,
      reviewEngineCheckCount: comparison.reviewEngineChecks?.length || 0,
      manifestContractOk: manifest.contract?.ok === true,
      manifestLockSha256: manifest.evidence?.lock?.sha256 || null,
      cameraOk: cameraMetrics.gateOk,
    },
    steps: timings,
    durationTotalMs,
    projectRetained: keep,
    conclusions: [
      `World-axis AABB error: ${worldError.map((value, index) => `${'xyz'[index]}=${value >= 0 ? '+' : ''}${value} mm`).join(', ')}`,
      `Declared part-frame OBB error: ${orientedError.map((value, index) => `${'xyz'[index]}=${value >= 0 ? '+' : ''}${value} mm`).join(', ')}`,
      `Strict contract export: ${exported.contract?.ok === true ? 'pass' : 'fail'}; review-stage gate: ${comparison.reviewEngineChecks?.[0]?.verdict || 'not-run'}.`,
      `Planar camera: homography RMS ${cameraMetrics.homographyRmsPx ?? 'n/a'} px; camera position error ${cameraMetrics.cameraPositionErrorM ?? 'n/a'} m; rotation max error ${cameraMetrics.cameraRotationMaxAbsError ?? 'n/a'}.`,
      `Planar camera gate: ${cameraMetrics.gateOk ? 'pass' : 'fail'} (RMS <= ${CAMERA_THRESHOLDS.maxHomographyRmsPx} px, position error <= ${CAMERA_THRESHOLDS.maxCameraPositionErrorM} m, rotation max error <= ${CAMERA_THRESHOLDS.maxCameraRotationMaxAbsError})${cameraMetrics.gateFailures.length ? ': ' + cameraMetrics.gateFailures.join('; ') : ''}.`,
    ],
  }
  const markdown = [
    '# Known-truth yawed-cube benchmark',
    '',
    `Generated: ${report.generatedAt}  `,
    `Blender: ${report.environment.blenderVersion || 'unknown'}  `,
    `Engine: ${report.environment.precisionEngine?.name || 'dsh_blender_runtime'} ${report.environment.precisionEngine?.version || report.environment.precisionEngine?.kernelVersion || ''} (${report.environment.engineSource})`,
    '',
    '| Axis | Truth (mm) | World AABB (mm) | World error (mm) | Part-frame OBB (mm) | OBB error (mm) |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...[0, 1, 2].map((index) => `| ${'xyz'[index]} | ${truthMm[index]} | ${worldMm[index]} | ${worldError[index] >= 0 ? '+' : ''}${worldError[index]} | ${orientedMm[index]} | ${orientedError[index] >= 0 ? '+' : ''}${orientedError[index]} |`),
    '',
    `Contract: ${exported.contract?.ok ? 'pass' : 'fail'} (strict); review-stage engine gate: ${comparison.reviewEngineChecks?.[0]?.verdict || 'not-run'}; total recorded step time: ${durationTotalMs} ms.`,
    '',
    '## Planar camera solve',
    '',
    `- Engine call: ${cameraMetrics.engineCallOk ? 'completed' : 'failed'} (${cameraMetrics.execution}); receipt: ${cameraMetrics.receipt || 'n/a'}`,
    `- Homography reprojection RMS: ${cameraMetrics.homographyRmsPx ?? 'n/a'} px`,
    `- Camera position error: ${cameraMetrics.cameraPositionErrorM ?? 'n/a'} m (expected ${expectedCameraPosition.join(', ')}; recovered ${cameraPosition ? cameraPosition.join(', ') : 'n/a'})`,
    `- Rotation max absolute error: ${cameraMetrics.cameraRotationMaxAbsError ?? 'n/a'}`,
    `- Camera gate: ${cameraMetrics.gateOk ? 'pass' : 'fail'} (homography RMS <= ${CAMERA_THRESHOLDS.maxHomographyRmsPx} px, position error <= ${CAMERA_THRESHOLDS.maxCameraPositionErrorM} m, rotation max error <= ${CAMERA_THRESHOLDS.maxCameraRotationMaxAbsError})${cameraMetrics.gateFailures.length ? '; ' + cameraMetrics.gateFailures.join('; ') : ''}`,
    '',
    'World-AABB over-reporting on this yawed part is expected; it is why the contract uses the declared part-frame OBB when rotation_deg is present. This is a known-truth plumbing/accuracy check, not a visual-quality score. The review-stage visual gate uses deliberately permissive visualreport_report thresholds (iou_pass=0.01, iou_fail=0.001, max_missing_frac=0.99, max_extra_frac=0.99) to exercise gate plumbing and receipt binding, not visual quality.',
    '',
  ].join('\n')
  await mkdir(outDir, { recursive: true })
  const jsonPath = path.join(outDir, 'known-truth-yawed-cube.json')
  const mdPath = path.join(outDir, 'known-truth-yawed-cube.md')
  await writeFile(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
  await writeFile(mdPath, markdown, 'utf8')
  log('\n=== Benchmark summary ===')
  for (const line of report.conclusions) log('- ' + line)
  log(`JSON: ${jsonPath}`)
  log(`Markdown: ${mdPath}`)
  if (!cameraMetrics.gateOk) throw new Error('planar camera accuracy gate failed: ' + cameraMetrics.gateFailures.join('; '))
  log('BENCHMARK_PASS')
}

let failed = false
try { await main() } catch (error) { failed = true; console.error('BENCHMARK_FAILED: ' + (error instanceof Error ? error.message : String(error))) }
finally {
  if (!keep) await rm(tempRoot, { recursive: true, force: true })
  else console.log('Kept project: ' + projectDir)
}
if (failed) process.exit(1)
