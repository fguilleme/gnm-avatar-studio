"""Portable installation: no provider calls, credentials, or real builds in CI."""

import json
import subprocess
import pytest
from deploy import manage, tts, wizard


@pytest.mark.parametrize(
    "mode,offline",
    [("horizon", False), ("local", True), ("minilm", False), ("off", False)],
)
def test_prepare_reactions(monkeypatch, tmp_path, mode, offline):
    monkeypatch.setenv("GNM_HORIZON_DIR", str(tmp_path))
    monkeypatch.setenv("HF_HUB_OFFLINE", "1" if offline else "0")
    monkeypatch.setenv("GNM_TTS_KEY", "test-only")
    # Isolate Horizon from hardware detection through the mocked subprocess.
    monkeypatch.setenv("GNM_WHISPER_DEVICE", "cpu")
    monkeypatch.setenv("GNM_WHISPER_PREVIEW", "shared")
    calls = []
    monkeypatch.setattr(manage, "probe_whisper", lambda c: None)
    monkeypatch.setattr(manage.sp, "run", lambda args, **kw: calls.append((args, kw)))
    c = dict(
        manage.defaults(),
        reactions=mode,
        hermes=False,
        demo=False,
        whisper_device="cpu",
    )
    manage.prepare(c)
    if mode in ("off", "minilm"):
        assert not calls
        return
    assert len(calls) == 1
    args, kw = calls[0]
    assert args[:2] == [manage.PY, "scripts/prepare_horizon.py"]
    assert ("--download" in args) is not offline
    assert kw["cwd"] == manage.APP and kw["check"]
    assert kw["env"]["GNM_HORIZON_DIR"] == str(tmp_path)
    assert kw["env"]["HF_HUB_DISABLE_TELEMETRY"] == "1"
    assert "GNM_TTS_KEY" not in kw["env"]

    def fail(*a, **kw):
        raise subprocess.CalledProcessError(1, args)

    monkeypatch.setattr(manage.sp, "run", fail)
    with pytest.raises(SystemExit, match="Horizon"):
        manage.prepare(c)


def test_combined_tts_env_and_legacy(monkeypatch):
    monkeypatch.setenv("GNM_TTS_DEFAULT", "qwen")
    monkeypatch.setenv("GNM_TTS_URL", tts.FISH)
    monkeypatch.setenv("GNM_TTS_KEY", "test-only")
    monkeypatch.setenv("GNM_TTS_MODEL", "s3-pro")
    monkeypatch.setenv("GNM_TTS_VOICE", "First,Second")
    c = dict(manage.defaults(), tts_port=15201)
    manage.validate(c)
    assert c.get("tts_default") == "qwen"
    assert manage.needs_qwen(c)
    route = manage.tts_environment(c)
    assert route["GNM_QWEN_URL"] == "http://127.0.0.1:15201"
    assert route["GNM_QWEN_HOME"] == str(manage.HOME / "qwen")
    assert route["GNM_TTS_DEFAULT"] == "qwen" and route["GNM_TTS_URL"] == tts.FISH
    assert route["GNM_TTS_VOICE"] == "First,Second"
    assert "GNM_TTS_KEY" not in manage.environment(c)
    with pytest.raises(SystemExit, match="tts_default"):
        manage.validate(dict(c, tts_default="other"))
    c.pop("tts_default")
    old = manage.load_settings(json.dumps(c))
    assert not manage.needs_qwen(old)
    assert "GNM_QWEN_URL" not in manage.tts_environment(old)
    local = dict(old, tts_url="", tts_key="", tts_model="", tts_voice="")
    assert manage.needs_qwen(local)
    assert "GNM_TTS_KEY" not in manage.tts_environment(local)


def test_wizard_dual_tts(monkeypatch, capsys):
    def choose(old, answers):
        it = iter(answers)
        monkeypatch.setattr("builtins.input", lambda _: next(it))
        result = wizard.choose_tts(old)
        manage.validate(result)
        return result

    monkeypatch.setattr(wizard, "getpass", lambda _: "fixture-only")
    dual = choose(manage.defaults(), ["7", "5", "", "First,Second", ""])
    assert dual["tts_url"] == tts.FISH and dual["tts_default"] == "qwen"
    monkeypatch.setattr(wizard, "getpass", lambda _: "")
    assert choose(dual, ["", "", "", "", ""]) == dual
    remote = choose(dual, ["5", "", "", ""])
    assert remote["tts_url"] == tts.FISH and not manage.needs_qwen(remote)
    local = choose(dual, ["1"])
    assert not local["tts_key"] and not local["tts_url"] and manage.needs_qwen(local)
    assert "fixture-only" not in capsys.readouterr().out


def test_combined_wizard_builds_local_even_with_api_llm(monkeypatch):
    answers = iter(
        [
            "5",
            "http://127.0.0.1:19099/v1",
            "test",
            "direct",
            "small",
            "cpu",
            "7",
            "5",
            "",
            "First,Second",
            "",
            "cuda",
        ]
    )
    monkeypatch.setattr("builtins.input", lambda _: next(answers))
    monkeypatch.setattr(wizard, "getpass", lambda _: "fixture-only")
    c = wizard.choose(
        dict(manage.defaults(), accel="auto"), manage.ROUTER, manage.DEFAULT
    )
    assert c["accel"] == "cuda"
    assert c["tts_url"] == tts.FISH and manage.needs_qwen(c)
