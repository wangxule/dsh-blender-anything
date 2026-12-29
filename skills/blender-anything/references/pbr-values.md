# PBR values, palette sampling and QA lighting

Starting points for Principled BSDF values in `build.py`, the reference material palette sampler (`scripts/ba_palette.py`, `src/palette.js`), the optional clay/wire QA shading passes and optional local-HDRI lookdev. Use this with `references/build-guide.md` and `references/review-checklist.md`.

> **These are starting points, not measurements.** A table value or a palette sample is an `estimated` observation at best; write `confidence: "estimated"` in the plan and compare the rendered result against the references. Never label a table or palette colour `measured`.

## Linear vs sRGB (the rule that matters)

Blender Principled BSDF **Base Color**, **Emission Color**, `material.diffuse_color` and the `baseColor`/`viewportColor` fields of the inspect report are scene-linear RGB (0-1). An 8-bit image, a colour-picker hex, and the `hex` / `medianRgb` of a palette report are sRGB. Copying `#808080` straight into `default_value` gives 0.5 instead of about 0.216 and renders washed out; convert with the standard sRGB transfer function first:

```python
def srgb_to_linear(channel):          # channel is 0-1 (8-bit value / 255)
    if channel <= 0.04045:
        return channel / 12.92
    return ((channel + 0.055) / 1.055) ** 2.4
```

Useful landmarks: sRGB 32 -> 0.014, 50 -> 0.032, 80 -> 0.080, 120 -> 0.188, 128 -> 0.216, 180 -> 0.456, 230 -> 0.791, 255 -> 1.0. The palette report already gives both forms: use `linear` or `baseColor` for the socket, and `hex`/`medianRgb` only for humans. The build template has `srgb_to_linear()` and `hex_to_linear()` helpers you can copy. Gamma is not exposure: do not compensate for a dark reference by raising the base colour above 1 or by writing emission on a lamp housing. For a quick conversion table:

| sRGB 8-bit | 0 | 10 | 32 | 50 | 80 | 128 | 180 | 230 | 255 |
|---|---|---|---|---|---|---|---|---|---|
| Linear | 0.000 | 0.003 | 0.014 | 0.032 | 0.080 | 0.216 | 0.456 | 0.791 | 1.000 |

## Metals (`Metallic = 1.0`)

For bare metal, all reflection is tinted by Base Color and there is no diffuse term. Set Metallic to 1.0, not 0.5. Painted, lacquered or anodised metal is a dielectric: use the paint colour and Metallic 0.0. Linear values below are measured base colours from the Unreal Engine PBR documentation; the sRGB hex is the display equivalent for the same colour; roughness ranges follow the EL4CTEO PBR table.

| Metal | Linear RGB (Base Color) | sRGB hex (display only) | Typical roughness |
|---|---|---|---|
| Silver | 0.972, 0.960, 0.915 | #FCFAF5 | 0.10-0.30 |
| Aluminium | 0.913, 0.921, 0.925 | #F5F6F6 | 0.20-0.50 |
| Gold | 1.000, 0.766, 0.336 | #FFE39D | 0.10-0.35 |
| Copper | 0.955, 0.637, 0.538 | #FAD1C2 | 0.20-0.45 |
| Brass | 0.910, 0.778, 0.423 | #F5E4AE | 0.20-0.40 |
| Iron / steel | 0.560, 0.570, 0.580 | #C5C7C8 | 0.30-0.60 |
| Chromium | 0.550, 0.556, 0.554 | #C4C5C4 | 0.02-0.15 |
| Titanium | 0.542, 0.497, 0.449 | #C2BBB3 | 0.30-0.50 |
| Nickel | 0.660, 0.609, 0.526 | #D4CDC0 | 0.20-0.40 |
| Platinum | 0.672, 0.637, 0.585 | #D6D1C9 | 0.15-0.35 |

Bare metal reads poorly in the flat Workbench preview (it has no environment to reflect); use `lookdev: true` or the local-HDRI lookdev to judge it, and remember that a lookdev image is a look check, not evidence.

## Dielectrics (`Metallic = 0.0`, IOR 1.5 unless noted)

