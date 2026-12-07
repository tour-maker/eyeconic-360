// Design kits in the `design_kits` table (migration 011): one row per kit made, newest first per lead.
// The PDF itself is in image storage (url) or, when storage is not set up, in the row (pdf).

/** 'saved' | 'no-lead' | 'deleted' */
export async function saveKit(sql, k) {
  const [lead] = await sql`select deleted_at from leads where id = ${k.clientId}`;
  if (!lead) return 'no-lead';
  if (lead.deleted_at) return 'deleted';
  await sql`
    insert into design_kits (id, client_id, pages, rooms, size, storage_key, url, pdf)
    values (${k.id}, ${k.clientId}, ${k.pages}, ${k.rooms}, ${k.size}, ${k.storageKey ?? null}, ${k.url ?? null}, ${k.pdf ?? null})`;
  return 'saved';
}

/** One kit by its id (unguessable, like a design link); deleted leads' kits are not served. */
export async function getKit(sql, id) {
  const [r] = await sql`
    select k.id, k.client_id, k.url, k.pdf from design_kits k join leads l on l.id = k.client_id
    where k.id = ${id} and l.deleted_at is null`;
  return r ? { id: r.id, clientId: r.client_id, url: r.url, pdf: r.pdf ? Buffer.from(r.pdf) : null } : null;
}

/** Kits of some leads, newest first (no PDF bytes). */
export async function listKits(sql, clientIds) {
  const ids = (Array.isArray(clientIds) ? clientIds : [clientIds]).filter((x) => typeof x === 'string').slice(0, 500);
  if (!ids.length) return [];
  const rows = await sql`
    select id, client_id, created_at, pages, rooms, size, url from design_kits
    where client_id in ${sql(ids)} order by created_at desc limit 50`;
  return rows.map((r) => ({ id: r.id, clientId: r.client_id, createdAt: new Date(r.created_at).toISOString(), pages: r.pages, rooms: r.rooms, size: r.size, url: r.url }));
}
