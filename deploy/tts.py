"""Speech provider contracts shared by the installer and Studio. Standard library only."""

import csv
import re
import unicodedata

ELEVEN = "https://api.elevenlabs.io/v1"
MISTRAL = "https://api.mistral.ai/v1"
FISH = "https://api.fish.audio/v1"
OPENAI = "https://api.openai.com/v1"
STYLES = ("default", "calm", "expressive")
NATIVE = (ELEVEN, MISTRAL, FISH)


def name_key(name):
    return unicodedata.normalize("NFC", name.strip()).casefold()


def fish_voices(value):
    """Ordered player label -> pinned ID, or None for a catalogue lookup."""
    if (
        not isinstance(value, str)
        or not value.isprintable()
        or not value
        or len(value) > 8192
    ):
        raise ValueError("Invalid Fish voice list")
    try:
        entries = next(csv.reader([value], skipinitialspace=True, strict=True))
    except (csv.Error, StopIteration):
        raise ValueError("Invalid Fish voice list") from None
    result, seen = {}, set()
    for entry in entries:
        label, separator, identifier = entry.strip().rpartition("=")
        if not separator:
            label = identifier
            identifier = label if re.fullmatch(r"[a-fA-F0-9]{32}", label) else ""
        elif not re.fullmatch(r"[a-fA-F0-9]{32}", identifier.strip()):
            raise ValueError("Use Name=FishID with a 32-character hexadecimal ID")
        label = label.strip()
        if not label or len(label) > 128 or name_key(label) in seen:
            raise ValueError("Fish voice labels must be unique and 1–128 characters")
        seen.add(name_key(label))
        result[label] = identifier.strip() or None
    return result


def validate(url, model, voice, key, style):
    if style not in STYLES or (style != "default" and url not in NATIVE):
        raise ValueError("Invalid TTS style for this provider")
    if url in NATIVE:
        if not key or not key.isascii() or not key.isprintable() or " " in key:
            raise ValueError("Enter the provider API key without a Bearer prefix")
        if url == FISH:
            fish_voices(voice)
        elif not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", voice):
            raise ValueError("Expected a voice ID, not a name or URL")
        if not re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", model):
            raise ValueError("Invalid TTS model ID")


def auth(url, key):
    if url == ELEVEN:
        return {"xi-api-key": key}
    return {"Authorization": "Bearer " + key} if key else {}


def speech_request(url, model, voice, key, style, text):
    """Return the destination, headers, JSON and expected audio encoding."""
    validate(url, model, voice, key, style)
    headers = auth(url, key)
    expressive = style == "expressive"
    if url == ELEVEN:
        payload = dict(model_id=model, text=text)
        if style != "default":
            stability = (
                (0.0 if expressive else 1.0)
                if model == "eleven_v3"
                else (0.3 if expressive else 0.75)
            )
            payload["voice_settings"] = dict(stability=stability)
        return (
            f"{url}/text-to-speech/{voice}?output_format=pcm_24000",
            headers,
            payload,
            "pcm",
        )
    if url == FISH:
        headers["model"] = model
        payload = dict(text=text, reference_id=voice, format="pcm", sample_rate=24000)
        if style != "default":
            payload["temperature"] = 0.85 if expressive else 0.5
        return url + "/tts", headers, payload, "pcm"
    if url == MISTRAL:
        payload = dict(
            model=model, voice_id=voice, input=text, response_format="wav", stream=False
        )
        if style != "default":
            payload["expressiveness"] = 3.0 if expressive else 1.0
        return url + "/audio/speech", headers, payload, "json-wav"
    fmt = "pcm" if url == OPENAI else "wav"
    payload = dict(model=model, voice=voice, input=text, response_format=fmt)
    # Some qwentts.cpp builds require an explicit frame budget.
    if model == "qwen-tts":
        payload["max_new_tokens"] = min(550, max(96, len(text) * 3))
    return url + "/audio/speech", headers, payload, fmt
