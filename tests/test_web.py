"""Read-only search turns, privacy boundaries and live local inference."""

import asyncio
import os
import pytest
from backend import dialogue


def test_intent():
    intent = dialogue.web_lookup.intent
    for text in [
        "Bonjour, comment vas-tu aujourd’hui ?",
        "As-tu accès à Internet ?",
        "J'aime les nouvelles chaussures",
        "Pas de recherche sur Internet pour ça",
        "Sans Internet, quel temps fait-il à Lyon ?",
        "Cherche sur le web mon mot de passe: secret",
        "Web : mail@example.com",
        "Web : http://127.0.0.1:8081/",
        "Web : mon serveur 192.168.0.10",
    ]:
        assert intent(text) is None, text
    assert intent(
        "Cherche sur Internet la hauteur de la tour Eiffel avec antenne."
    ) == ("search", "la hauteur de la tour Eiffel avec antenne")
    assert intent("Peux-tu chercher sur le Web les anneaux de Saturne ?") == (
        "search",
        "les anneaux de Saturne",
    )
    assert (
        intent("Quelles sont les dernières actualités sur l'exploration spatiale ?")[0]
        == "news"
    )
    assert intent("Quel temps fait-il à Paris aujourd'hui ?") == ("weather", "Paris")
    assert intent("Quelle est la météo demain à Lyon ?") == ("weather", "Lyon")
    assert intent("Web : tour Eiffel", "manual") == ("search", "tour Eiffel")
    assert intent("Météo à Lyon", "manual") is None
    assert intent("Web : tour Eiffel", "off") is None
    assert intent("Quel est le prix actuel du pétrole ?")[0] == "search"


@pytest.mark.parametrize(
    "question",
    [
        "Quelle est la hauteur de la tour Eiffel avec antenne ?",
        "C'est combien le billet pour le musée du Louvre ?",
        "Tu sais qui a gagné le match PSG Marseille hier soir ?",
        "Le musée d'Orsay est ouvert dimanche ?",
        "Le prochain lancement de la fusée Ariane est prévu quand ?",
        "Combien coûte le Pixel 10 en France ?",
        "Qui est le maire de Lyon ?",
        "Tu peux me dire où en est la mission Artemis ?",
        "C'est quoi OpenStreetMap ?",
        "Les résultats du loto de samedi",
        "Qui dirige la Banque centrale européenne ?",
        "Est-ce que tu sais quand sort le nouveau film de Nolan ?",
        "Ça vaut combien un lingot d’or ?",
        "Parle-moi du nouveau télescope Euclid",
        "Quelle est la température de fusion du fer ?",
        "Le musée du Louvre est ouvert dimanche",
        "Tu peux me dire combien coûte le dernier iPhone",
        "Est-ce que tu peux me dire qui est le maire de Nice ?",
        "À quelle heure ferme la tour Eiffel ?",
        "Tu connais la date de sortie du prochain album de Muse ?",
        "Y a-t-il des trains pour Bordeaux demain ?",
    ],
)
def test_automatic_questions(question):
    assert dialogue.web_lookup.intent(question)[0] == "search"
    for mode in ("manual", "off"):
        assert dialogue.web_lookup.intent(question, mode) is None


def test_natural_weather():
    for text in (
        "Tu sais s'il va pleuvoir à Lyon demain ?",
        "Il fera beau demain à Lyon ?",
        "Il fait combien à Lyon en ce moment ?",
        "Tu peux me dire combien il fait à Lyon ?",
        "Quel est le temps à Lyon ?",
        "Demain, il va faire quel temps à Lyon ?",
    ):
        assert dialogue.web_lookup.intent(text) == ("weather", "Lyon"), text


