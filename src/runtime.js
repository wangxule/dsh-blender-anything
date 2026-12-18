/** Runtime discovery and preflight checks for Blender, Python and the bundled scripts. */
import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runProcess } from './process.js'
import { parseLastJsonObject } from './util.js'

export const BUNDLED_SCRIPTS_DIR = path.resolve(fileURLToPath(new URL('../scripts/', import.meta.url)))
export const BUNDLED_SKILL_DIR = path.resolve(fileURLToPath(new URL('../skills/blender-anything/', import.meta.url)))

export function scriptPath(name) {
  return path.join(BUNDLED_SCRIPTS_DIR, name)
}

function isFile(candidate) {
  try { return statSync(candidate).isFile() } catch { return false }
}

function isDir(candidate) {
  try { return statSync(candidate).isDirectory() } catch { return false }
}

function pathDirs() {
  return String(process.env.PATH || '').split(path.delimiter).filter(Boolean)
}

function directoryCandidates(root, exeNames) {
  const found = []
  if (!isDir(root)) return found
  for (const name of exeNames) {
    const direct = path.join(root, name)
    if (isFile(direct)) found.push(direct)
  }
  let entries = []
  try { entries = readdirSync(root, { withFileTypes: true }) } catch { return found }
  entries.sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }))
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (!/blender/i.test(entry.name)) continue
    for (const name of exeNames) {
      const candidate = path.join(root, entry.name, name)
      if (isFile(candidate)) found.push(candidate)
    }
  }
  return found
}

function blenderSearchDirs() {
  const dirs = []
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const localAppData = process.env.LOCALAPPDATA || ''
    dirs.push(path.join(programFiles, 'Blender Foundation'))
    dirs.push(path.join(programFilesX86, 'Blender Foundation'))
    if (localAppData) dirs.push(path.join(localAppData, 'Programs', 'Blender Foundation'))
    dirs.push('C:\\Blender Foundation', 'D:\\tool', 'D:\\tools', 'D:\\soft', 'D:\\software', 'D:\\apps', 'D:\\app')
    dirs.push(path.join(programFiles, 'Blender Foundation', 'Blender'))
  } else if (process.platform === 'darwin') {
    dirs.push('/Applications/Blender.app/Contents/MacOS')
    dirs.push('/opt/homebrew/bin', '/usr/local/bin')
  } else {
    dirs.push('/usr/bin', '/usr/local/bin', '/opt', '/snap/bin')
  }
  return dirs
}

/**
 * Locate a Blender executable from config, environment, PATH, or standard install roots.
 * Returns the absolute executable path, or throws when an explicit config value is wrong.
 */
export function findBlender(config, projectDir) {
  if (config.blenderPath) {
    if (!isFile(config.blenderPath)) throw new Error(`Config blenderPath does not point to a file: ${config.blenderPath}`)
    return config.blenderPath
  }
  for (const candidate of [process.env.BLENDER_ANYTHING_BLENDER, process.env.BLENDER_PATH]) {
    if (candidate && isFile(candidate)) return candidate
  }
  const exeNames = process.platform === 'win32' ? ['blender.exe'] : ['blender']
  if (projectDir) {
    for (const rel of ['tools/blender/blender.exe', 'tools/blender/blender', '.venv/bin/blender']) {
      const candidate = path.join(projectDir, rel)
      if (isFile(candidate)) return candidate
    }
  }
  for (const dir of pathDirs()) {
    for (const name of exeNames) {
      const candidate = path.join(dir, name)
      if (isFile(candidate)) return candidate
    }
  }
  for (const root of blenderSearchDirs()) {
    for (const candidate of directoryCandidates(root, exeNames)) return candidate
  }
  if (process.platform === 'darwin' && isFile('/Applications/Blender.app/Contents/MacOS/Blender')) {
    return '/Applications/Blender.app/Contents/MacOS/Blender'
  }
  return null
}

