"""Check fixed manual jaw openings on the bundled avatar in Chromium."""

from io import BytesIO
import numpy as np
from PIL import Image
from demo_browser import sandbox, sync_playwright, out


def check(browser, base):
    p = browser.new_page(
        viewport={"width": 1500, "height": 1040}, service_workers="block"
    )
    p.set_default_timeout(12000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    p.goto(base + "/")
    canvas = p.locator("canvas[data-ready=true]").first
    canvas.wait_for()
    p.get_by_label("Conversation", exact=True).select_option("manual")
    frames = {}
    for jaw in (0, 25, 60, 95):
        p.get_by_label("Jaw", exact=True).fill(str(jaw))
        p.wait_for_timeout(470)
        img = Image.open(BytesIO(canvas.screenshot())).convert("RGB")
        img.save(out / f"jaw-{jaw}.png")
        frames[jaw] = np.asarray(img.convert("L"), dtype=float)
    assert not errors, errors
    p.close()
    # Fixed Hazel portrait, default rig and camera. Measure the central tongue
    # separately from the exposed lower incisors. Both must keep some detail.
    assert img.size == (959, 850), img.size
    tongue = frames[60][580:589, 462:497].mean()
    teeth = np.percentile(frames[60][597:608, 450:508], 95)
    narrow = frames[25][565:573, 464:495].mean()
    deep = frames[95][580:589, 462:497].mean()
    print("tongue, teeth, narrow, deep", tongue, teeth, narrow, deep)
    assert 20 < tongue < 45
    assert 90 < teeth < 165
    assert 12 < narrow < 42
    assert 8 < deep < tongue
    assert frames[60][596:600, 466:490].mean() > tongue + 4
    assert frames[60][612:617, 466:490].mean() > 105  # lower lip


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
