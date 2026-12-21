"""Bounded local speech worker. No implicit broadcasts or history listing."""

import asyncio
import os
import base64
import io
import wave
import logging
from .alignment import AlignmentRejected, normalize
from .live_audio import as_wav
import time
import uuid
import subprocess
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from deploy.tts import ELEVEN, FISH, MISTRAL, OPENAI
from . import voice as synthesis
from .voice import use_remote, speakers
from collections import OrderedDict
from threading import Lock, BoundedSemaphore
from typing import Annotated, Literal
from fastapi import APIRouter, Form, HTTPException, UploadFile, Response, Request
import httpx
from .voice import (
    SPEECH_URL,
    french_request,
    fetch_remote,
    make,
    render,
    REMOTE_TTS,
    VOICES,
    STYLE,
    ROOT,
)
from .articulation import timeline

router = APIRouter(prefix="/api/v1/speech")
worker = ThreadPoolExecutor(1, thread_name_prefix="voice")
slots = BoundedSemaphore(3)
clips = OrderedDict()
lock = Lock()
cache = ROOT / "evidence/alignments"


def engines():
    # First entry is the default for legacy clients and the Lab. Only expose
    # server-configured routes; never return endpoints or provider credentials.
    items = []
    default_remote = bool(REMOTE_TTS) and os.getenv("GNM_TTS_DEFAULT") != "qwen"
    if not default_remote or os.getenv("GNM_QWEN_URL"):
        items.append(
            dict(id="qwen", label="Qwen · local", voices=synthesis.QWEN_VOICES)
        )
    if REMOTE_TTS:
        code, label = {
            FISH: ("fish", "Fish Audio"),
            ELEVEN: ("elevenlabs", "ElevenLabs"),
            MISTRAL: ("mistral", "Mistral Voxtral"),
            OPENAI: ("openai", "OpenAI"),
        }.get(REMOTE_TTS, ("remote", "Speech API"))
        names = tuple(synthesis.FISH_VOICES) or synthesis.REMOTE_VOICES or VOICES
        items.insert(
            0 if default_remote else len(items),
            dict(id=code, label=label, voices=names),
        )
    return items


def select_engine(engine, speaker):
    routes = engines()
    route = (
        next((x for x in routes if x["id"] == engine), None) if engine else routes[0]
    )
    if not route or speaker not in route["voices"]:
        raise ValueError("Invalid voice or TTS engine")
    synthesis.selected_route.set((route["id"] != "qwen", route["voices"]))
    return route["id"] != "qwen"


def trim():
    while clips and (
        len(clips) > 16 or clips[next(iter(clips))][0] < time.monotonic() - 1800
    ):
        clips.popitem(last=False)


def produce(text, language, voice, emotion, blob, original, streamed=None):
    if voice not in speakers() or emotion not in STYLE:
        raise ValueError("Unknown voice or style")
    data, wav = make(text, language, voice, emotion, cache, blob)
    if streamed:
        # A good opening can mask a long stretch unrelated to the requested
        # text. Use existing CTC peaks before publishing audio, even on cache hits.
        # This is a mismatch heuristic, not language detection.
        # A tiny CLI quote running to the full 96-frame limit can contain
        # unrelated speech even when its opening aligned. Retry before playback.
        if (
            not use_remote(REMOTE_TTS)
            and language != "fr"
            and len(text) <= 8
            and data["duration"] >= 96 * 0.08
        ):
            raise AlignmentRejected("Short quote reached decoder limit")
        scores = [p["confidence"] for p in data["phonemes"]]
        window = 20
        if language == "fr" and any(
            sum(scores[i : i + window]) < window * 0.12
            for i in range(len(scores) - window + 1)
        ):
            raise AlignmentRejected("Transcript mismatch within synthesized phrase")
        key, tts_ms = streamed
        data.update(
            voice=voice,
            source="remote" if use_remote(REMOTE_TTS) else "qwen",
            tts_ms=tts_ms,
        )
    else:
        key = str(uuid.uuid4())
    url = "/api/v1/speech/" + key
    data.update(
        utterance_id=key,
        visemes=timeline(data),
        audio_url=url + ".wav",
        timeline_url=url + ".json",
        emotion=emotion,
        text=original or text,
    )
    with lock:
        clips[key] = (time.monotonic(), data, wav)
        trim()
    for f in sorted(cache.glob("*.ctc"), key=lambda f: f.stat().st_mtime, reverse=True)[
        128:
    ]:
        f.unlink(missing_ok=True)
    return data


