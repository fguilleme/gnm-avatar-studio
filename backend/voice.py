"""Qwen CustomVoice: server language is a startup parameter, not a JSON property."""

import os
import subprocess
import tempfile
import time
from pathlib import Path
import httpx
from .alignment import normalize, align, ROOT

VOICES = (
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
QWEN = Path(os.environ.get("GNM_QWEN_HOME", Path.home() / "projects/qwentts.cpp"))
SPEECH_URL = os.getenv("GNM_QWEN_URL", "http://127.0.0.1:15003") + "/v1/audio/speech"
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


def render(text, language, voice, emotion):
    if voice not in VOICES or emotion not in STYLE:
        raise ValueError("Unknown Qwen speaker or style")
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
                env={
                    **os.environ,
                    "LD_LIBRARY_PATH": os.pathsep.join(
                        filter(
                            None, [str(QWEN / "build"), os.getenv("LD_LIBRARY_PATH")]
                        )
                    ),
                },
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
    source = "upload" if blob is not None else "qwen"
    if blob is None:
        blob = render(spoken, lang, voice, emotion)
    tts_ms = 1000 * (time.perf_counter() - start)
    result = align(blob, spoken, lang, cache)
    return dict(
        result,
        version=1,
        source=source,
        voice=voice if source == "qwen" else None,
        text=text,
        spoken_text=spoken,
        language=lang,
        tts_ms=tts_ms,
        status="ready",
    ), blob
