import test from 'node:test'
import assert from 'node:assert/strict'
import { checkBuiltDimensions, checkDimensions, DIMENSION_AXES } from '../../src/dimensions.js'

const evidence = [{ id: 'e1', source: 'image-01', observation: 'measured on the front elevation', confidence: 'measured' }]

function makePlan(parts) {
  return {
    title: 'Dimension fixture',
    summary: 'Calibrated and built dimension checks.',
    scale: { status: 'known', basis: '120 mm calibration square', unit: 'm' },
    evidence,
    parts,
  }
}

function measuredPart(id, dimensions_m, extra = {}) {
  return {
    id,
    name: id,
    confidence: 'measured',
    evidence: ['e1'],
    ...(dimensions_m === undefined ? {} : { dimensions_m }),
    ...extra,
  }
}

function m(part, dimension, mm, extra = {}) {
  const { id, ...rest } = extra
  return {
    id: id ?? `m-${part}-${dimension}-${mm}`,
    part,
    dimension,
    mm,
    confidence: 'measured',
    plane: 'front',
    calibrationId: 'cal-01',
    ...rest,
  }
}

function failureMatches(result, pattern) {
  assert.ok(result.failures.some((failure) => pattern.test(failure)), `expected ${pattern} in ${JSON.stringify(result.failures)}`)
}

test('checkDimensions passes when every required axis has a calibrated measured value at the target', () => {
  const plan = makePlan([measuredPart('base', [0.1, 0.2, 0.3], { objects: ['Base'] })])
  const measurements = { measurements: [m('base', 'x', 100), m('base', 'y', 200), m('base', 'z', 300)] }
  const result = checkDimensions({ plan, measurements })
  assert.equal(result.ok, true, result.failures.join('; '))
  assert.deepEqual(result.failures, [])
  assert.deepEqual(result.warnings, [])
  assert.equal(result.toleranceMm, 2)
  assert.deepEqual(result.requiredParts, ['base'])
  assert.match(result.note, /2D per image plane/)
  assert.deepEqual(DIMENSION_AXES, ['x', 'y', 'z'])
  assert.equal(result.parts.length, 1)
  const part = result.parts[0]
  assert.equal(part.id, 'base')
  assert.deepEqual(part.objects, ['Base'])
  assert.equal(part.pass, true)
  for (const [index, axis] of DIMENSION_AXES.entries()) {
    const target = [100, 200, 300][index]
    assert.deepEqual(part.dimensions[axis], {
      pass: true,
      targetMm: target,
      valuesMm: [target],
      measuredCount: 1,
      estimatedCount: 0,
      spreadMm: 0,
      maxDeviationMm: 0,
      calibrationIds: ['cal-01'],
      planes: ['front'],
      measurementIds: [`m-base-${axis}-${target}`],
      failures: [],
    })
  }
  assert.deepEqual(result.coverage, { requiredParts: 1, axesRequired: 3, axesWithMeasuredValue: 3, axesPassed: 3 })
  assert.equal(checkDimensions({ plan, measurements: measurements.measurements }).ok, true, 'a raw measurement array is also accepted')
  const withoutObjects = checkDimensions({ plan: makePlan([measuredPart('base', [0.1, 0.2, 0.3])]), measurements: measurements.measurements })
  assert.deepEqual(withoutObjects.parts[0].objects, ['base'], 'objects fall back to [part.id]')
  const untagged = checkDimensions({ plan, measurements: [...measurements.measurements, { id: 'untagged', label: 'ignored', mm: 999 }] })
  assert.equal(untagged.ok, true, 'records without a part/dimension tag are ignored')
})

