import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  createBundledSkillProvider,
  loadBundledSkills,
  parseSkillFrontmatter,
  readBundledSkill,
  registerBundledSkill,
} from '../../src/skill.js'
import { BUNDLED_SKILL_DIR, BUNDLED_SKILL_MANIFEST, BUNDLED_SKILLS_DIR } from '../../src/runtime.js'
import {
  SKILL_CRAFT_NAME,
  SKILL_CRAFT_RANK,
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_NAME,
  SKILL_PACK_ENV,
  SKILL_PACK_FULL,
  SKILL_PRECISION_NAME,
  SKILL_PRECISION_RANK,
  SKILL_PRODUCTION_NAME,
  SKILL_PRODUCTION_RANK,
  SKILL_PROVIDER,
  SKILL_RANK,
} from '../../src/constants.js'

const DEFAULT_NAMES = [SKILL_NAME, SKILL_PRECISION_NAME, SKILL_CRAFT_NAME]
const DEFAULT_RANKS = [SKILL_RANK, SKILL_PRECISION_RANK, SKILL_CRAFT_RANK]
const FULL_NAMES = [...DEFAULT_NAMES, SKILL_PRODUCTION_NAME]
const FULL_RANKS = [...DEFAULT_RANKS, SKILL_PRODUCTION_RANK]
const FORBIDDEN_UPSTREAM_TOKENS = /\b(?:blender_op|blender_py|blender_run|blender_see|blender_session|MCP)\b/
const FORBIDDEN_UPSTREAM_NAMES = /\b(?:RobLe3|arjun988|EL4CTEO|cc-blender-skill)\b/

function tempRoot(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ba-skills-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

/** Set or clear BLENDER_ANYTHING_SKILL_PACK for one test body, always restoring the previous value. */
async function withSkillPackEnv(value, run) {
  const previous = process.env[SKILL_PACK_ENV]
  if (value === undefined) delete process.env[SKILL_PACK_ENV]
  else process.env[SKILL_PACK_ENV] = value
  try {
    return await run()
  } finally {
    if (previous === undefined) delete process.env[SKILL_PACK_ENV]
    else process.env[SKILL_PACK_ENV] = previous
  }
}

function writeSkill(root, dir, options = {}) {
  const skillDir = path.join(root, dir)
  mkdirSync(skillDir, { recursive: true })
  const raw = options.raw !== undefined
    ? options.raw
    : ['---', `name: ${options.name}`, `description: ${options.description ?? 'A valid test skill description.'}`, '---', '', options.body ?? '# Test skill', ''].join('\n')
  writeFileSync(path.join(skillDir, 'SKILL.md'), raw, 'utf8')
  return skillDir
}

function writeManifest(root, skills) {
  const manifestPath = path.join(root, 'manifest.json')
  writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 1, skills }, null, 2), 'utf8')
  return manifestPath
}

function stripMarkdownCode(text) {
  return text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
}

function relativeMarkdownTargets(text) {
  const targets = []
  const pattern = /\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g
  let match
  while ((match = pattern.exec(stripMarkdownCode(text))) !== null) {
    const target = match[1]
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) continue
    const clean = target.split('#')[0]
    if (clean) targets.push(clean)
  }
  return targets
}

function listMarkdownFiles(dir) {
  const files = []
  const stack = [dir]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile() && entry.name.endsWith('.md')) files.push(full)
    }
  }
  return files.sort()
}

function assertRelativeLinksResolve(skillDir) {
  const files = listMarkdownFiles(skillDir)
  assert.ok(files.length >= 2, `${path.basename(skillDir)} should contain markdown references`)
  let checked = 0
  for (const file of files) {
    for (const target of relativeMarkdownTargets(readFileSync(file, 'utf8'))) {
      const resolved = path.resolve(path.dirname(file), target)
      assert.equal(path.relative(skillDir, resolved).startsWith('..'), false, `${path.relative(skillDir, file)} links outside skill dir: ${target}`)
      assert.ok(existsSync(resolved), `${path.relative(skillDir, file)} links to missing ${target}`)
      checked += 1
    }
  }
  assert.ok(checked >= 4, `expected relative markdown links in ${path.basename(skillDir)}, found ${checked}`)
}

function assertNoForbiddenUpstreamContent(skillDir) {
  for (const file of listMarkdownFiles(skillDir)) {
    const text = readFileSync(file, 'utf8')
    assert.doesNotMatch(text, FORBIDDEN_UPSTREAM_TOKENS, `${path.relative(skillDir, file)} must not keep unavailable upstream tool calls`)
    assert.doesNotMatch(text, FORBIDDEN_UPSTREAM_NAMES, `${path.relative(skillDir, file)} should not copy upstream skill material`)
  }
}

