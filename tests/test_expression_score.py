"""The offline director must produce bounded, overlapping Player tracks."""

import asyncio
import json
import subprocess
import sys
from pathlib import Path

import pytest

from scripts.expression_score import CATALOGUE, check_timing, timed, validate


ROWS = [
    [200, "concerned", "brows", 0.75, 300, 450, 700],
    [650, "concerned", "eyes", 0.5, 200, 300, 400],
    [1200, "relieved", "mouth", 0.6, 480, 560, 600],
]


@pytest.mark.parametrize(
    "label, key",
    [
        ("anger", "eyes:controlled_anger"),
        ("annoyance", "mouth:frustrated"),
        ("disgust", "nose:disgust"),
        ("fear", "eyes:afraid"),
        ("embarrassment", "eyes:embarrassed"),
        ("confusion", "brows:confused"),
        ("surprise", "gesture:recoil"),
    ],
)
def test_negative_nuance_is_not_always_sadness(label, key):
    from scripts.expression_score import choices

    beat = dict(face="concerned", uncertain=False, labels=[label])
    assert key in choices(beat)
    assert key not in choices({**beat, "uncertain": True})
    assert "mouth:happy" not in choices(beat)
    assert "mouth:visual_laugh" not in choices(beat)


@pytest.mark.parametrize(
    "first",
    [
        '["brows:curious", "eyes:curious", "gesture:head_tilt", "gesture:lean"]',
        '[{"key":"brows:curious"},{"key":"eyes:curious"},{"key":"gesture:lean"}]',
    ],
)
def test_invalid_direction_retried_once_without_exposing_next_clause(first):
    calls = []

    async def choose(prompt, data):
        calls.append((prompt, data))
        return (
            first
            if len(calls) == 1
            else '["eyes:surprised", "brows:curious", "mouth:surprised", "gesture:lean"]'
        )

    beat = dict(
        face="curious",
        strength=0.42,
        line="Un bruit ?",
        uncertain=False,
        labels=["curiosity"],
    )
    rows = asyncio.run(timed([beat], [2600], choose))
    assert len(calls) == 2 and calls[0][1] == calls[1][1]
    assert calls[0][0] != calls[1][0]
    assert len(rows) == 4
    assert all(r[5] < 600 for r in rows if r[1] == "surprised")
    assert next(r for r in rows if r[1] == "curious")[5] > 1000


@pytest.mark.parametrize("secondary", ["slow_blink", "microsaccade_side", "lip_pinch"])
def test_head_and_independent_accents_can_coexist(secondary):
    from scripts.expression_score import parse_cues, choices

    keys = choices(dict(face="curious", uncertain=False))
    cues = [
        "brows:curious",
        "eyes:attentive",
        "gesture:head_tilt",
        f"gesture:{secondary}",
    ]
    assert parse_cues(json.dumps(cues), keys) == cues
    with pytest.raises(ValueError):
        parse_cues(json.dumps(cues + [cues[-1]]), keys)


def test_timed_reactions_are_causal_and_blend_between_clauses():

    beats = [
        dict(line="premier", face="concerned", strength=0.52, uncertain=False),
        dict(line="second", face="relieved", strength=0.48, uncertain=False),
    ]
    calls = []

    async def choose(prompt, data):
        calls.append((prompt, json.dumps(data)))
        if len(calls) == 1:
            return '["eyes:compassion", "brows:concerned", "mouth:concerned", "gesture:head_tilt"]'
        return (
            '["eyes:relieved", "cheeks:relieved", "mouth:happy", "gesture:slow_blink"]'
        )

    rows = asyncio.run(timed(beats, [2000, 2400], choose))
    assert len(calls) == 2 and "second" not in str(calls[0])
    assert "premier" in calls[1][1] and "second" in calls[1][1]
    assert len(rows) == 8 and validate(rows) == rows
    first_smile = next(row[0] for row in rows if row[1] == "happy")
    brow = next(row for row in rows if row[2] == "brows")
    assert 2000 < first_smile < brow[0] + sum(brow[4:])
    assert all(row[0] > 2000 for row in rows if row[1] == "relieved")
    blink = next(row for row in rows if row[1] == "slow_blink")
    assert sum(blink[4:]) < 600


