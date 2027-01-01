"""Only on an isolated one-copy library."""

import os
from playwright.sync_api import sync_playwright

url = os.environ["STUDIO_URL"]
assert url.startswith("http://127.0.0.1:") and not url.endswith(":17821")


def probe(p):
    c = p.locator("canvas[data-ready=true]").first
    c.wait_for(timeout=60000)
    c.evaluate('c=>{c.dataset.probe=""}')
    p.wait_for_function(
        'document.querySelector("canvas[data-ready=true]")?.renderedLook'
    )
    p.evaluate(
        "()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))"
    )
    return c.evaluate("c=>c.renderedLook")


with sync_playwright() as pw:
    b = pw.chromium.launch(
        args=[
            "--use-angle=vulkan",
            "--enable-features=Vulkan",
            "--ignore-gpu-blocklist",
            "--disable-vulkan-surface",
        ]
    )
    p = b.new_context(
        viewport=dict(width=1350, height=780), service_workers="allow"
    ).new_page()
    p.set_default_timeout(12000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))

    def library():
        (a,) = p.request.get(url + "/api/v1/avatars").json()
        return a

    key = library()["id"]
    assert key == os.environ["QA_DISPOSABLE_ID"]

    writes = []
    p.on("request", lambda r: writes.append(r) if r.method == "PUT" else None)
    rev = library().get("look", {}).get("revision", 0)
    p.goto(url + "/?id=" + key, wait_until="domcontentloaded", timeout=45000)
    print("before", rev, probe(p)["hair"]["style"])
    def click(name):
        p.get_by_role("button", name=name, exact=True).click()
    p.locator('[aria-controls="pane-eyes"]').click()
    p.get_by_role("group", name="Eye material", exact=True).get_by_role("button", name="full", exact=True).click()
    iris = "fjord" if rev % 2 == 0 else "amber"
    p.locator(f'button[data-iris="{iris}"]').click()
    p.locator('[aria-controls="pane-face"]').click()
    click("Skin materials")
    p.get_by_label("Skin version", exact=True).select_option("b")
    click("Mouth materials")
    p.get_by_label("Mouth version", exact=True).select_option("b")
    p.get_by_text("Morphology", exact=True).click()
    p.get_by_label("Morphology presets").select_option(label="Narrow jaw")
    p.locator("canvas[data-edited=true]").wait_for(timeout=90000)
    draft = probe(p)
    assert not writes
    p.evaluate("""()=>{const real=window.fetch;window.fetch=async(...args)=>{
        const r=await real(...args); if(r.url.endsWith('/look'))await new Promise(resolve=>window.release=resolve);return r}}""")
    p.locator('[aria-controls="pane-export"]').click()
    click("Save appearance to avatar")
    p.get_by_role("link", name="Player", exact=True).click()
    p.wait_for_function("!!window.release", timeout=90000)
    assert "/player?" not in p.url and len(writes)==1
    saved = library()["look"]
    print("saved",saved["revision"],saved["eyes"]["iris"],saved["morphology"],sorted(writes[0].post_data_json))
    assert saved["revision"] == rev+1 and saved["morphology"]["Jaw width"]==-36
    p.evaluate("()=>window.release()")
    p.wait_for_url("**/player?*")
    assert "revision=" + str(rev+1) in p.url
    def verify(page):
        got=probe(page)
        print("Player",got["eyes"]["iris"],got["skin"]["mode"],got["mouth"]["mode"])
        for k in ("eyes","skin","mouth","hair","makeup","light"):
            assert got[k]==draft[k], k
        assert got["vertices"] == draft["vertices"]
    verify(p)
    fresh=b.new_context().new_page()
    fresh.goto(url + "/player?id=" + key,wait_until="domcontentloaded")
    verify(fresh)
    assert not errors, errors
    print("OK: a single revision, immediate Player and clean context")
    b.close()
