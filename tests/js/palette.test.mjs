import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeConfig } from '../../src/config.js'
import { findPython } from '../../src/runtime.js'
import { paletteAction, normalizePaletteRegions, resolvePaletteImage, resolvePaletteReportPath, PALETTE_SCHEMA_VERSION } from '../../src/palette.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

async function makeProject() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-palette-js-'))
  await mkdir(path.join(dir, 'references'), { recursive: true })
  const config = normalizeConfig({})
  const python = await findPython(config, dir)
  assert.ok(python, 'Python with Pillow is required for palette tests')
  const script = [
    'from PIL import Image, ImageDraw',
    `im = Image.new("RGB", (400, 300), (240, 240, 240))`,
    'd = ImageDraw.Draw(im)',
    'd.rectangle([40, 60, 220, 240], fill=(160, 80, 40))',
    'd.rectangle([240, 60, 360, 240], fill=(40, 80, 160))',
    `im.save(${JSON.stringify(path.join(dir, 'references', 'crop.png'))})`,
  ].join('\n')
  const made = spawnSync(python, ['-c', script], { encoding: 'utf8' })
  assert.equal(made.status, 0, made.stderr || made.stdout)
  const reference = {
    sources: [{ id: 'image-01', type: 'image', name: 'crop.png', path: 'references/crop.png' }],
    derived: {
      closeups: [{ id: 'image-01-detail-01', sourceId: 'image-01', path: 'references/crop.png', box: [0, 0, 400, 300] }],
      frames: [],
      videoSheets: [],
    },
  }
  await writeFile(path.join(dir, 'references', 'reference.json'), JSON.stringify(reference, null, 2) + '\n')
  const planText = JSON.stringify({ title: 'Palette fixture', evidence: [], parts: [] }, null, 2) + '\n'
  await writeFile(path.join(dir, 'plan.json'), planText)
  return { dir, config, python, planText }
}

test('normalizePaletteRegions accepts objects, arrays and box shorthand; rejects bad input', () => {
  const regions = normalizePaletteRegions([
    { x0: 0.1, y0: 0.2, x1: 0.3, y1: 0.4, label: 'shade' },
    [0.5, 0, 1, 1],
    { box: [0, 0, 0.25, 0.5], label: '  trim  ' },
  ])
  assert.equal(regions.length, 3)
  assert.deepEqual(regions[0], { x0: 0.1, y0: 0.2, x1: 0.3, y1: 0.4, label: 'shade' })
  assert.deepEqual(regions[1], { x0: 0.5, y0: 0, x1: 1, y1: 1 })
  assert.equal(regions[2].label, 'trim')
  assert.deepEqual(normalizePaletteRegions([{ name: 'shade', x: 0.2, y: 0.1, w: 0.3, h: 0.5, weight: 1 }]), [{ x0: 0.2, y0: 0.1, x1: 0.5, y1: 0.6, label: 'shade' }])
  assert.throws(() => normalizePaletteRegions([{ x: 0.2, y: 0.1, w: 0, h: 0.5 }]), /x0 < x1/)
  assert.deepEqual(normalizePaletteRegions(undefined), [])
  assert.deepEqual(normalizePaletteRegions('[[0,0,1,1]]'), [{ x0: 0, y0: 0, x1: 1, y1: 1 }])
  assert.throws(() => normalizePaletteRegions([[0.5, 0, 0.5, 1]]), /x0 < x1/)
  assert.throws(() => normalizePaletteRegions([[-0.1, 0, 0.5, 1]]), /x0 < x1/)
  assert.throws(() => normalizePaletteRegions([['a', 0, 1, 1]]), /finite numbers/)
  assert.throws(() => normalizePaletteRegions([{ x0: 0.1 }]), /regions\[0\]/)
  assert.throws(() => normalizePaletteRegions('not json'), /not valid JSON/)
  assert.throws(() => normalizePaletteRegions(Array.from({ length: 9 }, () => [0, 0, 1, 1])), /At most 8/)
})

test('resolvePaletteImage resolves reference ids, project paths and rejects unknown ids', async () => {
  const { dir } = await makeProject()
  const reference = {
    sources: [{ id: 'image-01', type: 'image', path: 'references/crop.png' }],
    derived: { closeups: [{ id: 'image-01-detail-01', path: 'references/crop.png' }], frames: [], videoSheets: [] },
  }
  const byId = resolvePaletteImage(dir, reference, 'image-01-detail-01')
  assert.equal(byId.referenceId, 'image-01-detail-01')
  assert.equal(byId.sourceId, 'image-01-detail-01')
  assert.equal(byId.path, path.join(dir, 'references', 'crop.png'))
  const byPath = resolvePaletteImage(dir, reference, 'references/crop.png')
  assert.equal(byPath.sourceId, 'references/crop.png')
  assert.equal(byPath.referenceId, null)
  assert.throws(() => resolvePaletteImage(dir, reference, 'image-99'), /Unknown palette image/)
  assert.throws(() => resolvePaletteImage(dir, reference, ' '), /non-empty/)
  assert.throws(() => resolvePaletteReportPath(dir, '../escape.json'), /stay inside the project/)
})

