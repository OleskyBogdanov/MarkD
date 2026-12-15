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
