#!/usr/bin/env bash
# Installed as HOME/gnm. Only the private portable tree is mounted in Docker.
set -euo pipefail
umask 077
cd -P "$(dirname "$0")"
[[ -f .portable && -f .docker && -f app/deploy/manage.py ]] || { echo 'Run install.sh --docker first.' >&2; exit 1; }
if [[ ${GNM_IN_DOCKER:-} == 1 ]]; then
  exec python3 /gnm/app/deploy/manage.py "$@"
fi

# A deterministic, per-directory name also serializes one-shot maintenance and serving.
key=$(printf '%s' "$PWD" | sha256sum)
name=gnm-${key:0:16}
image=gnm-studio:${key:0:16}
cmd=${1:-help}
running=$(docker ps -q --filter "label=gnm.studio=$name")
case $cmd in
  stop)
    [[ -n $running ]] || exit 0
    docker stop -t 30 "$running" >/dev/null
    # --rm can still own the name briefly after stop returns.
    for ((i=0; i<100; i++)); do
      docker container inspect -f '{{.Id}}' "$running" >/dev/null 2>&1 || exit 0
      sleep 0.1
    done
    echo 'Docker has not released the Studio container.' >&2; exit 1 ;;
  status) [[ -n $running ]] || { echo 'Stopped' >&2; exit 1; }; exec docker exec "$running" ./gnm status ;;
  token) exec cat token ;;
  install)
    [[ $# -le 2 && ( ${2:---auto} == --auto || ${2:-} == --custom ) ]] || { echo 'Usage: ./gnm install [--auto|--custom]' >&2; exit 2; } ;;
  start|configure|prepare|whisper) ;;
  *) echo 'Usage: ./gnm install [--custom] | start | status | stop | token | configure [tts] | prepare | whisper <preset>' >&2; exit 2 ;;
esac
if [[ -n $running ]]; then
  if [[ $cmd == start || ( $cmd == install && ${2:-} != --custom ) ]]; then
    exec docker exec "$running" ./gnm status
  fi
  echo 'Stop Studio with ./gnm stop first.' >&2; exit 1
fi

# Keep loopback-only Studio, LLM and speech endpoints reachable without publishing ports.
flags=(--rm --init --name "$name" --network host --shm-size=1g --cap-drop ALL
       --security-opt no-new-privileges --user "$(id -u):$(id -g)" --mount "type=bind,src=$PWD,dst=/gnm")
gpu=$(<.docker)
if [[ -z $gpu ]]; then
  gpu=${GNM_DOCKER_GPU:-auto}
  if [[ $gpu == auto ]]; then
    if [[ ${GNM_ACCEL:-} == cuda || ${GNM_WHISPER_DEVICE:-} == cuda || -c /dev/nvidiactl ]]; then gpu=cuda
    elif [[ -c /dev/kfd ]] && command -v rocminfo >/dev/null; then gpu=rocm
    elif compgen -G '/dev/dri/renderD*' >/dev/null; then gpu=vulkan
    else gpu=cpu; fi
  fi
fi
base=ubuntu:24.04
case $gpu in
  cpu) ;;
  cuda) base=nvidia/cuda:12.8.1-devel-ubuntu24.04; flags+=(--gpus all) ;;
  vulkan|rocm)
    devices=(/dev/dri/renderD*)
    if [[ $gpu == rocm ]]; then
      base=rocm/dev-ubuntu-24.04:7.1.1
      devices+=(/dev/kfd)
    fi
    for device in "${devices[@]}"; do
      [[ -c $device ]] || { echo "Missing GPU device: $device" >&2; exit 1; }
      flags+=(--device "$device" --group-add "$(stat -c %g "$device")")
    done ;;
  *) echo 'GNM_DOCKER_GPU: auto, cpu, vulkan, rocm or cuda' >&2; exit 2 ;;
esac

if [[ $cmd == install ]]; then
  echo "Building Studio Docker environment ($gpu)"
  docker build --load --build-arg "BASE=$base" -t "$image" - < app/deploy/Dockerfile
  # Only the temporary setup container gets first-run overrides. Never pass key values as arguments.
  init=()
  for var in OPENROUTER_API_KEY GNM_{ACCEL,DEMO,GGUF,HERMES,JOBS,PERSONA,PORT,PROXY,REACTIONS,STRATA_VRAM_RESERVE_MIB} \
      GNM_LLM_{URL,KEY,MODEL} GNM_TTS_{DEFAULT,URL,KEY,MODEL,VOICE,STYLE,PARALLEL} \
      GNM_WHISPER_{PRESET,DEVICE,MODEL,LANGUAGE,PREVIEW}; do
    if [[ -v $var ]]; then init+=(-e "$var"); fi
  done
  if [[ ${2:-} == --custom ]]; then
    docker run "${flags[@]}" "${init[@]}" -it "$image" bash app/deploy/setup.sh --custom </dev/tty
  else
    docker run "${flags[@]}" "${init[@]}" "$image" bash app/deploy/setup.sh --auto
  fi
  printf '%s\n' "$gpu" > .docker
elif [[ $cmd == configure ]]; then
  exec docker run "${flags[@]}" -it "$image" ./gnm "$@" </dev/tty
elif [[ $cmd != start ]]; then
  exec docker run "${flags[@]}" "$image" ./gnm "$@"
fi

# Keep the existing supervisor in the foreground. Docker's init forwards TERM to it.
id=$(docker run "${flags[@]}" --label "gnm.studio=$name" -d "$image" \
  bash -c 'umask 077; exec ./gnm run >>services.log 2>&1')
for ((i=0; i<1350; i++)); do
  if [[ -s ready ]] && docker exec "$id" ./gnm status; then exit 0; fi
  docker inspect --format '{{.State.Running}}' "$id" 2>/dev/null | grep -qx true || break
  sleep 1
done
docker stop -t 30 "$id" >/dev/null 2>&1 || true
echo "Studio failed to start. See $PWD/services.log" >&2
exit 1
