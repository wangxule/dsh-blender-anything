# Optional external Sculta backend

Sculta (https://github.com/wrong-nebula/sculta) is a separate, user-installed polyhedral/B-Rep modeling CLI with strict Booleans, watertightness checks and fast studio previews. `dsh-blender-anything` can call a local Sculta CLI as an optional external backend for dimensioned hard-surface parts. It is **not** bundled, installed, downloaded or required by the plugin, and it is **not** part of the default workflow.

**License boundary.** Sculta is GPL-3.0-or-later. The plugin talks to a separately installed executable only (argv, no shell, no linking); no Sculta source, library, WASM or skill text is copied into this MIT repository. Do not add Sculta code to this project or vendor its CLI. If you are unsure whether GPL is acceptable for your use, do not enable this backend.

## When to use it

Use Sculta when the job is a mechanical/hard-surface part with exact dimensions and strict manifold Booleans: a flange, bracket, plate with holes, enclosure, spacer, extrusion profile, etc. Its strict mode rejects open or non-manifold results (exit 3) and its GLB/PNG/SVG outputs give you a geometry plus preview check that is independent of your Blender `build.py`.

Do **not** use it for organic shapes, sculpting, UV/texture authoring, lighting, cameras, animation, cloth or anything that needs Blender's scene features. Sculta's GLB is an independent artifact: it is never merged into `scene.blend`, `deliverables/`, the six-check acceptance gate or the timeline's build/review chain. Continue the normal Blender path for the deliverable unless the user explicitly wants the Sculta output.

## Enable it (user installed the CLI separately)

1. Install Sculta yourself from its upstream project (native binary or the `.mjs` CLI path). The plugin never downloads or installs it.
2. Set `scultaPath` in the plugin config to the CLI file, or set `SCULTA_PATH` in the environment. With neither set, the plugin looks for `sculta` / `sculta.exe` on `PATH`.
3. `BA_SCULTA_DISABLE=1` forces the optional backend off even when a path is configured.
4. `.mjs`/`.cjs`/`.js` files are launched with the current Node executable. Native executables are run directly. `.cmd`/`.bat`/`.ps1` shims are rejected because the action never uses a shell — point at `sculta.exe` or `bin/sculta.mjs` (for npm: `node_modules/sculta-3d/bin/sculta.mjs`). On Windows npm's extensionless shim is not treated as a native executable.

Run `blender_anything_run` `{action: "doctor"}` once. It adds a **non-required** `sculta` check and top-level `sculta: {available, path?, version?, reason?, skipped?}`. A missing or broken optional CLI never changes `doctor.ok`, the required checks or the default workflow. An unavailable, non-skipped path (from config, `SCULTA_PATH` or PATH) adds a warning.

## Run a script

Put the Sculta script in the project, for example `<project>/sculta/main.sculta`, and call:

```json
{
  "action": "sculta",
  "project_dir": "/path/to/project",
  "script": "sculta/main.sculta",
  "out": ["glb", "png", "svg"],
  "timeout_ms": 120000
}
```

- `script` is required and must be a `.sculta` file inside `project_dir` (use a project-relative path; an absolute path inside the project is also accepted).
- `out` is an optional subset of `glb`, `png`, `svg`; the default is all three. It must include `glb` and cannot be empty or contain duplicates. `glb` is always required because success is defined by a real GLB readback.
- `timeout_ms` is 1000–3600000; default `scultaTimeoutSeconds` (120 s).
- The action always runs `sculta eval --strict --critique --scene` (plus `--out model.glb` / `--render preview.png` / `--draw blueprint.svg` for requested formats). There is no `--no-strict` escape hatch in this action.
- The plugin uses Sculta's default quad studio preview at 512 px for the PNG. It is a shape/QA preview, not a matched reference camera.
- `out` is the output format list for this action only. STEP/3MF/STL/OBJ are deliberately not exposed in v1; use Sculta directly if you need them.

Example script:

```text
units("mm")
plate = box(64, 32, 6) | cut(cyl(6, 20)) | bevel(vertical, 1.5) | mat("aluminum", color=(0.62, 0.68, 0.72), metallic=0.6, roughness=0.35)
```

## Outputs and contract

Every run gets its own directory:

```text
<project>/sculta/runs/<runId>/
  script.sculta       byte snapshot of the source script + scriptSha256
  sculta.log          full command header, stdout and stderr
  summary.json        outcome, paths, exit code, readback summary
  model.glb           (if glb requested)
  preview.png         (if png requested)
  blueprint.svg       (if svg requested)
```

The tool result carries `ok`, `action: "sculta"`, `runId`, `script`, `scriptSha256`, `scriptSnapshot`, `runDir`, `logPath`, `summaryPath`, `outputs` (absolute paths), `outputsRelative`, `glbReadback`, `sculta {path, version, durationMs}`, `durationMs` and `warnings`.

**Success requires all of:** exit code 0; `readGlbReadback` reports `ok:true` and `triangleCount > 0`; every requested output file exists and is non-empty. Only then are staged files published and `project.latestSculta` replaced. A failed run leaves `script.sculta`, `sculta.log` and `summary.json` but **no** `model.glb`, `preview.png` or `blueprint.svg`, and does not overwrite the previous successful `latestSculta`.

Failure codes and meaning:

| code | Meaning |
| --- | --- |
| `SCULTA_UNAVAILABLE` | No usable CLI (not installed, disabled, bad explicit path, or unsupported `.cmd` shim). No files written. |
| `SCULTA_STRICT_FAILED` | Sculta exit 3: strict invariant failure (for example `SCULTA_BOOLEAN_APPROXIMATE`). Read the error/log, fix the script, never bypass strict mode. |
| `SCULTA_FAILED` | Other non-zero exit, spawn error or cancellation. |
| `SCULTA_TIMEOUT` | Timed out after `timeout_ms`/`scultaTimeoutSeconds`. |
| `SCULTA_READBACK_FAILED` | Exit 0 but no usable GLB or zero triangles; no outputs published. |
| `SCULTA_OUTPUT_MISSING` | Exit 0 but a requested output file is missing/empty; no outputs published. |

The `sculta` timeline event records success or failure (`ok:true|false`), with compact data (`scultaVersion`, formats, script SHA-256, triangle/mesh/material counts). Read the state back with `blender_anything_review` `{action: "status"}`: `state.sculta` is `project.latestSculta` or null. The six acceptance checks do not include Sculta and are unaffected.

## Reviewing the result

Read `preview.png` and `blueprint.svg` with `read_image` (or open the SVG via the host). Check `glbReadback.triangleCount > 0` and inspect the model in a viewer if needed. You can put `preview.png` as the `render` path in `review action=compare` to view it beside a reference, but the quad preview is not a matched camera and the comparison stays bbox-normalized shape diagnostics only. To hand off the Sculta geometry, state its path and that it is an independent external artifact; do not call it the project's exported `deliverables/<slug>.glb`.

A minimal strict-failure example is a near-coplanar shifted Boolean: a box add where the added box intersects another face by only a tiny amount with a tiny rotation. Sculta refuses it with `SCULTA_BOOLEAN_APPROXIMATE` and exit 3. Read the log and change the design/parameters instead of using `--no-strict`.

## Interaction with the rest of the workflow

- The plan is still the source of intent: put dimensions and evidence in `plan.json` as usual and note in the plan that a Sculta script was used. The action does not change `plan.json`, `build.py`, `scene.blend`, renders, deliverables or acceptance.
- The build lock applies to Blender builds only. Sculta runs use unique run directories; avoid running two Sculta actions against the same project at the same time if you need a predictable `latestSculta`.
- Suggested loop for a hard-surface part: write the plan → write `sculta/main.sculta` → `run action=sculta` → inspect preview/blueprint and readback → if needed fix and rerun (each run is kept) → use the GLB where the task needs it, or return to Blender for the normal deliverable flow. 
