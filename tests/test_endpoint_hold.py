import asyncio
from backend import anticipate, portable
from backend.live_audio import as_wav


def test_held_prefix_must_match_and_remain_silent(monkeypatch):
    monkeypatch.setenv('GNM_LOCAL_TURN', '1')
    async def recognize(*args, **kwargs):
        portable.asr_info.set({'asr_language':'fr'})
        return 'Test'
    monkeypatch.setattr(portable, 'recognize_vulkan_final', recognize)
    async def run(weak):
        early = anticipate.EarlyFinal()
        frames = [b'\x00\x08'*640]*30 + [bytes(1280)]*46
        if weak:
            frames[-9] = b'\x86\x00'*640
        for block in frames:
            early.feed(block)
        return await early.take(as_wav(b''.join(frames),16000))
    assert asyncio.run(run(False)) == 'Test'
    assert asyncio.run(run(True)) is None

def test_short_hold_uses_full_decoder_once(monkeypatch):
    monkeypatch.setenv('GNM_LOCAL_TURN', '1')
    calls = []
    async def recognize(audio, *, early):
        calls.append(early)
        portable.asr_info.set({'asr_language':'fr', 'asr_seconds':0.8})
        return 'Bonjour.'
    monkeypatch.setattr(portable, 'recognize_vulkan_final', recognize)
    async def run():
        early = anticipate.EarlyFinal()
        frames = [b'\x00\x08'*640]*20 + [bytes(1280)]*40
        for block in frames:
            early.feed(block)
        assert await early.take(as_wav(b''.join(frames),16000)) == 'Bonjour.'
        assert calls == [False]
        assert not portable.asr_info.get().get('early_asr')
    asyncio.run(run())
