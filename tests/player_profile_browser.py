"""Independent browser contexts sharing only a disposable Studio library. No speech."""

import os
from unittest.mock import patch
from demo_browser import sandbox, server, sync_playwright, expect
from backend import speech_api, voice
from deploy.tts import FISH


def check(browser, base):
    avatar = next(server.store.glob("*/info.json")).parent.name
    url = base + "/player?talk=1&id=" + avatar
    endpoint = base + f"/api/v1/avatars/{avatar}/profile"

    def open_player(legacy=None):
        page = browser.new_page(
            viewport={"width": 390, "height": 665}, service_workers="block"
        )
        page.set_default_timeout(20000)
        if legacy:
            page.goto(base + "/icon192.png")
            page.evaluate(
                """([id, persona]) => {
               localStorage.setItem('avatarProfile:'+id,JSON.stringify({persona,engine:'qwen',voices:{qwen:'vivian'}}));
               localStorage.setItem('llm:'+id,'polystrata');
               localStorage.setItem('web:'+id,'off');
               localStorage.setItem('reactions:'+id,JSON.stringify({enabled:false}));
               localStorage.setItem('speech:'+id,JSON.stringify({head:0.65}));
            }""",
                [avatar, legacy],
            )
        page.goto(url)
        page.wait_for_selector(".talk [data-connected=true]")
        page.locator(".talktop summary").click()
        return page

    def thread(page):
        return page.evaluate("id=>localStorage.getItem('conversation:'+id)", avatar)

    fresh = open_player()
    assert fresh.request.get(endpoint).json()["revision"] == 0
    fresh.close()
    first = open_player("Astronome")
    expect(first.locator("#persona")).to_have_value("Astronome")
    assert first.request.get(endpoint).json()["persona"] == "Astronome"
    second = open_player()
    assert thread(second) and thread(first) != thread(second)
    expect(second.locator("#persona")).to_have_value("Astronome")
    expect(second.get_by_label("Voice", exact=True)).to_have_value("vivian")
    expect(second.get_by_label("Head movement")).to_have_value("0.65")
    expect(second.get_by_label("Adaptive reactions")).not_to_be_checked()
    expect(second.get_by_label("Web search")).to_have_value("off")
    expect(second.get_by_label("Conversation model")).to_have_value("polystrata")
    expect(second.get_by_label("Low latency", exact=False)).to_be_checked()
    second.get_by_label("TTS engine", exact=True).select_option("fish")
    second.get_by_label("Voice", exact=True).select_option("Nova")
    second.get_by_label("Expressive Fish", exact=False).check()
    second.get_by_label("Captions", exact=True).uncheck()
    second.get_by_label("Angle", exact=True).fill("-12")
    second.get_by_label("Head movement").fill("1.2")
    second.get_by_label("Adaptive reactions").check()
    second.get_by_label("End silence", exact=False).select_option("2100")
    second.get_by_label("Web search").select_option("manual")
    second.get_by_label("Temperament", exact=True).select_option("gentle")
    second.locator("#persona").fill("Pianiste")
    second.locator("#persona").fill("Pianiste de jazz")
    expect(
        second.get_by_text("Settings shared on this server.", exact=False)
    ).to_be_visible()
    assert second.request.get(endpoint).json()["persona"] == "Pianiste de jazz"
    assert not second.evaluate("JSON.stringify(localStorage).includes('Pianiste')")
    second.close()
    third = open_player("Obsolete")
    expect(third.locator("#persona")).to_have_value("Pianiste de jazz")
    expect(third.get_by_label("Temperament", exact=True)).to_have_value("gentle")
    expect(third.get_by_label("Voice", exact=True)).to_have_value("Nova")
    expect(third.get_by_label("Captions", exact=True)).not_to_be_checked()
    expect(third.get_by_label("Angle", exact=True)).to_have_value("-12")
    expect(third.get_by_label("Head movement")).to_have_value("1.2")
    expect(third.get_by_label("End silence", exact=False)).to_have_value("2100")
    expect(third.get_by_label("Web search")).to_have_value("manual")
    expect(third.get_by_label("Expressive Fish", exact=False)).to_be_checked()
    first.locator("#persona").fill("Older device")
    expect(
        first.get_by_text("Settings changed elsewhere.", exact=False)
    ).to_be_visible()
    assert first.request.get(endpoint).json()["persona"] == "Pianiste de jazz"
    first.close()
    third.get_by_label("TTS engine", exact=True).select_option("qwen")
    expect(third.get_by_label("Voice", exact=True)).to_have_value("vivian")
    third.get_by_label("Low latency", exact=False).uncheck()
    third.locator("#persona").fill("")
    third.reload()
    third.wait_for_selector(".talk [data-connected=true]")
    third.locator(".talktop summary").click()
    expect(third.locator("#persona")).to_have_value("")
    expect(third.get_by_label("Low latency", exact=False)).not_to_be_checked()
    assert third.request.get(endpoint).json()["persona"] == ""
    third.route(endpoint, lambda route: route.abort(), times=1)
    third.locator("#persona").fill("Réessai")
    third.get_by_text("Not saved · Retry").click()
    expect(
        third.get_by_text("Settings shared on this server.", exact=False)
    ).to_be_visible()
    assert third.request.get(endpoint).json()["persona"] == "Réessai"
    # A bad local Lab preset must not prevent use of a valid server profile.
    third.evaluate("id => localStorage.setItem('speech:'+id, '{')", avatar)
    third.reload()
    third.wait_for_selector(".talk [data-connected=true]")
    third.locator(".talktop summary").click()
    expect(third.locator("#persona")).to_have_value("Réessai")
    third.route(endpoint, lambda route: route.abort(), times=1)
    third.reload()
    third.get_by_text("Settings unavailable").wait_for()
    expect(third.get_by_label("Hands-free", exact=True)).to_be_disabled()
    third.locator(".talktop summary").click()
    chooser = third.get_by_label("Avatar", exact=True)
    expect(chooser).to_be_visible()
    assert chooser.evaluate("el => !el.closest('[inert]')")
    third.get_by_text("Retry loading settings").click()
    third.wait_for_selector(".talk [data-connected=true]")
    expect(third.locator("#persona")).to_have_value("Réessai")
    print(
        "PASS: migration, independent browsers, per-engine voice, settings, separate chat IDs, conflict, clear/reload and retries"
    )


if __name__ == "__main__":
    with (
        patch.dict(os.environ, GNM_TTS_DEFAULT="qwen"),
        patch.object(speech_api, "REMOTE_TTS", FISH),
        patch.object(voice, "FISH_VOICES", {"Selene": None, "Nova": None}),
        sandbox() as base,
        sync_playwright() as pw,
    ):
        wk = os.getenv("WK_BIN")
        browser = (
            pw.webkit.launch(executable_path=wk)
            if wk
            else pw.chromium.launch(
                args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"]
            )
        )
        try:
            check(browser, base)
        finally:
            browser.close()
