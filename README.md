<p align="center"><img src="assets/icon.svg" width="112" alt="Blender Anything icon: an orange isometric block inside viewfinder corners with a play badge"></p>

<h1 align="center">Blender Anything</h1>

<p align="center"><b>Evidence-first, contract-verifiable high-precision modeling for DeepSeek Harness.</b><br>Give DSH a video, photos, or a mix of both with high-resolution stills.<br>It reads the evidence, makes a measurable plan, builds the model in Blender, seals what it used, compares the renders, and exports only when the declared checks hold.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3fb950" alt="MIT license"></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/DSH-0.3.0--rc.3-4d6bfe" alt="DeepSeek Harness 0.3"></a>
  <a href="https://www.blender.org/download/"><img src="https://img.shields.io/badge/Blender-5.2%20%7C%205.3-f0a33a?logo=blender&logoColor=white" alt="Blender 5.2 | 5.3"></a>
  <a href="https://github.com/wangxule/dsh-blender-anything/actions/workflows/ci.yml"><img src="https://github.com/wangxule/dsh-blender-anything/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
</p>

English | [简体中文](README.zh.md)

> **Status: 1.0.0 working tree (2026-12-29) — evidence-first, contract-verifiable high-precision modeling.** v0.9 and v1.0 shipped together (no 0.9.0 release exists): the engine grows to **39 read-only operations** with a bounded single-view planar camera solve (`reference.planar_pose`), `builtDimensionsMode` adds declared **part-frame OBB** checks for rotated parts (with legacy-receipt fallback), `plan.contract.engineChecks` can run **review-stage `visualreport_report` gates** during `compare` with hash-bound receipts, `review action=handoff` writes numbered hashed **team handoff snapshots**, **`blender-craft`** is a third default skill, and the optional **`full` skill pack** adds `blender-production`. The precision runtime can be shared through **`BLENDER_ANYTHING_ENGINE_RUNTIME`** with sealed tree-digest provenance, and **`npm run benchmark`** records known-truth OBB and planar-pose results. All 0.8.0 capabilities — five tools, `plan.contract`, evidence locks, strict export gating, hidden-control blind critic, cross-round defect registry, 2D calibration/measurement, DSH 0.4.0-rc.1 support — remain. Toolchain verification ran on Windows with Blender 5.2.1 LTS / 5.3.1 and Python 3.12: **227 Node tests / 41 files — 225 pass, 2 optional live-Sculta skipped, 0 fail**; **132 Python tests OK (skipped=16 ffmpeg/ffprobe-only, including 24 camera-pose and 3 local-metrics tests)**; **`PRECISION_E2E_PASS`** (all seven explicit checks, implicit `evidenceCurrent`, review-stage gate, handoff snapshot, tampered review-receipt block; shared-runtime selection is covered by the updated unit suite); **`E2E PASS`**; **`BENCHMARK_PASS`** with a public planar-camera accuracy gate; `npm run validate` **128 passed, 0 failed**. In the current DSH profile the plugin was reloaded: the live skill catalog shows `blender-anything`, `blender-precision` and `blender-craft` (`blender-production` loads with `BLENDER_ANYTHING_SKILL_PACK=full`), live `blender_anything_engine action=catalog` returned **39 operations** across six families (`reference` 10, including `planar_pose`), and live `blender_anything_run action=doctor` succeeded (required `precisionEngine` ok; the pre-review live call reported five script checks and the current doctor checks seven). Other 1.0.0 live flows were verified through the five-tool harness plus real Blender/Python, not a fresh end-to-end live DSH session; no external catalog or integration verification was performed. Field-tested on a 26-stop Mount Tai scene (0.8.0 baseline). The plugin is a DSH host bundle (five tools + three default bundled skills, optional full pack) with no GUI panel and no network client. **This 1.0.0 working tree has not been tagged, committed, published to npm, or pushed as a new catalog submission; the latest public release remains 0.7.1, and the earlier awesome-dsh-plugin PR #24208 record is historical** (see [market submission notes](docs/market-submission.md)). See [the precision record](docs/precision-comparison-2026-12-29.md) for design background and [the completed v0.9–v1.0 plan](docs/v0.9-v1.0-plan.md).

## What you get

