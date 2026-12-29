/** Evidence snapshots that bind a successful build to the files and checks it used. */
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { IMAGE_EXTENSIONS, PLUGIN_VERSION } from "./constants.js";
import { getEngineInfo, verifyEngineRuntime } from "./engine.js";
import { iterationLabel, loadProject, projectPaths } from "./project.js";
import { isRecord, nowIso, readJsonFile, sha256File, toPosixPath, writeJsonFile } from "./util.js";

export const LOCK_SCHEMA_VERSION = 1;

export function evidenceLockPath(projectDir) { return projectPaths(projectDir).lockJson; }
export async function readEvidenceLock(projectDir) { return await readJsonFile(evidenceLockPath(projectDir)); }

export async function currentLockSha256(projectDir) {
  const file = evidenceLockPath(projectDir);
  return existsSync(file) ? await sha256File(file) : null;
}

/** The lock/review fingerprint attached to critic packets and verdicts. */
export async function currentReviewBinding(projectDir, options = {}) {
  const project = options.project ?? await loadProject(projectDir);
  const lock = await readEvidenceLock(projectDir);
  const lockSha256 = options.lockSha256 !== undefined ? options.lockSha256 : await currentLockSha256(projectDir);
  const review = isRecord(project?.latestReview) ? project.latestReview : null;
  const reviewEngineChecks = review && Array.isArray(review.reviewEngineChecks)
    ? review.reviewEngineChecks.filter(isRecord).map((entry) => ({
        id: entry.id ?? null,
        op: entry.op ?? null,
        stage: "review",
        pair: entry.pair ?? null,
        pairKey: entry.pairKey ?? null,
        argsSha256: entry.argsSha256 ?? null,
        execution: entry.execution ?? null,
        verdict: entry.verdict ?? null,
        receiptSha256: isRecord(entry.receipt) ? (entry.receipt.sha256 ?? null) : null,
      })).sort((left, right) => String(left.id).localeCompare(String(right.id)))
    : [];
  return {
    schemaVersion: 1,
    lockSha256,
    buildIteration: isRecord(lock) && Number.isInteger(lock.iteration) ? lock.iteration : null,
    buildRunId: isRecord(lock) && typeof lock.buildRunId === "string" ? lock.buildRunId : null,
    review: review ? {
      lockSha256: review.lockSha256 ?? null,
      buildIteration: review.buildIteration ?? null,
      reportSha256: review.reportSha256 ?? null,
      sheetSha256: review.sheetSha256 ?? null,
      pairs: Number.isInteger(review.pairs) ? review.pairs : null,
      ...(reviewEngineChecks.length > 0 ? { reviewEngineChecks } : {}),
    } : null,
  };
}

function resolveLockedPath(projectDir, stored) {
  return path.isAbsolute(stored) ? path.resolve(stored) : path.resolve(projectDir, stored);
}

function storedPath(projectDir, absolute) {
  const rel = path.relative(projectDir, absolute);
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return toPosixPath(rel);
  return toPosixPath(path.resolve(absolute));
}

function isFile(filePath) {
  try { return existsSync(filePath) && statSync(filePath).isFile(); } catch { return false; }
}

async function fileDescriptor(projectDir, absolute, { required = true } = {}) {
  const stored = storedPath(projectDir, absolute);
  if (!isFile(absolute)) return required ? { path: stored, sha256: null, missing: true } : null;
  return { path: stored, sha256: await sha256File(absolute) };
}

function imageExtension(filePath) {
  return IMAGE_EXTENSIONS.includes(path.extname(filePath).toLowerCase());
}

function resolveReferencePath(projectDir, raw) {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return null;
  return path.isAbsolute(text) ? path.resolve(text) : path.resolve(projectDir, text);
}

function collectReferencePaths(projectDir, reference) {
  const found = new Map();
  const add = (raw) => {
    const resolved = resolveReferencePath(projectDir, raw);
    if (!resolved) return;
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (!found.has(key)) found.set(key, resolved);
  };
  if (!isRecord(reference)) return [];
  for (const source of Array.isArray(reference.sources) ? reference.sources : []) {
    if (!isRecord(source) || typeof source.path !== "string") continue;
    if (source.type === "image" || imageExtension(source.path)) add(source.path);
  }
  const derived = isRecord(reference.derived) ? reference.derived : {};
  if (typeof derived.imageOverview === "string") add(derived.imageOverview);
  const visit = (value) => {
    if (Array.isArray(value)) { for (const item of value) visit(item); return; }
    if (!isRecord(value)) return;
    for (const [key, item] of Object.entries(value)) {
      if (key === "path" && typeof item === "string") add(item);
      else visit(item);
    }
  };
  visit(derived);
  return [...found.values()];
}

