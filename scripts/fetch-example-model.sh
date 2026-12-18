#!/bin/sh
set -eu
# Optional connected staging step. The deployed application never downloads weights.
directory="${1:-private/model}"
mkdir -p "$directory"
target="$directory/model.gguf"
test ! -e "$target" || { echo "Pick a fresh directory to avoid replacing your model." >&2; exit 1; }
url='https://huggingface.co/bartowski/SmolLM2-360M-Instruct-GGUF/resolve/7be6f65f1db715fe5dc5a4634c0d459b4eed42ec/SmolLM2-360M-Instruct-Q4_K_M.gguf'
curl -fLsS --retry 2 --proto '=https' --proto-redir '=https' "$url" -o "$target.part"
digest=2fa3f013dcdd7b99f9b237717fa0b12d75bbb89984cc1274be1471a465bac9c2
if command -v sha256sum >/dev/null 2>&1; then
  printf '%s  %s\n' "$digest" "$target.part" | sha256sum -c -
else
  printf '%s  %s\n' "$digest" "$target.part" | shasum -a 256 -c -
fi
mv "$target.part" "$target"
printf '%s\n' "$digest" > "$directory/sha256"
