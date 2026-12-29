import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { resolveMeasureImage, collectKnownPairs, computeCalibration, computeMeasurements, calibrateAction, measureAction, MEASURE_SCHEMA_VERSION } from '../../src/measure.js'

const reference = {
  sources: [{ id: 'image-01', type: 'image', name: 'front.png', path: 'references/front.png', width: 1600, height: 1200 }],
  derived: {
    frames: [{ id: 'frame-01', videoId: 'video-01', path: 'references/frames/frame-01.jpg', width: 1280, height: 720 }],
    closeups: [{ id: 'image-01-detail-01', sourceId: 'image-01', path: 'references/closeups/image-01-detail-01.jpg', box: [800, 0, 1600, 600] }],
    grids: [
      { id: 'image-01-grid', sourceId: 'image-01', kind: 'source', path: 'references/grids/image-01-grid.jpg', width: 1600, height: 1200, box: [0, 0, 1600, 1200], gridStepPx: 100, coordinateSpace: 'source-pixels' },
      { id: 'image-01-detail-01-grid', sourceId: 'image-01', kind: 'closeup', path: 'references/grids/image-01-detail-01-grid.jpg', width: 800, height: 600, box: [800, 0, 1600, 600], gridStepPx: 100, coordinateSpace: 'source-pixels' },
    ],
    videoSheets: [],
  },
}

async function makeProject() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-measure-js-'))
  await mkdir(path.join(dir, 'references'), { recursive: true })
  await writeFile(path.join(dir, 'references', 'reference.json'), JSON.stringify(reference, null, 2) + '\n')
  await writeFile(path.join(dir, 'references', 'crop.png'), 'not-a-real-image-but-existing-path')
  return dir
}

test('resolveMeasureImage resolves sources, frames, closeups, grids and paths', async () => {
  const dir = await makeProject()
  const source = resolveMeasureImage(dir, reference, 'image-01')
  assert.equal(source.kind, 'source')
  assert.equal(source.width, 1600)
  assert.equal(source.coordinateSpace, 'image-pixels')
  assert.deepEqual(source.bounds, [0, 0, 1600, 1200])
  assert.equal(source.path, path.join(dir, 'references', 'front.png'))

  const frame = resolveMeasureImage(dir, reference, 'frame-01')
  assert.equal(frame.kind, 'frame')
  assert.equal(frame.width, 1280)
  assert.equal(frame.height, 720)
  assert.equal(frame.coordinateSpace, 'frame-pixels')

  const closeup = resolveMeasureImage(dir, reference, 'image-01-detail-01')
  assert.equal(closeup.kind, 'closeup')
  assert.equal(closeup.width, 800)
  assert.equal(closeup.height, 600)
  assert.deepEqual(closeup.bounds, [0, 0, 800, 600])

  const grid = resolveMeasureImage(dir, reference, 'image-01-grid')
  assert.equal(grid.kind, 'grid')
  assert.equal(grid.width, 1600)
  assert.equal(grid.coordinateSpace, 'source-pixels')
  assert.deepEqual(grid.bounds, [0, 0, 1600, 1200])

  const closeupGrid = resolveMeasureImage(dir, reference, 'image-01-detail-01-grid')
  assert.equal(closeupGrid.width, 1600)
  assert.deepEqual(closeupGrid.bounds, [800, 0, 1600, 600])
  assert.equal(closeupGrid.referenceId, 'image-01')

  const byPath = resolveMeasureImage(dir, reference, 'references/crop.png', { imageWidth: 400, imageHeight: 300 })
  assert.equal(byPath.kind, 'path')
  assert.equal(byPath.width, 400)
  assert.throws(() => resolveMeasureImage(dir, reference, 'references/crop.png'), /image_width and image_height/)
  assert.throws(() => resolveMeasureImage(dir, reference, 'nope'), /Unknown measurement image/)
})

