import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { appendTimelineEvent, buildScriptState, recentTimeline, recordTimelineEvent, timelineEvents } from '../../src/journal.js'
import { loadProject, projectPaths, updateProject } from '../../src/project.js'

async function tempProject() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-journal-'))
  return dir
}

function sha(text) { return createHash('sha256').update(text).digest('hex') }

test('appendTimelineEvent assigns sequence numbers and persists compact events', async () => {
  const dir = await tempProject()
  try {
    const first = await appendTimelineEvent(dir, { kind: 'ingest', ok: true, summary: 'Indexed 2 images', runId: 'run-1', iteration: 0, durationMs: 12.7, data: { counts: { images: 2 } } })
    const second = await appendTimelineEvent(dir, { kind: 'build', ok: false, summary: 'Build failed', durationMs: 50.2 })
    assert.equal(first.seq, 1)
    assert.equal(second.seq, 2)
    assert.equal(first.kind, 'ingest')
    assert.equal(first.runId, 'run-1')
    assert.equal(first.durationMs, 13)
    assert.deepEqual(first.data, { counts: { images: 2 } })
    assert.equal(second.ok, false)
    assert.ok(first.id && first.id !== second.id)
    assert.ok(!Number.isNaN(Date.parse(first.at)))
    const project = await loadProject(dir)
    assert.equal(project.timeline.length, 2)
    assert.deepEqual(timelineEvents(project).map((event) => event.seq), [1, 2])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('timeline keeps the latest 200 events and supports legacy projects with no timeline', async () => {
  const dir = await tempProject()
  try {
    await updateProject(dir, 'Legacy', (project) => { project.timeline = Array.from({ length: 200 }, (_, index) => ({ id: 'old-' + index, seq: index + 1, at: '2026-12-18T00:00:00.000Z', kind: 'build', ok: true })) })
    await appendTimelineEvent(dir, { kind: 'export', ok: true, summary: 'Exported' })
    const project = await loadProject(dir)
    assert.equal(project.timeline.length, 200)
    assert.equal(project.timeline[0].seq, 2)
    assert.equal(project.timeline.at(-1).seq, 201)
    assert.equal(project.timeline.at(-1).kind, 'export')
    assert.deepEqual(recentTimeline(project, 2).map((event) => event.seq), [200, 201])
    assert.deepEqual(timelineEvents({ title: 'legacy' }), [])
    assert.deepEqual(recentTimeline({ timeline: 'broken' }, 5), [])
    assert.equal(await recordTimelineEvent(dir, { kind: 'not-a-kind' }), null)
    await assert.rejects(() => appendTimelineEvent(dir, { kind: 'not-a-kind' }), /Timeline event kind/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('buildScriptState follows latestBuild.script instead of assuming build.py', async () => {
  const dir = await tempProject()
  try {
    await mkdir(path.join(dir, 'scripts'), { recursive: true })
    await writeFile(path.join(dir, 'build.py'), 'print("default")\n', 'utf8')
    await writeFile(path.join(dir, 'scripts', 'custom.py'), 'print("custom")\n', 'utf8')
    await updateProject(dir, 'Lamp', (project) => { project.latestBuild = { ok: true, iteration: 1, script: 'scripts/custom.py', scriptSha256: sha('print("custom")\n') } })
    let state = await buildScriptState(dir, await loadProject(dir))
    assert.equal(state.path, 'scripts/custom.py')
    assert.equal(state.exists, true)
    assert.equal(state.changed, false)
    assert.equal(state.sha256, sha('print("custom")\n'))
    await writeFile(path.join(dir, 'scripts', 'custom.py'), 'print("changed")\n', 'utf8')
    state = await buildScriptState(dir, await loadProject(dir))
    assert.equal(state.changed, true)
    await updateProject(dir, 'Lamp', (project) => { project.latestBuild = { ok: true, iteration: 2, script: '../outside.py', scriptSha256: sha('print("default")\n') } })
    state = await buildScriptState(dir, await loadProject(dir))
    assert.equal(state.path, 'build.py')
    assert.equal(state.exists, true)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('buildScriptState detects a changed build.py after a successful build', async () => {
  const dir = await tempProject()
  try {
    const scriptPath = projectPaths(dir).buildScript
    await writeFile(scriptPath, 'print("one")\n', 'utf8')
    await updateProject(dir, 'Lamp', (project) => { project.latestBuild = { ok: true, iteration: 1, scriptSha256: sha('print("one")\n') } })
    let state = await buildScriptState(dir, await loadProject(dir))
    assert.equal(state.exists, true)
    assert.equal(state.changed, false)
    assert.equal(state.sha256, state.latestBuildSha256)

    await writeFile(scriptPath, 'print("two")\n', 'utf8')
    state = await buildScriptState(dir, await loadProject(dir))
    assert.equal(state.changed, true)
    assert.notEqual(state.sha256, state.latestBuildSha256)

    await writeFile(scriptPath, 'print("one")\n', 'utf8')
    await updateProject(dir, 'Lamp', (project) => { project.latestBuild = { ok: false, iteration: 2, scriptSha256: sha('print("two")\n') } })
    state = await buildScriptState(dir, await loadProject(dir))
    assert.equal(state.latestBuildSha256, null)
    assert.equal(state.changed, false)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
