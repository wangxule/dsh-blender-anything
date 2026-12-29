/** Node orchestration for doctor, build, render and export actions. */
import { existsSync, statSync } from 'node:fs'
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { VIEWS, RENDER_ENGINES, PLUGIN_VERSION } from './constants.js'
import { runProcess, describeProcessFailure } from './process.js'
import { parseBaResult, tailText, formatDuration, nowIso, slugifyTitle, isRecord, readJsonFile, sha256File } from './util.js'
import { ensureProjectDir, loadProject, saveProject, readPlan, readReference, projectPaths, iterationLabel } from './project.js'
import { requireRuntime, scriptPath, doctor as environmentDoctor } from './runtime.js'
import { planStats, renderPlanMarkdown, knownReferenceIds } from './plan.js'
import { readGlbReadback } from './glb.js'
import { acquireBuildLock } from './build-lock.js'
import { probeSculta } from './sculta.js'
import { runBuildMeasure, runBuildEngineChecks, getEngineInfo, verifyEngineRuntime, ENGINE_RUNTIME_ENV } from './engine.js'
import { resolveContract, evaluateContract } from './contract.js'
import { createBuildEvidenceLock, refreshLockAfterRender, readEvidenceLock, currentLockSha256 } from './evidence-lock.js'

function newRunId(prefix) {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  return `${prefix}-${stamp}-${randomBytes(2).toString('hex')}`
}

function resolveProjectFile(projectDir, value, { fallback = null, mustExist = false } = {}) {
  const raw = value === undefined || value === null || value === '' ? fallback : value
  if (typeof raw !== 'string' || raw.trim().length === 0) throw new Error('Expected a file path')
  const candidate = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(projectDir, raw)
  const rel = path.relative(projectDir, candidate)
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`Path must stay inside the project directory: ${raw}`)
  if (mustExist && !existsSync(candidate)) throw new Error(`File not found: ${candidate}`)
  return candidate
}

function validateViews(views, fallback) {
  const list = views === undefined ? fallback : views
  if (!Array.isArray(list) || list.length === 0) throw new Error('views must be a non-empty array of view names')
  for (const view of list) {
    if (!VIEWS.includes(view)) throw new Error(`Unknown view ${JSON.stringify(view)}; valid views: ${VIEWS.join(', ')}`)
  }
  return [...new Set(list)]
}

function validateSize(size, fallback) {
  const value = size === undefined ? fallback : size
  if (!Number.isInteger(value) || value < 256 || value > 2048) throw new Error('size must be an integer between 256 and 2048')
  return value
}

/** Resolve the preview engine override against config.renderEngine. */
export function validateEngine(engine, fallback) {
  const value = engine === undefined ? fallback : engine
  if (typeof value !== 'string' || !RENDER_ENGINES.includes(value)) {
    throw new Error(`engine must be one of ${RENDER_ENGINES.join(', ')}; got ${JSON.stringify(value)}`)
  }
  return value
}

/** Resolve the optional lookdev override against config.renderLookdev. */
export function validateLookdev(lookdev, fallback) {
  const value = lookdev === undefined ? fallback : lookdev
  if (typeof value !== 'boolean') throw new Error(`lookdev must be a boolean; got ${JSON.stringify(value)}`)
  return value
}

/** Supported opt-in QA shading passes for build and render. */
export const QA_STYLES = ['clay', 'wire']

/** Resolve the optional QA shading pass; null/undefined means normal rendering. */
export function validateQaStyle(qaStyle, fallback = null) {
  const value = qaStyle === undefined ? fallback : qaStyle
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || !QA_STYLES.includes(value)) {
    throw new Error(`qaStyle must be one of ${QA_STYLES.join(', ')} or null; got ${JSON.stringify(qaStyle)}`)
  }
  return value
}

const LOOKDEV_HDRI_EXTENSIONS = ['.hdr', '.exr', '.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff']

/** Resolve an optional local HDRI path for the lookdev world (never downloaded). */
export function validateLookdevHdri(lookdevHdri, projectDir) {
  if (lookdevHdri === undefined || lookdevHdri === null || lookdevHdri === '') return null
  if (typeof lookdevHdri !== 'string') throw new Error(`lookdevHdri must be a local file path string; got ${JSON.stringify(lookdevHdri)}`)
  const value = lookdevHdri.trim()
  if (!value) throw new Error('lookdevHdri must be a non-empty local file path')
  const candidate = path.isAbsolute(value) ? path.resolve(value) : path.resolve(projectDir, value)
  if (!existsSync(candidate) || !statSync(candidate).isFile()) throw new Error(`lookdevHdri file not found: ${candidate}`)
  const extension = path.extname(candidate).toLowerCase()
  if (!LOOKDEV_HDRI_EXTENSIONS.includes(extension)) {
    throw new Error(`lookdevHdri must be a local equirectangular image (${LOOKDEV_HDRI_EXTENSIONS.join(', ')}); got ${JSON.stringify(extension || 'no extension')}`)
  }
  return candidate
}

function statsFromReport(report) {
  return isRecord(report?.stats) ? report.stats : null
}

function readResultError(parsed, processResult) {
  const base = parsed && typeof parsed.error === 'string' && parsed.error.length > 0 ? parsed.error : null
  return base || describeProcessFailure(processResult) || 'Blender action did not report success'
}

