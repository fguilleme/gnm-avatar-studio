"""Interactive portable settings. Runs before any Python packages are installed."""

import csv
from io import StringIO
from getpass import getpass, GetPassWarning
import warnings
import json
from pathlib import Path
import re
from http.client import HTTPException
from urllib.parse import quote, urlencode
from urllib.request import (
    HTTPRedirectHandler,
    ProxyHandler,
    Request,
    build_opener,
    urlopen,
)

if __package__:
    from . import inference, tts
else:
    import inference
    import tts

REPO = inference.REPO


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


def credential(label, old, *, required=False):
    hint = (
        "Enter keeps previous; - clears"
        if old
        else ("required" if required else "optional")
    )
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


def gpu_engine(c, old, engine):
    c["llm_engine"] = engine
    same = engine == old.get("llm_engine")
    previous = same and old["url"] != "local"
    mode = ask(
        "GPU engine (local = install and manage, existing = connect only)",
        "existing" if previous else "local", ("local", "existing"),
    )
    if mode == "existing":
        endpoint = ask(
            "LLM base URL including /v1",
            old["url"] if previous else f"http://127.0.0.1:{inference.PORTS[engine]}/v1",
        ).rstrip("/")
        if endpoint == "local":
            raise SystemExit("Expected a server URL")
        reuse = previous and endpoint == old["url"]
        c.update(
            url=endpoint,
            model=ask("Exact served model ID", old["model"] if reuse else ""),
            key=credential("LLM", old["key"] if reuse else ""),
        )
        return
    if engine == "strata":
        print("PolyStrata · Qwen4 35B A3B · NVIDIA CUDA / AMD HIP · 25–37 GB download plus dependencies")
        quant = ask(
            "Quantization (" + "/".join(inference.QUANTS) + ")",
            inference.STRATA.get(old["model"], inference.QUANTS[0]), inference.QUANTS,
        )
        c["model"] = f"qwen4-35b-a3b-{quant.lower()}"
        return
    print("Managed installation requires NVIDIA CUDA. Use existing for a separate ROCm server.")
    current = same and not previous
    model = ask("Public Hugging Face chat model (Safetensors, owner/name)",
                old["model"] if current else inference.DEFAULT_REPO)
    if current and model == old["model"]:
        revision = old["model_revision"]
    elif model == inference.DEFAULT_REPO:
        revision = inference.DEFAULT_REVISION
    else:
        if not re.fullmatch(REPO, model):
            raise SystemExit("Expected owner/name")
        try:
            with urlopen(f"https://huggingface.co/api/models/{model}", timeout=30) as resp:
                meta = json.loads(resp.read(8 * 1024 * 1024))
            revision = meta["sha"]
            if meta.get("gated") or not any(
                re.fullmatch(r"model(?:-\d+-of-\d+)?\.safetensors", item["rfilename"])
                for item in meta["siblings"]
            ):
                raise SystemExit("Expected public Safetensors model weights")
        except (OSError, ValueError, KeyError) as exc:
            raise SystemExit("Cannot read public model metadata: " + str(exc)) from None
    c.update(model=model, model_revision=revision)


