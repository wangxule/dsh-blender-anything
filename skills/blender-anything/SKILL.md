---
name: blender-anything
description: Reference-driven Blender modeling for DeepSeek Harness. Use when someone supplies a video, photos, or mixed high-resolution stills of an object, room, product, or scene and wants a Blender model, a 3D reconstruction, a reference-matched rebuild, or a review of a model against references. Turns the media into an evidence-backed scene plan, a reproducible bpy build, and compared preview renders.
---

# Blender Anything: references to a reviewed Blender model

Measure first, model second, compare before delivering. This skill runs a short loop: **ingest → read → plan → build → render → compare → export**. It uses DSH's own multimodal reading and Blender in background mode, so it works in DSH Web, Desktop and headless sessions without a GUI bridge.

**This is not photogrammetry and not automatic camera solving.** You read the reference images, make the measurements you can defend, write the build script and judge the renders. The tools prepare evidence, run Blender, make contact sheets and check the evidence ledger. Never describe an inferred number as measured.

## Start here

1. Check the environment once with `blender_anything_run` `{action: "doctor"}`. If a required check fails, follow its remedy (install Blender/Python packages, or set `blenderPath` / `pythonPath` in the plugin config; for video install ffmpeg (preferred) or OpenCV, with `ffmpegPath` / `ffprobePath` if needed) before continuing. Do not claim a build or export succeeded without running it.
2. Pick a **new, empty project directory** under the user's workspace, for example `<workspace>/<slug>-blender-anything/`. Use its absolute path as `project_dir` everywhere. Do not use an existing folder of user files as the project directory, and do not overwrite an existing `.blend` the user chose; make a new project and report its location.
3. Call `blender_anything_ingest` with the user's image and/or video paths. Include every supplied view: video frames carry motion and coverage, high-resolution stills carry detail. For a short clip that needs denser temporal coverage, pass `video_sample_fps` together with `max_video_frames`; `include_edges: true` adds first/last frames, and `measurement_grid: true` writes 100px coordinate grids you may quote as evidence ids. If the user named a known measurement (a 600 mm tile, 2.05 m door, exact product width), write it down for the plan and say where it came from.
4. **Look at the evidence with `read_image`.** Start with the returned image contact sheet and each video contact sheet. Then open a handful of single frames or the high-resolution detail crops (`data.closeups`) that show the parts you need. Contact sheets may be paginated (18 cells/page, `page/pageCount`); read every page. For a frame, `timeSeconds` is the requested sampling target and `timeConfidence` says whether it is actual PTS (`pts`), a seek, or approximate OpenCV timing; use `sourceTimeSeconds` when present. Do not try to read a video directly; use the extracted frames. Do not view every crop blindly; spend your image budget on what decides geometry.
5. Save a plan with `blender_anything_plan` `{action: "save", plan: {...}}` before geometry. See `references/plan-and-evidence.md` and the example below.
6. Write `<project_dir>/build.py` (use `references/build-template.py` as a starting point and `references/build-guide.md` for Blender details). Then call `blender_anything_run` `{action: "build", project_dir}`. It runs the script in background Blender, saves `scene.blend`, computes scene stats and a read-only Mesh QA audit, and renders the default views into `renders/iter-NN/`. If `stats.meshAudit.ok` is false, fix the named topology/material/scale warnings before working on appearance; boundary edges on open surfaces are only informational.
7. View the new renders with `read_image`. Call `blender_anything_review` `{action: "compare", project_dir, pairs: [...]}` with up to six reference/render pairs to get a numbered side-by-side sheet. Read that sheet too. If it returns silhouette overlays, read those as well: grey = overlap, green = reference-only (missing), pink = render-only (extra), bbox-normalized. Treat both the numeric metrics and silhouette as rough diagnostics, not an accuracy score; your eyes and the images decide. Record what you saw with `blender_anything_review` `{action: "ledger", project_dir, iteration, defects: [{priority: "P0"|"P1"|"P2"|"P3", observation, evidence: "reviews/compare-NN.jpg"}], summary}` — every defect needs evidence. The ledger returns priority counts and stop advice.
8. Fix the largest visible error first, rerun `build` (each success becomes a new iteration), and compare again. Two or three rounds are normal for a simple object; more for a detailed scene. When the form reads correctly, you may request a beauty check with `blender_anything_run` `{action: "render", project_dir, lookdev: true, views: ["iso"]}` — a temporary three-point studio rig and neutral floor (EEVEE; scene lights/world hidden only for that render, nothing saved). Use it as a look check, not as evidence. Before export, run `review action=status` and check `acceptance.ok` (workflow evidence, not quality) and the ledger's stop advice. Then call `blender_anything_run` `{action: "export", project_dir}`, check `glbReadback.ok` and its warnings, and report the deliverables and the limits. For a repeatable final review, store a `review-preset.json` and run `review action=preset` (use `dry_run: true` first). For a recipe that can be copied to another project and includes an optional `build` step, use `review-recipe.json` with `review action=recipe` (same dry-run/stopOnError rules).

