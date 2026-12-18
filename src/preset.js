/** Project-local review preset validation and dry-run planning. */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { VIEWS, RENDER_ENGINES } from './constants.js'
import { isRecord, writeJsonFile } from './util.js'
import { loadProject, projectPaths, readReference, readPlan } from './project.js'
import { buildReferenceLookup, collectLatestRenders, resolveReferenceToken, resolveRenderToken } from './review.js'

export const PRESET_SCHEMA_VERSION = 1
export const PRESET_FILE = 'review-preset.json'
export const PRESET_STEP_ACTIONS = Object.freeze(['compare', 'render_views', 'export'])
const MAX_STEPS = 12
const MAX_PAIRS = 6

export function presetPath(projectDir) {
  return path.join(projectDir, PRESET_FILE)
}

function rejectUnknown(record, allowed, where, errors) {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) errors.push(where + '.' + key + ' is not allowed')
  }
}

function validStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0)
}

/** Validate a review-preset object without touching the project. */
export function validateReviewPreset(raw) {
  const errors = []
  const warnings = []
  if (!isRecord(raw)) return { ok: false, errors: ['review preset must be a JSON object'], warnings }
  rejectUnknown(raw, ['schemaVersion', 'name', 'description', 'stopOnError', 'steps'], 'preset', errors)
  if (raw.schemaVersion !== PRESET_SCHEMA_VERSION) errors.push('preset.schemaVersion must be ' + PRESET_SCHEMA_VERSION)
  if (raw.name !== undefined && (typeof raw.name !== 'string' || raw.name.trim().length === 0 || raw.name.length > 120)) errors.push('preset.name must be a non-empty string of at most 120 characters')
  if (raw.description !== undefined && (typeof raw.description !== 'string' || raw.description.length > 500)) errors.push('preset.description must be a string of at most 500 characters')
  if (raw.stopOnError !== undefined && typeof raw.stopOnError !== 'boolean') errors.push('preset.stopOnError must be a boolean')
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
    errors.push('preset.steps must be a non-empty array')
    return { ok: false, errors, warnings }
  }
  if (raw.steps.length > MAX_STEPS) errors.push('preset.steps accepts at most ' + MAX_STEPS + ' steps')
  raw.steps.forEach((step, index) => {
    const where = 'preset.steps[' + index + ']'
    if (!isRecord(step)) { errors.push(where + ' must be an object'); return }
    if (!PRESET_STEP_ACTIONS.includes(step.action)) {
      errors.push(where + '.action must be one of: ' + PRESET_STEP_ACTIONS.join(', '))
      return
    }
    if (step.action === 'compare') {
      rejectUnknown(step, ['action', 'pairs'], where, errors)
      if (!Array.isArray(step.pairs) || step.pairs.length === 0) errors.push(where + '.pairs must be a non-empty array')
      else if (step.pairs.length > MAX_PAIRS) errors.push(where + '.pairs accepts at most ' + MAX_PAIRS + ' entries')
      else step.pairs.forEach((pair, pairIndex) => {
        const pw = where + '.pairs[' + pairIndex + ']'
        if (!isRecord(pair)) { errors.push(pw + ' must be an object'); return }
        rejectUnknown(pair, ['reference', 'render', 'label', 'referenceMask', 'renderMask'], pw, errors)
        if (typeof pair.reference !== 'string' || pair.reference.trim().length === 0) errors.push(pw + '.reference must be a non-empty string')
        if (typeof pair.render !== 'string' || pair.render.trim().length === 0) errors.push(pw + '.render must be a non-empty string')
        for (const maskField of ['referenceMask', 'renderMask']) if (pair[maskField] !== undefined && (typeof pair[maskField] !== 'string' || pair[maskField].trim().length === 0)) errors.push(pw + '.' + maskField + ' must be a non-empty path string when present')
        if (pair.label !== undefined && (typeof pair.label !== 'string' || pair.label.length > 120)) errors.push(pw + '.label must be a string of at most 120 characters')
      })
    } else if (step.action === 'render_views') {
      rejectUnknown(step, ['action', 'views', 'size', 'engine', 'lookdev'], where, errors)
      if (step.views !== undefined && (!Array.isArray(step.views) || step.views.length === 0 || !validStringArray(step.views) || step.views.some((view) => !VIEWS.includes(view)))) errors.push(where + '.views must be a non-empty array of valid view names: ' + VIEWS.join(', '))
      if (step.views !== undefined && Array.isArray(step.views) && new Set(step.views).size !== step.views.length) errors.push(where + '.views must not contain duplicates')
      if (step.size !== undefined && (!Number.isInteger(step.size) || step.size < 256 || step.size > 2048)) errors.push(where + '.size must be an integer between 256 and 2048')
      if (step.engine !== undefined && !RENDER_ENGINES.includes(step.engine)) errors.push(where + '.engine must be one of: ' + RENDER_ENGINES.join(', '))
      if (step.lookdev !== undefined && typeof step.lookdev !== 'boolean') errors.push(where + '.lookdev must be a boolean')
    } else if (step.action === 'export') {
      rejectUnknown(step, ['action', 'basename'], where, errors)
      if (step.basename !== undefined) {
        if (typeof step.basename !== 'string' || step.basename.trim().length === 0) errors.push(where + '.basename must be a non-empty string')
        else if (step.basename === '.' || step.basename === '..' || /[\\/:]/.test(step.basename)) errors.push(where + '.basename must not contain path separators')
      }
    }
  })
  return { ok: errors.length === 0, errors, warnings }
}

