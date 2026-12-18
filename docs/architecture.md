# Architecture

`dsh-blender-anything` is a host-only DSH bundle. It registers one bundled skill (`blender-anything`) and four tools that orchestrate local Python and Blender processes. There is no browser UI, no server, no telemetry and no network client.

## Data flow

```mermaid
flowchart LR
    A[Video / images] --> B[blender_anything_ingest]
    B --> C[references/: manifest, sheets, frames, closeups]
    C --> D[DSH model reads images via read_image]
    D --> E[blender_anything_plan]
    E --> F[plan.json + plan.md]
    F --> G[build.py written by the agent]
    G --> H[blender_anything_run action=build]
    H --> I[scene.blend + renders/iter-NN]
    I --> J[blender_anything_review action=compare]
    J --> K[reviews/compare-NN.jpg]
    K --> D
    I --> L[blender_anything_run action=export]
    L --> M[deliverables/: .blend, .glb, manifest, REPORT.md]
```

Every loop goes back through the model: tools prepare evidence and run deterministic local work, but the judgement about shape, scale and similarity is made by the reading model. The tools never pretend that a pixel statistic is an accuracy measurement.

## Components

| Module | Responsibility |
| --- | --- |
| `src/index.js` | DSH entry: exports `name`, `inject`, `Config`, `apply`. Validates config, registers the skill and four tools as effects. |
| `src/config.js` | Defaults and validation for the plugin config row. Used with or without Schemastery. |
| `src/tools.js` | `defineTool` definitions, parameter schemas, canonical results and text renderers. |
| `src/media.js` | Calls `scripts/ba_media.py`, normalizes paths/counts, updates `project.json`. |
| `src/plan.js` | Validates the evidence plan and renders `plan.md`. |
| `src/project.js` | Project directory layout and durable `project.json` state. |
| `src/journal.js` | Compact project timeline (`project.json.timeline`) and build-script SHA-256 / snapshot state helpers. |
| `src/blender.js` | Discovers Blender/Python; runs doctor, build, inspect/render (incl. optional lookdev rig and local HDRI, clay/wire QA passes) and export with GLB readback; snapshots the build script and writes run logs and delivery files. |
| `src/review.js` | Resolves reference/render pairs (including explicit masks), calls `ba_compare.py`, updates review state, implements status (including the meshAudit checklist item, plan bounds fields, reference lookup for paginated sheets and grids). |
| `src/audit.js` | Weak plan-dimensions-vs-build-bounds reconciliation used by status (`consistent` / `partial` / `check` / `unavailable`). |
| `src/acceptance.js` | Deterministic workflow acceptance checks (plan, build/sha match, Mesh QA, review after build, export after review, GLB readback). |
| `src/preset.js` | review-preset.json schema validation, dry-run prerequisite planning and stopOnError step execution. |
| `src/recipe.js` | Copyable review-recipe.json validation and dry-run planning with an optional build step and refcam prerequisite checks. |
| `src/build-lock.js` | Project-local `.build.lock` O_EXCL acquisition, stale threshold, token-checked release and BUILD_BUSY. |
| `src/iteration-ledger.js` | reviews/iterations.json P0–P3 defect ledger, validation, stop advice and status summary. |
| `src/palette.js` | Runs `ba_palette.py`, normalizes regions/swatches and writes `reviews/palette-NN.json`; returns plan evidence suggestions without editing the plan. |
| `src/critic.js` | Builds immutable blind critic packets (images + rubric + manifest hashes), validates verdicts against manifest/evidence rules and records `reviews/critic-verdicts.json`. |
| `src/grader.js` | Runs optional `ba_grader.py`: deterministic SSIM by default, optional LPIPS/CLIP with soft-skip, writes report and same-pair cross-iteration history. |
| `src/sculta.js` | Optional external Sculta adapter (GPL-3.0-or-later CLI, never bundled): CLI discovery/probe, strict `eval` via argv, staging/publish, GLB readback and `project.latestSculta` state. |
| `scripts/optional-sculta.mjs` | Standalone optional probe/smoke spike; imports the shared discovery/probe from `src/sculta.js`. |
| `src/glb.js` | Dependency-free GLB container readback after export (header/chunks, scene/node/mesh/primitive/triangle/material counts). |
| `src/runtime.js` | Cross-platform executable discovery (Blender, Python, ffmpeg, ffprobe) and environment probing, including the effective video backend. |
| `src/process.js` | Spawn helper with timeout, abort signal propagation, output capture and log writing. |
| `src/skill.js` | Reads the bundled `SKILL.md` and registers a DSH 0.3 skill provider. |
| `scripts/ba_media.py` | Pillow/NumPy media ingest with ffmpeg-first video decoding (ffprobe metadata when available; OpenCV fallback): single-pass target extraction with per-target fallback, source PTS + VFR metadata, paginated contact sheets (18/page), optional edge frames and 100px measurement grids, videoSampleFps sampling, 2×2 high-resolution crops, dHash duplicate groups, `reference.json` + `EVIDENCE.md`. |
| `scripts/ba_blender.py` | Runs inside Blender: clean `build`, scene inspection incl. bmesh Mesh QA and advisory `qualityAudit`, auto-framed Workbench or EEVEE previews (optional temporary lookdev studio rig / local HDRI), clay/wire QA passes, GLB export. |
| `scripts/ba_compare.py` | Pillow/NumPy/OpenCV comparison sheets and render galleries with heuristic pixel diagnostics and conservative bbox-normalized silhouette metrics/overlays, including explicit referenceMask/renderMask inputs. |
| `scripts/ba_palette.py` | Pillow median-RGB / dominant-swatch sampler with sRGB→linear conversion, uniformity, Principled base-colour suggestions and plan evidence snippets. |
| `scripts/ba_grader.py` | Optional relative-only grader: Pillow/NumPy SSIM always; LPIPS/CLIP only when explicitly requested and importable; same-pair cross-iteration history. |

