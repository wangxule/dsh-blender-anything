import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcilePlanBounds } from '../../src/audit.js'

test('complete plan envelope matches build bounds', () => {
  const plan = { parts: [{ id: 'body', name: 'Body', dimensions_m: [2, 1, 1], position_m: [0, 0, 0.5] }] }
  const result = reconcilePlanBounds(plan, { size: [2, 1, 1] })
  assert.equal(result.available, true)
  assert.equal(result.complete, true)
  assert.equal(result.level, 'consistent')
  assert.deepEqual(result.declaredEnvelope.size, [2, 1, 1])
  assert.deepEqual(result.perAxisRatio, [1, 1, 1])
  assert.equal(result.envelopeRatio, 1)
  assert.deepEqual(result.warnings, [])
})

test('complete plan envelope outside the tolerance reports a check warning', () => {
  const plan = { parts: [{ id: 'body', name: 'Body', dimensions_m: [2, 1, 1], position_m: [0, 0, 0.5] }] }
  const result = reconcilePlanBounds(plan, { size: [4, 1, 1] })
  assert.equal(result.level, 'check')
  assert.equal(result.envelopeRatio, 2)
  assert.deepEqual(result.perAxisRatio, [2, 1, 1])
  assert.equal(result.warnings.length, 1)
  assert.match(result.warnings[0], /Plan\/bounds check/)
})

test('missing dimensions or positions gives a partial advisory result', () => {
  const plan = {
    parts: [
      { id: 'body', name: 'Body', dimensions_m: [2, 1, 1], position_m: [0, 0, 0.5] },
      { id: 'cable', name: 'Cable' },
    ],
  }
  const result = reconcilePlanBounds(plan, { size: [2.2, 1, 1] })
  assert.equal(result.available, true)
  assert.equal(result.complete, false)
  assert.equal(result.level, 'partial')
  assert.equal(result.partsTotal, 2)
  assert.equal(result.partsWithDimensions, 1)
  assert.equal(result.partsWithPosition, 1)
  assert.match(result.reason, /partial/)
  assert.equal(result.warnings, undefined)
  assert.equal(result.maxDimensionRatio, 1.1)
})

test('unavailable when there are no plan dimensions or no build bounds', () => {
  const noDims = reconcilePlanBounds({ parts: [{ id: 'body', name: 'Body' }] }, { size: [1, 1, 1] })
  assert.equal(noDims.available, false)
  assert.equal(noDims.level, 'unavailable')
  const noBounds = reconcilePlanBounds({ parts: [{ id: 'body', name: 'Body', dimensions_m: [1, 1, 1] }] }, null)
  assert.equal(noBounds.available, false)
  assert.equal(noBounds.level, 'unavailable')
  assert.match(noBounds.reason, /bounds/i)
})
