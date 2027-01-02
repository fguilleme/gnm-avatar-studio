import json

import pytest
from fastapi.testclient import TestClient
from backend import app as server


A = "a" * 32
B = "b" * 32
URL = f"/api/v1/avatars/{A}/profile"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "store", tmp_path)
    monkeypatch.setattr(server, "token", "")
    for key in (A, B):
        d = tmp_path / key
        d.mkdir()
        (d / "info.json").write_text(json.dumps({"id": key, "name": "Test"}))
    return TestClient(server.app, base_url="http://localhost")


def test_bust_profile_compatibility(client, tmp_path):
    path = tmp_path / A / "profile.json"
    path.write_text(json.dumps({"revision": 3, "head": 1.2}))
    legacy = client.get(URL).json()
    assert legacy.pop("bust") == "default"
    change = {"previous": "default", "bust": "adaptive"}
    assert client.patch(URL, json=change).json() == {"revision": 4, "bust": "adaptive"}
    saved = path.read_bytes()
    assert client.patch(URL, json=change).status_code == 409
    assert client.patch(URL, json={**change, "bust": "invalid"}).status_code == 422
    assert client.patch(URL, json={**change, "head": 0}).status_code == 422
    assert path.read_bytes() == saved
    assert client.get(URL.replace(A, B)).json()["bust"] == "default"
    # Older clients omit the field when saving unrelated settings.
    legacy["revision"] = 4
    assert client.put(URL, json=legacy).json() == {**legacy, "revision": 5, "bust": "adaptive"}
    entry = next(x for x in client.get("/api/v1/avatars").json() if x["id"] == A)
    assert entry["bust"] == "adaptive" and "persona" not in entry


def test_temperament_is_optional_and_per_avatar(client):
    data = client.get(URL).json()
    assert data.get("temperament") == "balanced"
    data.update(temperament="playful", persona="Astronome")
    assert client.put(URL, json=data).is_success
    assert client.get(URL).json() == {**data, "revision": 1}
    assert client.get(URL.replace(A, B)).json()["temperament"] == "balanced"
    assert (
        client.put(URL, json=dict(revision=1, temperament="unknown")).status_code == 422
    )


def test_shared_profile(client, tmp_path):
    initial = client.get(URL)
    assert initial.status_code == 200 and "no-store" in initial.headers["cache-control"]
    data = initial.json()
    assert data["revision"] == 0 and data["fast"] and not data["expressive"]
    assert not (tmp_path / A / "profile.json").exists()
    data.update(
        persona="Astronome",
        engine="fish",
        voices={"fish": "Clémence", "qwen": "vivian"},
        choice="polystrata",
        web="off",
        head=0.5,
        angle=-15,
        subtitles=False,
        expressive=True,
    )
    data["reactions"]["enabled"] = False
    saved = client.put(URL, json=data)
    assert saved.status_code == 200
    assert saved.json() == {**data, "revision": 1}
    assert json.loads((tmp_path / A / "profile.json").read_text()) == saved.json()
    other = TestClient(server.app, base_url="http://localhost")
    assert other.get(URL).json() == saved.json()
    assert other.get(URL.replace(A, B)).json() == initial.json()
    assert "Astronome" not in other.get("/api/v1/avatars").text
    assert client.get(URL + ".json").status_code == 404
    assert client.put(URL, json={**data, "persona": "Old"}).status_code == 409
    assert client.get(URL).json() == saved.json()
    assert client.delete(f"/api/v1/avatars/{A}").is_success
    assert client.get(URL).status_code == client.put(URL, json=data).status_code == 404
    assert client.post(f"/api/v1/trash/{A}/restore").is_success
    assert client.get(URL).json() == saved.json()
    edited = {**saved.json(), "persona": ""}
    assert client.put(URL, json=edited).json() == {**edited, "revision": 2}


def test_profile_boundaries(client, monkeypatch, tmp_path):
    data = client.get(URL).json()
    for patch in [
        dict(persona="a" * 1601),
        dict(conversation_id=A),
        dict(web="unknown"),
        dict(head=1.8),
        dict(angle=-61),
        dict(fast=1),
        dict(voices={"other": "x"}),
        dict(engine="other"),
        dict(choice="unknown"),
        dict(reactions={"speak": 3}),
    ]:
        assert client.put(URL, json={**data, **patch}).status_code == 422
    assert (
        client.put(
            URL, json=data, headers={"origin": "https://other.invalid"}
        ).status_code
        == 403
    )
    assert client.get(URL.replace(A, "invalid")).status_code == 404
    monkeypatch.setattr(server, "token", "test-only")
    assert client.get(URL).status_code == client.put(URL, json=data).status_code == 401
    monkeypatch.setattr(server, "token", "")
    path = tmp_path / A / "profile.json"
    path.write_text("corrupt")
    assert client.get(URL).status_code == client.put(URL, json=data).status_code == 409
    assert path.read_text() == "corrupt"
    path.unlink()
    path.symlink_to(tmp_path / B / "profile.json")
    assert client.get(URL).status_code == client.put(URL, json=data).status_code == 409