## DSH integration

- **Bundle manifest:** `package.json` declares `dsh.bundle.patch: ./cordis.patch.yml`. The patch inserts `id: dsh-blender-anything`, `name: dsh-blender-anything`, `config: {}`. `engines.dsh` allows `>=0.3.0-rc.3 <0.4.0-0`.
- **Host plugin shape:** `src/index.js` exports `name`, `inject: ['tools']`, `Config`, `apply`; it uses no default export. `apply` registers each tool with `ctx.effect(() => ctx.tools.register(tool), ...)` so unload/HMR removes it.
- **Config:** `Config` is a Schemastery schema when the host supplies `@deepseek-ai/schemastery`; `normalizeConfig` always validates again, so behavior is the same in hosts without the optional package. Invalid values fail at load with a message naming the field.
- **Bundled skill:** `registerBundledSkill` uses `ctx.inject(['skills'], ...)` and registers a provider (`name: dsh-blender-anything`, rank 601) whose only skill is `blender-anything`. The skill has a directory `resourceBase` so its reference files resolve. If the skill registry is absent, tools still register.
- **Tool definitions:** all four tools have typed parameters and a shared result schema (`ok`, `summary`, optional `nextSteps`/`warnings`, plus `additionalProperties: true` for tool-specific data). They use `exec.signal` for cancellation. Expected workflow failures return an `ok: false` canonical result; malformed inputs throw, so DSH shows an error result.
- **PTC and native:** DSH's PTC root exposes the same tools as `await tools.blender_anything_*(...)`; in native mode the output renderers produce readable text with the same paths. No specialized client card is provided, so DSH's generic tool row is used.
- **Video decoder selection:** `videoBackend` is `auto` by default. `auto` uses ffmpeg when found (plus ffprobe for fps, duration, frame count and rotation metadata), otherwise the OpenCV fallback. `ffmpeg` and `opencv` force one path; a forced ffmpeg that is missing fails with a clear message. In `auto`, a failed ffprobe tries ffmpeg's metadata banner and a failed ffmpeg probe/extraction retries the file with OpenCV (recording `fallbackFrom` + a warning). Sampling uses `nFrames = min(maxVideoFrames, ceil(durationSeconds × videoSampleFps))`; the stream duration beats a longer container duration, and a missing tail frame retries a couple of source frames back. Each video source records the decoder actually used as `videoBackend` plus optional time/colour metadata.
- **No extra dependencies:** runtime uses Node built-ins and the host-provided `@deepseek-ai/dsh-tools`; no npm packages are installed at runtime.

## Project directory

`project_dir` is created by ingestion and is the only place project artifacts are written.

