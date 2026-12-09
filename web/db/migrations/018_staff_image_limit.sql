-- Per-person AI picture limit (db/staffUsers.mjs checkImageQuota, api/generate.ts, api/compare.ts).
-- ADDITIVE ONLY, safe to run twice. null = no limit. Rollback: nothing reads it except the quota check, which skips a missing column.
alter table admin_users add column if not exists image_limit integer;
alter table admin_users drop constraint if exists admin_users_image_limit_check;
alter table admin_users add constraint admin_users_image_limit_check check (image_limit is null or (image_limit >= 0 and image_limit <= 100000));

alter table admin_users drop constraint if exists admin_users_role_check;
alter table admin_users add constraint admin_users_role_check check (role in ('super', 'admin', 'staff', 'client'));

-- who pressed "generate" (the picture counts against their limit; staff_user_id stays the room's owner)
alter table generations add column if not exists generated_by bigint references admin_users(id) on delete set null;
create index if not exists generations_generated_by on generations (generated_by) where generated_by is not null;
