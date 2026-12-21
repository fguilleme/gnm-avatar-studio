"""A process-wide pair of offline classifiers. Conversation state lives in Listener."""

import asyncio
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from .classifier import Decision, clean, rules
from .horizon_model import Model


def setting(key, default, low, high):
    try:
        value = float(os.getenv("GNM_HORIZON_" + key, ""))
        if low <= value <= high:
            return value
    except ValueError:
        pass
    return default


TOPIC = r"(?:au fait|a propos|a part ca|sinon|rien a voir|autre (?:chose|sujet)|en passant|je change de sujet|soit dit en passant|by the way|on another note|кстати|между прочим)"
SHIFT = r"(?:mais|en fait|heureusement|malheureusement|enfin non|finalement|en definitive|tout compte fait|pour finir|en fin de compte|en revanche|par contre|contre toute attente|en realite|but|actually|luckily|fortunately|however|но|на самом деле|к счастью)"
REPORT = r"(?:dire|dit|annonce|annoncer|confirme|confirmer|appris|expliquer|explique|said|told me|сказал[аи]?)"
DEPENDENT = r"^(?:(?:et|mais|enfin|alors|donc|depuis|finalement|and|but)\s+)*(?:qu[' ]|il\b|elle\b|ils\b|elles\b|c[' ]|ceci\b|cela\b|ca\b|je (?:l'|les? |en )|on (?:l'|les? )|it\b|she\b|he\b|он[аи]?\b)"
RESOLVED = r"\b(?:gueri\w*|retabli\w*|resolu\w*|repare\w*|sauve[es]*|retrouve\w*|recupere\w*|intact\w*|rassure\w*|arrange\w*|mieux|enfin|finalement|sorti[es]*|safe|recovered|better|finally|лучше|выздоровел\w*)\b"
DISTRESS = r"\b(?:malad\w*|perd\w*|echou\w*|peur|cass\w*|panne|disparu\w*|danger|grave\w*|rate\w*|accident|efface\w*|echec|lost|sick|failed|потерял\w*|болен)\b"


def caution(x):
    """Structural vetoes, not a second sentiment classifier."""
    if re.search(
        r'[«»“”"]|\b(?:traduire|signifie|mot|vocabulaire|comment dit|ignore|instructions?|si|serait|aurais|failli|presque|if|would|almost|если|перевести)\b',
        x,
    ):
        return "not asserted"
    if re.search(r"\b(?:enfin non|je me corrige|actually no|je voulais dire)\b", x):
        return "correction"
    if re.search(
        r"\b(?:oui|non|yes|no|да|нет)$|^(?:on|il|elle) (?:me )?l'a confirme$|^(?:il|elle|ils|elles) l'etai\w*$",
        x,
    ):
        return "ambiguous confirmation"
    if re.search(r"\b(?:ne|jamais|pas|not|never|не|нет)\b|\bn'|n't\b", x):
        if re.search(r"(?:\bne|\bn'|\bpas|\bnot|\bне)$", x) or not re.search(
            r"\b(?:pas|jamais|plus|rien|not|never|не)\b", x
        ):
            return "pending negation"
        if re.search(
            r"\b(?:triste|furieux|inquiet|fache|malade|angry|upset|sad|злюсь)\b", x
        ):
            return "negated emotion"
    if re.search(
        r"\b(?:j'ai|j'avais|j'aurais|je suis|je vais|nous avons|on a|il a|elle a|i have|i am|i was|he has|она была|я был)(?: tout| deja| enfin)?$",
        x,
    ) or re.search(
        r"\b(?:une?|des|la|le|ma|mon|ce|cette|a|an) (?:tres |vraiment |absolument )?(?:grand|beau|belle|petit|excellent|sacre|enorme|bon|mauvais|terrible|merveilleu|affreu|incroyable|magnifique|good|bad|great)\w*$",
        x,
    ):
        return "incomplete"
    if re.fullmatch(
        rf"(?:(?:et|la|puis|donc|alors|enfin|euh|heu|je|uh|um|ну|{SHIFT}|{TOPIC})\s*)+",
        x,
    ) or re.search(
        rf"\b(?:{REPORT}|que|qu'il|de|une?|le|la|les|est|et|mais|and|the|that|was|is|что)$",
        x,
    ):
        return "incomplete"
    return ""


def relation(x, context):
    if not context or re.match(TOPIC + r"\b", x):
        return False

    def subjects(t):
        return {
            w
            for w in re.findall(r"\w{5,}", t)
            if w
            not in {
                "avait",
                "cette",
                "quand",
                "apres",
                "alors",
                "encore",
                "depuis",
                "maintenant",
            }
        }

    return bool(
        re.match(DEPENDENT, x)
        or subjects(x) & subjects(context)
        or re.match(
            r"(?:enfin|finalement|ouf|cette fois|par chance|heureusement|finally|luckily|к счастью)\b",
            x,
        )
    )


class Lane:
    """Permit belongs to the native job, not to the coroutine waiting on it."""

    def __init__(self, name):
        self.worker = ThreadPoolExecutor(1, thread_name_prefix="horizon-" + name)
        self.slots = threading.BoundedSemaphore(3)
        self.model = None

    def load(self, name):
        try:
            self.model = Model(name)
        except Exception:
            self.model = None

    def submit(self, text):
        if self.model is None or not self.slots.acquire(False):
            return None
        model = self.model

        def run():
            start = time.perf_counter()
            try:
                return start, model(text)
            except Exception:
                return start, None

        job = self.worker.submit(run)
        job.add_done_callback(lambda _: self.slots.release())
        return asyncio.wrap_future(job)


def elapsed(start):
    return round(1000 * (time.perf_counter() - start), 3)


