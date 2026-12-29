# Verification record — 0.1.0 / 0.2.0 / 0.2.1 / 0.3.0 / 0.3.1 / 0.3.2 / 0.3.3 / 0.4.0 / 0.5.0 / 0.6.0 / 0.7.0 / 0.7.1 / 0.8.0 / 1.0.0 (2026-12-29)

Date: 2026-12-18 (Asia/Shanghai). This is the record of what was actually run and observed on the development machine before the first public release. It is not a promise that every environment behaves the same; reproduce with the commands in [testing.md](testing.md).

## 1.0.0 review-fixes addendum — post-review verification (2026-12-29)

Date: 2026-12-29 (Asia/Shanghai), Windows 11. Environment: Node **24.15.0**, Python **3.12.10**, Blender **5.3.1** at `D:\tool\Blender 5.3\blender.exe`; ffmpeg/ffprobe not on PATH (OpenCV fallback); `SCULTA_PATH` unset. This addendum records the **final** 1.0.0 working tree after the code-review fixes (engine/contract/runtime/camera/plan/review/handoff hardening). The earlier 1.0.0 addendum below is kept as the **pre-review snapshot** and annotated there; where its counts, digests, script count or shared-runtime licence differ, this addendum is authoritative. No version bump, npm publication, tag, git commit or external catalog update was made; the version remains 1.0.0 and the latest public release remains 0.7.1.

### Commands observed

| Command | Result observed |
| --- | --- |
| `npm run test:js` | **227 tests / 41 files — 225 pass, 2 skipped (optional live Sculta, no `SCULTA_PATH`), 0 fail**. New files: `tests/js/benchmark-camera-gate.test.mjs` (3 tests), `tests/js/doctor-runtime.test.mjs` (1); regressions added in `runtime-shared` (relative paths, in-place recompute, `license:null`, invalid paths), `journal`, `acceptance`, `handoff`, `plan`, `precision-obb` (invalid rotation), `precision-contract`, `precision-tools`, `qa-depth` and `tools`. |
| `BLENDER_PATH='D:\tool\Blender 5.3\blender.exe' npm run test:py` | **132 tests in 99.005 s — OK (skipped=16)**, including **24 camera-pose tests** in `tests/python/test_camera_pose.py` and **3 local-metrics tests** in `tests/python/test_local_metrics.py`; the real-Blender helper tests executed against 5.3.1. The 16 skips remain ffmpeg/ffprobe-only. |
| `BLENDER_PATH='D:\tool\Blender 5.3\blender.exe' npm run test:e2e:precision` | **`PRECISION_E2E_PASS`** after the review fixes (all seven explicit checks + implicit `evidenceCurrent`, build-stage `audit_mesh`, review-stage `visualreport_report`, handoff snapshot, strict-export/no-overwrite, tampered input and tampered review-receipt blocking). |
| `BLENDER_PATH='D:\tool\Blender 5.3\blender.exe' npm run test:e2e` | **`E2E PASS`** after the review fixes (desk-lamp flow unchanged: ingest → plan → build → compare → export, EEVEE/lookdev/presets/build lock/refcam/recipe/QA/palette/critic/grader). |
| `npm run benchmark` | **`BENCHMARK_PASS`** after the review fixes. Planar camera gate **pass**; step timings populated (`steps[]` 13 entries, `durationTotalMs` 7846 in this run); **`checks.cameraOk:true`**. Known-truth values unchanged: world AABB errors x=+43.923, y=+43.923, z=0 mm; part-frame OBB errors 0/0/0 mm; homography RMS `9.568173158301911e-14` px; camera-position error `2.0498542813631327e-15` m; rotation max absolute error `2.9525623527184415e-15`. |
| `npm run validate` | **128 passed, 0 failed** after the final documentation edits. |
| `node scripts/vendor_engine.mjs --check` | **`VENDOR OK: 186 files, sha256:b1f1023d47fdd4ec55d216e38e2d476c4f90f3e1b8a88180ea2f85e20fc2de26`**. `vendor/VENDOR.json` SHA-256: `ee44f4c119ccd612dff654894f65a605b677aa0560eb8df98c41632fb0168d55`. |
| `git diff --check` | Clean (no whitespace errors reported). |
| Bytecode | No `.pyc`/`__pycache__` under `vendor/`, `skills/` or `scripts/` at the time of this check. `npm pack --dry-run` was not repeated in the review-fix pass (the earlier pack included vendor/skills with no bytecode; `scripts/` is a package directory and now also contains `benchmark_camera_gate.mjs`). |

### Review-fix findings observed

- **Benchmark camera gate:** `scripts/benchmark_camera_gate.mjs` exports public `CAMERA_THRESHOLDS` (`maxHomographyRmsPx: 0.01`, `maxCameraPositionErrorM: 0.001`, `maxCameraRotationMaxAbsError: 0.001`) and `evaluateCameraGate`. The benchmark report (`.tmp/benchmark/known-truth-yawed-cube.json`) now contains `camera.thresholds`, `camera.gateFailures: []`, `camera.gateOk: true` and `checks.cameraOk: true`; the Markdown summary prints the gate line and `total recorded step time: 7846 ms`. A gate failure throws `planar camera accuracy gate failed: ...` and exits non-zero (covered by `benchmark-camera-gate.test.mjs`). The review-stage `visualreport_report` thresholds stay deliberately permissive (`iou_pass=0.01`, `iou_fail=0.001`, `max_missing_frac=0.99`, `max_extra_frac=0.99`); the benchmark does not assert visual quality.
- **Vendor normalization:** `vendor/VENDOR.json` is ordered by Unicode code point; the vendored digest is now `sha256:b1f1023d…` (the pre-review `e49604308…` value and the old manifest SHA came from the previous ordering and are historical). The benchmark JSON `environment.precisionEngine` shows the new `treeDigest` and `manifestSha256: ee44f4c1…`; `vendor_engine.mjs --check` agrees.
- **Doctor:** the bundled-script list now covers seven scripts (`ba_media.py`, `ba_blender.py`, `ba_compare.py`, `ba_engine.py`, `ba_precision.py`, `ba_local_metrics.py`, `ba_camera.py`), shared-runtime failures are labelled, and summaries list both environment and engine failures (`doctor-runtime.test.mjs`). The live DSH doctor call below was recorded **before** the review fixes and showed five script checks; it was not repeated after the fixes.
- **Shared runtime:** shared provenance now records `license:null`; relative `BLENDER_ANYTHING_ENGINE_RUNTIME` values resolve against the repository root (JS and both Python entry points; new `runtime-shared` test); provenance is recomputed when files change in place (new test). The earlier full shared-runtime precision E2E (`vendor/python`) passed before the review fixes; it was **not** repeated in the final review-fix pass, so final shared coverage is unit-level (selection, relative path, `license:null`, in-place recompute, invalid paths, doctor labels), not a fresh full E2E claim.
- **Engine/contract:** `denyArgs` is `["file","file_a","file_b","manifest"]`, and build/review contract checks reject denylisted keys recursively (tests in `precision-regressions`/`precision-review-checks`); the build contract still has ten read-only gate ops and the review stage only `visualreport_report`. `requiredReferences`/`minComparePairs` are enforced by `review`, `critic` and review-stage checks; declaring them without an enforcing check emits a warning (unit-tested). `evaluateLedger` now requires the latest ledger iteration to equal the current build iteration (unit-tested). `notHeld` now describes part-frame OBB limits, unrotated/legacy world AABBs, single-view `Z=0` planar pose without distortion/SfM, and build+review-stage engine scope.
- **Plan/status/acceptance:** `buildInputs` and `reconstruction.files` reject drive-prefixed (`C:foo`), absolute/UNC/leading-backslash and `..` paths (`plan.test.mjs`); `imageOverview` is recorded both as an alias and as its derived path in `pairRefs[].referenceIds`; gallery compares are ignored by `reviewAfterBuild`, a review from another build iteration is stale, and `buildMatchesScript` uses the actual script name (`acceptance.test.mjs`); status `artifacts.buildScript` and warnings follow custom scripts; advisory contracts keep `contract.ok=false` while the `contract` checklist item is `ok:true` (`not met (advisory; export not blocked)`), `readyForExport` may be true and the summary says `plan contract not met (advisory)` (`precision-tools`/`review` tests).
- **OBB/planar/tooling:** local metrics preserves raw part ids/object names (blank rejected; invalid object lists fall back to `[part.id]`) and requires three finite rotation numbers (3 new Python tests; invalid-rotation JS regression); `suggestedPlanCamera` omits `focal_length_mm`/`sensor_width_mm` when only `focal_px` is supplied and the `ba_camera.py` note explains the conversion; `refcam` without `plan.camera` is rejected before Blender starts; `build.timeout_ms` is validated as an integer 1000–3600000; engine `call` prints a 6000-character Result preview, top-level `help` renders usage/family counts/`denyArgs`/`buildOnly`, and a failed call in a directory without `project.json` no longer creates one (`tools`/`qa-depth` tests).
- **Handoff:** artifacts now include the real build script with bytes/SHA-256, and owner names like `__proto__`/`constructor` are preserved as own JSON keys (`handoff.test.mjs`).

### Scope and limits of this verification

- **Verified final:** the four updated suites (Node 227/41, Python 132, precision E2E, main E2E), benchmark gate and timings, vendor manifest/digest normalization, package validation, diff/bytecode checks. Shared-runtime and live-DSH full flows were not re-run after the review fixes; see their notes above.
- **Still not verified / out of scope:** live DSH reload after the review fixes; a fresh full shared-runtime E2E after the review fixes; external catalog submission; multi-view SfM, real lens-distortion calibration, depth reconstruction; a real-photo camera benchmark; a controlled cross-Blender-version or two-plugin benchmark. The benchmark camera gate is calibrated against the synthetic known-truth fixture only, and its review-stage visual thresholds are deliberately permissive.
- **History:** the initial 1.0.0 addendum and the 0.8.0/earlier addenda below are retained with pre-review values; they are superseded by this addendum for current state. No git commit, tag, npm publication or external catalog update was made.


## 1.0.0 addendum (initial snapshot, pre-review) — OBB, review-stage gates, handoff, shared runtime, planar pose and benchmark (2026-12-29)

> **Historical pre-review snapshot.** Recorded before the code-review fixes and superseded by the **1.0.0 review-fixes addendum** above. The 205/203 Node and 129 Python counts, `e496…` vendor digest, five-script doctor, shared `license:"BSD-3-Clause"`, the shared-runtime E2E rerun and the "at least" ledger wording describe the initial 1.0.0 working tree only; current values are in the addendum above (227/225/2, 132, `b1f102…`, seven scripts, `license:null`, etc.).