If a step fails, read the returned `logPath` before guessing. A failed build is returned as `ok: false` together with a log tail; tool calls that throw mean the request or environment was invalid.

Core mutating tool calls append a compact event to `project.json.timeline` (diagnostic palette/critic/grade actions write only under `reviews/`); `review status` shows recent events and compares `build.py` with the latest successful build's SHA-256. If it warns that the script changed, rebuild before exporting so `scene.blend` matches the script. Each build also keeps a snapshot at `runs/<runId>/build.py`. `status.state.meshAudit` repeats the QA summary, `state.planReconciliation` gives a weak declared-envelope vs build-bounds check (`consistent` / `partial` / `check` / `unavailable`), and `state.iterationLedger` summarises recorded P0–P3 defects and stop advice. `stats.qualityAudit` adds advisory checks for empty scene/mesh, no materials, abnormal triangle counts, invalid bounds and unlinked objects; `status.acceptance` is the deterministic workflow checklist, not a score.

## The plan is the evidence ledger

The plan is not executable code. It records what you saw, how you know the scale, and which parts you intend to build with what confidence. `action: "save"` validates it and writes `plan.json` + `plan.md`.

```json
{
  "title": "Desk lamp",
  "summary": "Rebuild the green-shaded desk lamp from four photos and a short orbit clip; the shade interior is guessed.",
  "scale": { "status": "estimated", "basis": "The 120 mm clamp width was stated by the user; other sizes are proportions from image-02." },
  "evidence": [
    { "id": "E1", "source": "image-01", "observation": "Overall silhouette; shade is wider than the base; total height about 3.4 base widths.", "confidence": "estimated" },
    { "id": "E2", "source": "image-02-detail-01", "observation": "Clamp width given as 120 mm; the shade rim is about 1.45 times the clamp width.", "confidence": "measured" }
  ],
  "parts": [
    { "id": "clamp", "name": "C-clamp base", "confidence": "measured", "evidence": ["E2"], "dimensions_m": [0.12, 0.055, 0.035], "position_m": [0, 0, 0.0175] },
    { "id": "shade", "name": "Enamel shade", "confidence": "estimated", "evidence": ["E1", "E2"], "dimensions_m": [0.26, 0.26, 0.11], "position_m": [0, 0, 0.42] }
  ],
  "assumptions": ["The back of the shade follows the same cone section as the visible front."]
}
```

Rules that matter:

- **measured** = directly observed, read from a supplied known dimension, or triangulated from two views. **estimated** = inferred from proportions or perspective. **guessed** = never visible (backs, interiors, hidden joints).
- `scale.status` is `known` only when a real-world size is given or reliably readable (tile, ruler, known product spec); `estimated` when you assume a standard object size; `unknown` when dimensions are relative. Always fill `basis`.
- Every `parts[].evidence` entry must be an evidence `id`; every evidence item needs a `source` (a reference id such as `image-01`, `video-01-frame-03`, `image-01-detail-02`, or a relative path). Unknown ids produce warnings — prefer real ids from `references/reference.json`.
- Use `dimensions_m` and `position_m` in metres (`[x, y, z]`), and put +Z up, floor at z = 0, front toward −Y (the auto `front` camera looks from −Y). These fields are optional but they make the plan auditable and are used in the delivered report.
- Update the plan when you learn something material from a render or a closeup. It is a living record, not paperwork from before the work.

## Building a model that can be checked

