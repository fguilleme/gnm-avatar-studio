"""Interactive portable settings. Runs before any Python packages are installed."""

from getpass import getpass, GetPassWarning
import warnings
import json
from pathlib import Path
import re
from urllib.parse import quote
from urllib.request import urlopen

REPO = r"[A-Za-z0-9_][A-Za-z0-9_.-]*/[A-Za-z0-9_][A-Za-z0-9_.-]*"


def ask(label, default="", options=()):
    while True:
        value = (
            input(label + (f" [{default}]" if default else "") + ": ").strip()
            or default
        )
        if value and value.isprintable() and (not options or value in options):
            return value
        print(
            "Choose one of: " + ", ".join(options)
            if options
            else "A value is required."
        )


def credential(label, old):
    hint = "Enter keeps previous; - clears" if old else "optional"
    with warnings.catch_warnings():
        warnings.simplefilter("error", GetPassWarning)
        try:
            value = getpass(f"{label} API key ({hint}): ").strip()
        except GetPassWarning:
            raise SystemExit("Cannot read keys securely from this terminal.") from None
    return "" if value == "-" else value or old


def candidates(items):
    result = []
    for item in items:
        name = item.get("rfilename", "")
        digest = (item.get("lfs") or {}).get("sha256", "")
        if (
            name.lower().endswith(".gguf")
            and name.isprintable()
            and not set(name.split("/")) & {"", ".", ".."}
            and "\\" not in name
            # DSpark and DFlash drafts need a separate target model. They may
            # be the only unsplit files in an otherwise sharded repository.
            and not re.search(
                r"mmproj|imatrix|-\d+-of-\d+\.gguf$|(?:^|[/_.-])d(?:spark|flash)\d*(?:[/_.-]|$)",
                name,
                re.I,
            )
            and re.fullmatch("[0-9a-f]{64}", digest)
        ):
            result.append((name, item.get("size", 0), digest))
    return sorted(result)


def hugging_face(c):
    repo = ask("Public Hugging Face GGUF repo (owner/name)")
    if not re.fullmatch(REPO, repo):
        raise SystemExit("Expected owner/name")
    try:
        with urlopen(
            f"https://huggingface.co/api/models/{repo}?blobs=true", timeout=30
        ) as resp:
            meta = json.loads(resp.read(8 * 1024 * 1024))
        files = candidates(meta["siblings"])
        revision = meta["sha"]
    except (OSError, ValueError, KeyError) as exc:
        raise SystemExit("Cannot read public model metadata: " + str(exc)) from None
    if not files or not re.fullmatch("[0-9a-f]{40}", revision):
        raise SystemExit(
            "No verified single-file GGUF found. Choose another public repository."
        )
    for index, (name, size, _) in enumerate(files, 1):
        print(f"  {index}. {name} ({size / 1e9:.2f} GB)")
    index = ask("File number", options=tuple(str(n + 1) for n in range(len(files))))
    name, _, sha = files[int(index) - 1]
    c.update(
        model=Path(name).stem,
        hf_url=f"https://huggingface.co/{repo}/resolve/{revision}/{quote(name)}",
        hf_sha256=sha,
    )