test('checkDimensions reports deviation above tolerance and accepts the exact boundary', () => {
  const plan = makePlan([measuredPart('base', [0.1, 0.1, 0.1])])
  const measurements = [m('base', 'x', 103), m('base', 'y', 102), m('base', 'z', 100)]
  const result = checkDimensions({ plan, measurements })
  assert.equal(result.ok, false)
  const part = result.parts[0]
  assert.equal(part.pass, false)
  assert.equal(part.dimensions.x.pass, false)
  assert.equal(part.dimensions.x.maxDeviationMm, 3)
  assert.equal(part.dimensions.y.pass, true, 'a deviation of exactly the 2 mm tolerance passes')
  assert.equal(part.dimensions.y.maxDeviationMm, 2)
  assert.equal(part.dimensions.z.pass, true)
  assert.equal(part.dimensions.x.spreadMm, 0)
  failureMatches(result, /x: max deviation 3 mm exceeds tolerance 2 mm/)
  assert.equal(result.failures.length, 1)
  assert.deepEqual(result.coverage, { requiredParts: 1, axesRequired: 3, axesWithMeasuredValue: 3, axesPassed: 2 })
  assert.equal(checkDimensions({ plan, measurements, toleranceMm: 3 }).ok, true, '3 mm deviation is allowed at tolerance 3 mm')
  assert.equal(checkDimensions({ plan, measurements, toleranceMm: 5 }).ok, true)
})

test('checkDimensions rejects invalid toleranceMm and falls back to 2 mm', () => {
  const plan = makePlan([measuredPart('base', [0.1, 0.1, 0.1])])
  const measurements = [m('base', 'x', 100), m('base', 'y', 100), m('base', 'z', 100)]
  for (const toleranceMm of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '2']) {
    const result = checkDimensions({ plan, measurements, toleranceMm })
    assert.equal(result.ok, false)
    assert.equal(result.toleranceMm, 2)
    failureMatches(result, /toleranceMm must be a positive finite number/)
    assert.deepEqual(result.coverage, { requiredParts: 1, axesRequired: 3, axesWithMeasuredValue: 3, axesPassed: 3 })
  }
})

test('checkDimensions flags cross-view spread over tolerance even when each value is near the target', () => {
  const plan = makePlan([measuredPart('base', [0.1015, 0.1, 0.1])])
  const measurements = [
    m('base', 'x', 100, { id: 'front-x', plane: 'front' }),
    m('base', 'x', 103, { id: 'back-x', plane: 'back' }),
    m('base', 'y', 100),
    m('base', 'z', 100),
  ]
  const result = checkDimensions({ plan, measurements })
  assert.equal(result.ok, false)
  const x = result.parts[0].dimensions.x
  assert.equal(x.pass, false)
  assert.equal(x.maxDeviationMm, 1.5)
  assert.equal(x.spreadMm, 3)
  assert.equal(x.measuredCount, 2)
  assert.deepEqual(x.valuesMm, [100, 103])
  assert.deepEqual(x.planes, ['front', 'back'])
  assert.deepEqual(x.measurementIds, ['front-x', 'back-x'])
  failureMatches(result, /x: cross-view spread 3 mm exceeds tolerance 2 mm/)
  assert.equal(result.failures.length, 1)
  assert.deepEqual(result.coverage, { requiredParts: 1, axesRequired: 3, axesWithMeasuredValue: 3, axesPassed: 2 })
  assert.equal(checkDimensions({ plan, measurements, toleranceMm: 3 }).ok, true, 'a spread equal to tolerance passes')
  const estimatedSpread = checkDimensions({
    plan: makePlan([measuredPart('base', [0.1, 0.1, 0.1])]),
    measurements: [
      m('base', 'x', 100, { id: 'measured-x', plane: 'front' }),
      m('base', 'x', 104, { id: 'estimated-x', confidence: 'estimated', plane: 'front' }),
      m('base', 'y', 100),
      m('base', 'z', 100),
    ],
  })
  assert.equal(estimatedSpread.ok, false)
  const estX = estimatedSpread.parts[0].dimensions.x
  assert.equal(estX.measuredCount, 1)
  assert.equal(estX.estimatedCount, 1)
  assert.equal(estX.maxDeviationMm, 0)
  assert.equal(estX.spreadMm, 4)
  failureMatches(estimatedSpread, /x: cross-view spread 4 mm exceeds tolerance 2 mm/)
})