async function referenceDescriptors(projectDir, reference) {
  const rows = [];
  for (const absolute of collectReferencePaths(projectDir, reference)) {
    rows.push(await fileDescriptor(projectDir, absolute, { required: true }));
  }
  rows.sort((left, right) => left.path.localeCompare(right.path));
  return rows;
}

async function descriptorsForPaths(projectDir, paths) {
  const rows = [];
  for (const raw of paths) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const absolute = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(projectDir, raw);
    rows.push(await fileDescriptor(projectDir, absolute, { required: true }));
  }
  rows.sort((left, right) => left.path.localeCompare(right.path));
  return rows;
}

function receiptDescriptor(projectDir, receipt, label, warnings) {
  if (typeof receipt !== "string" || !receipt.trim()) {
    warnings.push(`${label}: receipt path is missing; the evidence lock records a missing receipt.`);
    return { path: null, sha256: null, missing: true };
  }
  return fileDescriptor(projectDir, resolveLockedPath(projectDir, receipt), { required: true });
}

function normalizeRenderPaths(renders) {
  const list = [];
  for (const item of Array.isArray(renders) ? renders : []) {
    if (typeof item === "string" && item.trim()) list.push(item);
    else if (isRecord(item) && typeof item.path === "string" && item.path.trim()) list.push(item.path);
  }
  return list;
}

/**
 * Seal the successful build. `buildReportPath` is the written run summary,
 * already produced before this call so that it can be locked and used by the
 * meshAudit contract check. Renders are the current preview set.
 */
export async function createBuildEvidenceLock(options = {}) {
  const {
    projectDir, iteration, buildRunId, scriptPath, scriptSha256, buildReportPath,
    renderReportPath = null, renders = [], engineMeasure = null, engineChecks = [], stats = null,
    precisionEngine = null, plan = null, reference = null, warnings: givenWarnings = [],
  } = options;
  const warnings = [...givenWarnings];
  const paths = projectPaths(projectDir);
  const engineInfo = getEngineInfo(true);
  const runtimeCheck = verifyEngineRuntime();
  if (!runtimeCheck.ok) warnings.push(...runtimeCheck.errors.map((error) => `Precision engine runtime: ${error}`));
  const files = {
    plan: await fileDescriptor(projectDir, paths.planJson, { required: false }),
    reference: await fileDescriptor(projectDir, paths.referenceJson, { required: false }),
    referenceFiles: await referenceDescriptors(projectDir, reference),
    calibrations: await fileDescriptor(projectDir, path.join(projectDir, "references", "calibrations.json"), { required: false }),
    measurements: await fileDescriptor(projectDir, path.join(projectDir, "references", "measurements.json"), { required: false }),
    buildScript: null,
    buildInputs: [],
    scene: await fileDescriptor(projectDir, paths.sceneBlend, { required: true }),
    buildReport: null,
    renderReport: null,
  };
  if (scriptPath) {
    const scriptAbsolute = path.isAbsolute(scriptPath) ? path.resolve(scriptPath) : path.resolve(projectDir, scriptPath);
    files.buildScript = { path: storedPath(projectDir, scriptAbsolute), sha256: scriptSha256 || null };
    if (!isFile(scriptAbsolute)) warnings.push("buildScript is missing at lock creation time; the evidence lock cannot bind it.");
    else if (scriptSha256 && await sha256File(scriptAbsolute) !== scriptSha256) warnings.push("The build script changed during or immediately after the build; the evidence lock binds the script snapshot hash, and evidenceCurrent will fail until a new build.");
  } else {
    warnings.push("No build script was recorded in the evidence lock.");
  }
  for (const input of Array.isArray(plan?.buildInputs) ? plan.buildInputs : []) {
    if (typeof input !== "string" || !input.trim()) continue;
    const absolute = path.resolve(projectDir, input);
    const descriptor = await fileDescriptor(projectDir, absolute, { required: true });
    if (descriptor.sha256 === null) warnings.push(`buildInputs file is missing: ${input}`);
    files.buildInputs.push(descriptor);
  }
  if (buildReportPath) {
    files.buildReport = await fileDescriptor(projectDir, path.resolve(buildReportPath), { required: true });
    if (files.buildReport?.sha256 === null) warnings.push("The build run summary could not be sealed into the evidence lock.");
  } else {
    warnings.push("No build run summary path was supplied to the evidence lock.");
  }
  if (renderReportPath) {
    files.renderReport = await fileDescriptor(projectDir, path.resolve(renderReportPath), { required: true });
    if (files.renderReport?.sha256 === null) warnings.push("The render report could not be sealed into the evidence lock.");
  }
  const renderDescriptors = await descriptorsForPaths(projectDir, normalizeRenderPaths(renders));
  for (const descriptor of renderDescriptors) {
    if (descriptor.sha256 === null) warnings.push(`Render file is missing: ${descriptor.path}`);
  }
  let measureSummary = null;
  if (isRecord(engineMeasure)) {
    const receipt = await receiptDescriptor(projectDir, engineMeasure.receipt, "engineMeasure", warnings);
    measureSummary = {
      outcome: engineMeasure.outcome ?? null,
      execution: engineMeasure.execution ?? null,
      itemCount: Number.isInteger(engineMeasure.itemCount) ? engineMeasure.itemCount : null,
      pairCount: Number.isInteger(engineMeasure.pairCount) ? engineMeasure.pairCount : null,
      receipt,
    };
  } else {
    warnings.push("No engine measurement summary was available at lock creation time.");
  }
  const checkSummaries = [];
  for (const check of Array.isArray(engineChecks) ? engineChecks : []) {
    if (!isRecord(check)) continue;
    const receipt = await receiptDescriptor(projectDir, check.receipt, `engineChecks[${check.id || "?"}]`, warnings);
    checkSummaries.push({
      id: check.id ?? null,
      op: check.op ?? null,
      execution: check.execution ?? null,
      verdict: check.verdict ?? null,
      reason: typeof check.reason === "string" ? check.reason : null,
      receipt,
    });
  }
  const lock = {
    schemaVersion: LOCK_SCHEMA_VERSION,
    iteration,
    buildRunId,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    engine: {
      ...engineInfo,
      kernelVersion: precisionEngine?.kernelVersion ?? engineMeasure?.engine?.kernelVersion ?? null,
      intactAtBuild: runtimeCheck.ok,
    },
    files,
    renders: renderDescriptors,
    engineMeasure: measureSummary,
    engineChecks: checkSummaries,
    toolchain: {
      pluginVersion: PLUGIN_VERSION,
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      blenderVersion: stats?.blenderVersion ?? precisionEngine?.blenderVersion ?? null,
    },
    warnings,
  };
  const lockPath = evidenceLockPath(projectDir);
  await writeJsonFile(lockPath, lock);
  const lockSha256 = await sha256File(lockPath);
  return { ok: true, lock, lockPath, lockSha256, warnings };
}

