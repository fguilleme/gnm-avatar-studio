import asyncio
from test_anticipate import wire, start, finish, CFG, LOUD, QUIET
from backend import dialogue, portable
from backend.live_audio import as_wav


def evidence(lang, score):
    return dict(
        asr_language=lang,
        asr_raw=lang,
        asr_hint="fr",
        asr_confidence=score,
        asr_seconds=0.85,
    )


def test_same_turn(monkeypatch, tmp_path):
    calls = []
    wire(monkeypatch, tmp_path, calls, [])
    # Exercise language selection without contacting a running classifier.
    async def offline(*args, **kwargs):
        import httpx
        raise httpx.ConnectError("offline test")
    monkeypatch.setattr(dialogue.httpx.AsyncClient, "post", offline)
    monkeypatch.setenv("GNM_LANGUAGE_TURN", "1")
    monkeypatch.setenv("GNM_ANTICIPATE", "0")

    async def preview(*args, **kw):
        portable.asr_info.set(evidence("fr", 0.98))
        return "Coucou ma belle."

    async def final(*args):
        portable.asr_info.set(evidence("en", 0.79))
        return "cukou mabel"

    monkeypatch.setattr(portable, "recognize", preview)
    monkeypatch.setattr(dialogue, "transcribe", final)

    async def check():
        ws, task = await start(dict(CFG, locale="fr-FR", reply_language="auto"))
        try:
            ws.command(
                "user.speech.ended", text="audio/wav", reply_language="auto", **CFG
            )
            ws.input.put_nowait(
                dict(
                    type="websocket.receive", bytes=as_wav(LOUD * 5 + QUIET * 2, 16000)
                )
            )
            await asyncio.wait_for(ws.done.wait(), 3)
            events = {e["type"]: e for e in ws.events}
            assert events["transcription.completed"]["text"] == "Coucou ma belle.", (
                ws.events
            )
            assert events["conversation.language"]["reply"] == "fr"
            assert "Coucou ma belle." in calls[-1]
            assert "cukou" not in calls[-1]
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_scope_and_completion():
    from backend.revision import Revision

    r = Revision()
    snapshot = LOUD * 4
    prior = "Une autre phrase"
    r.compare(snapshot, prior, evidence("fr", 0.98))
    for suffix, text, lang, score, expected in [
        (QUIET, "Another craze", "en", 0.81, prior),
        (
            QUIET,
            "Une autre phrase plus longue",
            "fr",
            0.99,
            "Une autre phrase plus longue",
        ),
        (QUIET, "A different sentence", "en", 0.99, "A different sentence"),
        (LOUD, "Une autre surprise", "fr", 0.41, "Une autre surprise"),
    ]:
        result, details = r.finish(
            as_wav(snapshot + suffix, 16000), text, evidence(lang, score)
        )
        assert result == expected
    assert (
        r.finish(as_wav(QUIET + snapshot, 16000), "Other", evidence("en", 0.78))[0]
        == "Other"
    )
    assert (
        Revision().finish(as_wav(snapshot, 16000), "Other", evidence("en", 0.78))[1][
            "asr_language"
        ]
        == "fr"
    )
