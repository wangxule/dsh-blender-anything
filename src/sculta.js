/** Optional external Sculta backend adapter. Sculta is GPL-3.0-or-later and is never bundled or depended on. */
import { existsSync, statSync } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { runProcess, describeProcessFailure } from './process.js'
import { readGlbReadback } from './glb.js'
import { ensureProjectDir, loadProject, saveProject } from './project.js'
import { nowIso, sha256File, tailText, formatDuration, writeJsonFile } from './util.js'

export const SCULTA_FORMATS = Object.freeze(['glb', 'png', 'svg'])
const OUTPUT_FILES = Object.freeze({ glb: 'model.glb', png: 'preview.png', svg: 'blueprint.svg' })
const DISCOVERY_REASON = 'Optional Sculta CLI was not found. Install Sculta separately (GPL-3.0-or-later), then set config.scultaPath, SCULTA_PATH, or PATH.'

function isFile(candidate) {
  try { return statSync(candidate).isFile() } catch { return false }
}

function commandFor(cliPath) {
  if (/\.(?:mjs|cjs|js)$/i.test(cliPath)) return { command: process.execPath, baseArgs: [cliPath] }
  if (/\.(?:cmd|bat|ps1)$/i.test(cliPath)) return null
  return { command: cliPath, baseArgs: [] }
}

function shimReason(candidate) {
  return 'Sculta ' + (path.extname(candidate).toLowerCase() || 'sh') + ' shims cannot be launched without a shell. Point scultaPath/SCULTA_PATH at sculta.exe or bin/sculta.mjs (for npm: node_modules/sculta-3d/bin/sculta.mjs).'
}

/** Find an external Sculta CLI without installing, downloading or executing it. */
export function findScultaCli(config = {}) {
  if (process.env.BA_SCULTA_DISABLE === '1') {
    return { path: null, skipped: true, reason: 'Optional Sculta support is disabled by BA_SCULTA_DISABLE=1.' }
  }
  const configured = typeof config?.scultaPath === 'string' ? config.scultaPath.trim() : ''
  const envPath = typeof process.env.SCULTA_PATH === 'string' ? process.env.SCULTA_PATH.trim() : ''
  const explicit = configured || envPath
  if (explicit) {
    const resolved = path.resolve(explicit)
    if (!isFile(resolved)) return { path: null, skipped: false, reason: 'Sculta path does not point to a file: ' + explicit }
    const parts = commandFor(resolved)
    if (!parts) return { path: resolved, skipped: false, reason: shimReason(resolved) }
    if (process.platform === 'win32' && !/\.(?:exe|com|mjs|cjs|js)$/i.test(resolved)) return { path: resolved, skipped: false, reason: 'Windows cannot launch this extensionless Sculta file directly (npm often creates an sh shim next to sculta.cmd). Point scultaPath/SCULTA_PATH at sculta.exe or node_modules/sculta-3d/bin/sculta.mjs.' }
    return { path: resolved, command: parts.command, baseArgs: parts.baseArgs, skipped: false }
  }
  const names = process.platform === 'win32'
    ? ['sculta.exe', 'sculta.com', 'sculta.cmd', 'sculta.bat', 'sculta.ps1', 'sculta.mjs', 'sculta.cjs', 'sculta.js', 'sculta']
    : ['sculta', 'sculta.mjs', 'sculta.cjs', 'sculta.js']
  let blocked = null
  for (const dir of String(process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const name of names) {
      const candidate = path.join(dir, name)
      if (!isFile(candidate)) continue
      const parts = commandFor(candidate)
      if (parts && (process.platform !== 'win32' || /\.(?:exe|com|mjs|cjs|js)$/i.test(candidate))) return { path: candidate, command: parts.command, baseArgs: parts.baseArgs, skipped: false }
      if (!blocked) blocked = { path: candidate, reason: parts ? 'Windows cannot launch this extensionless Sculta file directly (npm often creates an sh shim next to sculta.cmd). Point scultaPath/SCULTA_PATH at sculta.exe or node_modules/sculta-3d/bin/sculta.mjs.' : shimReason(candidate) }
    }
  }
  if (blocked) return { path: blocked.path, skipped: false, reason: blocked.reason }
  return { path: null, skipped: true, reason: DISCOVERY_REASON }
}

