# Case study: building Shuyou Taishan with dsh-blender-anything

**Project:** [数游泰山 · Shuyou Taishan](https://github.com/wangxule/shuyou-taishan) — a bilingual, interactive 3D guide to Mount Tai's panorama and the 26-stop Hongmen pilgrimage route. Live: <https://wangxule.github.io/shuyou-taishan/>.

**Why this is a plugin case study.** The app was built in one day with dsh-blender-anything 0.1.0 handling reference ingest, planning, headless build, review and export. Two large, non-trivial scenes (a real-DEM terrain diorama and a 26-landmark route diorama) exposed four concrete gaps. Those fixes became dsh-blender-anything **0.2.0**.

## What was built

| Model | What it contains | Evidence |
| --- | --- | --- |
| `taishan-panorama.glb` | 300×300 vertex DEM terrain (178,802 triangles), 1536² Esri World Imagery texture, cut-block strata skirt, two-tier stone plinth, three gold rules, a spline route line and 26 hotspots. 184,882 triangles, 17 mesh nodes, 7 materials, 2 embedded textures; 6.2 MB. | 5 ingested references, 11 evidence items, 11 plan parts, 7 build iterations, 6 review pairs, exported GLB |
| `hongmen-route.glb` | A 26-station mountain diorama: 26 distinct landmark models (archways, temples, pavilions, bridges, inscriptions, pines, the Nantianmen gate, Bixia Temple, Yuhuangding), a continuous stone stairway, pine forest, cloud bands, gold inscriptions and a black lacquer title plinth. 181,449 triangles, 192,277 vertices, 33 objects, 33 materials; 26 stop camera poses. | 19 ingested references, 22 evidence items, 32 plan parts, EEVEE previews, camera verification, exported GLB |

Both models use the plugin's real workflow artifacts, kept in the app repository:

- `models/projects/taishan-panorama/{project.json, plan.json, plan.md, build.py, references/, renders/, reviews/, deliverables/}`
- `models/projects/hongmen-route/{project.json, plan.json, plan.md, build.py, references/, renders/, reviews/, deliverables/}`

The app then consumes the exported GLB plus a layout file written by each `build.py` (hotspots, camera presets, per-stop camera and anchor positions). The layout is not a plugin output feature; it is an ordinary build-script sidecar that the app reads.

## Working facts worth keeping

- **Real DEM, honest limits.** The terrain is sourced from Terrain Tiles (Mapzen/Tilezen, SRTM) at z12 and the satellite texture from Esri World Imagery at z13. The 30 m-class DEM peaks at 1521 m while the published summit is 1532.7 m; the model does not stretch the summit to match the number. The difference is documented in `data/model-panorama.json` and `docs/SOURCES.md` of the app.
- **Long build works.** 184,882 triangles and a 6.2 MB GLB with two embedded textures built headlessly in a few seconds after ~7 iterations. A 181,449-triangle route build with 33 materials took ~4 s.
- **Large scene readability needs camera work.** The route modeler wrote a separate camera-search script, sampled the scene and rendered a 26-stop camera contact sheet because auto-framing a single wide view is not enough for a 26-stop narrative. The app reads those poses; the plugin itself still does its default auto-framed QA views.
- **The preview engine mattered.** The first Workbench builds made the satellite texture and PBR materials invisible. EEVEE previews revealed the real look (and the review compare sheet could finally be judged against the reference photos).
- **A small number bug stopped a large build.** The first terrain render report contained `-0.0` in `views[].camera.rotationEuler`, which DSH's lossless-JSON tool result validation rejected. Normalising the rounded numbers fixed the loop.

## Feedback → dsh-blender-anything 0.2.0

| Field friction | Change shipped in 0.2.0 |
| --- | --- |
| Workbench-only previews hid textures, scene lights and world | `renderEngine` config (`workbench` default / `eevee`) and `blender_anything_run.engine`. EEVEE uses the scene's materials, images, world and lights; adds a temporary world + key/fill/rim suns when absent; removes them after rendering. AgX + Medium High Contrast, 32 samples. |
| A 359 s reference video needed more than the configured 12 frames | `blender_anything_ingest.max_video_frames` (1–60) overrides `maxVideoFrames` per call. |
| `-0.0` broke lossless-JSON output | Rounded report numbers are normalised (`_round_list`), with a regression assertion. |
| Validation and docs needed to reflect the new surfaces | JS 22 tests / Python 35 tests (14 real-Blender), package validate 128 checks, E2E 88.7 s; README, skill and tool references updated. |

## Reproduce

```sh
# in the Shuyou Taishan repository
cd models/projects/taishan-panorama      # or hongmen-route
# use the plugin tools from a DSH session:
#   blender_anything_ingest, blender_anything_plan, blender_anything_run {action:'build', engine:'eevee'}, blender_anything_review, blender_anything_run {action:'export'}
# or run the plugin's own CLI test harness as in tests/e2e/run-e2e.mjs
```

Note on this session: the live DSH session's tool schema was loaded before 0.2.0 was added, so `blender_anything_run` in that session did not forward `engine: 'eevee'`. The EEVEE images in the project were rendered with the same plugin's `scripts/ba_blender.py --engine eevee`; the full EEVEE tool route is covered by the 0.2.0 e2e run. See `docs/verification.md` for the exact evidence.

## Licences and boundaries

The app's code, original text and procedural models are MIT. Third-party photos, videos, the guide map and Esri imagery remain with their holders and are used for non-commercial demonstration only. Model geometry is an artistic reconstruction from public evidence, not a survey-grade copy. See the app's `docs/CREDITS.md` and `docs/SOURCES.md`.
