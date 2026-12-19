"""Install the editable Hazel demo without downloading or fitting a portrait."""

import argparse
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
BUNDLE = ROOT / "examples" / "hazel"


def install(store, *, add=False):
    store.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not add and any(store.iterdir()):
        return None  # Respect existing, in-progress and trashed avatars.
    key = json.loads((BUNDLE / "info.json").read_text())["id"]
    if len(key) != 32 or not all(c in "0123456789abcdef" for c in key):
        raise ValueError("Invalid demo ID")
    target = store / key
    trash = store / ".trash"
    if target.exists() or target.is_symlink():
        return None
    if trash.is_symlink() or (trash / key).exists() or (trash / key).is_symlink():
        return None
    with TemporaryDirectory(dir=store) as tmp:
        work = Path(tmp) / key
        shutil.copytree(BUNDLE, work)
        work.rename(target)
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--add", action="store_true", help="Add to an existing library")
    if install(ROOT / "avatars", add=parser.parse_args().add):
        print("Hazel installed")
    else:
        print("Library unchanged; check the library and trash for Hazel.")
