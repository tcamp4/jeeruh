#!/bin/sh
set -eu
# Export only runtime images and a vetted model. Do not include host credentials.
dir="${1:?Specify a new directory outside the source checkout}"
umask 077
mkdir "$dir"
test -s private/model/model.gguf
docker image save -o "$dir/images.tar" backlogbear:0.5.1 backlogbear-backup:0.5.1 backlogbear-model:0.5.1 backlogbear-edge:0.5.1 backlogbear-postgres:0.5.1
cp private/model/model.gguf "$dir/model.gguf"
cd "$dir"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum images.tar model.gguf >SHA256SUMS
else
  shasum -a 256 images.tar model.gguf >SHA256SUMS
fi
echo 'Transfer the source checkout and model license separately. Authenticate the checksums through an independent channel.'
