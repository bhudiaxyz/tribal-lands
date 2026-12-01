"""
icons — render public/icons/icon.svg into the PNG app icons with Playwright (Chromium).

Usage: python scripts/icons.py   (needs `pip install playwright` + `playwright install chromium`)
Writes icon-192.png, icon-512.png, apple-touch-icon.png (180) and icon-maskable-512.png (the
emblem inset to the maskable safe zone on the sky colour).
"""
from pathlib import Path
from playwright.sync_api import sync_playwright

ICONS = Path(__file__).resolve().parent.parent / "public" / "icons"
svg = (ICONS / "icon.svg").read_text(encoding="utf8")

with sync_playwright() as p:
    b = p.chromium.launch()
    for name, size, pad in [("icon-192.png", 192, 0), ("icon-512.png", 512, 0), ("apple-touch-icon.png", 180, 0), ("icon-maskable-512.png", 512, 0.12)]:
        pg = b.new_page(viewport={"width": size, "height": size})
        inner = int(size * (1 - 2 * pad))
        pg.set_content(
            f'<body style="margin:0;background:#0e2235;display:grid;place-items:center;height:{size}px">'
            f'<div style="width:{inner}px;height:{inner}px">{svg.replace("<svg ", "<svg style=\'width:100%;height:100%\' ", 1)}</div></body>'
        )
        pg.screenshot(path=str(ICONS / name), omit_background=pad == 0)
        pg.close()
    b.close()
print("icons written to", ICONS)
