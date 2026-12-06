// Designs in the `designs` table: one row per lead and room (choices, versions, drawn outlines, room name).
// Saved on the visitor's device first and sent by POST /api/designs whenever it changed; the newest updatedAt wins,
// so a late retry from an offline device never overwrites a newer design, and a resend never makes a second row.

/** 'saved' | 'old' (a newer copy is already here) | 'no-lead' | 'deleted' (the lead was deleted in the admin). */
export async function saveDesign(sql, d) {
  const [lead] = await sql`select deleted_at from leads where id = ${d.clientId}`;
  if (!lead) return 'no-lead';
  if (lead.deleted_at) return 'deleted';
  const rows = await sql`
    insert into designs (client_id, room_key, room_name, data, updated_at)
    values (${d.clientId}, ${d.roomKey}, ${d.roomName}, ${sql.json(d.data)}, ${d.updatedAt})
    on conflict (client_id, room_key) do update set
      room_name = excluded.room_name, data = excluded.data, updated_at = excluded.updated_at
    where designs.updated_at < excluded.updated_at
    returning client_id`;
  return rows.length ? 'saved' : 'old';
}

/** A client's designs (one lead id or several), newest change first. Designs of deleted leads are left out. */
export async function listDesigns(sql, clientId) {
  const ids = (Array.isArray(clientId) ? clientId : [clientId]).filter((x) => typeof x === 'string').slice(0, 500);
  if (!ids.length) return [];
  const rows = await sql`
    select d.client_id, d.room_key, d.room_name, d.data, d.updated_at from designs d join leads l on l.id = d.client_id
    where d.client_id in ${sql(ids)} and l.deleted_at is null order by d.updated_at desc`;
  return rows.map((r) => ({ clientId: r.client_id, roomKey: r.room_key, roomName: r.room_name, data: r.data ?? {}, updatedAt: new Date(r.updated_at).toISOString() }));
}
