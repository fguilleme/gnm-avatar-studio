#!/usr/bin/env python3
"""Private single-user deployment manager for containers and Linux servers."""

import fcntl
import re
import tempfile
import json
import os
from pathlib import Path
import signal
import secrets
import socket
import subprocess as sp
import sys
import time
import urllib.request as request
from urllib.parse import urlsplit
from urllib.error import HTTPError

if __package__:
    from . import inference
else:
    import inference

SCRIPT = Path(__file__).resolve()
HOME = SCRIPT.parents[2]
APP = HOME / "app"
CFG = HOME / "config.json"
TOKEN = HOME / "token"
PID = HOME / "manager.pid"
READY = HOME / "ready"
PY = APP / ".venv/bin/python"
LOOP = "127.0.0.1"
ROUTER = "https://openrouter.ai/api/v1"
DEFAULT = "qwen/qwen3-30b-a3b-instruct-2507"


LARGE = "large-v3"
TURBO = "large-v3-turbo"


def _command_output(*args):
    try:
        result = sp.run(
            args,
            stdout=sp.PIPE,
            stderr=sp.STDOUT,
            text=True,
            timeout=5,
            check=False,
        )
    except (OSError, sp.SubprocessError, ValueError):
        return ""
    return result.stdout if result.returncode == 0 else ""


def nvidia_available():
    output = _command_output("nvidia-smi", "-L")
    return bool(re.search(r"(?im)^\s*GPU\s+\d+\s*:", output))


def vulkan_gpu_available():
    if not sys.platform.startswith("linux"):
        return False
    output = _command_output("vulkaninfo", "--summary")
    if not output:
        return False
    devices_text = output.partition("Devices:")[2]
    devices = re.split(r"(?m)^[ \t]*GPU\d+[ \t]*:[ \t]*$", devices_text)
    for device in devices[1:]:
        device_type = re.search(r"(?m)^\s*deviceType\s*=\s*(\S+)", device)
        if not device_type or device_type.group(1) not in (
            "PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU",
            "PHYSICAL_DEVICE_TYPE_DISCRETE_GPU",
        ):
            continue
        folded = device.casefold()
        if any(
            name in folded
            for name in ("llvmpipe", "lavapipe", "swiftshader", "software rasterizer")
        ):
            continue
        vendor = re.search(r"(?m)^\s*vendorID\s*=\s*(0x[0-9a-f]+)", device, re.I)
        name = re.search(r"(?m)^\s*deviceName\s*=\s*(.+)$", device)
        supported_vendor = vendor and vendor.group(1).lower() in ("0x1002", "0x8086")
        supported_name = name and re.search(r"\b(?:amd|radeon|intel|arc)\b", name.group(1), re.I)
        if supported_vendor or supported_name:
            return True
    return False


def whisper_auto_backend():
    if nvidia_available():
        return "cuda"
    if vulkan_gpu_available():
        return "vulkan"
    return "cpu"


def _whisper_settings(env):
    preset = env.get("GNM_WHISPER_PRESET", "")
    if preset:
        presets = {
            "large-cuda": (LARGE, "cuda", "shared", ""),
            "large-vulkan": (LARGE, "cpu", "vulkan", "fr"),
            "turbo-cuda": (TURBO, "cuda", "shared", ""),
            "turbo-vulkan": (TURBO, "cpu", "vulkan", "fr"),
        }
        try:
            return presets[preset]
        except KeyError:
            sys.exit("Unknown Whisper preset: " + preset)

    model = env.get("GNM_WHISPER_MODEL")
    device = env.get("GNM_WHISPER_DEVICE")
    preview = env.get("GNM_WHISPER_PREVIEW")
    language = env.get("GNM_WHISPER_LANGUAGE")
    if model:
        device = device or "cpu"
        preview = preview or "shared"
        return model, device, preview, language or ("fr" if preview == "vulkan" else "")
    if device or preview:
        device = device or "cpu"
        preview = preview or "shared"
        default_model = LARGE if device == "cuda" else TURBO if preview == "vulkan" else "small"
        return default_model, device, preview, language or ("fr" if preview == "vulkan" else "")
    backend = whisper_auto_backend()
    if backend == "cuda":
        return LARGE, "cuda", "shared", language or ""
    if backend == "vulkan":
        if language and language != "fr":
            return "small", "cpu", "shared", language
        return LARGE, "cpu", "vulkan", "fr"
    return "small", "cpu", "shared", language or ""


