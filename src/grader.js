/** Optional relative-only image grader helper: SSIM by default, LPIPS/CLIP only when available. */
import { existsSync } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import path from 'node:path'
import { runProcess } from './process.js'
import { isRecord, parseLastJsonObject, readJsonFile } from './util.js'
import { ensureProjectDir, loadProject, readReference, projectPaths } from './project.js'
import { findPython, scriptPath } from './runtime.js'
import { buildReferenceLookup, collectLatestRenders, resolveReferenceToken, resolveRenderToken } from './review.js'

export const GRADER_SCHEMA_VERSION = 1
export const GRADER_HISTORY_FILE = 'grader-history.json'
export const GRADER_METRICS = Object.freeze(['ssim', 'lpips', 'clip'])
export const GRADER_NOTE = 'Relative-only diagnostics for the same pair across iterations. Values are not fidelity, not an accuracy score, and there is no pass/fail threshold. The grader is optional and never closes acceptance gates.'

/** Path of the project-local grader history (reviews/grader-history.json). */
export function graderHistoryPath(projectDir) {
  return path.join(projectPaths(projectDir).reviewsDir, GRADER_HISTORY_FILE)
}

async function nextGraderReportPath(projectDir) {
  const reviewsDir = projectPaths(projectDir).reviewsDir
  await mkdir(reviewsDir, { recursive: true })
  let entries = []
  try { entries = await readdir(reviewsDir) } catch { entries = [] }
  let max = 0
  for (const entry of entries) {
    const match = /^grader-(\d+)\.json$/i.exec(entry)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return path.join(reviewsDir, `grader-${String(max + 1).padStart(2, '0')}.json`)
}

async function requireGraderPython(config, projectDir, signal) {
  const python = await findPython(config || {}, projectDir, signal)
  if (!python) throw new Error('Python 3.10+ interpreter not found. Set config.pythonPath (or env BLENDER_ANYTHING_PYTHON / PYTHON), then run blender_anything_run action=doctor.')
  return python
}

function normalizeMetricList(metrics) {
  if (metrics === undefined || metrics === null) return []
  let raw
  if (typeof metrics === 'string') raw = metrics.split(',')
  else if (Array.isArray(metrics)) raw = metrics.flatMap((item) => typeof item === 'string' ? item.split(',') : [item])
  else throw new Error('metrics must be an array of metric names or a comma-separated string')
  const names = []
  for (const item of raw) {
    if (typeof item !== 'string') throw new Error('metrics must contain string metric names: ' + GRADER_METRICS.join(', '))
    const name = item.trim().toLowerCase()
    if (!name) continue
    if (!GRADER_METRICS.includes(name)) throw new Error(`Unknown grader metric '${name}'. Supported metrics: ${GRADER_METRICS.join(', ')}`)
    if (!names.includes(name)) names.push(name)
  }
  if (names.length === 0) throw new Error('metrics must name at least one metric: ' + GRADER_METRICS.join(', '))
  return names
}

function absoluteFromProject(projectDir, file, where) {
  const resolved = path.isAbsolute(file) ? file : path.resolve(projectDir, file)
  if (!existsSync(resolved)) throw new Error(`${where} not found: ${resolved}`)
  return resolved
}

/**
 * Probe optional grader dependencies (torch, lpips, transformers) and metric availability.
 * Useful before requesting optional metrics; never installs or downloads anything.
 *
 * @param {{config?: object, projectDir?: string|null, rawProjectDir?: string|null, signal?: AbortSignal}} [options]
 * @returns {Promise<object>} probe payload with metrics, optionalDependencies and note
 */
export async function probeGrader(options = {}) {
  const { config = {}, signal } = options
  const rawDir = options.rawProjectDir || options.projectDir || null
  const projectDir = rawDir ? path.resolve(String(rawDir)) : null
  const python = await requireGraderPython(config, projectDir, signal)
  const proc = await runProcess({
    command: python,
    args: [scriptPath('ba_grader.py'), '--probe'],
    cwd: projectDir && existsSync(projectDir) ? projectDir : process.cwd(),
    timeoutMs: 60000,
    signal,
  })
  if (proc.aborted) throw signal?.reason ?? new Error('Aborted')
  const parsed = parseLastJsonObject(proc.stdout)
  if (proc.exitCode !== 0 || !parsed || parsed.ok !== true) {
    throw new Error(`Grader probe failed: ${parsed?.error || proc.stderr.trim().slice(-800) || `exit code ${proc.exitCode}`}`)
  }
  return parsed
}

/**
 * review action=grade: run the optional relative-only grader for reference/render pairs.
 * Writes a report under reviews/grader-NN.json and, by default, appends the run to
 * reviews/grader-history.json. Never changes acceptance gates or project state.
 *
 * @param {{rawProjectDir: string, pairs: Array<{reference: string, render: string, label?: string, key?: string}>, iteration?: number|null, metrics?: string[]|string|null, recordHistory?: boolean, reportPath?: string, disableOptional?: boolean, config?: object, signal?: AbortSignal}} options
 * @returns {Promise<object>} report fields (pairs, comparisons, skipped, capabilities, ...) plus action summary
 */
export async function graderAction(options) {
  const { rawProjectDir, pairs, config = {}, signal } = options
  const recordHistory = options.recordHistory !== false
  const projectDir = await ensureProjectDir(rawProjectDir)
  if (!Array.isArray(pairs) || pairs.length === 0) throw new Error('grade needs pairs: a non-empty array of {reference, render, label?, key?} objects')
  if (pairs.length > 6) throw new Error('A grader run accepts at most 6 pairs. Split the review into multiple calls.')
  const metricList = normalizeMetricList(options.metrics)
  const project = await loadProject(projectDir)
  const latest = await collectLatestRenders(projectDir, project, config)
  const reference = await readReference(projectDir)
  const lookup = buildReferenceLookup(projectDir, reference)
  const resolved = []
  for (let index = 0; index < pairs.length; index += 1) {
    const pair = pairs[index]
    if (!isRecord(pair)) throw new Error(`pairs[${index}] must be an object with reference and render`)
    const ref = resolveReferenceToken(pair.reference, projectDir, lookup)
    let renderToken = pair.render
    if ((renderToken === undefined || renderToken === null || renderToken === '') && typeof pair.label === 'string') {
      if (latest.files.some((file) => path.parse(file).name === pair.label)) renderToken = pair.label
    }
    const render = resolveRenderToken(renderToken, projectDir, latest)
    const labelGiven = typeof pair.label === 'string' && pair.label.trim().length > 0
    const label = labelGiven ? pair.label.trim() : `Pair ${index + 1}`
    let key
    const explicitKey = pair.key !== undefined && pair.key !== null ? pair.key : (pair.id !== undefined && pair.id !== null ? pair.id : null)
    if (explicitKey !== null) {
      if (typeof explicitKey !== 'string' || explicitKey.trim().length === 0) throw new Error(`pairs[${index}].key must be a non-empty string when present`)
      key = explicitKey.trim()
    } else if (labelGiven) {
      key = label
    } else {
      key = `${path.basename(ref)} -> ${path.basename(render)}`
    }
    resolved.push({
      key,
      label,
      reference: absoluteFromProject(projectDir, ref, `pairs[${index}].reference`),
      render: absoluteFromProject(projectDir, render, `pairs[${index}].render`),
    })
  }
  let iteration = options.iteration === undefined || options.iteration === null ? (Number.isInteger(latest.iteration) ? latest.iteration : null) : options.iteration
  if (iteration !== null && (!Number.isInteger(iteration) || iteration < 1)) throw new Error('iteration must be a positive integer when provided')
  const reportPath = options.reportPath
    ? (path.isAbsolute(options.reportPath) ? options.reportPath : path.resolve(projectDir, options.reportPath))
    : await nextGraderReportPath(projectDir)
  const historyPath = recordHistory ? graderHistoryPath(projectDir) : null
  const python = await requireGraderPython(config, projectDir, signal)
  const args = [
    scriptPath('ba_grader.py'), '--project-dir', projectDir,
    '--pairs-json', JSON.stringify(resolved), '--report', reportPath,
  ]
  if (iteration !== null) args.push('--iteration', String(iteration))
  if (metricList.length > 0) args.push('--metrics', metricList.join(','))
  if (historyPath) args.push('--history', historyPath)
  if (options.disableOptional === true) args.push('--disable-optional')
  const proc = await runProcess({ command: python, args, cwd: projectDir, timeoutMs: 300000, signal })
  if (proc.aborted) throw signal?.reason ?? new Error('Aborted')
  const report = parseLastJsonObject(proc.stdout)
  if (proc.exitCode !== 0 || !report || report.ok !== true) {
    throw new Error(`Grader run failed: ${report?.error || proc.stderr.trim().slice(-800) || `exit code ${proc.exitCode}`}`)
  }
  const computed = Array.isArray(report.metricsComputed) ? report.metricsComputed : []
  const skipped = Array.isArray(report.skipped) ? report.skipped : []
  const comparisons = Array.isArray(report.comparisons) ? report.comparisons : []
  const pairCount = Array.isArray(report.pairs) ? report.pairs.length : resolved.length
  const iterationText = iteration === null ? '' : ` at iteration ${iteration}`
  const computedText = computed.length > 0 ? `computed ${computed.join(', ')}` : 'no requested metric could be computed'
  let summary = `Graded ${pairCount} pair(s)${iterationText}: ${computedText}`
  if (skipped.length > 0) summary += `; skipped ${skipped.map((item) => item.metric).join(', ')} (soft-skipped; see skipped[].reason)`
  summary += `. ${comparisons.length} same-pair across-iteration comparison(s). Relative-only diagnostics, not a pass threshold.`
  if (!historyPath) summary += ' History was not recorded (recordHistory=false).'
  return {
    ...report,
    ok: true,
    action: 'grade',
    projectDir,
    reportPath,
    historyPath,
    recordHistory,
    summary,
    nextSteps: comparisons.length > 0
      ? ['Compare pairs[].metrics with comparisons[] for the same key; treat deltas as relative-only iteration trends, not fidelity or a gate.', 'Use the values alongside the visual review and defect ledger; they never close acceptance checks.']
      : ['Rerun grade at a later build iteration with history recorded to get same-pair comparison values.', 'Treat all grader values as relative-only diagnostics, not fidelity or a gate.'],
    note: report.note || GRADER_NOTE,
  }
}

/** Compact grader history state for status output, or null when no history exists. */
export async function graderHistorySummary(projectDir) {
  try {
    const historyPath = graderHistoryPath(projectDir)
    const raw = await readJsonFile(historyPath)
    if (raw === null) return null
    if (!isRecord(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.runs)) {
      return { path: historyPath, error: 'reviews/grader-history.json is not a schemaVersion 1 grader history file' }
    }
    const latest = raw.runs.length > 0 ? raw.runs[raw.runs.length - 1] : null
    return {
      path: historyPath,
      schemaVersion: raw.schemaVersion,
      runs: raw.runs.length,
      latest: isRecord(latest) ? {
        runId: latest.runId || null,
        at: latest.at || null,
        iteration: latest.iteration ?? null,
        metricsComputed: Array.isArray(latest.metricsComputed) ? latest.metricsComputed : [],
        pairCount: Array.isArray(latest.pairs) ? latest.pairs.length : 0,
        skipped: Array.isArray(latest.skipped) ? latest.skipped.length : 0,
      } : null,
      note: 'Grader history stores relative-only per-pair metrics across iterations; it is not a gate or numeric quality score.',
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}
