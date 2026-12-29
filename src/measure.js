/** Reference-plane calibration and metric measurement (2D ruler, not a camera solve). */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { ensureProjectDir, readReference } from './project.js'
import { isRecord, nowIso, readJsonFile, writeJsonFile, toPosixPath } from './util.js'

export const MEASURE_SCHEMA_VERSION = 1
export const MAX_KNOWN_PAIRS = 8
export const MAX_MEASURE_PAIRS = 16
export const DEFAULT_TOLERANCE_PCT = 2
export const MIN_TOLERANCE_PCT = 0.1
export const MAX_TOLERANCE_PCT = 10

const CAVEAT_PLANE = '2D image-plane scale only: valid for segments in the same plane/depth as the known length(s); it does not correct perspective depth or lens distortion.'
const CAVEAT_DECLARE_PLANE = 'No measurement plane was declared: state which face/plane the known length lies on and keep other measured segments coplanar before treating them as measured.'

function round(value, digits) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function fmt(value, digits = 3) {
  return Number(value).toFixed(digits).replace(/\.?0+$/, '')
}

function parseJsonMaybe(value, name) {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return undefined
  try { return JSON.parse(trimmed) } catch (error) { throw new Error(`${name} is not valid JSON: ${error.message}`) }
}

function cleanLabel(value, fallback) {
  if (typeof value !== 'string' || !value.trim()) return fallback
  return value.trim().slice(0, 80)
}

function relativeInside(projectDir, filePath) {
  const relative = path.relative(projectDir, filePath)
  if (relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative)) return toPosixPath(relative)
  return filePath
}

function imageLookup(projectDir, reference) {
  const lookup = new Map()
  if (!isRecord(reference)) return lookup
  const derived = isRecord(reference.derived) ? reference.derived : {}
  for (const source of Array.isArray(reference.sources) ? reference.sources : []) {
    if (!source?.id || !source?.path) continue
    const width = Number(source.width)
    const height = Number(source.height)
    if (source.type === 'image' && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      lookup.set(source.id, {
        token: source.id, kind: 'source', path: path.resolve(projectDir, source.path), width, height,
        coordinateSpace: 'image-pixels', bounds: [0, 0, width, height], referenceId: source.id,
      })
    }
  }
  for (const frame of Array.isArray(derived.frames) ? derived.frames : []) {
    if (!frame?.id || !frame?.path) continue
    const width = Number(frame.width)
    const height = Number(frame.height)
    if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
      lookup.set(frame.id, {
        token: frame.id, kind: 'frame', path: path.resolve(projectDir, frame.path), width, height,
        coordinateSpace: 'frame-pixels', bounds: [0, 0, width, height], referenceId: frame.id,
      })
    }
  }
  for (const closeup of Array.isArray(derived.closeups) ? derived.closeups : []) {
    if (!closeup?.id || !closeup?.path || !Array.isArray(closeup.box) || closeup.box.length !== 4) continue
    const [x0, y0, x1, y1] = closeup.box.map(Number)
    const width = x1 - x0
    const height = y1 - y0
    if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
      lookup.set(closeup.id, {
        token: closeup.id, kind: 'closeup', path: path.resolve(projectDir, closeup.path), width, height,
        coordinateSpace: 'closeup-pixels', bounds: [0, 0, width, height], referenceId: closeup.id,
      })
    }
  }
  const sourceById = new Map((Array.isArray(reference.sources) ? reference.sources : []).filter((s) => s?.id).map((s) => [s.id, s]))
  for (const grid of Array.isArray(derived.grids) ? derived.grids : []) {
    if (!grid?.id || !grid?.path) continue
    if (grid.coordinateSpace === 'source-pixels' && grid.sourceId) {
      const source = sourceById.get(grid.sourceId)
      const width = Number(source?.width)
      const height = Number(source?.height)
      if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) continue
      let bounds = [0, 0, width, height]
      if (Array.isArray(grid.box) && grid.box.length === 4) {
        const box = grid.box.map(Number)
        if (box.every(Number.isFinite) && box[2] > box[0] && box[3] > box[1]) bounds = box
      }
      lookup.set(grid.id, {
        token: grid.id, kind: 'grid', path: path.resolve(projectDir, grid.path), width, height,
        coordinateSpace: 'source-pixels', bounds, referenceId: grid.sourceId,
      })
      continue
    }
    const width = Number(grid.width)
    const height = Number(grid.height)
    if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
      lookup.set(grid.id, {
        token: grid.id, kind: 'grid', path: path.resolve(projectDir, grid.path), width, height,
        coordinateSpace: typeof grid.coordinateSpace === 'string' ? grid.coordinateSpace : 'grid-pixels',
        bounds: [0, 0, width, height], referenceId: grid.id,
      })
    }
  }
  return lookup
}

