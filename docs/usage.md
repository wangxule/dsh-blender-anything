# Usage guide

This guide walks through a complete project and explains the knobs. For a compact overview, start with the [README](../README.md).

## 1. Before you start

1. Install **Blender 5.2.x or 5.3.x**. (`5.2.1 LTS` and `5.3.1` are the tested builds. Other versions may work but are not validated.)
2. Install **Python 3.10+** and the packages used by the local helper scripts:

   ```sh
   python -m pip install pillow numpy
   # optional OpenCV fallback when ffmpeg is not available
   python -m pip install opencv-python-headless
   ```

   Pillow and NumPy are required for images and comparison sheets. Video ingestion prefers **ffmpeg** and uses **ffprobe** for exact metadata when present; put both on PATH or set `FFMPEG_PATH` / `FFPROBE_PATH` (or `ffmpegPath` / `ffprobePath` in config). Without ffmpeg, `auto` falls back to OpenCV. A project can ingest images without either video tool.
3. Install and enable the `dsh-blender-anything` bundle in DSH 0.3.0-rc.3 through 0.4.x (verified on 0.3.0-rc.3 and 0.4.0-rc.1), then start a new conversation. The 1.0.0 working tree is installed from source (see §2).
4. Ask for `blender_anything_run` `{action: "doctor"}` if anything is unclear. The result includes the detected Blender/Python paths, ffmpeg/ffprobe and OpenCV availability, the effective video backend, seven bundled script checks (`ba_media.py`, `ba_blender.py`, `ba_compare.py`, `ba_engine.py`, `ba_precision.py`, `ba_local_metrics.py`, `ba_camera.py`), and a **required `precisionEngine` check** for the selected runtime (vendored by default, or the shared tree selected by `BLENDER_ANYTHING_ENGINE_RUNTIME`; its detail shows `vendored` or `shared`, and shared failures are labelled; the summary lists both environment and engine failures). A failed required check must be fixed before claiming success.

Run `doctor` after changing any of these settings.

## 2. Install the bundle

### From GitHub source or a local checkout (1.0.0 working tree)

**1.0.0 is currently a local working tree and has not been tagged, committed, released or published to npm.** Install from source:

```sh
git clone https://github.com/wangxule/dsh-blender-anything.git
dsh plugin --profile <profile> add ./dsh-blender-anything
```

For DSH Desktop, use **Plugins → Add plugin** and point it at the local directory or repository URL. After changing plugin code, toggle or re-enable the bundle row so the host recomposes it. In this project's development setup, a local absolute directory can also be installed with the host's `plugin_manager` tool.

Once enabled, the three default skills `blender-anything`, `blender-precision` and `blender-craft` appear in the skill catalog and the five tools (`blender_anything_ingest`, `_plan`, `_engine`, `_run`, `_review`) are available. Setting `BLENDER_ANYTHING_SKILL_PACK=full` in the host environment additionally loads `blender-production` (see §5). A new conversation is the simplest way to confirm this. No restart is normally needed after HMR; the DSH Plugins page shows the row state if something is wrong.

### From the latest published tarball (0.7.1, previous release)

The latest **published** release is still 0.7.1 and does not contain the v0.8.0–1.0.0 changes (five-tool contract workflow, OBB, review-stage gates, handoff, craft/full pack, shared runtime, planar pose and benchmark). Use it only if you intentionally want that release:

```sh
dsh plugin --profile <profile> add https://github.com/wangxule/dsh-blender-anything/releases/download/v0.7.1/dsh-blender-anything-0.7.1.tgz
```

The tarball is prebuilt (the plugin is plain ESM JavaScript) and has no install scripts. No 1.0.0 tarball exists yet.

## 3. Your first project (desk lamp example)

The repository includes an original reference pack at [`examples/desk-lamp/reference`](../examples/desk-lamp/reference): four high-resolution stills and a short orbit MP4. Copy the reference folder somewhere writable (or point at it directly) and create a new project directory for the output:

```text
blender_anything_ingest {
  project_dir: "D:/work/nook-lamp",
  inputs: [
    "D:/work/nook-ref/01_hero.png",
    "D:/work/nook-ref/02_front.png",
    "D:/work/nook-ref/03_side.png",
    "D:/work/nook-ref/04_detail.png",
    "D:/work/nook-ref/orbit.mp4"
  ],
  title: "NOOK 01 desk lamp"
}
```

Then read the returned image contact sheet and video contact sheet with `read_image`, and open the detail crops that matter for the shade, stem, base and cable. If you know a real length (for the lamp example, the base is Ø176 mm), calibrate it with `blender_anything_plan` `{action: "calibrate", image: "image-01", p1: [...], p2: [...], known_mm: 176, plane: "base top"}` and measure same-plane pixel pairs with `action: "measure"` (tag them with `part` + `dimension` when a contract should check them); re-ingest with `measurement_grid: true` if you want 100 px grid labels to read coordinates. Paste the returned `planEvidence` into the plan. Ask `blender_anything_plan` `{action: "save", plan}` with a plan like the worked example in the skill reference; add `parts[].objects`, `buildInputs` and a `contract` when the delivery must be dimensionally/evidence checked. Optionally call `blender_anything_engine` for read-only image/audit work. Start `build.py` from the template (or use `ba_precision` for geometry), adjust the dimensions, and call `blender_anything_run` `{action: "build", project_dir}` — this also runs automatic measurement, contract engine checks and writes the evidence lock. Compare with `blender_anything_review` `{action: "compare", project_dir, pairs}`, review/critic as needed, then call `blender_anything_run` `{action: "export", project_dir}` (a strict contract blocks export until every check passes).

The exact sequence is in the bundled skill and in [`examples/desk-lamp`](../examples/desk-lamp/README.md).

## 4. What to say to the agent

Good prompts name the media, the project directory, any known measurement, and the output you want:

- *"Model this desk lamp in Blender from D:/work/nook-ref (four stills and orbit.mp4). The base diameter is 176 mm. Use D:/work/nook-lamp as the project directory, compare against the references, and export a GLB."*
- *"Rebuild the chair in this video and the two close-up photos. The seat is 480 mm wide. Show me the comparison sheet and say which parts are guessed."*
- *"I have three high-resolution photos of a ceramic vase plus a short clip. Use the stills for the profile and the clip for the back. Build a Blender model, don't invent writing, and save the deliverables."*

If you only have a video: *"Extract the useful frames and build from them."* If you only have images: *"Use these four photos; one is high-resolution for the detail."* Mixed input is the strength of this workflow. Tell the agent whether the sizes are measured or unknown; it should never silently invent a scale.

## 5. Config

The plugin row accepts these fields in the profile's cordis patch row or through whatever config UI the host exposes for plugin rows:

| Field | Default | Meaning |
| --- | --- | --- |
| `blenderPath` | empty | Explicit path to `blender` / `blender.exe`. Empty means auto-discover. |
| `pythonPath` | empty | Explicit Python 3.10+ interpreter. Empty means auto-discover. |
| `ffmpegPath` | empty | Explicit ffmpeg executable. Empty means auto-discover via `FFMPEG_PATH` / `BLENDER_ANYTHING_FFMPEG` and PATH. |
| `ffprobePath` | empty | Explicit ffprobe executable. Empty means auto-discover via `FFPROBE_PATH` / `BLENDER_ANYTHING_FFPROBE` and PATH; optional when ffmpeg can supply metadata. |
| `scultaPath` | empty | Optional external Sculta CLI path (GPL-3.0-or-later; not bundled). Empty means `SCULTA_PATH`, then PATH. `BA_SCULTA_DISABLE=1` forces off. |
| `scultaTimeoutSeconds` | `120` | Timeout for one optional `action=sculta` run (10–3600 s). |
| `videoBackend` | `auto` | Video decoder: `auto` (ffmpeg first, OpenCV fallback), `ffmpeg` (require ffmpeg), or `opencv` (force the fallback). |
| `videoSampleFps` | `1` | Target sampled frames per second before the `maxVideoFrames` cap (0.1–30). Raise it for denser sampling of short videos. |
| `maxVideoFrames` | `12` | Maximum keyframes extracted from each video (1–60). |
| `highResolutionMinEdge` | `1600` | Longest-side pixel threshold for marking a still high-resolution and producing detail crops (256–8192). |
| `blenderTimeoutSeconds` | `480` | Per-build/render timeout (10–3600). |
| `renderSize` | `800` | Square preview size in pixels (256–2048). |
| `renderViews` | `[front, right, back, iso]` | Default preview views; valid names: `front`, `right`, `back`, `left`, `top`, `iso`, `iso_back`, `refcam` (perspective from `plan.camera`). |
| `renderEngine` | `workbench` | Preview engine for build/render: `workbench` (material viewport colours) or `eevee` (scene materials, textures, world and lights; temporary world/lights are added when missing). |
| `renderLookdev` | `false` | Default the optional lookdev studio rig on: three temporary area lights, neutral world/floor, EEVEE/AgX. Per-call `lookdev` overrides it. |

Example profile config row:

```yaml
- id: dsh-blender-anything
  name: dsh-blender-anything
  config:
    blenderPath: 'D:\tool\Blender 5.3\blender.exe'
    renderSize: 800
```

Environment overrides used when config is empty: `BLENDER_ANYTHING_BLENDER` or `BLENDER_PATH` for Blender; `BLENDER_ANYTHING_PYTHON` or `PYTHON` for the interpreter; `FFMPEG_PATH` or `BLENDER_ANYTHING_FFMPEG` for ffmpeg; `FFPROBE_PATH` or `BLENDER_ANYTHING_FFPROBE` for ffprobe; `SCULTA_PATH` for the optional external Sculta CLI (not installed by this plugin); `BA_SCULTA_DISABLE=1` forces it off. Auto-discovery also checks PATH, a project's `.venv`, common Windows install folders, and standard macOS/Linux locations. A configured path that does not exist fails loudly in `doctor` and ingest.

`renderEngine` sets the default preview engine; `blender_anything_run` accepts `engine` on `build` or `render` for a one-call override. `renderLookdev` defaults the lookdev studio rig; pass `lookdev: true/false` on `build` or `render` to override it (lookdev implies EEVEE and temporarily bypasses scene lights/world). `blender_anything_ingest` accepts `max_video_frames` (1–60) and `video_sample_fps` (0.1–30) to override `maxVideoFrames` and `videoSampleFps` for one call, for example to sample a long video more densely or a short clip at 4 frames per second; optional `include_edges` adds first/last video frames and `measurement_grid` writes 100px coordinate grids. `videoBackend` picks the decoder for all videos in a call; each video source records the backend that was actually used as `videoBackend` in `reference.json`. Core mutating actions append compact events to `project.json.timeline`; `review action=status` shows recent events and the build-script hash status. Diagnostic review actions (`palette`, `critic_*`, `grade`) write their own files under `reviews/` and do not append timeline events; `handoff` is a review action that **does** append a `handoff` timeline event (the snapshot files themselves do not modify evidence).

### Environment-only switches

Two switches are read from the host environment rather than the config row. The shared runtime is **env-only by design**; no config fields were added for either switch.

