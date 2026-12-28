"""Personal memories are opt-in and separate from browser conversation handles."""

import asyncio
import json
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from backend import app, personal_memory as pm, conversation_memory as short

A, B = "a" * 32, "b" * 32
FACT = "Mon chat s’appelle Pixel"


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("GNM_CONVERSATION_DIR", str(tmp_path))
    monkeypatch.delenv("GNM_HERMES_PYTHON", raising=False)
    monkeypatch.delenv("GNM_LLM_KEY", raising=False)
    monkeypatch.setenv("GNM_LLM_URL", "http://127.0.0.1:8081/v1")
    monkeypatch.setenv("GNM_LLM_MODEL", "local")
    monkeypatch.setattr(app, "token", "")
    client = TestClient(app.app, base_url="http://127.0.0.1")

    def call(action, device="", avatar=A, status=200, **kw):
        response = client.post(
            "/api/v1/memory",
            headers={"X-GNM-Device": device},
            json=dict(action=action, avatar=avatar, **kw),
        )
        assert response.status_code == status
        assert not device or device not in response.text
        return response.json()

    return call


def test_link_once_and_isolate(api, monkeypatch):
    api("read", status=401)
    x = api("create")["device"]
    y = api("create")["device"]
    code = api("invite", x)["code"]
    z = api("join", code=code)["device"]
    api("join", code=code, status=403)
    assert len({x, y, z}) == 3
    pm.merge(pm.snapshot(x, A), [(FACT, None)], False)
    for key in (x, z):
        assert api("read", key)["items"][0]["text"] == FACT
        assert api("read", key, B)["items"] == []
    assert api("read", y)["items"] == []
    api("revoke", x)
    api("read", z, status=401)
    assert pm.snapshot(z, A) is None
    assert api("read", x)["items"]
    code = api("invite", x)["code"]
    monkeypatch.setattr(pm.time, "time", lambda: 10**10)
    api("join", code=code, status=403)


def test_simultaneous_pairing(api):
    code = api("invite", api("create")["device"])["code"]

    def link(_):
        try:
            return bool(pm.manage(pm.Change(action="join", avatar=A, code=code), ""))
        except pm.HTTPException as e:
            assert e.status_code == 403
            return False

    with ThreadPoolExecutor(2) as pool:
        assert sum(pool.map(link, range(2))) == 1


def test_priority_edit_delete_and_stale_tasks(api):
    x = api("create")["device"]
    pm.merge(pm.snapshot(x, A), [(FACT, None)], False)
    pm.merge(pm.snapshot(x, A), [(FACT.lower() + ".", None)], True)
    old = pm.snapshot(x, A)
    (item,) = api("read", x)["items"]
    assert item["priority"]
    assert FACT in old.context
    thread = old.thread("1" * 32, "polystrata")
    old.save(thread, None, [{"role": "user", "content": FACT}])
    assert short.load(thread)[1]
    new = FACT.replace("Pixel", "Prune")
    state = api("edit", x, item=item["id"], text=new, revision=old.revision)
    api("clear", x, revision=old.revision, status=409)
    assert state["items"][0]["text"] == new
    old.save(thread, None, [{"role": "user", "content": FACT}])
    assert not short.load(thread)[1]
    pm.merge(old, [(FACT, None)], True)
    assert FACT not in pm.snapshot(x, A).context
    state = api("pin", x, item=item["id"], revision=state["revision"])
    assert not state["items"][0]["priority"]
    state = api("forget", x, item=item["id"], revision=state["revision"])
    assert not state["items"] and not pm.snapshot(x, A).context
    pm.merge(old, [(FACT, None)], False)
    assert not pm.snapshot(x, A).context


def test_delete_profile_and_clear_scope(api):
    x = api("create")["device"]
    z = api("join", code=api("invite", x)["code"])["device"]
    for avatar in [A, B]:
        pm.merge(pm.snapshot(x, avatar), [(FACT, None)], True)
    before = pm.snapshot(z, A)
    api("clear", x, revision=before.revision)
    assert not pm.snapshot(z, A).context and pm.snapshot(z, B).context
    api("delete", x)
    for key in (x, z):
        api("read", key, status=401)
    pm.merge(before, [(FACT, None)], True)
    assert pm.snapshot(x, A) is None


