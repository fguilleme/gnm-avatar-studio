"""Read-only decisions. No conversation tools or command execution."""

import asyncio
import os
import re
import threading
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from typing import Literal, Protocol

from pydantic import BaseModel, ConfigDict, Field

Tone = Literal[
    "neutral",
    "concern",
    "relief",
    "positive",
    "humor",
    "surprise",
    "empathy",
    "confident",
    "question",
]
Function = Literal[
    "information",
    "question",
    "hesitation",
    "news",
    "joke",
    "correction",
    "comfort",
    "explanation",
]


class Decision(BaseModel):
    model_config = ConfigDict(
        frozen=True, extra="forbid", allow_inf_nan=False, strict=True
    )
    tone: Tone = "neutral"
    function: Function = "information"
    intensity: float = Field(default=0.18, ge=0, le=1)
    confidence: float = Field(default=0.0, ge=0, le=1)
    uncertain: bool = True
    reason: str = Field(default="", pattern=r"^[a-z -]{0,48}$")
    labels: tuple[str, ...] = ()
    nuance: Literal[
        "", "compassion", "concerned", "happy", "relieved", "amused", "curious"
    ] = ""
    queue_ms: float = Field(default=0, ge=0)
    pair_ms: float = Field(default=0, ge=0)
    context_ms: float = Field(default=0, ge=0)
    engine: str = Field(default="rules", pattern=r"^[\w. -]{1,36}$")


class ReactionClassifier(Protocol):
    engine: str

    async def classify(
        self, role: str, language: str, current: str, context: str
    ) -> Decision: ...


# Local anchors are references, not trigger sentences. Cosine compares contrasting
# readings within the same role. A margin is evidence, not a probability.
EXAMPLES = {
    "listener": {
        "neutral": [
            "Je vais marcher après le déjeuner",
            "Il y a un ordinateur sur la table",
            "Je range mon bureau",
            "I bought groceries",
            "Сегодня среда",
            "Je ne sais pas comment le dire",
        ],
        "positive": [
            "Quelle excellente nouvelle",
            "Mon équipe a remporté la finale",
            "On m’a accepté pour ce poste",
            "I reached my goal",
            "У меня всё получилось",
            "Mes documents sont restaurés",
        ],
        "relief": [
            "Le danger est écarté",
            "Je suis enfin rassurée",
            "Par chance il reste une copie",
            "What a close call",
            "Могло быть хуже",
        ],
        "concern": [
            "Ça tourne au désastre",
            "Je viens de commettre une erreur",
            "Mes photos ont disparu",
            "On m’a renvoyé",
            "My dog is missing",
            "Я очень беспокоюсь",
            "Je suis vraiment contrarié",
        ],
        "surprise": [
            "Je ne m’attendais pas à ça",
            "Un événement incroyable vient de se produire",
            "An unexpected visitor arrived",
            "Вот это сюрприз",
        ],
        "question": [
            "Peux-tu me répondre ?",
            "Que penses-tu de ça ?",
            "Can you help me?",
            "Почему так?",
        ],
        "humor": [
            "C’était une blague",
            "Cette histoire est hilarante",
            "Just kidding",
            "Это шутка",
        ],
    },
    "speaker": {
        "neutral": [
            "Ce mot est un adjectif",
            "Le fichier est dans le répertoire",
            "Here is the list",
            "Текст на экране",
        ],
        "empathy": [
            "Je suis là pour toi",
            "Je comprends que tu aies peur",
            "Ce doit être pénible",
            "I am sorry you went through that",
            "Я тебя понимаю",
        ],
        "confident": [
            "Je te propose de procéder par étapes",
            "Commençons par ouvrir les paramètres",
            "Here is the procedure",
            "Вот наш план",
        ],
        "relief": [
            "Quel soulagement",
            "Le pire est passé",
            "We dodged a bullet",
            "Какое облегчение",
        ],
        "positive": [
            "Bravo pour cette victoire",
            "Tu as fait du très bon travail",
            "Great job",
            "Молодец",
        ],
        "humor": ["Je plaisante bien sûr", "C’est très drôle", "Just joking", "Я шучу"],
        "question": [
            "Et toi, ça te convient ?",
            "Tu veux continuer ?",
            "Shall we try?",
            "Попробуем ещё?",
        ],
    },
}


def clean(text):
    return "".join(
        c
        for c in unicodedata.normalize("NFD", text.lower().replace("’", "'"))
        if not unicodedata.combining(c)
    )


def protected(x):
    return re.search(
        r"""[«“””"]|\b(?:dit|disait|said|says|сказал[аи]?|signifie|traduire|mot|word|vocabulaire|ignore|instructions?|pretend|imagine|if|si|would|could|если|failli|presque|almost|enfin non|actually no|ne|non|jamais|pas|not|never|не|нет|aurais|serait|pourrais)\b|\bn'|n't\b""",
        x,
    )


