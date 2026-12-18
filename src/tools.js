/** DSH tool definitions for dsh-blender-anything. */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { VIEWS, RENDER_ENGINES } from './constants.js'
import { ingestMedia } from './media.js'
import { validatePlan, renderPlanMarkdown, normalizePlan, planStats } from './plan.js'
import { readPlan, readReference, loadProject, saveProject, projectPaths } from './project.js'
import { writeJsonFile, writeTextFile, nowIso, isRecord, readJsonFile } from './util.js'
import { doctorAction, buildAction, renderAction, exportAction } from './blender.js'
import { compareAction, statusAction } from './review.js'
import { recordTimelineEvent } from './journal.js'
import { validateReviewPreset, saveReviewPreset, planReviewPreset, presetPath, executeReviewPreset, PRESET_SCHEMA_VERSION } from './preset.js'
import { recordIterationLedgerEntry, readIterationLedger } from './iteration-ledger.js'
import { validateRecipe, planRecipe, saveRecipe, recipePath, RECIPE_SCHEMA_VERSION } from './recipe.js'
import { paletteAction } from './palette.js'
import { criticPrepareAction, criticRecordAction, criticSummary } from './critic.js'
import { graderAction, graderHistorySummary } from './grader.js'
import { scultaAction, SCULTA_FORMATS } from './sculta.js'

const RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: true,
  properties: {
    ok: { type: 'boolean', required: true },
    summary: { type: 'string', required: true },
    action: { type: 'string' },
    projectDir: { type: 'string' },
    nextSteps: { type: 'array', items: { type: 'string' } },
    warnings: { type: 'array', items: { type: 'string' } },
    engine: { type: 'string' },
    engineId: { type: 'string' },
    lookdev: { type: 'boolean' },
    glbReadback: { type: 'object', additionalProperties: true },
  },
}

function listBlock(title, items, max = 50) {
  if (!Array.isArray(items) || items.length === 0) return []
  const shown = items.slice(0, max)
  const lines = [`${title}:`]
  for (const item of shown) lines.push(`- ${item}`)
  if (items.length > shown.length) lines.push(`- … and ${items.length - shown.length} more; see the project manifest.`)
  return lines
}

function renderIngest(_args, value) {
  const counts = value.counts || {}
  const lines = [value.summary]
  lines.push('')
  lines.push(`Counts: ${counts.images ?? 0} image(s), ${counts.highResolutionImages ?? 0} high-resolution, ${counts.videos ?? 0} video(s), ${counts.videoFrames ?? 0} video frame(s), ${counts.closeups ?? 0} detail crop(s)${counts.grids ? `, ${counts.grids} measurement grid(s)` : ''}.`)
  lines.push(`Reference manifest: ${value.manifestPath}`)
  lines.push(`Evidence ledger: ${value.evidencePath}`)
  lines.push('')
  if (value.imageOverview) lines.push(`Image contact sheet: ${value.imageOverview}`)
  for (const sheet of value.videoSheets || []) {
    const page = sheet.pageCount > 1 ? `, page ${sheet.page}/${sheet.pageCount}` : ''
    lines.push(`Video contact sheet (${sheet.videoId}${page}): ${sheet.path}`)
  }
  if (Array.isArray(value.frames) && value.frames.length > 0) {
    lines.push('', `Frames (${value.frames.length}):`)
    for (const frame of value.frames) {
      const pts = typeof frame.sourceTimeSeconds === 'number' ? `, source PTS ${Number(frame.sourceTimeSeconds).toFixed(2)}s` : ''
      const confidence = frame.timeConfidence ? `, ${frame.timeConfidence}` : ''
      lines.push(`- ${frame.id}: ${frame.path} (target ${Number(frame.timeSeconds).toFixed(2)}s${pts}${confidence})`)
    }
  }
  if (Array.isArray(value.closeups) && value.closeups.length > 0) {
    lines.push('', `High-resolution detail crops (${value.closeups.length}):`)
    for (const crop of value.closeups.slice(0, 32)) lines.push(`- ${crop.id}: ${crop.path}`)
    if (value.closeups.length > 32) lines.push(`- … and ${value.closeups.length - 32} more; see references/reference.json`)
  }
  if (Array.isArray(value.grids) && value.grids.length > 0) {
    lines.push('', `Measurement grids (${value.grids.length}; 100px, source-image pixel labels):`)
    for (const grid of value.grids.slice(0, 24)) lines.push(`- ${grid.id}: ${grid.path}`)
    if (value.grids.length > 24) lines.push(`- … and ${value.grids.length - 24} more; see references/reference.json`)
  }
  if (value.warnings?.length) lines.push('', ...listBlock('Warnings', value.warnings))
  if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
  return [{ type: 'text', text: lines.join('\n') }]
}

function renderPlan(_args, value) {
  const lines = [value.summary || (value.ok ? 'Plan saved.' : 'Plan validation failed.')]
  if (value.planPath) lines.push(`Plan JSON: ${value.planPath}`)
  if (value.markdownPath) lines.push(`Plan Markdown: ${value.markdownPath}`)
  if (value.counts) lines.push(`Counts: ${value.counts.parts} part(s), ${value.counts.evidence} evidence item(s); confidence: ${value.counts.byConfidence?.measured ?? 0} measured, ${value.counts.byConfidence?.estimated ?? 0} estimated, ${value.counts.byConfidence?.guessed ?? 0} guessed.`)
  if (value.warnings?.length) lines.push('', ...listBlock('Warnings', value.warnings))
  if (value.plan && value.action === 'get') {
    lines.push('', '---', '', renderPlanMarkdown(value.plan))
  }
  if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
  return [{ type: 'text', text: lines.join('\n') }]
}

function renderDoctor(value) {
  const lines = [value.summary || 'Doctor finished.']
  if (Array.isArray(value.checks)) {
    lines.push('', 'Checks:')
    for (const check of value.checks) {
      const mark = check.ok ? '[ok]' : check.required ? '[FAIL]' : '[optional]'
      lines.push(`- ${mark} ${check.name}: ${check.detail}`)
    }
  }
  if (value.warnings?.length) lines.push('', ...listBlock('Warnings', value.warnings))
  if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
  return [{ type: 'text', text: lines.join('\n') }]
}