Date: 2026-12-29 (Asia/Shanghai), Windows 11. Environment observed in this run: Node **24.15.0**, Python **3.12.10**, Blender **5.3.1** at `D:\tool\Blender 5.3\blender.exe`; ffmpeg/ffprobe not on PATH (OpenCV fallback); `SCULTA_PATH` unset. The commands below ran directly against the final `1.0.0` working tree at `D:\project\opensource\dsh-blender-anything` through the Node tool harness and real Blender/Python; the shared-runtime run used `vendor/python` as `BLENDER_ANYTHING_ENGINE_RUNTIME`. The current DSH profile was reloaded and the live session was checked for skill discovery, `engine action=catalog` and `run action=doctor` (see below). **This addendum records only what was observed in this run.** No npm publication, tag/tarball, git commit or external catalog update was made. The 0.8.0 addenda below are retained unchanged as history: statements there such as "world-axis AABB only" or "v0.9/v1.0 are plans" describe 0.8.0, not 1.0.0.

### Commands observed

| Command | Result observed |
| --- | --- |
| `npm run test:js` | **205 tests / 39 files — 203 pass, 2 skipped (optional live Sculta, no `SCULTA_PATH`), 0 fail**. Includes the new/expanded suites for OBB (5 tests, including legacy-receipt fallback), review-stage checks (3), handoff (2), shared runtime (3), camera-adjacent catalog/contract coverage and skill pack/craft/rank/isolation. |
| `BLENDER_PATH='D:\tool\Blender 5.3\blender.exe' npm run test:py` | **129 tests — OK (skipped=16)**, including **24 camera-pose tests** in `tests/python/test_camera_pose.py`; the real-Blender helper tests executed against 5.3.1. |
| `BLENDER_PATH='D:\tool\Blender 5.3\blender.exe' npm run test:e2e:precision` | **`PRECISION_E2E_PASS`** on the final tree, including the review-stage visualreport gate, handoff snapshot, tampered review-receipt block and strict-export/no-overwrite checks (details below). |
| `BLENDER_ANYTHING_ENGINE_RUNTIME=<repo>/vendor/python BLENDER_PATH=... npm run test:e2e:precision` | **`PRECISION_E2E_PASS`** — the same suite with the shared-runtime selection active. |
| `BLENDER_PATH='D:\tool\Blender 5.3\blender.exe' npm run test:e2e` | **`E2E PASS`** on the final tree (desk-lamp ingest → plan → build → compare → export, EEVEE, lookdev, presets, ledger, build lock, refcam, recipe, clay/wire, palette, blind critic and grader); no regression from 0.8.0. |
| `npm run benchmark` | **`BENCHMARK_PASS`** on the final tree; wrote `.tmp/benchmark/known-truth-yawed-cube.json` and `.md`. Values below. |
| `npm run validate` | **128 passed, 0 failed** after the final documentation edits. |
| `node scripts/vendor_engine.mjs --check` | **`VENDOR OK: 186 files, sha256:e49604308baf0e437b32f25458578d5a4ff063d147f3f876cc9c1599fdf05a2d`**. |
| `git diff --check` | Clean (no whitespace errors reported). |
| Bytecode / pack hygiene | No `.pyc`/`__pycache__` under `vendor/`, `skills/` or `scripts/`; `npm pack --dry-run` lists `vendor/` and the skills and contains no bytecode. |

### OBB and the legacy-receipt fallback

- `plan.contract.builtDimensionsMode` accepts `auto` (default), `oriented` and `world`. `build` runs `audit_measure` and `local.metrics.oriented_extents` in the same headless Blender process; the single `iter-NN-measure.json` receipt keeps the world AABB `result` and adds `oriented`.
- On the known 120 mm cube yawed 30° about Z, the world AABB read 163.923 mm on x/y while the declared part-frame OBB read 120/120/120 mm (errors +43.923/+43.923/0 mm and 0/0/0 mm respectively); the strict contract passed with `builtDimensionsMode:"auto"` (benchmark, below).
- Unit coverage includes rotated and unrotated parts, explicit `oriented` vs `world`, missing/failed/mismatched/incomplete receipts, and contract mode validation.
- **Legacy v0.8 receipts:** an engine-measure receipt with no `oriented` slot falls back to the world AABB for a required rotated part in `auto` mode with an explicit rebuild/reseal warning; explicit `oriented` still fails. This hardening and its test landed after the first full 1.0.0 test run, raising the final Node total from 204 to **205 tests**.
- Limits observed/documented: the box is axis-aligned in the declared part frame, not a minimum-volume OBB, and depends on `rotation_deg` matching the real part frame.

### Review-stage contract checks and tamper detection

- The precision E2E declares `{id:"mesh", op:"audit_mesh", ...}` (build stage) and `{id:"visual", op:"visualreport_report", stage:"review", pair:1, args:{label:"front", iou_pass:0.01, iou_fail:0.001, max_missing_frac:0.99, max_extra_frac:0.99, save_images:true}}`. `compare` returned one review check with `stage="review"`, `pair=1`, `execution="completed"`, `verdict="pass"`, a receipt under `reviews/engine/`, and `reviewBinding.reviewEngineChecks` containing it.
- The contract `engine` check validated both the build receipt from the lock and the review receipt against the current review binding; `status.contract` passed with both.
- After a successful export, appending a byte to the review receipt made `status.contract.checks[engine].ok=false` and the next strict export return `CONTRACT_NOT_MET`; the existing `deliverables/manifest.json` SHA-256 was unchanged. Restoring the receipt made the contract pass and `state.readyForExport` true again.
- Unit tests cover the review-stage schema (pair required/1–6, only `visualreport_report`, whitelisted args, rejected path/file keys) and the unchanged build-stage check shape.

### Team handoff observed in E2E

- In the precision E2E, after the blind critic + clean ledger round and before strict export, `review action=handoff` returned `ok:true` and `handoff-01`. Both `reviews/handoffs/handoff-01.json` and `handoff-01.md` existed; the snapshot had `kind="handoff"`, `contract.ok=true`, a non-empty evidence-lock SHA-256, one review engine check, zero open defects, and an artifact entry with role `evidenceLock` and `exists=true`.
- Unit tests cover snapshot numbering, owner-grouped open defects (including unowned), hashed artifacts, no mutation of evidence files, the 10-action review schema and the appended `handoff` timeline event.

### Shared runtime

- With `BLENDER_ANYTHING_ENGINE_RUNTIME=<repo>/vendor/python`, the full precision E2E printed `PRECISION_E2E_PASS`: build, engine measure/checks, review-stage check and lock all ran against the shared selection.
- Unit tests (3) confirm that shared provenance matches the vendored digest/file count (source `treeDigest` = `sha256:e496…`, `fileCount` 186, `manifestSha256:null`, `sourcePackage:"shared-runtime"`, `source:"shared"`, kernel version present), that the package directory itself is accepted as the env value, and that an invalid path fails with a direct remedy while the default remains vendored.
- The lock seals the selected runtime's `treeDigest`/`manifestSha256`; verification compares them with the current selection, so changing the selected tree makes `evidenceCurrent` fail (same digest comparison used for the vendored tree). The shared E2E run did **not** separately mutate the shared tree to observe that failure; that is a mechanism/unit-level statement, not an E2E observation.
- `doctor`'s required `precisionEngine` check validates the current selection and reports `shared` or `vendored` in its detail. The live doctor call below observed the default vendored selection; the shared selection was exercised in the shared precision E2E run and in unit tests (the doctor detail path formats `shared`/`vendored` from `getEngineInfo.source`).

### Planar pose and benchmark observed

- `tests/python/test_camera_pose.py` passed **24 tests** covering clean/noisy round trips, intrinsics variants, 4-point and off-axis/rolled cameras, front/back positive-depth ambiguity, refinement/DLT retention, homography-only/partial intrinsics, non-planar/too-few/collinear/coincident rejection, ill-conditioned cases, invalid args, units, strict JSON and dispatch.
- Benchmark synthetic camera (6 coplanar points; `focal_px=400`; principal point `(320,240)`; image `640x480`; true position `[0,0,0.5]`; `R=diag(1,-1,-1)`): `homographyRmsPx = 9.568173158301911e-14` (≈9.57e-14 px), camera position error `2.0498542813631327e-15` m (≈2.05e-15 m), rotation max absolute error `2.9525623527184415e-15` (≈2.95e-15). `suggestedPlanCamera` was present with `confidence:"estimated"`, `source:"planar_pose"`, and the scene/plan were not written by the op.
- Benchmark geometry (real five-tool flow): world AABB mm `[163.923, 163.923, 120]` with errors `[+43.923, +43.923, 0]`; declared part-frame OBB mm `[120, 120, 120]` with errors `[0, 0, 0]`; build-stage `audit_mesh` completed/pass; review-stage `visualreport_report` completed/pass; critic health `healthy` with 1 hidden control; strict contract export passed and the manifest recorded `contract.ok=true`.
- The benchmark applies no hidden thresholds and no visual-quality score; it is a known-truth plumbing/accuracy check.

### Live DSH profile reload (2026-12-29)

- The current DSH profile was reloaded for `include:dsh-blender-anything`. The live skill catalog showed `blender-anything`, `blender-precision` and `blender-craft`; the disabled `blender-production` was not listed by default and is loaded when `BLENDER_ANYTHING_SKILL_PACK=full` is set.
- Live `blender_anything_engine {action:"catalog"}` succeeded with **39 operations** across six families; `reference` has 10 operations including `planar_pose`.
- Live `blender_anything_run {action:"doctor"}` succeeded with required `precisionEngine=ok` and five bundled-script checks (`ba_media.py`, `ba_blender.py`, `ba_compare.py`, `ba_engine.py`, `ba_precision.py`).
- Scope: the live evidence covers reload/skill discovery, engine catalog and doctor. A full live `plan`/`build`/`compare`/`export` chain was **not** run; those flows are evidenced by the five-tool harness plus real Blender/Python E2E. No external catalog or third-party integration verification was performed.

### Scope and limits of this verification

- **What is verified:** final Node/Python totals; all five tool definitions; all seven explicit contract checks plus implicit `evidenceCurrent`; OBB auto/oriented/world behavior and legacy-receipt fallback; review-stage gate execution, binding, strict block, tamper detection and no-overwrite; handoff snapshot generation and evidence immutability; shared-runtime selection and full precision E2E rerun; planar-pose unit suite and benchmark accuracy; known-truth OBB benchmark; package validation, vendor integrity and pack hygiene; live DSH reload, 39-op catalog and doctor.
- **What is not verified / known limits:** no 0.9.0 release exists (v0.9 features shipped in 1.0.0); no npm publish, tag, commit or external catalog update; no full live DSH chain; no multi-view SfM, real lens-distortion calibration, depth reconstruction or texture reprojection; planar pose is single-view and `Z=0` only, needs complete intrinsics for pose, cannot express roll, and may interpolate four noisy points exactly; only `visualreport_report` is review-contract-enabled; OBB is not minimum-volume; handoff is a point-in-time snapshot; only a controlled multi-Blender-version matrix or two-plugin benchmark is absent; ffmpeg/ffprobe-specific Python tests skipped (16) and optional Sculta/LPIPS/CLIP/glTF-validator paths were not exercised live; shared-runtime E2E used `vendor/python`, not an installed `dsh-blender-plugin` tree, and did not mutate a shared tree to observe `evidenceCurrent` failure in E2E.
- **Earlier history:** the 0.8.0 and earlier addenda below remain as recorded at their dates; where they describe 0.8.0 limits (world-axis AABB only, no camera solve, v0.9/v1.0 plans), those statements are historical and superseded by this addendum.


