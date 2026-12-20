"""Offline provider contracts: native wire formats, real WAV decoding, no API calls."""

import asyncio
import base64
import io
import json
import wave

import httpx
import pytest
from backend import voice
from backend.live_audio import as_wav
from deploy import manage, wizard

ELEVEN = "https://api.elevenlabs.io/v1"
MISTRAL = "https://api.mistral.ai/v1"
FISH = "https://api.fish.audio/v1"


@pytest.mark.parametrize(
    "url, model",
    [
        (ELEVEN, "eleven_flash_v2_5"),
        (MISTRAL, "voxtral-mini-tts-3-0"),
        (FISH, "s3-pro"),
        (FISH, "s2-pro"),
    ],
)
@pytest.mark.parametrize("parallel", [False, True])
def test_provider(monkeypatch, url, model, parallel):
    pcm = bytes(range(256)) * 150
    calls = []

    def respond(req):
        calls.append(req.url.path)
        body = json.loads(req.content)
        assert req.method == "POST"
        if url == ELEVEN:
            assert (
                req.headers["xi-api-key"] == "demo"
                and "authorization" not in req.headers
            )
            assert (
                str(req.url) == url + "/text-to-speech/voice_42?output_format=pcm_24000"
            )
            assert body == dict(
                model_id=model, text="Merci !", voice_settings={"stability": 0.3}
            )
            return httpx.Response(200, content=pcm)
        assert req.headers["authorization"] == "Bearer demo"
        blob = as_wav(pcm, 24000)
        if url == MISTRAL:
            assert str(req.url) == url + "/audio/speech"
            assert body == dict(
                model=model,
                input="Merci !",
                voice_id="voice_42",
                response_format="wav",
                stream=False,
                expressiveness=3.0,
            )
            return httpx.Response(
                200, json={"audio_data": base64.b64encode(blob).decode()}
            )
        assert str(req.url) == url + "/tts" and req.headers["model"] == model
        assert body == dict(
            text="Merci !",
            reference_id="voice_42",
            format="pcm",
            sample_rate=24000,
            temperature=0.85,
        )
        return httpx.Response(200, content=pcm)

    client = httpx.Client
    monkeypatch.setattr(
        httpx,
        "Client",
        lambda **kw: client(transport=httpx.MockTransport(respond), **kw),
    )
    monkeypatch.setenv("GNM_TTS_MODEL", model)
    monkeypatch.setenv("GNM_TTS_KEY", "demo")
    monkeypatch.setenv("GNM_TTS_STYLE", "expressive")
    monkeypatch.setattr(voice, "REMOTE_TTS", url)
    monkeypatch.setattr(voice, "VOICES", ("voice_42",))
    if parallel:
        factory = httpx.AsyncClient
        monkeypatch.setattr(
            httpx,
            "AsyncClient",
            lambda **kw: factory(transport=httpx.MockTransport(respond), **kw),
        )
        blob = asyncio.run(voice.fetch_remote("Merci !", "voice_42"))
    else:
        blob = voice.render("Merci !", "fr", "voice_42", "happy")
    with wave.open(io.BytesIO(blob)) as wav:
        assert wav.getparams()[:3] == (1, 2, 24000)
        assert wav.readframes(wav.getnframes()) == pcm
    assert len(calls) == 1


@pytest.mark.parametrize(
    "choice, url, model",
    [
        ("3", ELEVEN, "eleven_flash_v2_5"),
        ("4", MISTRAL, "voxtral-mini-tts-3-0"),
        ("5", FISH, "s3-pro"),
    ],
)
def test_tts_only(monkeypatch, tmp_path, capsys, choice, url, model):
    monkeypatch.setattr(manage, "CFG", tmp_path / "config.json")
    monkeypatch.setattr(manage, "TOKEN", tmp_path / "token")
    monkeypatch.setenv("GNM_LLM_URL", manage.ROUTER)
    monkeypatch.setenv("GNM_LLM_KEY", "llm-secret")
    monkeypatch.setenv("GNM_WHISPER_MODEL", "turbo")
    monkeypatch.setenv("GNM_WHISPER_DEVICE", "cuda")
    monkeypatch.setenv("GNM_TTS_URL", "https://api.openai.com/v1")
    monkeypatch.setenv("GNM_TTS_KEY", "prior-secret")
    monkeypatch.setenv("GNM_TTS_MODEL", "gpt-4o-mini-tts")
    monkeypatch.setenv("GNM_TTS_VOICE", "coral")
    manage.init()
    before = manage.CFG.read_bytes()
    token = manage.TOKEN.read_bytes()

    def enter(key, confirm):
        answers = iter([choice, "", "voice_42", "expressive", confirm])
        monkeypatch.setattr("builtins.input", lambda _: next(answers))
        monkeypatch.setattr(wizard, "getpass", lambda _: key)
        manage.configure(tts_only=True)

    with pytest.raises(SystemExit):
        enter("", "y")
    with pytest.raises(SystemExit):
        enter("demo-secret", "n")
    assert manage.CFG.read_bytes() == before
    enter("demo-secret", "y")
    old = json.loads(before)
    old.update(
        tts_url=url,
        tts_model=model,
        tts_voice="voice_42",
        tts_key="demo-secret",
        tts_style="expressive",
    )
    assert manage.config() == old
    assert manage.TOKEN.read_bytes() == token
    assert manage.CFG.with_suffix(".json.bak").read_bytes() == before
    assert manage.CFG.stat().st_mode & 0o777 == 0o600
    assert "secret" not in str(capsys.readouterr())
    assert manage.tts_environment(old)["GNM_TTS_STYLE"] == "expressive"
    answers = iter(["1", "y"])
    monkeypatch.setattr("builtins.input", lambda _: next(answers))
    manage.configure(tts_only=True)
    local = manage.config()
    assert all(not local[k] for k in ("tts_url", "tts_model", "tts_key", "tts_voice"))
    assert local["tts_style"] == "default"


