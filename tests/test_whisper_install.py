"""Fresh installs and non-destructive GPU upgrades."""

import json
from pathlib import Path
import subprocess
from types import SimpleNamespace

import pytest
from deploy import manage


def _hardware(monkeypatch, *, nvidia=False, vulkan=False, vulkan_output=None):
    def run(args, **kwargs):
        command = Path(args[0]).name
        if command == "nvidia-smi":
            return SimpleNamespace(
                returncode=0 if nvidia else 1,
                stdout="GPU 0: NVIDIA test (UUID: GPU-test)\n" if nvidia else "",
            )
        if command == "vulkaninfo":
            return SimpleNamespace(
                returncode=0 if vulkan else 1,
                stdout=(
                    vulkan_output
                    if vulkan_output is not None
                    else (
                        "Devices:\n========\nGPU0:\n"
                        "\tdeviceType = PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU\n"
                        "\tvendorID = 0x1002\n"
                        "\tdeviceName = AMD Radeon test\n"
                        if vulkan
                        else ""
                    )
                ),
            )
        raise AssertionError(args)

    monkeypatch.setattr(manage.sp, "run", run)


def _clear_whisper_env(monkeypatch):
    for name in (
        "GNM_WHISPER_MODEL",
        "GNM_WHISPER_DEVICE",
        "GNM_WHISPER_PREVIEW",
        "GNM_WHISPER_LANGUAGE",
        "GNM_WHISPER_PRESET",
    ):
        monkeypatch.delenv(name, raising=False)


def test_first_run_gpu(monkeypatch):
    _clear_whisper_env(monkeypatch)
    monkeypatch.setenv("GNM_WHISPER_DEVICE", "cuda")
    assert manage.defaults()["whisper"] == "large-v3"
    monkeypatch.setenv("GNM_WHISPER_MODEL", "medium")
    assert manage.defaults()["whisper"] == "medium"
    monkeypatch.delenv("GNM_WHISPER_MODEL")
    monkeypatch.setenv("GNM_WHISPER_DEVICE", "cpu")
    assert manage.defaults()["whisper"] == "small"


def test_fresh_auto_selects_large_cuda(monkeypatch):
    _clear_whisper_env(monkeypatch)
    _hardware(monkeypatch, nvidia=True)
    cfg = manage.defaults()
    assert (cfg["whisper"], cfg["whisper_device"], cfg["whisper_preview"]) == (
        "large-v3",
        "cuda",
        "shared",
    )


def test_fresh_auto_selects_large_vulkan_on_amd_or_intel(monkeypatch):
    _clear_whisper_env(monkeypatch)
    _hardware(monkeypatch, vulkan=True)
    cfg = manage.defaults()
    assert (cfg["whisper"], cfg["whisper_device"], cfg["whisper_preview"], cfg["language"]) == (
        "large-v3",
        "cpu",
        "vulkan",
        "fr",
    )


def test_vulkan_mixed_physical_gpu_and_llvmpipe_is_supported(monkeypatch):
    _clear_whisper_env(monkeypatch)
    _hardware(
        monkeypatch,
        vulkan=True,
        vulkan_output=(
            "Devices:\n========\n"
            "  GPU0 :\n"
            "\tdeviceType = PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU\n"
            "\tvendorID = 0x1002\n"
            "\tdeviceName = AMD Radeon 8060S Graphics\n"
            "GPU1:\n"
            "\tdeviceType = PHYSICAL_DEVICE_TYPE_CPU\n"
            "\tvendorID = 0x10005\n"
            "\tdeviceName = llvmpipe (LLVM 19.1.0, 256 bits)\n"
        ),
    )
    assert manage.vulkan_gpu_available()
    assert manage.defaults()["whisper_preview"] == "vulkan"


def test_vulkan_software_only_is_not_supported(monkeypatch):
    _hardware(
        monkeypatch,
        vulkan=True,
        vulkan_output=(
            "Devices:\n========\nGPU0:\n"
            "\tdeviceType = PHYSICAL_DEVICE_TYPE_CPU\n"
            "\tvendorID = 0x10005\n"
            "\tdeviceName = llvmpipe (LLVM 19.1.0, 256 bits)\n"
        ),
    )
    assert not manage.vulkan_gpu_available()


