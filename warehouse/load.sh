#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
project="markd-load-$(openssl rand -hex 10)"
tls=$(mktemp -d)
export WAREHOUSE_TLS_DIR="$tls" WAREHOUSE_PORT=0 WAREHOUSE_BIND=127.0.0.1
export DB_PASSWORD="$(openssl rand -hex 24)" API_DB_PASSWORD="$(openssl rand -hex 24)"
export ADMIN_PASSWORD="$(openssl rand -hex 20)"
export RUSTFS_ACCESS_KEY="$(openssl rand -hex 10)" RUSTFS_SECRET_KEY="$(openssl rand -hex 24)"
unset NODE_TLS_REJECT_UNAUTHORIZED
compose_test() {
  docker compose --env-file /dev/null -p "$project" -f compose.yaml -f compose.lan.yaml -f "$tls/limits.yaml" "$@"
}
cleanup() {
  compose_test down -v --rmi local >/dev/null
  unlink "$tls/server.key"
  unlink "$tls/fullchain.pem"
  unlink "$tls/limits.yaml"
  rmdir "$tls"
}
# The temporary directory stays private. Mount individual files for the unprivileged JVM.
cat > "$tls/limits.yaml" <<'YAML'
services:
  api:
    cpus: 2
    mem_limit: 1g
    environment:
      JAVA_TOOL_OPTIONS: "-Xmx640m"
    volumes: !override
      - ${WAREHOUSE_TLS_DIR}/fullchain.pem:/certificates/fullchain.pem:ro
      - ${WAREHOUSE_TLS_DIR}/server.key:/certificates/server.key:ro
YAML
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout "$tls/server.key" -out "$tls/fullchain.pem" 2>/dev/null
chmod 644 "$tls/fullchain.pem" "$tls/server.key"
trap cleanup EXIT
compose_test up -d --build >&2 || { compose_test logs --tail 20 db api rustfs >&2; exit 1; }
export NODE_EXTRA_CA_CERTS="$tls/fullchain.pem"
address=$(compose_test port api 8080)
curl -fs --retry 25 --retry-all-errors --retry-delay 1 --max-time 3 \
  --cacert "$NODE_EXTRA_CA_CERTS" "https://$address/api/ready" || { compose_test logs --tail 20 api >&2; exit 1; }
node load.mjs "$address" "${1:-120}"
compose_test exec -T db psql -X -U warehouse -v ON_ERROR_STOP=1 <<'SQL'
do $$
begin
  if exists (
    select 1 from products p where enclosed <> coalesce((select sum(delta) from movements where product=p.id),0)
       or enclosed < coalesce((select sum(remaining) from reservations where product=p.id and cancelled is null),0)
  ) or (select count(*) from movements) + (select count(distinct coalesce(file_id,id)) from reservations)
       <> (select count(*) from stock_requests)
    or (select count(*) from reservation_files) <> 1
  then raise exception 'Inventory ledger mismatch'; end if;
  if (select deadlocks from pg_stat_database where datname=current_database()) <> 0 then
    raise exception 'Deadlocks detected';
  end if;
end $$;
select (select count(*) from movements) movements,(select count(*) from reservations) reservations,
       (select count(*) from stock_requests) requests, deadlocks from pg_stat_database where datname=current_database();
SQL
test "$(docker inspect -f '{{.RestartCount}}' "$(compose_test ps -q api)")" = 0
docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' $(compose_test ps -q --status running)