async function verifyDescriptor(projectDir, descriptor, label, errors, stale) {
  if (!isRecord(descriptor) || typeof descriptor.path !== "string" || typeof descriptor.sha256 !== "string") {
    errors.push(`${label}: invalid evidence descriptor`);
    return;
  }
  const absolute = resolveLockedPath(projectDir, descriptor.path);
  if (!isFile(absolute)) {
    const message = `${label}: file is missing (${descriptor.path})`;
    errors.push(message);
    stale.push(message);
    return;
  }
  const actual = await sha256File(absolute);
  if (actual !== descriptor.sha256) {
    const message = `${label}: file changed since the build (${descriptor.path})`;
    errors.push(message);
    stale.push(message);
  }
}

async function verifyOptionalSlot(projectDir, absolute, label, descriptor, errors, stale, { allowNew = false } = {}) {
  if (descriptor === null || descriptor === undefined) {
    if (!allowNew && isFile(absolute)) errors.push(`${label}: file did not exist at build time but now exists`);
    return;
  }
  await verifyDescriptor(projectDir, descriptor, label, errors, stale);
}

async function verifyDescriptorList(projectDir, descriptors, label, errors, stale) {
  for (let index = 0; index < (Array.isArray(descriptors) ? descriptors.length : 0); index += 1) {
    await verifyDescriptor(projectDir, descriptors[index], `${label}[${index}]`, errors, stale);
  }
}

