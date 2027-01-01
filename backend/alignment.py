"""Local IPA forced alignment. Only call through a serialized worker."""

import ctypes as c
from functools import lru_cache
import hashlib
import io
import json
import math
import re
import time
import unicodedata
import wave
from pathlib import Path
import numpy as np
from scipy.signal import resample_poly
from scipy.special import log_softmax
from num2words import num2words

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / "models/speech"
LANG = {"fr": "fr", "en": "en-us", "ru": "ru", "ja": "ja", "zh": "cmn", "ko": "ko", "es":"es", "de":"de", "it":"it", "pt":"pt", "tr":"tr"}


@lru_cache(1)
def japanese_tagger():
    # The speech worker serializes MeCab and eSpeak. Load the dictionary only for Japanese.
    from fugashi import Tagger

    return Tagger()


def japanese_reading(text):
    # eSpeak can pronounce kana, but spells out unconverted kanji as “Chinese letter”.
    return "".join(
        token.feature.pron or token.surface for token in japanese_tagger()(text)
    )


def spoken_form(text, lang):
    """Expand before conversational splitting; no per-clip validation yet."""
    if lang not in LANG:
        raise ValueError("Unsupported language")
    text = unicodedata.normalize("NFC", text).replace("’", "'")
    text = re.sub(r"```.*?```|https?://\S+|[*_`#]", " ", text, flags=re.S)
    if any(x in text for x in "{}[]\x00"):
        raise ValueError("Provide only speech, not JSON or markup")
    if lang in ("ja", "zh", "ko"):
        return " ".join(text.split())
    words = {
        "fr": {
            "M.": "Monsieur",
            "Mme.": "Madame",
            "Dr.": "Docteur",
            "etc.": "et cetera",
        },
        "en": {"Dr.": "Doctor", "Mr.": "Mister", "Mrs.": "Misses"},
        "ru": {},
    }.get(lang,{})
    for k, v in words.items():
        text = re.sub(r"(?<!\w)" + re.escape(k) + r"(?=\s|$)", v, text)
    text = text.replace(
        "%", {"fr": " pour cent", "en": " percent", "ru": " процентов", "es":" por ciento", "it":" per cento", "pt":" por cento", "de":" Prozent", "tr":" yüzde"}[lang]
    )

    def number(m):
        if len(m[0]) > 14:
            raise ValueError("Number too large")
        val = m[0].replace(",", ".")
        return num2words(float(val) if "." in val else int(val), lang=lang)

    return " ".join(re.sub(r"\d+(?:[.,]\d+)?", number, text).split())


def normalize(text, lang):
    text = spoken_form(text, lang)
    if not 1 <= len(text) <= 650 or not any(i.isalpha() for i in text):
        raise ValueError("Speech must be 1–650 characters after normalization")
    return text


@lru_cache(1)
def library():
    import espeakng_loader as e

    lib = e.load_library()
    if (
        not lib
        or lib.espeak_Initialize(
            2, 0, str(Path(e.get_data_path()).parent).encode(), 0x8000
        )
        <= 0
    ):
        raise RuntimeError("eSpeak NG unavailable")
    lib.espeak_TextToPhonemes.restype = c.c_char_p
    return lib


@lru_cache(1)
def vocab():
    return json.loads((MODEL / "vocab.json").read_text())


