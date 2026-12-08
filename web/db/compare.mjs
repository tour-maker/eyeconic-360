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
    const mine = await sql`select id from generations where room_id = ${room.id} and id in ${sql(gids)}`;
    if (mine.length !== gids.length) throw Object.assign(new Error('Picture not found.'), { status: 404 });
  }
  const id = setIdOf(room.id, cat, list);
  await sql`insert into compare_sets (id, client_id, room_id, category, items)
    values (${id}, ${room.clientId}, ${room.id}, ${cat}, ${sql.json(list)})
    on conflict (id) do update set items = excluded.items, updated_at = now()`;
  return id;
}

/** Mark the kept option. False when the set is not this room's (or does not exist). */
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
  const gens = gids.length ? await sql`select g.id, g.version, g.status, i.storage_key as result_key from generations g
    left join images i on i.id = g.result_image_id where g.id in ${sql(gids)}` : [];
  const G = new Map(gens.map((g) => [g.id, g]));
  for (const r of rows) {
    const items = (Array.isArray(r.items) ? r.items : []).map((i) => {
      const g = i?.generationId ? G.get(i.generationId) : null;
      return {
        generationId: i?.generationId ?? null, aiVersion: g?.version ?? null, status: g?.status ?? null,
        label: String(i?.label ?? 'Option'), price: i?.price ?? null, choice: i?.choice ?? null,
        imageUrl: g?.result_key ? store.url(g.result_key) : (i?.imageUrl ?? null),
        kept: !!r.kept_generation_id && i?.generationId === r.kept_generation_id,
      };
    });
    const kept = items.find((i) => i.kept);
    const set = { id: r.id, category: r.category ?? '', createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
      keptGenerationId: r.kept_generation_id ?? null, keptVersion: r.kept_version ?? null, keptAiVersion: kept?.aiVersion ?? null, items };
    if (!out.has(r.room_id)) out.set(r.room_id, []);
    out.get(r.room_id).push(set);
  }
  return out;
}