def test_keep_personal_turns_local():
    for text in [
        "Qui es-tu ?",
        "Salut, ça va aujourd’hui ?",
        "Comment ça va aujourd’hui ?",
        "Qui est-ce ?",
        "Quels sont les horaires du Louvre sans faire de recherche ?",
        "Qui est le maire de Paris sans utiliser Internet ?",
        "Sans rechercher en ligne, combien coûte une Tesla ?",
        "Quel est le prix de ce produit sans chercher ?",
        "Et demain ?",
        "Sans aller sur le web, qui est le maire de Paris ?",
        "Quelles sont les dernières nouvelles de mon fils ?",
        "Comment s'est passée ta journée aujourd'hui ?",
        "Peux-tu raconter une histoire pour ce soir ?",
        "Quel est le résultat de 2 + 3 ?",
        "Comment tu vas aujourd’hui ?",
        "Raconte-moi une histoire sur Paris",
        "Quel est mon dernier rendez-vous ?",
        "Quel est ton avis sur le prix du café ?",
        "Peux-tu ouvrir mon fichier ?",
        "Qui est mon voisin ?",
        "Ne va pas sur Internet, combien coûte une Tesla ?",
        "Sans chercher sur Internet, quelle est la hauteur de la tour Eiffel ?",
        "Tu peux vérifier le prix sur nas.lan ?",
        "Comment vas-tu ?",
        "Quel temps fait-il chez moi ?",
        "Demain je vais à Lyon",
        "Donne-moi la dernière adresse de ma mère",
        "De quelle couleur est une banane mûre ?",
    ]:
        assert dialogue.web_lookup.intent(text) is None, text


def test_spoken_news():
    intent = dialogue.web_lookup.intent
    for text in (
        "Il se passe quoi en Iran ?",
        "Que se passe-t-il en Iran ?",
        "Quelles sont les nouvelles en Iran ?",
        "Qu’est-ce qui se passe en Iran ?",
        "Donne-moi des nouvelles de l’Iran",
    ):
        kind, topic = intent(text)
        assert kind == "news" and "Iran" in topic


def test_source_boundary():
    web = dialogue.web_lookup
    for url in (
        "http://private.local",
        "javascript:alert(1)",
        "https://127.0.0.1",
        "https://user:pass@example.com",
        "https://internal.local",
        "https://[::1]",
        "https://10.0.0.1/a",
        "https://foo\\@evil.com",
        "https://foo.ts.net/",
    ):
        assert not web.public_link(url)
    assert web.public_link("https://fr.wikipedia.org/wiki/Tour_Eiffel")
    assert web.intent("Je cherche mes clés") is None
    assert web.intent("Cherche mes clés") is None
    assert web.intent("Cherche sur le web pourquoi le ciel est bleu")[0] == "search"


@pytest.mark.skipif(not os.getenv("LIVE_WEB"), reason="Internet required")
def test_live_lookup():
    async def run():
        for kind, query, word in [
            ("search", "la hauteur de la tour Eiffel avec antenne", "330"),
            ("weather", "Lyon", "°C"),
            ("news", "exploration spatiale", ""),
        ]:
            hits = await dialogue.web_lookup.lookup(kind, query, "fr")
            print(kind, [h["title"] for h in hits])
            assert 0 < len(hits) <= 5
            assert word in str(hits)
            assert all(dialogue.web_lookup.public_link(h["url"]) for h in hits)
            assert len({h["url"] for h in hits}) == len(hits)

    asyncio.run(run())


def test_web_error_and_cancellation(monkeypatch):
    from fastapi.testclient import TestClient
    from backend.app import app
    import threading

    calls = []
    done = threading.Event()

    async def lookup(kind, q, lang):
        calls.append(q)
        if len(calls) == 1:
            raise ValueError("Recherche Web indisponible")
        try:
            await asyncio.sleep(10)
        finally:
            done.set()

    # This test interrupts the notice before playback. A real synthesis job
    # can outlive the socket and consume the next test's alignment fixture.
    async def pending_voice(*args, **kwargs):
        await asyncio.Future()

    monkeypatch.setattr(dialogue, "create", pending_voice)
    monkeypatch.setattr(dialogue.web_lookup, "lookup", lookup)
    with (
        TestClient(app, base_url="http://127.0.0.1") as c,
        c.websocket_connect("ws://127.0.0.1/api/v1/conversation") as ws,
    ):
        for seq in (1, 2):
            ws.send_json(
                dict(
                    type="user.message",
                    seq=seq,
                    text="Web : test",
                    provider="polystrata",
                    web="auto",
                )
            )
            assert ws.receive_json()["type"] == "assistant.thinking"
            assert ws.receive_json()["type"] == "assistant.web.started"
            if seq == 1:
                notice = ws.receive_json()
                assert notice["type"] == "assistant.web.unavailable"
                assert notice["message"] and "sources" not in notice
                assert ws.receive_json()["type"] == "assistant.response.started"
                assert ws.receive_json()["type"] == "assistant.emotion"
        ws.send_json(dict(type="interrupt", seq=3))
        assert ws.receive_json()["type"] == "assistant.interrupted"
        assert done.wait(1)
    assert calls == ["test", "test"]