## 0.8.0 addendum — precision engine, evidence lock and contract gate (2026-12-29)

Date: 2026-12-29 (Asia/Shanghai), Windows 11. Environment observed in this run: Node **24.15.0**, Python **3.12.10**, Blender **5.3.1** at `D:\tool\Blender 5.3\blender.exe`; ffmpeg/ffprobe not on PATH (OpenCV fallback); `SCULTA_PATH` unset. The commands below ran directly against the local `0.8.0` working tree at `D:\project\opensource\dsh-blender-anything` through the Node tool harness and real Blender/Python. The current DSH profile was also reloaded: the live catalog exposed five tools and both skills, and after fixing the engine output schema the reloaded session completed live `engine action=catalog` and `run action=doctor` (see below). Other 0.8.0 tool flows were not re-run live; they are covered by the five-tool harness and real Blender/Python E2E. The earlier DSH 0.4.0-rc.1 compatibility and live calibration smoke are retained in the working-tree addendum below (a pre-engine snapshot). This addendum records only what was observed in this run; no release/tag/tarball, npm publication or catalog PR update was made.

### Commands observed

| Command | Result observed |
| --- | --- |
| `node scripts/vendor_engine.mjs --check` | `VENDOR OK: 186 files, sha256:e49604308baf0e437b32f25458578d5a4ff063d147f3f876cc9c1599fdf05a2d`. |
| `& 'D:\tool\Blender 5.3\blender.exe' -b --factory-startup --disable-autoexec --python-exit-code 1 -P tests/engine/smoke-boot.py` | Printed `BA_ENGINE_SMOKE` with `ok:true`: `boot:true`, 43 modules, `auditMesh.ok:true`, `auditMeasure.ok:true` (1 item), `imgtools.ok:true`, shapesolve ops `help/selftest/solve` (version 1), shapegen created `SmokeShade` (`dimensions [0.08, 0.08, 0.08]`). |
| `npm run test:js` | **187 tests / 34 files — 185 pass, 2 skipped (optional live Sculta, no `SCULTA_PATH`), 0 fail**, exit 0; test runner duration 5.0 s. Two new `ENGINE_RESULT_SCHEMA` regression cases check the per-tool schema declaration and execute `catalog`/`help` with a small schema validator. |
| `BLENDER_PATH='D:\tool\Blender 5.3\blender.exe' npm run test:py` | **105 tests in 105.074 s — OK (skipped=16)**; the 16 skips are ffmpeg/ffprobe-dependent. All 29 real-Blender tests executed against 5.3.1 and passed. |
| `BLENDER_PATH='D:\tool\Blender 5.3\blender.exe' npm run test:e2e:precision` | **`PRECISION_E2E_PASS`** (details below), including a real engine `call` (`audit.audit_measure`) and strict-export/stale-input checks. |
| `BLENDER_PATH='D:\tool\Blender 5.3\blender.exe' npm run test:e2e` | **`E2E PASS`** on Blender 5.3.1: doctor, ingest, plan, build (14 objects, 61,676 triangles, Mesh QA clean), compare, export, EEVEE, lookdev, review preset, ledger, build lock, refcam, recipe iteration 2, clay/wire, palette, blind critic and grader. |
| `npm run validate` | **128 passed, 0 failed**; package manifest, bundle patch, locales, detail docs, icon, skill and required documents valid. |

### Live DSH profile reload and engine output-schema fix

- The current DSH 0.4.0-rc.1 profile was reloaded via `plugin_manager` (disable/enable of `include:dsh-blender-anything`). The live tool catalog exposed all five tools, including `blender_anything_engine`, and the live skill catalog exposed both `blender-anything` and `blender-precision`.
- The first live `blender_anything_engine {action:"catalog"}` call was rejected by DSH output validation: the shared `RESULT_SCHEMA` declared `engine` as a string, while the engine tool returns runtime provenance as an object (`name`, `version`, `treeDigest`, ...). This was a real host-visible schema defect, not an engine execution failure.
- Fix: `src/tools.js` now defines a separate `ENGINE_RESULT_SCHEMA` for the engine tool (`engine` as an object, with the rest of the shared fields); build/render keep the string `engine` field and the other four tools keep `RESULT_SCHEMA`. Two schema regression cases were added in `tests/js/precision-engine.test.mjs` (one checks that only the engine tool declares `engine` as an object; the other executes `catalog`/`help` and validates the result with a small schema checker), and the plugin was reloaded again.
- After that reload, live `blender_anything_engine {action:"catalog"}` succeeded: 38 operations across six families, with `engine` as an object carrying `treeDigest`, `fileCount` and `version` (plus the other runtime provenance fields). Live `blender_anything_run {action:"doctor"}` also succeeded and included required `precisionEngine: ok` and five bundled-script checks (`ba_media.py`, `ba_blender.py`, `ba_compare.py`, `ba_engine.py`, `ba_precision.py`).
- Scope: the live evidence covers plugin reload/discovery, engine `catalog` and run `doctor` only. No further live 0.8.0 tool flow (plan/build/compare/critic/export) was re-run in the live session for this addendum; those flows are evidenced by `test:e2e:precision`, `test:e2e` and the Node/Python layers. No external catalog submission, PR update or third-party integration verification was performed.

### What the precision E2E observed

The precision run starts from a synthetic 120 mm drawing through all five tool definitions (`ingest`, `plan`, `engine`, `run`, `review`):

- `doctor` was `ok:true` and its required `precisionEngine` check reported vendored `dsh_blender_runtime` 3.1.0-alpha.2.1 with 186 files and a `sha256:` tree digest.
- Calibration `cal-01` resolved to 2 px/mm on the declared `front elevation` plane with `confidence=measured`; three x/y/z tagged measurements returned 120 mm each.
- The saved plan declared all seven explicit checks (`dimensions`, `builtDimensions`, `meshAudit`, `review`, `critic`, `ledger`, `engine`) plus the always-implicit `evidenceCurrent`, with one mapped object (`Base`), one build input (`build_params.json`) and `engineChecks: [{id:"mesh", op:"audit_mesh", args:{self_intersect:true}}]`.
- Build succeeded, wrote `evidence/lock.json`, produced 2 renders and returned a completed/pass engine check. A real `blender_anything_engine action=call` for `audit.audit_measure` returned `completed`, no gate verdict, `sceneUnchanged:true`, a `call-01-*` receipt on disk and a `result.ok:true` measurement.
- With a lock-bound compare (2 pairs), strict export returned `CONTRACT_NOT_MET` before critic existed and again before the ledger existed; both times the test asserted no `deliverables/` directory existed. Status showed `dimensions`, `builtDimensions`, `meshAudit` and `engine` passing and `critic` failing, then `critic` healthy after a 2-real + 1-hidden-control packet and an independent verdict with a fresh session.
- After a clean ledger round, strict export succeeded. Manifest recorded contract ok, `evidence/lock.json` with sha, the same runtime tree digest as doctor, 2 review `pairRefs`, 1 passing `engineChecks` entry and 1 locked build input; REPORT contained `## Plan contract`, `## Evidence lock` and a not-held section.
- Appending a byte to `build_params.json` made `evidenceCurrent` fail (`status.contract.ok=false`); the next strict export returned `CONTRACT_NOT_MET` and the existing manifest's SHA-256 was unchanged. Restoring the file made the contract pass and `readyForExport` true; `criticReview.latestVerdict` still reported `health.ok=true` and `independent=true`.
- No Sculta was needed. The test printed `PRECISION_E2E_PASS` and removed its temporary project.

### Scope and limits of this verification

- Verified: vendor manifest/tree digest and bytecode exclusion; required `doctor` runtime check; headless engine boot and selected runtime operations; all five tool definitions; live DSH profile reload with five tools/two skills, engine output-schema fix, live engine catalog (38 ops/six families) and live run doctor (required `precisionEngine=ok`, five script checks); all seven explicit contract evaluators plus implicit `evidenceCurrent`; strict export with no writes/no overwrite; lock creation/verification and render-slot-only refresh rules; critic controls/health/provenance/binding; ledger registry/migration; current workspace links and package resources. No-contract export is exercised by the main E2E (the desk-lamp example has no contract). Advisory acceptance is validated in unit tests, but the advisory export continuation path was not separately observed in an E2E run.
- **Not a camera solve.** Calibration is per-view 2D image-plane measurement; perspective depth and lens distortion are not corrected. `refcam` remains an explicit estimate.
- **World-axis AABB only.** `builtDimensions` compares mapped objects' world AABBs; rotated parts can read larger than local dimensions. Oriented bounding boxes are a v0.9 plan, not delivered.
- **Engine paths, not reference IDs.** `engine call` inputs are project-relative/absolute file paths; reference-ID resolution is not promised. Outputs are tool-managed. Only ten gate ops are allowed in contract `engineChecks`; other catalog operations (including file-based QC) can be called but do not enter the contract, and array-level QC is not exposed. Exploratory calls are not sealed by the build lock.
- **No contract is not gated.** Old projects without `plan.contract` still export; their manifest records an existing lock when present. Contracts check only declared checks plus implicit `evidenceCurrent`; they are not a quality score and do not cover unlisted materials, colour, lighting, artistic quality or post-export GLB structure. Critic independence is a recorded declaration; hidden-control mapping is procedural, not cryptographic.
- **Environment coverage.** Blender 5.3.1 was used for this run; Blender 5.2.1 and 5.3.1 were tested in earlier releases, but no controlled multi-version matrix was run and other versions are not claimed. ffmpeg/ffprobe-specific tests skipped (16), and optional Sculta/LPIPS/CLIP/glTF-validator paths were not exercised live. The current DSH profile was reloaded for live catalog/doctor checks; other 0.8.0 tool flows were not re-run live, and the earlier DSH 0.4.0-rc.1 four-tool snapshot is retained below only as history.
- **No publication or roadmap claims.** No 0.8.0 tag, tarball, npm publication or external catalog PR update exists from this work. v0.9 (`blender-craft` skill, review-stage contract checks, oriented bounding boxes, team handoff) and v1.0 (shared runtime, camera solve/benchmark, optional full skill pack) are plans, not implemented in 0.8.0.

## 0.8.0 working-tree addendum — DSH 0.4.0-rc.1 compatibility and reference calibration (2026-12-29)

> Historical snapshot note: this check was recorded before the precision-engine, evidence-lock and contract work landed. Its “four tools + one skill” observations describe that earlier working tree and are retained as history; the final 0.8.0 state is the addendum above.

