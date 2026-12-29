/** Shared constants for dsh-blender-anything. */
import { readFileSync } from 'node:fs'

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

export const PLUGIN_VERSION = packageJson.version
export const PLUGIN_NAME = 'dsh-blender-anything'
export const SKILL_NAME = 'blender-anything'
export const SKILL_PRECISION_NAME = 'blender-precision'
export const SKILL_CRAFT_NAME = 'blender-craft'
export const SKILL_PRODUCTION_NAME = 'blender-production'
export const SKILL_PROVIDER = 'dsh-blender-anything'
export const SKILL_PACK_ENV = 'BLENDER_ANYTHING_SKILL_PACK'
export const SKILL_PACK_FULL = 'full'
export const SKILL_RANK = 601
export const SKILL_PRECISION_RANK = 602
export const SKILL_CRAFT_RANK = 603
export const SKILL_PRODUCTION_RANK = 604
export const SKILL_DESCRIPTION_MAX_LENGTH = 500
export const SKILL_MANIFEST_SCHEMA_VERSION = 1
export const VIEWS = ['front', 'right', 'back', 'left', 'top', 'iso', 'iso_back', 'refcam']
export const RENDER_ENGINES = ['workbench', 'eevee']
export const VIDEO_BACKENDS = ['auto', 'ffmpeg', 'opencv']
export const CONFIDENCE_LEVELS = ['measured', 'estimated', 'guessed']
export const SCHEMA_VERSION = 1
export const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v']
export const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff']
export const CASE_SCALE = 'm'
