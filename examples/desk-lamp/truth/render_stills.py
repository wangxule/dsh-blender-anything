#!/usr/bin/env python3
"""Render the NOOK 01 reference stills from nook01_truth.blend.

Usage:
    blender -b truth/nook01_truth.blend --python truth/render_stills.py
    blender -b truth/nook01_truth.blend --python truth/render_stills.py -- --preview
    blender -b truth/nook01_truth.blend --python truth/render_stills.py -- --only 02_front

--preview writes half-resolution 24-sample previews to examples/desk-lamp/work/.
"""
import argparse
import json
import os
import sys
import time

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(HERE)


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--preview", action="store_true")
    ap.add_argument("--only", default="")
    ap.add_argument("--samples", type=int, default=0)
    ap.add_argument("--outdir", default="")
    return ap.parse_args(argv)


def main():
    args = parse_args()
    with open(os.path.join(HERE, "views.json"), "r", encoding="utf-8") as fh:
        views = json.load(fh)
    scene = bpy.context.scene
    rig = bpy.data.objects.get("LIGHT_RIG")
    only = {s.strip() for s in args.only.split(",") if s.strip()}

    for v in views["stills"]:
        if only and not (v["id"] in only or v["camera"] in only):
            continue
        cam = bpy.data.objects[v["camera"]]
        scene.camera = cam
        if rig is not None:
            rig.rotation_euler = (0.0, 0.0, v["az"] * 3.141592653589793 / 180.0)
        scene.render.resolution_x = v["width"]
        scene.render.resolution_y = v["height"]
        scene.render.resolution_percentage = 50 if args.preview else 100
        scene.cycles.samples = args.samples if args.samples else (24 if args.preview else 40)
        scene.cycles.adaptive_threshold = 0.05
        scene.render.use_persistent_data = True
        if args.preview:
            out = os.path.join(PROJECT_DIR, "work", "preview_" + v["id"] + ".png")
        elif args.outdir:
            out = os.path.join(args.outdir, os.path.basename(v["file"]))
        else:
            out = os.path.join(PROJECT_DIR, v["file"])
        os.makedirs(os.path.dirname(out), exist_ok=True)
        scene.render.filepath = out
        bpy.context.view_layer.update()
        t0 = time.time()
        bpy.ops.render.render(write_still=True)
        print("STILL_OK", v["id"], v["width"], v["height"],
              "preview" if args.preview else "final",
              "%.1fs" % (time.time() - t0), out)


if __name__ == "__main__":
    main()