import test from 'node:test'
import assert from 'node:assert/strict'
import { checkBuiltDimensions } from '../../src/dimensions.js'
import { resolveContract } from '../../src/contract.js'

function planWith(rotation = [0, 0, 30], extra = {}) {
  return {
    title: 'OBB plan', summary: 'Rotated part fixture', scale: { status: 'known', basis: 'fixture' },
    evidence: [{ id: 'E-01', source: 'fixture', observation: '120 mm cube', confidence: 'measured' }],
    parts: [{ id: 'base', name: 'Base', confidence: 'measured', evidence: ['E-01'], dimensions_m: [0.12, 0.12, 0.12], objects: ['Base'], rotation_deg: rotation }],
    ...extra,
  }
}

function receiptFor({ world = [0.223923, 0.223923, 0.12], oriented = { outcome: 'pass', units: { mm_per_unit: 1000 }, size: [0.12, 0.12, 0.12], rotation: [0, 0, 30], objects: ['Base'], missing: [] } } = {}) {
  const size = world
  const receipt = {
    schemaVersion: 1, kind: 'engineMeasure', executed: true, outcome: 'pass', scene: { unchanged: true },
    result: { ok: true, units: { mm_per_unit: 1000 }, items: [{ name: 'Base', min: [0, 0, 0], max: size }] },
    oriented: null,
  }
  if (oriented) {
    receipt.oriented = {
      outcome: oriented.outcome || 'pass', executed: true, error: null,
      result: { ok: true, method: 'part-frame-obb', units: oriented.units || { mm_per_unit: 1000 }, parts: [{ id: 'base', objects: oriented.objects || ['Base'], rotationDeg: oriented.rotation || [0, 0, 30], frame: 'part', missing: oriented.missing || [], size: oriented.size || [0.12, 0.12, 0.12], size_mm: [120, 120, 120] }] },
    }
  }
  return receipt
}

test('auto mode uses the part-frame OBB for rotated parts and keeps world AABB for unrotated parts', () => {
  const result = checkBuiltDimensions({ plan: planWith(), receipt: receiptFor(), requiredParts: ['base'], mode: 'auto' })
  assert.equal(result.ok, true, JSON.stringify(result.failures))
  assert.equal(result.frameMode, 'auto')
  assert.deepEqual(result.frameCoverage, { oriented: 1, world: 0 })
  assert.equal(result.parts[0].frame, 'oriented')
  assert.deepEqual(result.parts[0].dimensions.x, { pass: true, frame: 'oriented', targetMm: 120, actualMm: 120, deltaMm: 0, toleranceMm: 2, failures: [] })
  assert.match(result.warnings[0], /part-frame OBBs/i)
  assert.match(result.note, /part-frame OBB/)
})

test('world mode preserves v0.8 AABB behavior while explicit oriented mode requires the local measurement', () => {
  const world = checkBuiltDimensions({ plan: planWith(), receipt: receiptFor({ oriented: null }), requiredParts: ['base'], mode: 'world' })
  assert.equal(world.ok, false)
  assert.ok(world.failures.some((failure) => /differs from plan 120 mm/.test(failure)))
  assert.equal(world.parts[0].frame, undefined)
  assert.equal(world.parts[0].dimensions.x.frame, undefined)
  const orientedNoExtra = checkBuiltDimensions({ plan: { ...planWith(), parts: [{ ...planWith().parts[0], rotation_deg: undefined }] }, receipt: receiptFor({ world: [0.12, 0.12, 0.12], oriented: { size: [0.12, 0.12, 0.12], rotation: [0, 0, 0] } }), requiredParts: ['base'], mode: 'oriented' })
  assert.equal(orientedNoExtra.ok, true, JSON.stringify(orientedNoExtra.failures))
  assert.equal(orientedNoExtra.frameCoverage.oriented, 1)
})

