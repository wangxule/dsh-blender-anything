# Build guide (Blender 5.2–5.3)

`build.py` runs inside `blender -b` through `scripts/ba_blender.py build`. It starts from an empty factory scene and receives: `BA_PROJECT_DIR`, `BA_SCENE_PATH`, `BA_ITERATION`. The runner imports the script with `runpy`, then saves the scene to the path from `--scene` (normally `<project_dir>/scene.blend`). You do not need to save the file yourself.

## Vendored precision runtime (build-only)

`scripts/ba_blender.py` boots the vendored `dsh_blender_runtime` before running your script. That makes the precision runtime available inside `build.py`; it is optional, and plain `bpy`/`bmesh` remains the right choice for simple hard-surface parts. Use the runtime for sections, lofts, revolves, sweeps, patches, surface validity and the assembly helpers:

```python
from ba_precision import api

shapegen = api("geometry.shapegen")
revolved = shapegen("revolve", {
    "name": "Shade",
    "profile": [[40, 0], [40, 6], [54, 18], [54, 36], [42, 52]],  # [r_mm, z_mm]
    "segments": 64,
})
if not revolved.get("ok"):
    raise RuntimeError(revolved)

surface = api("geometry.surface")
lofted = surface("loft", {
    "name": "Cowl", "closed": False, "degree": 2, "continuity": "G1",
    "tessellation": {"u": 24, "v": 16},
    "sections": [{"z_mm": 0, "points_mm": [[0, 0], [40, 8], [80, 0]]},
                 {"z_mm": 120, "points_mm": [[0, 0], [36, 10], [80, 0]]}],
})
if not lofted.get("ok"):
    raise RuntimeError(lofted)
check = surface("validate", {"spec_or_object": lofted["object"]})
if check.get("verdict") != "pass":
    raise RuntimeError((check.get("verdict"), check.get("defects")))
```

- **Entry points:** `from ba_precision import api` (boots once and returns `kernel.kit`) or, after boot, `from dsh_blender_runtime.kernel import kit` then `kit.api(address)(op, args)`. `api(address)` returns a module API; `api("geometry.shapegen")("revolve", {...})` and `api("geometry.surface")("loft", {...})` are the usual calls. Useful addresses include `geometry.shapegen`, `geometry.surface`, `geometry.geo`, `geometry.mesh_fix`, `geometry.sweep`, `assembly.vehicle`, `assembly.human`, `render.material`, `workflow.audit`.
- **Units:** runtime geometry/helper lengths are millimetres and are converted through `scene.unit_settings.scale_length` (default 1 unit = 1 m). Keep the scene at metres so 40 mm becomes 0.04 m as expected.
- **Check results:** inspect `ok` and any `verdict`; `surface.validate` can return `pass`/`fail`/`degraded`, and `degraded` is not a pass. `surface` `fit`/`blend`/`offset` are not implemented in the pure-Python runtime; do not rely on them.
- **Build-only boundary:** `blender_anything_engine` is read-only (analysis/planning/fitting/audits); it never creates geometry, edits materials or exports. Any generation/modification used by the deliverable belongs in `build.py`, and the final delivery is `blender_anything_run action=export`.
- **Plan linkage:** name generated objects to match `plan.parts[].objects` (or the default `part.id`); `builtDimensions` and contract checks use those names. Put parameter/section JSON files in the project and list them in `plan.buildInputs` so their hashes are locked.
- **Helpers:** precision helper scripts (contact lines, joint gaps, plane seat, object fit, saddle joint, side profile, shape bands, clay edges) are documented in the sibling `blender-precision` skill; copy the ones you need into the project and load them in `build.py` (for example via `runpy.run_path`).

If the runtime fails to initialize, `build` still runs and adds a warning; plain `bpy` code can proceed, but runtime-dependent code will fail with a clear traceback in the log.

## Scene conventions

- Units are metres. Start with `bpy.context.scene.unit_settings.system = 'METRIC'` and `scale_length = 1.0`.
- +Z is up; put the base on z = 0. The auto `front` camera is at −Y looking toward +Y, so put the intended front of the object toward −Y.
- Start with an empty scene. `bpy.data` is clean; create a collection or use `scene.collection`.
- Name every significant object (`Shade`, `Stem`, `ClampJaw`) and assign materials. This makes the report, object stats and later edits intelligible.
- Build from parameters at the top of the file (`DIMENSIONS = {...}`) filled from `plan.json`. Re-run from scratch each round; do not mutate `.blend` by hand.

## Common geometry patterns

### Boxes and slabs

```python
def box(name, size, location, material=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if material:
        obj.data.materials.append(material)
    return obj
```

Apply scale after setting `dimensions` so modifiers, bevels and exported geometry use real units. `bpy.ops.object.transform_apply` needs the object active and selected; after `primitive_*_add` it is.