- `build.py` runs inside Blender (`bpy` available), cwd is the project directory, and these environment variables are set: `BA_PROJECT_DIR`, `BA_SCENE_PATH`, `BA_ITERATION`. It starts from a **clean empty scene** (no default cube, camera or light). Build everything from code so the same script reproduces the same `.blend`.
- The runner saves `scene.blend` after `build.py` returns. Do not rely on a manually saved file; do not edit generated renders by hand. If you need seeded randomness, fix the seed.
- Model in metres, with the front toward −Y and the base on z = 0. Use real dimensions from the plan wherever possible. Name major objects and put them in collections; reuse materials.
- Prefer ordinary mesh objects and modifiers (Bevel, Solidify, Array, Boolean, Subdivision) because they remain editable. Use `bmesh` or `bpy.data` for repetitive work. Apply enough segments that silhouettes read smoothly at preview size, but do not build millions of hidden polygons.
- For faithful detail: add bevels on hard edges, smooth shading with enough segments on round parts, and separate materials for distinct surfaces. Procedural noise is fine for micro-texture; do not invent readable text or logos.
- Preview renders use Blender Workbench with material colours by default. `scripts/ba_blender.py` copies a Principled Base Color into each material's viewport `diffuse_color` when it can, so simple `Principled BSDF` materials show their colour. Set a sane base colour. For a preview that shows image textures and the scene's world and lights, pass `engine: "eevee"` to `blender_anything_run` (`action: "build"` or `"render"`) or set config `renderEngine: "eevee"`. EEVEE adds a temporary dark blue-grey world and key/fill/rim sun lights when the scene has none, and removes them after rendering. A camera is optional for QA; add a world/lights/cameras only if you need your own final render. The exporter writes geometry/materials, not lights or cameras.
- Default views are `front`, `right`, `back`, `iso`; `left`, `top`, `iso_back` are also available. Pass `views` to `action: "build"` or `"render"` to choose. These cameras are orthographic and auto-framed from the visible mesh bounds; they are **not** matched to the photo's camera. Compare proportions and detail, not exact pixel positions. If you add an explicit `plan.camera` (position, look-at, focal length, source, confidence — an estimate, not a solved pose), `views: ["refcam"]` renders a perspective view from it. Do not call that a calibrated same-camera match.
- Keep temporary probes out of the deliverable. Delete objects that hide or overlap badly; make the scene `scene.blend` the thing you want delivered.

## Compare, correct, and stop

After a build, inspect the images before judging:

```text
blender_anything_review { action: "compare", project_dir: "...", pairs: [
  { reference: "image-01", render: "iso", label: "three-quarter overview" },
  { reference: "image-02-detail-01", render: "front", label: "clamp detail" }
] }
```

- `reference` accepts a reference id (`image-01`), a video frame id (`video-01-frame-03`), a detail crop id (`image-01-detail-01`), a derived sheet path, or an image path. `render` accepts a latest view name (`front`, `iso`, …) or a path. A sheet takes at most six pairs; make more calls for more views.
- Call `read_image` on the returned `sheetPath`. Look for: wrong overall proportions, missing or floating parts, wrong part count, wrong placement/rotation, silhouette differences, colour/material differences, and details that the reference makes important.
- The report JSON also contains simple image statistics (luminance, contrast, edge density). They are not an accuracy score and lighting/background changes move them. Never report them as fidelity.
- For the next round, change the one or two things with the biggest effect. Re-run `action: "build"`; an iteration is not overwritten. Compare the new iteration against the same reference. Do not chase noise or add unseen detail just to look busy.
- A reasonable stopping point: large shapes and counts are right; no obvious missing or floating parts; the important details and colours are represented or explicitly listed as unknown; the final comparison sheet exists; and the deliverable has been exported. Say plainly what is estimated or guessed.
- To check the status of everything at any time, call `blender_anything_review` `{action: "status", project_dir}`. It returns a checklist and next missing step. `action: "compare"` without `pairs` creates a render-only contact sheet and marks that no reference comparison was done.

### Depth checks (optional, after a normal round)

