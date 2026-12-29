import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  CONTRACT_MAX_REQUIRED_REFERENCES,
  CONTRACT_MAX_TOLERANCE,
  CONTRACT_MIN_TOLERANCE,
  CONTRACT_TOLERANCE_DEFAULT,
  CONTRACT_VERSION,
  defaultRequiredParts,
  evaluateContract,
  requiredPartIds,
  resolveContract,
  validateContract,
} from '../../src/contract.js'
import { normalizePlan, validatePlan } from '../../src/plan.js'
import { createBuildEvidenceLock } from '../../src/evidence-lock.js'
import { getEngineInfo, hashJson } from '../../src/engine.js'
import { recordIterationLedgerEntry } from '../../src/iteration-ledger.js'
import { knownReferenceIds } from '../../src/reference.js'
import { buildReferenceLookup } from '../../src/review.js'
import { sha256File } from '../../src/util.js'

const CONTRACT_ENGINE_OPS = [
  'audit_mesh', 'audit_scene', 'audit_duplicates', 'audit_connectivity',
  'audit_gate', 'audit_overlap', 'audit_interference',
  'clear_check', 'asm_scan', 'asm_gate',
]

const evidence = [{ id: 'e1', source: 'image-01', observation: 'measured front elevation', confidence: 'measured' }]

const basePlan = {
  title: 'Calibrated bracket',
  summary: 'A bracket with measured base/cap dimensions and one estimated arm.',
  scale: { status: 'known', basis: 'calibrated front elevation', unit: 'm' },
  evidence,
  parts: [
    { id: 'base', name: 'Base', confidence: 'measured', evidence: ['e1'], dimensions_m: [0.12, 0.08, 0.04], objects: ['Base'] },
    { id: 'cap', name: 'Cap', confidence: 'measured', evidence: ['e1'], dimensions_m: [0.12, 0.08, 0.01], objects: ['Cap'] },
    { id: 'arm', name: 'Arm', confidence: 'estimated', evidence: ['e1'], dimensions_m: [0.1, 0.02, 0.02] },
  ],
}

const barePlan = {
  ...basePlan,
  parts: [
    ...basePlan.parts,
    { id: 'bare', name: 'Bare measured part', confidence: 'measured', evidence: ['e1'] },
  ],
}

function okContract(contract, plan = basePlan, options = undefined) {
  const result = resolveContract(contract, plan, options)
  assert.equal(result.ok, true, result.errors.join('; '))
  assert.deepEqual(result.errors, [])
  return result.contract
}

function rejected(contract, pattern, plan = basePlan, options = undefined) {
  const result = resolveContract(contract, plan, options)
  assert.equal(result.ok, false, 'expected contract rejection')
  assert.ok(result.errors.some((error) => pattern.test(error)), `expected ${pattern} in ${JSON.stringify(result.errors)}`)
  return result
}

test('resolveContract fills documented defaults and defaults requiredParts to measured parts', () => {
  assert.equal(CONTRACT_VERSION, 1)
  assert.equal(CONTRACT_TOLERANCE_DEFAULT, 2)
  assert.equal(CONTRACT_MAX_REQUIRED_REFERENCES, 6)
  assert.equal(CONTRACT_MIN_TOLERANCE, 0.01)
  assert.equal(CONTRACT_MAX_TOLERANCE, 1000)
  const result = resolveContract({ version: 1, requiredChecks: ['review', 'ledger'] }, basePlan)
  assert.equal(result.ok, true, result.errors.join('; '))
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.contract, {
    version: 1,
    acceptance: 'strict',
    requiredChecks: ['review', 'ledger'],
    toleranceMm: 2,
    requiredParts: ['base', 'cap'],
    requiredReferences: [],
    minComparePairs: 1,
    maxOpenP0P1: 0,
    engineChecks: [],
  })
  assert.deepEqual(defaultRequiredParts(basePlan), ['base', 'cap'])
  assert.deepEqual(requiredPartIds({}, basePlan), ['base', 'cap'])
  assert.deepEqual(requiredPartIds({ requiredParts: ['arm'] }, basePlan), ['arm'])
  assert.deepEqual(defaultRequiredParts(barePlan), ['base', 'cap', 'bare'], 'measured parts without dimensions_m are still default required parts')
  const bareReview = okContract({ version: 1, requiredChecks: ['review'] }, barePlan)
  assert.deepEqual(bareReview.requiredParts, ['base', 'cap', 'bare'])
  assert.equal(barePlan.parts.find((part) => part.id === 'bare').dimensions_m, undefined)
  const validated = validateContract({ version: 1, requiredChecks: ['review'] }, basePlan)
  assert.deepEqual(validated, { ok: true, errors: [], warnings: [] })
})

