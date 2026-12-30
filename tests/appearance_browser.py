"""Two independent browser profiles, one disposable avatar store."""

from demo_browser import sandbox, sync_playwright, expect


def check(browser, base):
    first = browser.new_page(service_workers="block")
    second = browser.new_page(service_workers="block")
    original = first.request.get(base + "/api/v1/avatars").json()[0]
    key = original["id"]

    def visit(page):
        page.goto(base + "/?id=" + key)
        page.wait_for_selector("canvas[data-ready=true]")
        for name in ("Hair Studio", "Makeup", "Portrait lighting"):
            page.get_by_text(name, exact=True).click()

    def control(p, name):
        return p.get_by_label(name, exact=True)

    def save(p):
        with p.expect_response("**/avatars/" + key + "/look") as reply:
            p.get_by_role(
                "button", name="Save appearance to avatar", exact=True
            ).click()
        return reply.value.status

    visit(first)
    visit(second)
    control(second, "Hairstyle").select_option("bob")
    control(first, "Hairstyle").select_option("softBob")
    control(first, "Fringe").select_option("full")
    first.get_by_text("Initial", exact=True).click()
    control(first, "Exposure").fill("87")
    # Bundled avatars may already have a saved look. Edits must stay local.
    current = second.request.get(base + "/api/v1/avatars").json()[0]
    assert current.get("look") == original.get("look")
    assert save(first) == 200
    assert save(second) == 409
    visit(second)
    expect(control(second, "Hairstyle")).to_have_value("softBob")
    expect(control(second, "Fringe")).to_have_value("full")
    expect(control(second, "Exposure")).to_have_value("87")
    expect(control(second, "Lips")).to_have_value("0")
    second.get_by_role("button", name="Restore local draft").click()
    expect(control(second, "Hairstyle")).to_have_value("bob")
    visit(second)
    expect(control(second, "Hairstyle")).to_have_value("bob")
    second.get_by_role("button", name="Use saved appearance").click()
    expect(control(second, "Hairstyle")).to_have_value("softBob")
    second.get_by_role("button", name="Restore local draft").click()
    second.get_by_role("button", name="Velvet", exact=True).click()
    second.get_by_role("button", name="Eyeliner", exact=True).click()
    second.get_by_role("button", name="Peach", exact=True).click()
    assert save(second) == 200
    visit(first)
    expect(control(first, "Hairstyle")).to_have_value("bob")
    player = browser.new_page(service_workers="block")
    player.goto(base + "/player?id=" + key)
    player.wait_for_selector("canvas[data-ready=true]")
    player.locator("canvas[data-ready=true]").first.evaluate('c=>{c.dataset.probe=""}')
    player.wait_for_function(
        'document.querySelector("canvas[data-ready=true]")?.renderedLook?.hair.style==="bob"'
    )
    assert player.evaluate('(k)=>localStorage.getItem("groom:"+k)', key) is None
    restored = player.locator("canvas[data-ready=true]").first.evaluate(
        "c=>c.renderedLook.makeup"
    )
    assert restored["liner"] == 96 and restored["tones"] == {"liner": "peach"}
    for p in (first, second, player):
        p.close()
    print("PASS: shared appearance, conflict, local draft, fresh Player")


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
