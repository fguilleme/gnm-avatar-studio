#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
base=https://huggingface.co/onnx-community/wav2vec2-lv-60-espeak-cv-ft-ONNX/resolve/c69750f5043e5e1f8a71ab95dd3b98338c280c92
mkdir -p models/speech/onnx
while read -r hash path; do
 if [[ ! -f $path ]]; then
  curl -fsSL --retry 3 "$base/${path#models/speech/}" -o "$path.part"
  printf '%s  %s\n' "$hash" "$path.part" | sha256sum -c -
  mv "$path.part" "$path"
 fi
 printf '%s  %s\n' "$hash" "$path" | sha256sum -c -
done <<'HASHES'
74174710e34035bbb7f611601d016c32fc575de7a6f53b1078107dc10a84e7ae models/speech/onnx/model_int8.onnx
d732ab2456c0c017930001dc9af0b41b3b93d25b2eb9740bf9d925508d7d87d0 models/speech/vocab.json
HASHES
