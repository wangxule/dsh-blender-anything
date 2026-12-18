import test from 'node:test'
import assert from 'node:assert/strict'
import { validatePlan, renderPlanMarkdown, normalizePlan, planStats } from '../../src/plan.js'

export function validPlan() {
  return {
    title: 'Test lamp',
    summary: 'A simple lamp built from one reference photo.',
    scale: { status: 'estimated', basis: 'Base width assumed to be 100 mm.' },
    evidence: [
      { id: 'E1', source: 'image-01', observation: 'Lamp is taller than wide.', confidence: 'estimated' },
      { id: 'E2', source: 'image-01-detail-01', observation: 'Base width was given as 100 mm.', confidence: 'measured' },
    ],
    parts: [
      { id: 'base', name: 'Base', confidence: 'measured', evidence: ['E2'], dimensions_m: [0.1, 0.1, 0.02], position_m: [0, 0, 0.01] },
      { id: 'stem', name: 'Stem', confidence: 'estimated', evidence: ['E1'], dimensions_m: [0.012, 0.012, 0.25], position_m: [0, 0, 0.145] },
    ],
    assumptions: ['Rear face matches the front.'],
  }
}

test('validatePlan accepts a complete plan and computes stats', () => {
  const plan = validPlan()
  const result = validatePlan(plan, { sources: [{ id: 'image-01' }], derived: { closeups: [{ id: 'image-01-detail-01' }] } })
  assert.deepEqual(result, { ok: true, errors: [], warnings: [] })
  assert.deepEqual(planStats(plan), { parts: 2, evidence: 2, assumptions: 1, byConfidence: { measured: 1, estimated: 1, guessed: 0 } })
})

test('validatePlan reports missing and malformed fields', () => {
  const result = validatePlan({ title: '', summary: '', scale: { status: 'maybe', basis: '' }, evidence: [], parts: [] })
  assert.equal(result.ok, false)
  const joined = result.errors.join('\n')
  assert.match(joined, /plan\.title/)
  assert.match(joined, /plan\.summary/)
  assert.match(joined, /plan\.scale\.status/)
  assert.match(joined, /plan\.scale\.basis/)
  assert.match(joined, /plan\.evidence must contain at least one/)
  assert.match(joined, /plan\.parts must contain at least one/)
})

test('validatePlan rejects duplicate ids, unknown evidence references and bad dimensions', () => {
  const plan = validPlan()
  plan.evidence.push({ ...plan.evidence[0] })
  plan.parts[0].evidence = ['E404']
  plan.parts[1].dimensions_m = [0, 1, -2]
  plan.parts.push({ id: 'base', name: 'Duplicate', confidence: 'estimated', evidence: ['E1'] })
  const result = validatePlan(plan)
  assert.equal(result.ok, false)
  const joined = result.errors.join('\n')
  assert.match(joined, /duplicated: E1/)
  assert.match(joined, /unknown evidence id: E404/)
  assert.match(joined, /dimensions_m must be three positive/)
  assert.match(joined, /duplicated: base/)
})

test('validatePlan warns about measured parts without dimensions and unknown reference ids', () => {
  const plan = validPlan()
  delete plan.parts[0].dimensions_m
  plan.evidence[0].source = 'not-a-real-id'
  const result = validatePlan(plan, { sources: [{ id: 'image-01' }] })
  assert.equal(result.ok, true)
  assert.match(result.warnings.join('\n'), /marked measured but omits dimensions_m/)
  assert.match(result.warnings.join('\n'), /does not match a reference id/)
})

test('normalizePlan trims and renders a Markdown ledger', () => {
  const plan = validPlan()
  plan.title = '  Spaced title  '
  const normalized = normalizePlan(plan)
  assert.equal(normalized.title, 'Spaced title')
  assert.equal(normalized.scale.unit, 'm')
  const markdown = renderPlanMarkdown(normalized)
  assert.match(markdown, /^# Modeling plan — Spaced title/)
  assert.match(markdown, /\| E1 \|/)
  assert.match(markdown, /## Scale/)
  assert.match(markdown, /confidence legend/i)
})
