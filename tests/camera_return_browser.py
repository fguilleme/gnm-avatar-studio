"""Check real camera return and interruption with a disposable Hazel library."""
import math
import os
from demo_browser import sandbox, sync_playwright, out


def check(browser, base):
    p = browser.new_page(viewport=dict(width=390, height=642), is_mobile=True,
                         has_touch=True, service_workers="block", reduced_motion="no-preference")
    p.set_default_timeout(12000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))

    def load(path):
        p.goto(base + path)
        p.wait_for_selector("canvas[data-ready=true]")
        p.evaluate("window.rig=document.querySelector('canvas'); rig.dataset.probe='true'")
        p.wait_for_function("!!rig.cameraView")
        return view()

    def view():
        return p.evaluate("rig.cameraView")

    def drag(button="left"):
        p.mouse.move(165, 250)
        p.mouse.down(button=button)
        p.mouse.move(252, 290, steps=9)

    def settled(home):
        p.wait_for_timeout(1750)
        delta = math.dist(view(), home)
        assert delta < 1e-5, ("did not return", delta, home, view())

    load("/player?talk=1")
    p.wait_for_selector(".talk [data-connected=true]")
    p.locator(".talktop summary").tap()
    p.get_by_label("Angle", exact=True).fill("25")
    p.locator(".talktop summary").tap()
    p.wait_for_timeout(200)
    home = view()
    assert abs(math.degrees(home[0])-25) < 0.02, home
    p.screenshot(path=out / "home.png")
    drag()
    p.wait_for_timeout(900)
    held = view()
    assert abs(held[0]-home[0]) > 0.45, held
    p.screenshot(path=out / "held.png")
    p.evaluate("""() => {
      window.samples=[];
      document.addEventListener('pointerup', () => {
        const start=performance.now();
        function record() {
          const t=performance.now()-start;
          samples.push([t, ...rig.cameraView]);
          if(t<1600) requestAnimationFrame(record);
        }
        record();
      }, {once:true});
    }""")
    p.mouse.up()
    settled(home)
    p.screenshot(path=out / "returned.png")
    curve=[(t,(az-home[0])/(held[0]-home[0])) for t,az,*_ in p.evaluate("samples")]
    assert any(0.10 < v < 0.9 for t,v in curve), curve
    assert -0.035 < min(v for t,v in curve) < -0.005, curve
    assert p.locator(".talktop summary").is_visible()
    print("Angle, smooth orbit, overshoot %, frames", round(math.degrees(home[0]), 3),
          round(-100*min(v for t,v in curve), 3), len(curve), flush=True)
    drag("right")
    p.wait_for_timeout(120)
    assert math.dist(view()[3:], home[3:]) > 0.01
    p.mouse.up(button="right")
    settled(home)
    drag()
    p.mouse.up()
    p.wait_for_timeout(210)
    p.mouse.down()
    p.wait_for_timeout(130)
    paused = view()
    assert math.dist(paused, home) > 0.02
    p.wait_for_timeout(750)
    assert math.dist(paused, view()) < 1e-5, "new drag must interrupt spring"
    p.mouse.up()
    settled(home)
    assert p.evaluate("rig===document.querySelector('canvas') && +rig.dataset.draws>0")
    assert p.locator(".talk [data-connected=true]").count()
    if browser.browser_type.name == "chromium":
        session=p.context.new_cdp_session(p)
        for event, offset in [("touchStart", 35),("touchMove",55),("touchMove",75),("touchMove",90)]:
            touches=[dict(x=190+side*offset, y=250, id=i+1) for i,side in enumerate((-1,1))]
            session.send("Input.dispatchTouchEvent",dict(type=event,touchPoints=touches))
        p.wait_for_timeout(200)
        assert abs(view()[2]-home[2]) > 0.05, view()
        session.send("Input.dispatchTouchEvent",dict(type="touchEnd",touchPoints=[]))
        session.detach()
        settled(home)
        print("Pinch OK")
    # Playwright's mobile WebKit does not support a mouse wheel.
    p.close()
    p = browser.new_page(viewport=dict(width=1366, height=820), service_workers="block")
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.set_default_timeout(12000)
    home = load("/player")
    p.mouse.move(640, 380)
    p.mouse.wheel(0, -250)
    p.wait_for_timeout(120)
    assert abs(view()[2]-home[2]) > 0.01, view()
    settled(home)
    p.emulate_media(reduced_motion="reduce")
    p.mouse.wheel(0, 240)
    p.wait_for_timeout(110)
    assert abs(view()[2]-home[2]) > 0.01
    p.wait_for_timeout(380)
    assert math.dist(view(), home) < 1e-5, "short non-bouncing return"
    p.emulate_media(reduced_motion="no-preference")
    home = load("/")
    box = p.locator("canvas").bounding_box()
    x, y = box["x"]+box["width"]/2, box["y"]+box["height"]/2
    p.mouse.move(x, y)
    p.mouse.down()
    p.mouse.move(x+80, y+50, steps=8)
    p.mouse.up()
    p.wait_for_timeout(1900)
    assert math.dist(view(), home) > 0.2, "Studio must keep its view"
    assert not errors, errors
    print("PASS", browser.version, "pan, interrupt, zoom, Studio unchanged")
    p.close()


if __name__ == "__main__":
    with sandbox() as base, sync_playwright() as pw:
        wk = os.getenv("WK_BIN")
        b = pw.webkit.launch(executable_path=wk) if wk else pw.chromium.launch(
            args=["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--disable-vulkan-surface"])
        try:
            check(b, base)
        finally:
            b.close()
