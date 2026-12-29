/** Evidence-backed modeling plan validation and Markdown rendering. */
import { CONFIDENCE_LEVELS } from './constants.js'
import { isRecord } from './util.js'
import { validateContract } from './contract.js'
import { knownReferenceIds } from './reference.js'

export { knownReferenceIds } from './reference.js'

const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function isVec3(value, { positive = false } = {}) {
  return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === 'number' && Number.isFinite(n) && (!positive || n > 0))
}

function isRelativeProjectPath(value) {
  return typeof value === 'string' && value.trim().length > 0 && !/^[A-Za-z]:/.test(value) && !value.startsWith('/') && !value.startsWith('\\') && !value.split(/[\\/]/).includes('..')
}

export function planStats(plan) {
  const counts = { measured: 0, estimated: 0, guessed: 0 }
  const parts = Array.isArray(plan?.parts) ? plan.parts : []
  for (const part of parts) {
    if (part && CONFIDENCE_LEVELS.includes(part.confidence)) counts[part.confidence] += 1
  }
  return {
    parts: parts.length,
    evidence: Array.isArray(plan?.evidence) ? plan.evidence.length : 0,
    assumptions: Array.isArray(plan?.assumptions) ? plan.assumptions.length : 0,
    byConfidence: counts,
  }
}

/**
 * Validate a modeling plan. Returns `{ ok, errors, warnings }`; it never mutates the input.
 * The plan is intentionally small: it records evidence and part intent, not executable geometry.
 */