Date: 2026-12-29 (Asia/Shanghai) on Windows 11; DSH **0.4.0-rc.1** (Desktop profile); Blender **5.3.1** at `D:\tool\Blender 5.3\blender.exe`; Node 24.15.0; Python 3.12.10; Pillow 12.2.0; NumPy 2.5.5; OpenCV 5.1.0; ffmpeg/ffprobe not on PATH (OpenCV fallback). The plugin source is the local link at `D:\project\opensource\dsh-blender-anything`; it was reloaded by toggling its bundle row with `plugin_manager set_bundle` (off, then on). The `dsh-blender-plugin` fixes from the same session are recorded in [precision-comparison-2026-12-29.md](precision-comparison-2026-12-29.md); this section records the anything side.

### DSH 0.4 compatibility

- **Before:** `plugin_manager list_bundles` reported `dsh-blender-anything` with `error.code = "incompatible-version"`, `requirements: { "engines.dsh": ">=0.3.0-rc.3 <0.4.0-0" }`, `runtimeVersion: "0.4.0-rc.1"`; `rows: []`, and the session had no `blender_anything_*` tools or `blender-anything` skill.
- **Classification:** read the DSH 0.4 upgrade index (`docs/upgrade-guide/README.md`) for the releases from the declared support floor to 0.4.0-rc.1. No applicable guide item touches this plugin's surfaces (`ctx.effect`, `ctx.tools.register`, `ctx.inject(['skills'])`, `registerProvider`, `defineTool`, config, or stored project data), so this was a stale declaration rather than a changed surface.
- **Change:** `package.json` and `package-lock.json` now declare `engines.dsh: >=0.3.0-rc.3 <0.5.0-0` and the optional `@deepseek-ai/dsh-tools` peer range matches. `@deepseek-ai/dsh-tools` is 0.4.0-rc.1 in the running installation; its `defineTool` export was checked by reading `lib/index.js`.
- **After:** the bundle row has `rows: [{rowId:"dsh-blender-anything", moduleName:"dsh-blender-anything", entryId:"include:dsh-blender-anything"}]` and no error; a fresh catalog exposes the four `blender_anything_*` tools and the `blender-anything` skill; `blender_anything_run {action:"doctor"}` returned `ok:true` with Blender 5.3.1, Python 3.12.10, Pillow/NumPy/OpenCV and all bundled scripts present (ffmpeg/ffprobe and Sculta are optional and absent).

### Calibration and measurement

- New `blender_anything_plan` actions `calibrate` and `measure` (implemented in `src/measure.js`) were exercised through the live DSH 0.4 tool catalog on `D:\project\opensource\.tmp\precision-check-lamp` (three desk-lamp stills ingested with `measurement_grid: true`).
- Calibration call: `{action:"calibrate", image:"image-01", p1:[596,1272], p2:[1058,1272], known_mm:176, label:"base diameter", plane:"base top plane"}` → `cal-01`, `px=462`, `pxPerMm=2.625`, `status:"single-pair"`, `confidence:"measured"`, with the 2D image-plane caveat and a warning that a single length cannot be checked for consistency. It appended a `plan` timeline event and wrote `references/calibrations.json`.
- Measurement call: `{action:"measure", calibration:"cal-01", pairs:[{label:"base diameter check", p1:[596,1272], p2:[1058,1272]}]}` → `meas-01`, `px=462`, `mm=176`, `m=0.176`, `confidence:"measured"`; wrote `references/measurements.json`, appended a `plan` event and returned ready-to-paste `planEvidence`.
- The endpoints were read by eye from the 100 px grid and only one length was supplied. This is a **plumbing smoke test, not a precision claim**; it demonstrates the same-plane scope (a base-plane scale must not be used for the shade rim at another depth) as much as the happy path.
- Unit coverage: `tests/js/measure.test.mjs` (6 tests) covers source/frame/closeup/grid resolution and bounds (including source-pixel closeup grids), known-length consistency and tolerance, measurement conversion, persistence/evidence and path mode with explicit `image_width`/`image_height`. `npm test` and `npm run validate` were re-run (below).

### Commands observed

| Command | Result |
| --- | --- |
| `plugin_manager list_bundles` before | `error: incompatible-version`, `engines.dsh: >=0.3.0-rc.3 <0.4.0-0`, `runtimeVersion: 0.4.0-rc.1`, `rows: []` |
| `plugin_manager set_bundle` off → on | `application: "applied"` both times; bundle row active with `include:dsh-blender-anything`; fresh catalog lists the 4 tools + skill |
| `blender_anything_run {action:"doctor"}` | `ok:true`; `blender: 5.3.1`, `python: 3.12.10`, `pillow: 12.2.0`, `numpy: 2.5.5`, `opencv: 5.1.0`; ffmpeg/ffprobe and Sculta optional-absent; `video.effective: opencv` |
| `blender_anything_plan` calibrate → measure | `cal-01` / `meas-01` as described above; both `ok:true`; files and timeline events present |
| `npm test` | **Node 98 tests / 26 files — 96 pass, 2 optional live-Sculta skipped, 0 fail**; **Python 105 tests in 114.552 s — OK (skipped=16 ffmpeg/ffprobe-only)** |
| `npm run validate` | **128 passed, 0 failed** |
| `npm run test:e2e` | **PASS** on Blender 5.3.1: ingest → plan → build → compare → export; EEVEE preview, lookdev, presets, build lock, refcam, recipe (iteration 2), clay/wire, palette, blind critic and relative-only grader all passed. |

### Limits

- Calibration is a 2D image-plane ruler: no camera solve, no perspective-depth or lens-distortion correction, no automatic point picking. The live smoke test used manually read endpoints and a single known length.
- DSH 0.4 verification used the index plus the plugin's actual import/registration surfaces; it is not a full review of every 0.4 change. No version exemption was requested.
- No controlled head-to-head benchmark against `dsh-blender-plugin` was run in this session; see the comparison record for the capability-based assessment and proposed benchmark.
- This was the 0.7.1 working tree with unreleased changes at the time of this earlier snapshot; no release tarball or push was made then.

## Blender 5.3.1 compatibility addendum — 2026-12-28

Candidate open-source projects and absorption recommendations: [open-source-survey-2026-12-28.md](open-source-survey-2026-12-28.md).

Date: 2026-12-28 (Asia/Shanghai). Re-ran the real-Blender layer after installing Blender **5.3.1** at `D:\tool\Blender 5.3\blender.exe` (build hash `6dba84d904e6`, build date 2026-12-08). Environment: Windows 11, Node 24.15.0, DSH 0.3.0-rc.3, Python 3.12.10, Pillow 12.2.0, NumPy 2.5.5, OpenCV 5.1.0. ffmpeg/ffprobe were not on PATH for this run, so the OpenCV video path was used and the ffmpeg-only tests were skipped.

### Changes required

- `src/runtime.js`: the untested-version warning now recognises the tested range Blender 5.2.x and 5.3.x only. It previously accepted any `5.x` without a warning. Blender 5.3.1 now passes with no warning, and 4.x/5.0/5.1 get an honest warning.
- `tests/python/test_blender.py`: default discovery now checks `D:/tool/Blender 5.3/blender.exe` then `D:/tool/Blender 5.2/blender.exe` (after `BLENDER_PATH`); skip text/docstring updated.
- `tests/e2e/run-e2e.mjs`: doctor's version assertion now accepts `5.2.x` or `5.3.x` instead of hard-requiring `5.2`.
- Documentation/locale/market metadata now state Blender 5.2–5.3 (tested 5.2.1 and 5.3.1) and point the example path at `D:\tool\Blender 5.3\blender.exe`.
- No change was needed in `scripts/ba_blender.py`, the tool schemas, config fields, Sculta integration or exported artifacts for 5.3.1. All 29 real-Blender tests and the full e2e pass unchanged.

### Commands observed

| Command | Result |
| --- | --- |
| `doctor` (explicit `blenderPath`) | `ok=true`; `runtime.blenderVersion=5.3.1`; `warnings=[]`; required checks pass. Without `blenderPath`, auto-discovery also selects `D:\tool\Blender 5.3\blender.exe`. |
| `BLENDER_PATH='D:\tool\Blender 5.3\blender.exe' npm test` | **Node 92 tests / 25 files: 90 pass, 2 optional live-Sculta tests skipped, 0 fail.** **Python 105 tests: OK (skipped=16)** in 80.363 s — all 29 real-Blender tests executed against 5.3.1 and passed. The 16 skips are ffmpeg/ffprobe-dependent (not on PATH this run); this is not a new failure. |
| `BLENDER_PATH=... npm run test:e2e` | **PASS** on 5.3.1: doctor, ingest, plan, build (14 objects, 61,676 triangles, Mesh QA clean), compare, export, EEVEE preview (16.6 s), lookdev (1.7 s), presets, ledger, refcam, lock, recipe, clay/wire, critic/grader all passed. |
| `npm run validate` | **128 passed, 0 failed** after the changes. |

### Limits

- Blender 5.3.1 is the current stable release (released 2026-12-08), not the previous 5.2 LTS. Existing 5.2.1 support was not removed: the defaults still try 5.3 then 5.2.
- This validates the plugin's own default/Workbench/EEVEE/lookdev/export paths, not every possible user build.py. Blender 5.3 changed some Bpy APIs (e.g. compositor one-tree-per-scene → `scene.compositor_effects`, glTF export image compression flags, default Vulkan backend); user build scripts that rely on removed 4.x APIs still need their own migration. The bundled `build-guide.md` now says 5.2–5.3.
- This run is with the 0.7.1 working tree; no push/release was made for this addendum.


## Environment

| Item | Observed value |
| --- | --- |
| OS | Windows 11 Home (Chinese), 10.0.26300 |
| Node.js / npm | 24.15.0 / 11.12.1 |
| DSH | 0.3.0-rc.3 (Desktop profile, installed app) |
| Blender | 5.2.1 LTS (`D:\tool\Blender 5.2\blender.exe`) |
| Python | 3.12.10 |
| Python packages | Pillow 12.2.0, NumPy 2.5.5, OpenCV 5.1.0 |
| Plugin version | 0.1.0, installed by linking the working tree into the desktop profile |


## 0.2.0 addendum — EEVEE previews and per-call long-video sampling (2026-12-18)

This addendum records what changed after the 0.1.0 release. The 0.1.0 baseline below remains as observed on the same day; the new run used the 0.2.0 working tree and the same machine.

### New in 0.2.0

- `renderEngine` config (`workbench` default, `eevee` optional) and `blender_anything_run { action: 'build' | 'render', engine: 'eevee' }`. EEVEE uses the scene's Principled materials, image textures, world and light objects; if the scene has no lights or world, temporary key/fill/rim suns and a dark blue-grey world are added for the render and removed afterwards (never saved to the `.blend`). The look is AgX + Medium High Contrast at 32 samples. Results report `engine` / `engineId`; EEVEE report adds `lighting` details.
- `blender_anything_ingest { ..., max_video_frames: 1..60 }` overrides `maxVideoFrames` for a single call, without changing plugin config.
- Negative zero in rounded scene/report numbers is normalised to `0.0` so tool output satisfies DSH's lossless-JSON constraint (seen in `views[].camera.rotationEuler` on the Mount Tai terrain build).

### Commands observed

