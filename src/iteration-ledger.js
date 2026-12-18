/** Project-local iteration defect ledger (P0-P3, no numeric quality score). */
import path from 'node:path'
import { isRecord, nowIso, readJsonFile, writeJsonFile } from './util.js'
import { projectPaths } from './project.js'

export const LEDGER_SCHEMA_VERSION = 1
export const LEDGER_FILE = 'iterations.json'
export const PRIORITIES = Object.freeze(['P0', 'P1', 'P2', 'P3'])
export const DEFECT_STATUSES = Object.freeze(['open', 'fixed', 'accepted'])

export function iterationLedgerPath(projectDir) {
  return path.join(projectPaths(projectDir).reviewsDir, LEDGER_FILE)
}

function emptyCounts() {
  return { P0: 0, P1: 0, P2: 0, P3: 0 }
}

function countDefects(defects) {
  const byPriority = emptyCounts()
  const openByPriority = emptyCounts()
  for (const defect of defects) {
    byPriority[defect.priority] += 1
    if (defect.status !== 'fixed' && defect.status !== 'accepted') openByPriority[defect.priority] += 1
  }
  return { total: defects.length, byPriority, openByPriority }
}

/** Validate defect records; every defect must name an observation and evidence. */
export function validateDefects(defects) {
  const errors = []
  const normalized = []
  if (!Array.isArray(defects)) return { ok: false, errors: ['defects must be an array'], defects: [] }
  defects.forEach((defect, index) => {
    const where = 'defects[' + index + ']'
    if (!isRecord(defect)) { errors.push(where + ' must be an object'); return }
    for (const key of Object.keys(defect)) {
      if (!['id', 'priority', 'observation', 'area', 'evidence', 'status'].includes(key)) errors.push(where + '.' + key + ' is not allowed')
    }
    if (defect.priority === undefined || !PRIORITIES.includes(defect.priority)) errors.push(where + '.priority must be one of: ' + PRIORITIES.join(', '))
    if (typeof defect.observation !== 'string' || defect.observation.trim().length === 0) errors.push(where + '.observation must be a non-empty string')
    if (defect.area !== undefined && typeof defect.area !== 'string') errors.push(where + '.area must be a string')
    if (defect.id !== undefined && (typeof defect.id !== 'string' || defect.id.trim().length === 0)) errors.push(where + '.id must be a non-empty string')
    if (defect.status !== undefined && !DEFECT_STATUSES.includes(defect.status)) errors.push(where + '.status must be one of: ' + DEFECT_STATUSES.join(', '))
    const evidenceRaw = typeof defect.evidence === 'string' ? [defect.evidence] : defect.evidence
    if (!Array.isArray(evidenceRaw) || evidenceRaw.length === 0 || evidenceRaw.some((item) => typeof item !== 'string' || item.trim().length === 0)) {
      errors.push(where + '.evidence must be a non-empty string or an array of non-empty strings')
    }
    normalized.push({
      id: typeof defect.id === 'string' && defect.id.trim() ? defect.id.trim() : 'D-' + String(index + 1).padStart(2, '0'),
      priority: defect.priority,
      observation: typeof defect.observation === 'string' ? defect.observation.trim() : '',
      ...(typeof defect.area === 'string' && defect.area.trim() ? { area: defect.area.trim() } : {}),
      evidence: Array.isArray(evidenceRaw) ? evidenceRaw.map((item) => String(item).trim()) : [],
      status: defect.status || 'open',
    })
  })
  return { ok: errors.length === 0, errors, defects: normalized }
}

function existingLedger(raw) {
  if (raw === null) return { schemaVersion: LEDGER_SCHEMA_VERSION, updatedAt: nowIso(), entries: [] }
  if (!isRecord(raw) || raw.schemaVersion !== LEDGER_SCHEMA_VERSION || !Array.isArray(raw.entries)) {
    throw new Error('reviews/iterations.json is not a schemaVersion 1 iteration ledger')
  }
  return { schemaVersion: LEDGER_SCHEMA_VERSION, updatedAt: raw.updatedAt || nowIso(), entries: raw.entries.filter(isRecord) }
}

