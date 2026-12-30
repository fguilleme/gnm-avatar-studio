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
        hair=dict(
            style="softBob",
            fringeMode="full",
            fringe=95,
            fringeTrim=[0.2] * 33,
            fringeComb=[-0.3] * 33,
            sculpt=[1, 0, 3891011221, 6, 674, 0, -315, 0, 400],
            color="#563122",
            layers=28,
            shrinkage=42.5,
            crownTexture=66,
            renderer="e",
            strands=12456,
        ),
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
        ("sculpt", [1, 0, 1, 9, 0, 0, 0, 0, 500]),
        ("sculpt", [1, 1, 44, 5]),
        ("density", 99999),
        ("layers", 101),
        ("crownTexture", 120),
        ("shrinkage", -1),
        ("renderer", "unknown"),
        ("renderer", []),
        ("strands", 30001),
        ("strands", -1),
        ("strands", 1.5),
        ("strands", True),
        ("strands", "10000"),
        ("style", "unknown"),
        ("style", []),
        ("fringeTrim", [0.2] * 32),
        ("fringeTrim", [-0.1] * 33),
        ("fringeComb", [0.7] * 33),
        ("fringeComb", "0.5"),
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
    for rev, (renderer, strands) in enumerate(
        [
            ("e", 0),
            ("e", 30000),
            ("e", None),
            ("d", None),
            ("studio", None),
            ("classic", None),
            (None, None),
        ],
        1,
    ):
        hair = {"style": "long"}
        if renderer:
            hair["renderer"] = renderer
        if strands is not None:
            hair["strands"] = strands
        result = c.put(path, json={**saved, "revision": rev, "hair": hair})
        assert result.status_code == 200 and result.json()["revision"] == rev + 1
        assert result.json()["hair"] == hair
    (d / "look.json").write_text("broken")
    assert "look" not in c.get("/api/v1/avatars").json()[0]


def test_makeup_channels():
    import pytest
    from pydantic import ValidationError
    from backend.avatar_look import Makeup

    data = dict(
        shade="rose",
        lips=47,
        cheeks=0,
        eyes=49,
        liner=82,
        tones={"eyes": "berry", "liner": "peach"},
    )
    assert Makeup.model_validate(data).model_dump() == data
    enhanced = {**data, "wing": True, "mascara": 60}
    assert Makeup.model_validate(enhanced).model_dump() == enhanced
    for invalid in (
        {"liner": 101},
        {"wing": 1},
        {"mascara": -1},
        {"tones": {"eyes": "bad"}},
        {"tones": {"gaze": "rose"}},
    ):
        with pytest.raises(ValidationError):
            Makeup.model_validate({**data, **invalid})