test('resolveContract accepts explicit overrides, tolerance boundaries, references and read-only engine checks', () => {
  const contract = okContract({
    version: 1,
    acceptance: 'advisory',
    requiredChecks: ['dimensions', 'builtDimensions', 'review', 'critic', 'engine'],
    toleranceMm: 2.5,
    requiredParts: ['base', 'cap'],
    requiredReferences: [' image-01 ', 'frame-01'],
    minComparePairs: 2,
    maxOpenP0P1: 2,
    engineChecks: [
      { id: 'mesh-clean', op: 'audit_mesh', args: { self_intersect: true } },
      { id: 'clearance', op: 'clear_check' },
    ],
  }, basePlan, { knownReferenceIds: new Set(['image-01', 'frame-01']) })
  assert.equal(contract.acceptance, 'advisory')
  assert.deepEqual(contract.requiredChecks, ['dimensions', 'builtDimensions', 'review', 'critic', 'engine'])
  assert.equal(contract.toleranceMm, 2.5)
  assert.deepEqual(contract.requiredParts, ['base', 'cap'])
  assert.deepEqual(contract.requiredReferences, ['image-01', 'frame-01'])
  assert.equal(contract.minComparePairs, 2)
  assert.equal(contract.maxOpenP0P1, 2)
  assert.deepEqual(contract.engineChecks, [
    { id: 'mesh-clean', op: 'audit_mesh', args: { self_intersect: true } },
    { id: 'clearance', op: 'clear_check', args: {} },
  ])
  for (const toleranceMm of [CONTRACT_MIN_TOLERANCE, CONTRACT_MAX_TOLERANCE]) {
    assert.equal(okContract({ version: 1, requiredChecks: ['review'], toleranceMm }).toleranceMm, toleranceMm)
  }
  const allChecks = okContract({
    version: 1,
    requiredChecks: ['engine'],
    engineChecks: CONTRACT_ENGINE_OPS.map((op, index) => ({ id: `check-${index}`, op })),
  })
  assert.equal(CONTRACT_ENGINE_OPS.length, 10)
  assert.equal(allChecks.engineChecks.length, CONTRACT_ENGINE_OPS.length)
  assert.deepEqual(allChecks.engineChecks.map((check) => check.op), CONTRACT_ENGINE_OPS)
  assert.ok(allChecks.engineChecks.every((check) => check.args && Object.keys(check.args).length === 0))
})

test('resolveContract rejects unknown fields, wrong versions and invalid acceptance', () => {
  for (const notObject of [undefined, null, [], 'strict']) {
    const result = resolveContract(notObject, basePlan)
    assert.equal(result.ok, false)
    assert.ok(result.errors.some((error) => /plan\.contract must be an object/.test(error)))
  }
  for (const version of [undefined, 0, 2, '1']) {
    rejected({ version, requiredChecks: ['review'] }, /plan\.contract\.version must be 1/)
  }
  const unknown = rejected({ version: 1, requiredChecks: ['review'], extra: true, another: { nested: 1 } }, /plan\.contract\.extra is not a supported field/)
  assert.ok(unknown.errors.some((error) => /plan\.contract\.another is not a supported field/.test(error)))
  rejected({ version: 1, requiredChecks: ['review'], acceptance: 'lenient' }, /acceptance must be one of: strict, advisory/)
  rejected({ version: 1, requiredChecks: ['review'], acceptance: 'STRICT' }, /acceptance must be one of: strict, advisory/)
})

