/** Blind independent-critic packets: image-only evidence, rubric brief, hashed manifest and validated verdicts. */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { isRecord, nowIso, readJsonFile, writeJsonFile, writeTextFile } from './util.js'
import { ensureProjectDir, loadProject, readReference, projectPaths } from './project.js'
import { buildReferenceLookup, collectLatestRenders, resolveReferenceToken, resolveRenderToken } from './review.js'

export const CRITIC_SCHEMA_VERSION = 1
export const CRITIC_RUBRIC_VERSION = 1
export const CRITIC_VERDICTS_FILE = 'critic-verdicts.json'
export const CRITIC_PROVENANCE_FILE = 'critic-provenance.json'
export const CRITIC_PROVENANCE_SCHEMA_VERSION = 1
export const MAX_CRITIC_PAIRS = 8
export const MAX_CRITIC_CONTROLS = 2
export const DEFAULT_CRITIC_CONTROLS = 1
export const CRITIC_PRIORITIES = Object.freeze(['P0', 'P1', 'P2', 'P3'])

/** P0-P3 defect rubric shown to the blind critic. */
export const CRITIC_RUBRIC = Object.freeze([
  { priority: 'P0', meaning: 'Blocking / wrong object', detail: 'Missing significant volume, wrong part count, object floating or intersecting badly, or wrong overall proportions that change the object identity.' },
  { priority: 'P1', meaning: 'Major shape/pose', detail: 'Wrong placement, orientation or connection of a major part; main silhouette or a feature that dominates the read.' },
  { priority: 'P2', meaning: 'Readable surface/detail', detail: 'Clearly wrong colour or material, or a missing visible detail (vent, seam, handle, legs).' },
  { priority: 'P3', meaning: 'Polish', detail: 'Small bevels, subtle roughness, surface micro-detail, lighting.' },
])

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff']
const VERDICT_KEYS = ['packetId', 'reviewer', 'summary', 'defects', 'independent', 'reviewSession']
const DEFECT_KEYS = ['id', 'priority', 'observation', 'evidence', 'area']
const SHA256_HEX = /^[a-f0-9]{64}$/
const SEVERE_PRIORITIES = new Set(['P0', 'P1'])
const BUILDERS_REFERENCE_PATTERNS = [
  /\bbuild\.py\b/i,
  /\bplan\.json\b/i,
  /\bplan\.md\b/i,
  /\bproject\.json\b/i,
  /\biterations\.json\b/i,
  /\bcritic-verdicts\.json\b/i,
  /\bcritic-provenance\.json\b/i,
  /\bledger\b/i,
  /\bbuild\s+(?:log|script|narrative|notes?)\b/i,
  /\bprevious\s+(?:review|round|iteration)\b/i,
  /\biteration\s+\d+\b/i,
]

function criticPacketName(number) {
  return `critic-${String(number).padStart(2, '0')}`
}

function normalizePacketId(value) {
  if (typeof value !== 'string' || !/^critic-\d{2,}$/.test(value.trim())) {
    throw new Error('packet must be a critic packet id such as "critic-01"')
  }
  return value.trim()
}

function countCriticDefects(defects) {
  const byPriority = { P0: 0, P1: 0, P2: 0, P3: 0 }
  for (const defect of defects) byPriority[defect.priority] += 1
  return { total: defects.length, byPriority }
}

function builderReferenceIn(text) {
  for (const pattern of BUILDERS_REFERENCE_PATTERNS) {
    const match = pattern.exec(text)
    if (match) return match[0]
  }
  return null
}

/** Directory holding one critic packet under reviews/. */
export function criticPacketDir(projectDir, packetId) {
  return path.join(projectPaths(projectDir).reviewsDir, normalizePacketId(packetId))
}

/** Path of the critic verdict store (reviews/critic-verdicts.json). */
export function criticVerdictsPath(projectDir) {
  return path.join(projectPaths(projectDir).reviewsDir, CRITIC_VERDICTS_FILE)
}

/** Path of the critic provenance store (reviews/critic-provenance.json), kept outside every packet. */
export function criticProvenancePath(projectDir) {
  return path.join(projectPaths(projectDir).reviewsDir, CRITIC_PROVENANCE_FILE)
}

/** Read the critic provenance store, or null when none exists. Throws when the store is malformed. */
export async function readCriticProvenance(projectDir) {
  const raw = await readJsonFile(criticProvenancePath(projectDir))
  if (raw === null) return null
  if (!isRecord(raw) || raw.schemaVersion !== CRITIC_PROVENANCE_SCHEMA_VERSION || !isRecord(raw.packets)) {
    throw new Error('reviews/critic-provenance.json is not a schemaVersion 1 critic provenance store')
  }
  for (const [id, record] of Object.entries(raw.packets)) {
    if (!isRecord(record)) throw new Error(`reviews/critic-provenance.json has an invalid record for ${id}`)
  }
  return raw
}

/** Provenance record for one packet, or null when the store or the packet record is absent. */
export async function getCriticProvenance(projectDir, packetId) {
  const id = normalizePacketId(packetId)
  const store = await readCriticProvenance(projectDir)
  if (!store) return null
  const record = store.packets[id]
  return isRecord(record) ? record : null
}

