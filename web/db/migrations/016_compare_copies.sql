-- Compare copies: to make the up-to-3 compare pictures AT THE SAME TIME, the server runs the unchanged AI engine
-- (db/generate.mjs, one picture per room at a time) on a hidden copy of the room per option.
-- ADDITIVE ONLY, safe to run twice.
--   client_rooms.compare_of  = the real room this row is a hidden helper copy of (NULL for every real room).
--                              Copies are never listed: History, admin Leads, room lists and counts all skip them.
--   generations.kept_from    = the copy's picture this version was kept from ("Keep this"): the kept picture becomes
--                              the next version (V-n) of the real room; the other options stay as compare candidates.
alter table client_rooms add column if not exists compare_of uuid references client_rooms(id) on delete cascade;
create index if not exists client_rooms_compare_of on client_rooms (compare_of) where compare_of is not null;
alter table generations add column if not exists kept_from uuid references generations(id) on delete set null;
create index if not exists generations_kept_from on generations (kept_from) where kept_from is not null;
