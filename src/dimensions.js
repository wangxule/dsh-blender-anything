/** Contract dimension checks: calibrated reference measurements and built AABBs. */
import { isRecord } from "./util.js";

export const DIMENSION_AXES = Object.freeze(["x", "y", "z"]);
const DEFAULT_TOLERANCE_MM = 2;

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function validTolerance(toleranceMm) {
  return typeof toleranceMm === "number" && Number.isFinite(toleranceMm) && toleranceMm > 0;
}

function planParts(plan) {
  return Array.isArray(plan?.parts) ? plan.parts.filter(isRecord) : [];
}

function defaultRequiredParts(plan) {
  return planParts(plan).filter((part) => part.confidence === "measured" && typeof part.id === "string").map((part) => part.id);
}

function measurementList(input) {
  if (Array.isArray(input)) return input;
  if (isRecord(input) && Array.isArray(input.measurements)) return input.measurements;
  return [];
}

function validDimensions(part) {
  return Array.isArray(part?.dimensions_m) && part.dimensions_m.length === 3 && part.dimensions_m.every((value) => typeof value === "number" && Number.isFinite(value) && value > 0);
}

function isVec3(value) {
  return Array.isArray(value) && value.length === 3 && value.every((item) => typeof item === "number" && Number.isFinite(item));
}

function uniqueStrings(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim()))];
}

/**
 * Check tagged, calibrated reference measurements against plan dimensions.
 * Only a measured-confidence value with a declared calibration plane can satisfy
 * an axis; all values (including estimated ones) count toward spread.
 */