| | |
| --- | --- |
| **Reference ingest that respects resolution** | Extracts timecoded video frames and paginated contact sheets in a single-pass ffmpeg run (OpenCV fallback), records actual source PTS and VFR warnings, indexes every image, makes four overlapping detail crops for each high-resolution still, detects near-duplicate images, and writes a manifest and human-readable evidence ledger. Optional `include_edges` adds first/last frames; optional `measurement_grid` writes 100px coordinate grids. |
| **An evidence-backed plan before geometry** | Records what was observed, how the real-world scale is known, and which parts are `measured`, `estimated` or `guessed`. Parts can map their Blender object names with `objects`; `buildInputs` declares project-local parameter/data files that the build reads. Validation keeps evidence references, metric vectors and mappings honest. |
| **Calibrated reference measurement** | `plan action=calibrate` turns a known real length between two pixel points into a 2D `px/mm` scale (checked for consistency when several lengths are supplied); `action=measure` converts other pixel pairs into millimetres, optionally tagged with `part` + `dimension` (`x`/`y`/`z`) for contract checks. `references/calibrations.json` and `references/measurements.json` keep the inputs and records. This is a plane ruler, not a full camera solve: it never corrects perspective depth or lens distortion, and each view needs its own calibration. For a bounded single-view planar target, use `reference.planar_pose` (below). |
| **A precision engine for reference analysis, audits and planar pose** | `blender_anything_engine` exposes 39 read-only operations in six families — `reference` (10, including `planar_pose`), `fit`, `planning`, `audit`, `assembly` and `visual` — for image inspection/measurement/annotation, single-view planar homography/pose estimation, shape/vehicle/human planning, silhouette fitting, mesh/connectivity/clearance/assembly audits and visual reports. Every `call` requires `project_dir`, writes a receipt under `evidence/engine/` and returns managed artifacts. Input files are project-relative or absolute paths; reference-ID resolution is not promised. The `manifest` argument is denied alongside `file`/`file_a`/`file_b`; `call` prints the Result JSON inline (truncated at 6000 characters with a receipt pointer), and top-level `help` shows usage, family counts, `denyArgs` and `buildOnly`. Geometry creation, materials, rigs, scene edits and delivery exports remain build-only through `build.py` and `ba_precision` / the selected runtime kernel. |
| **Oriented part-frame dimensions (new)** | `plan.contract.builtDimensionsMode` is `auto` (default), `oriented` or `world`. In `auto`, a part that declares `rotation_deg` is measured in its declared part frame (Blender XYZ Euler) by the read-only local `local.metrics.oriented_extents` task, which runs in the same headless Blender process as `audit_measure` and is sealed into the same `iter-NN-measure.json` receipt as `oriented`; other parts keep world AABBs. `world` preserves 0.8.0 AABB behavior, and `oriented` requires the local measurement. Results report `frame: "oriented"` for oriented parts/axes. This is a part-frame box, not a minimum-volume OBB: `rotation_deg` must reflect the real part frame. Part ids and object names are matched exactly as written (only all-whitespace values are rejected; an omitted/invalid object list falls back to `[part.id]`), and `rotation_deg` must be three finite numbers. A legacy v0.8 receipt with no `oriented` slot falls back to world AABBs in `auto` mode with an explicit warning; explicit `oriented` still fails. |
| **Review-stage contract gates (new)** | `plan.contract.engineChecks[]` accepts `stage: "build"` (default) or `stage: "review"` with a 1-based `pair` (1–6). Review checks currently allow only `visualreport_report` with a whitelisted set of non-path controls (for example `px_per_mm`, `targets`, `label`, `iou_pass`, `iou_fail`); `ref`, `render`, `views` and managed output paths are rejected because inputs come from the bound review pair. `review action=compare` runs them, writes receipts to `reviews/engine/<reviewId>-<id>.json` and artifacts beside them, and binds summaries, `pairKey` and receipt hashes into `latestReview` and the critic binding. The contract `engine` check validates both build receipts (from the lock) and review receipts (against current report/sheet/pair hashes, lock, iteration and runtime digest); `manifest` is rejected recursively like the other denylisted keys; strict export stays blocked on failure, and a tampered review receipt is detected. Build-stage checks remain the ten read-only gate ops, while `requiredReferences`/`minComparePairs` are enforced by `review`, `critic` and review-stage engine checks (declaring them without one of those checks emits a validation warning). |
| **Team handoff snapshots (new)** | `review action=handoff` writes `reviews/handoffs/handoff-NN.json` and `handoff-NN.md`: project/build identity, status summary, evidence-lock SHA-256 and `evidenceCurrent`, contract/acceptance/checklist, latest review and review-stage engine receipts, critic state, ledger summary, open defects grouped by `owner` with an explicit `unowned` list, artifact paths with existence/bytes/SHA-256, next steps, warnings and limits. Artifact descriptors include the actual build script (including custom script paths) with its hash, and owner names such as `__proto__`/`constructor` are preserved as own JSON keys. It is a point-in-time snapshot and does not modify the plan, lock, renders or deliverables; only a `handoff` timeline event is appended. |
| **Planar camera pose (new)** | `reference.planar_pose` (catalog address `local.camera`, `mode: empty`, analysis only) solves a planar homography from ≥4 image/world correspondences on `Z=0` using Hartley-normalized DLT plus bounded Levenberg–Marquardt refinement, and — only with complete intrinsics — an OpenCV-convention pose (`Xc = R Xw + t`, +Z forward, +Y down; `R` projected to SO(3), positive depth resolves the front/back ambiguity). It reports homography, RMS/max residuals, intrinsics, pose (`R`, `t`, camera position, forward/up vectors, pose RMS) and an `estimated` `suggestedPlanCamera` that is never written to `plan.json`. With `focal_px`-only intrinsics the suggested camera omits `focal_length_mm`/`sensor_width_mm` and cannot be saved directly as `plan.camera`; convert with `focal_length_mm = focal_px * sensor_width_mm / image_width` or pass the millimetre triple. Limits: single view, `Z=0` plane only, no lens distortion/skew/principal-point solving, no multi-view SfM, roll not representable by `plan.camera` (`upWorld` is authoritative). |
| **Shared runtime by environment (new)** | Set `BLENDER_ANYTHING_ENGINE_RUNTIME` to a Python root containing `dsh_blender_runtime` (for example an installed `dsh-blender-plugin/blender/python`) or directly to the package directory to use a compatible shared runtime instead of the bundled one. JS provenance records `source: "shared"`, absolute `runtimePath`, source `treeDigest` (excluding `__pycache__`/`.pyc`/`.pyo`; recomputed when files change in place), `fileCount`, `kernelVersion`, `license: null` (not asserted for an unverified shared tree), `manifestSha256: null` and `sourcePackage: "shared-runtime"`; vendored stays the default with its BSD-3-Clause manifest provenance. A relative env value resolves against the repository root (JS and Python agree), not the caller's cwd. `ba_engine.py` and `ba_precision.py` resolve the same variable, `doctor`/`verifyEngineRuntime` validate the current selection (detail shows `shared` or `vendored`), and the evidence lock seals its digest — changing the shared tree makes `evidenceCurrent` fail. Invalid paths return a direct remedy. This is env-only; no config field was added. |
| **Craft skill and optional full pack (new)** | Three skills load by default: core `blender-anything` (rank 601), `blender-precision` (602) and the new original **`blender-craft`** (603: form/proportion, surface/material, lighting/presentation, review/iteration, with its own NOTICE). Setting `BLENDER_ANYTHING_SKILL_PACK=full` (comma-separated tokens, exact match; e.g. `full,other`) additionally loads **`blender-production`** (604: production delivery, render/materials, GLB readback, handoff/ledger ownership). Malformed pack fields/bad skills are isolated and the core fallback remains. |
| **Known-truth benchmark (new)** | `npm run benchmark` runs a real 120 mm cube yawed 30° through the five-tool build/compare/critic/ledger/export flow plus a six-point synthetic planar-camera case. On the measured machine the world AABB over-reported x/y by **+43.923 mm** while the declared part-frame OBB read **120/120/120 mm** (0 mm error), the strict contract and review-stage visualreport gate passed, and planar pose recovered the known camera to **≈2.05e-15 m** with homography RMS **≈9.57e-14 px**. The planar-camera case is also gated by public thresholds (homography RMS ≤ 0.01 px, camera-position error ≤ 0.001 m, rotation max absolute error ≤ 0.001); the report records `camera.thresholds`, `camera.gateFailures`, `camera.gateOk` and `checks.cameraOk`, step timings are filled in `steps[]`/`durationTotalMs`, and gate failure exits non-zero. The review-stage visualreport thresholds stay deliberately permissive (`iou_pass=0.01`, `iou_fail=0.001`, `max_missing_frac=0.99`, `max_extra_frac=0.99`) to exercise gate plumbing and receipt binding only. Results are written to `.tmp/benchmark/known-truth-yawed-cube.json`/`.md` (`--out`, `--keep`). It is a known-truth plumbing/accuracy check, not a visual-quality score. |
| **A reproducible Blender build** | Your DSH agent writes `build.py` (or passes a custom `script`); the plugin runs it in background Blender from an empty scene, saves `scene.blend`, computes stats, and renders auto-framed preview views. `timeout_ms` is an integer 1000–3600000; a `refcam` view without `plan.camera` is rejected before Blender starts. No GUI bridge or Blender addon is needed. The selected precision runtime (bundled by default, or the shared tree selected by `BLENDER_ANYTHING_ENGINE_RUNTIME`) is bootstrapped for every build. |
| **Evidence lock and contract gate (new)** | A successful build automatically runs an independent `audit_measure` plus the part-frame OBB measurement, runs declared build-stage `plan.contract.engineChecks`, and writes `evidence/lock.json` binding the plan, references, calibration/measurement records, build script, `buildInputs`, scene, build/run summaries, renders, engine receipts, runtime and toolchain. `plan.contract` (version 1) selects required checks — dimensions, built dimensions (with `builtDimensionsMode`), Mesh QA, review coverage, blind critic, ledger and engine checks (build-stage and, during `compare`, review-stage) — plus tolerances and thresholds. Review-stage receipts live under `reviews/engine/` and are hash-bound to the current review. `export` evaluates a strict contract before creating deliverables: failure returns `ok:false, code:"CONTRACT_NOT_MET"` without writing or overwriting anything. Advisory contracts only warn and still export; in `status`, an unmet advisory contract keeps `contract.ok=false` while the `contract` checklist item is `ok:true` (`not met (advisory; export not blocked)`) and `readyForExport` may be true. If lock creation itself fails after a build, the build reports a warning and no lock is recorded (never a fabricated success). |
| **Mesh QA before beauty** | Every build audits evaluated meshes read-only with bmesh: non-manifold edges, degenerate faces, loose vertices, non-finite coordinates, negative scale, missing/empty material slots and inward normals on closed meshes. Boundary edges are reported for open surfaces without failing the audit. `status` adds a `meshAudit` checklist item and a weak plan↔bounds reconciliation. A separate advisory `qualityAudit` flags empty scenes, missing materials, abnormal triangle counts and invalid bounds. |
| **Lookdev when the model is ready** | Pass `lookdev: true` to `build`/`render` (or set `renderLookdev`) for a temporary studio preview: three area lights scaled to the object, a neutral floor and world, EEVEE with AgX. Scene lights and world are hidden only for that render; every helper is removed afterwards and `scene.blend` is never modified. Use it after the QA loops — it is a look preview, not evidence. Optional local-only `lookdev_hdri` adds image-based lighting (no network). Opt-in `qa_style: "clay" | "wire"` renders neutral clay or topology wireframe checks, and `references/pbr-values.md` gives PBR starting values. |
| **A reproducible trail** | Every mutating tool action appends to `project.json.timeline` (a failed call on a directory with no `project.json` does not create one); each build keeps `runs/<runId>/<script name>` plus its SHA-256, and `status` follows the actual build script (for example `scripts/custom.py`) and warns when it changed since the last successful build. A project-local `.build.lock` (O_EXCL, stale after 2× timeout) makes a concurrent build return `BUILD_BUSY` instead of racing. |
| **Comparison, not vibes** | Builds side-by-side reference/render sheets with reference ids, numbered pairs and pixel diagnostics. When the image border is a uniform background, it also adds bbox-normalized silhouette IoU, boundary distance and green/pink missing/extra overlays (shape diagnostics, not accuracy). Supplied `referenceMask` / `renderMask` paths override the automatic mask per side. Comparison pairs are fingerprint-bound to the current evidence lock; an older review becomes stale after a rebuild or render. |
| **Copyable recipes and a reference camera** | `review-recipe.json` can be copied to another project and replayed with the same `dry_run` / `stopOnError` semantics; its allowed steps include an optional `build`. `plan.camera` (`position_m`, `look_at_m`, `focal_length_mm`, `sensor_width_mm?`, `confidence`, `source`) enables a perspective `refcam` view. The camera is an explicit estimate, never calibrated automatically, and is not a claim of same-camera accuracy. |
| **Presets, acceptance, and a cross-round defect registry** | `review-preset.json` stores deterministic `compare` / `render_views` / `export` steps for this project; `dry_run` returns the plan and missing prerequisites without writing, and `stopOnError` is the default. `review action=status` derives six deterministic legacy acceptance checks (plan, build/sha match, Mesh QA, review after build, export after review, GLB readback) plus the evaluated `plan.contract` and a `contract` checklist item; `readyForExport` is false when a strict contract fails, while an unmet advisory contract keeps `contract.ok=false` but is not export-blocking. `reviewAfterBuild` ignores render-gallery compares and fails if the latest review belongs to another build iteration (the status `review` item is marked stale); `buildMatchesScript` names the actual script. `review action=ledger` (schemaVersion 2) keeps a persistent defect registry with never-reused `D-NN` ids, partial updates, optional `carry_forward`, `part`/`owner`, and stop advice based on open P0/P1 across rounds; a contract `ledger` check requires the latest ledger iteration to equal the current build iteration. |
| **Blind critic with hidden controls, palette and relative-only grader** | `critic_prepare` accepts 1–8 real pairs plus 0–2 hidden control pairs (default 1 when at least two real pairs fit; 8 real pairs default to 0 with a warning). A control copies one real reference as both sides and is never marked inside the packet/brief/manifest; its mapping lives only in `reviews/critic-provenance.json`. A verdict is healthy only when control pairs were tested and none is cited by a P0/P1 finding; missing/corrupt provenance is invalid. Verdicts can declare `independent`, `reviewSession` and a lock/review `binding`, which a contract requires; that binding includes review-stage engine-check summaries when the contract declares them. `review action=palette` samples median sRGB→linear colours; `grade` computes SSIM by default and optional LPIPS/CLIP when installed (soft-skip otherwise), same-pair across-iteration only, no pass threshold. |
| **Optional external Sculta backend (GPL, opt-in)** | If the user installs Sculta separately, `blender_anything_run {action: "sculta", script: "sculta/main.sculta"}` can run a project-local script with strict Booleans and validate its GLB, PNG and SVG outputs. Sculta is not bundled, downloaded or required; artifacts stay in `sculta/runs/<runId>/` and never change the default acceptance or deliverables. |
| **Provenance for external inputs** | `plan.reconstruction` records kind, source, confidence, license and files for external meshes, point clouds, depth or camera solves. `docs/external-tools.md` documents the boundary, and an optional Khronos glTF-Validator wrapper soft-skips when not installed. |
| **Deliverables with limits stated** | Exports `<slug>.blend`, `<slug>.glb`, `manifest.json` and `REPORT.md` with the plan, scene statistics, warnings, contract result, evidence lock, precision engine provenance, engine measure/checks and review pair references. A post-export GLB readback records glTF version, scenes/nodes/meshes/primitives, indexed triangles, materials and binary payload, and warns when counts disagree with build stats. Older projects without a contract still export, and the manifest still records an existing lock. |

