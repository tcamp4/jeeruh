#!/bin/sh
set -eu
umask 077
# Generate secrets once on the target host. Never ship these in an offline bundle.
mkdir -p private/keys private/backups private/model
chmod 700 private private/keys
cd private/keys
generate(){
  if [ ! -e "$1" ]; then openssl rand -hex 32 >"$1"; fi
  test -s "$1" || exit 1
}
for file in data audit setup postgres application backup;do generate "$file";done
printf 'postgresql://postgres:%s@postgres:5432/vira\n' "$(cat postgres)" > admin-url
printf 'postgresql://vira_app:%s@postgres:5432/vira\n' "$(cat application)" > database-url
if [ ! -e tls.key ] && [ ! -e tls.crt ]; then
  openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 30 -subj "/CN=localhost" \
    -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" -keyout tls.key -out tls.crt
fi
# Compose mounts individual files into containers with different UIDs. Their
# parent directory is private, even on systems without secret UID mapping.
chmod 644 data audit setup application postgres backup admin-url database-url tls.key tls.crt
printf '%s\n' 'Keep private/keys backed up separately. Replace the localhost test certificate before team use.'