/** Validate the current evidence snapshot and report every stale or missing input. */
export async function verifyEvidenceLock(projectDir, options = {}) {
  const errors = [];
  const stale = [];
  const lockPath = evidenceLockPath(projectDir);
  const lock = await readJsonFile(lockPath);
  if (!isRecord(lock)) {
    return { ok: false, errors: ["Evidence lock is missing. Run blender_anything_run action=build before export."], stale, lock: null, lockSha256: null };
  }
  const lockSha256 = await sha256File(lockPath);
  if (lock.schemaVersion !== LOCK_SCHEMA_VERSION) errors.push(`Evidence lock schemaVersion is unsupported: ${lock.schemaVersion}`);
  if (!isRecord(lock.files)) errors.push("Evidence lock has no files block");
  const files = isRecord(lock.files) ? lock.files : {};
  const project = options.project ?? await loadProject(projectDir);
  if (!project) errors.push("project.json is missing; the evidence lock cannot be tied to a current build.");
  else if (project.iteration !== lock.iteration || project.latestBuild?.ok !== true || project.latestBuild?.runId !== lock.buildRunId) {
    errors.push(`Evidence lock belongs to build iteration ${lock.iteration} (${lock.buildRunId}), but the latest successful build does not match. Rebuild and reseal evidence.`);
  }
  let currentEngine = null;
  try {
    currentEngine = getEngineInfo(true);
    if (!isRecord(lock.engine)) errors.push("Evidence lock has no precision-engine provenance.");
    else if (lock.engine.treeDigest !== currentEngine.treeDigest || lock.engine.manifestSha256 !== currentEngine.manifestSha256) {
      errors.push("The vendored precision-engine runtime changed since the build. Rebuild to reseal the evidence lock.");
    }
  } catch (error) {
    errors.push(`Cannot read precision-engine provenance: ${error instanceof Error ? error.message : String(error)}`);
  }
  const runtimeCheck = verifyEngineRuntime();
  if (!runtimeCheck.ok) errors.push(...runtimeCheck.errors.map((error) => `Precision engine runtime: ${error}`));
  const paths = projectPaths(projectDir);
  await verifyOptionalSlot(projectDir, paths.planJson, "plan", files.plan, errors, stale);
  await verifyOptionalSlot(projectDir, paths.referenceJson, "reference index", files.reference, errors, stale);
  await verifyOptionalSlot(projectDir, path.join(projectDir, "references", "calibrations.json"), "calibrations", files.calibrations, errors, stale);
  await verifyOptionalSlot(projectDir, path.join(projectDir, "references", "measurements.json"), "measurements", files.measurements, errors, stale);
  await verifyDescriptorList(projectDir, files.referenceFiles, "referenceFiles", errors, stale);
  if (isRecord(files.buildScript)) await verifyDescriptor(projectDir, files.buildScript, "buildScript", errors, stale);
  else errors.push("Evidence lock has no buildScript descriptor");
  await verifyDescriptorList(projectDir, files.buildInputs, "buildInputs", errors, stale);
  if (isRecord(files.scene)) await verifyDescriptor(projectDir, files.scene, "scene", errors, stale);
  else errors.push("Evidence lock has no scene descriptor");
  if (isRecord(files.buildReport)) await verifyDescriptor(projectDir, files.buildReport, "build report", errors, stale);
  else errors.push("Evidence lock has no build report descriptor");
  const defaultRenderReport = path.join(paths.rendersDir, iterationLabel(lock.iteration), "report.json");
  await verifyOptionalSlot(projectDir, defaultRenderReport, "render report", files.renderReport, errors, stale);
  await verifyDescriptorList(projectDir, lock.renders, "renders", errors, stale);
  if (isRecord(lock.engineMeasure) && isRecord(lock.engineMeasure.receipt)) await verifyDescriptor(projectDir, lock.engineMeasure.receipt, "engineMeasure receipt", errors, stale);
  else errors.push("Evidence lock has no engineMeasure receipt");
  if (!Array.isArray(lock.engineChecks)) errors.push("Evidence lock has no engineChecks list");
  else {
    for (let index = 0; index < lock.engineChecks.length; index += 1) {
      const check = lock.engineChecks[index];
      if (!isRecord(check) || !isRecord(check.receipt)) { errors.push(`engineChecks[${index}] has no receipt`); continue; }
      await verifyDescriptor(projectDir, check.receipt, `engineChecks[${check.id || index}] receipt`, errors, stale);
    }
  }
  return { ok: errors.length === 0, errors, stale, lock, lockSha256, project, engine: currentEngine };
}

/** Standalone render may replace only renders, the render report and updatedAt in the current lock. */
export async function refreshLockAfterRender(options = {}) {
  const { projectDir, iteration, renders = [], renderReportPath = null } = options;
  const warnings = [];
  const lock = await readJsonFile(evidenceLockPath(projectDir));
  if (!isRecord(lock)) return { ok: false, skipped: true, warnings: ["No evidence lock exists for this render; nothing was refreshed."], lockSha256: null };
  if (lock.iteration !== iteration) return { ok: false, skipped: true, warnings: [`The evidence lock belongs to iteration ${lock.iteration}, not ${iteration}; render outputs were not added to the lock.`], lockSha256: null };
  if (!isRecord(lock.files)) return { ok: false, skipped: true, warnings: ["The evidence lock is malformed; render outputs were not added."], lockSha256: null };
  const paths = projectPaths(projectDir);
  const renderDescriptors = await descriptorsForPaths(projectDir, normalizeRenderPaths(renders));
  for (const descriptor of renderDescriptors) if (descriptor.sha256 === null) warnings.push(`Render file is missing: ${descriptor.path}`);
  lock.renders = renderDescriptors;
  const reportAbsolute = renderReportPath ? path.resolve(renderReportPath) : path.join(paths.rendersDir, iterationLabel(iteration), "report.json");
  lock.files.renderReport = await fileDescriptor(projectDir, reportAbsolute, { required: false });
  lock.updatedAt = nowIso();
  await writeJsonFile(evidenceLockPath(projectDir), lock);
  return { ok: true, skipped: false, lock, lockSha256: await sha256File(evidenceLockPath(projectDir)), warnings };
}
