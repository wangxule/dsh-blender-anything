import test from 'node:test'
import assert from 'node:assert/strict'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'
import { validateMaxVideoFrames } from '../../src/media.js'
import { validateEngine } from '../../src/blender.js'

test('tool schemas expose max_video_frames and the engine enum', () => {
  const definitions = createTools(normalizeConfig({ renderEngine: 'eevee' }))
  const byName = new Map(definitions.map((definition) => [definition.name, definition]))
  const ingest = byName.get('blender_anything_ingest')
  assert.equal(ingest.parameters.properties.max_video_frames.type, 'integer')
  assert.match(ingest.description, /max_video_frames/)
  assert.match(ingest.parameters.properties.max_video_frames.description, /1-60/)
  const run = byName.get('blender_anything_run')
  assert.deepEqual(run.parameters.properties.engine.enum, ['workbench', 'eevee'])
  assert.match(run.description, /eevee/i)
  assert.match(run.parameters.properties.engine.description, /Default from plugin config/)
})

test('validateMaxVideoFrames falls back to config and rejects out-of-range overrides', () => {
  assert.equal(validateMaxVideoFrames(undefined, 12), 12)
  assert.equal(validateMaxVideoFrames(1, 12), 1)
  assert.equal(validateMaxVideoFrames(60, 12), 60)
  assert.throws(() => validateMaxVideoFrames(0, 12), /max_video_frames/)
  assert.throws(() => validateMaxVideoFrames(61, 12), /max_video_frames/)
  assert.throws(() => validateMaxVideoFrames(2.5, 12), /max_video_frames/)
  assert.throws(() => validateMaxVideoFrames('3', 12), /max_video_frames/)
})

test('validateEngine resolves the engine override and falls back to config.renderEngine', () => {
  assert.equal(validateEngine(undefined, 'workbench'), 'workbench')
  assert.equal(validateEngine(undefined, 'eevee'), 'eevee')
  assert.equal(validateEngine('eevee', 'workbench'), 'eevee')
  assert.equal(validateEngine('workbench', 'eevee'), 'workbench')
  assert.throws(() => validateEngine('cycles', 'workbench'), /engine must be one of workbench, eevee/)
  assert.throws(() => validateEngine(null, 'workbench'), /engine must be one of/)
})
