-- Client rooms (demo or uploaded), their zones, and AI generations. Safe to run twice.
-- Photos live on the image server; these tables keep one row per photo (images) and the link to the client (leads.id).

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
  created_at    timestamptz not null default now()
);
create index if not exists room_zones_room on room_zones (room_id);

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