export function validatePlan(plan, reference = null) {
  const errors = []
  const warnings = []
  if (!isRecord(plan)) return { ok: false, errors: ['plan must be a JSON object'], warnings }
  if (!nonEmptyString(plan.title)) errors.push('plan.title must be a non-empty string')
  if (!nonEmptyString(plan.summary)) errors.push('plan.summary must describe what will be built and the main uncertainty')

  const scale = plan.scale
  if (!isRecord(scale)) {
    errors.push('plan.scale must be an object with status and basis')
  } else {
    if (!['known', 'estimated', 'unknown'].includes(scale.status)) errors.push('plan.scale.status must be known, estimated, or unknown')
    if (!nonEmptyString(scale.basis)) errors.push('plan.scale.basis must name the size evidence (for example a 600 mm tile) or say no size was available')
    if (scale.unit !== undefined && !nonEmptyString(scale.unit)) errors.push('plan.scale.unit must be a non-empty string when present')
  }

  const evidence = Array.isArray(plan.evidence) ? plan.evidence : null
  const evidenceIds = new Set()
  if (!evidence) errors.push('plan.evidence must be an array of evidence observations')
  else if (evidence.length === 0) errors.push('plan.evidence must contain at least one observation')
  if (evidence) {
    evidence.forEach((item, index) => {
      const where = `plan.evidence[${index}]`
      if (!isRecord(item)) { errors.push(`${where} must be an object`); return }
      if (!nonEmptyString(item.id) || !ID_PATTERN.test(item.id)) errors.push(`${where}.id must match ${ID_PATTERN}`)
      else if (evidenceIds.has(item.id)) errors.push(`${where}.id is duplicated: ${item.id}`)
      else evidenceIds.add(item.id)
      if (!nonEmptyString(item.source)) errors.push(`${where}.source must name a reference id or file`)
      if (!nonEmptyString(item.observation)) errors.push(`${where}.observation must state what was seen or measured`)
      if (!CONFIDENCE_LEVELS.includes(item.confidence)) errors.push(`${where}.confidence must be one of ${CONFIDENCE_LEVELS.join(', ')}`)
    })
  }

  const parts = Array.isArray(plan.parts) ? plan.parts : null
  if (!parts) errors.push('plan.parts must be an array of model parts')
  else if (parts.length === 0) errors.push('plan.parts must contain at least one part')
  const partIds = new Set()
  const objectOwners = new Map()
  if (parts) {
    parts.forEach((part, index) => {
      const where = `plan.parts[${index}]`
      if (!isRecord(part)) { errors.push(`${where} must be an object`); return }
      if (!nonEmptyString(part.id) || !ID_PATTERN.test(part.id)) errors.push(`${where}.id must match ${ID_PATTERN}`)
      else if (partIds.has(part.id)) errors.push(`${where}.id is duplicated: ${part.id}`)
      else partIds.add(part.id)
      if (!nonEmptyString(part.name)) errors.push(`${where}.name must be a non-empty string`)
      if (!CONFIDENCE_LEVELS.includes(part.confidence)) errors.push(`${where}.confidence must be one of ${CONFIDENCE_LEVELS.join(', ')}`)
      if (!Array.isArray(part.evidence) || part.evidence.length === 0) errors.push(`${where}.evidence must reference at least one evidence id`)
      else {
        for (const ref of part.evidence) {
          if (!nonEmptyString(ref)) errors.push(`${where}.evidence contains an empty reference`)
          else if (!evidenceIds.has(ref)) errors.push(`${where}.evidence references unknown evidence id: ${ref}`)
        }
      }
      if (part.dimensions_m !== undefined && !isVec3(part.dimensions_m, { positive: true })) errors.push(`${where}.dimensions_m must be three positive numbers [x, y, z] in metres`)
      if (part.position_m !== undefined && !isVec3(part.position_m)) errors.push(`${where}.position_m must be three finite numbers [x, y, z] in metres`)
      if (part.rotation_deg !== undefined && !isVec3(part.rotation_deg)) errors.push(`${where}.rotation_deg must be three finite numbers in degrees`)
      if (part.confidence === 'measured' && part.dimensions_m === undefined) warnings.push(`${where} (${part.name}) is marked measured but omits dimensions_m; add the measured dimensions when available`)
      if (part.objects !== undefined) {
        if (!Array.isArray(part.objects) || part.objects.length === 0 || part.objects.some((name) => !nonEmptyString(name))) {
          errors.push(`${where}.objects must be a non-empty array of Blender object names when present`)
        } else {
          const own = new Set()
          for (const name of part.objects) {
            if (own.has(name)) errors.push(`${where}.objects lists ${JSON.stringify(name)} more than once`)
            own.add(name)
            const owner = objectOwners.get(name)
            if (owner && owner !== part.id) errors.push(`${where}.objects maps ${JSON.stringify(name)} to more than one part (${JSON.stringify(owner)}, ${JSON.stringify(part.id)})`)
            else objectOwners.set(name, part.id)
          }
        }
      }
      if (part.objects === undefined && nonEmptyString(part.id)) {
        const owner = objectOwners.get(part.id)
        if (owner && owner !== part.id) errors.push(`${where}: default object ${JSON.stringify(part.id)} is already mapped to part ${JSON.stringify(owner)}`)
        else objectOwners.set(part.id, part.id)
      }
    })
  }

  if (plan.buildInputs !== undefined) {
    if (!Array.isArray(plan.buildInputs) || plan.buildInputs.length === 0 || plan.buildInputs.some((file) => !isRelativeProjectPath(file))) {
      errors.push('plan.buildInputs must be a non-empty array of relative file paths inside the project (no absolute paths or .. segments)')
    } else {
      const seen = new Set()
      for (const file of plan.buildInputs) {
        if (seen.has(file)) errors.push(`plan.buildInputs lists ${JSON.stringify(file)} more than once`)
        seen.add(file)
      }
    }
  }

  if (plan.camera !== undefined) {
    const camera = plan.camera
    if (!isRecord(camera)) errors.push('plan.camera must be an object with position_m, look_at_m, focal_length_mm, source and confidence')
    else {
      if (!isVec3(camera.position_m)) errors.push('plan.camera.position_m must be three finite numbers [x, y, z] in metres')
      if (!isVec3(camera.look_at_m)) errors.push('plan.camera.look_at_m must be three finite numbers [x, y, z] in metres')
      if (typeof camera.focal_length_mm !== 'number' || !Number.isFinite(camera.focal_length_mm) || camera.focal_length_mm < 8 || camera.focal_length_mm > 300) errors.push('plan.camera.focal_length_mm must be a number between 8 and 300')
      if (camera.sensor_width_mm !== undefined && (typeof camera.sensor_width_mm !== 'number' || !Number.isFinite(camera.sensor_width_mm) || camera.sensor_width_mm < 4 || camera.sensor_width_mm > 100)) errors.push('plan.camera.sensor_width_mm must be a number between 4 and 100 when present')
      if (!CONFIDENCE_LEVELS.includes(camera.confidence)) errors.push('plan.camera.confidence must be one of: ' + CONFIDENCE_LEVELS.join(', '))
      if (!nonEmptyString(camera.source)) errors.push('plan.camera.source must name the camera estimate or its evidence')
      if (camera.notes !== undefined && typeof camera.notes !== 'string') errors.push('plan.camera.notes must be a string when present')
    }
  }

  if (plan.reconstruction !== undefined) {
    const reconstruction = plan.reconstruction
    if (!isRecord(reconstruction)) errors.push('plan.reconstruction must be an object describing an external reconstruction or camera-solve input')
    else {
      if (!['mesh', 'point-cloud', 'depth', 'camera-solve', 'other'].includes(reconstruction.kind)) errors.push('plan.reconstruction.kind must be one of: mesh, point-cloud, depth, camera-solve, other')
      if (!nonEmptyString(reconstruction.source)) errors.push('plan.reconstruction.source must name the external tool, dataset, author or other origin')
      if (!CONFIDENCE_LEVELS.includes(reconstruction.confidence)) errors.push('plan.reconstruction.confidence must be one of: ' + CONFIDENCE_LEVELS.join(', '))
      if (reconstruction.method !== undefined && !nonEmptyString(reconstruction.method)) errors.push('plan.reconstruction.method must be a non-empty string when present')
      if (reconstruction.license !== undefined && !nonEmptyString(reconstruction.license)) errors.push('plan.reconstruction.license must be a non-empty string when present')
      else if (nonEmptyString(reconstruction.source) && reconstruction.source !== 'self-authored') warnings.push('plan.reconstruction.license is missing; record the external tool/dataset license before relying on it')
      if (reconstruction.notes !== undefined && typeof reconstruction.notes !== 'string') errors.push('plan.reconstruction.notes must be a string when present')
      if (reconstruction.files !== undefined) {
        if (!Array.isArray(reconstruction.files) || reconstruction.files.some((file) => !isRelativeProjectPath(file))) errors.push('plan.reconstruction.files must be an array of relative paths inside the project (no absolute paths or .. segments)')
      }
    }
  }

  if (plan.assumptions !== undefined) {
    if (!Array.isArray(plan.assumptions) || plan.assumptions.some((item) => typeof item !== 'string')) errors.push('plan.assumptions must be an array of strings')
  }

  if (plan.contract !== undefined) {
    const contractValidation = validateContract(plan.contract, plan, { knownReferenceIds: reference ? knownReferenceIds(reference) : null })
    errors.push(...contractValidation.errors)
    warnings.push(...contractValidation.warnings)
  }

  if (reference) {
    const known = knownReferenceIds(reference)
    if (known.size > 0 && evidence) {
      evidence.forEach((item, index) => {
        if (!isRecord(item) || !nonEmptyString(item.source)) return
        const source = item.source.trim()
        if (known.has(source)) return
        if (/[\\/]/.test(source) || /\.(png|jpe?g|webp|mp4|mov)$/i.test(source)) return
        warnings.push(`plan.evidence[${index}].source '${source}' does not match a reference id; use ids from references/reference.json for traceability`)
      })
    }
  }
  return { ok: errors.length === 0, errors, warnings }
}

