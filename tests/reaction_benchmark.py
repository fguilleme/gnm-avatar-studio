"""Opt-in real recorder fixture. Warm repeats compare incremental cost, not ASR accuracy."""

import base64
import json
import os
import resource
import time
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np
from demo_browser import out, sandbox, sync_playwright
from reactions_browser import INIT

from backend import alignment, dialogue, portable

recording = Path(os.environ["QA_STORY"])
with wave.open(str(recording)) as w:
    assert w.getparams()[:3] == (1, 2, 16000)
    audio = w.readframes(w.getnframes())
    duration = w.getnframes() / 16000
    onset = float(
        np.where(np.abs(np.frombuffer(audio, dtype="<i2").astype(float)) > 350)[0][0]
        / 16000
    )
decisive = json.loads(recording.with_name("decisive.json").read_text())
assert decisive["text"].lower() == "bêtise"
assert os.environ.get("GNM_WHISPER_MODEL") and not os.getenv("GNM_TTS_URL")
assert os.getenv("GNM_QWEN_URL", "http://127.0.0.1:15003") == "http://127.0.0.1:15003"
alignment.MODEL = Path(os.environ["QA_SPEECH_MODELS"])
logs = []
reply = "Ouf, tu as eu chaud. On vérifie la sauvegarde ensemble ?"


async def scripted(*args, **kwargs):
    yield dict(type="speech", text=reply)
    yield dict(type="complete", reply=reply, speech=reply, session_id="test")


def summary(xs):
    return [len(xs), *np.round(np.percentile(xs, [50, 95]), 1)] if len(xs) else [0]


