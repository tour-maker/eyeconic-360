// Staff recognition for the visitor app's staff mode (new visitor, finish visit). Vercel function; also in server.ts and Vite dev.
// Only with FEATURE_SHOWROOMS=1 and a database (people live in admin_users, migration 013); otherwise nobody is staff.
//   POST {phone, email, showroom?} -> {staff: true, name, role} | {staff: false}
//        A staff / admin / super admin of that workspace (super: any). Their details are never saved as a lead.
//   GET  ?hashes=1&showroom=<slug> (or /api/staff/hashes) -> {salt, hashes}: salted sha256 of the phones/emails of that
//        workspace's people, so a device can recognise staff offline without keeping their plain phone/email.
// Staff mode only shows staff buttons on that device; it opens no data. At most 120 checks a minute per IP.
import { connect } from '../db/client.mjs';
import { showroomsOn, staffHashes, staffMatch } from '../db/showrooms.mjs';

const MAX = 120;              // a whole stand can share one address
const WINDOW_MS = 60e3;
const tries = new Map<string, number[]>();   // ip -> times of checks (in this process)
let pool: any;
const db = () => (pool ??= connect());
const on = () => showroomsOn() && !!process.env.DATABASE_URL;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const ipOf = (req: Request) => req.headers.get('x-real-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (!on()) return json({ salt: null, hashes: [] });
  try { return json(await staffHashes(db(), url.searchParams.get('showroom'))); }
  catch (e) { console.error('staff hashes:', (e as Error).message); return json({ error: 'Could not read the staff list.' }, 502); }
}

export async function POST(req: Request): Promise<Response> {
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'Send JSON.' }, 415);
  if (!on()) return json({ staff: false });
  const ip = ipOf(req), now = Date.now();
  const list = (tries.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= MAX) return json({ error: 'Too many checks. Try again in a few minutes.', code: 'limit' }, 429);
  list.push(now); tries.set(ip, list);
  if (tries.size > 5000) for (const [k, v] of tries) if (!v.some((t) => now - t < WINDOW_MS)) tries.delete(k);
  const b = (await req.json().catch(() => ({}))) as { phone?: unknown; email?: unknown; showroom?: unknown };
  try {
    const m = await staffMatch(db(), { phone: typeof b.phone === 'string' ? b.phone : '', email: typeof b.email === 'string' ? b.email : '' }, b.showroom);
    return json(m ? { staff: true, name: m.name, role: m.role } : { staff: false });
  } catch (e) { console.error('staff check:', (e as Error).message); return json({ error: 'Could not check.' }, 502); }
}