test('checkDimensions requires measured confidence plus a declared calibration plane for every axis', () => {
  const plan = makePlan([measuredPart('base', [0.1, 0.1, 0.1])])
  const result = checkDimensions({
    plan,
    measurements: [
      m('base', 'x', 100, { id: 'estimated-x', confidence: 'estimated', plane: 'front' }),
      m('base', 'y', 100, { id: 'no-plane-y', confidence: 'measured', plane: undefined }),
      m('base', 'z', 100, { id: 'blank-plane-z', confidence: 'measured', plane: '   ' }),
    ],
    requiredParts: ['base'],
  })
  assert.equal(result.ok, false)
  const part = result.parts[0]
  for (const axis of DIMENSION_AXES) {
    assert.equal(part.dimensions[axis].pass, false)
    assert.equal(part.dimensions[axis].measuredCount, 0)
    assert.equal(part.dimensions[axis].estimatedCount, 1)
    assert.ok(part.dimensions[axis].failures.some((failure) => /at least one measured-basis value with a declared calibration plane is required; estimated values are only auxiliary/.test(failure)))
  }
  assert.deepEqual(part.dimensions.x.planes, ['front'])
  assert.deepEqual(part.dimensions.y.planes, [])
  assert.deepEqual(part.dimensions.z.planes, [])
  assert.equal(result.failures.filter((failure) => /at least one measured-basis value/.test(failure)).length, 3)
  assert.deepEqual(result.coverage, { requiredParts: 1, axesRequired: 3, axesWithMeasuredValue: 0, axesPassed: 0 })
  const withAuxiliary = checkDimensions({
    plan,
    measurements: [
      m('base', 'x', 100, { id: 'measured-x', plane: 'front' }),
      m('base', 'x', 100, { id: 'auxiliary-x', confidence: 'estimated', plane: 'front' }),
      m('base', 'y', 100),
      m('base', 'z', 100),
    ],
  })
  assert.equal(withAuxiliary.ok, true, 'estimated values are allowed as auxiliary when a measured-basis value exists')
  assert.equal(withAuxiliary.parts[0].dimensions.x.measuredCount, 1)
  assert.equal(withAuxiliary.parts[0].dimensions.x.estimatedCount, 1)
})

test('checkDimensions rejects unknown parts/dimensions, malformed records and duplicate measurement ids', () => {
  const plan = makePlan([measuredPart('base', [0.1, 0.1, 0.1])])
  const records = [
    m('base', 'x', 100),
    m('base', 'y', 100),
    m('base', 'z', 100),
    'not-an-object',
    { id: 'half', part: 'base', mm: 100, confidence: 'measured', plane: 'front' },
    { id: 'ghost', part: 'ghost', dimension: 'x', mm: 100, confidence: 'measured', plane: 'front' },
    { id: 'bad-dim', part: 'base', dimension: 'w', mm: 100, confidence: 'measured', plane: 'front' },
    { id: 'blank-part', part: '  ', dimension: 'x', mm: 100, confidence: 'measured', plane: 'front' },
    { id: 'bad-mm', part: 'base', dimension: 'x', mm: '100', confidence: 'measured', plane: 'front' },
    m('base', 'x', 100, { id: 'dup' }),
    m('base', 'x', 100, { id: 'dup' }),
    { id: 'untagged', mm: 999 },
  ]
  const result = checkDimensions({ plan, measurements: records })
  assert.equal(result.ok, false)
  failureMatches(result, /measurements contains a non-object record/)
  failureMatches(result, /half: both part and dimension are required on a tagged measurement/)
  failureMatches(result, /ghost: references unknown plan part "ghost"/)
  failureMatches(result, /bad-dim: dimension must be x, y, or z/)
  failureMatches(result, /blank-part: part must be a non-empty plan part id/)
  failureMatches(result, /bad-mm: mm must be a finite number/)
  failureMatches(result, /dup: duplicate measurement id/)
  assert.equal(result.failures.some((failure) => /untagged/.test(failure)), false)
  assert.equal(result.parts[0].dimensions.x.pass, true, 'duplicate ids are a global record failure, not a size failure')
})

