// POST /api/history {phone, email}: the visitor's earlier rooms and pictures (see db/history.mjs for the security note).
// Each room comes with its key (token) and a generations list; the screen can open it like a room made today.
import { connect } from '../db/client.mjs';
import { storage } from '../db/storage.mjs';
import { readStaff } from '../db/staffSession.mjs';
import { findHistory, designsForVisitor, cleanPhone, phoneOk, emailOk } from '../db/history.mjs';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
let pool: any;
const tries = new Map<string, { n: number; t: number }>();

// guessing someone's phone + email must be slow: per address and per phone number
function tooMany(key: string, max: number, windowMs: number): boolean {
  const now = Date.now(), h = tries.get(key);
  if (!h || now - h.t > windowMs) { tries.set(key, { n: 1, t: now }); return false; }
  return ++h.n > max;
}

export async function POST(req: Request): Promise<Response> {
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'Send JSON.' }, 415);
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return json({ error: 'Not allowed.' }, 403);
  // GUEST ACCESS: a guest sees only their own work (GET /api/auth/history, by their user id), never a phone + email lookup
  if (readStaff(req)?.role === 'guest') return json({ error: 'Your History is in your account.' }, 403);
  const body: any = await req.json().catch(() => null);
  const phone = cleanPhone(body?.phone), email = String(body?.email ?? '').trim();
  if (!phoneOk(phone) || !emailOk(email)) return json({ error: 'Enter a valid mobile number and email.' }, 400);
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0];
  // a signed-in showroom staff member (api/auth.ts) re-opens the same visitor many times a day: 8 an hour hid a returning
  // visitor's History ("No earlier work yet") during a busy hour. Visitors on their own keep the low limit.
  // was: if (tooMany('ip:' + ip, 120, 10 * 60_000) || tooMany('ph:' + phone, 8, 60 * 60_000)) return ...
  const perPhone = readStaff(req)?.uid ? 60 : 8;
  if (tooMany('ip:' + ip, 120, 10 * 60_000) || tooMany('ph:' + phone, perPhone, 60 * 60_000)) return json({ error: 'Too many tries. Please wait a while.' }, 429);
  if (tries.size > 5000) tries.clear();
  if (!process.env.DATABASE_URL) return json({ rooms: [], designs: [] });   // no database here: no earlier work (not an error)
  try {
    pool ??= connect();
    const rooms = await findHistory(pool, storage(), phone, email);
    // the quick-preview versions synced from the device (designs table): History lists them too, also when the photo never
    // reached our server. A failure here never hides the rooms.
    const designs = await designsForVisitor(pool, phone, email).catch((e: any) => { console.error('history designs:', e?.message); return []; });
    // an empty list (not an error) when nothing matches, so a first visit logs nothing in the browser; same answer for an unknown number and a wrong email
    // was: return json({ rooms });
    return json({ rooms, designs });
  } catch (e: any) {
    console.error('history:', e?.message);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}
