import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  LEDGER_SCHEMA_VERSION,
  countOpenAcrossRounds,
  formatDefectId,
  iterationLedgerPath,
  iterationLedgerSummary,
  readIterationLedger,
  recordIterationLedgerEntry,
  summarizeIterationLedger,
} from '../../src/iteration-ledger.js'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'ba-ledger-registry-'))
  try { await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function writeRawLedger(dir, raw) {
  const target = iterationLedgerPath(dir)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, JSON.stringify(raw, null, 2) + '\n', 'utf8')
}

async function readRawLedger(dir) {
  return JSON.parse(await readFile(iterationLedgerPath(dir), 'utf8'))
}

const ZERO_OPEN = { total: 0, p0p1: 0, byPriority: { P0: 0, P1: 0, P2: 0, P3: 0 }, byPart: {}, byOwner: {}, unowned: 0 }

test('global defect IDs increment across rounds and omitted defects stay open across rounds', async () => {
  await withTempDir(async (dir) => {
    const round1 = await recordIterationLedgerEntry(dir, { iteration: 1, defects: [
      { priority: 'P1', observation: 'shade flat', evidence: 'reviews/compare-01.jpg' },
      { priority: 'P2', observation: 'knob small', evidence: 'reviews/compare-01.jpg' },
    ] })
    assert.deepEqual(round1.entry.defects.map((defect) => defect.id), ['D-01', 'D-02'])
    assert.deepEqual(round1.openAcrossRounds, { total: 2, p0p1: 1, byPriority: { P0: 0, P1: 1, P2: 1, P3: 0 }, byPart: {}, byOwner: {}, unowned: 2 })
    assert.equal(round1.stop.recommended, false)
    assert.equal(round1.stop.code, 'continue')

    const round2 = await recordIterationLedgerEntry(dir, { iteration: 2, defects: [{ priority: 'P1', observation: 'new seam gap', evidence: 'reviews/compare-02.jpg' }] })
    assert.deepEqual(round2.entry.defects.map((defect) => defect.id), ['D-03'])
    assert.equal(round2.currentP0P1, 1)
    assert.equal(round2.openAcrossP0P1, 2)
    assert.equal(round2.openAcrossRounds.total, 3)
    assert.equal(round2.previousOpenAcrossP0P1, 1)
    assert.equal(round2.stop.recommended, true)
    assert.equal(round2.stop.code, 'no-p0-p1-progress')

    const round3 = await recordIterationLedgerEntry(dir, { iteration: 3, defects: [] })
    assert.equal(round3.entries, 3)
    assert.equal(round3.latest.defectCount, 0)
    assert.equal(round3.currentP0P1, 0)
    assert.equal(round3.openAcrossP0P1, 2)
    assert.equal(round3.openAcrossRounds.total, 3)
    assert.equal(round3.stop.recommended, true)
    assert.equal(round3.stop.code, 'no-p0-p1-progress')

    const raw = await readRawLedger(dir)
    assert.equal(raw.schemaVersion, 2)
    assert.equal(raw.schemaVersion, LEDGER_SCHEMA_VERSION)
    assert.deepEqual(raw.registry.defects.map((defect) => defect.id), ['D-01', 'D-02', 'D-03'])
    assert.equal(raw.registry.defects.find((defect) => defect.id === 'D-01').status, 'open')
    assert.deepEqual(raw.entries.map((entry) => entry.defects.map((defect) => defect.id)), [['D-01', 'D-02'], ['D-03'], []])
    assert.equal(raw.entries[2].accounting.openAcross.total, 3)
    assert.equal(raw.entries[2].accounting.currentP0P1, 0)
    const read = await readIterationLedger(dir)
    assert.equal(read.schemaVersion, 2)
    assert.equal(read.registry.nextId, 'D-04')
    assert.equal(read.registry.nextNumber, 4)
    assert.deepEqual(read.defects.map((defect) => defect.id), ['D-01', 'D-02', 'D-03'])
  })
})

