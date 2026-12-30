import asyncio
import json
from pathlib import Path
import pytest
from backend import classifier, voice
from deploy import manage
from backend.reactions import Listener, Window


def test_local_default(monkeypatch):
    monkeypatch.delenv("GNM_REACTIONS", raising=False)
    cfg = manage.defaults()
    assert cfg["reactions"] == "horizon"
    assert manage.reaction_environment(cfg)["GNM_REACTIONS"] == "horizon"
    assert "GNM_REACTIONS" not in manage.environment(cfg)
    cfg.pop("reactions")
    assert manage.load_settings(json.dumps(cfg))["reactions"] == "horizon"
    for value in ("local", "horizon", "minilm", "off"):
        monkeypatch.setenv("GNM_REACTIONS", value)
        assert manage.reaction_environment(manage.defaults())["GNM_REACTIONS"] in (
            "horizon",
            "minilm",
            "off",
        )


def test_offline_missing(monkeypatch, tmp_path):
    monkeypatch.setenv("GNM_HORIZON_DIR", str(tmp_path))
    monkeypatch.setenv("GNM_REACTIONS", "local")
    classifier.get_classifier.cache_clear()
    m = classifier.get_classifier()
    m.ready.result()
    d = asyncio.run(m.classify("listener", "fr", "Une magnifique victoire !", ""))
    assert d.uncertain and d.engine == "Horizon unavailable"
    classifier.get_classifier.cache_clear()


def test_qwen_subprocess_does_not_receive_studio_secrets(monkeypatch, tmp_path):
    monkeypatch.setattr(voice, "ROOT", tmp_path)
    (tmp_path / "evidence").mkdir()
    captured = {}
    monkeypatch.setattr(voice, "QWEN", tmp_path)
    monkeypatch.setattr(voice, "REMOTE_TTS", "")
    monkeypatch.setattr(voice, "VOICES", ("serena",))
    for name, value in {
        "GNM_LLM_KEY": "llm-secret",
        "GNM_TTS_KEY": "tts-secret",
        "HERMES_HOME": "/private/hermes",
    }.items():
        monkeypatch.setenv(name, value)

    def run_process(args, **kwargs):
        captured.update(kwargs["env"])
        output = Path(args[args.index("-o") + 1])
        output.write_bytes(b"RIFF")

    monkeypatch.setattr(voice.subprocess, "run", run_process)

    assert voice.render("Hello", "en", "serena", "neutral") == b"RIFF"
    assert (
        not {
            "GNM_LLM_KEY",
            "GNM_TTS_KEY",
            "HERMES_HOME",
        }
        & captured.keys()
    )
    assert captured["PATH"]


def test_model_outputs():
    from backend.horizon_model import probabilities
    import numpy as np

    assert probabilities([[10000, -9000, 0]], 3, False).tolist() == [1, 0, 0]
    assert probabilities([[10000, 9000, 0]], 3, True).tolist() == [1, 1, 0.5]
    for bad in ([[1, 2]], [[0, 0, np.nan]], [[0, 1, 2], [0, 1, 2]]):
        with pytest.raises(ValueError):
            probabilities(bad, 3, False)


@pytest.fixture(scope="module")
def real():
    from backend.horizon_model import locate

    try:
        locate("sentiment")
        locate("emotions")
        __import__("tokenizers")
    except (ValueError, ImportError):
        pytest.skip("prepare pinned Horizon first")
    from backend.horizon import Horizon

    h = Horizon()
    h.ready.result()
    assert h.engine == "Horizon"
    yield h
    h.close()


def test_real_outcomes(real):
    def d(x, ctx=""):
        return asyncio.run(real.classify("listener", "fr", x, ctx))

    before = "Mon chat était gravement malade."
    bad = d(before)
    assert bad.tone == "concern" and "sadness" in bad.labels
    assert bad.pair_ms > 0
    assert d("qu’il est guéri.", before).tone == "relief"
    assert d("qu’il ne pourra pas le sauver.", before).tone in ("concern", "empathy")
    assert (
        d("Enfin, tous les tests passent !", "La compilation a échoué ce matin.").tone
        == "relief"
    )
    assert d("Au fait, le courrier est sur la table.", before).context_ms == 0
    assert d("Elle l’était.", "Ma valise était-elle endommagée ?").uncertain
    for state in ("annulé", "maintenu"):
        assert d(
            "On me l’a confirmé.", f"J’ai demandé si le vol était {state}."
        ).uncertain
    for x in (
        "Heureusement…",
        "Il a dit “je suis furieux”",
        "Je ne suis pas triste",
        "Si je gagnais la course",
        "Je voulais dire…",
    ):
        assert d(x, before).uncertain, x
    assert d("Elle s’en est sortie.", before).context_ms > 0
    assert d("Il n’est pas guéri.", before).tone not in ("positive", "relief")
    assert d("Je viens de remporter un trophée !", before).tone == "positive"


