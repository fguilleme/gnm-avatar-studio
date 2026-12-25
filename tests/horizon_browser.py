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


def run(b, base, case):
    good = case == "cured"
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
    if case == "nuances":
        # Match actual WebGL samples to accepted revisions, not wall time:
        # all three meanings reach the socket as the same broad attitude.
        def segment(label):
            event = next(
                e for e in reactions if label in e["labels"] and e["intensity"] >= 0.35
            )
            assert event["attitude"] == "concerned"
            return [f for f in live if f["revision"] == event["revision"]]

        fear, disgust, shy = (segment(k) for k in ("fear", "disgust", "embarrassment"))
        eye = max(f["eye"] for f in fear)
        nose = max(f["nose"] for f in disgust)
        glance = max(abs(f["gaze"]) for f in shy)
        print("applied fear / disgust / embarrassment", eye, nose, glance)
        assert eye > 0.35 and nose > 0.3 and glance > 0.15
        assert not any(f["nose"] for f in fear)
        assert all(f["smile"] < 0.01 and not f["gesture"].endswith("nod") for f in live)
        return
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
        waiting = [f for f in live if f["decision"] == "incomplete"]
        assert any(abs(f["gaze"]) > 0.2 and f["neck"] < 0.1 for f in waiting)
        assert any(f["neck"] > 1 for f in waiting)
        print(
            "outcome neck range",
            min(f["neck"] for f in outcome),
            max(f["neck"] for f in outcome),
        )
        if good:
            assert any(f["neck"] < -0.5 and f["smile"] > 0.1 for f in outcome)
        else:
            assert any(f["neck"] > 3 and f["gazeY"] < -0.1 for f in outcome)
        nods = [f for f in live if f["gesture"].endswith("nod")]
        if good:
            assert any(f["attitude"] == "relieved" and f["pitch"] < -1.5 for f in nods)
            assert any(f["closure"] > 0.8 and f["smile"] > 0.08 for f in nods)
            mixed = [f for f in live if f["attitude"] == "relieved" and f["smile"] > 0.24]
            print("residual concern under smile", max(f["brow"] for f in mixed))
            assert any(f["brow"] > 0.09 for f in mixed)
            assert any(f["brow"] < 0.02 for f in mixed)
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
        for case in ["cured", "loss"] if REAL else ["nuances", "cured", "loss"]:
            end = (
                "qu’il est guéri"
                if case == "cured"
                else "qu’il ne pourra pas le sauver"
            )

            async def decode(self, snapshot, stamp, preview):
                text = begin
                if stamp >= 2.4:
                    text += "… " + link
                if stamp >= 4.4:
                    text += " " + end
                if stamp >= 6.8:
                    text += ". " + topic
                if case == "nuances":
                    text = "J’ai peur, il y a quelqu’un dans la maison !"
                    if stamp >= 3.2:
                        text += " Le lait était pourri, ça sent atrocement mauvais !"
                    if stamp >= 5.6:
                        text += " Et moi qui trouvais ça délicieux, quelle honte !"
                await self.send("transcription.partial", text=text, audio_end=stamp)
                return True

            with (
                nullcontext()
                if REAL
                else patch.object(live_audio.Preview, "decode", decode)
            ):
                run(b, base, case)
        b.close()
        assert not calls
