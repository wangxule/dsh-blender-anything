/** Small shared helpers: UTF-8 JSON files, paths, timing and output parsing. */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function nowIso() {
  return new Date().toISOString()
}

/** Hex SHA-256 of a file's bytes (used for reproducible build-script snapshots). */
export async function sha256File(filePath) {
  return createHash('sha256').update(await readFile(filePath)).digest('hex')
}

export async function readJsonFile(filePath) {
  try {
    const text = await readFile(filePath, 'utf8')
    return JSON.parse(text)
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null
    throw new Error(`Cannot read JSON ${filePath}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function writeJsonFile(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true })
  const text = JSON.stringify(value, null, 2) + '\n'
  const temp = `${filePath}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
  await writeFile(temp, text, 'utf8')
  await rename(temp, filePath)
}

export async function writeTextFile(filePath, text) {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, text, 'utf8')
}

export function toPosixPath(value) {
  return value.split(path.sep).join('/')
}

export function tailText(text, limit = 4000) {
  if (typeof text !== 'string') return ''
  if (text.length <= limit) return text
  return text.slice(-limit)
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms)) return 'unknown'
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(1)} s`
}

/** Build a filesystem-safe deliverable basename from a free-form title. */
export function slugifyTitle(title, fallback = 'model') {
  const slug = String(title || '')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 48)
  return slug || fallback
}

/**
 * Read the structured `BA_RESULT {...}` marker printed by scripts/ba_blender.py.
 * Returns null when the marker is absent or malformed.
 */
export function parseBaResult(stdout) {
  if (typeof stdout !== 'string') return null
  const lines = stdout.split(/\r?\n/)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].trim()
    if (!line.startsWith('BA_RESULT ')) continue
    try {
      const value = JSON.parse(line.slice('BA_RESULT '.length))
      return isRecord(value) ? value : null
    } catch {
      return null
    }
  }
  return null
}

export function parseLastJsonObject(text) {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  try {
    const value = JSON.parse(trimmed)
    return isRecord(value) ? value : null
  } catch {
    const lines = trimmed.split(/\r?\n/)
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index].trim()
      if (!line.startsWith('{')) continue
      try {
        const value = JSON.parse(line)
        if (isRecord(value)) return value
      } catch {
        // keep looking for the final JSON document
      }
    }
    return null
  }
}

export function uniqueStrings(values) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value.length > 0))]
}

/** Resolve a user-supplied path against cwd, then projectDir, preferring an existing candidate. */
export async function resolveInputPath(rawPath, projectDir) {
  const { existsSync } = await import('node:fs')
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) throw new Error('Input path must be a non-empty string')
  if (path.isAbsolute(rawPath)) return path.normalize(rawPath)
  const fromCwd = path.resolve(process.cwd(), rawPath)
  if (existsSync(fromCwd)) return fromCwd
  const fromProject = path.resolve(projectDir, rawPath)
  if (existsSync(fromProject)) return fromProject
  return fromCwd
}
