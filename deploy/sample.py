"""Install the editable demo avatars without downloading or fitting portraits."""

import argparse
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
BUNDLES = ("hazel", "michele", "mai-li")
ASSETS = (
    "avatar.glb",
    "confidence.png",
    "coverage.png",
    "eye.1002.png",
    "eye.1004.png",
    "fit.npz",
    "hair.json",
    "hair.png",
    "info.json",
    "iris.npy",
    "look.json",
    "portrait.png",
    "profile.json",
    "seams.png",
    "segmentation.png",
    "skin.png",
    "status.json",
)


def _key(bundle):
    try:
        info = json.loads((bundle / "info.json").read_text())
        key = info["id"]
    except (OSError, KeyError, json.JSONDecodeError) as exc:
        raise ValueError(f"Invalid demo bundle: {bundle.name}") from exc
    if len(key) != 32 or not all(c in "0123456789abcdef" for c in key):
        raise ValueError("Invalid demo ID")
    return key


def install(store, *, add=False, bundles=None, include_profile=True):
    """Install missing demo bundles atomically, never replacing library data.

    ``bundles`` and ``include_profile`` are test-fixture controls; the normal
    installer always uses all three bundles with their saved profiles.
    """
    store.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not add and any(store.iterdir()):
        return None  # Respect existing, in-progress and trashed avatars.
    names = tuple(BUNDLES if bundles is None else bundles)
    installed = None
    trash = store / ".trash"
    if trash.is_symlink():
        return None
    for name in names:
        bundle = ROOT / "examples" / name
        key = _key(bundle)
        target = store / key
        if target.exists() or target.is_symlink():
            continue
        if (trash / key).exists() or (trash / key).is_symlink():
            continue
        with TemporaryDirectory(dir=store) as tmp:
            work = Path(tmp) / key
            work.mkdir()
            for asset in ASSETS:
                if asset == "profile.json" and not include_profile:
                    continue
                source = bundle / asset
                if not source.is_file():
                    raise FileNotFoundError(source)
                shutil.copy2(source, work / asset)
            work.rename(target)
        installed = installed or target
    return installed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--add", action="store_true", help="Add to an existing library")
    if install(ROOT / "avatars", add=parser.parse_args().add):
        print("Editable demo avatars installed")
    else:
        print("Library unchanged; check the library and trash for the demo avatars.")
