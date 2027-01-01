"""Private, per-socket bridge to Ani Classic. No global command broadcasts."""

import asyncio
import io
import json
import os
import re
import subprocess
import time
import uuid
import wave
from concurrent.futures import ThreadPoolExecutor
from contextlib import aclosing, suppress
from typing import Literal

import httpx
import numpy as np
from fastapi import HTTPException, WebSocketDisconnect
from pydantic import Field, ValidationError

from . import anticipate, fast_voice, portable, smart_turn
from . import conversation_memory as memory
from . import personal_memory
from . import classifier, polystrata, reactions, speech_api, web_lookup
from .alignment import spoken_form
from .control import Strict
from .live_audio import Preview, as_wav
from .player_profile import Temperament
from .speaker import Ticket
from .speech_api import VOICES, create, stream_fr


class Performance(Strict):
    emotion: Literal[
        "neutral",
        "happy",
        "amused",
        "sad",
        "concerned",
        "curious",
        "surprised",
        "thoughtful",
        "attentive",
        "angry",
    ] = "neutral"
    intensity: float = Field(default=0.39, ge=0, le=0.7)
    gaze: Literal["camera", "away"] = "camera"
    head_motion: Literal["natural", "small_nod"] = "natural"
    speaking_style: Literal["neutral", "warm", "soft"] = "neutral"


_TONE = {
    "gentle": (
        "Réponds avec douceur. Reprends un détail concret de ce que tu viens d’entendre "
        "plutôt qu’une formule de réconfort toute faite."
    ),
    "playful": (
        "Si le sujet est léger, rebondis sur un détail avec une pointe de malice, "
        "sans moquerie et dans la langue demandée. Face à une inquiétude, réponds "
        "avec tact, sans plaisanterie ni injonction."
    ),
    "reserved": (
        "Dans un échange personnel, réponds en une seule phrase courte, sans question "
        "de relance ni exclamation. Reste sur un détail confié par la personne, "
        "sans lui prêter une intention ni proposer d’explication non demandée. "
        "Développe si la demande l’exige."
    ),
}


class Command(Strict):
    seq: int = Field(gt=0)
    pcm_bytes: int | None = Field(default=None, gt=0, le=320000, multiple_of=1280)
    stream: bool = False
    recover: bool = False
    fast_voice: bool = False
    fish_expression: bool = False
    reactions: bool = False
    type: Literal[
        "client.ready",
        "avatar.select",
        "user.speech.started",
        "user.speech.ended",
        "user.message",
        "interrupt",
        "playback",
        "state",
        "expression",
    ]
    text: str = Field(default="", max_length=4000)
    language: Literal["fr", "en", "ru"] = "fr"
    locale: str = Field(default="",max_length=35)
    reply_language: Literal["auto", "fr", "en"] | None = None
    voice: str = Field(default=VOICES[0], max_length=128)
    provider: Literal["ani", "polystrata"] = "ani"
    web: Literal["auto", "manual", "off"] = "auto"
    model: str | None = Field(default=None, max_length=150)
    tts_engine: str = Field(default="", max_length=32)
    persona: str = Field(default="", max_length=1600)
    temperament: Temperament = "balanced"
    conversation_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    memory_device: str | None = Field(
        default=None, pattern=r"^[0-9a-f]{64}$", repr=False
    )
    avatar: str = Field(default="", max_length=32)
    status: Literal["playing", "paused", "ended", "error"] = "ended"
    state: Literal[
        "idle", "thinking", "listening", "reacting", "speaking", "interrupted"
    ] = "idle"
    performance: Performance | None = None
    utterance_id: str = Field(default="", max_length=40)

    @property
    def delivery(self) -> str:
        persona = self.persona.strip()
        tone = _TONE.get(self.temperament)
        if not tone:
            return persona
        return f"{persona}\nÀ rôle inchangé : {tone}" if persona else tone


def segments(text, lang="fr"):
    # Respect complete utterances; only exceed one clip on long answers.
    if len(text) > 4000:
        raise ValueError("Answer too long for speech")
    text = spoken_form(text, lang)
    if not any(ch.isalpha() for ch in text):
        return []
    parts = []
    # Limit opportunities for autoregressive drift. Prefer a clause break
    # and keep enough text on both sides for pronunciation and prosody.
    while len(text) > 150:
        end = min(150, len(text) - 36)
        cuts = [
            m.end() for m in re.finditer(r"[.!?…;:,]\s+", text[:end]) if m.end() >= 65
        ]
        i = cuts[-1] if cuts else text.rfind(" ", 0, end)
        if i < 1:
            # Keep long indivisible words intact within the original bound.
            i = text.find(" ", end, 261)
            if i < 0 and len(text) <= 260:
                break
        if i < 1:
            raise ValueError("Cannot segment text")
        parts.append(text[:i].strip())
        text = text[i:].strip()
    if text:
        parts.append(text)
    parts = [part for part in parts if any(ch.isalpha() for ch in part)]
    if len(parts) > 64:
        raise ValueError("Too many clips")
    return parts


