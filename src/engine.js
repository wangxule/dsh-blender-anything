/** Isolated access to the vendored dsh_blender_runtime engine. */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runProcess, describeProcessFailure } from "./process.js";
import { requireRuntime, scriptPath } from "./runtime.js";
import { loadProject, projectPaths, readPlan } from "./project.js";
import { isRecord, nowIso, sha256File, tailText, writeJsonFile } from "./util.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const VENDOR_MANIFEST = path.join(REPO_ROOT, "vendor", "VENDOR.json");
const VENDOR_PYTHON_ROOT = path.join(REPO_ROOT, "vendor", "python");
const VENDOR_RUNTIME_DIR = path.join(VENDOR_PYTHON_ROOT, "dsh_blender_runtime");
const ENGINE_CATALOG = path.join(REPO_ROOT, "src", "engine-catalog.json");
const MAX_INLINE_RESULT = 48000;
export const ENGINE_RUNTIME_ENV = "BLENDER_ANYTHING_ENGINE_RUNTIME";

const REQUIRED_RUNTIME_FILES = [
  "__init__.py",
  "kernel/offline_bootstrap.py",
  "kernel/kit.py",
  "generated/registry.py",
];

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sha256Bytes(value) {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function hashJson(value) {
  return sha256Bytes(Buffer.from(canonicalJson(value), "utf8"));
}

function isRuntimeDirectory(dir) {
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return false;
    return REQUIRED_RUNTIME_FILES.every((file) => existsSync(path.join(dir, ...file.split("/"))));
  } catch { return false; }
}

/** Resolve the selected Python runtime root (vendor/python or the shared env override). */
function runtimeSelection() {
  const raw = typeof process.env[ENGINE_RUNTIME_ENV] === "string" ? process.env[ENGINE_RUNTIME_ENV].trim() : "";
  if (!raw) return { mode: "vendored", root: VENDOR_PYTHON_ROOT, runtimeDir: VENDOR_RUNTIME_DIR, configured: null };
  const lexical = path.resolve(REPO_ROOT, raw);
  let resolved;
  try { resolved = realpathSync(lexical); } catch {
    throw new Error(`Shared precision runtime not found at ${raw}. Set ${ENGINE_RUNTIME_ENV} to a Python root containing dsh_blender_runtime (for example an installed dsh-blender-plugin/blender/python directory), or unset it to use the bundled runtime.`);
  }
  const direct = path.basename(resolved) === "dsh_blender_runtime" && isRuntimeDirectory(resolved) ? resolved : null;
  const nested = direct || path.join(resolved, "dsh_blender_runtime");
  if (!isRuntimeDirectory(nested)) {
    throw new Error(`Shared precision runtime not found at ${raw}. Set ${ENGINE_RUNTIME_ENV} to a Python root containing dsh_blender_runtime (for example an installed dsh-blender-plugin/blender/python directory), or unset it to use the bundled runtime.`);
  }
  return { mode: "shared", root: path.dirname(nested), runtimeDir: nested, configured: raw };
}

function collectRuntimeSourceFiles(runtimeDir) {
  const files = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`runtime contains a symbolic link: ${path.relative(runtimeDir, full)}`);
      if (entry.isDirectory()) {
        if (entry.name === "__pycache__") continue;
        visit(full);
      } else if (entry.isFile()) {
        if (/\.(?:pyc|pyo)$/i.test(entry.name)) continue;
        files.push({ full, rel: path.relative(runtimeDir, full).split(path.sep).join("/") });
      }
    }
  };
  visit(runtimeDir);
  files.sort((left, right) => compareCodePoints(left.rel, right.rel));
  return files.map((file) => ({ path: file.rel, sha256: sha256Bytes(readFileSync(file.full)) }));
}

function sourceTreeDigest(files) {
  const lines = files.map((file) => `${file.sha256}  ${file.path}\n`).join("");
  return `sha256:${sha256Bytes(Buffer.from(lines, "utf8"))}`;
}

function readKernelVersion(runtimeDir) {
  try {
    const text = readFileSync(path.join(runtimeDir, "kernel", "kit.py"), "utf8");
    const match = /^__version__\s*=\s*["']([^"']+)["']/m.exec(text);
    return match ? match[1] : null;
  } catch { return null; }
}

