#!/usr/bin/env python3
"""Prints small copies of a folder's screenshots into the build log, for whoever can read the log but not the
artifacts. Needs Pillow.   python3 android/scripts/preview.py <folder> [width]"""
import base64
import io
import sys
from pathlib import Path

from PIL import Image

folder = Path(sys.argv[1])
width = int(sys.argv[2]) if len(sys.argv) > 2 else 720
for file in sorted([*folder.glob("*.png"), *folder.glob("*.jpg")]) if folder.is_dir() else []:
    image = Image.open(file).convert("RGB")
    image.thumbnail((width, width))
    packed = io.BytesIO()
    image.save(packed, "JPEG", quality=62)
    text = base64.b64encode(packed.getvalue()).decode()
    print(f"::group::{file.name}")
    for at in range(0, len(text), 3000):
        print(f"@preview {file.stem} {text[at:at + 3000]}")
    print("::endgroup::")
