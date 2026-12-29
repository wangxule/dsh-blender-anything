/** Project-local iteration defect ledger with a persistent cross-round defect registry. */
import path from 'node:path'
import { isRecord, nowIso, readJsonFile, writeJsonFile } from './util.js'
import { projectPaths } from './project.js'

export const LEDGER_SCHEMA_VERSION = 2
export const LEGACY_LEDGER_SCHEMA_VERSION = 1
export const LEDGER_FILE = 'iterations.json'
export const PRIORITIES = Object.freeze(['P0', 'P1', 'P2', 'P3'])
export const DEFECT_STATUSES = Object.freeze(['open', 'fixed', 'accepted'])
export const DEFECT_FIELDS = Object.freeze(['id', 'priority', 'observation', 'area', 'evidence', 'status', 'part', 'owner'])
const UPDATE_FIELDS = Object.freeze(['priority', 'observation', 'area', 'evidence', 'status', 'part', 'owner'])

export function iterationLedgerPath(projectDir) {
  return path.join(projectPaths(projectDir).reviewsDir, LEDGER_FILE)
}

function emptyCounts() {
  return { P0: 0, P1: 0, P2: 0, P3: 0 }
}

function countDefects(defects) {
  const items = Array.isArray(defects) ? defects : []
  const byPriority = emptyCounts()
  const openByPriority = emptyCounts()
  for (const defect of items) {
    if (!isRecord(defect)) continue
    if (PRIORITIES.includes(defect.priority)) byPriority[defect.priority] += 1
    if (PRIORITIES.includes(defect.priority) && isOpenDefect(defect)) openByPriority[defect.priority] += 1
  }
  return { total: items.length, byPriority, openByPriority }
}

function isOpenDefect(defect) {
  return defect.status !== 'fixed' && defect.status !== 'accepted'
}

/** Format the globally unique defect ID for a positive sequence number (D-01 ... D-99, D-100 ...). */
export function formatDefectId(number) {
  if (!Number.isInteger(number) || number < 1) throw new Error('Defect ID number must be a positive integer')
  return 'D-' + String(number).padStart(2, '0')
}

function defectNumberFromId(id) {
  if (typeof id !== 'string') return 0
  const match = /^D-(\d+)$/i.exec(id.trim())
  if (!match) return 0
  const value = Number(match[1])
  return Number.isSafeInteger(value) ? value : 0
}

function normalizeEvidenceValue(value) {
  const items = typeof value === 'string' ? [value] : value
  if (!Array.isArray(items) || items.length === 0 || items.some((item) => typeof item !== 'string' || item.trim().length === 0)) return null
  return items.map((item) => item.trim())
}

function buildDefectRecord(fields) {
  return {
    id: fields.id,
    priority: fields.priority,
    observation: fields.observation,
    ...(typeof fields.area === 'string' && fields.area ? { area: fields.area } : {}),
    evidence: Array.isArray(fields.evidence) ? fields.evidence.slice() : [],
    status: fields.status || 'open',
    ...(typeof fields.part === 'string' && fields.part ? { part: fields.part } : {}),
    ...(typeof fields.owner === 'string' && fields.owner ? { owner: fields.owner } : {}),
  }
}

function copyDefect(defect) {
  return buildDefectRecord(defect)
}

