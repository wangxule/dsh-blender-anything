import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  createBuildEvidenceLock,
  currentLockSha256,
  currentReviewBinding,
  evidenceLockPath,
  refreshLockAfterRender,
  verifyEvidenceLock,
} from '../../src/evidence-lock.js'
import { getEngineInfo } from '../../src/engine.js'
import { sha256File } from '../../src/util.js'

const REFERENCE = {
  sources: [{ id: 'image-01', type: 'image', path: 'references/image-01.png', width: 640, height: 480 }],
  derived: {
    imageOverview: 'references/image-overview.jpg',
    frames: [{ id: 'frame-01', videoId: 'video-01', path: 'references/frames/frame-01.jpg', width: 640, height: 360 }],
    closeups: [{ id: 'image-01-detail-01', sourceId: 'image-01', path: 'references/closeups/closeup-01.jpg', box: [0, 0, 100, 100] }],
    grids: [{ id: 'image-01-grid', sourceId: 'image-01', path: 'references/grids/grid-01.jpg', width: 640, height: 480, coordinateSpace: 'source-pixels' }],
    videoSheets: [],
  },
}

const PLAN = {
  title: 'Evidence lock fixture',
  summary: 'Minimal plan used to exercise the evidence lock.',
  scale: { status: 'estimated', basis: 'fixture data' },
  evidence: [{ id: 'e1', source: 'image-01', observation: 'fixture', confidence: 'estimated' }],
  parts: [{ id: 'base', name: 'Base', confidence: 'estimated', evidence: ['e1'] }],
  buildInputs: ['inputs/params.json'],
}

const REFERENCE_IMAGE_PATHS = [
  'references/closeups/closeup-01.jpg',
  'references/frames/frame-01.jpg',
  'references/grids/grid-01.jpg',
  'references/image-01.png',
  'references/image-overview.jpg',
]

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function writeFiles(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    const absolute = path.join(dir, rel)
    await mkdir(path.dirname(absolute), { recursive: true })
    await writeFile(absolute, text)
  }
}

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'))
}

async function makeFixture(options = {}) {
  const { optional = true, review = null } = options
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-lock-test-'))
  const project = {
    schemaVersion: 1,
    title: 'Evidence lock fixture',
    iteration: 1,
    latestBuild: {
      ok: true,
      iteration: 1,
      runId: 'build-run-1',
      renders: optional ? ['renders/iter-01/front.png', 'renders/iter-01/iso.png'] : [],
    },
    latestReview: null,
    timeline: [],
  }
  const baseFiles = {
    'project.json': JSON.stringify(project, null, 2) + '\n',
    'build.py': 'print("fixture build")\n',
    'scene.blend': 'BLENDER-FIXTURE\n',
    'runs/build-run-1/summary.json': JSON.stringify({ action: 'build', ok: true, runId: 'build-run-1', iteration: 1 }) + '\n',
    'evidence/engine/iter-01-measure.json': JSON.stringify({ kind: 'engineMeasure', id: 'measure', iteration: 1, buildRunId: 'build-run-1', outcome: 'pass' }) + '\n',
  }
  const optionalFiles = {
    'plan.json': JSON.stringify(PLAN, null, 2) + '\n',
    'references/reference.json': JSON.stringify(REFERENCE, null, 2) + '\n',
    'references/image-01.png': 'reference image bytes\n',
    'references/image-overview.jpg': 'reference overview bytes\n',
    'references/frames/frame-01.jpg': 'reference frame bytes\n',
    'references/closeups/closeup-01.jpg': 'reference closeup bytes\n',
    'references/grids/grid-01.jpg': 'reference grid bytes\n',
    'references/calibrations.json': JSON.stringify({ schemaVersion: 1, calibrations: [] }) + '\n',
    'references/measurements.json': JSON.stringify({ schemaVersion: 1, measurements: [] }) + '\n',
    'inputs/params.json': JSON.stringify({ size_m: 0.12 }) + '\n',
    'renders/iter-01/front.png': 'front render bytes\n',
    'renders/iter-01/iso.png': 'iso render bytes\n',
    'renders/iter-01/report.json': JSON.stringify({ action: 'render', ok: true, iteration: 1, renders: ['renders/iter-01/front.png', 'renders/iter-01/iso.png'] }) + '\n',
    'evidence/engine/iter-01-audit.json': JSON.stringify({ kind: 'engineCheck', id: 'audit', op: 'audit_mesh', iteration: 1, buildRunId: 'build-run-1' }) + '\n',
  }
  await writeFiles(dir, baseFiles)
  if (optional) await writeFiles(dir, optionalFiles)
  const created = await createBuildEvidenceLock({
    projectDir: dir,
    iteration: 1,
    buildRunId: 'build-run-1',
    scriptPath: 'build.py',
    scriptSha256: await sha256File(path.join(dir, 'build.py')),
    buildReportPath: path.join(dir, 'runs', 'build-run-1', 'summary.json'),
    ...(optional ? {
      renderReportPath: path.join(dir, 'renders', 'iter-01', 'report.json'),
      renders: ['renders/iter-01/iso.png', 'renders/iter-01/front.png'],
      engineChecks: [{ id: 'audit', op: 'audit_mesh', execution: 'completed', verdict: 'pass', receipt: 'evidence/engine/iter-01-audit.json' }],
    } : { renders: [], engineChecks: [] }),
    engineMeasure: { outcome: 'pass', execution: 'completed', itemCount: 1, pairCount: 2, receipt: 'evidence/engine/iter-01-measure.json' },
    plan: optional ? PLAN : null,
    reference: optional ? REFERENCE : null,
    stats: {},
  })
  if (review) {
    const lockSha256 = await currentLockSha256(dir)
    const withReview = { ...project, latestReview: review(lockSha256) }
    await writeFile(path.join(dir, 'project.json'), JSON.stringify(withReview, null, 2) + '\n')
  }
  return { dir, created, lock: created.lock, cleanup: async () => { await rm(dir, { recursive: true, force: true }) } }
}

