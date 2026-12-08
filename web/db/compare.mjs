// Compare sets (migration 015): the up-to-3 options of one category that Generate made one AI picture each for, and
// which one the visitor kept. Used by api/compare.ts (save / keep), db/history.mjs (visitor History) and
// db/history-admin.mjs (admin Leads timeline). Every reader tolerates a database without the table (migration not run).
import { createHash } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const MAX_ITEMS = 3;
const noTable = (e) => e?.code === '42P01' || /compare_sets.*does not exist|relation .*compare_sets/i.test(String(e?.message ?? ''));
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const iso = (d) => (d ? new Date(d).toISOString() : null);

/** A picture address the client may give (never a data:/blob: URL; those stay on the device). */
const okUrl = (u) => (typeof u === 'string' && u.length <= 1000 && /^(https?:\/\/|\/(?!\/))/i.test(u) ? u : null);

/** A small copy of the studio choice (strings, numbers, booleans; shallow), so a set row stays small. */
function tidyChoice(v, depth = 0) {
  if (typeof v === 'string') return /^(data|blob):/i.test(v) ? undefined : v.slice(0, 200);
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'boolean' || v === null) return v;
  if (depth > 3 || typeof v !== 'object') return undefined;
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => tidyChoice(x, depth + 1)).filter((x) => x !== undefined);
  const out = {};
  for (const [k, x] of Object.entries(v).slice(0, 30)) { const t = tidyChoice(x, depth + 1); if (t !== undefined) out[k.slice(0, 60)] = t; }
  return out;
}

/** Client items -> stored items, or an Error with status 400. */
export function cleanItems(items) {
  if (!Array.isArray(items) || !items.length) throw Object.assign(new Error('Send the options that were compared.'), { status: 400 });
  if (items.length > MAX_ITEMS) throw Object.assign(new Error(`At most ${MAX_ITEMS} options can be compared.`), { status: 400 });
  return items.map((it) => {
    const gid = it?.generationId == null || it.generationId === '' ? null : String(it.generationId);
    if (gid !== null && !UUID.test(gid)) throw Object.assign(new Error('Bad picture id.'), { status: 400 });
    const price = it?.price == null || it.price === '' || !Number.isFinite(Number(it.price)) ? null : Math.round(Number(it.price) * 100) / 100;
    return { generationId: gid, label: text(it?.label, 120) || 'Option', price, choice: tidyChoice(it?.choice) ?? null, imageUrl: okUrl(it?.imageUrl) };
  });
}

/** Same room + same pictures (or, for options without a picture yet, the same labels) = the same set. */
export const setIdOf = (roomId, category, items) =>
  'cs_' + createHash('sha256').update([roomId, category, ...items.map((i) => i.generationId ?? `label:${i.label}`).sort()].join('|')).digest('hex').slice(0, 24);

/**
 * Save (or refresh) the compare set of a room the caller owns (room = getRoom(...) result, so the token was checked).
 * Every generationId must be a picture of this room. Returns the set id.
 */
export async function saveCompare(sql, room, { category, items }) {
  const cat = text(category, 80);
  const list = cleanItems(items);
  const gids = list.map((i) => i.generationId).filter(Boolean);
  if (new Set(gids).size !== gids.length) throw Object.assign(new Error('The same picture is listed twice.'), { status: 400 });
  if (gids.length) {
    // was: const mine = await sql`select id from generations where room_id = ${room.id} and id in ${sql(gids)}`;
    const mine = await sql`select id from generations where room_id in ${sql(await familyOf(sql, room.id))} and id in ${sql(gids)}`;
    if (mine.length !== gids.length) throw Object.assign(new Error('Picture not found.'), { status: 404 });
  }
  const id = setIdOf(room.id, cat, list);
  await sql`insert into compare_sets (id, client_id, room_id, category, items)
    values (${id}, ${room.clientId}, ${room.id}, ${cat}, ${sql.json(list)})
    on conflict (id) do update set items = excluded.items, updated_at = now()`;
  return id;
}

/* DISABLED: keepCompare (set only) — replaced below: "Keep this" now also makes the kept picture the next version of the
   real room (compare copies, migration 016). Was:
/** Mark the kept option. False when the set is not this room's (or does not exist). * /
export async function keepCompare(sql, room, { id, generationId, version }) {
  if (typeof id !== 'string' || !/^cs_[0-9a-f]{24}$/.test(id)) return false;
  const gid = generationId == null || generationId === '' ? null : String(generationId);
  if (gid !== null && !UUID.test(gid)) throw Object.assign(new Error('Bad picture id.'), { status: 400 });
  const v = version == null || version === '' ? null : Number(version);
  if (v !== null && !(Number.isInteger(v) && v >= 0 && v < 10000)) throw Object.assign(new Error('Bad version.'), { status: 400 });
  const [set] = await sql`select items from compare_sets where id = ${id} and room_id = ${room.id}`;
  if (!set) return false;
  if (gid !== null && !(Array.isArray(set.items) ? set.items : []).some((i) => i?.generationId === gid)) throw Object.assign(new Error('That picture was not one of the options.'), { status: 400 });
  await sql`update compare_sets set kept_generation_id = ${gid}, kept_version = ${v}, updated_at = now() where id = ${id} and room_id = ${room.id}`;
  return true;
}

*/
/**
 * "Keep this". generationId = the option's picture (a hidden compare copy's, or the room's own). A copy's picture becomes
 * the next version (V-n) of the real room (once: asking again returns the same version). The set (id, optional) is
 * marked. Returns {version, generationId} of the room's version, or null when nothing matched (wrong room / set).
 */
