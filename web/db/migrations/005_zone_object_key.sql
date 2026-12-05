-- A zone made from a demo room remembers its object id in room.json (e.g. "floor-1"), so the studio's choices
-- (keyed by object id) can be matched to it. Safe to run twice.
alter table room_zones add column if not exists object_key text;
create index if not exists room_zones_object on room_zones (room_id, object_key);