export async function doctorAction(config, options = {}) {
  const { rawProjectDir = null, signal } = options
  let projectDir = null
  if (typeof rawProjectDir === 'string' && rawProjectDir.trim()) projectDir = path.resolve(rawProjectDir)
  const result = await environmentDoctor(config, { projectDir, signal })
  let sculta
  try { sculta = await probeSculta(config, { signal }) } catch (error) { sculta = { available: false, skipped: false, path: null, version: null, reason: error instanceof Error ? error.message : String(error), durationMs: 0 } }
  const scultaCheck = {
    name: 'sculta', required: false, ok: sculta.available === true,
    detail: sculta.available === true
      ? `optional external backend: Sculta ${sculta.version || '(version unknown)'} at ${sculta.path}`
      : `optional external backend: ${sculta.reason || 'not available'}`,
  }
  const warnings = [...(Array.isArray(result.warnings) ? result.warnings : [])]
  if (sculta.available !== true && sculta.skipped !== true) warnings.push('Optional Sculta backend is unavailable: ' + (sculta.reason || 'unknown error'))
  const sharedRuntimeRequested = Boolean(typeof process.env[ENGINE_RUNTIME_ENV] === 'string' && process.env[ENGINE_RUNTIME_ENV].trim())
  let runtimeKind = sharedRuntimeRequested ? 'shared' : 'vendored'
  let precisionEngineInfo = null
  let precisionEngineCheck
  try {
    precisionEngineInfo = getEngineInfo(true)
    const integrity = verifyEngineRuntime()
    runtimeKind = precisionEngineInfo?.source === 'shared' ? 'shared' : 'vendored'
    precisionEngineCheck = {
      name: 'precisionEngine', required: true, ok: integrity.ok === true,
      detail: integrity.ok === true
        ? `${runtimeKind} dsh_blender_runtime ${precisionEngineInfo.version || precisionEngineInfo.kernelVersion || '(version unknown)'} · ${precisionEngineInfo.fileCount || '?'} files · ${precisionEngineInfo.treeDigest}`
        : `${runtimeKind} runtime failed integrity verification: ${(integrity.errors || []).slice(0, 4).join('; ')}`,
    }
    if (integrity.ok !== true) warnings.push('Precision engine runtime failed verification: ' + (integrity.errors || []).slice(0, 4).join('; '))
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    precisionEngineCheck = { name: 'precisionEngine', required: true, ok: false, detail: `${runtimeKind} runtime could not be loaded: ${reason}` }
    warnings.push('Precision engine runtime could not be loaded: ' + reason)
  }
  const checks = [...(Array.isArray(result.checks) ? result.checks : []), precisionEngineCheck, scultaCheck]
  const ok = checks.filter((check) => check.required).every((check) => check.ok)
  const failedRequired = checks.filter((check) => check.required && !check.ok).map((check) => check.name)
  const engineFailed = failedRequired.includes('precisionEngine')
  let summary
  if (!ok) {
    const envFailed = failedRequired.filter((name) => name !== 'precisionEngine')
    if (!result.ok && engineFailed) summary = `${result.summary || 'Environment is not ready.'} Additional failed required check(s): ${envFailed.concat('precisionEngine').join(', ')}.`
    else summary = 'Environment is not ready: ' + failedRequired.join(', ') + ' failed.' + (!result.ok ? ' ' + (result.summary || '') : '')
  } else summary = result.summary
  let nextSteps = Array.isArray(result.nextSteps) ? [...result.nextSteps] : []
  if (engineFailed) {
    const hint = `Repair the selected precision runtime or unset/fix ${ENGINE_RUNTIME_ENV}, then run action=doctor again.`
    nextSteps = result.ok ? [hint] : [hint, ...nextSteps]
  }
  return { ...result, ok, summary, sculta, precisionEngine: precisionEngineInfo, checks, warnings, nextSteps, action: 'doctor', ...(projectDir ? { projectDir } : {}) }
}

async function prevalidateRefcam(projectDir, views) {
  if (!Array.isArray(views) || !views.includes('refcam')) return
  const plan = await readPlan(projectDir)
  if (!isRecord(plan?.camera)) {
    throw new Error('views includes "refcam" but plan.camera is missing. Add plan.camera {position_m, look_at_m, focal_length_mm, source, confidence} and save the plan first.')
  }
}

async function renderSceneInternal({ projectDir, project, blendFile, views, size, iteration, engine, lookdev = false, qaStyle = null, lookdevHdri = null, config, signal, logPath }) {
  const runtime = await requireRuntime(config, projectDir, signal)
  const renderDir = path.join(projectPaths(projectDir).rendersDir, iterationLabel(iteration))
  await mkdir(renderDir, { recursive: true })
  const args = ['-b', '--factory-startup', blendFile, '--python-exit-code', '1', '-P', scriptPath('ba_blender.py'), '--', 'render', '--outdir', renderDir, '--views', views.join(','), '--size', String(size), '--engine', engine]
  if (lookdev) args.push('--lookdev')
  if (lookdevHdri) args.push('--lookdev-hdri', lookdevHdri)
  if (qaStyle) args.push('--qa-style', qaStyle)
  if (views.includes('refcam')) {
    const plan = await readPlan(projectDir)
    if (!isRecord(plan?.camera)) {
      throw new Error('views includes "refcam" but plan.camera is missing. Add plan.camera {position_m, look_at_m, focal_length_mm, source, confidence} and save the plan first.')
    }
    args.push('--refcam-json', JSON.stringify(plan.camera))
  }
  const started = Date.now()
  const proc = await runProcess({ command: runtime.blender, args, cwd: projectDir, env: { BA_PROJECT_DIR: projectDir }, timeoutMs: config.blenderTimeoutSeconds * 1000, signal, logPath })
  if (proc.aborted) throw signal?.reason ?? new Error('Aborted')
  const parsed = parseBaResult(proc.stdout)
  const reportPath = path.join(renderDir, 'report.json')
  const report = await readJsonFile(reportPath)
  const success = proc.exitCode === 0 && parsed?.ok !== false && isRecord(report)
  const warnings = []
  if (!success) warnings.push(readResultError(parsed, proc))
  const rendered = success && Array.isArray(report.views)
    ? report.views.map((view) => ({ name: view.name, path: path.resolve(renderDir, view.path || `${view.name}.png`) })).filter((view) => existsSync(view.path))
    : []
  if (success && rendered.length !== views.length) warnings.push(`Expected ${views.length} render views but found ${rendered.length}`)
  return {
    ok: success && rendered.length > 0,
    renderDir,
    reportPath: success ? reportPath : null,
    renders: rendered,
    report,
    engineId: isRecord(report) ? (report.engine ?? null) : null,
    lookdev: isRecord(report) ? report.lookdev === true : false,
    qaStyle: isRecord(report) ? (report.qaStyle ?? qaStyle ?? null) : (qaStyle ?? null),
    lookdevHdri: isRecord(report) ? (report.lookdevHdri ?? lookdevHdri ?? null) : (lookdevHdri ?? null),
    stats: statsFromReport(report),
    warnings,
    logPath,
    exitCode: proc.exitCode,
    timedOut: proc.timedOut,
    durationMs: Date.now() - started,
    logTail: tailText((proc.stdout || '') + '\n' + (proc.stderr || ''), 2500),
    error: success ? null : readResultError(parsed, proc),
  }
}

