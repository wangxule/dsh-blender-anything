/** Register the bundled `blender-anything` skill with the DSH skill registry. */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { SKILL_NAME, SKILL_PROVIDER, SKILL_RANK } from './constants.js'
import { BUNDLED_SKILL_DIR } from './runtime.js'

function parseSkillFrontmatter(raw) {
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

function skillFilePath() {
  return path.join(BUNDLED_SKILL_DIR, 'SKILL.md')
}

export function readBundledSkill() {
  try {
    const raw = readFileSync(skillFilePath(), 'utf8')
    const { meta, body } = parseSkillFrontmatter(raw)
    const name = String(meta.name || '').trim()
    const description = String(meta.description || '').trim()
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || !description) return null
    return { name, description, content: body }
  } catch {
    return null
  }
}

/** Create the provider object accepted by DSH 0.3's ctx.skills.registerProvider. */
export function createBundledSkillProvider() {
  const skill = readBundledSkill()
  if (!skill) return null
  const file = skillFilePath()
  const resourceBase = { kind: 'directory', path: BUNDLED_SKILL_DIR.split(path.sep).join('/') }
  const candidate = {
    name: skill.name,
    description: skill.description,
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'bundled',
    provider: SKILL_PROVIDER,
    rank: SKILL_RANK,
    resourceBase,
    path: file,
    locator: file,
  }
  return {
    name: SKILL_PROVIDER,
    list: async () => [candidate],
    get: async () => ({ ...candidate, content: skill.content }),
  }
}

function warn(ctx, message) {
  try { ctx.logger?.warn?.(message) } catch { /* logging must never break tool registration */ }
}

/** Mount the bundled skill when a skill registry is available. Never throws into the plugin loader. */
export function registerBundledSkill(ctx) {
  const provider = createBundledSkillProvider()
  if (!provider) {
    warn(ctx, `dsh-blender-anything: bundled skill ${SKILL_NAME} is missing or has invalid frontmatter; tools remain available`)
    return
  }
  const mount = (c) => {
    try { c.skills?.registerProvider(() => provider) } catch (error) {
      warn(ctx, `dsh-blender-anything: could not register skill ${SKILL_NAME}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  try {
    if (typeof ctx.inject === 'function') ctx.inject(['skills'], mount)
    else if (ctx.skills && typeof ctx.skills.registerProvider === 'function') mount(ctx)
  } catch (error) {
    warn(ctx, `dsh-blender-anything: skill registration failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}
