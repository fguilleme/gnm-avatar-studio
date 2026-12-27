import asyncio
import os

import pytest

from backend import dialogue, portable, smart_turn
from backend.anticipate import EarlyFinal
from backend.live_audio import Preview, as_wav
from test_remote_parallel import Socket, finish


def test_model_opt_in(monkeypatch, tmp_path):
    monkeypatch.delenv("GNM_SMART_TURN", raising=False)
    assert smart_turn.load() is None
    wrong = tmp_path / "wrong.onnx"
    wrong.write_bytes(b"not the pinned model")
    monkeypatch.setenv("GNM_SMART_TURN", str(wrong))
    assert smart_turn.load() is None


def test_fine_frames_reserve_last_decode_for_a_sustained_pause(monkeypatch):
    async def run():
        async def decode():
            return None, None

        early = EarlyFinal()
        monkeypatch.setattr(early, "decode", decode)
        voice = b"\x00\x10" * 640
        early.feed(voice)
        for _ in range(3):
            early.feed(bytes(1280))
        assert early.attempts == 1
        for _ in range(2):
            early.feed(voice)
            for _ in range(6):
                early.feed(bytes(1280))
            assert early.task is None
        early.feed(bytes(1280))
        assert early.attempts == 2 and early.task is not None
        await early.task

    asyncio.run(run())


@pytest.mark.skipif(not os.getenv("QA_SMART_TURN"), reason="optional offline weights")
def test_real_model(monkeypatch):
    monkeypatch.setenv("GNM_SMART_TURN", os.environ["QA_SMART_TURN"])
    model = smart_turn.load()
    assert model is not None
    score = model.score(bytes(32000))
    assert score is not None and 0 <= score <= 1
    assert model.score(bytes(320000)) == model.score(bytes(256000))


@pytest.mark.parametrize("action", ["quiet", "resume", "close", "error"])
def test_only_one_current_pause_hint(action, monkeypatch):
    async def run():
        events = []
        calls = []

        async def send(kind, **data):
            events.append((kind, data))

        async def decode():
            return None, None

        class Model:
            def score(self, pcm):
                calls.append(len(pcm))
                if action == "error":
                    raise RuntimeError("failed inference")
                return 0.95

        early = EarlyFinal()
        monkeypatch.setattr(early, "decode", decode)
        preview = Preview(None, send, fast=True, early=early, turn_model=Model())
        preview.first = 1.5
        voice = b"\x00\x10" * 640
        for _ in range(20):
            preview.feed(voice)
        for _ in range(11):
            preview.feed(bytes(1280))
        assert preview.turn_task is None
        preview.feed(bytes(1280))
        task = preview.turn_task
        assert task is not None
        if action == "resume":
            preview.feed(voice)
        if action == "close":
            await preview.close()
        else:
            await task
            preview.feed(bytes(1280))
            await preview.close()
            assert calls == [32 * 1280]
        early.discard()
        if action == "quiet":
            assert events == [("turn.hint", {"audio_end": 1.28, "probability": 0.95})]
        else:
            assert not events

    asyncio.run(run())


@pytest.mark.parametrize("missing", [False, True])
def test_stream_commit_requires_every_sample(monkeypatch, missing):
    monkeypatch.setattr(smart_turn, "model", object())
    monkeypatch.setenv("GNM_VULKAN_FINAL", "1")
    monkeypatch.setattr(portable, "vulkan_preview_enabled", lambda: True)
    monkeypatch.setattr(dialogue.fast_voice, "warmup", lambda: None)
    captured = []

    async def transcribe(client, audio, mime):
        captured.append((audio, mime))
        return ""  # Stop before completion or synthesis.

    monkeypatch.setattr(dialogue, "transcribe", transcribe)

    async def run():
        ws = Socket()
        ws.input = asyncio.Queue()
        ws.command("client.ready", stream=True)
        ws.command("user.speech.started", stream=True, fast_voice=True)
        frames = [bytes([i]) * 1280 for i in range(1, 7)]
        for frame in frames[1 if missing else 0 :]:
            ws.input.put_nowait(dict(type="websocket.receive", bytes=frame))
        pcm = b"".join(frames)
        ws.command(
            "user.speech.ended", text="audio/wav", fast_voice=True, pcm_bytes=len(pcm)
        )
        task = asyncio.create_task(dialogue.conversation(ws))
        try:
            await asyncio.wait_for(ws.done.wait(), 2)
            assert ws.events[0]["smart_turn"]
            if missing:
                assert not captured
                assert ws.events[-1]["message"] == "Incomplete PCM capture"
            else:
                assert captured == [(as_wav(pcm, 16000), "audio/wav")]
        finally:
            await finish(ws, task)

    asyncio.run(run())