def defaults():
    env = os.environ
    url = env.get("GNM_LLM_URL") or (
        ROUTER if env.get("OPENROUTER_API_KEY") else "local"
    )
    key = (
        ""
        if url == "local"
        else env.get("GNM_LLM_KEY", "")
        or (env.get("OPENROUTER_API_KEY", "") if url == ROUTER else "")
    )
    model = env.get("GNM_LLM_MODEL") or (
        DEFAULT
        if url == ROUTER
        else (
            Path(env["GNM_GGUF"]).stem
            if env.get("GNM_GGUF")
            else "Qwen3-4B-Instruct-2507"
        )
        if url == "local"
        else ""
    )
    try:
        reserve = int(
            env.get("GNM_STRATA_VRAM_RESERVE_MIB", inference.STRATA_RESERVE_MIB)
        )
    except ValueError:
        sys.exit("GNM_STRATA_VRAM_RESERVE_MIB must be a non-negative integer")
    whisper_model, whisper_device, whisper_preview, whisper_language = _whisper_settings(env)
    return dict(
        llm_engine="llama" if url == "local" else "api",
        strata_vram_reserve_mib=reserve,
        gguf=env.get("GNM_GGUF", ""),
        hf_url="",
        hf_sha256="",
        tts_default=env.get("GNM_TTS_DEFAULT", "auto"),
        tts_url=env.get("GNM_TTS_URL", "").rstrip("/"),
        tts_model=env.get("GNM_TTS_MODEL", ""),
        tts_voice=env.get("GNM_TTS_VOICE", ""),
        tts_key=env.get("GNM_TTS_KEY", ""),
        tts_style=env.get("GNM_TTS_STYLE", "default"),
        tts_parallel=int(env.get("GNM_TTS_PARALLEL", "2")),
        reactions=env.get("GNM_REACTIONS", "horizon"),
        url=url,
        key=key,
        model=model,
        persona=env.get("GNM_PERSONA", ""),
        hermes=env.get("GNM_HERMES", "1") == "1",
        whisper=whisper_model,
        whisper_preview=whisper_preview,
        whisper_device=whisper_device,
        language=whisper_language,
        accel=env.get("GNM_ACCEL", "auto"),
        port=int(env.get("GNM_PORT", "17821")),
        proxy=env.get("GNM_PROXY", "1" if env.get("RUNPOD_POD_ID") else "0") == "1",
        tts_port=15003,
        llm_port=18081,
        demo=env.get("GNM_DEMO", "1") == "1",
    )


def atomic_write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        out.write(data)
    os.replace(out.name, path)


def configure(*, tts_only=False):
    if __package__:
        from . import wizard
    else:
        import wizard
    previous = CFG.read_bytes() if CFG.exists() else None
    if tts_only and previous is None:
        sys.exit("Run the installer first")
    old = load_settings(previous) if previous is not None else defaults()
    try:
        c = wizard.choose_tts(old) if tts_only else wizard.choose(old, ROUTER, DEFAULT)
        validate(c)
        wizard.confirm(c)
    except (KeyboardInterrupt, EOFError):
        sys.exit("Cancelled; configuration unchanged.")
    if previous is not None:
        atomic_write(CFG.with_suffix(".json.bak"), previous)
    atomic_write(CFG, json.dumps(c, ensure_ascii=False, indent=2).encode())
    init()


def strata_gpu_available():
    # Target 16 GiB-class cards or larger; drivers can report less than nominal.
    minimum_mib = 15 * 1024
    if nvidia_available():
        sizes = _command_output(
            "nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"
        )
        rows = (line.strip() for line in sizes.splitlines())
        return any(int(s) >= minimum_mib for s in rows if s.isdecimal())
    # Vulkan support alone does not establish HIP support. Never count CPU pools.
    for agent in re.split(r"(?m)^\s*Agent\s+\d+\s*$", _command_output("rocminfo")):
        if not re.search(r"Device Type:\s+GPU\b", agent):
            continue
        pools = re.findall(r"Segment:\s+GLOBAL[^\n]*\n\s*Size:\s+(\d+).*?\bKB\b", agent)
        if any(int(size) >= minimum_mib * 1024 for size in pools):
            return True
    return False


def auto_defaults():
    """Only a fresh, unattended local installation may pick a different LLM."""
    c = defaults()
    if c["url"] != "local" or c["gguf"] or os.environ.get("GNM_LLM_MODEL"):
        return c
    if c["accel"] != "cpu" and strata_gpu_available():
        c.update(
            llm_engine="strata",
            model=inference.DEFAULT_STRATA_MODEL,
            hermes=os.environ.get("GNM_HERMES", "0") == "1",
        )
    return c


