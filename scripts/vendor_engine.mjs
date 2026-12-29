#!/usr/bin/env node
/** Sync or verify the BSD-3-Clause dsh_blender_runtime vendored under vendor/. */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const VENDOR_ROOT = path.join(REPO_ROOT, "vendor");
const DEST_RUNTIME = path.join(VENDOR_ROOT, "python", "dsh_blender_runtime");
const LICENSE_DIR = path.join(VENDOR_ROOT, "licenses");
const MANIFEST_PATH = path.join(VENDOR_ROOT, "VENDOR.json");
const LICENSE_REL = "vendor/licenses/dsh-blender-plugin.LICENSE";
const EXCLUDED_DIRS = new Set(["__pycache__"]);
const EXCLUDED_EXTENSIONS = new Set([".pyc", ".pyo"]);
const SOURCE_SUBPATH = "blender/python/dsh_blender_runtime";

function fail(message) {
  throw new Error(message);
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function parseArgs(argv) {
  let source = null;
  let check = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") check = true;
    else if (arg === "--source") {
      if (!argv[i + 1]) fail("--source requires a path to the installed dsh-blender-plugin package");
      source = path.resolve(argv[++i]);
    } else if (arg === "--help" || arg === "-h") {
      process.stdout.write("Usage: node scripts/vendor_engine.mjs --source <dsh-blender-plugin-dir> [--check]\n");
      process.exit(0);
    } else fail(`Unknown argument: ${arg}`);
  }
  return { source, check };
}

function assertInside(parent, child, label) {
  const rel = path.relative(parent, child);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) fail(`${label} escaped its allowed directory: ${child}`);
}

function listRuntimeFiles(root) {
  if (!existsSync(root) || !statSync(root).isDirectory()) fail(`Runtime directory not found: ${root}`);
  const files = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) fail(`Refusing to vendor symlink: ${full}`);
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(entry.name)) visit(full);
        continue;
      }
      if (!entry.isFile()) fail(`Unexpected filesystem entry in runtime: ${full}`);
      if (EXCLUDED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
      const rel = toPosix(path.relative(root, full));
      const buffer = readFileSync(full);
      files.push({ path: rel, bytes: buffer.length, sha256: sha256(buffer), sourceFile: full });
    }
  };
  visit(root);
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return files;
}

function treeDigest(files) {
  const canonical = files.map((file) => `${file.sha256}  ${file.path}\n`).join("");
  return `sha256:${sha256(Buffer.from(canonical, "utf8"))}`;
}

function findBytecode(root) {
  const found = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "__pycache__") {
          found.push(...readdirSync(full, { recursive: true }).map((name) => toPosix(path.join(path.relative(root, full), String(name)))));
        } else visit(full);
      } else if (EXCLUDED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        found.push(toPosix(path.relative(root, full)));
      }
    }
  };
  visit(root);
  return found;
}

function publicFiles(files) {
  return files.map(({ path: rel, bytes, sha256: hash }) => ({ path: rel, bytes, sha256: hash }));
}

function readJson(file, label) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch (error) {
    fail(`${label} is not valid JSON: ${error.message}`);
  }
}

function readUpstream(sourceRoot) {
  const packageFile = path.join(sourceRoot, "package.json");
  const runtimeDir = path.join(sourceRoot, ...SOURCE_SUBPATH.split("/"));
  const licenseFile = path.join(sourceRoot, "blender", "LICENSE");
  if (!existsSync(packageFile)) fail(`Not a dsh-blender-plugin package root (package.json missing): ${sourceRoot}`);
  const pkg = readJson(packageFile, "upstream package.json");
  if (pkg.name !== "dsh-blender-plugin") fail(`Expected upstream package dsh-blender-plugin, got ${pkg.name}`);
  if (pkg.license !== "BSD-3-Clause") fail(`Unexpected upstream license: ${pkg.license}`);
  if (!existsSync(runtimeDir)) fail(`Runtime not found: ${runtimeDir}`);
  let licenseFileUsed = licenseFile;
  if (!existsSync(licenseFileUsed)) licenseFileUsed = path.join(sourceRoot, "LICENSE");
  if (!existsSync(licenseFileUsed)) fail("Upstream BSD-3-Clause license file not found");
  return { pkg, runtimeDir, licenseFile: licenseFileUsed, licenseBuffer: readFileSync(licenseFileUsed) };
}

