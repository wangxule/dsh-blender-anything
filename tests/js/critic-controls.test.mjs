import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CRITIC_PROVENANCE_FILE,
  CRITIC_PROVENANCE_SCHEMA_VERSION,
  MAX_CRITIC_CONTROLS,
  MAX_CRITIC_PAIRS,
  criticPrepareAction,
  criticProvenancePath,
  criticRecordAction,
  criticSummary,
  criticVerdictsPath,
  getCriticProvenance,
  listCriticPackets,
  prepareCriticPacket,
  readCriticProvenance,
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
const PAIR_TEMPLATES = [
  { reference: 'image-01', render: 'iso' },
  { reference: 'image-02', render: 'front' },
]

async function makeCriticProject(root) {
  await mkdir(path.join(root, 'references'), { recursive: true })
  await mkdir(path.join(root, 'renders', 'iter-01'), { recursive: true })
  await mkdir(path.join(root, 'reviews'), { recursive: true })
  await copyFile(REFERENCE_IMAGE, path.join(root, 'references', 'image-01.png'))
  await copyFile(RENDER_IMAGE, path.join(root, 'references', 'image-02.png'))
  await copyFile(RENDER_IMAGE, path.join(root, 'renders', 'iter-01', 'iso.png'))
  await copyFile(REFERENCE_IMAGE, path.join(root, 'renders', 'iter-01', 'front.png'))
  await writeFile(path.join(root, 'references', 'reference.json'), JSON.stringify({
    sources: [
      { id: 'image-01', type: 'image', path: 'references/image-01.png' },
      { id: 'image-02', type: 'image', path: 'references/image-02.png' },
    ],
    derived: { frames: [], closeups: [], videoSheets: [] },
  }))
  await writeFile(path.join(root, 'project.json'), JSON.stringify({ schemaVersion: 1, title: 'SECRET_TITLE_7f3a', iteration: 1 }))
  await writeFile(path.join(root, 'plan.json'), JSON.stringify({ summary: 'SECRET_PLAN_7f3a' }))
  await writeFile(path.join(root, 'build.py'), '# SECRET_BUILD_7f3a\n')
  await writeFile(path.join(root, 'reviews', 'iterations.json'), JSON.stringify({ schemaVersion: 1, entries: [{ summary: 'SECRET_LEDGER_7f3a', defects: [] }] }))
}

function realPairs(count, label = 'SECRET_LABEL_7f3a') {
  return Array.from({ length: count }, (_, index) => ({ ...PAIR_TEMPLATES[index % PAIR_TEMPLATES.length], label: `${label} ${index + 1}` }))
}

function prepareOptions(root, overrides = {}) {
  return { rawProjectDir: root, config: normalizeConfig({}), pairs: realPairs(2), ...overrides }
}