test('defect IDs expand beyond D-99 without reuse', async () => {
  await withTempDir(async (dir) => {
    const defects = Array.from({ length: 99 }, (_, index) => ({ priority: 'P3', observation: 'detail ' + (index + 1), evidence: 'reviews/sheet.jpg' }))
    const first = await recordIterationLedgerEntry(dir, { iteration: 1, defects })
    assert.equal(first.entry.defects[0].id, 'D-01')
    assert.equal(first.entry.defects[98].id, 'D-99')
    const second = await recordIterationLedgerEntry(dir, { iteration: 2, defects: [{ priority: 'P3', observation: 'detail 100', evidence: 'reviews/sheet.jpg' }] })
    assert.equal(second.entry.defects[0].id, 'D-100')
    assert.equal(formatDefectId(100), 'D-100')
    const read = await readIterationLedger(dir)
    assert.equal(read.registry.defects.length, 100)
    assert.equal(read.registry.nextId, 'D-101')
  })
})

test('partial updates inherit registry fields and second-round omissions keep state', async () => {
  await withTempDir(async (dir) => {
    await recordIterationLedgerEntry(dir, { iteration: 1, defects: [
      { priority: 'P1', observation: 'shade flat', area: 'shade', evidence: 'reviews/compare-01.jpg', part: 'shade', owner: 'alice' },
      { priority: 'P2', observation: 'knob small', evidence: ['reviews/compare-01.jpg', 'reviews/knob.jpg'], part: 'knob' },
    ] })
    const second = await recordIterationLedgerEntry(dir, { iteration: 2, defects: [{ id: 'D-01', status: 'fixed' }] })
    assert.equal(second.currentP0P1, 0)
    assert.equal(second.entry.defects.length, 1)
    assert.deepEqual(second.entry.defects[0], {
      id: 'D-01', priority: 'P1', observation: 'shade flat', area: 'shade', evidence: ['reviews/compare-01.jpg'], status: 'fixed', part: 'shade', owner: 'alice',
    })
    assert.equal(second.openAcrossRounds.total, 1)
    assert.equal(second.openAcrossP0P1, 0)
    assert.deepEqual(second.openAcrossRounds.byPart, { knob: 1 })
    assert.deepEqual(second.openAcrossRounds.byOwner, {})
    assert.equal(second.openAcrossRounds.unowned, 1)
    assert.equal(second.stop.code, 'p0-p1-clear')

    const third = await recordIterationLedgerEntry(dir, { iteration: 3, defects: [{ id: 'D-02', owner: 'bob', observation: 'knob slightly small' }] })
    assert.equal(third.entry.defects.length, 1)
    assert.deepEqual(third.entry.defects[0], {
      id: 'D-02', priority: 'P2', observation: 'knob slightly small', evidence: ['reviews/compare-01.jpg', 'reviews/knob.jpg'], status: 'open', part: 'knob', owner: 'bob',
    })
    assert.equal(third.openAcrossRounds.total, 1)
    assert.equal(third.openAcrossP0P1, 0)
    assert.deepEqual(third.openAcrossRounds.byPart, { knob: 1 })
    assert.deepEqual(third.openAcrossRounds.byOwner, { bob: 1 })
    assert.equal(third.openAcrossRounds.unowned, 0)
    assert.equal(third.currentP0P1, 0)
    assert.equal(third.stop.code, 'p0-p1-clear')

    const read = await readIterationLedger(dir)
    assert.deepEqual(read.registry.defects.map((defect) => [defect.id, defect.status, defect.owner ?? null, defect.part ?? null]), [
      ['D-01', 'fixed', 'alice', 'shade'],
      ['D-02', 'open', 'bob', 'knob'],
    ])
    assert.equal(read.entries[0].defects[0].status, 'open', 'earlier iteration snapshots keep their historical state')
    assert.equal(read.entries[1].defects[0].status, 'fixed')
    const fourth = await recordIterationLedgerEntry(dir, { iteration: 4, defects: [{ id: 'D-01', area: '', evidence: 'reviews/compare-04.jpg' }] })
    assert.equal('area' in fourth.entry.defects[0], false)
    assert.equal(fourth.entry.defects[0].priority, 'P1')
    assert.equal(fourth.entry.defects[0].status, 'fixed')
    assert.equal(fourth.entry.defects[0].owner, 'alice')
    assert.equal(fourth.entry.defects[0].part, 'shade')
    assert.deepEqual(fourth.entry.defects[0].evidence, ['reviews/compare-04.jpg'])
  })
})

