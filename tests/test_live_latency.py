import asyncio
import json

import httpx
import pytest

from backend import anticipate, fast_voice, polystrata, portable
from backend.live_audio import Preview, as_wav

VOICE = b"\x11\x07" * 16000
PAUSE = bytes(6400)


def test_trim_only_outer_silence():
    clip = fast_voice.LivePCM()
    assert not clip.feed(bytes(24001))
    assert clip.feed(bytes(1) + VOICE + bytes(48000)) == bytes(3840) + VOICE + bytes(
        7680
    )
    assert clip.feed(VOICE + bytes(48000)) == bytes(48000 - 7680) + VOICE + bytes(7680)
    assert clip.finish() == bytes(3840) + VOICE + bytes(48000) + VOICE + bytes(7680)
    clip = fast_voice.LivePCM()
    assert clip.feed(VOICE + b"\x11") == VOICE
    with pytest.raises(ValueError):
        clip.finish()


def test_first_clause_and_one_continuation(monkeypatch):
    monkeypatch.setenv("GNM_LLM_URL", "http://127.0.0.1:8081/v1")
    monkeypatch.setenv("GNM_LLM_MODEL", "test")
    monkeypatch.delenv("GNM_HERMES_PYTHON", raising=False)
    spoken = []
    first = "Ça fait vraiment peur,"
    rest = "mais il va mieux. Comment va-t-il ?"

    class Tokens(httpx.AsyncByteStream):
        async def __aiter__(self):
            for piece in [first, " mais il va mieux. ", "Comment va-t-il ?"]:
                yield (
                    "data: "
                    + json.dumps({"choices": [{"delta": {"content": piece}}]})
                    + "\n\n"
                ).encode()
                if piece == first:
                    assert spoken == [first]
            yield b'data: {"choices":[{"finish_reason":"stop"}]}\n\n'

    async def run():
        transport = httpx.MockTransport(
            lambda req: httpx.Response(200, stream=Tokens())
        )
        async with httpx.AsyncClient(transport=transport) as client:
            history = []
            async for event in polystrata.events(
                client, "Bonjour", "fr", history, fast_voice=True
            ):
                if event["type"] == "speech":
                    spoken.append(event["text"])
        assert spoken == [first, rest]
        assert history[-1]["content"] == first + " " + rest

    asyncio.run(run())


def test_shared_worker_spaces_only_followup_previews(monkeypatch):
    monkeypatch.delenv("GNM_PREVIEW_STEP_MS", raising=False)
    regular = Preview(None, None, fast=True)
    shared = Preview(None, None, fast=True, early=anticipate.EarlyFinal())
    assert regular.first == shared.first == 0.7
    assert regular.step == 0.5 and shared.step == 0.7
    monkeypatch.setenv("GNM_PREVIEW_STEP_MS", "450")
    assert Preview(None, None, fast=True, early=anticipate.EarlyFinal()).step == 0.45


def test_pause_shares_one_decode_with_caption_and_local_draft(monkeypatch):
    calls, captions, offers = [], [], []

    async def decode(blob, *, early):
        assert early
        calls.append(blob)
        portable.asr_info.set({"asr": "Vulkan"})
        return "La suite arrive."

    async def preview(*args, **kwargs):
        calls.append("duplicate")
        return "stale"

    async def send(kind, **data):
        captions.append((kind, data["text"], data["audio_end"]))

    async def run():
        monkeypatch.setenv("GNM_PREVIEW_WHISPER_MODEL", "test")
        monkeypatch.setattr(portable, "recognize_vulkan_final", decode)
        monkeypatch.setattr(portable, "recognize_pcm", preview)
        early = anticipate.EarlyFinal()
        p = Preview(None, send, fast=True, early=early)
        p.observe = lambda text, end: offers.append((text, end))
        # A pause begins inside the same block that makes a preview due.
        for i in range(3):
            p.feed(VOICE[:6400])
        p.feed(VOICE[:1920] + bytes(4480))
        assert p.task is not None
        await p.task
        prefix = VOICE[:21120] + bytes(4480)
        assert calls == [as_wav(prefix, 16000)]
        assert offers == [("La suite arrive.", 0.8)]
        assert captions == [("transcription.partial", "La suite arrive.", 0.8)]
        p.feed(PAUSE)
        await p.close()
        assert await early.take(as_wav(prefix + PAUSE * 3, 16000)) == "La suite arrive."

    asyncio.run(run())


