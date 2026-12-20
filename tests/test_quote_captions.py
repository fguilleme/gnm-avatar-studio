import asyncio

import pytest
from backend import polystrata as pt
from backend.dialogue import speech_runs


def test_original_script_requested(monkeypatch):
    monkeypatch.setenv("GNM_LLM_URL", "http://127.0.0.1:18081/v1")
    monkeypatch.setenv("GNM_LLM_MODEL", "test")
    monkeypatch.setenv("GNM_HERMES_PYTHON", "test")

    async def turn(url, body):
        prompt = body["messages"][0]["content"]
        assert "écriture d’origine" in prompt and "translittération" in prompt
        return "こんにちは, ça veut dire bonjour."

    async def probe():
        return [e async for e in pt.events(None, "Dis bonjour en japonais", "fr", [])]

    monkeypatch.setattr(pt, "agent_reply", turn)
    assert asyncio.run(probe())[-1]["reply"].startswith("こんにちは")


def test_inline_pronunciation_across_tokens():
    for value in ("こんにちは [koɴnitɕiwa]", "你好 [nǐ hǎo]", "Привет [privet]"):
        buffer = ""
        for piece in value:
            done, buffer = pt.split_spoken(buffer + piece)
            assert not done
        _, tail = pt.split_spoken(buffer, final=True)
        assert tail.startswith(value.split()[0])
        assert "[" not in tail
        assert len(speech_runs(tail, "fr")) == 1


@pytest.mark.parametrize(
    "value",
    [
        "[action]",
        "こんにちは [<think>secret]",
        "你好 [tool_call]",
        "こんにちは [citation",
        "{text}",
    ],
)
def test_no_raw_controls(value):
    with pytest.raises(pt.NonVocal):
        pt.split_spoken(value, final=True)


def test_quotes_do_not_leave_orphan_parentheses():
    assert speech_runs("En japonais : «こんにちは！» — Bonjour.", "fr") == [
        ("fr", "En japonais :"),
        ("ja", "こんにちは！"),
        ("fr", "Bonjour."),
    ]


@pytest.mark.parametrize(
    "value,expected",
    [
        ("こんにちは! [koɴnitɕiwa] Bonjour.", "こんにちは! Bonjour."),
        ("«Привет» [privet] : salut.", "«Привет» : salut."),
        (
            "你好 (pinyin : nǐ hǎo) et こんにちは (romaji: konnichiwa).",
            "你好 et こんにちは.",
        ),
        ("你好 (bonjour), こんにちは (salut).", "你好 (bonjour), こんにちは (salut)."),
        ("안녕하세요 [annyeonghaseyo]. La suite.", "안녕하세요. La suite."),
    ],
)
def test_reading_does_not_depend_on_chunk_boundary(value, expected):
    for chunks in (
        [value],
        list(value),
        *[[value[:i], value[i:]] for i in range(len(value))],
    ):
        buf = ""
        kept = []
        for chunk in chunks:
            done, buf = pt.split_spoken(buf + chunk)
            kept.extend(done)
        done, tail = pt.split_spoken(buf, final=True)
        assert " ".join([*kept, *done, tail]).strip() == expected


@pytest.mark.parametrize(
    "language,phone,expected",
    [
        ("zh", "i2", "i"),
        ("ru", "vʲ", "v"),
        ("zh", "χ", "h"),
        ("zh", "ɑu2", "ɑu2"),
        ("fr", "i2", "i2"),
    ],
)
def test_match_acoustic_variants_without_changing_visemes(language, phone, expected):
    from backend import alignment

    assert alignment.acoustic_symbol(phone, language, {"v", "i", "h"}) == expected


def test_avoid_unfinished_tts_clauses():
    from backend.speech_api import quote_input

    assert quote_input("你好,", "zh") == "你好。"
    assert quote_input("こんにちは！", "ja") == "こんにちは。"
    assert (
        quote_input("こんにちは、お元気ですか？", "ja") == "こんにちは、お元気ですか？"
    )
    assert quote_input("Привет,", "ru") == "Привет."
    assert quote_input("안녕하세요!", "ko") == "안녕하세요!"


def test_short_quote_cannot_run_to_decoder_limit(monkeypatch, tmp_path):
    import os
    from pathlib import Path
    from backend import alignment, speech_api as api

    if not os.getenv("QA_OVERRUN_WAV"):
        pytest.skip("set QA_OVERRUN_WAV to a 96-frame Japanese Qwen overrun")
    if os.getenv("QA_SPEECH_MODELS"):
        monkeypatch.setattr(alignment, "MODEL", Path(os.environ["QA_SPEECH_MODELS"]))
    monkeypatch.setattr(api, "cache", tmp_path)
    wav = Path(os.environ["QA_OVERRUN_WAV"]).read_bytes()
    with pytest.raises(alignment.AlignmentRejected, match="decoder limit"):
        api.produce(
            "こんにちは！",
            "ja",
            "serena",
            "neutral",
            wav,
            None,
            streamed=("fixture", 0),
        )
