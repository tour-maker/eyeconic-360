-- A Client's phone (admin > Staff): used for their own lead and the WhatsApp share (db/staffUsers.mjs, src/clientHome.ts).
-- ADDITIVE ONLY, safe to run twice. null = no phone. Rollback: nothing breaks without it (every read skips a missing column).
alter table admin_users add column if not exists phone text;
