#!/bin/sh
set -eu
# Run only on a connected build host of the same CPU architecture as the destination.
pin() {
  docker pull "$1"
  docker tag "$1" "backlogbear-$2:0.5.1"
}
pin postgres:17-bookworm@sha256:d37cf83f425854e3332fe14def56d7f1562ee512fe7b7888b9754e3b62d32a85 postgres
pin caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 edge
pin ghcr.io/ggml-org/llama.cpp:server@sha256:bb30a85b3f1963cb1b731c0dc989a6762a5e9cfbb19005796aa0ee9cd8e01ba1 model
docker build -t backlogbear-backup:0.5.1 deploy/backup
docker build -t backlogbear:0.5.1 .
