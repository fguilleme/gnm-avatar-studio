#!/bin/sh
# Keep everything in a function so a truncated download cannot start installation.
install_gnm() (
  set -eu
  umask 077
  [ "$(uname -sm)" = 'Linux x86_64' ] || { echo 'Linux x86_64 required' >&2; exit 1; }
  base=$HOME
  if [ -n "${RUNPOD_POD_ID:-}" ]; then base=/workspace; fi
  dest=${GNM_HOME:-$base/gnm-avatar-studio}
  case "$dest" in /*) ;; *) echo 'GNM_HOME must be absolute' >&2; exit 1;; esac
  # Only resume our own private checkout. Never execute another user's files as root.
  if [ -e "$dest" ] || [ -L "$dest" ]; then
    [ ! -L "$dest" ] && [ "$(stat -c '%u:%a' "$dest")" = "$(id -u):700" ] && [ -f "$dest/.portable" ] || { echo "Choose a new GNM_HOME; not overwriting $dest" >&2; exit 1; }
  else
    mkdir -p -m 700 "$dest"
    : > "$dest/.portable"
  fi
  cd "$dest"
  if [ "${GNM_SKIP_APT:-0}" != 1 ]; then
    command -v apt-get >/dev/null || { echo 'Use Ubuntu/Debian or install prerequisites and set GNM_SKIP_APT=1' >&2; exit 1; }
    sudo_cmd=''
    if [ "$(id -u)" != 0 ]; then sudo_cmd=sudo; fi
    $sudo_cmd apt-get update
    $sudo_cmd env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends git ca-certificates curl python3 xz-utils build-essential cmake pkg-config ffmpeg libgl1 libglib2.0-0 libgomp1 libopenblas-dev libssl-dev libcurl4-openssl-dev util-linux
  fi
  if [ ! -f app/deploy/setup.sh ]; then
    stage=$(mktemp -d "$dest/.clone.XXXXXXXX")
    git clone --depth 1 --branch "${GNM_REF:-main}" https://github.com/fguilleme/gnm-avatar-studio.git "$stage/app"
    mv -T "$stage/app" app
    rmdir "$stage"
  fi
  exec bash app/deploy/setup.sh </dev/null
)
install_gnm