function cloneBinding(binding) {
  if (binding === undefined) return undefined
  try {
    const text = JSON.stringify(binding)
    if (text === undefined) throw new Error('value is not JSON-serializable')
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`binding must be JSON-serializable: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Decide how many control pairs to add. Defaults: 1 when >=2 real pairs and a slot is free, 0 otherwise. */
function resolveControlSelection(requested, realCount) {
  if (requested === undefined) {
    if (realCount >= MAX_CRITIC_PAIRS) {
      const warning = `No control pair was added because ${realCount} real pairs already fill the ${MAX_CRITIC_PAIRS}-pair packet capacity; real pairs are never replaced. Pass controls: 0 to acknowledge this explicitly.`
      return { controlCount: 0, requested: null, defaulted: true, warnings: [warning] }
    }
    if (realCount >= 2) return { controlCount: DEFAULT_CRITIC_CONTROLS, requested: null, defaulted: true, warnings: [] }
    return { controlCount: 0, requested: null, defaulted: true, warnings: [] }
  }
  if (!Number.isInteger(requested) || requested < 0 || requested > MAX_CRITIC_CONTROLS) {
    throw new Error(`controls must be an integer between 0 and ${MAX_CRITIC_CONTROLS}; got ${JSON.stringify(requested)}`)
  }
  if (realCount + requested > MAX_CRITIC_PAIRS) {
    throw new Error(`A critic packet accepts at most ${MAX_CRITIC_PAIRS} pairs in total; ${realCount} real pair(s) + ${requested} control pair(s) exceeds the limit.`)
  }
  return { controlCount: requested, requested, defaulted: false, warnings: [] }
}

/** Insertion gaps (1..realCount) that spread control pairs between real pairs. */
function controlInsertionGaps(realCount, controlCount) {
  const gaps = []
  for (let k = 0; k < controlCount; k += 1) {
    let gap = Math.round(((k + 1) * realCount) / (controlCount + 1))
    gap = Math.max(1, Math.min(realCount, gap))
    if (gaps.length > 0 && gap <= gaps[gaps.length - 1]) gap = Math.min(realCount, gaps[gaps.length - 1] + 1)
    gaps.push(gap)
  }
  return gaps
}

/** Deterministic packet order: real pairs in input order with control pairs interleaved. */
function planCriticPairOrder(realCount, controlCount) {
  if (controlCount === 0) return Array.from({ length: realCount }, (_, realIndex) => ({ kind: 'real', realIndex }))
  const gaps = controlInsertionGaps(realCount, controlCount)
  const controlsByGap = new Map()
  for (let controlIndex = 0; controlIndex < controlCount; controlIndex += 1) {
    const gap = gaps[controlIndex]
    const list = controlsByGap.get(gap) || []
    const sourceRealIndex = Math.max(0, Math.min(realCount - 1, Math.floor(((controlIndex + 1) * realCount) / (controlCount + 1))))
    list.push({ kind: 'control', controlIndex, sourceRealIndex })
    controlsByGap.set(gap, list)
  }
  const plan = []
  for (let realIndex = 0; realIndex < realCount; realIndex += 1) {
    plan.push({ kind: 'real', realIndex })
    for (const control of controlsByGap.get(realIndex + 1) || []) plan.push(control)
  }
  return plan
}

function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

let provenanceWriteChain = Promise.resolve()

/** Serialize provenance read-merge-write steps in this process so concurrent prepares keep every packet record. */
function withProvenanceWriteLock(task) {
  const run = provenanceWriteChain.catch(() => {}).then(task)
  provenanceWriteChain = run.catch(() => {})
  return run
}

async function nextCriticNumber(reviewsDir) {
  if (!existsSync(reviewsDir)) return 1
  let entries = []
  try { entries = await readdir(reviewsDir, { withFileTypes: true }) } catch { return 1 }
  let max = 0
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const match = /^critic-(\d+)$/.exec(entry.name)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return max + 1
}

function imageExtension(sourcePath, where) {
  const ext = path.extname(sourcePath).toLowerCase()
  if (!IMAGE_EXTENSIONS.includes(ext)) {
    throw new Error(`${where} must be an image file with a .png/.jpg/.jpeg/.webp/.bmp/.tif/.tiff extension: ${sourcePath}`)
  }
  return ext
}

function buildCriticBrief(packetId, pairs) {
  const pairRows = pairs.map((pair) => `| ${pair.index} | ${pair.reference} | ${pair.render} |`).join('\n')
  const rubricRows = CRITIC_RUBRIC.map((item) => `| ${item.priority} | ${item.meaning} | ${item.detail} |`).join('\n')
  return [
    `# Independent critic brief — ${packetId}`,
    '',
    'You are an independent visual critic. This packet is self-contained: it holds only the pair images listed below and this brief with the rubric. Do not read files outside this packet (no plan, build script, defect ledger, project state or earlier reviews) and do not assume how the images were produced.',
    '',
    'Compare each render against its reference. Judge only what is visible in this packet.',
    '',
    '## Pairs',
    '',
    '| Pair | Reference | Render |',
    '| --- | --- | --- |',
    pairRows,
    '',
    '## Defect rubric',
    '',
    '| Priority | Meaning | What to look for |',
    '| --- | --- | --- |',
    rubricRows,
    '',
    '## Verdict format',
    '',
    'Return one JSON object with these fields only:',
    '',
    `- \`packetId\`: "${packetId}"`,
    '- `reviewer`: optional short label for the independent reviewer',
    '- `independent`: optional boolean; set it when the reviewer had no access to builder-side material',
    '- `reviewSession`: optional non-empty string identifying the fresh reviewer session',
    '- `summary`: optional one-line summary (at most 500 characters)',
    '- `defects`: array, possibly empty for a clean packet; each defect is `{ "priority": "P0" | "P1" | "P2" | "P3", "observation": "concrete visual difference", "evidence": "render-01.png" | ["reference-01.png", "render-01.png"], "area": "optional area", "id": "optional id" }`',
    '',
    'Rules:',
    '- Every defect needs a priority, a concrete visual observation and at least one evidence file from this packet.',
    '- Evidence must name files inside this packet only (for example reference-01.png or render-01.png).',
    '- Do not cite or compare against builder-side material: no plan, build script, ledger, prior reviews or iteration numbers.',
    '- This is a relative visual review, not a numeric score and not a pass/fail threshold. A clean packet may use an empty defects array.',
    '',
  ].join('\n')
}

async function hashPacketFile(packetDir, name) {
  const bytes = await readFile(path.join(packetDir, name))
  return { path: name, bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
}

/** Validate the minimal manifest structure needed to read a packet. Returns null when usable. */
function manifestProblem(manifest, packetId) {
  if (!isRecord(manifest)) return 'manifest.json must be a JSON object'
  if (manifest.schemaVersion !== CRITIC_SCHEMA_VERSION) return `manifest.schemaVersion must be ${CRITIC_SCHEMA_VERSION}`
  if (manifest.packetId !== packetId) return `manifest.packetId must be "${packetId}"`
  if (manifest.brief !== 'brief.md') return 'manifest.brief must be "brief.md"'
  if (!Array.isArray(manifest.pairs) || manifest.pairs.length === 0) return 'manifest.pairs must be a non-empty array'
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) return 'manifest.files must be a non-empty array'
  return null
}

