"""Per-turn microphone preview. Final MediaRecorder file is always authoritative."""

import asyncio
import os
import io
import time
import wave
from contextlib import suppress
import httpx
import numpy as np


def as_wav(pcm: bytes, rate: int) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as f:
        f.setparams((1, 2, rate, 0, "NONE", ""))
        f.writeframes(pcm)
    return out.getvalue()


class Preview:
    # One request per recording at a time; coalesce frames, never queue old windows.
    def __init__(self, client, send):
        self.client, self.send = client, send
        self.samples = bytearray()
        self.count = self.sent = 0
        self.last = 0.0
        self.task = None
        self.prior = ""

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

    async def decode(self):
        try:
            end = self.count / 32000
            if os.getenv("GNM_WHISPER_MODEL"):
                from .portable import recognize

                text = await recognize(as_wav(bytes(self.samples), 16000))
            else:
                r = await self.client.post(
                    "/api/stt",
                    content=as_wav(bytes(self.samples), 16000),
                    headers={"content-type": "audio/wav"},
                    timeout=5,
                )
                if r.status_code != 200:
                    return
                text = r.json()["text"].strip()
            if text and text != self.prior:
                self.prior = text
                await self.send(
                    "transcription.partial", text=text[-450:], audio_end=end
                )
        except (httpx.HTTPError, ValueError, KeyError, RuntimeError, OSError):
            # Preview is best effort. Never submit speculative text to the LLM.
            return

    async def close(self):
        if self.task:
            self.task.cancel()
            with suppress(asyncio.CancelledError):
                await self.task
        self.samples.clear()