| Variable | Default | Meaning |
| --- | --- | --- |
| `BLENDER_ANYTHING_ENGINE_RUNTIME` | unset → bundled `vendor/python` | Optional shared precision-runtime root containing `dsh_blender_runtime` (for example an installed `dsh-blender-plugin/blender/python`), or the `dsh_blender_runtime` package directory itself. Its provenance records `source:"shared"`, absolute `runtimePath`, source `treeDigest` (excluding `__pycache__`/`.pyc`/`.pyo`; recomputed when files change in place), `fileCount`, `kernelVersion`, `license:null` (the license is not asserted for an unverified shared tree), `manifestSha256:null`, `sourcePackage:"shared-runtime"`; vendored runs keep `source:"vendored"` and their BSD-3-Clause manifest provenance. A relative path is resolved against the repository root by JS and both Python entry points (not the caller's cwd). `doctor`/`verifyEngineRuntime` verify the current selection and show `shared` or `vendored`; the evidence lock seals the selected runtime and a changed tree makes `evidenceCurrent` fail until rebuild. An invalid path fails with a direct remedy; unset the variable to return to the bundled runtime. Both `ba_engine.py` and `ba_precision.py` resolve the same variable and pass the selected root to `offline_bootstrap`. |
| `BLENDER_ANYTHING_SKILL_PACK` | unset → three skills | Comma-separated pack tokens; only the exact token `full` is supported today (e.g. `full` or `full,other`). It enables manifest entries declared `enabled:false`, `pack:"full"` — currently `blender-production` (rank 604), so the catalog lists four skills. It affects skill discovery only, not tool registration or project behavior. Malformed pack fields and bad entries are isolated with warnings; the core fallback remains. |

```sh
# POSIX shells
export BLENDER_ANYTHING_ENGINE_RUNTIME="/path/to/dsh-blender-plugin/blender/python"
export BLENDER_ANYTHING_SKILL_PACK=full
```

```powershell
# Windows PowerShell
$env:BLENDER_ANYTHING_ENGINE_RUNTIME = 'D:\tool\dsh-blender-plugin\blender\python'
$env:BLENDER_ANYTHING_SKILL_PACK = 'full'
```

After changing the skill pack, reload/re-enable the plugin (or start a new conversation) so the skill catalog is re-read. After changing the runtime variable, run `doctor` to see the selected source and tree digest; existing locks still reference the runtime selection they were built with, so rebuild to reseal after switching.

## 6. How the workflow behaves

### Ingest

- Video: `auto` uses ffmpeg when it is found (ffprobe for exact metadata), otherwise OpenCV; `ffmpeg` requires ffmpeg; `opencv` forces the fallback. `auto` also falls back at runtime: an ffprobe failure tries ffmpeg's metadata banner; a probe or frame-extraction failure retries that file with OpenCV and records `videoBackend: opencv`, `fallbackFrom: ffmpeg` and a warning. Forced `ffmpeg` fails clearly instead. ffprobe supplies fps, duration, frame count and rotation metadata; rotation of 90/270 swaps width and height. Without ffprobe, ffmpeg's metadata banner is used and estimated frame counts are called out in warnings.
- Sampling: `nFrames = min(maxVideoFrames, ceil(durationSeconds × videoSampleFps))`, capped by `maxVideoFrames` (default 12) or the call's `max_video_frames`; `videoSampleFps` defaults to 1 and can be overridden per call with `video_sample_fps`. With the default, this is one frame per second of video; set 2–4 for short clips and raise the frame cap to allow more frames. Samples are at the centred target times `(i + 0.5) × durationSeconds / nFrames`. `timeSeconds` is always the requested target; `timeConfidence` records how the frame was obtained: `pts` (ffmpeg single-pass showinfo — `sourceTimeSeconds` is the actual decoded-frame PTS), `seek` (per-target fallback), `stepped` (per-target fallback stepped back 1–2 source frames; `seekSeconds` holds the earlier seek time), `opencv-seek` or `opencv-sequential` (approximate; `sourceFrameIndex` appears for sequential). A 30 fps gradient-ramp regression test verifies sampled pixels land within one source frame of `timeSeconds`.
- Extraction: ffmpeg normally extracts all targets in one process (`frameExtraction: "ffmpeg-single-pass"`); a missing output or PTS count mismatch falls back to one process per target (`ffmpeg-per-target-fallback`). ffprobe records `avgFrameRate` and `rFrameRate`; when they differ by more than 5%, `variableFrameRate: true` adds a warning that `timeSeconds` is a sampling target only. OpenCV sources always warn that extraction timing is not PTS-verified. Optional `include_edges: true` appends the first and last safe targets after the midpoint targets.
- Pagination: contact sheets use at most 18 cells per page. Page 1 keeps the legacy path `references/contact-sheets/video-01.jpg`; later pages are `video-01-02.jpg`, `video-01-03.jpg`, … . Every `videoSheets[]` entry has `page`, `pageCount` and `frameIds`; ≤18 frames still gives one sheet at the old path. Optional `measurement_grid: true` adds `derived.grids` entries (`id` like `image-01-grid`, `sourceId`, `kind`, `path` under `references/grids/`, `width`, `height`, `box`, `gridStepPx: 100`, `coordinateSpace: "source-pixels"`) for high-resolution stills and detail crops; grid labels use source-image pixel coordinates, and grids can be quoted as reference ids or paths in compare/plan evidence.
- Boundary/metadata: the video stream's own duration wins over a longer container (for example an audio tail); the last target is clamped inside the stream and a missing tail frame retries 1–2 source frames back. Optional source fields include `creationTime`, `colorTransfer`, `colorPrimaries`, `colorSpace`, `pixelFormat`, `rotation`, `containerDurationSeconds`, `avgFrameRate`, `rFrameRate`, `variableFrameRate`, `frameExtraction`. HDR/HLG or 10-bit+ sources get an SDR-approximation warning (the JPEGs are 8-bit approximations; no tonemap is applied).
- Frames are saved as JPEG; a contact sheet carries frame id and time. Frame ids look like `video-01-frame-03`. Each video source in `reference.json` and the ingest result includes `videoBackend` (`ffmpeg` or `opencv`), and `EVIDENCE.md` names the decoder.
- Images: dimension probe; overview contact sheet; images at/above `highResolutionMinEdge` get four 2×2 overlapping detail crops with ids like `image-01-detail-01`; near-duplicate images are grouped by dHash (Hamming distance ≤ 6) and warned about.
- `inputs` omitted reuses the inputs recorded in `references/reference.json`. `force: true` rebuilds IDs and derived files from scratch; without it existing rows keep IDs.
- Only the `references/` tree is written by this step (plus project state update).

### Timeline and build snapshots

- Every mutating tool action appends a compact event to `project.json.timeline`: `id`, `seq`, `at`, `kind` (`ingest`, `plan`, `build`, `render`, `compare`, `export`, `ledger`, `sculta`, `engine`, `handoff`), `ok`, `summary`, optional `runId` / `iteration` / `durationMs` and small `data`. The last 200 events are kept; legacy projects without a timeline read as empty. Read-only actions (`status`, `plan get`, `doctor`, engine `catalog`/`help`) and diagnostic review actions (`palette`, `critic_prepare`, `critic_record`, `grade`) do not append. A failed action records `ok: false` **only if `project.json` already exists** — a failed call on an empty/arbitrary directory (for example `build` with no project) does not create a project; engine `call` records an `engine` event.
- Each build copies the script that ran to `runs/<runId>/<script name>` (normally `build.py`) and records `scriptSha256` and `scriptSnapshot` in the result and `latestBuild`. The tool result's `scriptSnapshot` is an absolute path; the value in `project.json` is relative to the project directory.
- `blender_anything_review` `action: "status"` returns the last 10 events in `timeline`, `state.timelineTotal`, and `state.buildScript` (`path`, `exists`, `sha256`, `latestBuildSha256`, `changed`). It follows the actual script recorded by `latestBuild.script` (default `build.py`; a custom script such as `scripts/custom.py` is tracked by its real path/name), and `artifacts.buildScript` / the stale-script warning / `buildMatchesScript` detail use it. If the script differs from the one that produced the latest successful build, a warning asks you to run `action: "build"` before exporting. This is a warning, not a hard block.

### Plan

The validation rules are in the skill's `references/plan-and-evidence.md`; the short version is: every evidence item has an id, a source, an observation and a confidence; every part names its evidence and confidence; `scale.basis` is mandatory. Optional `dimensions_m` must be three positive numbers in metres; `position_m`/`rotation_deg` are finite triples. Optional `parts[].objects` is a non-empty unique list of Blender object names, and one object may not map to two parts (the default `[part.id]` fallback counts too). Optional `buildInputs` is a non-empty unique array of project-relative file paths. `buildInputs` and `reconstruction.files` share one rule: reject drive-prefixed paths (including drive-relative forms like `C:foo`), absolute/UNC/leading-backslash paths and any `..` segment; the evidence lock pins their hashes. Validation errors throw; warnings come back in the result. You can fetch a saved plan with `action: "get"`.

An optional top-level `camera` block describes a reference camera: `{position_m:[x,y,z], look_at_m:[x,y,z], focal_length_mm, sensor_width_mm?, confidence:"measured"|"estimated"|"guessed", source, notes?}`. `source` and `confidence` are required; if focal length comes from EXIF, mark it `estimated` unless you actually calibrated the camera. The camera enables the `refcam` view but is not solved automatically.

An optional top-level `reconstruction` block records provenance for an external reconstruction or camera solve: `{kind: "mesh"|"point-cloud"|"depth"|"camera-solve"|"other", source, confidence, license?, method?, files?: [project-relative paths], notes?}`. `source` and `confidence` are required (kind must be one of the five values); missing `license` produces a warning. `reconstruction.files` follows the same relative-path rule as `buildInputs` (a drive prefix such as `C:foo`, UNC/leading backslash or `..` is rejected). The plugin never runs multi-view SfM/depth/generative tools or downloads assets; the only built-in camera analysis is the bounded single-view planar `reference.planar_pose`; see `docs/external-tools.md` and `references/plan-and-evidence.md` for the workflow.

#### Plan contract (version 1)

Add `contract` when you want the delivery gated by explicit, checkable requirements. It is validated with the plan and evaluated by `review action=status` and `run action=export`; review-stage checks are additionally run during `review action=compare`. See [Architecture](architecture.md) for the evaluator details.

```json
{
  "contract": {
    "version": 1,
    "acceptance": "strict",
    "requiredChecks": ["dimensions", "builtDimensions", "meshAudit", "review", "critic", "ledger", "engine"],
    "toleranceMm": 2.0,
    "builtDimensionsMode": "auto",
    "requiredParts": ["base"],
    "requiredReferences": ["image-01"],
    "minComparePairs": 2,
    "maxOpenP0P1": 0,
    "engineChecks": [
      { "id": "mesh", "op": "audit_mesh", "args": { "self_intersect": true } },
      { "id": "front", "op": "visualreport_report", "stage": "review", "pair": 1, "args": { "label": "front", "iou_pass": 0.95, "iou_fail": 0.85, "max_missing_frac": 0.02, "max_extra_frac": 0.02, "save_images": true } }
    ]
  }
}
```

- `requiredChecks` accepts `dimensions`, `builtDimensions`, `meshAudit`, `review`, `critic`, `ledger`, `engine` (and `evidenceCurrent`). **`evidenceCurrent` is always required implicitly:** it is evaluated even when omitted, and listing it in `requiredChecks` is allowed but redundant — it changes no semantics and is evaluated once. The evidence lock is always checked regardless of the array.
- `acceptance` defaults to `strict`; `advisory` still records failures but does not block export. `toleranceMm` defaults to `2.0` (0.01–1000). `requiredParts` defaults to plan parts with `confidence=measured`; when `dimensions` or `builtDimensions` is required it must be non-empty and each listed part needs positive `dimensions_m` `[x,y,z]`. `requiredReferences` is at most 6 known reference ids and each must appear in the current review. `minComparePairs` is 1–6 (default 1) and at least 2 when `critic` is required. `maxOpenP0P1` defaults to 0. `requiredReferences` and `minComparePairs` are enforced by `review`, `critic` and review-stage engine checks; declaring them (non-empty references or `minComparePairs > 1`) without any of those checks emits a validation warning (not an error) because coverage would be unenforced. `pairRefs[].referenceIds` include both the `imageOverview` alias and its derived path, so `requiredReferences` accepts either token. An unmet **advisory** contract keeps `contract.ok=false` in `status`, but the `contract` checklist item is `ok:true` (detail starts `not met (advisory; export not blocked)`), `state.readyForExport` may be true when build/renders exist, and the summary says `plan contract not met (advisory)`; strict contracts remain blocked.
- `builtDimensionsMode` is `auto` (default), `oriented` or `world`. `auto` measures a part in its declared part frame (Blender XYZ Euler from `rotation_deg`) when `rotation_deg` is present and keeps world AABBs otherwise; `world` preserves 0.8.0 AABB behavior; `oriented` requires the local oriented measurement to be present. Built results record `frame: "oriented"` on oriented parts/axes (world results keep the old shape). Part ids and object names are matched exactly as written (the local task preserves raw whitespace; only all-whitespace values are rejected, and an omitted/invalid object list falls back to `[part.id]`); `rotation_deg` must be three finite non-boolean numbers, and the receipt's rotation/object mapping are re-checked strictly against the plan. Warnings/notes state that this is a **part-frame box, not a minimum-volume OBB** and depends on `rotation_deg` matching the real part frame. A legacy v0.8 measure receipt with no `oriented` slot falls back to world AABBs in `auto` with an explicit warning; explicit `oriented` fails.
- `engineChecks` is `[{id, op, args?, stage?, pair?}]`; it requires `engine` in `requiredChecks` and must be non-empty when `engine` is required. `stage` defaults to `build`; build-stage checks accept only the ten contract-enabled read-only gate ops: `audit_mesh`, `audit_scene`, `audit_duplicates`, `audit_connectivity`, `audit_gate`, `audit_overlap`, `audit_interference`, `clear_check`, `asm_scan`, `asm_gate`. `stage: "review"` requires a 1-based `pair` (1–6) into the current comparison and currently allows only `visualreport_report`, with args limited to the catalog `reviewArgs` whitelist: `px_per_mm`, `targets`, `max_defects`, `ref_box_px`, `render_box_px`, `label`, `iou_pass`, `iou_fail`, `max_missing_frac`, `max_extra_frac`, `save_images`. `ref`, `render`, `views`, `out_dir`, denylisted keys (`file`, `file_a`, `file_b`, `manifest` — rejected recursively) and other output keys are rejected because review inputs come from the bound pair. `id` must be unique and match `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`.
- **Review-stage execution and receipts:** `review action=compare` resolves review checks from the plan contract and the selected pairs, runs them in a fresh headless engine process with tool-managed inputs/outputs, writes `reviews/engine/<reviewId>-<id>.json` and artifacts under `reviews/engine/<reviewId>-<id>/`, and stores summaries (`id`, `op`, `stage`, `pair`, `pairKey`, `argsSha256`, execution/verdict, receipt path+sha) in `latestReview.reviewEngineChecks` and the returned `reviewBinding`. The contract `engine` check then requires the current review to still match those receipts (report/sheet/pair hashes, `buildIteration`, `lockSha256`, `argsSha256`, runtime `treeDigest`, completed/pass). Adding or changing a review check in the plan requires re-running `compare`; a new compare also invalidates old critic verdicts because the binding includes review checks.
- Plan/schema validity is a precondition, and `evidenceCurrent` verifies the lock against the current files. Each check reports `ok` with failure details; `coverage` records counts, and `notHeld` states what the contract does not claim (unlisted quality dimensions, 2D ruler limits, the single-view planar pose boundary, declared part-frame OBBs not being minimum-volume, unrotated/legacy world AABBs, declared critic independence, procedural controls, review-stage coverage limited to declared visual gates, post-export GLB readback). The result is stored in `status.contract` and export `contract`; `readyForExport` is false while a strict contract fails, but may be true for an unmet advisory contract (see above).
- The contract is an acceptance gate, not a quality score. `review`/`critic`/`ledger`/`engine` are independent: requiring `critic` adds a critic gate but legacy acceptance checks still exist separately.

### Calibrate and measure

The plan tool also performs local reference measurement, so a supplied real dimension can inform `dimensions_m` and `build.py` instead of being eyeballed:

```text
blender_anything_plan {
  action: "calibrate", project_dir: "D:/work/nook-lamp",
  image: "image-01",
  known: [
    { label: "base diameter", p1: [596, 1272], p2: [1058, 1272], mm: 176 }
  ],
  plane: "base top"
}
blender_anything_plan {
  action: "measure", project_dir: "D:/work/nook-lamp",
  calibration: "cal-01",
  pairs: [{ label: "base height", p1: [100, 100], p2: [100, 144] }]
}
```

- Points are image pixels with origin top-left; `p1`, `p2` may be `[x, y]`. Grid ids from `measurement_grid: true` label source pixels; source, frame, closeup and grid ids from `references/reference.json` are accepted, as are project image paths (pass `image_width`/`image_height` when the path is not in the manifest).
- `measure` pairs may include `part` and `dimension` (`x`/`y`/`z`) **together** to feed `plan.contract.dimensions`: e.g. `{label:"base width", p1:[20,20], p2:[260,20], part:"base", dimension:"x"}`. Supplying only one of the two errors. Each measurement record stores `part`/`dimension` when tagged, plus inherited `confidence`/`plane`/`calibrationId`. The contract check requires at least one measured-basis value (calibration confidence `measured` with a declared `plane`) per required part/axis; estimated values do not satisfy an axis but all tagged values count toward cross-view spread. `builtDimensions` separately measures the saved scene via the automatic `audit_measure` (world-axis AABBs) plus the part-frame OBB task and compares mapped objects (`parts[].objects`, fallback `[part.id]`) according to `builtDimensionsMode` (default `auto`: declared part frame for parts with `rotation_deg`, world AABB otherwise); see the Plan contract section.
- `calibrate` reports `pxPerMm`, `spreadPct`, `status` (`single-pair` / `consistent` / `inconsistent`) and `confidence`. Add two or more known lengths in the same plane to check consistency (default tolerance 2%, `tolerance_pct` 0.1–10). A declared `plane` is required for `measured`; without it, or if lengths disagree, the scale is `estimated` and warnings say why.
- Records live in `references/calibrations.json` and `references/measurements.json`; both actions append a `plan` timeline event, return ready-to-paste `planEvidence`, and never edit `plan.json`. Edit the plan yourself with `action: "save"` and cite the evidence ids.
- **Limits:** a 2D image-plane ruler only. It does not solve the camera or correct lens distortion/perspective depth. A base-plane calibration must not be used for the shade rim at another depth, and each view needs its own calibration. Treat out-of-plane or perspective-foreshortened distances as `estimated`. For a bounded single-view planar pose, use `reference.planar_pose` (`engine action=call`, see below); it is analysis-only and never writes `plan.camera`.

### Build and render

`build.py` is normal `bpy` Python. It starts from an empty factory scene; `ba_blender.py` bootstraps the selected precision runtime first (bundled by default, or the shared tree selected by `BLENDER_ANYTHING_ENGINE_RUNTIME`), so a build can use `from ba_precision import api` or `dsh_blender_runtime.kernel` without setup. Build from parameters at the top of the file, not from hand edits in Blender. The runner executes the selected `script` (default `build.py`; custom project-relative scripts are supported and tracked by `status.buildScript`), saves `<project>/scene.blend`, then automatically renders preview views into `renders/iter-NN/`. Each successful build uses the next integer iteration; earlier renders remain on disk. `auto_render: false` skips the preview for that call; `action: "render"` can later re-render the current scene. `views` and `size` override the config for one call. `build` and `render` reject `views` containing `refcam` when `plan.camera` is missing **before starting Blender**; `build.timeout_ms` must be an integer 1000–3600000.

On a successful build the plugin additionally runs an independent `audit_measure` plus the part-frame OBB task against `scene.blend` in the same headless process (written to `evidence/engine/iter-NN-measure.json` as `result` + `oriented`), validates `plan.contract` and runs its declared build-stage `engineChecks` (one receipt per check at `evidence/engine/iter-NN-<id>.json`; review-stage checks run later during `compare`), writes `runs/<runId>/summary.json`, and seals `evidence/lock.json` binding the plan, references, calibration/measurement records, build script, `buildInputs`, scene, build/run summary, renders, engine receipts/selected runtime and toolchain. The build result exposes `engineMeasure`, `engineChecks`, `precisionEngine` and `lock`; lock or engine-check failures are reported as warnings, and a failed lock creation leaves `lock` null rather than faking success. Build failure does not increment the iteration or write a new lock. Build requires an existing `project.json` (created by ingest/plan); a failed tool call in an empty or arbitrary directory does not create a project or timeline. `doctor` runs the required `precisionEngine` integrity check for the selected runtime before you rely on any of this.

Before a build starts, `build` takes a project-local `.build.lock` with O_EXCL and writes pid/token/time. A concurrent build sees a fresh lock and returns `ok:false`, `code:"BUILD_BUSY"` without starting an iteration or touching the scene; the lock is released in `finally` after success or failure. A lock older than `2 × blenderTimeoutSeconds` (minimum 60 s) is considered stale and is reclaimed; the lock JSON is token-checked so a stale owner cannot delete a newer lock. Do not delete a fresh lock while a build is running.

`views`, `size` and `engine` override the config for one call. The default preview is Workbench with material viewport colours (synced from Principled BSDF Base Color where possible), auto-framed orthographic cameras, and a neutral background. Pass `engine: "eevee"` (or set `renderEngine: "eevee"`) to render the scene's own materials and textures with EEVEE instead. EEVEE previews use AgX with the Medium High Contrast look, a 24 fps 8-bit RGB PNG output and 32 samples. The scene's own world and light objects are preserved: a scene without a world gets a temporary dark blue-grey world, and a scene without light objects gets temporary key, fill and rim sun lights. Temporary helpers are removed after rendering and never saved to the `.blend`; `report.json` records `engine`, `engineRequested`, and a `lighting` summary (`sceneWorld`, `sceneLightCount`, `temporaryWorld`, `temporaryLights`). It is a QA preview; add lights, world or cameras in `build.py` when you need controlled lighting or your own final renders. EEVEE needs a working GPU/OpenGL context for Blender's background render; if the machine cannot provide one, fall back to Workbench. The exporter excludes cameras and lights.

### Precision engine tool (`blender_anything_engine`)

The fifth tool is read-only reference/analysis/audit access to the selected precision runtime (bundled by default, or the shared tree selected by `BLENDER_ANYTHING_ENGINE_RUNTIME`; shared provenance records `license:null` and resolves a relative env path against the repository root). No geometry, material, rig, scene edit or export is exposed here. `reference.planar_pose` is a local analysis op implemented in this repository (`ba_camera.py`), not a vendored-runtime operation.

| Action | Use |
| --- | --- |
| `catalog` | Lists six families and 39 operations with mode, build/review contract eligibility, verdict rule and summary. `family` optionally filters; no Blender starts. |
| `help` | Returns usage, signatures and constraints (an operation lookup also reports contract/review metadata); top-level `help` prints usage, family counts, `denyArgs` and `buildOnly`; pass `family` and/or `op`; no Blender starts. |
| `call` | Runs one catalog operation in a fresh headless Blender process. Requires `family`, `op`, `project_dir`; optional `args` object and `timeout_ms` (1000–600000, default 120000). The tool text prints the Result JSON inline (truncated at 6000 characters with a pointer to the receipt); results over 48 KB are omitted inline and referenced by receipt. |

Families and operation counts: `reference` (10: image digest/scan/probe/measure/calibration/crop/annotate/diff/rectify + `planar_pose`), `fit` (1: silhouette fitting), `planning` (10: shape/vehicle/human/face planning), `audit` (9: mesh/scene/duplicate/connectivity/gate/drift/measure/overlap/interference), `assembly` (3: clear_check/asm_scan/asm_gate), `visual` (6: visual report and QC diagnostics). The catalog is `src/engine-catalog.json`; call `help` for the exact signature instead of guessing arguments.

Constraints and behavior:

- `args` must be a JSON object. Input paths are **project-relative or absolute file paths**, not reference IDs; reference-ID token resolution is not promised. Do not pass `file`, `file_a`, `file_b` or `manifest` (the denylisted keys, rejected recursively at any depth) or output keys (`out`, `out_dir`, or keys declared by the operation). The tool manages output paths and writes artifacts under `evidence/engine/call-NN-<op>/artifacts/`.
- Every call writes `evidence/engine/call-NN-<op>.json`; the response returns `receipt` and `artifacts` (path, bytes, sha256). `callId` increments. The tool text prints the Result JSON inline (6000-character preview; the full result stays in the receipt), while results over 48 KB are omitted from the structured response (`resultOmitted:true`, `resultFile`) and remain in the receipt. `timeout_ms` is 1000–600000, default 120000.
- Scene operations (`mode: scene`) require existing `scene.blend`, load it read-only in a fresh Blender process, and check its SHA-256 before/after. No catalog op saves the scene; `sceneUnchanged:false` makes the result unreliable/failed. `mode: empty` operations start a fresh scene without loading the project scene.
- Gate operations return `execution=completed|failed|unavailable` and `verdict=pass|fail` (`unavailable` when they did not run). `ok:true` means executed, not necessarily pass. Analysis operations return `execution` and numbers with no quality verdict. The tool result includes `verdict`, `reason`, `callId`, receipt, artifacts and duration.
- Contract engine checks: **build stage** accepts the ten read-only gate ops `audit_mesh`, `audit_scene`, `audit_duplicates`, `audit_connectivity`, `audit_gate`, `audit_overlap`, `audit_interference`, `clear_check`, `asm_scan`, `asm_gate`; **review stage** (v0.9+) accepts only `visualreport_report` with `stage:"review"` and a 1-based `pair` (1–6) plus whitelisted non-path args (see Plan contract). Other file-based QC operations (`qc_compare`, etc.) can be called by a user but are not contract checks; array-level QC is not exposed. Ad-hoc calls are not sealed into the build lock (only build-time `audit_measure`, the oriented slot in its receipt, and declared build-stage `engineChecks` receipts are). Declared `requiredReferences`/`minComparePairs` are enforced by `review`, `critic` and review-stage engine checks (a warning is emitted if they are declared without any of those). Runtime selection details (relative env path, `license:null`, recomputed digest) are in §5 Environment-only switches.
- Build-only operations remain in `build.py`: geometry generation/loft/surface/booleans/UV/sculpt, material creation, rigs, render setup, scene edits and delivery exports. Example:

  ```python
  from ba_precision import api
  shapegen = api("geometry.shapegen")
  shapegen("revolve", {"profile": [[40, 0], [40, 80]], "name": "Shade"})
  # after boot, dsh_blender_runtime.kernel.kit.api(address) is equivalent
  ```

Example call:

```text
blender_anything_engine {
  action: "call", project_dir: "D:/work/nook-lamp",
  family: "audit", op: "audit_measure", args: {}
}
```

This writes `evidence/engine/call-01-audit_measure.json`, returns the AABB/gap measurements, and verifies `scene.blend` did not change. For reference-image work pass ordinary image paths, e.g. `family:"reference", op:"img_probe"` with `args:{ path: "references/image-01.png", ... }`; inspect `help` for the exact argument names.

### Planar camera pose (`reference.planar_pose`)

`reference.planar_pose` is the 39th engine operation (catalog address `local.camera`, `mode: empty`, analysis only — not a contract gate). It is implemented in `scripts/ba_camera.py` with Python + NumPy only (no bpy/OpenCV/scipy), never loads `scene.blend`, writes no files and never edits `plan.json`.

Example call with six synthetic planar correspondences:

```text
blender_anything_engine {
  action: "call", project_dir: "D:/work/nook-lamp",
  family: "reference", op: "planar_pose",
  args: {
    image_points: [[272,288],[368,288],[368,192],[272,192],[320,240],[320,208]],
    world_points: [[-0.06,-0.06,0],[0.06,-0.06,0],[0.06,0.06,0],[-0.06,0.06,0],[0,0,0],[0,0.04,0]],
    focal_px: 400,
    principal_point: [320,240],
    image_width: 640,
    image_height: 480,
    refine: true
  }
}
```

Inputs:

| Argument | Meaning |
| --- | --- |
| `image_points` | At least 4 pixel coordinates `[u, v]` (finite; origin top-left, +y down). |
| `world_points` | Same length as `image_points`; each `[X, Y]` or `[X, Y, Z]` on the plane `Z=0` (`abs(Z) <= 1e-8`; 2D points are treated as `Z=0`). Units are whatever you use consistently; `*_m` fields assume metres. |
| `focal_px` | Optional positive focal length in pixels. Takes precedence over the millimetre fields. |
| `focal_length_mm`, `sensor_width_mm`, `image_width` | Alternative full-intrinsics input: `focal_px = focal_length_mm * image_width / sensor_width_mm`. |
| `principal_point` | Optional `[cx, cy]`; otherwise `image_width` + `image_height` give the image-centre principal point. |
| `image_width`, `image_height` | Positive pixel dimensions (used for principal-point default, focal derivation and output metadata). |
| `refine` | Optional boolean, default `true`: bounded Levenberg–Marquardt refinement of the homography in normalised coordinates; the refined result is kept only when it reduces pixel RMS. |

Outputs on success: `ok`, `method` (`normalized_dlt` or `refined_dlt`), `refined`, `iterations`, `homography`, `pointCount`, `reprojectionRmsPx`, `reprojectionMaxPx`, `residuals` (`[{index, errorPx}]`), `intrinsics` (`{focalPx, cx, cy, imageWidth?, imageHeight?}` or null), `pose` (null without complete intrinsics; otherwise `{convention:"opencv", R, t, cameraPositionWorld, forwardWorld, upWorld, reprojectionRmsPx, poseReprojectionRmsPx}`), `suggestedPlanCamera` (null without a pose; otherwise `{position_m, look_at_m, focal_length_mm?, sensor_width_mm?, confidence:"estimated", source:"planar_pose", notes}`), `warnings`, `note`. Invalid input or degenerate/ill-conditioned geometry returns `{ok:false, error, warnings}`; the engine call then reports a failed execution and still writes its receipt.

Conventions and cautions:

- Pose uses OpenCV camera coordinates: `Xc = R Xw + t`, +Z forward, +Y down, +X right; `R` is projected to SO(3) with `det=+1`; `cameraPositionWorld = -R^T t`, `forwardWorld = R^T [0,0,1]`, `upWorld = R^T [0,-1,0]`. Both global signs are evaluated and the solution with all world points at positive depth is chosen; a back-side view returns its positive-depth solution with a warning.
- Top-level `reprojectionRmsPx`/`reprojectionMaxPx` are measured from the homography; `pose.reprojectionRmsPx` mirrors that solve RMS, while `pose.poseReprojectionRmsPx` is measured from `K [R | t]`. A large pose RMS relative to the homography RMS raises a warning to check the intrinsics.
- `suggestedPlanCamera` is an **estimate** (`confidence:"estimated"`, `source:"planar_pose"`); it is never written to `plan.json`. If you adopt it, save `plan.camera` yourself (and keep the confidence honest). `look_at_m` is the optical-axis point at the target centroid's mean depth; camera roll is not representable by `plan.camera` (`upWorld` is authoritative). With `focal_px`-only intrinsics, the suggested camera omits `focal_length_mm`/`sensor_width_mm` and **cannot be saved directly as `plan.camera`**: convert with `focal_length_mm = focal_px * sensor_width_mm / image_width` (for example sensor width 36 mm), or pass the millimetre triple (`focal_length_mm` + `sensor_width_mm` + `image_width`). The `ba_camera.py` note states the same.
- **Limits:** single view; planar `Z=0` targets only; no lens distortion, skew or principal-point solving; focal/intrinsics are required for pose and are not guessed; four noisy points may interpolate exactly and keep the DLT solution; near-collinear/coincident/near-horizon configurations fail explicitly; it is **not** multi-view SfM, photogrammetry or texture reprojection. For multi-view pose or real lens distortion, use external tools (see [external-tools.md](external-tools.md)).


### Evidence lock and `evidenceCurrent`

A successful build writes `evidence/lock.json` (schemaVersion 1). It is the snapshot of what the build used, not a quality claim:

- Identity: `iteration`, `buildRunId`, `createdAt`/`updatedAt`.
- `files`: `plan`, `reference`, `referenceFiles`, `calibrations`, `measurements`, `buildScript` (path + snapshot hash), `buildInputs[]`, `scene`, `buildReport` (run summary), `renderReport`.
- `renders[]`, `engineMeasure` (outcome/execution/counts/receipt; the receipt holds the world AABB `result` and, when the plan had parts, the `oriented` part-frame slot), `engineChecks[]` (build-stage checks), `engine` metadata (selected runtime source/version/treeDigest/manifest/kernel; shared selections record `source:"shared"`, `license:null`, `manifestSha256:null` and `sourcePackage:"shared-runtime"`), `toolchain`, `warnings`. Review-stage receipts are **not** in the lock: they live under `reviews/engine/`, are bound into `latestReview.reviewEngineChecks` and are validated against the current review/lock by the contract `engine` check.

`verifyEvidenceLock` checks that the selected runtime is intact (vendored tree or shared source digest), the lock belongs to the latest successful build iteration/runId, all locked files still hash-match (and optional files absent at build time remain absent), engine receipts are present, and renders match. Any edit to the plan, references/derived images, calibration/measurement records, `buildInputs`, `build.py`, `scene.blend`, renders, engine receipts, the vendored runtime or the selected shared runtime tree makes `evidenceCurrent` fail with explicit missing/changed paths (`stale[]`). With `BLENDER_ANYTHING_ENGINE_RUNTIME` set, the lock stores the shared source `treeDigest`; a relative value is resolved against the repository root, and `license` is `null` because an unverified shared tree's license is not asserted. Changing any source file in that tree makes the contract stale until you rebuild and reseal (or switch back to the bundled runtime and rebuild). To recover, rerun the affected step: save the plan, rebuild, rerun checks or, if only build inputs changed, rebuild. A rebuild creates a new lock and a new iteration; re-run compare and any critic/ledger steps required by your contract.

A standalone `render` updates `latestBuild.renders` when rendering the current build iteration. It refreshes the lock **only when the lock exists and its `iteration` matches the rendered iteration**, and only the `renders`, `files.renderReport` and `updatedAt` slots. It does not re-verify or rebuild other bindings, so changing a build input and only re-rendering will still fail `evidenceCurrent`; rebuild and re-seal instead. If no matching lock exists, render output stays on disk with a warning and the lock is unchanged.

Projects with no `plan.contract` are not required to have a lock: they still export. If a lock exists, the manifest records it. A lock-creation failure on build is reported as a warning and never invented; a contract that needs evidence will fail `evidenceCurrent` until a build seals it.

### Lookdev studio rig (optional)

Pass `lookdev: true` to `build` or `render` (or set `renderLookdev: true` in config) for a temporary studio look: **three area lights scaled to the object** (key, fill, rim), a neutral dark world and a large ground plane, rendered with EEVEE and AgX Medium High Contrast. Lookdev implies EEVEE and overrides the call's `engine` choice; it is meant for a beauty check after the QA rounds, not as reference-matching evidence.

- While the lookdev render runs, existing scene light objects are hidden and the scene world is swapped for the studio world. Everything is restored after the render; temp lights, floor mesh/material and world are removed and `scene.blend` is never saved from a render. `report.json` records `lookdev: true`, `lighting.lookdev.enabled`, `bypassedSceneLightCount`, `bypassedSceneWorld`, the light list, and `temporaryLights`.
- The rig is temporary and not stored in the blend. If you want it for real, copy the idea (not the transient objects) into your `build.py` lights/world. For the scene's own lighting, use `engine: "eevee"` without `lookdev`.
- `report.json` also records `lookdev` as a boolean. The render result and build result include `lookdev`; timeline entries carry `lookdev: true`.
- **Optional local HDRI:** pass `lookdev_hdri: <path>` (project-relative or absolute; CLI `--lookdev-hdri PATH`) to `build`/`render`. It implies lookdev, accepts `.hdr`, `.exr`, `.jpg`, `.jpeg`, `.png`, `.webp`, `.tif`, `.tiff`, never downloads or resolves a URL and fails clearly on a missing/invalid file. The temporary lookdev world is replaced by an environment texture (strength 1.0) while the area lights and floor remain; report fields include `lighting.lookdev.hdri = {path, strength, used, source: "local-file", width, height}` and top-level `lookdevHdri`; a decode failure falls back to neutral world with `used:false` and a warning. Cannot be combined with `qa_style`. A local HDRI lookdev is a look check, not reference-lighting evidence.

### Reference camera and `refcam`

Adding `plan.camera` enables `views: ["refcam"]` on `build` or `render`. `refcam` uses a real perspective camera at `position_m` looking at `look_at_m` with `focal_length_mm` (sensor width defaults to 36 mm), instead of the auto-framed orthographic QA views. Its view entry has `camera.type: "PERSP"`, `location`, `rotationEuler`, `lens`, `sensorWidth`, `lookAt`, `source` and `confidence`; `report.json` records the parsed `refcam` block. `refcam` needs the camera block: build/render reject it before starting Blender if `plan.camera` is missing (preset/recipe dry-runs also report the missing camera).

This is an explicit estimate for framing/comparison, not a calibrated camera solution; do not claim same-camera or pixel accuracy. Without a camera block all existing orthographic views and the bbox-normalized silhouette diagnostics work as before. `refcam` can be mixed with orthographic views in one call and combined with `lookdev: true`; the `render_views`/`build` steps of presets and recipes are also checked for `plan.camera` in dry-run. Plan camera fields are documented in `skills/blender-anything/references/plan-and-evidence.md`.

### Mesh QA and plan/bounds check

Every build/inspect report includes `meshAudit`: a read-only bmesh audit over each evaluated mesh (modifiers included, scene not rewritten). Per mesh it records `boundaryEdges`, `nonManifoldEdges`, `degenerateFaces` (area below 1e-10 m²), `looseVertices`, `nonFiniteVertices`, `negativeVolume` (closed manifold meshes only), `negativeScale`, `materialSlots` and `emptyMaterialSlots`; the summary has `ok`, `topologyOk`, `checkedMeshObjects`, `counts`, `objects` and `warnings`.

- Warnings cover non-manifold edges, degenerate faces, loose vertices, non-finite coordinates, negative scale, missing material slots, empty material slots and inward normals on closed meshes. `ok` is also false when an image texture is missing (`counts.missingImageTextures`). Warnings are advisory QA, not a geometry rewrite.
- `boundaryEdges` / `openSurfaceObjects` are reported for open surfaces (shade shells, planes) but do not fail the audit. Per-face winding is not asserted; negative volume is computed only for closed manifold meshes.
- Build output shows `Mesh QA clean` or the warning count, includes `stats.meshAudit`, and carries the warnings in `warnings`. `review action=status` adds a `meshAudit` checklist item and `state.meshAudit`.
- `state.planReconciliation` (computed when a saved plan and a successful build exist) is a **weak** check: it treats `dimensions_m` as an axis-aligned box, `position_m` as the part centre, ignores rotation, and builds an envelope only when every part has both fields. Levels: `consistent` (per-axis actual/declared 0.67–1.5), `check` (outside that range — warning), `partial` (common when a part such as a cable lacks dimensions), `unavailable`. It does not block export or replace plan validation.

- `stats.qualityAudit` is a separate advisory summary: `{ok, warnings, checks:[{id, ok, detail}], thresholds, note}` with checks `empty-scene`, `no-mesh`, `no-materials`, `triangles-high` (> 2,000,000 evaluated triangles), `triangles-zero`, `bounds-zero-size`, `bounds-scale` (longest extent outside 1 mm–1000 m) and `unlinked-objects`. Its warnings are also appended to `stats.warnings` / build warnings; review `status` exposes `state.qualityAudit` and its warnings. `ok:false` means warnings were raised; it never blocks builds, never changes geometry and never gives a score. Deliberately does not guess floating/intersecting parts — judge those from renders and `planReconciliation`.
- **QA shading passes:** pass `qa_style: "clay"` or `"wire"` to `build` or `render` (JS option `qaStyle`; Blender CLI `--qa-style`). Clay is neutral matte workbench shading for form/silhouette; wire is a topology wireframe (temporary evaluated wireframe copies; originals untouched). Both force Workbench and are rejected when combined with `lookdev: true` / `lookdev_hdri`. Output names are style-prefixed (`clay-iso.png`, `wire-front.png`), `report.views[]` gains `baseView` and `style`, top level has `report.qaStyle`/`report.qa`; results and `latestBuild` carry `qaStyle` and style-prefixed renders, which `compare` accepts by name. Normal view files are never overwritten; run a normal render to restore default `latestBuild.renders`. See `skills/blender-anything/references/pbr-values.md`.

### Compare

`pairs` accepts at most six entries. Reference tokens: `image-01`, a frame id, a detail-crop id, or paths. Render tokens: latest view names (`front`, `iso`, ...) or paths. The result is `reviews/compare-NN.jpg` plus a JSON report. The report's mean_luma / contrast / mean_saturation / edge_density / mean_rgb are pixel diagnostics only. Without `pairs`, the tool makes `reviews/render-sheet-NN.jpg`, explicitly not a reference comparison.

**Silhouette diagnostics (optional, conservative).** When both images have a near-uniform border (for example a neutral render background or a plain studio shot), `ba_compare.py` estimates the foreground via border-connected background components. If that mask is fragmented (a light object on a light backdrop), it retries once with border-seeded GrabCut (`maskSource: "grabcut-border-seeded"`); if the border is not uniform or recovery is unreliable, it reports `available: false` rather than guessing. Each mask is cropped to its foreground bounding box, scaled uniformly and centred on a 256×256 canvas, then compared as **bbox-normalized shape diagnostics** — not same-camera alignment and not an accuracy score.

- Per-pair report field `silhouette`: `available`, `alignment: "bbox-normalized"`, `maskSource` (`border-background` or `grabcut-border-seeded`), `iou`, `boundaryMeanPx`, `areaRatio`, `aspectDelta`, `referenceAspect`, `renderAspect`, `canvas` and nested reference/render mask info (`borderFraction`, `foregroundFraction`, `largestComponentShare`). When the border is not uniform or mask recovery is unreliable, `available: false` with a `reason`; the rest of compare is unchanged.
- With a pairs comparison, an overlay is written beside the report as `reviews/compare-NN-silhouette-NN.png`: **grey = overlap, green = reference only (missing in render), pink = render only (extra in render)**. The compare result returns `silhouetteOverlays`, `silhouetteAvailablePairs` and a `silhouetteNote`. Read overlay files with `read_image`.
- Interpret overlays as a prompt for what to inspect (large green = missing volume; large pink = extra volume), not as a pass/fail threshold. Use plain-background references for reliable masks; complex photographic borders are reported as unavailable rather than guessed.
- **Explicit masks:** pair entries may include `referenceMask` and/or `renderMask` (project-relative or absolute path to a mask image). An explicit mask overrides the automatic border/GrabCut mask for that side: `maskSource` becomes `explicit-mask` when both sides are explicit or `mixed` when one side is; absent masks keep the old behavior exactly. Masks accept alpha (when not near-opaque) or luma; coverage ≥128 is foreground. They are validated (non-empty, not mostly intermediate, foreground fraction 0.004–0.97); differing mask/image dimensions are allowed with a warning (`sizeMatchesImage:false`). Report warnings are also returned by the JS compare result. Explicit-mask side info includes `maskPath`, `maskWidth`, `maskHeight`, `foregroundFraction`, `threshold`, `channel` and `sizeMatchesImage`.
- **Lock binding (v0.8+):** a pairs comparison records `pairRefs[]` (label, reference ids/path/hash, render path/hash), `lockSha256`, `buildIteration`, `reportSha256` and `sheetSha256` in `project.latestReview`, and returns `reviewBinding`. When the plan declares review-stage contract checks, `compare` runs them before saving and adds `reviewEngineChecks` to `latestReview`, `reviewBinding` and the result (see below). `pairRefs[].referenceIds` list every known alias of the reference path, including both the `imageOverview` alias and its derived path, so `requiredReferences` accepts either token. A review is current only while those hashes and the lock digest still match the current lock; a rebuild, render refresh or file edit makes the old review stale, and the contract `review`/`critic` checks fail until you re-run `compare` with pairs. A render-only gallery (`pairs` omitted) does not bind or replace `latestReview` and does not run review-stage checks; it writes a render sheet and is not a reference review.

#### Review-stage contract checks during compare

When `plan.contract.engineChecks` contains entries with `stage: "review"`, `blender_anything_review {action: "compare", pairs}` runs them against the bound pairs:

```json
{
  "id": "front",
  "op": "visualreport_report",
  "stage": "review",
  "pair": 1,
  "args": { "label": "front", "iou_pass": 0.95, "iou_fail": 0.85, "max_missing_frac": 0.02, "max_extra_frac": 0.02, "save_images": true }
}
```

- The pair index is **1-based** into the `pairs` passed to this compare (1–6). `ref`, `render`, `views`, `out_dir`, file selectors and any non-whitelisted key are rejected by plan validation; inputs come from the bound pair and outputs are tool-managed.
- Only `visualreport_report` is review-contract-enabled today; its whitelist is `px_per_mm`, `targets`, `max_defects`, `ref_box_px`, `render_box_px`, `label`, `iou_pass`, `iou_fail`, `max_missing_frac`, `max_extra_frac`, `save_images`. Thresholds are user-declared, not a quality standard.
- Each check runs in a fresh headless engine process. Receipts are written to `reviews/engine/<reviewId>-<id>.json` (for example `reviews/engine/compare-01-front.json`), artifacts under `reviews/engine/<reviewId>-<id>/`; the summary stores `stage`, `pair`, `pairKey`, `argsSha256`, execution/verdict, receipt path and SHA-256. The result returns `reviewEngineChecks`, and `reviewBinding.reviewEngineChecks` is saved.
- A failing review check does not throw or prevent the sheet from being written: `compare` returns the failed summary and a warning, and the contract `engine` check blocks strict export until it passes. A missing/out-of-range pair also fails the check (and is rejected earlier by plan validation when the contract is saved).
- Review receipts bind to the current review report/sheet, pair reference/render hashes, `buildIteration`, `lockSha256`, args hash and runtime `treeDigest`. Re-running compare writes a new review and new receipts; editing a receipt, report, sheet or pair image afterwards makes the contract fail. Adding or changing a review check in the plan requires re-running `compare`.
- Because the critic binding includes review-check summaries when present, prepare/record the blind critic **after** the final compare. Projects without review-stage checks keep the old binding shape and behavior.
- **Coverage:** `requiredReferences` and `minComparePairs` are enforced by `review`, `critic` **and** review-stage engine checks (the engine check compares the same pair count/reference coverage). Declaring them without any of those checks emits a plan-validation warning (not an error) because nothing would enforce them; `review` alone still checks them. `manifest` is a denylisted key at any depth, like `file`/`file_a`/`file_b`.

### Team handoff (`review action=handoff`)

`blender_anything_review {action: "handoff", project_dir}` writes the next numbered snapshot under `reviews/handoffs/`:

```text
blender_anything_review { action: "handoff", project_dir: "D:/work/nook-lamp" }
→ writes reviews/handoffs/handoff-01.json and reviews/handoffs/handoff-01.md
```

- **Contents:** schema/kind/id/timestamp/plugin version; project title/dir/iteration and latest build (iteration, runId, ok, at); status summary; evidence lock path/SHA-256/iteration/runId/engine and `evidenceCurrent`; evaluated contract, legacy acceptance and checklist; latest review (sheet/report/pairs/buildIteration/lockSha256) and `reviewEngineChecks`; critic summary; ledger summary; open defects across the persistent registry sorted by priority and grouped by `owner`, with an explicit `unowned` list — owner names such as `__proto__`/`constructor` are preserved as own JSON keys; artifact descriptors (`role`, `path`, `exists`, `bytes`, `sha256`) for plan/Markdown/references/calibrations/measurements/**actual build script** (from `status.state.buildScript.path`, including custom scripts)/scene/lock/iterations/review report+sheet/deliverables/review-engine receipts; `warnings`, `nextSteps`, `limits`.
- **Files:** JSON is authoritative; `handoff-NN.md` is a readable summary (the file name is `handoff-NN.md`, not uppercase `HANDOFF.md`). Numbering is per project and monotonically increasing (`handoff-01`, `handoff-02`, ...).
- **No mutation:** it never changes the plan, lock, renders, review, ledger or deliverables. Only the tool wrapper appends a `handoff` timeline event. It is a point-in-time snapshot — evidence hashes must be re-checked after any edit, and it does not grant write access, create tasks/notifications, resolve defects or replace contract checks. The ledger's `owner`/`part` fields make the grouped defects actionable.


### Review presets (`review-preset.json`)

A project can store a deterministic sequence of review/render/export steps in `<project>/review-preset.json` (schemaVersion 1, at most 12 steps):

```json
{
  "schemaVersion": 1,
  "name": "final review",
  "stopOnError": true,
  "steps": [
    { "action": "compare", "pairs": [{ "reference": "image-01", "render": "iso", "label": "overview" }] },
    { "action": "render_views", "views": ["iso"], "size": 320, "engine": "eevee", "lookdev": false },
    { "action": "export", "basename": "final-model" }
  ]
}
```

Call `blender_anything_review` `{action: "preset", project_dir, preset?, dry_run?, stop_on_error?}`. With a `preset` object, `dry_run: true` only validates and returns the plan — it does not save `review-preset.json`, change the timeline, or execute any step. Without `dry_run`, the preset is validated, saved to `review-preset.json`, then executed. Omit `preset` to load the existing file. Prerequisites are checked before any step: compare tokens must resolve against `references/reference.json` and current renders (views created by an earlier `render_views` step count as projected), and render/export require `scene.blend`. If not ready, the action returns `ok:false`, `code:"PRESET_NOT_READY"`, `steps[].missing` and starts nothing. Each executed step is also a normal `compare` / `render` / `export` timeline event. `stopOnError` defaults from the preset (true); `stop_on_error` can override it per call. `steps[]` records per-step `ok` and `summary`. A `compare` step runs declared review-stage checks and refreshes the lock-bound review; an `export` step is subject to the plan contract: a strict `CONTRACT_NOT_MET` stops the preset/recipe (or is reported as a failed step) without writing deliverables.

### Review recipes (`review-recipe.json`)

A recipe is a copyable version of a preset. Copy `<project>/review-recipe.json` into another project and run `blender_anything_review` `{action: "recipe", project_dir, recipe?, dry_run?, stop_on_error?}`. It uses schemaVersion 1 and the same top-level fields (`name`, `description`, `stopOnError`, up to 12 `steps`) but allows one extra step type: `build` (`script?` relative path, default `build.py`; `auto_render?`; `views?`, `size?`, `engine?`, `lookdev?`, `timeout_ms?`). Allowed steps: `build` → `compare` → `render_views` → `export`. A build step runs the full build (automatic measurement + part-frame OBB, build-stage contract engine checks and evidence lock), so a recipe can refresh the lock; a strict export step is still gated by `plan.contract` (and review-stage checks are refreshed by a `compare` step).

The same pattern as presets applies: a `recipe` object is validated and, without `dry_run`, saved to `review-recipe.json` before execution; omit it to load the existing file. `dry_run` returns the planned sequence and missing prerequisites without writing anything. `planRecipe` treats a ready build step as making `scene.blend` and its auto-rendered views available to later steps; missing build scripts, scene and camera prerequisites are reported before execution (`code:"RECIPE_NOT_READY"`). Each executed step records its normal timeline event. Recipes never read another project path or global recipe directory; copying the JSON file is the import mechanism. The same recipe dry-runs to the same step list in two equivalent projects.

### Acceptance checks and the iteration defect ledger

`blender_anything_review` `action: "status"` returns two distinct signals:

- The legacy top-level `acceptance` object (`ok`, `checks` for `plan`, `buildMatchesScript`, `meshAudit`, `reviewAfterBuild`, `exportAfterReview`, `glbReadback`, `missing`, note) is derived from the timeline plus latest state. It answers only “was the evidence workflow completed?”, never “is the model good?”. A compare after export clears `exportAfterReview` until the next export. Render-gallery compares (`mode: "gallery"`) are ignored for `reviewAfterBuild`; a latest comparison whose `buildIteration` differs from the latest build iteration makes `reviewAfterBuild` fail (the status `review` checklist item is marked stale with the iteration mismatch). `buildMatchesScript` uses the actual build script path/name (custom scripts included). Blind critic verdicts do not close these legacy checks.
- When `plan.contract` exists, top-level `contract` is the evaluated contract: `ok`, `acceptance`, `requiredChecks`, per-check `checks` (including implicit `evidenceCurrent`), `errors`, `warnings`, `coverage`, `notHeld`, `preconditions`, `lock`, `requiredParts` and `toleranceMm`. The checklist gains a `contract` item. `state.readyForExport` is true when a build and renders exist and the contract is absent, met, **or advisory**; a failing strict contract makes it false even if legacy acceptance passes. When an **advisory** contract is not met, `contract.ok` stays `false` but the `contract` checklist item is `ok:true` with detail `not met (advisory; export not blocked): ...`, and the summary says `plan contract not met (advisory)`; warning text says export is not blocked. `review status` reports both, so inspect `contract.ok` for gate status and `acceptance.ok` for workflow history.

The same status result exposes `state.iterationLedger` when a ledger exists.

#### Defect ledger schemaVersion 2 (cross-round registry)

`blender_anything_review` `{action: "ledger", project_dir, iteration?, defects, summary?, carry_forward?}` writes/updates `reviews/iterations.json` for one iteration (default: latest build iteration, or last ledger iteration + 1). SchemaVersion 2 has a persistent `registry` of defects plus per-round snapshot entries:

- Allowed defect fields: `{priority: "P0"|"P1"|"P2"|"P3", observation, evidence: string | string[], area?, id?, status?: "open"|"fixed"|"accepted", part?, owner?}`. New defects require priority, observation and evidence and **must omit `id`**; IDs are allocated as `D-01`, `D-02`, … globally and are never reused across rounds.
- To update an existing defect, pass its `id` with only the fields to change, e.g. `{id: "D-03", status: "fixed"}`. Unknown IDs, empty updates, duplicate IDs in one call, invalid fields/statuses and missing evidence for new defects are rejected without consuming an ID. An empty `defects` array is allowed for a clean round.
- `carry_forward` (default `false`) copies all currently open registry defects into this round's snapshot before applying new/update operations. Accounting and stop advice always read the registry, even without `carry_forward`; the snapshot is the per-round record. Re-recording an iteration replaces its snapshot but never deletes registry defects or reuses IDs.
- Result fields include `entries`, `latest` (snapshot counts), `previousP0P1`, `currentP0P1` (open P0/P1 in the latest snapshot), `openAcrossRounds` (total/byPriority/byPart/byOwner/unowned), `openAcrossP0P1`, `previousOpenAcrossP0P1`, and heuristic `stop`: `p0-p1-clear` (zero open P0/P1 across the registry), `no-p0-p1-progress` (cross-round open P0/P1 did not decrease since the previous recorded round), or `continue`. This is a structured ledger and stop aid, not a score. SchemaVersion 1 files migrate in memory on read and are written back as v2 on the next record; historical entries/IDs are preserved.

Example round with one new P1 and one fixed earlier defect:

```text
blender_anything_review {
  action: "ledger", project_dir: "D:/work/nook-lamp", iteration: 2,
  carry_forward: true,
  defects: [
    { priority: "P1", observation: "Shade height is 4 mm above the calibrated value", evidence: "reviews/compare-02.jpg", part: "shade", owner: "modeler" },
    { id: "D-01", status: "fixed" }
  ],
  summary: "Shade height corrected; one new material defect."
}
```

A contract with `ledger` requires the latest ledger iteration to **equal** the current build iteration (a future round larger than the build no longer passes) and `openAcrossP0P1 <= maxOpenP0P1` (default 0). The P0–P3 rubric is in `skills/blender-anything/references/review-checklist.md`.

### Palette, blind critic and optional grader

These are diagnostic review actions. They write their own reports under `reviews/` but do not modify `plan.json`, `project.json` or acceptance gates. They never add a numeric quality score.

- **Palette sampling — `review action=palette`** `{project_dir, image, regions?, max_swatches?, source_id?, out?}`. `image` is a reference id or image path. `regions` is an optional array of normalized boxes `{name?, x, y, w, h, weight?}` or `{label?, x0, y0, x1, y1}` (0–1, origin top-left); automatic dominant non-background swatches are also returned. Each region/swatch reports `medianRgb`, `hex`, `srgb`, `linear`, `baseColor` (RGBA linear), `suggestedPrincipled`, `roughnessGuidance`; regions include `uniformity {level, meanAbsDeviation}` and a warning when noisy. The action writes `reviews/palette-NN.json` (or `out` inside the project), returns `planEvidence` entries ready to paste into `plan.evidence`, and `planModified:false`. A palette sample is lit appearance → evidence at best, not albedo or a hard parameter; roughness/metallic remain material-class guesses. Full table: `skills/blender-anything/references/pbr-values.md`.
- **Blind critic with hidden controls — `review action=critic_prepare`** `{project_dir, pairs, controls?}` accepts **1–8 real pairs** and 0–2 hidden control pairs. Default controls: 1 when at least two real pairs fit under the 8-pair total cap; 8 real pairs default to 0 with a warning (real pairs are never replaced); fewer than two real pairs default to 0. Each control copies one real reference image as both sides of an extra interleaved pair. Controls are **never marked** in the packet, `brief.md` or `manifest.json`; the mapping is stored only in `reviews/critic-provenance.json`. The packet contains byte-copied reference/render images, `brief.md` (instructions + P0–P3 rubric + verdict schema) and `manifest.json` with byte sizes and SHA-256. No labels, iteration, plan, ledger, paths or build narrative are copied. Give only that folder to a separate reviewer/model with fresh context, then **`review action=critic_record`** `{project_dir, packet: "critic-NN", verdict}`. Verdict: `{packetId?, reviewer?, independent?, reviewSession?, summary?, defects: [{priority, observation, evidence, area?, id?}]}`; evidence must name files inside the packet, and builder-side citations (build.py, plan.json, ledger, iteration) are rejected. The record step re-verifies manifest hashes/size/file set, computes control health from the external provenance, attaches the current lock/review `binding`, and append-replaces the entry in `reviews/critic-verdicts.json`. Health is `healthy` only when at least one control exists and no P0/P1 cites a control image; no controls gives `not-tested`/`ok=false`; missing/corrupt/mismatched provenance gives `invalid`; P2/P3 citations are minor warnings. For any contract with `critic` (enforced by strict export), include `independent:true` and a fresh non-empty `reviewSession`, use at least two real pairs, and prepare/record after the latest lock-bound compare. Old verdicts without health/independence/binding remain visual-review records but do not pass the contract. Critic results still do not close legacy acceptance; only a contract can gate on them. `status.criticReview` exposes packets, latest verdict, health and independence declarations.
- **Optional grader — `review action=grade`** `{project_dir, pairs, iteration?, metrics?, record_history?, report_path?, disable_optional?}`. Default metric is deterministic Pillow/NumPy grayscale **SSIM**; `lpips` and `clip` are attempted only when explicitly requested and their optional dependencies are importable, otherwise they are listed in `skipped[]` with a reason and exit successfully. It writes `reviews/grader-NN.json` (or `report_path`) and, by default, appends to `reviews/grader-history.json`. `comparisons[]` only compares the same pair key + same reference path + same metric against the latest strictly earlier iteration. Every metric record has `relativeOnly:true`; there is no fidelity label and no pass/fail threshold. `status` exposes `graderHistory` and its latest run. `npm run optional:gltf -- <file.glb>` and `node scripts/optional-gltf-validator.mjs` work the same way for the optional Khronos glTF validator: they print `{available:false, skipped:true}` when `gltf-validator` is not installed.

### Optional external Sculta backend (GPL, opt-in)

Sculta is a separate GPL-3.0-or-later polyhedral modeling CLI. The plugin can call a **user-installed** Sculta CLI for dimensioned hard-surface parts with strict Booleans. It is not bundled, installed, downloaded or required, and nothing changes unless you call `action=sculta` explicitly. There is no new tool and no new bundled skill. See `skills/blender-anything/references/sculta-optional.md` for the full guide.

1. Install Sculta separately. Set `scultaPath` or `SCULTA_PATH`, or put `sculta` / `sculta.exe` on PATH. `.mjs` CLI files run through Node; `.cmd`/`.bat`/`.ps1` shims (including npm's extensionless Windows shim) are rejected rather than executed through a shell; point at `sculta.exe` or `node_modules/sculta-3d/bin/sculta.mjs`. `BA_SCULTA_DISABLE=1` forces the optional backend off. `doctor` shows a non-required `sculta` check / top-level `sculta` probe (version, path, availability) and never lowers `doctor.ok` just because Sculta is missing.
2. Write `<project>/sculta/main.sculta` and call:

```json
{ "action": "sculta", "project_dir": "/path/to/project", "script": "sculta/main.sculta", "out": ["glb", "png", "svg"] }
```

   `script` is required and must be a `.sculta` file inside `project_dir` (use a project-relative path; an absolute path inside the project is also accepted). `out` is an optional non-empty subset of `glb`, `png`, `svg` (default all) and must include `glb`; `timeout_ms` (1000–3600000) overrides `scultaTimeoutSeconds` (default 120). The action always runs `sculta eval --strict --critique --scene` — no `--no-strict` option — and writes into a fresh `sculta/runs/<runId>/`: `script.sculta` (snapshot + SHA-256), `sculta.log`, `summary.json`, and the requested `model.glb` / `preview.png` / `blueprint.svg`. The PNG is Sculta's default quad preview (512 px); it is not a matched reference camera.
3. Success requires exit 0, `glbReadback.ok === true`, `triangleCount > 0`, and every requested file present/non-empty. Only then are outputs published and `project.latestSculta` replaced. Failures return `ok:false` and a code (`SCULTA_UNAVAILABLE`, `SCULTA_STRICT_FAILED` for exit 3, `SCULTA_FAILED`, `SCULTA_TIMEOUT`, `SCULTA_READBACK_FAILED`, `SCULTA_OUTPUT_MISSING`), leave log/summary but no GLB/PNG/SVG, and never overwrite the previous successful `latestSculta`.
4. The success or failure is recorded as a `sculta` timeline event; `review action=status` exposes `state.sculta` and `artifacts` as usual. Sculta does not change `scene.blend`, `deliverables/`, the build lock or the six-check acceptance. Its outputs are an independent artifact, not the project's exported `<slug>.glb`.

```text
units("mm")
plate = box(64, 32, 6) | cut(cyl(6, 20)) | bevel(vertical, 1.5) | mat("aluminum", color=(0.62, 0.68, 0.72), metallic=0.6, roughness=0.35)
```

A near-coplanar shifted Boolean fails strict mode with `SCULTA_BOOLEAN_APPROXIMATE` (exit 3). Read the error/log, fix the model or parameters; do not bypass strict mode. The action deliberately does not expose STEP/3MF/STL/OBJ outputs in v1 — use Sculta directly if you need them.

### Export and the plan contract

`blender_anything_run` `{action: "export", project_dir, basename?}` writes `<slug>.blend`, `<slug>.glb`, `manifest.json` and `REPORT.md` under `deliverables/`. `slug` defaults to a slug of the project title (or the folder name); pass `basename` to choose one.

When `plan.contract` exists, export evaluates it **before creating `deliverables/`, before resolving Blender and before spawning any Blender process**:

- **Strict (default):** if any precondition or required check fails, export returns `ok:false`, `code:"CONTRACT_NOT_MET"`, the full `contract` result and `errors`. Nothing is written: no `deliverables/` directory, `.blend`, `.glb`, `manifest.json` or `REPORT.md`; existing deliverables are not overwritten. This is the safe failure mode — fix the project, not the lock or manifest.
- **Advisory:** failures are added as `Plan contract (advisory): ...` warnings and export continues. The manifest and REPORT still record the failed contract result, so the delivery is honest about the gap. In `status`, the same failure keeps `contract.ok=false` while the checklist `contract` item is `ok:true` (`not met (advisory; export not blocked)`) and `readyForExport` may be `true`; strict contracts never take this path.
- **No contract:** old projects without `plan.contract` skip the gate and still export. A missing plan/review remains a warning, not a block. The manifest still records an existing evidence lock and engine/review provenance when present.

Recovering from `CONTRACT_NOT_MET`:

1. Read `errors` (or `review action=status` → `contract.checks[].failures`) and fix the earliest cause: stale evidence → rebuild/re-compare; missing dimensions or built-size mismatch → correct plan/build (for rotated parts consider `builtDimensionsMode` and `rotation_deg`); missing review pairs → run `compare`; review-stage engine failure → fix the visual issue or declared thresholds, then re-run `compare` and refresh any required critic; critic failure → prepare a new packet after the current compare, record a fresh independent verdict with `reviewSession`, and resolve P0/P1; ledger failure → record the current round and close open P0/P1; build engine failure → fix the audit/gate finding and rebuild.
2. After a rebuild, re-run `compare` and any critic/ledger steps that must bind to the new lock; `status.contract.ok` and `state.readyForExport` should be true.
3. Call `export` again. The blocked attempt wrote nothing, so no cleanup of deliverables is required.

On a successful export, the manifest records `stats`, `scale`, `evidenceSummary`, `references`, `contract` (or null), `evidence` (`lock` path/sha/iteration/runId, `precisionEngine`, `files`, `engineMeasure`, `engineChecks`, `review` with `pairRefs` and sheet/report), `glbReadback` and `warnings`; `REPORT.md` includes plan, Evidence lock, Plan contract (checks, errors, coverage, Not held), statistics, references, warnings, GLB readback and limits. The export result returns `deliverables`, `contract`, `evidenceLock` and `glbReadback`.

After the exporter finishes, the plugin reads the .glb container back (no new dependency) and records `glbReadback` in the export result, manifest, delivery report (`## GLB readback`) and `project.deliverables`. Fields: `ok`, glTF `version`, `generator`, `sceneCount`, `defaultScene`, `nodeCount`, `meshCount`, `primitiveCount`, `triangleCount`, `materialCount`, `textureCount`, `imageCount`, `accessorCount`, `bufferViewCount`, `binBytes` and warnings. A readback failure or a count clearly below build stats (`meshCount`, `triangleCount`) is a warning, not a hard export failure. It is a structural readback, not a full glTF validator and not part of strict preflight.

## 7. Diagnostics and test commands

| Command | What it checks |
| --- | --- |
| `blender_anything_run {action:"doctor"}` | Environment, effective video backend, seven bundled scripts, and the required `precisionEngine` check for the selected runtime (`vendored`: 186 files/tree digest; `shared`: source tree digest; detail shows `shared` or `vendored`, shared failures are labelled, and the summary lists both environment and engine failures). |
| `node scripts/vendor_engine.mjs --check` | Vendor tree against `vendor/VENDOR.json`; add `--source <dsh-blender-plugin-dir>` to compare with an upstream checkout. |
| `& '<Blender>' -b --factory-startup --disable-autoexec --python-exit-code 1 -P tests/engine/smoke-boot.py` | Headless engine boot smoke (boot, `audit_mesh`, `audit_measure`, image tools, shapesolve, shapegen). |
| `npm run test:js` | Node unit layer (41 files): plans/contracts/dimensions, OBB modes, review-stage checks, handoff, shared runtime, benchmark camera gate, doctor runtime, lock/verify, engine catalog/receipts, critic controls/provenance, ledger registry/migration, vendor, skills/pack, tools and config. |
| `BLENDER_PATH=... npm run test:py` | Python media/compare/palette/grader/camera pose (24 tests)/local metrics (3 tests) plus 29 real-Blender helper tests; ffmpeg-only cases skip when ffmpeg is absent. |
| `BLENDER_PATH=... npm run test:e2e` | Desk-lamp pipeline through all five tools, including lock creation, EEVEE/lookdev, presets, build lock, refcam, recipe, QA depth, real engine call and review. |
| `BLENDER_PATH=... npm run test:e2e:precision` | Precision contract flow: all seven declared checks + implicit `evidenceCurrent`, build-stage and review-stage checks, handoff snapshot, strict block before deliverables, hidden-control critic, ledger, manifest provenance, tampered input stale/no-overwrite, tampered review-receipt block. |
| `BLENDER_ANYTHING_ENGINE_RUNTIME=... BLENDER_PATH=... npm run test:e2e:precision` | Same precision flow with a shared runtime selected (for example `vendor/python`). This full shared rerun passed before the review fixes; the final review-fix pass covers shared selection with the `runtime-shared` unit tests instead. |
| `npm run benchmark` | Known-truth yawed-cube OBB + planar-pose benchmark; the planar camera is gated by public thresholds (RMS ≤ 0.01 px, position ≤ 0.001 m, rotation ≤ 0.001; failure exits non-zero) and step timings are recorded; writes `.tmp/benchmark/known-truth-yawed-cube.json`/`.md` (`--out`, `--keep`). |
| `npm run validate` | Package manifest, bundle patch, locale, detail images, icon, skill discovery and required files. |
| `npm run optional:gltf -- <file.glb>` / `npm run optional:sculta -- --smoke` | Optional validators/backends; soft-skip when not installed. |

Tests write only temporary projects and never mutate committed files; `BLENDER_PATH` selects a real Blender 5.2/5.3 executable. Starting 1.0.0 the final observed totals are **227 Node tests / 41 files (225 pass, 2 optional live-Sculta skipped, 0 fail)**, **132 Python tests OK (skipped=16 ffmpeg/ffprobe-only, including 24 camera-pose and 3 local-metrics tests)**, **`PRECISION_E2E_PASS`**, **`E2E PASS`**, **`BENCHMARK_PASS`**, and **`npm run validate` 128 passed**. See [docs/testing.md](testing.md) for layers, expected results and known gaps, and [docs/verification.md](verification.md) for the recorded 1.0.0 review-fixes addendum and earlier runs.

### Known-truth benchmark

`npm run benchmark` builds a real 120 mm cube yawed 30° through the public five-tool flow and runs a six-point synthetic planar-camera solve. The planar-camera case is gated by public thresholds in `scripts/benchmark_camera_gate.mjs`: homography RMS ≤ 0.01 px, camera-position error ≤ 0.001 m, rotation max absolute error ≤ 0.001. The report records `camera.thresholds`, `camera.gateFailures`, `camera.gateOk` and `checks.cameraOk`; any gate failure throws and exits non-zero (`BENCHMARK_FAILED`), while success prints `BENCHMARK_PASS`. Step timings are written to `steps[]`/`durationTotalMs` and the Markdown summary. The review-stage `visualreport_report` thresholds in the benchmark are deliberately permissive (`iou_pass=0.01`, `iou_fail=0.001`, `max_missing_frac=0.99`, `max_extra_frac=0.99`) so the benchmark exercises gate plumbing and receipt binding, not visual quality; the measured OBB/camera numbers are known-truth accuracy checks, not a quality score.

## 8. Recovering from common problems

| Symptom | What to do |
| --- | --- |
| `export` returns `CONTRACT_NOT_MET` | Read `contract.errors` / per-check `failures` (or `review status`). Fix the first failing check; strict export wrote nothing and did not overwrite older deliverables. If the cause was a rebuild or file edit, re-run `compare` and any critic/ledger steps the contract requires, then export again. |
| Contract says `evidenceCurrent` failed | The lock no longer matches current files or the latest successful build. Follow `stale[]`/errors: re-save plan? rebuild; rebuild after editing `buildInputs`, `build.py`, references, calibration/measurement records or scene; do not edit `evidence/lock.json` by hand. Re-run compare and critic after rebuilding. |
| `doctor` says `precisionEngine` failed | If using the bundled runtime: it is missing/modified or its tree digest does not match. Restore `vendor/` or re-sync with `node scripts/vendor_engine.mjs --source <dsh-blender-plugin-dir>`; `node scripts/vendor_engine.mjs --check` must print `VENDOR OK` (186 files). If `BLENDER_ANYTHING_ENGINE_RUNTIME` is set: the shared tree failed inspection (missing `dsh_blender_runtime/__init__.py`, unreadable/symlink, or empty source set) — fix the path or unset the variable to return to the bundled runtime, then run `doctor` again. |
| `engine` / `build` fails with “Shared precision runtime not found” | `BLENDER_ANYTHING_ENGINE_RUNTIME` does not point at a Python root containing `dsh_blender_runtime` (or at the package directory itself). A relative path is resolved against the repository root, not your current directory — prefer an absolute path or a repo-relative one. Correct it (for example an installed `dsh-blender-plugin/blender/python`), or unset it to use `vendor/python`. `doctor` shows the selected source (`shared`/`vendored`) and digest; shared runs report `license:null`. |
| `builtDimensions` fails on a rotated part | Check `rotation_deg` reflects the real part frame (Blender XYZ Euler), is three finite numbers, and that `geometry` really is rotated by it; part ids/object names are matched exactly as written (whitespace is not trimmed). The measured box is a declared part-frame box, not minimum-volume. Try `builtDimensionsMode:"world"` to see the old AABB behavior. If the error warns that the receipt lacks `oriented` data, rebuild with 1.0.0 to reseal the measure receipt; explicit `oriented` requires that slot. |
| Contract `engine` fails on a review check | Read the failed summary (`execution`, `verdict`, `reason`) and the receipt under `reviews/engine/`. Fix the visual issue or adjust the declared thresholds, then re-run `compare` (which re-runs the check and rewrites the review binding). Do not hand-edit receipts, reports or sheets: any change makes the binding/hashes fail. Adding/changing a review check in the plan also requires a fresh `compare` and, if `critic` is required, a new critic packet/verdict. |
| A review-stage check does not appear after adding it to the plan | Re-run `review action=compare` with the intended pairs; `pair` is 1-based into that call (1–6). Only `visualreport_report` is review-contract-enabled; validation rejects other ops or path args. A gallery compare (`pairs` omitted) does not run review checks. |
| `handoff` snapshot seems outdated | It is a point-in-time snapshot, not a live sync. After any edit, re-run `review action=status`/contract checks and create a new handoff (`handoff-NN` increments). Inspect the recorded artifact SHA-256/existence and evidence-lock hash; it does not lock evidence or grant access. |
| `blender-craft` or `blender-production` is missing from the skill catalog | `blender-craft` is a default skill and appears after reloading/re-enabling the bundle. `blender-production` is intentionally disabled by default: set `BLENDER_ANYTHING_SKILL_PACK=full` (or a comma list containing `full`) in the host environment, reload/start a new conversation, and check logs for isolated bad manifest/pack warnings. |
| `reference.planar_pose` returns `pose:null` / `suggestedPlanCamera:null` | The homography was solved but complete intrinsics were missing. Provide `focal_px`, or `focal_length_mm` + `sensor_width_mm` + `image_width`; provide `principal_point` or both `image_width`/`image_height` (for the image centre). Pose is never guessed. For `ok:false`, read `error`/`warnings` (non-planar world points, collinear/coincident points, too few points, or ill-conditioned geometry). If the pose solved but `suggestedPlanCamera` cannot be saved as `plan.camera` (it lacks `focal_length_mm`/`sensor_width_mm` with `focal_px`-only inputs), convert via `focal_length_mm = focal_px * sensor_width_mm / image_width` (for example sensor width 36 mm) or pass the millimetre triple. |
| `engine` call rejects an argument with “manages output paths” or “file-selection argument” | Remove `out`, `out_dir`, catalog output keys and `file`/`file_a`/`file_b`/`manifest` (denied recursively at any depth); the tool writes receipts/artifacts under `evidence/engine/` and returns them. Inputs that are file paths use `path` or the catalog signature; reference IDs are not resolved for engine calls. |
| `engine` call returns `ok:false` / `verdict` is `unavailable` or `fail` | `ok:false` or `execution` failed/unavailable means the operation did not complete (read `error`, receipt `trace`, engine log); a completed gate can still have `verdict:"fail"` — fix the reported gate reason, do not treat fail as pass. Scene ops require existing `scene.blend`. |
| Contract `critic` fails on health/independence/binding | Prepare a new packet after the current lock-bound compare; default at least two real pairs gives one hidden control (or pass `controls:1`). Record a verdict with `independent:true`, a fresh `reviewSession`, no P0/P1, and no citations of control-pair images; old verdicts lack binding/health. Ensure provenance `reviews/critic-provenance.json` and packet hashes are intact. |
| Critic health is `not-tested` or `invalid` | `not-tested` means 0 controls (e.g. only one real pair, or `controls:0`); a strict contract requires ≥1 healthy control and ≥2 real pairs. `invalid` means provenance is missing/corrupt/mismatched — do not hand-edit it; prepare a new packet so mapping and manifest agree. |
| Ledger rejects an ID or update | New defects omit `id`; only existing `D-NN` ids can be updated, with at least one changed field. Unknown ids, empty updates, duplicate ids and unknown fields error without consuming IDs. A v1 ledger migrates on read and writes v2 on the next record. |
| Contract `ledger` fails although a ledger exists | A contract `ledger` check requires the latest ledger iteration to **equal** the current build iteration — a round recorded for a later iteration no longer passes. Record the ledger round for the current build iteration (`review action=ledger` defaults to it) and keep open P0/P1 within `maxOpenP0P1`. |
| Advisory contract is not met but export still succeeds / status looks inconsistent | Expected: advisory failures never block export. `contract.ok` stays `false`, but the `contract` checklist item is `ok:true` with detail `not met (advisory; export not blocked)`, `state.readyForExport` may be `true` when build/renders exist, and the summary says `plan contract not met (advisory)`. Strict contracts still block. |
| Review contract says the review is stale / not bound | Re-run `review action=compare` with pairs after the latest build or render. A gallery-only compare does not bind (and is ignored by legacy `reviewAfterBuild`); a latest review whose `buildIteration` differs from the current build iteration is stale (status marks the `review` checklist item stale). Old compare results with no `pairRefs`/`lockSha256` cannot satisfy the contract. |
| A build returns `BUILD_BUSY` | Another build owns `.build.lock`. Wait for it to finish, then call `build` again; do not delete a fresh lock. A lock older than 2× the build timeout is reclaimed automatically. |
| A review preset returns `PRESET_NOT_READY` | Read `steps[].missing`; it names unresolved reference/render tokens or a missing `scene.blend`. Fix the project (ingest/build/render first) and rerun the preset. |
| A recipe returns `RECIPE_NOT_READY` | Read `steps[].missing`: it can name the build script, a missing `scene.blend`, unresolved reference/render tokens or `plan.camera` for a `refcam` step. Fix those and rerun; a missing build script is reported before any step runs. |
| `views` includes `refcam` but there is no camera | Add `plan.camera` (`position_m`, `look_at_m`, `focal_length_mm`, `source`, `confidence`) with `blender_anything_plan` save, then rebuild/re-render. `build`/`render` reject `refcam` without `plan.camera` before starting Blender. The camera is not solved automatically (a `planar_pose` suggestion must be adopted manually). |
| Sculta action returns `SCULTA_UNAVAILABLE` | Install Sculta separately (GPL-3.0-or-later), set `scultaPath` / `SCULTA_PATH`, or put the CLI on PATH; run `doctor` to see the optional probe. `.cmd`/`.bat` shims are not supported — point at `sculta.exe` or `bin/sculta.mjs`. Sculta is never auto-installed. |
| Sculta action returns `SCULTA_STRICT_FAILED` | Sculta exit 3 means a strict invariant failed (for example `SCULTA_BOOLEAN_APPROXIMATE`). Read `error` / `logPath`, change the geometry or parameters, and rerun. There is no `--no-strict` escape hatch in this action. |
| Sculta strict failure left no files | That is intended: failed runs keep `script.sculta`, `sculta.log`, `summary.json` only and publish no GLB/PNG/SVG; the previous successful `latestSculta` is preserved. |
| `doctor` reports Blender or Python not found | Set `blenderPath` / `pythonPath` in config, or `BLENDER_ANYTHING_BLENDER` / `BLENDER_ANYTHING_PYTHON`; run `doctor` again. |
| Video ingestion fails about ffmpeg or ffprobe | Install ffmpeg (with ffprobe) and put it on PATH, or set `ffmpegPath` / `ffprobePath` (or `FFMPEG_PATH` / `FFPROBE_PATH`), then run `doctor` again. Set `videoBackend: opencv` or leave `auto` to fall back to OpenCV if it is installed. `ffprobe` is optional; ffmpeg can parse its own metadata banner. |
| Video ingestion fails about OpenCV | This happens with `videoBackend: opencv` or when no ffmpeg is found. Install `opencv-python-headless` for the selected Python or install/set ffmpeg. Images-only projects still work without either. |
| Video looks washed out and the result has an HDR/HLG warning | Extracted JPEGs are an 8-bit SDR approximation. Use an SDR source or convert the reference to SDR before ingest for colour-critical work; `colorTransfer`, `pixelFormat` and other metadata are recorded on the video source. |
| `build` returns `ok:false` | Read `logPath` / `logTail`, fix the build script (`build.py` or the custom `script`), call `build` again. Common causes: wrong property name, operator used in an invalid context, missing object references, `timeout_ms` not an integer in 1000–3600000, or a project directory without `project.json` (run ingest/plan first — a failed call on an empty directory does not create a project). |
| Preview render failed after a successful build | Calls with `auto_render` on return warnings; fix the warning then call `action: "render"`. If a mesh is too tiny/huge or the scene has no mesh, check bounds in the build report. |
| EEVEE preview is dark or looks different from Workbench | EEVEE uses the scene's own world and lights. Scenes without lights get temporary key/fill/rim suns and scenes without a world get a temporary dark blue-grey world; check `lighting` in `report.json`. Add your own light objects or world in `build.py` for full control. |
| Comparison says unknown reference id | Use ids from `references/reference.json`: source ids, frame ids, detail crop ids, or a derived sheet path. |
| Silhouette comparison is unavailable | The image border is not a uniform background (or foreground separation is ambiguous). Compare still succeeds. Use a plain-background reference, or judge shape from the side-by-side sheet; silhouette is a shape diagnostic, not a requirement. |
| Build output has wrong scale | Check `plan.scale` and the dimensions in `build.py`; remember the preview is in metres. Update the plan if the scale assumption changed. |
| `export` warns that the plan or review is missing | Save the plan / make a comparison sheet first if the deliverable needs traceability; or accept a draft export. |
| Lookdev render is too dark/bright or ignores my scene lights | Lookdev intentionally **hides** scene lights and swaps the world for a fixed temporary studio rig. Use `engine: "eevee"` without `lookdev` to render with the scene's own lights. The rig is not tunable yet; it is a look check, not a final beauty config. |
| GLB readback warning says meshCount or triangleCount is below build stats | Something visible may not have exported (e.g. hidden object, unsupported data, exporter issue). Read the export log and inspect the GLB; the file is still written. Unused build materials can legitimately be absent from the GLB. |
| Mesh QA warns about degenerate faces or non-manifold edges | These are real topology defects from duplicate/collapsed faces, open edges or faces sharing an edge with three or more faces. Inspect the named object, remove duplicates/overlaps, close the mesh or use a boolean/remesh cleanup, then rebuild. `meshAudit.objects` lists counts per object. |
| Mesh QA warns that a closed mesh has negative volume | Its face normals point inward. Recalculate normals outside (`bmesh.ops.recalc_face_normals`) or reverse the faces, then rebuild. |
| `planReconciliation` is `partial` | Not an error: the plan lacks dimensions or positions for some parts. Add missing `dimensions_m` / `position_m` only when you have evidence; the maximum-dimension ratio is still shown. `check` means the complete declared envelope differs from build bounds (per-axis ratio outside 0.67–1.5). |
| Two agents or two terminals on one project | Builds now coordinate through `.build.lock`: the second build returns `BUILD_BUSY` rather than racing. Still do not edit the build script or `project.json` while another build runs; wait for the lock to clear, then retry. `status` follows the actual script (`latestBuild.script`, including custom script paths), and a handoff snapshot records it as the `buildScript` artifact with its hash. |
| A video has a `variableFrameRate` warning or `timeConfidence` is not `pts` | VFR means `timeSeconds` is only a sampling target; read `sourceTimeSeconds` for the actual PTS where present. OpenCV fallback times are approximate by design (`opencv-seek`/`opencv-sequential`) — install ffmpeg for PTS-aware sampling. |
| A QA render says qa_style and lookdev conflict | `qa_style` forces Workbench QA shading and cannot combine with `lookdev: true` or `lookdev_hdri`. Run them as separate render calls. |
| A lookdev HDRI fails or falls back | Pass a local `.hdr`/`.exr`/image file path (project-relative or absolute); URLs, missing files and unsupported extensions fail. A decode failure sets `lighting.lookdev.hdri.used:false` and returns to the neutral studio world with a warning. |
| `qualityAudit` warns | It is advisory: inspect the named check (`empty-scene`, `no-mesh`, `no-materials`, `triangles-high`, `triangles-zero`, `bounds-zero-size`, `bounds-scale`, `unlinked-objects`). Fix real issues or explain them; it never blocks export. |
| A palette region is noisy | Pick a flatter, evenly lit patch; `uniformity.level` and `meanAbsDeviation` are returned. Keep sampled colours `estimated`; a photo does not measure roughness or metallic. |
| Critic verdict is rejected | Evidence must be files inside the packet (`reference-NN.ext`, `render-NN.ext`, `brief.md`) and must not cite builder-side files (`build.py`, `plan.json`, ledger, iteration). The packet is hash-checked: prepare a new packet after changing images. |
| Grader reports skipped metrics | LPIPS/CLIP are optional and soft-skip when their Python dependencies are absent or `disable_optional` is set. SSIM always runs; treat all values as relative-only, not a threshold. |

## 9. What this is not

This workflow does not solve multi-view camera trajectories, run photogrammetry, reconstruct geometry or depth from pixels, segment objects or project textures. It uses the DSH model's multimodal reading plus a disciplined, reproducible Blender scripting loop. Reference calibration is a 2D image-plane ruler; `reference.planar_pose` adds a bounded **single-view planar** homography/pose solve (`Z=0` target, complete intrinsics required for pose, no lens distortion/skew/principal-point solving, never writes `plan.camera`, no multi-view SfM) that produces an `estimated` suggestion only (with `focal_px`-only intrinsics the suggestion omits `focal_length_mm`/`sensor_width_mm` and cannot be saved directly as `plan.camera`; convert or pass the millimetre triple). It is a poor fit for water, smoke, foliage, fine cloth, transparent/reflective objects and crowds. For those, use photogrammetry, Gaussian splatting or a scan and import that result instead (see [external-tools.md](external-tools.md)).

It is also not a quality score: legacy acceptance checks workflow evidence, and `plan.contract` checks only its declared checks plus implicit `evidenceCurrent`. A passing contract does not prove unlisted material, colour, lighting or artistic quality. `builtDimensions` uses the declared part-frame box for parts with `rotation_deg` (not minimum-volume, default `auto`) and world AABBs for unrotated or legacy parts; review-stage contract checks currently cover only `visualreport_report`; critic independence is a declaration and control hiding is procedural; `handoff` is a point-in-time snapshot, not a gate or live sync; the optional shared runtime is operator-selected (its `license` is recorded as `null`, relative env paths resolve against the repository root, and arbitrary third-party compatibility is not guaranteed). Exploratory engine calls are not sealed by the lock, and file-based QC reports outside declared review checks are not contract checks. v0.9 and v1.0 are implemented in this 1.0.0 working tree (v0.9 features ship inside 1.0.0; no 0.9.0 release exists); multi-view SfM, real distortion calibration, additional review-contract ops and a controlled cross-Blender-version/two-plugin benchmark remain future work. No npm publication, tag/commit or external catalog update was made.
