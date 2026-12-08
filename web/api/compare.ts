// Compare sets: the visitor picked up to 3 options in one category, Generate made one AI picture per option (the
// client sends the usual POST /api/generate calls), and this keeps which pictures were compared and which one was kept.
// The room is identified exactly like api/generate.ts: roomId + the room's secret token (header x-room-token; the body
// field roomToken is accepted too). A wrong token or another visitor's room = 404 "Room not found."
//   POST /api/compare       {roomId, category, items:[{generationId, label, price?, choice?, imageUrl?}]} -> {ok, id}
//                           same room + same pictures again = the same id (the set is refreshed, never duplicated)
//   POST /api/compare/keep  {id, roomId, generationId, version}                                         -> {ok}
// Without DATABASE_URL (a laptop, a static copy) nothing is kept: {ok:true, id:null}; the device keeps its own copy.
// Without the compare_sets table (migration 015 not run yet) the same quiet answer.
import { connect } from '../db/client.mjs';
import { storage } from '../db/storage.mjs';
import { getRoom } from '../db/rooms.mjs';
import { saveCompare, keepCompare } from '../db/compare.mjs';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
let pool: any;
const db = () => (pool ??= connect());
const hits = new Map<string, { n: number; t: number }>();

function guard(req: Request): Response | null {
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return json({ error: 'Not allowed.' }, 403);
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0];
  const now = Date.now(), h = hits.get(ip);
  if (!h || now - h.t > 60_000) hits.set(ip, { n: 1, t: now });
  else if (++h.n > 60) return json({ error: 'Too many requests.' }, 429);
  if (hits.size > 5000) hits.clear();
  return null;
}
const sub = (req: Request) => new URL(req.url).pathname.replace(/^\/api\/compare\/?/, '').split('/').filter(Boolean);
const noTable = (e: any) => e?.code === '42P01' || /compare_sets/.test(String(e?.message ?? ''));

export async function POST(req: Request): Promise<Response> {
  const g = guard(req); if (g) return g;
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'Send JSON.' }, 415);
  // /api/compare/keep, or /api/compare?action=keep (a host that routes only the file's own path, like Vercel)
  const what = sub(req)[0] ?? (new URL(req.url).searchParams.get('action') === 'keep' ? 'keep' : undefined);
  if (what && what !== 'keep') return json({ error: 'Not found.' }, 404);
  const body: any = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Send JSON.' }, 400);
  if (!process.env.DATABASE_URL) return json({ ok: true, id: null });   // nothing to keep it in: the device keeps its copy
  try {
    const sql = db();
    const token = req.headers.get('x-room-token') || (typeof body.roomToken === 'string' ? body.roomToken : '');
    const room = await getRoom(sql, storage(), String(body.roomId ?? ''), token);
    if (!room) return json({ error: 'Room not found.' }, 404);
    if (what === 'keep') {
      const ok = await keepCompare(sql, room, { id: body.id, generationId: body.generationId, version: body.version });
      return ok ? json({ ok: true }) : json({ error: 'Not found.' }, 404);
    }
    return json({ ok: true, id: await saveCompare(sql, room, { category: body.category, items: body.items }) });
  } catch (e: any) {
    if (noTable(e)) return json({ ok: true, id: null });                  // migration 015 not run yet: quiet
    if (e?.status) return json({ error: e.message }, e.status);
    console.error('compare:', e?.message);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}
