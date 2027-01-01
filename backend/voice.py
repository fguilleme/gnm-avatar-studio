"""Local Qwen CustomVoice and optional compatible speech API."""

import asyncio
import base64
import json
import os
import re
from contextvars import ContextVar
from threading import Lock
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit
from .live_audio import as_wav
import httpx
from deploy.tts import FISH, fish_voices, name_key, speech_request
from .alignment import normalize, align, ROOT

QWEN_VOICES = (
    "serena",
    "vivian",
    "ryan",
    "aiden",
    "ono_anna",
    "sohee",
    "uncle_fu",
    "eric",
    "dylan",
)
REMOTE_TTS = os.getenv("GNM_TTS_URL", "").rstrip("/")
FISH_VOICES = fish_voices(os.environ["GNM_TTS_VOICE"]) if REMOTE_TTS == FISH else {}
REMOTE_VOICES = (
    (tuple(FISH_VOICES) or (os.environ["GNM_TTS_VOICE"],)) if REMOTE_TTS else ()
)
# A turn owns a task; its children inherit this selection, never a global switch.
selected_route: ContextVar[tuple[bool, tuple[str, ...]] | None] = ContextVar(
    "speech_route", default=None
)


def use_remote(url):
    route = selected_route.get()
    return route[0] if route else bool(url) and os.getenv("GNM_TTS_DEFAULT") != "qwen"


VOICES = REMOTE_VOICES if use_remote(REMOTE_TTS) else QWEN_VOICES


def speakers():
    route = selected_route.get()
    return route[1] if route else VOICES


FISH_OFFICIAL = "d8b0991f96b44e489422ca2ddf0bd31d"
_fish_lock = Lock()
QWEN = Path(os.environ.get("GNM_QWEN_HOME", Path.home() / "projects/qwentts.cpp"))
SPEECH_URL = os.getenv("GNM_QWEN_URL", "http://127.0.0.1:15003") + "/v1/audio/speech"
_QWEN_ENV_KEYS = (
    "PATH",
    "HOME",
    "TMPDIR",
    "LANG",
    "LC_ALL",
    "LD_LIBRARY_PATH",
    "CUDA_VISIBLE_DEVICES",
    "NVIDIA_VISIBLE_DEVICES",
    "SSL_CERT_FILE",
    "XDG_CACHE_HOME",
)
STYLE = {
    "happy": "Speak warmly and cheerfully",
    "amused": "Sound gently amused",
    "sad": "Speak softly and slowly",
    "concerned": "Use a soft reassuring tone",
    "curious": "Sound curious",
    "angry": "Firm, controlled tone",
    "surprised": "Sound mildly surprised",
    "thoughtful": "Take a reflective tone",
    "attentive": "Speak calmly",
    "neutral": "",
}


def qwen_environment():
    """Keep Studio credentials and agent settings out of the Qwen child."""
    env = {key: os.environ[key] for key in _QWEN_ENV_KEYS if key in os.environ}
    env["LD_LIBRARY_PATH"] = os.pathsep.join(
        filter(None, [str(QWEN / "build"), os.getenv("LD_LIBRARY_PATH")])
    )
    return env


def french_request(text, voice, emotion, response_format, *, retry=False):
    # Scope sampling to Studio: other clients share this Qwen server.
    return dict(
        model="qwen-tts",
        voice=voice,
        input=text,
        response_format=response_format,
        max_new_tokens=min(550, max(96, len(text) * 3)),
        instructions="" if retry else STYLE[emotion],
        temperature=0.40 if retry else 0.55,
    )


def _finish_streamed_wave(wav):
    """Set unknown pipe lengths only after a complete HTTP response."""
    if wav[:4] != b"RIFF" or wav[8:12] != b"WAVE":
        raise ValueError("TTS must return WAV audio")
    unknown = 0xFFFFFFFF
    size = int.from_bytes(wav[4:8], "little")
    if size == unknown:
        wav[4:8] = (len(wav) - 8).to_bytes(4, "little")
    elif size > len(wav) - 8:
        raise ValueError("Truncated WAV container")
    pos = 12
    frame_size = 0
    while pos + 8 <= len(wav):
        tag = wav[pos : pos + 4]
        size = int.from_bytes(wav[pos + 4 : pos + 8], "little")
        pos += 8
        if tag == b"data" and size == unknown:
            count = len(wav) - pos
            if not frame_size or count % frame_size:
                raise ValueError("Incomplete WAV frame")
            wav[pos - 4 : pos] = count.to_bytes(4, "little")
            return
        if size > len(wav) - pos:
            raise ValueError("Truncated WAV chunk")
        if tag == b"fmt " and size >= 16:
            frame_size = int.from_bytes(wav[pos + 12 : pos + 14], "little")
        if tag == b"data":
            return
        pos += size + (size & 1)
    raise ValueError("Missing WAV data")


