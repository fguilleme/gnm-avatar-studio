"""Isolate the optional agent and serialize local Whisper inference."""

import asyncio
import io
import wave
from contextvars import ContextVar
import itertools
import json
import os
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from queue import Empty, PriorityQueue

import numpy as np

# Keep one native worker, but order work before it enters the executor. A
# canceled asyncio task cannot interrupt decode() already running in the
# worker, so final work must be able to jump queued preview work.
worker = ThreadPoolExecutor(1, thread_name_prefix="studio-whisper")
_native_queue = PriorityQueue()
_native_sequence = itertools.count()
_dispatch_lock = threading.Lock()
_dispatching = False
_metrics_lock = threading.Lock()
_metrics = {
    "preview_submitted": 0,
    "final_submitted": 0,
    "preview_canceled": 0,
    "final_queue_wait_ms": 0.0,
    "final_queue_wait_max_ms": 0.0,
}


class _NativeRequest:
    def __init__(self, fn, args, loop, future, kind):
        self.fn = fn
        self.args = args
        self.loop = loop
        self.future = future
        self.kind = kind
        self.enqueued_at = time.monotonic()
        self.canceled = threading.Event()
        self.started = False
        self.canceled_recorded = False


def native_metrics():
    """Return queue metrics without exposing audio or transcription text."""
    with _metrics_lock:
        return dict(_metrics)


def _record_submission(kind):
    with _metrics_lock:
        _metrics[f"{kind}_submitted"] += 1


def _record_canceled(request):
    if request.kind != "preview":
        return
    with _metrics_lock:
        if request.canceled_recorded:
            return
        request.canceled_recorded = True
        _metrics["preview_canceled"] += 1


def _record_start(request):
    if request.kind != "final":
        return
    wait_ms = (time.monotonic() - request.enqueued_at) * 1000.0
    with _metrics_lock:
        _metrics["final_queue_wait_ms"] = wait_ms
        _metrics["final_queue_wait_max_ms"] = max(
            _metrics["final_queue_wait_max_ms"], wait_ms
        )


def _finish_request(request, result=None, error=None):
    if request.future.done():
        return
    if error is None:
        request.future.set_result(result)
    else:
        request.future.set_exception(error)


def _notify_request(request, result=None, error=None):
    try:
        request.loop.call_soon_threadsafe(_finish_request, request, result, error)
    except RuntimeError:
        # The event loop is already gone; there is no consumer left to notify.
        pass


def _drain_native_queue():
    global _dispatching
    while True:
        with _dispatch_lock:
            try:
                _priority, _sequence, request = _native_queue.get_nowait()
            except Empty:
                _dispatching = False
                return
        try:
            if request.canceled.is_set():
                _record_canceled(request)
                _notify_request(request, error=asyncio.CancelledError())
                continue
            request.started = True
            _record_start(request)
            try:
                result = request.fn(*request.args)
            except BaseException as exc:
                _notify_request(request, error=exc)
            else:
                _notify_request(request, result=result)
        finally:
            _native_queue.task_done()


def _enqueue(request, priority):
    global _dispatching
    with _dispatch_lock:
        _native_queue.put((priority, next(_native_sequence), request))
        if not _dispatching:
            _dispatching = True
            try:
                worker.submit(_drain_native_queue)
            except BaseException:
                _dispatching = False
                raise


async def _recognize(fn, blob, *, priority):
    if priority == "final":
        queue_priority, kind = 0, "final"
    elif priority == "preview":
        queue_priority, kind = 10, "preview"
    else:
        raise ValueError("priority must be 'final' or 'preview'")
    loop = asyncio.get_running_loop()
    future = loop.create_future()
    request = _NativeRequest(fn, (blob,), loop, future, kind)
    _record_submission(kind)
    _enqueue(request, queue_priority)
    try:
        return await future
    except asyncio.CancelledError:
        request.canceled.set()
        _record_canceled(request)
        raise


def whisper_path():
    return os.getenv("GNM_WHISPER_MODEL") or os.environ["GNM_PREVIEW_WHISPER_MODEL"]


@lru_cache(maxsize=1)
def whisper():
    from faster_whisper import WhisperModel

    device = os.environ.get("GNM_WHISPER_DEVICE", "cpu")
    return WhisperModel(
        whisper_path(),
        device=device,
        compute_type="int8" if device == "cpu" else "float16",
        cpu_threads=4,
    )


