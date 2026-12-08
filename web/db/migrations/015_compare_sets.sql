-- Compare sets: in one category the visitor picked up to 3 options and Generate made one AI picture per option
-- (one generations row each). This keeps which pictures were compared and which one the visitor kept.
-- ADDITIVE ONLY, safe to run twice. Without this table the studio still works (compare/keep answer {ok:true} and
-- History / the admin timeline simply show no compare sets).
--   items  [{generationId, label, price, choice, imageUrl}]   one per option, in the order shown
--   kept_generation_id / kept_version                         the option kept (V<kept_version> on the device)
create table if not exists compare_sets (
  id                 text primary key,
  client_id          text not null references leads(id) on delete cascade,
  room_id            uuid not null references client_rooms(id) on delete cascade,
  category           text not null default '',
  items              jsonb not null default '[]'::jsonb,
  kept_generation_id uuid,
  kept_version       integer,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists compare_sets_room on compare_sets (room_id, created_at);
create index if not exists compare_sets_client on compare_sets (client_id, created_at);
alter table compare_sets enable row level security;