/**
 * Create a blind critic packet under reviews/critic-NN/ from reference/render pairs.
 * Copies only the pair images, brief.md (rubric) and manifest.json with sha256 hashes;
 * no plan, ledger, build narrative, labels, source paths or iteration data enters the packet.
 * Hidden control pairs (a real reference copied as both sides of one pair) are interleaved with
 * real pairs and recorded only in reviews/critic-provenance.json, outside the packet.
 *
 * @param {string} projectDir absolute project directory
 * @param {{pairs: Array<{reference: string, render: string, label?: string}>, config?: object, controls?: number, binding?: object}} options
 * @returns {Promise<object>} packet id, directory, manifest, pair summary, warnings and provenance
 */
export async function prepareCriticPacket(projectDir, options = {}) {
  const { pairs, config = {}, controls, binding: rawBinding } = options
  if (!Array.isArray(pairs) || pairs.length === 0) throw new Error('critic_prepare needs pairs: a non-empty array of {reference, render, label?} objects')
  if (pairs.length > MAX_CRITIC_PAIRS) throw new Error(`A critic packet accepts at most ${MAX_CRITIC_PAIRS} pairs. Split the review into multiple packets.`)
  const controlSelection = resolveControlSelection(controls, pairs.length)
  const binding = cloneBinding(rawBinding)
  const project = await loadProject(projectDir)
  const latest = await collectLatestRenders(projectDir, project, config || {})
  const reference = await readReference(projectDir)
  const lookup = buildReferenceLookup(projectDir, reference)
  const sources = []
  for (let index = 0; index < pairs.length; index += 1) {
    const pair = pairs[index]
    if (!isRecord(pair)) throw new Error(`pairs[${index}] must be an object with reference and render`)
    const refToken = resolveReferenceToken(pair.reference, projectDir, lookup)
    const ref = path.isAbsolute(refToken) ? refToken : path.resolve(projectDir, refToken)
    let renderToken = pair.render
    if ((renderToken === undefined || renderToken === null || renderToken === '') && typeof pair.label === 'string') {
      if (latest.files.some((file) => path.parse(file).name === pair.label)) renderToken = pair.label
    }
    const renderTokenResolved = resolveRenderToken(renderToken, projectDir, latest)
    const render = path.isAbsolute(renderTokenResolved) ? renderTokenResolved : path.resolve(projectDir, renderTokenResolved)
    for (const [side, file] of [['reference', ref], ['render', render]]) {
      const info = await stat(file).catch(() => null)
      if (!info || !info.isFile()) throw new Error(`pairs[${index}].${side} is not a file: ${file}`)
    }
    sources.push({
      index: index + 1,
      label: typeof pair.label === 'string' && pair.label.trim() ? pair.label.trim() : `Pair ${index + 1}`,
      referenceSource: ref,
      renderSource: render,
      referenceName: `reference-${String(index + 1).padStart(2, '0')}${imageExtension(ref, `pairs[${index}].reference`)}`,
      renderName: `render-${String(index + 1).padStart(2, '0')}${imageExtension(render, `pairs[${index}].render`)}`,
    })
  }
  const plan = planCriticPairOrder(sources.length, controlSelection.controlCount)
  const controlSources = new Map()
  for (const slot of plan) {
    if (slot.kind !== 'control') continue
    const sourceFile = sources[slot.sourceRealIndex].referenceSource
    if (!controlSources.has(sourceFile)) {
      const bytes = await readFile(sourceFile)
      controlSources.set(sourceFile, { sourceFile, sourceSha256: sha256Bytes(bytes), sourceBytes: bytes.byteLength })
    }
  }
  // Read (and validate) the provenance store before creating packet files so a corrupt store cannot leave an orphan packet.
  await readCriticProvenance(projectDir)
  const reviewsDir = projectPaths(projectDir).reviewsDir
  await mkdir(reviewsDir, { recursive: true })
  let number = await nextCriticNumber(reviewsDir)
  let packetId = ''
  let packetDir = ''
  for (;;) {
    packetId = criticPacketName(number)
    packetDir = path.join(reviewsDir, packetId)
    try { await mkdir(packetDir); break } catch (error) {
      if (error && error.code === 'EEXIST') { number += 1; continue }
      throw error
    }
  }
  const packetPairs = []
  const preparedPairs = []
  const provenancePairs = []
  const realPositions = new Map()
  plan.forEach((slot, planIndex) => {
    if (slot.kind === 'real') realPositions.set(slot.realIndex, planIndex + 1)
  })
  for (let planIndex = 0; planIndex < plan.length; planIndex += 1) {
    const slot = plan[planIndex]
    const position = planIndex + 1
    const referenceBase = `reference-${String(position).padStart(2, '0')}`
    const renderBase = `render-${String(position).padStart(2, '0')}`
    if (slot.kind === 'real') {
      const source = sources[slot.realIndex]
      const referenceName = referenceBase + imageExtension(source.referenceSource, `pairs[${slot.realIndex}].reference`)
      const renderName = renderBase + imageExtension(source.renderSource, `pairs[${slot.realIndex}].render`)
      await copyFile(source.referenceSource, path.join(packetDir, referenceName))
      await copyFile(source.renderSource, path.join(packetDir, renderName))
      packetPairs.push({ index: position, reference: referenceName, render: renderName })
      preparedPairs.push({
        index: position,
        label: source.label,
        reference: referenceName,
        render: renderName,
        referenceSource: source.referenceSource,
        renderSource: source.renderSource,
      })
      provenancePairs.push({ index: position, reference: referenceName, render: renderName, kind: 'real' })
    } else {
      const source = sources[slot.sourceRealIndex]
      const info = controlSources.get(source.referenceSource)
      const extension = imageExtension(source.referenceSource, `pairs[${slot.sourceRealIndex}].reference`)
      const referenceName = referenceBase + extension
      const renderName = renderBase + extension
      await copyFile(info.sourceFile, path.join(packetDir, referenceName))
      await copyFile(info.sourceFile, path.join(packetDir, renderName))
      packetPairs.push({ index: position, reference: referenceName, render: renderName })
      preparedPairs.push({
        index: position,
        label: `Pair ${position}`,
        reference: referenceName,
        render: renderName,
        referenceSource: info.sourceFile,
        renderSource: info.sourceFile,
      })
      provenancePairs.push({
        index: position,
        reference: referenceName,
        render: renderName,
        kind: 'control',
        sourcePairIndex: realPositions.get(slot.sourceRealIndex),
        sourceFile: info.sourceFile,
        sourceSha256: info.sourceSha256,
        sourceBytes: info.sourceBytes,
      })
    }
  }
  const briefPath = path.join(packetDir, 'brief.md')
  await writeTextFile(briefPath, buildCriticBrief(packetId, packetPairs))
  const fileNames = ['brief.md', ...packetPairs.flatMap((pair) => [pair.reference, pair.render])]
  const files = []
  for (const name of fileNames) files.push(await hashPacketFile(packetDir, name))
  const createdAt = nowIso()
  const manifest = {
    schemaVersion: CRITIC_SCHEMA_VERSION,
    packetId,
    createdAt,
    rubricVersion: CRITIC_RUBRIC_VERSION,
    brief: 'brief.md',
    pairs: packetPairs,
    files,
    note: 'Self-contained blind-review packet: pair image copies and brief.md only.',
  }
  const manifestPath = path.join(packetDir, 'manifest.json')
  await writeJsonFile(manifestPath, manifest)
  const manifestSha256 = sha256Bytes(await readFile(manifestPath))
  const controlRecords = provenancePairs
    .filter((pair) => pair.kind === 'control')
    .map((pair) => ({
      index: pair.index,
      reference: pair.reference,
      render: pair.render,
      sourcePairIndex: pair.sourcePairIndex,
      sourceFile: pair.sourceFile,
      sourceSha256: pair.sourceSha256,
      sourceBytes: pair.sourceBytes,
    }))
  const provenanceRecord = {
    schemaVersion: CRITIC_PROVENANCE_SCHEMA_VERSION,
    packetId,
    createdAt,
    realPairCount: sources.length,
    controlCount: controlSelection.controlCount,
    totalPairCount: provenancePairs.length,
    manifestSha256,
    manifestCreatedAt: manifest.createdAt,
    controlsRequested: controlSelection.requested,
    controlsDefaulted: controlSelection.defaulted,
    warnings: [...controlSelection.warnings],
    ...(binding !== undefined ? { binding } : {}),
    pairs: provenancePairs,
    controls: controlRecords,
  }
  const provenancePath = criticProvenancePath(projectDir)
  await withProvenanceWriteLock(async () => {
    const existing = await readCriticProvenance(projectDir)
    const store = existing || { schemaVersion: CRITIC_PROVENANCE_SCHEMA_VERSION, updatedAt: nowIso(), packets: {} }
    store.packets[packetId] = provenanceRecord
    const sortedPackets = {}
    for (const key of Object.keys(store.packets).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) sortedPackets[key] = store.packets[key]
    store.packets = sortedPackets
    store.updatedAt = nowIso()
    await writeJsonFile(provenancePath, store)
  })
  return {
    packetId,
    packetDir,
    manifestPath,
    briefPath,
    manifest,
    pairs: preparedPairs,
    warnings: [...controlSelection.warnings],
    realPairCount: sources.length,
    controlCount: controlSelection.controlCount,
    provenancePath,
    provenance: provenanceRecord,
  }
}

