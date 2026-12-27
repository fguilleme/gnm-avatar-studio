"""Opt-in Player playback: PCM first, acoustic preview and final alignment later."""

import asyncio
import base64
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore

import httpx
import numpy as np
from . import alignment, speech_api, voice, speaker
from .articulation import timeline
from .live_audio import as_wav
from .classifier import Decision
from .fish_direction import LABELS, TONES

RATE = 24000
_pool = ThreadPoolExecutor(1, thread_name_prefix="voice-preview")
_warming = None
_speculation = BoundedSemaphore(1)


class QwenOpening:
    """One local stream per draft. Stop at the first PCM until the turn owns it."""

    def __init__(self, text, selected, emotion):
        self.args = (text, "fr", selected, emotion)
        self.ready = asyncio.get_running_loop().create_future()
        self.sent = False
        self.deadline = None
        self.task = asyncio.create_task(self._run())

    async def _hold(self, kind, **data):
        send = await self.ready
        self.sent = True
        await send(kind, **data)

    async def _run(self):
        if not _speculation.acquire(False):
            return None
        try:
            # Set the route in this task only, even when Fish is the default.
            if voice.SPEECH_URL != "http://127.0.0.1:15003/v1/audio/speech":
                return None
            if speech_api.select_engine("qwen", self.args[2]):
                return None
            async with asyncio.timeout(None if self.ready.done() else 2) as deadline:
                self.deadline = deadline
                return await synthesize(*self.args, self._hold, 0, None)
        except Exception:
            if self.sent:
                raise  # Never replay a stream that may have reached the device.
            return None
        finally:
            _speculation.release()

    def discard(self):
        self.task.cancel()

    async def play(self, text, language, selected, emotion, send):
        if self.args != (text, language, selected, emotion) or (
            self.deadline and self.deadline.expired()
        ):
            self.discard()
            # Cancellation only schedules cleanup. Let the stream release its
            # slot before the confirmed voice tries to acquire it again.
            await asyncio.gather(self.task, return_exceptions=True)
            return None
        if self.task.done():
            return None
        self.ready.set_result(send)
        if self.deadline:
            self.deadline.reschedule(None)
        return await self.task


def warmup():
    # Load the existing CPU aligner during microphone capture, never on
    # the event loop or in parallel with another preview initialization.
    global _warming
    if _warming is None or (_warming.done() and _warming.exception()):
        _warming = _pool.submit(preview, bytes(16000), "fr", 0)


class LivePCM:
    """Trim only the outer padding. Preserve pauses inside an utterance."""

    def __init__(self):
        self.raw = bytearray()
        self.start = None
        self.sent = self.last = 0

    def feed(self, block):
        previous = len(self.raw) // 2 * 2
        if len(self.raw) + len(block) > 48000 * 45:
            raise ValueError("Voice too long")
        self.raw.extend(block)
        end = len(self.raw) // 2 * 2
        samples = np.frombuffer(self.raw[previous:end], dtype="<i2").astype("i4")
        hits = np.flatnonzero(np.abs(samples) >= 50)
        if hits.size:
            if self.start is None:
                self.start = self.sent = max(0, previous + 2 * int(hits[0]) - 3840)
            self.last = previous + 2 * (int(hits[-1]) + 1)
        if self.start is None:
            return b""
        # Keep 80 ms of onset and 160 ms of trailing room tone. If the
        # speaker continues, release all held silence before the next word.
        begin = self.sent
        self.sent = min(end, self.last + 7680)
        return self.raw[begin : self.sent]

    def finish(self):
        if len(self.raw) % 2 or self.start is None or self.sent - self.start < 7200:
            raise ValueError("Incomplete PCM")
        return bytes(self.raw[self.start : self.sent])


def directed_parts(direction, language):
    return [(alignment.normalize(s, language), tag) for tag, s in direction.parts]


def delivery(tag):
    return Decision(
        tone=TONES.get(tag, "neutral"),
        labels=(LABELS[tag],) if tag in LABELS else (),
        uncertain=False,
        confidence=1.0,
        intensity=0.52 if tag else 0.18,
    )


def opening(direction, ticket, turn, segment, uid):
    if direction:
        d = delivery(direction.parts[0][0])
        face, strength = speaker.speaker_face(d), d.intensity
    else:
        face, strength = ticket.pick()
    return dict(
        turn=turn,
        segment=segment,
        utterance_id=uid,
        attitude=face,
        intensity=strength,
        accents=[],
    )


def expression(direction, language, clip, turn, index):
    parts = [(s, delivery(tag)) for s, tag in directed_parts(direction, language)]
    first = parts[0][1]
    return dict(
        turn=turn,
        segment=index,
        utterance_id=clip["utterance_id"],
        attitude=speaker.speaker_face(first),
        intensity=first.intensity,
        accents=speaker.aligned(parts, clip),
    )


