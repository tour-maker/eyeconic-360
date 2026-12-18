-- 021: role 'editor' (Temple editor): an employee of one workspace who logs in with email + password and may only ADD
-- to that workspace's own catalogue copy (no delete, no members, no settings, never the master). Additive; safe to run twice.
alter table admin_users drop constraint if exists admin_users_role_check;
alter table admin_users add constraint admin_users_role_check check (role in ('super', 'admin', 'staff', 'client', 'guest', 'editor'));
