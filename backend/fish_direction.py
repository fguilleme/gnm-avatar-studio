"""Opt-in Fish prosody. Never pass model markup through to a speech provider."""

import re
from dataclasses import dataclass

TONES = {
    "empathetic": "empathy",
    "relieved": "relief",
    "curious": "question",
    "happy": "positive",
    "surprised": "surprise",
}
_VOICE_CUES = {
    "fr": (
        "Ta toute première sortie est toujours une balise, même si les réponses "
        "précédentes sont sans balises. Choisis selon ton intention : [happy] joie, "
        "accueil, enthousiasme ou gratitude ; [empathetic] soutien face à une difficulté "
        "; [curious] intérêt, relance ou clarification ; [relieved] soulagement réel ; "
        "[surprised] surprise ; [neutral] uniquement pour une réponse purement factuelle. "
        "Si le ton change, insère une seconde balise après la ponctuation. Ni explication "
        "des balises ni autre formatage. Ne transforme pas un espoir ou une négation en "
        "bonne nouvelle."
    ),
    "en": (
        "Always start with your voice tag, even when previous replies have no tags: "
        "[empathetic] support or concern, [happy] joy or warm greeting, [relieved] real "
        "relief, [curious] interest, [surprised] surprise, [neutral] purely factual "
        "information only. If your tone changes, add a second tag after punctuation "
        "before the new clause. No explanation or other formatting. Never treat hope or "
        "negation as good news."
    ),
    "ru": (
        "Начинай каждый ответ с метки своего тона, даже если в предыдущих ответах меток "
        "нет: [empathetic] сочувствие или тревога, [happy] радость или тёплое "
        "приветствие, [relieved] настоящее облегчение, [curious] интерес, [surprised] "
        "удивление, [neutral] только для чисто фактических ответов. При смене тона "
        "поставь вторую метку после знака препинания перед следующей частью. Никаких "
        "пояснений или другой разметки. Не принимай надежду или отрицание за хорошую "
        "новость."
    ),
}

_EXAMPLES = {
    "fr": "Exemple si l'inquiétude laisse place au soulagement : [empathetic] Ça fait peur de se perdre, [relieved] mais quel soulagement de retrouver le chemin !",
    "en": "Example for concern followed by relief: [empathetic] Getting lost is scary, [relieved] but it’s a relief to be back on track!",
    "ru": "Пример перехода от тревоги к облегчению: [empathetic] Заблудиться страшно, [relieved] но какое облегчение снова найти дорогу!",
}


def instruction(language):
    return _VOICE_CUES[language] + " " + _EXAMPLES[language]


_DOUBT = re.compile(
    r"[?…«»“”\"]|\.{2,}|\b(?:si|peut[- ]être|pourrait|j['’]espère|espérons|espère|souhaite|risque|incertain|pas|jamais|aucun\w*|sans certitude|sauf|ne|rien|"
    r"if|hope\w*|wish|maybe|might|could|not|never|no|unlikely|unless|"
    r"если|возможно|наде\w*|может|не|нет|вряд)\b|\bn['’]|n['’]t\b|"
    r"\b(?:que|dit|allait|va|mais|but|that|said|will|would|но|сказал[аи]?|что)\s*[.,!]*$",
    re.IGNORECASE,
)


_MARK = re.compile(r"\[(empathetic|relieved|curious|happy|surprised|neutral)\]", re.I)


@dataclass(frozen=True)
class Direction:
    parts: tuple[tuple[str, str], ...]

    @property
    def text(self):
        return " ".join(part for _, part in self.parts)

    @property
    def caption(self):
        return " ".join((f"[{tag}] " if tag else "") + part for tag, part in self.parts)


def parse(raw, validate):
    # Strip only known controls. Other markup must still pass the ordinary
    # PolyStrata non-vocal filter, including split tokens and citations.
    pieces = _MARK.split(raw)
    parts = []
    for i in range(0, len(pieces), 2):
        sentences, tail = validate(pieces[i], final=True)
        phrase = " ".join([*sentences, tail.strip()]).strip()
        if not phrase:
            continue
        tag = pieces[i - 1].lower() if i else ""
        if tag not in TONES or (tag in ("relieved", "happy") and _DOUBT.search(phrase)):
            tag = ""
        if parts and (len(parts) >= 2 or parts[-1][1][-1] not in ",;.!?…:"):
            prev, chunk = parts.pop()
            parts.append((prev, chunk + " " + phrase))
        else:
            parts.append((tag, phrase))
    return Direction(tuple(parts))