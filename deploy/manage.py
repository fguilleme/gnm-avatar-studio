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


TURBO = "large-v3-turbo"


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
    device = env.get("GNM_WHISPER_DEVICE", "cpu")
    preview = env.get("GNM_WHISPER_PREVIEW", "shared")
    default_model = TURBO if device == "cuda" or preview == "vulkan" else "small"
    return dict(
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
        whisper=env.get("GNM_WHISPER_MODEL", default_model),
        whisper_preview=preview,
        whisper_device=device,
        language=env.get("GNM_WHISPER_LANGUAGE", "fr" if preview == "vulkan" else ""),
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


def init():
    if not CFG.exists():
        data = defaults()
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
        c["language"] != "fr" or c["reactions"] == "off" or c["whisper_device"] != "cpu"
    ):
        sys.exit(
            "Vulkan previews require fr, reactions enabled and CPU final recognition"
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
        return dict(
            env,
            GNM_PREVIEW_PROFILE="vulkan",
            GNM_PREVIEW_VULKAN_DIR=str(HOME / "whisper-vulkan"),
        )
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
    if device == "turbo-cuda":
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


def install_whisper_vulkan():
    sp.run(["bash", APP / "deploy/whisper-vulkan.sh"], cwd=HOME, check=True)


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
        install_whisper_vulkan()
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


def check(url, token=None):
    req = request.Request(
        url, headers={"Authorization": "Bearer " + token} if token else {}
    )
    with request.build_opener(request.ProxyHandler({})).open(req, timeout=3) as r:
        return json.load(r)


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

    def spawn(args, cwd, port, route, auth=None, extra=None):
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind((LOOP, port))
        p = sp.Popen(
            args, cwd=cwd, env={**env, **(extra or {})}, start_new_session=True
        )
        children.append(p)
        url = f"http://{LOOP}:{port}" + route
        for _ in range(240):
            healthy()
            try:
                check(url, auth)
                if auth:
                    try:
                        check(url)
                    except HTTPError as exc:
                        if exc.code != 401:
                            raise
                    else:
                        raise RuntimeError("Unauthenticated API")
                return
            except OSError:
                time.sleep(0.5)
        raise RuntimeError("Health check failed: " + route)

    try:
        READY.unlink(missing_ok=True)
        PID.write_text(str(os.getpid()))
        url = c["url"]
        if url == "local":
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
            GNM_LLM_MODEL=c["model"],
            GNM_LLM_KEY=c["key"],
            GNM_PERSONA=c["persona"],
            HF_HUB_OFFLINE="1",
        )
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
        "whisper turbo-cuda",
        "whisper turbo-vulkan",
    ):
        if pid:
            sys.exit("Stop Studio with ./gnm stop before checking or changing Whisper")
        try:
            if cmd == "whisper check":
                return probe_whisper(c)
            if cmd in ("whisper cuda", "whisper turbo-cuda"):
                install_whisper_cuda()
            elif cmd == "whisper turbo-vulkan":
                if c["reactions"] == "off":
                    sys.exit("Enable reactions before installing Vulkan previews.")
                install_whisper_vulkan()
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
        for _ in range(800):
            if p.poll() is not None:
                sys.exit("Launch failed: see " + str(HOME / "services.log"))
            if READY.exists() and READY.read_text() == str(p.pid):
                break
            time.sleep(0.5)
    if cmd not in ("start", "status"):
        sys.exit(
            "Usage: gnm start|stop|status|token|prepare|configure [tts]|whisper check|cpu|cuda|turbo-cuda|turbo-vulkan"
        )
    if not alive() or not READY.is_file():
        sys.exit("Stopped or starting")
    port = c["port"]
    info = check(
        f"http://{LOOP}:{port}/api/v1/conversation/models", TOKEN.read_text().strip()
    )
    print(
        "Studio ready:",
        info["portable"],
        info["polystrata"],
        "| Whisper",
        c["whisper"],
        c["whisper_device"],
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
    print("Show access token:", HOME / "gnm", "token")


if __name__ == "__main__":
    args = sys.argv[1:]
    if args in (
        ["configure", "tts"],
        ["whisper", "check"],
        ["whisper", "cpu"],
        ["whisper", "cuda"],
        ["whisper", "turbo-cuda"],
        ["whisper", "turbo-vulkan"],
    ):
        main(" ".join(args))
    else:
        main(args[0] if len(args) == 1 else "help")
