-- Public "guest" access (live-demo QR, db/staffUsers.mjs): any Google account with no role becomes a guest on first sign-in.
-- ADDITIVE ONLY, safe to run twice. Rollback: nothing breaks without it (the code reads these columns quietly), but guests
-- cannot be created until the role check below allows 'guest'.
alter table admin_users drop constraint if exists admin_users_role_check;
alter table admin_users add constraint admin_users_role_check check (role in ('super', 'admin', 'staff', 'client', 'guest'));

-- admin > Staff "Reset count": AI pictures made before this time no longer count against the person's limit
alter table admin_users add column if not exists quota_reset_at timestamptz;

-- where a lead came from ('Live demo QR' for a guest's own lead) and the link's ?src= (e.g. 'qr')
alter table leads add column if not exists source text;
alter table leads add column if not exists ref text;

-- the guest limit lives in settings (key 'guest', {"limit": 3}); nothing to create: the settings table exists (schema.sql)
create index if not exists admin_users_role on admin_users (role);
