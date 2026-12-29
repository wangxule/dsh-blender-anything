import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveAcceptance } from '../../src/acceptance.js'

const timeline = [
  { kind: 'ingest', ok: true }, { kind: 'plan', ok: true }, { kind: 'build', ok: true },
  { kind: 'compare', ok: true }, { kind: 'export', ok: true },
]
const good = {
  planValid: true,
  latestBuild: { ok: true, at: '2026-12-18T00:00:00.000Z', stats: { meshAudit: { ok: true } } },
  buildScript: { sha256: 'abc', latestBuildSha256: 'abc', changed: false },
  latestReview: { at: '2026-12-18T00:01:00.000Z', iteration: 1 },
  deliverables: { at: '2026-12-18T00:02:00.000Z', glbReadback: { ok: true } },
  timeline,
}

test('acceptance passes only when the deterministic workflow evidence is complete', () => {
  const result = deriveAcceptance(good)
  assert.equal(result.ok, true)
  assert.deepEqual(result.missing, [])
  assert.equal(result.checks.length, 6)
  assert.match(result.note, /not a visual quality score/i)
})

test('acceptance lists missing checks without inventing a score', () => {
  const result = deriveAcceptance({ ...good, latestReview: null, deliverables: null })
  assert.equal(result.ok, false)
  assert.ok(result.missing.includes('reviewAfterBuild'))
  assert.ok(result.missing.includes('exportAfterReview'))
  assert.ok(result.missing.includes('glbReadback'))
  assert.equal(result.checks.every((check) => typeof check.ok === 'boolean'), true)
  assert.equal('score' in result, false)
})

test('acceptance detects a review that came after the latest export', () => {
  const timeline2 = [...timeline, { kind: 'compare', ok: true }]
  const result = deriveAcceptance({ ...good, timeline: timeline2 })
  assert.equal(result.ok, false)
  assert.ok(result.missing.includes('exportAfterReview'))
})

test('acceptance falls back to timestamps for legacy projects without timeline events', () => {
  const result = deriveAcceptance({ ...good, timeline: [] })
  assert.equal(result.ok, true)
  const stale = deriveAcceptance({ ...good, timeline: [], buildScript: { sha256: 'abc', latestBuildSha256: 'zzz', changed: true } })
  assert.equal(stale.ok, false)
  assert.ok(stale.missing.includes('buildMatchesScript'))
})

test('gallery-only compares do not satisfy review-after-build acceptance', () => {
  const galleryTimeline = [
    { kind: 'ingest', ok: true }, { kind: 'plan', ok: true }, { kind: 'build', ok: true },
    { kind: 'compare', ok: true, data: { mode: 'gallery' } }, { kind: 'export', ok: true },
  ]
  const result = deriveAcceptance({ ...good, timeline: galleryTimeline })
  assert.equal(result.ok, false)
  assert.ok(result.missing.includes('reviewAfterBuild'))
  assert.ok(result.missing.includes('exportAfterReview'))
  const pairsTimeline = [...galleryTimeline.slice(0, 3), { kind: 'compare', ok: true, data: { mode: 'pairs' } }, { kind: 'export', ok: true }]
  assert.equal(deriveAcceptance({ ...good, timeline: pairsTimeline }).ok, true)
})

test('acceptance rejects reviews for another build iteration and names the custom build script', () => {
  const stale = deriveAcceptance({ ...good, latestReview: { ...good.latestReview, buildIteration: 1 }, latestBuild: { ...good.latestBuild, iteration: 2 } })
  assert.ok(stale.missing.includes('reviewAfterBuild'))
  const custom = deriveAcceptance({ ...good, buildScript: { path: 'scripts/custom.py', sha256: 'abc', latestBuildSha256: 'abc', changed: false } })
  assert.equal(custom.ok, true)
  assert.match(custom.checks.find((check) => check.id === 'buildMatchesScript').detail, /scripts\/custom\.py/)
})
