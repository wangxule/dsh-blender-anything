# Tool reference

Four tools make up the workflow. All accept a project directory returned by ingestion. Results have `ok`, `summary`, optional `warnings` and `nextSteps`; a domain failure such as a Blender build error is returned as `ok: false` with a log path, not thrown.

## `blender_anything_ingest`

`{ project_dir, inputs?, title?, force? }`

- Creates the project directory if missing. `inputs` is an array of image/video paths (absolute preferred). Omit it to re-index inputs already in `references/reference.json`; `force: true` rebuilds derived files and IDs.
- Images: gets dimensions, flags high-resolution stills, creates a labelled overview and 2×2 overlapping detail crops for high-resolution stills, detects near-duplicate images via dHash.
- Videos: probes metadata; extracts evenly spaced frames (up to `maxVideoFrames`, default 12) and a labelled timecoded contact sheet; frame ids are `video-01-frame-01`, etc.
- Writes `references/reference.json` and `references/EVIDENCE.md`, and updates `project.json`. Returns counts, absolute sheet/frame/crop paths, source id list, duplicates and warnings.
- Requires Python with Pillow + NumPy; video additionally requires OpenCV. Run `doctor` first when unsure.

## `blender_anything_plan`

`{ project_dir, action: "save" | "get", plan? }`

- `save` validates the plan against the evidence structure and writes `plan.json` + `plan.md`; returns counts and warnings. Invalid plans throw with all validation errors listed.
- `get` returns the saved plan and revalidation warnings; it also renders the Markdown plan in the tool text.
- Plan fields are documented in `references/plan-and-evidence.md`.

## `blender_anything_run`

`{ action: "doctor" | "build" | "render" | "export", project_dir?, script?, auto_render?, views?, size?, timeout_ms?, basename? }`

- `doctor` — checks Blender, Python 3.10+, Pillow, NumPy, OpenCV, and bundled scripts; reports versions, paths, required/optional checks and next steps. Works without a project.
- `build` — runs `script` (default `build.py`) in background Blender from an empty scene, saves `scene.blend`, records stats, renders preview views. `auto_render: false` skips the preview. `timeout_ms` overrides the config build/render timeout. Returns `runId`, `iteration`, `logPath`, `scenePath`, `renderDir`, `reportPath`, `renders`, `stats`.
- `render` — re-renders a saved scene to the current iteration directory; accepts `views` and `size`. Does not change geometry.
- `export` — copies the scene and exports GLB to `deliverables/<slug>.blend`, `<slug>.glb`, plus `manifest.json` and `REPORT.md`. Optional `basename`; default from the project title. Records warnings for missing plan/review.
- `views` accepts `front`, `right`, `back`, `left`, `top`, `iso`, `iso_back`. `size` is square pixels (256–2048).
- Config defaults: `renderViews: [front, right, back, iso]`, `renderSize: 800`, `blenderTimeoutSeconds: 480`, `maxVideoFrames: 12`, `highResolutionMinEdge: 1600`. Configure via the plugin row in the profile's cordis patch or environment (`BLENDER_ANYTHING_BLENDER`, `BLENDER_ANYTHING_PYTHON`).

## `blender_anything_review`

`{ action: "compare" | "status", project_dir, pairs? }`

- `compare` with `pairs` (`[{reference, render, label?}]`, up to six): builds `reviews/compare-NN.jpg` and `.json` with reference on the left, render on the right, labels and heuristic pixel metrics. `reference` accepts a source id (`image-01`), video frame id, detail-crop id, derived sheet path or image path. `render` accepts a latest view name (`front`, `iso`, …) or a path. Read the sheet with `read_image`.
- `compare` without `pairs`: builds a render-only contact sheet (`reviews/render-sheet-NN.jpg`) from the latest rendered views. It is explicitly not a reference comparison.
- `status`: returns a project checklist (references, plan, build, renders, review, deliverables), state, artifacts and the next missing step.
- Review sheets use the latest rendered iteration. If you rebuild, compare the new renders before exporting again.

## Config

Plugin row config fields (all optional): `blenderPath`, `pythonPath`, `maxVideoFrames`, `highResolutionMinEdge`, `blenderTimeoutSeconds`, `renderSize`, `renderViews`. Empty paths auto-discover from environment variables, PATH, project `.venv`, and common install locations. A wrong explicit path fails loudly.
