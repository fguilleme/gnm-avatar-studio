"""Private Player conversations across independent sockets; no live provider calls."""

import asyncio
import json
from test_remote_parallel import Socket, finish
from backend import dialogue

A = "a" * 32
B = "b" * 32
TOKEN = "9" * 32


async def turn(avatar=A, token=TOKEN, **kwargs):
    ws = Socket()
    ws.input = asyncio.Queue()
    ws.command("client.ready", stream=True)
    ws.command("avatar.select", avatar=avatar, conversation_id=token)
    task = asyncio.create_task(dialogue.conversation(ws))
    for _ in range(100):
        if len(ws.events) >= 2:
            break
        await asyncio.sleep(0.005)
    if len(ws.events) < 2 or ws.events[1]["type"] != "avatar.selected":
        await finish(ws, task)
        raise AssertionError(ws.events[-1])
    ws.command("user.message", text="Bonjour", web="off", **kwargs)
    try:
        await asyncio.wait_for(ws.done.wait(), 3)
    finally:
        await finish(ws, task)
    assert ws.events[-1]["type"] == "assistant.audio.completed", ws.events[-1]
    return ws.events


async def clip(*args, **kw):
    return dict(
        utterance_id="clip", timeline_url="t", audio_url="a", tts_ms=0, align_ms=1
    )


def test_ani_reconnect_and_isolation(tmp_path, monkeypatch):
    received = []

    async def agent(client, payload):
        received.append(payload)
        yield dict(
            type="complete",
            reply="Salut.",
            speech="Salut.",
            session_id="private-session-" + str(len(received)),
        )

    monkeypatch.setenv("GNM_CONVERSATION_DIR", str(tmp_path))
    monkeypatch.setattr(dialogue, "ani_events", agent)
    monkeypatch.setattr(dialogue, "stream_fr", clip)

    async def run():
        for avatar, token in [
            (A, TOKEN),
            (B, TOKEN),
            (A, TOKEN),
            (A, "1" * 32),
            (A, TOKEN),
        ]:
            events = await turn(avatar, token)
            assert "private-session-" not in json.dumps(events)
        assert [x["session_id"] for x in received] == [
            None,
            None,
            "private-session-1",
            None,
            "private-session-3",
        ]

    asyncio.run(run())


def test_persona_and_portable_history(tmp_path, monkeypatch):
    ani = []
    prompts = []

    async def agent(client, payload):
        ani.append(payload)
        yield dict(
            type="complete", reply="Salut.", speech="Salut.", session_id="only-ani"
        )

    async def stream(client, base, body):
        prompts.append(body["messages"])
        yield "Bonsoir."

    async def loaded(client):
        return "isolated-local"

    monkeypatch.setenv("GNM_CONVERSATION_DIR", str(tmp_path))
    monkeypatch.setattr(dialogue, "ani_events", agent)
    monkeypatch.setattr(dialogue.polystrata, "_stream", stream)
    monkeypatch.setattr(dialogue.polystrata, "loaded", loaded)
    monkeypatch.setattr(dialogue, "stream_fr", clip)

    async def run():
        await turn(persona="Cosmonaute")
        assert "Cosmonaute" in ani[0]["message"] and "Bonjour" in ani[0]["message"]
        assert ani[0]["profile"] != "Cosmonaute"
        for avatar in [A, B, A]:
            await turn(
                avatar,
                provider="polystrata",
                persona="Astronome" if avatar == A else "",
            )
        assert [len(p) for p in prompts] == [2, 2, 4]
        assert "Astronome" in prompts[0][0]["content"] and "Astronome" not in str(
            prompts[1]
        )
        assert [m["content"] for m in prompts[-1][1:]] == [
            "Bonjour",
            "Bonsoir.",
            "Bonjour",
        ]
        await turn()
        assert ani[-1]["session_id"] == "only-ani" and ani[-1]["message"] == "Bonjour"

    asyncio.run(run())


