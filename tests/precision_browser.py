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
    viewport=dict(width=1500, height=930),
    device_scale_factor=float(os.getenv("DPR", 1)),
    has_touch=True,
    service_workers="block",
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
p.on(
    "console",
    lambda msg: (
        errors.append(msg.text[:600])
        if msg.type == "error" and "shader" in msg.text.lower()
        else None
    ),
)
p.set_default_timeout(12000)


def probe(page, sel="canvas[data-ready=true]"):
    c = page.locator(sel).first
    c.wait_for()
    c.evaluate('c=>{c.dataset.probe=""}')
    page.wait_for_function("(s)=>document.querySelector(s)?.renderedLook", arg=sel)
    return c.evaluate("c=>c.renderedLook")


def button(parent, n):
    return parent.get_by_role("button", name=n, exact=True)


tested = False
for folder in sorted(pathlib.Path("avatars").glob("*/look.json")):
    id = folder.parent.name
    name = json.loads((folder.parent / "info.json").read_text())["name"]
    if name != os.getenv("QA_NAME", "Michèle"):
        continue
    tested = True
    p.goto(url + "/?id=" + id + os.getenv("QA_QUERY", ""))
    saved = probe(p)["hair"]
    print(name, saved["style"], flush=True)
    p.get_by_text("Hair Studio", exact=True).click()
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

    import io, numpy as np
    from PIL import Image

    def click(n):
        button(d, n).click()
        wait()

    def snap(tag):
        p.mouse.move(3, 3)
        wait()
        data = c.screenshot(path=out / (tag + ".png"), scale="css")
        return np.array(Image.open(io.BytesIO(data)).convert("RGB")).astype(int)

    def sculpt():
        return c.evaluate("c=>c.renderedLook.hair.sculpt")

    def drag(x1, y1, delta, n):
        p.mouse.move(x1, y1)
        p.mouse.down()
        p.mouse.move(x1 + delta, y1, steps=n)
        p.mouse.up()

    print(
        "CSS",
        box,
        c.bounding_box(),
        c.evaluate("c=>[c.width,c.height,devicePixelRatio]"),
        flush=True,
    )
    rows = []
    assert c.bounding_box() == box
    for side in ["Side", "Back", "Left"]:
        for zoom in [0, 1]:
            click("Side" if side == "Left" else side)
            click("Orbit")
            if side == "Left":
                drag(x - 146, y + 285, 292, 5)
            if zoom:
                p.mouse.move(x, y + 240)
                p.mouse.wheel(0, -510)
                wait()
            camera = c.evaluate("c=>c.cameraView")
            print(side, zoom, camera, flush=True)
            key = side + str(zoom)
            base = snap(key)
            repeat = snap(key + "-repeat")
            assert abs(base - repeat).max() == 0
            for tool in ["Scissors", "Comb"]:
                click(tool)
                for length in [18, 165] if tool == "Scissors" else [6, 64]:
                    for speed in [1, 8]:
                        tag = f"{key}-{tool}-{length}-{speed}"
                        dx = -length // 2 if tool == "Scissors" else -12
                        Y = 300 if side == "Back" else 278
                        p.mouse.move(x + dx, y + Y)
                        p.wait_for_timeout(120)
                        aim = trace.evaluate(
                            'e=>[...e.querySelectorAll("circle")].map(c=>[c.cx.baseVal.value,c.cy.baseVal.value])'
                        )
                        assert (
                            abs(aim[0][0] - box["width"] / 2 - dx) < 0.51
                            and abs(aim[0][1] - Y) < 0.51
                        )
                        p.mouse.down()
                        p.mouse.move(x + dx + length, y + Y, steps=speed)
                        p.wait_for_timeout(55)
                        marks = trace.evaluate(
                            'e=>[...e.querySelectorAll("[data-lock]")].map(c=>+c.dataset.lock)'
                        )
                        if speed == 1 and not zoom and length in [165, 6]:
                            d.screenshot(path=out / (tag + "-target.png"))
                        p.mouse.up()
                        img = snap(tag)
                        data = sculpt()
                        ids = data[3::6]
                        delta = abs(base - img).max(axis=2) > 12
                        L = int(box["width"] / 2 + dx)
                        roi = delta[Y - 16 : Y + 80, L - 5 : L + length + 5]
                        band = delta[Y : Y + 40, L : L + length]
                        if tool == "Scissors":
                            assert band.any(axis=0).mean() > 0.80, tag
                        else:
                            assert (
                                delta[Y - 14 : Y + 15, L - 12 : L + length + 13].sum()
                                > 100
                            ), tag
                        rows.append(
                            dict(
                                tag=tag,
                                camera=camera,
                                start=[L, Y],
                                length=length,
                                aim=len(aim) - 1,
                                marks=marks,
                                edit=data,
                                pixels=int(roi.sum()),
                                coverage=int(roi.any(axis=0).sum()),
                                width=roi.shape[1],
                            )
                        )
                        assert (
                            len(data) > 3 and sorted(marks) == ids and roi.sum() > 0
                        ), (tag, errors, len(marks), len(ids))
                        if speed == 8:
                            assert rows[-2]["edit"] == data
                        if data:
                            click("Undo")
                        assert not sculpt() and not button(d, "Undo").is_enabled()
                        print(tag, len(ids), len(marks), roi.sum(), flush=True)
                        (out / "results.json").write_text(json.dumps(rows))
    # End the drag on pointerup at a coordinate never delivered by pointermove.
    click("Back")
    click("Scissors")
    assert not sculpt()

    def release_only(X, Y, dx):
        p.mouse.move(X, Y)
        p.mouse.down()
        p.context.new_cdp_session(p).send(
            "Input.dispatchMouseEvent",
            dict(
                type="mouseReleased",
                button="left",
                buttons=0,
                clickCount=1,
                x=X + dx,
                y=Y,
            ),
        )
        wait()

    no = button(d, "Undo")
    release_only(x - 83, y + 300, 165)
    endonly = sculpt()
    assert endonly
    click("Undo")
    assert not no.is_enabled()
    drag(x - 83, y + 300, 165, 10)
    wait()
    assert sculpt() == endonly
    click("Undo")
    click("Comb")
    release_only(x - 12, y + 300, 6)
    small = sculpt()
    assert small
    click("Undo")
    drag(x - 12, y + 300, 6, 6)
    wait()
    assert sculpt() == small
    click("Undo")
    drag(x - 280, y + 10, 24, 2)
    wait()
    assert not no.is_enabled() and "No grip" in d.locator(".tip").inner_text()
    drag(x, y + 245, 1, 1)
    wait()
    assert not no.is_enabled()
    history = [sculpt()]
    for dx in [8, 12, -11, -7]:
        drag(x, y + 245, dx, 4)
        wait()
        assert sculpt() != history[-1]
        history.append(sculpt())
    for h in reversed(history[:-1]):
        click("Undo")
        assert sculpt() == h
    assert not no.is_enabled()
    for h in history[1:]:
        click("Redo")
        assert sculpt() == h
    assert not button(d, "Redo").is_enabled()
    print("release-only, empty, jitter, four undos and redos OK", errors, writes)
    assert not errors and not writes
    print("done", errors, writes)
    assert len(rows) == 48
    assert not errors and not writes, (errors, writes)
b.close()
pw.stop()
assert tested, "missing QA copy"