@pytest.mark.skipif(
    not os.getenv("LIVE_WEB"), reason="Internet and local models required"
)
@pytest.mark.parametrize("provider", ["polystrata", "ani"])
def test_live_conversation(provider):
    from fastapi.testclient import TestClient
    from backend.app import app

    with (
        TestClient(app, base_url="http://127.0.0.1") as c,
        c.websocket_connect("ws://127.0.0.1/api/v1/conversation") as ws,
    ):
        ws.send_json(dict(type="client.ready", seq=1, stream=True, recover=True))
        assert ws.receive_json()["type"] == "conversation.started"
        ws.send_json(
            dict(
                type="user.message",
                seq=2,
                text="Quelle est la hauteur de la tour Eiffel avec antenne ?",
                provider=provider,
            )
        )
        events = []
        while True:
            event = ws.receive_json()
            kind = event["type"]
            if kind == "assistant.audio.chunk":
                continue
            events.append(kind)
            assert kind != "conversation.error", event
            if kind == "assistant.web.sources":
                print(event["sources"])
                assert any("eiffel" in e["title"].lower() for e in event["sources"])
                assert not any(
                    "dictionnaire" in e["title"].lower() for e in event["sources"]
                )
            if kind == "assistant.response.completed":
                print(event)
                assert event["provider"] == provider and event["model"]
                assert (
                    "330" in event["text"]
                    or "trois cent trente" in event["text"].lower()
                )
                assert "http" not in event["text"]
            if kind == "assistant.audio.completed":
                assert event["skipped"] == 0
                break
        assert (
            events.index("assistant.web.started")
            < events.index("assistant.web.sources")
            < events.index("assistant.response.completed")
        )
        assert "assistant.audio.ready" in events


@pytest.mark.parametrize(
    "request_text",
    [
        "Michèle, tu peux me faire une recherche sur Internet sur les anneaux de Saturne ?",
        "Léa cherche sur Internet les anneaux de Saturne",
        "Alors, s’il te plaît, va chercher sur le Web les anneaux de Saturne.",
        "Est-ce que tu pourrais me rechercher les anneaux de Saturne sur Internet ?",
        "Je voudrais que tu cherches sur internet les anneaux de Saturne",
        "Fais-moi une recherche sur les anneaux de Saturne",
        "Cherche sur Internet pour moi les anneaux de Saturne",
        "Fais une recherche sur Internet pour trouver les anneaux de Saturne",
        "Tu peux me dire ce que tu trouves sur internet sur les anneaux de Saturne ?",
        "Peux-tu aller vérifier sur le net les anneaux de Saturne ?",
        "Fais une recherche Internet sur les anneaux de Saturne, s'il te plaît.",
    ],
)
def test_spoken_web_commands(request_text):
    for mode in ("manual", "auto"):
        assert dialogue.web_lookup.intent(request_text, mode) == (
            "search",
            "les anneaux de Saturne",
        )
    assert dialogue.web_lookup.intent(request_text, "off") is None


@pytest.mark.parametrize(
    "text",
    [
        "Je cherche sur Internet les anneaux de Saturne",
        "Ne cherche sur Internet que si je le demande",
        "Sans Internet, fais une recherche sur les anneaux de Saturne",
        "Michèle, cherche sur Internet mon dernier rendez-vous",
        "Michèle, cherche sur Internet mail@example.com",
        "Tu peux chercher sur Internet pour moi ?",
        "Cherche ça sur Internet",
        "Cherche plus sur le web",
        "Fais une recherche sur internet mais ne vérifie rien en ligne",
        "Vas-y, cherche sur internet et dis-moi ce que tu trouves.",
        "Répète : cherche sur Internet les anneaux de Saturne",
    ],
)
def test_no_accidental_web_commands(text):
    for mode in ("manual", "auto"):
        assert dialogue.web_lookup.intent(text, mode) is None


