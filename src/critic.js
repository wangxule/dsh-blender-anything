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
export const MAX_CRITIC_PAIRS = 6
export const CRITIC_PRIORITIES = Object.freeze(['P0', 'P1', 'P2', 'P3'])

/** P0-P3 defect rubric shown to the blind critic. */
export const CRITIC_RUBRIC = Object.freeze([
  { priority: 'P0', meaning: 'Blocking / wrong object', detail: 'Missing significant volume, wrong part count, object floating or intersecting badly, or wrong overall proportions that change the object identity.' },
  { priority: 'P1', meaning: 'Major shape/pose', detail: 'Wrong placement, orientation or connection of a major part; main silhouette or a feature that dominates the read.' },
  { priority: 'P2', meaning: 'Readable surface/detail', detail: 'Clearly wrong colour or material, or a missing visible detail (vent, seam, handle, legs).' },
  { priority: 'P3', meaning: 'Polish', detail: 'Small bevels, subtle roughness, surface micro-detail, lighting.' },
])

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff']
const VERDICT_KEYS = ['packetId', 'reviewer', 'summary', 'defects']
const DEFECT_KEYS = ['id', 'priority', 'observation', 'evidence', 'area']
const BUILDERS_REFERENCE_PATTERNS = [
  /\bbuild\.py\b/i,
  /\bplan\.json\b/i,
  /\bplan\.md\b/i,
  /\bproject\.json\b/i,
  /\biterations\.json\b/i,
  /\bcritic-verdicts\.json\b/i,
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
 *
 * @param {string} projectDir absolute project directory
 * @param {{pairs: Array<{reference: string, render: string, label?: string}>, config?: object}} options
 * @returns {Promise<object>} packet id, directory, manifest and source mapping
 */
export async function prepareCriticPacket(projectDir, options = {}) {
  const { pairs, config = {} } = options
  if (!Array.isArray(pairs) || pairs.length === 0) throw new Error('critic_prepare needs pairs: a non-empty array of {reference, render, label?} objects')
  if (pairs.length > MAX_CRITIC_PAIRS) throw new Error(`A critic packet accepts at most ${MAX_CRITIC_PAIRS} pairs. Split the review into multiple packets.`)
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
  for (const source of sources) {
    await copyFile(source.referenceSource, path.join(packetDir, source.referenceName))
    await copyFile(source.renderSource, path.join(packetDir, source.renderName))
    packetPairs.push({ index: source.index, reference: source.referenceName, render: source.renderName })
  }
  const briefPath = path.join(packetDir, 'brief.md')
  await writeTextFile(briefPath, buildCriticBrief(packetId, packetPairs))
  const fileNames = ['brief.md', ...packetPairs.flatMap((pair) => [pair.reference, pair.render])]
  const files = []
  for (const name of fileNames) files.push(await hashPacketFile(packetDir, name))
  const manifest = {
    schemaVersion: CRITIC_SCHEMA_VERSION,
    packetId,
    createdAt: nowIso(),
    rubricVersion: CRITIC_RUBRIC_VERSION,
    brief: 'brief.md',
    pairs: packetPairs,
    files,
    note: 'Self-contained blind-review packet: pair image copies and brief.md only.',
  }
  const manifestPath = path.join(packetDir, 'manifest.json')
  await writeJsonFile(manifestPath, manifest)
  return {
    packetId,
    packetDir,
    manifestPath,
    briefPath,
    manifest,
    pairs: sources.map((source) => ({
      index: source.index,
      label: source.label,
      reference: packetPairs[source.index - 1].reference,
      render: packetPairs[source.index - 1].render,
      referenceSource: source.referenceSource,
      renderSource: source.renderSource,
    })),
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
 *
 * @param {string} projectDir absolute project directory
 * @param {string} packetId packet id such as critic-01
 * @param {object} verdict critic verdict object
 * @returns {Promise<object>} stored entry, verdict path and priority counts
 */
export async function recordCriticVerdict(projectDir, packetId, verdict) {
  const id = normalizePacketId(packetId)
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
  const verdictPath = criticVerdictsPath(projectDir)
  const stored = await readCriticVerdicts(projectDir) || { schemaVersion: 1, updatedAt: nowIso(), entries: [] }
  const manifestSha256 = createHash('sha256').update(await readFile(manifestPath)).digest('hex')
  const entry = {
    packetId: id,
    at: nowIso(),
    reviewer: validation.verdict.reviewer,
    ...(validation.verdict.summary ? { summary: validation.verdict.summary } : {}),
    defects: validation.verdict.defects,
    counts: countCriticDefects(validation.verdict.defects),
    manifestSha256,
  }
  const index = stored.entries.findIndex((item) => isRecord(item) && item.packetId === id)
  const replaced = index >= 0
  if (replaced) stored.entries[index] = entry
  else stored.entries.push(entry)
  stored.entries.sort((a, b) => String(a.packetId).localeCompare(String(b.packetId), 'en', { numeric: true }))
  stored.updatedAt = nowIso()
  await writeJsonFile(verdictPath, stored)
  return { packetId: id, packetDir, verdictPath, entry, replaced, counts: entry.counts }
}

/** List critic packets with manifest summary and whether a verdict is recorded. */
export async function listCriticPackets(projectDir) {
  const reviewsDir = projectPaths(projectDir).reviewsDir
  if (!existsSync(reviewsDir)) return []
  let entries = []
  try { entries = await readdir(reviewsDir, { withFileTypes: true }) } catch { entries = [] }
  const verdicts = await readCriticVerdicts(projectDir).catch(() => null)
  const verdictMap = new Map((verdicts?.entries || []).filter(isRecord).map((entry) => [entry.packetId, entry]))
  const packets = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^critic-\d+$/.test(entry.name)) continue
    const packetDir = path.join(reviewsDir, entry.name)
    const manifestPath = path.join(packetDir, 'manifest.json')
    const manifest = await readJsonFile(manifestPath).catch(() => null)
    const valid = isRecord(manifest) && manifest.schemaVersion === 1 && Array.isArray(manifest.pairs) && manifest.packetId === entry.name
    packets.push({
      packetId: entry.name,
      packetDir,
      manifestPath,
      createdAt: valid && typeof manifest.createdAt === 'string' ? manifest.createdAt : null,
      pairCount: valid ? manifest.pairs.length : null,
      hasVerdict: verdictMap.has(entry.name),
      verdict: verdictMap.get(entry.name) || null,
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
      } : null,
      note: 'Independent critic packets and verdicts are visual-review records, not gates or a numeric quality score.',
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/** review action=critic_prepare: create a blind packet from reference/render pairs. */
export async function criticPrepareAction(options) {
  const { rawProjectDir, pairs, config } = options
  const projectDir = await ensureProjectDir(rawProjectDir)
  const prepared = await prepareCriticPacket(projectDir, { pairs, config })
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
    summary: `Prepared blind critic packet ${prepared.packetId} with ${prepared.pairs.length} pair(s) at ${prepared.packetDir}. It contains only copied reference/render images, brief.md (rubric) and manifest.json with sha256 hashes.`,
    nextSteps: [
      `Give an independent reviewer only the folder ${prepared.packetDir}; it should read brief.md and the listed images and return the verdict JSON described there.`,
      `Call blender_anything_review action=critic_record with {packet: "${prepared.packetId}", verdict: {...}}.`,
    ],
    note: 'Blind packet: no plan, build narrative, ledger, pair labels, source paths or iteration data are copied into it. The packet is hashed and must not be modified; prepare another packet for a new round.',
  }
}

/** review action=critic_record: validate and store a blind critic verdict for an existing packet. */
export async function criticRecordAction(options) {
  const { rawProjectDir, packet, packetId, verdict } = options
  const projectDir = await ensureProjectDir(rawProjectDir)
  const recorded = await recordCriticVerdict(projectDir, packet || packetId, verdict)
  const counts = recorded.counts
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
    summary: `Recorded independent critic verdict for ${recorded.packetId}: ${counts.total} defect(s) (P0 ${counts.byPriority.P0}, P1 ${counts.byPriority.P1}, P2 ${counts.byPriority.P2}, P3 ${counts.byPriority.P3}). This is a visual review record, not a gate or score.`,
    nextSteps: ['Address the highest-priority critic defects in build.py, then build and compare again; prepare a new critic packet for the next round.'],
    note: 'Critic verdicts are independent visual-review records only: they do not close acceptance gates and are not a numeric quality score.',
  }
}
