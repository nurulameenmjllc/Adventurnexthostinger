#!/usr/bin/env python3
"""Generates the Adventur Next brand SVGs (mark, lockup, favicon).

The artwork is a vector recreation of the group's logo: a hiker on a ridge at
sunset, with the ADVENTUR NEXT wordmark and the Live • Love • Hike tagline.
Run from the project root: python3 scripts/brand_assets.py
"""
from pathlib import Path


def tree(x: float, base: float, h: float) -> str:
    tiers = []
    for top, half, y0 in [(1.0, 0.26, 0.60), (0.78, 0.33, 0.38), (0.55, 0.40, 0.16)]:
        ytop = base - h * top
        ybot = base - h * y0
        tiers.append(f'<polygon points="{x},{ytop:.1f} {x - h * half:.1f},{ybot:.1f} {x + h * half:.1f},{ybot:.1f}"/>')
    tiers.append(f'<rect x="{x - 4}" y="{base - 18}" width="8" height="20" rx="3"/>')
    return '<g fill="#12100e">' + "".join(tiers) + "</g>"


EMBLEM = f'''<circle cx="205" cy="240" r="100" fill="url(#sun)"/>
<g clip-path="url(#sunClip)" fill="#ffffff" opacity="0.12">
  <ellipse cx="205" cy="262" rx="100" ry="7"/>
  <ellipse cx="205" cy="288" rx="78" ry="5"/>
  <ellipse cx="205" cy="230" rx="70" ry="4"/>
</g>
<g fill="none" stroke="#12100e" stroke-linecap="round">
  <path d="M246 206q9-10 18 0 9-10 18 0" stroke-width="5"/>
  <path d="M292 226q6-7 12 0 6-7 12 0" stroke-width="4"/>
</g>
{tree(178, 340, 100)}
{tree(138, 348, 78)}
{tree(216, 344, 62)}
<path d="M30 372 L96 340 L132 348 L178 318 L214 326 L252 288 L282 300 L318 264 L356 276 L398 232 L438 196 L468 150 L492 176 L508 168 L534 200 L552 236 L570 372 Z" fill="#12100e"/>
<g stroke="#ffffff" stroke-width="6" stroke-linejoin="round">
  <polygon points="468,150 492,176 476,222 444,196" fill="#4E9E2E"/>
  <polygon points="492,176 508,168 534,200 518,262 484,222" fill="#58A936"/>
  <polygon points="398,232 438,196 448,242 418,300" fill="#4E9E2E"/>
  <polygon points="318,264 356,276 340,330 302,318" fill="#58A936"/>
  <polygon points="252,288 282,300 270,338 238,330" fill="#4E9E2E"/>
  <polygon points="534,200 552,236 538,302 512,250" fill="#58A936"/>
  <polygon points="90,342 122,332 116,352 88,356" fill="#4E9E2E"/>
</g>
<g fill="#12100e" stroke="#12100e">
  <path d="M354 228 L338 250 L332 266" stroke-width="16" stroke-linecap="round" fill="none"/>
  <path d="M360 228 L378 248 L386 264" stroke-width="16" stroke-linecap="round" fill="none"/>
  <path d="M354 228 L366 190" stroke-width="26" stroke-linecap="round" fill="none"/>
  <circle cx="372" cy="170" r="14" stroke="none"/>
  <path d="M358 164 h32 l4 6 -38 1z" stroke="none"/>
  <rect x="322" y="186" width="30" height="50" rx="11" transform="rotate(-6 337 211)" stroke="none"/>
  <rect x="327" y="175" width="25" height="13" rx="6" stroke="none"/>
  <path d="M368 198 L406 181" stroke-width="13" stroke-linecap="round" fill="none"/>
  <circle cx="407" cy="181" r="7" stroke="none"/>
  <path d="M404 144 L432 268" stroke-width="6" stroke-linecap="round" fill="none"/>
  <ellipse cx="332" cy="270" rx="11" ry="5" stroke="none"/>
  <ellipse cx="388" cy="268" rx="11" ry="5" stroke="none"/>
</g>'''

DEFS = '''<defs>
  <radialGradient id="sun" cx="45%" cy="35%" r="70%">
    <stop offset="0" stop-color="#FDC045"/>
    <stop offset="0.55" stop-color="#F79A22"/>
    <stop offset="1" stop-color="#EE6A1E"/>
  </radialGradient>
  <clipPath id="sunClip"><circle cx="205" cy="240" r="100"/></clipPath>
</defs>'''

TEXT = '''<text x="300" y="520" text-anchor="middle" font-family="'Arial Black','Arial Bold',Arial,Helvetica,sans-serif" font-size="56" font-weight="900" letter-spacing="0.5" fill="#12100e">ADVENTUR<tspan fill="#4CA62E"> NEXT</tspan></text>
<g stroke="#12100e" stroke-width="4" stroke-linecap="round">
  <line x1="52" y1="566" x2="164" y2="566"/>
  <line x1="436" y1="566" x2="548" y2="566"/>
</g>
<text x="300" y="575" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="700" letter-spacing="3.5" fill="#12100e">LIVE • LOVE • HIKE</text>'''


def svg(viewbox: str, body: str) -> str:
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{viewbox}" role="img" aria-label="Adventur Next">\n{DEFS}\n{body}\n</svg>\n'


def main() -> None:
    brand = Path(__file__).resolve().parent.parent / "public" / "brand"
    brand.mkdir(parents=True, exist_ok=True)
    (brand / "adventur-next-mark.svg").write_text(svg("0 0 600 420", EMBLEM))
    (brand / "adventur-next-mark-square.svg").write_text(svg("0 0 600 600", f'<g transform="translate(0 90)">{EMBLEM}</g>'))
    (brand / "adventur-next-logo.svg").write_text(svg("0 0 600 620", EMBLEM + TEXT))
    (brand.parent / "favicon.svg").write_text(svg("0 0 600 600", f'<g transform="translate(0 90)">{EMBLEM}</g>'))
    print("brand assets written")


if __name__ == "__main__":
    main()
