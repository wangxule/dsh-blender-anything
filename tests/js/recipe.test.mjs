import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { normalizeConfig } from '../../src/config.js'
import { emptyProject } from '../../src/project.js'
import { writeJsonFile } from '../../src/util.js'
import { planRecipe, recipePath, validateRecipe } from '../../src/recipe.js'

const recipe = {
  schemaVersion: 1,
  name: 'cross-project check',
  stopOnError: true,
  steps: [
    { action: 'build', views: ['iso'], size: 320, auto_render: true },
    { action: 'compare', pairs: [{ reference: 'image-01', render: 'iso', label: 'overview' }] },
    { action: 'render_views', views: ['front'], size: 320, engine: 'eevee' },
    { action: 'export', basename: 'recipe-export' },
  ],
}

async function project(prefix) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  await writeJsonFile(path.join(dir, 'project.json'), emptyProject('recipe test'))
  await writeFile(path.join(dir, 'build.py'), 'pass\n')
  await writeJsonFile(path.join(dir, 'references', 'reference.json'), { sources: [{ id: 'image-01', type: 'image', path: 'ref.png' }] })
  return dir
}

test('recipe validation accepts build and rejects malformed build fields', () => {
  const ok = validateRecipe(recipe)
  assert.equal(ok.ok, true, ok.errors.join('\n'))
  assert.match(validateRecipe({ schemaVersion: 1, steps: [{ action: 'build', timeout_ms: 1 }] }).errors.join(' '), /timeout_ms/)
  assert.match(validateRecipe({ schemaVersion: 1, steps: [{ action: 'build', views: ['nope'] }] }).errors.join(' '), /valid view names/)
  assert.match(validateRecipe({ schemaVersion: 1, steps: [{ action: 'build', script: '../outside.py' }] }).errors.join(' '), /relative path/)
  assert.match(validateRecipe({ schemaVersion: 1, steps: [{ action: 'bridge' }] }).errors.join(' '), /action must be one of/)
  assert.match(validateRecipe({ schemaVersion: 1, steps: [{ action: 'compare', pairs: [] }] }).errors.join(' '), /pairs/)
})

test('the same recipe dry-runs identically in two projects', async () => {
  const a = await project('ba-recipe-a-')
  const b = await project('ba-recipe-b-')
  try {
    const config = normalizeConfig({ renderSize: 320, renderViews: ['iso'] })
    const pa = await planRecipe({ projectDir: a, recipe, config })
    const pb = await planRecipe({ projectDir: b, recipe, config })
    assert.equal(pa.ready, true, JSON.stringify(pa.steps))
    assert.equal(pb.ready, true, JSON.stringify(pb.steps))
    assert.deepEqual(pa.steps, pb.steps)
    assert.deepEqual(pa.steps.map((step) => step.action), ['build', 'compare', 'render_views', 'export'])
    assert.equal(recipePath(a).endsWith('review-recipe.json'), true)
  } finally {
    await rm(a, { recursive: true, force: true })
    await rm(b, { recursive: true, force: true })
  }
})

test('recipe planning reports missing build script, scene and refcam camera', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ba-recipe-c-'))
  try {
    const missing = await planRecipe({ projectDir: dir, recipe, config: normalizeConfig({}) })
    assert.equal(missing.ready, false)
    assert.match(missing.steps[0].missing.join(' '), /build\.py/)
    assert.match(missing.steps[3].missing.join(' '), /scene\.blend/)
    const withRefcam = { schemaVersion: 1, steps: [{ action: 'render_views', views: ['refcam'], size: 320 }] }
    const noCamera = await planRecipe({ projectDir: dir, recipe: withRefcam, config: normalizeConfig({}) })
    assert.match(noCamera.steps[0].missing.join(' '), /plan\.camera/)
    await writeFile(path.join(dir, 'scene.blend'), 'blend')
    await writeJsonFile(path.join(dir, 'plan.json'), { camera: { position_m: [0, -1, 0.3], look_at_m: [0, 0, 0.2], focal_length_mm: 50, source: 'manual', confidence: 'estimated' } })
    const withCamera = await planRecipe({ projectDir: dir, recipe: withRefcam, config: normalizeConfig({}) })
    assert.equal(withCamera.ready, true, JSON.stringify(withCamera.steps))
  } finally { await rm(dir, { recursive: true, force: true }) }
})