def test_boundaries():
    w = Window()
    w.update("Mon voisin était vraiment malade")
    last, ctx = w.update(
        "Mon voisin était vraiment malade le médecin vient de me dire qu’il est rétabli"
    )
    assert last.startswith("qu’il") and "malade" in ctx
    last, ctx = w.update(
        "mon voisin était vraiment malade le médecin vient de me dire qu’il est rétabli au fait le train arrive"
    )
    assert "rétabli" not in last and not ctx
    w = Window()
    assert "pouvoir" in w.update("Il ne va… euh… pas pouvoir rentrer")[0]
    assert "ne" in w.current


def test_live_revisions(real):
    async def case():
        sent = []

        async def send(kind, **m):
            sent.append(m)

        client = Listener(real, send, "fr")

        async def offer(text, t):
            if client.offer(text, t):
                await client.task

        s = "Mon chat était gravement malade"
        await offer(s, 1)
        assert sent[-1]["intensity"] < 0.25 and sent[-1]["gesture"] == "none"
        await offer(s, 1)
        assert len(sent) == 1
        await offer(s + " hier", 1.8)
        assert sent[-1]["attitude"] == "concerned" and sent[-1]["intensity"] > 0.35
        await offer(s + " hier. Le vétérinaire vient de me dire…", 2.4)
        assert not any(m["attitude"] == "happy" for m in sent)
        s += " hier. Le vétérinaire vient de me dire qu’il est guéri"
        await offer(s, 3)
        await offer(s + " maintenant", 3.6)
        assert sent[-1]["attitude"] == "relieved"
        await offer(s.replace("il est guéri", "il n’est pas guéri"), 4.1)
        assert (
            sent[-1]["attitude"] in ("concerned", "attentive")
            and sent[-1]["gesture"] == "none"
        )
        await offer("Au fait, les rideaux sont bleus.", 5.1)
        assert sent[-1]["attitude"] == "attentive" and sent[-1]["gesture"] == "none"
        assert sent[-1]["reason"] == "new topic"
        assert not client.offer("J’ai réussi", 4.8)
        assert not client.offer("J’ai réussi", 5.1)
        client.close()

    asyncio.run(case())


@pytest.mark.parametrize(
    "text",
    [
        "Je viens de faire une sacrée…",
        "Ouf, je viens de…",
        "Heureusement, j’ai…",
        "C’est une très belle…",
        "Et là, j’ai fait une énorme…",
        "Mais finalement…",
        "Il ne sera pas…",
    ],
)
def test_early_positive(real, text):
    d = asyncio.run(real.classify("listener", "fr", text, "Une erreur grave."))
    assert d.uncertain and d.tone == "neutral", text


def test_timeout_and_cancel(monkeypatch):
    from backend import horizon
    import time
    import threading

    gate = threading.Event()

    class Fake:
        def __init__(self, name):
            self.name = name

        def __call__(self, t):
            if self.name == "emotions":
                gate.wait(0.6)
            if t == "failure":
                raise RuntimeError("invalid")
            return {"negative": 0.95, "neutral": 0.04, "positive": 0.01}

        def active(self, q):
            return ()

    monkeypatch.setattr(horizon, "Model", Fake)
    monkeypatch.setenv("GNM_HORIZON_TIMEOUT_MS", "70")
    m = horizon.Horizon()
    m.ready.result()

    async def case():
        start = time.perf_counter()
        d = await m.classify("listener", "fr", "Cela me peine.", "")
        assert d.tone == "concern" and d.engine == "Horizon sentiment"
        assert time.perf_counter() - start < 0.4
        gate.set()
        assert (await m.classify("listener", "fr", "failure", "")).uncertain

    try:
        asyncio.run(case())
    finally:
        gate.set()
        m.close()


