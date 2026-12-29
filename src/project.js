/** Project directory layout and durable `project.json` state. */
import { existsSync, statSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { readJsonFile, writeJsonFile, nowIso, isRecord } from './util.js'
import { SCHEMA_VERSION } from './constants.js'
import path from 'node:path'

export function projectPaths(projectDir) {
  return {
    root: projectDir,
    projectJson: path.join(projectDir, 'project.json'),
    referenceJson: path.join(projectDir, 'references', 'reference.json'),
    evidenceMd: path.join(projectDir, 'references', 'EVIDENCE.md'),
    planJson: path.join(projectDir, 'plan.json'),
    planMd: path.join(projectDir, 'plan.md'),
    buildScript: path.join(projectDir, 'build.py'),
    sceneBlend: path.join(projectDir, 'scene.blend'),
    rendersDir: path.join(projectDir, 'renders'),
    reviewsDir: path.join(projectDir, 'reviews'),
    deliverablesDir: path.join(projectDir, 'deliverables'),
    runsDir: path.join(projectDir, 'runs'),
    evidenceDir: path.join(projectDir, 'evidence'),
    engineEvidenceDir: path.join(projectDir, 'evidence', 'engine'),
    lockJson: path.join(projectDir, 'evidence', 'lock.json'),
  }
}

export function emptyProject(title = 'Untitled Blender Anything project') {
  const now = nowIso()
  return {
    schemaVersion: SCHEMA_VERSION,
    title,
    createdAt: now,
    updatedAt: now,
    iteration: 0,
    references: null,
    plan: null,
    latestBuild: null,
    latestReview: null,
    deliverables: null,
    latestSculta: null,
    timeline: [],
  }
}

export async function ensureProjectDir(rawDir) {
  if (typeof rawDir !== 'string' || rawDir.trim().length === 0) throw new Error('project_dir must be an absolute directory path')
  const projectDir = path.resolve(rawDir)
  if (existsSync(projectDir)) {
    if (!statSync(projectDir).isDirectory()) throw new Error(`project_dir is not a directory: ${projectDir}`)
  } else {
    await mkdir(projectDir, { recursive: true })
  }
  return projectDir
}

export async function loadProject(projectDir, options = {}) {
  const { create = false, title } = options
  const file = projectPaths(projectDir).projectJson
  let project = await readJsonFile(file)
  if (!isRecord(project)) {
    if (!create) return null
    project = emptyProject(title || path.basename(projectDir) || 'Untitled Blender Anything project')
    await writeJsonFile(file, project)
  }
  return project
}

export async function saveProject(projectDir, project) {
  project.updatedAt = nowIso()
  await writeJsonFile(projectPaths(projectDir).projectJson, project)
  return project
}

/**
 * Mutate and persist project.json atomically enough for one sequential agent session.
 * The callback may be async and return a value; that value is returned to the caller.
 */
export async function updateProject(projectDir, title, mutate) {
  const project = await loadProject(projectDir, { create: true, title: title || path.basename(projectDir) })
  if (title && (!project.title || project.title === 'Untitled Blender Anything project')) project.title = title
  const result = await mutate(project)
  await saveProject(projectDir, project)
  return { project, value: result }
}

export async function readReference(projectDir) {
  return await readJsonFile(projectPaths(projectDir).referenceJson)
}

export async function readPlan(projectDir) {
  return await readJsonFile(projectPaths(projectDir).planJson)
}

/** Latest iteration directory (`renders/iter-NN`) or null when none exists. */
export function iterationLabel(iteration) {
  return `iter-${String(iteration).padStart(2, '0')}`
}

export function latestIteration(project) {
  const value = project && Number.isInteger(project.iteration) ? project.iteration : 0
  return value > 0 ? value : 1
}