/** Locate a Python 3.10+ interpreter from config, project venv, environment, or PATH. */
export async function findPython(config, projectDir, signal) {
  if (config.pythonPath) {
    if (!isFile(config.pythonPath)) throw new Error(`Config pythonPath does not point to a file: ${config.pythonPath}`)
    return config.pythonPath
  }
  const candidates = []
  for (const candidate of [process.env.BLENDER_ANYTHING_PYTHON, process.env.PYTHON]) {
    if (candidate && isFile(candidate)) candidates.push(candidate)
  }
  if (projectDir) {
    candidates.push(path.join(projectDir, '.venv', 'Scripts', 'python.exe'))
    candidates.push(path.join(projectDir, '.venv', 'bin', 'python'))
  }
  const names = process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python3', 'python']
  for (const dir of pathDirs()) {
    for (const name of names) {
      const candidate = path.join(dir, name)
      if (isFile(candidate) && !candidates.includes(candidate)) candidates.push(candidate)
    }
  }
  for (const candidate of candidates) {
    const probe = await probePython(candidate, signal)
    if (probe.ok) return candidate
  }
  return null
}

export async function probeBlender(blenderPath, signal) {
  const started = Date.now()
  const result = await runProcess({ command: blenderPath, args: ['--version'], timeoutMs: 30000, signal })
  const text = (result.stdout || '') + '\n' + (result.stderr || '')
  const match = /Blender\s+(\d+\.\d+(?:\.\d+)?)/i.exec(text)
  return {
    ok: result.exitCode === 0 && Boolean(match),
    version: match ? match[1] : null,
    detail: match ? `Blender ${match[1]}` : (result.spawnError || result.stderr.trim().split(/\r?\n/)[0] || 'Blender did not report a version'),
    durationMs: Date.now() - started,
  }
}

export async function probePython(pythonPath, signal) {
  const result = await runProcess({ command: pythonPath, args: ['--version'], timeoutMs: 20000, signal })
  const text = (result.stdout || '') + '\n' + (result.stderr || '')
  const match = /Python\s+(\d+)\.(\d+)(?:\.(\d+))?/i.exec(text)
  const major = match ? Number(match[1]) : null
  const minor = match ? Number(match[2]) : null
  const version = match ? match[0].replace(/^Python\s+/i, '') : null
  return {
    ok: result.exitCode === 0 && Boolean(match) && (major > 3 || (major === 3 && minor >= 10)),
    version,
    majorMinor: match ? major * 10 + minor : -1,
    detail: version ? `Python ${version}` : (result.spawnError || result.stderr.trim().split(/\r?\n/)[0] || 'Python did not report a version'),
  }
}

const MODULE_PROBE = [
  'import importlib.util as u, json',
  'out = {}',
  'for name in ("PIL", "numpy", "cv2"):',
  '    spec = u.find_spec(name)',
  '    item = {"available": bool(spec)}',
  '    if spec is not None:',
  '        try:',
  '            mod = __import__(name)',
  '            item["version"] = str(getattr(mod, "__version__", ""))',
  '        except Exception as exc:',
  '            item["available"] = False; item["error"] = str(exc)',
  '    out[name] = item',
  'print(json.dumps(out))',
].join('\n')

export async function probePythonModules(pythonPath, signal) {
  const result = await runProcess({ command: pythonPath, args: ['-c', MODULE_PROBE], timeoutMs: 30000, signal })
  const parsed = parseLastJsonObject(result.stdout)
  if (parsed && result.exitCode === 0) return { ok: true, modules: parsed, error: null }
  return { ok: false, modules: {}, error: result.stderr.trim().slice(0, 600) || 'Python module probe failed' }
}

