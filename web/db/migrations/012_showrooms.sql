-- Showrooms (Phase 3, behind FEATURE_SHOWROOMS=1). ADDITIVE ONLY: new tables + one nullable column. Safe to run twice.
-- Rollback: switch FEATURE_SHOWROOMS off; these tables are then left unused (see docs/showrooms.md).
--   showrooms          one per showroom: id = the slug of its link (/s/<id>/), branding for the PDF, active config.
--                      "agneya" is the master showroom; with no active config it serves the master catalogue.
--   catalogue_configs  a showroom's own copy of the catalogue (dataset.json shape), named; one is active.
--   admin_users        email + scrypt hash; role 'super' (all showrooms) or 'admin' (one showroom).
--   admin_sessions     login sessions (sha256 of the cookie token only).
--   leads.showroom_id  the showroom whose link the visitor used; null = agneya (every existing lead).
create table if not exists showrooms (
  id               text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name             text not null,
  branding         jsonb not null default '{}'::jsonb,   -- {logoUrl, colours: {primary, accent}}
  active_config_id bigint,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists catalogue_configs (
  id          bigserial primary key,
  showroom_id text not null references showrooms(id) on delete cascade,
  name        text not null,
  dataset     jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists catalogue_configs_showroom on catalogue_configs (showroom_id);

create table if not exists admin_users (
  id          bigserial primary key,
  email       text not null unique,
  pass_hash   text not null,
  role        text not null check (role in ('super', 'admin')),
  showroom_id text references showrooms(id) on delete cascade,
  disabled_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (role = 'super' or showroom_id is not null)
);

create table if not exists admin_sessions (
  token_hash text primary key,
  user_id    bigint not null references admin_users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists admin_sessions_user on admin_sessions (user_id);

alter table leads add column if not exists showroom_id text references showrooms(id) on delete set null;
create index if not exists leads_showroom on leads (showroom_id) where showroom_id is not null;

alter table showrooms         enable row level security;
alter table catalogue_configs enable row level security;
alter table admin_users       enable row level security;
alter table admin_sessions    enable row level security;

insert into showrooms (id, name) values ('agneya', 'Agneya') on conflict (id) do nothing;