test('manifest keeps core, precision and craft enabled and gates production behind the full pack', () => {
  const manifest = JSON.parse(readFileSync(BUNDLED_SKILL_MANIFEST, 'utf8'))
  assert.equal(manifest.schemaVersion, 1)
  assert.ok(Array.isArray(manifest.skills))
  assert.deepEqual(manifest.skills.map((entry) => entry.name), [SKILL_NAME, SKILL_PRECISION_NAME, SKILL_CRAFT_NAME, SKILL_PRODUCTION_NAME])
  assert.deepEqual(manifest.skills.map((entry) => entry.enabled), [true, true, true, false])
  assert.deepEqual(manifest.skills.map((entry) => entry.pack), [undefined, undefined, undefined, SKILL_PACK_FULL])
  assert.deepEqual(manifest.skills.map((entry) => entry.dir), [SKILL_NAME, SKILL_PRECISION_NAME, SKILL_CRAFT_NAME, SKILL_PRODUCTION_NAME])

  const root = path.resolve(BUNDLED_SKILLS_DIR)
  assert.equal(path.resolve(BUNDLED_SKILL_DIR), path.join(root, SKILL_NAME))
  for (const entry of manifest.skills) {
    const dir = path.resolve(root, entry.dir)
    assert.equal(path.relative(root, dir).startsWith('..'), false, `${entry.dir} must stay inside skills/`)
    const raw = readFileSync(path.join(dir, 'SKILL.md'), 'utf8')
    const { meta, body } = parseSkillFrontmatter(raw)
    assert.equal(meta.name, entry.name)
    assert.ok(meta.description.length > 80, `${entry.name} description is too short`)
    assert.ok(meta.description.length < SKILL_DESCRIPTION_MAX_LENGTH, `${entry.name} description is ${meta.description.length} chars`)
    assert.ok(body.trim().length > 0)
  }
})

test('bundled core SKILL.md parses with a short catalog description and all five tools', () => {
  const skill = readBundledSkill()
  assert.ok(skill, 'SKILL.md must parse')
  assert.equal(skill.name, 'blender-anything')
  assert.ok(skill.description.length > 80)
  assert.ok(skill.description.length < 500, `description is ${skill.description.length} chars; DSH truncates at 500`)
  for (const tool of ['blender_anything_ingest', 'blender_anything_plan', 'blender_anything_engine', 'blender_anything_run', 'blender_anything_review']) {
    assert.match(skill.content, new RegExp(tool))
  }
  assert.match(skill.content, /plan\.contract/)
  assert.match(skill.content, /blender-precision/)
  assert.match(skill.content, /Measure first, model second/)
  assert.doesNotMatch(skill.content, /Four tools/)
})

test('precision skill content is adapted to this plugin without upstream channel calls', () => {
  const dir = path.join(BUNDLED_SKILLS_DIR, SKILL_PRECISION_NAME)
  const raw = readFileSync(path.join(dir, 'SKILL.md'), 'utf8')
  const { meta, body } = parseSkillFrontmatter(raw)
  assert.equal(meta.name, SKILL_PRECISION_NAME)
  assert.ok(meta.description.length > 80)
  assert.ok(meta.description.length < SKILL_DESCRIPTION_MAX_LENGTH)
  for (const marker of ['blender_anything_engine', 'ba_precision', 'dsh_blender_runtime.kernel', 'plan.contract', 'blender_anything_review', 'headless']) {
    assert.ok(body.includes(marker), `precision SKILL.md should mention ${marker}`)
  }
  for (const rel of ['references/workflow.md', 'references/calibration.md', 'references/geometry.md', 'references/assembly.md', 'references/acceptance.md', 'helpers/README.md', 'helpers/contact_lines.py', 'helpers/joint_gaps.py', 'helpers/object_fit.py', 'helpers/plane_seat.py', 'helpers/saddle_joint.py', 'helpers/side_profile.py', 'helpers/shape_bands.py', 'helpers/clay_edges.py', 'LICENSE', 'NOTICE.md']) {
    assert.ok(existsSync(path.join(dir, rel)), `precision skill is missing ${rel}`)
  }
  const textFiles = ['SKILL.md', 'references/workflow.md', 'references/calibration.md', 'references/geometry.md', 'references/assembly.md', 'references/acceptance.md', 'helpers/README.md', 'NOTICE.md']
  const forbidden = /\b(?:blender_op|blender_py|blender_run|blender_see|blender_session|MCP)\b/
  for (const rel of textFiles) {
    const text = readFileSync(path.join(dir, rel), 'utf8')
    assert.doesNotMatch(text, forbidden, `${rel} must not keep unavailable upstream tool calls`)
  }
  const notice = readFileSync(path.join(dir, 'NOTICE.md'), 'utf8')
  for (const upstream of ['RobLe3/cc-blender-skill', 'arjun988/blender-skills', 'MIT']) assert.ok(notice.includes(upstream))
})

