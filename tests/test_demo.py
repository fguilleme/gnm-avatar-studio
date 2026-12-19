"""The portable demo must work without inference or a live Studio."""

import json
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def run_sample(tmp_path, *args):
    deploy = tmp_path / "deploy"
    deploy.mkdir(exist_ok=True)
    shutil.copyfile(ROOT / "deploy/sample.py", deploy / "sample.py")
    if not (tmp_path / "examples").is_symlink():
        (tmp_path / "examples").symlink_to(ROOT / "examples", target_is_directory=True)
    subprocess.run(
        [sys.executable, "-m", "deploy.sample", *args], cwd=tmp_path, check=True
    )


def test_first_run_has_editable_hazel(tmp_path):
    bundle = ROOT / "examples/hazel"
    assert (bundle / "avatar.glb").is_file(), "Missing prebuilt Hazel rig"
    run_sample(tmp_path)
    (avatar,) = (tmp_path / "avatars").iterdir()
    info = json.loads((avatar / "info.json").read_text())
    assert info["id"] == avatar.name and info["name"] == "Hazel"
    assert info["hair_fit"]["settings"]["style"] in {"pixie", "crop", "shortWavy"}
    assert info["makeup"]["lips"] > 0
    assert json.loads((avatar / "status.json").read_text())["progress"] == 100
    for name in (
        "avatar.glb",
        "fit.npz",
        "portrait.png",
        "hair.json",
        "skin.png",
        "iris.npy",
    ):
        assert (avatar / name).read_bytes() == (bundle / name).read_bytes()
    assert (avatar / "avatar.glb").read_bytes()[:4] == b"glTF"
    assert not list(avatar.glob("*.log"))


def test_existing_library_is_not_modified(tmp_path):
    store = tmp_path / "avatars"
    existing = store / ("a" * 32)
    existing.mkdir(parents=True)
    (existing / "info.json").write_text("{}")
    run_sample(tmp_path)
    assert list(store.iterdir()) == [existing]
    assert (existing / "info.json").read_text() == "{}"


def test_explicit_add_is_idempotent(tmp_path):
    store = tmp_path / "avatars"
    existing = store / ("a" * 32)
    existing.mkdir(parents=True)
    run_sample(tmp_path, "--add")
    (demo,) = [p for p in store.iterdir() if p != existing]
    (demo / "info.json").write_text("{}")
    run_sample(tmp_path, "--add")
    assert (demo / "info.json").read_text() == "{}" and existing.is_dir()


def test_trashed_demo_is_not_recreated(tmp_path):
    run_sample(tmp_path)
    store = tmp_path / "avatars"
    (avatar,) = store.iterdir()
    trash = store / ".trash"
    trash.mkdir()
    avatar.rename(trash / avatar.name)
    run_sample(tmp_path)
    run_sample(tmp_path, "--add")
    assert not avatar.exists()
    assert (trash / avatar.name / "info.json").is_file()
