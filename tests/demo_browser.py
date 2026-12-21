"""Run from the checkout with PYTHONPATH=. after building the frontend."""

import os
import socket
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import uvicorn
from playwright.sync_api import sync_playwright, expect
from backend import app as server
from deploy.sample import install

out = Path(os.getenv("QA_OUT", "evidence/demo-check"))
out.mkdir(parents=True, exist_ok=True)


@contextmanager
def sandbox():
    with tempfile.TemporaryDirectory(dir=out) as home, socket.socket() as sock:
        store = Path(home).resolve()
        install(store)
        server.store = store
        server.dist = Path(os.environ.get("QA_DIST", "frontend/dist")).resolve()
        static = server.app.routes[-1].app
        static.directory = str(server.dist)
        static.all_directories = [str(server.dist)]
        sock.bind(("127.0.0.1", 0))
        service = uvicorn.Server(uvicorn.Config(server.app, log_level="warning"))
        thread = threading.Thread(
            target=service.run, kwargs={"sockets": [sock]}, daemon=True
        )
        thread.start()
        try:
            for _ in range(100):
                if service.started:
                    break
                time.sleep(0.05)
            assert service.started
            yield f"http://127.0.0.1:{sock.getsockname()[1]}"
        finally:
            service.should_exit = True
            thread.join(6)
            assert not thread.is_alive()


def check(browser, base):
    page = browser.new_page(viewport={"width": 1280, "height": 860})
    page.set_default_timeout(15000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    (avatar,) = page.request.get(base + "/api/v1/avatars").json()
    key = avatar["id"]
    ready = "canvas[data-ready=true]"
    with page.expect_response(lambda r: key + "/avatar.glb" in r.url) as response:
        page.goto(base)
    assert response.value.ok
    page.wait_for_selector(ready)
    assert page.evaluate("localStorage.current") == key
    page.wait_for_timeout(500)
    page.screenshot(path=out / "studio.png")
    page.get_by_text("Hair Studio", exact=True).click()
    style = page.get_by_label("Hairstyle", exact=True)
    expect(style).to_have_value(avatar["hair_fit"]["settings"]["style"])
    page.get_by_text("Makeup", exact=True).click()
    lips = page.get_by_label("Lips", exact=True)
    expect(lips).to_have_value(str(avatar["makeup"]["lips"]), timeout=2000)
    for angle in ("Side", "Three-quarter", "Front"):
        if angle == "Side":
            page.get_by_role("button", name=angle, exact=True).click()
        else:
            page.get_by_title(angle, exact=True).click()
        page.wait_for_timeout(500)
        page.locator("canvas").first.screenshot(path=out / (angle + ".png"))
    with page.expect_download() as grab:
        page.get_by_role("button", name="Styled GLB", exact=True).click()
    grab.value.save_as(out / "Hazel.glb")
    page.get_by_role("button", name="Save offline", exact=True).click()
    page.wait_for_function("localStorage.pin === localStorage.current")
    for field in ("groom", "makeup"):
        saved = page.evaluate(
            "field => JSON.parse(localStorage.getItem(field + ':' + localStorage.pin))",
            field,
        )
        preset = (
            avatar["makeup"] if field == "makeup" else avatar["hair_fit"]["settings"]
        )
        assert preset.items() <= saved.items()
    page.evaluate("navigator.serviceWorker.ready")
    page.context.set_offline(True)
    page.goto(base + "/player")
    page.wait_for_selector(ready)
    page.wait_for_timeout(650)
    page.screenshot(path=out / "offline.png")
    page.context.set_offline(False)
    page.goto(base)
    page.wait_for_selector(ready)
    page.get_by_text("Makeup", exact=True).click()
    page.get_by_role("button", name="No makeup", exact=True).click()
    page.get_by_text("Hair Studio", exact=True).click()
    style.select_option("bob")
    page.reload()
    page.wait_for_selector(ready)
    page.get_by_text("Makeup", exact=True).click()
    expect(lips).to_have_value("0")
    page.get_by_text("Hair Studio", exact=True).click()
    expect(style).to_have_value("bob")
    style.select_option("softBob")
    fringe = page.get_by_label("Fringe", exact=True)
    expect(fringe).to_have_value("left")
    fringe.select_option("full")
    page.reload()
    page.wait_for_selector(ready)
    page.get_by_text("Hair Studio", exact=True).click()
    expect(style).to_have_value("softBob")
    expect(fringe).to_have_value("full")
    for value in ("right", "curtain", "none"):
        fringe.select_option(value)
        expect(fringe).to_have_value(value)
    page.close()
    player = browser.new_page(
        viewport={"width": 390, "height": 844},
        is_mobile=True,
        has_touch=True,
        device_scale_factor=2,
    )
    player.on("pageerror", lambda e: errors.append(str(e)))
    player.goto(base + "/player?talk=1")
    player.wait_for_selector(ready)
    assert player.evaluate("localStorage.current") == key
    player.wait_for_timeout(800)
    player.screenshot(path=out / "player.png")
    assert not errors, errors
    print(
        "PASS: Hazel, Studio, styled export, offline Player, overrides, fresh mobile Player"
    )
    player.close()


if __name__ == "__main__":
    with sandbox() as base, sync_playwright() as pw:
        browser = pw.chromium.launch(
            args=[
                "--use-angle=vulkan",
                "--enable-features=Vulkan",
                "--ignore-gpu-blocklist",
                "--disable-vulkan-surface",
            ]
        )
        check(browser, base)
        browser.close()