test('createBuildEvidenceLock seals every evidence slot and verifyEvidenceLock accepts the baseline', async () => {
  const { dir, created, cleanup } = await makeFixture()
  try {
    assert.equal(created.ok, true)
    assert.deepEqual(created.warnings, [])
    assert.match(created.lockSha256, /^[0-9a-f]{64}$/)
    const lock = created.lock
    assert.equal(lock.schemaVersion, 1)
    assert.equal(lock.iteration, 1)
    assert.equal(lock.buildRunId, 'build-run-1')
    assert.equal(typeof lock.createdAt, 'string')
    assert.equal(typeof lock.updatedAt, 'string')
    assert.deepEqual(lock.warnings, [])
    assert.equal(lock.engine.name, 'dsh_blender_runtime')
    assert.equal(lock.engine.treeDigest, getEngineInfo().treeDigest)
    assert.equal(lock.engine.intactAtBuild, true)
    assert.equal(lock.engine.kernelVersion, null)
    assert.equal(lock.toolchain.node, process.version)
    assert.equal(lock.toolchain.platform, process.platform)
    assert.equal(lock.toolchain.arch, process.arch)
    assert.equal(typeof lock.toolchain.pluginVersion, 'string')
    assert.equal(lock.files.plan.path, 'plan.json')
    assert.equal(lock.files.reference.path, 'references/reference.json')
    assert.equal(lock.files.calibrations.path, 'references/calibrations.json')
    assert.equal(lock.files.measurements.path, 'references/measurements.json')
    assert.deepEqual(lock.files.referenceFiles.map((file) => file.path).sort(), REFERENCE_IMAGE_PATHS)
    for (const descriptor of lock.files.referenceFiles) assert.match(descriptor.sha256, /^[0-9a-f]{64}$/)
    assert.equal(lock.files.buildScript.path, 'build.py')
    assert.equal(lock.files.buildScript.sha256, await sha256File(path.join(dir, 'build.py')))
    assert.deepEqual(lock.files.buildInputs.map((file) => file.path), ['inputs/params.json'])
    assert.equal(lock.files.scene.path, 'scene.blend')
    assert.equal(lock.files.buildReport.path, 'runs/build-run-1/summary.json')
    assert.equal(lock.files.renderReport.path, 'renders/iter-01/report.json')
    assert.deepEqual(new Set(lock.renders.map((file) => file.path)), new Set(['renders/iter-01/front.png', 'renders/iter-01/iso.png']))
    for (const descriptor of lock.renders) assert.match(descriptor.sha256, /^[0-9a-f]{64}$/)
    assert.equal(lock.engineMeasure.outcome, 'pass')
    assert.equal(lock.engineMeasure.execution, 'completed')
    assert.equal(lock.engineMeasure.itemCount, 1)
    assert.equal(lock.engineMeasure.pairCount, 2)
    assert.equal(lock.engineMeasure.receipt.path, 'evidence/engine/iter-01-measure.json')
    assert.match(lock.engineMeasure.receipt.sha256, /^[0-9a-f]{64}$/)
    assert.equal(lock.engineChecks.length, 1)
    assert.equal(lock.engineChecks[0].id, 'audit')
    assert.equal(lock.engineChecks[0].op, 'audit_mesh')
    assert.equal(lock.engineChecks[0].execution, 'completed')
    assert.equal(lock.engineChecks[0].verdict, 'pass')
    assert.equal(lock.engineChecks[0].receipt.path, 'evidence/engine/iter-01-audit.json')
    const verified = await verifyEvidenceLock(dir)
    assert.equal(verified.ok, true, verified.errors.join('; '))
    assert.deepEqual(verified.errors, [])
    assert.deepEqual(verified.stale, [])
    assert.equal(verified.lockSha256, created.lockSha256)
    assert.equal(await currentLockSha256(dir), created.lockSha256)
    assert.deepEqual(verified.lock, lock)
  } finally {
    await cleanup()
  }
})

