import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig, DEFAULT_CONFIG } from '../../src/config.js'

test('normalizeConfig fills defaults', () => {
  const config = normalizeConfig({})
  assert.equal(config.maxVideoFrames, DEFAULT_CONFIG.maxVideoFrames)
  assert.equal(config.highResolutionMinEdge, DEFAULT_CONFIG.highResolutionMinEdge)
  assert.equal(config.blenderTimeoutSeconds, DEFAULT_CONFIG.blenderTimeoutSeconds)
  assert.equal(config.renderSize, DEFAULT_CONFIG.renderSize)
  assert.deepEqual(config.renderViews, [...DEFAULT_CONFIG.renderViews])
  assert.notEqual(config.renderViews, DEFAULT_CONFIG.renderViews)
})

test('normalizeConfig validates values and reports the field', () => {
  assert.throws(() => normalizeConfig({ unknownField: 1 }), /Unknown dsh-blender-anything config field/)
  assert.throws(() => normalizeConfig({ maxVideoFrames: 0 }), /maxVideoFrames/)
  assert.throws(() => normalizeConfig({ highResolutionMinEdge: 10 }), /highResolutionMinEdge/)
  assert.throws(() => normalizeConfig({ blenderTimeoutSeconds: 99999 }), /blenderTimeoutSeconds/)
  assert.throws(() => normalizeConfig({ renderSize: 100 }), /renderSize/)
  assert.throws(() => normalizeConfig({ renderViews: ['front', 'nope'] }), /renderViews/)
  assert.throws(() => normalizeConfig({ renderViews: [] }), /renderViews/)
  assert.throws(() => normalizeConfig({ blenderPath: 42 }), /blenderPath/)
})

test('normalizeConfig accepts explicit values and deduplicates views', () => {
  const config = normalizeConfig({ blenderPath: 'C:/Blender/blender.exe', renderViews: ['iso', 'front', 'iso'], renderSize: 512, maxVideoFrames: 3 })
  assert.equal(config.blenderPath, 'C:/Blender/blender.exe')
  assert.deepEqual(config.renderViews, ['iso', 'front'])
  assert.equal(config.renderSize, 512)
  assert.equal(config.maxVideoFrames, 3)
})
