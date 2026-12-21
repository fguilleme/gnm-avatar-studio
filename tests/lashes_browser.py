"""Render upper-lid texture in the actual player (no mic, deterministic clock)."""

import os
from io import BytesIO
from PIL import Image
import numpy as np
from demo_browser import out, sandbox, sync_playwright


def check(b, base):
    p = b.new_page(viewport={"width": 1248, "height": 1018})
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    p.goto(base + "/player?talk=1&demo=1")
    p.wait_for_selector("canvas[data-ready=true]")
    p.get_by_text("Freeze", exact=True).click()
    select = p.get_by_label("Preview", exact=True)
    select.select_option("gesture:blink_simple")
    p.mouse.move(620, 380)
    p.mouse.wheel(0, -1040)
    p.wait_for_timeout(900)

    def shot(name, t):
        p.get_by_label("Time", exact=True).evaluate(
            "(e,t)=>{e.value=t;e.dispatchEvent(new Event('input',{bubbles:true}))}", t
        )
        p.wait_for_timeout(260)
        img = Image.open(BytesIO(p.screenshot())).convert("RGB")
        img.save(out / (name + ".png"))
        return np.asarray(img, dtype=float).mean(axis=-1)

    frames = {
        name: shot(name, t)
        for name, t in [("open", 600), ("half", 660), ("blink", 700), ("return", 800)]
    }
    select.select_option("gesture:slow_blink")
    frames["closed"] = shot("closed", 820)
    select.select_option("gesture:asymmetric_blink")
    frames["wink"] = shot("wink", 720)
    assert not errors, errors
    p.close()

    # Compare horizontal high-frequency contrast above the lash roots.
    # Stretched vertical ink strokes must disappear from the upper lid, but
    # the moving dark lash line itself and the open eye must remain intact.
    def streaks(a, x):
        patch = a[360:383, x - 63 : x + 63]
        return float(
            np.abs(patch[:, 5:-5] - (patch[:, :-10] + patch[:, 10:]) * 0.5).mean()
        )

    for x in (430, 820):
        scores = {k: round(streaks(a, x), 2) for k, a in frames.items()}
        print(x, scores, flush=True)
        assert min(scores["open"], scores["return"]) > 10
        for key in ("blink", "closed"):
            assert scores[key] < 4.5, (key, x, scores)
            rim = frames[key][393:430, x - 50 : x + 50]
            assert rim.min(axis=0).mean() < 85
    assert streaks(frames["wink"], 820) < streaks(frames["wink"], 430) / 2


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
