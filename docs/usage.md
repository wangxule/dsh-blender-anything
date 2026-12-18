# Usage guide

This guide walks through a complete project and explains the knobs. For a compact overview, start with the [README](../README.md).

## 1. Before you start

1. Install **Blender 5.2.x**. (`5.2.1 LTS` is the tested build. Other versions may work but are not validated.)
2. Install **Python 3.10+** and the packages used by the local helper scripts:

   ```sh
   python -m pip install pillow numpy
   # optional OpenCV fallback when ffmpeg is not available
   python -m pip install opencv-python-headless
   ```

   Pillow and NumPy are required for images and comparison sheets. Video ingestion prefers **ffmpeg** and uses **ffprobe** for exact metadata when present; put both on PATH or set `FFMPEG_PATH` / `FFPROBE_PATH` (or `ffmpegPath` / `ffprobePath` in config). Without ffmpeg, `auto` falls back to OpenCV. A project can ingest images without either video tool.
3. Install and enable the `dsh-blender-anything` bundle in DSH, then start a new conversation.
4. Ask for `blender_anything_run` `{action: "doctor"}` if anything is unclear. The result includes the detected Blender/Python paths, ffmpeg/ffprobe and OpenCV availability, the effective video backend and scripts. A failed required check must be fixed before claiming success.

Run `doctor` after changing any of these settings.

## 2. Install the bundle

### From a GitHub release tarball