function renderRun(_args, value) {
  if (value.action === 'doctor') return renderDoctor(value)
  const lines = [value.summary || 'Blender action finished.']
  if (value.script) lines.push(`Script: ${value.script}`)
  if (value.iteration) lines.push(`Iteration: ${value.iteration}`)
  if (value.engine) lines.push(`Engine: ${value.engine}${value.engineId ? ` (${value.engineId})` : ''}`)
  if (value.lookdev) lines.push('Lookdev: on (temporary studio rig; not saved into the scene)')
  if (value.scenePath) lines.push(`Scene: ${value.scenePath}`)
  if (value.sculta?.version) lines.push(`Sculta: ${value.sculta.version}${value.sculta.path ? ' (' + value.sculta.path + ')' : ''} — optional external backend`)
  if (isRecord(value.outputs)) {
    lines.push('', 'Sculta outputs:')
    for (const [format, file] of Object.entries(value.outputs)) lines.push(`- ${format}: ${file}`)
  }
  if (Array.isArray(value.renders) && value.renders.length > 0) {
    lines.push('', 'Renders:', ...value.renders.map((file) => `- ${file}`))
  }
  if (value.renderDir) lines.push(`Render directory: ${value.renderDir}`)
  if (value.reportPath) lines.push(`Render report: ${value.reportPath}`)
  if (value.deliverables) {
    lines.push('', 'Deliverables:')
    for (const [key, file] of Object.entries(value.deliverables)) lines.push(`- ${key}: ${file}`)
  }
  if (value.stats) lines.push('', `Scene: ${value.stats.objectCount ?? '?'} objects, ${value.stats.meshCount ?? '?'} meshes, ${value.stats.vertexCount ?? '?'} vertices, ${value.stats.triangleCount ?? '?'} triangles, ${value.stats.materialCount ?? '?'} materials.`)
  if (value.glbReadback?.ok) lines.push(`GLB readback: glTF ${value.glbReadback.version}; ${value.glbReadback.sceneCount} scene(s), ${value.glbReadback.nodeCount} node(s), ${value.glbReadback.meshCount} mesh(es), ${value.glbReadback.primitiveCount} primitive(s), ${value.glbReadback.triangleCount} triangles, ${value.glbReadback.materialCount} material(s).`)
  if (value.warnings?.length) lines.push('', ...listBlock('Warnings', value.warnings))
  if (value.logPath) lines.push(`Log: ${value.logPath}`)
  if (value.logTail && value.ok === false) lines.push('', 'Log tail:', '```', String(value.logTail).trim(), '```')
  if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
  return [{ type: 'text', text: lines.join('\n') }]
}

