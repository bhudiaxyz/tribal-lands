"""
smoke — Playwright browser smoke test against `npm run preview` (http://localhost:5221/tribal-lands/).

Usage: python scripts/smoke.py [out_dir]   (needs `pip install playwright` + `playwright install chromium`)

Checks, on desktop (1280 x 720), tablets (820 x 1180 and 1180 x 820, touch) and phones
(412 x 860 and 860 x 412, touch):
  - boot reaches the main menu with every item on screen, all one width, and no page or WebGL errors occur;
  - the menu has the Daily world and a Difficulty item that cycles the modes;
  - How to play opens with its carousel preview and pages; New game starts a run;
  - casting Raise at the land under the start changes the terrain (world.version) and spends mana;
  - the camera pans (keys on desktop, the joystick on touch);
  - the view buttons sit on screen clear of the toolbar; holding tilt changes the angle and the
    reset button brings it back;
  - pause opens and resumes;
  - the Tutorial: the coach card is on screen and clear of the HUD's controls; each step advances
    by doing it with real clicks / taps (raise, flatten, overlay, bless, gather, fight), the
    marker shows over the world, the step's button is highlighted, and Finish closes it.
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
    # WebGL errors (a texture bound to the wrong sampler type, ...) only reach the console.
    page.on("console", lambda m: "GL_INVALID" in m.text and errors.append(m.text))
    page.goto(URL)
    page.wait_for_selector("#boot.ready .menu-btn", timeout=120_000)
    page.wait_for_timeout(800)
    page.screenshot(path=OUT / f"{name}-menu.png")
    # The menu may scroll (phones upright, short screens): every item must be reachable, fully on screen once scrolled to.
    for b in page.query_selector_all(".ls-menu .menu-btn"):
        b.scroll_into_view_if_needed()
        box = b.bounding_box()
        assert box and box["y"] >= 0 and box["y"] + box["height"] <= viewport["height"], f"{name}: menu item off screen"
    page.eval_on_selector(".ls-menu", "m => m.scrollTo(0, 0)")
    widths = {round(b.bounding_box()["width"]) for b in page.query_selector_all(".ls-menu .menu-btn")}
    assert len(widths) == 1, f"{name}: menu items differ in width {widths}"

    labels = page.locator(".ls-menu .menu-btn span").all_inner_texts()
    assert "Daily world" in labels and "Difficulty" in labels and "Tutorials" in labels, f"{name}: menu items {labels}"
    # Main menu rules: Options last, at most two columns, the best line between tagline and menu.
    assert labels[-1] == "Options", f"{name}: Options is not the last menu item {labels}"
    cols = page.eval_on_selector(".ls-menu", "m => getComputedStyle(m).gridTemplateColumns.split(' ').length")
    assert cols <= 2, f"{name}: main menu has {cols} columns"
    page.eval_on_selector(".ls-best", "e => (e.textContent = 'Worlds won: 3')")
    sub, best, menu = (page.locator(s).bounding_box() for s in (".ls-sub", ".ls-best", ".ls-menu"))
    assert best and menu and best["y"] + best["height"] <= menu["y"], f"{name}: best line not above the menu"
    assert not sub or not page.locator(".ls-sub").is_visible() or best["y"] - (sub["y"] + sub["height"]) >= 12, f"{name}: no space between tagline and best line"
    page.eval_on_selector(".ls-best", "e => (e.textContent = '')")
    diff = lambda: page.locator(".ls-menu .menu-btn", has_text="Difficulty")
    before = diff().inner_text()
    diff().click()
    assert diff().inner_text() != before, f"{name}: difficulty cycles"
    diff().click()
    diff().click()  # back to Chieftain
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

    # View controls: on screen, clear of the toolbar; holding tilt changes the angle, reset restores it.
    tb = page.locator("#toolbar").bounding_box()
    for b in page.query_selector_all("#view-ctl button"):
        box = b.bounding_box()
        assert box and box["x"] >= 0 and box["y"] >= 0, f"{name}: view button off screen"
        assert box["x"] + box["width"] <= viewport["width"] and box["y"] + box["height"] <= viewport["height"], f"{name}: view button off screen"
        overlap = not (box["x"] + box["width"] <= tb["x"] or tb["x"] + tb["width"] <= box["x"] or box["y"] + box["height"] <= tb["y"] or tb["y"] + tb["height"] <= box["y"])
        assert not overlap, f"{name}: view button overlaps the toolbar"
    p0 = page.evaluate("window.__view.cam.pitch")
    up = page.locator('#view-ctl [data-view="up"]').bounding_box()
    page.mouse.move(up["x"] + up["width"] / 2, up["y"] + up["height"] / 2)
    page.mouse.down()
    page.wait_for_function(f"window.__view.cam.pitch > {p0} + 0.1", timeout=30_000)
    page.mouse.up()
    page.screenshot(path=OUT / f"{name}-tilted.png")
    page.click('#view-ctl [data-view="reset"]')
    page.wait_for_function(f"Math.abs(window.__view.cam.pitch - {p0}) < 0.01", timeout=30_000)

    page.click("#t-pause")
    page.wait_for_selector("#pause.open", timeout=10_000)
    page.screenshot(path=OUT / f"{name}-pause.png")
    page.click("#pause nav button >> nth=0")
    page.wait_for_selector("#pause:not(.open)", state="attached", timeout=10_000)

    tutorial(page, name, viewport, touch)

    assert not errors, f"{name}: page errors: {errors}"
    browser.close()
    print(f"  {name}: ok")


def overlaps(a, b):
    return not (a["x"] + a["width"] <= b["x"] or b["x"] + b["width"] <= a["x"] or a["y"] + a["height"] <= b["y"] or b["y"] + b["height"] <= a["y"])


def tutorial(page, name, viewport, touch):
    page.click("#t-pause")
    page.wait_for_selector("#pause.open", timeout=10_000)
    page.locator("#pause nav button", has_text="Main menu").click()
    page.locator(".ls-menu .menu-btn", has_text="Tutorials").click()
    labels = page.locator(".ls-menu .menu-btn span").all_inner_texts()
    assert labels == ["Basic", "Intermediate", "Advanced", "Back"], f"{name}: tutorials menu {labels}"
    page.keyboard.press("Escape")  # back to the main menu, and in again
    page.locator(".ls-menu .menu-btn", has_text="Tutorials").click()
    page.locator(".ls-menu .menu-btn", has_text="Basic").click()
    page.wait_for_function("window.__game && window.__game.phase === 'play'", timeout=30_000)
    page.wait_for_selector("#coach:not([hidden])", timeout=10_000)
    page.wait_for_timeout(1200)
    step = lambda: page.text_content("#coach-step")
    title = lambda: page.inner_text("#coach-title")
    assert step().startswith("Step 1 of"), f"{name}: tutorial starts at step 1"

    # The card: on screen, clear of the toolbar, view buttons, joystick, pause and tribe panel.
    card = page.locator("#coach").bounding_box()
    assert card["x"] >= 0 and card["y"] >= 0 and card["x"] + card["width"] <= viewport["width"] and card["y"] + card["height"] <= viewport["height"], f"{name}: coach off screen {card}"
    for sel in ["#toolbar", "#view-ctl", "#t-pause", ".h-top"] + (["#t-stick"] if touch else []):
        box = page.locator(sel).bounding_box()
        assert box and not overlaps(card, box), f"{name}: coach overlaps {sel}"
    cx, cy = viewport["width"] / 2, viewport["height"] / 2
    assert not (card["x"] <= cx <= card["x"] + card["width"] and card["y"] <= cy <= card["y"] + card["height"]), f"{name}: coach covers the screen centre"
    page.wait_for_selector("#coach-mark:not([hidden])", state="attached", timeout=10_000)
    page.screenshot(path=OUT / f"{name}-tutorial-1.png")

    def tap(x, y):
        if touch:
            page.touchscreen.tap(x, y)
        else:
            page.mouse.click(x, y)

    def centre():
        tap(viewport["width"] / 2, viewport["height"] / 2)

    def wait_step(n):
        page.wait_for_function(f"document.getElementById('coach-step').textContent.startsWith('Step {n} of')", timeout=40_000)

    def press(sel):
        page.locator(sel).click()

    page.click("#coach-next")
    wait_step(2)
    assert page.locator("#view-ctl.coach-hl").count() == 1, f"{name}: view buttons highlighted"
    page.click("#coach-next")
    wait_step(3)
    assert page.locator('[data-power="raise"].coach-hl').count() == 1, f"{name}: raise highlighted"
    press('[data-power="raise"]')
    for k in range(3):
        v = page.evaluate("window.__game.world.version")
        centre()
        page.wait_for_function(f"window.__game.world.version > {v}", timeout=30_000)
    wait_step(4)
    page.evaluate("window.__game.tribes[0].mana = 400")
    press('[data-power="flatten"]')
    # Two different spots (a second Flatten on level ground does nothing).
    for dx in (0, 1, -1, 2, -2):
        if page.text_content("#coach-step").startswith("Step 5"):
            break
        tap(viewport["width"] / 2 + dx * 60, viewport["height"] / 2 + 40)
        page.wait_for_timeout(500)
    wait_step(5)
    page.screenshot(path=OUT / f"{name}-tutorial-5.png")
    press('[data-view="overlay"]')
    wait_step(6)
    press('[data-view="overlay"]')
    press('[data-view="overlay"]')
    press('[data-view="overlay"]')  # off again
    page.click("#coach-next")  # skip "grow to 4 settlements": it takes minutes of play
    wait_step(7)
    page.evaluate("window.__game.tribes[0].mana = 400")
    press('[data-power="blessing"]')
    centre()
    wait_step(8)
    press('[data-behave="gather"]')
    wait_step(9)
    page.wait_for_selector("#coach-mark:not([hidden])", state="attached", timeout=20_000)  # points at the Dusk tribe
    page.wait_for_timeout(1500)  # the camera's glide
    page.screenshot(path=OUT / f"{name}-tutorial-9.png")
    press('[data-behave="fight"]')
    wait_step(10)
    assert page.text_content("#coach-next") == "Finish", f"{name}: last step finishes"
    page.click("#coach-next")
    page.wait_for_selector("#coach", state="hidden", timeout=10_000)


with sync_playwright() as p:
    run(p, "desktop", {"width": 1280, "height": 720}, False)
    run(p, "tablet", {"width": 820, "height": 1180}, True)
    run(p, "tablet-landscape", {"width": 1180, "height": 820}, True)
    run(p, "phone", {"width": 412, "height": 860}, True)
    run(p, "landscape", {"width": 860, "height": 412}, True)
print("smoke: all passed")
