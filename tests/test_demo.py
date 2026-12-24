"""The portable demo installs three editable avatars without inference or a live Studio."""

import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
DEMO_NAMES = ("Hazel mi-long", "Michèle", "Mai Li")
ALLOWED_ASSETS = {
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
}
PROFILE_KEYS = {
    "revision",
    "persona",
    "engine",
    "voices",
    "choice",
    "web",
    "subtitles",
    "fast",
    "expressive",
    "head",
    "angle",
    "reactions",
}


def run_sample(tmp_path, *args):
    deploy = tmp_path / "deploy"
    deploy.mkdir(exist_ok=True)
    shutil.copyfile(ROOT / "deploy/sample.py", deploy / "sample.py")
    if not (tmp_path / "examples").is_symlink():
        (tmp_path / "examples").symlink_to(ROOT / "examples", target_is_directory=True)
    subprocess.run(
        [sys.executable, "-m", "deploy.sample", *args], cwd=tmp_path, check=True
    )


def installed(store):
    return sorted(
        (p for p in store.iterdir() if p.is_dir() and re.fullmatch(r"[a-f0-9]{32}", p.name)),
        key=lambda p: p.name,
    )


def assert_editable_bundle(folder):
    assert set(p.name for p in folder.iterdir()) == ALLOWED_ASSETS
    assert folder.name == json.loads((folder / "info.json").read_text())["id"]
    assert (folder / "avatar.glb").read_bytes()[:4] == b"glTF"
    status = json.loads((folder / "status.json").read_text())
    assert status == {"progress": 100, "stage": "Ready"}
    look = json.loads((folder / "look.json").read_text())
    assert look["revision"] >= 0
    assert look["hair"]["style"] in {
        "bob",
        "bald",
        "lob",
        "shortWavy",
        "pixie",
        "wavy",
        "bun",
        "shortCurly",
        "pony",
        "tied",
        "medium",
        "buzz",
        "long",
        "softBob",
        "longCurly",
        "mediumCurly",
        "longWavy",
        "crop",
    }
    assert look["makeup"]["shade"] in {"rose", "peach", "berry"}
    profile = json.loads((folder / "profile.json").read_text())
    assert set(profile) == PROFILE_KEYS
    assert profile["persona"]
    assert "conversation" not in profile and "thread" not in profile


def test_first_run_installs_three_editable_profiles(tmp_path):
    run_sample(tmp_path)
    store = tmp_path / "avatars"
    avatars = installed(store)
    assert [json.loads((p / "info.json").read_text())["name"] for p in avatars] == list(
        DEMO_NAMES
    )
    for folder, slug in zip(avatars, ("hazel", "michele", "mai-li"), strict=True):
        assert_editable_bundle(folder)
        # Compare with the immutable bundle, not a user's mutable library.
        source = ROOT / "examples" / slug
        for asset in ALLOWED_ASSETS:
            assert (folder / asset).read_bytes() == (source / asset).read_bytes()
        if slug == "hazel":
            hair = json.loads((source / "info.json").read_text())["hair_fit"]
            saved = json.loads((folder / "look.json").read_text())["hair"]
            assert saved["style"] == hair["style"]
            assert saved["color"] == hair["color"]
            for key, value in hair["settings"].items():
                assert saved[key] == float(value)


def test_existing_library_is_not_modified(tmp_path):
    store = tmp_path / "avatars"
    existing = store / ("a" * 32)
    existing.mkdir(parents=True)
    (existing / "info.json").write_text("{}")
    run_sample(tmp_path)
    assert list(store.iterdir()) == [existing]
    assert (existing / "info.json").read_text() == "{}"


def test_explicit_add_is_idempotent_and_never_overwrites(tmp_path):
    store = tmp_path / "avatars"
    existing = store / ("a" * 32)
    existing.mkdir(parents=True)
    run_sample(tmp_path, "--add")
    avatars = installed(store)
    assert len(avatars) == 4
    demo = next(
        p
        for p in avatars
        if (p / "info.json").is_file()
        and json.loads((p / "info.json").read_text())["name"] == "Mai Li"
    )
    (demo / "info.json").write_text("{}")
    run_sample(tmp_path, "--add")
    assert (demo / "info.json").read_text() == "{}"
    assert existing.is_dir() and len(installed(store)) == 4


def test_add_keeps_original_hazel_separate(tmp_path):
    # The old, short-haired Hazel may already have a personalized profile.
    original = tmp_path / "avatars" / "c0ffee00000040008000000000000001"
    original.mkdir(parents=True)
    (original / "info.json").write_text('{"name":"Hazel"}')
    run_sample(tmp_path, "--add")
    assert len(installed(original.parent)) == 4
    assert list(original.iterdir()) == [original / "info.json"]
    assert json.loads((original / "info.json").read_text())["name"] == "Hazel"


def test_trashed_demo_is_not_recreated(tmp_path):
    run_sample(tmp_path)
    store = tmp_path / "avatars"
    hazel = next(
        p for p in installed(store) if json.loads((p / "info.json").read_text())["name"] == "Hazel mi-long"
    )
    trash = store / ".trash"
    trash.mkdir()
    hazel.rename(trash / hazel.name)
    run_sample(tmp_path)
    run_sample(tmp_path, "--add")
    assert not hazel.exists()
    assert (trash / hazel.name / "info.json").is_file()
    assert len(installed(store)) == 2
