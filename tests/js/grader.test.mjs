import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeConfig } from '../../src/config.js'
import { graderAction, graderHistoryPath, graderHistorySummary, probeGrader } from '../../src/grader.js'

const REPO = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const REFERENCE = path.join(REPO, 'examples', 'desk-lamp', 'reference', 'nook01_01_hero_three_quarter.png')
const RENDER_V1 = path.join(REPO, 'examples', 'desk-lamp', 'reference', 'nook01_02_front.png')
const RENDER_V2 = path.join(REPO, 'examples', 'desk-lamp', 'reference', 'nook01_03_left_profile.png')

async function makeGraderProject(root) {
  await mkdir(path.join(root, 'references'), { recursive: true })
  await mkdir(path.join(root, 'renders', 'iter-01'), { recursive: true })
  await mkdir(path.join(root, 'renders', 'iter-02'), { recursive: true })
  await copyFile(REFERENCE, path.join(root, 'references', 'image-01.png'))
  await copyFile(RENDER_V1, path.join(root, 'renders', 'iter-01', 'iso.png'))
  await copyFile(RENDER_V2, path.join(root, 'renders', 'iter-02', 'iso.png'))
  await writeFile(path.join(root, 'references', 'reference.json'), JSON.stringify({
    sources: [{ id: 'image-01', type: 'image', path: 'references/image-01.png' }],
    derived: { frames: [], closeups: [], videoSheets: [] },
  }))
  await writeFile(path.join(root, 'project.json'), JSON.stringify({ schemaVersion: 1, title: 'grader test', iteration: 2 }))
}