def phones(text, language):
    lib = library()
    if lib.espeak_SetVoiceByName(LANG[language].encode()) != 0:
        raise ValueError("Voice rules missing")

    def pronounce(s):
        p = c.c_char_p(s.encode())
        groups = []
        for _ in range(len(s) + 1):
            if not p.value:
                break
            raw = lib.espeak_TextToPhonemes(c.byref(p), 1, 2 + (124 << 8))
            if not raw:
                continue
            clean = re.sub(r"\([a-z-]+\)|[ˈˌ\-͡_]", "", raw.decode())
            for word in clean.split():
                g = []
                for unit in word.strip("|").split("|"):
                    if unit in vocab():
                        g.append(unit)
                    else:
                        for ch in unit:
                            ch = {
                                "g": "ɡ",
                                "ɥ": "y",
                                "ɫ": "l",
                                "ɝ": "ɚ",
                                "ɐ": "a",
                                "ɒ": "ɔ",
                            }.get(ch, ch)
                            if ch in vocab():
                                g.append(ch)
                if g:
                    groups.append(g)
        return groups

    words = []
    seq = []
    for clause in re.split(r"[.,;:?!…\n]+", text):
        units = re.findall(r"[^\W\d_]+(?:[-'][^\W\d_]+)*", clause)
        if not units:
            continue
        # Phrase context preserves liaison. Retry individually for merged clitics.
        readings = [japanese_reading(x) for x in units] if language == "ja" else units
        groups = pronounce(" ".join(readings))
        if len(units) != len(groups):
            groups = [sum(pronounce(x), []) for x in readings]
        for word, group in zip(units, groups):
            if not group:
                raise ValueError("Cannot phonemize " + word[:20])
            words.append((word, len(seq), len(seq) + len(group)))
            seq += group
    if not seq or len(seq) > 600:
        raise ValueError("Invalid phoneme count")
    return words, seq


@lru_cache(1)
def network():
    import onnxruntime as rt

    opts = rt.SessionOptions()
    opts.intra_op_num_threads = 4
    opts.inter_op_num_threads = 1
    opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
    return rt.InferenceSession(
        str(MODEL / "onnx/model_int8.onnx"), opts, providers=["CPUExecutionProvider"]
    )


class AlignmentRejected(ValueError):
    """Audio cannot reliably support the requested articulation."""


