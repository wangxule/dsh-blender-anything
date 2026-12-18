#!/usr/bin/env node
/**
 * Optional Sculta probe / smoke spike (external process only; no Sculta code is bundled).
 *
 * Sculta is GPL-3.0-or-later and is NOT a dependency of dsh-blender-anything.
 * This helper only talks to a user-installed CLI through argv. It is a prerequisite
 * for deciding whether the optional backend is worth building; it does not register
 * a DSH tool and does not change doctor/acceptance.
 *
 * Usage:
 *   node scripts/optional-sculta.mjs [--json] [--path <sculta|bin/sculta.mjs>]
 *   node scripts/optional-sculta.mjs --smoke [--out <dir>] [--json]
 *
 * A missing CLI exits 0 with available:false, skipped:true (same convention as
 * scripts/optional-gltf-validator.mjs). Set BA_SCULTA_DISABLE=1 to force the skip.
 * SCULTA_PATH may point at a native sculta executable or a local bin/sculta.mjs.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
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
  'flange = box(80, 40, 8) | cut(cyl(10, 20)) | bevel(vertical, 2.5) | mat("steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)',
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
  emit({ available: false, skipped: true, reason: found.reason })
  process.exit(0)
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
const scriptPath = path.join(outDir, 'flange.sculta')
const glbPath = path.join(outDir, 'flange.glb')
const pngPath = path.join(outDir, 'flange.png')
const svgPath = path.join(outDir, 'flange.svg')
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
const ok = proc.exitCode === 0 && glbReadback?.ok === true && glbReadback.triangleCount > 0
const result = {
  available: true, skipped: false, ok,
  path: found.path, version: probe.version,
  outputDir: outDir,
  files: { script: scriptPath, glb: glbPath, png: pngPath, svg: svgPath, log: logPath },
  exitCode: proc.exitCode, durationMs: Date.now() - started,
  glbReadback: glbReadback && { ok: glbReadback.ok, version: glbReadback.version, generator: glbReadback.generator, meshCount: glbReadback.meshCount, triangleCount: glbReadback.triangleCount, materialCount: glbReadback.materialCount, warnings: glbReadback.warnings }, 
  error: ok ? null : (proc.exitCode === 3 ? 'sculta strict invariant check failed (exit 3)' : proc.spawnError || proc.stderr.trim().split(/\r?\n/).slice(-3).join(' ') || `sculta exited with code ${proc.exitCode}`),
}
if (jsonOnly) console.log(JSON.stringify(result, null, 2))
else if (ok) console.log(`Sculta smoke OK: ${glbReadback.triangleCount} triangles -> ${glbPath}`)
else console.error(result.error || 'Sculta smoke failed; see ' + logPath)
process.exitCode = ok ? 0 : 1