def init():
    if not CFG.exists():
        data = auto_defaults()
        validate(data)
        with CFG.open("x") as out:
            json.dump(data, out, ensure_ascii=False, indent=2)
    if not TOKEN.exists():
        with TOKEN.open("x") as out:
            print(secrets.token_urlsafe(32), file=out)
    CFG.chmod(0o600)
    TOKEN.chmod(0o600)


def load_settings(data):
    c = json.loads(data)
    c.setdefault("llm_engine", "llama" if c["url"] == "local" else "api")
    c.setdefault("tts_default", "auto")
    c.setdefault("tts_style", "default")
    c.setdefault("tts_parallel", 2)
    c.setdefault("reactions", "horizon")
    c.setdefault("whisper_preview", "shared")
    # Strip retired remote credentials before any subsequent config save.
    c.pop("typesafe_key", None)
    c.pop("jev_model", None)
    if c["reactions"] == "typesafe":
        c["reactions"] = "horizon"
    for name in (
        "gguf",
        "hf_url",
        "hf_sha256",
        "tts_url",
        "tts_model",
        "tts_voice",
        "tts_key",
    ):
        c.setdefault(name, "")
    return c


def config():
    c = load_settings(CFG.read_bytes())
    validate(c)
    if len(TOKEN.read_text().strip()) < 32:
        sys.exit("Invalid Studio token")
    return c


def whisper_auto_notice(c):
    if c.get("whisper_preview") == "vulkan":
        if c["whisper"] == LARGE:
            return "Whisper large-v3 : aperçu et transcription finale sur GPU Vulkan (fr)."
        return f"Aperçu Vulkan (fr), transcription finale {c['whisper']} sur CPU."
    if c["whisper_device"] == "cuda":
        return f"Whisper {c['whisper']} : GPU NVIDIA / CUDA."
    return f"Whisper {c['whisper']} sur CPU. Utilisez --large-cuda ou --large-vulkan pour exiger le GPU."


def require_whisper_hardware(c):
    # Keep the historical Turbo Vulkan/CPU fallback. Full Large v3 presets
    # are the explicitly GPU-required path.
    if c.get("whisper") != LARGE:
        return
    if c["whisper_device"] == "cuda" and not nvidia_available():
        sys.exit("Whisper GPU forcé : NVIDIA/CUDA inaccessible ; aucune bascule CPU.")
    if c.get("whisper_preview") == "vulkan" and not vulkan_gpu_available():
        sys.exit(
            "Whisper GPU forcé : aucun GPU AMD/Intel Vulkan accessible ; "
            "aucune bascule CPU."
        )


def model_path(c):
    if c["hf_url"]:
        return HOME / "gguf" / (c["hf_sha256"] + ".gguf")
    return Path(c["gguf"]) if c["gguf"] else HOME / "local.gguf"


def validate_url(url, suffix):
    try:
        u = urlsplit(url)
        valid = (
            u.hostname
            and u.username is None
            and not u.query
            and not u.fragment
            and "\\" not in url
            and not any(x.isspace() for x in url)
            and not u.path.rstrip("/").endswith(suffix)
            and u.port != 0
            and (
                u.scheme == "https"
                or (
                    u.scheme == "http"
                    and u.hostname in ("localhost", "127.0.0.1", "::1")
                )
            )
        )
    except ValueError:
        valid = False
    if not valid:
        sys.exit(
            "Invalid API base URL. Use HTTPS or loopback HTTP without credentials or endpoint suffix."
        )