test('known-length collection, bounds and calibration consistency', () => {
  const image = resolveMeasureImage(process.cwd(), reference, 'image-01')
  const pairs = collectKnownPairs({ p1: [100, 100], p2: [500, 100], knownMm: 200, label: ' base diameter ' })
  assert.deepEqual(pairs, [{ label: 'base diameter', p1: [100, 100], p2: [500, 100], mm: 200 }])
  assert.throws(() => collectKnownPairs({}), /needs a known length/)
  assert.throws(() => collectKnownPairs({ p1: [0, 0], p2: [0, 0], knownMm: 10 }), /must be different points/)
  assert.throws(() => collectKnownPairs({ p1: [0, 0], p2: [10, 10], knownMm: -1 }), /positive number/)
  assert.throws(() => collectKnownPairs({ p1: [0, 0], p2: [10, 10], knownMm: 10, known: [{ p1: [0, 0], p2: [5, 5], mm: 5 }] }), /not both/)

  const single = computeCalibration(image, pairs)
  assert.equal(single.status, 'single-pair')
  assert.equal(single.pxPerMm, 2)
  assert.equal(single.confidence, 'estimated')
  assert.equal(single.plane, null)
  assert.ok(single.warnings.some((item) => /No measurement plane/.test(item)))

  const measured = computeCalibration(image, pairs, { plane: 'base' })
  assert.equal(measured.confidence, 'measured')
  assert.equal(measured.plane, 'base')
  assert.ok(measured.caveats.some((item) => /2D image-plane/.test(item)))

  const consistent = computeCalibration(image, [
    { label: 'width', p1: [0, 0], p2: [400, 0], mm: 200 },
    { label: 'height', p1: [0, 0], p2: [0, 600], mm: 300 },
  ], { plane: 'front panel' })
  assert.equal(consistent.status, 'consistent')
  assert.equal(consistent.spreadPct, 0)
  assert.equal(consistent.confidence, 'measured')

  const inconsistent = computeCalibration(image, [
    { label: 'a', p1: [0, 0], p2: [400, 0], mm: 200 },
    { label: 'b', p1: [0, 0], p2: [0, 600], mm: 250 },
  ], { plane: 'front panel' })
  assert.equal(inconsistent.status, 'inconsistent')
  assert.equal(inconsistent.confidence, 'estimated')
  assert.ok(inconsistent.warnings.some((item) => /disagree/.test(item)))

  const relaxed = computeCalibration(image, [
    { label: 'a', p1: [0, 0], p2: [400, 0], mm: 200 },
    { label: 'b', p1: [0, 0], p2: [0, 600], mm: 315 },
  ], { plane: 'front panel', tolerancePct: 10 })
  assert.equal(relaxed.status, 'consistent')
  assert.throws(() => computeCalibration(image, pairs, { tolerancePct: 50 }), /tolerance_pct/)
})

test('measurement bounds follow closeup-grid source pixels and reject out-of-bounds points', () => {
  const closeupGrid = resolveMeasureImage(process.cwd(), reference, 'image-01-detail-01-grid')
  const ok = computeCalibration(closeupGrid, [{ p1: [900, 100], p2: [1300, 100], mm: 200 }], { plane: 'front panel' })
  assert.equal(ok.pxPerMm, 2)
  assert.equal(ok.confidence, 'measured')
  assert.throws(() => computeCalibration(closeupGrid, [{ p1: [700, 100], p2: [1300, 100], mm: 300 }]), /outside the pixel bounds/)
  const closeup = resolveMeasureImage(process.cwd(), reference, 'image-01-detail-01')
  assert.throws(() => computeCalibration(closeup, [{ p1: [0, 0], p2: [900, 0], mm: 450 }]), /outside the pixel bounds/)
})

test('computeMeasurements converts pixels to mm/m and carries calibration confidence', () => {
  const image = resolveMeasureImage(process.cwd(), reference, 'image-01')
  const calibration = computeCalibration(image, [{ p1: [100, 100], p2: [500, 100], mm: 200 }], { plane: 'base' })
  const result = computeMeasurements(image, calibration, [
    { label: 'width', p1: [100, 100], p2: [500, 100] },
    { label: 'diagonal', p1: [0, 0], p2: [300, 400] },
  ])
  assert.equal(result.measurements.length, 2)
  assert.equal(result.measurements[0].mm, 200)
  assert.equal(result.measurements[0].m, 0.2)
  assert.equal(result.measurements[0].confidence, 'measured')
  assert.equal(result.measurements[0].plane, 'base')
  assert.equal(result.measurements[1].mm, 250)
  assert.deepEqual(result.warnings, [])
  assert.throws(() => computeMeasurements(image, calibration, [{ p1: [0, 0], p2: [1700, 0] }]), /outside the pixel bounds/)
  assert.throws(() => computeMeasurements(image, calibration, []), /needs pairs/)
})