test('craft skill is original craft guidance scoped to the five-tool headless workflow with valid references', () => {
  const dir = path.join(BUNDLED_SKILLS_DIR, SKILL_CRAFT_NAME)
  const raw = readFileSync(path.join(dir, 'SKILL.md'), 'utf8')
  const { meta, body } = parseSkillFrontmatter(raw)
  assert.equal(meta.name, SKILL_CRAFT_NAME)
  assert.ok(meta.description.length > 80)
  assert.ok(meta.description.length < SKILL_DESCRIPTION_MAX_LENGTH, `craft description is ${meta.description.length} chars`)
  for (const tool of ['blender_anything_ingest', 'blender_anything_plan', 'blender_anything_engine', 'blender_anything_run', 'blender_anything_review']) {
    assert.ok(body.includes(tool), `craft SKILL.md should mention ${tool}`)
  }
  for (const marker of ['build.py', '只读', 'plan.contract', 'evidence/lock.json', 'clay', 'wire', 'lookdev', 'refcam', 'Bevel', 'PBR', '程序化', '负形', '轮廓', '修改器']) {
    assert.ok(body.includes(marker), `craft SKILL.md should mention ${marker}`)
  }
  assert.match(body, /唯一几何来源|唯一来源/)
  assert.match(body, /不夸大的自动化|没有自动相机求解/)
  const references = ['references/form-and-proportion.md', 'references/surface-and-material.md', 'references/lighting-and-presentation.md', 'references/review-iteration.md']
  assert.ok(references.length >= 3)
  for (const rel of [...references, 'NOTICE.md']) {
    assert.ok(existsSync(path.join(dir, rel)), `craft skill is missing ${rel}`)
    assert.ok(body.includes(rel), `craft SKILL.md should reference ${rel}`)
  }
  const notice = readFileSync(path.join(dir, 'NOTICE.md'), 'utf8')
  assert.match(notice, /原创/)
  assert.match(notice, /MIT/)
  assert.match(notice, /没有复制/)
  assert.match(notice, /GPL/)
  assertRelativeLinksResolve(dir)
  assertNoForbiddenUpstreamContent(dir)
})

test('production skill covers delivery, GLB readback and team handoff with valid references', () => {
  const dir = path.join(BUNDLED_SKILLS_DIR, SKILL_PRODUCTION_NAME)
  const raw = readFileSync(path.join(dir, 'SKILL.md'), 'utf8')
  const { meta, body } = parseSkillFrontmatter(raw)
  assert.equal(meta.name, SKILL_PRODUCTION_NAME)
  assert.ok(meta.description.length > 80)
  assert.ok(meta.description.length < SKILL_DESCRIPTION_MAX_LENGTH, `production description is ${meta.description.length} chars`)
  for (const marker of ['build.py', '只读', 'GLB', 'glbReadback', 'REPORT.md', 'manifest.json', 'review action=handoff', 'owner', 'ledger', 'BLENDER_ANYTHING_SKILL_PACK', '材质', '灯光', '相机', '渲染', '交接', 'Principled']) {
    assert.ok(body.includes(marker), `production SKILL.md should mention ${marker}`)
  }
  const references = ['references/render-and-materials.md', 'references/export-and-readback.md', 'references/handoff-and-team.md']
  assert.ok(references.length >= 2)
  for (const rel of [...references, 'NOTICE.md']) {
    assert.ok(existsSync(path.join(dir, rel)), `production skill is missing ${rel}`)
    assert.ok(body.includes(rel), `production SKILL.md should reference ${rel}`)
  }
  const notice = readFileSync(path.join(dir, 'NOTICE.md'), 'utf8')
  assert.match(notice, /原创/)
  assert.match(notice, /MIT/)
  assert.match(notice, /没有复制/)
  assert.match(notice, /GPL/)
  assertRelativeLinksResolve(dir)
  assertNoForbiddenUpstreamContent(dir)
})

