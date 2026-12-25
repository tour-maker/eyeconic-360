// The model list. A model shows in the dropdown only if its adapter is ready, its key is set and the admin has it enabled.
// Admin setting (settings table, key "ai"): { "default": "muse", "enabled": ["muse","nano-banana-2"], pipeline, dailyBudgetUsd, perVisitorHour }.
import * as muse from './muse.mjs';
import * as nano from './nano.mjs';
import * as grok from './grok.mjs';

export const PROVIDERS = {
  muse: { name: 'Meta Muse', keyEnv: 'META_MUSE', hasKey: () => muse.museKeys().length > 0, edit: muse.edit, ready: true },
  'nano-banana-2': { name: 'Nano Banana 2', keyEnv: 'GEMINI_KEY', edit: nano.edit, ready: true },
  grok: { name: 'Grok (Higgsfield)', keyEnv: 'HIGGSFIELD_KEY', edit: grok.edit, ready: grok.ready },
};
// pipeline: the admin's "AI previews: Off/On" switch (default OFF: Generate preview makes only the instant preview).
// dailyBudgetUsd: what the AI may cost per day for the whole site (US$, default 5; BUG-REPORT #20);
// perVisitorHour: AI previews (generations) per visitor per hour (default 10). Both quiet: past them the visitor keeps the quick preview.
const DEFAULTS = { default: 'muse', enabled: ['muse', 'nano-banana-2'], pipeline: false, dailyBudgetUsd: 5, perVisitorHour: 10 };
const ok = (v) => Number.isFinite(Number(v)) && Number(v) >= 0 && v !== null && v !== '';
const num = (v, d) => (ok(v) ? Math.floor(Number(v)) : d);
const money = (v, d) => (ok(v) ? Math.round(Number(v) * 100) / 100 : d);

/** US$ per model call (env overrides): Muse 0.01, Nano Banana / Grok 0.04; one zone-detection pass 0.003. */
const envNum = (k, d) => (ok(process.env[k]) ? Number(process.env[k]) : d);
export function costOf(pid) {
  if (pid === 'zones' || pid === 'verify') return envNum(pid === 'verify' ? 'AI_COST_VERIFY' : 'AI_COST_ZONES', 0.003);
  if (pid === 'muse') return envNum('AI_COST_MUSE', 0.01);
  return envNum('AI_COST_NANO', 0.04);
}

export async function aiSettings(sql) {
  let v = null;
  try { v = (await sql`select value from settings where key = 'ai'`)[0]?.value; } catch { /* use defaults */ }
  return {
    default: v?.default || DEFAULTS.default, enabled: Array.isArray(v?.enabled) ? v.enabled : DEFAULTS.enabled,
    pipeline: v?.pipeline === true, dailyBudgetUsd: money(v?.dailyBudgetUsd, DEFAULTS.dailyBudgetUsd), perVisitorHour: num(v?.perVisitorHour, DEFAULTS.perVisitorHour),
  };
}

/** Is the AI on for visitors: the admin switch is on AND at least one model can run. */
export async function aiOn(sql, providers = PROVIDERS) {
  return (await aiSettings(sql)).pipeline && (await available(sql, providers)).length > 0;
}

/** Models the visitor may pick, default first. */
export async function available(sql, providers = PROVIDERS) {
  const s = await aiSettings(sql);
  const ok = Object.keys(providers).filter((id) => s.enabled.includes(id) && providers[id].ready && (providers[id].hasKey ? providers[id].hasKey() : process.env[providers[id].keyEnv]));
  ok.sort((a, b) => (b === s.default) - (a === s.default));
  return ok.map((id, i) => ({ id, name: providers[id].name, default: i === 0 }));
}
