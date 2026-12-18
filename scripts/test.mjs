/** Run the Node and Python unit tests with one command (`npm test`). */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
let failed = false

const jsDir = path.join(root, 'tests', 'js')
const jsTests = readdirSync(jsDir).filter((name) => name.endsWith('.test.mjs')).sort().map((name) => path.join(jsDir, name))
console.log(`\n== Node unit tests (${jsTests.length} files) ==`)
let result = spawnSync(process.execPath, ['--test', ...jsTests], { cwd: root, stdio: 'inherit' })
if (result.status !== 0) failed = true

const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
console.log(`\n== Python unit tests (${python}) ==`)
result = spawnSync(python, ['-m', 'unittest', 'discover', '-s', path.join(root, 'tests', 'python'), '-p', 'test_*.py', '-v'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
})
if (result.error) {
  console.error(`Could not start ${python}: ${result.error.message}`)
  failed = true
} else if (result.status !== 0) failed = true

if (failed) {
  console.error('\nTest run failed.')
  process.exit(1)
}
console.log('\nAll unit tests passed.')