test('modifying sealed plan, reference index, build inputs, build.py, scene, renders or engine receipts reports stale', async () => {
  const { dir, cleanup } = await makeFixture()
  try {
    const cases = [
      ['plan.json', /plan: file changed since the build \(plan\.json\)/],
      ['references/reference.json', /reference index: file changed since the build \(references\/reference\.json\)/],
      ['inputs/params.json', /buildInputs\[0\]: file changed since the build \(inputs\/params\.json\)/],
      ['build.py', /buildScript: file changed since the build \(build\.py\)/],
      ['scene.blend', /scene: file changed since the build \(scene\.blend\)/],
      ['renders/iter-01/iso.png', /renders\[\d+\]: file changed since the build \(renders\/iter-01\/iso\.png\)/],
      ['renders/iter-01/report.json', /render report: file changed since the build \(renders\/iter-01\/report\.json\)/],
      ['evidence/engine/iter-01-measure.json', /engineMeasure receipt: file changed since the build \(evidence\/engine\/iter-01-measure\.json\)/],
      ['evidence/engine/iter-01-audit.json', /engineChecks\[audit\] receipt: file changed since the build \(evidence\/engine\/iter-01-audit\.json\)/],
    ]
    for (const [rel, pattern] of cases) {
      const absolute = path.join(dir, rel)
      const original = await readFile(absolute)
      try {
        await writeFile(absolute, Buffer.concat([original, Buffer.from('\nTAMPER\n')]))
        const verified = await verifyEvidenceLock(dir)
        assert.equal(verified.ok, false, 'tampered ' + rel + ' must fail verification')
        assert.ok(verified.errors.some((error) => pattern.test(error)), `expected ${pattern} in errors ${JSON.stringify(verified.errors)}`)
        assert.ok(verified.stale.some((error) => pattern.test(error)), `expected ${pattern} in stale ${JSON.stringify(verified.stale)}`)
      } finally {
        await writeFile(absolute, original)
      }
    }
    const deletions = [
      ['scene.blend', /scene: file is missing \(scene\.blend\)/],
      ['build.py', /buildScript: file is missing \(build\.py\)/],
      ['renders/iter-01/front.png', /renders\[\d+\]: file is missing \(renders\/iter-01\/front\.png\)/],
      ['renders/iter-01/report.json', /render report: file is missing \(renders\/iter-01\/report\.json\)/],
      ['references/measurements.json', /measurements: file is missing \(references\/measurements\.json\)/],
      ['evidence/engine/iter-01-audit.json', /engineChecks\[audit\] receipt: file is missing \(evidence\/engine\/iter-01-audit\.json\)/],
    ]
    for (const [rel, pattern] of deletions) {
      const absolute = path.join(dir, rel)
      const original = await readFile(absolute)
      try {
        await unlink(absolute)
        const verified = await verifyEvidenceLock(dir)
        assert.equal(verified.ok, false, 'deleted ' + rel + ' must fail verification')
        assert.ok(verified.errors.some((error) => pattern.test(error)), `expected ${pattern} in errors ${JSON.stringify(verified.errors)}`)
        assert.ok(verified.stale.some((error) => pattern.test(error)), `expected ${pattern} in stale ${JSON.stringify(verified.stale)}`)
      } finally {
        await mkdir(path.dirname(absolute), { recursive: true })
        await writeFile(absolute, original)
      }
    }
    const restored = await verifyEvidenceLock(dir)
    assert.equal(restored.ok, true, restored.errors.join('; '))
    assert.deepEqual(restored.stale, [])
  } finally {
    await cleanup()
  }
})

