#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

for tool in curl sha256sum; do
  command -v "$tool" >/dev/null || {
    printf 'Missing required command: %s\n' "$tool" >&2
    exit 1
  }
done

[[ "$(uname -m)" == "x86_64" ]] || {
  printf 'The pinned reaction model requires x86_64.\n' >&2
  exit 1
}
grep -qw avx2 /proc/cpuinfo || {
  printf 'The pinned reaction model requires AVX2.\n' >&2
  exit 1
}

PYTHON="${PYTHON:-$ROOT/.venv/bin/python}"
[[ -x "$PYTHON" ]] || {
  printf 'Missing project Python: %s\n' "$PYTHON" >&2
  exit 1
}

MODEL_DIR="${GNM_REACTION_DIR:-$ROOT/models/reactions}"
REVISION="a2817895426db05d2c8baa424e48042c723c8ba2"
BASE="https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2/resolve/$REVISION"
mkdir -p "$MODEL_DIR"

fetch() {
  local hash="$1"
  local path="$2"
  local url="$3"
  if [[ -f "$path" ]] && printf '%s  %s\n' "$hash" "$path" | sha256sum -c - >/dev/null 2>&1; then
    printf 'Verified %s\n' "$path"
    return
  fi
  rm -f "$path.part"
  printf 'Downloading %s\n' "$path"
  curl --fail --location --silent --show-error --retry 3 --retry-delay 1 \
    "$url" -o "$path.part"
  printf '%s  %s\n' "$hash" "$path.part" | sha256sum -c -
  mv "$path.part" "$path"
}

fetch \
  98a01d88b7de996cdea58c32ca71208c09968d143798814b2ea09d3439dc334f \
  "$MODEL_DIR/model_quint8_avx2.onnx" \
  "$BASE/onnx/model_quint8_avx2.onnx"
fetch \
  2c3387be76557bd40970cec13153b3bbf80407865484b209e655e5e4729076b8 \
  "$MODEL_DIR/tokenizer.json" \
  "$BASE/tokenizer.json"

"$PYTHON" -c 'from backend.reaction_encoder import Encoder; assert Encoder().encode(["Bonjour"]).shape == (1,384)'

printf 'Reaction model assets and tokenizers 0.23.3 are ready.\n'
