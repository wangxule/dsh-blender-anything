/** Plugin defaults and validation for the DSH config row. */
import { VIEWS, RENDER_ENGINES, VIDEO_BACKENDS } from './constants.js'

export const DEFAULT_CONFIG = Object.freeze({
  blenderPath: '',
  pythonPath: '',
  ffmpegPath: '',
  ffprobePath: '',
  scultaPath: '',
  scultaTimeoutSeconds: 120,
  videoBackend: 'auto',
  videoSampleFps: 1,
  maxVideoFrames: 12,
  highResolutionMinEdge: 1600,
  blenderTimeoutSeconds: 480,
  renderSize: 800,
  renderViews: Object.freeze(['front', 'right', 'back', 'iso']),
  renderEngine: 'workbench',
  renderLookdev: false,
})

function asRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function readInt(input, key, fallback, min, max) {
  const value = input[key]
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Config ${key} must be an integer between ${min} and ${max}; got ${JSON.stringify(value)}`)
  }
  return value
}

function readPath(input, key) {
  const value = input[key]
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string' || (value.length > 0 && value.trim().length === 0)) {
    throw new Error(`Config ${key} must be a string path (empty means auto-discover)`)
  }
  return value.trim()
}

function readNumber(input, key, fallback, min, max) {
  const value = input[key]
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Config ${key} must be a number between ${min} and ${max}; got ${JSON.stringify(value)}`)
  }
  return value
}

function readBoolean(input, key, fallback) {
  const value = input[key]
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') {
    throw new Error(`Config ${key} must be a boolean; got ${JSON.stringify(value)}`)
  }
  return value
}

function readEnum(input, key, fallback, allowed) {
  const value = input[key]
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new Error(`Config ${key} must be one of ${allowed.join(', ')}; got ${JSON.stringify(value)}`)
  }
  return value
}

/**
 * Validate the plugin row's config and fill defaults. Throws an Error naming the
 * invalid field so a bad cordis.patch.yml fails at load instead of silently changing behavior.
 */
export function normalizeConfig(raw) {
  const input = asRecord(raw)
  const unknown = Object.keys(input).filter((key) => !(key in DEFAULT_CONFIG))
  if (unknown.length > 0) throw new Error(`Unknown dsh-blender-anything config field(s): ${unknown.join(', ')}`)
  const renderViews = input.renderViews === undefined ? [...DEFAULT_CONFIG.renderViews] : input.renderViews
  if (!Array.isArray(renderViews) || renderViews.length === 0) {
    throw new Error('Config renderViews must be a non-empty array of view names')
  }
  for (const view of renderViews) {
    if (typeof view !== 'string' || !VIEWS.includes(view)) {
      throw new Error(`Config renderViews contains an unknown view ${JSON.stringify(view)}; valid views: ${VIEWS.join(', ')}`)
    }
  }
  return {
    blenderPath: readPath(input, 'blenderPath'),
    pythonPath: readPath(input, 'pythonPath'),
    ffmpegPath: readPath(input, 'ffmpegPath'),
    ffprobePath: readPath(input, 'ffprobePath'),
    scultaPath: readPath(input, 'scultaPath'),
    scultaTimeoutSeconds: readInt(input, 'scultaTimeoutSeconds', DEFAULT_CONFIG.scultaTimeoutSeconds, 10, 3600),
    videoBackend: readEnum(input, 'videoBackend', DEFAULT_CONFIG.videoBackend, VIDEO_BACKENDS),
    videoSampleFps: readNumber(input, 'videoSampleFps', DEFAULT_CONFIG.videoSampleFps, 0.1, 30),
    maxVideoFrames: readInt(input, 'maxVideoFrames', DEFAULT_CONFIG.maxVideoFrames, 1, 60),
    highResolutionMinEdge: readInt(input, 'highResolutionMinEdge', DEFAULT_CONFIG.highResolutionMinEdge, 256, 8192),
    blenderTimeoutSeconds: readInt(input, 'blenderTimeoutSeconds', DEFAULT_CONFIG.blenderTimeoutSeconds, 10, 3600),
    renderSize: readInt(input, 'renderSize', DEFAULT_CONFIG.renderSize, 256, 2048),
    renderViews: [...new Set(renderViews)],
    renderEngine: readEnum(input, 'renderEngine', DEFAULT_CONFIG.renderEngine, RENDER_ENGINES),
    renderLookdev: readBoolean(input, 'renderLookdev', DEFAULT_CONFIG.renderLookdev),
  }
}