def validate(c):
    if c["llm_engine"] != ("llama" if c["url"] == "local" else "api"):
        inference.validate(c)
    if c.get("tts_default", "auto") not in ("auto", "qwen"):
        sys.exit("tts_default must be auto or qwen")
    if c.get("reactions", "horizon") not in ("off", "local", "horizon", "minilm"):
        sys.exit("reactions must be off, horizon or minilm")
    if type(c.get("tts_parallel", 2)) is not int or c.get("tts_parallel", 2) not in (
        1,
        2,
    ):
        sys.exit("tts_parallel must be 1 or 2")
    if c["url"] != "local":
        validate_url(c["url"], "/chat/completions")
        if c["gguf"] or c["hf_url"]:
            sys.exit("Cannot combine a remote LLM with GGUF")
    if c["gguf"]:
        path = Path(c["gguf"])
        if c["hf_url"] or not path.is_absolute() or not path.is_file():
            sys.exit("Expected a single absolute GGUF file path")
        with path.open("rb") as f:
            if f.read(4) != b"GGUF":
                sys.exit("Not a GGUF file")
    if c["hf_url"] and not (
        re.fullmatch(
            r"https://huggingface\.co/[\w.-]+/[\w.-]+/resolve/[0-9a-f]{40}/[\w.%~/-]+\.[gG][gG][uU][fF]",
            c["hf_url"],
        )
        and re.fullmatch("[0-9a-f]{64}", c["hf_sha256"])
    ):
        sys.exit("Invalid Hugging Face revision or checksum")
    if c["tts_url"]:
        validate_url(c["tts_url"], "/audio/speech")
        if __package__:
            from . import tts
        else:
            import tts
        try:
            tts.validate(
                c["tts_url"],
                c["tts_model"],
                c["tts_voice"],
                c["tts_key"],
                c.get("tts_style", "default"),
            )
        except ValueError as exc:
            sys.exit(str(exc))
        if not c["tts_model"] or (
            c["tts_url"] != tts.FISH and not 1 <= len(c["tts_voice"]) <= 128
        ):
            sys.exit("Configure TTS model and voice ID (1–128 characters)")
    elif c["tts_key"] or c["tts_model"] or c["tts_voice"]:
        sys.exit("Set the TTS base URL or remove remote TTS settings")
    if c["url"] == "local" and c["key"]:
        sys.exit("Remove the remote API key when switching to local mode")
    if not c["model"] or (c["url"] == ROUTER and not c["key"]):
        sys.exit("Configure model and API key in config.json")
    if c["accel"] not in ("auto", "cpu", "cuda") or c["whisper_device"] not in (
        "cpu",
        "cuda",
    ):
        sys.exit("Invalid acceleration")
    preview = c.get("whisper_preview", "shared")
    if preview not in ("shared", "vulkan"):
        sys.exit("Whisper preview must be shared or vulkan")
    if preview == "vulkan" and (
        c["language"] != "fr"
        or (c["reactions"] == "off" and c["whisper"] != LARGE)
        or c["whisper_device"] != "cpu"
    ):
        sys.exit(
            "Use the French large-vulkan preset, or enable reactions for legacy Vulkan previews"
        )
    if not all(type(c[k]) is bool for k in ("proxy", "demo", "hermes")):
        sys.exit("Invalid boolean setting")
    ports = [c[k] for k in ("port", "llm_port", "tts_port")]
    if len(set(ports)) != 3 or not all(
        type(p) is int and 1024 <= p <= 65535 for p in ports
    ):
        sys.exit("Invalid port settings")


def needs_qwen(c):
    # Existing remote installations stay remote-only until explicitly changed.
    return not c["tts_url"] or c.get("tts_default") == "qwen"


def tts_environment(c):
    env = {"GNM_TTS_PARALLEL": str(c["tts_parallel"])}
    if needs_qwen(c):
        env.update(
            GNM_QWEN_HOME=str(HOME / "qwen"),
            GNM_QWEN_URL=f"http://{LOOP}:{c['tts_port']}",
            GNM_TTS_DEFAULT="qwen",
        )
    if c["tts_url"]:
        env.update(
            {
                "GNM_" + k.upper(): c[k]
                for k in ("tts_url", "tts_model", "tts_key", "tts_voice", "tts_style")
            }
        )
    return env


def environment(c):
    env = {
        k: v
        for k, v in os.environ.items()
        if k
        in (
            "PATH",
            "HOME",
            "LD_LIBRARY_PATH",
            "CUDA_VISIBLE_DEVICES",
            "NVIDIA_VISIBLE_DEVICES",
            "LANG",
            "TMPDIR",
            "SSL_CERT_FILE",
            "XDG_CACHE_HOME",
        )
    }
    env.update(
        GNM_CACHE_DIR=str(APP / "models"),
        JAX_PLATFORMS="cpu",
        OPENBLAS_NUM_THREADS="2",
        HF_HOME=str(HOME / "cache/hf"),
        HF_HUB_DISABLE_XET="1",
        HF_HUB_DISABLE_TELEMETRY="1",
        TOKENIZERS_PARALLELISM="false",
        GNM_WHISPER_MODEL=c["whisper"],
        GNM_WHISPER_DEVICE=c["whisper_device"],
        GNM_WHISPER_LANGUAGE=c["language"],
    )
    return env


