"""Exercise the local draft through the socket, never contacting a TTS service."""

import asyncio
import base64
import json

import httpx
import pytest
from test_anticipate import (
    CFG,
    LOUD,
    PHRASE,
    finish,
    history,
    start,
    submit,
    wait,
    wire,
)

from backend import dialogue, fast_voice, portable, speech_api, voice

FAST = dict(CFG, fast_voice=True, tts_engine="qwen", voice="serena")
PCM = b"\x11\x07" * 7200


def setup_voice(monkeypatch, tmp_path, posts, clips, final=PHRASE):
    wire(monkeypatch, tmp_path, [], [], final)
    monkeypatch.setattr(portable, "recognize_pcm", portable.recognize)
    # Cover all five 200 ms frames before the pause, not just the first four.
    monkeypatch.setenv("GNM_PREVIEW_FIRST_MS", "1000")
    monkeypatch.setenv("GNM_ANTICIPATE_QWEN", "1")
    monkeypatch.setattr(voice, "SPEECH_URL", "http://127.0.0.1:15003/v1/audio/speech")
    monkeypatch.setattr(speech_api, "REMOTE_TTS", "")
    monkeypatch.setattr(fast_voice, "warmup", lambda: None)

    async def stream(client, base, body, **kwargs):
        assert kwargs["fast_voice"]
        yield "Bleu." if body["messages"][-1]["content"] == PHRASE else "Rouge."

    async def post(client, request, **kwargs):
        posts.append(json.loads(request.content))
        return httpx.Response(
            200, request=request, headers={"content-type": "audio/pcm"}, content=PCM
        )

    async def save(text, lang, speaker, emotion, wav, *, streamed):
        clips.append((text, speaker, wav[44:]))
        return dict(
            utterance_id=streamed[0],
            timeline_url="t",
            audio_url="a",
            tts_ms=0,
            align_ms=1,
        )

    monkeypatch.setattr(dialogue.polystrata, "_stream", stream)
    monkeypatch.setattr(httpx.AsyncClient, "send", post)
    monkeypatch.setattr(speech_api, "create", save)


def test_first_pcm_waits_for_confirmation(monkeypatch, tmp_path):
    posts, clips = [], []
    setup_voice(monkeypatch, tmp_path, posts, clips)

    async def run():
        ws, task = await start(FAST)
        try:
            await wait(lambda: posts)
            await asyncio.sleep(0.02)
            assert not history() and not clips
            assert not any(e["type"].startswith("assistant.") for e in ws.events)
            assert await submit(ws, FAST) == "Bleu."
            assert len(posts) == 1 and clips == [("Bleu.", "serena", PCM)]
            chunks = [e for e in ws.events if e["type"] == "assistant.audio.chunk"]
            assert len(chunks) == 1 and base64.b64decode(chunks[0]["pcm"]) == PCM
            assert chunks[0]["seq"] > next(
                e["seq"] for e in ws.events if e["type"] == "transcription.completed"
            )
        finally:
            await finish(ws, task)

    asyncio.run(run())


@pytest.mark.parametrize("change", ["transcript", "voice"])
def test_changed_turn_discards_first_stream(monkeypatch, tmp_path, change):
    posts, clips = [], []
    final = "Quelle couleur détestes-tu ?" if change == "transcript" else PHRASE
    speaker = "vivian" if change == "voice" else "serena"
    setup_voice(monkeypatch, tmp_path, posts, clips, final)

    async def run():
        ws, task = await start(FAST)
        try:
            await wait(lambda: posts)
            reply = await submit(ws, dict(FAST, voice=speaker))
            assert reply == ("Rouge." if change == "transcript" else "Bleu.")
            assert len(posts) == 2 and clips == [(reply, speaker, PCM)]
            assert [v["content"] for v in history()] == [final, reply]
            assert sum(e["type"] == "assistant.audio.chunk" for e in ws.events) == 1
        finally:
            await finish(ws, task)

    asyncio.run(run())