test('provider lists the three default skills, resolves get by candidate or name, and exposes valid resources', async () => {
  await withSkillPackEnv(undefined, async () => {
    const provider = createBundledSkillProvider()
    assert.ok(provider)
    assert.equal(provider.name, SKILL_PROVIDER)
    const listed = await provider.list({})
    assert.equal(listed.length, 3)
    assert.deepEqual(listed.map((item) => item.name), DEFAULT_NAMES)
    assert.deepEqual(listed.map((item) => item.rank), DEFAULT_RANKS)
    assert.ok(listed.every((item, index) => index === 0 || item.rank > listed[index - 1].rank), 'ranks must increase in catalog order')
    assert.ok(listed[0].rank < listed[1].rank, 'core stays ahead of precision')
    assert.ok(listed[1].rank < listed[2].rank, 'precision stays ahead of craft')
    assert.ok(listed.every((item) => item.description.length > 80 && item.description.length < SKILL_DESCRIPTION_MAX_LENGTH), 'default descriptions fit the catalog bound')
    const root = path.resolve(BUNDLED_SKILLS_DIR)
    for (const candidate of listed) {
      assert.equal(candidate.invocation.modelInvocable, true)
      assert.equal(candidate.invocation.userInvocable, true)
      assert.equal(candidate.source, 'bundled')
      assert.equal(candidate.provider, SKILL_PROVIDER)
      assert.equal(candidate.resourceBase.kind, 'directory')
      const dir = path.resolve(candidate.resourceBase.path)
      assert.equal(path.relative(root, dir).startsWith('..'), false, 'resourceBase must be under skills/')
      assert.equal(path.basename(dir), candidate.name)
      assert.equal(path.resolve(candidate.path), path.join(dir, 'SKILL.md'))
      assert.equal(path.resolve(candidate.locator), path.join(dir, 'SKILL.md'))
      assert.ok(existsSync(path.join(dir, 'SKILL.md')))
    }
    const craftDir = path.join(root, SKILL_CRAFT_NAME)
    for (const rel of ['references/form-and-proportion.md', 'references/surface-and-material.md', 'references/lighting-and-presentation.md', 'references/review-iteration.md']) {
      assert.ok(existsSync(path.join(craftDir, rel)), `craft resource is missing ${rel}`)
    }
    const byCandidate = await provider.get(listed[0], {})
    assert.equal(byCandidate.name, SKILL_NAME)
    assert.match(byCandidate.content, /Measure first, model second/)
    assert.equal(byCandidate.provider, SKILL_PROVIDER)
    const byName = await provider.get(SKILL_PRECISION_NAME, {})
    assert.ok(byName, 'get(name) must return the requested skill')
    assert.equal(byName.name, SKILL_PRECISION_NAME)
    assert.equal(byName.rank, SKILL_PRECISION_RANK)
    assert.match(byName.content, /工具与运行方式映射/)
    assert.match(byName.content, /blender_anything_engine/)
    const precisionCandidate = listed.find((item) => item.name === SKILL_PRECISION_NAME)
    const byPrecisionCandidate = await provider.get(precisionCandidate, {})
    assert.equal(byPrecisionCandidate.name, SKILL_PRECISION_NAME)
    const craftCandidate = listed.find((item) => item.name === SKILL_CRAFT_NAME)
    const byCraftCandidate = await provider.get(craftCandidate, {})
    assert.equal(byCraftCandidate.name, SKILL_CRAFT_NAME)
    assert.equal(byCraftCandidate.rank, SKILL_CRAFT_RANK)
    assert.match(byCraftCandidate.content, /造型先行/)
    assert.match(byCraftCandidate.content, /build\.py/)
    const byCraftName = await provider.get(SKILL_CRAFT_NAME, {})
    assert.equal(byCraftName.name, SKILL_CRAFT_NAME)
    assert.equal(await provider.get('not-a-real-skill', {}), undefined)
    assert.equal(await provider.get('', {}), undefined)
    assert.equal(await provider.get(SKILL_PRODUCTION_NAME, {}), undefined, 'optional production stays hidden without the full pack')
    const legacy = await provider.get()
    assert.equal(legacy.name, SKILL_NAME, 'no-argument get() stays compatible and returns core first')
  })
})