async function withTempProject(fn) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-critic-prov-'))
  try {
    await makeCriticProject(root)
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function fileSha256(file) {
  return sha256(await readFile(file))
}

async function manifestOf(prepared) {
  return JSON.parse(await readFile(prepared.manifestPath, 'utf8'))
}

function controlEntry(provenance) {
  return provenance.pairs.find((pair) => pair.kind === 'control')
}

function verdictFor(packetId, defects = [], extra = {}) {
  return { packetId, reviewer: 'fresh-reviewer', defects, ...extra }
}

function def(priority, evidence, id) {
  return { priority, observation: `Observed ${priority} visible difference.`, evidence, ...(id ? { id } : {}) }
}

test('default 2 real pairs inserts one hidden control pair with provenance kept outside the packet', async () => {
  await withTempProject(async (root) => {
    const prepared = await prepareCriticPacket(root, { pairs: realPairs(2), config: normalizeConfig({}) })
    assert.equal(prepared.packetId, 'critic-01')
    assert.equal(prepared.realPairCount, 2)
    assert.equal(prepared.controlCount, 1)
    assert.deepEqual(prepared.warnings, [])
    assert.equal(prepared.manifest.pairs.length, 3)
    assert.deepEqual(prepared.manifest.pairs.map((pair) => pair.index), [1, 2, 3])
    for (const pair of prepared.manifest.pairs) assert.deepEqual(Object.keys(pair).sort(), ['index', 'reference', 'render'])

    const names = (await readdir(prepared.packetDir)).sort()
    assert.deepEqual(names, ['brief.md', 'manifest.json', 'reference-01.png', 'reference-02.png', 'reference-03.png', 'render-01.png', 'render-02.png', 'render-03.png'])
    assert.equal(names.includes(CRITIC_PROVENANCE_FILE), false, 'provenance must not be copied into the packet')
    const integrity = await verifyCriticPacketIntegrity(prepared.packetDir, prepared.manifest)
    assert.equal(integrity.ok, true)
    assert.deepEqual(integrity.files, ['brief.md', 'reference-01.png', 'render-01.png', 'reference-02.png', 'render-02.png', 'reference-03.png', 'render-03.png'])

    const provenancePath = criticProvenancePath(root)
    assert.equal(provenancePath, path.join(root, 'reviews', CRITIC_PROVENANCE_FILE))
    assert.equal(prepared.provenancePath, provenancePath)
    assert.equal(path.dirname(provenancePath), path.join(root, 'reviews'))
    assert.equal(provenancePath.startsWith(prepared.packetDir + path.sep), false)
    assert.equal(await fileSha256(prepared.manifestPath), prepared.provenance.manifestSha256)

    const provenance = await getCriticProvenance(root, prepared.packetId)
    assert.deepEqual(provenance, prepared.provenance)
    assert.equal(provenance.schemaVersion, CRITIC_PROVENANCE_SCHEMA_VERSION)
    assert.equal(provenance.packetId, 'critic-01')
    assert.equal(provenance.createdAt, prepared.manifest.createdAt)
    assert.equal(provenance.manifestCreatedAt, prepared.manifest.createdAt)
    assert.equal(provenance.realPairCount, 2)
    assert.equal(provenance.controlCount, 1)
    assert.equal(provenance.totalPairCount, 3)
    assert.equal(provenance.manifestSha256, await fileSha256(prepared.manifestPath))
    assert.equal(provenance.controlsRequested, null)
    assert.equal(provenance.controlsDefaulted, true)
    assert.deepEqual(provenance.pairs.map((pair) => pair.kind), ['real', 'control', 'real'])
    assert.deepEqual(provenance.pairs.map((pair) => pair.index), [1, 2, 3])
    const control = controlEntry(provenance)
    assert.equal(control.index, 2)
    assert.equal(control.reference, 'reference-02.png')
    assert.equal(control.render, 'render-02.png')
    assert.equal(control.sourcePairIndex, 3, 'control source must be the manifest position of a real pair')
    assert.equal(control.sourceFile, path.join(root, 'references', 'image-02.png'))
    assert.equal(control.sourceSha256, await fileSha256(control.sourceFile))
    assert.equal(control.sourceBytes, (await readFile(control.sourceFile)).byteLength)
    assert.equal(provenance.controls.length, 1)
    assert.equal(provenance.controls[0].index, control.index)
    assert.equal(provenance.controls[0].sourceFile, control.sourceFile)
    assert.equal(provenance.controls[0].sourceSha256, control.sourceSha256)
    assert.equal(provenance.pairs[control.sourcePairIndex - 1].kind, 'real')

    const sourceBytes = await readFile(control.sourceFile)
    const controlReferenceBytes = await readFile(path.join(prepared.packetDir, control.reference))
    const controlRenderBytes = await readFile(path.join(prepared.packetDir, control.render))
    assert.deepEqual(controlReferenceBytes, sourceBytes)
    assert.deepEqual(controlRenderBytes, sourceBytes)
    assert.deepEqual(controlReferenceBytes, controlRenderBytes)
    assert.deepEqual(await readFile(path.join(prepared.packetDir, 'reference-01.png')), await readFile(REFERENCE_IMAGE))
    assert.deepEqual(await readFile(path.join(prepared.packetDir, 'render-01.png')), await readFile(RENDER_IMAGE))

    const brief = await readFile(prepared.briefPath, 'utf8')
    const manifestText = await readFile(prepared.manifestPath, 'utf8')
    for (const text of [brief, manifestText]) {
      assert.equal(/control/i.test(text), false, 'packet text leaked a control marker')
      assert.equal(/controlId/i.test(text), false, 'packet text leaked a controlId marker')
      for (const secret of [...SECRETS, root]) assert.equal(text.includes(secret), false, 'packet text leaked ' + secret)
    }
    for (const name of names) assert.equal(/control/i.test(name), false, 'packet file name leaked a control marker: ' + name)
    for (const pair of prepared.pairs) {
      assert.equal(Object.hasOwn(pair, 'kind'), false)
      assert.equal(Object.hasOwn(pair, 'controlId'), false)
      assert.equal(/control/i.test(JSON.stringify(pair)), false, 'prepare pair summary leaked a control marker')
    }
    const controlPairSummary = prepared.pairs.find((pair) => pair.index === control.index)
    assert.equal(controlPairSummary.label, 'Pair 2', 'control pairs use a neutral label')
    for (const secret of SECRETS) assert.equal(JSON.stringify(controlPairSummary).includes(secret), false, 'control pair summary leaked ' + secret)
    for (const pair of prepared.manifest.pairs) {
      assert.ok(brief.includes(pair.reference))
      assert.ok(brief.includes(pair.render))
    }
  })
})

test('control defaults follow real pair count and never replace real pairs', async () => {
  await withTempProject(async (root) => {
    const one = await prepareCriticPacket(root, { pairs: realPairs(1), config: normalizeConfig({}) })
    assert.equal(one.controlCount, 0)
    assert.equal(one.realPairCount, 1)
    assert.deepEqual(one.warnings, [])
    assert.equal(one.manifest.pairs.length, 1)
    const oneProv = await getCriticProvenance(root, one.packetId)
    assert.equal(oneProv.controlCount, 0)
    assert.equal(oneProv.realPairCount, 1)
    assert.equal(oneProv.controlsDefaulted, true)
    assert.deepEqual(oneProv.controls, [])

    const two = await prepareCriticPacket(root, { pairs: realPairs(2), config: normalizeConfig({}) })
    assert.equal(two.controlCount, 1)
    assert.equal(two.manifest.pairs.length, 3)

    const seven = await prepareCriticPacket(root, { pairs: realPairs(7), config: normalizeConfig({}) })
    assert.equal(seven.realPairCount, 7)
    assert.equal(seven.controlCount, 1)
    assert.equal(seven.manifest.pairs.length, 8)
    assert.deepEqual(seven.warnings, [])
    const sevenProv = await getCriticProvenance(root, seven.packetId)
    assert.equal(sevenProv.pairs.filter((pair) => pair.kind === 'real').length, 7)
    assert.equal(sevenProv.pairs.filter((pair) => pair.kind === 'control').length, 1)

    const eight = await prepareCriticPacket(root, { pairs: realPairs(8), config: normalizeConfig({}) })
    assert.equal(eight.realPairCount, 8)
    assert.equal(eight.controlCount, 0)
    assert.equal(eight.manifest.pairs.length, 8)
    assert.equal(eight.warnings.length, 1)
    assert.match(eight.warnings[0], /8 real pairs/)
    assert.match(eight.warnings[0], /never replaced|No control pair/)
    const eightProv = await getCriticProvenance(root, eight.packetId)
    assert.equal(eightProv.controlCount, 0)
    assert.equal(eightProv.realPairCount, 8)
    assert.deepEqual(eightProv.pairs.map((pair) => pair.kind), Array(8).fill('real'))
    assert.deepEqual(eightProv.controls, [])
    assert.deepEqual(eightProv.warnings, eight.warnings)

    const eightExplicit = await prepareCriticPacket(root, { pairs: realPairs(8), controls: 0, config: normalizeConfig({}) })
    assert.equal(eightExplicit.controlCount, 0)
    assert.deepEqual(eightExplicit.warnings, [])
    const eightExplicitProv = await getCriticProvenance(root, eightExplicit.packetId)
    assert.equal(eightExplicitProv.controlsDefaulted, false)
    assert.equal(eightExplicitProv.controlsRequested, 0)

    const store = await readCriticProvenance(root)
    assert.deepEqual(Object.keys(store.packets), ['critic-01', 'critic-02', 'critic-03', 'critic-04', 'critic-05'])
    for (const packetId of Object.keys(store.packets)) {
      assert.equal(store.packets[packetId].manifestSha256, await fileSha256(path.join(root, 'reviews', packetId, 'manifest.json')))
    }
  })
})

test('explicit controls 0-2 work and invalid or over-capacity requests fail without leaving packet dirs', async () => {
  await withTempProject(async (root) => {
    const before = (await readdir(path.join(root, 'reviews'))).sort()
    for (const controls of [-1, 3, 1.5, '1', null, true]) {
      await assert.rejects(
        () => prepareCriticPacket(root, { pairs: realPairs(2), controls, config: normalizeConfig({}) }),
        /controls must be an integer between 0 and 2/,
        'controls=' + String(controls),
      )
    }
    for (const [count, controls] of [[7, 2], [8, 1], [8, 2]]) {
      await assert.rejects(
        () => prepareCriticPacket(root, { pairs: realPairs(count), controls, config: normalizeConfig({}) }),
        /at most 8 pairs/,
        `${count} real + ${controls} control`,
      )
    }
    await assert.rejects(
      () => prepareCriticPacket(root, { pairs: realPairs(9), controls: 0, config: normalizeConfig({}) }),
      /at most 8 pairs/,
    )
    assert.deepEqual((await readdir(path.join(root, 'reviews'))).sort(), before, 'failed prepares must not leave packet dirs')
    assert.equal(await readCriticProvenance(root), null, 'failed prepares must not write provenance')
    assert.equal(MAX_CRITIC_PAIRS, 8)
    assert.equal(MAX_CRITIC_CONTROLS, 2)

    const zero = await prepareCriticPacket(root, { pairs: realPairs(2), controls: 0, config: normalizeConfig({}) })
    assert.equal(zero.controlCount, 0)
    assert.equal(zero.manifest.pairs.length, 2)
    assert.deepEqual((await getCriticProvenance(root, zero.packetId)).controls, [])

    const small = await prepareCriticPacket(root, { pairs: realPairs(1), controls: 1, config: normalizeConfig({}) })
    assert.equal(small.realPairCount, 1)
    assert.equal(small.controlCount, 1)
    assert.equal(small.manifest.pairs.length, 2)
    const smallProv = await getCriticProvenance(root, small.packetId)
    assert.deepEqual(smallProv.pairs.map((pair) => pair.kind), ['real', 'control'])
    assert.equal(controlEntry(smallProv).sourcePairIndex, 1)
    assert.equal(controlEntry(smallProv).sourceFile, path.join(root, 'references', 'image-01.png'))

    const double = await prepareCriticPacket(root, { pairs: realPairs(2), controls: 2, config: normalizeConfig({}) })
    assert.equal(double.controlCount, 2)
    assert.equal(double.manifest.pairs.length, 4)
    const doubleProv = await getCriticProvenance(root, double.packetId)
    assert.deepEqual(doubleProv.pairs.map((pair) => pair.kind), ['real', 'control', 'real', 'control'])
    const controls = doubleProv.pairs.filter((pair) => pair.kind === 'control')
    assert.equal(controls.length, 2)
    assert.equal(controls[0].index, 2)
    assert.equal(controls[0].sourcePairIndex, 1)
    assert.equal(controls[0].sourceFile, path.join(root, 'references', 'image-01.png'))
    assert.equal(controls[1].index, 4)
    assert.equal(controls[1].sourcePairIndex, 3)
    assert.equal(controls[1].sourceFile, path.join(root, 'references', 'image-02.png'))
    for (const control of controls) {
      const expected = await readFile(control.sourceFile)
      assert.deepEqual(await readFile(path.join(double.packetDir, control.reference)), expected)
      assert.deepEqual(await readFile(path.join(double.packetDir, control.render)), expected)
    }

    const full = await prepareCriticPacket(root, { pairs: realPairs(6), controls: 2, config: normalizeConfig({}) })
    assert.equal(full.realPairCount, 6)
    assert.equal(full.controlCount, 2)
    assert.equal(full.manifest.pairs.length, 8)
    await assert.rejects(() => criticPrepareAction(prepareOptions(root, { pairs: realPairs(7), controls: 2 })), /at most 8 pairs/)
  })
})

test('control pairs are copied into the packet and covered by manifest integrity', async () => {
  await withTempProject(async (root) => {
    const prepared = await prepareCriticPacket(root, { pairs: realPairs(2), config: normalizeConfig({}) })
    const provenance = await getCriticProvenance(root, prepared.packetId)
    const control = controlEntry(provenance)
    const manifest = await manifestOf(prepared)
    for (const name of [control.reference, control.render]) {
      const info = manifest.files.find((file) => file.path === name)
      assert.ok(info, `manifest.files should cover ${name}`)
      assert.equal(info.sha256, await fileSha256(path.join(prepared.packetDir, name)))
      assert.equal(info.bytes, (await readFile(path.join(prepared.packetDir, name))).byteLength)
    }
    const controlFile = path.join(prepared.packetDir, control.render)
    const original = await readFile(controlFile)
    await writeFile(controlFile, Buffer.concat([original, Buffer.from('tampered')]))
    const integrity = await verifyCriticPacketIntegrity(prepared.packetDir, manifest)
    assert.equal(integrity.ok, false)
    assert.ok(integrity.errors.some((message) => message.includes(`sha256 mismatch for "${control.render}"`)))
    const rejected = await recordCriticVerdict(root, prepared.packetId, verdictFor(prepared.packetId, [def('P3', control.render)])).then(() => null, (error) => error)
    assert.ok(rejected instanceof Error)
    assert.match(rejected.message, /not intact/)
    assert.equal(await readCriticVerdicts(root), null)

    await writeFile(controlFile, original)
    await writeFile(path.join(prepared.packetDir, 'control-map.json'), '{}')
    const extra = await verifyCriticPacketIntegrity(prepared.packetDir, manifest)
    assert.equal(extra.ok, false)
    assert.ok(extra.errors.some((message) => message.includes('unexpected file "control-map.json"')))
  })
})

test('P0/P1 defects citing a control pair make critic health unhealthy', async () => {
  await withTempProject(async (root) => {
    const prepared = await prepareCriticPacket(root, { pairs: realPairs(2), config: normalizeConfig({}) })
    const provenance = await getCriticProvenance(root, prepared.packetId)
    const control = controlEntry(provenance)
    const severe = verdictFor(prepared.packetId, [
      def('P0', [control.reference, control.render], 'S0'),
      def('P1', control.render, 'S1'),
      def('P3', 'reference-01.png', 'R3'),
    ], { reviewer: 'blind-reviewer', independent: true, reviewSession: 'sess-severe' })
    const recorded = await recordCriticVerdict(root, prepared.packetId, severe)
    const health = recorded.health
    assert.equal(health.status, 'unhealthy')
    assert.equal(health.ok, false)
    assert.equal(health.controlCount, 1)
    assert.equal(health.realPairCount, 2)
    assert.equal(health.provenanceFound, true)
    assert.equal(health.manifestSha256, provenance.manifestSha256)
    assert.equal(health.flaggedControls.length, 1)
    assert.equal(health.flaggedControls[0].index, 2)
    assert.equal(health.flaggedControls[0].reference, control.reference)
    assert.equal(health.flaggedControls[0].render, control.render)
    assert.deepEqual(health.flaggedControls[0].priorities, ['P0', 'P1'])
    assert.equal(health.flaggedControls[0].defects.length, 2, 'one control pair must be flagged once per defect')
    assert.equal(health.minorFlags.length, 0)
    assert.equal(health.errors.length, 1)
    assert.match(health.errors[0], /falsely reported/)
    assert.equal(health.warnings.length, 0)
    assert.deepEqual(recorded.entry.health, health)
    assert.deepEqual((await readCriticVerdicts(root)).entries[0].health, health)

    const again = await recordCriticVerdict(root, prepared.packetId, verdictFor(prepared.packetId, [def('P1', control.render, 'S1')]))
    assert.equal(again.health.status, 'unhealthy')
    assert.equal(again.health.ok, false)
    assert.deepEqual(again.health.flaggedControls[0].priorities, ['P1'])

    const action = await criticRecordAction({ rawProjectDir: root, packet: prepared.packetId, verdict: verdictFor(prepared.packetId, [def('P0', control.reference, 'S0')]) })
    assert.equal(action.ok, true)
    assert.equal(action.health.status, 'unhealthy')
    assert.equal(action.health.ok, false)
    assert.deepEqual(action.entry.health, action.health)
    assert.match(action.summary, /Control-pair health: unhealthy/)
    const summary = await criticSummary(root)
    assert.equal(summary.latestVerdict.health.status, 'unhealthy')
    assert.equal(summary.latestVerdict.health.ok, false)
    assert.equal(summary.healthByPacket[prepared.packetId].status, 'unhealthy')
    assert.equal(summary.healthByPacket[prepared.packetId].ok, false)
    assert.equal(summary.healthByPacket[prepared.packetId].controlCount, 1)
    assert.equal(summary.healthByPacket[prepared.packetId].flaggedControlCount, 1)
  })
})

test('P2/P3 control citations are minor warnings and keep health healthy', async () => {
  await withTempProject(async (root) => {
    const prepared = await prepareCriticPacket(root, { pairs: realPairs(2), config: normalizeConfig({}) })
    const control = controlEntry(await getCriticProvenance(root, prepared.packetId))
    const recorded = await recordCriticVerdict(root, prepared.packetId, verdictFor(prepared.packetId, [
      def('P2', control.reference, 'M2'),
      def('P3', control.render, 'M3'),
      def('P3', 'reference-01.png', 'R3'),
    ]))
    const health = recorded.health
    assert.equal(health.status, 'healthy')
    assert.equal(health.ok, true)
    assert.equal(health.controlCount, 1)
    assert.deepEqual(health.flaggedControls, [])
    assert.equal(health.minorFlags.length, 1)
    assert.deepEqual(health.minorFlags[0].priorities, ['P2', 'P3'])
    assert.equal(health.minorFlags[0].defects.length, 2)
    assert.equal(health.warnings.length, 1)
    assert.match(health.warnings[0], /minor/)
    assert.deepEqual(health.errors, [])
    assert.equal(recorded.entry.health.status, 'healthy')
    const summary = await criticSummary(root)
    assert.equal(summary.latestVerdict.health.status, 'healthy')
    assert.equal(summary.latestVerdict.health.ok, true)
    assert.equal(summary.healthByPacket[prepared.packetId].ok, true)
  })
})

test('critic prepare -> record -> summary stays healthy when defects cite only real pairs', async () => {
  await withTempProject(async (root) => {
    const prepared = await criticPrepareAction(prepareOptions(root))
    assert.equal(prepared.ok, true)
    assert.equal(prepared.controlCount, 1)
    assert.equal(prepared.realPairCount, 2)
    assert.deepEqual(prepared.warnings, [])
    assert.equal(prepared.provenancePath, criticProvenancePath(root))
    const provenance = await getCriticProvenance(root, prepared.packetId)
    const control = controlEntry(provenance)
    const realRefs = provenance.pairs.filter((pair) => pair.kind === 'real').flatMap((pair) => [pair.reference, pair.render])
    assert.equal(realRefs.length, 4)
    assert.equal(realRefs.includes(control.reference), false)
    const recorded = await criticRecordAction({
      rawProjectDir: root,
      packet: prepared.packetId,
      verdict: verdictFor(prepared.packetId, [
        def('P1', [realRefs[0], realRefs[1]], 'C1'),
        def('P2', realRefs[2], 'C2'),
      ], { reviewer: 'fresh-critic', summary: 'Real-pair defect only.' }),
    })
    assert.equal(recorded.ok, true)
    assert.equal(recorded.health.status, 'healthy')
    assert.equal(recorded.health.ok, true)
    assert.equal(recorded.health.controlCount, 1)
    assert.equal(recorded.health.flaggedControls.length, 0)
    assert.equal(recorded.entry.health.status, 'healthy')
    assert.deepEqual(recorded.entry.defects.map((defect) => defect.id), ['C1', 'C2'])
    assert.equal(recorded.entry.manifestSha256, provenance.manifestSha256)
    assert.equal('independent' in recorded.entry, false)
    assert.equal('reviewSession' in recorded.entry, false)
    assert.equal('binding' in recorded.entry, false)
    assert.equal(recorded.verdictPath, criticVerdictsPath(root))
    assert.equal((await readdir(prepared.packetDir)).includes(CRITIC_PROVENANCE_FILE), false)
    const summary = await criticSummary(root)
    assert.equal(summary.packets, 1)
    assert.equal(summary.verdicts, 1)
    assert.equal(summary.latestPacketId, prepared.packetId)
    assert.equal(summary.latestVerdict.packetId, prepared.packetId)
    assert.equal(summary.latestVerdict.reviewer, 'fresh-critic')
    assert.deepEqual(summary.latestVerdict.counts, { total: 2, byPriority: { P0: 0, P1: 1, P2: 1, P3: 0 } })
    assert.equal(summary.latestVerdict.health.status, 'healthy')
    assert.equal(summary.latestVerdict.health.ok, true)
    assert.equal(summary.latestVerdict.summary, 'Real-pair defect only.')
    assert.equal('independence' in summary.latestVerdict, false)
    assert.deepEqual(summary.healthByPacket[prepared.packetId], {
      packetId: prepared.packetId,
      realPairCount: 2,
      controlCount: 1,
      status: 'healthy',
      ok: true,
      flaggedControlCount: 0,
    })
    const listed = await listCriticPackets(root)
    assert.equal(listed.length, 1)
    assert.equal(listed[0].pairCount, 3)
    assert.equal(listed[0].realPairCount, 2)
    assert.equal(listed[0].controlCount, 1)
    assert.equal(listed[0].health.status, 'healthy')
  })
})

test('no control pair yields health not-tested with ok=false and provenance present', async () => {
  await withTempProject(async (root) => {
    const prepared = await prepareCriticPacket(root, { pairs: realPairs(1), config: normalizeConfig({}) })
    assert.equal(prepared.controlCount, 0)
    const provenance = await getCriticProvenance(root, prepared.packetId)
    assert.equal(provenance.controlCount, 0)
    assert.equal(provenance.controlsDefaulted, true)
    const recorded = await recordCriticVerdict(root, prepared.packetId, verdictFor(prepared.packetId, [def('P3', 'render-01.png')]))
    assert.equal(recorded.health.status, 'not-tested')
    assert.equal(recorded.health.ok, false)
    assert.equal(recorded.health.controlCount, 0)
    assert.equal(recorded.health.realPairCount, 1)
    assert.deepEqual(recorded.health.flaggedControls, [])
    assert.equal(recorded.health.warnings.length, 1)
    assert.match(recorded.health.warnings[0], /No control pairs/)
    assert.deepEqual(recorded.health.errors, [])
    const action = await criticRecordAction({ rawProjectDir: root, packet: prepared.packetId, verdict: verdictFor(prepared.packetId, [def('P3', 'render-01.png')]) })
    assert.equal(action.ok, true)
    assert.equal(action.health.status, 'not-tested')
    assert.match(action.summary, /not-tested/)
    const summary = await criticSummary(root)
    assert.equal(summary.latestVerdict.health.status, 'not-tested')
    assert.equal(summary.healthByPacket[prepared.packetId].controlCount, 0)
    assert.equal(summary.healthByPacket[prepared.packetId].status, 'not-tested')
    assert.equal(summary.healthByPacket[prepared.packetId].ok, false)
  })
})

test('missing, corrupt, mismatched or unmappable provenance yields invalid health', async () => {
  await withTempProject(async (root) => {
    const prepared = await prepareCriticPacket(root, { pairs: realPairs(2), config: normalizeConfig({}) })
    await rm(criticProvenancePath(root))
    assert.equal(await getCriticProvenance(root, prepared.packetId), null)
    const recorded = await recordCriticVerdict(root, prepared.packetId, verdictFor(prepared.packetId, [def('P3', 'render-01.png')]))
    assert.equal(recorded.health.status, 'invalid')
    assert.equal(recorded.health.ok, false)
    assert.equal(recorded.health.controlCount, 0)
    assert.equal(recorded.health.provenanceFound, false)
    assert.match(recorded.health.errors[0], /not found/)
    assert.equal(recorded.entry.health.status, 'invalid')
    const summary = await criticSummary(root)
    assert.equal(summary.latestVerdict.health.status, 'invalid')
    assert.equal(summary.latestVerdict.health.ok, false)
  })

  await withTempProject(async (root) => {
    const prepared = await prepareCriticPacket(root, { pairs: realPairs(2), config: normalizeConfig({}) })
    await writeFile(criticProvenancePath(root), '{ not json')
    await assert.rejects(() => getCriticProvenance(root, prepared.packetId), /Cannot read JSON|critic-provenance/)
    const recorded = await recordCriticVerdict(root, prepared.packetId, verdictFor(prepared.packetId, [def('P3', 'render-01.png')]))
    assert.equal(recorded.health.status, 'invalid')
    assert.equal(recorded.health.ok, false)
    assert.match(recorded.health.errors[0], /unreadable or malformed/)
  })

  await withTempProject(async (root) => {
    const prepared = await prepareCriticPacket(root, { pairs: realPairs(2), config: normalizeConfig({}) })
    const store = await readCriticProvenance(root)
    store.packets[prepared.packetId].manifestSha256 = '0'.repeat(64)
    await writeFile(criticProvenancePath(root), JSON.stringify(store, null, 2) + '\n')
    const recorded = await recordCriticVerdict(root, prepared.packetId, verdictFor(prepared.packetId, [def('P3', 'render-01.png')]))
    assert.equal(recorded.health.status, 'invalid')
    assert.equal(recorded.health.ok, false)
    assert.match(recorded.health.errors[0], /manifestSha256 does not match/)
  })

  await withTempProject(async (root) => {
    const prepared = await prepareCriticPacket(root, { pairs: realPairs(2), config: normalizeConfig({}) })
    const store = await readCriticProvenance(root)
    const record = store.packets[prepared.packetId]
    const control = record.pairs.find((pair) => pair.kind === 'control')
    control.sourcePairIndex = control.index
    await writeFile(criticProvenancePath(root), JSON.stringify(store, null, 2) + '\n')
    const recorded = await recordCriticVerdict(root, prepared.packetId, verdictFor(prepared.packetId, [def('P1', control.render)]))
    assert.equal(recorded.health.status, 'invalid')
    assert.equal(recorded.health.ok, false)
    assert.deepEqual(recorded.health.flaggedControls, [])
    assert.match(recorded.health.errors[0], /real source pair/)
  })
})

test('binding and independence declarations are preserved without forcing them on older verdicts', async () => {
  await withTempProject(async (root) => {
    const prepareBinding = { iteration: 3, lockSha256: 'a'.repeat(64), reviewReportSha256: 'b'.repeat(64), nested: { contract: 'v1', flags: [true, false] } }
    const recordBinding = { iteration: 4, lockSha256: 'c'.repeat(64), reviewReportSha256: 'd'.repeat(64) }
    const prepared = await prepareCriticPacket(root, { pairs: realPairs(2), config: normalizeConfig({}), binding: prepareBinding })
    const provenance = await getCriticProvenance(root, prepared.packetId)
    assert.deepEqual(provenance.binding, prepareBinding)
    assert.notEqual(provenance.binding, prepareBinding, 'stored binding should be a detached copy')
    const rawStore = JSON.parse(await readFile(criticProvenancePath(root), 'utf8'))
    assert.deepEqual(rawStore.packets[prepared.packetId].binding, prepareBinding)
    const rawProvenanceBefore = await readFile(criticProvenancePath(root), 'utf8')
    const recorded = await recordCriticVerdict(root, prepared.packetId, verdictFor(prepared.packetId, [def('P1', 'render-01.png', 'C1')], {
      reviewer: 'independent-alice',
      independent: true,
      reviewSession: 'session-abc-123',
      summary: 'Independent check.',
    }), { binding: recordBinding })
    assert.equal(recorded.health.status, 'healthy')
    assert.equal(recorded.entry.reviewer, 'independent-alice')
    assert.equal(recorded.entry.independent, true)
    assert.equal(recorded.entry.reviewSession, 'session-abc-123')
    assert.deepEqual(recorded.entry.binding, recordBinding)
    const stored = await readCriticVerdicts(root)
    assert.equal(stored.entries[0].independent, true)
    assert.equal(stored.entries[0].reviewSession, 'session-abc-123')
    assert.deepEqual(stored.entries[0].binding, recordBinding)
    assert.equal(await readFile(criticProvenancePath(root), 'utf8'), rawProvenanceBefore, 'recording must not rewrite provenance')
    const summary = await criticSummary(root)
    assert.equal(summary.latestVerdict.independent, true)
    assert.equal(summary.latestVerdict.reviewSession, 'session-abc-123')
    assert.deepEqual(summary.latestVerdict.independence, { independent: true, reviewSession: 'session-abc-123' })
  })

  await withTempProject(async (root) => {
    const prepared = await prepareCriticPacket(root, { pairs: realPairs(1), config: normalizeConfig({}) })
    const manifest = await manifestOf(prepared)
    const withIndependence = validateCriticVerdict({ packetId: 'critic-01', independent: false, reviewSession: '  sess-1  ', defects: [] }, manifest)
    assert.equal(withIndependence.ok, true)
    assert.equal(withIndependence.verdict.independent, false)
    assert.equal(withIndependence.verdict.reviewSession, 'sess-1')
    const legacy = validateCriticVerdict({ packetId: 'critic-01', defects: [] }, manifest)
    assert.equal(legacy.ok, true)
    assert.equal('independent' in legacy.verdict, false)
    assert.equal('reviewSession' in legacy.verdict, false)
    const bad = [
      [{ ...verdictFor('critic-01'), independent: 'yes' }, /independent must be a boolean/],
      [{ ...verdictFor('critic-01'), independent: 1 }, /independent must be a boolean/],
      [{ ...verdictFor('critic-01'), reviewSession: '' }, /reviewSession must be a non-empty string/],
      [{ ...verdictFor('critic-01'), reviewSession: '   ' }, /reviewSession must be a non-empty string/],
      [{ ...verdictFor('critic-01'), reviewSession: 42 }, /reviewSession must be a non-empty string/],
    ]
    for (const [input, pattern] of bad) {
      const result = validateCriticVerdict(input, manifest)
      assert.equal(result.ok, false)
      assert.match(result.errors.join(' | '), pattern)
    }
    const provenanceLeak = validateCriticVerdict({
      packetId: 'critic-01',
      defects: [{ priority: 'P1', observation: 'critic-provenance.json identifies the control pair.', evidence: 'render-01.png' }],
    }, manifest)
    assert.equal(provenanceLeak.ok, false)
    assert.match(provenanceLeak.errors.join(' | '), /builder-side material/)
  })
})

test('concurrent prepares keep every provenance record in the merged store', async () => {
  await withTempProject(async (root) => {
    const prepared = await Promise.all([
      prepareCriticPacket(root, { pairs: realPairs(2), config: normalizeConfig({}) }),
      prepareCriticPacket(root, { pairs: realPairs(2), controls: 2, config: normalizeConfig({}) }),
      prepareCriticPacket(root, { pairs: realPairs(1), config: normalizeConfig({}) }),
    ])
    const ids = prepared.map((item) => item.packetId).sort()
    assert.equal(new Set(ids).size, 3)
    const store = await readCriticProvenance(root)
    assert.deepEqual(Object.keys(store.packets), ids)
    for (const item of prepared) {
      const provenance = await getCriticProvenance(root, item.packetId)
      assert.equal(provenance.manifestSha256, await fileSha256(item.manifestPath))
      assert.equal(provenance.controlCount, item.controlCount)
      assert.equal(provenance.manifestSha256, item.provenance.manifestSha256)
    }
  })
})

test('critic actions pass controls and binding through and merge provenance for multiple packets', async () => {
  await withTempProject(async (root) => {
    const prepareBinding = { iteration: 5, lockSha256: 'lock-5' }
    const first = await criticPrepareAction(prepareOptions(root, { binding: prepareBinding }))
    assert.equal(first.ok, true)
    assert.equal(first.packetId, 'critic-01')
    assert.equal(first.controlCount, 1)
    assert.equal(first.realPairCount, 2)
    assert.equal(first.provenancePath, criticProvenancePath(root))
    assert.deepEqual(first.warnings, [])
    const firstProv = await getCriticProvenance(root, first.packetId)
    assert.deepEqual(firstProv.binding, prepareBinding)
    assert.equal(firstProv.controlCount, 1)

    const second = await criticPrepareAction(prepareOptions(root, { pairs: realPairs(2), controls: 2, binding: { iteration: 6 } }))
    assert.equal(second.ok, true)
    assert.equal(second.packetId, 'critic-02')
    assert.equal(second.controlCount, 2)
    assert.deepEqual(second.manifest.pairs.map((pair) => pair.index), [1, 2, 3, 4])
    assert.equal(/control/i.test(await readFile(second.briefPath, 'utf8')), false)
    assert.equal(/control/i.test(await readFile(second.manifestPath, 'utf8')), false)
    const store = await readCriticProvenance(root)
    assert.deepEqual(Object.keys(store.packets), ['critic-01', 'critic-02'])
    assert.equal(store.packets['critic-01'].manifestSha256, firstProv.manifestSha256)
    assert.equal(store.packets['critic-02'].manifestSha256, await fileSha256(path.join(root, 'reviews', 'critic-02', 'manifest.json')))
    assert.equal(store.packets['critic-01'].controlCount, 1)
    assert.equal(store.packets['critic-02'].controlCount, 2)
    assert.deepEqual(store.packets['critic-02'].binding, { iteration: 6 })

    const recorded = await criticRecordAction({
      rawProjectDir: root,
      packet: second.packetId,
      verdict: verdictFor('critic-02', [def('P2', 'render-02.png', 'M1')], { independent: true, reviewSession: 'sess-2' }),
      binding: { iteration: 6, lockSha256: 'lock-6' },
    })
    assert.equal(recorded.ok, true)
    assert.equal(recorded.health.status, 'healthy')
    assert.equal(recorded.health.controlCount, 2)
    assert.equal(recorded.health.minorFlags.length, 1)
    assert.match(recorded.summary, /healthy/)
    assert.deepEqual(recorded.entry.binding, { iteration: 6, lockSha256: 'lock-6' })
    assert.equal(recorded.entry.independent, true)
    assert.equal(recorded.entry.reviewSession, 'sess-2')
    const summary = await criticSummary(root)
    assert.equal(summary.packets, 2)
    assert.equal(summary.verdicts, 1)
    assert.equal(summary.latestPacketId, 'critic-02')
    assert.equal(summary.latestVerdict.health.status, 'healthy')
    assert.equal(summary.healthByPacket['critic-01'].status, 'not-recorded')
    assert.equal(summary.healthByPacket['critic-01'].controlCount, 1)
    assert.equal(summary.healthByPacket['critic-02'].controlCount, 2)
    assert.equal(summary.healthByPacket['critic-02'].flaggedControlCount, 0)
    assert.equal(summary.latestVerdict.independent, true)
    assert.equal(summary.latestVerdict.reviewSession, 'sess-2')
  })
})
