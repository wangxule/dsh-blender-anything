import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'
import { currentLockSha256, currentReviewBinding } from '../../src/evidence-lock.js'

const signal = new AbortController().signal

async function writeTree(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    const absolute = path.join(dir, rel)
    await mkdir(path.dirname(absolute), { recursive: true })
    await writeFile(absolute, text)
  }
}

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'))
}

function makeTools() {
  const tools = createTools(normalizeConfig({}))
  return { tools, byName: new Map(tools.map((tool) => [tool.name, tool])) }
}

function statusPlan(contract) {
  return {
    title: 'Status contract fixture',
    summary: 'Plan with a review-only contract.',
    scale: { status: 'estimated', basis: 'fixture data' },
    evidence: [{ id: 'e1', source: 'image-01', observation: 'fixture observation', confidence: 'estimated' }],
    parts: [{ id: 'base', name: 'Base', confidence: 'estimated', evidence: ['e1'] }],
    ...(contract ? { contract } : {}),
  }
}

test('createTools returns the five contract-aware tools in the documented order', () => {
  const { tools, byName } = makeTools()
  assert.deepEqual(tools.map((tool) => tool.name), [
    'blender_anything_ingest', 'blender_anything_plan', 'blender_anything_engine', 'blender_anything_run', 'blender_anything_review',
  ])
  const plan = byName.get('blender_anything_plan')
  const run = byName.get('blender_anything_run')
  const review = byName.get('blender_anything_review')
  const engine = byName.get('blender_anything_engine')
  assert.deepEqual(plan.parameters.properties.action.enum, ['save', 'get', 'calibrate', 'measure'])
  assert.deepEqual(engine.parameters.properties.action.enum, ['catalog', 'help', 'call'])
  assert.deepEqual(run.parameters.properties.action.enum, ['doctor', 'build', 'render', 'export', 'sculta'])
  assert.deepEqual(review.parameters.required, ['action', 'project_dir'])
  assert.deepEqual(review.parameters.properties.action.enum, ['compare', 'status', 'preset', 'recipe', 'ledger', 'palette', 'critic_prepare', 'critic_record', 'grade', 'handoff'])
  assert.equal(review.parameters.properties.carry_forward.type, 'boolean')
  assert.match(review.parameters.properties.carry_forward.description, /copy all currently open registry defects/)
  assert.equal(review.parameters.properties.controls.type, 'integer')
  assert.match(review.parameters.properties.controls.description, /hidden control pairs \(0-2\)/)
  assert.equal(review.parameters.properties.iteration.type, 'integer')
  assert.match(review.parameters.properties.verdict.description, /independent:true/)
  assert.match(review.description, /action=status reports the checklist/)
  assert.match(review.description, /plan\.contract exists, the evaluated contract with per-check results/)
  assert.match(review.description, /pair refs bound to the current evidence lock/)
  assert.match(review.description, /critic_prepare builds an immutable blind critic packet/)
  assert.match(review.description, /critic_record validates and records an independent reviewer verdict/)
  assert.match(review.description, /carry_forward snapshots all open defects into the round/)
  assert.match(review.description, /bound to the current lock\/review/)
  assert.match(plan.description, /contract\?:/)
  assert.match(plan.description, /engineChecks\?:/)
  assert.match(run.description, /runs automatic AABB plus part-frame OBB measurement and build-stage plan\.contract engineChecks/)
  assert.match(run.description, /plan\.contract exists it is evaluated before any deliverable is created/)
})

