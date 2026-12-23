#!/usr/bin/env python3
"""Turns the pixel drawings in this folder into the app's icons (needs Pillow).

    python3 android/art/make-art.py

Writes android/app/src/main/res/mipmap-*/ic_launcher_{foreground,background,monochrome}.png, the
notification icon, the mouse pointer and the launcher interface's copy of the mark.
"""
import json
import random
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
RES = HERE.parent / "app/src/main/res"
UI = HERE.parent / "ui/src/pixel"
DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
ICON_DP = 108      # an adaptive icon's canvas; the launcher shows about the middle 72
CELLS = 54         # 2 dp a pixel: whole screen pixels on every density
PALETTE = {
    "K": "#10241f", "W": "#dcffd2", "L": "#8fe08a", "G": "#46ad5e", "D": "#2a7f4c", "S": "#1a5a3c",
    "Y": "#f0c75a", "O": "#b07a2c", "R": "#8a4a35", "B": "#5b2c26",
}
POINTER = {"K": "#1b1620", "W": "#fff8e6", "L": "#efe0b8", "Y": "#d59a3c"}
NIGHT = ["#1c2c44", "#21344e", "#28405a", "#2f4d64", "#38596a", "#43676d"]


def rgba(value):
    return tuple(int(value[i:i + 2], 16) for i in (1, 3, 5)) + (255,)


def drawing(name):
    rows = [line.rstrip("\n") for line in (HERE / name).read_text().splitlines() if line and not line.startswith("#")]
    width = max(map(len, rows))
    return [row.ljust(width, ".") for row in rows]


def paint(rows, colours):
    image = Image.new("RGBA", (len(rows[0]), len(rows)))
    for y, row in enumerate(rows):
        for x, cell in enumerate(row):
            if cell in colours:
                image.putpixel((x, y), colours[cell])
    return image


def centred(sprite, cells):
    """The sprite in the middle of a square canvas, by its painted pixels rather than its margins.

    "Middle" is where its farthest pixel is nearest, so a round icon mask cuts nothing off a diagonal shape.
    """
    painted = [(x, y) for y in range(sprite.height) for x in range(sprite.width) if sprite.getpixel((x, y))[3]]

    def reach(cx, cy):
        return max(max(abs(x - cx), abs(x + 1 - cx)) ** 2 + max(abs(y - cy), abs(y + 1 - cy)) ** 2 for x, y in painted)

    cx, cy = min(((x / 2, y / 2) for y in range(2 * sprite.height + 1) for x in range(2 * sprite.width + 1)), key=lambda c: reach(*c))
    canvas = Image.new("RGBA", (cells, cells))
    canvas.alpha_composite(sprite, (max(0, round(cells / 2 - cx)), max(0, round(cells / 2 - cy))))
    if reach(cx, cy) ** 0.5 > cells * 33 / 108 and cells == CELLS:
        print(f"warning: the mark reaches {reach(cx, cy) ** 0.5:.1f} px from its middle; a round mask shows {cells * 33 / 108:.1f}")
    return canvas


def background():
    """Night sky in dithered bands with a few stars, on the icon's own pixel grid."""
    rng = random.Random(9)
    image = Image.new("RGBA", (CELLS, CELLS))
    for y in range(CELLS):
        band = y / CELLS * (len(NIGHT) - 1)
        for x in range(CELLS):
            step = int(band) + (1 if band % 1 > (0.25 if (x + y) % 2 else 0.75) else 0)
            image.putpixel((x, y), rgba(NIGHT[min(step, len(NIGHT) - 1)]))
    for _ in range(26):
        image.putpixel((rng.randrange(6, CELLS - 6), rng.randrange(6, 36)), rgba(rng.choice(["#8fb4c4", "#d8ecec", "#6f95a8", "#4f7488"])))
    return image


def save(image, name, dp, folder="mipmap"):
    for density, scale in DENSITIES.items():
        target = RES / f"{folder}-{density}"
        target.mkdir(parents=True, exist_ok=True)
        size = round(dp * scale)
        # Whole steps up first, so every pixel stays a hard-edged square on the uneven densities too.
        step = -(-size // image.width)
        large = image.resize((image.width * step, image.height * step), Image.NEAREST)
        large.resize((size, size), Image.NEAREST if size % image.width == 0 else Image.BOX).save(target / f"{name}.png")


def main():
    mark = drawing("scimitar.txt")
    colours = {key: rgba(value) for key, value in PALETTE.items()}
    silhouette = {key: (255, 255, 255, 255) for key in PALETTE if key != "K"}
    save(centred(paint(mark, colours), CELLS), "ic_launcher_foreground", ICON_DP)
    save(background(), "ic_launcher_background", ICON_DP)
    save(centred(paint(mark, silhouette), CELLS), "ic_launcher_monochrome", ICON_DP)
    save(centred(paint(mark, silhouette), 28), "ic_notification", 28, folder="drawable")
    # The app enlarges this one itself, by whole pixels of the screen it is on.
    pointer = RES / "drawable-nodpi" / "pointer.png"
    pointer.parent.mkdir(parents=True, exist_ok=True)
    paint(drawing("pointer.txt"), {key: rgba(value) for key, value in POINTER.items()}).save(pointer)
    if UI.is_dir():
        (UI / "scimitar.json").write_text(json.dumps({"palette": PALETTE, "rows": mark}, indent=1) + "\n")


if __name__ == "__main__":
    main()
