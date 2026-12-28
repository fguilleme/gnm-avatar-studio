"""Two disposable browsers, real SQLite and WebSocket. Optional local inference, no TTS."""

import os
import tempfile
from unittest.mock import patch

from demo_browser import sandbox, sync_playwright, out, server, expect
from backend import dialogue, personal_memory as pm, polystrata


async def muted(*args, **kwargs):
    return None


def check(browser, base):
    avatar = next(server.store.glob("*/info.json")).parent.name
    errors = []

    def open_player(width):
        page = browser.new_page(
            viewport=dict(width=width, height=740), service_workers="block"
        )
        page.set_default_timeout(12000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("dialog", lambda d: d.accept())
        page.add_init_script("""window.events=[];window.WebSocket=class extends WebSocket {
          constructor(...a){super(...a);if(this.url.endsWith('/conversation'))
          this.addEventListener('message',e=>{const m=JSON.parse(e.data);
          if(m.type==='assistant.response.completed'||m.type==='conversation.error')events.push(m)})}}""")
        page.goto(base + "/player?talk=1&id=" + avatar)
        page.wait_for_selector(".talk [data-connected=true]")
        page.locator(".talktop summary").click()
        click(page, "Personal memory")
        return page

    def click(page, name):
        page.get_by_role("button", name=name, exact=True).click()

    def send(page, text):
        page.evaluate("events.length=0")
        field = page.get_by_label("Message", exact=True)
        field.fill(text)
        field.press("Enter")
        page.wait_for_function("events.length>0", timeout=30000)
        reply = page.evaluate("events[0]")
        assert reply["type"] == "assistant.response.completed", reply["type"]
        return reply["text"]

    a, b = open_player(390), open_player(1100)
    click(a, "Create personal profile")
    click(a, "Link another device")
    code = a.locator("dialog[open] output")
    code.wait_for()
    b.get_by_label("Pairing code").fill(code.inner_text())
    click(b, "Join profile")
    expect(b.get_by_text("2 linked devices")).to_be_visible()
    click(a, "Done")
    fact = "Mon chat s’appelle Pixel."
    if os.getenv("QA_LOCAL_MEMORY") == "1":
        send(a, fact)
    else:
        key = a.evaluate("localStorage.getItem('gnm:memory')")
        pm.merge(pm.snapshot(key, avatar), [(fact, None)], False)
    click(a, "Personal memory")
    for _ in range(30):
        click(a, "Refresh")
        if a.get_by_role("button", name="Prioritize").count():
            break
        a.wait_for_timeout(350)
    expect(a.get_by_role("button", name="Prioritize")).to_be_visible()
    if os.getenv("QA_LOCAL_MEMORY") == "1":
        click(a, "Done")
        send(a, "Retiens bien que mon chat s’appelle Pixel.")
        click(a, "Personal memory")
    else:
        click(a, "Prioritize")
    expect(a.get_by_role("button", name="Unpin")).to_be_visible()
    click(b, "Refresh")
    expect(b.get_by_role("button", name="Unpin")).to_have_count(1)
    click(b, "Done")
    click(b, "New conversation")
    if os.getenv("QA_LOCAL_MEMORY") == "1":
        reply = send(b, "Comment s’appelle mon chat ?")
        assert "pixel" in reply.lower(), reply
        print("PolyStrata recall after new thread on second device:", reply)
    click(b, "Personal memory")
    click(b, "Edit")
    b.get_by_label("Correct memory").fill("Mon chat s’appelle Prune.")
    click(b, "Save")
    expect(b.get_by_text("Mon chat s’appelle Prune.")).to_be_visible()
    click(a, "Refresh")
    expect(a.get_by_text("Mon chat s’appelle Prune.")).to_be_visible()
    if os.getenv("QA_LOCAL_MEMORY") == "1":
        # Continue from the editing browser, without reconnecting or starting over.
        click(b, "Done")
        facts = [
            "Je vis en Bretagne avec mon chien Oscar.",
            "Je prépare un voyage au Japon pour le mois de mai.",
        ]
        for fact, suffix in zip(facts, ["", " Et toi, tu aimes voyager ?"]):
            send(b, fact + suffix)
            for _ in range(30):
                click(a, "Refresh")
                if a.get_by_text(fact, exact=True).is_visible():
                    break
                a.wait_for_timeout(350)
            expect(a.get_by_text(fact, exact=True)).to_be_visible()
        expect(a.locator(".memory-entry")).to_have_count(3)
        expect(a.get_by_text("Mon chat s’appelle Prune.")).to_be_visible()
        click(b, "Personal memory")
        expect(b.locator(".memory-entry")).to_have_count(3)
        for fact in facts:
            entry = a.locator(".memory-entry").filter(has_text=fact)
            click(entry, "Forget")
            expect(entry).to_have_count(0)
        print("Two automatic additions after edit synced without losing priority")
    assert a.locator("dialog[open]").evaluate("e=>e.scrollWidth<=e.clientWidth")
    assert a.locator("dialog[open] p").evaluate_all(
        "ps=>ps.every(p=>p.scrollHeight<=p.clientHeight+1)"
    )
    a.screenshot(path=out / "memory.png")
    click(a, "Forget")
    expect(a.get_by_text("No memories yet.")).to_be_visible()
    click(b, "Refresh")
    expect(b.get_by_text("No memories yet.")).to_be_visible()
    click(a, "Pause memory")
    click(a, "Resume memory")
    click(a, "Delete personal profile")
    expect(a.get_by_role("button", name="Create personal profile")).to_be_visible()
    assert not errors, errors
    print("Pairing, priority, edit, forget, pause, deletion OK")


if __name__ == "__main__":
    model = "offline"
    if os.getenv("QA_LOCAL_MEMORY") == "1":
        import asyncio
        import httpx

        async def loaded():
            async with httpx.AsyncClient(trust_env=False) as client:
                return await polystrata.loaded(client)

        model = asyncio.run(loaded())
    with (
        tempfile.TemporaryDirectory(dir=out) as d,
        patch.dict(
            os.environ,
            GNM_CONVERSATION_DIR=d,
            GNM_LLM_URL=pm.LOCAL,
            GNM_LLM_MODEL=model,
            GNM_LLM_KEY="",
            GNM_HERMES_PYTHON="",
            GNM_TTS_DEFAULT="qwen",
        ),
        patch.object(dialogue, "stream_fr", muted),
        sandbox() as base,
        sync_playwright() as pw,
    ):
        browser = pw.chromium.launch(
            args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"]
        )
        try:
            check(browser, base)
        finally:
            browser.close()