test('every tool output.render returns ContentBlock arrays', async () => {
  const { tools, byName } = makeTools()
  const engine = byName.get('blender_anything_engine')
  const catalog = await engine.execute({ action: 'catalog' }, { signal })
  const help = await engine.execute({ action: 'help', family: 'audit', op: 'audit_mesh' }, { signal })
  const engineOutputs = [
    engine.output.render({ action: 'catalog' }, catalog),
    engine.output.render({ action: 'help', family: 'audit', op: 'audit_mesh' }, help),
    engine.output.render({ action: 'catalog' }, null),
  ]
  for (const rendered of engineOutputs) {
    assert.ok(Array.isArray(rendered), 'renderEngine must return an array of content blocks')
    assert.ok(rendered.length > 0)
    for (const block of rendered) {
      assert.equal(block.type, 'text')
      assert.equal(typeof block.text, 'string')
    }
  }
  assert.match(engineOutputs[0][0].text, /Precision engine catalog: 39 operation\(s\)\./)
  const fallback = { ok: true, summary: 'render fixture', action: 'status', counts: {}, sources: [], frames: [], closeups: [], grids: [], warnings: [], nextSteps: [] }
  for (const tool of tools) {
    const rendered = tool.output.render({}, tool === engine ? catalog : fallback)
    assert.ok(Array.isArray(rendered), `${tool.name} output.render must return an array of content blocks`)
    assert.ok(rendered.length > 0, `${tool.name} output.render must return at least one block`)
    for (const block of rendered) {
      assert.equal(block.type, 'text')
      assert.equal(typeof block.text, 'string')
    }
  }
})

test('engine output renders top-level help and inline call results', async () => {
  const { byName } = makeTools()
  const engine = byName.get('blender_anything_engine')
  const help = await engine.execute({ action: 'help' }, { signal })
  const helpText = engine.output.render({ action: 'help' }, help)[0].text
  assert.match(helpText, /Families: reference \(10\), fit \(1\), planning \(10\), audit \(9\), assembly \(3\), visual \(6\)/)
  assert.match(helpText, /Denied file-selection args: file, file_a, file_b, manifest/)
  assert.match(helpText, /Build-only: /)
  assert.equal(engine.output.render({}, help)[0].text.length > 0, true)
  const callResult = {
    ok: true, action: 'call', callId: 'call-01', execution: 'completed', verdict: null,
    receipt: 'evidence/engine/call-01.json', result: { ok: true, value: 42 },
  }
  const callText = engine.output.render({ action: 'call' }, callResult)[0].text
  assert.match(callText, /Result:/)
  assert.match(callText, /"value": 42/)
  const truncated = engine.output.render({ action: 'call' }, { ...callResult, result: { blob: 'x'.repeat(7000) } })[0].text
  assert.match(truncated, /… truncated; full result: evidence\/engine\/call-01\.json/)
})

