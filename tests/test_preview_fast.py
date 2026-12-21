"""Targeted coverage for the low-latency microphone preview path."""

import asyncio
import io
import threading
import wave
from contextlib import suppress

import numpy as np

from backend import live_audio, portable


def _pcm(samples, level=1000):
    return int(level).to_bytes(2, "little", signed=True) * samples


def test_custom_fast_limits_and_energy(monkeypatch):
    monkeypatch.setenv("GNM_PREVIEW_FIRST_MS", "800")
    monkeypatch.setenv("GNM_PREVIEW_STEP_MS", "400")
    monkeypatch.setenv("GNM_PREVIEW_RMS", "150")
    p = live_audio.Preview(None, None, fast=True)
    assert p._fast_delay() == 0.8
    p._fast_submitted = True
    assert p._fast_delay() == 0.4
    p.samples.extend(_pcm(8000, 130))
    p.count = len(p.samples)
    assert not p._energy_gate()
    monkeypatch.setenv("GNM_PREVIEW_FIRST_MS", "nan")
    assert live_audio.Preview(None, None, fast=True)._fast_delay() == 0.7


def test_fast_local_preview_keeps_external_final(monkeypatch):
    import httpx
    from backend.dialogue import transcribe

    monkeypatch.delenv("GNM_WHISPER_MODEL", raising=False)
    monkeypatch.setenv("GNM_PREVIEW_WHISPER_MODEL", "/models/preview")
    events = []

    async def local(blob, rate, *, priority):
        assert priority == "preview" and rate == 16000
        return "local"

    async def send(kind, **fields):
        events.append(fields["text"])

    monkeypatch.setattr(portable, "recognize_pcm", local)

    async def case():
        transport = httpx.MockTransport(
            lambda req: httpx.Response(200, json={"text": "external"})
        )
        async with httpx.AsyncClient(
            base_url="http://localhost", transport=transport
        ) as client:
            pcm = _pcm(12000)
            await live_audio.Preview(client, send, fast=True).decode(pcm, 0.75, True)
            await live_audio.Preview(client, send, fast=False).decode(pcm, 0.75)
            assert (
                await transcribe(client, live_audio.as_wav(pcm, 16000), "audio/wav")
                == "external"
            )

    asyncio.run(case())
    assert events == ["local", "external"]


def test_fast_preview_uses_raw_pcm_after_short_voiced_window(monkeypatch):
    calls = []
    events = []

    async def recognize_pcm(blob, rate=16000, *, priority="final"):
        calls.append((blob, rate, priority))
        return "Bonjour"

    async def send(kind, **fields):
        events.append((kind, fields))

    monkeypatch.setenv("GNM_WHISPER_MODEL", "/qa/whisper")
    monkeypatch.setattr("backend.portable.recognize_pcm", recognize_pcm)
    clock = [100.0]
    monkeypatch.setattr(live_audio.time, "monotonic", lambda: clock[0])

    preview = live_audio.Preview(object(), send, fast=True)
    first = _pcm(8000)  # 500 ms; below the fast first window.
    second = _pcm(4000)  # 250 ms; reaches the 700 ms first window.

    async def finish():
        preview.feed(first)
        assert preview.task is None
        clock[0] = 100.7
        preview.feed(second)
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        await preview.close()

    asyncio.run(finish())

    assert calls == [(first + second, 16000, "preview")]
    assert events == [("transcription.partial", {"text": "Bonjour", "audio_end": 0.75})]


