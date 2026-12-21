"""Tests for the local CPU reaction sentence encoder."""

from pathlib import Path

import numpy as np
import pytest

from backend.reaction_encoder import Encoder, default_model_dir

ROOT = Path(__file__).resolve().parents[1]
MODEL_DIR = ROOT / "models" / "reactions"
MODEL_PATH = MODEL_DIR / "model_quint8_avx2.onnx"
TOKENIZER_PATH = MODEL_DIR / "tokenizer.json"


def _assets_ready() -> bool:
    return MODEL_PATH.is_file() and TOKENIZER_PATH.is_file()


def test_default_model_directory_is_module_relative(monkeypatch):
    monkeypatch.delenv("GNM_REACTION_DIR", raising=False)

    assert default_model_dir() == MODEL_DIR


def test_gnm_reaction_dir_overrides_default(monkeypatch, tmp_path):
    monkeypatch.setenv("GNM_REACTION_DIR", str(tmp_path))

    assert default_model_dir() == tmp_path


def test_missing_assets_fail_without_downloading(monkeypatch, tmp_path):
    monkeypatch.setenv("GNM_REACTION_DIR", str(tmp_path))

    with pytest.raises(FileNotFoundError, match="model_quint8_avx2.onnx"):
        Encoder()

    assert list(tmp_path.iterdir()) == []


@pytest.mark.skipif(not _assets_ready(), reason="reaction model is not provisioned")
def test_encode_returns_normalized_float32_embeddings():
    pytest.importorskip("tokenizers")
    encoder = Encoder()

    embeddings = encoder.encode(["Bonjour tout le monde", "こんにちは世界"])

    assert isinstance(embeddings, np.ndarray)
    assert embeddings.dtype == np.float32
    assert embeddings.shape == (2, 384)
    assert np.allclose(np.linalg.norm(embeddings, axis=1), 1.0, atol=2e-5)


@pytest.mark.skipif(not _assets_ready(), reason="reaction model is not provisioned")
def test_encode_reuses_one_loaded_model_and_handles_empty_batch():
    pytest.importorskip("tokenizers")
    encoder = Encoder()
    session = encoder.session

    assert encoder.encode([]).shape == (0, 384)
    encoder.encode(["one"])
    encoder.encode(["two"])

    assert encoder.session is session