test('paletteAction samples a detail crop id, writes reviews/palette-NN.json and never touches plan.json', async () => {
  const { dir, config, planText } = await makeProject()
  const result = await paletteAction({
    rawProjectDir: dir,
    image: 'image-01-detail-01',
    regions: [{ x0: 0.12, y0: 0.3, x1: 0.5, y1: 0.75, label: 'enamel' }],
    maxSwatches: 3,
    config,
  })
  assert.equal(result.ok, true)
  assert.equal(result.action, 'palette')
  assert.equal(result.schemaVersion, PALETTE_SCHEMA_VERSION)
  assert.equal(result.planModified, false)
  assert.equal(result.sourceId, 'image-01-detail-01')
  assert.equal(result.imagePath, path.join(dir, 'references', 'crop.png'))
  assert.equal(result.reportPath, path.join(dir, 'reviews', 'palette-01.json'))
  assert.ok(existsSync(result.reportPath))
  const written = JSON.parse(await readFile(result.reportPath, 'utf8'))
  assert.equal(written.ok, true)
  assert.equal(written.regions[0].hex, '#A05028')
  assert.equal(written.regions[0].label, 'enamel')
  assert.equal(written.regions[0].medianRgb[0], 160)
  assert.equal(written.regions[0].uniformity.level, 'uniform')
  assert.deepEqual(written.regions[0].baseColor, written.regions[0].linear.concat(1))
  assert.equal(written.regions[0].suggestedPrincipled.roughness, 0.5)
  assert.equal(written.swatches.length, 2)
  assert.equal(written.swatches[0].hex, '#A05028')
  assert.equal(written.planEvidence.length, 3)
  assert.equal(written.planEvidence[0].source, 'image-01-detail-01')
  assert.equal(written.planEvidence[0].confidence, 'estimated')
  assert.match(written.planEvidence[0].observation, /Suggested Principled Base Color/)
  assert.ok(written.roughnessGuidance.plausibleRange.length === 2)
  assert.ok(Array.isArray(written.caveats) && written.caveats.length > 0)
  assert.deepEqual(result.regions[0], written.regions[0])
  assert.deepEqual(result.planEvidence, written.planEvidence)
  assert.match(result.summary, /#A05028/)
  assert.match(result.summary, /plan\.json was not modified/)
  assert.equal(await readFile(path.join(dir, 'plan.json'), 'utf8'), planText, 'paletteAction must not modify plan.json')
  const second = await paletteAction({ rawProjectDir: dir, image: 'image-01-detail-01', config })
  assert.equal(second.reportPath, path.join(dir, 'reviews', 'palette-02.json'))
  const listed = await readdir(path.join(dir, 'reviews'))
  assert.deepEqual(listed.sort(), ['palette-01.json', 'palette-02.json'])
  assert.equal(await readFile(path.join(dir, 'plan.json'), 'utf8'), planText)
})

test('paletteAction accepts explicit out paths inside the project and rejects escapes', async () => {
  const { dir, config } = await makeProject()
  const result = await paletteAction({
    rawProjectDir: dir,
    image: 'references/crop.png',
    regions: [[0, 0, 0.1, 0.1]],
    noAuto: true,
    out: 'reports/palette.json',
    config,
  })
  assert.equal(result.reportPath, path.join(dir, 'reports', 'palette.json'))
  assert.ok(existsSync(result.reportPath))
  assert.equal(result.swatches.length, 0)
  assert.equal(result.regions.length, 1)
  await assert.rejects(
    () => paletteAction({ rawProjectDir: dir, image: 'references/crop.png', out: '../escape.json', config }),
    /stay inside the project/,
  )
  await assert.rejects(
    () => paletteAction({ rawProjectDir: dir, image: 'references/missing.png', config }),
    /Unknown palette image/,
  )
  await assert.rejects(
    () => paletteAction({ rawProjectDir: dir, image: 'references/crop.png', maxSwatches: 0, config }),
    /maxSwatches must be an integer between 1 and 12/,
  )
})