export function checkDimensions(options = {}) {
  const { plan, measurements: rawMeasurements, requiredParts, toleranceMm = DEFAULT_TOLERANCE_MM } = options;
  const tolerance = validTolerance(toleranceMm) ? toleranceMm : DEFAULT_TOLERANCE_MM;
  const toleranceValid = validTolerance(toleranceMm);
  const failures = [];
  const warnings = [];
  if (!toleranceValid) failures.push("dimensions: toleranceMm must be a positive finite number");
  const parts = planParts(plan);
  const partMap = new Map(parts.filter((part) => typeof part.id === "string").map((part) => [part.id, part]));
  const required = uniqueStrings(Array.isArray(requiredParts) ? requiredParts : defaultRequiredParts(plan));
  const groups = new Map();
  const keyOf = (part, axis) => JSON.stringify([part, axis]);
  const records = measurementList(rawMeasurements);
  const seenMeasurementIds = new Set();
  for (const record of records) {
    if (!isRecord(record)) { failures.push("measurements contains a non-object record"); continue; }
    const hasPart = record.part !== undefined && record.part !== null;
    const hasDimension = record.dimension !== undefined && record.dimension !== null;
    if (!hasPart && !hasDimension) continue;
    const label = typeof record.id === "string" && record.id.trim() ? record.id.trim() : "measurement";
    if (typeof record.id === "string") {
      if (seenMeasurementIds.has(record.id)) failures.push(`${label}: duplicate measurement id`);
      seenMeasurementIds.add(record.id);
    }
    if (!hasPart || !hasDimension) { failures.push(`${label}: both part and dimension are required on a tagged measurement`); continue; }
    if (typeof record.part !== "string" || !record.part.trim()) { failures.push(`${label}: part must be a non-empty plan part id`); continue; }
    const partId = record.part.trim();
    if (!partMap.has(partId)) { failures.push(`${label}: references unknown plan part ${JSON.stringify(partId)}`); continue; }
    if (!DIMENSION_AXES.includes(record.dimension)) { failures.push(`${label}: dimension must be x, y, or z`); continue; }
    if (typeof record.mm !== "number" || !Number.isFinite(record.mm)) { failures.push(`${label}: mm must be a finite number`); continue; }
    const hasMeasuredBasis = record.confidence === "measured" && typeof record.plane === "string" && record.plane.trim().length > 0;
    const key = keyOf(partId, record.dimension);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({
      id: label,
      mm: record.mm,
      basis: hasMeasuredBasis ? "measured" : "estimated",
      confidence: typeof record.confidence === "string" ? record.confidence : "unknown",
      plane: typeof record.plane === "string" && record.plane.trim() ? record.plane.trim() : null,
      calibrationId: typeof record.calibrationId === "string" ? record.calibrationId : null,
    });
  }

  let totalAxes = 0;
  let measuredAxes = 0;
  let passedAxes = 0;
  const partResults = [];
  for (const partId of required) {
    const part = partMap.get(partId);
    const partFailures = [];
    const partResult = { id: partId, objects: Array.isArray(part?.objects) ? [...part.objects] : [partId], dimensions: {}, pass: false };
    if (!part) {
      failures.push(`dimensions: required part ${JSON.stringify(partId)} is missing from the plan`);
      partResult.failures = [`required part ${JSON.stringify(partId)} is missing from the plan`];
      partResults.push(partResult);
      continue;
    }
    if (!validDimensions(part)) {
      failures.push(`dimensions: required part ${JSON.stringify(partId)} has no valid dimensions_m [x,y,z]`);
      partFailures.push(`required part ${JSON.stringify(partId)} has no valid dimensions_m [x,y,z]`);
    }
    for (let index = 0; index < DIMENSION_AXES.length; index += 1) {
      const axis = DIMENSION_AXES[index];
      const targetMm = validDimensions(part) ? part.dimensions_m[index] * 1000 : null;
      const group = groups.get(keyOf(partId, axis)) || [];
      const values = group.map((item) => item.mm);
      const measured = group.filter((item) => item.basis === "measured");
      const estimated = group.filter((item) => item.basis !== "measured");
      const spreadMm = values.length > 0 ? Math.max(...values) - Math.min(...values) : null;
      const maxDeviationMm = measured.length > 0 && targetMm !== null ? Math.max(...measured.map((item) => Math.abs(item.mm - targetMm))) : null;
      const axisFailures = [];
      totalAxes += 1;
      if (targetMm === null) axisFailures.push("required plan dimension is missing");
      if (group.length === 0) axisFailures.push("no calibrated measurement is recorded");
      else if (measured.length === 0) axisFailures.push("at least one measured-basis value with a declared calibration plane is required; estimated values are only auxiliary");
      if (maxDeviationMm !== null && maxDeviationMm > tolerance) axisFailures.push(`max deviation ${round3(maxDeviationMm)} mm exceeds tolerance ${round3(tolerance)} mm`);
      if (spreadMm !== null && spreadMm > tolerance) axisFailures.push(`cross-view spread ${round3(spreadMm)} mm exceeds tolerance ${round3(tolerance)} mm`);
      const axisResult = {
        pass: axisFailures.length === 0,
        targetMm: targetMm === null ? null : round3(targetMm),
        valuesMm: values.map(round3),
        measuredCount: measured.length,
        estimatedCount: estimated.length,
        spreadMm: spreadMm === null ? null : round3(spreadMm),
        maxDeviationMm: maxDeviationMm === null ? null : round3(maxDeviationMm),
        calibrationIds: uniqueStrings(group.map((item) => item.calibrationId)),
        planes: uniqueStrings(group.map((item) => item.plane)),
        measurementIds: group.map((item) => item.id),
        failures: axisFailures,
      };
      partResult.dimensions[axis] = axisResult;
      if (measured.length > 0) measuredAxes += 1;
      if (axisFailures.length === 0) passedAxes += 1;
      else {
        for (const failure of axisFailures) partFailures.push(`${axis}: ${failure}`);
      }
    }
    partResult.pass = partFailures.length === 0;
    if (partFailures.length > 0) {
      partResult.failures = partFailures;
      failures.push(...partFailures.map((failure) => `part ${partId}: ${failure}`));
    }
    partResults.push(partResult);
  }
  return {
    ok: failures.length === 0,
    toleranceMm: tolerance,
    requiredParts: required,
    parts: partResults,
    failures,
    warnings,
    coverage: { requiredParts: required.length, axesRequired: totalAxes, axesWithMeasuredValue: measuredAxes, axesPassed: passedAxes },
    note: "Tagged measurements are checked per part+axis. Estimated values are auxiliary and never satisfy an axis, but all tagged values contribute to spread. Calibration is 2D per image plane, not a camera solve.",
  };
}

