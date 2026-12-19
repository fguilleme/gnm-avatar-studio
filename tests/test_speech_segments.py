"""Keep the conversation queue pronounceable without relaxing single-clip checks."""

import asyncio
import pytest
from backend import polystrata
from backend.alignment import normalize
from backend.dialogue import segments


@pytest.mark.parametrize("part", ["…", "😊", "--", "***", "https://example.com/"])
def test_silent_fragments_are_not_sent_to_qwen(part):
    with pytest.raises(ValueError):
        normalize(part, "fr")
    assert segments(part) == []


@pytest.mark.parametrize("lang", ["fr", "en", "ru"])
def test_expand_before_splitting(lang):
    text = " ".join(["99%"] * 36)
    expected = " ".join([normalize("99%", lang)] * 36)
    chunks = segments(text, lang)
    assert len(chunks) > 1
    assert " ".join(normalize(s, lang) for s in chunks) == expected
    assert all(len(s) <= 150 for s in chunks)


def test_invalid_markup_still_rejected():
    with pytest.raises(ValueError):
        segments("{bad}")
    with pytest.raises(ValueError):
        segments("a " * 2100)


def test_silent_agent_output_retries_only_before_first_words(monkeypatch):
    monkeypatch.setenv("GNM_LLM_URL", "http://127.0.0.1:18081/v1")
    monkeypatch.setenv("GNM_LLM_MODEL", "test")
    monkeypatch.setenv("GNM_HERMES_PYTHON", "test")
    replies = iter(["… 😊", "Bonjour ! … On continue. 😊"])

    async def reply(url, body):
        return next(replies)

    monkeypatch.setattr(polystrata, "agent_reply", reply)

    async def probe():
        return [e async for e in polystrata.events(None, "Salut", "fr", [])]

    events = asyncio.run(probe())
    assert [e["text"] for e in events if e["type"] == "speech"] == [
        "Bonjour !",
        "On continue.",
    ]
    assert events[-1]["type"] == "complete"