test('checkDimensions reports missing measurements, missing plan dimensions_m and unknown required parts', () => {
  const partial = checkDimensions({
    plan: makePlan([measuredPart('base', [0.1, 0.2, 0.3])]),
    measurements: [m('base', 'x', 100), m('base', 'y', 200)],
  })
  assert.equal(partial.ok, false)
  const z = partial.parts[0].dimensions.z
  assert.equal(z.pass, false)
  assert.equal(z.targetMm, 300)
  assert.deepEqual(z.valuesMm, [])
  assert.equal(z.measuredCount, 0)
  assert.equal(z.spreadMm, null)
  assert.equal(z.maxDeviationMm, null)
  failureMatches(partial, /z: no calibrated measurement is recorded/)
  assert.deepEqual(partial.coverage, { requiredParts: 1, axesRequired: 3, axesWithMeasuredValue: 2, axesPassed: 2 })
  const bare = checkDimensions({
    plan: makePlan([{ id: 'body', name: 'Body', confidence: 'measured', evidence: ['e1'] }]),
    measurements: { measurements: [] },
  })
  assert.equal(bare.ok, false)
  failureMatches(bare, /required part "body" has no valid dimensions_m \[x,y,z\]/)
  failureMatches(bare, /required plan dimension is missing/)
  failureMatches(bare, /no calibrated measurement is recorded/)
  assert.equal(bare.parts[0].pass, false)
  assert.equal(bare.parts[0].dimensions.x.targetMm, null)
  assert.deepEqual(bare.coverage, { requiredParts: 1, axesRequired: 3, axesWithMeasuredValue: 0, axesPassed: 0 })
  const zeroDimension = checkDimensions({
    plan: makePlan([measuredPart('base', [0.1, 0, 0.3])]),
    measurements: [m('base', 'x', 100), m('base', 'y', 0), m('base', 'z', 300)],
  })
  assert.equal(zeroDimension.ok, false)
  failureMatches(zeroDimension, /required part "base" has no valid dimensions_m \[x,y,z\]/)
  const ghost = checkDimensions({
    plan: makePlan([measuredPart('base', [0.1, 0.1, 0.1])]),
    measurements: [],
    requiredParts: ['ghost'],
  })
  assert.equal(ghost.ok, false)
  failureMatches(ghost, /required part "ghost" is missing from the plan/)
  assert.deepEqual(ghost.parts, [{ id: 'ghost', objects: ['ghost'], dimensions: {}, pass: false, failures: ['required part "ghost" is missing from the plan'] }])
  assert.deepEqual(ghost.coverage, { requiredParts: 1, axesRequired: 0, axesWithMeasuredValue: 0, axesPassed: 0 })
})