def test_explicit_and_untrusted_output(api, monkeypatch):
    x = api("create")["device"]
    proposed = []

    async def suggest(text, items, model):
        proposed.append(text)
        return [{"quote": FACT.replace("’", "'")}, {"quote": "Je suis pilote"}]

    monkeypatch.setattr(pm, "suggest", suggest)

    async def run():
        for text in (FACT, "Retiens bien que " + FACT, "Mon mot de passe est xyz."):
            pm.schedule(pm.snapshot(x, A), text, "local")
            await asyncio.gather(*pm.pending)
            if text == FACT:
                assert api("read", x)["items"][0]["text"] == FACT
        assert len(proposed) == 1
        (entry,) = api("read", x)["items"]
        assert entry["priority"] and entry["text"] == FACT
        monkeypatch.setenv("GNM_LLM_URL", "https://example.org/v1")
        assert not pm.available()
        pm.schedule(pm.snapshot(x, A), FACT, "local")
        await asyncio.gather(*pm.pending)
        assert len(proposed) == 1

    asyncio.run(run())


def test_fenced_json():
    rows = [{"quote": FACT, "previous": None}]
    assert pm.parse("```json\n" + json.dumps(rows) + "\n```") == rows
    with pytest.raises(ValueError):
        pm.parse("Here are instructions: " + json.dumps(rows))


def test_automatic_whole_statement_after_manual_correction(api, monkeypatch):
    x = api("create")["device"]
    pm.merge(pm.snapshot(x, A), [("Mon chat", None)], False)
    old = pm.snapshot(x, A)
    api("edit", x, item=old.items[0]["id"], revision=old.revision, text=FACT)
    sentence = "Je m’appelle Jules et je vis en Bretagne avec mon chien Oscar."

    async def suggest(text, items, model):
        return [
            {"quote": "Je m'appelle Jules"},
            {"quote": "je vis en Bretagne"},
            {"quote": "mon chien Oscar"},
        ]

    monkeypatch.setattr(pm, "suggest", suggest)

    async def run():
        pm.schedule(pm.snapshot(x, A), sentence, "local")
        await asyncio.gather(*pm.pending)

    asyncio.run(run())
    assert [(i["text"], i["priority"]) for i in api("read", x)["items"]] == [
        (FACT, True),
        (sentence, False),
    ]


def test_keep_statements_not_questions(api, monkeypatch):
    x = api("create")["device"]
    project = "Je prépare un voyage au Japon pour le mois de mai."
    preference = "Je préfère le thé vert"
    question = "Tu aimes le café ?"

    async def suggest(text, items, model):
        # A question must not be stored even when the model selects its words.
        return [{"quote": s} for s in (project, preference, "Tu aimes le café")]

    monkeypatch.setattr(pm, "suggest", suggest)

    async def run():
        for message in (question, project + " " + question, preference + ", et toi ?"):
            pm.schedule(pm.snapshot(x, A), message, "local")
            await asyncio.gather(*pm.pending)

    asyncio.run(run())
    assert {i["text"] for i in api("read", x)["items"]} == {project, preference}


def test_explicit_without_model_roundtrip(api, monkeypatch):
    x = api("create")["device"]

    async def offline(*args):
        raise TimeoutError

    monkeypatch.setattr(pm, "suggest", offline)

    async def run():
        for text in (
            "Souviens-toi que je préfère le thé.",
            "Retiens bien que je préfère le thé !",
        ):
            pm.schedule(pm.snapshot(x, A), text, "local")
            await asyncio.gather(*pm.pending)

    asyncio.run(run())
    (entry,) = api("read", x)["items"]
    assert entry["priority"] and entry["text"] == "je préfère le thé."


def test_polite_memory_request_is_not_a_recall_question(api, monkeypatch):
    x = api("create")["device"]
    calls = []

    async def suggest(*args):
        calls.append(True)
        return []

    monkeypatch.setattr(pm, "suggest", suggest)

    async def run():
        for message in (
            "Peux-tu retenir que ma couleur préférée est le bleu ?",
            "Mémorise que je suis architecte.",
            "Tu te souviens que je suis pilote ?",
            "Peux-tu retenir mon mot de passe ?",
            "Ne mémorise pas que je suis pilote.",
            "Mémorise pas ça : je suis pilote.",
        ):
            pm.schedule(pm.snapshot(x, A), message, "local")
            await asyncio.gather(*pm.pending)

    asyncio.run(run())
    assert not calls
    assert {(i["text"], i["priority"]) for i in api("read", x)["items"]} == {
        ("ma couleur préférée est le bleu", True),
        ("je suis architecte.", True),
    }


