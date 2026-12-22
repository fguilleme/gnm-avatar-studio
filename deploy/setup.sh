#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
[[ -f .portable && -f app/deploy/manage.py ]] || { echo 'Run install.sh first' >&2; exit 1; }
exec 9>.setup.lock
flock -n 9 || { echo 'Installation already in progress' >&2; exit 1; }
[[ $# -le 1 ]] || exit 2
ln -sfn app/deploy/manage.py gnm
case ${1:---auto} in
  --auto) ./gnm init ;;
  --custom) ./gnm configure </dev/tty ;;
  *) echo 'Usage: bash app/deploy/setup.sh [--auto|--custom]' >&2; exit 2 ;;
esac
unset OPENROUTER_API_KEY GNM_LLM_KEY GNM_TTS_KEY GNM_TOKEN
if ./gnm status >/dev/null 2>&1; then
  echo 'Already running. Stop with ./gnm stop before reconfiguring.'
  ./gnm status
  exit 0
fi
setting() { python3 -c 'import json,sys; print(json.load(open("config.json")).get(sys.argv[1], ""))' "$1"; }
if [[ $(setting whisper_preview) == vulkan && ${GNM_SKIP_APT:-0} != 1 ]]; then
  sudo_cmd=()
  if (( EUID != 0 )); then sudo_cmd=(sudo); fi
  "${sudo_cmd[@]}" env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libvulkan-dev glslc spirv-headers
fi
source app/deploy/bootstrap.sh
if [[ $(setting hermes) == True ]]; then
  checkout hermes https://github.com/NousResearch/hermes-agent.git bfc3c81caa2837c53baa6930c3c9a458b1c0acc0
  (cd hermes && uv sync --frozen --python 3.14 --no-dev)
fi
llm=$(setting url)
build_qwen=$(./gnm needs-qwen)
accel=$(setting accel)
source app/deploy/engines.sh
bash app/scripts/setup.sh
uv pip install --python app/.venv/bin/python -r app/scripts/python.lock -r app/deploy/whisper.lock
./gnm prepare
./gnm start
if [[ -t 1 ]]; then echo 'Private Studio token (save securely):'; ./gnm token; fi
