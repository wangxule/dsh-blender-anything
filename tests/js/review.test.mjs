import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { collectLatestRenders } from '../../src/review.js'

test('collectLatestRenders prefers recorded renders and falls back to the latest iter dir', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ba-review-'))
  try {
    const iterDir = path.join(root, 'renders', 'iter-02')
    await mkdir(iterDir, { recursive: true })
    await writeFile(path.join(iterDir, 'iso.png'), 'x')
    await writeFile(path.join(iterDir, 'front.png'), 'y')
    const project = { iteration: 2, latestBuild: { ok: true, renders: [] } }
    const latest = await collectLatestRenders(root, project, { renderViews: ['front', 'iso'] })
    assert.equal(latest.iteration, 2)
    assert.deepEqual(latest.files.map((file) => path.basename(file)), ['front.png', 'iso.png'])
    const recorded = await collectLatestRenders(root, { iteration: 2, latestBuild: { ok: true, renders: ['renders/iter-02/iso.png'] } }, { renderViews: ['front', 'iso'] })
    assert.deepEqual(recorded.files, [path.join(iterDir, 'iso.png')])
  } finally { await rm(root, { recursive: true, force: true }) }
})
