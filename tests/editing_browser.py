"""Run only on a disposable two-avatar Studio. QA_SAVE=1 also tests a real PUT."""

from pathlib import Path
import os
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

url = os.environ["STUDIO_URL"].rstrip("/")
assert (
    urlparse(url).hostname in ("localhost", "127.0.0.1") and urlparse(url).port != 17821
)
out = Path(os.getenv("QA_OUT", "evidence/editing"))
out.mkdir(parents=True, exist_ok=True)
errors = []
writes = []


def probe(t):
    c = t.locator("canvas[data-ready=true]").first
    c.wait_for()
    c.evaluate('c=>{c.dataset.probe=""}')
    t.wait_for_function(
        'document.querySelector("canvas[data-ready=true]")?.renderedLook'
    )
    t.evaluate(
        "()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))"
    )
    return c.evaluate("c=>c.renderedLook")


def button(t, name):
    return t.get_by_role("button", name=name, exact=True)


def check_fit(t):
    assert t.evaluate(
        'document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("header button,header a")].every(b=>b.getBoundingClientRect().right<=innerWidth)'
    )


with sync_playwright() as pw:
    b = pw.chromium.launch(
        args=[
            "--use-angle=vulkan",
            "--enable-features=Vulkan",
            "--ignore-gpu-blocklist",
            "--disable-vulkan-surface",
        ]
    )
    ctx = b.new_context(viewport=dict(width=1450, height=900), has_touch=True)
    ctx.on("page", lambda tab: tab.on("pageerror", lambda e: errors.append(str(e))))
    ctx.on(
        "request",
        lambda r: (
            writes.append((r.method, r.url.split("/")[-1]))
            if r.method not in ("GET", "HEAD")
            else None
        ),
    )
    ctx.set_default_timeout(18000)

    def library():
        return ctx.request.get(url + "/api/v1/avatars").json()

    avatars = library()
    assert len(avatars) == 2
    page = ctx.new_page()
    trials = []
    page.goto(url + "/?id=" + avatars[0]["id"])
    for i, a in enumerate(avatars):
        key = a["id"]
        name = a["name"]
        print(name, flush=True)
        if i:
            page.set_viewport_size(dict(width=390, height=844))
            button(page, name).tap()
        page.locator(".tag").get_by_text(name, exact=False).wait_for()
        page.wait_for_function(
            'document.querySelector("canvas[data-ready=true]")?.dataset.draws'
        )
        initial = probe(page)
        assert initial["light"] == a["look"]["light"]
        assert not button(page, "Undo edit").is_enabled()
        check_fit(page)
        page.screenshot(path=out / f"{i}-studio.png")
        camera = page.locator("canvas[data-ready=true]").first
        targets = {}
        for zone in ("Face", "Eyes", "Mouth", "Hair", "Overview"):
            control = page.locator("main").get_by_role("button", name=zone, exact=True)
            if i:
                control.tap()
            else:
                control.press("Enter")
            page.wait_for_timeout(480)
            targets[zone] = camera.evaluate("c=>c.cameraView")
            assert probe(page)["eyes"] == initial["eyes"]
            page.screenshot(path=out / f"{i}-{zone}.png")
        print("Camera", {k: [round(x, 4) for x in v[2:]] for k, v in targets.items()})
        assert all(abs(v[3]) < 0.05 for v in targets.values())
        assert targets["Hair"][4] > targets["Face"][4]
        assert targets["Overview"][2] > targets["Face"][2]
        assert targets["Eyes"][4] > targets["Mouth"][4]
        assert targets["Eyes"][2] < targets["Overview"][2]
        assert targets["Mouth"][2] < targets["Face"][2]
        assert not button(page, "Undo edit").is_enabled()
        camera.hover()
        page.mouse.wheel(0, -180)
        page.wait_for_timeout(400)
        assert camera.evaluate("c=>c.cameraView[2]") != targets["Overview"][2]
        if os.getenv("QA_SHAPE") and i == 0:
            page.get_by_text("Morphology", exact=True).click()
            page.get_by_label("Morphology presets").select_option(label="Narrow jaw")
            page.locator("canvas[data-edited=true]").wait_for(timeout=90000)
            print("rebound")
        assert button(page, "Skin materials").count() == 0
        before = probe(page)
        preset = ["Soft portrait", "Neutral light"][i]
        button(page, preset).click()
        after = probe(page)
        assert before["light"] != after["light"] and after["skin"]["mode"] == "a"
        assert all(
            after[k] == before[k]
            for k in before
            if k not in ["light", "exposure", "reflection"]
        )
        page.screenshot(path=out / f"{i}-light.png")
        page.keyboard.press("Control+z")
        assert probe(page) == before
        page.keyboard.press("Control+y")
        assert probe(page) == after
        button(page, "Undo edit").click()
        assert probe(page) == before
        page.keyboard.press("Meta+Shift+z")
        assert probe(page) == after
        if not i:
            page.get_by_text("Portrait lighting", exact=True).click()
            slider = page.get_by_label("Exposure", exact=True)
            slider.scroll_into_view_if_needed()
            box = slider.bounding_box()
            x = box["x"]
            y = box["y"] + box["height"] / 2
            page.mouse.move(x + 18, y)
            page.mouse.down()
            page.mouse.move(x + box["width"] * 0.85, y, steps=10)
            page.mouse.up()
            assert probe(page) != after
            page.keyboard.press("Meta+z")
            assert probe(page) == after
            text = page.get_by_label("Copy name", exact=True)
            if not text.is_visible():
                page.get_by_text("Morphology", exact=True).click()
            text.fill("Disposable")
            text.press("Control+z")
            assert probe(page) == after
        button(page, name).click()
        assert probe(page) == after, "Reselecting current avatar dropped edits"
        saved = ctx.new_page()
        saved.goto(url + "/player?id=" + key)
        ordinary = probe(saved)
        assert ordinary["light"] == a["look"]["light"] and not ordinary["edited"]
        saved.close()
        with ctx.expect_page() as popup:
            button(page, "Try in conversation").tap()
        trial = popup.value
        trial.locator(".talktop small[data-connected=true]").wait_for()
        if i:
            trial.set_viewport_size(dict(width=390, height=844))
        assert probe(trial) == after
        assert after["reflection"] == after["light"]["reflection"] / 100
        assert after["exposure"] == after["light"]["exposure"] / 100
        assert after["vertices"] == ordinary["vertices"] or after["edited"]
        if after["edited"]:
            assert after["vertices"] != ordinary["vertices"]
        trial.screenshot(path=out / f"{i}-trial.png")
        trials.append((trial, after))
        print(
            "saved / rendered draft",
            ordinary["light"],
            after["light"],
            "edited",
            after["edited"],
        )
    for trial, look in trials:
        assert probe(trial) == look
    first = trials[0][0]
    first.goto(first.url.replace(avatars[0]["id"], avatars[1]["id"]))
    first.get_by_text("Draft unavailable", exact=False).wait_for()
    first.close()
    second = trials[1][0]
    missing = ctx.new_page()
    missing.goto(second.url)
    missing.get_by_text("Draft unavailable", exact=False).wait_for()
    missing.close()
    button(second, "Close draft").click()
    page.bring_to_front()
    assert probe(page) == trials[1][1]
    button(page, avatars[0]["name"]).click()
    page.wait_for_function(
        'document.querySelector("canvas[data-ready=true]")?.dataset.draws'
    )
    assert probe(page) == trials[0][1]
    button(page, "Undo edit").click()
    assert probe(page)["light"] == avatars[0]["look"]["light"]
    button(page, "Redo edit").click()
    assert probe(page) == trials[0][1]
    assert avatars == library()
    assert all(kind == "POST" and path == "preview" for kind, path in writes), writes
    print("parallel, missing, mismatch, return, isolation OK; writes:", writes)
    if os.getenv("QA_SAVE") == "1":
        with page.expect_response(
            lambda r: r.url.endswith("/look") and r.request.method == "PUT"
        ) as response:
            button(page, "Save appearance to avatar").click()
        assert response.value.ok, response.value.text()[:100]
        key = avatars[0]["id"]
        page.get_by_text("Saved to avatar.", exact=False).wait_for()

        def dirty():
            return page.evaluate('id=>localStorage.getItem("lookDirty:"+id)', key)

        assert not dirty()
        button(page, "Undo edit").click()
        assert dirty()
        button(page, "Redo edit").click()
        assert not dirty()
        assert library()[0]["look"]["revision"] == avatars[0]["look"]["revision"] + 1
        print("save and dirty checkpoint OK")
    assert not errors, errors
    b.close()
