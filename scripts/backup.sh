#!/bin/sh
# Use the Docker Compose project and credentials for the current installation.
set -eu
umask 077
: "${AGE_RECIPIENT:?Provide the age public recipient}"
project="${COMPOSE_PROJECT_NAME:-backlogbear-hospital}"
mkdir -p private/backups
file="private/backups/backlogbear-$(date -u +%Y%m%dT%H%M%SZ).dump.age"
set -C
docker compose -p "$project" -f compose.hospital.yaml run --rm -T --no-deps backup > "$file.part"
test -s "$file.part"
test ! -e "$file"
mv "$file.part" "$file"
echo "$file"
