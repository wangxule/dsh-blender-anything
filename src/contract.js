/** Exact plan contract shape, defaults and validation. */
import { existsSync } from "node:fs";
import path from "node:path";
import { isRecord, readJsonFile, sha256File } from "./util.js";
import { loadProject, projectPaths, readPlan, readReference } from "./project.js";
import { knownReferenceIds } from "./reference.js";
import { checkDimensions, checkBuiltDimensions } from "./dimensions.js";
import { verifyEvidenceLock, currentReviewBinding } from "./evidence-lock.js";
import { findContractEngineOperation, getEngineCatalog, hashJson } from "./engine.js";
import { iterationLedgerSummary } from "./iteration-ledger.js";

export const CONTRACT_VERSION = 1;
export const CONTRACT_ACCEPTANCE = Object.freeze(["strict", "advisory"]);
export const CONTRACT_CHECKS = Object.freeze(["dimensions", "builtDimensions", "meshAudit", "review", "critic", "ledger", "engine", "evidenceCurrent"]);
export const CONTRACT_TOLERANCE_DEFAULT = 2.0;
export const CONTRACT_MIN_TOLERANCE = 0.01;
export const CONTRACT_MAX_TOLERANCE = 1000;
export const CONTRACT_MAX_REQUIRED_REFERENCES = 6;
export const CONTRACT_MIN_COMPARE_PAIRS = 1;
export const CONTRACT_MAX_COMPARE_PAIRS = 6;
export const CONTRACT_ENGINE_CHECK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const CONTRACT_KEYS = new Set(["version", "acceptance", "requiredChecks", "toleranceMm", "builtDimensionsMode", "requiredParts", "requiredReferences", "minComparePairs", "maxOpenP0P1", "engineChecks"]);
const BUILT_DIMENSION_MODES = Object.freeze(["auto", "oriented", "world"]);

const contractOpCaches = { build: null, review: null };

function contractOps(stage = "build") {
  const key = stage === "review" ? "review" : "build";
  if (!contractOpCaches[key]) {
    const cache = new Map();
    const catalog = getEngineCatalog();
    for (const [family, familyEntry] of Object.entries(catalog.families)) {
      for (const [op, entry] of Object.entries(familyEntry.ops)) {
        const enabled = key === "review" ? entry.reviewContract === true : entry.contract === true;
        if (enabled) cache.set(op, { family, ...entry });
      }
    }
    contractOpCaches[key] = cache;
  }
  return contractOpCaches[key];
}

function deniedKey(value, denied) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = deniedKey(item, denied);
      if (found) return found;
    }
    return null;
  }
  if (!isRecord(value)) return null;
  for (const [key, item] of Object.entries(value)) {
    if (denied.has(key)) return key;
    const found = deniedKey(item, denied);
    if (found) return found;
  }
  return null;
}

function planParts(plan) {
  return Array.isArray(plan?.parts) ? plan.parts.filter(isRecord) : [];
}

/** Default required parts are the plan parts whose confidence is measured. */
export function defaultRequiredParts(plan) {
  return planParts(plan).filter((part) => part.confidence === "measured" && typeof part.id === "string").map((part) => part.id);
}

export function requiredPartIds(contract, plan) {
  return Array.isArray(contract?.requiredParts) ? contract.requiredParts : defaultRequiredParts(plan);
}

/**
 * Validate and default a plan.contract. `options.knownReferenceIds` is a Set of
 * ids from references/reference.json; pass null when the reference index is absent.
 */