/** Validate complete defect records; every new defect must name priority, observation and evidence. */
export function validateDefects(defects) {
  const errors = []
  const normalized = []
  if (!Array.isArray(defects)) return { ok: false, errors: ['defects must be an array'], defects: [] }
  defects.forEach((defect, index) => {
    const where = 'defects[' + index + ']'
    if (!isRecord(defect)) { errors.push(where + ' must be an object'); return }
    for (const key of Object.keys(defect)) {
      if (!DEFECT_FIELDS.includes(key)) errors.push(where + '.' + key + ' is not allowed')
    }
    if (defect.priority === undefined || !PRIORITIES.includes(defect.priority)) errors.push(where + '.priority must be one of: ' + PRIORITIES.join(', '))
    if (typeof defect.observation !== 'string' || defect.observation.trim().length === 0) errors.push(where + '.observation must be a non-empty string')
    if (defect.area !== undefined && typeof defect.area !== 'string') errors.push(where + '.area must be a string')
    if (defect.id !== undefined && (typeof defect.id !== 'string' || defect.id.trim().length === 0)) errors.push(where + '.id must be a non-empty string')
    if (defect.status !== undefined && !DEFECT_STATUSES.includes(defect.status)) errors.push(where + '.status must be one of: ' + DEFECT_STATUSES.join(', '))
    if (defect.part !== undefined && (typeof defect.part !== 'string' || defect.part.trim().length === 0)) errors.push(where + '.part must be a non-empty string')
    if (defect.owner !== undefined && (typeof defect.owner !== 'string' || defect.owner.trim().length === 0)) errors.push(where + '.owner must be a non-empty string')
    const evidenceRaw = typeof defect.evidence === 'string' ? [defect.evidence] : defect.evidence
    if (!Array.isArray(evidenceRaw) || evidenceRaw.length === 0 || evidenceRaw.some((item) => typeof item !== 'string' || item.trim().length === 0)) {
      errors.push(where + '.evidence must be a non-empty string or an array of non-empty strings')
    }
    normalized.push(buildDefectRecord({
      id: typeof defect.id === 'string' && defect.id.trim() ? defect.id.trim() : 'D-' + String(index + 1).padStart(2, '0'),
      priority: defect.priority,
      observation: typeof defect.observation === 'string' ? defect.observation.trim() : '',
      area: typeof defect.area === 'string' && defect.area.trim() ? defect.area.trim() : undefined,
      evidence: normalizeEvidenceValue(defect.evidence) || [],
      status: defect.status || 'open',
      part: typeof defect.part === 'string' && defect.part.trim() ? defect.part.trim() : undefined,
      owner: typeof defect.owner === 'string' && defect.owner.trim() ? defect.owner.trim() : undefined,
    }))
  })
  return { ok: errors.length === 0, errors, defects: normalized }
}

function normalizeDefectFields(defect, id) {
  if (!isRecord(defect) || typeof id !== 'string' || id.length === 0) return null
  if (!PRIORITIES.includes(defect.priority)) return null
  if (typeof defect.observation !== 'string' || defect.observation.trim().length === 0) return null
  const evidence = normalizeEvidenceValue(defect.evidence)
  if (!evidence) return null
  return buildDefectRecord({
    id,
    priority: defect.priority,
    observation: defect.observation.trim(),
    area: typeof defect.area === 'string' && defect.area.trim() ? defect.area.trim() : undefined,
    evidence,
    status: DEFECT_STATUSES.includes(defect.status) ? defect.status : 'open',
    part: typeof defect.part === 'string' && defect.part.trim() ? defect.part.trim() : undefined,
    owner: typeof defect.owner === 'string' && defect.owner.trim() ? defect.owner.trim() : undefined,
  })
}

function incrementCount(map, key) {
  const current = Object.hasOwn(map, key) ? map[key] : 0
  Object.defineProperty(map, key, { value: current + 1, enumerable: true, configurable: true, writable: true })
}

/** Count open registry defects across all recorded rounds. Accepts a registry defect array or a ledger object. */
export function countOpenAcrossRounds(source) {
  const defects = Array.isArray(source) ? source : registryDefectsForLedger(source)
  const byPriority = emptyCounts()
  const byPart = {}
  const byOwner = {}
  let total = 0
  let unowned = 0
  for (const defect of defects) {
    if (!isRecord(defect) || !isOpenDefect(defect)) continue
    total += 1
    if (PRIORITIES.includes(defect.priority)) byPriority[defect.priority] += 1
    if (typeof defect.part === 'string' && defect.part.trim()) incrementCount(byPart, defect.part.trim())
    if (typeof defect.owner === 'string' && defect.owner.trim()) incrementCount(byOwner, defect.owner.trim())
    else unowned += 1
  }
  return { total, p0p1: byPriority.P0 + byPriority.P1, byPriority, byPart, byOwner, unowned }
}

function storedNextNumberFromRaw(raw) {
  let next = 0
  const consider = (value) => {
    if (Number.isInteger(value) && value > next) next = value
    else if (typeof value === 'string') next = Math.max(next, defectNumberFromId(value))
  }
  if (isRecord(raw)) {
    consider(raw.nextNumber)
    consider(raw.nextDefectNumber)
    consider(raw.nextId)
    consider(raw.nextDefectId)
    if (isRecord(raw.registry)) {
      consider(raw.registry.nextNumber)
      consider(raw.registry.nextId)
    }
  }
  return next
}