/** Resolve a reference id (source, frame, closeup, grid) or an image path to pixel space. */
export function resolveMeasureImage(projectDir, reference, token, options = {}) {
  if (typeof token !== 'string' || token.trim().length === 0) throw new Error('image must be a non-empty reference id or image path')
  const value = token.trim()
  const lookup = imageLookup(projectDir, reference)
  if (lookup.has(value)) return lookup.get(value)
  const candidate = path.isAbsolute(value) ? value : path.resolve(projectDir, value)
  if (existsSync(candidate)) {
    const width = Number(options.imageWidth ?? options.image_width)
    const height = Number(options.imageHeight ?? options.image_height)
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
      throw new Error(`Image path '${value}' is not in references/reference.json; pass image_width and image_height so pixel bounds can be checked.` )
    }
    return {
      token: value, kind: 'path', path: candidate, width, height,
      coordinateSpace: 'image-pixels', bounds: [0, 0, width, height], referenceId: null,
    }
  }
  const known = [...lookup.keys()].slice(0, 24).join(', ') || 'none (run blender_anything_ingest first)'
  throw new Error(`Unknown measurement image '${value}'. Use a reference id or an existing image path. Known ids: ${known}`)
}

function normalizePoint(raw, name) {
  let value = raw
  if (typeof value === 'string') { try { value = JSON.parse(value) } catch { /* handled below */ } }
  let x, y
  if (Array.isArray(value) && value.length === 2) [x, y] = value.map(Number)
  else if (isRecord(value) && ('x' in value) && ('y' in value)) { x = Number(value.x); y = Number(value.y) }
  else throw new Error(`${name} must be [x, y] in image pixels (or {x, y}); got ${JSON.stringify(raw)}`)
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`${name} must contain finite pixel coordinates; got ${JSON.stringify(raw)}`)
  if (x < 0 || y < 0) throw new Error(`${name} must be non-negative image pixels; got [${x}, ${y}]`)
  return [x, y]
}

function validatePoint(point, name, image) {
  const [x, y] = point
  const [x0, y0, x1, y1] = image.bounds || [0, 0, image.width, image.height]
  if (x < x0 || x > x1 || y < y0 || y > y1) {
    throw new Error(`${name} [${x}, ${y}] is outside the pixel bounds of ${image.token} (${image.coordinateSpace}: x ${x0}..${x1}, y ${y0}..${y1})`)
  }
  return point
}

function pixelDistance(p1, p2) {
  return Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
}