export async function buildAction(options) {
  const { rawProjectDir, script = 'build.py', autoRender = true, views, size, engine, lookdev, qaStyle, lookdevHdri, timeoutMs, config, signal } = options
  const projectDir = await ensureProjectDir(rawProjectDir)
  const project = await loadProject(projectDir)
  if (!project) throw new Error(`No project.json in ${projectDir}. Call blender_anything_ingest first to create the project.`)
  const paths = projectPaths(projectDir)
  const scriptFile = resolveProjectFile(projectDir, script, { fallback: 'build.py', mustExist: true })
  const effectiveViews = validateViews(views, config.renderViews)
  if (autoRender) await prevalidateRefcam(projectDir, effectiveViews)
  const effectiveSize = validateSize(size, config.renderSize)
  const requestedEngine = validateEngine(engine, config.renderEngine)
  const useQaStyle = validateQaStyle(qaStyle)
  const hdriPath = validateLookdevHdri(lookdevHdri, projectDir)
  const requestedLookdev = validateLookdev(lookdev, config.renderLookdev)
  if (useQaStyle && (requestedLookdev || hdriPath !== null)) {
    throw new Error(`qaStyle '${useQaStyle}' cannot be combined with lookdev: a QA pass uses Workbench shading and ignores scene lighting. Run the QA pass without lookdev or lookdevHdri.`)
  }
  const useLookdev = requestedLookdev || hdriPath !== null
  const effectiveEngine = useQaStyle ? 'workbench' : (useLookdev ? 'eevee' : requestedEngine)
  let timeoutSeconds
  if (timeoutMs === undefined) timeoutSeconds = config.blenderTimeoutSeconds
  else {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 3600000) throw new Error('timeout_ms must be between 1000 and 3600000')
    timeoutSeconds = Math.ceil(timeoutMs / 1000)
  }
  const runtime = await requireRuntime(config, projectDir, signal)

  let lock
  try {
    lock = await acquireBuildLock(projectDir, { timeoutMs: timeoutSeconds * 1000 })
  } catch (error) {
    if (error?.code !== 'BUILD_BUSY') throw error
    return {
      ok: false, action: 'build', projectDir, code: 'BUILD_BUSY',
      summary: `Build not started: ${error.message}`,
      warnings: [`${error.message} No build was started.`],
      nextSteps: ['Wait for the running build to finish (do not delete a fresh .build.lock), then call blender_anything_run action=build again.'],
    }
  }
  try {
  const nextIteration = (Number.isInteger(project.iteration) ? project.iteration : 0) + 1
  const runId = newRunId('build')
  const runDir = path.join(paths.runsDir, runId)
  const logPath = path.join(runDir, 'build.log')
  await mkdir(runDir, { recursive: true })
  const scriptSnapshotPath = path.join(runDir, path.basename(scriptFile))
  await copyFile(scriptFile, scriptSnapshotPath)
  const scriptSha256 = await sha256File(scriptSnapshotPath)
  const scriptSnapshot = path.relative(projectDir, scriptSnapshotPath).split(path.sep).join('/')
  const args = ['-b', '--factory-startup', '--python-exit-code', '1', '-P', scriptPath('ba_blender.py'), '--', 'build', '--script', scriptFile, '--scene', paths.sceneBlend, '--project-dir', projectDir]
  const started = Date.now()
  const proc = await runProcess({ command: runtime.blender, args, cwd: projectDir, env: { BA_PROJECT_DIR: projectDir, BA_SCENE_PATH: paths.sceneBlend, BA_ITERATION: String(nextIteration) }, timeoutMs: timeoutSeconds * 1000, signal, logPath })
  if (proc.aborted) throw signal?.reason ?? new Error('Aborted')
  const parsed = parseBaResult(proc.stdout)
  const parsedWarnings = Array.isArray(parsed?.warnings) ? parsed.warnings.filter((warning) => typeof warning === 'string') : []
  const warnings = [...parsedWarnings]
  if (useQaStyle && autoRender && requestedEngine !== 'workbench') warnings.push(`qaStyle '${useQaStyle}' uses the Workbench engine; ignored the requested engine '${requestedEngine}' for this QA pass.`)
  const buildOk = proc.exitCode === 0 && parsed?.ok === true && existsSync(paths.sceneBlend)
  let renderResult = null
  if (buildOk && autoRender) {
    renderResult = await renderSceneInternal({
      projectDir, project, blendFile: paths.sceneBlend, views: effectiveViews, size: effectiveSize, engine: effectiveEngine, lookdev: useLookdev,
      qaStyle: useQaStyle, lookdevHdri: hdriPath,
      iteration: nextIteration, config, signal, logPath: path.join(runDir, 'render.log'),
    })
    warnings.push(...renderResult.warnings)
  }
  const stats = parsed?.stats || renderResult?.stats || null
  let engineMeasure = null
  let precisionEngine = null
  if (buildOk) {
    try {
      const measured = await runBuildMeasure({
        projectDir, scenePath: paths.sceneBlend, buildRunId: runId, iteration: nextIteration,
        blenderPath: runtime.blender, timeoutMs: timeoutSeconds * 1000, signal,
        logPath: path.join(runDir, 'engine-measure.log'),
      })
      engineMeasure = measured.summary
      precisionEngine = measured.precisionEngine
      warnings.push(...measured.warnings)
      if (isRecord(stats)) stats.engineMeasure = measured.summary
    } catch (error) {
      if (signal?.aborted) throw error
      const message = error instanceof Error ? error.message : String(error)
      warnings.push(`Precision engine measurement failed before receipt creation: ${message}`)
    }
  }
  let engineChecks = []
  let plan = null
  let reference = null
  if (buildOk) {
    try { plan = await readPlan(projectDir) } catch (error) { warnings.push(`Could not read plan.json for contract checks: ${error instanceof Error ? error.message : String(error)}`) }
    try { reference = await readReference(projectDir) } catch (error) { warnings.push(`Could not read references/reference.json for contract checks: ${error instanceof Error ? error.message : String(error)}`) }
    if (isRecord(plan) && plan.contract !== undefined) {
      let contractResult = null
      try {
        contractResult = resolveContract(plan.contract, plan, { knownReferenceIds: reference ? knownReferenceIds(reference) : null })
      } catch (error) {
        warnings.push(`Could not validate plan.contract: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (contractResult && !contractResult.ok) {
        warnings.push("Plan contract is invalid; contract engineChecks were not run: " + contractResult.errors.slice(0, 8).join(" "))
      } else if (contractResult?.ok) {
        warnings.push(...contractResult.warnings)
        const buildEngineChecks = contractResult.contract.engineChecks.filter((check) => check.stage !== 'review')
        if (buildEngineChecks.length > 0) {
          try {
            const executed = await runBuildEngineChecks({
              projectDir, scenePath: paths.sceneBlend, buildRunId: runId, iteration: nextIteration,
              checks: buildEngineChecks, blenderPath: runtime.blender,
              timeoutMs: timeoutSeconds * 1000, signal, logPath: path.join(runDir, 'engine-checks.log'),
            })
            engineChecks = executed.summaries
            warnings.push(...executed.warnings)
            if (!precisionEngine) precisionEngine = executed.precisionEngine
          } catch (error) {
            if (signal?.aborted) throw error
            warnings.push(`Precision engine checks failed before receipt creation: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
      }
    }
  }
  if (isRecord(stats)) {
    if (engineMeasure) stats.engineMeasure = engineMeasure
    if (engineChecks.length > 0) stats.engineChecks = engineChecks
  }
  const durationMs = Date.now() - started
  const buildSummary = {
    runId, iteration: nextIteration, script: path.relative(projectDir, scriptFile).split(path.sep).join('/'),
    scriptSha256, scriptSnapshot,
    ok: buildOk, exitCode: proc.exitCode, timedOut: proc.timedOut, at: nowIso(),
    durationMs, logPath: path.relative(projectDir, logPath).split(path.sep).join('/'),
    renderDir: renderResult ? path.relative(projectDir, renderResult.renderDir).split(path.sep).join('/') : null,
    reportPath: renderResult ? path.relative(projectDir, renderResult.reportPath).split(path.sep).join('/') : null,
    renders: renderResult ? renderResult.renders.map((r) => path.relative(projectDir, r.path).split(path.sep).join('/')) : [],
    stats,
    engineMeasure,
    engineChecks,
    precisionEngine,
    engine: effectiveEngine,
    engineId: renderResult?.engineId ?? null,
    lookdev: useLookdev,
    lookdevHdri: hdriPath,
    qaStyle: useQaStyle,
    warnings,
  }
  const runSummaryPath = path.join(runDir, 'summary.json')
  const runSummary = { action: 'build', ...buildSummary, stats, logTail: tailText((proc.stdout || '') + '\n' + (proc.stderr || ''), 4000) }
  if (buildOk) {
    await writeRunSummary(runDir, runSummary)
    let sealedLock = null
    try {
      const sealed = await createBuildEvidenceLock({
        projectDir, iteration: nextIteration, buildRunId: runId, scriptPath: scriptFile, scriptSha256,
        buildReportPath: runSummaryPath,
        renderReportPath: renderResult?.ok ? renderResult.reportPath : null,
        renders: renderResult?.ok ? renderResult.renders.map((render) => render.path) : [],
        engineMeasure, engineChecks, stats, precisionEngine, plan, reference, warnings,
      })
      sealedLock = { path: path.relative(projectDir, sealed.lockPath).split(path.sep).join('/'), sha256: sealed.lockSha256 }
      warnings.push(...sealed.warnings)
      buildSummary.warnings = warnings
    } catch (error) {
      warnings.push(`Evidence lock creation failed: ${error instanceof Error ? error.message : String(error)}`)
      buildSummary.warnings = warnings
    }
    buildSummary.lock = sealedLock
    if (!sealedLock) await writeRunSummary(runDir, { ...runSummary, warnings, lock: null })
    project.iteration = nextIteration
    project.latestBuild = buildSummary
    await saveProject(projectDir, project)
  } else {
    project.latestBuild = { ...buildSummary, ok: false }
    await saveProject(projectDir, project)
    await writeRunSummary(runDir, runSummary)
  }
  if (!buildOk) {
    const reason = proc.timedOut ? `timed out after ${timeoutSeconds} s` : readResultError(parsed, proc)
    return {
      ok: false, action: 'build', projectDir, runId, iteration: nextIteration, script: scriptFile, scriptSha256, scriptSnapshot: scriptSnapshotPath,
      summary: `Build iteration ${nextIteration} failed: ${reason}. No new renders were saved.`,
      exitCode: proc.exitCode, timedOut: proc.timedOut, durationMs,
      logPath, logTail: tailText((proc.stdout || '') + '\n' + (proc.stderr || ''), 3500),
      scenePath: paths.sceneBlend, renderDir: null, reportPath: null, renders: [], stats: null, warnings,
      engine: effectiveEngine, engineId: null, lookdev: useLookdev, lookdevHdri: hdriPath, qaStyle: useQaStyle,
      nextSteps: [`Read the build log at ${logPath} for the traceback.`, 'Fix build.py, then call blender_anything_run action=build again.'],
    }
  }
  const statsText = stats ? ` ${stats.objectCount} objects, ${stats.triangleCount} triangles.` : ''
  const audit = stats && isRecord(stats.meshAudit) ? stats.meshAudit : null
  const auditText = audit ? (audit.ok ? ' Mesh QA clean.' : ` Mesh QA: ${Array.isArray(audit.warnings) ? audit.warnings.length : 0} warning(s).`) : ''
  const lookdevText = useLookdev && renderResult?.ok ? (hdriPath ? ' Lookdev studio rig used (temporary) with a local HDRI world.' : ' Lookdev studio rig used (temporary).') : ''
  const qaNames = useQaStyle ? effectiveViews.map((view) => `${useQaStyle}-${view}`) : []
  const qaText = useQaStyle && renderResult?.ok ? ` QA pass: ${useQaStyle} shading; style-prefixed view names ${qaNames.join(', ')}.` : ''
  const renderText = renderResult && renderResult.ok ? ` Rendered ${renderResult.renders.length} view(s) to ${renderResult.renderDir}.` : (autoRender ? ' Preview render did not complete; see warnings.' : ' Automatic preview render was skipped.')
  const nextSteps = []
  if (audit && audit.ok === false) nextSteps.push('Review the meshAudit warnings (non-manifold edges, degenerate faces, loose vertices, materials, negative scale) and fix build.py before export.')
  if (renderResult && renderResult.ok) {
    nextSteps.push(`Inspect the new renders with read_image: ${renderResult.renders.map((r) => r.path).join(', ')}`)
    if (useQaStyle) nextSteps.push(`Compare the QA pass by view name: ${qaNames.join(', ')} (for example { reference: "image-01", render: "${qaNames[0]}" }). QA renders replace latestBuild.renders for this iteration; normal render files are untouched on disk.`)
    nextSteps.push('Call blender_anything_review action=compare with reference/render pairs to build a side-by-side sheet before changing the model again.')
  } else if (autoRender) {
    nextSteps.push('Call blender_anything_run action=render after fixing the render problem, or inspect the log.')
  }
  return {
    ok: true, action: 'build', projectDir, runId, iteration: nextIteration, script: scriptFile, scriptSha256, scriptSnapshot: scriptSnapshotPath,
    summary: `Build iteration ${nextIteration} succeeded in ${formatDuration(durationMs)}.${statsText}${auditText}${renderText}${lookdevText}${qaText}`,
    exitCode: proc.exitCode, timedOut: false, durationMs, logPath,
    scenePath: paths.sceneBlend,
    renderDir: renderResult?.renderDir || null,
    reportPath: renderResult?.reportPath || null,
    renders: renderResult?.renders?.map((r) => r.path) || [],
    stats, warnings, nextSteps,
    engineMeasure,
    engineChecks,
    precisionEngine,
    lock: buildSummary.lock,
    engine: effectiveEngine, engineId: renderResult?.engineId ?? null, lookdev: useLookdev, lookdevHdri: hdriPath, qaStyle: useQaStyle,
  }
  } finally {
    await lock.release()
  }
}