Download the `dsh-blender-anything-0.7.0.tgz` asset from the [latest release](https://github.com/wangxule/dsh-blender-anything/releases) and install it through DSH's Plugins page, or in a terminal:

```sh
dsh plugin --profile <profile> add https://github.com/wangxule/dsh-blender-anything/releases/download/v0.7.1/dsh-blender-anything-0.7.1.tgz
```

The tarball is prebuilt (the plugin is plain ESM JavaScript) and has no install scripts.

### From GitHub source or a local checkout

```sh
git clone https://github.com/wangxule/dsh-blender-anything.git
dsh plugin --profile <profile> add ./dsh-blender-anything
```

For DSH Desktop, use **Plugins → Add plugin** and point it at the local directory or repository URL. After changing plugin code, toggle or re-enable the bundle row so the host recomposes it. In this project's development setup, a local absolute directory can also be installed with the host's `plugin_manager` tool.

Once enabled, the skill `blender-anything` appears in the skill catalog and the four tools are available. A new conversation is the simplest way to confirm this. No restart is normally needed after HMR; the DSH Plugins page shows the row state if something is wrong.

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

Then read the returned image contact sheet and video contact sheet with `read_image`, and open the detail crops that matter for the shade, stem, base and cable. Ask `blender_anything_plan` `{action: "save", plan}` with a plan like the worked example in the skill reference. Start `build.py` from the template, adjust the dimensions, and call `blender_anything_run` `{action: "build", project_dir}`. Compare with `blender_anything_review` `{action: "compare", project_dir, pairs}`. Finally call `blender_anything_run` `{action: "export", project_dir}`.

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
    blenderPath: 'D:\tool\Blender 5.2\blender.exe'
    renderSize: 800
```

Environment overrides used when config is empty: `BLENDER_ANYTHING_BLENDER` or `BLENDER_PATH` for Blender; `BLENDER_ANYTHING_PYTHON` or `PYTHON` for the interpreter; `FFMPEG_PATH` or `BLENDER_ANYTHING_FFMPEG` for ffmpeg; `FFPROBE_PATH` or `BLENDER_ANYTHING_FFPROBE` for ffprobe; `SCULTA_PATH` for the optional external Sculta CLI (not installed by this plugin); `BA_SCULTA_DISABLE=1` forces it off. Auto-discovery also checks PATH, a project's `.venv`, common Windows install folders, and standard macOS/Linux locations. A configured path that does not exist fails loudly in `doctor` and ingest.

`renderEngine` sets the default preview engine; `blender_anything_run` accepts `engine` on `build` or `render` for a one-call override. `renderLookdev` defaults the lookdev studio rig; pass `lookdev: true/false` on `build` or `render` to override it (lookdev implies EEVEE and temporarily bypasses scene lights/world). `blender_anything_ingest` accepts `max_video_frames` (1–60) and `video_sample_fps` (0.1–30) to override `maxVideoFrames` and `videoSampleFps` for one call, for example to sample a long video more densely or a short clip at 4 frames per second; optional `include_edges` adds first/last video frames and `measurement_grid` writes 100px coordinate grids. `videoBackend` picks the decoder for all videos in a call; each video source records the backend that was actually used as `videoBackend` in `reference.json`. Core mutating actions append compact events to `project.json.timeline`; `review action=status` shows recent events and the build-script hash status. Diagnostic review actions (`palette`, `critic_*`, `grade`) write their own files under `reviews/` and do not append timeline events.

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

- Every mutating tool action appends a compact event to `project.json.timeline`: `id`, `seq`, `at`, `kind` (`ingest`, `plan`, `build`, `render`, `compare`, `export`, `ledger`, `sculta`), `ok`, `summary`, optional `runId` / `iteration` / `durationMs` and small `data`. The last 200 events are kept; legacy projects without a timeline read as empty. Read-only actions (`status`, `plan get`, `doctor`) and diagnostic review actions (`palette`, `critic_prepare`, `critic_record`, `grade`) do not append. A failed action records `ok: false`.
- Each build copies the script that ran to `runs/<runId>/<script name>` (normally `build.py`) and records `scriptSha256` and `scriptSnapshot` in the result and `latestBuild`. The tool result's `scriptSnapshot` is an absolute path; the value in `project.json` is relative to the project directory.
- `blender_anything_review` `action: "status"` returns the last 10 events in `timeline`, `state.timelineTotal`, and `state.buildScript` (`path`, `exists`, `sha256`, `latestBuildSha256`, `changed`). If `build.py` differs from the script of the latest successful build, a warning asks you to run `action: "build"` before exporting. This is a warning, not a hard block.

### Plan

The validation rules are in the skill's `references/plan-and-evidence.md`; the short version is: every evidence item has an id, a source, an observation and a confidence; every part names its evidence and confidence; `scale.basis` is mandatory. Optional `dimensions_m` must be three positive numbers in metres. Validation errors throw; warnings come back in the result. You can fetch a saved plan with `action: "get"`.

An optional top-level `camera` block describes a reference camera: `{position_m:[x,y,z], look_at_m:[x,y,z], focal_length_mm, sensor_width_mm?, confidence:"measured"|"estimated"|"guessed", source, notes?}`. `source` and `confidence` are required; if focal length comes from EXIF, mark it `estimated` unless you actually calibrated the camera. The camera enables the `refcam` view but is not solved automatically.

An optional top-level `reconstruction` block records provenance for an external reconstruction or camera solve: `{kind: "mesh"|"point-cloud"|"depth"|"camera-solve"|"other", source, confidence, license?, method?, files?: [project-relative paths], notes?}`. `source` and `confidence` are required (kind must be one of the five values); missing `license` produces a warning. The plugin never runs SfM/depth/generative tools or downloads assets; see `docs/external-tools.md` and `references/plan-and-evidence.md` for the workflow.

### Build and render

`build.py` is normal `bpy` Python. It starts from an empty factory scene. Build from parameters at the top of the file, not from hand edits in Blender. The runner executes it, saves `<project>/scene.blend`, then automatically renders preview views into `renders/iter-NN/`. Each successful build uses the next integer iteration; earlier renders remain on disk. `auto_render: false` skips the preview for that call; `action: "render"` can later re-render the current scene. `views` and `size` override the config for one call.

Before a build starts, `build` takes a project-local `.build.lock` with O_EXCL and writes pid/token/time. A concurrent build sees a fresh lock and returns `ok:false`, `code:"BUILD_BUSY"` without starting an iteration or touching the scene; the lock is released in `finally` after success or failure. A lock older than `2 × blenderTimeoutSeconds` (minimum 60 s) is considered stale and is reclaimed; the lock JSON is token-checked so a stale owner cannot delete a newer lock. Do not delete a fresh lock while a build is running.

`views`, `size` and `engine` override the config for one call. The default preview is Workbench with material viewport colours (synced from Principled BSDF Base Color where possible), auto-framed orthographic cameras, and a neutral background. Pass `engine: "eevee"` (or set `renderEngine: "eevee"`) to render the scene's own materials and textures with EEVEE instead. EEVEE previews use AgX with the Medium High Contrast look, a 24 fps 8-bit RGB PNG output and 32 samples. The scene's own world and light objects are preserved: a scene without a world gets a temporary dark blue-grey world, and a scene without light objects gets temporary key, fill and rim sun lights. Temporary helpers are removed after rendering and never saved to the `.blend`; `report.json` records `engine`, `engineRequested`, and a `lighting` summary (`sceneWorld`, `sceneLightCount`, `temporaryWorld`, `temporaryLights`). It is a QA preview; add lights, world or cameras in `build.py` when you need controlled lighting or your own final renders. EEVEE needs a working GPU/OpenGL context for Blender's background render; if the machine cannot provide one, fall back to Workbench. The exporter excludes cameras and lights.

### Lookdev studio rig (optional)

Pass `lookdev: true` to `build` or `render` (or set `renderLookdev: true` in config) for a temporary studio look: **three area lights scaled to the object** (key, fill, rim), a neutral dark world and a large ground plane, rendered with EEVEE and AgX Medium High Contrast. Lookdev implies EEVEE and overrides the call's `engine` choice; it is meant for a beauty check after the QA rounds, not as reference-matching evidence.

- While the lookdev render runs, existing scene light objects are hidden and the scene world is swapped for the studio world. Everything is restored after the render; temp lights, floor mesh/material and world are removed and `scene.blend` is never saved from a render. `report.json` records `lookdev: true`, `lighting.lookdev.enabled`, `bypassedSceneLightCount`, `bypassedSceneWorld`, the light list, and `temporaryLights`.
- The rig is temporary and not stored in the blend. If you want it for real, copy the idea (not the transient objects) into your `build.py` lights/world. For the scene's own lighting, use `engine: "eevee"` without `lookdev`.
- `report.json` also records `lookdev` as a boolean. The render result and build result include `lookdev`; timeline entries carry `lookdev: true`.
- **Optional local HDRI:** pass `lookdev_hdri: <path>` (project-relative or absolute; CLI `--lookdev-hdri PATH`) to `build`/`render`. It implies lookdev, accepts `.hdr`, `.exr`, `.jpg`, `.jpeg`, `.png`, `.webp`, `.tif`, `.tiff`, never downloads or resolves a URL and fails clearly on a missing/invalid file. The temporary lookdev world is replaced by an environment texture (strength 1.0) while the area lights and floor remain; report fields include `lighting.lookdev.hdri = {path, strength, used, source: "local-file", width, height}` and top-level `lookdevHdri`; a decode failure falls back to neutral world with `used:false` and a warning. Cannot be combined with `qa_style`. A local HDRI lookdev is a look check, not reference-lighting evidence.

### Reference camera and `refcam`

Adding `plan.camera` enables `views: ["refcam"]` on `build` or `render`. `refcam` uses a real perspective camera at `position_m` looking at `look_at_m` with `focal_length_mm` (sensor width defaults to 36 mm), instead of the auto-framed orthographic QA views. Its view entry has `camera.type: "PERSP"`, `location`, `rotationEuler`, `lens`, `sensorWidth`, `lookAt`, `source` and `confidence`; `report.json` records the parsed `refcam` block. `refcam` needs the camera block: it fails clearly if `plan.camera` is missing.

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

Call `blender_anything_review` `{action: "preset", project_dir, preset?, dry_run?, stop_on_error?}`. With a `preset` object, `dry_run: true` only validates and returns the plan — it does not save `review-preset.json`, change the timeline, or execute any step. Without `dry_run`, the preset is validated, saved to `review-preset.json`, then executed. Omit `preset` to load the existing file. Prerequisites are checked before any step: compare tokens must resolve against `references/reference.json` and current renders (views created by an earlier `render_views` step count as projected), and render/export require `scene.blend`. If not ready, the action returns `ok:false`, `code:"PRESET_NOT_READY"`, `steps[].missing` and starts nothing. Each executed step is also a normal `compare` / `render` / `export` timeline event. `stopOnError` defaults from the preset (true); `stop_on_error` can override it per call. `steps[]` records per-step `ok` and `summary`.

### Review recipes (`review-recipe.json`)

A recipe is a copyable version of a preset. Copy `<project>/review-recipe.json` into another project and run `blender_anything_review` `{action: "recipe", project_dir, recipe?, dry_run?, stop_on_error?}`. It uses schemaVersion 1 and the same top-level fields (`name`, `description`, `stopOnError`, up to 12 `steps`) but allows one extra step type: `build` (`script?` relative path, default `build.py`; `auto_render?`; `views?`, `size?`, `engine?`, `lookdev?`, `timeout_ms?`). Allowed steps: `build` → `compare` → `render_views` → `export`.

The same pattern as presets applies: a `recipe` object is validated and, without `dry_run`, saved to `review-recipe.json` before execution; omit it to load the existing file. `dry_run` returns the planned sequence and missing prerequisites without writing anything. `planRecipe` treats a ready build step as making `scene.blend` and its auto-rendered views available to later steps; missing build scripts, scene and camera prerequisites are reported before execution (`code:"RECIPE_NOT_READY"`). Each executed step records its normal timeline event. Recipes never read another project path or global recipe directory; copying the JSON file is the import mechanism. The same recipe dry-runs to the same step list in two equivalent projects.

### Acceptance checks and the iteration defect ledger

`blender_anything_review` `action: "status"` includes a top-level `acceptance` object: `ok`, `checks` (`plan`, `buildMatchesScript`, `meshAudit`, `reviewAfterBuild`, `exportAfterReview`, `glbReadback`), `missing` and a note. It is derived from the timeline plus latest state; it answers only “was the evidence workflow completed?”, never “is the model good?”. A compare after export clears `exportAfterReview` until you export again. The same status result exposes `state.iterationLedger` when a ledger exists.

`blender_anything_review` `{action: "ledger", project_dir, iteration?, defects, summary?}` writes/updates `reviews/iterations.json` for one iteration (default: latest build iteration). Each defect is `{priority: "P0"|"P1"|"P2"|"P3", observation, evidence: string | string[], area?, id?, status?: "open"|"fixed"|"accepted"}`; `evidence` is required and should point to a sheet/screenshot/view. An empty `defects` list is allowed for a clean round. Re-recording the same iteration replaces its entry. The result includes counts by priority, `currentP0P1`, `previousP0P1`, and heuristic `stop` advice: `p0-p1-clear` (zero open P0/P1), `no-p0-p1-progress` (last two recorded iterations have the same non-zero open P0/P1 count), or `continue`. This is a structured ledger and stop aid, not a score. The P0–P3 rubric is in `skills/blender-anything/references/review-checklist.md`.

### Palette, blind critic and optional grader

These are diagnostic review actions. They write their own reports under `reviews/` but do not modify `plan.json`, `project.json` or acceptance gates. They never add a numeric quality score.

- **Palette sampling — `review action=palette`** `{project_dir, image, regions?, max_swatches?, source_id?, out?}`. `image` is a reference id or image path. `regions` is an optional array of normalized boxes `{name?, x, y, w, h, weight?}` or `{label?, x0, y0, x1, y1}` (0–1, origin top-left); automatic dominant non-background swatches are also returned. Each region/swatch reports `medianRgb`, `hex`, `srgb`, `linear`, `baseColor` (RGBA linear), `suggestedPrincipled`, `roughnessGuidance`; regions include `uniformity {level, meanAbsDeviation}` and a warning when noisy. The action writes `reviews/palette-NN.json` (or `out` inside the project), returns `planEvidence` entries ready to paste into `plan.evidence`, and `planModified:false`. A palette sample is lit appearance → evidence at best, not albedo or a hard parameter; roughness/metallic remain material-class guesses. Full table: `skills/blender-anything/references/pbr-values.md`.
- **Blind critic — `review action=critic_prepare`** `{project_dir, pairs}` writes a new immutable `reviews/critic-NN/` packet from 1–6 pairs. The packet contains only byte-copied reference/render images, `brief.md` (instructions + P0–P3 rubric + verdict schema) and `manifest.json` with byte sizes and SHA-256. No labels, iteration, plan, ledger, paths or build narrative are copied. Give that folder to a separate reviewer/model with fresh context, then **`review action=critic_record`** `{project_dir, packet: "critic-NN", verdict}`. Verdict: `{reviewer?, summary?, defects: [{priority, observation, evidence, area?, id?}]}`; evidence must name files inside the packet, and builder-side citations (build.py, plan.json, ledger, iteration) are rejected. The record step re-verifies every manifest hash/size and exact file set, then append-replaces the entry in `reviews/critic-verdicts.json`. Critic results are visual-review records, not gates or scores. `status` exposes `criticReview` when packets exist.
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

### ExportExport always produces `<slug>.blend`, `<slug>.glb`, `manifest.json`, and `REPORT.md` under `deliverables/`. `slug` defaults to a slug of the project title (or the folder name); pass `basename` to choose one. The manifest records stats, reference metadata, plan summary and warnings. Export does not fake evidence: a missing plan or review is recorded as a warning. It does not stop you from exporting a quick draft.

After the exporter finishes, the plugin reads the .glb container back (no new dependency) and records `glbReadback` in the export result, manifest, delivery report (`## GLB readback`) and `project.deliverables`. Fields: `ok`, glTF `version`, `generator`, `sceneCount`, `defaultScene`, `nodeCount`, `meshCount`, `primitiveCount`, `triangleCount`, `materialCount`, `textureCount`, `imageCount`, `accessorCount`, `bufferViewCount`, `binBytes` and warnings. A readback failure or a count clearly below build stats (`meshCount`, `triangleCount`) is a warning, not a hard export failure. It is a structural readback, not a full glTF validator.

## 7. Recovering from common problems

| Symptom | What to do |
| --- | --- |
| A build returns `BUILD_BUSY` | Another build owns `.build.lock`. Wait for it to finish, then call `build` again; do not delete a fresh lock. A lock older than 2× the build timeout is reclaimed automatically. |
| A review preset returns `PRESET_NOT_READY` | Read `steps[].missing`; it names unresolved reference/render tokens or a missing `scene.blend`. Fix the project (ingest/build/render first) and rerun the preset. |
| A recipe returns `RECIPE_NOT_READY` | Read `steps[].missing`: it can name the build script, a missing `scene.blend`, unresolved reference/render tokens or `plan.camera` for a `refcam` step. Fix those and rerun; a missing build script is reported before any step runs. |
| `views` includes `refcam` but there is no camera | Add `plan.camera` (`position_m`, `look_at_m`, `focal_length_mm`, `source`, `confidence`) with `blender_anything_plan` save, then rebuild/re-render. The camera is not solved automatically. |
| Sculta action returns `SCULTA_UNAVAILABLE` | Install Sculta separately (GPL-3.0-or-later), set `scultaPath` / `SCULTA_PATH`, or put the CLI on PATH; run `doctor` to see the optional probe. `.cmd`/`.bat` shims are not supported — point at `sculta.exe` or `bin/sculta.mjs`. Sculta is never auto-installed. |
| Sculta action returns `SCULTA_STRICT_FAILED` | Sculta exit 3 means a strict invariant failed (for example `SCULTA_BOOLEAN_APPROXIMATE`). Read `error` / `logPath`, change the geometry or parameters, and rerun. There is no `--no-strict` escape hatch in this action. |
| Sculta strict failure left no files | That is intended: failed runs keep `script.sculta`, `sculta.log`, `summary.json` only and publish no GLB/PNG/SVG; the previous successful `latestSculta` is preserved. |
| `doctor` reports Blender or Python not found | Set `blenderPath` / `pythonPath` in config, or `BLENDER_ANYTHING_BLENDER` / `BLENDER_ANYTHING_PYTHON`; run `doctor` again. |
| Video ingestion fails about ffmpeg or ffprobe | Install ffmpeg (with ffprobe) and put it on PATH, or set `ffmpegPath` / `ffprobePath` (or `FFMPEG_PATH` / `FFPROBE_PATH`), then run `doctor` again. Set `videoBackend: opencv` or leave `auto` to fall back to OpenCV if it is installed. `ffprobe` is optional; ffmpeg can parse its own metadata banner. |
| Video ingestion fails about OpenCV | This happens with `videoBackend: opencv` or when no ffmpeg is found. Install `opencv-python-headless` for the selected Python or install/set ffmpeg. Images-only projects still work without either. |
| Video looks washed out and the result has an HDR/HLG warning | Extracted JPEGs are an 8-bit SDR approximation. Use an SDR source or convert the reference to SDR before ingest for colour-critical work; `colorTransfer`, `pixelFormat` and other metadata are recorded on the video source. |
| `build` returns `ok:false` | Read `logPath` / `logTail`, fix `build.py`, call `build` again. Common causes: wrong property name, operator used in an invalid context, missing object references. |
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
| Two agents or two terminals on one project | Builds now coordinate through `.build.lock`: the second build returns `BUILD_BUSY` rather than racing. Still do not edit `build.py` or `project.json` while another build runs; wait for the lock to clear, then retry. |
| A video has a `variableFrameRate` warning or `timeConfidence` is not `pts` | VFR means `timeSeconds` is only a sampling target; read `sourceTimeSeconds` for the actual PTS where present. OpenCV fallback times are approximate by design (`opencv-seek`/`opencv-sequential`) — install ffmpeg for PTS-aware sampling. |
| A QA render says qa_style and lookdev conflict | `qa_style` forces Workbench QA shading and cannot combine with `lookdev: true` or `lookdev_hdri`. Run them as separate render calls. |
| A lookdev HDRI fails or falls back | Pass a local `.hdr`/`.exr`/image file path (project-relative or absolute); URLs, missing files and unsupported extensions fail. A decode failure sets `lighting.lookdev.hdri.used:false` and returns to the neutral studio world with a warning. |
| `qualityAudit` warns | It is advisory: inspect the named check (`empty-scene`, `no-mesh`, `no-materials`, `triangles-high`, `triangles-zero`, `bounds-zero-size`, `bounds-scale`, `unlinked-objects`). Fix real issues or explain them; it never blocks export. |
| A palette region is noisy | Pick a flatter, evenly lit patch; `uniformity.level` and `meanAbsDeviation` are returned. Keep sampled colours `estimated`; a photo does not measure roughness or metallic. |
| Critic verdict is rejected | Evidence must be files inside the packet (`reference-NN.ext`, `render-NN.ext`, `brief.md`) and must not cite builder-side files (`build.py`, `plan.json`, ledger, iteration). The packet is hash-checked: prepare a new packet after changing images. |
| Grader reports skipped metrics | LPIPS/CLIP are optional and soft-skip when their Python dependencies are absent or `disable_optional` is set. SSIM always runs; treat all values as relative-only, not a threshold. |

## 8. What this is not

This workflow does not solve camera poses, reconstruct geometry from pixels, segment objects or project textures. It uses the DSH model's multimodal reading plus a disciplined, reproducible Blender scripting loop. It is a poor fit for water, smoke, foliage, fine cloth, transparent/reflective objects and crowds. For those, use photogrammetry, Gaussian splatting or a scan and import that result instead.
