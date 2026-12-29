/** Shared reference-id helpers for plans, reviews and contracts. */
import { isRecord } from './util.js'

/** All reference ids and indexed derived paths known from references/reference.json. */
export function knownReferenceIds(reference) {
  const ids = new Set()
  if (!isRecord(reference)) return ids
  for (const source of Array.isArray(reference.sources) ? reference.sources : []) if (source?.id) ids.add(source.id)
  const derived = isRecord(reference.derived) ? reference.derived : {}
  for (const frame of Array.isArray(derived.frames) ? derived.frames : []) if (frame?.id) ids.add(frame.id)
  for (const closeup of Array.isArray(derived.closeups) ? derived.closeups : []) if (closeup?.id) ids.add(closeup.id)
  if (derived.imageOverview) {
    ids.add(derived.imageOverview)
    ids.add('imageOverview')
  }
  for (const sheet of Array.isArray(derived.videoSheets) ? derived.videoSheets : []) {
    if (sheet?.videoId) ids.add(sheet.videoId)
    if (sheet?.path) ids.add(sheet.path)
  }
  for (const grid of Array.isArray(derived.grids) ? derived.grids : []) {
    if (grid?.id) ids.add(grid.id)
    if (grid?.path) ids.add(grid.path)
  }
  return ids
}
