"""One speculative ticket per spoken run. Audio never waits on these tasks."""

import asyncio
import math
import re

from .classifier import Decision, rules
from .reactions import FACES, tokens
from .voice import STYLE

STYLE_FOR = {
    "compassion": "concerned",
    "relieved": "attentive",
    "thoughtful": "thoughtful",
}
FACE_FOR = {"neutral": "attentive", "angry": "concerned", "sad": "compassion"}
SPEAKER_FACES = {**FACES, "confident": "thoughtful"}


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
                        attitude=SPEAKER_FACES[d.tone],
                        intensity=d.intensity,
                    )
                )
            left = right
        return [accents[0], accents[-1]] if len(accents) > 2 else accents
    except (TypeError, ValueError, KeyError, AttributeError):
        return []


class Ticket:
    def __init__(self, engine, language, text, context, meta):
        self.text = re.sub(r"(?:https?://|www\.)\S+", "", text, flags=re.I).strip()
        self.parts = [
            (x, rules("speaker", language, x, context))
            for x in re.split(
                r"(?<=[.!?;…])\s+|(?<=,)\s+(?=(?:mais|et|but|но)\b)",
                self.text,
                flags=re.I,
            )
            if tokens(x)
        ]
        base = next((d for _, d in self.parts if not d.uncertain), Decision())
        self.base = (
            (
                FACE_FOR.get(meta.emotion, meta.emotion),
                min(0.7, max(0.0, meta.intensity)),
            )
            if base.uncertain
            else (SPEAKER_FACES[base.tone], base.intensity)
        )
        self.sent = None
        self.task = asyncio.create_task(self.infer(engine, language, context[-150:]))

    async def infer(self, engine, language, context):
        try:
            if self.text:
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
        face = SPEAKER_FACES[d.tone]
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
