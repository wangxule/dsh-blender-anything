/** Register bundled skills from skills/manifest.json with the DSH skill registry. */
import { readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import {
  SKILL_CRAFT_NAME,
  SKILL_CRAFT_RANK,
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_MANIFEST_SCHEMA_VERSION,
  SKILL_NAME,
  SKILL_PACK_ENV,
  SKILL_PACK_FULL,
  SKILL_PRECISION_NAME,
  SKILL_PRECISION_RANK,
  SKILL_PRODUCTION_NAME,
  SKILL_PRODUCTION_RANK,
  SKILL_PROVIDER,
  SKILL_RANK,
} from './constants.js'
import { BUNDLED_SKILL_DIR, BUNDLED_SKILL_MANIFEST, BUNDLED_SKILLS_DIR } from './runtime.js'

const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SUPPORTED_SKILL_PACKS = new Set([SKILL_PACK_FULL])
const KNOWN_SKILL_RANKS = new Map([
  [SKILL_NAME, SKILL_RANK],
  [SKILL_PRECISION_NAME, SKILL_PRECISION_RANK],
  [SKILL_CRAFT_NAME, SKILL_CRAFT_RANK],
  [SKILL_PRODUCTION_NAME, SKILL_PRODUCTION_RANK],
])

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

export function parseSkillFrontmatter(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
  if (!match) return { meta: {}, body: raw }
  const meta = {}
  let key = ''
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (kv) {
      key = kv[1]
      let value = kv[2].trim()
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
      meta[key] = value
      continue
    }
    if (key && /^\s+\S/.test(line)) meta[key] = (meta[key] ? meta[key] + ' ' : '') + line.trim()
  }
  return { meta, body: raw.slice(match[0].length) }
}

function isDirectory(candidate) {
  try { return statSync(candidate).isDirectory() } catch { return false }
}

function isFile(candidate) {
  try { return statSync(candidate).isFile() } catch { return false }
}

function slashPath(value) {
  return String(value).split(path.sep).join('/')
}

/** Resolve a manifest directory relative to skills/ and reject traversal, symlink escapes and missing folders. */
function resolveSkillDirectory(skillsRoot, relativeDir) {
  const raw = typeof relativeDir === 'string' ? relativeDir.trim() : ''
  if (!raw) throw new Error('dir must be a non-empty relative path')
  const portable = raw.replace(/\\/g, '/')
  if (path.isAbsolute(raw) || portable.startsWith('/') || portable.split('/').includes('..') || portable === '.' || portable === '') {
    throw new Error(`dir must stay inside skills/: ${raw}`)
  }
  const root = path.resolve(skillsRoot)
  const dir = path.resolve(root, portable)
  const relative = path.relative(root, dir)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`dir must stay inside skills/: ${raw}`)
  if (!isDirectory(dir)) throw new Error(`skill directory is missing: ${portable}`)
  let realRoot = ''
  let realDir = ''
  try {
    realRoot = realpathSync(root)
    realDir = realpathSync(dir)
  } catch {
    throw new Error(`skill directory is not readable: ${portable}`)
  }
  const realRelative = path.relative(realRoot, realDir)
  if (!realRelative || realRelative.startsWith('..') || path.isAbsolute(realRelative)) throw new Error(`dir resolves outside skills/: ${raw}`)
  return { dir, file: path.join(dir, 'SKILL.md'), relative: slashPath(relative) }
}

function readSkillFromDirectory(dir, expectedName, label) {
  const file = path.join(dir, 'SKILL.md')
  if (!isFile(file)) throw new Error(`${label}: SKILL.md is missing`)
  const raw = readFileSync(file, 'utf8')
  const { meta, body } = parseSkillFrontmatter(raw)
  const name = String(meta.name || '').trim()
  const description = String(meta.description || '').trim()
  if (!SKILL_NAME_PATTERN.test(name)) throw new Error(`${label}: frontmatter name must be kebab-case`)
  if (expectedName && name !== expectedName) throw new Error(`${label}: frontmatter name "${name}" does not match manifest name "${expectedName}"`)
  if (!description) throw new Error(`${label}: frontmatter description is required`)
  if (description.length >= SKILL_DESCRIPTION_MAX_LENGTH) {
    throw new Error(`${label}: description is ${description.length} chars; it must be under ${SKILL_DESCRIPTION_MAX_LENGTH}`)
  }
  if (!body.trim()) throw new Error(`${label}: SKILL.md body is empty`)
  return {
    name,
    description,
    content: body,
    directory: dir,
    file,
    resourceBase: { kind: 'directory', path: slashPath(dir) },
  }
}