test('requiredChecks rejects missing, empty, duplicate and unsupported checks', () => {
  for (const requiredChecks of [undefined, [], 'review']) {
    rejected({ version: 1, requiredChecks }, /requiredChecks must be a non-empty array of supported check names/)
  }
  const duplicate = rejected({ version: 1, requiredChecks: ['review', 'review', 'ledger'] }, /requiredChecks lists review more than once/)
  assert.deepEqual(duplicate.contract.requiredChecks, ['review', 'ledger'])
  const unsupported = rejected({ version: 1, requiredChecks: ['review', 'bogus', 7] }, /unsupported check "bogus"/)
  assert.ok(unsupported.errors.some((error) => /unsupported check 7/.test(error)))
  assert.deepEqual(unsupported.contract.requiredChecks, ['review'])
})

test('toleranceMm enforces the documented finite range', () => {
  const badValues = [0, 0.009, 1000.01, -1, Number.NaN, Number.POSITIVE_INFINITY, '2', null]
  for (const toleranceMm of badValues) {
    rejected({ version: 1, requiredChecks: ['review'], toleranceMm }, /toleranceMm must be a number between 0\.01 and 1000/)
  }
  assert.equal(resolveContract({ version: 1, requiredChecks: ['review'] }, basePlan).contract.toleranceMm, 2)
})

test('requiredParts validates membership, duplicates, shape and plan dimensions_m', () => {
  const unknown = rejected({ version: 1, requiredChecks: ['dimensions'], requiredParts: ['ghost'] }, /references unknown plan part "ghost"/)
  assert.ok(unknown.errors.some((error) => /requiredParts must contain at least one plan part/.test(error)))
  const duplicates = rejected({ version: 1, requiredChecks: ['review'], requiredParts: ['base', 'base', 'cap'] }, /requiredParts lists base more than once/)
  assert.deepEqual(duplicates.contract.requiredParts, ['base', 'cap'])
  for (const requiredParts of ['base', [''], ['   '], [42]]) {
    rejected({ version: 1, requiredChecks: ['review'], requiredParts }, /requiredParts must be an array of non-empty plan part ids/)
  }
  rejected({ version: 1, requiredChecks: ['dimensions'], requiredParts: [] }, /requiredParts must contain at least one plan part/)
  assert.deepEqual(okContract({ version: 1, requiredChecks: ['review'], requiredParts: [] }).requiredParts, [])
  const bareDefault = rejected({ version: 1, requiredChecks: ['dimensions'] }, /requires dimensions_m \[x,y,z\] in metres for required part "bare"/, barePlan)
  assert.equal(bareDefault.ok, false)
  rejected({ version: 1, requiredChecks: ['builtDimensions'] }, /requires dimensions_m \[x,y,z\] in metres for required part "bare"/, barePlan)
  assert.deepEqual(okContract({ version: 1, requiredChecks: ['dimensions'], requiredParts: ['base'] }, barePlan).requiredParts, ['base'])
  const invalidDimensions = [undefined, [0.1, 0, 0.2], [0.1, -0.2, 0.3], [0.1, 0.2], [0.1, 0.2, '0.3'], [0.1, 0.2, Number.NaN]]
  invalidDimensions.forEach((dimensions_m) => {
    const plan = { ...basePlan, parts: [{ id: 'p', name: 'P', confidence: 'measured', evidence: ['e1'], ...(dimensions_m === undefined ? {} : { dimensions_m }) }] }
    rejected({ version: 1, requiredChecks: ['dimensions'] }, /requires dimensions_m \[x,y,z\] in metres for required part "p"/, plan)
  })
})

