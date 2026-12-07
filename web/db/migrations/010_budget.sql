-- Phase 1: the visitor's budget and room sizes, saved with the lead. Additive, safe to run twice.
-- budget: value | premium | luxury (Low / Mid / High). room_sizes: one line per room, e.g. "Living room: Medium · 12' x 16' (3.7 x 4.9 m)".
-- Catalogue variants keep their price tier ("tier") in variants.additional_info: no column needed.
alter table leads add column if not exists budget text;
alter table leads add column if not exists room_sizes text[] not null default '{}';
