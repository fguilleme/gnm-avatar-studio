"""One provisional local completion per pause; only confirmed turns may speak."""

import asyncio
from test_remote_parallel import Socket, finish
from backend import dialogue, portable

PHRASE = "Quelle couleur préfères-tu ?"
CFG = dict(provider="polystrata", web="off", persona="Une phrase courte.")
LOUD = b"\x10\x07" * 3200
QUIET = bytes(6400)


def wire(monkeypatch, tmp_path, calls, audio, final=PHRASE):
    monkeypatch.setenv("GNM_ANTICIPATE", "1")
    monkeypatch.setenv("GNM_LLM_URL", "http://127.0.0.1:8081/v1")
    monkeypatch.setenv("GNM_LLM_MODEL", "local")
    monkeypatch.setenv("GNM_CONVERSATION_DIR", str(tmp_path))
    monkeypatch.setenv("GNM_WHISPER_MODEL", "test")
    monkeypatch.setattr(dialogue.classifier, "get_classifier", lambda: None)

    async def recognize(*args, **kw):
        return PHRASE

    async def transcribe(*args):
        return final

    async def stream(client, base, body):
        calls.append(body["messages"][-1]["content"])
        yield "Bleu." if calls[-1] == PHRASE else "Rouge."

    async def clip(*args, **kw):
        audio.append(args)
        return dict(
            utterance_id="clip", timeline_url="t", audio_url="a", tts_ms=0, align_ms=1
        )

    monkeypatch.setattr(portable, "recognize", recognize)
    monkeypatch.setattr(dialogue, "transcribe", transcribe)
    monkeypatch.setattr(dialogue.polystrata, "_stream", stream)
    monkeypatch.setattr(dialogue, "stream_fr", clip)


async def start(cfg=CFG):
    ws = Socket()
    ws.input = asyncio.Queue()
    ws.command("client.ready", stream=True)
    ws.command("avatar.select", avatar="a" * 32, conversation_id="1" * 32)
    ws.command("user.speech.started", stream=True, **cfg)
    task = asyncio.create_task(dialogue.conversation(ws))
    for _ in range(5):
        ws.input.put_nowait(dict(type="websocket.receive", bytes=LOUD))
    await wait(lambda: any(m["type"] == "transcription.partial" for m in ws.events))
    for _ in range(2):
        ws.input.put_nowait(dict(type="websocket.receive", bytes=QUIET))
    return ws, task


async def wait(ok):
    async with asyncio.timeout(1):
        while not ok():
            await asyncio.sleep(0.005)


async def submit(ws, cfg=CFG):
    ws.command("user.speech.ended", text="audio/wav", **cfg)
    ws.input.put_nowait(dict(type="websocket.receive", bytes=bytes(500)))
    await asyncio.wait_for(ws.done.wait(), 2)
    assert ws.events[-1]["type"] == "assistant.audio.completed", ws.events[-1]
    return next(
        m["text"] for m in ws.events if m["type"] == "assistant.response.completed"
    )


def history():
    m = dialogue.memory
    return m.load(
        m.scope(
            "a" * 32, "1" * 32, ("portable", dialogue.polystrata.endpoint(), "local")
        )
    )[1]


