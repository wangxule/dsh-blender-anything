/** Validate the package manifest, DSH bundle resources, detail docs, icon and screenshots. */
import { readFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const failures = []
const passes = []
function check(condition, label, detail = '') {
  if (condition) passes.push(label)
  else failures.push(detail ? `${label}: ${detail}` : label)
}
async function fileText(rel) { return await readFile(path.join(root, rel), 'utf8') }
async function fileSize(rel) { return (await stat(path.join(root, rel))).size }
function isFile(rel) { return existsSync(path.join(root, rel)) }

const pkg = JSON.parse(await fileText('package.json'))
check(pkg.name === 'dsh-blender-anything', 'package name is dsh-blender-anything')
check(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version), 'package version is semver', String(pkg.version))
check(pkg.license === 'MIT', 'package license is MIT')
check(pkg.type === 'module', 'package is ESM')
check(Boolean(pkg.dsh?.bundle?.patch), 'package declares dsh.bundle.patch')
check(typeof pkg.engines?.dsh === 'string' && pkg.engines.dsh.includes('0.3.0-rc.3'), 'engines.dsh includes the tested DSH version')
check(pkg.exports?.['.'] && isFile(pkg.exports['.'].replace(/^\.\//, '')), 'exports[.] points to an existing file')
check(pkg.exports?.['./icon'] && isFile(pkg.exports['./icon'].replace(/^\.\//, '')), 'exports[./icon] points to an existing file')
check(pkg.exports?.['./locale/*.json'] === './locale/*.json', 'exports locale JSON wildcard')
for (const entry of ['src', 'scripts', 'skills', 'locale', 'docs', 'assets', 'examples', 'cordis.patch.yml', 'README.md', 'README.zh.md', 'LICENSE', 'NOTICE', 'CHANGELOG.md', 'SECURITY.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'screenshots.json']) {
  check(Array.isArray(pkg.files) && pkg.files.includes(entry), `package files includes ${entry}`)
}
check(isFile('package-lock.json'), 'package-lock.json exists for reproducible CI')

// DSH bundle patch
const patch = await fileText(pkg.dsh?.bundle?.patch || 'cordis.patch.yml')
check(/^- insert:/m.test(patch), 'cordis.patch.yml has an insert list')
check(/id:\s*dsh-blender-anything\b/.test(patch), 'cordis.patch.yml id is dsh-blender-anything')
check(/name:\s*dsh-blender-anything\b/.test(patch), 'cordis.patch.yml name is dsh-blender-anything')

// Display metadata and detail docs
for (const locale of ['en', 'zh']) {
  const meta = JSON.parse(await fileText(`locale/${locale}.json`))?.meta
  check(Boolean(meta?.title), `locale/${locale}.json meta.title exists`)
  check(typeof meta?.description === 'string' && meta.description.length >= 80, `locale/${locale}.json meta.description is substantive`)
  check(typeof meta?.detail === 'string' && meta.detail.endsWith('.md') && isFile(meta.detail), `locale/${locale}.json meta.detail exists (${meta?.detail})`)
  const detailText = await fileText(meta.detail)
  const lines = detailText.trim().split(/\r?\n/).filter((line) => line.trim().length > 0)
  check(lines.length === 1, `locale/${locale} detail document contains exactly one image line`, `found ${lines.length} non-empty lines`)
  const match = /^!\[([^\]]+)\]\(([^)]+)\)$/.exec(lines[0] || '')
  check(Boolean(match), `locale/${locale} detail image is valid Markdown`)
  if (match) {
    check(match[1].trim().length >= 8, `locale/${locale} detail alt text is meaningful`)
    check(isFile(path.posix.join(path.posix.dirname(meta.detail), match[2])), `locale/${locale} detail image target exists`)
  }
}
const preview = await fileText('docs/preview.svg')
check(/<svg[^>]*width="640"[^>]*height="300"/.test(preview), 'docs/preview.svg is 640x300')
check(!/<text\b|<script\b|<foreignObject\b/i.test(preview), 'docs/preview.svg has no text, script or foreignObject')
check(!/https?:\/\//.test(preview.replace(/xmlns="[^"]*"/g, '')), 'docs/preview.svg has no remote resources')
check((await fileSize('docs/preview.svg')) <= 1024 * 1024, 'docs/preview.svg is at most 1 MiB')

// Icons
const iconSvg = await fileText('assets/icon.svg')
check(/<svg[^>]*viewBox="0 0 512 512"/.test(iconSvg), 'assets/icon.svg declares a 512 viewBox')
check((await fileSize('assets/icon.svg')) <= 256 * 1024, 'assets/icon.svg is within the 256 KiB icon limit')
const png = await readFile(path.join(root, 'assets/icon-180.png'))
check(png.length > 1000 && png[0] === 0x89 && png.toString('ascii', 1, 4) === 'PNG', 'assets/icon-180.png has a PNG signature')
check(png.readUInt32BE(16) === 180 && png.readUInt32BE(20) === 180, 'assets/icon-180.png is 180x180', `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`)

// Skill discovery metadata
const skillText = await fileText('skills/blender-anything/SKILL.md')
const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skillText)?.[1] || ''
const name = /^name:\s*(.+)$/m.exec(frontmatter)?.[1]?.trim()
const description = /^description:\s*(.+)$/m.exec(frontmatter)?.[1]?.trim() || ''
check(name === 'blender-anything', 'bundled skill frontmatter name is blender-anything')
check(description.length >= 80 && description.length < 500, 'bundled skill description fits the DSH catalog bound', `length ${description.length}`)
for (const toolName of ['blender_anything_ingest', 'blender_anything_plan', 'blender_anything_run', 'blender_anything_review']) {
  check(skillText.includes(toolName), `bundled skill mentions ${toolName}`)
  check(isFile('src/tools.js') && (await fileText('src/tools.js')).includes(toolName), `src/tools.js defines ${toolName}`)
}

// Source, scripts, docs and tests
const requiredFiles = [
  'src/index.js', 'src/config.js', 'src/tools.js', 'src/media.js', 'src/plan.js', 'src/project.js', 'src/blender.js', 'src/review.js', 'src/runtime.js', 'src/process.js', 'src/skill.js', 'src/util.js', 'src/constants.js',
  'scripts/ba_media.py', 'scripts/ba_blender.py', 'scripts/ba_compare.py', 'scripts/test.mjs', 'scripts/validate-package.mjs',
  'skills/blender-anything/references/plan-and-evidence.md', 'skills/blender-anything/references/build-guide.md', 'skills/blender-anything/references/build-template.py', 'skills/blender-anything/references/review-checklist.md', 'skills/blender-anything/references/tool-reference.md',
  'README.md', 'README.zh.md', 'LICENSE', 'NOTICE', 'CHANGELOG.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'SECURITY.md',
  'docs/architecture.md', 'docs/usage.md', 'docs/prior-art.md', 'docs/market-submission.md', 'docs/testing.md', 'docs/verification.md',
  'tests/e2e/run-e2e.mjs', '.github/workflows/ci.yml',
  'examples/desk-lamp/README.md', 'examples/desk-lamp/BRIEF.md',
  'examples/desk-lamp/video/nook01_orbit.mp4', 'examples/desk-lamp/solution/build.py', 'examples/desk-lamp/solution/plan.json',
]
for (const rel of requiredFiles) check(isFile(rel), `required file exists: ${rel}`)
for (const rel of ['README.md', 'README.zh.md', 'LICENSE', 'NOTICE', 'CONTRIBUTING.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md']) {
  if (!isFile(rel)) continue
  const text = await fileText(rel)
  check(text.trim().length > 100, `${rel} has content`)
  check(text.endsWith('\n'), `${rel} ends with a newline`)
}

// Market screenshots (optional but declared)
if (isFile('screenshots.json')) {
  const screenshots = JSON.parse(await fileText('screenshots.json'))
  const list = Array.isArray(screenshots) ? screenshots : screenshots?.screenshots
  check(Array.isArray(list) && list.length >= 1 && list.length <= 8, 'screenshots.json lists 1-8 images')
  for (const rel of list || []) {
    check(isFile(rel), `screenshot exists: ${rel}`)
    check(/\.(png|jpe?g|webp)$/i.test(rel), `screenshot is a raster image: ${rel}`)
  }
} else {
  failures.push('screenshots.json is missing')
}

// Example reference media should be substantial but reasonably sized.
if (isFile('examples/desk-lamp/video/nook01_orbit.mp4')) {
  check((await fileSize('examples/desk-lamp/video/nook01_orbit.mp4')) > 20_000, 'example orbit video is not empty')
}

console.log(`Package validation: ${passes.length} passed, ${failures.length} failed.`)
if (failures.length > 0) {
  for (const failure of failures) console.error('  FAIL ' + failure)
  process.exit(1)
}
console.log('OK: package manifest, bundle patch, locales, detail docs, icon, skill and required documents are valid.')