// Client rooms. Public, so everything is checked and limited. The visitor's id (lead id) owns the room; the secret
// token returned at creation (kept on the visitor's device) is needed for every later call.
//   POST  /api/rooms        multipart: leadId, file (JPG/PNG/WebP, 20 MB), roomType? -> saves original + work copy, tags the room
//   POST  /api/rooms/demo   JSON {leadId, demoRoom}                                  -> copies a predefined room as the visitor's own
//   GET   /api/rooms/<id>   header x-room-token                                      -> room, tag, zones, photo URLs
//   PATCH /api/rooms/<id>   header x-room-token, JSON {roomType}                     -> the visitor corrects the tag
//   POST  /api/rooms/<id>/zones   header x-room-token, JSON {redo?}                 -> finds the walls, floor, furniture... in an uploaded photo (takes 10-40 s);
//                                 zones that already exist are returned as they are unless redo is true
//   POST  /api/rooms/<id>/prompt  header x-room-token, JSON {selections, customText?} -> the prompt that WOULD be sent (dry run, no model call;
//                                 only when PROMPT_DRY_RUN=1, because it shows our prompt)
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { connect } from '../db/client.mjs';
import { storage } from '../db/storage.mjs';
import { ROOM_TYPES, MAX_UPLOAD, prepare, createRoom, getRoom, setTag, saveAutoZones } from '../db/rooms.mjs';
import { detect } from '../db/zones.mjs';
import { tagRoom } from '../db/tagger.mjs';
import { resolveSelections } from '../db/selections.mjs';
import { buildPrompt } from '../db/prompt.mjs';
import { readStaff } from '../db/staffSession.mjs';
import { tagRoomStaff } from '../db/staffUsers.mjs';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const LEAD_ID = /^s_[0-9]{8}_[a-z0-9]{3,10}$/;
export const DEMO_TYPE: Record<string, string> = { living: 'living_room', kitchen: 'kitchen', bedroom: 'bedroom', bathroom: 'bathroom', dining: 'dining_room' };
const demoDir = () => resolve(process.cwd(), 'public', 'studio', 'rooms');

let pool: any;
const db = () => (pool ??= connect());
const hits = new Map<string, { n: number; t: number }>();

function guard(req: Request): Response | null {
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return json({ error: 'Not allowed.' }, 403);
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0];
  const now = Date.now(), h = hits.get(ip);
  if (!h || now - h.t > 60_000) hits.set(ip, { n: 1, t: now });
  else if (++h.n > 30) return json({ error: 'Too many requests.' }, 429);
  if (hits.size > 5000) hits.clear();
  return null;
}

const sub = (req: Request) => new URL(req.url).pathname.replace(/^\/api\/rooms\/?/, '').split('/').filter(Boolean);
const fail = (e: any) => { console.error('rooms:', e?.message); return json({ error: e?.status ? e.message : 'Could not save the room.' }, e?.status || 500); };

export async function POST(req: Request): Promise<Response> {
  // staff session required (showroom): uploads, outlines and dry runs are staff-only; GET reads stay open
  if (!readStaff(req)) return json({ error: 'Please sign in.' }, 401);
  const g = guard(req); if (g) return g;
  if (!process.env.DATABASE_URL) return json({ error: 'Saving rooms is not set up on this server.' }, 503); // the studio works without it
  const [what, action] = sub(req);
  try {
    // DISABLED: Demo Room — POST /api/rooms/demo (copy a predefined room for the visitor) is off
    // if (what === 'demo') return await demo(req);
    if (what === 'demo') return json({ error: 'Demo areas are turned off.' }, 404);
    if (what && action === 'zones') return await zones(req, what);
    if (what && action === 'prompt') return await dryRun(req, what);
    if (what) return json({ error: 'Not found.' }, 404);
    return await upload(req);
  } catch (e: any) {
    // image problems are the visitor's to fix; anything else is ours
    if (/image|photo|JPG/.test(e?.message ?? '') && !e?.status) return json({ error: e.message }, 400);
    return fail(e);
  }
}

async function upload(req: Request): Promise<Response> {
  if (!(req.headers.get('content-type') || '').includes('multipart/form-data')) return json({ error: 'Send the photo as a form upload.' }, 415);
  const form = await req.formData();
  const clientId = String(form.get('leadId') ?? '');
  const file = form.get('file');
  if (!LEAD_ID.test(clientId)) return json({ error: 'Bad visitor id.' }, 400);
  if (!(file instanceof File)) return json({ error: 'No photo sent.' }, 400);
  if (file.size > MAX_UPLOAD) return json({ error: 'The photo is larger than 20 MB.' }, 413);
  const original = Buffer.from(await file.arrayBuffer());
  const p = await prepare(original);
  const chosen = String(form.get('roomType') ?? '');
  const auto = ROOM_TYPES.includes(chosen) ? null : await tagRoom(p.work);
  const roomType = ROOM_TYPES.includes(chosen) ? chosen : auto;
  const store = storage(), sql = db();
  const { id, token } = await createRoom(sql, store, {
    clientId, source: 'upload', roomType, tagSource: ROOM_TYPES.includes(chosen) ? 'client' : auto ? 'auto' : 'none',
    original, originalExt: p.ext, work: p.work, width: p.width, height: p.height,
  });
  // made by a signed-in showroom staff member (api/auth.ts): their room (and, by the trigger of migration 017, its versions)
  const staff = readStaff(req);
  if (staff?.uid) await tagRoomStaff(sql, id, staff.uid).catch((e: Error) => console.error('room staff tag:', e.message));
  return json({ ok: true, token, room: await getRoom(sql, store, id, token), needsTag: !roomType }, 201);
}

