// Leads in the `leads` table. Used by POST /api/lead, the admin's Leads tab and db/import-leads.mjs.
// A visitor's lead is saved again whenever they change their design; the newest updatedAt wins,
// so a late retry from an offline device can never overwrite a newer version.
// Delete is soft: deleted_at is set, the lead and its rooms are hidden everywhere (admin, history, CSV) and can be
// restored for RESTORE_DAYS days; after that it is removed for good (rooms and pictures go with it by cascade).
// A late retry from a visitor's device never brings a deleted lead back (deleted_at is not touched by saveLead).
export const RESTORE_DAYS = 30;

export async function saveLead(sql, l) {
  await sql`
    insert into leads (id, name, phone, email, consent, room, choices, created_at, updated_at)
    values (${l.id}, ${l.name}, ${l.phone}, ${l.email}, true, ${l.room},
            coalesce(array(select jsonb_array_elements_text(${sql.json(l.choices)})), '{}'),
            ${l.createdAt}, ${l.updatedAt})
    on conflict (id) do update set
      name = excluded.name, phone = excluded.phone, email = excluded.email, room = excluded.room,
      choices = excluded.choices, updated_at = excluded.updated_at
    where leads.updated_at < excluded.updated_at`;
}

const shape = (r) => ({
  id: r.id, name: r.name, phone: r.phone, email: r.email, consent: true, room: r.room ?? '', choices: r.choices ?? [],
  createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
  ...(r.deleted_at ? { deletedAt: new Date(r.deleted_at).toISOString() } : {}),
});

/** All leads as the admin shows them, newest first (deleted ones left out). */
export async function listLeads(sql) {
  const rows = await sql`select id, name, phone, email, room, choices, created_at, updated_at from leads where deleted_at is null order by created_at desc`;
  return rows.map(shape);
}

/** Recently deleted (restorable), newest deletion first. Removes for good the ones deleted more than RESTORE_DAYS ago. */
export async function listDeleted(sql) {
  await purgeExpired(sql);
  const rows = await sql`select id, name, phone, email, room, choices, created_at, updated_at, deleted_at from leads where deleted_at is not null order by deleted_at desc`;
  return rows.map(shape);
}

const ids = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string' && /^s_[0-9]{8}_[a-z0-9]{3,10}$/.test(x)).slice(0, 2000) : []);

/** Soft delete. Returns how many were deleted. */
export async function deleteLeads(sql, list) {
  const l = ids(list); if (!l.length) return 0;
  return (await sql`update leads set deleted_at = now() where id in ${sql(l)} and deleted_at is null returning id`).length;
}
/** Undo a delete. */
export async function restoreLeads(sql, list) {
  const l = ids(list); if (!l.length) return 0;
  return (await sql`update leads set deleted_at = null where id in ${sql(l)} and deleted_at is not null returning id`).length;
}
/** Remove for good, only leads that are already deleted (rooms and pictures go with them). */
export async function purgeLeads(sql, list) {
  const l = ids(list); if (!l.length) return 0;
  return (await sql`delete from leads where id in ${sql(l)} and deleted_at is not null returning id`).length;
}
export const purgeExpired = (sql) => sql`delete from leads where deleted_at < now() - make_interval(days => ${RESTORE_DAYS})`;
