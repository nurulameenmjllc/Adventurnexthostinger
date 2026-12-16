#!/usr/bin/env python3
"""Generates the Adventur Next brand SVGs (mark, lockups, favicon).

The identity is one simple idea, drawn with flat shapes so it prints well
on shirts, caps, banners and stickers: two mountain peaks, a low sun, and
a single terracotta trail winding up to the pass. Colours come from the
site theme (src/styles.css): deep-ocean pine #0A3248, trail terracotta
#DA6F4D and sun sand #E9A23B, with ice-teal ridges between them.

Files (all with transparent margins outside the rounded badge):
  adventur-next-mark.svg          square badge mark (header, avatars)
  adventur-next-mark-square.svg   same badge, for app icons
  adventur-next-logo.svg          vertical lockup: badge, name, tagline
  adventur-next-logo-light.svg    vertical lockup for dark backgrounds
  adventur-next-lockup.svg        horizontal lockup: badge beside the name
  adventur-next-lockup-light.svg  horizontal lockup for dark backgrounds
  favicon.svg                     square badge (browser tab)

Run from the project root: python3 scripts/brand_assets.py
"""
from pathlib import Path

PINE = "#0A3248"
PINE_DARK = "#082B3D"
RIDGE = "#3C7F94"
PEAK = "#2E7A8E"
SNOW = "#FFFFFF"
SUN = "#E9A23B"
TRAIL = "#DA6F4D"
ICE = "#BFE3EA"
NAME_DARK = "#0A3248"
NAME_LIGHT = "#FFFFFF"

BADGE = f'''<defs>
  <clipPath id="badgeClip"><rect x="24" y="24" width="552" height="552" rx="118"/></clipPath>
</defs>
<rect x="24" y="24" width="552" height="552" rx="118" fill="{PINE}"/>
<g clip-path="url(#badgeClip)">
  <circle cx="398" cy="198" r="60" fill="{SUN}"/>
  <polygon points="318,472 452,252 576,472" fill="{RIDGE}"/>
  <polygon points="64,472 248,206 432,472" fill="{PEAK}"/>
  <polygon points="248,206 432,472 248,472" fill="{RIDGE}"/>
  <polygon points="248,206 288,252 264,264 248,246 232,264 208,252" fill="{SNOW}"/>
  <polygon points="24,482 168,392 316,458 462,378 576,446 576,576 24,576" fill="{PINE_DARK}"/>
  <path d="M252 562 C 242 506, 304 486, 288 434 C 276 396, 240 380, 250 338" fill="none" stroke="{TRAIL}" stroke-width="20" stroke-linecap="round"/>
  <g fill="{ICE}">
    <polygon points="150,452 168,404 186,452"/>
    <rect x="163" y="448" width="10" height="18"/>
    <polygon points="478,440 494,398 510,440"/>
    <rect x="489" y="436" width="10" height="18"/>
  </g>
</g>'''


def badge(size: int, x: float, y: float) -> str:
    scale = size / 600
    return f'<g transform="translate({x},{y}) scale({scale:.4f})">{BADGE}</g>'


def svg(viewbox: str, body: str) -> str:
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{viewbox}" role="img" aria-label="Adventur Next">\n{body}\n</svg>\n'


def vertical(name_color: str, next_color: str, tag_color: str) -> str:
    return (
        badge(430, 105, 8)
        + f'''<text x="320" y="560" text-anchor="middle" textLength="556" lengthAdjust="spacingAndGlyphs" font-family="'Arial Black','Arial Bold',Arial,Helvetica,sans-serif" font-size="72" font-weight="900" letter-spacing="1" fill="{name_color}">ADVENTUR<tspan fill="{next_color}"> NEXT</tspan></text>
<line x1="66" y1="606" x2="196" y2="606" stroke="{tag_color}" stroke-width="5" stroke-linecap="round"/>
<line x1="444" y1="606" x2="574" y2="606" stroke="{tag_color}" stroke-width="5" stroke-linecap="round"/>
<text x="320" y="616" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="700" letter-spacing="6" fill="{tag_color}">LIVE • LOVE • HIKE</text>'''
    )


def horizontal(name_color: str, next_color: str, tag_color: str) -> str:
    return (
        badge(300, 6, 30)
        + f'''<text x="338" y="176" textLength="596" lengthAdjust="spacingAndGlyphs" font-family="'Arial Black','Arial Bold',Arial,Helvetica,sans-serif" font-size="78" font-weight="900" letter-spacing="1" fill="{name_color}">ADVENTUR<tspan fill="{next_color}"> NEXT</tspan></text>
<line x1="342" y1="212" x2="430" y2="212" stroke="{TRAIL}" stroke-width="6" stroke-linecap="round"/>
<text x="448" y="224" font-family="Arial,Helvetica,sans-serif" font-size="29" font-weight="700" letter-spacing="5" fill="{tag_color}">LIVE • LOVE • HIKE</text>'''
    )


def main() -> None:
    brand = Path(__file__).resolve().parent.parent / "public" / "brand"
    brand.mkdir(parents=True, exist_ok=True)
    (brand / "adventur-next-mark.svg").write_text(svg("0 0 600 600", BADGE))
    (brand / "adventur-next-mark-square.svg").write_text(svg("0 0 600 600", BADGE))
    (brand / "adventur-next-logo.svg").write_text(svg("0 0 640 660", vertical(NAME_DARK, TRAIL, RIDGE)))
    (brand / "adventur-next-logo-light.svg").write_text(svg("0 0 640 660", vertical(NAME_LIGHT, SUN, ICE)))
    (brand / "adventur-next-lockup.svg").write_text(svg("0 0 960 360", horizontal(NAME_DARK, TRAIL, RIDGE)))
    (brand / "adventur-next-lockup-light.svg").write_text(svg("0 0 960 360", horizontal(NAME_LIGHT, SUN, ICE)))
    (brand.parent / "favicon.svg").write_text(svg("0 0 600 600", BADGE))
    print("brand assets written")


if __name__ == "__main__":
    main()
