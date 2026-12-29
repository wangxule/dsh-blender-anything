import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

test("vendored runtime matches its manifest and excludes bytecode", () => {
  const output = execFileSync(process.execPath, ["scripts/vendor_engine.mjs", "--check"], { cwd: ROOT, encoding: "utf8" });
  assert.match(output, /VENDOR OK: 186 files, sha256:[0-9a-f]{64}/);
  const manifest = JSON.parse(readFileSync(path.join(ROOT, "vendor", "VENDOR.json"), "utf8"));
  assert.equal(manifest.upstream.package, "dsh-blender-plugin");
  assert.equal(manifest.upstream.version, "3.1.0-alpha.2.1");
  assert.equal(manifest.upstream.license, "BSD-3-Clause");
  assert.equal(manifest.fileCount, 186);
  assert.deepEqual(manifest.modifications, []);
  assert.ok(existsSync(path.join(ROOT, ...manifest.upstream.licenseFile.split("/"))));
  assert.match(readFileSync(path.join(ROOT, ...manifest.upstream.licenseFile.split("/")), "utf8"), /BSD 3-Clause License/);
  assert.equal(manifest.files.some((file) => file.path.endsWith(".pyc") || file.path.includes("__pycache__")), false);
});

test("vendored runtime tree has no bytecode or addon content", () => {
  const runtime = path.join(ROOT, "vendor", "python", "dsh_blender_runtime");
  const names = readdirSync(runtime, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  assert.equal(names.some((name) => name.endsWith(".pyc") || name.endsWith(".pyo")), false);
  assert.equal(names.includes("__init__.py"), true);
});
