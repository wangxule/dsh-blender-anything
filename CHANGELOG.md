# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.7.1] — 2026-12-18

### Fixed
- **Doctor probe cwd.** `doctor` no longer passes `project_dir` as the optional Sculta `--version` probe's cwd; a not-yet-created project directory can no longer make an available CLI look broken (`spawn ... ENOENT`).
- **Cancellation contract.** `action=sculta` now rejects with `signal.reason` when aborted before probing or during a run, matching the other actions, instead of returning a misleading `SCULTA_UNAVAILABLE` / `SCULTA_FAILED` result. Staging is removed on mid-run abort.
- **Windows npm discovery.** PATH discovery ignores npm's extensionless sh shim, prefers a native `sculta.exe`/`.com` or `.mjs` CLI, and turns `.cmd`/`.bat`/`.ps1` shims into an actionable diagnostic (point at `sculta.exe` or `node_modules/sculta-3d/bin/sculta.mjs`) instead of an ENOENT spawn failure. Explicit absolute script paths inside the project remain accepted; the `..` name false positive is fixed.
- **Sculta run integrity/duration.** Sculta runs the frozen `script.sculta` snapshot and hashes that snapshot, so `scriptSha256` matches what ran. Publish renames roll back published files if a later rename fails. Failed run results now include top-level `durationMs` (success already did), and timeline duration uses it.
- **Optional helper.** `optional-sculta.mjs` reports an explicit bad `--path` as exit 1 (not a skip), and `--smoke` requires non-empty PNG and SVG output as well as exit 0 + valid GLB readback (`outputBytes` recorded).

### Tests and docs
- Expanded Sculta fake-CLI tests: abort before/during the probe/run, `SCULTA_PATH` and PATH discovery (including Windows npm-shim diagnostics), strict failure after partial writes (staging cleanup), `SCULTA_FAILED` exit 1, zero-triangle GLB, `SCULTA_OUTPUT_MISSING`, snapshot execution, `durationMs` and doctor cwd. Node suite: **92 tests / 25 files — 90 pass, 2 optional live tests skipped without `SCULTA_PATH`**; both live tests pass with local Sculta 0.4.8-dev against the new independently written plate and shifted-Boolean examples.
- Replaced upstream-like Sculta example snippets with independently written plate/shifted-Boolean fixtures (GPL text boundary audit); fixed documentation around shim support, script path rules, doctor warning scope, the external-tool exception, and removed a broken out-of-repo research link.

## [0.7.0] — 2026-12-18

### Added
- **Optional external Sculta backend (GPL-3.0-or-later, opt-in, never bundled).** `blender_anything_run {action: "sculta", project_dir, script, out?, timeout_ms?}` runs a project-relative `.sculta` script through a separately installed Sculta CLI, always with `--strict --critique --scene`, and returns a verified GLB readback. `out` is a non-empty subset of `glb`/`png`/`svg` and must include `glb`; outputs live in `sculta/runs/<runId>/` with a script snapshot, log and summary. Success requires exit 0 + `glbReadback.ok` + `triangleCount > 0` + all requested files; strict/exit-3 failure, timeout, readback failure and missing outputs return `ok:false` with codes and publish no output files.
- **Config / doctor / state.** New `scultaPath` (empty = `SCULTA_PATH` then PATH; `BA_SCULTA_DISABLE=1` forces off) and `scultaTimeoutSeconds` (default 120). `doctor` adds top-level `sculta` availability and a non-required `sculta` check without changing `doctor.ok`; `sculta` joins the timeline kinds; success stores `project.latestSculta` and `status.state.sculta`. The six-check acceptance and deliverables are unchanged.
- **Skill and docs.** New original `skills/blender-anything/references/sculta-optional.md` (when/when not to use, config, action, artifacts, failure codes, GPL boundary); updated SKILL, tool-reference, README/README.zh, usage, architecture, testing, development-plan and skill-integration-plan; NOTICE records the external GPL relationship (no code copied).
- **Tests:** new `tests/js/sculta.test.mjs` (6 fake-CLI tests: probe, strict success/readback/state/timeline, out subset validation, strict exit-3 no-outputs, timeout/readback/unavailable, doctor optional) and optional `tests/js/sculta-live.test.mjs` (2 tests, skipped without `SCULTA_PATH`); config/schema assertions. No new npm or Python dependency; no Sculta code vendored.

