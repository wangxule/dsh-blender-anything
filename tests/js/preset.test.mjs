import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { normalizeConfig } from '../../src/config.js'
import { emptyProject } from '../../src/project.js'
import { writeJsonFile } from '../../src/util.js'
import { executeReviewPreset, planReviewPreset, presetPath, validateReviewPreset } from '../../src/preset.js'

const validPreset = {
  schemaVersion: 1,
  name: 'e2e review',
  stopOnError: true,
  steps: [
    { action: 'compare', pairs: [{ reference: 'image-01', render: 'iso', label: 'overview' }] },
    { action: 'render_views', views: ['iso'], size: 320, engine: 'eevee', lookdev: true },
    { action: 'export', basename: 'preset-export' },
  ],
}

test('review preset validation accepts the documented deterministic step set', () => {
  const result = validateReviewPreset(validPreset)
  assert.equal(result.ok, true)
  assert.deepEqual(result.errors, [])
  const bad = validateReviewPreset({ schemaVersion: 1, steps: [{ action: 'build' }] })
  assert.equal(bad.ok, false)
  assert.match(bad.errors.join(' '), /action must be one of/)
  assert.equal(validateReviewPreset({ ...validPreset, extra: true }).ok, false)
  assert.equal(validateReviewPreset({ ...validPreset, schemaVersion: 2 }).ok, false)
  const badView = validateReviewPreset({ schemaVersion: 1, steps: [{ action: 'render_views', views: ['front', 'nope'] }] })
  assert.equal(badView.ok, false)
  assert.match(badView.errors.join(' '), /valid view names/)
  const badPair = validateReviewPreset({ schemaVersion: 1, steps: [{ action: 'compare', pairs: [{ reference: 'a' }] }] })
  assert.equal(badPair.ok, false)
  assert.match(badPair.errors.join(' '), /render/)
})

test('planReviewPreset reports missing prerequisites without writing a preset file', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ba-preset-'))
  try {
    const plan = await planReviewPreset({ projectDir: dir, preset: validPreset, config: normalizeConfig({}) })
    assert.equal(plan.ready, false)
    assert.equal(plan.steps.length, 3)
    assert.equal(plan.steps.every((step) => step.ready === false), true)
    assert.match(plan.steps[0].missing.join(' '), /reference/)
    assert.match(plan.steps[1].missing.join(' '), /scene\.blend/)
    assert.equal(plan.steps[1].summary.includes('iso'), true)
    await assert.rejects(() => stat(presetPath(dir)), /ENOENT/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('planReviewPreset accepts existing renders, references and scene; render_views projects future views', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ba-preset-'))
  try {
    const project = { ...emptyProject('preset plan'), latestBuild: { ok: true, iteration: 1, renders: ['renders/iter-01/iso.png'] }, latestReview: { sheet: 'reviews/compare-01.jpg', pairs: 1, at: '2026-12-18T00:00:00.000Z' } }
    await writeJsonFile(path.join(dir, 'project.json'), project)
    await mkdir(path.join(dir, 'renders', 'iter-01'), { recursive: true })
    await writeFile(path.join(dir, 'renders', 'iter-01', 'iso.png'), 'png')
    await writeFile(path.join(dir, 'scene.blend'), 'blend')
    await writeJsonFile(path.join(dir, 'references', 'reference.json'), { sources: [{ id: 'image-01', type: 'image', path: 'ref.png' }] })
    const plan = await planReviewPreset({ projectDir: dir, preset: validPreset, config: normalizeConfig({}) })
    assert.equal(plan.ready, true)
    assert.equal(plan.steps.every((step) => step.ready), true)
    assert.equal(plan.steps[0].ready, true)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('executeReviewPreset stops on the first failed step when stopOnError is true', async () => {
  const calls = []
  const result = await executeReviewPreset({
    preset: validPreset,
    stopOnError: true,
    runStep: async (step, index) => {
      calls.push(step.action)
      if (index === 1) return { ok: false, summary: 'render failed' }
      return { ok: true, summary: step.action + ' ok' }
    },
  })
  assert.equal(result.ok, false)
  assert.equal(result.stoppedAt, 2)
  assert.deepEqual(calls, ['compare', 'render_views'])
  assert.equal(result.steps[1].ok, false)
})

test('executeReviewPreset continues after a failure when stopOnError is false', async () => {
  const calls = []
  const result = await executeReviewPreset({
    preset: validPreset,
    stopOnError: false,
    runStep: async (step) => {
      calls.push(step.action)
      if (step.action === 'render_views') throw new Error('render crashed')
      return { ok: true, summary: step.action + ' ok' }
    },
  })
  assert.equal(result.ok, false)
  assert.equal(result.stoppedAt, null)
  assert.equal(result.executed, 3)
  assert.deepEqual(calls, ['compare', 'render_views', 'export'])
  assert.equal(result.steps[1].ok, false)
})
