// Client rooms: save a photo (original untouched + upright work copy), tag it, keep zones. Used by api/rooms.ts.
// Files go to the image server under clients/<leadId>/rooms/<roomId>/; the database keeps one `images` row per file.
import { createHash, createHmac } from 'node:crypto';
import sharp from 'sharp';

export const ROOM_TYPES = ['living_room', 'bedroom', 'kitchen', 'bathroom', 'dining_room', 'balcony', 'other'];
export const WORK_PX = 2048;                       // long side of the copy the AI receives (same as the test environment)
export const MAX_UPLOAD = 20 * 1024 * 1024;
const FORMATS = { jpeg: 'jpg', png: 'png', webp: 'webp' };

export const hashToken = (t) => createHash('sha256').update(String(t)).digest('hex');

/**
 * The secret that opens one room. Derived from the room id with a server-side key, so the server can hand it out again
 * when a returning visitor proves who they are (db/history.mjs); nothing but its hash is stored.
 * Key: ROOM_TOKEN_SECRET, or (when not set) derived from DATABASE_URL, which only the server knows.
 */
const tokenKey = () => process.env.ROOM_TOKEN_SECRET || createHash('sha256').update('room-token:' + (process.env.DATABASE_URL ?? '')).digest('hex');
export const roomToken = (roomId) => createHmac('sha256', tokenKey()).update(String(roomId)).digest('base64url');