## [0.6.0] — 2026-12-18

### Added — video P2 depth
- **Single-pass FFmpeg extraction** for all video targets (split/trim/showinfo), with the legacy per-target `-ss` path as a fallback; `frameExtraction` records which path ran and timing keeps the midpoint/safe-limit contract.
- **Actual source PTS.** `timeSeconds` stays the requested target; `timeConfidence` (`pts`/`seek`/`stepped`/`opencv-seek`/`opencv-sequential`) says how the frame was obtained and `sourceTimeSeconds` records actual PTS when known (`seekSeconds` for stepped fallback).
- **VFR metadata and warnings**: `avgFrameRate`, `rFrameRate`, `variableFrameRate` (warning when rates differ >5%), and an OpenCV timing-not-PTS-verified warning.
- **Contact-sheet pagination**: 18 cells per page; page 1 keeps `references/contact-sheets/video-01.jpg`, later pages `video-01-02.jpg`, …; every sheet has `page`, `pageCount`, `frameIds`. Review lookup maps a video id to its first page and exposes grid references.
- **`include_edges`** adds first/last video targets. **`measurement_grid`** writes 100px labelled coordinate grids under `references/grids/` and `derived.grids` entries usable as evidence ids.

### Added — QA and lighting depth
- **PBR reference and helper**: `skills/blender-anything/references/pbr-values.md` (linear vs sRGB, metals/dielectrics, transmission/emission, palette/QA/HDRI guidance) and build-template `srgb_to_linear`/`hex_to_linear` plus material transmission/emission parameters.
- **Reference palette sampler** `review action=palette`: median RGB from normalized regions and/or dominant non-background swatches; sRGB→linear, suggested base colour/roughness, uniformity, plan-evidence snippets; writes `reviews/palette-NN.json`, never edits plan.json.
- **Clay/wire QA passes** `qa_style: "clay"|"wire"`: style-prefixed views (`clay-iso`, `wire-iso`), workbench forced, conflict with lookdev rejected, normal renders not overwritten.
- **Advisory quality audit** `stats.qualityAudit`: empty scene/mesh, no materials, triangle-high/zero, bad bounds, unlinked objects; warnings prefixed and never blocking/scoring.
- **Optional local-HDRI lookdev** `lookdev_hdri`: local equirectangular file (no network), only temporary world swapped, report fields and soft decode fallback.

### Added — review depth and provenance
- **Explicit silhouette masks** `referenceMask`/`renderMask` in compare pairs; validated alpha/luma masks override auto per side (`explicit-mask` / `mixed`), size mismatch warning; same bbox-normalized pipeline.
- **Blind independent critic**: `review action=critic_prepare` writes immutable `reviews/critic-NN/` packets (pictures + rubric + hashes only; no labels/plan/ledger); `critic_record` validates packet-local evidence and stores `reviews/critic-verdicts.json`.
- **Optional relative-only grader** `review action=grade`: SSIM default (Pillow/NumPy), LPIPS/CLIP only when requested and installed (otherwise soft-skipped), same-pair across-iteration comparisons/history; no fidelity label or threshold, never a gate.
- **External provenance**: optional `plan.reconstruction` (kind/source/confidence/license/method/files/notes) validation and Markdown; `docs/external-tools.md`; optional `scripts/optional-gltf-validator.mjs` (soft-skip without `gltf-validator`) and `npm run optional:gltf`.
- Status now exposes `criticReview` and `graderHistory`; diagnostic review actions write their own review artifacts without changing plan/project timeline/acceptance.

### Verification
- Node **79** tests across 22 files; Python **105** tests (40 media, 16 compare, 29 Blender, 14 palette, 6 grader) in ~120 s; `npm run validate` 128 passed.
- E2E adds qualityAudit, clay/wire QA renders, palette sampling (plan untouched), SSIM grader history and a blind critic packet + recorded verdict, plus all prior 0.4.x/0.5.x checks (refcam, recipe, preset, ledger, BUILD_BUSY).
- Docs updated: READMEs, usage, architecture (new palette/critic/grader modules), testing, tool reference, SKILL, review checklist, plan-and-evidence, development plan, external-tools, NOTICE.