export function resolveContract(contract, plan, options = {}) {
  const errors = [];
  const warnings = [];
  const normalized = {
    version: CONTRACT_VERSION,
    acceptance: "strict",
    requiredChecks: [],
    toleranceMm: CONTRACT_TOLERANCE_DEFAULT,
    requiredParts: defaultRequiredParts(plan),
    requiredReferences: [],
    minComparePairs: CONTRACT_MIN_COMPARE_PAIRS,
    maxOpenP0P1: 0,
    engineChecks: [],
  };
  if (!isRecord(contract)) {
    return { ok: false, errors: ["plan.contract must be an object"], warnings, contract: normalized };
  }
  for (const key of Object.keys(contract)) {
    if (!CONTRACT_KEYS.has(key)) errors.push(`plan.contract.${key} is not a supported field`);
  }
  if (contract.version !== CONTRACT_VERSION) errors.push(`plan.contract.version must be ${CONTRACT_VERSION}`);
  if (contract.acceptance !== undefined) {
    if (!CONTRACT_ACCEPTANCE.includes(contract.acceptance)) errors.push(`plan.contract.acceptance must be one of: ${CONTRACT_ACCEPTANCE.join(", ")}`);
    else normalized.acceptance = contract.acceptance;
  }

  const checks = [];
  if (!Array.isArray(contract.requiredChecks) || contract.requiredChecks.length === 0) {
    errors.push("plan.contract.requiredChecks must be a non-empty array of supported check names");
  } else {
    const seen = new Set();
    for (const check of contract.requiredChecks) {
      if (typeof check !== "string" || !CONTRACT_CHECKS.includes(check)) {
        errors.push(`plan.contract.requiredChecks contains unsupported check ${JSON.stringify(check)}; supported: ${CONTRACT_CHECKS.join(", ")}`);
        continue;
      }
      if (seen.has(check)) { errors.push(`plan.contract.requiredChecks lists ${check} more than once`); continue; }
      seen.add(check);
      checks.push(check);
    }
  }
  normalized.requiredChecks = checks;

  if (contract.toleranceMm !== undefined) {
    if (typeof contract.toleranceMm !== "number" || !Number.isFinite(contract.toleranceMm) || contract.toleranceMm < CONTRACT_MIN_TOLERANCE || contract.toleranceMm > CONTRACT_MAX_TOLERANCE) {
      errors.push(`plan.contract.toleranceMm must be a number between ${CONTRACT_MIN_TOLERANCE} and ${CONTRACT_MAX_TOLERANCE}`);
    } else normalized.toleranceMm = contract.toleranceMm;
  }

  if (contract.builtDimensionsMode !== undefined) {
    if (!BUILT_DIMENSION_MODES.includes(contract.builtDimensionsMode)) {
      errors.push("plan.contract.builtDimensionsMode must be one of: " + BUILT_DIMENSION_MODES.join(", "));
    } else normalized.builtDimensionsMode = contract.builtDimensionsMode;
  }

  const parts = planParts(plan);
  const knownParts = new Map(parts.filter((part) => typeof part.id === "string").map((part) => [part.id, part]));
  let requiredParts = normalized.requiredParts;
  if (contract.requiredParts !== undefined) {
    if (!Array.isArray(contract.requiredParts) || contract.requiredParts.some((value) => typeof value !== "string" || !value.trim())) {
      errors.push("plan.contract.requiredParts must be an array of non-empty plan part ids");
      requiredParts = [];
    } else {
      const unique = new Set();
      requiredParts = [];
      for (const id of contract.requiredParts) {
        if (unique.has(id)) { errors.push(`plan.contract.requiredParts lists ${id} more than once`); continue; }
        unique.add(id);
        if (!knownParts.has(id)) { errors.push(`plan.contract.requiredParts references unknown plan part ${JSON.stringify(id)}`); continue; }
        requiredParts.push(id);
      }
    }
  }
  normalized.requiredParts = requiredParts;

  const wantsDimensions = checks.includes("dimensions") || checks.includes("builtDimensions");
  if (wantsDimensions) {
    if (requiredParts.length === 0) errors.push("plan.contract requires dimensions/builtDimensions, so requiredParts must contain at least one plan part (or the plan must contain measured parts)");
    for (const id of requiredParts) {
      const part = knownParts.get(id);
      if (!part) continue;
      if (!Array.isArray(part.dimensions_m) || part.dimensions_m.length !== 3 || part.dimensions_m.some((value) => typeof value !== "number" || !Number.isFinite(value) || value <= 0)) {
        errors.push(`plan.contract requires dimensions_m [x,y,z] in metres for required part ${JSON.stringify(id)}`);
      }
    }
  }

  if (contract.requiredReferences !== undefined) {
    if (!Array.isArray(contract.requiredReferences) || contract.requiredReferences.some((value) => typeof value !== "string" || !value.trim())) {
      errors.push("plan.contract.requiredReferences must be an array of non-empty reference ids");
    } else {
      const unique = new Set();
      for (const id of contract.requiredReferences) {
        const value = id.trim();
        if (unique.has(value)) { errors.push(`plan.contract.requiredReferences lists ${JSON.stringify(value)} more than once`); continue; }
        unique.add(value);
        if (options.knownReferenceIds instanceof Set && !options.knownReferenceIds.has(value)) {
          errors.push(`plan.contract.requiredReferences references unknown reference id ${JSON.stringify(value)}`);
        }
        normalized.requiredReferences.push(value);
      }
      if (normalized.requiredReferences.length > CONTRACT_MAX_REQUIRED_REFERENCES) errors.push(`plan.contract.requiredReferences may list at most ${CONTRACT_MAX_REQUIRED_REFERENCES} ids`);
      if (!(options.knownReferenceIds instanceof Set) && normalized.requiredReferences.length > 0) warnings.push("plan.contract.requiredReferences cannot be checked until references/reference.json exists");
    }
  }

  if (contract.minComparePairs !== undefined) {
    if (!Number.isInteger(contract.minComparePairs) || contract.minComparePairs < CONTRACT_MIN_COMPARE_PAIRS || contract.minComparePairs > CONTRACT_MAX_COMPARE_PAIRS) {
      errors.push(`plan.contract.minComparePairs must be an integer between ${CONTRACT_MIN_COMPARE_PAIRS} and ${CONTRACT_MAX_COMPARE_PAIRS}`);
    } else normalized.minComparePairs = contract.minComparePairs;
  }
  if (checks.includes("critic") && normalized.minComparePairs < 2) errors.push("plan.contract.minComparePairs must be at least 2 when requiredChecks includes critic");

  if (contract.maxOpenP0P1 !== undefined) {
    if (!Number.isInteger(contract.maxOpenP0P1) || contract.maxOpenP0P1 < 0) errors.push("plan.contract.maxOpenP0P1 must be a non-negative integer");
    else normalized.maxOpenP0P1 = contract.maxOpenP0P1;
  }

  const engineRequired = checks.includes("engine");
  let engineChecksIsArray = true;
  if (contract.engineChecks !== undefined) {
    if (!Array.isArray(contract.engineChecks)) { errors.push("plan.contract.engineChecks must be an array"); engineChecksIsArray = false }
    else if (contract.engineChecks.length > 0 && !engineRequired) errors.push("plan.contract.engineChecks requires requiredChecks to include engine");
    else {
      const catalog = getEngineCatalog();
      const denied = new Set(catalog.denyArgs || []);
      const ids = new Set();
      const buildAvailable = [...contractOps("build").keys()].sort().join(", ");
      const reviewAvailable = [...contractOps("review").keys()].sort().join(", ");
      for (let index = 0; index < contract.engineChecks.length; index += 1) {
        const raw = contract.engineChecks[index];
        const where = `plan.contract.engineChecks[${index}]`;
        if (!isRecord(raw)) { errors.push(`${where} must be an object`); continue; }
        for (const key of Object.keys(raw)) {
          if (!["id", "op", "args", "stage", "pair"].includes(key)) errors.push(`${where}.${key} is not allowed`);
        }
        if (typeof raw.id !== "string" || !CONTRACT_ENGINE_CHECK_ID.test(raw.id)) errors.push(`${where}.id must match ${CONTRACT_ENGINE_CHECK_ID}`);
        else if (ids.has(raw.id)) errors.push(`${where}.id is duplicated: ${raw.id}`);
        else ids.add(raw.id);
        const stage = raw.stage === undefined ? "build" : raw.stage;
        const normalizedStage = stage === "review" ? "review" : "build";
        if (stage !== "build" && stage !== "review") errors.push(`${where}.stage must be "build" or "review"`);
        if (stage === "review") {
          if (!Number.isInteger(raw.pair) || raw.pair < 1 || raw.pair > CONTRACT_MAX_COMPARE_PAIRS) errors.push(`${where}.pair must be a 1-based pair index (1-${CONTRACT_MAX_COMPARE_PAIRS}) when stage is review`);
        } else if (raw.pair !== undefined) {
          errors.push(`${where}.pair is only allowed when stage is review`);
        }
        const definition = typeof raw.op === "string" ? contractOps(normalizedStage).get(raw.op) : null;
        if (!definition) errors.push(stage === "review"
          ? `${where}.op must be a read-only review-check operation from the engine catalog; allowed: ${reviewAvailable}`
          : `${where}.op must be a read-only build-check operation from the engine catalog; allowed: ${buildAvailable}`);
        if (raw.args !== undefined && !isRecord(raw.args)) errors.push(`${where}.args must be a JSON object`);
        else if (definition) {
          const rawArgs = isRecord(raw.args) ? raw.args : {};
          if (stage === "review") {
            const allowedArgs = new Set(Array.isArray(definition.reviewArgs) ? definition.reviewArgs : []);
            for (const argKey of Object.keys(rawArgs)) {
              if (!allowedArgs.has(argKey)) errors.push(`${where}.args.${argKey} is not allowed in review checks; allowed: ${[...allowedArgs].join(", ")}`);
            }
            const bad = deniedKey(rawArgs, denied);
            if (bad) errors.push(`${where}.args.${bad} is not allowed in review checks; inputs are resolved from the bound review pair`);
          } else {
            const bad = deniedKey(rawArgs, denied);
            if (bad) errors.push(`${where}.args.${bad} is not allowed in build checks; contract checks operate only on the saved scene`);
            const managed = deniedKey(rawArgs, new Set(["out", "out_dir", ...Object.keys(definition.outputs || {})]));
            if (managed) errors.push(`${where}.args.${managed} is not allowed in build checks; output paths are managed by the engine toolbox`);
          }
        }
        normalized.engineChecks.push(normalizedStage === "review"
          ? { id: typeof raw.id === "string" ? raw.id : "", op: raw.op, args: isRecord(raw.args) ? raw.args : {}, stage: "review", pair: raw.pair }
          : { id: typeof raw.id === "string" ? raw.id : "", op: raw.op, args: isRecord(raw.args) ? raw.args : {} });
      }
    }
  }

  if (engineRequired && engineChecksIsArray && normalized.engineChecks.length === 0) errors.push("plan.contract.requiredChecks includes engine, so engineChecks must contain at least one check");
  const enforcesReviewCoverage = checks.includes("review") || checks.includes("critic") || normalized.engineChecks.some((check) => check.stage === "review");
  if (!enforcesReviewCoverage && (normalized.requiredReferences.length > 0 || normalized.minComparePairs > 1)) {
    warnings.push("plan.contract declares requiredReferences/minComparePairs but requiredChecks includes no review, critic or review-stage engine check; add one to enforce review coverage.");
  }
  return { ok: errors.length === 0, errors, warnings, contract: normalized };
}

