// AI pictures for a room. The visitor's room token (x-room-token) is needed for everything except the model list.
//   GET  /api/generate/providers     -> models for the dropdown, default first, and on: the admin's "AI previews" switch (default off)
//   POST /api/generate               {roomId, selections:[{zoneId, variantId, colourId?}], customText?, provider?, quick?} -> 202 {generation} at once
//                                    quick = the studio's quick preview (JPEG data URL), used for any part the AI could not do
//   GET  /api/generate/themes?room=<demo room>&size=<Small|Medium|Large>  -> {pictures:{"<theme>|<budget>":{url,thumb}}}
//                                    the shared theme pictures made so far (demo rooms only, no token)
//   GET  /api/generate/<id>          -> status (queued / running / done / failed) and resultUrl when done; poll every 3 s
//   GET  /api/generate?roomId=<id>   -> every version of that room, newest first
import { connect } from '../db/client.mjs';
import { storage } from '../db/storage.mjs';
import { getRoom, hashToken } from '../db/rooms.mjs';
import { startGeneration, getGeneration, listGenerations } from '../db/generate.mjs';
import { available, aiSettings } from '../db/providers/index.mjs';
import { readStaff } from '../db/staffSession.mjs';
import { checkImageQuota, tagGeneratedBy, withPicture } from '../db/staffUsers.mjs';   // staff session required (showroom)
// DISABLED: Interior Design Style — theme picture list (GET /api/generate/themes) is off
// import { listThemes } from '../db/themeCache.mjs';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
let pool: any;
const db = () => (pool ??= connect());
const hits = new Map<string, { n: number; t: number }>();
const tokenOf = (req: Request) => req.headers.get('x-room-token') ?? '';

function guard(req: Request): Response | null {
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return json({ error: 'Not allowed.' }, 403);
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0];
  const now = Date.now(), h = hits.get(ip);
  if (!h || now - h.t > 60_000) hits.set(ip, { n: 1, t: now });
  else if (++h.n > 120) return json({ error: 'Too many requests.' }, 429); // polling is frequent
  if (hits.size > 5000) hits.clear();
  return null;
}
const fail = (e: any) => { console.error('generate:', e?.message); return json({ error: e?.status ? e.message : 'Something went wrong. Please try again.', ...(e?.code ? { code: e.code } : {}) }, e?.status || 500); };
const sub = (req: Request) => new URL(req.url).pathname.replace(/^\/api\/generate\/?/, '').split('/').filter(Boolean);

// without DATABASE_URL (a laptop, a static copy) there is no AI here: say so calmly, the studio uses its instant preview
const off = () => !process.env.DATABASE_URL;

export async function GET(req: Request): Promise<Response> {
  const g = guard(req); if (g) return g;
  const [id] = sub(req);
  // DISABLED: Interior Design Style — was: if (off() && id === 'themes') return json({ pictures: {} });
  if (id === 'themes') return json({ error: 'Not found.' }, 404);
  if (off()) return id === 'providers' ? json({ providers: [], ready: false, on: false }) : json({ error: 'AI pictures are not set up on this server.' }, 503);
  try {
    if (id === 'providers') {
      const [list, s] = await Promise.all([available(db()), aiSettings(db())]);
      return json({ providers: list, on: s.pipeline && list.length > 0 });
    }
    /* DISABLED: Interior Design Style
    if (id === 'themes') {
      const q = new URL(req.url).searchParams;
      return json({ pictures: await listThemes(db(), storage(), q.get('room') ?? '', q.get('size') ?? '') });
    }
    */
    if (id) {
      const gen = await getGeneration(db(), storage(), id, tokenOf(req), hashToken);
      return gen ? json({ generation: gen }) : json({ error: 'Not found.' }, 404);
    }
    const roomId = new URL(req.url).searchParams.get('roomId') ?? '';
    return json({ generations: await listGenerations(db(), storage(), roomId, tokenOf(req), hashToken) });
  } catch (e) { return fail(e); }
}

export async function POST(req: Request): Promise<Response> {
  const staff = readStaff(req);
  if (!staff) return json({ error: 'Please sign in.' }, 401);   // staff session required (showroom)
  const g = guard(req); if (g) return g;
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'Send JSON.' }, 415);
  if (off()) return json({ error: 'AI pictures are not set up on this server.' }, 503);
  const body: any = await req.json().catch(() => null);
  // DISABLED: Interior Design Style — a whole-room theme redesign (selections[0].restyle, db/restyle.mjs) is refused
  if (Array.isArray(body?.selections) && body.selections[0]?.restyle) return json({ error: 'That theme is not available.' }, 400);
  try {
    const sql = db(), store = storage();
    // GUEST ACCESS: the limit is checked and the picture reserved one at a time per person (withPicture), so parallel requests
    // can't pass it together; the start itself still runs in parallel
    // was: await checkImageQuota(sql, staff);
    const room = await getRoom(sql, store, String(body?.roomId ?? ''), tokenOf(req));
    if (!room) return json({ error: 'Room not found.' }, 404);
    return await withPicture(sql, staff, async () => {
      const { _job, ...gen } = await startGeneration(sql, store, room, { selections: body?.selections, customText: body?.customText, provider: typeof body?.provider === 'string' ? body.provider : undefined, quick: body?.quick, base: body?.base, showroom: body?.showroom });
      await tagGeneratedBy(sql, gen.id, staff.uid);
      return json({ generation: gen }, 202);
    });
  } catch (e) { return fail(e); }
}