def test_auto_preserves_explicit_non_french_language(monkeypatch):
    _clear_whisper_env(monkeypatch)
    monkeypatch.setenv("GNM_WHISPER_LANGUAGE", "en")
    _hardware(monkeypatch, vulkan=True)
    cfg = manage.defaults()
    assert (cfg["language"], cfg["whisper_device"], cfg["whisper_preview"]) == (
        "en",
        "cpu",
        "shared",
    )


def test_fresh_auto_announces_cpu_fallback(monkeypatch):
    _clear_whisper_env(monkeypatch)
    _hardware(monkeypatch)
    cfg = manage.defaults()
    assert cfg["whisper"] == "small"
    assert "CPU" in manage.whisper_auto_notice(cfg)


@pytest.mark.parametrize(
    "preset,expected",
    [
        ("large-cuda", ("large-v3", "cuda", "shared", "")),
        ("large-vulkan", ("large-v3", "cpu", "vulkan", "fr")),
        ("turbo-cuda", ("large-v3-turbo", "cuda", "shared", "")),
        ("turbo-vulkan", ("large-v3-turbo", "cpu", "vulkan", "fr")),
    ],
)
def test_preset_environment_is_explicit(monkeypatch, preset, expected):
    _clear_whisper_env(monkeypatch)
    monkeypatch.setenv("GNM_WHISPER_PRESET", preset)
    cfg = manage.defaults()
    assert (
        cfg["whisper"],
        cfg["whisper_device"],
        cfg["whisper_preview"],
        cfg["language"],
    ) == expected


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


def test_large_vulkan_uses_one_gpu_model_for_preview_and_final(monkeypatch, tmp_path):
    cfg = dict(
        manage.defaults(),
        whisper="large-v3",
        whisper_device="cpu",
        whisper_preview="vulkan",
        language="fr",
    )
    monkeypatch.setattr(manage, "HOME", tmp_path)
    env = manage.whisper_env(cfg, manage.environment(cfg))
    assert env["GNM_WHISPER_MODEL"] == "large-v3"
    assert env["GNM_WHISPER_DEVICE"] == "vulkan"
    manage.validate(dict(cfg, reactions="off"))
    assert env["GNM_PREVIEW_VULKAN_DIR"] == str(
        tmp_path / "whisper-vulkan" / "large-v3"
    )
    assert env["GNM_VULKAN_FINAL"] == "1"
    assert env["GNM_WHISPER_GPU_REQUIRED"] == "1"


def test_large_vulkan_confirmation_shows_actual_final_device(monkeypatch, capsys):
    from deploy import wizard

    monkeypatch.setenv("GNM_WHISPER_PRESET", "large-vulkan")
    monkeypatch.setattr("builtins.input", lambda _: "y")
    wizard.confirm(manage.defaults())
    assert "Whisper: large-v3 vulkan fr" in capsys.readouterr().out


def test_turbo_vulkan_keeps_legacy_runtime_and_fallback(monkeypatch, tmp_path):
    cfg = dict(
        manage.defaults(),
        whisper="large-v3-turbo",
        whisper_device="cpu",
        whisper_preview="vulkan",
        language="fr",
    )
    monkeypatch.setattr(manage, "HOME", tmp_path)
    env = manage.whisper_env(cfg, manage.environment(cfg))
    assert env["GNM_PREVIEW_VULKAN_DIR"] == str(tmp_path / "whisper-vulkan")
    assert "GNM_VULKAN_FINAL" not in env
    assert "GNM_WHISPER_GPU_REQUIRED" not in env


def test_turbo_vulkan_keeps_legacy_hardware_fallback(monkeypatch):
    cfg = dict(
        manage.defaults(),
        whisper="large-v3-turbo",
        whisper_device="cpu",
        whisper_preview="vulkan",
        language="fr",
    )
    monkeypatch.setattr(manage, "nvidia_available", lambda: False)
    monkeypatch.setattr(manage, "vulkan_gpu_available", lambda: False)
    manage.require_whisper_hardware(cfg)


