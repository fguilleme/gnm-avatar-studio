"""Exercise the complete portable wizard without installing GPU runtimes."""

import json
from pathlib import Path
import subprocess

import pytest
from deploy import manage, wizard


ENGINES = [("6", "strata", 8081), ("7", "vllm", 8000), ("8", "sglang", 30000)]


def choose(monkeypatch, options, old=None):
    answers = iter([*options, "direct", "large-v3", "cuda", "1", "auto"])
    monkeypatch.setattr("builtins.input", lambda prompt: next(answers))
    monkeypatch.setattr(wizard, "getpass", lambda prompt: "")
    cfg = wizard.choose(old or manage.defaults(), manage.ROUTER, manage.DEFAULT)
    manage.validate(cfg)
    assert next(answers, None) is None
    return cfg


@pytest.mark.parametrize("number,engine,port", ENGINES)
def test_managed_engine(monkeypatch, number, engine, port):
    old = dict(manage.defaults(), url=manage.ROUTER, key="fixture", hermes=True)
    cfg = choose(monkeypatch, [number, "local", ""], old)
    assert cfg["llm_engine"] == engine and cfg["url"] == "local"
    assert not any(cfg[k] for k in ("gguf", "hf_url", "key"))
    assert cfg["model"] == (
        "qwen4-35b-a3b-ud-q4_k_xl"
        if engine == "strata"
        else "Qwen/Qwen3-4B-Instruct-2507"
    )
    assert choose(monkeypatch, ["", "", ""], cfg) == cfg
    assert manage.load_settings(json.dumps(cfg)) == cfg
    from deploy import inference

    cwd, cmd = inference.command(cfg, Path("/opt/studio"))
    args = list(map(str, cmd))
    assert args[args.index("--host") + 1] == "127.0.0.1"
    assert args[args.index("--port") + 1] == str(cfg["llm_port"])
    assert "fixture" not in str(cmd) and "llama-server" not in str(cmd)
    if engine == "strata":
        assert (
            cwd.name == "terminal"
            and args[args.index("--config") + 1] == "strata-qwen4-ud-q4_k_xl.json"
        )
    else:
        assert args[args.index("--served-model-name") + 1] == cfg["model"]
        assert "8192" in args and "0.65" in args and "--trust-remote-code" not in args
    for bad in (
        dict(gguf="/tmp/x.gguf"),
        dict(model="--bad"),
        dict(llm_engine="unsafe"),
    ):
        with pytest.raises(SystemExit):
            manage.validate(dict(cfg, **bad))


@pytest.mark.parametrize("number,engine,port", ENGINES)
def test_connect_existing(monkeypatch, number, engine, port):
    old = dict(manage.defaults(), url=manage.ROUTER, key="fixture")
    cfg = choose(monkeypatch, [number, "existing", "", "model-1"], old)
    assert cfg["llm_engine"] == engine and not cfg["key"]
    assert cfg["url"] == f"http://127.0.0.1:{port}/v1"
    assert choose(monkeypatch, ["", "", "", ""], cfg) == cfg
    assert choose(monkeypatch, ["1"], cfg)["llm_engine"] == "llama"
    with pytest.raises(SystemExit):
        manage.validate(dict(cfg, url="http://outside.test/v1"))


def test_strata_reserve_is_independent_of_context(monkeypatch):
    from deploy import inference

    monkeypatch.setenv("GNM_STRATA_VRAM_RESERVE_MIB", "9216")
    cfg = choose(monkeypatch, ["6", "local", ""])
    monkeypatch.delenv("GNM_STRATA_VRAM_RESERVE_MIB")
    args = inference.strata_setup(manage.load_settings(json.dumps(cfg)))
    assert args[args.index("--vram-reserve-mib") + 1] == "9216"
    assert args[args.index("--context") + 1] == "8192"
    for value in (-1, True, "invalid"):
        with pytest.raises(SystemExit, match="strata_vram_reserve_mib"):
            manage.validate(dict(cfg, strata_vram_reserve_mib=value))


def test_legacy_modes():
    for url, engine in [("local", "llama"), (manage.ROUTER, "api")]:
        old = dict(manage.defaults(), url=url)
        old.pop("llm_engine", None)
        assert manage.load_settings(json.dumps(old))["llm_engine"] == engine


def test_no_build_for_external(tmp_path):
    script = manage.SCRIPT.with_name("engines.sh")
    subprocess.run(
        [
            "bash",
            "-ec",
            'llm=https://elsewhere.test/v1; build_qwen=no; llm_engine=vllm; source "$1"',
            "bash",
            script,
        ],
        cwd=tmp_path,
        check=True,
    )
    assert not list(tmp_path.iterdir())


def test_model_readiness():
    for status in (None, {"value": "loaded"}, "loaded", {"value": "unloaded"}):
        item = {"id": "model"}
        if status:
            item["status"] = status
        assert manage.model_loaded({"data": [item]}, "model") == (
            status != {"value": "unloaded"}
        )
        assert not manage.model_loaded({"data": [item]}, "wrong")
    assert not manage.model_loaded({}, "model")


def test_existing_endpoint_rejects_redirect():
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    paths = []

    class Redirect(BaseHTTPRequestHandler):
        def do_GET(self):
            paths.append(self.path)
            self.send_response(302)
            self.send_header("Location", "/untrusted")
            self.end_headers()

    with HTTPServer(("127.0.0.1", 0), Redirect) as server:
        worker = threading.Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.02}
        )
        worker.start()
        try:
            cfg = dict(
                manage.defaults(),
                llm_engine="strata",
                url=f"http://127.0.0.1:{server.server_port}/v1",
                key="fixture",
            )
            with pytest.raises(SystemExit, match="models"):
                manage.verify_endpoint(cfg)
            assert paths == ["/v1/models"]
        finally:
            server.shutdown()
            worker.join()


def test_setup_uses_selected_engine(tmp_path):
    script = manage.SCRIPT.with_name("engines.sh")
    # Intercept the expensive install function; no checkout, CUDA or model files.
    for engine in ("strata", "vllm", "sglang"):
        out = subprocess.check_output(
            [
                "bash",
                "-ec",
                '''llm=local; build_qwen=no; llm_engine=$2; accel=cpu
                setup_gpu_llm() { printf '%s' "$llm_engine"; }
                checkout() { exit 31; }
                source "$1"''',
                "bash",
                script,
                engine,
            ],
            cwd=tmp_path,
            text=True,
        )
        assert out == engine


@pytest.mark.parametrize("number,engine", [("7", "vllm"), ("8", "sglang")])
def test_cuda_install_fails_before_download(monkeypatch, tmp_path, number, engine):
    from deploy import inference

    cfg = choose(monkeypatch, [number, "local", ""])
    monkeypatch.setenv("PATH", str(tmp_path))
    with pytest.raises(SystemExit, match=f"Managed {engine} requires NVIDIA CUDA"):
        inference.install(cfg, tmp_path)
    assert not list(tmp_path.iterdir())


def test_strata_setup_matches_launch(monkeypatch):
    from deploy import inference

    cfg = choose(monkeypatch, ["6", "local", "UD-Q2_K_XL"])
    args = inference.strata_setup(cfg)
    assert args[args.index("--model") + 1] == "UD-Q2_K_XL"
    assert "--no-start" in args and "--no-browser" in args
    assert args[args.index("--vram-reserve-mib") + 1] == "8192"
    assert (
        "strata-qwen4-ud-q2_k_xl.json" in inference.command(cfg, Path("/opt/studio"))[1]
    )