test('carryForward true copies open registry defects before applying updates', async () => {
  await withTempDir(async (dir) => {
    await recordIterationLedgerEntry(dir, { iteration: 1, defects: [
      { priority: 'P1', observation: 'shade flat', evidence: 'reviews/sheet-01.jpg', part: 'shade' },
      { priority: 'P2', observation: 'knob small', evidence: 'reviews/sheet-01.jpg', part: 'knob' },
    ] })

    const noCarry = await recordIterationLedgerEntry(dir, { iteration: 2, defects: [{ id: 'D-02', status: 'fixed' }] })
    assert.deepEqual(noCarry.entry.defects.map((defect) => [defect.id, defect.status]), [['D-02', 'fixed']])
    assert.equal(noCarry.openAcrossRounds.total, 1)
    assert.equal(noCarry.openAcrossP0P1, 1)
    assert.equal(noCarry.currentP0P1, 0)
    assert.equal(noCarry.stop.code, 'no-p0-p1-progress')

    const carried = await recordIterationLedgerEntry(dir, { iteration: 3, carryForward: true, defects: [{ id: 'D-01', owner: 'bob' }] })
    assert.deepEqual(carried.entry.defects.map((defect) => [defect.id, defect.status, defect.owner]), [['D-01', 'open', 'bob']])
    assert.equal(carried.openAcrossRounds.byOwner.bob, 1)

    const emptyCarry = await recordIterationLedgerEntry(dir, { iteration: 4, carryForward: true, defects: [] })
    assert.deepEqual(emptyCarry.entry.defects.map((defect) => [defect.id, defect.status]), [['D-01', 'open']])

    const finalCarry = await recordIterationLedgerEntry(dir, { iteration: 5, carryForward: true, defects: [
      { id: 'D-01', status: 'fixed' },
      { priority: 'P2', observation: 'trim gap', evidence: 'reviews/sheet-05.jpg', part: 'trim' },
    ] })
    assert.deepEqual(finalCarry.entry.defects.map((defect) => [defect.id, defect.status]), [['D-01', 'fixed'], ['D-03', 'open']])
    assert.equal(finalCarry.entry.defects.length, 2)
    assert.equal(finalCarry.openAcrossRounds.total, 1)
    assert.equal(finalCarry.openAcrossP0P1, 0)
    assert.equal(finalCarry.stop.code, 'p0-p1-clear')

    await assert.rejects(() => recordIterationLedgerEntry(dir, { iteration: 6, carryForward: 'yes', defects: [] }), /carryForward must be a boolean/)
  })
})

