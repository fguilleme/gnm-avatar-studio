import asyncio
import json

import httpx
import pytest

from backend import anticipate, fast_voice, polystrata, portable
from backend.live_audio import as_wav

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


def test_early_full_decode(monkeypatch):
    async def run():
        calls = []

        async def decode(blob):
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