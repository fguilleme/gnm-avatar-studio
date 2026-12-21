"""Chromium, two avatars, real WS and SQLite; no model, mic, or paid calls."""

import json
import os
import shutil
import tempfile
from unittest.mock import patch
from demo_browser import sandbox, sync_playwright, out, server
from backend import dialogue, speech_api, voice
from deploy.tts import FISH

requests = []


async def agent(client, payload):
    requests.append(payload)
    yield dict(
        type="complete",
        reply="OK.",
        speech="OK.",
        session_id="private" + str(len(requests)),
    )


async def muted(*args, **kwargs):
    return None


def check(browser, base):
    folder = next(server.store.glob("*/info.json")).parent
    a = folder.name
    b = "b" * 32
    other = server.store / b
    shutil.copytree(folder, other)
    info = other / "info.json"
    info.write_text(json.dumps(dict(json.loads(info.read_text()), id=b, name="Second")))
    page = browser.new_page(
        viewport=dict(width=390, height=844), is_mobile=True, has_touch=True
    )
    page.set_default_timeout(10000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script(
        """window.log=[];window.WebSocket=class extends WebSocket {constructor(...a){super(...a);if(this.url.endsWith('/conversation')){window.ws=this;this.addEventListener('message',e=>log.push(JSON.parse(e.data).type))}}}"""
    )
    page.goto(base + "/player?talk=1&id=" + a)

    def ready(avatar):
        page.wait_for_selector(".talk [data-connected=true]")
        page.wait_for_selector("canvas[data-ready=true]")
        page.locator(".talktop summary").click()
        assert label("Avatar").input_value() == avatar
        return page.evaluate("id=>localStorage.getItem('conversation:'+id)", avatar)

    def label(name):
        return page.get_by_label(name, exact=True)

    def send():
        page.evaluate("log.length=0")
        label("Message").click()
        label("Message").fill("Phrase privée de test")
        label("Message").press("Enter")
        page.wait_for_function(
            "log.includes('assistant.audio.completed')||log.includes('conversation.error')"
        )
        assert page.evaluate("!log.includes('conversation.error')")

    first = ready(a)
    assert first and len(first) == 32, "missing browser conversation ID"
    label("Voice").select_option("vivian")
    label("Persona").fill("Astronome")
    label("Persona").evaluate('e=>e.scrollIntoView({block:"center"})')
    page.screenshot(path=out / "profile.png")
    send()
    page.reload()
    assert ready(a) == first
    assert (
        label("Voice").input_value() == "vivian"
        and label("Persona").input_value() == "Astronome"
    )
    send()
    page.evaluate("ws.close()")
    page.wait_for_function("log.filter(e=>e==='avatar.selected').length>0")
    send()
    page.locator(".talktop summary").click()
    label("Avatar").select_option(b)
    second = ready(b)
    assert second and second != first and label("Persona").input_value() == ""
    assert label("Voice").input_value() == "serena"
    label("TTS engine").select_option("fish")
    label("Voice").select_option("Nova")
    label("Persona").fill("Pianiste")
    label("Avatar").select_option(a)
    assert ready(a) == first and label("TTS engine").input_value() == "qwen"
    send()
    page.locator(".talktop summary").click()
    label("Avatar").select_option(b)
    assert ready(b) == second and label("TTS engine").input_value() == "fish"
    assert (
        label("Persona").input_value() == "Pianiste"
        and label("Voice").input_value() == "Nova"
    )
    label("Avatar").select_option(a)
    assert ready(a) == first
    page.on("dialog", lambda dialog: dialog.accept())
    page.get_by_role("button", name="New conversation").click()
    assert page.evaluate("id=>localStorage.getItem('conversation:'+id)", a) != first
    send()
    assert [x["session_id"] for x in requests] == [
        None,
        "private1",
        "private2",
        "private3",
        None,
    ], requests
    assert all("Astronome" in x["message"] for x in requests)
    assert page.evaluate("!JSON.stringify(localStorage).includes('Phrase privée')")
    assert not errors, errors
    print(
        "PASS: reload, forced reconnect, A/B/A, engine, voice, persona, reset and no browser transcript"
    )
    page.close()


if __name__ == "__main__":
    with (
        tempfile.TemporaryDirectory(dir=out) as d,
        patch.dict(os.environ, GNM_CONVERSATION_DIR=d, GNM_TTS_DEFAULT="qwen"),
        patch.object(speech_api, "REMOTE_TTS", FISH),
        patch.object(voice, "FISH_VOICES", {"Selene": None, "Nova": None}),
        patch.object(dialogue, "ani_events", agent),
        patch.object(dialogue, "stream_fr", muted),
        patch.object(speech_api, "prepare_remote", muted),
        sandbox() as base,
        sync_playwright() as pw,
    ):
        browser = pw.chromium.launch(
            args=[
                "--use-angle=vulkan",
                "--enable-features=Vulkan",
                "--ignore-gpu-blocklist",
                "--disable-vulkan-surface",
            ]
        )
        try:
            check(browser, base)
        finally:
            browser.close()
