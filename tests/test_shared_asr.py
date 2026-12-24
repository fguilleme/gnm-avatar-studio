import asyncio
import pytest
from backend import dialogue, portable, whisper_vulkan
from backend.live_audio import as_wav


def test_shared_final(monkeypatch):
    monkeypatch.delenv("GNM_WHISPER_MODEL", raising=False)
    monkeypatch.setenv("GNM_PREVIEW_WHISPER_MODEL", "base")
    monkeypatch.setenv("GNM_PREVIEW_VULKAN_DIR", "/test/large-v3")
    monkeypatch.setenv("GNM_WHISPER_LANGUAGE", "fr")
    monkeypatch.setenv("GNM_VULKAN_FINAL", "1")
    monkeypatch.setattr(portable, "_voiced", lambda _: True)
    calls = []

    def decode(blob, *, final=False):
        calls.append((len(blob), final))
        return "Voilà." if final else "Voilà"

    monkeypatch.setattr(whisper_vulkan.decoder, "decode", decode)

    async def probe():
        pcm = b"\x10\x07" * 16000
        assert await portable.recognize_pcm(pcm) == "Voilà"
        assert (
            await dialogue.transcribe(None, as_wav(pcm * 38, 16000), "audio/wav")
            == "Voilà."
        )
        assert calls == [(32000, False), (32000 * 38, True)]
        assert portable.asr_info.get()["asr"] == "Large v3 · Vulkan"
        assert portable.asr_info.get()["queue_ms"] >= 0

    asyncio.run(probe())


def test_failed_worker_preserves_bridge(monkeypatch):
    monkeypatch.delenv("GNM_WHISPER_MODEL", raising=False)
    monkeypatch.setenv("GNM_VULKAN_FINAL", "1")
    monkeypatch.setattr(portable, "vulkan_preview_enabled", lambda: True)
    calls = []

    async def unavailable(blob):
        calls.append("native")
        return None

    monkeypatch.setattr(portable, "recognize_vulkan_final", unavailable)

    class Bridge:
        async def post(self, path, **kwargs):
            calls.append(path)
            assert kwargs["content"] == b"audio"
            return self

        status_code = 200

        def raise_for_status(self):
            pass

        def json(self):
            return {"text": "Pont"}

    assert asyncio.run(dialogue.transcribe(Bridge(), b"audio", "audio/webm")) == "Pont"
    assert calls == ["native", "/api/stt"]


def test_native_supports_long_final():
    assert whisper_vulkan.MAX_PCM == 32000 * 10
    assert getattr(whisper_vulkan, "MAX_FINAL", 0) == 32000 * 63
    with pytest.raises(ValueError):
        whisper_vulkan.decoder.decode(bytes(32000 * 11))
    with pytest.raises(ValueError):
        whisper_vulkan.decoder.decode(bytes(32000 * 64), final=True)


def test_large_vulkan_rejects_cpu_fallback_for_preview(monkeypatch):
    monkeypatch.setenv("GNM_PREVIEW_PROFILE", "vulkan")
    monkeypatch.setenv("GNM_PREVIEW_VULKAN_DIR", "/test/large-v3")
    monkeypatch.setenv("GNM_WHISPER_MODEL", "large-v3")
    monkeypatch.setenv("GNM_WHISPER_LANGUAGE", "fr")
    monkeypatch.setenv("GNM_WHISPER_GPU_REQUIRED", "1")
    monkeypatch.setattr(portable, "vulkan_preview_enabled", lambda: True)
    monkeypatch.setattr(whisper_vulkan.decoder, "decode", lambda blob: None)
    monkeypatch.setattr(portable, "decode_pcm", lambda blob: "CPU")

    async def probe():
        with pytest.raises(RuntimeError, match="Vulkan Whisper GPU unavailable"):
            await portable.recognize_pcm(b"\0\0")

    asyncio.run(probe())


def test_large_vulkan_rejects_cpu_fallback_for_final(monkeypatch):
    monkeypatch.setenv("GNM_PREVIEW_VULKAN_DIR", "/test/large-v3")
    monkeypatch.setenv("GNM_WHISPER_LANGUAGE", "fr")
    monkeypatch.setenv("GNM_WHISPER_GPU_REQUIRED", "1")
    monkeypatch.setattr(portable, "_voiced", lambda _: True)
    monkeypatch.setattr(portable, "vulkan_preview_enabled", lambda: True)
    monkeypatch.setattr(whisper_vulkan.decoder, "decode", lambda blob, final=False: None)

    async def probe():
        with pytest.raises(RuntimeError, match="Vulkan Whisper GPU unavailable"):
            await portable.recognize_vulkan_final(as_wav(b"\x10\x07" * 16000, 16000))

    asyncio.run(probe())