def test_fast_preview_coalesces_latest_window_while_native_work_runs(monkeypatch):
    calls = []
    started = asyncio.Event()
    release = asyncio.Event()

    async def recognize_pcm(blob, rate=16000, *, priority="final"):
        calls.append((blob, rate, priority))
        if len(calls) == 1:
            started.set()
            await release.wait()
        return f"text-{len(calls)}"

    async def send(kind, **fields):
        return None

    monkeypatch.setenv("GNM_WHISPER_MODEL", "/qa/whisper")
    monkeypatch.setattr("backend.portable.recognize_pcm", recognize_pcm)
    clock = [10.0]
    monkeypatch.setattr(live_audio.time, "monotonic", lambda: clock[0])
    preview = live_audio.Preview(object(), send, fast=True)
    first = _pcm(8000)
    second = _pcm(4000)
    extra = _pcm(4000)

    async def scenario():
        preview.feed(first)
        clock[0] = 10.7
        preview.feed(second)
        await started.wait()
        clock[0] = 11.4
        preview.feed(extra)
        clock[0] = 11.7
        preview.feed(extra)
        assert len(calls) == 1
        release.set()
        for _ in range(5):
            await asyncio.sleep(0)
        await preview.close()

    asyncio.run(scenario())

    assert len(calls) == 2
    assert calls[0] == (first + second, 16000, "preview")
    assert calls[1] == (first + second + extra + extra, 16000, "preview")


def test_fast_preview_profile_gate_and_adaptive_backoff(monkeypatch):
    calls = []

    async def recognize_pcm(blob, rate=16000, *, priority="final"):
        calls.append((blob, rate, priority))
        return ""

    async def send(kind, **fields):
        return None

    monkeypatch.setenv("GNM_PREVIEW_PROFILE", "fast")
    monkeypatch.setenv("GNM_WHISPER_MODEL", "/qa/whisper")
    monkeypatch.setattr("backend.portable.recognize_pcm", recognize_pcm)
    clock = [20.0]
    monkeypatch.setattr(live_audio.time, "monotonic", lambda: clock[0])
    preview = live_audio.Preview(object(), send)
    silence = _pcm(8000, level=0)
    voice = _pcm(8000)
    more_voice = _pcm(4000)

    async def scenario():
        preview.feed(silence)
        clock[0] = 20.7
        preview.feed(voice)
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert len(calls) == 1
        clock[0] = 21.2
        preview.feed(voice)
        assert len(calls) == 1
        clock[0] = 21.45
        preview.feed(more_voice)
        for _ in range(4):
            await asyncio.sleep(0)
        await preview.close()

    asyncio.run(scenario())

    assert preview.fast
    assert len(calls) == 2
    monkeypatch.setenv("GNM_PREVIEW_PROFILE", "classic")
    assert not live_audio.Preview(object(), send).fast


def test_final_native_work_jumps_queued_preview_and_records_wait(monkeypatch):
    order = []
    started = threading.Event()
    release = threading.Event()

    def preview_decode(blob):
        order.append("preview-start")
        started.set()
        assert release.wait(2)
        order.append("preview-end")
        return "stale"

    def final_decode(blob):
        order.append("final")
        return "authoritative"

    monkeypatch.setattr(portable, "decode_pcm", preview_decode)
    monkeypatch.setattr(portable, "decode", final_decode)

    async def scenario():
        running_preview = asyncio.create_task(
            portable.recognize_pcm(b"\\x00\\x00", priority="preview")
        )
        assert await asyncio.to_thread(started.wait, 1)
        running_preview.cancel()
        with suppress(asyncio.CancelledError):
            await running_preview

        queued_preview = asyncio.create_task(
            portable.recognize_pcm(b"\\x00\\x00", priority="preview")
        )
        final = asyncio.create_task(portable.recognize(b"webm"))
        await asyncio.sleep(0.05)
        assert not final.done()
        release.set()
        assert await final == "authoritative"
        assert await queued_preview == "stale"
        await asyncio.sleep(0.05)

    asyncio.run(scenario())

    assert order == [
        "preview-start",
        "preview-end",
        "final",
        "preview-start",
        "preview-end",
    ]
    metrics = portable.native_metrics()
    assert metrics["final_queue_wait_ms"] >= 40


