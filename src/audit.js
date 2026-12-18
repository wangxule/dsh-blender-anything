/** Weak plan-to-build-bounds reconciliation for the status report. */
import { isRecord } from './util.js'

function finiteVec3(value) {
  return Array.isArray(value) && value.length === 3 && value.every((number) => typeof number === 'number' && Number.isFinite(number))
}

function positiveVec3(value) {
  return finiteVec3(value) && value.every((number) => number > 0)
}

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000
}

/**
 * Compare declared plan dimensions and the build's world-space bounds.
 *
 * This is deliberately a weak, advisory check. It assumes position_m is a part
 * centre, ignores rotation and only builds an envelope when every part has both
 * dimensions_m and position_m. A `partial` result is common and never a failure.
 *
 * @param {unknown} plan Saved plan object.
 * @param {unknown} bounds `stats.bounds` from a successful build.
 * @returns {object} Reconciliation fields including level: unavailable | partial | consistent | check.
 */
export function reconcilePlanBounds(plan, bounds) {
  const parts = Array.isArray(plan?.parts) ? plan.parts : []
  const sized = parts.filter((part) => isRecord(part) && positiveVec3(part.dimensions_m))
  const positioned = sized.filter((part) => finiteVec3(part.position_m))
  const actual = isRecord(bounds) && positiveVec3(bounds.size) ? bounds.size.map(Number) : null
  const base = {
    weak: true,
    boundary: 'plan-dimensions-vs-build-bounds',
    partsTotal: parts.length,
    partsWithDimensions: sized.length,
    partsWithPosition: positioned.length,
    actualBoundsSize: actual ? actual.map(round3) : null,
    note: 'Weak advisory check only: dimensions_m is treated as an axis-aligned box size, position_m as the part centre, rotations are ignored, and parts without dimensions or positions make the envelope incomplete. It does not prove the geometry matches the plan.',
  }
  if (!actual) return { ...base, available: false, level: 'unavailable', reason: 'No successful build bounds are available.' }
  if (sized.length === 0) return { ...base, available: false, level: 'unavailable', reason: 'No plan part has dimensions_m; add dimensions to enable a bounds check.' }
  let largest = sized[0]
  let declaredMax = 0
  for (const part of sized) {
    const size = Math.max(...part.dimensions_m)
    if (size > declaredMax) { declaredMax = size; largest = part }
  }
  const actualMax = Math.max(...actual)
  const result = {
    ...base,
    available: true,
    declaredMaxDimensionM: round3(declaredMax),
    declaredMaxPart: { id: largest.id, name: largest.name, dimensions_m: largest.dimensions_m.map(round3) },
    actualMaxDimensionM: round3(actualMax),
    maxDimensionRatio: round3(actualMax / declaredMax),
  }
  if (positioned.length === 0) {
    return { ...result, level: 'partial', reason: 'No plan part has both dimensions_m and position_m; add centre positions to enable an envelope comparison.' }
  }
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const part of positioned) {
    for (let axis = 0; axis < 3; axis += 1) {
      const half = part.dimensions_m[axis] / 2
      min[axis] = Math.min(min[axis], part.position_m[axis] - half)
      max[axis] = Math.max(max[axis], part.position_m[axis] + half)
    }
  }
  const envelopeSize = max.map((value, axis) => value - min[axis])
  if (!envelopeSize.every((value) => Number.isFinite(value) && value > 0)) {
    return { ...result, level: 'partial', reason: 'The declared envelope has a zero or non-finite axis; cannot compare it to build bounds.' }
  }
  const perAxisRatio = actual.map((value, axis) => round3(value / envelopeSize[axis]))
  const complete = positioned.length === parts.length && positioned.length > 0
  const within = perAxisRatio.every((ratio) => ratio >= 0.67 && ratio <= 1.5)
  const summary = {
    ...result,
    declaredEnvelope: { min: min.map(round3), max: max.map(round3), size: envelopeSize.map(round3) },
    envelopeRatio: round3(actualMax / Math.max(...envelopeSize)),
    perAxisRatio,
    complete,
    level: complete ? (within ? 'consistent' : 'check') : 'partial',
  }
  if (!complete) {
    return { ...summary, reason: `Only ${positioned.length} of ${parts.length} plan parts have both dimensions_m and position_m; the envelope comparison is partial.` }
  }
  if (!within) {
    return { ...summary, warnings: [`Plan/bounds check: declared envelope is ${envelopeSize.map((value) => value.toFixed(3)).join(' × ')} m, but build bounds are ${actual.map((value) => value.toFixed(3)).join(' × ')} m (per-axis ratio ${perAxisRatio.join(' / ')}). Check whether omitted rotation or a wrong dimension explains the gap.`] }
  }
  return { ...summary, warnings: [] }
}