| Command | Result |
| --- | --- |
| `npm run test:js` | 22 tests, 22 pass, 0 fail |
| `npm test` | Node 22 passed; Python **35 tests**, `Ran 35 tests in 48.195s`, OK; 12 media-ingest + 9 compare + 14 real-Blender tests |
| `npm run validate` | 128 passed, 0 failed |
| `npm run test:e2e` | PASS in 88.7 s (from the plugin-enhancer run); includes `max_video_frames: 3` override, an explicit EEVEE build step, and a config-default `renderEngine: 'eevee'` run |

New Python tests cover EEVEE with scene lights + missing world (`test_04b`), no lights and no world (`test_04c`, temporary world + 3 suns), unknown engine (`test_07b`), and the negative-zero normaliser (`test_04`). JS tests cover `renderEngine` validation and the `max_video_frames` override/validation. The 0.2.0 test suite was rerun by the lead after the version bump: 35 Python tests in 48.195 s (OK) and 22 Node tests (pass); `validate` 128 passed after restoring the trailing newline on both README files.

### Field use: Shuyou Taishan

The 0.2.0 features came directly from building [Shuyou Taishan](https://github.com/wangxule/shuyou-taishan) — a 512×512 SRTM terrain draped with satellite imagery and a 26-stop Hongmen route diorama — through the plugin workflow. The terrain scene's first build exposed negative zero in the report, and its Workbench previews could not show the satellite texture or PBR materials; the long reference video also wanted more than 12 keyframes. The case study in `docs/case-study-shuyou-taishan.md` records the exact project paths, measurements and limits.

**Not re-verified for 0.2.0:** a fresh live DSH Desktop session after the schema change; the new parameters were exercised through the e2e harness against the real tool definitions. The linked plugin in the running Desktop session picks up the source files, but the session's tool schema was established at session start. Reload/re-enable the bundle before using `engine` or `max_video_frames` live.

## 0.7.1 addendum — post-release review fixes (2026-12-18)

A read-only review of the 0.7.0 Sculta integration found the following issues; all fixed in 0.7.1 with regression tests (commit `ce1a258`).

### Fixes

- **Doctor probe cwd (real bug).** doctor passed project_dir as cwd to the optional sculta --version probe. With a not-yet-created project_dir, a working configured CLI returned available:false with spawn ENOENT and a false warning. The probe now runs without that cwd; a regression test calls doctor with a missing project_dir.
- **Cancellation semantics.** Pre-aborted and mid-run abort now reject with signal.reason (as other actions do) instead of returning SCULTA_UNAVAILABLE or SCULTA_FAILED; staging is removed on mid-run abort. Tested both paths.
- **Windows npm discovery.** PATH discovery no longer returns npm's extensionless sh shim as an executable; native sculta.exe/.com and Node .mjs candidates are preferred, and .cmd/.bat/.ps1 shims yield an actionable message pointing to sculta.exe or node_modules/sculta-3d/bin/sculta.mjs instead of ENOENT. Explicit .mjs CLI paths still work on Windows.
- **Failure durability.** Sculta executes the frozen script.sculta snapshot and hashes that snapshot (same file). Failed results include top-level durationMs (success already did) and the timeline uses it. A failed publish rename rolls back already-published outputs. The dot-dot-prefixed project file false positive in path containment is fixed; literal project-relative or absolute-inside-project paths accepted are now documented.
- **Optional helper.** A bad explicit --path now exits 1 instead of soft-skipping; --smoke requires non-empty PNG and SVG plus valid GLB readback and records outputBytes.
- **Docs / GPL-boundary accuracy.** Replaced upstream-like flange and shifted-Boolean snippets with an independently written plate script and reformatted strict-failure fixture. Corrected shim, warning-scope, external-tool exception and broken out-of-repo research link wording.
- **Test gaps closed.** New fake-CLI coverage: abort, SCULTA_PATH and PATH discovery, Windows npm shim diagnostics, strict exit 3 after partial writes (staging cleanup), SCULTA_FAILED exit 1, zero-triangle GLB, SCULTA_OUTPUT_MISSING, snapshot execution, durationMs, doctor cwd, explicit bad --path.

### Commands observed

| Command | Result |
| --- | --- |
| Focused node --test (sculta, optional-sculta, config, tools) | 20/20 pass (Sculta 8, optional-sculta 3, config/tools 9). |
| SCULTA_PATH=… node --test tests/js/sculta-live.test.mjs (Sculta 0.4.8-dev) | 2/2 pass with new fixtures: independently written plate → 160 triangles, 1 mesh, 1 material; reformatted shifted-Boolean → exit 3, SCULTA_STRICT_FAILED, no outputs. |
| npm test (no SCULTA_PATH; ffmpeg 9.0.2 + ffprobe 4.0.2) | Node **92 tests / 25 files — 90 pass, 2 skipped (live Sculta only), 0 fail**; Python **105 tests OK** in 159 s. All unit tests passed. |
| npm run test:e2e | PASS after 0.7.1 fixes: doctor optional sculta check present and not required; all earlier checks green. |
| npm run validate | **128 passed, 0 failed.** |
| node scripts/optional-sculta.mjs --smoke --json (new plate) | ok:true, 160 triangles, 1 material, PNG/SVG bytes present; outputBytes recorded. |
| GitHub Actions CI / v0.7.1 release | run [50278698986](https://github.com/wangxule/dsh-blender-anything/actions/runs/50278698986) passed on Ubuntu and Windows for commit `ce1a258`. Release [v0.7.1](https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.7.1) carries `dsh-blender-anything-0.7.1.tgz` (9,685,990 B; SHA-256 `edc07db27cd00174b185ecaadb1c8b08c7f9ac6ea20976706ac865a3dc1881f4`). |

### Known limits

- Live Sculta tests remain opt-in (SCULTA_PATH absent in CI); fake-CLI tests cover deterministic behavior on every platform. Windows npm-shim diagnostics are tested on Windows via a PATH temp dir; POSIX PATH discovery is tested on Ubuntu.
- No real Sculta native .exe was available locally (local bin/sculta.mjs only); native .exe discovery is covered by path logic and tests, not a live executable.
- Concurrent Sculta runs still share project.json state without a lock, and process timeout still kills only the direct child (existing process.js behavior, unchanged). Not part of this patch.

## 0.7.0 addendum — optional external Sculta backend (W5, 2026-12-18)

### Decision and scope

- Accepted Sculta as an **optional, external, non-default** backend under the GPL-3.0-or-later boundary documented in `docs/skill-integration-plan.md` and `NOTICE`: user-installed CLI only, argv invocation, no bundled code/Library/WASM/text, no added dependency, no auto-download; one extra optional `action=sculta` on the existing run tool; no new tool or bundled skill. Default acceptance, deliverables, build lock and the Blender flow are unchanged.
- New `src/sculta.js`: CLI discovery/probe, strict `eval` execution, staged outputs and GLB readback; `scultaPath` / `scultaTimeoutSeconds` config; `action=sculta`; optional `doctor` `sculta` field + non-required check; `sculta` timeline kind; `project.latestSculta` and `status.state.sculta`; original `skills/blender-anything/references/sculta-optional.md` plus doc/skill updates.

### Commands observed

| Command | Result |
| --- | --- |
| `npm test` (no `SCULTA_PATH`; ffmpeg 9.0.2 + ffprobe 4.0.2 in env) | Node **89 tests / 25 files**: 87 pass, 2 skipped (only the two live Sculta tests); Python **105 tests** OK (40 media, 16 compare, 29 real-Blender, 14 palette, 6 grader). All unit tests passed. |
| `SCULTA_PATH=… node --test tests/js/sculta-live.test.mjs` (Sculta 0.4.8-dev local `bin/sculta.mjs`) | **2/2 pass**: flange → `glbReadback.triangleCount = 160` (1 mesh, 1 material) + PNG + SVG; shifted-Boolean script → exit 3, `SCULTA_STRICT_FAILED`, no output files published. |
| `npm run test:js` (no `SCULTA_PATH`) | 89 tests, 87 pass, 2 skipped, 0 fail (25 files). |
| `npm run validate` | 128 passed, 0 failed. |
| Real `action=sculta` flange smoke (temporary project, local Sculta 0.4.8-dev) | ok true; 160 triangles; 1 mesh; 1 material; outputs model.glb/preview.png/blueprint.svg; 271 ms; `project.latestSculta` + `sculta` timeline event populated. |
| Real strict failure smoke | shifted-Boolean script → exit 3, `ok:false`, `code:"SCULTA_STRICT_FAILED"`, `SCULTA_BOOLEAN_APPROXIMATE` in error, no model.glb/preview.png/blueprint.svg, log/summary present, prior latestSculta unchanged. |
| `npm run test:e2e` | PASS after W5: doctor exposes optional `sculta` and a `required:false` sculta check; all previous 0.4.x/0.5.x/0.6.x checks remain green (no real Sculta needed). |
| GitHub Actions CI | run [50274963539](https://github.com/wangxule/dsh-blender-anything/actions/runs/50274963539) passed on Ubuntu and Windows for commit `48635c6`. Release [v0.7.0](https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.7.0) carries `dsh-blender-anything-0.7.0.tgz` (9,681,391 B; SHA-256 `7a02bbbbaf359e6d4a65075a96159c1e6f50549a195c406619d8a89b62c25251`). |

### Known limits

- Sculta is optional; real-CLI tests are skipped when `SCULTA_PATH` is absent (CI). The deterministic fake-CLI tests cover success, out subset, strict exit-3 no-outputs, timeout, readback failure, unavailable CLI and doctor optional check.
- The plugin exposes only `glb`/`png`/`svg` outputs in v1; STEP/3MF/STL/OBJ can be produced by Sculta directly. Sculta's preview is a quad studio preview, not a matched reference camera. No Sculta→`scene.blend` or `deliverables/` import/merge is implemented.
- No live DSH profile session was re-run for 0.7.0; verification uses the Node tool harness, real Blender/Python E2E, and the local Sculta 0.4.8-dev CLI.

## 0.6.0 addendum — full depth pass: video P2, QA/palette, critic/grader and provenance (2026-12-18)

### New in 0.6.0

- **Video P2.** One-pass ffmpeg extraction (split/trim/showinfo) with per-target fallback; actual source PTS (`sourceTimeSeconds`) and `timeConfidence` (`pts`/`seek`/`stepped`/`opencv-seek`/`opencv-sequential`, `seekSeconds`); VFR avg/r frame-rate detection and warnings; OpenCV timing-not-PTS-verified warning; 18-cell contact-sheet pagination (legacy page-1 path, pages `video-01-02.jpg`…, per-sheet `page`/`pageCount`/`frameIds`, first-page video-id lookup); optional `include_edges`; optional 100px `measurement_grid` → `derived.grids` (usable reference tokens/evidence sources).
- **QA/lighting.** `qa_style: "clay"|"wire"` style-prefixed QA views (no overwrite; workbench forced; conflict with lookdev rejected); advisory `stats.qualityAudit` checks; reference palette sampler (`review action=palette`, sRGB→linear, plan evidence only); PBR reference/helper (`references/pbr-values.md`, template helpers); optional local-only `lookdev_hdri` lookdev (recorded, soft decode fallback, no network).
- **Review depth.** Explicit `referenceMask`/`renderMask` per side (validated, alpha/luma, `explicit-mask`/`mixed`, size warnings); immutable blind critic packets (`critic_prepare` only images+rubric+hashes; `critic_record` validates packet-local evidence and hash integrity); optional relative-only grader (`grade`: SSIM default, LPIPS/CLIP soft-skip, same-pair cross-iteration history, no threshold); status exposes `criticReview` and `graderHistory`.
- **Provenance.** Optional `plan.reconstruction` validation/Markdown + `docs/external-tools.md`; optional Khronos glTF-Validator wrapper (`scripts/optional-gltf-validator.mjs`, soft-skips without the package); `npm run optional:gltf`.

### Commands observed

| Command | Result |
| --- | --- |
| `npm test` (ffmpeg 9.0.2 + ffprobe 4.0.2 in env) | Node **79 tests** across 22 files, 79 pass; Python **105 tests** in 121.706 s (observed ~118–122 s), OK — 40 media, 16 compare, 29 real-Blender, 14 palette, 6 grader. No skips with ffmpeg present. |
| `npm run validate` | 128 passed, 0 failed. |
| `npm run test:e2e` | **PASS** with the 0.6.0 depth step: qualityAudit checks, clay-iso + wire-iso QA renders, palette report with unchanged plan.json, SSIM grader history, blind critic packet (label not leaked) + recorded P3 verdict, status critic/grader summaries; all prior 0.4.x/0.5.x checks (preset, ledger, BUILD_BUSY, refcam, recipe) still pass. |

### Known limits of this evidence

- Optional LPIPS/CLIP compute paths are implemented defensively but not exercised live because torch/LPIPS/CLIP are not installed; SSIM runs and skip paths are tested. The optional glTF validator was verified only on its missing-dependency skip path.
- No live DSH profile session was re-run for 0.6.0; this layer is verified through the Node tool harness plus real Blender/Python E2E. 0.4.0/0.5.0 CI runs are recorded below; the 0.6.0 CI record is immediately below this addendum.

GitHub Actions run [50262846197](https://github.com/wangxule/dsh-blender-anything/actions/runs/50262846197) passed on Ubuntu and Windows for commit `91319f4`. Release [v0.6.0](https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.6.0) carries `dsh-blender-anything-0.6.0.tgz` (9,655,316 B; SHA-256 `50bd23c0e40af21c07ae2fe7ea489a0355860f4ef23c4bcf9f0ed663bb61e11b`). Two earlier Ubuntu CI runs (50261980997 at 63599d3, 50262473224 at 65c8511) exposed ffmpeg-build-dependent VFR timing assumptions in new tests: Ubuntu ffmpeg reported avgFrameRate 19.048 instead of 18.75 and a slightly shorter stream duration. The tests now assert the reported frame-rate band and derive midpoint targets from reported duration; commit 91319f4 is green on both platforms.

## 0.5.0 addendum — copyable recipe with optional build and reference camera refcam (2026-12-18)

### New in 0.5.0

- **Copyable review recipe (review-recipe.json).** `review action=recipe` mirrors preset dry-run/save/load/stopOnError but allows a `build` step. SchemaVersion 1, max 12 steps; actions `build` (script?, auto_render?, views?, size?, engine?, lookdev?, timeout_ms?), `compare`, `render_views`, `export`. `dry_run` returns step readiness with missing scripts/scene/camera/refs and writes nothing; a ready build step projects its scene and auto-rendered views to later steps. Not-ready returns `RECIPE_NOT_READY`. Copying the JSON file is the import mechanism; no global recipe directory or cross-project reads.
- **Optional reference camera.** `plan.camera` (position_m, look_at_m, focal_length_mm, sensor_width_mm?, confidence, source, notes?) is validated by `validatePlan` (focal 8–300, sensor 4–100, required source/confidence) and printed in plan.md. When present, `views: ["refcam"]` renders a perspective view from that camera; missing camera gives a clear error, and preset/recipe dry-run lists `plan.camera` as missing. View entries use `camera.type: "PERSP"` plus lens/sensor/lookAt/source/confidence; report carries `refcam`. The desk-lamp example plan gains an estimated camera (55 mm; source explicitly says not calibrated).
- **Tests:** recipe validation/cross-project dry-run/refcam prerequisites (3); plan camera validation/Markdown (1); Blender refcam perspective and missing-camera failure (2); E2E refcam render and an actual recipe build → compare → export (iteration 2), plus all previous 0.4.x checks.
- **Docs:** README/README.zh, usage, architecture (new src/recipe.js), testing, tool reference, plan-and-evidence, review checklist, SKILL and development plan updated; `VIEWS` includes `refcam`.

### Commands observed

| Command | Result |
| --- | --- |
| `npm test` (ffmpeg 9.0.2 + ffprobe 4.0.2 via env) | Node **54 tests** across 16 files, 54 pass; Python **58 tests** in 54.518 s, OK — 28 media-ingest, 12 compare, 18 real-Blender. |
| `npm run validate` | 128 passed, 0 failed. |
| `npm run test:e2e` | **PASS**; refcam perspective (55 mm, type PERSP, source/confidence recorded), recipe dry-run zero writes + run build→compare→export producing iteration 2, acceptance pass after recipe; prior 0.4.x preset/ledger/BUILD_BUSY and 0.3.x checks pass. |

GitHub Actions run [50256571711](https://github.com/wangxule/dsh-blender-anything/actions/runs/50256571711) passed on Ubuntu and Windows for commit `c3155c6`. Release [v0.5.0](https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.5.0) carries `dsh-blender-anything-0.5.0.tgz` (9,482,405 B; SHA-256 `ce0403c5270046d2105e755f2653102e4d04ea70d3354d4c4cac3750cf180279`).

## 0.4.0 addendum — review presets, acceptance, build lock and iteration ledger (2026-12-18)

### New in 0.4.0

- **Review preset.** `review-preset.json` (schemaVersion 1, max 12 steps) allows only deterministic `compare` (1–6 pairs), `render_views` (views/size/engine/lookdev) and `export` (basename). `review action=preset` validates and plans; `dry_run: true` returns per-step ready/missing without writing the preset, changing the timeline or executing. A non-dry call with a preset object saves it then executes; without one it loads the file. Prerequisites are checked before step 1; unresolved tokens or missing scene.blend return `ok:false, code:"PRESET_NOT_READY"`. `stopOnError` defaults true; steps emit their normal compare/render/export timeline events.
- **Acceptance.** `review action=status` now returns `acceptance` with six checks — `plan`, `buildMatchesScript`, `meshAudit`, `reviewAfterBuild`, `exportAfterReview`, `glbReadback`. It is timeline-derived workflow evidence only. E2E confirms it is incomplete before export, passes after review+export, and loses `buildMatchesScript` after a build.py edit; a compare after export invalidates `exportAfterReview` (unit test).
- **Build lock.** `buildAction` acquires `.build.lock` via O_EXCL after validation and before creating the run, writes pid/token/time, releases in `finally`. A fresh lock returns `ok:false, code:"BUILD_BUSY"` with no new iteration; locks older than 2× timeout (min 60 s) are reclaimed; release checks the token. E2E covers lock release after a normal build and a manual-lock busy second build.
- **Iteration defect ledger.** `review action=ledger` writes `reviews/iterations.json`: P0–P3 defects with required evidence, optional area/id/status, replace-by-iteration, priority/open counts and stop advice (`p0-p1-clear` / `no-p0-p1-progress` / `continue`). `status.state.iterationLedger` summarises it; `ledger` joins the timeline kinds. The review checklist now carries the P0–P3 rubric, ledger instructions and acceptance/ledger stop criteria.
- **Tests.** ✓ review preset (5), acceptance (4), build lock (3), iteration ledger (2); new E2E steps for preset dry-run zero writes + saved preset run (compare → render_views → export), ledger record, acceptance lifecycle, a `BUILD_BUSY` second build and lock release. No new dependencies.

### Commands observed

| Command | Result |
| --- | --- |
| `npm test` (ffmpeg 9.0.2 + ffprobe 4.0.2 via env) | Node **50 tests** across 15 files, 50 pass; Python **56 tests** in 53.365 s, OK — 28 media-ingest, 12 compare, 16 real-Blender. |
| `npm run validate` | 128 passed, 0 failed. |
| `npm run test:e2e` | **PASS**; preset dry-run (zero writes) and run (3 steps: compare → render → export), ledger P1/P3 record, status acceptance pass, BUILD_BUSY second build, plus all prior Mesh QA/silhouette/lookdev/GLB assertions. |

GitHub Actions run [50254966062](https://github.com/wangxule/dsh-blender-anything/actions/runs/50254966062) passed on Ubuntu and Windows for commit `5977bd0`. Release [v0.4.0](https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.4.0) carries `dsh-blender-anything-0.4.0.tgz` (9,471,459 B; SHA-256 `32faf017e65b41be3f485ed4134d3784f68646659c0b4cf11a3f2c8418c1d5c2`).

## 0.3.3 addendum — optional lookdev studio rig and post-export GLB readback (2026-12-18)

### New in 0.3.3

- Optional **lookdev studio rig** via per-call lookdev: true (config default renderLookdev: false). It implies EEVEE/AgX and temporarily uses three AREA lights (key/fill/rim) scaled to the model half-diagonal and aimed from the current view basis, a neutral world and a ground plane. Scene light objects are hidden and the scene world is swapped only for that render; all temporary lights/floor/world are removed and the saved scene stays byte-identical. report.json adds lookdev and lighting.lookdev (enabled, backdrop, bypass counts, light list); results and latestBuild carry lookdev and the timeline records it. Default Workbench and existing EEVEE behaviour are unchanged.
- **GLB readback** after export via dependency-free src/glb.js: header + JSON/BIN chunk parse into glbReadback (ok, glTF version, generator, sceneCount, defaultScene, nodeCount, meshCount, primitiveCount, indexed triangleCount, materialCount, textureCount, imageCount, accessorCount, bufferViewCount, binBytes, warnings). Stored in export result, manifest, delivery report (section "GLB readback") and project.deliverables; readback failure or mesh/triangle counts below build stats create warnings, not export failure.
- Tests: 2 GLB reader tests (valid container summary; invalid header/JSON/BIN cases), renderLookdev config / validateLookdev / schema tests, Blender lookdev test (test_04d: EEVEE override from explicit workbench, bypass metadata, 3 lookdev lights + backdrop, scene untouched), and E2E lookdev/GLB assertions. E2E verifies the lookdev scene hash is unchanged and readback fields/manifest/report consistency.
- Docs updated: README/README.zh, usage (lookdev + GLB readback + config), architecture, testing, tool-reference, review checklist, SKILL, development-plan and NOTICE (lookdev lighting methodology attribution).

### Commands observed

| Command | Result |
| --- | --- |
| npm test (ffmpeg 9.0.2 + ffprobe 4.0.2 via env) | Node **36 tests** across 11 files, 36 pass; Python **56 tests** in 53.233 s, OK — 28 media-ingest, 12 compare, 16 real-Blender. |
| npm run validate | 128 passed, 0 failed. |
| npm run test:e2e | **PASS**; 14 objects / 61,676 triangles; Mesh QA clean; GLB readback: version 2, 1 scene, 14 nodes, 13 meshes, 13 primitives, 74,760 indexed triangles, 6 materials, 1,434,056 BIN bytes; lookdev render: EEVEE override, 3 area lights + backdrop, scene.blend byte-identical; prior silhouette/timeline/EEVEE assertions pass. |

GitHub Actions run [50251658272](https://github.com/wangxule/dsh-blender-anything/actions/runs/50251658272) passed on Ubuntu and Windows for commit `d1dca6e`. Release [v0.3.3](https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.3) carries `dsh-blender-anything-0.3.3.tgz` (9,454,492 B; SHA-256 `f56cad4c2ae59c4666917eb7d7566fb0227a9d80dafb5a468c0c4fc21ab90645`).

## 0.3.2 addendum — read-only Mesh QA and weak plan/bounds reconciliation (2026-12-18)

### New in 0.3.2

- `stats.meshAudit` (build, inspect, and all stats snapshots) is a read-only bmesh audit of each evaluated mesh (modifiers included). Per object: `boundaryEdges`, `nonManifoldEdges`, `degenerateFaces` (area < 1e-10 m²), `looseVertices`, `nonFiniteVertices`, `closed`, `negativeVolume`, `negativeScale`, `materialSlots`, `emptyMaterialSlots`. Summary: `ok`, `topologyOk`, `checkedMeshObjects`, `counts`, `objects`, `warnings`. Boundary edges/open surfaces are reported but do not fail the audit; `ok` is also false when `missingImageTextures > 0`. No geometry is modified or rewritten.
- Mesh QA warnings are appended to `stats.warnings`; Node build now includes parsed stats warnings (before it stored them only in stats), adds `Mesh QA clean` / warning count to its summary, and returns them in `warnings`. Status has a `meshAudit` checklist item plus `state.meshAudit`. Export carries the warnings into manifest/report.
- `review status` adds `state.planReconciliation` from the new `src/audit.js`. It compares the plan's declared dimensions envelope (position assumed centre; rotation ignored; complete only if every part has both fields) with build bounds: `consistent` (per-axis ratio 0.67–1.5), `check` (warning), `partial` (missing dimensions/positions), `unavailable`. It also exposes the declared max part, max-dimension ratio, per-axis ratios and is advisory only (never blocks export).
- Tests: 4 JS reconciliation tests; a real-Blender defect fixture covers non-manifold edge, degenerate face, loose vertex, negative scale, negative volume, missing and empty material slots and asserts re-inspection gives identical audit; the baseline fixture checks clean topology (missing texture makes `ok` false but `topologyOk` true). E2E asserts Mesh QA clean (12 meshes; 416 boundary edges on 3 open shade surfaces; zero blocking findings) and `planReconciliation.level = partial` (7/8 parts with dimensions/positions, envelope ratio 1.038, max-dimension ratio 1.482).
- Mesh QA found a real defect in the desk-lamp example: the first arc of `base_profile` already ends at (88, 17), so the second arc's duplicate start point made 128 zero-area quads. Removing the duplicate point makes the example audit clean; its triangle count is now 61,676 (the earlier 62,188 value in older addenda was before this fix).
- NOTICE credits EL4CTEO/blender-skills (MIT) for the Mesh QA defect categories; no source code is copied. README/usage/architecture/testing/tool reference/review checklist/SKILL/development-plan updated.

### Commands observed

| Command | Result |
| --- | --- |
| `npm test` (ffmpeg 9.0.2 + ffprobe 4.0.2 via env) | Node **33 tests** across 10 files, 33 pass; Python **55 tests** in 55.800 s, OK — 28 media-ingest, 12 compare, 15 real-Blender. |
| `npm run validate` | 128 passed, 0 failed. |
| `npm run test:e2e` | **PASS**; 14 objects / 61,676 triangles; “Mesh QA clean”; checklists include `meshAudit`; `planReconciliation.level = partial`; compare silhouette (3 pairs), timeline, build snapshot and EEVEE assertions still pass. |

GitHub Actions run [50250060821](https://github.com/wangxule/dsh-blender-anything/actions/runs/50250060821) passed on Ubuntu and Windows for commit `661724d`. Release [v0.3.2](https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.2) carries `dsh-blender-anything-0.3.2.tgz` (9,439,279 B; SHA-256 `be9b536fd35ae7511662e0bf222bd7c7e57cc01f1915a7dae71dd923eaaead4f`).

## 0.3.1 addendum — bbox-normalized silhouette diagnostics (2026-12-18)

### New in 0.3.1

- `compare` (pairs) now attempts conservative foreground masks when an image's border is a uniform background (tolerance 36, so light studio gradients work). A first border-connected background mask is preferred; if its foreground is fragmented (largest component < 65%), a border-seeded GrabCut pass is tried (`maskSource: "grabcut-border-seeded"`). Unreliable cases stay `available: false` with a reason.
- Masks are cropped to their foreground bounding box, uniformly scaled and centred on a 256×256 canvas (`alignment: "bbox-normalized"`). Per-pair report fields: `iou`, `boundaryMeanPx`, `areaRatio`, `aspectDelta`, `referenceAspect`, `renderAspect`, `canvas`, plus nested mask info (borderFraction, foregroundFraction, largestComponentShare).
- Available pairs get `reviews/compare-NN-silhouette-NN.png` overlays: grey = overlap, green = reference only (missing), pink = render only (extra). The compare result adds `silhouetteOverlays`, `silhouetteAvailablePairs` and `silhouetteNote`. Pair fields and empty-gallery paths are unchanged; gallery mode does not compute silhouettes.
- Tests cover a scaled identical shape (IoU 1.0), a narrower render (partial IoU, boundary distance, aspect delta), overlay colors/names, unavailable masks for flat/non-uniform borders, and the GrabCut fallback on a desk-lamp studio-gradient reference (`grabcut-border-seeded`). E2E asserts per-pair silhouette status, overlay existence and the bbox-normalized note. 3 comparison tests added (2 base + 1 fallback; total 12 in test_compare).
- Usage, architecture, testing, tool reference, review checklist, bundled skill, README and the development plan now describe the diagnostics and the “shape diagnostics only, not accuracy” caveat.

### Commands observed

| Command | Result |
| --- | --- |
| `npm test` | Node **29 tests** across 9 files, 29 pass; Python **54 tests** in 50.758 s, OK — 28 media-ingest, 12 compare, 14 real-Blender. |
| `npm run validate` | 128 passed, 0 failed. |
| `npm run test:e2e` | **PASS**; compare reported “Silhouette comparison available for 3 pair(s), bbox-normalized”; overlays were checked for existence; timeline, build snapshot and EEVEE assertions still pass. |

Manual overlay inspection on the kept E2E project showed the light desk-lamp reference is recovered by the border-seeded GrabCut fallback (maskSource grabcut-border-seeded; largestComponentShare 0.99–1.0), while the synthetic flat-background tests use the border-background path. IoU is low by design for the auto-framed orthographic render vs the perspective reference, so it is reported only as bbox-normalized shape evidence — no pass/fail threshold.

GitHub Actions run [50248134627](https://github.com/wangxule/dsh-blender-anything/actions/runs/50248134627) passed on Ubuntu and Windows for commit `1bf6fec`. Release [v0.3.1](https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.1) carries `dsh-blender-anything-0.3.1.tgz` (9,423,901 B; SHA-256 `f29e64b6a841131aece97f27785855adc42779e0d99bdab15f13ef04c5068381`).

## 0.3.0 addendum — sampling control, runtime fallback, timeline and snapshots (2026-12-18)

### New in 0.3.0

- `videoSampleFps` config (default 1, 0.1–30) and per-call `video_sample_fps`: `nFrames = min(maxVideoFrames, ceil(duration × videoSampleFps))`; default behaviour is unchanged. Tests cover denser sampling and validation.
- Timing and boundaries: a 30 fps grayscale-ramp test (inspired by blender-anything's timing test) checks sampled pixels correspond to `timeSeconds` within one source frame; the 2 s video + 4 s silent audio fixture proves the video stream duration wins over the container duration; the last target is clamped inside the stream and a missing tail frame retries up to two source frames back.
- Runtime `auto` fallback: ffprobe failure tries ffmpeg's metadata banner; ffmpeg probe/extraction failure retries the file with OpenCV and records `videoBackend: opencv` + `fallbackFrom: ffmpeg` + warning. Forced `ffmpeg` still fails clearly.
- Video metadata fields (creation time, colour transfer/primaries/space, pixel format, rotation, container duration) and HDR/HLG SDR-approximation warnings; 270° rotation is covered alongside 90°.
- `project.json.timeline` (max 200): successful and failed mutating tool actions are recorded with seq/kind/ok/summary/runId/iteration/duration/data. `review status` returns the most recent 10 events, `state.timelineTotal`, and `state.buildScript` with hash comparison and a stale-script warning.
- Every build snapshots its script to `runs/<runId>/<script>` and records `scriptSha256` + `scriptSnapshot`; E2E checks the snapshot is byte-identical to build.py.
- New research-based plan: `docs/development-plan.md`; NOTICE credits dsh-blender-studio for design ideas.

### Commands observed

| Command | Result |
| --- | --- |
| `npm test` (ffmpeg 9.0.2 + ffprobe 4.0.2 via `FFMPEG_PATH` / `FFPROBE_PATH`) | Node **29 tests** across 9 files, 29 pass, 0 fail; Python **51 tests** in 81.119 s, OK — 28 media-ingest, 9 compare, 14 real-Blender. |
| `npm run validate` | 128 passed, 0 failed. |
| `npm run test:e2e` (same env) | **PASS**. Doctor: video backend ffmpeg (+ ffprobe metadata); 4 high-resolution images, 1 video, 3 frames, 16 detail crops; build iteration 1: 14 objects, 62,188 triangles, script snapshot saved; timeline exactly ingest→plan→build→compare→export (all ok); stale build.py warning verified; EEVEE and config-default EEVEE renders still pass. |

New Python cases: sample FPS density/validation, gradient-ramp timing, stream-duration priority with a longer audio track, 270° rotation metadata, runtime auto fallback, and forced-ffmpeg failure. New Node tests: timeline sequencing/cap/legacy handling, build-script hash/state, plus videoSampleFps config/schema validation and E2E timeline/snapshot/stale assertions. A fresh live DSH Desktop session after the schema change was not re-opened; the fields were verified through the Node tool harness.

GitHub Actions run [50246212668](https://github.com/wangxule/dsh-blender-anything/actions/runs/50246212668) passed on Ubuntu and Windows for commit `71ee587`, with ffmpeg/ffprobe installed on both runners (same 8.0.1 / 9.1 versions). Release [v0.3.0](https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.0) carries `dsh-blender-anything-0.3.0.tgz` (9,389,335 B; SHA-256 `39a67255de1e6ca9d64f9a9e9c23a6a39395cd823189d34f6e42860a0fa13826`).

## 0.2.1 addendum — ffmpeg-first video ingestion (2026-12-18)

### New in 0.2.1

- `videoBackend` config (`auto` default, `ffmpeg`, or `opencv`). `auto` prefers ffmpeg and falls back to OpenCV when ffmpeg is unavailable or has been disabled; `ffmpeg` fails clearly when the tool is missing.
- `ffmpegPath` / `ffprobePath` config and `FFMPEG_PATH` / `FFPROBE_PATH` env overrides. `doctor` reports ffmpeg and ffprobe versions, the effective video backend and `video.*Available`; it includes the ffmpeg and ffprobe checks alongside the existing OpenCV fallback check.
- ffprobe metadata covers duration, fps, frame count and rotation (90/270 degree rotation swaps width and height); ffmpeg extracts frames at the requested times. Without ffprobe, ffmpeg's own metadata banner is parsed and estimated frame counts are warned about.
- Every video source in `reference.json` and `blender_anything_ingest` results records `videoBackend`; `EVIDENCE.md` lists the decoder per video.
- Python tests cover auto preference, four fixed-time colour samples, 90° rotation metadata, explicit tool paths, ffprobe-absent metadata fallback, forced OpenCV, auto OpenCV fallback with ffmpeg hidden, missing-ffmpeg errors and invalid backend values. Node tests cover config validation plus ffmpeg/ffprobe discovery precedence; the E2E run asserts that doctor's effective backend matches the ingest source and the saved manifest.

### Commands observed

| Command | Result |
| --- | --- |
| `npm test` (ffmpeg 9.0.2 + ffprobe 4.0.2 via `FFMPEG_PATH` / `FFPROBE_PATH`) | Node **25 tests** across 8 files, 25 pass, 0 fail; Python **44 tests** in 50.968 s — OK; 21 media-ingest (9 new ffmpeg/backend cases), 9 compare, 14 real-Blender. |
| `npm run validate` | 128 passed, 0 failed. |
| `npm run test:e2e` (same ffmpeg/ffprobe env) | **PASS**. Doctor: `video backend: ffmpeg (+ ffprobe metadata)`. Ingest: 4 high-resolution images, 1 video, 3 frames, 16 detail crops; the source and reference manifest recorded `videoBackend: ffmpeg`. Plan, Workbench build (14 objects, 62,188 triangles), compare, export (GLB 1,426.7 KiB), EEVEE preview and the config-default `renderEngine: eevee` step all passed. |

The ffmpeg run test uses `--video-backend ffmpeg`; the default auto test asserts ffmpeg is preferred when available. The fallback test clears `PATH` and the tool env vars so only OpenCV remains. This local ffprobe build (4.0.2) is older than the ffmpeg 9.0.2 binary; both still agree on the video metadata used here. A fresh live DSH Desktop session after the config schema change was not re-opened; the new fields were verified through the Node `doctor` path and the E2E harness.

GitHub Actions run [50241593961](https://github.com/wangxule/dsh-blender-anything/actions/runs/50241593961) passed on Ubuntu and Windows for commit `b3ee6dd`. Both jobs installed ffmpeg/ffprobe (Ubuntu 8.0.1, Windows 9.1), ran the ffmpeg backend cases (including rotation), and reported Node 25 / Python 44 tests and 128 validation checks passing. Release [v0.2.1](https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.2.1) carries `dsh-blender-anything-0.2.1.tgz` (9,365,819 B; SHA-256 `1032322bdb43ac73ad580662ba8329c876df1b5d83d9d46a835d9d15bc1c7d7e`).

## Unit and integration tests

### `npm test` — PASS

```text
== Node unit tests (6 files) ==
ℹ tests 18
ℹ pass 18
ℹ fail 0
== Python unit tests (python) ==
Ran 32 tests in 56.931s
OK
```

These 32 Python tests are 12 media-ingest tests, 9 comparison tests and 11 real-Blender tests. The Blender tests executed against Blender 5.2.1 LTS (not skipped). The full suite was rerun after the Windows-short-path assertion fix: 32 tests in 39.248s, OK; the 18 Node tests also passed.

### `npm run validate` — PASS

```text
Package validation: 127 passed, 0 failed.
OK: package manifest, bundle patch, locales, detail docs, icon, skill and required documents are valid.
```

### `npm run test:e2e` — PASS

`tests/e2e/run-e2e.mjs` drove the four DSH tool definitions through the desk-lamp example, keeping the temporary project for inspection (`BA_E2E_KEEP=1`):

- `doctor`: `ok=true`; Blender 5.2.1, Python 3.12.10, Pillow, NumPy and OpenCV available; `canIngestVideo=true`.
- `blender_anything_ingest`: 4 images (4 high-resolution), 1 video, 4 video frames, 16 detail crops; manifest, evidence ledger, image contact sheet, video contact sheet, 4 frames and 16 crops all verified on disk.
- `blender_anything_plan save` / `get`: 8 parts (1 measured, 7 estimated, 0 guessed), 6 evidence items; `plan.json` and `plan.md` written and read back.
- `blender_anything_run build`: iteration 1, 3 preview views, 14 objects, 62,188 triangles, `scene.blend` and `report.json` written.
- `blender_anything_review compare`: 3 reference/render pairs (image-01→iso, image-02→front, image-03→right); sheet/report written; `status` showed review ok and deliverables missing before export.
- `blender_anything_run export`: `nook-01-dome-desk-lamp-example-solution.blend`, `.glb` (1,426.7 KiB), `manifest.json`, `REPORT.md`; GLB magic `glTF` verified; manifest had plan evidence summary and zero warnings.
- Final `status`: references, plan, build, renders, review and deliverables all `true`; `readyForExport=true`.

### Live installed DSH session — PASS

`plugin_manager` `install_bundle` on `D:\project\opensource\dsh-blender-anything` returned `application: applied`, `enabled: true`, `packageResult.exitCode: 0`, version `0.1.0`; `list_bundles` showed `dsh-blender-anything` as a profile bundle from `link:D:\project\opensource\dsh-blender-anything`, enabled, with one row (`include:dsh-blender-anything`). After installation, the DSH skill catalog included `blender-anything`, and calling the `skill` tool returned its full content (provider `dsh-blender-anything`). The four tools appeared in the session's PTC tool bindings.

Then the live DSH tools — not just the test harness — were called on a fresh project (`live-demo`, ignored by git):

- `blender_anything_run {action: "doctor"}` → `ok=true`, Blender 5.2.1 + Python 3.12.10, video ready.
- `blender_anything_ingest` on the four stills + orbit video → `ok=true`, 4 high-resolution images, 16 detail crops, 4 video frames, 0 warnings.
- `blender_anything_plan {action: "save"}` with the example plan → `ok=true`, 8 parts / 6 evidence items.
- `blender_anything_run {action: "build"}` → `ok=true`, iteration 1, 4 preview views (default config: front/right/back/iso at 800 px), 14 objects, 62,188 triangles, no warnings.
- `blender_anything_review {action: "compare"}` with 2 pairs → sheet + report created.
- `blender_anything_run {action: "export"}` → 1,426.7 KiB GLB, `.blend`, manifest and `REPORT.md`, no warnings.
- `blender_anything_review {action: "status"}` → all six checklist items `true`.

### Display resources

The bundle manifest, `cordis.patch.yml`, `locale/en.json`, `locale/zh.json`, `docs/DETAIL.md`, `docs/DETAIL.zh.md`, `docs/preview.svg`, `assets/icon.svg`, `assets/icon-180.png` and `screenshots.json` were validated by `npm run validate` (including PNG IHDR dimensions 180×180 and the 640×300 preview). The bundle showed up as enabled in `list_bundles` and the skill catalog picked up its description.

**Not separately verified:** the rendered Plugin Manager detail page in a browser (light/dark, narrow widths) and the storefront card after listing. The local DSH Web URL requires a session login that was not available to the headless validation; this is an honest gap in visual UI verification, not a claim of having seen it rendered. The files are installed from the linked directory and pass the resource checks.

### Public repository and release

- Repository: <https://github.com/wangxule/dsh-blender-anything>, public, created 2026-12-18 04:34:27 UTC; default branch `main`; license MIT.
- Initial release `v0.1.0`: <https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.1.0>. Tarball asset: `dsh-blender-anything-0.1.0.tgz`, 9,282,626 bytes, SHA-256 `d746ca824fd464488b21bb9d7a4a798313e8085228a277b14afae54e3c07dea7`.
- Topics set: `dsh-plugin`, `blender`, `deepseek-harness`, `ai-agent`, `3d-modeling`, `image-to-3d`, `video-to-3d`. The raw icon URL (`https://raw.githubusercontent.com/wangxule/dsh-blender-anything/main/assets/icon-180.png`) returned HTTP 200 (16,617 bytes).
- GitHub Actions CI on `main` passed for **both** `ubuntu-latest` and `windows-latest` (Python 3.12) at commit `52a385d` and every later push through `4f5a2bb` (latest run at the time of writing: <https://github.com/wangxule/dsh-blender-anything/actions/runs/50228060377>). The first Windows run exposed a short-vs-long temp path comparison in one test; the assertion was fixed and the rerun passed. Blender tests skip in CI because Blender is not installed on the GitHub runners; they ran locally on Windows and are recorded above.
- `main` also contains the market submission draft with the release tarball URL (`market/awesome-dsh-plugin-entry.yml`) and the refreshed [market submission notes](market-submission.md).

- Market submission: [awesome-dsh-plugin PR #24208](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208) opened on 2026-12-18, one file (`data/plugins/wangxule__dsh-blender-anything.yml`). The repository is younger than 24 h at submission; the submission age gate is expected to re-run automatically after 2026-12-19 04:34:27 UTC. Merge is an external review decision and is not claimed here.

## Artifacts retained

Working-tree screenshots from the E2E run are committed under `assets/screenshots/` (`01-reference-overview.jpg`, `02-compare-sheet.jpg`, `03-renders.jpg`). The temporary projects under `.test-tmp/` and `D:\Temp\blender-anything-e2e-*` are test evidence only and are not part of the release. The example's reference pack, truth scene and solution live under [`examples/desk-lamp`](../examples/desk-lamp/README.md).

## What remains unverified

- Linux/macOS end-to-end execution. CI runs unit tests and metadata validation on Ubuntu and Windows, but the real-Blender E2E was run on Windows only (the Blender test skips when Blender is absent in CI).
- DSH versions other than 0.3.0-rc.3; `engines.dsh` intentionally limits support to 0.3.x.
- Model-quality judgement on arbitrary user references: the E2E proves the pipeline, not a universal reconstruction accuracy.
- The awesome-dsh-plugin listing and dsh-market card appear only after the external PR is reviewed and merged; see [market-submission.md](market-submission.md).
