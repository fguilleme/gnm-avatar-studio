"""Rename library entries without changing the model or the identity key."""

import json

import pytest
from fastapi.testclient import TestClient

from backend import app as server


@pytest.fixture
def avatar(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "store", tmp_path)
    d = tmp_path / ("a" * 32)
    d.mkdir()
    (d / "info.json").write_text(
        json.dumps({"id": d.name, "name": "Hazel", "fit_seconds": 2})
    )
    (d / "avatar.glb").write_bytes(b"model")
    with TestClient(server.app, base_url="http://localhost") as client:
        yield client, d, f"/api/v1/avatars/{d.name}"


def test_rename_persists_through_upgrade_and_restore(avatar):
    client, d, url = avatar
    before = json.loads((d / "info.json").read_text())
    cache = d / "appearance-v2"
    cache.mkdir()
    (cache / "info.json").write_text(json.dumps({**before, "diagnostics": 2}))
    (cache / "avatar.glb").write_bytes(b"upgraded")
    result = client.put(url + "/name", json={"name": "  Éloïse Martin  "})
    assert result.status_code == 200
    renamed = {"id": d.name, "name": "Éloïse Martin"}
    assert result.json() == renamed
    assert json.loads((d / "info.json").read_text()) == {**before, **renamed}
    assert client.get(url + "/avatar.glb").content == b"upgraded"
    assert client.get("/api/v1/avatars").json() == [
        {**before, **renamed, "diagnostics": 2}
    ]
    assert client.delete(url).is_success
    assert client.get("/api/v1/trash").json() == [renamed]
    assert client.put(url + "/name", json={"name": "No"}).status_code == 404
    assert client.post(f"/api/v1/trash/{d.name}/restore").is_success
    assert client.get("/api/v1/avatars").json()[0]["name"] == renamed["name"]
    assert (d / "avatar.glb").read_bytes() == b"model"


def test_rename_rejects_invalid_or_stale_edits(avatar):
    client, d, url = avatar
    path = d / "info.json"
    original = path.read_bytes()
    endpoint = url + "/name"
    for value in ("", "   ", "x" * 51, "one\ntwo", "\x00", 123, None):
        assert client.put(endpoint, json={"name": value}).status_code == 422
    body = {"name": "Zoé", "previous_name": "Hazel"}
    assert (
        client.put(
            endpoint, json=body, headers={"Origin": "https://elsewhere.test"}
        ).status_code
        == 403
    )
    (d / "status.json").write_text('{"progress":87}')
    assert client.put(endpoint, json=body).status_code == 409
    assert path.read_bytes() == original
    (d / "status.json").write_text('{"progress":100}')
    assert client.put(endpoint, json=body).is_success
    assert client.put(endpoint, json={**body, "name": "Other"}).status_code == 409
    assert client.get("/api/v1/avatars").json()[0]["name"] == "Zoé"


def test_rename_rejects_symlink(avatar):
    client, d, url = avatar
    path = d / "info.json"
    old = path.rename(d / "old.json")
    path.symlink_to(old)
    assert client.put(url + "/name", json={"name": "Test"}).status_code == 404
    assert path.is_symlink()