/** Summarize the local environment for `blender_anything_run` action=doctor. */
export async function doctor(config, options = {}) {
  const { projectDir = null, signal } = options
  const checks = []
  const warnings = []
  let blender = null
  let python = null
  let blenderProbe = { ok: false, version: null, detail: 'not found' }
  let pythonProbe = { ok: false, version: null, detail: 'not found' }
  let modules = null
  try { blender = findBlender(config, projectDir) } catch (error) { warnings.push(error instanceof Error ? error.message : String(error)) }
  if (blender) {
    blenderProbe = await probeBlender(blender, signal)
  }
  checks.push({ name: 'blender', required: true, ok: Boolean(blender) && blenderProbe.ok, detail: blender ? `${blender} (${blenderProbe.detail})` : 'Blender executable not found' })
  try { python = await findPython(config, projectDir, signal) } catch (error) { warnings.push(error instanceof Error ? error.message : String(error)) }
  if (python) {
    pythonProbe = await probePython(python, signal)
  }
  checks.push({ name: 'python', required: true, ok: Boolean(python) && pythonProbe.ok, detail: python ? `${python} (${pythonProbe.detail})` : 'Python 3.10+ interpreter not found' })
  if (python) modules = await probePythonModules(python, signal)
  for (const [name, label, required] of [['PIL', 'Pillow', true], ['numpy', 'NumPy', true], ['cv2', 'OpenCV (video ingestion)', false]]) {
    const item = modules?.modules?.[name]
    checks.push({ name: name === 'PIL' ? 'pillow' : name, required, ok: Boolean(item?.available), detail: item?.available ? `${label} ${item.version || ''}`.trim() : `${label} is not installed for ${python || 'the selected Python'}` })
  }
  const scriptChecks = ['ba_media.py', 'ba_blender.py', 'ba_compare.py'].map((name) => ({ name: `script:${name}`, required: true, ok: isFile(scriptPath(name)), detail: isFile(scriptPath(name)) ? scriptPath(name) : `missing bundled script ${name}` }))
  checks.push(...scriptChecks)
  if (blenderProbe.version && !blenderProbe.version.startsWith('5.')) warnings.push(`Blender ${blenderProbe.version} is untested; dsh-blender-anything is tested with Blender 5.2.1.`)
  const requiredOk = checks.filter((check) => check.required).every((check) => check.ok)
  const canIngestVideo = Boolean(modules?.modules?.cv2?.available)
  const summary = requiredOk
    ? `Environment ready: ${blenderProbe.detail} at ${blender}; ${pythonProbe.detail} at ${python}.` + (canIngestVideo ? ' Video ingestion is available.' : ' OpenCV is missing, so video ingestion is unavailable; image-only projects still work.')
    : 'Environment is not ready: ' + checks.filter((check) => check.required && !check.ok).map((check) => check.name).join(', ') + ' failed.'
  return {
    ok: requiredOk,
    summary,
    checks,
    warnings,
    versions: { blender: blenderProbe.version, python: pythonProbe.version, pillow: modules?.modules?.PIL?.version || null, numpy: modules?.modules?.numpy?.version || null, opencv: modules?.modules?.cv2?.version || null },
    runtime: { blenderPath: blender, pythonPath: python, blenderVersion: blenderProbe.version, pythonVersion: pythonProbe.version },
    canIngestVideo,
    nextSteps: requiredOk ? ['Call blender_anything_ingest with a project_dir and reference media.'] : ['Install or configure the missing requirements, then call doctor again. Set blenderPath/pythonPath in the plugin config or BLENDER_ANYTHING_BLENDER/BLENDER_ANYTHING_PYTHON in the environment.'],
  }
}

/** Resolve the Blender/Python paths needed by a project command, throwing with a direct remedy. */
export async function requireRuntime(config, projectDir, signal) {
  const blender = findBlender(config, projectDir)
  if (!blender) throw new Error('Blender executable not found. Set config.blenderPath (or env BLENDER_ANYTHING_BLENDER / BLENDER_PATH), then run blender_anything_run action=doctor.')
  const python = await findPython(config, projectDir, signal)
  if (!python) throw new Error('Python 3.10+ interpreter not found. Set config.pythonPath (or env BLENDER_ANYTHING_PYTHON / PYTHON), then run blender_anything_run action=doctor.')
  return { blender, python }
}
