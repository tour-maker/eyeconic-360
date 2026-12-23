// POST /api/lead: one visitor's details and design choices. Public, so everything is checked and limited.
// Stores (first that is set up):
//   DATABASE_URL                      the Supabase `leads` table (db/leads.mjs)
//   LEADS_WEBHOOK_URL + LEADS_SECRET  a Google Sheet (tools/leads_google_sheet.gs), free
//   on this computer                  leads/leads.json (git ignores it)
//   neither                           not stored here: the lead stays on the visitor's device and is retried
// Nothing here ever returns a lead. Reading them needs the admin login (api/admin/[action].ts, "leads").
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { connect } from '../db/client.mjs';
import { saveLead } from '../db/leads.mjs';
import { showroomsOn, staffMatch, tagLead } from '../db/showrooms.mjs';
import { readStaff } from '../db/staffSession.mjs';
import { tagLeadStaff } from '../db/staffUsers.mjs';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : new Date().toISOString());

export interface LeadRow { id: string; name: string; phone: string; email: string; consent: true; createdAt: string; updatedAt: string; room: string; choices: string[];
  /** value | premium | luxury */ budget?: string; /** "Living room: Medium · 12' x 16' (3.7 x 4.9 m)" */ sizes?: string[] }

// selfEmail: the email of a signed-in Client (role 'client', staffSession cookie). Their own lead (src/clientHome.ts: their
// Google name + email, no phone) is accepted without a phone; every other lead still needs one.
function clean(b: any, selfEmail: string | null = null): LeadRow | string {
  const l: LeadRow = {
    id: text(b?.id, 40), name: text(b?.name, 80), phone: text(b?.phone, 12), email: text(b?.email, 120).toLowerCase(), consent: true,
    createdAt: iso(b?.createdAt), updatedAt: iso(b?.updatedAt), room: text(b?.room, 120),
    choices: Array.isArray(b?.choices) ? b.choices.slice(0, 60).map((c: unknown) => text(c, 400)).filter(Boolean) : [],
  };
  if (['value', 'premium', 'luxury'].includes(b?.budget)) l.budget = b.budget;
  const sizes = Array.isArray(b?.sizes) ? b.sizes.slice(0, 20).map((c: unknown) => text(c, 120)).filter(Boolean) : [];
  if (sizes.length) l.sizes = sizes;
  if (!/^s_[0-9]{8}_[a-z0-9]{3,10}$/.test(l.id)) return 'Bad id.';
  if (l.name.length < 2) return 'Name is missing.';
  // was: if (!/^[6-9]\d{9}$/.test(l.phone)) return 'Phone must be a 10-digit Indian mobile number.';
  if (!/^[6-9]\d{9}$/.test(l.phone) && !(selfEmail && l.phone === '' && l.email === selfEmail)) return 'Phone must be a 10-digit Indian mobile number.';
  if (l.email && !/^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/.test(l.email)) return 'Email is not valid.';   // email is optional
  if (b?.consent !== true) return 'Consent is required.';
  return l;
}

export const leadsDir = () => process.env.LEADS_DIR || resolve(process.cwd(), '..', 'leads');
export const localMode = () => !process.env.VERCEL && existsSync(resolve(process.cwd(), '..', 'studio'));
let queue: Promise<unknown> = Promise.resolve();
/** Run a change of leads/leads.json after any save in progress (one writer at a time). */
export function withLeadsFile<T>(fn: () => Promise<T>): Promise<T> { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; }
function saveLocal(l: LeadRow) {
  const run = async () => {
    const file = join(leadsDir(), 'leads.json');
    await mkdir(leadsDir(), { recursive: true });
    const list: LeadRow[] = existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : [];
    const old = list.find((x) => x.id === l.id);
    if (old && old.updatedAt > l.updatedAt) return;
    // a deleted lead stays deleted when the visitor's device sends it again
    const keep = (old as { deletedAt?: string } | undefined)?.deletedAt;
    await writeFile(file + '.tmp', JSON.stringify([...list.filter((x) => x.id !== l.id), keep ? { ...l, deletedAt: keep } : l], null, 1), { mode: 0o600 });
    await rename(file + '.tmp', file);
  };
  return (queue = queue.then(run, run));
}

