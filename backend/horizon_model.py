"""Pinned offline CPU models. Only the explicit preparation command downloads files."""

import hashlib
import json
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
PINS = json.loads((HERE / "horizon.json").read_text())


def directory():
    return Path(
        os.getenv("GNM_HORIZON_DIR") or HERE.parent / "models/horizon"
    ).expanduser()


def snapshot(spec):
    home = Path(
        os.getenv("HF_HOME")
        or Path(os.getenv("XDG_CACHE_HOME") or Path.home() / ".cache") / "huggingface"
    )
    hub = Path(os.getenv("HF_HUB_CACHE") or home / "hub")
    return (
        hub
        / ("models--" + spec["repo"].replace("/", "--"))
        / "snapshots"
        / spec["revision"]
    )


def verified(file, digest):
    if not file.is_file():
        return False
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == digest


def locate(name):
    root = directory() / name
    spec = PINS[name]
    if not root.exists() and not os.getenv("GNM_HORIZON_DIR"):
        root = snapshot(spec)
    for path, digest in spec["files"].items():
        if not verified(root / path, digest):
            raise ValueError(f"Prepare Horizon: invalid or missing {name}/{path}")
    return root


def probabilities(logits, n, multi):
    import numpy as np

    x = np.asarray(logits, dtype=np.float64)
    if x.shape != (1, n) or not np.isfinite(x).all():
        raise ValueError("invalid logits")
    if multi:
        return np.exp(-np.logaddexp(0.0, -x[0]))
    p = np.exp(x[0] - x.max())
    return p / p.sum()


class Model:
    def __init__(self, name):
        root = locate(name)
        import onnxruntime as ort
        from tokenizers import Tokenizer

        ort.disable_telemetry_events()
        labels = json.loads((root / "config.json").read_text())["id2label"]
        self.labels = tuple(labels[str(i)].lower() for i in range(len(labels)))
        self.thresholds = {}
        if name == "emotions":
            self.thresholds = json.loads((root / "thresholds.json").read_text())
            if set(self.labels) != set(self.thresholds) or not all(
                0 <= v <= 1 for v in self.thresholds.values()
            ):
                raise ValueError("invalid thresholds")
        elif (
            set(self.labels) != {"negative", "neutral", "positive"}
            or len(self.labels) != 3
        ):
            raise ValueError("invalid sentiment classes")
        self.tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
        self.tokenizer.no_padding()
        self.tokenizer.enable_truncation(max_length=512, direction="left")
        opt = ort.SessionOptions()
        opt.intra_op_num_threads = opt.inter_op_num_threads = 1
        opt.log_severity_level = 3
        opt.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.session = ort.InferenceSession(
            str(root / "onnx/model_quantized.onnx"),
            opt,
            providers=["CPUExecutionProvider"],
        )
        if {i.name: i.type for i in self.session.get_inputs()} != {
            "input_ids": "tensor(int64)",
            "attention_mask": "tensor(int64)",
        }:
            raise ValueError("invalid inputs")
        self("Bonjour.")

    def __call__(self, text):
        import numpy as np

        enc = self.tokenizer.encode(text)
        feed = {
            "input_ids": np.array([enc.ids], dtype=np.int64),
            "attention_mask": np.array([enc.attention_mask], dtype=np.int64),
        }
        (logits,) = self.session.run(["logits"], feed)
        p = probabilities(logits, len(self.labels), bool(self.thresholds))
        return dict(zip(self.labels, p.tolist()))

    def active(self, scores):
        return tuple(
            k
            for k in sorted(scores, key=scores.get, reverse=True)
            if scores[k] >= self.thresholds[k]
        )
