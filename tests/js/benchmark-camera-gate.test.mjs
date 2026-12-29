import test from 'node:test'
import assert from 'node:assert/strict'
import { CAMERA_THRESHOLDS, evaluateCameraGate } from '../../scripts/benchmark_camera_gate.mjs'

function metrics(overrides = {}) {
  return {
    engineCallOk: true,
    homographyRmsPx: 1e-6,
    cameraPosition: [0, 0, 0.5],
    cameraRotation: [[1, 0, 0], [0, -1, 0], [0, 0, -1]],
    cameraPositionErrorM: 1e-9,
    cameraRotationMaxAbsError: 1e-9,
    ...overrides,
  }
}

test('camera gate passes valid known-truth metrics and exposes its public thresholds', () => {
  const gate = evaluateCameraGate(metrics())
  assert.equal(gate.ok, true)
  assert.deepEqual(gate.failures, [])
  assert.deepEqual(gate.thresholds, CAMERA_THRESHOLDS)
  assert.deepEqual(CAMERA_THRESHOLDS, { maxHomographyRmsPx: 0.01, maxCameraPositionErrorM: 0.001, maxCameraRotationMaxAbsError: 0.001 })
})

test('camera gate fails when pose is missing or engine call failed', () => {
  const missing = evaluateCameraGate({ engineCallOk: false, homographyRmsPx: null, cameraPosition: null, cameraRotation: null, cameraPositionErrorM: null, cameraRotationMaxAbsError: null })
  assert.equal(missing.ok, false)
  assert.ok(missing.failures.some((failure) => /did not complete successfully/.test(failure)))
  assert.ok(missing.failures.some((failure) => /camera position is missing or invalid/.test(failure)))
  assert.ok(missing.failures.some((failure) => /camera rotation is missing or invalid/.test(failure)))
  assert.ok(missing.failures.some((failure) => /homography RMS/.test(failure)))
  assert.equal(evaluateCameraGate(metrics({ cameraPosition: [0, 0, '0.5'] })).ok, false)
  assert.equal(evaluateCameraGate(metrics({ cameraRotation: [[1, 0], [0, -1, 0], [0, 0, -1]] })).ok, false)
})

test('camera gate fails when RMS, position or rotation exceeds thresholds', () => {
  const rms = evaluateCameraGate(metrics({ homographyRmsPx: 0.02 }))
  assert.equal(rms.ok, false)
  assert.ok(rms.failures.some((failure) => /homography RMS 0\.02 exceeds 0\.01 px/.test(failure)))
  const position = evaluateCameraGate(metrics({ cameraPositionErrorM: 0.002 }))
  assert.equal(position.ok, false)
  assert.ok(position.failures.some((failure) => /camera position error 0\.002 exceeds 0\.001 m/.test(failure)))
  const rotation = evaluateCameraGate(metrics({ cameraRotationMaxAbsError: 0.002 }))
  assert.equal(rotation.ok, false)
  assert.ok(rotation.failures.some((failure) => /camera rotation max error 0\.002 exceeds 0\.001/.test(failure)))
  assert.equal(evaluateCameraGate(metrics({ homographyRmsPx: Number.NaN })).ok, false)
})
