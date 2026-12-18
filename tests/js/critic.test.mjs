import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, cp, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CRITIC_RUBRIC_VERSION,
  CRITIC_SCHEMA_VERSION,
  criticPrepareAction,
  criticRecordAction,
  criticSummary,
  criticVerdictsPath,
  listCriticPackets,
  prepareCriticPacket,
  readCriticVerdicts,
  recordCriticVerdict,
  validateCriticVerdict,
  verifyCriticPacketIntegrity,
} from '../../src/critic.js'
import { normalizeConfig } from '../../src/config.js'

const REPO = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const REFERENCE_IMAGE = path.join(REPO, 'examples', 'desk-lamp', 'reference', 'nook01_01_hero_three_quarter.png')
const RENDER_IMAGE = path.join(REPO, 'examples', 'desk-lamp', 'reference', 'nook01_02_front.png')
const SECRETS = ['SECRET_TITLE_7f3a', 'SECRET_PLAN_7f3a', 'SECRET_BUILD_7f3a', 'SECRET_LEDGER_7f3a', 'SECRET_LABEL_7f3a']

async function makeCriticProject(root) {
  await mkdir(path.join(root, 'references'), { recursive: true })
  await mkdir(path.join(root, 'renders', 'iter-01'), { recursive: true })
  await mkdir(path.join(root, 'reviews'), { recursive: true })
  await copyFile(REFERENCE_IMAGE, path.join(root, 'references', 'image-01.png'))
  await copyFile(RENDER_IMAGE, path.join(root, 'renders', 'iter-01', 'iso.png'))
  await writeFile(path.join(root, 'references', 'reference.json'), JSON.stringify({
    sources: [{ id: 'image-01', type: 'image', path: 'references/image-01.png' }],
    derived: { frames: [], closeups: [], videoSheets: [] },
  }))
  await writeFile(path.join(root, 'project.json'), JSON.stringify({ schemaVersion: 1, title: 'SECRET_TITLE_7f3a', iteration: 1 }))
  await writeFile(path.join(root, 'plan.json'), JSON.stringify({ summary: 'SECRET_PLAN_7f3a' }))
  await writeFile(path.join(root, 'build.py'), '# SECRET_BUILD_7f3a\n')
  await writeFile(path.join(root, 'reviews', 'iterations.json'), JSON.stringify({ schemaVersion: 1, entries: [{ summary: 'SECRET_LEDGER_7f3a', defects: [] }] }))
}

function prepareOptions(root, overrides = {}) {
  return {
    rawProjectDir: root,
    config: normalizeConfig({}),
    pairs: [{ reference: 'image-01', render: 'iso', label: 'SECRET_LABEL_7f3a after P0 fix' }],
    ...overrides,
  }
}

function validVerdict() {
  return {
    packetId: 'critic-01',
    reviewer: 'fresh-critic',
    summary: 'Main silhouette matches; one visible detail is missing.',
    defects: [
      { id: 'C1', priority: 'P1', observation: 'Shade sits noticeably lower than in the reference.', evidence: ['reference-01.png', 'render-01.png'], area: 'shade' },
      { priority: 'P3', observation: 'Rim highlight reads slightly hard.', evidence: 'render-01.png' },
    ],
  }
}