test('checkDimensions groups values per part and axis and deduplicates requiredParts', () => {
  const plan = makePlan([
    measuredPart('base', [0.1, 0.2, 0.3], { objects: ['BaseA', 'BaseB'] }),
    measuredPart('lid', [0.05, 0.2, 0.1], { objects: ['Lid'] }),
  ])
  const measurements = [
    m('base', 'x', 100),
    m('base', 'y', 200),
    m('base', 'z', 300),
    m('lid', 'x', 50),
    m('lid', 'y', 200),
    m('lid', 'z', 130),
  ]
  const result = checkDimensions({ plan, measurements, requiredParts: ['base', 'lid', ' base '] })
  assert.equal(result.ok, false)
  assert.deepEqual(result.requiredParts, ['base', 'lid'])
  assert.deepEqual(result.failures, ['part lid: z: max deviation 30 mm exceeds tolerance 2 mm'])
  assert.equal(result.parts.length, 2)
  const base = result.parts[0]
  const lid = result.parts[1]
  assert.deepEqual(base.objects, ['BaseA', 'BaseB'])
  assert.equal(base.pass, true)
  assert.equal(lid.pass, false)
  assert.deepEqual(lid.objects, ['Lid'])
  assert.equal(lid.dimensions.x.targetMm, 50)
  assert.equal(lid.dimensions.x.pass, true)
  assert.equal(lid.dimensions.z.pass, false)
  assert.equal(lid.dimensions.z.maxDeviationMm, 30)
  assert.deepEqual(result.coverage, { requiredParts: 2, axesRequired: 6, axesWithMeasuredValue: 6, axesPassed: 5 })
  const defaultsOnlyMeasured = checkDimensions({
    plan: makePlan([measuredPart('base', [0.1, 0.1, 0.1]), { id: 'arm', name: 'Arm', confidence: 'estimated', evidence: ['e1'], dimensions_m: [0.1, 0.1, 0.1] }]),
    measurements: [m('base', 'x', 100), m('base', 'y', 100), m('base', 'z', 100)],
  })
  assert.equal(defaultsOnlyMeasured.ok, true)
  assert.deepEqual(defaultsOnlyMeasured.requiredParts, ['base'])
  const noMeasuredParts = checkDimensions({
    plan: makePlan([{ id: 'arm', name: 'Arm', confidence: 'estimated', evidence: ['e1'], dimensions_m: [0.1, 0.1, 0.1] }]),
    measurements: [],
  })
  assert.equal(noMeasuredParts.ok, true)
  assert.deepEqual(noMeasuredParts.requiredParts, [])
  assert.deepEqual(noMeasuredParts.coverage, { requiredParts: 0, axesRequired: 0, axesWithMeasuredValue: 0, axesPassed: 0 })
})

function builtPlan(partExtra = {}) {
  return makePlan([measuredPart('base', [0.1, 0.2, 0.3], { objects: ['Base'], ...partExtra })])
}

function item(name, min, max) {
  return { name, min, max }
}

function receiptFor(items, options = {}) {
  const { units = { mm_per_unit: 1000 }, ...rest } = options
  return {
    executed: true,
    outcome: 'pass',
    execution: 'completed',
    scene: { unchanged: true },
    result: { ok: true, units, items },
    ...rest,
  }
}

test('checkBuiltDimensions unions object AABBs per part and scales by units.mm_per_unit', () => {
  const plan = builtPlan({ objects: ['BaseLower', 'BaseUpper'] })
  const receipt = receiptFor([
    item('BaseLower', [0, 0, 0], [0.1, 0.2, 0.15]),
    item('BaseUpper', [0, 0, 0.15], [0.1, 0.2, 0.3]),
  ])
  const result = checkBuiltDimensions({ plan, receipt })
  assert.equal(result.ok, true, result.failures.join('; '))
  assert.deepEqual(result.failures, [])
  assert.equal(result.warnings.length, 1)
  assert.match(result.warnings[0], /world-axis AABBs/i)
  assert.match(result.note, /world AABB/)
  assert.equal(result.toleranceMm, 2)
  assert.deepEqual(result.requiredParts, ['base'])
  assert.deepEqual(result.units, { mmPerUnit: 1000 })
  assert.deepEqual(result.coverage, { requiredParts: 1, axesRequired: 3, axesPassed: 3 })
  const part = result.parts[0]
  assert.deepEqual(part.objects, ['BaseLower', 'BaseUpper'])
  assert.equal(part.pass, true)
  for (const [axis, target, actual] of [['x', 100, 100], ['y', 200, 200], ['z', 300, 300]]) {
    assert.deepEqual(part.dimensions[axis], {
      pass: true,
      targetMm: target,
      actualMm: actual,
      deltaMm: 0,
      toleranceMm: 2,
      failures: [],
    })
  }
  const scaled = checkBuiltDimensions({
    plan: makePlan([measuredPart('base', [0.1, 0.2, 0.3], { objects: ['Base'] })]),
    receipt: receiptFor([item('Base', [0, 0, 0], [0.2, 0.4, 0.6])], { units: { mm_per_unit: 500 } }),
  })
  assert.equal(scaled.ok, true, 'mm_per_unit=500 maps 0.2/0.4/0.6 units to 100/200/300 mm')
  assert.deepEqual(scaled.units, { mmPerUnit: 500 })
  assert.equal(scaled.parts[0].dimensions.x.actualMm, 100)
})