export async function keepCompare(sql, room, { id, generationId, version }) {
  const gid = generationId == null || generationId === '' ? null : String(generationId);
  if (gid !== null && !UUID.test(gid)) throw Object.assign(new Error('Bad picture id.'), { status: 400 });
  const v = version == null || version === '' ? null : Number(version);
  if (v !== null && !(Number.isInteger(v) && v >= 0 && v < 10000)) throw Object.assign(new Error('Bad version.'), { status: 400 });
  const setId = typeof id === 'string' && /^cs_[0-9a-f]{24}$/.test(id) ? id : null;
  let set = null;
  if (setId) {
    try { [set] = await sql`select items from compare_sets where id = ${setId} and room_id = ${room.id}`; } catch (e) { if (!noTable(e)) throw e; }
    if (set && gid !== null && !(Array.isArray(set.items) ? set.items : []).some((i) => i?.generationId === gid)) throw Object.assign(new Error('That picture was not one of the options.'), { status: 400 });
  }
  const kept = gid ? await promote(sql, room, gid) : null;
  if (!set && !kept) return null;
  if (set) await sql`update compare_sets set kept_generation_id = ${gid}, kept_version = ${v ?? kept?.version ?? null}, updated_at = now() where id = ${setId} and room_id = ${room.id}`;
  return kept ?? { version: null, generationId: gid };
}

/** The room and its hidden compare copies (just the room before migration 016). */
async function familyOf(sql, roomId) {
  try { return [roomId, ...(await sql`select id from client_rooms where compare_of = ${roomId}`).map((r) => r.id)]; }
  catch (e) { if (e?.code === '42703') return [roomId]; throw e; }
}

/** A copy's done picture -> the next version of the real room (cost 0: the copy's call already counted). */
async function promote(sql, room, gid) {
  const [own] = await sql`select id, version from generations where id = ${gid} and room_id = ${room.id}`;
  if (own) return { version: own.version, generationId: own.id };          // already the room's own picture
  let src;
  try {
    [src] = await sql`select g.* from generations g join client_rooms c on c.id = g.room_id where g.id = ${gid} and c.compare_of = ${room.id}`;
  } catch (e) { if (e?.code === '42703') return null; throw e; }
  if (!src) return null;
  if (src.status !== 'done' || !src.result_image_id) throw Object.assign(new Error('That picture is not ready.'), { status: 409 });
  const [had] = await sql`select id, version from generations where room_id = ${room.id} and kept_from = ${gid}`;
  if (had) return { version: had.version, generationId: had.id };
  for (let tries = 0; ; tries++) {
    try {
      // progress.cached: outside the visitor's hourly limit (the copy's picture already counted); keptFrom for the timeline
      const [g] = await sql`insert into generations (room_id, client_id, version, selections, custom_text, prompt, provider, provider_used, model,
          status, result_image_id, cost, secs, drift, progress, kept_from)
        values (${room.id}, ${room.clientId}, (select coalesce(max(version), 0) + 1 from generations where room_id = ${room.id}),
          ${sql.json(src.selections ?? [])}, ${src.custom_text}, ${src.prompt}, ${src.provider}, ${src.provider_used}, ${src.model},
          'done', ${src.result_image_id}, 0, ${src.secs}, ${src.drift}, ${sql.json({ done: 1, total: 1, current: '', calls: 0, cached: true, keptFrom: gid })}, ${gid})
        returning id, version`;
      return { version: g.version, generationId: g.id };
    } catch (e) {
      if (e?.code !== '23505' || tries > 3) throw e;                        // two keeps at once: take the next number
      const [again] = await sql`select id, version from generations where room_id = ${room.id} and kept_from = ${gid}`;
      if (again) return { version: again.version, generationId: again.id };
    }
  }
}

/**
 * A hidden helper copy of the room (migration 016: compare_of = the real room), so the unchanged engine can make one
 * compare picture per copy at the same time. Same photo, same owner and key (token), its own copy of every outline.
 * base = an earlier version of the real room the picture starts from: copied in as the same version number.
 * Returns {room (as getRoom gives it), zoneMap: real zone id -> copy zone id}.
 */