/** Talk to the Google Sheet script; it answers {ok: true, ...}. */
export async function sheet(body: Record<string, unknown>): Promise<any> {
  const res = await fetch(process.env.LEADS_WEBHOOK_URL!, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ ...body, secret: process.env.LEADS_SECRET }), signal: AbortSignal.timeout(20000) });
  const out = await res.json().catch(() => null);
  if (!out?.ok) throw new Error('The lead sheet did not accept the request.');
  return out;
}
export const dbOn = () => !!process.env.DATABASE_URL;
let pool: any;
export const leadsDb = () => (pool ??= connect());
export const sheetOn = () => !!process.env.LEADS_WEBHOOK_URL && !!process.env.LEADS_SECRET;

const hits = new Map<string, { n: number; t: number }>();
export async function POST(req: Request): Promise<Response> {
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'Send JSON.' }, 415);
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return json({ error: 'Not allowed.' }, 403);
  // a whole stand can share one address, so the limit is generous
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0];
  const h = hits.get(ip);
  const now = Date.now();
  if (!h || now - h.t > 60_000) hits.set(ip, { n: 1, t: now });
  else if (++h.n > 120) return json({ error: 'Too many requests.' }, 429);
  if (hits.size > 5000) hits.clear();
  const raw = await req.text();
  if (raw.length > 40_000) return json({ error: 'Too large.' }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json({ error: 'Send JSON.' }, 400); }
  const who = readStaff(req);
  // was: const self = who?.role === 'client' ? who.email.trim().toLowerCase() : null;   // a signed-in Client saving their own visit
  // GUEST ACCESS: a guest (live-demo QR) saves only their own lead: their Google email, a 10-digit mobile
  const guest = who?.role === 'guest';
  const self = who?.role === 'client' || guest ? who!.email.trim().toLowerCase() : null;   // a signed-in Client / guest saving their own visit
  // was: const l = clean(body);
  const l = clean(body, guest ? null : self);   // a guest always gives a mobile number
  if (typeof l === 'string') return json({ error: l }, 400);
  if (guest && l.email !== self) return json({ error: 'Use the email you signed in with.' }, 400);
  if (guest && dbOn()) {
    // never someone else's lead (an id from elsewhere)
    const [old] = await leadsDb()`select staff_user_id from leads where id = ${l.id}`.catch(() => [] as any[]);
    if (old && old.staff_user_id != null && Number(old.staff_user_id) !== who!.uid) return json({ error: 'Not allowed.' }, 403);
  }
  // a staff member's details are never a lead (FEATURE_SHOWROOMS=1; the device turns on staff mode instead)
  // (a Client's own lead is: they are in the team list only to sign in, and their uploads need the lead)
  // was: if (showroomsOn() && dbOn() && await staffMatch(...)) return ...
  if (!(self && l.email === self) && showroomsOn() && dbOn() && await staffMatch(leadsDb(), l, (body as { showroom?: unknown })?.showroom).catch(() => null)) return json({ ok: true, stored: true, staff: true });
  try {
    if (dbOn()) {
      await saveLead(leadsDb(), l);
      // a signed-in showroom staff member (Google, api/auth.ts) owns the lead they saved; an existing owner is kept
      const staff = readStaff(req);
      if (staff?.uid) await tagLeadStaff(leadsDb(), l.id, staff.uid).catch((e: Error) => console.error('lead staff tag:', e.message));
      // GUEST ACCESS: where the lead came from (migration 020; quiet before it): 'Live demo QR', and the link's ?src= (e.g. qr)
      if (guest) {
        const ref = typeof (body as { ref?: unknown })?.ref === 'string' && /^[a-z0-9_-]{1,20}$/i.test((body as { ref: string }).ref) ? (body as { ref: string }).ref.toLowerCase() : null;
        await leadsDb()`update leads set source = 'Live demo QR', ref = coalesce(${ref}, ref) where id = ${l.id}`.catch((e: any) => { if (e?.code !== '42703') console.error('lead source:', e.message); });
      }
      // the showroom link the visitor came through (FEATURE_SHOWROOMS=1 only)
      if (showroomsOn()) await tagLead(leadsDb(), l.id, (body as { showroom?: unknown })?.showroom).catch((e: Error) => console.error('lead showroom tag:', e.message));
    }
    else if (sheetOn()) await sheet({ op: 'save', lead: l });
    else if (localMode()) await saveLocal(l);
    else return json({ ok: true, stored: false }, 202);
  } catch (e) {
    console.error('lead not stored:', (e as Error).message);
    return json({ ok: true, stored: false }, 202);
  }
  return json({ ok: true, stored: true });
}
