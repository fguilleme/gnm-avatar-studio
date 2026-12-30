import os, json, pathlib
from playwright.sync_api import sync_playwright

url = os.getenv("STUDIO_URL", "http://127.0.0.1:17968")
out = pathlib.Path(os.getenv("QA_OUT", "evidence"))
out.mkdir(exist_ok=True, parents=True)
writes = []
errors = []
pw = sync_playwright().start()
b = pw.chromium.launch(
    args=[
        "--use-angle=vulkan",
        "--no-proxy-server",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
        "--disable-vulkan-surface",
        *(
            ["--host-resolver-rules=" + os.environ["QA_RESOLVE"]]
            if os.getenv("QA_RESOLVE")
            else []
        ),
    ]
)
ctx = b.new_context(
    viewport=dict(width=1500, height=930), has_touch=True, service_workers="block"
)
ctx.on("page", lambda p: p.on("pageerror", lambda e: errors.append(str(e))))
ctx.on(
    "request",
    lambda r: (
        writes.append((r.method, r.url.split("?")[0]))
        if r.method not in ["GET", "HEAD"]
        else None
    ),
)
p = ctx.new_page()
p.set_default_timeout(12000)


def probe(page, sel="canvas[data-ready=true]"):
    c = page.locator(sel).first
    c.wait_for()
    c.evaluate('c=>{c.dataset.probe=""}')
    page.wait_for_function("(s)=>document.querySelector(s)?.renderedLook", arg=sel)
    return c.evaluate("c=>c.renderedLook")


def button(parent, n):
    return parent.get_by_role("button", name=n, exact=True)


for i, folder in enumerate(sorted(pathlib.Path("avatars").glob("*/look.json"))):
    id = folder.parent.name
    name = json.loads((folder.parent / "info.json").read_text())["name"]
    p.goto(url + "/?id=" + id + os.getenv("QA_QUERY", ""))
    saved = probe(p)["hair"]
    print(name, saved["style"], flush=True)
    p.get_by_text("Hair Studio", exact=True).click()
    if os.getenv("QA_LONG"):
        name += "-long"
        p.get_by_label("Hairstyle", exact=True).select_option("long")
        p.wait_for_timeout(500)
    p.get_by_text("Scissors", exact=True).click()
    d = p.locator("dialog[open]")
    d.wait_for()
    sel = "dialog canvas[data-ready=true]"
    first = probe(p, sel)
    print(
        "effective",
        [(k, bool(first.get("detail", {}).get(k))) for k in ("physicsE", "f", "g")],
    )
    c = d.locator("canvas").first
    trace = d.locator(".trace")
    box = trace.bounding_box()
    x = box["x"] + box["width"] / 2
    y = box["y"]
    print(box)

    def wait():
        p.wait_for_timeout(350)

    def current():
        return c.evaluate("c=>c.renderedLook.hair.sculpt")

    def shot(tag):
        p.mouse.move(1, 1)
        wait()
        c.screenshot(path=out / f"{name}-{tag}.png")

    def action(n):
        button(d, n).click()
        wait()

    def stroke(dx, dy, delta, tag, touch=False):
        old = current()
        X = x + dx
        Y = y + dy
        p.mouse.move(X, Y)
        wait()
        dots = trace.locator("circle").count() - 1
        print(tag, dots, errors, flush=True)
        assert dots > 0
        if tag == "Side-cut":
            d.screenshot(path=out / f"{name}-target.png")
        if touch:
            cd = ctx.new_cdp_session(p)
            for event, pt in [
                ("touchStart", X),
                ("touchMove", X + delta),
                ("touchEnd", None),
            ]:
                cd.send(
                    "Input.dispatchTouchEvent",
                    dict(
                        type=event, touchPoints=[] if pt is None else [dict(x=pt, y=Y)]
                    ),
                )
            cd.detach()
        else:
            p.mouse.down()
            p.mouse.move(X + delta, Y, steps=6)
            p.mouse.up()
        shot(tag)
        new = current()
        assert new != old, (tag, d.inner_text(), errors)
        action("Undo")
        assert current() == old
        action("Redo")
        assert current() == new
        (out / f"{name}-{tag}.json").write_text(json.dumps(new))
        return new

    wait()
    shot("Front-before")
    assert not current()
    action("Orbit")
    a = c.evaluate("c=>c.cameraView")
    p.mouse.move(x, y + 230)
    p.mouse.down()
    p.mouse.move(x + 90, y + 230, steps=3)
    p.mouse.up()
    p.mouse.wheel(0, -100)
    wait()
    z = c.evaluate("c=>c.cameraView")
    assert z[0] != a[0] and z[2] != a[2]
    action("Scissors")
    for view in ["Side", "Back"]:
        action(view)
        shot(view + "-before")
        action("Scissors")
        cut = stroke(-58, 265, 118, view + "-cut")
        action("Comb")
        final = stroke(25, 198, 85, view + "-comb", view == "Back")
        action("Before")
        assert not current()
        action("After")
        assert current() == final
    action("Front")
    shot("Front-after")
    action("Apply")
    wait()
    assert probe(p)["hair"]["sculpt"] == final
    button(p, "Undo edit").click()
    wait()
    assert probe(p)["hair"]["sculpt"] == cut
    button(p, "Redo edit").click()
    wait()
    assert probe(p)["hair"]["sculpt"] == final
    regular = ctx.new_page()
    regular.goto(url + "/player?id=" + id)
    ordinary = probe(regular)["hair"]
    assert ordinary == saved
    regular.screenshot(path=out / f"{name}-standard.png")
    regular.close()
    with ctx.expect_page() as popup:
        button(p, "Try in conversation").click()
    trial = popup.value
    if i:
        trial.set_viewport_size(dict(width=390, height=844))
    actual = probe(trial)
    assert actual["hair"] == probe(p)["hair"]
    trial.wait_for_timeout(500)
    trial.screenshot(path=out / f"{name}-draft.png")
    trial.close()
    print("OK", name, (len(final) - 3) // 6, errors, writes, flush=True)
    if os.getenv("QA_ONE"):
        break
assert not errors and not writes, (errors, writes)
b.close()
pw.stop()