test('requiredReferences validates known ids, duplicates and the six-id limit', () => {
  const options = { knownReferenceIds: new Set(['image-01', 'frame-01']) }
  assert.deepEqual(okContract({ version: 1, requiredChecks: ['review'], requiredReferences: ['image-01', 'frame-01'] }, basePlan, options).requiredReferences, ['image-01', 'frame-01'])
  rejected({ version: 1, requiredChecks: ['review'], requiredReferences: ['image-01', 'missing-01'] }, /references unknown reference id "missing-01"/, basePlan, options)
  const seven = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7']
  rejected({ version: 1, requiredChecks: ['review'], requiredReferences: seven }, /may list at most 6 ids/, basePlan, { knownReferenceIds: new Set(seven) })
  const six = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']
  assert.deepEqual(okContract({ version: 1, requiredChecks: ['review'], requiredReferences: six }, basePlan, { knownReferenceIds: new Set(six) }).requiredReferences, six)
  rejected({ version: 1, requiredChecks: ['review'], requiredReferences: ['image-01', ' image-01 '] }, /lists "image-01" more than once/)
  for (const requiredReferences of ['image-01', [''], [7]]) {
    rejected({ version: 1, requiredChecks: ['review'], requiredReferences }, /requiredReferences must be an array of non-empty reference ids/)
  }
  const warned = resolveContract({ version: 1, requiredChecks: ['review'], requiredReferences: ['image-01'] }, basePlan)
  assert.equal(warned.ok, true)
  assert.equal(warned.warnings.length, 1)
  assert.match(warned.warnings[0], /cannot be checked until references\/reference\.json exists/)
  const warnedNull = resolveContract({ version: 1, requiredChecks: ['review'], requiredReferences: ['image-01'] }, basePlan, { knownReferenceIds: null })
  assert.equal(warnedNull.ok, true)
  assert.match(warnedNull.warnings[0], /cannot be checked until references\/reference\.json exists/)
  assert.deepEqual(resolveContract({ version: 1, requiredChecks: ['review'] }, basePlan).warnings, [])
})


test('minComparePairs and critic requirements are enforced together', () => {
  assert.equal(resolveContract({ version: 1, requiredChecks: ['review'] }, basePlan).contract.minComparePairs, 1)
  for (const minComparePairs of [0, 7, 1.5, '2', null]) {
    rejected({ version: 1, requiredChecks: ['review'], minComparePairs }, /minComparePairs must be an integer between 1 and 6/)
  }
  for (let value = 1; value <= 6; value += 1) {
    assert.equal(okContract({ version: 1, requiredChecks: ['review'], minComparePairs: value }).minComparePairs, value)
  }
  rejected({ version: 1, requiredChecks: ['review', 'critic'] }, /minComparePairs must be at least 2 when requiredChecks includes critic/)
  rejected({ version: 1, requiredChecks: ['review', 'critic'], minComparePairs: 1 }, /minComparePairs must be at least 2 when requiredChecks includes critic/)
  assert.equal(okContract({ version: 1, requiredChecks: ['review', 'critic'], minComparePairs: 2 }).minComparePairs, 2)
  assert.equal(okContract({ version: 1, requiredChecks: ['critic'], minComparePairs: 2 }).minComparePairs, 2)
  assert.equal(okContract({ version: 1, requiredChecks: ['critic'], minComparePairs: 6 }).minComparePairs, 6)
})

test('maxOpenP0P1 defaults to zero and rejects invalid counts', () => {
  assert.equal(resolveContract({ version: 1, requiredChecks: ['review'] }, basePlan).contract.maxOpenP0P1, 0)
  assert.equal(okContract({ version: 1, requiredChecks: ['review'], maxOpenP0P1: 3 }).maxOpenP0P1, 3)
  for (const maxOpenP0P1 of [-1, 1.5, '0', Number.NaN]) {
    rejected({ version: 1, requiredChecks: ['review'], maxOpenP0P1 }, /maxOpenP0P1 must be a non-negative integer/)
  }
})

test('engineChecks requires the engine check and accepts only contract read-only operations', () => {
  const missing = rejected({ version: 1, requiredChecks: ['engine'] }, /requiredChecks includes engine, so engineChecks must contain at least one check/)
  assert.ok(missing.errors.length >= 1)
  rejected({ version: 1, requiredChecks: ['review'], engineChecks: [{ id: 'mesh', op: 'audit_mesh' }] }, /engineChecks requires requiredChecks to include engine/)
  assert.deepEqual(okContract({ version: 1, requiredChecks: ['review'], engineChecks: [] }).engineChecks, [])
  rejected({ version: 1, requiredChecks: ['engine'], engineChecks: 'audit_mesh' }, /engineChecks must be an array/)
  for (const op of ['audit_measure', 'audit_drift', 'visualreport_report', 'qc_compare', 'img_probe', 'shapesolve_solve', 'not_an_op']) {
    rejected({ version: 1, requiredChecks: ['engine'], engineChecks: [{ id: 'check', op }] }, /must be a read-only build-check operation from the engine catalog/)
  }
})