function buildRegistryFromEntries(entries, startNextNumber, existingDefects) {
  const defects = Array.isArray(existingDefects) ? existingDefects.map(copyDefect) : []
  const byId = new Map(defects.map((defect) => [defect.id, defect]))
  const authoritative = Array.isArray(existingDefects) && existingDefects.length > 0
  // v1 validateDefects generated ids by position (first defect -> D-01, ...).
  // Such ids are not stable across rounds; repeated positional ids may be unrelated defects.
  const autoLikeIds = new Set()
  let nextNumber = startNextNumber
  const sorted = entries.slice().sort((a, b) => (Number.isInteger(a.iteration) ? a.iteration : 0) - (Number.isInteger(b.iteration) ? b.iteration : 0))
  for (const entry of sorted) {
    if (!Array.isArray(entry.defects)) continue
    for (let index = 0; index < entry.defects.length; index += 1) {
      const rawDefect = entry.defects[index]
      if (!isRecord(rawDefect)) continue
      let id = typeof rawDefect.id === 'string' && rawDefect.id.trim() ? rawDefect.id.trim() : null
      if (id && authoritative && byId.has(id)) continue
      const draft = normalizeDefectFields(rawDefect, id || 'D-00')
      if (!draft) continue
      const positional = Boolean(id) && isLegacyPositionalId(id, index)
      if (positional) autoLikeIds.add(id)
      if (id && !authoritative && byId.has(id) && autoLikeIds.has(id)) {
        const freshId = formatDefectId(nextNumber)
        nextNumber += 1
        const freshRecord = buildDefectRecord({ ...draft, id: freshId })
        defects.push(freshRecord)
        byId.set(freshId, freshRecord)
        continue
      }
      if (!id) {
        id = formatDefectId(nextNumber)
        nextNumber += 1
      }
      const record = id === draft.id ? draft : buildDefectRecord({ ...draft, id })
      if (byId.has(id)) {
        if (authoritative) continue
        const index = defects.findIndex((defect) => defect.id === id)
        defects[index] = record
        byId.set(id, record)
      } else {
        defects.push(record)
        byId.set(id, record)
      }
    }
  }
  return { defects, nextNumber }
}

function isLegacyPositionalId(id, index) {
  const match = /^D-(\d+)$/i.exec(String(id || '').trim())
  return Boolean(match) && Number(match[1]) === index + 1
}

/** Migrate a schemaVersion 1 ledger (or normalise schemaVersion 2) without losing entries or IDs. */
export function normalizeIterationLedger(raw) {
  if (raw === null || raw === undefined) return null
  if (!isRecord(raw) || !Array.isArray(raw.entries) || (raw.schemaVersion !== LEGACY_LEDGER_SCHEMA_VERSION && raw.schemaVersion !== LEDGER_SCHEMA_VERSION)) {
    throw new Error('reviews/iterations.json is not a schemaVersion 1 or 2 iteration ledger')
  }
  const entries = raw.entries.filter(isRecord)
  let registryProvided = false
  let rawRegistryDefects = []
  if (raw.schemaVersion === LEDGER_SCHEMA_VERSION) {
    if (isRecord(raw.registry) && Array.isArray(raw.registry.defects)) { rawRegistryDefects = raw.registry.defects; registryProvided = true }
    else if (Array.isArray(raw.registry)) { rawRegistryDefects = raw.registry; registryProvided = true }
    else if (Array.isArray(raw.defects)) { rawRegistryDefects = raw.defects; registryProvided = true }
  }
  let maxSeen = 0
  for (const defect of rawRegistryDefects) if (isRecord(defect)) maxSeen = Math.max(maxSeen, defectNumberFromId(defect.id))
  for (const entry of entries) {
    if (!Array.isArray(entry.defects)) continue
    for (const defect of entry.defects) if (isRecord(defect)) maxSeen = Math.max(maxSeen, defectNumberFromId(defect.id))
  }
  let nextNumber = Math.max(1, storedNextNumberFromRaw(raw), maxSeen + 1)
  const normalizedRegistry = []
  const seen = new Map()
  if (registryProvided) {
    for (const rawDefect of rawRegistryDefects) {
      if (!isRecord(rawDefect)) continue
      let id = typeof rawDefect.id === 'string' && rawDefect.id.trim() ? rawDefect.id.trim() : null
      const draft = normalizeDefectFields(rawDefect, id || 'D-00')
      if (!draft) continue
      if (!id) {
        id = formatDefectId(nextNumber)
        nextNumber += 1
      }
      const record = id === draft.id ? draft : buildDefectRecord({ ...draft, id })
      if (seen.has(id)) {
        normalizedRegistry[seen.get(id)] = record
      } else {
        seen.set(id, normalizedRegistry.length)
        normalizedRegistry.push(record)
      }
    }
  }
  const authoritative = registryProvided && normalizedRegistry.length > 0
  const built = buildRegistryFromEntries(entries, nextNumber, authoritative ? normalizedRegistry : null)
  nextNumber = Math.max(built.nextNumber, maxSeen + 1, storedNextNumberFromRaw(raw), 1)
  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    updatedAt: raw.updatedAt || nowIso(),
    registry: { nextId: formatDefectId(nextNumber), nextNumber, defects: built.defects },
    entries,
  }
}

