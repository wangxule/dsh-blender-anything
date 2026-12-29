/** Team handoff snapshots: point-in-time, hashed state for another collaborator or agent. */
import { existsSync, statSync } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import path from 'node:path'
import { PLUGIN_VERSION } from './constants.js'
import { ensureProjectDir, loadProject, readPlan, readReference, projectPaths } from './project.js'
import { readIterationLedger, countOpenAcrossRounds, iterationLedgerSummary } from './iteration-ledger.js'
import { criticSummary } from './critic.js'
import { readEvidenceLock, currentLockSha256 } from './evidence-lock.js'
import { isRecord, nowIso, sha256File, writeJsonFile, writeTextFile } from './util.js'
import { statusAction } from './review.js'

function toRel(projectDir, filePath) {
  return path.relative(projectDir, filePath).split(path.sep).join('/')
}

function isOpen(defect) {
  return isRecord(defect) && defect.status !== 'fixed' && defect.status !== 'accepted'
}

async function nextHandoffNumber(dir) {
  if (!existsSync(dir)) return 1
  let entries = []
  try { entries = await readdir(dir) } catch { return 1 }
  let max = 0
  for (const name of entries) {
    const match = /^handoff-(\d+)\.json$/i.exec(name)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return max + 1
}

async function artifactDescriptor(projectDir, role, raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null
  const trimmed = raw.trim()
  const absolute = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(projectDir, trimmed)
  let exists = false
  let bytes = null
  let sha256 = null
  try {
    const stat = statSync(absolute)
    exists = stat.isFile()
    if (exists) {
      bytes = stat.size
      sha256 = await sha256File(absolute)
    }
  } catch { exists = false }
  return { role, path: path.isAbsolute(trimmed) ? trimmed : toRel(projectDir, absolute), exists, bytes, sha256 }
}

function summarizeOpenDefects(ledger) {
  const registry = isRecord(ledger?.registry) && Array.isArray(ledger.registry.defects) ? ledger.registry.defects : []
  const items = registry.filter(isOpen).map((defect) => ({
    id: defect.id,
    priority: defect.priority,
    status: defect.status ?? 'open',
    observation: defect.observation,
    ...(defect.area ? { area: defect.area } : {}),
    ...(defect.part ? { part: defect.part } : {}),
    ...(defect.owner ? { owner: defect.owner } : {}),
    evidence: Array.isArray(defect.evidence) ? defect.evidence.slice() : [],
  }))
  const priorityOrder = { P0: 0, P1: 1, P2: 2, P3: 3 }
  items.sort((left, right) => (priorityOrder[left.priority] ?? 9) - (priorityOrder[right.priority] ?? 9) || String(left.id).localeCompare(String(right.id)))
  const counts = countOpenAcrossRounds(registry)
  const byOwner = {}
  const unowned = []
  for (const item of items) {
    if (item.owner) {
      if (!Object.hasOwn(byOwner, item.owner)) Object.defineProperty(byOwner, item.owner, { value: [], writable: true, enumerable: true, configurable: true })
      byOwner[item.owner].push(item.id)
    } else unowned.push(item.id)
  }
  return { items, counts, byOwner, unowned }
}

function bulletLines(title, values, max = 30) {
  const lines = [`## ${title}`, '']
  const list = Array.isArray(values) ? values.filter((value) => typeof value === 'string' && value.trim()) : []
  if (list.length === 0) lines.push('- None recorded.')
  else for (const value of list.slice(0, max)) lines.push(`- ${value}`)
  if (list.length > max) lines.push(`- … and ${list.length - max} more; see handoff JSON.`)
  lines.push('')
  return lines
}

function renderHandoffMarkdown(snapshot) {
  const lines = []
  lines.push(`# Handoff ${snapshot.handoffId} — ${snapshot.project.title || 'project'}`)
  lines.push('')
  lines.push(`- Generated: ${snapshot.createdAt}`)
  lines.push(`- Plugin: dsh-blender-anything ${snapshot.pluginVersion}`)
  lines.push(`- Project: ${snapshot.project.projectDir}`)
  if (snapshot.project.iteration) lines.push(`- Latest iteration: ${snapshot.project.iteration}`)
  lines.push(`- Summary: ${snapshot.statusSummary || 'No status summary.'}`)
  lines.push('')
  lines.push('## Evidence')
  lines.push('')
  if (snapshot.evidence.lock) {
    lines.push(`- Evidence lock: ${snapshot.evidence.lock.path} (sha256 ${snapshot.evidence.lock.sha256 || 'missing'})`)
    lines.push(`- Build: iteration ${snapshot.evidence.lock.iteration ?? '?'} / run ${snapshot.evidence.lock.buildRunId || '?'}`)
  } else lines.push('- Evidence lock: none recorded.')
  if (snapshot.evidence.lock) lines.push('- Freshness is bound to the hashes recorded at this handoff; re-run status/contract after edits.')
  lines.push('')
  lines.push('## Contract and acceptance')
  lines.push('')
  if (snapshot.contract) {
    lines.push(`- Contract: ${snapshot.contract.ok ? 'met' : 'not met'} (${snapshot.contract.acceptance || 'strict'})`)
    for (const check of Array.isArray(snapshot.contract.checks) ? snapshot.contract.checks : []) lines.push(`- ${check.ok ? '[ok]' : '[failed]'} ${check.name}`)
    for (const error of Array.isArray(snapshot.contract.errors) ? snapshot.contract.errors.slice(0, 12) : []) lines.push(`  - ${error}`)
    if (Array.isArray(snapshot.contract.notHeld) && snapshot.contract.notHeld.length > 0) {
      lines.push('', 'Not held by this contract:')
      for (const item of snapshot.contract.notHeld.slice(0, 10)) lines.push(`- ${item}`)
    }
  } else lines.push('- No plan.contract is declared.')
  lines.push('')
  lines.push(`- Legacy acceptance: ${snapshot.acceptance?.ok ? 'pass' : 'incomplete'}`)
  lines.push('')
  lines.push('## Open defects (across rounds)')
  lines.push('')
  const open = snapshot.openDefects
  lines.push(`- Total open: ${open.counts.total}; P0/P1: ${open.counts.p0p1}; unowned: ${open.unowned.length}`)
  if (open.items.length > 0) {
    for (const item of open.items) {
      lines.push(`- ${item.priority} ${item.id}${item.owner ? ' @' + item.owner : ''}${item.part ? ' [' + item.part + ']' : ''}: ${item.observation}`)
      if (item.evidence.length > 0) lines.push(`  - Evidence: ${item.evidence.join(', ')}`)
    }
    if (Object.keys(open.byOwner).length > 0) {
      lines.push('', 'By owner: ' + Object.entries(open.byOwner).map(([owner, ids]) => `${owner} (${ids.join(', ')})`).join('; '))
    }
    if (open.unowned.length > 0) lines.push('Unowned: ' + open.unowned.join(', '))
  }
  lines.push('')
  lines.push('## Review')
  lines.push('')
  if (snapshot.review) {
    lines.push(`- Latest comparison: ${snapshot.review.sheet || 'none'} (${snapshot.review.pairs ?? '?'} pair(s), build iteration ${snapshot.review.buildIteration ?? '?'})`)
    lines.push(`- Evidence lock hash: ${snapshot.review.lockSha256 || 'unbound'}`)
  } else lines.push('- No comparison review recorded.')
  if (snapshot.critic?.latestVerdict) {
    const verdict = snapshot.critic.latestVerdict
    lines.push(`- Blind critic: ${verdict.packetId} — health ${verdict.health?.status || 'not-recorded'}; independent=${verdict.independent ?? 'not-stated'}; reviewer=${verdict.reviewer || 'not-stated'}`)
  }
  if (snapshot.reviewEngineChecks.length > 0) {
    for (const check of snapshot.reviewEngineChecks) lines.push(`- Review engine check ${check.id} (${check.op}, pair ${check.pair}): ${check.execution}/${check.verdict}`)
  }
  lines.push('')
  lines.push('## Artifacts')
  lines.push('')
  if (snapshot.artifacts.length === 0) lines.push('- No artifacts recorded.')
  else {
    lines.push('| Role | Path | Exists | Bytes | SHA-256 |')
    lines.push('| --- | --- | --- | --- | --- |')
    for (const artifact of snapshot.artifacts) lines.push(`| ${artifact.role} | ${artifact.path} | ${artifact.exists ? 'yes' : 'no'} | ${artifact.bytes ?? '—'} | ${artifact.sha256 ? artifact.sha256.slice(0, 16) + '…' : '—'} |`)
  }
  lines.push('')
  lines.push(...bulletLines('Next steps', snapshot.nextSteps))
  lines.push(...bulletLines('Warnings', snapshot.warnings))
  lines.push('---')
  lines.push('This handoff is a point-in-time snapshot, not a quality score or a substitute for re-running status and the contract checks.')
  lines.push('')
  return lines.join('\n')
}

/** Create reviews/handoffs/handoff-NN.json and handoff-NN.md without mutating project evidence. */
export async function handoffAction(options = {}) {
  const { rawProjectDir, config } = options
  const projectDir = await ensureProjectDir(rawProjectDir)
  const project = await loadProject(projectDir)
  if (!project) throw new Error(`No project.json in ${projectDir}. Call blender_anything_ingest first.`)
  const status = await statusAction({ rawProjectDir: projectDir, config })
  const paths = projectPaths(projectDir)
  let plan = null
  try { plan = await readPlan(projectDir) } catch { plan = null }
  let reference = null
  try { reference = await readReference(projectDir) } catch { reference = null }
  let lock = null
  try { lock = await readEvidenceLock(projectDir) } catch { lock = null }
  const lockSha256 = lock ? await currentLockSha256(projectDir) : null
  let ledger = null
  const extraWarnings = []
  try { ledger = await readIterationLedger(projectDir) } catch (error) { extraWarnings.push('Iteration ledger could not be read: ' + (error instanceof Error ? error.message : String(error))) }
  const ledgerSummary = await iterationLedgerSummary(projectDir)
  const critic = await criticSummary(projectDir)
  const handoffsDir = path.join(paths.reviewsDir, 'handoffs')
  await mkdir(handoffsDir, { recursive: true })
  const number = await nextHandoffNumber(handoffsDir)
  const handoffId = 'handoff-' + String(number).padStart(2, '0')
  const createdAt = nowIso()
  const latestReview = isRecord(project.latestReview) ? project.latestReview : null
  const openDefects = summarizeOpenDefects(ledger)
  const artifactSpecs = [
    ['plan', 'plan.json'],
    ['planMarkdown', 'plan.md'],
    ['referenceIndex', 'references/reference.json'],
    ['calibrations', 'references/calibrations.json'],
    ['measurements', 'references/measurements.json'],
    ['buildScript', status.state?.buildScript?.path || 'build.py'],
    ['scene', 'scene.blend'],
    ['evidenceLock', 'evidence/lock.json'],
    ['iterations', 'reviews/iterations.json'],
    ['reviewReport', latestReview?.report || null],
    ['reviewSheet', latestReview?.sheet || null],
    ['deliverableManifest', project.deliverables?.manifest || null],
    ['deliverableReport', project.deliverables?.report || null],
    ['deliverableGlb', project.deliverables?.glb || null],
    ...(Array.isArray(latestReview?.reviewEngineChecks) ? latestReview.reviewEngineChecks.filter(isRecord).map((check) => [`reviewEngine:${check.id}`, check.receipt?.path || null]) : []),
  ]
  const artifacts = []
  for (const [role, raw] of artifactSpecs) {
    const descriptor = await artifactDescriptor(projectDir, role, raw)
    if (descriptor) artifacts.push(descriptor)
  }
  const warnings = [...new Set([...(Array.isArray(status.warnings) ? status.warnings : []), ...extraWarnings]) ]
  const nextSteps = [
    ...(Array.isArray(status.nextSteps) ? status.nextSteps : []),
    'Re-run blender_anything_review action=status and its contract after any edit; verify evidence/lock.json hashes before export.',
  ]
  const snapshot = {
    schemaVersion: 1,
    kind: 'handoff',
    handoffId,
    createdAt,
    pluginVersion: PLUGIN_VERSION,
    project: {
      title: project.title || path.basename(projectDir),
      projectDir,
      iteration: Number.isInteger(project.iteration) ? project.iteration : null,
      build: project.latestBuild ? { iteration: project.latestBuild.iteration, runId: project.latestBuild.runId, ok: project.latestBuild.ok, at: project.latestBuild.at || null } : null,
    },
    statusSummary: status.summary || null,
    evidence: {
      lock: lock ? { path: 'evidence/lock.json', sha256: lockSha256, iteration: lock.iteration, buildRunId: lock.buildRunId, engine: lock.engine ?? null } : null,
      evidenceCurrent: status.contract?.evidenceCurrent ?? null,
    },
    contract: status.contract ?? null,
    acceptance: status.acceptance ?? null,
    checklist: status.checklist ?? [],
    review: latestReview ? { sheet: latestReview.sheet || null, report: latestReview.report || null, pairs: latestReview.pairs ?? null, buildIteration: latestReview.buildIteration ?? null, lockSha256: latestReview.lockSha256 ?? null } : null,
    reviewEngineChecks: Array.isArray(latestReview?.reviewEngineChecks) ? latestReview.reviewEngineChecks : [],
    critic: critic ?? null,
    ledger: ledgerSummary ?? null,
    openDefects: { items: openDefects.items, counts: openDefects.counts, byOwner: openDefects.byOwner, unowned: openDefects.unowned },
    artifacts,
    warnings,
    nextSteps,
    limits: [
      'Handoff is a point-in-time snapshot; evidence hashes must be checked again after any change.',
      'A handoff does not grant write access, trigger reviews or validate the modelling result by itself.',
    ],
  }
  const jsonPath = path.join(handoffsDir, `${handoffId}.json`)
  const markdownPath = path.join(handoffsDir, `${handoffId}.md`)
  await writeJsonFile(jsonPath, snapshot)
  await writeTextFile(markdownPath, renderHandoffMarkdown(snapshot))
  const relJson = toRel(projectDir, jsonPath)
  const relMarkdown = toRel(projectDir, markdownPath)
  return {
    ok: true,
    action: 'handoff',
    projectDir,
    handoffId,
    handoffPath: relJson,
    handoffAbsolutePath: jsonPath,
    markdownPath: relMarkdown,
    markdownAbsolutePath: markdownPath,
    openDefects: { total: openDefects.items.length, p0p1: openDefects.counts.p0p1, owners: Object.keys(openDefects.byOwner), unowned: openDefects.unowned.length },
    summary: `Wrote handoff ${handoffId}: ${openDefects.items.length} open defect(s), ${openDefects.counts.p0p1} P0/P1, ${warnings.length} warning(s). Snapshot is point-in-time; it does not replace contract checks.`,
    warnings,
    nextSteps: ['Share the handoff Markdown and JSON snapshot with the next collaborator; include the project directory and evidence/lock.json.', 'The recipient should inspect artifacts, run status and re-run any stale checks before continuing.'],
  }
}
