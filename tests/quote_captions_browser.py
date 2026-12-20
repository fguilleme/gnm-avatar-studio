"""Opt-in mobile regression. Build first; run with PYTHONPATH=. and local Qwen.
A fixed model reply exercises actual synthesis, alignment, WebSocket and playback.
"""

import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from backend import alignment, polystrata, voice
from demo_browser import sandbox, out

REPLY = 'Voici une phrase en japonais : こんにちは、お元気ですか？ — qui veut dire "Bonjour, vous allez bien ?" 😊'


async def fixture(url, body):
    return REPLY


def check(base, reject):
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            args=[
                "--use-angle=vulkan",
                "--enable-features=Vulkan",
                "--ignore-gpu-blocklist",
                "--disable-vulkan-surface",
                "--autoplay-policy=no-user-gesture-required",
            ]
        )
        p = browser.new_page(
            viewport=dict(width=390, height=844), service_workers="block"
        )
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.add_init_script(
            """window.events=[];window.WebSocket=class extends WebSocket {constructor(...a){super(...a);if(this.url.endsWith('/conversation'))this.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.type!=='assistant.audio.chunk')events.push([m.type,m.segment,m.utterance_id,m.timeline?.language||m.text])})}}"""
        )
        p.goto(base + "/player?talk=1&id=" + "c0ffee00000040008000000000000001")
        p.wait_for_selector("canvas[data-ready=true]")
        p.wait_for_selector(".talk [data-connected=true]")
        p.get_by_label("Message", exact=True).fill("Dis-moi bonjour en japonais.")
        p.get_by_label("Message", exact=True).press("Enter")
        p.wait_for_function(
            "events.some(([k])=>['assistant.audio.completed','conversation.error'].includes(k))",
            timeout=55000,
        )
        stats = p.evaluate("events")
        print([(t, i) for t, i, _, _ in stats])
        assert not any(t == "conversation.error" for t, *_ in stats)
        ready = [uid for t, i, uid, _ in stats if t == "assistant.audio.ready"]
        assert [x for t, i, u, x in stats if t == "assistant.audio.ready"] == (
            ["fr", "fr"] if reject else ["fr", "ja", "fr"]
        ), stats
        assert [i for t, i, *_ in stats if t == "assistant.audio.skipped"] == (
            [1] if reject else []
        )
        assert any(
            t == "assistant.response.completed" and "こんにちは" in x
            for t, i, u, x in stats
        )
        p.wait_for_function(
            'n=>events.filter(([k])=>k==="assistant.speech.ended").length===n',
            arg=len(ready),
            timeout=58000,
        )
        for status in ("started", "ended"):
            assert (
                p.evaluate(
                    's=>events.filter(([k])=>k==="assistant.speech."+s).map(e=>e[2])',
                    status,
                )
                == ready
            )
        p.wait_for_timeout(300)
        caption = p.locator(".talk p").inner_text(timeout=3000)
        print("caption after playback:", caption)
        if reject:
            assert "audio" in p.locator(".talk .missed summary").inner_text().lower()
        assert caption == REPLY
        assert caption == next(
            x for t, i, u, x in stats if t == "assistant.response.completed"
        )
        assert "こんにちは" in caption and "Bonjour" in caption, caption
        assert not p.evaluate("document.documentElement.scrollWidth>innerWidth")
        p.screenshot(path=out / ("rejected.png" if reject else "normal.png"))
        assert not errors, errors
        print(
            "PASS exact caption, playback order, ended",
            len(ready),
            "clips. Forced mismatch:",
            reject,
        )
        browser.close()


if __name__ == "__main__":
    os.environ.update(
        GNM_LLM_URL="http://127.0.0.1:18081/v1",
        GNM_LLM_MODEL="fixture",
        GNM_HERMES_PYTHON="fixture",
    )
    if os.getenv("QA_SPEECH_MODELS"):
        alignment.MODEL = Path(os.environ["QA_SPEECH_MODELS"])
    polystrata.agent_reply = fixture
    original = voice.align

    def reject_japanese(blob, text, lang, cache):
        if lang == "ja":
            raise alignment.AlignmentRejected("Deliberate QA rejection")
        return original(blob, text, lang, cache)

    with sandbox() as base:
        check(base, False)
        voice.align = reject_japanese
        try:
            check(base, True)
        finally:
            voice.align = original
