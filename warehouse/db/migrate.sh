#!/bin/sh
set -eu
cd "$(dirname "$0")"
: "${API_DB_PASSWORD:?Set API_DB_PASSWORD}"
if [ "${#API_DB_PASSWORD}" -lt 24 ] || [ "$API_DB_PASSWORD" = "${PGPASSWORD:-}" ]; then
  echo 'Set a separate API_DB_PASSWORD of at least 24 characters' >&2
  exit 1
fi
# No TTY. psql's \password reads both prompts from stdin and sends a SCRAM verifier.
printf '%s\n%s\n' "$API_DB_PASSWORD" "$API_DB_PASSWORD" |
  psql -X -v ON_ERROR_STOP=1 --single-transaction -f migrate.sql