test('full skill pack enables blender-production via BLENDER_ANYTHING_SKILL_PACK and restores the environment', async () => {
  const original = process.env[SKILL_PACK_ENV]
  for (const value of [SKILL_PACK_FULL, 'full,other', ' other , full ', 'full, full']) {
    await withSkillPackEnv(value, async () => {
      assert.equal(process.env[SKILL_PACK_ENV], value)
      const provider = createBundledSkillProvider()
      assert.ok(provider)
      const listed = await provider.list({})
      assert.deepEqual(listed.map((item) => item.name), FULL_NAMES, `pack=${JSON.stringify(value)} should add production after craft`)
      assert.deepEqual(listed.map((item) => item.rank), FULL_RANKS)
      assert.ok(listed.every((item, index) => index === 0 || item.rank > listed[index - 1].rank), 'full pack ranks must strictly increase')
      const production = listed[FULL_NAMES.length - 1]
      assert.equal(production.provider, SKILL_PROVIDER)
      assert.equal(production.resourceBase.kind, 'directory')
      const productionDir = path.resolve(production.resourceBase.path)
      assert.equal(path.basename(productionDir), SKILL_PRODUCTION_NAME)
      assert.ok(existsSync(path.join(productionDir, 'SKILL.md')))
      for (const rel of ['references/render-and-materials.md', 'references/export-and-readback.md', 'references/handoff-and-team.md']) {
        assert.ok(existsSync(path.join(productionDir, rel)), `production resource is missing ${rel}`)
      }
      const definition = await provider.get(SKILL_PRODUCTION_NAME)
      assert.ok(definition, 'get(name) must find production when the full pack is active')
      assert.equal(definition.name, SKILL_PRODUCTION_NAME)
      assert.equal(definition.rank, SKILL_PRODUCTION_RANK)
      assert.match(definition.content, /review action=handoff/)
      assert.match(definition.content, /glbReadback/)
      assert.match(definition.content, /BLENDER_ANYTHING_SKILL_PACK/)
      const byCandidate = await provider.get(production)
      assert.equal(byCandidate.name, SKILL_PRODUCTION_NAME)
      const legacy = await provider.get()
      assert.equal(legacy.name, SKILL_NAME, 'legacy no-argument get() still returns core with the full pack active')
      assert.equal((await provider.get(SKILL_CRAFT_NAME)).name, SKILL_CRAFT_NAME, 'default skills remain available with the full pack')

      const providers = []
      registerBundledSkill({
        logger: { warn() {} },
        inject(deps, callback) { callback(this) },
        skills: { registerProvider(factory) { providers.push(factory()) } },
      })
      assert.equal(providers.length, 1)
      assert.deepEqual((await providers[0].list({})).map((item) => item.name), FULL_NAMES, 'registerBundledSkill reads the pack environment at mount time')
    })
  }
  assert.equal(process.env[SKILL_PACK_ENV], original, 'temporary pack environment must be restored')
  for (const value of [undefined, '', 'other', 'fuller', 'full-ish']) {
    await withSkillPackEnv(value, async () => {
      const provider = createBundledSkillProvider()
      assert.ok(provider)
      const listed = await provider.list({})
      assert.deepEqual(listed.map((item) => item.name), DEFAULT_NAMES, `pack=${JSON.stringify(value)} must not enable production`)
      assert.deepEqual(listed.map((item) => item.rank), DEFAULT_RANKS)
      assert.equal(await provider.get(SKILL_PRODUCTION_NAME), undefined)
    })
  }
  assert.equal(process.env[SKILL_PACK_ENV], original, 'environment restored after inactive/unknown pack values')
})

