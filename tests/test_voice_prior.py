from backend import language_turn as lt
from backend.short_turn import select


def test_isolated_switch_does_not_poison_next_decode():
    p = lt.VoicePrior()
    assert p.hint('fr-FR', 'fr') == 'fr'
    assert select('fr', 'en', .96, 2.7) == 'en'
    p.confirm('fr', 'en', 'en')
    hint = p.hint('fr-FR', 'en')
    assert select(hint, 'fr', .62, .82) == 'fr'
    assert select(hint, 'id', .63, .66) == 'fr'
    assert select(hint, 'en', .97, 1.7) == 'en'
    p.confirm('en', 'en', 'en')
    assert p.hint('fr-FR', 'en') == 'en'
    assert select('en', 'fr', .99, 2.1) == 'fr'
    assert lt.VoicePrior().hint('en-US', 'en') == 'en'
    assert lt.VoicePrior().hint('fr-FR', 'es') == 'es'


def test_spoken_ack_requires_matching_lexical_and_decoder_evidence():
    for word in ('Oui!', 'Non.', 'Merci', 'Coucou'):
        assert lt.spoken_context(word, 'fr', 'en') == 'fr'
        assert lt.spoken_context(word, 'en', 'en') == 'en'
    for word in ('OK', 'Hmm', 'No.', '"Oui"', 'Il a dit oui'):
        assert lt.spoken_context(word, 'fr', 'en') == 'en'
    assert lt.spoken_context('Thanks!', 'en', 'fr') == 'en'
    assert lt.spoken_context('Merci!', 'fr', 'es') == 'es'


def test_spoken_switch_on_one_socket(monkeypatch, tmp_path):
    import asyncio
    import test_anticipate as qa
    from backend import dialogue, portable

    qa.wire(monkeypatch, tmp_path, [], [])
    for flag in ('GNM_LANGUAGE_TURN', 'GNM_PERFORM', 'GNM_GUARDED_DRAFT', 'GNM_LOCAL_TURN'):
        monkeypatch.setenv(flag, '1')
    monkeypatch.setenv('GNM_ANTICIPATE', '0')
    inputs = iter([('How are you today?', 'en'), ('Oui.', 'fr'),
                   ('How are you today?', 'en'), ('What is your name?', 'en'),
                   ('OK.', 'en')])
    hints = []

    async def recognize(*args):
        hints.append(portable.asr_hint.get())
        text, language = next(inputs)
        portable.asr_info.set(dict(asr_language=language))
        return text

    monkeypatch.setattr(dialogue, 'transcribe', recognize)

    async def scenario():
        ws = qa.Socket()
        ws.input = asyncio.Queue()
        ws.command('client.ready', stream=True)
        task = asyncio.create_task(dialogue.conversation(ws))
        cfg = dict(qa.CFG, locale='fr-FR', reply_language='auto')
        try:
            for i, expected in enumerate(['en', 'fr', 'en', 'en', 'en']):
                ws.command('user.speech.started', **cfg)
                ws.command('user.speech.ended', text='audio/wav', **cfg)
                ws.input.put_nowait(dict(type='websocket.receive', bytes=bytes(500)))
                def replies():
                    return [e['reply'] for e in ws.events if e['type'] == 'conversation.language']
                await qa.wait(lambda: len(replies()) > i)
                assert replies()[i] == expected
            assert hints == ['fr', 'fr', 'fr', 'fr', 'en']
        finally:
            await qa.finish(ws, task)

    asyncio.run(scenario())
