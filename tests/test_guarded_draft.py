import asyncio
import pytest
from backend import perform
import test_anticipate as qa


@pytest.mark.parametrize('case', ['pass', 'cancelled', 'gesture', 'unknown', 'language'])
def test_final_gate(monkeypatch, tmp_path, case):
    calls, audio, decisions = [], [], []
    partial = {'cancelled': 'Fais un bisou', 'gesture': 'Fais un sourire'}.get(case, qa.PHRASE)
    final = 'Ne fais pas de bisou' if case == 'cancelled' else partial
    monkeypatch.setattr(qa, 'PHRASE', partial)
    qa.wire(monkeypatch, tmp_path, calls, audio, final)
    monkeypatch.setenv('GNM_PERFORM', '1')
    monkeypatch.setenv('GNM_GUARDED_DRAFT', '1')
    if case == 'language':
        from backend import language_turn
        monkeypatch.setenv('GNM_LANGUAGE_TURN', '1')
        async def change(*args):
            return 'en', 'fr'
        monkeypatch.setattr(language_turn, 'choose', change)

    async def check():
        async def decide(client, text, **kw):
            assert any(e['type'] == 'transcription.completed' for e in ws.events)
            assert not audio and not qa.history()
            decisions.append(text)
            if case == 'gesture':
                return 'call_a', 'smile'
            if case != 'unknown':
                return kw.get('on_pass')
        real = perform.decide
        async def route(client, text, **kw):
            if case == 'cancelled':
                assert any(e['type'] == 'transcription.completed' for e in ws.events)
                decisions.append(text)
                assert text == 'Ne fais pas de bisou'
                return await real(client, text, **kw)
            return await decide(client, text, **kw)
        monkeypatch.setattr(perform, 'decide', route)
        ws, task = await qa.start()
        try:
            await qa.wait(lambda: calls)
            assert not (tmp_path / 'player.sqlite3').exists()
            assert not decisions and not audio and not qa.history()
            assert not any(e['type'].startswith('assistant.') for e in ws.events)
            await qa.submit(ws)
            assert decisions == [final]
            kinds = [e['type'] for e in ws.events]
            assert kinds.count('assistant.perform') == int(case == 'gesture')
            if case == 'gesture':
                assert kinds.index('assistant.perform') > kinds.index('transcription.completed')
            status = next(e['draft_status'] for e in ws.events if e['type'] == 'assistant.response.started')
            assert status == ('reused' if case == 'pass' else 'discarded')
            assert len(audio) == 1 and len(qa.history()) == 2
            if case == 'cancelled':
                assert calls == [partial, final]
                assert [v['content'] for v in qa.history()] == [final, 'Rouge.']
        finally:
            await qa.finish(ws, task)
    asyncio.run(check())


@pytest.mark.parametrize('case', ['noise', 'interrupt', 'during_route'])
def test_discard_without_publication(monkeypatch, tmp_path, case):
    calls, audio = [], []
    qa.wire(monkeypatch, tmp_path, calls, audio, '' if case == 'noise' else qa.PHRASE)
    monkeypatch.setenv('GNM_PERFORM', '1')
    monkeypatch.setenv('GNM_GUARDED_DRAFT', '1')

    async def check():
        entered = asyncio.Event()
        async def delayed(*args, **kwargs):
            entered.set()
            await asyncio.Event().wait()
        monkeypatch.setattr(perform, 'decide', delayed)
        ws, task = await qa.start()
        try:
            await qa.wait(lambda: calls)
            if case != 'interrupt':
                ws.command('user.speech.ended', text='audio/wav', **qa.CFG)
                ws.input.put_nowait(dict(type='websocket.receive', bytes=bytes(500)))
            if case == 'during_route':
                await qa.wait(entered.is_set)
            if case != 'noise':
                ws.command('interrupt')
            await qa.wait(ws.done.is_set)
            assert entered.is_set() == (case == 'during_route')
            assert not audio and not qa.history() and not qa.dialogue.memory.active
            assert not any(e['type'].startswith(('assistant.response', 'assistant.audio',
                           'assistant.perform', 'assistant.web', 'listener.')) for e in ws.events)
        finally:
            await qa.finish(ws, task)
    asyncio.run(check())


def test_only_complete_pass_can_unlock():
    start = dict(delta=dict(content='PA'))
    end = dict(delta=dict(content='SS'), finish_reason='stop')
    assert perform.explicit_pass([start, end])
    for items in ([], [start], [start, dict(end, finish_reason='length')],
                  [dict(delta=dict(content='PA', tool_calls=[{}])), end],
                  [start, end, end], [dict(start, index=1), end]):
        assert not perform.explicit_pass(items)
