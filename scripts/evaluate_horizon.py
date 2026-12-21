"""Offline evaluation. Read optional reference data as literals, never import the benchmark scripts."""

import argparse
import ast
import asyncio
import json
from pathlib import Path
import random
import time
import numpy as np
from backend.horizon import Horizon

EXTRA = [
    (
        "+",
        "La canalisation avait éclaté.",
        "Le plombier a réparé la fuite, tout est sec !",
    ),
    ("-", "Les travaux sont terminés.", "La toiture fuit de nouveau."),
    ("0", "Je suis fou de joie.", "En passant, ma tasse est sur le bureau."),
    (
        "0",
        "Les dégâts sont catastrophiques.",
        "Rien à voir, je prends le métro à midi.",
    ),
    ("+", "La jument était blessée.", "Elle s’en est sortie."),
    ("+", "Mon vélo avait disparu.", "Il est de retour en parfait état."),
    ("-", "Le résultat était décevant.", "Le second essai est encore pire."),
    ("+", "Notre équipe a gagné hier.", "Nous avons aussi remporté la finale."),
    ("0", "J’ai rangé la cuisine.", "Je vais ouvrir les volets."),
    ("0", "Je suis à la gare.", "Le wagon porte le numéro sept."),
    ("-", "Le vase était intact.", "Il est maintenant en miettes."),
    ("+", "Le spectacle a été annulé.", "On vient de m’offrir une promotion !"),
]


def literals(path):
    return {
        n.targets[0].id: ast.literal_eval(n.value)
        for n in ast.parse(path.read_text()).body
        if isinstance(n, ast.Assign)
        and isinstance(n.targets[0], ast.Name)
        and n.targets[0].id in ("GROUPS", "NEW", "PAIRS")
    }


def references(root):
    groups = literals(root / "test_gnm.py")["GROUPS"]
    data = literals(root / "test_ecoute_gnm.py")
    original = [
        (gold, a + ".", b)
        for key, rows in groups.items()
        if key.startswith("B ")
        for gold, text in rows
        if ". " in text
        for a, b in [text.rsplit(". ", 1)]
    ]
    return original + data["NEW"] + data["PAIRS"]


def times(values):
    return {
        "n": len(values),
        "p50_p95_ms": np.round(np.percentile(values, [50, 95]), 2).tolist()
        if values
        else [],
    }


async def evaluate(h, cases, repeats):
    indices = list(range(len(cases)))
    rng = random.Random(42)
    results = {}
    duo = []
    reread = []
    total = []
    queue = []
    for _ in range(repeats):
        rng.shuffle(indices)
        for i in indices:
            gold, prior, last = cases[i]
            start = time.perf_counter()
            d = await h.classify("listener", "fr", last, prior)
            total.append((time.perf_counter() - start) * 1000)
            if d.engine != "Horizon":
                raise RuntimeError(d.engine)
            duo.append(d.pair_ms)
            queue.append(d.queue_ms)
            if d.context_ms:
                reread.append(d.context_ms)
            if i not in results:
                scores = h.sentiment.model(last)
                base = {"positive": "+", "negative": "-", "neutral": "0"}[
                    max(scores, key=scores.get)
                ]
                pred = (
                    "?"
                    if d.uncertain
                    else "+"
                    if d.tone in ("positive", "relief", "humor")
                    else "-"
                    if d.tone in ("concern", "empathy")
                    else "0"
                )
                results[i] = (gold, base, pred, d.reason)
    rows = list(results.values())
    return dict(
        n=len(rows),
        baseline_correct=sum(y == b for y, b, p, r in rows),
        correct=sum(y == p for y, b, p, r in rows),
        abstentions=sum(p == "?" for y, b, p, r in rows),
        inversions=sum({y, p} == {"+", "-"} for y, b, p, r in rows),
        neutral_cases=sum(y == "0" for y, b, p, r in rows),
        false_on_neutral=sum(y == "0" and p in ("+", "-") for y, b, p, r in rows),
        missed=sum(y != "0" and p == "0" for y, b, p, r in rows),
        useful_corrections=sum(y != b and p == y for y, b, p, r in rows),
        useful_rereads=sum(
            y != b and p == y and r == "linked context" for y, b, p, r in rows
        ),
        queue=times(queue),
        pair=times(duo),
        context=times(reread),
        total=times(total),
        decisions=[results[i] for i in range(len(rows))],
    )


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--references", type=Path)
    parser.add_argument("--repeats", type=int, default=5)
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error("positive repeats required")
    h = Horizon()
    try:
        await asyncio.wrap_future(h.ready)
        if h.engine != "Horizon":
            raise SystemExit("Prepare both Horizon models first")
        groups = {"extra": EXTRA}
        if args.references:
            groups["reference"] = references(args.references)
        print(
            json.dumps(
                {k: await evaluate(h, x, args.repeats) for k, x in groups.items()},
                indent=2,
            )
        )
    finally:
        h.close()


if __name__ == "__main__":
    asyncio.run(main())