test('checkBuiltDimensions reports size deviations above tolerance and respects custom tolerance', () => {
  const plan = makePlan([measuredPart('base', [0.1, 0.1, 0.1], { objects: ['Base'] })])
  const receipt = receiptFor([item('Base', [0, 0, 0], [0.103, 0.102, 0.097])])
  const result = checkBuiltDimensions({ plan, receipt })
  assert.equal(result.ok, false)
  assert.equal(result.warnings.length, 1)
  assert.deepEqual(result.failures, [
    'part base: x: built size 103 mm differs from plan 100 mm by 3 mm (tolerance 2 mm)',
    'part base: z: built size 97 mm differs from plan 100 mm by -3 mm (tolerance 2 mm)',
  ])
  const part = result.parts[0]
  assert.equal(part.pass, false)
  assert.deepEqual(part.dimensions.x, { pass: false, targetMm: 100, actualMm: 103, deltaMm: 3, toleranceMm: 2, failures: ['built size 103 mm differs from plan 100 mm by 3 mm (tolerance 2 mm)'] })
  assert.deepEqual(part.dimensions.y, { pass: true, targetMm: 100, actualMm: 102, deltaMm: 2, toleranceMm: 2, failures: [] })
  assert.deepEqual(part.dimensions.z, { pass: false, targetMm: 100, actualMm: 97, deltaMm: -3, toleranceMm: 2, failures: ['built size 97 mm differs from plan 100 mm by -3 mm (tolerance 2 mm)'] })
  assert.deepEqual(result.coverage, { requiredParts: 1, axesRequired: 3, axesPassed: 1 })
  assert.equal(checkBuiltDimensions({ plan, receipt, toleranceMm: 3 }).ok, true, '3 mm deviation is allowed at tolerance 3 mm')
  assert.equal(checkBuiltDimensions({ plan, receipt, toleranceMm: 5 }).ok, true)
  const invalidTolerance = checkBuiltDimensions({ plan, receipt, toleranceMm: 0 })
  assert.equal(invalidTolerance.ok, false)
  assert.equal(invalidTolerance.toleranceMm, 2)
  failureMatches(invalidTolerance, /builtDimensions: toleranceMm must be a positive finite number/)
})

test('checkBuiltDimensions merges multiple objects per part and filters by requiredParts', () => {
  const plan = makePlan([
    measuredPart('base', [0.1, 0.2, 0.3], { objects: ['BaseA', 'BaseB'] }),
    measuredPart('cap', [0.05, 0.2, 0.1], { objects: ['Cap'] }),
    { id: 'arm', name: 'Arm', confidence: 'estimated', evidence: ['e1'], dimensions_m: [0.1, 0.1, 0.1], objects: ['Arm'] },
  ])
  const items = [
    item('BaseA', [0, 0, 0], [0.1, 0.2, 0.1]),
    item('BaseB', [0, 0, 0.1], [0.1, 0.2, 0.3]),
    item('Cap', [0, 0, 0], [0.05, 0.2, 0.11]),
  ]
  const result = checkBuiltDimensions({ plan, receipt: receiptFor(items) })
  assert.equal(result.ok, false)
  assert.deepEqual(result.requiredParts, ['base', 'cap'], 'estimated parts are not required by default')
  assert.deepEqual(result.failures, ['part cap: z: built size 110 mm differs from plan 100 mm by 10 mm (tolerance 2 mm)'])
  const base = result.parts[0]
  const cap = result.parts[1]
  assert.equal(base.pass, true)
  assert.deepEqual(base.objects, ['BaseA', 'BaseB'])
  assert.equal(base.dimensions.z.actualMm, 300)
  assert.equal(cap.pass, false)
  assert.equal(cap.dimensions.z.actualMm, 110)
  assert.equal(cap.dimensions.x.pass, true)
  assert.deepEqual(result.coverage, { requiredParts: 2, axesRequired: 6, axesPassed: 5 })
  const baseOnly = checkBuiltDimensions({ plan, receipt: receiptFor(items), requiredParts: ['base'] })
  assert.equal(baseOnly.ok, true, 'a failing non-required part is not checked')
  assert.deepEqual(baseOnly.coverage, { requiredParts: 1, axesRequired: 3, axesPassed: 3 })
})