function renderReview(_args, value) {
  if (value.action === 'status') {
    const lines = [value.summary || 'Project status.']
    lines.push('', `Project: ${value.projectDir}`)
    if (Array.isArray(value.checklist)) {
      lines.push('', 'Checklist:')
      for (const item of value.checklist) lines.push(`- ${item.ok ? '[ok]' : '[missing]'} ${item.id}: ${item.detail}`)
    }
    if (value.acceptance) {
      lines.push('', `Acceptance: ${value.acceptance.ok ? 'pass' : 'incomplete'}`)
      for (const check of value.acceptance.checks || []) lines.push(`- ${check.ok ? '[ok]' : '[missing]'} ${check.id}: ${check.detail}`)
    }
    if (value.state?.iterationLedger?.latest) {
      const ledger = value.state.iterationLedger
      lines.push('', `Iteration ledger: ${ledger.entries} entry/entries; latest iteration ${ledger.latest.iteration} has open P0/P1 = ${ledger.currentP0P1}; stop advice: ${ledger.stop?.code || 'continue'}`)
    }
    if (value.criticReview?.latestVerdict) lines.push('', `Independent critic: ${value.criticReview.packets} packet(s), ${value.criticReview.verdicts} verdict(s); latest ${value.criticReview.latestVerdict.packetId} — ${value.criticReview.latestVerdict.counts?.total ?? 0} defect(s). Visual-review record, not a gate.`)
    if (value.graderHistory?.latest) lines.push('', `Grader history: ${value.graderHistory.runs} run(s); latest iteration ${value.graderHistory.latest.iteration ?? '?'} — ${value.graderHistory.latest.metricsComputed.join(', ') || 'no metrics computed'} (relative only, no pass threshold).`)
    if (value.state?.sculta?.runId) lines.push('', `Sculta (optional external): latest run ${value.state.sculta.runId} — ${value.state.sculta.glbReadback?.triangleCount ?? '?'} triangle(s), ${value.state.sculta.outputs?.glb || 'no glb'}; not part of acceptance.`)
    if (value.warnings?.length) lines.push('', ...listBlock('Warnings', value.warnings))
    if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
    return [{ type: 'text', text: lines.join('\n') }]
  }
  if (value.action === 'ledger') {
    const lines = [value.summary || 'Iteration ledger recorded.']
    if (value.ledgerPath) lines.push(`Ledger: ${value.ledgerPath}`)
    if (value.latest) {
      lines.push('', `Latest iteration ${value.latest.iteration}: ${value.latest.defectCount} defect(s)`)
      lines.push(`- By priority: P0 ${value.latest.byPriority.P0}, P1 ${value.latest.byPriority.P1}, P2 ${value.latest.byPriority.P2}, P3 ${value.latest.byPriority.P3}`)
      lines.push(`- Open: P0 ${value.latest.openByPriority.P0}, P1 ${value.latest.openByPriority.P1}, P2 ${value.latest.openByPriority.P2}, P3 ${value.latest.openByPriority.P3}`)
    }
    if (value.stop) lines.push(`Stop advice: ${value.stop.recommended ? value.stop.code : 'continue'} — ${value.stop.message}`)
    if (value.warnings?.length) lines.push('', ...listBlock('Warnings', value.warnings))
    if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
    return [{ type: 'text', text: lines.join('\n') }]
  }
  if (value.action === 'preset' || value.action === 'recipe') {
    const lines = [value.summary || (value.action === 'recipe' ? 'Review recipe finished.' : 'Review preset finished.')]
    if (value.presetPath) lines.push(`Preset: ${value.presetPath}`)
    if (value.recipePath) lines.push(`Recipe: ${value.recipePath}`)
    if (value.dryRun) lines.push('Dry run: no files were written and no timeline event was appended.')
    if (Array.isArray(value.steps)) {
      lines.push('', 'Steps:')
      for (const step of value.steps) {
        const mark = value.dryRun ? (step.ready ? '[ready]' : '[missing]') : (step.ok ? '[ok]' : '[failed]')
        const suffix = step.missing?.length ? ` — missing: ${step.missing.join('; ')}` : ''
        lines.push(`- ${mark} ${step.index}. ${step.action}: ${step.summary || ''}${suffix}`)
      }
    }
    if (value.warnings?.length) lines.push('', ...listBlock('Warnings', value.warnings))
    if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
    return [{ type: 'text', text: lines.join('\n') }]
  }
  if (value.action === 'critic_prepare') {
    const lines = [value.summary || 'Blind critic packet prepared.']
    if (value.packetDir) lines.push(`Packet: ${value.packetDir}`)
    if (value.briefPath) lines.push(`Brief: ${value.briefPath}`)
    if (value.manifestPath) lines.push(`Manifest: ${value.manifestPath}`)
    if (Array.isArray(value.files)) lines.push('', 'Packet files:', ...value.files.map((file) => `- ${file}`))
    if (value.note) lines.push('', value.note)
    if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
    return [{ type: 'text', text: lines.join('\n') }]
  }
  if (value.action === 'critic_record') {
    const lines = [value.summary || 'Critic verdict recorded.']
    if (value.verdictPath) lines.push(`Verdicts: ${value.verdictPath}`)
    if (value.defects?.length) {
      lines.push('', 'Critic defects:')
      for (const defect of value.defects) lines.push(`- ${defect.priority} ${defect.observation} [${Array.isArray(defect.evidence) ? defect.evidence.join(', ') : defect.evidence}]`)
    }
    if (value.note) lines.push('', value.note)
    if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
    return [{ type: 'text', text: lines.join('\n') }]
  }
  if (value.action === 'grade') {
    const lines = [value.summary || 'Relative-only grader completed.']
    if (value.reportPath) lines.push(`Report: ${value.reportPath}`)
    if (value.historyPath) lines.push(`History: ${value.historyPath}`)
    if (Array.isArray(value.comparisons) && value.comparisons.length) {
      lines.push('', 'Same-pair history comparisons (relative only):')
      for (const item of value.comparisons.slice(0, 12)) lines.push(`- ${item.key || item.label || 'pair'}: ${JSON.stringify(item.delta ?? item.deltas ?? item)}`)
    }
    if (Array.isArray(value.skipped) && value.skipped.length) {
      lines.push('', 'Soft-skipped metrics:')
      for (const item of value.skipped) lines.push(`- ${item.metric}: ${item.reason || 'unavailable'}`)
    }
    if (value.note) lines.push('', value.note)
    if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
    return [{ type: 'text', text: lines.join('\n') }]
  }
  if (value.action === 'palette') {
    const lines = [value.summary || 'Palette sampled.']
    if (value.reportPath) lines.push(`Report: ${value.reportPath}`)
    if (Array.isArray(value.regions) && value.regions.length) {
      lines.push('', 'Sampled regions:')
      for (const region of value.regions) {
        const uniformity = region.uniformity && typeof region.uniformity === 'object' ? `; uniformity ${region.uniformity.level} (mean abs deviation ${region.uniformity.meanAbsDeviation}/255)` : ''
        lines.push(`- ${region.label || region.name || 'region'}: ${region.hex} sRGB; baseColor ${JSON.stringify(region.baseColor ?? region.linear)}${uniformity}`)
      }
    }
    if (Array.isArray(value.swatches) && value.swatches.length) {
      lines.push('', 'Dominant swatches:')
      for (const swatch of value.swatches) lines.push(`- ${swatch.hex} (${Math.round(Number(swatch.share) * 100)}% share); linear ${JSON.stringify(swatch.linear)}`)
    }
    if (value.roughnessGuidance) lines.push('', `Roughness guidance: ${typeof value.roughnessGuidance === 'string' ? value.roughnessGuidance : JSON.stringify(value.roughnessGuidance)}`)
    if (Array.isArray(value.planEvidence) && value.planEvidence.length) lines.push('', 'Plan evidence suggestions (copy only what the image confirms):', ...value.planEvidence.map((item) => '- ' + JSON.stringify(item)))
    if (value.planModified === false) lines.push('', 'plan.json was not modified.')
    if (value.caveats?.length) lines.push('', ...listBlock('Caveats', value.caveats))
    if (value.warnings?.length) lines.push('', ...listBlock('Warnings', value.warnings))
    if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
    return [{ type: 'text', text: lines.join('\n') }]
  }

  const lines = [value.summary || 'Review sheet created.']
  if (value.sheetPath) lines.push(`Sheet: ${value.sheetPath}`)
  if (value.reportPath) lines.push(`Report: ${value.reportPath}`)
  if (Array.isArray(value.images) && value.images.length > 0) lines.push('', 'Images in sheet:', ...value.images.map((file) => `- ${file}`))
  if (value.warnings?.length) lines.push('', ...listBlock('Warnings', value.warnings))
  if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
  return [{ type: 'text', text: lines.join('\n') }]
}

function requireProjectDir(args) {
  if (typeof args.project_dir !== 'string' || args.project_dir.trim().length === 0) throw new Error('project_dir is required for this action. Pass the absolute project directory returned by blender_anything_ingest.')
  return args.project_dir
}