/** Read the ledger, or null when none exists. */
export async function readIterationLedger(projectDir) {
  const raw = await readJsonFile(iterationLedgerPath(projectDir))
  if (raw === null) return null
  return existingLedger(raw)
}

/** Append or replace the entry for one iteration and return summary + stop advice. */
export async function recordIterationLedgerEntry(projectDir, { iteration, defects, summary }) {
  if (!Number.isInteger(iteration) || iteration < 1) throw new Error('Ledger iteration must be a positive integer')
  const validation = validateDefects(defects)
  if (!validation.ok) throw new Error('Iteration ledger validation failed:\n- ' + validation.errors.join('\n- '))
  if (summary !== undefined && (typeof summary !== 'string' || summary.length > 500)) throw new Error('Ledger summary must be a string of at most 500 characters')
  const ledger = await readIterationLedger(projectDir) || existingLedger(null)
  const entry = { iteration, at: nowIso(), defects: validation.defects }
  if (typeof summary === 'string' && summary.trim()) entry.summary = summary.trim()
  const index = ledger.entries.findIndex((item) => item.iteration === iteration)
  const replaced = index >= 0
  if (replaced) ledger.entries[index] = entry
  else ledger.entries.push(entry)
  ledger.entries.sort((a, b) => a.iteration - b.iteration)
  ledger.updatedAt = nowIso()
  const target = iterationLedgerPath(projectDir)
  await writeJsonFile(target, ledger)
  const derived = summarizeIterationLedger(ledger)
  return { ledgerPath: target, entry, replaced, ...derived }
}

/** Summarise priorities and whether the stop rule has been reached. */
export function summarizeIterationLedger(ledger) {
  const entries = Array.isArray(ledger?.entries) ? ledger.entries.slice().sort((a, b) => a.iteration - b.iteration) : []
  const latest = entries.length ? entries[entries.length - 1] : null
  const previous = entries.length >= 2 ? entries[entries.length - 2] : null
  const latestCounts = latest ? countDefects(latest.defects) : { total: 0, byPriority: emptyCounts(), openByPriority: emptyCounts() }
  const previousCounts = previous ? countDefects(previous.defects) : null
  const currentP0P1 = latestCounts.openByPriority.P0 + latestCounts.openByPriority.P1
  const previousP0P1 = previousCounts ? previousCounts.openByPriority.P0 + previousCounts.openByPriority.P1 : null
  let stop = { recommended: false, code: 'continue', message: 'Record defects for the next iteration to assess progress.' }
  if (latest && currentP0P1 === 0) stop = { recommended: true, code: 'p0-p1-clear', message: 'No open P0/P1 defects in the latest recorded iteration; review P2/P3 polish and stop when the sheet reads correctly.' }
  else if (latest && previous && currentP0P1 >= previousP0P1) stop = { recommended: true, code: 'no-p0-p1-progress', message: 'The last two recorded iterations have no reduction in open P0/P1 defects; stop and change approach or revisit the largest defect.' }
  return {
    entries: entries.length,
    latest: latest ? { iteration: latest.iteration, at: latest.at, summary: latest.summary || null, defectCount: latestCounts.total, byPriority: latestCounts.byPriority, openByPriority: latestCounts.openByPriority } : null,
    previousP0P1,
    currentP0P1,
    stop,
    note: 'Defect ledger is a structured iteration record, not a quality score. Stop advice is heuristic: two recorded rounds with unchanged open P0/P1 counts triggers it.',
  }
}

/** Compact ledger summary for review status, or null when no ledger exists. */
export async function iterationLedgerSummary(projectDir) {
  try {
    const ledger = await readIterationLedger(projectDir)
    if (!ledger) return null
    return { path: iterationLedgerPath(projectDir), schemaVersion: ledger.schemaVersion, ...summarizeIterationLedger(ledger) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}
