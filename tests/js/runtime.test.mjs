import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { normalizeConfig } from '../../src/config.js'
import { findFfmpeg, findFfprobe } from '../../src/runtime.js'

async function tempTool() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-tool-'))
  const file = path.join(dir, 'ffmpeg-tool.exe')
  await writeFile(file, 'not a real binary; only file existence is checked here')
  return { dir, file }
}

test('findFfmpeg and findFfprobe use explicit config paths first', async () => {
  const { dir, file } = await tempTool()
  try {
    const config = normalizeConfig({ ffmpegPath: file, ffprobePath: file })
    assert.equal(findFfmpeg(config), path.resolve(file))
    assert.equal(findFfprobe(config), path.resolve(file))
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('findFfmpeg falls back to FFMPEG_PATH and reports a bad environment path', async () => {
  const { dir, file } = await tempTool()
  const previous = process.env.FFMPEG_PATH
  try {
    process.env.FFMPEG_PATH = file
    assert.equal(findFfmpeg(normalizeConfig({})), path.resolve(file))
    process.env.FFMPEG_PATH = path.join(dir, 'missing-ffmpeg.exe')
    assert.throws(() => findFfmpeg(normalizeConfig({})), /FFMPEG_PATH does not point to a file/)
  } finally {
    if (previous === undefined) delete process.env.FFMPEG_PATH
    else process.env.FFMPEG_PATH = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test('explicit ffmpeg and ffprobe paths must exist', () => {
  const missing = path.join(os.tmpdir(), 'ba-missing-tool-' + process.pid + '.exe')
  assert.throws(() => findFfmpeg(normalizeConfig({ ffmpegPath: missing })), /does not point to a file/)
  assert.throws(() => findFfprobe(normalizeConfig({ ffprobePath: missing })), /does not point to a file/)
})
