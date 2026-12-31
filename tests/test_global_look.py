import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fastapi.testclient import TestClient
from backend import app as server


def test_global_look(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "store", tmp_path)
    monkeypatch.setattr(server, "token", "")
    d = tmp_path / ("a" * 32)
    d.mkdir()
    (d / "info.json").write_text(json.dumps({"id": d.name, "extra": True}))
    path = d / "look.json"
    old = dict(
        revision=3,
        hair=dict(style="long", future=8),
        future={"x": [0]},
        makeup=dict(shade="rose", lips=0, cheeks=0, eyes=0),
        light=dict(rig="warm", tone="linear", exposure=85, reflection=19),
    )
    path.write_text(json.dumps(old))
    c = TestClient(
        server.app, base_url="http://localhost", raise_server_exceptions=False
    )
    url = "/api/v1/avatars/" + d.name + "/look"

    def read():
        return c.get("/api/v1/avatars").json()[0]["look"]

    data = read()
    assert data["revision"] == 3
    data.update(
        morphology={},
        eyes=dict(
            iris="fjord",
            material="lite",
            mode="target",
            point=[0, 0, 1],
            offset=[0] * 6,
            effects=[False] * 5,
            micro=False,
            assist=False,
            pupil=1,
        ),
    )
    data["makeup"].update(wing=False, mascara=0, tones={})
    data["hair"].update(color="", sculpt=[], fringeComb=[], fringeTrim=[])
    with ThreadPoolExecutor(2) as pool:
        assert sorted(
            pool.map(lambda _: c.put(url, json=data).status_code, range(2))
        ) == [200, 409]
    saved = read()
    assert saved == {**data, "revision": 4}
    raw = json.loads(path.read_text())
    assert raw["future"] == old["future"] and raw["hair"]["future"] == 8
    assert (
        c.put(url, json={**saved, "eyes": {**saved["eyes"], "debug": True}}).status_code
        == 422
    )
    legacy = {k: v for k, v in saved.items() if k not in ("eyes", "morphology")}
    assert c.put(url, json=legacy).status_code == 200
    assert read()["eyes"] == data["eyes"]
    before = path.read_bytes()

    def fail(*args):
        raise OSError("disk error")

    monkeypatch.setattr(Path, "replace", fail)
    assert c.put(url, json=read()).status_code == 500
    assert before == path.read_bytes()


def test_shape_publication(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "store", tmp_path)
    monkeypatch.setattr(server, "token", "")
    d = tmp_path / ("b" * 32)
    d.mkdir()
    (d / "info.json").write_text(
        json.dumps({"id": d.name, "morphology": {"Jaw width": 2}})
    )
    (d / "avatar.glb").write_bytes(b"old")
    c = TestClient(
        server.app, base_url="http://localhost", raise_server_exceptions=False
    )
    url = "/api/v1/avatars/" + d.name + "/"
    body = dict(
        revision=0,
        hair=dict(style="long"),
        morphology={},
        makeup=dict(shade="rose", lips=0, cheeks=0, eyes=0),
        light=dict(rig="warm", tone="linear", exposure=85, reflection=19),
    )

    async def build(action, src, settings, dest, name):
        assert action == "save" and settings == {}
        (dest / "avatar.glb").write_bytes(b"new")

    from backend import editor

    monkeypatch.setattr(editor, "compute", build)
    with monkeypatch.context() as m:
        replace = Path.replace

        def fail(self, target):
            if target.name == "look.json":
                raise OSError("disk full")
            return replace(self, target)

        m.setattr(Path, "replace", fail)
        assert c.put(url + "look", json=body).status_code == 500
        assert (
            c.get(url + "avatar.glb").content == b"old"
            and not (d / "look.json").exists()
        )
    assert c.put(url + "look", json=body).status_code == 200
    assert c.get(url + "avatar.glb").content == b"new"
    assert c.get(url + "avatar.glb?revision=0").status_code == 409
    assert c.get("/api/v1/avatars").json()[0]["morphology"] == {}
    assert (d / "avatar.glb").read_bytes() == b"old"
    # A slow native export must not overwrite a newer panel revision.
    from threading import Event

    started, release = Event(), Event()

    async def delayed(action, src, settings, dest, name):
        started.set()
        assert release.wait(5)
        (dest / "avatar.glb").write_bytes(b"stale")

    monkeypatch.setattr(editor, "compute", delayed)
    with ThreadPoolExecutor(1) as pool:
        pending = pool.submit(
            c.put,
            url + "look",
            json={**body, "revision": 1, "morphology": {"Jaw width": 5}},
        )
        assert started.wait(5)
        winner = {**body, "revision": 1, "hair": {"style": "pixie"}}
        assert c.put(url + "look", json=winner).status_code == 200
        release.set()
        assert pending.result().status_code == 409
    assert c.get(url + "avatar.glb").content == b"new"
    assert c.get("/api/v1/avatars").json()[0]["look"]["hair"] == winner["hair"]
    assert not list(tmp_path.glob(".editing-*"))