def fish_search(name, scope):
    params = {"title": name, "page_size": 100}
    headers = {}
    if scope == "official":
        params["author_id"] = FISH_OFFICIAL
    elif scope == "workspace":
        params["self"] = "true"
        headers["Authorization"] = "Bearer " + os.environ["GNM_TTS_KEY"]
    items = []
    try:
        with httpx.Client(timeout=5, trust_env=False, follow_redirects=False) as client:
            for page in range(1, 4):
                params["page_number"] = page
                with client.stream(
                    "GET",
                    "https://api.fish.audio/model",
                    params=params,
                    headers=headers,
                ) as response:
                    response.raise_for_status()
                    body = bytearray()
                    for block in response.iter_bytes(65536):
                        body.extend(block)
                        if len(body) > 4 * 1024 * 1024:
                            raise ValueError("Oversized catalogue")
                data = json.loads(body)
                if not isinstance(data, dict) or not isinstance(
                    data.get("items"), list
                ):
                    raise ValueError("Invalid catalogue")
                items.extend(data["items"])
                if not data.get("has_more"):
                    if data.get("window_limited"):
                        break
                    return items
    except (httpx.HTTPError, ValueError, RecursionError):
        raise ValueError("Fish voice catalogue unavailable; use Name=ID") from None
    raise ValueError("Too many Fish results; use Name=ID")


def lookup_fish(name):
    # Search also matches descriptions and tags. Never take the first hit.
    for scope in ("official", "workspace", "public"):
        if scope == "workspace" and not os.getenv("GNM_TTS_KEY"):
            continue
        matches = set()
        for item in fish_search(name, scope):
            if (
                not isinstance(item, dict)
                or item.get("type") != "tts"
                or item.get("state") != "trained"
            ):
                continue
            author = item.get("author")
            if scope == "official" and (
                not isinstance(author, dict) or author.get("_id") != FISH_OFFICIAL
            ):
                continue
            uid, title = item.get("_id"), item.get("title")
            if (
                isinstance(uid, str)
                and re.fullmatch(r"[a-fA-F0-9]{32}", uid)
                and isinstance(title, str)
                and name_key(title) == name_key(name)
            ):
                matches.add(uid)
        if len(matches) == 1:
            return matches.pop()
        if matches:
            raise ValueError("Ambiguous Fish voice; use Name=ID")
    raise ValueError("Fish voice not found; check the name or use Name=ID")


def fish_id(label):
    # Only resolve configured labels. Cache successful lookups across segments.
    with _fish_lock:
        if label not in FISH_VOICES:
            raise ValueError("Invalid voice")
        if not FISH_VOICES[label]:
            FISH_VOICES[label] = lookup_fish(label)
        return FISH_VOICES[label]


def _remote_request(text, voice):
    url = urlsplit(REMOTE_TTS)
    if (
        not url.hostname
        or url.username is not None
        or url.query
        or url.fragment
        or "\\" in REMOTE_TTS
        or any(x.isspace() for x in REMOTE_TTS)
        or not (
            url.scheme == "https"
            or (
                url.scheme == "http"
                and url.hostname in ("localhost", "127.0.0.1", "::1")
            )
        )
    ):
        raise ValueError("Invalid TTS base URL")
    return speech_request(
        REMOTE_TTS,
        os.environ["GNM_TTS_MODEL"],
        fish_id(voice) if REMOTE_TTS == FISH and FISH_VOICES else voice,
        os.getenv("GNM_TTS_KEY", ""),
        os.getenv("GNM_TTS_STYLE", "default"),
        text,
    )


def _check_response(response, encoding):
    if not response.is_success:
        raise ValueError(
            f"TTS returned HTTP {response.status_code}. Check the URL, key, model and voice."
        )
    content_type = response.headers.get("content-type", "").lower()
    if encoding == "pcm" and (
        "json" in content_type or content_type.startswith("text/")
    ):
        raise ValueError("Expected TTS audio")


MAX_REMOTE_BYTES = 12 * 1024 * 1024


def remote_wav(text, voice):
    endpoint, headers, payload, encoding = _remote_request(text, voice)
    wav = bytearray()
    deadline = time.monotonic() + 100
    with httpx.Client(timeout=100, trust_env=False, follow_redirects=False) as client:
        with client.stream("POST", endpoint, json=payload, headers=headers) as response:
            _check_response(response, encoding)
            for block in response.iter_bytes(65536):
                wav.extend(block)
                if len(wav) > MAX_REMOTE_BYTES or time.monotonic() > deadline:
                    raise ValueError("Remote speech exceeds limits")
    return _decode_remote(wav, encoding)


