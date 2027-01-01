"""French previews and optional full-turn ASR. Native faults stay outside the ASGI process.

One private socket per worker, no listener, no transcript or PCM on disk.
All parent calls run on portable.worker (the serial ASR queue).
"""

import ctypes as ct
import logging
import os
from pathlib import Path
import socket
import subprocess
import sys
import time

MAX_PCM = 32000 * 10
MAX_FINAL = 32000 * 63
log = logging.getLogger("uvicorn.error")


def _read(sock, size):
    result = bytearray()
    while len(result) < size:
        part = sock.recv(size - len(result))
        if not part:
            raise EOFError
        result.extend(part)
    return bytes(result)


def _receive(sock, limit):
    size = int.from_bytes(_read(sock, 4), "big")
    if size > limit:
        raise ValueError("oversized worker packet")
    return _read(sock, size)


def _send(sock, data):
    sock.sendall(len(data).to_bytes(4, "big") + data)


def _audio_context(samples):
    # One encoder position spans 20 ms. Keep the entire utterance plus
    # silence, rounding up to a small set of Vulkan graph sizes.
    if os.getenv("GNM_VULKAN_SHORT_CONTEXT") != "1" or samples > MAX_PCM // 2:
        return 0
    frames = (samples + 319) // 320
    return max(256, ((frames + 86 + 63) // 64) * 64)


def _serve(root):
    import resource

    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    lib = ct.CDLL(str(root / "vk.so"))
    lib.start.argtypes = [ct.c_char_p, ct.c_int]
    lib.start.restype = ct.c_int
    lib.transcribe.argtypes = [ct.c_char_p, ct.c_int, ct.c_int, ct.c_int]
    lib.transcribe.restype = ct.c_char_p
    detect = getattr(lib, 'detect', None)
    auto = os.getenv("GNM_WHISPER_LANGUAGE") == "auto"
    if detect:
        import importlib.util, array
        spec=importlib.util.spec_from_file_location('short_turn',Path(__file__).with_name('short_turn.py'))
        policy=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(policy)
        detect.argtypes=[ct.c_char_p,ct.c_int,ct.POINTER(ct.c_float)]
        detect.restype=ct.c_char_p
        lib.next_language.argtypes=[ct.c_char_p]
        lib.next_language.restype=None
    gesture = getattr(lib, 'transcribe_gesture', None)
    if gesture:
        gesture.argtypes = [ct.c_char_p, ct.c_int]
        gesture.restype = ct.c_char_p
    short = getattr(lib, "transcribe_final_ctx", None)
    if short:
        short.argtypes = [ct.c_char_p, ct.c_int, ct.c_int]
        short.restype = ct.c_char_p
    lib.finish.argtypes = []
    lib.finish.restype = None
    if not lib.start(bytes(root / "model.bin"), 1):
        raise RuntimeError("Cannot initialize Vulkan Whisper")
    try:
        with socket.socket(fileno=0) as sock:
            while True:
                packet = _receive(sock, MAX_FINAL + 3)
                kind = packet[:1]
                final = kind in (b"F", b"E")
                hint = packet[1:3].decode("ascii")
                pcm = packet[3:]
                if (
                    kind not in (b"F", b"P", b"E", b"G")
                    or not pcm
                    or len(pcm) % 2
                    or len(pcm) > (MAX_FINAL if final else MAX_PCM)
                ):
                    return
                samples = len(pcm) // 2
                # Explicit same-turn FR second pass. Legacy libraries abstain.
                if kind == b"G":
                    if not gesture or not detect or hint != 'fr' or samples > 96000:
                        _send(sock, b" ")
                    else:
                        lib.next_language(b'fr')
                        _send(sock, gesture(pcm, samples) or b" ")
                    continue
                # Rolling previews have no trailing silence yet. Shortening
                # their context can cause Whisper to repeat incomplete clauses.
                # Only a complete early pause (E) qualifies. Ordinary finals
                # (F), including manual dictation and retries, stay unchanged.
                context = _audio_context(samples) if kind == b"E" else 0
                if detect and not auto:
                    lib.next_language(b"fr")
                if detect and auto:
                    confidence=ct.c_float()
                    raw=detect(pcm,samples,ct.byref(confidence))
                    if not raw: raise RuntimeError('Whisper language probe failed')
                    # Duration of audible blocks, excluding the gate pre-roll and pause.
                    buf=array.array('h',pcm)
                    peaks=[max(map(abs,buf[j:j+320])) for j in range(0,samples,320)]
                    floor=max(360,max(peaks)*.035)
                    seconds=.02*sum(p>floor for p in peaks)
                    chosen=policy.select(policy.locale_code(hint) or 'fr',raw.decode(),confidence.value,seconds)
                    lib.next_language(chosen.encode())
                if context and short:
                    text = short(pcm, samples, context)
                elif final:
                    run = lib.transcribe_final
                    run.argtypes = [ct.c_char_p, ct.c_int]
                    run.restype = ct.c_char_p
                    text = run(pcm, samples)
                else:
                    text = lib.transcribe(pcm, samples, 0, 2)
                if text is None:
                    raise RuntimeError("Whisper decode failed")
                lang = getattr(lib, "decoded_language", None)
                if detect and auto:
                    text=(f'{chosen}:{raw.decode()}:{confidence.value:.5f}:{hint}:{seconds:.2f}').encode()+b'\0'+text
                elif lang:
                    lang.restype = ct.c_char_p
                    text = (lang() or b"und") + b"\0" + text
                _send(sock, text)
    except EOFError:
        return
    finally:
        lib.finish()


class Decoder:
    def __init__(self):
        self.proc = None
        self.sock = None
        self.retry_at = 0.0

    def _start(self, root):
        if (
            not root.is_absolute()
            or not (root / "model.bin").is_file()
            or not (root / "vk.so").is_file()
        ):
            raise FileNotFoundError("missing local Vulkan runtime")
        env = {
            k: os.environ[k]
            for k in ("HOME", "PATH", "XDG_RUNTIME_DIR", "XDG_CACHE_HOME", "LANG")
            if k in os.environ
        }
        if os.getenv("GNM_WHISPER_LANGUAGE") == "auto":
            env["GNM_WHISPER_LANGUAGE"] = "auto"
        if root.name == "large-v3" and os.getenv("GNM_VULKAN_SHORT_CONTEXT") == "1":
            env["GNM_VULKAN_SHORT_CONTEXT"] = "1"
        self.sock, child = socket.socketpair()
        with child:
            self.proc = subprocess.Popen(
                [sys.executable, "-I", "-B", str(Path(__file__).resolve()), str(root)],
                stdin=child,
                stdout=subprocess.DEVNULL,
                env=env,
                cwd=root,
            )

    def close(self):
        if self.sock is not None:
            self.sock.close()
            self.sock = None
        if self.proc is not None:
            if self.proc.poll() is None:
                self.proc.kill()
            self.proc.wait()
            self.proc = None

    def decode(self, pcm, *, final=False, early=False, hint="fr", gesture=False):
        if len(pcm) % 2 or len(pcm) > (MAX_FINAL if final else MAX_PCM):
            raise ValueError("invalid preview frame")
        if not pcm:
            return ""
        if time.monotonic() < self.retry_at:
            return None
        try:
            cold = self.proc is None
            if cold:
                self._start(Path(os.environ["GNM_PREVIEW_VULKAN_DIR"]))
            self.sock.settimeout(45 if cold else 20 if final else 5)
            kind = b"G" if gesture else b"P" if not final else b"E" if early else b"F"
            _send(self.sock, kind + hint.encode("ascii") + bytes(pcm))
            text = _receive(self.sock, 16384).decode("utf-8")
            if cold:
                log.info("Whisper Vulkan worker ready, pid=%d", self.proc.pid)
            self.language = None
            self.evidence = {}
            if "\0" in text:
                self.language, text = text.split("\0", 1)
                if ':' in self.language:
                    self.language,raw,confidence,hint,seconds=self.language.split(':')
                    self.evidence=dict(asr_raw=raw,asr_confidence=float(confidence),asr_hint=hint,asr_seconds=float(seconds))
            return " ".join(text.split())
        except (OSError, EOFError, ValueError, subprocess.SubprocessError) as error:
            self.close()
            self.retry_at = time.monotonic() + 60
            if os.getenv("GNM_WHISPER_GPU_REQUIRED") == "1":
                raise RuntimeError(
                    "Vulkan Whisper GPU unavailable; refusing CPU fallback"
                ) from error
            log.warning(
                "Whisper GPU unavailable (%s); fallback for 60 s",
                type(error).__name__,
            )
            return None


if __name__ == "__main__":
    _serve(Path(sys.argv[1]))
else:
    decoder = Decoder()