```mermaid
flowchart LR
  V[Video / images / high-res stills] --> I[blender_anything_ingest]
  I --> R[labelled sheets, frames, detail crops]
  R --> M[DSH reads them with read_image]
  M --> P[blender_anything_plan<br/>calibrate/measure + contract]
  P --> B[build.py in headless Blender<br/>ba_precision / vendored or shared runtime]
  B --> L[evidence/lock.json<br/>audit_measure + part-frame OBB + build-stage checks]
  L --> Q[blender_anything_review compare]
  Q -->|review-stage visualreport gate| RE[reviews/engine/<reviewId>-<id>]
  RE --> Q
  Q --> M
  R --> C[critic controls + cross-round ledger]
  L --> C
  C --> E[blender_anything_run export<br/>strict contract gate]
  Q --> E
  L --> H[review action=handoff<br/>reviews/handoffs/handoff-NN.json/.md]
  Q --> H
  H -. point-in-time snapshot .-> E
  S[scene.blend] -. read-only .-> X[blender_anything_engine call<br/>39 ops incl. reference.planar_pose]
  X -. receipt .-> L
```

Read the [usage guide](docs/usage.md) for the full walkthrough and [architecture](docs/architecture.md) for how the pieces fit. Three skills carry the method by default: `blender-anything` is the core workflow, `blender-precision` adds the measurement, contract, evidence-lock and blind-critic discipline (adapted from the MIT-licensed upstream `blender-modeling` skill), and `blender-craft` adds original craft guidance on form, proportion, material, lighting and review iteration. Setting `BLENDER_ANYTHING_SKILL_PACK=full` adds the optional original `blender-production` delivery skill. All are served by one manifest-driven provider in `skills/manifest.json`.

