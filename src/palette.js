/** Reference material palette sampling: guided colour evidence for plan and lookdev. */
import { existsSync } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import path from 'node:path'
import { runProcess } from './process.js'
import { parseLastJsonObject, isRecord } from './util.js'
import { findPython, scriptPath } from './runtime.js'
import { ensureProjectDir, readReference } from './project.js'

export const PALETTE_SCHEMA_VERSION = 1
export const PALETTE_MAX_REGIONS = 8
export const PALETTE_MAX_SWATCHES = 12
export const PALETTE_DEFAULT_MAX_SWATCHES = 5

function buildPaletteLookup(projectDir, reference) {
  const lookup = new Map()
  if (!isRecord(reference)) return lookup
  const derived = isRecord(reference.derived) ? reference.derived : {}
  for (const source of Array.isArray(reference.sources) ? reference.sources : []) {
    if (source?.id && source?.path) lookup.set(source.id, path.resolve(projectDir, source.path))
  }
  for (const frame of Array.isArray(derived.frames) ? derived.frames : []) {
    if (frame?.id && frame?.path) lookup.set(frame.id, path.resolve(projectDir, frame.path))
  }
  for (const closeup of Array.isArray(derived.closeups) ? derived.closeups : []) {
    if (closeup?.id && closeup?.path) lookup.set(closeup.id, path.resolve(projectDir, closeup.path))
  }
  for (const sheet of Array.isArray(derived.videoSheets) ? derived.videoSheets : []) {
    if (sheet?.videoId && sheet?.path) {
      const resolved = path.resolve(projectDir, sheet.path)
      lookup.set(sheet.videoId, resolved)
      lookup.set(sheet.path, resolved)
    }
  }
  if (derived.imageOverview) lookup.set('imageOverview', path.resolve(projectDir, derived.imageOverview))
  return lookup
}

/** Resolve a palette image token (reference id, derived id or image path) inside the project. */
export function resolvePaletteImage(projectDir, reference, token) {
  if (typeof token !== 'string' || token.trim().length === 0) throw new Error('palette image must be a non-empty reference id or image path')
  const value = token.trim()
  const lookup = buildPaletteLookup(projectDir, reference)
  if (lookup.has(value)) return { path: lookup.get(value), referenceId: value, sourceId: value }
  const candidate = path.isAbsolute(value) ? value : path.resolve(projectDir, value)
  if (existsSync(candidate)) {
    const rel = path.relative(projectDir, candidate)
    const inside = rel.length > 0 && !rel.startsWith('..') && !path.isAbsolute(rel)
    return { path: candidate, referenceId: null, sourceId: inside ? rel.split(path.sep).join('/') : path.basename(candidate) }
  }
  const known = [...lookup.keys()].slice(0, 20).join(', ') || 'none'
  throw new Error(`Unknown palette image '${value}'. Use an image path, a reference id (image-01), a detail crop id, a frame id or a derived sheet path. Known ids: ${known}`)
}