function sync(sourceRoot) {
  const upstream = readUpstream(sourceRoot);
  const files = listRuntimeFiles(upstream.runtimeDir);
  if (files.length === 0) fail("Upstream runtime contains no vendorable files");
  assertInside(VENDOR_ROOT, DEST_RUNTIME, "vendor destination");
  rmSync(DEST_RUNTIME, { recursive: true, force: true });
  mkdirSync(DEST_RUNTIME, { recursive: true });
  for (const file of files) {
    const target = path.join(DEST_RUNTIME, ...file.path.split("/"));
    assertInside(DEST_RUNTIME, target, "vendored file");
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(file.sourceFile, target);
  }
  mkdirSync(LICENSE_DIR, { recursive: true });
  const licenseTarget = path.join(REPO_ROOT, ...LICENSE_REL.split("/"));
  writeFileSync(licenseTarget, upstream.licenseBuffer);
  const manifest = {
    schemaVersion: 1,
    name: "dsh_blender_runtime",
    generator: "scripts/vendor_engine.mjs",
    upstream: {
      package: upstream.pkg.name,
      version: upstream.pkg.version,
      repository: upstream.pkg.repository?.url || null,
      subpath: SOURCE_SUBPATH,
      license: upstream.pkg.license,
      licenseFile: LICENSE_REL,
    },
    destination: "vendor/python/dsh_blender_runtime",
    treeDigest: treeDigest(files),
    fileCount: files.length,
    files: publicFiles(files),
    excluded: ["**/__pycache__/**", "**/*.pyc", "**/*.pyo"],
    modifications: [],
    syncedAt: new Date().toISOString().slice(0, 10),
  };
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  process.stdout.write(`Vendored ${files.length} runtime files from ${upstream.pkg.name} ${upstream.pkg.version}\n`);
  process.stdout.write(`Tree digest ${manifest.treeDigest}\n`);
}

function verify({ source = null }) {
  if (!existsSync(MANIFEST_PATH)) fail("vendor/VENDOR.json is missing; run the sync first");
  const manifest = readJson(MANIFEST_PATH, "vendor/VENDOR.json");
  if (manifest.schemaVersion !== 1) fail(`Unsupported VENDOR.json schemaVersion: ${manifest.schemaVersion}`);
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) fail("VENDOR.json has no file list");
  if (!existsSync(DEST_RUNTIME)) fail("Vendored runtime directory is missing");
  const bytecode = findBytecode(DEST_RUNTIME);
  if (bytecode.length > 0) fail(`Vendored runtime contains generated bytecode: ${bytecode.slice(0, 8).join(", ")}`);
  const current = listRuntimeFiles(DEST_RUNTIME);
  const expected = manifest.files.map(({ path: rel, bytes, sha256: hash }) => ({ path: rel, bytes, sha256: hash }));
  const actual = publicFiles(current);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    const actualMap = new Map(actual.map((f) => [f.path, f.sha256]));
    const expectedMap = new Map(expected.map((f) => [f.path, f.sha256]));
    const missing = [...expectedMap.keys()].filter((key) => !actualMap.has(key));
    const extra = [...actualMap.keys()].filter((key) => !expectedMap.has(key));
    const changed = [...expectedMap.keys()].filter((key) => actualMap.has(key) && actualMap.get(key) !== expectedMap.get(key));
    fail(`Vendored runtime does not match VENDOR.json (missing=${missing.join(",") || "none"}; extra=${extra.join(",") || "none"}; changed=${changed.join(",") || "none"})`);
  }
  const digest = treeDigest(expected);
  if (manifest.treeDigest !== digest) fail("VENDOR.json treeDigest does not match its file list");
  const licensePath = path.join(REPO_ROOT, ...LICENSE_REL.split("/"));
  if (!existsSync(licensePath)) fail("Vendored license file is missing");
  if (manifest.fileCount !== expected.length) fail("VENDOR.json fileCount does not match its file list");
  if (source) {
    const upstream = readUpstream(source);
    const sourceFiles = publicFiles(listRuntimeFiles(upstream.runtimeDir));
    if (JSON.stringify(sourceFiles) !== JSON.stringify(expected)) fail("Vendored runtime differs from the provided upstream source");
    if (sha256(upstream.licenseBuffer) !== sha256(readFileSync(licensePath))) fail("Vendored license differs from the provided upstream license");
    if (upstream.pkg.version !== manifest.upstream.version) fail("VENDOR.json version differs from the provided upstream package");
  }
  process.stdout.write(`VENDOR OK: ${expected.length} files, ${manifest.treeDigest}\n`);
}

try {
  const args = parseArgs(process.argv.slice(2));
  if (args.check) verify({ source: args.source });
  else {
    if (!args.source) fail("--source <dsh-blender-plugin-dir> is required for a sync");
    sync(args.source);
  }
} catch (error) {
  process.stderr.write(`vendor_engine: ${error.message}\n`);
  process.exitCode = 1;
}
