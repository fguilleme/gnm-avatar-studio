"""Run from the checkout with PYTHONPATH=. after building the frontend."""

import json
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


def numeric_text(value):
    return f"{value:g}" if isinstance(value, (int, float)) else str(value)


@contextmanager
def _sandbox(*, trio=False):
    with tempfile.TemporaryDirectory(dir=out) as home, socket.socket() as sock:
        store = Path(home).resolve()
        if trio:
            install(store)
        else:
            install(store, bundles=("hazel",), include_profile=False)
            folder = next(store.glob("*/info.json")).parent
            info_path = folder / "info.json"
            info = json.loads(info_path.read_text())
            info["name"] = "Hazel"
            info["id"] = "c0ffee00000040008000000000000001"
            info_path.write_text(json.dumps(info))
            folder.rename(store / info["id"])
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


@contextmanager
def sandbox():
    """Legacy single-Hazel fixture without a saved Player profile."""
    with _sandbox(trio=False) as base:
        yield base


@contextmanager
def trio_sandbox():
    """The actual three-avatar demo fixture with saved looks and profiles."""
    with _sandbox(trio=True) as base:
        yield base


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
    style = page.get_by_label("Hairstyle", exact=True)
    page.locator('[aria-controls="pane-hair"]').click()
    expect(style).to_have_value(avatar["look"]["hair"]["style"])
    page.locator('[aria-controls="pane-makeup"]').click()
    lips = page.get_by_role("slider", name="Lips", exact=True)
    expect(lips).to_have_value(numeric_text(avatar["look"]["makeup"]["lips"]), timeout=2000)
    for angle in ("Side", "Three-quarter", "Front"):
        if angle == "Side":
            page.get_by_role("button", name=angle, exact=True).click()
        else:
            page.get_by_title(angle, exact=True).click()
        page.wait_for_timeout(500)
        page.locator("canvas").first.screenshot(path=out / (angle + ".png"))
    page.locator('[aria-controls="pane-export"]').click()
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
        preset = avatar["look"]["makeup"] if field == "makeup" else avatar["look"]["hair"]
        if saved is None:
            assert field == "makeup" and all(
                preset.get(key, 0) == 0 for key in ("lips", "cheeks", "eyes")
            )
        else:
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
    page.locator('[aria-controls="pane-makeup"]').click()
    page.get_by_role("button", name="Initial", exact=True).click()
    page.locator('[aria-controls="pane-hair"]').click()
    style.select_option("bob")
    page.reload()
    page.wait_for_selector(ready)
    page.locator('[aria-controls="pane-makeup"]').click()
    expect(lips).to_have_value("0")
    page.locator('[aria-controls="pane-hair"]').click()
    expect(style).to_have_value("bob")
    style.select_option("softBob")
    fringe = page.get_by_label("Fringe", exact=True)
    expect(fringe).to_have_value("left")
    fringe.select_option("full")
    page.reload()
    page.wait_for_selector(ready)
    page.locator('[aria-controls="pane-hair"]').click()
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


def check_trio(browser, base):
    """Exercise the real three-avatar bundle in clean Studio and Player contexts."""
    expected_names = ["Hazel mi-long", "Michèle", "Mai Li"]
    errors = []
    catalog = browser.new_context(viewport={"width": 1280, "height": 860})
    studio = catalog.new_page()
    studio.on("pageerror", lambda e: errors.append(str(e)))
    studio.set_default_timeout(20000)
    avatars = studio.request.get(base + "/api/v1/avatars").json()
    assert [item["name"] for item in avatars] == expected_names
    assert all("look" in item for item in avatars)
    first = avatars[0]
    studio.goto(base)
    studio.wait_for_selector("canvas[data-ready=true]")
    assert studio.evaluate("localStorage.current") == first["id"]
    expect(studio.locator(".tag")).to_contain_text(first["name"])
    for avatar in avatars:
        key = avatar["id"]
        studio.goto(base + "?id=" + key)
        studio.wait_for_selector("canvas[data-ready=true]")
        assert studio.evaluate("localStorage.current") == key
        studio.locator('[aria-controls="pane-hair"]').click()
        expect(studio.get_by_label("Hairstyle", exact=True)).to_have_value(
            avatar["look"]["hair"]["style"]
        )
        studio.locator('[aria-controls="pane-makeup"]').click()
        expect(studio.get_by_role("slider", name="Lips", exact=True)).to_have_value(
            numeric_text(avatar["look"]["makeup"]["lips"])
        )
    studio.close()
    catalog.close()

    clean_player = browser.new_context(
        viewport={"width": 390, "height": 844},
        is_mobile=True,
        has_touch=True,
        service_workers="block",
    )
    player = clean_player.new_page()
    player.on("pageerror", lambda e: errors.append(str(e)))
    player.set_default_timeout(20000)
    player.goto(base + "/player?talk=1")
    player.wait_for_selector("canvas[data-ready=true]")
    assert player.evaluate("localStorage.current") == first["id"]
    for avatar in avatars:
        key = avatar["id"]
        endpoint = base + f"/api/v1/avatars/{key}/profile"
        expected = json.loads((server.store / key / "profile.json").read_text())
        page = player if key == first["id"] else browser.new_context(
            viewport={"width": 390, "height": 844},
            is_mobile=True,
            has_touch=True,
            service_workers="block",
        )
        if page is not player:
            page = page.new_page()
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.set_default_timeout(20000)
        page.goto(base + "/player?talk=1&id=" + key)
        page.wait_for_selector(".talk [data-connected=true]")
        page.locator(".talktop summary").click()
        assert page.request.get(endpoint).json() == expected
        expect(page.locator("#persona")).to_have_value(expected["persona"])
        original = expected["persona"]
        changed = original + " QA"
        page.locator("#persona").fill(changed)
        for _ in range(40):
            if page.request.get(endpoint).json()["persona"] == changed:
                break
            page.wait_for_timeout(100)
        assert page.request.get(endpoint).json()["persona"] == changed
        page.locator("#persona").fill(original)
        for _ in range(40):
            if page.request.get(endpoint).json()["persona"] == original:
                break
            page.wait_for_timeout(100)
        assert page.request.get(endpoint).json()["persona"] == original
        if page is not clean_player:
            page.context.close()
    assert not errors, errors
    print("PASS: three editable avatars, first selection, looks and profile roundtrips")
    clean_player.close()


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