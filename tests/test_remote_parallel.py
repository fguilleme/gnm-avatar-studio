"""Exercise the WebSocket bridge with controlled HTTP completion order."""

import asyncio
import base64
import json
from types import SimpleNamespace

import httpx
import pytest
from fastapi import WebSocketDisconnect

from backend import dialogue, speech_api, voice


class Socket:
    url = SimpleNamespace(hostname="127.0.0.1")

    def __init__(self):
        self.input = asyncio.Queue()
        self.events = []
        self.done = asyncio.Event()
        self.seq = 0
        self.command("client.ready", stream=True, recover=True)
        self.command("user.message", text="Bonjour", web="off")

    def command(self, kind, **args):
        self.seq += 1
        self.input.put_nowait(
            {
                "type": "websocket.receive",
                "text": json.dumps(dict(type=kind, seq=self.seq, **args)),
            }
        )

    async def accept(self):
        pass

    async def receive(self):
        item = await self.input.get()
        if item is None:
            raise WebSocketDisconnect()
        return item

    async def send_json(self, event):
        self.events.append(event)
        if event["type"] in (
            "assistant.audio.completed",
            "conversation.error",
            "assistant.interrupted",
        ):
            self.done.set()


WORDS = ("Bonjour.", "Merci.", "Au revoir.")


def setup_turn(monkeypatch, handle):
    async def events(*args, **kwargs):
        for text in WORDS:
            yield dict(type="speech", text=text)
        yield dict(type="complete", reply=" ".join(WORDS), speech=" ".join(WORDS))

    async def create(text, language, speaker, emotion, blob, *, streamed):
        uid, ms = streamed
        assert blob[44:] == bytes([WORDS.index(text)]) * 9600
        return dict(
            utterance_id=uid,
            tts_ms=ms,
            align_ms=1,
            audio_url="a",
            timeline_url="t",
            spoken_text=text,
        )

    monkeypatch.setattr(speech_api, "REMOTE_PARALLEL", 2)
    monkeypatch.setattr(speech_api, "remote_slots", asyncio.BoundedSemaphore(2))
    monkeypatch.setattr(dialogue.polystrata, "events", events)
    monkeypatch.setattr(dialogue.polystrata, "endpoint", lambda: True)
    monkeypatch.setattr(speech_api, "create", create)
    for module in (voice, speech_api):
        monkeypatch.setattr(module, "REMOTE_TTS", "https://api.openai.com/v1")
    monkeypatch.setenv("GNM_TTS_MODEL", "test")
    monkeypatch.delenv("GNM_TTS_KEY", raising=False)
    monkeypatch.delenv("GNM_TTS_STYLE", raising=False)
    factory = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kw: factory(transport=httpx.MockTransport(handle), **kw),
    )

    def unexpected_sync_call(*args, **kwargs):
        pytest.fail("Duplicate or synchronous speech request")

    monkeypatch.setattr(httpx.Client, "send", unexpected_sync_call)


async def finish(ws, task):
    ws.input.put_nowait(None)
    await asyncio.wait_for(task, 2)


def test_out_of_order_http_ordered_pcm(monkeypatch):
    async def run():
        first = asyncio.Event()
        second = asyncio.Event()
        calls = []

        async def post(req):
            i = WORDS.index(json.loads(req.content)["input"])
            calls.append(i)
            if i == 0:
                await first.wait()
            if i == 1:
                second.set()
            return httpx.Response(200, content=bytes([i]) * 9600)

        setup_turn(monkeypatch, post)
        ws = Socket()
        task = asyncio.create_task(dialogue.conversation(ws))
        try:
            await asyncio.wait_for(second.wait(), 1)
            await asyncio.sleep(0.03)
            assert calls == [0, 1]
            assert not any(e["type"].startswith("assistant.audio.") for e in ws.events)
            first.set()
            await asyncio.wait_for(ws.done.wait(), 2)
            assert calls == [0, 1, 2]
            assert ws.events[-1]["type"] == "assistant.audio.completed"
            packets = [e for e in ws.events if "segment" in e]
            assert [(e["segment"], e["type"]) for e in packets] == [
                (i, "assistant.audio." + kind)
                for i in range(3)
                for kind in ("chunk", "ready")
            ]
            for pcm, clip in zip(packets[::2], packets[1::2]):
                assert pcm["utterance_id"] == clip["utterance_id"]
                assert base64.b64decode(pcm["pcm"]) == bytes([pcm["segment"]]) * 9600
        finally:
            first.set()
            await finish(ws, task)

    asyncio.run(run())


@pytest.mark.parametrize("limit", [1, 2])
def test_shared_request_limit(monkeypatch, limit):
    async def run():
        active = 0
        high = 0

        async def post(req):
            nonlocal active, high
            active += 1
            high = max(high, active)
            await asyncio.sleep(0.035)
            active -= 1
            return httpx.Response(
                200,
                content=bytes([WORDS.index(json.loads(req.content)["input"])]) * 9600,
            )

        setup_turn(monkeypatch, post)
        monkeypatch.setattr(
            speech_api, "remote_slots", asyncio.BoundedSemaphore(limit), raising=False
        )
        sockets = [Socket(), Socket()]
        tasks = [asyncio.create_task(dialogue.conversation(ws)) for ws in sockets]
        try:
            for ws in sockets:
                await asyncio.wait_for(ws.done.wait(), 2)
                assert ws.events[-1]["type"] == "assistant.audio.completed"
            assert high == limit
        finally:
            for ws, task in zip(sockets, tasks):
                await finish(ws, task)

    asyncio.run(run())