test('checkBuiltDimensions reports missing objects, fallback mapping, empty mappings and invalid bounds', () => {
  const missingObject = checkBuiltDimensions({
    plan: builtPlan({ objects: ['Base', 'Ghost'] }),
    receipt: receiptFor([item('Base', [0, 0, 0], [0.1, 0.2, 0.3])]),
  })
  assert.equal(missingObject.ok, false)
  failureMatches(missingObject, /object\(s\) missing from the engine measurement: Ghost/)
  assert.deepEqual(missingObject.parts[0].objects, ['Base', 'Ghost'])
  assert.equal(missingObject.parts[0].pass, false)
  assert.equal(missingObject.parts[0].dimensions.x.actualMm, null)
  assert.ok(missingObject.parts[0].dimensions.x.failures.includes('built size is unavailable'))
  assert.deepEqual(missingObject.coverage, { requiredParts: 1, axesRequired: 3, axesPassed: 0 })
  const noObjects = makePlan([measuredPart('base', [0.1, 0.2, 0.3])])
  const fallback = checkBuiltDimensions({ plan: noObjects, receipt: receiptFor([item('base', [0, 0, 0], [0.1, 0.2, 0.3])]) })
  assert.equal(fallback.ok, true, 'a part without objects falls back to [part.id]')
  assert.deepEqual(fallback.parts[0].objects, ['base'])
  const wrongFallback = checkBuiltDimensions({ plan: noObjects, receipt: receiptFor([item('Base', [0, 0, 0], [0.1, 0.2, 0.3])]) })
  assert.equal(wrongFallback.ok, false)
  failureMatches(wrongFallback, /object\(s\) missing from the engine measurement: base/)
  const emptyMapping = checkBuiltDimensions({ plan: builtPlan({ objects: [] }), receipt: receiptFor([]) })
  assert.equal(emptyMapping.ok, false)
  failureMatches(emptyMapping, /no Blender object is mapped to this part/)
  assert.deepEqual(emptyMapping.parts[0].objects, [])
  const badBounds = checkBuiltDimensions({
    plan: builtPlan({ objects: ['Base'] }),
    receipt: receiptFor([item('Base', [0, 0, 0], [0.1, 0.2])]),
  })
  assert.equal(badBounds.ok, false)
  failureMatches(badBounds, /engine measurement item "Base" has no finite min\/max bounds/)
  assert.equal(badBounds.parts[0].dimensions.z.actualMm, null)
  assert.deepEqual(badBounds.coverage, { requiredParts: 1, axesRequired: 3, axesPassed: 0 })
})

