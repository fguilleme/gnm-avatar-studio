import asyncio
import pytest
from backend import language_turn as lang, perform

@pytest.fixture(autouse=True)
def fast(monkeypatch):
    for key in ('GNM_PERFORM','GNM_GUARDED_DRAFT','GNM_LOCAL_TURN'):
        monkeypatch.setenv(key, '1')


def test_sessions():
    async def session(initial):
        last = initial
        for expected, line in ((initial, None), ('en','How are you today?'),
                               ('fr','Comment vas-tu aujourd’hui ?'), ('en','Réponds en anglais'),
                               ('fr','Please reply in French')):
            if line:
                _, last = await lang.choose(None, line, None, 'auto', last)
                assert last == expected
            for _ in range(2):
                for word in ('Oui!', 'Non.', 'Merci', 'Coucou', 'OK', 'Yes', 'No'):
                    assert await lang.choose(None, word, 'en' if last=='fr' else 'fr', 'auto', last) == (last,last)
    for locale in ('fr','en','es'):
        asyncio.run(session(locale))


def test_safe_routes():
    marker = object()
    def route(text):
        return asyncio.run(perform.decide(None,text,on_pass=marker))
    for text in ('« Fais un bisou »', 'Il me dit : “fronce les sourcils”', 'Please do not smile',
                 'He said turn your head left', 'Ne souris pas', 'Fais un bisou, non finalement pas'):
        assert route(text) is None
    for text in ('Bonjour !','What is your favorite color?', 'Merci beaucoup', 'Comment vas-tu ?'):
        assert route(text) is marker
    for text, action in [('Fais-moi un bisou!', 'kiss'), ('Could you smile for me, please?', 'smile'),
                         ('Fronce les sourcils', 'frown'), ('Turn your head left', 'turn_left')]:
        assert route(text)[1] == action
    assert perform.local_route('Peux-tu prendre une pose étonnée ?') is None
    assert perform.local_route('Would you look to your left?') is None

@pytest.mark.parametrize('case', ['revised','interrupted','during_kiss','draft_cancel','final'])
def test_local_final(monkeypatch, tmp_path, case):
    import test_anticipate as qa
    calls, audio = [], []
    partial = 'Merci beaucoup' if case == 'draft_cancel' else 'Fais un bisou'
    final = 'Ne fais pas de bisou' if case == 'revised' else partial
    monkeypatch.setattr(qa, 'PHRASE', partial)
    qa.wire(monkeypatch, tmp_path, calls, audio, final)

    async def check():
        ws, task = await qa.start()
        try:
            if case == 'draft_cancel':
                await qa.wait(lambda: calls)
            assert not audio and not qa.history()
            assert not any(e['type'].startswith(('assistant.', 'listener.')) for e in ws.events)
            if case in ('interrupted','draft_cancel','during_kiss'):
                if case == 'during_kiss':
                    ws.command('user.speech.ended', text='audio/wav', **qa.CFG)
                    ws.input.put_nowait(dict(type='websocket.receive', bytes=bytes(500)))
                    await qa.wait(lambda: any(e['type']=='assistant.perform' for e in ws.events))
                ws.command('interrupt')
                await qa.wait(ws.done.is_set)
                assert not audio and not qa.history()
            else:
                await qa.submit(ws)
                assert len(audio)==1 and calls==[final]
            gestures = [e for e in ws.events if e['type']=='assistant.perform']
            assert len(gestures)==int(case in ('during_kiss','final'))
            if gestures:
                f = next(e for e in ws.events if e['type']=='transcription.completed')
                assert f['turn']==gestures[0]['turn'] and f['seq']<gestures[0]['seq']
        finally:
            await qa.finish(ws,task)
    asyncio.run(check())

def test_english_review():
    for wrong in ('Could you smidle for me, please?', 'Could you smiddle for me please?'):
        assert perform.local_route(wrong) == 'block'
        assert perform.needs_review(wrong)
    for line in ('Do not smile', 'Could you smile for me?', 'He said smiddle'):
        assert not perform.needs_review(line)