@pytest.mark.parametrize(
    "question,mode,word",
    [
        ("Michèle, cherche sur Internet !", "auto", "sujet"),
        ("Cherche ça sur Internet", "manual", "sujet"),
        ("Cherche sur Internet la tour Eiffel", "off", "désactivée"),
    ],
)
def test_no_fake_web_turn(monkeypatch, question, mode, word):
    from fastapi.testclient import TestClient
    from backend.app import app

    def forbidden(*args, **kwargs):
        raise AssertionError("No network, model or private conversation on this turn")

    async def pending_voice(*args, **kwargs):
        await asyncio.Future()

    monkeypatch.setattr(dialogue.web_lookup, "lookup", forbidden)
    monkeypatch.setattr(dialogue.polystrata, "events", forbidden)
    monkeypatch.setattr(dialogue, "create", pending_voice)
    with (
        TestClient(app, base_url="http://127.0.0.1") as c,
        c.websocket_connect("ws://127.0.0.1/api/v1/conversation") as ws,
    ):
        ws.send_json(dict(type="client.ready", seq=1, stream=True))
        assert ws.receive_json()["type"] == "conversation.started"
        ws.send_json(
            dict(
                type="user.message",
                seq=2,
                provider="polystrata",
                web=mode,
                text=question,
            )
        )
        assert ws.receive_json()["type"] == "assistant.thinking"
        notice = ws.receive_json()
        assert notice["type"] == "assistant.web.unavailable"
        assert word in notice["message"]
        assert ws.receive_json()["type"] == "assistant.response.started"
        answer = ws.receive_json()
        assert answer["type"] == "assistant.response.completed"
        assert answer["text"] == notice["message"] and answer["model"] is None


@pytest.mark.parametrize("fish", [True, False])
@pytest.mark.parametrize(
    "claim",
    [
        "Je vais chercher sur Internet, attends un instant.",
        "Je cherche ça sur Internet, attends.",
        "Je lance une recherche, attends un peu.",
        "J’ai trouvé sur le Web une réponse, attends.",
        "D’après mes recherches, tout est confirmé.",
        "De mon côté rien ne remonte, et mes sources disent que tout va bien.",
        "D’après mes sources, tout est confirmé.",
        "Les résultats de ma recherche indiquent que tout va bien.",
    ],
)
def test_model_cannot_announce_unperformed_lookup(monkeypatch, fish, claim):
    from backend import polystrata

    async def stream(*args, **kwargs):
        yield claim

    monkeypatch.setenv("GNM_LLM_URL", "http://127.0.0.1:8081/v1")
    monkeypatch.setenv("GNM_LLM_MODEL", "qa")
    monkeypatch.delenv("GNM_HERMES_PYTHON", raising=False)
    monkeypatch.setattr(polystrata, "_stream", stream)
    history = []

    async def run():
        return [
            e
            async for e in polystrata.events(
                None,
                "Tu peux confirmer ?",
                "fr",
                history,
                fast_voice=True,
                fish_expression=fish,
            )
        ]

    events = asyncio.run(run())
    assert not history and events[-1]["model"] is None
    assert "pas effectué" in events[-1]["speech"]
    assert all("attends" not in e.get("text", "") for e in events)


def test_general_search_removes_spoken_article_not_proper_name(monkeypatch):
    queries = []

    async def read(client, url, params, *, post):
        assert post
        queries.append(params["q"])
        return b'{"results": []}'

    monkeypatch.setenv("GNM_SEARXNG", "http://127.0.0.1:8080")
    monkeypatch.setattr(dialogue.web_lookup, "read", read)
    for q in ("les anneaux de Saturne", "le Havre", "la tour Eiffel"):
        asyncio.run(dialogue.web_lookup.search(None, q, "fr"))
    assert queries == ["anneaux de Saturne", "le Havre", "tour Eiffel"]


@pytest.mark.parametrize(
    "question",
    [
        "Clint Eastwood est-il toujours vivant ?",
        "Est-ce que Clint Eastwood est encore en vie ?",
        "Quand est mort Clint Eastwood ?",
        "Quand Clint Eastwood est-il décédé ?",
        "Donne-moi la date de décès de Clint Eastwood",
        "Quelle est la date de décès de Clint Eastwood ?",
        "Cherche la date du décès de Clint Eastwood",
        "Vérifie si Clint Eastwood est toujours vivant.",
        "Michèle, est-ce que tu peux me dire si Clint Eastwood est mort ?",
        "Clint Eastwood, il est mort quand ?",
    ],
)
def test_named_biography_questions(question):
    web = dialogue.web_lookup
    kind, terms = web.intent(question)
    assert kind == "search" and terms.startswith("Clint Eastwood ")
    assert web.intent(question, "off") is None
    assert web.intent(question, "manual") is None


