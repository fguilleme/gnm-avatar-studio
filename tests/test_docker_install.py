"""Portable installer dispatch without a daemon, network access or host packages."""

from pathlib import Path
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]


def install(tmp_path, *args, **env):
    return subprocess.run(
        ["sh", "-s", "--", *args],
        input=(ROOT / "install.sh").read_text(),
        env=dict(PATH=f"{tmp_path}:/usr/bin:/bin", HOME=str(tmp_path), **env),
        start_new_session=True,
        capture_output=True,
        text=True,
        timeout=10,
    )


def test_docker_cli(tmp_path):
    result = install(tmp_path, "--help")
    assert result.returncode == 0
    assert "--docker" in result.stdout and "--native" in result.stdout
    assert not list(tmp_path.iterdir())
    for args in [
        ("--docker", "--native"),
        ("--docker", "--bad"),
        ("--docker", "--custom"),
    ]:
        assert install(tmp_path, *args).returncode == 2
        assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("mode", ["--docker", "--native"])
def test_no_implicit_migration(tmp_path, mode):
    home = tmp_path / "gnm-avatar-studio"
    home.mkdir(mode=0o700)
    (home / ".portable").touch()
    if mode == "--native":
        (home / ".docker").touch()
    before = set(home.iterdir())
    result = install(tmp_path, mode, GNM_SKIP_APT="1")
    assert result.returncode == 2 and "GNM_HOME" in result.stderr
    assert set(home.iterdir()) == before


def test_docker_unavailable_never_installs_host_packages(tmp_path):
    docker = tmp_path / "docker"
    docker.write_text("#!/bin/sh\nexit 1\n")
    docker.chmod(0o700)
    result = install(tmp_path, "--docker")
    assert result.returncode == 1 and "Docker" in result.stderr
    assert not (tmp_path / "gnm-avatar-studio").exists()


def test_docker_setup_isolated_from_native_start(tmp_path):
    home = tmp_path / "gnm-avatar-studio"
    home.mkdir(mode=0o700)
    for marker in (".portable", ".docker"):
        (home / marker).touch()
    shutil.copytree(ROOT / "deploy", home / "app/deploy")
    docker = tmp_path / "docker"
    docker.write_text(
        '#!/bin/sh\nprintf "%s\\n" "$*" >> "$HOME/calls"\n'
        'case "$1" in\n'
        '  build) cat > "$HOME/recipe" ;;\n'
        "  run) exit 42 ;;\n"
        "esac\n"
    )
    docker.chmod(0o700)
    result = install(tmp_path, "--auto", GNM_DOCKER_GPU="cpu", GNM_LLM_KEY="not-a-key")
    assert result.returncode == 42, result.stderr
    assert (home / "gnm").resolve() == home / "app/deploy/docker.sh"
    assert (tmp_path / "recipe").read_bytes() == (
        ROOT / "deploy/Dockerfile"
    ).read_bytes()
    calls = (tmp_path / "calls").read_text()
    assert "not-a-key" not in calls and "--privileged" not in calls
    assert "app/deploy/setup.sh --auto" in calls and "--rm" in calls
    assert "--gpus" not in calls and "--device" not in calls
    assert not (home / "config.json").exists()


def test_local_source_without_private_data(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    shutil.copytree(ROOT / "deploy", source / "deploy")
    (source / "install.sh").write_text("# local source")
    subprocess.run(["git", "init", "-q"], cwd=source, check=True)
    subprocess.run(["git", "add", "install.sh", "deploy"], cwd=source, check=True)
    (source / "deploy/private").touch()
    (source / "avatars").mkdir()
    (source / "avatars/private").touch()
    docker = tmp_path / "docker"
    docker.write_text('#!/bin/sh\ncase "$1" in build) exit 42 ;; esac\n')
    docker.chmod(0o700)
    git = tmp_path / "git"
    git.write_text('#!/bin/sh\n[ "$1" != clone ] || exit 99\nexec /usr/bin/git "$@"\n')
    git.chmod(0o700)
    result = install(tmp_path, "--docker", GNM_SOURCE=str(source), GNM_DOCKER_GPU="cpu")
    assert result.returncode == 42, result.stderr
    home = tmp_path / "gnm-avatar-studio"
    assert (home / ".docker").is_file() and (home / "gnm").is_file()
    assert (home / "app/deploy/Dockerfile").is_file()
    for path in (".git", "avatars", "deploy/private"):
        assert not (home / "app" / path).exists()


def test_docker_reinstall_uses_wrapper(tmp_path):
    (tmp_path / ".portable").touch()
    (tmp_path / ".docker").touch()
    shutil.copytree(ROOT / "deploy", tmp_path / "app/deploy")
    launcher = tmp_path / "gnm"
    launcher.write_text('#!/bin/sh\necho "$*"\n')
    launcher.chmod(0o700)
    result = subprocess.run(
        ["bash", "app/deploy/setup.sh", "--custom"],
        cwd=tmp_path,
        env={"GNM_SKIP_APT": "1", "PATH": "/usr/bin:/bin"},
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0 and result.stdout.strip() == "install --custom"


@pytest.mark.parametrize("pod", [False, True])
def test_native_resume_and_fresh_runpod_do_not_require_docker(tmp_path, pod):
    home = tmp_path / "private"
    if not pod:
        home.mkdir(mode=0o700)
        (home / ".portable").touch()
        deploy = home / "app/deploy"
    else:
        deploy = tmp_path / "checkout/deploy"
        git = tmp_path / "git"
        git.write_text('#!/bin/bash\ncp -r "$HOME/checkout" "${!#}"\n')
        git.chmod(0o700)
    deploy.mkdir(parents=True)
    (deploy / "inference.py").touch()
    (deploy / "whisper-vulkan.sh").touch()
    (deploy / "setup.sh").write_text('echo "native $GNM_WHISPER_PRESET $1"\n')
    docker = tmp_path / "docker"
    docker.write_text("#!/bin/sh\nexit 1\n")
    docker.chmod(0o700)
    result = install(
        tmp_path,
        "--large-vulkan",
        GNM_HOME=str(home),
        GNM_SKIP_APT="1",
        RUNPOD_POD_ID="test" if pod else "",
    )
    assert (
        result.returncode == 0 and result.stdout.strip() == "native large-vulkan --auto"
    )
    assert not (home / ".docker").exists()