async function zones(req: Request, id: string): Promise<Response> {
  const body: any = await req.json().catch(() => ({}));
  const sql = db(), store = storage();
  const room = await getRoom(sql, store, id, req.headers.get('x-room-token') ?? '');
  if (!room) return json({ error: 'Room not found.' }, 404);
  if (room.zones.length && !body?.redo) return json({ room, detected: false });
  if (!room.workUrl) return json({ error: 'Room has no photo.' }, 400);
  const res = await fetch(room.workUrl, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error('could not read the room photo');
  const found = await detect(Buffer.from(await res.arrayBuffer()), room.width, room.height);
  if (!found.length) return json({ error: 'We could not find any parts to change in this photo. Try a clearer photo of the whole room.' }, 422);
  await saveAutoZones(sql, store, id, room.clientId, found, room.width, room.height);
  return json({ room: await getRoom(sql, store, id, req.headers.get('x-room-token') ?? ''), detected: true });
}

async function dryRun(req: Request, id: string): Promise<Response> {
  if (process.env.PROMPT_DRY_RUN !== '1') return json({ error: 'Not found.' }, 404);
  const body: any = await req.json().catch(() => null);
  const sql = db(), store = storage();
  const room = await getRoom(sql, store, id, req.headers.get('x-room-token') ?? '');
  if (!room) return json({ error: 'Room not found.' }, 404);
  const edits = await resolveSelections(sql, room, body?.selections);
  const out = buildPrompt({ roomType: room.roomType, edits, customText: body?.customText });
  return json({ prompt: out.prompt, lines: out.lines, referenceUrls: out.refs.map((k) => store.url(k)), roomUrl: room.workUrl });
}

async function demo(req: Request): Promise<Response> {
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'Send JSON.' }, 415);
  const body: any = await req.json().catch(() => null);
  const clientId = String(body?.leadId ?? ''), demoRoom = String(body?.demoRoom ?? '');
  if (!LEAD_ID.test(clientId)) return json({ error: 'Bad visitor id.' }, 400);
  const list: { id: string }[] = JSON.parse(await readFile(resolve(demoDir(), 'index.json'), 'utf8'));
  if (!/^[a-z0-9-]+$/.test(demoRoom) || !list.some((r) => r.id === demoRoom)) return json({ error: 'Unknown demo area.' }, 404);
  const dir = resolve(demoDir(), demoRoom);
  const meta = JSON.parse(await readFile(resolve(dir, 'room.json'), 'utf8'));
  const original = await readFile(resolve(dir, meta.photo));
  const p = await prepare(original);
  const zones = [];
  for (const o of meta.objects ?? []) {
    zones.push({ id: String(o.id), zone: String(o.type), label: o.label, bbox: o.bbox, source: 'demo' });   // the part's name only, no outline
  }
  const store = storage(), sql = db();
  const { id, token } = await createRoom(sql, store, {
    clientId, source: 'demo', demoRoom, roomType: DEMO_TYPE[demoRoom.split('-')[0]] ?? 'other', tagSource: 'demo',
    original, originalExt: p.ext, work: p.work, width: p.width, height: p.height, zones,
  });
  return json({ ok: true, token, room: await getRoom(sql, store, id, token) }, 201);
}

export async function GET(req: Request): Promise<Response> {
  const g = guard(req); if (g) return g;
  const [id] = sub(req);
  if (!id) return json({ error: 'Not found.' }, 404);
  try {
    const room = await getRoom(db(), storage(), id, req.headers.get('x-room-token') ?? '');
    return room ? json({ room }) : json({ error: 'Room not found.' }, 404);
  } catch (e) { return fail(e); }
}

export async function PATCH(req: Request): Promise<Response> {
  if (!readStaff(req)) return json({ error: 'Please sign in.' }, 401);   // staff session required (showroom)
  const g = guard(req); if (g) return g;
  const [id] = sub(req);
  const body: any = await req.json().catch(() => null);
  if (!id || !ROOM_TYPES.includes(body?.roomType)) return json({ error: 'Pick a room type from the list.' }, 400);
  try {
    const room = await setTag(db(), storage(), id, req.headers.get('x-room-token') ?? '', body.roomType);
    return room ? json({ room }) : json({ error: 'Room not found.' }, 404);
  } catch (e) { return fail(e); }
}