def test_lookup_is_not_specific_to_a_name_or_gender():
    intent = dialogue.web_lookup.intent
    for text, expected in (
        ("Simone Veil est-elle décédée", "Simone Veil date de décès"),
        (
            "Donne-moi la date de naissance de Victor Hugo",
            "Victor Hugo date de naissance",
        ),
        ("À quel âge est morte Marie Curie ?", "Marie Curie âge au décès"),
        (
            "Quelle est la date de décès d’Albert Einstein ?",
            "Albert Einstein date de décès",
        ),
    ):
        assert intent(text) == ("search", expected)
    for private in (
        "Mon père est-il encore vivant ?",
        "Dis-moi si mon ami est décédé",
        "Il est mort quand ?",
        "Est-elle toujours vivante ?",
        "Sans Internet, donne-moi la date de décès de Victor Hugo",
        "Ne cherche pas si Victor Hugo est mort",
        "Raconte une histoire où Victor Hugo est encore vivant",
        "Notre chat est mort hier",
        "Victor Hugo est mort.",
    ):
        assert intent(private) is None
    assert intent(
        "Je te demande de faire une recherche sur Internet sur Victor Hugo", "manual"
    ) == ("search", "Victor Hugo")


def test_repeat_only_the_last_public_search(monkeypatch):
    from fastapi.testclient import TestClient
    from backend.app import app

    calls = []

    async def lookup(kind, terms, language):
        calls.append((kind, terms, language))
        return []

    async def pending_voice(*args, **kwargs):
        await asyncio.Future()

    async def unexpected(*args, **kwargs):
        raise AssertionError("A retry must never be guessed by the model")

    monkeypatch.setattr(dialogue.web_lookup, "lookup", lookup)
    monkeypatch.setattr(dialogue.polystrata, "events", unexpected)
    monkeypatch.setattr(dialogue, "create", pending_voice)
    with (
        TestClient(app, base_url="http://127.0.0.1") as c,
        c.websocket_connect("ws://127.0.0.1/api/v1/conversation") as ws,
    ):

        def ask(seq, text, search, mode="auto"):
            ws.send_json(
                dict(
                    type="user.message",
                    seq=seq,
                    provider="polystrata",
                    web=mode,
                    text=text,
                )
            )
            assert ws.receive_json()["type"] == "assistant.thinking"
            if search:
                assert ws.receive_json()["type"] == "assistant.web.started"
            assert ws.receive_json()["type"] == "assistant.web.unavailable"
            assert ws.receive_json()["type"] == "assistant.response.started"
            assert ws.receive_json()["type"] == "assistant.emotion"

        ask(1, "Cherche encore", False)
        ask(2, "Web : Victor Hugo", True)
        ask(3, "Refais une recherche sur Internet", True)
        ask(4, "Cherche encore", True)
        ask(5, "Cherche encore", False, "off")
        ask(6, "Cherche encore", False)
        ask(7, "Web : Marie Curie", True)
        ws.send_json(dict(type="avatar.select", seq=8, avatar="a" * 32))
        assert ws.receive_json()["type"] == "avatar.selected"
        ask(9, "Refais une recherche sur Internet", False)
    assert calls == [("search", "Victor Hugo", "fr")] * 3 + [
        ("search", "Marie Curie", "fr")
    ]


@pytest.mark.parametrize(
    "text",
    [
        "Recherche sur internet la date dev la mort de Clint Eastwood",
        "Recherche sur internet la date de la mort de Clint Eastwood",
        "Recherche sur Internet. La date de la mort de Clint Eastwood.",
        "Recherche sur Internet, la date du décès de Clint Eastwood",
    ],
)
def test_spoken_date_lookup(text):
    web = dialogue.web_lookup
    for mode in ("manual", "auto"):
        assert web.intent(text, mode) == ("search", "Clint Eastwood date de décès")
    assert web.intent(text, "off") is None