These are plausible authoring values, not a claim about the specific object in the references. Start here, then override with a palette sample or the reference photograph. They blend the EL4CTEO sRGB/roughness guidance with luminance anchors from Unreal Engine's measured non-metal linear intensities: charcoal 0.02, fresh asphalt 0.02, worn asphalt 0.08, bare soil 0.13, green grass 0.21, desert sand 0.36, fresh concrete 0.51, ocean ice 0.56, fresh snow 0.81. Use those grayscale anchors as a sanity check rather than an exact conversion; a photo sample of the actual object wins.

| Material | sRGB hex (approx.) | Linear RGB | Roughness | Notes |
|---|---|---|---|---|
| Charcoal / black rubber | #323232 | 0.032, 0.032, 0.032 | 0.80-0.95 | metallic 0; dark matte |
| Black plastic | #262626 | 0.019, 0.019, 0.019 | 0.30-0.60 | hard, slightly glossy |
| White plastic | #E1E1E1 | 0.753, 0.753, 0.753 | 0.20-0.50 | avoid pure #FFFFFF |
| Concrete (fresh) | #8C8C8C | 0.262, 0.262, 0.262 | 0.80-0.95 | rough; Unreal intensity anchor 0.51 |
| Brick (red) | #96503C | 0.305, 0.080, 0.045 | 0.80-0.90 | darker mortar is usually separate |
| Oak, unfinished | #A07850 | 0.352, 0.188, 0.080 | 0.60-0.80 | varnished: 0.20 + Coat 0.5-1.0 |
| Cotton fabric | #E6E6E6 (tint to colour) | 0.791, 0.791, 0.791 | 0.80-1.00 | add Sheen 0.3-0.6; do not go above ~230 sRGB |
| Leather | #6E462D | 0.156, 0.061, 0.026 | 0.40-0.70 | darker with wear |
| Skin (light) | #E6B4A0 | 0.791, 0.456, 0.352 | 0.40-0.60 | subsurface 1.0, IOR 1.4; do not use for faces |
| Grass | #4B6E2D | 0.070, 0.156, 0.026 | 0.60-0.80 | saturated; Unreal intensity anchor 0.21 |
| Sand | #BEAA82 | 0.515, 0.402, 0.223 | 0.80-0.95 | warm; Unreal intensity anchor 0.36 |
| Fresh snow | #F0F0F0 | 0.871, 0.871, 0.871 | 0.60-0.80 | avoid clipping; Unreal intensity anchor 0.81 |
| Ceramic / porcelain | #EBEBEB | 0.831, 0.831, 0.831 | 0.05-0.20 | glazed, not metal |
| Car paint (base) | paint colour | paint colour linear | 0.30-0.50 | add Coat Weight 1.0, Coat Roughness 0.03 |
| Painted metal | paint colour | paint colour linear | 0.25-0.45 | Metallic 0; the paint is the dielectric |
| Painted / enamel green | #3C5A46 | 0.045, 0.102, 0.061 | 0.35-0.55 | example lamp-shade enamel |

Unreal Engine notes that measured non-metal base colour is the colour seen through a polarising filter (specular removed), so the brightest pixel of a glossy photo is not a good albedo sample. Use a flat, evenly lit patch when you sample.

## Transmission, coating and emission

| Case | Base Color (linear) | Transmission Weight | Roughness | IOR | Notes |
|---|---|---|---|---|---|
| Sheet / window glass | 1.0, 1.0, 1.0 | 1.0 | 0.00-0.05 | 1.50 | use Thin Wall (Blender 4.2+) or give the sheet thickness |
| Solid glass / lens | 1.0, 1.0, 1.0 | 1.0 | 0.00-0.05 | 1.45-1.52 | may need EEVEE refraction settings |
| Water | 1.0, 1.0, 1.0 | 1.0 | 0.00-0.05 | 1.33 | |
| Ice | 1.0, 1.0, 1.0 | 0.8-1.0 | 0.05-0.20 | 1.31 | |
| Acrylic / PMMA | 1.0, 1.0, 1.0 | 1.0 | 0.00-0.10 | 1.49 | |
| Car clearcoat | paint colour | 0.0 | base 0.30-0.50 | 1.5 | Coat Weight 1.0, Coat Roughness 0.03 |