@pytest.mark.parametrize("device,preview", [("cuda", "shared"), ("cpu", "vulkan")])
def test_large_gpu_path_refuses_missing_hardware(monkeypatch, device, preview):
    cfg = dict(
        manage.defaults(),
        whisper="large-v3",
        whisper_device=device,
        whisper_preview=preview,
        language="fr" if preview == "vulkan" else "",
    )
    monkeypatch.setattr(manage, "nvidia_available", lambda: False)
    monkeypatch.setattr(manage, "vulkan_gpu_available", lambda: False)
    with pytest.raises(SystemExit, match="aucune bascule CPU"):
        manage.require_whisper_hardware(cfg)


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


def test_upgrade_from_small_checks_cuda_before_install(monkeypatch, tmp_path):
    (tmp_path / ".portable").touch()
    monkeypatch.setattr(manage, "HOME", tmp_path)
    monkeypatch.setattr(manage, "alive", lambda: None)
    monkeypatch.setenv("GNM_WHISPER_DEVICE", "cpu")
    monkeypatch.setattr(manage, "config", manage.defaults)
    monkeypatch.setattr(manage, "nvidia_available", lambda: False)
    monkeypatch.setattr(manage, "install_whisper_cuda", lambda: pytest.fail("download"))
    with pytest.raises(SystemExit, match="aucune bascule CPU"):
        manage.main("whisper large-cuda")


@pytest.mark.parametrize(
    "mode,expected",
    [
        (
            "large-cuda",
            dict(whisper="large-v3", whisper_device="cuda", whisper_preview="shared"),
        ),
        (
            "large-vulkan",
            dict(
                whisper="large-v3",
                whisper_device="cpu",
                whisper_preview="vulkan",
                language="fr",
            ),
        ),
    ],
)
def test_large_gpu_upgrade_is_atomic(tmp_path, monkeypatch, mode, expected):
    monkeypatch.setattr(manage, "CFG", tmp_path / "config.json")
    cfg = dict(manage.defaults(), whisper="small", language="", whisper_device="cpu")
    before = json.dumps(cfg).encode()
    manage.CFG.write_bytes(before)
    monkeypatch.setattr(manage, "probe_whisper", lambda c: None)
    manage.switch_whisper(cfg, mode)
    assert json.loads(manage.CFG.read_bytes()) == dict(cfg, **expected)


@pytest.mark.parametrize("mode", ["large-cuda", "large-vulkan", "turbo-cuda", "turbo-vulkan"])
def test_custom_presets(monkeypatch, mode):
    from deploy import wizard

    answers = iter(["1", "direct", "small", mode, "1", "cpu"])
    monkeypatch.setattr("builtins.input", lambda prompt: next(answers))
    c = wizard.choose(manage.defaults(), manage.ROUTER, manage.DEFAULT)
    manage.validate(c)
    assert c["whisper"] == ("large-v3" if mode.startswith("large-") else "large-v3-turbo")
    if mode.endswith("vulkan"):
        assert (c["whisper_preview"], c["whisper_device"], c["language"]) == (
            "vulkan",
            "cpu",
            "fr",
        )
    else:
        assert c["whisper_preview"] == "shared" and c["whisper_device"] == "cuda"
    assert c["accel"] == "cpu"


@pytest.mark.parametrize(
    "preset", ["large-cuda", "large-vulkan", "turbo-cuda", "turbo-vulkan"]
)
def test_setup_help(preset):
    help_text = subprocess.check_output(
        ["sh", manage.SCRIPT.parents[1] / "install.sh", "--help"], text=True
    )
    assert "--" + preset in help_text


def test_vulkan_installer_pins_full_large_v3_model():
    script = (Path(__file__).resolve().parents[1] / "deploy/whisper-vulkan.sh").read_text()
    assert "ggml-large-v3.bin" in script
    assert "64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2" in script
    assert "whisper-vulkan/large-v3" in script


def test_setup_installs_vulkan_tools_before_fresh_auto_detection():
    script = (Path(__file__).resolve().parents[1] / "deploy/setup.sh").read_text()
    install = script.index("apt-get install -y --no-install-recommends vulkan-tools")
    detection = script.index("./gnm init")
    assert install < detection