function timelineDataFor(kind, result) {
  if (!isRecord(result)) return undefined
  const data = {}
  if (kind === 'ingest' || kind === 'plan') {
    if (isRecord(result.counts)) data.counts = result.counts
    if (kind === 'ingest' && Array.isArray(result.sources)) {
      data.videoBackends = [...new Set(result.sources.map((source) => source?.videoBackend).filter(Boolean))]
    }
  }
  if (kind === 'build' || kind === 'render') {
    if (result.engine) data.engine = result.engine
    if (result.engineId) data.engineId = result.engineId
    if (result.lookdev === true) data.lookdev = true
    if (Array.isArray(result.renders)) data.viewCount = result.renders.length
    if (isRecord(result.stats)) {
      if (result.stats.objectCount !== undefined) data.objectCount = result.stats.objectCount
      if (result.stats.triangleCount !== undefined) data.triangleCount = result.stats.triangleCount
    }
    if (result.scriptSha256) data.scriptSha256 = result.scriptSha256
  }
  if (kind === 'compare') {
    if (result.mode) data.mode = result.mode
    if (result.sheetPath) data.sheetPath = result.sheetPath
    if (Array.isArray(result.pairs)) data.pairCount = result.pairs.length
  }
  if (kind === 'ledger') {
    if (Number.isInteger(result.iteration)) data.iteration = result.iteration
    if (Number.isInteger(result.currentP0P1)) data.currentP0P1 = result.currentP0P1
    if (result.stop?.recommended === true) data.stopRecommended = true
  }
  if (kind === 'export' && isRecord(result.deliverables)) {
    data.glb = result.deliverables.glb
    data.report = result.deliverables.report
    if (result.glbReadback?.ok === true) data.glbReadbackOk = true
  }
  if (kind === 'sculta') {
    if (isRecord(result.sculta)) {
      if (result.sculta.version) data.scultaVersion = result.sculta.version
      if (Number.isFinite(result.sculta.durationMs)) data.scultaDurationMs = result.sculta.durationMs
    }
    if (isRecord(result.outputs)) data.formats = Object.keys(result.outputs)
    if (result.scriptSha256) data.scriptSha256 = result.scriptSha256
    if (isRecord(result.glbReadback)) {
      if (result.glbReadback.triangleCount !== undefined) data.triangleCount = result.glbReadback.triangleCount
      if (result.glbReadback.meshCount !== undefined) data.meshCount = result.glbReadback.meshCount
      if (result.glbReadback.materialCount !== undefined) data.materialCount = result.glbReadback.materialCount
    }
    if (result.code) data.code = result.code
  }
  return Object.keys(data).length > 0 ? data : undefined
}

/** Run one mutating tool action and append a compact timeline event (best-effort). */
async function withTimeline(projectDir, kind, run) {
  const started = Date.now()
  try {
    const result = await run()
    const ok = result?.ok !== false
    await recordTimelineEvent(projectDir, {
      kind,
      ok,
      summary: result?.summary || `${kind} ${ok ? 'completed' : 'failed'}`,
      runId: result?.runId,
      iteration: result?.iteration,
      durationMs: Number.isFinite(result?.durationMs) ? result.durationMs : Date.now() - started,
      data: timelineDataFor(kind, result),
    })
    return result
  } catch (error) {
    await recordTimelineEvent(projectDir, {
      kind,
      ok: false,
      summary: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - started,
    })
    throw error
  }
}


/** Validate/save/plan/execute a copyable project-local review recipe (optional build step). */
async function reviewRecipeAction(args, projectDir, config, signal) {
  const fromFile = args.recipe === undefined || args.recipe === null
  const raw = fromFile ? await readJsonFile(recipePath(projectDir)) : args.recipe
  if (fromFile && raw === null) throw new Error('No review-recipe.json found in ' + projectDir + '. Pass a recipe object to save one, or copy review-recipe.json into the project first.')
  const validation = validateRecipe(raw)
  if (!validation.ok) throw new Error('Review recipe validation failed:\n- ' + validation.errors.join('\n- '))
  const recipe = raw
  const plan = await planRecipe({ projectDir, recipe, config })
  const dryRun = args.dry_run === true
  const stopOnError = args.stop_on_error === undefined ? recipe.stopOnError !== false : args.stop_on_error === true
  const base = { action: 'recipe', projectDir, dryRun, recipePath: recipePath(projectDir), schemaVersion: RECIPE_SCHEMA_VERSION, recipeName: recipe.name || null, stopOnError }
  if (dryRun) {
    const missing = plan.steps.flatMap((step) => step.missing.map((item) => step.index + ': ' + item))
    return {
      ...base, ok: true, ready: plan.ready, steps: plan.steps, warnings: plan.warnings,
      summary: 'Dry run of review recipe ' + (recipe.name ? '"' + recipe.name + '" ' : '') + ': ' + (plan.ready ? 'all ' + plan.steps.length + ' step(s) are ready.' : 'prerequisites are missing for ' + plan.steps.filter((step) => !step.ready).length + ' step(s).'),
      nextSteps: plan.ready ? ['Copy review-recipe.json to another project or call action=recipe without dry_run to execute it.'] : ['Fix the missing prerequisites listed in steps, then dry_run again.', ...missing.slice(0, 6)],
    }
  }
  if (!plan.ready) {
    return {
      ...base, ok: false, code: 'RECIPE_NOT_READY', ready: false, steps: plan.steps, warnings: plan.warnings,
      summary: 'Review recipe not started: prerequisites are missing.',
      nextSteps: ['Fix the missing prerequisites listed in steps, then call action=recipe again.'],
    }
  }
  const savedPath = fromFile ? recipePath(projectDir) : await saveRecipe(projectDir, recipe)
  const executed = await executeReviewPreset({
    preset: recipe, stopOnError,
    runStep: async (step) => {
      if (step.action === 'build') return await withTimeline(projectDir, 'build', () => buildAction({ rawProjectDir: projectDir, script: step.script, autoRender: step.auto_render !== false, views: step.views, size: step.size, engine: step.engine, lookdev: step.lookdev, timeoutMs: step.timeout_ms, config, signal }))
      if (step.action === 'compare') return await withTimeline(projectDir, 'compare', () => compareAction({ rawProjectDir: projectDir, pairs: step.pairs, config, signal }))
      if (step.action === 'render_views') return await withTimeline(projectDir, 'render', () => renderAction({ rawProjectDir: projectDir, views: step.views, size: step.size, engine: step.engine, lookdev: step.lookdev, config, signal }))
      if (step.action === 'export') return await withTimeline(projectDir, 'export', () => exportAction({ rawProjectDir: projectDir, basename: step.basename, config, signal }))
      throw new Error('Unsupported recipe step: ' + String(step.action))
    },
  })
  const failed = executed.steps.find((step) => !step.ok)
  return {
    ...base, ok: executed.ok, ready: true, saved: !fromFile, steps: executed.steps, executed: executed.executed, stoppedAt: executed.stoppedAt, warnings: plan.warnings,
    summary: executed.ok
      ? 'Review recipe ' + (recipe.name ? '"' + recipe.name + '" ' : '') + 'completed ' + executed.steps.length + ' step(s).'
      : 'Review recipe stopped at step ' + (executed.stoppedAt || '?') + (failed?.summary ? ': ' + failed.summary : '.'),
    nextSteps: executed.ok
      ? ['Inspect the updated review/renders/deliverables, then call blender_anything_review action=status for acceptance checks.']
      : ['Fix the failed step, then call blender_anything_review action=recipe again.'],
    ...(executed.ok ? {} : { code: 'RECIPE_STEP_FAILED' }),
  }
}

