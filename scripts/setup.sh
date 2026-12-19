#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
for tool in git uv npm node curl sha256sum; do command -v "$tool" >/dev/null || { printf 'Missing %s\n' "$tool" >&2; exit 1; }; done
mkdir -p vendor models avatars evidence
rev=1acea7d27b074e1e9d70e1f411b67ef383344b11
if [[ ! -d vendor/GNM/.git ]]; then
  git init vendor/GNM
  git -C vendor/GNM remote add origin https://github.com/google/GNM.git
fi
if ! git -C vendor/GNM rev-parse --verify HEAD >/dev/null 2>&1; then
  git -C vendor/GNM fetch --depth 1 origin "$rev"
  git -C vendor/GNM checkout --detach FETCH_HEAD
fi
[[ $(git -C vendor/GNM rev-parse HEAD) == "$rev" ]] || { printf 'Wrong GNM revision. Preserve or move vendor/GNM before retrying.\n' >&2; exit 1; }
[[ -x .venv/bin/python ]] || uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r scripts/python.lock -e './vendor/GNM[predict-all]'
export GNM_CACHE_DIR="$PWD/models" JAX_PLATFORMS=cpu OPENBLAS_NUM_THREADS=2
if [[ ! -f models/selfie.tflite ]]; then
  curl -fLSs --retry 3 https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite -o models/selfie.tflite.part
  mv models/selfie.tflite.part models/selfie.tflite
fi
if ! sha256sum -c --status scripts/models.sha256 2>/dev/null; then
  .venv/bin/python -c 'from backend.fit import shapes,regressors;shapes();regressors()'
fi
sha256sum -c scripts/models.sha256
bash scripts/speech-model.sh
(cd frontend && npm ci --no-fund --no-audit && npm run build)
printf 'Studio files ready.\n'