def test_parallel_engine_selection(tmp_path, monkeypatch):
    from backend import speech_api as api, voice
    from deploy.tts import FISH
    import pytest

    for module in (api, voice):
        monkeypatch.setattr(module, "REMOTE_TTS", FISH)
    monkeypatch.setenv("GNM_TTS_DEFAULT", "qwen")
    monkeypatch.setenv("GNM_CONVERSATION_DIR", str(tmp_path))
    monkeypatch.setattr(voice, "FISH_VOICES", {"Selene": "a" * 32})
    remote_calls = []
    aligned = []

    async def agent(client, payload):
        yield dict(
            type="complete", reply="Salut.", speech="Salut.", session_id="only-ani"
        )

    async def remote(text, speaker):
        remote_calls.append(speaker)
        return b"RIFF"

    async def local(text, speaker, *args):
        assert speaker == "vivian"
        return await api.create(
            text, "fr", speaker, "neutral", b"local", streamed=("local", 1)
        )

    async def publish(text, lang, speaker, emotion, send, segment, key, blob, elapsed):
        assert blob == b"RIFF"
        return await api.create(
            text, lang, speaker, emotion, blob, streamed=(key, elapsed)
        )

    def make(text, lang, speaker, emotion, cache, blob):
        return dict(phonemes=[], duration=1, align_ms=1), blob

    monkeypatch.setattr(dialogue, "ani_events", agent)
    monkeypatch.setattr(api, "fetch_remote", remote)
    monkeypatch.setattr(api, "_stream_attempt", local)
    monkeypatch.setattr(api, "_publish_wav", publish)
    monkeypatch.setattr(api, "make", make)
    monkeypatch.setattr(api, "cache", tmp_path)
    monkeypatch.setattr(
        api, "timeline", lambda data: aligned.append((data["voice"], data["source"]))
    )

    async def run():
        a, b = await asyncio.gather(
            turn(A, tts_engine="qwen", voice="vivian"),
            turn(B, tts_engine="fish", voice="Selene"),
        )
        assert remote_calls == ["Selene"] and sorted(aligned) == [
            ("Selene", "remote"),
            ("vivian", "qwen"),
        ]
        assert [x["id"] for x in a[0]["tts_engines"]] == ["qwen", "fish"]
        assert "a" * 32 not in json.dumps(a[0])
        with pytest.raises(ValueError):
            api.select_engine("fish", "vivian")
        with pytest.raises(ValueError):
            api.select_engine("unknown", "Selene")

    asyncio.run(run())


def test_same_thread_cannot_fork_across_tabs(tmp_path, monkeypatch):
    import pytest

    entered = asyncio.Event()
    release = asyncio.Event()
    calls = []

    async def agent(client, payload):
        calls.append(payload)
        entered.set()
        if len(calls) == 1:
            await release.wait()
        yield dict(
            type="complete", reply="Salut.", speech="Salut.", session_id="only-ani"
        )

    monkeypatch.setenv("GNM_CONVERSATION_DIR", str(tmp_path))
    monkeypatch.setattr(dialogue, "ani_events", agent)
    monkeypatch.setattr(dialogue, "stream_fr", clip)

    async def run():
        first = asyncio.create_task(turn())
        try:
            await asyncio.wait_for(entered.wait(), 2)
            with pytest.raises(AssertionError, match="another tab"):
                await turn()
        finally:
            release.set()
            await first
        await turn()
        assert len(calls) == 2 and calls[-1]["session_id"] == "only-ani"

    asyncio.run(run())


def test_invalid_handle_and_expiry(tmp_path, monkeypatch):
    from backend import conversation_memory as memory
    import pytest

    monkeypatch.setenv("GNM_CONVERSATION_DIR", str(tmp_path))
    for value in ("../etc", "hermes-session", "", "a" * 33):
        with pytest.raises(ValueError):
            dialogue.Command(
                type="avatar.select", avatar=A, conversation_id=value, seq=1
            )
    key = memory.scope(A, TOKEN, "polystrata")
    history = [dict(role="user", content=str(i)) for i in range(20)]
    memory.save(key, None, history)
    assert memory.load(key) == (None, history[-12:])
    with memory.database() as db:
        db.execute("UPDATE threads SET updated=0")
    assert memory.load(key) == (None, [])