async def fetch_remote(text, voice):
    """Keep cancellable HTTP outside the single-threaded phoneme worker."""
    if REMOTE_TTS == FISH and FISH_VOICES:
        endpoint, headers, payload, encoding = await asyncio.to_thread(
            _remote_request, text, voice
        )
    else:
        endpoint, headers, payload, encoding = _remote_request(text, voice)
    wav = bytearray()
    async with (
        asyncio.timeout(100),
        httpx.AsyncClient(
            timeout=100, trust_env=False, follow_redirects=False
        ) as client,
        client.stream("POST", endpoint, json=payload, headers=headers) as response,
    ):
        _check_response(response, encoding)
        async for block in response.aiter_bytes(65536):
            wav.extend(block)
            if len(wav) > MAX_REMOTE_BYTES:
                raise ValueError("Remote speech exceeds limits")
    return await asyncio.to_thread(_decode_remote, wav, encoding)


def _decode_remote(wav, encoding):
    if encoding == "json-wav":
        try:
            data = json.loads(wav)["audio_data"]
            wav = bytearray(base64.b64decode(data, validate=True))
        except (KeyError, TypeError, ValueError, RecursionError):
            raise ValueError("Invalid Mistral audio_data") from None
    if encoding == "pcm":
        if len(wav) % 2 or not 7200 <= len(wav) <= 45 * 48000:
            raise ValueError("Invalid TTS PCM length")
        return as_wav(bytes(wav), 24000)
    _finish_streamed_wave(wav)
    # Align and play the exact same bounded mono samples, even at other input rates.
    pcm = subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-xerror",
            "-protocol_whitelist",
            "pipe",
            "-f",
            "wav",
            "-i",
            "pipe:0",
            "-t",
            "46",
            "-ac",
            "1",
            "-ar",
            "24000",
            "-f",
            "s16le",
            "pipe:1",
        ],
        input=bytes(wav),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env={"PATH": os.environ.get("PATH", os.defpath)},
        check=True,
        timeout=10,
    ).stdout
    if not 7200 <= len(pcm) <= 45 * 48000:
        raise ValueError("Invalid TTS duration")
    return as_wav(pcm, 24000)


def render(text, language, voice, emotion):
    if voice not in speakers() or emotion not in STYLE:
        raise ValueError("Unknown speaker or style")
    if use_remote(REMOTE_TTS):
        return remote_wav(text, voice)
    if language == "fr":
        payload = french_request(text, voice, emotion, "wav")
        with httpx.Client(timeout=100, trust_env=False) as client:
            response = client.post(SPEECH_URL, json=payload)
            response.raise_for_status()
            blob = response.content
    else:
        with tempfile.TemporaryDirectory(dir=ROOT / "evidence") as d:
            path = Path(d) / "qwen.wav"
            args = [
                QWEN / "build/qwen-tts",
                "--model",
                QWEN / "models/qwen-talker-0.6b-customvoice-Q8_0.gguf",
                "--codec",
                QWEN / "models/qwen-tokenizer-12hz-Q8_0.gguf",
                "--lang",
                {
                    "en": "English",
                    "ru": "Russian",
                    "ja": "Japanese",
                    "zh": "Chinese",
                    "ko": "Korean",
                    "es": "Spanish", "de": "German", "it": "Italian", "pt": "Portuguese",
                }[language],
                "--speaker",
                voice,
                "--max-new",
                str(min(550, max(96, len(text) * 3))),
                "-o",
                path,
            ]
            if STYLE[emotion]:
                args.extend(["--instruct", STYLE[emotion]])
            subprocess.run(
                args,
                input=text.encode(),
                env=qwen_environment(),
                timeout=100,
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
            )
            blob = path.read_bytes()
    if not blob.startswith(b"RIFF"):
        raise ValueError("Qwen did not return WAV; check voice and language")
    return blob


def make(text, lang, voice, emotion, cache, blob=None):
    spoken = normalize(text, lang)
    start = time.perf_counter()
    source = (
        "upload"
        if blob is not None
        else ("remote" if use_remote(REMOTE_TTS) else "qwen")
    )
    if blob is None:
        blob = render(spoken, lang, voice, emotion)
    tts_ms = 1000 * (time.perf_counter() - start)
    result = align(blob, spoken, lang, cache)
    return dict(
        result,
        version=1,
        source=source,
        voice=voice if source != "upload" else None,
        text=text,
        spoken_text=spoken,
        language=lang,
        tts_ms=tts_ms,
        status="ready",
    ), blob
