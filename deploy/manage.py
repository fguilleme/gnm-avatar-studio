#!/usr/bin/env python3
"""Private single-user deployment manager for containers and Linux servers."""

import fcntl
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


def init():
    if not CFG.exists():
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
            else "Qwen3-4B-Instruct-2507"
            if url == "local"
            else ""
        )
        data = dict(
            url=url,
            key=key,
            model=model,
            persona=env.get("GNM_PERSONA", ""),
            hermes=env.get("GNM_HERMES", "1") == "1",
            whisper=env.get("GNM_WHISPER_MODEL", "small"),
            whisper_device=env.get("GNM_WHISPER_DEVICE", "cpu"),
            language=env.get("GNM_WHISPER_LANGUAGE", ""),
            accel=env.get("GNM_ACCEL", "auto"),
            port=int(env.get("GNM_PORT", "17821")),
            proxy=env.get("GNM_PROXY", "1" if env.get("RUNPOD_POD_ID") else "0") == "1",
            tts_port=15003,
            llm_port=18081,
            demo=env.get("GNM_DEMO", "1") == "1",
        )
        with CFG.open("x") as out:
            json.dump(data, out, ensure_ascii=False, indent=2)
    if not TOKEN.exists():
        with TOKEN.open("x") as out:
            print(secrets.token_urlsafe(32), file=out)
    CFG.chmod(0o600)
    TOKEN.chmod(0o600)


def config():
    c = json.loads(CFG.read_text())
    u = urlsplit(c["url"])
    if c["url"] != "local" and (
        not u.hostname
        or u.username is not None
        or u.query
        or u.fragment
        or "\\" in c["url"]
        or not (
            u.scheme == "https"
            or (u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1", "::1"))
        )
    ):
        sys.exit("Invalid URL. Use local, HTTPS or loopback HTTP.")
    if c["url"] == "local" and c["key"]:
        sys.exit("Remove the remote API key when switching to local mode")
    if not c["model"] or (c["url"] == ROUTER and not c["key"]):
        sys.exit("Configure model and API key in config.json")
    if c["accel"] not in ("auto", "cpu", "cuda") or c["whisper_device"] not in (
        "cpu",
        "cuda",
    ):
        sys.exit("Invalid acceleration")
    if not all(type(c[k]) is bool for k in ("proxy", "demo", "hermes")):
        sys.exit("Invalid boolean setting")
    ports = [c[k] for k in ("port", "llm_port", "tts_port")]
    if len(set(ports)) != 3 or not all(
        type(p) is int and 1024 <= p <= 65535 for p in ports
    ):
        sys.exit("Invalid port settings")
    if len(TOKEN.read_text().strip()) < 32:
        sys.exit("Invalid Studio token")
    return c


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
        GNM_WHISPER_MODEL=c["whisper"],
        GNM_WHISPER_DEVICE=c["whisper_device"],
        GNM_WHISPER_LANGUAGE=c["language"],
    )
    return env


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
    sp.run(
        [PY, "-c", "from backend.portable import whisper;whisper()"],
        cwd=APP,
        env=env,
        check=True,
    )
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
                    HOME / "local.gguf",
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
            GNM_QWEN_HOME=str(HOME / "qwen"),
            GNM_QWEN_URL=f"http://{LOOP}:{port}",
            HF_HUB_OFFLINE="1",
        )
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
            extra,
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
        sys.exit("Usage: gnm start|stop|status|token")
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
        "| Qwen TTS",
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
    main(sys.argv[1] if len(sys.argv) == 2 else "help")