## [0.5.0] — 2026-12-18

### Added
- **Copyable review recipe (`review-recipe.json`).** `blender_anything_review {action: "recipe"}` shares the preset dry-run/save/load/stopOnError flow but allows an optional `build` step. Steps: `build` (script?/auto_render?/views?/size?/engine?/lookdev?/timeout_ms?), `compare`, `render_views`, `export`; schemaVersion 1, max 12 steps. `dry_run` reports missing build script/scene/camera/refs without writing; a build step makes its scene and auto-rendered views available to later steps in the plan; not ready returns `code:"RECIPE_NOT_READY"`. Copying the JSON file into another project is the import mechanism — no global directory or cross-project reads.
- **Optional reference camera.** `plan.camera` — `{position_m, look_at_m, focal_length_mm, sensor_width_mm?, confidence, source, notes?}` — is validated by `validatePlan` and rendered in plan.md. When present, `views: ["refcam"]` renders a perspective view from the camera; missing camera gives a clear error and preset/recipe dry-run reports `plan.camera` as missing. View entries include `type: "PERSP"`, lens, sensor, lookAt, source and confidence; reports record `refcam`.
- Tests: recipe validation, cross-project dry-run consistency, projected build views and refcam prerequisite (3); plan camera validation/Markdown (1); Blender refcam perspective + missing-camera failure (2); E2E refcam and a real recipe build → compare → export (iteration 2). Total: Node 54 tests / 16 files; Python 58 tests.
- Docs: README/README.zh, usage, architecture (new src/recipe.js), testing, tool reference, plan-and-evidence, review checklist, SKILL and development-plan; desk-lamp example plan gains an estimated reference camera.

## [0.4.0] — 2026-12-18

### Added
- **Project-local review preset (`review-preset.json`).** `blender_anything_review {action: "preset"}` validates/saves/executes deterministic `compare` (1–6 pairs), `render_views` (views/size/engine/lookdev) and `export` (basename) steps, schemaVersion 1, max 12 steps. `dry_run: true` returns the per-step plan and missing prerequisites without writing a preset file, changing the timeline or executing; a non-dry run validates and saves then executes. Prerequisites are checked up front (`PRESET_NOT_READY`); `stopOnError` defaults true (per-call `stop_on_error` override); each executed step records its normal timeline event.
- **Deterministic acceptance checks.** `review action=status` now returns `acceptance: {ok, checks, missing, note}` with six checks: `plan`, `buildMatchesScript`, `meshAudit`, `reviewAfterBuild`, `exportAfterReview`, `glbReadback`. It is derived from the timeline and latest state; a compare after export clears `exportAfterReview` until re-export. Workflow evidence only, never a quality score.
- **Project build lock.** `build` takes `.build.lock` with O_EXCL (pid/token/time) before creating a run; a concurrent build returns `ok:false`, `code:"BUILD_BUSY"` with no new iteration. Locks older than 2× `blenderTimeoutSeconds` (min 60 s) are reclaimed; release is token-checked and always runs in `finally`.
- **Iteration defect ledger.** `blender_anything_review {action: "ledger"}` writes `reviews/iterations.json`: P0–P3 defects with required evidence, optional area/id/status, replace-by-iteration semantics, open/priority counts and stop advice (`p0-p1-clear`, `no-p0-p1-progress`, `continue`). `status.state.iterationLedger` summarises it; a `ledger` timeline kind was added. No numeric quality score.
- Tests: review preset schema/planning/stopOnError (5), acceptance derivation (4), build lock (3), iteration ledger (2); E2E covers dry-run zero writes, preset save+execution (compare → render_views → export), ledger record, acceptance lifecycle, `.build.lock` release and `BUILD_BUSY`. Totals: Node 50 tests / 15 files, Python 56.
- Docs: README/README.zh, usage, architecture (new components), testing, tool reference, review checklist (P0–P3 rubric + ledger + stop criteria), SKILL and development-plan.

## [0.3.3] — 2026-12-18

### Added

