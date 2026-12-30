import os, json, pathlib
from playwright.sync_api import sync_playwright

url = os.getenv("STUDIO_URL", "http://127.0.0.1:17968")
out = pathlib.Path(os.getenv("QA_OUT", "evidence"))
out.mkdir(exist_ok=True, parents=True)
writes = []
errors = []
pw = sync_playwright().start()
mobile = not os.getenv("DESKTOP")
wk = os.getenv("WK_BIN")
b = (
    pw.webkit.launch(executable_path=wk)
    if wk
    else pw.chromium.launch(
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
)
ctx = b.new_context(
    viewport=dict(width=390, height=844) if mobile else dict(width=1500, height=930),
    is_mobile=mobile,
    device_scale_factor=3 if mobile else 1,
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
ctx.route(
    "**/*",
    lambda r: r.continue_() if r.request.method in ("GET", "HEAD") else r.abort(),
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


id = os.environ["QA_AVATAR"]
p.goto(url + "/?id=" + id + ("&strands=10000" if os.getenv("DARK") else ""))
saved = probe(p)["hair"]
p.get_by_text("Hair Studio", exact=True).click()
if os.getenv("DARK"):
    button(p, "Dark brown").click()
    p.wait_for_timeout(650)
p.get_by_text("Comb", exact=True).click()
d = p.locator("dialog[open]")
c = d.locator("canvas").first
trace = d.locator(".trace")
sel = "dialog canvas[data-ready=true]"
initial = probe(p, sel)
assert initial["detail"]["physicsE"]
if os.getenv("DARK"):
    assert initial["hair"]["color"] == "#38231c" and initial["detail"]["fixed"]


def wait():
    p.wait_for_timeout(650)


def action(t):
    button(d, t).click()
    wait()


def shot(t):
    p.mouse.move(1, 1)
    wait()
    c.screenshot(path=out / (t + ".png"), scale="css")


def current():
    return c.evaluate("c=>c.renderedLook.hair.sculpt")


wait()
box = trace.bounding_box()
print(box, c.bounding_box(), c.evaluate("c=>[c.width,c.height,devicePixelRatio]"))
x = box["x"] + box["width"] / 2
y = box["y"] + box["height"] / 2
assert abs(c.bounding_box()["width"] - box["width"]) < 0.1
if wk:
    trace.evaluate(
        "el=>el.setPointerCapture=()=>{}"
    )  # synthetic WebKit pointers have no OS capture
cd = ctx.new_cdp_session(p) if mobile and not wk else None
rows = []
for v, zone, dx, dy in [
    ("Front", "bang", -24, -103),
    ("Front", "temple", -65, -60),
    ("Side", "bang", -89, -95),
    ("Side", "temple", -62, -65),
    ("Front", "enter", -111, -70),
]:
    action(v)
    scale = 1 if mobile else 1.57
    X = round(x + dx * scale)
    Y = round(y + dy * scale)
    for radius in [8] if zone == "enter" else [8, 38]:
        tag = v + zone + str(radius)
        d.get_by_label("Brush radius").evaluate(
            "(e,r)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,r);e.dispatchEvent(new Event('input',{bubbles:true}))}",
            radius,
        )
        shot(tag + "-before")
        assert not current()

        def dispatch(kind, a):
            if not mobile:
                if kind == "down":
                    p.mouse.move(a, Y)
                    p.mouse.down()
                elif kind == "move":
                    p.mouse.move(a, Y)
                else:
                    p.mouse.up()
            elif wk:
                trace.dispatch_event(
                    "pointer" + kind,
                    dict(
                        pointerType="touch",
                        pointerId=21,
                        isPrimary=True,
                        button=0,
                        buttons=int(kind != "up"),
                        clientX=a,
                        clientY=Y,
                        bubbles=True,
                    ),
                )
            else:
                cd.send(
                    "Input.dispatchTouchEvent",
                    dict(
                        type={
                            "down": "touchStart",
                            "move": "touchMove",
                            "up": "touchEnd",
                        }[kind],
                        touchPoints=[] if kind == "up" else [dict(x=a, y=Y)],
                    ),
                )

        def marks():
            return trace.locator("[data-lock]").evaluate_all(
                "list=>list.map(x=>+x.dataset.lock)"
            )

        dispatch("down", X)
        p.wait_for_timeout(90)
        start = marks()
        a = X
        for step in range(4, 45, 4) if zone == "enter" else [4, 8, 12]:
            a = X + step
            dispatch("move", a)
        p.wait_for_function(
            "x=>Math.abs(document.querySelector('.trace polyline').points.getItem(document.querySelector('.trace polyline').points.numberOfItems-1).x-x)<1",
            arg=a - box["x"],
        )
        last = marks()
        if radius == 8 and last and not os.getenv("BASELINE"):
            assert trace.evaluate(
                "e=>{const [r,m]=e.querySelectorAll('circle');return +r.getAttribute('r')===8 && Math.hypot(...['cx','cy'].map(k=>r.getAttribute(k)-m.getAttribute(k)))<=8.01}"
            )
        dispatch("up", a)
        shot(tag + "-after")
        edit = current()
        ids = edit[3::6]
        print(tag, len(start), len(last), len(ids), ids[:2], edit[5:8], flush=True)
        rows.append(dict(tag=tag, start=start, last=last, ids=ids, edit=edit))
        (out / "rows.json").write_text(json.dumps(rows))
        if edit:
            action("Undo")
            assert not current()
if not os.getenv("BASELINE"):
    for row in rows:
        assert row["last"] == row["ids"] or sorted(row["last"]) == row["ids"], row[
            "tag"
        ]
        if row["tag"].endswith("8") and not row["tag"].endswith("38"):
            assert len(row["ids"]) == 1 and (
                row["start"] == row["ids"] or "enter" in row["tag"]
            ), row
        else:
            assert len(row["ids"]) > 1
    action("Redo")
    final = current()
    action("Apply")
    wait()
    with ctx.expect_page() as popup:
        button(p, "Try in conversation").click()
    trial = popup.value
    assert probe(trial)["hair"]["sculpt"] == final and final
    trial.screenshot(path=out / "draft.png")
    trial.close()
    regular = ctx.new_page()
    regular.goto(url + "/player?id=" + id)
    assert probe(regular)["hair"] == saved
assert not errors and not writes, (errors, writes)
b.close()
pw.stop()
