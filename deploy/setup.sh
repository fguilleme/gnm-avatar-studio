#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
[[ -f .portable && -f app/deploy/manage.py ]] || { echo 'Run install.sh first' >&2; exit 1; }
if [[ -f .docker && ${GNM_IN_DOCKER:-} != 1 ]]; then
  exec ./gnm install "$@"
fi
exec 9>.setup.lock
flock -n 9 || { echo 'Installation already in progress' >&2; exit 1; }
[[ $# -le 1 ]] || exit 2
fresh=0
[[ -f config.json ]] || fresh=1
if (( fresh )) && [[ ${GNM_SKIP_APT:-0} != 1 ]] && ! command -v vulkaninfo >/dev/null; then
  sudo_cmd=()
  if (( EUID != 0 )); then sudo_cmd=(sudo); fi
  "${sudo_cmd[@]}" env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends vulkan-tools
fi
if [[ ! -f .docker ]]; then ln -sfn app/deploy/manage.py gnm; fi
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
  "${sudo_cmd[@]}" env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libvulkan-dev glslc spirv-headers vulkan-tools
fi
PYTHONPATH=app python3 - <<'PY'
from deploy import manage
manage.require_whisper_hardware(manage.config())
PY
if (( fresh )) && [[ ${1:---auto} == --auto ]]; then
  PYTHONPATH=app python3 - <<'PY'
from deploy import manage
c = manage.config()
if c["url"] == "local":
    if c["llm_engine"] == "strata":
        mode = "Hermes" if c["hermes"] else "direct"
        print(f"PolyStrata · {c['model']} · {mode} · VRAM reserve: {c['strata_vram_reserve_mib']} MiB", flush=True)
    else:
        print("Local GGUF via llama.cpp. Use --custom to select another engine.", flush=True)
notice = manage.whisper_auto_notice(c)
if notice:
    print(notice, flush=True)
PY
fi
source app/deploy/bootstrap.sh
if [[ $(setting hermes) == True ]]; then
  checkout hermes https://github.com/NousResearch/hermes-agent.git bfc3c81caa2837c53baa6930c3c9a458b1c0acc0
  (cd hermes && uv sync --frozen --python 3.14 --no-dev)
fi
llm=$(setting url)
llm_engine=$(setting llm_engine)
llm_engine=${llm_engine:-llama} # pre-engine local GGUF installations
setup_gpu_llm() {
  if [[ $llm_engine == strata ]]; then
    checkout strata https://github.com/simplexai-labs/PolyStrata.git d729601e0ee36f772df3b39a35c6ef296f0e8745
  fi
  python3 app/deploy/inference.py
}
build_qwen=$(./gnm needs-qwen)
accel=$(setting accel)
source app/deploy/engines.sh
bash app/scripts/setup.sh
uv pip install --python app/.venv/bin/python -r app/scripts/python.lock -r app/deploy/whisper.lock
./gnm prepare
if [[ -f .docker ]]; then exit 0; fi
./gnm start
if [[ -t 1 ]]; then echo 'Private Studio token (save securely):'; ./gnm token; fi
