"""Opt-in local Qwen fixture. Align the decisive word against the actual PCM."""

import json
import os
import subprocess
import tempfile
import wave
from pathlib import Path

import httpx
import numpy as np

from backend import alignment

out = Path(os.environ["QA_OUT"])
out.mkdir(parents=True, exist_ok=True)
alignment.MODEL = Path(os.environ["QA_SPEECH_MODELS"])
story = [
    "Hier, j’ai voulu réparer mon ordinateur.",
    "Et là, j’ai fait une sacrée bêtise.",
    "J’ai effacé tout mon disque dur !",
    "Heureusement, j’avais une sauvegarde.",
    "Et j’ai tout récupéré, absolument tout !",
]
parts = []
for i, t in enumerate(
    story
    + [
        "Ouf, tu as eu chaud. On vérifie la sauvegarde ensemble ?",
        "Papa prépare un bon petit plat.",
        "Попробуем?",
    ]
):
    f = out / ("ru.wav" if t == "Попробуем?" else f"{i}.wav")
    if not f.exists():
        response = httpx.post(
            "http://127.0.0.1:15003/v1/audio/speech",
            json=dict(
                model="qwen-tts",
                voice="serena",
                input=t,
                response_format="wav",
                max_new_tokens=140,
                temperature=0.45,
            ),
            trust_env=False,
            timeout=60,
        )
        response.raise_for_status()
        assert response.content.startswith(b"RIFF")
        f.write_bytes(response.content)
    x = np.frombuffer(
        subprocess.check_output(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                str(f),
                "-ar",
                "16000",
                "-ac",
                "1",
                "-f",
                "s16le",
                "pipe:1",
            ]
        ),
        dtype="<i2",
    )
    if i >= len(story):
        continue
    active = np.where(abs(x.astype(float)) > 350)[0]
    x = x[max(0, active[0] - 400) : active[-1] + 400]
    parts.extend([x, np.zeros(4300, dtype="<i2")])
with wave.open(str(out / "story.wav"), "wb") as w:
    w.setparams((1, 2, 16000, 0, "NONE", ""))
    w.writeframes(np.concatenate(parts).tobytes())
with tempfile.TemporaryDirectory(dir=out) as d:
    for f, text in [
        ("story", " ".join(story)),
        ("6", "Papa prépare un bon petit plat."),
    ]:
        a = alignment.align((out / (f + ".wav")).read_bytes(), text, "fr", Path(d))
        print(f, a["words"])
        if f == "story":
            word = next(w for w in a["words"] if "bêtise" in w["text"].lower())
            (out / "decisive.json").write_text(json.dumps(word))
