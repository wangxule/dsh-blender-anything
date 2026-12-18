/** End-to-end pipeline through the four DSH tool definitions on the desk-lamp example. */
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const exampleDir = path.join(root, 'examples', 'desk-lamp')
const referenceDir = path.join(exampleDir, 'reference')
const videoDir = path.join(exampleDir, 'video')
const solutionDir = path.join(exampleDir, 'solution')
const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'blender-anything-e2e-'))
const projectDir = path.join(tempRoot, 'nook01-project')
const signal = new AbortController().signal

function log(message) { console.log(message) }
function bold(title) { console.log('\n=== ' + title + ' ===') }
async function exists(file) { try { await stat(file); return true } catch { return false } }

async function main() {
  const referenceFiles = (await readdir(referenceDir)).filter((name) => /^nook01_.*\.png$/i.test(name)).sort().map((name) => path.join(referenceDir, name))
  const videoFiles = (await readdir(videoDir)).filter((name) => /\.mp4$/i.test(name)).sort().map((name) => path.join(videoDir, name))
  assert.equal(referenceFiles.length, 4, 'the example must have four high-resolution stills')
  assert.ok(videoFiles.length >= 1, 'the example must have an orbit video')
  const inputs = [...referenceFiles, videoFiles[0]]
  assert.ok(await exists(path.join(solutionDir, 'build.py')), 'example solution build.py is missing')
  assert.ok(await exists(path.join(solutionDir, 'plan.json')), 'example solution plan.json is missing')

  const config = normalizeConfig({ maxVideoFrames: 8, highResolutionMinEdge: 1600, renderSize: 480, renderViews: ['front', 'right', 'iso'] })
  const definitions = createTools(config)
  const byName = new Map(definitions.map((definition) => [definition.name, definition]))
  async function call(name, args) {
    const definition = byName.get(name)
    assert.ok(definition, `missing tool ${name}`)
    const value = await definition.execute(args, { signal })
    log(`[${name}${args.action ? ' ' + args.action : ''}] ok=${value.ok}: ${value.summary}`)
    if (value.ok === false) log((value.logTail || '').slice(0, 1200))
    return value
  }

  bold('1. Doctor')
  const doctor = await call('blender_anything_run', { action: 'doctor' })
  assert.equal(doctor.ok, true, 'doctor failed; install Blender/Python or set BLENDER_PATH/PYTHON: ' + doctor.summary)
  assert.equal(doctor.canIngestVideo, true, 'install ffmpeg (preferred) or OpenCV for the video part of this example')
  assert.ok(['ffmpeg', 'opencv'].includes(doctor.video?.effective), 'doctor must report the effective video backend')
  assert.equal(doctor.runtime.blenderVersion.startsWith('5.2'), true, 'expected Blender 5.2.x for this validation run; got ' + doctor.runtime.blenderVersion)
  log(`   video backend: ${doctor.video.effective}${doctor.video.ffprobeAvailable ? ' (+ ffprobe metadata)' : ''}`)

  bold('2. Ingest mixed reference media')
  const ingest = await call('blender_anything_ingest', { project_dir: projectDir, inputs, title: 'NOOK 01 desk lamp — E2E', max_video_frames: 3 })
  assert.equal(ingest.ok, true, ingest.summary)
  assert.equal(ingest.counts.images, 4)
  assert.equal(ingest.counts.highResolutionImages, 4)
  assert.equal(ingest.counts.closeups, 16, 'four high-res images should yield four detail crops each')
  assert.equal(ingest.counts.videos, 1)
  assert.equal(ingest.counts.videoFrames, 3, 'max_video_frames must override config.maxVideoFrames for this call')
  assert.equal(ingest.sources.length, 5)
  const videoSource = ingest.sources.find((source) => source.type === 'video')
  assert.equal(videoSource.videoBackend, doctor.video.effective, 'ingest must use the backend doctor reported')
  assert.equal(ingest.closeups.length, 16)
  assert.ok(await exists(ingest.manifestPath), 'reference.json missing')
  assert.ok(await exists(ingest.evidencePath), 'EVIDENCE.md missing')
  assert.ok(await exists(ingest.imageOverview), 'image contact sheet missing')
  assert.ok(await exists(ingest.videoSheets[0].path), 'video contact sheet missing')
  for (const frame of ingest.frames) assert.ok(await exists(frame.path), `frame missing: ${frame.path}`)
  for (const closeup of ingest.closeups) assert.ok(await exists(closeup.path), `closeup missing: ${closeup.path}`)
  const reference = JSON.parse(await readFile(ingest.manifestPath, 'utf8'))
  assert.equal(reference.sources.filter((source) => source.highResolution).length, 4)
  assert.equal(reference.sources.find((source) => source.type === 'video').videoBackend, doctor.video.effective)
  assert.equal(reference.summary.closeups, 16)
  log(`   ${ingest.counts.videoFrames} frames; 16 detail crops; sheets and manifest verified`)
  let projectState = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8'))
  assert.deepEqual(projectState.timeline.map((event) => event.kind), ['ingest'], 'timeline should start with ingest')
  assert.equal(projectState.timeline[0].ok, true)
  assert.equal(projectState.timeline[0].seq, 1)

  bold('3. Save and validate the evidence plan')
  const planInput = JSON.parse(await readFile(path.join(solutionDir, 'plan.json'), 'utf8'))
  const planSaved = await call('blender_anything_plan', { project_dir: projectDir, action: 'save', plan: planInput })
  assert.equal(planSaved.ok, true, planSaved.summary)
  assert.ok(planSaved.counts.parts >= 4, 'the example plan should have several parts')
  assert.ok(planSaved.counts.evidence >= 4, 'the example plan should have evidence items')
  assert.ok(await exists(planSaved.planPath), 'plan.json missing')
  assert.ok(await exists(planSaved.markdownPath), 'plan.md missing')
  const planMarkdown = await readFile(planSaved.markdownPath, 'utf8')
  assert.match(planMarkdown, /## Evidence/)
  assert.match(planMarkdown, /measured/)
  const planGet = await call('blender_anything_plan', { project_dir: projectDir, action: 'get' })
  assert.equal(planGet.ok, true)
  assert.equal(planGet.plan.parts.length, planInput.parts.length)
  projectState = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8'))
  assert.deepEqual(projectState.timeline.map((event) => event.kind), ['ingest', 'plan'], 'plan save (not get) should append one timeline event')

  bold('4. Build in headless Blender and render previews')
  await copyFile(path.join(solutionDir, 'build.py'), path.join(projectDir, 'build.py'))
  const build = await call('blender_anything_run', { action: 'build', project_dir: projectDir })
  assert.equal(build.ok, true, 'build failed: ' + build.summary)
  assert.equal(build.iteration, 1)
  assert.equal(build.renders.length, 3, 'expected three preview renders')
  for (const file of build.renders) assert.ok(await exists(file), `render missing: ${file}`)
  assert.ok(await exists(build.scenePath), 'scene.blend missing')
  assert.ok(build.stats && build.stats.objectCount >= 4, 'scene stats should describe the lamp objects')
  assert.ok(build.stats.triangleCount > 100, 'scene should contain real geometry')
  assert.ok(await exists(build.reportPath), 'render report missing')
  assert.equal(build.engine, 'workbench')
  assert.equal(build.engineId, 'BLENDER_WORKBENCH')
  const buildAudit = build.stats.meshAudit
  assert.ok(buildAudit, 'build stats must include meshAudit')
  assert.equal(buildAudit.ok, true, 'clean desk-lamp mesh should pass Mesh QA: ' + (buildAudit.warnings || []).join('; '))
  assert.equal(buildAudit.topologyOk, true)
  assert.equal(buildAudit.checkedMeshObjects, 12)
  for (const key of ['nonManifoldEdges', 'degenerateFaces', 'looseVertices', 'nonFiniteVertices', 'negativeScaleObjects', 'negativeVolumeObjects', 'objectsWithoutMaterial', 'emptyMaterialSlots', 'missingImageTextures']) {
    assert.equal(buildAudit.counts[key], 0, 'unexpected Mesh QA count: ' + key)
  }
  assert.ok(buildAudit.counts.boundaryEdges > 0, 'open shade surfaces should still be reported as boundary edges')
  assert.equal(buildAudit.counts.openSurfaceObjects, 3)
  assert.equal(buildAudit.warnings.length, 0)
  const projectAfterBuild = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8'))
  assert.equal(projectAfterBuild.iteration, 1)
  assert.equal(projectAfterBuild.latestBuild.ok, true)
  const buildBytes = await readFile(path.join(projectDir, 'build.py'))
  const buildHash = createHash('sha256').update(buildBytes).digest('hex')
  assert.equal(build.scriptSha256, buildHash, 'build result should report the build.py hash')
  assert.ok(build.scriptSnapshot && await exists(build.scriptSnapshot), 'build.py snapshot missing from the run directory')
  assert.deepEqual(await readFile(build.scriptSnapshot), buildBytes, 'snapshot should equal the build.py that ran')
  assert.equal(projectAfterBuild.latestBuild.scriptSha256, buildHash)
  assert.equal(await exists(path.join(projectDir, '.build.lock')), false, 'build lock must be released after a build')
  assert.deepEqual(projectAfterBuild.timeline.map((event) => event.kind), ['ingest', 'plan', 'build'])
  log(`   iteration 1: ${build.stats.objectCount} objects, ${build.stats.triangleCount} triangles; Mesh QA clean; script snapshot saved`)

  bold('5. Compare references with renders')
  const compare = await call('blender_anything_review', {
    action: 'compare',
    project_dir: projectDir,
    pairs: [
      { reference: 'image-01', render: 'iso', label: 'three-quarter overview' },
      { reference: 'image-02', render: 'front', label: 'front proportions' },
      { reference: 'image-03', render: 'right', label: 'side profile' },
    ],
  })
  assert.equal(compare.ok, true, compare.summary)
  assert.equal(compare.mode, 'pairs')
  assert.equal(compare.pairs.length, 3)
  assert.ok(compare.pairs.every((pair) => pair.silhouette && typeof pair.silhouette.available === 'boolean'), 'silhouette diagnostics must be reported for each pair')
  assert.ok(Array.isArray(compare.silhouetteOverlays), 'silhouetteOverlays must be an array')
  for (const overlay of compare.silhouetteOverlays) assert.ok(await exists(overlay), `silhouette overlay missing: ${overlay}`)
  assert.match(compare.silhouetteNote, /bbox-normalized/i)
  assert.ok(await exists(compare.sheetPath), 'comparison sheet missing')
  assert.ok(await exists(compare.reportPath), 'comparison report missing')
  const compareReport = JSON.parse(await readFile(compare.reportPath, 'utf8'))
  assert.equal(compareReport.pairs.length, 3)
  assert.ok((await stat(compare.sheetPath)).size > 20_000, 'comparison sheet is unexpectedly small')
  const projectAfterReview = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8'))
  assert.equal(projectAfterReview.latestReview.pairs, 3)
  assert.equal(projectAfterReview.timeline.at(-1).kind, 'compare')
  assert.equal(projectAfterReview.timeline.at(-1).data.pairCount, 3)
  const statusBeforeExport = await call('blender_anything_review', { action: 'status', project_dir: projectDir })
  const beforeById = Object.fromEntries(statusBeforeExport.checklist.map((item) => [item.id, item.ok]))
  assert.equal(beforeById.references, true)
  assert.equal(beforeById.plan, true)
  assert.equal(beforeById.build, true)
  assert.equal(beforeById.meshAudit, true)
  assert.equal(beforeById.renders, true)
  assert.equal(beforeById.review, true)
  assert.equal(beforeById.deliverables, false)
  assert.equal(statusBeforeExport.state.meshAudit.ok, true)
  assert.equal(statusBeforeExport.state.planReconciliation.available, true)
  assert.equal(statusBeforeExport.state.planReconciliation.level, 'partial')
  assert.equal(statusBeforeExport.state.planReconciliation.complete, false)
  assert.equal(statusBeforeExport.acceptance.ok, false, 'acceptance should stay incomplete before export')
  assert.equal(statusBeforeExport.acceptance.missing.includes('exportAfterReview'), true)
  assert.equal(statusBeforeExport.acceptance.missing.includes('glbReadback'), true)
  log('   status before export: references/plan/build/renders/review verified; deliverables still missing as expected')

  bold('6. Export deliverables')
  const exported = await call('blender_anything_run', { action: 'export', project_dir: projectDir })
  assert.equal(exported.ok, true, 'export failed: ' + exported.summary)
  assert.ok(await exists(exported.deliverables.blend), 'deliverable .blend missing')
  assert.ok(await exists(exported.deliverables.glb), 'deliverable .glb missing')
  assert.ok(await exists(exported.deliverables.manifest), 'manifest.json missing')
  assert.ok(await exists(exported.deliverables.report), 'REPORT.md missing')
  const glb = await readFile(exported.deliverables.glb)
  assert.equal(glb.subarray(0, 4).toString('ascii'), 'glTF', 'GLB must start with the glTF magic')
  assert.ok(glb.length > 5000, 'GLB is unexpectedly small')
  const manifest = JSON.parse(await readFile(exported.deliverables.manifest, 'utf8'))
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.generator.name, 'dsh-blender-anything')
  assert.ok(manifest.evidenceSummary.parts >= 4)
  assert.ok(manifest.evidenceSummary.scale.status)
  assert.ok(manifest.files.some((file) => file.role === 'glb'))
  const reportText = await readFile(exported.deliverables.report, 'utf8')
  assert.match(reportText, /## Modeling plan/)
  assert.match(reportText, /## Scene statistics/)
  assert.match(reportText, /## Limits/)
  assert.equal(manifest.warnings.length, 0, 'clean E2E export should have no warnings: ' + manifest.warnings.join('; '))
  assert.equal(exported.glbReadback.ok, true, 'GLB readback should succeed: ' + exported.glbReadback.error)
  assert.equal(exported.glbReadback.version, 2)
  assert.equal(exported.glbReadback.sceneCount, 1)
  assert.ok(exported.glbReadback.nodeCount >= build.stats.meshCount, 'GLB nodes should cover mesh objects')
  assert.ok(exported.glbReadback.meshCount >= build.stats.meshCount, 'GLB meshes should cover build mesh objects')
  assert.ok(exported.glbReadback.triangleCount >= build.stats.triangleCount, 'GLB triangles should not be below build triangles')
  assert.ok(exported.glbReadback.materialCount > 0, 'GLB readback should find materials')
  assert.ok(exported.glbReadback.materialCount <= build.stats.materialCount, `GLB materials cannot exceed build materials (${exported.glbReadback.materialCount} vs ${build.stats.materialCount})`)
  assert.ok(exported.glbReadback.binBytes > 0 && exported.glbReadback.accessorCount > 0)
  assert.deepEqual(manifest.glbReadback, exported.glbReadback)
  assert.match(reportText, /## GLB readback/)
  projectState = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8'))
  assert.deepEqual(projectState.timeline.map((event) => event.kind), ['ingest', 'plan', 'build', 'compare', 'export'])
  assert.equal(projectState.timeline.every((event) => event.ok === true), true)
  assert.equal(projectState.timeline.at(-1).data.glb, exported.deliverables.glb)

  bold('7. Final status')
  const status = await call('blender_anything_review', { action: 'status', project_dir: projectDir })
  assert.equal(status.ok, true)
  assert.deepEqual(status.checklist.map((item) => item.id), ['references', 'plan', 'build', 'meshAudit', 'renders', 'review', 'deliverables'])
  assert.deepEqual(status.checklist.map((item) => item.ok), [true, true, true, true, true, true, true])
  assert.equal(status.state.meshAudit.ok, true)
  assert.equal(status.state.planReconciliation.level, 'partial')
  assert.equal(status.state.readyForExport, true)
  assert.equal(status.timeline.length, 5)
  assert.equal(status.state.timelineTotal, 5)
  assert.equal(status.state.buildScript.changed, false)
  assert.equal(status.acceptance.ok, true, 'acceptance checks should pass after review + export: ' + status.acceptance.missing.join(', '))
  assert.equal(status.acceptance.checks.length, 6)

  // Editing build.py without rebuilding must surface as a stale-script warning.
  const buildScriptPath = path.join(projectDir, 'build.py')
  const originalBuild = await readFile(buildScriptPath)
  await writeFile(buildScriptPath, Buffer.concat([originalBuild, Buffer.from('\n# e2e stale edit\n')]))
  const staleStatus = await call('blender_anything_review', { action: 'status', project_dir: projectDir })
  assert.equal(staleStatus.state.buildScript.changed, true)
  assert.ok(staleStatus.warnings.some((warning) => warning.includes('build.py has changed')))
  assert.equal(staleStatus.acceptance.ok, false)
  assert.equal(staleStatus.acceptance.missing.includes('buildMatchesScript'), true)
  await writeFile(buildScriptPath, originalBuild)
  log('   timeline has ingest→plan→build→compare→export; stale build.py warning verified')

  bold('8. EEVEE preview render')
  const eevee = await call('blender_anything_run', { action: 'render', project_dir: projectDir, engine: 'eevee', views: ['iso'], size: 320 })
  assert.equal(eevee.ok, true, 'EEVEE render failed: ' + eevee.summary)
  assert.equal(eevee.engine, 'eevee')
  assert.equal(eevee.engineId, 'BLENDER_EEVEE')
  assert.deepEqual(eevee.renders.map((file) => path.basename(file)), ['iso.png'])
  assert.ok((await stat(eevee.renders[0])).size > 1000, 'EEVEE render is unexpectedly small')
  const eeveeReport = JSON.parse(await readFile(eevee.reportPath, 'utf8'))
  assert.equal(eeveeReport.engine, 'BLENDER_EEVEE')
  assert.equal(eeveeReport.engineRequested, 'eevee')
  assert.deepEqual(eeveeReport.views.map((view) => view.name), ['iso'])
  assert.equal(eeveeReport.views[0].width, 320)
  assert.equal(eeveeReport.lighting.sceneWorld, true)
  assert.equal(eeveeReport.lighting.temporaryWorld, false)
  assert.equal(eeveeReport.lighting.sceneLightCount, 0)
  assert.deepEqual(eeveeReport.lighting.temporaryLights, ['_BA_QA_KeySun', '_BA_QA_FillSun', '_BA_QA_RimSun'])
  log(`   EEVEE report: ${eeveeReport.engine} (${eeveeReport.views.length} view, 320 px)`)

  bold('9. renderEngine config default')
  const eeveeConfig = normalizeConfig({ renderEngine: 'eevee', renderSize: 320, renderViews: ['iso'] })
  const eeveeRun = createTools(eeveeConfig).find((definition) => definition.name === 'blender_anything_run')
  assert.ok(eeveeRun, 'run tool missing from the eevee config tool set')
  const configDefault = await eeveeRun.execute({ action: 'render', project_dir: projectDir }, { signal })
  assert.equal(configDefault.ok, true, 'EEVEE config-default render failed: ' + configDefault.summary)
  assert.equal(configDefault.engine, 'eevee')
  assert.equal(configDefault.engineId, 'BLENDER_EEVEE')
  log('   config renderEngine=eevee applied without an engine argument')

  bold('10. Lookdev studio rig')
  const sceneBeforeLookdev = createHash('sha256').update(await readFile(build.scenePath)).digest('hex')
  const lookdev = await call('blender_anything_run', { action: 'render', project_dir: projectDir, lookdev: true, views: ['iso'], size: 320 })
  assert.equal(lookdev.ok, true, 'lookdev render failed: ' + lookdev.summary)
  assert.equal(lookdev.engine, 'eevee')
  assert.equal(lookdev.engineId, 'BLENDER_EEVEE')
  assert.equal(lookdev.lookdev, true)
  assert.deepEqual(lookdev.renders.map((file) => path.basename(file)), ['iso.png'])
  assert.ok((await stat(lookdev.renders[0])).size > 1000, 'lookdev render is unexpectedly small')
  const lookdevReport = JSON.parse(await readFile(lookdev.reportPath, 'utf8'))
  assert.equal(lookdevReport.lookdev, true)
  assert.equal(lookdevReport.lighting.lookdev.enabled, true)
  assert.equal(lookdevReport.lighting.lookdev.backdrop, true)
  assert.equal(lookdevReport.lighting.temporaryWorld, true)
  assert.equal(lookdevReport.lighting.lookdev.bypassedSceneWorld, true)
  assert.equal(lookdevReport.lighting.temporaryLights.length, 3)
  assert.ok(lookdevReport.lighting.temporaryLights.every((name) => name.includes('Lookdev')))
  assert.equal(lookdevReport.stats.objectCount, build.stats.objectCount, 'temporary lookdev objects must not leak into stats')
  assert.ok(lookdevReport.stats.objects.every((item) => !item.name.startsWith('_BA_')), 'temporary lookdev objects must be cleaned up')
  const sceneAfterLookdev = createHash('sha256').update(await readFile(build.scenePath)).digest('hex')
  assert.equal(sceneAfterLookdev, sceneBeforeLookdev, 'lookdev render must not modify scene.blend')
  log('   lookdev rig: 3 area lights + backdrop, EEVEE override, scene unchanged')

  bold('11. Review preset and build lock')
  const presetTimelineBefore = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8')).timeline.length
  const reviewPreset = {
    schemaVersion: 1,
    name: 'e2e preset',
    stopOnError: true,
    steps: [
      { action: 'compare', pairs: [{ reference: 'image-01', render: 'iso', label: 'preset overview' }] },
      { action: 'render_views', views: ['iso'], size: 320, engine: 'eevee' },
      { action: 'export', basename: 'e2e-preset' },
    ],
  }
  const presetDry = await call('blender_anything_review', { action: 'preset', project_dir: projectDir, preset: reviewPreset, dry_run: true })
  assert.equal(presetDry.ok, true, 'preset dry run failed: ' + presetDry.summary)
  assert.equal(presetDry.dryRun, true)
  assert.equal(presetDry.ready, true, 'preset should be ready: ' + JSON.stringify(presetDry.steps))
  assert.equal(presetDry.steps.length, 3)
  assert.equal(await exists(path.join(projectDir, 'review-preset.json')), false, 'dry_run must not write review-preset.json')
  assert.equal(JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8')).timeline.length, presetTimelineBefore, 'dry_run must not append timeline events')
  const presetRun = await call('blender_anything_review', { action: 'preset', project_dir: projectDir, preset: reviewPreset })
  assert.equal(presetRun.ok, true, 'preset run failed: ' + presetRun.summary)
  assert.equal(presetRun.saved, true)
  assert.equal(presetRun.executed, 3)
  assert.deepEqual(presetRun.steps.map((step) => step.action), ['compare', 'render_views', 'export'])
  assert.equal(presetRun.steps.every((step) => step.ok), true)
  const presetFile = path.join(projectDir, 'review-preset.json')
  assert.ok(await exists(presetFile), 'preset run should save review-preset.json')
  assert.deepEqual(JSON.parse(await readFile(presetFile, 'utf8')), reviewPreset)
  const stateAfterPreset = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8'))
  assert.equal(stateAfterPreset.timeline.length, presetTimelineBefore + 3)
  assert.deepEqual(stateAfterPreset.timeline.slice(-3).map((event) => event.kind), ['compare', 'render', 'export'])
  assert.match(stateAfterPreset.latestReview.sheet, /^reviews\/compare-\d+\.jpg$/)
  assert.equal(stateAfterPreset.deliverables.slug, 'e2e-preset')
  assert.ok(await exists(path.join(projectDir, stateAfterPreset.latestReview.sheet)))
  assert.ok(await exists(path.join(projectDir, stateAfterPreset.deliverables.glb)))
  const statusAfterPreset = await call('blender_anything_review', { action: 'status', project_dir: projectDir })
  assert.equal(statusAfterPreset.acceptance.ok, true, 'acceptance after preset: ' + statusAfterPreset.acceptance.missing.join(', '))
  log('   review preset: dry_run had no writes; run saved preset and executed compare → render → export')

  const ledger = await call('blender_anything_review', {
    action: 'ledger', project_dir: projectDir, iteration: 1, summary: 'preset round review',
    defects: [
      { priority: 'P1', area: 'shade', observation: 'Preset comparison: shade rim reads slightly wide at the overhang.', evidence: stateAfterPreset.latestReview.sheet },
      { priority: 'P3', area: 'finish', observation: 'Preset comparison: brass highlight could be softer.', evidence: stateAfterPreset.latestReview.sheet },
    ],
  })
  assert.equal(ledger.ok, true, 'ledger record failed: ' + ledger.summary)
  assert.equal(ledger.entries, 1)
  assert.equal(ledger.latest.byPriority.P1, 1)
  assert.equal(ledger.latest.byPriority.P3, 1)
  assert.equal(ledger.stop.recommended, false)
  assert.ok(await exists(ledger.ledgerPath), 'iteration ledger file missing')
  const stateAfterLedger = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8'))
  assert.equal(stateAfterLedger.timeline.at(-1).kind, 'ledger')
  const statusAfterLedger = await call('blender_anything_review', { action: 'status', project_dir: projectDir })
  assert.equal(statusAfterLedger.state.iterationLedger.entries, 1)
  assert.equal(statusAfterLedger.state.iterationLedger.latest.iteration, 1)
  log('   iteration ledger: P1/P3 defects recorded with evidence and stop advice=false')

  const refcam = await call('blender_anything_run', { action: 'render', project_dir: projectDir, views: ['refcam'], size: 320, engine: 'workbench' })
  assert.equal(refcam.ok, true, 'refcam render failed: ' + refcam.summary)
  assert.deepEqual(refcam.renders.map((file) => path.basename(file)), ['refcam.png'])
  assert.ok((await stat(refcam.renders[0])).size > 1000, 'refcam render is unexpectedly small')
  const refcamReport = JSON.parse(await readFile(refcam.reportPath, 'utf8'))
  assert.equal(refcamReport.views[0].camera.type, 'PERSP')
  assert.equal(refcamReport.views[0].camera.lens, 55)
  assert.equal(refcamReport.refcam.confidence, 'estimated')
  assert.match(refcamReport.refcam.source, /not a calibrated camera solution/)
  log('   refcam: perspective view rendered from plan.camera (55 mm; estimated, source recorded)')

  const busyLock = path.join(projectDir, '.build.lock')
  await writeFile(busyLock, JSON.stringify({ pid: process.pid, token: 'e2e-busy', acquiredAt: new Date().toISOString() }))
  const busy = await call('blender_anything_run', { action: 'build', project_dir: projectDir })
  assert.equal(busy.ok, false)
  assert.equal(busy.code, 'BUILD_BUSY')
  assert.match(busy.summary, /BUILD_BUSY/)
  assert.equal(await exists(busyLock), true, 'busy build must not delete the live lock')
  await rm(busyLock, { force: true })
  const stateAfterBusy = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8'))
  assert.equal(stateAfterBusy.iteration, 1, 'busy build must not start a new iteration')
  assert.equal(stateAfterBusy.timeline.at(-1).kind, 'build')
  assert.equal(stateAfterBusy.timeline.at(-1).ok, false)
  log('   build lock: second build returned BUILD_BUSY; live lock preserved; no new iteration')

  bold('12. Review recipe with optional build step')
  const recipeTimelineBefore = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8')).timeline.length
  const reviewRecipe = {
    schemaVersion: 1, name: 'e2e recipe', stopOnError: true,
    steps: [
      { action: 'build', views: ['iso'], size: 320, auto_render: true },
      { action: 'compare', pairs: [{ reference: 'image-01', render: 'iso', label: 'recipe overview' }] },
      { action: 'export', basename: 'e2e-recipe' },
    ],
  }
  const recipeDry = await call('blender_anything_review', { action: 'recipe', project_dir: projectDir, recipe: reviewRecipe, dry_run: true })
  assert.equal(recipeDry.ok, true, 'recipe dry run failed: ' + recipeDry.summary)
  assert.equal(recipeDry.dryRun, true)
  assert.equal(recipeDry.ready, true, 'recipe should be ready: ' + JSON.stringify(recipeDry.steps))
  assert.equal(await exists(path.join(projectDir, 'review-recipe.json')), false, 'recipe dry_run must not write review-recipe.json')
  assert.equal(JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8')).timeline.length, recipeTimelineBefore, 'recipe dry_run must not append timeline events')
  const recipeRun = await call('blender_anything_review', { action: 'recipe', project_dir: projectDir, recipe: reviewRecipe })
  assert.equal(recipeRun.ok, true, 'recipe run failed: ' + recipeRun.summary)
  assert.equal(recipeRun.saved, true)
  assert.deepEqual(recipeRun.steps.map((step) => step.action), ['build', 'compare', 'export'])
  assert.equal(recipeRun.steps.every((step) => step.ok), true)
  assert.ok(await exists(path.join(projectDir, 'review-recipe.json')), 'review-recipe.json missing')
  const stateAfterRecipe = JSON.parse(await readFile(path.join(projectDir, 'project.json'), 'utf8'))
  assert.equal(stateAfterRecipe.iteration, 2, 'recipe build should create iteration 2')
  assert.equal(stateAfterRecipe.timeline.length, recipeTimelineBefore + 3)
  assert.deepEqual(stateAfterRecipe.timeline.slice(-3).map((event) => event.kind), ['build', 'compare', 'export'])
  assert.equal(stateAfterRecipe.deliverables.slug, 'e2e-recipe')
  const statusAfterRecipe = await call('blender_anything_review', { action: 'status', project_dir: projectDir })
  assert.equal(statusAfterRecipe.acceptance.ok, true, 'acceptance after recipe: ' + statusAfterRecipe.acceptance.missing.join(', '))
  log('   review recipe: dry_run zero writes; run built iteration 2, compared and exported')

  console.log('\nE2E PASS: ingest → plan → build → compare → export, all assertions passed.')
  console.log(`Project directory: ${projectDir}`)
  console.log(`Artifacts: ${path.join(projectDir, 'deliverables')}`)
}

try {
  await main()
} catch (error) {
  console.error('\nE2E FAILED:', error instanceof Error ? error.stack || error.message : error)
  process.exitCode = 1
} finally {
  if (process.env.BA_E2E_KEEP === '1') {
    console.log(`\nKept temporary project for inspection: ${projectDir}`)
  } else {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => {})
  }
}
