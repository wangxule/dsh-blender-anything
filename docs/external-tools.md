# External reconstruction and camera-solve inputs

`dsh-blender-anything` does not run SfM, depth estimation, generative reconstruction or camera solving itself, and it has no network client. Those tools may be used **outside** this plugin as an optional coarse reference or a camera estimate. Any result you bring in must keep its provenance.

## Recording provenance in the plan

Use the optional top-level `reconstruction` block in `plan.json` whenever an external derived asset (mesh, point cloud, depth maps, camera solve) influenced the model:

```json
"reconstruction": {
  "kind": "mesh",
  "source": "TRELLIS image-to-3D (single hero view), run offline 2026-12-18",
  "method": "generative reconstruction",
  "license": "MIT",
  "confidence": "guessed",
  "files": ["references/external/coarse.glb"],
  "notes": "Used only as a coarse silhouette guide; the build.py geometry is hand-written and does not import this mesh."
}
```

- `kind` is one of `mesh`, `point-cloud`, `depth`, `camera-solve`, `other`.
- `source` and `confidence` are required. Name the actual tool/dataset/run and label the result `measured`, `estimated` or `guessed`; an unverified reconstruction is not a measurement.
- `license` is optional but validated as a non-empty string; `validatePlan` warns when it is missing. Record the license you relied on and verify it at the upstream source — the table below is a pointer, not legal advice.
- `files` are project-relative paths (no absolute paths or `..`). Put external artifacts under `references/external/` so the project stays self-contained and copyable.
- `notes` should state exactly what the external input affected (scale, silhouette, part layout, camera) and what stayed hand-authored.

If a camera solve is the source of `plan.camera`, set `camera.source` to the solver/run and keep its confidence honest (`measured` only for a verified calibration/solve; otherwise `estimated`). `refcam` is still only a framing aid and is not calibrated automatically. Record the same run in `reconstruction` with `kind: "camera-solve"` when that solve also informs geometry or scale.

## How to bring an external asset into the project

1. Run the external tool outside this plugin. Keep its license and output files.
2. Copy only the files the project needs into `<project>/references/external/`; record `files` in `plan.reconstruction`.
3. If geometry is built from a derived mesh, either import it explicitly in `build.py` (for example with Blender's glTF/OBJ importer, with the import visible in the reproducible script) or use it as an observational guide while writing hand-authored geometry. Either way, say which in `notes` and keep the confidence label aligned.
4. Do not treat a generated or depth-derived mesh as measured truth. Mesh QA, acceptance checks and silhouette diagnostics remain workflow evidence; they do not validate reconstruction accuracy.
5. Do not add third-party source code to this repository unless its license permits it; GPL tools are linked/documented only and never copied.

## Tools referenced in the roadmap

| Tool | Kind | License note (verify upstream) | How it can be used |
| --- | --- | --- | --- |
| COLMAP | SfM / camera solve | check upstream | external camera pose or sparse point cloud; record as camera-solve/point-cloud |
| VGGT | multi-view reconstruction | check upstream | external geometry or camera estimate |
| Depth Anything 3 | monocular depth | Apache-2.0 (as recorded in the roadmap) | depth hint for relief, never as measured scale |
| TRELLIS | image-to-3D | MIT (as recorded) | coarse mesh/silhouette starting point |
| Hunyuan3D-2 | image-to-3D | check upstream | coarse mesh starting point |
| fSpy | camera matching (GUI) | GPL-3.0 — link only | manual camera estimate for `plan.camera` |
| GeoCalib | camera calibration | Apache-2.0 (as recorded) | external calibration estimate |
| Khronos glTF-Validator | glTF validation | Apache-2.0 | optional external check of exported GLB (not bundled); helper: `node scripts/optional-gltf-validator.mjs <file.glb>` soft-skips when `gltf-validator` is not installed |

## Optional glTF validator helper

`node scripts/optional-gltf-validator.mjs <file.glb>` (also `npm run optional:gltf -- <file.glb>`) is an optional convenience wrapper around Khronos `gltf-validator`. It is not a dependency and not part of acceptance; when `gltf-validator` is not installed it prints `{available:false, skipped:true}` and exits 0. To use it: `npm install --no-save gltf-validator` then rerun. The built-in dependency-free `glbReadback` structural check in every export is unaffected.

The plugin never downloads or installs these tools. It does not invoke them by default; the only optional external executable adapter is `action=sculta`, which only runs a user-installed Sculta CLI when explicitly called (or probed with `--version` by `doctor`). Their inclusion here is a workflow boundary and attribution note; current licenses and versions must be checked at the upstream repositories before use. See the roadmap table in `docs/development-plan.md` for the sources recorded at planning time.
