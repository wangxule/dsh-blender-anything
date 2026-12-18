# Testing and verification

This project separates fast unit tests from the real-Blender end-to-end run and from host installation checks. A green unit run does not prove the DSH integration or a visual match; the sections below say what each layer establishes.

## Commands

```sh
npm ci                     # installs dev-only DSH SDK packages used by tool/E2E tests
npm test                   # Node tests + Python media, compare and Blender tests
npm run test:e2e           # real ingest → plan → build → compare → export on the desk-lamp example
npm run validate           # manifest, bundle patch, locale, detail image, icon, skill and required files
```

`npm test` uses `scripts/test.mjs`: it runs `node --test` over `tests/js/*.test.mjs`, then `python -m unittest discover` over `tests/python`. Blender tests in `test_blender.py` are skipped (not failed) when no Blender executable is found. Set `BLENDER_PATH` to test a specific build. Video tests use OpenCV to generate their MP4 fixtures; ffmpeg/ffprobe enable the ffmpeg-backend cases, which skip when ffmpeg is missing. `FFMPEG_PATH` and `FFPROBE_PATH` select specific tools; an empty PATH plus explicit paths is used to exercise the OpenCV fallback and missing-ffmpeg paths. Image-only tests need neither video tool.

## Layers and what they cover

| Layer | Files | What it establishes |
| --- | --- | --- |
| Node unit | `tests/js/*.test.mjs` | Config validation (including `videoBackend`, `videoSampleFps`, `ffmpegPath`, `ffprobePath`), ffmpeg/ffprobe discovery precedence, plan validation and Markdown; JSON utility; project state; timeline sequencing/cap/legacy handling and build-script hash/staleness; plan-bounds reconciliation (complete match, out-of-range warning, partial, unavailable); GLB readback parser (valid container summary plus invalid header/JSON/BIN cases); `renderLookdev` config and `validateLookdev`; bundled skill frontmatter and provider; latest-render resolution. |
| Media ingest | `tests/python/test_media.py` | Real image/video fixtures: metadata, keyframes, contact sheets, four overlapping high-resolution crops, dHash duplicate groups, stable ids, force rebuild and cleanup, JSON error paths. Video cases cover auto preferring ffmpeg, ffmpeg frame sampling at four known-colour times, a gradient-ramp frame-time test, `video_sample_fps` density and validation, 90°/270° rotation metadata, stream-duration preference with a longer audio track, runtime auto fallback, forced-ffmpeg errors, explicit tool paths, metadata fallback without ffprobe and the recorded `videoBackend`. |
| Comparison | `tests/python/test_compare.py` | Real PIL fixtures: pair layout, contain and aspect preservation, gallery grid, metrics keys/ranges, Unicode paths, label bounds, invalid input errors. Silhouette fixtures cover bbox-normalized IoU=1 for a scaled identical shape, partial IoU + boundary distance/aspect delta for a narrower render, overlay color channels (grey/green/pink), overlay file naming, and `available: false` for flat/non-uniform backgrounds. |
| Blender helper | `tests/python/test_blender.py` | Real Blender 5.2 subprocess: empty build context, `runpy`/env contract, scene stats, inspect reports, Mesh QA clean-fixture baseline (no topology findings; missing texture makes `ok` false; boundary edges reported), a defect fixture that asserts non-manifold edges, degenerate faces, loose vertices, negative scale/volume, missing/empty material slots and read-only re-inspection, Workbench renders at requested size, EEVEE previews with preserved scene light and temporary world/lights, an optional lookdev render (EEVEE override, three lookdev area lights/backdrop, scene light/world bypass metadata and untouched scene), export GLB (magic + JSON chunk + applied modifiers), unknown-view/engine failure, build traceback and no partial scene. |
| End-to-end | `tests/e2e/run-e2e.mjs` | The four DSH tool definitions (installed dev SDK) drive a real project through ingest → plan → build → compare → status → export, and the result is checked for reference counts, closeups, renders, comparison sheet, manifest and GLB. It also asserts the doctor→ingest→manifest video backend agreement, the ingest→plan→build→compare→export timeline, the build.py snapshot and hash, the Mesh QA clean checks and `meshAudit` status item, the partial plan-bounds result, the GLB readback summary matching the manifest, the lookdev studio rig (3 area lights, backdrop, EEVEE override and byte-identical scene.blend), and the stale-script warning after an edit. |
| Package validation | `scripts/validate-package.mjs` | DSH bundle declaration and patch, locale meta/detail files, one-image detail documents, 640×300 self-contained preview, 180×180 PNG icon and 512 SVG, skill catalog limits, required public docs and files, screenshot declarations. |
| Host install | manual DSH profile check (recorded in `docs/verification.md`) | The bundle is installable through the host's plugin manager, shows up active, registers its skill and all four tools, and a tool call succeeds in a live DSH session. |

