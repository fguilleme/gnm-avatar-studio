"""Isolate the optional agent and serialize local Whisper inference."""

import asyncio
import subprocess
import numpy as np
import os
import tempfile
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from functools import lru_cache

worker = ThreadPoolExecutor(1, thread_name_prefix="studio-whisper")


@lru_cache(maxsize=1)
def whisper():
    from faster_whisper import WhisperModel

    device = os.environ.get("GNM_WHISPER_DEVICE", "cpu")
    return WhisperModel(
        os.environ["GNM_WHISPER_MODEL"],
        device=device,
        compute_type="int8" if device == "cpu" else "float16",
        cpu_threads=4,
    )


def check_whisper():
    """Force the lazy encoder/decoder without a microphone or a remote API."""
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
    print("Whisper inference OK:", os.environ["GNM_WHISPER_MODEL"], model.model.device)


def decode(blob):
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
    if result.returncode or not len(audio):
        return ""
    if len(audio) > 16000 * 63:
        raise ValueError("Audio too long")
    segments, _ = whisper().transcribe(
        audio,
        language=os.environ.get("GNM_WHISPER_LANGUAGE") or None,
        vad_filter=True,
        beam_size=2,
        condition_on_previous_text=False,
    )
    return "".join(s.text for s in segments).strip()


async def recognize(blob):
    return await asyncio.get_running_loop().run_in_executor(worker, decode, blob)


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