def check_whisper():
    """Force the lazy encoder/decoder without a microphone or a remote API."""
    if vulkan_preview_enabled() and os.getenv("GNM_VULKAN_FINAL") == "1":
        from .whisper_vulkan import decoder

        try:
            if decoder.decode(bytes(32000)) is None:
                raise RuntimeError(
                    "Vulkan preview probe failed; check the driver and GPU access"
                )
            print("Whisper preview inference OK: large-v3 Vulkan fr")
            if decoder.decode(bytes(32000), final=True) is None:
                raise RuntimeError(
                    "Vulkan final probe failed; check the driver and GPU access"
                )
            print("Whisper final inference OK: large-v3 Vulkan fr")
        finally:
            decoder.close()
        return
    model = whisper()
    segments, _ = model.transcribe(
        np.zeros(16000, dtype=np.float32),
        language="en",
        vad_filter=False,
        beam_size=1,
        max_new_tokens=8,
        temperature=0.0,
        condition_on_previous_text=False,
    )
    list(segments)
    if model.model.device != os.getenv("GNM_WHISPER_DEVICE", "cpu"):
        raise RuntimeError("Unexpected Whisper inference device")
    print("Whisper inference OK:", whisper_path(), model.model.device)
    if vulkan_preview_enabled():
        from .whisper_vulkan import decoder

        try:
            if decoder.decode(bytes(32000)) is None:
                raise RuntimeError(
                    "Vulkan preview probe failed; check the driver and GPU access"
                )
            print("Whisper preview inference OK: large-v3-turbo Q8_0 Vulkan fr")
        finally:
            decoder.close()


def whisper_gpu_required():
    return os.getenv("GNM_WHISPER_GPU_REQUIRED") == "1"


def _vulkan_gpu_error():
    return RuntimeError("Vulkan Whisper GPU unavailable; refusing CPU fallback")


def _transcribe(audio):
    segments, _ = whisper().transcribe(
        audio,
        language=None if os.getenv("GNM_WHISPER_LANGUAGE")=="auto" else os.getenv("GNM_WHISPER_LANGUAGE") or None,
        vad_filter=True,
        beam_size=2,
        condition_on_previous_text=False,
    )
    return "".join(s.text for s in segments).strip()


def _audio(blob):
    result = subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-protocol_whitelist",
            "pipe",
            "-i",
            "pipe:0",
            "-t",
            "64",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "f32le",
            "pipe:1",
        ],
        input=blob,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=8,
    )
    audio = np.frombuffer(result.stdout, dtype="<f4")
    if result.returncode:
        return np.empty(0, dtype=np.float32)
    if len(audio) > 16000 * 63:
        raise ValueError("Audio too long")
    return audio


def decode(blob):
    audio = _audio(blob)
    return _transcribe(audio) if len(audio) else ""


# Per-coroutine only: multiple sockets can finish in a different order.
asr_hint = ContextVar("asr_hint",default=None)
asr_info: ContextVar[dict | None] = ContextVar("asr_info", default=None)


def _voiced(pcm):
    from faster_whisper.vad import get_speech_timestamps

    samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
    return bool(get_speech_timestamps(samples, threshold=0.35))