def test_appended_clause_is_not_a_repair_or_a_confirmation(real):
    async def case():
        sent = []

        async def send(kind, **m):
            sent.append(m)

        first = "Je suis déçu du résultat."
        second = "Je suis tellement fier de ma fille !"
        client = Listener(real, send, "fr")
        both = first + " " + second
        for t, text in enumerate([first, first, both, both], 1):
            assert client.offer(text, t) and client.task is not None
            await client.task
        assert sent[2]["attitude"] != "happy"
        assert sent[3]["attitude"] == "happy" and not sent[3]["correction"]
        assert client.offer(first + " Je suis déçu du résultat final.", 5)
        assert client.task is not None
        await client.task
        assert sent[-1]["correction"] and sent[-1]["gesture"] == "none"
        client.close()

        # A long shared opening across two distinct clauses is not evidence
        # that the first ASR guess was right, even when both are positive.
        client = Listener(real, send, "fr")
        another = second + " Je suis tellement fier de moi !"
        for t, text in enumerate([second, another], 1):
            assert client.offer(text, t) and client.task is not None
            await client.task
        assert sent[-1]["attitude"] == "attentive"
        client.close()

    asyncio.run(case())


def test_first_hypothesis_cannot_smile_or_be_duplicated(real):
    async def case():
        sent = []

        async def send(kind, **m):
            sent.append(m)

        client = Listener(real, send, "fr")
        s = "Une très bonne nouvelle !"
        client.offer(s, 1)
        await client.task
        assert sent[-1]["attitude"] == "attentive"
        assert not client.offer(s, 1)
        client.offer(s, 1.6)
        await client.task
        assert sent[-1]["attitude"] == "happy"
        assert not client.offer(s, 2.2)
        assert len(sent) == 2

    asyncio.run(case())


@pytest.mark.parametrize(
    "suffix,expected",
    [
        (" et…", "relieved"),
        (". Et j’ai…", "relieved"),
        (" mais…", "attentive"),
        (" et non…", "attentive"),
    ],
)
def test_linking_revision(real, suffix, expected):
    async def case():
        sent = []

        async def send(kind, **m):
            sent.append(m)

        client = Listener(real, send, "fr")
        s = "Heureusement, mes documents sont sauvés"
        for t, txt in [(1, s), (1.6, s + suffix)]:
            if client.offer(txt, t):
                await client.task
        assert sent[0]["attitude"] == "attentive"
        assert sent[-1]["attitude"] == expected, sent[-1]

    asyncio.run(case())


def test_shared_horizon_two_sockets_next_turn(real, monkeypatch):
    from backend import dialogue
    from test_remote_parallel import Socket

    class Preview:
        def __init__(self, client, send, **kw):
            self.send = send
            self.end = 0

        def feed(self, data):
            self.end += 0.8
            asyncio.create_task(
                self.send(
                    "transcription.partial", text=data.decode(), audio_end=self.end
                )
            )

        async def close(self):
            pass

    monkeypatch.setattr(dialogue, "Preview", Preview)
    monkeypatch.setattr(classifier, "get_classifier", lambda: real)

    async def case():
        sockets = [Socket(), Socket()]
        tasks = []
        for ws in sockets:
            ws.input = asyncio.Queue()
            ws.seq = 0
            ws.command("client.ready", stream=True)
            tasks.append(asyncio.create_task(dialogue.conversation(ws)))

        def reactions(ws):
            return [e for e in ws.events if e["type"] == "listener.reaction"]

        try:
            for turn in (1, 2):
                for ws in sockets:
                    ws.command("user.speech.started", stream=True, reactions=True)
                for n in (1, 2):
                    for ws, txt in zip(
                        sockets,
                        ["Quelle belle victoire !", "Mon chien est très malade."],
                    ):
                        ws.input.put_nowait(
                            {"type": "websocket.receive", "bytes": txt.encode()}
                        )
                    async with asyncio.timeout(2):
                        while not all(
                            len(reactions(ws)) >= (turn - 1) * 2 + n for ws in sockets
                        ):
                            await asyncio.sleep(0.01)
                assert [reactions(ws)[-1]["attitude"] for ws in sockets] == [
                    "happy",
                    "concerned",
                ]
                assert all(reactions(ws)[-1]["turn"] == turn for ws in sockets)
                sockets.reverse()
        finally:
            for ws in sockets:
                ws.input.put_nowait(None)
            await asyncio.gather(*tasks)

    asyncio.run(case())
