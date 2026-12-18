import test from 'node:test'
import assert from 'node:assert/strict'
import { readGlbReadback } from '../../src/glb.js'

function makeGlb(json, bin = Buffer.alloc(0), options = {}) {
  const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8')
  const padded = Buffer.concat([jsonBytes, Buffer.alloc((4 - (jsonBytes.length % 4)) % 4, 0x20)])
  const binPadded = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4, 0)])
  const chunks = 12 + 8 + padded.length + (binPadded.length ? 8 + binPadded.length : 0)
  const out = Buffer.alloc(chunks)
  out.write(options.magic || 'glTF', 0, 'ascii')
  out.writeUInt32LE(options.version ?? 2, 4)
  out.writeUInt32LE(options.length ?? chunks, 8)
  out.writeUInt32LE(padded.length, 12)
  out.write('JSON', 16, 'ascii')
  padded.copy(out, 20)
  let offset = 20 + padded.length
  if (binPadded.length) {
    out.writeUInt32LE(binPadded.length, offset)
    out.write('BIN\0', offset + 4, 'ascii')
    binPadded.copy(out, offset + 8)
  }
  return out
}

test('readGlbReadback summarises a valid GLB container', () => {
  const json = {
    asset: { version: '2.0', generator: 'test exporter' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }, { mesh: 1 }],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] },
      { primitives: [{ attributes: { POSITION: 2 } }, { attributes: { POSITION: 2 }, mode: 1 }] },
    ],
    materials: [{ name: 'a' }, { name: 'b' }],
    accessors: [{ count: 12 }, { count: 18 }, { count: 9 }],
  }
  const result = readGlbReadback(makeGlb(json, Buffer.alloc(32)))
  assert.equal(result.ok, true)
  assert.equal(result.version, 2)
  assert.equal(result.generator, 'test exporter')
  assert.equal(result.sceneCount, 1)
  assert.equal(result.defaultScene, 0)
  assert.equal(result.nodeCount, 2)
  assert.equal(result.meshCount, 2)
  assert.equal(result.primitiveCount, 3)
  assert.equal(result.triangleCount, 6 + 3)
  assert.equal(result.materialCount, 2)
  assert.equal(result.binBytes, 32)
  assert.deepEqual(result.warnings, [])
})

test('readGlbReadback reports invalid containers as ok:false without throwing', () => {
  assert.equal(readGlbReadback(Buffer.alloc(4)).ok, false)
  const badMagic = makeGlb({ asset: { version: '2.0' } })
  badMagic.write('xxxx', 0, 'ascii')
  assert.match(readGlbReadback(badMagic).error, /magic/)
  const badLength = makeGlb({ asset: { version: '2.0' } })
  badLength.writeUInt32LE(badLength.length + 40, 8)
  const mismatch = readGlbReadback(badLength)
  assert.equal(mismatch.ok, true)
  assert.ok(mismatch.warnings.some((item) => item.includes('header length')))
  const noJson = Buffer.alloc(24)
  noJson.write('glTF', 0, 'ascii')
  noJson.writeUInt32LE(2, 4)
  noJson.writeUInt32LE(24, 8)
  noJson.writeUInt32LE(4, 12)
  noJson.write('BIN\0', 16, 'ascii')
  assert.equal(readGlbReadback(noJson).ok, false)
})