# Keep contiguous Han and kana together: Japanese words may mix both scripts.
_QUOTE = re.compile(
    r"(?P<cjk>[\u3041-\u30ff\u3400-\u9fff々]+(?:[ 、。，！？・]+[\u3041-\u30ff\u3400-\u9fff々]+)*)"
    r"|(?P<ko>[가-힣]+(?:[ ]+[가-힣]+)*)"
    r"|(?P<ru>[А-Яа-яЁё]+(?:[ ,'-]+[А-Яа-яЁё]+)*)"
)
_KANA = re.compile(r"[ぁ-ゖァ-ヺ]")


def speech_runs(text, language):
    """Route non-Latin quotes independently, preserving the original reply for display."""
    if len(text) > 4000:
        raise ValueError("Answer too long for speech")
    # Sanitize the entire phrase before splitting; never resurrect a URL or fenced text.
    text = spoken_form(text, language)
    runs = []

    def append(lang, part):
        part = part.lstrip(' "«»“”—–:、').rstrip(" «»“”—–")
        part = re.sub(r"[\U0001F300-\U0001FAFF\uFE0F\u200D]+", " ", part).strip()
        if lang in ("ja", "zh", "ko"):
            # A script without spaces still needs bounded synthesis requests.
            while len(part) > 60:
                cut = max(
                    (i + 1 for i, c in enumerate(part[:60]) if c in "、。，！？ "),
                    default=60,
                )
                append(lang, part[:cut])
                part = part[cut:].lstrip()
        runs.extend((lang, piece) for piece in segments(part, lang))

    start = 0
    for match in _QUOTE.finditer(text):
        lang = match.lastgroup
        if lang == "cjk":
            lang = "ja" if _KANA.search(match.group()) else "zh"
        if lang == language:
            continue
        append(language, text[start : match.start()])
        start = match.end()
        while start < len(text) and text[start] in "。！？、，!?.,…":
            start += 1
        append(lang, text[match.start() : start])
    append(language, text[start:])
    return runs


def performance(d):
    emotion = {"annoyed": "angry", "shy": "amused"}.get(
        d.get("emotion"), d.get("emotion", "neutral")
    )
    try:
        return Performance(
            emotion=emotion, speaking_style="warm" if emotion == "happy" else "neutral"
        )
    except ValidationError:
        return Performance()


def prepare_opening(c, event):
    if not (c.fast_voice and c.tts_engine == "qwen" and c.language == "fr"):
        return None
    chunks = speech_runs(event["text"].strip(), c.language)
    if chunks and chunks[0][0] == "fr" and len(chunks[0][1]) <= 150:
        return fast_voice.QwenOpening(chunks[0][1], c.voice, performance(event).emotion)
    return None


# Only on Ani's empty 422. Keep VAD on: never force Whisper to invent text on silence.
mic_worker = ThreadPoolExecutor(1, thread_name_prefix="mic-recovery")