test('missing, failed, mismatched or incomplete oriented receipts fail rather than silently falling back', () => {
  const plan = planWith()
  for (const [label, receipt] of [
    ['missing', receiptFor({ oriented: null })],
    ['failed', receiptFor({ oriented: { outcome: 'fail' } })],
    ['rotation mismatch', receiptFor({ oriented: { rotation: [0, 0, 0] } })],
    ['empty rotation', receiptFor({ oriented: { rotation: [] } })],
    ['short rotation', receiptFor({ oriented: { rotation: [0, 0] } })],
    ['long rotation', receiptFor({ oriented: { rotation: [0, 0, 30, 0] } })],
    ['non-numeric rotation', receiptFor({ oriented: { rotation: [0, 0, '30'] } })],
    ['non-finite rotation', receiptFor({ oriented: { rotation: [0, 0, NaN] } })],
    ['object mapping mismatch', receiptFor({ oriented: { objects: ['Other'] } })],
    ['missing object', receiptFor({ oriented: { missing: ['Base'] } })],
    ['bad units', receiptFor({ oriented: { units: {} } })],
  ]) {
    const result = checkBuiltDimensions({ plan, receipt, requiredParts: ['base'], mode: 'auto' })
    assert.equal(result.ok, false, label + ' should fail')
    assert.equal(result.parts[0].pass, false, label)
    assert.equal(result.coverage.axesPassed, 0, label)
  }
  const invalidMode = checkBuiltDimensions({ plan, receipt: receiptFor(), requiredParts: ['base'], mode: 'nonsense' })
  assert.equal(invalidMode.ok, false)
  assert.ok(invalidMode.failures.some((failure) => /mode must be auto, oriented, or world/.test(failure)))
})

test('oriented object names are matched exactly, without trimming', () => {
  const plan = planWith()
  plan.parts[0].objects = [' Base ']
  const exact = receiptFor({ oriented: { objects: [' Base '] } })
  const match = checkBuiltDimensions({ plan, receipt: exact, requiredParts: ['base'], mode: 'auto' })
  assert.equal(match.ok, true, JSON.stringify(match.failures))
  const trimmed = receiptFor({ oriented: { objects: ['Base'] } })
  const mismatch = checkBuiltDimensions({ plan, receipt: trimmed, requiredParts: ['base'], mode: 'auto' })
  assert.equal(mismatch.ok, false)
  assert.ok(mismatch.failures.some((failure) => /object mapping does not match/.test(failure)))
})

test('invalid declared rotation_deg fails an oriented measurement instead of comparing loosely', () => {
  for (const rotation of [[0, 0], [0, 0, 30, 0], [0, 0, '30'], [0, 0, NaN]]) {
    const result = checkBuiltDimensions({ plan: planWith(rotation), receipt: receiptFor(), requiredParts: ['base'], mode: 'auto' })
    assert.equal(result.ok, false, JSON.stringify(rotation))
    assert.ok(result.failures.some((failure) => /plan rotation_deg must be three finite numbers/.test(failure)), JSON.stringify(result.failures))
    assert.equal(result.parts[0].frame, 'oriented')
  }
})

test('legacy receipts without an oriented slot fall back to world AABB with an explicit warning', () => {
  const legacyReceipt = receiptFor({ world: [0.12, 0.12, 0.12] })
  delete legacyReceipt.oriented
  const result = checkBuiltDimensions({ plan: planWith(), receipt: legacyReceipt, requiredParts: ['base'], mode: 'auto' })
  assert.equal(result.ok, true, JSON.stringify(result.failures))
  assert.deepEqual(result.frameCoverage, { oriented: 0, world: 1 })
  assert.ok(result.warnings.some((warning) => /legacy engine measure receipt has no oriented extents slot/i.test(warning)))
  const explicit = checkBuiltDimensions({ plan: planWith(), receipt: legacyReceipt, requiredParts: ['base'], mode: 'oriented' })
  assert.equal(explicit.ok, false)
  assert.equal(explicit.frameCoverage.oriented, 1)
})

test('contract builtDimensionsMode is optional, validated and preserved when explicit', () => {
  const plan = planWith()
  const implicit = resolveContract({ version: 1, requiredChecks: ['builtDimensions'] }, plan)
  assert.equal(implicit.ok, true, JSON.stringify(implicit.errors))
  assert.equal('builtDimensionsMode' in implicit.contract, false)
  for (const mode of ['auto', 'oriented', 'world']) {
    const resolved = resolveContract({ version: 1, requiredChecks: ['builtDimensions'], builtDimensionsMode: mode }, plan)
    assert.equal(resolved.ok, true, JSON.stringify(resolved.errors))
    assert.equal(resolved.contract.builtDimensionsMode, mode)
  }
  const rejected = resolveContract({ version: 1, requiredChecks: ['builtDimensions'], builtDimensionsMode: 'local' }, plan)
  assert.equal(rejected.ok, false)
  assert.ok(rejected.errors.some((error) => /builtDimensionsMode must be one of/.test(error)))
})