def trial(browser, base, enabled):
    page = browser.new_page(viewport=dict(width=430, height=870))
    page.set_default_timeout(30000)
    page.add_init_script(
        INIT
        + """
window.levels=[];
const Worklet=AudioWorkletNode;window.AudioWorkletNode=class extends Worklet{
 constructor(...args){super(...args);this.port.addEventListener('message',e=>{if(typeof e.data?.level==='number')levels.push([performance.now(),e.data.level])});this.port.start()}
};
window.readClip=b=>{const ctx=testAudio;const raw=Uint8Array.from(atob(b),x=>x.charCodeAt(0)), f=new Int16Array(raw.buffer);const src=ctx.createBufferSource(), buf=ctx.createBuffer(1,f.length,16000);buf.copyToChannel(Float32Array.from(f,x=>x/32768),0);src.buffer=buf;src.connect(window.output);window.onset=performance.now();src.start()};""".replace(
            "testAudio", "testAudio"
        )
    )
    page.goto(base + "/player?talk=1")
    page.wait_for_selector("canvas[data-ready=true]")
    page.wait_for_selector("[data-connected=true]")
    if not enabled:
        page.locator(".talktop summary").first.click()
        page.get_by_label("Adaptive reactions", exact=True).uncheck()
        page.locator(".talktop summary").first.click()
    page.evaluate("""()=>{const c=document.querySelector('canvas');c.dataset.probe='';let last=0;
 function tick(){if(c.reaction&&c.reaction.t!==last){last=c.reaction.t;frames.push({...c.reaction})}requestAnimationFrame(tick)}tick();document.querySelector('.talk audio').addEventListener('playing',()=>window.started??=performance.now())}""")
    page.get_by_role("button", name="Hands-free").click()
    page.wait_for_selector("meter")
    page.wait_for_timeout(650)
    proc = time.process_time()
    now = time.perf_counter()
    page.evaluate("(b)=>readClip(b)", base64.b64encode(audio).decode())
    page.wait_for_function(
        "window.started || events.some(e=>e.type==='conversation.error')", timeout=50000
    )
    cpu = 100 * (time.process_time() - proc) / (time.perf_counter() - now)
    page.wait_for_timeout(3300)
    events, frames, start, played = page.evaluate(
        '[events.filter(x=>x.type!=="assistant.audio.chunk"),frames,onset,window.started]'
    )
    levels = page.evaluate("levels")
    page.close()
    # Timestamp in the receiving browser, not the clock that scheduled the source.
    first = next(i for i, (_, rms) in enumerate(levels) if rms > 0.009)
    if os.getenv("QA_INSPECT_SYNTHETIC"):
        print(
            "onset vs scheduled",
            [(round(t - start), round(r, 3)) for t, r in levels[first - 1 : first + 9]],
            flush=True,
        )
    start = levels[first][0] - 20 - onset * 1000
    word_end = levels[first + round((decisive["end"] - onset) * 50) - 1][0]
    assert played, [(m["type"], m.get("message")) for m in events]
    partials = [m for m in events if m["type"] == "transcription.partial"]
    stop = next(
        m["stamp"] for m in events if m["type"] == "user.speech.ended" and m.get("out")
    )
    final = next(m for m in events if m["type"] == "transcription.completed")
    live = [f for f in frames if onset * 1000 < f["t"] - start < duration * 1000]
    mod = []
    word = []
    found = set()
    for m in events:
        if m["type"] != "listener.reaction" or m["phase"] != "listening":
            continue
        a = m["attitude"]
        k = "brow" if a == "concerned" else "smile"
        prior = next((x[k] for x in reversed(live) if x["t"] <= m["stamp"]), 0)
        visible = next(
            (
                x
                for x in live
                if x["t"] >= m["stamp"]
                and x["t"] < stop
                and x["revision"] == m["revision"]
                and x["active"]
                and x[k] - prior > 0.035
            ),
            None,
        )
        if not visible or a not in ("concerned", "relieved", "happy"):
            continue
        partial = next(x for x in partials if x["audio_end"] == m["audio_end"])
        mod.append(visible["t"] - partial["stamp"])
        found.add(a)
        if a == "concerned" and "bêtise" in partial["text"].lower() and len(word) == 0:
            word.append(visible["t"] - word_end)
    attention = next(
        (
            x["t"] - start - onset * 1000
            for x in live
            if x["contact"] > 0.25 and x["eye"] > 0.04
        ),
        None,
    )
    data: dict = dict(
        enabled=enabled,
        attention=attention,
        visible=mod,
        word=word,
        attitudes=sorted(found),
        first_audio=played - stop,
        final=final["stamp"] - stop,
        cpu=cpu,
        rss=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024,
        frame_ms=summary(np.diff([x["t"] for x in live])),
        drops=max((x.get("dropped", 0) for x in events), default=0),
        decisions=[
            (round(m["stamp"] - start), m["attitude"], m["engine"])
            for m in events
            if m["type"] == "listener.reaction"
        ],
        partials=len(partials),
    )
    data.update(
        queue=portable.native_metrics()["final_queue_wait_ms"],
        rejects=max((f.get("drops", 0) for f in live), default=0),
        # A previous expression can still be releasing in the initial silence.
        speaker=sorted(
            {
                f["attitude"]
                for f in frames
                if f.get("phase") == "speaking" and f["t"] >= played
            }
        ),
        plans=[
            e.get("expression") for e in events if e["type"] == "assistant.audio.ready"
        ],
    )
    print(
        {k: v for k, v in data.items() if k not in ("decisions", "plans")}, flush=True
    )
    logs.append(data)
    (out / os.getenv("QA_REPORT", "benchmark.json")).write_text(
        json.dumps(logs, indent=2)
    )
    if enabled:
        assert any(e and e["turn"] > 0 for e in data["plans"]), data["plans"]
        assert {"concerned", "relieved", "happy"} <= found, data["decisions"]
        assert {"curious", "relieved"} <= set(data["speaker"]), data["speaker"]
        assert not any(
            m["type"] == "listener.reaction" and m.get("engine") != "MiniLM"
            for m in events
        ), data["decisions"]
        if os.getenv("QA_INSPECT_SYNTHETIC"):
            print(data["plans"])
    if os.getenv("QA_INSPECT_SYNTHETIC"):
        print([(m["audio_end"], m["text"][-52:]) for m in partials], flush=True)


if __name__ == "__main__":
    with (
        patch.object(dialogue, "ani_events", scripted),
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
                "--autoplay-policy=no-user-gesture-required",
            ]
        )
        for mode in os.getenv("QA_MODES", "1010"):
            trial(b, base, mode == "1")
        b.close()
