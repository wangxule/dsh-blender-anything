import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { normalizeConfig } from '../../src/config.js'
import { collectLatestRenders, resolveRenderToken } from '../../src/review.js'
import { buildAction, renderAction, validateQaStyle, validateLookdevHdri, QA_STYLES } from '../../src/blender.js'

async function fixtureProject() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-qa-depth-js-'))
  await writeFile(path.join(dir, 'project.json'), JSON.stringify({ schemaVersion: 1, title: 'QA fixture' }) + '\n')
  await writeFile(path.join(dir, 'build.py'), 'import bpy\n')
  await writeFile(path.join(dir, 'scene.blend'), 'placeholder')
  await writeFile(path.join(dir, 'hdri.png'), 'not decoded by this test')
  return dir
}

test('validateQaStyle resolves the optional QA shading pass and rejects unknown styles', () => {
  assert.deepEqual(QA_STYLES, ['clay', 'wire'])
  assert.equal(validateQaStyle(undefined, undefined), null)
  assert.equal(validateQaStyle(undefined, null), null)
  assert.equal(validateQaStyle(null, 'clay'), null)
  assert.equal(validateQaStyle('clay'), 'clay')
  assert.equal(validateQaStyle('wire', 'clay'), 'wire')
  assert.equal(validateQaStyle(undefined, 'wire'), 'wire')
  assert.throws(() => validateQaStyle('eevee'), /qaStyle must be one of clay, wire or null/)
  assert.throws(() => validateQaStyle(''), /qaStyle must be one of/)
  assert.throws(() => validateQaStyle(1), /qaStyle must be one of/)
})

test('validateLookdevHdri validates a local file, extension and path resolution', async () => {
  const dir = await fixtureProject()
  const config = normalizeConfig({})
  assert.equal(validateLookdevHdri(undefined, dir), null)
  assert.equal(validateLookdevHdri(null, dir), null)
  assert.equal(validateLookdevHdri('', dir), null)
  assert.equal(validateLookdevHdri('hdri.png', dir), path.join(dir, 'hdri.png'))
  assert.equal(validateLookdevHdri(path.join(dir, 'hdri.png'), dir), path.join(dir, 'hdri.png'))
  assert.throws(() => validateLookdevHdri('missing.png', dir), /lookdevHdri file not found/)
  await writeFile(path.join(dir, 'hdri.txt'), 'not an image')
  assert.throws(() => validateLookdevHdri('hdri.txt', dir), /lookdevHdri must be a local equirectangular image/)
  assert.throws(() => validateLookdevHdri(7, dir), /lookdevHdri must be a local file path string/)
})

test('qaStyle is rejected with lookdev or lookdevHdri before any runtime is required', async () => {
  const dir = await fixtureProject()
  const config = normalizeConfig({})
  await assert.rejects(
    () => buildAction({ rawProjectDir: dir, qaStyle: 'clay', lookdev: true, config }),
    /qaStyle 'clay' cannot be combined with lookdev/,
  )
  await assert.rejects(
    () => buildAction({ rawProjectDir: dir, qaStyle: 'wire', lookdevHdri: 'hdri.png', config }),
    /qaStyle 'wire' cannot be combined with lookdev/,
  )
  await assert.rejects(
    () => renderAction({ rawProjectDir: dir, qaStyle: 'clay', lookdev: true, config }),
    /qaStyle 'clay' cannot be combined with lookdev/,
  )
  await assert.rejects(
    () => renderAction({ rawProjectDir: dir, qaStyle: 'wire', lookdevHdri: 'hdri.png', config }),
    /qaStyle 'wire' cannot be combined with lookdev/,
  )
})

test('build and render validate qaStyle and lookdevHdri before requiring Blender', async () => {
  const dir = await fixtureProject()
  const config = normalizeConfig({})
  await assert.rejects(
    () => buildAction({ rawProjectDir: dir, qaStyle: 'hologram', config }),
    /qaStyle must be one of clay, wire or null/,
  )
  await assert.rejects(
    () => renderAction({ rawProjectDir: dir, qaStyle: 'hologram', config }),
    /qaStyle must be one of clay, wire or null/,
  )
  await assert.rejects(
    () => buildAction({ rawProjectDir: dir, lookdevHdri: 'nope.hdr', config }),
    /lookdevHdri file not found/,
  )
  await assert.rejects(
    () => renderAction({ rawProjectDir: dir, lookdevHdri: 'nope.hdr', config }),
    /lookdevHdri file not found/,
  )
})

test('refcam plans, invalid timeouts and unnamed directories fail before Blender starts', async () => {
  const dir = await fixtureProject()
  const missingBlender = path.join(dir, 'missing-blender')
  const config = normalizeConfig({ blenderPath: missingBlender })
  try {
    await writeFile(path.join(dir, 'plan.json'), JSON.stringify({ title: 'No camera plan' }) + '\n')
    await assert.rejects(
      () => buildAction({ rawProjectDir: dir, autoRender: true, views: ['front', 'refcam'], config }),
      /plan\.camera is missing/,
    )
    await assert.rejects(
      () => renderAction({ rawProjectDir: dir, views: ['refcam'], config }),
      /plan\.camera is missing/,
    )
    assert.equal(existsSync(path.join(dir, 'renders')), false, 'prevalidation must not create render directories')
    for (const timeoutMs of [999, 3600001, 1500.5]) {
      await assert.rejects(
        () => buildAction({ rawProjectDir: dir, timeoutMs, config }),
        /timeout_ms must be between 1000 and 3600000/,
      )
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('compare resolves style-prefixed QA render names from latestBuild.renders', async () => {
  const dir = await fixtureProject()
  await mkdir(path.join(dir, 'renders', 'iter-01'), { recursive: true })
  const qaPath = path.join(dir, 'renders', 'iter-01', 'clay-iso.png')
  await writeFile(qaPath, 'placeholder png')
  const config = normalizeConfig({})
  const project = { iteration: 1, latestBuild: { ok: true, iteration: 1, renders: ['renders/iter-01/clay-iso.png'] } }
  const latest = await collectLatestRenders(dir, project, config)
  assert.deepEqual(latest.files, [qaPath])
  assert.equal(resolveRenderToken('clay-iso', dir, latest), qaPath)
  assert.equal(resolveRenderToken('renders/iter-01/clay-iso.png', dir, latest), qaPath)
})
