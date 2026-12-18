#!/usr/bin/env python3
"""Encode the rendered orbit PNG frames into the NOOK 01 mp4 + poster.

Run with system Python (needs opencv-python + Pillow):

    python truth/encode_orbit.py
    python truth/encode_orbit.py --frames work/orbit_frames --out video/nook01_orbit.mp4

The mp4 uses the OpenCV 'mp4v' (MPEG-4 Part 2) codec, which is what the
available OpenCV build can write without external tools.
"""
import argparse
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(HERE)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--frames", default=os.path.join(PROJECT_DIR, "work", "orbit_frames"))
    ap.add_argument("--out", default="")
    ap.add_argument("--poster", default="")
    ap.add_argument("--poster-frame", type=int, default=84)
    ap.add_argument("--fps", type=float, default=0.0)
    args = ap.parse_args()

    with open(os.path.join(HERE, "views.json"), "r", encoding="utf-8") as fh:
        orb = json.load(fh)["orbit"]
    out = args.out or os.path.join(PROJECT_DIR, orb["out"])
    poster = args.poster or os.path.join(PROJECT_DIR, orb["poster"])
    fps = args.fps or orb["fps"]

    import cv2
    from PIL import Image

    files = sorted(glob.glob(os.path.join(args.frames, "frame_*.png")))
    if not files:
        sys.exit("no frames found in " + args.frames)
    first = cv2.imread(files[0])
    h, w = first.shape[:2]
    os.makedirs(os.path.dirname(out), exist_ok=True)
    os.makedirs(os.path.dirname(poster), exist_ok=True)

    vw = cv2.VideoWriter(out, cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))
    if not vw.isOpened():
        sys.exit("VideoWriter could not be opened")
    for f in files:
        img = cv2.imread(f)
        if img.shape[:2] != (h, w):
            sys.exit("frame size mismatch: " + f)
        vw.write(img)
    vw.release()

    cap = cv2.VideoCapture(out)
    n = 0
    while True:
        ok, _ = cap.read()
        if not ok:
            break
        n += 1
    cap.release()

    pf = files[min(args.poster_frame, len(files) - 1)]
    Image.open(pf).convert("RGB").save(poster, quality=92, optimize=True)

    print("ENCODE_OK", json.dumps({
        "out": out, "frames": len(files), "encoded_frames": n,
        "width": w, "height": h, "fps": fps,
        "duration_s": round(len(files) / fps, 3),
        "bytes": os.path.getsize(out),
        "poster": poster, "poster_frame": os.path.basename(pf),
    }))


if __name__ == "__main__":
    main()
