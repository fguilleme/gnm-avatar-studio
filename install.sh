#!/bin/sh
# Keep everything in a function so a truncated download cannot start installation.
install_gnm() (
  set -eu
  umask 077
  usage='Usage: sh install.sh [--docker|--native] [--auto|--custom|--large-cuda|--large-vulkan|--turbo-cuda|--turbo-vulkan]
New Linux hosts use Docker (local daemon, Git and Bash). RunPod, containers and existing native installs stay native.'
  runtime=
  case "${1:-}" in --docker|--native) runtime=${1#--}; shift ;; esac
  [ "$#" -le 1 ] || { echo "$usage" >&2; exit 2; }
  case "${1:---auto}" in
    --auto|--large-cuda|--large-vulkan|--turbo-cuda|--turbo-vulkan) ;;
    --custom) ( : </dev/tty ) 2>/dev/null || { echo 'Custom setup requires an interactive terminal (SSH: use -t).' >&2; exit 2; } ;;
    --help|-h) echo "$usage"; exit 0 ;;
    *) echo "$usage" >&2; exit 2 ;;
  esac
  [ "$(uname -sm)" = 'Linux x86_64' ] || { echo 'Linux x86_64 required' >&2; exit 1; }
  base=$HOME
  if [ -n "${RUNPOD_POD_ID:-}" ]; then base=/workspace; fi
  dest=${GNM_HOME:-$base/gnm-avatar-studio}
  case "$dest" in /*) ;; *) echo 'GNM_HOME must be absolute' >&2; exit 1;; esac
  # Never reinterpret native virtualenvs or manager PIDs inside Docker (or vice versa).
  if [ -e "$dest" ] || [ -L "$dest" ]; then
    [ ! -L "$dest" ] && [ "$(stat -c '%u:%a' "$dest")" = "$(id -u):700" ] && [ -f "$dest/.portable" ] || { echo "Choose a new GNM_HOME; not overwriting $dest" >&2; exit 1; }
    previous=native
    if [ -f "$dest/.docker" ]; then previous=docker; fi
    [ "${runtime:-$previous}" = "$previous" ] || { echo "Existing $previous installation: choose a new GNM_HOME to change runtime." >&2; exit 2; }
    runtime=$previous
  elif [ -z "$runtime" ]; then
    runtime=docker
    if [ -n "${RUNPOD_POD_ID:-}" ] || [ -f /.dockerenv ] || [ -f /run/.containerenv ]; then runtime=native; fi
  fi
  if [ "$runtime" = docker ]; then
    command -v docker >/dev/null && docker info >/dev/null 2>&1 || { echo 'Docker Engine unavailable. Start a local Docker daemon or use --native.' >&2; exit 1; }
    command -v git >/dev/null && command -v bash >/dev/null || { echo 'Docker installation requires Git and Bash.' >&2; exit 1; }
  fi
  if [ ! -e "$dest" ]; then
    mkdir -p -m 700 "$dest"
    : > "$dest/.portable"
    if [ "$runtime" = docker ]; then : > "$dest/.docker"; fi
  fi
  cd "$dest"
  case "${1:-}" in
    --large-cuda|--large-vulkan|--turbo-cuda|--turbo-vulkan)
      if [ -f config.json ]; then
        echo "Existing installation: update the checkout, then use ./gnm stop && ./gnm whisper ${1#--} and restart Studio." >&2
        exit 2
      fi
      export GNM_WHISPER_PRESET=${1#--}
      if [ "$1" = --large-cuda ]; then
        export GNM_WHISPER_MODEL=large-v3 GNM_WHISPER_DEVICE=cuda GNM_WHISPER_PREVIEW=shared
      elif [ "$1" = --large-vulkan ]; then
        export GNM_WHISPER_MODEL=large-v3 GNM_WHISPER_DEVICE=cpu GNM_WHISPER_PREVIEW=vulkan GNM_WHISPER_LANGUAGE=fr
      elif [ "$1" = --turbo-cuda ]; then
        export GNM_WHISPER_MODEL=large-v3-turbo
        export GNM_WHISPER_DEVICE=cuda GNM_WHISPER_PREVIEW=shared
      else
        export GNM_WHISPER_MODEL=large-v3-turbo
        export GNM_WHISPER_DEVICE=cpu GNM_WHISPER_PREVIEW=vulkan GNM_WHISPER_LANGUAGE=fr
      fi
      set -- --auto
      ;;
  esac
  if [ "$runtime" = native ] && [ "${GNM_SKIP_APT:-0}" != 1 ]; then
    command -v apt-get >/dev/null || { echo 'Use Ubuntu/Debian or install prerequisites and set GNM_SKIP_APT=1' >&2; exit 1; }
    sudo_cmd=''
    if [ "$(id -u)" != 0 ]; then sudo_cmd=sudo; fi
    $sudo_cmd apt-get update
    $sudo_cmd env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends git ca-certificates curl python3 xz-utils build-essential cmake pkg-config ffmpeg libgl1 libglib2.0-0 libgomp1 libopenblas-dev libssl-dev libcurl4-openssl-dev util-linux vulkan-tools
  fi
  if [ ! -f app/deploy/setup.sh ]; then
    stage=$(mktemp -d "$dest/.clone.XXXXXXXX")
    if [ "$runtime" = docker ] && [ -n "${GNM_SOURCE:-}" ]; then
      # Explicit local snapshot, not a copy of the running checkout or its history.
      case "$GNM_SOURCE" in /*) ;; *) echo 'GNM_SOURCE must be absolute' >&2; exit 2;; esac
      mkdir "$stage/app"
      git -C "$GNM_SOURCE" ls-files -z -- backend deploy examples frontend scripts install.sh start LICENSE NOTICE > "$stage/files"
      tar -C "$GNM_SOURCE" --no-recursion --null -T "$stage/files" -cf "$stage/app.tar"
      tar -xf "$stage/app.tar" -C "$stage/app"
      # Also support testing the installer before the two Docker files are committed.
      cp -p "$GNM_SOURCE/deploy/Dockerfile" "$GNM_SOURCE/deploy/docker.sh" "$stage/app/deploy/"
      rm "$stage/files" "$stage/app.tar"
    else
      git clone --depth 1 --branch "${GNM_REF:-main}" https://github.com/fguilleme/gnm-avatar-studio.git "$stage/app"
    fi
    mv -T "$stage/app" app
    rmdir "$stage"
  fi
  if [ ! -f app/deploy/inference.py ]; then
    echo 'Update your existing app checkout first: git -C app pull --ff-only origin main' >&2
    exit 1
  fi
  if [ "${GNM_WHISPER_PREVIEW:-}" = vulkan ] && [ ! -f app/deploy/whisper-vulkan.sh ]; then
    echo 'Update your existing app checkout first: git -C app pull --ff-only origin main' >&2
    exit 1
  fi
  if [ "$runtime" = docker ]; then
    [ -f app/deploy/docker.sh ] && [ -f app/deploy/Dockerfile ] || { echo 'This checkout lacks Docker support. Update app/ first.' >&2; exit 1; }
    ln -sfn app/deploy/docker.sh gnm
    exec bash ./gnm install "${1:---auto}" </dev/null
  fi
  exec bash app/deploy/setup.sh "$@" </dev/null
)
install_gnm "$@"