test('replacing an iteration snapshot never deletes registry defects or reuses IDs', async () => {
  await withTempDir(async (dir) => {
    await recordIterationLedgerEntry(dir, { iteration: 1, defects: [
      { priority: 'P1', observation: 'shade flat', evidence: 'reviews/sheet-01.jpg' },
      { priority: 'P2', observation: 'knob small', evidence: 'reviews/sheet-01.jpg' },
    ] })
    const round2 = await recordIterationLedgerEntry(dir, { iteration: 2, defects: [{ priority: 'P1', observation: 'seam gap', evidence: 'reviews/sheet-02.jpg' }] })
    assert.equal(round2.entry.defects[0].id, 'D-03')

    const replace = await recordIterationLedgerEntry(dir, { iteration: 1, defects: [] })
    assert.equal(replace.replaced, true)
    assert.equal(replace.entries, 2)
    assert.equal(replace.currentP0P1, 1)
    assert.equal(replace.openAcrossRounds.total, 3)
    assert.equal(replace.openAcrossP0P1, 2)
    assert.equal(replace.openAcrossRounds.byPriority.P1, 2)
    let read = await readIterationLedger(dir)
    assert.deepEqual(read.entries[0].defects, [])
    assert.deepEqual(read.registry.defects.map((defect) => defect.id), ['D-01', 'D-02', 'D-03'])
    assert.equal(read.registry.defects.every((defect) => defect.status === 'open'), true)

    const round3 = await recordIterationLedgerEntry(dir, { iteration: 3, defects: [{ priority: 'P3', observation: 'finish', evidence: 'reviews/sheet-03.jpg' }] })
    assert.equal(round3.entry.defects[0].id, 'D-04')
    const replaceAgain = await recordIterationLedgerEntry(dir, { iteration: 2, defects: [{ id: 'D-03', status: 'fixed' }] })
    assert.equal(replaceAgain.replaced, true)
    assert.equal(replaceAgain.currentP0P1, 0)
    assert.equal(replaceAgain.openAcrossP0P1, 1)
    assert.equal(replaceAgain.openAcrossRounds.total, 3)
    read = await readIterationLedger(dir)
    assert.deepEqual(read.registry.defects.map((defect) => defect.id), ['D-01', 'D-02', 'D-03', 'D-04'])
    assert.equal(read.registry.nextId, 'D-05')

    const replaceIter3 = await recordIterationLedgerEntry(dir, { iteration: 3, defects: [{ priority: 'P3', observation: 'finish 2', evidence: 'reviews/sheet-04.jpg' }] })
    assert.equal(replaceIter3.entry.defects[0].id, 'D-05')
    read = await readIterationLedger(dir)
    assert.equal(read.registry.defects.some((defect) => defect.id === 'D-04'), true)
    assert.deepEqual(read.registry.defects.map((defect) => defect.id), ['D-01', 'D-02', 'D-03', 'D-04', 'D-05'])
    assert.equal(read.registry.nextId, 'D-06')
  })
})

test('schemaVersion 1 ledger migrates losslessly and continues the highest historical defect number', async () => {
  await withTempDir(async (dir) => {
    const v1 = {
      schemaVersion: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      entries: [
        { iteration: 1, at: '2026-01-01T00:00:00.000Z', summary: 'legacy round one', defects: [
          { id: 'D-04', priority: 'P1', observation: 'legacy shade flat', area: 'shade', evidence: ['reviews/compare-01.jpg'], status: 'open' },
          { id: 'D-07', priority: 'P2', observation: 'legacy knob small', evidence: 'reviews/compare-01.jpg', status: 'open' },
        ] },
        { iteration: 2, at: '2026-01-02T00:00:00.000Z', defects: [
          { id: 'D-07', priority: 'P2', observation: 'legacy knob still small', evidence: ['reviews/compare-02.jpg'], status: 'open' },
        ] },
      ],
    }
    await writeRawLedger(dir, v1)
    const migrated = await readIterationLedger(dir)
    assert.equal(migrated.schemaVersion, 2)
    assert.deepEqual(migrated.entries, v1.entries)
    assert.deepEqual(migrated.registry.defects.map((defect) => defect.id), ['D-04', 'D-07'])
    assert.deepEqual(migrated.registry.defects[0], { id: 'D-04', priority: 'P1', observation: 'legacy shade flat', area: 'shade', evidence: ['reviews/compare-01.jpg'], status: 'open' })
    const knob = migrated.registry.defects[1]
    assert.equal(knob.observation, 'legacy knob still small')
    assert.deepEqual(knob.evidence, ['reviews/compare-02.jpg'])
    assert.equal(migrated.registry.nextId, 'D-08')
    assert.equal(migrated.registry.nextNumber, 8)
    assert.equal((await readRawLedger(dir)).schemaVersion, 1)

    const summary = await iterationLedgerSummary(dir)
    assert.equal(summary.schemaVersion, 2)
    assert.equal(summary.openAcrossRounds.total, 2)
    assert.equal(summary.openAcrossP0P1, 1)
    assert.deepEqual(summary.openAcrossRounds.byPart, {})
    assert.equal(summary.openAcrossRounds.unowned, 2)

    const round3 = await recordIterationLedgerEntry(dir, { iteration: 3, defects: [{ priority: 'P2', observation: 'new trim gap', evidence: 'reviews/compare-03.jpg' }] })
    assert.equal(round3.entry.defects[0].id, 'D-08')
    assert.equal(round3.replaced, false)
    assert.equal(round3.openAcrossRounds.total, 3)
    const rawAfterWrite = await readRawLedger(dir)
    assert.equal(rawAfterWrite.schemaVersion, 2)
    assert.deepEqual(rawAfterWrite.entries.slice(0, 2), v1.entries)
    assert.deepEqual(rawAfterWrite.entries[2].defects.map((defect) => defect.id), ['D-08'])
    assert.equal(rawAfterWrite.entries[2].accounting.openAcross.total, 3)

    const updateLegacy = await recordIterationLedgerEntry(dir, { iteration: 4, defects: [{ id: 'D-04', status: 'fixed' }] })
    assert.equal(updateLegacy.openAcrossP0P1, 0)
    assert.equal(updateLegacy.openAcrossRounds.total, 2)
    assert.equal(updateLegacy.stop.code, 'p0-p1-clear')

    const replaceLegacy = await recordIterationLedgerEntry(dir, { iteration: 1, defects: [] })
    assert.equal(replaceLegacy.entries, 4)
    assert.equal(replaceLegacy.openAcrossRounds.total, 2)
    const readAfter = await readIterationLedger(dir)
    assert.equal(readAfter.registry.defects.some((defect) => defect.id === 'D-04'), true)
    assert.equal(readAfter.registry.nextId, 'D-09')
  })
})

