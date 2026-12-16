#!/usr/bin/env python3
"""Generate crisp, small WebP variants of the bundled hike photos.

The originals in public/gallery are 1100px JPEGs of 100-340 KB. A gallery page
full of them is ~8 MB, which is both slow to load and over the Sites upload
budget. This writes two WebP sizes next to them:

  thumbs/<name>-480.webp   grid tiles, home strip, About page
  thumbs/<name>-960.webp   home hero and lightbox

scripts/postbuild.mjs strips the original JPEGs from dist, so the deployed site
only uploads the WebP variants. Originals stay in the repository as the source.

These files are most of the upload: 106 variants of 53 photos. Two thirds of the
weight is the 960 set, and a 1100px source downscaled to 960 is already crisp, so
that variant is not sharpened — the unsharp mask alone cost ~16% of its bytes.
Together with a lower quality it cut 1.1 MB without changing any dimensions.

Requires Pillow, which is not bundled with the project: create a virtualenv, run
`pip install pillow` in it, and run this script with that interpreter's python.
Usage: python scripts/gallery_thumbs.py
"""
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "public" / "gallery"
OUT = SRC / "thumbs"
# (width, webp quality, unsharp percent). 480 is downscaled from 1100px, so it keeps a
# light sharpen to stay crisp in the grid; 960 does not need one.
VARIANTS = ((480, 70, 25), (960, 66, 0))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    total = 0
    photos = sorted(SRC.glob("*.jpg"))
    for photo in photos:
        with Image.open(photo) as im:
            im = im.convert("RGB")
            for width, quality, sharpen in VARIANTS:
                target = min(width, im.width)
                height = round(im.height * target / im.width)
                variant = im.resize((target, height), Image.LANCZOS)
                if sharpen:
                    variant = variant.filter(
                        ImageFilter.UnsharpMask(radius=1, percent=sharpen, threshold=4)
                    )
                dest = OUT / f"{photo.stem}-{width}.webp"
                variant.save(dest, "WEBP", quality=quality, method=6)
                total += dest.stat().st_size
    files = list(OUT.glob("*.webp"))
    print(f"{len(photos)} photos -> {len(files)} webp variants, {total / 1048576:.2f} MB")


if __name__ == "__main__":
    main()