/** Collect known-length pairs from `known[]` or the p1/p2/known_mm shorthand. */
export function collectKnownPairs(input) {
  const knownRaw = parseJsonMaybe(input.known, 'known')
  let rawPairs = []
  if (knownRaw !== undefined && knownRaw !== null) {
    if (!Array.isArray(knownRaw) || knownRaw.length === 0) throw new Error('known must be a non-empty array of {label?, p1, p2, mm}')
    rawPairs = knownRaw.map((item, index) => {
      if (!isRecord(item)) throw new Error(`known[${index}] must be an object {label?, p1, p2, mm}`)
      return { label: cleanLabel(item.label ?? item.name, `known-${index + 1}`), p1: item.p1, p2: item.p2, mm: item.mm ?? item.length_mm ?? item.known_mm, labelIndex: index }
    })
  }
  const shorthandUsed = input.p1 !== undefined || input.p2 !== undefined || input.knownMm !== undefined || input.known_mm !== undefined
  if (shorthandUsed) {
    if (rawPairs.length > 0) throw new Error('Use either known[] or p1/p2/known_mm, not both.')
    const shorthandMm = input.knownMm ?? input.known_mm
    if (shorthandMm === undefined) throw new Error('p1/p2 need known_mm: calibrate needs a known length in millimetres')
    rawPairs = [{ label: cleanLabel(input.label, 'known-1'), p1: input.p1, p2: input.p2, mm: shorthandMm, labelIndex: 0 }]
  }
  if (rawPairs.length === 0) throw new Error('action=calibrate needs a known length: pass known_mm with p1 and p2, or known:[{label?, p1, p2, mm}]')
  if (rawPairs.length > MAX_KNOWN_PAIRS) throw new Error(`At most ${MAX_KNOWN_PAIRS} known lengths per calibration are supported (got ${rawPairs.length})`)
  return rawPairs.map((item, index) => {
    const name = `known[${index}]`
    const mm = Number(item.mm)
    if (!Number.isFinite(mm) || mm <= 0) throw new Error(`${name}.mm must be a positive number in millimetres; got ${JSON.stringify(item.mm)}`)
    const p1 = normalizePoint(item.p1, `${name}.p1`)
    const p2 = normalizePoint(item.p2, `${name}.p2`)
    if (pixelDistance(p1, p2) <= 1e-9) throw new Error(`${name} p1 and p2 must be different points`)
    return { label: item.label, p1, p2, mm }
  })
}

function validateTolerance(value) {
  if (value === undefined || value === null) return DEFAULT_TOLERANCE_PCT
  const pct = Number(value)
  if (!Number.isFinite(pct) || pct < MIN_TOLERANCE_PCT || pct > MAX_TOLERANCE_PCT) throw new Error(`tolerance_pct must be between ${MIN_TOLERANCE_PCT} and ${MAX_TOLERANCE_PCT}; got ${JSON.stringify(value)}`)
  return pct
}

/** Compute a 2D px/mm calibration from one or more known lengths on the same image plane. */
export function computeCalibration(image, rawPairs, options = {}) {
  const tolerancePct = validateTolerance(options.tolerancePct ?? options.tolerance_pct)
  const pairs = rawPairs.map((item, index) => {
    const p1 = validatePoint(normalizePoint(item.p1, `known[${index}].p1`), `known[${index}].p1`, image)
    const p2 = validatePoint(normalizePoint(item.p2, `known[${index}].p2`), `known[${index}].p2`, image)
    const mm = Number(item.mm)
    if (!Number.isFinite(mm) || mm <= 0) throw new Error(`known[${index}].mm must be a positive number in millimetres`)
    const px = pixelDistance(p1, p2)
    if (px <= 1e-9) throw new Error(`known[${index}] p1 and p2 must be different points`)
    return { label: cleanLabel(item.label, `known-${index + 1}`), p1, p2, mm, px, pxPerMm: px / mm }
  })
  if (pairs.length === 0) throw new Error('At least one known length is required for calibration')
  const ratios = pairs.map((pair) => pair.pxPerMm)
  const mean = ratios.reduce((sum, value) => sum + value, 0) / ratios.length
  const min = Math.min(...ratios)
  const max = Math.max(...ratios)
  const spreadPct = mean > 0 ? ((max - min) / mean) * 100 : 0
  const status = pairs.length === 1 ? 'single-pair' : spreadPct <= tolerancePct ? 'consistent' : 'inconsistent'
  const plane = typeof options.plane === 'string' && options.plane.trim() ? options.plane.trim().slice(0, 80) : null
  const confidence = status !== 'inconsistent' && plane ? 'measured' : 'estimated'
  const warnings = []
  if (!plane) warnings.push(CAVEAT_DECLARE_PLANE)
  if (status === 'inconsistent') warnings.push(`Known lengths disagree by ${fmt(spreadPct, 2)}% (tolerance ${fmt(tolerancePct, 2)}%): re-pick the endpoints, check that all lengths lie in one plane, and do not treat this scale as measured yet.`)
  const caveats = [CAVEAT_PLANE]
  if (!plane) caveats.push(CAVEAT_DECLARE_PLANE)
  if (status === 'single-pair') caveats.push('Only one known length was supplied, so consistency cannot be checked; add a second known length in the same plane when possible.')
  return {
    pairs: pairs.map((pair) => ({ label: pair.label, p1: pair.p1, p2: pair.p2, mm: pair.mm, px: round(pair.px, 3), pxPerMm: round(pair.pxPerMm, 6) })),
    pxPerMm: round(mean, 6),
    spreadPct: round(spreadPct, 3),
    tolerancePct: round(tolerancePct, 3),
    status,
    confidence,
    plane,
    warnings,
    caveats,
  }
}

