#!/bin/sh
set -eu
cd "$(dirname "$0")"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
export API_DB_PASSWORD="$(openssl rand -hex 24)"
container=$(docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_USER=warehouse \
  -v "$PWD/db:/warehouse/db:ro" -v "$PWD/src/main/resources/schema.sql:/warehouse/src/main/resources/schema.sql:ro" \
  -e POSTGRES_DB=warehouse_test -e POSTGRES_PASSWORD postgres:18.7-alpine)
trap 'docker stop "$container" >/dev/null' EXIT
export WAREHOUSE_TEST_PORT="$(docker port "$container" 5432/tcp | cut -d: -f2)"
attempts=0
until docker exec "$container" pg_isready -h 127.0.0.1 -U warehouse -d warehouse_test >/dev/null; do
  attempts=$((attempts+1))
  [ "$attempts" -le 40 ] || exit 1
  sleep 1
done
export PGPASSWORD="$POSTGRES_PASSWORD"
for pass in 1 2; do
  docker exec -e PGHOST=127.0.0.1 -e PGUSER=warehouse -e PGDATABASE=warehouse_test \
    -e PGPASSWORD -e API_DB_PASSWORD "$container" sh /warehouse/db/migrate.sh
done
unset PGPASSWORD POSTGRES_PASSWORD
export DB_PASSWORD="$API_DB_PASSWORD"
mvn -B -ntp test