def _final_pcm(blob):
    from .whisper_vulkan import MAX_FINAL

    pcm = None
    if blob.startswith(b"RIFF"):
        try:
            with wave.open(io.BytesIO(blob)) as wav:
                if wav.getparams()[:3] == (1, 2, 16000):
                    pcm = wav.readframes(MAX_FINAL // 2 + 1)
                    if len(pcm) != wav.getnframes() * 2:
                        raise ValueError("Incomplete or oversized WAV")
        except (wave.Error, EOFError):
            pass
    if pcm is None:
        pcm = np.clip(_audio(blob) * 32768, -32768, 32767).astype("<i2").tobytes()
    if len(pcm) > MAX_FINAL:
        raise ValueError("Audio too long")
    return pcm if pcm and _voiced(pcm) else b""


async def gesture_review(blob: bytes) -> str | None:
    """Use the same serialized GPU queue, without publishing new ASR metadata."""
    from .whisper_vulkan import decoder
    if not vulkan_preview_enabled() or not blob.startswith(b'RIFF'):
        return None
    pcm = await asyncio.to_thread(_final_pcm, blob)
    if not pcm or len(pcm) > 192000:
        return None
    return await _recognize(
        lambda data: decoder.decode(data, final=True, gesture=True, hint='fr'),
        pcm, priority='final',
    )


async def recognize_vulkan_final(blob, *, early=False):
    """Share the warmed preview context. None alone requests the old final route."""
    from .whisper_vulkan import decoder

    try:
        pcm = await asyncio.to_thread(_final_pcm, blob)
    except (ImportError, OSError, subprocess.TimeoutExpired) as error:
        if whisper_gpu_required():
            raise _vulkan_gpu_error() from error
        return None
    if not pcm:
        return ""
    queued = time.monotonic()

    hint=asr_hint.get()
    def run(data):
        wait = round((time.monotonic() - queued) * 1000)
        if hint:
            text=decoder.decode(data,final=True,early=early,hint=hint)
        elif early:
            text = decoder.decode(data, final=True, early=True)
        else:
            text = decoder.decode(data, final=True)
        return text, wait, getattr(decoder, "language", None), getattr(decoder,"evidence",{})

    text, wait, detected, evidence = await _recognize(run, pcm, priority="final")
    if text is None and whisper_gpu_required():
        raise _vulkan_gpu_error()
    if text is not None:
        profile = Path(os.environ["GNM_PREVIEW_VULKAN_DIR"]).name
        engine = "Large v3 · Vulkan" if profile == "large-v3" else "Vulkan"
        asr_info.set(dict(asr=engine, queue_ms=wait, **evidence, **({"asr_language":detected} if detected else {})))
    return text


def decode_pcm(blob, rate=16000):
    """Decode native signed 16-bit PCM without spawning FFmpeg."""
    if rate != 16000:
        raise ValueError("PCM rate must be 16000")
    if len(blob) % 2:
        raise ValueError("PCM must contain complete 16-bit samples")
    audio = np.frombuffer(blob, dtype="<i2").astype(np.float32) / 32768.0
    if not len(audio):
        return ""
    if len(audio) > 16000 * 63:
        raise ValueError("Audio too long")
    return _transcribe(audio)


async def recognize(blob, *, priority="final"):
    return await _recognize(decode, blob, priority=priority)


def vulkan_preview_enabled():
    return bool(
        os.getenv("GNM_PREVIEW_VULKAN_DIR")
        and os.getenv("GNM_WHISPER_LANGUAGE") in ("fr", "auto")
        and (
            (
                os.getenv("GNM_WHISPER_MODEL")
                and os.getenv("GNM_PREVIEW_PROFILE") == "vulkan"
            )
            or (
                not os.getenv("GNM_WHISPER_MODEL")
                and os.getenv("GNM_PREVIEW_WHISPER_MODEL")
            )
        )
        and os.getenv("GNM_PREVIEW_PROFILE") != "classic"
    )


def _preview_pcm(blob,hint=None):
    from .whisper_vulkan import decoder
    if hint and not _voiced(blob):
        return ""

    result = decoder.decode(blob,hint=hint) if hint else decoder.decode(blob)
    if result is None and whisper_gpu_required():
        raise _vulkan_gpu_error()
    return decode_pcm(blob) if result is None else result


async def recognize_pcm(blob, rate=16000, *, priority="preview"):
    if rate != 16000:
        raise ValueError("PCM rate must be 16000")
    fn = (
        _preview_pcm
        if priority == "preview" and vulkan_preview_enabled()
        else decode_pcm
    )
    if fn is _preview_pcm and asr_hint.get():
        hint = asr_hint.get()
        def measured(data):
            from .whisper_vulkan import decoder
            text = _preview_pcm(data, hint)
            return text, dict(getattr(decoder, 'evidence', {}), asr_language=getattr(decoder,'language',None))
        text, info = await _recognize(measured, blob, priority=priority)
        asr_info.set(info if text else None)
        return text
    return await _recognize(fn, blob, priority=priority)


async def agent_reply(url, body):
    script = Path(__file__).resolve().parents[1] / "deploy/hermes_turn.py"
    data = dict(
        url=url,
        key=os.getenv("GNM_LLM_KEY", ""),
        model=body["model"],
        messages=body["messages"],
    )
    with tempfile.TemporaryDirectory() as home:
        proc = await asyncio.create_subprocess_exec(
            os.environ["GNM_HERMES_PYTHON"],
            "-I",
            str(script),
            cwd=home,
            env={
                "HOME": home,
                "PATH": "/usr/bin:/bin",
                "HERMES_HOME": home + "/.hermes",
                "HERMES_RUNTIME_DIR": home + "/runtime",
                "TMPDIR": home,
            },
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            async with asyncio.timeout(100):
                out, _ = await proc.communicate(json.dumps(data).encode())
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
        if proc.returncode:
            raise ValueError(
                "Hermes could not generate a reply. Check the provider and model."
            )
        return json.loads(out)
