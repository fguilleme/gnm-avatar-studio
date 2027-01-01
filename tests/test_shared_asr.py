import asyncio
from unittest.mock import MagicMock, call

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


def test_short_context_keeps_all_audio_and_padding(monkeypatch):
    monkeypatch.delenv("GNM_VULKAN_SHORT_CONTEXT", raising=False)
    context = whisper_vulkan._audio_context
    assert context(4 * 16000) == 0
    monkeypatch.setenv("GNM_VULKAN_SHORT_CONTEXT", "1")
    assert context(16000) == 256
    assert context(64000) == 320
    for samples in range(1, 160001, 319):
        frames = context(samples)
        assert frames % 64 == 0 and 256 <= frames <= 640
        assert frames * 320 >= samples + 16000
    assert context(160001) == context(63 * 16000) == 0


@pytest.mark.parametrize("modern", [False, True])
def test_short_context_only_for_short_finals(monkeypatch, tmp_path, modern):
    import resource

    monkeypatch.setenv("GNM_VULKAN_SHORT_CONTEXT", "1")
    monkeypatch.setenv("GNM_WHISPER_LANGUAGE", "fr")
    lib = MagicMock()
    if not modern:
        del lib.transcribe_final_ctx
    pcm = bytes(4 * 32000)
    long = bytes(11 * 32000)
    # Worker header: one operation byte, two locale bytes, then unmodified PCM.
    packets = iter([b"Pfr" + pcm, b"Fen" + pcm, b"Efr" + pcm, b"Een" + long, b""])
    monkeypatch.setattr(resource, "setrlimit", lambda *args: None)
    monkeypatch.setattr(whisper_vulkan.ct, "CDLL", lambda path: lib)
    monkeypatch.setattr(whisper_vulkan.socket, "socket", MagicMock())
    monkeypatch.setattr(whisper_vulkan, "_receive", lambda *args: next(packets))
    monkeypatch.setattr(whisper_vulkan, "_send", lambda *args: None)
    whisper_vulkan._serve(tmp_path)
    lib.transcribe.assert_called_once_with(pcm, 64000, 0, 2)
    lib.detect.assert_not_called()  # French-only installs must not auto-switch.
    assert lib.next_language.call_args_list == [call(b"fr")] * 4
    expected = [call(pcm, 64000), call(long, 176000)]
    if modern:
        lib.transcribe_final_ctx.assert_called_once_with(pcm, 64000, 320)
    else:
        expected.insert(0, call(pcm, 64000))
    assert lib.transcribe_final.call_args_list == expected
    lib.finish.assert_called_once()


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
    monkeypatch.setattr(
        whisper_vulkan.decoder, "decode", lambda blob, final=False: None
    )

    async def probe():
        with pytest.raises(RuntimeError, match="Vulkan Whisper GPU unavailable"):
            await portable.recognize_vulkan_final(as_wav(b"\x10\x07" * 16000, 16000))

    asyncio.run(probe())