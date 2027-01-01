import pytest
from backend.perform import parse

def test_stream():
    start=dict(index=0,id='call_a',type='function',function=dict(name='avatar_perform',arguments=''))
    def packet(*calls,reason=None):return dict(delta=dict(tool_calls=list(calls)),finish_reason=reason)
    def args(s):return dict(index=0,function=dict(arguments=s))
    end=packet(reason='tool_calls')
    ok=[packet(start),packet(args('{"act')),packet(args('ion":"smile"}')),end]
    assert parse(ok)==('call_a','smile')
    assert parse(ok+ok)==('call_a','smile')
    for value in ['{"action":"fly"}', '{"action":"smile","avatar":"b"}', '{"action":"smile","action":"sad"}', 'null', '{"action":[]}', 'smile']:
        assert not parse([packet(start),packet(args(value)),end])
    for stream in [ok[:-1], [packet(dict(start,index=1)),*ok[1:]], [packet(dict(start,function=dict(name='terminal'))),*ok[1:]], [dict(delta=dict(content='avatar_perform(smile)'),finish_reason='stop')], ok+[packet(dict(start,id='call_b'))]]:
        assert not parse(stream)

def test_confirmed_gestures_skip_speculative_completion(monkeypatch):
    from types import SimpleNamespace
    from backend import anticipate
    cfg = SimpleNamespace(provider='polystrata')
    for key in ('GNM_HERMES_PYTHON','GNM_LLM_KEY'):
        monkeypatch.delenv(key, raising=False)
    from backend import polystrata
    monkeypatch.setenv('GNM_LLM_URL', polystrata.BASE + '/v1')
    monkeypatch.setenv('GNM_LLM_MODEL','local')
    monkeypatch.setenv('GNM_ANTICIPATE','1')
    monkeypatch.setenv('GNM_PERFORM','1')
    assert anticipate.route(cfg) is None
    monkeypatch.setenv('GNM_PERFORM','0')
    assert anticipate.route(cfg)


def test_empty_short_vulkan_final_retries_once(monkeypatch):
    from backend import dialogue, portable
    from backend.live_audio import as_wav
    calls = []
    async def decode(blob, *, early=False):
        calls.append(early)
        portable.asr_info.set(dict(asr_raw='es', asr_seconds=.6, asr_language='fr'))
        return 'Salut' if early else ''
    monkeypatch.setenv('GNM_VULKAN_FINAL','1')
    monkeypatch.setattr(portable,'vulkan_preview_enabled',lambda:True)
    monkeypatch.setattr(portable,'recognize_vulkan_final',decode)
    import asyncio
    assert asyncio.run(dialogue.transcribe(None,as_wav(b"\x10\x07"*16000,16000),'audio/wav')) == 'Salut'
    assert calls == [False, True]


def test_rejected_silence_never_retried_as_speech(monkeypatch):
    import asyncio
    from backend import dialogue, portable
    from backend.live_audio import as_wav
    calls = []
    async def rejected(blob, *, early=False):
        calls.append(early)
        return ''  # VAD did not issue any decoder evidence
    monkeypatch.setenv('GNM_VULKAN_FINAL','1')
    monkeypatch.setattr(portable,'vulkan_preview_enabled',lambda:True)
    monkeypatch.setattr(portable,'recognize_vulkan_final',rejected)
    with pytest.raises(ValueError):
        asyncio.run(dialogue.transcribe(None,as_wav(bytes(32000),16000),'audio/wav'))
    assert calls == [False]
