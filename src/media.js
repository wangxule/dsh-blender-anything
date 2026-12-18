/** Node-side wrapper around scripts/ba_media.py and project state updates for ingestion. */
import path from 'node:path'
import { existsSync } from 'node:fs'
import { runProcess } from './process.js'
import { parseLastJsonObject, nowIso, isRecord, tailText, resolveInputPath } from './util.js'
import { ensureProjectDir, loadProject, updateProject, projectPaths } from './project.js'
import { requireRuntime, scriptPath } from './runtime.js'

function absoluteFromProject(projectDir, value) {
  if (!value) return null
  return path.isAbsolute(value) ? value : path.join(projectDir, value)
}

function relativeFromProject(projectDir, value) {
  if (!value) return null
  if (!path.isAbsolute(value)) return value.split(path.sep).join('/')
  return path.relative(projectDir, value).split(path.sep).join('/')
}

async function normalizeIngestInputs(inputs, projectDir) {
  if (inputs === undefined) return null
  if (!Array.isArray(inputs)) throw new Error('inputs must be an array of image or video file paths')
  const normalized = []
  for (const item of inputs) {
    if (typeof item === 'string') {
      normalized.push({ path: await resolveInputPath(item, projectDir) })
      continue
    }
    if (isRecord(item) && typeof item.path === 'string') {
      normalized.push({ path: await resolveInputPath(item.path, projectDir), ...(typeof item.note === 'string' && item.note.trim() ? { note: item.note.trim() } : {}) })
      continue
    }
    throw new Error('Each inputs entry must be a file path string')
  }
  return normalized
}

function ingestSummaryText(result) {
  const summary = result.summary || {}
  const images = Number(summary.images ?? 0)
  const high = Number(summary.highResolutionImages ?? 0)
  const videos = Number(summary.videos ?? 0)
  const frames = Number(summary.videoFrames ?? 0)
  const closeups = Number(summary.closeups ?? 0)
  const grids = Number(summary.grids ?? 0)
  const pieces = []
  if (images) pieces.push(`${images} image${images === 1 ? '' : 's'} (${high} high-resolution)`)
  if (videos) pieces.push(`${videos} video${videos === 1 ? '' : 's'}`)
  if (pieces.length === 0) return 'Reference media indexed.'
  const derived = []
  if (frames) derived.push(`${frames} video frame${frames === 1 ? '' : 's'}`)
  if (closeups) derived.push(`${closeups} detail crop${closeups === 1 ? '' : 's'}`)
  if (grids) derived.push(`${grids} measurement grid${grids === 1 ? '' : 's'}`)
  return `Indexed ${pieces.join(' and ')}${derived.length ? `; prepared ${derived.join(' and ')}` : ''}.`
}

/** Validate the per-call sampled-frames-per-second target; undefined keeps the configured default. */
function validateVideoSampleFps(value, fallback) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0.1 || value > 30) {
    throw new Error(`video_sample_fps must be a number between 0.1 and 30; got ${JSON.stringify(value)}`)
  }
  return value
}

/** Validate the per-call video keyframe cap; undefined keeps the configured default. */
function validateMaxVideoFrames(value, fallback) {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value < 1 || value > 60) {
    throw new Error(`max_video_frames must be an integer between 1 and 60; got ${JSON.stringify(value)}`)
  }
  return value
}

/** Validate an optional boolean ingest option; undefined keeps the default false. */
function validateBooleanOption(value, name) {
  if (value === undefined) return false
  if (typeof value !== 'boolean') throw new Error(`${name} must be a boolean; got ${JSON.stringify(value)}`)
  return value
}

/**
 * Ingest video/image references into a project via ba_media.py.
 * Throws on validation or subprocess failure; otherwise returns the tool-facing result.
 */
