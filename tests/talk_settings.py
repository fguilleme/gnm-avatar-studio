"""Use a disposable library: panel actions now persist on the server."""

import os
from pathlib import Path
from unittest.mock import patch
from demo_browser import sandbox, sync_playwright
from backend import speech_api, voice
from deploy.tts import FISH

out = Path(os.getenv("QA_OUT", "evidence/talk-settings"))
out.mkdir(parents=True, exist_ok=True)
flags = [
    "--use-angle=vulkan",
    "--enable-features=Vulkan",
    "--ignore-gpu-blocklist",
    "--disable-vulkan-surface",
    "--no-proxy-server",
]
with (
    patch.dict(os.environ, GNM_TTS_DEFAULT="qwen"),
    patch.object(speech_api, "REMOTE_TTS", FISH),
    patch.object(voice, "FISH_VOICES", {"Nova": None}),
    sandbox() as base,
    sync_playwright() as pw,
):
    browser = pw.chromium.launch(args=flags)
    errors = []
    for w, h in [(360, 460), (390, 642), (390, 844), (1280, 800)]:
        page = browser.new_page(
            viewport=dict(width=w, height=h),
            has_touch=True,
            is_mobile=w < 500,
            service_workers="block",
        )
        page.set_default_timeout(6500)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/player?talk=1&id=" + "0" * 31 + "1")
        page.wait_for_selector("canvas[data-ready=true]")
        page.wait_for_selector(".talk [data-connected=true]")
        details = page.locator(".talktop details")
        title = details.locator("summary")
        nav = page.locator("nav.inTalk")

        def opened():
            return details.evaluate("d=>d.open")

        def tap_head():
            page.touchscreen.tap(w // 4, h // 2)

        page.wait_for_timeout(300)
        title.tap()
        assert opened()
        model = page.get_by_label("Conversation model", exact=True)
        if model.is_enabled():
            model.select_option("polystrata")
        fast = page.get_by_role("checkbox", name="Low latency")
        fast.wait_for()
        engine = page.get_by_label("TTS engine", exact=True)
        original = engine.input_value()
        assert fast.is_checked(), "Low latency should be on by default"
        for value in ("qwen", "fish"):
            if not engine.locator(f'option[value="{value}"]').count():
                continue
            if value != engine.input_value():
                engine.select_option(value)
            hint = page.get_by_text("Starts audio before validation")
            hint.scroll_into_view_if_needed()
            page.screenshot(path=out / f"voice-{value}-{w}-{h}.png")
            # The panel can fit while individual flex items collapse to their borders.
            assert hint.evaluate("""el => {
              const r = el.getBoundingClientRect();
              const voice = document.querySelector('select[aria-label="Voice"]');
              return r.width >= voice.closest('label').clientWidth - 1 &&
                el.scrollWidth <= el.clientWidth + 1;
            }"""), (value, w, hint.bounding_box())
            if value == "fish":
                tags = page.get_by_role("checkbox", name="Expressive Fish")
                assert not tags.is_checked()
                tags.tap()
                assert tags.is_checked()
                tags.tap()
            for label in page.locator('#settings-Voice label:has(input[type=checkbox])').all():
                assert label.evaluate("""el => [el, ...el.querySelectorAll('span')]
                  .every(part => part.scrollWidth <= part.clientWidth + 1)"""), label.inner_text()
        if engine.input_value() != original:
            engine.select_option(original)
        fast.uncheck()
        assert not fast.is_checked()
        fast.check()
        angle = page.get_by_label("Angle", exact=True)
        angle.fill("25")
        assert opened()
        details.locator(".talk-options").evaluate("d=>d.scrollTop=d.scrollHeight")
        page.wait_for_timeout(150)
        page.screenshot(path=out / f"open-{w}-{h}.png")
        print(
            w,
            h,
            "title",
            title.bounding_box(),
            "panel",
            details.bounding_box(),
            flush=True,
        )
        tap_head()
        page.wait_for_timeout(150)
        assert not opened(), "tapping avatar did not close settings"
        assert (
            not title.is_visible()
            and not nav.is_visible()
            and not page.locator(".fps").is_visible()
        )
        assert (
            page.get_by_role("button", name="Hands-free").is_visible()
            and page.locator(".talktop [data-connected]").is_visible()
        )
        page.screenshot(path=out / f"hidden-{w}-{h}.png")
        tap_head()
        assert title.is_visible() and nav.is_visible() and not opened()
        title.tap()
        assert angle.input_value() == "25"
        details.locator(".talk-options").evaluate("d=>d.scrollTop=d.scrollHeight")
        page.wait_for_timeout(100)
        assert "Close" in title.inner_text()
        assert title.bounding_box()["y"] >= details.bounding_box()["y"]
        title.tap()
        assert not opened()
        title.tap()
        page.keyboard.press("Escape")
        assert not opened()
        title.tap()
        page.get_by_label("Message", exact=True).tap()
        assert not opened()
        page.get_by_label("Message", exact=True).blur()
        page.mouse.move(w // 4, h // 2)
        page.mouse.down()
        page.mouse.move(w // 4 + 60, h // 2, steps=6)
        page.mouse.up()
        assert title.is_visible() and nav.is_visible(), "orbit should not hide controls"
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert page.locator("canvas").evaluate(
            "c=>c.getContext('webgl2').getError()===0"
        )
        print(
            "OK",
            w,
            h,
            page.evaluate('document.querySelector("script[type=module]").src'),
        )
        page.close()
    assert not errors, errors
    browser.close()