- `qa_style: "clay"` isolates form/silhouette; `qa_style: "wire"` shows topology. Both write style-prefixed views (`clay-iso`, `wire-iso`) without overwriting normal renders, force Workbench, and cannot combine with lookdev. Use them to judge shape/topology separately from materials — they are not beauty renders.
- `lookdev_hdri: <local path>` supplies an equirectangular HDRI for lookdev (never downloaded); it is still a look check, not evidence. See `references/pbr-values.md` for PBR starting values, sRGB→linear conversion and palette guidance.
- `review action="palette"` (image, optional regions) samples median/dominant reference colours, writes `reviews/palette-NN.json` and returns `planEvidence` suggestions (sRGB→linear). It never edits the plan: paste only what the image supports, keep confidence `estimated`.
- Explicit silhouette masks: add `referenceMask`/`renderMask` to a compare pair to override the automatic mask per side; the report says `maskSource: "explicit-mask"` or `"mixed"`.
- After a normal compare, a fresh reviewer can work from `review action="critic_prepare"` (pairs) — a hash-checked packet containing only reference/render images, `brief.md` rubric and manifest, no plan/ledger/labels. Record its verdict with `review action="critic_record"`; only evidence files inside the packet are accepted.
- `review action="grade"` (pairs) computes relative-only SSIM by default, optional LPIPS/CLIP when installed (soft-skip otherwise), and same-pair cross-iteration history. It is never a fidelity score or pass threshold and never changes acceptance.
- If an external reconstruction or camera solve influenced the model, record `plan.reconstruction` (kind, source, confidence, license, files, notes) and say in the final report what it affected. Never call a generated/unverified mesh measured; see `docs/external-tools.md`.
- For a dimensioned hard-surface part, the **optional external Sculta backend** can run a project-local `sculta/main.sculta` with strict Booleans: `blender_anything_run {action: "sculta", project_dir, script: "sculta/main.sculta", out?: ["glb","png","svg"]}`. Sculta is GPL-3.0-or-later, user-installed and never bundled/downloaded; only call it when configured. Outputs stay in `sculta/runs/<runId>/`; they do not change `scene.blend`, deliverables or acceptance. See `references/sculta-optional.md`; never bypass its strict mode.

## Export and handoff

Call `blender_anything_run` `{action: "export", project_dir}`. It writes to `deliverables/`: `<slug>.blend`, `<slug>.glb`, `manifest.json` and `REPORT.md` (plan, scene statistics, reference summary, warnings and limits). Export does not fabricate evidence: if the plan or a comparison is missing it records a warning in the manifest and report.

Your final reply to the user should include:

- where the `.blend`, `.glb`, comparison sheet and `REPORT.md` are;
- the scale basis (known / estimated / unknown) and the main dimensions with their confidence;
- what was compared and how many iterations were done;
- what is estimated or guessed and what the method cannot do (see below).

## Limits and safety

- This workflow fits hard-surface objects, furniture, rooms, vehicles, buildings and other things with readable shape and materials. It is weak on foliage, water, clouds, crowds, fine cloth and transparent/reflective surfaces; say so early and suggest photogrammetry or a scan instead rather than pretending.
- References never show everything: unseen backs, interiors and occluded joints are guesses. Occlusion, motion blur, extreme perspective and low-resolution frames limit what you can measure. Prefer a high-resolution still for detail and a video for coverage; say when you had only one of them.
- Only use media the user is allowed to use. Reference imagery stays local in the project directory; do not upload it to third parties unless the user asks. Do not add real faces, readable documents, screens or number plates to the model; replace them with neutral stand-ins. Do not publish the user's references or derived frames.
- Do not claim a Blender GUI was shown or that an interactive addon was connected. This workflow is headless. If `dsh-blender-plugin` tools (`blender_rt_*`) are also installed, you may use them for optional live inspection, but the reproducible source of truth is `build.py` + `scene.blend` and the checks here.
- If the user already has a `.blend`, preserve it: work in a new project directory and only mention how to copy/merge if asked. There is no automatic merge of existing scenes.

## Reference files

- `references/plan-and-evidence.md` — plan fields, confidence grading, scale and measurement tips.
- `references/build-guide.md` — Blender 5.2 build patterns, units, materials and common pitfalls.
- `references/build-template.py` — a small working build script to copy and adapt.
- `references/review-checklist.md` — what to compare, what to fix first, and how to finish.
- `references/tool-reference.md` — exact tool arguments and return fields.
- `references/pbr-values.md` — PBR starting values, linear vs sRGB, palette sampling, clay/wire QA and local-HDRI guidance.
- `references/sculta-optional.md` — optional external Sculta backend (GPL-3.0-or-later, not bundled): when to use it, `action=sculta`, artifacts, strict failures and license boundary.
