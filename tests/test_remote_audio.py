"""Exercise the remote speech decoder offline, including real FFmpeg pipe output."""

import io
import json
import subprocess
import wave

import httpx
import pytest

from backend import voice
from backend.live_audio import as_wav


def render(monkeypatch, body, *, openai=False):
    url = "https://api.openai.com/v1" if openai else "https://example.org/v1"
    sent = []

    def reply(request):
        sent.append(json.loads(request.content)["response_format"])
        return httpx.Response(200, content=body)

    client = httpx.Client
    monkeypatch.setattr(
        httpx, "Client", lambda **kw: client(transport=httpx.MockTransport(reply), **kw)
    )
    monkeypatch.setattr(voice, "REMOTE_TTS", url)
    monkeypatch.setenv("GNM_TTS_MODEL", "gpt-4o-mini-tts")
    monkeypatch.delenv("GNM_TTS_KEY", raising=False)
    blob = voice.remote_wav("Bonjour", "coral")
    assert sent == ["pcm" if openai else "wav"]
    with wave.open(io.BytesIO(blob)) as wav:
        assert wav.getparams()[:3] == (1, 2, 24000)
        return wav.readframes(wav.getnframes())


def test_openai_pcm_preserves_every_sample(monkeypatch):
    samples = bytes(range(256)) * 431 + bytes(64)
    assert render(monkeypatch, samples, openai=True) == samples


@pytest.mark.parametrize("body", [bytes(100), bytes(8001), bytes(45 * 48000 + 2)])
def test_invalid_raw_pcm(monkeypatch, body):
    with pytest.raises(ValueError):
        render(monkeypatch, body, openai=True)


def test_streamed_wave_preserves_last_packet(monkeypatch):
    samples = bytes(range(256)) * 431 + bytes(64)
    body = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "s16le",
            "-ar",
            "24000",
            "-ac",
            "1",
            "-i",
            "pipe:0",
            "-f",
            "wav",
            "pipe:1",
        ],
        input=samples,
    )
    with monkeypatch.context() as scoped:
        assert render(scoped, body) == samples
    with pytest.raises(ValueError):
        render(monkeypatch, body[:-1])


def test_refuse_truncated_known_length(monkeypatch):
    with pytest.raises(ValueError):
        render(monkeypatch, as_wav(bytes(48000), 24000)[:-8])
