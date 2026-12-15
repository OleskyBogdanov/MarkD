create table if not exists staff (
  id uuid primary key default gen_random_uuid(),
  login text unique not null,
  name text not null,
  password_hash text not null,
  admin boolean not null default false,
  enabled boolean not null default true
);
create table if not exists sessions (
  token_hash text primary key,
  employee uuid not null references staff,
  expires timestamptz not null default (now() + interval '12 hours')
);
create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  model text unique not null,
  details jsonb not null,
  enclosed integer not null default 0 check (enclosed >= 0),
  uncovered integer not null default 0 check (uncovered >= 0),
  archived boolean not null default false
);
create table if not exists reservations (
  id uuid primary key default gen_random_uuid(),
  product uuid not null references products,
  employee uuid not null references staff,
  client text not null,
  enclosed boolean not null,
  quantity integer not null check (quantity > 0),
  remaining integer not null check (remaining between 0 and quantity),
  created timestamptz not null default now(),
  expires timestamptz not null,
  cancelled timestamptz,
  filename text,
  attachment bytea,
  check ((filename is null) = (attachment is null))
);
-- Existing bookings keep their inline files. New lines can share one attachment.
create table if not exists reservation_files (
  id uuid primary key default gen_random_uuid(),
  filename text not null,
  attachment bytea not null
);
alter table reservations add column if not exists file_id uuid references reservation_files;
create index if not exists active_product on reservations(product, expires)
  where cancelled is null and remaining > 0;
create table if not exists movements (
  id bigint generated always as identity primary key,
  product uuid not null references products,
  employee uuid not null references staff,
  reservation uuid references reservations,
  enclosed boolean not null,
  delta integer not null check (delta <> 0),
  created timestamptz not null default now()
);

create table if not exists specifications (
  digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
  filename text not null,
  created timestamptz not null default now()
);
alter table products add column if not exists specification text references specifications(digest);

alter table products add column if not exists version bigint not null default 0;
alter table staff add column if not exists version bigint not null default 0;
create index if not exists sessions_employee on sessions(employee);
create index if not exists sessions_expires on sessions(expires);
create table if not exists login_attempts (
  login_hash text primary key,
  attempts integer not null,
  expires timestamptz not null
);
create index if not exists login_attempts_expires on login_attempts(expires);
create table if not exists stock_requests (
  employee uuid not null references staff,
  request_id uuid not null,
  fingerprint text not null,
  created timestamptz not null default now(),
  primary key (employee,request_id)
);

alter table reservations add column if not exists cancelled_by uuid references staff;
create index if not exists movements_created on movements(created desc);
create index if not exists reservations_created on reservations(created desc);
create index if not exists reservations_cancelled on reservations(cancelled desc) where cancelled is not null;
create index if not exists reservations_expired on reservations(expires desc) where cancelled is null and remaining>0;

-- Existing rows are already the transactional record. Never count a shipment as a cancellation.
create or replace view stock_history as
  select 'm-' || m.id as event_key, m.created as occurred,
         case when m.delta>0 then 'receipt' else 'shipment' end as kind,
         m.product, m.enclosed, abs(m.delta) as quantity, m.employee, r.client
    from movements m left join reservations r on r.id=m.reservation
  union all
  select 'r-' || id, created, 'reservation', product, enclosed, quantity, employee, client
    from reservations
  union all
  select 'c-' || id, cancelled, 'cancel', product, enclosed, remaining, cancelled_by, client
    from reservations where cancelled is not null and remaining>0
  union all
  select 'e-' || id, expires, 'expiry', product, enclosed, remaining, null, client
    from reservations where cancelled is null and remaining>0 and expires<=now();

create table if not exists discount_alerts (
  id uuid primary key default gen_random_uuid(),
  employee uuid not null references staff,
  manager text not null,
  basis_points integer not null check (basis_points between 501 and 99999999),
  created timestamptz not null default now()
);
create index if not exists discount_alerts_created on discount_alerts(created desc, id desc);
create table if not exists discount_alert_reads (
  employee uuid not null references staff,
  alert uuid not null references discount_alerts,
  primary key (employee,alert)
);

-- Only completed exports are visible. Never recycle a number, even after a failed export.
create table if not exists offer_counters (
  year integer primary key,
  last_number integer not null check (last_number between 1 and 999999)
);
create table if not exists offers (
  code text primary key check (code ~ '^KP-[0-9]{4}-[0-9]{6}$'),
  employee uuid not null references staff,
  manager text not null,
  request_id uuid not null,
  started timestamptz not null default now(),
  lines jsonb not null,
  created timestamptz,
  digest text unique check (digest ~ '^[0-9a-f]{64}$'),
  file_id uuid unique references reservation_files,
  check ((created is null) = (digest is null) and (created is null) = (file_id is null)),
  unique(employee,request_id)
);
create index if not exists offers_created on offers(created desc,code desc) where created is not null;
create index if not exists offers_employee_created on offers(employee,created desc,code desc) where created is not null;
alter table reservations add column if not exists offer_code text references offers;
create index if not exists reservations_offer on reservations(offer_code) where offer_code is not null;
