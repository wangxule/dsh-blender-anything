#!/usr/bin/env python3
"""Build reference/contact_sheet.jpg from the four final stills (system Python + Pillow)."""
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(HERE)
REF = os.path.join(PROJECT_DIR, "reference")

ITEMS = [
    ("nook01_01_hero_three_quarter.png", "01  HERO 3/4"),
    ("nook01_02_front.png", "02  FRONT"),
    ("nook01_03_left_profile.png", "03  LEFT PROFILE"),
    ("nook01_04_rear_three_quarter.png", "04  REAR 3/4"),
]

CELL_W, CELL_H = 1200, 900
PAD = 24
LABEL_H = 46


def main():
    canvas = Image.new("RGB", (CELL_W * 2, (CELL_H + LABEL_H) * 2), (238, 235, 230))
    draw = ImageDraw.Draw(canvas)
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/segoeui.ttf", 24)
    except Exception:
        font = ImageFont.load_default()
    for i, (name, label) in enumerate(ITEMS):
        im = Image.open(os.path.join(REF, name)).convert("RGB")
        cw, ch = CELL_W - 2 * PAD, CELL_H - 2 * PAD
        im.thumbnail((cw, ch), Image.LANCZOS)
        ox = (i % 2) * CELL_W + (CELL_W - im.width) // 2
        oy = (i // 2) * (CELL_H + LABEL_H) + PAD + (ch - im.height) // 2
        canvas.paste(im, (ox, oy))
        draw.text(((i % 2) * CELL_W + PAD, (i // 2) * (CELL_H + LABEL_H) + 8),
                  label, fill=(70, 66, 60), font=font)
    out = os.path.join(REF, "contact_sheet.jpg")
    canvas.save(out, quality=90, optimize=True)
    print("SHEET_OK", out, canvas.size, os.path.getsize(out))


if __name__ == "__main__":
    main()