def test_silent_tail_reserves_gpu_and_closing_preview_keeps_final(monkeypatch):
    calls = []

    async def decode(blob, *, early):
        assert early
        calls.append("full")
        await release.wait()
        portable.asr_info.set({"asr": "Vulkan"})
        return "La suite arrive."

    async def preview(*args, **kwargs):
        calls.append("preview")
        return ""

    async def run():
        early = anticipate.EarlyFinal()
        p = Preview(None, None, fast=True, early=early)
        # 60 ms quiet: too early to trust but avoid occupying the worker
        # with a rolling decode just before the pause is confirmed.
        prefix = VOICE[:23680] + bytes(1920)
        for i in range(0, len(prefix), 6400):
            p.feed(prefix[i : i + 6400])
        await asyncio.sleep(0)
        assert not calls
        p.feed(PAUSE)
        await asyncio.sleep(0)
        assert calls == ["full"]
        await p.close()
        release.set()
        assert await early.take(as_wav(prefix + PAUSE * 3, 16000)) == "La suite arrive."

    release = asyncio.Event()
    monkeypatch.setenv("GNM_PREVIEW_WHISPER_MODEL", "test")
    monkeypatch.setattr(portable, "recognize_vulkan_final", decode)
    monkeypatch.setattr(portable, "recognize_pcm", preview)
    asyncio.run(run())


def test_resuming_speech_drops_old_pause_before_publish(monkeypatch):
    captions = []

    async def decode(blob, *, early):
        assert early
        # Keep the first decode pending while speech resumes.
        await asyncio.sleep(0)
        portable.asr_info.set({"asr": "Vulkan"})
        return "Non, finalement." if len(blob) > len(VOICE) else "Oui."

    async def send(kind, **data):
        captions.append(data["text"])

    async def run():
        early = anticipate.EarlyFinal()
        p = Preview(None, send, fast=True, early=early)
        p.feed(VOICE[:12800])
        p.feed(PAUSE)
        await asyncio.sleep(0)
        p.feed(VOICE[:12800])
        p.feed(PAUSE)
        assert p.task is not None
        await p.task
        assert captions == ["Non, finalement."]
        await p.close()
        assert not await early.take(as_wav(VOICE[:12800] + PAUSE * 3, 16000))

    monkeypatch.setattr(portable, "recognize_vulkan_final", decode)
    asyncio.run(run())


def test_early_full_decode(monkeypatch):
    async def run():
        calls = []

        async def decode(blob, *, early):
            assert early
            calls.append(blob)
            portable.asr_info.set({"asr": "Large v3 · Vulkan", "queue_ms": 4})
            return "une phrase complète"

        monkeypatch.setattr(portable, "recognize_vulkan_final", decode)
        early = anticipate.EarlyFinal()
        early.feed(VOICE)
        early.feed(PAUSE)
        await asyncio.sleep(0)
        assert calls == [as_wav(VOICE + PAUSE, 16000)]
        assert (
            await early.take(as_wav(VOICE + PAUSE * 3, 16000)) == "une phrase complète"
        )
        assert portable.asr_info.get()["early_asr"]
        for suffix in (VOICE, PAUSE + VOICE, VOICE + PAUSE):
            early = anticipate.EarlyFinal()
            early.feed(VOICE + PAUSE)
            assert not await early.take(as_wav(VOICE + PAUSE + suffix, 16000))
        early = anticipate.EarlyFinal()
        early.feed(VOICE + PAUSE)
        early.feed(VOICE)
        assert not await early.take(as_wav(VOICE + PAUSE + VOICE, 16000))
        early.feed(PAUSE)
        assert not await early.take(as_wav(VOICE + PAUSE * 2, 16000))
        early = anticipate.EarlyFinal()
        early.feed(VOICE * 11 + PAUSE)
        assert not await early.take(as_wav(VOICE * 11 + PAUSE, 16000))

    asyncio.run(run())


@pytest.mark.parametrize(
    "url,engine,fast,expected",
    [
        ("http://127.0.0.1:8081/v1", "api", True, True),
        ("http://127.0.0.1:8081/v1", "strata", False, False),
        ("https://example.org/v1", "api", True, False),
        ("http://127.0.0.1:18081/v1", "strata", True, True),
        ("http://127.0.0.1:18081/v1", "vllm", True, True),
        ("http://127.0.0.1:18081/v1", "sglang", True, True),
    ],
)
def test_live_local_thinking(monkeypatch, url, engine, fast, expected):
    monkeypatch.setenv("GNM_LLM_ENGINE", engine)
    monkeypatch.setenv("GNM_LLM_URL", url)
    monkeypatch.setenv("GNM_LLM_MODEL", "test")
    monkeypatch.delenv("GNM_HERMES_PYTHON", raising=False)
    bodies = []

    def reply(req):
        bodies.append(json.loads(req.content))
        return httpx.Response(
            200,
            text='data: {"choices":[{"delta":{"content":"Bonjour."},"finish_reason":"stop"}]}\n\n',
        )

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as client:
            items = [
                e
                async for e in polystrata.events(
                    client, "Bonjour", "fr", [], fast_voice=fast
                )
            ]
            assert items[-1]["reply"] == "Bonjour."
        assert (
            bodies[0].get("chat_template_kwargs") == {"enable_thinking": False}
        ) == expected

    asyncio.run(run())