def reaction_environment(c):
    """Return reaction settings for the Studio backend only."""
    mode = c.get("reactions", "horizon")
    env = {"GNM_REACTIONS": "horizon" if mode == "local" else mode}
    for key in ("DIR", "CONFIDENCE", "CONTEXT", "TIMEOUT_MS"):
        name = "GNM_HORIZON_" + key
        if os.environ.get(name):
            env[name] = os.environ[name]
    return env


def whisper_env(c, env):
    # Resolve before starting Python. Keep these libraries out of llama and Qwen.
    if c.get("whisper_preview") == "vulkan":
        result = dict(
            env,
            GNM_PREVIEW_PROFILE="vulkan",
            GNM_PREVIEW_VULKAN_DIR=str(
                HOME / "whisper-vulkan" / "large-v3"
                if c.get("whisper") == LARGE
                else HOME / "whisper-vulkan"
            ),
        )
        if c.get("whisper") == LARGE:
            if env.get("GNM_LANGUAGE_TURN") == "1":
                result["GNM_WHISPER_LANGUAGE"] = "auto"
            # CTranslate2 is not used in this mode. Never let a secondary
            # recognition path silently load a second Large model on CPU.
            result.update(
                GNM_WHISPER_DEVICE="vulkan",
                GNM_VULKAN_FINAL="1",
                GNM_WHISPER_GPU_REQUIRED="1",
            )
        else:
            result.pop("GNM_VULKAN_FINAL", None)
            result.pop("GNM_WHISPER_GPU_REQUIRED", None)
        return result
    if c["whisper_device"] != "cuda":
        return env
    paths = []
    for root in sorted((APP / ".venv/lib").glob("python*/site-packages/nvidia")):
        for package in ("cublas", "cudnn", "cuda_runtime", "cuda_nvrtc"):
            path = root / package / "lib"
            if path.is_dir():
                paths.append(str(path))
    if not paths:
        return env
    if env.get("LD_LIBRARY_PATH"):
        paths.append(env["LD_LIBRARY_PATH"])
    return dict(env, LD_LIBRARY_PATH=os.pathsep.join(paths))


def probe_whisper(c):
    sp.run(
        [PY, "-c", "from backend.portable import check_whisper; check_whisper()"],
        cwd=APP,
        env=whisper_env(c, environment(c)),
        check=True,
    )


def switch_whisper(c, device):
    changes = {"whisper_device": device, "whisper_preview": "shared"}
    if device == "large-cuda":
        changes.update(whisper=LARGE, whisper_device="cuda")
    elif device == "large-vulkan":
        changes.update(
            whisper=LARGE, whisper_device="cpu", whisper_preview="vulkan", language="fr"
        )
    elif device == "turbo-cuda":
        changes.update(whisper=TURBO, whisper_device="cuda")
    elif device == "turbo-vulkan":
        changes.update(
            whisper=TURBO, whisper_device="cpu", whisper_preview="vulkan", language="fr"
        )
    candidate = dict(c, **changes)
    validate(candidate)
    before = CFG.read_bytes()
    probe_whisper(candidate)
    if before != CFG.read_bytes():
        sys.exit("Configuration changed during probe; retry.")
    if candidate != c:
        atomic_write(CFG.with_suffix(".json.bak"), before)
        atomic_write(
            CFG,
            json.dumps(
                dict(json.loads(before), **changes),
                ensure_ascii=False,
                indent=2,
            ).encode(),
        )


def install_whisper_vulkan(profile="turbo"):
    sp.run(
        ["bash", APP / "deploy/whisper-vulkan.sh", profile],
        cwd=HOME,
        check=True,
    )


def install_whisper_cuda():
    sp.run(
        [
            HOME / "bin/uv",
            "pip",
            "install",
            "--python",
            PY,
            "-r",
            APP / "deploy/whisper-cuda.lock",
        ],
        cwd=HOME,
        env=dict(os.environ, UV_CACHE_DIR=str(HOME / "cache/uv")),
        check=True,
    )


def prepare_reactions(c):
    settings = reaction_environment(c)
    if settings["GNM_REACTIONS"] != "horizon":
        return
    env = {**environment(c), **settings}
    args = [PY, "scripts/prepare_horizon.py"]
    if os.getenv("HF_HUB_OFFLINE", "").lower() in ("1", "on", "yes", "true"):
        env["HF_HUB_OFFLINE"] = "1"
    else:
        args.append("--download")
    print("Preparing Horizon on CPU (verified local files first)...", flush=True)
    try:
        sp.run(args, cwd=APP, env=env, check=True)
    except sp.CalledProcessError:
        sys.exit(
            "Horizon preparation failed. Check disk, network and model paths, then run ./gnm prepare and ./gnm start. To skip Horizon set reactions to off in config.json."
        )


