/** Review workflows: reference-vs-render comparison sheets and project status. */
import { existsSync, statSync } from 'node:fs'
import { mkdir, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { runProcess } from './process.js'
import { parseLastJsonObject, nowIso, isRecord, sha256File } from './util.js'
import { ensureProjectDir, loadProject, readPlan, readReference, projectPaths, iterationLabel } from './project.js'
import { findPython, scriptPath, requireRuntime } from './runtime.js'
import { validatePlan, planStats, knownReferenceIds } from './plan.js'
import { recentTimeline, timelineEvents, buildScriptState } from './journal.js'
import { reconcilePlanBounds } from './audit.js'
import { deriveAcceptance } from './acceptance.js'
import { iterationLedgerSummary } from './iteration-ledger.js'
import { currentLockSha256 } from './evidence-lock.js'
import { evaluateContract, resolveContract } from './contract.js'
import { runReviewEngineChecks } from './engine.js'

function toRel(projectDir, filePath) {
  return path.relative(projectDir, filePath).split(path.sep).join('/')
}

function pathKey(projectDir, filePath) {
  const absolute = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(projectDir, filePath)
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}

function storedProjectPath(projectDir, absolute) {
  const rel = path.relative(projectDir, absolute)
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/')
  return absolute.split(path.sep).join('/')
}

function isImageFile(file) {
  return /\.(png|jpe?g|webp|bmp|tiff?)$/i.test(file)
}

async function nextSheetNumber(reviewsDir) {
  if (!existsSync(reviewsDir)) return 1
  let entries = []
  try { entries = await readdir(reviewsDir) } catch { return 1 }
  let max = 0
  for (const entry of entries) {
    const match = /^compare-(\d+)\.jpg$/i.exec(entry)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return max + 1
}

async function nextGalleryNumber(reviewsDir) {
  if (!existsSync(reviewsDir)) return 1
  let entries = []
  try { entries = await readdir(reviewsDir) } catch { return 1 }
  let max = 0
  for (const entry of entries) {
    const match = /^render-sheet-(\d+)\.jpg$/i.exec(entry)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return max + 1
}

export async function collectLatestRenders(projectDir, project, config) {
  const rendered = Array.isArray(project?.latestBuild?.renders) ? project.latestBuild.renders : []
  let files = rendered.map((rel) => path.isAbsolute(rel) ? rel : path.resolve(projectDir, rel)).filter((file) => existsSync(file))
  let iteration = Number.isInteger(project?.iteration) && project.iteration > 0 ? project.iteration : null
  if (files.length === 0) {
    const rendersDir = projectPaths(projectDir).rendersDir
    if (existsSync(rendersDir)) {
      let dirs = []
      try { dirs = await readdir(rendersDir, { withFileTypes: true }) } catch { dirs = [] }
      const iterations = dirs.filter((entry) => entry.isDirectory()).map((entry) => /^iter-(\d+)$/.exec(entry.name)).filter(Boolean).map((match) => Number(match[1])).sort((a, b) => a - b)
      if (iterations.length > 0) {
        iteration = iterations[iterations.length - 1]
        const dir = path.join(rendersDir, iterationLabel(iteration))
        let entries = []
        try { entries = await readdir(dir) } catch { entries = [] }
        const order = new Map((config?.renderViews || []).map((name, index) => [name, index]))
        files = entries.filter(isImageFile).map((name) => ({ name, path: path.join(dir, name) }))
          .sort((a, b) => (order.get(path.parse(a.name).name) ?? 99) - (order.get(path.parse(b.name).name) ?? 99) || a.name.localeCompare(b.name))
          .map((item) => item.path)
      }
    }
  }
  return { iteration, files }
}

export function buildReferenceLookup(projectDir, reference) {
  const map = new Map()
  if (!isRecord(reference)) return map
  const derived = isRecord(reference.derived) ? reference.derived : {}
  for (const source of Array.isArray(reference.sources) ? reference.sources : []) {
    if (!source?.id) continue
    if (source.type === 'video') {
      const sheet = (Array.isArray(derived.videoSheets) ? derived.videoSheets : []).find((item) => item?.videoId === source.id && item?.path)
      if (sheet) map.set(source.id, path.resolve(projectDir, sheet.path))
      else if (source.path) map.set(source.id, source.path)
    } else if (source.path) map.set(source.id, source.path)
  }
  for (const frame of Array.isArray(derived.frames) ? derived.frames : []) {
    if (frame?.id && frame?.path) map.set(frame.id, path.resolve(projectDir, frame.path))
  }
  for (const closeup of Array.isArray(derived.closeups) ? derived.closeups : []) {
    if (closeup?.id && closeup?.path) map.set(closeup.id, path.resolve(projectDir, closeup.path))
  }
  for (const sheet of Array.isArray(derived.videoSheets) ? derived.videoSheets : []) {
    if (sheet?.videoId && sheet?.path) {
      const p = path.resolve(projectDir, sheet.path)
      if (!map.has(sheet.videoId)) map.set(sheet.videoId, p)
      map.set(sheet.path, p)
    }
  }
  for (const grid of Array.isArray(derived.grids) ? derived.grids : []) {
    if (grid?.id && grid?.path) {
      const p = path.resolve(projectDir, grid.path)
      map.set(grid.id, p)
      map.set(grid.path, p)
    }
  }
  if (derived.imageOverview) {
    const overview = path.resolve(projectDir, derived.imageOverview)
    map.set('imageOverview', overview)
    map.set(derived.imageOverview, overview)
  }
  return map
}

export function resolveReferenceToken(token, projectDir, lookup) {
  if (typeof token !== 'string' || token.trim().length === 0) throw new Error('Each pair.reference must be a non-empty reference id or image path')
  const value = token.trim()
  if (lookup.has(value)) return lookup.get(value)
  const candidate = path.isAbsolute(value) ? value : path.resolve(projectDir, value)
  if (existsSync(candidate)) return candidate
  const known = [...lookup.keys()].slice(0, 20).join(', ')
  throw new Error(`Unknown reference '${value}'. Use an image path, a reference id (image-01), a detail crop id, a frame id, or a derived sheet path. Known ids: ${known}`)
}

export function resolveRenderToken(token, projectDir, latest) {
  if (typeof token !== 'string' || token.trim().length === 0) throw new Error('Each pair.render must be a view name or image path')
  const value = token.trim()
  const byName = latest.files.find((file) => path.parse(file).name === value || path.basename(file) === value)
  if (byName) return byName
  const candidate = path.isAbsolute(value) ? value : path.resolve(projectDir, value)
  if (existsSync(candidate)) return candidate
  const available = latest.files.map((file) => path.parse(file).name).join(', ') || 'none'
  throw new Error(`Unknown render '${value}'. Use a latest view name (${available}) or an image path.`)
}

/** Resolve an explicit silhouette mask path against the project directory; fail with the pair field name. */
function resolveMaskToken(token, projectDir, where) {
  if (typeof token !== 'string' || token.trim().length === 0) {
    throw new Error(`${where} must be a non-empty mask image path (relative to the project directory or absolute)`)
  }
  const value = token.trim()
  const candidate = path.isAbsolute(value) ? path.normalize(value) : path.resolve(projectDir, value)
  if (!existsSync(candidate)) throw new Error(`${where} mask image not found: ${candidate}. Paths are relative to the project directory or absolute.`)
  let entry = null
  try { entry = statSync(candidate) } catch { entry = null }
  if (entry && !entry.isFile()) throw new Error(`${where} must point to an image file, not a directory: ${candidate}`)
  return candidate
}

export async function compareAction(options) {
  const { rawProjectDir, pairs, config, signal } = options
  const projectDir = await ensureProjectDir(rawProjectDir)
  const paths = projectPaths(projectDir)
  await mkdir(paths.reviewsDir, { recursive: true })
  const project = await loadProject(projectDir)
  const latest = await collectLatestRenders(projectDir, project, config)
  // compare only needs Python and Pillow/NumPy/OpenCV; Blender is not required.
  const python = await findPython(config || {}, projectDir, signal)
  if (!python) throw new Error('Python 3.10+ interpreter not found. Set config.pythonPath (or env BLENDER_ANYTHING_PYTHON / PYTHON), then run blender_anything_run action=doctor.')
  const reportPath = path.join(paths.reviewsDir, pairs === undefined || pairs === null ? `render-sheet-${String(await nextGalleryNumber(paths.reviewsDir)).padStart(2, '0')}.json` : `compare-${String(await nextSheetNumber(paths.reviewsDir)).padStart(2, '0')}.json`)
  const sheetPath = reportPath.replace(/\.json$/i, '.jpg')
  const argsBase = [scriptPath('ba_compare.py'), '--project-dir', projectDir, '--out', sheetPath, '--report', reportPath, '--overlay-dir', paths.reviewsDir]
  let report
  let expectedPairs = []
  let pairRefs = []
  let mode = 'gallery'
  if (pairs === undefined || pairs === null) {
    if (latest.files.length === 0) throw new Error('No rendered previews exist yet. Call blender_anything_run action=build or action=render first, or pass pairs to compare references with renders.')
    const gallery = latest.files.map((file) => ({ path: file, label: path.parse(file).name }))
    const proc = await runProcess({ command: python, args: [...argsBase, '--gallery-json', JSON.stringify(gallery)], cwd: projectDir, timeoutMs: 180000, signal })
    if (proc.aborted) throw signal?.reason ?? new Error('Aborted')
    const parsed = parseLastJsonObject(proc.stdout)
    if (proc.exitCode !== 0 || !parsed || parsed.ok !== true) throw new Error(`Comparison sheet failed: ${parsed?.error || proc.stderr.trim().slice(-800) || `exit code ${proc.exitCode}`}`)
    report = parsed
  } else {
    if (!Array.isArray(pairs) || pairs.length === 0) throw new Error('pairs must be a non-empty array of {reference, render, label?} objects')
    if (pairs.length > 6) throw new Error('A comparison sheet accepts at most 6 pairs. Split the review into multiple calls.')
    const reference = await readReference(projectDir)
    const lookup = buildReferenceLookup(projectDir, reference)
    const aliasesByPath = new Map()
    for (const [token, raw] of lookup.entries()) {
      if (typeof raw !== 'string') continue
      const key = pathKey(projectDir, raw)
      if (!aliasesByPath.has(key)) aliasesByPath.set(key, [])
      aliasesByPath.get(key).push(token)
    }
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
      const masks = {}
      for (const field of ['referenceMask', 'renderMask']) {
        if (pair[field] === undefined || pair[field] === null) continue
        masks[field] = resolveMaskToken(pair[field], projectDir, `pairs[${index}].${field}`)
      }
      const label = typeof pair.label === 'string' && pair.label.trim() ? pair.label.trim() : `Pair ${index + 1}`
      resolved.push({ label, reference: ref, render, ...masks })
      const referenceAbsolute = path.resolve(projectDir, ref)
      const renderAbsolute = path.resolve(projectDir, render)
      pairRefs.push({
        label,
        referenceIds: aliasesByPath.get(pathKey(projectDir, referenceAbsolute)) || [],
        referencePath: storedProjectPath(projectDir, referenceAbsolute),
        referenceSha256: await sha256File(referenceAbsolute),
        renderPath: storedProjectPath(projectDir, renderAbsolute),
        renderSha256: await sha256File(renderAbsolute),
      })
    }
    expectedPairs = resolved
    mode = 'pairs'
    const proc = await runProcess({ command: python, args: [...argsBase, '--pairs-json', JSON.stringify(resolved)], cwd: projectDir, timeoutMs: 180000, signal })
    if (proc.aborted) throw signal?.reason ?? new Error('Aborted')
    const parsed = parseLastJsonObject(proc.stdout)
    if (proc.exitCode !== 0 || !parsed || parsed.ok !== true) throw new Error(`Comparison sheet failed: ${parsed?.error || proc.stderr.trim().slice(-800) || `exit code ${proc.exitCode}`}`)
    report = parsed
  }
  const now = nowIso()
  let reviewEvidence = null
  let reviewEngineResult = { summaries: [], warnings: [] }
  if (mode === 'pairs' && project) {
    const lockSha256 = await currentLockSha256(projectDir)
    let reportSha256 = null
    let sheetSha256 = null
    try { reportSha256 = await sha256File(reportPath) } catch { reportSha256 = null }
    try { sheetSha256 = await sha256File(sheetPath) } catch { sheetSha256 = null }
    const buildIteration = project.latestBuild?.ok === true ? project.latestBuild.iteration : null
    let reviewChecks = []
    const contractWarnings = []
    try {
      const plan = await readPlan(projectDir)
      if (isRecord(plan) && plan.contract !== undefined) {
        let reference = null
        try { reference = await readReference(projectDir) } catch { reference = null }
        const resolved = resolveContract(plan.contract, plan, { knownReferenceIds: reference ? knownReferenceIds(reference) : null })
        if (resolved.ok) {
          reviewChecks = resolved.contract.engineChecks.filter((check) => check.stage === 'review')
        } else {
          contractWarnings.push('Review-stage contract checks were not run because plan.contract is invalid: ' + resolved.errors.slice(0, 4).join(' '))
        }
      }
    } catch (error) {
      contractWarnings.push('Review-stage contract checks were not run because plan.json could not be read: ' + (error instanceof Error ? error.message : String(error)))
    }
    if (reviewChecks.length > 0) {
      const runtime = await requireRuntime(config || {}, projectDir, signal)
      const reviewId = path.parse(reportPath).name
      reviewEngineResult = await runReviewEngineChecks({
        projectDir, reviewId, checks: reviewChecks, pairRefs,
        reviewMeta: { buildIteration, lockSha256, reportSha256, sheetSha256 },
        blenderPath: runtime.blender,
        timeoutMs: (config?.blenderTimeoutSeconds ?? 120) * 1000,
        signal,
      })
      reviewEngineResult.warnings = [...contractWarnings, ...(reviewEngineResult.warnings || [])]
    } else if (contractWarnings.length > 0) {
      reviewEngineResult.warnings = contractWarnings
    }
    reviewEvidence = {
      lockSha256, reportSha256, sheetSha256, pairRefs,
      buildIteration,
      ...(reviewEngineResult.summaries.length > 0 ? { reviewEngineChecks: reviewEngineResult.summaries } : {}),
    }
    project.latestReview = {
      sheet: toRel(projectDir, sheetPath), report: toRel(projectDir, reportPath), at: now,
      pairs: expectedPairs.length, iteration: latest.iteration,
      buildIteration: reviewEvidence.buildIteration, lockSha256, reportSha256, sheetSha256, pairRefs,
      ...(reviewEngineResult.summaries.length > 0 ? { reviewEngineChecks: reviewEngineResult.summaries } : {}),
    }
    await saveProjectSafe(projectDir, project)
  } else if (mode === 'gallery' && project) {
    project.latestRenderSheet = { sheet: toRel(projectDir, sheetPath), report: toRel(projectDir, reportPath), at: now, images: latest.files.length, iteration: latest.iteration }
    await saveProjectSafe(projectDir, project)
  }
  if (mode === 'pairs') {
    const pairDetails = (Array.isArray(report.pairs) ? report.pairs : []).map((item) => ({
      label: item.label, reference: item.reference?.path, render: item.render?.path,
      ...(isRecord(item.silhouette) ? { silhouette: item.silhouette } : {}),
    }))
    const silhouetteOverlays = pairDetails.map((item) => item.silhouette?.overlayPath).filter((value) => typeof value === 'string')
    const silhouetteCount = pairDetails.filter((item) => item.silhouette?.available === true).length
    const explicitMaskPairs = pairDetails.filter((item) => item.silhouette?.maskSource === 'explicit-mask' || item.silhouette?.maskSource === 'mixed').length
    const reportWarnings = [...(Array.isArray(report.warnings) ? report.warnings : []), ...(reviewEngineResult.warnings || [])]
    const overlayStep = silhouetteOverlays.length > 0
      ? `Inspect the bbox-normalized silhouette overlay(s) with read_image (green = reference-only / missing, pink = render-only / extra): ${silhouetteOverlays.join(', ')}. Treat them as shape diagnostics, not same-camera accuracy.`
      : null
    return {
      ok: true, action: 'compare', mode, projectDir, iteration: latest.iteration,
      sheetPath, reportPath, pairs: pairDetails, pairRefs, reviewBinding: reviewEvidence, silhouetteOverlays, silhouetteAvailablePairs: silhouetteCount,
      ...(reviewEngineResult.summaries.length > 0 ? { reviewEngineChecks: reviewEngineResult.summaries } : {}),
      silhouetteNote: 'Silhouette metrics are bbox-normalized shape diagnostics (grey = overlap, green = reference-only/missing, pink = render-only/extra), not same-camera alignment or an accuracy score. Supplied referenceMask/renderMask paths override the automatic mask for that side (maskSource "explicit-mask", or "mixed" when only one side is explicit). Without an explicit mask, silhouette is unavailable when the image border is not a uniform background.',
      summary: `Built comparison sheet ${sheetPath} with ${expectedPairs.length} reference/render pair(s). Pixel metrics are heuristic diagnostics, not an accuracy score.` + (silhouetteCount > 0 ? ` Silhouette comparison available for ${silhouetteCount} pair(s), bbox-normalized.` : '') + (explicitMaskPairs > 0 ? ` Explicit silhouette masks were used for ${explicitMaskPairs} pair(s); a supplied mask overrides the automatic mask for that side.` : '') + (reviewEngineResult.summaries.length > 0 ? ` Ran ${reviewEngineResult.summaries.length} review-stage contract check(s); ${reviewEngineResult.summaries.filter((check) => check.verdict === 'pass').length} passed.` : ''),
      warnings: reportWarnings,
      nextSteps: [
        `Inspect the comparison sheet with read_image: ${sheetPath}`,
        ...(overlayStep ? [overlayStep] : []),
        'List concrete differences, fix the highest-impact ones in build.py, then rerun action=build and compare again.',
      ],
    }
  }
  return {
    ok: true, action: 'compare', mode, projectDir, iteration: latest.iteration,
    sheetPath, reportPath, images: latest.files,
    summary: `Built a render contact sheet at ${sheetPath} from ${latest.files.length} latest view(s). It shows renders only; pass pairs for a reference-vs-render comparison.`,
    warnings: ['No reference/render pairs were supplied, so this sheet does not compare against reference media.'],
    nextSteps: [`Inspect the render sheet with read_image: ${sheetPath}`, 'Call blender_anything_review action=compare with pairs [{reference: "image-01", render: "iso", label: "three-quarter"}] to compare against references.'],
  }
}

async function saveProjectSafe(projectDir, project) {
  const { saveProject } = await import('./project.js')
  await saveProject(projectDir, project)
}

function artifact(pathValue, projectDir) {
  if (!existsSync(pathValue)) return null
  return { path: pathValue, relative: toRel(projectDir, pathValue) }
}

export async function statusAction(options) {
  const { rawProjectDir, config } = options
  const projectDir = path.resolve(String(rawProjectDir || ''))
  if (!existsSync(projectDir)) throw new Error(`Project directory not found: ${projectDir}`)
  const project = await loadProject(projectDir)
  const paths = projectPaths(projectDir)
  const reference = await readReference(projectDir)
  const plan = await readPlan(projectDir)
  const planValidation = plan ? validatePlan(plan, reference) : null
  let contractResult = null
  if (plan && plan.contract !== undefined) {
    try {
      contractResult = await evaluateContract(projectDir, { project, plan, reference })
    } catch (error) {
      contractResult = {
        ok: false, exists: true, acceptance: plan.contract?.acceptance === 'advisory' ? 'advisory' : 'strict',
        contract: null, requiredChecks: [], checks: [],
        errors: ['Contract evaluation failed: ' + (error instanceof Error ? error.message : String(error))],
        warnings: [], coverage: null, notHeld: [],
      }
    }
  }
  const latest = await collectLatestRenders(projectDir, project, config)
  const allTimeline = timelineEvents(project)
  const timeline = allTimeline.slice(-10)
  const timelineTotal = allTimeline.length
  const buildScript = await buildScriptState(projectDir, project)
  const iterationLedger = await iterationLedgerSummary(projectDir)
  const warnings = []
  if (buildScript.changed) warnings.push(`${buildScript.path} has changed since the latest successful build; run action=build before exporting so scene.blend matches the current script.`)
  const checklist = []
  const sources = Array.isArray(reference?.sources) ? reference.sources : []
  const derived = reference?.derived || {}
  checklist.push({ id: 'references', ok: Boolean(reference && sources.length > 0), detail: reference ? `${sources.length} source(s), ${Array.isArray(derived.frames) ? derived.frames.length : 0} video frame(s), ${Array.isArray(derived.closeups) ? derived.closeups.length : 0} detail crop(s)` : 'No references/reference.json; call blender_anything_ingest first' })
  const planDetailBase = plan ? (planValidation?.ok ? `${planValidation ? planStats(plan).parts : 0} parts, ${planStats(plan).evidence} evidence items` : `plan.json has ${planValidation.errors.length} validation error(s)`) : 'No plan.json; call blender_anything_plan action=save'
  checklist.push({ id: 'plan', ok: Boolean(plan && planValidation?.ok), detail: planDetailBase })
  if (planValidation && !planValidation.ok) warnings.push(...planValidation.errors)
  if (planValidation?.warnings?.length) warnings.push(...planValidation.warnings)
  const sceneExists = existsSync(paths.sceneBlend)
  const buildOk = Boolean(project?.latestBuild?.ok && sceneExists)
  const latestStats = project?.latestBuild?.stats || null
  const meshAudit = isRecord(latestStats?.meshAudit) ? latestStats.meshAudit : null
  const qualityAudit = isRecord(latestStats?.qualityAudit) ? latestStats.qualityAudit : null
  const meshAuditOk = Boolean(buildOk && meshAudit && meshAudit.ok === true)
  const planReconciliation = plan && buildOk ? reconcilePlanBounds(plan, latestStats?.bounds ?? null) : null
  if (Array.isArray(meshAudit?.warnings)) warnings.push(...meshAudit.warnings)
  if (Array.isArray(qualityAudit?.warnings)) warnings.push(...qualityAudit.warnings)
  if (Array.isArray(planReconciliation?.warnings)) warnings.push(...planReconciliation.warnings)
  if (plan && planValidation?.ok && planReconciliation ) {
    const planItem = checklist.find((item) => item.id === 'plan')
    if (planItem) planItem.detail += `; plan/bounds check: ${planReconciliation.level}`
  }
  checklist.push({ id: 'build', ok: buildOk, detail: buildOk ? `iteration ${project.latestBuild.iteration}, ${project.latestBuild.stats?.objectCount ?? '?'} objects, ${project.latestBuild.stats?.triangleCount ?? '?'} triangles` : (project?.latestBuild?.ok === false ? 'Latest build failed; read its log' : (sceneExists ? 'scene.blend exists but no successful build is recorded' : 'No scene.blend; call blender_anything_run action=build')) })
  let meshAuditDetail
  if (!buildOk) meshAuditDetail = 'No successful build to audit yet'
  else if (!meshAudit) meshAuditDetail = 'Latest build stats have no meshAudit; rebuild with the current version to run Mesh QA'
  else if (meshAudit.ok) meshAuditDetail = `${meshAudit.checkedMeshObjects ?? 0} mesh(es) audited; no blocking findings; ${meshAudit.counts?.boundaryEdges ?? 0} boundary edge(s) on ${meshAudit.counts?.openSurfaceObjects ?? 0} open surface(s)`
  else meshAuditDetail = `${meshAudit.warnings?.length ?? 0} warning(s): ${(meshAudit.warnings || []).join(' ')}`.slice(0, 1200)
  checklist.push({ id: 'meshAudit', ok: meshAuditOk, detail: meshAuditDetail })
  checklist.push({ id: 'renders', ok: latest.files.length > 0, detail: latest.files.length > 0 ? `${latest.files.length} view(s) in ${latest.iteration ? iterationLabel(latest.iteration) : 'a render directory'}` : 'No preview renders; run action=build or action=render' })
  const review = project?.latestReview
  let contractAdvisory = false
  if (contractResult) {
    contractAdvisory = contractResult.acceptance === 'advisory' || plan?.contract?.acceptance === 'advisory'
    const failedChecks = Array.isArray(contractResult.checks) ? contractResult.checks.filter((check) => check && check.ok !== true).map((check) => check.name) : []
    const contractDetail = contractResult.ok === true
      ? 'met (' + (contractResult.acceptance || 'strict') + '); ' + (contractResult.requiredChecks || []).join(', ')
      : 'not met' + (contractAdvisory ? ' (advisory; export not blocked)' : '') + ': ' + ((contractResult.errors || []).length) + ' error(s)' + (failedChecks.length > 0 ? '; failed: ' + failedChecks.join(', ') : '')
    checklist.push({ id: 'contract', ok: contractResult.ok === true || contractAdvisory, detail: contractDetail })
    if (contractResult.ok !== true) {
      warnings.push(contractAdvisory
        ? 'Plan contract (advisory) is not met; export is not blocked. Review the advisory errors when convenient.'
        : 'Plan contract is not met; strict export will be blocked. Resolve the contract checks and evidence staleness first.')
    }
  }
  const reviewSheetExists = Boolean(review && typeof review.sheet === 'string' && existsSync(path.resolve(projectDir, review.sheet)))
  const reviewIterationCurrent = !Number.isInteger(review?.buildIteration) || (project?.latestBuild?.ok === true && review.buildIteration === project.latestBuild.iteration)
  const reviewOk = reviewSheetExists && reviewIterationCurrent
  const reviewDetail = reviewOk
    ? `${review.pairs} pair(s) in ${review.sheet}`
    : reviewSheetExists
      ? `Latest comparison is for build iteration ${review.buildIteration} but the current build iteration is ${project?.latestBuild?.iteration ?? 'missing'}; rerun action=compare with pairs`
      : 'No comparison sheet yet; call blender_anything_review action=compare with pairs'
  checklist.push({ id: 'review', ok: reviewOk, detail: reviewDetail })
  const deliverables = project?.deliverables
  const deliveryOk = Boolean(deliverables && existsSync(path.resolve(projectDir, deliverables.glb)) && existsSync(path.resolve(projectDir, deliverables.blend)))
  const acceptance = deriveAcceptance({
    planValid: Boolean(plan && planValidation?.ok),
    latestBuild: project?.latestBuild || null,
    buildScript,
    latestReview: review || null,
    deliverables: deliveryOk ? deliverables : null,
    timeline: allTimeline,
  })
  checklist.push({ id: 'deliverables', ok: deliveryOk, detail: deliveryOk ? `${deliverables.relative || deliverables.glb}` : 'Not exported yet; call blender_anything_run action=export' })
  if (reference && sources.length > 0 && plan && planValidation?.ok) {
    const planEvidence = plan.evidence?.length || 0
    if (planEvidence === 0) warnings.push('Plan has no evidence entries.')
  }
  const missing = checklist.filter((item) => !item.ok && item.id !== 'deliverables').map((item) => item.id)
  const nextSteps = []
  for (const item of checklist) {
    if (item.ok) continue
    if (item.id === 'references') nextSteps.push('Call blender_anything_ingest with video and/or image paths.')
    else if (item.id === 'plan') nextSteps.push('Call blender_anything_plan action=save with an evidence-backed plan.')
    else if (item.id === 'build') nextSteps.push('Write build.py and call blender_anything_run action=build.')
    else if (item.id === 'meshAudit') nextSteps.push('Fix the Mesh QA warnings (non-manifold edges, degenerate faces, loose vertices, materials, negative scale) and rebuild.')
    else if (item.id === 'renders') nextSteps.push('Call blender_anything_run action=render.')
    else if (item.id === 'review') nextSteps.push('Call blender_anything_review action=compare with reference/render pairs.')
    else if (item.id === 'deliverables') nextSteps.push('Call blender_anything_run action=export when the model and review are acceptable.')
  }
  if (contractResult && contractResult.ok !== true && !contractAdvisory) nextSteps.push('Resolve the failed contract checks or evidence staleness, then rerun action=status. Strict export stays blocked until the contract is met.')
  const summaryParts = []
  summaryParts.push(project?.title || path.basename(projectDir))
  if (project?.latestBuild?.ok) summaryParts.push(`latest build iteration ${project.latestBuild.iteration} (${latest.files.length} render(s))`)
  else summaryParts.push('no successful build yet')
  summaryParts.push(plan ? `${planStats(plan).parts} planned part(s), ${planStats(plan).evidence} evidence item(s)` : 'no plan saved')
  if (meshAudit) summaryParts.push(meshAudit.ok ? 'Mesh QA clean' : `Mesh QA ${meshAudit.warnings?.length ?? 0} warning(s)`)
  if (qualityAudit) summaryParts.push(qualityAudit.ok ? 'quality audit clean' : `quality audit ${qualityAudit.warnings?.length ?? 0} warning(s)`)
  if (planReconciliation?.available) summaryParts.push(`plan/bounds check: ${planReconciliation.level}`)
  summaryParts.push(acceptance.ok ? 'acceptance checks pass' : `acceptance incomplete (${acceptance.missing.join(', ')})`)
  if (deliveryOk) summaryParts.push(`exported ${deliverables.glb}`)
  if (contractResult) summaryParts.push(contractResult.ok ? 'plan contract met' : (contractAdvisory ? 'plan contract not met (advisory)' : 'plan contract not met'))
  const result = {
    ok: true, action: 'status', projectDir, title: project?.title || path.basename(projectDir),
    summary: summaryParts.join('; ') + '.',
    state: {
      iteration: latest.iteration,
      sources: sources.length,
      highResolutionImages: sources.filter((s) => s.highResolution).length,
      plan: plan ? planStats(plan) : null,
      build: project?.latestBuild || null,
      review: review || null,
      deliverables: deliverables || null,
      missing,
      readyForExport: buildOk && latest.files.length > 0 && (!contractResult || contractResult.ok === true || contractAdvisory),
      timelineTotal,
      buildScript,
      meshAudit,
      qualityAudit,
      planReconciliation,
      iterationLedger,
      sculta: project?.latestSculta || null,
    },
    timeline,
    acceptance,
    contract: contractResult,
    checklist,
    artifacts: {
      projectJson: artifact(paths.projectJson, projectDir),
      referenceJson: artifact(paths.referenceJson, projectDir),
      evidenceMd: artifact(paths.evidenceMd, projectDir),
      planJson: artifact(paths.planJson, projectDir),
      planMd: artifact(paths.planMd, projectDir),
      buildScript: artifact(path.resolve(projectDir, buildScript.path), projectDir),
      scene: artifact(paths.sceneBlend, projectDir),
      renders: latest.files.map((file) => artifact(file, projectDir)).filter(Boolean),
      reviewSheet: reviewOk ? artifact(path.resolve(projectDir, review.sheet), projectDir) : null,
      deliverables: deliverables ? { blend: artifact(path.resolve(projectDir, deliverables.blend), projectDir), glb: artifact(path.resolve(projectDir, deliverables.glb), projectDir), manifest: artifact(path.resolve(projectDir, deliverables.manifest), projectDir), report: artifact(path.resolve(projectDir, deliverables.report), projectDir) } : null,
    },
    warnings: [...new Set(warnings)],
    nextSteps,
  }
  return result
}