test('schemaVersion 1 positional auto IDs that collide across rounds stay distinct', async () => {
  await withTempDir(async (dir) => {
    const v1 = {
      schemaVersion: 1,
      entries: [
        { iteration: 1, defects: [{ id: 'D-01', priority: 'P0', observation: 'round one blocker', evidence: 'e1', status: 'open' }] },
        { iteration: 2, defects: [{ id: 'D-01', priority: 'P2', observation: 'round two polish', evidence: 'e2', status: 'open' }] },
      ],
    }
    await writeRawLedger(dir, v1)
    const migrated = await readIterationLedger(dir)
    assert.deepEqual(migrated.entries, v1.entries)
    assert.deepEqual(migrated.registry.defects.map((defect) => [defect.id, defect.priority, defect.observation]), [
      ['D-01', 'P0', 'round one blocker'],
      ['D-02', 'P2', 'round two polish'],
    ])
    const summary = summarizeIterationLedger(migrated)
    assert.equal(summary.openAcrossRounds.total, 2)
    assert.equal(summary.openAcrossP0P1, 1)
    assert.notEqual(summary.stop.code, 'p0-p1-clear')
    assert.equal(migrated.registry.nextId, 'D-03')
  })
})

test('schemaVersion 1 defects without IDs receive fresh IDs after historical maxima', async () => {
  await withTempDir(async (dir) => {
    const v1 = {
      schemaVersion: 1,
      entries: [
        { iteration: 1, defects: [{ priority: 'P2', observation: 'no id one', evidence: 'e1' }] },
        { iteration: 2, defects: [
          { id: 'D-05', priority: 'P3', observation: 'explicit five', evidence: 'e2' },
          { priority: 'P2', observation: 'no id two', evidence: 'e2' },
        ] },
      ],
    }
    await writeRawLedger(dir, v1)
    const migrated = await readIterationLedger(dir)
    assert.equal(migrated.registry.defects.length, 3)
    assert.deepEqual(migrated.registry.defects.map((defect) => defect.id), ['D-06', 'D-05', 'D-07'])
    assert.equal(migrated.registry.nextId, 'D-08')
    assert.deepEqual(migrated.entries, v1.entries)
    assert.equal(migrated.registry.defects.find((defect) => defect.id === 'D-07').observation, 'no id two')
  })
})

