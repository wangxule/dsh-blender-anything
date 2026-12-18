#!/usr/bin/env node
/**
 * Optional Sculta probe / smoke spike (external process only; no Sculta code is bundled).
 *
 * Sculta is GPL-3.0-or-later and is NOT a dependency of dsh-blender-anything.
 * This helper only talks to a user-installed CLI through argv. The main integration
 * lives in src/sculta.js and blender_anything_run action=sculta; this script remains a
 * standalone probe/smoke helper and does not itself register a DSH tool.
 *
 * Usage:
 *   node scripts/optional-sculta.mjs [--json] [--path <sculta|bin/sculta.mjs>]
 *   node scripts/optional-sculta.mjs --smoke [--out <dir>] [--json]
 *
 * A missing CLI exits 0 with available:false, skipped:true (same convention as
 * scripts/optional-gltf-validator.mjs). Set BA_SCULTA_DISABLE=1 to force the skip.
 * SCULTA_PATH may point at a native sculta executable or a local bin/sculta.mjs.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runProcess } from '../src/process.js'
import { readGlbReadback } from '../src/glb.js'
import { findScultaCli, probeSculta } from '../src/sculta.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const jsonOnly = argv.includes('--json')
const smoke = argv.includes('--smoke')
function option(name) {
  const index = argv.indexOf(name)
  return index >= 0 && argv[index + 1] ? argv[index + 1] : null
}

const SCULTA_SMOKE_SCRIPT = [
  'units("mm")',
  'plate = box(64, 32, 6) | cut(cyl(6, 20)) | bevel(vertical, 1.5) | mat("aluminum", color=(0.62, 0.68, 0.72), metallic=0.6, roughness=0.35)',
  '',
].join('\n')

function emit(value) {
  if (jsonOnly) console.log(JSON.stringify(value, null, 2))
  else if (value.skipped) console.error(value.reason)
  else if (value.available) console.log(`Sculta ${value.version || '(unknown version)'} — ${value.path || value.outputDir || ''}`)
  else console.error(value.error || value.reason || 'Sculta probe failed')
}

const found = findScultaCli({ scultaPath: option('--path') || '' })
if (!found.path) {
  emit({ available: false, skipped: found.skipped === true, reason: found.reason })
  process.exit(found.skipped === true ? 0 : 1)
}
const probe = await probeSculta({ scultaPath: option('--path') || '' })
if (!probe.available) {
  emit({ available: false, skipped: probe.skipped === true, path: found.path || null, error: probe.reason, reason: probe.reason, durationMs: probe.durationMs })
  process.exit(probe.skipped === true ? 0 : 1)
}
if (!smoke) {
  emit({ available: true, skipped: false, path: found.path, version: probe.version, detail: probe.detail, durationMs: probe.durationMs })
  process.exit(0)
}

const outDir = path.resolve(option('--out') || path.join(repoRoot, '.tmp', 'sculta-spike'))
await mkdir(outDir, { recursive: true })
const scriptPath = path.join(outDir, 'plate.sculta')
const glbPath = path.join(outDir, 'plate.glb')
const pngPath = path.join(outDir, 'plate.png')
const svgPath = path.join(outDir, 'plate.svg')
const logPath = path.join(outDir, 'sculta.log')
await writeFile(scriptPath, SCULTA_SMOKE_SCRIPT, 'utf8')
const started = Date.now()
const proc = await runProcess({
  command: found.command,
  args: [...found.baseArgs, 'eval', '--strict', '--critique', '--scene', '--out', glbPath, '--render', pngPath, '--draw', svgPath, scriptPath],
  cwd: outDir,
  timeoutMs: 120000,
  logPath,
})
let glbReadback = null
if (proc.exitCode === 0) {
  try { glbReadback = readGlbReadback(await readFile(glbPath)) } catch (error) { glbReadback = { ok: false, error: error?.message || String(error) } }
}
const fileBytes = async (file) => stat(file).then((info) => info.size).catch(() => 0)
const pngBytes = await fileBytes(pngPath)
const svgBytes = await fileBytes(svgPath)
const missing = [...(pngBytes > 0 ? [] : ['png']), ...(svgBytes > 0 ? [] : ['svg'])]
const ok = proc.exitCode === 0 && glbReadback?.ok === true && glbReadback.triangleCount > 0 && missing.length === 0
let error = null
if (!ok) {
  if (proc.exitCode === 3) error = 'sculta strict invariant check failed (exit 3)'
  else if (proc.spawnError) error = proc.spawnError
  else if (proc.exitCode !== 0) error = proc.stderr.trim().split(/\r?\n/).slice(-3).join(' ') || `sculta exited with code ${proc.exitCode}`
  else if (missing.length) error = 'sculta did not write requested output(s): ' + missing.join(', ')
  else error = 'sculta GLB readback failed'
}
const result = {
  available: true, skipped: false, ok,
  path: found.path, version: probe.version,
  outputDir: outDir,
  files: { script: scriptPath, glb: glbPath, png: pngPath, svg: svgPath, log: logPath },
  exitCode: proc.exitCode, durationMs: Date.now() - started,
  glbReadback: glbReadback && { ok: glbReadback.ok, version: glbReadback.version, generator: glbReadback.generator, meshCount: glbReadback.meshCount, triangleCount: glbReadback.triangleCount, materialCount: glbReadback.materialCount, warnings: glbReadback.warnings },
  outputBytes: { glb: await fileBytes(glbPath), png: pngBytes, svg: svgBytes },
  error,
}
if (jsonOnly) console.log(JSON.stringify(result, null, 2))
else if (ok) console.log(`Sculta smoke OK: ${glbReadback.triangleCount} triangles -> ${glbPath}`)
else console.error(result.error || 'Sculta smoke failed; see ' + logPath)
process.exitCode = ok ? 0 : 1