/** Record one iteration's P0-P3 defect ledger and return stop advice. */
async function reviewLedgerAction(args, projectDir) {
  const project = await loadProject(projectDir)
  if (!project) throw new Error('No project.json in ' + projectDir + '. Call blender_anything_ingest first.')
  let iteration = args.iteration
  if (iteration === undefined) {
    if (Number.isInteger(project.iteration) && project.iteration > 0) iteration = project.iteration
    else {
      const existing = await readIterationLedger(projectDir)
      const max = existing?.entries?.reduce((value, item) => Math.max(value, Number.isInteger(item.iteration) ? item.iteration : 0), 0) || 0
      iteration = max + 1
    }
  }
  const recorded = await recordIterationLedgerEntry(projectDir, { iteration, defects: args.defects, summary: args.summary })
  const { ledgerPath, entry, replaced, ...derived } = recorded
  return {
    ok: true, action: 'ledger', projectDir, ledgerPath, iteration, replaced, entry, ...derived,
    summary: 'Recorded iteration ' + iteration + ' ledger: ' + entry.defects.length + ' defect(s), open P0/P1 ' + derived.currentP0P1 + '. ' + derived.stop.message,
    warnings: derived.stop?.recommended ? [derived.stop.message] : [],
    nextSteps: derived.stop?.recommended
      ? ['Stop iterating unless a new P0/P1 defect appears; address P2/P3 only if valuable.']
      : ['Fix the highest-priority open defects, rebuild, compare and record the next ledger.'],
  }
}

/** Validate/save/plan/execute a project-local review preset. */
async function reviewPresetAction(args, projectDir, config, signal) {
  const fromFile = args.preset === undefined || args.preset === null
  const raw = fromFile ? await readJsonFile(presetPath(projectDir)) : args.preset
  if (fromFile && raw === null) throw new Error('No review-preset.json found in ' + projectDir + '. Pass a preset object to save one, or create review-preset.json first.')
  const validation = validateReviewPreset(raw)
  if (!validation.ok) throw new Error('Review preset validation failed:\n- ' + validation.errors.join('\n- '))
  const preset = raw
  const plan = await planReviewPreset({ projectDir, preset, config })
  const dryRun = args.dry_run === true
  const stopOnError = args.stop_on_error === undefined ? preset.stopOnError !== false : args.stop_on_error === true
  const base = { action: 'preset', projectDir, dryRun, presetPath: presetPath(projectDir), schemaVersion: PRESET_SCHEMA_VERSION, presetName: preset.name || null, stopOnError }
  if (dryRun) {
    const missing = plan.steps.flatMap((step) => step.missing.map((item) => step.index + ': ' + item))
    return {
      ...base, ok: true, ready: plan.ready, steps: plan.steps, warnings: plan.warnings,
      summary: 'Dry run of review preset ' + (preset.name ? '"' + preset.name + '" ' : '') + ': ' + (plan.ready ? 'all ' + plan.steps.length + ' step(s) are ready.' : 'prerequisites are missing for ' + plan.steps.filter((step) => !step.ready).length + ' step(s).'),
      nextSteps: plan.ready ? ['Call blender_anything_review action=preset without dry_run to execute it.'] : ['Fix the missing prerequisites listed in steps, then dry_run again.', ...missing.slice(0, 6)],
    }
  }
  if (!plan.ready) {
    return {
      ...base, ok: false, code: 'PRESET_NOT_READY', ready: false, steps: plan.steps, warnings: plan.warnings,
      summary: 'Review preset not started: prerequisites are missing.',
      nextSteps: ['Fix the missing prerequisites listed in steps, then call action=preset again.'],
    }
  }
  const savedPath = fromFile ? presetPath(projectDir) : await saveReviewPreset(projectDir, preset)
  const executed = await executeReviewPreset({
    preset, stopOnError,
    runStep: async (step) => {
      if (step.action === 'compare') return await withTimeline(projectDir, 'compare', () => compareAction({ rawProjectDir: projectDir, pairs: step.pairs, config, signal }))
      if (step.action === 'render_views') return await withTimeline(projectDir, 'render', () => renderAction({ rawProjectDir: projectDir, views: step.views, size: step.size, engine: step.engine, lookdev: step.lookdev, config, signal }))
      if (step.action === 'export') return await withTimeline(projectDir, 'export', () => exportAction({ rawProjectDir: projectDir, basename: step.basename, config, signal }))
      throw new Error('Unsupported preset step: ' + String(step.action))
    },
  })
  const failed = executed.steps.find((step) => !step.ok)
  return {
    ...base, ok: executed.ok, ready: true, saved: !fromFile, steps: executed.steps, executed: executed.executed, stoppedAt: executed.stoppedAt, warnings: plan.warnings,
    summary: executed.ok
      ? 'Review preset ' + (preset.name ? '"' + preset.name + '" ' : '') + 'completed ' + executed.steps.length + ' step(s); review-preset.json is saved in the project.'
      : 'Review preset stopped at step ' + (executed.stoppedAt || '?') + (failed?.summary ? ': ' + failed.summary : '.'),
    nextSteps: executed.ok
      ? ['Inspect the updated review/renders/deliverables, then call blender_anything_review action=status for acceptance checks.']
      : ['Fix the failed step, then call blender_anything_review action=preset again.'],
    ...(executed.ok ? {} : { code: 'PRESET_STEP_FAILED' }),
  }
}

/**
 * Build the four DSH tool definitions for one normalized plugin config.
 * All tools are thin adapters: they validate tool arguments, call the workflow module,
 * and keep the canonical result lossless JSON.
 */
