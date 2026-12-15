#!/bin/sh
set -eu
cd "$(dirname "$0")"
export DB_PASSWORD="$(openssl rand -hex 24)"
container=$(docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_USER=warehouse \
  -e POSTGRES_DB=warehouse_test -e POSTGRES_PASSWORD="$DB_PASSWORD" postgres:18.4-alpine)
trap 'docker stop "$container" >/dev/null' EXIT
export WAREHOUSE_TEST_PORT="$(docker port "$container" 5432/tcp | cut -d: -f2)"
attempts=0
until docker exec "$container" pg_isready -h 127.0.0.1 -U warehouse -d warehouse_test >/dev/null; do
  attempts=$((attempts+1))
  [ "$attempts" -le 40 ] || exit 1
  sleep 1
done
mvn -B -ntp test
