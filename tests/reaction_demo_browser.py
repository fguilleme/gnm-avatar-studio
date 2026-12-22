"""Check real Hazel GLB in a narrow viewport; no service or audio required."""

import os
from io import BytesIO

import numpy as np
from PIL import Image
from playwright.sync_api import expect

from demo_browser import out, sandbox, sync_playwright


def check_hud(p, hud):
    p.wait_for_timeout(240)
    layout = hud.evaluate("""e => {
      const r=e.getBoundingClientRect(), a=document.querySelector('.talk-frame').getBoundingClientRect();
      const s=getComputedStyle(e.querySelector('strong')||e);
      return [parseFloat(s.fontSize), r.height, Math.abs(r.x+r.width/2-innerWidth/2),
              a.top-r.bottom, e.scrollWidth-e.clientWidth, e.innerText];
    }""")
    print("HUD", layout)
    font, height, offset, gap, overflow, text = layout
    assert font >= 18 and height <= 72 and offset < 2 and gap >= 8 and overflow <= 1, layout
    assert len(text.splitlines()) <= 2 and not any(k in text for k in ("Brow", "Smile", "#", "Queue", "none")), text


def check(b, base):
    p = b.new_page(viewport={"width": 390, "height": 844})
    p.set_default_timeout(12000)
    errors = []
    websockets = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("websocket", lambda ws: websockets.append(ws.url))
    p.goto(base + "/player?talk=1&demo=1")
    p.wait_for_selector("canvas[data-ready=true]")
    p.get_by_text("Freeze", exact=True).click()
    p.evaluate("document.querySelector('canvas').dataset.probe=''")

    def seek(t):
        p.get_by_label("Time", exact=True).evaluate(
            "(e,t)=>{e.value=t;e.dispatchEvent(new Event('input',{bubbles:true}))}", t
        )
        p.wait_for_timeout(220)
        return p.evaluate("document.querySelector('canvas').reaction")

    preview = p.get_by_label("Preview", exact=True)
    timer = p.get_by_label("Time", exact=True)
    p.screenshot(path=out / "opening.png")
    assert preview.input_value() == "listening", preview.input_value()
    assert timer.get_attribute("max") == "20000"
    p.get_by_text("Play", exact=True).click()
    p.wait_for_function("document.querySelector('[aria-label=Time]').valueAsNumber>700")
    p.get_by_text("Freeze", exact=True).click()
    expect(p.locator("output")).to_contain_text("Listening")
    for t, gesture in [(2600, "single_nod"), (5100, "head_tilt"),
                       (8300, "head_tilt"), (12500, "single_nod"), (16900, "nod")]:
        frame = seek(t)
        assert frame["phase"] == "listening" and frame["active"] and not frame["drops"], frame
        assert frame["gesture"] == gesture, (t, frame)
        angles = p.evaluate("document.querySelector('canvas').sample.slice(5,8)")
        print(t, frame["attitude"], gesture, angles)
        if gesture.endswith("nod"):
            assert -10 < angles[1] < -4.5
        if t == 8300:
            assert frame["smile"] < 0.01
        p.screenshot(path=out / f"listening-{t}.png")
    p.set_viewport_size({"width": 390, "height": 642})
    seek(2600)
    p.screenshot(path=out / "listening-short.png")
    assert p.evaluate("""() => {
      const area = document.querySelector('.talk-frame').getBoundingClientRect();
      const panel = document.querySelector('section').getBoundingClientRect();
      return area.height > 260 && area.bottom <= panel.top && panel.bottom <= innerHeight;
    }"""), "simulation panel overlaps portrait"
    p.set_viewport_size({"width": 390, "height": 844})
    frozen = timer.input_value()
    p.wait_for_timeout(260)
    assert timer.input_value() == frozen
    assert seek(19880)["phase"] == "listening"
    p.get_by_text("Play", exact=True).click()
    p.wait_for_function("document.querySelector('[aria-label=Time]').valueAsNumber < 3000", timeout=2600)
    p.get_by_text("Freeze", exact=True).click()
    preview.select_option("face:attentive")
    expect(p.get_by_text("Play", exact=True)).to_be_visible()
    preview.select_option("listening")
    expect(p.get_by_text("Freeze", exact=True)).to_be_visible()
    preview.select_option("story")
    before = seek(5900)
    hud = p.locator("main.player > [data-reaction-debug]")
    assert hud.count() == 0
    debug = p.get_by_label("Diagnostics", exact=True)
    debug.check(timeout=2200)
    expect(hud).to_contain_text("concerned")
    # During a gesture, its name replaces the engine to keep two short lines.
    expect(hud).to_contain_text("listening · head tilt")
    assert hud.evaluate(
        "e => getComputedStyle(e).pointerEvents === 'none' && e.getBoundingClientRect().right <= innerWidth"
    )
    p.screenshot(path=out / "demo-debug.png")
    check_hud(p, hud)
    assert before["brow"] > 0.36 and before["smile"] < 0.01, before
    assert seek(7620)["brow"] < 0.05  # recoil must not fight the knitted brow
    assert seek(8600)["brow"] > before["brow"]
    expect(hud).to_contain_text("listening · simulation")
    assert 0.24 < seek(9700)["smile"] < 0.4
    assert seek(12600)["smile"] > 0.58
    expect(hud).to_contain_text("happy")
    expect(hud).to_contain_text("+ relieved")
    p.screenshot(path=out / "demo-blend.png")
    check_hud(p, hud)
    p.set_viewport_size({"width": 360, "height": 640})
    check_hud(p, hud)
    p.screenshot(path=out / "demo-blend-short.png")
    p.set_viewport_size({"width": 390, "height": 844})
    assert seek(17800)["attitude"] == "curious"
    expect(hud).to_contain_text("+ relieved")
    seek(5900)
    expect(hud).not_to_contain_text("+ relieved")
    debug.uncheck()
    assert hud.count() == 0
    assert seek(16400)["attitude"] == "relieved"
    assert seek(17800)["attitude"] == "curious"
    p.get_by_label("Historical").check()
    assert seek(5900)["brow"] < before["brow"]
    p.get_by_label("Historical").uncheck()
    assert seek(5900)["brow"] == before["brow"]
    intensity = p.get_by_label("Intensity", exact=True)
    intensity.press("Home")
    assert seek(5900)["brow"] == 0
    intensity.press("End")
    assert intensity.input_value() == "2"
    assert seek(5900)["brow"] > before["brow"]
    intensity.fill("1")
    assert seek(5900)["brow"] == before["brow"]
    p.screenshot(path=out / "demo-concern.png")
    select = p.get_by_label("Preview", exact=True)

    # Equal seed, 900 ms, same camera, no tilt or gesture. Compare actual
    # Hazel pixels (not the event, controller or HUD) in two separate regions.
    def portrait(name):
        # Record the rendered transition while selecting the frozen preset.
        samples = select.evaluate(
            """async (e,n) => {
          e.value = 'face:'+n; e.dispatchEvent(new Event('change',{bubbles:true}));
          const c = document.querySelector('canvas'), start = performance.now(), values=[];
          do {
            await new Promise(requestAnimationFrame);
            if(c.reaction.attitude===n) values.push(c.reaction.smile);
          } while(performance.now()-start < 510);
          return values;
        }""",
            name,
        )
        assert samples, name
        if name == "happy":
            assert any(0.1 < s < 0.65 for s in samples), samples
            assert samples[-1] > 0.7
        return np.asarray(
            Image.open(BytesIO(p.screenshot())).convert("RGB"), dtype=float
        )

    neutral = portrait("neutral")
    for face in ("concerned", "happy"):
        delta = np.abs(portrait(face) - neutral).mean(axis=-1)
        eyes, mouth = delta[315:413, 90:300], delta[466:532, 117:272]
        changed = (int((eyes > 12).sum()), int((mouth > 12).sum()))
        print(face, "eye / mouth pixels", changed, flush=True)
        assert changed[0] > 900 and changed[1] > 650, (face, changed)

    items = select.locator("option").evaluate_all("a=>a.map(e=>e.value)")
    catalogue = [k for k in items if k.startswith(("face:", "gesture:"))]
    for key in catalogue:
        select.select_option(key)
        p.wait_for_timeout(40)
    assert not errors and not websockets, (errors, websockets)
    print(
        len(catalogue),
        "catalogue entries; deterministic seek and playback; no sockets",
        flush=True,
    )
    p.goto(base + "/player?talk=1")
    p.wait_for_selector("canvas[data-ready=true]")
    p.wait_for_selector("[data-connected=true]")
    for i in range(2):
        p.locator(".talktop summary").first.click()
        preset = p.get_by_label("Presence", exact=False)
        if not i:
            debug.check()
            expect(p.locator(".reaction-details")).to_contain_text("Brow")
            p.locator(".talktop summary").first.click()
            expect(hud).to_contain_text("idle")
            p.screenshot(path=out / "player-debug.png")
            check_hud(p, hud)
            p.set_viewport_size({"width": 390, "height": 642})
            check_hud(p, hud)
            shot = p.screenshot(path=out / "player-debug-short.png")
            # The bundled avatar's copper hair must clear the readout.
            pixels = np.asarray(Image.open(BytesIO(shot)).convert("RGB"), dtype=float)
            bottom = round(hud.bounding_box()["y"] + hud.bounding_box()["height"])
            strip = pixels[bottom:bottom + 7, 126:265]
            assert (strip[:, :, 0] - strip[:, :, 2]).max() < 24
            p.set_viewport_size({"width": 390, "height": 844})
            p.locator(".talktop summary").first.click()
            debug.uncheck()
            assert hud.count() == 0
            preset.select_option(label="Expressive")
            gains = [
                p.get_by_label(k, exact=False)
                for k in ("Listening", "Speaking", "Gestures")
            ]
            assert [g.input_value() for g in gains] == ["1.75", "1.55", "1.5"]
            p.reload()
            p.wait_for_selector("canvas[data-ready=true]")
            p.locator(".talktop summary").first.click()
            assert preset.locator("option:checked").inner_text() == "Expressive"
            assert [g.input_value() for g in gains] == ["1.75", "1.55", "1.5"]
            gains[0].press("End")
            assert gains[0].input_value() == "2" and preset.input_value() == ""
            preset.select_option("0.6")
            p.get_by_label("End silence").select_option("2100")
            p.reload()
            p.wait_for_selector("canvas[data-ready=true]")
        else:
            assert (
                preset.input_value() == "0.6"
                and p.get_by_label("End silence").input_value() == "2100"
            )
            p.get_by_text("Reset reactions", exact=True).click()
            assert (
                preset.input_value() == "1"
                and p.get_by_label("End silence").input_value() == "1300"
            )
    assert not errors, errors
    p.close()


if __name__ == "__main__":
    with sandbox() as base, sync_playwright() as pw:
        b = (
            pw.webkit.launch(executable_path=os.environ["WK_BIN"])
            if os.getenv("WK_BIN")
            else pw.chromium.launch(
                args=[
                    "--use-angle=vulkan",
                    "--enable-features=Vulkan",
                    "--ignore-gpu-blocklist",
                    "--disable-vulkan-surface",
                ]
            )
        )
        check(b, base)
        b.close()