function parseMeasurePairs(input) {
  const raw = parseJsonMaybe(input.pairs, 'pairs')
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('action=measure needs pairs:[{label?, p1, p2}] with at least one pixel pair')
  if (raw.length > MAX_MEASURE_PAIRS) throw new Error(`At most ${MAX_MEASURE_PAIRS} measurement pairs per call are supported (got ${raw.length})`)
  return raw.map((item, index) => {
    if (!isRecord(item)) throw new Error(`pairs[${index}] must be an object {label?, p1, p2}`)
    const p1 = normalizePoint(item.p1, `pairs[${index}].p1`)
    const p2 = normalizePoint(item.p2, `pairs[${index}].p2`)
    if (pixelDistance(p1, p2) <= 1e-9) throw new Error(`pairs[${index}] p1 and p2 must be different points`)
    const hasPart = item.part !== undefined
    const hasDimension = item.dimension !== undefined
    if (hasPart !== hasDimension) throw new Error(`pairs[${index}] must provide both part and dimension when tagging a plan dimension`)
    let tag = {}
    if (hasPart) {
      if (typeof item.part !== 'string' || !item.part.trim()) throw new Error(`pairs[${index}].part must be a non-empty plan part id`)
      if (!['x', 'y', 'z'].includes(item.dimension)) throw new Error(`pairs[${index}].dimension must be x, y, or z`)
      tag = { part: item.part.trim(), dimension: item.dimension }
    }
    return { label: cleanLabel(item.label ?? item.name, `measure-${index + 1}`), p1, p2, ...tag }
  })
}

/** Convert pixel pairs to millimetres using a saved calibration (same image plane only). */
export function computeMeasurements(image, calibration, rawPairs, options = {}) {
  const pxPerMm = Number(calibration?.pxPerMm)
  if (!Number.isFinite(pxPerMm) || pxPerMm <= 0) throw new Error('calibration.pxPerMm is missing or invalid; run action=calibrate first')
  const pairs = parseMeasurePairs({ pairs: rawPairs ?? options.pairs })
  const warnings = []
  if (!calibration.plane) warnings.push(CAVEAT_DECLARE_PLANE)
  if (calibration.status === 'inconsistent') warnings.push('This calibration was marked inconsistent; its millimetre values are estimates, not measurements.')
  const measurements = pairs.map((pair, index) => {
    const p1 = validatePoint(pair.p1, `pairs[${index}].p1`, image)
    const p2 = validatePoint(pair.p2, `pairs[${index}].p2`, image)
    const px = pixelDistance(p1, p2)
    const mm = px / pxPerMm
    return {
      label: pair.label, p1, p2, px: round(px, 3), mm: round(mm, 3), m: round(mm / 1000, 6),
      confidence: calibration.confidence, plane: calibration.plane || null,
      ...(pair.part ? { part: pair.part, dimension: pair.dimension } : {}),
    }
  })
  return { measurements, warnings, caveats: [...(Array.isArray(calibration.caveats) ? calibration.caveats : [CAVEAT_PLANE])] }
}