export function validateContract(contract, plan, options = {}) {
  const result = resolveContract(contract, plan, options);
  return { ok: result.ok, errors: result.errors, warnings: result.warnings };
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

function uniqueValues(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.length > 0))];
}

function isFile(filePath) {
  try { return existsSync(filePath); } catch { return false; }
}

function resolveStored(projectDir, stored) {
  return path.isAbsolute(stored) ? path.resolve(stored) : path.resolve(projectDir, stored);
}

async function hashOrNull(filePath) {
  try {
    if (!isFile(filePath)) return null;
    return await sha256File(filePath);
  } catch {
    return null;
  }
}

function packetNumber(packetId) {
  const match = /^critic-([0-9]+)$/.exec(String(packetId || ""));
  return match ? Number(match[1]) : -1;
}

let criticModulePromise = null;

async function loadCriticModule() {
  if (!criticModulePromise) criticModulePromise = import("./critic.js");
  return await criticModulePromise;
}

/** Validate the review binding and its captured files, independent of configured review thresholds. */
async function currentReviewState(ctx) {
  const failures = [];
  const warnings = [];
  const review = ctx.project?.latestReview;
  if (!ctx.lock) failures.push("No evidence lock exists for the current build.");
  if (!isRecord(review)) {
    failures.push("No comparison review is recorded; run blender_anything_review action=compare after the current build.");
    return { ok: false, failures, warnings, review: null, pairRefs: [] };
  }
  if (ctx.lock) {
    if (review.buildIteration !== ctx.lock.iteration) failures.push("The latest review was not produced for the current build iteration.");
    if (typeof review.lockSha256 !== "string" || review.lockSha256 !== ctx.lockSha256) {
      failures.push("The latest review is not bound to the current evidence lock. Re-run action=compare after the latest build or render.");
    }
  }
  const pairRefs = Array.isArray(review.pairRefs) ? review.pairRefs : [];
  if (!Array.isArray(review.pairRefs)) failures.push("The latest review has no pairRefs; rerun action=compare with the current plugin.");
  if (review.pairs !== pairRefs.length) failures.push("The latest review pair count does not match its pairRefs.");

  async function verifyReviewHash(relPath, expected, label) {
    if (typeof relPath !== "string" || !relPath.trim()) { failures.push(label + " path is missing from the latest review."); return; }
    if (typeof expected !== "string" || !expected) { failures.push(label + " hash is missing from the latest review."); return; }
    const actual = await hashOrNull(resolveStored(ctx.projectDir, relPath));
    if (actual === null) failures.push(label + " is missing: " + relPath);
    else if (actual !== expected) failures.push(label + " changed since the review was recorded.");
  }

  await verifyReviewHash(review.report, review.reportSha256, "comparison report");
  await verifyReviewHash(review.sheet, review.sheetSha256, "comparison sheet");
  const lockedRenders = new Map();
  for (const descriptor of Array.isArray(ctx.lock?.renders) ? ctx.lock.renders : []) {
    if (isRecord(descriptor) && typeof descriptor.path === "string" && typeof descriptor.sha256 === "string") lockedRenders.set(descriptor.path, descriptor.sha256);
  }
  for (let index = 0; index < pairRefs.length; index += 1) {
    const pair = pairRefs[index];
    const where = "pairRefs[" + index + "]";
    if (!isRecord(pair)) { failures.push(where + " must be an object."); continue; }
    if (!Array.isArray(pair.referenceIds)) failures.push(where + ".referenceIds must be an array.");
    if (typeof pair.referencePath !== "string" || typeof pair.referenceSha256 !== "string" || typeof pair.renderPath !== "string" || typeof pair.renderSha256 !== "string") {
      failures.push(where + " is missing reference or render paths/hashes.");
      continue;
    }
    const referenceHash = await hashOrNull(resolveStored(ctx.projectDir, pair.referencePath));
    if (referenceHash === null) failures.push(where + " reference file is missing: " + pair.referencePath);
    else if (referenceHash !== pair.referenceSha256) failures.push(where + " reference file changed since the review was recorded.");
    const renderHash = await hashOrNull(resolveStored(ctx.projectDir, pair.renderPath));
    if (renderHash === null) failures.push(where + " render file is missing: " + pair.renderPath);
    else if (renderHash !== pair.renderSha256) failures.push(where + " render file changed since the review was recorded.");
    if (lockedRenders.get(pair.renderPath) !== pair.renderSha256) failures.push(where + " render is not one of the renders sealed in the current evidence lock.");
  }
  return { ok: failures.length === 0, failures, warnings, review, pairRefs };
}

async function evaluateDimensions(ctx) {
  let stored = null;
  try {
    stored = await readJsonFile(path.join(ctx.projectDir, "references", "measurements.json"));
  } catch (error) {
    return { ok: false, failures: ["Could not read references/measurements.json: " + errorText(error)], warnings: [], coverage: null };
  }
  const result = checkDimensions({ plan: ctx.plan, measurements: stored, requiredParts: ctx.contract.requiredParts, toleranceMm: ctx.contract.toleranceMm });
  return { ok: result.ok, failures: result.failures, warnings: result.warnings, coverage: result.coverage, toleranceMm: result.toleranceMm, parts: result.parts, note: result.note };
}

