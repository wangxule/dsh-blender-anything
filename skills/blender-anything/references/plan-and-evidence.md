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
