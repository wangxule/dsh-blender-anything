# Plan and evidence guide

The plan is a small JSON document written by `blender_anything_plan` `{action: "save", plan}` and stored as `plan.json` with a readable `plan.md`. It answers three questions before geometry: *what do I know*, *how do I know the size*, and *what am I about to build*.

## Fields

| Field | Required | Meaning |
| --- | --- | --- |
| `title` | yes | Short project name. |
| `summary` | yes | What will be built and the main uncertainty. |
| `scale` | yes | `{status: "known" | "estimated" | "unknown", basis: string, unit?: "m"}`. `basis` says which object or supplied dimension sets the scale. |
| `evidence` | yes, at least one | `[{id, source, observation, confidence}]`. IDs are unique and must be referenced by parts. `source` should be a reference id, frame id, detail crop id, or relative path from `references/reference.json`. |
| `parts` | yes, at least one | `[{id, name, confidence, evidence: [ids], dimensions_m?, position_m?, rotation_deg?, notes?, ...}]`. Dimensions are `[x, y, z]` metres; positions are metres; rotations are degrees around X, Y, Z. |
| `camera` | no | Reference camera for the perspective `refcam` view: `{position_m: [x,y,z], look_at_m: [x,y,z], focal_length_mm, sensor_width_mm?, confidence, source, notes?}`. `source` and `confidence` are required. |
| `reconstruction` | no | Provenance for an external reconstruction/camera-solve input: `{kind: "mesh"|"point-cloud"|"depth"|"camera-solve"|"other", source, confidence, license?, method?, files?, notes?}`. `source` and `confidence` are required; `files` are project-relative. |
| `assumptions` | no | Array of strings for things you assumed deliberately. |

Extra fields are preserved. One useful extra is `material` or `notes` on a part, or a short `design` object. Keep the required fields honest rather than polishing extra ones.

## Confidence rules

| Label | When it is justified |
| --- | --- |
| `measured` | You read a supplied known dimension, counted a repeated module from a stated size (for example, six 600 mm tiles), or triangulated between two trustworthy views. State the calculation in `observation`. |
| `estimated` | You inferred it from proportions, perspective, a typical object size (an A4 sheet is 210 × 297 mm; a typical door is about 2.0–2.1 m high), or a roughly readable ruler. Say which. |
| `guessed` | The reference never shows it, or it is covered/ambiguous. Backs, interiors and hidden joints live here. |

If the scale is unknown, keep `scale.status: "unknown"` and say the dimensions are relative; do not quietly multiply by a guessed person height. A model with honest relative size is more useful than false millimetres.

## Measuring from references

- Prefer more than one high-resolution still. Use the detail crops (`image-01-detail-01` …) for small features; do not read a feature from a contact-sheet thumbnail if a full-resolution crop exists.
- State whether a dimension is a *width* (X), *depth* (Y) or *height* (Z). `dimensions_m` is bounding size, not a radius. For a cylinder `[diameter, diameter, height]` is clearer than a radius; record the convention in `notes` when ambiguous.
- Count repeated elements (slats, buttons, tiles, legs) explicitly in `observation`. Counts are high-value, low-ambiguity evidence.
- With a video, say which frame id and time you used. Moving around an object gives depth; a single orbit can reveal whether a part is flat or curved.
- Do not copy pixels as measurements. If you cannot defend a number, mark it `estimated` or `guessed`.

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

`action: "save"` rejects structural errors with a message naming the path (for example `plan.parts[2].evidence references unknown evidence id: E9`). It returns warnings for missing measured dimensions and unrecognised evidence source ids. Warnings do not block the build, but resolve them before export if possible: they are the difference between a traceable ledger and a list of opinions.

`action: "get"` returns the saved plan and revalidates it against the current reference manifest. If you manually edited `plan.json`, call `get` to see problems before building.