test('reference source images and every derived asset are locked by hash', async () => {
  const { dir, lock, cleanup } = await makeFixture()
  try {
    assert.deepEqual(lock.files.referenceFiles.map((file) => file.path).sort(), REFERENCE_IMAGE_PATHS)
    for (const rel of REFERENCE_IMAGE_PATHS) {
      const index = lock.files.referenceFiles.findIndex((file) => file.path === rel)
      assert.ok(index >= 0, 'missing reference descriptor ' + rel)
      const absolute = path.join(dir, rel)
      const original = await readFile(absolute)
      const pattern = new RegExp('referenceFiles\\[' + index + '\\]: file changed since the build \\(' + escapeRegExp(rel) + '\\)')
      try {
        await writeFile(absolute, Buffer.concat([original, Buffer.from('\nOVERWRITTEN\n')]))
        const verified = await verifyEvidenceLock(dir)
        assert.equal(verified.ok, false, 'overwritten reference asset ' + rel + ' must fail verification')
        assert.ok(verified.errors.some((error) => pattern.test(error)), `expected ${pattern} in ${JSON.stringify(verified.errors)}`)
        assert.ok(verified.stale.some((error) => pattern.test(error)), `expected ${pattern} in ${JSON.stringify(verified.stale)}`)
      } finally {
        await writeFile(absolute, original)
      }
    }
    const restored = await verifyEvidenceLock(dir)
    assert.equal(restored.ok, true, restored.errors.join('; '))
  } finally {
    await cleanup()
  }
})

test('missing locks, project mismatches and unsupported lock schemas are reported as errors', async () => {
  const empty = await mkdtemp(path.join(os.tmpdir(), 'ba-lock-empty-'))
  try {
    const missing = await verifyEvidenceLock(empty)
    assert.equal(missing.ok, false)
    assert.deepEqual(missing.errors, ['Evidence lock is missing. Run blender_anything_run action=build before export.'])
    assert.deepEqual(missing.stale, [])
    assert.equal(missing.lock, null)
    assert.equal(missing.lockSha256, null)
    assert.equal(await currentLockSha256(empty), null)
  } finally {
    await rm(empty, { recursive: true, force: true })
  }
  const { dir, created, cleanup } = await makeFixture()
  try {
    const projectPath = path.join(dir, 'project.json')
    const projectOriginal = await readFile(projectPath)
    const lockPath = evidenceLockPath(dir)
    const lockOriginal = await readFile(lockPath)
    const baselineSha = created.lockSha256
    try {
      const project = JSON.parse(projectOriginal.toString('utf8'))
      project.latestBuild.runId = 'different-build-run'
      await writeFile(projectPath, JSON.stringify(project, null, 2) + '\n')
      const mismatch = await verifyEvidenceLock(dir)
      assert.equal(mismatch.ok, false)
      assert.ok(mismatch.errors.some((error) => /Evidence lock belongs to build iteration 1 \(build-run-1\)/.test(error)))
      assert.deepEqual(mismatch.stale, [])
    } finally {
      await writeFile(projectPath, projectOriginal)
    }
    try {
      await unlink(projectPath)
      const missingProject = await verifyEvidenceLock(dir)
      assert.equal(missingProject.ok, false)
      assert.ok(missingProject.errors.some((error) => /project\.json is missing; the evidence lock cannot be tied to a current build/.test(error)))
      assert.deepEqual(missingProject.stale, [])
    } finally {
      await writeFile(projectPath, projectOriginal)
    }
    try {
      const edited = { ...JSON.parse(lockOriginal.toString('utf8')), schemaVersion: 2 }
      await writeFile(lockPath, JSON.stringify(edited, null, 2) + '\n')
      const unsupported = await verifyEvidenceLock(dir)
      assert.equal(unsupported.ok, false)
      assert.ok(unsupported.errors.some((error) => /schemaVersion is unsupported: 2/.test(error)))
      assert.equal(unsupported.lockSha256, await currentLockSha256(dir))
      assert.notEqual(unsupported.lockSha256, baselineSha)
    } finally {
      await writeFile(lockPath, lockOriginal)
    }
    const restored = await verifyEvidenceLock(dir)
    assert.equal(restored.ok, true, restored.errors.join('; '))
  } finally {
    await cleanup()
  }
})