def preview(pcm, language, offset):
    """CTC peaks from actual synthesized audio; no text-based timing guesses."""
    from scipy.signal import resample_poly

    model = alignment.network()
    symbols = {i: s for s, i in alignment.vocab().items()}
    x = resample_poly(np.frombuffer(pcm, dtype="<i2").astype("f") / 32768, 2, 3)
    x = ((x - x.mean()) / max(1e-6, x.std()))[None].astype("f")
    ids = model.run(None, {"input_values": x})[0][0].argmax(-1)
    peaks = [
        (i * 0.020 + 0.0125, symbols[int(k)])
        for i, k in enumerate(ids)
        if k > 3 and (not i or ids[i - 1] != k)
    ]
    duration = len(pcm) / (2 * RATE)
    phones = []
    for i, (center, symbol) in enumerate(peaks):
        left = (center + peaks[i - 1][0]) / 2 if i else 0
        right = (center + peaks[i + 1][0]) / 2 if i + 1 < len(peaks) else duration
        phones.append(
            {
                "start": max(left, center - 0.075),
                "end": min(right, center + 0.075),
                "symbol": symbol,
            }
        )
    frames = timeline({"phonemes": phones, "language": language, "duration": duration})
    for frame in frames:
        for k in ("start", "end"):
            frame[k] = round(frame[k] + offset / RATE, 6)
    return [v for v in frames if v["end"] > v["start"]]


async def stream(text, language, selected, emotion, send, segment, direction=None):
    # The validated turn owns the route. Streaming cannot be retried after
    # any samples have reached the device, including a failed alignment.
    if selected not in voice.speakers() or emotion not in voice.STYLE:
        raise ValueError("Invalid live voice")
    spoken = alignment.normalize(text, language)
    fish = voice.use_remote(voice.REMOTE_TTS)
    if fish:
        if voice.REMOTE_TTS != speech_api.FISH:
            raise ValueError("Unsupported live route")
        if direction:
            parts = directed_parts(direction, language)
            if " ".join(s for s, _ in parts) != spoken:
                raise ValueError("Speech mismatch")
            spoken = direction.speech(lambda s: alignment.normalize(s, language))
        endpoint, headers, payload, encoding = await asyncio.to_thread(
            voice._remote_request, spoken, selected
        )
        if encoding != "pcm":
            raise ValueError("Live PCM required")
    else:
        if language != "fr" or direction:
            raise ValueError("Unsupported local voice")
        endpoint, headers = voice.SPEECH_URL, {}
        payload = voice.french_request(spoken, selected, emotion, "pcm")
    key = str(uuid.uuid4())
    audio = LivePCM()
    pcm = bytearray()
    cursor = 0
    queue = asyncio.Queue(maxsize=3)

    async def animate():
        while True:
            block, offset = await queue.get()
            try:
                frames = await asyncio.get_running_loop().run_in_executor(
                    _pool, preview, block, language, offset
                )
            except Exception:
                continue  # Never block the audio or final alignment on a preview failure.
            if frames:
                await send(
                    "assistant.audio.visemes",
                    utterance_id=key,
                    segment=segment,
                    frames=frames,
                )

    task = asyncio.create_task(animate())
    start = time.perf_counter()
    try:
        async with (
            asyncio.timeout(45),
            httpx.AsyncClient(
                trust_env=False, timeout=35, follow_redirects=False
            ) as client,
            client.stream("POST", endpoint, json=payload, headers=headers) as response,
        ):
            voice._check_response(response, "pcm")
            if (
                not fish
                and response.headers.get("content-type", "").split(";")[0]
                != "audio/pcm"
            ):
                raise ValueError("Qwen PCM unavailable")
            emitted = 0
            async for data in response.aiter_bytes():
                pcm.extend(audio.feed(data))
                n = len(pcm) // 2
                while emitted < 2 * n:
                    end = min(2 * n, emitted + 48000)
                    await send(
                        "assistant.audio.chunk",
                        progressive=True,
                        utterance_id=key,
                        segment=segment,
                        offset=emitted,
                        sample_rate=RATE,
                        pcm=base64.b64encode(pcm[emitted:end]).decode("ascii"),
                    )
                    emitted = end
                while n - cursor >= 7680:
                    offset = max(0, cursor - 5760)
                    cursor = min(n, cursor + RATE)
                    if not queue.full():
                        queue.put_nowait((bytes(pcm[2 * offset : 2 * cursor]), offset))
        final = audio.finish()
        elapsed = (time.perf_counter() - start) * 1000
        return await speech_api.create(
            text,
            language,
            selected,
            emotion,
            as_wav(final, RATE),
            streamed=(key, elapsed),
        )
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


async def synthesize(text, language, selected, emotion, send, segment, direction):
    if voice.use_remote(voice.REMOTE_TTS):
        async with speech_api.remote_slots:
            return await stream(
                text, language, selected, emotion, send, segment, direction
            )
    if not speech_api.stream_slots.acquire(False):
        raise ValueError("Qwen is busy")
    try:
        return await stream(text, language, selected, emotion, send, segment)
    finally:
        speech_api.stream_slots.release()
