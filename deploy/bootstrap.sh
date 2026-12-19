#!/usr/bin/env bash
set -euo pipefail
export PATH="$PWD/bin:$PATH"
mkdir -p bin
fetch() {
  local url=$1 file=$2 sha=$3
  if ! printf '%s  %s\n' "$sha" "$file" | sha256sum -c --status 2>/dev/null; then
    curl -fsSL --retry 4 --connect-timeout 20 "$url" -o "$file.part"
    printf '%s  %s\n' "$sha" "$file.part" | sha256sum -c -
    mv "$file.part" "$file"
  fi
}
if [[ ! -x bin/uv ]]; then
  fetch https://files.pythonhosted.org/packages/12/4d/163fe746b97bd1129627e8b1f943e17583ddc143eaab532d56a799a9ba5a/uv-0.11.14-py3-none-manylinux_2_17_x86_64.manylinux2014_x86_64.whl uv.whl 379e64b236cf55f762a8308d7efe4365d5296ba29f3a4868761bc45b4e915a71
  python3 -c 'from zipfile import ZipFile;from pathlib import Path; z=ZipFile("uv.whl");Path("bin/uv").write_bytes(z.read(next(n for n in z.namelist() if n.endswith("/uv"))))'
  chmod 700 bin/uv
fi
if [[ ! -x node/bin/npm ]]; then
  fetch https://nodejs.org/dist/v22.20.0/node-v22.20.0-linux-x64.tar.xz node.tar.xz 00bbd05e306ea68b6e13e17360d0e2f680b493ef95f2fea1c4296ff7437530bc
  mkdir -p node
  # Container root may not be allowed to restore the archive’s UID/GID.
  tar --no-same-owner -xJf node.tar.xz --strip-components=1 -C node
fi
export PATH="$PWD/node/bin:$PATH" UV_PYTHON_INSTALL_DIR="$PWD/python" UV_CACHE_DIR="$PWD/cache/uv" HF_HOME="$PWD/cache/hf" HF_HUB_DISABLE_XET=1
checkout() {
  local path=$1 remote=$2 commit=$3
  if [[ ! -d $path/.git ]]; then git init "$path"; fi
  if ! git -C "$path" rev-parse --verify HEAD >/dev/null 2>&1; then
    git -C "$path" fetch --depth 1 "$remote" "$commit"
    git -C "$path" checkout --detach FETCH_HEAD
  fi
  [[ $(git -C "$path" rev-parse HEAD) == "$commit" ]] || { echo "Unexpected version: $path" >&2; exit 1; }
}