- **Optional lookdev studio rig.** `build` / `render` accept `lookdev: true` (or config `renderLookdev: true`). The call switches to EEVEE + AgX and uses a temporary studio set-up: three AREA lights (key/fill/rim) scaled to the object and aimed from the current view, a neutral world and a large ground plane. Existing scene lights are hidden and the scene world is swapped only for that render; all temporaries are removed afterwards and `scene.blend` is never saved. `report.json` adds `lookdev` and `lighting.lookdev`; results and `latestBuild` carry `lookdev`; timeline records it. `lookdev` implies EEVEE and is a look preview, not evidence.
- **Post-export GLB readback.** New dependency-free `src/glb.js` reads the GLB header and JSON/BIN chunks after export. `export` returns `glbReadback` (glTF version, generator, scene/node/mesh/primitive/triangle/material counts, accessors, bin bytes) and stores it in manifest, delivery report (`## GLB readback`) and `project.deliverables`. Readback failures or mesh/triangle counts below build stats become warnings, never export failures.
- Tests: GLB reader (valid + invalid containers), `renderLookdev` config, `validateLookdev`, lookdev schema; a real-Blender lookdev test asserts the EEVEE override, bypass metadata, three temporary lights/backdrop and untouched scene; E2E checks the lookdev render (scene byte-identical) and GLB readback consistency.
- Docs: README/usage/architecture/testing/tool reference/review checklist/SKILL/development-plan; `renderLookdev` config field; `glbReadback` and `lookdev` fields.

## [0.3.2] — 2026-12-18

### Added

- **Read-only Mesh QA on every build/inspect.** `stats.meshAudit` audits evaluated meshes with bmesh: non-manifold edges, degenerate faces (<1e-10 m²), loose vertices, non-finite coordinates, negative scale, missing/empty material slots and negative signed volume on closed manifold meshes. Per-object counts and summary `counts`; boundary edges on open surfaces are reported without failing the audit (`topologyOk`). `ok` is also false when image textures are missing. No geometry is modified.
- **Mesh QA warnings in build output and export.** `stats.warnings` now include `Mesh QA:` messages; Node `build` includes parsed stats warnings (previously stored only in stats), adds “Mesh QA clean / N warning(s)” to the summary, and status has a `meshAudit` checklist item. `export` carries the warnings into the manifest/report.
- **Weak plan↔bounds reconciliation.** `review status` returns `state.planReconciliation` from the new `src/audit.js`: declared max dimension, envelope and per-axis ratio vs build bounds when all parts have dimensions and centre positions; levels `consistent` / `check` (warning) / `partial` / `unavailable`. It is advisory, ignores rotation, assumes `position_m` is a centre, and never blocks export.
- Tests: JS reconciliation tests (complete match, out-of-range warning, partial, unavailable); Blender defect fixture asserts all Mesh QA counts/warnings and read-only re-inspection; baseline fixture checks clean topology (missing texture fails overall `ok`); E2E asserts Mesh QA clean, boundary-edge reporting, checklist item and partial plan reconciliation.
- Fixed the desk-lamp example's duplicate lathe ring: the lower arc already ends at `(88, 17)`, so the upper arc's duplicate start point produced 128 degenerate quads in `base`. Mesh QA caught this; removing the duplicate point makes the example audit clean.
- README, usage, architecture, testing, tool reference, review checklist, SKILL and development-plan updated for Mesh QA and plan reconciliation.

## [0.3.1] — 2026-12-18

### Added

- **Bbox-normalized silhouette diagnostics in `compare`.** When both images have a near-uniform border (or light studio gradient), `ba_compare.py` detects foreground masks and writes per-pair `silhouette`: `available`, `alignment: "bbox-normalized"`, `maskSource`, `iou`, `boundaryMeanPx`, `areaRatio`, `aspectDelta`, reference/render aspect and mask info.
- **Silhouette overlays.** `review action=compare` passes an overlay directory and returns `silhouetteOverlays`, `silhouetteAvailablePairs` and `silhouetteNote`; available pairs write `reviews/compare-NN-silhouette-NN.png` (grey = overlap, green = reference only/missing, pink = render only/extra).
- A border-seeded GrabCut fallback recovers masks for light objects on light studio gradients when the plain border-background mask is fragmented (`maskSource: grabcut-border-seeded`); a reference on the desk-lamp studio gradient is covered by a test.
- Tests cover a scaled identical shape (IoU 1.0), a narrower render (partial IoU + boundary distance/aspect delta), overlay colors and naming, unavailable masks for flat/non-uniform backgrounds, the GrabCut fallback, and E2E silhouette fields/overlay existence on the desk-lamp comparisons.
- Docs explain mask estimation limits: border uniformity is required, comparisons are bbox-normalized shape diagnostics only (not same-camera alignment or accuracy), and unavailable masks leave compare working.

