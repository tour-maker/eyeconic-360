-- Leads keep the visitor's own updated_at (it decides which version of a lead is newest); no automatic trigger.
-- Safe to run twice.
drop trigger if exists leads_updated on leads;