function readManifestEntries(manifestPath) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('manifest must be a JSON object')
  if (manifest.schemaVersion !== undefined && manifest.schemaVersion !== SKILL_MANIFEST_SCHEMA_VERSION) {
    throw new Error(`manifest.schemaVersion must be ${SKILL_MANIFEST_SCHEMA_VERSION}`)
  }
  if (!Array.isArray(manifest.skills)) throw new Error('manifest.skills must be an array')
  return manifest.skills
}

function skillRank(name, extraIndex) {
  const known = KNOWN_SKILL_RANKS.get(name)
  if (known !== undefined) return known
  return SKILL_PRODUCTION_RANK + 1 + extraIndex
}

/** Parse a comma-separated pack list; only the "full" pack is recognized today. */
function parseSkillPacks(value) {
  if (typeof value !== 'string') return new Set()
  return new Set(value.split(',').map((part) => part.trim()).filter(Boolean))
}

/**
 * Load skills described by skills/manifest.json.
 * - Entries with enabled === false are skipped unless entry.pack names an active optional pack.
 * - Optional packs are opt-in through BLENDER_ANYTHING_SKILL_PACK (comma-separated, e.g. "full" or "full,other").
 * - Bad entries (including malformed/unsupported pack fields) are skipped with a warning; a missing or
 *   invalid manifest falls back to core only.
 * Returns { skills, warnings, manifestPath, skillsRoot } and never throws for manifest or skill problems.
 */
export function loadBundledSkills(options = {}) {
  const skillsRoot = path.resolve(options.skillsRoot || BUNDLED_SKILLS_DIR)
  const manifestPath = options.manifestPath ? path.resolve(options.manifestPath) : path.join(skillsRoot, 'manifest.json')
  const env = options.env && typeof options.env === 'object' ? options.env : process.env
  const activePacks = parseSkillPacks(env[SKILL_PACK_ENV])
  const warnings = []
  const note = (message) => {
    warnings.push(message)
    try { options.warn?.(message) } catch { /* logging must never break skill loading */ }
  }
  let entries
  try {
    entries = readManifestEntries(manifestPath)
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : ''
    if (code === 'ENOENT') note(`skills manifest is missing (${manifestPath}); falling back to core skill ${SKILL_NAME} only`)
    else note(`skills manifest is invalid (${errorMessage(error)}); falling back to core skill ${SKILL_NAME} only`)
    entries = [{ name: SKILL_NAME, dir: SKILL_NAME, enabled: true }]
  }
  const loaded = []
  const byName = new Map()
  entries.forEach((entry, index) => {
    const where = `skills[${index}]`
    const label = entry && typeof entry === 'object' && typeof entry.dir === 'string' && entry.dir.trim() ? entry.dir.trim() : where
    try {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`${where} must be an object`)
      if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') throw new Error(`${where}.enabled must be a boolean when present`)
      let pack = null
      if (entry.pack !== undefined) {
        if (typeof entry.pack !== 'string') throw new Error(`${where}.pack must be a string when present`)
        pack = entry.pack.trim()
        if (!pack) throw new Error(`${where}.pack must be a non-empty pack name when present`)
        if (!SUPPORTED_SKILL_PACKS.has(pack)) throw new Error(`${where}.pack "${pack}" is not a supported skill pack (expected "${SKILL_PACK_FULL}")`)
      }
      const enabledByPack = pack !== null && activePacks.has(pack)
      if (entry.enabled === false && !enabledByPack) return
      let expectedName = null
      if (entry.name !== undefined) {
        if (typeof entry.name !== 'string' || !SKILL_NAME_PATTERN.test(entry.name.trim())) throw new Error(`${where}.name must be a kebab-case skill name`)
        expectedName = entry.name.trim()
      }
      if (typeof entry.dir !== 'string' || !entry.dir.trim()) throw new Error(`${where}.dir must be a non-empty relative path`)
      const resolved = resolveSkillDirectory(skillsRoot, entry.dir)
      const skill = readSkillFromDirectory(resolved.dir, expectedName, expectedName || resolved.relative)
      if (byName.has(skill.name)) {
        throw new Error(`duplicate skill name "${skill.name}" (already loaded from ${byName.get(skill.name).relativeDir}); skipped`)
      }
      byName.set(skill.name, { ...skill, relativeDir: resolved.relative })
      loaded.push({ ...skill, relativeDir: resolved.relative })
    } catch (error) {
      note(`skipped ${where} (${label}): ${errorMessage(error)}`)
    }
  })
  const coreIndex = loaded.findIndex((skill) => skill.name === SKILL_NAME)
  if (coreIndex > 0) loaded.unshift(...loaded.splice(coreIndex, 1))
  // Deterministic catalog order: core, precision, craft, production, then manifest-ordered extras.
  let extraIndex = 0
  for (const skill of loaded) {
    skill.rank = skillRank(skill.name, extraIndex)
    if (!KNOWN_SKILL_RANKS.has(skill.name)) extraIndex += 1
  }
  loaded.sort((a, b) => a.rank - b.rank)
  return { skills: loaded, warnings, manifestPath, skillsRoot }
}