test('extra engine receipts are not sealed; editing the lock is only detectable through lockSha256', async () => {
  const { dir, cleanup } = await makeFixture()
  try {
    const beforeSha = await currentLockSha256(dir)
    const extraRel = 'evidence/engine/iter-01-extra.json'
    const extraAbs = path.join(dir, extraRel)
    await writeFile(extraAbs, JSON.stringify({ kind: 'engineCheck', id: 'extra', op: 'audit_gate', iteration: 1, buildRunId: 'build-run-1' }) + '\n')
    const afterExtraFile = await verifyEvidenceLock(dir)
    assert.equal(afterExtraFile.ok, true, 'verifyEvidenceLock checks only receipts listed in lock.engineChecks')
    assert.deepEqual(afterExtraFile.stale, [])
    assert.equal(await currentLockSha256(dir), beforeSha, 'an unlisted receipt does not change the lock file')
    const lockPath = evidenceLockPath(dir)
    const lock = await readJson(lockPath)
    lock.engineChecks.push({
      id: 'extra',
      op: 'audit_gate',
      execution: 'completed',
      verdict: 'pass',
      reason: null,
      receipt: { path: extraRel, sha256: await sha256File(extraAbs) },
    })
    await writeFile(lockPath, JSON.stringify(lock, null, 2) + '\n')
    const afterLockEdit = await verifyEvidenceLock(dir)
    assert.equal(afterLockEdit.ok, true, 'the lock has no self-hash, so a rewritten lock with valid receipts still verifies')
    assert.deepEqual(afterLockEdit.stale, [])
    const newSha = await currentLockSha256(dir)
    assert.notEqual(newSha, beforeSha)
    assert.equal(afterLockEdit.lockSha256, newSha)
    const binding = await currentReviewBinding(dir)
    assert.equal(binding.lockSha256, newSha, 'downstream review/critic bindings observe the edited lock hash')
  } finally {
    await cleanup()
  }
})

test('optional files absent at lock time stay absent; creating one later is an error', async () => {
  const { dir, created, lock, cleanup } = await makeFixture({ optional: false })
  try {
    assert.equal(created.ok, true)
    assert.deepEqual(created.warnings, [])
    for (const slot of ['plan', 'reference', 'calibrations', 'measurements', 'renderReport']) {
      assert.equal(lock.files[slot], null, 'optional slot ' + slot + ' must stay absent')
    }
    assert.deepEqual(lock.files.referenceFiles, [])
    assert.deepEqual(lock.files.buildInputs, [])
    assert.deepEqual(lock.renders, [])
    assert.deepEqual(lock.engineChecks, [])
    assert.equal(lock.files.buildScript.path, 'build.py')
    assert.equal(lock.files.scene.path, 'scene.blend')
    assert.equal(lock.files.buildReport.path, 'runs/build-run-1/summary.json')
    assert.equal(lock.engineMeasure.receipt.path, 'evidence/engine/iter-01-measure.json')
    const baseline = await verifyEvidenceLock(dir)
    assert.equal(baseline.ok, true, baseline.errors.join('; '))
    assert.deepEqual(baseline.stale, [])
    const additions = [
      ['references/calibrations.json', JSON.stringify({ schemaVersion: 1, calibrations: [] }) + '\n', /calibrations: file did not exist at build time but now exists/],
      ['references/measurements.json', JSON.stringify({ schemaVersion: 1, measurements: [] }) + '\n', /measurements: file did not exist at build time but now exists/],
      ['plan.json', JSON.stringify(PLAN, null, 2) + '\n', /plan: file did not exist at build time but now exists/],
      ['references/reference.json', JSON.stringify(REFERENCE, null, 2) + '\n', /reference index: file did not exist at build time but now exists/],
      ['renders/iter-01/report.json', JSON.stringify({ action: 'render', ok: true }) + '\n', /render report: file did not exist at build time but now exists/],
    ]
    for (const [rel, text, pattern] of additions) {
      const absolute = path.join(dir, rel)
      await mkdir(path.dirname(absolute), { recursive: true })
      await writeFile(absolute, text)
      try {
        const added = await verifyEvidenceLock(dir)
        assert.equal(added.ok, false, 'creating ' + rel + ' after the lock must fail verification')
        assert.ok(added.errors.some((error) => pattern.test(error)), `expected ${pattern} in ${JSON.stringify(added.errors)}`)
        assert.deepEqual(added.stale, [], 'new optional files are errors, not stale hashes')
      } finally {
        await unlink(absolute)
      }
      const removed = await verifyEvidenceLock(dir)
      assert.equal(removed.ok, true, removed.errors.join('; '))
    }
  } finally {
    await cleanup()
  }
})