test('bad pack fields and bad skills are isolated so valid skills still load', async (t) => {
  const root = tempRoot(t)
  writeSkill(root, 'core', { name: SKILL_NAME, description: 'Core skill for pack isolation test.', body: '# Core body' })
  writeSkill(root, 'good', { name: 'good', description: 'Good extra skill that should survive.', body: '# Good body' })
  writeSkill(root, 'full-ok', { name: 'full-ok', description: 'Optional skill gated by the full pack.', body: '# Full body' })
  writeSkill(root, 'pack-enabled', { name: 'pack-enabled', description: 'Explicitly enabled skill that also declares a pack.', body: '# Enabled body' })
  writeSkill(root, 'bad-type', { name: 'bad-type', description: 'Bad pack type must be skipped.', body: '# Bad type' })
  writeSkill(root, 'bad-empty', { name: 'bad-empty', description: 'Empty pack name must be skipped.', body: '# Bad empty' })
  writeSkill(root, 'bad-unknown', { name: 'bad-unknown', description: 'Unsupported pack must be skipped.', body: '# Bad unknown' })
  writeSkill(root, 'bad-array', { name: 'bad-array', description: 'Array pack must be skipped.', body: '# Bad array' })
  writeSkill(root, 'disabled-plain', { name: 'disabled-plain', description: 'Plain disabled skill skips silently.', body: '# Disabled' })
  const manifestPath = writeManifest(root, [
    { name: 'good', dir: 'good' },
    { name: 'full-ok', dir: 'full-ok', enabled: false, pack: SKILL_PACK_FULL },
    { name: SKILL_NAME, dir: 'core' },
    { name: 'pack-enabled', dir: 'pack-enabled', enabled: true, pack: SKILL_PACK_FULL },
    { name: 'bad-type', dir: 'bad-type', enabled: false, pack: 42 },
    { name: 'bad-empty', dir: 'bad-empty', enabled: false, pack: '   ' },
    { name: 'bad-unknown', dir: 'bad-unknown', enabled: false, pack: 'other' },
    { name: 'bad-array', dir: 'bad-array', enabled: false, pack: ['full'] },
    { name: 'disabled-plain', dir: 'disabled-plain', enabled: false },
  ])

  await withSkillPackEnv(undefined, async () => {
    const warnings = []
    const loaded = loadBundledSkills({ skillsRoot: root, manifestPath, warn: (message) => warnings.push(message) })
    assert.deepEqual(loaded.skills.map((skill) => skill.name), [SKILL_NAME, 'good', 'pack-enabled'])
    assert.deepEqual(loaded.skills.map((skill) => skill.rank), [SKILL_RANK, SKILL_PRODUCTION_RANK + 1, SKILL_PRODUCTION_RANK + 2])
    const warningText = warnings.join('\n')
    assert.match(warningText, /bad-type.*pack must be a string/)
    assert.match(warningText, /bad-empty.*pack must be a non-empty pack name/)
    assert.match(warningText, /bad-unknown.*not a supported skill pack/)
    assert.match(warningText, /bad-array.*pack must be a string/)
    assert.ok(!warningText.includes('full-ok'), 'disabled pack skill is skipped silently when the pack is inactive')
    assert.ok(!warningText.includes('disabled-plain'), 'plain disabled entries are skipped without warnings')
    assert.ok(!warningText.includes('good'), 'valid entries produce no warnings')
    assert.equal(warnings.length, 4, 'only malformed pack entries warn')
    const provider = createBundledSkillProvider({ skillsRoot: root, manifestPath })
    assert.ok(provider)
    assert.deepEqual((await provider.list({})).map((item) => item.name), [SKILL_NAME, 'good', 'pack-enabled'])
    assert.equal(await provider.get('full-ok'), undefined)
    assert.equal(await provider.get('bad-unknown'), undefined)
  })

  await withSkillPackEnv(SKILL_PACK_FULL, async () => {
    const warnings = []
    const loaded = loadBundledSkills({ skillsRoot: root, manifestPath, warn: (message) => warnings.push(message) })
    assert.deepEqual(loaded.skills.map((skill) => skill.name), [SKILL_NAME, 'good', 'full-ok', 'pack-enabled'])
    assert.deepEqual(loaded.skills.map((skill) => skill.rank), [SKILL_RANK, SKILL_PRODUCTION_RANK + 1, SKILL_PRODUCTION_RANK + 2, SKILL_PRODUCTION_RANK + 3])
    const warningText = warnings.join('\n')
    assert.match(warningText, /bad-type.*pack must be a string/)
    assert.match(warningText, /bad-array.*pack must be a string/)
    assert.match(warningText, /bad-unknown.*not a supported skill pack/)
    assert.ok(!warningText.includes('full-ok'), 'enabled full-pack skill produces no warning')
    assert.equal(warnings.length, 4, 'bad pack entries stay isolated even when the pack is active')
    const provider = createBundledSkillProvider({ skillsRoot: root, manifestPath })
    assert.ok(provider)
    assert.deepEqual((await provider.list({})).map((item) => item.name), [SKILL_NAME, 'good', 'full-ok', 'pack-enabled'])
    assert.match((await provider.get('full-ok')).content, /Full body/)
    assert.equal(await provider.get('bad-type'), undefined)
  })
})

