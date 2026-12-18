# Tool reference

Four tools make up the workflow. All accept a project directory returned by ingestion. Results have `ok`, `summary`, optional `warnings` and `nextSteps`; a domain failure such as a Blender build error is returned as `ok: false` with a log path, not thrown.

## `blender_anything_ingest`

`{ project_dir, inputs?, title?, force?, max_video_frames?, video_sample_fps? }`

- Creates the project directory if missing. `inputs` is an array of image/video paths (absolute preferred). Omit it to re-index inputs already in `references/reference.json`; `force: true` rebuilds derived files and IDs.
- Images: gets dimensions, flags high-resolution stills, creates a labelled overview and 2×2 overlapping detail crops for high-resolution stills, detects near-duplicate images via dHash.
- Videos: probes metadata and extracts evenly spaced frames (up to `maxVideoFrames`, default 12, or the call's `max_video_frames` override) plus a labelled timecoded contact sheet; frame ids are `video-01-frame-01`, etc. `nFrames = min(maxVideoFrames, ceil(durationSeconds × videoSampleFps))`; `timeSeconds` is the centred target `(i+0.5)×duration/n`. `auto` uses ffmpeg when installed (ffprobe for exact metadata) and falls back to OpenCV; a failed ffmpeg probe/extraction in `auto` retries with OpenCV (`fallbackFrom: ffmpeg` + warning); `videoBackend: ffmpeg` or `opencv` forces one. Optional source metadata: `creationTime`, `colorTransfer`, `colorPrimaries`, `colorSpace`, `pixelFormat`, `rotation`, `containerDurationSeconds`. HDR/HLG sources get an SDR-approximation warning. Each video source records the backend actually used as `videoBackend`.
- `max_video_frames` (integer 1–60) overrides config `maxVideoFrames` for this call only — use it to sample a long video more densely without changing the plugin config. `video_sample_fps` (number 0.1–30) overrides `videoSampleFps` for this call; raise it for short clips (for example 4 fps with a higher frame cap) or lower it for sparse long clips.
- Writes `references/reference.json` and `references/EVIDENCE.md`, appends an `ingest` event to `project.json.timeline`, and returns counts, absolute sheet/frame/crop paths, source id list, duplicates and warnings.
- Requires Python with Pillow + NumPy. Video prefers ffmpeg (with ffprobe for exact metadata) and can fall back to OpenCV; images need neither. Run `doctor` first when unsure.

## `blender_anything_plan`

`{ project_dir, action: "save" | "get", plan? }`

- `save` validates the plan against the evidence structure and writes `plan.json` + `plan.md`; returns counts and warnings. Invalid plans throw with all validation errors listed.
- `get` returns the saved plan and revalidation warnings; it also renders the Markdown plan in the tool text.
- Plan fields are documented in `references/plan-and-evidence.md`.

## `blender_anything_run`

`{ action: "doctor" | "build" | "render" | "export", project_dir?, script?, auto_render?, views?, size?, engine?, timeout_ms?, basename? }`

- `doctor` — checks Blender, Python 3.10+, Pillow, NumPy, ffmpeg/ffprobe, OpenCV fallback and bundled scripts; reports versions, paths, the effective video backend, required/optional checks and next steps. Works without a project.
- `build` — runs `script` (default `build.py`) in background Blender from an empty scene, saves `scene.blend`, records stats, renders preview views. `auto_render: false` skips the preview. `timeout_ms` overrides the config build/render timeout. Returns `runId`, `iteration`, `logPath`, `scenePath`, `renderDir`, `reportPath`, `renders`, `stats`, `scriptSha256`, `scriptSnapshot` (absolute path; the same-named script is copied to `runs/<runId>/` before it runs).
- `render` — re-renders a saved scene to the current iteration directory; accepts `views` and `size`. Does not change geometry.
- `export` — copies the scene and exports GLB to `deliverables/<slug>.blend`, `<slug>.glb`, plus `manifest.json` and `REPORT.md`. Optional `basename`; default from the project title. Records warnings for missing plan/review.
- `views` accepts `front`, `right`, `back`, `left`, `top`, `iso`, `iso_back`. `size` is square pixels (256–2048).
- `engine` accepts `workbench` (default; material viewport colours, no textures) or `eevee` (scene Principled materials, image textures, world and lights). It applies to `build` and `render` and defaults to config `renderEngine`. EEVEE previews use AgX / Medium High Contrast, 24 fps 8-bit RGB PNG and 32 samples; scene worlds and light objects are preserved, a temporary dark blue-grey world is added when the scene has no world, and temporary key/fill/rim sun lights are added when it has no light objects. Temporary helpers are removed after rendering and never saved into the `.blend`. EEVEE requires a working GPU/OpenGL context; fall back to Workbench when it is unavailable.
- Build/render results include `engine` (the requested name) and `engineId` (the Blender identifier, `BLENDER_WORKBENCH` or `BLENDER_EEVEE`). `report.json` keeps `engine`, `engineRequested`, `views` and adds a `lighting` object for EEVEE (`sceneWorld`, `sceneLightCount`, `temporaryWorld`, `temporaryLights`).
- Mutating actions append compact events to `project.json.timeline` (last 200; kinds `ingest`, `plan`, `build`, `render`, `compare`, `export`; success and failure). Read-only `status`, `plan get` and `doctor` do not append.
- **Mesh QA (build/inspect `stats.meshAudit`):** read-only bmesh audit of evaluated meshes — `boundaryEdges`, `nonManifoldEdges`, `degenerateFaces` (<1e-10 m²), `looseVertices`, `nonFiniteVertices`, `negativeVolume` (closed manifold meshes only), `negativeScale`, `materialSlots`, `emptyMaterialSlots`; summary `ok`, `topologyOk`, `checkedMeshObjects`, `counts`, `objects`, `warnings`. Boundary edges are reported on open surfaces (e.g. shade shells) and do **not** fail the audit. Warnings cover non-manifold edges, degenerate faces, loose vertices, non-finite coordinates, negative scale, missing/empty material slots, inward normals on closed meshes, plus missing image textures (`ok:false`). Build warnings include them; rebuild after fixing.
- **Weak plan↔bounds check (status only):** `state.planReconciliation` compares the plan's declared dimensions envelope with build `bounds` when positions/dimensions exist: `level` is `consistent` (complete envelope, per-axis actual/declared 0.67–1.5), `check` (outside — warning), `partial` (some parts lack dims/positions, common), or `unavailable`. It treats `position_m` as the part centre, ignores rotation and is advisory — never a pass/fail gate.
- Config defaults: `renderViews: [front, right, back, iso]`, `renderSize: 800`, `renderEngine: workbench`, `blenderTimeoutSeconds: 480`, `maxVideoFrames: 12`, `videoSampleFps: 1`, `highResolutionMinEdge: 1600`, `videoBackend: auto`. Configure via the plugin row in the profile's cordis patch or environment (`BLENDER_ANYTHING_BLENDER`, `BLENDER_ANYTHING_PYTHON`, `FFMPEG_PATH`, `FFPROBE_PATH`).

## `blender_anything_review`

`{ action: "compare" | "status", project_dir, pairs? }`

- `compare` with `pairs` (`[{reference, render, label?}]`, up to six): builds `reviews/compare-NN.jpg` and `.json` with reference on the left, render on the right, labels and heuristic pixel metrics. `reference` accepts a source id (`image-01`), video frame id, detail-crop id, derived sheet path or image path. `render` accepts a latest view name (`front`, `iso`, …) or a path. Read the sheet with `read_image`.
- **Silhouette diagnostics:** when both images have a near-uniform border, each pair gets a `silhouette` report of a bbox-normalized foreground mask: `available`, `alignment: "bbox-normalized"`, `maskSource` (`border-background` or `grabcut-border-seeded` fallback for light objects), `iou`, `boundaryMeanPx`, `areaRatio`, `aspectDelta`, mask info. It writes `reviews/compare-NN-silhouette-NN.png` (grey = overlap, green = reference only/missing, pink = render only/extra) and returns `silhouetteOverlays` / `silhouetteAvailablePairs` / `silhouetteNote`. Read overlays with `read_image`; treat them as shape *diagnostics only* — not same-camera alignment and not an accuracy score. If the border is not uniform, `available: false` with a reason and compare still succeeds.
- `compare` without `pairs`: builds a render-only contact sheet (`reviews/render-sheet-NN.jpg`) from the latest rendered views. It is explicitly not a reference comparison.
- `status`: returns a project checklist (references, plan, build, `meshAudit`, renders, review, deliverables), state, artifacts and the next missing step. It also includes the last 10 timeline events (`timeline`), `state.timelineTotal`, `state.buildScript` (`exists`, `sha256`, `latestBuildSha256`, `changed`), `state.meshAudit` and `state.planReconciliation`. If `build.py` differs from the file that produced the latest successful build, a stale-script warning says to run `action=build` before export. A failing `meshAudit` checklist item means build stats contain warnings; fix them before export.
- Review sheets use the latest rendered iteration. If you rebuild, compare the new renders before exporting again.

## Config

Plugin row config fields (all optional): `blenderPath`, `pythonPath`, `ffmpegPath`, `ffprobePath`, `videoBackend` (`auto` default, or `ffmpeg` / `opencv`), `videoSampleFps` (`1` default, 0.1–30), `maxVideoFrames`, `highResolutionMinEdge`, `blenderTimeoutSeconds`, `renderSize`, `renderViews`, `renderEngine` (`workbench` default, or `eevee`). Empty paths auto-discover from environment variables, PATH, project `.venv`, and common install locations. A wrong explicit path fails loudly.
