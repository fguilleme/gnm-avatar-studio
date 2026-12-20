"""Installer and speech boundaries. No network or user deployment required."""

import io
import json
from pathlib import Path
import subprocess
import wave
import httpx
import pytest
from backend import voice
from backend.live_audio import as_wav
from deploy import manage


def test_custom_requires_terminal(tmp_path):
    script = Path(__file__).resolve().parents[1] / "install.sh"
    result = subprocess.run(
        ["sh", "-s", "--", "--custom"],
        input=script.read_bytes(),
        start_new_session=True,
        capture_output=True,
        env={"HOME": str(tmp_path), "GNM_SKIP_APT": "1", "PATH": "/usr/bin:/bin"},
        timeout=5,
    )
    assert (
        result.returncode
        and b"terminal" in result.stderr
        and not list(tmp_path.iterdir())
    )


def test_hf_files():
    from deploy.wizard import candidates

    files = [
        "dir/Model Q4.gguf",
        "mmproj-f16.gguf",
        "a-00001-of-00002.gguf",
        "../a.gguf",
        "config.json",
        "imatrix.gguf",
        "dspark-DeepSeek-V4.1-Flash-1214-Q8_0.gguf",
        "dspark/dspark-DeepSeek-V4.1-Flash-1214-BF16.gguf",
        "Qwen-DFlash-Q4.gguf",
        "DFlash/model.gguf",
    ]
    items = [{"rfilename": f, "lfs": {"sha256": "a" * 64}, "size": 500} for f in files]
    assert candidates(items) == [(files[0], 500, "a" * 64)]


def test_reconfigure(monkeypatch, tmp_path, capsys):
    from deploy import wizard

    for k in ("CFG", "TOKEN"):
        monkeypatch.setattr(manage, k, tmp_path / getattr(manage, k).name)
    monkeypatch.setenv("OPENROUTER_API_KEY", "old-secret")
    monkeypatch.setenv("GNM_PROXY", "1")
    manage.init()
    before = manage.CFG.read_bytes(), manage.TOKEN.read_bytes()

    def enter(confirm):
        answers = iter(
            [
                "5",
                "https://example.org/v1",
                "model-id",
                "direct",
                "large-v3",
                "cuda",
                "6",
                "https://speech.example.org/v1",
                "speak",
                "custom-voice",
                confirm,
            ]
        )
        keys = iter(["", "other-secret"])
        monkeypatch.setattr("builtins.input", lambda prompt: next(answers))
        monkeypatch.setattr(wizard, "getpass", lambda prompt: next(keys))
        manage.configure()

    with pytest.raises(SystemExit):
        enter("n")
    assert before == (manage.CFG.read_bytes(), manage.TOKEN.read_bytes())
    enter("y")
    c = manage.config()
    assert c["key"] == "" and c["tts_key"] == "other-secret" and not c["hermes"]
    assert c["proxy"] and c["whisper"] == "large-v3" and c["whisper_device"] == "cuda"
    assert manage.TOKEN.read_bytes() == before[1]
    backup = tmp_path / "config.json.bak"
    assert backup.read_bytes() == before[0] and backup.stat().st_mode & 0o777 == 0o600
    assert "secret" not in str(
        capsys.readouterr()
    ) and "GNM_TTS_KEY" not in manage.environment(c)
    c["tts_url"] = "http://example.org/v1"
    with pytest.raises(SystemExit):
        manage.validate(c)


def test_custom_file(tmp_path, monkeypatch):
    from deploy import wizard

    file = tmp_path / "my model.gguf"
    file.write_bytes(b"GGUF" + bytes(32))
    answers = iter(["3", str(file), "direct", "base", "cpu", "1", "cpu", "y"])
    monkeypatch.setattr("builtins.input", lambda prompt: next(answers))
    monkeypatch.setattr(manage, "CFG", tmp_path / "config.json")
    monkeypatch.setattr(manage, "TOKEN", tmp_path / "token")
    monkeypatch.setattr(wizard, "getpass", lambda _: pytest.fail("local key"))
    manage.configure()
    c = manage.config()
    assert manage.model_path(c) == file and c["model"] == file.stem and not c["tts_url"]
    file.write_bytes(b"wrong")
    with pytest.raises(SystemExit):
        manage.validate(c)


@pytest.mark.parametrize("model", ["speech-id", "qwen-tts"])
def test_remote_speech(monkeypatch, model):
    def respond(req):
        assert str(req.url) == "https://example.org/v1/audio/speech"
        assert req.headers["authorization"] == "Bearer test-voice"
        expected = dict(
            input="你好", model=model, voice="voice-id", response_format="wav"
        )
        if model == "qwen-tts":
            expected["max_new_tokens"] = 96
        assert json.loads(req.content) == expected
        return httpx.Response(200, content=as_wav(bytes(32000), 16000))

    factory = httpx.Client
    monkeypatch.setattr(
        httpx,
        "Client",
        lambda **kwargs: factory(transport=httpx.MockTransport(respond), **kwargs),
    )
    monkeypatch.setenv("GNM_TTS_KEY", "test-voice")
    monkeypatch.setenv("GNM_TTS_MODEL", model)
    monkeypatch.setattr(voice, "REMOTE_TTS", "https://example.org/v1")
    monkeypatch.setattr(voice, "VOICES", ("voice-id",))
    with wave.open(
        io.BytesIO(voice.render("你好", "zh", "voice-id", "neutral"))
    ) as wav:
        assert wav.getparams()[:4] == (1, 2, 24000, 24000)
    monkeypatch.setattr(voice, "REMOTE_TTS", "http://example.org/v1")
    with pytest.raises(ValueError):
        voice.render("你好", "fr", "voice-id", "neutral")


