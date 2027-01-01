"""One short-turn checkpoint. No global transcript or cross-turn state."""

import re
from .live_audio import as_wav
from .anticipate import last_voice


def words(text):
    return re.findall(r"[^\W_]+", text.casefold())


class Revision:
    def __init__(self):
        self.saved = None

    def compare(self, pcm, text, info, *, final=False):
        if not text or not info.get("asr_raw") or not pcm or len(pcm) > 4 * 32000:
            return text, info
        lang = info["asr_language"]
        hint = info.get("asr_hint")
        score = info["asr_confidence"] if info["asr_raw"] == lang else 0
        short = info["asr_seconds"] < 1.6
        tokens = words(text)
        # Language probability isn't word confidence. Require a multiword
        # hypothesis covering the same PCM with no further voiced frames.
        if self.saved:
            prefix, prior, evidence = self.saved
            same = pcm.startswith(prefix) and not last_voice(pcm[len(prefix) :])
            previous = words(prior)
            complete = (
                len(tokens) > len(previous) and tokens[: len(previous)] == previous
            )
            conflict = lang != evidence["asr_language"]
            weak = score < 0.80 or (conflict and score < 0.94)
            if same and weak and not (complete and not conflict):
                return prior, dict(
                    info,
                    asr_language=evidence["asr_language"],
                    revision="preserve_partial",
                    candidate=text,
                    partial_confidence=evidence["asr_confidence"],
                )
        if (
            not final
            and score >= 0.92
            and short
            and len(tokens) >= 2
            and len(text) <= 450
        ):
            self.saved = pcm, text, dict(info)
        if short and hint and lang != hint and score < 0.90:
            return text, dict(info, asr_language=hint, revision="uncertain_language")
        return text, dict(info, revision="final" if final else "partial")

    def finish(self, audio, text, info):
        if (
            len(audio) > 128044
            or len(audio) % 2
            or audio[:4] != b"RIFF"
            or as_wav(audio[44:], 16000) != audio
        ):
            return text, info
        return self.compare(audio[44:], text, info, final=True)
