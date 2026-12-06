-- AI pipeline (BUG-REPORT #18): one AI edit per change, cached layers, progress and the site-wide daily cap. Safe to run twice.
-- The switch itself lives in settings key 'ai' ({default, enabled, pipeline, dailyCap, perVisitor}); pipeline defaults to off.
alter table generations add column if not exists progress jsonb;   -- {done, total, current}: the studio shows "AI 2 of 5"
alter table generations add column if not exists notes jsonb;      -- gentle notes for the visitor ("The floor kept the quick preview")

-- one layer = the model's picture for ONE change on ONE photo; pasted back only inside that change's area.
-- key = hash(photo + part + variant/colour/finish + prompt): the same change again costs no model call
create table if not exists ai_layers (
  key         text primary key,
  room_ref    text not null,                 -- 'demo:living-01' or 'img:<work image id>'
  object_ref  text,                          -- object id in room.json, drawn-mask hash or zone id
  storage_key text not null,                 -- the patch (full-size JPEG; only the area is ever used)
  provider    text,
  model       text,
  change      numeric(8,2),                  -- mean change inside the area (the check that the edit really happened)
  created_at  timestamptz not null default now()
);
create index if not exists ai_layers_room on ai_layers (room_ref);

-- model calls per day for the whole site (admin: dailyCap, default 300)
create table if not exists ai_usage (
  day   date primary key,
  calls int not null default 0
);

alter table ai_layers enable row level security;
alter table ai_usage  enable row level security;