function nextRecordId(prefix, records) {
  const pattern = new RegExp(`^${prefix}-(\\d+)$`)
  let max = 0
  for (const record of records) {
    const match = pattern.exec(String(record?.id || ''))
    if (match) max = Math.max(max, Number(match[1]))
  }
  return `${prefix}-${String(max + 1).padStart(2, '0')}`
}

function calibrationFile(projectDir) { return path.join(projectDir, 'references', 'calibrations.json') }
function measurementsFile(projectDir) { return path.join(projectDir, 'references', 'measurements.json') }

async function readCalibrations(projectDir) {
  const stored = await readJsonFile(calibrationFile(projectDir))
  if (!isRecord(stored) || !Array.isArray(stored.calibrations)) return { schemaVersion: MEASURE_SCHEMA_VERSION, calibrations: [] }
  return stored
}

async function readMeasurements(projectDir) {
  const stored = await readJsonFile(measurementsFile(projectDir))
  if (!isRecord(stored) || !Array.isArray(stored.measurements)) return { schemaVersion: MEASURE_SCHEMA_VERSION, measurements: [] }
  return stored
}

/** action=calibrate: write references/calibrations.json and return ready-to-paste plan evidence. */
export async function calibrateAction(options) {
  const projectDir = await ensureProjectDir(options.rawProjectDir)
  const reference = await readReference(projectDir)
  const image = resolveMeasureImage(projectDir, reference, options.image, { imageWidth: options.imageWidth, imageHeight: options.imageHeight })
  const rawPairs = collectKnownPairs(options)
  const computed = computeCalibration(image, rawPairs, options)
  const stored = await readCalibrations(projectDir)
  const id = nextRecordId('cal', stored.calibrations)
  const notes = typeof options.notes === 'string' && options.notes.trim() ? options.notes.trim().slice(0, 600) : undefined
  const calibration = {
    id, image: image.token, imagePath: relativeInside(projectDir, image.path), kind: image.kind,
    coordinateSpace: image.coordinateSpace, width: image.width, height: image.height, bounds: image.bounds,
    referenceId: image.referenceId, plane: computed.plane, pairs: computed.pairs, pxPerMm: computed.pxPerMm,
    spreadPct: computed.spreadPct, tolerancePct: computed.tolerancePct, status: computed.status,
    confidence: computed.confidence, caveats: computed.caveats, ...(notes ? { notes } : {}), createdAt: nowIso(),
  }
  stored.schemaVersion = MEASURE_SCHEMA_VERSION
  stored.calibrations.push(calibration)
  await writeJsonFile(calibrationFile(projectDir), stored)
  const pairNote = computed.pairs.length === 1 ? '1 known length' : `${computed.pairs.length} known lengths`
  const observation = `Scale calibration ${id} on ${image.token}${computed.plane ? ` (${computed.plane})` : ''}: ${pairNote}, ${fmt(computed.pxPerMm, 6)} px/mm, spread ${fmt(computed.spreadPct, 2)}%, status ${computed.status}. 2D image-plane ruler only; not a camera solve.`
  const evidence = { id, source: image.referenceId || image.token, observation, confidence: computed.confidence }
  const warnings = [...computed.warnings]
  const nextSteps = [
    `Measure pixel pairs on the same image plane with blender_anything_plan action=measure calibration="${id}" pairs=[{label,p1,p2}].`, 
    'Paste the returned planEvidence entries into plan.evidence and cite them from the parts they support; keep non-coplanar or perspective-foreshortened values estimated.',
  ]
  return {
    ok: true, action: 'calibrate', projectDir, calibration, calibrationsPath: 'references/calibrations.json',
    summary: `Calibrated ${image.token} as ${id}: ${fmt(computed.pxPerMm, 6)} px/mm from ${pairNote} (status ${computed.status}, confidence ${computed.confidence}${computed.plane ? `, plane ${computed.plane}` : ', no plane declared'}).`,
    planEvidence: [evidence], warnings, nextSteps, caveats: computed.caveats,
  }
}