/**
 * Check built object sizes from the independent engine measurement receipt.
 * World mode unions object AABBs; oriented mode uses the part-frame extents measured
 * from evaluated vertices by the local read-only metrics task. Each part maps to
 * plan.parts[].objects, falling back to [part.id].
 */
export const BUILT_DIMENSION_MODES = Object.freeze(["auto", "oriented", "world"]);

export function checkBuiltDimensions(options = {}) {
  const { plan, receipt, requiredParts, mode = "auto" } = options;
  const toleranceMm = options.toleranceMm === undefined ? DEFAULT_TOLERANCE_MM : options.toleranceMm;
  const tolerance = validTolerance(toleranceMm) ? toleranceMm : DEFAULT_TOLERANCE_MM;
  const frameMode = BUILT_DIMENSION_MODES.includes(mode) ? mode : "auto";
  const failures = [];
  const parts = planParts(plan);
  const partMap = new Map(parts.filter((part) => typeof part.id === "string").map((part) => [part.id, part]));
  const required = uniqueStrings(Array.isArray(requiredParts) ? requiredParts : defaultRequiredParts(plan));
  const hasRotatedRequired = required.some((partId) => Array.isArray(partMap.get(partId)?.rotation_deg));
  const legacyOrientedAbsent = isRecord(receipt) && !Object.hasOwn(receipt, "oriented");
  const warnings = [];
  if (frameMode === "world" || (frameMode === "auto" && (!hasRotatedRequired || legacyOrientedAbsent))) {
    warnings.push("Built dimensions use world-axis AABBs; parts rotated away from world axes may have larger AABB extents than their local dimensions.");
  } else {
    warnings.push("Built dimensions use declared part-frame OBBs for rotated parts; this is a part-frame box, not a minimum-volume OBB, and only matches plan dimensions when rotation_deg reflects the part frame.");
  }
  if (legacyOrientedAbsent && hasRotatedRequired && frameMode !== "oriented") warnings.push("This legacy engine measure receipt has no oriented extents slot; auto mode falls back to world AABBs for rotated parts. Rebuild to reseal part-frame OBB evidence.");
  if (!BUILT_DIMENSION_MODES.includes(mode)) failures.push("builtDimensions: mode must be auto, oriented, or world");
  if (!validTolerance(toleranceMm)) failures.push("builtDimensions: toleranceMm must be a positive finite number");
  if (!isRecord(receipt)) failures.push("builtDimensions: the engine measurement receipt is missing");
  const result = isRecord(receipt?.result) ? receipt.result : null;
  const units = isRecord(result?.units) ? result.units : null;
  const mmPerUnit = typeof units?.mm_per_unit === "number" ? units.mm_per_unit : Number.NaN;
  const unitsValid = Number.isFinite(mmPerUnit) && mmPerUnit > 0;
  if (isRecord(receipt)) {
    if (receipt.executed !== true) failures.push("builtDimensions: the engine measurement did not execute");
    if (receipt.outcome !== undefined && receipt.outcome !== "pass") failures.push("builtDimensions: the engine measurement receipt outcome is not pass");
    if (receipt.execution !== undefined && receipt.execution !== "completed") failures.push("builtDimensions: the engine measurement receipt execution is not completed");
    if (receipt.scene?.unchanged === false) failures.push("builtDimensions: scene.blend changed while the engine measured it");
  }
  if (!result) failures.push("builtDimensions: the engine measurement receipt has no result object");
  else if (result.ok !== true) failures.push("builtDimensions: audit_measure returned ok=false");
  if (!unitsValid) failures.push("builtDimensions: the engine measurement receipt has no valid units.mm_per_unit");
  const oriented = isRecord(receipt?.oriented) ? receipt.oriented : null;
  const orientedResult = isRecord(oriented?.result) ? oriented.result : null;
  const orientedUnits = isRecord(orientedResult?.units) ? orientedResult.units : null;
  const orientedMmPerUnit = typeof orientedUnits?.mm_per_unit === "number" ? orientedUnits.mm_per_unit : Number.NaN;
  const orientedUnitsValid = Number.isFinite(orientedMmPerUnit) && orientedMmPerUnit > 0;
  const items = Array.isArray(result?.items) ? result.items : [];
  const itemMap = new Map();
  for (const item of items) {
    if (!isRecord(item) || typeof item.name !== "string") continue;
    if (!itemMap.has(item.name)) itemMap.set(item.name, item);
  }
  const orientedParts = Array.isArray(orientedResult?.parts) ? orientedResult.parts : [];
  let totalAxes = 0;
  let passedAxes = 0;
  let orientedPartsUsed = 0;
  const partResults = [];
  for (const partId of required) {
    const part = partMap.get(partId);
    const objects = Array.isArray(part?.objects) ? [...part.objects] : [partId];
    const useOriented = frameMode === "oriented" || (frameMode === "auto" && Array.isArray(part?.rotation_deg) && !legacyOrientedAbsent);
    const partResult = { id: partId, objects, dimensions: {}, pass: false };
    if (useOriented) partResult.frame = "oriented";
    if (Array.isArray(part?.rotation_deg)) partResult.rotationDeg = [...part.rotation_deg];
    const partFailures = [];
    if (!part) {
      partFailures.push("required part is missing from the plan");
    } else if (!validDimensions(part)) {
      partFailures.push("required plan dimension dimensions_m [x,y,z] is missing or invalid");
    }
    if (objects.length === 0) partFailures.push("no Blender object is mapped to this part");
    let sizeMm = null;
    if (useOriented) {
      orientedPartsUsed += 1;
      const declaredRotation = Array.isArray(part?.rotation_deg) ? part.rotation_deg : [0, 0, 0];
      const declaredRotationValid = declaredRotation.length === 3 && declaredRotation.every((value) => typeof value === "number" && Number.isFinite(value));
      let orientedValid = true;
      if (!declaredRotationValid) {
        partFailures.push("plan rotation_deg must be three finite numbers for an oriented measurement");
        orientedValid = false;
      }
      if (!oriented) {
        partFailures.push("oriented measurement is missing from the engine measure receipt");
        orientedValid = false;
      } else if (oriented.executed !== true || oriented.outcome !== "pass") {
        partFailures.push("oriented measurement did not pass" + (oriented.error ? ": " + oriented.error : ""));
        orientedValid = false;
      } else if (!orientedUnitsValid) {
        partFailures.push("oriented measurement has no valid units.mm_per_unit");
        orientedValid = false;
      }
      const orientedPart = orientedParts.find((entry) => isRecord(entry) && entry.id === partId);
      if (orientedValid && !orientedPart) {
        partFailures.push("part is missing from the oriented measurement");
        orientedValid = false;
      }
      if (orientedValid && orientedPart) {
        const receiptRotation = Array.isArray(orientedPart.rotationDeg) && orientedPart.rotationDeg.length === 3
          && orientedPart.rotationDeg.every((value) => typeof value === "number" && Number.isFinite(value))
          ? orientedPart.rotationDeg : null;
        if (!receiptRotation || receiptRotation.some((value, index) => Math.abs(value - Number(declaredRotation[index])) > 1e-6)) {
          partFailures.push("oriented measurement rotation does not match plan rotation_deg");
          orientedValid = false;
        }
        const receiptObjects = Array.isArray(orientedPart.objects) ? [...orientedPart.objects].sort() : [];
        const planObjects = [...objects].sort();
        if (receiptObjects.length !== planObjects.length || receiptObjects.some((name, index) => name !== planObjects[index])) {
          partFailures.push("oriented measurement object mapping does not match the plan");
          orientedValid = false;
        }
        if (Array.isArray(orientedPart.missing) && orientedPart.missing.length > 0) {
          partFailures.push("object(s) missing from the oriented measurement: " + orientedPart.missing.map(String).join(", "));
          orientedValid = false;
        }
        if (!isVec3(orientedPart.size)) {
          partFailures.push("oriented measurement part has no finite size bounds");
          orientedValid = false;
        }
      }
      if (orientedValid && orientedPart) sizeMm = orientedPart.size.map((value) => value * orientedMmPerUnit);
    } else {
      const missing = objects.filter((name) => typeof name !== "string" || !itemMap.has(name));
      if (missing.length > 0) partFailures.push(`object(s) missing from the engine measurement: ${missing.map(String).join(", ")}`);
      let boundsValid = objects.length > 0 && missing.length === 0;
      const lower = [Infinity, Infinity, Infinity];
      const upper = [-Infinity, -Infinity, -Infinity];
      if (boundsValid) {
        for (const name of objects) {
          const item = itemMap.get(name);
          if (!isVec3(item?.min) || !isVec3(item?.max)) { partFailures.push(`engine measurement item ${JSON.stringify(name)} has no finite min/max bounds`); boundsValid = false; break; }
          for (let axis = 0; axis < 3; axis += 1) {
            lower[axis] = Math.min(lower[axis], item.min[axis]);
            upper[axis] = Math.max(upper[axis], item.max[axis]);
          }
        }
      }
      if (boundsValid && unitsValid) sizeMm = upper.map((value, axis) => (value - lower[axis]) * mmPerUnit);
    }
    if (part && validDimensions(part)) {
      for (let index = 0; index < DIMENSION_AXES.length; index += 1) {
        const axis = DIMENSION_AXES[index];
        const targetMm = part.dimensions_m[index] * 1000;
        const actualMm = sizeMm ? sizeMm[index] : null;
        const deltaMm = actualMm === null ? null : actualMm - targetMm;
        const axisFailures = [];
        totalAxes += 1;
        if (actualMm === null) axisFailures.push("built size is unavailable");
        else if (Math.abs(deltaMm) > tolerance) axisFailures.push(`built size ${round3(actualMm)} mm differs from plan ${round3(targetMm)} mm by ${round3(deltaMm)} mm (tolerance ${round3(tolerance)} mm)`);
        if (axisFailures.length === 0) passedAxes += 1; else partFailures.push(...axisFailures.map((failure) => `${axis}: ${failure}`));
        partResult.dimensions[axis] = {
          pass: axisFailures.length === 0,
          ...(useOriented ? { frame: "oriented" } : {}),
          targetMm: round3(targetMm),
          actualMm: actualMm === null ? null : round3(actualMm),
          deltaMm: deltaMm === null ? null : round3(deltaMm),
          toleranceMm: round3(tolerance),
          failures: axisFailures,
        };
      }
    }
    partResult.pass = partFailures.length === 0;
    if (partFailures.length > 0) {
      partResult.failures = partFailures;
      failures.push(...partFailures.map((failure) => `part ${partId}: ${failure}`));
    }
    partResults.push(partResult);
  }
  const usesOriented = orientedPartsUsed > 0;
  return {
    ok: failures.length === 0,
    toleranceMm: tolerance,
    requiredParts: required,
    parts: partResults,
    failures,
    warnings,
    units: Number.isFinite(mmPerUnit) ? { mmPerUnit } : null,
    frameMode,
    frameCoverage: { oriented: orientedPartsUsed, world: required.length - orientedPartsUsed },
    coverage: { requiredParts: required.length, axesRequired: totalAxes, axesPassed: passedAxes },
    note: usesOriented
      ? "Built dimensions are derived from the independent engine measurement of the saved scene. Parts with rotation_deg use the declared part-frame OBB; other parts use the world AABB. A part-frame box is not a minimum-volume OBB."
      : "Built dimensions are derived from the independent engine measurement of the saved scene, using each object's world AABB. AABB extents are not local dimensions for rotated parts.",
  };
}