def test_config_limit(monkeypatch):
    from deploy import manage

    monkeypatch.delenv("GNM_TTS_PARALLEL", raising=False)
    legacy = manage.defaults()
    legacy.pop("tts_parallel", None)
    legacy = manage.load_settings(json.dumps(legacy))
    assert manage.tts_environment(legacy)["GNM_TTS_PARALLEL"] == "2"
    monkeypatch.setenv("GNM_TTS_PARALLEL", "1")
    cfg = manage.defaults()
    assert manage.tts_environment(cfg)["GNM_TTS_PARALLEL"] == "1"
    for invalid in [True, 0, 3, -1, "2"]:
        with pytest.raises(SystemExit):
            manage.validate(dict(cfg, tts_parallel=invalid))


def test_interrupt_stops_both_and_clears_waiters(monkeypatch):
    async def run():
        calls = []
        cancelled = []
        two = asyncio.Event()

        async def post(req):
            i = WORDS.index(json.loads(req.content)["input"])
            calls.append(i)
            if len(calls) <= 2:
                if len(calls) == 2:
                    two.set()
                try:
                    await asyncio.Event().wait()
                finally:
                    cancelled.append(i)
            return httpx.Response(200, content=bytes([i]) * 9600)

        setup_turn(monkeypatch, post)
        ws = Socket()
        task = asyncio.create_task(dialogue.conversation(ws))
        try:
            await asyncio.wait_for(two.wait(), 1)
            ws.command("interrupt")
            await asyncio.wait_for(ws.done.wait(), 1)
            assert sorted(cancelled) == [0, 1] and calls == [0, 1]
            assert not any(e["type"].startswith("assistant.audio.") for e in ws.events)
            assert ws.events[-1]["type"] == "assistant.interrupted"
            ws.done.clear()
            ws.command("user.message", text="Bonjour", web="off")
            await asyncio.wait_for(ws.done.wait(), 2)
            assert calls == [0, 1, 0, 1, 2]
            assert ws.events[-1]["type"] == "assistant.audio.completed"
        finally:
            await finish(ws, task)

    asyncio.run(run())


def test_later_http_failure_is_ordered_and_not_retried(monkeypatch):
    async def run():
        calls = []
        fail = asyncio.Event()

        async def post(req):
            i = WORDS.index(json.loads(req.content)["input"])
            calls.append(i)
            if i == 0:
                await fail.wait()
                return httpx.Response(200, content=bytes(9600))
            fail.set()
            return httpx.Response(429, content=b"private error")

        setup_turn(monkeypatch, post)
        ws = Socket()
        task = asyncio.create_task(dialogue.conversation(ws))
        try:
            await asyncio.wait_for(ws.done.wait(), 2)
            assert calls == [0, 1]
            assert ws.events[-2]["type"] == "assistant.audio.ready"
            assert ws.events[-1]["type"] == "conversation.error"
            assert (
                "429" in ws.events[-1]["message"]
                and "private" not in ws.events[-1]["message"]
            )
        finally:
            await finish(ws, task)

    asyncio.run(run())


def test_rejected_alignment_releases_window(monkeypatch):
    async def run():
        calls = []

        async def post(req):
            i = WORDS.index(json.loads(req.content)["input"])
            calls.append(i)
            return httpx.Response(200, content=bytes([i]) * 9600)

        setup_turn(monkeypatch, post)
        create = speech_api.create

        async def align(text, *args, **kwargs):
            if text != WORDS[2]:
                raise speech_api.HTTPException(
                    422, "bad alignment"
                ) from speech_api.AlignmentRejected("fixture")
            return await create(text, *args, **kwargs)

        monkeypatch.setattr(speech_api, "create", align)
        ws = Socket()
        task = asyncio.create_task(dialogue.conversation(ws))
        try:
            await asyncio.wait_for(ws.done.wait(), 2)
            assert calls == [0, 1, 2]
            assert [
                e["segment"]
                for e in ws.events
                if e["type"] == "assistant.audio.skipped"
            ] == [0, 1]
            assert (
                ws.events[-2]["type"] == "assistant.audio.ready"
                and ws.events[-2]["segment"] == 2
            )
            assert ws.events[-1]["skipped"] == 2
        finally:
            await finish(ws, task)

    asyncio.run(run())


def test_first_segment_is_not_held_for_later_text(monkeypatch):
    async def run():
        ws = Socket()
        first_sent = asyncio.Event()

        async def post(req):
            first_sent.set()
            return httpx.Response(200, content=bytes(9600))

        async def stream(*a, **kw):
            yield dict(type="speech", text=WORDS[0])
            await first_sent.wait()
            yield dict(type="complete", reply=WORDS[0], speech=WORDS[0])

        setup_turn(monkeypatch, post)
        monkeypatch.setattr(dialogue.polystrata, "events", stream)
        task = asyncio.create_task(dialogue.conversation(ws))
        try:
            await asyncio.wait_for(ws.done.wait(), 2)
            assert ws.events[-1]["type"] == "assistant.audio.completed"
            assert ws.events[-1]["total"] == 1
        finally:
            await finish(ws, task)

    asyncio.run(run())