async function evaluateBuiltDimensions(ctx) {
  const failures = [];
  const lock = ctx.lock;
  const descriptor = lock?.engineMeasure?.receipt;
  if (!isRecord(descriptor) || typeof descriptor.path !== "string") {
    return { ok: false, failures: ["The evidence lock has no engine measurement receipt; run action=build with the current plugin."], warnings: [], coverage: null };
  }
  const receiptPath = resolveStored(ctx.projectDir, descriptor.path);
  let receipt = null;
  try {
    receipt = await readJsonFile(receiptPath);
  } catch (error) {
    failures.push("Could not read the engine measurement receipt: " + errorText(error));
  }
  if (!isRecord(receipt)) {
    failures.push("The engine measurement receipt is missing or invalid.");
    return { ok: false, failures, warnings: [], coverage: null, receipt: descriptor.path };
  }
  const actualHash = await hashOrNull(receiptPath);
  if (actualHash === null) failures.push("The engine measurement receipt file is missing.");
  else if (actualHash !== descriptor.sha256) failures.push("The engine measurement receipt changed after the evidence lock was written.");
  if (receipt.kind !== "engineMeasure") failures.push("The referenced receipt is not an engineMeasure receipt.");
  if (receipt.iteration !== lock.iteration || receipt.buildRunId !== lock.buildRunId) failures.push("The engine measurement receipt belongs to a different build.");
  const result = checkBuiltDimensions({ plan: ctx.plan, receipt, requiredParts: ctx.contract.requiredParts, toleranceMm: ctx.contract.toleranceMm, mode: ctx.contract.builtDimensionsMode ?? "auto" });
  failures.push(...result.failures);
  return {
    ok: failures.length === 0, failures, warnings: result.warnings, coverage: result.coverage,
    toleranceMm: result.toleranceMm, parts: result.parts, units: result.units, receipt: descriptor.path,
    frameMode: result.frameMode, frameCoverage: result.frameCoverage,
  };
}

async function evaluateMeshAudit(ctx) {
  const failures = [];
  const warnings = [];
  const lock = ctx.lock;
  const descriptor = lock?.files?.buildReport;
  if (!isRecord(lock) || !isRecord(descriptor) || typeof descriptor.path !== "string") {
    return { ok: false, failures: ["The evidence lock has no locked build report; rebuild with the current plugin."], warnings, coverage: null };
  }
  let report = null;
  try {
    report = await readJsonFile(resolveStored(ctx.projectDir, descriptor.path));
  } catch (error) {
    failures.push("Could not read the locked build report: " + errorText(error));
  }
  if (!isRecord(report)) {
    failures.push("The locked build report is missing or invalid.");
    return { ok: false, failures, warnings, coverage: null };
  }
  if (report.action !== "build" || report.ok !== true) failures.push("The locked build report is not a successful build report.");
  if (report.iteration !== lock.iteration || report.runId !== lock.buildRunId) failures.push("The locked build report does not match the current build.");
  const meshAudit = isRecord(report.stats?.meshAudit) ? report.stats.meshAudit : null;
  if (!meshAudit) failures.push("The locked build report has no meshAudit result.");
  else {
    if (meshAudit.ok !== true) {
      const reasons = Array.isArray(meshAudit.warnings) ? meshAudit.warnings.filter((item) => typeof item === "string") : [];
      failures.push(...(reasons.length > 0 ? reasons : ["The legacy Mesh QA audit did not pass."]));
    }
    if (meshAudit.topologyOk === false) failures.push("Mesh topology audit reported a blocking failure.");
    if (!Number.isFinite(meshAudit.checkedMeshObjects) || Number(meshAudit.checkedMeshObjects) <= 0) failures.push("Mesh audit checked no mesh objects.");
    if (Array.isArray(meshAudit.warnings)) warnings.push(...meshAudit.warnings.filter((item) => typeof item === "string"));
  }
  return {
    ok: failures.length === 0, failures, warnings,
    coverage: { checkedMeshObjects: meshAudit?.checkedMeshObjects ?? null, topologyOk: meshAudit?.topologyOk ?? null },
    checkedMeshObjects: meshAudit?.checkedMeshObjects ?? null, counts: meshAudit?.counts ?? null,
  };
}

function reviewCoverage(state, contract) {
  const found = new Set();
  for (const pair of state.pairRefs) {
    if (!isRecord(pair) || !Array.isArray(pair.referenceIds)) continue;
    for (const id of pair.referenceIds) if (typeof id === "string") found.add(id);
  }
  const failures = [];
  if (state.pairRefs.length < contract.minComparePairs) failures.push("The latest review has " + state.pairRefs.length + " pair(s), below minComparePairs=" + contract.minComparePairs + ".");
  const requiredReferences = [...contract.requiredReferences];
  for (const id of requiredReferences) {
    if (!found.has(id)) failures.push("Required reference " + JSON.stringify(id) + " is not present in any current review pair.");
  }
  return { failures, found, requiredReferences };
}

async function evaluateReview(ctx) {
  const state = await currentReviewState(ctx);
  const failures = [...state.failures];
  const coverage = reviewCoverage(state, ctx.contract);
  failures.push(...coverage.failures);
  const requiredReferences = coverage.requiredReferences;
  const found = coverage.found;
  return {
    ok: failures.length === 0, failures, warnings: state.warnings,
    pairCount: state.pairRefs.length, minComparePairs: ctx.contract.minComparePairs,
    requiredReferences, foundReferences: [...found].sort(),
    report: state.review?.report ?? null, sheet: state.review?.sheet ?? null,
    buildIteration: state.review?.buildIteration ?? null, lockSha256: state.review?.lockSha256 ?? null,
    coverage: { pairs: state.pairRefs.length, requiredReferences: requiredReferences.length, requiredReferencesFound: requiredReferences.filter((id) => found.has(id)).length },
  };
}