async def create(
    text,
    language="fr",
    voice=VOICES[0],
    emotion="neutral",
    blob=None,
    original=None,
    *,
    streamed=None,
):
    if not slots.acquire(False):
        raise HTTPException(429, "Speech worker busy")
    task = worker.submit(
        copy_context().run,
        produce,
        text,
        language,
        voice,
        emotion,
        blob,
        original,
        streamed,
    )
    task.add_done_callback(lambda _: slots.release())
    try:
        return await asyncio.wrap_future(task)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except (httpx.HTTPError, OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(
            503, "TTS or alignment unavailable. Check services and model files."
        ) from exc


@router.get("")
def options():
    return dict(
        voices=VOICES,
        tts_engines=engines(),
        styles=list(STYLE),
        languages=["fr", "en", "ru"],
    )


@router.post("")
async def submit(
    text: Annotated[str, Form(min_length=1, max_length=950)],
    language: Annotated[Literal["fr", "en", "ru"], Form()] = "fr",
    voice: Annotated[str, Form()] = VOICES[0],
    emotion: Annotated[str, Form()] = "neutral",
    audio: UploadFile | None = None,
):
    return await create(
        text, language, voice, emotion, await audio.read(12000001) if audio else None
    )


@router.get("/{key}.wav")
@router.get("/{key}.json")
def asset(key: uuid.UUID, request: Request):
    with lock:
        trim()
        entry = clips.get(str(key))
    if not entry:
        raise HTTPException(404, "Utterance expired")
    return (
        Response(entry[2], media_type="audio/wav")
        if request.url.path.endswith(".wav")
        else entry[1]
    )


# Limit simultaneous requests to the shared, serial French model. Cancellation
# closes the upstream HTTP stream instead of leaving a whole reply in its queue.
stream_slots = BoundedSemaphore(2)
# All conversation sockets in the Studio process share the same provider quota.
REMOTE_PARALLEL = 1 if os.getenv("GNM_TTS_PARALLEL") == "1" else 2
remote_slots = asyncio.BoundedSemaphore(REMOTE_PARALLEL)


async def prepare_remote(text, language, voice, emotion):
    if voice not in speakers() or emotion not in STYLE:
        raise ValueError("Unknown speaker or style")
    spoken = normalize(text, language)
    start = time.perf_counter()
    blob = await fetch_remote(spoken, voice)
    return blob, (time.perf_counter() - start) * 1000


async def stream_fr(
    text, voice, emotion, send, segment, *, recover=False, language="fr", prepared=None
):
    # Never commit unaligned PCM. The client must explicitly support clearing
    # one attempt without flushing previously validated or playing phrases.
    # Never repeat a potentially billable remote request.
    for attempt in range(1 if use_remote(REMOTE_TTS) else 2):
        key = str(uuid.uuid4())
        try:
            if prepared is not None:
                return await _publish_wav(
                    text, language, voice, emotion, send, segment, key, *prepared
                )
            if use_remote(REMOTE_TTS) or language != "fr":
                return await _quote_attempt(
                    text, language, voice, emotion, send, segment, key, attempt
                )
            return await _stream_attempt(
                text, voice, emotion, send, segment, key, attempt
            )
        except HTTPException as exc:
            if not recover or not isinstance(exc.__cause__, AlignmentRejected):
                raise
            logging.getLogger(__name__).warning(
                "Alignment rejected: segment=%d attempt=%d chars=%d reason=%s",
                segment,
                attempt + 1,
                len(text),
                exc.__cause__,
            )
            if attempt == 0 and not use_remote(REMOTE_TTS):
                await send("assistant.audio.retry", segment=segment, utterance_id=key)
            else:
                await send(
                    "assistant.audio.skipped",
                    segment=segment,
                    utterance_id=key,
                    text=text,
                )
    return None


def quote_input(spoken, language):
    # Each quote is a standalone CLI request. A trailing comma asks Qwen to
    # continue; short Japanese exclamations can also run to the token limit.
    if spoken.endswith((",", "，", "、")) or (
        language == "ja" and len(spoken) <= 8 and spoken.endswith(("！", "!"))
    ):
        return spoken.rstrip(",，、！!") + ("。" if language in ("zh", "ja") else ".")
    return spoken


async def _quote_attempt(text, language, voice, emotion, send, segment, key, attempt):
    # Remote APIs and local non-French quotes return a full WAV per passage.
    spoken = normalize(text, language)
    if not slots.acquire(False):
        raise HTTPException(429, "Speech worker busy")
    start = time.perf_counter()
    task = worker.submit(
        copy_context().run,
        render,
        spoken if use_remote(REMOTE_TTS) else quote_input(spoken, language),
        language,
        voice,
        "neutral" if attempt else emotion,
    )
    task.add_done_callback(lambda _: slots.release())
    blob = await asyncio.wrap_future(task)
    elapsed = (time.perf_counter() - start) * 1000
    return await _publish_wav(
        text, language, voice, emotion, send, segment, key, blob, elapsed
    )


async def _publish_wav(
    text, language, voice, emotion, send, segment, key, blob, elapsed
):
    with wave.open(io.BytesIO(blob)) as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (
            24000,
            1,
            2,
        ):
            raise ValueError("Expected mono 24 kHz PCM")
        if not 3600 <= wav.getnframes() <= 45 * 24000:
            raise ValueError("Invalid speech duration")
        pcm = wav.readframes(wav.getnframes())
        if len(pcm) != 2 * wav.getnframes():
            raise ValueError("Incomplete speech recording")
    # The Player discards a rejected attempt by its current PCM id. Send those
    # exact samples before alignment, but only allow playback on audio.ready.
    for offset in range(0, len(pcm), 48000):
        await send(
            "assistant.audio.chunk",
            utterance_id=key,
            segment=segment,
            offset=offset,
            sample_rate=24000,
            pcm=base64.b64encode(pcm[offset : offset + 48000]).decode("ascii"),
        )
    return await create(text, language, voice, emotion, blob, streamed=(key, elapsed))


async def _stream_attempt(text, voice, emotion, send, segment, key, attempt):
    if voice not in speakers() or emotion not in STYLE:
        raise ValueError("Unknown voice or style")
    spoken = normalize(text, "fr")
    pcm = bytearray()
    payload = french_request(spoken, voice, emotion, "pcm", retry=bool(attempt))
    if not stream_slots.acquire(False):
        raise HTTPException(429, "Qwen is busy")
    start = time.perf_counter()
    try:
        async with (
            httpx.AsyncClient(trust_env=False, timeout=35) as client,
            client.stream("POST", SPEECH_URL, json=payload) as r,
        ):
            r.raise_for_status()
            if r.headers.get("content-type", "").split(";")[0] != "audio/pcm":
                raise ValueError("Qwen PCM stream unavailable")
            async for buf in r.aiter_bytes():
                if len(pcm) + len(buf) > 48_000 * 48:
                    raise ValueError("Qwen stream too long")
                await send(
                    "assistant.audio.chunk",
                    utterance_id=key,
                    segment=segment,
                    offset=len(pcm),
                    sample_rate=24000,
                    pcm=base64.b64encode(buf).decode("ascii"),
                )
                pcm.extend(buf)
    finally:
        stream_slots.release()
    if not pcm or len(pcm) % 2:
        raise ValueError("Incomplete Qwen stream")
    elapsed = (time.perf_counter() - start) * 1000
    return await create(
        text, "fr", voice, emotion, as_wav(bytes(pcm), 24000), streamed=(key, elapsed)
    )