def test_biography_sources_must_match_subject(monkeypatch):
    web = dialogue.web_lookup
    queries = []

    async def wiki(client, q, language):
        queries.append(q)
        return [("https://example.org/wiki", "Clint Eastwood", "Cinéma américain")]

    async def search(client, q, language):
        queries.append(q)
        return [
            ("https://example.org/date", "Date de décès", "Calendrier"),
            ("https://example.org/other", "Date de décès de Scott Eastwood", "Acteur"),
            ("https://example.org/bio", "Biographie", "Clint Eastwood, réalisateur"),
        ]

    monkeypatch.setattr(web, "wiki", wiki)
    monkeypatch.setattr(web, "search", search)
    hits = asyncio.run(web.lookup("search", "Clint Eastwood date de décès", "fr"))
    assert sorted(queries) == ["Clint Eastwood", "Clint Eastwood date de décès"]
    assert [h["title"] for h in hits] == ["Clint Eastwood", "Biographie"]


def test_french_requests():
    intent = dialogue.web_lookup.intent
    for s in (
        "Ce soir, j'ai lu le dernier livre",
        "Dis-moi ma dernière question",
        "Je suis en ligne",
        "Je regarde les actualités tous les soirs",
        "Ma température a augmenté",
        "Tu peux aller sur Internet ?",
        "Web : 127.0.0.1",
        "Quel temps fait-il chez moi ?",
    ):
        assert intent(s) is None, s
    assert intent("Fais une recherche sur Internet sur OpenStreetMap") == (
        "search",
        "OpenStreetMap",
    )
    assert intent("Quelles sont les dernières actualités ?") == ("news", "France")
    assert intent("Quelle est la dernière version de Python ?")[0] == "search"
    assert intent("Donne-moi la météo de Lyon demain") == ("weather", "Lyon")
    assert intent("Quoi de neuf sur l'astronomie ?")[0] == "news"
    assert intent("Peux-tu faire une recherche web sur OpenStreetMap ?") == (
        "search",
        "OpenStreetMap",
    )


@pytest.mark.skipif(
    not os.getenv("LIVE_WEB"), reason="Internet and PolyStrata required"
)
def test_capability():
    import httpx
    from backend.polystrata import events

    async def probe():
        async with httpx.AsyncClient(trust_env=False, timeout=35) as client:
            packets = [
                item
                async for item in events(
                    client, "As-tu accès à Internet pour une recherche ?", "fr", []
                )
            ]
            answer = packets[-1]["reply"].lower()
            print(answer)
            assert "cherche sur internet" not in answer
            assert "automati" in answer or "directement" in answer

    asyncio.run(probe())


def test_news_after_spoken_preamble():
    intent = dialogue.web_lookup.intent
    for question in (
        "Bon, tiens, par exemple, il y a la recense Internet, est-ce que tu peux me donner les dernières nouvelles de jour au niveau politique ?",
        "Alors en fait tu peux me donner les dernières nouvelles du jour en politique ?",
        "Quelles sont les dernières nouvelles du jour concernant la politique ?",
        "Peux-tu me donner les dernières nouvelles au niveau politique ?",
    ):
        assert intent(question) == ("news", "politique")
        assert intent(question, "off") is None
        assert intent(question, "manual") is None
    for prefix in (
        "Sans Internet",
        "Ne cherche pas",
        "Mon mot de passe est 123",
        "Pas de recherche",
    ):
        assert (
            intent(
                prefix
                + ", est-ce que tu peux me donner les dernières nouvelles en politique ?"
            )
            is None
        )
    assert (
        intent("Tiens, tu peux me donner les dernières nouvelles de mon fils ?") is None
    )
    assert (
        intent(
            "Écris une histoire, tu peux me donner les dernières nouvelles en politique ?"
        )
        is None
    )


@pytest.mark.parametrize("empty", [True, False])
def test_prioritize_recent_headlines(monkeypatch, empty):
    queries = []

    async def rss(client, url, params):
        queries.append(params["q"])
        if empty and len(queries) == 1:
            return b"<rss><channel/></rss>"
        return b"<rss><channel><item><title>Test</title><link>https://example.org/</link><pubDate>Sat, 19 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>"

    monkeypatch.setattr(dialogue.web_lookup, "read", rss)
    results = asyncio.run(dialogue.web_lookup.news(None, "politique", "fr"))
    assert results and queries == ["politique when:1d"] + (
        ["politique when:7d"] if empty else []
    )