/** Validate normalized region input: [{x0,y0,x1,y1,label?}] or [[x0,y0,x1,y1], ...]. */
export function normalizePaletteRegions(raw) {
  if (raw === undefined || raw === null) return []
  let value = raw
  if (typeof value === 'string') {
    if (!value.trim()) return []
    try { value = JSON.parse(value) } catch (error) { throw new Error(`regions is not valid JSON: ${error.message}`) }
  }
  if (isRecord(value)) value = [value]
  if (!Array.isArray(value)) throw new Error('regions must be an array of normalized {x0,y0,x1,y1} regions')
  if (value.length > PALETTE_MAX_REGIONS) throw new Error(`At most ${PALETTE_MAX_REGIONS} regions per call are supported (got ${value.length})`)
  const regions = []
  value.forEach((item, index) => {
    let label = null
    let numbers
    if (isRecord(item)) {
      if (typeof item.label === 'string' && item.label.trim()) label = item.label.trim().slice(0, 80)
      else if (typeof item.name === 'string' && item.name.trim()) label = item.name.trim().slice(0, 80)
      if (['x0', 'y0', 'x1', 'y1'].every((key) => key in item)) numbers = [item.x0, item.y0, item.x1, item.y1]
      else if (['x', 'y', 'w', 'h'].every((key) => key in item)) numbers = [item.x, item.y, Number(item.x) + Number(item.w), Number(item.y) + Number(item.h)]
      else if (Array.isArray(item.box) && item.box.length === 4) numbers = item.box
      else throw new Error(`regions[${index}] must have x0, y0, x1, y1; x, y, w, h; or box: [x0,y0,x1,y1]`)
    } else if (Array.isArray(item) && item.length === 4) {
      numbers = item
    } else {
      throw new Error(`regions[${index}] must be an object or [x0, y0, x1, y1]`)
    }
    if (numbers.some((number) => typeof number !== 'number' || !Number.isFinite(number))) {
      throw new Error(`regions[${index}] x0/y0/x1/y1 must be finite numbers between 0 and 1`)
    }
    const [x0, y0, x1, y1] = numbers
    if (!(x0 >= 0 && x0 < x1 && x1 <= 1 && y0 >= 0 && y0 < y1 && y1 <= 1)) {
      throw new Error(`regions[${index}] must satisfy 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1; got [${numbers.join(', ')}]`)
    }
    regions.push({ x0, y0, x1, y1, ...(label ? { label } : {}) })
  })
  return regions
}