test('openAcrossRounds breaks down open defects by priority, part and owner', async () => {
  await withTempDir(async (dir) => {
    const first = await recordIterationLedgerEntry(dir, { iteration: 1, defects: [
      { priority: 'P0', observation: 'p0 shade', evidence: 'e', part: 'shade', owner: 'alice' },
      { priority: 'P1', observation: 'p1 shade', evidence: 'e', part: 'shade', owner: 'alice' },
      { priority: 'P1', observation: 'p1 knob', evidence: 'e', part: 'knob' },
      { priority: 'P2', observation: 'p2 trim', evidence: 'e', part: 'trim', owner: 'bob' },
      { priority: 'P3', observation: 'p3 detail', evidence: 'e' },
      { priority: 'P1', observation: 'fixed shade', evidence: 'e', part: 'shade', owner: 'carol', status: 'fixed' },
      { priority: 'P0', observation: 'accepted shade', evidence: 'e', part: 'shade', owner: 'dave', status: 'accepted' },
    ] })
    assert.deepEqual(first.openAcrossRounds, {
      total: 5,
      p0p1: 3,
      byPriority: { P0: 1, P1: 2, P2: 1, P3: 1 },
      byPart: { shade: 2, knob: 1, trim: 1 },
      byOwner: { alice: 2, bob: 1 },
      unowned: 2,
    })
    assert.equal(first.openAcrossP0P1, 3)
    assert.equal(first.currentP0P1, 3)
    assert.equal(first.entry.accounting.openAcross.total, 5)

    const second = await recordIterationLedgerEntry(dir, { iteration: 2, defects: [{ id: 'D-01', status: 'fixed' }] })
    assert.deepEqual(second.openAcrossRounds, {
      total: 4,
      p0p1: 2,
      byPriority: { P0: 0, P1: 2, P2: 1, P3: 1 },
      byPart: { shade: 1, knob: 1, trim: 1 },
      byOwner: { alice: 1, bob: 1 },
      unowned: 2,
    })
    assert.equal(second.openAcrossP0P1, 2)
    assert.equal(second.currentP0P1, 0)
    assert.equal(second.stop.recommended, false)
    assert.equal(second.stop.code, 'continue')
    const read = await readIterationLedger(dir)
    assert.deepEqual(countOpenAcrossRounds(read.registry.defects), second.openAcrossRounds)
    assert.deepEqual(countOpenAcrossRounds(read), second.openAcrossRounds)
  })
})

test('stop advice compares saved cross-round accounting instead of latest snapshot counts', async () => {
  await withTempDir(async (dir) => {
    const round1 = await recordIterationLedgerEntry(dir, { iteration: 1, defects: [
      { priority: 'P1', observation: 'shade flat', evidence: 'reviews/sheet-01.jpg' },
      { priority: 'P1', observation: 'seam gap', evidence: 'reviews/sheet-01.jpg' },
    ] })
    assert.equal(round1.openAcrossP0P1, 2)
    assert.equal(round1.stop.recommended, false)

    const round2 = await recordIterationLedgerEntry(dir, { iteration: 2, defects: [{ id: 'D-01', observation: 'shade still flat' }] })
    assert.equal(round2.currentP0P1, 1)
    assert.equal(round2.openAcrossP0P1, 2)
    assert.equal(round2.previousP0P1, 2)
    assert.equal(round2.previousOpenAcrossP0P1, 2)
    assert.equal(round2.entry.accounting.openAcross.p0p1, 2)
    assert.equal(round2.stop.recommended, true)
    assert.equal(round2.stop.code, 'no-p0-p1-progress')

    const round3 = await recordIterationLedgerEntry(dir, { iteration: 3, defects: [{ id: 'D-01', status: 'fixed' }] })
    assert.equal(round3.currentP0P1, 0)
    assert.equal(round3.openAcrossP0P1, 1)
    assert.equal(round3.previousP0P1, 1)
    assert.equal(round3.previousOpenAcrossP0P1, 2)
    assert.equal(round3.stop.recommended, false)
    assert.equal(round3.stop.code, 'continue')

    const round4 = await recordIterationLedgerEntry(dir, { iteration: 4, defects: [{ id: 'D-02', status: 'fixed' }] })
    assert.equal(round4.openAcrossP0P1, 0)
    assert.equal(round4.stop.recommended, true)
    assert.equal(round4.stop.code, 'p0-p1-clear')
  })
})

