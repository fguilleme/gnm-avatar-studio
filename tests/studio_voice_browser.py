"""Run the bundled example only, in a disposable store with no speech requests."""
from demo_browser import sandbox, sync_playwright


def check(browser, base):
    p = browser.new_page(service_workers="block", viewport={"width": 1280, "height": 860})
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.set_default_timeout(12000)
    p.goto(base)
    p.wait_for_selector("canvas[data-ready=true]")
    original = p.evaluate("localStorage.current")
    for key in ("library", "face", "eyes", "hair", "makeup", "light", "pose", "motion", "export"):
        control = p.locator(f'[aria-controls="pane-{key}"]')
        assert control.get_attribute("data-help")
        control.click()
        p.locator("#pane-" + key).wait_for(state="visible")
        if key == "eyes":
            assert p.locator("button[data-iris]").count() == 7
        if key == "hair":
            assert p.locator(".cut-strip button svg").count() == 18
    p.locator("#save-look").wait_for(state="visible")
    p.goto(base + "/player?talk=1&id=" + original)
    canvas = p.locator("canvas[data-ready=true]").first
    canvas.wait_for()
    canvas.evaluate("c=>{c.dataset.probe=''}")
    p.wait_for_function("document.querySelector('canvas[data-ready=true]').sample")
    menu = p.get_by_label("Geste direct", exact=True)
    assert menu.locator("option").count() == 33
    menu.select_option("turn_left")
    p.wait_for_function("Math.abs(document.querySelector('canvas[data-ready=true]').sample[5])>20")
    p.wait_for_function("Math.abs(document.querySelector('canvas[data-ready=true]').sample[5])<10")
    assert not errors, errors
    print("PASS: tabs, help, swatches, cuts, export, gesture menu and head movement")


if __name__ == "__main__":
    with sandbox() as base, sync_playwright() as pw:
        b = pw.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        try:
            check(b, base)
        finally:
            b.close()