test('refreshLockAfterRender replaces only renders, renderReport and updatedAt', async () => {
  const { dir, cleanup } = await makeFixture()
  try {
    const lockPath = evidenceLockPath(dir)
    const before = await readJson(lockPath)
    const beforeSha = await currentLockSha256(dir)
    const newRenderRel = 'renders/iter-01/iso-v2.png'
    const newRenderAbs = path.join(dir, newRenderRel)
    await writeFile(newRenderAbs, 'new iso render bytes\n')
    const reportRel = 'renders/iter-01/report.json'
    const reportAbs = path.join(dir, reportRel)
    await writeFile(reportAbs, JSON.stringify({ action: 'render', ok: true, iteration: 1, renders: [newRenderRel] }) + '\n')
    const refreshed = await refreshLockAfterRender({ projectDir: dir, iteration: 1, renders: [newRenderRel] })
    assert.equal(refreshed.ok, true)
    assert.equal(refreshed.skipped, false)
    assert.deepEqual(refreshed.warnings, [])
    assert.notEqual(refreshed.lockSha256, beforeSha)
    assert.equal(refreshed.lockSha256, await currentLockSha256(dir))
    const after = await readJson(lockPath)
    assert.deepEqual(after.renders, [{ path: newRenderRel, sha256: await sha256File(newRenderAbs) }])
    assert.deepEqual(after.files.renderReport, { path: reportRel, sha256: await sha256File(reportAbs) })
    assert.equal(after.updatedAt >= before.updatedAt, true)
    assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort())
    for (const key of Object.keys(before)) {
      if (['updatedAt', 'renders', 'files'].includes(key)) continue
      assert.deepEqual(after[key], before[key], 'refresh must preserve lock.' + key)
    }
    assert.deepEqual(Object.keys(after.files).sort(), Object.keys(before.files).sort())
    for (const key of Object.keys(before.files)) {
      if (key === 'renderReport') continue
      assert.deepEqual(after.files[key], before.files[key], 'refresh must preserve lock.files.' + key)
    }
    assert.deepEqual(after.engineChecks, before.engineChecks)
    assert.deepEqual(after.engineMeasure, before.engineMeasure)
    await unlink(path.join(dir, 'renders/iter-01/front.png'))
    await unlink(path.join(dir, 'renders/iter-01/iso.png'))
    const verified = await verifyEvidenceLock(dir)
    assert.equal(verified.ok, true, 'old renders are no longer sealed after refresh: ' + verified.errors.join('; '))
    const customRenderRel = 'renders/iter-01/front-v2.png'
    const customRenderAbs = path.join(dir, customRenderRel)
    await writeFile(customRenderAbs, 'second refresh render bytes\n')
    const customReportRel = 'renders/iter-01/custom-report.json'
    const customReportAbs = path.join(dir, customReportRel)
    await writeFile(customReportAbs, JSON.stringify({ action: 'render', ok: true, custom: true }) + '\n')
    const second = await refreshLockAfterRender({ projectDir: dir, iteration: 1, renders: [customRenderRel], renderReportPath: customReportAbs })
    assert.equal(second.ok, true)
    const afterSecond = await readJson(lockPath)
    assert.deepEqual(afterSecond.renders, [{ path: customRenderRel, sha256: await sha256File(customRenderAbs) }])
    assert.deepEqual(afterSecond.files.renderReport, { path: customReportRel, sha256: await sha256File(customReportAbs) })
    const shaBeforeMismatch = await currentLockSha256(dir)
    const mismatch = await refreshLockAfterRender({ projectDir: dir, iteration: 2, renders: [customRenderRel] })
    assert.equal(mismatch.ok, false)
    assert.equal(mismatch.skipped, true)
    assert.equal(mismatch.lockSha256, null)
    assert.match(mismatch.warnings[0], /belongs to iteration 1, not 2/)
    assert.equal(await currentLockSha256(dir), shaBeforeMismatch, 'a skipped refresh must not rewrite the lock')
    const empty = await mkdtemp(path.join(os.tmpdir(), 'ba-lock-refresh-empty-'))
    try {
      const none = await refreshLockAfterRender({ projectDir: empty, iteration: 1, renders: [] })
      assert.equal(none.ok, false)
      assert.equal(none.skipped, true)
      assert.equal(none.lockSha256, null)
      assert.match(none.warnings[0], /No evidence lock exists/)
    } finally {
      await rm(empty, { recursive: true, force: true })
    }
  } finally {
    await cleanup()
  }
})