test('checkBuiltDimensions rejects missing or wrong units and size mismatches from wrong scaling', () => {
  const plan = makePlan([measuredPart('base', [0.1, 0.2, 0.3], { objects: ['Base'] })])
  const validItems = [item('Base', [0, 0, 0], [0.1, 0.2, 0.3])]
  for (const units of [{}, { mm_per_unit: 0 }, { mm_per_unit: -1 }, { mm_per_unit: 'abc' }]) {
    const result = checkBuiltDimensions({ plan, receipt: receiptFor(validItems, { units }) })
    assert.equal(result.ok, false)
    assert.ok(result.units === null || result.units.mmPerUnit <= 0, 'invalid units are never reported as a positive scale')
    failureMatches(result, /builtDimensions: the engine measurement receipt has no valid units\.mm_per_unit/)
  }
  const wrongScale = checkBuiltDimensions({
    plan: makePlan([measuredPart('base', [0.1, 0.1, 0.1], { objects: ['Base'] })]),
    receipt: receiptFor([item('Base', [0, 0, 0], [0.1, 0.1, 0.1])], { units: { mm_per_unit: 1 } }),
  })
  assert.equal(wrongScale.ok, false)
  assert.deepEqual(wrongScale.units, { mmPerUnit: 1 })
  failureMatches(wrongScale, /built size 0\.1 mm differs from plan 100 mm by -99\.9 mm/)
  assert.deepEqual(wrongScale.coverage, { requiredParts: 1, axesRequired: 3, axesPassed: 0 })
})

test('checkBuiltDimensions rejects receipts that did not execute cleanly or lack a result', () => {
  const plan = makePlan([measuredPart('base', [0.1, 0.1, 0.1], { objects: ['Base'] })])
  const items = [item('Base', [0, 0, 0], [0.1, 0.1, 0.1])]
  const badFlags = checkBuiltDimensions({
    plan,
    receipt: {
      executed: false,
      outcome: 'fail',
      execution: 'failed',
      scene: { unchanged: false },
      result: { ok: false, units: { mm_per_unit: 1000 }, items },
    },
  })
  assert.equal(badFlags.ok, false)
  failureMatches(badFlags, /the engine measurement did not execute/)
  failureMatches(badFlags, /outcome is not pass/)
  failureMatches(badFlags, /execution is not completed/)
  failureMatches(badFlags, /scene\.blend changed while the engine measured it/)
  failureMatches(badFlags, /audit_measure returned ok=false/)
  const missing = checkBuiltDimensions({ plan })
  assert.equal(missing.ok, false)
  failureMatches(missing, /the engine measurement receipt is missing/)
  failureMatches(missing, /has no result object/)
  failureMatches(missing, /no valid units\.mm_per_unit/)
  const empty = checkBuiltDimensions({ plan, receipt: {} })
  assert.equal(empty.ok, false)
  failureMatches(empty, /the engine measurement did not execute/)
  failureMatches(empty, /has no result object/)
  assert.equal(empty.units, null)
})

test('checkBuiltDimensions reports missing plan dimensions and unknown required parts', () => {
  const noDimensions = makePlan([{ id: 'base', name: 'Base', confidence: 'measured', evidence: ['e1'], objects: ['Base'] }])
  const bare = checkBuiltDimensions({ plan: noDimensions, receipt: receiptFor([item('Base', [0, 0, 0], [0.1, 0.2, 0.3])]) })
  assert.equal(bare.ok, false)
  failureMatches(bare, /required plan dimension dimensions_m \[x,y,z\] is missing or invalid/)
  assert.deepEqual(bare.parts[0].dimensions, {})
  assert.equal(bare.parts[0].pass, false)
  assert.deepEqual(bare.coverage, { requiredParts: 1, axesRequired: 0, axesPassed: 0 })
  const ghost = checkBuiltDimensions({
    plan: builtPlan(),
    receipt: receiptFor([item('Base', [0, 0, 0], [0.1, 0.2, 0.3])]),
    requiredParts: ['ghost'],
  })
  assert.equal(ghost.ok, false)
  failureMatches(ghost, /required part is missing from the plan/)
  failureMatches(ghost, /object\(s\) missing from the engine measurement: ghost/)
  assert.deepEqual(ghost.parts, [{ id: 'ghost', objects: ['ghost'], dimensions: {}, pass: false, failures: ['required part is missing from the plan', 'object(s) missing from the engine measurement: ghost'] }])
  assert.deepEqual(ghost.coverage, { requiredParts: 1, axesRequired: 0, axesPassed: 0 })
})