### Changed

- Review checklist and bundled skill now tell the agent to read silhouette overlays when available, prioritize large green/pink regions, and not treat them as a pass/fail threshold.
- README/usage/architecture/testing/tool-reference document silhouette fields and overlay colors.

## [0.3.0] — 2026-12-18

### Added

- `videoSampleFps` config (default `1`, range 0.1–30) and per-call `video_sample_fps`: `nFrames = min(maxVideoFrames, ceil(duration × videoSampleFps))`. Raise it for denser sampling of short videos without changing the default cap behaviour.
- Video timing and boundary coverage: a 30 fps gradient-ramp test proves sampled frames land within one source frame of their `timeSeconds`; video-stream duration now takes precedence over a longer container/audio duration; target times are clamped inside the stream and a missing tail frame retries 1–2 source frames back instead of failing the whole ingest.
- `auto` now really falls back at runtime: an ffprobe failure tries the ffmpeg metadata banner, and an ffmpeg probe/extraction failure retries the file with OpenCV, records `videoBackend: opencv` plus `fallbackFrom: ffmpeg` and a warning. Forced `ffmpeg` still fails explicitly.
- Video metadata: `creationTime`, `colorTransfer`, `colorPrimaries`, `colorSpace`, `pixelFormat`, `rotation` and `containerDurationSeconds` on video sources where available; HDR/HLG or 10-bit+ sources get an SDR-approximation warning. 270° rotation is covered and source/frame dimensions are checked.
- A compact `project.json.timeline` (max 200 events) records successful and failed mutating tool actions (`ingest`, `plan`, `build`, `render`, `compare`, `export`) with seq, kind, ok, summary, runId/iteration/duration and small `data`. `review action=status` returns the 10 most recent events and `state.timelineTotal`.
- Every build copies `build.py` to `runs/<runId>/build.py` and records `scriptSha256` + `scriptSnapshot` in the result and `latestBuild`. `status` reports `state.buildScript` and warns when the current script no longer matches the latest successful build.
- `docs/development-plan.md`: a researched 0.3+ roadmap covering the FFmpeg/`blender-anything` comparison, `dsh-blender-studio` adopt/defer/reject decisions, and external realism priorities (silhouette compare, mesh QA, lookdev, iteration protocol, optional reference camera). NOTICE now credits dsh-blender-studio for design ideas.
- Tests: video `videoSampleFps` density and validation, gradient timing, long-audio duration boundary, runtime auto fallback, forced ffmpeg failure, rotation metadata, timeline sequencing/cap/legacy handling, build-script hash/staleness, and E2E timeline + snapshot + stale-script assertions.

### Changed

- `videoBackend` source records may carry optional metadata fields; `durationSeconds` now represents the video stream duration rather than the container duration. Existing source fields and default sampling are unchanged.
- README, usage, architecture, testing, verification, bundled tool reference and the skill environment step document sampling control, metadata, timeline and snapshots.

## [0.2.1] — 2026-12-18

### Added

- **ffmpeg-first video ingestion.** `videoBackend` config (`auto` default, `ffmpeg`, or `opencv`) selects the decoder. `auto` uses ffmpeg when available and falls back to OpenCV. `ffmpegPath` / `ffprobePath` config fields and `FFMPEG_PATH` / `FFPROBE_PATH` environment variables point at a specific installation.
- ffprobe reads duration, frame rate, frame count and rotation metadata (also used to swap width/height for rotated video); ffmpeg extracts frames at the requested times. When ffprobe is absent, ffmpeg's own metadata banner is used and estimated counts are flagged in warnings.
- `doctor` now checks ffmpeg and ffprobe, reports `versions.ffmpeg` / `versions.ffprobe`, `video` availability and the effective backend. Each video source in `reference.json` and the ingest result records `videoBackend`; `EVIDENCE.md` names the decoder.
- Tests for ffmpeg preference, ffmpeg frame extraction at fixed times, explicit tool paths, OpenCV fallback when ffmpeg is missing, metadata fallback without ffprobe, forced-ffmpeg errors, config validation and doctor/ingest backend agreement in the E2E run. CI installs ffmpeg on both runners.