export async function makeCopy(sql, store, room, token, getRoom, base) {
  const [real] = await sql`select * from client_rooms where id = ${room.id}`;
  const [{ id }] = await sql`select gen_random_uuid() as id`;
  await sql`insert into client_rooms (id, client_id, token_hash, source, demo_room, room_type, tag_source, original_image_id, work_image_id, width, height, compare_of)
    values (${id}, ${real.client_id}, ${real.token_hash}, ${real.source}, ${real.demo_room}, ${real.room_type}, ${real.tag_source}, ${real.original_image_id}, ${real.work_image_id}, ${real.width}, ${real.height}, ${room.id})`;
  // the real room's staff member (migration 017), so the copy's picture is tagged too; before 017 there is nothing to copy
  if (real.staff_user_id != null) await sql`update client_rooms set staff_user_id = ${real.staff_user_id} where id = ${id}`.catch((e) => { if (e?.code !== '42703') throw e; });
  const zoneMap = {};
  for (const z of await sql`select * from room_zones where room_id = ${room.id} order by created_at`) {
    const [{ id: zid }] = await sql`insert into room_zones (room_id, zone, label, mask_image_id, bbox, source, object_key, created_at)
      values (${id}, ${z.zone}, ${z.label}, ${z.mask_image_id}, ${z.bbox}, ${z.source}, ${z.object_key ?? null}, ${z.created_at}) returning id`;
    zoneMap[z.id] = zid;
  }
  if (Number.isInteger(base)) {
    const [b] = await sql`select * from generations where room_id = ${room.id} and version = ${base} and status = 'done'`;
    if (b) await sql`insert into generations (room_id, client_id, version, selections, prompt, provider, provider_used, model, status, result_image_id, cost, progress)
      values (${id}, ${real.client_id}, ${base}, ${sql.json(b.selections ?? [])}, ${b.prompt}, ${b.provider}, ${b.provider_used}, ${b.model}, 'done', ${b.result_image_id}, 0,
        ${sql.json({ done: 1, total: 1, current: '', calls: 0, cached: true, baseOf: b.id })})`;
  }
  return { room: await getRoom(sql, store, id, token), zoneMap };
}

/** Selections of the real room -> the same selections on a copy (outline ids swapped; everything else as sent). */
export const onCopy = (selections, zoneMap) => (Array.isArray(selections)
  ? selections.map((s) => (s && typeof s === 'object' && typeof s.zoneId === 'string' && zoneMap[s.zoneId] ? { ...s, zoneId: zoneMap[s.zoneId] } : s))
  : selections);

/**
 * Compare sets of these rooms: Map roomId -> [{id, category, createdAt, keptGenerationId, keptVersion, keptAiVersion,
 * items: [{generationId, aiVersion, label, price, choice, imageUrl, kept}]}], oldest first. Picture addresses come from
 * the generation when it is done (the client's copy otherwise). Empty when the table is not there yet.
 */
export async function comparesForRooms(sql, store, roomIds) {
  const out = new Map();
  if (!roomIds?.length) return out;
  let rows;
  try {
    rows = await sql`select id, room_id, category, items, kept_generation_id, kept_version, created_at, updated_at
      from compare_sets where room_id in ${sql(roomIds)} order by created_at, id`;
  } catch (e) { if (noTable(e)) return out; throw e; }
  const gids = [...new Set(rows.flatMap((r) => (Array.isArray(r.items) ? r.items : []).map((i) => i?.generationId).filter((g) => typeof g === 'string' && UUID.test(g))))];
  const gens = gids.length ? await sql`select g.id, g.room_id, g.version, g.status, i.storage_key as result_key from generations g
    left join images i on i.id = g.result_image_id where g.id in ${sql(gids)}` : [];
  const G = new Map(gens.map((g) => [g.id, g]));
  // a kept copy picture: the room version it became (generations.kept_from, migration 016)
  const keptAi = new Map();
  if (gids.length) { try { for (const k of await sql`select kept_from, version from generations where kept_from in ${sql(gids)}`) keptAi.set(k.kept_from, k.version); } catch (e) { if (e?.code !== '42703') throw e; } }
  for (const r of rows) {
    const items = (Array.isArray(r.items) ? r.items : []).map((i) => {
      const g = i?.generationId ? G.get(i.generationId) : null;
      return {
        // a hidden copy's version number is not a version of the room (was: aiVersion: g?.version ?? null)
        generationId: i?.generationId ?? null, aiVersion: g && g.room_id === r.room_id ? g.version : null, status: g?.status ?? null,
        label: String(i?.label ?? 'Option'), price: i?.price ?? null, choice: i?.choice ?? null,
        imageUrl: g?.result_key ? store.url(g.result_key) : (i?.imageUrl ?? null),
        kept: !!r.kept_generation_id && i?.generationId === r.kept_generation_id,
      };
    });
    const kept = items.find((i) => i.kept);
    const set = { id: r.id, category: r.category ?? '', createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
      keptGenerationId: r.kept_generation_id ?? null, keptVersion: r.kept_version ?? null, keptAiVersion: kept?.aiVersion ?? keptAi.get(r.kept_generation_id) ?? null, items };
    if (!out.has(r.room_id)) out.set(r.room_id, []);
    out.get(r.room_id).push(set);
  }
  return out;
}