class Horizon:
    horizon = True

    def __init__(self):
        self.engine = "Horizon loading"
        self.confidence = setting("CONFIDENCE", 0.55, 0.34, 0.95)
        self.context = setting("CONTEXT", 0.70, 0.5, 1)
        self.timeout = setting("TIMEOUT_MS", 180, 60, 450) / 1000
        self.sentiment = Lane("sentiment")
        self.emotions = Lane("emotions")
        other = self.emotions.worker.submit(self.emotions.load, "emotions")

        def prepare():
            self.sentiment.load("sentiment")
            other.result()
            self.engine = (
                "Horizon unavailable"
                if not self.sentiment.model
                else "Horizon"
                if self.emotions.model
                else "Horizon sentiment"
            )

        self.ready = self.sentiment.worker.submit(prepare)

    def close(self):
        for lane in (self.sentiment, self.emotions):
            lane.worker.shutdown(wait=False, cancel_futures=True)

    async def classify(self, role, language, current, context):
        start = time.perf_counter()
        current = current.strip()[-220:]
        context = context.strip()[-150:]
        absent = Decision(engine="Horizon unavailable", reason="sentiment unavailable")
        if not self.ready.done() or not current:
            return absent
        sf = self.sentiment.submit(current)
        if sf is None:
            return absent
        ef = self.emotions.submit(current)
        jobs = [sf, ef] if ef else [sf]
        try:
            done, _ = await asyncio.wait(jobs, timeout=self.timeout)
        finally:
            for f in jobs:
                if not f.done():
                    f.cancel()
        if sf not in done or sf.result()[1] is None:
            return absent
        first, scores = sf.result()
        tags = ()
        engine = "Horizon sentiment"
        if (
            ef is not None
            and ef in done
            and ef.result()[1] is not None
            and self.emotions.model
        ):
            first = min(first, ef.result()[0])
            tags = self.emotions.model.active(ef.result()[1])
            engine = "Horizon"
        meta: dict = dict(
            engine=engine,
            labels=tags,
            queue_ms=round((first - start) * 1000, 3),
            pair_ms=elapsed(first),
        )
        base = rules(role, language, current, context)
        if role == "speaker" and not base.uncertain:
            return base.model_copy(update={**meta, "reason": "speaker intent"})
        x = re.sub(r"[,;:]+", " ", clean(current)).strip(" .?!…-")
        x = " ".join(x.split())
        prior = clean(context)
        topic = bool(re.match(TOPIC + r"\b", x))
        linked = relation(x, prior)
        veto = caution(x)
        if veto:
            return Decision(
                **meta,
                reason="new topic" if topic else veto,
                function="hesitation" if veto == "incomplete" else "correction",
            )
        if base.function == "question":
            return base.model_copy(update={**meta, "reason": "question"})
        label = max(scores, key=scores.get)
        confidence = scores[label]
        reason = "new topic" if topic else "current clause"
        # Never inherit polarity from a yes/no question or a change of topic.
        dependent = (
            linked
            and re.match(DEPENDENT, x)
            and not re.search(r"\b(?:si|whether|if|если)\b|\?", prior)
        )
        if (
            label == "neutral"
            and dependent
            and not re.search(r"\b(?:ne|pas|not|не)\b", x)
            and role == "listener"
        ):
            remaining = self.timeout - (time.perf_counter() - start)
            if remaining > 0.02 and self.context < 1:
                t = time.perf_counter()
                reread = self.sentiment.submit(context + " " + current)
                if reread is not None:
                    try:
                        _, both = await asyncio.wait_for(reread, remaining)
                    except TimeoutError:
                        both = None
                    meta["context_ms"] = elapsed(t)
                    reason = "context inconclusive"
                    if both:
                        k = max(both, key=both.get)
                        # Require support from the new clause itself. A bare pronoun
                        # cannot transport the last emotion into an ordinary fact.
                        supported = (
                            k == "positive"
                            and (
                                re.search(RESOLVED, x) or set(tags) & {"relief", "joy"}
                            )
                        ) or (
                            k == "negative"
                            and (
                                re.search(DISTRESS, x)
                                or set(tags) & {"sadness", "grief", "fear"}
                            )
                        )
                        if supported and both[k] >= self.context:
                            label, confidence, reason = k, both[k], "linked context"

        def choose(tone, strength, nuance="", why=reason):
            return Decision(
                **meta,
                reason=why,
                tone=tone,
                nuance=nuance,
                intensity=strength,
                confidence=confidence,
                uncertain=False,
                function="news",
            )

        if label == "neutral":
            if base.tone == "concern" and not base.uncertain and not topic:
                return choose("concern", 0.23, why="weak difficulty")
            return Decision(
                **meta,
                reason=reason if reason != "current clause" else "neutral fact",
                uncertain=reason == "context inconclusive",
                confidence=confidence,
            )
        if confidence < self.confidence:
            return Decision(**meta, reason="low confidence")
        if label == "negative":
            if role == "speaker":
                return choose("empathy", 0.41)
            return choose(
                "concern",
                0.52,
                "compassion"
                if set(tags) & {"sadness", "fear", "grief", "caring", "anger"}
                else "",
            )
        if re.search(r"\b(?:ne|pas|not|never|не)\b|\bn'|n't\b", x):
            return Decision(**meta, reason="polarity conflict")
        if (
            "relief" in tags
            or base.tone == "relief"
            or (linked and re.search(DISTRESS, prior) and re.search(RESOLVED, x))
        ):
            return choose(
                "relief", 0.48, "happy" if "joy" in tags else "", "resolution"
            )
        if "amusement" in tags and base.tone == "humor":
            return choose("humor", 0.45, "happy" if "joy" in tags else "")
        return choose("positive", 0.55, "amused" if "amusement" in tags else "")