function registryDefectsForLedger(ledger) {
  if (Array.isArray(ledger)) return ledger.filter(isRecord)
  if (!isRecord(ledger)) return []
  if (isRecord(ledger.registry) && Array.isArray(ledger.registry.defects)) return ledger.registry.defects.filter(isRecord)
  if (Array.isArray(ledger.registry)) return ledger.registry.filter(isRecord)
  if (Array.isArray(ledger.defects)) return ledger.defects.filter(isRecord)
  const entries = Array.isArray(ledger.entries) ? ledger.entries : []
  if (entries.length === 0) return []
  try {
    const migrated = normalizeIterationLedger({ schemaVersion: LEGACY_LEDGER_SCHEMA_VERSION, entries })
    return migrated.registry.defects
  } catch {
    return []
  }
}

function emptyLedger() {
  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    updatedAt: nowIso(),
    registry: { nextId: formatDefectId(1), nextNumber: 1, defects: [] },
    entries: [],
  }
}

async function readCanonicalLedger(projectDir) {
  const raw = await readJsonFile(iterationLedgerPath(projectDir))
  if (raw === null) return null
  return normalizeIterationLedger(raw)
}

/** Read the ledger, or null when none exists. SchemaVersion 1 files are migrated in memory on read. */
export async function readIterationLedger(projectDir) {
  const ledger = await readCanonicalLedger(projectDir)
  if (!ledger) return null
  return { ...ledger, defects: ledger.registry.defects }
}

function validateUpdateFields(defect, where, errors) {
  const patch = {}
  if (defect.priority !== undefined) {
    if (!PRIORITIES.includes(defect.priority)) errors.push(where + '.priority must be one of: ' + PRIORITIES.join(', '))
    else patch.priority = defect.priority
  }
  if (defect.observation !== undefined) {
    if (typeof defect.observation !== 'string' || defect.observation.trim().length === 0) errors.push(where + '.observation must be a non-empty string')
    else patch.observation = defect.observation.trim()
  }
  if (defect.area !== undefined) {
    if (typeof defect.area !== 'string') errors.push(where + '.area must be a string')
    else patch.area = defect.area.trim()
  }
  if (defect.evidence !== undefined) {
    const evidence = normalizeEvidenceValue(defect.evidence)
    if (!evidence) errors.push(where + '.evidence must be a non-empty string or an array of non-empty strings')
    else patch.evidence = evidence
  }
  if (defect.status !== undefined) {
    if (!DEFECT_STATUSES.includes(defect.status)) errors.push(where + '.status must be one of: ' + DEFECT_STATUSES.join(', '))
    else patch.status = defect.status
  }
  if (defect.part !== undefined) {
    if (typeof defect.part !== 'string' || defect.part.trim().length === 0) errors.push(where + '.part must be a non-empty string')
    else patch.part = defect.part.trim()
  }
  if (defect.owner !== undefined) {
    if (typeof defect.owner !== 'string' || defect.owner.trim().length === 0) errors.push(where + '.owner must be a non-empty string')
    else patch.owner = defect.owner.trim()
  }
  return patch
}

