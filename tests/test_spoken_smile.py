import asyncio

import pytest
from backend import perform, portable
import test_anticipate as qa


FR = '« Souris ! »'
EN = '"Could you smile for me, please?"'


def evidence(lang):
    return dict(asr="Large v3 · Vulkan", asr_raw=lang, asr_language=lang)


@pytest.mark.parametrize("line,lang", [
    (FR, 'fr'), (EN, 'en'), ('“Souris-moi !”', 'fr'),
    ('« Fais-moi un sourire. »', 'fr'), ('"Smile for me!"', 'en'),
])
def test_exact_quoted_voice_only(line, lang):
    assert perform.local_route(line) == 'block'
    assert perform.final_smile_order(line, evidence(lang)) == 'smile'
    assert perform.spoken_order(line) == line
    for info in ({}, evidence('de'), dict(evidence(lang), asr_raw='de'),
                 dict(evidence(lang), asr='Bridge'), dict(evidence(lang), original_asr='other')):
        assert perform.final_smile_order(line, info) == line


@pytest.mark.parametrize('line', [
    '« souris »', '« Souris. »', '« Souris ? »', '"Smile"', '"Smile?"',
    '« Souris ! "', '« « Souris ! » »', '« Souris… »', '« Souris ! » ?',
    'Il a dit « Souris ! »', 'Le mot « souris »', '« Ne souris pas ! »',
    '« Souris ! Non, ne souris pas ! »', '« Je cite : souris ! »',
    '« Souris et fais un bisou ! »', '« Fais-moi un bisou ! »',
    '"He said smile!"', '"Do not smile!"', '"Could you smidle for me, please?"',
    'Souris !', 'Sorry.', '« souris verte ! »', '« Souris ! » « Souris ! »',
])
def test_no_repair_of_ambiguous_or_unrelated_input(line):
    for lang in ('fr', 'en'):
        assert perform.final_smile_order(line, evidence(lang)) == line


@pytest.mark.parametrize('final,typed,expected', [
    (FR, False, ['smile']), (EN, False, ['smile']), (FR, True, []), (EN, True, []),
    ('Il dit « Souris ! »', False, []), ('« Ne souris pas ! »', False, []),
    ('« Souris ! » Non, ne souris pas.', False, []), ('« souris »', False, []),
])
def test_routing_after_final_only(monkeypatch, tmp_path, final, typed, expected):
    for key in ('GNM_PERFORM', 'GNM_GUARDED_DRAFT', 'GNM_LOCAL_TURN'):
        monkeypatch.setenv(key, '1')
    monkeypatch.delenv('GNM_LANGUAGE_TURN', raising=False)
    calls, audio = [], []
    monkeypatch.setattr(qa, 'PHRASE', FR)
    qa.wire(monkeypatch, tmp_path, calls, audio, final)

    async def asr(*args):
        portable.asr_info.set(evidence('en' if final == EN else 'fr'))
        return final

    monkeypatch.setattr(qa.dialogue, 'transcribe', asr)

    async def check():
        ws, task = await qa.start()
        try:
            assert not any(e['type'] == 'assistant.perform' for e in ws.events)
            if typed:
                ws.command('user.message', text=final, **qa.CFG)
                await asyncio.wait_for(ws.done.wait(), 2)
            else:
                await qa.submit(ws)
            assert calls[-1] == final
            finals = [e for e in ws.events if e['type'] == 'transcription.completed']
            assert [e['text'] for e in finals] == ([] if typed else [final])
            actions = [e for e in ws.events if e['type'] == 'assistant.perform']
            assert [e['action'] for e in actions] == expected
            for a in actions:
                assert a['turn'] == finals[0]['turn'] and a['seq'] > finals[0]['seq']
        finally:
            await qa.finish(ws, task)

    asyncio.run(check())


def test_interrupted_quoted_final_cannot_trigger_on_next_turn(monkeypatch, tmp_path):
    for key in ('GNM_PERFORM', 'GNM_GUARDED_DRAFT', 'GNM_LOCAL_TURN'):
        monkeypatch.setenv(key, '1')
    monkeypatch.delenv('GNM_LANGUAGE_TURN', raising=False)
    calls, audio = [], []
    qa.wire(monkeypatch, tmp_path, calls, audio)

    async def check():
        entered = asyncio.Event()
        original = perform.decide

        async def final(*args):
            portable.asr_info.set(evidence('fr'))
            return FR

        async def hold(client, order, **kw):
            if order == 'smile':
                entered.set()
                await asyncio.Future()
            return await original(client, order, **kw)

        monkeypatch.setattr(qa.dialogue, 'transcribe', final)
        monkeypatch.setattr(perform, 'decide', hold)
        ws, task = await qa.start()
        try:
            ws.command('user.speech.ended', text='audio/wav', **qa.CFG)
            ws.input.put_nowait(dict(type='websocket.receive', bytes=bytes(500)))
            await asyncio.wait_for(entered.wait(), 2)
            assert any(e['type'] == 'transcription.completed' and e['text'] == FR for e in ws.events)
            ws.command('interrupt')
            await qa.wait(ws.done.is_set)
            assert ws.events[-1]['type'] == 'assistant.interrupted'
            ws.done.clear()
            ws.command('user.message', text=FR, **qa.CFG)
            await asyncio.wait_for(ws.done.wait(), 2)
            assert ws.events[-1]['type'] == 'assistant.audio.completed'
            assert not any(e['type'] == 'assistant.perform' for e in ws.events)
        finally:
            await qa.finish(ws, task)

    asyncio.run(check())