/**
 * Check that a packet directory still contains exactly the manifest files with matching sizes and sha256.
 * Any added, removed or edited file is reported (the packet is treated as immutable input).
 *
 * @param {string} packetDir packet directory
 * @param {object} manifest parsed manifest.json
 * @returns {Promise<{ok: boolean, errors: string[], files: string[]}>}
 */
export async function verifyCriticPacketIntegrity(packetDir, manifest) {
  const errors = []
  const files = Array.isArray(manifest?.files) ? manifest.files : []
  const expected = new Map()
  for (const file of files) {
    if (!isRecord(file) || typeof file.path !== 'string' || path.basename(file.path) !== file.path || file.path === 'manifest.json') {
      errors.push('manifest.files contains an invalid path entry')
      continue
    }
    if (expected.has(file.path)) errors.push(`manifest.files lists "${file.path}" more than once`)
    expected.set(file.path, file)
  }
  if (manifest?.brief !== 'brief.md' || !expected.has('brief.md')) errors.push('manifest must list brief.md in files')
  for (const pair of Array.isArray(manifest?.pairs) ? manifest.pairs : []) {
    for (const field of ['reference', 'render']) {
      if (!isRecord(pair) || typeof pair[field] !== 'string' || !expected.has(pair[field])) errors.push(`manifest.pairs must reference a listed ${field} file`)
    }
  }
  let entries = []
  try { entries = await readdir(packetDir, { withFileTypes: true }) } catch (error) {
    errors.push('cannot read packet directory: ' + (error instanceof Error ? error.message : String(error)))
  }
  const allowed = new Set(['manifest.json', ...expected.keys()])
  for (const entry of entries) {
    if (!entry.isFile()) { errors.push(`unexpected non-file entry "${entry.name}" in critic packet`); continue }
    if (!allowed.has(entry.name)) errors.push(`unexpected file "${entry.name}" in critic packet`)
  }
  for (const [name, recorded] of expected) {
    let bytes
    try { bytes = await readFile(path.join(packetDir, name)) } catch { errors.push(`missing packet file "${name}"`); continue }
    if (Number.isInteger(recorded.bytes) && bytes.byteLength !== recorded.bytes) errors.push(`size mismatch for "${name}" (expected ${recorded.bytes}, got ${bytes.byteLength})`)
    const digest = createHash('sha256').update(bytes).digest('hex')
    if (recorded.sha256 !== digest) errors.push(`sha256 mismatch for "${name}"`)
  }
  return { ok: errors.length === 0, errors, files: [...expected.keys()] }
}

/**
 * Check that a provenance record describes exactly this packet manifest (same manifest digest,
 * same pair positions/files, consistent real/control counts and identifiable control sources).
 * Returns null when usable, otherwise a human-readable problem string.
 */