/** Persist a validated preset to <project_dir>/review-preset.json. */
export async function saveReviewPreset(projectDir, preset) {
  const target = presetPath(projectDir)
  await writeJsonFile(target, preset)
  return target
}

/** Human-readable one-line description of a preset step. */
export function describePresetStep(step) {
  if (step.action === 'compare') return 'compare ' + step.pairs.length + ' reference/render pair(s)'
  if (step.action === 'render_views') {
    const views = Array.isArray(step.views) ? step.views : null
    return 'render ' + (views ? views.join(', ') : 'configured default views') + (step.size ? ' at ' + step.size + 'px' : '') + (step.engine ? ' (' + step.engine + ')' : '') + (step.lookdev ? ' with lookdev rig' : '')
  }
  return 'export deliverables' + (step.basename ? ' as ' + step.basename : '')
}

/** Plan a preset against current state; no file is written. */
export async function planReviewPreset({ projectDir, preset, config }) {
  const project = await loadProject(projectDir)
  const reference = await readReference(projectDir)
  const plan = await readPlan(projectDir)
  const paths = projectPaths(projectDir)
  let latest = { files: [] }
  if (project) latest = await collectLatestRenders(projectDir, project, config)
  const projectedViews = new Set(latest.files.map((file) => path.parse(file).name))
  const lookup = buildReferenceLookup(projectDir, reference)
  const steps = []
  const warnings = []
  for (let index = 0; index < preset.steps.length; index += 1) {
    const step = preset.steps[index]
    const missing = []
    if (step.action === 'compare') {
      if (!reference) missing.push('references/reference.json')
      for (let pairIndex = 0; pairIndex < step.pairs.length; pairIndex += 1) {
        const pair = step.pairs[pairIndex]
        try { resolveReferenceToken(pair.reference, projectDir, lookup) } catch (error) { missing.push('pairs[' + pairIndex + '].reference: ' + error.message) }
        try { resolveRenderToken(pair.render, projectDir, latest) } catch (error) {
          if (!projectedViews.has(String(pair.render).trim())) missing.push('pairs[' + pairIndex + '].render: ' + error.message)
        }
      }
    } else if (step.action === 'render_views') {
      if (!existsSync(paths.sceneBlend)) missing.push('scene.blend (run build first)')
      const views = Array.isArray(step.views) ? step.views : (config.renderViews || [])
      if (views.includes('refcam') && !isRecord(plan?.camera)) missing.push('plan.camera (needed for refcam)')
      for (const view of views) projectedViews.add(view)
    } else if (step.action === 'export') {
      if (!existsSync(paths.sceneBlend)) missing.push('scene.blend (run build first)')
      if (!project?.latestReview) warnings.push('No pair comparison has been recorded; export will warn about a missing review.')
    }
    steps.push({ index: index + 1, action: step.action, summary: describePresetStep(step), ready: missing.length === 0, missing })
  }
  return {
    ready: steps.every((step) => step.ready),
    steps,
    warnings,
  }
}


/**
 * Execute validated preset steps through a caller-supplied runner.
 * Returns per-step outcomes; stopOnError (default true) stops at the first failure.
 */
export async function executeReviewPreset({ preset, runStep, stopOnError = true }) {
  const steps = []
  let failed = false
  let stoppedAt = null
  for (let index = 0; index < preset.steps.length; index += 1) {
    const step = preset.steps[index]
    try {
      const result = await runStep(step, index)
      const ok = result?.ok !== false
      steps.push({ index: index + 1, action: step.action, ok, summary: result?.summary || describePresetStep(step) })
      if (!ok) {
        failed = true
        if (stopOnError) { stoppedAt = index + 1; break }
      }
    } catch (error) {
      failed = true
      steps.push({ index: index + 1, action: step.action, ok: false, summary: error instanceof Error ? error.message : String(error) })
      if (stopOnError) { stoppedAt = index + 1; break }
    }
  }
  return { ok: !failed, steps, executed: steps.length, stoppedAt }
}
