"""One speculative ticket per spoken run. Audio never waits on these tasks."""

import asyncio
import math
import re

from .classifier import Decision, clean, protected, rules
from .reactions import FACES, tokens
from .voice import STYLE

STYLE_FOR = {
    "proud": "happy",
    "tender": "attentive",
    "disappointed": "sad",
    "admiring": "happy",
    "restrained": "happy",
    "hesitant": "thoughtful",
    "compassion": "concerned",
    "relieved": "attentive",
    "thoughtful": "thoughtful",
}
FACE_FOR = {"neutral": "attentive", "angry": "concerned", "sad": "compassion"}
SPEAKER_FACES = {**FACES, "confident": "thoughtful"}


# A refinement stays inside the chosen tone: a raw positive label cannot
# turn empathy into a smile. Only the catalogue name crosses the socket.
def speaker_face(d):
    primary = d.labels[0] if d.labels else ""
    if d.tone == "positive":
        if primary == "pride":
            return "proud"
        if primary == "love":
            return "tender"
        if "admiration" in d.labels:
            return "admiring"
        if "gratitude" in d.labels:
            return "restrained"
        if "amusement" in d.labels:
            return "amused"
    if d.tone == "empathy" and primary == "disappointment":
        return "disappointed"
    if d.tone == "empathy" and "sadness" in d.labels:
        return "sad"
    if d.tone == "confident" and "uncertainty" in d.labels:
        return "hesitant"
    return SPEAKER_FACES[d.tone]


# First-person delivery, not a diagnosis of the other person's feelings.
_OPENINGS = (
    (
        r"j'ai (?:vraiment |tellement )?eu peur pour (?:toi|vous)|"
        r"i was (?:really )?(?:worried about|scared for) you|"
        r"я переживал[а]? за (?:тебя|вас)",
        "concern",
        "fear",
        0.52,
    ),
    (
        r"je suis (?:vraiment |tellement )?fiere? de toi|i(?:'m| am) proud of you|я горжусь тобои",
        "positive",
        "pride",
        0.62,
    ),
    (r"je tiens a toi|i care about you|ты мне дорога?", "positive", "love", 0.51),
    (
        r"je suis (?:un peu )?decue?|i(?:'m| am) disappointed|я разочарована",
        "empathy",
        "disappointment",
        0.49,
    ),
    (
        r"merci (?:beaucoup|infiniment)|thank you so much|большое спасибо",
        "positive",
        "gratitude",
        0.53,
    ),
    (
        r"je suis impressionnee?|i'm impressed|я восхищена",
        "positive",
        "admiration",
        0.68,
    ),
    (r"quelle surprise|what a surprise|вот это сюрприз", "surprise", "surprise", 0.59),
    (r"j'hesite|i'm unsure|я сомневаюсь", "confident", "uncertainty", 0.49),
    (
        r"(?:mais )?ca me fait rire(?!\s+jaune\b)|"
        r"(?:but )?that makes me laugh|(?:но )?мне смешно",
        "humor",
        "amusement",
        0.61,
    ),
    (r"je suis triste|i'm sad|мне грустно", "empathy", "sadness", 0.46),
)


def reading(language, text, context):
    x = clean(text.strip())
    # Here the negation denies harm. Require the complete reassurance:
    # “tu n'as rien à manger” and questions must still go through the guard.
    if language == "fr" and re.fullmatch(
        r"ouf,?\s+(?:tu n'as|vous n'avez) rien(?: de grave)?\s*[.!]?", x
    ):
        return Decision(tone="relief", intensity=0.54, confidence=0.82, uncertain=False)
    if not protected(x) and not re.search(r"[?…]|\b(?:maybe|peut-etre|может)\b", x):
        for pattern, tone, label, strength in _OPENINGS:
            if re.match(rf"^(?:{pattern})\b", x):
                return Decision(
                    tone=tone,
                    labels=(label,),
                    intensity=strength,
                    confidence=0.82,
                    uncertain=False,
                )
    return rules("speaker", language, text, context)


def aligned(parts, clip):
    """Require exact folded lexical correspondence, allowing different word splits."""
    words = clip.get("words")
    if not words or len(parts) < 2:
        return []
    try:
        duration = clip["duration"]
        if not math.isfinite(duration) or not 0 < duration <= 46:
            return []
        spans = {}
        left = 0
        flat = ""
        last = 0
        for w in words:
            a, b = w["start"], w["end"]
            if not last <= a < b <= duration:
                return []
            last = b
            key = "".join(tokens(w["text"]))
            if not key:
                continue
            spans[len(flat)] = (a, b)
            flat += key
        if flat != "".join("".join(tokens(p)) for p, _ in parts):
            return []
        accents = []
        for p, d in parts:
            right = left + len("".join(tokens(p)))
            if left not in spans or (right < len(flat) and right not in spans):
                return []
            if not d.uncertain:
                accents.append(
                    dict(
                        start=spans[left][0],
                        end=max(v[1] for i, v in spans.items() if left <= i < right),
                        attitude=speaker_face(d),
                        intensity=d.intensity,
                    )
                )
            left = right
        return accents[:5] + accents[-1:] if len(accents) > 6 else accents
    except (TypeError, ValueError, KeyError, AttributeError):
        return []


class Ticket:
    def __init__(self, engine, language, text, context, meta):
        self.text = re.sub(r"(?:https?://|www\.)\S+", "", text, flags=re.I).strip()
        self.parts = [
            (x, reading(language, x, context))
            for x in re.split(
                r"(?<=[.!?;…])\s+|(?<=,)\s+(?=(?:mais|et|but|но)\b)",
                self.text,
                flags=re.I,
            )
            if tokens(x)
        ]
        # Neither the overall mood nor a later resolution belongs on the opening words.
        base = self.parts[0][1] if self.parts else Decision()
        self.base = (
            (
                FACE_FOR.get(meta.emotion, meta.emotion),
                min(0.7, max(0.0, meta.intensity)),
            )
            if base.uncertain
            else (speaker_face(base), base.intensity)
        )
        if len(self.parts) > 1 and base.uncertain:
            self.base = ("attentive", 0.18)
        self.sent = None
        self.task = asyncio.create_task(self.infer(engine, language, context[-150:]))

    async def infer(self, engine, language, context):
        try:
            if self.text and len(self.parts) == 1:
                async with asyncio.timeout(0.55):
                    d = await engine.classify(
                        "speaker", language, self.text[:220], context
                    )
                if isinstance(d, Decision) and not d.uncertain and d.confidence >= 0.4:
                    return d
        except Exception:
            pass
        return None

    def cancel(self):
        if not self.task.done():
            self.task.cancel()

    def pick(self):
        d = (
            self.task.result()
            if self.task.done() and not self.task.cancelled()
            else None
        )
        if not d:
            return self.base
        face = speaker_face(d)
        if self.base[0] != "attentive" and face != self.base[0]:
            return self.base
        if self.sent not in (None, "neutral", "attentive", STYLE_FOR.get(face, face)):
            return self.base
        return face, min(0.72, d.intensity)

    def style(self):
        if self.sent is None:
            face = self.pick()[0]
            key = STYLE_FOR.get(face, face)
            self.sent = key if key in STYLE and face != "attentive" else "neutral"
        return self.sent

    def plan(self, turn, segment, clip):
        face, level = self.pick()
        self.cancel()
        return dict(
            turn=turn,
            segment=segment,
            utterance_id=clip["utterance_id"],
            attitude=face,
            intensity=level,
            accents=aligned(self.parts, clip),
        )