@pytest.mark.parametrize(
    "face,uncertain", [("attentive", True), ("concerned", False), ("curious", False)]
)
def test_timed_refuses_premature_smiles(face, uncertain):

    async def choose(prompt, data):
        return '["eyes:attentive", "brows:curious", "mouth:happy"]'

    with pytest.raises(ValueError, match="expression key"):
        asyncio.run(
            timed(
                [dict(line="?", face=face, uncertain=uncertain, strength=0.4)],
                [2000],
                choose,
            )
        )


@pytest.mark.parametrize(
    "durations", [[], [1999], [800, 2000], [7000, 7001], [True, 3000]]
)
def test_timing_contract(durations):

    with pytest.raises(ValueError):
        check_timing(durations, 2)


def test_timing_cli_refuses_mismatched_clauses_before_loading_models():

    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "scripts.expression_score",
            "--timing",
            "2000,2400",
            "Bonjour",
        ],
        capture_output=True,
        text=True,
        cwd=Path(__file__).parents[1],
    )
    assert result.returncode == 2 and "One duration per clause" in result.stderr
    assert not result.stdout


def test_timed_accepts_only_a_complete_json_fence():

    async def choose(prompt, data):
        return response

    beats = [dict(line="?", face="curious", uncertain=False, strength=0.4)]
    response = '```json\n["eyes:attentive", "brows:curious", "gesture:head_tilt"]\n```'
    assert len(asyncio.run(timed(beats, [2000], choose))) == 3
    response += "extra text"
    with pytest.raises(ValueError):
        asyncio.run(timed(beats, [2000], choose))


def test_five_beats_fit_and_laughter_is_a_pulse():

    async def choose(prompt, data):
        return '["eyes:amused", "brows:happy", "cheeks:happy", "mouth:visual_laugh", "gesture:nod"]'

    beats = [dict(line="!", face="happy", uncertain=False, strength=0.55)] * 5
    rows = asyncio.run(timed(beats, [2800] * 5, choose))
    assert len(rows) == 25
    assert max(r[0] + sum(r[4:]) for r in rows) <= 15000
    assert all(r[5] < 500 for r in rows if r[1] == "visual_laugh")
    assert len({r[0] + sum(r[4:6]) for r in rows[:5]}) >= 4


def test_score_contract():
    assert validate(ROWS) == ROWS
    # Every name and region offered to the director must animate the actual rig.
    frontend = Path(__file__).parents[1] / "frontend"
    subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            """
        import { readScore } from './src/expressionScore.ts';
        import { readFileSync } from 'node:fs';
        for (const [zone,names] of Object.entries(JSON.parse(readFileSync(0,'utf8'))))
          for (const name of names)
            if (!readScore([[100,name,zone,0.5,200,300,400]])) throw Error(zone+':'+name);
        """,
        ],
        input=json.dumps(CATALOGUE),
        text=True,
        cwd=frontend,
        check=True,
    )


def test_director_uses_a_single_catalogue_key():
    from scripts.expression_score import decode

    tracks = [[t, f"{region}:{name}", *params] for t, name, region, *params in ROWS]
    assert decode(json.dumps(tracks)) == ROWS
    tracks[0][1] = "concerned:brows"
    with pytest.raises(ValueError):
        decode(json.dumps(tracks))


@pytest.mark.parametrize(
    "bad",
    [
        [],
        ROWS * 12,
        [ROWS[0]] * 3,
        ["invalid"] * 3,
        [[i * 3000, *r[1:]] for i, r in enumerate(ROWS)],
        *[
            [[*ROWS[0][:i], v, *ROWS[0][i + 1 :]], *ROWS[1:]]
            for i, v in [
                (0, True),
                (0, 14000),
                (1, "__proto__"),
                (2, "gesture"),
                (3, float("nan")),
                (4, 2),
                (5, -1),
            ]
        ],
    ],
)
def test_reject_unsafe_or_flat_direction(bad):
    with pytest.raises(ValueError):
        validate(bad)