test('a failing run action does not create project.json in an empty directory', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-tools-empty-'))
  try {
    const { byName } = makeTools()
    const run = byName.get('blender_anything_run')
    await assert.rejects(() => run.execute({ action: 'build', project_dir: dir }, { signal }), /No project\.json in/)
    await assert.rejects(() => stat(path.join(dir, 'project.json')), (error) => error.code === 'ENOENT')
    const nested = path.join(dir, 'nested')
    await assert.rejects(() => run.execute({ action: 'build', project_dir: nested }, { signal }), /No project\.json in/)
    await assert.rejects(() => stat(path.join(nested, 'project.json')), (error) => error.code === 'ENOENT')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('review action=status returns the evaluated contract and renders its failures', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-tools-status-'))
  try {
    await writeTree(dir, {
      'project.json': JSON.stringify({ schemaVersion: 1, title: 'Status contract fixture', iteration: 0, latestBuild: null, latestReview: null, timeline: [] }, null, 2) + '\n',
      'references/reference.json': JSON.stringify({ sources: [{ id: 'image-01', type: 'image', path: 'references/image-01.png', width: 640, height: 480 }], derived: {} }, null, 2) + '\n',
      'references/image-01.png': 'reference image bytes\n',
      'plan.json': JSON.stringify(statusPlan({ version: 1, requiredChecks: ['review'] }), null, 2) + '\n',
    })
    const { byName } = makeTools()
    const review = byName.get('blender_anything_review')
    const status = await review.execute({ action: 'status', project_dir: dir }, { signal })
    assert.equal(status.ok, true)
    assert.equal(status.action, 'status')
    assert.equal(status.contract.exists, true)
    assert.equal(status.contract.ok, false)
    assert.equal(status.contract.acceptance, 'strict')
    assert.deepEqual(status.contract.requiredChecks, ['review'])
    assert.deepEqual(status.contract.checks.map((check) => check.name), ['evidenceCurrent', 'review'])
    assert.ok(status.contract.checks.every((check) => check.ok === false))
    assert.ok(status.contract.errors.some((error) => /^evidenceCurrent: Evidence lock is missing\./.test(error)))
    assert.ok(status.contract.errors.some((error) => /^review: /.test(error)))
    const contractItem = status.checklist.find((item) => item.id === 'contract')
    assert.ok(contractItem, 'status checklist must include the contract item')
    assert.equal(contractItem.ok, false)
    assert.match(contractItem.detail, /^not met: \d+ error\(s\); failed: evidenceCurrent, review$/)
    assert.equal(status.state.readyForExport, false)
    assert.match(status.summary, /plan contract not met/)
    assert.ok(status.warnings.some((warning) => /Plan contract is not met/.test(warning)))
    const rendered = review.output.render({ action: 'status', project_dir: dir }, status)
    assert.ok(Array.isArray(rendered) && rendered.length === 1)
    const text = rendered[0].text
    assert.match(text, /Plan contract \(strict\): not met/)
    assert.match(text, /- \[failed\] evidenceCurrent:/)
    assert.match(text, /- \[failed\] review:/)
    assert.match(text, /- error: evidenceCurrent: Evidence lock is missing/)
    await writeFile(path.join(dir, 'plan.json'), JSON.stringify(statusPlan(null), null, 2) + '\n')
    const legacy = await review.execute({ action: 'status', project_dir: dir }, { signal })
    assert.equal(legacy.ok, true)
    assert.equal(legacy.contract, null)
    assert.equal(legacy.checklist.some((item) => item.id === 'contract'), false)
    assert.equal(/plan contract/i.test(legacy.summary), false)
    const legacyText = review.output.render({ action: 'status', project_dir: dir }, legacy)[0].text
    assert.equal(/Plan contract/.test(legacyText), false, 'legacy plans without a contract must not render contract output')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('review action=status reports advisory contract failures as non-blocking and follows the custom build script', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-tools-advisory-'))
  try {
    const project = {
      schemaVersion: 1, title: 'Advisory status fixture', iteration: 1,
      latestBuild: {
        ok: true, iteration: 1, script: 'scripts/custom.py',
        renders: ['renders/iter-01/front.png'],
        stats: { objectCount: 1, triangleCount: 12, meshAudit: { ok: true, checkedMeshObjects: 1, warnings: [], counts: { boundaryEdges: 0, openSurfaceObjects: 0 } } },
      },
      latestReview: null, timeline: [],
    }
    await writeTree(dir, {
      'project.json': JSON.stringify(project, null, 2) + '\n',
      'references/reference.json': JSON.stringify({ sources: [{ id: 'image-01', type: 'image', path: 'references/image-01.png', width: 640, height: 480 }], derived: {} }, null, 2) + '\n',
      'references/image-01.png': 'reference image bytes\n',
      'plan.json': JSON.stringify(statusPlan({ version: 1, acceptance: 'advisory', requiredChecks: ['review'] }), null, 2) + '\n',
      'scripts/custom.py': 'print("custom build")\n',
      'renders/iter-01/front.png': 'render bytes\n',
      'scene.blend': 'SCENE\n',
    })
    const { byName } = makeTools()
    const review = byName.get('blender_anything_review')
    const status = await review.execute({ action: 'status', project_dir: dir }, { signal })
    assert.equal(status.ok, true)
    assert.equal(status.contract.acceptance, 'advisory')
    assert.equal(status.contract.ok, false)
    const contractItem = status.checklist.find((item) => item.id === 'contract')
    assert.equal(contractItem.ok, true)
    assert.match(contractItem.detail, /^not met \(advisory; export not blocked\): \d+ error\(s\)/)
    assert.equal(status.state.readyForExport, true)
    assert.equal(status.state.missing.includes('contract'), false)
    assert.match(status.summary, /plan contract not met \(advisory\)/)
    assert.ok(status.warnings.some((warning) => /Plan contract \(advisory\) is not met; export is not blocked/.test(warning)))
    assert.equal(status.nextSteps.some((step) => /Strict export stays blocked/.test(step)), false)
    assert.equal(status.state.buildScript.path, 'scripts/custom.py')
    assert.equal(status.artifacts.buildScript.relative, 'scripts/custom.py')
    const rendered = review.output.render({ action: 'status', project_dir: dir }, status)[0].text
    assert.match(rendered, /Plan contract \(advisory\): not met/)
    await writeTree(dir, {
      'reviews/compare-01.jpg': 'sheet bytes\n',
      'project.json': JSON.stringify({ ...project, latestReview: { sheet: 'reviews/compare-01.jpg', report: 'reviews/compare-01.json', at: '2026-12-29T00:00:00.000Z', pairs: 1, iteration: 1, buildIteration: 0, lockSha256: null, reportSha256: null, sheetSha256: null, pairRefs: [] } }, null, 2) + '\n',
    })
    const stale = await review.execute({ action: 'status', project_dir: dir }, { signal })
    const reviewItem = stale.checklist.find((item) => item.id === 'review')
    assert.equal(reviewItem.ok, false)
    assert.match(reviewItem.detail, /for build iteration 0 but the current build iteration is 1; rerun action=compare with pairs/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('review critic_prepare forwards controls and current review binding; critic_record stores the same binding', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-tools-critic-'))
  try {
    await writeTree(dir, {
      'evidence/lock.json': JSON.stringify({ schemaVersion: 1, iteration: 1, buildRunId: 'build-run-1', createdAt: '2026-12-29T00:00:00.000Z', files: {}, renders: [], engineMeasure: null, engineChecks: [] }, null, 2) + '\n',
      'references/reference.json': JSON.stringify({ sources: [{ id: 'image-01', type: 'image', path: 'references/image-01.png', width: 640, height: 480 }], derived: {} }, null, 2) + '\n',
      'references/image-01.png': 'reference image bytes\n',
      'renders/iter-01/front.png': 'front render bytes\n',
      'renders/iter-01/iso.png': 'iso render bytes\n',
    })
    const lockSha256 = await currentLockSha256(dir)
    const latestReview = {
      sheet: 'reviews/compare-01.jpg',
      report: 'reviews/compare-01.json',
      at: '2026-12-29T00:00:00.000Z',
      pairs: 2,
      iteration: 1,
      buildIteration: 1,
      lockSha256,
      reportSha256: 'a'.repeat(64),
      sheetSha256: 'b'.repeat(64),
      pairRefs: [],
    }
    await writeTree(dir, {
      'project.json': JSON.stringify({
        schemaVersion: 1,
        title: 'Critic binding fixture',
        iteration: 1,
        latestBuild: { ok: true, iteration: 1, runId: 'build-run-1', renders: ['renders/iter-01/front.png', 'renders/iter-01/iso.png'] },
        latestReview,
        timeline: [],
      }, null, 2) + '\n',
    })
    const { byName } = makeTools()
    const review = byName.get('blender_anything_review')
    const expectedBinding = await currentReviewBinding(dir)
    assert.equal(expectedBinding.schemaVersion, 1)
    assert.equal(expectedBinding.lockSha256, lockSha256)
    assert.equal(expectedBinding.buildIteration, 1)
    assert.equal(expectedBinding.buildRunId, 'build-run-1')
    assert.equal(expectedBinding.review.lockSha256, lockSha256)
    assert.equal(expectedBinding.review.pairs, 2)
    const pairs = [{ reference: 'image-01', render: 'front' }, { reference: 'image-01', render: 'iso' }]
    const prepared = await review.execute({ action: 'critic_prepare', project_dir: dir, pairs, controls: 2 }, { signal })
    assert.equal(prepared.ok, true)
    assert.equal(prepared.action, 'critic_prepare')
    assert.equal(prepared.packetId, 'critic-01')
    assert.equal(prepared.realPairCount, 2)
    assert.equal(prepared.controlCount, 2, 'controls must be forwarded to critic_prepare')
    assert.equal(prepared.pairs.length, 4)
    assert.deepEqual(prepared.warnings, [])
    assert.deepEqual(prepared.manifest.files.map((file) => file.path), [
      'brief.md',
      'reference-01.png', 'render-01.png', 'reference-02.png', 'render-02.png',
      'reference-03.png', 'render-03.png', 'reference-04.png', 'render-04.png',
    ])
    assert.equal(JSON.stringify(prepared.manifest).includes(lockSha256), false, 'packet manifest must not contain the lock fingerprint')
    assert.equal(JSON.stringify(prepared.manifest).includes('build-run-1'), false, 'packet manifest must not contain build identity')
    assert.equal((await readdir(prepared.packetDir)).some((name) => /provenance/i.test(name)), false)
    const provenance = await readJson(prepared.provenancePath)
    const record = provenance.packets[prepared.packetId]
    assert.ok(record, 'provenance record must exist for the packet')
    assert.deepEqual(record.binding, expectedBinding, 'critic_prepare must store the current lock/review binding outside the packet')
    assert.equal(record.realPairCount, 2)
    assert.equal(record.controlCount, 2)
    assert.equal(record.totalPairCount, 4)
    assert.equal(record.controlsRequested, 2)
    assert.equal(record.controlsDefaulted, false)
    assert.equal(record.pairs.filter((pair) => pair.kind === 'real').length, 2)
    assert.equal(record.pairs.filter((pair) => pair.kind === 'control').length, 2)
    const verdict = {
      packetId: prepared.packetId,
      reviewer: 'independent-test-critic',
      independent: true,
      reviewSession: 'fresh-critic-session',
      summary: 'No visible blocking differences in the blind packet.',
      defects: [],
    }
    const recorded = await review.execute({ action: 'critic_record', project_dir: dir, packet: prepared.packetId, verdict }, { signal })
    assert.equal(recorded.ok, true)
    assert.equal(recorded.action, 'critic_record')
    assert.equal(recorded.packetId, 'critic-01')
    assert.equal(recorded.health.status, 'healthy')
    assert.equal(recorded.health.ok, true)
    assert.equal(recorded.health.controlCount, 2)
    assert.equal(recorded.health.realPairCount, 2)
    assert.deepEqual(recorded.entry.binding, expectedBinding, 'critic_record must store the current lock/review binding')
    assert.equal(recorded.entry.independent, true)
    assert.equal(recorded.entry.reviewSession, 'fresh-critic-session')
    const verdicts = await readJson(recorded.verdictPath)
    assert.equal(verdicts.entries.length, 1)
    assert.deepEqual(verdicts.entries[0].binding, expectedBinding)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('review action=ledger forwards carry_forward and keeps cross-round accounting in the registry', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-tools-ledger-'))
  try {
    await writeFile(path.join(dir, 'project.json'), JSON.stringify({
      schemaVersion: 1,
      title: 'Ledger fixture',
      iteration: 1,
      latestBuild: null,
      latestReview: null,
      timeline: [],
    }, null, 2) + '\n')
    const { byName } = makeTools()
    const review = byName.get('blender_anything_review')
    const ledgerPath = path.join(dir, 'reviews', 'iterations.json')
    const first = await review.execute({
      action: 'ledger',
      project_dir: dir,
      iteration: 1,
      defects: [{ priority: 'P1', observation: 'panel gap visible in iso view', evidence: 'reviews/compare-01.jpg' }],
      summary: 'round one',
    }, { signal })
    assert.equal(first.ok, true)
    assert.equal(first.action, 'ledger')
    assert.equal(first.iteration, 1)
    assert.equal(first.replaced, false)
    assert.equal(first.ledgerPath, ledgerPath)
    assert.equal(first.entry.defects.length, 1)
    assert.deepEqual(first.entry.defects[0], { id: 'D-01', priority: 'P1', observation: 'panel gap visible in iso view', evidence: ['reviews/compare-01.jpg'], status: 'open' })
    assert.equal(first.currentP0P1, 1)
    assert.equal(first.openAcrossP0P1, 1)
    assert.equal(first.stop.recommended, false)
    assert.equal(first.stop.code, 'continue')
    assert.deepEqual(first.warnings, [])
    assert.match(first.summary, /Recorded iteration 1 ledger: 1 snapshot defect/)
    const second = await review.execute({
      action: 'ledger',
      project_dir: dir,
      iteration: 2,
      defects: [],
      summary: 'round two with carry_forward',
      carry_forward: true,
    }, { signal })
    assert.equal(second.ok, true)
    assert.equal(second.iteration, 2)
    assert.equal(second.replaced, false)
    assert.deepEqual(second.entry.defects.map((defect) => defect.id), ['D-01'], 'carry_forward=true must copy open registry defects into the snapshot')
    assert.equal(second.entry.defects[0].observation, 'panel gap visible in iso view')
    assert.equal(second.currentP0P1, 1)
    assert.equal(second.openAcrossP0P1, 1)
    assert.equal(second.stop.recommended, true)
    assert.equal(second.stop.code, 'no-p0-p1-progress')
    let ledger = await readJson(ledgerPath)
    assert.equal(ledger.schemaVersion, 2)
    assert.equal(ledger.entries.length, 2)
    assert.deepEqual(ledger.entries[1].defects.map((defect) => defect.id), ['D-01'])
    assert.equal(ledger.registry.defects.length, 1, 'carry_forward must snapshot, not duplicate, the registry defect')
    const third = await review.execute({
      action: 'ledger',
      project_dir: dir,
      iteration: 3,
      defects: [],
      summary: 'round three without carry_forward',
    }, { signal })
    assert.equal(third.ok, true)
    assert.equal(third.iteration, 3)
    assert.deepEqual(third.entry.defects, [], 'carry_forward defaults to false, so the snapshot stays empty')
    assert.equal(third.currentP0P1, 0)
    assert.equal(third.openAcrossP0P1, 1, 'cross-round accounting still counts the open registry defect')
    assert.equal(third.stop.recommended, true)
    assert.equal(third.stop.code, 'no-p0-p1-progress')
    ledger = await readJson(ledgerPath)
    assert.equal(ledger.entries.length, 3)
    assert.deepEqual(ledger.entries[2].defects, [])
    assert.equal(ledger.registry.defects.length, 1)
    const fixed = await review.execute({
      action: 'ledger',
      project_dir: dir,
      iteration: 2,
      defects: [{ id: 'D-01', status: 'fixed' }],
      summary: 'round two corrected',
      carry_forward: true,
    }, { signal })
    assert.equal(fixed.ok, true)
    assert.equal(fixed.replaced, true)
    assert.equal(fixed.entry.defects.length, 1)
    assert.equal(fixed.entry.defects[0].id, 'D-01')
    assert.equal(fixed.entry.defects[0].status, 'fixed')
    assert.equal(fixed.currentP0P1, 0)
    assert.equal(fixed.openAcrossP0P1, 0)
    assert.equal(fixed.stop.recommended, true)
    assert.equal(fixed.stop.code, 'p0-p1-clear')
    ledger = await readJson(ledgerPath)
    assert.equal(ledger.entries.length, 3, 're-recording iteration 2 must replace its entry')
    assert.equal(ledger.entries[1].defects[0].status, 'fixed')
    assert.equal(ledger.registry.defects[0].status, 'fixed')
    assert.equal(ledger.registry.defects.length, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