test('known skills keep canonical rank order and extras follow them regardless of manifest order', async (t) => {
  const root = tempRoot(t)
  for (const name of [SKILL_NAME, SKILL_PRECISION_NAME, SKILL_CRAFT_NAME, SKILL_PRODUCTION_NAME, 'extra-two', 'extra-one']) {
    writeSkill(root, name, { name, description: `Skill ${name} for rank ordering test.`, body: `# ${name}` })
  }
  const manifestPath = writeManifest(root, [
    { name: SKILL_PRODUCTION_NAME, dir: SKILL_PRODUCTION_NAME, enabled: false, pack: SKILL_PACK_FULL },
    { name: 'extra-two', dir: 'extra-two' },
    { name: SKILL_CRAFT_NAME, dir: SKILL_CRAFT_NAME },
    { name: SKILL_PRECISION_NAME, dir: SKILL_PRECISION_NAME },
    { name: 'extra-one', dir: 'extra-one' },
    { name: SKILL_NAME, dir: SKILL_NAME },
  ])

  await withSkillPackEnv(SKILL_PACK_FULL, async () => {
    const loaded = loadBundledSkills({ skillsRoot: root, manifestPath })
    assert.deepEqual(loaded.warnings, [])
    assert.deepEqual(loaded.skills.map((skill) => skill.name), [SKILL_NAME, SKILL_PRECISION_NAME, SKILL_CRAFT_NAME, SKILL_PRODUCTION_NAME, 'extra-two', 'extra-one'])
    assert.deepEqual(loaded.skills.map((skill) => skill.rank), [SKILL_RANK, SKILL_PRECISION_RANK, SKILL_CRAFT_RANK, SKILL_PRODUCTION_RANK, SKILL_PRODUCTION_RANK + 1, SKILL_PRODUCTION_RANK + 2])
    assert.ok(loaded.skills.every((skill, index) => index === 0 || skill.rank > loaded.skills[index - 1].rank))
    const provider = createBundledSkillProvider({ skillsRoot: root, manifestPath })
    const listed = await provider.list({})
    assert.deepEqual(listed.map((item) => item.name), [SKILL_NAME, SKILL_PRECISION_NAME, SKILL_CRAFT_NAME, SKILL_PRODUCTION_NAME, 'extra-two', 'extra-one'])
    assert.deepEqual(listed.map((item) => item.rank), loaded.skills.map((skill) => skill.rank))
    assert.equal((await provider.get()).name, SKILL_NAME, 'no-argument get still returns core even when manifest is reordered')
    assert.equal((await provider.get('extra-one')).name, 'extra-one')
  })

  await withSkillPackEnv(undefined, async () => {
    const loaded = loadBundledSkills({ skillsRoot: root, manifestPath })
    assert.deepEqual(loaded.warnings, [])
    assert.deepEqual(loaded.skills.map((skill) => skill.name), [SKILL_NAME, SKILL_PRECISION_NAME, SKILL_CRAFT_NAME, 'extra-two', 'extra-one'])
    assert.deepEqual(loaded.skills.map((skill) => skill.rank), [SKILL_RANK, SKILL_PRECISION_RANK, SKILL_CRAFT_RANK, SKILL_PRODUCTION_RANK + 1, SKILL_PRODUCTION_RANK + 2])
    assert.ok(loaded.skills.every((skill, index) => index === 0 || skill.rank > loaded.skills[index - 1].rank))
    assert.equal((await createBundledSkillProvider({ skillsRoot: root, manifestPath }).get()).name, SKILL_NAME)
  })
})

test('bad skills are isolated: bad frontmatter, missing dirs, duplicates, escapes and long descriptions are skipped', async (t) => {
  const root = tempRoot(t)
  writeSkill(root, 'core', { name: SKILL_NAME, description: 'Core skill for isolation test.', body: '# Core body' })
  writeSkill(root, 'good', { name: 'good', description: 'Good extra skill that should survive.', body: '# Good body' })
  writeSkill(root, 'dupe-a', { name: 'dupe', description: 'First duplicate skill.', body: '# Dupe A' })
  writeSkill(root, 'dupe-b', { name: 'dupe', description: 'Second duplicate skill.', body: '# Dupe B' })
  writeSkill(root, 'bad-frontmatter', { raw: '# Missing frontmatter\n' })
  writeSkill(root, 'long', { name: 'long', description: 'x'.repeat(SKILL_DESCRIPTION_MAX_LENGTH), body: '# Too long' })
  writeSkill(root, 'mismatch', { name: 'other-name', description: 'Frontmatter name differs from manifest.', body: '# Mismatch' })
  const outside = path.join(path.dirname(root), `${path.basename(root)}-outside`)
  mkdirSync(outside, { recursive: true })
  writeFileSync(path.join(outside, 'SKILL.md'), '---\nname: outside\ndescription: Outside skill.\n---\n', 'utf8')
  t.after(() => rmSync(outside, { recursive: true, force: true }))
  const manifestPath = writeManifest(root, [
    { name: 'good', dir: 'good' },
    { name: SKILL_NAME, dir: 'core' },
    { name: 'missing', dir: 'missing-dir' },
    { name: 'bad-frontmatter', dir: 'bad-frontmatter' },
    { name: 'dupe', dir: 'dupe-a' },
    { name: 'dupe', dir: 'dupe-b' },
    { name: 'outside', dir: '../outside' },
    { name: 'long', dir: 'long' },
    { name: 'mismatch', dir: 'mismatch' },
    { name: 'disabled', dir: 'missing-disabled-dir', enabled: false },
  ])
  const warnings = []
  const loaded = loadBundledSkills({ skillsRoot: root, manifestPath, warn: (message) => warnings.push(message) })
  assert.deepEqual(loaded.skills.map((skill) => skill.name), [SKILL_NAME, 'good', 'dupe'])
  const warningText = warnings.join('\n')
  assert.match(warningText, /missing-dir/)
  assert.match(warningText, /bad-frontmatter/)
  assert.match(warningText, /duplicate skill name "dupe"/)
  assert.match(warningText, /\.\.\/outside|stay inside skills/)
  assert.match(warningText, /description is 500 chars/)
  assert.match(warningText, /does not match manifest name/)
  assert.ok(!warningText.includes('missing-disabled-dir'), 'disabled entries are skipped without warnings')

  const provider = createBundledSkillProvider({ skillsRoot: root, manifestPath })
  assert.ok(provider, 'provider must still mount when some skills are bad')
  const listed = await provider.list({})
  assert.deepEqual(listed.map((item) => item.name), [SKILL_NAME, 'good', 'dupe'])
  assert.ok(listed.every((item, index) => index === 0 || item.rank >= listed[0].rank))
  assert.equal((await provider.get('good')).content.includes('# Good body'), true)
  assert.equal((await provider.get('missing')), undefined)
  assert.equal(await provider.get('short-name'), undefined)
  const goodDef = await provider.get('good')
  assert.equal(goodDef.name, 'good')
  assert.ok(goodDef.resourceBase.path.endsWith('/good'))
})