## What the end-to-end test does

`tests/e2e/run-e2e.mjs` resolves a temp directory and never mutates committed files:

1. Checks `doctor` through `blender_anything_run` (Blender, Python, Pillow, NumPy, ffmpeg/ffprobe, effective video backend, scripts).
2. Calls `blender_anything_ingest` on the desk-lamp reference pack (four 1600 px stills + orbit MP4). Asserts image/video counts, high-resolution counts (4), 16 detail crops, video frames > 0, all derived paths exist and the video source's `videoBackend` matches the backend doctor reported. It passes `max_video_frames: 3` and asserts the per-call override wins over the configured cap; the timeline starts with one `ingest` event.
3. Calls `blender_anything_plan` `save` with the example plan and asserts the saved plan is valid and reads back; checks `plan.md` contains the ledger and that only `save` (not `get`) appended one `plan` event.
4. Copies `examples/desk-lamp/solution/build.py` into the temp project and calls `blender_anything_run` `build` with smaller renders (for speed). Asserts iteration 1, `scene.blend`, front/iso renders, stats and report; asserts `stats.meshAudit.ok` is true with zero non-manifold/degenerate/loose/material/scale findings while boundary edges on the open shade are still reported; asserts the result hash equals the current build.py, that `runs/<runId>/.../build.py` equals it byte-for-byte, and that the timeline gained `build`.
5. Calls `blender_anything_review` `compare` with at least one reference/render pair and asserts the sheet and report exist and a `compare` event was added. Asserts every pair carries a boolean `silhouette.available` status, overlay paths (when present) exist, and the `silhouetteNote` says bbox-normalized; calls `status` and asserts `meshAudit` is true, `planReconciliation.level` is `partial` for this plan, and the checklist reaches `deliverables` missing.
6. Calls `blender_anything_run` `export`; asserts `.blend`, `.glb`, `manifest.json`, `REPORT.md`; asserts GLB starts with `glTF` and manifest has plan/reference stats. Asserts `glbReadback` covers the build mesh/triangle counts, has one scene and materials, is present in the manifest and report, and that the timeline is exactly ingest → plan → build → compare → export (all ok) at this point.
7. Final `status` asserts the checklist ids (including `meshAudit`), `timeline` / `state.timelineTotal` / `state.buildScript`, `state.meshAudit` and `state.planReconciliation`; edits build.py then asserts the stale-script warning and restores the file.
8. Runs one EEVEE `render` (320 px, `iso`, explicit `engine`) and asserts the `BLENDER_EEVEE` report, the preserved scene world, the temporary sun lights and a non-empty PNG.
9. Repeats the render with a tool set configured by `renderEngine: eevee` and no `engine` argument, asserting that the config default applies.
10. Runs a `lookdev: true` render without `engine`, asserting EEVEE override, `lookdev` result/report metadata, three temporary lookdev lights and backdrop, no `_BA_` objects in stats, and a byte-identical scene.blend.
11. Prints a concise evidence summary and cleans the temp directory unless `BA_E2E_KEEP=1`.

## Determinism and fixtures

- Unit tests generate their own PNG/JPEG/MP4 fixtures in temporary directories. No network and no committed sample media is needed for those. ffmpeg/ffprobe tests run when the tools are available and otherwise skip; the auto backend still falls back to OpenCV. The timing test derives frame position from a grayscale ramp, not from filenames or dimensions; the stream-duration test uses a synthetic 4 s silent audio track on a 2 s video.
- Blender previews depend on the Blender version and GPU/CPU rendering; tests assert file validity, dimensions, non-trivial pixels and non-clipping bounds, not exact pixel hashes.
- E2E uses the committed original reference pack. `BA_E2E_KEEP=1` keeps the temp project for manual inspection. `BLENDER_PATH` and `PYTHON` can point at non-default installations.
- Comparison images differ slightly across Pillow versions in JPEG compression; tests assert structure and properties, not byte identity.

## Known test gaps

CI runs the unit tests and package validation, installing ffmpeg and ffprobe on both Ubuntu and Windows so the ffmpeg-backed media tests run. The Blender tests skip when Blender is absent. A local run with Blender 5.2.1 is the expected proof for the Blender layer. Real model-quality evaluation is subjective: the workflow's evidence/checklist discipline is tested, but 'looks like the reference' is judged by a human or a multimodal model reading the comparison sheet, not by an automated accuracy score.
