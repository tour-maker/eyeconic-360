// Leads in the `leads` table. Used by POST /api/lead, the admin's Leads tab and db/import-leads.mjs.
// A visitor's lead is saved again whenever they change their design; the newest updatedAt wins,
// so a late retry from an offline device can never overwrite a newer version.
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

/** All leads as the admin shows them, newest first. */
export async function listLeads(sql) {
  const rows = await sql`select id, name, phone, email, room, choices, created_at, updated_at from leads order by created_at desc`;
  return rows.map((r) => ({
    id: r.id, name: r.name, phone: r.phone, email: r.email, consent: true, room: r.room ?? '', choices: r.choices ?? [],
    createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
  }));
}