def prepare(c):
    require_whisper_hardware(c)
    env = environment(c)
    if c["hermes"]:
        sp.run(
            [
                HOME / "hermes/.venv/bin/python",
                "-I",
                "-c",
                "from run_agent import AIAgent",
            ],
            cwd=HOME,
            env=dict(
                env,
                HOME=str(HOME),
                HERMES_HOME=str(HOME / "probe"),
                HERMES_RUNTIME_DIR=str(HOME / "probe/runtime"),
            ),
            check=True,
        )
    if c["whisper_device"] == "cuda":
        install_whisper_cuda()
    elif c.get("whisper_preview") == "vulkan":
        install_whisper_vulkan("large-v3" if c.get("whisper") == LARGE else "turbo")
    probe_whisper(c)
    prepare_reactions(c)
    if c["demo"] and not any((APP / "avatars").glob("*/info.json")):
        sp.run([PY, "-m", "deploy.sample"], cwd=APP, env=env, check=True)


def alive():
    try:
        pid = int(PID.read_text())
        args = Path(f"/proc/{pid}/cmdline").read_bytes().split(b"\0")
        if args[1:3] == [os.fsencode(SCRIPT), b"run"] and os.getpgid(pid) == pid:
            return pid
    except (OSError, ValueError):
        pass
    return None


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def check(url, token=None):
    req = request.Request(
        url, headers={"Authorization": "Bearer " + token} if token else {}
    )
    opener = request.build_opener(request.ProxyHandler({}), NoRedirect())
    with opener.open(req, timeout=5) as r:
        return json.loads(r.read(4 * 1024 * 1024))


def model_loaded(result, model):
    # PolyStrata may also list installed models which are not resident.
    if not isinstance(result, dict) or not isinstance(result.get("data"), list):
        return False
    for item in result["data"]:
        if not isinstance(item, dict) or item.get("id") != model:
            continue
        status = item.get("status", "loaded")
        if isinstance(status, dict):
            status = status.get("value")
        if status == "loaded":
            return True
    return False


def verify_endpoint(c):
    validate_url(c["url"], "/chat/completions")
    try:
        result = check(c["url"].rstrip("/") + "/models", c["key"])
    except (OSError, ValueError):
        sys.exit("LLM /models failed: check server, base URL and API key")
    if not model_loaded(result, c["model"]):
        sys.exit("LLM model not loaded: use the exact ID returned by /models")


def voice_options(c):
    """Allow only explicit feature switches, never arbitrary environment keys."""
    options = c.get("voice_options", {})
    if not isinstance(options, dict):
        raise ValueError("voice_options must be an object")
    flags = ("language_turn", "perform", "anticipate", "guarded_draft", "local_turn",
             "anticipate_qwen", "vulkan_short_context")
    result = {"GNM_" + name.upper(): "1" for name in flags if options.get(name) is True}
    if options.get("smart_turn") is True:
        result["GNM_SMART_TURN"] = str(HOME / "smart-turn-v3.2-cpu.onnx")
    return result