```text
<project_dir>/
  project.json                 # title, iteration, latest build/review/deliverables, timeline (durable state)
  references/
    reference.json             # source ids, frame ids, detail crops, videoBackend, counts, warnings
    EVIDENCE.md                # human-readable evidence ledger
    contact-sheets/images.jpg  # labelled overview of all images (when images exist)
    contact-sheets/video-01.jpg
    frames/video-01/frame-01.jpg ...
    closeups/image-01-detail-01.jpg ...   # only for high-resolution images
    originals?                 # not copied: source paths remain in reference.json
  plan.json / plan.md          # evidence-backed plan
  build.py                     # agent-authored reproducible build script
  scene.blend                  # result of the latest successful build
  renders/iter-01/{front,right,back,iso}.png + report.json
  reviews/compare-01.jpg + .json | render-sheet-01.jpg + .json
  runs/<runId>/*.log + summary.json + build.py snapshot
  deliverables/<slug>.blend, <slug>.glb, manifest.json, REPORT.md
```

`references/reference.json` keeps absolute source paths so a project can be resumed. Reference PNG/JPG/video files are not copied; derived frames and sheets live in the project and survive independently. The plugin never writes outside the project directory except reading the inputs and running the configured executables.

## Timeline and build-script snapshots

- `project.json.timeline` is a compact append-only journal (last 200 events). Mutating tool actions record `id`, `seq`, `at`, `kind`, `ok`, `summary`, optional `runId` / `iteration` / `durationMs` and a small `data` payload. Kinds are `ingest`, `plan`, `build`, `render`, `compare`, `export`, `ledger`, `sculta`. Failed actions record `ok: false`; read-only `status`, `plan get` and `doctor` calls do not append. Legacy projects without a timeline are read as empty. `recordTimelineEvent` is best-effort: a journal write failure never changes the action result.
- Every build copies the script that ran to `runs/<runId>/<script name>` (normally `build.py`) before Blender starts and stores `scriptSha256` and `scriptSnapshot` in `latestBuild` and the build result (the result's `scriptSnapshot` is absolute; the persisted one is project-relative).
- `review action=status` includes the last 10 events (`timeline`), `state.timelineTotal` and `state.buildScript` (`exists`, `sha256`, `latestBuildSha256`, `changed`). If `build.py` changed since the latest successful build, it adds a stale-script warning; it does not block export.

## Review presets, acceptance, build lock and iteration ledger (0.4.0)

`review-preset.json` is project-local (schemaVersion 1, max 12 steps) with only deterministic step actions: `compare` (1–6 pairs), `render_views` (views/size/engine/lookdev) and `export` (basename). `src/preset.js` validates it strictly, produces a dry-run plan (`steps[].ready/missing`) without writing anything, and `review action=preset` either saves + runs it (when a preset object is supplied) or loads the existing file. All prerequisites are checked before the first step; unresolved tokens or a missing `scene.blend` return `PRESET_NOT_READY`. `executeReviewPreset` keeps `stopOnError` semantics and each executed step records its normal timeline event. `review action=status` derives `acceptance` from the timeline plus latest state (`plan`, `buildMatchesScript`, `meshAudit`, `reviewAfterBuild`, `exportAfterReview`, `glbReadback`) with no numeric score; a newer compare invalidates `exportAfterReview` until the next export. `review action=ledger` writes `reviews/iterations.json` via `src/iteration-ledger.js`: P0–P3 defects with required evidence, per-iteration replace semantics, priority/open counts and heuristic stop advice (`p0-p1-clear`, `no-p0-p1-progress`, `continue`); status exposes `state.iterationLedger`.

The build action takes `<project>/.build.lock` after validating options and before creating its run directory: `fs.open(..., 'wx')` writes `{pid, token, acquiredAt}`. A fresh lock makes a second build return `ok:false, code:"BUILD_BUSY"` (no iteration, no scene change); a lock older than `2 × blenderTimeoutSeconds` (min 60 s) is reclaimed; `finally` releases only the lock with its own token. The lock is advisory process-local coordination, not a cross-machine lock.

## Reference camera and copyable recipes (0.5.0)

`plan.camera` is optional: `{position_m, look_at_m, focal_length_mm, sensor_width_mm?, confidence, source, notes?}`. `validatePlan` requires finite vectors, focal 8–300 (sensor 4–100), a confidence label and a non-empty source; `renderPlanMarkdown` prints a Reference camera section. `refcam` is appended to `VIEWS`. When `views` includes `refcam`, Node reads `plan.camera` and passes it as `--refcam-json`; `ba_blender.py` validates it (`_parse_refcam`), uses a PERSP camera at the given position/look-at/lens, records `camera.type: "PERSP"`, lens/sensor/lookAt/source/confidence in the view entry and `refcam` in the report. It fails clearly if the camera block is missing. `refcam` is an explicit, uncalibrated estimate — never a solved same-camera claim.

`review-recipe.json` is the copyable counterpart of a review preset: schemaVersion 1, max 12 steps, allowed actions `build`, `compare`, `render_views`, `export`. The `build` step accepts `script?`, `auto_render?`, `views?`, `size?`, `engine?`, `lookdev?`, `timeout_ms?`. `src/recipe.js` validates and plans it: a ready build step makes `scene.blend` and auto-rendered views available to later steps; missing build script/scene/plan.camera are shown in `steps[].missing`. `review action=recipe` mirrors the preset dry-run/save/execute flow (`RECIPE_NOT_READY`, stopOnError, per-step timeline events). Recipes read only files inside the project; copying `review-recipe.json` is the cross-project import.

## Video P2, QA depth and review depth (0.6.0)

**Video ingest.** `ba_media.py` extracts all requested targets in one ffmpeg `split`/`trim`/`showinfo` invocation (`frameExtraction: "ffmpeg-single-pass"`), retaining the legacy per-target `-ss` path as a fallback (`ffmpeg-per-target-fallback`) with step-back semantics (`timeSeconds` stays the requested target; `seekSeconds` records the earlier seek; `timeConfidence` is `pts`/`seek`/`stepped`/`opencv-seek`/`opencv-sequential`). Actual PTS becomes `sourceTimeSeconds` when known. ffprobe/ffmpeg metadata captures avg/r frame rates and sets `variableFrameRate` when they differ >5%; OpenCV sources warn that timing is not PTS-verified. Contact sheets paginate at 18 cells: page 1 keeps `references/contact-sheets/video-01.jpg`, later pages are `video-01-02.jpg`, ...; every `videoSheets[]` entry has `page`, `pageCount`, `frameIds`. `includeEdges` adds first/last safe targets. `measurement_grid` adds `derived.grids` entries and 100px labelled coordinate images under `references/grids/`; grids are resolvable reference tokens and known plan evidence sources. `src/review.js` maps a video id to its first page, not the last, and maps each sheet/grid path.

**QA and lighting.** `stats.qualityAudit` is an advisory checks array (`empty-scene`, `no-mesh`, `no-materials`, `triangles-high` >2M, `triangles-zero`, `bounds-zero-size`, `bounds-scale`, `unlinked-objects`), its warnings prefixed `Quality audit:`. `qa_style` (`clay`/`wire`) runs Workbench QA passes producing `<style>-<view>` files/view names with `baseView`/`style`; `wire` makes temporary wireframe copies and leaves originals untouched; it conflicts with `lookdev`. `lookdev_hdri` is a local equirectangular image only (no network), loaded as the temporary lookdev world (area lights/floor remain), report under `lighting.lookdev.hdri`; decode failure soft-falls back. `src/palette.js` + `scripts/ba_palette.py` sample median/dominant colours with sRGB→linear, uniformity and suggested evidence; never edits `plan.json`.

**Review depth.** Explicit `referenceMask`/`renderMask` override the automatic mask per side (`maskSource: explicit-mask|mixed`) and are validated/Pillow-decoded in `ba_compare.py`; masks are bbox-normalized through the same 256×256 pipeline. `src/critic.js` writes immutable `reviews/critic-NN/` packets containing only copied images, `brief.md` (rubric) and a SHA-256 manifest; `critic_record` re-verifies hashes/file set and validates verdict evidence against packet files before writing `reviews/critic-verdicts.json`. `src/grader.js` + `ba_grader.py` compute SSIM by default and optional LPIPS/CLIP with soft-skip; reports and `reviews/grader-history.json` compare same pair key + same reference path only across strictly earlier iterations and are labelled relative-only with no threshold. `status` adds `criticReview` and `graderHistory`. Diagnostic review actions write their own review artifacts without changing plan/project timeline/acceptance.

**Provenance.** `plan.reconstruction` validates `kind` (`mesh`/`point-cloud`/`depth`/`camera-solve`/`other`), required `source`/`confidence`, optional `license` (warning if absent), `method`, project-relative `files`, `notes`, and renders a provenance section in plan.md. `docs/external-tools.md` defines the boundary. `scripts/optional-gltf-validator.mjs` is an optional Khronos validator wrapper that soft-skips without the package.

## Optional external Sculta backend (0.7.0)

`src/sculta.js` is an optional adapter for a separately installed GPL-3.0-or-later Sculta CLI. Nothing is vendored, downloaded, linked or added as a dependency: `findScultaCli` resolves `config.scultaPath` → `SCULTA_PATH` → PATH (with `BA_SCULTA_DISABLE=1` forcing off); `.mjs/.cjs/.js` CLIs run via `process.execPath`, native executables directly, and `.cmd/.bat` shims are rejected to avoid shell execution. `probeSculta` calls `--version` and feeds a top-level `sculta` object plus a non-required `sculta` check in `doctor`; `doctor.ok` is never affected by optional Sculta availability.

`blender_anything_run action=sculta {script, out?, timeout_ms?}` calls `scultaAction`: it validates a `.sculta` script inside the project (project-relative or absolute) and an `out` subset of `glb|png|svg` (non-empty, unique, must include `glb`), runs `sculta eval --strict --critique --scene` with no shell in `cwd=projectDir` (strict mode always; there is no `--no-strict` switch), and writes a unique `sculta/runs/<runId>/` with script snapshot + SHA-256, `sculta.log`, `summary.json`, and requested `model.glb`/`preview.png`/`blueprint.svg`. Outputs are staged and published only after exit 0, a successful `readGlbReadback` with `triangleCount > 0`, and presence of every requested file. Strict failure (exit 3), timeout, readback failure and missing outputs return `ok:false` with a `code`, keep log/summary but publish no outputs, and leave `project.latestSculta` unchanged. Success records `project.latestSculta` and a `sculta` timeline event with compact stats; `review action=status` exposes `state.sculta`. Sculta does not touch `scene.blend`, `deliverables/`, build lock or the six acceptance checks.

## Mesh QA and plan bounds (0.3.2)

`collect_scene_report()` adds a top-level `meshAudit` object. It is a read-only bmesh audit of each evaluated mesh (`eval_obj.to_mesh()` then `bmesh.from_mesh`), so modifiers are included and the scene is not rewritten. Per mesh it records `vertices`, `edges`, `faces`, `boundaryEdges`, `nonManifoldEdges`, `degenerateFaces` (area < 1e-10 m²), `looseVertices`, `nonFiniteVertices`, `closed`, `negativeVolume`, `negativeScale`, `materialSlots` and `emptyMaterialSlots`. The summary has `ok`, `topologyOk`, `checkedMeshObjects`, `counts`, `objects`, `warnings` and a note. `boundaryEdges` / `openSurfaceObjects` describe open surfaces and do not fail the audit; `ok` is also false when `missingImageTextures > 0`. Negative volume is judged only for closed manifold meshes via signed volume; per-face winding is not asserted.

Mesh QA warnings are appended to `stats.warnings`, so `build` reports them and `export` carries them into the manifest/report. `review action=status` adds a `meshAudit` checklist item (`state.meshAudit`) and, when plan and build exist, `state.planReconciliation` from `src/audit.js`. The reconciliation treats `dimensions_m` as a box, `position_m` as the part centre and ignores rotation; it compares the declared envelope only when every part has both fields (`level: consistent` when all per-axis ratios are 0.67–1.5, otherwise `check` with a warning). Missing dimensions/positions yield `partial`, missing bounds/dimensions `unavailable`; it is advisory and never blocks export.

## Silhouette diagnostics (0.3.1)

A pairs comparison also attempts a conservative foreground mask when each image's border reads as a uniform background. The first pass is the complement of border-connected near-background pixels; if its foreground is fragmented (largest component < 65% of the foreground), a border-seeded GrabCut pass is tried and reported as `maskSource: "grabcut-border-seeded"`. If neither pass is reliable, `available` is false. A valid mask is cropped to its bounding box, scaled uniformly into a 256×256 canvas and centred. The report adds `pairs[].silhouette` (`available`, `alignment: "bbox-normalized"`, `maskSource`, `iou`, `boundaryMeanPx`, `areaRatio`, `aspectDelta`, `referenceAspect`, `renderAspect`, `canvas`, and nested reference/render mask info). If the border is not uniform, `available` is false with a reason and no overlay is written.

With `--overlay-dir` (supplied by `review action=compare`), an overlay PNG is written for each available pair as `<sheet-stem>-silhouette-NN.png`: **grey = overlap, green = reference only, pink = render only**. The compare result exposes `silhouetteOverlays`, `silhouetteAvailablePairs` and a `silhouetteNote`. These are bbox-normalized shape diagnostics only — not same-camera alignment, not an accuracy score, and no threshold is applied. Gallery mode does not compute silhouettes.

## Lookdev studio rig (0.3.3)

`build` and `render` accept an optional `lookdev` boolean (config default `renderLookdev: false`). When true the render uses EEVEE + AgX with a temporary studio set-up: three **AREA** lights positioned from the current view's camera basis (key/fill/rim, energies and sizes scaled to the scene half-diagonal), a neutral flat world, and a large ground plane just below the visible bounds. Existing scene light objects are hidden and the scene world is swapped only while rendering; `_place_lookdev_lights` re-aims the three lights for every view. Cleanup restores the hidden scene lights, previous world and removes every temporary light, floor mesh/material and world; `scene.blend` is never saved from render. `report.json` adds `lookdev: true` and `lighting.lookdev` (bypassed scene light count/world, light list, backdrop); the render/build result and latestBuild carry `lookdev`; timeline events record it. Lookdev is a look preview, not reference-matched evidence and not persisted in the .blend.

## GLB readback (0.3.3)

After the glTF exporter writes the GLB, `exportAction` reads the container with `readGlbReadback` (header + JSON/BIN chunks) and stores a structural summary as `glbReadback` in the export result, manifest, delivery report (`## GLB readback`) and `project.deliverables`: glTF version, generator, scene/defaultScene, node/mesh/primitive counts, indexed triangle estimate, materials/textures/images, accessors/bufferViews and binary payload bytes. Readback failure or counts clearly below build stats (`meshCount`, `triangleCount`) produce warnings but do not fail export. It is a structural check, not a full glTF validator.

## Build, render and export mechanics

1. `buildAction` spawns `blender -b --factory-startup --python-exit-code 1 -P scripts/ba_blender.py -- build --script <project>/build.py --scene <project>/scene.blend --project-dir <project>`.
2. `ba_blender.py` empties the scene, injects `BA_PROJECT_DIR`, `BA_SCENE_PATH`, `BA_ITERATION`, runs `build.py` through `runpy`, saves `scene.blend`, computes stats and returns one `BA_RESULT` line.
3. On success the Node side runs `ba_blender.py render` (with `--engine`, default from `config.renderEngine`). It adds only a temporary orthographic camera, frames visible mesh bounds, applies the Workbench or EEVEE preview settings, and writes PNGs plus a report. Workbench sets material viewport colour; EEVEE preserves the scene's world/lights and adds a temporary world and key/fill/rim suns only when those are missing. The `.blend` is not modified by rendering.
4. `exportAction` copies `scene.blend` to `deliverables/` and runs the glTF exporter with `export_apply=True`, then writes the manifest and report from the plan, stats and warnings.
5. A non-zero Blender exit or missing scene returns `ok: false` with log path and tail; it does not throw. The failed build does not increment `iteration`.

## Evidence and truthfulness

The plan is the only place where confidence is assigned. Validation enforces unique IDs, a scale basis, at least one evidence item, at least one part, valid confidence labels, valid metric vector lengths and that each part references an existing evidence ID. Unknown reference source ids produce warnings rather than errors because a user may cite a written brief that is not an image. `export` records warnings when the plan or review is missing; it never invents a plan. `reviews/*.json` calls its image numbers *heuristic diagnostics*, not accuracy.

## Known boundaries

- No camera solve, SfM, photogrammetry, segmentation or texture reprojection. The model reads the images and authors `build.py`.
- Auto previews are orthographic and auto-framed, not aligned to reference cameras.
- The plugin is host-only and works for every DSH client through the generic tool UI; no custom UI card is included.
- Concurrency is per project: there is no lock; do not run two builds or reviews in the same project at the same time.
- The plugin relies on local Blender and Python. Video needs ffmpeg (preferred) or the OpenCV fallback; images need neither. `doctor` is the preflight and reports the effective video backend.
