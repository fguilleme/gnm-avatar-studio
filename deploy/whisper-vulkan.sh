#!/usr/bin/env bash
# Called from the portable home, including by ./gnm whisper large-vulkan.
set -euo pipefail
[[ -f .portable && -f app/deploy/vulkan/gpu.cpp ]] || exit 1
command -v glslc >/dev/null || { echo 'Install glslc, libvulkan-dev and spirv-headers first.' >&2; exit 1; }
source app/deploy/bootstrap.sh
checkout whisper.cpp https://github.com/ggml-org/whisper.cpp.git 96ec4d9823e9d0211944172da35f9f29134af990
profile=${1:-turbo}
if [[ $profile == large-v3 ]]; then
  target=whisper-vulkan/large-v3
  model=ggml-large-v3.bin
  sha=64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2
else
  case $profile in
    turbo|large-v3-turbo|large-v3-turbo-q8_0) ;;
    *) echo "Unknown Vulkan Whisper profile: $profile" >&2; exit 2 ;;
  esac
  target=whisper-vulkan
  model=ggml-large-v3-turbo-q8_0.bin
  sha=317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1
fi
mkdir -p "$target"
fetch "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/$model" \
  "$target/model.bin" "$sha"
cmake -S app/deploy/vulkan -B build-whisper-vulkan -DCMAKE_BUILD_TYPE=Release
cmake --build build-whisper-vulkan --target vk --parallel "${GNM_JOBS:-4}"
install -m 755 build-whisper-vulkan/vk.so "$target/vk.so.new"
mv -f "$target/vk.so.new" "$target/vk.so"
