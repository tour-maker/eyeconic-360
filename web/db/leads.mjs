// Leads in the `leads` table. Used by POST /api/lead, the admin's Leads tab and db/import-leads.mjs.
// A visitor's lead is saved again whenever they change their design; the newest updatedAt wins,
// so a late retry from an offline device can never overwrite a newer version.
// Delete is soft: deleted_at is set, the lead and its rooms are hidden everywhere (admin, history, CSV) and can be
// restored for RESTORE_DAYS days; after that it is removed for good (rooms and pictures go with it by cascade).
// A late retry from a visitor's device never brings a deleted lead back (deleted_at is not touched by saveLead).
export const RESTORE_DAYS = 30;

// budget and room_sizes (migration 010_budget.sql): a database without them yet still stores the lead, without them.
const noColumn = (e) => e?.code === '42703';
export async function saveLead(sql, l) {
  try {
    await sql`
    insert into leads (id, name, phone, email, consent, room, choices, budget, room_sizes, created_at, updated_at)
    values (${l.id}, ${l.name}, ${l.phone}, ${l.email}, true, ${l.room},
            coalesce(array(select jsonb_array_elements_text(${sql.json(l.choices)})), '{}'),
            ${l.budget ?? null}, coalesce(array(select jsonb_array_elements_text(${sql.json(l.sizes ?? [])})), '{}'),
            ${l.createdAt}, ${l.updatedAt})
    on conflict (id) do update set
      name = excluded.name, phone = excluded.phone, email = excluded.email, room = excluded.room,
      choices = excluded.choices, budget = coalesce(excluded.budget, leads.budget), room_sizes = excluded.room_sizes, updated_at = excluded.updated_at
    where leads.updated_at < excluded.updated_at`;
    return;
  } catch (e) { if (!noColumn(e)) throw e; }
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
  ...(r.budget ? { budget: r.budget } : {}), ...(r.room_sizes?.length ? { sizes: r.room_sizes } : {}),
  createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
  ...(r.deleted_at ? { deletedAt: new Date(r.deleted_at).toISOString() } : {}),
});

/** All leads as the admin shows them, newest first (deleted ones left out). */
// was: export async function listLeads(sql) { const rows = await sql`select * from leads where deleted_at is null order by created_at desc`; return rows.map(shape); }
// Plus the lead score and the staff member who saved it (migration 017); before 017 the plain list (fields null).
const scored = (r) => ({ ...shape(r), score: r.lead_score ?? null, scoreNote: r.score_note ?? null, scoreSuggested: r.score_suggested ?? null,
  scoredAt: r.scored_at ? new Date(r.scored_at).toISOString() : null, staffUserId: r.staff_user_id == null ? null : Number(r.staff_user_id),
  staffName: r.staff_name ?? null, staffEmail: r.staff_email ?? null,
  // GUEST ACCESS (migration 020): the lead's source ('Live demo QR'), the link's ?src=, and the owner's role ('guest' = their own lead)
  source: r.source ?? null, ref: r.ref ?? null, staffRole: r.staff_role ?? null });
export async function listLeads(sql) {
  try {
    const rows = await sql`select l.*, u.name as staff_name, u.email as staff_email, u.role as staff_role from leads l left join admin_users u on u.id = l.staff_user_id
      where l.deleted_at is null order by l.created_at desc`;
    return rows.map(scored);
  } catch (e) { if (e?.code !== '42703' && e?.code !== '42P01') throw e; }
  const rows = await sql`select * from leads where deleted_at is null order by created_at desc`;
  return rows.map(scored);
}

/** Recently deleted (restorable), newest deletion first. Removes for good the ones deleted more than RESTORE_DAYS ago. */
export async function listDeleted(sql) {
  await purgeExpired(sql);
  const rows = await sql`select * from leads where deleted_at is not null order by deleted_at desc`;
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
