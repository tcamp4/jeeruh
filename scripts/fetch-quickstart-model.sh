#!/bin/sh
# This one-shot container has access to the model cache only.
set -eu
cd /weights
url=https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf
digest=6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e
check() {
  printf '%s  %s\n' "$digest" "$1" | sha256sum -c -
}
if [ -f qwen.gguf ]; then
  check qwen.gguf
  exit 0
fi
echo 'Fetching Qwen2.5 1.5B Instruct (1.12 GB) from Hugging Face'
curl -fLsS --retry 3 --proto '=https' --proto-redir '=https' "$url" -o qwen.part
check qwen.part
chmod 644 qwen.part
mv qwen.part qwen.gguf
