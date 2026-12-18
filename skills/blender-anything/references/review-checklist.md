# Review checklist

Use this after every build, not only at the end. The goal is to correct the most visible error first and keep an honest record of what changed.

## 1. Look at the renders

- `renders/iter-NN/` contains the views you asked for (default `front`, `right`, `back`, `iso`). Use `read_image` on each you need. Start with `iso` for overall form, then front/right for proportions.
- The previews are orthographic and auto-framed: Workbench by default, or EEVEE with `engine: "eevee"`. They are not the reference camera and not a beauty render. Compare structure, proportions, count and colour — not camera perspective.
- After the QA form is right, you can request a beauty check with `lookdev: true` on `render`: three temporary area lights, neutral world/floor, EEVEE + AgX. It is a look preview for surface/material reads, never evidence for geometry; scene lights/world are bypassed only for that render.
- Check obvious defects first: missing objects, extra objects, floating parts, wrong ground contact, inverted orientation, wrong material colour, clipping.
- Read `build.stats.qualityAudit` warnings (empty scene/mesh, no materials, >2M triangles, zero triangles, invalid bounds, unlinked objects). They are advisory, never a score; fix real issues instead of chasing the check count.
- Optional QA passes: `qa_style: "clay"` isolates form/silhouette, `qa_style: "wire"` shows topology. They write `clay-iso`/`wire-iso` names, do not overwrite normal views and cannot combine with lookdev. Use them before judging materials.
- Optional local-HDRI lookdev (`lookdev_hdri`) is a look check only, never geometry/reference evidence. For PBR starting values and sRGB→linear conversion see `pbr-values.md`.
- `review action="palette"` samples reference colours and returns `planEvidence` suggestions. It never writes `plan.json`; paste only what the image supports as `estimated` evidence.

## 2. Make a comparison sheet

Call `blender_anything_review` `{action: "compare", project_dir, pairs}`. Each pair is:

```json
{ "reference": "image-01", "render": "iso", "label": "three-quarter overview" }
```

Good pair choices:
- overall silhouette: best-matching reference view ↔ `iso` or `front`;
- height/width proportion: an image showing the full object from the front ↔ `front`;
- a distinctive side or detail: a detail-crop id (`image-01-detail-01`) ↔ the view where it is visible;
- a video frame that shows depth from another angle (`video-01-frame-05`) ↔ `right`, `back` or `iso_back`;
- if `plan.camera` is present (an explicit estimate), `render: "refcam"` gives a perspective view from it — useful for framing, never proof of same-camera accuracy.

A sheet accepts at most six pairs. More than one call is fine. Inspect `sheetPath` with `read_image`. Also open the individual renders if the sheet is too small.

The tool's report numbers (mean luminance, contrast, edge density and colour means) only describe pixels. Lighting and background alter them; never quote them as model accuracy.

When `compare` returns `silhouette.available: true`, open its overlay(s) `reviews/compare-NN-silhouette-NN.png`: **grey = overlap, green = reference only (missing), pink = render only (extra)**. Masks are cropped to their bounding box and uniformly scaled to one 256×256 canvas (bbox-normalized), so they are useful for outline/proportion differences, not for camera alignment or a pass/fail score. When a light object sits on a light backdrop, the mask may come from the border-seeded GrabCut fallback (`maskSource: grabcut-border-seeded`); verify its overlay edge before relying on it. Use a near-uniform background reference when you need a trustworthy mask; if `available: false`, don't interpret it. Fix the largest green or pink region first, then rebuild and compare again.

### Extra evidence and independent review