function provenanceProblem(record, manifest, packetId, manifestSha256) {
  if (!isRecord(record)) return 'provenance record must be a JSON object'
  if (record.schemaVersion !== CRITIC_PROVENANCE_SCHEMA_VERSION) return `provenance.schemaVersion must be ${CRITIC_PROVENANCE_SCHEMA_VERSION}`
  if (record.packetId !== packetId) return `provenance.packetId must be "${packetId}"`
  if (typeof record.createdAt !== 'string' || record.createdAt.length === 0) return 'provenance.createdAt must be a non-empty timestamp string'
  if (record.manifestSha256 !== manifestSha256) return 'provenance.manifestSha256 does not match the packet manifest sha256'
  const manifestPairs = Array.isArray(manifest?.pairs) ? manifest.pairs : []
  if (!Array.isArray(record.pairs)) return 'provenance.pairs must be an array'
  if (record.pairs.length !== manifestPairs.length) return `provenance.pairs lists ${record.pairs.length} pair(s) but the manifest has ${manifestPairs.length}`
  if (!Number.isInteger(record.realPairCount) || record.realPairCount < 1) return 'provenance.realPairCount must be a positive integer'
  if (!Number.isInteger(record.controlCount) || record.controlCount < 0 || record.controlCount > MAX_CRITIC_CONTROLS) return `provenance.controlCount must be an integer between 0 and ${MAX_CRITIC_CONTROLS}`
  if (record.totalPairCount !== record.pairs.length) return 'provenance.totalPairCount must match the number of listed pairs'
  if (record.realPairCount + record.controlCount !== record.pairs.length) return 'provenance real/control counts must add up to the listed pairs'
  const controlIndexes = new Set()
  const fileOwners = new Map()
  for (let index = 0; index < record.pairs.length; index += 1) {
    const pair = record.pairs[index]
    const manifestPair = manifestPairs[index]
    if (!isRecord(pair)) return `provenance.pairs[${index}] must be an object`
    if (!isRecord(manifestPair)) return `manifest.pairs[${index}] must be an object`
    if (pair.index !== index + 1) return `provenance.pairs[${index}].index must be ${index + 1}`
    if (pair.reference !== manifestPair.reference || pair.render !== manifestPair.render) return `provenance.pairs[${index}] does not match the manifest pair files`
    if (pair.kind !== 'real' && pair.kind !== 'control') return `provenance.pairs[${index}].kind must be "real" or "control"`
    for (const field of ['reference', 'render']) {
      const file = pair[field]
      if (typeof file !== 'string') return `provenance.pairs[${index}].${field} must be a file name`
      if (fileOwners.has(file)) return `provenance control mapping is ambiguous: "${file}" belongs to more than one pair`
      fileOwners.set(file, pair)
    }
    if (pair.kind === 'control') {
      controlIndexes.add(index + 1)
      if (!Number.isInteger(pair.sourcePairIndex) || pair.sourcePairIndex < 1 || pair.sourcePairIndex > manifestPairs.length) return `provenance.pairs[${index}].sourcePairIndex is invalid`
      if (typeof pair.sourceFile !== 'string' || pair.sourceFile.length === 0) return `provenance.pairs[${index}].sourceFile must be a non-empty path`
      if (typeof pair.sourceSha256 !== 'string' || !SHA256_HEX.test(pair.sourceSha256)) return `provenance.pairs[${index}].sourceSha256 must be a sha256 hex digest`
    }
  }
  const listedRealCount = record.pairs.filter((pair) => pair.kind === 'real').length
  if (record.realPairCount !== listedRealCount) return `provenance.realPairCount does not match the ${listedRealCount} real pair(s) listed`
  if (record.controlCount !== controlIndexes.size) return `provenance.controlCount does not match the ${controlIndexes.size} control pair(s) listed`
  for (const index of controlIndexes) {
    const controlPair = record.pairs[index - 1]
    const sourcePair = record.pairs[controlPair.sourcePairIndex - 1]
    if (!isRecord(sourcePair) || sourcePair.kind !== 'real') return `provenance control pair ${index} must reference a real source pair`
  }
  if (record.controls !== undefined) {
    const expected = record.pairs.filter((pair) => pair.kind === 'control')
    if (!Array.isArray(record.controls) || record.controls.length !== expected.length) return 'provenance.controls must list exactly the control pairs'
    for (let index = 0; index < expected.length; index += 1) {
      const actual = record.controls[index]
      const want = expected[index]
      if (!isRecord(actual) || actual.index !== want.index || actual.reference !== want.reference || actual.render !== want.render || actual.sourcePairIndex !== want.sourcePairIndex || actual.sourceFile !== want.sourceFile || actual.sourceSha256 !== want.sourceSha256) {
        return `provenance.controls[${index}] does not match control pair ${want.index}`
      }
    }
  }
  return null
}

/**
 * Compare a verdict against the packet's hidden control pairs. P0/P1 defects citing a control
 * pair's image are false positives and make health unhealthy; P2/P3 citations stay minor warnings.
 * Missing/corrupt/mismatched provenance yields invalid; a packet without control pairs is not-tested.
 */