async function evaluateCritic(ctx) {
  const failures = [];
  const warnings = [];
  const state = await currentReviewState(ctx);
  if (!state.ok) {
    failures.push(...state.failures);
  }
  failures.push(...reviewCoverage(state, ctx.contract).failures);
  let critic;
  let store;
  try {
    critic = await loadCriticModule();
    store = await critic.readCriticVerdicts(ctx.projectDir);
  } catch (error) {
    failures.push("Could not read critic verdicts: " + errorText(error));
    return { ok: false, failures, warnings, coverage: null };
  }
  if (!isRecord(store) || !Array.isArray(store.entries) || store.entries.length === 0) {
    failures.push("No critic verdict is recorded; prepare a blind packet and record an independent verdict.");
    return { ok: false, failures, warnings, coverage: null };
  }
  const entries = store.entries.filter(isRecord).slice().sort((left, right) => {
    const packetDelta = packetNumber(right.packetId) - packetNumber(left.packetId);
    if (packetDelta !== 0) return packetDelta;
    return String(right.at || "").localeCompare(String(left.at || ""));
  });
  const entry = entries[0];
  if (!entry) {
    failures.push("No usable critic verdict is recorded.");
    return { ok: false, failures, warnings, coverage: null };
  }
  const details = {
    packetId: entry.packetId ?? null,
    reviewer: entry.reviewer ?? null,
    independent: entry.independent ?? null,
    reviewSession: entry.reviewSession ?? null,
    health: entry.health ?? null,
    packet: null,
  };
  if (!isRecord(ctx.lock)) {
    failures.push("No current evidence lock exists for the critic verdict.");
  }
  if (typeof entry.reviewer !== "string" || !entry.reviewer.trim()) failures.push("The critic verdict has no reviewer identifier.");
  if (entry.independent !== true) failures.push("The current critic verdict does not declare independent review (independent: true).");
  if (typeof entry.reviewSession !== "string" || !entry.reviewSession.trim()) failures.push("The current critic verdict has no reviewSession identifier.");
  if (!isRecord(entry.health) || entry.health.status !== "healthy" || entry.health.ok !== true) {
    failures.push("Control-pair health is not healthy" + (isRecord(entry.health) ? " (status " + entry.health.status + ")" : "") + "; a strict contract requires at least one control pair with no P0/P1 finding on it.");
  }
  const defects = Array.isArray(entry.defects) ? entry.defects.filter(isRecord) : [];
  const blocking = defects.filter((defect) => defect.priority === "P0" || defect.priority === "P1");
  if (blocking.length > 0) failures.push("The critic verdict still contains " + blocking.length + " open P0/P1 finding(s); resolve and re-review before acceptance.");

  let currentBinding = null;
  try {
    currentBinding = await currentReviewBinding(ctx.projectDir, { project: ctx.project, lockSha256: ctx.lockSha256 });
  } catch (error) {
    failures.push("Could not compute the current review binding: " + errorText(error));
  }
  const bindingHash = currentBinding ? hashJson(currentBinding) : null;
  if (currentBinding && !isRecord(currentBinding.review)) failures.push("The critic verdict cannot bind to a review because the latest review is not current.");
  if (!isRecord(entry.binding)) failures.push("The critic verdict has no lock/review binding; record it with the current plugin.");
  else if (bindingHash && hashJson(entry.binding) !== bindingHash) failures.push("The critic verdict is not bound to the current review and evidence lock; prepare and record a new verdict after the latest build, render and compare.");

  let provenance = null;
  try {
    provenance = await critic.getCriticProvenance(ctx.projectDir, entry.packetId);
  } catch (error) {
    failures.push("Could not read critic provenance: " + errorText(error));
  }
  if (!isRecord(provenance)) {
    failures.push("No provenance record exists for the current critic packet.");
  } else {
    if (provenance.packetId !== entry.packetId) failures.push("Critic provenance packetId does not match the verdict.");
    if (!isRecord(provenance.binding)) failures.push("The critic provenance has no lock/review binding.");
    else if (bindingHash && hashJson(provenance.binding) !== bindingHash) failures.push("The critic packet was prepared for a different review or evidence lock.");
    if (provenance.manifestSha256 !== entry.manifestSha256) failures.push("Critic provenance manifest digest does not match the recorded verdict.");
    if (!Number.isInteger(provenance.controlCount) || provenance.controlCount < 1) failures.push("The critic packet contains no hidden control pair; strict contracts require at least one.");
    if (!Number.isInteger(provenance.realPairCount) || provenance.realPairCount < 2) failures.push("The critic packet contains fewer than two real pairs.");
    if (isRecord(entry.health)) {
      if (entry.health.controlCount !== provenance.controlCount) failures.push("Critic health did not assess the recorded control-pair count.");
      if (entry.health.realPairCount !== provenance.realPairCount) failures.push("Critic health did not assess the recorded real-pair count.");
    }
    let manifest = null;
    const packetDir = critic.criticPacketDir(ctx.projectDir, entry.packetId);
    try {
      manifest = await readJsonFile(path.join(packetDir, "manifest.json"));
    } catch (error) {
      failures.push("Could not read the critic packet manifest: " + errorText(error));
    }
    if (!isRecord(manifest)) {
      failures.push("The critic packet manifest is missing or invalid.");
    } else {
      if (manifest.packetId !== entry.packetId) failures.push("The critic packet manifest belongs to a different packet.");
      const integrity = await critic.verifyCriticPacketIntegrity(packetDir, manifest);
      if (!integrity.ok) failures.push("The critic packet is not intact: " + integrity.errors.slice(0, 4).join("; "));
      const manifestHash = await hashOrNull(path.join(packetDir, "manifest.json"));
      if (manifestHash === null) failures.push("The critic packet manifest file is missing.");
      else {
        if (manifestHash !== entry.manifestSha256) failures.push("The critic packet manifest changed after the verdict was recorded.");
        if (manifestHash !== provenance.manifestSha256) failures.push("The critic packet manifest digest does not match provenance.");
      }
      const filesByPath = new Map();
      for (const file of Array.isArray(manifest.files) ? manifest.files : []) {
        if (isRecord(file) && typeof file.path === "string" && typeof file.sha256 === "string") filesByPath.set(file.path, file.sha256);
      }
      const reviewKeys = new Set(state.pairRefs.filter(isRecord).map((pair) => pair.referenceSha256 + ":" + pair.renderSha256));
      let realPairsSeen = 0;
      let controlsSeen = 0;
      const matchedReviewPairs = new Set();
      for (const pair of Array.isArray(provenance.pairs) ? provenance.pairs : []) {
        if (!isRecord(pair) || typeof pair.kind !== "string" || typeof pair.reference !== "string" || typeof pair.render !== "string") {
          failures.push("Critic provenance contains an invalid pair mapping.");
          continue;
        }
        const referenceHash = filesByPath.get(pair.reference);
        const renderHash = filesByPath.get(pair.render);
        if (!referenceHash || !renderHash) { failures.push("Critic provenance references a file missing from the packet manifest."); continue; }
        if (pair.kind === "real") {
          realPairsSeen += 1;
          const key = referenceHash + ":" + renderHash;
          if (!reviewKeys.has(key)) failures.push("A real critic pair does not match any image pair in the current review.");
          else matchedReviewPairs.add(key);
        } else if (pair.kind === "control") {
          controlsSeen += 1;
          if (referenceHash !== renderHash) failures.push("A control pair does not contain identical reference and render images.");
        } else {
          failures.push("Critic provenance contains an unknown pair kind: " + pair.kind);
        }
      }
      if (realPairsSeen !== provenance.realPairCount) failures.push("Critic provenance real-pair count does not match its mapping.");
      if (controlsSeen !== provenance.controlCount) failures.push("Critic provenance control-pair count does not match its mapping.");
      if (realPairsSeen < 2) failures.push("The critic packet contains fewer than two real pairs.");
      if (controlsSeen < 1) failures.push("The critic packet contains no hidden control pair.");
      if (matchedReviewPairs.size < 2) failures.push("The critic packet does not cover at least two distinct pairs from the current review.");
      details.packet = { packetDir, manifestPath: path.join(packetDir, "manifest.json"), manifestSha256: manifestHash, realPairsSeen, controlsSeen, matchedReviewPairs: matchedReviewPairs.size };
    }
  }
  if (Array.isArray(entry.health?.warnings)) warnings.push(...entry.health.warnings.filter((item) => typeof item === "string"));
  return {
    ok: failures.length === 0, failures, warnings,
    ...details,
    coverage: { realPairs: details.packet?.realPairsSeen ?? null, controlPairs: details.packet?.controlsSeen ?? null, healthy: entry.health?.ok === true },
  };
}

