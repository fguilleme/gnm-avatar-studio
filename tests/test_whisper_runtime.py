"""Probe a full Whisper turn before committing any device change."""

import json
import subprocess

import pytest
from backend import portable
from deploy import manage


def test_runtime_scope(tmp_path, monkeypatch):
    monkeypatch.setattr(manage, "APP", tmp_path)
    monkeypatch.setenv("LD_LIBRARY_PATH", "/opt/driver")
    lib = tmp_path / ".venv/lib/python3.12/site-packages/nvidia"
    for sub in ("cublas", "cudnn", "cuda_runtime", "cuda_nvrtc"):
        (lib / sub / "lib").mkdir(parents=True)
    cfg = dict(manage.defaults(), whisper_device="cuda", whisper_preview="shared")
    env = manage.environment(cfg)
    assert env["LD_LIBRARY_PATH"] == "/opt/driver"
    paths = manage.whisper_env(cfg, env)["LD_LIBRARY_PATH"].split(":")
    assert paths[-1] == "/opt/driver" and len(paths) == 5
    assert str(lib / "cublas/lib") in paths and str(lib / "cudnn/lib") in paths
    assert manage.whisper_env(dict(cfg, whisper_device="cpu"), env) == env
    assert env["LD_LIBRARY_PATH"] == "/opt/driver"


def test_probe_exercises_lazy_encoder(monkeypatch):
    class Model:
        def transcribe(self, audio, **kwargs):
            assert not kwargs.get("vad_filter") and audio.size >= 16000

            def generate():
                raise RuntimeError(
                    "Library libcublas.so.12 is not found or cannot be loaded"
                )
                yield

            return generate(), None

    monkeypatch.setattr(portable, "whisper", Model)
    with pytest.raises(RuntimeError, match="libcublas"):
        portable.check_whisper()


def test_switch_only_after_probe(tmp_path, monkeypatch):
    cfg = manage.defaults()
    cfg.update(
        whisper="turbo",
        whisper_device="cpu",
        whisper_preview="shared",
        tts_model="s3-pro",
        tts_url="https://api.fish.audio/v1",
        tts_voice="voice_42",
        tts_key="test",
    )
    settings = tmp_path / "config.json"
    before = json.dumps(cfg).encode()
    settings.write_bytes(before)
    monkeypatch.setattr(manage, "CFG", settings)

    def fail(c):
        assert c["whisper_device"] == "cuda"
        raise subprocess.CalledProcessError(1, "probe")

    monkeypatch.setattr(manage, "probe_whisper", fail)
    with pytest.raises(subprocess.CalledProcessError):
        manage.switch_whisper(cfg, "cuda")
    assert settings.read_bytes() == before and cfg["whisper_device"] == "cpu"
    monkeypatch.setattr(manage, "probe_whisper", lambda c: None)
    manage.switch_whisper(cfg, "cuda")
    assert json.loads(settings.read_bytes()) == dict(cfg, whisper_device="cuda")
    assert settings.with_suffix(".json.bak").read_bytes() == before
    assert settings.stat().st_mode & 0o777 == 0o600
