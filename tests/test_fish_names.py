"""Named Fish configuration: no live catalogue or speech requests in CI."""

import pytest
from backend import voice
from deploy import manage, tts


def test_fish_list_and_legacy_id(monkeypatch):
    value = 'Selene, Clémence, Manon, Léa, Laura, "Ana, première", My voice=' + "a" * 32
    cfg = dict(
        manage.defaults(),
        tts_url=tts.FISH,
        tts_key="test",
        tts_voice=value,
        tts_model="s3-pro",
    )
    manage.validate(cfg)
    mapping = tts.fish_voices(manage.tts_environment(cfg)["GNM_TTS_VOICE"])
    assert list(mapping) == [
        "Selene",
        "Clémence",
        "Manon",
        "Léa",
        "Laura",
        "Ana, première",
        "My voice",
    ]
    assert mapping["My voice"] == "a" * 32
    assert tts.fish_voices("b" * 32) == {"b" * 32: "b" * 32}
    for value in ("A,a", "bad,,empty", "bad=abc", "a\nb", "x" * 129):
        with pytest.raises(ValueError):
            tts.fish_voices(value)


def test_lookup_uses_exact_titles_and_author(monkeypatch):
    def item(name, uid, author="user"):
        return dict(
            title=name,
            _id=uid * 32,
            author={"_id": author},
            type="tts",
            state="trained",
        )

    def search(name, scope):
        if scope == "official":
            return [item("Nova plus", "c"), item("Nova", "b", voice.FISH_OFFICIAL)]
        return [
            item("Nova", "a"),
            item("Nora", "b"),
            item("My name", "c"),
            item("nora", "d"),
        ]

    monkeypatch.setattr(voice, "fish_search", search)
    assert voice.lookup_fish("nova") == "b" * 32
    assert voice.lookup_fish("My Name") == "c" * 32
    for name in ["Nora", "Nobody"]:
        with pytest.raises(ValueError, match="Name=ID"):
            voice.lookup_fish(name)


def test_not_a_fixed_list(monkeypatch):
    monkeypatch.setattr(voice, "REMOTE_TTS", tts.FISH)
    monkeypatch.setenv("GNM_TTS_MODEL", "s3-pro")
    monkeypatch.setenv("GNM_TTS_KEY", "test")
    monkeypatch.setattr(voice, "FISH_VOICES", tts.fish_voices("Ma voix libre,別の声"))
    calls = []

    def lookup(name):
        calls.append(name)
        return "a" * 32 if name == "Ma voix libre" else "b" * 32

    monkeypatch.setattr(voice, "lookup_fish", lookup)
    for n, expected in [
        ("Ma voix libre", "a"),
        ("別の声", "b"),
        ("Ma voix libre", "a"),
    ]:
        _, _, payload, fmt = voice._remote_request("Text", n)
        assert payload["reference_id"] == expected * 32 and fmt == "pcm"
    with pytest.raises(ValueError):
        voice._remote_request("Text", "Unlisted")
    assert calls == ["Ma voix libre", "別の声"]


def test_catalogue_selection_keeps_label_and_pins_id(monkeypatch):
    from deploy import wizard

    uid = "f" * 32
    name = 'Nina, "Paris"'
    answers = iter(["?", "fr", "1"])
    monkeypatch.setattr(wizard, "ask", lambda *a: next(answers))
    monkeypatch.setattr(wizard, "catalogue", lambda *a: [(uid, name)])
    value = wizard.pick_voice(tts.FISH, "test", "")
    mapping = tts.fish_voices(value)
    assert mapping == {name: uid}
    monkeypatch.setattr(voice, "FISH_VOICES", mapping)
    monkeypatch.setattr(
        voice, "lookup_fish", lambda *a: pytest.fail("unexpected lookup")
    )
    assert voice.fish_id(name) == uid


def test_catalogue_pages_and_private_key_scope(monkeypatch):
    import httpx

    calls = []

    def respond(req):
        assert req.method == "GET" and req.url.host == "api.fish.audio"
        query = req.url.params
        assert query["title"] == "Voix libre"
        assert req.headers.get("authorization") == (
            "Bearer test" if query.get("self") == "true" else None
        )
        public = "author_id" not in query and "self" not in query
        page = int(query["page_number"])
        calls.append(page)
        match = dict(title="Voix libre", type="tts", state="trained", _id="f" * 32)
        return httpx.Response(
            200,
            json=dict(
                items=[match] if public and page == 2 else [],
                has_more=public and page == 1,
            ),
        )

    client = httpx.Client
    monkeypatch.setenv("GNM_TTS_KEY", "test")
    monkeypatch.setattr(
        httpx,
        "Client",
        lambda **kw: client(transport=httpx.MockTransport(respond), **kw),
    )
    assert voice.lookup_fish("Voix libre") == "f" * 32
    assert calls == [1, 1, 1, 2]
