/** Public known-truth accuracy gates for the planar-camera benchmark. */

export const CAMERA_THRESHOLDS = Object.freeze({
  maxHomographyRmsPx: 0.01,
  maxCameraPositionErrorM: 0.001,
  maxCameraRotationMaxAbsError: 0.001,
})

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function isFiniteVec3(value) {
  return Array.isArray(value) && value.length === 3 && value.every(isFiniteNumber)
}

function isFiniteMat3(value) {
  return Array.isArray(value) && value.length === 3 && value.every((row) => isFiniteVec3(row))
}

/** Evaluate the camera gate. Returns {ok, failures, thresholds}; callers decide how to fail. */
export function evaluateCameraGate(metrics, thresholds = CAMERA_THRESHOLDS) {
  const failures = []
  if (metrics?.engineCallOk !== true) failures.push('reference.planar_pose did not complete successfully')
  if (!isFiniteVec3(metrics?.cameraPosition)) failures.push('recovered camera position is missing or invalid')
  if (!isFiniteMat3(metrics?.cameraRotation)) failures.push('recovered camera rotation is missing or invalid')
  if (!isFiniteNumber(metrics?.homographyRmsPx) || metrics.homographyRmsPx < 0 || metrics.homographyRmsPx > thresholds.maxHomographyRmsPx) failures.push(`homography RMS ${metrics?.homographyRmsPx} exceeds ${thresholds.maxHomographyRmsPx} px`)
  if (!isFiniteNumber(metrics?.cameraPositionErrorM) || metrics.cameraPositionErrorM < 0 || metrics.cameraPositionErrorM > thresholds.maxCameraPositionErrorM) failures.push(`camera position error ${metrics?.cameraPositionErrorM} exceeds ${thresholds.maxCameraPositionErrorM} m`)
  if (!isFiniteNumber(metrics?.cameraRotationMaxAbsError) || metrics.cameraRotationMaxAbsError < 0 || metrics.cameraRotationMaxAbsError > thresholds.maxCameraRotationMaxAbsError) failures.push(`camera rotation max error ${metrics?.cameraRotationMaxAbsError} exceeds ${thresholds.maxCameraRotationMaxAbsError}`)
  return { ok: failures.length === 0, failures, thresholds }
}