async function evaluateLedger(ctx) {
  const failures = [];
  const summary = await iterationLedgerSummary(ctx.projectDir);
  if (!summary) return { ok: false, failures: ["No iteration ledger exists; record a ledger entry after the build."], warnings: [], coverage: null };
  if (summary.error) return { ok: false, failures: ["The iteration ledger could not be read: " + summary.error], warnings: [], coverage: null };
  const buildIteration = Number.isInteger(ctx.lock?.iteration) ? ctx.lock.iteration : (Number.isInteger(ctx.project?.latestBuild?.iteration) ? ctx.project.latestBuild.iteration : null);
  const latest = isRecord(summary.latest) ? summary.latest : null;
  if (!latest || !Number.isInteger(latest.iteration)) failures.push("The iteration ledger has no recorded round.");
  else if (buildIteration !== null && latest.iteration !== buildIteration) failures.push("The latest ledger iteration " + latest.iteration + " does not match build iteration " + buildIteration + "; record a round for the current build.");
  const open = Number.isInteger(summary.openAcrossP0P1) ? summary.openAcrossP0P1 : null;
  if (open === null) failures.push("The ledger summary has no cross-round open P0/P1 count.");
  else if (open > ctx.contract.maxOpenP0P1) failures.push("Open P0/P1 across rounds is " + open + ", above maxOpenP0P1=" + ctx.contract.maxOpenP0P1 + ".");
  return {
    ok: failures.length === 0, failures, warnings: [],
    coverage: { openAcrossP0P1: open, maxOpenP0P1: ctx.contract.maxOpenP0P1, latestIteration: latest?.iteration ?? null },
    latestIteration: latest?.iteration ?? null, openAcrossRounds: summary.openAcrossRounds ?? null, stop: summary.stop ?? null,
  };
}