def test_legacy_config(tmp_path, monkeypatch):
    for k in ("CFG", "TOKEN"):
        monkeypatch.setattr(manage, k, tmp_path / getattr(manage, k).name)
    monkeypatch.setattr(manage, "HOME", tmp_path)
    monkeypatch.setenv("GNM_LLM_URL", "local")
    c = manage.defaults()
    for k in (
        "gguf",
        "hf_url",
        "hf_sha256",
        "tts_url",
        "tts_model",
        "tts_voice",
        "tts_key",
    ):
        c.pop(k)
    before = json.dumps(c).encode()
    manage.CFG.write_bytes(before)
    monkeypatch.setenv("GNM_TTS_URL", "https://other.invalid/v1")
    manage.init()
    restored = manage.config()
    assert (
        not restored["tts_url"]
        and manage.model_path(restored) == tmp_path / "local.gguf"
    )
    assert manage.CFG.read_bytes() == before


def test_headless_custom_env(tmp_path, monkeypatch):
    model = tmp_path / "local file.gguf"
    model.write_bytes(b"GGUF" + bytes(32))
    monkeypatch.setenv("GNM_LLM_URL", "local")
    monkeypatch.delenv("GNM_LLM_MODEL", raising=False)
    monkeypatch.setenv("GNM_GGUF", str(model))
    monkeypatch.setenv("GNM_TTS_URL", "https://speech.example.org/v1/")
    monkeypatch.setenv("GNM_TTS_MODEL", "model-id")
    monkeypatch.setenv("GNM_TTS_VOICE", "voice-id")
    c = manage.defaults()
    manage.validate(c)
    assert c["model"] == model.stem and manage.model_path(c) == model
    assert (
        c["tts_url"] == "https://speech.example.org/v1" and c["tts_voice"] == "voice-id"
    )


def test_openrouter_keep_and_clear(monkeypatch):
    from deploy import wizard

    monkeypatch.setenv("GNM_LLM_URL", manage.ROUTER)
    monkeypatch.setenv("GNM_LLM_KEY", "previous")
    old = manage.defaults()
    for key in ("", "-"):
        choices = iter(["4", "other/id", "direct", "tiny", "cpu", "1", "auto"])
        monkeypatch.setattr("builtins.input", lambda _: next(choices))
        monkeypatch.setattr(wizard, "getpass", lambda _: key)
        c = wizard.choose(old, manage.ROUTER, manage.DEFAULT)
        if key == "-":
            with pytest.raises(SystemExit):
                manage.validate(c)
        else:
            manage.validate(c)
            assert c["key"] == "previous" and c["model"] == "other/id"


def test_pinned_file(monkeypatch, tmp_path):
    from deploy import wizard

    monkeypatch.setattr(manage, "HOME", tmp_path)
    monkeypatch.setenv("GNM_LLM_URL", "local")
    answers = iter(["2", "test/gguf", "1", "direct", "base", "cpu", "1", "cpu"])
    monkeypatch.setattr("builtins.input", lambda _: next(answers))

    def metadata(url, timeout):
        assert url == "https://huggingface.co/api/models/test/gguf?blobs=true"
        return io.BytesIO(
            json.dumps(
                dict(
                    sha="b" * 40,
                    siblings=[
                        dict(
                            rfilename="sub/a b.gguf", lfs=dict(sha256="a" * 64), size=10
                        )
                    ],
                )
            ).encode()
        )

    monkeypatch.setattr(wizard, "urlopen", metadata)
    c = wizard.choose(manage.defaults(), manage.ROUTER, manage.DEFAULT)
    manage.validate(c)
    assert (
        c["hf_url"]
        == "https://huggingface.co/test/gguf/resolve/" + "b" * 40 + "/sub/a%20b.gguf"
    )
    assert manage.model_path(c) == tmp_path / "gguf" / ("a" * 64 + ".gguf")
    c["hf_sha256"] = "../bad"
    with pytest.raises(SystemExit):
        manage.validate(c)


def test_no_remote_retry(monkeypatch):
    import asyncio
    from backend import speech_api as api
    from backend.alignment import AlignmentRejected

    calls = []

    async def reject(*args):
        calls.append("request")
        raise api.HTTPException(422, "invalid") from AlignmentRejected("test")

    async def send(kind, **kwargs):
        calls.append(kind)

    monkeypatch.setattr(api, "REMOTE_TTS", "https://example.org/v1")
    monkeypatch.setattr(api, "_quote_attempt", reject)
    assert (
        asyncio.run(
            api.stream_fr("Bonjour", "voice-id", "neutral", send, 0, recover=True)
        )
        is None
    )
    assert calls == ["request", "assistant.audio.skipped"]
