import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveContract } from '../../src/contract.js'

const plan = {
  title: 'Review check plan', summary: 'Review-stage contract fixture', scale: { status: 'known', basis: 'fixture' },
  evidence: [{ id: 'E-01', source: 'fixture', observation: 'fixture', confidence: 'measured' }],
  parts: [{ id: 'base', name: 'Base', confidence: 'measured', evidence: ['E-01'], dimensions_m: [0.1, 0.1, 0.1] }],
}

test('review-stage engineChecks accept visualreport with pair and safe args', () => {
  const result = resolveContract({
    version: 1, requiredChecks: ['engine'],
    engineChecks: [{ id: 'visual', op: 'visualreport_report', stage: 'review', pair: 2, args: { label: 'front', iou_pass: 0.9, iou_fail: 0.8, max_defects: 2, save_images: true } }],
  }, plan)
  assert.equal(result.ok, true, JSON.stringify(result.errors))
  assert.deepEqual(result.contract.engineChecks, [{
    id: 'visual', op: 'visualreport_report', stage: 'review', pair: 2,
    args: { label: 'front', iou_pass: 0.9, iou_fail: 0.8, max_defects: 2, save_images: true },
  }])
})

test('review-stage checks require a valid pair and the right operation family', () => {
  const rejected = (check, pattern) => {
    const result = resolveContract({ version: 1, requiredChecks: ['engine'], engineChecks: [check] }, plan)
    assert.equal(result.ok, false, JSON.stringify(check))
    assert.ok(result.errors.some((error) => pattern.test(error)), JSON.stringify(result.errors))
  }
  rejected({ id: 'v', op: 'visualreport_report', stage: 'review' }, /pair must be a 1-based pair index/)
  rejected({ id: 'v', op: 'visualreport_report', stage: 'review', pair: 0 }, /pair must be a 1-based pair index/)
  rejected({ id: 'v', op: 'visualreport_report', stage: 'review', pair: 7 }, /pair must be a 1-based pair index/)
  rejected({ id: 'v', op: 'visualreport_report', stage: 'review', pair: 1.5 }, /pair must be a 1-based pair index/)
  rejected({ id: 'v', op: 'visualreport_report', stage: 'review', pair: 1, args: { ref: 'other.png' } }, /not allowed in review checks/)
  rejected({ id: 'v', op: 'visualreport_report', stage: 'review', pair: 1, args: { render: 'other.png' } }, /not allowed in review checks/)
  rejected({ id: 'v', op: 'visualreport_report', stage: 'review', pair: 1, args: { out_dir: 'x' } }, /not allowed in review checks/)
  rejected({ id: 'v', op: 'visualreport_report', stage: 'review', pair: 1, args: { unknown: 1 } }, /not allowed in review checks/)
  rejected({ id: 'v', op: 'audit_mesh', stage: 'review', pair: 1 }, /read-only review-check operation/)
  rejected({ id: 'v', op: 'visualreport_report', stage: 'build' }, /read-only build-check operation/)
  rejected({ id: 'v', op: 'visualreport_report', stage: 'other', pair: 1 }, /stage must be "build" or "review"/)
  rejected({ id: 'v', op: 'audit_mesh', stage: 'build', pair: 1 }, /pair is only allowed when stage is review/)
})

test('build-stage checks retain their normalized shape when stage is omitted', () => {
  const result = resolveContract({ version: 1, requiredChecks: ['engine'], engineChecks: [{ id: 'mesh', op: 'audit_mesh', args: { self_intersect: true } }] }, plan)
  assert.equal(result.ok, true, JSON.stringify(result.errors))
  assert.deepEqual(result.contract.engineChecks, [{ id: 'mesh', op: 'audit_mesh', args: { self_intersect: true } }])
})

