#!/bin/sh
# Restore an authenticated backup to a fresh, separate Compose project.
set -eu
umask 077
: "${RECOVERY_PROJECT:?Set a new, unused Compose project name}"
: "${RECOVERY_KEY_FILE:?Set the path to the offline age identity file}"
: "${ARCHIVE:?Set the path to the encrypted backup}"
test -s "$ARCHIVE"
test -s "$RECOVERY_KEY_FILE"
test -s private/keys/postgres
test -s private/keys/data
test -s private/keys/audit
compose() {
  docker compose -p "$RECOVERY_PROJECT" -f compose.hospital.yaml "$@"
}
if [ -n "$(compose ps -aq)" ] || docker volume inspect "${RECOVERY_PROJECT}_pgdata" >/dev/null 2>&1; then
  echo 'Choose a fresh recovery project with no containers or volumes' >&2
  exit 1
fi
# The protected directory permits file-level read-only bind mounts to UID 999.
work=$(mktemp -d "$PWD/private/restore.XXXXXXXX")
cleanup() {
  unlink "$work/identity" 2>/dev/null || true
  unlink "$work/archive" 2>/dev/null || true
  rmdir "$work"
}
trap cleanup EXIT
cp "$RECOVERY_KEY_FILE" "$work/identity"
cp "$ARCHIVE" "$work/archive"
chmod 644 "$work/identity" "$work/archive"
compose up -d --wait postgres
compose run --rm -T --no-deps \
  -v "$PWD/private/keys/postgres:/run/secrets/postgres:ro" \
  -v "$work/identity:/run/secrets/identity:ro" \
  -v "$work/archive:/restore/dump.age:ro" backup restore
echo 'Restored. Start Backlog Bear with the recovery project name and original data and audit keys.'