function escapeTable(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

/** Render a human-readable plan document. */
export function renderPlanMarkdown(plan) {
  const stats = planStats(plan)
  const lines = []
  lines.push(`# Modeling plan — ${plan.title}`)
  lines.push('')
  lines.push(plan.summary || '')
  lines.push('')
  lines.push('## Scale')
  lines.push('')
  lines.push(`- Status: **${plan.scale?.status || 'unknown'}**`)
  lines.push(`- Basis: ${plan.scale?.basis || '(not stated)'}`)
  lines.push(`- Unit: ${plan.scale?.unit || 'm'}`)
  lines.push('')
  lines.push(`## Evidence (${stats.evidence})`)
  lines.push('')
  lines.push('| ID | Source | Observation | Confidence |')
  lines.push('| --- | --- | --- | --- |')
  for (const item of plan.evidence || []) lines.push(`| ${escapeTable(item.id)} | ${escapeTable(item.source)} | ${escapeTable(item.observation)} | ${escapeTable(item.confidence)} |`)
  lines.push('')
  lines.push(`## Parts (${stats.parts})`)
  lines.push('')
  lines.push('| ID | Name | Dimensions (m) | Position (m) | Confidence | Evidence |')
  lines.push('| --- | --- | --- | --- | --- | --- |')
  for (const part of plan.parts || []) {
    lines.push(`| ${escapeTable(part.id)} | ${escapeTable(part.name)} | ${escapeTable((part.dimensions_m || []).join(' × ') || '—')} | ${escapeTable((part.position_m || []).join(', ') || '—')} | ${escapeTable(part.confidence)} | ${escapeTable((part.evidence || []).join(', '))} |`)
  }
  lines.push('')
  if (isRecord(plan.camera)) {
    lines.push('## Reference camera (optional)')
    lines.push('')
    lines.push(`- Position (m): ${escapeTable((plan.camera.position_m || []).join(', '))}`)
    lines.push(`- Look at (m): ${escapeTable((plan.camera.look_at_m || []).join(', '))}`)
    lines.push(`- Focal length: ${escapeTable(plan.camera.focal_length_mm)} mm`)
    if (plan.camera.sensor_width_mm !== undefined) lines.push(`- Sensor width: ${escapeTable(plan.camera.sensor_width_mm)} mm`)
    lines.push(`- Confidence: ${escapeTable(plan.camera.confidence)}; source: ${escapeTable(plan.camera.source)}`)
    if (plan.camera.notes) lines.push(`- Notes: ${escapeTable(plan.camera.notes)}`)
    lines.push('')
  }
  if (isRecord(plan.reconstruction)) {
    lines.push('## External reconstruction provenance (optional)')
    lines.push('')
    lines.push(`- Kind: ${escapeTable(plan.reconstruction.kind || '(not set)')}; confidence: ${escapeTable(plan.reconstruction.confidence || '(not set)')}`)
    lines.push(`- Source: ${escapeTable(plan.reconstruction.source || '(not set)')}`)
    if (plan.reconstruction.method) lines.push(`- Method: ${escapeTable(plan.reconstruction.method)}`)
    if (plan.reconstruction.license) lines.push(`- License: ${escapeTable(plan.reconstruction.license)}`)
    if (Array.isArray(plan.reconstruction.files) && plan.reconstruction.files.length > 0) lines.push(`- Files: ${escapeTable(plan.reconstruction.files.join(', '))}`)
    if (plan.reconstruction.notes) lines.push(`- Notes: ${escapeTable(plan.reconstruction.notes)}`)
    lines.push('')
  }
  if (Array.isArray(plan.assumptions) && plan.assumptions.length > 0) {
    lines.push('## Assumptions')
    lines.push('')
    for (const item of plan.assumptions) lines.push(`- ${item}`)
    lines.push('')
  }
  lines.push('---')
  lines.push('Confidence legend: **measured** — directly observed or fixed by a known dimension; **estimated** — inferred from proportions or perspective; **guessed** — not visible in the references.')
  lines.push('')
  return lines.join('\n')
}

/** Normalize a plan into a stable shape while preserving its extra fields. */
export function normalizePlan(plan) {
  return {
    ...plan,
    title: String(plan.title).trim(),
    summary: String(plan.summary).trim(),
    scale: { unit: 'm', ...plan.scale, basis: String(plan.scale.basis).trim() },
    evidence: plan.evidence.map((item) => ({ ...item, id: item.id.trim(), source: item.source.trim(), observation: item.observation.trim(), confidence: item.confidence })),
    parts: plan.parts.map((part) => ({ ...part, id: part.id.trim(), name: part.name.trim(), confidence: part.confidence, evidence: [...new Set(part.evidence)] })),
    assumptions: Array.isArray(plan.assumptions) ? plan.assumptions.map(String) : [],
  }
}