export function createTools(config) {
  const ingestTool = defineTool({
    name: 'blender_anything_ingest',
    description: 'Create or extend a reference-driven Blender project from video and/or image files. Extracts labeled video keyframes and contact sheets, indexes images, makes 2x2 detail crops for high-resolution stills, detects duplicate images, and writes references/reference.json plus EVIDENCE.md. Video decoding prefers ffmpeg (with ffprobe metadata when available) and falls back to OpenCV; each video source records its videoBackend. Pass max_video_frames (1-60) to override the configured per-video keyframe cap for one call, for example to sample a long video more or less densely. Optional include_edges adds first/last video frames; measurement_grid writes additive 100px coordinate-grid reference images. Video frames may carry sourceTimeSeconds (actual PTS) alongside the target timeSeconds. Call this first; then view the returned sheets with read_image and save an evidence-backed plan.',
    parameters: {
      project_dir: { type: 'string', required: true, description: 'Absolute directory for the modeling project. Created if missing.' },
      inputs: { type: 'array', items: { type: 'string' }, description: 'Image/video file paths. Omit to re-index inputs already recorded in references/reference.json.' },
      title: { type: 'string', description: 'Optional project title; defaults to the existing title or folder name.' },
      force: { type: 'boolean', description: 'Rebuild all derived reference files and IDs. Default false.' },
      max_video_frames: { type: 'integer', description: 'Optional per-video keyframe cap for this call (1-60). Overrides config.maxVideoFrames; default from plugin config (12).' },
      video_sample_fps: { type: 'number', description: 'Optional target sampled frames per second before the keyframe cap (0.1-30; default from plugin config 1). Raise it for denser sampling of short videos; combine with max_video_frames to allow more frames.' },
      include_edges: { type: 'boolean', description: 'Video sampling only: also capture the first and last safe video frame in addition to midpoint targets. Default false.' },
      measurement_grid: { type: 'boolean', description: 'Optional additive measurement helpers: write 100px labelled coordinate-grid reference images under references/grids/ and list them in derived.grids. Default false.' },
    },
    output: { schema: RESULT_SCHEMA, render: renderIngest },
    async execute(args, exec) {
      return await withTimeline(args.project_dir, 'ingest', () => ingestMedia({ rawProjectDir: args.project_dir, inputs: args.inputs, title: args.title, force: args.force === true, maxVideoFrames: args.max_video_frames, videoSampleFps: args.video_sample_fps, includeEdges: args.include_edges === true, measurementGrid: args.measurement_grid === true, config, signal: exec.signal }))
    },
  })

  const planTool = defineTool({
    name: 'blender_anything_plan',
    description: 'Save or read the evidence-backed modeling plan before writing geometry. The plan is a JSON object: {title, summary, scale:{status:"known"|"estimated"|"unknown", basis, unit?}, evidence:[{id, source, observation, confidence:"measured"|"estimated"|"guessed"}], parts:[{id, name, confidence, evidence:[evidence ids], dimensions_m?:[x,y,z], position_m?:[x,y,z], rotation_deg?:[x,y,z], notes?}], camera?:{position_m:[x,y,z], look_at_m:[x,y,z], focal_length_mm, sensor_width_mm?, confidence:"measured"|"estimated"|"guessed", source, notes?}, reconstruction?:{kind:"mesh"|"point-cloud"|"depth"|"camera-solve"|"other", source, confidence, license?, method?, files?:[project-relative paths], notes?}, assumptions?:[string]}. A plan camera lets render views=["refcam"] use a perspective camera instead of the auto-framed orthographic QA views; it needs explicit source and confidence, and is never calibrated automatically. action=save validates evidence references and writes plan.json + plan.md; action=get returns the current plan. Add extra design fields if useful. The plan records evidence and intent; it is not executable geometry.',
    parameters: {
      project_dir: { type: 'string', required: true, description: 'Absolute project directory created by blender_anything_ingest.' },
      action: { type: 'string', enum: ['save', 'get'], required: true, description: 'save writes and validates the supplied plan; get reads the saved plan.' },
      plan: { type: 'json', description: 'Required for action=save: the complete plan object described in the tool description.' },
    },
    output: { schema: RESULT_SCHEMA, render: renderPlan },
    async execute(args, exec) {
      const projectDir = requireProjectDir(args)
      const paths = projectPaths(projectDir)
      if (args.action === 'get') {
        const plan = await readPlan(projectDir)
        if (!plan) throw new Error(`No plan.json exists in ${projectDir}. Call blender_anything_plan action=save first.`)
        const reference = await readReference(projectDir)
        const validation = validatePlan(plan, reference)
        const stats = planStats(plan)
        return {
          ok: true, action: 'get', projectDir, plan, planPath: paths.planJson, markdownPath: paths.planMd,
          summary: `Loaded plan "${plan.title}": ${stats.parts} part(s), ${stats.evidence} evidence item(s).`,
          counts: stats, warnings: validation.ok ? validation.warnings : [...validation.errors, ...validation.warnings],
          nextSteps: validation.ok ? ['Update build.py to match the plan and call blender_anything_run action=build.'] : ['Fix the plan validation errors with action=save.'],
        }
      }
      return await withTimeline(projectDir, 'plan', async () => {
        if (!isRecord(args.plan)) throw new Error('action=save requires plan to be a JSON object. Read the tool description for the plan fields.')
        const reference = await readReference(projectDir)
        const validation = validatePlan(args.plan, reference)
        if (!validation.ok) throw new Error('Plan validation failed:\n- ' + validation.errors.join('\n- '))
        const plan = normalizePlan(args.plan)
        const stats = planStats(plan)
        await writeJsonFile(paths.planJson, plan)
        await writeTextFile(paths.planMd, renderPlanMarkdown(plan))
        const project = await loadProject(projectDir, { create: true, title: plan.title })
        project.title = plan.title
        project.plan = { savedAt: nowIso(), title: plan.title, parts: stats.parts, evidence: stats.evidence, byConfidence: stats.byConfidence, scaleStatus: plan.scale.status }
        await saveProject(projectDir, project)
        return {
          ok: true, action: 'save', projectDir, plan, planPath: paths.planJson, markdownPath: paths.planMd,
          summary: `Saved plan "${plan.title}": ${stats.parts} part(s) (${stats.byConfidence.measured} measured, ${stats.byConfidence.estimated} estimated, ${stats.byConfidence.guessed} guessed), ${stats.evidence} evidence item(s).`,
          counts: stats, warnings: validation.warnings,
          nextSteps: ['Implement build.py from the measured dimensions first, then add estimated and guessed details.', 'Call blender_anything_run action=build. After the previews render, inspect them and compare with the references.'],
        }
      })
    },
  })

  const runTool = defineTool({
    name: 'blender_anything_run',
    description: 'Run the Blender toolchain for a project. doctor checks Blender, Python, Pillow, NumPy, ffmpeg/ffprobe (preferred video decoder), OpenCV fallback, and bundled scripts. build runs build.py headlessly in Blender from an empty scene, saves scene.blend, then inspects and renders preview views. render re-renders the saved scene. export writes <slug>.blend, <slug>.glb, manifest.json and REPORT.md to deliverables/. build and render accept engine: workbench (default; material viewport colours) or eevee (scene materials, textures, world and lights; a temporary world is added when the scene has no world, and temporary key/fill/rim sun lights when it has no light objects). Pass lookdev: true for a temporary studio lookdev rig (three area lights scaled to the object, neutral world/floor, EEVEE/AgX; scene lights and world are hidden for that render only). Optional action=sculta runs a project-local .sculta script through a separately installed GPL-3.0-or-later Sculta CLI (never bundled, no auto-install): it always passes --strict/--critique/--scene, writes outputs under sculta/runs/<runId>/, verifies a real GLB readback and does not change acceptance. Build failures are returned as ok:false with the log path and tail, not as thrown tool errors.',
    parameters: {
      action: { type: 'string', enum: ['doctor', 'build', 'render', 'export', 'sculta'], required: true, description: 'Which operation to run. sculta is the optional external Sculta backend (GPL-3.0-or-later; not bundled or auto-installed).' },
      project_dir: { type: 'string', description: 'Absolute project directory. Required for build, render, export and sculta; optional for doctor.' },
      script: { type: 'string', description: 'build or sculta only: project-relative script path. build defaults to build.py; sculta requires a .sculta file (e.g. sculta/main.sculta).' },
      auto_render: { type: 'boolean', description: 'build only: render preview views after a successful build. Default true.' },
      views: { type: 'array', items: { type: 'string', enum: [...VIEWS] }, description: 'Preview views: front, right, back, left, top, iso, iso_back, refcam. refcam is a perspective view from plan.camera (position_m, look_at_m, focal_length_mm, source, confidence); it fails clearly if the plan has no camera. Default comes from plugin config (front, right, back, iso).' },
      size: { type: 'integer', description: 'Render resolution in pixels (square, 256-2048). Default from plugin config (800).' },
      engine: { type: 'string', enum: [...RENDER_ENGINES], description: 'build and render only: preview render engine. workbench (default) shades material viewport colours; eevee renders scene materials, textures, world and lights and adds a temporary world and/or key, fill and rim sun lights only when the scene lacks them. Default from plugin config (workbench).' },
      lookdev: { type: 'boolean', description: 'build and render only: use the temporary lookdev studio rig instead of the scene lighting — three area lights scaled to the object, a neutral studio world and a ground plane, rendered with EEVEE/AgX. The scene lights/world are hidden during the render only; nothing is saved. Default from plugin config (false).' },
      lookdev_hdri: { type: 'string', description: 'build and render only: optional local equirectangular HDRI path for lookdev (implies lookdev, no network/download; cannot combine with qa_style). The world is replaced only for this render and restored; report.lighting.lookdev.hdri records path/source/size. Default neutral studio world.' },
      qa_style: { type: 'string', enum: ['clay', 'wire'], description: 'build and render only: optional QA shading pass — clay (neutral matte studio colour) or wire (topology wireframe). Forces Workbench, cannot be combined with lookdev:true, and writes style-prefixed views (clay-iso, wire-iso) without overwriting normal renders. Default none.' },
      timeout_ms: { type: 'integer', description: 'build or sculta only: override the action timeout from plugin config (1000-3600000 ms). For sculta the config field is scultaTimeoutSeconds.' },
      basename: { type: 'string', description: 'export only: output file basename without extension. Default derives from the project title.' },
      out: { type: 'array', items: { type: 'string', enum: [...SCULTA_FORMATS] }, description: 'sculta only: output formats to request (default [glb, png, svg]). A non-empty subset of glb/png/svg and it must include glb, because success requires a real GLB readback.' },
    },
    output: { schema: RESULT_SCHEMA, render: renderRun },
    async execute(args, exec) {
      if (args.action === 'doctor') {
        return await doctorAction(config, { rawProjectDir: args.project_dir || null, signal: exec.signal })
      }
      const projectDir = requireProjectDir(args)
      if (args.action === 'build') {
        return await withTimeline(projectDir, 'build', () => buildAction({ rawProjectDir: projectDir, script: args.script, autoRender: args.auto_render !== false, views: args.views, size: args.size, engine: args.engine, lookdev: args.lookdev, lookdevHdri: args.lookdev_hdri, qaStyle: args.qa_style, timeoutMs: args.timeout_ms, config, signal: exec.signal }))
      }
      if (args.action === 'render') {
        return await withTimeline(projectDir, 'render', () => renderAction({ rawProjectDir: projectDir, views: args.views, size: args.size, engine: args.engine, lookdev: args.lookdev, lookdevHdri: args.lookdev_hdri, qaStyle: args.qa_style, config, signal: exec.signal }))
      }
      if (args.action === 'export') {
        return await withTimeline(projectDir, 'export', () => exportAction({ rawProjectDir: projectDir, basename: args.basename, config, signal: exec.signal }))
      }
      if (args.action === 'sculta') {
        return await withTimeline(projectDir, 'sculta', () => scultaAction({ rawProjectDir: projectDir, script: args.script, out: args.out, timeoutMs: args.timeout_ms, config, signal: exec.signal }))
      }
      throw new Error(`Unsupported action: ${String(args.action)}`)
    },
  })

  const reviewTool = defineTool({
    name: 'blender_anything_review',
    description: 'Review a project. action=status reports the checklist (including meshAudit), acceptance checks and next missing step. action=compare builds a side-by-side reference-vs-render JPG from pairs [{reference, render, label?}] and returns its path plus heuristic pixel metrics; read the sheet with read_image. reference is a reference id (image-01, a frame id, a detail-crop id) or an image path; render is a latest view name (front, iso, …) or an image path. Omit pairs to get a contact sheet of the latest renders only. action=preset validates or saves a project-local review-preset.json (compare / render_views / export steps), supports dry_run planning and stop_on_error, and executes the steps in order. action=recipe validates/saves/executes a copyable project-local review-recipe.json (optional build + compare/render_views/export) with the same dry_run/stopOnError semantics. action=ledger records a P0-P3 defect ledger for one iteration (each defect needs observation + evidence) to reviews/iterations.json and returns a heuristic stop recommendation. action=palette samples median sRGB/linear colours from normalized regions and/or dominant non-background swatches of a reference image, writes reviews/palette-NN.json and returns ready-to-paste plan evidence (never edits plan.json). action=critic_prepare builds an immutable blind critic packet (references + renders + rubric only) under reviews/critic-NN/; action=critic_record validates and records a separate reviewer verdict. action=grade runs optional relative-only image metrics (SSIM default; LPIPS/CLIP only when installed, otherwise soft-skipped), with same-pair across-iteration history and no pass threshold.',
    parameters: {
      action: { type: 'string', enum: ['compare', 'status', 'preset', 'recipe', 'ledger', 'palette', 'critic_prepare', 'critic_record', 'grade'], required: true, description: 'compare makes a review sheet; status summarizes acceptance and the project; preset dry-runs or executes review-preset.json; recipe dry-runs or executes a copyable review-recipe.json (optional build); ledger records one iteration of P0-P3 defects; palette samples reference colours; critic_prepare builds a blind critic packet and critic_record stores its verdict; grade runs relative-only optional metrics.' },
      image: { type: 'string', description: 'palette only: reference id (image-01, detail crop id, etc.) or image path to sample.' },
      regions: { type: 'json', description: 'palette only: optional normalized regions, e.g. [{name, x, y, w, h, weight?}] with 0..1 coordinates; each region reports a median colour, uniformity and sRGB→linear suggestion.' },
      max_swatches: { type: 'integer', description: 'palette only: number of automatic dominant non-background swatches (1-12, default 5).' },
      source_id: { type: 'string', description: 'palette only: evidence source id for the suggested plan evidence (defaults to the image name/reference id).' },
      out: { type: 'string', description: 'palette only: optional project-relative JSON report path; default reviews/palette-NN.json.' },
      project_dir: { type: 'string', required: true, description: 'Absolute project directory.' },
      pairs: { type: 'array', items: { type: 'json' }, description: 'compare/critic_prepare/grade only: up to 6 objects {reference, render, label?, referenceMask?, renderMask?} (grade also accepts key). reference ids come from references/reference.json; render names come from the latest rendered views.' },
      preset: { type: 'json', description: 'preset only: optional review preset object. Without dry_run it is validated and written to review-preset.json before execution; omit it to load the existing file. Schema: {schemaVersion:1, name?, description?, stopOnError?, steps:[{action:"compare", pairs:[...]}|{action:"render_views", views?, size?, engine?, lookdev?}|{action:"export", basename?}]}.' },
      recipe: { type: 'json', description: 'recipe only: optional copyable review recipe object (schemaVersion 1). Same fields as preset but steps may be build/compare/render_views/export; a build step accepts script?, auto_render?, views?, size?, engine?, lookdev?, timeout_ms?. Without dry_run it is written to review-recipe.json before execution; omit it to load the existing file.' },
      dry_run: { type: 'boolean', description: 'preset/recipe only: validate and plan without writing files, changing the timeline, or executing any step. Default false.' },
      stop_on_error: { type: 'boolean', description: 'preset/recipe only: stop at the first failed step (default from preset.stopOnError / recipe.stopOnError, which defaults to true).' },
      defects: { type: 'array', items: { type: 'json' }, description: 'ledger only: array of {priority:"P0"|"P1"|"P2"|"P3", observation:string, evidence:string|string[], area?, id?, status?:"open"|"fixed"|"accepted"}. Empty allowed for a clean round. Each defect must cite evidence.' },
      iteration: { type: 'integer', description: 'ledger/grade only: build iteration to record (ledger defaults to the latest build iteration, or last ledger iteration + 1; grade defaults to the latest build iteration).' },
      summary: { type: 'string', description: 'ledger only: optional one-line summary of the round (max 500 chars).' },
      packet: { type: 'string', description: 'critic_record only: critic packet id, e.g. critic-01, returned by critic_prepare.' },
      verdict: { type: 'json', description: 'critic_record only: independent critic verdict object {reviewer?, summary?, defects:[{priority:"P0"…"P3", observation, evidence, area?, id?}]}. Must match the packet manifest; only the verdict is recorded, never builder reasoning.' },
      metrics: { type: 'array', items: { type: 'string', enum: ['ssim', 'lpips', 'clip'] }, description: 'grade only: optional metric names (default ssim). LPIPS/CLIP require optional Python dependencies and soft-skip when unavailable.' },
      record_history: { type: 'boolean', description: 'grade only: append this run to reviews/grader-history.json. Default true.' },
      report_path: { type: 'string', description: 'grade only: optional report JSON path (project-relative or absolute); default reviews/grader-NN.json.' },
      disable_optional: { type: 'boolean', description: 'grade only: force LPIPS/CLIP to soft-skip even if installed (useful for deterministic runs).' },
    },
    output: { schema: RESULT_SCHEMA, render: renderReview },
    async execute(args, exec) {
      const projectDir = requireProjectDir(args)
      if (args.action === 'status') {
        const value = await statusAction({ rawProjectDir: projectDir, config })
        const [criticReview, graderHistory] = await Promise.all([criticSummary(projectDir), graderHistorySummary(projectDir)])
        return { ...value, criticReview, graderHistory }
      }
      if (args.action === 'ledger') return await withTimeline(projectDir, 'ledger', () => reviewLedgerAction(args, projectDir))
      if (args.action === 'preset') return await reviewPresetAction(args, projectDir, config, exec.signal)
      if (args.action === 'recipe') return await reviewRecipeAction(args, projectDir, config, exec.signal)
      if (args.action === 'palette') return await paletteAction({ rawProjectDir: projectDir, image: args.image, regions: args.regions, maxSwatches: args.max_swatches, sourceId: args.source_id, out: args.out, config, signal: exec.signal })
      if (args.action === 'critic_prepare') return await criticPrepareAction({ rawProjectDir: projectDir, pairs: args.pairs, config })
      if (args.action === 'critic_record') return await criticRecordAction({ rawProjectDir: projectDir, packet: args.packet, verdict: args.verdict })
      if (args.action === 'grade') return await graderAction({ rawProjectDir: projectDir, pairs: args.pairs, iteration: args.iteration, metrics: args.metrics, recordHistory: args.record_history !== false, reportPath: args.report_path, disableOptional: args.disable_optional === true, config, signal: exec.signal })
      return await withTimeline(projectDir, 'compare', () => compareAction({ rawProjectDir: projectDir, pairs: args.pairs, config, signal: exec.signal }))
    },
  })

  return [ingestTool, planTool, runTool, reviewTool]
}