test('missing or invalid manifest falls back to core only, without throwing and even with the full pack requested', async (t) => {
  for (const mode of ['missing', 'invalid']) {
    for (const packEnv of [undefined, SKILL_PACK_FULL]) {
      await withSkillPackEnv(packEnv, async () => {
        const root = tempRoot(t)
        writeSkill(root, SKILL_NAME, { name: SKILL_NAME, description: 'Fallback core skill.', body: '# Fallback core' })
        if (mode === 'invalid') writeFileSync(path.join(root, 'manifest.json'), '{ not valid json', 'utf8')
        const warnings = []
        const loaded = loadBundledSkills({ skillsRoot: root, warn: (message) => warnings.push(message) })
        assert.deepEqual(loaded.skills.map((skill) => skill.name), [SKILL_NAME], `${mode}/${packEnv}`)
        assert.equal(loaded.skills[0].rank, SKILL_RANK)
        assert.match(warnings.join('\n'), /falling back to core skill/)
        const provider = createBundledSkillProvider({ skillsRoot: root })
        assert.ok(provider)
        assert.deepEqual((await provider.list({})).map((item) => item.name), [SKILL_NAME])
        assert.equal((await provider.get(SKILL_NAME)).name, SKILL_NAME)
        assert.equal((await provider.get()).name, SKILL_NAME, 'legacy get() returns core fallback')
        assert.equal(await provider.get(SKILL_PRECISION_NAME), undefined)
        assert.equal(await provider.get(SKILL_CRAFT_NAME), undefined)
        assert.equal(await provider.get(SKILL_PRODUCTION_NAME), undefined)
      })
    }
  }
})

test('empty/disabled/inaccessible skill roots safely yield no provider', async (t) => {
  await withSkillPackEnv(undefined, async () => {
    const root = tempRoot(t)
    writeSkill(root, SKILL_NAME, { name: SKILL_NAME, description: 'Disabled core skill.', body: '# Disabled' })
    writeManifest(root, [{ name: SKILL_NAME, dir: SKILL_NAME, enabled: false }])
    assert.equal(createBundledSkillProvider({ skillsRoot: root }), null)
    const missingRoot = path.join(root, 'does-not-exist')
    const warnings = []
    const loaded = loadBundledSkills({ skillsRoot: missingRoot, warn: (message) => warnings.push(message) })
    assert.deepEqual(loaded.skills, [])
    assert.match(warnings.join('\n'), /falling back to core skill/)
    assert.equal(createBundledSkillProvider({ skillsRoot: missingRoot }), null)
  })
})

test('registerBundledSkill mounts a provider and never throws into the loader', async () => {
  await withSkillPackEnv(undefined, async () => {
    const warns = []
    const providers = []
    const goodCtx = {
      logger: { warn: (message) => warns.push(message) },
      inject(deps, callback) { callback(this) },
      skills: { registerProvider(factory) { providers.push(factory()) } },
    }
    assert.doesNotThrow(() => registerBundledSkill(goodCtx))
    assert.equal(providers.length, 1)
    assert.equal(providers[0].name, SKILL_PROVIDER)
    const listed = await providers[0].list({})
    assert.deepEqual(listed.map((item) => item.name), DEFAULT_NAMES)
    assert.deepEqual(warns, [])

    const brokenWarns = []
    const brokenCtx = {
      logger: { warn: (message) => brokenWarns.push(message) },
      inject(deps, callback) { callback(this) },
      skills: { registerProvider() { throw new Error('registry offline') } },
    }
    assert.doesNotThrow(() => registerBundledSkill(brokenCtx))
    assert.match(brokenWarns.join('\n'), /could not register bundled skill provider: registry offline/)
    assert.match(brokenWarns.join('\n'), /tools remain available/)

    const throwingWarns = []
    const throwingCtx = { logger: { warn: (message) => throwingWarns.push(message) }, inject() { throw new Error('inject unavailable') } }
    assert.doesNotThrow(() => registerBundledSkill(throwingCtx))
    assert.match(throwingWarns.join('\n'), /skill registration failed: inject unavailable/)
  })
})
