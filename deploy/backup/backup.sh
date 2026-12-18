#!/bin/bash
set -euo pipefail
umask 077
export PGHOST="${PGHOST:-postgres}" PGDATABASE="${PGDATABASE:-vira}" PGUSER="${PGUSER:-postgres}"
case "${1:-backup}" in
  keygen) exec age-keygen ;;
  backup)
    : "${AGE_RECIPIENT:?Provide a public age recipient}"
    export PGUSER=vira_backup
    export PGPASSWORD="$(cat /run/secrets/backup)"
    dump() { pg_dump --format=custom --no-owner --no-acl | age -r "$AGE_RECIPIENT"; }
    if [[ -n "${BACKUP_PATH:-}" ]];then
      file="$BACKUP_PATH/backlogbear-$(date -u +%Y%m%dT%H%M%SZ).dump.age"
      dump > "$file.part"
      mv "$file.part" "$file"
    else
      dump
    fi ;;
  restore)
    export PGPASSWORD="$(cat /run/secrets/postgres)"
    test "$(psql -XAtc "select count(*) from pg_tables where schemaname='public'")" = 0 || { echo 'Use an empty database for restore' >&2; exit 1; }
    # Authenticate the entire archive before making any changes to the target.
    age -d -i /run/secrets/identity /restore/dump.age >/dev/null
    age -d -i /run/secrets/identity /restore/dump.age | pg_restore --single-transaction --exit-on-error --no-owner --no-acl -d "$PGDATABASE"
    psql -X -v ON_ERROR_STOP=1 -c 'DELETE FROM logins; DELETE FROM invites; DELETE FROM challenges;'
    if [ "$(psql -XAtc "SELECT to_regclass('public.integration_tokens') IS NOT NULL")" = t ]; then
      psql -X -v ON_ERROR_STOP=1 -c 'DELETE FROM integration_tokens'
    fi ;;
  *) exit 2 ;;
esac
