import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveContract } from '../../src/contract.js'
import { engineHelpView } from '../../src/engine.js'
import { checkBuiltDimensions } from '../../src/dimensions.js'

const plan = {
  title: 'Regression fixture',
  summary: 'Plan used for contract regression tests.',
  scale: { status: 'known', basis: 'fixture dimensions' },
  evidence: [{ id: 'E-01', source: 'fixture', observation: '100 mm cube', confidence: 'measured' }],
  parts: [{ id: 'base', name: 'Base', confidence: 'measured', evidence: ['E-01'], dimensions_m: [0.1, 0.1, 0.1], objects: ['Base'] }],
}

test('missing engineChecks produces one clear error instead of duplicate messages', () => {
  const missing = resolveContract({ version: 1, requiredChecks: ['engine'] }, plan)
  assert.equal(missing.ok, false)
  const messages = missing.errors.filter((error) => error.includes('engineChecks must contain at least one check'))
  assert.equal(messages.length, 1)
  assert.equal(missing.errors.length, 1)
  const wrongType = resolveContract({ version: 1, requiredChecks: ['engine'], engineChecks: {} }, plan)
  assert.equal(wrongType.ok, false)
  assert.equal(wrongType.errors.length, 1)
  assert.match(wrongType.errors[0], /must be an array/)
})

test('contract engineChecks reject managed output paths as well as file selectors', () => {
  for (const args of [{ out: 'result.json' }, { out_dir: 'artifacts' }]) {
    const result = resolveContract({ version: 1, requiredChecks: ['engine'], engineChecks: [{ id: 'mesh', op: 'audit_mesh', args }] }, plan)
    assert.equal(result.ok, false)
    assert.ok(result.errors.some((error) => /output paths are managed|not allowed in build checks/.test(error)), JSON.stringify(result.errors))
  }
  const ok = resolveContract({ version: 1, requiredChecks: ['engine'], engineChecks: [{ id: 'mesh', op: 'audit_mesh', args: { self_intersect: true } }] }, plan)
  assert.equal(ok.ok, true, JSON.stringify(ok.errors))
})

test('engine help keeps the callable tool op separate from the runtime op', () => {
  const help = engineHelpView({ family: 'audit', op: 'audit_mesh' })
  assert.equal(help.operation.op, 'audit_mesh')
  assert.equal(help.operation.runtimeOp, 'mesh')
  assert.equal(help.operation.name, 'audit.audit_mesh')
})

test('invalid measurement units fail every built-size axis without contradictory passes', () => {
  const receipt = {
    executed: true, outcome: 'pass',
    result: { ok: true, units: {}, items: [{ name: 'Base', min: [0, 0, 0], max: [0.1, 0.1, 0.1] }] },
  }
  const result = checkBuiltDimensions({ plan, receipt, requiredParts: ['base'], toleranceMm: 2 })
  assert.equal(result.ok, false)
  assert.equal(result.coverage.axesPassed, 0)
  for (const axis of ['x', 'y', 'z']) {
    assert.equal(result.parts[0].dimensions[axis].pass, false)
    assert.equal(result.parts[0].dimensions[axis].actualMm, null)
  }
  assert.ok(result.failures.some((failure) => failure.includes('no valid units.mm_per_unit')))
  const stringUnits = checkBuiltDimensions({ plan, receipt: { ...receipt, result: { ...receipt.result, units: { mm_per_unit: '1000' } } }, requiredParts: ['base'] })
  assert.equal(stringUnits.ok, false)
  assert.equal(stringUnits.units, null)
})