/** Check the bytes really are a JPG/PNG/WebP, and make the upright 2048 px JPEG copy (EXIF removed). */
export async function prepare(buf) {
  if (buf.length > MAX_UPLOAD) throw new Error('The photo is larger than 20 MB.');
  let meta;
  try { meta = await sharp(buf, { limitInputPixels: 200e6 }).metadata(); } catch { throw new Error('That file is not a readable image.'); }
  const ext = FORMATS[meta.format ?? ''];
  if (!ext) throw new Error('Use a JPG, PNG or WebP photo.');
  if ((meta.width ?? 0) < 400 || (meta.height ?? 0) < 300) throw new Error('The photo is too small (at least 400 x 300 px).');
  const work = await sharp(buf, { limitInputPixels: 200e6 }).rotate().resize(WORK_PX, WORK_PX, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
  return { ext, work: work.data, width: work.info.width, height: work.info.height };
}

export async function addImage(sql, store, key, body, kind, extra = {}) {
  await store.put(key, body);
  const [r] = await sql`insert into images (storage_key, kind, status, width, height, bytes, version, model, prompt)
    values (${key}, ${kind}, 'approved', ${extra.width ?? null}, ${extra.height ?? null}, ${body.length}, ${String(Date.now())}, ${extra.model ?? null}, ${extra.prompt ?? null}) returning id`;
  return r.id;
}

/** Store the photos and the room row. Returns the room plus the secret token (shown once; only its hash is kept). */
export async function createRoom(sql, store, { clientId, source, demoRoom, roomType, tagSource, original, originalExt, work, width, height, zones = [] }) {
  const [lead] = await sql`select id from leads where id = ${clientId} and deleted_at is null`;
  if (!lead) throw Object.assign(new Error('Unknown visitor. Save your details first.'), { status: 404 });
  const id = (await sql`select gen_random_uuid() as id`)[0].id;
  const base = `clients/${clientId}/rooms/${id}`;
  const token = roomToken(id);
  const origId = await addImage(sql, store, `${base}/original.${originalExt}`, original, 'original', { width, height });
  const workId = await addImage(sql, store, `${base}/work.jpg`, work, 'room', { width, height });
  await sql`insert into client_rooms (id, client_id, token_hash, source, demo_room, room_type, tag_source, original_image_id, work_image_id, width, height)
    values (${id}, ${clientId}, ${hashToken(token)}, ${source}, ${demoRoom ?? null}, ${roomType ?? null}, ${tagSource}, ${origId}, ${workId}, ${width}, ${height})`;
  for (const z of zones) {
    const maskId = z.mask ? await addImage(sql, store, `${base}/masks/${z.id}.png`, z.mask, 'mask', { width, height }) : null;
    await sql`insert into room_zones (room_id, zone, label, mask_image_id, bbox, source, object_key) values (${id}, ${z.zone}, ${z.label ?? null}, ${maskId}, ${z.bbox ?? null}, ${z.source ?? 'demo'}, ${z.id ?? null})`;
  }
  return { id, token };
}

const view = (store, r) => ({
  id: r.id, clientId: r.client_id, source: r.source, demoRoom: r.demo_room, roomType: r.room_type, tagSource: r.tag_source,
  width: r.width, height: r.height, createdAt: r.created_at, workImageId: r.work_image_id ?? null,
  originalUrl: r.original_key && store.url(r.original_key), workUrl: r.work_key && store.url(r.work_key),
  zones: r.zones ?? [],
});

const select = (sql, where) => sql`
  select r.*, o.storage_key as original_key, w.storage_key as work_key,
    coalesce((select json_agg(json_build_object('id', z.id, 'zone', z.zone, 'label', z.label, 'bbox', z.bbox, 'source', z.source, 'objectKey', z.object_key) order by z.created_at)
              from room_zones z where z.room_id = r.id), '[]') as zones
  from client_rooms r
  left join images o on o.id = r.original_image_id
  left join images w on w.id = r.work_image_id
  where ${where} order by r.created_at desc`;

/** One room, only when the token matches. */
export async function getRoom(sql, store, id, token) {
  if (!/^[0-9a-f-]{36}$/.test(id) || !token) return null;
  const [r] = await select(sql, sql`r.id = ${id} and r.token_hash = ${hashToken(token)}`);
  return r ? view(store, r) : null;
}

export async function setTag(sql, store, id, token, roomType) {
  if (!ROOM_TYPES.includes(roomType)) throw new Error('Unknown room type.');
  const done = await sql`update client_rooms set room_type = ${roomType}, tag_source = 'client'
    where id = ${id} and token_hash = ${hashToken(token)} returning id`;
  return done.length ? getRoom(sql, store, id, token) : null;
}

/** Auto-tag after upload; never overwrites a tag the client has already set. */
export async function setAutoTag(sql, id, roomType) {
  await sql`update client_rooms set room_type = ${roomType}, tag_source = 'auto' where id = ${id} and tag_source = 'none'`;
}

/** Replace a room's auto-detected zones (demo and client zones are kept). */
export async function saveAutoZones(sql, store, roomId, clientId, zones, width, height) {
  const base = `clients/${clientId}/rooms/${roomId}`;
  const stamp = Date.now();
  const rows = [];
  for (const z of zones) {
    const maskId = await addImage(sql, store, `${base}/masks/${z.id}-${stamp}.png`, z.mask, 'mask', { width, height });
    rows.push({ zone: z.zone, label: z.label, mask_image_id: maskId, bbox: z.bbox });
  }
  await sql`delete from room_zones where room_id = ${roomId} and source = 'auto'`;
  for (const r of rows) await sql`insert into room_zones (room_id, zone, label, mask_image_id, bbox, source) values (${roomId}, ${r.zone}, ${r.label}, ${r.mask_image_id}, ${r.bbox}, 'auto')`;
  return rows.length;
}

/** Rooms of a returning visitor: every lead with this phone AND email (both must match), newest first, at most 50. */
export async function roomsForVisitor(sql, store, phone, email) {
  // hidden compare copies (migration 016, client_rooms.compare_of) are never listed; before 016 the column is not there yet
  const who = sql`r.client_id in (select id from leads where phone = ${phone} and lower(email) = ${email.toLowerCase()} and deleted_at is null)`;
  // was: const rows = await select(sql, who);
  const rows = await select(sql, sql`${who} and r.compare_of is null`).catch((e) => { if (e?.code === '42703') return select(sql, who); throw e; });
  return rows.slice(0, 50).map((r) => ({ ...view(store, r), token: roomToken(r.id) }));
}

/** Rooms of these lead ids (a staff member's visitors, db/staffUsers.mjs), same shape + key as roomsForVisitor; no compare copies. */
export async function roomsForLeads(sql, store, leadIds) {
  const ids = (leadIds ?? []).filter((x) => typeof x === 'string').slice(0, 500);
  if (!ids.length) return [];
  const who = sql`r.client_id in ${sql(ids)}`;
  const rows = await select(sql, sql`${who} and r.compare_of is null`).catch((e) => { if (e?.code === '42703') return select(sql, who); throw e; });
  return rows.map((r) => ({ ...view(store, r), token: roomToken(r.id) }));
}

/** Save a part the visitor drew on their own photo as a zone of the room. Returns its id. */
export async function addClientZone(sql, store, room, { label, png, bbox }) {
  const id = (await sql`select gen_random_uuid() as id`)[0].id;
  const maskId = await addImage(sql, store, `clients/${room.clientId}/rooms/${room.id}/masks/${id}.png`, png, 'mask', { width: room.width, height: room.height });
  await sql`insert into room_zones (id, room_id, zone, label, mask_image_id, bbox, source) values (${id}, ${room.id}, 'area', ${label}, ${maskId}, ${bbox}, 'client')`;
  return id;
}
