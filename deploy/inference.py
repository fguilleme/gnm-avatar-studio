"""Portable LLM recipes. Configuration must work before pip or GPU setup."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys

ENGINES = {"6": "strata", "7": "vllm", "8": "sglang"}
PORTS = {"strata": 8081, "vllm": 8000, "sglang": 30000}
QUANTS = ("UD-Q4_K_XL", "UD-Q3_K_XL", "UD-Q2_K_XL", "UD-IQ2_XS")
STRATA = {f"qwen4-35b-a3b-{q.lower()}": q for q in QUANTS}
DEFAULT_STRATA_MODEL = next(iter(STRATA))
STRATA_RESERVE_MIB = 8192
DEFAULT_REPO = "Qwen/Qwen3-4B-Instruct-2507"
DEFAULT_REVISION = "cdbee75f17c01a7cc42f958dc650907174af0554"
PACKAGES = {"vllm": "vllm==0.35.0", "sglang": "sglang==1.0.1"}
REPO = r"[A-Za-z0-9_][A-Za-z0-9_.-]*/[A-Za-z0-9_][A-Za-z0-9_.-]*"


def validate(c):
    engine = c["llm_engine"]
    if c["url"] != "local":
        if engine != "api" and engine not in PORTS:
            raise SystemExit("Invalid external LLM engine")
        return
    if engine == "llama":
        return
    if engine not in PORTS or c["gguf"] or c["hf_url"]:
        raise SystemExit("Invalid local LLM engine or incompatible GGUF")
    if engine == "strata":
        reserve = c.get("strata_vram_reserve_mib", STRATA_RESERVE_MIB)
        if type(reserve) is not int or reserve < 0:
            raise SystemExit("strata_vram_reserve_mib must be a non-negative integer")
        if c["model"] not in STRATA:
            raise SystemExit("Choose a supported PolyStrata Qwen4 quantization")
    elif not re.fullmatch(REPO, c["model"]) or not re.fullmatch(
        "[0-9a-f]{40}", c.get("model_revision", "")
    ):
        raise SystemExit("Expected a public Hugging Face model and a pinned revision")


def strata_setup(c):
    return [
        "bash",
        "setup.sh",
        "--setup",
        "--yes",
        "--no-start",
        "--no-browser",
        "--family",
        "qwen4",
        "--model",
        STRATA[c["model"]],
        "--context",
        "65536" if c["hermes"] else "8192",
        "--vram-reserve-mib",
        str(c.get("strata_vram_reserve_mib", STRATA_RESERVE_MIB)),
        "--host",
        "127.0.0.1",
        "--port",
        str(c["llm_port"]),
    ]


def command(c, home):
    """Return a foreground command. Never supervise an existing endpoint."""
    validate(c)
    if c["url"] != "local" or c["llm_engine"] not in PORTS:
        raise ValueError("Not a managed GPU engine")
    engine = c["llm_engine"]
    model = c["model"]
    bind = ["--host", "127.0.0.1", "--port", str(c["llm_port"])]
    if engine == "strata":
        root = home / "strata/terminal"
        return root, [
            root / ".venv/bin/python",
            "serve/server.py",
            "--engine",
            "strata",
            "--config",
            f"strata-qwen4-{STRATA[model].lower()}.json",
            *bind,
        ]
    executable = home / engine / "bin" / engine
    folder = home / "weights" / c["model_revision"]
    common = [*bind, "--served-model-name", model, "--load-format", "safetensors"]
    context = "65536" if c["hermes"] else "8192"
    # Leave headroom for the shared Whisper GPU model and local speech synthesis.
    if engine == "vllm":
        return home, [
            executable,
            "serve",
            folder,
            *common,
            "--max-model-len",
            context,
            "--gpu-memory-utilization",
            "0.65",
            "--max-num-seqs",
            "2",
        ]
    return home, [
        executable,
        "serve",
        "--model-path",
        folder,
        *common,
        "--context-length",
        context,
        "--mem-fraction-static",
        "0.65",
        "--max-running-requests",
        "2",
    ]


def install(c, home):
    cwd, cmd = command(c, home)
    engine = c["llm_engine"]
    if engine == "strata":
        subprocess.run(
            [*strata_setup(c), "--data-dir", home / "strata-data"],
            cwd=home / "strata",
            check=True,
            env=dict(os.environ, STRATA_UV="1", STRATA_CONTROL_INSTALL="0"),
        )
        config = cwd / cmd[cmd.index("--config") + 1]
        if json.loads(config.read_bytes()).get("model_name") != c["model"]:
            raise SystemExit("PolyStrata did not prepare the requested model")
        return

    try:
        devices = subprocess.check_output(["nvidia-smi", "-L"], timeout=10)
        if b"GPU " not in devices:
            raise OSError
    except (OSError, subprocess.SubprocessError):
        raise SystemExit(
            f"Managed {engine} requires NVIDIA CUDA; choose existing for ROCm"
        ) from None

    # Torch versions differ. Keep engine packages outside Studio's Whisper venv.
    uv = home / "bin/uv"
    python = home / engine / "bin/python"
    if not python.is_file():
        subprocess.run([uv, "venv", "--python", "3.12", home / engine], check=True)
    subprocess.run(
        [uv, "pip", "install", "--python", python, PACKAGES[engine]], check=True
    )
    subprocess.run(
        [
            python,
            "-c",
            "import torch; assert torch.cuda.is_available(), 'CUDA unavailable'",
        ],
        check=True,
    )
    subprocess.run([*cmd[:2], "--help"], stdout=subprocess.DEVNULL, check=True)
    subprocess.run(
        [
            python,
            "-I",
            Path(__file__).resolve(),
            "download",
            c["model"],
            c["model_revision"],
            home / "weights" / c["model_revision"],
        ],
        check=True,
    )


def download(model, revision, folder):
    # Run inside the selected engine's environment, not the Studio interpreter.
    from huggingface_hub import snapshot_download

    snapshot_download(
        model,
        revision=revision,
        local_dir=folder,
        token=False,
        allow_patterns=[
            "model*.safetensors",
            "*.json",
            "*.txt",
            "*.model",
            "*.jinja",
            "*.tiktoken",
        ],
    )
    if not (folder / "config.json").is_file() or not any(
        folder.glob("model*.safetensors")
    ):
        raise SystemExit("Missing model configuration or Safetensors weights")


if __name__ == "__main__":
    if len(sys.argv) == 5 and sys.argv[1] == "download":
        download(sys.argv[2], sys.argv[3], Path(sys.argv[4]))
        sys.exit(0)
    root = Path.cwd()
    if not (root / ".portable").is_file():
        raise SystemExit("Run install.sh first")
    install(json.loads((root / "config.json").read_bytes()), root)