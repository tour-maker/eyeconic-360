-- Leads can be deleted from the admin: soft delete first (deleted_at set, hidden everywhere, their rooms too),
-- restorable for 30 days, then removed for good (with their rooms and pictures, by the existing cascades). Safe to run twice.
alter table leads add column if not exists deleted_at timestamptz;
create index if not exists leads_deleted on leads (deleted_at) where deleted_at is not null;
