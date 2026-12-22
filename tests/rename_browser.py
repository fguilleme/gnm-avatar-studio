"""Exercise the shared name in a disposable Hazel library, never the live one."""

import json
import os
import shutil
from hashlib import sha256

from demo_browser import out, sandbox, server, sync_playwright
from playwright.sync_api import expect


def check(browser, base):
    page = browser.new_page(
        viewport={"width": 390, "height": 642},
        is_mobile=True,
        has_touch=True,
        service_workers="block",
    )
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    (avatar,) = page.request.get(base + "/api/v1/avatars").json()
    key = avatar["id"]
    model = server.store / key / "avatar.glb"
    original = sha256(model.read_bytes()).digest()
    page.goto(base)
    page.wait_for_selector("canvas[data-ready=true]")
    page.evaluate("key => localStorage.setItem('conversation:' + key, 'keep')", key)
    pencil = page.get_by_role("button", name="Rename Hazel", exact=True)
    expect(pencil).to_be_visible()
    pencil.tap()
    field = page.get_by_role("textbox", name="Avatar name", exact=True)
    expect(field).to_be_focused()
    expect(field).to_have_value("Hazel")
    field.fill("  ")
    save = page.get_by_role("button", name="Save name", exact=True)
    expect(save).to_be_disabled()
    field.press("Escape")
    expect(pencil).to_be_visible()
    pencil.tap()
    field.fill("  Éloïse  ")
    page.locator(".library-row").screenshot(path=out / "editing.png")
    assert page.locator(".library-row").evaluate("e => e.scrollWidth <= e.clientWidth")
    field.press("Enter")
    expect(page.locator(".tag")).to_contain_text("Éloïse")
    again = page.get_by_role("button", name="Rename Éloïse", exact=True)
    expect(again).to_be_visible()
    page.locator(".library-row").screenshot(path=out / "saved.png")
    assert page.evaluate("localStorage.current") == key
    assert (
        page.evaluate("k => localStorage.getItem('conversation:' + k)", key) == "keep"
    )
    page.reload()
    again.tap()
    field.fill("Léa")
    save.tap()
    expect(page.locator(".tag")).to_contain_text("Léa")
    assert page.request.get(base + "/api/v1/avatars").json() == [
        {**avatar, "name": "Léa"}
    ]
    assert sha256(model.read_bytes()).digest() == original
    page.close()
    player = browser.new_page(service_workers="block")
    player.on("pageerror", lambda e: errors.append(str(e)))
    player.goto(base + "/player?talk=1&id=" + key)
    player.wait_for_selector("canvas[data-ready=true]")
    player.locator(".talktop summary").click()
    select = player.get_by_label("Avatar", exact=True)
    expect(select).to_have_value(key)
    expect(select.locator("option:checked")).to_have_text("Léa")
    player.close()

    # A second avatar can take the old demo name without becoming the demo.
    other = server.store / ("1" * 32)
    shutil.copytree(model.parent, other)
    (other / "info.json").write_text(
        json.dumps({**avatar, "id": other.name, "name": "Other"})
    )
    desktop = browser.new_page(
        viewport={"width": 1280, "height": 860}, service_workers="block"
    )
    desktop.on("pageerror", lambda e: errors.append(str(e)))
    desktop.goto(base + "/?id=" + key)
    desktop.wait_for_selector("canvas[data-ready=true]")
    desktop.get_by_role("button", name="Rename Other").click()
    desktop.locator(".rename-form input").fill("Hazel")
    desktop.get_by_role("button", name="Save name").click()
    expect(desktop.get_by_role("button", name="Rename Hazel")).to_be_visible()
    expect(desktop.locator(".tag")).to_contain_text("Léa")
    assert desktop.evaluate("localStorage.current") == key
    desktop.locator(".library").screenshot(path=out / "desktop.png")
    desktop.goto(base + "/player?talk=1&demo=1")
    desktop.wait_for_selector("canvas[data-ready=true]")
    expect(desktop.locator("section strong")).to_contain_text("Léa")
    # Select the other ID from Player, despite the bundled portrait's ID
    # and despite this second avatar now having the bundled one's name.
    desktop.get_by_text("Back to Player").click()
    desktop.wait_for_selector("canvas[data-ready=true]")
    desktop.locator(".talktop summary").click()
    desktop.get_by_label("Avatar", exact=True).select_option(other.name)
    simulation = desktop.get_by_role("link", name="Expression studio · simulation")
    if not simulation.is_visible():
        desktop.locator(".talktop summary").click()
    expect(simulation).to_have_attribute("href", "/player?talk=1&demo=1&id=" + other.name)
    desktop.evaluate("key => localStorage.current=key", key)
    simulation.click()
    desktop.wait_for_selector("canvas[data-ready=true]")
    expect(desktop.locator("section strong")).to_contain_text("Hazel", timeout=2300)
    assert desktop.evaluate("localStorage.current") == other.name
    desktop.goto(base + "/player?talk=1&demo=1")
    desktop.wait_for_selector("canvas[data-ready=true]")
    expect(desktop.locator("section strong")).to_contain_text("Hazel")
    desktop.evaluate("key => localStorage.current=key", key)
    desktop.get_by_text("Back to Player").click()
    desktop.wait_for_selector("canvas[data-ready=true]")
    desktop.locator(".talktop summary").click()
    expect(desktop.get_by_label("Avatar", exact=True)).to_have_value(other.name)
    desktop.close()
    assert not errors, errors
    print(
        "PASS",
        browser.version,
        "cancel, validation, Enter, tap, reload, identity, GLB, fresh Player",
    )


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
