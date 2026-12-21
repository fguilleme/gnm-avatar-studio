"""Private loopback, real Worklet and Hazel. No paid services or physical mic."""

import asyncio
import os
import time
from unittest.mock import patch

import httpx
from demo_browser import out, sandbox, sync_playwright

from backend import classifier, dialogue


class Simulated:
    engine = "test"

    async def classify(self, role, language, current, context):
        tone = (
            "relief"
            if "sauvegarde" in current
            else "positive"
            if "réussi" in current
            else "concern"
        )
        return classifier.Decision(
            tone=tone, confidence=0.9, intensity=0.65, uncertain=False, engine="test"
        )


INIT = """
window.events=[];window.frames=[];
const W=WebSocket;window.WebSocket=class extends W{
 constructor(...a){super(...a);if(a[0].includes('/conversation'))this.addEventListener('message',e=>{const m=JSON.parse(e.data);events.push({...m,stamp:performance.now()})})}
 send(data){if(typeof data==='string'){const m=JSON.parse(data);events.push({...m,stamp:performance.now(),out:true})}super.send(data)}
};
navigator.mediaDevices.getUserMedia=async()=>{
 const ctx=window.testAudio=new AudioContext(), dest=window.output=ctx.createMediaStreamDestination();await ctx.resume();
 const silence=ctx.createConstantSource();silence.offset.value=0;silence.connect(dest);silence.start();
 window.talkNow=()=>{let src=ctx.createOscillator(),gain=ctx.createGain();src.frequency.value=225;gain.gain.value=.14;src.connect(gain).connect(dest);window.onset=performance.now();src.start();src.stop(ctx.currentTime+8)};
 return dest.stream;
};
"""


def check(browser, base, positive, calls, manual=False):
    initial_calls = len(calls)
    page = browser.new_page(viewport={"width": 390 if manual else 950, "height": 820})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script(INIT)
    page.goto(base + "/player?talk=1")
    page.wait_for_selector("canvas[data-ready=true]")
    page.wait_for_selector("[data-connected=true]")
    page.evaluate("""()=>{const c=document.querySelector('canvas');c.dataset.probe='';let last=0;
 function tick(){if(c.reaction&&c.reaction.t!==last){last=c.reaction.t;frames.push({...c.reaction})}requestAnimationFrame(tick)}tick()}""")
    page.locator(".talktop summary").first.click()
    page.get_by_label("Captions").uncheck()
    page.locator(".talktop summary").first.click()
    page.get_by_role(
        "button", name="Microphone" if manual else "Hands-free", exact=True
    ).click()
    page.wait_for_timeout(600)
    page.wait_for_selector("meter", timeout=2500)
    page.evaluate("talkNow()")
    page.wait_for_timeout(930)
    page.screenshot(path=out / ("success.png" if positive else "loss.png"))
    if not positive:
        page.wait_for_function(
            "document.querySelector('canvas').reaction.attitude==='relieved'"
        )
        page.wait_for_timeout(480)
        page.screenshot(path=out / "relief.png")
    page.wait_for_function("performance.now()-onset>8100")
    events, frames, start = page.evaluate("[events,frames,onset]")
    f = [x for x in frames if 0 < x["t"] - start < 8000]
    print(
        "events",
        [
            (m["type"], m.get("attitude"), round(m["stamp"] - start))
            for m in events
            if "reaction" in m["type"] or m["type"].startswith("user.")
        ],
        "frames",
        len(f),
        errors,
        flush=True,
    )
    assert not errors and not any(m["type"] == "user.speech.ended" for m in events)
    assert len(calls) == initial_calls, "agent contacted before end of speech"
    assert not page.locator(".talk p").count()

    def visible(a):
        return next(
            x
            for x in f
            if x["active"]
            and x["attitude"] == a
            and (x["brow"] > 0.13 if a == "concerned" else x["smile"] > 0.047)
        )

    v = visible("happy" if positive else "concerned")
    assert v["t"] - start < 3700
    print(
        "visible",
        v["attitude"],
        round(v["t"] - start),
        "ms",
        round(v["brow"], 3),
        round(v["smile"], 3),
        flush=True,
    )
    if not positive:
        print(
            "visible relief", round(visible("relieved")["t"] - start), "ms", flush=True
        )
        assert visible("relieved")["t"] > v["t"]
        assert max(x["smile"] for x in f if x["t"] - start < 3200) < 0.01
    if manual:
        page.get_by_role("button", name="Send", exact=True).first.click()
    page.wait_for_function(
        "events.some(m=>m.type==='assistant.thinking')", timeout=5000
    )
    page.close()


def main():
    calls = []
    positive = False

    async def post(client, url, **kw):
        if url == "/api/cancel":
            return httpx.Response(200)
        assert url == "/api/stt"
        size = len(kw["content"])
        text = (
            "J’ai réussi mon examen."
            if positive
            else "J’ai effacé mes données."
            + (" Heureusement, j’ai une sauvegarde." if size > 119000 else "")
        )
        return httpx.Response(
            200, json={"text": text}, request=httpx.Request("POST", "http://test")
        )

    async def blocked(*a, **kw):
        calls.append(time.monotonic())
        await asyncio.sleep(15)
        raise AssertionError("must be cancelled")
        yield

    with (
        patch.object(httpx.AsyncClient, "post", post),
        patch.object(dialogue, "ani_events", blocked),
        patch.object(dialogue.polystrata, "endpoint", lambda: None),
        patch.object(dialogue.web_lookup, "intent", lambda *args: None),
        sandbox() as base,
        sync_playwright() as pw,
    ):
        b = pw.chromium.launch(
            args=[
                "--use-angle=vulkan",
                "--enable-features=Vulkan",
                "--ignore-gpu-blocklist",
                "--disable-vulkan-surface",
            ]
        )
        for positive in (True, False):
            check(b, base, positive, calls, manual=positive)
        b.close()
        assert len(calls) == 2, calls


if __name__ == "__main__":
    from contextlib import nullcontext

    with (
        nullcontext()
        if os.getenv("QA_REAL_ENCODER")
        else patch.object(classifier, "get_classifier", Simulated)
    ):
        main()
