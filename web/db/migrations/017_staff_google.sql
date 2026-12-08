-- Google sign-in for showroom staff, ownership tagging and lead scoring (api/auth.ts, db/staffUsers.mjs).
-- ADDITIVE ONLY, safe to run twice. Rollback: nothing reads these columns unless a staff member signs in.
--   admin_users.google_sub / last_seen_at   the Google account id ("sub") and the last sign-in or /me check
--   leads.staff_user_id                     the staff member who saved the lead (never overwritten by another one)
--   leads.lead_score / score_*              hot | warm | cold, a note, what the studio suggested and why (signals)
--   client_rooms / designs / generations .staff_user_id   who made it; a generation copies it from its room (trigger)
alter table admin_users add column if not exists google_sub text;
alter table admin_users add column if not exists last_seen_at timestamptz;
create index if not exists admin_users_lower_email on admin_users (lower(email));

alter table leads add column if not exists staff_user_id bigint references admin_users(id) on delete set null;
alter table leads add column if not exists lead_score text;
alter table leads add column if not exists score_note text;
alter table leads add column if not exists score_suggested text;
alter table leads add column if not exists score_signals jsonb;
alter table leads add column if not exists scored_at timestamptz;
alter table leads add column if not exists scored_by bigint;
alter table leads drop constraint if exists leads_lead_score_check;
alter table leads add constraint leads_lead_score_check check (lead_score is null or lead_score in ('hot', 'warm', 'cold'));
create index if not exists leads_staff_user on leads (staff_user_id) where staff_user_id is not null;

alter table client_rooms add column if not exists staff_user_id bigint references admin_users(id) on delete set null;
alter table designs      add column if not exists staff_user_id bigint references admin_users(id) on delete set null;
alter table generations  add column if not exists staff_user_id bigint references admin_users(id) on delete set null;
create index if not exists client_rooms_staff_user on client_rooms (staff_user_id) where staff_user_id is not null;
create index if not exists designs_staff_user      on designs (staff_user_id) where staff_user_id is not null;
create index if not exists generations_staff_user  on generations (staff_user_id) where staff_user_id is not null;

-- versions made by the unchanged engine (db/generate.mjs) are tagged with their room's staff member
create or replace function generations_staff_from_room() returns trigger language plpgsql as $$
begin
  if new.staff_user_id is null then
    select r.staff_user_id into new.staff_user_id from client_rooms r where r.id = new.room_id;
  end if;
  return new;
end $$;
drop trigger if exists generations_staff_tag on generations;
create trigger generations_staff_tag before insert on generations for each row execute function generations_staff_from_room();
