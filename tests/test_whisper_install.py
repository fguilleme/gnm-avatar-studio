"""Fresh installs and non-destructive GPU upgrades."""

import json
import subprocess

import pytest
from deploy import manage


def test_first_run_gpu(monkeypatch):
    monkeypatch.delenv("GNM_WHISPER_MODEL", raising=False)
    monkeypatch.setenv("GNM_WHISPER_DEVICE", "cuda")
    assert manage.defaults()["whisper"] == "large-v3-turbo"
    monkeypatch.setenv("GNM_WHISPER_MODEL", "medium")
    assert manage.defaults()["whisper"] == "medium"
    monkeypatch.delenv("GNM_WHISPER_MODEL")
    monkeypatch.setenv("GNM_WHISPER_DEVICE", "cpu")
    assert manage.defaults()["whisper"] == "small"


def test_vulkan_profile(monkeypatch, tmp_path):
    monkeypatch.setenv("GNM_WHISPER_PREVIEW", "vulkan")
    monkeypatch.delenv("GNM_WHISPER_MODEL", raising=False)
    monkeypatch.delenv("GNM_WHISPER_LANGUAGE", raising=False)
    monkeypatch.setenv("GNM_WHISPER_DEVICE", "cpu")
    monkeypatch.setattr(manage, "HOME", tmp_path)
    cfg = manage.defaults()
    manage.validate(cfg)
    env = manage.whisper_env(cfg, manage.environment(cfg))
    assert env["GNM_WHISPER_MODEL"] == "large-v3-turbo"
    assert env["GNM_WHISPER_LANGUAGE"] == "fr"
    assert env["GNM_WHISPER_DEVICE"] == "cpu"
    assert env["GNM_PREVIEW_VULKAN_DIR"] == str(tmp_path / "whisper-vulkan")
    assert "GNM_PREVIEW_VULKAN_DIR" not in manage.environment(cfg)
    for bad in (
        dict(language="en"),
        dict(reactions="off"),
        dict(whisper_preview="bad"),
    ):
        with pytest.raises(SystemExit):
            manage.validate(dict(cfg, **bad))
    old = dict(cfg)
    del old["whisper_preview"]
    assert manage.load_settings(json.dumps(old))["whisper_preview"] == "shared"


def test_gpu_preview_with_local_final(monkeypatch):
    from backend import portable

    monkeypatch.setenv("GNM_PREVIEW_PROFILE", "vulkan")
    monkeypatch.setenv("GNM_WHISPER_MODEL", "large-v3-turbo")
    monkeypatch.setenv("GNM_WHISPER_LANGUAGE", "fr")
    monkeypatch.setenv("GNM_WHISPER_DEVICE", "cpu")
    monkeypatch.setenv("GNM_PREVIEW_VULKAN_DIR", "/test/runtime")
    monkeypatch.delenv("GNM_PREVIEW_WHISPER_MODEL", raising=False)
    assert portable.vulkan_preview_enabled()
    monkeypatch.setenv("GNM_PREVIEW_PROFILE", "classic")
    assert not portable.vulkan_preview_enabled()


def test_gpu_upgrade_atomic(tmp_path, monkeypatch):
    monkeypatch.setattr(manage, "CFG", tmp_path / "config.json")
    cfg = dict(manage.defaults(), whisper="small", language="", whisper_device="cpu")
    before = json.dumps(cfg).encode()
    manage.CFG.write_bytes(before)

    def fail(c):
        assert c["whisper"] == "large-v3-turbo" and c["whisper_device"] == "cuda"
        raise subprocess.CalledProcessError(1, "probe")

    monkeypatch.setattr(manage, "probe_whisper", fail)
    with pytest.raises(subprocess.CalledProcessError):
        manage.switch_whisper(cfg, "turbo-cuda")
    assert manage.CFG.read_bytes() == before
    monkeypatch.setattr(manage, "probe_whisper", lambda c: None)
    manage.switch_whisper(cfg, "turbo-vulkan")
    after = json.loads(manage.CFG.read_bytes())
    assert after == dict(
        cfg, whisper="large-v3-turbo", language="fr", whisper_preview="vulkan"
    )
    assert manage.CFG.with_suffix(".json.bak").read_bytes() == before
    manage.switch_whisper(after, "cpu")
    assert json.loads(manage.CFG.read_bytes()) == dict(after, whisper_preview="shared")


@pytest.mark.parametrize("mode", ["turbo-cuda", "turbo-vulkan"])
def test_custom_presets(monkeypatch, mode):
    from deploy import wizard

    answers = iter(["1", "direct", "small", mode, "1", "cpu"])
    monkeypatch.setattr("builtins.input", lambda prompt: next(answers))
    c = wizard.choose(manage.defaults(), manage.ROUTER, manage.DEFAULT)
    manage.validate(c)
    assert c["whisper"] == "large-v3-turbo"
    if mode == "turbo-vulkan":
        assert (c["whisper_preview"], c["whisper_device"], c["language"]) == (
            "vulkan",
            "cpu",
            "fr",
        )
    else:
        assert c["whisper_preview"] == "shared" and c["whisper_device"] == "cuda"
    assert c["accel"] == "cpu"


@pytest.mark.parametrize("preset", ["turbo-cuda", "turbo-vulkan"])
def test_setup_help(preset):
    help_text = subprocess.check_output(
        ["sh", manage.SCRIPT.parents[1] / "install.sh", "--help"], text=True
    )
    assert "--" + preset in help_text