export async function ingestMedia(options) {
  const { rawProjectDir, inputs, title, config, force = false, signal, maxVideoFrames, videoSampleFps, includeEdges, measurementGrid } = options
  const effectiveMaxVideoFrames = validateMaxVideoFrames(maxVideoFrames, config.maxVideoFrames)
  const effectiveVideoSampleFps = validateVideoSampleFps(videoSampleFps, config.videoSampleFps)
  const effectiveIncludeEdges = validateBooleanOption(includeEdges, 'include_edges')
  const effectiveMeasurementGrid = validateBooleanOption(measurementGrid, 'measurement_grid')
  const projectDir = await ensureProjectDir(rawProjectDir)
  const existing = await loadProject(projectDir)
  const paths = projectPaths(projectDir)
  const normalizedInputs = await normalizeIngestInputs(inputs, projectDir)
  const runtime = await requireRuntime(config, projectDir, signal)
  const args = [scriptPath('ba_media.py'), 'ingest', '--project-dir', projectDir, '--max-video-frames', String(effectiveMaxVideoFrames), '--video-sample-fps', String(effectiveVideoSampleFps), '--high-res-min-edge', String(config.highResolutionMinEdge), '--video-backend', config.videoBackend]
  if (effectiveIncludeEdges) args.push('--include-video-edges')
  if (effectiveMeasurementGrid) args.push('--measurement-grid')
  if (config.ffmpegPath) args.push('--ffmpeg', config.ffmpegPath)
  if (config.ffprobePath) args.push('--ffprobe', config.ffprobePath)
  const effectiveTitle = (typeof title === 'string' && title.trim()) || existing?.title || path.basename(projectDir)
  if (effectiveTitle) args.push('--title', effectiveTitle)
  if (normalizedInputs !== null) args.push('--inputs-json', JSON.stringify(normalizedInputs))
  if (force) args.push('--force')
  const result = await runProcess({ command: runtime.python, args, cwd: projectDir, timeoutMs: 300000, signal })
  if (result.aborted) throw signal?.reason ?? new Error('Aborted')
  const parsed = parseLastJsonObject(result.stdout)
  if (!parsed || parsed.ok !== true) {
    const detail = parsed?.error || result.spawnError || tailText(result.stderr, 1200) || `ba_media.py exited with code ${result.exitCode}`
    if (result.timedOut) throw new Error(`Reference ingestion timed out after 300 s. ${detail}`)
    throw new Error(`Reference ingestion failed: ${detail}`)
  }
  const manifest = parsed
  const derived = isRecord(manifest.derived) ? manifest.derived : {}
  const summary = isRecord(manifest.summary) ? manifest.summary : {}
  const imageOverview = absoluteFromProject(projectDir, derived.imageOverview)
  const videoSheets = (Array.isArray(derived.videoSheets) ? derived.videoSheets : []).map((sheet) => ({
    videoId: sheet.videoId,
    path: absoluteFromProject(projectDir, sheet.path),
    page: Number.isInteger(sheet.page) ? sheet.page : 1,
    pageCount: Number.isInteger(sheet.pageCount) ? sheet.pageCount : 1,
    frameIds: Array.isArray(sheet.frameIds) ? sheet.frameIds : [],
  }))
  const frames = (Array.isArray(derived.frames) ? derived.frames : []).map((frame) => ({
    id: frame.id, videoId: frame.videoId, path: absoluteFromProject(projectDir, frame.path), timeSeconds: frame.timeSeconds,
    ...(typeof frame.timeConfidence === 'string' ? { timeConfidence: frame.timeConfidence } : {}),
    ...(typeof frame.sourceTimeSeconds === 'number' ? { sourceTimeSeconds: frame.sourceTimeSeconds } : {}),
    ...(typeof frame.seekSeconds === 'number' ? { seekSeconds: frame.seekSeconds } : {}),
    ...(typeof frame.sourceFrameIndex === 'number' ? { sourceFrameIndex: frame.sourceFrameIndex } : {}),
    width: frame.width, height: frame.height,
  }))
  const closeups = (Array.isArray(derived.closeups) ? derived.closeups : []).map((crop) => ({ id: crop.id, sourceId: crop.sourceId, path: absoluteFromProject(projectDir, crop.path), box: crop.box }))
  const grids = (Array.isArray(derived.grids) ? derived.grids : []).map((grid) => ({
    id: grid.id, sourceId: grid.sourceId, kind: grid.kind, path: absoluteFromProject(projectDir, grid.path),
    width: grid.width, height: grid.height, box: grid.box, gridStepPx: grid.gridStepPx, coordinateSpace: grid.coordinateSpace,
  }))
  const sources = (Array.isArray(manifest.sources) ? manifest.sources : []).map((source) => ({
    id: source.id, type: source.type, name: source.name, path: source.path, width: source.width, height: source.height,
    ...(source.type === 'image' ? { highResolution: Boolean(source.highResolution), pixels: source.pixels } : {
      fps: source.fps, durationSeconds: source.durationSeconds, frameCount: source.frameCount,
      ...(source.videoBackend ? { videoBackend: source.videoBackend } : {}),
      ...(typeof source.avgFrameRate === 'number' ? { avgFrameRate: source.avgFrameRate } : {}),
      ...(typeof source.rFrameRate === 'number' ? { rFrameRate: source.rFrameRate } : {}),
      ...(typeof source.variableFrameRate === 'boolean' ? { variableFrameRate: source.variableFrameRate } : {}),
      ...(source.frameExtraction ? { frameExtraction: source.frameExtraction } : {}),
      ...(source.fallbackFrom ? { fallbackFrom: source.fallbackFrom } : {}),
    }),
    ...(source.note ? { note: source.note } : {}),
  }))
  const warnings = Array.isArray(manifest.warnings) ? manifest.warnings : []
  const counts = {
    images: Number(summary.images ?? sources.filter((s) => s.type === 'image').length),
    videos: Number(summary.videos ?? sources.filter((s) => s.type === 'video').length),
    highResolutionImages: Number(summary.highResolutionImages ?? sources.filter((s) => s.highResolution).length),
    videoFrames: Number(summary.videoFrames ?? frames.length),
    closeups: Number(summary.closeups ?? closeups.length),
    duplicateGroups: Array.isArray(manifest.duplicates) ? manifest.duplicates.length : 0,
    grids: Number(summary.grids ?? grids.length),
  }
  const manifestPath = path.join(projectDir, 'references', 'reference.json')
  const evidencePath = path.join(projectDir, 'references', 'EVIDENCE.md')
  await updateProject(projectDir, effectiveTitle, (project) => {
    project.title = manifest.title || project.title
    project.references = {
      manifest: 'references/reference.json',
      evidence: 'references/EVIDENCE.md',
      summary: counts,
      ingestedAt: nowIso(),
      inputs: Array.isArray(manifest.inputs) ? manifest.inputs : [],
    }
  })
  const summaryText = ingestSummaryText({ summary: counts })
  const nextSteps = []
  if (imageOverview) nextSteps.push(`Call read_image on ${imageOverview} to review all reference images at once.`)
  for (const sheet of videoSheets) {
    const pageNote = sheet.pageCount > 1 ? ` (page ${sheet.page} of ${sheet.pageCount})` : ''
    nextSteps.push(`Call read_image on ${sheet.path} to review the ${sheet.videoId} keyframes${pageNote} and their times.`)
  }
  if (closeups.length > 0) nextSteps.push(`Read the high-resolution detail crops in data.closeups (or references/reference.json) when a feature needs close inspection.`)
  if (grids.length > 0) nextSteps.push('Reference a data.grids path when quoting pixel coordinates; labels use source-image pixels on a 100 px grid.')
  nextSteps.push(`Write the evidence-backed plan for ${projectDir} with blender_anything_plan action=save, then implement build.py and call blender_anything_run action=build.`)
  return {
    ok: true,
    projectDir,
    title: manifest.title || effectiveTitle,
    summary: `${summaryText} Project: ${projectDir}`,
    counts,
    manifestPath,
    evidencePath,
    imageOverview,
    videoSheets,
    frames,
    closeups,
    grids,
    sources,
    duplicates: Array.isArray(manifest.duplicates) ? manifest.duplicates : [],
    warnings,
    nextSteps,
  }
}

export { relativeFromProject, absoluteFromProject }
export { validateMaxVideoFrames, validateVideoSampleFps }