def decode(blob):
    try:
        with wave.open(io.BytesIO(blob)) as wav:
            sr, n, ch, width = (
                wav.getframerate(),
                wav.getnframes(),
                wav.getnchannels(),
                wav.getsampwidth(),
            )
            if not (
                8000 <= sr <= 96000
                and 0.15 <= n / sr <= 45
                and ch in (1, 2)
                and width in (2, 3, 4)
            ):
                raise ValueError(
                    "Expected PCM WAV 16/24/32 bit, mono/stereo, 0.15–45 seconds"
                )
            raw = wav.readframes(n)
            if len(raw) != n * ch * width:
                raise ValueError("Truncated WAV")
    except (wave.Error, EOFError) as e:
        raise ValueError("Invalid PCM WAV") from e
    if width == 3:
        raw = np.pad(
            np.frombuffer(raw, "u1").reshape(-1, 3), ((0, 0), (1, 0))
        ).tobytes()
        width = 4
    x = np.frombuffer(raw, "<i" + str(width)).reshape(-1, ch).mean(1).astype("f") / (
        2.0 ** (8 * width - 1)
    )
    if x.std() < 1e-5:
        raise AlignmentRejected("Silent recording")
    g = math.gcd(sr, 16000)
    return resample_poly(x, 16000 // g, sr // g), sr, n / sr


def trellis(log, seq):
    # CTC Viterbi: blank/token alternation, repeats require an intervening blank.
    ids = np.zeros(len(seq) * 2 + 1, dtype=int)
    ids[1::2] = [vocab()[p] for p in seq]
    scores = np.full(len(ids), -np.inf)
    scores[0] = 0
    skip = (ids != 0) & (ids != np.roll(ids, 2))
    skip[:2] = False
    back = np.zeros((len(log), len(ids)), np.uint8)
    for i, row in enumerate(log):
        m = np.stack(
            [scores, np.r_[-np.inf, scores[:-1]], np.r_[-np.inf, -np.inf, scores[:-2]]]
        )
        m[2, ~skip] = -np.inf
        back[i] = m.argmax(0)
        scores = m.max(0) + row[ids]
    j = len(ids) - 2 + scores[-2:].argmax()
    if not np.isfinite(scores[j]):
        raise AlignmentRejected("Transcript longer than audio")
    path = np.empty(len(log), int)
    for i in range(len(log) - 1, -1, -1):
        path[i] = j
        j -= int(back[i, j])
    return path


def acoustic_symbol(phone, language, vocabulary):
    # The multilingual CTC model often emits the plain vowel/consonant where
    # eSpeak marks tone or palatalization. Keep original IPA for the rig.
    if language == "zh":
        base = "h" if phone == "χ" else phone.rstrip("12345")
    elif language == "ru":
        base = phone.removesuffix("ʲ")
    else:
        return phone
    return base if base in vocabulary else phone


def align(blob, text, lang, cache):
    start = time.perf_counter()
    key = hashlib.sha256(
        b"ipa-ctc-v2\0" + lang.encode() + b"\0" + text.encode() + b"\0" + blob
    ).hexdigest()
    file = cache / (key + ".ctc")
    cache.mkdir(parents=True, exist_ok=True, mode=0o700)
    if file.is_file():
        return dict(
            json.loads(file.read_text()),
            cached=True,
            align_ms=(time.perf_counter() - start) * 1000,
        )
    x, sr, dur = decode(blob)
    words, seq = phones(text, lang)
    # Overlap limits quadratic attention memory. Stride 320 and receptive field 400 samples.
    logits = []
    for i in range(0, len(x) - 399, 160000):
        left = max(0, i - 16000)
        chunk = x[left : i + 176000]
        y = network().run(
            None,
            {
                "input_values": ((chunk - chunk.mean()) / max(1e-6, chunk.std()))[
                    None
                ].astype("f")
            },
        )[0][0]
        a = (i - left) // 320
        logits.append(y[a : a + 500])
    log = log_softmax(np.vstack(logits), axis=-1)
    acoustic = [acoustic_symbol(s, lang, vocab()) for s in seq]
    path = trellis(log, acoustic)
    # CTC emissions are sparse peaks, not durations. Bound them by measured quiet regions.
    centers = []
    conf = []
    for k, s in enumerate(acoustic):
        frames = np.flatnonzero(path == 2 * k + 1)
        prob = log[frames, vocab()[s]]
        best = prob.argmax()
        centers.append(float(frames[best] * 0.020 + 0.0125))
        conf.append(float(np.exp(prob[best])))
    if np.mean(conf) < 0.035:
        raise AlignmentRejected(
            "Transcript and audio disagree; check text and language"
        )
    rms = np.sqrt(np.mean(x[: len(x) // 160 * 160].reshape(-1, 160) ** 2, axis=1))
    silent = rms < max(0.00008, np.quantile(rms, 0.95) * 0.032)
    edges = (
        np.flatnonzero(np.diff(np.r_[False, silent, False].astype(int))).reshape(-1, 2)
        * 0.01
    )
    silence = []
    ph = []
    prev = 0.0
    for i, (left, right) in enumerate(zip([0] + centers, centers + [dur])):
        quiet = [
            (max(left, a), min(right, b))
            for a, b in edges
            if min(right, b) - max(left, a) >= 0.085
        ]
        a, b = (
            max(quiet, key=lambda z: z[1] - z[0])
            if quiet
            else ((left + right) / 2,) * 2
        )
        if i == 0:
            a = 0
            b = min(b, max(0, right - 0.055)) if quiet else 0
        if i == len(seq):
            b = dur
            a = max(a, min(dur, left + 0.04)) if quiet else dur
        if i:
            a = max(a, left + 0.002)
        if i < len(seq):
            b = min(b, right - 0.002)
        if b < a:
            a = b = (left + right) / 2
        if b - a > 0.04:
            silence.append(dict(start=a, end=b))
        if i:
            ph.append(
                dict(
                    symbol=seq[i - 1],
                    start=prev,
                    end=a,
                    peak=left,
                    confidence=conf[i - 1],
                )
            )
        prev = b
    result = dict(
        phonemes=ph,
        words=[
            dict(text=s, start=ph[a]["start"], end=ph[b - 1]["end"])
            for s, a, b in words
        ],
        silences=silence,
        confidence=float(np.mean(conf)),
        duration=dur,
        sample_rate=sr,
        waveform=[float(abs(y).max()) for y in np.array_split(x, 300)],
    )
    tmp = file.with_suffix(".partial")
    tmp.write_text(json.dumps(result))
    tmp.replace(file)
    return dict(result, cached=False, align_ms=(time.perf_counter() - start) * 1000)
