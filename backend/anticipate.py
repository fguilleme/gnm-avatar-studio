"""Disposable, local-only speech drafts. No playback, tools or memory writes."""

import asyncio
import os
import time
from contextlib import aclosing

import numpy as np

from . import conversation_memory as memory, polystrata, portable, web_lookup
from .live_audio import as_wav
from . import personal_memory


def last_voice(pcm, threshold=0.005):
    values = np.frombuffer(pcm, dtype="<i2").astype(np.float32)
    end = 0
    for start in range(0, len(values), 320):
        part = values[start : start + 320]
        if np.dot(part, part) > len(part) * (threshold * 32768) ** 2:
            end = start + len(part)
    return end


class EarlyFinal:
    """Start the full decoder during silence; never promote a sliding caption."""

    def __init__(self):
        self.adaptive = os.getenv('GNM_LOCAL_TURN') == '1'
        self.full_context = False
        self.samples = bytearray()
        self.voiced = self.attempts = 0
        self.task = None

    @property
    def pausing(self):
        # A rolling job, once running, cannot be preempted by a final job.
        # Reserve the worker while we confirm a possible pause.
        return self.task is not None or (
            self.attempts < 2 and 0 < self.voiced < len(self.samples) <= 320000
        )

    def discard(self):
        if self.task:
            self.task.cancel()
            self.task = None

    def feed(self, pcm):
        if len(self.samples) > 320000:
            return
        end = last_voice(pcm, 0.0035 if self.adaptive else 0.005)
        if end:
            self.discard()
            self.voiced = len(self.samples) + 2 * end
        self.samples.extend(pcm)
        # Fine frames expose brief gaps between syllables that 200 ms blocks
        # used to hide. Reserve the second attempt for a sustained pause.
        quiet_ms = 280 if self.attempts and len(pcm) == 1280 else 120
        if self.adaptive and len(pcm) == 1280:
            # Keep a full decode available after short inter-word gaps.
            quiet_ms = 400 if self.attempts else 220
            # Advance only the private decode, never the final. Compare the
            # last voiced 40 ms with the preceding 120 ms (no trailing zeros).
            if (self.voiced >= 32000 and not self.task and self.attempts < 2
                    and len(self.samples) - self.voiced >= 120 * 32):
                tail = np.frombuffer(self.samples, '<i2', count=2560,
                                     offset=self.voiced - 5120).astype(np.float32)
                prior, last = tail[:-640], tail[-640:]
                if np.dot(last, last) * 12 < np.dot(prior, prior):
                    quiet_ms = 240 if self.attempts else 120
        if len(self.samples) > 320000:
            self.discard()
        elif (
            self.voiced
            and not self.task
            and self.attempts < 2
            and len(self.samples) - self.voiced >= quiet_ms * 32
        ):
            self.attempts += 1
            self.prefix = bytes(self.samples)
            # Short utterances otherwise pay for two serial Whisper passes.
            # Run the ordinary full-context decoder privately during the hold.
            self.full_context = (self.adaptive and len(pcm) == 1280
                                 and self.voiced <= 2 * 32000)
            self.task = asyncio.create_task(self.decode())

    async def decode(self):
        try:
            text = await portable.recognize_vulkan_final(
                as_wav(self.prefix, 16000), early=not self.full_context
            )
            return text, portable.asr_info.get()
        except Exception:
            return None, None  # The complete upload remains authoritative.

    async def take(self, blob):
        if not self.task:
            return None
        try:
            pcm = blob[44:]
            if (
                len(pcm) % 2
                or not pcm.startswith(self.samples)
                or len(pcm) - len(self.prefix) > (64000 if self.adaptive else 32000)
                or as_wav(pcm, 16000) != blob
                or last_voice(pcm[len(self.prefix) :], 0.0035 if self.adaptive else 0.005)
            ):
                return None
            text, info = await self.task
            if text and info:
                portable.asr_info.set(dict(info, early_asr=not self.full_context))
                return text
        finally:
            self.discard()


def guarded():
    return os.getenv("GNM_PERFORM") == "1" and os.getenv("GNM_GUARDED_DRAFT") == "1"


def route(c):
    if (
        os.getenv("GNM_ANTICIPATE") != "1"
        or (os.getenv("GNM_PERFORM") == "1" and not guarded())
        or c.provider != "polystrata"
        or os.getenv("GNM_HERMES_PYTHON")
        or os.getenv("GNM_LLM_KEY")
        or not polystrata.turn_endpoint()
        or not os.getenv("GNM_LLM_MODEL")
    ):
        return None
    return ("portable", polystrata.endpoint(), os.environ["GNM_LLM_MODEL"])


def settings(c):
    return (
        c.language,
        c.web,
        c.delivery,
        c.model,
        c.fast_voice,
        c.tts_engine,
        c.fish_expression,
        c.memory_device,
        c.voice,
        c.reply_language,
    )


def comparable(text):
    # Only the space before a final ? or ! is typographic; keep the mark.
    if text.endswith(("?", "!")):
        return text[:-1].rstrip(" \u00a0\u202f") + text[-1]
    return text


