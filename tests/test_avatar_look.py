import json
from fastapi.testclient import TestClient
from backend import app as server


def test_shared_look(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "store", tmp_path)
    monkeypatch.setattr(server, "token", "")
    key, other = "1" * 32, "2" * 32
    for k in (key, other):
        d = tmp_path / k
        d.mkdir()
        (d / "info.json").write_text(json.dumps(dict(id=k, name="test")))
    d = tmp_path / key
    before = (d / "info.json").read_bytes()
    url = "/api/v1/avatars/" + key
    path = url + "/look"
    c = TestClient(server.app, base_url="http://localhost")
    body = dict(
        revision=0,
        hair=dict(style="softBob", fringeMode="full", fringe=95, color="#563122"),
        makeup=dict(shade="rose", lips=0, eyes=0, cheeks=0),
        light=dict(rig="warm", tone="linear", exposure=85, reflection=19),
    )
    assert (
        c.put(path, json=body, headers={"origin": "https://elsewhere.test"}).status_code
        == 403
    )
    monkeypatch.setattr(server, "token", "test-only")
    assert c.put(path, json=body).status_code == 401
    monkeypatch.setattr(server, "token", "")
    assert c.put("/api/v1/avatars/" + "3" * 32 + "/look", json=body).status_code == 404
    result = c.put(path, json=body)
    assert result.status_code == 200, result.text
    saved = {**body, "revision": 1}
    assert result.json() == saved
    assert c.put(path, json=body).status_code == 409
    assert c.get("/api/v1/avatars").json()[0]["look"] == saved
    assert "look" not in c.get("/api/v1/avatars").json()[1]
    for key2, val in [
        ("density", 99999),
        ("style", "unknown"),
        ("color", "invalid"),
        ("avatarProfile", "private"),
        ("wavelength", 0),
        ("length", True),
    ]:
        bad = {**saved, "hair": {**body["hair"], key2: val}}
        assert c.put(path, json=bad).status_code == 422
    assert c.put(path, json={**saved, "conversation": "no"}).status_code == 422
    assert (d / "info.json").read_bytes() == before
    assert c.delete(url).status_code == 200
    assert c.put(path, json=saved).status_code == 404
    assert c.post("/api/v1/trash/" + key + "/restore").status_code == 200
    assert c.get("/api/v1/avatars").json()[0]["look"] == saved
    assert c.put(path, json=saved).json()["revision"] == 2
    (d / "look.json").write_text("broken")
    assert "look" not in c.get("/api/v1/avatars").json()[0]
