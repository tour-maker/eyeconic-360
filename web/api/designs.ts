// POST /api/designs: one visitor's design for one room (choices, versions, drawn outlines, room name), sent by the
// device whenever it changed (src/sync.ts). Public, so everything is checked and limited like api/lead.ts.
// Stored in the `designs` table (db/designs.mjs), one row per lead and room; the newest updatedAt wins.
// Without DATABASE_URL nothing is stored: 202 {stored:false} and the design stays on the device.
import { saveDesign } from '../db/designs.mjs';
import { dbOn, leadsDb } from './lead';
import { readStaff } from '../db/staffSession.mjs';
import { tagDesignStaff } from '../db/staffUsers.mjs';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

/** A copy with no pictures (data:/blob: URLs), short strings, short lists and no deep nesting. */
function tidy(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return /^(data|blob):/i.test(v) ? undefined : v.slice(0, 400);
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 10) / 10 : undefined;
  if (typeof v === 'boolean' || v === null) return v;
  if (depth > 6) return undefined;
  if (Array.isArray(v)) return v.slice(0, 400).map((x) => tidy(x, depth + 1)).filter((x) => x !== undefined);
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as object).slice(0, 200)) { const t = tidy(x, depth + 1); if (t !== undefined) out[k.slice(0, 80)] = t; }
    return out;
  }
  return undefined;
}

const hits = new Map<string, { n: number; t: number }>();
export async function POST(req: Request): Promise<Response> {
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'Send JSON.' }, 415);
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return json({ error: 'Not allowed.' }, 403);
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0];
  const h = hits.get(ip);
  const now = Date.now();
  if (!h || now - h.t > 60_000) hits.set(ip, { n: 1, t: now });
  else if (++h.n > 240) return json({ error: 'Too many requests.' }, 429);
  if (hits.size > 5000) hits.clear();
  const raw = await req.text();
  if (raw.length > 200_000) return json({ error: 'Too large.' }, 413);
  let b: any;
  try { b = JSON.parse(raw); } catch { return json({ error: 'Send JSON.' }, 400); }
  const clientId = text(b?.leadId, 40), roomKey = text(b?.roomKey, 60);
  if (!/^s_[0-9]{8}_[a-z0-9]{3,10}$/.test(clientId)) return json({ error: 'Bad id.' }, 400);
  if (!/^[a-z0-9-]{1,60}$/.test(roomKey)) return json({ error: 'Bad room.' }, 400);
  if (typeof b?.updatedAt !== 'string' || Number.isNaN(Date.parse(b.updatedAt))) return json({ error: 'Bad time.' }, 400);
  if (!dbOn()) return json({ ok: true, stored: false }, 202);
  const data = tidy(b?.data && typeof b.data === 'object' ? b.data : {}) as Record<string, unknown>;
  try {
    const r = await saveDesign(leadsDb(), { clientId, roomKey, roomName: text(b?.roomName, 120), data, updatedAt: new Date(b.updatedAt).toISOString() });
    if (r === 'no-lead') return json({ error: 'Unknown visitor.' }, 404);
    if (r === 'deleted') return json({ error: 'This visitor was deleted.' }, 410);
    const staff = readStaff(req);   // a signed-in showroom staff member (api/auth.ts) owns the design they saved
    if (staff?.uid) await tagDesignStaff(leadsDb(), clientId, roomKey, staff.uid).catch((e: Error) => console.error('design staff tag:', e.message));
    return json({ ok: true, stored: true }); // 'old' too: a newer copy is already stored, nothing left to send
  } catch (e) {
    console.error('design not stored:', (e as Error).message);
    return json({ ok: true, stored: false }, 202);
  }
}