function readIntegerOption(value, fallback, name, min, max) {
  const resolved = value === undefined ? fallback : value
  if (typeof resolved !== 'number' || !Number.isInteger(resolved) || resolved < min || resolved > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}; got ${JSON.stringify(value)}`)
  }
  return resolved
}

function readNumberOption(value, fallback, name, min, max) {
  const resolved = value === undefined ? fallback : value
  if (typeof resolved !== 'number' || !Number.isFinite(resolved) || resolved < min || resolved > max) {
    throw new Error(`${name} must be a number between ${min} and ${max}; got ${JSON.stringify(value)}`)
  }
  return resolved
}

async function nextPaletteNumber(reviewsDir) {
  let entries = []
  try { entries = await readdir(reviewsDir) } catch { return 1 }
  let max = 0
  for (const entry of entries) {
    const match = /^palette-(\d+)\.json$/i.exec(entry)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return max + 1
}

/** Resolve an explicit palette report path, keeping it inside the project directory. */
export function resolvePaletteReportPath(projectDir, out) {
  if (typeof out !== 'string' || out.trim().length === 0) throw new Error('out must be a non-empty project-relative JSON path')
  const candidate = path.isAbsolute(out) ? path.resolve(out) : path.resolve(projectDir, out)
  const rel = path.relative(projectDir, candidate)
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`Palette report path must stay inside the project directory: ${out}`)
  return candidate
}

/** Sample a reference palette and write a report under reviews/ without touching plan.json. */
export async function paletteAction(options) {
  const { rawProjectDir, image, regions, maxSwatches, borderTolerance, minShare, noAuto, sourceId, out, config, signal } = options
  const projectDir = await ensureProjectDir(rawProjectDir)
  const reference = await readReference(projectDir)
  const resolvedImage = resolvePaletteImage(projectDir, reference, image)
  const normalizedRegions = normalizePaletteRegions(regions)
  const effectiveMaxSwatches = readIntegerOption(maxSwatches, PALETTE_DEFAULT_MAX_SWATCHES, 'maxSwatches', 1, PALETTE_MAX_SWATCHES)
  const effectiveBorderTolerance = readIntegerOption(borderTolerance, 24, 'borderTolerance', 0, 120)
  const effectiveMinShare = readNumberOption(minShare, 0.01, 'minShare', 0, 1)
  if (noAuto !== undefined && typeof noAuto !== 'boolean') throw new Error(`noAuto must be a boolean; got ${JSON.stringify(noAuto)}`)
  if (sourceId !== undefined && sourceId !== null && typeof sourceId !== 'string') throw new Error('sourceId must be a string')
  const reviewsDir = path.join(projectDir, 'reviews')
  let reportPath
  if (out === undefined || out === null || out === '') {
    const number = await nextPaletteNumber(reviewsDir)
    reportPath = path.join(reviewsDir, `palette-${String(number).padStart(2, '0')}.json`)
  } else {
    reportPath = resolvePaletteReportPath(projectDir, out)
  }
  await mkdir(path.dirname(reportPath), { recursive: true })
  const python = await findPython(config, projectDir, signal)
  if (!python) throw new Error('Python 3.10+ interpreter not found. Set config.pythonPath (or env BLENDER_ANYTHING_PYTHON / PYTHON), then run blender_anything_run action=doctor.')
  const args = [
    scriptPath('ba_palette.py'), '--image', resolvedImage.path,
    '--max-swatches', String(effectiveMaxSwatches),
    '--border-tolerance', String(effectiveBorderTolerance),
    '--min-share', String(effectiveMinShare),
    '--out', reportPath,
  ]
  if (normalizedRegions.length > 0) args.push('--regions', JSON.stringify(normalizedRegions))
  if (noAuto === true) args.push('--no-auto')
  args.push('--source-id', typeof sourceId === 'string' && sourceId.trim() ? sourceId.trim() : resolvedImage.sourceId)
  const proc = await runProcess({ command: python, args, cwd: projectDir, timeoutMs: 180000, signal })
  if (proc.aborted) throw signal?.reason ?? new Error('Aborted')
  const parsed = parseLastJsonObject(proc.stdout)
  if (proc.exitCode !== 0 || !parsed || parsed.ok !== true) {
    const reason = (isRecord(parsed) && typeof parsed.error === 'string' && parsed.error) || proc.stderr.trim().slice(-800) || `exit code ${proc.exitCode}`
    throw new Error(`Palette sampling failed: ${reason}`)
  }
  const paletteRegions = Array.isArray(parsed.regions) ? parsed.regions : []
  const swatches = Array.isArray(parsed.swatches) ? parsed.swatches : []
  const planEvidence = Array.isArray(parsed.planEvidence) ? parsed.planEvidence : []
  const warnings = Array.isArray(parsed.warnings) ? parsed.warnings.filter((warning) => typeof warning === 'string') : []
  const swatchText = swatches.slice(0, 6).map((swatch) => `${swatch.hex} (${Math.round(Number(swatch.share) * 100)}%)`).join(', ')
  const regionText = paletteRegions.slice(0, 6).map((region) => `${region.label}: ${region.hex}`).join(', ')
  const summaryParts = []
  if (paletteRegions.length > 0) summaryParts.push(`${paletteRegions.length} sampled region(s) (${regionText})`)
  if (swatches.length > 0) summaryParts.push(`${swatches.length} dominant swatch(es) (${swatchText})`)
  const summary = `Palette sampled from ${parsed.image?.source || resolvedImage.sourceId}: ${summaryParts.join('; ') || 'no swatches'}. Suggested Principled Base Color and roughness guidance are evidence only; plan.json was not modified.`
  return {
    ok: true, action: 'palette', projectDir, schemaVersion: PALETTE_SCHEMA_VERSION,
    reportPath, imagePath: resolvedImage.path, sourceId: parsed.image?.source || resolvedImage.sourceId,
    regions: paletteRegions, swatches, roughnessGuidance: parsed.roughnessGuidance ?? null, planEvidence,
    caveats: Array.isArray(parsed.caveats) ? parsed.caveats : [],
    planModified: false,
    warnings,
    summary,
    report: parsed,
    nextSteps: [
      'Read the source image or report to confirm each region actually covers the intended material.',
      'Copy the planEvidence entries you trust into plan.evidence (rename placeholder ids if needed), cite them from parts[].evidence, and keep confidence estimated unless another measurement supports the colour.',
      'Choose roughness by material class from references/pbr-values.md; a photo swatch does not measure roughness or metallic.',
    ],
  }
}
