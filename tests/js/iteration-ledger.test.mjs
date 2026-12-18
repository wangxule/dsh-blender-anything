import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { readIterationLedger, recordIterationLedgerEntry, validateDefects, iterationLedgerSummary } from '../../src/iteration-ledger.js'

test('ledger defects require priority, observation and evidence', () => {
  const good = validateDefects([{ priority: 'P1', observation: 'stem too thin', evidence: 'reviews/compare-01.jpg' }])
  assert.equal(good.ok, true)
  assert.deepEqual(good.defects[0].evidence, ['reviews/compare-01.jpg'])
  assert.equal(good.defects[0].status, 'open')
  assert.equal(good.defects[0].id, 'D-01')
  assert.equal(validateDefects([{ priority: 'P1', observation: 'x' }]).ok, false)
  assert.equal(validateDefects([{ priority: 'P5', observation: 'x', evidence: 'e' }]).ok, false)
  assert.equal(validateDefects([{ priority: 'P0', observation: 'x', evidence: 'e', extra: true }]).ok, false)
  assert.equal(validateDefects('not-array').ok, false)
})

test('recording ledger entries replaces same iteration and reports P0/P1 stop advice', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ba-ledger-'))
  try {
    assert.equal(await readIterationLedger(dir), null)
    const first = await recordIterationLedgerEntry(dir, { iteration: 1, defects: [{ priority: 'P1', observation: 'shade too flat', evidence: 'reviews/compare-01.jpg' }, { priority: 'P2', observation: 'knob small', evidence: 'reviews/compare-01.jpg' }], summary: 'first round' })
    assert.equal(first.entries, 1)
    assert.equal(first.currentP0P1, 1)
    assert.equal(first.stop.recommended, false)
    assert.equal(first.replaced, false)
    const same = await recordIterationLedgerEntry(dir, { iteration: 2, defects: [{ priority: 'P1', observation: 'shade still flat', evidence: 'reviews/compare-02.jpg' }] })
    assert.equal(same.replaced, false)
    assert.equal(same.stop.recommended, true)
    assert.equal(same.stop.code, 'no-p0-p1-progress')
    assert.equal(same.previousP0P1, 1)
    assert.equal(same.currentP0P1, 1)
    const replace = await recordIterationLedgerEntry(dir, { iteration: 2, defects: [] })
    assert.equal(replace.replaced, true)
    assert.equal(replace.entries, 2)
    assert.equal(replace.stop.code, 'p0-p1-clear')
    const summary = await iterationLedgerSummary(dir)
    assert.equal(summary.entries, 2)
    assert.equal(summary.latest.iteration, 2)
    assert.equal(summary.latest.byPriority.P1 === undefined, false)
    assert.equal(summary.note.includes('not a quality score'), true)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