def supervise(c):
    lock = (HOME / "manager.lock").open("a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    children = []
    env = environment(c)
    token = TOKEN.read_text().strip()

    def stop(*_):
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, stop)

    def healthy():
        if any(p.poll() is not None for p in children):
            raise RuntimeError("Service exited")

    def spawn(args, cwd, port, route, auth=None, extra=None, model=None):
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind((LOOP, port))
        p = sp.Popen(
            args, cwd=cwd, env={**env, **(extra or {})}, start_new_session=True
        )
        children.append(p)
        url = f"http://{LOOP}:{port}" + route
        deadline = time.monotonic() + (900 if model else 120)
        while time.monotonic() < deadline:
            healthy()
            try:
                result = check(url, auth)
                if model and not model_loaded(result, model):
                    time.sleep(0.5)
                    continue
                if auth:
                    try:
                        check(url)
                    except HTTPError as exc:
                        if exc.code != 401:
                            raise
                    else:
                        raise RuntimeError("Unauthenticated API")
                return
            except (OSError, json.JSONDecodeError):
                time.sleep(0.5)
        raise RuntimeError("Health check failed: " + route)

    try:
        READY.unlink(missing_ok=True)
        PID.write_text(str(os.getpid()))
        url = c["url"]
        if url == "local" and c["llm_engine"] == "llama":
            port = c["llm_port"]
            spawn(
                [
                    "./build/bin/llama-server",
                    "--host",
                    LOOP,
                    "--port",
                    str(port),
                    "-m",
                    model_path(c),
                    "-a",
                    c["model"],
                    "-c",
                    "65536" if c["hermes"] else "8192",
                    "-fa",
                    "on",
                    "-ctk",
                    "q8_0",
                    "-ctv",
                    "q4_0",
                    "-np",
                    "1",
                    "-t",
                    "4",
                    "--no-webui",
                ],
                HOME / "llama",
                port,
                "/health",
            )
        elif url == "local":
            port = c["llm_port"]
            cwd, args = inference.command(c, HOME)
            spawn(
                args, cwd, port, "/v1/models", model=c["model"],
                extra={
                    "PATH": str(args[0].parent) + os.pathsep + env.get("PATH", os.defpath),
                    "HF_HUB_OFFLINE": "1",
                    "VLLM_NO_USAGE_STATS": "1",
                },
            )
        if url == "local":
            url = f"http://{LOOP}:{port}/v1"
            if c["hermes"]:
                # Probe actual runtime context and tool policy, no generation.
                sp.run(
                    [
                        HOME / "hermes/.venv/bin/python",
                        "-I",
                        SCRIPT.with_name("hermes_turn.py"),
                    ],
                    input=json.dumps(
                        dict(url=url, key="", model=c["model"], messages=[])
                    ).encode(),
                    cwd=HOME,
                    env=dict(
                        env,
                        HOME=str(HOME),
                        HERMES_HOME=str(HOME / "probe"),
                        HERMES_RUNTIME_DIR=str(HOME / "probe/runtime"),
                    ),
                    check=True,
                    timeout=60,
                )
        elif c["llm_engine"] != "api":
            verify_endpoint(c)
        if needs_qwen(c):
            port = c["tts_port"]
            spawn(
                [
                    "./build/tts-server",
                    "--host",
                    LOOP,
                    "--port",
                    str(port),
                    "--lang",
                    "French",
                    "--model",
                    "models/qwen-talker-0.6b-customvoice-Q8_0.gguf",
                    "--codec",
                    "models/qwen-tokenizer-12hz-Q8_0.gguf",
                ],
                HOME / "qwen",
                port,
                "/health",
            )
        extra = dict(
            GNM_ENABLE_ANI="1",
            GNM_TOKEN=token,
            GNM_SECURE_COOKIE="1" if c["proxy"] else "0",
            GNM_LLM_URL=url,
            GNM_LLM_ENGINE=c["llm_engine"],
            GNM_LLM_MODEL=c["model"],
            GNM_LLM_KEY=c["key"],
            GNM_PERSONA=c["persona"],
            HF_HUB_OFFLINE="1",
        )
        extra.update(voice_options(c))
        extra.update(reaction_environment(c))
        extra.update(tts_environment(c))
        if c["hermes"]:
            extra["GNM_HERMES_PYTHON"] = str(HOME / "hermes/.venv/bin/python")
        spawn(
            [
                PY,
                "-m",
                "uvicorn",
                "backend.app:app",
                "--workers",
                "1",
                "--host",
                "0.0.0.0" if c["proxy"] else LOOP,
                "--port",
                str(c["port"]),
                "--ws-max-size",
                "6000000",
                "--no-access-log",
            ],
            APP,
            c["port"],
            "/api/v1/conversation/models",
            token,
            whisper_env(c, {**env, **extra}),
        )
        READY.write_text(str(os.getpid()))
        while True:
            time.sleep(1)
            healthy()
    finally:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        READY.unlink(missing_ok=True)
        for p in reversed(children):
            if p.poll() is None:
                try:
                    os.killpg(p.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    p.wait(timeout=6)
                except sp.TimeoutExpired:
                    os.killpg(p.pid, signal.SIGKILL)
                    p.wait()
        PID.unlink(missing_ok=True)


def main(cmd):
    os.umask(0o077)
    if not (HOME / ".portable").is_file():
        sys.exit("Not a portable deployment")
    if cmd == "init":
        init()
    pid = alive()
    if cmd in ("configure", "configure tts"):
        if pid:
            sys.exit("Stop Studio with ./gnm stop before reconfiguring")
        if not sys.stdin.isatty():
            sys.exit("Custom setup requires a terminal")
        return configure(tts_only=cmd == "configure tts")
    if cmd == "stop":
        if pid:
            os.kill(pid, signal.SIGTERM)
            for _ in range(230):
                if alive() != pid:
                    break
                time.sleep(0.1)
            else:
                sys.exit("Stop timed out")
        return
    if cmd == "token":
        return print(TOKEN.read_text().strip())
    c = config()
    if cmd == "init":
        return
    if cmd == "needs-qwen":
        return print("yes" if needs_qwen(c) else "no")
    if cmd in (
        "whisper cpu",
        "whisper cuda",
        "whisper check",
        "whisper large-cuda",
        "whisper large-vulkan",
        "whisper turbo-cuda",
        "whisper turbo-vulkan",
    ):
        if pid:
            sys.exit("Stop Studio with ./gnm stop before checking or changing Whisper")
        try:
            if cmd == "whisper check":
                return probe_whisper(c)
            if cmd in ("whisper cuda", "whisper large-cuda", "whisper turbo-cuda"):
                if cmd == "whisper large-cuda":
                    require_whisper_hardware(
                        dict(c, whisper=LARGE, whisper_device="cuda", whisper_preview="shared")
                    )
                install_whisper_cuda()
            elif cmd in ("whisper large-vulkan", "whisper turbo-vulkan"):
                if cmd == "whisper turbo-vulkan" and c["reactions"] == "off":
                    sys.exit("Enable reactions before installing Vulkan previews.")
                target = "large-v3" if cmd == "whisper large-vulkan" else "turbo"
                candidate = dict(
                    c,
                    whisper=LARGE if target == "large-v3" else TURBO,
                    whisper_device="cpu",
                    whisper_preview="vulkan",
                    language="fr",
                )
                if target == "large-v3":
                    require_whisper_hardware(candidate)
                install_whisper_vulkan(target)
            return switch_whisper(c, cmd.split()[1])
        except sp.CalledProcessError:
            sys.exit("Whisper setup or inference failed; configuration unchanged.")
    if cmd == "prepare":
        return prepare(c)
    if cmd == "run":
        return supervise(c)
    if cmd == "start" and not pid:
        with (HOME / "services.log").open("ab") as log:
            p = sp.Popen(
                [sys.executable, SCRIPT, "run"],
                stdin=sp.DEVNULL,
                stdout=log,
                stderr=log,
                start_new_session=True,
            )
        deadline = time.monotonic() + (1300 if c["url"] == "local" and c["llm_engine"] != "llama" else 400)
        while time.monotonic() < deadline:
            if p.poll() is not None:
                sys.exit("Launch failed: see " + str(HOME / "services.log"))
            if READY.exists() and READY.read_text() == str(p.pid):
                break
            time.sleep(0.5)
        else:
            p.terminate()
            sys.exit("Startup timed out: see " + str(HOME / "services.log"))
    if cmd not in ("start", "status"):
        sys.exit(
            "Usage: gnm start|stop|status|token|prepare|configure [tts]|whisper check|cpu|cuda|large-cuda|large-vulkan|turbo-cuda|turbo-vulkan"
        )
    if not alive() or not READY.is_file():
        sys.exit("Stopped or starting")
    port = c["port"]
    info = check(
        f"http://{LOOP}:{port}/api/v1/conversation/models", TOKEN.read_text().strip()
    )
    print(
        "Studio ready:",
        c["llm_engine"],
        info["portable"],
        info["polystrata"],
        "| Whisper",
        c["whisper"],
        whisper_env(c, environment(c))["GNM_WHISPER_DEVICE"],
        "| Preview:",
        c["whisper_preview"],
        "| TTS:",
        " + ".join(
            (["Qwen"] if needs_qwen(c) else [])
            + ([c["tts_model"]] if c["tts_url"] else [])
        ),
        "| Reactions:",
        reaction_environment(c)["GNM_REACTIONS"],
    )
    if c["proxy"]:
        pod = os.getenv("RUNPOD_POD_ID")
        print(
            f"https://{pod}-{port}.proxy.runpod.net/"
            if pod
            else f"HTTPS proxy required on port {port}"
        )
    else:
        print(f"http://127.0.0.1:{port}/ (use an SSH tunnel on remote servers)")
    launcher = "./gnm" if (HOME / ".docker").is_file() else HOME / "gnm"
    print("Show access token:", launcher, "token")


if __name__ == "__main__":
    args = sys.argv[1:]
    if args in (
        ["configure", "tts"],
        ["whisper", "check"],
        ["whisper", "cpu"],
        ["whisper", "cuda"],
        ["whisper", "large-cuda"],
        ["whisper", "large-vulkan"],
        ["whisper", "turbo-cuda"],
        ["whisper", "turbo-vulkan"],
    ):
        main(" ".join(args))
    else:
        main(args[0] if len(args) == 1 else "help")
