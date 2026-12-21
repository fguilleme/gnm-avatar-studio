"""Install the pinned files from a local HF snapshot, optionally downloading missing files."""

import argparse
import os
from pathlib import Path
import shutil
import sys
import tempfile
import urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.horizon_model import Model, PINS, directory, snapshot, verified


def prepare(download=False):
    for name, spec in PINS.items():
        for path, digest in spec["files"].items():
            dst = directory() / name / path
            if verified(dst, digest):
                continue
            src = snapshot(spec) / path
            if src.is_file():
                source = src.open("rb")
            elif download and os.getenv("HF_HUB_OFFLINE", "").lower() not in (
                "1",
                "true",
                "yes",
                "on",
            ):
                url = f"https://huggingface.co/{spec['repo']}/resolve/{spec['revision']}/{path}"
                source = urllib.request.urlopen(url, timeout=120)
            else:
                raise SystemExit(
                    f"Missing {name}/{path}; prepare with --download while online"
                )
            with source:
                dst.parent.mkdir(parents=True, exist_ok=True)
                with tempfile.TemporaryDirectory(dir=dst.parent) as tmp:
                    staged = Path(tmp) / dst.name
                    with staged.open("wb") as out:
                        shutil.copyfileobj(source, out)
                    if not verified(staged, digest):
                        raise SystemExit(f"Bad SHA256 for {name}/{path}")
                    staged.replace(dst)
        model = Model(name)
        print(
            name,
            spec["revision"],
            len(model.labels),
            "labels, verified and warmed:",
            directory() / name,
        )
        del model


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    prepare(parser.parse_args().download)
