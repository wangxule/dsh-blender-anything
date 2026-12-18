/** Minimal GLB (binary glTF) container readback used after export. */

function fail(error) {
  return { ok: false, error: String(error) }
}

function count(value) {
  return Number.isInteger(value) && value >= 0 ? value : 0
}

function accessorCount(accessors, index) {
  if (!Number.isInteger(index)) return 0
  const accessor = accessors[index]
  return accessor && Number.isInteger(accessor.count) ? accessor.count : 0
}

/**
 * Parse a GLB container and return a small structural summary.
 *
 * This is a readback guard, not a full glTF validator: it confirms the 12-byte
 * header, JSON/BIN chunks, scene defaults and rough geometry/material counts.
 * Failures are returned as { ok: false, error } so export can warn without failing.
 *
 * @param {Uint8Array} buffer Raw .glb bytes.
 * @returns {object} Structural summary or an ok:false error.
 */
export function readGlbReadback(buffer) {
  try {
    const bytes = ArrayBuffer.isView(buffer) ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength) : null
    if (!bytes) return fail('readback did not receive a byte buffer')
    if (bytes.length < 20) return fail('GLB is shorter than its header and first chunk header')
    if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'glTF') return fail('missing glTF magic')
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const version = view.getUint32(4, true)
    const declaredLength = view.getUint32(8, true)
    const warnings = []
    if (version !== 2) warnings.push(`GLB header version is ${version}, expected 2`)
    if (declaredLength !== bytes.length) warnings.push(`GLB header length ${declaredLength} differs from actual ${bytes.length}`)
    let offset = 12
    let json = null
    let binBytes = 0
    while (offset + 8 <= bytes.length) {
      const chunkLength = view.getUint32(offset, true)
      const chunkType = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
      const start = offset + 8
      if (start + chunkLength > bytes.length) return fail(`GLB chunk at ${offset} runs past the file end`)
      if (chunkType === 'JSON') {
        if (json) warnings.push('GLB contains more than one JSON chunk; using the first')
        const text = Buffer.from(bytes.buffer, bytes.byteOffset + start, chunkLength).toString('utf8').replace(/[\u0000\s]+$/g, '')
        try { json = JSON.parse(text) } catch (error) { return fail(`GLB JSON chunk is not valid JSON: ${error.message}`) }
      } else if (chunkType === 'BIN\0') {
        binBytes += chunkLength
      }
      offset = start + chunkLength
    }
    if (offset !== bytes.length) warnings.push(`GLB has ${bytes.length - offset} trailing byte(s) after the last full chunk`)
    if (!json || typeof json !== 'object' || Array.isArray(json)) return fail('GLB has no JSON chunk')
    const accessors = Array.isArray(json.accessors) ? json.accessors : []
    const scenes = Array.isArray(json.scenes) ? json.scenes : []
    const nodes = Array.isArray(json.nodes) ? json.nodes : []
    const meshes = Array.isArray(json.meshes) ? json.meshes : []
    let primitiveCount = 0
    let triangleCount = 0
    for (const mesh of meshes) {
      const primitives = Array.isArray(mesh?.primitives) ? mesh.primitives : []
      for (const primitive of primitives) {
        primitiveCount += 1
        const mode = Number.isInteger(primitive?.mode) ? primitive.mode : 4
        if (mode !== 4) continue
        const index = Number.isInteger(primitive?.indices) ? primitive.indices : primitive?.attributes?.POSITION
        triangleCount += Math.floor(accessorCount(accessors, index) / 3)
      }
    }
    return {
      ok: true,
      version,
      declaredLength,
      actualLength: bytes.length,
      generator: typeof json.asset?.generator === 'string' ? json.asset.generator : null,
      assetVersion: typeof json.asset?.version === 'string' ? json.asset.version : null,
      sceneCount: scenes.length,
      defaultScene: Number.isInteger(json.scene) ? json.scene : null,
      nodeCount: nodes.length,
      meshCount: meshes.length,
      primitiveCount,
      triangleCount,
      materialCount: Array.isArray(json.materials) ? json.materials.length : 0,
      textureCount: Array.isArray(json.textures) ? json.textures.length : 0,
      imageCount: Array.isArray(json.images) ? json.images.length : 0,
      accessorCount: accessors.length,
      bufferViewCount: Array.isArray(json.bufferViews) ? json.bufferViews.length : 0,
      binBytes,
      warnings,
    }
  } catch (error) {
    return fail(`GLB readback error: ${error?.message || error}`)
  }
}