@pytest.mark.parametrize("resume", [True, False])
def test_resume_or_interrupt_cancels_private_audio(monkeypatch, tmp_path, resume):
    posts, clips = [], []
    setup_voice(monkeypatch, tmp_path, posts, clips)

    async def run():
        ws, task = await start(FAST)
        try:
            await wait(lambda: posts)
            if resume:
                ws.input.put_nowait(dict(type="websocket.receive", bytes=LOUD))
            else:
                ws.command("interrupt")
            await wait(lambda: fast_voice._speculation.acquire(False))
            fast_voice._speculation.release()
            assert not history() and not clips
            assert not any(e["type"].startswith("assistant.audio") for e in ws.events)
        finally:
            await finish(ws, task)

    asyncio.run(run())


@pytest.mark.parametrize("mode", ["disabled", "other_url", "failed"])
def test_ordinary_synthesis_stays_available(monkeypatch, tmp_path, mode):
    posts, clips = [], []
    setup_voice(monkeypatch, tmp_path, posts, clips)
    attempted = []
    original = httpx.AsyncClient.send

    async def fail_once(client, request, **kwargs):
        if not attempted:
            attempted.append(True)
            raise httpx.ReadError("connection lost")
        return await original(client, request, **kwargs)

    if mode == "disabled":
        monkeypatch.delenv("GNM_ANTICIPATE_QWEN")
    elif mode == "other_url":
        monkeypatch.setattr(voice, "SPEECH_URL", "https://example.invalid/speech")
    else:
        monkeypatch.setattr(httpx.AsyncClient, "send", fail_once)

    async def run():
        ws, task = await start(FAST)
        try:
            if mode == "failed":
                await wait(lambda: attempted)
            else:
                await asyncio.sleep(0.05)
            assert not posts
            assert await submit(ws, FAST) == "Bleu."
            assert len(posts) == len(clips) == 1
        finally:
            await finish(ws, task)

    asyncio.run(run())


def test_only_one_pending_stream_and_expiry_frees_it(monkeypatch, tmp_path):
    posts, clips = [], []
    setup_voice(monkeypatch, tmp_path, posts, clips)

    async def run():
        args = ("Bleu.", "serena", "neutral")
        first = fast_voice.QwenOpening(*args)
        await wait(lambda: posts)
        other = fast_voice.QwenOpening(*args)
        assert await other.task is None and len(posts) == 1
        assert first.deadline is not None
        first.deadline.reschedule(asyncio.get_running_loop().time())
        assert await asyncio.wait_for(first.task, 1) is None
        assert not clips
        third = fast_voice.QwenOpening(*args)
        await wait(lambda: len(posts) == 2)
        third.discard()
        await asyncio.gather(third.task, return_exceptions=True)
        assert not clips

    asyncio.run(run())


def test_changed_voice_can_reclaim_the_speculative_slot(monkeypatch, tmp_path):
    posts, clips = [], []
    setup_voice(monkeypatch, tmp_path, posts, clips)

    async def run():
        # Another conversation is already speaking on the other slot.
        assert speech_api.stream_slots.acquire(False)
        try:
            ws, task = await start(FAST)
            try:
                await wait(lambda: posts)
                assert await submit(ws, dict(FAST, voice="vivian")) == "Bleu."
                assert clips == [("Bleu.", "vivian", PCM)]
            finally:
                await finish(ws, task)
        finally:
            speech_api.stream_slots.release()

    asyncio.run(run())


def test_no_retry_after_first_pcm(monkeypatch, tmp_path):
    posts, clips = [], []
    setup_voice(monkeypatch, tmp_path, posts, clips)

    async def broken(*args, **kwargs):
        raise ValueError("Alignment failed")

    monkeypatch.setattr(speech_api, "create", broken)

    async def run():
        ws, task = await start(FAST)
        try:
            await wait(lambda: posts)
            ws.command("user.speech.ended", text="audio/wav", **FAST)
            ws.input.put_nowait(dict(type="websocket.receive", bytes=bytes(500)))
            await wait(ws.done.is_set)
            assert ws.events[-1]["type"] == "conversation.error"
            assert len(posts) == 1
            assert sum(e["type"] == "assistant.audio.chunk" for e in ws.events) == 1
        finally:
            await finish(ws, task)

    asyncio.run(run())
