<p align="center"><img src="assets/icon.svg" width="112" alt="Blender Anything icon: an orange isometric block inside viewfinder corners with a play badge"></p>

<h1 align="center">Blender Anything</h1>

<p align="center"><b>Reference-driven Blender modeling for DeepSeek Harness.</b><br>Give DSH a video, photos, or a mix of both with some high-resolution stills.<br>It reads the evidence, makes a plan, builds the model in Blender, compares the renders, and exports the result.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3fb950" alt="MIT license"></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/DSH-0.3.0--rc.3-4d6bfe" alt="DeepSeek Harness 0.3"></a>
  <a href="https://www.blender.org/download/"><img src="https://img.shields.io/badge/Blender-5.2-f0a33a?logo=blender&logoColor=white" alt="Blender 5.2"></a>
  <a href="https://github.com/wangxule/dsh-blender-anything/actions/workflows/ci.yml"><img src="https://github.com/wangxule/dsh-blender-anything/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
</p>

English | [简体中文](README.zh.md)

> **Status:** 0.7.1 — review-fix patch for the opt-in optional external Sculta backend (GPL-3.0-or-later, user-installed, never bundled): cancellation propagation, Windows npm discovery, doctor probe cwd, duration and stricter tests, on top of 0.6.0's PTS-aware video ingest, PBR/palette QA, explicit masks, blind critic and grader, and 0.5.0's recipes and reference camera. Field-tested on a 26-stop Mount Tai scene. Tested on Windows with DSH 0.3.0-rc.3, Blender 5.2.1 LTS and Python 3.12. The plugin is a DSH host bundle (four tools + one bundled skill) with no GUI panel and no network client. Submitted to the community catalog: [awesome-dsh-plugin PR #24208](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208) (pending review).

## What you get

| | |
| --- | --- |
| **Reference ingest that respects resolution** | Extracts timecoded video frames and paginated contact sheets in a single-pass ffmpeg run (OpenCV fallback), records actual source PTS and VFR warnings, indexes every image, makes four overlapping detail crops for each high-resolution still, detects near-duplicate images, and writes a manifest and human-readable evidence ledger. Optional `include_edges` adds first/last frames; optional `measurement_grid` writes 100px coordinate grids. |
| **An evidence-backed plan before geometry** | Records what was observed, how the real-world scale is known, and which parts are `measured`, `estimated` or `guessed`. Validation keeps part references and metric vectors honest. |
| **A reproducible Blender build** | Your DSH agent writes `build.py`; the plugin runs it in background Blender from an empty scene, saves `scene.blend`, computes stats, and renders auto-framed preview views. No GUI bridge or Blender addon is needed. |
| **Mesh QA before beauty** | Every build audits evaluated meshes read-only with bmesh: non-manifold edges, degenerate faces, loose vertices, non-finite coordinates, negative scale, missing/empty material slots and inward normals on closed meshes. Boundary edges are reported for open surfaces without failing the audit. `status` adds a `meshAudit` checklist item and a weak plan↔bounds reconciliation. A separate advisory `qualityAudit` flags empty scenes, missing materials, abnormal triangle counts and invalid bounds. |
| **Lookdev when the model is ready** | Pass `lookdev: true` to `build`/`render` (or set `renderLookdev`) for a temporary studio preview: three area lights scaled to the object, a neutral floor and world, EEVEE with AgX. Scene lights and world are hidden only for that render; every helper is removed afterwards and `scene.blend` is never modified. Use it after the QA loops — it is a look preview, not evidence. Optional local-only `lookdev_hdri` adds image-based lighting (no network). Opt-in `qa_style: "clay" | "wire"` renders neutral clay or topology wireframe checks, and `references/pbr-values.md` gives PBR starting values. |
| **A reproducible trail** | Every mutating tool action appends to `project.json.timeline`; each build keeps `runs/<runId>/build.py` plus its SHA-256, and `status` warns when `build.py` changed since the last successful build. A project-local `.build.lock` (O_EXCL, stale after 2× timeout) makes a concurrent build return `BUILD_BUSY` instead of racing. |
| **Comparison, not vibes** | Builds side-by-side reference/render sheets with reference ids, numbered pairs and pixel diagnostics. When the image border is a uniform background, it also adds bbox-normalized silhouette IoU, boundary distance and green/pink missing/extra overlays (shape diagnostics, not accuracy). Supplied `referenceMask` / `renderMask` paths override the automatic mask per side. Earlier iterations and sheets are kept. |
| **Copyable recipes and a reference camera** | `review-recipe.json` can be copied to another project and replayed with the same `dry_run` / `stopOnError` semantics; its allowed steps include an optional `build`. `plan.camera` (`position_m`, `look_at_m`, `focal_length_mm`, `sensor_width_mm?`, `confidence`, `source`) enables a perspective `refcam` view. The camera is an explicit estimate, never calibrated automatically, and is not a claim of same-camera accuracy. |
| **Presets, acceptance, and a defect ledger** | `review-preset.json` stores deterministic `compare` / `render_views` / `export` steps for this project; `dry_run` returns the plan and missing prerequisites without writing, and `stopOnError` is the default. `review action=status` derives six deterministic acceptance checks (plan, build/sha match, Mesh QA, review after build, export after review, GLB readback) — workflow evidence only, not a quality score. `review action=ledger` records P0–P3 defects with evidence to `reviews/iterations.json` and advises when two rounds show no P0/P1 progress. |
| **Blind critic, palette and relative-only grader** | `review action=palette` samples median sRGB→linear colours and suggests plan evidence (never edits the plan). `critic_prepare` writes an immutable packet containing only reference/render images, rubric and hashes; `critic_record` validates a separate reviewer's P0–P3 verdict. `grade` computes SSIM by default and optional LPIPS/CLIP when installed (soft-skip otherwise); same-pair across-iteration only, no pass threshold. |
| **Optional external Sculta backend (GPL, opt-in)** | If the user installs Sculta separately, `blender_anything_run {action: "sculta", script: "sculta/main.sculta"}` can run a project-local script with strict Booleans and validate its GLB, PNG and SVG outputs. Sculta is not bundled, downloaded or required; artifacts stay in `sculta/runs/<runId>/` and never change the default acceptance or deliverables. |
| **Provenance for external inputs** | `plan.reconstruction` records kind, source, confidence, license and files for external meshes, point clouds, depth or camera solves. `docs/external-tools.md` documents the boundary, and an optional Khronos glTF-Validator wrapper soft-skips when not installed. |
| **Deliverables with limits stated** | Exports `<slug>.blend`, `<slug>.glb`, `manifest.json` and `REPORT.md` with the plan, scene statistics, warnings and what is uncertain. A post-export GLB readback records glTF version, scenes/nodes/meshes/primitives, indexed triangles, materials and binary payload, and warns when counts disagree with build stats. |

```mermaid
flowchart LR
  V[Video / images / high-res stills] --> I[blender_anything_ingest]
  I --> R[labelled sheets, frames, detail crops]
  R --> M[DSH reads them with read_image]
  M --> P[blender_anything_plan]
  P --> B[build.py in headless Blender]
  B --> Q[blender_anything_review compare]
  Q --> M
  B --> E[blender_anything_run export]
```

Read the [usage guide](docs/usage.md) for the full walkthrough and [architecture](docs/architecture.md) for how the pieces fit. The bundled `blender-anything` skill carries the step-by-step method the agent follows.

## Quick start

### Requirements

- **DSH 0.3.0-rc.3 or newer in 0.3.x** (`engines.dsh: >=0.3.0-rc.3 <0.4.0-0`).
- **Blender 5.2.x** — tested with 5.2.1 LTS. Blender 4.x is not validated.
- **Python 3.10+** with `Pillow` and `NumPy`.
- **Video:** **ffmpeg** (preferred; **ffprobe** recommended for exact metadata) or the optional `opencv-python-headless` fallback. Images work without either.
- **Optional:** [dsh-blender-plugin](https://github.com/sixtysevenlf/dsh-blender-plugin) for an interactive GUI Blender workflow. Blender Anything is standalone and does not depend on it; you can use both in the same profile.

Video decoding prefers ffmpeg. Put `ffmpeg` and (preferably) `ffprobe` on PATH, or set `FFMPEG_PATH` / `FFPROBE_PATH` (or `ffmpegPath` / `ffprobePath` in config). If ffmpeg is not found, `auto` falls back to OpenCV.

```sh
python -m pip install pillow numpy
# optional: OpenCV fallback when ffmpeg is not installed
python -m pip install opencv-python-headless
```

### Install the plugin

Install the prebuilt GitHub release tarball through **Plugins → Add plugin** in DSH, or on the command line for a CLI/Web profile:

```sh
dsh plugin --profile <profile> add https://github.com/wangxule/dsh-blender-anything/releases/download/v0.7.1/dsh-blender-anything-0.7.1.tgz
```

Or install the repository source (the plugin is plain ESM JavaScript and has no build step):

```sh
git clone https://github.com/wangxule/dsh-blender-anything.git
dsh plugin --profile <profile> add ./dsh-blender-anything
```

On DSH Desktop use **Plugins → Add plugin** and give it the release tarball or repository URL. After enabling, a new conversation gets the `blender-anything` skill and the four `blender_anything_*` tools. If you are updating a local checkout, re-enable the bundle row so the host recomposes it. In this repository's development setup the host's `plugin_manager` can install the same absolute directory.

Check the environment first:

```text
blender_anything_run { action: "doctor" }
```

`doctor` reports Blender, Python, Pillow, NumPy, ffmpeg and ffprobe (with versions), the OpenCV fallback and the bundled scripts. It returns `ok: true` only when the required checks pass; video is reported with the effective backend.

### Give it something to model

Attach or point to files in the prompt, tell the agent where to put the project, and include any real-world dimension you know:

> Model this desk lamp in Blender from `D:/refs/nook01` (four high-resolution stills and `orbit.mp4`). The base diameter is 176 mm. Use `D:/work/nook-lamp` as the project directory, compare against the references, and export a GLB.

Or, for a mixed video/photo set:

> Rebuild this chair from `chair.mp4` and the two high-resolution close-ups. The seat is 480 mm wide. Use `D:/work/chair`. Tell me which parts are measured, estimated or guessed, and show me the comparison sheet.

The agent will call `blender_anything_ingest`, read the generated sheets with `read_image`, write an evidence plan, write `build.py`, iterate against comparison sheets, then export. You can follow the checklist at any time with `blender_anything_review {action: "status", project_dir}`.

## The four tools

| Tool | What it does |
| --- | --- |
| `blender_anything_ingest` | Create or extend a project from images and/or videos: extract keyframes, contact sheets and high-resolution detail crops; detect duplicate images; write `references/reference.json` and `EVIDENCE.md`. |
| `blender_anything_plan` | `action: "save"` validates the evidence plan and writes `plan.json` + `plan.md`; `action: "get"` reads and revalidates it. |
| `blender_anything_run` | `action: "doctor"` checks the environment; `"build"` runs `build.py` in background Blender and renders previews; `"render"` re-renders a saved scene; `"export"` writes `.blend`, `.glb`, `manifest.json` and `REPORT.md` after a GLB readback check. `build` and `render` accept `engine` (`"workbench"` or `"eevee"`, default from config) and optional `lookdev: true` (temporary studio lights/backdrop, EEVEE); EEVEE previews use scene materials, textures, world and lights. |
| `blender_anything_review` | `action: "compare"` builds a reference-vs-render sheet from `pairs` (or a render-only gallery without them); `action: "status"` returns the checklist, acceptance checks and next missing step; `action: "preset"` dry-runs/saves/executes `review-preset.json`; `action: "recipe"` does the same for a copyable `review-recipe.json` (optional build step); `action: "ledger"` records P0–P3 defect evidence for one iteration. |

Every tool returns a structured result with `ok`, `summary`, optional `warnings` and `nextSteps`. A Blender build or export failure is returned as `ok: false` with a log path and tail rather than a thrown error. Details and plan fields are in the [tool reference](skills/blender-anything/references/tool-reference.md) and [plan guide](skills/blender-anything/references/plan-and-evidence.md).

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
npm run test:e2e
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
    blenderPath: 'D:\tool\Blender 5.2\blender.exe'
    renderSize: 800
```

Invalid config values fail loudly when the bundle loads. Empty paths auto-discover from environment, PATH, a project `.venv`, and common Windows/macOS/Linux install locations; ffmpeg also follows `FFMPEG_PATH` / `FFPROBE_PATH`, and a configured path that is missing fails doctor/ingest.
`renderEngine` sets the default for `build` and `render`; pass `engine` to `blender_anything_run` to override it for one call. `renderLookdev` defaults the temporary lookdev studio rig; pass `lookdev: true/false` to override it for one call (lookdev implies EEVEE and hides scene lights/world only for that render). `blender_anything_ingest` accepts `max_video_frames` (1–60) and `video_sample_fps` (0.1–30) for one-call overrides of `maxVideoFrames` and `videoSampleFps`. `videoBackend` chooses the video decoder; each video source records the one actually used. Mutating actions append compact events to `project.json.timeline`; `review action=status` returns recent events and a build-script hash comparison.

## What it is not

- **Not photogrammetry, not a camera solver.** DSH's model reads the images and writes the build script. The workflow does not solve camera poses or reconstruct surfaces from pixels.
- **Not one-click or guaranteed accurate.** It is a disciplined workflow: ingest, read, plan, build, compare, fix. Unseen backs, interiors and joints are guesses; they should be labelled that way. It fits furniture, lamps, hard-surface objects, rooms and facades better than foliage, water, smoke, crowds or fine cloth.
- **Not a GUI bridge.** No addon, no viewport streaming. Preview renders are auto-framed orthographic images — Workbench by default, or EEVEE with `renderEngine: eevee` / `engine: "eevee"` — not reference-camera matches. `dsh-blender-plugin` remains the optional interactive companion.
- **No telemetry and no network client.** Reference media stays in the project; the active DSH model reads generated sheets through DSH's `read_image`. Build scripts are arbitrary local Python and run with your user permissions; review them as you would any generated code.

## Project outputs

```text
<project_dir>/
  references/         reference.json, EVIDENCE.md, contact-sheets/, frames/, closeups/
  plan.json, plan.md  evidence-backed plan
  build.py            reproducible bpy build script
  scene.blend         latest successful build
  renders/iter-NN/    preview PNGs + report.json
  reviews/            compare-NN.jpg/.json, render-sheet-NN.jpg/.json
  runs/<runId>/       build/render/export logs + summary.json; build.py snapshot + script hash
  deliverables/       <slug>.blend, <slug>.glb, manifest.json, REPORT.md
```

## Documentation

- [Usage guide](docs/usage.md) — install, config, full workflow, troubleshooting.
- [Architecture](docs/architecture.md) — modules, DSH integration, data flow, safety boundaries.
- [Development plan (0.3+)](docs/development-plan.md) — FFmpeg/`blender-anything` findings, `dsh-blender-studio` adopt/defer decisions and the roadmap for more lifelike modeling.
- [External reconstruction and camera-solve inputs](docs/external-tools.md) — provenance rules for bringing external derived assets into a plan, tool/license notes and the optional glTF validator helper.
- [Prior art](docs/prior-art.md) — what Blender Anything learned from blender-anything and dsh-blender-plugin.
- [Market submission notes](docs/market-submission.md) — dsh-market / awesome-dsh-plugin listing checklist and PR text.
- `skills/blender-anything/` — the bundled skill and references ([plan/evidence](skills/blender-anything/references/plan-and-evidence.md), [build guide](skills/blender-anything/references/build-guide.md), [review checklist](skills/blender-anything/references/review-checklist.md), [tool reference](skills/blender-anything/references/tool-reference.md), [PBR values / QA](skills/blender-anything/references/pbr-values.md), [optional Sculta](skills/blender-anything/references/sculta-optional.md)).
- [Skill integration notes](docs/skill-integration-plan.md) — the six 3D-skill evaluation and the accepted optional external Sculta boundary.
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Changelog](CHANGELOG.md) · [License](LICENSE) · [Notice](NOTICE).

## Development

```sh
npm ci
npm test           # Node unit tests + Python media, comparison and Blender tests (Blender tests skip when absent)
npm run test:e2e   # full ingest → plan → build → compare → export on the desk-lamp example
npm run validate   # package manifest, bundle patch, locale, detail image, icon, skill and required files
npm run optional:gltf -- <file.glb>   # optional Khronos glTF-Validator; soft-skips without the package
npm run optional:sculta -- --smoke     # optional Sculta spike; soft-skips when SCULTA_PATH is absent
```

Node 24 is needed for development; runtime uses only DSH's host modules and Node built-ins. The plugin source is plain ESM with no compile step. Python tests use Pillow and NumPy; they generate video fixtures with OpenCV and cover both ffmpeg and OpenCV decoding (ffmpeg-specific tests skip when ffmpeg is unavailable). The Blender tests need a real Blender 5.2 executable (`BLENDER_PATH`).

## Credits and license

Blender Anything is MIT-licensed and is not a fork. Its workflow was informed by [blender-anything](https://github.com/TiElixir/blender-anything) (MIT), by the DSH integration conventions of [dsh-blender-plugin](https://github.com/sixtysevenlf/dsh-blender-plugin) (BSD-3-Clause), and by design ideas from [dsh-blender-studio](https://github.com/STARDUSTLC666/dsh-blender-studio) (MIT); no source code from these projects is included. See [NOTICE](NOTICE) and [docs/prior-art.md](docs/prior-art.md).

Blender is a trademark of the Blender Foundation. This project is not affiliated with or endorsed by the Blender Foundation.