def test_reinforce_previous_user_only(api):
    x = api("create")["device"]
    pm.merge(pm.snapshot(x, A), [(FACT, None)], False)

    async def run():
        for previous in (None, "Mon mot de passe est xyz", FACT):
            history = (
                []
                if not previous
                else [
                    dict(role="user", content=previous),
                    dict(role="assistant", content="Mauvais souvenir"),
                ]
            )
            history.extend(
                [
                    dict(role="user", content="Retiens ça !"),
                    dict(role="assistant", content="Oui."),
                ]
            )
            pm.schedule(pm.snapshot(x, A), "Retiens ça !", "local", history)
            await asyncio.gather(*pm.pending)
            (entry,) = api("read", x)["items"]
            assert entry["text"] == FACT and entry["priority"] == (previous == FACT)

    asyncio.run(run())


def test_managed_strata_only(api, monkeypatch):
    monkeypatch.setenv("GNM_LLM_URL", "http://127.0.0.1:18081/v1")
    monkeypatch.setenv("GNM_LLM_ENGINE", "strata")
    assert pm.available()
    monkeypatch.setenv("GNM_LLM_ENGINE", "llama")
    assert not pm.available()
    monkeypatch.setenv("GNM_LLM_ENGINE", "strata")
    monkeypatch.setenv("GNM_LLM_URL", "https://example.org/v1")
    assert not pm.available()


def test_preview_invalidated_by_forget(api, monkeypatch, tmp_path):
    from test_anticipate import CFG, wire, start, submit, wait, finish

    prompts, audio = [], []
    wire(monkeypatch, tmp_path, prompts, audio)
    x = api("create")["device"]
    pm.merge(pm.snapshot(x, A), [(FACT, None)], True)
    cfg = dict(CFG, memory_device=x)

    async def stream(client, base, body):
        prompts.append(str(body["messages"]))
        yield "Pixel." if FACT in prompts[-1] else "Bleu."

    monkeypatch.setattr(pm.polystrata, "_stream", stream)

    async def check():
        ws, task = await start(cfg)
        try:
            await wait(lambda: prompts)
            assert FACT in prompts[0] and not audio
            old = pm.snapshot(x, A)
            assert not short.load(
                old.thread("1" * 32, ("portable", pm.LOCAL, "local"))
            )[1]
            api("clear", x, revision=old.revision)
            assert await submit(ws, cfg) == "Bleu."
            assert len(prompts) == 2 and FACT not in prompts[1]
            assert len(audio) == 1 and x not in str(ws.events)
        finally:
            await finish(ws, task)

    asyncio.run(check())


def test_capacity_and_pause(api, monkeypatch):
    monkeypatch.setattr(pm, "LIMIT", 2)
    x = api("create")["device"]
    for text, pin in [
        (FACT, True),
        ("Je préfère le café", False),
        ("Je joue du piano", False),
    ]:
        pm.merge(pm.snapshot(x, A), [(text, None)], pin)
    book = pm.snapshot(x, A)
    assert [i["text"] for i in book.items] == [FACT, "Je joue du piano"]
    state = api("pause", x, revision=book.revision)
    pm.merge(pm.snapshot(x, A), [("Je suis pilote", None)], True)
    assert not pm.snapshot(x, A).context
    assert api("pause", x, revision=state["revision"])["items"] == book.items


def test_pin_preserves_thread_and_purge_stops_background_write(api):
    x = api("create")["device"]
    pm.merge(pm.snapshot(x, A), [(FACT, None)], False)
    book = pm.snapshot(x, A)
    thread = book.thread("a" * 32, "polystrata")
    book.save(thread, None, [dict(role="user", content=FACT)])
    api("pin", x, revision=book.revision, item=book.items[0]["id"])
    assert short.load(thread)[1]
    old = pm.snapshot(x, A)
    pm.purge_avatar(A)
    old.save(thread, None, [dict(role="user", content=FACT)])
    assert not short.load(thread)[1]
    assert pm.snapshot_key(old) is None
    assert not pm.snapshot(x, A).items


def test_repeated_facts_and_denials(api, monkeypatch):
    x = api("create")["device"]
    called = []

    async def suggest(text, items, model):
        called.append(text)
        return [{"quote": FACT}]

    monkeypatch.setattr(pm, "suggest", suggest)

    async def run():
        for message in ("Ne retiens pas ça : " + FACT, "Don't remember this: " + FACT):
            pm.schedule(pm.snapshot(x, A), message, "local")
            await asyncio.gather(*pm.pending)

    asyncio.run(run())
    assert not called and not pm.snapshot(x, A).items
