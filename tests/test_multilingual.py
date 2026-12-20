"""Embedded quotes must not be phonemized as names of foreign letters."""

import pytest
from backend import dialogue, alignment


def test_spoken_quote_has_its_own_language():
    text = 'Voici une phrase en japonais : こんにちは、お元気ですか？ — qui veut dire "Bonjour, vous allez bien ?" 😊'
    assert dialogue.speech_runs(text, "fr") == [
        ("fr", "Voici une phrase en japonais :"),
        ("ja", "こんにちは、お元気ですか？"),
        ("fr", 'qui veut dire "Bonjour, vous allez bien ?"'),
    ]


def test_japanese_readings_before_espeak():
    assert alignment.japanese_reading("こんにちは") == "コンニチワ"
    assert alignment.japanese_reading("お元気ですか") == "オゲンキデスカ"


@pytest.mark.parametrize(
    "language, phrase",
    [("ru", "Привет!"), ("zh", "你好，世界！"), ("ko", "안녕하세요!")],
)
def test_embedded_language_and_return(language, phrase):
    assert dialogue.speech_runs(f"He said: {phrase} Then left.", "en") == [
        ("en", "He said:"),
        (language, phrase),
        ("en", "Then left."),
    ]


def test_limits_and_markup():
    runs = dialogue.speech_runs("こんにちは。" * 52, "fr")
    assert all(lang == "ja" and len(part) <= 60 for lang, part in runs)
    assert "".join(text for _, text in runs) == "こんにちは。" * 52
    with pytest.raises(ValueError):
        dialogue.speech_runs("Bonjour {こんにちは}", "fr")
    assert dialogue.speech_runs("Très bien, déjà 20 % !", "fr") == [
        ("fr", "Très bien, déjà vingt pour cent !")
    ]


@pytest.mark.parametrize(
    "language,phone,family",
    [
        ("ja", "o̞", "O"),
        ("ja", "ä", "A"),
        ("ja", "tɕ", "CH"),
        ("zh", "i2", "I"),
        ("zh", "ɑu2", "A"),
    ],
)
def test_ipa_variants_drive_the_mouth(language, phone, family):
    from backend.articulation import target

    assert target(phone, language)[0] == family


def test_quoted_pcm_matches_aligned_wav(monkeypatch, tmp_path):
    """Use a local model and an actual Japanese recording only when available."""
    import asyncio
    import base64
    import io
    import os
    import wave
    from pathlib import Path
    from backend import speech_api as api

    if not os.getenv("QA_JAPANESE_WAV"):
        pytest.skip(
            "set QA_JAPANESE_WAV to 24 kHz mono PCM of こんにちは、お元気ですか？"
        )
    if os.getenv("QA_SPEECH_MODELS"):
        monkeypatch.setattr(alignment, "MODEL", Path(os.environ["QA_SPEECH_MODELS"]))
    wav = Path(os.environ["QA_JAPANESE_WAV"]).read_bytes()

    def recorded(text, language, voice, emotion):
        assert (text, language, voice) == ("こんにちは、お元気ですか？", "ja", "serena")
        return wav

    monkeypatch.setattr(api, "render", recorded)
    monkeypatch.setattr(api, "cache", tmp_path)
    pcm = bytearray()
    ids = set()

    async def send(kind, **m):
        assert kind == "assistant.audio.chunk" and m["segment"] == 1
        assert m["offset"] == len(pcm) and m["sample_rate"] == 24000
        ids.add(m["utterance_id"])
        pcm.extend(base64.b64decode(m["pcm"]))

    clip = asyncio.run(
        api.stream_fr(
            "こんにちは、お元気ですか？",
            "serena",
            "neutral",
            send,
            1,
            language="ja",
            recover=True,
        )
    )
    assert ids == {clip["utterance_id"]} and clip["visemes"]
    with wave.open(io.BytesIO(wav)) as src:
        assert pcm == src.readframes(src.getnframes())
