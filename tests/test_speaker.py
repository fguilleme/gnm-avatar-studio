import asyncio

from backend.classifier import Decision
from backend.dialogue import Performance
from backend.speaker import Ticket


class Engine:
    async def classify(self, role, lang, current, context):
        assert role == "speaker" and "http" not in current
        return Decision(
            tone="empathy", uncertain=False, confidence=0.82, intensity=0.45
        )


def test_aligned_intentions_and_identity():
    async def go():
        text = "Ouf, c’est fini. On vérifie ?"
        t = Ticket(Engine(), "fr", text, "", Performance())
        assert t.style() == "attentive"
        await asyncio.sleep(0.01)
        words = [
            dict(text=v, start=i * 0.32, end=i * 0.32 + 0.25)
            for i, v in enumerate(["Ouf", "c", "est", "fini", "On", "vérifie"])
        ]
        clip = dict(utterance_id="abc", duration=2, words=words)
        p = t.plan(4, 3, clip)
        assert p["turn"] == 4 and p["segment"] == 3 and p["utterance_id"] == "abc"
        assert [x["attitude"] for x in p["accents"]] == ["relieved", "curious"]
        assert p["accents"][1]["start"] == words[4]["start"]
        assert t.plan(4, 3, {**clip, "words": words[:-1]})["accents"] == []

    asyncio.run(go())


def test_no_wait_and_late_does_not_change_style():
    async def go():
        t = Ticket(Engine(), "fr", "Je te lis.", "", Performance())
        assert t.style() == "neutral"
        await asyncio.sleep(0.01)
        assert t.style() == "neutral"
        assert (
            t.plan(2, 1, dict(utterance_id="x", duration=2))["attitude"] == "compassion"
        )
        t = Ticket(Engine(), "ru", "Попробуем?", "", Performance())
        assert t.style() == "curious"
        t.cancel()

    asyncio.run(go())
