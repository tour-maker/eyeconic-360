// The model list. A model shows in the dropdown only if its adapter is ready, its key is set and the admin has it enabled.
// Admin setting (settings table, key "ai"): { "default": "muse", "enabled": ["muse","nano-banana-2"] }.
import * as muse from './muse.mjs';
import * as nano from './nano.mjs';
import * as grok from './grok.mjs';

export const PROVIDERS = {
  muse: { name: 'Meta Muse', keyEnv: 'META_MUSE', edit: muse.edit, ready: true },
  'nano-banana-2': { name: 'Nano Banana 2', keyEnv: 'GEMINI_KEY', edit: nano.edit, ready: true },
  grok: { name: 'Grok (Higgsfield)', keyEnv: 'HIGGSFIELD_KEY', edit: grok.edit, ready: grok.ready },
};
// pipeline: the admin's "AI previews: Off/On" switch (default OFF: Generate preview makes only the instant preview).
// dailyCap: AI edits (model calls) per day for the whole site; perVisitor: generations per visitor per day.
const DEFAULTS = { default: 'muse', enabled: ['muse', 'nano-banana-2'], pipeline: false, dailyCap: 300, perVisitor: 10 };
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 && v !== null && v !== '' ? Math.floor(Number(v)) : d);

export async function aiSettings(sql) {
  let v = null;
  try { v = (await sql`select value from settings where key = 'ai'`)[0]?.value; } catch { /* use defaults */ }
  return {
    default: v?.default || DEFAULTS.default, enabled: Array.isArray(v?.enabled) ? v.enabled : DEFAULTS.enabled,
    pipeline: v?.pipeline === true, dailyCap: num(v?.dailyCap, DEFAULTS.dailyCap), perVisitor: num(v?.perVisitor, DEFAULTS.perVisitor),
  };
}

/** Is the AI on for visitors: the admin switch is on AND at least one model can run. */
export async function aiOn(sql, providers = PROVIDERS) {
  return (await aiSettings(sql)).pipeline && (await available(sql, providers)).length > 0;
}

/** Models the visitor may pick, default first. */
export async function available(sql, providers = PROVIDERS) {
  const s = await aiSettings(sql);
  const ok = Object.keys(providers).filter((id) => s.enabled.includes(id) && providers[id].ready && process.env[providers[id].keyEnv]);
  ok.sort((a, b) => (b === s.default) - (a === s.default));
  return ok.map((id, i) => ({ id, name: providers[id].name, default: i === 0 }));
}
