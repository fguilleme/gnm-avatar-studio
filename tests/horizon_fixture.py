"""Generate private 16-kHz test recordings with the local Qwen server only."""

import os
import subprocess
import wave
from pathlib import Path
import httpx
import numpy as np

out = Path(os.environ["QA_OUT"])
out.mkdir(parents=True, exist_ok=True)


def render(text):
    res = httpx.post(
        "http://127.0.0.1:15003/v1/audio/speech",
        json=dict(
            model="qwen-tts",
            voice="serena",
            input=text,
            response_format="wav",
            max_new_tokens=180,
            temperature=0.45,
        ),
        trust_env=False,
        timeout=60,
    )
    res.raise_for_status()
    x = np.frombuffer(
        subprocess.check_output(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                "pipe:0",
                "-ar",
                "16000",
                "-ac",
                "1",
                "-f",
                "s16le",
                "pipe:1",
            ],
            input=res.content,
        ),
        dtype="<i2",
    )
    active = np.where(abs(x.astype(float)) > 350)[0]
    return x[max(0, active[0] - 400) : active[-1] + 400]


def pause(ms):
    return np.zeros(ms * 16, dtype="<i2")


common = [
    render("Mon chat était gravement malade."),
    pause(800),
    render("Le vétérinaire vient de me dire…"),
    pause(320),
]
topic = render(
    "Au fait, le courrier est sur la table. Je vais le ranger dans le tiroir."
)
for case, text in [
    ("cured", "qu’il est guéri. Il est rentré chez nous."),
    ("loss", "qu’il ne pourra pas le sauver. Son état est très grave."),
]:
    parts = [*common, render(text), pause(400), topic]
    print(case, np.cumsum([len(x) for x in parts]) / 16000)
    with wave.open(str(out / (case + ".wav")), "wb") as w:
        w.setparams((1, 2, 16000, 0, "NONE", ""))
        w.writeframes(np.concatenate(parts).tobytes())
