"""Loopback QA: real alignment on known local WAVs; simulate remote prefetch, not HTTP audio."""

import asyncio
import json
import os
from pathlib import Path
from unittest.mock import patch
from demo_browser import sandbox, sync_playwright, out
from reactions_browser import INIT
from backend import alignment, dialogue, speech_api

alignment.MODEL = Path(os.environ["QA_SPEECH_MODELS"])
reply = "Papa prépare un bon petit plat. Попробуем?"


async def scripted(*args, **kwargs):
    yield dict(type="speech", text=reply, emotion="happy")
    yield dict(
        type="complete", reply=reply, speech=reply, session_id="test", emotion="happy"
    )


async def recorded(chunk, lang, voice, emotion):
    assert lang in ("fr", "ru")
    await asyncio.sleep(0.2 if lang == "fr" else 0.01)
    return (out / ("6.wav" if lang == "fr" else "ru.wav")).read_bytes(), 0


def check(browser, base, stream):
    p = browser.new_page(viewport={"width": 430, "height": 865})
    p.set_default_timeout(12000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.add_init_script(
        INIT
        + """const send=WebSocket.prototype.send;WebSocket.prototype.send=function(data){if(typeof data==='string'){let m=JSON.parse(data);if(m.type==='client.ready'){m.stream=STREAM;data=JSON.stringify(m)}}return send.call(this,data)};
    const play=HTMLMediaElement.prototype.play;let locked=true;HTMLMediaElement.prototype.play=function(){if(this.closest('.talk')&&this.src.startsWith('blob:')&&locked){locked=false;return Promise.reject(new Error('autoplay blocked'))}return play.call(this)}""".replace(
            "STREAM", str(stream).lower()
        )
    )
    gaze = os.getenv("QA_GAZE") == "1"
    options = "&eyes=full&gaze=auto&eyeTrace=1" if gaze else ""
    p.goto(base + "/player?talk=1" + options)
    p.wait_for_selector("canvas[data-ready=true]")
    p.wait_for_selector("[data-connected=true]")
    p.evaluate(
        """()=>{const c=document.querySelector('canvas');c.dataset.probe='';window.a=document.querySelector('.talk audio');function tick(){if(c.reaction)frames.push({...c.reaction,family:c.sample[2],jaw:c.sample[3],pos:a.currentTime});requestAnimationFrame(tick)}tick()}"""
    )
    p.locator(
        ".talk form input[type=text],.talk form input:not([type]),.talk form textarea"
    ).first.fill("J’ai perdu mon téléphone.")
    p.locator(".talk form").evaluate("e=>e.requestSubmit()")
    p.wait_for_function(
        "events.some(e=>['assistant.audio.completed','conversation.error'].includes(e.type))"
    )
    p.wait_for_timeout(350)
    ready = p.evaluate(
        "events.filter(e=>e.type==='assistant.audio.ready').map(e=>[e.expression,!!e.timeline])"
    )
    assert len(ready) == 2, (
        ready,
        p.evaluate("events.filter(e=>e.type==='conversation.error')"),
    )
    assert [x[0]["attitude"] for x in ready] == ["happy", "curious"] and all(
        x[1] == stream for x in ready
    ), ready
    assert p.evaluate(
        "!frames.some(f=>f.phase==='speaking') && events.some(e=>e.type==='listener.reaction'&&e.phase==='thinking')"
    )
    p.evaluate("a.play()")
    if os.getenv("QA_MOUTH") == "1":
        p.evaluate("window.beforeMouth = [a.currentSrc,document.querySelector('canvas')]")
        p.locator(".talktop summary").first.click()
        p.get_by_role("button", name="Mouth materials", exact=True).click()
        times = []
        for mode in "bca":
            p.get_by_label("Mouth version", exact=True).select_option(mode)
            p.wait_for_function(
                "mode=>beforeMouth[1].dataset.mouth.startsWith(mode)", arg=mode.upper()
            )
            assert p.evaluate(
                "a===document.querySelector('.talk audio') && !a.paused && "
                "a.currentSrc===beforeMouth[0] && beforeMouth[1]===document.querySelector('canvas')"
            )
            times.append(p.evaluate("a.currentTime"))
        assert times == sorted(times) and times[-1] > times[0], times
        print("B/C/A on playing clip", times)
        p.locator(".talktop summary").first.click()
    p.wait_for_function("a.currentTime>.43")
    p.evaluate("a.pause()")
    p.wait_for_timeout(200)
    assert p.evaluate("frames.at(-1).pos===frames.at(-5).pos")
    if gaze:
        paused = p.evaluate("document.querySelector('canvas').eyeHistory.slice(-4)")
        assert len(paused) == 4 and len({row["audio"] for row in paused}) == 1
    p.evaluate("a.play()")
    p.wait_for_function(
        "frames.some(f=>f.phase==='speaking'&&f.attitude==='curious'&&f.pos>.3)"
    )
    assert p.locator(".talk p").inner_text() == reply
    stats = p.evaluate(
        """()=>{const f=frames.filter(x=>x.phase==='speaking'&&x.attitude==='happy'&&x.family==='MBP');return [f.length,Math.max(...f.map(x=>x.smile)),Math.max(...frames.filter(x=>x.attitude==='happy').map(x=>x.smile))]}"""
    )
    assert stats[0] > 2 and stats[1] == 0 and stats[2] > 0.01 and not errors, (
        stats,
        errors,
    )
    print(
        "embedded" if stream else "URL",
        "FR → RU, MBP samples/max smile/peak non-contact",
        stats,
    )
    if gaze:
        trace = p.evaluate("document.querySelector('canvas').eyeHistory")
        speaking = [r for r in trace if r["phase"] == "speaking" and "audio" in r]
        assert speaking and max(r["audio"] for r in speaking) > 0.43
        assert speaking[0]["state"] == "contact"
        assert speaking[-1]["state"] == "contact"  # question
        (out / f"audio-{stream}.json").write_text(json.dumps(trace, allow_nan=False))
        print(
            "clocked frames",
            len(speaking),
            "states",
            sorted({r["state"] for r in trace}),
        )
    p.close()


if __name__ == "__main__":
    with (
        patch.object(dialogue, "ani_events", scripted),
        patch.object(dialogue.polystrata, "endpoint", lambda: None),
        patch.object(dialogue.web_lookup, "intent", lambda *args: None),
        patch.object(speech_api, "REMOTE_TTS", "fixture"),
        patch.object(speech_api, "prepare_remote", recorded),
        sandbox() as base,
        sync_playwright() as pw,
    ):
        b = pw.chromium.launch(
            args=[
                "--use-angle=vulkan",
                "--enable-features=Vulkan",
                "--ignore-gpu-blocklist",
                "--disable-vulkan-surface",
                "--autoplay-policy=no-user-gesture-required",
            ]
        )
        for stream in (True, False):
            check(b, base, stream)
        b.close()
