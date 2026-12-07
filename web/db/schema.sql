-- 360Eye Interior Studio: catalogue database (Supabase Postgres).
-- Run once in Supabase > SQL editor (or: psql "$DATABASE_URL" -f web/db/schema.sql).
--
-- Tables, one per level: categories > types > variants > colours (+ variant_options).
-- The admin's tree/canvas is only a view of these tables; the parent link is the *_id column.
-- Image files live on the image server (Garage on the VPS, S3-compatible); the database keeps one row per image (its storage key and status).
-- Every id is a UUID (system id); `slug` is the readable id used in design links ("600-x-600").
-- Anything without its own column goes in `additional_info` (JSON), so nothing is lost.
-- Sizes are in millimetres.

create extension if not exists pgcrypto;

-- ---------- helpers ----------
create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- images (files are on the image server) ----------
create table if not exists images (
  id           uuid primary key default gen_random_uuid(),
  storage_key       text not null,                 -- e.g. previews/marble/italian.webp
  version      text,                          -- cache-buster added as ?v=
  kind         text not null default 'product' check (kind in ('product','generated','room','reference','logo')),
  status       text not null default 'draft'  check (status in ('draft','approved','rejected')),
  placeholder  boolean not null default false, -- a drawn swatch, not a real photo
  width        int,
  height       int,
  bytes        int,
  model        text,                          -- AI model, for generated images
  prompt       text,
  cost         numeric(10,4),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists images_storage_key on images (storage_key);
create index if not exists images_status on images (kind, status);

-- ---------- brands ----------
create table if not exists brands (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  logo_image_id uuid references images(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists brands_name on brands (lower(name));

-- ---------- categories ----------
create table if not exists categories (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null unique,
  name            text not null,
  icon            text,
  sort_order      int  not null default 0,
  additional_info jsonb not null default '{}',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ---------- types ----------
create table if not exists types (
  id              uuid primary key default gen_random_uuid(),
  category_id     uuid not null references categories(id) on delete cascade,
  slug            text not null unique,
  name            text not null,
  image_id        uuid references images(id) on delete set null,
  option_group    text,                       -- finish / fabric / material / none
  status          text not null default 'active' check (status in ('active','archived')),
  sort_order      int  not null default 0,
  additional_info jsonb not null default '{}', -- field templates, prompts, aliases
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists types_category on types (category_id, sort_order);

-- ---------- variants ----------
create table if not exists variants (
  id              uuid primary key default gen_random_uuid(),            -- system id
  type_id         uuid not null references types(id) on delete cascade, -- parent id / variant type
  slug            text not null,
  name            text not null,                                         -- variant name
  spec            text not null default '',                              -- short line under the name
  size_l          numeric(10,2),                                         -- mm
  size_b          numeric(10,2),                                         -- mm
  size_h          numeric(10,2),                                         -- mm
  sub_name        text generated always as (                             -- variant sub-name
                    case
                      when size_l is not null and size_b is not null and size_h is not null
                        then trim_scale(size_l)::text || ' x ' || trim_scale(size_b)::text || ' x ' || trim_scale(size_h)::text
                      when size_l is not null and size_b is not null
                        then trim_scale(size_l)::text || ' x ' || trim_scale(size_b)::text
                      when size_l is not null
                        then trim_scale(size_l)::text || ' mm'
                    end) stored,
  thickness_mm    numeric(10,2),
  price           numeric(12,2),                                         -- ₹, never shown to visitors
  image_id        uuid references images(id) on delete set null,
  brand_id        uuid references brands(id) on delete set null,
  product_id      text,                                                  -- maker's code / SKU
  sort_order      int  not null default 0,
  additional_info jsonb not null default '{}',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (type_id, slug)
);
create index if not exists variants_type on variants (type_id, sort_order);
create index if not exists variants_brand on variants (brand_id);
create unique index if not exists variants_brand_product on variants (brand_id, product_id) where product_id is not null;

-- ---------- colours ----------
create table if not exists colours (
  id              uuid primary key default gen_random_uuid(),
  variant_id      uuid not null references variants(id) on delete cascade,
  slug            text not null,
  name            text not null,
  hex             text not null check (hex ~ '^#[0-9A-Fa-f]{6}$'),
  image_id        uuid references images(id) on delete set null,
  status          text not null default 'active' check (status in ('active','hidden')),
  sort_order      int  not null default 0,
  additional_info jsonb not null default '{}',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (variant_id, slug)
);
create index if not exists colours_variant on colours (variant_id, status, sort_order);

-- ---------- finish / fabric / material choices of a variant ----------
create table if not exists variant_options (
  id              uuid primary key default gen_random_uuid(),
  variant_id      uuid not null references variants(id) on delete cascade,
  option_group    text not null,              -- finish / fabric / material
  slug            text not null,
  name            text not null,
  hex             text,
  image_id        uuid references images(id) on delete set null,
  sort_order      int  not null default 0,
  additional_info jsonb not null default '{}',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (variant_id, option_group, slug)
);

-- ---------- global lists (finishes, colour libraries, room kinds, looks, default prompt ...) ----------
create table if not exists settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- ---------- leads ----------
create table if not exists leads (
  id         text primary key,
  name       text not null,
  phone      text not null,
  email      text not null,
  consent    boolean not null default true,
  room       text,
  choices    text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists leads_created on leads (created_at desc);
alter table leads add column if not exists deleted_at timestamptz;   -- soft delete (migration 006)
create index if not exists leads_deleted on leads (deleted_at) where deleted_at is not null;
alter table leads add column if not exists budget text;                                 -- value | premium | luxury (migration 010)
alter table leads add column if not exists room_sizes text[] not null default '{}';     -- "Living room: Medium · 12' x 16' (3.7 x 4.9 m)" (migration 010)

-- ---------- updated_at triggers (not on leads: a lead keeps the visitor's own updatedAt, which decides which version is newest) ----------
do $$
declare t text;
begin
  foreach t in array array['images','brands','categories','types','variants','colours','variant_options','settings'] loop
    execute format('drop trigger if exists %I_updated on %I', t, t);
    execute format('create trigger %I_updated before update on %I for each row execute function set_updated_at()', t, t);
  end loop;
end $$;

-- ---------- security ----------
-- Row level security on, with no policies: the public (anon) key can read or change nothing.
-- Only the server (service role / DATABASE_URL in Vercel) reaches these tables.
-- Visitors get the published dataset.json, never the database.
alter table images          enable row level security;
alter table brands          enable row level security;
alter table categories      enable row level security;
alter table types           enable row level security;
alter table variants        enable row level security;
alter table colours         enable row level security;
alter table variant_options enable row level security;
alter table settings        enable row level security;
alter table leads           enable row level security;

-- ---------- client rooms, zones, generations (migration 003) ----------

-- images.kind gains 'original' (the client's untouched upload) and 'mask'
alter table images drop constraint if exists images_kind_check;
alter table images add constraint images_kind_check
  check (kind in ('product','generated','room','reference','logo','original','mask'));

create table if not exists client_rooms (
  id                uuid primary key default gen_random_uuid(),
  client_id         text not null references leads(id) on delete cascade,
  token_hash        text not null,                       -- sha-256 of the secret returned once at creation; every later call must send it
  source            text not null check (source in ('demo','upload')),
  demo_room         text,                                -- studio/rooms id when source = 'demo'
  room_type         text check (room_type in ('living_room','bedroom','kitchen','bathroom','dining_room','balcony','other')),
  tag_source        text not null default 'none' check (tag_source in ('none','auto','client','demo')),
  original_image_id uuid references images(id),          -- exactly what the client uploaded
  work_image_id     uuid references images(id),          -- upright copy, max 2048 px, no EXIF: what the AI receives
  width             int,
  height            int,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists client_rooms_client on client_rooms (client_id, created_at desc);

create table if not exists room_zones (
  id            uuid primary key default gen_random_uuid(),
  room_id       uuid not null references client_rooms(id) on delete cascade,
  zone          text not null,                           -- wall, floor, sofa, bed, curtains ...
  label         text,
  mask_image_id uuid references images(id),
  bbox          int[],                                   -- x, y, w, h in work-copy pixels
  source        text not null default 'demo' check (source in ('demo','auto','client')),
  object_key    text,                                    -- demo rooms: the object id in room.json ("floor-1")
  created_at    timestamptz not null default now()
);
create index if not exists room_zones_room on room_zones (room_id);
create index if not exists room_zones_object on room_zones (room_id, object_key);

-- used from step 3 (generate); created now so the schema is complete
create table if not exists generations (
  id              uuid primary key default gen_random_uuid(),
  room_id         uuid not null references client_rooms(id) on delete cascade,
  client_id       text not null references leads(id) on delete cascade,
  version         int not null,
  selections      jsonb not null,
  custom_text     text,
  prompt          text,
  provider        text,                                  -- what the client asked for
  provider_used   text,                                  -- what actually made the image (differs after a fallback)
  model           text,
  status          text not null default 'queued' check (status in ('queued','running','done','failed')),
  result_image_id uuid references images(id),
  cost            numeric(10,4),
  secs            numeric(8,1),
  drift           numeric(8,2),
  error           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (room_id, version)
);
create index if not exists generations_room on generations (room_id, version);

alter table client_rooms enable row level security;
alter table room_zones   enable row level security;
alter table generations  enable row level security;

do $$
declare t text;
begin
  foreach t in array array['client_rooms','generations'] loop
    execute format('drop trigger if exists %I_updated on %I', t, t);
    execute format('create trigger %I_updated before update on %I for each row execute function set_updated_at()', t, t);
  end loop;
end $$;

-- a visitor's designs per room, synced from the device (migration 007)
create table if not exists designs (
  client_id  text not null references leads(id) on delete cascade,
  room_key   text not null,
  room_name  text not null default '',
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (client_id, room_key)
);
alter table designs enable row level security;

-- ---------- AI pipeline (migration 008) ----------
-- AI pipeline (BUG-REPORT #18): one AI edit per change, cached layers, progress and the site-wide daily cap. Safe to run twice.
-- The switch itself lives in settings key 'ai' ({default, enabled, pipeline, dailyCap, perVisitor}); pipeline defaults to off.
alter table generations add column if not exists progress jsonb;   -- {done, total, current}: the studio shows "AI 2 of 5"
alter table generations add column if not exists notes jsonb;      -- gentle notes for the visitor ("The floor kept the quick preview")

-- one layer = the model's picture for ONE change on ONE photo; pasted back only inside that change's area.
-- key = hash(photo + part + variant/colour/finish + prompt): the same change again costs no model call
create table if not exists ai_layers (
  key         text primary key,
  room_ref    text not null,                 -- 'demo:living-01' or 'img:<work image id>'
  object_ref  text,                          -- object id in room.json, drawn-mask hash or zone id
  storage_key text not null,                 -- the patch (full-size JPEG; only the area is ever used)
  provider    text,
  model       text,
  change      numeric(8,2),                  -- mean change inside the area (the check that the edit really happened)
  created_at  timestamptz not null default now()
);
create index if not exists ai_layers_room on ai_layers (room_ref);

-- model calls per day for the whole site (cost column: migration 009)
create table if not exists ai_usage (
  day   date primary key,
  calls int not null default 0
);

alter table ai_layers enable row level security;
alter table ai_usage  enable row level security;

-- AI previews on for the expo (BUG-REPORT #20): a daily COST budget instead of a call count. Safe to run twice.
-- settings key 'ai' now holds {default, enabled, pipeline, dailyBudgetUsd (default 5), perVisitorHour (default 10)}.
-- ai_usage keeps the calls per day and adds what they cost (US$; env AI_COST_MUSE / AI_COST_NANO / AI_COST_ZONES per call).
alter table ai_usage add column if not exists cost numeric(10,4) not null default 0;