test('currentReviewBinding captures lock and review fingerprints and follows lock rewrites', async () => {
  const reviewFields = (lockSha256) => ({
    lockSha256,
    buildIteration: 1,
    reportSha256: 'a'.repeat(64),
    sheetSha256: 'b'.repeat(64),
    pairs: 2,
  })
  const { dir, created, cleanup } = await makeFixture({ review: reviewFields })
  try {
    const lockSha256 = created.lockSha256
    const binding = await currentReviewBinding(dir)
    assert.deepEqual(binding, {
      schemaVersion: 1,
      lockSha256,
      buildIteration: 1,
      buildRunId: 'build-run-1',
      review: reviewFields(lockSha256),
    })
    assert.equal(await currentLockSha256(dir), lockSha256)
    const overridden = await currentReviewBinding(dir, { lockSha256: 'f'.repeat(64) })
    assert.equal(overridden.lockSha256, 'f'.repeat(64))
    assert.equal(overridden.buildIteration, 1)
    assert.deepEqual(overridden.review, reviewFields(lockSha256))
    const noReview = await currentReviewBinding(dir, { project: { latestReview: null } })
    assert.equal(noReview.review, null)
    assert.equal(noReview.lockSha256, lockSha256)
    assert.equal(noReview.buildIteration, 1)
    assert.equal(noReview.buildRunId, 'build-run-1')
    const empty = await mkdtemp(path.join(os.tmpdir(), 'ba-lock-binding-empty-'))
    try {
      assert.equal(await currentLockSha256(empty), null)
      assert.deepEqual(await currentReviewBinding(empty), { schemaVersion: 1, lockSha256: null, buildIteration: null, buildRunId: null, review: null })
    } finally {
      await rm(empty, { recursive: true, force: true })
    }
    await writeFile(path.join(dir, 'renders/iter-01/iso.png'), 'changed iso for refresh\n')
    await writeFile(path.join(dir, 'renders/iter-01/report.json'), JSON.stringify({ action: 'render', ok: true, refreshed: true }) + '\n')
    const refreshed = await refreshLockAfterRender({ projectDir: dir, iteration: 1, renders: ['renders/iter-01/iso.png'] })
    assert.equal(refreshed.ok, true)
    const afterRefresh = await currentReviewBinding(dir)
    assert.equal(afterRefresh.lockSha256, refreshed.lockSha256)
    assert.notEqual(afterRefresh.lockSha256, lockSha256)
    assert.equal(afterRefresh.review.lockSha256, lockSha256, 'the recorded review still carries the old lock fingerprint')
    assert.notEqual(afterRefresh.review.lockSha256, afterRefresh.lockSha256)
  } finally {
    await cleanup()
  }
})
