#!/usr/bin/env python3
"""Build the four approved Traveler images with Python 3 and Pillow 12.1.1.

Run with the designer's reviews directory as the only argument:
python3 tools/art/build-traveler-standees.py /home/paseo/workspaces/assistant/designer/reviews
"""

import argparse
import hashlib
import json
from io import BytesIO
from pathlib import Path

from PIL import Image, __version__, features

CANVAS = (512, 640)
FOOTLINE = 620
QUALITY = 91
BYTE_LIMIT = 75_000
OUTPUT = Path(__file__).resolve().parents[2] / "assets/art/standees"
APPROVAL = "generated original assets approved for SGStory repository distribution; no third-party IP"

# Points are measured on the original PNG in pixels: planted boot sole and
# chest center. The male Warrior's sword extends below the selected boot.
SOURCES = (
    ("male", "warrior", "art-style-pilot-v2/traveler-warrior.png",
     "art-style-pilot-v2/traveler-mage.png", (396, 1408), (496, 413)),
    ("male", "rogue", "art-style-pilot-v2/traveler-rogue.png",
     "art-style-pilot-v2/traveler-mage.png", (818, 1411), (555, 530)),
    ("female", "warrior", "art-style-pilot-female-jp/female-warrior.png",
     "art-style-pilot-female-jp/female-warrior.png", (305, 1444), (518, 447)),
    ("female", "rogue", "art-style-pilot-female-jp/female-rogue.png",
     "art-style-pilot-female-jp/female-warrior.png", (820, 1258), (593, 625)),
)
ALPHA_LEVELS = [0 if a < 4 else 255 if a >= 250 else a for a in range(256)]


def clean_alpha(image):
    image.putalpha(image.getchannel("A").point(ALPHA_LEVELS))


def build(reviews, persona, job, source, anchor, feet, aim):
    with Image.open(reviews / source) as png:
        if png.format != "PNG" or png.mode != "RGBA" or png.size != (1024, 1536):
            raise ValueError(f"Expected a 1024×1536 RGBA PNG: {source}")
        clean_alpha(png)
        left, top, right, bottom = png.getbbox()
        width, height = CANVAS
        scale = min((width - 24) / (right - left), (FOOTLINE - 12) / (feet[1] - top))
        tx = (width - (right + left) * scale) / 2
        ty = FOOTLINE - feet[1] * scale
        if ty + bottom * scale > height - 10:
            raise ValueError(f"Art extends below the canvas safety margin: {source}")
        # Pillow resamples RGBA in premultiplied alpha, keeping transparent RGB
        # from bleeding into the silhouette. Both axes use the same scale.
        canvas = png.transform(CANVAS, Image.Transform.AFFINE,
                               (1 / scale, 0, -tx / scale, 0, 1 / scale, -ty / scale),
                               Image.Resampling.BICUBIC)
    clean_alpha(canvas)
    encoded = BytesIO()
    canvas.save(encoded, "WEBP", quality=QUALITY, alpha_quality=100, method=6)
    data = encoded.getvalue()
    if len(data) > BYTE_LIMIT:
        raise ValueError(f"Over WebP budget: {source} ({len(data)} bytes)")
    with Image.open(encoded) as webp:
        left, top, right, bottom = webp.getbbox()

    def normalize(point):
        x, y = point
        return [round((x * scale + tx) / width, 6), round((y * scale + ty) / height, 6)]

    key = f"traveler-{persona}-{job}"
    return data, {
        "path": f"assets/art/standees/{key}.webp",
        "key": key,
        "persona": persona,
        "job": job,
        "source": source,
        "anchor": anchor,
        "anchorRole": "independent master" if source == anchor else "sole reference",
        "canvas": list(CANVAS),
        "format": "webp",
        "alpha": True,
        "facing": "right",
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "feet": normalize(feet),
        "aim": normalize(aim),
        "safeBounds": [left / width, top / height, right / width, bottom / height],
        "distribution": APPROVAL,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reviews", type=Path)
    args = parser.parse_args()
    if __version__ != "12.1.1" or not features.check("webp"):
        parser.error("Pillow 12.1.1 with WebP support is required")

    assets = [build(args.reviews, *source) for source in SOURCES]
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for data, entry in assets:
        (OUTPUT / f"{entry['key']}.webp").write_bytes(data)
    ledger = {"pillow": __version__, "webp": features.version("webp"),
              "entries": [entry for _, entry in assets]}
    (OUTPUT / "ledger.json").write_text(json.dumps(ledger, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