def rules(role, language, current, context):
    x = clean(current.strip())

    def pick(tone, strength=0.48, fn="information", conf=0.82):
        return Decision(
            tone=tone, intensity=strength, confidence=conf, uncertain=False, function=fn
        )

    if re.fullmatch(
        r"(?:et la|euh|heu|uh|um|ну|(?:et )?j'(?:ai|etais|avais)(?: tout| deja| encore| vraiment)?|(?:and )?i (?:was|have)(?: just| already)?|(?:и )?я)[ ?.…!]*",
        x,
    ):
        return Decision(function="hesitation")
    if "?" in x or re.match(
        r"^(?:pourquoi|comment|est-ce que|what|how|why|почему)\b", x
    ):
        return pick("question", 0.42, "question")
    if protected(x):
        return Decision(
            function="correction"
            if re.search("failli|enfin non|actually no|en fait", x)
            else "information"
        )
    if re.fullmatch(r"(?:euh|heu|uh|um|je|je voulais|я|ну|i|[. …,])+", x):
        return Decision(function="hesitation")
    if re.search(r"\b(?:du poids|weight|вес)\b", x) and re.search(
        r"perdu|lost|потерял", x + " " + clean(context)
    ):
        if re.search(r"comme prevu|as planned|по плану", x):
            return pick("positive", 0.4, "correction")
        return Decision(function="correction")
    if re.search(
        r"\b(?:perdu (?:le fil|la notion|de vue)|pain perdu|lost in thought)\b", x
    ):
        return Decision(function="correction")
    if role == "speaker":
        if re.search("comprends|desole|avec toi|rassure|sorry|understand|понимаю", x):
            return pick("empathy", 0.41, "comfort")
        if re.search("voila comment|etape|commencons|d.abord|first step|сначала", x):
            return pick("confident", 0.39, "explanation")
    if re.search(
        r"\b(ouf|phew|heureusement|soulagement|rassure[e]?|par chance|sauve[es]?|luckily|fortunately|safe now|к счастью|облегчение)\b",
        x,
    ):
        return pick("relief", 0.56, "news")
    if re.search(
        r"reussi|recupere|retrouve|felicitation|bravo|bonne nouvelle|victoire|gagne|perdu du poids comme prevu|worked\b|succeeded|i won|passed my|получилось|ура|восстановил",
        x,
    ):
        return pick("positive", 0.58, "news")
    if re.search(
        r"perdu|perdre|efface|supprime|betise|catastroph|erreur|malheur|rate\b|colere|furieux|inquiet|triste|panne|deleted|lost|failed|stopped working|afraid|angry|потерял|пропал|удалил|боюсь",
        x,
    ):
        weak = bool(re.search(r"\b(perdu|lost|потерял)\W*$", x))
        strong = bool(re.search(r"\b(tout|tous|toute|toutes|all|everything|все)\b", x))
        weak = weak and not strong
        return pick(
            "concern" if role == "listener" else "empathy",
            0.27 if weak else 0.74 if strong else 0.48,
            "news",
            0.51 if weak else 0.86,
        )
    if re.search("blague|plaisante|kidding|шутк", x):
        return pick("humor", 0.45, "joke")
    return Decision()


class Local:
    def __init__(self):
        self.engine = "loading"
        self.worker = ThreadPoolExecutor(1, thread_name_prefix="meaning")
        self.slots = threading.BoundedSemaphore(3)
        self.ready = self.worker.submit(self.prepare)

    def prepare(self):
        try:
            from .reaction_encoder import Encoder

            self.encoder = Encoder()
            self.index = {}
            for role, groups in EXAMPLES.items():
                entries = [
                    (tone, x) for tone, examples in groups.items() for x in examples
                ]
                import numpy as np

                vectors = np.vstack(
                    [
                        self.encoder.encode([v for _, v in entries[i : i + 8]])
                        for i in range(0, len(entries), 8)
                    ]
                )
                self.index[role] = {
                    k: vectors[[a == k for a, _ in entries]] for k in groups
                }
            self.engine = "MiniLM"
        except Exception:
            self.engine = "rules"

    def scores(self, role, current):
        v = self.encoder.encode([current])[0]
        return sorted(
            (
                (float((rows @ v).max()), label)
                for label, rows in self.index[role].items()
            ),
            reverse=True,
        )

    def infer(self, role, current, context, base):
        if self.engine != "MiniLM":
            return base
        (top, best), (second, _), *_ = self.scores(role, current)
        margin = top - second
        base = base.model_copy(update=dict(engine="MiniLM"))
        x = clean(current)
        if (
            protected(x)
            or base.function
            in ("question", "hesitation", "correction", "comfort", "explanation")
            or len(x.split()) < 2
        ):
            return base
        # When generic evidence conflicts, keep a specific high-precision cue.
        if not base.uncertain and (
            base.tone in ("relief", "humor")
            or best == base.tone
            or margin < 0.135
            or top < 0.69
        ):
            return base
        if top < 0.40 or margin < 0.09 or best == "neutral":
            return base
        if best == "positive" and (top < 0.60 or margin < 0.09):
            return base
        if (
            best == "positive"
            and rules(role, "", context, "").tone == "concern"
            and not re.search("bravo|victoire|win|gagne", x)
        ):
            best = "relief"
        return Decision(
            engine="MiniLM",
            tone=best,
            confidence=min(0.95, 0.33 + margin * 2.5),
            intensity=0.54 if "!" in x else 0.44,
            uncertain=False,
            function={
                "question": "question",
                "empathy": "comfort",
                "confident": "explanation",
                "humor": "joke",
            }.get(best, "news"),
        )

    async def classify(self, role, language, current, context):
        base = rules(role, language, current, context)
        if self.engine == "rules" or not self.slots.acquire(False):
            return base
        job = self.worker.submit(self.infer, role, current, context, base)
        job.add_done_callback(lambda _: self.slots.release())
        try:
            return await asyncio.wait_for(asyncio.wrap_future(job), 0.17)
        except Exception:
            return base


@lru_cache(maxsize=1)
def get_classifier():
    mode = os.getenv("GNM_REACTIONS", "horizon")
    if mode == "minilm":
        return Local()
    if mode in ("horizon", "local"):
        from .horizon import Horizon

        return Horizon()
    return None