- **Explicit masks:** add `referenceMask`/`renderMask` paths to a pair when the automatic border/GrabCut mask is unreliable. One mask overrides that side only (`maskSource: "mixed"`); both give `"explicit-mask"`. Masks are still bbox-normalized shape diagnostics, not same-camera accuracy.
- **Independent critic:** after a compare, call `review action="critic_prepare"` with pairs. Give the resulting `reviews/critic-NN/` folder to a fresh reviewer/model — it contains only byte-copied reference/render images, rubric and manifest hashes (no plan, ledger, labels or iteration). Record its structured P0–P3 verdict (with packet-local evidence files) via `review action="critic_record"`. It is a visual-review record, not a gate or score.
- **Relative-only grader:** `review action="grade"` computes SSIM by default (LPIPS/CLIP only when requested and installed, otherwise soft-skipped) and records same-pair cross-iteration history. Compare deltas only for the same pair; treat them as weak relative diagnostics, never fidelity, accuracy or a pass line.

### Mesh QA checklist

- Check `build.stats.meshAudit` after every build (also summarized as “Mesh QA clean” vs a warning count). `ok` means no topology/material/normal warnings and no missing image textures; `topologyOk` ignores missing images.
- Fix any non-manifold edges, degenerate faces, loose vertices, non-finite coordinates, negative scale, missing/empty material slots or negative volume (closed mesh normals inward) before spending rounds on appearance. `meshAudit.objects` names the object and counts.
- Boundary edges are expected on open shade shells/planes and do not fail the audit. Do not close a shade just to silence the count.
- `status.state.planReconciliation` is a weak sanity check, not a validator: `partial` is common (some parts lack dimensions/positions); `check` means the complete declared envelope differs from build bounds by more than 0.67–1.5× per axis. Use it to notice a wrong scale or missing part, not as proof.

## 3. Triage the differences

| Priority | Meaning | What to fix |
| --- | --- | --- |
| P0 | Blocking / wrong object | Missing significant volume, wrong part count, object floating or intersecting badly, wrong overall proportions that change the object's identity. |
| P1 | Major shape/pose | Wrong placement, orientation or connection of a major part; main silhouette or a feature that dominates the read. |
| P2 | Readable surface/detail | Clearly wrong colour/material, missing visible detail (vent, seam, handle, legs). |
| P3 | Polish | Small bevels, subtle roughness, surface micro-detail, lighting. |

After each compare, record what you saw with `blender_anything_review` `{action: "ledger", project_dir, iteration, defects: [...], summary}`. Every defect needs `priority` (P0–P3), `observation`, and `evidence` (the compare sheet path or a specific view). Use `status` to read back `state.iterationLedger` and its stop advice. Defect records replace the entry for the same iteration; you may call ledger again after re-review. This ledger is a structured record, never a numeric score.

Choose the one or two highest-priority changes, modify `build.py` (not the `.blend`), run `action: "build"` again, and re-compare. Each successful build increments the iteration (`iter-01`, `iter-02`, …); earlier renders and review sheets are kept. Then record the next ledger entry (with the fixed/accepted statuses as appropriate).

## 4. Stop criteria

Stop when:
- the main volumes and their relative sizes read correctly from the comparable views;
- the important counts (legs, slats, handles, buttons) are right;
- no object is obviously floating, intersecting wrongly, hidden or unaccounted for;
- the main colours/materials are plausible and visible details are present or explicitly guessed;
- the final comparison sheet has been viewed and saved;
- `REPORT.md` / `manifest.json` are written and you know which items are estimated or guessed;
- `status.acceptance.ok` is true (workflow evidence complete: plan valid, build matches script, Mesh QA clean, review after build, export after review, GLB readback) — this is not a visual score;
- the latest ledger has no open P0/P1, or the stop advice says `no-p0-p1-progress` (two recorded rounds without reducing open P0/P1) — stop and change approach rather than polishing blindly.

If you cannot verify a part, list it as a guess instead of adding ungrounded detail. If the method is a poor fit (water, foliage, transparent objects, fine cloth, people), say so early and do not oversell the result.

## 5. Record the result

The final reply should state: project location, deliverable paths, scale basis, main dimensions and confidence, number of iterations and what was compared, and the honest limits. Do not say the model is accurate beyond the evidence you actually gathered.