test('critic_prepare writes a self-contained hashed packet without builder narrative', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-critic-'))
  try {
    await makeCriticProject(root)
    const result = await criticPrepareAction(prepareOptions(root))
    assert.equal(result.ok, true)
    assert.equal(result.action, 'critic_prepare')
    assert.equal(result.packetId, 'critic-01')
    assert.equal(result.packetDir, path.join(root, 'reviews', 'critic-01'))
    assert.deepEqual(result.files, ['brief.md', 'reference-01.png', 'render-01.png'])
    assert.equal(result.pairs[0].reference, 'reference-01.png')
    assert.equal(result.pairs[0].render, 'render-01.png')
    assert.equal(result.pairs[0].referenceSource, path.join(root, 'references', 'image-01.png'))

    const names = (await readdir(result.packetDir)).sort()
    assert.deepEqual(names, ['brief.md', 'manifest.json', 'reference-01.png', 'render-01.png'])
    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'))
    assert.deepEqual(Object.keys(manifest).sort(), ['brief', 'createdAt', 'files', 'note', 'packetId', 'pairs', 'rubricVersion', 'schemaVersion'])
    assert.equal(manifest.schemaVersion, CRITIC_SCHEMA_VERSION)
    assert.equal(manifest.rubricVersion, CRITIC_RUBRIC_VERSION)
    assert.equal(manifest.packetId, 'critic-01')
    assert.deepEqual(manifest.pairs, [{ index: 1, reference: 'reference-01.png', render: 'render-01.png' }])
    assert.deepEqual(manifest.files.map((file) => file.path), ['brief.md', 'reference-01.png', 'render-01.png'])
    for (const file of manifest.files) {
      assert.equal(path.basename(file.path), file.path, 'manifest file names must stay inside the packet')
      const bytes = await readFile(path.join(result.packetDir, file.path))
      assert.equal(file.bytes, bytes.byteLength)
      assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'))
    }
    assert.deepEqual(
      await readFile(path.join(result.packetDir, 'reference-01.png')),
      await readFile(path.join(root, 'references', 'image-01.png')),
    )
    assert.deepEqual(
      await readFile(path.join(result.packetDir, 'render-01.png')),
      await readFile(path.join(root, 'renders', 'iter-01', 'iso.png')),
    )

    const brief = await readFile(result.briefPath, 'utf8')
    for (const token of ['P0', 'P1', 'P2', 'P3', 'reference-01.png', 'render-01.png', 'critic-01', 'Verdict format', 'not a numeric score']) {
      assert.ok(brief.includes(token), 'brief should mention ' + token)
    }
    const manifestText = await readFile(result.manifestPath, 'utf8')
    for (const secret of [...SECRETS, root]) {
      assert.equal(brief.includes(secret), false, 'brief leaked ' + secret)
      assert.equal(manifestText.includes(secret), false, 'manifest leaked ' + secret)
    }
    for (const builderToken of ['build.py', 'plan.json', 'iterations.json', 'references/image-01.png', 'renders/iter-01']) {
      assert.equal(manifestText.includes(builderToken), false, 'manifest leaked ' + builderToken)
      assert.equal(brief.includes(builderToken), false, 'brief leaked ' + builderToken)
    }

    // A reviewer can copy just this folder elsewhere and verify every hash from the manifest.
    const reviewerRoot = await mkdtemp(path.join(os.tmpdir(), 'ba-critic-reviewer-'))
    try {
      await cp(result.packetDir, reviewerRoot, { recursive: true })
      const copiedManifest = JSON.parse(await readFile(path.join(reviewerRoot, 'manifest.json'), 'utf8'))
      const integrity = await verifyCriticPacketIntegrity(reviewerRoot, copiedManifest)
      assert.deepEqual(integrity, { ok: true, errors: [], files: ['brief.md', 'reference-01.png', 'render-01.png'] })
      const copiedBrief = await readFile(path.join(reviewerRoot, 'brief.md'), 'utf8')
      assert.ok(copiedBrief.includes('critic-01'))
      assert.ok(copiedBrief.includes('render-01.png'))
    } finally { await rm(reviewerRoot, { recursive: true, force: true }) }
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('critic_prepare never overwrites an existing packet and labels do not enter the packet', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-critic-'))
  try {
    await makeCriticProject(root)
    const first = await prepareCriticPacket(root, prepareOptions(root))
    const firstManifest = await readFile(first.manifestPath, 'utf8')
    const firstBrief = await readFile(first.briefPath, 'utf8')
    const second = await prepareCriticPacket(root, prepareOptions(root, {
      pairs: [{ reference: 'image-01', render: 'iso', label: 'another SECRET_LABEL_7f3a' }],
    }))
    assert.equal(first.packetId, 'critic-01')
    assert.equal(second.packetId, 'critic-02')
    assert.equal(await readFile(first.manifestPath, 'utf8'), firstManifest, 'earlier packet manifest changed')
    assert.equal(await readFile(first.briefPath, 'utf8'), firstBrief, 'earlier packet brief changed')
    const packets = await listCriticPackets(root)
    assert.deepEqual(packets.map((packet) => packet.packetId), ['critic-01', 'critic-02'])
    assert.ok(packets.every((packet) => packet.hasVerdict === false))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('validateCriticVerdict accepts a well-formed verdict and rejects malformed or non-blind entries', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-critic-'))
  try {
    await makeCriticProject(root)
    const result = await prepareCriticPacket(root, prepareOptions(root))
    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'))
    const good = validateCriticVerdict(validVerdict(), manifest)
    assert.equal(good.ok, true)
    assert.deepEqual(good.errors, [])
    assert.equal(good.verdict.reviewer, 'fresh-critic')
    assert.equal(good.verdict.defects[0].id, 'C1')
    assert.equal(good.verdict.defects[1].id, 'D-02')
    assert.deepEqual(good.verdict.defects[0].evidence, ['reference-01.png', 'render-01.png'])

    const cases = [
      ['defects missing', { ...validVerdict(), defects: undefined }, /defects must be an array/],
      ['priority invalid', { ...validVerdict(), defects: [{ priority: 'P9', observation: 'x', evidence: 'render-01.png' }] }, /priority must be one of/],
      ['observation missing', { ...validVerdict(), defects: [{ priority: 'P1', evidence: 'render-01.png' }] }, /observation must be a non-empty string/],
      ['observation blank', { ...validVerdict(), defects: [{ priority: 'P1', observation: '  ', evidence: 'render-01.png' }] }, /observation must be a non-empty string/],
      ['evidence empty', { ...validVerdict(), defects: [{ priority: 'P1', observation: 'x', evidence: [] }] }, /evidence must be/],
      ['evidence outside packet', { ...validVerdict(), defects: [{ priority: 'P1', observation: 'x', evidence: 'reviews/compare-01.jpg' }] }, /must name a file inside critic-01/],
      ['evidence traversal', { ...validVerdict(), defects: [{ priority: 'P1', observation: 'x', evidence: '../plan.json' }] }, /must name a file inside critic-01/],
      ['defect unknown field', { ...validVerdict(), defects: [{ priority: 'P1', observation: 'x', evidence: 'render-01.png', reasoning: 'because' }] }, /reasoning is not allowed/],
      ['defect not object', { ...validVerdict(), defects: ['P1'] }, /defects\[0\] must be an object/],
      ['top-level unknown field', { ...validVerdict(), builderNotes: 'ledger says fixed' }, /builderNotes is not allowed/],
      ['observation cites build script', { ...validVerdict(), defects: [{ priority: 'P1', observation: 'build.py says this is intentional', evidence: 'render-01.png' }] }, /builder-side material/],
      ['summary cites ledger', { ...validVerdict(), summary: 'Compared with the ledger from the previous round.' }, /builder-side material/],
      ['wrong packet id', { ...validVerdict(), packetId: 'critic-02' }, /packetId must be "critic-01"/],
      ['bad reviewer', { ...validVerdict(), reviewer: 7 }, /reviewer must be a non-empty string/],
      ['bad summary type', { ...validVerdict(), summary: 7 }, /summary must be a string/],
    ]
    for (const [label, verdict, pattern] of cases) {
      const validation = validateCriticVerdict(verdict, manifest)
      assert.equal(validation.ok, false, label + ' should be rejected')
      assert.match(validation.errors.join(' | '), pattern, label)
    }
    const clean = validateCriticVerdict({ packetId: 'critic-01', defects: [] }, manifest)
    assert.equal(clean.ok, true)
    assert.deepEqual(clean.verdict.defects, [])
    assert.equal(clean.verdict.reviewer, 'independent-critic')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('critic_record validates, stores and replaces a verdict without modifying the packet', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-critic-'))
  try {
    await makeCriticProject(root)
    const prepared = await criticPrepareAction(prepareOptions(root))
    const before = await readdir(prepared.packetDir)

    const rejected = await recordCriticVerdict(root, 'critic-01', { ...validVerdict(), defects: [{ priority: 'P1', observation: 'x', evidence: 'reviews/compare-01.jpg' }] })
      .then(() => null, (error) => error)
    assert.ok(rejected instanceof Error)
    assert.match(rejected.message, /Critic verdict validation failed/)
    assert.match(rejected.message, /must name a file inside critic-01/)
    assert.equal(await readCriticVerdicts(root), null, 'invalid verdict must not create the verdict store')

    const recorded = await criticRecordAction({ rawProjectDir: root, packet: 'critic-01', verdict: validVerdict() })
    assert.equal(recorded.ok, true)
    assert.equal(recorded.action, 'critic_record')
    assert.equal(recorded.packetId, 'critic-01')
    assert.equal(recorded.verdictPath, criticVerdictsPath(root))
    assert.equal(recorded.replaced, false)
    assert.deepEqual(recorded.counts, { total: 2, byPriority: { P0: 0, P1: 1, P2: 0, P3: 1 } })
    assert.equal(recorded.entry.reviewer, 'fresh-critic')
    assert.equal(recorded.entry.defects[0].id, 'C1')
    assert.equal(recorded.entry.defects[1].id, 'D-02')
    assert.equal(recorded.entry.manifestSha256, createHash('sha256').update(await readFile(prepared.manifestPath)).digest('hex'))

    const stored = JSON.parse(await readFile(recorded.verdictPath, 'utf8'))
    assert.equal(stored.schemaVersion, 1)
    assert.equal(stored.entries.length, 1)
    assert.deepEqual(stored.entries[0], recorded.entry)
    assert.deepEqual((await readdir(prepared.packetDir)).sort(), before.sort(), 'record must not write into the packet')

    const again = await recordCriticVerdict(root, 'critic-01', { ...validVerdict(), defects: [] })
    assert.equal(again.replaced, true)
    assert.deepEqual(again.counts, { total: 0, byPriority: { P0: 0, P1: 0, P2: 0, P3: 0 } })
    assert.equal((await readCriticVerdicts(root)).entries.length, 1)

    const summary = await criticSummary(root)
    assert.equal(summary.packets, 1)
    assert.equal(summary.verdicts, 1)
    assert.equal(summary.latestVerdict.packetId, 'critic-01')
    assert.deepEqual(summary.latestVerdict.counts, { total: 0, byPriority: { P0: 0, P1: 0, P2: 0, P3: 0 } })
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('critic_record rejects tampered, extra, missing or unknown packets', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-critic-'))
  try {
    await makeCriticProject(root)
    const first = await prepareCriticPacket(root, prepareOptions(root))
    await writeFile(first.briefPath, (await readFile(first.briefPath, 'utf8')) + '\ntampered\n')
    const tampered = await recordCriticVerdict(root, 'critic-01', validVerdict()).then(() => null, (error) => error)
    assert.ok(tampered instanceof Error)
    assert.match(tampered.message, /not intact/)
    assert.match(tampered.message, /sha256 mismatch for "brief\.md"/)

    const second = await prepareCriticPacket(root, prepareOptions(root))
    await writeFile(path.join(second.packetDir, 'notes.md'), 'extra reviewer notes')
    const extra = await recordCriticVerdict(root, 'critic-02', validVerdict()).then(() => null, (error) => error)
    assert.ok(extra instanceof Error)
    assert.match(extra.message, /unexpected file "notes\.md"/)

    const third = await prepareCriticPacket(root, prepareOptions(root))
    await rm(path.join(third.packetDir, 'render-01.png'))
    const missing = await recordCriticVerdict(root, 'critic-03', validVerdict()).then(() => null, (error) => error)
    assert.ok(missing instanceof Error)
    assert.match(missing.message, /not intact/)
    assert.match(missing.message, /missing packet file "render-01\.png"/)

    await assert.rejects(() => recordCriticVerdict(root, 'critic-99', validVerdict()), /not found/)
    await assert.rejects(() => recordCriticVerdict(root, 'not-a-packet', validVerdict()), /packet must be a critic packet id/)
    assert.equal(await readCriticVerdicts(root), null)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('critic_prepare validates pair input and pair count', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-critic-'))
  try {
    await makeCriticProject(root)
    await assert.rejects(() => criticPrepareAction({ rawProjectDir: root, pairs: [] }), /needs pairs/)
    await assert.rejects(
      () => criticPrepareAction({ rawProjectDir: root, pairs: Array.from({ length: 7 }, () => ({ reference: 'image-01', render: 'iso' })) }),
      /at most 6 pairs/,
    )
    await assert.rejects(
      () => criticPrepareAction({ rawProjectDir: root, pairs: ['nope'] }),
      /pairs\[0\] must be an object/,
    )
    await assert.rejects(
      () => criticPrepareAction({ rawProjectDir: root, pairs: [{ reference: 'image-99', render: 'iso' }] }),
      /Unknown reference 'image-99'/,
    )
    assert.deepEqual(await readdir(path.join(root, 'reviews')), ['iterations.json'], 'failed prepares must not leave critic dirs')
  } finally { await rm(root, { recursive: true, force: true }) }
})