async function evaluateEngineChecks(ctx) {
  const failures = [];
  const warnings = [];
  const results = [];
  const lock = ctx.lock;
  const specs = ctx.contract.engineChecks;
  const hasReview = specs.some((spec) => spec.stage === "review");
  if (!isRecord(lock)) {
    const lockFailures = ["No evidence lock exists; engine checks cannot be verified."];
    if (hasReview) {
      const earlyState = await currentReviewState(ctx);
      lockFailures.push(...reviewCoverage(earlyState, ctx.contract).failures.map((failure) => "Review coverage: " + failure));
    }
    return { ok: false, failures: lockFailures, warnings, coverage: null, checks: [] };
  }
  const reviewState = hasReview ? await currentReviewState(ctx) : null;
  let passed = 0;
  for (const spec of specs) {
    const localFailures = [];
    const stage = spec.stage === "review" ? "review" : "build";
    if (stage === "review") {
      const entry = findContractEngineOperation(spec.op, "review");
      const latestReview = isRecord(ctx.project?.latestReview) ? ctx.project.latestReview : null;
      const pair = reviewState?.pairRefs?.[spec.pair - 1] ?? null;
      const pairKey = pair ? `${pair.referenceSha256}:${pair.renderSha256}` : null;
      const row = { id: spec.id, op: spec.op, stage: "review", pair: spec.pair, pairKey, execution: null, verdict: null, reason: null, receipt: null };
      if (!entry) localFailures.push("Review operation " + spec.op + " is no longer available in the engine catalog.");
      if (!latestReview) localFailures.push("No comparison review is recorded; run review action=compare with the current build.");
      if (reviewState && !reviewState.ok) localFailures.push(...reviewState.failures);
      if (!pair) localFailures.push("Review check " + spec.id + " needs pair " + spec.pair + ", which is not part of the current review.");
      const summary = Array.isArray(latestReview?.reviewEngineChecks)
        ? latestReview.reviewEngineChecks.find((item) => isRecord(item) && item.id === spec.id)
        : null;
      if (!isRecord(summary)) {
        localFailures.push("No review engine receipt summary is recorded for " + spec.id + ". Re-run review action=compare after the plan contract added this check.");
      } else {
        row.receipt = isRecord(summary.receipt) ? (summary.receipt.path ?? null) : null;
        row.execution = summary.execution ?? null;
        row.verdict = summary.verdict ?? null;
        row.reason = summary.reason ?? null;
        if (summary.op !== spec.op) localFailures.push("The recorded review check op does not match " + spec.op + ".");
        if (summary.stage !== "review") localFailures.push("The recorded summary is not a review-stage engine check.");
        if (summary.pair !== spec.pair) localFailures.push("The recorded review check pair does not match pair " + spec.pair + ".");
        if (!pair || summary.pairKey !== pairKey) localFailures.push("The recorded review check was run on a different reference/render pair.");
        if (!isRecord(summary.receipt) || typeof summary.receipt.path !== "string" || typeof summary.receipt.sha256 !== "string") {
          localFailures.push("The review engine check has no receipt descriptor.");
        } else if (entry) {
          const receiptPath = resolveStored(ctx.projectDir, summary.receipt.path);
          let receipt = null;
          try { receipt = await readJsonFile(receiptPath); } catch (error) { localFailures.push("Could not read review receipt " + summary.receipt.path + ": " + errorText(error)); }
          if (!isRecord(receipt)) localFailures.push("Review engine check receipt is missing or invalid: " + summary.receipt.path + ".");
          else {
            const actualHash = await hashOrNull(receiptPath);
            if (actualHash === null) localFailures.push("Review engine check receipt file is missing.");
            else if (actualHash !== summary.receipt.sha256) localFailures.push("Review engine check receipt changed after the review was recorded.");
            if (receipt.kind !== "engineReviewCheck" || receipt.id !== spec.id || receipt.op !== spec.op || receipt.stage !== "review") localFailures.push("Review engine check receipt identity does not match the contract.");
            if (receipt.reviewId !== path.parse(latestReview?.report || "").name) localFailures.push("Review engine check receipt belongs to a different comparison sheet.");
            const expectedHash = pair ? hashJson({ address: entry.address, op: entry.op, args: spec.args || {}, pair: spec.pair, inputs: { referenceSha256: pair.referenceSha256, renderSha256: pair.renderSha256 } }) : null;
            if (expectedHash && receipt.argsSha256 !== expectedHash) localFailures.push("Review engine check parameters or inputs differ from the current contract review pair.");
            if (expectedHash && summary.argsSha256 !== expectedHash) localFailures.push("Review engine check summary arguments differ from the current contract review pair.");
            const recordedReview = isRecord(receipt.review) ? receipt.review : null;
            if (!recordedReview) localFailures.push("Review engine check receipt has no review binding.");
            else if (latestReview) {
              if (recordedReview.reviewId !== path.parse(latestReview.report || "").name) localFailures.push("Review engine check was run for a different comparison report.");
              if (recordedReview.buildIteration !== (latestReview.buildIteration ?? null)) localFailures.push("Review engine check was run for a different build iteration.");
              if (recordedReview.lockSha256 !== (latestReview.lockSha256 ?? null)) localFailures.push("Review engine check was run before the latest evidence lock changed.");
              if (recordedReview.reportSha256 !== (latestReview.reportSha256 ?? null)) localFailures.push("Review engine check does not belong to the current comparison report.");
              if (recordedReview.sheetSha256 !== (latestReview.sheetSha256 ?? null)) localFailures.push("Review engine check does not belong to the current comparison sheet.");
              if (recordedReview.pairIndex !== spec.pair) localFailures.push("Review engine check receipt pair index does not match the contract.");
              if (!pair || recordedReview.pairKey !== pairKey) localFailures.push("Review engine check receipt pair hashes do not match the current review pair.");
            }
            if (pair && isRecord(receipt.inputs) && (receipt.inputs.referenceSha256 !== pair.referenceSha256 || receipt.inputs.renderSha256 !== pair.renderSha256)) localFailures.push("Review engine check input hashes do not match the current review pair.");
            if (receipt.execution !== "completed") localFailures.push("Review engine check " + spec.id + " did not complete (" + String(receipt.execution) + ").");
            if (receipt.verdict !== "pass") localFailures.push("Review engine check " + spec.id + " verdict is " + String(receipt.verdict) + (receipt.reason ? ": " + receipt.reason : "."));
            if (lock.engine?.treeDigest && receipt.engine?.treeDigest !== lock.engine.treeDigest) localFailures.push("Review engine check receipt came from a different runtime digest.");
          }
        }
        if (summary.execution !== "completed" || summary.verdict !== "pass") {
          localFailures.push("The recorded review engine check " + spec.id + " is not pass (execution=" + String(summary.execution) + ", verdict=" + String(summary.verdict) + ").");
        }
      }
      const ok = localFailures.length === 0;
      const failure = localFailures.length > 0 ? uniqueValues(localFailures).join(" ") : null;
      if (ok) passed += 1;
      results.push({ ...row, ok, failure });
      if (!ok) failures.push(spec.id + ": " + failure);
      continue;
    }
    const entry = findContractEngineOperation(spec.op);
    const locked = Array.isArray(lock.engineChecks) ? lock.engineChecks.find((item) => isRecord(item) && item.id === spec.id) : null;
    const row = { id: spec.id, op: spec.op, execution: locked?.execution ?? null, verdict: locked?.verdict ?? null, reason: locked?.reason ?? null, receipt: locked?.receipt?.path ?? null };
    if (!entry) localFailures.push("Operation " + spec.op + " is no longer available in the engine catalog.");
    if (!isRecord(locked)) {
      localFailures.push("No engine check receipt is listed in the evidence lock for " + spec.id + ".");
    } else if (locked.op !== spec.op) {
      localFailures.push("The locked engine check op does not match " + spec.op + ".");
    } else if (!isRecord(locked.receipt) || typeof locked.receipt.path !== "string" || typeof locked.receipt.sha256 !== "string") {
      localFailures.push("The locked engine check has no receipt descriptor.");
    } else if (entry) {
      const receiptPath = resolveStored(ctx.projectDir, locked.receipt.path);
      let receipt = null;
      try { receipt = await readJsonFile(receiptPath); } catch (error) { localFailures.push("Could not read receipt " + locked.receipt.path + ": " + errorText(error)); }
      if (!isRecord(receipt)) localFailures.push("Engine check receipt is missing or invalid: " + locked.receipt.path);
      else {
        const actualHash = await hashOrNull(receiptPath);
        if (actualHash === null) localFailures.push("Engine check receipt file is missing.");
        else if (actualHash !== locked.receipt.sha256) localFailures.push("Engine check receipt changed after the evidence lock was written.");
        if (receipt.kind !== "engineCheck" || receipt.id !== spec.id || receipt.op !== spec.op) localFailures.push("Engine check receipt identity does not match the contract.");
        if (receipt.iteration !== lock.iteration || receipt.buildRunId !== lock.buildRunId) localFailures.push("Engine check receipt belongs to a different build.");
        const expectedHash = hashJson({ address: entry.address, op: entry.op, args: spec.args });
        if (receipt.argsSha256 !== expectedHash) localFailures.push("Engine check arguments differ from the parameters used in the build.");
        if (receipt.execution !== "completed") localFailures.push("Engine check " + spec.id + " did not complete (" + String(receipt.execution) + ").");
        if (receipt.verdict !== "pass") localFailures.push("Engine check " + spec.id + " verdict is " + String(receipt.verdict) + (receipt.reason ? ": " + receipt.reason : "."));
        if (receipt.scene?.unchanged === false) localFailures.push("Scene changed while engine check " + spec.id + " was running.");
        if (lock.engine?.treeDigest && receipt.engine?.treeDigest !== lock.engine.treeDigest) localFailures.push("Engine check receipt came from a different runtime digest.");
        row.execution = receipt.execution;
        row.verdict = receipt.verdict;
        row.reason = receipt.reason ?? null;
      }
    }
    if (locked && (locked.execution !== "completed" || locked.verdict !== "pass")) {
      localFailures.push("The locked summary for " + spec.id + " is not pass (execution=" + String(locked.execution) + ", verdict=" + String(locked.verdict) + ").");
    }
    const ok = localFailures.length === 0;
    if (ok) passed += 1;
    const failure = localFailures.length > 0 ? uniqueValues(localFailures).join(" ") : null;
    results.push({ ...row, ok, failure });
    if (!ok) failures.push(spec.id + ": " + failure);
  }
  if (hasReview && reviewState) {
    failures.push(...reviewCoverage(reviewState, ctx.contract).failures.map((failure) => "Review coverage: " + failure));
  }
  return { ok: failures.length === 0, failures, warnings, checks: results, coverage: { required: specs.length, passed } };
}

