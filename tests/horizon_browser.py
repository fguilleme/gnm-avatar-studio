"""Exercise the two outcomes with the offline model and an actual WebGL Player.

Default: timed ASR hypotheses over equal energy. QA_CAT_WAV=1: inject the
local Qwen fixtures into the worklet and use a real preview Whisper instead.
Neither path submits the final recording or authorizes a remote synthesis.
"""

import asyncio
import base64
import os
import wave
from contextlib import nullcontext
from unittest.mock import patch
from demo_browser import out, sandbox, sync_playwright
from reactions_browser import INIT
from backend import dialogue, live_audio

REAL = os.getenv("QA_CAT_WAV") == "1"
begin = "Mon chat était gravement malade"
link = "Le vétérinaire vient de me dire"
topic = "Au fait, le courrier est sur la table."


def run(b, base, good):
    p = b.new_page(viewport={"width": 390, "height": 844})
    # Do not let a slow screenshot submit a final turn, even in hands-free.
    p.add_init_script(
        INIT.replace(
            "super.send(data)",
            'if(typeof data!=="string" || !["user.speech.ended","user.message"].includes(JSON.parse(data).type))super.send(data)',
        )
    )
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.goto(base + "/player?talk=1")
    p.wait_for_selector("canvas[data-ready=true]")
    p.wait_for_selector("[data-connected=true]")
    p.locator(".talktop summary").first.click()
    p.get_by_label("Diagnostics", exact=True).check()
    p.get_by_label("Captions").uncheck()
    p.locator(".talktop summary").first.click()
    p.evaluate("""()=>{const c=document.querySelector('canvas');c.dataset.probe='';let last=0;
 function tick(){if(c.reaction&&c.reaction.t!==last){last=c.reaction.t;frames.push({...c.reaction,pitch:c.sample[6]})}requestAnimationFrame(tick)}tick()}""")
    # WebKit can expose a fresh MediaDevices object after secure navigation.
    # Install only the audio fixture again, never the WebSocket wrapper.
    p.evaluate(
        "()=>{" + INIT[INIT.index("navigator.mediaDevices.getUserMedia=") :] + "}"
    )
    assert p.evaluate(
        "String(navigator.mediaDevices.getUserMedia).includes('testAudio')"
    )
    manual = p.evaluate('typeof MediaRecorder!=="undefined"')
    p.get_by_role(
        "button", name="Microphone" if manual else "Hands-free", exact=True
    ).click()
    p.wait_for_selector("meter", state="attached")
    p.wait_for_timeout(500)
    case = "cured" if good else "loss"
    if REAL:
        with wave.open(str(out / (case + ".wav"))) as w:
            assert w.getparams()[:3] == (1, 2, 16000)
            pcm = base64.b64encode(w.readframes(w.getnframes())).decode()
            length = w.getnframes() / 16
        p.evaluate(
            """b=>{const f=new Int16Array(Uint8Array.from(atob(b),x=>x.charCodeAt(0)).buffer),s=testAudio.createBufferSource(),buf=testAudio.createBuffer(1,f.length,16000);buf.copyToChannel(Float32Array.from(f,x=>x/32768),0);s.buffer=buf;s.connect(output);window.onset=performance.now();s.start()}""",
            pcm,
        )
    else:
        p.evaluate("talkNow()")
        length = 8000
    for tag, t in [("worry", 0.34), ("outcome", 0.7), ("topic", 0.97)]:
        p.wait_for_function("t=>performance.now()-onset>t", arg=length * t)
        p.screenshot(path=out / f"{case}-{tag}.png")
    p.wait_for_timeout(450 if manual else 160)
    events, frames, start = p.evaluate("[events,frames,onset]")
    assert not errors, errors
    p.close()
    assert not any(
        e["type"]
        in (
            "conversation.error",
            "assistant.thinking",
            "user.speech.ended",
            "assistant.audio.ready",
        )
        for e in events
    )
    reactions = [e for e in events if e["type"] == "listener.reaction"]
    for e in events:
        if e["type"] == "transcription.partial":
            print(round(e["stamp"] - start), e["text"][-75:], flush=True)
        if e["type"] == "listener.reaction":
            print(e["attitude"], e["reason"], e["nuance"], e["intensity"], flush=True)
    assert reactions and all(e["engine"] == "Horizon" for e in reactions)
    live = [
        f
        for f in frames
        if f["active"] and f["phase"] == "listening" and 0 < f["t"] - start < length
    ]
    first = next(f for f in live if f["attitude"] == "concerned" and f["brow"] > 0.12)
    print(
        case,
        "first applied concern ms",
        round(first["t"] - start),
        "peak smile",
        max(x["smile"] for x in live),
        flush=True,
    )
    outcome = [x for x in live if x["t"] - start > length * 0.48]
    assert all(f["smile"] < 0.01 for f in live if f["t"] - start < length * 0.42)
    # The server may request a blink. Verify the actual head rotation after
    # the client has picked a beat, not merely the incoming reaction name.
    if not REAL:
        nods = [f for f in live if f["gesture"].endswith("nod")]
        if good:
            assert any(f["attitude"] == "relieved" and f["pitch"] < -1.5 for f in nods)
        else:
            assert not nods
    if good:
        assert any(f["attitude"] == "relieved" and f["smile"] > 0.08 for f in outcome)
    else:
        assert all(f["smile"] < 0.01 for f in outcome)
        assert any(f["attitude"] == "concerned" and f["brow"] > 0.15 for f in outcome)
    assert (
        reactions[-1]["attitude"] == "attentive" and reactions[-1]["gesture"] == "none"
    )
    assert any(
        f["attitude"] == "attentive" and f["smile"] < 0.03 and f["brow"] < 0.05
        for f in outcome
        if f["t"] - start > length * 0.88
    )


if __name__ == "__main__":
    calls = []

    async def blocked(*args):
        calls.append(True)
        await asyncio.sleep(15)
        yield {}

    if REAL:
        assert os.getenv("GNM_WHISPER_MODEL")
    with (
        patch.object(dialogue, "ani_events", blocked),
        patch.object(dialogue.polystrata, "endpoint", lambda: None),
        sandbox() as base,
        sync_playwright() as pw,
    ):
        b = (
            pw.webkit.launch(executable_path=os.environ["WK_BIN"])
            if os.getenv("WK_BIN")
            else pw.chromium.launch(
                args=[
                    "--use-angle=vulkan",
                    "--enable-features=Vulkan",
                    "--ignore-gpu-blocklist",
                    "--disable-vulkan-surface",
                ]
            )
        )
        for good in (True, False):
            end = "qu’il est guéri" if good else "qu’il ne pourra pas le sauver"

            async def decode(self, snapshot, stamp, preview):
                text = begin
                if stamp >= 2.4:
                    text += "… " + link
                if stamp >= 4.4:
                    text += " " + end
                if stamp >= 6.8:
                    text += ". " + topic
                await self.send("transcription.partial", text=text, audio_end=stamp)
                return True

            with (
                nullcontext()
                if REAL
                else patch.object(live_audio.Preview, "decode", decode)
            ):
                run(b, base, good)
        b.close()
        assert not calls