/** Read the core blender-anything skill (kept for compatibility with earlier callers). */
export function readBundledSkill() {
  try {
    const skill = readSkillFromDirectory(BUNDLED_SKILL_DIR, SKILL_NAME, SKILL_NAME)
    return { name: skill.name, description: skill.description, content: skill.content }
  } catch {
    return null
  }
}

function candidateFor(skill) {
  return {
    name: skill.name,
    description: skill.description,
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'bundled',
    provider: SKILL_PROVIDER,
    rank: skill.rank,
    resourceBase: { kind: skill.resourceBase.kind, path: skill.resourceBase.path },
    path: skill.file,
    locator: skill.file,
  }
}

/** Create the provider object accepted by DSH 0.3/0.4 ctx.skills.registerProvider. */
export function createBundledSkillProvider(options = {}) {
  let loaded
  try {
    loaded = loadBundledSkills(options)
  } catch (error) {
    try { options.warn?.(`skill loading failed: ${errorMessage(error)}`) } catch { /* ignore */ }
    return null
  }
  if (loaded.skills.length === 0) return null
  const candidates = []
  const definitions = new Map()
  for (const skill of loaded.skills) {
    const candidate = candidateFor(skill)
    candidates.push(candidate)
    definitions.set(skill.name, { ...candidate, invocation: { ...candidate.invocation }, resourceBase: { ...candidate.resourceBase }, content: skill.content })
  }
  const fallbackName = candidates[0].name
  const definitionFor = (requested) => {
    let name = null
    if (requested === undefined || requested === null) {
      // Legacy callers called get() with no arguments; keep core/first as the single-skill fallback.
      name = fallbackName
    } else if (typeof requested === 'string') {
      if (!requested.trim()) return undefined
      name = requested.trim()
    } else if (typeof requested === 'object' && typeof requested.name === 'string') {
      if (!requested.name.trim()) return undefined
      name = requested.name.trim()
    } else {
      return undefined
    }
    const definition = definitions.get(name)
    return definition ? { ...definition, invocation: { ...definition.invocation }, resourceBase: { ...definition.resourceBase } } : undefined
  }
  return {
    name: SKILL_PROVIDER,
    list: async () => candidates.map((candidate) => ({ ...candidate, invocation: { ...candidate.invocation }, resourceBase: { ...candidate.resourceBase } })),
    get: async (requested) => definitionFor(requested),
  }
}

function warn(ctx, message) {
  try { ctx.logger?.warn?.(message) } catch { /* logging must never break tool registration */ }
}

/** Mount bundled skills when a skill registry is available. Never throws into the plugin loader. */
export function registerBundledSkill(ctx) {
  let provider = null
  try {
    provider = createBundledSkillProvider({ warn: (message) => warn(ctx, `dsh-blender-anything: ${message}`) })
  } catch (error) {
    warn(ctx, `dsh-blender-anything: skill loading failed: ${errorMessage(error)}; tools remain available`)
    return
  }
  if (!provider) {
    warn(ctx, 'dsh-blender-anything: no bundled skills were loaded; tools remain available')
    return
  }
  const mount = (c) => {
    try { c.skills?.registerProvider(() => provider) } catch (error) {
      warn(ctx, `dsh-blender-anything: could not register bundled skill provider: ${errorMessage(error)}; tools remain available`)
    }
  }
  try {
    if (typeof ctx.inject === 'function') ctx.inject(['skills'], mount)
    else if (ctx.skills && typeof ctx.skills.registerProvider === 'function') mount(ctx)
  } catch (error) {
    warn(ctx, `dsh-blender-anything: skill registration failed: ${errorMessage(error)}; tools remain available`)
  }
}