async function evaluateCriticHealth(projectDir, packetId, manifest, manifestSha256, defects) {
  const provenancePath = criticProvenancePath(projectDir)
  const base = {
    status: 'invalid',
    ok: false,
    controlCount: 0,
    realPairCount: 0,
    checkedDefects: Array.isArray(defects) ? defects.length : 0,
    flaggedControls: [],
    minorFlags: [],
    warnings: [],
    errors: [],
    manifestSha256,
    provenancePath,
    provenanceFound: false,
  }
  let store
  try {
    store = await readCriticProvenance(projectDir)
  } catch (error) {
    return { ...base, errors: [`Critic provenance is unreadable or malformed: ${error instanceof Error ? error.message : String(error)}`] }
  }
  if (!store) return { ...base, errors: [`Critic provenance not found at ${provenancePath}`] }
  const record = store.packets[packetId]
  if (!isRecord(record)) return { ...base, provenanceFound: true, errors: [`Critic provenance has no record for ${packetId}`] }
  const problem = provenanceProblem(record, manifest, packetId, manifestSha256)
  if (problem) return { ...base, provenanceFound: true, errors: [`Critic provenance is invalid for ${packetId}: ${problem}`] }
  const controlPairs = record.pairs.filter((pair) => pair.kind === 'control')
  if (controlPairs.length === 0) {
    return {
      ...base,
      status: 'not-tested',
      ok: false,
      controlCount: 0,
      realPairCount: record.realPairCount,
      provenanceFound: true,
      warnings: ['No control pairs were prepared for this packet; control-pair false-positive checking was not tested (health.ok=false). At least one control pair is required by the reviewer contract.'],
    }
  }
  const controlByFile = new Map()
  for (const pair of controlPairs) {
    controlByFile.set(pair.reference, pair)
    controlByFile.set(pair.render, pair)
  }
  const severeByControl = new Map()
  const minorByControl = new Map()
  for (const defect of Array.isArray(defects) ? defects : []) {
    if (!isRecord(defect)) continue
    const evidence = (Array.isArray(defect.evidence) ? defect.evidence : [defect.evidence]).filter((file) => typeof file === 'string')
    const bucket = SEVERE_PRIORITIES.has(defect.priority) ? severeByControl : minorByControl
    const touched = new Set()
    for (const file of evidence) {
      const control = controlByFile.get(file)
      if (!control || touched.has(control.index)) continue
      touched.add(control.index)
      const list = bucket.get(control.index) || []
      list.push({ id: defect.id, priority: defect.priority, evidence: [...evidence] })
      bucket.set(control.index, list)
    }
  }
  const toEntries = (bucket) => controlPairs
    .filter((pair) => bucket.has(pair.index))
    .map((pair) => {
      const hits = bucket.get(pair.index)
      const priorities = CRITIC_PRIORITIES.filter((priority) => hits.some((defect) => defect.priority === priority))
      return { index: pair.index, reference: pair.reference, render: pair.render, priorities, defects: hits }
    })
  const flaggedControls = toEntries(severeByControl)
  const minorFlags = toEntries(minorByControl)
  const describeHits = (entry) => entry.defects.map((defect) => `${defect.priority}${defect.id ? ` ${defect.id}` : ''}`).join(', ')
  const warnings = minorFlags.map((entry) => `Control pair ${entry.index} (${entry.reference} / ${entry.render}) was cited by minor defect(s) ${describeHits(entry)}; recorded as minor and does not affect health.ok.`)
  const errors = flaggedControls.map((entry) => `Control pair ${entry.index} (${entry.reference} / ${entry.render}) was falsely reported by P0/P1 defect(s) ${describeHits(entry)}; its reference and render are identical copies.`)
  const unhealthy = flaggedControls.length > 0
  return {
    ...base,
    status: unhealthy ? 'unhealthy' : 'healthy',
    ok: !unhealthy,
    controlCount: controlPairs.length,
    realPairCount: record.realPairCount,
    flaggedControls,
    minorFlags,
    warnings,
    errors,
    provenanceFound: true,
  }
}

/**
 * Validate a critic verdict against a packet manifest. Enforces P0-P3 priorities, non-empty
 * observations, evidence file names that exist inside the packet, no unknown fields and no
 * builder-side references in the text (plan, build script, ledger, prior-iteration talk).
 *
 * @param {object} verdict critic verdict supplied by the independent reviewer
 * @param {object} manifest parsed packet manifest
 * @returns {{ok: boolean, errors: string[], verdict?: object}}
 */
export function validateCriticVerdict(verdict, manifest) {
  const errors = []
  if (!isRecord(verdict)) return { ok: false, errors: ['verdict must be a JSON object'] }
  for (const key of Object.keys(verdict)) {
    if (!VERDICT_KEYS.includes(key)) errors.push(`verdict.${key} is not allowed; allowed fields: ${VERDICT_KEYS.join(', ')}`)
  }
  if (verdict.packetId !== undefined) {
    if (typeof verdict.packetId !== 'string' || verdict.packetId !== manifest.packetId) errors.push(`verdict.packetId must be "${manifest.packetId}"`)
  }
  let reviewer = 'independent-critic'
  if (verdict.reviewer !== undefined) {
    if (typeof verdict.reviewer !== 'string' || verdict.reviewer.trim().length === 0 || verdict.reviewer.trim().length > 80) errors.push('verdict.reviewer must be a non-empty string of at most 80 characters')
    else reviewer = verdict.reviewer.trim()
  }
  let independent
  if (verdict.independent !== undefined) {
    if (typeof verdict.independent !== 'boolean') errors.push('verdict.independent must be a boolean when present')
    else independent = verdict.independent
  }
  let reviewSession
  if (verdict.reviewSession !== undefined) {
    if (typeof verdict.reviewSession !== 'string' || verdict.reviewSession.trim().length === 0) errors.push('verdict.reviewSession must be a non-empty string when present')
    else reviewSession = verdict.reviewSession.trim()
  }
  let summary
  if (verdict.summary !== undefined) {
    if (typeof verdict.summary !== 'string' || verdict.summary.length > 500) errors.push('verdict.summary must be a string of at most 500 characters')
    else if (verdict.summary.trim()) {
      summary = verdict.summary.trim()
      const leak = builderReferenceIn(summary)
      if (leak) errors.push(`verdict.summary cites builder-side material ("${leak}"); a blind critic may only cite this packet's images and rubric`)
    }
  }
  const allowedEvidence = new Set((Array.isArray(manifest.files) ? manifest.files : []).map((file) => file.path).filter((value) => typeof value === 'string'))
  const evidenceList = [...allowedEvidence].join(', ') || 'none'
  if (!Array.isArray(verdict.defects)) {
    errors.push('verdict.defects must be an array (use [] for a clean packet)')
    return { ok: false, errors }
  }
  const normalized = []
  verdict.defects.forEach((defect, index) => {
    const where = `defects[${index}]`
    if (!isRecord(defect)) { errors.push(`${where} must be an object`); return }
    for (const key of Object.keys(defect)) {
      if (!DEFECT_KEYS.includes(key)) errors.push(`${where}.${key} is not allowed; allowed fields: ${DEFECT_KEYS.join(', ')}`)
    }
    if (defect.priority === undefined || !CRITIC_PRIORITIES.includes(defect.priority)) errors.push(`${where}.priority must be one of: ${CRITIC_PRIORITIES.join(', ')}`)
    if (typeof defect.observation !== 'string' || defect.observation.trim().length === 0) errors.push(`${where}.observation must be a non-empty string`)
    else if (defect.observation.length > 1000) errors.push(`${where}.observation must be at most 1000 characters`)
    else {
      const leak = builderReferenceIn(defect.observation)
      if (leak) errors.push(`${where}.observation cites builder-side material ("${leak}"); a blind critic may only cite this packet's images and rubric`)
    }
    if (defect.area !== undefined && (typeof defect.area !== 'string' || defect.area.trim().length === 0)) errors.push(`${where}.area must be a non-empty string when present`)
    if (defect.id !== undefined && (typeof defect.id !== 'string' || defect.id.trim().length === 0)) errors.push(`${where}.id must be a non-empty string when present`)
    const evidenceRaw = typeof defect.evidence === 'string' ? [defect.evidence] : defect.evidence
    let evidence = []
    if (!Array.isArray(evidenceRaw) || evidenceRaw.length === 0) {
      errors.push(`${where}.evidence must be a non-empty string or an array of non-empty file names from this packet`)
    } else {
      evidenceRaw.forEach((item, evidenceIndex) => {
        const evidenceWhere = `${where}.evidence[${evidenceIndex}]`
        if (typeof item !== 'string' || item.trim().length === 0) { errors.push(`${evidenceWhere} must be a non-empty file name`) ; return }
        const value = item.trim()
        if (!allowedEvidence.has(value)) errors.push(`${evidenceWhere} must name a file inside ${manifest.packetId} (${evidenceList}); got ${JSON.stringify(value)}`)
        else evidence.push(value)
      })
    }
    normalized.push({
      id: typeof defect.id === 'string' && defect.id.trim() ? defect.id.trim() : `D-${String(index + 1).padStart(2, '0')}`,
      priority: defect.priority,
      observation: typeof defect.observation === 'string' ? defect.observation.trim() : '',
      ...(typeof defect.area === 'string' && defect.area.trim() ? { area: defect.area.trim() } : {}),
      evidence,
    })
  })
  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    errors: [],
    verdict: {
      packetId: manifest.packetId,
      reviewer,
      ...(independent !== undefined ? { independent } : {}),
      ...(reviewSession ? { reviewSession } : {}),
      ...(summary ? { summary } : {}),
      defects: normalized,
    },
  }
}

