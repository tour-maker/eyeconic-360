-- Design kits (the visitor's landscape PDF: palette, item codes, render, boards), kept with the lead so the admin can
-- open it from the client panel. The PDF goes to image storage (storage_key, url) when that is set up, else its bytes
-- are kept here (pdf). Additive and safe to run twice. Without this table the studio still works (the kit stays on the device).
create table if not exists design_kits (
  id          text primary key,
  client_id   text not null references leads(id) on delete cascade,
  created_at  timestamptz not null default now(),
  pages       integer not null default 0,
  rooms       text not null default '',
  size        integer not null default 0,
  storage_key text,
  url         text,
  pdf         bytea
);
create index if not exists design_kits_client on design_kits (client_id, created_at desc);
alter table design_kits enable row level security;
