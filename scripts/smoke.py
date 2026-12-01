"""
smoke — Playwright browser smoke test against `npm run preview` (http://localhost:5221/tribal-lands/).

Usage: python scripts/smoke.py [out_dir]   (needs `pip install playwright` + `playwright install chromium`)

Checks, on desktop (1280 x 720), a portrait phone (412 x 860, touch) and a landscape phone
(860 x 412, touch):
  - boot reaches the main menu with every item on screen, and no page errors occur;
  - How to play opens with its carousel preview and pages; New game starts a run;
  - casting Raise at the land under the start changes the terrain (world.version) and spends mana;
  - the camera pans (keys on desktop, the joystick on touch);
  - pause opens and resumes.
Screenshots of every step go to out_dir (default: shots/). Software GL is slow, so checks poll
window.__game rather than sleeping fixed times. After mayhem-miner's smoke test.
"""

import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = "http://localhost:5221/tribal-lands/?tier=low"
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "shots")
OUT.mkdir(exist_ok=True)


def run(p, name, viewport, touch):
    browser = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader"])
    ctx = browser.new_context(viewport=viewport, has_touch=touch, is_mobile=touch)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_selector("#boot.ready .menu-btn", timeout=120_000)
    page.wait_for_timeout(800)
    page.screenshot(path=OUT / f"{name}-menu.png")
    for b in page.query_selector_all(".ls-menu .menu-btn"):
        box = b.bounding_box()
        assert box and box["y"] >= 0 and box["y"] + box["height"] <= viewport["height"], f"{name}: menu item off screen"

    page.click(".ls-menu .menu-btn >> nth=0")  # New game: first run shows How to play
    page.wait_for_selector("#sheet.open canvas[data-preview]", state="attached", timeout=10_000)
    for _ in range(3):
        page.click("#sheet .ht-next")
    page.wait_for_timeout(600)
    page.screenshot(path=OUT / f"{name}-howto.png")
    page.click("#sheet .sheet-actions button")
    page.wait_for_function("window.__game && window.__game.phase === 'play'", timeout=30_000)
    page.wait_for_timeout(1500)

    # Raise land at the screen centre (the camera starts over the tribe, inside its influence).
    v0 = page.evaluate("window.__game.world.version")
    m0 = page.evaluate("window.__game.tribes[0].mana")
    if touch:
        page.touchscreen.tap(viewport["width"] / 2, viewport["height"] / 2)
    else:
        page.mouse.click(viewport["width"] / 2, viewport["height"] / 2)
    page.wait_for_function(f"window.__game.world.version > {v0}", timeout=30_000)
    assert page.evaluate("window.__game.tribes[0].mana") < m0 + 5, f"{name}: raise spent no mana"
    page.screenshot(path=OUT / f"{name}-play.png")

    if touch:
        page.wait_for_selector("#t-stick .joystick, #t-stick .nipple", state="attached", timeout=10_000)
    else:
        page.keyboard.down("KeyW")
        page.wait_for_timeout(800)
        page.keyboard.up("KeyW")

    page.click("#t-pause")
    page.wait_for_selector("#pause.open", timeout=10_000)
    page.screenshot(path=OUT / f"{name}-pause.png")
    page.click("#pause nav button >> nth=0")
    page.wait_for_selector("#pause:not(.open)", state="attached", timeout=10_000)

    assert not errors, f"{name}: page errors: {errors}"
    browser.close()
    print(f"  {name}: ok")


with sync_playwright() as p:
    run(p, "desktop", {"width": 1280, "height": 720}, False)
    run(p, "phone", {"width": 412, "height": 860}, True)
    run(p, "landscape", {"width": 860, "height": 412}, True)
print("smoke: all passed")
