import asyncio

from backend.classifier import Decision
from backend.dialogue import Performance
from backend.reactions import tokens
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


def test_hesitation_then_laughter_stays_on_the_second_clause():
    async def go():
        for lang, doubt, laugh in [
            ("fr", "J’hésite à te le dire.", "Mais ça me fait rire !"),
            ("en", "I'm unsure.", "But that makes me laugh!"),
            ("ru", "Я сомневаюсь.", "Но мне смешно!"),
        ]:
            text = doubt + " " + laugh
            t = Ticket(Engine(), lang, text, "", Performance())
            assert t.style() == "thoughtful"
            words = [
                dict(text=word, start=i * 0.25, end=i * 0.25 + 0.2)
                for i, word in enumerate(tokens(text))
            ]
            clip = dict(utterance_id="a", duration=len(words) * 0.25, words=words)
            plan = t.plan(1, 0, clip)
            assert plan["attitude"] == "hesitant"
            assert [(a["attitude"], a["start"]) for a in plan["accents"]] == [
                ("hesitant", 0),
                ("amused", words[len(tokens(doubt))]["start"]),
            ]

    asyncio.run(go())


def test_uncertain_or_forced_laughter_is_not_amusement():
    from backend.speaker import reading

    for text in [
        "Mais ça me fait rire ?",
        "Mais ça ne me fait pas rire.",
        "« Mais ça me fait rire ! »",
        "Ça me fait rire jaune.",
        "Mais ça me fait rire jaune.",
        "Mais j’aurais ri aussi !",
    ]:
        assert reading("fr", text, "").tone != "humor", text


def test_scare_and_relief_follow_the_spoken_words():
    async def go():
        for lang, fear, relief in [
            ("fr", "J’ai eu peur pour toi.", "Ouf, tu n’as rien."),
            ("fr", "J’ai vraiment eu peur pour vous !", "Ouf, vous n’avez rien !"),
            ("en", "I was worried about you.", "Phew, you're safe now."),
            ("ru", "Я переживала за тебя.", "Какое облегчение!"),
        ]:
            t = Ticket(Engine(), lang, fear + " " + relief, "", Performance())
            assert t.style() == "concerned", fear
            words = [
                dict(text=word, start=i * 0.3, end=i * 0.3 + 0.25)
                for i, word in enumerate(tokens(fear + " " + relief))
            ]
            clip = dict(utterance_id="a", duration=len(words) * 0.3, words=words)
            plan = t.plan(1, 0, clip)
            assert plan["attitude"] == "concerned"
            assert [(a["attitude"], a["start"]) for a in plan["accents"]] == [
                ("concerned", 0),
                ("relieved", words[len(tokens(fear))]["start"]),
            ]
            assert not t.plan(1, 0, {**clip, "words": words[:-1]})["accents"]

    asyncio.run(go())


def test_relief_does_not_override_questions_quotes_or_other_negations():
    from backend.speaker import reading

    for text in [
        "Ouf, tu n’as rien à manger.",
        "Ouf, tu n’as rien ?",
        "Ouf, tu n’as rien…",
        "« Ouf, tu n’as rien. »",
        "Tu n’as rien.",
        "Ouf, tu n’as pas réussi.",
        "Je n’ai pas eu peur pour toi.",
        "J’ai eu peur pour toi ?",
    ]:
        assert reading("fr", text, "").tone not in ("concern", "relief"), text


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


def test_first_clause_does_not_borrow_the_resolution():
    async def go():
        t = Ticket(
            Engine(),
            "fr",
            "Un instant. Ouf ! Bravo ! On continue ?",
            "",
            Performance(emotion="happy"),
        )
        assert t.style() == "neutral"
        await t.task
        words = [
            dict(text=word, start=i * 0.5, end=i * 0.5 + 0.4)
            for i, word in enumerate("Un instant Ouf Bravo On continue".split())
        ]
        plan = t.plan(1, 0, dict(utterance_id="a", duration=3, words=words))
        assert plan["attitude"] == "attentive"
        assert [(a["start"], a["attitude"]) for a in plan["accents"]] == [
            (1, "relieved"),
            (1.5, "happy"),
            (2, "curious"),
        ]
        assert not t.plan(1, 0, dict(utterance_id="a", duration=3, words=words[1:]))[
            "accents"
        ]

    asyncio.run(go())


def test_spoken_delivery_and_guarded_detail():
    async def go():
        for text, face, style in [
            ("Je suis fière de toi !", "proud", "happy"),
            ("Je tiens à toi.", "tender", "attentive"),
            ("Je suis un peu déçue.", "disappointed", "sad"),
            ("Je ne suis pas fière de toi.", "attentive", "neutral"),
            ("Je tiens à te prévenir.", "attentive", "neutral"),
            ("Merci beaucoup !", "restrained", "happy"),
            ("Je suis impressionnée !", "admiring", "happy"),
            ("Quelle surprise !", "surprised", "surprised"),
            ("J'hésite encore.", "hesitant", "thoughtful"),
            ("Ça me fait rire !", "amused", "amused"),
            ("Je suis triste.", "sad", "sad"),
            ("Je ne suis pas impressionnée.", "attentive", "neutral"),
            ("Si ça me fait rire.", "attentive", "neutral"),
        ]:
            t = Ticket(Engine(), "fr", text, "", Performance())
            assert t.style() == style, text
            assert t.plan(1, 0, dict(utterance_id="a"))["attitude"] == face

    asyncio.run(go())