/** action=measure: convert pixel pairs using a stored calibration and write references/measurements.json. */
export async function measureAction(options) {
  const projectDir = await ensureProjectDir(options.rawProjectDir)
  const calibrationId = typeof options.calibration === 'string' ? options.calibration.trim() : ''
  if (!calibrationId) throw new Error('action=measure needs calibration="cal-01" (the id returned by action=calibrate)')
  const stored = await readCalibrations(projectDir)
  const calibration = stored.calibrations.find((item) => item?.id === calibrationId)
  if (!calibration) {
    const available = stored.calibrations.map((item) => item.id).join(', ') || 'none'
    throw new Error(`Unknown calibration '${calibrationId}'. Available: ${available}. Run blender_anything_plan action=calibrate first.`)
  }
  const image = {
    token: calibration.image, path: path.isAbsolute(calibration.imagePath) ? calibration.imagePath : path.resolve(projectDir, calibration.imagePath),
    width: Number(calibration.width), height: Number(calibration.height), bounds: Array.isArray(calibration.bounds) ? calibration.bounds : [0, 0, Number(calibration.width), Number(calibration.height)],
    coordinateSpace: calibration.coordinateSpace || 'image-pixels', kind: calibration.kind,
  }
  const computed = computeMeasurements(image, calibration, options.pairs)
  const measureStored = await readMeasurements(projectDir)
  const created = []
  for (const item of computed.measurements) {
    const id = nextRecordId('meas', measureStored.measurements)
    const record = {
      id, calibrationId, image: calibration.image, ...item,
      ...(typeof options.notes === 'string' && options.notes.trim() ? { notes: options.notes.trim().slice(0, 600) } : {}),
      createdAt: nowIso(),
    }
    measureStored.measurements.push(record)
    created.push(record)
  }
  measureStored.schemaVersion = MEASURE_SCHEMA_VERSION
  await writeJsonFile(measurementsFile(projectDir), measureStored)
  const planEvidence = created.map((item) => ({
    id: item.id, source: calibration.referenceId || calibration.image,
    observation: `${item.label}: ${fmt(item.px, 3)} px / ${fmt(calibration.pxPerMm, 6)} px/mm = ${fmt(item.mm, 3)} mm${item.plane ? ` in ${item.plane}` : ''}${item.part ? ` (${item.dimension}-axis of part ${item.part})` : ''} (calibration ${calibrationId}, ${item.confidence}; 2D image-plane ruler, not a camera solve).`,
    confidence: item.confidence,
  }))
  return {
    ok: true, action: 'measure', projectDir, calibrationId, image: calibration.image, measurements: created,
    measurementsPath: 'references/measurements.json', planEvidence,
    summary: `Measured ${created.length} distance(s) on ${calibration.image} with ${calibrationId}: ` + created.map((item) => `${item.label} ${fmt(item.mm, 3)} mm`).join(', ') + `.`,
    warnings: computed.warnings, nextSteps: [
      'Paste the returned planEvidence entries into plan.evidence and cite them from parts[].evidence; use the mm values in build.py and plan.parts[].dimensions_m (metres).',
      'Only distances in the calibration plane are measured; treat segments at other depths or views as estimated until separately calibrated.',
    ], caveats: computed.caveats,
  }
}
