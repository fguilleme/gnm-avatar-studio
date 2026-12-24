#!/usr/bin/env bash
set -euo pipefail
[[ $llm == local || $build_qwen == yes ]] || return 0
if [[ $llm == local && $llm_engine != llama ]]; then
  setup_gpu_llm
  [[ $build_qwen == yes ]] || return 0
fi
args=(-DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=OFF)
if [[ $accel == cuda ]] || { [[ $accel == auto ]] && command -v nvcc && nvidia-smi -L; }; then
  arch=$(nvidia-smi --query-gpu=compute_cap --format=csv,noheader | tr -d . | sort -u | paste -sd ';')
  args=(-DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=ON "-DCMAKE_CUDA_ARCHITECTURES=$arch")
  nvcc --version
else
  echo 'CPU build (CUDA needs nvcc and nvidia-smi)'
fi
jobs=${GNM_JOBS:-4}
if [[ $llm == local && $llm_engine == llama ]]; then
  checkout llama https://github.com/ggml-org/llama.cpp.git a7a98e0fffed794396b3fbad4dcdbbc184963645
  cmake -S llama -B llama/build "${args[@]}" -DLLAMA_CURL=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_SERVER=ON
  cmake --build llama/build --target llama-server -j "$jobs"
  if [[ -n $(setting hf_url) ]]; then
    mkdir -p gguf
    sha=$(setting hf_sha256)
    fetch "$(setting hf_url)" "gguf/$sha.gguf" "$sha"
  elif [[ -z $(setting gguf) ]]; then
    fetch https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_K_M.gguf local.gguf 3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597
  fi
fi
[[ $build_qwen == yes ]] || return 0
checkout qwen https://github.com/ServeurpersoCom/qwentts.cpp.git fbff3317a466ba3149003cb6e33fdf30eaf1fb4c
git -C qwen submodule update --init --recursive --depth 1
cmake -S qwen -B qwen/build "${args[@]}"
cmake --build qwen/build --target tts-server qwen-tts -j "$jobs"
mkdir -p qwen/models
base=https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF/resolve/b7ee2e8c7459c3bea99da23e3d178125a7d1713c
for pair in qwen-talker-0.6b-customvoice-Q8_0.gguf:4eb38675c736ed6ac72012846ac8d6ef80e5af8bc05726870f0b3a6569588519 qwen-tokenizer-12hz-Q8_0.gguf:1883beeed99348fc35e23dd225e9082f93f6f8c109330a33d935baa8acdbfd94; do
  fetch "$base/${pair%:*}" "qwen/models/${pair%:*}" "${pair#*:}"
done
