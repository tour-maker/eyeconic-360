// Compare sets: the visitor picked up to 3 options in one category, Generate made one AI picture per option (the
// client sends the usual POST /api/generate calls), and this keeps which pictures were compared and which one was kept.
// The room is identified exactly like api/generate.ts: roomId + the room's secret token (header x-room-token; the body
// field roomToken is accepted too). A wrong token or another visitor's room = 404 "Room not found."
//   POST /api/compare       {roomId, category, items:[{generationId, label, price?, choice?, imageUrl?}]} -> {ok, id}
//                           same room + same pictures again = the same id (the set is refreshed, never duplicated)
//   POST /api/compare/keep  {id?, roomId, generationId, version}                       -> {ok, version, generationId}
//                           a hidden copy's picture becomes the next version (V-n) of the room (migration 016)
//   POST /api/compare/run   {roomId, selections, customText?, provider?, quick?, base?}  -> 202 {generation}
//                           ONE compare picture: the server makes a hidden copy of the room (client_rooms.compare_of)
//                           and runs the unchanged engine (db/generate.mjs startGeneration) on it, so the studio's
//                           3 calls run at the same time (the engine makes one picture per room at a time). Each call
//                           counts against the visitor's hourly limit and the daily budget on its own. Poll the
//                           picture with GET /api/generate/<id> and the same room key.
// Without DATABASE_URL (a laptop, a static copy) nothing is kept: {ok:true, id:null}; the device keeps its own copy.
// Without the compare_sets table (migration 015 not run yet) the same quiet answer.
import { connect } from '../db/client.mjs';
import { storage } from '../db/storage.mjs';
import { getRoom } from '../db/rooms.mjs';
// was: import { saveCompare, keepCompare } from '../db/compare.mjs';
import { saveCompare, keepCompare, makeCopy, onCopy } from '../db/compare.mjs';
import { startGeneration } from '../db/generate.mjs';
import { readStaff } from '../db/staffSession.mjs';
import { checkImageQuota, tagGeneratedBy, withPicture } from '../db/staffUsers.mjs';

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
  // staff session required (showroom): a shared design link (?s=1) only views, it never makes or keeps pictures
  const staff = readStaff(req);
  if (!staff) return json({ error: 'Please sign in.' }, 401);
  const g = guard(req); if (g) return g;
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'Send JSON.' }, 415);
  // /api/compare/keep, or /api/compare?action=keep (a host that routes only the file's own path, like Vercel)
  // was: const what = sub(req)[0] ?? (new URL(req.url).searchParams.get('action') === 'keep' ? 'keep' : undefined);
  const action = new URL(req.url).searchParams.get('action');
  const what = sub(req)[0] ?? (action === 'keep' || action === 'run' ? action : undefined);
  if (what && what !== 'keep' && what !== 'run') return json({ error: 'Not found.' }, 404);
  const body: any = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Send JSON.' }, 400);
  if (what === 'run' && !process.env.DATABASE_URL) return json({ error: 'AI pictures are not set up on this server.' }, 503);
  // DISABLED: Interior Design Style — a whole-room theme (selections[0].restyle) is refused here too, as in api/generate.ts
  if (what === 'run' && Array.isArray(body.selections) && body.selections[0]?.restyle) return json({ error: 'That theme is not available.' }, 400);
  if (!process.env.DATABASE_URL) return json({ ok: true, id: null });   // nothing to keep it in: the device keeps its copy
  try {
    const sql = db();
    const token = req.headers.get('x-room-token') || (typeof body.roomToken === 'string' ? body.roomToken : '');
    const room = await getRoom(sql, storage(), String(body.roomId ?? ''), token);
    if (!room) return json({ error: 'Room not found.' }, 404);
    if (what === 'run') {
      // GUEST ACCESS: every picture of a compare counts; check + start + tag one at a time per person (see api/generate.ts)
      // was: await checkImageQuota(sql, staff);
      return await withPicture(sql, staff, async () => {
        const base = Number.isInteger(body.base) ? body.base : undefined;
        const copy = await makeCopy(sql, storage(), room, token, getRoom, base);
        if (!copy.room) return json({ error: 'Something went wrong. Please try again.' }, 500);
        const { _job, ...gen } = await startGeneration(sql, storage(), copy.room, { selections: onCopy(body.selections, copy.zoneMap), customText: body.customText,
          provider: typeof body.provider === 'string' ? body.provider : undefined, quick: body.quick, base, showroom: body.showroom });
        await tagGeneratedBy(sql, gen.id, staff.uid);
        return json({ generation: gen }, 202);
      });
    }
    if (what === 'keep') {
      // was: const ok = await keepCompare(...); return ok ? json({ ok: true }) : json({ error: 'Not found.' }, 404);
      const kept = await keepCompare(sql, room, { id: body.id, generationId: body.generationId, version: body.version });
      return kept ? json({ ok: true, ...kept }) : json({ error: 'Not found.' }, 404);
    }
    return json({ ok: true, id: await saveCompare(sql, room, { category: body.category, items: body.items }) });
  } catch (e: any) {
    if (noTable(e)) return json({ ok: true, id: null });                  // migration 015 not run yet: quiet
    if (e?.status) return json({ error: e.message, ...(e?.code && typeof e.code === 'string' && !/^\d/.test(e.code) ? { code: e.code } : {}) }, e.status);
    console.error('compare:', e?.message);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}
