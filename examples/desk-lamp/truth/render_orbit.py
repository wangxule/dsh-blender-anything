#!/usr/bin/env python3
"""Render the NOOK 01 360-degree orbit frames (turntable).

The camera and the whole light rig rotate together around the lamp, giving a
consistent studio look at every azimuth.

Usage:
    blender -b truth/nook01_truth.blend --python truth/render_orbit.py
    blender -b truth/nook01_truth.blend --python truth/render_orbit.py -- --engine cycles --samples 12
    blender -b truth/nook01_truth.blend --python truth/render_orbit.py -- --start 0 --end 8 --tag test

Frames are written to work/orbit_frames/frame_0000.png ... and are then encoded
with truth/encode_orbit.py (system Python + OpenCV).
"""
import argparse
import json
import math
import os
import sys
import time

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(HERE)
RAD = math.pi / 180.0


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", default="")
    ap.add_argument("--samples", type=int, default=0)
    ap.add_argument("--frames", type=int, default=0)
    ap.add_argument("--start", type=int, default=0)
    ap.add_argument("--end", type=int, default=-1)
    ap.add_argument("--outdir", default="")
    ap.add_argument("--tag", default="")
    ap.add_argument("--raytracing", action="store_true")
    return ap.parse_args(argv)


def look_at(ob, target):
    d = Vector(target) - ob.location
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def main():
    args = parse_args()
    with open(os.path.join(HERE, "views.json"), "r", encoding="utf-8") as fh:
        views = json.load(fh)
    orb = views["orbit"]
    scene = bpy.context.scene
    cam = bpy.data.objects[orb["camera"]]
    rig = bpy.data.objects.get("LIGHT_RIG")
    scene.camera = cam

    engine = args.engine or orb.get("engine", "eevee")
    total = args.frames or orb["frames"]
    start = args.start
    end = total if args.end < 0 else min(args.end, total)

    scene.render.resolution_x = orb["width"]
    scene.render.resolution_y = orb["height"]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 20
    scene.render.use_file_extension = True

    if engine == "eevee":
        scene.render.engine = "BLENDER_EEVEE"
        scene.eevee.taa_render_samples = args.samples or orb.get("eevee_samples", 16)
        scene.eevee.use_shadows = True
        scene.eevee.shadow_ray_count = 2
        scene.eevee.shadow_step_count = 8
        scene.eevee.use_raytracing = bool(args.raytracing or orb.get("raytracing", False))
    else:
        scene.render.engine = "CYCLES"
        scene.cycles.samples = args.samples or orb.get("cycles_samples", 16)
        scene.cycles.use_adaptive_sampling = True
        scene.cycles.adaptive_threshold = 0.08
        scene.cycles.adaptive_min_samples = 4
        scene.cycles.use_denoising = True
        scene.render.use_persistent_data = True

    outdir = args.outdir or os.path.join(PROJECT_DIR, orb["frames_dir"])
    if args.tag:
        outdir = os.path.join(PROJECT_DIR, "work", "orbit_" + args.tag)
    os.makedirs(outdir, exist_ok=True)

    target = tuple(orb["target"])
    el = orb["el"] * RAD
    dist = orb["dist"]

    for i in range(start, end):
        out = os.path.join(outdir, "frame_%04d.png" % i)
        if os.path.exists(out) and not args.tag:
            print("ORBIT_SKIP", i, flush=True)
            continue
        az_deg = orb["az_start"] + (orb["az_end"] - orb["az_start"]) * i / total
        az = az_deg * RAD
        cam.location = (
            target[0] + dist * math.sin(az) * math.cos(el),
            target[1] - dist * math.cos(az) * math.cos(el),
            target[2] + dist * math.sin(el),
        )
        look_at(cam, target)
        if rig is not None:
            rig.rotation_euler = (0.0, 0.0, az)
        scene.render.filepath = out
        bpy.context.view_layer.update()
        t0 = time.time()
        bpy.ops.render.render(write_still=True)
        print("ORBIT_FRAME", i, "%.1fs" % (time.time() - t0), "az=%.1f" % az_deg, flush=True)


if __name__ == "__main__":
    main()