test('engineChecks validates ids, shape, args and rejects denied file selectors', () => {
  const valid = okContract({
    version: 1,
    requiredChecks: ['engine'],
    engineChecks: [{ id: 'A'.repeat(64), op: 'audit_mesh', args: { self_intersect: true, scope: ['mesh'] } }],
  })
  assert.equal(valid.engineChecks[0].id, 'A'.repeat(64))
  assert.deepEqual(valid.engineChecks[0].args, { self_intersect: true, scope: ['mesh'] })
  const badIds = ['', ' bad', '-bad', 'bad id', 'bad/id', 'bad.id', 'ü', 'a'.repeat(65), 42]
  badIds.forEach((id) => {
    rejected({ version: 1, requiredChecks: ['engine'], engineChecks: [{ id, op: 'audit_mesh' }] }, /id must match/)
  })
  rejected({ version: 1, requiredChecks: ['engine'], engineChecks: [{ id: 'audit-1', op: 'audit_mesh' }, { id: 'audit-1', op: 'audit_gate' }] }, /id is duplicated: audit-1/)
  rejected({ version: 1, requiredChecks: ['engine'], engineChecks: ['audit_mesh'] }, /engineChecks\[0\] must be an object/)
  rejected({ version: 1, requiredChecks: ['engine'], engineChecks: [{ id: 'mesh', op: 'audit_mesh', extra: true }] }, /engineChecks\[0\]\.extra is not allowed/)
  rejected({ version: 1, requiredChecks: ['engine'], engineChecks: [{ id: 'mesh' }] }, /engineChecks\[0\]\.op must be a read-only build-check operation/)
  for (const args of [[], 'self_intersect', null, 7]) {
    rejected({ version: 1, requiredChecks: ['engine'], engineChecks: [{ id: 'mesh', op: 'audit_mesh', args }] }, /engineChecks\[0\]\.args must be a JSON object/)
  }
  const deniedArgs = [
    { file: 'other.blend' },
    { file_a: 'a.png' },
    { file_b: 'b.png' },
    { manifest: 'assembly.json' },
    { nested: { file: 'nested.blend' } },
    { list: [{ file_a: 'nested.png' }] },
    { list: [{ manifest: 'nested.json' }] },
  ]
  for (const args of deniedArgs) {
    const result = rejected({ version: 1, requiredChecks: ['engine'], engineChecks: [{ id: 'mesh', op: 'audit_mesh', args }] }, /args\.(?:file(?:_a|_b)?|manifest) is not allowed in build checks; contract checks operate only on the saved scene/)
    assert.equal(result.contract.engineChecks.length, 1)
  }
})

test('legacy plans without a contract keep validating and normalizing unchanged', () => {
  assert.equal(basePlan.contract, undefined)
  const legacy = validatePlan(basePlan)
  assert.deepEqual(legacy.errors, [])
  assert.equal(legacy.ok, true)
  const withContract = { ...basePlan, contract: { version: 1, requiredChecks: ['review', 'critic'] } }
  const invalidContract = validatePlan(withContract)
  assert.equal(invalidContract.ok, false)
  assert.ok(invalidContract.errors.some((error) => /minComparePairs must be at least 2/.test(error)))
  assert.equal(validatePlan(basePlan).ok, true, 'adding contract validation must not reject legacy plans')
  const reference = { sources: [{ id: 'image-01', type: 'image', path: 'references/image-01.png' }], derived: {} }
  assert.equal(validatePlan({ ...basePlan, contract: { version: 1, requiredChecks: ['review'], requiredReferences: ['image-01'] } }, reference).ok, true)
  const unknownRef = validatePlan({ ...basePlan, contract: { version: 1, requiredChecks: ['review'], requiredReferences: ['image-99'] } }, reference)
  assert.equal(unknownRef.ok, false)
  assert.ok(unknownRef.errors.some((error) => /unknown reference id "image-99"/.test(error)))
  assert.equal(normalizePlan(basePlan).contract, undefined)
  const normalized = normalizePlan(withContract)
  assert.deepEqual(normalized.contract, { version: 1, requiredChecks: ['review', 'critic'] })
})