/** Probe the optional CLI (--version) without making it part of required doctor checks. */
export async function probeSculta(config = {}, options = {}) {
  const started = Date.now()
  const found = findScultaCli(config)
  if (!found.path || !found.command) {
    return { available: false, skipped: found.skipped === true, path: found.path || null, version: null, detail: found.reason || 'Sculta is unavailable', reason: found.reason || 'Sculta is unavailable', durationMs: Date.now() - started }
  }
  let proc
  try {
    proc = await runProcess({ command: found.command, args: [...found.baseArgs, '--version'], cwd: options.cwd, timeoutMs: 20000, signal: options.signal })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { available: false, skipped: false, path: found.path, version: null, detail: reason, reason, durationMs: Date.now() - started }
  }
  const text = (proc.stdout || '') + '\n' + (proc.stderr || '')
  const match = /^sculta\s+(\S+)/im.exec(text)
  const firstLine = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || ''
  if (proc.exitCode === 0 && match && !proc.timedOut && !proc.aborted) {
    return { available: true, skipped: false, path: found.path, version: match[1], detail: firstLine, durationMs: proc.durationMs ?? Date.now() - started }
  }
  const reason = proc.spawnError || (proc.timedOut ? 'Sculta --version timed out' : proc.aborted ? 'Sculta --version was cancelled' : (proc.exitCode === 0 ? 'Sculta did not report a version' : describeProcessFailure(proc) || 'Sculta --version failed'))
  return { available: false, skipped: false, path: found.path, version: null, detail: firstLine || reason, reason, durationMs: proc.durationMs ?? Date.now() - started }
}

function validateOut(out) {
  if (out === undefined || out === null) return [...SCULTA_FORMATS]
  if (!Array.isArray(out) || out.length === 0) throw new Error('out must be a non-empty array of: ' + SCULTA_FORMATS.join(', '))
  const seen = new Set()
  for (const item of out) {
    if (typeof item !== 'string' || !SCULTA_FORMATS.includes(item)) throw new Error('out contains unsupported format ' + JSON.stringify(item) + '; allowed: ' + SCULTA_FORMATS.join(', '))
    if (seen.has(item)) throw new Error('out must not contain duplicates: ' + item)
    seen.add(item)
  }
  if (!seen.has('glb')) throw new Error('out must include glb: the Sculta action always validates a real GLB readback')
  return [...seen]
}

function resolveTimeout(timeoutMs, config) {
  const fallback = Number.isInteger(config?.scultaTimeoutSeconds) ? config.scultaTimeoutSeconds * 1000 : 120000
  const value = timeoutMs === undefined || timeoutMs === null ? fallback : timeoutMs
  if (!Number.isInteger(value) || value < 1000 || value > 3600000) throw new Error('timeout_ms must be an integer between 1000 and 3600000')
  return value
}

function resolveScultaScript(projectDir, script) {
  if (typeof script !== 'string' || script.trim().length === 0) throw new Error('sculta requires script: a project-relative .sculta path (for example sculta/main.sculta)')
  const raw = script.trim()
  const candidate = path.resolve(projectDir, raw)
  const rel = path.relative(projectDir, candidate)
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('script must stay inside the project directory: ' + raw)
  if (!candidate.toLowerCase().endsWith('.sculta')) throw new Error('script must be a .sculta file: ' + raw)
  if (!existsSync(candidate) || !statSync(candidate).isFile()) throw new Error('Sculta script not found: ' + candidate)
  return candidate
}

function relativePath(projectDir, file) {
  return path.relative(projectDir, file).split(path.sep).join('/')
}

function newScultaRunId() {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  return 'sculta-' + stamp + '-' + randomBytes(2).toString('hex')
}

function commandTail(proc) {
  const text = ((proc.stdout || '') + '\n' + (proc.stderr || '')).trim()
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  return lines.length ? lines[lines.length - 1].slice(0, 600) : (describeProcessFailure(proc) || 'Sculta failed')
}

function failNextSteps(code) {
  if (code === 'SCULTA_STRICT_FAILED') return ['Fix the invariant error reported by Sculta (read the log and the strict-failure message), then rerun action=sculta. Do not use a no-strict escape hatch.']
  if (code === 'SCULTA_READBACK_FAILED' || code === 'SCULTA_OUTPUT_MISSING') return ['Inspect the Sculta log; the run produced no valid published output. Fix the script or version, then rerun action=sculta.']
  if (code === 'SCULTA_TIMEOUT') return ['Increase scultaTimeoutSeconds or timeout_ms, or simplify the model, then rerun action=sculta.']
  return ['Read the Sculta log, fix the script or environment, then rerun action=sculta.']
}

/**
 * Run one project-local .sculta script through a separately installed Sculta CLI.
 * Strict mode is always enabled. Outputs are published only after a valid GLB readback.
 */