async function writeRunSummary(runDir, value) {
  try { await writeTextJson(path.join(runDir, 'summary.json'), value) } catch { /* run logs are best-effort */ }
}

async function writeTextJson(filePath, value) {
  const { writeJsonFile } = await import('./util.js')
  await writeJsonFile(filePath, value)
}

export async function renderAction(options) {
  const { rawProjectDir, blend, views, size, iteration, engine, lookdev, qaStyle, lookdevHdri, config, signal } = options
  const projectDir = await ensureProjectDir(rawProjectDir)
  const project = await loadProject(projectDir)
  const paths = projectPaths(projectDir)
  const blendFile = resolveProjectFile(projectDir, blend, { fallback: 'scene.blend', mustExist: true })
  const effectiveViews = validateViews(views, config.renderViews)
  await prevalidateRefcam(projectDir, effectiveViews)
  const effectiveSize = validateSize(size, config.renderSize)
  const requestedEngine = validateEngine(engine, config.renderEngine)
  const useQaStyle = validateQaStyle(qaStyle)
  const hdriPath = validateLookdevHdri(lookdevHdri, projectDir)
  const requestedLookdev = validateLookdev(lookdev, config.renderLookdev)
  if (useQaStyle && (requestedLookdev || hdriPath !== null)) {
    throw new Error(`qaStyle '${useQaStyle}' cannot be combined with lookdev: a QA pass uses Workbench shading and ignores scene lighting. Run the QA pass without lookdev or lookdevHdri.`)
  }
  const useLookdev = requestedLookdev || hdriPath !== null
  const effectiveEngine = useQaStyle ? 'workbench' : (useLookdev ? 'eevee' : requestedEngine)
  const chosenIteration = iteration === undefined ? Math.max(1, Number.isInteger(project?.iteration) ? project.iteration : 1) : iteration
  if (!Number.isInteger(chosenIteration) || chosenIteration < 1 || chosenIteration > 999) throw new Error('iteration must be an integer between 1 and 999')
  const runId = newRunId('render')
  const logPath = path.join(paths.runsDir, runId, 'render.log')
  const result = await renderSceneInternal({ projectDir, project, blendFile, views: effectiveViews, size: effectiveSize, engine: effectiveEngine, lookdev: useLookdev, qaStyle: useQaStyle, lookdevHdri: hdriPath, iteration: chosenIteration, config, signal, logPath })
  const warnings = [...result.warnings]
  if (project && project.latestBuild && project.latestBuild.iteration === chosenIteration && result.ok) {
    project.latestBuild.renderDir = path.relative(projectDir, result.renderDir).split(path.sep).join('/')
    project.latestBuild.reportPath = path.relative(projectDir, result.reportPath).split(path.sep).join('/')
    project.latestBuild.renders = result.renders.map((r) => path.relative(projectDir, r.path).split(path.sep).join('/'))
    if (result.stats) {
      const mergedStats = { ...result.stats }
      if (project.latestBuild.engineMeasure) mergedStats.engineMeasure = project.latestBuild.engineMeasure
      if (Array.isArray(project.latestBuild.engineChecks)) mergedStats.engineChecks = project.latestBuild.engineChecks
      project.latestBuild.stats = mergedStats
    }
    project.latestBuild.engine = effectiveEngine
    project.latestBuild.engineId = result.engineId
    project.latestBuild.lookdev = useLookdev
    project.latestBuild.lookdevHdri = hdriPath
    project.latestBuild.qaStyle = useQaStyle
    await saveProject(projectDir, project)
    if (existsSync(paths.lockJson)) {
      try {
        const refreshed = await refreshLockAfterRender({
          projectDir, iteration: chosenIteration,
          renders: result.renders.map((r) => r.path), renderReportPath: result.reportPath,
        })
        if (Array.isArray(refreshed.warnings)) warnings.push(...refreshed.warnings)
      } catch (error) {
        warnings.push(`Evidence lock could not be refreshed for this render: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  await writeRunSummary(path.dirname(logPath), { action: 'render', ok: result.ok, runId, iteration: chosenIteration, at: nowIso(), engine: effectiveEngine, engineId: result.engineId, lookdevHdri: hdriPath, qaStyle: useQaStyle, renders: result.renders.map((r) => r.path), logPath })
  if (useQaStyle && requestedEngine !== 'workbench') warnings.push(`qaStyle '${useQaStyle}' uses the Workbench engine; ignored the requested engine '${requestedEngine}' for this QA pass.`)
  if (!result.ok) {
    return {
      ok: false, action: 'render', projectDir, runId, iteration: chosenIteration, logPath,
      summary: `Render failed: ${result.error || 'unknown render error'}.`,
      exitCode: result.exitCode, timedOut: result.timedOut, durationMs: result.durationMs,
      renderDir: result.renderDir, reportPath: null, renders: [], stats: null, warnings,
      logTail: result.logTail, nextSteps: [`Read ${logPath} for details.`, 'Fix the scene and call blender_anything_run action=render again.'],
      engine: effectiveEngine, engineId: null, lookdev: useLookdev, lookdevHdri: hdriPath, qaStyle: useQaStyle,
    }
  }
  const qaNames = useQaStyle ? effectiveViews.map((view) => `${useQaStyle}-${view}`) : []
  const lookdevText = useLookdev ? (hdriPath ? ' Lookdev studio rig used (temporary) with a local HDRI world.' : ' Lookdev studio rig used (temporary).') : ''
  const qaText = useQaStyle ? ` QA pass: ${useQaStyle} shading; style-prefixed view names ${qaNames.join(', ')}.` : ''
  const nextSteps = [`Inspect the renders with read_image: ${result.renders.map((r) => r.path).join(', ')}`, 'Call blender_anything_review action=compare to compare them with the reference.']
  if (useQaStyle) nextSteps.push(`Compare the QA pass by view name: ${qaNames.join(', ')} (for example { reference: "image-01", render: "${qaNames[0]}" }). QA renders replace latestBuild.renders for this iteration; normal render files are untouched on disk.`)
  return {
    ok: true, action: 'render', projectDir, runId, iteration: chosenIteration, logPath,
    summary: `Rendered ${result.renders.length} view(s) for iteration ${chosenIteration} in ${formatDuration(result.durationMs)} to ${result.renderDir}.${lookdevText}${qaText}`,
    exitCode: result.exitCode, timedOut: false, durationMs: result.durationMs,
    renderDir: result.renderDir, reportPath: result.reportPath, renders: result.renders.map((r) => r.path), stats: result.stats,
    warnings,
    engine: effectiveEngine, engineId: result.engineId, lookdev: useLookdev, lookdevHdri: hdriPath, qaStyle: useQaStyle,
    nextSteps,
  }
}

function evidenceSummary(plan) {
  if (!isRecord(plan)) return null
  return { ...planStats(plan), scale: { status: plan.scale?.status || 'unknown', basis: plan.scale?.basis || null } }
}

function evidenceAndContractReport(contract, evidence) {
  const lines = []
  lines.push('## Evidence lock')
  lines.push('')
  if (evidence?.lock) {
    lines.push('- Lock: ' + evidence.lock.path + ' (sha256 ' + evidence.lock.sha256 + ')')
    if (evidence.lock.iteration !== null && evidence.lock.iteration !== undefined) {
      lines.push('- Build iteration: ' + evidence.lock.iteration + (evidence.lock.buildRunId ? ' (run ' + evidence.lock.buildRunId + ')' : ''))
    }
    if (evidence.precisionEngine) {
      const engine = evidence.precisionEngine
      const name = [engine.name, engine.version].filter(Boolean).join(' ')
      if (name) lines.push('- Precision engine: ' + name)
      if (engine.kernelVersion) lines.push('- Runtime kernel: ' + engine.kernelVersion)
      if (engine.treeDigest) lines.push('- Runtime tree: ' + engine.treeDigest)
      if (engine.manifestSha256) lines.push('- Runtime manifest sha256: ' + engine.manifestSha256)
    }
  } else {
    lines.push('- No evidence lock was present at export time.')
  }
  if (evidence?.review) {
    lines.push('- Review: ' + (evidence.review.pairCount ?? '?') + ' pair(s); lock-bound=' + (evidence.review.lockSha256 ? 'yes' : 'no') + '.')
    if (evidence.review.report) lines.push('- Review report: ' + evidence.review.report)
    if (evidence.review.sheet) lines.push('- Review sheet: ' + evidence.review.sheet)
  }
  lines.push('')
  if (!contract) {
    lines.push('No plan contract was declared; contract checks were not enforced for this export.')
    lines.push('')
    return lines
  }
  lines.push('## Plan contract')
  lines.push('')
  lines.push('- Acceptance: ' + (contract.acceptance || 'strict (validated)') + '; result: ' + (contract.ok ? 'met' : 'not met'))
  if (Array.isArray(contract.requiredChecks) && contract.requiredChecks.length > 0) lines.push('- Required checks: ' + contract.requiredChecks.join(', '))
  if (Array.isArray(contract.requiredParts) && contract.requiredParts.length > 0) lines.push('- Required parts: ' + contract.requiredParts.join(', '))
  if (contract.toleranceMm !== null && contract.toleranceMm !== undefined) lines.push('- Tolerance: ' + contract.toleranceMm + ' mm')
  if (Array.isArray(contract.checks) && contract.checks.length > 0) {
    lines.push('')
    lines.push('### Checks')
    lines.push('')
    for (const check of contract.checks) lines.push('- ' + check.name + ': ' + (check.ok ? 'pass' : 'fail'))
  }
  if (Array.isArray(contract.errors) && contract.errors.length > 0) {
    lines.push('')
    lines.push('### Contract errors')
    lines.push('')
    for (const error of contract.errors.slice(0, 60)) lines.push('- ' + error)
    if (contract.errors.length > 60) lines.push('- ... ' + (contract.errors.length - 60) + ' more')
  }
  if (contract.coverage) {
    lines.push('')
    lines.push('### Coverage')
    lines.push('')
    lines.push('- ' + JSON.stringify(contract.coverage))
  }
  if (Array.isArray(contract.notHeld) && contract.notHeld.length > 0) {
    lines.push('')
    lines.push('### Not held by this contract')
    lines.push('')
    for (const item of contract.notHeld) lines.push('- ' + item)
  }
  lines.push('')
  return lines
}

function buildDeliveryReport({ title, slug, blendName, glbName, stats, plan, reference, warnings, glbReadback, contract = null, evidence = null }) {
  const lines = []
  lines.push(`# ${title}`)
  lines.push('')
  lines.push(`Deliverable files: \`${blendName}\` (Blender scene) and \`${glbName}\` (self-contained glTF binary).`)
  lines.push('')
  if (plan) {
    lines.push(renderPlanMarkdown(plan).replace(/^# Modeling plan — .*$/m, '## Modeling plan'))
  } else {
    lines.push('## Modeling plan')
    lines.push('')
    lines.push('No saved plan.json was present at export time, so this delivery has no evidence ledger.')
    lines.push('')
  }
  lines.push(...evidenceAndContractReport(contract, evidence))
  lines.push('## Scene statistics')
  lines.push('')
  if (stats) {
    lines.push(`- Objects: ${stats.objectCount ?? 'unknown'}`)
    lines.push(`- Mesh objects: ${stats.meshCount ?? 'unknown'}`)
    lines.push(`- Vertices: ${stats.vertexCount ?? 'unknown'}`)
    lines.push(`- Triangles: ${stats.triangleCount ?? 'unknown'}`)
    lines.push(`- Materials: ${stats.materialCount ?? 'unknown'}`)
    lines.push(`- Collections: ${Array.isArray(stats.collections) ? stats.collections.length : 'unknown'}`)
  } else {
    lines.push('Scene statistics were not available at export time.')
  }
  lines.push('')
  if (glbReadback?.ok) {
    lines.push('## GLB readback')
    lines.push('')
    lines.push(`- Container: glTF ${glbReadback.version}; generator: ${glbReadback.generator || 'unknown'}`)
    lines.push(`- Scenes: ${glbReadback.sceneCount}; nodes: ${glbReadback.nodeCount}; meshes: ${glbReadback.meshCount}; primitives: ${glbReadback.primitiveCount}; indexed triangles: ${glbReadback.triangleCount}`)
    lines.push(`- Materials: ${glbReadback.materialCount}; textures: ${glbReadback.textureCount}; images: ${glbReadback.imageCount}; binary payload: ${glbReadback.binBytes} bytes`)
    lines.push('')
  }
  if (reference) {
    const count = Array.isArray(reference.sources) ? reference.sources.length : 0
    lines.push(`## Reference inputs`)
    lines.push('')
    lines.push(`${count} source file(s) were indexed. The reference images and video frames remain in the project's references/ directory; they are not embedded in the GLB.`)
    lines.push('')
  }
  if (warnings.length > 0) {
    lines.push('## Export warnings')
    lines.push('')
    for (const warning of warnings) lines.push(`- ${warning}`)
    lines.push('')
  }
  lines.push('## Limits')
  lines.push('')
  lines.push('This is an AI-assisted reconstruction from the supplied references. Areas never shown in the references are guesses, and the GLB does not contain reference photography. Check `plan.json` for measured, estimated, and guessed items before relying on dimensions.')
  lines.push('')
  return lines.join('\n')
}

export async function exportAction(options) {
  const { rawProjectDir, basename, config, signal } = options
  const projectDir = await ensureProjectDir(rawProjectDir)
  const project = await loadProject(projectDir)
  if (!project) throw new Error(`No project.json in ${projectDir}. Call blender_anything_ingest first.`)
  const paths = projectPaths(projectDir)
  if (!existsSync(paths.sceneBlend)) throw new Error(`No scene.blend in ${projectDir}. Call blender_anything_run action=build before export.`)
  const plan = await readPlan(projectDir)
  const reference = await readReference(projectDir)
  const warnings = []
  let contractResult = null
  if (plan && plan.contract !== undefined) {
    const advisory = plan.contract?.acceptance === 'advisory'
    try {
      contractResult = await evaluateContract(projectDir, { project, plan, reference })
    } catch (error) {
      contractResult = {
        ok: false, exists: true, acceptance: advisory ? 'advisory' : 'strict', contract: null,
        requiredChecks: [], checks: [], errors: ['Contract evaluation failed: ' + (error instanceof Error ? error.message : String(error))],
        warnings: [], coverage: null, notHeld: [],
      }
    }
    for (const warning of Array.isArray(contractResult.warnings) ? contractResult.warnings : []) warnings.push(warning)
    if (!contractResult.ok) {
      if (!advisory) {
        const count = Array.isArray(contractResult.errors) ? contractResult.errors.length : 0
        return {
          ok: false, action: 'export', projectDir, code: 'CONTRACT_NOT_MET',
          summary: 'Export blocked by the plan contract: ' + count + ' requirement(s) not met. No deliverables were written.',
          contract: contractResult, errors: contractResult.errors || [], warnings,
          nextSteps: [
            'Resolve the listed contract checks; rebuild, compare, re-review or record the ledger as required.',
            'Call blender_anything_run action=export again after the contract passes.',
          ],
        }
      }
      for (const error of contractResult.errors || []) warnings.push('Plan contract (advisory): ' + error)
    }
  }
  const slug = basename ? slugifyTitle(basename, 'model') : (slugifyTitle(project.title) === 'model' ? slugifyTitle(path.basename(projectDir), 'model') : slugifyTitle(project.title))
  const blendTarget = path.join(paths.deliverablesDir, `${slug}.blend`)
  const glbTarget = path.join(paths.deliverablesDir, `${slug}.glb`)
  const manifestTarget = path.join(paths.deliverablesDir, 'manifest.json')
  const reportTarget = path.join(paths.deliverablesDir, 'REPORT.md')
  await mkdir(paths.deliverablesDir, { recursive: true })
  const runId = newRunId('export')
  const logPath = path.join(paths.runsDir, runId, 'export.log')
  const runtime = await requireRuntime(config, projectDir, signal)
  const args = ['-b', '--factory-startup', paths.sceneBlend, '--python-exit-code', '1', '-P', scriptPath('ba_blender.py'), '--', 'export', '--outdir', paths.deliverablesDir, '--basename', slug]
  const started = Date.now()
  const proc = await runProcess({ command: runtime.blender, args, cwd: projectDir, env: { BA_PROJECT_DIR: projectDir }, timeoutMs: 180000, signal, logPath })
  if (proc.aborted) throw signal?.reason ?? new Error('Aborted')
  const parsed = parseBaResult(proc.stdout)
  const exportOk = proc.exitCode === 0 && parsed?.ok === true && existsSync(glbTarget)
  warnings.push(...(Array.isArray(parsed?.warnings) ? parsed.warnings : []))
  if (!exportOk) {
    const reason = readResultError(parsed, proc)
    return {
      ok: false, action: 'export', projectDir, runId, summary: `Export failed: ${reason}.`,
      exitCode: proc.exitCode, timedOut: proc.timedOut, durationMs: Date.now() - started, logPath,
      logTail: tailText((proc.stdout || '') + '\n' + (proc.stderr || ''), 3500), warnings,
      nextSteps: [`Read the export log at ${logPath}.`, 'Fix the scene or export error and call blender_anything_run action=export again.'],
    }
  }
  await copyFile(paths.sceneBlend, blendTarget)
  const glbBytes = (await stat(glbTarget)).size
  const blendBytes = (await stat(blendTarget)).size
  const stats = parsed?.stats || project.latestBuild?.stats || null
  const glbReadback = readGlbReadback(await readFile(glbTarget))
  if (!glbReadback.ok) {
    warnings.push(`GLB readback failed: ${glbReadback.error}`)
  } else {
    for (const warning of glbReadback.warnings || []) warnings.push(`GLB readback: ${warning}`)
    if (glbReadback.sceneCount < 1) warnings.push('GLB readback found no scene.')
    if (glbReadback.meshCount < 1) warnings.push('GLB readback found no meshes.')
    if (Number(stats?.meshCount) > 0 && glbReadback.meshCount < stats.meshCount) warnings.push(`GLB readback meshCount ${glbReadback.meshCount} is below build meshCount ${stats.meshCount}.`)
    if (Number(stats?.triangleCount) > 0 && glbReadback.triangleCount < stats.triangleCount) warnings.push(`GLB readback triangleCount ${glbReadback.triangleCount} is below build triangleCount ${stats.triangleCount}.`)
  }
  if (!plan) warnings.push('No saved plan.json was present at export time; evidence traceability is missing.')
  if (!project.latestReview) warnings.push('No comparison review sheet was saved for this project.')
  if (!project.latestBuild || project.latestBuild.ok !== true) warnings.push('No successful build is recorded in project.json.')
  const evidenceLock = await readEvidenceLock(projectDir)
  const evidenceLockSha256 = evidenceLock ? await currentLockSha256(projectDir) : null
  const evidence = {
    lock: evidenceLock ? {
      path: 'evidence/lock.json',
      sha256: evidenceLockSha256,
      iteration: Number.isInteger(evidenceLock.iteration) ? evidenceLock.iteration : null,
      buildRunId: evidenceLock.buildRunId ?? null,
    } : null,
    precisionEngine: evidenceLock?.engine ?? project.latestBuild?.precisionEngine ?? null,
    files: evidenceLock?.files ?? null,
    engineMeasure: evidenceLock?.engineMeasure ?? null,
    engineChecks: evidenceLock?.engineChecks ?? null,
    review: project.latestReview ? {
      sheet: project.latestReview.sheet ?? null,
      report: project.latestReview.report ?? null,
      pairCount: Number.isInteger(project.latestReview.pairs) ? project.latestReview.pairs : null,
      buildIteration: project.latestReview.buildIteration ?? null,
      lockSha256: project.latestReview.lockSha256 ?? null,
      pairRefs: Array.isArray(project.latestReview.pairRefs) ? project.latestReview.pairRefs : null,
    } : null,
  }
  const manifest = {
    schemaVersion: 1,
    title: project.title,
    exportedAt: nowIso(),
    generator: { name: 'dsh-blender-anything', version: PLUGIN_VERSION },
    files: [
      { role: 'blender', path: `${slug}.blend`, bytes: blendBytes },
      { role: 'glb', path: `${slug}.glb`, bytes: glbBytes },
    ],
    stats,
    scale: plan?.scale || null,
    evidenceSummary: evidenceSummary(plan),
    references: reference ? { sources: reference.sources?.map((s) => ({ id: s.id, type: s.type, name: s.name, width: s.width, height: s.height, ...(s.highResolution !== undefined ? { highResolution: s.highResolution } : {}), ...(s.durationSeconds !== undefined ? { durationSeconds: s.durationSeconds } : {}) })) || [], summary: reference.summary || null } : null,
    contract: contractResult,
    evidence,
    glbReadback,
    warnings,
  }
  const { writeJsonFile, writeTextFile } = await import('./util.js')
  await writeJsonFile(manifestTarget, manifest)
  await writeTextFile(reportTarget, buildDeliveryReport({ title: project.title, slug, blendName: `${slug}.blend`, glbName: `${slug}.glb`, stats, plan, reference, warnings, glbReadback, contract: contractResult, evidence }))
  project.deliverables = {
    slug,
    blend: path.relative(projectDir, blendTarget).split(path.sep).join('/'),
    glb: path.relative(projectDir, glbTarget).split(path.sep).join('/'),
    manifest: path.relative(projectDir, manifestTarget).split(path.sep).join('/'),
    report: path.relative(projectDir, reportTarget).split(path.sep).join('/'),
    at: nowIso(),
    glbBytes,
    blendBytes,
    glbReadback,
  }
  await saveProject(projectDir, project)
  await writeRunSummary(path.dirname(logPath), { action: 'export', ok: true, runId, at: nowIso(), glbPath: glbTarget, bytes: glbBytes, logPath })
  const sizeText = `${(glbBytes / 1024).toFixed(1)} KiB`
  return {
    ok: true, action: 'export', projectDir, runId,
    summary: `Exported ${slug}.glb (${sizeText}) and ${slug}.blend to ${paths.deliverablesDir}.`,
    durationMs: Date.now() - started, logPath,
    deliverables: { blend: blendTarget, glb: glbTarget, manifest: manifestTarget, report: reportTarget },
    stats, glbReadback, warnings,
    contract: contractResult,
    evidenceLock: evidence.lock,
    nextSteps: [`Read ${reportTarget} for the evidence summary and limits.`, `The deliverables are ready in ${paths.deliverablesDir}.`],
  }
}