/** Provenance of the selected runtime (vendored by default, or a shared env override). */
export function getEngineInfo(refresh = false) {
  const selection = runtimeSelection();
  if (selection.mode === "shared") {
    let files;
    try { files = collectRuntimeSourceFiles(selection.runtimeDir); } catch (error) {
      throw new Error(`Shared precision runtime cannot be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    return {
      name: "dsh_blender_runtime",
      version: null,
      kernelVersion: readKernelVersion(selection.runtimeDir),
      license: null,
      treeDigest: sourceTreeDigest(files),
      manifestSha256: null,
      fileCount: files.length,
      runtimePath: path.resolve(selection.runtimeDir).split(path.sep).join("/"),
      sourcePackage: "shared-runtime",
      sourceRepository: null,
      source: "shared",
    };
  }
    const raw = readFileSync(VENDOR_MANIFEST);
    const manifest = JSON.parse(raw.toString("utf8"));
    if (!isRecord(manifest) || manifest.schemaVersion !== 1) throw new Error("vendor/VENDOR.json has an unsupported schemaVersion");
    if (!manifest.upstream || !manifest.treeDigest) throw new Error("vendor/VENDOR.json is incomplete");
    return {
      name: manifest.name,
      version: manifest.upstream.version,
      license: manifest.upstream.license,
      treeDigest: manifest.treeDigest,
      manifestSha256: sha256Bytes(raw),
      fileCount: manifest.fileCount,
      runtimePath: "vendor/python/dsh_blender_runtime",
      sourcePackage: manifest.upstream.package,
      sourceRepository: manifest.upstream.repository ?? null,
      source: "vendored",
    };
}

function runtimeMetadata(localInfo = null) {
  let info = null;
  try { info = getEngineInfo(); } catch { /* a receipt can still record the failure */ }
  return {
    ...(info || { name: "dsh_blender_runtime", version: null, treeDigest: null, manifestSha256: null, license: null }),
    kernelVersion: localInfo?.kernelVersion ?? null,
    moduleCount: localInfo?.moduleCount ?? null,
    blenderVersion: localInfo?.blenderVersion ?? null,
    pythonVersion: localInfo?.pythonVersion ?? null,
  };
}

function shortReason(result, fallback) {
  const value = result?.reason ?? result?.error ?? result?.why ?? result?.verdict_line ?? result?.note;
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 700);
  return fallback;
}

/** A gate rule returns null when the result has no recognizable verdict fields. */
const GATE_RULES = {
  audit_mesh(result) {
    if (!isRecord(result) || !("clean" in result || "state" in result || "verdict" in result)) return null;
    const pass = result.ok === true && result.clean === true && (result.state === "pass" || result.verdict === "pass") && (result.analysis?.incomplete_objects ?? 0) === 0;
    return { pass, reason: pass ? null : shortReason(result, "mesh audit reported defects") };
  },
  audit_clean(result) {
    if (!isRecord(result) || !("clean" in result || "state" in result || "verdict" in result)) return null;
    const pass = result.ok === true && result.clean === true && (result.state === "pass" || result.verdict === "pass");
    return { pass, reason: pass ? null : shortReason(result, "scene audit reported defects") };
  },
  audit_duplicates(result) {
    if (!isRecord(result) || !isRecord(result.count)) return null;
    const pass = result.ok === true && result.count.materials === 0 && result.count.meshes === 0;
    return { pass, reason: pass ? null : shortReason(result, "duplicate-named datablocks were found") };
  },
  audit_connectivity(result) {
    if (!isRecord(result)) return null;
    if (result.per_object === true) {
      if (typeof result.verdict !== "string") return null;
      const failed = Array.isArray(result.failed_objects) ? result.failed_objects : null;
      const degraded = Array.isArray(result.degraded_objects) ? result.degraded_objects : null;
      if (!failed || !degraded) return null;
      const pass = result.ok === true && result.verdict === "pass" && failed.length === 0 && degraded.length === 0;
      return { pass, reason: pass ? null : shortReason(result, "per-object connectivity analysis reported failed or degraded objects") };
    }
    if (!isRecord(result.gate)) return null;
    const gate = result.gate;
    const pass = result.ok === true && result.analyzed === true && gate.ok === true && (gate.state === "pass" || gate.verdict === "pass");
    return { pass, reason: pass ? null : shortReason(gate, shortReason(result, "connectivity gate did not pass")) };
  },
  audit_gate(result) {
    if (!isRecord(result) || !("state" in result || "verdict" in result)) return null;
    const pass = result.ok === true && (result.state === "pass" || result.verdict === "pass") && result.ship_ok !== false;
    return { pass, reason: pass ? null : shortReason(result, "audit gate did not pass") };
  },
  audit_overlap(result) {
    if (!isRecord(result) || typeof result.pair_count !== "number" || typeof result.analyzed !== "boolean") return null;
    const pass = result.ok === true && result.analyzed === true && result.pair_count === 0;
    return { pass, reason: pass ? null : shortReason(result, "overlapping triangle pairs were found or analysis was incomplete") };
  },
  audit_interference(result) {
    if (!isRecord(result) || typeof result.verdict !== "string" || typeof result.analyzed !== "boolean") return null;
    const pass = result.ok === true && result.analyzed === true && result.verdict === "refuted";
    const reason = pass ? null : `interference verdict is ${result.verdict}; ${shortReason(result, "no interference was not established")}`;
    return { pass, reason };
  },
  clear_check(result) {
    if (!isRecord(result) || !Array.isArray(result.pairs)) return null;
    const pass = result.ok === true && result.verdict === "pass";
    return { pass, reason: pass ? null : shortReason(result, "one or more clearance pairs failed") };
  },
  asm_scan(result) {
    if (!isRecord(result) || typeof result.verdict !== "string") return null;
    const pass = result.ok === true && result.analyzed === true && result.verdict === "pass" && result.readonly !== false;
    return { pass, reason: pass ? null : shortReason(result, `assembly scan verdict is ${result.verdict}`) };
  },
  asm_gate(result) {
    if (!isRecord(result) || typeof result.verdict !== "string") return null;
    const pass = result.ok === true && result.analyzed === true && result.verdict === "pass" && result.export_allowed === true;
    return { pass, reason: pass ? null : shortReason(result, `assembly gate verdict is ${result.verdict}`) };
  },
  visualreport(result) {
    if (!isRecord(result) || typeof result.verdict !== "string") return null;
    const pass = result.ok !== false && result.verdict === "pass";
    return { pass, reason: pass ? null : shortReason(result, `visual verdict is ${result.verdict}`) };
  },
};

let cachedEngineCatalog = null;

function validateEngineCatalog(catalog) {
  if (!isRecord(catalog) || catalog.schemaVersion !== 1) throw new Error("src/engine-catalog.json has an unsupported schemaVersion");
  if (!isRecord(catalog.families)) throw new Error("engine catalog families must be an object");
  for (const [familyName, family] of Object.entries(catalog.families)) {
    if (!isRecord(family) || !isRecord(family.ops)) throw new Error(`engine catalog family ${familyName} is invalid`);
    for (const [opName, entry] of Object.entries(family.ops)) {
      if (!isRecord(entry)) throw new Error(`engine catalog op ${familyName}.${opName} is invalid`);
      const addressParts = typeof entry.address === "string" ? entry.address.split(".") : [];
      if (addressParts.length !== 2 || !addressParts.every(Boolean)) throw new Error(`engine catalog op ${familyName}.${opName} has an invalid address`);
      if (typeof entry.op !== "string" || !entry.op) throw new Error(`engine catalog op ${familyName}.${opName} has no runtime op`);
      if (entry.mode !== "empty" && entry.mode !== "scene") throw new Error(`engine catalog op ${familyName}.${opName} has an invalid mode`);
      if (typeof entry.summary !== "string" || !entry.summary) throw new Error(`engine catalog op ${familyName}.${opName} has no summary`);
      if (typeof entry.signature !== "string") throw new Error(`engine catalog op ${familyName}.${opName} has no signature`);
      if (entry.outputs !== undefined) {
        if (!isRecord(entry.outputs)) throw new Error(`engine catalog op ${familyName}.${opName} has invalid outputs`);
        for (const [key, kind] of Object.entries(entry.outputs)) {
          if (typeof kind !== "string" || (kind !== "dir" && !/^[a-z0-9]+$/.test(kind))) throw new Error(`engine catalog op ${familyName}.${opName} has invalid output ${key}`);
        }
      }
      if (entry.verdict !== undefined && entry.verdict !== null && !GATE_RULES[entry.verdict]) throw new Error(`engine catalog op ${familyName}.${opName} has unknown verdict rule ${entry.verdict}`);
      if (entry.contract === true && typeof entry.verdict !== "string") throw new Error(`engine catalog op ${familyName}.${opName} is contract-enabled without a verdict rule`);
      if (entry.reviewContract === true && typeof entry.verdict !== "string") throw new Error(`engine catalog op ${familyName}.${opName} is review-contract enabled without a verdict rule`);
      if (entry.reviewArgs !== undefined && (!Array.isArray(entry.reviewArgs) || entry.reviewArgs.some((name) => typeof name !== "string" || !name))) throw new Error(`engine catalog op ${familyName}.${opName} has invalid reviewArgs`);
    }
  }
  if (!Array.isArray(catalog.denyArgs)) throw new Error("engine catalog denyArgs must be an array");
}

export function getEngineCatalog() {
  if (!cachedEngineCatalog) {
    const raw = readFileSync(ENGINE_CATALOG, "utf8");
    let parsed;
    try { parsed = JSON.parse(raw); } catch (error) { throw new Error(`Cannot parse src/engine-catalog.json: ${error instanceof Error ? error.message : String(error)}`); }
    validateEngineCatalog(parsed);
    cachedEngineCatalog = parsed;
  }
  return cachedEngineCatalog;
}

export function findContractEngineOperation(opName, stage = "build") {
  const catalog = getEngineCatalog();
  for (const [family, familyEntry] of Object.entries(catalog.families)) {
    const entry = familyEntry.ops[opName];
    const matches = stage === "review" ? entry?.reviewContract === true : entry?.contract === true;
    if (entry && matches) return { ...entry, family, name: opName, stage };
  }
  return null;
}

/**
 * Verify the vendored runtime files against VENDOR.json. This catches local edits
 * or extra files even when the manifest file itself is unchanged.
 */
export function verifyEngineRuntime() {
  const errors = [];
  let manifest = null;
  let selection;
  try { selection = runtimeSelection(); } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : String(error)], manifest: null };
  }
  if (selection.mode === "shared") {
    try {
      const files = collectRuntimeSourceFiles(selection.runtimeDir);
      if (files.length === 0) return { ok: false, errors: ["Shared precision runtime contains no Python source files"], manifest: null };
      return { ok: true, errors: [], manifest: null, treeDigest: sourceTreeDigest(files), shared: true, fileCount: files.length };
    } catch (error) {
      return { ok: false, errors: [`Cannot inspect shared runtime: ${error instanceof Error ? error.message : String(error)}`], manifest: null };
    }
  }
  try {
    manifest = JSON.parse(readFileSync(VENDOR_MANIFEST, "utf8"));
  } catch (error) {
    return { ok: false, errors: [`Cannot read vendor/VENDOR.json: ${error instanceof Error ? error.message : String(error)}`], manifest: null };
  }
  if (!isRecord(manifest) || manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) {
    return { ok: false, errors: ["vendor/VENDOR.json is invalid"], manifest: null };
  }
  const runtimeDir = selection.runtimeDir;
  const expected = [...manifest.files].sort((left, right) => compareCodePoints(left.path, right.path));
  const expectedByPath = new Map(expected.map((file) => [file.path, file]));
  const actual = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) actual.push(full);
    }
  };
  try {
    visit(runtimeDir);
  } catch (error) {
    return { ok: false, errors: [`Cannot inspect vendored runtime: ${error instanceof Error ? error.message : String(error)}`], manifest };
  }
  const lines = [];
  const actualSet = new Set();
  const actualHashes = new Map();
  for (const file of actual.sort()) {
    const rel = path.relative(runtimeDir, file).split(path.sep).join("/");
    actualSet.add(rel);
    const entry = expectedByPath.get(rel);
    if (!entry) { errors.push(`Unexpected file in vendored runtime: ${rel}`); continue; }
    const buffer = readFileSync(file);
    const hash = sha256Bytes(buffer);
    if (hash !== entry.sha256) errors.push(`Vendored runtime file changed: ${rel}`);
    actualHashes.set(rel, hash);
  }
  for (const file of expected) {
    if (!actualSet.has(file.path)) errors.push(`Vendored runtime file is missing: ${file.path}`);
    lines.push(`${actualHashes.get(file.path) || file.sha256}  ${file.path}\n`);
  }
  const digest = `sha256:${sha256Bytes(Buffer.from(lines.join(""), "utf8"))}`;
  if (digest !== manifest.treeDigest) errors.push("Vendored runtime tree digest no longer matches VENDOR.json");
  if (manifest.fileCount !== expected.length) errors.push("VENDOR.json fileCount does not match its file list");
  return { ok: errors.length === 0, errors, manifest, treeDigest: digest };
}

export function getEngineOperation(family, op) {
  const catalog = getEngineCatalog();
  if (!Object.hasOwn(catalog.families, family)) return null;
  const familyEntry = catalog.families[family];
  if (!isRecord(familyEntry) || !isRecord(familyEntry.ops) || !Object.hasOwn(familyEntry.ops, op)) return null;
  const entry = familyEntry.ops[op];
  return entry ? { ...entry, family, name: op } : null;
}

export function classifyEngineTask(run, task, entry) {
  const gate = typeof entry?.verdict === "string";
  if (!run?.executed) return { execution: "unavailable", verdict: gate ? "unavailable" : null, error: run?.error || "engine process did not run" };
  if (!task || task.executed !== true) return { execution: "failed", verdict: gate ? "fail" : null, error: task?.error || run?.error || "engine task did not execute" };
  const result = task.result;
  if (!isRecord(result)) return { execution: "failed", verdict: gate ? "fail" : null, error: "engine task returned no object result" };
  if (gate) {
    const rule = GATE_RULES[entry.verdict];
    const assessed = rule ? rule(result) : null;
    if (!assessed) return { execution: "failed", verdict: "fail", error: shortReason(result, "result did not include the fields required for this verdict") };
    return { execution: "completed", verdict: assessed.pass ? "pass" : "fail", error: assessed.pass ? null : assessed.reason };
  }
  if (result.ok === false || (typeof result.error === "string" && result.error && result.ok !== true)) {
    return { execution: "failed", verdict: null, error: shortReason(result, "engine operation returned ok=false") };
  }
  return { execution: "completed", verdict: null, error: null };
}

export function engineCatalogView(options = {}) {
  const catalog = getEngineCatalog();
  const wanted = typeof options.family === "string" && options.family.trim() ? options.family.trim() : null;
  if (wanted && !Object.hasOwn(catalog.families, wanted)) throw new Error(`Unknown engine family ${JSON.stringify(wanted)}. Call action=catalog to list allowed families.`);
  const entries = wanted ? [[wanted, catalog.families[wanted]]] : Object.entries(catalog.families);
  const families = {};
  let count = 0;
  for (const [familyName, family] of entries) {
    const ops = {};
    for (const [opName, entry] of Object.entries(family.ops)) {
      ops[opName] = { mode: entry.mode, contract: entry.contract === true, reviewContract: entry.reviewContract === true, verdict: entry.verdict ?? null, summary: entry.summary };
      count += 1;
    }
    families[familyName] = { description: family.description, ops };
  }
  return { ok: true, action: "catalog", summary: `Precision engine catalog: ${count} operation(s).`, engine: getEngineInfo(), families, buildOnly: catalog.buildOnly };
}

export function engineHelpView(options = {}) {
  const catalog = getEngineCatalog();
  const family = typeof options.family === "string" && options.family.trim() ? options.family.trim() : null;
  const op = typeof options.op === "string" && options.op.trim() ? options.op.trim() : null;
  if (family && !Object.hasOwn(catalog.families, family)) throw new Error(`Unknown engine family ${JSON.stringify(family)}. Call action=catalog to list allowed families.`);
  if (op) {
    let resolvedFamily = family;
    if (!resolvedFamily) {
      const matches = [];
      for (const [candidateFamily, familyEntry] of Object.entries(catalog.families)) if (isRecord(familyEntry.ops) && Object.hasOwn(familyEntry.ops, op)) matches.push(candidateFamily);
      if (matches.length === 0) throw new Error(`Unknown engine operation ${JSON.stringify(op)}. Call action=catalog to list allowed operations. Geometry generation, materials, rigs, scene edits and exports are build-only; use build.py with ba_precision.api(...) or kit.api(...).`);
      if (matches.length > 1) throw new Error(`Operation ${JSON.stringify(op)} exists in multiple families (${matches.join(", ")}); pass family explicitly.`);
      resolvedFamily = matches[0];
    }
    const resolvedFamilyEntry = Object.hasOwn(catalog.families, resolvedFamily) ? catalog.families[resolvedFamily] : null;
    const entry = resolvedFamilyEntry && isRecord(resolvedFamilyEntry.ops) && Object.hasOwn(resolvedFamilyEntry.ops, op) ? resolvedFamilyEntry.ops[op] : null;
    if (!entry) throw new Error(`Unknown engine operation ${resolvedFamily}.${op}. Call action=catalog with family=${JSON.stringify(resolvedFamily)} to list allowed operations.`);
    const usage = {
      call: "action=call with family, op and args; call requires project_dir and writes evidence/engine/call-NN-<op>.json",
      paths: "relative input paths resolve against project_dir; outputs are managed by the engine tool and returned as artifacts",
      scene: entry.mode === "scene" ? "requires project_dir with scene.blend; the scene is read-only and its hash is checked before and after this call" : "starts a fresh Blender process; no project scene is loaded",
    };
    return { ok: true, action: "help", summary: `${resolvedFamily}.${op}: ${entry.summary}`, engine: getEngineInfo(), operation: { ...entry, name: `${resolvedFamily}.${op}`, family: resolvedFamily, op, runtimeOp: entry.op }, usage };
  }
  if (family) {
    const familyEntry = Object.hasOwn(catalog.families, family) ? catalog.families[family] : null;
    if (!familyEntry) throw new Error(`Unknown engine family ${JSON.stringify(family)}. Call action=catalog to list allowed families.`);
    const count = Object.keys(familyEntry.ops).length;
    return { ok: true, action: "help", summary: `Engine family ${family}: ${count} operation(s).`, engine: getEngineInfo(), family: { name: family, description: familyEntry.description, ops: familyEntry.ops } };
  }
  const summary = Object.fromEntries(Object.entries(catalog.families).map(([name, value]) => [name, Object.keys(value.ops).length]));
  return {
    ok: true, action: "help", summary: "Precision engine usage and operation families.", engine: getEngineInfo(),
    families: summary, buildOnly: catalog.buildOnly, denyArgs: catalog.denyArgs,
    usage: {
      catalog: "action=catalog [family] lists allowed operations without starting Blender",
      help: "action=help [family] [op] returns signatures and constraints",
      call: "action=call requires family, op, args and project_dir; runs one operation in a fresh headless Blender process",
      receipts: "every call writes evidence/engine/call-NN-<op>.json plus any artifacts under the sibling call-NN-<op>/ directory",
      verdicts: "gate operations report execution=completed/failed/unavailable and verdict=pass/fail; analysis operations report execution and numbers without a quality verdict",
      scene: "scene operations load the saved scene read-only and verify its SHA-256 before and after; no operation in this catalog saves scene.blend",
      generation: "geometry and material creation, scene edits and delivery exports belong in build.py via ba_precision.api(...) or kit.api(...)",
    },
  };
}

function validateTasks(tasks) {
  if (!Array.isArray(tasks) || tasks.length === 0) throw new Error("engine tasks must be a non-empty array");
  if (tasks.length > 64) throw new Error("At most 64 engine tasks may run in one Blender process");
  const seen = new Set();
  return tasks.map((task, index) => {
    if (!isRecord(task)) throw new Error(`engine task ${index} must be an object`);
    const id = typeof task.id === "string" && task.id.trim() ? task.id.trim() : `task-${index}`;
    if (seen.has(id)) throw new Error(`duplicate engine task id: ${id}`);
    seen.add(id);
    if (typeof task.address !== "string" || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(task.address)) throw new Error(`task ${id} has an invalid module address`);
    if (typeof task.op !== "string" || !task.op) throw new Error(`task ${id} must have an op name`);
    if (task.args !== undefined && !isRecord(task.args)) throw new Error(`task ${id} args must be an object`);
    return { id, address: task.address, op: task.op, args: task.args || {} };
  });
}

function processError(proc, response, readError) {
  if (proc.spawnError) return `Could not start Blender for the precision engine: ${proc.spawnError}`;
  if (proc.timedOut) return "Precision engine process timed out";
  if (readError) return readError;
  if (!response) return describeProcessFailure(proc) || "Precision engine process produced no result file";
  if (response.executed !== true) return typeof response.error === "string" ? response.error : "Precision engine process failed before executing tasks";
  if (proc.exitCode !== 0) return describeProcessFailure(proc) || `Precision engine process exited with code ${proc.exitCode}`;
  return null;
}

/**
 * Run one batch of raw runtime tasks in a fresh headless Blender process. This
 * layer does not whitelist operations or classify quality: callers must use the
 * engine catalog and receipt writers so unknown/mutating tasks cannot leak through.
 * The saved scene is only read here; its hash is checked before and after.
 */
export async function runEngineTasks(options) {
  const { projectDir = null, scenePath = null, tasks, blenderPath, timeoutMs = 120000, signal, logPath = null } = options;
  if (typeof blenderPath !== "string" || !blenderPath) throw new Error("Blender executable path is required for the precision engine");
  const prepared = validateTasks(tasks);
  const cwd = projectDir && existsSync(projectDir) ? path.resolve(projectDir) : REPO_ROOT;
  const resolvedScene = scenePath ? path.resolve(scenePath) : null;
  if (resolvedScene && !existsSync(resolvedScene)) throw new Error(`Scene file not found for precision engine: ${resolvedScene}`);
  const workDir = await mkdtemp(path.join(os.tmpdir(), "ba-engine-"));
  const requestPath = path.join(workDir, "request.json");
  const responsePath = path.join(workDir, "response.json");
  let beforeSha256 = null;
  let afterSha256 = null;
  try {
    if (resolvedScene) beforeSha256 = await sha256File(resolvedScene);
    await writeFile(requestPath, JSON.stringify({
      schemaVersion: 1,
      projectDir: projectDir ? path.resolve(projectDir) : null,
      scenePath: resolvedScene,
      workDir,
      tasks: prepared,
    }, null, 2), "utf8");
    const args = ["-b", "--factory-startup", "--disable-autoexec"];
    if (resolvedScene) args.push(resolvedScene);
    args.push("--python-exit-code", "1", "-P", scriptPath("ba_engine.py"), "--", "--request", requestPath, "--result", responsePath);
    const started = Date.now();
    const proc = await runProcess({
      command: blenderPath,
      args,
      cwd,
      env: { BA_PROJECT_DIR: projectDir ? path.resolve(projectDir) : "", DSH_OUTDIR: workDir, PYTHONDONTWRITEBYTECODE: "1" },
      timeoutMs,
      signal,
      logPath,
    });
    if (proc.aborted) throw signal?.reason ?? new Error("Aborted");
    if (resolvedScene) {
      afterSha256 = existsSync(resolvedScene) ? await sha256File(resolvedScene) : null;
    }
    let response = null;
    let readError = null;
    try {
      response = JSON.parse(await readFile(responsePath, "utf8"));
    } catch (error) {
      readError = error?.code === "ENOENT"
        ? "Precision engine process wrote no result file"
        : `Precision engine result was not valid JSON: ${error instanceof Error ? error.message : String(error)}`;
    }
    const error = processError(proc, response, readError);
    const localEngine = isRecord(response?.engine) ? response.engine : null;
    return {
      executed: error === null,
      tasks: Array.isArray(response?.tasks) ? response.tasks : [],
      runtime: localEngine,
      engine: runtimeMetadata(localEngine),
      blender: {
        executable: blenderPath,
        version: localEngine?.blenderVersion ?? null,
        build: localEngine?.blenderBuild ?? null,
        pythonVersion: localEngine?.pythonVersion ?? null,
      },
      scene: resolvedScene ? { path: resolvedScene, beforeSha256, afterSha256, unchanged: beforeSha256 !== null && beforeSha256 === afterSha256 } : null,
      exitCode: proc.exitCode,
      spawnError: proc.spawnError || null,
      timedOut: proc.timedOut === true,
      durationMs: Date.now() - started,
      logPath,
      logTail: tailText(`${proc.stdout || ""}\n${proc.stderr || ""}`, 3500),
      error,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

function failureRun(error) {
  return {
    executed: false, tasks: [], runtime: null, engine: runtimeMetadata(null), blender: null, scene: null,
    exitCode: null, spawnError: null, timedOut: false, durationMs: 0, logPath: null, logTail: "", error,
  };
}

function relPath(projectDir, target) {
  return path.relative(projectDir, target).split(path.sep).join("/");
}

/** Run audit_measure after a build, seal its raw result in a receipt, and return a compact summary. */
export async function runBuildMeasure(options) {
  const { projectDir, scenePath, buildRunId, iteration, blenderPath, timeoutMs, signal, logPath = null } = options;
  const task = { id: "measure", address: "workflow.audit", op: "measure", args: {} };
  let partFrames = Array.isArray(options.parts) ? options.parts : null;
  if (!partFrames) {
    try {
      const plan = await readPlan(projectDir);
      if (isRecord(plan) && Array.isArray(plan.parts)) {
        partFrames = plan.parts.filter((part) => isRecord(part) && typeof part.id === "string" && part.id.trim()).map((part) => ({
          id: part.id,
          objects: Array.isArray(part.objects) && part.objects.length > 0 ? part.objects : [part.id],
          ...(Array.isArray(part.rotation_deg) ? { rotation_deg: part.rotation_deg } : {}),
        }));
      }
    } catch { /* OBB frames are optional when no readable plan exists */ }
  }
  const orientedTask = Array.isArray(partFrames) && partFrames.length > 0
    ? { id: "oriented", address: "local.metrics", op: "oriented_extents", args: { parts: partFrames } }
    : null;
  const tasks = orientedTask ? [task, orientedTask] : [task];
  let run;
  try {
    run = await runEngineTasks({ projectDir, scenePath, tasks, blenderPath, timeoutMs, signal, logPath });
  } catch (error) {
    if (signal?.aborted) throw error;
    run = failureRun(error instanceof Error ? error.message : String(error));
  }
  const taskResult = run.tasks.find((entry) => entry.id === "measure");
  let outcome = !run.executed ? "unavailable" : (taskResult?.executed === true && isRecord(taskResult.result) && taskResult.result.ok === true ? "pass" : "fail");
  let error = null;
  if (outcome !== "pass") {
    error = !run.executed ? run.error : (taskResult && taskResult.executed !== true ? (taskResult.error || "engine measure task did not execute") : (taskResult?.result?.error || "audit_measure returned ok=false"));
  }
  if (outcome === "pass" && run.scene && run.scene.unchanged === false) {
    outcome = "fail";
    error = "scene.blend changed while the precision engine was measuring it";
  }
  const result = isRecord(taskResult?.result) ? taskResult.result : null;
  const items = Array.isArray(result?.items) ? result.items : [];
  const pairs = Array.isArray(result?.pairs) ? result.pairs : [];
  const orientedTaskResult = orientedTask ? run.tasks.find((entry) => entry.id === "oriented") : null;
  const orientedRaw = isRecord(orientedTaskResult?.result) ? orientedTaskResult.result : null;
  let orientedOutcome = null;
  let orientedError = null;
  if (orientedTask) {
    orientedOutcome = !run.executed ? "unavailable" : (orientedTaskResult?.executed === true && orientedRaw && orientedRaw.ok === true ? "pass" : "fail");
    if (orientedOutcome !== "pass") {
      orientedError = !run.executed ? run.error : (orientedTaskResult && orientedTaskResult.executed !== true ? (orientedTaskResult.error || "oriented extents task did not execute") : (orientedRaw?.error || "oriented extents measurement failed"));
    } else if (run.scene && run.scene.unchanged === false) {
      orientedOutcome = "fail";
      orientedError = "scene.blend changed while the precision engine was measuring oriented extents";
    }
  }
  const summary = {
    outcome,
    receipt: null,
    itemCount: items.length,
    pairCount: pairs.length,
    names: items.map((entry) => entry?.name).filter((name) => typeof name === "string"),
    orientedOutcome,
    orientedPartCount: Array.isArray(orientedRaw?.parts) ? orientedRaw.parts.length : 0,
    orientedNames: Array.isArray(orientedRaw?.parts) ? orientedRaw.parts.map((entry) => entry?.id).filter((id) => typeof id === "string") : [],
    orientedError,
    sceneUnchanged: run.scene ? run.scene.unchanged === true : null,
    engine: run.engine,
    error: outcome === "pass" ? null : error,
    durationMs: taskResult?.durationMs ?? run.durationMs,
  };
  const receiptPath = path.join(projectPaths(projectDir).engineEvidenceDir, `iter-${String(iteration).padStart(2, "0")}-measure.json`);
  const receipt = {
    schemaVersion: 1,
    kind: "engineMeasure",
    id: "measure",
    iteration,
    buildRunId,
    createdAt: nowIso(),
    task,
    argsSha256: hashJson({ address: task.address, op: task.op, args: task.args }),
    outcome,
    executed: run.executed === true,
    scene: run.scene ? { ...run.scene, path: relPath(projectDir, scenePath) } : null,
    engine: run.engine,
    blender: run.blender,
    result,
    oriented: orientedTask ? {
      outcome: orientedOutcome,
      task: orientedTask,
      argsSha256: hashJson({ address: orientedTask.address, op: orientedTask.op, args: orientedTask.args }),
      executed: run.executed === true && orientedTaskResult?.executed === true,
      result: orientedRaw,
      error: orientedError,
      durationMs: orientedTaskResult?.durationMs ?? run.durationMs,
    } : null,
    error: summary.error,
    itemCount: summary.itemCount,
    pairCount: summary.pairCount,
    durationMs: summary.durationMs,
    trace: { error: run.error, logPath: run.logPath, logTail: run.logTail },
  };
  await writeJsonFile(receiptPath, receipt);
  summary.receipt = relPath(projectDir, receiptPath);
  const warnings = [];
  if (outcome === "unavailable") warnings.push(`Precision engine measurement did not run: ${error}.`);
  else if (outcome === "fail") warnings.push(`Precision engine measurement failed: ${error}.`);
  if (orientedTask && orientedOutcome !== "pass") warnings.push(`Oriented part-frame measurement did not complete: ${compactText(orientedError, "oriented extents failed")}.`);
  if (outcome === "pass" && run.scene && run.scene.unchanged === false) warnings.push("scene.blend changed while the precision engine was reading it.");
  return { summary, precisionEngine: run.engine, warnings, run };
}

export const ENGINE_INTERNAL = { canonicalJson, validateTasks };

/** Run validated contract.engineChecks after a build; write one receipt per check. */
export async function runBuildEngineChecks(options) {
  const { projectDir, scenePath, buildRunId, iteration, checks, blenderPath, timeoutMs, signal, logPath = null } = options;
  const rows = [];
  for (const check of Array.isArray(checks) ? checks : []) {
    const entry = findContractEngineOperation(check.op);
    rows.push({ check, entry, task: entry ? { id: check.id, address: entry.address, op: entry.op, args: check.args || {} } : null });
  }
  if (rows.length === 0) return { summaries: [], precisionEngine: null, warnings: [], run: null };
  const runnable = rows.filter((row) => row.task);
  let run;
  if (runnable.length > 0) {
    try {
      run = await runEngineTasks({ projectDir, scenePath, tasks: runnable.map((row) => row.task), blenderPath, timeoutMs, signal, logPath });
    } catch (error) {
      if (signal?.aborted) throw error;
      run = failureRun(error instanceof Error ? error.message : String(error));
    }
  } else {
    run = failureRun("No contract engine check resolved to a catalog operation");
  }
  const summaries = [];
  const warnings = [];
  const receiptDir = projectPaths(projectDir).engineEvidenceDir;
  for (const row of rows) {
    const { check, entry, task } = row;
    if (!entry || !task) {
      const reason = `contract engine check ${JSON.stringify(check.op)} is not available in the engine catalog`;
      warnings.push(reason);
      summaries.push({ id: check.id, op: check.op, execution: "failed", verdict: "fail", reason, receipt: null, durationMs: 0 });
      continue;
    }
    const taskResult = Array.isArray(run.tasks) ? run.tasks.find((item) => item.id === check.id) : null;
    let assessment = classifyEngineTask(run, taskResult, entry);
    if (assessment.execution === "completed" && run.scene && run.scene.unchanged !== true) {
      assessment = { execution: "failed", verdict: "fail", error: "scene.blend changed while the precision engine was running checks" };
    }
    const receiptPath = path.join(receiptDir, `iter-${String(iteration).padStart(2, "0")}-${check.id}.json`);
    const receiptRel = relPath(projectDir, receiptPath);
    const receipt = {
      schemaVersion: 1,
      kind: "engineCheck",
      id: check.id,
      op: check.op,
      iteration,
      buildRunId,
      createdAt: nowIso(),
      task,
      argsSha256: hashJson({ address: entry.address, op: entry.op, args: task.args }),
      executed: run.executed === true,
      execution: assessment.execution,
      verdict: assessment.verdict,
      reason: assessment.error,
      error: assessment.execution === "completed" ? null : assessment.error,
      scene: run.scene ? { path: relPath(projectDir, scenePath), beforeSha256: run.scene.beforeSha256, afterSha256: run.scene.afterSha256, unchanged: run.scene.unchanged } : null,
      engine: run.engine,
      blender: run.blender,
      result: isRecord(taskResult?.result) ? taskResult.result : null,
      durationMs: taskResult?.durationMs ?? run.durationMs,
      trace: { logPath: logPath ? relPath(projectDir, logPath) : null, error: run.error || taskResult?.error || null, logTail: assessment.execution === "completed" ? undefined : run.logTail },
    };
    await writeJsonFile(receiptPath, receipt);
    summaries.push({
      id: check.id, op: check.op, execution: assessment.execution, verdict: assessment.verdict,
      reason: assessment.error, receipt: receiptRel, durationMs: receipt.durationMs,
    });
    if (assessment.execution === "unavailable") warnings.push(`Precision engine check ${check.id} (${check.op}) did not run: ${compactText(assessment.error, "engine did not run")}.`);
    else if (assessment.execution === "failed") warnings.push(`Precision engine check ${check.id} (${check.op}) failed to execute: ${compactText(assessment.error, "engine task failed")}.`);
    else if (assessment.verdict === "fail") warnings.push(`Precision engine check ${check.id} (${check.op}) did not pass: ${compactText(assessment.error, "gate failed")}.`);
  }
  return { summaries, precisionEngine: run.engine, warnings, run };
}

/** Run contract engineChecks with stage=review against the bound comparison pairs. */
export async function runReviewEngineChecks(options) {
  const { projectDir, reviewId, checks = [], pairRefs = [], reviewMeta = {}, blenderPath, timeoutMs = 120000, signal, logPath = null } = options;
  if (!Array.isArray(checks) || checks.length === 0) return { summaries: [], warnings: [], run: null, precisionEngine: null };
  const rows = checks.map((spec) => {
    const entry = findContractEngineOperation(spec.op, "review");
    const pair = Number.isInteger(spec.pair) ? pairRefs[spec.pair - 1] : null;
    return { spec, entry, pair, task: null };
  });
  for (const row of rows) {
    const { spec, entry, pair } = row;
    if (!entry || !pair) continue;
    const artifactsDir = path.join(projectDir, "reviews", "engine", `${reviewId}-${spec.id}`);
    const args = { ...(spec.args || {}), ref: path.isAbsolute(pair.referencePath) ? pair.referencePath : path.resolve(projectDir, pair.referencePath), render: path.isAbsolute(pair.renderPath) ? pair.renderPath : path.resolve(projectDir, pair.renderPath) };
    if (entry.outputs) {
      for (const [key, kind] of Object.entries(entry.outputs)) {
        args[key] = kind === "dir" ? artifactsDir : path.join(artifactsDir, `${spec.id}-${key}.${kind}`);
      }
    }
    row.task = { id: spec.id, address: entry.address, op: entry.op, args };
  }
  const runnable = rows.filter((row) => row.task);
  let run;
  if (runnable.length > 0) {
    try {
      run = await runEngineTasks({ projectDir, scenePath: null, tasks: runnable.map((row) => row.task), blenderPath, timeoutMs, signal, logPath });
    } catch (error) {
      if (signal?.aborted) throw error;
      run = failureRun(error instanceof Error ? error.message : String(error));
    }
  } else {
    run = failureRun("No review engine check resolved to a catalog operation and a review pair");
  }
  const summaries = [];
  const warnings = [];
  const receiptDir = path.join(projectPaths(projectDir).reviewsDir, "engine");
  for (const row of rows) {
    const { spec, entry, pair, task } = row;
    const pairKey = pair ? `${pair.referenceSha256}:${pair.renderSha256}` : null;
    if (!entry || !pair || !task) {
      const reason = !entry ? `review engine check ${JSON.stringify(spec.op)} is not available` : `review engine check ${spec.id} needs pair ${spec.pair}, which is not part of the current review`;
      warnings.push(reason);
      summaries.push({ id: spec.id, op: spec.op, stage: "review", pair: spec.pair, pairKey, execution: "failed", verdict: "fail", reason, receipt: null, durationMs: 0 });
      continue;
    }
    const taskResult = Array.isArray(run.tasks) ? run.tasks.find((item) => item.id === spec.id) : null;
    const assessment = classifyEngineTask(run, taskResult, entry);
    const argsSha256 = hashJson({ address: entry.address, op: entry.op, args: spec.args || {}, pair: spec.pair, inputs: { referenceSha256: pair.referenceSha256, renderSha256: pair.renderSha256 } });
    const receiptPath = path.join(receiptDir, `${reviewId}-${spec.id}.json`);
    const receiptRel = relPath(projectDir, receiptPath);
    const artifacts = entry.outputs ? await collectArtifacts(projectDir, path.join(projectDir, "reviews", "engine", `${reviewId}-${spec.id}`)) : [];
    const receipt = {
      schemaVersion: 1,
      kind: "engineReviewCheck",
      id: spec.id,
      op: spec.op,
      stage: "review",
      reviewId,
      createdAt: nowIso(),
      task,
      argsSha256,
      inputs: { referencePath: pair.referencePath, renderPath: pair.renderPath, referenceSha256: pair.referenceSha256, renderSha256: pair.renderSha256 },
      review: {
        reviewId,
        buildIteration: reviewMeta.buildIteration ?? null,
        lockSha256: reviewMeta.lockSha256 ?? null,
        reportSha256: reviewMeta.reportSha256 ?? null,
        sheetSha256: reviewMeta.sheetSha256 ?? null,
        pairIndex: spec.pair,
        pairKey,
      },
      executed: run.executed === true && taskResult?.executed === true,
      execution: assessment.execution,
      verdict: assessment.verdict,
      reason: assessment.error,
      error: assessment.execution === "completed" ? null : assessment.error,
      engine: run.engine,
      blender: run.blender,
      result: isRecord(taskResult?.result) ? taskResult.result : null,
      artifacts,
      durationMs: taskResult?.durationMs ?? run.durationMs,
      trace: { logPath: logPath ? relPath(projectDir, logPath) : null, error: run.error || taskResult?.error || null, logTail: assessment.execution === "completed" ? undefined : run.logTail },
    };
    await mkdir(receiptDir, { recursive: true });
    await writeJsonFile(receiptPath, receipt);
    summaries.push({
      id: spec.id, op: spec.op, stage: "review", pair: spec.pair, pairKey, argsSha256,
      execution: assessment.execution, verdict: assessment.verdict, reason: assessment.error,
      receipt: { path: receiptRel, sha256: await sha256File(receiptPath) }, durationMs: receipt.durationMs,
    });
    if (assessment.execution === "unavailable") warnings.push(`Review engine check ${spec.id} (${spec.op}) did not run: ${compactText(assessment.error, "engine did not run")}.`);
    else if (assessment.execution === "failed") warnings.push(`Review engine check ${spec.id} (${spec.op}) failed to execute: ${compactText(assessment.error, "engine task failed")}.`);
    else if (assessment.verdict === "fail") warnings.push(`Review engine check ${spec.id} (${spec.op}) did not pass: ${compactText(assessment.error, "gate failed")}.`);
  }
  return { summaries, warnings, run, precisionEngine: run.engine };
}


function blockingArgKey(value, blocked) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = blockingArgKey(item, blocked);
      if (found) return found;
    }
    return null;
  }
  if (!isRecord(value)) return null;
  for (const [key, item] of Object.entries(value)) {
    if (blocked.has(key)) return key;
    const found = blockingArgKey(item, blocked);
    if (found) return found;
  }
  return null;
}

async function collectArtifacts(projectDir, artifactsDir) {
  const files = [];
  if (!existsSync(artifactsDir)) return files;
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files.push(full);
    }
  };
  await walk(artifactsDir);
  const rows = [];
  for (const file of files) {
    const info = await stat(file);
    rows.push({ path: relPath(projectDir, file), bytes: info.size, sha256: await sha256File(file) });
  }
  rows.sort((left, right) => left.path.localeCompare(right.path));
  return rows;
}

async function reserveEngineCall(projectDir, op) {
  const engineDir = projectPaths(projectDir).engineEvidenceDir;
  await mkdir(engineDir, { recursive: true });
  const entries = await readdir(engineDir, { withFileTypes: true });
  let next = 1;
  for (const entry of entries) {
    const match = /^call-([0-9]+)-/.exec(entry.name);
    if (match) next = Math.max(next, Number(match[1]) + 1);
  }
  for (let number = next; number < next + 1000; number += 1) {
    const id = `call-${String(number).padStart(2, "0")}`;
    const dir = path.join(engineDir, `${id}-${op}`);
    try {
      await mkdir(dir);
      return { id, dir, receiptPath: path.join(engineDir, `${id}-${op}.json`), engineDir };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  }
  throw new Error("Could not allocate a unique engine call directory");
}

function compactText(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

/** Run one catalog operation, write its receipt and bounded tool response. */
export async function engineCallAction(options) {
  const { projectDir: rawProjectDir, family, op, args = {}, timeoutMs = 120000, config, signal } = options;
  const catalog = getEngineCatalog();
  const familyEntry = Object.hasOwn(catalog.families, family) ? catalog.families[family] : null;
  if (!familyEntry) throw new Error(`Unknown engine family ${JSON.stringify(family)}. Call action=catalog to list allowed families. Geometry generation, materials, rigs, scene edits and exports are build-only; use build.py with ba_precision.api(...) or kit.api(...).`);
  const entry = isRecord(familyEntry.ops) && Object.hasOwn(familyEntry.ops, op) ? familyEntry.ops[op] : null;
  if (!entry) throw new Error(`Unknown engine operation ${family}.${op}. Call action=catalog family=${JSON.stringify(family)} to list allowed operations. Geometry generation, materials, rigs, scene edits and exports are build-only; use build.py with ba_precision.api(...) or kit.api(...).`);
  if (typeof rawProjectDir !== "string" || !rawProjectDir.trim()) throw new Error("project_dir is required for engine action=call; every call is tied to a project and writes a receipt under evidence/engine.");
  const projectDir = path.resolve(rawProjectDir);
  if (!existsSync(projectDir) || !statSync(projectDir).isDirectory()) throw new Error(`Project directory not found: ${projectDir}`);
  const project = await loadProject(projectDir);
  if (!project) throw new Error(`No project.json in ${projectDir}. Create a project with blender_anything_ingest first.`);
  if (!isRecord(args)) throw new Error("engine args must be a JSON object");
  const blocked = blockingArgKey(args, new Set(catalog.denyArgs));
  if (blocked) throw new Error(`The engine tool does not accept the ${JSON.stringify(blocked)} file-selection argument; it operates only on the current project scene and image files passed as ordinary inputs.`);
  const managed = new Set(["out", "out_dir", ...Object.keys(entry.outputs || {})]);
  for (const key of Object.keys(args)) {
    if (managed.has(key)) throw new Error(`The engine tool manages output paths; omit ${JSON.stringify(key)}. Requested artifacts are stored under evidence/engine and returned in the response.`);
  }
  const paths = projectPaths(projectDir);
  const scenePath = entry.mode === "scene" ? paths.sceneBlend : null;
  if (entry.mode === "scene" && !existsSync(scenePath)) throw new Error(`This operation requires an existing scene.blend in ${projectDir}. Run blender_anything_run action=build first.`);
  if (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) throw new Error("timeout_ms must be an integer between 1000 and 600000");
  const call = await reserveEngineCall(projectDir, op);
  const artifactsDir = path.join(call.dir, "artifacts");
  const logPath = path.join(call.dir, "engine.log");
  const effectiveArgs = JSON.parse(JSON.stringify(args));
  if (entry.outputs) {
    await mkdir(artifactsDir, { recursive: true });
    for (const [key, kind] of Object.entries(entry.outputs)) {
      effectiveArgs[key] = kind === "dir" ? artifactsDir : path.join(artifactsDir, `${op}-${key}.${kind}`);
    }
  }
  const task = { id: "call", address: entry.address, op: entry.op, args: effectiveArgs };
  let run;
  try {
    const runtime = await requireRuntime(config, projectDir, signal);
    run = await runEngineTasks({ projectDir, scenePath, tasks: [task], blenderPath: runtime.blender, timeoutMs, signal, logPath });
  } catch (error) {
    if (signal?.aborted) {
      await rm(call.dir, { recursive: true, force: true });
      throw error;
    }
    run = failureRun(error instanceof Error ? error.message : String(error));
  }
  const taskResult = Array.isArray(run.tasks) ? run.tasks.find((item) => item.id === "call") : null;
  let assessment = classifyEngineTask(run, taskResult, entry);
  const warnings = [];
  if (assessment.execution === "completed" && run.scene && run.scene.unchanged !== true) {
    warnings.push("scene.blend changed while the precision engine was running; this result is not reliable.");
    assessment = { execution: "failed", verdict: typeof entry.verdict === "string" ? "fail" : null, error: "scene.blend changed while the precision engine was running" };
  }
  const result = isRecord(taskResult?.result) ? taskResult.result : null;
  const artifacts = await collectArtifacts(projectDir, artifactsDir);
  const receiptPath = call.receiptPath;
  const receiptRel = relPath(projectDir, receiptPath);
  const executionError = assessment.execution === "completed" ? null : assessment.error;
  const receipt = {
    schemaVersion: 1,
    kind: "engineCall",
    id: call.id,
    family,
    op,
    iteration: Number.isInteger(project.iteration) ? project.iteration : null,
    createdAt: nowIso(),
    task,
    argsSha256: hashJson({ address: entry.address, op: entry.op, args: effectiveArgs }),
    execution: assessment.execution,
    verdict: assessment.verdict,
    reason: assessment.error,
    error: executionError,
    executed: run.executed === true,
    scene: run.scene ? { path: relPath(projectDir, scenePath), beforeSha256: run.scene.beforeSha256, afterSha256: run.scene.afterSha256, unchanged: run.scene.unchanged } : null,
    engine: run.engine,
    blender: run.blender,
    result,
    artifacts,
    durationMs: taskResult?.durationMs ?? run.durationMs,
    trace: { logPath: relPath(projectDir, logPath), error: run.error || taskResult?.error || null, logTail: assessment.execution === "completed" ? undefined : run.logTail },
    warnings,
  };
  await writeJsonFile(receiptPath, receipt);
  const serialized = JSON.stringify(result);
  const resultBytes = Buffer.byteLength(serialized ?? "null", "utf8");
  const inlineResult = resultBytes <= MAX_INLINE_RESULT;
  let summary;
  if (assessment.execution === "unavailable") summary = `${family}.${op} unavailable: ${compactText(assessment.error, "engine did not run")}`;
  else if (assessment.execution === "failed") summary = `${family}.${op} failed: ${compactText(assessment.error, "engine operation failed")}`;
  else if (assessment.verdict === "pass") summary = `${family}.${op} completed; verdict pass.`;
  else if (assessment.verdict === "fail") summary = `${family}.${op} completed; verdict fail: ${compactText(assessment.error, "gate did not pass")}`;
  else summary = `${family}.${op} completed.`;
  const nextSteps = [];
  if (assessment.execution === "unavailable") nextSteps.push("Check blender_anything_run action=doctor and the engine log, then retry.");
  else if (assessment.execution === "failed") nextSteps.push("Fix the reported engine error or arguments, then call this action again.");
  else if (assessment.verdict === "fail") nextSteps.push("Do not treat this gate as passed; fix the reported issue and run the gate again.");
  else if (!inlineResult) nextSteps.push(`Read the full result in ${receiptRel}.`);
  const response = {
    ok: assessment.execution === "completed",
    action: "call",
    projectDir,
    callId: call.id,
    family,
    op,
    execution: assessment.execution,
    verdict: assessment.verdict,
    summary,
    receipt: receiptRel,
    artifacts,
    engine: run.engine,
    sceneUnchanged: run.scene ? run.scene.unchanged === true : null,
    durationMs: receipt.durationMs,
    warnings,
    nextSteps,
  };
  if (executionError) response.error = executionError;
  if (assessment.verdict === "fail") response.reason = assessment.error;
  response.resultBytes = resultBytes;
  if (inlineResult) response.result = result;
  else {
    response.resultOmitted = true;
    response.resultFile = receiptRel;
    response.resultKeys = isRecord(result) ? Object.keys(result).slice(0, 80) : [];
  }
  return response;
}