/** Read the critic verdict store (reviews/critic-verdicts.json), or null when none exists. */
export async function readCriticVerdicts(projectDir) {
  const raw = await readJsonFile(criticVerdictsPath(projectDir))
  if (raw === null) return null
  if (!isRecord(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.entries)) {
    throw new Error('reviews/critic-verdicts.json is not a schemaVersion 1 critic verdict store')
  }
  return raw
}

/**
 * Validate a verdict for an existing packet, verify the packet hashes and store the verdict.
 * Re-recording the same packet replaces its entry; the packet itself is never modified.
 * The stored entry includes criticHealth computed from the external provenance record and the
 * verdict evidence, plus any optional binding and independence declarations supplied by the caller.
 *
 * @param {string} projectDir absolute project directory
 * @param {string} packetId packet id such as critic-01
 * @param {object} verdict critic verdict object
 * @param {{binding?: object}} options optional opaque contract binding
 * @returns {Promise<object>} stored entry, verdict path, priority counts and health
 */
export async function recordCriticVerdict(projectDir, packetId, verdict, options = {}) {
  const id = normalizePacketId(packetId)
  const opts = isRecord(options) ? options : {}
  const packetDir = path.join(projectPaths(projectDir).reviewsDir, id)
  const manifestPath = path.join(packetDir, 'manifest.json')
  const manifest = await readJsonFile(manifestPath)
  if (manifest === null) throw new Error(`Critic packet ${id} not found: ${manifestPath}. Call blender_anything_review action=critic_prepare first.`)
  const problem = manifestProblem(manifest, id)
  if (problem) throw new Error(`Critic packet ${id} manifest is invalid: ${problem}`)
  const integrity = await verifyCriticPacketIntegrity(packetDir, manifest)
  if (!integrity.ok) throw new Error(`Critic packet ${id} is not intact: ${integrity.errors.join('; ')}`)
  const validation = validateCriticVerdict(verdict, manifest)
  if (!validation.ok) throw new Error('Critic verdict validation failed:\n- ' + validation.errors.join('\n- '))
  const binding = cloneBinding(opts.binding)
  const manifestSha256 = sha256Bytes(await readFile(manifestPath))
  const health = await evaluateCriticHealth(projectDir, id, manifest, manifestSha256, validation.verdict.defects)
  const verdictPath = criticVerdictsPath(projectDir)
  const stored = await readCriticVerdicts(projectDir) || { schemaVersion: 1, updatedAt: nowIso(), entries: [] }
  const entry = {
    packetId: id,
    at: nowIso(),
    reviewer: validation.verdict.reviewer,
    ...(validation.verdict.independent !== undefined ? { independent: validation.verdict.independent } : {}),
    ...(validation.verdict.reviewSession ? { reviewSession: validation.verdict.reviewSession } : {}),
    ...(validation.verdict.summary ? { summary: validation.verdict.summary } : {}),
    defects: validation.verdict.defects,
    counts: countCriticDefects(validation.verdict.defects),
    manifestSha256,
    health,
    ...(binding !== undefined ? { binding } : {}),
  }
  const index = stored.entries.findIndex((item) => isRecord(item) && item.packetId === id)
  const replaced = index >= 0
  if (replaced) stored.entries[index] = entry
  else stored.entries.push(entry)
  stored.entries.sort((a, b) => String(a.packetId).localeCompare(String(b.packetId), 'en', { numeric: true }))
  stored.updatedAt = nowIso()
  await writeJsonFile(verdictPath, stored)
  return { packetId: id, packetDir, verdictPath, entry, replaced, counts: entry.counts, health, provenancePath: health.provenancePath }
}

/** List critic packets with manifest summary and whether a verdict is recorded. */
export async function listCriticPackets(projectDir) {
  const reviewsDir = projectPaths(projectDir).reviewsDir
  if (!existsSync(reviewsDir)) return []
  let entries = []
  try { entries = await readdir(reviewsDir, { withFileTypes: true }) } catch { entries = [] }
  const verdicts = await readCriticVerdicts(projectDir).catch(() => null)
  const verdictMap = new Map((verdicts?.entries || []).filter(isRecord).map((entry) => [entry.packetId, entry]))
  const provenance = await readCriticProvenance(projectDir).catch(() => null)
  const packets = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^critic-\d+$/.test(entry.name)) continue
    const packetDir = path.join(reviewsDir, entry.name)
    const manifestPath = path.join(packetDir, 'manifest.json')
    const manifest = await readJsonFile(manifestPath).catch(() => null)
    const valid = isRecord(manifest) && manifest.schemaVersion === 1 && Array.isArray(manifest.pairs) && manifest.packetId === entry.name
    const provenanceRecord = isRecord(provenance?.packets?.[entry.name]) ? provenance.packets[entry.name] : null
    const verdictEntry = verdictMap.get(entry.name) || null
    packets.push({
      packetId: entry.name,
      packetDir,
      manifestPath,
      createdAt: valid && typeof manifest.createdAt === 'string' ? manifest.createdAt : null,
      pairCount: valid ? manifest.pairs.length : null,
      realPairCount: provenanceRecord && Number.isInteger(provenanceRecord.realPairCount) ? provenanceRecord.realPairCount : null,
      controlCount: provenanceRecord && Number.isInteger(provenanceRecord.controlCount) ? provenanceRecord.controlCount : null,
      hasVerdict: verdictMap.has(entry.name),
      verdict: verdictEntry,
      health: verdictEntry?.health ?? null,
      ...(valid ? {} : { error: 'manifest.json is missing or invalid' }),
    })
  }
  packets.sort((a, b) => a.packetId.localeCompare(b.packetId, 'en', { numeric: true }))
  return packets
}

