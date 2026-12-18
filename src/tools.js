/** DSH tool definitions for dsh-blender-anything. */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { VIEWS, RENDER_ENGINES } from './constants.js'
import { ingestMedia } from './media.js'
import { validatePlan, renderPlanMarkdown, normalizePlan, planStats } from './plan.js'
import { readPlan, readReference, loadProject, saveProject, projectPaths } from './project.js'
import { writeJsonFile, writeTextFile, nowIso, isRecord } from './util.js'
import { doctorAction, buildAction, renderAction, exportAction } from './blender.js'
import { compareAction, statusAction } from './review.js'
import { recordTimelineEvent } from './journal.js'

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
  lines.push(`Counts: ${counts.images ?? 0} image(s), ${counts.highResolutionImages ?? 0} high-resolution, ${counts.videos ?? 0} video(s), ${counts.videoFrames ?? 0} video frame(s), ${counts.closeups ?? 0} detail crop(s).`)
  lines.push(`Reference manifest: ${value.manifestPath}`)
  lines.push(`Evidence ledger: ${value.evidencePath}`)
  lines.push('')
  if (value.imageOverview) lines.push(`Image contact sheet: ${value.imageOverview}`)
  for (const sheet of value.videoSheets || []) lines.push(`Video contact sheet (${sheet.videoId}): ${sheet.path}`)
  if (Array.isArray(value.frames) && value.frames.length > 0) {
    lines.push('', `Frames (${value.frames.length}):`)
    for (const frame of value.frames) lines.push(`- ${frame.id}: ${frame.path} (${Number(frame.timeSeconds).toFixed(2)}s)`)
  }
  if (Array.isArray(value.closeups) && value.closeups.length > 0) {
    lines.push('', `High-resolution detail crops (${value.closeups.length}):`)
    for (const crop of value.closeups.slice(0, 32)) lines.push(`- ${crop.id}: ${crop.path}`)
    if (value.closeups.length > 32) lines.push(`- … and ${value.closeups.length - 32} more; see references/reference.json`)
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
  if (kind === 'export' && isRecord(result.deliverables)) {
    data.glb = result.deliverables.glb
    data.report = result.deliverables.report
    if (result.glbReadback?.ok === true) data.glbReadbackOk = true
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

/**
 * Build the four DSH tool definitions for one normalized plugin config.
 * All tools are thin adapters: they validate tool arguments, call the workflow module,
 * and keep the canonical result lossless JSON.
 */
export function createTools(config) {
  const ingestTool = defineTool({
    name: 'blender_anything_ingest',
    description: 'Create or extend a reference-driven Blender project from video and/or image files. Extracts labeled video keyframes and contact sheets, indexes images, makes 2x2 detail crops for high-resolution stills, detects duplicate images, and writes references/reference.json plus EVIDENCE.md. Video decoding prefers ffmpeg (with ffprobe metadata when available) and falls back to OpenCV; each video source records its videoBackend. Pass max_video_frames (1-60) to override the configured per-video keyframe cap for one call, for example to sample a long video more or less densely. Call this first; then view the returned sheets with read_image and save an evidence-backed plan.',
    parameters: {
      project_dir: { type: 'string', required: true, description: 'Absolute directory for the modeling project. Created if missing.' },
      inputs: { type: 'array', items: { type: 'string' }, description: 'Image/video file paths. Omit to re-index inputs already recorded in references/reference.json.' },
      title: { type: 'string', description: 'Optional project title; defaults to the existing title or folder name.' },
      force: { type: 'boolean', description: 'Rebuild all derived reference files and IDs. Default false.' },
      max_video_frames: { type: 'integer', description: 'Optional per-video keyframe cap for this call (1-60). Overrides config.maxVideoFrames; default from plugin config (12).' },
      video_sample_fps: { type: 'number', description: 'Optional target sampled frames per second before the keyframe cap (0.1-30; default from plugin config 1). Raise it for denser sampling of short videos; combine with max_video_frames to allow more frames.' },
    },
    output: { schema: RESULT_SCHEMA, render: renderIngest },
    async execute(args, exec) {
      return await withTimeline(args.project_dir, 'ingest', () => ingestMedia({ rawProjectDir: args.project_dir, inputs: args.inputs, title: args.title, force: args.force === true, maxVideoFrames: args.max_video_frames, videoSampleFps: args.video_sample_fps, config, signal: exec.signal }))
    },
  })

  const planTool = defineTool({
    name: 'blender_anything_plan',
    description: 'Save or read the evidence-backed modeling plan before writing geometry. The plan is a JSON object: {title, summary, scale:{status:"known"|"estimated"|"unknown", basis, unit?}, evidence:[{id, source, observation, confidence:"measured"|"estimated"|"guessed"}], parts:[{id, name, confidence, evidence:[evidence ids], dimensions_m?:[x,y,z], position_m?:[x,y,z], rotation_deg?:[x,y,z], notes?}], assumptions?:[string]}. action=save validates evidence references and writes plan.json + plan.md; action=get returns the current plan. Add extra design fields if useful. The plan records evidence and intent; it is not executable geometry.',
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
    description: 'Run the Blender toolchain for a project. doctor checks Blender, Python, Pillow, NumPy, ffmpeg/ffprobe (preferred video decoder), OpenCV fallback, and bundled scripts. build runs build.py headlessly in Blender from an empty scene, saves scene.blend, then inspects and renders preview views. render re-renders the saved scene. export writes <slug>.blend, <slug>.glb, manifest.json and REPORT.md to deliverables/. build and render accept engine: workbench (default; material viewport colours) or eevee (scene materials, textures, world and lights; a temporary world is added when the scene has no world, and temporary key/fill/rim sun lights when it has no light objects). Pass lookdev: true for a temporary studio lookdev rig (three area lights scaled to the object, neutral world/floor, EEVEE/AgX; scene lights and world are hidden for that render only). Build failures are returned as ok:false with the log path and tail, not as thrown tool errors.',
    parameters: {
      action: { type: 'string', enum: ['doctor', 'build', 'render', 'export'], required: true, description: 'Which operation to run.' },
      project_dir: { type: 'string', description: 'Absolute project directory. Required for build, render and export; optional for doctor.' },
      script: { type: 'string', description: 'build only: project-relative build script path. Default build.py.' },
      auto_render: { type: 'boolean', description: 'build only: render preview views after a successful build. Default true.' },
      views: { type: 'array', items: { type: 'string', enum: [...VIEWS] }, description: 'Preview views: front, right, back, left, top, iso, iso_back. Default comes from plugin config (front, right, back, iso).' },
      size: { type: 'integer', description: 'Render resolution in pixels (square, 256-2048). Default from plugin config (800).' },
      engine: { type: 'string', enum: [...RENDER_ENGINES], description: 'build and render only: preview render engine. workbench (default) shades material viewport colours; eevee renders scene materials, textures, world and lights and adds a temporary world and/or key, fill and rim sun lights only when the scene lacks them. Default from plugin config (workbench).' },
      lookdev: { type: 'boolean', description: 'build and render only: use the temporary lookdev studio rig instead of the scene lighting — three area lights scaled to the object, a neutral studio world and a ground plane, rendered with EEVEE/AgX. The scene lights/world are hidden during the render only; nothing is saved. Default from plugin config (false).' },
      timeout_ms: { type: 'integer', description: 'build only: override the Blender timeout from plugin config (1000-3600000 ms).' },
      basename: { type: 'string', description: 'export only: output file basename without extension. Default derives from the project title.' },
    },
    output: { schema: RESULT_SCHEMA, render: renderRun },
    async execute(args, exec) {
      if (args.action === 'doctor') {
        return await doctorAction(config, { rawProjectDir: args.project_dir || null, signal: exec.signal })
      }
      const projectDir = requireProjectDir(args)
      if (args.action === 'build') {
        return await withTimeline(projectDir, 'build', () => buildAction({ rawProjectDir: projectDir, script: args.script, autoRender: args.auto_render !== false, views: args.views, size: args.size, engine: args.engine, lookdev: args.lookdev, timeoutMs: args.timeout_ms, config, signal: exec.signal }))
      }
      if (args.action === 'render') {
        return await withTimeline(projectDir, 'render', () => renderAction({ rawProjectDir: projectDir, views: args.views, size: args.size, engine: args.engine, lookdev: args.lookdev, config, signal: exec.signal }))
      }
      if (args.action === 'export') {
        return await withTimeline(projectDir, 'export', () => exportAction({ rawProjectDir: projectDir, basename: args.basename, config, signal: exec.signal }))
      }
      throw new Error(`Unsupported action: ${String(args.action)}`)
    },
  })

  const reviewTool = defineTool({
    name: 'blender_anything_review',
    description: 'Review a project. action=status reports the evidence, plan, build, renders, comparison and deliverable checklist plus the next missing step. action=compare builds a side-by-side reference-vs-render JPG from pairs [{reference, render, label?}] and returns its path plus heuristic pixel metrics; read the sheet with read_image. reference is a reference id (image-01, a frame id, a detail-crop id) or an image path; render is a latest view name (front, iso, …) or an image path. Omit pairs to get a contact sheet of the latest renders only.',
    parameters: {
      action: { type: 'string', enum: ['compare', 'status'], required: true, description: 'compare makes a review sheet; status summarizes the project.' },
      project_dir: { type: 'string', required: true, description: 'Absolute project directory.' },
      pairs: { type: 'array', items: { type: 'json' }, description: 'compare only: up to 6 objects {reference: string, render: string, label?: string}. Reference ids come from references/reference.json; render names come from the latest rendered views.' },
    },
    output: { schema: RESULT_SCHEMA, render: renderReview },
    async execute(args, exec) {
      const projectDir = requireProjectDir(args)
      if (args.action === 'status') return await statusAction({ rawProjectDir: projectDir, config })
      return await withTimeline(projectDir, 'compare', () => compareAction({ rawProjectDir: projectDir, pairs: args.pairs, config, signal: exec.signal }))
    },
  })

  return [ingestTool, planTool, runTool, reviewTool]
}