function validateNewFields(defect, where, errors) {
  if (defect.priority === undefined) errors.push(where + '.priority must be one of: ' + PRIORITIES.join(', '))
  if (defect.observation === undefined) errors.push(where + '.observation must be a non-empty string')
  if (defect.evidence === undefined) errors.push(where + '.evidence must be a non-empty string or an array of non-empty strings')
  return validateUpdateFields(defect, where, errors)
}

function applyDefectPatch(current, patch) {
  const merged = {
    id: current.id,
    priority: current.priority,
    observation: current.observation,
    area: current.area,
    evidence: current.evidence,
    status: current.status,
    part: current.part,
    owner: current.owner,
  }
  for (const key of UPDATE_FIELDS) {
    if (!Object.hasOwn(patch, key)) continue
    if (key === 'area' && patch.area === '') { delete merged.area; continue }
    merged[key] = patch[key]
  }
  return buildDefectRecord(merged)
}

function validateDefectOperations(defects, registryById) {
  const errors = []
  const operations = []
  if (!Array.isArray(defects)) return { ok: false, errors: ['defects must be an array'], operations }
  const seenIds = new Set()
  defects.forEach((defect, index) => {
    const where = 'defects[' + index + ']'
    if (!isRecord(defect)) { errors.push(where + ' must be an object'); return }
    for (const key of Object.keys(defect)) {
      if (!DEFECT_FIELDS.includes(key)) errors.push(where + '.' + key + ' is not allowed')
    }
    if (defect.id === undefined) {
      const patch = validateNewFields(defect, where, errors)
      operations.push({ kind: 'new', defect: patch })
      return
    }
    if (typeof defect.id !== 'string' || defect.id.trim().length === 0) {
      errors.push(where + '.id must be a non-empty string')
      return
    }
    const id = defect.id.trim()
    if (seenIds.has(id)) {
      errors.push(where + '.id "' + id + '" appears more than once in this ledger record')
      return
    }
    seenIds.add(id)
    const errorsBefore = errors.length
    const known = registryById.get(id)
    if (!known) errors.push(where + '.id is unknown: "' + id + '" (omit id to record a new defect)')
    const updateKeys = UPDATE_FIELDS.filter((key) => defect[key] !== undefined)
    if (updateKeys.length === 0) errors.push(where + ' must include at least one field to update besides id')
    const patch = validateUpdateFields(defect, where, errors)
    if (known && updateKeys.length > 0 && errors.length === errorsBefore) {
      const merged = applyDefectPatch(known, patch)
      if (!normalizeDefectFields(merged, id)) errors.push(where + ' does not produce a valid defect update')
    }
    if (known && updateKeys.length > 0) operations.push({ kind: 'update', id, patch })
  })
  return { ok: errors.length === 0, errors, operations }
}

function applyDefectOperations(registry, operations, carryForward) {
  const defects = registry.defects
  let nextNumber = registry.nextNumber
  const snapshot = []
  if (carryForward) {
    for (const defect of defects) if (isOpenDefect(defect)) snapshot.push(copyDefect(defect))
  }
  for (const operation of operations) {
    if (operation.kind === 'new') {
      const id = formatDefectId(nextNumber)
      nextNumber += 1
      const record = buildDefectRecord({ ...operation.defect, id, status: operation.defect.status || 'open' })
      defects.push(record)
      snapshot.push(copyDefect(record))
      continue
    }
    const index = defects.findIndex((defect) => defect.id === operation.id)
    const merged = applyDefectPatch(defects[index], operation.patch)
    defects[index] = merged
    const snapshotIndex = snapshot.findIndex((defect) => defect.id === merged.id)
    if (snapshotIndex >= 0) snapshot[snapshotIndex] = copyDefect(merged)
    else snapshot.push(copyDefect(merged))
  }
  return { snapshot, nextNumber }
}

