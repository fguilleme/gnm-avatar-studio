"""Socket-local hypothesis tracking. No speculative text enters history."""

import asyncio
import math
import re
import time
import unicodedata
from difflib import SequenceMatcher

from .classifier import Decision, ReactionClassifier, rules
from .horizon import REPORT, TOPIC, SHIFT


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
        # Match boundaries on folded text but send accents to the tokenizer.
        text = unicodedata.normalize("NFC", text)
        text = re.sub(
            r"(?:…|\.{2,})?\s*\b(?:euh|heu|uh|um)\b[,… .]*", " ", text, flags=re.I
        ).strip()
        flat = fold(text).replace("’", "'")
        boundary = rf"(?<=[.!?;])\s+|\s+(?=(?:{TOPIC}|{SHIFT}|enfin(?!\s+non)|cette fois|et la)\b)|(?<=…)\s+(?=(?:le |la |les |mon |ma |je |j'|il |elle |on |nous |et |the |he |she ))"
        cuts = [0] + [m.end() for m in re.finditer(boundary, flat)]
        # An announcement and its complement often have no ASR punctuation.
        for m in re.finditer(rf"\b{REPORT}[ ,:.…]+(?=qu[' ]|that |что )", flat):
            if not re.search(r'\b(?:si|if|would|если)\b|[«“"]', flat[: m.start()]):
                cuts.append(m.end())
        cuts = sorted(set(cuts + [len(text)]))
        clauses = [
            text[i:j].strip() for i, j in zip(cuts, cuts[1:]) if tokens(text[i:j])
        ]
        # A pause inside an unfinished negation is not a boundary.
        if (
            len(clauses) > 1
            and re.search(r"\bne\b|\bn['’]", clauses[-2], re.I)
            and re.match(r"^(?:pas|plus|jamais)\b", clauses[-1], re.I)
        ):
            clauses[-2:] = [" ".join(clauses[-2:])]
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
        # Discard earlier subjects even when their prefix later slides out.
        topic = next(
            (
                i
                for i in reversed(range(len(clauses)))
                if re.match(TOPIC + r"\b", fold(clauses[i]))
            ),
            None,
        )
        if topic is not None:
            self.tail = ""
            clauses = clauses[topic:]
        if len(clauses) > 1:
            self.tail = " ".join(clauses[:-1])[-150:]
        elif topic is None and overlap.b == 0 and overlap.size >= 2 and overlap.a:
            self.tail = " ".join(old[: overlap.a])[-150:]
        elif topic is None and old and not overlap.size:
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
        self.horizon = getattr(engine, "horizon", False)
        self.end = -1
        self.started = 0
        self.final = False
        self.candidate = None
        self.stable = "attentive"
        self.amended = False

    def fresh(self, revision, phase):
        return (
            not self.closed
            and revision == self.window.revision
            and phase == ("thinking" if self.final else "listening")
            and time.monotonic() - self.started <= 0.85
        )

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
        if end <= self.end and not final:
            return
        self.end = end
        prev = self.window.current
        update = self.window.update(text)
        repeated = False
        # A fresh decode may preserve the entire clause, adding only a
        # dangling additive conjunction. Confirm the preserved words, not
        # the unfinished continuation. Never do this across a reversal.
        if (
            update
            and not final
            and self.horizon
            and self.candidate
            and self.candidate[0] == prev
        ):
            words = self.window.previous
            for tail in (
                ["et"],
                ["et", "j"],
                ["et", "j", "ai"],
                ["et", "j", "ai", "tout"],
                ["and"],
                ["and", "i"],
                ["и"],
            ):
                if words[-len(prev) - len(tail) :] == prev + tail:
                    repeated = True
                    break
        if not update:
            # Same words, independently decoded on a later PCM window: promote
            # once, without submitting another native job or replaying a gesture.
            if (
                not self.horizon
                or not self.candidate
                or self.candidate[0] != prev
                or tokens(text)[-len(prev) :] != prev
            ):
                return
            self.window.revision += 1
            update = (" ".join(prev), self.window.tail)
            repeated = True
        current = self.window.current
        # Two separate clauses may both start with e.g. “Je suis”. If the
        # entire earlier clause is still present before the new one, this
        # is neither a repair nor corroboration of that earlier hypothesis.
        appended = (
            not repeated
            and bool(prev)
            and self.window.previous[-len(prev) - len(current) :] == prev + current
        )
        overlap = SequenceMatcher(
            None, prev, current, autojunk=False
        ).find_longest_match()
        correction = (
            not repeated
            and not appended
            and bool(prev)
            and overlap.size >= min(2, len(prev))
            and (
                not (
                    current[: len(prev)] == prev
                    or (overlap.b == 0 and overlap.size + overlap.a == len(prev))
                )
                or bool(set(current[len(prev) :]) & {"pas", "not", "non", "не"})
            )
        )
        if not repeated and self.candidate and (appended or prev != self.candidate[0]):
            self.candidate = None
        if self.pending:
            self.dropped += 1
        self.started = time.monotonic()
        self.final = final
        self.pending = (
            *update,
            self.window.revision,
            end,
            self.started,
            final,
            repeated,
            correction,
        )
        if self.task is None or self.task.done():
            self.task = asyncio.create_task(self.drain())
        return True

    async def drain(self):
        while self.pending and not self.closed:
            current, context, rev, end, t0, final, repeated, correction = self.pending
            self.pending = None
            prior_candidate = self.candidate
            if repeated and prior_candidate:
                d = prior_candidate[1].model_copy(
                    update={"queue_ms": 0.0, "pair_ms": 0.0, "context_ms": 0.0}
                )
            else:
                try:
                    async with asyncio.timeout(0.78):
                        d = await self.engine.classify(
                            "listener", self.language, current, context
                        )
                    if not isinstance(d, Decision):
                        raise ValueError()
                except Exception:
                    d = (
                        Decision(
                            engine="Horizon unavailable", reason="sentiment unavailable"
                        )
                        if self.horizon
                        else rules("listener", self.language, current, context)
                    )
            ms = round(1000 * (time.monotonic() - t0))
            if self.closed or rev != self.window.revision or ms > 850:
                self.dropped += 1
                continue
            face = "attentive" if d.uncertain or d.confidence < 0.3 else FACES[d.tone]
            reason = d.reason
            strong = True
            if self.horizon:
                key = self.window.current
                consistent = False
                if prior_candidate:
                    old, prior_d = prior_candidate
                    common = SequenceMatcher(
                        None, old, key, autojunk=False
                    ).find_longest_match()
                    consistent = (
                        prior_d.tone == d.tone
                        and common.size >= min(2, len(old))
                        and common.size >= len(old) * 0.55
                    )
                strong = (
                    final
                    or face == "attentive"
                    or repeated
                    or consistent
                    or (face == self.stable and face == self.last)
                )
                self.candidate = None if strong or face == "attentive" else (key, d)
                if correction or d.function == "correction":
                    self.amended = True
                    self.stable = "attentive"
                elif not repeated and not consistent:
                    self.amended = False
                if not strong:
                    reason = "tentative " + reason
                    if face in ("happy", "relieved", "amused"):
                        # One optimistic decoding can be a homophone. Preserve
                        # the upper-face signal, but wait before smiling.
                        face = (
                            self.last
                            if self.last in ("concerned", "compassion")
                            else "attentive"
                        )
                elif repeated:
                    reason = "confirmed " + reason
                if d.reason == "incomplete" and self.last in (
                    "concerned",
                    "compassion",
                ):
                    # No smile and no second gesture during a linking clause.
                    face = self.last
                    strong = False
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
                not self.horizon
                and not final
                and d.uncertain
                and d.function != "correction"
                and (len(tokens(current)) <= 2 or d.function == "hesitation")
                and self.last != "attentive"
                and not re.search(r"\b(non|pas|not|never|нет|не)\b", current, re.I)
            ):
                continue
            gesture = "none"
            previous_face = self.stable if self.horizon else self.last
            if not final and d.function != "correction" and strong and not self.amended:
                if face == "concerned" and d.intensity >= 0.7 and not self.shock:
                    gesture = "recoil"
                    self.shock = True
                elif face != previous_face:
                    gesture = {"concerned": "head_tilt", "relieved": "slow_blink"}.get(
                        face, "none"
                    )
            level = min(
                0.8,
                d.intensity * (1 if face == self.last or d.confidence >= 0.8 else 0.68),
            )
            if self.horizon:
                level = d.intensity if strong else min(0.19, d.intensity)
                if strong:
                    self.stable = face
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
                    **(
                        dict(
                            reason=reason,
                            nuance=d.nuance if strong and face != "attentive" else "",
                            labels=d.labels,
                            queue_ms=round(d.queue_ms, 2),
                            pair_ms=round(d.pair_ms, 2),
                            context_ms=round(d.context_ms, 2),
                            correction=self.amended,
                        )
                        if self.horizon
                        else {}
                    ),
                )
            except Exception:
                self.close()
                return
