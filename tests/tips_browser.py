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
        p.wait_for_timeout(500)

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
    for side in ["Side", "Back"]:
        for zoom in [0, 1]:
            click(side)
            click("Orbit")
            if zoom:
                p.mouse.move(x, y + 240)
                p.mouse.wheel(0, -510)
                wait()
            click("Scissors")
            key = side + str(zoom)
            snap(key)
            for rise in [0, -36]:
                for steps in [1, 8]:
                    tag = f"{key}_{rise}_{steps}"
                    Y = (300 if side == "Back" else 278) - rise / 2
                    p.mouse.move(x - 83, y + Y)
                    p.mouse.down()
                    p.mouse.move(x + 82, y + Y + rise, steps=steps)
                    p.mouse.up()
                    a = snap(tag)
                    assert sculpt(), errors
                    rows.append(
                        dict(
                            tag=tag,
                            edit=sculpt(),
                            camera=c.evaluate("c=>c.cameraView"),
                            exposure=probe(p, sel)["exposure"],
                            y=Y,
                            rise=rise,
                        )
                    )
                    if steps == 1:
                        p.wait_for_timeout(160)
                        again = snap(tag + "-repeat")
                        delta = abs(a - again)
                        print("repeat", tag, delta.max(), (delta > 0).sum())
                        assert delta.max() <= 1, tag
                    click("Undo")
                    assert not sculpt()
                    print(tag, flush=True)
                    (out / "tips.json").write_text(json.dumps(rows))
    assert len(rows) == 16 and not errors and not writes, (errors, writes)
b.close()
pw.stop()
assert tested, "missing QA copy"
