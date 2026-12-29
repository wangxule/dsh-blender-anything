import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ensureProjectDir, emptyProject, saveProject } from '../../src/project.js'
import { recordIterationLedgerEntry } from '../../src/iteration-ledger.js'
import { handoffAction } from '../../src/handoff.js'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'
import { sha256File } from '../../src/util.js'

async function exists(file) { try { await stat(file); return true } catch { return false } }

test('handoffAction writes numbered hashed snapshots with owner-grouped open defects', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-handoff-'))
  try {
    await ensureProjectDir(dir)
    await saveProject(dir, emptyProject('Handoff fixture'))
    await writeFile(path.join(dir, 'plan.json'), JSON.stringify({ title: 'Handoff fixture' }, null, 2) + '\n', 'utf8')
    await writeFile(path.join(dir, 'build.py'), 'print("handoff fixture")\n', 'utf8')
    await recordIterationLedgerEntry(dir, { iteration: 1, defects: [
      { priority: 'P1', observation: 'shade seam visible', evidence: 'reviews/compare-01.jpg', part: 'shade', owner: 'alice' },
      { priority: '2'.replace('2', 'P2'), observation: 'knob sits low', evidence: 'reviews/compare-01.jpg', owner: 'bob' },
      { priority: 'P3', observation: 'base bevel polish', evidence: 'reviews/compare-01.jpg' },
    ] })
    const projectBefore = await sha256File(path.join(dir, 'project.json'))
    const ledgerBefore = await sha256File(path.join(dir, 'reviews', 'iterations.json'))
    const planBefore = await sha256File(path.join(dir, 'plan.json'))
    const first = await handoffAction({ rawProjectDir: dir, config: normalizeConfig({}) })
    assert.equal(first.ok, true)
    assert.equal(first.handoffId, 'handoff-01')
    assert.equal(first.handoffPath, 'reviews/handoffs/handoff-01.json')
    assert.equal(first.markdownPath, 'reviews/handoffs/handoff-01.md')
    assert.equal(first.openDefects.total, 3)
    assert.equal(first.openDefects.p0p1, 1)
    assert.deepEqual(first.openDefects.owners, ['alice', 'bob'])
    assert.equal(first.openDefects.unowned, 1)
    assert.ok(await exists(path.join(dir, first.handoffPath)))
    assert.ok(await exists(path.join(dir, first.markdownPath)))
    const snapshot = JSON.parse(await readFile(path.join(dir, first.handoffPath), 'utf8'))
    assert.equal(snapshot.kind, 'handoff')
    assert.equal(snapshot.openDefects.counts.total, 3)
    assert.deepEqual(snapshot.openDefects.byOwner, { alice: ['D-01'], bob: ['D-02'] })
    assert.deepEqual(snapshot.openDefects.unowned, ['D-03'])
    assert.ok(Array.isArray(snapshot.artifacts))
    const planArtifact = snapshot.artifacts.find((item) => item.role === 'plan')
    assert.equal(planArtifact.exists, true)
    assert.equal(planArtifact.sha256, await sha256File(path.join(dir, 'plan.json')))
    const buildArtifact = snapshot.artifacts.find((item) => item.role === 'buildScript')
    assert.equal(buildArtifact.path, 'build.py')
    assert.equal(buildArtifact.exists, true)
    assert.equal(buildArtifact.sha256, await sha256File(path.join(dir, 'build.py')))
    assert.ok(Array.isArray(snapshot.limits))
    assert.equal(snapshot.project.title, 'Handoff fixture')
    const markdown = await readFile(path.join(dir, first.markdownPath), 'utf8')
    assert.match(markdown, /# Handoff handoff-01/)
    assert.match(markdown, /alice \(D-01\)/)
    assert.match(markdown, /D-03/)
    assert.match(markdown, /point-in-time snapshot/i)
    assert.equal(await sha256File(path.join(dir, 'project.json')), projectBefore, 'handoffAction must not mutate project.json')
    assert.equal(await sha256File(path.join(dir, 'reviews', 'iterations.json')), ledgerBefore)
    assert.equal(await sha256File(path.join(dir, 'plan.json')), planBefore)
    const second = await handoffAction({ rawProjectDir: dir, config: normalizeConfig({}) })
    assert.equal(second.handoffId, 'handoff-02')
    assert.equal(second.handoffPath, 'reviews/handoffs/handoff-02.json')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('review tool exposes handoff and appends a timeline event without changing evidence files', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-handoff-tool-'))
  try {
    await ensureProjectDir(dir)
    await saveProject(dir, emptyProject('Handoff tool fixture'))
    const review = createTools(normalizeConfig({})).find((tool) => tool.name === 'blender_anything_review')
    assert.equal(review.parameters.properties.action.enum.includes('handoff'), true)
    assert.match(review.description, /action=handoff/)
    const result = await review.execute({ project_dir: dir, action: 'handoff' }, { signal: new AbortController().signal })
    assert.equal(result.ok, true)
    assert.equal(result.action, 'handoff')
    assert.equal(result.handoffId, 'handoff-01')
    const project = JSON.parse(await readFile(path.join(dir, 'project.json'), 'utf8'))
    assert.equal(project.timeline.at(-1).kind, 'handoff')
    assert.equal(project.timeline.at(-1).ok, true)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('handoff keeps prototype-like owner names as own JSON keys', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-handoff-proto-'))
  try {
    await ensureProjectDir(dir)
    await saveProject(dir, emptyProject('Handoff prototype fixture'))
    await writeFile(path.join(dir, 'plan.json'), JSON.stringify({ title: 'Handoff prototype fixture' }, null, 2) + '\n', 'utf8')
    await recordIterationLedgerEntry(dir, { iteration: 1, defects: [
      { priority: 'P1', observation: 'prototype owner', evidence: 'reviews/compare-01.jpg', owner: '__proto__' },
      { priority: 'P2', observation: 'constructor owner', evidence: 'reviews/compare-01.jpg', owner: 'constructor' },
    ] })
    const result = await handoffAction({ rawProjectDir: dir, config: normalizeConfig({}) })
    assert.equal(result.ok, true)
    assert.deepEqual(result.openDefects.owners.sort(), ['__proto__', 'constructor'])
    const snapshot = JSON.parse(await readFile(path.join(dir, result.handoffPath), 'utf8'))
    assert.deepEqual(Object.keys(snapshot.openDefects.byOwner).sort(), ['__proto__', 'constructor'])
    assert.deepEqual(snapshot.openDefects.byOwner['__proto__'], ['D-01'])
    assert.deepEqual(snapshot.openDefects.byOwner.constructor, ['D-02'])
  } finally { await rm(dir, { recursive: true, force: true }) }
})
