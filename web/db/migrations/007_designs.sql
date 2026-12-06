-- A visitor's designs per room (choices, versions, drawn outlines, room name), saved on the device first and synced
-- here by POST /api/designs. One row per lead and room: a retry updates it, the newest updated_at wins. Safe to run twice.
create table if not exists designs (
  client_id  text not null references leads(id) on delete cascade,
  room_key   text not null,
  room_name  text not null default '',
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (client_id, room_key)
);
alter table designs enable row level security;