test('evaluateContract handles missing, invalid and unmet contracts in a minimal project', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-contract-eval-'))
  try {
    const writePlan = async (value) => writeFile(path.join(dir, 'plan.json'), JSON.stringify(value, null, 2) + '\n')
    await writePlan(basePlan)
    const legacy = await evaluateContract(dir)
    assert.equal(legacy.ok, false)
    assert.equal(legacy.exists, false)
    assert.equal(legacy.acceptance, null)
    assert.equal(legacy.contract, null)
    assert.deepEqual(legacy.requiredChecks, [])
    assert.deepEqual(legacy.checks, [])
    assert.deepEqual(legacy.errors, ['plan.json does not declare a contract.'])
    assert.deepEqual(legacy.notHeld, [])
    assert.equal(legacy.lock, null)
    await writePlan({ ...basePlan, contract: { version: 1, requiredChecks: ['bogus'] } })
    const invalid = await evaluateContract(dir)
    assert.equal(invalid.ok, false)
    assert.equal(invalid.exists, true)
    assert.equal(invalid.acceptance, null)
    assert.equal(invalid.contract, null)
    assert.deepEqual(invalid.checks, [])
    assert.ok(invalid.errors.some((error) => /unsupported check "bogus"/.test(error)))
    await writePlan({ ...basePlan, contract: { version: 1, requiredChecks: ['review'] } })
    const unmet = await evaluateContract(dir)
    assert.equal(unmet.ok, false)
    assert.equal(unmet.exists, true)
    assert.equal(unmet.acceptance, 'strict')
    assert.deepEqual(unmet.requiredChecks, ['review'])
    assert.deepEqual(unmet.requiredParts, ['base', 'cap'])
    assert.equal(unmet.toleranceMm, 2)
    assert.equal(unmet.preconditions.plan.ok, true)
    assert.deepEqual(unmet.checks.map((check) => check.name), ['evidenceCurrent', 'review'])
    assert.equal(unmet.checks[0].ok, false)
    assert.equal(unmet.checks[1].ok, false)
    assert.equal(unmet.evidenceCurrent.ok, false)
    assert.equal(unmet.evidenceCurrent.lockSha256, null)
    assert.equal(unmet.lock, null)
    assert.ok(unmet.errors.some((error) => /^evidenceCurrent: Evidence lock is missing\./.test(error)))
    assert.ok(unmet.errors.some((error) => /^review: /.test(error)))
    assert.ok(unmet.coverage.requiredParts.includes('base'))
    assert.ok(Array.isArray(unmet.notHeld) && unmet.notHeld.length > 0)
    assert.ok(unmet.notHeld.some((item) => /Critic|critic/.test(item)))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('imageOverview resolves by alias and derived path and is valid in requiredReferences', () => {
  const reference = { sources: [], derived: { imageOverview: 'references/contact-sheets/images.jpg' } }
  const ids = knownReferenceIds(reference)
  assert.equal(ids.has('imageOverview'), true)
  assert.equal(ids.has('references/contact-sheets/images.jpg'), true)
  const lookup = buildReferenceLookup('.', reference)
  const expected = path.resolve('references/contact-sheets/images.jpg')
  assert.equal(lookup.get('imageOverview'), expected)
  assert.equal(lookup.get('references/contact-sheets/images.jpg'), expected)
  const contract = okContract({
    version: 1, requiredChecks: ['review'],
    requiredReferences: ['imageOverview', 'references/contact-sheets/images.jpg'],
  }, basePlan, { knownReferenceIds: ids })
  assert.deepEqual(contract.requiredReferences, ['imageOverview', 'references/contact-sheets/images.jpg'])
})

test('review coverage is enforced by critic and review-stage engine checks and warns when nothing consumes it', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-contract-coverage-'))
  try {
    const writeContract = async (contract) => writeFile(path.join(dir, 'plan.json'), JSON.stringify({ ...basePlan, contract }, null, 2) + '\n')
    await writeContract({ version: 1, requiredChecks: ['critic'], minComparePairs: 2, requiredReferences: ['image-01'] })
    const critic = await evaluateContract(dir)
    assert.equal(critic.ok, false)
    assert.ok(critic.errors.some((error) => /^critic: .*below minComparePairs=2/.test(error)), critic.errors.join('\n'))
    await writeContract({
      version: 1, requiredChecks: ['engine'], minComparePairs: 3,
      engineChecks: [{ id: 'visual', op: 'visualreport_report', stage: 'review', pair: 1 }],
    })
    const reviewEngine = await evaluateContract(dir)
    assert.equal(reviewEngine.ok, false)
    assert.ok(reviewEngine.errors.some((error) => /^engine: Review coverage: .*below minComparePairs=3/.test(error)), reviewEngine.errors.join('\n'))
    const unused = resolveContract(
      { version: 1, requiredChecks: ['dimensions'], requiredReferences: ['image-01'], minComparePairs: 2 },
      basePlan,
      { knownReferenceIds: new Set(['image-01']) },
    )
    assert.equal(unused.ok, true, unused.errors.join('\n'))
    assert.ok(unused.warnings.some((warning) => /no review, critic or review-stage engine check/.test(warning)), unused.warnings.join('\n'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
test('evaluateContract passes a sealed synthetic project across dimensions, builtDimensions, engine and ledger checks', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ba-contract-sealed-'))
  const write = async (rel, text) => {
    const absolute = path.join(dir, rel)
    await mkdir(path.dirname(absolute), { recursive: true })
    await writeFile(absolute, text)
  }
  try {
    const plan = {
      title: 'Sealed contract fixture',
      summary: 'Synthetic sealed project for the remaining contract evaluators.',
      scale: { status: 'known', basis: 'fixture data' },
      evidence: [{ id: 'e1', source: 'image-01', observation: 'measured fixture', confidence: 'measured' }],
      parts: [{ id: 'base', name: 'Base', confidence: 'measured', evidence: ['e1'], dimensions_m: [0.1, 0.2, 0.3], objects: ['Base'] }],
      contract: {
        version: 1,
        requiredChecks: ['dimensions', 'builtDimensions', 'engine', 'ledger'],
        toleranceMm: 2,
        requiredParts: ['base'],
        maxOpenP0P1: 0,
        engineChecks: [{ id: 'mesh', op: 'audit_mesh', args: { self_intersect: true } }],
      },
    }
    await write('plan.json', JSON.stringify(plan, null, 2) + '\n')
    const measurements = {
      schemaVersion: 1,
      measurements: [['x', 100], ['y', 200], ['z', 300]].map(([dimension, mm]) => ({
        id: 'meas-' + dimension, part: 'base', dimension, mm, confidence: 'measured', plane: 'front', calibrationId: 'cal-01',
      })),
    }
    await write('references/measurements.json', JSON.stringify(measurements, null, 2) + '\n')
    const measureReceipt = {
      schemaVersion: 1, kind: 'engineMeasure', id: 'measure', iteration: 1, buildRunId: 'build-run-1',
      outcome: 'pass', executed: true, scene: { unchanged: true },
      result: { ok: true, units: { mm_per_unit: 1000 }, items: [{ name: 'Base', min: [0, 0, 0], max: [0.1, 0.2, 0.3] }] },
    }
    await write('evidence/engine/iter-01-measure.json', JSON.stringify(measureReceipt, null, 2) + '\n')
    const checkReceipt = {
      schemaVersion: 1, kind: 'engineCheck', id: 'mesh', op: 'audit_mesh', iteration: 1, buildRunId: 'build-run-1',
      argsSha256: hashJson({ address: 'workflow.audit', op: 'mesh', args: { self_intersect: true } }),
      executed: true, execution: 'completed', verdict: 'pass', reason: null,
      scene: { unchanged: true }, engine: { treeDigest: getEngineInfo().treeDigest },
    }
    await write('evidence/engine/iter-01-mesh.json', JSON.stringify(checkReceipt, null, 2) + '\n')
    await write('project.json', JSON.stringify({
      schemaVersion: 1, title: 'Sealed contract fixture', iteration: 1,
      latestBuild: { ok: true, iteration: 1, runId: 'build-run-1' }, latestReview: null, timeline: [],
    }, null, 2) + '\n')
    await write('build.py', 'print("fixture")\n')
    await write('scene.blend', 'SCENE\n')
    await write('runs/build-run-1/summary.json', JSON.stringify({ action: 'build', ok: true, runId: 'build-run-1', iteration: 1 }) + '\n')
    const sealed = await createBuildEvidenceLock({
      projectDir: dir, iteration: 1, buildRunId: 'build-run-1',
      scriptPath: 'build.py', scriptSha256: await sha256File(path.join(dir, 'build.py')),
      buildReportPath: path.join(dir, 'runs/build-run-1/summary.json'),
      renders: [],
      engineMeasure: { outcome: 'pass', execution: 'completed', itemCount: 1, pairCount: 0, receipt: 'evidence/engine/iter-01-measure.json' },
      engineChecks: [{ id: 'mesh', op: 'audit_mesh', execution: 'completed', verdict: 'pass', receipt: 'evidence/engine/iter-01-mesh.json' }],
      plan, reference: null, stats: {},
    })
    assert.deepEqual(sealed.warnings, [])
    const beforeLedger = await evaluateContract(dir)
    assert.equal(beforeLedger.ok, false)
    assert.deepEqual(beforeLedger.checks.map((check) => check.name), ['evidenceCurrent', 'dimensions', 'builtDimensions', 'engine', 'ledger'])
    assert.deepEqual(beforeLedger.checks.map((check) => check.ok), [true, true, true, true, false])
    assert.deepEqual(beforeLedger.errors, ['ledger: No iteration ledger exists; record a ledger entry after the build.'])
    assert.equal(beforeLedger.evidenceCurrent.lockSha256, sealed.lockSha256)
    assert.deepEqual(beforeLedger.coverage.dimensions, { requiredParts: 1, axesRequired: 3, axesWithMeasuredValue: 3, axesPassed: 3 })
    assert.deepEqual(beforeLedger.coverage.builtDimensions, { requiredParts: 1, axesRequired: 3, axesPassed: 3 })
    assert.deepEqual(beforeLedger.coverage.engine, { required: 1, passed: 1 })
    assert.equal(beforeLedger.lock.sha256, sealed.lockSha256)
    assert.equal(beforeLedger.lock.path, 'evidence/lock.json')
    assert.equal(beforeLedger.lock.iteration, 1)
    assert.equal(beforeLedger.lock.buildRunId, 'build-run-1')
    assert.equal(beforeLedger.preconditions.plan.ok, true)
    await recordIterationLedgerEntry(dir, { iteration: 1, defects: [], summary: 'clean fixture round' })
    const afterLedger = await evaluateContract(dir)
    assert.equal(afterLedger.ok, true, afterLedger.errors.join('; '))
    assert.deepEqual(afterLedger.errors, [])
    assert.equal(afterLedger.warnings.length, 1)
    assert.match(afterLedger.warnings[0], /world-axis AABBs/)
    assert.ok(afterLedger.checks.every((check) => check.ok === true))
    assert.deepEqual(afterLedger.coverage.ledger, { openAcrossP0P1: 0, maxOpenP0P1: 0, latestIteration: 1 })
    assert.equal(afterLedger.acceptance, 'strict')
    assert.equal(afterLedger.toleranceMm, 2)
    assert.deepEqual(afterLedger.requiredParts, ['base'])
    assert.ok(afterLedger.notHeld.some((item) => /No independent critic review/.test(item)))
    await recordIterationLedgerEntry(dir, { iteration: 2, defects: [] })
    const futureLedger = await evaluateContract(dir)
    assert.equal(futureLedger.ok, false)
    assert.ok(futureLedger.errors.some((error) => /ledger: The latest ledger iteration 2 does not match build iteration 1/.test(error)), futureLedger.errors.join('\n'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
