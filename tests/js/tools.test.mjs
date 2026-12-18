import test from 'node:test'
import assert from 'node:assert/strict'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'
import { validateMaxVideoFrames, validateVideoSampleFps } from '../../src/media.js'
import { validateEngine, validateLookdev } from '../../src/blender.js'

test('tool schemas expose max_video_frames and the engine enum', () => {
  const definitions = createTools(normalizeConfig({ renderEngine: 'eevee' }))
  const byName = new Map(definitions.map((definition) => [definition.name, definition]))
  const ingest = byName.get('blender_anything_ingest')
  assert.equal(ingest.parameters.properties.max_video_frames.type, 'integer')
  assert.match(ingest.description, /max_video_frames/)
  assert.match(ingest.parameters.properties.max_video_frames.description, /1-60/)
  assert.equal(ingest.parameters.properties.video_sample_fps.type, 'number')
  assert.match(ingest.parameters.properties.video_sample_fps.description, /0.1-30/)
  assert.match(ingest.parameters.properties.video_sample_fps.description, /max_video_frames/)
  const run = byName.get('blender_anything_run')
  assert.deepEqual(run.parameters.properties.engine.enum, ['workbench', 'eevee'])
  assert.match(run.description, /eevee/i)
  assert.match(run.parameters.properties.engine.description, /Default from plugin config/)
  assert.equal(run.parameters.properties.lookdev.type, 'boolean')
  assert.match(run.parameters.properties.lookdev.description, /lookdev studio rig/i)
  assert.match(run.parameters.properties.lookdev.description, /EEVEE/)
  assert.match(run.description, /lookdev/i)
  assert.equal(run.parameters.properties.views.items.enum.includes('refcam'), true)
  assert.match(run.parameters.properties.views.description, /refcam/i)
  const review = byName.get('blender_anything_review')
  assert.equal(review.parameters.properties.action.enum.includes('recipe'), true)
  assert.equal(review.parameters.properties.action.enum.includes('ledger'), true)
  assert.equal(review.parameters.properties.action.enum.includes('preset'), true)
  assert.equal(run.parameters.properties.action.enum.includes('sculta'), true)
  assert.deepEqual(run.parameters.properties.out.items.enum, ['glb', 'png', 'svg'])
  assert.match(run.parameters.properties.out.description, /include glb/i)
  assert.match(run.description, /GPL-3\.0-or-later/i)
  assert.match(run.description, /not bundled|never bundled/i)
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

test('validateVideoSampleFps falls back to config and rejects out-of-range overrides', () => {
  assert.equal(validateVideoSampleFps(undefined, 1), 1)
  assert.equal(validateVideoSampleFps(0.5, 1), 0.5)
  assert.equal(validateVideoSampleFps(30, 1), 30)
  assert.throws(() => validateVideoSampleFps(0, 1), /video_sample_fps/)
  assert.throws(() => validateVideoSampleFps(31, 1), /video_sample_fps/)
  assert.throws(() => validateVideoSampleFps(Number.NaN, 1), /video_sample_fps/)
  assert.throws(() => validateVideoSampleFps('2', 1), /video_sample_fps/)
})

test('validateEngine resolves the engine override and falls back to config.renderEngine', () => {
  assert.equal(validateEngine(undefined, 'workbench'), 'workbench')
  assert.equal(validateEngine(undefined, 'eevee'), 'eevee')
  assert.equal(validateEngine('eevee', 'workbench'), 'eevee')
  assert.equal(validateEngine('workbench', 'eevee'), 'workbench')
  assert.throws(() => validateEngine('cycles', 'workbench'), /engine must be one of workbench, eevee/)
  assert.throws(() => validateEngine(null, 'workbench'), /engine must be one of/)
})

test('validateLookdev resolves the lookdev override and falls back to config.renderLookdev', () => {
  assert.equal(validateLookdev(undefined, false), false)
  assert.equal(validateLookdev(undefined, true), true)
  assert.equal(validateLookdev(true, false), true)
  assert.equal(validateLookdev(false, true), false)
  assert.throws(() => validateLookdev('yes', false), /lookdev must be a boolean/)
  assert.throws(() => validateLookdev(1, false), /lookdev must be a boolean/)
})
