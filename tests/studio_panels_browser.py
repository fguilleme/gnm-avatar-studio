"""Check Studio panels across library updates in a disposable Hazel store."""

import os

from demo_browser import out, sandbox, sync_playwright
from playwright.sync_api import expect


def check(browser, base):
    p = browser.new_page(
        viewport={"width": 393, "height": 770},
        is_mobile=True,
        has_touch=True,
        service_workers="block",
    )
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.set_default_timeout(20000)
    p.goto(base)
    p.wait_for_selector("canvas[data-ready=true]")
    original = p.evaluate("localStorage.current")
    history = {}

    def panels(step):
        counts = [
            p.get_by_text(text, exact=True).count()
            for text in (
                "Identity comparison",
                "Morphology",
                "Makeup",
                "Hair Studio",
                "Save appearance to avatar",
            )
        ]
        history[step] = counts
        print(step, counts, "rows", p.locator(".library-row").count(), flush=True)

    def rename(old, new):
        p.get_by_role("button", name="Rename " + old, exact=True).tap()
        p.locator(".rename-form input").fill(new)
        p.get_by_role("button", name="Save name", exact=True).tap()
        expect(p.locator(".tag")).to_contain_text(new)
        panels("rename " + new)

    panels("initial")
    rename("Hazel", "Zoé")
    rename("Zoé", "Léa")
    assert p.evaluate("localStorage.current") == original
    assert p.locator(".library-row").count() == 1
    p.locator("section.identity").first.evaluate(
        "e => e.scrollIntoView({block:'start',behavior:'instant'})"
    )
    p.screenshot(path=out / "before-copy.png")
    p.get_by_text("Morphology", exact=True).last.tap()
    p.get_by_label("Copy name").last.fill("Iris")
    with p.expect_response(
        lambda r: r.url.endswith("/save"), timeout=60000
    ) as response:
        p.get_by_text("Save edited copy", exact=True).last.tap()
    assert response.value.ok, response.value.status
    expect(p.locator(".tag")).to_contain_text("Iris")
    panels("create")
    rename("Iris", "Rose")
    for name in ("Léa", "Rose", "Léa"):
        p.get_by_role("button", name=name, exact=True).tap()
        expect(p.locator(".tag")).to_contain_text(name)
        panels("select " + name + str(len(history)))
    assert p.evaluate("localStorage.current") == original
    assert p.locator(".library-row").count() == 2
    assert len(p.request.get(base + "/api/v1/avatars").json()) == 2
    p.wait_for_selector("canvas[data-ready=true]")
    p.locator("section.identity > details").evaluate_all(
        "els => els.forEach(e => e.open = false)"
    )
    p.locator("section.identity").first.evaluate(
        "e => e.scrollIntoView({block:'start',behavior:'instant'})"
    )
    p.screenshot(path=out / "after.png")
    assert not errors, errors
    assert all(c == [1, 1, 1, 1, 1] for c in history.values()), history
    print("PASS", browser.version)
    p.close()


if __name__ == "__main__":
    with sandbox() as base, sync_playwright() as pw:
        wk = os.getenv("WK_BIN")
        browser = (
            pw.webkit.launch(executable_path=wk)
            if wk
            else pw.chromium.launch(
                args=[
                    "--use-angle=vulkan",
                    "--enable-features=Vulkan",
                    "--ignore-gpu-blocklist",
                    "--disable-vulkan-surface",
                ]
            )
        )
        check(browser, base)
        browser.close()