def choose(old, router, default_model):
    c = dict(old)
    print("GNM Studio — custom installation (Ctrl-C cancels before saving)")
    print(
        "1. llama.cpp · local Qwen3 4B (bundled)\n2. llama.cpp · Hugging Face GGUF\n"
        "3. llama.cpp · existing GGUF file\n4. OpenRouter\n5. Compatible Chat Completions API\n"
        "6. PolyStrata · install or connect\n7. vLLM · install or connect\n8. SGLang · install or connect"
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
    for number, engine in inference.ENGINES.items():
        if engine == old.get("llm_engine"):
            current = number
    kind = ask("LLM", current, (*"12345", *inference.ENGINES))
    c.pop("model_revision", None)
    c.update(
        llm_engine="api" if kind in ("4", "5") else "llama",
        url="local",
        key="",
        model="Qwen3-4B-Instruct-2507",
        gguf="",
        hf_url="",
        hf_sha256="",
    )
    if kind in inference.ENGINES:
        gpu_engine(c, old, inference.ENGINES[kind])
    elif kind == "2":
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
    print(
        "cpu/cuda keep your model. large-cuda selects Large v3 on NVIDIA. "
        "large-vulkan selects French Large v3 preview and final on Vulkan. "
        "turbo-cuda and turbo-vulkan keep the legacy Turbo choices."
    )
    current_device = (
        "vulkan" if c.get("whisper_preview") == "vulkan" else c["whisper_device"]
    )
    options = (
        "cpu",
        "cuda",
        "large-cuda",
        "large-vulkan",
        "turbo-cuda",
        "turbo-vulkan",
    )
    if current_device == "vulkan":
        options += (
            "vulkan",
        )  # Keep a custom CPU model on a previously configured install.
    mode = ask(
        "Whisper device or preset (" + "/".join(options) + ")", current_device, options
    )
    if mode == "large-cuda":
        c["whisper"] = "large-v3"
        mode = "cuda"
    elif mode == "large-vulkan":
        c["whisper"] = "large-v3"
        mode = "vulkan"
    elif mode.startswith("turbo-"):
        c["whisper"] = "large-v3-turbo"
        mode = mode[6:]
    c["whisper_preview"] = "vulkan" if mode == "vulkan" else "shared"
    c["whisper_device"] = "cuda" if mode == "cuda" else "cpu"
    if mode == "vulkan":
        c["language"] = "fr"
    c = choose_tts(c)
    if c["llm_engine"] == "llama" or not c["tts_url"] or c["tts_default"] == "qwen":
        c["accel"] = ask(
            "llama.cpp / Qwen TTS build (auto/cpu/cuda)", c["accel"], ("auto", "cpu", "cuda")
        )
    return c


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def read_catalogue(request, timeout):
    return build_opener(ProxyHandler({}), NoRedirect()).open(request, timeout=timeout)


def catalogue(url, key, language):
    endpoint, collection, identity, label = {
        tts.ELEVEN: (
            "https://api.elevenlabs.io/v2/voices",
            "voices",
            "voice_id",
            "name",
        ),
        tts.MISTRAL: ("https://api.mistral.ai/v2/audio/voices", "data", "id", "name"),
        tts.FISH: ("https://api.fish.audio/model", "items", "_id", "title"),
    }[url]
    query = {"page_size": 20}
    if language != "*":
        query["language"] = language
    request = Request(endpoint + "?" + urlencode(query), headers=tts.auth(url, key))
    with read_catalogue(request, timeout=10) as response:
        data = json.loads(response.read(2 * 1024 * 1024))
    voices = []
    for item in data[collection][:100]:
        uid = item.get(identity)
        if url == tts.MISTRAL:
            uid = item.get("slug") or uid
        if isinstance(uid, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", uid):
            name = "".join(
                ch for ch in str(item.get(label, ""))[:64] if ch.isprintable()
            )
            voices.append((uid, name))
    return voices


def pick_voice(url, key, default):
    while True:
        prompt = (
            "Fish names (comma-separated), Name=ID, ID or ?"
            if url == tts.FISH
            else "Voice ID or ? to fetch voices with your key"
        )
        value = ask(prompt, default)
        if value != "?":
            return value
        language = ask("Language code (fr, en, * for all)", "fr")
        try:
            voices = catalogue(url, key, language)
        except (
            HTTPException,
            OSError,
            ValueError,
            TypeError,
            KeyError,
            AttributeError,
            RecursionError,
        ):
            print(
                "Cannot list voices. Check API key, permissions or network; enter an ID manually."
            )
            continue
        if not voices:
            print("No voices returned. Try * or enter an ID manually.")
            continue
        print("First page (only use voices you have permission to use):")
        for i, (uid, name) in enumerate(voices, 1):
            print(f"  {i}. {name} ({uid})")
        index = ask(
            "Voice number (0 to go back)",
            "0",
            tuple(str(i) for i in range(len(voices) + 1)),
        )
        if index != "0":
            uid, name = voices[int(index) - 1]
            if (
                url == tts.FISH
                and name.strip()
                and re.fullmatch(r"[a-fA-F0-9]{32}", uid)
            ):
                field = StringIO()
                csv.writer(field).writerow([f"{name.strip()}={uid}"])
                return field.getvalue().rstrip("\r\n")
            return uid


def choose_tts(old):
    providers = {
        "1": ("Local Qwen", "", ""),
        "2": ("OpenAI", tts.OPENAI, "gpt-4o-mini-tts"),
        "3": ("ElevenLabs", tts.ELEVEN, "eleven_flash_v2_5"),
        "4": ("Mistral Voxtral", tts.MISTRAL, "voxtral-mini-tts-3-0"),
        "5": ("Fish Audio", tts.FISH, "s3-pro"),
        "6": ("Compatible speech API", None, ""),
    }
    current = "6"
    previous = old.get("tts_url", "")
    for i, (name, url, _) in providers.items():
        print(f"  {i}. {name}")
        if previous == url:
            current = i
    print("  7. Local Qwen (default) + one remote provider, selectable per avatar")
    dual = bool(previous) and old.get("tts_default") == "qwen"
    choice = ask("TTS", "7" if dual else current, (*providers, "7"))
    combined = choice == "7"
    if combined:
        choice = ask(
            "Additional remote provider (2-6)",
            current if previous else "5",
            tuple("23456"),
        )
        print(
            "If Qwen is not installed yet, use bash app/deploy/setup.sh instead of ./gnm start."
        )
    label, url, model = providers[choice]
    c = dict(
        old,
        tts_default="qwen" if combined else "auto",
        tts_url="",
        tts_model="",
        tts_voice="",
        tts_key="",
        tts_style="default",
    )
    if choice == "1":
        if previous:
            print(
                "If Qwen is not installed, run bash app/deploy/setup.sh instead of ./gnm start."
            )
        return c
    if url is None:
        url = ask(
            "TTS base URL including /v1", previous if current == "6" else ""
        ).rstrip("/")
    same = url == previous
    if url == tts.ELEVEN:
        print("Models: eleven_flash_v2_5, eleven_multilingual_v2, eleven_v3")
    elif url == tts.FISH:
        print("Models: s3-pro, s2.1-pro, s2-pro")
    model = ask("TTS model ID", old["tts_model"] if same else model)
    default_voice = (
        old["tts_voice"]
        if same
        else {tts.MISTRAL: "fr_marie_neutral", tts.OPENAI: "coral"}.get(url, "")
    )
    if url in tts.NATIVE:
        key = credential(label, old["tts_key"] if same else "", required=True)
        if not key:
            raise SystemExit("A provider key is required; configuration unchanged.")
        voice = pick_voice(url, key, default_voice)
        c["tts_style"] = ask(
            "Delivery (default/calm/expressive)",
            old.get("tts_style", "default") if same else "default",
            tts.STYLES,
        )
    else:
        voice = ask("Voice ID", default_voice)
        key = credential(
            label, old["tts_key"] if same else "", required=url == tts.OPENAI
        )
        if url == tts.OPENAI and not key:
            raise SystemExit("OpenAI requires an API key")
    c.update(tts_url=url, tts_model=model, tts_voice=voice, tts_key=key)
    return c


def confirm(c):
    print(
        "LLM:",
        c.get("llm_engine", "api"),
        c["hf_url"] or c["gguf"] or c["url"],
        c["model"],
        "Hermes" if c["hermes"] else "direct",
    )
    print(
        "Whisper:",
        c["whisper"],
        "vulkan" if c.get("whisper_preview") == "vulkan" and c["whisper"] == "large-v3"
        else c["whisper_device"],
        c["language"] or "auto",
        "| Preview:",
        c.get("whisper_preview", "shared"),
        "| Local build:",
        c["accel"],
    )
    print(
        "TTS:",
        "local Qwen (default) +"
        if c.get("tts_default") == "qwen" and c["tts_url"]
        else "",
        c["tts_url"] or "local Qwen",
        c["tts_model"],
        c["tts_voice"],
    )
    if c["tts_url"] in tts.NATIVE:
        print("Delivery:", c["tts_style"])
    if c["url"] != "local":
        print("The LLM provider receives the conversation.")
    if c["tts_url"]:
        print(
            "When selected, the remote TTS provider receives reply text and may bill requests."
        )
    if ask("Save configuration and proceed? y/n", "n", ("y", "n")) != "y":
        raise SystemExit("Cancelled; configuration unchanged.")
