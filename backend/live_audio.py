"""Per-turn microphone preview. Final MediaRecorder file is always authoritative."""

import asyncio
import io
import os
import time
import wave
from collections.abc import Callable
from contextlib import suppress
from typing import TYPE_CHECKING

import httpx
import numpy as np

if TYPE_CHECKING:
    from .anticipate import EarlyFinal


def as_wav(pcm: bytes, rate: int) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as f:
        f.setparams((1, 2, rate, 0, "NONE", ""))
        f.writeframes(pcm)
    return out.getvalue()


def _setting(name, default, low, high):
    try:
        value = int(os.getenv("GNM_PREVIEW_" + name, ""))
    except ValueError:
        return default
    return value if low <= value <= high else default


class Preview:
    # One request per recording at a time; coalesce frames, never queue old windows.
    _FAST_MAX_DELAY = 1.6

    def __init__(self, client, send, fast=None, *, early=None, turn_model=None):
        profile = os.getenv("GNM_PREVIEW_PROFILE", "").strip().lower()
        self.fast = profile == "fast" if fast is None else bool(fast)
        # 700 ms rounded up to 800 ms with 200 ms blocks. Preserve that GPU
        # budget with finer frames so previews don't queue ahead of final ASR.
        cadence = 800 if early and turn_model else 700
        self.first = _setting("FIRST_MS", cadence, 600, 1500) / 1000
        self.step = _setting("STEP_MS", cadence if early else 500, 400, 1500) / 1000
        self.min_rms = _setting("RMS", 32, 8, 2048)
        self.client, self.send = client, send
        self.samples = bytearray()
        self.count = self.sent = 0
        self.last = 0.0
        self.task = None
        self.prior = ""
        self.revision = None
        self.early: EarlyFinal | None = early
        self.turn_model = turn_model if self.fast and early else None
        self.turn_task = None
        self.scored_voice = 0
        self.repeat = None
        self.observe: Callable[[str, float], None] | None = None
        self._closed = False
        self._fast_submitted = False
        self._backoff = 0

    def feed(self, pcm):
        if (
            not 0 < len(pcm) <= 16000
            or len(pcm) % 2
            or self.count + len(pcm) > 62 * 32000
        ):
            raise ValueError("Invalid preview frame")
        self.samples.extend(pcm)
        del self.samples[:-320000]
        self.count += len(pcm)
        if self.early:
            previous = self.early.task
            self.early.feed(pcm)
            if self.turn_model and len(pcm) == 1280 and self.count <= 320000:
                voice = self.early.voiced
                if (
                    voice > self.scored_voice
                    and self.count - voice >= 480 * 32
                    and (not self.turn_task or self.turn_task.done())
                ):
                    self.scored_voice = voice
                    self.turn_task = asyncio.create_task(
                        self._hint(bytes(self.samples[-256000:]), voice, self.count)
                    )
            shared = self.early.task
            if self.fast and shared:
                # The full decoder and previews run on the same GPU worker.
                # Mirror the pause result instead of queueing a second decode.
                if shared is not previous:
                    if self.task:
                        self.task.cancel()
                    self.sent = self.count
                    self.last = time.monotonic()
                    self.task = asyncio.create_task(
                        self.decode(
                            self.early.prefix, self.count / 32000, shared=shared
                        )
                    )
                    self.task.add_done_callback(self._fast_done)
                return
        if self.fast:
            self._feed_fast()
            return
        if (
            self.count - self.sent < 32000
            or time.monotonic() - self.last < 0.92
            or (self.task and not self.task.done())
        ):
            return
        if (
            np.max(
                np.abs(np.frombuffer(self.samples[-32000:], dtype="<i2").astype("i4"))
            )
            < 8
        ):
            return
        self.last = time.monotonic()
        self.sent = self.count
        self.task = asyncio.create_task(self.decode())

    async def _hint(self, pcm, voice, end):
        if self.turn_model is None:
            return
        try:
            score = await asyncio.to_thread(self.turn_model.score, pcm)
            if (
                score is not None
                and 0 <= score <= 1
                and not self._closed
                and self.early
                and self.early.voiced == voice
            ):
                await self.send("turn.hint", probability=score, audio_end=end / 32000)
        except Exception:
            # A missed hint must not delay the final WAV or break captions.
            self.turn_model = None

    def _fast_delay(self):
        base = self.step if self._fast_submitted else self.first
        return min(self._FAST_MAX_DELAY, base * (1.5**self._backoff))

    def _energy_gate(self):
        values = np.frombuffer(
            self.samples[-min(32000, self.count - self.sent) :], dtype="<i2"
        ).astype("i4")
        if not len(values):
            return False
        peak = int(np.max(np.abs(values)))
        if peak < 8:
            return False
        rms = float(np.sqrt(np.mean(values.astype(np.float64) ** 2)))
        return rms >= self.min_rms

    def _feed_fast(self):
        self._maybe_fast_schedule()

    def _maybe_fast_schedule(self):
        if self._closed or self.task is not None or (self.early and self.early.pausing):
            return False
        delay = self._fast_delay()
        minimum = self.step if self._fast_submitted else self.first
        if self.count - self.sent < int(32000 * minimum):
            return False
        now = time.monotonic()
        if self._fast_submitted and now - self.last < delay:
            return False
        if not self._energy_gate():
            return False
        snapshot = bytes(self.samples)
        end = self.count / 32000
        self.last = now
        self.sent = self.count
        self._fast_submitted = True
        self.task = asyncio.create_task(self.decode(snapshot, end, preview=True))
        self.task.add_done_callback(self._fast_done)
        return True

    def _fast_done(self, task):
        if self.task is task:
            self.task = None
        if self._closed:
            return
        try:
            produced = task.result()
        except asyncio.CancelledError:
            return
        except Exception:
            produced = False
        slow = time.monotonic() - self.last > self._fast_delay() * 1.25
        self._backoff = 0 if produced and not slow else min(self._backoff + 1, 3)
        if self.count > self.sent:
            self._maybe_fast_schedule()

    async def decode(self, snapshot=None, end=None, preview=False, shared=None):
        try:
            info = None
            if snapshot is None:
                snapshot = bytes(self.samples)
                end = self.count / 32000
            # A small local model can handle previews without changing final STT.
            if shared is not None:
                # Closing captions must not cancel the authoritative WAV check.
                text, info = await asyncio.shield(shared)
                if (
                    not text
                    or self._closed
                    or not self.early
                    or self.early.task is not shared
                ):
                    return False
            elif os.getenv("GNM_WHISPER_MODEL") or (
                self.fast and preview and os.getenv("GNM_PREVIEW_WHISPER_MODEL")
            ):
                from .portable import recognize, recognize_pcm, asr_info
                asr_info.set(None)

                if self.fast and preview:
                    text = await recognize_pcm(snapshot, 16000, priority="preview")
                else:
                    text = await recognize(as_wav(snapshot, 16000), priority="preview")
                info = asr_info.get()
            else:
                r = await self.client.post(
                    "/api/stt",
                    content=as_wav(snapshot, 16000),
                    headers={"content-type": "audio/wav"},
                    timeout=5,
                )
                if r.status_code != 200:
                    return False
                text = r.json()["text"].strip()
            if self._closed:
                return False
            if self.revision and info and len(snapshot)==round(end*32000):
                text, info = self.revision.compare(snapshot, text, info)
            if self.observe and not self._closed:
                self.observe(text, end)
            if text and (text != self.prior or shared is not None):
                self.prior = text
                await self.send(
                    "transcription.partial", text=text[-450:], audio_end=end,
                    **(info if self.revision and info else {})
                )
                return True
            if text and self.repeat and not self._closed:
                return bool(self.repeat(text[-450:], end))
            return False
        except (
            httpx.HTTPError,
            ValueError,
            KeyError,
            RuntimeError,
            OSError,
            ImportError,
        ):
            # Preview is best effort. Final recognition is independent.
            return False

    async def close(self):
        self._closed = True
        if self.turn_task:
            self.turn_task.cancel()
            with suppress(asyncio.CancelledError):
                await self.turn_task
        if self.task:
            self.task.cancel()
            with suppress(asyncio.CancelledError):
                await self.task
        self.samples.clear()
