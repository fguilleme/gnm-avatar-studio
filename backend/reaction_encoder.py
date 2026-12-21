"""Offline CPU sentence embeddings for reaction classification.

The model and tokenizer are provisioned separately by ``scripts/reaction-model.sh``.
This module never contacts Hugging Face or downloads missing assets.
"""

from __future__ import annotations

import importlib
import os
from pathlib import Path
from typing import Any

import numpy as np
import onnxruntime as ort

MODEL_FILENAME = "model_quint8_avx2.onnx"
TOKENIZER_FILENAME = "tokenizer.json"
MAX_LENGTH = 128
CPU_THREADS = 2


# public/ is the package root containing backend/ and models/.
_MODULE_ROOT = Path(__file__).resolve().parents[1]


def default_model_dir() -> Path:
    """Return the local reaction asset directory, honoring ``GNM_REACTION_DIR``."""

    configured = os.environ.get("GNM_REACTION_DIR")
    if configured:
        return Path(configured).expanduser().resolve()
    return _MODULE_ROOT / "models" / "reactions"


def _load_tokenizer_type() -> Any:
    """Load the pinned local tokenizers package without downloading anything."""

    try:
        module = importlib.import_module("tokenizers")
    except ModuleNotFoundError as error:
        raise RuntimeError(
            "Install tokenizers==0.23.3 (deploy/whisper.lock)"
        ) from error
    version = getattr(module, "__version__", None)
    if version != "0.23.3":
        raise RuntimeError(
            f"Unsupported tokenizers version {version!r}; "
            "reaction encoder requires tokenizers==0.23.3"
        )
    return module.Tokenizer


def _numpy_dtype(input_info: Any) -> np.dtype:
    """Choose the integer dtype declared by an ONNX input."""

    return np.dtype(np.int32 if "int32" in input_info.type else np.int64)


class Encoder:
    """One reusable local ONNX Runtime encoder session."""

    def __init__(self, model_dir: str | os.PathLike[str] | None = None):
        self.model_dir = (
            Path(model_dir).expanduser().resolve()
            if model_dir is not None
            else default_model_dir()
        )
        self.model_path = self.model_dir / MODEL_FILENAME
        self.tokenizer_path = self.model_dir / TOKENIZER_FILENAME
        for path in (self.model_path, self.tokenizer_path):
            if not path.is_file():
                raise FileNotFoundError(
                    f"Missing local reaction encoder asset: {path}. "
                    "Run scripts/reaction-model.sh; automatic downloads are disabled."
                )

        if (
            os.uname().machine != "x86_64"
            or "avx2" not in Path("/proc/cpuinfo").read_text().split()
        ):
            raise RuntimeError("The reaction encoder requires Linux x86_64 with AVX2")
        tokenizer_type = _load_tokenizer_type()
        self.tokenizer = tokenizer_type.from_file(str(self.tokenizer_path))
        self.tokenizer.enable_truncation(max_length=MAX_LENGTH)
        self.tokenizer.enable_padding()

        options = ort.SessionOptions()
        options.intra_op_num_threads = CPU_THREADS
        options.inter_op_num_threads = 1
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.session = ort.InferenceSession(
            str(self.model_path),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )

        inputs = {item.name: item for item in self.session.get_inputs()}
        missing_inputs = {"input_ids", "attention_mask"}.difference(inputs)
        if missing_inputs:
            raise ValueError(
                f"Reaction ONNX model is missing inputs: {sorted(missing_inputs)}"
            )
        self._inputs = inputs
        self._input_ids_dtype = _numpy_dtype(inputs["input_ids"])
        self._attention_mask_dtype = _numpy_dtype(inputs["attention_mask"])

        output_infos = [
            item for item in self.session.get_outputs() if len(item.shape) == 3
        ]
        if len(output_infos) != 1:
            raise ValueError(
                "Reaction ONNX model must expose exactly one rank-3 token output"
            )
        output_shape = output_infos[0].shape
        hidden_size = output_shape[-1]
        if not isinstance(hidden_size, int) or hidden_size <= 0:
            raise ValueError(
                f"Reaction ONNX output has unknown hidden size: {output_shape}"
            )
        self._output_name = output_infos[0].name
        self.embedding_dim = hidden_size

    def encode(self, texts: list[str]) -> np.ndarray:
        """Encode texts as float32 masked-mean, L2-normalized embeddings."""

        if not isinstance(texts, list):
            raise TypeError("texts must be a list[str]")
        if any(not isinstance(text, str) for text in texts):
            raise TypeError("texts must be a list[str]")
        if not texts:
            return np.empty((0, self.embedding_dim), dtype=np.float32)

        encoded = self.tokenizer.encode_batch(texts)
        input_ids = np.asarray(
            [item.ids for item in encoded], dtype=self._input_ids_dtype
        )
        attention_mask = np.asarray(
            [item.attention_mask for item in encoded], dtype=self._attention_mask_dtype
        )
        feeds: dict[str, np.ndarray] = {
            "input_ids": input_ids,
            "attention_mask": attention_mask,
        }
        if "token_type_ids" in self._inputs:
            feeds["token_type_ids"] = np.zeros_like(input_ids)

        hidden = np.asarray(
            self.session.run([self._output_name], feeds)[0], dtype=np.float32
        )
        if hidden.ndim != 3 or hidden.shape[0] != len(texts):
            raise ValueError(f"Unexpected reaction ONNX output shape: {hidden.shape}")
        if hidden.shape[2] != self.embedding_dim:
            raise ValueError(
                f"Reaction ONNX hidden size changed: expected {self.embedding_dim}, "
                f"got {hidden.shape[2]}"
            )

        mask = attention_mask.astype(np.float32, copy=False)[..., None]
        pooled = (hidden * mask).sum(axis=1) / np.clip(mask.sum(axis=1), 1e-9, None)
        norms = np.linalg.norm(pooled, axis=1, keepdims=True)
        return (pooled / np.clip(norms, 1e-12, None)).astype(np.float32, copy=False)
