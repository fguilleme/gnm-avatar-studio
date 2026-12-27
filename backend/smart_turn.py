"""Optional, local Smart Turn v3.2 advice. Never finalizes a turn on its own."""

import hashlib
import logging
import os
import threading
from pathlib import Path

import numpy as np

SHA256 = "2bb026316b14a660486a75b1733cd3fbab8c2fd0314dc9af7be49f8cca967e4f"


class Model:
    def __init__(self, path):
        if path.stat().st_size != 8679182:
            raise ValueError("Invalid Smart Turn model size")
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != SHA256:
            raise ValueError("Invalid Smart Turn model")
        import onnxruntime as ort
        from faster_whisper.feature_extractor import FeatureExtractor

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1
        opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.session = ort.InferenceSession(
            data, opts, providers=["CPUExecutionProvider"]
        )
        self.features = FeatureExtractor(chunk_length=8)
        self.busy = threading.Lock()

    def score(self, pcm: bytes) -> float | None:
        # Cancellation cannot interrupt ONNX. Hold the lock in the native worker.
        if not self.busy.acquire(blocking=False):
            return None
        try:
            audio = np.zeros(128000, np.float32)
            tail = np.frombuffer(pcm[-256000:], dtype="<i2")
            if tail.size:
                audio[-tail.size :] = tail.astype(np.float32) / 32768
            audio = (audio - audio.mean()) / np.sqrt(audio.var() + 1e-7)
            inputs = self.features(audio, padding=0)[None]
            output = self.session.run(None, {"input_features": inputs})[0]
            return output.item() if isinstance(output, np.ndarray) else None
        finally:
            self.busy.release()


model: Model | None = None


def load() -> Model | None:
    path = os.getenv("GNM_SMART_TURN")
    if path:
        try:
            candidate = Model(Path(path))
            score = candidate.score(bytes(32000))
            if score is None or not 0 <= score <= 1:
                raise ValueError("Invalid Smart Turn output")
            return candidate
        except Exception as exc:
            logging.getLogger(__name__).warning(
                "Smart Turn disabled: %s", type(exc).__name__
            )
    return None