Emission uses the same colour rule: **Emission Color** is linear RGB (the colour picker shows sRGB, the socket holds linear) and **Emission Strength** is a linear multiplier whose Blender 5.2/5.3 default is 0.0, so emission is off until you set it. Emission lights nothing by itself unless EEVEE's settings and a light object cooperate; add a real LIGHT if the part must illuminate the surroundings. The QA renders add no bloom, so a small emissive part looks like a flat bright patch.

| Use | Emission Color (sRGB) | Emission Strength | Notes |
|---|---|---|---|
| Warm lamp diffuser | #FFD9A0 | 0.5-2.0 | match the reference glow; keep emission on the diffuser only |
| Indicator LED | #FF3B20 or #36C0FF | 1.0-5.0 | small area; strength is a multiplier, not a colour |
| Screen glow | #A8C4FF | 1.0-2.0 | use plain colour blocks; never readable text |
| Neon tube | saturated colour | 2.0-8.0 | add a real light if it must light the scene |

## Reference material palette sampler

`scripts/ba_palette.py` (Pillow) samples the median sRGB colour of explicit normalized regions and/or finds dominant non-background swatches. It converts sRGB to scene-linear RGB, suggests a Principled Base Color and roughness starting point, and emits ready-to-paste `plan.evidence` entries. It is **evidence guidance**: it never reads or writes `plan.json` and never turns a sample into a hard parameter. `src/palette.js` (`paletteAction`) runs it for a project and writes `reviews/palette-NN.json`.

```text
python scripts/ba_palette.py --image references/closeups/image-01-detail-01.jpg \
  --regions '[{"x0":0.32,"y0":0.41,"x1":0.48,"y1":0.56,"label":"enamel"}]' \
  --max-swatches 5 --source-id image-01-detail-01 --out reviews/palette-01.json
```

* Regions are normalized 0-1 with the origin at the top-left: `x0,y0,x1,y1` with `x0 < x1`, `y0 < y1` (also accepted: `{name, x, y, w, h}` shorthand, where `name` becomes the region label, or `box: [x0,y0,x1,y1]`). The report echoes the integer `pixelBox`, the sampled pixel count and a `uniformity` block (`meanAbsDeviation`, `level`: `uniform` / `moderate` / `noisy`). A noisy region produces a warning - pick a flatter patch, or keep the evidence `estimated`.
* Automatic swatches use a near-uniform border as background (tolerance 24 by default), cluster the remaining pixels and report each cluster median with its foreground `share`. Non-uniform borders fall back to all pixels. Use `--no-auto` to skip them.
* Colour fields on each region and swatch: `medianRgb` (0-255), `hex`, `srgb` (0-1), `linear`, `baseColor` (`[r,g,b,1.0]`), `suggestedPrincipled` (`baseColor`, `roughness: 0.5`, `metallic: 0.0`), `roughnessGuidance` (`startingPoint: 0.5`, `plausibleRange: [0.35, 0.65]`, `confidence: "low"`). Top-level `roughnessGuidance` points to this reference for material-class ranges; a photo cannot measure roughness or metallic.
* `planEvidence` entries are `{id: "E-palette-N", source, observation, confidence: "estimated"}`. Rename placeholder ids if they collide, paste them into `plan.evidence` yourself, and cite them from `parts[].evidence`. The result reports `planModified: false`.
* Caveats that always apply: a swatch is lit appearance (exposure, white balance, shadow, gloss and compression change it), not albedo; alpha is ignored; the sRGB hex is not a Blender socket value - use `linear`/`baseColor`.

Use a sampled colour when the reference clearly shows a flat material area. Do not derive a "material identity" from a single swatch: pair the colour with the visible gloss, the object context and this table, then verify in a render.

## QA shading passes and the quality audit

`build` and `render` accept an opt-in QA shading mode: `qa_style: "clay"` or `"wire"` in the tool call (JS option `qaStyle`; Blender CLI `render --qa-style clay|wire`). Default renders are unchanged. A QA pass uses Workbench, ignores materials and scene lights, and is rejected when combined with `lookdev: true` or `lookdevHdri`.

