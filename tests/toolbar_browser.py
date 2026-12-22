"""Check only the Studio camera toolbar, with an isolated avatar library."""
import os
from demo_browser import sandbox, sync_playwright, out


def check(browser, base, mobile):
    p = browser.new_page(viewport=dict(width=390, height=642) if mobile else dict(width=1366, height=820),
                         has_touch=mobile, is_mobile=mobile, service_workers="block", reduced_motion="no-preference")
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.set_default_timeout(7500)
    p.goto(base + "/")
    stage = p.locator(".app main canvas[data-ready=true]")
    stage.wait_for()
    p.evaluate("window.rig=document.querySelector('.app main canvas')")
    nav = p.locator(".app main > nav")
    point = stage.bounding_box()
    x, y = (point["x"] + point["width"] / 2, point["y"] + point["height"] / 2)
    tap = p.touchscreen.tap if mobile else p.mouse.click
    label = "mobile" if mobile else "desktop"
    assert nav.is_visible() and nav.get_by_title("Front").is_visible()
    p.screenshot(path=out / f"{label}-start.png")
    p.wait_for_function("""() => {
      const a = +getComputedStyle(document.querySelector('.app main > nav')).opacity;
      return a > .15 && a < .8;
    }""")
    p.screenshot(path=out / f"{label}-fade.png")
    nav.wait_for(state="hidden", timeout=2100)
    assert p.locator(".app header").is_visible() and p.locator(".library").is_visible()
    assert p.locator(".studio-shortcuts" if mobile else "footer .tools").is_visible()
    assert nav.evaluate("""el => {
      const r=el.getBoundingClientRect();
      return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===window.rig;
    }"""), "hidden toolbar blocks the avatar"
    p.screenshot(path=out / f"{label}-hidden.png")
    p.mouse.move(x, y)
    p.mouse.down()
    p.mouse.move(x+55, y, steps=6)
    p.mouse.move(x, y, steps=6)
    p.mouse.up()
    p.wait_for_timeout(200)
    assert not nav.is_visible(), "orbit must not reveal toolbar"
    tap(x, y)
    nav.wait_for(state="visible", timeout=800)
    p.wait_for_timeout(250)
    assert nav.evaluate("el=>+getComputedStyle(el).opacity > 0.95")
    p.screenshot(path=out / f"{label}-back.png")
    p.wait_for_timeout(2300)
    wire = nav.get_by_title("Wireframe")
    if mobile:
        wire.tap()
    else:
        wire.click()
    assert wire.get_attribute("class") == "active"
    p.wait_for_timeout(2900)
    assert nav.evaluate("el=>+getComputedStyle(el).opacity > 0.95"), "interaction did not restart timer"
    nav.wait_for(state="hidden", timeout=3700)
    p.keyboard.press("Tab")
    nav.wait_for(state="visible", timeout=800)
    assert p.evaluate("window.rig===document.querySelector('.app main canvas') && +rig.dataset.draws>0")
    assert not errors, errors
    print("PASS Studio", label, browser.version, "fade, orbit, reveal, restart, keyboard")
    p.close()


if __name__ == "__main__":
    with sandbox() as base, sync_playwright() as pw:
        wk = os.getenv("WK_BIN")
        b = pw.webkit.launch(executable_path=wk) if wk else pw.chromium.launch(
            args=["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--disable-vulkan-surface"])
        try:
            for mobile in (True, False):
                check(b, base, mobile)
        finally:
            b.close()
