import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ensureProjectDir, loadProject, updateProject, readReference, projectPaths, iterationLabel } from '../../src/project.js'

async function tempDir() { return await mkdtemp(path.join(os.tmpdir(), 'ba-js-')) }

test('ensureProjectDir creates a missing directory and rejects files', async () => {
  const root = await tempDir()
  try {
    const dir = path.join(root, 'new-project')
    assert.equal(await ensureProjectDir(dir), path.resolve(dir))
    const file = path.join(root, 'a-file')
    await writeFile(file, 'x')
    await assert.rejects(() => ensureProjectDir(file), /not a directory/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('updateProject creates project.json and persists metadata', async () => {
  const root = await tempDir()
  try {
    await ensureProjectDir(root)
    const { project } = await updateProject(root, 'My lamp', (p) => { p.iteration = 2; p.references = { summary: { images: 1 } } })
    assert.equal(project.title, 'My lamp')
    assert.equal(project.iteration, 2)
    const loaded = await loadProject(root)
    assert.equal(loaded.title, 'My lamp')
    assert.equal(loaded.iteration, 2)
    assert.ok(loaded.updatedAt)
    assert.equal(await readReference(root), null)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('projectPaths and iteration labels are stable', () => {
  const dir = path.resolve('D:/example/project')
  const paths = projectPaths(dir)
  assert.equal(paths.sceneBlend, path.join(dir, 'scene.blend'))
  assert.equal(paths.referenceJson, path.join(dir, 'references', 'reference.json'))
  assert.equal(iterationLabel(1), 'iter-01')
  assert.equal(iterationLabel(12), 'iter-12')
})