## Quick start

### Requirements

- **DSH 0.3.0-rc.3 through 0.4.x** (`engines.dsh: >=0.3.0-rc.3 <0.5.0-0`; the current DSH 0.4.0-rc.1 profile was reloaded and verified live with `engine catalog` and `run doctor`; 0.3.0-rc.3 compatibility was recorded earlier).
- **Blender 5.2.x–5.3.x** — tested with 5.2.1 LTS and 5.3.1. Blender 4.x is not validated.
- **Python 3.10+** with `Pillow` and `NumPy`.
- **Video:** **ffmpeg** (preferred; **ffprobe** recommended for exact metadata) or the optional `opencv-python-headless` fallback. Images work without either.
- **No addon required:** the bundled precision runtime is Python-only and is included under `vendor/`; the upstream GPL Blender addon is not bundled. Optionally, an installed compatible runtime (for example `dsh-blender-plugin/blender/python`) can be shared via `BLENDER_ANYTHING_ENGINE_RUNTIME`; the bundled runtime stays the default. [dsh-blender-plugin](https://github.com/sixtysevenlf/dsh-blender-plugin) remains an optional interactive GUI companion and is not a dependency.

Video decoding prefers ffmpeg. Put `ffmpeg` and (preferably) `ffprobe` on PATH, or set `FFMPEG_PATH` / `FFPROBE_PATH` (or `ffmpegPath` / `ffprobePath` in config). If ffmpeg is not found, `auto` falls back to OpenCV.

```sh
python -m pip install pillow numpy
# optional: OpenCV fallback when ffmpeg is not installed
python -m pip install opencv-python-headless
```

### Install the plugin

**1.0.0 is currently a local working tree, not a published release.** Install the repository source (the plugin is plain ESM JavaScript with no build step; `npm` is not used at runtime):

```sh
git clone https://github.com/wangxule/dsh-blender-anything.git
dsh plugin --profile <profile> add ./dsh-blender-anything
```

On DSH Desktop use **Plugins → Add plugin** and give it the repository URL or local checkout. After enabling, a new conversation gets the five `blender_anything_*` tools and three skills — `blender-anything`, `blender-precision` and `blender-craft`; setting `BLENDER_ANYTHING_SKILL_PACK=full` in the host environment additionally loads `blender-production`. A new conversation (or reload) is the simplest way to confirm registration. If you are updating a local checkout, re-enable the bundle row so the host recomposes it. In this repository's development setup the host's `plugin_manager` can install the same absolute directory.

The latest **published** tarball is still 0.7.1 and does not include the 0.8.0–1.0.0 features; use it only if you intentionally want that release:

```sh
dsh plugin --profile <profile> add https://github.com/wangxule/dsh-blender-anything/releases/download/v0.7.1/dsh-blender-anything-0.7.1.tgz
```

Check the environment first:

```text
blender_anything_run { action: "doctor" }
```

`doctor` reports Blender, Python, Pillow, NumPy, ffmpeg and ffprobe (with versions), the OpenCV fallback, the bundled scripts, and a **required `precisionEngine` check** that verifies the selected runtime: the vendored directory, all 186 files and tree digest by default, or the shared tree selected by `BLENDER_ANYTHING_ENGINE_RUNTIME`. Its detail shows `vendored` or `shared`. It returns `ok: true` only when the required checks pass; optional Sculta availability never lowers `ok`.

### Give it something to model

Attach or point to files in the prompt, tell the agent where to put the project, and include any real-world dimension you know:

> Model this desk lamp in Blender from `D:/refs/nook01` (four high-resolution stills and `orbit.mp4`). The base diameter is 176 mm. Use `D:/work/nook-lamp` as the project directory, compare against the references, declare a strict plan contract for the base dimensions and evidence, and export a GLB.

Or, for a mixed video/photo set:

> Rebuild this chair from `chair.mp4` and the two high-resolution close-ups. The seat is 480 mm wide. Use `D:/work/chair`. Tell me which parts are measured, estimated or guessed, keep an evidence lock, and show me the comparison sheet.

The agent will call `blender_anything_ingest`, read the generated sheets with `read_image`, write an evidence plan, write `build.py` (optionally using `ba_precision` or the selected runtime), iterate against comparison sheets, run independent review and export. You can follow the checklist at any time with `blender_anything_review {action: "status", project_dir}`; the result includes `contract` when a contract is declared and `state.readyForExport`.

## The five tools

| Tool | What it does |
| --- | --- |
| `blender_anything_ingest` | Create or extend a project from images and/or videos: extract keyframes, contact sheets and high-resolution detail crops; detect duplicate images; write `references/reference.json` and `EVIDENCE.md`. |
| `blender_anything_plan` | `action: "save"` validates the evidence plan (including `parts[].objects`, `buildInputs` and `contract`) and writes `plan.json` + `plan.md`; `action: "get"` reads and revalidates it. `action: "calibrate"` derives a 2D `px/mm` scale from known length(s) on one image plane; `action: "measure"` converts pixel pairs to millimetres with that calibration, optionally tagged `part` + `dimension`. Both return ready-to-paste plan evidence. |
| `blender_anything_engine` | `action: "catalog"` lists six families / 39 read-only operations (including `reference.planar_pose`); `action: "help"` returns signatures, modes, constraints and review-contract metadata; `action: "call"` runs one operation in a fresh headless Blender process. `call` requires `project_dir`, rejects output-path and file-selector arguments (including `manifest`), writes `evidence/engine/call-NN-<op>.json` and returns artifacts; its Result JSON is also printed inline (truncated at 6000 characters with a receipt pointer), and top-level `help` prints usage, family counts, `denyArgs` and `buildOnly`. Gate ops return a pass/fail verdict; analysis ops return completion and numbers only. It reads `scene.blend` read-only and checks its hash. It cannot create/edit geometry, materials, rigs, scenes or exports. |
| `blender_anything_run` | `action: "doctor"` checks the environment, seven bundled scripts and required runtime integrity for the selected (vendored or shared) runtime (shared failures are labelled); `"build"` runs the chosen `script` (default `build.py`), renders previews, runs automatic `audit_measure` + part-frame OBB measurement and build-stage contract `engineChecks`, and writes the evidence lock; `"render"` re-renders a saved scene and refreshes the lock's render slots when the lock iteration matches; `"export"` writes `.blend`, `.glb`, `manifest.json` and `REPORT.md` after enforcing any plan contract (including review-stage check receipts) and a GLB readback check; optional `"sculta"` calls an external CLI. `build` and `render` accept `engine` (`"workbench"` or `"eevee"`), `lookdev`, `qa_style` and local `lookdev_hdri`; `refcam` without `plan.camera` fails before Blender starts and `build.timeout_ms` must be an integer 1000–3600000. |
| `blender_anything_review` | `action: "compare"` builds a reference-vs-render sheet from `pairs` (or a render-only gallery without them), binds pairs/report/sheet to the current lock, and runs any review-stage contract checks; `action: "status"` returns the checklist, legacy acceptance checks, evaluated `contract` and next missing step (it marks a review from another build iteration stale, and an unmet advisory contract keeps `contract.ok=false` while the checklist item is ok and export is not blocked); `action: "preset"`/`"recipe"` dry-run/save/execute project-local workflows; `action: "ledger"` records P0–P3 defects in the cross-round registry; `action: "palette"` samples colours; `action: "critic_prepare"`/`"critic_record"` implement blind review with hidden control pairs and provenance; `action: "grade"` runs relative-only metrics; `action: "handoff"` writes numbered hashed team handoff snapshots (`reviews/handoffs/handoff-NN.json`/`.md`). |

Every tool returns a structured result with `ok`, `summary`, optional `warnings` and `nextSteps`. A Blender build or export failure is returned as `ok: false` with a log path and tail rather than a thrown error. Details and plan fields are in the [tool reference](skills/blender-anything/references/tool-reference.md), [plan guide](skills/blender-anything/references/plan-and-evidence.md) and [precision skill](skills/blender-precision/SKILL.md).

## Desk-lamp example

The repository includes an original, fully procedural reference pack in [`examples/desk-lamp`](examples/desk-lamp): four 1600 px stills (hero three-quarter, front, left profile, rear three-quarter) and a four-second 360° orbit video of the **NOOK 01** dome desk lamp. The pack, truth scene and renders are MIT-licensed and made only from code — no third-party textures, models or HDRIs.

![Reference-to-render comparison sheet from the desk-lamp example](assets/screenshots/02-compare-sheet.jpg)

*A comparison sheet produced by the workflow: the reference (or detail crop) on the left, the Blender preview on the right. The report also carries pixel statistics as rough diagnostics, not an accuracy score.*

- [`examples/desk-lamp/BRIEF.md`](examples/desk-lamp/BRIEF.md) — reference details, sizes, cameras and acceptance points.
- [`examples/desk-lamp/reference`](examples/desk-lamp/reference) and [`examples/desk-lamp/video`](examples/desk-lamp/video) — the inputs to give the agent.
- [`examples/desk-lamp/solution`](examples/desk-lamp/solution) — an example plan and build script.
- [`examples/desk-lamp/truth`](examples/desk-lamp/truth) — the source Blender scene and render scripts used to create the reference pack (for comparison only; don't hand it to the modeling agent as reference).

Run the complete pipeline on a temporary project with:

```sh
BLENDER_PATH=/path/to/blender npm run test:e2e
BLENDER_PATH=/path/to/blender npm run test:e2e:precision   # contract, lock, critic controls, strict export, stale input
```

## Configuration

All fields are optional. They belong in the bundle's config row in your profile's cordis patch (or whatever config UI the host exposes for plugin rows).

| Field | Default | Purpose |
| --- | --- | --- |
| `blenderPath` | empty → auto | Explicit Blender executable path. Env: `BLENDER_ANYTHING_BLENDER` or `BLENDER_PATH`. |
| `pythonPath` | empty → auto | Explicit Python 3.10+ interpreter. Env: `BLENDER_ANYTHING_PYTHON` or `PYTHON`. |
| `ffmpegPath` | empty → auto | Explicit ffmpeg executable. Env: `FFMPEG_PATH` or `BLENDER_ANYTHING_FFMPEG`. |
| `ffprobePath` | empty → auto | Explicit ffprobe executable; optional for ffmpeg metadata. Env: `FFPROBE_PATH` or `BLENDER_ANYTHING_FFPROBE`. |
| `scultaPath` | empty → auto | Optional external Sculta CLI path (GPL-3.0-or-later; not bundled). Env: `SCULTA_PATH`; also searches PATH. `BA_SCULTA_DISABLE=1` forces off. |
| `scultaTimeoutSeconds` | `120` | Timeout for one optional `action=sculta` run (10–3600 s). |
| `videoBackend` | `auto` | Video decoder: `auto` (ffmpeg first, OpenCV fallback), `ffmpeg`, or `opencv`. |
| `videoSampleFps` | `1` | Target sampled video frames per second before `maxVideoFrames` caps the result (0.1–30). Raise it for denser short-video sampling. |
| `maxVideoFrames` | `12` | Maximum video keyframes per video (1–60). |
| `highResolutionMinEdge` | `1600` | Longest-side threshold for high-resolution treatment and detail crops. |
| `blenderTimeoutSeconds` | `480` | One build or render timeout. |
| `renderSize` | `800` | Square preview size in pixels (256–2048). |
| `renderViews` | `front, right, back, iso` | Default views. Also supported: `left`, `top`, `iso_back`, `refcam` (requires `plan.camera`). |
| `renderEngine` | `workbench` | Preview engine: `workbench` (material viewport colours) or `eevee` (scene materials, textures, world and lights; adds temporary lights/world when missing). |
| `renderLookdev` | `false` | Default the optional lookdev studio rig (temporary three-point area lights, neutral world/floor) on. It implies EEVEE for that render; per-call `lookdev` overrides it. |

```yaml
- id: dsh-blender-anything
  name: dsh-blender-anything
  config:
    blenderPath: 'D:\tool\Blender 5.3\blender.exe'
    renderSize: 800
```

Environment-only switches (not config fields; the shared runtime is env-only by design):

| Variable | Default | Purpose |
| --- | --- | --- |
| `BLENDER_ANYTHING_ENGINE_RUNTIME` | unset → bundled `vendor/python` | Optional shared precision-runtime root containing `dsh_blender_runtime`, or the package directory itself (for example an installed `dsh-blender-plugin/blender/python`). Provenance records `source: "shared"`, absolute `runtimePath`, source tree digest (excluding `__pycache__`/`.pyc`/`.pyo`; recomputed when files change in place), `fileCount`, `kernelVersion`, `license: null` (not asserted for an unverified shared tree), `manifestSha256: null` and `sourcePackage: "shared-runtime"`; a relative value resolves against the repository root, not the caller's cwd. The evidence lock seals the selected runtime. Unset to return to the bundled runtime; an invalid path fails with a direct remedy. |
| `BLENDER_ANYTHING_SKILL_PACK` | unset → three skills | Comma-separated pack tokens; `full` (exact match; e.g. `full` or `full,other`) loads the optional `blender-production` skill (rank 604). It affects skill discovery only, not tools or project behavior. Malformed pack fields are isolated with warnings. |

Invalid config values fail loudly when the bundle loads. Empty paths auto-discover from environment, PATH, a project `.venv`, and common Windows/macOS/Linux install locations; ffmpeg also follows `FFMPEG_PATH` / `FFPROBE_PATH`, and a configured path that is missing fails doctor/ingest.
`renderEngine` sets the default for `build` and `render`; pass `engine` to `blender_anything_run` to override it for one call. `renderLookdev` defaults the temporary lookdev studio rig; pass `lookdev: true/false` to override it for one call (lookdev implies EEVEE and hides scene lights/world only for that render). `blender_anything_ingest` accepts `max_video_frames` (1–60) and `video_sample_fps` (0.1–30) for one-call overrides of `maxVideoFrames` and `videoSampleFps`. `videoBackend` chooses the video decoder; each video source records the one actually used. Mutating actions append compact events to `project.json.timeline`; `review action=status` returns recent events and a build-script hash comparison.

## What it is not

- **Not photogrammetry or multi-view reconstruction.** DSH's model reads the images and writes the build script. The workflow does not solve multi-view camera trajectories or reconstruct surfaces from pixels. Calibration is a 2D image-plane ruler only; `reference.planar_pose` adds a bounded single-view planar homography/pose solve (planar `Z=0` targets, complete intrinsics required for pose, no distortion/skew/principal-point solving, never writes `plan.camera`).
- **Not one-click or guaranteed accurate.** It is a disciplined workflow: ingest, read, calibrate, plan, build, compare, fix, lock, export. Unseen backs, interiors and joints are guesses; they should be labelled that way. It fits furniture, lamps, hard-surface objects, rooms and facades better than foliage, water, smoke, crowds or fine cloth.
- **Not a quality score.** Legacy acceptance checks workflow evidence; `plan.contract` checks only the dimensions and checks it explicitly lists. A passing contract does not prove unlisted material, colour, lighting or artistic quality. Built dimensions use world-axis AABBs for parts without `rotation_deg`; parts that declare `rotation_deg` can use the declared part-frame box (`builtDimensionsMode`, default `auto`), which is not a minimum-volume OBB and depends on that declared frame.
- **Not a GUI bridge.** No addon, no viewport streaming. Preview renders are auto-framed orthographic images — Workbench by default, or EEVEE with `renderEngine: eevee` / `engine: "eevee"` — not reference-camera matches. `dsh-blender-plugin` remains the optional interactive companion, and its Python runtime can optionally be shared via `BLENDER_ANYTHING_ENGINE_RUNTIME`.
- **No telemetry and no network client.** Reference media stays in the project; the active DSH model reads generated sheets through DSH's `read_image`. Build scripts are arbitrary local Python and run with your user permissions; review them as you would any generated code.

## Roadmap and release state

v0.9 and v1.0 are **implemented in this 1.0.0 working tree**; the v0.9 features shipped inside 1.0.0 (no 0.9.0 release exists):

- **v0.9 delivered:** part-frame OBB measurement (`builtDimensionsMode`), review-stage contract checks (`visualreport_report` on a bound pair), team handoff (`review action=handoff`), and the `blender-craft` skill.
- **v1.0 delivered:** opt-in shared runtime (`BLENDER_ANYTHING_ENGINE_RUNTIME`), planar camera pose (`reference.planar_pose`), known-truth benchmark (`npm run benchmark`), the optional `full` skill pack with `blender-production`, and release metadata/docs/tests.

Possible next directions (not implemented; no dates promised): more review-contract-enabled operations and multi-check review gates; multi-view camera/SfM and real lens-distortion calibration (external tools such as COLMAP remain the documented path); a controlled benchmark across Blender versions and a two-plugin head-to-head; broader shared-runtime compatibility coverage; and a larger production pack.

Not delivered in this working tree: an npm publication, a 1.0.0 tag/tarball or git commit, an updated external catalog PR, or a controlled benchmark across Blender versions. The optional Sculta adapter is a user-installed GPL CLI and is never bundled; the vendored runtime is BSD-3 Python only, with no GPL addon.

## Project outputs

```text
<project_dir>/
  references/         reference.json, EVIDENCE.md, contact-sheets/, frames/, closeups/, grids/, calibrations.json, measurements.json
  plan.json, plan.md  evidence-backed plan, including optional objects/buildInputs/contract
  build.py            reproducible bpy build script (may use ba_precision or the selected runtime)
  scene.blend         latest successful build
  renders/iter-NN/    preview PNGs + report.json
  reviews/            compare-NN.jpg/.json, render-sheet-NN.jpg/.json, critic-NN/, critic-provenance.json, critic-verdicts.json, iterations.json, engine/, handoffs/
  evidence/lock.json  evidence lock sealed after the latest successful build
  evidence/engine/    iter-NN-measure.json (world AABB + oriented part-frame extents), iter-NN-<check>.json build contract receipts, call-NN-<op>.json + call-NN-<op>/ engine receipts/artifacts
  runs/<runId>/       build/render/export logs + summary.json; build.py snapshot + script hash
  deliverables/       <slug>.blend, <slug>.glb, manifest.json, REPORT.md
```

Package-level bundled assets: `skills/manifest.json` drives the provider for the three default skills (`blender-anything`, `blender-precision`, `blender-craft`) and the optional `blender-production` full-pack skill; `vendor/python/dsh_blender_runtime/` is the 186-file BSD-3 runtime; `vendor/VENDOR.json` records every file hash and the tree digest; `vendor/licenses/` keeps the upstream license; `skills/blender-precision/LICENSE` and `NOTICE.md` keep the MIT provenance of the adapted precision skill; `skills/blender-craft/NOTICE.md` and `skills/blender-production/NOTICE.md` record their original MIT authorship.

## Documentation

- [Usage guide](docs/usage.md) — install, config, contracts, OBB, review-stage gates, handoff, shared runtime, planar pose, evidence locks, engine calls, critic controls, ledger registry, recovery and test commands.
- [Architecture](docs/architecture.md) — modules, DSH integration, v0.8–v1.0 data flow, contract evaluation, lock verification, runtime selection and safety boundaries.
- [v0.9–v1.0 development plan (completed)](docs/v0.9-v1.0-plan.md) — milestone-by-milestone record of OBB, review-stage checks, handoff, craft/full pack, shared runtime, planar pose and benchmark.
- [Verification record](docs/verification.md) — what was actually run, including the 1.0.0 addendum and the earlier 0.8.0 addenda.
- [Testing guide](docs/testing.md) — test layers, precision E2E, commands and known gaps.
- [Development plan (0.3+)](docs/development-plan.md) — earlier FFmpeg/`blender-anything` findings and long-range modeling roadmap.
- [External reconstruction and camera-solve inputs](docs/external-tools.md) — provenance rules for external derived assets, the built-in planar-pose boundary and tool/license notes.
- [Prior art](docs/prior-art.md) — what Blender Anything learned from blender-anything and dsh-blender-plugin.
- [Market submission notes](docs/market-submission.md) — dsh-market / awesome-dsh-plugin listing checklist, historical release records and the 1.0.0 local-worktree entry.
- `skills/blender-anything/` — core workflow skill and references ([plan/evidence](skills/blender-anything/references/plan-and-evidence.md), [build guide](skills/blender-anything/references/build-guide.md), [review checklist](skills/blender-anything/references/review-checklist.md), [tool reference](skills/blender-anything/references/tool-reference.md), [PBR values / QA](skills/blender-anything/references/pbr-values.md), [optional Sculta](skills/blender-anything/references/sculta-optional.md)).
- `skills/blender-precision/` — precision skill adapted from the MIT-licensed upstream `blender-modeling` method skill: [SKILL.md](skills/blender-precision/SKILL.md), references, helpers, [LICENSE](skills/blender-precision/LICENSE) and [NOTICE](skills/blender-precision/NOTICE.md).
- `skills/blender-craft/` — original craft skill: [SKILL.md](skills/blender-craft/SKILL.md), [form and proportion](skills/blender-craft/references/form-and-proportion.md), [surface and material](skills/blender-craft/references/surface-and-material.md), [lighting and presentation](skills/blender-craft/references/lighting-and-presentation.md), [review and iteration](skills/blender-craft/references/review-iteration.md) and [NOTICE](skills/blender-craft/NOTICE.md).
- `skills/blender-production/` — optional full-pack production skill: [SKILL.md](skills/blender-production/SKILL.md), [render and materials](skills/blender-production/references/render-and-materials.md), [export and readback](skills/blender-production/references/export-and-readback.md), [handoff and team](skills/blender-production/references/handoff-and-team.md) and [NOTICE](skills/blender-production/NOTICE.md); loaded only when `BLENDER_ANYTHING_SKILL_PACK=full`.
- [Skill integration notes](docs/skill-integration-plan.md) — the earlier skill evaluation and the accepted optional external Sculta boundary.
- [Blender 5.3.1 compatibility and open-source survey](docs/open-source-survey-2026-12-28.md) — verified 5.3.1 support plus candidates evaluated for absorption, with a 1.0.0 postscript.
- [Precision comparison and optimization record (2026-12-29)](docs/precision-comparison-2026-12-29.md) — how this plugin compares with dsh-blender-plugin for high-precision modeling, what was improved and what remains, with 0.8.0 and 1.0.0 postscripts.
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Changelog](CHANGELOG.md) · [License](LICENSE) · [Notice](NOTICE).

## Development

```sh
npm ci
npm run test:js                 # Node unit tests (contract, OBB, review checks, handoff, runtime, critic, ledger, engine, vendor, skills)
npm run test:py                 # Python media, compare, palette, grader, camera pose and real-Blender tests
npm run test:e2e                # desk-lamp ingest → plan → build → compare → export with real Blender
npm run test:e2e:precision      # contract/lock/review-stage/handoff/critic/strict-export/stale-input/tamper E2E
npm run benchmark               # known-truth yawed-cube OBB + planar-pose benchmark (.tmp/benchmark)
npm run validate                # package manifest, bundle patch, locale, icon, skill and required files
node scripts/vendor_engine.mjs --check   # verify vendored runtime against vendor/VENDOR.json
npm run optional:gltf -- <file.glb>      # optional Khronos glTF-Validator; soft-skips without the package
npm run optional:sculta -- --smoke       # optional Sculta spike; soft-skips when SCULTA_PATH is absent
```

Node 24 is needed for development; runtime uses only DSH's host modules and Node built-ins. The plugin source is plain ESM with no compile step. Python tests use Pillow and NumPy; they generate video fixtures with OpenCV and cover both ffmpeg and OpenCV decoding (ffmpeg-specific tests skip when ffmpeg is unavailable). The Blender tests need a real Blender 5.2 or 5.3 executable (`BLENDER_PATH`). The precision E2E additionally requires real Blender and exercises all seven declared contract checks plus the implicit `evidenceCurrent` check, a review-stage `visualreport_report` gate, the `handoff` snapshot and tampered review-receipt blocking; the optional full skill pack is exercised through `BLENDER_ANYTHING_SKILL_PACK=full`, and shared-runtime selection is covered by the unit suite (`runtime-shared`, including relative paths, `license:null`, in-place recompute and invalid paths). `npm run benchmark` adds a public planar-camera accuracy gate and records step timings. Current totals: **227 Node tests / 41 files (225 pass, 2 optional live-Sculta skipped, 0 fail)**, **132 Python tests OK (skipped=16 ffmpeg/ffprobe-only, including 24 camera-pose and 3 local-metrics tests)**, **128 validation checks**. See [docs/testing.md](docs/testing.md) for layers and known gaps.

## Credits and license

Blender Anything is MIT-licensed and is not a fork. It **includes** third-party source in clearly identified places:

- The unmodified BSD-3-Clause Python runtime `dsh_blender_runtime` 3.1.0-alpha.2.1 from [dsh-blender-plugin](https://github.com/sixtysevenlf/dsh-blender-plugin), vendored under `vendor/python/dsh_blender_runtime/` (186 files, code-point-sorted treeDigest `sha256:b1f1023d47fdd4ec55d216e38e2d476c4f90f3e1b8a88180ea2f85e20fc2de26`; `vendor/VENDOR.json` SHA-256 `ee44f4c119ccd612dff654894f65a605b677aa0560eb8df98c41632fb0168d55`), with its license under `vendor/licenses/` and its manifest in `vendor/VENDOR.json`. Earlier 0.8.0 docs recorded `e49604308…` before the manifest ordering was normalized by Unicode code point. The upstream GPL-3.0-or-later Blender addon is **not** bundled.
- The MIT-licensed upstream `blender-modeling` method skill (Copyright © 2026 sixtyseven67, itself derived from MIT projects), adapted and substantially rewritten as `skills/blender-precision/`; its upstream `LICENSE` and `NOTICE.md` are retained. Its helper files are copied from that MIT skill, not from the GPL addon.
- `skills/blender-craft/` and `skills/blender-production/` are original MIT-licensed bundled skills written for this project; their `NOTICE.md` files record that no GPL or unlicensed upstream text, scripts or assets were copied. `blender-production` loads only with `BLENDER_ANYTHING_SKILL_PACK=full`.
- Design ideas from [blender-anything](https://github.com/TiElixir/blender-anything) (MIT), [dsh-blender-studio](https://github.com/STARDUSTLC666/dsh-blender-studio) (MIT), [EL4CTEO/blender-skills](https://github.com/EL4CTEO/blender-skills) (MIT), [achimala/dream-loop](https://github.com/achimala/dream-loop) (MIT) and the DSH integration conventions of dsh-blender-plugin (BSD-3-Clause).
- The optional Sculta CLI is GPL-3.0-or-later, user-installed and never bundled or downloaded.

See [NOTICE](NOTICE), [docs/prior-art.md](docs/prior-art.md), [skills/blender-precision/NOTICE.md](skills/blender-precision/NOTICE.md) and [vendor/VENDOR.json](vendor/VENDOR.json) for details.

Blender is a trademark of the Blender Foundation. This project is not affiliated with or endorsed by the Blender Foundation.
