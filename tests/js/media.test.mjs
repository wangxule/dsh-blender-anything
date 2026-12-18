import test from 'node:test'
import assert from 'node:assert/strict'
import { createTools } from '../../src/tools.js'
import { normalizeConfig } from '../../src/config.js'
import { ingestMedia } from '../../src/media.js'

test('ingest tool schema exposes include_edges and measurement_grid booleans', () => {
  const ingest = createTools(normalizeConfig({})).find((definition) => definition.name === 'blender_anything_ingest')
  assert.equal(ingest.parameters.properties.include_edges.type, 'boolean')
  assert.equal(ingest.parameters.properties.measurement_grid.type, 'boolean')
  assert.match(ingest.parameters.properties.include_edges.description, /first and last/)
  assert.match(ingest.parameters.properties.measurement_grid.description, /references\/grids\//)
  assert.match(ingest.description, /include_edges/)
  assert.match(ingest.description, /measurement_grid/)
})

test('ingestMedia rejects non-boolean includeEdges and measurementGrid values', async () => {
  const config = { maxVideoFrames: 12, videoSampleFps: 1 }
  await assert.rejects(
    () => ingestMedia({ rawProjectDir: '/unused', config, includeEdges: 'yes' }),
    /include_edges must be a boolean/,
  )
  await assert.rejects(
    () => ingestMedia({ rawProjectDir: '/unused', config, measurementGrid: 1 }),
    /measurement_grid must be a boolean/,
  )
})
