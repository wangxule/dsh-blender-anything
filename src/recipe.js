/** Project-local review recipe: deterministic recipe with an optional build step. */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { VIEWS, RENDER_ENGINES } from './constants.js'
import { isRecord, writeJsonFile } from './util.js'
import { loadProject, projectPaths, readReference, readPlan } from './project.js'
import { buildReferenceLookup, collectLatestRenders, resolveReferenceToken, resolveRenderToken } from './review.js'

export const RECIPE_SCHEMA_VERSION = 1
export const RECIPE_FILE = 'review-recipe.json'
export const RECIPE_STEP_ACTIONS = Object.freeze(['build', 'compare', 'render_views', 'export'])
const MAX_STEPS = 12
const MAX_PAIRS = 6

export function recipePath(projectDir) {
  return path.join(projectDir, RECIPE_FILE)
}

function rejectUnknown(record, allowed, where, errors) {
  for (const key of Object.keys(record)) if (!allowed.includes(key)) errors.push(where + '.' + key + ' is not allowed')
}

function validStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0)
}

function validateViewFields(step, where, errors) {
  if (step.views !== undefined && (!Array.isArray(step.views) || step.views.length === 0 || !validStringArray(step.views) || step.views.some((view) => !VIEWS.includes(view)))) errors.push(where + '.views must be a non-empty array of valid view names: ' + VIEWS.join(', '))
  if (step.views !== undefined && Array.isArray(step.views) && new Set(step.views).size !== step.views.length) errors.push(where + '.views must not contain duplicates')
  if (step.size !== undefined && (!Number.isInteger(step.size) || step.size < 256 || step.size > 2048)) errors.push(where + '.size must be an integer between 256 and 2048')
  if (step.engine !== undefined && !RENDER_ENGINES.includes(step.engine)) errors.push(where + '.engine must be one of: ' + RENDER_ENGINES.join(', '))
  if (step.lookdev !== undefined && typeof step.lookdev !== 'boolean') errors.push(where + '.lookdev must be a boolean')
}

/** Validate a cross-project-copyable review recipe. */
export function validateRecipe(raw) {
  const errors = []
  const warnings = []
  if (!isRecord(raw)) return { ok: false, errors: ['review recipe must be a JSON object'], warnings }
  rejectUnknown(raw, ['schemaVersion', 'name', 'description', 'stopOnError', 'steps'], 'recipe', errors)
  if (raw.schemaVersion !== RECIPE_SCHEMA_VERSION) errors.push('recipe.schemaVersion must be ' + RECIPE_SCHEMA_VERSION)
  if (raw.name !== undefined && (typeof raw.name !== 'string' || raw.name.trim().length === 0 || raw.name.length > 120)) errors.push('recipe.name must be a non-empty string of at most 120 characters')
  if (raw.description !== undefined && (typeof raw.description !== 'string' || raw.description.length > 500)) errors.push('recipe.description must be a string of at most 500 characters')
  if (raw.stopOnError !== undefined && typeof raw.stopOnError !== 'boolean') errors.push('recipe.stopOnError must be a boolean')
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) return { ok: false, errors: [...errors, 'recipe.steps must be a non-empty array'], warnings }
  if (raw.steps.length > MAX_STEPS) errors.push('recipe.steps accepts at most ' + MAX_STEPS + ' steps')
  raw.steps.forEach((step, index) => {
    const where = 'recipe.steps[' + index + ']'
    if (!isRecord(step)) { errors.push(where + ' must be an object'); return }
    if (!RECIPE_STEP_ACTIONS.includes(step.action)) { errors.push(where + '.action must be one of: ' + RECIPE_STEP_ACTIONS.join(', ')); return }
    if (step.action === 'build') {
      rejectUnknown(step, ['action', 'script', 'auto_render', 'views', 'size', 'engine', 'lookdev', 'timeout_ms'], where, errors)
      if (step.script !== undefined && (typeof step.script !== 'string' || step.script.trim().length === 0 || path.isAbsolute(step.script) || step.script.split(/[\\/]/).includes('..'))) errors.push(where + '.script must be a relative path inside the project')
      if (step.auto_render !== undefined && typeof step.auto_render !== 'boolean') errors.push(where + '.auto_render must be a boolean')
      if (step.timeout_ms !== undefined && (!Number.isInteger(step.timeout_ms) || step.timeout_ms < 1000 || step.timeout_ms > 3600000)) errors.push(where + '.timeout_ms must be an integer between 1000 and 3600000')
      validateViewFields(step, where, errors)
    } else if (step.action === 'compare') {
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
      })
    } else if (step.action === 'render_views') {
      rejectUnknown(step, ['action', 'views', 'size', 'engine', 'lookdev'], where, errors)
      validateViewFields(step, where, errors)
    } else if (step.action === 'export') {
      rejectUnknown(step, ['action', 'basename'], where, errors)
      if (step.basename !== undefined && (typeof step.basename !== 'string' || step.basename.trim().length === 0 || step.basename === '.' || step.basename === '..' || /[\\/:]/.test(step.basename))) errors.push(where + '.basename must be a plain file name without path separators')
    }
  })
  return { ok: errors.length === 0, errors, warnings }
}

