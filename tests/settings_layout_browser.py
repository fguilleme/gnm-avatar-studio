"""Check both control surfaces using an isolated library, no voice or web calls."""
import os
from demo_browser import sandbox, sync_playwright, out


def check(browser, base, mode):
    p = browser.new_page(viewport={"width": 390, "height": 642}, has_touch=True,
                         is_mobile=True, service_workers="block")
    p.set_default_timeout(6000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.goto(base + ("/" if mode == "studio" else "/player?talk=1"))
    p.wait_for_selector("canvas[data-ready=true]")
    p.wait_for_timeout(350)

    def exposed(item):
        return item.evaluate("""el => {
          const r=el.getBoundingClientRect();
          return r.width>0 && r.height>0 && r.bottom<=innerHeight+1 &&
            el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        }""")

    def jump(name):
        p.get_by_role("button", name=name, exact=True).tap()
        p.wait_for_timeout(150)
        assert p.get_by_role("button", name=name, exact=True).get_attribute("aria-current") == "location", name
        p.screenshot(path=out / f"{mode}-{name}.png")

    if mode == "studio":
        assert exposed(p.locator(".library-row .item").first), "library below fold"
        jump("Look")
        hair = p.get_by_text("Hair Studio", exact=True)
        assert exposed(hair)
        hair.tap()
        p.get_by_label("Hairstyle", exact=True).select_option("bob")
        jump("Motion")
        assert exposed(p.locator(".presets button").first)
        p.locator(".presets button").nth(1).tap()
        jump("Speech")
        assert exposed(p.locator(".lab > summary"))
        p.locator(".lab > summary").tap()
        assert p.locator(".lab").evaluate("d=>d.open")
        jump("Look")
        assert p.get_by_label("Hairstyle", exact=True).input_value() == "bob"
        assert exposed(p.locator("canvas").first)
        jump("Library")
        assert exposed(p.locator(".library-row .item").first)
        assert p.locator(".presets .active").inner_text() == "Happy"
    else:
        p.wait_for_selector(".talk [data-connected=true]")
        title = p.locator(".talktop summary")
        title.tap()
        persona = p.get_by_label("Persona", exact=True)
        assert persona.count() == 1
        assert persona.evaluate("""el => {
          const group = el.closest('#settings-Voice');
          const previous = el.closest('.talk-model').previousElementSibling;
          return !!group && !!previous?.querySelector('select[aria-label="Voice"]');
        }"""), "Persona should follow the voice selector in Voice"
        for name in ("Avatar", "TTS engine", "Voice", "Persona", "Captions"):
            assert exposed(p.get_by_label(name, exact=True)), name + " below fold"
        initial = persona.bounding_box()
        assert initial["height"] >= 118, initial
        grip = p.get_by_role("separator", name="Resize persona")
        assert exposed(grip)
        box = grip.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        p.screenshot(path=out / "persona-default.png")
        if browser.browser_type.name == "chromium":
            cdp = p.context.new_cdp_session(p)
            for event, dy in [("touchStart", 0), ("touchMove", 30), ("touchMove", 60), ("touchEnd", None)]:
                points = [] if dy is None else [{"x": x, "y": y + dy}]
                cdp.send("Input.dispatchTouchEvent", {"type": event, "touchPoints": points})
            cdp.detach()
        else:
            p.mouse.move(x, y)
            p.mouse.down()
            p.mouse.move(x, y + 65, steps=6)
            p.mouse.up()
        p.wait_for_timeout(100)
        assert persona.bounding_box()["height"] >= initial["height"] + 55
        grip.press("ArrowUp")
        assert persona.bounding_box()["height"] < initial["height"] + 60
        persona.fill("Astronome")
        p.get_by_role("button", name="Expand persona").tap()
        editor = p.get_by_role("dialog").get_by_role("textbox")
        assert editor.input_value() == "Astronome"
        assert editor.bounding_box()["width"] > initial["width"] + 50
        assert editor.bounding_box()["height"] > initial["height"] * 2
        editor.fill("Astronome\nParle en français.")
        p.screenshot(path=out / "expanded.png")
        p.get_by_role("button", name="Done", exact=True).tap()
        assert not editor.is_visible() and persona.input_value() == "Astronome\nParle en français."
        p.get_by_role("button", name="Expand persona").tap()
        p.keyboard.press("Escape")
        assert not editor.is_visible() and p.locator(".talktop details").evaluate("d=>d.open")
        jump("Motion")
        assert exposed(p.get_by_label("Presence"))
        p.get_by_label("Presence").select_option("expressive")
        jump("Chat")
        assert exposed(p.get_by_label("Conversation model", exact=True))
        p.get_by_label("Web search", exact=True).select_option("manual")
        jump("Voice")
        assert exposed(p.get_by_label("Avatar", exact=True))
        assert p.get_by_label("Presence").input_value() == "expressive"
        assert p.get_by_label("Web search", exact=True).input_value() == "manual"
        p.keyboard.press("Escape")
        assert not p.locator(".talktop details").evaluate("d=>d.open")
        title.tap()
    for w,h in [(320,568),(390,642),(390,844),(844,390),(1024,740),(1366,820)]:
        p.set_viewport_size(dict(width=w, height=h))
        p.wait_for_timeout(230)
        if mode == "studio" and (w <= 840 or h <= 480):
            jump("Library")
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
        for e in p.locator("aside, .talk-options, .studio-shortcuts, .settings-jump").all():
            assert e.evaluate("el=>el.scrollWidth<=el.clientWidth+1"), (w,e.get_attribute("class"))
        if mode == "player":
            assert exposed(p.locator(".talktop summary"))
            if w >= 1280:
                assert p.locator(".talktop details").bounding_box()["x"] > w * 0.7
            assert exposed(p.get_by_label("Interrupt", exact=True))
        p.screenshot(path=out / f"{mode}-{w}.png")
    assert not errors, errors
    print("PASS", mode, browser.version)
    p.close()


if __name__ == "__main__":
    with sandbox() as base, sync_playwright() as pw:
        wk = os.getenv("WK_BIN")
        browser = (pw.webkit.launch(executable_path=wk) if wk else pw.chromium.launch(
            args=["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--disable-vulkan-surface"]))
        try:
            for mode in ("studio", "player"):
                check(browser, base, mode)
        finally:
            browser.close()
