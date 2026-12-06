-- AI previews on for the expo (BUG-REPORT #20): a daily COST budget instead of a call count. Safe to run twice.
-- settings key 'ai' now holds {default, enabled, pipeline, dailyBudgetUsd (default 5), perVisitorHour (default 10)}.
-- ai_usage keeps the calls per day and adds what they cost (US$; env AI_COST_MUSE / AI_COST_NANO / AI_COST_ZONES per call).
alter table ai_usage add column if not exists cost numeric(10,4) not null default 0;
