import asyncio
import json
import httpx
import pytest
from backend import polystrata, speech_api, voice, dialogue
from test_remote_parallel import Socket, finish


def provider(monkeypatch, raw, calls):
    monkeypatch.setenv("GNM_LLM_URL", "http://127.0.0.1:8081/v1")
    monkeypatch.setenv("GNM_LLM_MODEL", "test")
    monkeypatch.delenv("GNM_HERMES_PYTHON", raising=False)
    monkeypatch.delenv("GNM_LLM_KEY", raising=False)

    def respond(req):
        calls.append(json.loads(req.content))
        rows = [dict(choices=[dict(delta=dict(content=c))]) for c in raw]
        rows.append(dict(choices=[dict(delta={}, finish_reason="stop")]))
        return httpx.Response(
            200, text="".join("data: " + json.dumps(r) + "\n\n" for r in rows)
        )

    return httpx.MockTransport(respond)


@pytest.mark.parametrize(
    "lang,first,last",
    [
        ("fr", "Un chat malade, ça inquiète.", "Mais le vétérinaire est confiant."),
        ("en", "That is scary,", "but he is safe now."),
        ("ru", "Я понимаю твою тревогу,", "но ему уже лучше."),
    ],
)
def test_directed_turn(monkeypatch, lang, first, last):
    calls = []
    raw = f"[empathetic] {first} [relieved] {last}"

    async def go():
        history = []
        async with httpx.AsyncClient(
            transport=provider(monkeypatch, raw, calls)
        ) as client:
            items = [
                e
                async for e in polystrata.events(
                    client, "Test", lang, history, fish_expression=True
                )
            ]
        assert (
            len(calls) == 1
            and "sans balises, code" not in calls[0]["messages"][0]["content"]
        )
        assert [x["type"] for x in items] == ["delta", "complete"]
        end = items[-1]
        assert (
            end["reply"]
            == end["speech"]
            == history[-1]["content"]
            == first + " " + last
        )
        assert end["direction"].caption == raw
        assert end["direction"].parts == (("empathetic", first), ("relieved", last))

    asyncio.run(go())


@pytest.mark.parametrize(
    "engine,expressive", [("qwen", False), ("fish", True), ("fish", False)]
)
def test_native_fast_voice(monkeypatch, engine, expressive):
    async def go():
        ws = Socket()
        ready = ws.input.get_nowait()
        ws.input.get_nowait()
        ws.input.put_nowait(ready)
        fish = engine == "fish"
        ws.command(
            "user.message",
            text="Bonjour",
            web="off",
            provider="polystrata",
            voice="Laura" if fish else "serena",
            tts_engine=engine,
            fast_voice=True,
            fish_expression=expressive,
        )
        raw = (
            "[happy] Bravo, ça y est ! [curious] C'est dans quel domaine, ce poste ?"
            if expressive
            else "Bonjour, tout va bien. Et toi ?"
            if fish
            else "Bonjour, tout va bien."
        )
        transcript = (
            "Bravo, ça y est ! C'est dans quel domaine, ce poste ?"
            if expressive
            else raw
        )
        calls = []
        sent = []
        transport = provider(monkeypatch, raw, calls)
        for mod in (speech_api, voice):
            monkeypatch.setattr(mod, "REMOTE_TTS", speech_api.FISH)
        monkeypatch.setattr(voice, "FISH_VOICES", {"Laura": "a" * 32})
        monkeypatch.setenv("GNM_TTS_DEFAULT", "qwen")
        monkeypatch.setenv("GNM_TTS_MODEL", "s3-pro")
        monkeypatch.setenv("GNM_TTS_KEY", "test")

        class Blocks(httpx.AsyncByteStream):
            async def __aiter__(self):
                yield bytes([1, 2]) * 8000
                assert any(
                    e["type"] == "assistant.audio.chunk" and e.get("progressive")
                    for e in ws.events
                )
                yield bytes([1, 2]) * 4000

        async def route(req):
            if req.url.path.endswith("chat/completions"):
                return await transport.handle_async_request(req)
            payload = json.loads(req.content)
            sent.append(payload.get("text") if fish else payload.get("input"))
            return httpx.Response(
                200, headers={"content-type": "audio/pcm"}, stream=Blocks()
            )

        async def create(text, language, speaker, emotion, blob, *, streamed):
            assert text == transcript and len(blob) == 24044
            return dict(
                utterance_id=streamed[0],
                tts_ms=10,
                align_ms=1,
                duration=0.5,
                visemes=[],
                words=[],
                audio_url="a",
                timeline_url="t",
            )

        monkeypatch.setattr(speech_api, "create", create)
        client = httpx.AsyncClient
        monkeypatch.setattr(
            httpx,
            "AsyncClient",
            lambda **kw: client(transport=httpx.MockTransport(route), **kw),
        )
        task = asyncio.create_task(dialogue.conversation(ws))
        try:
            await asyncio.wait_for(ws.done.wait(), 4)
        finally:
            await finish(ws, task)
        assert ws.events[-1]["type"] == "assistant.audio.completed", ws.events[-1]
        assert sent == [raw]
        assert ("[happy]" in calls[0]["messages"][0]["content"]) == expressive
        completed = next(
            e for e in ws.events if e["type"] == "assistant.response.completed"
        )
        assert (
            completed["text"] == transcript
            and completed.get("caption", transcript) == raw
        )
        assert [
            e["offset"] for e in ws.events if e["type"] == "assistant.audio.chunk"
        ] == [0, 16000]
        assert next(e for e in ws.events if e["type"] == "assistant.audio.ready")[
            "progressive"
        ]

    asyncio.run(go())