/** Compact critic state for status output, or null when no packets exist. */
export async function criticSummary(projectDir) {
  try {
    const packets = await listCriticPackets(projectDir)
    if (packets.length === 0) return null
    const withVerdict = packets.filter((packet) => packet.hasVerdict && packet.verdict)
    const latestVerdict = withVerdict.length ? withVerdict[withVerdict.length - 1].verdict : null
    const healthByPacket = {}
    for (const packet of packets) {
      healthByPacket[packet.packetId] = {
        packetId: packet.packetId,
        realPairCount: packet.realPairCount,
        controlCount: packet.controlCount,
        status: packet.health?.status ?? 'not-recorded',
        ok: packet.health?.ok ?? null,
        flaggedControlCount: packet.health?.flaggedControls?.length ?? 0,
      }
    }
    const independence = latestVerdict && (latestVerdict.independent !== undefined || latestVerdict.reviewSession)
      ? {
          ...(latestVerdict.independent !== undefined ? { independent: latestVerdict.independent } : {}),
          ...(latestVerdict.reviewSession ? { reviewSession: latestVerdict.reviewSession } : {}),
        }
      : null
    return {
      packets: packets.length,
      verdicts: withVerdict.length,
      latestPacketId: packets[packets.length - 1].packetId,
      latestVerdict: latestVerdict ? {
        packetId: latestVerdict.packetId,
        at: latestVerdict.at,
        reviewer: latestVerdict.reviewer,
        counts: latestVerdict.counts,
        summary: latestVerdict.summary || null,
        health: latestVerdict.health ?? null,
        ...(latestVerdict.independent !== undefined ? { independent: latestVerdict.independent } : {}),
        ...(latestVerdict.reviewSession ? { reviewSession: latestVerdict.reviewSession } : {}),
        ...(independence ? { independence } : {}),
      } : null,
      healthByPacket,
      note: 'Independent critic packets and verdicts are visual-review records, not gates or a numeric quality score. Control-pair health is recorded per verdict; health.ok=false when no control pair was tested or a P0/P1 defect cites a control-pair image.',
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/** review action=critic_prepare: create a blind packet from reference/render pairs. */
export async function criticPrepareAction(options) {
  const { rawProjectDir, pairs, config, controls, binding } = options || {}
  const projectDir = await ensureProjectDir(rawProjectDir)
  const prepared = await prepareCriticPacket(projectDir, { pairs, config, controls, binding })
  const warnings = prepared.warnings || []
  const warningText = warnings.length > 0 ? ` ${warnings.join(' ')}` : ''
  return {
    ok: true,
    action: 'critic_prepare',
    projectDir,
    packetId: prepared.packetId,
    packetDir: prepared.packetDir,
    manifestPath: prepared.manifestPath,
    briefPath: prepared.briefPath,
    pairs: prepared.pairs,
    files: prepared.manifest.files.map((file) => file.path),
    manifest: prepared.manifest,
    provenancePath: prepared.provenancePath,
    realPairCount: prepared.realPairCount,
    controlCount: prepared.controlCount,
    warnings,
    summary: `Prepared blind critic packet ${prepared.packetId} with ${prepared.pairs.length} pair(s) at ${prepared.packetDir}. It contains only copied reference/render images, brief.md (rubric) and manifest.json with sha256 hashes.${warningText}`,
    nextSteps: [
      `Give an independent reviewer only the folder ${prepared.packetDir}; it should read brief.md and the listed images and return the verdict JSON described there.`,
      `Call blender_anything_review action=critic_record with {packet: "${prepared.packetId}", verdict: {...}}.`,
    ],
    note: 'Blind packet: no plan, build narrative, ledger, pair labels, source paths or iteration data are copied into it. The packet is hashed and must not be modified; prepare another packet for a new round. Control-pair mapping stays outside the packet in reviews/critic-provenance.json and is never shown to the reviewer.',
  }
}

/** review action=critic_record: validate and store a blind critic verdict for an existing packet. */
export async function criticRecordAction(options) {
  const { rawProjectDir, packet, packetId, verdict, binding } = options || {}
  const projectDir = await ensureProjectDir(rawProjectDir)
  const recorded = await recordCriticVerdict(projectDir, packet || packetId, verdict, { binding })
  const counts = recorded.counts
  const health = recorded.health
  const healthText = `Control-pair health: ${health.status} (ok=${health.ok}; ${health.controlCount} control pair(s), ${health.flaggedControls.length} flagged by P0/P1).`
  return {
    ok: true,
    action: 'critic_record',
    projectDir,
    packetId: recorded.packetId,
    packetDir: recorded.packetDir,
    verdictPath: recorded.verdictPath,
    entry: recorded.entry,
    defects: recorded.entry.defects,
    replaced: recorded.replaced,
    counts,
    health,
    provenancePath: recorded.provenancePath,
    summary: `Recorded independent critic verdict for ${recorded.packetId}: ${counts.total} defect(s) (P0 ${counts.byPriority.P0}, P1 ${counts.byPriority.P1}, P2 ${counts.byPriority.P2}, P3 ${counts.byPriority.P3}). ${healthText} This is a visual review record, not a gate or score.`,
    nextSteps: ['Address the highest-priority critic defects in build.py, then build and compare again; prepare a new critic packet for the next round.'],
    note: 'Critic verdicts are independent visual-review records only: they do not close acceptance gates and are not a numeric quality score.',
  }
}