test('calibrateAction and measureAction persist records and return ready-to-paste evidence', async () => {
  const dir = await makeProject()
  const calibration = await calibrateAction({
    rawProjectDir: dir, image: 'image-01', known: [
      { label: 'base diameter', p1: [100, 100], p2: [500, 100], mm: 200 },
      { label: 'base depth', p1: [100, 100], p2: [100, 500], mm: 200 },
    ], plane: 'base', notes: 'known from the brief',
  })
  assert.equal(calibration.ok, true)
  assert.equal(calibration.action, 'calibrate')
  assert.equal(calibration.calibration.id, 'cal-01')
  assert.equal(calibration.calibration.pxPerMm, 2)
  assert.equal(calibration.calibration.status, 'consistent')
  assert.equal(calibration.calibration.confidence, 'measured')
  assert.equal(calibration.planEvidence[0].id, 'cal-01')
  assert.equal(calibration.planEvidence[0].source, 'image-01')
  assert.match(calibration.planEvidence[0].observation, /2 px\/mm/)
  const storedCal = JSON.parse(await readFile(path.join(dir, 'references', 'calibrations.json'), 'utf8'))
  assert.equal(storedCal.schemaVersion, MEASURE_SCHEMA_VERSION)
  assert.equal(storedCal.calibrations.length, 1)
  assert.equal(storedCal.calibrations[0].notes, 'known from the brief')

  const measured = await measureAction({
    rawProjectDir: dir, calibration: 'cal-01', pairs: [
      { label: 'body width', p1: [200, 200], p2: [600, 200] },
      { label: 'height', p1: [0, 0], p2: [0, 400] },
    ],
  })
  assert.equal(measured.ok, true)
  assert.equal(measured.action, 'measure')
  assert.equal(measured.measurements.length, 2)
  assert.equal(measured.measurements[0].id, 'meas-01')
  assert.equal(measured.measurements[0].mm, 200)
  assert.equal(measured.measurements[1].id, 'meas-02')
  assert.equal(measured.measurements[1].mm, 200)
  assert.equal(measured.measurements[0].confidence, 'measured')
  assert.equal(measured.planEvidence.length, 2)
  assert.equal(measured.planEvidence[1].id, 'meas-02')
  assert.equal(measured.planEvidence[0].source, 'image-01')
  assert.match(measured.planEvidence[0].observation, /200 mm/)
  const storedMeas = JSON.parse(await readFile(path.join(dir, 'references', 'measurements.json'), 'utf8'))
  assert.equal(storedMeas.schemaVersion, MEASURE_SCHEMA_VERSION)
  assert.equal(storedMeas.measurements.length, 2)
  assert.equal(storedMeas.measurements[0].calibrationId, 'cal-01')

  const second = await calibrateAction({ rawProjectDir: dir, image: 'image-01', p1: [0, 0], p2: [100, 0], knownMm: 50 })
  assert.equal(second.calibration.id, 'cal-02')
  assert.equal(second.calibration.confidence, 'estimated')
  const storedAfter = JSON.parse(await readFile(path.join(dir, 'references', 'calibrations.json'), 'utf8'))
  assert.equal(storedAfter.calibrations.length, 2)

  await assert.rejects(() => measureAction({ rawProjectDir: dir, calibration: 'cal-99', pairs: [{ p1: [0, 0], p2: [10, 0] }] }), /Available: cal-01, cal-02/)
  await assert.rejects(() => measureAction({ rawProjectDir: dir, pairs: [{ p1: [0, 0], p2: [10, 0] }] }), /needs calibration/)
  await assert.rejects(() => calibrateAction({ rawProjectDir: dir, image: 'image-01', p1: [0, 0], p2: [10, 0] }), /needs a known length/)
})

test('path-based calibration requires dimensions and remains measurable', async () => {
  const dir = await makeProject()
  await writeFile(path.join(dir, 'references', 'custom.png'), 'fixture')
  await assert.rejects(() => calibrateAction({ rawProjectDir: dir, image: 'references/custom.png', p1: [0, 0], p2: [100, 0], knownMm: 100 }), /image_width and image_height/)
  const result = await calibrateAction({ rawProjectDir: dir, image: 'references/custom.png', p1: [0, 0], p2: [100, 0], knownMm: 100, plane: 'front', imageWidth: 640, imageHeight: 480 })
  assert.equal(result.calibration.imagePath, 'references/custom.png')
  assert.equal(result.calibration.referenceId, null)
  assert.equal(result.calibration.width, 640)
  assert.equal(result.planEvidence[0].source, 'references/custom.png')
  const measured = await measureAction({ rawProjectDir: dir, calibration: 'cal-01', pairs: [{ label: 'diagonal', p1: [0, 0], p2: [300, 400] }] })
  assert.equal(measured.measurements[0].mm, 500)
  await assert.rejects(() => measureAction({ rawProjectDir: dir, calibration: 'cal-01', pairs: [{ p1: [0, 0], p2: [700, 0] }] }), /outside the pixel bounds/)
})