class Draft:
    def __init__(self, client, c, avatar, handle, transient, prepare=None):
        # No synthesis or external requests while the gesture route is undecided.
        self.prepare = None if guarded() else prepare
        self.opening = None
        self.client, self.cfg = client, c
        self.initial = c
        self.provider = route(c)
        self.avatar, self.handle = avatar, handle
        self.book = None
        self.thread = memory.scope(avatar, handle, self.provider) if handle else None
        self.transient = transient
        self.count = self.voiced = self.end = self.attempts = 0
        self.text = ""
        self.task = None
        self.buffer = None
        self.before = None

    def discard(self):
        if self.opening:
            self.opening.discard()
            self.opening = None
        if self.task:
            self.task.cancel()
            self.task = None
        self.buffer = None

    def feed(self, pcm):
        # Read the same 20 ms windows as the Player, not elapsed network time.
        if end := last_voice(pcm, 0.0035 if os.getenv("GNM_LOCAL_TURN") == "1" else 0.005):
            self.voiced = self.count + end
            self.discard()
        self.count += len(pcm) // 2
        self.maybe_start()

    def offer(self, text, end):
        samples = round(end * 16000)
        if samples <= self.end:
            return
        self.end = samples
        if comparable(text) != comparable(self.text):
            self.discard()
            self.text = text
            self.cfg = self.initial
        self.maybe_start()

    def maybe_start(self):
        from .language_turn import local_enabled
        quick = local_enabled()
        if quick:
            from .perform import local_route
            if self.task or local_route(self.text) != 'pass':
                return
        if (
            self.task
            or self.attempts >= 2
            or not self.voiced
            or self.count - self.voiced < 6400
            or self.end < self.voiced
            or self.end > 160000
            or len(self.text) >= 450
            or len(self.text.split()) < (1 if quick else 3)
            or self.thread in memory.active
            or any(web_lookup.resolve(self.text, self.cfg.web, self.cfg.language))
        ):
            return
        # Prepare a private English draft only on a decisive local switch.
        # Never change the conversation locale or the authoritative request.
        self.cfg = self.initial
        if (quick and os.getenv('GNM_LANGUAGE_TURN') == '1'
                and self.cfg.reply_language == 'auto' and self.cfg.fast_voice
                and self.cfg.tts_engine == 'fish'):
            from .language_turn import local_choice
            if local_choice(self.text, None, 'auto', 'fr') == ('en', 'en'):
                self.cfg = self.cfg.model_copy(update={'language': 'en'})
        self.attempts += 1
        self.buffer = asyncio.Queue(maxsize=8)
        self.before = None
        self.failed = False
        self.deadline = asyncio.timeout(12)
        self.task = asyncio.create_task(
            self.generate(self.text, self.buffer, self.deadline)
        )

    async def generate(self, text, buffer, deadline):
        try:
            async with deadline:
                if self.cfg.memory_device:
                    self.book = await asyncio.to_thread(
                        personal_memory.snapshot, self.cfg.memory_device, self.avatar
                    )
                    if not self.book or not self.handle:
                        self.failed = True
                        return
                    self.thread = self.book.thread(self.handle, self.provider)
                _, previous = (
                    await asyncio.to_thread(memory.peek if guarded() else memory.load, self.thread)
                    if self.thread
                    else self.transient.get(self.provider, (None, []))
                )
                if (
                    self.buffer is not buffer
                    or self.thread in memory.active
                    or route(self.cfg) != self.provider
                ):
                    return
                self.before = list(previous)
                scratch = list(previous)
                self.request_at = time.perf_counter()
                first_ms = None
                stream = polystrata.events(
                    self.client,
                    text,
                    self.cfg.language,
                    scratch,
                    web=self.cfg.web,
                    persona=self.cfg.delivery,
                    **(
                        {"memories": self.book.context}
                        if self.book and self.book.context
                        else {}
                    ),
                    fast_voice=self.cfg.fast_voice,
                    fish_expression=self.cfg.fast_voice
                    and self.cfg.tts_engine == "fish"
                    and self.cfg.fish_expression,
                )
                first_speech = True
                async with aclosing(stream):
                    async for event in stream:
                        if event["type"] == "complete" and not event.get("model"):
                            break
                        if first_ms is None:
                            first_ms = round(
                                (time.perf_counter() - self.request_at) * 1000
                            )
                            event = dict(event, draft_first_ms=first_ms)
                        if event["type"] == "speech" and first_speech:
                            first_speech = False
                            if self.prepare and self.buffer is buffer:
                                self.opening = self.prepare(self.cfg, event)
                        await buffer.put((event, scratch))
                        if event["type"] == "complete":
                            return
        except Exception:
            pass  # Failure is private; never suppress the authoritative request.
        if self.buffer is buffer:
            self.failed = True
            await buffer.put(None)

    async def confirmed(self, normal, history, final):
        self.prepare = None
        # The normal HTTP stream timeout takes over once the final is accepted.
        if not self.task.done() and not self.deadline.expired():
            self.deadline.reschedule(None)
        spoken = False
        try:
            # Bound extra wait only until first content; do not time out a speaking turn.
            first = True
            while not self.failed:
                try:
                    async with asyncio.timeout(0.35 if first else None):
                        item = await self.buffer.get()
                except TimeoutError:
                    self.discard()
                    break
                first = False
                if item is None or self.failed:
                    break
                event, scratch = item
                if event["type"] == "complete":
                    # Persist the authoritative transcription, including its spacing.
                    scratch[-2] = dict(scratch[-2], content=final)
                    history[:] = scratch
                if event["type"] == "speech":
                    spoken = True
                yield event
                if event["type"] == "complete":
                    return
            if spoken:
                raise ValueError("PolyStrata: response interrupted")
            self.discard()
            self.retry_at = time.perf_counter()
            async with aclosing(normal):
                async for event in normal:
                    yield event
        finally:
            self.discard()

    def matches(self, c, text, query):
        return (
            self.task is not None
            and not query
            and comparable(self.text) == comparable(text)
            and route(c) == self.provider
            and settings(c) == settings(self.cfg)
        )