### Cylinders, cones and spheres

```python
bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.012, depth=0.30, location=(0, 0, 0.18))
bpy.ops.mesh.primitive_cone_add(vertices=64, radius1=0.17, radius2=0.09, depth=0.11, location=(0, 0, 0.40))
bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.028, location=(0, 0, 0.34))
```

`radius1` is the bottom radius and `radius2` the top radius for `primitive_cone_add`. Give smooth-shaded round objects enough segments; set `shade_smooth_by_angle` or use `bpy.ops.object.shade_smooth_by_angle` if available, otherwise mark faces smooth with `bmesh`.

### Bevels and modifiers

```python
bevel = obj.modifiers.new('Soft edges', 'BEVEL')
bevel.width = 0.002
bevel.segments = 3
bevel.limit_method = 'ANGLE'
```

Modifiers stay editable in the `.blend` and are evaluated for preview bounds and for GLB export (`export_apply=True`). For a Boolean, prefer two clean closed meshes and `solver='EXACT'`; test the result in preview. Hide or delete cutter objects from the final scene.

### Repetition

Use a loop or an Array modifier for slats, vents, legs and buttons. Make the count an explicit constant from the evidence and state it in the plan (for example `SLATS = 7`).

### Materials

```python
def material(name, rgb, metallic=0.0, roughness=0.5):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    if bsdf is not None:
        bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
        bsdf.inputs['Metallic'].default_value = metallic
        bsdf.inputs['Roughness'].default_value = roughness
    mat.diffuse_color = (*rgb, 1.0)   # Workbench preview reads this; EEVEE uses the node shader
    return mat
```

Use linear-ish sRGB-looking values; preview is a shape/colour check, not a final beauty render. Textures may be linked from local files the user supplied; EEVEE previews render those image textures, the GLB exporter embeds images it can read, and Workbench shows only the flat material colour. Avoid external downloads. Do not add readable logos or writing.

## Optional lighting / cameras

The QA render makes its own orthographic camera. The default Workbench preview ignores scene lighting, so a world, lights and a camera are not needed for previews. For a materials-and-textures preview, pass `engine: "eevee"` to `blender_anything_run` (or set config `renderEngine: "eevee"`): EEVEE renders the scene's Principled materials, image textures, world and light objects. When the scene has no world, the renderer adds a temporary dark blue-grey world; when it has no light objects, it adds temporary key, fill and rim sun lights. Those helpers are removed after the render and are not saved into `scene.blend`. Add your own world/lights when you want consistent lighting in both engines, or your own cameras/final render script. The exporter omits cameras and lights from the GLB. Leave `scene.camera` unset safely if you add none.

## Background-mode pitfalls

- `bpy.ops` context can be sensitive in background mode. After adding a primitive it is the active object; for other selections use `bpy.context.view_layer.objects.active` and `obj.select_set(True)`. Prefer `bpy.data`/`bmesh` for edits where operators are fragile.
- If you use `bpy.ops.object.transform_apply`, ensure the object is selected and active and in OBJECT mode.
- Avoid `bpy.ops.wm.read_factory_settings` inside `build.py`: the runner already starts from an empty factory scene; resetting again discards earlier work.
- Do not call `sys.exit(0)` before the script finishes; the runner saves `scene.blend` after the script returns. On any exception, read the traceback in the returned log tail; fix the script and run `build` again.
- Determinism: fix `random.seed(…)` if any generator is random. Builds should be repeatable from the same script.

## What the build runner does

1. Runs `blender -b --factory-startup -P scripts/ba_blender.py -- build --script <build.py> --scene <scene.blend> --project-dir <dir>`.
2. `ba_blender.py` resets to an empty scene, sets env vars, runs your script with `runpy`, saves `scene.blend`, and prints stats as `BA_RESULT {...}`.
3. The Node side checks the exit code and scene file, then runs `ba_blender.py render` with `--engine` (the `engine` argument or config `renderEngine`) to produce `renders/iter-NN/<view>.png` + `report.json`.
4. On success, the runner also runs a read-only `audit_measure` (sealed for `builtDimensions`) and any valid `plan.contract.engineChecks` against the saved scene, then writes the evidence lock (`evidence/lock.json`) over the script/inputs/plan/reference/measurements/scene/renders and receipts. Changing any sealed file later makes evidence stale until you rebuild/re-render/re-compare.
5. `project.json` records `latestBuild` and the iteration counter. A failed build does not increment the iteration; its log is under `runs/<runId>/build.log`. If `plan.contract` is invalid, its `engineChecks` are skipped with a warning (fix the plan and rebuild); strict contracts are enforced at `export`, not by preventing a draft build.

Remember: an automatic preview is orthographic and auto-framed. It is a QA view, not a claim of matching the reference camera.
