/** dsh-blender-anything — DSH host plugin entry. */
import { normalizeConfig, DEFAULT_CONFIG } from './config.js'
import { VIEWS, VIDEO_BACKENDS } from './constants.js'
import { createTools } from './tools.js'
import { registerBundledSkill } from './skill.js'

export const name = 'dsh-blender-anything'
export const inject = ['tools']

let Schema = null
for (const specifier of ['@deepseek-ai/schemastery', 'schemastery']) {
  try {
    const mod = await import(/* webpackIgnore: true */ specifier)
    const candidate = mod?.default ?? mod
    if (candidate && typeof candidate.object === 'function') { Schema = candidate; break }
  } catch {
    // The host provides schemastery in supported DSH profiles; fall back to normalizeConfig validation.
  }
}

/**
 * Config schema for the bundle row. `apply()` still runs `normalizeConfig`, so the plugin
 * behaves the same when schemastery is unavailable or a caller bypasses the schema.
 */
export const Config = Schema
  ? Schema.object({
      blenderPath: Schema.string().default('').description('Blender executable path. Empty means auto-discover.'),
      pythonPath: Schema.string().default('').description('Python 3.10+ interpreter path. Empty means auto-discover.'),
      ffmpegPath: Schema.string().default('').description('ffmpeg executable path. Empty means auto-discover (FFMPEG_PATH, PATH).'),
      ffprobePath: Schema.string().default('').description('ffprobe executable path. Optional; empty means auto-discover (FFPROBE_PATH, PATH).'),
      scultaPath: Schema.string().default('').description('Optional external Sculta CLI path (GPL-3.0-or-later, not bundled). Empty means auto-discover (SCULTA_PATH, PATH).'),
      scultaTimeoutSeconds: Schema.number().min(10).max(3600).default(DEFAULT_CONFIG.scultaTimeoutSeconds).description('Timeout in seconds for one optional Sculta evaluation (default 120).'),
      videoBackend: Schema.string().pattern(/^(auto|ffmpeg|opencv)$/).default(DEFAULT_CONFIG.videoBackend).description('Video decoder preference: auto (ffmpeg then OpenCV), ffmpeg (require ffmpeg), or opencv.'),
      videoSampleFps: Schema.number().min(0.1).max(30).default(DEFAULT_CONFIG.videoSampleFps).description('Target sampled video frames per second before the maxVideoFrames cap (default 1; raise for denser short-video sampling).'),
      maxVideoFrames: Schema.number().min(1).max(60).default(DEFAULT_CONFIG.maxVideoFrames).description('Maximum number of keyframes to extract per video.'),
      highResolutionMinEdge: Schema.number().min(256).max(8192).default(DEFAULT_CONFIG.highResolutionMinEdge).description('Longest-side threshold in pixels for a high-resolution still.'),
      blenderTimeoutSeconds: Schema.number().min(10).max(3600).default(DEFAULT_CONFIG.blenderTimeoutSeconds).description('Timeout in seconds for one Blender build or render.'),
      renderSize: Schema.number().min(256).max(2048).default(DEFAULT_CONFIG.renderSize).description('Square preview render size in pixels.'),
      renderViews: Schema.array(Schema.string()).default([...DEFAULT_CONFIG.renderViews]).description(`Default preview views: ${VIEWS.join(', ')}.`),
      renderEngine: Schema.string().pattern(/^(workbench|eevee)$/).default(DEFAULT_CONFIG.renderEngine).description('Preview render engine: workbench (material viewport colours, default) or eevee (scene materials, textures, world and lights).'),
      renderLookdev: Schema.boolean().default(DEFAULT_CONFIG.renderLookdev).description('Default lookdev studio rig: temporary three-point area lights, neutral world and floor; implies EEVEE for that render.'),
    })
  : undefined

/**
 * Register the bundled skill and four DSH tools. Every registration is an effect, so
 * plugin unload and HMR remove the tools and the skill provider.
 */
export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig ?? {})
  registerBundledSkill(ctx)
  const tools = createTools(config)
  for (const tool of tools) {
    ctx.effect(() => ctx.tools.register(tool), `dsh-blender-anything:${tool.name}`)
  }
}

export const __internals = { normalizeConfig, DEFAULT_CONFIG }
