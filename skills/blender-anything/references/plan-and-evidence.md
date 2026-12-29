# Plan and evidence guide

The plan is a small JSON document written by `blender_anything_plan` `{action: "save", plan}` and stored as `plan.json` with a readable `plan.md`. It answers three questions before geometry: *what do I know*, *how do I know the size*, and *what am I about to build*.

## Fields

| Field | Required | Meaning |
| --- | --- | --- |
| `title` | yes | Short project name. |
| `summary` | yes | What will be built and the main uncertainty. |
| `scale` | yes | `{status: "known" | "estimated" | "unknown", basis: string, unit?: "m"}`. `basis` says which object or supplied dimension sets the scale. |
| `evidence` | yes, at least one | `[{id, source, observation, confidence}]`. IDs are unique and must be referenced by parts. `source` should be a reference id, frame id, detail crop id, or relative path from `references/reference.json`. |
| `parts` | yes, at least one | `[{id, name, confidence, evidence: [ids], dimensions_m?, position_m?, rotation_deg?, objects?, notes?, ...}]`. Dimensions are `[x, y, z]` metres; positions are metres; rotations are degrees around X, Y, Z. Optional `objects` maps one or more Blender object names to this part (defaults to `[part.id]`; a name may map to only one part) and drives `builtDimensions`/contract checks. |
| `buildInputs` | no | Non-empty array of project-relative file paths read/copied by `build.py` (no absolute paths, `..` segments or duplicates). The evidence lock pins each file hash; a missing input warns at build time and makes `evidenceCurrent` stale. Use it for parameter tables, section JSON and copied helpers that affect geometry. |
| `contract` | no | Mechanical acceptance declaration (`version: 1`); validated on save and evaluated by `review status`/`export`. See [Plan contract](#plan-contract). |
| `camera` | no | Reference camera for the perspective `refcam` view: `{position_m: [x,y,z], look_at_m: [x,y,z], focal_length_mm, sensor_width_mm?, confidence, source, notes?}`. `source` and `confidence` are required. |
| `reconstruction` | no | Provenance for an external reconstruction/camera-solve input: `{kind: "mesh"|"point-cloud"|"depth"|"camera-solve"|"other", source, confidence, license?, method?, files?, notes?}`. `source` and `confidence` are required; `files` are project-relative. |
| `assumptions` | no | Array of strings for things you assumed deliberately. |

Extra fields are preserved. One useful extra is `material` or `notes` on a part, or a short `design` object. Keep the required fields honest rather than polishing extra ones.

## Confidence rules

| Label | When it is justified |
| --- | --- |
| `measured` | You read a supplied known dimension, calibrated a reference image plane with a known length and measured an in-plane segment (see below), counted a repeated module from a stated size (for example, six 600 mm tiles), or triangulated between two trustworthy views. State the calculation in `observation`. |
| `estimated` | You inferred it from proportions, perspective, a typical object size (an A4 sheet is 210 × 297 mm; a typical door is about 2.0–2.1 m high), or a roughly readable ruler. Say which. |
| `guessed` | The reference never shows it, or it is covered/ambiguous. Backs, interiors and hidden joints live here. |

If the scale is unknown, keep `scale.status: "unknown"` and say the dimensions are relative; do not quietly multiply by a guessed person height. A model with honest relative size is more useful than false millimetres.

## Measuring from references

- Prefer more than one high-resolution still. Use the detail crops (`image-01-detail-01` …) for small features; do not read a feature from a contact-sheet thumbnail if a full-resolution crop exists.
- State whether a dimension is a *width* (X), *depth* (Y) or *height* (Z). `dimensions_m` is bounding size, not a radius. For a cylinder `[diameter, diameter, height]` is clearer than a radius; record the convention in `notes` when ambiguous.
- Count repeated elements (slats, buttons, tiles, legs) explicitly in `observation`. Counts are high-value, low-ambiguity evidence.
- With a video, say which frame id and time you used. Moving around an object gives depth; a single orbit can reveal whether a part is flat or curved.
- Do not treat raw pixels as millimetres. Run the calibration workflow below or mark the number `estimated` or `guessed`.

## Calibrating and measuring from references

A reference image pixel is not a length. When you know a real dimension in an image (a 176 mm base, a 600 mm tile), turn it into a local **2D image-plane scale** before writing dimensions:

1. Ingest with `measurement_grid: true`. Read pixel coordinates from the grid image's blue 100 px lines; grid labels are in the **source image's pixel coordinates** (origin top-left, x right, y down). For a plain source image or frame, use that image's own pixel coordinates.
2. Calibrate on one image and one declared plane:

   ```json
   { "action": "calibrate", "project_dir": "D:/work/lamp", "image": "image-01",
     "known": [
       { "label": "base diameter", "p1": [596, 1272], "p2": [1058, 1272], "mm": 176 },
       { "label": "base depth", "p1": [800, 1210], "p2": [800, 1338], "mm": 176 }
     ],
     "plane": "base top plane", "notes": "176 mm base stated by the user" }
   ```

   For a single length, `{ "p1": [...], "p2": [...], "known_mm": 176, "label": "base diameter" }` also works. `image` is a reference id (`image-01`, a frame/closeup/grid id) or a project image path; for a path outside `reference.json`, pass `image_width` and `image_height`.
3. Read the result. `status` is `single-pair` (only one length; consistency cannot be checked), `consistent`, or `inconsistent` when the known lengths disagree by more than `tolerance_pct` (default 2%). `confidence` is `measured` only when a `plane` is declared and the status is not `inconsistent`; otherwise it is `estimated`. Re-pick endpoints (or verify the lengths lie in one plane) before trusting an inconsistent calibration. Records are saved to `references/calibrations.json`.
4. Measure other pixel pairs in that same plane:

   ```json
   { "action": "measure", "project_dir": "D:/work/lamp", "calibration": "cal-01",
     "pairs": [
       { "label": "base height", "p1": [100, 100], "p2": [100, 144] }
     ] }
   ```

   Each pair returns `px`, `mm`, `m` and inherits the calibration's confidence and plane; records are saved to `references/measurements.json`. Both actions return `planEvidence` entries ready to paste into `plan.evidence` (and cite from `parts[].evidence`). Add `part` and `dimension` (`x`|`y`|`z`) to a pair when it should satisfy a plan contract: the values must be supplied together, the part must exist in `plan.parts`, `dimension` refers to the axis index of `dimensions_m` (x=0, y=1, z=2), and only `measured` values with a declared calibration `plane` satisfy an axis. Every tagged value for that part+axis (including `estimated`) contributes to spread and must stay within `toleranceMm`.

**Scope and honesty.** This is a 2D ruler: it only converts pixel distance at the scale of the plane you calibrated. It does not solve a camera, remove lens distortion, or correct perspective depth. A base-plane scale does not measure the shade rim if the shade is closer to the camera; a front-view scale does not apply to a side view. Calibrate each view and each distinct depth plane separately, prefer near-orthographic views for dimensions, and keep out-of-plane measurements `estimated` until separately verified. A single known length plus your two picked endpoints is only as good as those endpoints; use `measurement_grid`, detail crops and multiple known lengths where precision matters.

## Read-only analysis, fitting and audits (`blender_anything_engine`)

`blender_anything_engine` complements the plan and build; it is read-only and never creates or edits geometry, materials or project files (it writes only its own receipts/artifacts under `evidence/engine/`). Use `catalog` → `help` → `call`; `call` requires `project_dir`. Typical roles:

- **Reference analysis** (`reference`: `img_digest`, `img_scan`, `img_probe`, `img_measure`, `img_calib`, `img_crop`, `img_annotate`, `img_diff`, `img_rectify`, `planar_pose`): inspect, calibrate or annotate references. `planar_pose` solves a single-view planar homography and, with focal/intrinsics, an OpenCV-convention pose from at least four Z=0 correspondences; it returns a `suggestedPlanCamera` only (confidence `estimated`, never writes `plan.json`) and is not multi-view SfM, distortion correction or principal-point solving. The suggested camera includes `focal_length_mm`/`sensor_width_mm` only when the millimetre triple was supplied; with `focal_px`-only intrinsics it omits them and cannot be saved directly as `plan.camera` — convert with `focal_length_mm = focal_px * sensor_width_mm / image_width` (for example sensor width 36 mm) or pass the millimetre triple. `blender_anything_plan action=calibrate/measure` stays the lightweight path when readings should feed tagged contract dimensions.
- **Planning** (`planning`: `shape_draft`, `shape_plan`, `shape_sections`, `shape_draft_check`, `vehicle_spec`, `vehicle_package`, `vehicle_sections`, `human_spec`, `human_measure`, `face_ratios`): structured drafts, protocols, station/section tables and specs to turn into `build.py` parameters. S0 drafts intentionally avoid exact mm.
- **Silhouette fitting** (`fit/shapesolve_solve`; scene mode, so an existing `scene.blend` is required): candidate parameters/scores/sensitivity only; recheck on another view or measurement path and never treat the objective score as acceptance.
- **Scene/assembly audits** (`audit`: `audit_mesh`, `audit_scene`, `audit_duplicates`, `audit_connectivity`, `audit_gate`, `audit_drift`, `audit_measure`, `audit_overlap`, `audit_interference`; `assembly`: `clear_check`, `asm_scan`, `asm_gate`) and **visual diagnostics** (`visual`: `visualreport_report`, `qc_compare`, `qc_compare_basic`, `qc_align_iou`, `qc_mask_sweep`, `qc_robustness_check`). Read tri-state verdicts and coverage/unknown fields; `degraded`, `skipped`, `unresolved` and `analyzed:false` are not passes.

Each `call` writes `evidence/engine/call-NN-<op>.json` plus managed artifacts, appends an `engine` timeline event, resolves relative input paths against `project_dir`, and rejects output-path and denylisted arguments (`file`, `file_a`, `file_b`, `manifest`, rejected recursively). The tool text prints a 6000-character Result JSON preview (full result in the receipt; results over 48 KB are omitted from the structured response); top-level `help` renders usage, family counts, `denyArgs` and `buildOnly`. A failed tool call in a directory without `project.json` does not create a project. Scene ops load `scene.blend` read-only and verify its hash before/after. You can cite an engine receipt result in plan `evidence`/notes (for example a measured `img_measure` value or an audit finding), but plan `evidence[].source` traceability prefers real reference ids/paths from `reference.json`. Build-stage contract `engineChecks` are selected from read-only catalog ops marked `contract: true`; they are re-run during build and sealed into the evidence lock. Review-stage checks (`stage: "review"`, currently `visualreport_report`) run during `review action=compare` from the bound pairs, write receipts under `reviews/engine/`, and are part of the review binding (see below). The runtime is vendored by default; `BLENDER_ANYTHING_ENGINE_RUNTIME` can select a compatible shared runtime whose code-point-sorted source-tree digest, file count and kernel version are recorded and sealed instead (shared provenance records `license:null`; a relative env path resolves against the repository root; provenance is recomputed when files change in place). The lock pins the selected runtime and `doctor` checks seven bundled scripts, labelling shared failures. Geometry/material/scene generation remains build-only (`build.py` using `ba_precision` / `kit.api`), as documented in `build-guide.md` and the `blender-precision` skill.

## Plan contract

`plan.contract` is optional; without it, export is not gated by contract checks. When present it is validated when the plan is saved (`blender_anything_plan action=save`), evaluated by `blender_anything_review action=status` into the top-level `contract` field (`ok`, `acceptance`, `requiredChecks`, `requiredParts`, `toleranceMm`, `checks`, `evidenceCurrent`, `errors`, `warnings`, `coverage`, `notHeld`, `lock`), and re-evaluated before `blender_anything_run action=export` writes deliverables. `acceptance: "strict"` (default) blocks on failure with `code: "CONTRACT_NOT_MET"` and writes no deliverables; `"advisory"` only adds warnings and export continues. In `status`, an unmet advisory contract keeps `contract.ok=false`, but the `contract` checklist item is `ok:true` with detail `not met (advisory; export not blocked): ...`, `state.readyForExport` may be true when build/renders exist, and the summary says `plan contract not met (advisory)`. `review status` also returns `state.readyForExport` and the contract checklist item.

```json
"contract": {
  "version": 1,
  "acceptance": "strict",
  "requiredChecks": ["dimensions", "builtDimensions", "meshAudit", "review", "ledger"],
  "toleranceMm": 1.0,
  "requiredParts": ["clamp", "shade"],
  "requiredReferences": ["image-01"],
  "minComparePairs": 2,
  "maxOpenP0P1": 0
}
```

Add a critic or engine gate with:

```json
"contract": {
  "version": 1,
  "requiredChecks": ["dimensions", "builtDimensions", "meshAudit", "review", "critic", "ledger", "engine"],
  "requiredParts": ["clamp", "shade"],
  "minComparePairs": 2,
  "engineChecks": [
    { "id": "mesh", "op": "audit_mesh", "args": { "self_intersect": true, "summary_only": true } },
    { "id": "assembly", "op": "asm_gate", "args": { "summary_only": true } }
  ]
}
```

### Contract fields

| Field | Rule |
| --- | --- |
| `version` | Must be `1`. |
| `acceptance` | `"strict"` (default) blocks export on failure; `"advisory"` only warns (status: checklist ok / `readyForExport` may be true while `contract.ok=false`). |
| `requiredChecks` | Non-empty array without duplicates from: `dimensions`, `builtDimensions`, `meshAudit`, `review`, `critic`, `ledger`, `engine`, `evidenceCurrent`. `evidenceCurrent` is always required implicitly; you may list it but do not need to. |
| `toleranceMm` | Number 0.01-1000, default `2.0`; used by both dimension checks. |
| `builtDimensionsMode` | `"auto"` (default), `"oriented"` or `"world"`. In auto, a part with `rotation_deg` uses the declared part-frame OBB (Blender XYZ Euler parts frame); other parts use world AABB. `oriented` requires the local measurement; `world` keeps the v0.8 AABB behavior. Legacy receipts without an `oriented` slot fall back to world AABB with an explicit warning. |
| `requiredParts` | Array of plan part ids; defaults to parts with `confidence: "measured"`. If `dimensions` or `builtDimensions` is required, at least one part is needed and each required part must have valid positive `dimensions_m`. |
| `requiredReferences` | Up to 6 known reference ids; every id must appear in the current review pair refs (`referenceIds`). `imageOverview` is recorded both as the `imageOverview` alias and as its derived path, so either token works. Enforced by `review`, `critic` and review-stage engine checks; declaring references or `minComparePairs > 1` without any of those checks emits a validation warning (not an error) because coverage would be unenforced. |
| `minComparePairs` | Integer 1-6, default 1; must be at least 2 when `critic` is required. Enforced by `review`, `critic` and review-stage engine checks (same coverage rule and warning as above). |
| `maxOpenP0P1` | Non-negative integer, default 0; applied to open P0/P1 defects across the persistent ledger registry. |
| `engineChecks` | Array of `{id, op, args?, stage?, pair?}`; only allowed when `engine` is in `requiredChecks`, and at least one is required then. `id` matches `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$` and is unique. Build stage (default) allows the ten catalog ops marked `contract: true`, with no denylisted keys (`file`, `file_a`, `file_b`, `manifest`, rejected recursively) or output paths. Review stage (`stage: "review"`) requires a 1-based `pair` (1-6), currently allows only `visualreport_report`, and its args are limited to the visualreport controls; `ref`/`render` are resolved from the bound review pair and `manifest` is denied recursively. |

### What each check requires

| Check | Passes when | Common failures |
| --- | --- | --- |
| `evidenceCurrent` | The evidence lock verifies: plan/reference/reference files/calibrations/measurements/build script/buildInputs/scene/build report/render report/renders/engine measure receipt/engineCheck receipts are present with matching hashes. | Any locked file changed or missing; script changed after build; input file changed/missing; renders re-rendered; plan/measurements edited after build. Rebuild, re-render and re-compare as needed. |
| `dimensions` | Reads `references/measurements.json` and checks every required part. Each required part needs `dimensions_m`; each axis needs at least one tagged measurement (matching `part`+`dimension`) that is `confidence: "measured"` with a non-empty calibration `plane`. Tagged values for that part+axis (including estimated) must have spread <= `toleranceMm` and measured values must deviate from `dimensions_m[axis] * 1000` by <= `toleranceMm`. | No measurements file, missing/unknown part, invalid or half-tagged records, duplicate measurement id, unknown dimension axis, only estimated values, missing plane, deviation/spread beyond tolerance. |
| `builtDimensions` | Reads the locked engine measure receipt. For each required part it either unions world-axis AABBs (world mode / unrotated parts) or uses the evaluated-vertex extents measured in the declared `rotation_deg` part frame (auto with rotation / oriented mode), converts with `units.mm_per_unit`, and compares each axis with `dimensions_m` within `toleranceMm`. Part ids/object names are matched exactly as written (the local task preserves whitespace; only blank values are rejected; invalid object lists fall back to `[part.id]`), and `rotation_deg` must be three finite numbers; the receipt's rotation/object mapping are re-checked against the plan. | No build receipt, missing/changed receipt, wrong iteration/runId, engine execution not completed/outcome not pass, scene modified during measurement, missing object, invalid units, OBB slot missing/failed/rotation or object mapping mismatch, axis deviation beyond tolerance. The part-frame box is not a minimum-volume OBB; world AABBs can be larger for rotated parts. Legacy receipts without an oriented slot fall back to world AABB with a warning. |
| `meshAudit` | The locked build report is a successful build for the current iteration/runId, its `stats.meshAudit.ok` is true, `topologyOk` is not false, and `checkedMeshObjects > 0`. | Old build or missing report, non-manifold/degenerate/loose/non-finite/negative-scale/inward-normal/material/missing-texture warnings. |
| `review` | The latest comparison exists and is bound to the current evidence lock and renders: `pairRefs` match the saved report/sheet/reference/render hashes, pair count >= `minComparePairs`, and every `requiredReferences` id appears in a current pair. | No compare yet, compare from a previous build/lock, stale renders, edited sheet/report, pair count or reference coverage below requirement, missing hash. Re-run compare after build/render. |
| `critic` | A current review exists and the latest critic verdict satisfies all of: non-empty `reviewer`, `independent: true`, non-empty `reviewSession`; no P0/P1 defects; `health.ok === true` (healthy, with at least one control pair and no P0/P1 citing a control image); packet integrity and provenance valid; manifest hash matches verdict and provenance; provenance real pairs match current review pairs and total at least 2; at least one control pair (identical reference/render image copies); control counts match health; verdict binding matches current lock/review; critic packet has >=2 distinct real pairs from the current review. | No verdict, not independent / no fresh session, unhealthy or zero controls, any P0/P1 remaining, packet tampered or stale, real pairs not from current review, fewer than 2 real pairs, critic recorded before latest compare/lock. With 8 real pairs the packet is full and defaults to 0 controls (warning), which fails strict critic contracts; use 2-7 real pairs so the default control fits or pass `controls`. |
| `ledger` | The latest recorded ledger round must **equal** the current build iteration (a future round larger than the build fails), and open P0/P1 defects across the persistent registry are <= `maxOpenP0P1` (default 0). | No ledger, malformed ledger, latest round predates the build, open P0/P1 above limit. Fix or accept defects by existing `id`, add new defects without `id`, or record a current round; `carry_forward` only snapshots open registry defects into the current round. |
| `engine` | Build-stage entries ran in a fresh read-only process on the saved scene and produced receipts locked to the build (execution completed, verdict pass, unchanged scene hash, matching op/argument digest). Review-stage entries ran during the current compare from the bound pair (currently a pass/fail/degraded `visualreport_report` gate), with receipts checked against the current report/sheet/pair hashes, build iteration, lock hash, args hash and runtime digest. | Invalid contract, unsupported/ mismatched stage op, missing receipt or wrong review/build binding, tampered receipt, failed/degraded/skipped op, scene change, argument mismatch. Rebuild for build checks; re-run compare for review checks. |

`notHeld` lists what a passing contract does not establish, for example: only `requiredChecks` plus `evidenceCurrent` are enforced; dimensions are 2D per-plane rulers rather than a camera solve or lens correction (the optional `reference.planar_pose` is single-view, needs a `Z=0` target and intrinsics for pose, and does not solve distortion or multi-view SfM); `builtDimensions` uses a declared part-frame box for parts with `rotation_deg` (when the oriented measurement is present in auto/oriented), not a minimum-volume OBB, while parts without `rotation_deg` and legacy receipts use world-axis AABBs; an unlisted material/lighting/artistic quality dimension; critic independence is a declaration rather than compulsion; controls are procedural and not cryptographically hidden; GLB readback is post-export only; engine checks cover only build-stage read-only operations and the declared review-stage visual checks, while exploratory engine calls outside the contract are not part of the lock. Report these limits instead of overclaiming.

### Order of operations for a contracted project

1. Save the plan with `contract` and `parts[].objects` (and `buildInputs` if parameter files drive the build).
2. Tag calibrated measurements with `part` and `dimension`; keep endpoints and calibration records so the measured values are reproducible.
3. Run `blender_anything_run action=build`; this performs the automatic `audit_measure` and oriented-extents measurement plus build-stage contract `engineChecks`, then seals them in the evidence lock. Check `stats.meshAudit` and the build result warnings.
4. Run `blender_anything_review action=compare` with enough pairs and required references; this also runs any review-stage `engineChecks` from the bound pairs. Inspect the sheet and the review engine receipts.
5. Run `blender_anything_review action=ledger` for the current round, fixing or accepting defects by id; `carry_forward` is optional.
6. For a critic check, run `critic_prepare` on 2-7 real pairs (default 1 hidden control, or pass `controls`), give the packet to a fresh independent reviewer, then run `critic_record` with `reviewer`, `independent: true`, `reviewSession` and packet-local evidence.
   - Use `review action=handoff` to write a point-in-time `reviews/handoffs/handoff-NN.json` and `handoff-NN.md` (hashed artifacts, contract/lock/review state, open defects grouped by owner) when another person or agent is taking over.
7. Run `review action=status`; inspect `contract.checks`, `contract.errors`, `contract.notHeld`, `readyForExport` and `acceptance`. Fix and repeat from the affected step when a check fails.
8. Run `blender_anything_run action=export`; strict contracts re-evaluate immediately and may return `CONTRACT_NOT_MET` without deliverables. After export, inspect `glbReadback`, `manifest.json` and `REPORT.md` (including contract results and `notHeld`).

## Evidence lock and stale evidence

- A successful build writes `evidence/lock.json`. It seals hashes of plan/reference/reference files, calibrations and measurements, the actual build script and its snapshot (custom scripts included), `plan.buildInputs`, `scene.blend`, the build report, render report, current renders, the automatic `audit_measure` receipt (with its `oriented` slot) and each build-stage contract `engineCheck` receipt, plus the selected runtime (vendored or shared `treeDigest`) and toolchain metadata.
- Editing `plan.json`, `references/measurements.json`, the build script (including a custom script), a `buildInputs` file, any sealed reference, or the selected runtime tree (vendored or shared) makes the evidence stale; `review status`/contract `evidenceCurrent` will fail until you rebuild. A render refreshes the lock render set and invalidates earlier comparisons/critic packets for contract purposes; run `compare` again (and a fresh critic if required).
- The actual build script (`latestBuild.script`, custom scripts included) vs latest successful build hash is checked by `status`; if the script changed, rebuild before exporting. Every build keeps a snapshot under `runs/<runId>/<script name>`.
- `review status` / `export` never fabricate evidence: missing plan or comparison produces warnings; `acceptance` is a six-check workflow record (plan, buildMatchesScript, meshAudit, reviewAfterBuild, exportAfterReview, glbReadback), not a quality score and not a substitute for a declared contract. Render-gallery compares do not satisfy `reviewAfterBuild`, and a latest review from another build iteration is stale; `buildMatchesScript` names the actual script.

## Reference camera (optional)

Add a top-level `camera` block only when a reference view gives enough framing evidence to estimate a real camera. It unlocks `views: ["refcam"]`, a perspective render at the given position/look-at/focal length. Without it all orthographic QA views and bbox-normalized silhouette diagnostics still work. The camera is an explicit estimate, never solved or calibrated automatically; do not call `refcam` a same-camera match or use it as ground truth for pixel accuracy.

```json
"camera": {
  "position_m": [0.42, -0.88, 0.4],
  "look_at_m": [0.0, 0.0, 0.18],
  "focal_length_mm": 55,
  "sensor_width_mm": 36,
  "confidence": "estimated",
  "source": "Manual estimate from the hero frame; not calibrated",
  "notes": "Framing aid only; no solved pose."
}
```

Validation requires three finite numbers for `position_m` and `look_at_m`, a focal length 8–300 mm, optional sensor width 4–100 mm, a `confidence` label and a non-empty `source`. If you read a 35 mm-equivalent focal length from EXIF, call it `estimated` unless you verified the sensor and pose; mark `measured` only for a calibrated or measured camera. `refcam` also records the camera metadata in its view entry and the render report.

## External reconstruction and camera-solve inputs (optional)

When an external tool (photogrammetry, depth, generative reconstruction, camera solve) influenced the model, record provenance in `plan.reconstruction`: `kind`, `source`, `confidence`, optional `license`, `method`, project-relative `files` and `notes`. `source` and `confidence` are required; a missing license produces a warning. Put the actual files under `references/external/` and say in `notes` what the external input affected. See `docs/external-tools.md` in the repository for the workflow and tool/license notes. The plugin does not run these tools, does not auto-download them, and never treats a generated mesh as measured truth.

## Worked example

```json
{
  "title": "Green enamel desk lamp",
  "summary": "A clamp-on desk lamp with a conical shade; clamp width is supplied, all other sizes are estimated from the photos.",
  "scale": {
    "status": "estimated",
    "basis": "User supplied a 120 mm clamp width; the shade rim is about 1.45× that width in image-02."
  },
  "evidence": [
    { "id": "E1", "source": "image-01", "observation": "Whole object in three-quarter view; shade diameter is about 1.45× clamp width; total height about 2.6× clamp width.", "confidence": "estimated" },
    { "id": "E2", "source": "image-02-detail-03", "observation": "Clamp width marked as 120 mm; jaw gap close-up.", "confidence": "measured" },
    { "id": "E3", "source": "video-01-frame-05", "observation": "Stem is a cylinder about 12 mm across; shade looks 110 mm tall.", "confidence": "estimated" }
  ],
  "parts": [
    { "id": "clamp", "name": "C-clamp base", "confidence": "measured", "evidence": ["E2"], "dimensions_m": [0.12, 0.055, 0.035], "position_m": [0, 0, 0.0175] },
    { "id": "stem", "name": "Stem", "confidence": "estimated", "evidence": ["E1", "E3"], "dimensions_m": [0.012, 0.012, 0.30], "position_m": [0, 0, 0.18] },
    { "id": "shade", "name": "Enamel shade", "confidence": "estimated", "evidence": ["E1", "E3"], "dimensions_m": [0.174, 0.174, 0.11], "position_m": [0, 0, 0.40] }
  ],
  "assumptions": ["The shade interior and rear side unseen in the references use the same cone section as the visible front."]
}
```

## Validation

`action: "save"` rejects structural errors with a message naming the path (for example `plan.parts[2].evidence references unknown evidence id: E9`), duplicate or colliding `parts[].objects` mappings, invalid `buildInputs` paths, and `plan.contract` schema errors (including unknown check names, missing required-part dimensions, invalid `engineChecks` ids/ops/args and forbidden file selectors). It returns warnings for missing measured dimensions, unrecognised evidence source ids and contract caveats (for example `reconstruction.license` missing). Warnings do not block the build, but resolve them before export if possible: they are the difference between a traceable ledger and a list of opinions.

`action: "get"` returns the saved plan and revalidates it against the current reference manifest. If you manually edited `plan.json`, call `get` to see problems before building.
