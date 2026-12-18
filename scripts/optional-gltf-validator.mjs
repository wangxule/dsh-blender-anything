#!/usr/bin/env node
/**
 * Optional external glTF validation using the Khronos glTF-Validator (not bundled).
 *
 * Usage: node scripts/optional-gltf-validator.mjs <file.glb|file.gltf> [--json]
 * If the optional package is absent this exits 0 with available:false/skipped:true.
 * The built-in dependency-free GLB readback remains the default structural check.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const argv = process.argv.slice(2)
const jsonOnly = argv.includes('--json')
const target = argv.find((arg) => !arg.startsWith('--'))
if (!target) {
  console.error('Usage: node scripts/optional-gltf-validator.mjs <file.glb> [--json]')
  process.exit(2)
}
const file = path.resolve(target)
let validator = null
if (process.env.BA_GLTF_VALIDATOR_DISABLE !== '1') {
  try { validator = await import('gltf-validator') } catch (error) { validator = null }
}
if (!validator) {
  const result = { available: false, skipped: true, reason: 'Optional dependency gltf-validator is not installed. Install it separately (for example: npm install --no-save gltf-validator) or run the Khronos validator outside this plugin. The built-in glbReadback never depends on it.', file }
  console.log(JSON.stringify(result, null, 2))
  process.exit(0)
}
let bytes
try { bytes = new Uint8Array(await readFile(file)) } catch (error) { console.error('Cannot read ' + file + ': ' + error.message); process.exit(2) }
try {
  const validateBytes = validator.validateBytes || validator.default?.validateBytes
  const report = await validateBytes(bytes, { uri: path.basename(file), maxIssues: 1000 })
  const issues = report.issues || {}
  const result = { available: true, skipped: false, file, validatorVersion: report.validatorVersion || null, mimeType: report.mimeType || null, issuedAt: report.issuedAt || null, validator: report.validator || null, issues: { numErrors: issues.numErrors || 0, numWarnings: issues.numWarnings || 0, numInfos: issues.numInfos || 0, numHints: issues.numHints || 0, truncated: issues.truncated === true, messages: (issues.messages || []).slice(0, 100).map((m) => ({ code: m.code, severity: m.severity, pointer: m.pointer, message: m.message })) } }
  if (jsonOnly) console.log(JSON.stringify(result, null, 2))
  else console.log('Optional glTF validator: ' + (result.issues.numErrors ? result.issues.numErrors + ' error(s)' : 'no errors') + ', ' + result.issues.numWarnings + ' warning(s). This is an optional external check; it is not part of the built-in acceptance gate.')
  process.exitCode = 0
} catch (error) { console.error('Optional glTF validator failed: ' + (error?.message || error)); process.exitCode = 1 }