/** Append or replace the entry for one iteration and return summary + stop advice. */
export async function recordIterationLedgerEntry(projectDir, options = {}) {
  const { iteration, defects, summary, carryForward = false } = options
  if (!Number.isInteger(iteration) || iteration < 1) throw new Error('Ledger iteration must be a positive integer')
  if (typeof carryForward !== 'boolean') throw new Error('Ledger carryForward must be a boolean')
  if (summary !== undefined && (typeof summary !== 'string' || summary.length > 500)) throw new Error('Ledger summary must be a string of at most 500 characters')
  const ledger = await readCanonicalLedger(projectDir) || emptyLedger()
  const registryById = new Map(ledger.registry.defects.map((defect) => [defect.id, defect]))
  const validation = validateDefectOperations(defects, registryById)
  if (!validation.ok) throw new Error('Iteration ledger validation failed:\n- ' + validation.errors.join('\n- '))
  const now = nowIso()
  const applied = applyDefectOperations(ledger.registry, validation.operations, carryForward)
  const snapshotCounts = countDefects(applied.snapshot)
  const entry = { iteration, at: now, defects: applied.snapshot }
  if (typeof summary === 'string' && summary.trim()) entry.summary = summary.trim()
  entry.accounting = {
    openAcross: countOpenAcrossRounds(ledger.registry.defects),
    currentP0P1: snapshotCounts.openByPriority.P0 + snapshotCounts.openByPriority.P1,
  }
  const index = ledger.entries.findIndex((item) => item.iteration === iteration)
  const replaced = index >= 0
  if (replaced) ledger.entries[index] = entry
  else ledger.entries.push(entry)
  ledger.entries.sort((a, b) => a.iteration - b.iteration)
  const nextNumber = Math.max(applied.nextNumber, ledger.registry.nextNumber, 1)
  const persisted = {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    updatedAt: now,
    registry: { nextId: formatDefectId(nextNumber), nextNumber, defects: ledger.registry.defects },
    entries: ledger.entries,
  }
  const target = iterationLedgerPath(projectDir)
  await writeJsonFile(target, persisted)
  const derived = summarizeIterationLedger(persisted)
  return { ledgerPath: target, entry, replaced, ...derived }
}

/** Summarise the latest snapshot, persistent open counts across rounds and stop advice. */
export function summarizeIterationLedger(ledger) {
  const entries = Array.isArray(ledger?.entries) ? ledger.entries.slice().sort((a, b) => a.iteration - b.iteration) : []
  const latest = entries.length ? entries[entries.length - 1] : null
  const previous = entries.length >= 2 ? entries[entries.length - 2] : null
  const registryDefects = registryDefectsForLedger(ledger)
  const openAcrossRounds = countOpenAcrossRounds(registryDefects)
  const openAcrossP0P1 = openAcrossRounds.p0p1
  const latestCounts = latest ? countDefects(latest.defects) : { total: 0, byPriority: emptyCounts(), openByPriority: emptyCounts() }
  const previousCounts = previous ? countDefects(previous.defects) : null
  const currentP0P1 = latestCounts.openByPriority.P0 + latestCounts.openByPriority.P1
  const previousP0P1 = previousCounts ? previousCounts.openByPriority.P0 + previousCounts.openByPriority.P1 : null
  const previousOpenAcross = isRecord(previous?.accounting?.openAcross) ? previous.accounting.openAcross : null
  const previousOpenAcrossP0P1 = previousOpenAcross && Number.isFinite(previousOpenAcross.p0p1) ? previousOpenAcross.p0p1 : null
  let stop = { recommended: false, code: 'continue', message: 'Record defects for the next iteration to assess progress.' }
  if (latest && openAcrossP0P1 === 0) {
    stop = { recommended: true, code: 'p0-p1-clear', message: 'No open P0/P1 defects remain in the ledger registry; review P2/P3 polish and stop when the sheet reads correctly.' }
  } else if (latest && previous) {
    const baseline = previousOpenAcrossP0P1 !== null ? previousOpenAcrossP0P1 : previousP0P1
    if (baseline !== null && openAcrossP0P1 >= baseline) {
      stop = { recommended: true, code: 'no-p0-p1-progress', message: 'Open P0/P1 defects across the ledger have not decreased since the previous recorded iteration; stop and change approach or revisit the largest defect.' }
    }
  }
  return {
    entries: entries.length,
    latest: latest ? { iteration: latest.iteration, at: latest.at, summary: latest.summary || null, defectCount: latestCounts.total, byPriority: latestCounts.byPriority, openByPriority: latestCounts.openByPriority } : null,
    previousP0P1,
    currentP0P1,
    openAcrossRounds,
    openAcrossP0P1,
    previousOpenAcrossP0P1,
    stop,
    note: 'Defect ledger is a structured iteration record, not a quality score. Stop advice is heuristic and reads the persistent defect registry: zero open P0/P1 across rounds suggests stopping, and two recorded rounds without a reduction in open P0/P1 also suggest stopping.',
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
