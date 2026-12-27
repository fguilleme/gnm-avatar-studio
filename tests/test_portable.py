"""Portable deployment boundaries, no third-party calls."""

import asyncio
import subprocess
from pathlib import Path
from shutil import copy2
import json
import httpx
import pytest
from backend import polystrata


def test_compatible(monkeypatch):
    monkeypatch.setenv("GNM_LLM_URL", "https://example.org/api/v1")
    monkeypatch.setenv("GNM_LLM_MODEL", "my-model")
    monkeypatch.setenv("GNM_LLM_KEY", "test-only")
    monkeypatch.setenv("GNM_PERSONA", "Camille")
    monkeypatch.delenv("GNM_HERMES_PYTHON", raising=False)

    def respond(r):
        assert str(r.url) == "https://example.org/api/v1/chat/completions"
        assert r.headers["authorization"] == "Bearer test-only"
        payload = json.loads(r.content)
        assert "Camille" in payload["messages"][0]["content"]
        assert payload["model"] == "my-model" and "tools" not in payload
        event = {
            "model": "alias",
            "choices": [{"delta": {"content": "Bonjour !"}, "finish_reason": "stop"}],
        }
        return httpx.Response(200, text="data: " + json.dumps(event) + "\n\n")

    async def run():
        catalog = await polystrata.catalog()
        assert catalog["portable"] and "test-only" not in str(catalog)
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            out = [e async for e in polystrata.events(client, "Salut", "fr", [])]
            assert out[-1]["reply"] == "Bonjour !"

    asyncio.run(run())


@pytest.mark.parametrize(
    "bad",
    [
        "http://example.org/v1",
        "https://user:pass@remote/v1",
        "https://example.org/?key=x",
        "file:///etc",
    ],
)
def test_no_insecure_remote(monkeypatch, bad):
    monkeypatch.setenv("GNM_LLM_URL", bad)
    monkeypatch.setenv("GNM_LLM_MODEL", "test")
    with pytest.raises(ValueError):
        polystrata.endpoint()


@pytest.mark.parametrize("external", [False, True])
def test_first_run(tmp_path, external):
    root = tmp_path / "private"
    (root / "app/deploy").mkdir(parents=True)
    (root / ".portable").touch()
    entry = root / "app/deploy/manage.py"
    for name in ("manage.py", "inference.py"):
        copy2(
            Path(__file__).resolve().parents[1] / "deploy" / name, entry.parent / name
        )
    env = {"PATH": "/usr/bin:/bin", "HOME": str(tmp_path), "GNM_ACCEL": "cpu"}
    if external:
        env.update(OPENROUTER_API_KEY="test-only", RUNPOD_POD_ID="example")
    cmd = [str(entry), "init"]
    subprocess.run(cmd, env=env, check=True)
    cfg = root / "config.json"
    token = root / "token"
    c = json.loads(cfg.read_text())
    assert c["proxy"] == external
    assert c["url"] == ("https://openrouter.ai/api/v1" if external else "local")
    assert c["hermes"] and len(token.read_bytes()) >= 32
    assert all(f.stat().st_mode & 0o777 == 0o600 for f in (cfg, token))
    before = cfg.read_bytes(), token.read_bytes()
    subprocess.run(cmd, env=dict(env, GNM_LLM_MODEL="ignored"), check=True)
    assert before == (cfg.read_bytes(), token.read_bytes())


def test_refuse_unrelated_home(tmp_path):
    target = tmp_path / "existing"
    target.mkdir(mode=0o700)
    script = Path(__file__).resolve().parents[1] / "install.sh"
    p = subprocess.run(
        ["sh"],
        input=script.read_bytes(),
        capture_output=True,
        env={"PATH": "/usr/bin:/bin", "HOME": str(tmp_path), "GNM_HOME": str(target)},
    )
    assert (
        p.returncode != 0
        and b"not overwriting" in p.stderr
        and not list(target.iterdir())
    )
