set local lock_timeout = '15s';
select pg_advisory_xact_lock(17102026);
\ir ../src/main/resources/schema.sql
do $$
begin
  if not exists (select from pg_roles where rolname='warehouse_api') then
    create role warehouse_api login;
  end if;
end $$;
set local password_encryption = 'scram-sha-256';
\password warehouse_api
alter role warehouse_api set lock_timeout = '8s';
alter role warehouse_api set statement_timeout = '25s';
alter role warehouse_api set idle_in_transaction_session_timeout = '30s';
grant usage on schema public to warehouse_api;
grant select,insert,update on staff,products,reservations to warehouse_api;
grant select,insert on movements,reservation_files,specifications,stock_requests to warehouse_api;
grant select,insert,delete,update on sessions,login_attempts to warehouse_api;
grant usage on sequence movements_id_seq to warehouse_api;
grant select on stock_history to warehouse_api;
grant select,insert on discount_alerts,discount_alert_reads to warehouse_api;
grant select,insert,update on offer_counters to warehouse_api;
grant select,insert,update(created,digest,file_id) on offers to warehouse_api;
