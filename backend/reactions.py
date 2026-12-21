"""Socket-local hypothesis tracking. No speculative text enters history."""

import asyncio
import math
import re
import time
import unicodedata
from difflib import SequenceMatcher

from .classifier import Decision, ReactionClassifier, rules


def fold(text):
    return "".join(
        c
        for c in unicodedata.normalize("NFD", text.casefold())
        if not unicodedata.combining(c)
    )


def tokens(text):
    return re.findall(r"[^\W_]+", fold(text))


class Window:
    def __init__(self):
        self.previous = []
        self.current = []
        self.revision = 0
        self.tail = ""

    def update(self, text):
        text = " ".join(text.split())[-450:]
        words = tokens(text)
        if not words or words == self.previous:
            return
        matches = SequenceMatcher(
            None, self.previous, words, autojunk=False
        ).get_matching_blocks()
        overlap = max(matches, key=lambda b: b.size)
        old = self.previous
        self.previous = words
        if old and len(words) <= len(old) and words == old[-len(words) :]:
            return
        # Keep the new hypothesis verbatim. Context is only a short preceding clause,
        # or the discarded prefix of the last aligned window, never appended ASR.
        clauses = [
            x.strip()
            for x in re.split(
                r"(?<=[.!?…;])\s+|\s+(?=(?:mais|en fait|heureusement|enfin non|but|actually|luckily|но|на самом деле|к счастью)\b)",
                text,
                flags=re.I,
            )
            if tokens(x)
        ]
        if not clauses:
            return
        # Reattach a trailing intensifier before selecting the last independent clause.
        if len(clauses) > 1 and set(tokens(clauses[-1])) <= {
            "absolument",
            "vraiment",
            "tout",
            "tous",
            "toutes",
            "really",
            "everything",
            "совсем",
            "все",
        }:
            clauses[-2:] = [" ".join(clauses[-2:])]
        # A conjunction inside one ASR sentence can introduce an independent fact.
        pieces = re.split(
            r"\s+(?=(?:et|and|и)\s+(?:j[’\x27]|je\b|on\b|i\b|we\b|я\b))",
            clauses[-1],
            flags=re.I,
        )
        if len(pieces) > 1:
            clauses[-1:] = pieces
        recent = clauses[-1][-220:]
        if len(clauses) > 1:
            self.tail = " ".join(clauses[:-1])[-150:]
        elif overlap.b == 0 and overlap.size >= 2 and overlap.a:
            self.tail = " ".join(old[: overlap.a])[-150:]
        elif old and not overlap.size:
            self.tail = " ".join(old)[-150:]
        key = tokens(recent)
        if self.current == key:
            return
        self.current = key
        self.revision += 1
        return recent, self.tail


FACES = {
    "neutral": "attentive",
    "question": "curious",
    "relief": "relieved",
    "concern": "concerned",
    "positive": "happy",
    "empathy": "compassion",
    "humor": "amused",
    "surprise": "surprised",
    "confident": "attentive",
}


class Listener:
    def __init__(self, engine: ReactionClassifier, send, language):
        self.engine, self.send, self.language = engine, send, language
        self.window = Window()
        self.pending = self.task = None
        self.closed = False
        self.last = "attentive"
        self.tentative = None
        self.dropped = 0
        self.shock = False

    def close(self):
        self.closed = True
        self.pending = None
        if self.task and not self.task.done():
            self.task.cancel()

    def offer(self, text, end, final=False):
        if (
            self.closed
            or not isinstance(end, (float, int))
            or not math.isfinite(end)
            or not 0 <= end <= 62
        ):
            return
        update = self.window.update(text)
        if not update:
            return
        if self.pending:
            self.dropped += 1
        self.pending = (*update, self.window.revision, end, time.monotonic(), final)
        if self.task is None or self.task.done():
            self.task = asyncio.create_task(self.drain())
        return True

    async def drain(self):
        while self.pending and not self.closed:
            current, context, rev, end, t0, final = self.pending
            self.pending = None
            try:
                async with asyncio.timeout(0.78):
                    d = await self.engine.classify(
                        "listener", self.language, current, context
                    )
                if not isinstance(d, Decision):
                    raise ValueError()
            except Exception:
                d = rules("listener", self.language, current, context)
            ms = round(1000 * (time.monotonic() - t0))
            if self.closed or rev != self.window.revision or ms > 850:
                self.dropped += 1
                continue
            face = "attentive" if d.uncertain or d.confidence < 0.3 else FACES[d.tone]
            # A single weak embedding match must not turn a loss into a smile.
            # Explicit new evidence can reverse the expression immediately.
            prior, self.tentative = self.tentative, None
            if (
                not final
                and face in ("happy", "relieved", "amused")
                and face != self.last
                and self.last in ("concerned", "relieved", "compassion")
                and d.engine == "MiniLM"
                and rules("listener", self.language, current, context).uncertain
            ):
                self.tentative = face
                if prior != face:
                    continue
            # Do not let a dangling restart overwrite an already established clause.
            if (
                not final
                and d.uncertain
                and d.function != "correction"
                and (len(tokens(current)) <= 2 or d.function == "hesitation")
                and self.last != "attentive"
                and not re.search(r"\b(non|pas|not|never|нет|не)\b", current, re.I)
            ):
                continue
            gesture = "none"
            if not final and d.function != "correction":
                if face == "concerned" and d.intensity >= 0.7 and not self.shock:
                    gesture = "recoil"
                    self.shock = True
                elif face != self.last:
                    gesture = {"concerned": "head_tilt", "relieved": "slow_blink"}.get(
                        face, "none"
                    )
            level = min(
                0.8,
                d.intensity * (1 if face == self.last or d.confidence >= 0.8 else 0.68),
            )
            self.last = face
            try:
                await self.send(
                    "listener.reaction",
                    revision=rev,
                    audio_end=end,
                    phase="thinking" if final else "listening",
                    attitude=face,
                    gesture=gesture,
                    intensity=round(level, 3),
                    attack_ms=190,
                    hold_ms=800,
                    release_ms=560,
                    ttl_ms=900,
                    engine=d.engine,
                    latency_ms=ms,
                    dropped=self.dropped,
                )
            except Exception:
                self.close()
                return
