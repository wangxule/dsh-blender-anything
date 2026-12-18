import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { collectLatestRenders, compareAction } from '../../src/review.js'
import { normalizeConfig } from '../../src/config.js'

const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')

test('collectLatestRenders prefers recorded renders and falls back to the latest iter dir', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-review-'))
  try {
    const iterDir = path.join(root, 'renders', 'iter-02')
    await mkdir(iterDir, { recursive: true })
    await writeFile(path.join(iterDir, 'iso.png'), 'x')
    await writeFile(path.join(iterDir, 'front.png'), 'y')
    const project = { iteration: 2, latestBuild: { ok: true, renders: [] } }
    const latest = await collectLatestRenders(root, project, { renderViews: ['front', 'iso'] })
    assert.equal(latest.iteration, 2)
    assert.deepEqual(latest.files.map((file) => path.basename(file)), ['front.png', 'iso.png'])
    const recorded = await collectLatestRenders(root, { iteration: 2, latestBuild: { ok: true, renders: ['renders/iter-02/iso.png'] } }, { renderViews: ['front', 'iso'] })
    assert.deepEqual(recorded.files, [path.join(iterDir, 'iso.png')])
  } finally { await rm(root, { recursive: true, force: true }) }
})
async function makeCompareProject(root) {
  const code = [
    'import sys',
    'from pathlib import Path',
    'from PIL import Image, ImageDraw',
    'root = Path(sys.argv[1])',
    '(root / "references" / "masks").mkdir(parents=True, exist_ok=True)',
    '(root / "renders" / "iter-01").mkdir(parents=True, exist_ok=True)',
    'img = Image.new("RGB", (200, 100), (240, 240, 240))',
    'ImageDraw.Draw(img).rectangle([20, 20, 179, 79], fill=(40, 40, 40))',
    'img.save(root / "references" / "image-01.png")',
    'Image.new("RGB", (300, 200), (245, 245, 245)).save(root / "renders" / "iter-01" / "iso.png")',
    'm = Image.new("L", (200, 100), 0)',
    'ImageDraw.Draw(m).rectangle([20, 20, 179, 79], fill=255)',
    'm.save(root / "references" / "masks" / "reference-mask.png")',
    'm = Image.new("L", (300, 200), 0)',
    'ImageDraw.Draw(m).rectangle([30, 30, 269, 119], fill=255)',
    'm.save(root / "renders" / "iter-01" / "mask.png")',
    'm = Image.new("L", (400, 200), 0)',
    'ImageDraw.Draw(m).rectangle([40, 40, 359, 159], fill=255)',
    'm.save(root / "references" / "masks" / "reference-mask-400.png")',
  ].join('\n')
  const proc = spawnSync(PYTHON, ['-c', code, root], { encoding: 'utf8' })
  assert.equal(proc.status, 0, 'fixture image generation failed: ' + proc.stderr)
  await writeFile(path.join(root, 'references', 'reference.json'), JSON.stringify({
    sources: [{ id: 'image-01', type: 'image', path: 'references/image-01.png' }],
    derived: { frames: [], closeups: [], videoSheets: [] },
  }))
  await writeFile(path.join(root, 'project.json'), JSON.stringify({ schemaVersion: 1, title: 'mask test', iteration: 1 }))
}

test('compareAction passes explicit referenceMask/renderMask paths through and reports explicit-mask source', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-review-mask-'))
  try {
    await makeCompareProject(root)
    const config = normalizeConfig({})
    const result = await compareAction({
      rawProjectDir: root,
      pairs: [{
        reference: 'image-01',
        render: 'iso',
        label: 'explicit masks',
        referenceMask: 'references/masks/reference-mask.png',
        renderMask: 'renders/iter-01/mask.png',
      }],
      config,
    })
    assert.equal(result.ok, true)
    assert.equal(result.mode, 'pairs')
    assert.equal(result.pairs[0].silhouette.maskSource, 'explicit-mask')
    assert.equal(result.pairs[0].silhouette.available, true)
    assert.equal(result.pairs[0].silhouette.reference.maskSource, 'explicit-mask')
    assert.equal(result.pairs[0].silhouette.render.maskSource, 'explicit-mask')
    assert.equal(result.pairs[0].silhouette.iou, 1)
    assert.equal(result.pairs[0].silhouette.reference.maskPath, path.join(root, 'references', 'masks', 'reference-mask.png'))
    assert.equal(result.pairs[0].silhouette.render.maskPath, path.join(root, 'renders', 'iter-01', 'mask.png'))
    assert.deepEqual(result.warnings, [])
    assert.match(result.silhouetteNote, /referenceMask/)
    assert.match(result.summary, /Explicit silhouette masks were used for 1 pair/)
    const report = JSON.parse(await readFile(result.reportPath, 'utf8'))
    assert.equal(report.pairs[0].silhouette.maskSource, 'explicit-mask')
    assert.deepEqual(report.warnings, [])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('compareAction validates mask paths and surfaces size-mismatch warnings', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-review-mask-'))
  try {
    await makeCompareProject(root)
    const config = normalizeConfig({})
    await assert.rejects(
      () => compareAction({ rawProjectDir: root, pairs: [{ reference: 'image-01', render: 'iso', referenceMask: 'references/masks/missing.png' }], config }),
      /pairs\[0\]\.referenceMask mask image not found/,
    )
    await assert.rejects(
      () => compareAction({ rawProjectDir: root, pairs: [{ reference: 'image-01', render: 'iso', referenceMask: 7 }], config }),
      /pairs\[0\]\.referenceMask must be a non-empty mask image path/,
    )
    const warned = await compareAction({
      rawProjectDir: root,
      pairs: [{
        reference: 'image-01',
        render: 'iso',
        referenceMask: 'references/masks/reference-mask-400.png',
        renderMask: 'renders/iter-01/mask.png',
      }],
      config,
    })
    assert.equal(warned.pairs[0].silhouette.maskSource, 'explicit-mask')
    assert.equal(warned.pairs[0].silhouette.reference.sizeMatchesImage, false)
    assert.equal(warned.warnings.length, 1)
    assert.match(warned.warnings[0], /pairs\[0\]\.referenceMask/)
    assert.match(warned.warnings[0], /400x200/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
