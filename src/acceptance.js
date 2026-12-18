/** Deterministic workflow acceptance checks (not a quality score). */
import { isRecord } from './util.js'

function lastOkIndex(events, kind) {
  let found = -1
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]
    if (isRecord(event) && event.kind === kind && event.ok !== false) found = index
  }
  return found
}

function timeAt(value) {
  if (typeof value !== 'string') return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : null
}

/**
 * Derive deterministic acceptance checks from the project timeline and latest state.
 * These answer "was the evidence workflow completed?", never "is the model good?".
 *
 * @param {object} input planValid, latestBuild, buildScript, latestReview, deliverables, timeline
 * @returns {object} { ok, checks, missing, note }
 */
export function deriveAcceptance({ planValid = false, latestBuild = null, buildScript = null, latestReview = null, deliverables = null, timeline = [] } = {}) {
  const events = Array.isArray(timeline) ? timeline : []
  const buildIndex = lastOkIndex(events, 'build')
  const compareIndex = lastOkIndex(events, 'compare')
  const exportIndex = lastOkIndex(events, 'export')
  const hasSequenceEvents = buildIndex >= 0 || compareIndex >= 0 || exportIndex >= 0
  const buildOk = isRecord(latestBuild) && latestBuild.ok === true
  const scriptMatches = Boolean(
    buildOk && buildScript && typeof buildScript.sha256 === 'string' && buildScript.sha256.length > 0 &&
    buildScript.sha256 === buildScript.latestBuildSha256 && buildScript.changed !== true,
  )
  const meshAuditOk = Boolean(buildOk && latestBuild.stats?.meshAudit?.ok === true)

  let reviewAfterBuild = false
  let exportAfterReview = false
  if (hasSequenceEvents) {
    reviewAfterBuild = buildIndex >= 0 && compareIndex > buildIndex && Boolean(latestReview)
    exportAfterReview = compareIndex >= 0 && exportIndex > compareIndex && Boolean(deliverables)
  } else {
    const buildTime = timeAt(latestBuild?.at)
    const reviewTime = timeAt(latestReview?.at)
    const exportTime = timeAt(deliverables?.at)
    reviewAfterBuild = Boolean(buildTime !== null && reviewTime !== null && reviewTime >= buildTime && latestReview)
    exportAfterReview = Boolean(reviewTime !== null && exportTime !== null && exportTime >= reviewTime && deliverables)
  }
  const glbReadbackOk = Boolean(deliverables?.glbReadback?.ok === true)
  const checks = [
    { id: 'plan', ok: Boolean(planValid), detail: planValid ? 'plan.json is valid' : 'No valid plan.json' },
    { id: 'buildMatchesScript', ok: scriptMatches, detail: scriptMatches ? 'latest build was produced by the current build.py' : 'No matching build for the current build.py' },
    { id: 'meshAudit', ok: meshAuditOk, detail: meshAuditOk ? 'latest meshAudit is clean' : 'No clean meshAudit in the latest build' },
    { id: 'reviewAfterBuild', ok: reviewAfterBuild, detail: reviewAfterBuild ? 'a reference/render review exists after the latest build' : 'No reference/render review after the latest build' },
    { id: 'exportAfterReview', ok: exportAfterReview, detail: exportAfterReview ? 'deliverables were exported after the latest review' : 'No export after the latest review' },
    { id: 'glbReadback', ok: glbReadbackOk, detail: glbReadbackOk ? 'exported GLB readback is valid' : 'No successful GLB readback in deliverables' },
  ]
  const missing = checks.filter((check) => !check.ok).map((check) => check.id)
  return {
    ok: missing.length === 0,
    checks,
    missing,
    note: 'Deterministic workflow evidence checks only: plan valid, build matches script, Mesh QA clean, review after build, export after review, GLB readback. This is not a visual quality score or an accuracy claim.',
  }
}