test('unknown IDs, empty updates and invalid fields are rejected without consuming IDs', async () => {
  await withTempDir(async (dir) => {
    const first = await recordIterationLedgerEntry(dir, { iteration: 1, defects: [{ priority: 'P1', observation: 'shade flat', evidence: 'reviews/sheet-01.jpg', part: 'shade', owner: 'alice' }] })
    assert.equal(first.entry.defects[0].id, 'D-01')
    const invalidBatches = [
      { defects: [{ id: 'D-99', priority: 'P1', observation: 'fake', evidence: 'e' }], pattern: /unknown/ },
      { defects: [{ id: 'D-01' }], pattern: /at least one field/ },
      { defects: [{ id: 'D-01', priority: 'P9' }], pattern: /priority must be one of/ },
      { defects: [{ id: 'D-01', observation: '   ' }], pattern: /observation must be a non-empty string/ },
      { defects: [{ id: 'D-01', evidence: [] }], pattern: /evidence must be a non-empty string/ },
      { defects: [{ id: 'D-01', evidence: ['ok', ' '] }], pattern: /evidence must be a non-empty string/ },
      { defects: [{ id: 'D-01', status: 'closed' }], pattern: /status must be one of/ },
      { defects: [{ id: 'D-01', part: '' }], pattern: /part must be a non-empty string/ },
      { defects: [{ id: 'D-01', owner: '   ' }], pattern: /owner must be a non-empty string/ },
      { defects: [{ id: 'D-01', extra: true }], pattern: /extra is not allowed/ },
      { defects: [{ id: '', priority: 'P1', observation: 'x', evidence: 'e' }], pattern: /id must be a non-empty string/ },
      { defects: [{ id: 'D-01', priority: 'P2' }, { id: 'D-01', owner: 'bob' }], pattern: /more than once/ },
      { defects: [{ priority: 'P1', observation: 'missing evidence' }], pattern: /evidence must be a non-empty string/ },
      { defects: [{ observation: 'missing priority', evidence: 'e' }], pattern: /priority must be one of/ },
      { defects: [{ priority: 'P1', evidence: 'e' }], pattern: /observation must be a non-empty string/ },
      { defects: [{ priority: 'P1', observation: 'x', evidence: 'e', part: ' ' }], pattern: /part must be a non-empty string/ },
      { defects: [{ priority: 'P1', observation: 'x', evidence: 'e', owner: 7 }], pattern: /owner must be a non-empty string/ },
      { defects: [{ priority: 'P1', observation: 'x', evidence: 'e', bogus: 1 }], pattern: /bogus is not allowed/ },
    ]
    for (const { defects, pattern } of invalidBatches) {
      await assert.rejects(() => recordIterationLedgerEntry(dir, { iteration: 2, defects }), pattern)
    }
    await assert.rejects(() => recordIterationLedgerEntry(dir, { iteration: 0, defects: [] }), /positive integer/)
    await assert.rejects(() => recordIterationLedgerEntry(dir, { iteration: 2, defects: 'nope' }), /defects must be an array/)
    await assert.rejects(() => recordIterationLedgerEntry(dir, { iteration: 2, defects: [], summary: 'x'.repeat(501) }), /at most 500/)

    const unchanged = await readRawLedger(dir)
    assert.equal(unchanged.entries.length, 1)
    assert.equal(unchanged.registry.defects.length, 1)
    assert.equal(unchanged.registry.defects[0].priority, 'P1')
    assert.equal(unchanged.registry.defects[0].owner, 'alice')
    assert.equal(unchanged.registry.nextId, 'D-02')

    const valid = await recordIterationLedgerEntry(dir, { iteration: 2, defects: [{ priority: 'P2', observation: 'knob small', evidence: 'reviews/sheet-02.jpg' }] })
    assert.equal(valid.entry.defects[0].id, 'D-02')
    assert.equal(valid.openAcrossRounds.total, 2)
    const updated = await recordIterationLedgerEntry(dir, { iteration: 3, defects: [{ id: 'D-01', owner: 'bob' }] })
    assert.equal(updated.entry.defects[0].owner, 'bob')
    assert.equal(updated.entry.defects[0].status, 'open')
    assert.equal(updated.entry.defects[0].priority, 'P1')
  })
})