const CONTRACT_EVALUATORS = {
  dimensions: evaluateDimensions,
  builtDimensions: evaluateBuiltDimensions,
  meshAudit: evaluateMeshAudit,
  review: evaluateReview,
  critic: evaluateCritic,
  ledger: evaluateLedger,
  engine: evaluateEngineChecks,
};

function contractNotHeld(contract) {
  const notHeld = [
    "Only requiredChecks plus implicit evidenceCurrent are enforced; all other quality dimensions remain outside the contract.",
    "Reference dimensions are per-view 2D image-plane rulers; perspective depth and lens distortion are not corrected. The optional reference.planar_pose op is single-view, requires a Z=0 target and intrinsics for pose, and does not solve lens distortion or multi-view SfM.",
    "builtDimensions uses the declared part-frame box for parts with rotation_deg (when the oriented measurement is present in auto/oriented mode), not a minimum-volume OBB; parts without rotation_deg and legacy receipts use world-axis AABBs.",
    "A passing visual or dimensional contract does not imply unlisted material, colour, lighting or artistic quality.",
    "Critic independence and fresh-session use are recorded declarations; the tool cannot compel a reviewer to avoid builder-side material.",
    "Blind control integrity is procedural; the mapping is kept outside the packet but is not cryptographically hidden from someone with project access.",
    "GLB readback remains a post-export delivery check and is not part of the strict contract preflight.",
    "Engine checks cover only build-stage read-only operations and the declared review-stage visual checks; exploratory engine calls outside the contract are not sealed by the lock or review binding.",
  ];
  if (!contract.requiredChecks.includes("dimensions")) notHeld.push("Plan dimensions are not verified because dimensions is not required.");
  if (!contract.requiredChecks.includes("builtDimensions")) notHeld.push("Built sizes are not verified because builtDimensions is not required.");
  if (!contract.requiredChecks.includes("critic")) notHeld.push("No independent critic review is required by this contract.");
  if (!contract.requiredChecks.includes("ledger")) notHeld.push("Iteration defect accounting is not a gate for this contract.");
  return notHeld;
}

function noContractResult(errors = ["No plan.contract is declared."], warnings = []) {
  return {
    ok: false, exists: false, acceptance: null, contract: null, requiredChecks: [],
    checks: [], evidenceCurrent: null, preconditions: null, errors, warnings,
    coverage: null, notHeld: [], lock: null, requiredParts: [], toleranceMm: null,
  };
}

/**
 * Evaluate the current plan contract against the locked evidence and live review state.
 * Plan/schema validity is a precondition; evidenceCurrent is always required.
 */
export async function evaluateContract(projectDir, options = {}) {
  const absProjectDir = path.resolve(String(projectDir || ""));
  let project = null;
  let plan = null;
  let reference = null;
  try { project = options.project ?? await loadProject(absProjectDir); } catch { project = null; }
  try { plan = options.plan ?? await readPlan(absProjectDir); } catch (error) {
    return noContractResult(["Could not read plan.json: " + errorText(error)]);
  }
  try { reference = options.reference ?? await readReference(absProjectDir); } catch (error) {
    reference = null;
  }
  if (!isRecord(plan) || plan.contract === undefined) return noContractResult(["plan.json does not declare a contract."]);
  const knownIds = reference ? knownReferenceIds(reference) : null;
  const resolved = resolveContract(plan.contract, plan, { knownReferenceIds: knownIds });
  if (!resolved.ok) {
    return {
      ok: false, exists: true, acceptance: null, contract: null, requiredChecks: [],
      checks: [], evidenceCurrent: null, preconditions: null, errors: resolved.errors, warnings: resolved.warnings,
      coverage: null, notHeld: [], lock: null, requiredParts: [], toleranceMm: null,
    };
  }
  const contract = resolved.contract;
  let planValidation;
  try {
    const planModule = await import("./plan.js");
    planValidation = planModule.validatePlan(plan, reference);
  } catch (error) {
    planValidation = { ok: false, errors: ["Plan validation could not run: " + errorText(error)], warnings: [] };
  }
  let verification;
  try {
    verification = await verifyEvidenceLock(absProjectDir, { project });
  } catch (error) {
    verification = { ok: false, errors: ["Evidence verification failed: " + errorText(error)], stale: [], lock: null, lockSha256: null, project };
  }
  const context = {
    projectDir: absProjectDir, paths: projectPaths(absProjectDir), project, plan, reference, contract,
    lock: verification.lock ?? null, lockSha256: verification.lockSha256 ?? null,
  };
  const evidenceCheck = {
    name: "evidenceCurrent", required: true, ok: verification.ok === true, failures: [...(verification.errors || [])],
    stale: [...(verification.stale || [])], lockSha256: verification.lockSha256 ?? null,
    lockIteration: verification.lock?.iteration ?? null, lockBuildRunId: verification.lock?.buildRunId ?? null,
  };
  const checks = [evidenceCheck];
  for (const name of contract.requiredChecks) {
    if (name === "evidenceCurrent") continue;
    const evaluator = CONTRACT_EVALUATORS[name];
    if (!evaluator) {
      checks.push({ name, required: true, ok: false, failures: ["No evaluator is implemented for check " + name + "."] });
      continue;
    }
    try {
      const result = await evaluator(context);
      checks.push({ name, required: true, ...result });
    } catch (error) {
      checks.push({ name, required: true, ok: false, failures: ["The check could not be evaluated: " + errorText(error)] });
    }
  }
  const preconditionFailures = (Array.isArray(planValidation.errors) ? planValidation.errors : []).map((error) => "plan: " + error);
  const errors = [...preconditionFailures];
  for (const check of checks) {
    if (check.ok === true) continue;
    for (const failure of Array.isArray(check.failures) ? check.failures : []) errors.push(check.name + ": " + failure);
  }
  const warnings = uniqueValues([
    ...(Array.isArray(resolved.warnings) ? resolved.warnings : []),
    ...(Array.isArray(planValidation.warnings) ? planValidation.warnings : []),
    ...checks.flatMap((check) => Array.isArray(check.warnings) ? check.warnings : []),
  ]);
  const coverage = { requiredParts: contract.requiredParts };
  for (const check of checks) if (check.coverage) coverage[check.name] = check.coverage;
  return {
    ok: errors.length === 0, exists: true, acceptance: contract.acceptance, contract,
    requiredChecks: contract.requiredChecks, requiredParts: contract.requiredParts, toleranceMm: contract.toleranceMm,
    checks, evidenceCurrent: evidenceCheck,
    preconditions: { plan: { ok: planValidation.ok, errors: planValidation.errors } },
    errors, warnings, coverage, notHeld: contractNotHeld(contract),
    lock: isRecord(verification.lock) ? {
      path: "evidence/lock.json", sha256: verification.lockSha256, iteration: verification.lock.iteration, buildRunId: verification.lock.buildRunId,
    } : null,
  };
}
