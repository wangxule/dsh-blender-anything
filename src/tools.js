/** DSH tool definitions for dsh-blender-anything. */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { existsSync } from 'node:fs'
import path from 'node:path'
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
import { calibrateAction, measureAction } from './measure.js'
import { criticPrepareAction, criticRecordAction, criticSummary } from './critic.js'
import { graderAction, graderHistorySummary } from './grader.js'
import { scultaAction, SCULTA_FORMATS } from './sculta.js'
import { engineCatalogView, engineHelpView, engineCallAction } from './engine.js'
import { currentReviewBinding } from './evidence-lock.js'
import { handoffAction } from './handoff.js'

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

// The engine tool reports runtime provenance as an object (name, version, treeDigest, ...),
// while build/render actions report the preview engine as a string.
const ENGINE_RESULT_SCHEMA = {
  ...RESULT_SCHEMA,
  properties: {
    ...RESULT_SCHEMA.properties,
    engine: { type: 'object', additionalProperties: true },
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
  if (isRecord(value.calibration)) {
    const c = value.calibration
    lines.push(`Calibration ${c.id}: ${c.image} · ${c.pxPerMm} px/mm · ${c.status} · confidence ${c.confidence}${c.plane ? ` · plane ${c.plane}` : ''}`)
    lines.push(`Calibrations: ${value.calibrationsPath || 'references/calibrations.json'}`)
  }
  if (Array.isArray(value.measurements) && value.measurements.length > 0) {
    lines.push('', 'Measurements:')
    for (const item of value.measurements) lines.push(`- ${item.id} ${item.label}: ${item.mm} mm (${item.px} px, confidence ${item.confidence})`)
    lines.push(`Measurements file: ${value.measurementsPath || 'references/measurements.json'}`)
  }
  if (Array.isArray(value.planEvidence) && value.planEvidence.length > 0) {
    lines.push('', 'Plan evidence (paste into plan.evidence):')
    for (const item of value.planEvidence) lines.push(`- ${JSON.stringify(item)}`)
  }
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
    if (value.contract) {
      const contract = value.contract
      lines.push('', `Plan contract (${contract.acceptance || 'strict'}): ${contract.ok ? 'met' : 'not met'}`)
      for (const check of contract.checks || []) lines.push(`- ${check.ok ? '[ok]' : '[failed]'} ${check.name}: ${check.ok ? 'pass' : (check.summary || (check.failures || []).slice(0, 2).join('; ') || 'failed')}`)
      for (const error of (contract.errors || []).slice(0, 8)) lines.push(`- error: ${error}`)
    }
    if (value.state?.iterationLedger?.latest) {
      const ledger = value.state.iterationLedger
      const across = ledger.openAcrossP0P1 !== undefined ? `, open P0/P1 across rounds = ${ledger.openAcrossP0P1}` : ''
      lines.push('', `Iteration ledger: ${ledger.entries} entry/entries; latest iteration ${ledger.latest.iteration} has open P0/P1 = ${ledger.currentP0P1}${across}; stop advice: ${ledger.stop?.code || 'continue'}`)
    }
    if (value.criticReview?.latestVerdict) {
      const critic = value.criticReview.latestVerdict
      const health = critic.health ? ` Control health: ${critic.health.status} (ok=${critic.health.ok}, ${critic.health.controlCount} control pair(s)).` : ''
      const independence = critic.independent !== undefined || critic.reviewSession ? ` independent=${critic.independent === true}; session=${critic.reviewSession || 'not stated'}.` : ''
      lines.push('', `Independent critic: ${value.criticReview.packets} packet(s), ${value.criticReview.verdicts} verdict(s); latest ${critic.packetId} — ${critic.counts?.total ?? 0} defect(s).${health}${independence} Visual-review record; a plan contract can require it.`)
    }
    if (value.graderHistory?.latest) lines.push('', `Grader history: ${value.graderHistory.runs} run(s); latest iteration ${value.graderHistory.latest.iteration ?? '?'} — ${value.graderHistory.latest.metricsComputed.join(', ') || 'no metrics computed'} (relative only, no pass threshold).`)
    if (value.state?.sculta?.runId) lines.push('', `Sculta (optional external): latest run ${value.state.sculta.runId} — ${value.state.sculta.glbReadback?.triangleCount ?? '?'} triangle(s), ${value.state.sculta.outputs?.glb || 'no glb'}; not part of acceptance.`)
    if (value.warnings?.length) lines.push('', ...listBlock('Warnings', value.warnings))
    if (value.nextSteps?.length) lines.push('', ...listBlock('Next steps', value.nextSteps))
    return [{ type: 'text', text: lines.join('\n') }]
  }
  if (value.action === 'handoff') {
    const lines = [value.summary || 'Handoff snapshot written.']
    if (value.handoffPath) lines.push(`Handoff JSON: ${value.handoffPath}`)
    if (value.markdownPath) lines.push(`Handoff Markdown: ${value.markdownPath}`)
    if (value.openDefects) lines.push('', `Open defects across rounds: ${value.openDefects.total} total, ${value.openDefects.p0p1} P0/P1, unowned ${value.openDefects.unowned}. Owners: ${value.openDefects.owners?.join(', ') || 'none'}`)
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
    if (value.openAcrossRounds) lines.push(`Open across recorded rounds: ${value.openAcrossRounds.total} total, ${value.openAcrossRounds.p0p1} P0/P1 (latest snapshot open P0/P1 = ${value.currentP0P1 ?? '?'}).`)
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
    if (Number.isInteger(value.realPairCount)) lines.push('', `Real pairs: ${value.realPairCount}; hidden control pairs: ${value.controlCount ?? 0}. Control mapping is stored outside the packet.`)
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
    if (value.health) lines.push('', `Control-pair health: ${value.health.status} (ok=${value.health.ok}; ${value.health.controlCount} control pair(s), ${value.health.flaggedControls?.length ?? 0} flagged by P0/P1).`)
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

function renderEngine(_args, value) {
  if (!isRecord(value)) return [{ type: 'text', text: 'Precision engine action finished.' }]
  const lines = [value.summary || 'Precision engine action finished.']
  if (value.action === 'catalog' && isRecord(value.families)) {
    for (const [name, family] of Object.entries(value.families)) {
      if (!isRecord(family) || !isRecord(family.ops)) continue
      lines.push(`${name}: ${Object.keys(family.ops).join(', ')}`)
    }
  } else if (value.action === 'help' && isRecord(value.operation)) {
    lines.push(`Signature: ${value.operation.signature}`)
    lines.push(`Mode: ${value.operation.mode}${value.operation.contract === true ? '; allowed in contract engineChecks after validation' : ''}`)
  } else if (value.action === 'help' && isRecord(value.family)) {
    for (const [name, entry] of Object.entries(value.family.ops || {})) lines.push(`${name}: ${entry.summary}`)
  } else if (value.action === 'help' && isRecord(value.usage) && isRecord(value.families)) {
    for (const [key, text] of Object.entries(value.usage)) lines.push(`${key}: ${text}`)
    lines.push('Families: ' + Object.entries(value.families).map(([name, count]) => `${name} (${count})`).join(', '))
    if (Array.isArray(value.denyArgs) && value.denyArgs.length > 0) lines.push('Denied file-selection args: ' + value.denyArgs.join(', '))
    if (isRecord(value.buildOnly) && value.buildOnly.note) lines.push('Build-only: ' + value.buildOnly.note)
  } else if (value.callId) {
    lines.push(`Call: ${value.callId} (${value.execution}${value.verdict ? `, verdict ${value.verdict}` : ''})`)
    if (value.receipt) lines.push(`Receipt: ${value.receipt}`)
    if (Array.isArray(value.artifacts) && value.artifacts.length > 0) {
      lines.push(`Artifacts: ${value.artifacts.length}`)
      for (const artifact of value.artifacts.slice(0, 12)) lines.push(`  ${artifact.path}`)
    }
    if (value.resultOmitted) lines.push(`Full result: ${value.resultFile || value.receipt}`)
    else if (value.result !== undefined) {
      let rendered = ''
      try { rendered = JSON.stringify(value.result, null, 2) ?? String(value.result) } catch { rendered = String(value.result) }
      const limit = 6000
      lines.push('', 'Result:', rendered.length > limit ? rendered.slice(0, limit) + `\n… truncated; full result: ${value.receipt || value.resultFile || 'receipt'}` : rendered)
    }
  }
  listBlock('Warnings', value.warnings, 10).forEach((line) => lines.push(line))
  listBlock('Next steps', value.nextSteps, 6).forEach((line) => lines.push(line))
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
  if (kind === 'engine') {
    if (result.callId) data.callId = result.callId
    if (result.family) data.family = result.family
    if (result.op) data.op = result.op
    if (result.execution) data.execution = result.execution
    if (result.verdict) data.verdict = result.verdict
    if (result.receipt) data.receipt = result.receipt
    if (result.resultOmitted === true) data.resultOmitted = true
  }
  if (kind === 'handoff') {
    if (result.handoffId) data.handoffId = result.handoffId
    if (result.handoffPath) data.handoffPath = result.handoffPath
    if (result.openDefects) data.openDefects = result.openDefects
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
    // A failed action on an arbitrary directory must not turn it into a project.
    if (typeof projectDir === 'string' && existsSync(path.join(path.resolve(projectDir), 'project.json'))) {
      await recordTimelineEvent(projectDir, {
        kind,
        ok: false,
        summary: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - started,
      })
    }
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
  const recorded = await recordIterationLedgerEntry(projectDir, { iteration, defects: args.defects, summary: args.summary, carryForward: args.carry_forward === true })
  const { ledgerPath, entry, replaced, ...derived } = recorded
  return {
    ok: true, action: 'ledger', projectDir, ledgerPath, iteration, replaced, entry, ...derived,
    summary: 'Recorded iteration ' + iteration + ' ledger: ' + entry.defects.length + ' snapshot defect(s), open P0/P1 across rounds ' + derived.openAcrossP0P1 + ' (latest snapshot ' + derived.currentP0P1 + '). ' + derived.stop.message,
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
 * Build the five DSH tool definitions for one normalized plugin config.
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
    description: 'Save, read, calibrate or measure the evidence-backed modeling plan before writing geometry. The plan is a JSON object: {title, summary, scale:{status:"known"|"estimated"|"unknown", basis, unit?}, evidence:[{id, source, observation, confidence:"measured"|"estimated"|"guessed"}], parts:[{id, name, confidence, evidence:[evidence ids], dimensions_m?:[x,y,z], position_m?:[x,y,z], rotation_deg?:[x,y,z] (part frame for oriented dimensions), objects?:[build object names], notes?}], buildInputs?:[relative project file paths], camera?:{position_m:[x,y,z], look_at_m:[x,y,z], focal_length_mm, sensor_width_mm?, confidence:"measured"|"estimated"|"guessed", source, notes?}, reconstruction?:{kind:"mesh"|"point-cloud"|"depth"|"camera-solve"|"other", source, confidence, license?, method?, files?:[project-relative paths], notes?}, contract?:{version:1, acceptance?:"strict"|"advisory", requiredChecks:[...], toleranceMm?, builtDimensionsMode?:"auto"|"oriented"|"world", requiredParts?, requiredReferences?, minComparePairs?, maxOpenP0P1?, engineChecks?:[{id, op, args?, stage?:"build"|"review", pair?}]}, assumptions?:[string]}. objects maps Blender object names to plan parts for built-dimension accounting. buildInputs lists project-local parameter/data files copied or read by build.py; the evidence lock pins their hashes. A plan camera lets render views=["refcam"] use a perspective camera instead of the auto-framed orthographic QA views; it needs explicit source and confidence and is never calibrated automatically. action=save validates evidence references and writes plan.json + plan.md; action=get returns the current plan. For measured references, action=calibrate derives a 2D px/mm scale from known real length(s) between pixel points on a reference image (source, frame, closeup or grid) and writes references/calibrations.json plus ready-to-paste plan evidence; action=measure converts pixel pairs to millimetres using a saved calibration and writes references/measurements.json. Tag a measured pair with both part and dimension (x|y|z) to feed the dimensions contract check. These are 2D image-plane rulers only: valid for segments in the same plane as the known length(s), not a camera solve, and they do not correct perspective depth or lens distortion; calibrate each view separately. Points are [x, y] in that image pixel coordinates with origin top-left. Optional contract (version 1) fields: acceptance strict|advisory, requiredChecks from dimensions, builtDimensions, meshAudit, review, critic, ledger, engine, toleranceMm 0.01-1000 (default 2), builtDimensionsMode auto|oriented|world (default auto: rotated parts use the declared part-frame OBB, other parts use world AABB; oriented requires the local measurement), requiredParts (defaults to measured parts), requiredReferences (max 6), minComparePairs 1-6 (at least 2 for critic), maxOpenP0P1, and engineChecks [{id, op, args?, stage?, pair?}] (requires engine; build-stage allowed ops: audit_mesh, audit_scene, audit_duplicates, audit_connectivity, audit_gate, audit_overlap, audit_interference, clear_check, asm_scan, asm_gate; review-stage op visualreport_report requires a 1-based pair index, resolves ref/render from the bound review pair, and runs during compare). evidenceCurrent is always evaluated implicitly; including it in requiredChecks is allowed but redundant. A strict contract gates export and readyForExport before any deliverable is written; advisory failures only add warnings. build records contract engine checks and an evidence lock; export evaluates the contract. The plan records evidence and intent; it is not executable geometry.',
    parameters: {
      project_dir: { type: 'string', required: true, description: 'Absolute project directory created by blender_anything_ingest.' },
      action: { type: 'string', enum: ['save', 'get', 'calibrate', 'measure'], required: true, description: 'save writes and validates the supplied plan; get reads the saved plan; calibrate derives px/mm from known length(s); measure converts pixel pairs to millimetres with a saved calibration.' },
      plan: { type: 'json', description: 'Required for action=save: the complete plan object described in the tool description.' },
      image: { type: 'string', description: 'calibrate only: reference id (image-01, frame/closeup/grid id) or image path whose pixels are measured.' },
      known_mm: { type: 'number', description: 'calibrate shorthand: real length in millimetres between p1 and p2.' },
      p1: { type: 'json', description: 'calibrate shorthand: [x, y] first pixel endpoint in the image.' },
      p2: { type: 'json', description: 'calibrate shorthand: [x, y] second pixel endpoint in the image.' },
      label: { type: 'string', description: 'calibrate shorthand: label for the known length (for example "base diameter").' },
      known: { type: 'json', description: 'calibrate: array of {label?, p1:[x,y], p2:[x,y], mm} known lengths on one plane (up to 8). Use instead of known_mm/p1/p2 to check consistency.' },
      plane: { type: 'string', description: 'calibrate: named face/plane containing the known length(s), e.g. "base" or "front panel". Without it the calibration confidence is estimated, not measured.' },
      tolerance_pct: { type: 'number', description: 'calibrate: maximum disagreement between multiple known lengths before the scale is marked inconsistent (0.1-10, default 2).' },
      image_width: { type: 'integer', description: 'calibrate: pixel width for an image path not listed in references/reference.json.' },
      image_height: { type: 'integer', description: 'calibrate: pixel height for an image path not listed in references/reference.json.' },
      calibration: { type: 'string', description: 'measure: calibration id from action=calibrate, e.g. cal-01.' },
      pairs: { type: 'json', description: 'measure: array of {label?, p1:[x,y], p2:[x,y], part?, dimension?: "x"|"y"|"z"} pixel pairs on the calibration image (up to 16). part and dimension must be supplied together; the tagged measurement feeds plan.contract dimensions against parts[].dimensions_m. Each returns px, mm and m.' },
      notes: { type: 'string', description: 'calibrate/measure: optional note stored with the record.' },
    },
    output: { schema: RESULT_SCHEMA, render: renderPlan },
    async execute(args, exec) {
      const projectDir = requireProjectDir(args)
      const paths = projectPaths(projectDir)
      if (args.action === 'calibrate') {
        return await withTimeline(projectDir, 'plan', () => calibrateAction({
          rawProjectDir: projectDir, image: args.image, known: args.known, p1: args.p1, p2: args.p2, knownMm: args.known_mm,
          label: args.label, plane: args.plane, tolerancePct: args.tolerance_pct, notes: args.notes,
          imageWidth: args.image_width, imageHeight: args.image_height,
        }))
      }
      if (args.action === 'measure') {
        return await withTimeline(projectDir, 'plan', () => measureAction({
          rawProjectDir: projectDir, calibration: args.calibration, pairs: args.pairs, notes: args.notes,
        }))
      }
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
    description: 'Run the Blender toolchain for a project. doctor checks Blender, Python, Pillow, NumPy, ffmpeg/ffprobe (preferred video decoder), OpenCV fallback, bundled scripts, and the selected precision engine runtime integrity (required; vendored by default, or a compatible shared runtime selected with BLENDER_ANYTHING_ENGINE_RUNTIME). build runs build.py headlessly in Blender from an empty scene, saves scene.blend, inspects and renders preview views, runs automatic AABB plus part-frame OBB measurement and build-stage plan.contract engineChecks (review-stage checks run during compare), and writes an evidence lock binding plan, references, build inputs/script, scene, renders, engine receipts and toolchain; lock/check failures are reported as warnings, never as success. render re-renders the saved scene and refreshes the lock renders. export writes <slug>.blend, <slug>.glb, manifest.json and REPORT.md to deliverables/; when plan.contract exists it is evaluated before any deliverable is created, and a strict contract that is not met returns ok:false code=CONTRACT_NOT_MET with no deliverables written (advisory failures only warn). The manifest and report record contract, evidence lock and engine/review provenance. build and render accept engine: workbench (default; material viewport colours) or eevee (scene materials, textures, world and lights; a temporary world is added when the scene has no world, and temporary key/fill/rim sun lights when it has no light objects). Pass lookdev: true for a temporary studio lookdev rig (three area lights scaled to the object, neutral world/floor, EEVEE/AgX; scene lights and world are hidden for that render only). Optional action=sculta runs a project-local .sculta script through a separately installed GPL-3.0-or-later Sculta CLI (never bundled, no auto-install): it always passes --strict/--critique/--scene, writes outputs under sculta/runs/<runId>/, verifies a real GLB readback and does not change acceptance. Build failures are returned as ok:false with the log path and tail, not as thrown tool errors.',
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
    description: 'Review a project. action=status reports the checklist (including meshAudit and, when plan.contract exists, the evaluated contract with per-check results), acceptance checks and next missing step. action=compare builds a side-by-side reference-vs-render JPG from pairs [{reference, render, label?}] (up to 6) and returns its path plus heuristic pixel metrics and pair refs bound to the current evidence lock; read the sheet with read_image. When plan.contract declares stage=review engineChecks, compare also runs those checks from the bound pairs, writes receipts under reviews/engine/ and returns reviewEngineChecks/reviewBinding. reference is a reference id (image-01, a frame id, a detail-crop id) or an image path; render is a latest view name (front, iso, …) or an image path. Omit pairs to get a contact sheet of the latest renders only. action=preset validates or saves a project-local review-preset.json (compare / render_views / export steps), supports dry_run planning and stop_on_error, and executes the steps in order. action=recipe validates/saves/executes a copyable project-local review-recipe.json (optional build + compare/render_views/export) with the same dry_run/stopOnError semantics. action=ledger records P0-P3 defects with persistent, never-reused IDs in reviews/iterations.json, updates the cross-round registry and returns a heuristic stop recommendation; carry_forward snapshots all open defects into the round, and accounting always counts open defects across recorded rounds. action=palette samples median sRGB/linear colours from normalized regions and/or dominant non-background swatches of a reference image, writes reviews/palette-NN.json and returns ready-to-paste plan evidence (never edits plan.json). action=critic_prepare builds an immutable blind critic packet (only copied reference/render images, brief.md and manifest.json) under reviews/critic-NN/ with 1-8 real pairs and 0-2 hidden control pairs; controls are recorded only in reviews/critic-provenance.json and are never identified inside the packet. action=critic_record validates and records an independent reviewer verdict; include independent:true and a fresh reviewSession when a contract requires critic, and the verdict is bound to the current lock/review. Recorded health is healthy only when at least one control pair exists and no P0/P1 defect cites a control image. action=grade runs optional relative-only image metrics (SSIM default; LPIPS/CLIP only when installed, otherwise soft-skipped), with same-pair across-iteration history and no pass threshold. action=handoff writes a point-in-time team handoff snapshot under reviews/handoffs/ (handoff-NN.json + handoff-NN.md) with lock/contract/review/critic state, open defects grouped by owner, hashed artifacts and next steps; it does not change evidence or deliverables.',
    parameters: {
      action: { type: 'string', enum: ['compare', 'status', 'preset', 'recipe', 'ledger', 'palette', 'critic_prepare', 'critic_record', 'grade', 'handoff'], required: true, description: 'compare makes a review sheet; status summarizes acceptance and the project; preset dry-runs or executes review-preset.json; recipe dry-runs or executes a copyable review-recipe.json (optional build); ledger records one iteration of P0-P3 defects; palette samples reference colours; critic_prepare builds a blind critic packet and critic_record stores its verdict; grade runs relative-only optional metrics; handoff writes a hashed JSON/Markdown snapshot for team handoff.' },
      image: { type: 'string', description: 'palette only: reference id (image-01, detail crop id, etc.) or image path to sample.' },
      regions: { type: 'json', description: 'palette only: optional normalized regions, e.g. [{name, x, y, w, h, weight?}] with 0..1 coordinates; each region reports a median colour, uniformity and sRGB→linear suggestion.' },
      max_swatches: { type: 'integer', description: 'palette only: number of automatic dominant non-background swatches (1-12, default 5).' },
      source_id: { type: 'string', description: 'palette only: evidence source id for the suggested plan evidence (defaults to the image name/reference id).' },
      out: { type: 'string', description: 'palette only: optional project-relative JSON report path; default reviews/palette-NN.json.' },
      project_dir: { type: 'string', required: true, description: 'Absolute project directory.' },
      pairs: { type: 'array', items: { type: 'json' }, description: 'compare/critic_prepare/grade only: compare and grade accept up to 6 pair objects; critic_prepare accepts 1-8 real pairs (plus optional hidden controls under the 8-pair cap). Each is {reference, render, label?, referenceMask?, renderMask?}; grade also accepts key.' },
      controls: { type: 'integer', description: 'critic_prepare only: number of hidden control pairs (0-2). Default 1 when at least two real pairs fit under the 8-pair cap; 8 real pairs default to 0 with a warning. Controls are never marked inside the packet.' },
      preset: { type: 'json', description: 'preset only: optional review preset object. Without dry_run it is validated and written to review-preset.json before execution; omit it to load the existing file. Schema: {schemaVersion:1, name?, description?, stopOnError?, steps:[{action:"compare", pairs:[...]}|{action:"render_views", views?, size?, engine?, lookdev?}|{action:"export", basename?}]}.' },
      recipe: { type: 'json', description: 'recipe only: optional copyable review recipe object (schemaVersion 1). Same fields as preset but steps may be build/compare/render_views/export; a build step accepts script?, auto_render?, views?, size?, engine?, lookdev?, timeout_ms?. Without dry_run it is written to review-recipe.json before execution; omit it to load the existing file.' },
      dry_run: { type: 'boolean', description: 'preset/recipe only: validate and plan without writing files, changing the timeline, or executing any step. Default false.' },
      stop_on_error: { type: 'boolean', description: 'preset/recipe only: stop at the first failed step (default from preset.stopOnError / recipe.stopOnError, which defaults to true).' },
      defects: { type: 'array', items: { type: 'json' }, description: 'ledger only: array of {priority:"P0"|"P1"|"P2"|"P3", observation, evidence, area?, id?, status?, part?, owner?}. New defects omit id; updates reference an existing id and may change only some fields. Empty is allowed for a clean round. Each new defect must cite evidence.' },
      iteration: { type: 'integer', description: 'ledger/grade only: build iteration to record (ledger defaults to the latest build iteration, or last ledger iteration + 1; grade defaults to the latest build iteration).' },
      summary: { type: 'string', description: 'ledger only: optional one-line summary of the round (max 500 chars).' },
      carry_forward: { type: 'boolean', description: 'ledger only: copy all currently open registry defects into this round snapshot before applying updates. Default false; accounting always uses the registry regardless.' },
      packet: { type: 'string', description: 'critic_record only: critic packet id, e.g. critic-01, returned by critic_prepare.' },
      verdict: { type: 'json', description: 'critic_record only: independent critic verdict object {reviewer?, independent?, reviewSession?, summary?, defects:[{priority:"P0"…"P3", observation, evidence, area?, id?}]}. Set independent:true and a fresh reviewSession for strict contracts. Must match the packet manifest; only the verdict is recorded.' },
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
      if (args.action === 'handoff') return await withTimeline(projectDir, 'handoff', () => handoffAction({ rawProjectDir: projectDir, config }))
      if (args.action === 'preset') return await reviewPresetAction(args, projectDir, config, exec.signal)
      if (args.action === 'recipe') return await reviewRecipeAction(args, projectDir, config, exec.signal)
      if (args.action === 'palette') return await paletteAction({ rawProjectDir: projectDir, image: args.image, regions: args.regions, maxSwatches: args.max_swatches, sourceId: args.source_id, out: args.out, config, signal: exec.signal })
      if (args.action === 'critic_prepare') {
        const binding = await currentReviewBinding(projectDir)
        return await criticPrepareAction({ rawProjectDir: projectDir, pairs: args.pairs, config, controls: args.controls, binding })
      }
      if (args.action === 'critic_record') {
        const binding = await currentReviewBinding(projectDir)
        return await criticRecordAction({ rawProjectDir: projectDir, packet: args.packet, verdict: args.verdict, binding })
      }
      if (args.action === 'grade') return await graderAction({ rawProjectDir: projectDir, pairs: args.pairs, iteration: args.iteration, metrics: args.metrics, recordHistory: args.record_history !== false, reportPath: args.report_path, disableOptional: args.disable_optional === true, config, signal: exec.signal })
      return await withTimeline(projectDir, 'compare', () => compareAction({ rawProjectDir: projectDir, pairs: args.pairs, config, signal: exec.signal }))
    },
  })

  const engineTool = defineTool({
    name: 'blender_anything_engine',
    description: 'Read-only reference analysis, planning, fitting and verification with the precision engine (bundled by default, or a compatible shared runtime selected with BLENDER_ANYTHING_ENGINE_RUNTIME). action=catalog lists families and operations without Blender; action=help returns signatures, modes and constraints; action=call runs one operation in a fresh headless Blender process. Use it for image inspection/measurement/annotation, shape/vehicle/human planning, orthographic silhouette fitting, mesh/connectivity/clearance/assembly audits and visual reports. reference.planar_pose solves a planar homography and, when focal/intrinsics are supplied, an OpenCV-convention camera pose from Z=0 correspondences; it is single-view, has a front/back ambiguity, and only returns a suggested plan camera (never writes plan.camera). Gate operations report a verdict (pass/fail); analysis operations report completion and numbers but no quality verdict. call requires project_dir and writes evidence/engine/call-NN-<op>.json plus managed output artifacts; scene operations read scene.blend read-only and verify its hash. Geometry/material creation, rigs, scene edits and delivery exports are build-only: call ba_precision.api(...) or kit.api(...) in build.py. args must be a JSON object; relative input paths resolve against project_dir; output-path arguments and file selectors are rejected. timeout_ms is 1000-600000 (default 120000).',
    parameters: {
      action: { type: 'string', enum: ['catalog', 'help', 'call'], required: true, description: 'catalog lists allowed families/operations; help returns signatures and constraints; call executes one operation and records a receipt.' },
      family: { type: 'string', description: 'Engine family (reference, fit, planning, audit, assembly, visual). Required for call; optional filter for catalog/help.' },
      op: { type: 'string', description: 'Operation name within the family. Required for call; optional for help. Call action=help first to see its signature.' },
      args: { type: 'json', description: 'Operation arguments as a JSON object. Omit managed output paths (out/out_dir); artifacts are returned in the result.' },
      project_dir: { type: 'string', description: 'Absolute project directory. Required for call; catalog/help do not need it.' },
      timeout_ms: { type: 'integer', description: 'call only: process timeout in milliseconds, 1000-600000 (default 120000).' },
    },
    output: { schema: ENGINE_RESULT_SCHEMA, render: renderEngine },
    async execute(args, exec) {
      if (args.action === 'catalog') return engineCatalogView({ family: args.family })
      if (args.action === 'help') return engineHelpView({ family: args.family, op: args.op })
      if (args.action === 'call') {
        const projectDir = requireProjectDir(args)
        if (typeof args.family !== 'string' || !args.family.trim()) throw new Error('action=call requires family. Call action=catalog to list families.')
        if (typeof args.op !== 'string' || !args.op.trim()) throw new Error('action=call requires op. Call action=help with family to list operations.')
        if (args.args !== undefined && !isRecord(args.args)) throw new Error('args must be a JSON object for action=call.')
        if (args.timeout_ms !== undefined && (!Number.isInteger(args.timeout_ms) || args.timeout_ms < 1000 || args.timeout_ms > 600000)) throw new Error('timeout_ms must be an integer between 1000 and 600000.')
        return await withTimeline(projectDir, 'engine', () => engineCallAction({ projectDir, family: args.family.trim(), op: args.op.trim(), args: args.args || {}, timeoutMs: args.timeout_ms ?? 120000, config, signal: exec.signal }))
      }
      throw new Error(`Unsupported action: ${String(args.action)}`)
    },
  })

  return [ingestTool, planTool, engineTool, runTool, reviewTool]
}
