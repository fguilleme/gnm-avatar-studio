"""After a build, regenerate the static strip from the bundled demo only."""

from demo_browser import sandbox, sync_playwright
from PIL import Image
from io import BytesIO
from pathlib import Path
import os

with sandbox() as url, sync_playwright() as pw:
    browser = pw.chromium.launch(
        args=[
            "--use-angle=vulkan",
            "--enable-features=Vulkan",
            "--ignore-gpu-blocklist",
            "--disable-vulkan-surface",
        ]
    )
    p = browser.new_page(viewport=dict(width=1450, height=900), service_workers="block")
    p.goto(url)
    canvas = p.locator("canvas[data-ready=true]").first
    canvas.wait_for(timeout=15000)
    canvas.evaluate('c=>{c.dataset.probe=""}')
    p.get_by_text("Makeup", exact=True).click()
    cards = p.locator(".look-grid button")
    assert cards.count() == 6
    strip = Image.new("RGB", (960, 160))
    reference = None
    for i, card in enumerate(cards.all()):
        card.click()
        p.wait_for_timeout(780)
        state = canvas.evaluate(
            "c=>[c.cameraView,c.renderedLook.light,c.sample.slice(3)]"
        )
        print(card.inner_text(), state)
        if reference is None:
            reference = state
        assert state == reference
        img = Image.open(BytesIO(canvas.screenshot()))
        x, y = img.width // 2, round(img.height * 0.51)
        radius = round(img.height * 0.305)
        strip.paste(
            img.crop((x - radius, y - radius, x + radius, y + radius)).resize(
                (160, 160), Image.Resampling.LANCZOS
            ),
            (160 * i, 0),
        )
    browser.close()
    strip.save(Path(os.getenv("QA_STRIP", "frontend/src/pigments.webp")), quality=92, method=6)
