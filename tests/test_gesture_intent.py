import asyncio
from backend import perform


def test_eyes_are_not_head_and_quoted_or_negative_is_not_an_order():
    assert perform.intent("Lève les yeux vers le ciel !")=="look_up"
    assert perform.intent("Lève la tête")=="head_up"
    for t in ("Ne lève pas les yeux", "Il dit : lève les yeux", "« Lève les yeux »", "Fais l’amour", "Regardons avec les yeux", "Unclean la tête à gauche"):
        assert perform.intent(t) is None


def test_ambiguous_audio_requires_evidence():
    assert perform.reconcile("Fais l'amour", "Fais l'amour") is None
    assert perform.reconcile("Fais l'amour", "Fais la moue") is None
    assert perform.reconcile("France les sourcils", "Fronce les sourcils")=="Fronce les sourcils"
    assert perform.reconcile("Pinche la tête à gauche", "Penche la tête à droite") is None
    assert perform.reconcile("Prends une pause passive", "Prends une pause pensive")=="Prends une pose pensive"
    assert perform.reconcile("Regardons avec les yeux", "Regardons avec les yeux") is None

def test_gpu_review_is_optional_and_bounded(monkeypatch):
    from backend import portable
    async def verify(blob):
        assert blob == b'pcm'
        return 'Penche la tête à droite.'
    monkeypatch.setattr(portable, 'gesture_review', verify)
    assert asyncio.run(perform.review_audio(b'pcm','Punch la tête à droite.')) == 'Penche la tête à droite'
    assert asyncio.run(perform.review_audio(b'other',"Fais l’amour")) is None
    assert asyncio.run(perform.review_audio(b'other','Ne penche pas la tête à droite')) is None
    assert asyncio.run(perform.review_audio(bytes(200000),'Punch la tête à droite.')) is None

def test_ambiguous_clauses_do_not_invoke_tool():
    for t in ("Fais l’amour !", "France les sourcils", "Regardons avec les yeux", "Ne fronce pas les sourcils", "Do not look up"):
        assert asyncio.run(perform.decide(None,t)) is None
    assert perform.reconcile("Regardons avec les yeux", "Baisse les yeux") is None
    assert perform.reconcile("Regardons avec les yeux", "Regarde en haut avec les yeux.") == "Regarde en haut avec les yeux"

def test_spoken_punctuation_only_inside_complete_requests():
    assert perform.spoken_order('« Peux-tu froncer les sourcils ? »') == 'Peux-tu froncer les sourcils'
    for t in ('« Ne fronce pas les sourcils ! »', 'Il dit « Fronce les sourcils »', '« Fais l’amour »'):
        assert perform.spoken_order(t) == t
    assert perform.reconcile('And clean la tête vers la gauche.', 'Incline la tête vers la gauche.') == 'Incline la tête vers la gauche'
    assert perform.reconcile('And clean la tête vers la gauche.', 'Tourne la tête vers la gauche.') is None
