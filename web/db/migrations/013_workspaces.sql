-- Workspaces (behind FEATURE_SHOWROOMS=1; the UI says "Workspace", the tables keep the name showrooms). ADDITIVE ONLY,
-- safe to run twice. Rollback: switch FEATURE_SHOWROOMS off; the new columns are then unused.
--   showrooms.owner_*         the workspace owner (they also get an 'admin' login)
--   admin_users.name/phone    people; role 'staff' = no login, only recognised by phone/email in the visitor details form
--   admin_users.*_hash        HMAC-sha256 (server pepper) of the last 10 phone digits / the lowercased email, for lookups
--   email may be empty for staff (relaxed NOT NULL); the role check now also allows 'staff' (relaxed check)
alter table showrooms add column if not exists owner_name text;
alter table showrooms add column if not exists owner_phone text;
alter table showrooms add column if not exists owner_email text;

alter table admin_users add column if not exists name text;
alter table admin_users add column if not exists phone text;
alter table admin_users add column if not exists phone_hash text;
alter table admin_users add column if not exists email_hash text;
alter table admin_users alter column email drop not null;
alter table admin_users drop constraint if exists admin_users_role_check;
alter table admin_users add constraint admin_users_role_check check (role in ('super', 'admin', 'staff'));
create index if not exists admin_users_phone_hash on admin_users (phone_hash) where phone_hash is not null;
create index if not exists admin_users_email_hash on admin_users (email_hash) where email_hash is not null;