### Changed

- Video metadata and keyframes prefer ffmpeg; OpenCV remains the fallback decoder. A forced `--video-backend ffmpeg` fails clearly when ffmpeg is not found instead of silently using OpenCV.
- README, usage, architecture, testing, verification and the bundled tool reference now document the video backends, options and requirements.

## [0.2.0] — 2026-12-18

### Added

- `blender_anything_ingest` accepts an optional `max_video_frames` integer (1–60) that overrides `maxVideoFrames` for this call, so long videos can be sampled more densely without changing plugin config.
- `renderEngine` plugin config (`workbench` default or `eevee`) and a `blender_anything_run` `engine` parameter for `build` and `render`, forwarded to `scripts/ba_blender.py --engine`.
- EEVEE preview renders: scene materials, image textures, world and light objects are used with an AgX / Medium High Contrast look. A temporary dark blue-grey world is added when the scene has no world, and temporary key/fill/rim sun lights are added when it has no light objects; helpers are removed afterwards and never saved to the `.blend`.
- Tests for `renderEngine` config validation, `max_video_frames` override and validation, EEVEE previews with and without scene lights/world, unknown-engine errors, and an EEVEE step in the end-to-end run.
- Field-tested building [Shuyou Taishan](https://github.com/wangxule/shuyou-taishan), a 3D digital pilgrimage app: a 512×512 SRTM terrain draped with satellite imagery and a 26-stop Hongmen route diorama, both built through the plugin workflow. The case study is in `docs/case-study-shuyou-taishan.md`.

### Changed

- `blender_anything_run` build/render results include `engine` and `engineId`; render reports keep `engine`, `engineRequested` and `views` and add EEVEE `lighting` details (`sceneWorld`, `sceneLightCount`, `temporaryWorld`, `temporaryLights`).
- Docs, READMEs and the bundled skill reference now document EEVEE previews, `renderEngine` and per-call overrides.

### Fixed

- Rounded scene/report numbers now normalize negative zero (`-0.0`) to `0.0`, so build and render results satisfy DSH's lossless-JSON check (for example `views[].camera.rotationEuler`).

## [0.1.0] — 2026-12-18

### Added

- DSH bundle (`dsh.bundle`) with four host tools: `blender_anything_ingest`, `blender_anything_plan`, `blender_anything_run`, `blender_anything_review`.
- Bundled `blender-anything` skill for reference-driven Blender modeling in DSH, plus its plan, build, review and tool reference documents.
- Video ingestion with timecoded keyframes and contact sheets; image ingestion with an overview sheet, high-resolution 2×2 detail crops and perceptual duplicate detection.
- Evidence-backed `plan.json` / `plan.md` validation with measured, estimated and guessed confidence levels.
- Headless Blender build orchestration with `build.py`, automatic scene inspection and Workbench preview renders.
- Reference-vs-render comparison sheets with heuristic pixel diagnostics and a render-gallery fallback.
- GLB / Blender export with `manifest.json`, `REPORT.md` and recorded warnings.
- An original desk-lamp reference bundle (video, high-resolution stills, source `.blend`), an example plan and build, and a repeatable end-to-end test.
- Bilingual README, architecture and usage guides, security policy, contribution guide, code of conduct, issue and PR templates, and CI.

[0.7.1]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.7.1
[0.7.0]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.7.0
[0.6.0]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.6.0
[0.5.0]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.5.0
[0.4.0]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.4.0
[0.3.3]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.3
[0.3.2]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.2
[0.3.1]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.1
[0.3.0]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.0
[0.2.1]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.2.1
[0.2.0]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.2.0
[0.1.0]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.1.0