def test_native_pcm_decode_skips_ffmpeg_and_keeps_final_vad(monkeypatch):
    seen = {}

    class Model:
        def transcribe(self, audio, **kwargs):
            seen["audio"] = audio
            seen["kwargs"] = kwargs
            return iter([type("Segment", (), {"text": " Bonjour "})()]), None

    monkeypatch.setattr(portable, "whisper", lambda: Model())
    monkeypatch.setattr(
        portable.subprocess,
        "run",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            AssertionError("native PCM must not invoke FFmpeg")
        ),
    )

    assert portable.decode_pcm(_pcm(16000, level=16384)) == "Bonjour"
    assert seen["audio"].dtype == np.float32
    assert np.allclose(seen["audio"], 0.5)
    assert seen["kwargs"] == {
        "language": None,
        "vad_filter": True,
        "beam_size": 2,
        "condition_on_previous_text": False,
    }


def test_fast_preview_keeps_external_wav_path(monkeypatch):
    requests = []
    events = []

    class Response:
        status_code = 200

        def json(self):
            return {"text": "Bonjour"}

    class Client:
        async def post(self, path, *, content, headers, timeout):
            requests.append((path, content, headers, timeout))
            return Response()

    async def send(kind, **fields):
        events.append((kind, fields))

    monkeypatch.delenv("GNM_WHISPER_MODEL", raising=False)
    monkeypatch.delenv("GNM_PREVIEW_PROFILE", raising=False)
    clock = [30.0]
    monkeypatch.setattr(live_audio.time, "monotonic", lambda: clock[0])
    preview = live_audio.Preview(Client(), send, fast=True)
    first = _pcm(8000)
    second = _pcm(4000)

    async def scenario():
        preview.feed(first)
        clock[0] = 30.7
        preview.feed(second)
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        await preview.close()

    asyncio.run(scenario())

    assert len(requests) == 1
    path, blob, headers, timeout = requests[0]
    assert path == "/api/stt" and headers == {"content-type": "audio/wav"}
    assert timeout == 5
    with wave.open(io.BytesIO(blob)) as wav:
        assert wav.getparams()[:4] == (1, 2, 16000, 12000)
        assert wav.readframes(wav.getnframes()) == first + second
    assert events == [("transcription.partial", {"text": "Bonjour", "audio_end": 0.75})]


def test_classic_default_keeps_the_legacy_one_second_gate(monkeypatch):
    calls = []

    class Response:
        status_code = 200

        def json(self):
            return {"text": "legacy"}

    class Client:
        async def post(self, path, **kwargs):
            calls.append((path, kwargs))
            return Response()

    async def send(kind, **fields):
        return None

    monkeypatch.delenv("GNM_WHISPER_MODEL", raising=False)
    monkeypatch.delenv("GNM_PREVIEW_PROFILE", raising=False)
    clock = [40.0]
    monkeypatch.setattr(live_audio.time, "monotonic", lambda: clock[0])
    preview = live_audio.Preview(Client(), send)
    half_second = _pcm(8000)
    quarter_second = _pcm(4000)

    async def scenario():
        preview.feed(half_second)
        clock[0] = 40.5
        preview.feed(quarter_second)
        assert preview.task is None
        clock[0] = 40.95
        preview.feed(quarter_second)
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        await preview.close()

    asyncio.run(scenario())

    assert not preview.fast
    assert len(calls) == 1


def test_fast_preview_retains_the_ten_second_window(monkeypatch):
    monkeypatch.delenv("GNM_WHISPER_MODEL", raising=False)
    monkeypatch.delenv("GNM_PREVIEW_PROFILE", raising=False)
    preview = live_audio.Preview(object(), lambda *args, **kwargs: None, fast=True)
    silence = _pcm(8000, level=0)

    for _ in range(21):  # 10.5 seconds of 500 ms frames.
        preview.feed(silence)

    assert len(preview.samples) == 10 * 32000
    assert preview.count == 21 * len(silence)