def test_match(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def check():
        ws, task = await start()
        try:
            await wait(lambda: calls)
            assert calls == [PHRASE]
            assert history() == [] and not audio
            assert not any(m["type"].startswith("assistant.") for m in ws.events)
            assert await submit(ws) == "Bleu."
            assert calls == [PHRASE] and len(audio) == 1
            info = next(
                e for e in ws.events if e["type"] == "assistant.response.started"
            )
            assert info["draft_status"] == "reused" and info["model_first_ms"] >= 0
            assert info["model_at_ms"] < 0
            assert [v["content"] for v in history()] == [PHRASE, "Bleu."]
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_correction(monkeypatch, tmp_path):
    final = "Quelle couleur ne préfères-tu pas ?"
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio, final)

    async def check():
        ws, task = await start()
        try:
            await wait(lambda: calls)
            assert await submit(ws) == "Rouge."
            assert calls == [PHRASE, final] and [a[0] for a in audio] == ["Rouge."]
            info = next(
                e for e in ws.events if e["type"] == "assistant.response.started"
            )
            assert info["draft_status"] == "discarded" and info["model_at_ms"] >= 0
            assert [v["content"] for v in history()] == [final, "Rouge."]
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_stale_history(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)
    m = dialogue.memory

    async def check():
        ws, task = await start()
        try:
            await wait(lambda: calls)
            m.save(
                m.scope(
                    "a" * 32,
                    "1" * 32,
                    ("portable", dialogue.polystrata.endpoint(), "local"),
                ),
                None,
                [dict(role="user", content="autre onglet")],
            )
            assert await submit(ws) == "Bleu."
            assert calls == [PHRASE, PHRASE] and len(audio) == 1
            assert [v["content"] for v in history()] == [
                "autre onglet",
                PHRASE,
                "Bleu.",
            ]
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_resume_and_interrupt(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def check():
        stopped = asyncio.Event()

        async def hold(*args):
            try:
                calls.append(True)
                yield None
                await asyncio.Event().wait()
            finally:
                stopped.set()

        monkeypatch.setattr(dialogue.polystrata, "_stream", hold)
        ws, task = await start()
        try:
            await wait(lambda: calls)
            ws.input.put_nowait(dict(type="websocket.receive", bytes=LOUD))
            await wait(stopped.is_set)
            ws.command("interrupt")
            await wait(ws.done.is_set)
            assert not audio and not history() and not dialogue.memory.active
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_local_only(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def check():
        for k, v in [
            ("GNM_ANTICIPATE", "0"),
            ("GNM_LLM_URL", "https://example.org/v1"),
            ("GNM_HERMES_PYTHON", "python"),
            ("GNM_LLM_URL", "http://127.0.0.1:8081/v1/other"),
            ("GNM_LLM_KEY", "example"),
        ]:
            with monkeypatch.context() as mp:
                mp.setenv(k, v)
                ws, task = await start()
                await asyncio.sleep(0.035)
                await finish(ws, task)
        assert calls == [] and not audio

    asyncio.run(check())


def test_failure_recovers(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def fail(*args):
        calls.append(True)
        if len(calls) == 1:
            raise TimeoutError()
        yield "Merci."

    monkeypatch.setattr(dialogue.polystrata, "_stream", fail)

    async def check():
        ws, task = await start()
        try:
            await wait(lambda: calls)
            assert await submit(ws) == "Merci."
            assert len(calls) == 2 and len(audio) == 1
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_final_during_startup(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def check():
        started = asyncio.Event()

        async def slow(*args):
            calls.append(True)
            started.set()
            await asyncio.sleep(0.06)
            yield "Vert."

        monkeypatch.setattr(dialogue.polystrata, "_stream", slow)
        ws, task = await start()
        try:
            await wait(started.is_set)
            assert await submit(ws) == "Vert."
            assert len(calls) == 1 and len(audio) == 1
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_automatic_web_waits_for_final(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def weather(*args, **kwargs):
        return "Quel temps fait-il à Paris aujourd'hui ?"

    monkeypatch.setattr(portable, "recognize", weather)

    async def check():
        ws, task = await start(dict(CFG, web="auto"))
        try:
            await asyncio.sleep(0.035)
            assert not calls and not audio
            assert not any(e["type"].startswith("assistant.web") for e in ws.events)
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_web_final_discards_non_web_draft(monkeypatch, tmp_path):
    calls, audio, searches = [], [], []
    final = "Léa, va chercher sur Internet les anneaux de Saturne"
    wire(monkeypatch, tmp_path, calls, audio, final)

    async def lookup(kind, terms, language):
        searches.append((kind, terms, language))
        return []

    monkeypatch.setattr(dialogue.web_lookup, "lookup", lookup)

    async def check():
        cfg = dict(CFG, web="auto")
        ws, task = await start(cfg)
        try:
            await wait(lambda: calls)
            assert not searches and not audio
            reply = await submit(ws, cfg)
            assert searches == [("search", "les anneaux de Saturne", "fr")]
            assert "pas pu vérifier" in reply
            assert calls == [PHRASE] and history() == []
            assert [a[0] for a in audio] == [reply.replace("’", "'")]
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_reserved_style_leaves_room_for_the_other_speaker():
    cfg = dialogue.Command(seq=1, type="user.message", **CFG)
    assert cfg.delivery == CFG["persona"]
    quiet = cfg.model_copy(update={"temperament": "reserved"})
    assert "une seule phrase" in quiet.delivery
    assert "sans question" in quiet.delivery
    assert quiet.persona == cfg.persona


def test_temperament_changes_delivery_not_the_user_turn(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def stream(client, base, body):
        system, user = body["messages"]
        assert user == {"role": "user", "content": PHRASE}
        calls.append(system["content"])
        yield "Bleu."

    monkeypatch.setattr(dialogue.polystrata, "_stream", stream)

    async def check():
        ws, task = await start(dict(CFG, temperament="gentle"))
        try:
            await wait(lambda: calls)
            assert await submit(ws, dict(CFG, temperament="playful")) == "Bleu."
            assert len(calls) == 2 and len(audio) == 1
            assert all(CFG["persona"] in prompt for prompt in calls)
            assert "douceur" in calls[0] and "malice" in calls[1]
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_changed_settings(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def check():
        ws, task = await start()
        try:
            await wait(lambda: calls)
            assert await submit(ws, dict(CFG, persona="Nouveau personnage.")) == "Bleu."
            assert calls == [PHRASE, PHRASE] and len(audio) == 1
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_avatar_change_discards_draft(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def check():
        ws, task = await start()
        try:
            await wait(lambda: calls)
            assert not dialogue.memory.active
            ws.command("avatar.select", avatar="b" * 32, conversation_id="2" * 32)
            await wait(
                lambda: sum(e["type"] == "avatar.selected" for e in ws.events) == 2
            )
            assert not history() and not audio
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_only_completed_audio_windows(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def check():
        cfg = dialogue.Command(seq=1, type="user.speech.started", **CFG)
        draft = dialogue.anticipate.Draft(None, cfg, None, None, {})
        for _ in range(6):
            draft.feed(LOUD)
        for _ in range(2):
            draft.feed(QUIET)
        draft.offer(PHRASE, 1.0)
        assert draft.task is None
        draft.offer(PHRASE, 1.2)
        await wait(lambda: calls)
        draft.offer("Autre phrase sans rapport.", 1.2)
        draft.offer(PHRASE, 1.4)
        await asyncio.sleep(0.02)
        assert calls == [PHRASE]
        draft.discard()
        for _ in range(50):
            draft.feed(LOUD)
        for _ in range(2):
            draft.feed(QUIET)
        draft.offer("Fin de fenêtre tronquée.", 11.6)
        assert draft.task is None

    asyncio.run(check())


def test_confirmed_slow_stream_not_restarted(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def check():
        async def slow(*args):
            calls.append(True)
            await asyncio.sleep(0.2)
            yield "Vert."

        native = asyncio.timeout
        monkeypatch.setattr(
            asyncio, "timeout", lambda delay: native(0.09 if delay == 12 else delay)
        )
        monkeypatch.setattr(dialogue.polystrata, "_stream", slow)
        ws, task = await start()
        try:
            await wait(lambda: calls)
            assert await submit(ws) == "Vert."
            assert len(calls) == 1 and len(audio) == 1
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_failed_draft_before_confirmation_is_not_played(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def broken(*args):
        calls.append(True)
        if len(calls) == 1:
            yield "Brouillon interrompu."
            raise TimeoutError()
        yield "Vert."

    monkeypatch.setattr(dialogue.polystrata, "_stream", broken)

    async def check():
        ws, task = await start()
        try:
            await wait(lambda: calls)
            assert await submit(ws) == "Vert."
            assert [a[0] for a in audio] == ["Vert."]
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_french_question_spacing_preserves_final_history(monkeypatch, tmp_path):
    final = PHRASE.replace(" ?", "?")
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio, final)

    async def check():
        ws, task = await start()
        try:
            await wait(lambda: calls)
            assert await submit(ws) == "Bleu."
            assert calls == [PHRASE] and len(audio) == 1
            assert [v["content"] for v in history()] == [final, "Bleu."]
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_changed_punctuation_requires_new_request(monkeypatch, tmp_path):
    final = PHRASE.replace(" ?", "!")
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio, final)

    async def check():
        ws, task = await start()
        try:
            await wait(lambda: calls)
            assert await submit(ws) == "Rouge."
            assert calls == [PHRASE, final] and len(audio) == 1
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_stalled_draft_does_not_hold_final(monkeypatch, tmp_path):
    calls, audio = [], []
    wire(monkeypatch, tmp_path, calls, audio)

    async def check():
        cancelled = asyncio.Event()

        async def stall(*args):
            calls.append(True)
            if len(calls) == 1:
                try:
                    await asyncio.sleep(0.8)
                finally:
                    cancelled.set()
                yield "En retard."
            else:
                yield "Vert."

        monkeypatch.setattr(dialogue.polystrata, "_stream", stall)
        ws, task = await start()
        try:
            await wait(lambda: calls)
            assert await submit(ws) == "Vert."
            await wait(cancelled.is_set)
            assert len(calls) == 2 and [a[0] for a in audio] == ["Vert."]
        finally:
            await finish(ws, task)

    asyncio.run(check())

def test_weak_restart_discards_private_draft(monkeypatch):
    from backend.anticipate import Draft
    from unittest.mock import Mock
    monkeypatch.setenv('GNM_LOCAL_TURN', '1')
    d = Draft(None, None, None, None, True)
    d.maybe_start = lambda: None
    job = d.task = Mock()
    d.buffer = object()
    d.feed((130).to_bytes(2, 'little') * 640)
    job.cancel.assert_called_once()
    assert d.task is None and d.buffer is None and d.voiced == 640

def test_early_falling_tail(monkeypatch):
    from backend.anticipate import EarlyFinal
    monkeypatch.setenv('GNM_LOCAL_TURN', '1')
    async def check():
        for declining in [False, True]:
            v=EarlyFinal()
            for k in [3000]*24 + ([1800,600] if declining else [3000,3000]):
                v.feed(k.to_bytes(2,'little')*640)
            for _ in range(3): v.feed(bytes(1280))
            assert bool(v.task) == declining
            v.feed((130).to_bytes(2,'little')*640)
            assert not v.task
    asyncio.run(check())


def test_guarded_english_text_only(monkeypatch):
    from backend.anticipate import Draft
    for k in ('GNM_PERFORM','GNM_GUARDED_DRAFT','GNM_LOCAL_TURN','GNM_LANGUAGE_TURN'):
        monkeypatch.setenv(k,'1')
    async def check():
        c=dialogue.Command(seq=1,type='user.speech.started',provider='polystrata',fast_voice=True,tts_engine='fish',web='off',reply_language='auto')
        d=Draft(None,c,None,None,True)
        d.feed(LOUD); d.feed(QUIET); d.feed(QUIET)
        d.offer('Hello, what is your favorite color?',.5)
        assert not d.task  # No local pass: leave the router in control.
        d.offer('Hello, my name is Alex. What is your favorite color?',.6)
        assert d.task and d.cfg.language=='en' and c.language=='fr' and not d.prepare
        assert not d.matches(c,d.text,False)
        d.feed(LOUD)
        assert not d.task
    asyncio.run(check())