def recover_quiet(audio: bytes, mime: str) -> bytes | None:
    fmt = {
        "audio/mp4": "mov",
        "audio/webm": "matroska",
        "audio/ogg": "ogg",
        "audio/wav": "wav",
    }.get(mime)
    if not fmt:
        return None
    try:
        pcm = subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-loglevel",
                "error",
                "-protocol_whitelist",
                "pipe",
                "-f",
                fmt,
                "-threads",
                "1",
                "-i",
                "pipe:0",
                "-t",
                "62",
                "-vn",
                "-ac",
                "1",
                "-ar",
                "16000",
                "-f",
                "s16le",
                "pipe:1",
            ],
            input=audio,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=5,
            check=True,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    x = np.frombuffer(pcm, dtype="<i2").astype(np.float32)
    if len(x) < 4000 or len(x) >= 62 * 16000:
        return None
    x -= x.mean()
    peak = float(np.abs(x).max())
    if peak <= 2:
        raise ValueError("No microphone signal. Check your input device and try again.")
    if peak < 8 or peak > 2200:
        return None
    # Require variation between 20 ms frames, not a steady noise floor or a click.
    frames = x[: len(x) // 320 * 320].reshape(-1, 320)
    energy = np.sqrt(np.mean(frames**2, axis=1))
    quiet, loud = np.percentile(energy, [15, 95])
    if loud < 2 or loud < quiet * 2.5 or np.count_nonzero(energy >= loud * 0.45) < 5:
        return None
    out = io.BytesIO()
    with wave.open(out, "wb") as f:
        f.setparams((1, 2, 16000, 0, "NONE", ""))
        f.writeframes((x * min(64, 10000 / peak)).astype("<i2").tobytes())
    return out.getvalue()


async def transcribe(client, audio, mime):
    async def attempt(blob, kind):
        portable.asr_info.set(None)
        if os.getenv("GNM_VULKAN_FINAL") == "1" and portable.vulkan_preview_enabled():
            text = await portable.recognize_vulkan_final(blob)
            # A voiced, short upload can decode empty at full context. Retry
            # the same complete WAV once with the pause decoder, never a caption.
            info = portable.asr_info.get() or {}
            if (text == "" and blob is audio and kind == "audio/wav"
                    and len(blob) <= 128044 and info.get("asr_raw")
                    and 0.25 <= info.get("asr_seconds", 0) <= 1.6):
                text = await portable.recognize_vulkan_final(blob, early=True)
                if text:
                    portable.asr_info.set(dict(portable.asr_info.get() or {}, short_retry=True))
            if text is not None:
                return text
        if os.getenv("GNM_WHISPER_MODEL"):
            from .portable import recognize

            return await recognize(blob)
        r = await client.post("/api/stt", content=blob, headers={"content-type": kind})
        if r.status_code == 422:
            return ""
        r.raise_for_status()
        return r.json()["text"].strip()

    text = await attempt(audio, mime)
    if not text:
        boosted = await asyncio.get_running_loop().run_in_executor(
            mic_worker, recover_quiet, audio, mime
        )
        if boosted:
            text = await attempt(boosted, "audio/wav")
    if not text:
        raise ValueError(
            "No speech detected. Wait for the microphone to start, then speak closer to it."
        )
    return text


async def ani_events(client, payload):
    async with client.stream("POST", "/api/chat/stream", json=payload) as r:
        r.raise_for_status()
        async for line in r.aiter_lines():
            if line:
                yield json.loads(line)


async def web_notice(message):
    # Use the normal voice/viseme queue without handing a failed search to
    # another agent or asking a model to guess the missing facts.
    yield dict(type="complete", reply=message, speech=message, model=None)


async def conversation(ws):
    if os.getenv("GNM_ENABLE_ANI") != "1" and ws.url.hostname != "127.0.0.1":
        return await ws.close(code=1008)
    await ws.accept()
    seq = last = turn = 0
    job = None
    avatar = handle = None
    from .language_turn import VoicePrior
    voice_prior = VoicePrior()
    last_source = None
    transient = {}
    last_search = None
    key = None
    pending = set()
    stream_enabled = False
    recovery_enabled = False
    tx = asyncio.Lock()
    generation = 0
    listener = engine = None
    preview = draft = early = revision = None
    audio_config = None
    async with httpx.AsyncClient(
        base_url="http://127.0.0.1:8787", trust_env=False, timeout=140
    ) as client:

        async def send(kind, *, guard=None, **data):
            nonlocal seq
            async with tx:
                if guard is not None and guard != (turn, generation):
                    return
                if kind == "listener.reaction" and (
                    not listener or not listener.fresh(data["revision"], data["phase"])
                ):
                    return
                seq += 1
                await ws.send_json(dict(type=kind, seq=seq, turn=turn, **data))

        def sender():
            stamp = turn, generation

            async def emit(kind, **data):
                await send(kind, guard=stamp, **data)

            return emit

        def invalidate():
            nonlocal generation, listener
            generation += 1
            if listener:
                listener.close()
            listener = None

        def drop():
            nonlocal draft, early
            if early:
                early.discard()
                early = None
            if draft:
                draft.discard()
                draft = None

        async def cancel():
            nonlocal job, key, audio_config, preview, engine
            invalidate()
            drop()
            if preview:
                await preview.close()
                preview = None
            pending.clear()
            audio_config = None
            engine = None
            if job:
                job.cancel()
                with suppress(
                    asyncio.CancelledError, RuntimeError, WebSocketDisconnect
                ):
                    await job
                job = None
            if key:
                with suppress(httpx.HTTPError):
                    await client.post("/api/cancel", json={"turn_key": key}, timeout=2)
                key = None

        async def run(c, audio, send):
            nonlocal key, listener, last_search, last_source, voice_prior
            start = time.perf_counter()
            stage = "Whisper" if audio else "Ani"
            tickets = []
            opening = None
            captured_turn = turn
            from .language_turn import local_enabled
            quick = local_enabled()
            checkpoint = revision
            attempted = bool(draft and draft.attempts)
            web_turn = False
            reserved = None

            def elapsed():
                return round(1000 * (time.perf_counter() - start))

            try:
                text = c.text.strip()
                remote = speech_api.select_engine(c.tts_engine, c.voice)
                if audio:
                    portable.asr_info.set(None)
                    text = (
                        await early.take(audio)
                        if early and c.fast_voice and c.text == "audio/wav"
                        else None
                    )
                    info=portable.asr_info.get() or {}
                    if not text or (info.get('early_asr') and info.get('asr_raw') and
                            (info['asr_seconds']<1.4 or info['asr_raw']!=info['asr_language'] or info['asr_confidence']<.78)):
                        text = await transcribe(client, audio, c.text)
                    elif quick and info.get('early_asr') and info.get('asr_language') == 'en':
                        from .perform import needs_review
                        if needs_review(text):
                            # Full context, same WAV; never infer an action from a typo.
                            text = await transcribe(client, audio, c.text)
                    # A partial must not replace a revised final in local routing.
                    if checkpoint and portable.asr_info.get() and not quick:
                        text, decision = checkpoint.finish(audio, text, portable.asr_info.get())
                        portable.asr_info.set(decision)
                    evidence = portable.asr_info.get() or {}
                    if (os.getenv('GNM_PERFORM') == '1' and c.text == 'audio/wav'
                            and evidence.get('asr_language') == 'fr'):
                        from .perform import review_audio, retry_hint
                        correction = await review_audio(audio, text)
                        if captured_turn != turn:
                            return
                        if correction:
                            portable.asr_info.set(dict(evidence, gesture_review=True, original_asr=text))
                            text = correction
                        elif hint := retry_hint(text):
                            portable.asr_info.set(dict(evidence, gesture_hint=hint))
                    await send(
                        "transcription.completed",
                        text=text,
                        elapsed_ms=elapsed(),
                        **(
                            portable.asr_info.get()
                            or {
                                "asr": "Local"
                                if os.getenv("GNM_WHISPER_MODEL")
                                else "Bridge"
                            }
                        ),
                    )
                if not text:
                    raise ValueError("No speech")
                if os.getenv('GNM_LANGUAGE_TURN')=='1' and c.language!='ru':
                    from .language_turn import choose
                    detected=(portable.asr_info.get() or {}).get('asr_language') if audio else None
                    pref=c.reply_language or (c.language if 'language' in c.model_fields_set else 'auto')
                    context = last_source or 'fr'
                    if audio and quick and pref == 'auto':
                        from .language_turn import spoken_context
                        context = spoken_context(text, detected, context)
                    source, reply=await choose(client,text,detected,pref,context)
                    if captured_turn != turn: return
                    if not remote and reply=='tr':
                        raise ValueError('Turkish speech requires a compatible remote voice.')
                    if draft and anticipate.guarded() and (
                            source != draft.cfg.language or reply != draft.cfg.language
                            or detected not in (None, draft.cfg.language)
                            or (draft.cfg.language == 'en' and detected != 'en')):
                        drop()
                    if audio and quick and pref == 'auto':
                        voice_prior.confirm(last_source, source, reply)
                    else:
                        voice_prior = VoicePrior()
                    last_source = reply if quick and pref == 'auto' else source
                    c=c.model_copy(update={'language':reply})
                    await send('conversation.language',source=source,reply=reply)
                if engine:
                    listener = reactions.Listener(engine, send, c.language)
                    listener.offer(text, 0.0, final=True)
                endpoint = polystrata.endpoint()
                poly = bool(endpoint) or c.provider == "polystrata"
                fast = c.fast_voice and (remote or c.language == "fr")
                if fast and not (
                    stream_enabled
                    and poly
                    and not os.getenv("GNM_HERMES_PYTHON")
                    and (
                        (c.tts_engine == "qwen" and not remote and c.language == "fr")
                        or (
                            c.tts_engine == "fish"
                            and remote
                            and speech_api.REMOTE_TTS == speech_api.FISH
                        )
                    )
                ):
                    raise ValueError("Live voice unavailable for this route")
                single_fish = fast and remote
                expressive = single_fish and c.fish_expression and c.language in ("fr","en","ru")
                provider = (
                    ("portable", endpoint, os.getenv("GNM_LLM_MODEL"))
                    if endpoint
                    else c.provider
                )
                stage = "PolyStrata" if poly else "Ani"
                await send("assistant.thinking", provider=c.provider)
                query, notice = web_lookup.resolve(text, c.web, c.language if c.language in ("fr","en","ru") else "en")
                previous_search, last_search = last_search, None
                if (
                    previous_search
                    and c.web != "off"
                    and web_lookup.repeat_request(text)
                    and start - previous_search[0] < 120
                    and previous_search[1] == (c.web, c.language)
                ):
                    # Repeat only previously submitted public terms, never history.
                    query, notice = previous_search[2], None
                    text = query[1]
                web_turn = bool(query or notice)
                if draft and not draft.matches(c, text, web_turn):
                    drop()
                hits = []
                if notice:
                    await send("assistant.web.unavailable", message=notice)
                elif query:
                    kind, terms = query
                    await send("assistant.web.started", kind_of_search=kind)
                    try:
                        async with asyncio.timeout(8):
                            hits = await web_lookup.lookup(kind, terms, c.language)
                    except Exception:
                        # Isolate third-party failures. CancelledError propagates.
                        hits = []
                    last_search = (time.perf_counter(), (c.web, c.language), query)
                    if hits:
                        await send(
                            "assistant.web.sources",
                            sources=[
                                {"title": hit["title"], "url": hit["url"]}
                                for hit in hits
                            ],
                        )
                    else:
                        notice = {
                            "fr": "Je n’ai pas pu vérifier cette information. Tu peux préciser ta question ?",
                            "en": "I couldn’t verify that. Could you clarify your question?",
                            "ru": "Не удалось проверить информацию. Уточни вопрос, пожалуйста.",
                        }[c.language if c.language in ("fr","en","ru") else "en"]
                        await send("assistant.web.unavailable", message=notice)
                # Search turns must not read or pollute a private dialogue.
                book = thread = None
                if handle and not web_turn:
                    if not c.memory_device:
                        thread = memory.scope(avatar, handle, provider)
                    elif poly and personal_memory.available():
                        book = await asyncio.to_thread(
                            personal_memory.snapshot, c.memory_device, avatar
                        )
                        if book:
                            thread = book.thread(handle, provider)
                if thread:
                    if thread in memory.active:
                        raise ValueError(
                            "Conversation busy in another tab. Try again shortly."
                        )
                    memory.active.add(thread)
                    reserved = thread
                    stage = "Conversation storage"
                    session, history = await asyncio.to_thread(memory.load, thread)
                    stage = "PolyStrata" if poly else "Ani"
                else:
                    session, history = (
                        (None, [])
                        if web_turn or c.memory_device
                        else transient.get(provider, (None, []))
                    )
                gesture = None
                if (avatar and not web_turn and endpoint and endpoint == polystrata.turn_endpoint()
                        and os.getenv('GNM_PERFORM') == '1' and not os.getenv('GNM_HERMES_PYTHON')):
                    from .perform import decide, CAT, spoken_order
                    # Only the final transcript may enter the tool router. Fail closed
                    # on ambiguous routing, including errors that normally return None.
                    passed = object()
                    if captured_turn != turn:
                        return
                    order = text
                    if audio and quick and c.type == 'user.speech.ended':
                        from .perform import final_smile_order
                        order = final_smile_order(text, evidence)
                    elif audio and not quick:
                        order = spoken_order(text)
                    result = await decide(client, order, on_pass=passed) if draft else await decide(client, order)
                    if captured_turn != turn:
                        return
                    if result is not passed:
                        drop()
                    if result and result is not passed:
                        call_id, gesture = result
                        await send('assistant.perform', avatar=avatar, action=gesture,
                                   tool='avatar_perform', call_id=call_id,
                                   model='local' if call_id.startswith('local_') else os.environ['GNM_LLM_MODEL'])
                        if gesture == 'kiss':
                            # No response tokens or synthesized audio until release.
                            await asyncio.sleep(CAT[gesture]['ms']/1000 + .12)
                elif draft and anticipate.guarded():
                    drop()
                answer = None
                started = False
                payload = dict(
                    # Ani accepts free text, not arbitrary system prompts or profile names.
                    message=(
                        f"[Persona de l’avatar — rôle et style de réponse : {c.delivery}]\n\n{text}"
                        if c.delivery
                        else text
                    ),
                    profile="default",
                    session_id=session,
                    turn_id=turn,
                    model=c.model,
                )
                live = fast or (stream_enabled and (c.language == "fr" or (
                    os.getenv('GNM_LANGUAGE_TURN')=='1' and c.language=='en' and not remote)))
                direction = None
                recover = recovery_enabled and live
                skipped = 0
                phrases = asyncio.Queue(maxsize=4)
                count = chars = 0
                # Limit outstanding WAVs, not just active HTTP calls. A fast
                # second result must not trigger the rest of a paid response.
                window = asyncio.BoundedSemaphore(speech_api.REMOTE_PARALLEL)
                failure = None

                previous = ""

                async def prefetch(chunk, language, meta, ticket):
                    nonlocal failure
                    await window.acquire()
                    async with speech_api.remote_slots:
                        if failure is not None:
                            return failure
                        try:
                            return await speech_api.prepare_remote(
                                chunk,
                                language,
                                c.voice,
                                ticket.style() if ticket else meta.emotion,
                            )
                        except Exception as exc:
                            # Surface errors in order, never ahead of a valid clip.
                            failure = exc
                            return exc

                async def enqueue(text, meta):
                    nonlocal count, chars, legacy_total, previous
                    nonlocal direction
                    chunks = speech_runs(text.strip(), c.language)
                    if single_fish and chunks:
                        # Short monolingual Fish replies: one synthesis across phrases.
                        whole = spoken_form(text, c.language)
                        if (
                            len(whole) <= 500
                            and all(lang == c.language for lang, _ in chunks)
                            and " ".join(p for _, p in chunks) == whole
                        ):
                            chunks = [(c.language, whole)]
                        else:
                            direction = None
                    if not live:
                        legacy_total = len(chunks)
                    for language, chunk in chunks:
                        chars += len(chunk)
                        if chars > 4000 or count >= 64:
                            raise ValueError("Answer too long for speech")
                        request = None
                        ticket = (
                            Ticket(engine, language, chunk, previous, meta)
                            if engine
                            else None
                        )
                        if ticket:
                            tickets.append(ticket)
                            previous = ticket.text[-150:]
                        if remote and not fast:
                            request = group.create_task(
                                prefetch(chunk, language, meta, ticket)
                            )
                        await phrases.put(
                            (count, chunk, language, meta, request, ticket)
                        )
                        count += 1

                async def synthesize():
                    nonlocal skipped
                    while (item := await phrases.get()) is not None:
                        i, chunk, language, meta, request, ticket = item
                        if i == 0:
                            await send(
                                "assistant.emotion",
                                performance=meta.model_dump(),
                                text=answer["reply"] if answer else chunk,
                            )
                        prepared = await request if request is not None else None
                        if ticket:
                            meta = meta.model_copy(update={"emotion": ticket.style()})
                        if isinstance(prepared, Exception):
                            if isinstance(
                                prepared,
                                (OSError, httpx.HTTPError, subprocess.SubprocessError),
                            ):
                                raise HTTPException(
                                    503, "Remote TTS unavailable"
                                ) from prepared
                            raise prepared
                        progressive = fast and (remote or language == "fr")
                        if progressive:
                            # Keep the first measured visemes expressive without
                            # waiting for alignment or speculating about word times.
                            async def announce(kind, **data):
                                if (
                                    ticket
                                    and kind == "assistant.audio.chunk"
                                    and data["offset"] == 0
                                ):
                                    data["expression"] = fast_voice.opening(
                                        direction,
                                        ticket,
                                        captured_turn,
                                        i,
                                        data["utterance_id"],
                                    )
                                await send(kind, **data)

                            args = (chunk, language, c.voice, meta.emotion, announce)
                            clip = None
                            if i == 0 and opening and not remote:
                                clip = await opening.play(*args)
                            if clip is None:
                                clip = await fast_voice.synthesize(*args, i, direction)
                        elif live:
                            clip = await stream_fr(
                                chunk,
                                c.voice,
                                meta.emotion,
                                send,
                                i,
                                recover=recover,
                                language=language,
                                prepared=prepared,
                            )
                            if clip is None:
                                if ticket:
                                    ticket.cancel()
                                if request is not None:
                                    window.release()
                                skipped += 1
                                continue
                        else:
                            assert answer is not None
                            clip = await create(
                                chunk,
                                language,
                                c.voice,
                                meta.emotion,
                                original=answer["reply"],
                                blob=prepared[0] if prepared else None,
                                streamed=(str(uuid.uuid4()), prepared[1])
                                if prepared
                                else None,
                            )
                        if listener:
                            listener.close()
                        uid = clip["utterance_id"]
                        if not fast:
                            pending.add(uid)
                        await send(
                            "assistant.audio.ready",
                            utterance_id=uid,
                            timeline_url=clip["timeline_url"],
                            audio_url=clip["audio_url"],
                            segment=i,
                            elapsed_ms=elapsed(),
                            tts_ms=clip["tts_ms"],
                            align_ms=clip["align_ms"],
                            **({"progressive": True} if progressive else {}),
                            **(
                                dict(
                                    expression=fast_voice.expression(
                                        direction, language, clip, captured_turn, i
                                    )
                                )
                                if direction and engine
                                else dict(
                                    expression=ticket.plan(captured_turn, i, clip)
                                )
                                if ticket
                                else {}
                            ),
                            **(
                                dict(timeline=clip, performance=meta.model_dump())
                                if live
                                else dict(
                                    total=legacy_total,
                                    **(
                                        dict(performance=meta.model_dump())
                                        if ticket
                                        else {}
                                    ),
                                )
                            ),
                        )
                        if request is not None:
                            window.release()

                # Both adapters stream filtered phrases, never raw deltas.
                legacy_total = 0
                try:
                    async with asyncio.TaskGroup() as group:
                        group.create_task(synthesize())
                        source = (
                            web_notice(notice)
                            if notice
                            else polystrata.events(
                                client,
                                text,
                                c.language,
                                history if poly else [],
                                sources=hits,
                                persona=c.delivery,
                                **(
                                    {"memories": book.context}
                                    if book and book.context
                                    else {}
                                ),
                                **({"fast_voice": True} if fast else {}),
                                **({"fish_expression": True} if expressive else {}),
                                **({'gesture':gesture} if gesture else {}),
                                web=c.web,
                                ani_model=None
                                if poly
                                else c.model or "ani-gemma4:latest",
                            )
                            if poly or hits
                            else ani_events(client, payload)
                        )
                        if draft and c.language == draft.cfg.language and draft.before == history and draft.book == book:
                            source = draft.confirmed(source, history, text)
                        else:
                            drop()
                        model_at = time.perf_counter()
                        async with aclosing(source):
                            async for event in source:
                                kind = event["type"]
                                if kind == "start":
                                    key = event["turn_key"]
                                if (
                                    kind in ("delta", "speech", "complete")
                                    and not started
                                ):
                                    reused = (
                                        draft is not None and "draft_first_ms" in event
                                    )
                                    at = (
                                        draft.request_at
                                        if reused
                                        else getattr(draft, "retry_at", model_at)
                                    )
                                    first_ms = (
                                        event["draft_first_ms"]
                                        if reused
                                        else round((time.perf_counter() - at) * 1000)
                                    )
                                    await send(
                                        "assistant.response.started",
                                        elapsed_ms=elapsed(),
                                        draft_status="reused"
                                        if reused
                                        else "discarded"
                                        if attempted
                                        else "none",
                                        model_at_ms=round((at - start) * 1000),
                                        model_first_ms=first_ms,
                                    )
                                    started = True
                                if kind == "error":
                                    raise ValueError(
                                        "Ani: check local gateway and model"
                                    )
                                if (
                                    live
                                    and not single_fish
                                    and kind == "speech"
                                    and event["text"].strip()
                                ):
                                    if draft and draft.opening and count == 0:
                                        opening, draft.opening = draft.opening, None
                                    await enqueue(event["text"], performance(event))
                                if kind == "complete":
                                    answer = event
                                    direction = (
                                        event.get("direction") if expressive else None
                                    )
                                    if not poly and not web_turn:
                                        session = event["session_id"]
                                    key = None
                                    if not web_turn:
                                        if thread:
                                            stage = "Conversation storage"
                                            # A disconnect cannot cancel a running SQLite write.
                                            checkpoint = asyncio.create_task(
                                                asyncio.to_thread(
                                                    book.save if book else memory.save,
                                                    thread,
                                                    session,
                                                    history,
                                                )
                                            )
                                            checkpoint.add_done_callback(
                                                lambda _: memory.active.discard(thread)
                                            )
                                            reserved = None
                                            await asyncio.shield(checkpoint)
                                            if book:
                                                personal_memory.schedule(
                                                    book,
                                                    text,
                                                    answer.get("model"),
                                                    history,
                                                )
                                        elif not c.memory_device:
                                            transient[provider] = session, history
                                    break
                        if not answer:
                            raise ValueError("No final reply")
                        if single_fish:
                            await enqueue(answer["speech"], performance(answer))
                        if stream_enabled or engine:
                            await send(
                                "assistant.response.completed",
                                provider=c.provider,
                                model=answer.get("model", c.model),
                                text=answer["reply"],
                                reply_language=c.language,
                                **(
                                    {"caption": direction.caption}
                                    if direction and direction.caption != direction.text
                                    else {}
                                ),
                                elapsed_ms=elapsed(),
                            )
                        stage = "TTS"
                        if count == 0 and not single_fish:
                            await enqueue(answer["speech"], performance(answer))
                        if not count:
                            raise ValueError("No spoken content")
                        await phrases.put(None)
                except ExceptionGroup as errors:
                    raise errors.exceptions[0]
                if live or engine:
                    await send(
                        "assistant.audio.completed",
                        total=count,
                        skipped=skipped,
                        elapsed_ms=elapsed(),
                    )
            except Exception as exc:
                with suppress(RuntimeError, WebSocketDisconnect):
                    await send(
                        "conversation.error",
                        **({"scope": "web_turn"} if web_turn else {}),
                        message=str(exc.detail)
                        if isinstance(exc, HTTPException)
                        else str(exc)[:155]
                        if type(exc) is ValueError
                        else stage + " unavailable",
                    )
            finally:
                drop()
                if opening:
                    opening.discard()
                if reserved:
                    memory.active.discard(reserved)
                for ticket in tickets:
                    ticket.cancel()

        try:
            while True:
                packet = await ws.receive()
                if packet["type"] == "websocket.disconnect":
                    break
                if packet.get("bytes") is not None:
                    blob = packet["bytes"]
                    if preview:
                        try:
                            preview.feed(blob)
                            if draft:
                                draft.feed(blob)
                        except ValueError:
                            await cancel()
                            await send("conversation.error", message="Invalid preview")
                        continue
                    cfg = audio_config
                    audio_config = None
                    if not cfg or not 40 < len(blob) <= 6000000:
                        if cfg:
                            drop()
                        await send("conversation.error", message="Invalid capture")
                        continue
                    job = asyncio.create_task(run(cfg, blob, sender()))
                    continue
                raw = packet.get("text", "")
                try:
                    if len(raw) > 10000:
                        raise ValueError()
                    c = Command.model_validate_json(raw)
                except ValueError:
                    await send("conversation.error", message="Invalid command")
                    continue
                if c.seq <= last:
                    await send("obsolete")
                    continue
                last = c.seq
                if c.type == "client.ready":
                    stream_enabled = c.stream
                    recovery_enabled = c.recover
                    await send(
                        "conversation.started",
                        voices=VOICES,
                        tts_engines=speech_api.engines(),
                        conversation_protocol=1,
                        personal_memory=personal_memory.available(),
                        fast_voice=not bool(os.getenv("GNM_HERMES_PYTHON")),
                        preview_hz=16000,
                        smart_turn=smart_turn.model is not None
                        and os.getenv("GNM_VULKAN_FINAL") == "1"
                        and portable.vulkan_preview_enabled()
                        and os.getenv("GNM_PREVIEW_PROFILE") != "classic",
                        pcm_hz=24000,
                        reaction_protocol=1,
                        reaction_engine=getattr(
                            classifier.get_classifier(), "engine", "off"
                        ),
                    )
                elif c.type == "interrupt":
                    await cancel()
                    turn += 1
                    await send("assistant.interrupted")
                elif c.type == "avatar.select":
                    if not re.fullmatch("[a-f0-9]{32}", c.avatar):
                        await send("conversation.error", message="Invalid avatar")
                        continue
                    await cancel()
                    turn += 1
                    transient.clear()
                    last_search = None
                    avatar, handle = c.avatar, c.conversation_id
                    last_source = None
                    voice_prior = VoicePrior()
                    await send("avatar.selected", avatar=c.avatar)
                elif c.type in ("user.message", "user.speech.started"):
                    await cancel()
                    turn += 1
                    from .short_turn import locale_code
                    from .revision import Revision
                    revision = Revision() if os.getenv('GNM_LANGUAGE_TURN')=='1' else None
                    if not last_source:
                        last_source=locale_code(c.locale) or 'fr'
                    explicit=c.reply_language if c.reply_language is not None else (c.language if 'language' in c.model_fields_set else None)
                    from .language_turn import local_enabled
                    hint = locale_code(explicit) or last_source
                    if (c.type == 'user.speech.started' and explicit == 'auto'
                            and revision and local_enabled()):
                        hint = voice_prior.hint(c.locale, last_source)
                    portable.asr_hint.set(hint)
                    engine = classifier.get_classifier() if c.reactions else None
                    emit = sender()
                    if c.type == "user.message":
                        job = asyncio.create_task(run(c, None, emit))
                    else:
                        if c.stream:
                            if c.fast_voice and stream_enabled:
                                fast_voice.warmup()
                            # Keep captions and Smart Turn, not tentative semantic gestures.
                            if engine and not anticipate.guarded():
                                listener = reactions.Listener(engine, emit, c.language)

                            async def partial(
                                kind, callback=emit, target=listener, **data
                            ):
                                await callback(kind, **data)
                                if target and kind == "transcription.partial":
                                    target.offer(data["text"], data["audio_end"])

                            if (
                                c.fast_voice
                                and c.language == "fr"
                                and stream_enabled
                                and os.getenv("GNM_VULKAN_FINAL") == "1"
                                and portable.vulkan_preview_enabled()
                            ):
                                early = anticipate.EarlyFinal()
                            preview = Preview(
                                client,
                                partial,
                                fast=bool(engine or c.fast_voice)
                                and os.getenv("GNM_PREVIEW_PROFILE") != "classic",
                                early=early,
                                turn_model=smart_turn.model,
                            )
                            preview.revision = revision
                            if (anticipate.route(c) and portable.asr_hint.get() == "fr"
                                    and (not anticipate.guarded() or (avatar and c.language == "fr" and not c.memory_device))):
                                draft = anticipate.Draft(
                                    client,
                                    c,
                                    avatar,
                                    handle,
                                    transient,
                                    prepare=prepare_opening
                                    if stream_enabled
                                    and os.getenv("GNM_ANTICIPATE_QWEN") == "1"
                                    else None,
                                )
                                preview.observe = draft.offer
                            if listener and listener.horizon:
                                preview.repeat = listener.offer
                        await send(c.type)
                elif c.type == "user.speech.ended":
                    invalidate()
                    capture = None
                    if preview:
                        # The ordered WebSocket already carried every frame, including
                        # the last one. Never promote a truncated sliding window.
                        if (
                            c.pcm_bytes is not None
                            and c.fast_voice
                            and c.language == "fr"
                            and c.text == "audio/wav"
                            and early
                            and smart_turn.model is not None
                            and c.pcm_bytes == preview.count == len(preview.samples)
                        ):
                            capture = as_wav(bytes(preview.samples), 16000)
                        await preview.close()
                        preview = None
                    if c.text not in (
                        "audio/webm",
                        "audio/ogg",
                        "audio/mp4",
                        "audio/wav",
                    ) or (job and not job.done()):
                        if not job or job.done():
                            drop()
                        await send(
                            "conversation.error",
                            message="Invalid capture type or order",
                        )
                        continue
                    if c.pcm_bytes is not None:
                        audio_config = None
                        if not capture:
                            drop()
                            await send(
                                "conversation.error", message="Incomplete PCM capture"
                            )
                            continue
                        await send(c.type)
                        job = asyncio.create_task(run(c, capture, sender()))
                    else:
                        audio_config = c
                        await send(c.type)
                elif c.type == "state":
                    await send("conversation.state", state=c.state)
                elif c.type == "expression" and c.performance:
                    await send(
                        "assistant.emotion", performance=c.performance.model_dump()
                    )
                elif c.type == "playback" and c.utterance_id in pending:
                    if c.status in ("ended", "error"):
                        pending.remove(c.utterance_id)
                    kind = {
                        "playing": "assistant.speech.started",
                        "paused": "assistant.speech.paused",
                        "ended": "assistant.speech.ended",
                        "error": "conversation.error",
                    }[c.status]
                    await send(kind, utterance_id=c.utterance_id)
                else:
                    await send("obsolete")
        except (RuntimeError, WebSocketDisconnect):
            pass
        finally:
            await cancel()