export async function scultaAction(options) {
  const { rawProjectDir, script, out, timeoutMs, config = {}, signal } = options
  if (signal?.aborted) throw signal.reason ?? new Error('Aborted')
  const projectDir = await ensureProjectDir(rawProjectDir)
  const scriptPath = resolveScultaScript(projectDir, script)
  const formats = validateOut(out)
  const timeout = resolveTimeout(timeoutMs, config)
  const scriptRel = relativePath(projectDir, scriptPath)
  const probe = await probeSculta(config, { signal })
  if (signal?.aborted) throw signal.reason ?? new Error('Aborted')
  if (!probe.available) {
    return {
      ok: false, action: 'sculta', projectDir, code: 'SCULTA_UNAVAILABLE', sculta: probe,
      durationMs: probe.durationMs, error: probe.reason || 'Sculta is unavailable', warnings: [],
      summary: 'Sculta is unavailable: ' + (probe.reason || 'not found') + ' No files were written.',
      nextSteps: ['Install Sculta separately (GPL-3.0-or-later) and point config.scultaPath or SCULTA_PATH at sculta.exe or bin/sculta.mjs; then retry action=sculta.', 'This optional backend is never downloaded, installed or bundled by the plugin.'],
    }
  }
  const found = findScultaCli(config)
  if (!found.path || !found.command) {
    return { ok: false, action: 'sculta', projectDir, code: 'SCULTA_UNAVAILABLE', sculta: probe, durationMs: probe.durationMs, error: found.reason || 'Sculta is unavailable', summary: 'Sculta is unavailable: ' + (found.reason || 'not found'), warnings: [], nextSteps: ['Check config.scultaPath / SCULTA_PATH, then retry action=sculta.'] }
  }
  const runsDir = path.join(projectDir, 'sculta', 'runs')
  await mkdir(runsDir, { recursive: true })
  let runId = null
  let runDir = null
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidateId = newScultaRunId()
    const candidateDir = path.join(runsDir, candidateId)
    try { await mkdir(candidateDir); runId = candidateId; runDir = candidateDir; break } catch (error) {
      if (error && error.code === 'EEXIST' && attempt < 4) continue
      throw error
    }
  }
  if (!runId || !runDir) throw new Error('Could not allocate a Sculta run directory')
  const stageDir = path.join(runDir, '.staging')
  await mkdir(stageDir, { recursive: true })
  const snapshotPath = path.join(runDir, 'script.sculta')
  const logPath = path.join(runDir, 'sculta.log')
  const summaryPath = path.join(runDir, 'summary.json')
  await copyFile(scriptPath, snapshotPath)
  const scriptSha256 = await sha256File(snapshotPath)

  const stagedOutputs = {}
  const args = [...found.baseArgs, 'eval', '--strict', '--critique', '--scene']
  if (formats.includes('glb')) { stagedOutputs.glb = path.join(stageDir, OUTPUT_FILES.glb); args.push('--out', stagedOutputs.glb) }
  if (formats.includes('png')) { stagedOutputs.png = path.join(stageDir, OUTPUT_FILES.png); args.push('--render', stagedOutputs.png) }
  if (formats.includes('svg')) { stagedOutputs.svg = path.join(stageDir, OUTPUT_FILES.svg); args.push('--draw', stagedOutputs.svg) }
  args.push(snapshotPath)

  const proc = await runProcess({ command: found.command, args, cwd: projectDir, timeoutMs: timeout, signal, logPath })
  const durationMs = proc.durationMs
  const scultaInfo = { path: probe.path, version: probe.version, durationMs }
  const common = { action: 'sculta', projectDir, runId, script: scriptRel, scriptSha256, scriptSnapshot: snapshotPath, runDir, logPath, summaryPath, sculta: scultaInfo, durationMs, timeoutMs: timeout }
  const relativeSnapshot = relativePath(projectDir, snapshotPath)
  const relativeLog = relativePath(projectDir, logPath)

  async function fail(code, message, extra = {}) {
    await rm(stageDir, { recursive: true, force: true }).catch(() => {})
    const summaryDoc = {
      ok: false, action: 'sculta', runId, createdAt: nowIso(), script: scriptRel, scriptSha256,
      scriptSnapshot: relativeSnapshot, exitCode: proc.exitCode, timedOut: proc.timedOut === true, aborted: proc.aborted === true,
      durationMs, timeoutMs: timeout, code, error: message, sculta: probe, logPath: relativeLog,
    }
    try { await writeJsonFile(summaryPath, summaryDoc) } catch { /* summary is best-effort */ }
    const summaryText = code === 'SCULTA_STRICT_FAILED'
      ? 'Sculta strict evaluation failed (exit 3): ' + message + ' No outputs were published.'
      : 'Sculta run failed (' + code + '): ' + message
    return {
      ...common, ok: false, code, error: message, summary: summaryText, warnings: [],
      exitCode: proc.exitCode, timedOut: proc.timedOut === true, aborted: proc.aborted === true,
      glbReadback: extra.glbReadback || null, logTail: tailText((proc.stdout || '') + '\n' + (proc.stderr || ''), 2000).trim(),
      nextSteps: failNextSteps(code),
    }
  }

  if (proc.aborted || signal?.aborted) {
    await rm(stageDir, { recursive: true, force: true }).catch(() => {})
    throw signal?.reason ?? new Error('Aborted')
  }
  if (proc.timedOut) return await fail('SCULTA_TIMEOUT', 'Sculta timed out after ' + formatDuration(durationMs) + '.')
  if (proc.exitCode !== 0) {
    const message = commandTail(proc)
    return await fail(proc.exitCode === 3 ? 'SCULTA_STRICT_FAILED' : 'SCULTA_FAILED', message)
  }

  let glbReadback = null
  try {
    glbReadback = readGlbReadback(await readFile(stagedOutputs.glb))
  } catch (error) {
    glbReadback = { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  if (!glbReadback || glbReadback.ok !== true) {
    return await fail('SCULTA_READBACK_FAILED', 'GLB readback failed: ' + (glbReadback?.error || 'invalid GLB'), { glbReadback })
  }
  if (!(Number(glbReadback.triangleCount) > 0)) {
    return await fail('SCULTA_READBACK_FAILED', 'GLB readback reported no triangles', { glbReadback })
  }
  const missing = []
  for (const fmt of formats) {
    try { const info = await stat(stagedOutputs[fmt]); if (!info.isFile() || info.size === 0) missing.push(fmt) } catch { missing.push(fmt) }
  }
  if (missing.length > 0) return await fail('SCULTA_OUTPUT_MISSING', 'Sculta did not write requested output(s): ' + missing.join(', '), { glbReadback })

  const outputs = {}
  try {
    for (const fmt of formats) {
      const target = path.join(runDir, OUTPUT_FILES[fmt])
      await rename(stagedOutputs[fmt], target)
      outputs[fmt] = target
    }
  } catch (error) {
    for (const file of Object.values(outputs)) await rm(file, { force: true }).catch(() => {})
    return await fail('SCULTA_FAILED', 'Could not publish Sculta outputs: ' + (error instanceof Error ? error.message : String(error)), { glbReadback })
  }
  await rm(stageDir, { recursive: true, force: true }).catch(() => {})
  const outputsRelative = Object.fromEntries(Object.entries(outputs).map(([fmt, file]) => [fmt, relativePath(projectDir, file)]))
  const at = nowIso()
  const latestSculta = {
    runId, at, script: scriptRel, scriptSha256, scriptSnapshot: relativeSnapshot, runDir: relativePath(projectDir, runDir),
    logPath: relativeLog, outputs: outputsRelative, glbReadback, scultaVersion: probe.version, durationMs,
  }
  const project = await loadProject(projectDir, { create: true, title: path.basename(projectDir) })
  project.latestSculta = latestSculta
  await saveProject(projectDir, project)
  const summaryDoc = {
    ok: true, action: 'sculta', runId, at, script: scriptRel, scriptSha256, scriptSnapshot: relativeSnapshot,
    exitCode: 0, durationMs, timeoutMs: timeout, formats, outputs: outputsRelative, glbReadback, sculta: { path: probe.path, version: probe.version }, logPath: relativeLog,
  }
  try { await writeJsonFile(summaryPath, summaryDoc) } catch { /* summary is best-effort */ }
  return {
    ...common, ok: true,
    outputs, outputsRelative, glbReadback, durationMs, exitCode: 0,
    warnings: Array.isArray(glbReadback.warnings) ? [...glbReadback.warnings] : [],
    summary: 'Sculta succeeded: ' + glbReadback.triangleCount + ' triangle(s), ' + glbReadback.meshCount + ' mesh(es), ' + glbReadback.materialCount + ' material(s); ' + formats.join(', ') + ' written to ' + runDir + '.',
    nextSteps: ['Read the Sculta preview/blueprint, then use the GLB as an independent artifact. It is not merged into scene.blend or deliverables/.', 'If you want to compare its preview with a reference, use blender_anything_review action=compare with the preview PNG path as the render and read the sheet (the Sculta quad view is not a matched camera).'],
  }
}