test('review action=ledger tool integration exposes registry fields without breaking legacy shape', async () => {
  await withTempDir(async (dir) => {
    await writeFile(path.join(dir, 'project.json'), JSON.stringify({ schemaVersion: 1, title: 'ledger-tool', iteration: 1, timeline: [] }), 'utf8')
    const review = createTools(normalizeConfig({})).find((definition) => definition.name === 'blender_anything_review')
    const signal = new AbortController().signal
    const call = (args) => review.execute({ project_dir: dir, action: 'ledger', ...args }, { signal })
    const round1 = await call({ iteration: 1, defects: [{ priority: 'P1', observation: 'shade flat', evidence: 'sheet1', part: 'shade', owner: 'alice' }] })
    assert.equal(round1.ok, true)
    assert.equal(round1.entries, 1)
    assert.equal(round1.latest.iteration, 1)
    assert.equal(round1.currentP0P1, 1)
    assert.equal(round1.openAcrossP0P1, 1)
    assert.equal(round1.openAcrossRounds.total, 1)
    assert.equal(round1.stop.recommended, false)
    assert.equal(round1.entry.defects[0].id, 'D-01')
    const round2 = await call({ iteration: 2, defects: [] })
    assert.equal(round2.ok, true)
    assert.equal(round2.entries, 2)
    assert.equal(round2.currentP0P1, 0)
    assert.equal(round2.openAcrossP0P1, 1)
    assert.equal(round2.stop.code, 'no-p0-p1-progress')
    assert.equal(round2.stop.recommended, true)
    assert.equal(Array.isArray(round2.warnings), true)
    assert.equal(round2.summary.startsWith('Recorded iteration 2 ledger:'), true)
    const project = JSON.parse(await readFile(path.join(dir, 'project.json'), 'utf8'))
    assert.equal(project.timeline.at(-1).kind, 'ledger')
    assert.equal(project.timeline.at(-1).ok, true)
  })
})

test('summary handles empty, missing, legacy and corrupt ledgers', async () => {
  const empty = summarizeIterationLedger(null)
  assert.equal(empty.entries, 0)
  assert.equal(empty.latest, null)
  assert.equal(empty.currentP0P1, 0)
  assert.equal(empty.previousP0P1, null)
  assert.equal(empty.openAcrossP0P1, 0)
  assert.equal(empty.previousOpenAcrossP0P1, null)
  assert.deepEqual(empty.openAcrossRounds, ZERO_OPEN)
  assert.equal(empty.stop.recommended, false)
  assert.equal(empty.stop.code, 'continue')
  assert.equal(empty.note.includes('not a quality score'), true)

  await withTempDir(async (dir) => {
    assert.equal(await iterationLedgerSummary(dir), null)
    await writeRawLedger(dir, { schemaVersion: 1, entries: [{ iteration: 1, defects: [{ id: 'D-01', priority: 'P1', observation: 'x', evidence: 'e', status: 'open' }] }] })
    const legacySummary = await iterationLedgerSummary(dir)
    assert.equal(legacySummary.schemaVersion, 2)
    assert.equal(legacySummary.entries, 1)
    assert.equal(legacySummary.openAcrossP0P1, 1)
    assert.equal(legacySummary.openAcrossRounds.total, 1)
    const rawSummary = summarizeIterationLedger({ schemaVersion: 1, entries: [{ iteration: 1, defects: [{ id: 'D-01', priority: 'P1', observation: 'x', evidence: 'e', status: 'open' }] }] })
    assert.equal(rawSummary.openAcrossP0P1, 1)
    assert.equal(rawSummary.currentP0P1, 1)

    await writeRawLedger(dir, { schemaVersion: 99, entries: [] })
    const badVersion = await iterationLedgerSummary(dir)
    assert.equal(typeof badVersion.error, 'string')
    assert.match(badVersion.error, /schemaVersion 1 or 2/)
    await writeFile(iterationLedgerPath(dir), '{not json', 'utf8')
    const badJson = await iterationLedgerSummary(dir)
    assert.equal(typeof badJson.error, 'string')
    await writeRawLedger(dir, { schemaVersion: 1, entries: 'nope' })
    const badEntries = await iterationLedgerSummary(dir)
    assert.equal(typeof badEntries.error, 'string')
  })
})
