"""Optional real French WAV regression for the isolated Vulkan worker."""

import asyncio
import os
import wave
from pathlib import Path
import pytest
from backend import portable


@pytest.mark.skipif(
    not os.getenv("QA_VULKAN_DIR"),
    reason="requires installed Vulkan runtime and French WAV",
)
def test_real_vulkan_preview(monkeypatch):
    monkeypatch.setenv("GNM_PREVIEW_VULKAN_DIR", os.environ["QA_VULKAN_DIR"])
    monkeypatch.setenv("GNM_WHISPER_LANGUAGE", "fr")
    monkeypatch.delenv("GNM_WHISPER_MODEL", raising=False)
    monkeypatch.setenv("GNM_PREVIEW_WHISPER_MODEL", "base")
    monkeypatch.setenv("GNM_TTS_KEY", "test-only-marker")
    monkeypatch.setattr(portable, "decode_pcm", lambda data: "CPU")
    with wave.open(os.environ["QA_VULKAN_WAV"]) as w:
        pcm = w.readframes(51200)

    async def probe():
        first = await portable.recognize_pcm(pcm)
        assert "gravement malade" in first, first
        from backend.whisper_vulkan import decoder

        proc = decoder.proc
        assert b"GNM_TTS_KEY=" not in Path(f"/proc/{proc.pid}/environ").read_bytes()
        assert await portable.recognize_pcm(pcm, priority="final") == "CPU"
        assert await portable.recognize_pcm(pcm) == first
        assert proc is decoder.proc
        proc.kill()
        proc.wait(timeout=3)
        assert await portable.recognize_pcm(pcm) == "CPU"
        assert decoder.proc is None
        assert await portable.recognize_pcm(pcm) == "CPU"
        assert decoder.proc is None

    asyncio.run(probe())


def test_gpu_lifetime(monkeypatch):
    from backend import app, classifier, whisper_vulkan

    monkeypatch.setattr(classifier, "get_classifier", lambda: None)
    monkeypatch.setenv("GNM_PREVIEW_WHISPER_MODEL", "base")
    monkeypatch.setenv("GNM_PREVIEW_VULKAN_DIR", "/test/runtime")
    monkeypatch.setenv("GNM_WHISPER_LANGUAGE", "fr")
    monkeypatch.delenv("GNM_WHISPER_MODEL", raising=False)
    actions = []
    monkeypatch.setattr(
        whisper_vulkan.decoder,
        "decode",
        lambda blob: actions.append(("warm", len(blob))),
    )
    monkeypatch.setattr(
        whisper_vulkan.decoder, "close", lambda: actions.append("closed")
    )

    async def probe():
        async with app.lifespan(app.app):
            assert actions == [("warm", 32000)]
        assert actions[-1] == "closed"
        actions.clear()
        monkeypatch.setenv("GNM_DEFER_VULKAN_WARMUP", "1")
        async with app.lifespan(app.app):
            assert not actions
        assert actions == ["closed"]
        actions.clear()
        monkeypatch.delenv("GNM_DEFER_VULKAN_WARMUP")
        monkeypatch.setenv("GNM_WHISPER_MODEL", "shared")
        async with app.lifespan(app.app):
            pass
        assert not actions

    asyncio.run(probe())


def test_preview_selection_and_retry(monkeypatch, tmp_path):
    from backend import whisper_vulkan

    monkeypatch.setenv("GNM_PREVIEW_WHISPER_MODEL", "base")
    monkeypatch.setenv("GNM_PREVIEW_VULKAN_DIR", str(tmp_path))
    monkeypatch.setenv("GNM_WHISPER_LANGUAGE", "fr")
    monkeypatch.delenv("GNM_WHISPER_MODEL", raising=False)
    monkeypatch.setattr(portable, "decode_pcm", lambda pcm: "CPU")
    d = whisper_vulkan.Decoder()
    monkeypatch.setattr(whisper_vulkan, "decoder", d)

    async def probe():
        assert await portable.recognize_pcm(b"\0\0") == "CPU"
        assert d.retry_at > 0
        monkeypatch.setattr(d, "decode", lambda blob: "GPU")
        for k, v in [
            ("GNM_PREVIEW_PROFILE", "classic"),
            ("GNM_WHISPER_LANGUAGE", "en"),
            ("GNM_WHISPER_MODEL", "shared"),
        ]:
            with monkeypatch.context() as m:
                m.setenv(k, v)
                assert await portable.recognize_pcm(b"\0\0") == "CPU"
        assert await portable.recognize_pcm(b"\0\0") == "GPU"
        monkeypatch.setattr(d, "decode", lambda blob: "")
        assert await portable.recognize_pcm(b"\0\0") == ""

    asyncio.run(probe())