export async function saveRecipe(projectDir, recipe) {
  const target = recipePath(projectDir)
  await writeJsonFile(target, recipe)
  return target
}

export function describeRecipeStep(step) {
  if (step.action === 'build') return 'build ' + (step.script || 'build.py') + (step.auto_render === false ? ' (no preview)' : '') + (step.views ? ' + views ' + step.views.join(', ') : '') + (step.lookdev ? ' with lookdev rig' : '')
  if (step.action === 'compare') return 'compare ' + step.pairs.length + ' reference/render pair(s)'
  if (step.action === 'render_views') return 'render ' + ((step.views || []).join(', ') || 'configured default views') + (step.size ? ' at ' + step.size + 'px' : '') + (step.engine ? ' (' + step.engine + ')' : '') + (step.lookdev ? ' with lookdev rig' : '')
  return 'export deliverables' + (step.basename ? ' as ' + step.basename : '')
}

/** Plan a recipe against current project state without writing anything. */
export async function planRecipe({ projectDir, recipe, config }) {
  const project = await loadProject(projectDir)
  const reference = await readReference(projectDir)
  const plan = await readPlan(projectDir)
  const paths = projectPaths(projectDir)
  let latest = { files: [] }
  if (project) latest = await collectLatestRenders(projectDir, project, config)
  const projectedViews = new Set(latest.files.map((file) => path.parse(file).name))
  let sceneAvailable = existsSync(paths.sceneBlend)
  const lookup = buildReferenceLookup(projectDir, reference)
  const steps = []
  const warnings = []
  for (let index = 0; index < recipe.steps.length; index += 1) {
    const step = recipe.steps[index]
    const missing = []
    if (step.action === 'build') {
      const script = step.script || 'build.py'
      if (!existsSync(path.join(projectDir, script))) missing.push(script + ' (build script not found)')
      if ((step.views || config.renderViews || []).includes('refcam') && !isRecord(plan?.camera)) missing.push('plan.camera (needed for refcam)')
      if (missing.length === 0) {
        sceneAvailable = true
        if (step.auto_render !== false) for (const view of (step.views || config.renderViews || [])) projectedViews.add(view)
      }
    } else if (step.action === 'compare') {
      if (!reference) missing.push('references/reference.json')
      for (let pairIndex = 0; pairIndex < step.pairs.length; pairIndex += 1) {
        const pair = step.pairs[pairIndex]
        try { resolveReferenceToken(pair.reference, projectDir, lookup) } catch (error) { missing.push('pairs[' + pairIndex + '].reference: ' + error.message) }
        try { resolveRenderToken(pair.render, projectDir, latest) } catch (error) {
          if (!projectedViews.has(String(pair.render).trim())) missing.push('pairs[' + pairIndex + '].render: ' + error.message)
        }
      }
    } else if (step.action === 'render_views') {
      if (!sceneAvailable) missing.push('scene.blend (run build first or add a build step)')
      if (step.views && step.views.includes('refcam') && !isRecord(plan?.camera)) missing.push('plan.camera (needed for refcam)')
      for (const view of (step.views || config.renderViews || [])) projectedViews.add(view)
    } else if (step.action === 'export') {
      if (!sceneAvailable) missing.push('scene.blend (run build first or add a build step)')
    }
    steps.push({ index: index + 1, action: step.action, summary: describeRecipeStep(step), ready: missing.length === 0, missing })
  }
  return { ready: steps.every((step) => step.ready), steps, warnings }
}