test('graderAction writes report and history and compares the same pair across iterations', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-grader-'))
  try {
    await makeGraderProject(root)
    const config = normalizeConfig({})
    const first = await graderAction({
      rawProjectDir: root,
      iteration: 1,
      pairs: [{ reference: 'image-01', render: 'renders/iter-01/iso.png', label: 'front' }],
      config,
    })
    assert.equal(first.ok, true)
    assert.equal(first.action, 'grade')
    assert.equal(first.iteration, 1)
    assert.equal(first.runId, 'run-0001')
    assert.equal(first.metricsComputed.length, 1)
    assert.equal(first.metricsComputed[0], 'ssim')
    assert.deepEqual(first.comparisons, [])
    assert.equal(path.basename(first.reportPath), 'grader-01.json')
    assert.equal(first.historyPath, graderHistoryPath(root))
    assert.equal(first.recordHistory, true)
    assert.equal(first.pairs[0].key, 'front')
    assert.equal(first.pairs[0].reference, path.join(root, 'references', 'image-01.png'))
    assert.equal(first.pairs[0].render, path.join(root, 'renders', 'iter-01', 'iso.png'))
    const ssim = first.pairs[0].metrics.ssim
    assert.equal(ssim.relativeOnly, true)
    assert.equal(ssim.direction, 'higher-is-more-similar')
    assert.equal(ssim.method, 'ssim-grayscale-256x256')
    assert.equal(typeof ssim.value, 'number')
    assert.ok(Number.isFinite(ssim.value) && ssim.value <= 1 && ssim.value >= -1)
    assert.match(first.summary, /Graded 1 pair\(s\) at iteration 1/)
    assert.match(first.summary, /Relative-only diagnostics/)
    assert.equal(JSON.parse(await readFile(first.reportPath, 'utf8')).runId, 'run-0001')
    let history = JSON.parse(await readFile(graderHistoryPath(root), 'utf8'))
    assert.equal(history.schemaVersion, 1)
    assert.equal(history.runs.length, 1)
    assert.equal(history.runs[0].runId, 'run-0001')

    // Default iteration comes from the latest render directory (iter-02); the new
    // 'detail' key has no prior run and must not be compared with 'front'.
    const second = await graderAction({
      rawProjectDir: root,
      pairs: [
        { reference: 'image-01', render: 'iso', label: 'front' },
        { reference: 'image-01', render: 'iso', label: 'detail' },
      ],
      config,
    })
    assert.equal(second.iteration, 2)
    assert.equal(second.runId, 'run-0002')
    assert.equal(path.basename(second.reportPath), 'grader-02.json')
    assert.equal(second.comparisons.length, 1)
    const comparison = second.comparisons[0]
    assert.equal(comparison.key, 'front')
    assert.equal(comparison.metric, 'ssim')
    assert.equal(comparison.previousRunId, 'run-0001')
    assert.equal(comparison.previousIteration, 1)
    assert.equal(comparison.currentRunId, 'run-0002')
    assert.equal(comparison.currentIteration, 2)
    assert.equal(comparison.previousValue, ssim.value)
    assert.equal(comparison.currentValue, second.pairs[0].metrics.ssim.value)
    assert.equal(comparison.delta, Math.round((comparison.currentValue - comparison.previousValue) * 1e6) / 1e6)
    assert.equal(comparison.direction, 'higher-is-more-similar')
    history = JSON.parse(await readFile(graderHistoryPath(root), 'utf8'))
    assert.equal(history.runs.length, 2)
    assert.equal(history.runs[1].pairs.length, 2)

    const summary = await graderHistorySummary(root)
    assert.equal(summary.runs, 2)
    assert.equal(summary.latest.runId, 'run-0002')
    assert.equal(summary.latest.iteration, 2)
    assert.equal(summary.latest.pairCount, 2)
    assert.deepEqual(summary.latest.metricsComputed, ['ssim'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('graderAction soft-skips optional metrics and recordHistory=false leaves no history', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-grader-'))
  try {
    await makeGraderProject(root)
    const config = normalizeConfig({})
    const result = await graderAction({
      rawProjectDir: root,
      iteration: 1,
      pairs: [{ reference: 'image-01', render: 'renders/iter-01/iso.png', label: 'front' }],
      metrics: ['ssim', 'lpips', 'clip'],
      disableOptional: true,
      recordHistory: false,
      config,
    })
    assert.equal(result.ok, true)
    assert.equal(result.recordHistory, false)
    assert.equal(result.historyPath, null)
    assert.deepEqual(result.metricsComputed, ['ssim'])
    assert.deepEqual(result.skipped.map((item) => item.metric), ['lpips', 'clip'])
    for (const item of result.skipped) assert.match(item.reason, /--disable-optional/)
    assert.equal(result.warnings.length, 2)
    assert.equal(result.capabilities.ssim.available, true)
    assert.equal(result.pairs[0].metrics.ssim.relativeOnly, true)
    assert.equal(result.pairs[0].metrics.lpips, undefined)
    assert.match(result.summary, /skipped lpips, clip/)
    assert.match(result.summary, /History was not recorded/)
    assert.equal(existsSync(graderHistoryPath(root)), false, 'recordHistory=false must not create history')
    assert.equal(existsSync(result.reportPath), true)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('probeGrader reports optional dependency availability without images', async () => {
  const probe = await probeGrader({ config: normalizeConfig({}) })
  assert.equal(probe.ok, true)
  assert.equal(probe.mode, 'probe')
  assert.equal(probe.metrics.ssim.available, true)
  assert.deepEqual(probe.optionalDependencies.map((item) => item.name), ['torch', 'lpips', 'transformers'])
  for (const name of ['lpips', 'clip']) {
    assert.equal(typeof probe.metrics[name].available, 'boolean')
    if (!probe.metrics[name].available) assert.match(probe.metrics[name].reason, /optional dependency/)
  }
})

test('graderAction rejects missing pairs, unknown metrics and invalid iterations', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-grader-'))
  try {
    await makeGraderProject(root)
    const config = normalizeConfig({})
    await assert.rejects(() => graderAction({ rawProjectDir: root, pairs: [], config }), /grade needs pairs/)
    await assert.rejects(() => graderAction({ rawProjectDir: root, pairs: ['oops'], config }), /pairs\[0\] must be an object/)
    await assert.rejects(
      () => graderAction({ rawProjectDir: root, config, pairs: Array.from({ length: 7 }, () => ({ reference: 'image-01', render: 'iso' })) }),
      /at most 6 pairs/,
    )
    await assert.rejects(
      () => graderAction({ rawProjectDir: root, config, metrics: ['psnr'], pairs: [{ reference: 'image-01', render: 'iso' }] }),
      /Unknown grader metric 'psnr'/,
    )
    await assert.rejects(
      () => graderAction({ rawProjectDir: root, config, iteration: 0, pairs: [{ reference: 'image-01', render: 'iso' }] }),
      /iteration must be a positive integer/,
    )
    await assert.rejects(
      () => graderAction({ rawProjectDir: root, config, pairs: [{ reference: 'image-99', render: 'iso' }] }),
      /Unknown reference 'image-99'/,
    )
  } finally { await rm(root, { recursive: true, force: true }) }
})