* **clay** - neutral matte single-colour studio shading. Judge silhouette, proportions, bevels and forms without material distraction.
* **wire** - dark topology wireframe on a light background (temporary wireframe-modifier copies; originals are never modified). Judge edge flow, density and the evaluated triangulation; it is not for beauty.
* Output names are style-prefixed: `clay-iso.png`, `wire-front.png`, etc. `report.views[].name` is the prefixed name and carries `baseView` and `style`; top level has `report.qaStyle` and `report.qa`; the tool result has `qaStyle` and the same style-prefixed `renders`. `compare` accepts those names directly (`render: "clay-iso"`).
* A QA render call sets `latestBuild.renders` to the QA files for that iteration; normal `<view>.png` files are not overwritten and stay on disk. Run a normal render to restore the default view names in `latestBuild.renders`.
* `stats.qualityAudit` is a separate, advisory summary: `{ok, warnings, checks:[{id, ok, detail}], thresholds, note}`. Check ids: `empty-scene`, `no-mesh`, `no-materials`, `triangles-high` (> 2,000,000 evaluated triangles), `triangles-zero`, `bounds-zero-size`, `bounds-scale` (longest extent outside 1 mm - 1000 m), `unlinked-objects`. `ok: false` only means warnings were added to `warnings`; it never blocks a build, never changes geometry and never produces a score. Floating or intersecting parts are deliberately not guessed - judge them from renders and `planReconciliation`.

## Optional local-HDRI lookdev

`lookdev: true` normally uses the neutral studio world. For image-based lighting pass a **local** equirectangular image as `lookdevHdri` (project-relative or absolute path; CLI `--lookdev-hdri PATH`, which implies `--lookdev`). Supported files: `.hdr`, `.exr`, `.jpg`, `.jpeg`, `.png`, `.webp`, `.tif`, `.tiff`. The path is validated (missing file or extension fails clearly) and is never downloaded or resolved from the network.

The HDRI replaces only the temporary lookdev world with an environment texture (strength 1.0). The three area lights and ground plane stay for consistent fill and contact shadows, EEVEE + AgX is unchanged, and nothing is saved into `scene.blend`. The loaded image, world, lights, floor and camera are removed after the render.

Report fields: `lighting.lookdev.hdri = {path, strength, used, source: "local-file", width, height}` (a failed decode falls back to the neutral world with `used: false`, `error` and a warning); top-level `report.lookdevHdri` and `result.lookdevHdri` echo the path (null for normal or neutral lookdev). `lookdev` remains true.

Poly Haven (https://polyhaven.com/, CC0) is the suggested source: download an HDRI manually, place it in the project (for example `references/hdri/`) if the project should stay self-contained, and keep the file out of commits when large. Record where it came from. An HDRI lookdev render is a look check, not evidence of the reference lighting: do not compare its pixels against the reference as if it were a matched camera and lighting setup.

## Sources

* Unreal Engine - Physically Based Materials: https://dev.epicgames.com/documentation/en-us/unreal-engine/physically-based-materials-in-unreal-engine (measured metal base colours and non-metal intensities, metallic/roughness semantics).
* EL4CTEO/blender-skills - `blender-pbr-materials/references/pbr-values.md`: https://github.com/EL4CTEO/blender-skills (MIT; dielectric sRGB/roughness starting points and texture sanity checks).
* Blender Manual - Principled BSDF: https://docs.blender.org/manual/en/latest/render/shader_nodes/shader/principled.html (input semantics and ranges; defaults read from Blender 5.2.1 and re-checked on Blender 5.3.1: Base Color 0.8, Metallic 0, Roughness 0.5, IOR 1.5, Transmission Weight 0, Emission Strength 0, Coat Weight 0, Coat Roughness 0.03).
* Blender Manual - Color Management: https://docs.blender.org/manual/en/latest/render/color_management.html and W3C CSS Color 4 (sRGB transfer function): https://www.w3.org/TR/css-color-4/#color-conversion-code
* Khronos glTF 2.0 metallic-roughness material: https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html
* Poly Haven license (CC0): https://polyhaven.com/license
