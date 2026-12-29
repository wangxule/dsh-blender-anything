/** Durable project timeline plus build-script snapshot helpers. */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { nowIso, isRecord, sha256File } from './util.js'
import { updateProject, projectPaths } from './project.js'

export const TIMELINE_MAX_EVENTS = 200
export const TIMELINE_KINDS = Object.freeze(['ingest', 'plan', 'build', 'render', 'compare', 'export', 'ledger', 'sculta', 'engine', 'handoff'])

function clampSummary(value) {
  return typeof value === 'string' ? value.slice(0, 240) : ''
}

/** Events recorded for one project, oldest first. Legacy project files have no timeline. */
export function timelineEvents(project) {
  return Array.isArray(project?.timeline) ? project.timeline.filter(isRecord) : []
}

/** The latest N timeline events (oldest to newest). */
export function recentTimeline(project, limit = 10) {
  const events = timelineEvents(project)
  return events.slice(-Math.max(0, limit))
}

/** Append one compact event to project.json.timeline and return the created record. */
export async function appendTimelineEvent(projectDir, input) {
  if (!isRecord(input) || !TIMELINE_KINDS.includes(input.kind)) {
    throw new Error('Timeline event kind must be one of: ' + TIMELINE_KINDS.join(', '))
  }
  let created = null
  await updateProject(projectDir, undefined, (project) => {
    const existing = timelineEvents(project)
    const currentMax = existing.reduce((max, event) => Math.max(max, Number.isInteger(event.seq) ? event.seq : 0), 0)
    created = {
      id: randomUUID(),
      seq: currentMax + 1,
      at: nowIso(),
      kind: input.kind,
      ok: input.ok !== false,
    }
    if (input.summary) created.summary = clampSummary(input.summary)
    if (typeof input.runId === 'string' && input.runId) created.runId = input.runId
    if (Number.isInteger(input.iteration)) created.iteration = input.iteration
    if (Number.isFinite(input.durationMs)) created.durationMs = Math.round(input.durationMs)
    if (isRecord(input.data)) created.data = input.data
    project.timeline = [...existing, created].slice(-TIMELINE_MAX_EVENTS)
  })
  return created
}

/** Best-effort timeline append: a journal failure must not fail the tool action itself. */
export async function recordTimelineEvent(projectDir, input) {
  try {
    return await appendTimelineEvent(projectDir, input)
  } catch {
    return null
  }
}

/** Compare the current build script with the script that produced the latest successful build. */
export async function buildScriptState(projectDir, project) {
  const latest = isRecord(project?.latestBuild) ? project.latestBuild : null
  const requested = latest && typeof latest.script === 'string' && latest.script.trim() ? latest.script.trim() : 'build.py'
  const candidate = path.resolve(projectDir, requested)
  const relativeCandidate = path.relative(projectDir, candidate)
  const insideProject = relativeCandidate.length > 0 && relativeCandidate !== '..' && !relativeCandidate.startsWith('..' + path.sep) && !path.isAbsolute(relativeCandidate)
  const scriptPath = insideProject ? candidate : projectPaths(projectDir).buildScript
  const scriptRelative = (insideProject ? relativeCandidate : 'build.py').split(path.sep).join('/')
  const latestBuildSha256 = latest?.ok === true && typeof latest.scriptSha256 === 'string' ? latest.scriptSha256 : null
  const current = existsSync(scriptPath) ? await sha256File(scriptPath) : null
  return {
    path: scriptRelative,
    exists: current !== null,
    sha256: current,
    latestBuildSha256,
    changed: Boolean(current && latestBuildSha256 && current !== latestBuildSha256),
  }
}