def choose(old, router, default_model):
    c = dict(old)
    print("GNM Studio — custom installation (Ctrl-C cancels before saving)")
    print(
        "1. Local Qwen3 4B (bundled)\n2. Local Hugging Face GGUF\n3. Existing GGUF file\n4. OpenRouter\n5. Compatible Chat Completions API"
    )
    current = (
        "4"
        if c["url"] == router
        else "5"
        if c["url"] != "local"
        else "3"
        if c.get("gguf")
        else "2"
        if c.get("hf_url")
        else "1"
    )
    kind = ask("LLM", current, tuple("12345"))
    c.update(
        url="local",
        key="",
        model="Qwen3-4B-Instruct-2507",
        gguf="",
        hf_url="",
        hf_sha256="",
    )
    if kind == "2":
        if (
            not old.get("hf_url")
            or ask("Keep pinned " + old["model"] + "? y/n", "y", ("y", "n")) == "n"
        ):
            hugging_face(c)
        else:
            for k in ("model", "hf_url", "hf_sha256"):
                c[k] = old[k]
    elif kind == "3":
        file = Path(ask("Absolute GGUF path", old.get("gguf", ""))).expanduser()
        c.update(gguf=str(file), model=file.stem)
    elif kind in ("4", "5"):
        url = (
            router
            if kind == "4"
            else ask(
                "LLM base URL including /v1", old["url"] if current == "5" else ""
            ).rstrip("/")
        )
        same = url == old["url"]
        model = ask(
            "LLM model ID",
            old["model"] if same else default_model if kind == "4" else "",
        )
        c.update(
            url=url, model=model, key=credential("LLM", old["key"] if same else "")
        )
    c["hermes"] = (
        ask(
            "Conversation (direct/hermes; Hermes needs a large context)",
            "hermes"
            if old["hermes"]
            and (
                kind == "1"
                or (
                    kind == current
                    and old.get("url") == c["url"]
                    and old.get("model") == c["model"]
                )
            )
            else "direct",
            ("direct", "hermes"),
        )
        == "hermes"
    )
    print(
        "Whisper: tiny, base, small, medium, large-v2, large-v3, turbo or CTranslate2 repo/directory"
    )
    model = ask("Whisper model", c["whisper"])
    if model.startswith(("/", "~")):
        path = Path(model).expanduser()
        if not (path / "model.bin").is_file():
            raise SystemExit("Expected a CTranslate2 model directory")
        model = str(path)
    elif not re.fullmatch(REPO, model) and not re.fullmatch(
        r"(?:tiny|base|small|medium)(?:\.en)?|large(?:-v[123])?|large-v3-turbo|turbo|distil-(?:large-v[23]|medium\.en|small\.en|large-v3\.5)",
        model,
    ):
        raise SystemExit(
            "Unknown Whisper preset; specify a CTranslate2 owner/repo or absolute path."
        )
    c["whisper"] = model
    c["whisper_device"] = ask(
        "Whisper device (cpu/cuda)", c["whisper_device"], ("cpu", "cuda")
    )
    c.update(tts_url="", tts_model="", tts_voice="", tts_key="")
    if (
        ask(
            "TTS: 1. Local Qwen  2. Compatible speech API",
            "2" if old.get("tts_url") else "1",
            ("1", "2"),
        )
        == "2"
    ):
        url = ask("TTS base URL including /v1", old.get("tts_url", "")).rstrip("/")
        same = url == old.get("tts_url")
        c.update(
            tts_url=url,
            tts_model=ask("TTS model ID", old.get("tts_model", "") if same else ""),
            tts_voice=ask("Voice ID", old.get("tts_voice", "") if same else ""),
            tts_key=credential("TTS", old.get("tts_key", "") if same else ""),
        )
    if c["url"] == "local" or not c["tts_url"]:
        c["accel"] = ask(
            "Local engine build (auto/cpu/cuda)", c["accel"], ("auto", "cpu", "cuda")
        )
    return c


def confirm(c):
    print(
        "LLM:",
        c["hf_url"] or c["gguf"] or c["url"],
        c["model"],
        "Hermes" if c["hermes"] else "direct",
    )
    print("Whisper:", c["whisper"], c["whisper_device"], "| Local build:", c["accel"])
    print("TTS:", c["tts_url"] or "local Qwen", c["tts_model"], c["tts_voice"])
    if c["url"] != "local":
        print("The LLM provider receives the conversation.")
    if c["tts_url"]:
        print("The TTS provider receives reply text. Requests may incur charges.")
    if ask("Save configuration and proceed? y/n", "n", ("y", "n")) != "y":
        raise SystemExit("Cancelled; configuration unchanged.")