def test_unsafe_voice_and_wrong_style(monkeypatch):
    c = manage.defaults()
    c.update(
        tts_url=ELEVEN, tts_model="eleven_v3", tts_key="demo", tts_voice="../unsafe"
    )
    with pytest.raises(SystemExit):
        manage.validate(c)
    c.update(tts_voice="voice_42", tts_style="not-a-style")
    with pytest.raises(SystemExit):
        manage.validate(c)


@pytest.mark.parametrize(
    "url,path,collection,field,title",
    [
        (FISH, "/model", "items", "_id", "title"),
        (MISTRAL, "/v2/audio/voices", "data", "id", "name"),
        (ELEVEN, "/v2/voices", "voices", "voice_id", "name"),
    ],
)
def test_catalogue(monkeypatch, url, path, collection, field, title, capsys):
    from urllib.parse import urlsplit, parse_qs

    def reply(request, timeout):
        parts = urlsplit(request.full_url)
        assert parts.hostname == urlsplit(url).hostname and parts.path == path
        assert parse_qs(parts.query)["language"] == ["fr"]
        assert request.get_header(
            "Xi-api-key" if url == ELEVEN else "Authorization"
        ) == ("demo" if url == ELEVEN else "Bearer demo")
        items = [
            {field: "voice_1", title: "Marie\x1b[31m"},
            {field: "../escape", title: "bad"},
        ]
        return io.BytesIO(json.dumps({collection: items}).encode())

    monkeypatch.setattr(wizard, "read_catalogue", reply)
    answers = iter(["?", "fr", "1"])
    monkeypatch.setattr("builtins.input", lambda _: next(answers))
    assert wizard.pick_voice(url, "demo", "") == "voice_1"
    out = capsys.readouterr().out
    assert "Marie" in out and "\x1b" not in out and "escape" not in out


def test_failed_lookup_manual_entry(monkeypatch, capsys):
    def fail(*a, **kw):
        raise OSError("private data")

    monkeypatch.setattr(wizard, "read_catalogue", fail)
    answers = iter(["?", "*", "voice_1"])
    monkeypatch.setattr("builtins.input", lambda _: next(answers))
    assert wizard.pick_voice(FISH, "demo", "") == "voice_1"
    assert "private data" not in capsys.readouterr().out


def test_preset_slug(monkeypatch):
    data = {
        "data": [
            {"id": "internal-id", "slug": "fr_marie_neutral", "name": "Marie"},
            {"id": "workspace-id", "slug": None, "name": "Custom"},
        ]
    }
    monkeypatch.setattr(
        wizard,
        "read_catalogue",
        lambda req, timeout: io.BytesIO(json.dumps(data).encode()),
    )
    assert wizard.catalogue(MISTRAL, "demo", "fr") == [
        ("fr_marie_neutral", "Marie"),
        ("workspace-id", "Custom"),
    ]


@pytest.mark.parametrize(
    "url,code,content",
    [
        (MISTRAL, 200, b'{"audio_data":"bad!"}'),
        (ELEVEN, 200, b"{}" * 5000),
        (FISH, 401, b"private"),
        (ELEVEN, 307, b"private"),
    ],
)
def test_bad_audio(monkeypatch, url, code, content):
    calls = []

    def respond(req):
        calls.append(req.url.host)
        return httpx.Response(
            code,
            headers={
                "Content-Type": "application/json",
                "Location": "https://invalid.example",
            },
            content=content,
        )

    client = httpx.Client
    monkeypatch.setattr(
        httpx,
        "Client",
        lambda **kw: client(transport=httpx.MockTransport(respond), **kw),
    )
    monkeypatch.setattr(voice, "REMOTE_TTS", url)
    monkeypatch.setenv("GNM_TTS_MODEL", "model")
    monkeypatch.setenv("GNM_TTS_KEY", "demo")
    with pytest.raises(ValueError) as exc:
        voice.remote_wav("Bonjour", "voice_42")
    assert len(calls) == 1 and "private" not in str(exc.value)
