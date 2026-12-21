"""Synthetic, held-out utterances. No HTTP unless --typesafe is explicit."""

import argparse
import asyncio
import json
import time

import numpy as np

from backend.classifier import Local
from backend.reactions import Window

# Unlike the anchor bank, this set is never imported by the application.
DEV = [
    ("fr", "Des cambrioleurs ont pris mon vélo", "concern"),
    ("fr", "Le danger a disparu", "relief"),
    ("en", "My application was accepted", "positive"),
    ("fr", "Je marche vers la station", "neutral"),
    ("en", "The music started at seven", "neutral"),
    ("fr", "Notre équipe est éliminée", "concern"),
    ("fr", "J’ai décroché le contrat", "positive"),
    ("ru", "Мой кот исчез", "concern"),
    ("fr", "Je réserve une table", "neutral"),
    ("en", "That was close but we are safe", "relief"),
]
CASES = [
    ("fr", "Ma candidature est retenue !", "positive"),
    ("fr", "Mon chat est introuvable", "concern"),
    ("fr", "Le dossier est sur le bureau", "neutral"),
    ("fr", "Je ne suis pas déprimé", "neutral"),
    ("fr", "Elle a dit « je suis folle de rage »", "neutral"),
    ("fr", "Que signifie le mot malheur ?", "question"),
    ("fr", "Si je ratais le concours", "neutral"),
    ("fr", "Euh, attends, je...", "neutral"),
    ("fr", "En fait non, c’était un exercice", "neutral"),
    ("fr", "Par chance on est sains et saufs", "relief"),
    ("fr", "Mon père est à l’hôpital", "concern"),
    ("fr", "On a remporté le tournoi", "positive"),
    ("fr", "Tous les billets ont disparu", "concern"),
    ("fr", "Je suis en train de lire", "neutral"),
    ("en", "My wallet has disappeared", "concern"),
    ("en", "Nobody was hurt, thankfully", "relief"),
    ("en", "Do you know the way?", "question"),
    ("en", "I am not miserable", "neutral"),
    ("en", "We won the championship", "positive"),
    ("ru", "Я не расстроен", "neutral"),
    ("ru", "Мою машину угнали", "concern"),
    ("ru", "К счастью, он в порядке", "relief"),
    ("ru", "Ты придёшь?", "question"),
    ("ru", "Я получил награду", "positive"),
]


def stats(xs):
    return (
        dict(
            n=len(xs),
            median=round(float(np.median(xs)), 2),
            p95=round(float(np.percentile(xs, 95)), 2),
        )
        if xs
        else dict(n=0)
    )


async def evaluate(m):
    rows = []
    times = []
    repeats = 0
    for lang, text, truth in CASES:
        w = Window()
        w.update(text)
        repeats += int(bool(w.update(text.casefold().replace("’", "'") + "…")))
        start = time.perf_counter()
        d = await m.classify("listener", lang, text, "")
        times.append(1000 * (time.perf_counter() - start))
        rows.append((truth, d))
        if d.tone != truth:
            print(text, truth, "->", d.tone)
    print("repeated windows resubmitted", repeats, "/", len(rows))
    print(
        json.dumps(
            dict(
                n=len(rows),
                engines=[d.engine for _, d in rows],
                latency_ms=stats(times),
                matches=sum(t == d.tone for t, d in rows),
                abstentions=sum(d.uncertain for _, d in rows),
                bad_smiles=sum(
                    t not in ("positive", "relief", "humor")
                    and d.tone in ("positive", "humor", "relief")
                    for t, d in rows
                ),
                strong_errors=sum(t != d.tone and d.intensity >= 0.6 for t, d in rows),
            )
        )
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--typesafe",
        action="store_true",
        help="Also send the synthetic set to TypeSafe (may cost money)",
    )
    args = parser.parse_args()
    t = time.perf_counter()
    model = Local()
    model.ready.result()
    print("startup_ms", round(1000 * (time.perf_counter() - t)), model.engine)
    if model.engine != "MiniLM":
        raise SystemExit("Prepare the local model first")
    dev = []
    for lang, text, label in DEV:
        (top, best), (second, _), *_ = model.scores("listener", text)
        dev.append((label, best, top, top - second))
        print(label, best, round(top, 3), round(top - second, 3))
    for threshold in (0.4, 0.46, 0.51, 0.56):
        for margin in (0.025, 0.065, 0.09):
            guesses = [
                (y, k if t >= threshold and m >= margin else "neutral")
                for y, k, t, m in dev
            ]
            print("dev", threshold, margin, sum(y == k for y, k in guesses), len(dev))
    asyncio.run(evaluate(model))
    if args.typesafe:
        from backend.jev import Jev

        asyncio.run(evaluate(Jev()))
